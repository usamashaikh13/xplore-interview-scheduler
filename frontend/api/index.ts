import type { VercelRequest, VercelResponse } from '@vercel/node'
import type { Pool, PoolClient } from 'pg'
import { randomUUID } from 'crypto'
import {
  type AuthUser,
  hashPassword,
  requireAuth,
  signToken,
  verifyPassword,
} from './_lib/auth.js'
import {
  heuristicExplainMatch,
  heuristicParseResume,
  heuristicQuestions,
  heuristicSummarizeCandidate,
  interpretCopilotPrompt,
} from './_lib/ai.js'
import { getPool, isUuid, query, withTx, writeAudit, writeOutbox } from './_lib/db.js'
import { buildIcs } from './_lib/ics.js'
import {
  coverage,
  eligibleForRound,
  normalizeSkill,
  querySkillsForRound,
} from './_lib/skillGraph.js'

const MIN_ROUNDS_FOR_HIRE = Number(process.env.MIN_ROUNDS_FOR_HIRE || 2)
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

function stageIdx(stage: string): number {
  const i = STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number])
  return i === -1 ? 0 : i
}

function stageForRound(round: string): string {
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

function problem(res: VercelResponse, status: number, title: string, detail: string) {
  return res.status(status).json({
    title,
    status,
    detail,
    timestamp: new Date().toISOString(),
  })
}

async function fetchUserById(client: Pool | PoolClient, id: string): Promise<AuthUser | null> {
  const rows = await client.query(
    `SELECT u.id, u.email, u.full_name, u.role, u.years_experience, u.department, u.active,
            COALESCE(array_agg(us.skill) FILTER (WHERE us.skill IS NOT NULL), '{}') AS skills
     FROM users u
     LEFT JOIN user_skills us ON us.user_id = u.id
     WHERE u.id = $1
     GROUP BY u.id`,
    [id],
  )
  const r = rows.rows[0]
  if (!r) return null
  return {
    id: r.id,
    email: r.email,
    fullName: r.full_name,
    role: r.role,
    skills: r.skills ?? [],
    yearsExperience: r.years_experience ?? 0,
    department: r.department ?? null,
  }
}

async function fetchCandidates(all: boolean) {
  const rows = await query(
    `SELECT c.id, c.full_name, c.email, c.phone, c.years_experience, c.status, c.stage,
            c.target_role, c.notes, c.created_at,
            (c.resume_text IS NOT NULL) AS has_resume,
            COALESCE((
              SELECT array_agg(cs.skill ORDER BY cs.skill)
              FROM candidate_skills cs
              WHERE cs.candidate_id = c.id
            ), '{}') AS skills,
            COALESCE((
              SELECT COUNT(*)::int
              FROM interview_feedback f
              JOIN interviews i ON i.id = f.interview_id
              WHERE i.candidate_id = c.id
            ), 0) AS completed_rounds
     FROM candidates c
     ${all ? '' : `WHERE c.status = 'ACTIVE'`}
     ORDER BY c.created_at DESC`,
  )
  return rows.map(mapCandidateRow)
}

function mapCandidateRow(r: Record<string, any>) {
  const completed = Number(r.completed_rounds ?? 0)
  return {
    id: r.id,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone ?? undefined,
    skills: r.skills ?? [],
    yearsExperience: Number(r.years_experience ?? 0),
    status: r.status,
    stage: r.stage,
    targetRole: r.target_role ?? undefined,
    hasResume: Boolean(r.has_resume),
    notes: r.notes ?? undefined,
    createdAt: r.created_at,
    completedRounds: completed,
    minRoundsForHire: MIN_ROUNDS_FOR_HIRE,
    remainingRoundsForHire: Math.max(0, MIN_ROUNDS_FOR_HIRE - completed),
    eligibleForHire: r.status === 'HIRED' || completed >= MIN_ROUNDS_FOR_HIRE,
  }
}

async function fetchCandidateById(client: Pool | PoolClient, id: string) {
  const res = await client.query(
    `SELECT c.id, c.full_name, c.email, c.phone, c.years_experience, c.status, c.stage,
            c.target_role, c.notes, c.created_at,
            (c.resume_text IS NOT NULL) AS has_resume,
            COALESCE((
              SELECT array_agg(cs.skill ORDER BY cs.skill)
              FROM candidate_skills cs
              WHERE cs.candidate_id = c.id
            ), '{}') AS skills,
            COALESCE((
              SELECT COUNT(*)::int
              FROM interview_feedback f
              JOIN interviews i ON i.id = f.interview_id
              WHERE i.candidate_id = c.id
            ), 0) AS completed_rounds
     FROM candidates c
     WHERE c.id = $1`,
    [id],
  )
  return res.rows[0] ? mapCandidateRow(res.rows[0]) : null
}

function mapSlotRow(r: Record<string, any>) {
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

function mapInterviewRow(r: Record<string, any>) {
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

async function fetchInterviewsWhere(whereSql: string, params: unknown[]) {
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

async function matchSlotsCore(params: {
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
     ORDER BY s.start_time ASC`,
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

async function bookInterviewTx(
  client: PoolClient,
  params: {
    scheduledById: string
    scheduledByEmail: string
    candidateId: string
    slotId: string
    round: string
    notes?: string
    meetingLink?: string
    idempotencyKey?: string | null
    enforceFit: boolean
  },
) {
  if (params.idempotencyKey) {
    const existing = await client.query(
      `SELECT id FROM interviews WHERE idempotency_key = $1`,
      [params.idempotencyKey],
    )
    if (existing.rows[0]) {
      return { id: existing.rows[0].id as string, replayed: true }
    }
  }

  const candRes = await client.query(
    `SELECT c.id, c.full_name, c.email, c.status, c.stage, c.years_experience,
            COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills
     FROM candidates c WHERE c.id = $1 FOR UPDATE`,
    [params.candidateId],
  )
  const cand = candRes.rows[0]
  if (!cand) throw Object.assign(new Error('Candidate not found'), { status: 404 })
  if (cand.status !== 'ACTIVE') throw Object.assign(new Error('Candidate is not active'), { status: 409 })

  const slotRes = await client.query(
    `SELECT s.id, s.status, s.start_time, s.end_time, s.interviewer_id,
            u.full_name AS interviewer_name, u.email AS interviewer_email,
            u.years_experience AS interviewer_exp, u.department,
            COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills
     FROM interview_slots s
     JOIN users u ON u.id = s.interviewer_id
     WHERE s.id = $1 FOR UPDATE OF s`,
    [params.slotId],
  )
  const slot = slotRes.rows[0]
  if (!slot) throw Object.assign(new Error('Slot not found'), { status: 404 })
  if (slot.status !== 'AVAILABLE') {
    throw Object.assign(new Error(`Slot is not available (status=${slot.status})`), { status: 409 })
  }

  const activeHolder = await client.query(
    `SELECT 1 FROM interviews WHERE active_slot_id = $1`,
    [slot.id],
  )
  if (activeHolder.rows[0]) {
    throw Object.assign(new Error('This slot is already booked by another interview'), { status: 409 })
  }

  const overlap = await client.query(
    `SELECT 1 FROM interviews i
     JOIN interview_slots s ON s.id = i.slot_id
     WHERE i.candidate_id = $1 AND i.status = 'SCHEDULED'
       AND s.start_time < $3 AND s.end_time > $2`,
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
  const meet = params.meetingLink && params.meetingLink.trim()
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
      params.scheduledById,
    ],
  )

  // Advance candidate stage forward only
  const targetStage = stageForRound(params.round)
  if (cand.stage !== 'HIRED' && cand.stage !== 'REJECTED' && stageIdx(targetStage) > stageIdx(cand.stage)) {
    await client.query(
      `UPDATE candidates SET stage = $1, updated_at = NOW() WHERE id = $2`,
      [targetStage, cand.id],
    )
  }

  const payload = {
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
    scheduledBy: params.scheduledByEmail,
  }
  await writeOutbox(client, 'xplore.interview.events', 'INTERVIEW_SCHEDULED', 'Interview', interviewId, payload)
  await writeOutbox(client, 'xplore.slot.events', 'SLOT_BOOKED', 'InterviewSlot', slot.id, { interviewId })
  await writeAudit(client, { id: params.scheduledById, email: params.scheduledByEmail }, 'INTERVIEW_SCHEDULED', 'Interview', interviewId, `${cand.full_name} with ${slot.interviewer_name}`)

  return { id: interviewId, replayed: false }
}

async function tryBackfillFromWaitlist(slotId: string, actor: { id: string; email: string }) {
  try {
    const slotRes = await query(`SELECT start_time, end_time FROM interview_slots WHERE id = $1 AND status = 'AVAILABLE'`, [slotId])
    if (!slotRes[0]) return
    const entries = await query(
      `SELECT id, candidate_id, desired_round
       FROM waitlist_entries
       WHERE active = TRUE AND window_start <= $1 AND window_end >= $2
       ORDER BY priority DESC, created_at ASC`,
      [slotRes[0].start_time, slotRes[0].end_time],
    )
    for (const entry of entries) {
      try {
        await withTx(async (client) => {
          const outcome = await bookInterviewTx(client, {
            scheduledById: actor.id,
            scheduledByEmail: actor.email,
            candidateId: entry.candidate_id,
            slotId,
            round: entry.desired_round,
            notes: 'Auto-booked from waitlist when slot opened',
            enforceFit: true,
          })
          await client.query(
            `UPDATE waitlist_entries SET active = FALSE, fulfilled_interview_id = $1 WHERE id = $2`,
            [outcome.id, entry.id],
          )
        })
        return
      } catch {
        // try next waitlist candidate
      }
    }
  } catch {
    // never fail the originating cancellation
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Content-Type', 'application/json')
  if (req.method === 'OPTIONS') return res.status(204).end()

  const rawUrl = (req.url || '/').split('?')[0]
  const path = rawUrl.replace(/\/+$/, '') || '/'
  const method = (req.method || 'GET').toUpperCase()

  try {
    // ---- HEALTH ----
    if ((path === '/actuator/health' || path === '/api/v1/health') && method === 'GET') {
      await query('SELECT 1')
      return res.status(200).json({ status: 'UP', runtime: 'vercel-serverless' })
    }

    // ---- AUTH ----
    if (path === '/api/v1/auth/login' && method === 'POST') {
      const { email, password } = (req.body || {}) as { email?: string; password?: string }
      if (!email || !password) return problem(res, 400, 'Validation Error', 'Email and password are required')
      const rows = await query(`SELECT id, email, password_hash, active FROM users WHERE LOWER(email) = LOWER($1)`, [email.trim()])
      const uRow = rows[0]
      if (!uRow || !uRow.active) return problem(res, 401, 'Authentication Failed', 'Invalid email or password')
      const ok = await verifyPassword(password, uRow.password_hash)
      if (!ok) return problem(res, 401, 'Authentication Failed', 'Invalid email or password')
      const user = await fetchUserById(getPool(), uRow.id)
      if (!user) return problem(res, 401, 'Authentication Failed', 'Invalid email or password')
      const { token, expiresInSeconds } = signToken(user)
      return res.status(200).json({ accessToken: token, tokenType: 'Bearer', expiresInSeconds, user })
    }

    if (path === '/api/v1/auth/register' && method === 'POST') {
      const body = (req.body || {}) as Record<string, any>
      const email = String(body.email || '').trim().toLowerCase()
      const password = String(body.password || '')
      const fullName = String(body.fullName || '').trim()
      const role = String(body.role || 'INTERVIEWER').toUpperCase()
      if (!email || !fullName || password.length < 8) {
        return problem(res, 400, 'Validation Error', 'Valid email, full name, and password (min 8 chars) are required')
      }
      if (role === 'ADMIN') return problem(res, 409, 'Business Rule Violation', 'Cannot self-register as ADMIN')
      if (role !== 'HR' && role !== 'INTERVIEWER') return problem(res, 400, 'Validation Error', 'Role must be HR or INTERVIEWER')

      const exists = await query(`SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)`, [email])
      if (exists[0]) return problem(res, 409, 'Business Rule Violation', 'Email already registered')

      const hash = await hashPassword(password)
      const user = await withTx(async (client) => {
        const id = randomUUID()
        await client.query(
          `INSERT INTO users (id, active, created_at, department, email, full_name, password_hash, role, updated_at, years_experience)
           VALUES ($1, TRUE, NOW(), $2, $3, $4, $5, $6, NOW(), $7)`,
          [id, body.department || null, email, fullName, hash, role, Number(body.yearsExperience ?? 0)],
        )
        const skills: string[] = Array.isArray(body.skills) ? body.skills : []
        const unique = [...new Set(skills.map(normalizeSkill).filter(Boolean))]
        for (const s of unique) {
          await client.query(`INSERT INTO user_skills (user_id, skill) VALUES ($1, $2)`, [id, s])
        }
        return (await fetchUserById(client, id))!
      })
      const { token, expiresInSeconds } = signToken(user)
      return res.status(200).json({ accessToken: token, tokenType: 'Bearer', expiresInSeconds, user })
    }

    if (path === '/api/v1/auth/me' && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      const user = await fetchUserById(getPool(), claims.sub)
      if (!user) return problem(res, 404, 'Not Found', 'User not found')
      return res.status(200).json(user)
    }

    if (path === '/api/v1/auth/interviewers' && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      const rows = await query(
        `SELECT u.id, u.email, u.full_name, u.role, u.years_experience, u.department,
                COALESCE(array_agg(us.skill) FILTER (WHERE us.skill IS NOT NULL), '{}') AS skills
         FROM users u
         LEFT JOIN user_skills us ON us.user_id = u.id
         WHERE u.role = 'INTERVIEWER' AND u.active = TRUE
         GROUP BY u.id
         ORDER BY u.full_name ASC`,
      )
      return res.status(200).json(rows.map((r) => ({
        id: r.id,
        email: r.email,
        fullName: r.full_name,
        role: r.role,
        skills: r.skills ?? [],
        yearsExperience: Number(r.years_experience ?? 0),
        department: r.department ?? null,
      })))
    }

    // ---- CANDIDATES ----
    if (path === '/api/v1/candidates' && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const all = req.query.all === 'true'
      return res.status(200).json(await fetchCandidates(all))
    }

    if (path === '/api/v1/candidates' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const b = (req.body || {}) as Record<string, any>
      const email = String(b.email || '').trim().toLowerCase()
      const fullName = String(b.fullName || '').trim()
      if (!email || !fullName) return problem(res, 400, 'Validation Error', 'fullName and email are required')
      const dup = await query(`SELECT 1 FROM candidates WHERE LOWER(email) = LOWER($1)`, [email])
      if (dup[0]) return problem(res, 409, 'Business Rule Violation', 'Candidate email already exists')

      const created = await withTx(async (client) => {
        const id = randomUUID()
        const resume = b.resumeText ? String(b.resumeText) : null
        await client.query(
          `INSERT INTO candidates (id, created_at, email, full_name, notes, phone, resume_text, stage, status, target_role, updated_at, years_experience)
           VALUES ($1, NOW(), $2, $3, $4, $5,
                   CASE WHEN $6::text IS NOT NULL THEN lo_from_bytea(0, convert_to($6::text, 'UTF8')) ELSE NULL END,
                   'APPLIED', 'ACTIVE', $7, NOW(), $8)`,
          [id, email, fullName, b.notes || null, b.phone || null, resume, b.targetRole || null, Number(b.yearsExperience ?? 0)],
        )
        const skills: string[] = Array.isArray(b.skills) ? b.skills : []
        for (const s of new Set(skills.map(normalizeSkill).filter(Boolean))) {
          await client.query(`INSERT INTO candidate_skills (candidate_id, skill) VALUES ($1, $2)`, [id, s])
        }
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'CANDIDATE_CREATED', 'Candidate', id, fullName)
        return fetchCandidateById(client, id)
      })
      return res.status(201).json(created)
    }

    const candResumeMatch = path.match(/^\/api\/v1\/candidates\/([^/]+)\/resume$/)
    if (candResumeMatch && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(candResumeMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found')
      const rows = await query(
        `SELECT CASE WHEN resume_text IS NOT NULL THEN convert_from(lo_get(resume_text), 'UTF8') ELSE '' END AS text
         FROM candidates WHERE id = $1`,
        [candResumeMatch[1]],
      )
      if (!rows[0]) return problem(res, 404, 'Not Found', 'Candidate not found')
      return res.status(200).json({ resumeText: rows[0].text })
    }

    const candStageMatch = path.match(/^\/api\/v1\/candidates\/([^/]+)\/stage$/)
    if (candStageMatch && method === 'PATCH') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const id = candStageMatch[1]
      const stage = String(req.query.stage || (req.body as any)?.stage || '').toUpperCase()
      if (!isUuid(id)) return problem(res, 404, 'Not Found', 'Candidate not found')
      if (!STAGE_ORDER.includes(stage as any)) return problem(res, 400, 'Validation Error', 'Invalid stage')
      req.body = { stage }
      // fall through into PUT logic
      const updated = await updateCandidateCore(claims, id, { stage })
      return res.status(200).json(updated)
    }

    const candIdMatch = path.match(/^\/api\/v1\/candidates\/([^/]+)$/)
    if (candIdMatch && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN', 'INTERVIEWER'])
      if (!claims) return
      if (!isUuid(candIdMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found')
      const c = await fetchCandidateById(getPool(), candIdMatch[1])
      if (!c) return problem(res, 404, 'Not Found', 'Candidate not found')
      return res.status(200).json(c)
    }
    if (candIdMatch && method === 'PUT') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(candIdMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found')
      const updated = await updateCandidateCore(claims, candIdMatch[1], (req.body || {}) as Record<string, any>)
      return res.status(200).json(updated)
    }

    // ---- SLOTS ----
    if (path === '/api/v1/slots' && method === 'POST') {
      const claims = requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      const { startTime, endTime } = (req.body || {}) as { startTime?: string; endTime?: string }
      if (!startTime || !endTime) return problem(res, 400, 'Validation Error', 'startTime and endTime required')
      const slot = await createSlotCore(claims, startTime, endTime)
      return res.status(201).json(slot)
    }

    if (path === '/api/v1/slots/bulk' && method === 'POST') {
      const claims = requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      const slots: Array<{ startTime: string; endTime: string }> = (req.body as any)?.slots ?? []
      if (!slots.length) return problem(res, 400, 'Business Rule Violation', 'At least one slot is required')
      if (slots.length > 50) return problem(res, 400, 'Business Rule Violation', 'Cannot publish more than 50 slots in one call')
      const created: Array<Record<string, unknown>> = []
      for (const s of slots) {
        const overlap = await query(
          `SELECT 1 FROM interview_slots WHERE interviewer_id = $1 AND status <> 'CANCELLED' AND start_time < $3 AND end_time > $2`,
          [claims.sub, s.startTime, s.endTime],
        )
        if (overlap[0]) continue
        created.push(await createSlotCore(claims, s.startTime, s.endTime))
      }
      return res.status(201).json(created)
    }

    if (path === '/api/v1/slots/mine' && method === 'GET') {
      const claims = requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      const rows = await query(
        `SELECT s.id, s.interviewer_id, u.full_name AS interviewer_name, u.years_experience AS interviewer_experience,
                COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills,
                s.start_time, s.end_time, s.status
         FROM interview_slots s JOIN users u ON u.id = s.interviewer_id
         WHERE s.interviewer_id = $1 AND s.status = 'AVAILABLE' ORDER BY s.start_time ASC`,
        [claims.sub],
      )
      return res.status(200).json(rows.map(mapSlotRow))
    }

    if (path === '/api/v1/slots/mine/all' && method === 'GET') {
      const claims = requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      const rows = await query(
        `SELECT s.id, s.interviewer_id, u.full_name AS interviewer_name, u.years_experience AS interviewer_experience,
                COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills,
                s.start_time, s.end_time, s.status
         FROM interview_slots s JOIN users u ON u.id = s.interviewer_id
         WHERE s.interviewer_id = $1 ORDER BY s.start_time ASC`,
        [claims.sub],
      )
      return res.status(200).json(rows.map(mapSlotRow))
    }

    if (path === '/api/v1/slots/available' && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      const rows = await query(
        `SELECT s.id, s.interviewer_id, u.full_name AS interviewer_name, u.years_experience AS interviewer_experience,
                COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills,
                s.start_time, s.end_time, s.status
         FROM interview_slots s JOIN users u ON u.id = s.interviewer_id
         WHERE s.status = 'AVAILABLE' AND s.start_time > NOW() ORDER BY s.start_time ASC`,
      )
      return res.status(200).json(rows.map(mapSlotRow))
    }

    if (path === '/api/v1/slots/match' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const b = (req.body || {}) as Record<string, any>
      const matches = await matchSlotsCore({
        candidateId: String(b.candidateId),
        from: String(b.from),
        to: String(b.to),
        round: String(b.round || 'TECHNICAL'),
        minSkillOverlap: Number(b.minSkillOverlap ?? 1),
        requireExperienceMatch: b.requireExperienceMatch !== false,
      })
      return res.status(200).json(matches)
    }

    const slotIdMatch = path.match(/^\/api\/v1\/slots\/([^/]+)$/)
    if (slotIdMatch && method === 'DELETE') {
      const claims = requireAuth(req, res, ['INTERVIEWER', 'HR', 'ADMIN'])
      if (!claims) return
      const slotId = slotIdMatch[1]
      if (!isUuid(slotId)) return problem(res, 404, 'Not Found', 'Slot not found')
      await withTx(async (client) => {
        const rows = await client.query(`SELECT id, interviewer_id, status FROM interview_slots WHERE id = $1 FOR UPDATE`, [slotId])
        const slot = rows.rows[0]
        if (!slot) throw Object.assign(new Error('Slot not found'), { status: 404 })
        const owner = slot.interviewer_id === claims.sub
        const priv = claims.role === 'HR' || claims.role === 'ADMIN'
        if (!owner && !priv) throw Object.assign(new Error('Not allowed to cancel this slot'), { status: 409 })
        if (slot.status === 'BOOKED') throw Object.assign(new Error('Cannot cancel a booked slot — cancel the interview first'), { status: 409 })
        await client.query(`UPDATE interview_slots SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`, [slotId])
        await writeOutbox(client, 'xplore.slot.events', 'SLOT_CANCELLED', 'InterviewSlot', slotId, { interviewerId: slot.interviewer_id })
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'SLOT_CANCELLED', 'InterviewSlot', slotId, null)
      })
      return res.status(204).end()
    }

    // ---- INTERVIEWS ----
    if (path === '/api/v1/interviews' && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      return res.status(200).json(await fetchInterviewsWhere('', []))
    }

    if (path === '/api/v1/interviews/mine' && method === 'GET') {
      const claims = requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      return res.status(200).json(await fetchInterviewsWhere('WHERE i.interviewer_id = $1', [claims.sub]))
    }

    const intCandMatch = path.match(/^\/api\/v1\/interviews\/candidate\/([^/]+)$/)
    if (intCandMatch && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      return res.status(200).json(await fetchInterviewsWhere('WHERE i.candidate_id = $1', [intCandMatch[1]]))
    }

    if (path === '/api/v1/interviews' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const b = (req.body || {}) as Record<string, any>
      if (Array.isArray(b.additionalSlotIds) && b.additionalSlotIds.length > 0) {
        return problem(res, 409, 'Business Rule Violation', 'One interview cannot book two slots. Provide a single slotId only.')
      }
      const idemHeader = req.headers['idempotency-key']
      const idempotencyKey = (typeof idemHeader === 'string' ? idemHeader : b.idempotencyKey) || null
      const outcome = await withTx((client) =>
        bookInterviewTx(client, {
          scheduledById: claims.sub,
          scheduledByEmail: claims.email,
          candidateId: String(b.candidateId),
          slotId: String(b.slotId),
          round: String(b.round || 'TECHNICAL'),
          notes: b.notes,
          meetingLink: b.meetingLink,
          idempotencyKey,
          enforceFit: true,
        }),
      )
      const list = await fetchInterviewsWhere('WHERE i.id = $1', [outcome.id])
      return res.status(outcome.replayed ? 200 : 201).json(list[0])
    }

    const icsMatch = path.match(/^\/api\/v1\/interviews\/([^/]+)\/calendar\.ics$/)
    if (icsMatch && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      const rows = await query(
        `SELECT i.id, i.created_at, i.round, i.status, i.meeting_link,
                s.start_time, s.end_time,
                c.full_name AS candidate_name, c.email AS candidate_email, c.years_experience AS candidate_exp,
                COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS candidate_skills,
                iu.full_name AS interviewer_name, iu.email AS interviewer_email,
                sb.full_name AS scheduled_by_name, sb.email AS scheduled_by_email
         FROM interviews i
         JOIN candidates c ON c.id = i.candidate_id
         JOIN users iu ON iu.id = i.interviewer_id
         JOIN users sb ON sb.id = i.scheduled_by_id
         JOIN interview_slots s ON s.id = i.slot_id
         WHERE i.id = $1`,
        [icsMatch[1]],
      )
      const r = rows[0]
      if (!r) return problem(res, 404, 'Not Found', 'Interview not found')
      const ics = buildIcs({
        id: r.id,
        createdAt: r.created_at,
        startTime: r.start_time,
        endTime: r.end_time,
        round: r.round,
        status: r.status,
        meetingLink: r.meeting_link || '',
        candidateName: r.candidate_name,
        candidateEmail: r.candidate_email,
        candidateExp: Number(r.candidate_exp ?? 0),
        candidateSkills: r.candidate_skills ?? [],
        interviewerName: r.interviewer_name,
        interviewerEmail: r.interviewer_email,
        scheduledByName: r.scheduled_by_name,
        scheduledByEmail: r.scheduled_by_email,
      })
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="xplore-interview-${r.id.slice(0, 8)}.ics"`)
      return res.status(200).send(ics)
    }

    const statusMatch = path.match(/^\/api\/v1\/interviews\/([^/]+)\/status$/)
    if (statusMatch && method === 'PATCH') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN', 'INTERVIEWER'])
      if (!claims) return
      const id = statusMatch[1]
      const { status, notes } = (req.body || {}) as { status?: string; notes?: string }
      if (!status) return problem(res, 400, 'Validation Error', 'status is required')
      let releasedSlotId: string | null = null
      await withTx(async (client) => {
        const resRow = await client.query(`SELECT id, status, slot_id FROM interviews WHERE id = $1 FOR UPDATE`, [id])
        const interview = resRow.rows[0]
        if (!interview) throw Object.assign(new Error('Interview not found'), { status: 404 })
        if (interview.status === 'CANCELLED' && status !== 'CANCELLED') {
          throw Object.assign(new Error('A cancelled interview cannot be reopened — book a new slot instead'), { status: 409 })
        }
        if (interview.status === 'COMPLETED' && status === 'SCHEDULED') {
          throw Object.assign(new Error('A completed interview cannot move back to scheduled'), { status: 409 })
        }
        if (status === 'CANCELLED' && interview.status === 'SCHEDULED') {
          await client.query(`UPDATE interviews SET status = 'CANCELLED', active_slot_id = NULL, notes = COALESCE($2, notes), updated_at = NOW() WHERE id = $1`, [id, notes ?? null])
          await client.query(`UPDATE interview_slots SET status = 'AVAILABLE', updated_at = NOW() WHERE id = $1`, [interview.slot_id])
          releasedSlotId = interview.slot_id
          await writeOutbox(client, 'xplore.slot.events', 'SLOT_RELEASED', 'InterviewSlot', interview.slot_id, { interviewId: id })
          await writeOutbox(client, 'xplore.interview.events', 'INTERVIEW_CANCELLED', 'Interview', id, { reason: notes || 'cancelled' })
        } else {
          await client.query(`UPDATE interviews SET status = $2, notes = COALESCE($3, notes), updated_at = NOW() WHERE id = $1`, [id, status, notes ?? null])
        }
        await writeAudit(client, { id: claims.sub, email: claims.email }, `INTERVIEW_${status}`, 'Interview', id, `from ${interview.status} to ${status}`)
      })
      if (releasedSlotId) await tryBackfillFromWaitlist(releasedSlotId, { id: claims.sub, email: claims.email })
      const updated = await fetchInterviewsWhere('WHERE i.id = $1', [id])
      return res.status(200).json(updated[0])
    }

    const reschedMatch = path.match(/^\/api\/v1\/interviews\/([^/]+)\/reschedule$/)
    if (reschedMatch && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const id = reschedMatch[1]
      const { newSlotId, reason } = (req.body || {}) as { newSlotId?: string; reason?: string }
      if (!newSlotId) return problem(res, 400, 'Validation Error', 'newSlotId is required')
      let oldSlotId: string | null = null
      await withTx(async (client) => {
        const iRes = await client.query(`SELECT id, status, slot_id, candidate_id, round, notes FROM interviews WHERE id = $1 FOR UPDATE`, [id])
        const interview = iRes.rows[0]
        if (!interview) throw Object.assign(new Error('Interview not found'), { status: 404 })
        if (interview.status !== 'SCHEDULED') throw Object.assign(new Error('Only a scheduled interview can be rescheduled'), { status: 409 })
        if (interview.slot_id === newSlotId) throw Object.assign(new Error('Interview is already on that slot'), { status: 409 })

        const nsRes = await client.query(
          `SELECT s.id, s.status, s.interviewer_id, s.start_time, s.end_time, u.department, u.years_experience,
                  COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS skills
           FROM interview_slots s JOIN users u ON u.id = s.interviewer_id WHERE s.id = $1 FOR UPDATE OF s`,
          [newSlotId],
        )
        const ns = nsRes.rows[0]
        if (!ns) throw Object.assign(new Error('Target slot not found'), { status: 404 })
        if (ns.status !== 'AVAILABLE') throw Object.assign(new Error('Target slot is not available'), { status: 409 })
        if (!eligibleForRound(ns.department, ns.skills ?? [], Number(ns.years_experience ?? 0), interview.round)) {
          throw Object.assign(new Error(`Target interviewer is not on the panel for ${String(interview.round).replace(/_/g, ' ')}`), { status: 409 })
        }
        const overlap = await client.query(
          `SELECT 1 FROM interviews i JOIN interview_slots s ON s.id = i.slot_id
           WHERE i.candidate_id = $1 AND i.id <> $2 AND i.status = 'SCHEDULED'
             AND s.start_time < $4 AND s.end_time > $3`,
          [interview.candidate_id, id, ns.start_time, ns.end_time],
        )
        if (overlap.rows[0]) throw Object.assign(new Error('Candidate has another interview overlapping the new time'), { status: 409 })

        oldSlotId = interview.slot_id
        await client.query(`UPDATE interview_slots SET status = 'BOOKED', updated_at = NOW() WHERE id = $1`, [newSlotId])
        await client.query(`UPDATE interview_slots SET status = 'AVAILABLE', updated_at = NOW() WHERE id = $1`, [oldSlotId])
        const nextNotes = reason ? `${interview.notes ? interview.notes + ' | ' : ''}Rescheduled: ${reason}` : interview.notes
        await client.query(
          `UPDATE interviews SET slot_id = $2, active_slot_id = $2, interviewer_id = $3, notes = $4, updated_at = NOW() WHERE id = $1`,
          [id, newSlotId, ns.interviewer_id, nextNotes],
        )
        await writeOutbox(client, 'xplore.interview.events', 'INTERVIEW_RESCHEDULED', 'Interview', id, { fromSlotId: oldSlotId, toSlotId: newSlotId })
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'INTERVIEW_RESCHEDULED', 'Interview', id, `${oldSlotId} -> ${newSlotId}`)
      })
      if (oldSlotId) await tryBackfillFromWaitlist(oldSlotId, { id: claims.sub, email: claims.email })
      const updated = await fetchInterviewsWhere('WHERE i.id = $1', [id])
      return res.status(200).json(updated[0])
    }

    // ---- FEEDBACK / SCORECARDS ----
    if (path === '/api/v1/feedback' && method === 'POST') {
      const claims = requireAuth(req, res)
      if (!claims) return
      const b = (req.body || {}) as Record<string, any>
      const interviewId = String(b.interviewId || '')
      const overallRating = Number(b.overallRating ?? 0)
      const recommendation = String(b.recommendation || 'HIRE')
      const skillRatings: Record<string, number> = b.skillRatings || {}
      const strengths = b.strengths ? String(b.strengths).trim() : null
      const concerns = b.concerns ? String(b.concerns).trim() : null
      if (!strengths && !concerns && Object.keys(skillRatings).length === 0) {
        return problem(res, 400, 'Invalid Request', 'Please add strengths, concerns, or at least one skill rating before submitting')
      }

      const fbId = await withTx(async (client) => {
        const iRes = await client.query(
          `SELECT i.id, i.status, i.round, i.interviewer_id, i.candidate_id, c.status AS cand_status, c.stage AS cand_stage
           FROM interviews i JOIN candidates c ON c.id = i.candidate_id WHERE i.id = $1 FOR UPDATE`,
          [interviewId],
        )
        const iv = iRes.rows[0]
        if (!iv) throw Object.assign(new Error('Interview not found'), { status: 404 })
        const assigned = iv.interviewer_id === claims.sub
        const priv = claims.role === 'HR' || claims.role === 'ADMIN'
        if (!assigned && !priv) throw Object.assign(new Error('Only the assigned interviewer can submit this scorecard'), { status: 409 })
        if (iv.status === 'CANCELLED') throw Object.assign(new Error('Cannot submit feedback for a cancelled interview'), { status: 409 })
        const dup = await client.query(`SELECT 1 FROM interview_feedback WHERE interview_id = $1`, [interviewId])
        if (dup.rows[0]) throw Object.assign(new Error('Feedback already submitted for this interview'), { status: 409 })

        const id = randomUUID()
        await client.query(
          `INSERT INTO interview_feedback (id, concerns, created_at, interview_id, interviewer_id, overall_rating, recommendation, strengths)
           VALUES ($1, $2, NOW(), $3, $4, $5, $6, $7)`,
          [id, concerns, interviewId, iv.interviewer_id, overallRating, recommendation, strengths],
        )
        for (const [k, v] of Object.entries(skillRatings)) {
          await client.query(
            `INSERT INTO feedback_skill_ratings (feedback_id, rating, skill) VALUES ($1, $2, $3)`,
            [id, Number(v), normalizeSkill(k)],
          )
        }
        if (iv.status === 'SCHEDULED') {
          await client.query(`UPDATE interviews SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1`, [interviewId])
        }
        if (recommendation === 'STRONG_NO_HIRE' && iv.cand_status !== 'HIRED') {
          await client.query(`UPDATE candidates SET status = 'REJECTED', stage = 'REJECTED', updated_at = NOW() WHERE id = $1`, [iv.candidate_id])
        } else if (iv.round === 'HR_ROUND' && (recommendation === 'HIRE' || recommendation === 'STRONG_HIRE') && iv.cand_stage !== 'HIRED' && iv.cand_stage !== 'REJECTED') {
          if (stageIdx('OFFER') > stageIdx(iv.cand_stage)) {
            await client.query(`UPDATE candidates SET stage = 'OFFER', updated_at = NOW() WHERE id = $1`, [iv.candidate_id])
          }
        }
        await writeOutbox(client, 'xplore.feedback.events', 'FEEDBACK_SUBMITTED', 'InterviewFeedback', id, { interviewId, overallRating, recommendation })
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'FEEDBACK_SUBMITTED', 'Interview', interviewId, `${overallRating}/5 ${recommendation}`)
        return id
      })
      const rows = await fetchFeedbackWhere('WHERE f.id = $1', [fbId])
      return res.status(201).json(rows[0])
    }

    if (path === '/api/v1/feedback/mine' && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      return res.status(200).json(await fetchFeedbackWhere('WHERE f.interviewer_id = $1', [claims.sub]))
    }

    const fbCandMatch = path.match(/^\/api\/v1\/feedback\/candidate\/([^/]+)$/)
    if (fbCandMatch && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      return res.status(200).json(await fetchFeedbackWhere('WHERE i.candidate_id = $1', [fbCandMatch[1]]))
    }

    const fbIvMatch = path.match(/^\/api\/v1\/feedback\/interview\/([^/]+)$/)
    if (fbIvMatch && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      const rows = await fetchFeedbackWhere('WHERE f.interview_id = $1', [fbIvMatch[1]])
      if (!rows[0]) return problem(res, 404, 'Not Found', 'No feedback for interview')
      return res.status(200).json(rows[0])
    }

    // ---- WAITLIST ----
    if (path === '/api/v1/waitlist' && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const rows = await query(
        `SELECT w.id, w.candidate_id, c.full_name AS candidate_name, w.desired_round,
                w.window_start, w.window_end, w.priority, w.active, w.fulfilled_interview_id, w.created_at
         FROM waitlist_entries w JOIN candidates c ON c.id = w.candidate_id
         WHERE w.active = TRUE
         ORDER BY w.priority DESC, w.created_at ASC`,
      )
      return res.status(200).json(rows.map((w) => ({
        id: w.id,
        candidateId: w.candidate_id,
        candidateName: w.candidate_name,
        desiredRound: w.desired_round,
        windowStart: w.window_start,
        windowEnd: w.window_end,
        priority: Number(w.priority ?? 0),
        active: Boolean(w.active),
        fulfilledInterviewId: w.fulfilled_interview_id ?? undefined,
        createdAt: w.created_at,
      })))
    }

    if (path === '/api/v1/waitlist' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const b = (req.body || {}) as Record<string, any>
      const entry = await withTx(async (client) => {
        const cRes = await client.query(`SELECT id, full_name, status FROM candidates WHERE id = $1`, [b.candidateId])
        const c = cRes.rows[0]
        if (!c) throw Object.assign(new Error('Candidate not found'), { status: 404 })
        if (c.status !== 'ACTIVE') throw Object.assign(new Error('Only active candidates can be added to the waitlist'), { status: 409 })
        const dup = await client.query(`SELECT 1 FROM waitlist_entries WHERE candidate_id = $1 AND active = TRUE`, [c.id])
        if (dup.rows[0]) throw Object.assign(new Error('Candidate is already on the waitlist'), { status: 409 })
        const id = randomUUID()
        await client.query(
          `INSERT INTO waitlist_entries (id, active, candidate_id, created_at, desired_round, priority, window_end, window_start)
           VALUES ($1, TRUE, $2, NOW(), $3, $4, $5, $6)`,
          [id, c.id, b.desiredRound || 'TECHNICAL', Number(b.priority ?? 0), b.windowEnd, b.windowStart],
        )
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'WAITLIST_ADDED', 'WaitlistEntry', id, c.full_name)
        return {
          id,
          candidateId: c.id,
          candidateName: c.full_name,
          desiredRound: b.desiredRound || 'TECHNICAL',
          windowStart: b.windowStart,
          windowEnd: b.windowEnd,
          priority: Number(b.priority ?? 0),
          active: true,
          createdAt: new Date().toISOString(),
        }
      })
      return res.status(201).json(entry)
    }

    const wlMatch = path.match(/^\/api\/v1\/waitlist\/([^/]+)$/)
    if (wlMatch && method === 'DELETE') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      await query(`UPDATE waitlist_entries SET active = FALSE WHERE id = $1`, [wlMatch[1]])
      await writeAudit(getPool(), { id: claims.sub, email: claims.email }, 'WAITLIST_REMOVED', 'WaitlistEntry', wlMatch[1], null)
      return res.status(204).end()
    }

    // ---- ANALYTICS ----
    if (path === '/api/v1/analytics/dashboard' && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      return res.status(200).json(await buildDashboard())
    }

    if (path === '/api/v1/analytics/events' && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 25)))
      const rows = await query(
        `SELECT id, topic, event_type, aggregate_type, aggregate_id, status, attempts, created_at, published_at
         FROM outbox_events ORDER BY created_at DESC LIMIT $1`,
        [limit],
      )
      return res.status(200).json(rows.map((e) => ({
        id: e.id,
        topic: e.topic,
        eventType: e.event_type,
        aggregateType: e.aggregate_type,
        aggregateId: e.aggregate_id,
        status: e.status,
        attempts: Number(e.attempts ?? 0),
        createdAt: e.created_at,
        publishedAt: e.published_at ?? undefined,
      })))
    }

    if (path === '/api/v1/analytics/audit' && method === 'GET') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)))
      const rows = await query(
        `SELECT id, actor_email, action, entity_type, entity_id, details, created_at
         FROM audit_logs ORDER BY created_at DESC LIMIT $1`,
        [limit],
      )
      return res.status(200).json(rows.map((a) => ({
        id: a.id,
        actorEmail: a.actor_email || 'system',
        action: a.action,
        entityType: a.entity_type,
        entityId: a.entity_id || '',
        details: a.details ?? undefined,
        createdAt: a.created_at,
      })))
    }

    // ---- AI ENDPOINTS ----
    if (path === '/api/v1/ai/status' && method === 'GET') {
      const claims = requireAuth(req, res)
      if (!claims) return
      return res.status(200).json({
        activeProvider: 'heuristic-local',
        remoteEnabled: false,
        capabilities: ['resume-parsing', 'semantic-match-explain', 'question-generation', 'feedback-summarization', 'scheduling-copilot'],
        note: 'Running on built-in heuristics directly on Vercel Serverless Functions.',
      })
    }

    if (path === '/api/v1/ai/parse-resume' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const { resumeText, candidateId } = (req.body || {}) as { resumeText?: string; candidateId?: string }
      if (!resumeText || !resumeText.trim()) return problem(res, 400, 'Validation Error', 'resumeText is required')
      const parsed = heuristicParseResume(resumeText)
      if (candidateId && isUuid(candidateId)) {
        await withTx(async (client) => {
          await client.query(
            `UPDATE candidates SET resume_text = lo_from_bytea(0, convert_to($2, 'UTF8')), updated_at = NOW() WHERE id = $1`,
            [candidateId, resumeText],
          )
          if (parsed.yearsExperience !== null) {
            await client.query(`UPDATE candidates SET years_experience = $2 WHERE id = $1`, [candidateId, parsed.yearsExperience])
          }
          if (parsed.skills.length) {
            await client.query(`DELETE FROM candidate_skills WHERE candidate_id = $1`, [candidateId])
            for (const s of parsed.skills) {
              await client.query(`INSERT INTO candidate_skills (candidate_id, skill) VALUES ($1, $2)`, [candidateId, s])
            }
          }
        })
        parsed.appliedToCandidate = true
      }
      return res.status(200).json(parsed)
    }

    if (path === '/api/v1/ai/explain-match' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const { candidateId, slotId } = (req.body || {}) as { candidateId?: string; slotId?: string }
      const cRows = await query(
        `SELECT c.id, c.full_name, c.years_experience, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills FROM candidates c WHERE c.id = $1`,
        [candidateId],
      )
      const sRows = await query(
        `SELECT s.id, u.full_name, u.years_experience, COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS skills FROM interview_slots s JOIN users u ON u.id = s.interviewer_id WHERE s.id = $1`,
        [slotId],
      )
      if (!cRows[0] || !sRows[0]) return problem(res, 404, 'Not Found', 'Candidate or slot not found')
      return res.status(200).json(heuristicExplainMatch({
        candidateId: cRows[0].id,
        slotId: sRows[0].id,
        candidateName: cRows[0].full_name,
        interviewerName: sRows[0].full_name,
        candidateSkills: cRows[0].skills ?? [],
        interviewerSkills: sRows[0].skills ?? [],
        candidateExp: Number(cRows[0].years_experience ?? 0),
        interviewerExp: Number(sRows[0].years_experience ?? 0),
      }))
    }

    if (path === '/api/v1/ai/questions' && method === 'POST') {
      const claims = requireAuth(req, res)
      if (!claims) return
      const { candidateId, round, count } = (req.body || {}) as { candidateId?: string; round?: string; count?: number }
      const cRows = await query(
        `SELECT c.id, c.full_name, c.years_experience, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills FROM candidates c WHERE c.id = $1`,
        [candidateId],
      )
      if (!cRows[0]) return problem(res, 404, 'Not Found', 'Candidate not found')
      return res.status(200).json(heuristicQuestions({
        candidateId: cRows[0].id,
        candidateName: cRows[0].full_name,
        skills: cRows[0].skills ?? [],
        yearsExperience: Number(cRows[0].years_experience ?? 0),
        round: round || 'TECHNICAL',
        count: Number(count ?? 6),
      }))
    }

    if (path === '/api/v1/ai/summarize-candidate' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const { candidateId } = (req.body || {}) as { candidateId?: string }
      const cRows = await query(`SELECT id, full_name FROM candidates WHERE id = $1`, [candidateId])
      if (!cRows[0]) return problem(res, 404, 'Not Found', 'Candidate not found')
      const fbRows = await query(
        `SELECT f.id, f.overall_rating, f.recommendation, f.strengths, f.concerns,
                COALESCE((SELECT json_object_agg(r.skill, r.rating) FROM feedback_skill_ratings r WHERE r.feedback_id = f.id), '{}'::json) AS skill_ratings
         FROM interview_feedback f JOIN interviews i ON i.id = f.interview_id WHERE i.candidate_id = $1`,
        [candidateId],
      )
      return res.status(200).json(heuristicSummarizeCandidate({
        candidateId: cRows[0].id,
        candidateName: cRows[0].full_name,
        feedbacks: fbRows as any,
      }))
    }

    if (path === '/api/v1/ai/copilot' && method === 'POST') {
      const claims = requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const { prompt, autoBook } = (req.body || {}) as { prompt?: string; autoBook?: boolean }
      if (!prompt || !prompt.trim()) return problem(res, 400, 'Validation Error', 'prompt is required')
      const cands = await query(
        `SELECT c.id, c.full_name, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills
         FROM candidates c WHERE c.status = 'ACTIVE'`,
      )
      const intent = interpretCopilotPrompt(prompt, cands as any)
      if (!intent.candidateId) {
        return res.status(200).json({
          interpretedIntent: intent.interpreted,
          requiredSkills: intent.skills,
          windowStart: intent.windowStart,
          windowEnd: intent.windowEnd,
          proposedSlots: [],
          message: intent.interpreted,
          provider: 'heuristic-local',
        })
      }
      const matches = await matchSlotsCore({
        candidateId: intent.candidateId,
        from: intent.windowStart,
        to: intent.windowEnd,
        round: intent.round,
        minSkillOverlap: 1,
        requireExperienceMatch: true,
      })
      let bookedInterview: unknown = undefined
      if (autoBook && matches.length) {
        const topSlot = (matches[0].slot as any).id
        const outcome = await withTx((client) =>
          bookInterviewTx(client, {
            scheduledById: claims.sub,
            scheduledByEmail: claims.email,
            candidateId: intent.candidateId!,
            slotId: topSlot,
            round: intent.round,
            notes: `Booked by AI copilot: ${prompt}`,
            enforceFit: true,
          }),
        )
        await writeAudit(getPool(), { id: claims.sub, email: claims.email }, 'COPILOT_INTERVIEW_SCHEDULED', 'Interview', outcome.id, prompt)
        bookedInterview = (await fetchInterviewsWhere('WHERE i.id = $1', [outcome.id]))[0]
      }
      return res.status(200).json({
        interpretedIntent: intent.interpreted,
        candidateId: intent.candidateId,
        candidateName: intent.candidateName,
        requiredSkills: intent.skills,
        windowStart: intent.windowStart,
        windowEnd: intent.windowEnd,
        proposedSlots: matches.slice(0, 10),
        bookedInterview,
        message: bookedInterview
          ? `Booked the top ${intent.round.replace(/_/g, ' ')} slot for ${intent.candidateName}.`
          : `Found ${matches.length} matching ${intent.round.replace(/_/g, ' ')} slot(s) for ${intent.candidateName}.`,
        provider: 'heuristic-local',
      })
    }

    return problem(res, 404, 'Not Found', `No route for ${method} ${path}`)
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500
    if (status >= 500) {
      console.error('[xplore-api]', method, path, err)
    }
    return problem(
      res,
      status,
      status === 409 ? 'Business Rule Violation' : status === 404 ? 'Resource Not Found' : 'Server Error',
      err?.message || 'An unexpected error occurred',
    )
  }
}

async function updateCandidateCore(claims: { sub: string; email: string }, id: string, body: Record<string, any>) {
  return withTx(async (client) => {
    const curRes = await client.query(`SELECT id, full_name, status, stage FROM candidates WHERE id = $1 FOR UPDATE`, [id])
    const cur = curRes.rows[0]
    if (!cur) throw Object.assign(new Error('Candidate not found'), { status: 404 })

    const nextStatus = body.status ?? cur.status
    const nextStage = body.stage ?? cur.stage
    const attemptingHire = cur.status !== 'HIRED' && (nextStatus === 'HIRED' || nextStage === 'HIRED')
    if (attemptingHire) {
      const cntRes = await client.query(
        `SELECT COUNT(*)::int AS c FROM interview_feedback f JOIN interviews i ON i.id = f.interview_id WHERE i.candidate_id = $1`,
        [id],
      )
      const completed = Number(cntRes.rows[0]?.c ?? 0)
      if (completed < MIN_ROUNDS_FOR_HIRE) {
        throw Object.assign(
          new Error(`Cannot mark as hired yet — ${completed} of ${MIN_ROUNDS_FOR_HIRE} required interview rounds completed.`),
          { status: 409 },
        )
      }
    }

    let finalStatus = nextStatus
    let finalStage = nextStage
    if (body.status === 'HIRED' || body.stage === 'HIRED') {
      finalStatus = 'HIRED'
      finalStage = 'HIRED'
    } else if (body.status === 'REJECTED' || body.stage === 'REJECTED') {
      finalStatus = 'REJECTED'
      finalStage = 'REJECTED'
    }

    await client.query(
      `UPDATE candidates
       SET full_name = COALESCE($2, full_name),
           phone = COALESCE($3, phone),
           years_experience = COALESCE($4, years_experience),
           status = $5,
           stage = $6,
           target_role = COALESCE($7, target_role),
           notes = COALESCE($8, notes),
           updated_at = NOW()
       WHERE id = $1`,
      [
        id,
        body.fullName ? String(body.fullName).trim() : null,
        body.phone ?? null,
        body.yearsExperience !== undefined ? Number(body.yearsExperience) : null,
        finalStatus,
        finalStage,
        body.targetRole ?? null,
        body.notes ?? null,
      ],
    )
    if (Array.isArray(body.skills)) {
      await client.query(`DELETE FROM candidate_skills WHERE candidate_id = $1`, [id])
      for (const s of new Set((body.skills as string[]).map(normalizeSkill).filter(Boolean))) {
        await client.query(`INSERT INTO candidate_skills (candidate_id, skill) VALUES ($1, $2)`, [id, s])
      }
    }
    await writeAudit(client, { id: claims.sub, email: claims.email }, 'CANDIDATE_UPDATED', 'Candidate', id, `${cur.full_name} (status=${finalStatus}, stage=${finalStage})`)
    return fetchCandidateById(client, id)
  })
}

async function createSlotCore(claims: { sub: string; email: string }, startIso: string, endIso: string) {
  const start = new Date(startIso)
  const end = new Date(endIso)
  if (start.getTime() < Date.now() - 5 * 60_000) {
    throw Object.assign(new Error('Slot start time cannot be in the past'), { status: 409 })
  }
  const mins = (end.getTime() - start.getTime()) / 60_000
  if (mins < 15 || mins > 240) {
    throw Object.assign(new Error('Slot duration must be between 15 minutes and 4 hours'), { status: 409 })
  }
  return withTx(async (client) => {
    const overlap = await client.query(
      `SELECT 1 FROM interview_slots WHERE interviewer_id = $1 AND status <> 'CANCELLED' AND start_time < $3 AND end_time > $2`,
      [claims.sub, start.toISOString(), end.toISOString()],
    )
    if (overlap.rows[0]) {
      throw Object.assign(new Error('Slot overlaps with an existing slot for this interviewer'), { status: 409 })
    }
    const id = randomUUID()
    await client.query(
      `INSERT INTO interview_slots (id, created_at, end_time, interviewer_id, start_time, status, updated_at, version)
       VALUES ($1, NOW(), $2, $3, $4, 'AVAILABLE', NOW(), 0)`,
      [id, end.toISOString(), claims.sub, start.toISOString()],
    )
    await writeOutbox(client, 'xplore.slot.events', 'SLOT_CREATED', 'InterviewSlot', id, { interviewerId: claims.sub })
    await writeAudit(client, { id: claims.sub, email: claims.email }, 'SLOT_CREATED', 'InterviewSlot', id, `${start.toISOString()} -> ${end.toISOString()}`)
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

async function fetchFeedbackWhere(whereSql: string, params: unknown[]) {
  const rows = await query(
    `SELECT f.id, f.interview_id, i.candidate_id, c.full_name AS candidate_name,
            u.full_name AS interviewer_name, i.round, f.overall_rating, f.recommendation,
            f.strengths, f.concerns, f.ai_summary, f.created_at,
            COALESCE((SELECT json_object_agg(r.skill, r.rating) FROM feedback_skill_ratings r WHERE r.feedback_id = f.id), '{}'::json) AS skill_ratings
     FROM interview_feedback f
     JOIN interviews i ON i.id = f.interview_id
     JOIN candidates c ON c.id = i.candidate_id
     JOIN users u ON u.id = f.interviewer_id
     ${whereSql}
     ORDER BY f.created_at DESC`,
    params,
  )
  return rows.map((f) => ({
    id: f.id,
    interviewId: f.interview_id,
    candidateId: f.candidate_id,
    candidateName: f.candidate_name,
    interviewerName: f.interviewer_name,
    round: f.round,
    overallRating: Number(f.overall_rating),
    recommendation: f.recommendation,
    skillRatings: f.skill_ratings || {},
    strengths: f.strengths ?? undefined,
    concerns: f.concerns ?? undefined,
    aiSummary: f.ai_summary ?? undefined,
    createdAt: f.created_at,
  }))
}

async function buildDashboard() {
  const [countsRow] = await query(
    `SELECT
       (SELECT COUNT(*)::int FROM candidates) AS total_candidates,
       (SELECT COUNT(*)::int FROM users WHERE role = 'INTERVIEWER' AND active = TRUE) AS total_interviewers,
       (SELECT COUNT(*)::int FROM interviews WHERE status = 'SCHEDULED') AS iv_scheduled,
       (SELECT COUNT(*)::int FROM interviews WHERE status = 'COMPLETED') AS iv_completed,
       (SELECT COUNT(*)::int FROM interviews WHERE status = 'CANCELLED') AS iv_cancelled,
       (SELECT COUNT(*)::int FROM interviews WHERE status = 'NO_SHOW') AS iv_noshow,
       (SELECT COUNT(*)::int FROM interview_slots) AS slots_total,
       (SELECT COUNT(*)::int FROM interview_slots WHERE status = 'AVAILABLE') AS slots_available,
       (SELECT COUNT(*)::int FROM interview_slots WHERE status = 'BOOKED') AS slots_booked,
       (SELECT COUNT(*)::int FROM interview_slots WHERE status = 'CANCELLED') AS slots_cancelled,
       (SELECT COUNT(*)::int FROM interviews i JOIN interview_slots s ON s.id = i.slot_id WHERE i.status = 'SCHEDULED' AND s.start_time BETWEEN NOW() AND NOW() + INTERVAL '7 days') AS upcoming_7d,
       (SELECT COUNT(*)::int FROM interview_feedback) AS feedback_count`,
  )
  const usable = Math.max(0, countsRow.slots_total - countsRow.slots_cancelled)
  const finished = countsRow.iv_completed + countsRow.iv_noshow

  const stageRows = await query(`SELECT stage, COUNT(*)::int AS c FROM candidates GROUP BY stage`)
  const candidatesByStage: Record<string, number> = {}
  for (const s of STAGE_ORDER) candidatesByStage[s] = 0
  for (const r of stageRows) candidatesByStage[r.stage] = Number(r.c)

  const interviewers = await query(
    `SELECT u.id, u.full_name, u.years_experience,
            COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS skills,
            (SELECT COUNT(*)::int FROM interview_slots s WHERE s.interviewer_id = u.id AND s.status <> 'CANCELLED') AS slots_pub,
            (SELECT COUNT(*)::int FROM interview_slots s WHERE s.interviewer_id = u.id AND s.status = 'BOOKED') AS slots_booked,
            (SELECT COUNT(*)::int FROM interview_feedback f WHERE f.interviewer_id = u.id) AS fb_cnt,
            (SELECT AVG(f.overall_rating)::float FROM interview_feedback f WHERE f.interviewer_id = u.id) AS avg_rating
     FROM users u WHERE u.role = 'INTERVIEWER' AND u.active = TRUE`,
  )
  const interviewerLoad = interviewers.map((u) => {
    const pub = Number(u.slots_pub ?? 0)
    const booked = Number(u.slots_booked ?? 0)
    return {
      interviewerId: u.id,
      name: u.full_name,
      yearsExperience: Number(u.years_experience ?? 0),
      slotsPublished: pub,
      interviewsBooked: booked,
      feedbackSubmitted: Number(u.fb_cnt ?? 0),
      averageRatingGiven: u.avg_rating !== null ? Math.round(Number(u.avg_rating) * 10) / 10 : undefined,
      utilizationPct: pub === 0 ? 0 : Math.round((booked * 1000) / pub) / 10,
    }
  }).sort((a, b) => b.utilizationPct - a.utilizationPct)

  const demandRows = await query(
    `SELECT LOWER(TRIM(cs.skill)) AS skill, COUNT(*)::int AS c
     FROM candidate_skills cs JOIN candidates c ON c.id = cs.candidate_id
     WHERE c.status = 'ACTIVE' GROUP BY LOWER(TRIM(cs.skill))`,
  )
  const supplyMap = new Map<string, number>()
  for (const u of interviewers) {
    for (const s of (u.skills ?? []) as string[]) {
      const k = normalizeSkill(s)
      supplyMap.set(k, (supplyMap.get(k) ?? 0) + 1)
    }
  }
  const skillGaps = demandRows.map((d) => {
    const supply = supplyMap.get(d.skill) ?? 0
    const demand = Number(d.c)
    return {
      skill: d.skill,
      candidateDemand: demand,
      interviewerSupply: supply,
      status: supply === 0 ? 'UNCOVERED' : demand > supply * 4 ? 'STRAINED' : 'HEALTHY',
    }
  }).sort((a, b) => {
    const rank = (st: string) => (st === 'UNCOVERED' ? 0 : st === 'STRAINED' ? 1 : 2)
    return rank(a.status) - rank(b.status) || b.candidateDemand - a.candidateDemand
  })

  const outboxRows = await query(`SELECT LOWER(status) AS st, COUNT(*)::int AS c FROM outbox_events GROUP BY LOWER(status)`)
  const outbox: Record<string, number> = { sent: 0, pending: 0, failed: 0 }
  for (const o of outboxRows) outbox[o.st] = Number(o.c)

  return {
    totalCandidates: countsRow.total_candidates,
    totalInterviewers: countsRow.total_interviewers,
    interviewsScheduled: countsRow.iv_scheduled,
    interviewsCompleted: countsRow.iv_completed,
    interviewsCancelled: countsRow.iv_cancelled,
    interviewsNoShow: countsRow.iv_noshow,
    slotsTotal: countsRow.slots_total,
    slotsAvailable: countsRow.slots_available,
    slotsBooked: countsRow.slots_booked,
    slotsCancelled: countsRow.slots_cancelled,
    slotUtilizationPct: usable === 0 ? 0 : Math.round((countsRow.slots_booked * 1000) / usable) / 10,
    upcomingNext7Days: countsRow.upcoming_7d,
    feedbackSubmitted: countsRow.feedback_count,
    feedbackCoveragePct: finished === 0 ? 0 : Math.min(100, Math.round((countsRow.feedback_count * 1000) / finished) / 10),
    candidatesByStage,
    interviewerLoad,
    skillGaps,
    outbox,
  }
}
