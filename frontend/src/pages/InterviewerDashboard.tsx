import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { StripItem } from '../components/StripItem'
import { useToast } from '../components/Toast'
import { useAuth } from '../context/AuthContext'
import type { Feedback, GeneratedQuestions, Interview, Recommendation, Slot } from '../types'
import { fmtTimeRange, prettify, toLocalInputValue } from '../utils/format'

const RECOMMENDATIONS: Recommendation[] = ['STRONG_HIRE', 'HIRE', 'NO_HIRE', 'STRONG_NO_HIRE']

export default function InterviewerDashboard() {
  const { user, logout } = useAuth()
  const toast = useToast()

  const [slots, setSlots] = useState<Slot[]>([])
  const [interviews, setInterviews] = useState<Interview[]>([])
  const [feedback, setFeedback] = useState<Feedback[]>([])

  const [start, setStart] = useState(() => toLocalInputValue(new Date(Date.now() + 864e5)))
  const [end, setEnd] = useState(() => toLocalInputValue(new Date(Date.now() + 864e5 + 36e5)))
  const [publishing, setPublishing] = useState(false)
  const [publishingBulk, setPublishingBulk] = useState(false)

  const [scorecardFor, setScorecardFor] = useState<Interview | null>(null)
  const [rating, setRating] = useState(4)
  const [recommendation, setRecommendation] = useState<Recommendation>('HIRE')
  const [skillRatings, setSkillRatings] = useState<Record<string, number>>({})
  const [strengths, setStrengths] = useState('')
  const [concerns, setConcerns] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [questions, setQuestions] = useState<GeneratedQuestions | null>(null)
  const [generating, setGenerating] = useState<string | null>(null)

  const scorecardsDueRef = useRef<HTMLElement>(null)
  const upcomingRef = useRef<HTMLElement>(null)
  const slotsRef = useRef<HTMLElement>(null)

  const scrollTo = (ref: RefObject<HTMLElement | null>) => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const load = useCallback(async () => {
    try {
      const [s, i, f] = await Promise.all([api.allMySlots(), api.myInterviews(), api.myFeedback()])
      setSlots(s)
      setInterviews(i)
      setFeedback(f)
    } catch (err) {
      toast.error('Could not load your schedule', (err as Error).message)
    }
  }, [toast])

  useEffect(() => {
    load()
  }, [load])

  const publish = async () => {
    setPublishing(true)
    try {
      const slot = await api.createSlot(new Date(start).toISOString(), new Date(end).toISOString())
      toast.success('Slot published', fmtTimeRange(slot.startTime, slot.endTime))
      await load()
    } catch (err) {
      toast.error('Could not publish slot', (err as Error).message)
    } finally {
      setPublishing(false)
    }
  }

  const publishWeek = async () => {
    setPublishingBulk(true)
    try {
      // Five weekday mornings starting tomorrow — the common case in one click.
      const batch = Array.from({ length: 5 }, (_, day) => {
        const s = new Date(Date.now() + (day + 1) * 864e5)
        s.setHours(10, 0, 0, 0)
        const e = new Date(s.getTime() + 36e5)
        return { startTime: s.toISOString(), endTime: e.toISOString() }
      })
      const created = await api.createSlotsBulk(batch)
      if (created.length === 0) {
        toast.info('All weekday morning slots already published', 'No duplicate slots were created.')
      } else {
        toast.success(`Published ${created.length} slot(s)`, 'Weekday mornings for the coming week.')
      }
      await load()
    } catch (err) {
      toast.error('Bulk publish failed', (err as Error).message)
    } finally {
      setPublishingBulk(false)
    }
  }

  const cancelSlot = async (slot: Slot) => {
    try {
      await api.cancelSlot(slot.id)
      toast.success('Slot withdrawn')
      await load()
    } catch (err) {
      toast.error('Could not withdraw slot', (err as Error).message)
    }
  }

  const openScorecard = (interview: Interview) => {
    setScorecardFor(interview)
    setRating(4)
    setRecommendation('HIRE')
    setStrengths('')
    setConcerns('')
    setSkillRatings({})
    setQuestions(null)
  }

  const submitScorecard = async () => {
    if (!scorecardFor) return
    setSubmitting(true)
    try {
      await api.submitFeedback({
        interviewId: scorecardFor.id,
        overallRating: rating,
        recommendation,
        skillRatings,
        strengths: strengths || undefined,
        concerns: concerns || undefined,
      })
      toast.success('Scorecard submitted', `${scorecardFor.candidateName} · ${prettify(recommendation)}`)
      setScorecardFor(null)
      await load()
    } catch (err) {
      toast.error('Could not submit scorecard', (err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const prepare = async (interview: Interview) => {
    setGenerating(interview.id)
    try {
      const generated = await api.generateQuestions(interview.candidateId, interview.round, 6)
      setQuestions(generated)
      toast.success(`${generated.questions.length} questions ready`, `via ${generated.provider}`)
    } catch (err) {
      toast.error('Could not generate questions', (err as Error).message)
    } finally {
      setGenerating(null)
    }
  }

  const upcoming = useMemo(
    () => interviews.filter((i) => i.status === 'SCHEDULED').sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [interviews],
  )
  const awaitingScorecard = useMemo(
    () => interviews.filter((i) => i.status === 'COMPLETED' && !i.feedbackSubmitted),
    [interviews],
  )

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar-left">
          <Link to="/" className="ed-brand" title="Back to Xplore home">
            <span className="ed-brand-mark" aria-hidden="true">X</span>
          </Link>
          <div>
            <div className="row wrap">
              <h1>Interviewer Portal</h1>
              <span className="pill pill-ok">{user?.yearsExperience}y exp</span>
            </div>
            <p className="muted small">
              {user?.fullName} · {user?.skills?.join(', ')}
            </p>
          </div>
        </div>
        <div className="row">
          <button className="btn-secondary" onClick={load}>
            Refresh
          </button>
          <button className="btn-secondary" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      <div className="strip">
        <StripItem
          label="Slots published"
          value={slots.length}
          onClick={() => scrollTo(slotsRef)}
          title="View all your published slots"
        />
        <StripItem
          label="Open"
          value={slots.filter((s) => s.status === 'AVAILABLE').length}
          onClick={() => scrollTo(slotsRef)}
          title="View open (unbooked) slots"
        />
        <StripItem
          label="Upcoming"
          value={upcoming.length}
          onClick={() => scrollTo(upcomingRef)}
          title="View upcoming interviews"
        />
        <StripItem
          label="Scorecards due"
          value={awaitingScorecard.length}
          onClick={awaitingScorecard.length > 0 ? () => scrollTo(scorecardsDueRef) : undefined}
          title="View interviews awaiting a scorecard"
        />
        <StripItem label="Scorecards filed" value={feedback.length} />
      </div>

      <main className="stack">
        <section className="card">
          <h3>Publish availability</h3>
          <div className="grid-3">
            <label>
              Start
              <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label>
              End
              <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          <div className="row">
            <button className="btn-primary" onClick={publish} disabled={publishing || publishingBulk}>
              {publishing ? 'Publishing…' : 'Publish slot'}
            </button>
            <button className="btn-secondary" onClick={publishWeek} disabled={publishing || publishingBulk}>
              {publishingBulk ? 'Publishing week…' : 'Publish weekday mornings'}
            </button>
          </div>
        </section>

        {awaitingScorecard.length > 0 && (
          <section className="card card-attention" ref={scorecardsDueRef}>
            <h3>Scorecards due ({awaitingScorecard.length})</h3>
            <div className="match-list">
              {awaitingScorecard.map((interview) => (
                <article key={interview.id} className="match-row">
                  <div className="match-main">
                    <div className="match-head">
                      <strong>{interview.candidateName}</strong>
                      <span className="pill">{prettify(interview.round)}</span>
                    </div>
                    <div className="match-when">
                      {fmtTimeRange(interview.startTime, interview.endTime)}
                    </div>
                  </div>
                  <div className="match-actions">
                    <button className="btn-primary" onClick={() => openScorecard(interview)}>
                      File scorecard
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        <section className="card" ref={upcomingRef}>
          <h3>Upcoming interviews ({upcoming.length})</h3>
          {upcoming.length === 0 && <p className="empty">Nothing scheduled yet.</p>}
          <div className="match-list">
            {upcoming.map((interview) => (
              <article key={interview.id} className="match-row">
                <div className="match-main">
                  <div className="match-head">
                    <strong>{interview.candidateName}</strong>
                    <span className="pill">{prettify(interview.round)}</span>
                    <span className={`pill status-${interview.status}`}>
                      {prettify(interview.status)}
                    </span>
                  </div>
                  <div className="match-when">
                    {fmtTimeRange(interview.startTime, interview.endTime)}
                  </div>
                  {interview.meetingLink && <div className="small muted">{interview.meetingLink}</div>}
                </div>
                <div className="match-actions">
                  <button
                    className="btn-secondary"
                    onClick={() => prepare(interview)}
                    disabled={generating === interview.id}
                  >
                    {generating === interview.id ? 'Generating…' : 'AI prep questions'}
                  </button>
                  <button className="btn-secondary" onClick={() => api.downloadCalendar(interview.id)}>
                    Add to calendar
                  </button>
                  <button className="btn-secondary" onClick={() => openScorecard(interview)}>
                    File scorecard
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        {questions && (
          <section className="card">
            <h3>
              AI prep for {questions.candidateName} · {prettify(questions.round)}
            </h3>
            <p className="small muted">via {questions.provider}</p>
            <ol className="question-list">
              {questions.questions.map((q, i) => (
                <li key={i}>
                  <div className="row">
                    <span className="tag tag-match">{q.skill}</span>
                    <span className="pill">{q.difficulty}</span>
                  </div>
                  <p>{q.question}</p>
                  <p className="small muted">Looking for: {q.lookingFor}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section className="card" ref={slotsRef}>
          <h3>My slots ({slots.length})</h3>
          <div className="match-list">
            {slots.map((slot) => (
              <article key={slot.id} className="match-row">
                <div className="match-main">
                  <div className="match-head">
                    <strong>{fmtTimeRange(slot.startTime, slot.endTime)}</strong>
                    <span className={`pill slot-${slot.status}`}>{prettify(slot.status)}</span>
                  </div>
                </div>
                <div className="match-actions">
                  {slot.status === 'AVAILABLE' && (
                    <button className="btn-secondary" onClick={() => cancelSlot(slot)}>
                      Withdraw
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="card">
          <h3>Filed scorecards ({feedback.length})</h3>
          {feedback.length === 0 && <p className="empty">No scorecards filed yet.</p>}
          <div className="match-list">
            {feedback.map((f) => (
              <article key={f.id} className="match-row">
                <div className="match-main">
                  <div className="match-head">
                    <strong>{f.candidateName}</strong>
                    <span className="pill">{prettify(f.recommendation)}</span>
                    <span className="pill pill-score">{f.overallRating}/5</span>
                  </div>
                  {f.strengths && <div className="small">Strengths: {f.strengths}</div>}
                  {f.concerns && <div className="small muted">Concerns: {f.concerns}</div>}
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>

      <ConfirmDialog
        open={scorecardFor !== null}
        title={scorecardFor ? `Scorecard · ${scorecardFor.candidateName}` : 'Scorecard'}
        confirmLabel="Submit scorecard"
        busy={submitting}
        confirmDisabled={!strengths.trim() && !concerns.trim() && Object.keys(skillRatings).length === 0}
        onCancel={() => setScorecardFor(null)}
        onConfirm={submitScorecard}
      >
        {scorecardFor && (
          <div className="stack-tight">
            <label>
              Overall rating: <strong>{rating}/5</strong>
              <input
                type="range"
                min={1}
                max={5}
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
              />
            </label>
            <label>
              Recommendation
              <select
                value={recommendation}
                onChange={(e) => setRecommendation(e.target.value as Recommendation)}
              >
                {RECOMMENDATIONS.map((r) => (
                  <option key={r} value={r}>
                    {prettify(r)}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="skill-ratings">
              <legend>Per-skill ratings</legend>
              {(user?.skills ?? []).map((skill) => (
                <label key={skill} className="inline">
                  {skill}
                  <select
                    value={skillRatings[skill] ?? ''}
                    onChange={(e) => {
                      const value = e.target.value
                      setSkillRatings((prev) => {
                        const next = { ...prev }
                        if (!value) delete next[skill]
                        else next[skill] = Number(value)
                        return next
                      })
                    }}
                  >
                    <option value="">—</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
            <label>
              Strengths
              <textarea rows={2} value={strengths} onChange={(e) => setStrengths(e.target.value)} />
            </label>
            <label>
              Concerns
              <textarea rows={2} value={concerns} onChange={(e) => setConcerns(e.target.value)} />
            </label>
            <p className="small muted">
              One scorecard per interview. Submitting marks the round completed and moves the
              candidate along the pipeline.
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
