# Xplore

### Event-driven interview scheduling that treats concurrency as a first-class problem

[![Java](https://img.shields.io/badge/Java-17-ED8B00?logo=openjdk&logoColor=white)](./backend)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.2-6DB33F?logo=springboot&logoColor=white)](./backend)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](./frontend)
[![Kafka](https://img.shields.io/badge/Kafka-event%20driven-231F20?logo=apachekafka&logoColor=white)](./ARCHITECTURE.md)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Xplore is a production-shaped reference system for **matching candidates to interviewer slots** —
by skill overlap, seniority, and availability — with hard guarantees around the one invariant that
matters in this domain:

> **One interview books exactly one slot. A slot is never double-booked.**

Built as a modular monolith on **Spring Boot + Kafka + React**, with an AI scheduling copilot,
transactional outbox, optimistic locking, idempotent APIs, waitlist auto-rebooking, analytics,
and a full audit trail.

**Start here:** [Architecture & scale roadmap →](./ARCHITECTURE.md)

---

## Why this repo exists

Most interview-scheduling demos stop at a CRUD form. Xplore is meant to be something you can
**study, fork, and steal patterns from** — especially if you're learning how real systems protect
correctness under concurrency:

| Pattern | Where it lives | Why it matters |
|---|---|---|
| Optimistic locking | `InterviewSlot.@Version` | Two HRs racing → one `409`, never two bookings |
| One-slot rule | `InterviewService` + unit test | Enforced server-side, not just in the UI |
| Transactional outbox | `OutboxEvent` + poller | Booking survives a Kafka outage |
| Idempotent writes | `Idempotency-Key` header | Safe client retries without duplicates |
| Semantic skill graph | `SkillGraph` | Adjacent skills score without a vector DB |
| LLM + heuristic fallback | `AiService` / `OpenAiProvider` | Product never breaks when the model is down |

---

## Screenshots of the mental model

```text
┌──────────────┐     JWT + RBAC      ┌────────────────────────────────┐
│  React SPA   │ ───────────────────▶│  Spring Boot API               │
│  HR / Intv.  │                     │  Match · Book · Waitlist · AI  │
└──────────────┘                     └───────────────┬────────────────┘
                                                     │ same DB txn
                                        ┌────────────▼────────────┐
                                        │  Postgres + Outbox      │
                                        └────────────┬────────────┘
                                                     │ drain
                                        ┌────────────▼────────────┐
                                        │  Kafka topics           │
                                        │  slot · interview ·     │
                                        │  notification · audit   │
                                        └─────────────────────────┘
```

---

## Feature map

### Core scheduling
- Interviewers publish availability slots
- HR matches by **exact skill overlap**, **semantic coverage**, and **seniority fit**
- **One interview = one slot** (multi-slot requests return `409`)
- Double-booking prevention via optimistic lock + DB uniqueness
- Reschedule / cancel with slot release back to the pool
- JWT auth + roles: `HR`, `INTERVIEWER`, `ADMIN`

### Six extras that make it feel real
| # | Feature | What you get |
|---|---|---|
| 1 | **AI Copilot** | Resume parse · match explain · question gen · feedback summary · NL booking |
| 2 | **Waitlist** | Auto-offer / rebook when a matching slot opens |
| 3 | **Analytics** | Funnel, interviewer load, feedback coverage, skill-gap detector |
| 4 | **Scorecards** | Per-skill ratings + weighted hire recommendation |
| 5 | **Calendar** | RFC-5545 `.ics` invites (Outlook / Google / Apple) |
| 6 | **Audit + events** | Attributable trail + durable outbox event history |

AI runs on heuristics by default. Set `AI_API_KEY` to plug in any OpenAI-compatible model.

---

## Quick start

### Option A — Docker (full stack)

```bash
git clone https://github.com/<your-user>/xplore-interview-scheduler.git
cd xplore-interview-scheduler
docker compose up --build
```

| Surface | URL |
|---|---|
| UI | http://localhost:3000 |
| API | http://localhost:8080 |
| Swagger | http://localhost:8080/swagger-ui.html |
| Health | http://localhost:8080/actuator/health |

### Option B — Local (no Kafka / Postgres)

```bash
# Terminal 1 — backend on H2, Kafka disabled
cd backend
SPRING_PROFILES_ACTIVE=local SERVER_PORT=18080 mvn spring-boot:run

# Terminal 2 — frontend (proxies /api → :18080)
cd frontend
npm install
npm run dev
```

Open http://127.0.0.1:5173 (or the port Vite prints).

### Demo accounts

Password for all: **`Password123!`**

| Email | Role | Skills |
|---|---|---|
| `hr@xplore.com` | HR | — |
| `alice@xplore.com` | Interviewer | Java, Spring, Kafka, System Design |
| `bob@xplore.com` | Interviewer | React, TypeScript, Node |
| `carol@xplore.com` | Interviewer | Python, ML, Data |
| `dana@xplore.com` | Interviewer | HR, recruiting, People Ops |

Optional seed script (after login works):

```bash
python3 scripts/seed_and_verify.py
```

---

## Walkthrough (2 minutes)

1. Sign in as **Alice** → publish a few slots
2. Sign out → sign in as **HR**
3. **Match & book** → pick a candidate → *Find matching slots*
4. Click **Book this slot** → confirm → watch the slot disappear from matches
5. Try **Why this match?** for an AI rationale
6. Open **AI copilot** → try: `Book Priya with a Kafka expert next week`
7. Check **Analytics** and **Events & audit** for the outbox trail

Deliberately send two `slotId`s on schedule — API returns **409**:
*"One interview cannot book two slots."*

---

## Project layout

```text
xplore/
├── ARCHITECTURE.md          # Staff-level design + scale roadmap
├── docker-compose.yml       # Postgres · Kafka · Zookeeper · API · UI
├── backend/                 # Spring Boot 3.2 / Java 17
│   └── src/main/java/com/xplore/
│       ├── ai/              # Copilot, skill graph, OpenAI provider
│       ├── domain/          # Entities + invariants
│       ├── kafka/           # Outbox publisher + consumers
│       ├── service/         # Booking, waitlist, analytics, feedback
│       └── web/             # REST + filters (rate limit, correlation)
├── frontend/                # React + Vite + TypeScript
│   └── src/pages/hr/        # Match, waitlist, analytics, copilot…
├── deploy/k8s/              # Sample Kubernetes manifests
└── scripts/                 # Seed + verify helpers
```

---

## Core API (excerpt)

| Method | Path | Who | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/login` | public | JWT login |
| `POST` | `/api/v1/slots` | Interviewer | Publish availability |
| `POST` | `/api/v1/slots/match` | HR | Rank slots by skill / experience |
| `POST` | `/api/v1/candidates` | HR | Create candidate |
| `POST` | `/api/v1/interviews` | HR | Schedule (single `slotId` only) |
| `POST` | `/api/v1/interviews/{id}/reschedule` | HR | Move to a new slot |
| `GET`  | `/api/v1/interviews/{id}/calendar.ics` | HR / Interviewer | Calendar invite |
| `POST` | `/api/v1/ai/copilot` | HR | Natural-language scheduling |
| `GET`  | `/api/v1/analytics/dashboard` | HR | Funnel + load + skill gaps |

Full surface: Swagger UI when the API is running.

### Kafka topics

- `xplore.slot.events`
- `xplore.interview.events`
- `xplore.notification.events`
- `xplore.feedback.events`
- `xplore.analytics.events`

---

## Configuration highlights

| Variable | Default | Notes |
|---|---|---|
| `SPRING_PROFILES_ACTIVE` | — | Use `local` for H2 + no Kafka |
| `JWT_SECRET` | dev placeholder | **Change in production** |
| `KAFKA_ENABLED` | `true` | Forced `false` on `local` profile |
| `AI_API_KEY` | empty | Empty → heuristic AI; set for real LLM |
| `AI_BASE_URL` | OpenAI | Any OpenAI-compatible endpoint |
| `CORS_ORIGINS` | localhost Vite ports | Comma-separated |

Copy [`.env.example`](./.env.example) when wiring Docker / CI.

---

## Deploy (Vercel + Render)

**Yes — but only the frontend on Vercel.** Spring Boot, Postgres, and Kafka need a separate host (Render, Railway, Fly.io).

Full guide: [`DEPLOY.md`](./DEPLOY.md)

| Service | Host | Notes |
|---|---|---|
| React UI | **Vercel** | Root dir `frontend`, set `VITE_API_URL` |
| Spring Boot API | **Render** | Docker or JAR, `KAFKA_ENABLED=false` |
| Postgres | **Render** | Managed database |

---

## Production notes

- Prefer **Flyway** over `ddl-auto=update`
- Managed Postgres + Kafka (MSK / Confluent)
- Secrets in a vault — never bake `JWT_SECRET` / `AI_API_KEY` into images
- Wire notification consumers to email / calendar providers
- Use `/actuator/health` for liveness + readiness probes
- Read the staged scale plan in [`ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## What to steal from this codebase

If you're building your own system, these are the highest-signal files:

1. [`InterviewService`](./backend/src/main/java/com/xplore/service/InterviewService.java) — booking + one-slot rule + idempotency
2. [`OutboxPublisher`](./backend/src/main/java/com/xplore/kafka/OutboxPublisher.java) — reliable events without 2PC
3. [`SkillGraph`](./backend/src/main/java/com/xplore/ai/SkillGraph.java) — lightweight semantic matching
4. [`AiService`](./backend/src/main/java/com/xplore/ai/AiService.java) — LLM with graceful degradation
5. [`ARCHITECTURE.md`](./ARCHITECTURE.md) — when *not* to split into microservices

---

## License

MIT — use it, fork it, ship it. Attribution appreciated but not required.

Built as a reference system for engineers who care about **correctness under concurrency**,
not just green happy-path demos.
