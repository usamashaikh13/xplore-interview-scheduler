import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'

/** After this many seconds we show Render free-tier wake-up guidance. */
const WAKE_THRESHOLD_SECONDS = 4

type AuthMode = 'login' | 'register'
type ServerState = 'checking' | 'ready' | 'sleeping'

const CORE_ROLES = [
  { initials: 'AD', tone: 'plum', roleTag: 'ADMIN', name: 'Admin User', email: 'admin@xplore.com', meta: 'Both HR & Interviewer' },
  { initials: 'HR', tone: 'mint', roleTag: 'HR', name: 'HR Coordinator', email: 'hr@xplore.com', meta: 'Kanban, matching & ops' },
]

const INTERVIEWER_ROLES = [
  { initials: 'AC', tone: 'blue', name: 'Alice Chen', email: 'alice@xplore.com', meta: 'java · kafka · spring' },
  { initials: 'BP', tone: 'amber', name: 'Bob Patel', email: 'bob@xplore.com', meta: 'react · ts · nodejs' },
  { initials: 'CD', tone: 'coral', name: 'Carol Diaz', email: 'carol@xplore.com', meta: 'python · ml · data' },
  { initials: 'DK', tone: 'mint', name: 'Dana Kapoor', email: 'dana@xplore.com', meta: 'people ops · screening' },
]

export default function LoginPage() {
  const { login, register } = useAuth()
  const navigate = useNavigate()

  const [mode, setMode] = useState<AuthMode>('login')
  const [serverState, setServerState] = useState<ServerState>('checking')

  const [email, setEmail] = useState('hr@xplore.com')
  const [password, setPassword] = useState('Password123!')
  const [showPw, setShowPw] = useState(false)

  // Register fields
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<'HR' | 'INTERVIEWER'>('INTERVIEWER')
  const [skills, setSkills] = useState('java, spring, react')
  const [yearsExperience, setYearsExperience] = useState(4)
  const [department, setDepartment] = useState('Engineering')

  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [copiedPw, setCopiedPw] = useState(false)

  // Proactively wake up the free-tier Render API when the login page opens
  useEffect(() => {
    let active = true
    const wakeTimer = window.setTimeout(() => {
      if (active) setServerState((s) => (s === 'checking' ? 'sleeping' : s))
    }, 3500)

    api
      .pingHealth()
      .then((ok) => {
        if (!active) return
        setServerState(ok ? 'ready' : 'sleeping')
      })
      .catch(() => {
        if (!active) return
        setServerState('sleeping')
      })

    return () => {
      active = false
      window.clearTimeout(wakeTimer)
    }
  }, [])

  useEffect(() => {
    if (!busy) {
      setElapsed(0)
      return
    }
    const startedAt = Date.now()
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => window.clearInterval(id)
  }, [busy])

  const goHomeForUser = (userRole: string) => {
    navigate(userRole === 'INTERVIEWER' ? '/interviewer' : '/hr', { replace: true })
  }

  const signIn = async (withEmail: string, withPassword = password) => {
    setBusy(true)
    setError('')
    try {
      const signedInUser = await login(withEmail.trim(), withPassword)
      setServerState('ready')
      goHomeForUser(signedInUser.role)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed'
      // Friendly hint if Render was still waking up
      if (msg.toLowerCase().includes('failed to fetch') || msg.includes('502') || msg.includes('503')) {
        setError('Server is still waking up on Render free tier. Please wait 15 seconds and click Sign in again.')
        setServerState('sleeping')
      } else {
        setError(msg)
      }
    } finally {
      setBusy(false)
    }
  }

  const createAccount = async () => {
    setBusy(true)
    setError('')
    try {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.')
        setBusy(false)
        return
      }
      const created = await register({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        role,
        department: department.trim() || undefined,
        yearsExperience: role === 'INTERVIEWER' ? Number(yearsExperience) : 0,
        skills:
          role === 'INTERVIEWER'
            ? skills.split(',').map((s) => s.trim()).filter(Boolean)
            : [],
      })
      setServerState('ready')
      goHomeForUser(created.role)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create account')
    } finally {
      setBusy(false)
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (mode === 'login') {
      void signIn(email)
    } else {
      void createAccount()
    }
  }

  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText('Password123!')
      setCopiedPw(true)
      window.setTimeout(() => setCopiedPw(false), 1800)
    } catch {
      /* ignore clipboard blocks */
    }
  }

  return (
    <div className="od-auth-page">
      <header className="od-header is-scrolled">
        <div className="od-container od-header-inner">
          <Link to="/" className="od-logo" aria-label="Xplore home">
            <span className="od-logo-o">x</span>plore<span className="od-logo-dot">.</span>
          </Link>
          <div className="od-header-cta">
            <span className={`od-server-pill is-${serverState}`}>
              <i />
              {serverState === 'ready'
                ? 'API online'
                : serverState === 'checking'
                  ? 'Checking API…'
                  : 'Connecting to API…'}
            </span>
            <Link to="/" className="od-signin-link">
              ← Back home
            </Link>
          </div>
        </div>
      </header>

      <main className="od-auth-main">
        <div className="od-container od-auth-grid">
          {/* Left: Auth Form Card */}
          <section className="od-auth-card">
            <div className="od-auth-tabs" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'od-auth-tab is-active' : 'od-auth-tab'}
                onClick={() => {
                  setMode('login')
                  setError('')
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={mode === 'register' ? 'od-auth-tab is-active' : 'od-auth-tab'}
                onClick={() => {
                  setMode('register')
                  setError('')
                  if (email === 'hr@xplore.com') setEmail('')
                  if (password === 'Password123!') setPassword('')
                }}
              >
                Create account
              </button>
            </div>

            <h1 className="od-auth-title">
              {mode === 'login' ? (
                <>Welcome <span className="od-u-mint">back</span></>
              ) : (
                <>Join your <span className="od-u-coral">hiring team</span></>
              )}
            </h1>
            <p className="od-auth-sub">
              {mode === 'login'
                ? 'Sign in to manage candidates, interview panels, and structured scorecards.'
                : 'Register a new HR Coordinator or Interviewer workspace account.'}
            </p>

            <form onSubmit={onSubmit} className="od-auth-form">
              {mode === 'register' && (
                <>
                  <label>
                    Full name
                    <input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Rivera"
                      required
                    />
                  </label>
                  <div className="od-auth-row-2">
                    <label>
                      Role
                      <select
                        value={role}
                        onChange={(e) => setRole(e.target.value as 'HR' | 'INTERVIEWER')}
                      >
                        <option value="HR">HR Coordinator</option>
                        <option value="INTERVIEWER">Interviewer</option>
                      </select>
                    </label>
                    <label>
                      Department
                      <input
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        placeholder={role === 'HR' ? 'People Ops' : 'Engineering'}
                      />
                    </label>
                  </div>
                </>
              )}

              <label>
                Work email
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="email"
                  placeholder="you@company.com"
                  required
                />
              </label>

              <label>
                Password
                <div className="od-pw-wrap">
                  <input
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    type={showPw ? 'text' : 'password'}
                    placeholder={mode === 'register' ? 'Min. 8 characters' : 'Enter password'}
                    minLength={mode === 'register' ? 8 : undefined}
                    required
                  />
                  <button
                    type="button"
                    className="od-pw-toggle"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                  >
                    {showPw ? 'Hide' : 'Show'}
                  </button>
                </div>
              </label>

              {mode === 'register' && role === 'INTERVIEWER' && (
                <div className="od-auth-row-2">
                  <label>
                    Skills (comma separated)
                    <input
                      value={skills}
                      onChange={(e) => setSkills(e.target.value)}
                      placeholder="java, spring, kafka"
                    />
                  </label>
                  <label>
                    Experience (yrs)
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={yearsExperience}
                      onChange={(e) => setYearsExperience(Number(e.target.value))}
                    />
                  </label>
                </div>
              )}

              <button className="od-btn-primary od-btn-lg od-auth-submit" disabled={busy} type="submit">
                {busy && elapsed >= WAKE_THRESHOLD_SECONDS
                  ? `Waking up server… ${elapsed}s`
                  : busy
                    ? mode === 'login' ? 'Signing in…' : 'Creating account…'
                    : mode === 'login' ? 'Sign in to workspace' : 'Create account'}
              </button>

              {busy && elapsed >= WAKE_THRESHOLD_SECONDS && (
                <p className="wake-note">
                  Connecting to the database ({elapsed}s elapsed). Hang tight…
                </p>
              )}
              {error && <p className="error-banner">{error}</p>}
            </form>
          </section>

          {/* Right: One-Click Demo Accounts Panel */}
          <aside className="od-demo-panel">
            <div className="od-demo-panel-head">
              <div>
                <span className="od-entity-label">INSTANT DEMO ACCESS</span>
                <h2>Try a pre-seeded role</h2>
              </div>
              <button type="button" className="od-copy-pw" onClick={copyPassword}>
                {copiedPw ? 'Copied ✓' : 'pw: Password123!'}
              </button>
            </div>
            <p className="muted small">
              Click any team member below to sign straight in with live data from Supabase Postgres.
            </p>

            <div className="od-demo-grid-2">
              {CORE_ROLES.map((demo) => (
                <button
                  key={demo.email}
                  type="button"
                  className="od-demo-tile"
                  disabled={busy}
                  onClick={() => {
                    setMode('login')
                    setEmail(demo.email)
                    setPassword('Password123!')
                    void signIn(demo.email, 'Password123!')
                  }}
                >
                  <div className="od-demo-tile-top">
                    <span className={`od-avatar od-av-${demo.tone} od-av-sm`}>{demo.initials}</span>
                    <span className="od-role-badge">{demo.roleTag}</span>
                  </div>
                  <strong>{demo.name}</strong>
                  <span>{demo.meta}</span>
                </button>
              ))}
            </div>

            <div className="od-demo-divider">
              <span>INTERVIEWERS</span>
            </div>

            <div className="od-demo-grid-2">
              {INTERVIEWER_ROLES.map((demo) => (
                <button
                  key={demo.email}
                  type="button"
                  className="od-demo-tile od-tile-compact"
                  disabled={busy}
                  onClick={() => {
                    setMode('login')
                    setEmail(demo.email)
                    setPassword('Password123!')
                    void signIn(demo.email, 'Password123!')
                  }}
                >
                  <div className="od-demo-tile-row">
                    <span className={`od-avatar od-av-${demo.tone} od-av-sm`}>{demo.initials}</span>
                    <div className="od-demo-copy">
                      <strong>{demo.name}</strong>
                      <span>{demo.meta}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </aside>
        </div>
      </main>
    </div>
  )
}
