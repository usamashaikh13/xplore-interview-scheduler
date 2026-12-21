import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomBytes, randomUUID } from 'crypto'
import { z } from 'zod'
import {
  heuristicExplainMatch,
  heuristicParseResume,
  heuristicQuestions,
  heuristicSummarizeCandidate,
  interpretCopilotPrompt,
} from './_lib/ai.js'
import { buildIcs } from './_lib/ics.js'
import { normalizeSkill } from './_lib/skillGraph.js'
import { getConfig } from '../server/config/env.js'
import { getPool, isUuid, query, sha256, withTx, writeAudit, writeOutboxPending } from '../server/db/pool.js'
import { drainOutbox } from '../server/jobs/outboxWorker.js'
import {
  clearSessionCookie,
  enforceRateLimit,
  extractToken,
  getCorrelationId,
  hashPassword,
  issueToken,
  problem,
  requireAuth,
  setSessionCookie,
  validateBody,
  verifyJwt,
  verifyPassword,
} from '../server/middleware/security.js'
import {
  deleteConversation,
  getConversationDetail,
  handleChatMessage,
  listConversations,
  resolveProposal,
} from '../server/modules/chat/chatService.js'
import {
  createSlotTx,
  fetchInterviewsWhere,
  mapSlotRow,
  matchSlots,
  rescheduleInterview,
  scheduleInterview,
  stageIdx,
  updateInterviewStatus,
} from '../server/modules/interviews/booking.js'
import { logEvent } from '../server/observability/logger.js'

const ROUND_ENUM = z.enum(['SCREENING', 'TECHNICAL', 'SYSTEM_DESIGN', 'HIRING_MANAGER', 'HR_ROUND'])
const STAGE_ENUM = z.enum(['APPLIED', 'SCREENING', 'TECHNICAL', 'SYSTEM_DESIGN', 'HIRING_MANAGER', 'OFFER', 'HIRED', 'REJECTED'])
const CANDIDATE_STATUS_ENUM = z.enum(['ACTIVE', 'HIRED', 'REJECTED', 'WITHDRAWN'])
const INTERVIEW_STATUS_ENUM = z.enum(['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'])
const REC_ENUM = z.enum(['STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE'])

const LoginSchema = z.object({ email: z.string().email().max(180), password: z.string().min(1).max(128) })
const RegisterSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(8).max(72),
  fullName: z.string().min(2).max(120),
  role: z.enum(['HR', 'INTERVIEWER']).optional(),
  skills: z.array(z.string().max(80)).max(30).optional(),
  yearsExperience: z.number().int().min(0).max(50).optional(),
  department: z.string().max(120).optional(),
  inviteToken: z.string().max(128).optional(),
})
const InviteSchema = z.object({
  email: z.string().email().max(180),
  role: z.enum(['HR', 'INTERVIEWER']),
  department: z.string().max(120).optional(),
  skills: z.array(z.string().max(80)).max(30).optional(),
  yearsExperience: z.number().int().min(0).max(50).optional(),
  expiresInHours: z.number().int().min(1).max(168).optional(),
})
const CreateCandidateSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email().max(180),
  phone: z.string().max(40).optional(),
  skills: z.array(z.string().max(80)).max(40),
  yearsExperience: z.number().int().min(0).max(50).default(0),
  targetRole: z.string().max(120).optional(),
  resumeText: z.string().max(40_000).optional(),
  notes: z.string().max(500).optional(),
})
const UpdateCandidateSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  phone: z.string().max(40).optional(),
  skills: z.array(z.string().max(80)).max(40).optional(),
  yearsExperience: z.number().int().min(0).max(50).optional(),
  status: CANDIDATE_STATUS_ENUM.optional(),
  stage: STAGE_ENUM.optional(),
  targetRole: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
})
const SlotSchema = z.object({ startTime: z.string().datetime({ offset: true }), endTime: z.string().datetime({ offset: true }) })
const BulkSlotSchema = z.object({ slots: z.array(SlotSchema).min(1).max(50) })
const MatchSchema = z.object({
  candidateId: z.string().uuid(),
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  round: ROUND_ENUM.default('TECHNICAL'),
  minSkillOverlap: z.number().int().min(0).max(10).default(1),
  requireExperienceMatch: z.boolean().default(true),
})
const BookSchema = z.object({
  candidateId: z.string().uuid(),
  slotId: z.string().uuid(),
  round: ROUND_ENUM.default('TECHNICAL'),
  notes: z.string().max(500).optional(),
  meetingLink: z.string().url().max(300).optional().or(z.literal('')),
  idempotencyKey: z.string().max(128).optional(),
  additionalSlotIds: z.array(z.string().uuid()).optional(),
})
const StatusSchema = z.object({ status: INTERVIEW_STATUS_ENUM, notes: z.string().max(500).optional() })
const RescheduleSchema = z.object({ newSlotId: z.string().uuid(), reason: z.string().max(500).optional() })
const FeedbackSchema = z.object({
  interviewId: z.string().uuid(),
  overallRating: z.number().int().min(1).max(5),
  recommendation: REC_ENUM,
  skillRatings: z.record(z.string(), z.number().int().min(1).max(5)).optional(),
  strengths: z.string().max(2000).optional(),
  concerns: z.string().max(2000).optional(),
})
const WaitlistSchema = z.object({
  candidateId: z.string().uuid(),
  desiredRound: ROUND_ENUM.default('TECHNICAL'),
  windowStart: z.string().datetime({ offset: true }),
  windowEnd: z.string().datetime({ offset: true }),
  priority: z.number().int().min(0).max(100).default(0),
})
const ChatMsgSchema = z.object({
  message: z.string().min(1).max(1500),
  conversationId: z.string().uuid().optional(),
  timezone: z.string().max(64).optional(),
})

async function fetchUserById(id: string) {
  const rows = await query(
    `SELECT u.id, u.email, u.full_name, u.role, u.years_experience, u.department, u.active,
            COALESCE(array_agg(us.skill) FILTER (WHERE us.skill IS NOT NULL), '{}') AS skills
     FROM users u LEFT JOIN user_skills us ON us.user_id = u.id
     WHERE u.id = $1 GROUP BY u.id`,
    [id],
  )
  const r = rows[0]
  if (!r) return null
  return {
    id: r.id as string,
    email: r.email as string,
    fullName: r.full_name as string,
    role: r.role as 'HR' | 'INTERVIEWER' | 'ADMIN',
    skills: (r.skills ?? []) as string[],
    yearsExperience: Number(r.years_experience ?? 0),
    department: (r.department ?? null) as string | null,
  }
}

function mapCandidateRow(r: Record<string, any>) {
  const minRounds = getConfig().minRoundsForHire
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
    minRoundsForHire: minRounds,
    remainingRoundsForHire: Math.max(0, minRounds - completed),
    eligibleForHire: r.status === 'HIRED' || completed >= minRounds,
  }
}

async function fetchCandidates(all: boolean) {
  const rows = await query(
    `SELECT c.id, c.full_name, c.email, c.phone, c.years_experience, c.status, c.stage,
            c.target_role, c.notes, c.created_at,
            (c.resume_text IS NOT NULL) AS has_resume,
            COALESCE((SELECT array_agg(cs.skill ORDER BY cs.skill) FROM candidate_skills cs WHERE cs.candidate_id = c.id), '{}') AS skills,
            COALESCE((SELECT COUNT(*)::int FROM interview_feedback f JOIN interviews i ON i.id = f.interview_id WHERE i.candidate_id = c.id), 0) AS completed_rounds
     FROM candidates c ${all ? '' : `WHERE c.status = 'ACTIVE'`}
     ORDER BY c.created_at DESC LIMIT 200`,
  )
  return rows.map(mapCandidateRow)
}

async function fetchCandidateById(id: string) {
  const rows = await query(
    `SELECT c.id, c.full_name, c.email, c.phone, c.years_experience, c.status, c.stage,
            c.target_role, c.notes, c.created_at,
            (c.resume_text IS NOT NULL) AS has_resume,
            COALESCE((SELECT array_agg(cs.skill ORDER BY cs.skill) FROM candidate_skills cs WHERE cs.candidate_id = c.id), '{}') AS skills,
            COALESCE((SELECT COUNT(*)::int FROM interview_feedback f JOIN interviews i ON i.id = f.interview_id WHERE i.candidate_id = c.id), 0) AS completed_rounds
     FROM candidates c WHERE c.id = $1`,
    [id],
  )
  return rows[0] ? mapCandidateRow(rows[0]) : null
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

async function updateCandidateCore(claims: { sub: string; email: string }, id: string, body: z.infer<typeof UpdateCandidateSchema>, correlationId: string) {
  const minRounds = getConfig().minRoundsForHire
  return withTx(async (client) => {
    const curRes = await client.query(`SELECT id, full_name, status, stage FROM candidates WHERE id = $1 FOR UPDATE`, [id])
    const cur = curRes.rows[0]
    if (!cur) throw Object.assign(new Error('Candidate not found'), { status: 404 })

    const nextStatus = body.status ?? cur.status
    const nextStage = body.stage ?? cur.stage
    if (cur.status !== 'HIRED' && (nextStatus === 'HIRED' || nextStage === 'HIRED')) {
      const cntRes = await client.query(
        `SELECT COUNT(*)::int AS c FROM interview_feedback f JOIN interviews i ON i.id = f.interview_id WHERE i.candidate_id = $1`,
        [id],
      )
      const completed = Number(cntRes.rows[0]?.c ?? 0)
      if (completed < minRounds) {
        throw Object.assign(new Error(`Cannot mark as hired yet — ${completed} of ${minRounds} required interview rounds completed.`), { status: 409 })
      }
    }

    let finalStatus = nextStatus
    let finalStage = nextStage
    if (body.status === 'HIRED' || body.stage === 'HIRED') { finalStatus = 'HIRED'; finalStage = 'HIRED' }
    else if (body.status === 'REJECTED' || body.stage === 'REJECTED') { finalStatus = 'REJECTED'; finalStage = 'REJECTED' }

    await client.query(
      `UPDATE candidates
       SET full_name = COALESCE($2, full_name), phone = COALESCE($3, phone),
           years_experience = COALESCE($4, years_experience), status = $5, stage = $6,
           target_role = COALESCE($7, target_role), notes = COALESCE($8, notes), updated_at = NOW()
       WHERE id = $1`,
      [id, body.fullName?.trim() ?? null, body.phone ?? null, body.yearsExperience ?? null, finalStatus, finalStage, body.targetRole ?? null, body.notes ?? null],
    )
    if (body.skills) {
      await client.query(`DELETE FROM candidate_skills WHERE candidate_id = $1`, [id])
      for (const s of new Set(body.skills.map(normalizeSkill).filter(Boolean))) {
        await client.query(`INSERT INTO candidate_skills (candidate_id, skill) VALUES ($1, $2)`, [id, s])
      }
    }
    await writeAudit(client, { id: claims.sub, email: claims.email }, 'CANDIDATE_UPDATED', 'Candidate', id, `${cur.full_name} (${finalStatus}/${finalStage})`, correlationId)
    return (await client.query(
      `SELECT c.id, c.full_name, c.email, c.phone, c.years_experience, c.status, c.stage,
              c.target_role, c.notes, c.created_at, (c.resume_text IS NOT NULL) AS has_resume,
              COALESCE((SELECT array_agg(cs.skill ORDER BY cs.skill) FROM candidate_skills cs WHERE cs.candidate_id = c.id), '{}') AS skills,
              COALESCE((SELECT COUNT(*)::int FROM interview_feedback f JOIN interviews i ON i.id = f.interview_id WHERE i.candidate_id = c.id), 0) AS completed_rounds
       FROM candidates c WHERE c.id = $1`,
      [id],
    )).rows[0]
  }).then(mapCandidateRow)
}

async function buildDashboard() {
  const [c] = await query(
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
  const usable = Math.max(0, c.slots_total - c.slots_cancelled)
  const finished = c.iv_completed + c.iv_noshow
  const stageRows = await query(`SELECT stage, COUNT(*)::int AS c FROM candidates GROUP BY stage`)
  const candidatesByStage: Record<string, number> = {}
  for (const s of STAGE_ENUM.options) candidatesByStage[s] = 0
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
     FROM candidate_skills cs JOIN candidates ca ON ca.id = cs.candidate_id
     WHERE ca.status = 'ACTIVE' GROUP BY LOWER(TRIM(cs.skill))`,
  )
  const supplyMap = new Map<string, number>()
  for (const u of interviewers) {
    for (const s of (u.skills ?? []) as string[]) supplyMap.set(normalizeSkill(s), (supplyMap.get(normalizeSkill(s)) ?? 0) + 1)
  }
  const skillGaps = demandRows.map((d) => {
    const supply = supplyMap.get(d.skill) ?? 0
    const demand = Number(d.c)
    return { skill: d.skill, candidateDemand: demand, interviewerSupply: supply, status: supply === 0 ? 'UNCOVERED' : demand > supply * 4 ? 'STRAINED' : 'HEALTHY' }
  }).sort((a, b) => {
    const rk = (st: string) => (st === 'UNCOVERED' ? 0 : st === 'STRAINED' ? 1 : 2)
    return rk(a.status) - rk(b.status) || b.candidateDemand - a.candidateDemand
  })

  const outboxRows = await query(`SELECT LOWER(status) AS st, COUNT(*)::int AS c FROM outbox_events GROUP BY LOWER(status)`)
  const outbox: Record<string, number> = { sent: 0, pending: 0, failed: 0, dead_letter: 0 }
  for (const o of outboxRows) outbox[o.st] = Number(o.c)

  return {
    totalCandidates: c.total_candidates,
    totalInterviewers: c.total_interviewers,
    interviewsScheduled: c.iv_scheduled,
    interviewsCompleted: c.iv_completed,
    interviewsCancelled: c.iv_cancelled,
    interviewsNoShow: c.iv_noshow,
    slotsTotal: c.slots_total,
    slotsAvailable: c.slots_available,
    slotsBooked: c.slots_booked,
    slotsCancelled: c.slots_cancelled,
    slotUtilizationPct: usable === 0 ? 0 : Math.round((c.slots_booked * 1000) / usable) / 10,
    upcomingNext7Days: c.upcoming_7d,
    feedbackSubmitted: c.feedback_count,
    feedbackCoveragePct: finished === 0 ? 0 : Math.min(100, Math.round((c.feedback_count * 1000) / finished) / 10),
    candidatesByStage,
    interviewerLoad,
    skillGaps,
    outbox,
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const correlationId = getCorrelationId(req)
  const startedAt = Date.now()
  res.setHeader('X-Request-Id', correlationId)
  res.setHeader('Content-Type', 'application/json')
  if (req.method === 'OPTIONS') return res.status(204).end()

  const rawUrl = (req.url || '/').split('?')[0]
  const path = rawUrl.replace(/\/+$/, '') || '/'
  const method = (req.method || 'GET').toUpperCase()

  try {
    // ---- HEALTH / READINESS ----
    if ((path === '/actuator/health' || path === '/api/v1/health') && method === 'GET') {
      await query('SELECT 1')
      return res.status(200).json({ status: 'UP', runtime: 'vercel-serverless', requestId: correlationId })
    }

    // ---- DURABLE OUTBOX CRON WORKER (EVT-02) ----
    if (path === '/api/v1/jobs/drain' && (method === 'POST' || method === 'GET')) {
      const cfg = getConfig()
      const auth = req.headers.authorization || ''
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
      if (!cfg.cronSecret || bearer !== cfg.cronSecret) {
        return problem(res, 401, 'Unauthorized', 'Valid cron secret required', correlationId)
      }
      const summary = await drainOutbox(25)
      logEvent('info', 'jobs.drain_complete', { correlationId, ...summary })
      return res.status(200).json(summary)
    }

    // ---- AUTH ----
    if (path === '/api/v1/auth/login' && method === 'POST') {
      if (!(await enforceRateLimit(req, res, 'login', 20, 60))) return
      const body = validateBody(LoginSchema, req.body, res)
      if (!body) return
      const rows = await query(`SELECT id, email, password_hash, active FROM users WHERE LOWER(email) = LOWER($1)`, [body.email.trim()])
      const uRow = rows[0]
      if (!uRow || !uRow.active || !(await verifyPassword(body.password, uRow.password_hash))) {
        return problem(res, 401, 'Authentication Failed', 'Invalid email or password', correlationId)
      }
      const user = await fetchUserById(uRow.id)
      if (!user) return problem(res, 401, 'Authentication Failed', 'Invalid email or password', correlationId)
      const { token, expiresInSeconds } = issueToken(user)
      setSessionCookie(res, token, expiresInSeconds)
      return res.status(200).json({ accessToken: token, tokenType: 'Bearer', expiresInSeconds, user })
    }

    if (path === '/api/v1/auth/logout' && method === 'POST') {
      const { token } = extractToken(req)
      if (token) {
        const claims = verifyJwt(token)
        if (claims?.jti && claims.exp) {
          await query(
            `INSERT INTO revoked_tokens (jti, user_id, expires_at) VALUES ($1, $2, to_timestamp($3)) ON CONFLICT (jti) DO NOTHING`,
            [claims.jti, claims.sub, claims.exp],
          )
        }
      }
      clearSessionCookie(res)
      return res.status(204).end()
    }

    // SEC-01: Invite-only registration in production; public demo registration requires DEMO_MODE=true
    if (path === '/api/v1/auth/register' && method === 'POST') {
      if (!(await enforceRateLimit(req, res, 'register', 10, 60))) return
      const body = validateBody(RegisterSchema, req.body, res)
      if (!body) return
      const cfg = getConfig()
      const email = body.email.trim().toLowerCase()

      let assignedRole: 'HR' | 'INTERVIEWER' = body.role ?? 'INTERVIEWER'
      let assignedDept = body.department ?? null
      let assignedSkills = (body.skills ?? []).map(normalizeSkill).filter(Boolean)
      let assignedExp = body.yearsExperience ?? 0
      let inviteId: string | null = null

      if (body.inviteToken) {
        const hash = sha256(body.inviteToken)
        const inv = await query(
          `SELECT id, email, role, department, skills, years_experience, expires_at, consumed_at
           FROM invitations WHERE token_hash = $1`,
          [hash],
        )
        const row = inv[0]
        if (!row || row.consumed_at || new Date(row.expires_at).getTime() < Date.now()) {
          return problem(res, 403, 'Invalid Invitation', 'Invitation token is invalid or expired', correlationId)
        }
        if (String(row.email).toLowerCase() !== email) {
          return problem(res, 403, 'Invalid Invitation', 'Invitation does not match this email address', correlationId)
        }
        assignedRole = row.role
        assignedDept = row.department ?? assignedDept
        assignedSkills = (row.skills?.length ? row.skills : assignedSkills)
        assignedExp = Number(row.years_experience ?? assignedExp)
        inviteId = row.id
      } else if (!cfg.demoMode) {
        return problem(res, 403, 'Invitation Required', 'Public registration is disabled. Please use an invitation link.', correlationId)
      }

      const dup = await query(`SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)`, [email])
      if (dup[0]) return problem(res, 409, 'Business Rule Violation', 'Email already registered', correlationId)

      const pwHash = await hashPassword(body.password)
      const userId = await withTx(async (client) => {
        if (inviteId) {
          const consumed = await client.query(
            `UPDATE invitations SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id`,
            [inviteId],
          )
          if (!consumed.rows[0]) throw Object.assign(new Error('Invitation already used'), { status: 409 })
        }
        const id = randomUUID()
        await client.query(
          `INSERT INTO users (id, active, created_at, department, email, full_name, password_hash, role, updated_at, years_experience)
           VALUES ($1, TRUE, NOW(), $2, $3, $4, $5, $6, NOW(), $7)`,
          [id, assignedDept, email, body.fullName.trim(), pwHash, assignedRole, assignedExp],
        )
        for (const s of new Set(assignedSkills)) {
          await client.query(`INSERT INTO user_skills (user_id, skill) VALUES ($1, $2)`, [id, s])
        }
        await writeAudit(client, { id, email }, inviteId ? 'USER_REGISTERED_INVITE' : 'USER_REGISTERED_DEMO', 'User', id, assignedRole, correlationId)
        return id
      })

      const user = (await fetchUserById(userId))!
      const { token, expiresInSeconds } = issueToken(user)
      setSessionCookie(res, token, expiresInSeconds)
      return res.status(200).json({ accessToken: token, tokenType: 'Bearer', expiresInSeconds, user })
    }

    // HR/Admin create invitations
    if (path === '/api/v1/invitations' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const body = validateBody(InviteSchema, req.body, res)
      if (!body) return
      const rawToken = randomBytes(24).toString('base64url')
      const tokenHash = sha256(rawToken)
      const hours = body.expiresInHours ?? 72
      const invId = randomUUID()
      await query(
        `INSERT INTO invitations (id, email, role, department, skills, years_experience, token_hash, created_by_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + ($9 || ' hours')::interval)`,
        [invId, body.email.toLowerCase(), body.role, body.department ?? null, (body.skills ?? []).map(normalizeSkill), body.yearsExperience ?? 0, tokenHash, claims.sub, hours],
      )
      await writeAudit(getPool(), { id: claims.sub, email: claims.email }, 'INVITATION_CREATED', 'Invitation', invId, `${body.email} (${body.role})`, correlationId)
      return res.status(201).json({ id: invId, email: body.email.toLowerCase(), role: body.role, inviteToken: rawToken, expiresInHours: hours })
    }

    if (path === '/api/v1/auth/me' && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      const user = await fetchUserById(claims.sub)
      if (!user) return problem(res, 404, 'Not Found', 'User not found', correlationId)
      return res.status(200).json(user)
    }

    if (path === '/api/v1/auth/interviewers' && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const rows = await query(
        `SELECT u.id, u.email, u.full_name, u.role, u.years_experience, u.department,
                COALESCE(array_agg(us.skill) FILTER (WHERE us.skill IS NOT NULL), '{}') AS skills
         FROM users u LEFT JOIN user_skills us ON us.user_id = u.id
         WHERE u.role = 'INTERVIEWER' AND u.active = TRUE
         GROUP BY u.id ORDER BY u.full_name ASC`,
      )
      return res.status(200).json(rows.map((r) => ({
        id: r.id, email: r.email, fullName: r.full_name, role: r.role,
        skills: r.skills ?? [], yearsExperience: Number(r.years_experience ?? 0), department: r.department ?? null,
      })))
    }

    // ---- CANDIDATES ----
    if (path === '/api/v1/candidates' && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      return res.status(200).json(await fetchCandidates(req.query.all === 'true'))
    }

    if (path === '/api/v1/candidates' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const body = validateBody(CreateCandidateSchema, req.body, res)
      if (!body) return
      const email = body.email.trim().toLowerCase()
      const dup = await query(`SELECT 1 FROM candidates WHERE LOWER(email) = LOWER($1)`, [email])
      if (dup[0]) return problem(res, 409, 'Business Rule Violation', 'Candidate email already exists', correlationId)
      const id = await withTx(async (client) => {
        const cid = randomUUID()
        await client.query(
          `INSERT INTO candidates (id, created_at, email, full_name, notes, phone, resume_text, stage, status, target_role, updated_at, years_experience)
           VALUES ($1, NOW(), $2, $3, $4, $5, CASE WHEN $6::text IS NOT NULL THEN lo_from_bytea(0, convert_to($6::text, 'UTF8')) ELSE NULL END,
                   'APPLIED', 'ACTIVE', $7, NOW(), $8)`,
          [cid, email, body.fullName.trim(), body.notes ?? null, body.phone ?? null, body.resumeText ?? null, body.targetRole ?? null, body.yearsExperience],
        )
        for (const s of new Set(body.skills.map(normalizeSkill).filter(Boolean))) {
          await client.query(`INSERT INTO candidate_skills (candidate_id, skill) VALUES ($1, $2)`, [cid, s])
        }
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'CANDIDATE_CREATED', 'Candidate', cid, body.fullName, correlationId)
        return cid
      })
      return res.status(201).json(await fetchCandidateById(id))
    }

    const candResumeMatch = path.match(/^\/api\/v1\/candidates\/([^/]+)\/resume$/)
    if (candResumeMatch && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(candResumeMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      const rows = await query(`SELECT CASE WHEN resume_text IS NOT NULL THEN convert_from(lo_get(resume_text), 'UTF8') ELSE '' END AS text FROM candidates WHERE id = $1`, [candResumeMatch[1]])
      if (!rows[0]) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      return res.status(200).json({ resumeText: rows[0].text })
    }

    const candStageMatch = path.match(/^\/api\/v1\/candidates\/([^/]+)\/stage$/)
    if (candStageMatch && method === 'PATCH') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(candStageMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      const stageRaw = String(req.query.stage || (req.body as any)?.stage || '').toUpperCase()
      const parsed = STAGE_ENUM.safeParse(stageRaw)
      if (!parsed.success) return problem(res, 400, 'Validation Error', 'Invalid stage', correlationId)
      return res.status(200).json(await updateCandidateCore(claims, candStageMatch[1], { stage: parsed.data }, correlationId))
    }

    const candIdMatch = path.match(/^\/api\/v1\/candidates\/([^/]+)$/)
    if (candIdMatch && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      const cid = candIdMatch[1]
      if (!isUuid(cid)) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      // SEC-03: Interviewers can only inspect candidates assigned to their interviews
      if (claims.role === 'INTERVIEWER') {
        const assigned = await query(`SELECT 1 FROM interviews WHERE candidate_id = $1 AND interviewer_id = $2`, [cid, claims.sub])
        if (!assigned[0]) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      }
      const c = await fetchCandidateById(cid)
      if (!c) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      return res.status(200).json(c)
    }
    if (candIdMatch && method === 'PUT') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(candIdMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      const body = validateBody(UpdateCandidateSchema, req.body, res)
      if (!body) return
      return res.status(200).json(await updateCandidateCore(claims, candIdMatch[1], body, correlationId))
    }

    // ---- SLOTS ----
    if (path === '/api/v1/slots' && method === 'POST') {
      const claims = await requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      const body = validateBody(SlotSchema, req.body, res)
      if (!body) return
      return res.status(201).json(await createSlotTx({ actorId: claims.sub, actorEmail: claims.email, startIso: body.startTime, endIso: body.endTime, correlationId }))
    }

    if (path === '/api/v1/slots/bulk' && method === 'POST') {
      const claims = await requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      const body = validateBody(BulkSlotSchema, req.body, res)
      if (!body) return
      const created: Array<Record<string, unknown>> = []
      for (const s of body.slots) {
        try {
          created.push(await createSlotTx({ actorId: claims.sub, actorEmail: claims.email, startIso: s.startTime, endIso: s.endTime, correlationId }))
        } catch (err: any) {
          if (err?.status === 409) continue // idempotent skip overlaps
          throw err
        }
      }
      return res.status(201).json(created)
    }

    if (path === '/api/v1/slots/mine' && method === 'GET') {
      const claims = await requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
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
      const claims = await requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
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
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const rows = await query(
        `SELECT s.id, s.interviewer_id, u.full_name AS interviewer_name, u.years_experience AS interviewer_experience,
                COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS interviewer_skills,
                s.start_time, s.end_time, s.status
         FROM interview_slots s JOIN users u ON u.id = s.interviewer_id
         WHERE s.status = 'AVAILABLE' AND s.start_time > NOW() ORDER BY s.start_time ASC LIMIT 200`,
      )
      return res.status(200).json(rows.map(mapSlotRow))
    }

    if (path === '/api/v1/slots/match' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!(await enforceRateLimit(req, res, 'match', 60, 60, claims.sub))) return
      const body = validateBody(MatchSchema, req.body, res)
      if (!body) return
      return res.status(200).json(await matchSlots(body))
    }

    const slotIdMatch = path.match(/^\/api\/v1\/slots\/([^/]+)$/)
    if (slotIdMatch && method === 'DELETE') {
      const claims = await requireAuth(req, res, ['INTERVIEWER', 'HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(slotIdMatch[1])) return problem(res, 404, 'Not Found', 'Slot not found', correlationId)
      await withTx(async (client) => {
        const rows = await client.query(`SELECT id, interviewer_id, status FROM interview_slots WHERE id = $1 FOR UPDATE`, [slotIdMatch[1]])
        const slot = rows.rows[0]
        if (!slot) throw Object.assign(new Error('Slot not found'), { status: 404 })
        if (slot.interviewer_id !== claims.sub && claims.role === 'INTERVIEWER') {
          throw Object.assign(new Error('Access denied'), { status: 403 })
        }
        if (slot.status === 'BOOKED') throw Object.assign(new Error('Cannot cancel a booked slot — cancel the interview first'), { status: 409 })
        await client.query(`UPDATE interview_slots SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`, [slotIdMatch[1]])
        await writeOutboxPending(client, 'xplore.slot.events', 'SLOT_CANCELLED', 'InterviewSlot', slotIdMatch[1], { interviewerId: slot.interviewer_id })
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'SLOT_CANCELLED', 'InterviewSlot', slotIdMatch[1], null, correlationId)
      })
      return res.status(204).end()
    }

    // ---- INTERVIEWS ----
    if (path === '/api/v1/interviews' && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      return res.status(200).json(await fetchInterviewsWhere('', []))
    }

    if (path === '/api/v1/interviews/mine' && method === 'GET') {
      const claims = await requireAuth(req, res, ['INTERVIEWER', 'ADMIN'])
      if (!claims) return
      return res.status(200).json(await fetchInterviewsWhere('WHERE i.interviewer_id = $1', [claims.sub]))
    }

    const intCandMatch = path.match(/^\/api\/v1\/interviews\/candidate\/([^/]+)$/)
    if (intCandMatch && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      if (!isUuid(intCandMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      // SEC-03: Interviewers see only their own interviews for that candidate
      if (claims.role === 'INTERVIEWER') {
        return res.status(200).json(await fetchInterviewsWhere('WHERE i.candidate_id = $1 AND i.interviewer_id = $2', [intCandMatch[1], claims.sub]))
      }
      return res.status(200).json(await fetchInterviewsWhere('WHERE i.candidate_id = $1', [intCandMatch[1]]))
    }

    if (path === '/api/v1/interviews' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!(await enforceRateLimit(req, res, 'book', 40, 60, claims.sub))) return
      const body = validateBody(BookSchema, req.body, res)
      if (!body) return
      if (body.additionalSlotIds?.length) {
        return problem(res, 409, 'Business Rule Violation', 'One interview cannot book two slots. Provide a single slotId only.', correlationId)
      }
      const idemHeader = req.headers['idempotency-key']
      const idempotencyKey = (typeof idemHeader === 'string' && idemHeader.trim() ? idemHeader.trim() : body.idempotencyKey) || null
      const outcome = await scheduleInterview({
        actorId: claims.sub,
        actorEmail: claims.email,
        candidateId: body.candidateId,
        slotId: body.slotId,
        round: body.round,
        notes: body.notes,
        meetingLink: body.meetingLink || undefined,
        idempotencyKey,
        correlationId,
      })
      return res.status(outcome.statusCode).json(outcome.body)
    }

    const icsMatch = path.match(/^\/api\/v1\/interviews\/([^/]+)\/calendar\.ics$/)
    if (icsMatch && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      if (!isUuid(icsMatch[1])) return problem(res, 404, 'Not Found', 'Interview not found', correlationId)
      const rows = await query(
        `SELECT i.id, i.created_at, i.round, i.status, i.meeting_link, i.interviewer_id,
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
      if (!r) return problem(res, 404, 'Not Found', 'Interview not found', correlationId)
      // SEC-03: Only assigned interviewer or HR/ADMIN can download calendar invite
      if (claims.role === 'INTERVIEWER' && r.interviewer_id !== claims.sub) {
        return problem(res, 404, 'Not Found', 'Interview not found', correlationId)
      }
      const ics = buildIcs({
        id: r.id, createdAt: r.created_at, startTime: r.start_time, endTime: r.end_time,
        round: r.round, status: r.status, meetingLink: r.meeting_link || '',
        candidateName: r.candidate_name, candidateEmail: r.candidate_email,
        candidateExp: Number(r.candidate_exp ?? 0), candidateSkills: r.candidate_skills ?? [],
        interviewerName: r.interviewer_name, interviewerEmail: r.interviewer_email,
        scheduledByName: r.scheduled_by_name, scheduledByEmail: r.scheduled_by_email,
      })
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="xplore-interview-${r.id.slice(0, 8)}.ics"`)
      return res.status(200).send(ics)
    }

    const statusMatch = path.match(/^\/api\/v1\/interviews\/([^/]+)\/status$/)
    if (statusMatch && method === 'PATCH') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN', 'INTERVIEWER'])
      if (!claims) return
      if (!isUuid(statusMatch[1])) return problem(res, 404, 'Not Found', 'Interview not found', correlationId)
      const body = validateBody(StatusSchema, req.body, res)
      if (!body) return
      const updated = await updateInterviewStatus({
        actorId: claims.sub, actorEmail: claims.email, actorRole: claims.role,
        interviewId: statusMatch[1], status: body.status, notes: body.notes, correlationId,
      })
      // Best-effort bounded kick so waitlist backfills immediately without blocking error handling
      if (body.status === 'CANCELLED') {
        await drainOutbox(5).catch(() => {})
      }
      return res.status(200).json(updated)
    }

    const reschedMatch = path.match(/^\/api\/v1\/interviews\/([^/]+)\/reschedule$/)
    if (reschedMatch && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(reschedMatch[1])) return problem(res, 404, 'Not Found', 'Interview not found', correlationId)
      const body = validateBody(RescheduleSchema, req.body, res)
      if (!body) return
      const updated = await rescheduleInterview({
        actorId: claims.sub, actorEmail: claims.email,
        interviewId: reschedMatch[1], newSlotId: body.newSlotId, reason: body.reason, correlationId,
      })
      await drainOutbox(5).catch(() => {})
      return res.status(200).json(updated)
    }

    // ---- FEEDBACK ----
    if (path === '/api/v1/feedback' && method === 'POST') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      const body = validateBody(FeedbackSchema, req.body, res)
      if (!body) return
      const hasNotes = Boolean(body.strengths?.trim() || body.concerns?.trim())
      const hasSkills = Boolean(body.skillRatings && Object.keys(body.skillRatings).length > 0)
      if (!hasNotes && !hasSkills) {
        return problem(res, 400, 'Invalid Request', 'Please add strengths, concerns, or at least one skill rating before submitting', correlationId)
      }
      const fbId = await withTx(async (client) => {
        const iRes = await client.query(
          `SELECT i.id, i.status, i.round, i.interviewer_id, i.candidate_id, c.status AS cand_status, c.stage AS cand_stage
           FROM interviews i JOIN candidates c ON c.id = i.candidate_id WHERE i.id = $1 FOR UPDATE`,
          [body.interviewId],
        )
        const iv = iRes.rows[0]
        if (!iv) throw Object.assign(new Error('Interview not found'), { status: 404 })
        if (iv.interviewer_id !== claims.sub && claims.role === 'INTERVIEWER') {
          throw Object.assign(new Error('Only the assigned interviewer can submit this scorecard'), { status: 403 })
        }
        if (iv.status === 'CANCELLED') throw Object.assign(new Error('Cannot submit feedback for a cancelled interview'), { status: 409 })
        const dup = await client.query(`SELECT 1 FROM interview_feedback WHERE interview_id = $1`, [body.interviewId])
        if (dup.rows[0]) throw Object.assign(new Error('Feedback already submitted for this interview'), { status: 409 })

        const id = randomUUID()
        await client.query(
          `INSERT INTO interview_feedback (id, concerns, created_at, interview_id, interviewer_id, overall_rating, recommendation, strengths)
           VALUES ($1, $2, NOW(), $3, $4, $5, $6, $7)`,
          [id, body.concerns?.trim() ?? null, body.interviewId, iv.interviewer_id, body.overallRating, body.recommendation, body.strengths?.trim() ?? null],
        )
        for (const [k, v] of Object.entries(body.skillRatings || {})) {
          await client.query(`INSERT INTO feedback_skill_ratings (feedback_id, rating, skill) VALUES ($1, $2, $3)`, [id, v, normalizeSkill(k)])
        }
        if (iv.status === 'SCHEDULED') {
          await client.query(`UPDATE interviews SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1`, [body.interviewId])
        }
        if (body.recommendation === 'STRONG_NO_HIRE' && iv.cand_status !== 'HIRED') {
          await client.query(`UPDATE candidates SET status = 'REJECTED', stage = 'REJECTED', updated_at = NOW() WHERE id = $1`, [iv.candidate_id])
        } else if (iv.round === 'HR_ROUND' && (body.recommendation === 'HIRE' || body.recommendation === 'STRONG_HIRE') && iv.cand_stage !== 'HIRED' && iv.cand_stage !== 'REJECTED') {
          if (stageIdx('OFFER') > stageIdx(iv.cand_stage)) {
            await client.query(`UPDATE candidates SET stage = 'OFFER', updated_at = NOW() WHERE id = $1`, [iv.candidate_id])
          }
        }
        await writeOutboxPending(client, 'xplore.feedback.events', 'FEEDBACK_SUBMITTED', 'InterviewFeedback', id, { interviewId: body.interviewId, overallRating: body.overallRating, recommendation: body.recommendation })
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'FEEDBACK_SUBMITTED', 'Interview', body.interviewId, `${body.overallRating}/5 ${body.recommendation}`, correlationId)
        return id
      })
      const rows = await fetchFeedbackWhere('WHERE f.id = $1', [fbId])
      return res.status(201).json(rows[0])
    }

    if (path === '/api/v1/feedback/mine' && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      return res.status(200).json(await fetchFeedbackWhere('WHERE f.interviewer_id = $1', [claims.sub]))
    }

    const fbCandMatch = path.match(/^\/api\/v1\/feedback\/candidate\/([^/]+)$/)
    if (fbCandMatch && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      if (!isUuid(fbCandMatch[1])) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      if (claims.role === 'INTERVIEWER') {
        return res.status(200).json(await fetchFeedbackWhere('WHERE i.candidate_id = $1 AND f.interviewer_id = $2', [fbCandMatch[1], claims.sub]))
      }
      return res.status(200).json(await fetchFeedbackWhere('WHERE i.candidate_id = $1', [fbCandMatch[1]]))
    }

    const fbIvMatch = path.match(/^\/api\/v1\/feedback\/interview\/([^/]+)$/)
    if (fbIvMatch && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      if (!isUuid(fbIvMatch[1])) return problem(res, 404, 'Not Found', 'Feedback not found', correlationId)
      const rows = claims.role === 'INTERVIEWER'
        ? await fetchFeedbackWhere('WHERE f.interview_id = $1 AND f.interviewer_id = $2', [fbIvMatch[1], claims.sub])
        : await fetchFeedbackWhere('WHERE f.interview_id = $1', [fbIvMatch[1]])
      if (!rows[0]) return problem(res, 404, 'Not Found', 'No feedback for interview', correlationId)
      return res.status(200).json(rows[0])
    }

    // ---- WAITLIST ----
    if (path === '/api/v1/waitlist' && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const rows = await query(
        `SELECT w.id, w.candidate_id, c.full_name AS candidate_name, w.desired_round,
                w.window_start, w.window_end, w.priority, w.active, w.fulfilled_interview_id, w.created_at
         FROM waitlist_entries w JOIN candidates c ON c.id = w.candidate_id
         WHERE w.active = TRUE ORDER BY w.priority DESC, w.created_at ASC`,
      )
      return res.status(200).json(rows.map((w) => ({
        id: w.id, candidateId: w.candidate_id, candidateName: w.candidate_name,
        desiredRound: w.desired_round, windowStart: w.window_start, windowEnd: w.window_end,
        priority: Number(w.priority ?? 0), active: Boolean(w.active),
        fulfilledInterviewId: w.fulfilled_interview_id ?? undefined, createdAt: w.created_at,
      })))
    }

    if (path === '/api/v1/waitlist' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const body = validateBody(WaitlistSchema, req.body, res)
      if (!body) return
      if (!(new Date(body.windowEnd).getTime() > new Date(body.windowStart).getTime())) {
        return problem(res, 400, 'Invalid Request', 'windowEnd must be after windowStart', correlationId)
      }
      const entry = await withTx(async (client) => {
        const cRes = await client.query(`SELECT id, full_name, status FROM candidates WHERE id = $1`, [body.candidateId])
        const c = cRes.rows[0]
        if (!c) throw Object.assign(new Error('Candidate not found'), { status: 404 })
        if (c.status !== 'ACTIVE') throw Object.assign(new Error('Only active candidates can be added to the waitlist'), { status: 409 })
        const dup = await client.query(`SELECT 1 FROM waitlist_entries WHERE candidate_id = $1 AND active = TRUE`, [c.id])
        if (dup.rows[0]) throw Object.assign(new Error('Candidate is already on the waitlist'), { status: 409 })
        const id = randomUUID()
        await client.query(
          `INSERT INTO waitlist_entries (id, active, candidate_id, created_at, desired_round, priority, window_end, window_start)
           VALUES ($1, TRUE, $2, NOW(), $3, $4, $5, $6)`,
          [id, c.id, body.desiredRound, body.priority, body.windowEnd, body.windowStart],
        )
        await writeAudit(client, { id: claims.sub, email: claims.email }, 'WAITLIST_ADDED', 'WaitlistEntry', id, c.full_name, correlationId)
        return {
          id, candidateId: c.id, candidateName: c.full_name, desiredRound: body.desiredRound,
          windowStart: body.windowStart, windowEnd: body.windowEnd, priority: body.priority, active: true, createdAt: new Date().toISOString(),
        }
      })
      return res.status(201).json(entry)
    }

    const wlMatch = path.match(/^\/api\/v1\/waitlist\/([^/]+)$/)
    if (wlMatch && method === 'DELETE') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!isUuid(wlMatch[1])) return problem(res, 404, 'Not Found', 'Waitlist entry not found', correlationId)
      await query(`UPDATE waitlist_entries SET active = FALSE WHERE id = $1`, [wlMatch[1]])
      await writeAudit(getPool(), { id: claims.sub, email: claims.email }, 'WAITLIST_REMOVED', 'WaitlistEntry', wlMatch[1], null, correlationId)
      return res.status(204).end()
    }

    // ---- ANALYTICS ----
    if (path === '/api/v1/analytics/dashboard' && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      return res.status(200).json(await buildDashboard())
    }
    if (path === '/api/v1/analytics/events' && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 25)))
      const rows = await query(`SELECT id, topic, event_type, aggregate_type, aggregate_id, status, attempts, created_at, published_at FROM outbox_events ORDER BY created_at DESC LIMIT $1`, [limit])
      return res.status(200).json(rows.map((e) => ({
        id: e.id, topic: e.topic, eventType: e.event_type, aggregateType: e.aggregate_type,
        aggregateId: e.aggregate_id, status: e.status, attempts: Number(e.attempts ?? 0),
        createdAt: e.created_at, publishedAt: e.published_at ?? undefined,
      })))
    }
    if (path === '/api/v1/analytics/audit' && method === 'GET') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)))
      const rows = await query(`SELECT id, actor_email, action, entity_type, entity_id, details, created_at FROM audit_logs ORDER BY created_at DESC LIMIT $1`, [limit])
      return res.status(200).json(rows.map((a) => ({
        id: a.id, actorEmail: a.actor_email || 'system', action: a.action, entityType: a.entity_type,
        entityId: a.entity_id || '', details: a.details ?? undefined, createdAt: a.created_at,
      })))
    }

    // ---- AI ENDPOINTS ----
    if (path === '/api/v1/ai/status' && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      const cfg = getConfig()
      return res.status(200).json({
        activeProvider: cfg.openaiApiKey ? `openai:${cfg.openaiModel}` : 'heuristic-local',
        remoteEnabled: Boolean(cfg.openaiApiKey),
        capabilities: ['resume-parsing', 'semantic-match-explain', 'question-generation', 'feedback-summarization', 'scheduling-copilot', 'role-aware-chat'],
        note: 'Role-scoped tools with explicit confirmation proposals for mutations.',
      })
    }

    if (path === '/api/v1/ai/parse-resume' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const { resumeText, candidateId } = (req.body || {}) as { resumeText?: string; candidateId?: string }
      if (!resumeText || !resumeText.trim() || resumeText.length > 40_000) {
        return problem(res, 400, 'Validation Error', 'resumeText is required (max 40,000 chars)', correlationId)
      }
      const parsed = heuristicParseResume(resumeText)
      if (candidateId && isUuid(candidateId)) {
        await withTx(async (client) => {
          await client.query(`UPDATE candidates SET resume_text = lo_from_bytea(0, convert_to($2, 'UTF8')), updated_at = NOW() WHERE id = $1`, [candidateId, resumeText])
          if (parsed.yearsExperience !== null) await client.query(`UPDATE candidates SET years_experience = $2 WHERE id = $1`, [candidateId, parsed.yearsExperience])
          if (parsed.skills.length) {
            await client.query(`DELETE FROM candidate_skills WHERE candidate_id = $1`, [candidateId])
            for (const s of parsed.skills) await client.query(`INSERT INTO candidate_skills (candidate_id, skill) VALUES ($1, $2)`, [candidateId, s])
          }
        })
        parsed.appliedToCandidate = true
      }
      return res.status(200).json(parsed)
    }

    if (path === '/api/v1/ai/explain-match' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const { candidateId, slotId } = (req.body || {}) as { candidateId?: string; slotId?: string }
      if (!isUuid(candidateId) || !isUuid(slotId)) return problem(res, 400, 'Validation Error', 'Valid UUIDs required', correlationId)
      const cRows = await query(`SELECT c.id, c.full_name, c.years_experience, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills FROM candidates c WHERE c.id = $1`, [candidateId])
      const sRows = await query(`SELECT s.id, u.full_name, u.years_experience, COALESCE((SELECT array_agg(skill) FROM user_skills WHERE user_id = u.id), '{}') AS skills FROM interview_slots s JOIN users u ON u.id = s.interviewer_id WHERE s.id = $1`, [slotId])
      if (!cRows[0] || !sRows[0]) return problem(res, 404, 'Not Found', 'Candidate or slot not found', correlationId)
      return res.status(200).json(heuristicExplainMatch({
        candidateId: cRows[0].id, slotId: sRows[0].id,
        candidateName: cRows[0].full_name, interviewerName: sRows[0].full_name,
        candidateSkills: cRows[0].skills ?? [], interviewerSkills: sRows[0].skills ?? [],
        candidateExp: Number(cRows[0].years_experience ?? 0), interviewerExp: Number(sRows[0].years_experience ?? 0),
      }))
    }

    if (path === '/api/v1/ai/questions' && method === 'POST') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      const { candidateId, round, count } = (req.body || {}) as { candidateId?: string; round?: string; count?: number }
      if (!isUuid(candidateId)) return problem(res, 400, 'Validation Error', 'Valid candidateId required', correlationId)
      // SEC-03: Interviewers may only generate questions for candidates assigned to them
      if (claims.role === 'INTERVIEWER') {
        const assigned = await query(`SELECT 1 FROM interviews WHERE candidate_id = $1 AND interviewer_id = $2`, [candidateId, claims.sub])
        if (!assigned[0]) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      }
      const cRows = await query(`SELECT c.id, c.full_name, c.years_experience, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills FROM candidates c WHERE c.id = $1`, [candidateId])
      if (!cRows[0]) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      return res.status(200).json(heuristicQuestions({
        candidateId: cRows[0].id, candidateName: cRows[0].full_name, skills: cRows[0].skills ?? [],
        yearsExperience: Number(cRows[0].years_experience ?? 0), round: round || 'TECHNICAL', count: Number(count ?? 6),
      }))
    }

    if (path === '/api/v1/ai/summarize-candidate' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      const { candidateId } = (req.body || {}) as { candidateId?: string }
      if (!isUuid(candidateId)) return problem(res, 400, 'Validation Error', 'Valid candidateId required', correlationId)
      const cRows = await query(`SELECT id, full_name FROM candidates WHERE id = $1`, [candidateId])
      if (!cRows[0]) return problem(res, 404, 'Not Found', 'Candidate not found', correlationId)
      const fbRows = await query(
        `SELECT f.id, f.overall_rating, f.recommendation, f.strengths, f.concerns,
                COALESCE((SELECT json_object_agg(r.skill, r.rating) FROM feedback_skill_ratings r WHERE r.feedback_id = f.id), '{}'::json) AS skill_ratings
         FROM interview_feedback f JOIN interviews i ON i.id = f.interview_id WHERE i.candidate_id = $1`,
        [candidateId],
      )
      return res.status(200).json(heuristicSummarizeCandidate({ candidateId: cRows[0].id, candidateName: cRows[0].full_name, feedbacks: fbRows as any }))
    }

    if (path === '/api/v1/ai/copilot' && method === 'POST') {
      const claims = await requireAuth(req, res, ['HR', 'ADMIN'])
      if (!claims) return
      if (!(await enforceRateLimit(req, res, 'copilot', 30, 60, claims.sub))) return
      const { prompt, autoBook } = (req.body || {}) as { prompt?: string; autoBook?: boolean }
      if (!prompt || !prompt.trim() || prompt.length > 1000) return problem(res, 400, 'Validation Error', 'prompt is required', correlationId)
      const cands = await query(`SELECT c.id, c.full_name, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills FROM candidates c WHERE c.status = 'ACTIVE'`)
      const intent = interpretCopilotPrompt(prompt, cands as any)
      if (!intent.candidateId) {
        return res.status(200).json({ interpretedIntent: intent.interpreted, requiredSkills: intent.skills, windowStart: intent.windowStart, windowEnd: intent.windowEnd, proposedSlots: [], message: intent.interpreted, provider: 'heuristic-local' })
      }
      const matches = await matchSlots({ candidateId: intent.candidateId, from: intent.windowStart, to: intent.windowEnd, round: intent.round, minSkillOverlap: 1, requireExperienceMatch: true })
      let bookedInterview: unknown = undefined
      if (autoBook && matches.length) {
        const outcome = await scheduleInterview({
          actorId: claims.sub, actorEmail: claims.email, candidateId: intent.candidateId,
          slotId: (matches[0].slot as any).id, round: intent.round, notes: `Booked by AI copilot: ${prompt}`, correlationId,
        })
        bookedInterview = outcome.body
      }
      return res.status(200).json({
        interpretedIntent: intent.interpreted, candidateId: intent.candidateId, candidateName: intent.candidateName,
        requiredSkills: intent.skills, windowStart: intent.windowStart, windowEnd: intent.windowEnd,
        proposedSlots: matches.slice(0, 10), bookedInterview,
        message: bookedInterview ? `Booked the top ${intent.round.replace(/_/g, ' ')} slot for ${intent.candidateName}.` : `Found ${matches.length} matching ${intent.round.replace(/_/g, ' ')} slot(s) for ${intent.candidateName}.`,
        provider: 'heuristic-local',
      })
    }

    // ---- ROLE-AWARE CHATBOT API (CHAT-01..CHAT-04) ----
    if (path === '/api/v1/chat/conversations' && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      return res.status(200).json(await listConversations(claims.sub))
    }

    const convMatch = path.match(/^\/api\/v1\/chat\/conversations\/([^/]+)$/)
    if (convMatch && method === 'GET') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      return res.status(200).json(await getConversationDetail(claims.sub, convMatch[1]))
    }
    if (convMatch && method === 'DELETE') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      await deleteConversation(claims.sub, convMatch[1])
      return res.status(204).end()
    }

    if (path === '/api/v1/chat/messages' && method === 'POST') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      if (!(await enforceRateLimit(req, res, 'chat', 40, 60, claims.sub))) return
      const body = validateBody(ChatMsgSchema, req.body, res)
      if (!body) return
      return res.status(200).json(await handleChatMessage(claims, body))
    }

    const propConfirmMatch = path.match(/^\/api\/v1\/chat\/proposals\/([^/]+)\/(confirm|cancel)$/)
    if (propConfirmMatch && method === 'POST') {
      const claims = await requireAuth(req, res)
      if (!claims) return
      return res.status(200).json(await resolveProposal(claims, propConfirmMatch[1], propConfirmMatch[2] as 'confirm' | 'cancel', correlationId))
    }

    return problem(res, 404, 'Not Found', `No route for ${method} ${path}`, correlationId)
  } catch (err: any) {
    // BE-04: Translate Postgres uniqueness (23505) & exclusion overlap (23P01) to 409 Conflict
    const pgCode = err?.code as string | undefined
    const status =
      pgCode === '23505' || pgCode === '23P01'
        ? 409
        : pgCode === '22P02'
          ? 400
          : typeof err?.status === 'number'
            ? err.status
            : 500
    const detail =
      pgCode === '23P01'
        ? 'Time slot overlaps with an existing active slot'
        : pgCode === '23505'
          ? 'Request conflicts with an existing record'
          : status >= 500
            ? 'An unexpected error occurred'
            : String(err?.message || 'Request failed')

    logEvent(status >= 500 ? 'error' : 'warn', 'api.request_error', {
      correlationId, method, path, status, pgCode, ms: Date.now() - startedAt,
      err: status >= 500 ? String(err?.message || err) : undefined,
    })
    return problem(
      res,
      status,
      err?.title || (status === 409 ? 'Business Rule Violation' : status === 404 ? 'Resource Not Found' : status === 403 ? 'Forbidden' : 'Server Error'),
      detail,
      correlationId,
    )
  }
}
