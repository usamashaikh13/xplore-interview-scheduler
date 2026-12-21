import assert from 'node:assert/strict'
import { heuristicParseResume, heuristicQuestions, interpretCopilotPrompt } from '../../api/_lib/ai.js'
import { coverage, eligibleForRound, similarity } from '../../api/_lib/skillGraph.js'
import { buildIcs } from '../../api/_lib/ics.js'

// 1. SkillGraph matching & panel isolation
assert.equal(similarity('Java', 'java'), 1.0)
assert.equal(similarity('java', 'spring boot'), 0.6)
assert.equal(similarity('java', 'hr'), 0)
assert.ok(coverage(['java', 'kafka'], ['spring', 'kafka']) > 0.7)
assert.equal(eligibleForRound('People Ops', ['hr', 'recruiting'], 9, 'SCREENING'), true)
assert.equal(eligibleForRound('People Ops', ['hr', 'recruiting'], 9, 'TECHNICAL'), false)
assert.equal(eligibleForRound('Engineering', ['java', 'spring'], 8, 'TECHNICAL'), true)
assert.equal(eligibleForRound('Engineering', ['java', 'spring'], 6, 'HIRING_MANAGER'), false)
assert.equal(eligibleForRound('Engineering', ['java', 'spring'], 8, 'HIRING_MANAGER'), true)

// 2. AI resume parsing & copilot intent
const parsed = heuristicParseResume('Jane Doe\nSenior Backend Engineer\n6 years experience in Java, Spring Boot, Kafka.')
assert.equal(parsed.fullName, 'Jane Doe')
assert.equal(parsed.yearsExperience, 6)
assert.ok(parsed.skills.includes('kafka'))
assert.ok(parsed.skills.includes('java'))

const intent = interpretCopilotPrompt('Book screening for Maya next week', [
  { id: 'c1', full_name: 'Maya Lin', skills: ['react', 'typescript'] },
])
assert.equal(intent.candidateId, 'c1')
assert.equal(intent.round, 'SCREENING')

// 3. Question generation
const qs = heuristicQuestions({ candidateId: 'c1', candidateName: 'Maya Lin', skills: ['react'], yearsExperience: 5, round: 'TECHNICAL', count: 4 })
assert.equal(qs.questions.length, 4)

// 4. ICS generation
const ics = buildIcs({
  id: '11111111-1111-1111-1111-111111111111',
  createdAt: '2026-12-21T10:00:00Z',
  startTime: '2026-12-22T10:00:00Z',
  endTime: '2026-12-22T11:00:00Z',
  round: 'TECHNICAL',
  status: 'SCHEDULED',
  meetingLink: 'https://meet.xplore.local/test',
  candidateName: 'Maya Lin',
  candidateEmail: 'maya@example.com',
  candidateExp: 5,
  candidateSkills: ['react'],
  interviewerName: 'Bob Patel',
  interviewerEmail: 'bob@xplore.com',
  scheduledByName: 'HR User',
  scheduledByEmail: 'hr@xplore.com',
})
assert.ok(ics.includes('BEGIN:VCALENDAR'))
assert.ok(ics.includes('STATUS:CONFIRMED'))

console.log('ALL_SERVER_UNIT_TESTS_PASSED (4 groups)')
