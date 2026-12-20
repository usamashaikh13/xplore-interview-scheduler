import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { useToast } from '../../components/Toast'
import type { Interview, Slot } from '../../types'
import { fmtTimeRange, prettify } from '../../utils/format'

interface Props {
  interviews: Interview[]
  availableSlots: Slot[]
  onChanged: () => void
  initialFilter?: string
}

type Action =
  | { kind: 'cancel'; interview: Interview }
  | { kind: 'reschedule'; interview: Interview }

export function InterviewsTab({ interviews, availableSlots, onChanged, initialFilter }: Props) {
  const toast = useToast()
  const [filter, setFilter] = useState(initialFilter ?? 'ALL')

  // Re-apply when a stat card jumps here again while the tab is already active.
  useEffect(() => {
    if (initialFilter) setFilter(initialFilter)
  }, [initialFilter])
  const [action, setAction] = useState<Action | null>(null)
  const [targetSlot, setTargetSlot] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const visible = useMemo(
    () =>
      interviews
        .filter((i) => filter === 'ALL' || i.status === filter)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [interviews, filter],
  )

  const close = () => {
    setAction(null)
    setTargetSlot('')
    setReason('')
  }

  const runCancel = async () => {
    if (action?.kind !== 'cancel') return
    setBusy(true)
    try {
      await api.updateInterviewStatus(action.interview.id, 'CANCELLED', reason || 'Cancelled by HR')
      toast.success(
        'Interview cancelled',
        'The slot is back in the pool and any matching waitlisted candidate is booked automatically.',
      )
      close()
      onChanged()
    } catch (err) {
      toast.error('Could not cancel', (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const runReschedule = async () => {
    if (action?.kind !== 'reschedule' || !targetSlot) return
    setBusy(true)
    try {
      const updated = await api.rescheduleInterview(action.interview.id, targetSlot, reason || undefined)
      toast.success(
        `Moved to ${fmtTimeRange(updated.startTime, updated.endTime)}`,
        `Now with ${updated.interviewerName}`,
      )
      close()
      onChanged()
    } catch (err) {
      toast.error('Could not reschedule', (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const complete = async (interview: Interview) => {
    try {
      await api.updateInterviewStatus(interview.id, 'COMPLETED')
      toast.success('Marked completed', 'The interviewer can now file a scorecard.')
      onChanged()
    } catch (err) {
      toast.error('Update failed', (err as Error).message)
    }
  }

  const downloadIcs = async (interview: Interview) => {
    try {
      await api.downloadCalendar(interview.id)
      toast.success('Calendar invite downloaded')
    } catch (err) {
      toast.error('Invite failed', (err as Error).message)
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="row space-between">
          <h3>Interviews ({visible.length})</h3>
          <label className="inline">
            Status
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              {['ALL', 'SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'].map((s) => (
                <option key={s} value={s}>
                  {prettify(s)}
                </option>
              ))}
            </select>
          </label>
        </div>

        {visible.length === 0 && <p className="empty">Nothing here yet.</p>}

        <div className="match-list">
          {visible.map((interview) => (
            <article key={interview.id} className="match-row">
              <div className="match-main">
                <div className="match-head">
                  <strong>{interview.candidateName}</strong>
                  <span className="muted">with {interview.interviewerName}</span>
                  <span className={`pill status-${interview.status}`}>{prettify(interview.status)}</span>
                  <span className="pill">{prettify(interview.round)}</span>
                  {interview.feedbackSubmitted && <span className="pill pill-ok">scorecard filed</span>}
                </div>
                <div className="match-when">{fmtTimeRange(interview.startTime, interview.endTime)}</div>
                {interview.meetingLink && (
                  <div className="small muted">{interview.meetingLink}</div>
                )}
                {interview.notes && <div className="small muted">{interview.notes}</div>}
              </div>
              <div className="match-actions">
                <button className="btn-secondary" onClick={() => downloadIcs(interview)}>
                  Add to calendar
                </button>
                {interview.status === 'SCHEDULED' && (
                  <>
                    <button
                      className="btn-secondary"
                      onClick={() => setAction({ kind: 'reschedule', interview })}
                    >
                      Reschedule
                    </button>
                    <button className="btn-secondary" onClick={() => complete(interview)}>
                      Mark completed
                    </button>
                    <button
                      className="btn-danger"
                      onClick={() => setAction({ kind: 'cancel', interview })}
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={action?.kind === 'cancel'}
        title="Cancel this interview?"
        confirmLabel="Cancel interview"
        cancelLabel="Keep it"
        danger
        busy={busy}
        onCancel={close}
        onConfirm={runCancel}
      >
        {action?.kind === 'cancel' && (
          <>
            <p>
              <strong>{action.interview.candidateName}</strong> with{' '}
              <strong>{action.interview.interviewerName}</strong> on{' '}
              {fmtTimeRange(action.interview.startTime, action.interview.endTime)}.
            </p>
            <label>
              Reason (optional)
              <input value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <p className="small muted">
              The slot returns to the available pool and the waitlist is offered it immediately.
            </p>
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={action?.kind === 'reschedule'}
        title="Move to a different slot"
        confirmLabel="Reschedule"
        busy={busy}
        confirmDisabled={!targetSlot}
        onCancel={close}
        onConfirm={runReschedule}
      >
        {action?.kind === 'reschedule' && (
          <>
            <p>
              Currently {fmtTimeRange(action.interview.startTime, action.interview.endTime)} with{' '}
              {action.interview.interviewerName}.
            </p>
            <label>
              New slot
              <select value={targetSlot} onChange={(e) => setTargetSlot(e.target.value)}>
                <option value="">Select an available slot…</option>
                {availableSlots.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {slot.interviewerName} — {fmtTimeRange(slot.startTime, slot.endTime)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reason (optional)
              <input value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <p className="small muted">
              Still one interview, one slot — the original slot is released as part of the same move.
            </p>
          </>
        )}
      </ConfirmDialog>
    </div>
  )
}
