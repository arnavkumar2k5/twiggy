# Twiggy Genie — Deployment Guide

## Deployed Architecture

| Component                                  | Platform             | Live URL                                            | Notes                                                                                                                  |
| ------------------------------------------ | -------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Frontend (`apps/web`)**                  | Vercel               | https://twiggy-umber.vercel.app                     | Next.js 15 App Router + same-origin `HttpOnly` cookie BFF (`/api/auth/*`, `/api/agent/chat/stream`, `/api/[...path]`). |
| **Commerce API (`services/commerce-api`)** | Render (Web Service) | https://twiggy-genie-commerce-api-crax.onrender.com | Binds `0.0.0.0:$PORT`, health check `/health`, runs Genie agent + Gemini + REST APIs + startup simulator catch-up.     |
| **MCP Server (`services/mcp-server`)**     | Render (Web Service) | https://twiggy-genie-mcp-sblu.onrender.com/mcp      | Binds `0.0.0.0:$PORT`, health check `/health`, Streamable HTTP endpoint `/mcp`.                                        |
| **Database**                               | Neon PostgreSQL      | _(Neon Dashboard)_                                  | Pooled `DATABASE_URL` (`-pooler` + `?sslmode=require&pgbouncer=true`) + unpooled `DIRECT_URL` for Prisma migrations.   |

The repository is hosted publicly on GitHub at `https://github.com/arnavkumar2k5/twiggy` (`main` branch). Backend service definitions live in [render.yaml](../render.yaml).

## Required Environment Variables

### Render — `twiggy-genie-mcp`

- `NODE_ENV=production`
- `MCP_HOST=0.0.0.0`
- `DATABASE_URL` _(secret, pooled Neon URL)_
- `DIRECT_URL` _(secret, unpooled Neon URL)_
- `JWT_SECRET` _(secret, must match `twiggy-genie-commerce-api` exactly)_
- `MCP_ALLOWED_ORIGINS` _(comma-separated browser origins if browser MCP clients connect; empty otherwise)_
- `ORDER_CONFIRMATION_TTL_SECONDS=300`
- `HIGH_VALUE_ORDER_THRESHOLD_INR=2000`
- `ORDER_SIMULATOR_STEP_MS=15000` _(set to `0` to disable automatic elapsed-time progression)_
- `RATE_LIMIT_WINDOW_MS=60000`
- `RATE_LIMIT_MAX_REQUESTS=180`

### Render — `twiggy-genie-commerce-api`

- `NODE_ENV=production`
- `DATABASE_URL` _(secret, pooled Neon URL)_
- `DIRECT_URL` _(secret, unpooled Neon URL)_
- `JWT_SECRET` _(secret, identical to `twiggy-genie-mcp`)_
- `GEMINI_API_KEY` _(secret, server-side ONLY)_
- `GEMINI_MODEL=gemini-3.5-flash-lite`
- `MCP_SERVER_URL=https://twiggy-genie-mcp-sblu.onrender.com/mcp`
- `AGENT_MAX_ITERATIONS=12`
- `ENABLE_EVAL_ENDPOINT=false` _(set to `true` only when external evaluators need `POST /api/eval/token`)_
- `CORS_ALLOWED_ORIGINS` _(leave empty when accessed strictly through Vercel BFF)_
- `ORDER_CONFIRMATION_TTL_SECONDS=300`
- `HIGH_VALUE_ORDER_THRESHOLD_INR=2000`
- `ORDER_SIMULATOR_STEP_MS=15000` _(set explicitly in Render dashboard as well as `render.yaml`)_
- `RATE_LIMIT_WINDOW_MS=60000`
- `RATE_LIMIT_MAX_REQUESTS=120`

### Vercel — `apps/web`

- Root Directory: `apps/web`
- `COMMERCE_API_URL=https://twiggy-genie-commerce-api-crax.onrender.com` _(server-side ONLY — do not prefix with `NEXT_PUBLIC_`)_
- Do **not** configure `GEMINI_API_KEY`, `JWT_SECRET`, or `DATABASE_URL` on Vercel.

## Database Migrations & Seeding

```bash
pnpm db:migrate:deploy
pnpm db:seed
```

Both commands load `.env` safely via `packages/database/scripts/run-prisma.mjs` and are safe to run idempotently (`SEED_FORMAT=json` by default; never imports both JSON and CSV).

## Post-Deploy Verification Checklist

1. `GET https://twiggy-genie-mcp-sblu.onrender.com/health` → `200 OK`
2. `GET https://twiggy-genie-commerce-api-crax.onrender.com/health` → `200 OK`
3. Unauthenticated `GET https://twiggy-umber.vercel.app/` → redirects to `/login`
4. Verify Render startup log on `twiggy-genie-commerce-api` prints `orderSimulator=enabled:15000ms` (or your configured value).
5. End-to-end flow: signup → login → profile preferences → streaming Genie chat → cart → preview → UI cart mutation invalidation → fresh preview → explicit confirmation → Track Order page → simulated status progression & ETA countdown → logout.

## Free-Tier Operational Notes

- Render free web services sleep when idle; the first request after sleep incurs cold-start latency.
- The DB-backed order simulator (`syncSimulatedOrderStatus`) handles sleeps and restarts gracefully by computing elapsed progress from `Order.placedAt` on startup, reads, and cancels.
- Gemini Free Tier enforces strict RPM quotas (~15 RPM), which can return `429 RESOURCE_EXHAUSTED` under burst traffic.
