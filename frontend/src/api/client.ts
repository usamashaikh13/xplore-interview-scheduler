import type {
  AiStatus, AuditEntry, AuthResponse, Candidate, CandidateSummary, CopilotResult,
  Dashboard, Feedback, GeneratedQuestions, Interview, MatchExplanation, MatchedSlot,
  OutboxEventView, ParsedResume, Slot, User, WaitlistEntry,
} from '../types'

const TOKEN_KEY = 'xplore_token'

/** Empty in dev (Vite proxy). Set VITE_API_URL in production (e.g. Render backend). */
const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

function apiUrl(path: string) {
  return `${API_BASE}${path}`
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetch(apiUrl(path), { ...options, headers, credentials: 'include' })
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/v1/auth/login' && path !== '/api/v1/auth/register') {
      setToken(null)
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.href = '/login'
      }
    }
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body.errors && typeof body.errors === 'object' && Object.keys(body.errors).length > 0) {
        detail = Object.entries(body.errors)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' · ')
      } else {
        detail = body.detail || body.message || JSON.stringify(body)
      }
    } catch {
      /* ignore */
    }
    throw new Error(detail)
  }
  if (res.status === 204) return undefined as T
  return res.json()
}

/** Lets the caller safely retry a booking without risking a duplicate. */
function idempotencyKey() {
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export const api = {
  login: (email: string, password: string) =>
    request<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (payload: Record<string, unknown>) =>
    request<AuthResponse>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  pingHealth: async () => {
    const res = await fetch(apiUrl('/actuator/health'), { method: 'GET' })
    return res.ok
  },
  logout: () => request<void>('/api/v1/auth/logout', { method: 'POST' }),
  createInvitation: (payload: Record<string, unknown>) =>
    request<{ id: string; email: string; role: string; inviteToken: string; expiresInHours: number }>('/api/v1/invitations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  chatListConversations: () =>
    request<Array<{ id: string; title: string; updated_at: string }>>('/api/v1/chat/conversations'),
  chatGetConversation: (id: string) =>
    request<{
      conversation: { id: string; title: string }
      messages: Array<{ id: string; sender: 'user' | 'assistant'; content: string; created_at: string }>
      proposals: Array<{ id: string; action_type: string; summary: string; status: string; params_json: Record<string, unknown> }>
    }>(`/api/v1/chat/conversations/${id}`),
  chatDeleteConversation: (id: string) =>
    request<void>(`/api/v1/chat/conversations/${id}`, { method: 'DELETE' }),
  chatSendMessage: (message: string, conversationId?: string, timezone?: string) =>
    request<{
      conversationId: string
      reply: string
      sources: Array<{ label: string; detail: string }>
      proposal: { id: string; actionType: string; summary: string; status: string; params: Record<string, unknown> } | null
    }>('/api/v1/chat/messages', {
      method: 'POST',
      body: JSON.stringify({ message, conversationId, timezone }),
    }),
  chatResolveProposal: (id: string, decision: 'confirm' | 'cancel') =>
    request<{ status: string; summary: string; replayed?: boolean }>(`/api/v1/chat/proposals/${id}/${decision}`, {
      method: 'POST',
    }),
  me: () => request<User>('/api/v1/auth/me'),
  interviewers: () => request<User[]>('/api/v1/auth/interviewers'),

  listCandidates: (all = false) =>
    request<Candidate[]>(`/api/v1/candidates${all ? '?all=true' : ''}`),
  createCandidate: (payload: Record<string, unknown>) =>
    request<Candidate>('/api/v1/candidates', { method: 'POST', body: JSON.stringify(payload) }),
  updateCandidate: (id: string, payload: Record<string, unknown>) =>
    request<Candidate>(`/api/v1/candidates/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),

  createSlot: (startTime: string, endTime: string) =>
    request<Slot>('/api/v1/slots', {
      method: 'POST',
      body: JSON.stringify({ startTime, endTime }),
    }),
  createSlotsBulk: (slots: { startTime: string; endTime: string }[]) =>
    request<Slot[]>('/api/v1/slots/bulk', { method: 'POST', body: JSON.stringify({ slots }) }),
  mySlots: () => request<Slot[]>('/api/v1/slots/mine'),
  allMySlots: () => request<Slot[]>('/api/v1/slots/mine/all'),
  availableSlots: () => request<Slot[]>('/api/v1/slots/available'),
  cancelSlot: (id: string) => request<void>(`/api/v1/slots/${id}`, { method: 'DELETE' }),
  matchSlots: (payload: Record<string, unknown>) =>
    request<MatchedSlot[]>('/api/v1/slots/match', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  scheduleInterview: (payload: Record<string, unknown>) =>
    request<Interview>('/api/v1/interviews', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey() },
      body: JSON.stringify(payload),
    }),
  listInterviews: () => request<Interview[]>('/api/v1/interviews'),
  myInterviews: () => request<Interview[]>('/api/v1/interviews/mine'),
  candidateInterviews: (candidateId: string) =>
    request<Interview[]>(`/api/v1/interviews/candidate/${candidateId}`),
  updateInterviewStatus: (id: string, status: string, notes?: string) =>
    request<Interview>(`/api/v1/interviews/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, notes }),
    }),
  rescheduleInterview: (id: string, newSlotId: string, reason?: string) =>
    request<Interview>(`/api/v1/interviews/${id}/reschedule`, {
      method: 'POST',
      body: JSON.stringify({ newSlotId, reason }),
    }),
  calendarUrl: (id: string) => apiUrl(`/api/v1/interviews/${id}/calendar.ics`),
  downloadCalendar: async (id: string) => {
    const res = await fetch(apiUrl(`/api/v1/interviews/${id}/calendar.ics`), {
      headers: { Authorization: `Bearer ${getToken()}` },
    })
    if (!res.ok) throw new Error('Could not generate the calendar invite')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `xplore-interview-${id.slice(0, 8)}.ics`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  },

  submitFeedback: (payload: Record<string, unknown>) =>
    request<Feedback>('/api/v1/feedback', { method: 'POST', body: JSON.stringify(payload) }),
  feedbackForInterview: (interviewId: string) =>
    request<Feedback>(`/api/v1/feedback/interview/${interviewId}`),
  feedbackForCandidate: (candidateId: string) =>
    request<Feedback[]>(`/api/v1/feedback/candidate/${candidateId}`),
  myFeedback: () => request<Feedback[]>('/api/v1/feedback/mine'),

  listWaitlist: () => request<WaitlistEntry[]>('/api/v1/waitlist'),
  addWaitlist: (payload: Record<string, unknown>) =>
    request<WaitlistEntry>('/api/v1/waitlist', { method: 'POST', body: JSON.stringify(payload) }),
  removeWaitlist: (id: string) => request<void>(`/api/v1/waitlist/${id}`, { method: 'DELETE' }),

  dashboard: () => request<Dashboard>('/api/v1/analytics/dashboard'),
  events: (limit = 25) => request<OutboxEventView[]>(`/api/v1/analytics/events?limit=${limit}`),
  audit: (limit = 50) => request<AuditEntry[]>(`/api/v1/analytics/audit?limit=${limit}`),

  aiStatus: () => request<AiStatus>('/api/v1/ai/status'),
  parseResume: (resumeText: string, candidateId?: string) =>
    request<ParsedResume>('/api/v1/ai/parse-resume', {
      method: 'POST',
      body: JSON.stringify({ resumeText, candidateId }),
    }),
  explainMatch: (candidateId: string, slotId: string) =>
    request<MatchExplanation>('/api/v1/ai/explain-match', {
      method: 'POST',
      body: JSON.stringify({ candidateId, slotId }),
    }),
  generateQuestions: (candidateId: string, round?: string, count = 6) =>
    request<GeneratedQuestions>('/api/v1/ai/questions', {
      method: 'POST',
      body: JSON.stringify({ candidateId, round, count }),
    }),
  summarizeCandidate: (candidateId: string) =>
    request<CandidateSummary>('/api/v1/ai/summarize-candidate', {
      method: 'POST',
      body: JSON.stringify({ candidateId }),
    }),
  copilot: (prompt: string, autoBook = false) =>
    request<CopilotResult>('/api/v1/ai/copilot', {
      method: 'POST',
      body: JSON.stringify({ prompt, autoBook }),
    }),
}
