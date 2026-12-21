import { Pool, type PoolClient, type QueryResultRow } from 'pg'

declare global {
  // eslint-disable-next-line no-var
  var __xplorePgPool: Pool | undefined
}

function createPool(): Pool {
  const rawUrl = process.env.DATABASE_URL
  if (!rawUrl) {
    throw new Error('DATABASE_URL environment variable is not configured')
  }
  // Strip sslmode from URL so pg honors ssl.rejectUnauthorized = false with Supabase pooler,
  // and switch Supabase Session pooler (5432, max 15) to Transaction pooler (6543) for serverless.
  const parsed = new URL(rawUrl)
  parsed.searchParams.delete('sslmode')
  if (parsed.hostname.endsWith('.pooler.supabase.com') && (!parsed.port || parsed.port === '5432')) {
    parsed.port = '6543'
  }
  return new Pool({
    connectionString: parsed.toString(),
    ssl: { rejectUnauthorized: false },
    max: 1,
    allowExitOnIdle: true,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 10_000,
  })
}

export function getPool(): Pool {
  if (!globalThis.__xplorePgPool) {
    globalThis.__xplorePgPool = createPool()
  }
  return globalThis.__xplorePgPool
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

export function isUuid(value: string | undefined): value is string {
  return Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))
}

export async function writeAudit(
  client: PoolClient | Pool,
  actor: { id: string; email: string } | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details: string | null,
) {
  await client.query(
    `INSERT INTO audit_logs (id, action, actor_email, actor_id, created_at, details, entity_id, entity_type)
     VALUES (gen_random_uuid(), $1, $2, $3, NOW(), $4, $5, $6)`,
    [action, actor?.email ?? null, actor?.id ?? null, details, entityId, entityType],
  )
}

export async function writeOutbox(
  client: PoolClient | Pool,
  topic: string,
  eventType: string,
  aggregateType: string,
  aggregateId: string,
  payload: Record<string, unknown>,
) {
  const json = JSON.stringify(payload)
  await client.query(
    `INSERT INTO outbox_events (id, aggregate_id, aggregate_type, attempts, created_at, event_type, payload_json, published_at, status, topic)
     VALUES (gen_random_uuid(), $1, $2, 1, NOW(), $3, lo_from_bytea(0, convert_to($4, 'UTF8')), NOW(), 'SENT', $5)`,
    [aggregateId, aggregateType, eventType, json, topic],
  )
}
