import { randomUUID } from 'crypto'
import { heuristicQuestions, interpretCopilotPrompt } from '../../../api/_lib/ai.js'
import { isUuid, query, withTx } from '../../db/pool.js'
import type { JwtClaims } from '../../middleware/security.js'
import {
  createSlotTx,
  fetchInterviewsWhere,
  matchSlots,
  rescheduleInterview,
  scheduleInterview,
  updateInterviewStatus,
} from '../interviews/booking.js'

const PROPOSAL_TTL_MINUTES = 15

export async function listConversations(userId: string) {
  return query(
    `SELECT id, title, created_at, updated_at
     FROM chat_conversations
     WHERE user_id = $1
     ORDER BY updated_at DESC
     LIMIT 30`,
    [userId],
  )
}

export async function getConversationDetail(userId: string, conversationId: string) {
  if (!isUuid(conversationId)) throw Object.assign(new Error('Conversation not found'), { status: 404 })
  const conv = await query(`SELECT id, title, created_at, updated_at FROM chat_conversations WHERE id = $1 AND user_id = $2`, [conversationId, userId])
  if (!conv[0]) throw Object.assign(new Error('Conversation not found'), { status: 404 })
  const messages = await query(
    `SELECT id, sender, content, metadata_json, created_at
     FROM chat_messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
    [conversationId],
  )
  const proposals = await query(
    `SELECT id, action_type, summary, params_json, status, result_json, expires_at, created_at
     FROM chat_proposals WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at DESC`,
    [conversationId, userId],
  )
  return { conversation: conv[0], messages, proposals }
}

export async function deleteConversation(userId: string, conversationId: string) {
  if (!isUuid(conversationId)) throw Object.assign(new Error('Conversation not found'), { status: 404 })
  const res = await query(`DELETE FROM chat_conversations WHERE id = $1 AND user_id = $2 RETURNING id`, [conversationId, userId])
  if (!res[0]) throw Object.assign(new Error('Conversation not found'), { status: 404 })
}

/**
 * CHAT-01..CHAT-04:
 * Role-aware chat orchestrator that calls the exact same authorized domain services.
 * Mutations NEVER execute silently — they return a short-lived proposal requiring explicit confirmation.
 */
export async function handleChatMessage(claims: JwtClaims, params: {
  message: string
  conversationId?: string
  timezone?: string
}) {
  const tz = params.timezone || 'UTC'
  const text = params.message.trim()
  const lower = text.toLowerCase()

  // Ensure owned conversation exists
  let convId = params.conversationId
  if (convId && isUuid(convId)) {
    const owned = await query(`SELECT id FROM chat_conversations WHERE id = $1 AND user_id = $2`, [convId, claims.sub])
    if (!owned[0]) throw Object.assign(new Error('Conversation not found'), { status: 404 })
  } else {
    convId = randomUUID()
    const title = text.slice(0, 80)
    await query(
      `INSERT INTO chat_conversations (id, user_id, title, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())`,
      [convId, claims.sub, title],
    )
  }

  await query(
    `INSERT INTO chat_messages (conversation_id, sender, content) VALUES ($1, 'user', $2)`,
    [convId, text],
  )

  let reply = ''
  let proposal: Record<string, unknown> | null = null
  const sources: Array<{ label: string; detail: string }> = []

  // ---- ROLE: INTERVIEWER ----
  if (claims.role === 'INTERVIEWER') {
    if (lower.includes('question') || lower.includes('prep')) {
      const myInterviews = await fetchInterviewsWhere(
        `WHERE i.interviewer_id = $1 AND i.status = 'SCHEDULED'`,
        [claims.sub],
      )
      if (!myInterviews.length) {
        reply = 'You have no upcoming scheduled interviews right now, so there are no prep questions to generate yet.'
      } else {
        const iv = myInterviews[0]
        const cRows = await query(
          `SELECT c.id, c.full_name, c.years_experience, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills
           FROM candidates c WHERE c.id = $1`,
          [iv.candidateId],
        )
        const c = cRows[0]
        const qs = heuristicQuestions({
          candidateId: c.id,
          candidateName: c.full_name,
          skills: c.skills ?? [],
          yearsExperience: Number(c.years_experience ?? 0),
          round: iv.round,
          count: 4,
        })
        reply = `Here are ${qs.questions.length} tailored prep questions for **${iv.candidateName}** (${iv.round.replace(/_/g, ' ')}):\n\n` +
          qs.questions.map((q, i) => `${i + 1}. **[${q.skill}]** ${q.question}`).join('\n')
        sources.push({ label: `${iv.candidateName} · ${iv.round}`, detail: new Date(iv.startTime).toLocaleString('en-US', { timeZone: tz }) })
      }
    } else if (lower.includes('publish') || lower.includes('open a slot') || lower.includes('add slot')) {
      const tomorrow = new Date(Date.now() + 86_400_000)
      tomorrow.setUTCHours(10, 0, 0, 0)
      const end = new Date(tomorrow.getTime() + 3_600_000)
      const propId = randomUUID()
      const summary = `Publish 60-min slot on ${tomorrow.toLocaleString('en-US', { timeZone: tz })} (${tz})`
      const payload = { startTime: tomorrow.toISOString(), endTime: end.toISOString(), timezone: tz }
      await query(
        `INSERT INTO chat_proposals (id, conversation_id, user_id, action_type, summary, params_json, expires_at)
         VALUES ($1, $2, $3, 'PUBLISH_SLOT', $4, $5::jsonb, NOW() + ($6 || ' minutes')::interval)`,
        [propId, convId, claims.sub, summary, JSON.stringify(payload), PROPOSAL_TTL_MINUTES],
      )
      proposal = { id: propId, actionType: 'PUBLISH_SLOT', summary, status: 'PENDING', params: payload }
      reply = `I've prepared a draft availability slot for you. Please review and click **Confirm** to publish it to the pool.`
    } else if (lower.includes('slot') || lower.includes('availability')) {
      const slots = await query(
        `SELECT start_time, end_time, status FROM interview_slots WHERE interviewer_id = $1 AND start_time >= NOW() ORDER BY start_time ASC LIMIT 8`,
        [claims.sub],
      )
      if (!slots.length) {
        reply = 'You have no upcoming published slots. Ask me to **"Publish a slot for tomorrow"** to create one.'
      } else {
        reply = `You have **${slots.length}** upcoming slot(s):\n` +
          slots.map((s) => `• ${new Date(s.start_time).toLocaleString('en-US', { timeZone: tz })} — ${s.status}`).join('\n')
      }
    } else {
      const myInterviews = await fetchInterviewsWhere(
        `WHERE i.interviewer_id = $1 AND i.status = 'SCHEDULED'`,
        [claims.sub],
      )
      if (!myInterviews.length) {
        reply = 'You have no upcoming scheduled interviews. Try asking: *"Help me prepare questions"* or *"Publish a slot for tomorrow"*.'
      } else {
        reply = `You have **${myInterviews.length}** upcoming interview(s):\n` +
          myInterviews.slice(0, 5).map((i) =>
            `• **${i.candidateName}** (${i.round.replace(/_/g, ' ')}) — ${new Date(i.startTime).toLocaleString('en-US', { timeZone: tz })} ${tz}`,
          ).join('\n')
      }
    }
  } else {
    // ---- ROLE: HR / ADMIN ----
    if (lower.includes('waitlist')) {
      const wl = await query(
        `SELECT c.full_name, w.desired_round, w.priority, w.window_start, w.window_end
         FROM waitlist_entries w JOIN candidates c ON c.id = w.candidate_id
         WHERE w.active = TRUE ORDER BY w.priority DESC, w.created_at ASC LIMIT 10`,
      )
      if (!wl.length) {
        reply = 'The waitlist is currently empty — every active candidate has open coverage.'
      } else {
        reply = `There are **${wl.length}** candidate(s) currently on the waitlist:\n` +
          wl.map((w) => `• **${w.full_name}** — ${w.desired_round.replace(/_/g, ' ')} (priority ${w.priority})`).join('\n')
      }
    } else if (lower.includes('book') || lower.includes('schedule') || lower.includes('find') || lower.includes('slot')) {
      const cands = await query(
        `SELECT c.id, c.full_name, COALESCE((SELECT array_agg(skill) FROM candidate_skills WHERE candidate_id = c.id), '{}') AS skills
         FROM candidates c WHERE c.status = 'ACTIVE'`,
      )
      const intent = interpretCopilotPrompt(text, cands as any)
      if (!intent.candidateId) {
        reply = `I couldn't identify an active candidate in your message. Active candidates include: ${cands.slice(0, 6).map((c) => `**${c.full_name}**`).join(', ')}. Try: *"Book technical interview for Maya"* or *"Find screening slots for Alex"*.`
      } else {
        const matches = await matchSlots({
          candidateId: intent.candidateId,
          from: intent.windowStart,
          to: intent.windowEnd,
          round: intent.round,
          minSkillOverlap: 1,
          requireExperienceMatch: true,
        })
        if (!matches.length) {
          reply = `No eligible **${intent.round.replace(/_/g, ' ')}** slots are open for **${intent.candidateName}** in the next 14 days.`
        } else {
          const top = matches[0] as any
          const startLabel = new Date(top.slot.startTime).toLocaleString('en-US', { timeZone: tz })
          sources.push(
            ...matches.slice(0, 3).map((m: any) => ({
              label: `${m.slot.interviewerName} · score ${m.matchScore}`,
              detail: `${new Date(m.slot.startTime).toLocaleString('en-US', { timeZone: tz })} (${tz})`,
            })),
          )
          if (lower.includes('book') || lower.includes('schedule')) {
            const propId = randomUUID()
            const summary = `Book ${intent.candidateName} with ${top.slot.interviewerName} (${intent.round.replace(/_/g, ' ')}) on ${startLabel} (${tz})`
            const payload = {
              candidateId: intent.candidateId,
              candidateName: intent.candidateName,
              slotId: top.slot.id,
              interviewerName: top.slot.interviewerName,
              round: intent.round,
              startTime: top.slot.startTime,
              timezone: tz,
            }
            await query(
              `INSERT INTO chat_proposals (id, conversation_id, user_id, action_type, summary, params_json, expires_at)
               VALUES ($1, $2, $3, 'BOOK_INTERVIEW', $4, $5::jsonb, NOW() + ($6 || ' minutes')::interval)`,
              [propId, convId, claims.sub, summary, JSON.stringify(payload), PROPOSAL_TTL_MINUTES],
            )
            proposal = { id: propId, actionType: 'BOOK_INTERVIEW', summary, status: 'PENDING', params: payload }
            reply = `I found **${matches.length}** matching slot(s) for **${intent.candidateName}**. Here's the top match — click **Confirm** to lock it atomically:`
          } else {
            reply = `Found **${matches.length}** matching **${intent.round.replace(/_/g, ' ')}** slot(s) for **${intent.candidateName}**. Ask me to **"Book ${intent.candidateName} for ${intent.round.toLowerCase()}"** to create a confirmation proposal.`
          }
        }
      }
    } else if (lower.includes('candidate') || lower.includes('pipeline')) {
      const cands = await query(
        `SELECT full_name, stage, status, target_role FROM candidates ORDER BY created_at DESC LIMIT 10`,
      )
      reply = `Showing **${cands.length}** recent candidate(s):\n` +
        cands.map((c) => `• **${c.full_name}** — ${c.stage} (${c.status})${c.target_role ? ` · ${c.target_role}` : ''}`).join('\n')
    } else {
      reply = 'I can help you **search candidates**, **find matching slots**, **propose bookings** (with confirmation), or **review the waitlist**. Try asking: *"Book technical interview for Maya"* or *"Which candidates are on the waitlist?"*'
    }
  }

  await query(
    `INSERT INTO chat_messages (conversation_id, sender, content, metadata_json) VALUES ($1, 'assistant', $2, $3::jsonb)`,
    [convId, reply, JSON.stringify({ sources, proposalId: proposal ? (proposal as any).id : null })],
  )
  await query(`UPDATE chat_conversations SET updated_at = NOW() WHERE id = $1`, [convId])

  return { conversationId: convId, reply, sources, proposal }
}

/**
 * CHAT-03: Explicitly confirm or cancel a short-lived proposal.
 * Atomic single-use check + re-authorization + stable idempotency key.
 */
export async function resolveProposal(claims: JwtClaims, proposalId: string, decision: 'confirm' | 'cancel', correlationId?: string | null) {
  if (!isUuid(proposalId)) throw Object.assign(new Error('Proposal not found'), { status: 404 })

  const prop = await withTx(async (client) => {
    const res = await client.query(
      `SELECT id, conversation_id, user_id, action_type, summary, params_json, status, expires_at
       FROM chat_proposals WHERE id = $1 FOR UPDATE`,
      [proposalId],
    )
    const row = res.rows[0]
    if (!row || row.user_id !== claims.sub) {
      throw Object.assign(new Error('Proposal not found'), { status: 404 })
    }
    if (row.status === 'CONFIRMED') {
      return { alreadyConfirmed: true, row }
    }
    if (row.status !== 'PENDING') {
      throw Object.assign(new Error(`Proposal is already ${row.status.toLowerCase()}`), { status: 409 })
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      await client.query(`UPDATE chat_proposals SET status = 'EXPIRED' WHERE id = $1`, [proposalId])
      throw Object.assign(new Error('Proposal expired — please ask again for fresh availability'), { status: 409 })
    }
    if (decision === 'cancel') {
      await client.query(`UPDATE chat_proposals SET status = 'CANCELLED', consumed_at = NOW() WHERE id = $1`, [proposalId])
      return { cancelled: true, row }
    }
    return { ready: true, row }
  })

  if ((prop as any).alreadyConfirmed) {
    return { status: 'CONFIRMED', summary: prop.row.summary, replayed: true }
  }
  if ((prop as any).cancelled) {
    return { status: 'CANCELLED', summary: prop.row.summary }
  }

  const p = prop.row.params_json as Record<string, any>
  const idemKey = `proposal:${proposalId}`

  try {
    let result: unknown = null
    if (prop.row.action_type === 'BOOK_INTERVIEW') {
      if (claims.role !== 'HR' && claims.role !== 'ADMIN') {
        throw Object.assign(new Error('Only HR can confirm interview bookings'), { status: 403 })
      }
      const outcome = await scheduleInterview({
        actorId: claims.sub,
        actorEmail: claims.email,
        candidateId: p.candidateId,
        slotId: p.slotId,
        round: p.round,
        notes: 'Confirmed via Xplore AI Chat Assistant',
        idempotencyKey: idemKey,
        correlationId,
      })
      result = outcome.body
    } else if (prop.row.action_type === 'PUBLISH_SLOT') {
      result = await createSlotTx({
        actorId: claims.sub,
        actorEmail: claims.email,
        startIso: p.startTime,
        endIso: p.endTime,
        correlationId,
      })
    } else if (prop.row.action_type === 'RESCHEDULE_INTERVIEW') {
      result = await rescheduleInterview({
        actorId: claims.sub,
        actorEmail: claims.email,
        interviewId: p.interviewId,
        newSlotId: p.newSlotId,
        reason: 'Confirmed via Xplore AI Chat Assistant',
        correlationId,
      })
    } else if (prop.row.action_type === 'CANCEL_INTERVIEW') {
      result = await updateInterviewStatus({
        actorId: claims.sub,
        actorEmail: claims.email,
        actorRole: claims.role,
        interviewId: p.interviewId,
        status: 'CANCELLED',
        notes: 'Cancelled via Xplore AI Chat Assistant',
        correlationId,
      })
    }

    await query(
      `UPDATE chat_proposals SET status = 'CONFIRMED', consumed_at = NOW(), result_json = $2::jsonb WHERE id = $1`,
      [proposalId, JSON.stringify(result)],
    )
    return { status: 'CONFIRMED', summary: prop.row.summary, result }
  } catch (err: any) {
    if (err?.status === 409) {
      await query(
        `UPDATE chat_proposals SET status = 'CONFLICT', result_json = $2::jsonb WHERE id = $1`,
        [proposalId, JSON.stringify({ error: err.message })],
      )
    }
    throw err
  }
}
