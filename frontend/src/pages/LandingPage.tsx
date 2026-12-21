import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

type RoundKey = 'screening' | 'technical' | 'system'
type PillarKey = 'matching' | 'waitlist' | 'copilot' | 'scorecards'

const HERO_PHRASES = [
  'zero calendar chaos.',
  'one-click backfills.',
  'skill-graph precision.',
]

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
  const [simState, setSimState] = useState<'idle' | 'locking' | 'booked'>('idle')
  const [activePillar, setActivePillar] = useState<PillarKey>('matching')
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const [phraseIdx, setPhraseIdx] = useState<number>(0)

  const boardRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const demo = ROUND_DEMOS[activeRound]
  const pillar = PILLARS.find((p) => p.key === activePillar) ?? PILLARS[0]
  const dashboardPath = user?.role === 'INTERVIEWER' ? '/interviewer' : '/hr'

  useEffect(() => {
    setSelectedSlotIdx(0)
    setSimState('idle')
  }, [activeRound])

  // Kinetic headline phrase cycler
  useEffect(() => {
    const id = window.setInterval(() => {
      setPhraseIdx((i) => (i + 1) % HERO_PHRASES.length)
    }, 3000)
    return () => window.clearInterval(id)
  }, [])

  // Scroll progress & parallax CSS variable
  useEffect(() => {
    let rafId = 0
    const onScroll = () => {
      if (rafId) return
      rafId = window.requestAnimationFrame(() => {
        const y = window.scrollY
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
        document.documentElement.style.setProperty('--scroll-y', String(y))
        document.documentElement.style.setProperty('--scroll-pct', `${Math.min(100, (y / max) * 100).toFixed(2)}%`)
        rafId = 0
      })
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  // Interactive 60fps Skill-Constellation Canvas in Hero
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = (canvas.width = canvas.offsetWidth)
    let height = (canvas.height = canvas.offsetHeight)
    const mouse = { x: -9999, y: -9999 }

    const count = width < 768 ? 26 : 52
    const nodes = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.45,
      vy: (Math.random() - 0.5) * 0.45,
      r: 1.4 + Math.random() * 1.8,
    }))

    const onResize = () => {
      if (!canvas) return
      width = canvas.width = canvas.offsetWidth
      height = canvas.height = canvas.offsetHeight
    }
    const onMove = (e: globalThis.MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      mouse.x = e.clientX - rect.left
      mouse.y = e.clientY - rect.top
    }
    const onLeave = () => {
      mouse.x = -9999
      mouse.y = -9999
    }

    window.addEventListener('resize', onResize)
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mouseleave', onLeave)

    let animId = 0
    const draw = () => {
      ctx.clearRect(0, 0, width, height)
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]
        if (!reduced) {
          n.x += n.vx
          n.y += n.vy
          if (n.x < 0 || n.x > width) n.vx *= -1
          if (n.y < 0 || n.y > height) n.vy *= -1

          const dxm = n.x - mouse.x
          const dym = n.y - mouse.y
          const distM = Math.hypot(dxm, dym)
          if (distM < 130 && distM > 0) {
            n.x += (dxm / distM) * 0.9
            n.y += (dym / distM) * 0.9
          }
        }

        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(52, 211, 153, 0.55)'
        ctx.fill()

        for (let j = i + 1; j < nodes.length; j++) {
          const m = nodes[j]
          const dist = Math.hypot(n.x - m.x, n.y - m.y)
          if (dist < 135) {
            ctx.beginPath()
            ctx.moveTo(n.x, n.y)
            ctx.lineTo(m.x, m.y)
            ctx.strokeStyle = `rgba(52, 211, 153, ${(1 - dist / 135) * 0.18})`
            ctx.lineWidth = 1
            ctx.stroke()
          }
        }

        const distCursor = Math.hypot(n.x - mouse.x, n.y - mouse.y)
        if (distCursor < 170) {
          ctx.beginPath()
          ctx.moveTo(n.x, n.y)
          ctx.lineTo(mouse.x, mouse.y)
          ctx.strokeStyle = `rgba(212, 255, 82, ${(1 - distCursor / 170) * 0.35})`
          ctx.lineWidth = 1
          ctx.stroke()
        }
      }
      if (!reduced) {
        animId = window.requestAnimationFrame(draw)
      }
    }

    draw()
    return () => {
      window.cancelAnimationFrame(animId)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  // IntersectionObserver scroll-reveal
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

  const handleBoardMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = boardRef.current
    if (!el || window.innerWidth < 900) return
    const rect = el.getBoundingClientRect()
    const px = (e.clientX - rect.left) / rect.width
    const py = (e.clientY - rect.top) / rect.height
    const rx = ((0.5 - py) * 14).toFixed(2)
    const ry = ((px - 0.5) * 16).toFixed(2)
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

  const simulateBooking = () => {
    if (simState === 'locking') return
    setSimState('locking')
    window.setTimeout(() => {
      setSimState('booked')
    }, 650)
  }

  return (
    <div className="aw">
      <div className="aw-progress" aria-hidden="true" />

      <header className="aw-nav">
        <div className="ed-wrap ed-nav-inner">
          <Link to="/" className="aw-brand">
            <span className="aw-brand-mark" aria-hidden="true">X</span>
            <span className="aw-brand-word">xplore</span>
            <span className="aw-brand-tag">scheduling</span>
          </Link>

          <nav className="aw-links">
            <a href="#platform">Platform</a>
            <a href="#workflow">Workflow</a>
            <a href="#faq">FAQ</a>
            <a href="#access">Demo</a>
          </nav>

          <div className="ed-nav-cta">
            {user ? (
              <Link to={dashboardPath} className="ed-pill-btn aw-pill-glow">
                Open console
                <svg className="ed-arr" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M3.5 8h9m0 0L9 4.5M12.5 8L9 11.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            ) : (
              <>
                <Link to="/login" className="aw-text-link">
                  Sign in
                </Link>
                <Link to="/login" className="ed-pill-btn aw-pill-glow">
                  Enter workspace
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="aw-hero">
          <canvas ref={canvasRef} className="aw-canvas" aria-hidden="true" />
          <div className="aw-hero-glow aw-glow-1" aria-hidden="true" />
          <div className="aw-hero-glow aw-glow-2" aria-hidden="true" />

          <div className="ed-wrap aw-hero-grid">
            <div className="aw-hero-copy">
              <div className="aw-eyebrow ed-in" style={{ animationDelay: '0ms' }}>
                <span className="aw-pulse" />
                <span>EVENT-DRIVEN INTERVIEW ORCHESTRATION</span>
              </div>

              <h1 className="ed-in" style={{ animationDelay: '80ms' }}>
                Hire faster with
                <br />
                <span key={phraseIdx} className="aw-kinetic-phrase">
                  {HERO_PHRASES[phraseIdx]}
                </span>
              </h1>

              <p className="aw-lead ed-in" style={{ animationDelay: '160ms' }}>
                Route every interview round by skill graph, lock slots atomically with
                idempotency keys, and backfill cancellations from your waitlist in milliseconds.
              </p>

              <div className="ed-actions ed-in" style={{ animationDelay: '240ms' }}>
                <Link to={user ? dashboardPath : '/login'} className="ed-pill-btn aw-pill-glow ed-pill-lg">
                  {user ? 'Go to dashboard' : 'Launch live workspace'}
                  <svg className="ed-arr" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 8h9m0 0L9 4.5M12.5 8L9 11.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </Link>
                <a href="#platform" className="ed-pill-btn aw-pill-glass ed-pill-lg">
                  Explore architecture
                </a>
              </div>

              <div className="aw-metrics-inline ed-in" style={{ animationDelay: '320ms' }}>
                <div>
                  <strong>5</strong>
                  <span>Interview rounds</span>
                </div>
                <div>
                  <strong>0</strong>
                  <span>Double-bookings</span>
                </div>
                <div>
                  <strong>100%</strong>
                  <span>Outbox audited</span>
                </div>
              </div>
            </div>

            <div
              ref={boardRef}
              onMouseMove={handleBoardMove}
              onMouseLeave={handleBoardLeave}
              className="aw-deck ed-in"
              style={{ animationDelay: '180ms' }}
              aria-label="Interactive 3D scheduling deck"
            >
              <div className="aw-deck-head">
                <span className="ed-mono aw-deck-live">
                  <span className="aw-pulse" />
                  LIVE_DISPATCH · 3D
                </span>
                <div className="aw-rtabs" role="tablist" aria-label="Preview interview round">
                  {(['screening', 'technical', 'system'] as RoundKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={activeRound === key}
                      className={activeRound === key ? 'aw-rtab is-active' : 'aw-rtab'}
                      onClick={() => setActiveRound(key)}
                    >
                      {ROUND_DEMOS[key].label}
                    </button>
                  ))}
                </div>
              </div>

              <div key={activeRound} className="aw-deck-body ed-swap">
                <div className="aw-pair">
                  <div>
                    <span className="aw-lbl">CANDIDATE</span>
                    <strong>{demo.candidate}</strong>
                    <p>{demo.role}</p>
                  </div>
                  <div className="aw-pair-arrow" aria-hidden="true">⟶</div>
                  <div>
                    <span className="aw-lbl">{demo.panel.toUpperCase()}</span>
                    <strong>{demo.interviewer}</strong>
                    <p>{demo.exp}</p>
                  </div>
                </div>

                <div>
                  <span className="aw-lbl">SELECT AN AVAILABLE WINDOW</span>
                  <div className="aw-slots">
                    {demo.slots.map((slotLabel, idx) => (
                      <button
                        key={slotLabel}
                        type="button"
                        className={selectedSlotIdx === idx ? 'aw-slot is-picked' : 'aw-slot'}
                        onClick={() => {
                          setSelectedSlotIdx(idx)
                          setSimState('idle')
                        }}
                      >
                        <span className="ed-mono">{slotLabel}</span>
                        <small>{selectedSlotIdx === idx ? 'Selected' : 'Open'}</small>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="aw-skills">
                  {demo.skills.map((s) => (
                    <span key={s} className="aw-skill">{s}</span>
                  ))}
                </div>

                <div className="aw-sim-row">
                  <p className="aw-fit">{demo.fitNote}</p>
                  <button
                    type="button"
                    className={`aw-sim-btn ${simState}`}
                    onClick={simulateBooking}
                  >
                    {simState === 'idle'
                      ? 'Simulate lock →'
                      : simState === 'locking'
                        ? 'Locking…'
                        : '✓ Locked & .ics ready'}
                  </button>
                </div>
              </div>

              <div className="aw-deck-foot">
                <span className="ed-mono">
                  {simState === 'booked'
                    ? `CONFIRMED · ${demo.interviewer} @ ${demo.slots[selectedSlotIdx]}`
                    : `${demo.event} · ${demo.slots[selectedSlotIdx]}`}
                </span>
                <span className="ed-mono aw-ok-text">0 CONFLICTS</span>
              </div>
            </div>
          </div>
        </section>

        <div className="aw-marquee" aria-hidden="true">
          <div className="aw-marquee-track">
            <span>SKILL-GRAPH ROUTING</span>
            <span>◆</span>
            <span>ZERO DOUBLE-BOOKINGS</span>
            <span>◆</span>
            <span>ATOMIC WAITLIST BACKFILL</span>
            <span>◆</span>
            <span>RFC-5545 .ICS INVITES</span>
            <span>◆</span>
            <span>STRUCTURED SCORECARDS</span>
            <span>◆</span>
            <span>AI COPILOT DISPATCH</span>
            <span>◆</span>
            <span>SKILL-GRAPH ROUTING</span>
            <span>◆</span>
            <span>ZERO DOUBLE-BOOKINGS</span>
            <span>◆</span>
            <span>ATOMIC WAITLIST BACKFILL</span>
            <span>◆</span>
            <span>RFC-5545 .ICS INVITES</span>
            <span>◆</span>
            <span>STRUCTURED SCORECARDS</span>
            <span>◆</span>
            <span>AI COPILOT DISPATCH</span>
            <span>◆</span>
          </div>
        </div>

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
            <Link to={user ? dashboardPath : '/login'} className="ed-pill-btn aw-pill-glow ed-pill-xl">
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
