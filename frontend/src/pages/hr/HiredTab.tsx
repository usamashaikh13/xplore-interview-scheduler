import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import { useToast } from '../../components/Toast'
import type { Candidate } from '../../types'
import { fmtDateTime } from '../../utils/format'

/** A dedicated, read-focused view of everyone who made it all the way through. */
export function HiredTab() {
  const toast = useToast()
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const all = await api.listCandidates(true)
      setCandidates(all.filter((c) => c.status === 'HIRED'))
    } catch (err) {
      toast.error('Could not load hired candidates', (err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  const hired = useMemo(() => candidates ?? [], [candidates])

  return (
    <div className="stack">
      <section className="card">
        <div className="row space-between">
          <div>
            <h3>Hired ({hired.length})</h3>
            <p className="muted">
              Everyone who cleared the minimum-rounds bar and was marked hired from the Candidates
              pipeline.
            </p>
          </div>
          <button className="btn-secondary" onClick={load} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {loading && <p className="empty">Loading…</p>}
        {!loading && hired.length === 0 && (
          <p className="empty">
            Nobody's been marked hired yet. Go to Candidates → find someone with enough completed
            rounds → Mark as hired.
          </p>
        )}

        <div className="candidate-list">
          {hired.map((candidate) => (
            <article key={candidate.id} className="candidate-row">
              <div className="candidate-main">
                <div className="match-head">
                  <strong>{candidate.fullName}</strong>
                  <span className="pill pill-ok">Hired</span>
                  <span className="pill">{candidate.yearsExperience}y</span>
                  {candidate.targetRole && <span className="pill">{candidate.targetRole}</span>}
                </div>
                <div className="muted small">{candidate.email}</div>
                <div className="match-skills">
                  {candidate.skills.map((s) => (
                    <span key={s} className="tag">
                      {s}
                    </span>
                  ))}
                </div>
                <div className="small muted rounds-note">
                  {candidate.completedRounds} interview round(s) completed · in the system since{' '}
                  {fmtDateTime(candidate.createdAt)}
                </div>
                {candidate.notes && <div className="small muted">{candidate.notes}</div>}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}
