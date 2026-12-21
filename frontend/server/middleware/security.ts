import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import jwt from 'jsonwebtoken'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import type { ZodSchema } from 'zod'
import { getConfig } from '../config/env.js'
import { query } from '../db/pool.js'

export type Role = 'HR' | 'INTERVIEWER' | 'ADMIN'

export interface JwtClaims {
  sub: string
  jti: string
  email: string
  role: Role
  name: string
  iss: string
  aud: string
  exp: number
}

export const SESSION_COOKIE = 'xplore_session'

export function issueToken(user: { id: string; email: string; role: Role; fullName: string }) {
  const cfg = getConfig()
  const expiresInSeconds = 8 * 3600 // 8h short-lived session token
  const jti = randomUUID()
  const token = jwt.sign(
    {
      sub: user.id,
      jti,
      email: user.email,
      role: user.role,
      name: user.fullName,
    },
    cfg.jwtSecret,
    {
      algorithm: 'HS256',
      issuer: cfg.jwtIssuer,
      audience: cfg.jwtAudience,
      expiresIn: expiresInSeconds,
    },
  )
  return { token, jti, expiresInSeconds }
}

export function verifyJwt(token: string): JwtClaims | null {
  try {
    const cfg = getConfig()
    return jwt.verify(token, cfg.jwtSecret, {
      algorithms: ['HS256'],
      issuer: cfg.jwtIssuer,
      audience: cfg.jwtAudience,
    }) as JwtClaims
  } catch {
    return null
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10)
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash)
}

export function setSessionCookie(res: VercelResponse, token: string, maxAgeSeconds: number) {
  const cfg = getConfig()
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ]
  if (cfg.isProduction) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}

export function clearSessionCookie(res: VercelResponse) {
  const cfg = getConfig()
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ]
  if (cfg.isProduction) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}

function parseCookie(req: VercelRequest, name: string): string | null {
  const header = req.headers.cookie
  if (!header) return null
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim())
  }
  return null
}

export function extractToken(req: VercelRequest): { token: string | null; viaCookie: boolean } {
  const auth = req.headers.authorization
  if (auth && auth.startsWith('Bearer ')) {
    return { token: auth.slice(7).trim(), viaCookie: false }
  }
  const cookie = parseCookie(req, SESSION_COOKIE)
  if (cookie) return { token: cookie, viaCookie: true }
  return { token: null, viaCookie: false }
}

/**
 * SEC-02 / SEC-03 / SEC-04:
 * - Verifies HS256 JWT (issuer, audience, expiry)
 * - Checks CSRF same-origin when authenticating via cookie on state-changing methods
 * - Checks revocation list (revoked_tokens) AND active account flag
 * - Enforces optional RBAC roles
 */
export async function requireAuth(
  req: VercelRequest,
  res: VercelResponse,
  roles?: Role[],
): Promise<JwtClaims | null> {
  const { token, viaCookie } = extractToken(req)
  if (!token) {
    problem(res, 401, 'Unauthorized', 'Missing authentication token')
    return null
  }
  const claims = verifyJwt(token)
  if (!claims || !claims.sub || !claims.jti) {
    problem(res, 401, 'Unauthorized', 'Invalid or expired authentication token')
    return null
  }

  // CSRF check for cookie-based mutations
  const method = (req.method || 'GET').toUpperCase()
  if (viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const origin = req.headers.origin
    const host = req.headers.host
    if (origin && host) {
      try {
        const originHost = new URL(origin).host
        if (originHost !== host) {
          problem(res, 403, 'Forbidden', 'Cross-origin request rejected')
          return null
        }
      } catch {
        problem(res, 403, 'Forbidden', 'Invalid request origin')
        return null
      }
    }
  }

  // Check revocation + active user in a single lightweight query
  const rows = await query<{ active: boolean; revoked: boolean }>(
    `SELECT u.active,
            EXISTS(SELECT 1 FROM revoked_tokens rt WHERE rt.jti = $2) AS revoked
     FROM users u
     WHERE u.id = $1`,
    [claims.sub, claims.jti],
  )
  const state = rows[0]
  if (!state || !state.active || state.revoked) {
    problem(res, 401, 'Unauthorized', 'Session is no longer active')
    return null
  }

  if (roles && !roles.includes(claims.role)) {
    problem(res, 403, 'Forbidden', 'Insufficient permissions for this resource')
    return null
  }
  return claims
}

/**
 * BE-03: Shared Postgres-backed fixed-window rate limiter across all Vercel instances.
 */
export async function enforceRateLimit(
  req: VercelRequest,
  res: VercelResponse,
  keyPrefix: string,
  maxRequests: number,
  windowSeconds: number,
  identity?: string,
): Promise<boolean> {
  const ipRaw = req.headers['x-forwarded-for']
  const ip = (Array.isArray(ipRaw) ? ipRaw[0] : ipRaw || 'unknown').split(',')[0].trim()
  const bucketKey = `${keyPrefix}:${identity || ip}`

  const rows = await query<{ request_count: number; reset_sec: number }>(
    `INSERT INTO rate_limits (bucket_key, window_start, request_count)
     VALUES ($1, NOW(), 1)
     ON CONFLICT (bucket_key) DO UPDATE SET
       window_start = CASE
         WHEN rate_limits.window_start + ($2 || ' seconds')::interval < NOW() THEN NOW()
         ELSE rate_limits.window_start
       END,
       request_count = CASE
         WHEN rate_limits.window_start + ($2 || ' seconds')::interval < NOW() THEN 1
         ELSE rate_limits.request_count + 1
       END
     RETURNING request_count,
               GREATEST(1, EXTRACT(EPOCH FROM (window_start + ($2 || ' seconds')::interval - NOW())))::int AS reset_sec`,
    [bucketKey, windowSeconds],
  )
  const row = rows[0]
  const count = Number(row?.request_count ?? 1)
  res.setHeader('X-RateLimit-Limit', String(maxRequests))
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - count)))
  if (count > maxRequests) {
    res.setHeader('Retry-After', String(row?.reset_sec ?? windowSeconds))
    problem(res, 429, 'Too Many Requests', 'Rate limit exceeded. Please retry shortly.')
    return false
  }
  return true
}

export function validateBody<T>(schema: ZodSchema<T>, raw: unknown, res: VercelResponse): T | null {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const errors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const k = issue.path.join('.') || 'body'
      errors[k] = issue.message
    }
    res.status(400).json({
      title: 'Validation Error',
      status: 400,
      detail: 'Validation failed',
      errors,
      timestamp: new Date().toISOString(),
    })
    return null
  }
  return parsed.data
}

export function problem(
  res: VercelResponse,
  status: number,
  title: string,
  detail: string,
  correlationId?: string,
) {
  return res.status(status).json({
    title,
    status,
    detail,
    correlationId,
    timestamp: new Date().toISOString(),
  })
}

export function getCorrelationId(req: VercelRequest): string {
  const raw = req.headers['x-request-id']
  const val = Array.isArray(raw) ? raw[0] : raw
  return val && val.length <= 64 ? val : randomUUID()
}
