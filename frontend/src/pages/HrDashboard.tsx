import { useCallback, useEffect, useState } from 'react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import type {
  AiStatus, AuditEntry, Candidate, Dashboard, Interview, OutboxEventView, Slot, WaitlistEntry,
} from '../types'
import { AnalyticsTab } from './hr/AnalyticsTab'
import { CandidatesTab } from './hr/CandidatesTab'
import { CopilotTab } from './hr/CopilotTab'
import { EventsTab } from './hr/EventsTab'
import { InterviewsTab } from './hr/InterviewsTab'
import { MatchTab } from './hr/MatchTab'
import { WaitlistTab } from './hr/WaitlistTab'

const TABS = [
  { id: 'match', label: 'Match & book' },
  { id: 'candidates', label: 'Candidates' },
  { id: 'interviews', label: 'Interviews' },
  { id: 'waitlist', label: 'Waitlist' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'copilot', label: 'AI copilot' },
  { id: 'events', label: 'Events & audit' },
] as const

type TabId = (typeof TABS)[number]['id']

export default function HrDashboard() {
  const { user, logout } = useAuth()
  const toast = useToast()
  const [tab, setTab] = useState<TabId>('match')

  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [interviews, setInterviews] = useState<Interview[]>([])
  const [slots, setSlots] = useState<Slot[]>([])
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([])
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [events, setEvents] = useState<OutboxEventView[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)

  const load = useCallback(async () => {
    try {
      const [c, i, s, w, d] = await Promise.all([
        api.listCandidates(),
        api.listInterviews(),
        api.availableSlots(),
        api.listWaitlist(),
        api.dashboard(),
      ])
      setCandidates(c)
      setInterviews(i)
      setSlots(s)
      setWaitlist(w)
      setDashboard(d)
    } catch (err) {
      toast.error('Could not load data', (err as Error).message)
    }
  }, [toast])

  const loadEvents = useCallback(async () => {
    try {
      const [e, a] = await Promise.all([api.events(40), api.audit(50)])
      setEvents(e)
      setAudit(a)
    } catch {
      /* the events panel is diagnostic; a failure here shouldn't nag */
    }
  }, [])

  useEffect(() => {
    load()
    loadEvents()
    api.aiStatus().then(setAiStatus).catch(() => setAiStatus(null))
  }, [load, loadEvents])

  const refreshAll = useCallback(async () => {
    await load()
    await loadEvents()
  }, [load, loadEvents])

  return (
    <div className="page">
      <header className="topbar">
        <div>
          <h1>Xplore · HR console</h1>
          <p className="muted">
            {user?.fullName} · {user?.email}
            {aiStatus && <span className="pill pill-ai">AI: {aiStatus.activeProvider}</span>}
          </p>
        </div>
        <div className="row">
          <button className="btn-secondary" onClick={refreshAll}>
            Refresh
          </button>
          <button className="btn-secondary" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      {dashboard && (
        <div className="strip">
          <StripItem label="Candidates" value={dashboard.totalCandidates} />
          <StripItem label="Scheduled" value={dashboard.interviewsScheduled} />
          <StripItem label="Open slots" value={dashboard.slotsAvailable} />
          <StripItem label="Utilization" value={`${dashboard.slotUtilizationPct}%`} />
          <StripItem label="Next 7 days" value={dashboard.upcomingNext7Days} />
          <StripItem label="Waiting" value={waitlist.length} />
        </div>
      )}

      <nav className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={tab === t.id ? 'tab tab-active' : 'tab'}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main>
        {tab === 'match' && <MatchTab candidates={candidates} onBooked={refreshAll} />}
        {tab === 'candidates' && <CandidatesTab candidates={candidates} onChanged={refreshAll} />}
        {tab === 'interviews' && (
          <InterviewsTab interviews={interviews} availableSlots={slots} onChanged={refreshAll} />
        )}
        {tab === 'waitlist' && (
          <WaitlistTab candidates={candidates} waitlist={waitlist} onChanged={refreshAll} />
        )}
        {tab === 'analytics' && <AnalyticsTab dashboard={dashboard} />}
        {tab === 'copilot' && <CopilotTab aiStatus={aiStatus} onBooked={refreshAll} />}
        {tab === 'events' && <EventsTab events={events} audit={audit} onRefresh={loadEvents} />}
      </main>
    </div>
  )
}

function StripItem({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="strip-item">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  )
}
