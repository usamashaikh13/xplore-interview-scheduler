# Xplore Interview Scheduler — Vercel Node.js Production Architecture

The live Vercel deployment runs as a **same-origin React/Vite SPA + modular TypeScript/Node.js Serverless API** backed by managed **Supabase PostgreSQL**. The original Java/Spring Boot/Kafka implementation remains intact under `backend/` as a reference / separately supported deployment profile.

## Environment Variables (Server-Only Secrets in Vercel)
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (automatically switched to Supabase Transaction Pooler port `6543`, `max: 1` for serverless). |
| `DATABASE_CA_CERT` | Optional PEM CA certificate to enable strict TLS verification (`rejectUnauthorized: true`). |
| `JWT_SECRET` | **Required** (min 32 chars). No hardcoded fallback exists. Used for HS256 JWTs with `iss=xplore-api`, `aud=xplore-web`. |
| `CRON_SECRET` | Required bearer token protecting `/api/v1/jobs/drain`. |
| `DEMO_MODE` | When explicitly set to `true`, enables public demo self-registration. Defaults to **closed** (invite-only via `POST /api/v1/invitations`). |
| `OPENAI_API_KEY` | Optional server-side LLM key. Deterministic grounded heuristics act as fallback. |
| `MIN_ROUNDS_FOR_HIRE` | Completed scorecard threshold before marking a candidate `HIRED` (default `2`). |

## Folder Structure
- `frontend/migrations/001_production_hardening.sql` — Versioned SQL migration (exclusion constraints, unique active slot, `invitations`, `idempotency_keys`, `rate_limits`, `event_deliveries`, `chat_*`, `revoked_tokens`, performance indexes).
- `frontend/server/config/env.ts` — Validated runtime configuration.
- `frontend/server/db/pool.ts` — Serverless PG pool, transactions, audit writer, `PENDING` transactional outbox writer, scoped idempotency reservation.
- `frontend/server/middleware/security.ts` — HS256 JWT + `HttpOnly; Secure; SameSite=Lax` cookies, CSRF origin check, revocation check, RBAC, shared DB rate limiter, Zod validation.
- `frontend/server/modules/interviews/booking.ts` — Single centralized transactional booking service with global lock ordering (`candidate → slots sorted by UUID → interview`).
- `frontend/server/jobs/outboxWorker.ts` — Bounded `FOR UPDATE SKIP LOCKED` durable outbox dispatcher with exponential backoff and dead-letter tracking.
- `frontend/server/modules/chat/chatService.ts` — Role-aware AI chatbot with confirmation proposals (`15m` expiry, atomic single-use, idempotent execution).
- `frontend/api/index.ts` — Thin Vercel serverless router.
- `frontend/src/features/chat/ChatDrawer.tsx` — Persistent chat panel in both `/hr` and `/interviewer`.
- `backend/` — Original Java/Spring Boot reference implementation.

## Running Tests
```bash
cd frontend
npx tsx server/tests/core.test.ts
npm run build
```

```bash
cd backend
mvn test
```
