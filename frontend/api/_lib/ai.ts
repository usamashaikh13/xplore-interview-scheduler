import { adjacentMatches, coverage, normalizeSkill, vocabulary } from './skillGraph.js'

const YEARS_RE = /(\d{1,2})\+?\s*(?:years|yrs|year)/i
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]+/
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/
const ROLE_RE = /^(?:role|target\s*role|title|position)?\s*:?\s*([A-Za-z][A-Za-z0-9\s/&+-]{2,50}(?:Engineer|Developer|Architect|Manager|Lead|Designer|Analyst|Recruiter|Scientist|Specialist))$/i

export function heuristicParseResume(text: string) {
  const lower = text.toLowerCase()
  const skills = vocabulary().filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(lower)
  })

  const yearsMatch = text.match(YEARS_RE)
  const yearsExperience = yearsMatch ? Math.min(50, Math.max(0, Number(yearsMatch[1]))) : null

  const emailMatch = text.match(EMAIL_RE)
  const phoneMatch = text.match(PHONE_RE)

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  let fullName: string | null = null
  if (lines.length && /^[A-Z][a-z]+(?:\s+[A-Z][a-z'-]+){1,2}$/.test(lines[0])) {
    fullName = lines[0]
  }
  let targetRole: string | null = null
  for (const line of lines.slice(0, 6)) {
    const m = line.match(ROLE_RE)
    if (m) {
      targetRole = m[1].trim()
      break
    }
  }

  const seniority =
    yearsExperience === null
      ? 'Mid-level'
      : yearsExperience >= 8
        ? 'Staff / Principal'
        : yearsExperience >= 5
          ? 'Senior'
          : yearsExperience >= 2
            ? 'Mid-level'
            : 'Junior'

  const summary = `Detected ${skills.length} skill(s)${yearsExperience !== null ? ` and ~${yearsExperience}y experience (${seniority})` : ''}${targetRole ? ` targeting ${targetRole}` : ''}.`

  return {
    fullName,
    email: emailMatch ? emailMatch[0] : null,
    phone: phoneMatch ? phoneMatch[0] : null,
    targetRole,
    skills,
    yearsExperience,
    seniority,
    summary,
    provider: 'heuristic-local',
    appliedToCandidate: false,
  }
}

export function heuristicExplainMatch(params: {
  candidateId: string
  slotId: string
  candidateName: string
  interviewerName: string
  candidateSkills: string[]
  interviewerSkills: string[]
  candidateExp: number
  interviewerExp: number
}) {
  const cSkills = params.candidateSkills.map(normalizeSkill)
  const iSkills = params.interviewerSkills.map(normalizeSkill)
  const iSet = new Set(iSkills)
  const exactOverlap = cSkills.filter((s) => iSet.has(s))
  const adj = adjacentMatches(cSkills, iSkills)
  const adjSet = new Set(adj)
  const uncoveredSkills = cSkills.filter((s) => !iSet.has(s) && !adjSet.has(s))
  const semCov = Math.round(coverage(cSkills, iSkills) * 100) / 100
  const expMargin = params.interviewerExp - params.candidateExp
  const confidence = Math.round(Math.min(0.99, Math.max(0.25, semCov * 0.78 + (expMargin >= 0 ? 0.18 : 0))) * 100) / 100

  const verdict: 'STRONG_MATCH' | 'VIABLE' | 'WEAK_MATCH' =
    semCov >= 0.7 && expMargin >= 0 ? 'STRONG_MATCH' : semCov >= 0.35 ? 'VIABLE' : 'WEAK_MATCH'

  const rationale = `${params.interviewerName} (${params.interviewerExp}y) covers ${exactOverlap.length} exact skill(s)${adj.length ? ` plus ${adj.length} adjacent (${adj.join(', ')})` : ''} for ${params.candidateName} (${params.candidateExp}y). Semantic coverage is ${Math.round(semCov * 100)}%.`

  return {
    candidateId: params.candidateId,
    slotId: params.slotId,
    candidateName: params.candidateName,
    interviewerName: params.interviewerName,
    exactOverlap,
    adjacentSkills: adj,
    uncoveredSkills,
    semanticCoverage: semCov,
    confidence,
    verdict,
    rationale,
    provider: 'heuristic-local',
  }
}

export function heuristicQuestions(params: {
  candidateId: string
  candidateName: string
  skills: string[]
  yearsExperience: number
  round: string
  count: number
}) {
  const pool = params.skills.length ? params.skills : ['system design', 'problem solving']
  const diff = params.yearsExperience >= 6 ? 'Senior' : params.yearsExperience >= 3 ? 'Mid-level' : 'Foundational'
  const templates = [
    (s: string) => ({
      skill: s,
      difficulty: diff,
      question: `Walk through the hardest production issue you debugged involving ${s}. What signals led you to the root cause?`,
      lookingFor: `Structured debugging, observability habits, and concrete trade-offs in ${s}.`,
    }),
    (s: string) => ({
      skill: s,
      difficulty: diff,
      question: `If you had to scale a ${s}-based component to 10x traffic tomorrow, what bottlenecks appear first and how would you redesign it?`,
      lookingFor: 'Capacity reasoning, bottleneck identification, and pragmatic migration steps.',
    }),
    (s: string) => ({
      skill: s,
      difficulty: 'Mid-level',
      question: `What is one common anti-pattern you avoid when reviewing PRs that use ${s}, and what do you recommend instead?`,
      lookingFor: 'Code quality instincts, mentoring clarity, and maintainability focus.',
    }),
  ]

  const questions = Array.from({ length: Math.min(10, Math.max(1, params.count)) }, (_, i) => {
    const s = pool[i % pool.length]
    return templates[i % templates.length](s)
  })

  return {
    candidateId: params.candidateId,
    candidateName: params.candidateName,
    round: params.round,
    questions,
    provider: 'heuristic-local',
  }
}

export function heuristicSummarizeCandidate(params: {
  candidateId: string
  candidateName: string
  feedbacks: Array<{
    overall_rating: number
    recommendation: string
    strengths: string | null
    concerns: string | null
    skill_ratings: Record<string, number>
  }>
}) {
  const { feedbacks } = params
  if (!feedbacks.length) {
    return {
      candidateId: params.candidateId,
      candidateName: params.candidateName,
      roundsCompleted: 0,
      averageRating: 0,
      consensusRecommendation: 'PENDING',
      strengths: [],
      concerns: [],
      skillAverages: {},
      narrative: `No interview scorecards filed yet for ${params.candidateName}. Schedule screening or technical rounds to unlock committee consensus.`,
      suggestedNextStep: 'Schedule initial screening or technical round.',
      provider: 'heuristic-local',
    }
  }

  const avg = Math.round((feedbacks.reduce((a, f) => a + f.overall_rating, 0) / feedbacks.length) * 10) / 10
  const weightMap: Record<string, number> = {
    STRONG_HIRE: 2,
    HIRE: 1,
    NO_HIRE: -1,
    STRONG_NO_HIRE: -2,
  }
  const avgWeight = feedbacks.reduce((a, f) => a + (weightMap[f.recommendation] ?? 0), 0) / feedbacks.length
  const consensusRecommendation =
    avgWeight >= 1.4 ? 'STRONG_HIRE' : avgWeight >= 0.4 ? 'HIRE' : avgWeight > -1.0 ? 'NO_HIRE' : 'STRONG_NO_HIRE'

  const skillSums = new Map<string, { sum: number; n: number }>()
  for (const f of feedbacks) {
    for (const [k, v] of Object.entries(f.skill_ratings || {})) {
      const cur = skillSums.get(k) ?? { sum: 0, n: 0 }
      skillSums.set(k, { sum: cur.sum + v, n: cur.n + 1 })
    }
  }
  const skillAverages: Record<string, number> = {}
  for (const [k, { sum, n }] of skillSums.entries()) {
    skillAverages[k] = Math.round((sum / n) * 10) / 10
  }

  const strengths = feedbacks.map((f) => f.strengths).filter((s): s is string => Boolean(s && s.trim()))
  const concerns = feedbacks.map((f) => f.concerns).filter((s): s is string => Boolean(s && s.trim()))

  const suggestedNextStep =
    consensusRecommendation === 'STRONG_HIRE' || consensusRecommendation === 'HIRE'
      ? feedbacks.length >= 2
        ? 'Eligible to extend offer or move to Hiring Manager wrap-up.'
        : 'Schedule one more round to satisfy the hiring gate.'
      : 'Review concerns with the hiring panel before proceeding.'

  return {
    candidateId: params.candidateId,
    candidateName: params.candidateName,
    roundsCompleted: feedbacks.length,
    averageRating: avg,
    consensusRecommendation,
    strengths,
    concerns,
    skillAverages,
    narrative: `Across ${feedbacks.length} completed round(s), ${params.candidateName} holds an average rating of ${avg}/5 with consensus ${consensusRecommendation.replace(/_/g, ' ')}.`,
    suggestedNextStep,
    provider: 'heuristic-local',
  }
}

export function interpretCopilotPrompt(
  prompt: string,
  candidates: Array<{ id: string; full_name: string; skills: string[] }>,
) {
  const lower = prompt.toLowerCase()
  const round = lower.includes('screen')
    ? 'SCREENING'
    : lower.includes('hr') || lower.includes('people') || lower.includes('culture')
      ? 'HR_ROUND'
      : lower.includes('system design') || lower.includes('architecture')
        ? 'SYSTEM_DESIGN'
        : lower.includes('hiring manager') || lower.includes('manager')
          ? 'HIRING_MANAGER'
          : 'TECHNICAL'

  const matched = candidates.find((c) => {
    const full = c.full_name.toLowerCase()
    const first = full.split(' ')[0]
    return lower.includes(full) || (first.length >= 3 && lower.includes(first))
  })

  const skills = vocabulary().filter((s) => {
    const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(lower)
  })

  const now = Date.now()
  const windowStart = new Date(now).toISOString()
  const days = lower.includes('tomorrow') ? 2 : lower.includes('today') ? 1 : lower.includes('next week') ? 14 : lower.includes('month') ? 30 : 14
  const windowEnd = new Date(now + days * 86_400_000).toISOString()

  return {
    round,
    candidateId: matched?.id ?? null,
    candidateName: matched?.full_name ?? null,
    skills,
    windowStart,
    windowEnd,
    interpreted: matched
      ? `Find ${round.replace(/_/g, ' ')} slots for ${matched.full_name} within ${days} days${skills.length ? ` focusing on ${skills.join(', ')}` : ''}.`
      : `Could not identify an active candidate in "${prompt}". Try naming a candidate (e.g., "Find technical slots for Maya this week").`,
  }
}
