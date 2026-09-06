import type { Dashboard } from '../../types'
import { STAGE_ORDER, prettify } from '../../utils/format'

interface Props {
  dashboard: Dashboard | null
}

export function AnalyticsTab({ dashboard }: Props) {
  if (!dashboard) {
    return <p className="empty">Loading metrics…</p>
  }

  const d = dashboard
  const funnelMax = Math.max(1, ...STAGE_ORDER.map((s) => d.candidatesByStage[s] ?? 0))

  return (
    <div className="stack">
      <section className="metric-grid">
        <Metric label="Candidates" value={d.totalCandidates} />
        <Metric label="Interviewers" value={d.totalInterviewers} />
        <Metric label="Scheduled" value={d.interviewsScheduled} />
        <Metric label="Completed" value={d.interviewsCompleted} />
        <Metric label="Next 7 days" value={d.upcomingNext7Days} />
        <Metric label="Slot utilization" value={`${d.slotUtilizationPct}%`} />
        <Metric label="Open slots" value={d.slotsAvailable} />
        <Metric label="Scorecard coverage" value={`${d.feedbackCoveragePct}%`} />
      </section>

      <section className="card">
        <h3>Hiring funnel</h3>
        <div className="funnel">
          {STAGE_ORDER.map((stage) => {
            const count = d.candidatesByStage[stage] ?? 0
            return (
              <div key={stage} className="funnel-row">
                <span className="funnel-label">{prettify(stage)}</span>
                <div className="funnel-bar">
                  <div className="funnel-fill" style={{ width: `${(count / funnelMax) * 100}%` }} />
                </div>
                <span className="funnel-count">{count}</span>
              </div>
            )
          })}
          {d.candidatesByStage.REJECTED > 0 && (
            <p className="small muted">Rejected: {d.candidatesByStage.REJECTED}</p>
          )}
        </div>
      </section>

      <section className="card">
        <h3>Interviewer load</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>Interviewer</th>
              <th>Exp</th>
              <th>Slots</th>
              <th>Booked</th>
              <th>Utilization</th>
              <th>Scorecards</th>
              <th>Avg rating given</th>
            </tr>
          </thead>
          <tbody>
            {d.interviewerLoad.map((row) => (
              <tr key={row.interviewerId}>
                <td>{row.name}</td>
                <td>{row.yearsExperience}y</td>
                <td>{row.slotsPublished}</td>
                <td>{row.interviewsBooked}</td>
                <td>
                  <div className="mini-bar">
                    <div
                      className="mini-fill"
                      style={{ width: `${Math.min(100, row.utilizationPct)}%` }}
                    />
                  </div>
                  <span className="small">{row.utilizationPct}%</span>
                </td>
                <td>{row.feedbackSubmitted}</td>
                <td>{row.averageRatingGiven ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h3>Skill coverage gaps</h3>
        <p className="muted">Where candidate demand outruns the interviewers who can assess it.</p>
        <table className="data-table">
          <thead>
            <tr>
              <th>Skill</th>
              <th>Candidates</th>
              <th>Interviewers</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {d.skillGaps.slice(0, 15).map((gap) => (
              <tr key={gap.skill}>
                <td>{gap.skill}</td>
                <td>{gap.candidateDemand}</td>
                <td>{gap.interviewerSupply}</td>
                <td>
                  <span className={`pill gap-${gap.status}`}>{prettify(gap.status)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h3>Event pipeline health</h3>
        <div className="metric-grid">
          <Metric label="Outbox sent" value={d.outbox.sent ?? 0} />
          <Metric label="Outbox pending" value={d.outbox.pending ?? 0} />
          <Metric label="Outbox failed" value={d.outbox.failed ?? 0} />
        </div>
        <p className="small muted">
          Events are written in the same transaction as the booking, then drained to Kafka. A
          pending backlog means the broker is slow, never that a booking was lost.
        </p>
      </section>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="metric">
      <span className="metric-value">{value}</span>
      <span className="metric-label">{label}</span>
    </div>
  )
}
