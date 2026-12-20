import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

type RoundKey = 'screening' | 'technical' | 'system'
type PillarKey = 'matching' | 'waitlist' | 'copilot' | 'scorecards'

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
    fitNote: 'Routed automatically to People Ops — engineering calendars stay untouched.',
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
    fitNote: 'Idempotency key locked. RFC-5545 .ics calendar invite ready.',
    event: 'OUTBOX_SYNCED · ics=READY',
  },
}

const PILLARS: {
  key: PillarKey
  num: string
  title: string
  summary: string
  tag: string
  headline: string
  body: string
  rows: { k: string; v: string; ok?: boolean }[]
}[] = [
  {
    key: 'matching',
    num: '01',
    title: 'Skill-Graph Matching',
    summary: 'Exact & adjacent skill ranking with strict panel isolation.',
    tag: 'PANEL_ROUTER',
    headline: 'Engineers interview engineers. People Ops handles screening.',
    body: 'Every round enforces panel eligibility and seniority fit automatically, preventing accidental cross-booking.',
    rows: [
      { k: 'Candidate stack', v: 'java, spring boot, kafka' },
      { k: 'Selected panel', v: 'Alice Chen (Staff · 8y)', ok: true },
      { k: 'Overlap & coverage', v: '100% exact match · +2y exp', ok: true },
    ],
  },
  {
    key: 'waitlist',
    num: '02',
    title: 'Waitlist Auto-Backfill',
    summary: 'Cancelled slots rebook the next eligible candidate atomically.',
    tag: 'WAITLIST_ENGINE',
    headline: 'Cancelled at 14:00. Rebooked by 14:00:01.',
    body: 'Inside the same database transaction, a cancelled interview frees the slot and assigns the highest-priority waitlisted candidate.',
    rows: [
      { k: '14:00:00', v: 'Interview cancelled → slot released' },
      { k: '14:00:00', v: 'Waitlist window matched (Priya Sharma)', ok: true },
      { k: '14:00:01', v: 'Slot locked & .ics invite queued', ok: true },
    ],
  },
  {
    key: 'copilot',
    num: '03',
    title: 'AI Scheduling Copilot',
    summary: 'Plain-English booking and instant resume skill extraction.',
    tag: 'AI_DISPATCH',
    headline: 'From a sentence or raw CV to ranked slots.',
    body: 'Type "Book Alex for screening this week" or paste resume text. Xplore resolves candidate, round, skills, and date window cleanly.',
    rows: [
      { k: 'Prompt', v: '"Book Alex for screening this week"' },
      { k: 'Resolved intent', v: 'round=SCREENING · 7d window', ok: true },
      { k: 'Guarded path', v: 'Same locks & idempotency as HR UI', ok: true },
    ],
  },
  {
    key: 'scorecards',
    num: '04',
    title: 'Structured Scorecards',
    summary: 'Per-skill ratings, hiring-committee summaries, and offer gates.',
    tag: 'CONSENSUS_GATE',
    headline: 'No offer button until every required round is scored.',
    body: 'Interviewers rate each skill in their dedicated portal, unlocking AI hiring-committee consensus and funnel analytics.',
    rows: [
      { k: 'Rounds completed', v: '2 / 2 required rounds', ok: true },
      { k: 'Committee signal', v: 'STRONG_HIRE · 4.6 / 5.0', ok: true },
      { k: 'Pipeline status', v: 'Eligible for Offer', ok: true },
    ],
  },
]

const TIMETABLE = [
  {
    code: '01',
    phase: 'Availability',
    title: 'Interviewers open real windows, not vague calendars.',
    detail: 'Publish a single 60-minute slot or an entire week of weekday mornings without duplicates.',
  },
  {
    code: '02',
    phase: 'Matching',
    title: 'Skill-graph routing pairs the right room automatically.',
    detail: 'Screening goes to People Ops. Deep-dive technical goes to engineers who actually ship that stack.',
  },
  {
    code: '03',
    phase: 'Resilience',
    title: 'Cancellations backfill from the waitlist in one transaction.',
    detail: 'No orphaned slots, no Slack scrambles—the next eligible candidate takes the freed hour.',
  },
  {
    code: '04',
    phase: 'Decision',
    title: 'Scorecards gate the offer until every round is heard.',
    detail: 'Per-skill ratings and AI committee summaries turn scattered notes into a clear hire signal.',
  },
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

export default function LandingPage() {
  const { user } = useAuth()
  const [activeRound, setActiveRound] = useState<RoundKey>('technical')
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number>(0)
  const [activePillar, setActivePillar] = useState<PillarKey>('matching')
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const boardRef = useRef<HTMLDivElement>(null)

  const demo = ROUND_DEMOS[activeRound]
  const pillar = PILLARS.find((p) => p.key === activePillar) ?? PILLARS[0]
  const dashboardPath = user?.role === 'INTERVIEWER' ? '/interviewer' : '/hr'

  useEffect(() => {
    setSelectedSlotIdx(0)
  }, [activeRound])

  useEffect(() => {
    let rafId = 0
    const onScroll = () => {
      if (rafId) return
      rafId = window.requestAnimationFrame(() => {
        document.documentElement.style.setProperty('--scroll-y', String(window.scrollY))
        rafId = 0
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  const handleBoardMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = boardRef.current
    if (!el || window.innerWidth < 900) return
    const rect = el.getBoundingClientRect()
    const px = (e.clientX - rect.left) / rect.width
    const py = (e.clientY - rect.top) / rect.height
    const rx = ((0.5 - py) * 10).toFixed(2)
    const ry = ((px - 0.5) * 12).toFixed(2)
    el.style.setProperty('--rx', `${rx}deg`)
    el.style.setProperty('--ry', `${ry}deg`)
    el.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`)
    el.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`)
  }

  const handleBoardLeave = () => {
    const el = boardRef.current
    if (!el) return
    el.style.setProperty('--rx', '0deg')
    el.style.setProperty('--ry', '0deg')
    el.style.setProperty('--gx', '50%')
    el.style.setProperty('--gy', '50%')
  }

  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('.ed-reveal'))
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
      { threshold: 0.12, rootMargin: '0px 0px -30px 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  return (
    <div className="ed">
      <header className="ed-nav">
        <div className="ed-wrap ed-nav-inner">
          <Link to="/" className="ed-brand">
            <span className="ed-brand-mark" aria-hidden="true">X</span>
            <span className="ed-brand-word">xplore</span>
            <span className="ed-brand-tag">scheduling</span>
          </Link>

          <nav className="ed-links">
            <a href="#platform">Platform</a>
            <a href="#workflow">Workflow</a>
            <a href="#faq">FAQ</a>
            <a href="#access">Demo</a>
          </nav>

          <div className="ed-nav-cta">
            {user ? (
              <Link to={dashboardPath} className="ed-pill-btn ed-pill-solid">
                Open console
                <svg className="ed-arr" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M3.5 8h9m0 0L9 4.5M12.5 8L9 11.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            ) : (
              <>
                <Link to="/login" className="ed-text-link">
                  Sign in
                </Link>
                <Link to="/login" className="ed-pill-btn ed-pill-solid">
                  Enter workspace
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="ed-hero">
          <div className="ed-aurora" aria-hidden="true">
            <span className="ed-orb ed-orb-1" />
            <span className="ed-orb ed-orb-2" />
            <span className="ed-orb ed-orb-3" />
          </div>
          <div className="ed-wrap ed-hero-grid">
            <div className="ed-hero-copy">
              <p className="ed-kicker ed-in" style={{ animationDelay: '0ms' }}>
                FOR HIRING COORDINATORS &amp; ENGINEERING PANELS
              </p>
              <h1 className="ed-in" style={{ animationDelay: '80ms' }}>
                Interview loops,
                <br />
                <span>scheduled with precision.</span>
              </h1>
              <p className="ed-lead ed-in" style={{ animationDelay: '160ms' }}>
                Route every round by skill graph, lock slots atomically, and backfill cancellations
                from your waitlist before anyone notices.
              </p>
              <div className="ed-actions ed-in" style={{ animationDelay: '240ms' }}>
                <Link to={user ? dashboardPath : '/login'} className="ed-pill-btn ed-pill-emerald">
                  {user ? 'Go to dashboard' : 'Try the live workspace'}
                  <svg className="ed-arr" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 8h9m0 0L9 4.5M12.5 8L9 11.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </Link>
                <a href="#platform" className="ed-pill-btn ed-pill-ghost">
                  Explore platform
                </a>
              </div>
              <div className="ed-meta-row ed-in" style={{ animationDelay: '320ms' }}>
                <span>✓ 5 interview rounds</span>
                <span>✓ Zero double-bookings</span>
                <span>✓ .ics calendar invites</span>
              </div>
            </div>

            <div
              ref={boardRef}
              onMouseMove={handleBoardMove}
              onMouseLeave={handleBoardLeave}
              className="ed-board ed-board-3d ed-in"
              style={{ animationDelay: '180ms' }}
              aria-label="Interactive round matcher preview"
            >
              <div className="ed-board-bar">
                <span className="ed-mono ed-live-badge">
                  <span className="ed-live-dot" aria-hidden="true" />
                  LIVE_DISPATCH
                </span>
                <div className="ed-round-tabs" role="tablist" aria-label="Preview interview round">
                  {(['screening', 'technical', 'system'] as RoundKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={activeRound === key}
                      className={activeRound === key ? 'ed-rtab is-active' : 'ed-rtab'}
                      onClick={() => setActiveRound(key)}
                    >
                      {ROUND_DEMOS[key].label}
                    </button>
                  ))}
                </div>
              </div>

              <div key={activeRound} className="ed-board-body ed-swap">
                <div className="ed-slot-pair">
                  <div>
                    <span className="ed-label">CANDIDATE</span>
                    <strong>{demo.candidate}</strong>
                    <p>{demo.role}</p>
                  </div>
                  <div className="ed-arrow" aria-hidden="true">⟶</div>
                  <div>
                    <span className="ed-label">{demo.panel.toUpperCase()}</span>
                    <strong>{demo.interviewer}</strong>
                    <p>{demo.exp}</p>
                  </div>
                </div>

                <div>
                  <span className="ed-label">PICK AN OPEN SLOT (INTERACTIVE)</span>
                  <div className="ed-slot-picker">
                    {demo.slots.map((slotLabel, idx) => (
                      <button
                        key={slotLabel}
                        type="button"
                        className={selectedSlotIdx === idx ? 'ed-slot-btn is-picked' : 'ed-slot-btn'}
                        onClick={() => setSelectedSlotIdx(idx)}
                      >
                        <span className="ed-mono">{slotLabel}</span>
                        <span>{selectedSlotIdx === idx ? 'Selected' : 'Open'}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ed-skill-strip">
                  {demo.skills.map((s) => (
                    <span key={s} className="ed-skill">{s}</span>
                  ))}
                </div>

                <p className="ed-fit-note">{demo.fitNote}</p>
              </div>

              <div className="ed-board-foot">
                <span className="ed-mono">{demo.event} · {demo.slots[selectedSlotIdx]}</span>
                <span className="ed-mono">0 CONFLICTS</span>
              </div>
            </div>
          </div>
        </section>

        <section className="ed-proof">
          <div className="ed-wrap ed-proof-grid ed-reveal">
            <div className="ed-proof-item">
              <strong>5 Rounds</strong>
              <span>Screening, Technical, System Design, HM &amp; HR</span>
            </div>
            <div className="ed-proof-item">
              <strong>1:1 Atomic Lock</strong>
              <span>Idempotent booking prevents double-booked interviewers</span>
            </div>
            <div className="ed-proof-item">
              <strong>Instant Backfill</strong>
              <span>Waitlisted candidates claim cancelled slots automatically</span>
            </div>
            <div className="ed-proof-item">
              <strong>Full Outbox</strong>
              <span>Every booking, reschedule &amp; scorecard is audit-logged</span>
            </div>
          </div>
        </section>

        <section id="platform" className="ed-bento-sec">
          <div className="ed-wrap">
            <div className="ed-sec-intro ed-reveal">
              <span className="ed-mono">01 / INTERACTIVE PLATFORM</span>
              <h2>Four systems working as one scheduling loop.</h2>
            </div>

            <div className="ed-showcase ed-reveal">
              <div className="ed-pillar-list" role="tablist" aria-label="Platform capabilities">
                {PILLARS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={activePillar === item.key}
                    className={activePillar === item.key ? 'ed-pillar-btn is-active' : 'ed-pillar-btn'}
                    onClick={() => setActivePillar(item.key)}
                  >
                    <span className="ed-mono ed-pillar-num">{item.num}</span>
                    <div>
                      <strong>{item.title}</strong>
                      <p>{item.summary}</p>
                    </div>
                  </button>
                ))}
              </div>

              <div key={pillar.key} className="ed-pillar-stage ed-swap">
                <div className="ed-tile-head">
                  <span className="ed-mono">{pillar.tag}</span>
                  <span className="ed-tag-lime">Live in workspace</span>
                </div>
                <h3>{pillar.headline}</h3>
                <p className="ed-stage-body">{pillar.body}</p>

                <div className="ed-stage-rows">
                  {pillar.rows.map((r) => (
                    <div key={r.k} className="ed-stage-row">
                      <span className="ed-mono">{r.k}</span>
                      <strong className={r.ok ? 'is-ok' : ''}>{r.v}</strong>
                    </div>
                  ))}
                </div>

                {activePillar === 'waitlist' && (
                  <div className="ed-timeline-strip">
                    <div className="ed-tl-node">
                      <span className="ed-mono">14:00</span>
                      <strong>Slot released</strong>
                    </div>
                    <div className="ed-tl-line" />
                    <div className="ed-tl-node">
                      <span className="ed-mono">TX</span>
                      <strong>Waitlist matched</strong>
                    </div>
                    <div className="ed-tl-line" />
                    <div className="ed-tl-node is-done">
                      <span className="ed-mono">BOOKED</span>
                      <strong>Invite queued</strong>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        <section id="workflow" className="ed-paper">
          <div className="ed-wrap">
            <div className="ed-paper-head ed-reveal">
              <span className="ed-mono">02 / THE TIMETABLE</span>
              <h2>Four quiet guarantees from first screen to offer.</h2>
            </div>

            <div className="ed-timetable">
              {TIMETABLE.map((row, idx) => (
                <div
                  key={row.code}
                  className="ed-tt-row ed-reveal"
                  style={{ transitionDelay: `${idx * 70}ms` }}
                >
                  <span className="ed-mono ed-tt-code">{row.code}</span>
                  <span className="ed-tt-phase">{row.phase}</span>
                  <div className="ed-tt-content">
                    <h3>{row.title}</h3>
                    <p>{row.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="ed-faq-sec">
          <div className="ed-wrap ed-faq-wrap">
            <div className="ed-sec-intro ed-reveal">
              <span className="ed-mono">03 / QUESTIONS</span>
              <h2>Common questions</h2>
            </div>
            <div className="ed-faq-list ed-reveal">
              {FAQS.map((item, idx) => {
                const open = openFaq === idx
                return (
                  <div key={item.q} className={open ? 'ed-faq-item is-open' : 'ed-faq-item'}>
                    <button
                      type="button"
                      className="ed-faq-q"
                      aria-expanded={open}
                      onClick={() => setOpenFaq(open ? null : idx)}
                    >
                      <span>{item.q}</span>
                      <span className="ed-faq-icon" aria-hidden="true">{open ? '−' : '+'}</span>
                    </button>
                    {open && <p className="ed-faq-a">{item.a}</p>}
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        <section id="access" className="ed-demo-sec">
          <div className="ed-wrap ed-demo-inner ed-reveal">
            <div>
              <span className="ed-mono">04 / LIVE ENVIRONMENT</span>
              <h2>Step into the console with pre-seeded teams.</h2>
              <p>
                No setup required. Sign in with one click as an HR coordinator or jump straight into
                an interviewer&rsquo;s schedule.
              </p>
              <div className="ed-creds">
                <code>hr@xplore.com</code>
                <code>alice@xplore.com</code>
                <code>dana@xplore.com</code>
                <span className="ed-mono">pw: Password123!</span>
              </div>
            </div>
            <Link to={user ? dashboardPath : '/login'} className="ed-pill-btn ed-pill-emerald ed-pill-xl">
              {user ? 'Open workspace' : 'Sign in to Xplore'}
              <svg className="ed-arr" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3.5 8h9m0 0L9 4.5M12.5 8L9 11.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>
        </section>
      </main>

      <footer className="ed-footer">
        <div className="ed-wrap ed-footer-inner">
          <span>xplore. — Event-driven interview scheduling</span>
          <span className="ed-mono">Spring Boot · Supabase Postgres · React</span>
        </div>
      </footer>
    </div>
  )
}
