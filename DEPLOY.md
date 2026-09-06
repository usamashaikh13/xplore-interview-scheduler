# Deploying Xplore

Xplore is a **split deployment**: React on Vercel, Spring Boot + Postgres elsewhere.

Vercel cannot run the Java backend, Kafka, or a persistent Postgres instance. That is by design — use Vercel for the UI and a container host for the API.

---

## Architecture on Vercel + Render

```text
┌─────────────────────┐         HTTPS          ┌──────────────────────────┐
│  Vercel (frontend)  │  ───────────────────▶  │  Render / Railway / Fly  │
│  React static SPA   │      VITE_API_URL      │  Spring Boot + Postgres  │
└─────────────────────┘                        │  KAFKA_ENABLED=false     │
                                               └──────────────────────────┘
```

---

## Step 1 — Backend (Render recommended)

1. Create a **PostgreSQL** database on Render (free tier works for demos).
2. Create a **Web Service** from the `backend/` folder (Dockerfile) or use:
   - **Build:** `cd backend && mvn -DskipTests package`
   - **Start:** `java -jar target/xplore-interview-scheduler-1.0.0.jar`
3. Set environment variables:

| Variable | Value |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `docker` (or omit Kafka profile) |
| `KAFKA_ENABLED` | `false` |
| `DB_URL` | JDBC URL from Render Postgres |
| `DB_USER` / `DB_PASSWORD` | From Render Postgres |
| `JWT_SECRET` | Long random string (32+ chars) |
| `CORS_ORIGINS` | `https://your-app.vercel.app` |

4. Note the public URL, e.g. `https://xplore-api.onrender.com`

> **Kafka on Render:** not supported in-app. Set `KAFKA_ENABLED=false` — booking, matching, AI, and the outbox still work; events log locally until you add Confluent/Upstash later.

---

## Step 2 — Frontend (Vercel)

### Option A — Vercel dashboard

1. Import the GitHub repo: https://github.com/usamashaikh13/xplore-interview-scheduler
2. Set **Root Directory** → `frontend`
3. Framework preset: **Vite**
4. Build command: `npm run build`
5. Output directory: `dist`
6. Environment variable:

| Name | Value |
|---|---|
| `VITE_API_URL` | `https://xplore-api.onrender.com` (your backend URL, no trailing slash) |

7. Deploy

### Option B — Vercel CLI

```bash
cd frontend
npm install
vercel
# When prompted, set VITE_API_URL to your backend URL in the Vercel project settings
vercel --prod
```

---

## Step 3 — Wire CORS

After Vercel gives you a URL (e.g. `https://xplore-interview-scheduler.vercel.app`), add it to the backend:

```bash
CORS_ORIGINS=https://xplore-interview-scheduler.vercel.app,https://your-custom-domain.com
```

Redeploy the backend.

---

## Verify

1. Open the Vercel URL → login page loads
2. Sign in as `hr@xplore.com` / `Password123!` (seeded on first boot)
3. Network tab: API calls go to your Render URL, not `localhost`
4. `GET https://your-api.onrender.com/actuator/health` → `{"status":"UP"}`

---

## What runs where

| Component | Vercel | Render / Railway |
|---|---|---|
| React UI | ✅ | — |
| Spring Boot API | ❌ | ✅ |
| PostgreSQL | ❌ | ✅ |
| Kafka | ❌ | Use external broker or disable |
| H2 in-memory | ❌ | ❌ (use Postgres in prod) |

---

## Custom domain (optional)

- **Vercel:** Project → Settings → Domains
- **Render:** Service → Settings → Custom Domain
- Update `CORS_ORIGINS` and `VITE_API_URL` to match
