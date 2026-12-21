import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

type RoundKey = 'screening' | 'technical' | 'system'
type KanbanStage = 'new' | 'screening' | 'technical' | 'offer'

interface KanbanCard {
  id: string
  name: string
  role: string
  rating: number
  tag: string
  tagTone: 'mint' | 'blue' | 'plum' | 'amber'
  stage: KanbanStage
}

const ROUND_DEMOS: Record<
  RoundKey,
  {
    label: string
    panel: string
    candidate: string
    role: string
    interviewer: string
    exp: string
    slots: string[]
    skills: string[]
    fitNote: string
    matchPct: string
    event: string
  }
> = {
  screening: {
    label: 'Screening',
    panel: 'People Ops Panel',
    candidate: 'Priya Sharma',
    role: 'Senior Backend Engineer · 6y',
    interviewer: 'Dana Kapoor',
    exp: '7y People Ops',
    slots: ['Tue 10:00', 'Wed 11:30', 'Thu 09:30'],
    skills: ['hr', 'recruiting', 'culture', 'compensation'],
    fitNote: 'Routed to People Ops automatically — engineering calendars stay untouched.',
    matchPct: '96%',
    event: 'SLOT_BOOKED · round=SCREENING',
  },
  technical: {
    label: 'Technical',
    panel: 'Backend Engineering',
    candidate: 'Priya Sharma',
    role: 'Senior Backend Engineer · 6y',
    interviewer: 'Alice Chen',
    exp: '8y Staff Engineer',
    slots: ['Thu 14:00', 'Fri 10:00', 'Mon 15:30'],
    skills: ['java', 'spring boot', 'kafka', 'microservices'],
    fitNote: '4/4 exact stack overlap + seniority margin (+2y). Zero double-booking.',
    matchPct: '99%',
    event: 'SLOT_BOOKED · round=TECHNICAL',
  },
  system: {
    label: 'System Design',
    panel: 'Architecture Panel',
    candidate: 'Priya Sharma',
    role: 'Senior Backend Engineer · 6y',
    interviewer: 'Alice Chen',
    exp: '8y Staff Engineer',
    slots: ['Fri 11:00', 'Mon 13:00', 'Tue 16:00'],
    skills: ['kafka', 'distributed systems', 'postgresql'],
    fitNote: 'Idempotency key locked. RFC-5545 .ics calendar invite queued.',
    matchPct: '98%',
    event: 'OUTBOX_SYNCED · ics=READY',
  },
}

const JOB_CARDS = [
  {
    title: 'People Ops Screening',
    team: 'HR & Culture',
    accent: '#714B67',
    openSlots: 8,
    scheduled: 14,
    fillPct: 78,
    toHire: '2 interviewers online',
  },
  {
    title: 'Backend Technical',
    team: 'Platform Engineering',
    accent: '#01C2A8',
    openSlots: 5,
    scheduled: 19,
    fillPct: 92,
    toHire: 'Java · Spring · Kafka',
  },
  {
    title: 'System Design Panel',
    team: 'Architecture',
    accent: '#2EB8FA',
    openSlots: 4,
    scheduled: 9,
    fillPct: 68,
    toHire: 'Staff+ panel isolated',
  },
]

const KANBAN_STAGES: { key: KanbanStage; label: string; color: string }[] = [
  { key: 'new', label: 'New', color: '#6B7280' },
  { key: 'screening', label: 'Screening', color: '#2EB8FA' },
  { key: 'technical', label: 'Technical', color: '#714B67' },
  { key: 'offer', label: 'Offer Ready', color: '#01C2A8' },
]

const INITIAL_KANBAN: KanbanCard[] = [
  { id: 'c1', name: 'Priya Sharma', role: 'Sr. Backend Eng', rating: 5, tag: 'Kafka', tagTone: 'mint', stage: 'technical' },
  { id: 'c2', name: 'Marcus Rivera', role: 'Frontend Lead', rating: 4, tag: 'React', tagTone: 'blue', stage: 'screening' },
  { id: 'c3', name: 'Elena Rostova', role: 'Platform Architect', rating: 5, tag: 'Postgres', tagTone: 'plum', stage: 'offer' },
  { id: 'c4', name: 'Aarav Patel', role: 'Full-Stack Dev', rating: 4, tag: 'Spring', tagTone: 'amber', stage: 'new' },
  { id: 'c5', name: 'Nadia Benali', role: 'Data Engineer', rating: 5, tag: 'Distributed', tagTone: 'mint', stage: 'technical' },
  { id: 'c6', name: 'Tomoko Sato', role: 'SRE Engineer', rating: 4, tag: 'Kubernetes', tagTone: 'blue', stage: 'screening' },
]

const CALENDAR_DAYS = [
  { day: 12, dow: 'Mon', slots: ['09:30', '14:00'] },
  { day: 13, dow: 'Tue', slots: ['10:00', '11:30', '16:00'] },
  { day: 14, dow: 'Wed', slots: ['09:00', '13:30'] },
  { day: 15, dow: 'Thu', slots: ['10:30', '14:00', '15:30'] },
  { day: 16, dow: 'Fri', slots: ['11:00', '14:30'] },
]

const CHART_DATA = [
  { label: 'W1', scheduled: 18, completed: 14, backfilled: 2 },
  { label: 'W2', scheduled: 24, completed: 20, backfilled: 3 },
  { label: 'W3', scheduled: 21, completed: 18, backfilled: 4 },
  { label: 'W4', scheduled: 30, completed: 26, backfilled: 5 },
  { label: 'W5', scheduled: 27, completed: 24, backfilled: 3 },
  { label: 'W6', scheduled: 35, completed: 31, backfilled: 6 },
]

const ECOSYSTEM_MODULES = [
  { name: 'Skill-Graph Matching', desc: 'Rank interviewers by exact & adjacent stack overlap.', color: '#714B67', glyph: 'SG' },
  { name: 'Waitlist Auto-Backfill', desc: 'Rebook freed slots inside the same transaction.', color: '#01C2A8', glyph: 'WB' },
  { name: 'AI Scheduling Copilot', desc: 'Book from plain English or raw resume text.', color: '#FF6F6F', glyph: 'AI' },
  { name: 'RFC-5545 Calendar Sync', desc: 'Generate valid .ics invites straight from outbox.', color: '#2EB8FA', glyph: 'CS' },
  { name: 'Structured Scorecards', desc: 'Per-skill ratings and hiring-committee gates.', color: '#FBB945', glyph: 'SC' },
  { name: 'Role-Based Portals', desc: 'Separate HR dispatch and interviewer views.', color: '#4B5563', glyph: 'RB' },
]

const FAQS = [
  {
    q: 'How does Xplore prevent double-booking?',
    a: 'Every booking uses transactional slot locking and a per-request Idempotency-Key header. Two coordinators clicking the same slot simultaneously cannot create duplicate interviews.',
  },
  {
    q: 'Can interviewers see HR-only controls?',
    a: 'No. Role-based routing separates HR coordinators (/hr) from interviewers (/interviewer), who only see their own slots, upcoming interviews, AI prep questions, and scorecards.',
  },
  {
    q: 'What happens when an interview is cancelled?',
    a: 'The slot immediately returns to the available pool, and any active waitlisted candidate whose desired round and time window match is booked automatically.',
  },
  {
    q: 'Do I need an OpenAI key to test the AI features?',
    a: 'No. All five AI capabilities (resume parsing, match rationale, question prep, committee summary, and copilot) run on deterministic local heuristics out of the box.',
  },
]

const MEGA_MENU_GROUPS: {
  heading: string
  color: string
  active?: boolean
  items: { label: string; href: string; internal?: boolean }[]
}[] = [
  {
    heading: 'Scheduling',
    color: '#714B67',
    active: true,
    items: [
      { label: 'Skill-Graph Router', href: '#pipeline' },
      { label: 'Slot Calendar', href: '#calendar' },
      { label: 'Waitlist Auto-Backfill', href: '#automation' },
    ],
  },
  {
    heading: 'Hiring Ops',
    color: '#01C2A8',
    items: [
      { label: 'Open Panels', href: '#overview' },
      { label: 'Candidate Pipeline', href: '#pipeline' },
      { label: 'Resume Parser', href: '#intake' },
    ],
  },
  {
    heading: 'Intelligence',
    color: '#FF6F6F',
    items: [
      { label: 'AI Scheduling Copilot', href: '#features' },
      { label: 'Scorecards & Signals', href: '#features' },
      { label: 'Funnel Reporting', href: '#analytics' },
    ],
  },
  {
    heading: 'Workspace',
    color: '#2EB8FA',
    items: [
      { label: 'HR Coordinator (/hr)', href: '/login', internal: true },
      { label: 'Interviewer (/interviewer)', href: '/login', internal: true },
      { label: 'Pre-Seeded Demo', href: '#access' },
    ],
  },
]

function StarBadge() {
  return (
    <span className="od-star-notch" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
        <path
          d="M14 2.5l3.2 6.8 7.3 1-5.4 5.1 1.4 7.3L14 19.1 7.5 22.7l1.4-7.3-5.4-5.1 7.3-1L14 2.5z"
          fill="#FBB945"
          stroke="#1F242D"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

export default function LandingPage() {
  const { user } = useAuth()
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [demoDropOpen, setDemoDropOpen] = useState(false)
  const [activeRound, setActiveRound] = useState<RoundKey>('technical')
  const [selectedSlotIdx, setSelectedSlotIdx] = useState(0)
  const [simState, setSimState] = useState<'idle' | 'locking' | 'booked'>('idle')
  const [kanbanCards, setKanbanCards] = useState<KanbanCard[]>(INITIAL_KANBAN)
  const [calDayIdx, setCalDayIdx] = useState(3)
  const [calSlotIdx, setCalSlotIdx] = useState(1)
  const [calBooked, setCalBooked] = useState(false)
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const [whyOpen, setWhyOpen] = useState(false)

  const menuRef = useRef<HTMLDivElement>(null)
  const demoDropRef = useRef<HTMLDivElement>(null)

  const demo = ROUND_DEMOS[activeRound]
  const activeCalDay = CALENDAR_DAYS[calDayIdx]
  const dashboardPath = user?.role === 'INTERVIEWER' ? '/interviewer' : '/hr'

  useEffect(() => {
    setSelectedSlotIdx(0)
    setSimState('idle')
  }, [activeRound])

  useEffect(() => {
    setCalSlotIdx(0)
    setCalBooked(false)
  }, [calDayIdx])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
      if (demoDropRef.current && !demoDropRef.current.contains(e.target as Node)) setDemoDropOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('.od-reveal'))
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('is-visible'))
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            io.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -24px 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  const simulateBooking = () => {
    if (simState === 'locking') return
    setSimState('locking')
    window.setTimeout(() => setSimState('booked'), 550)
  }

  const advanceCard = (id: string) => {
    const order: KanbanStage[] = ['new', 'screening', 'technical', 'offer']
    setKanbanCards((prev) =>
      prev.map((card) => {
        if (card.id !== id) return card
        const nextIdx = (order.indexOf(card.stage) + 1) % order.length
        return { ...card, stage: order[nextIdx] }
      }),
    )
  }

  return (
    <div className="od-page">
      {/* STICKY HEADER */}
      <header className={scrolled ? 'od-header is-scrolled' : 'od-header'}>
        <div className="od-container od-header-inner">
          <Link to="/" className="od-logo" aria-label="Xplore home">
            <span className="od-logo-o">x</span>plore
            <span className="od-logo-dot">.</span>
          </Link>

          <nav className="od-nav" aria-label="Primary navigation">
            <div className="od-mega-wrap" ref={menuRef}>
              <button
                type="button"
                className={menuOpen ? 'od-nav-btn is-open' : 'od-nav-btn'}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                Scheduling
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                  <path d="M2.5 4.5L6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {menuOpen && (
                <div className="od-mega-panel" role="menu">
                  <div className="od-mega-grid">
                    {MEGA_MENU_GROUPS.map((grp) => (
                      <div
                        key={grp.heading}
                        className={grp.active ? 'od-mega-col is-active' : 'od-mega-col'}
                      >
                        <div className="od-mega-title" style={{ color: grp.color }}>
                          {grp.heading}
                        </div>
                        <ul>
                          {grp.items.map((item) => (
                            <li key={item.label}>
                              {item.internal ? (
                                <Link to={item.href} onClick={() => setMenuOpen(false)}>
                                  {item.label}
                                </Link>
                              ) : (
                                <a href={item.href} onClick={() => setMenuOpen(false)}>
                                  {item.label}
                                </a>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <div className="od-mega-foot">
                    <span>Pre-seeded with HR &amp; Interviewer accounts</span>
                    <Link to="/login" onClick={() => setMenuOpen(false)}>
                      Launch workspace →
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <span className="od-nav-sep" aria-hidden="true" />
            <a href="#overview" className="od-nav-link is-active">Overview</a>
            <a href="#features" className="od-nav-link">Features</a>
            <a href="#analytics" className="od-nav-link">Reporting</a>
            <a href="#faq" className="od-nav-link">FAQ</a>
          </nav>

          <div className="od-header-cta">
            {user ? (
              <Link to={dashboardPath} className="od-btn-primary od-btn-sm">
                Open app
              </Link>
            ) : (
              <>
                <Link to="/login" className="od-signin-link">
                  Sign in
                </Link>
                <Link to="/login" className="od-btn-primary od-btn-sm">
                  Try it free
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* 1. CENTERED HERO */}
        <section className="od-hero">
          <div className="od-container od-hero-text">
            <h1 className="od-display-1">
              <span className="od-mint-highlight">Next-gen</span> interview scheduling
              <br />
              for modern hiring teams
            </h1>
            <p className="od-lead">
              Route every interview round by skill graph, lock slots atomically without
              double-booking, and backfill cancellations from your waitlist in one click —
              all inside one friendly workspace.
            </p>

            <div className="od-hero-actions">
              <Link to={user ? dashboardPath : '/login'} className="od-btn-primary od-btn-lg">
                {user ? 'Open live workspace' : "Start now - It's free"}
              </Link>

              <div className="od-dropdown-wrap" ref={demoDropRef}>
                <button
                  type="button"
                  className="od-btn-light od-btn-lg"
                  aria-expanded={demoDropOpen}
                  onClick={() => setDemoDropOpen((v) => !v)}
                >
                  Open a live role
                  <svg width="13" height="13" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <path d="M2.5 4.5L6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                {demoDropOpen && (
                  <div className="od-role-menu">
                    <Link to="/login" onClick={() => setDemoDropOpen(false)}>
                      <strong>HR Coordinator Portal</strong>
                      <span>hr@xplore.com · Full dispatch &amp; matching</span>
                    </Link>
                    <Link to="/login" onClick={() => setDemoDropOpen(false)}>
                      <strong>Interviewer Portal</strong>
                      <span>alice@xplore.com · Slots &amp; scorecards</span>
                    </Link>
                  </div>
                )}
              </div>
            </div>

            <div className="od-hero-micro">
              <span>Pre-seeded with live data. Zero setup.</span>{' '}
              <button
                type="button"
                className="od-why-btn"
                onClick={() => setWhyOpen((v) => !v)}
              >
                See why
              </button>
              {whyOpen && (
                <div className="od-why-tip" role="status">
                  Connected to a live Spring Boot API and Supabase Postgres database with 4
                  interviewers, 6 candidates, scheduled rounds, and waitlist entries ready to test.
                </div>
              )}
            </div>
          </div>

          {/* 2. ELEVATED INTERACTIVE APP MOCKUP OVER CURVED ARCH */}
          <div className="od-hero-stage-band">
            <div className="od-hero-arch" aria-hidden="true" />
            <div className="od-container od-hero-frame-wrap">
              {/* Hand-drawn coral burst rays */}
              <svg className="od-doodle-burst" width="56" height="56" viewBox="0 0 56 56" fill="none" aria-hidden="true">
                <path d="M12 34L4 28M22 22L18 8M34 26L46 18M16 44L10 50" stroke="#FF6F6F" strokeWidth="3.2" strokeLinecap="round" />
              </svg>

              <div className="od-app-frame" role="region" aria-label="Interactive interview scheduling preview">
                <div className="od-app-bar">
                  <div className="od-win-dots" aria-hidden="true">
                    <span className="dot-r" />
                    <span className="dot-y" />
                    <span className="dot-g" />
                  </div>
                  <div className="od-app-tabs" role="tablist" aria-label="Interview rounds">
                    {(['screening', 'technical', 'system'] as RoundKey[]).map((k) => (
                      <button
                        key={k}
                        type="button"
                        role="tab"
                        aria-selected={activeRound === k}
                        className={activeRound === k ? 'od-app-tab is-active' : 'od-app-tab'}
                        onClick={() => setActiveRound(k)}
                      >
                        {ROUND_DEMOS[k].label}
                      </button>
                    ))}
                  </div>
                  <span className="od-app-status">
                    <span className="od-status-dot" /> Live dispatch
                  </span>
                </div>

                <div className="od-app-body">
                  <div className="od-app-pair">
                    <div className="od-entity-card">
                      <span className="od-entity-label">CANDIDATE</span>
                      <div className="od-entity-row">
                        <span className="od-avatar od-av-plum">PS</span>
                        <div>
                          <strong>{demo.candidate}</strong>
                          <small>{demo.role}</small>
                        </div>
                      </div>
                    </div>

                    <div className="od-pair-link" aria-hidden="true">
                      <span className="od-match-pill">{demo.matchPct} match</span>
                      <svg width="28" height="14" viewBox="0 0 28 14" fill="none">
                        <path d="M1 7h24m0 0l-5-5m5 5l-5 5" stroke="#714B67" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </div>

                    <div className="od-entity-card">
                      <span className="od-entity-label">{demo.panel.toUpperCase()}</span>
                      <div className="od-entity-row">
                        <span className="od-avatar od-av-mint">
                          {demo.interviewer.split(' ').map((n) => n[0]).join('')}
                        </span>
                        <div>
                          <strong>{demo.interviewer}</strong>
                          <small>{demo.exp}</small>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="od-app-mid">
                    <div>
                      <span className="od-entity-label">PICK AN OPEN 60-MIN WINDOW</span>
                      <div className="od-slot-grid">
                        {demo.slots.map((slot, idx) => (
                          <button
                            key={slot}
                            type="button"
                            className={selectedSlotIdx === idx ? 'od-slot-btn is-picked' : 'od-slot-btn'}
                            onClick={() => {
                              setSelectedSlotIdx(idx)
                              setSimState('idle')
                            }}
                          >
                            <span className="od-slot-time">{slot}</span>
                            <span className="od-slot-state">
                              {selectedSlotIdx === idx ? 'Selected' : 'Open'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="od-skill-strip">
                      {demo.skills.map((skill) => (
                        <span key={skill} className="od-skill-pill">{skill}</span>
                      ))}
                    </div>
                  </div>

                  <div className="od-app-cta-row">
                    <p>{demo.fitNote}</p>
                    <button
                      type="button"
                      className={`od-sim-lock ${simState}`}
                      onClick={simulateBooking}
                    >
                      {simState === 'idle'
                        ? 'Simulate lock →'
                        : simState === 'locking'
                          ? 'Locking slot…'
                          : '✓ Locked & .ics ready'}
                    </button>
                  </div>
                </div>

                <div className="od-app-foot">
                  <span className="od-mono-sm">
                    {simState === 'booked'
                      ? `CONFIRMED · ${demo.interviewer} @ ${demo.slots[selectedSlotIdx]}`
                      : `${demo.event} · ${demo.slots[selectedSlotIdx]}`}
                  </span>
                  <span className="od-ok-pill">0 CONFLICTS</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. CENTERED DASHBOARD BAND (bg-200) */}
        <section id="overview" className="od-band-gray od-section">
          <div className="od-container">
            <div className="od-sec-head od-reveal">
              <h2 className="od-display-2">
                Know every{' '}
                <span className="od-u-coral">panel&rsquo;s status</span> at a glance
              </h2>
              <p className="od-sec-sub">
                <strong>Keep coordinators and engineers aligned.</strong> Track open slots,
                confirmed interviews, and panel isolation from one clean dashboard.
              </p>
            </div>

            <div className="od-job-grid od-reveal">
              {JOB_CARDS.map((card) => (
                <article key={card.title} className="od-job-card" style={{ borderTopColor: card.accent }}>
                  <div className="od-job-top">
                    <span className="od-job-team">{card.team}</span>
                    <span className="od-job-dot" style={{ background: card.accent }} />
                  </div>
                  <h3>{card.title}</h3>
                  <div className="od-job-stats">
                    <div>
                      <strong>{card.openSlots}</strong>
                      <span>Open slots</span>
                    </div>
                    <div>
                      <strong>{card.scheduled}</strong>
                      <span>Scheduled</span>
                    </div>
                  </div>
                  <div className="od-meter">
                    <div className="od-meter-fill" style={{ width: `${card.fillPct}%`, background: card.accent }} />
                  </div>
                  <div className="od-job-foot">
                    <span>{card.toHire}</span>
                    <span className="od-job-pct">{card.fillPct}% utilized</span>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 4. CENTERED KANBAN PIPELINE OVER SOFT CIRCLE */}
        <section id="pipeline" className="od-band-white od-section">
          <div className="od-container">
            <div className="od-sec-head od-reveal">
              <h2 className="od-display-2">
                <span className="od-u-blue-dash">Visualize</span> your hiring pipeline
              </h2>
              <p className="od-sec-sub">
                <strong>Every candidate moves cleanly stage by stage.</strong> Click any card
                below to advance a candidate across your interactive interview board.
              </p>
            </div>

            <div className="od-circle-stage od-reveal">
              <div className="od-shape-circle" aria-hidden="true" />
              <div className="od-kanban-board">
                {KANBAN_STAGES.map((col) => {
                  const cards = kanbanCards.filter((c) => c.stage === col.key)
                  return (
                    <div key={col.key} className="od-kanban-col">
                      <div className="od-kanban-head">
                        <span className="od-kanban-title">
                          <span className="od-k-dot" style={{ background: col.color }} />
                          {col.label}
                        </span>
                        <span className="od-k-count">{cards.length}</span>
                      </div>
                      <div className="od-kanban-list">
                        {cards.map((card) => (
                          <button
                            key={card.id}
                            type="button"
                            className="od-kanban-card"
                            onClick={() => advanceCard(card.id)}
                            title="Click to advance stage"
                          >
                            <strong>{card.name}</strong>
                            <span className="od-k-role">{card.role}</span>
                            <div className="od-k-meta">
                              <span className={`od-k-tag tone-${card.tagTone}`}>{card.tag}</span>
                              <span className="od-k-stars" aria-label={`${card.rating} out of 5 stars`}>
                                {'★'.repeat(card.rating)}{'☆'.repeat(5 - card.rating)}
                              </span>
                            </div>
                          </button>
                        ))}
                        {cards.length === 0 && (
                          <div className="od-k-empty">Drop or click to move here</div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 5. ALTERNATING SPLIT: TEXT LEFT / UI RIGHT */}
        <section id="intake" className="od-band-white od-section od-split-sec">
          <div className="od-container od-split-grid">
            <div className="od-split-copy od-reveal">
              <h2 className="od-display-2 od-left">
                <span className="od-u-coral-wavy">Don&rsquo;t</span> waste time typing
              </h2>
              <p className="od-sec-sub od-left">
                <strong>Paste a resume or a single sentence.</strong> Xplore parses skills,
                estimates seniority, and maps every candidate straight to the right engineering
                or People Ops panel — no manual spreadsheets required.
              </p>
              <a href="#features" className="od-script-link">
                See AI scheduling copilot →
              </a>
            </div>

            <div className="od-split-visual od-reveal">
              <div className="od-pill-backdrop od-pill-right" aria-hidden="true" />
              <div className="od-ui-card">
                <div className="od-ui-card-head">
                  <span className="od-ui-badge-mint">Parsed CV</span>
                  <span className="od-mono-sm">match_score = 0.99</span>
                </div>
                <div className="od-profile-top">
                  <span className="od-avatar od-av-plum od-av-lg">PS</span>
                  <div>
                    <h3>Priya Sharma</h3>
                    <p>Senior Backend Engineer · 6 yrs experience</p>
                  </div>
                </div>
                <div className="od-kv-list">
                  <div>
                    <span>Detected skills</span>
                    <div className="od-skill-strip">
                      <span className="od-skill-pill">java</span>
                      <span className="od-skill-pill">spring boot</span>
                      <span className="od-skill-pill">kafka</span>
                      <span className="od-skill-pill">postgresql</span>
                    </div>
                  </div>
                  <div className="od-kv-row">
                    <span>Recommended panel</span>
                    <strong>Backend Engineering (Alice Chen)</strong>
                  </div>
                  <div className="od-kv-row">
                    <span>Copilot command</span>
                    <code>&ldquo;Book Priya for technical this week&rdquo;</code>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 6. CENTERED AUTOMATION BAND */}
        <section id="automation" className="od-band-white od-section">
          <div className="od-container">
            <div className="od-sec-head od-reveal">
              <h2 className="od-display-2">
                <span className="od-u-mint">Waitlist</span> rules that run themselves
              </h2>
              <p className="od-sec-sub">
                <strong>Cancelled at 14:00? Rebooked by 14:00:01.</strong> Inside a single
                database transaction, freed slots automatically promote the next eligible
                waitlisted candidate and queue a fresh calendar invite.
              </p>
            </div>

            <div className="od-circle-stage od-reveal">
              <div className="od-shape-circle od-circle-sm" aria-hidden="true" />
              <div className="od-auto-modal">
                <div className="od-auto-head">
                  <strong>Rule: Atomic Cancellation Backfill</strong>
                  <span className="od-toggle-pill">ACTIVE</span>
                </div>
                <div className="od-auto-steps">
                  <div className="od-auto-step">
                    <span className="od-step-time">14:00:00</span>
                    <div>
                      <strong>Interview cancelled → slot released</strong>
                      <p>Slot #204 (Thu 14:00 · Alice Chen) unlocked safely via row lock.</p>
                    </div>
                  </div>
                  <div className="od-auto-step">
                    <span className="od-step-time">14:00:00</span>
                    <div>
                      <strong>Waitlist candidate matched</strong>
                      <p>Priya Sharma matches round=TECHNICAL &amp; requested time window.</p>
                    </div>
                  </div>
                  <div className="od-auto-step is-done">
                    <span className="od-step-time">14:00:01</span>
                    <div>
                      <strong>Slot rebooked &amp; .ics invite queued</strong>
                      <p>Outbox event written with idempotency key. Zero Slack scramble.</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 7. ALTERNATING SPLIT: UI LEFT / TEXT RIGHT */}
        <section id="calendar" className="od-band-white od-section od-split-sec">
          <div className="od-container od-split-grid od-split-flip">
            <div className="od-split-visual od-reveal">
              <div className="od-pill-backdrop od-pill-left" aria-hidden="true" />
              <div className="od-ui-card od-cal-card">
                <div className="od-cal-head">
                  <strong>Choose an interview slot</strong>
                  <span>60 min · Video</span>
                </div>
                <div className="od-cal-days">
                  {CALENDAR_DAYS.map((d, i) => (
                    <button
                      key={d.day}
                      type="button"
                      className={i === calDayIdx ? 'od-cal-day is-picked' : 'od-cal-day'}
                      onClick={() => setCalDayIdx(i)}
                    >
                      <small>{d.dow}</small>
                      <strong>{d.day}</strong>
                    </button>
                  ))}
                </div>
                <div className="od-cal-slots">
                  {activeCalDay.slots.map((s, i) => (
                    <button
                      key={s}
                      type="button"
                      className={i === calSlotIdx ? 'od-cal-slot is-picked' : 'od-cal-slot'}
                      onClick={() => {
                        setCalSlotIdx(i)
                        setCalBooked(false)
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={calBooked ? 'od-btn-mint od-cal-submit' : 'od-btn-primary od-cal-submit'}
                  onClick={() => setCalBooked(true)}
                >
                  {calBooked
                    ? `✓ Booked ${activeCalDay.dow} ${activeCalDay.day} at ${activeCalDay.slots[calSlotIdx]}`
                    : `Confirm ${activeCalDay.dow} ${activeCalDay.day} at ${activeCalDay.slots[calSlotIdx]}`}
                </button>
              </div>
            </div>

            <div className="od-split-copy od-reveal">
              <h2 className="od-display-2 od-left">
                Less scheduling,
                <br />
                more <span className="od-u-plum">interviewing!</span>
              </h2>
              <p className="od-sec-sub od-left">
                <strong>Interviewers publish real windows once.</strong> Coordinators pick from
                verified availability, trigger transactional locks, and export RFC-5545
                calendar invites automatically.
              </p>
              <Link to={user ? dashboardPath : '/login'} className="od-script-link">
                Try the live scheduler →
              </Link>
            </div>
          </div>
        </section>

        {/* 8. CENTERED ANALYTICS / REPORTING BAND */}
        <section id="analytics" className="od-band-white od-section">
          <div className="od-container">
            <div className="od-sec-head od-reveal">
              <h2 className="od-display-2">
                <span className="od-u-coral">Reporting</span> that makes sense
              </h2>
              <p className="od-sec-sub">
                <strong>Spot bottlenecks before candidates drop off.</strong> Track scheduled vs.
                completed rounds, waitlist rescues, and hiring-committee throughput in real time.
              </p>
            </div>

            <div className="od-chart-card od-reveal">
              <div className="od-chart-head">
                <div>
                  <strong>Interview Throughput &amp; Backfills</strong>
                  <span>Last 6 weeks across all panels</span>
                </div>
                <div className="od-chart-legend">
                  <span><i style={{ background: '#714B67' }} />Completed</span>
                  <span><i style={{ background: '#2EB8FA' }} />Scheduled</span>
                  <span><i style={{ background: '#01C2A8' }} />Waitlist backfill</span>
                </div>
              </div>

              <div className="od-bar-chart" role="img" aria-label="Weekly interview throughput bar chart">
                {CHART_DATA.map((d) => {
                  const max = 40
                  return (
                    <div key={d.label} className="od-bar-col">
                      <div className="od-bar-stack">
                        <div className="od-bar-seg" style={{ height: `${(d.backfilled / max) * 180}px`, background: '#01C2A8' }} />
                        <div className="od-bar-seg" style={{ height: `${((d.scheduled - d.completed) / max) * 180}px`, background: '#2EB8FA' }} />
                        <div className="od-bar-seg" style={{ height: `${(d.completed / max) * 180}px`, background: '#714B67' }} />
                      </div>
                      <span className="od-bar-lbl">{d.label}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 9. ASYMMETRIC FEATURE GRID WITH CORNER-NOTCH STARS */}
        <section id="features" className="od-features-band">
          <div className="od-container">
            <div className="od-features-head od-reveal">
              <h2 className="od-display-2 od-left">
                All the <span className="od-circle-word">features</span>
                <br />
                done <span className="od-u-blue">right.</span>
              </h2>
            </div>

            <div className="od-features-layout">
              <div className="od-features-col-left">
                <article className="od-feat-card od-reveal">
                  <StarBadge />
                  <h3>Panel isolation by design</h3>
                  <p>
                    Screening rounds route strictly to People Ops, while technical and system
                    design panels go only to qualified engineers.
                  </p>
                </article>

                <article className="od-feat-card od-reveal">
                  <StarBadge />
                  <h3>Idempotent slot locking</h3>
                  <p>
                    Every booking carries an Idempotency-Key and DB transaction lock — even two
                    simultaneous clicks never create a duplicate interview.
                  </p>
                </article>

                <article className="od-feat-card od-reveal">
                  <StarBadge />
                  <h3>5 built-in AI workflows</h3>
                  <p>
                    Resume skill parsing, match rationale, tailored prep questions, committee
                    summaries, and plain-English copilot scheduling work out of the box.
                  </p>
                </article>

                <Link to={user ? dashboardPath : '/login'} className="od-script-link od-script-lg">
                  Explore all features in the workspace →
                </Link>
              </div>

              <div className="od-features-col-right">
                <article className="od-feat-card od-reveal">
                  <StarBadge />
                  <h3>Role-based dashboards</h3>
                  <p>
                    HR coordinators run full matching, waitlists, and analytics inside <code>/hr</code>.
                    Interviewers get a calm personal schedule inside <code>/interviewer</code>.
                  </p>
                </article>

                <article className="od-feat-card od-feat-chatter od-reveal">
                  <StarBadge />
                  <h3>Structured scorecards &amp; offer gates</h3>
                  <p>
                    No offer button unlocks until every required round submits per-skill ratings
                    and feedback.
                  </p>
                  <div className="od-mini-chatter">
                    <div className="od-chatter-msg">
                      <span className="od-avatar od-av-mint od-av-sm">AC</span>
                      <div>
                        <strong>Alice Chen</strong> <small>· Technical Round</small>
                        <p>Strong Kafka partitioning trade-offs. <strong>STRONG_HIRE · 4.6/5</strong></p>
                      </div>
                    </div>
                    <div className="od-chatter-msg">
                      <span className="od-avatar od-av-plum od-av-sm">DK</span>
                      <div>
                        <strong>Dana Kapoor</strong> <small>· Screening</small>
                        <p>Great cross-team communication. Ready for Offer gate.</p>
                      </div>
                    </div>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* 10. ECOSYSTEM / MODULES GRID */}
        <section className="od-band-white od-section">
          <div className="od-container">
            <div className="od-eco-head od-reveal">
              <h2 className="od-display-2 od-left">
                One <span className="od-u-blue">loop</span>, one <span className="od-u-blue">platform</span>.
              </h2>
              <p className="od-sec-sub od-left">Everything wired end-to-end across Spring Boot, Supabase Postgres, and React.</p>
            </div>

            <div className="od-eco-grid od-reveal">
              {ECOSYSTEM_MODULES.map((mod) => (
                <div key={mod.name} className="od-eco-card">
                  <div className="od-eco-icon" style={{ color: mod.color }}>
                    {mod.glyph}
                  </div>
                  <div>
                    <h3>{mod.name}</h3>
                    <p>{mod.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 11. GEOMETRIC MOSAIC SOCIAL PROOF */}
        <section className="od-band-white od-mosaic-sec">
          <div className="od-container">
            <div className="od-mosaic od-reveal">
              <div className="od-mosaic-tiles" aria-hidden="true">
                <span className="m-tile m-circle" style={{ background: '#714B67' }} />
                <span className="m-tile m-leaf-tl" style={{ background: '#F5F6F8' }} />
                <span className="m-tile m-sq" style={{ background: '#01C2A8' }} />
                <span className="m-tile m-circle" style={{ background: '#FBB945' }} />
                <span className="m-tile m-leaf-br" style={{ background: '#FF6F6F' }} />
                <span className="m-tile m-sq" style={{ background: '#2EB8FA' }} />
                <span className="m-tile m-circle" style={{ background: '#E5E7EB' }} />
                <span className="m-tile m-leaf-tr" style={{ background: '#714B67' }} />
              </div>

              <div className="od-mosaic-center">
                <h2 className="od-display-2">
                  Built for teams that <span className="od-amber-word">move fast</span>
                </h2>
                <p>Coordinate interviews in seconds instead of days of calendar ping-pong.</p>
              </div>
            </div>
          </div>
        </section>

        {/* 12. TESTIMONIAL CARD */}
        <section className="od-band-white od-section od-testi-sec">
          <div className="od-container">
            <div className="od-testi-card od-reveal">
              <span className="od-quote-mark" aria-hidden="true">&ldquo;&ldquo;</span>
              <span className="od-testi-avatar" aria-hidden="true">AC</span>
              <blockquote>
                &ldquo;We stopped losing great engineers to slow scheduling. Skill-graph routing
                and automatic waitlist backfills cut our time-to-interview in half.&rdquo;
              </blockquote>
              <div className="od-testi-meta">
                <strong>Alice Chen</strong>
                <span>Staff Backend Engineer · Technical Panel Lead</span>
              </div>
            </div>
          </div>
        </section>

        {/* 13. FAQ ACCORDION */}
        <section id="faq" className="od-band-gray od-section">
          <div className="od-container od-faq-container">
            <div className="od-sec-head od-reveal">
              <h2 className="od-display-2">Common questions</h2>
            </div>
            <div className="od-faq-list od-reveal">
              {FAQS.map((item, idx) => {
                const open = openFaq === idx
                return (
                  <div key={item.q} className={open ? 'od-faq-item is-open' : 'od-faq-item'}>
                    <button
                      type="button"
                      className="od-faq-q"
                      aria-expanded={open}
                      onClick={() => setOpenFaq(open ? null : idx)}
                    >
                      <span>{item.q}</span>
                      <span className="od-faq-plus" aria-hidden="true">{open ? '−' : '+'}</span>
                    </button>
                    {open && <p className="od-faq-a">{item.a}</p>}
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* 14. BOTTOM CONVERSION BANNER */}
        <section id="access" className="od-band-white od-cta-sec">
          <div className="od-container od-cta-inner od-reveal">
            <h2 className="od-display-1">
              <span className="od-spark-word">Unleash</span> your hiring speed
            </h2>
            <p className="od-lead">
              Step right into the live workspace with pre-seeded coordinators, interviewers,
              candidates, and waitlist entries.
            </p>

            <div className="od-cta-action">
              <Link to={user ? dashboardPath : '/login'} className="od-btn-primary od-btn-lg">
                {user ? 'Open workspace' : "Start now - It's free"}
              </Link>
              <svg className="od-cta-arrow" width="38" height="38" viewBox="0 0 38 38" fill="none" aria-hidden="true">
                <path d="M8 32c10-2 18-10 20-24m0 0l-7 5m7-5l6 6" stroke="#01C2A8" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>

            <div className="od-creds-row">
              <code>hr@xplore.com</code>
              <code>alice@xplore.com</code>
              <code>dana@xplore.com</code>
              <span className="od-cred-pw">pw: Password123!</span>
            </div>
          </div>
        </section>
      </main>

      {/* DARK SLATE-NAVY FOOTER */}
      <footer className="od-footer">
        <div className="od-container">
          <div className="od-footer-brand">
            <span className="od-logo-white">xplore<span className="od-logo-dot">.</span></span>
          </div>

          <div className="od-footer-grid">
            <div>
              <h4>Product</h4>
              <ul>
                <li><a href="#overview">Open Panels</a></li>
                <li><a href="#pipeline">Kanban Pipeline</a></li>
                <li><a href="#calendar">Slot Calendar</a></li>
                <li><a href="#analytics">Reporting</a></li>
              </ul>
            </div>
            <div>
              <h4>Workflow</h4>
              <ul>
                <li><a href="#intake">Resume Parsing</a></li>
                <li><a href="#automation">Waitlist Backfill</a></li>
                <li><a href="#features">Structured Scorecards</a></li>
                <li><a href="#faq">FAQ</a></li>
              </ul>
            </div>
            <div>
              <h4>Access</h4>
              <ul>
                <li><Link to="/login">HR Coordinator</Link></li>
                <li><Link to="/login">Interviewer Portal</Link></li>
                <li><a href="#access">Demo Credentials</a></li>
              </ul>
            </div>
            <div className="od-footer-about">
              <span className="od-lang-pill">English</span>
              <p>
                Xplore is an event-driven interview scheduling platform built to eliminate
                calendar ping-pong and double-bookings for engineering hiring teams.
              </p>
              <p className="od-muted-foot">
                Spring Boot · Supabase Postgres · React
              </p>
            </div>
          </div>
        </div>

        <div className="od-footer-sub">
          <div className="od-container od-footer-sub-inner">
            <span>Xplore Interview Scheduler — Original UI inspired by modern editorial SaaS</span>
          </div>
        </div>
      </footer>

      {/* FLOATING PLUM QUICK-ACCESS FAB */}
      <Link to={user ? dashboardPath : '/login'} className="od-fab" aria-label="Launch live workspace" title="Try live demo workspace">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Link>
    </div>
  )
}
