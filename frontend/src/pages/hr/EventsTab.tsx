import type { AuditEntry, OutboxEventView } from '../../types'
import { fmtDateTime } from '../../utils/format'

interface Props {
  events: OutboxEventView[]
  audit: AuditEntry[]
  onRefresh: () => void
}

export function EventsTab({ events, audit, onRefresh }: Props) {
  return (
    <div className="stack">
      <section className="card">
        <div className="row space-between">
          <div>
            <h3>Domain event stream</h3>
            <p className="muted">
              Every booking writes its events to a transactional outbox, which is then drained to
              Kafka. This is the actual queue, not a simulation.
            </p>
          </div>
          <button className="btn-secondary" onClick={onRefresh}>
            Refresh
          </button>
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Event</th>
              <th>Topic</th>
              <th>Aggregate</th>
              <th>Status</th>
              <th>Attempts</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id}>
                <td>
                  <code>{event.eventType}</code>
                </td>
                <td className="small muted">{event.topic}</td>
                <td className="small muted">{event.aggregateType}</td>
                <td>
                  <span className={`pill outbox-${event.status}`}>{event.status}</span>
                </td>
                <td>{event.attempts}</td>
                <td className="small muted">{fmtDateTime(event.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {events.length === 0 && <p className="empty">No events yet — book something.</p>}
      </section>

      <section className="card">
        <h3>Audit trail</h3>
        <p className="muted">Append-only record of who changed what.</p>
        <table className="data-table">
          <thead>
            <tr>
              <th>Actor</th>
              <th>Action</th>
              <th>Entity</th>
              <th>Details</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {audit.map((entry) => (
              <tr key={entry.id}>
                <td className="small">{entry.actorEmail}</td>
                <td>
                  <code>{entry.action}</code>
                </td>
                <td className="small muted">{entry.entityType}</td>
                <td className="small muted">{entry.details ?? '—'}</td>
                <td className="small muted">{fmtDateTime(entry.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {audit.length === 0 && <p className="empty">No audit entries yet.</p>}
      </section>
    </div>
  )
}
