import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import type { VercelRequest, VercelResponse } from '@vercel/node'

export type Role = 'HR' | 'INTERVIEWER' | 'ADMIN'

export interface AuthUser {
  id: string
  email: string
  fullName: string
  role: Role
  skills: string[]
  yearsExperience: number
  department?: string | null
}

export interface JwtClaims {
  sub: string
  email: string
  role: Role
  name: string
}

const DEFAULT_DEV_SECRET = 'xplore-dev-secret-change-me-in-production-must-be-256-bits-long!!'

function jwtSecret(): string {
  return process.env.JWT_SECRET || DEFAULT_DEV_SECRET
}

export function signToken(user: AuthUser): { token: string; expiresInSeconds: number } {
  const expiresInSeconds = 86_400 // 24h
  const claims: JwtClaims = {
    sub: user.id,
    email: user.email,
    role: user.role,
    name: user.fullName,
  }
  const token = jwt.sign(claims, jwtSecret(), { expiresIn: expiresInSeconds })
  return { token, expiresInSeconds }
}

export function verifyToken(token: string): JwtClaims | null {
  try {
    return jwt.verify(token, jwtSecret()) as JwtClaims
  } catch {
    return null
  }
}

export async function hashPassword(password: string): Promise<string> {
  // Cost 10 matches Spring Security BCryptPasswordEncoder default ($2a$/$2b$)
  return bcrypt.hash(password, 10)
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  // Spring Security stores $2a$ which bcryptjs verifies directly
  return bcrypt.compare(password, hash)
}

export function getBearerClaims(req: VercelRequest): JwtClaims | null {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) return null
  return verifyToken(header.slice(7).trim())
}

export function requireAuth(
  req: VercelRequest,
  res: VercelResponse,
  roles?: Role[],
): JwtClaims | null {
  const claims = getBearerClaims(req)
  if (!claims) {
    res.status(401).json({
      title: 'Unauthorized',
      status: 401,
      detail: 'Missing or invalid authentication token',
      timestamp: new Date().toISOString(),
    })
    return null
  }
  if (roles && !roles.includes(claims.role)) {
    res.status(403).json({
      title: 'Forbidden',
      status: 403,
      detail: 'Access denied',
      timestamp: new Date().toISOString(),
    })
    return null
  }
  return claims
}
