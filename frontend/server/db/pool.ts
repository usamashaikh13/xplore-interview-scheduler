import { createHash } from 'crypto'
import { Pool, type PoolClient, type QueryResultRow } from 'pg'
import { getConfig } from '../config/env.js'

declare global {
  // eslint-disable-next-line no-var
  var __xplorePgPoolV2: Pool | undefined
}

function createPool(): Pool {
  const cfg = getConfig()
  const parsed = new URL(cfg.databaseUrl)
  // Fix accidental "?sslmode=require" appended to dbname or query string
  parsed.pathname = parsed.pathname.split('?')[0]
  parsed.searchParams.delete('sslmode')

  // Serverless best practice: always use Supabase Transaction Pooler (6543)
  if (parsed.hostname.endsWith('.pooler.supabase.com') && (!parsed.port || parsed.port === '5432')) {
    parsed.port = '6543'
  }

  // DATA-05: Use provided CA cert when configured; rejectUnauthorized configurable strictly via env
  const ssl = cfg.databaseCaCert
    ? { ca: cfg.databaseCaCert, rejectUnauthorized: true }
    : { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED === 'true' }

  return new Pool({
    connectionString: parsed.toString(),
    ssl,
    max: 1,
    allowExitOnIdle: true,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
  })
}

export function getPool(): Pool {
  if (!globalThis.__xplorePgPoolV2) {
    globalThis.__xplorePgPoolV2 = createPool()
  }
  return globalThis.__xplorePgPoolV2
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<T[]> {
  const res = await getPool().query<T>(text, params)
  return res.rows
}

export async function withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex')
}

export async function writeAudit(
  client: PoolClient | Pool,
  actor: { id: string; email: string } | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details: string | null,
  correlationId?: string | null,
) {
  await client.query(
    `INSERT INTO audit_logs (id, action, actor_email, actor_id, correlation_id, created_at, details, entity_id, entity_type)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW(), $5, $6, $7)`,
    [action, actor?.email ?? null, actor?.id ?? null, correlationId ?? null, details, entityId, entityType],
  )
}

/**
 * EVT-01: Genuine transactional outbox — writes status='PENDING' inside the
 * business transaction. Delivered reliably by jobs/outboxWorker.ts.
 */
export async function writeOutboxPending(
  client: PoolClient | Pool,
  topic: string,
  eventType: string,
  aggregateType: string,
  aggregateId: string,
  payload: Record<string, unknown>,
) {
  const json = JSON.stringify(payload)
  await client.query(
    `INSERT INTO outbox_events (id, aggregate_id, aggregate_type, attempts, created_at, event_type, next_attempt_at, payload_json, status, topic)
     VALUES (gen_random_uuid(), $1, $2, 0, NOW(), $3, NOW(), lo_from_bytea(0, convert_to($4, 'UTF8')), 'PENDING', $5)`,
    [aggregateId, aggregateType, eventType, json, topic],
  )
}

/**
 * DATA-04: Reserve a scoped idempotency key inside the write transaction.
 * Returns { replayed: true, statusCode, body } when already executed with same payload.
 * Throws 409 when same key is reused with a different payload hash.
 */
export async function reserveIdempotency(
  client: PoolClient,
  actorId: string,
  operation: string,
  key: string,
  requestBody: unknown,
): Promise<{ replayed: boolean; statusCode?: number; body?: unknown }> {
  const requestHash = sha256(JSON.stringify(requestBody ?? {}))
  const inserted = await client.query(
    `INSERT INTO idempotency_keys (actor_id, operation, idempotency_key, request_hash)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (actor_id, operation, idempotency_key) DO NOTHING
     RETURNING id`,
    [actorId, operation, key, requestHash],
  )
  if (inserted.rows.length > 0) {
    return { replayed: false }
  }
  const existing = await client.query(
    `SELECT request_hash, status_code, response_json
     FROM idempotency_keys
     WHERE actor_id = $1 AND operation = $2 AND idempotency_key = $3
     FOR UPDATE`,
    [actorId, operation, key],
  )
  const row = existing.rows[0]
  if (!row) return { replayed: false }
  if (row.request_hash !== requestHash) {
    throw Object.assign(
      new Error('Idempotency key was already used with a different request payload'),
      { status: 409, title: 'Idempotency Conflict' },
    )
  }
  if (row.response_json !== null && row.status_code !== null) {
    return { replayed: true, statusCode: Number(row.status_code), body: row.response_json }
  }
  throw Object.assign(
    new Error('A request with this idempotency key is currently in progress'),
    { status: 409, title: 'Duplicate In Progress' },
  )
}

export async function finalizeIdempotency(
  client: PoolClient,
  actorId: string,
  operation: string,
  key: string,
  statusCode: number,
  responseBody: unknown,
) {
  await client.query(
    `UPDATE idempotency_keys
     SET status_code = $4, response_json = $5::jsonb
     WHERE actor_id = $1 AND operation = $2 AND idempotency_key = $3`,
    [actorId, operation, key, statusCode, JSON.stringify(responseBody)],
  )
}
