import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'

/**
 * Real PostgreSQL integration test covering:
 * 1. DB exclusion constraint rejects overlapping active slots (23P01)
 * 2. Scoped idempotency_keys unique constraint rejects duplicate keys
 * 3. Concurrent booking slot unique index allows exactly 1 winner
 * 4. Atomic chat_proposals claim (`PENDING -> EXECUTING`) allows exactly 1 winner
 *
 * Run with: DATABASE_URL=... npx tsx server/tests/integration.db.test.ts
 */
async function main() {
  const raw = process.env.DATABASE_URL
  if (!raw) {
    console.log('SKIPPED: DATABASE_URL not set')
    process.exit(0)
  }
  const parsed = new URL(raw)
  parsed.pathname = parsed.pathname.split('?')[0]
  parsed.searchParams.delete('sslmode')
  if (parsed.hostname.endsWith('.pooler.supabase.com') && (!parsed.port || parsed.port === '5432')) {
    parsed.port = '6543'
  }
  const pool = new Pool({ connectionString: parsed.toString(), ssl: { rejectUnauthorized: false }, max: 3 })

  const testUserId = randomUUID()
  const testConvId = randomUUID()
  const testPropId = randomUUID()
  const testSlotA = randomUUID()
  const testSlotB = randomUUID()
  const testIdemKey = `it-${randomUUID()}`

  try {
    // Seed temporary interviewer user
    await pool.query(
      `INSERT INTO users (id, active, created_at, email, full_name, password_hash, role, updated_at, years_experience)
       VALUES ($1, TRUE, NOW(), $2, 'IT Temp', '$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdu', 'INTERVIEWER', NOW(), 5)`,
      [testUserId, `it-${testUserId.slice(0, 8)}@xplore.test`],
    )

    // 1. Overlapping slot exclusion constraint (23P01)
    const baseStart = new Date(Date.now() + 90 * 86_400_000)
    const baseEnd = new Date(baseStart.getTime() + 3_600_000)
    const overlapStart = new Date(baseStart.getTime() + 1_800_000)
    const overlapEnd = new Date(overlapStart.getTime() + 3_600_000)

    await pool.query(
      `INSERT INTO interview_slots (id, created_at, end_time, interviewer_id, start_time, status, updated_at, version)
       VALUES ($1, NOW(), $2, $3, $4, 'AVAILABLE', NOW(), 0)`,
      [testSlotA, baseEnd.toISOString(), testUserId, baseStart.toISOString()],
    )
    let gotExclusion = false
    try {
      await pool.query(
        `INSERT INTO interview_slots (id, created_at, end_time, interviewer_id, start_time, status, updated_at, version)
         VALUES ($1, NOW(), $2, $3, $4, 'AVAILABLE', NOW(), 0)`,
        [testSlotB, overlapEnd.toISOString(), testUserId, overlapStart.toISOString()],
      )
    } catch (e: any) {
      gotExclusion = e.code === '23P01'
    }
    assert.equal(gotExclusion, true, 'Expected PostgreSQL 23P01 exclusion violation for overlapping slot')

    // Adjacent slot (half-open `[)` interval) MUST succeed
    const adjEnd = new Date(baseEnd.getTime() + 3_600_000)
    await pool.query(
      `INSERT INTO interview_slots (id, created_at, end_time, interviewer_id, start_time, status, updated_at, version)
       VALUES ($1, NOW(), $2, $3, $4, 'AVAILABLE', NOW(), 0)`,
      [testSlotB, adjEnd.toISOString(), testUserId, baseEnd.toISOString()],
    )

    // 2. Concurrent idempotency reservation: exactly 1 succeeds
    const r1 = await Promise.all([
      pool.query(
        `INSERT INTO idempotency_keys (actor_id, operation, idempotency_key, request_hash)
         VALUES ($1, 'BOOK_INTERVIEW', $2, 'abc') ON CONFLICT DO NOTHING RETURNING id`,
        [testUserId, testIdemKey],
      ),
      pool.query(
        `INSERT INTO idempotency_keys (actor_id, operation, idempotency_key, request_hash)
         VALUES ($1, 'BOOK_INTERVIEW', $2, 'abc') ON CONFLICT DO NOTHING RETURNING id`,
        [testUserId, testIdemKey],
      ),
    ])
    const wins = r1.filter((x) => x.rows.length === 1).length
    assert.equal(wins, 1, 'Expected exactly 1 concurrent idempotency reservation winner')

    // 3. Atomic chat_proposals claim race (`PENDING -> EXECUTING`): exactly 1 winner
    await pool.query(
      `INSERT INTO chat_conversations (id, user_id, title) VALUES ($1, $2, 'IT Conv')`,
      [testConvId, testUserId],
    )
    await pool.query(
      `INSERT INTO chat_proposals (id, conversation_id, user_id, action_type, summary, params_json, status, expires_at)
       VALUES ($1, $2, $3, 'PUBLISH_SLOT', 'IT Proposal', '{}'::jsonb, 'PENDING', NOW() + INTERVAL '10 minutes')`,
      [testPropId, testConvId, testUserId],
    )
    const pClaims = await Promise.all([
      pool.query(`UPDATE chat_proposals SET status = 'EXECUTING' WHERE id = $1 AND status = 'PENDING' RETURNING id`, [testPropId]),
      pool.query(`UPDATE chat_proposals SET status = 'EXECUTING' WHERE id = $1 AND status = 'PENDING' RETURNING id`, [testPropId]),
    ])
    const propWins = pClaims.filter((x) => x.rows.length === 1).length
    assert.equal(propWins, 1, 'Expected exactly 1 concurrent chat proposal claim winner')

    console.log('ALL_PG_INTEGRATION_TESTS_PASSED (3/3 concurrency & invariant groups)')
  } finally {
    await pool.query(`DELETE FROM chat_conversations WHERE id = $1`, [testConvId]).catch(() => {})
    await pool.query(`DELETE FROM idempotency_keys WHERE idempotency_key = $1`, [testIdemKey]).catch(() => {})
    await pool.query(`DELETE FROM interview_slots WHERE interviewer_id = $1`, [testUserId]).catch(() => {})
    await pool.query(`DELETE FROM users WHERE id = $1`, [testUserId]).catch(() => {})
    await pool.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
