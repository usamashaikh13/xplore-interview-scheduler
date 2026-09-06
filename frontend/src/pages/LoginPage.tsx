import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

const DEMO_USERS = [
  { label: 'HR — hr@xplore.com', email: 'hr@xplore.com' },
  { label: 'Interviewer — alice@xplore.com (java, kafka, spring)', email: 'alice@xplore.com' },
  { label: 'Interviewer — bob@xplore.com (react, typescript)', email: 'bob@xplore.com' },
  { label: 'Interviewer — carol@xplore.com (python, ml)', email: 'carol@xplore.com' },
]

export default function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('hr@xplore.com')
  const [password, setPassword] = useState('Password123!')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const signIn = async (withEmail: string) => {
    setBusy(true)
    setError('')
    try {
      await login(withEmail, password)
      navigate('/')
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
        <h1>Xplore</h1>
        <p className="muted">Event-driven interview scheduling with AI assistance.</p>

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
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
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
