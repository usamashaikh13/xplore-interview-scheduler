import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import LandingPage from './pages/LandingPage'
import LoginPage from './pages/LoginPage'
import HrDashboard from './pages/HrDashboard'
import InterviewerDashboard from './pages/InterviewerDashboard'

function Protected({ children, roles }: { children: React.ReactNode; roles?: string[] }) {
  const { user, loading } = useAuth()
  if (loading) return <div className="login-wrap">Loading…</div>
  if (!user) return <Navigate to="/login" replace />
  if (roles && !roles.includes(user.role)) {
    return <Navigate to={user.role === 'HR' || user.role === 'ADMIN' ? '/hr' : '/interviewer'} replace />
  }
  return <>{children}</>
}

export default function App() {
  const { user, loading } = useAuth()

  if (loading) return <div className="login-wrap">Loading…</div>

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route
        path="/login"
        element={
          user ? (
            <Navigate to={user.role === 'INTERVIEWER' ? '/interviewer' : '/hr'} replace />
          ) : (
            <LoginPage />
          )
        }
      />
      <Route
        path="/hr"
        element={
          <Protected roles={['HR', 'ADMIN']}>
            <HrDashboard />
          </Protected>
        }
      />
      <Route
        path="/interviewer"
        element={
          <Protected roles={['INTERVIEWER', 'ADMIN']}>
            <InterviewerDashboard />
          </Protected>
        }
      />
      <Route
        path="*"
        element={
          <Navigate
            to={
              !user
                ? '/login'
                : user.role === 'INTERVIEWER'
                  ? '/interviewer'
                  : '/hr'
            }
            replace
          />
        }
      />
    </Routes>
  )
}
