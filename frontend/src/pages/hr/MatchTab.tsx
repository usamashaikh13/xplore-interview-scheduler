import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { useToast } from '../../components/Toast'
import type { Candidate, MatchExplanation, MatchedSlot } from '../../types'
import { ROUNDS, fmtTimeRange, prettify, toLocalInputValue } from '../../utils/format'

interface Props {
  candidates: Candidate[]
  onBooked: () => void
  onJumpWaitlist?: () => void
}

export function MatchTab({ candidates, onBooked, onJumpWaitlist }: Props) {
  const toast = useToast()
  const [candidateId, setCandidateId] = useState('')
  const [from, setFrom] = useState(() => toLocalInputValue(new Date()))
  const [to, setTo] = useState(() => toLocalInputValue(new Date(Date.now() + 14 * 864e5)))
  const [round, setRound] = useState<string>('TECHNICAL')
  const [minOverlap, setMinOverlap] = useState(1)
  const [requireExperience, setRequireExperience] = useState(true)

  const [matches, setMatches] = useState<MatchedSlot[]>([])
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)

  const [pending, setPending] = useState<MatchedSlot | null>(null)
  const [booking, setBooking] = useState(false)
  const [explanations, setExplanations] = useState<Record<string, MatchExplanation>>({})
  const [explaining, setExplaining] = useState<string | null>(null)

  const candidate = candidates.find((c) => c.id === candidateId)

  const runMatch = useCallback(
    async (announce: boolean) => {
      if (!candidateId) return
      setLoading(true)
      try {
        const result = await api.matchSlots({
          candidateId,
          from: new Date(from).toISOString(),
          to: new Date(to).toISOString(),
          minSkillOverlap: minOverlap,
          requireExperienceMatch: requireExperience,
          round,
        })
        setMatches(result)
        setSearched(true)
        if (announce) {
          if (result.length === 0) {
            toast.info(
              'No matching slots',
              round === 'HR_ROUND' || round === 'SCREENING'
                ? 'No People Ops interviewer has an open slot in this window. Sign in as dana@xplore.com and publish availability.'
                : 'Widen the date range or lower the skill overlap.',
            )
          } else {
            toast.success(`${result.length} matching slot${result.length === 1 ? '' : 's'}`)
          }
        }
      } catch (err) {
        toast.error('Match failed', (err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [candidateId, from, to, minOverlap, requireExperience, round, toast],
  )

  // Clear stale results when the candidate or round changes.
  useEffect(() => {
    setMatches([])
    setSearched(false)
    setExplanations({})
  }, [candidateId, round])

  const explain = async (match: MatchedSlot) => {
    setExplaining(match.slot.id)
    try {
      const explanation = await api.explainMatch(candidateId, match.slot.id)
      setExplanations((prev) => ({ ...prev, [match.slot.id]: explanation }))
    } catch (err) {
      toast.error('Could not explain this match', (err as Error).message)
    } finally {
      setExplaining(null)
    }
  }

  const confirmBooking = async () => {
    if (!pending || !candidate) return
    setBooking(true)
    try {
      const interview = await api.scheduleInterview({
        candidateId,
        slotId: pending.slot.id,
        round,
        notes: `Scheduled via Xplore HR console (${prettify(round)})`,
      })
      toast.success(
        `Booked ${interview.candidateName} with ${interview.interviewerName}`,
        `${fmtTimeRange(interview.startTime, interview.endTime)} · ${prettify(interview.round)}`,
      )
      setPending(null)
      // Re-run the match so the list reflects the slot that just went away.
      await runMatch(false)
      onBooked()
    } catch (err) {
      toast.error('Booking rejected', (err as Error).message)
    } finally {
      setBooking(false)
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <h3>Find interviewer availability</h3>
        <p className="muted">
          Slots are ranked for the selected round. HR and screening only show People Ops
          interviewers; technical rounds hide them. One interview books exactly one slot.
        </p>
        <div className="grid-4">
          <label>
            Candidate
            <select value={candidateId} onChange={(e) => setCandidateId(e.target.value)}>
              <option value="">Select a candidate…</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} ({c.yearsExperience}y · {c.skills.slice(0, 3).join(', ')}{c.skills.length > 3 ? '…' : ''})
                </option>
              ))}
            </select>
          </label>
          <label>
            Round
            <select value={round} onChange={(e) => setRound(e.target.value)}>
              {ROUNDS.map((r) => (
                <option key={r} value={r}>
                  {prettify(r)}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            To
            <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label>
            Min skill overlap
            <input
              type="number"
              min={0}
              max={10}
              value={minOverlap}
              onChange={(e) => setMinOverlap(Number(e.target.value))}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={requireExperience}
              onChange={(e) => setRequireExperience(e.target.checked)}
            />
            Interviewer must be at least as senior
          </label>
        </div>
        <button className="btn-primary" onClick={() => runMatch(true)} disabled={!candidateId || loading}>
          {loading ? 'Matching…' : 'Find matching slots'}
        </button>
      </section>

      {searched && (
        <section className="card">
          <h3>
            {matches.length} match{matches.length === 1 ? '' : 'es'}
            {candidate && <span className="muted"> for {candidate.fullName}</span>}
          </h3>
          {matches.length === 0 && (
            <div className="stack-tight">
              <p className="empty">
                Nothing available in this window. Try a wider date range, lower the skill overlap, or
                add the candidate to the waitlist so they get booked automatically when a slot frees up.
              </p>
              {onJumpWaitlist && (
                <div>
                  <button className="btn-secondary" onClick={onJumpWaitlist}>
                    Go to waitlist
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="match-list">
            {matches.map((match) => {
              const explanation = explanations[match.slot.id]
              return (
                <article key={match.slot.id} className="match-row">
                  <div className="match-main">
                    <div className="match-head">
                      <strong>{match.slot.interviewerName}</strong>
                      <span className="pill pill-score">score {match.matchScore}</span>
                      <span className="pill">{match.slot.interviewerExperience}y</span>
                      {match.experienceMatch && <span className="pill pill-ok">seniority ok</span>}
                    </div>
                    <div className="match-when">{fmtTimeRange(match.slot.startTime, match.slot.endTime)}</div>
                    <div className="match-skills">
                      {match.overlappingSkills.map((s) => (
                        <span key={s} className="tag tag-match">
                          {s}
                        </span>
                      ))}
                      <span className="muted small">
                        semantic coverage {(match.semanticCoverage * 100).toFixed(0)}%
                      </span>
                    </div>
                    {explanation && (
                      <div className={`ai-note verdict-${explanation.verdict}`}>
                        <strong>
                          AI · {prettify(explanation.verdict)} ({(explanation.confidence * 100).toFixed(0)}%
                          confidence)
                        </strong>
                        <p>{explanation.rationale}</p>
                        {explanation.uncoveredSkills.length > 0 && (
                          <p className="small muted">
                            Not covered: {explanation.uncoveredSkills.join(', ')}
                          </p>
                        )}
                        <span className="small muted">via {explanation.provider}</span>
                      </div>
                    )}
                  </div>
                  <div className="match-actions">
                    <button className="btn-primary" onClick={() => setPending(match)}>
                      Book this slot
                    </button>
                    <button
                      className="btn-secondary"
                      onClick={() => explain(match)}
                      disabled={explaining === match.slot.id}
                    >
                      {explaining === match.slot.id ? 'Asking AI…' : 'Why this match?'}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={pending !== null}
        title="Confirm this booking"
        confirmLabel="Book interview"
        busy={booking}
        onCancel={() => setPending(null)}
        onConfirm={confirmBooking}
      >
        {pending && candidate && (
          <ul className="confirm-list">
            <li>
              <span>Candidate</span>
              <strong>
                {candidate.fullName} · {candidate.yearsExperience}y
              </strong>
            </li>
            <li>
              <span>Interviewer</span>
              <strong>{pending.slot.interviewerName}</strong>
            </li>
            <li>
              <span>When</span>
              <strong>{fmtTimeRange(pending.slot.startTime, pending.slot.endTime)}</strong>
            </li>
            <li>
              <span>Round</span>
              <strong>{prettify(round)}</strong>
            </li>
            <li>
              <span>Shared skills</span>
              <strong>{pending.overlappingSkills.join(', ') || '—'}</strong>
            </li>
          </ul>
        )}
        <p className="small muted">
          This reserves exactly one slot. The slot is locked to this interview and cannot be
          double-booked.
        </p>
      </ConfirmDialog>
    </div>
  )
}
