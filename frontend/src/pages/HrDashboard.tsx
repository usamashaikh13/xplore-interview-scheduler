import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { StripItem } from '../components/StripItem'
import { useToast } from '../components/Toast'
import { ChatDrawer } from '../features/chat/ChatDrawer'
import type {
  AiStatus, AuditEntry, Candidate, Dashboard, Interview, OutboxEventView, Slot, WaitlistEntry,
} from '../types'
import { AnalyticsTab } from './hr/AnalyticsTab'
import { CandidatesTab } from './hr/CandidatesTab'
import { CopilotTab } from './hr/CopilotTab'
import { EventsTab } from './hr/EventsTab'
import { HiredTab } from './hr/HiredTab'
import { InterviewsTab } from './hr/InterviewsTab'
import { MatchTab } from './hr/MatchTab'
import { WaitlistTab } from './hr/WaitlistTab'

const TABS = [
  { id: 'match', label: 'Match & book' },
  { id: 'candidates', label: 'Candidates' },
  { id: 'interviews', label: 'Interviews' },
  { id: 'waitlist', label: 'Waitlist' },
  { id: 'hired', label: 'Hired' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'copilot', label: 'AI copilot' },
  { id: 'events', label: 'Events & audit' },
] as const

type TabId = (typeof TABS)[number]['id']

export default function HrDashboard() {
  const { user, logout } = useAuth()
  const toast = useToast()
  const [tab, setTab] = useState<TabId>('match')
  const [interviewsFilter, setInterviewsFilter] = useState<string>('ALL')

  const jumpTo = useCallback((target: TabId, filter?: string) => {
    if (filter) setInterviewsFilter(filter)
    setTab(target)
  }, [])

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

  const initials = (user?.fullName || 'HR')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  const tabCount = (id: TabId): number | null => {
    if (id === 'candidates') return candidates.length
    if (id === 'interviews') return interviews.length
    if (id === 'waitlist') return waitlist.length
    return null
  }

  return (
    <div className="od-app-shell">
      <header className="od-app-topbar">
        <div className="od-app-topbar-inner">
          <div className="od-app-topbar-left">
            <Link to="/" className="od-logo" title="Back to Xplore home">
              <span className="od-logo-o">x</span>plore<span className="od-logo-dot">.</span>
            </Link>
            <span className="od-nav-sep" aria-hidden="true" />
            <span className="od-module-chip">HR Console</span>
            {user?.role === 'ADMIN' && (
              <Link to="/interviewer" className="btn-secondary btn-sm-pad" style={{ textDecoration: 'none' }}>
                Interviewer view →
              </Link>
            )}
            {aiStatus && <span className="pill pill-ai">AI: {aiStatus.activeProvider}</span>}
          </div>
          <div className="od-app-topbar-right">
            <div className="od-user-badge">
              <span className="od-avatar od-av-plum od-av-sm">{initials}</span>
              <div className="od-user-copy">
                <strong>{user?.fullName}</strong>
                <span>{user?.email}</span>
              </div>
            </div>
            <button className="btn-secondary btn-sm-pad" onClick={refreshAll}>
              Refresh
            </button>
            <button className="btn-secondary btn-sm-pad" onClick={logout}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <div className="page">
        <div className="od-page-intro">
          <div>
            <h1 className="od-console-h1">Recruitment workspace</h1>
            <p className="muted small">
              Match panels by skill graph, move candidates across stages, and track funnel health.
            </p>
          </div>
        </div>

        {dashboard && (
          <div className="strip od-strip">
            <StripItem
              label="Candidates"
              value={dashboard.totalCandidates}
              onClick={() => jumpTo('candidates')}
              title="View the candidate pipeline"
            />
            <StripItem
              label="Scheduled"
              value={dashboard.interviewsScheduled}
              onClick={() => jumpTo('interviews', 'SCHEDULED')}
              title="View scheduled interviews"
            />
            <StripItem
              label="Open slots"
              value={dashboard.slotsAvailable}
              onClick={() => jumpTo('match')}
              title="Find and book open slots"
            />
            <StripItem
              label="Utilization"
              value={`${dashboard.slotUtilizationPct}%`}
              onClick={() => jumpTo('analytics')}
              title="View slot utilization analytics"
            />
            <StripItem
              label="Next 7 days"
              value={dashboard.upcomingNext7Days}
              onClick={() => jumpTo('interviews', 'SCHEDULED')}
              title="View the upcoming interview schedule"
            />
            <StripItem
              label="Waiting"
              value={waitlist.length}
              onClick={() => jumpTo('waitlist')}
              title="View the waitlist"
            />
          </div>
        )}

        <nav className="tabs od-tabs">
          {TABS.map((t) => {
            const count = tabCount(t.id)
            return (
              <button
                key={t.id}
                className={tab === t.id ? 'tab tab-active' : 'tab'}
                onClick={() => setTab(t.id)}
              >
                <span>{t.label}</span>
                {count !== null && <span className="od-tab-count">{count}</span>}
              </button>
            )
          })}
        </nav>

        <main>
          {tab === 'match' && (
            <MatchTab
              candidates={candidates}
              onBooked={refreshAll}
              onJumpWaitlist={() => jumpTo('waitlist')}
            />
          )}
          {tab === 'candidates' && <CandidatesTab onChanged={refreshAll} />}
          {tab === 'interviews' && (
            <InterviewsTab
              interviews={interviews}
              availableSlots={slots}
              onChanged={refreshAll}
              initialFilter={interviewsFilter}
            />
          )}
          {tab === 'waitlist' && (
            <WaitlistTab candidates={candidates} waitlist={waitlist} onChanged={refreshAll} />
          )}
          {tab === 'hired' && <HiredTab />}
          {tab === 'analytics' && <AnalyticsTab dashboard={dashboard} />}
          {tab === 'copilot' && <CopilotTab aiStatus={aiStatus} onBooked={refreshAll} />}
          {tab === 'events' && <EventsTab events={events} audit={audit} onRefresh={loadEvents} />}
        </main>
      </div>
      <ChatDrawer onMutated={refreshAll} />
    </div>
  )
}
