import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

/** After this many seconds we assume it's a Render free-tier cold start, not just a slow network. */
const WAKE_THRESHOLD_SECONDS = 4

const DEMO_USERS = [
  { label: 'HR — hr@xplore.com', email: 'hr@xplore.com' },
  { label: 'Interviewer — alice@xplore.com (java, kafka, spring)', email: 'alice@xplore.com' },
  { label: 'Interviewer — bob@xplore.com (react, typescript)', email: 'bob@xplore.com' },
  { label: 'Interviewer — carol@xplore.com (python, ml)', email: 'carol@xplore.com' },
  { label: 'Interviewer — dana@xplore.com (HR / People Ops)', email: 'dana@xplore.com' },
]

export default function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('hr@xplore.com')
  const [password, setPassword] = useState('Password123!')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  // The API is on Render's free tier and sleeps when idle — the first request
  // after a while can take up to ~50s to spin the container back up. Rather
  // than let that look broken, count up so it's obvious something is happening.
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

  const signIn = async (withEmail: string) => {
    setBusy(true)
    setError('')
    try {
      await login(withEmail, password)
      navigate('/hr')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setBusy(false)
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    signIn(email)
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-brand-row">
          <Link to="/" className="ed-brand">
            <span className="ed-brand-mark" aria-hidden="true">X</span>
            <span className="ed-brand-word">xplore</span>
          </Link>
          <Link to="/" className="ed-text-link small">
            ← Home
          </Link>
        </div>
        <h1>Welcome back</h1>
        <p className="muted">Sign in to coordinate interviews, panels, and scorecards.</p>

        <form onSubmit={onSubmit}>
          <label>
            Email
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
          </label>
          <label>
            Password
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              required
            />
          </label>
          <button className="btn-primary" disabled={busy} type="submit">
            {busy && elapsed >= WAKE_THRESHOLD_SECONDS ? `Waking up the server… ${elapsed}s` : busy ? 'Signing in…' : 'Sign in'}
          </button>
          {busy && elapsed >= WAKE_THRESHOLD_SECONDS && (
            <p className="wake-note">
              The free-tier API sleeps when idle — it's spinning back up now. This usually takes
              under a minute ({elapsed}s so far). Hang tight…
            </p>
          )}
          {error && <p className="error-banner">{error}</p>}
        </form>

        <p className="small muted">
          Demo accounts, password <code>Password123!</code>
        </p>
        <div className="demo-users">
          {DEMO_USERS.map((demo) => (
            <button
              key={demo.email}
              type="button"
              disabled={busy}
              onClick={() => {
                setEmail(demo.email)
                signIn(demo.email)
              }}
            >
              {demo.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
