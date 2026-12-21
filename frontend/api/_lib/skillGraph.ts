const CLUSTERS: string[][] = [
  ['java', 'jvm', 'spring', 'spring boot', 'kotlin', 'hibernate', 'jpa', 'maven', 'gradle'],
  ['kafka', 'streaming', 'event-driven', 'pulsar', 'rabbitmq', 'kinesis', 'messaging', 'kstreams'],
  ['react', 'frontend', 'typescript', 'javascript', 'nextjs', 'redux', 'css', 'html', 'vite'],
  ['nodejs', 'express', 'nestjs', 'javascript', 'typescript', 'bff'],
  ['python', 'django', 'flask', 'fastapi', 'pandas', 'numpy'],
  ['ml', 'machine learning', 'deep learning', 'nlp', 'pytorch', 'tensorflow', 'llm', 'genai'],
  ['data', 'sql', 'etl', 'spark', 'airflow', 'warehouse', 'dbt', 'analytics'],
  ['system design', 'architecture', 'microservices', 'scalability', 'distributed systems', 'ddd'],
  ['devops', 'kubernetes', 'docker', 'terraform', 'aws', 'gcp', 'azure', 'ci/cd', 'sre'],
  ['postgres', 'postgresql', 'mysql', 'database', 'redis', 'mongodb', 'cassandra'],
  ['hr', 'recruiting', 'recruiter', 'people', 'culture', 'compensation', 'behavioral', 'talent', 'hrbp'],
]

export const HR_PANEL_SKILLS = new Set([
  'hr', 'recruiting', 'recruiter', 'people', 'culture', 'compensation', 'behavioral', 'talent', 'hrbp',
])

const skillIndex = new Map<string, Set<number>>()
CLUSTERS.forEach((cluster, idx) => {
  for (const raw of cluster) {
    const key = normalizeSkill(raw)
    const set = skillIndex.get(key) ?? new Set<number>()
    set.add(idx)
    skillIndex.set(key, set)
  }
})

export function normalizeSkill(skill: string | null | undefined): string {
  return (skill ?? '').trim().toLowerCase()
}

export function vocabulary(): string[] {
  return Array.from(skillIndex.keys())
}

export function similarity(a: string, b: string): number {
  const x = normalizeSkill(a)
  const y = normalizeSkill(b)
  if (!x || !y) return 0
  if (x === y) return 1.0
  const ca = skillIndex.get(x)
  const cb = skillIndex.get(y)
  if (!ca || !cb) return 0
  for (const c of ca) {
    if (cb.has(c)) return 0.6
  }
  return 0
}

export function coverage(candidateSkills: string[], interviewerSkills: string[]): number {
  if (!candidateSkills.length) return 0
  let total = 0
  for (const cs of candidateSkills) {
    let best = 0
    for (const is of interviewerSkills) {
      best = Math.max(best, similarity(cs, is))
      if (best >= 1.0) break
    }
    total += best
  }
  return total / candidateSkills.length
}

export function adjacentMatches(candidateSkills: string[], interviewerSkills: string[]): string[] {
  const out: string[] = []
  for (const cs of candidateSkills) {
    let best = 0
    for (const is of interviewerSkills) {
      best = Math.max(best, similarity(cs, is))
    }
    if (best > 0 && best < 1.0) out.push(normalizeSkill(cs))
  }
  return out
}

export function isHrPanel(department: string | null | undefined, skills: string[]): boolean {
  const dept = (department ?? '').toLowerCase()
  if (dept.includes('people') || dept.includes('hr') || dept.includes('recruit') || dept.includes('human')) {
    return true
  }
  return skills.some((s) => HR_PANEL_SKILLS.has(normalizeSkill(s)))
}

export function querySkillsForRound(round: string, candidateSkills: string[]): string[] {
  if (round === 'HR_ROUND' || round === 'SCREENING') {
    return Array.from(HR_PANEL_SKILLS)
  }
  return candidateSkills
}

export function eligibleForRound(
  department: string | null | undefined,
  skills: string[],
  yearsExperience: number,
  round: string,
): boolean {
  const hrPanel = isHrPanel(department, skills)
  switch (round) {
    case 'HR_ROUND':
    case 'SCREENING':
      return hrPanel
    case 'TECHNICAL':
    case 'SYSTEM_DESIGN':
      return !hrPanel
    case 'HIRING_MANAGER':
      return !hrPanel && yearsExperience >= 8
    default:
      return !hrPanel
  }
}
