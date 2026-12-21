import { randomUUID } from 'crypto'
import { query, withTx } from '../db/pool.js'
import { logEvent } from '../observability/logger.js'
import { attemptWaitlistBackfill } from '../modules/interviews/booking.js'

const MAX_ATTEMPTS = 5
const SYSTEM_ACTOR = { id: '00000000-0000-0000-0000-000000000000', email: 'system@xplore.local' }

export interface DrainSummary {
  claimed: number
  delivered: number
  retried: number
  deadLettered: number
}

/**
 * EVT-01 / EVT-02 / EVT-03:
 * Bounded durable outbox processor using FOR UPDATE SKIP LOCKED leases.
 * Safe under concurrent cron/worker invocations and retries with exponential backoff.
 */
export async function drainOutbox(batchSize = 20): Promise<DrainSummary> {
  const workerId = `worker-${randomUUID().slice(0, 8)}`
  const summary: DrainSummary = { claimed: 0, delivered: 0, retried: 0, deadLettered: 0 }

  // Atomically claim a bounded batch with a 60s lease
  const claimed = await withTx(async (client) => {
    const res = await client.query(
      `WITH batch AS (
         SELECT id
         FROM outbox_events
         WHERE status IN ('PENDING', 'FAILED')
           AND next_attempt_at <= NOW()
           AND (locked_at IS NULL OR locked_at < NOW() - INTERVAL '60 seconds')
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE outbox_events e
       SET locked_at = NOW(), locked_by = $2, attempts = e.attempts + 1
       FROM batch
       WHERE e.id = batch.id
       RETURNING e.id, e.event_type, e.topic, e.aggregate_id, e.attempts,
                 convert_from(lo_get(e.payload_json), 'UTF8') AS payload_text`,
      [Math.min(50, Math.max(1, batchSize)), workerId],
    )
    return res.rows
  })

  summary.claimed = claimed.length
  for (const evt of claimed) {
    try {
      const payload = JSON.parse(evt.payload_text || '{}') as Record<string, any>

      // Consumer 1: Waitlist auto-backfill on SLOT_RELEASED / SLOT_CREATED
      if (evt.event_type === 'SLOT_RELEASED' || evt.event_type === 'SLOT_CREATED') {
        const slotId = payload.slotId || evt.aggregate_id
        const actorRow = await query<{ id: string; email: string }>(
          `SELECT id, email FROM users WHERE role IN ('HR', 'ADMIN') AND active = TRUE ORDER BY created_at ASC LIMIT 1`,
        )
        const actor = actorRow[0] ?? SYSTEM_ACTOR
        const result = await attemptWaitlistBackfill(String(slotId), actor)
        await recordDelivery(evt.id, 'waitlist-backfill', 'DELIVERED', evt.attempts, null)
        logEvent('info', 'outbox.waitlist_backfill', { eventId: evt.id, slotId, result })
      }

      // Consumer 2: Notification adapter (structured log sink until email provider configured)
      if (
        evt.event_type === 'INTERVIEW_SCHEDULED' ||
        evt.event_type === 'INTERVIEW_RESCHEDULED' ||
        evt.event_type === 'INTERVIEW_CANCELLED'
      ) {
        await recordDelivery(evt.id, 'notification-log', 'DELIVERED', evt.attempts, null)
        logEvent('info', 'outbox.notification_dispatched', {
          eventId: evt.id,
          eventType: evt.event_type,
          aggregateId: evt.aggregate_id,
        })
      }

      await query(
        `UPDATE outbox_events
         SET status = 'SENT', published_at = NOW(), locked_at = NULL, locked_by = NULL, last_error = NULL
         WHERE id = $1`,
        [evt.id],
      )
      summary.delivered++
    } catch (err: any) {
      const msg = String(err?.message || 'Unknown worker error').slice(0, 480)
      const isDead = Number(evt.attempts) >= MAX_ATTEMPTS
      const backoffSec = Math.min(3600, Math.pow(2, Number(evt.attempts)) * 15)
      await recordDelivery(evt.id, 'worker', isDead ? 'DEAD_LETTER' : 'FAILED', evt.attempts, msg)
      await query(
        `UPDATE outbox_events
         SET status = $2,
             last_error = $3,
             locked_at = NULL,
             locked_by = NULL,
             next_attempt_at = NOW() + ($4 || ' seconds')::interval
         WHERE id = $1`,
        [evt.id, isDead ? 'DEAD_LETTER' : 'FAILED', msg, backoffSec],
      )
      if (isDead) summary.deadLettered++
      else summary.retried++
      logEvent('error', 'outbox.event_failed', { eventId: evt.id, attempts: evt.attempts, deadLetter: isDead })
    }
  }

  return summary
}

async function recordDelivery(
  eventId: string,
  consumerName: string,
  status: 'DELIVERED' | 'FAILED' | 'DEAD_LETTER',
  attempts: number,
  lastError: string | null,
) {
  await query(
    `INSERT INTO event_deliveries (event_id, consumer_name, status, attempts, last_error, delivered_at)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $3 = 'DELIVERED' THEN NOW() ELSE NULL END)
     ON CONFLICT (event_id, consumer_name) DO UPDATE SET
       status = EXCLUDED.status,
       attempts = EXCLUDED.attempts,
       last_error = EXCLUDED.last_error,
       delivered_at = EXCLUDED.delivered_at`,
    [eventId, consumerName, status, attempts, lastError],
  )
}
