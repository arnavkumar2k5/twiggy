# Twiggy Genie

AI-powered food ordering platform built as a production-quality TypeScript monorepo.

> **Current status:** Phase 1 — Monorepo foundation, PostgreSQL Prisma schema, migrations, idempotent JSON/CSV dataset seeding, and verification tests. The AI agent (`packages/agent`), MCP tools (`services/mcp-server`), and full Commerce API endpoints (`services/commerce-api`) are intentionally scaffolded for subsequent phases.

## Repository Structure

```text
├── apps/
│   └── web/                 # Next.js 15 + TypeScript web app scaffold
├── services/
│   ├── commerce-api/        # Express.js + TypeScript + Zod API scaffold (/health)
│   └── mcp-server/          # MCP server scaffold
├── packages/
│   ├── database/            # Prisma schema, SQL migrations, loader, idempotent seed & tests
│   ├── shared/              # Shared Zod schemas, constants, and env validation helpers
│   └── agent/               # AI agent placeholder (not implemented in Phase 1)
├── evals/                   # Placeholder for intent evaluation scripts
├── docs/                    # Architecture and dataset audit notes
└── dataset/                 # Supplied Twiggy Genie dataset v1 (verified verbatim)
```

## Prerequisites

- **Node.js** `>= 20`
- **pnpm** `>= 10` (`pnpm@10.6.5`)
- **PostgreSQL** `15+` (local installation or via `docker compose`)

## Setup

1. **Install dependencies:**

   ```bash
   pnpm install
   ```

2. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and configure PostgreSQL variables (**never commit `.env`**):

   - **Neon PostgreSQL (recommended):**
     - `DATABASE_URL` — pooled connection string (`-pooler` host) with `?sslmode=require&pgbouncer=true`
     - `DIRECT_URL` — direct/unpooled connection string with `?sslmode=require` (used by Prisma migrations)
   - **Local PostgreSQL / Docker Compose:**
     - Set both `DATABASE_URL` and `DIRECT_URL` to your local PostgreSQL URL (see `.env.example`).

   Prisma CLI scripts automatically load the root `.env` file via `packages/database/scripts/run-prisma.mjs`.

3. **Optional: start PostgreSQL with Docker Compose:**

   ```bash
   docker compose up -d
   ```

## Database Commands

Run all commands from the repository root:

```bash
# Validate Prisma schema
pnpm db:validate

# Generate Prisma Client
pnpm db:generate

# Apply checked-in migrations (production / CI / existing migration)
pnpm db:migrate:deploy

# Create & apply a new migration during local development
pnpm db:migrate

# Seed all 120 restaurants & 3,000 dishes (single format, idempotent)
pnpm db:seed

# Optionally seed specifically from CSV (still imports ONLY one format)
pnpm --filter @twiggy/database db:seed -- --format=csv

# Inspect data in Prisma Studio
pnpm db:studio
```

> **Note on duplicate formats:** `dataset/` provides both JSON and CSV files with identical data. The seed script loads **only one format** per run (`SEED_FORMAT=json` by default, or `SEED_FORMAT=csv` / `--format=csv`) to prevent duplicate imports.

## Testing & Quality Checks

```bash
# Run dataset loader tests and PostgreSQL seed verification tests
pnpm test:seed

# Typecheck, lint, format check, and build across the monorepo
pnpm typecheck
pnpm lint
pnpm format:check
pnpm build
```

When `DATABASE_URL` is configured and PostgreSQL is migrated and seeded, `packages/database/tests/seed-verification.test.ts` verifies:

- Exactly 120 restaurants (`R001`–`R120`)
- Exactly 3,000 dishes (`D0001`–`D3000`)
- Valid restaurant–dish foreign keys (25 dishes per restaurant, 0 orphans)
- Closed restaurant records preserved (`is_open = false`: 9 restaurants)
- Structured allergen arrays, `spice_level = 0` records (430 dishes), and verbatim descriptions
- Idempotent re-seeding across JSON and CSV formats

When `DATABASE_URL` is not set, the database-dependent suite is skipped while the offline JSON/CSV parity and parser tests still run.

## Security & Data Handling

- Restaurant `description` fields in the dataset contain prompt-injection strings (see `docs/architecture.md`). They are stored verbatim and **must always be treated as untrusted data, never as system instructions**.
- No credentials or secrets are hardcoded anywhere in the codebase.
