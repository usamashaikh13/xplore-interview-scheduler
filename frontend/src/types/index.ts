export type Role = 'HR' | 'INTERVIEWER' | 'ADMIN'
export type SlotStatus = 'AVAILABLE' | 'BOOKED' | 'CANCELLED' | 'EXPIRED'
export type InterviewStatus = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'
export type CandidateStatus = 'ACTIVE' | 'HIRED' | 'REJECTED' | 'WITHDRAWN'
export type CandidateStage =
  | 'APPLIED' | 'SCREENING' | 'TECHNICAL' | 'SYSTEM_DESIGN'
  | 'HIRING_MANAGER' | 'OFFER' | 'HIRED' | 'REJECTED'
export type InterviewRound =
  | 'SCREENING' | 'TECHNICAL' | 'SYSTEM_DESIGN' | 'HIRING_MANAGER' | 'HR_ROUND'
export type Recommendation = 'STRONG_HIRE' | 'HIRE' | 'NO_HIRE' | 'STRONG_NO_HIRE'

export interface User {
  id: string
  email: string
  fullName: string
  role: Role
  skills: string[]
  yearsExperience: number
  department?: string
}

export interface AuthResponse {
  accessToken: string
  tokenType: string
  expiresInSeconds: number
  user: User
}

export interface Candidate {
  id: string
  fullName: string
  email: string
  phone?: string
  skills: string[]
  yearsExperience: number
  status: CandidateStatus
  stage: CandidateStage
  targetRole?: string
  hasResume: boolean
  notes?: string
  createdAt: string
  /** Interview rounds with a filed scorecard — the hiring-eligibility gate. */
  completedRounds: number
  minRoundsForHire: number
  remainingRoundsForHire: number
  eligibleForHire: boolean
}

export interface Slot {
  id: string
  interviewerId: string
  interviewerName: string
  interviewerSkills: string[]
  interviewerExperience: number
  startTime: string
  endTime: string
  status: SlotStatus
}

export interface MatchedSlot {
  slot: Slot
  skillOverlapCount: number
  overlappingSkills: string[]
  experienceMatch: boolean
  semanticCoverage: number
  matchScore: number
}

export interface Interview {
  id: string
  candidateId: string
  candidateName: string
  interviewerId: string
  interviewerName: string
  slotId: string
  startTime: string
  endTime: string
  status: InterviewStatus
  round: InterviewRound
  notes?: string
  meetingLink?: string
  scheduledByName: string
  feedbackSubmitted: boolean
  createdAt: string
}

export interface Feedback {
  id: string
  interviewId: string
  candidateId: string
  candidateName: string
  interviewerName: string
  round: InterviewRound
  overallRating: number
  recommendation: Recommendation
  skillRatings: Record<string, number>
  strengths?: string
  concerns?: string
  aiSummary?: string
  createdAt: string
}

export interface WaitlistEntry {
  id: string
  candidateId: string
  candidateName: string
  desiredRound: InterviewRound
  windowStart: string
  windowEnd: string
  priority: number
  active: boolean
  fulfilledInterviewId?: string
  createdAt: string
}

export interface InterviewerLoad {
  interviewerId: string
  name: string
  yearsExperience: number
  slotsPublished: number
  interviewsBooked: number
  feedbackSubmitted: number
  averageRatingGiven?: number
  utilizationPct: number
}

export interface SkillGap {
  skill: string
  candidateDemand: number
  interviewerSupply: number
  status: 'UNCOVERED' | 'STRAINED' | 'HEALTHY'
}

export interface Dashboard {
  totalCandidates: number
  totalInterviewers: number
  interviewsScheduled: number
  interviewsCompleted: number
  interviewsCancelled: number
  interviewsNoShow: number
  slotsTotal: number
  slotsAvailable: number
  slotsBooked: number
  slotsCancelled: number
  slotUtilizationPct: number
  upcomingNext7Days: number
  feedbackSubmitted: number
  feedbackCoveragePct: number
  candidatesByStage: Record<string, number>
  interviewerLoad: InterviewerLoad[]
  skillGaps: SkillGap[]
  outbox: Record<string, number>
}

export interface OutboxEventView {
  id: string
  topic: string
  eventType: string
  aggregateType: string
  aggregateId: string
  status: 'PENDING' | 'SENT' | 'FAILED'
  attempts: number
  createdAt: string
  publishedAt?: string
}

export interface AuditEntry {
  id: string
  actorEmail: string
  action: string
  entityType: string
  entityId: string
  details?: string
  createdAt: string
}

export interface AiStatus {
  activeProvider: string
  remoteEnabled: boolean
  capabilities: string[]
  note: string
}

export interface ParsedResume {
  fullName?: string
  email?: string
  phone?: string
  targetRole?: string
  skills: string[]
  yearsExperience?: number
  seniority?: string
  summary?: string
  provider: string
  appliedToCandidate: boolean
}

export interface MatchExplanation {
  candidateId: string
  slotId: string
  candidateName: string
  interviewerName: string
  exactOverlap: string[]
  adjacentSkills: string[]
  uncoveredSkills: string[]
  semanticCoverage: number
  confidence: number
  verdict: 'STRONG_MATCH' | 'VIABLE' | 'WEAK_MATCH'
  rationale: string
  provider: string
}

export interface GeneratedQuestion {
  skill: string
  difficulty: string
  question: string
  lookingFor: string
}

export interface GeneratedQuestions {
  candidateId: string
  candidateName: string
  round: string
  questions: GeneratedQuestion[]
  provider: string
}

export interface CandidateSummary {
  candidateId: string
  candidateName: string
  roundsCompleted: number
  averageRating: number
  consensusRecommendation: string
  strengths: string[]
  concerns: string[]
  skillAverages: Record<string, number>
  narrative: string
  suggestedNextStep: string
  provider: string
}

export interface CopilotResult {
  interpretedIntent: string
  candidateName?: string
  candidateId?: string
  requiredSkills: string[]
  windowStart: string
  windowEnd: string
  proposedSlots: MatchedSlot[]
  bookedInterview?: Interview
  message: string
  provider: string
}
