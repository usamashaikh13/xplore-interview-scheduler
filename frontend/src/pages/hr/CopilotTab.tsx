import { useState } from 'react'
import { api } from '../../api/client'
import { useToast } from '../../components/Toast'
import type { AiStatus, CopilotResult } from '../../types'
import { fmtTimeRange } from '../../utils/format'

interface Props {
  aiStatus: AiStatus | null
  onBooked: () => void
}

const EXAMPLES = [
  'Book Priya with a Kafka expert this week',
  'Book Priya for screening this week',
  'Find a system design interviewer for Priya in 14 days',
]

export function CopilotTab({ aiStatus, onBooked }: Props) {
  const toast = useToast()
  const [prompt, setPrompt] = useState('')
  const [autoBook, setAutoBook] = useState(false)
  const [result, setResult] = useState<CopilotResult | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (text: string) => {
    if (!text.trim()) return
    setBusy(true)
    try {
      const response = await api.copilot(text, autoBook)
      setResult(response)
      if (response.bookedInterview) {
        toast.success(
          `Booked ${response.bookedInterview.candidateName}`,
          `${response.bookedInterview.interviewerName} · ${fmtTimeRange(
            response.bookedInterview.startTime,
            response.bookedInterview.endTime,
          )}`,
        )
        onBooked()
      } else if (!response.candidateId) {
        toast.info('Candidate not identified', response.message)
      } else if (response.proposedSlots.length === 0) {
        toast.info('No slots matched', response.message)
      } else {
        toast.success(`${response.proposedSlots.length} slot(s) proposed`)
      }
    } catch (err) {
      toast.error('Copilot failed', (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <h3>Scheduling copilot</h3>
        <p className="muted">
          Describe what you want in plain English. The copilot resolves the candidate, the skills
          and the time window, then ranks real slots through the same matching engine HR uses.
        </p>
        {aiStatus && (
          <p className="small muted">
            Provider: <strong>{aiStatus.activeProvider}</strong> · {aiStatus.note}
          </p>
        )}
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Book Priya with a Kafka expert next week"
        />
        <div className="row">
          <button className="btn-primary" onClick={() => run(prompt)} disabled={busy || !prompt.trim()}>
            {busy ? 'Thinking…' : autoBook ? 'Interpret & book top match' : 'Interpret & propose slots'}
          </button>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={autoBook}
              onChange={(e) => setAutoBook(e.target.checked)}
            />
            Auto-book the best match
          </label>
        </div>
        <div className="row wrap">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              className="chip"
              onClick={() => {
                setPrompt(example)
                run(example)
              }}
              disabled={busy}
            >
              {example}
            </button>
          ))}
        </div>
      </section>

      {result && (
        <section className="card">
          <h3>Copilot result</h3>
          <p className="ai-note">{result.message}</p>
          <ul className="confirm-list">
            <li>
              <span>Interpreted as</span>
              <strong>{result.interpretedIntent}</strong>
            </li>
            <li>
              <span>Candidate</span>
              <strong>{result.candidateName ?? 'not identified'}</strong>
            </li>
            <li>
              <span>Skills detected</span>
              <strong>{result.requiredSkills.length ? result.requiredSkills.join(', ') : 'any'}</strong>
            </li>
            <li>
              <span>Provider</span>
              <strong>{result.provider}</strong>
            </li>
          </ul>

          {result.proposedSlots.length > 0 && (
            <div className="match-list">
              {result.proposedSlots.map((match) => (
                <article key={match.slot.id} className="match-row">
                  <div className="match-main">
                    <div className="match-head">
                      <strong>{match.slot.interviewerName}</strong>
                      <span className="pill pill-score">score {match.matchScore}</span>
                    </div>
                    <div className="match-when">
                      {fmtTimeRange(match.slot.startTime, match.slot.endTime)}
                    </div>
                    <div className="match-skills">
                      {match.overlappingSkills.map((s) => (
                        <span key={s} className="tag tag-match">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
