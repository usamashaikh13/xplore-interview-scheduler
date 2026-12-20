import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

const FEATURES = [
  {
    badge: 'Matching Engine',
    title: 'Skill-Graph Panel Matching',
    desc: 'Automatically ranks available interviewers by exact & adjacent skill overlap and seniority fit, keeping People Ops and Technical panels cleanly separated.',
  },
  {
    badge: 'AI Copilot',
    title: 'Natural-Language Scheduling',
    desc: 'Type "Book Priya for screening this week" or paste a resume. Xplore resolves the candidate, round, skills, and date window in one step.',
  },
  {
    badge: 'Reliability',
    title: 'Zero Double-Bookings',
    desc: 'One interview, one slot—enforced with transactional locking and idempotency keys. Rescheduling releases the old slot in the same transaction.',
  },
  {
    badge: 'Automation',
    title: 'Smart Waitlist Auto-Booking',
    desc: 'When an interview is cancelled, the freed slot is immediately offered and booked for the highest-priority matching candidate on the waitlist.',
  },
  {
    badge: 'Scorecards',
    title: 'Structured Hiring Consensus',
    desc: 'Interviewers file per-skill ratings and recommendations in their portal, unlocking AI committee summaries and hire-eligibility gates.',
  },
  {
    badge: 'Observability',
    title: 'Analytics & Event Outbox',
    desc: 'Track hiring funnel stages, interviewer utilization, skill coverage gaps, and every transactional audit & outbox event in real time.',
  },
]

const STEPS = [
  {
    num: '01',
    title: 'Publish interviewer slots',
    desc: 'Interviewers open single slots or an entire week of weekday mornings in one click.',
  },
  {
    num: '02',
    title: 'Match & book with AI',
    desc: 'HR searches by round and skill overlap, reviews AI fit rationale, and downloads .ics invites.',
  },
  {
    num: '03',
    title: 'Collect scorecards & hire',
    desc: 'Completed rounds unlock committee summaries, consensus recommendations, and funnel tracking.',
  },
]

export default function LandingPage() {
  const { user } = useAuth()
  const dashboardPath = user?.role === 'INTERVIEWER' ? '/interviewer' : '/hr'

  return (
    <div className="lp">
      <header className="lp-nav">
        <div className="lp-container lp-nav-inner">
          <Link to="/" className="lp-brand">
            <span className="lp-logo" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <rect width="24" height="24" rx="7" fill="url(#xploreGrad)" />
                <path
                  d="M7.5 7.5L16.5 16.5M16.5 7.5L7.5 16.5"
                  stroke="white"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <defs>
                  <linearGradient id="xploreGrad" x1="0" y1="0" x2="24" y2="24">
                    <stop stopColor="#4f7cff" />
                    <stop offset="1" stopColor="#7a5cff" />
                  </linearGradient>
                </defs>
              </svg>
            </span>
            <span className="lp-brand-name">Xplore</span>
          </Link>

          <nav className="lp-links">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#demo">Demo</a>
          </nav>

          <div className="lp-nav-actions">
            {user ? (
              <Link to={dashboardPath} className="btn-primary lp-btn-link">
                Open {user.role === 'INTERVIEWER' ? 'Interviewer' : 'HR'} Console →
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn-secondary lp-btn-link">
                  Sign in
                </Link>
                <Link to="/login" className="btn-primary lp-btn-link">
                  Launch demo →
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-container lp-hero-grid">
            <div className="lp-hero-copy">
              <span className="lp-eyebrow">
                <span className="lp-dot" /> Event-driven interview scheduling · AI-assisted
              </span>
              <h1>
                Coordinate every interview round <span className="lp-grad-text">without the calendar chaos.</span>
              </h1>
              <p className="lp-lead">
                Xplore pairs skill-graph interviewer matching, natural-language AI scheduling,
                automatic waitlist backfilling, and structured scorecards in one fast workspace.
              </p>
              <div className="lp-hero-cta">
                <Link to={user ? dashboardPath : '/login'} className="btn-primary lp-btn-lg lp-btn-link">
                  {user ? 'Go to Dashboard →' : 'Try Live Demo →'}
                </Link>
                <a href="#features" className="btn-secondary lp-btn-lg lp-btn-link">
                  Explore capabilities
                </a>
              </div>
              <div className="lp-trust">
                <span>✓ 5 interview rounds</span>
                <span>✓ .ics calendar invites</span>
                <span>✓ Role-based HR &amp; Interviewer portals</span>
              </div>
            </div>

            <div className="lp-preview" aria-label="Live scheduling preview">
              <div className="lp-preview-top">
                <span className="pill pill-ai">AI Match · 96% fit</span>
                <span className="pill status-SCHEDULED">1 slot · No conflicts</span>
              </div>
              <div className="lp-preview-card">
                <div className="lp-preview-row">
                  <div>
                    <strong>Priya Sharma</strong>
                    <p className="small muted">Senior Backend Engineer · 6y exp</p>
                  </div>
                  <span className="pill stage-TECHNICAL">Technical</span>
                </div>
                <div className="lp-preview-skills">
                  <span className="tag tag-match">java</span>
                  <span className="tag tag-match">spring boot</span>
                  <span className="tag tag-match">kafka</span>
                  <span className="tag">microservices</span>
                </div>
                <div className="lp-preview-divider" />
                <div className="lp-preview-row">
                  <div>
                    <strong>Alice Chen</strong>
                    <p className="small muted">Staff Engineer · 8y exp · Tomorrow, 10:00–11:00</p>
                  </div>
                  <span className="pill pill-score">score 38.5</span>
                </div>
              </div>
              <div className="lp-preview-footer">
                <span className="small muted">Outbox: SLOT_BOOKED · Audit logged</span>
                <span className="pill pill-ok">Ready</span>
              </div>
            </div>
          </div>
        </section>

        <section className="lp-stats">
          <div className="lp-container lp-stats-grid">
            <div className="lp-stat">
              <strong>5 Rounds</strong>
              <span>Screening, Technical, System Design, HM &amp; HR</span>
            </div>
            <div className="lp-stat">
              <strong>100% Guarded</strong>
              <span>Idempotent booking &amp; atomic slot rescheduling</span>
            </div>
            <div className="lp-stat">
              <strong>Real-Time</strong>
              <span>Funnel metrics, interviewer load &amp; skill gaps</span>
            </div>
          </div>
        </section>

        <section id="features" className="lp-section">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="pill pill-ai">Capabilities</span>
              <h2>Built for fast-moving hiring teams</h2>
              <p className="muted">
                Everything HR coordinators and engineering interviewers need from first screen to offer.
              </p>
            </div>
            <div className="lp-features-grid">
              {FEATURES.map((f) => (
                <article key={f.title} className="card lp-feature-card">
                  <span className="pill">{f.badge}</span>
                  <h3>{f.title}</h3>
                  <p className="muted">{f.desc}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="lp-section lp-section-alt">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="pill">Workflow</span>
              <h2>From open slot to signed offer in three steps</h2>
            </div>
            <div className="lp-steps-grid">
              {STEPS.map((s) => (
                <article key={s.num} className="card lp-step-card">
                  <span className="lp-step-num">{s.num}</span>
                  <h3>{s.title}</h3>
                  <p className="muted">{s.desc}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="demo" className="lp-section">
          <div className="lp-container">
            <div className="lp-cta-box">
              <div>
                <h2>Ready to explore Xplore?</h2>
                <p className="muted">
                  Sign in with one click using the pre-seeded HR coordinator (<code>hr@xplore.com</code>) or
                  interviewer accounts (<code>alice@xplore.com</code>, <code>dana@xplore.com</code>).
                </p>
              </div>
              <Link to={user ? dashboardPath : '/login'} className="btn-primary lp-btn-lg lp-btn-link">
                {user ? 'Open Console →' : 'Sign in to Demo →'}
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <span>Xplore · Event-Driven Interview Scheduling</span>
          <span className="muted small">Spring Boot · Supabase Postgres · React</span>
        </div>
      </footer>
    </div>
  )
}
