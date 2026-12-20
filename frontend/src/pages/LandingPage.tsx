import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

type RoundKey = 'screening' | 'technical' | 'system'

const ROUND_DEMOS: Record<
  RoundKey,
  {
    label: string
    panel: string
    candidate: string
    role: string
    interviewer: string
    exp: string
    slot: string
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
    slot: 'Tue, 10:00 – 11:00 UTC',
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
    slot: 'Thu, 14:00 – 15:00 UTC',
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
    slot: 'Fri, 11:00 – 12:00 UTC',
    skills: ['kafka', 'distributed systems', 'postgresql'],
    fitNote: 'Idempotency key locked. RFC-5545 .ics calendar invite ready.',
    event: 'OUTBOX_SYNCED · ics=READY',
  },
}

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

export default function LandingPage() {
  const { user } = useAuth()
  const [activeRound, setActiveRound] = useState<RoundKey>('technical')
  const demo = ROUND_DEMOS[activeRound]
  const dashboardPath = user?.role === 'INTERVIEWER' ? '/interviewer' : '/hr'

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
      { threshold: 0.14, rootMargin: '0px 0px -40px 0px' },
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
            <a href="#architecture">Architecture</a>
            <a href="#workflow">Workflow</a>
            <a href="#access">Demo access</a>
          </nav>

          <div className="ed-nav-cta">
            {user ? (
              <Link to={dashboardPath} className="ed-pill-btn ed-pill-solid">
                Open console →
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
                Most scheduling tools treat a principal engineer and a recruiter like identical
                calendar blocks. Xplore routes every round by skill graph, locks slots atomically,
                and backfills cancellations before anyone notices.
              </p>
              <div className="ed-actions ed-in" style={{ animationDelay: '240ms' }}>
                <Link to={user ? dashboardPath : '/login'} className="ed-pill-btn ed-pill-emerald">
                  {user ? 'Go to dashboard' : 'Try the live workspace'}
                  <svg className="ed-arr" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 8h9m0 0L9 4.5M12.5 8L9 11.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </Link>
                <a href="#workflow" className="ed-pill-btn ed-pill-ghost">
                  See how a loop runs
                </a>
              </div>
              <div className="ed-meta-row ed-in" style={{ animationDelay: '320ms' }}>
                <span>✓ Spring Boot · Supabase Postgres</span>
                <span>✓ Idempotent booking</span>
                <span>✓ RFC-5545 .ics invites</span>
              </div>
            </div>

            <div className="ed-board ed-in" style={{ animationDelay: '200ms' }} aria-label="Interactive round matcher preview">
              <div className="ed-board-bar">
                <span className="ed-mono ed-live-badge">
                  <span className="ed-live-dot" aria-hidden="true" />
                  LIVE_DISPATCH / ROUND_SWITCHER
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

                <div className="ed-slot-time">
                  <span className="ed-mono">{demo.slot}</span>
                  <span className="ed-status-chip">LOCKED · 1:1</span>
                </div>

                <div className="ed-skill-strip">
                  {demo.skills.map((s) => (
                    <span key={s} className="ed-skill">{s}</span>
                  ))}
                </div>

                <p className="ed-fit-note">{demo.fitNote}</p>
              </div>

              <div className="ed-board-foot">
                <span className="ed-mono">{demo.event}</span>
                <span className="ed-mono">0 CONFLICTS</span>
              </div>
            </div>
          </div>
        </section>

        <section id="architecture" className="ed-bento-sec">
          <div className="ed-wrap">
            <div className="ed-sec-intro ed-reveal">
              <span className="ed-mono">01 / SYSTEM DESIGN</span>
              <h2>Built around the messy parts of hiring.</h2>
            </div>

            <div className="ed-bento">
              <article className="ed-tile ed-tile-wide ed-reveal" style={{ transitionDelay: '60ms' }}>
                <div className="ed-tile-head">
                  <span className="ed-mono">WAITLIST_ENGINE</span>
                  <span className="ed-tag-lime">Auto-backfill</span>
                </div>
                <h3>Cancelled at 14:00. Rebooked by 14:00:01.</h3>
                <p>
                  When HR cancels or moves an interview, Xplore releases the slot inside the same
                  database transaction and immediately assigns the highest-priority candidate whose
                  window fits.
                </p>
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
              </article>

              <article className="ed-tile ed-reveal" style={{ transitionDelay: '160ms' }}>
                <div className="ed-tile-head">
                  <span className="ed-mono">AI_COPILOT</span>
                </div>
                <h3>Plain-English dispatch.</h3>
                <p>
                  Ask <em>&ldquo;Book Alex for screening this week&rdquo;</em> or paste a raw resume.
                  The copilot resolves round, skills, and date windows through the same guarded
                  booking path HR uses.
                </p>
              </article>

              <article className="ed-tile ed-reveal" style={{ transitionDelay: '260ms' }}>
                <div className="ed-tile-head">
                  <span className="ed-mono">OUTBOX_LOG</span>
                </div>
                <h3>Every state change is auditable.</h3>
                <div className="ed-log-box">
                  <div><span className="ed-mono">✓ SLOT_CREATED</span> <em>Alice Chen · 10:00</em></div>
                  <div><span className="ed-mono">✓ INTERVIEW_BOOKED</span> <em>Priya · Technical</em></div>
                  <div><span className="ed-mono">✓ FEEDBACK_FILED</span> <em>4.5/5 · Hire</em></div>
                </div>
              </article>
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
                  style={{ transitionDelay: `${idx * 80}ms` }}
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

        <section id="access" className="ed-demo-sec">
          <div className="ed-wrap ed-demo-inner ed-reveal">
            <div>
              <span className="ed-mono">03 / LIVE ENVIRONMENT</span>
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
          <span className="ed-mono">Built for clarity · Zero calendar chaos</span>
        </div>
      </footer>
    </div>
  )
}
