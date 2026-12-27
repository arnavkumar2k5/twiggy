# Twiggy Genie — Deployment Guide

> **Note:** No live public deployment has been executed from this local workspace because the folder is not connected to a Git repository and neither the `vercel` nor `render` CLI/credentials are configured. Use this blueprint once you push to GitHub/GitLab and connect your accounts.

## Architecture

- **Frontend (`apps/web`)** → Vercel (Next.js 15 App Router + same-origin HttpOnly cookie BFF)
- **Commerce API (`services/commerce-api`)** → Render Web Service (uses `$PORT`, binds `0.0.0.0`, `/health`)
- **MCP Server (`services/mcp-server`)** → Render Web Service (uses `$PORT`, binds `0.0.0.0`, `/health` and `/mcp`)
- **Database** → Existing Neon PostgreSQL (pooled `DATABASE_URL` + unpooled `DIRECT_URL`)

## Deployment Steps

1. **Initialize Git & push to GitHub** (verify `.env` is ignored via `.gitignore` — never commit secrets).
2. **Apply pending migrations safely (if any):**
   ```bash
   pnpm db:migrate:deploy
   ```
3. **Deploy backend services on Render** using [render.yaml](file:///c:/Users/Arnav%20Kumar/Desktop/Twiggy/render.yaml):
   - Set shared secrets in Render Dashboard: `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET` (**identical** on both services), `GEMINI_API_KEY` (Commerce API only).
   - After `twiggy-genie-mcp` deploys, copy its HTTPS URL + `/mcp` into `twiggy-genie-commerce-api`'s `MCP_SERVER_URL`.
   - Keep `ENABLE_EVAL_ENDPOINT=false` in production.
4. **Deploy frontend on Vercel** (Root Directory: `apps/web`):
   - Set server-side env var `COMMERCE_API_URL` to the deployed Commerce API HTTPS origin (never prefix secrets with `NEXT_PUBLIC_`).
   - Do **not** set `GEMINI_API_KEY`, `JWT_SECRET`, or `DATABASE_URL` on Vercel.
5. **Verify public deployment:**
   - `GET <mcp-url>/health` → `200 ok`
   - `GET <api-url>/health` → `200 ok`
   - Unauthenticated `GET <web-url>/` → `307 /login`
   - Full user flow: signup → login → profile preferences → streaming Genie chat → cart → preview → explicit confirmation → track order → logout.
