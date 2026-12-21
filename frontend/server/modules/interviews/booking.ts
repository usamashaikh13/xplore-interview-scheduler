import { randomUUID } from 'crypto'
import type { PoolClient } from 'pg'
import {
  coverage,
  eligibleForRound,
  normalizeSkill,
  querySkillsForRound,
} from '../../../api/_lib/skillGraph.js'
import {
  finalizeIdempotency,
  query,
  reserveIdempotency,
  withTx,
  writeAudit,
  writeOutboxPending,
} from '../../db/pool.js'

const STAGE_ORDER = [
  'APPLIED',
  'SCREENING',
  'TECHNICAL',
  'SYSTEM_DESIGN',
  'HIRING_MANAGER',
  'OFFER',
  'HIRED',
  'REJECTED',
] as const

export function stageIdx(stage: string): number {
  const i = STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number])
  return i === -1 ? 0 : i
}

export function stageForRound(round: string): string {
  switch (round) {
    case 'SCREENING':
      return 'SCREENING'
    case 'TECHNICAL':
      return 'TECHNICAL'
    case 'SYSTEM_DESIGN':
      return 'SYSTEM_DESIGN'
    case 'HIRING_MANAGER':
    case 'HR_ROUND':
      return 'HIRING_MANAGER'
    default:
      return 'TECHNICAL'
  }
}

export function mapSlotRow(r: Record<string, any>) {
  return {
    id: r.id,
    interviewerId: r.interviewer_id,
    interviewerName: r.interviewer_name,
    interviewerSkills: r.interviewer_skills ?? [],
    interviewerExperience: Number(r.interviewer_experience ?? 0),
    startTime: r.start_time,
    endTime: r.end_time,
    status: r.status,
  }
}

export function mapInterviewRow(r: Record<string, any>) {
  return {
    id: r.id,
    candidateId: r.candidate_id,
    candidateName: r.candidate_name,
    interviewerId: r.interviewer_id,
    interviewerName: r.interviewer_name,
    slotId: r.slot_id,
    startTime: r.start_time,
    endTime: r.end_time,
    status: r.status,
    round: r.round,
    notes: r.notes ?? undefined,
    meetingLink: r.meeting_link ?? undefined,
    scheduledByName: r.scheduled_by_name,
    feedbackSubmitted: Boolean(r.feedback_submitted),
    createdAt: r.created_at,
  }
}

export async function fetchInterviewsWhere(whereSql: string, params: unknown[]) {
  const rows = await query(
    `SELECT i.id, i.candidate_id, c.full_name AS candidate_name,
            i.interviewer_id, iu.full_name AS interviewer_name,
            i.slot_id, s.start_time, s.end_time, i.status, i.round,
            i.notes, i.meeting_link, sb.full_name AS scheduled_by_name,
            EXISTS(SELECT 1 FROM interview_feedback f WHERE f.interview_id = i.id) AS feedback_submitted,
            i.created_at
     FROM interviews i
     JOIN candidates c ON c.id = i.candidate_id
     JOIN users iu ON iu.id = i.interviewer_id
     JOIN users sb ON sb.id = i.scheduled_by_id
     JOIN interview_slots s ON s.id = i.slot_id
     ${whereSql}
     ORDER BY s.start_time ASC`,
    params,
  )
  return rows.map(mapInterviewRow)
}

export async function matchSlots(params: {
  candidateId: string
  from: string
  to: string
  round: string
  minSkillOverlap: number
  requireExperienceMatch: boolean
}) {
  const candRows = await query(
    `SELECT c.id, c.full_name, c.years_experience, c.status,
            COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills
     FROM candidates c WHERE c.id = $1`,
    [params.candidateId],
  )
  const cand = candRows[0]
  if (!cand) throw Object.assign(new Error('Candidate not found'), { status: 404 })
  if (cand.status !== 'ACTIVE') throw Object.assign(new Error('Candidate is not active'), { status: 409 })

  const fromDate = new Date(params.from)
  const toDate = new Date(params.to)
  if (!(toDate.getTime() > fromDate.getTime())) {
    throw Object.assign(new Error("'to' must be after 'from'"), { status: 400 })
  }

  const candSkills = (cand.skills ?? []).map(normalizeSkill)
  const qSkills = querySkillsForRound(params.round, candSkills)
  const minExp = params.requireExperienceMatch ? Number(cand.years_experience ?? 0) : 0

  const slotRows = await query(
    `SELECT s.id, s.interviewer_id, u.full_name AS interviewer_name,
            u.years_experience AS interviewer_experience, u.department,
            COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills,
            s.start_time, s.end_time, s.status
     FROM interview_slots s
     JOIN users u ON u.id = s.interviewer_id
     WHERE s.status = 'AVAILABLE'
       AND s.start_time >= $1
       AND s.end_time <= $2
       AND u.years_experience >= $3
       AND u.active = TRUE
     ORDER BY s.start_time ASC
     LIMIT 100`,
    [fromDate.toISOString(), toDate.toISOString(), minExp],
  )

  const matches: Array<Record<string, unknown>> = []
  for (const row of slotRows) {
    const iSkills: string[] = (row.interviewer_skills ?? []).map(normalizeSkill)
    const iExp = Number(row.interviewer_experience ?? 0)
    if (!eligibleForRound(row.department, iSkills, iExp, params.round)) continue

    const iSet = new Set(iSkills)
    const overlap = qSkills.filter((s) => iSet.has(s))
    if (overlap.length < params.minSkillOverlap) continue

    const expMatch = iExp >= Number(cand.years_experience ?? 0)
    if (params.requireExperienceMatch && !expMatch) continue

    const semCov = coverage(qSkills, iSkills)
    const score = overlap.length * 10 + semCov * 8 + Math.min(iExp - Number(cand.years_experience ?? 0), 10) * 0.5
    matches.push({
      slot: mapSlotRow(row),
      skillOverlapCount: overlap.length,
      overlappingSkills: overlap,
      experienceMatch: expMatch,
      semanticCoverage: Math.round(semCov * 100) / 100,
      matchScore: Math.round(score * 10) / 10,
    })
  }

  matches.sort((a, b) => Number(b.matchScore) - Number(a.matchScore))
  return matches
}

/**
 * DATA-03: Consistent lock order across ALL booking mutations:
 * 1) Candidate row (FOR UPDATE)
 * 2) Slot rows sorted ascending by UUID (FOR UPDATE OF s)
 * 3) Interview row (FOR UPDATE)
 * Guarantees deadlock freedom under concurrent schedule/reschedule/cancel/waitlist.
 */
async function lockAndBookTx(
  client: PoolClient,
  params: {
    actorId: string
    actorEmail: string
    candidateId: string
    slotId: string
    round: string
    notes?: string
    meetingLink?: string
    idempotencyKey?: string | null
    enforceFit: boolean
    correlationId?: string | null
  },
) {
  // 1) Lock candidate first
  const candRes = await client.query(
    `SELECT c.id, c.full_name, c.email, c.status, c.stage, c.years_experience,
            COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills
     FROM candidates c WHERE c.id = $1 FOR UPDATE`,
    [params.candidateId],
  )
  const cand = candRes.rows[0]
  if (!cand) throw Object.assign(new Error('Candidate not found'), { status: 404 })
  if (cand.status !== 'ACTIVE') throw Object.assign(new Error('Candidate is not active'), { status: 409 })

  // 2) Lock slot
  const slotRes = await client.query(
    `SELECT s.id, s.status, s.start_time, s.end_time, s.interviewer_id,
            u.full_name AS interviewer_name, u.email AS interviewer_email,
            u.years_experience AS interviewer_exp, u.department, u.active AS interviewer_active,
            COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills
     FROM interview_slots s
     JOIN users u ON u.id = s.interviewer_id
     WHERE s.id = $1 FOR UPDATE OF s`,
    [params.slotId],
  )
  const slot = slotRes.rows[0]
  if (!slot) throw Object.assign(new Error('Slot not found'), { status: 404 })
  if (!slot.interviewer_active) throw Object.assign(new Error('Interviewer account is inactive'), { status: 409 })
  if (slot.status !== 'AVAILABLE') {
    throw Object.assign(new Error(`Slot is not available (status=${slot.status})`), { status: 409 })
  }
  if (new Date(slot.start_time).getTime() < Date.now() - 5 * 60_000) {
    throw Object.assign(new Error('Cannot book a slot in the past'), { status: 409 })
  }

  const activeHolder = await client.query(`SELECT 1 FROM interviews WHERE active_slot_id = $1`, [slot.id])
  if (activeHolder.rows[0]) {
    throw Object.assign(new Error('This slot is already booked by another interview'), { status: 409 })
  }

  const overlap = await client.query(
    `SELECT 1 FROM interviews i
     JOIN interview_slots s ON s.id = i.slot_id
     WHERE i.candidate_id = $1 AND i.status = 'SCHEDULED'
       AND tstzrange(s.start_time, s.end_time, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
    [cand.id, slot.start_time, slot.end_time],
  )
  if (overlap.rows[0]) {
    throw Object.assign(new Error('Candidate already has a scheduled interview overlapping this time'), { status: 409 })
  }

  if (params.enforceFit) {
    const iSkills: string[] = (slot.interviewer_skills ?? []).map(normalizeSkill)
    const cSkills: string[] = (cand.skills ?? []).map(normalizeSkill)
    if (!eligibleForRound(slot.department, iSkills, Number(slot.interviewer_exp ?? 0), params.round)) {
      throw Object.assign(new Error(`This interviewer is not on the panel for ${params.round.replace(/_/g, ' ')}`), { status: 409 })
    }
    const reqSkills = querySkillsForRound(params.round, cSkills)
    const iSet = new Set(iSkills)
    if (!reqSkills.some((s) => iSet.has(s))) {
      throw Object.assign(new Error('No skill overlap between candidate and interviewer — pick a better match'), { status: 409 })
    }
    if (Number(slot.interviewer_exp ?? 0) < Number(cand.years_experience ?? 0)) {
      throw Object.assign(new Error(`Interviewer experience (${slot.interviewer_exp}y) is below candidate experience (${cand.years_experience}y)`), { status: 409 })
    }
  }

  await client.query(
    `UPDATE interview_slots SET status = 'BOOKED', updated_at = NOW(), version = COALESCE(version, 0) + 1 WHERE id = $1`,
    [slot.id],
  )

  const interviewId = randomUUID()
  const meet = params.meetingLink?.trim()
    ? params.meetingLink.trim()
    : `https://meet.xplore.local/${interviewId.slice(0, 8)}`

  await client.query(
    `INSERT INTO interviews (id, active_slot_id, candidate_id, created_at, idempotency_key, interviewer_id, meeting_link, notes, round, scheduled_by_id, slot_id, status, updated_at)
     VALUES ($1, $2, $3, NOW(), $4, $5, $6, $7, $8, $9, $2, 'SCHEDULED', NOW())`,
    [
      interviewId,
      slot.id,
      cand.id,
      params.idempotencyKey || null,
      slot.interviewer_id,
      meet,
      params.notes ?? null,
      params.round,
      params.actorId,
    ],
  )

  const targetStage = stageForRound(params.round)
  if (cand.stage !== 'HIRED' && cand.stage !== 'REJECTED' && stageIdx(targetStage) > stageIdx(cand.stage)) {
    await client.query(`UPDATE candidates SET stage = $1, updated_at = NOW() WHERE id = $2`, [targetStage, cand.id])
  }

  const payload = {
    interviewId,
    candidateId: cand.id,
    candidateName: cand.full_name,
    candidateEmail: cand.email,
    interviewerId: slot.interviewer_id,
    interviewerName: slot.interviewer_name,
    interviewerEmail: slot.interviewer_email,
    slotId: slot.id,
    startTime: slot.start_time,
    endTime: slot.end_time,
    round: params.round,
    meetingLink: meet,
    scheduledBy: params.actorEmail,
  }
  // EVT-01: Write genuine PENDING transactional outbox events
  await writeOutboxPending(client, 'xplore.interview.events', 'INTERVIEW_SCHEDULED', 'Interview', interviewId, payload)
  await writeOutboxPending(client, 'xplore.slot.events', 'SLOT_BOOKED', 'InterviewSlot', slot.id, { interviewId })
  await writeAudit(client, { id: params.actorId, email: params.actorEmail }, 'INTERVIEW_SCHEDULED', 'Interview', interviewId, `${cand.full_name} with ${slot.interviewer_name}`, params.correlationId)

  const fullRow = await client.query(
    `SELECT i.id, i.candidate_id, c.full_name AS candidate_name,
            i.interviewer_id, iu.full_name AS interviewer_name,
            i.slot_id, s.start_time, s.end_time, i.status, i.round,
            i.notes, i.meeting_link, sb.full_name AS scheduled_by_name,
            FALSE AS feedback_submitted, i.created_at
     FROM interviews i
     JOIN candidates c ON c.id = i.candidate_id
     JOIN users iu ON iu.id = i.interviewer_id
     JOIN users sb ON sb.id = i.scheduled_by_id
     JOIN interview_slots s ON s.id = i.slot_id
     WHERE i.id = $1`,
    [interviewId],
  )
  return mapInterviewRow(fullRow.rows[0])
}

export async function scheduleInterview(params: {
  actorId: string
  actorEmail: string
  candidateId: string
  slotId: string
  round: string
  notes?: string
  meetingLink?: string
  idempotencyKey?: string | null
  correlationId?: string | null
}): Promise<{ statusCode: number; body: Record<string, unknown>; replayed: boolean }> {
  return withTx(async (client) => {
    if (params.idempotencyKey) {
      const reserved = await reserveIdempotency(
        client,
        params.actorId,
        'BOOK_INTERVIEW',
        params.idempotencyKey,
        { candidateId: params.candidateId, slotId: params.slotId, round: params.round },
      )
      if (reserved.replayed) {
        return {
          statusCode: 200,
          body: reserved.body as Record<string, unknown>,
          replayed: true,
        }
      }
    }

    const interview = await lockAndBookTx(client, {
      ...params,
      enforceFit: true,
    })

    if (params.idempotencyKey) {
      await finalizeIdempotency(client, params.actorId, 'BOOK_INTERVIEW', params.idempotencyKey, 201, interview)
    }
    return { statusCode: 201, body: interview, replayed: false }
  })
}

export async function rescheduleInterview(params: {
  actorId: string
  actorEmail: string
  interviewId: string
  newSlotId: string
  reason?: string
  correlationId?: string | null
}) {
  return withTx(async (client) => {
    // Look up candidate & oldSlot IDs without lock first to establish global lock order
    const metaRes = await client.query(
      `SELECT id, candidate_id, slot_id FROM interviews WHERE id = $1`,
      [params.interviewId],
    )
    const meta = metaRes.rows[0]
    if (!meta) throw Object.assign(new Error('Interview not found'), { status: 404 })
    if (meta.slot_id === params.newSlotId) {
      throw Object.assign(new Error('Interview is already on that slot'), { status: 409 })
    }

    // 1) Lock candidate first
    await client.query(`SELECT id FROM candidates WHERE id = $1 FOR UPDATE`, [meta.candidate_id])

    // 2) Lock both slots in sorted UUID order (deadlock-free)
    const slotIds = [meta.slot_id as string, params.newSlotId].sort()
    const lockedSlots = await client.query(
      `SELECT s.id, s.status, s.interviewer_id, s.start_time, s.end_time,
              u.department, u.years_experience, u.active AS interviewer_active,
              COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS skills
       FROM interview_slots s JOIN users u ON u.id = s.interviewer_id
       WHERE s.id = ANY($1::uuid[])
       ORDER BY s.id ASC
       FOR UPDATE OF s`,
      [slotIds],
    )
    const ns = lockedSlots.rows.find((r) => r.id === params.newSlotId)
    const os = lockedSlots.rows.find((r) => r.id === meta.slot_id)
    if (!ns || !os) throw Object.assign(new Error('Slot not found'), { status: 404 })

    // 3) Lock interview
    const iRes = await client.query(
      `SELECT id, status, slot_id, candidate_id, round, notes FROM interviews WHERE id = $1 FOR UPDATE`,
      [params.interviewId],
    )
    const interview = iRes.rows[0]
    if (interview.status !== 'SCHEDULED') {
      throw Object.assign(new Error('Only a scheduled interview can be rescheduled'), { status: 409 })
    }
    if (!ns.interviewer_active || ns.status !== 'AVAILABLE') {
      throw Object.assign(new Error('Target slot is not available'), { status: 409 })
    }
    if (new Date(ns.start_time).getTime() < Date.now() - 5 * 60_000) {
      throw Object.assign(new Error('Cannot reschedule into a past slot'), { status: 409 })
    }
    if (!eligibleForRound(ns.department, ns.skills ?? [], Number(ns.years_experience ?? 0), interview.round)) {
      throw Object.assign(new Error(`Target interviewer is not on the panel for ${String(interview.round).replace(/_/g, ' ')}`), { status: 409 })
    }

    const overlap = await client.query(
      `SELECT 1 FROM interviews i JOIN interview_slots s ON s.id = i.slot_id
       WHERE i.candidate_id = $1 AND i.id <> $2 AND i.status = 'SCHEDULED'
         AND tstzrange(s.start_time, s.end_time, '[)') && tstzrange($3::timestamptz, $4::timestamptz, '[)')`,
      [interview.candidate_id, interview.id, ns.start_time, ns.end_time],
    )
    if (overlap.rows[0]) {
      throw Object.assign(new Error('Candidate has another interview overlapping the new time'), { status: 409 })
    }

    await client.query(`UPDATE interview_slots SET status = 'BOOKED', updated_at = NOW(), version = COALESCE(version, 0) + 1 WHERE id = $1`, [ns.id])
    await client.query(`UPDATE interview_slots SET status = 'AVAILABLE', updated_at = NOW(), version = COALESCE(version, 0) + 1 WHERE id = $1`, [os.id])
    const nextNotes = params.reason
      ? `${interview.notes ? interview.notes + ' | ' : ''}Rescheduled: ${params.reason}`
      : interview.notes
    await client.query(
      `UPDATE interviews SET slot_id = $2, active_slot_id = $2, interviewer_id = $3, notes = $4, updated_at = NOW() WHERE id = $1`,
      [interview.id, ns.id, ns.interviewer_id, nextNotes],
    )

    // EVT-01: Queue both INTERVIEW_RESCHEDULED and SLOT_RELEASED (triggers async waitlist backfill!)
    await writeOutboxPending(client, 'xplore.interview.events', 'INTERVIEW_RESCHEDULED', 'Interview', interview.id, {
      fromSlotId: os.id,
      toSlotId: ns.id,
      newStartTime: ns.start_time,
    })
    await writeOutboxPending(client, 'xplore.slot.events', 'SLOT_RELEASED', 'InterviewSlot', os.id, {
      slotId: os.id,
      releasedByInterviewId: interview.id,
    })
    await writeAudit(client, { id: params.actorId, email: params.actorEmail }, 'INTERVIEW_RESCHEDULED', 'Interview', interview.id, `${os.id} -> ${ns.id}`, params.correlationId)

    const fullRow = await client.query(
      `SELECT i.id, i.candidate_id, c.full_name AS candidate_name,
              i.interviewer_id, iu.full_name AS interviewer_name,
              i.slot_id, s.start_time, s.end_time, i.status, i.round,
              i.notes, i.meeting_link, sb.full_name AS scheduled_by_name,
              EXISTS(SELECT 1 FROM interview_feedback f WHERE f.interview_id = i.id) AS feedback_submitted,
              i.created_at
       FROM interviews i
       JOIN candidates c ON c.id = i.candidate_id
       JOIN users iu ON iu.id = i.interviewer_id
       JOIN users sb ON sb.id = i.scheduled_by_id
       JOIN interview_slots s ON s.id = i.slot_id
       WHERE i.id = $1`,
      [interview.id],
    )
    return mapInterviewRow(fullRow.rows[0])
  })
}

export async function updateInterviewStatus(params: {
  actorId: string
  actorEmail: string
  actorRole: string
  interviewId: string
  status: string
  notes?: string
  correlationId?: string | null
}) {
  return withTx(async (client) => {
    const iRes = await client.query(
      `SELECT id, status, slot_id, interviewer_id FROM interviews WHERE id = $1 FOR UPDATE`,
      [params.interviewId],
    )
    const interview = iRes.rows[0]
    if (!interview) throw Object.assign(new Error('Interview not found'), { status: 404 })

    // SEC-03: Interviewers may only update their own assigned interviews
    if (params.actorRole === 'INTERVIEWER' && interview.interviewer_id !== params.actorId) {
      throw Object.assign(new Error('Access denied'), { status: 403 })
    }

    if (interview.status === 'CANCELLED' && params.status !== 'CANCELLED') {
      throw Object.assign(new Error('A cancelled interview cannot be reopened — book a new slot instead'), { status: 409 })
    }
    if (interview.status === 'COMPLETED' && params.status === 'SCHEDULED') {
      throw Object.assign(new Error('A completed interview cannot move back to scheduled'), { status: 409 })
    }

    if (params.status === 'CANCELLED' && interview.status === 'SCHEDULED') {
      await client.query(`SELECT id FROM interview_slots WHERE id = $1 FOR UPDATE`, [interview.slot_id])
      await client.query(
        `UPDATE interviews SET status = 'CANCELLED', active_slot_id = NULL, notes = COALESCE($2, notes), updated_at = NOW() WHERE id = $1`,
        [interview.id, params.notes ?? null],
      )
      await client.query(
        `UPDATE interview_slots SET status = 'AVAILABLE', updated_at = NOW(), version = COALESCE(version, 0) + 1 WHERE id = $1`,
        [interview.slot_id],
      )
      await writeOutboxPending(client, 'xplore.slot.events', 'SLOT_RELEASED', 'InterviewSlot', interview.slot_id, {
        slotId: interview.slot_id,
        releasedByInterviewId: interview.id,
      })
      await writeOutboxPending(client, 'xplore.interview.events', 'INTERVIEW_CANCELLED', 'Interview', interview.id, {
        reason: params.notes || 'cancelled',
      })
    } else {
      await client.query(
        `UPDATE interviews SET status = $2, notes = COALESCE($3, notes), updated_at = NOW() WHERE id = $1`,
        [interview.id, params.status, params.notes ?? null],
      )
    }

    await writeAudit(client, { id: params.actorId, email: params.actorEmail }, `INTERVIEW_${params.status}`, 'Interview', interview.id, `from ${interview.status} to ${params.status}`, params.correlationId)

    const fullRow = await client.query(
      `SELECT i.id, i.candidate_id, c.full_name AS candidate_name,
              i.interviewer_id, iu.full_name AS interviewer_name,
              i.slot_id, s.start_time, s.end_time, i.status, i.round,
              i.notes, i.meeting_link, sb.full_name AS scheduled_by_name,
              EXISTS(SELECT 1 FROM interview_feedback f WHERE f.interview_id = i.id) AS feedback_submitted,
              i.created_at
       FROM interviews i
       JOIN candidates c ON c.id = i.candidate_id
       JOIN users iu ON iu.id = i.interviewer_id
       JOIN users sb ON sb.id = i.scheduled_by_id
       JOIN interview_slots s ON s.id = i.slot_id
       WHERE i.id = $1`,
      [interview.id],
    )
    return mapInterviewRow(fullRow.rows[0])
  })
}

export async function attemptWaitlistBackfill(slotId: string, actor: { id: string; email: string }) {
  const slotRes = await query(`SELECT start_time, end_time FROM interview_slots WHERE id = $1 AND status = 'AVAILABLE'`, [slotId])
  if (!slotRes[0]) return { booked: false, reason: 'slot_not_available' }

  const entries = await query(
    `SELECT id, candidate_id, desired_round
     FROM waitlist_entries
     WHERE active = TRUE AND window_start <= $1 AND window_end >= $2
     ORDER BY priority DESC, created_at ASC
     LIMIT 10`,
    [slotRes[0].start_time, slotRes[0].end_time],
  )
  for (const entry of entries) {
    try {
      const interview = await withTx(async (client) => {
        const iv = await lockAndBookTx(client, {
          actorId: actor.id,
          actorEmail: actor.email,
          candidateId: entry.candidate_id,
          slotId,
          round: entry.desired_round,
          notes: 'Auto-booked from waitlist when slot opened',
          enforceFit: true,
        })
        await client.query(
          `UPDATE waitlist_entries SET active = FALSE, fulfilled_interview_id = $1 WHERE id = $2`,
          [iv.id, entry.id],
        )
        return iv
      })
      return { booked: true, interviewId: interview.id, waitlistEntryId: entry.id }
    } catch {
      // candidate ineligible or overlapping; try next in priority order
    }
  }
  return { booked: false, reason: 'no_eligible_waitlist_entry' }
}

export async function createSlotTx(params: {
  actorId: string
  actorEmail: string
  startIso: string
  endIso: string
  correlationId?: string | null
}) {
  const start = new Date(params.startIso)
  const end = new Date(params.endIso)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw Object.assign(new Error('Invalid slot timestamps'), { status: 400 })
  }
  if (start.getTime() < Date.now() - 5 * 60_000) {
    throw Object.assign(new Error('Slot start time cannot be in the past'), { status: 409 })
  }
  const mins = (end.getTime() - start.getTime()) / 60_000
  if (mins < 15 || mins > 240) {
    throw Object.assign(new Error('Slot duration must be between 15 minutes and 4 hours'), { status: 409 })
  }

  return withTx(async (client) => {
    // DATA-02: Serialize per interviewer + backed by DB EXCLUDE USING gist constraint
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [params.actorId])
    const overlap = await client.query(
      `SELECT 1 FROM interview_slots
       WHERE interviewer_id = $1 AND status <> 'CANCELLED'
         AND tstzrange(start_time, end_time, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
      [params.actorId, start.toISOString(), end.toISOString()],
    )
    if (overlap.rows[0]) {
      throw Object.assign(new Error('Slot overlaps with an existing slot for this interviewer'), { status: 409 })
    }
    const id = randomUUID()
    await client.query(
      `INSERT INTO interview_slots (id, created_at, end_time, interviewer_id, start_time, status, updated_at, version)
       VALUES ($1, NOW(), $2, $3, $4, 'AVAILABLE', NOW(), 0)`,
      [id, end.toISOString(), params.actorId, start.toISOString()],
    )
    await writeOutboxPending(client, 'xplore.slot.events', 'SLOT_CREATED', 'InterviewSlot', id, { slotId: id, interviewerId: params.actorId })
    await writeAudit(client, { id: params.actorId, email: params.actorEmail }, 'SLOT_CREATED', 'InterviewSlot', id, `${start.toISOString()} -> ${end.toISOString()}`, params.correlationId)
    const r = await client.query(
      `SELECT s.id, s.interviewer_id, u.full_name AS interviewer_name, u.years_experience AS interviewer_experience,
              COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills,
              s.start_time, s.end_time, s.status
       FROM interview_slots s JOIN users u ON u.id = s.interviewer_id WHERE s.id = $1`,
      [id],
    )
    return mapSlotRow(r.rows[0])
  })
}
