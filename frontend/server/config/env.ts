export interface ServerConfig {
  databaseUrl: string
  databaseCaCert?: string
  jwtSecret: string
  jwtIssuer: string
  jwtAudience: string
  demoMode: boolean
  cronSecret?: string
  openaiApiKey?: string
  openaiModel: string
  minRoundsForHire: number
  isProduction: boolean
}

let cached: ServerConfig | null = null

export function getConfig(): ServerConfig {
  if (cached) return cached

  const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production'
  const databaseUrl = process.env.DATABASE_URL?.trim() || ''
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required')
  }

  // SEC-02: Never fall back to a hardcoded secret in production.
  const jwtSecret = process.env.JWT_SECRET?.trim() || ''
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET environment variable is required and must be at least 32 characters')
  }

  cached = {
    databaseUrl,
    databaseCaCert: process.env.DATABASE_CA_CERT?.trim() || undefined,
    jwtSecret,
    jwtIssuer: process.env.JWT_ISSUER?.trim() || 'xplore-api',
    jwtAudience: process.env.JWT_AUDIENCE?.trim() || 'xplore-web',
    // SEC-01: Privileged public registration only enabled when DEMO_MODE is explicitly true.
    demoMode: process.env.DEMO_MODE === 'true',
    cronSecret: process.env.CRON_SECRET?.trim() || undefined,
    openaiApiKey: process.env.OPENAI_API_KEY?.trim() || undefined,
    openaiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    minRoundsForHire: Math.max(1, Number(process.env.MIN_ROUNDS_FOR_HIRE || 2)),
    isProduction,
  }
  return cached
}
