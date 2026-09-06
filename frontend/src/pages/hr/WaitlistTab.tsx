import { useState } from 'react'
import { api } from '../../api/client'
import { useToast } from '../../components/Toast'
import type { Candidate, WaitlistEntry } from '../../types'
import { ROUNDS, fmtDateTime, prettify, toLocalInputValue } from '../../utils/format'

interface Props {
  candidates: Candidate[]
  waitlist: WaitlistEntry[]
  onChanged: () => void
}

export function WaitlistTab({ candidates, waitlist, onChanged }: Props) {
  const toast = useToast()
  const [candidateId, setCandidateId] = useState('')
  const [round, setRound] = useState<string>('TECHNICAL')
  const [start, setStart] = useState(() => toLocalInputValue(new Date()))
  const [end, setEnd] = useState(() => toLocalInputValue(new Date(Date.now() + 14 * 864e5)))
  const [priority, setPriority] = useState(50)
  const [busy, setBusy] = useState(false)

  const add = async () => {
    setBusy(true)
    try {
      const entry = await api.addWaitlist({
        candidateId,
        desiredRound: round,
        windowStart: new Date(start).toISOString(),
        windowEnd: new Date(end).toISOString(),
        priority,
      })
      toast.success(`${entry.candidateName} is on the waitlist`, 'They will be booked automatically when a compatible slot frees up.')
      setCandidateId('')
      onChanged()
    } catch (err) {
      toast.error('Could not add to waitlist', (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (entry: WaitlistEntry) => {
    try {
      await api.removeWaitlist(entry.id)
      toast.success(`Removed ${entry.candidateName} from the waitlist`)
      onChanged()
    } catch (err) {
      toast.error('Could not remove', (err as Error).message)
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <h3>Waitlist</h3>
        <p className="muted">
          When an interview is cancelled or rescheduled, the released slot is offered to the
          highest-priority compatible candidate here and booked without anyone lifting a finger.
        </p>
        <div className="grid-4">
          <label>
            Candidate
            <select value={candidateId} onChange={(e) => setCandidateId(e.target.value)}>
              <option value="">Select a candidate…</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} — {c.skills.join(', ')}
                </option>
              ))}
            </select>
          </label>
          <label>
            Desired round
            <select value={round} onChange={(e) => setRound(e.target.value)}>
              {ROUNDS.map((r) => (
                <option key={r} value={r}>
                  {prettify(r)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Window start
            <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            Window end
            <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <label>
            Priority (higher wins)
            <input
              type="number"
              min={0}
              max={100}
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
            />
          </label>
        </div>
        <button className="btn-primary" onClick={add} disabled={!candidateId || busy}>
          {busy ? 'Adding…' : 'Add to waitlist'}
        </button>
      </section>

      <section className="card">
        <h3>Waiting ({waitlist.length})</h3>
        {waitlist.length === 0 && <p className="empty">Nobody is waiting right now.</p>}
        <div className="match-list">
          {waitlist.map((entry) => (
            <article key={entry.id} className="match-row">
              <div className="match-main">
                <div className="match-head">
                  <strong>{entry.candidateName}</strong>
                  <span className="pill">{prettify(entry.desiredRound)}</span>
                  <span className="pill pill-score">priority {entry.priority}</span>
                </div>
                <div className="match-when">
                  {fmtDateTime(entry.windowStart)} → {fmtDateTime(entry.windowEnd)}
                </div>
              </div>
              <div className="match-actions">
                <button className="btn-secondary" onClick={() => remove(entry)}>
                  Remove
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}
