function formatIcsDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

export function buildIcs(params: {
  id: string
  createdAt: string
  startTime: string
  endTime: string
  round: string
  status: string
  meetingLink: string
  candidateName: string
  candidateEmail: string
  candidateExp: number
  candidateSkills: string[]
  interviewerName: string
  interviewerEmail: string
  scheduledByName: string
  scheduledByEmail: string
}): string {
  const summary = `Interview: ${params.candidateName} (${params.round.replace(/_/g, ' ')})`
  const description = [
    `Candidate: ${params.candidateName} (${params.candidateExp}y, ${params.candidateSkills.join(', ')})`,
    `Interviewer: ${params.interviewerName}`,
    `Round: ${params.round}`,
    `Join: ${params.meetingLink}`,
  ].join('\\n')

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Xplore//Interview Scheduler//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${params.id}@xplore`,
    `DTSTAMP:${formatIcsDate(params.createdAt)}`,
    `DTSTART:${formatIcsDate(params.startTime)}`,
    `DTEND:${formatIcsDate(params.endTime)}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `LOCATION:${params.meetingLink}`,
    `STATUS:${params.status === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED'}`,
    `ORGANIZER;CN=${params.scheduledByName}:mailto:${params.scheduledByEmail}`,
    `ATTENDEE;CN=${params.interviewerName};ROLE=REQ-PARTICIPANT:mailto:${params.interviewerEmail}`,
    `ATTENDEE;CN=${params.candidateName};ROLE=REQ-PARTICIPANT:mailto:${params.candidateEmail}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    'DESCRIPTION:Interview starts in 15 minutes',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}
