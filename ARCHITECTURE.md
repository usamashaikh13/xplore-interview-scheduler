# Xplore — Architecture & Scale Design

*Written as a senior/staff-level architecture review of the current codebase, plus the roadmap
to take it from "demo on a laptop" to "handles a 5,000-person company's interview pipeline
without paging anyone at 2am."*

---

## 1. What's actually built today (ground truth, not aspiration)

Xplore is a modular monolith. That's the *right* choice at this stage — one deployable,
one datastore, one team. Splitting it into microservices now would trade real problems
(scale) for imaginary ones (distributed transactions, network partitions) before you need to.

```
┌─────────────────────────────────────────────────────────────────────┐
│  React SPA (Vite)                                                    │
│  HR console · Interviewer console · AI Copilot · Analytics           │
└───────────────────────────────┬───────────────────────────────────────┘
                                 │ HTTPS / JWT bearer
┌───────────────────────────────▼───────────────────────────────────────┐
│  Spring Boot API (single deployable)                                  │
│                                                                        │
│  CorrelationIdFilter → RateLimitFilter → JwtAuthFilter → Controllers  │
│                                                                        │
│  Services: Auth · Candidate · Slot · Interview · Waitlist ·           │
│            Analytics · Feedback · Calendar · Audit · AI (5 skills)    │
│                                                                        │
│  OutboxEvent (same DB txn) ──poll──▶ Kafka topics ──▶ EventConsumers  │
└───────────────────────────────┬───────────────────────────────────────┘
                                 │ JPA / Hibernate
                    ┌────────────▼────────────┐
                    │ Postgres (H2 in dev)     │
                    │ optimistic-locked slots  │
                    └──────────────────────────┘
```

Things already in place that most "demo" apps skip — worth being explicit about because
they're the actual hard parts of this domain:

| Concern | Implementation | File |
|---|---|---|
| No double-booked slot | `@Version` optimistic lock on `InterviewSlot` + unique constraint | `InterviewSlot.java` |
| One interview = one slot | Rejects `additionalSlotIds`, enforced server-side, not just UI | `InterviewDtos`, `InterviewService` |
| Safe client retries | `Idempotency-Key` header, replay returns `200` not a duplicate `201` | `InterviewController.schedule()` |
| No lost events on broker hiccup | Transactional outbox — event row commits with the booking row, a poller drains it to Kafka | `OutboxEvent`, `OutboxPublisher`, `OutboxService` |
| Abuse / retry storms | Token-bucket `RateLimitFilter`, 600 req/min/IP by default | `RateLimitFilter.java` |
| Cross-service request tracing | `CorrelationIdFilter` stamps every request/log line | `CorrelationIdFilter.java` |
| Compliance trail | Append-only `AuditLog` on every state-changing action | `AuditService`, `AuditLog` |
| Runs without Kafka/Postgres locally | `local` Spring profile → H2 + `LoggingEventPublisher` no-op | `application.yml` |
| AI without an API key | Every AI capability tries an LLM, falls back to deterministic heuristics | `AiService.java`, `OpenAiProvider.java` |

This list matters because it's the difference between "looks production-ready" and
*is* production-ready. Most of the hard-won correctness (no double booking, no lost
writes on broker failure, safe retries) is already done. The gaps are almost entirely
about **scale and operability**, not correctness — that's a good place to be.

---

## 2. The bug you hit, and why the architecture above explains it

"Book One Slot → no popup → Alice Chen still there" was not a frontend bug. The
backend process had crashed (`NoClassDefFoundError` during a previous shutdown,
then never restarted). The React app was still running against a dead API.

The click *did* work — `Book this slot` sets local state and opens the confirmation
dialog with zero network calls. But nothing was reachable to run the actual booking behind
it, and on a 15" laptop screen a toast notification in the corner is easy to miss when
you're focused on a modal that's still sitting open. I rebuilt the backend jar, restarted it,
reseeded data, and clicked through the exact flow in a real browser end-to-end (select
Priya Sharma → Find matching slots → Book this slot → confirm → booking succeeds, match
count drops 11→10). Screenshot-verified, not assumed.

**The actual architectural lesson**: a single-process backend has a single point of
failure by definition. Section 4 below (health checks, orchestration, multiple
instances) is what makes "the JVM died" a non-event instead of an outage.

---

## 3. Domain model — why it scales *conceptually* before it needs to scale *physically*

The core invariant of this whole system is one sentence: **a slot has at most one
interview, ever.** Everything else is built around protecting that invariant under
concurrency:

- `InterviewSlot.version` (optimistic lock) — two HRs racing to book the same slot,
  one gets a `409`, not a corrupted double-booking. This is *correct* at any scale;
  it doesn't need a distributed lock because Postgres row-level MVCC already gives you
  serializable-enough guarantees for a single row.
- The outbox pattern decouples "the booking is durable" from "Kafka is up." This is
  the single highest-leverage reliability decision in the codebase — keep it even
  after you introduce more services.

When you *do* need to scale past one Postgres primary, the sharding key falls out
of the domain for free: **`organizationId` / tenant**. Interview scheduling is
naturally partitionable by company — Company A's interviewers never compete for
Company B's slots. That's a much cleaner shard key than trying to hash on `slotId`
after the fact.

---

## 4. Scaling roadmap — staged, not speculative

Don't build for 1000x on day one. Build the seam so each stage is a config change,
not a rewrite.

### Stage 1 — "It's a real company now" (10s of thousands of interviews/month)
- **Run 2+ backend instances behind a load balancer.** The app is already stateless
  (JWT, no server sessions) — this is a deployment change, not a code change.
- **Externalize rate limiting.** `RateLimitFilter` today is in-memory per-instance;
  move the bucket to Redis (`INCR` + `EXPIRE`) so the limit is per-user/IP across
  the whole fleet, not per-pod.
- **Flyway instead of `ddl-auto: update`.** Fine for a demo, a liability the moment
  two engineers deploy schema changes in the same week.
- **Postgres read replica** for `GET /analytics/dashboard`, `GET /interviews`,
  `GET /candidates` — these are read-heavy and currently hit the primary. Route
  reads there via a `@Transactional(readOnly = true)` routing datasource.
- **Move the outbox poller to a proper CDC pipeline** (Debezium reading the WAL)
  once the poll interval (`OUTBOX_POLL_MS`) becomes a visible latency source. Same
  guarantee, no polling tax on the DB.

### Stage 2 — Multi-tenant SaaS (100s of companies, millions of slots)
- **Partition Postgres by `organizationId`** — either schema-per-tenant (simplest
  to reason about, fine to ~1000 tenants) or a sharded cluster (Citus/Aurora
  Limitless) once single-tenant data outgrows one shard.
- **Kafka topics keyed by `interviewerId`** (not random) so all events for one
  interviewer land on the same partition — this gives you ordering guarantees
  for free without a global lock, and lets consumer groups scale horizontally by
  adding partitions.
- **CQRS for analytics.** `AnalyticsService.dashboard()` currently does live
  aggregation queries across `Interview`/`Candidate`/`Feedback` on every request.
  Fine at today's volume; at scale, materialize it — a Kafka Streams job or a
  nightly batch into a columnar store (ClickHouse/Redshift) — so the hot OLTP
  path never competes with a VP running a hiring-funnel report.
- **Redis cache for slot availability.** `matchSlots()` is the single hottest
  read (every HR search hits it); cache "available slots per interviewer" with a
  short TTL, invalidate on `SLOT_BOOKED`/`SLOT_CANCELLED` events — the outbox
  already publishes exactly these events, so this is a new consumer, not new
  plumbing.

### Stage 3 — Enterprise / regulated customers
- **OIDC/SSO** (Okta, Azure AD, Google Workspace) replacing local
  email+password — enterprise buyers require this, and it removes the org's
  password-hash liability from your DB entirely.
- **Field-level encryption** for `Candidate.resumeText` and PII — it's the one
  column in this schema that's actually sensitive (it's freeform text that can
  contain anything: addresses, prior salary, health info incidentally
  mentioned).
- **Extract services when a team boundary demands it**, not before. The natural
  seams already exist in the code (`SlotService`/`InterviewService` vs.
  `AnalyticsService` vs. `AiService`) — this is intentionally structured so
  a strangler-fig extraction later doesn't require re-drawing the domain.
  Candidates for first extraction, in order: **Analytics** (different scaling
  profile — read-heavy, latency-tolerant) then **Notifications** (fan-out heavy,
  benefits from its own retry/DLQ policy) then **AI** (needs GPU/API-cost
  isolation and independent rate limits from the transactional path).

### Non-negotiables at every stage
- **Distributed tracing** (OpenTelemetry → Tempo/Jaeger). `CorrelationIdFilter`
  gives you log correlation today; tracing gives you the actual latency
  waterfall across services once there's more than one.
- **Circuit breakers around the AI provider call** (Resilience4j). Right now a
  slow OpenAI response is bounded by `AI_TIMEOUT_SECONDS` and falls back
  cleanly — good instinct, already implemented. As call volume grows, add a
  breaker so a degraded provider doesn't pile up threads.
- **Load-test the booking race on purpose.** The optimistic lock is only proven
  under actual concurrent load. A k6/Gatling script that fires 50 concurrent
  `POST /interviews` at the same `slotId` and asserts exactly one `201` and
  forty-nine `409`s belongs in CI, not just in your head.

---

## 5. Reliability & operability checklist for going live

- [ ] Health checks wired to the orchestrator (`/actuator/health` already exists — LB/k8s
      needs to actually use it as a liveness+readiness probe so a crashed instance like
      the one that caused today's bug is auto-restarted instead of silently dead)
- [ ] `JWT_SECRET`, `AI_API_KEY`, DB credentials in a secrets manager, not env vars in plaintext
- [ ] Structured JSON logs shipped to a central store (Loki/ELK), correlation ID
      already present as the join key
- [ ] Alert on: outbox backlog depth (`AnalyticsService` already surfaces
      `outbox.counts()` — wire it to a metric + alert), Kafka consumer lag, `409` rate
      on `/interviews` (spikes = UI bug or real contention worth knowing about)
- [ ] Runbook for "AI provider is down" — already a non-event functionally (heuristic
      fallback), but should page nobody and should be visible on a dashboard, not silent

---

## 6. Feature inventory (what's already shipped, so nobody rebuilds it by accident)

Beyond the original ask (slots, matching, one-slot-per-interview, JWT/RBAC, Kafka
events), the codebase already includes six substantial features, one of which *is*
the AI functionality:

1. **AI Copilot — 5 capabilities, LLM-optional** (`AiService`, `CopilotService`,
   `SkillGraph`): resume parsing into structured skills/experience, semantic
   match explanation ("why is this interviewer a good fit"), interview question
   generation calibrated to seniority, feedback/scorecard summarization into a
   hire/no-hire consensus, and natural-language scheduling ("book Priya with a
   Kafka expert next week"). Every one of these calls a real LLM if
   `AI_API_KEY` is set and silently degrades to a deterministic heuristic if not
   — so the product never breaks because a model API is down or unconfigured.
2. **Waitlist with auto-rebooking** (`WaitlistService`, `WaitlistBooker`,
   `WaitlistRebooker`): when no slot matches today, a candidate joins a waitlist;
   when an interviewer later publishes a matching slot or an existing interview
   is cancelled, the system automatically re-offers/books it — closing the loop
   without HR having to keep manually re-searching.
3. **Analytics dashboard** (`AnalyticsService`): funnel by candidate stage,
   per-interviewer utilization and average rating given, feedback coverage, and
   a **skill-gap detector** that flags when candidate demand for a skill
   outruns interviewer supply — actionable hiring-panel capacity planning, not
   just vanity counts.
4. **Structured interview feedback / scorecards** (`FeedbackService`,
   `InterviewFeedback`, `Recommendation`): per-skill ratings, strengths/concerns,
   weighted hire recommendation, feeding directly into the AI consensus summary.
5. **Calendar integration** (`CalendarService`): RFC-5545 `.ics` export per
   interview with a 15-minute reminder alarm, importable into Outlook/Google/Apple
   Calendar.
6. **Full audit + event trail** (`AuditLog`, `OutboxEvent`, Events & Audit tab):
   every state change is attributable to a user, and every domain event is
   durably recorded before it's published — this is what makes the outbox
   pattern in Section 3 possible.

Combined with idempotent booking, rate limiting, and correlation IDs, this is
meaningfully past "MVP" — the remaining work is almost entirely the scale-out
items in Section 4, not new product surface area.
