import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { useToast } from '../../components/Toast'
import type { Candidate, CandidateStatus, CandidateSummary, ParsedResume } from '../../types'
import { STAGE_ORDER, prettify } from '../../utils/format'

interface Props {
  onChanged: () => void
}

type ViewFilter = 'ALL' | CandidateStatus

const VIEWS: ViewFilter[] = ['ALL', 'ACTIVE', 'HIRED', 'REJECTED', 'WITHDRAWN']

const BLANK = {
  fullName: '',
  email: '',
  phone: '',
  skills: '',
  yearsExperience: 3,
  targetRole: '',
  notes: '',
}

export function CandidatesTab({ onChanged }: Props) {
  const toast = useToast()
  const [form, setForm] = useState(BLANK)
  const [saving, setSaving] = useState(false)

  const [resumeText, setResumeText] = useState('')
  const [parsed, setParsed] = useState<ParsedResume | null>(null)
  const [parsing, setParsing] = useState(false)

  const [summaries, setSummaries] = useState<Record<string, CandidateSummary>>({})
  const [summarizing, setSummarizing] = useState<string | null>(null)

  // The pipeline shows every candidate (active, hired, rejected, withdrawn) —
  // fetched once and filtered client-side by the view tabs below.
  const [roster, setRoster] = useState<Candidate[] | null>(null)
  const [loadingRoster, setLoadingRoster] = useState(true)
  const [view, setView] = useState<ViewFilter>('ALL')
  const [layoutMode, setLayoutMode] = useState<'kanban' | 'list'>('kanban')
  const [query, setQuery] = useState('')
  const [showAddForm, setShowAddForm] = useState(false)

  const [hiring, setHiring] = useState<Candidate | null>(null)
  const [markingHired, setMarkingHired] = useState(false)
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null)

  const fetchRoster = useCallback(async () => {
    setLoadingRoster(true)
    try {
      setRoster(await api.listCandidates(true))
    } catch (err) {
      toast.error('Could not load candidates', (err as Error).message)
    } finally {
      setLoadingRoster(false)
    }
  }, [toast])

  useEffect(() => {
    fetchRoster()
  }, [fetchRoster])

  const counts = useMemo(() => {
    const source = roster ?? []
    return {
      ALL: source.length,
      ACTIVE: source.filter((c) => c.status === 'ACTIVE').length,
      HIRED: source.filter((c) => c.status === 'HIRED').length,
      REJECTED: source.filter((c) => c.status === 'REJECTED').length,
      WITHDRAWN: source.filter((c) => c.status === 'WITHDRAWN').length,
    } as Record<ViewFilter, number>
  }, [roster])

  const displayed = useMemo(() => {
    const source = roster ?? []
    const q = query.trim().toLowerCase()
    return source.filter((c) => {
      if (view !== 'ALL' && c.status !== view) return false
      if (!q) return true
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.targetRole ?? '').toLowerCase().includes(q) ||
        c.skills.some((s) => s.toLowerCase().includes(q))
      )
    })
  }, [view, roster, query])

  const moveStage = async (candidate: Candidate, stage: string) => {
    setUpdatingStatusId(candidate.id)
    try {
      await api.updateCandidate(candidate.id, { stage })
      toast.success(`Moved ${candidate.fullName}`, `Stage updated to ${prettify(stage)}`)
      await fetchRoster()
      onChanged()
    } catch (err) {
      toast.error('Could not move stage', (err as Error).message)
    } finally {
      setUpdatingStatusId(null)
    }
  }

  const exportCsv = () => {
    const headers = ['Name', 'Email', 'Role', 'Stage', 'Status', 'Experience', 'Skills', 'Completed Rounds']
    const rows = displayed.map((c) => [
      c.fullName,
      c.email,
      c.targetRole ?? '',
      c.stage,
      c.status,
      String(c.yearsExperience),
      c.skills.join('; '),
      `${c.completedRounds}/${c.minRoundsForHire}`,
    ])
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'xplore-candidates.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    toast.success(`Exported ${displayed.length} candidate(s)`, 'Saved as xplore-candidates.csv')
  }

  const updateCandidateStatus = async (candidate: Candidate, status: 'REJECTED' | 'WITHDRAWN') => {
    setUpdatingStatusId(candidate.id)
    try {
      await api.updateCandidate(candidate.id, {
        status,
        stage: status === 'REJECTED' ? 'REJECTED' : candidate.stage,
      })
      toast.success(
        `${candidate.fullName} marked as ${prettify(status).toLowerCase()}`,
        'Pipeline updated.',
      )
      await fetchRoster()
      onChanged()
    } catch (err) {
      toast.error('Could not update candidate', (err as Error).message)
    } finally {
      setUpdatingStatusId(null)
    }
  }

  const markHired = async () => {
    if (!hiring) return
    setMarkingHired(true)
    try {
      await api.updateCandidate(hiring.id, { status: 'HIRED', stage: 'HIRED' })
      toast.success(`🎉 ${hiring.fullName} marked as hired`, 'They now count in Analytics → Hiring funnel.')
      setHiring(null)
      await fetchRoster()
      onChanged()
    } catch (err) {
      toast.error('Could not mark as hired', (err as Error).message)
    } finally {
      setMarkingHired(false)
    }
  }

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
      await fetchRoster()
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
        phone: prev.phone || result.phone || '',
        targetRole: prev.targetRole || result.targetRole || '',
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
      {/* Odoo-style pipeline control toolbar */}
      <section className="card od-toolbar-card">
        <div className="od-toolbar">
          <div className="od-toolbar-left">
            <button
              type="button"
              className="btn-primary"
              onClick={() => setShowAddForm((v) => !v)}
            >
              {showAddForm ? '− Close form' : '+ Add candidate'}
            </button>
            <input
              type="search"
              className="od-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, role, email, or skill…"
              aria-label="Search candidates"
            />
          </div>

          <div className="od-toolbar-right">
            <div className="od-view-switch" role="group" aria-label="Pipeline view mode">
              <button
                type="button"
                className={layoutMode === 'kanban' ? 'is-active' : ''}
                onClick={() => setLayoutMode('kanban')}
              >
                Kanban
              </button>
              <button
                type="button"
                className={layoutMode === 'list' ? 'is-active' : ''}
                onClick={() => setLayoutMode('list')}
              >
                List
              </button>
            </div>
            <button type="button" className="btn-secondary" onClick={exportCsv} disabled={displayed.length === 0}>
              Export CSV
            </button>
            <button type="button" className="btn-secondary" onClick={fetchRoster} disabled={loadingRoster}>
              {loadingRoster ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
      </section>

      {showAddForm && (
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
      )}

      <section className="card">
        <div className="row wrap space-between">
          <h3>Candidate pipeline ({displayed.length})</h3>
          <nav className="tabs" style={{ marginBottom: 0 }}>
            {VIEWS.map((v) => (
              <button
                key={v}
                className={view === v ? 'tab tab-active' : 'tab'}
                onClick={() => setView(v)}
              >
                {v === 'ALL' ? 'All' : prettify(v)} ({counts[v]})
              </button>
            ))}
          </nav>
        </div>

        {loadingRoster && <p className="empty" style={{ marginTop: 14 }}>Loading pipeline…</p>}
        {!loadingRoster && displayed.length === 0 && (
          <p className="empty" style={{ marginTop: 14 }}>
            No matching {view === 'ALL' ? '' : `${prettify(view).toLowerCase()} `}candidates yet.
          </p>
        )}

        {!loadingRoster && displayed.length > 0 && layoutMode === 'kanban' && (
          <div className="od-hr-kanban">
            {STAGE_ORDER.map((stage) => {
              const stageCards = displayed.filter((c) => c.stage === stage)
              const accent =
                stage === 'HIRED' || stage === 'OFFER'
                  ? '#01C2A8'
                  : stage === 'TECHNICAL' || stage === 'SYSTEM_DESIGN'
                    ? '#714B67'
                    : stage === 'SCREENING' || stage === 'HIRING_MANAGER'
                      ? '#2EB8FA'
                      : '#6B7280'
              return (
                <div key={stage} className="od-hr-kcol">
                  <div className="od-hr-khead" style={{ borderTopColor: accent }}>
                    <span className="od-kanban-title">
                      <span className="od-k-dot" style={{ background: accent }} />
                      {prettify(stage)}
                    </span>
                    <span className="od-k-count">{stageCards.length}</span>
                  </div>
                  <div className="od-hr-klist">
                    {stageCards.map((c) => {
                      const ini = c.fullName.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase()
                      const pct = Math.min(100, Math.round((c.completedRounds / Math.max(1, c.minRoundsForHire)) * 100))
                      return (
                        <article key={c.id} className="od-hr-kcard">
                          <div className="od-hr-kcard-top">
                            <span className="od-avatar od-av-plum od-av-sm">{ini}</span>
                            <div className="od-hr-kname">
                              <strong>{c.fullName}</strong>
                              <span>{c.targetRole || `${c.yearsExperience}y exp`}</span>
                            </div>
                          </div>
                          <div className="od-hr-kskills">
                            {c.skills.slice(0, 3).map((s) => (
                              <span key={s} className="tag">{s}</span>
                            ))}
                            {c.skills.length > 3 && <span className="tag">+{c.skills.length - 3}</span>}
                          </div>
                          <div className="od-hr-kprogress">
                            <div className="od-meter" style={{ marginBottom: 4 }}>
                              <div className="od-meter-fill" style={{ width: `${pct}%`, background: c.eligibleForHire || c.status === 'HIRED' ? '#01C2A8' : '#714B67' }} />
                            </div>
                            <span className="small muted">
                              {c.status === 'HIRED'
                                ? '✓ Hired'
                                : c.eligibleForHire
                                  ? `Ready for hire (${c.completedRounds}/${c.minRoundsForHire})`
                                  : `${c.completedRounds}/${c.minRoundsForHire} rounds`}
                            </span>
                          </div>
                          {c.status === 'ACTIVE' && (
                            <div className="od-hr-kactions">
                              <select
                                value={c.stage}
                                disabled={updatingStatusId === c.id}
                                aria-label={`Move stage for ${c.fullName}`}
                                onChange={(e) => moveStage(c, e.target.value)}
                              >
                                {STAGE_ORDER.filter((s) => s !== 'HIRED').map((s) => (
                                  <option key={s} value={s}>{prettify(s)}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="btn-secondary od-kbtn"
                                onClick={() => summarize(c)}
                                disabled={summarizing === c.id}
                                title="Generate AI hiring committee summary"
                              >
                                {summarizing === c.id ? '…' : 'AI'}
                              </button>
                              {c.eligibleForHire && (
                                <button
                                  type="button"
                                  className="btn-primary od-kbtn"
                                  onClick={() => setHiring(c)}
                                >
                                  Hire
                                </button>
                              )}
                            </div>
                          )}
                          {summaries[c.id] && (
                            <div className="ai-note" style={{ marginTop: 8 }}>
                              <strong className="small">{prettify(summaries[c.id].consensusRecommendation)}</strong>
                              <p className="small">{summaries[c.id].narrative}</p>
                            </div>
                          )}
                        </article>
                      )
                    })}
                    {stageCards.length === 0 && (
                      <div className="od-k-empty">No candidates</div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {!loadingRoster && displayed.length > 0 && layoutMode === 'list' && (
        <div className="candidate-list" style={{ marginTop: 14 }}>
          {displayed.map((candidate) => {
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
                  <div className="small muted rounds-note">
                    {candidate.status === 'HIRED' ? (
                      <span>✓ Hired — {candidate.completedRounds} round(s) completed</span>
                    ) : candidate.eligibleForHire ? (
                      <span className="pill pill-ok">
                        Eligible for hire · {candidate.completedRounds}/{candidate.minRoundsForHire} rounds
                      </span>
                    ) : (
                      <span>
                        {candidate.completedRounds}/{candidate.minRoundsForHire} rounds completed · needs{' '}
                        {candidate.remainingRoundsForHire} more to be hire-eligible
                      </span>
                    )}
                  </div>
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
                  {candidate.status === 'ACTIVE' && (
                    <>
                      <button
                        className="btn-primary"
                        onClick={() => setHiring(candidate)}
                        disabled={!candidate.eligibleForHire}
                        title={
                          candidate.eligibleForHire
                            ? undefined
                            : `Needs ${candidate.remainingRoundsForHire} more completed round(s) with submitted scorecards`
                        }
                      >
                        Mark as hired
                      </button>
                      <button
                        className="btn-secondary"
                        onClick={() => updateCandidateStatus(candidate, 'WITHDRAWN')}
                        disabled={updatingStatusId === candidate.id}
                      >
                        Withdraw
                      </button>
                      <button
                        className="btn-danger"
                        onClick={() => updateCandidateStatus(candidate, 'REJECTED')}
                        disabled={updatingStatusId === candidate.id}
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
        )}
      </section>

      <ConfirmDialog
        open={hiring !== null}
        title="Mark this candidate as hired?"
        confirmLabel="Mark as hired"
        busy={markingHired}
        onCancel={() => setHiring(null)}
        onConfirm={markHired}
      >
        {hiring && (
          <>
            <p>
              <strong>{hiring.fullName}</strong> completed <strong>{hiring.completedRounds}</strong> of{' '}
              <strong>{hiring.minRoundsForHire}</strong> required rounds and will move to the{' '}
              <strong>Hired</strong> stage, leaving the active pipeline.
            </p>
            <p className="small muted">
              They'll still be counted in Analytics → Hiring funnel, and you can find them again under
              the Hired filter or the Hired tab.
            </p>
          </>
        )}
      </ConfirmDialog>
    </div>
  )
}
