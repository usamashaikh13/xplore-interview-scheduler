import { useState } from 'react'
import { api } from '../../api/client'
import { useToast } from '../../components/Toast'
import type { Candidate, CandidateSummary, ParsedResume } from '../../types'
import { STAGE_ORDER, prettify } from '../../utils/format'

interface Props {
  candidates: Candidate[]
  onChanged: () => void
}

const BLANK = {
  fullName: '',
  email: '',
  phone: '',
  skills: '',
  yearsExperience: 3,
  targetRole: '',
  notes: '',
}

export function CandidatesTab({ candidates, onChanged }: Props) {
  const toast = useToast()
  const [form, setForm] = useState(BLANK)
  const [saving, setSaving] = useState(false)

  const [resumeText, setResumeText] = useState('')
  const [parsed, setParsed] = useState<ParsedResume | null>(null)
  const [parsing, setParsing] = useState(false)

  const [summaries, setSummaries] = useState<Record<string, CandidateSummary>>({})
  const [summarizing, setSummarizing] = useState<string | null>(null)

  const create = async () => {
    setSaving(true)
    try {
      const created = await api.createCandidate({
        fullName: form.fullName,
        email: form.email,
        phone: form.phone || undefined,
        skills: form.skills.split(',').map((s) => s.trim()).filter(Boolean),
        yearsExperience: Number(form.yearsExperience),
        targetRole: form.targetRole || undefined,
        resumeText: resumeText || undefined,
        notes: form.notes || undefined,
      })
      toast.success(`Added ${created.fullName}`, `Stage: ${prettify(created.stage)}`)
      setForm(BLANK)
      setResumeText('')
      setParsed(null)
      onChanged()
    } catch (err) {
      toast.error('Could not add candidate', (err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const parseResume = async () => {
    if (!resumeText.trim()) {
      toast.info('Paste some resume text first')
      return
    }
    setParsing(true)
    try {
      const result = await api.parseResume(resumeText)
      setParsed(result)
      setForm((prev) => ({
        ...prev,
        fullName: prev.fullName || result.fullName || '',
        email: prev.email || result.email || '',
        skills: result.skills.length ? result.skills.join(', ') : prev.skills,
        yearsExperience: result.yearsExperience ?? prev.yearsExperience,
      }))
      toast.success('Resume parsed', `${result.skills.length} skills detected via ${result.provider}`)
    } catch (err) {
      toast.error('Resume parsing failed', (err as Error).message)
    } finally {
      setParsing(false)
    }
  }

  const summarize = async (candidate: Candidate) => {
    setSummarizing(candidate.id)
    try {
      const summary = await api.summarizeCandidate(candidate.id)
      setSummaries((prev) => ({ ...prev, [candidate.id]: summary }))
    } catch (err) {
      toast.error('Could not summarize', (err as Error).message)
    } finally {
      setSummarizing(null)
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <h3>Add a candidate</h3>
        <div className="grid-3">
          <label>
            Full name
            <input
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              placeholder="Priya Sharma"
            />
          </label>
          <label>
            Email
            <input
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="priya@example.com"
            />
          </label>
          <label>
            Phone
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </label>
          <label>
            Skills (comma separated)
            <input
              value={form.skills}
              onChange={(e) => setForm({ ...form, skills: e.target.value })}
              placeholder="java, kafka, spring"
            />
          </label>
          <label>
            Years of experience
            <input
              type="number"
              min={0}
              max={50}
              value={form.yearsExperience}
              onChange={(e) => setForm({ ...form, yearsExperience: Number(e.target.value) })}
            />
          </label>
          <label>
            Target role
            <input
              value={form.targetRole}
              onChange={(e) => setForm({ ...form, targetRole: e.target.value })}
              placeholder="Senior Backend Engineer"
            />
          </label>
        </div>

        <details className="resume-block">
          <summary>Paste a resume and let AI fill the form</summary>
          <textarea
            rows={8}
            value={resumeText}
            onChange={(e) => setResumeText(e.target.value)}
            placeholder={'Priya Sharma\npriya@example.com\n\nSenior Backend Engineer with 8 years experience building Java and Spring Boot services on Kafka…'}
          />
          <div className="row">
            <button className="btn-secondary" onClick={parseResume} disabled={parsing}>
              {parsing ? 'Parsing…' : 'Extract skills & experience'}
            </button>
            {parsed && (
              <span className="small muted">
                {parsed.seniority} · {parsed.yearsExperience ?? '?'}y · via {parsed.provider}
              </span>
            )}
          </div>
          {parsed?.summary && <p className="ai-note">{parsed.summary}</p>}
        </details>

        <button
          className="btn-primary"
          onClick={create}
          disabled={saving || !form.fullName || !form.email || !form.skills}
        >
          {saving ? 'Saving…' : 'Add candidate'}
        </button>
      </section>

      <section className="card">
        <h3>Pipeline ({candidates.length})</h3>
        <div className="candidate-list">
          {candidates.map((candidate) => {
            const summary = summaries[candidate.id]
            const stageIndex = STAGE_ORDER.indexOf(candidate.stage as (typeof STAGE_ORDER)[number])
            return (
              <article key={candidate.id} className="candidate-row">
                <div className="candidate-main">
                  <div className="match-head">
                    <strong>{candidate.fullName}</strong>
                    <span className={`pill stage-${candidate.stage}`}>{prettify(candidate.stage)}</span>
                    <span className="pill">{candidate.yearsExperience}y</span>
                    {candidate.hasResume && <span className="pill pill-ok">resume</span>}
                  </div>
                  <div className="muted small">
                    {candidate.email}
                    {candidate.targetRole ? ` · ${candidate.targetRole}` : ''}
                  </div>
                  <div className="match-skills">
                    {candidate.skills.map((s) => (
                      <span key={s} className="tag">
                        {s}
                      </span>
                    ))}
                  </div>
                  {stageIndex >= 0 && (
                    <div className="stage-track" aria-label="Pipeline progress">
                      {STAGE_ORDER.map((stage, i) => (
                        <span
                          key={stage}
                          className={`stage-dot ${i <= stageIndex ? 'stage-done' : ''}`}
                          title={prettify(stage)}
                        />
                      ))}
                    </div>
                  )}
                  {summary && (
                    <div className="ai-note">
                      <strong>
                        AI · {prettify(summary.consensusRecommendation)} · {summary.roundsCompleted} round(s)
                        {summary.averageRating > 0 && ` · ${summary.averageRating}/5`}
                      </strong>
                      <p>{summary.narrative}</p>
                      <p className="small">Next step: {summary.suggestedNextStep}</p>
                      <span className="small muted">via {summary.provider}</span>
                    </div>
                  )}
                </div>
                <div className="match-actions">
                  <button
                    className="btn-secondary"
                    onClick={() => summarize(candidate)}
                    disabled={summarizing === candidate.id}
                  >
                    {summarizing === candidate.id ? 'Summarizing…' : 'AI summary'}
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      </section>
    </div>
  )
}
