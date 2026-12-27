# Twiggy Genie

AI-powered food ordering platform built as a `pnpm` + Turborepo TypeScript monorepo with a Next.js 15 web interface, Express Commerce API, remote Streamable HTTP MCP server, Google Gemini ordering agent, and PostgreSQL (Neon + Prisma ORM).

## Features

- **Authentication & dietary profiles:** bcrypt password hashing, JWT authentication, `veg` / `nonveg` / `jain` / `eggetarian` profiles, structured allergen arrays, city, default budget, delivery address/coordinates, and spice preferences (`PATCH /api/auth/me`).
- **Restaurant & menu APIs:** Filtering by city, cuisine, diet, price, minimum rating, and open/closed availability over the verbatim dataset (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `9` closed restaurants preserved).
- **Server-authoritative carts & orders:** Server-side pricing, dietary/allergen enforcement, Haversine ETA calculation (with documented fallback when coordinates are missing), single-use expiring confirmation IDs bound to user and cart snapshot, transactional synchronization between UI cart mutations and agent conversations, and mandatory extra confirmation above **₹2,000**.
- **Remote MCP server (`/mcp`):** Official `@modelcontextprotocol/sdk` Streamable HTTP transport exposing exactly **8** strict Zod-validated tools authenticated per request with Bearer JWTs and sharing the exact same business logic as the Commerce API.
- **Genie AI agent:** Google Gemini (`@google/genai`, default `gemini-3.5-flash-lite`) orchestrating MCP tools dynamically with multi-turn PostgreSQL conversation persistence, ambiguity clarification, coordinate sanitization, `restaurantId` pre-call validation, redundant preview reuse, and deterministic confirmation + prompt-injection guardrails outside the LLM.
- **Streaming web UI (G1):** Real Server-Sent Events (SSE) chat streaming (`POST /api/agent/chat/stream`), readable tool execution traces (distinguishing clean completion, recovered retries with warning, and unrecovered failures), zero-dependency streaming-safe Markdown rendering for assistant messages, live cart panel, order preview modal, post-order Track Order card, and `OrderDetailView` with 4s HTTP polling (while active and simulation is enabled) and live simulated/ETA countdown.
- **Voice & multilingual modes (`EN` / `HI` / `HINGLISH`):** Compact three-mode selector persisted per user in `localStorage`. `EN` (`en-IN`) and `HI` (`hi-IN`, Devanagari replies) use browser `SpeechRecognition`; `HINGLISH` (Roman-script replies) uses `MediaRecorder` with server-side Gemini audio transcription (`POST /api/agent/transcribe`, authenticated and proxied via the Next.js BFF). All recognized speech is placed in the editable input for manual review before clicking `Send` (never auto-sent). Optional `SpeechSynthesis` playback (`Listen` / `Stop` / `Voice on/off`, disabled by default) reads assistant replies aloud without raw Markdown or IDs.
- **Database-backed order simulator:** Elapsed-time lifecycle progression (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) persisted atomically in PostgreSQL from `Order.placedAt` with startup catch-up, a single background sweeper, and cancellation guards (configurable via `ORDER_SIMULATOR_STEP_MS`, default `15000` ms per stage / ~60s total; `0` disables automatic progression).

---

## Architecture & Technology Stack

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full Mermaid system diagram, ER diagram, MCP auth flow, confirmation lifecycle, safety invariants, and trade-offs.

- **Monorepo:** `pnpm` workspaces + Turborepo
- **Frontend (`apps/web`):** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS (same-origin `HttpOnly` cookie BFF)
- **Commerce API (`services/commerce-api`):** Express.js, TypeScript, Zod, bcrypt, JWT
- **MCP Server (`services/mcp-server`):** `@modelcontextprotocol/sdk`, Streamable HTTP (`/mcp`), Express, Zod
- **AI Agent (`packages/agent`):** `@google/genai`, MCP `StreamableHTTPClientTransport`, PostgreSQL conversation store
- **Database (`packages/database`):** PostgreSQL (Neon), Prisma ORM
- **Shared (`packages/shared`):** Zod schemas, constants, environment validation
- **Testing & Evals:** Vitest, Supertest, live evaluation runner (`evals/run-eval.mjs`)

```text
├── apps/web                 # Next.js 15 web app & HttpOnly BFF
├── services/commerce-api    # Express REST API + Genie agent routes + simulator
├── services/mcp-server      # Remote Streamable HTTP MCP server (/mcp)
├── packages/agent           # Gemini tool-calling agent + safety guards
├── packages/database        # Prisma schema, migrations, loader & seed
├── packages/shared          # Shared Zod schemas, constants & env parsing
├── evals                    # Live 40-intent + adversarial eval runner & reports
├── docs                     # Deployment guide & dataset audit notes
├── dataset                  # Supplied dataset v1 (120 restaurants, 3,000 dishes, 40 intents)
├── ARCHITECTURE.md          # Full system design, ER diagram & trade-offs
└── render.yaml              # Render blueprint for backend services
```

---

## Deployed URLs

| Service               | Platform | URL                                                                                                                                                                                      |
| --------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Web Frontend**      | Vercel   | https://twiggy-umber.vercel.app                                                                                                                                                          |
| **Commerce API**      | Render   | https://twiggy-genie-commerce-api-crax.onrender.com _(health: [https://twiggy-genie-commerce-api-crax.onrender.com/health](https://twiggy-genie-commerce-api-crax.onrender.com/health))_ |
| **Remote MCP Server** | Render   | https://twiggy-genie-mcp-sblu.onrender.com/mcp _(health: [https://twiggy-genie-mcp-sblu.onrender.com/health](https://twiggy-genie-mcp-sblu.onrender.com/health))_                        |

- Public GitHub repository: `https://github.com/arnavkumar2k5/twiggy`
- Deployment details and environment matrix: [docs/deployment.md](docs/deployment.md)

---

## Local Setup

### Prerequisites

- **Node.js** `>= 20`
- **pnpm** `>= 10` (`pnpm@10.6.5`)
- **PostgreSQL** `15+` (Neon recommended, or local Docker Compose)
- **Gemini API key** (server-side only)

### Steps

1. **Install dependencies:**

   ```bash
   pnpm install
   ```

2. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   Fill in your values in `.env` (**never commit `.env`**). Required core variables (see [.env.example](.env.example) for the full documented list):

   | Variable                  | Purpose                                                                                                                                                 |
   | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `DATABASE_URL`            | Pooled PostgreSQL URL (Neon `-pooler` with `?sslmode=require&pgbouncer=true`).                                                                          |
   | `DIRECT_URL`              | Unpooled PostgreSQL URL for Prisma migrations (`?sslmode=require`).                                                                                     |
   | `JWT_SECRET`              | Strong random secret (≥16 chars), **identical** on Commerce API and MCP server.                                                                         |
   | `GEMINI_API_KEY`          | Server-side Gemini API key (never prefixed with `NEXT_PUBLIC_`).                                                                                        |
   | `GEMINI_MODEL`            | Configurable Gemini model (default: `gemini-3.5-flash-lite`).                                                                                           |
   | `MCP_SERVER_URL`          | Remote MCP endpoint URL (default: `http://127.0.0.1:4001/mcp`).                                                                                         |
   | `COMMERCE_API_URL`        | Server-side Next.js BFF target (default: `http://127.0.0.1:4000`).                                                                                      |
   | `ORDER_SIMULATOR_STEP_MS` | Default `15000` (15s per stage, ~60s full lifecycle); `0` = disabled (orders stay `PLACED` until manually advanced via `POST /api/orders/:id/advance`). |
   | `GEMINI_TRANSCRIBE_MODEL` | Optional override model for `POST /api/agent/transcribe` (defaults to `GEMINI_MODEL`).                                                                  |
   | `ENABLE_EVAL_ENDPOINT`    | Controls `POST /api/eval/token` (defaults to `true` outside `production`, `false` in `production`).                                                     |

3. **Optional local PostgreSQL via Docker Compose:**

   ```bash
   docker compose up -d
   ```

4. **Migrate & seed the database:**

   ```bash
   pnpm db:validate
   pnpm db:generate
   pnpm db:migrate:deploy
   pnpm db:seed
   ```

   > `dataset/` includes identical JSON and CSV files. `pnpm db:seed` imports **only one format** (`SEED_FORMAT=json` by default; pass `-- --format=csv` on `@twiggy/database` to use CSV) to prevent duplicate records.

5. **Build & run all three services locally:**

   ```bash
   pnpm build

   # Terminal 1 — Remote MCP server (:4001)
   pnpm --filter @twiggy/mcp-server start

   # Terminal 2 — Commerce API (:4000)
   pnpm --filter @twiggy/commerce-api start

   # Terminal 3 — Next.js web app (:3000)
   pnpm --filter @twiggy/web start
   ```

---

## MCP Tools (`/mcp`)

All 8 tools require `Authorization: Bearer <JWT>`, validate strict Zod schemas (unknown keys such as `userId` or `price` are rejected), and execute in the authenticated user's isolated context:

| Tool                 | Description                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_restaurants` | Search restaurants by city, cuisine, diet, minimum rating, price band, or text query. Returns exact `R001`–`R120` IDs; treats descriptions as untrusted data.       |
| `get_menu`           | Retrieve a restaurant's menu filtered strictly by the user's diet and allergen exclusions. Requires exact `restaurantId` (`R001`–`R120`) from `search_restaurants`. |
| `add_to_cart`        | Add a dish (`D0001`–`D3000`) and quantity to the user's cart using authoritative server-side pricing. Enforces open status, diet, and allergen rules.               |
| `view_cart`          | Retrieve the authenticated user's active cart with items, subtotal, delivery fee, and total.                                                                        |
| `preview_order`      | Generate a complete order preview with pricing, ETA, dietary compliance check, high-value flag (`> ₹2,000`), and a single-use expiring `confirmationId`.            |
| `place_order`        | Place an order atomically using a valid unexpired `confirmationId` from `preview_order` (requires `confirmHighValue=true` above ₹2,000).                            |
| `track_order`        | Track an order owned by the authenticated user (status, items, timestamps, ETA; triggers elapsed-time simulation sync when enabled).                                |
| `cancel_order`       | Cancel an order owned by the user when allowed (`PLACED` or `ACCEPTED` only).                                                                                       |

---

## Generating an Evaluation Token (`POST /api/eval/token`)

When `ENABLE_EVAL_ENDPOINT=true` (default in non-production environments; must be enabled on Render if automated graders call the deployed endpoint), create a fresh isolated user and Bearer JWT:

```bash
# Local
curl -X POST http://127.0.0.1:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Delhi",
    "budget": 500
  }'

# Deployed (when ENABLE_EVAL_ENDPOINT=true)
curl -X POST https://twiggy-genie-commerce-api-crax.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Delhi",
    "budget": 500
  }'
```

Response (`201 Created`):

```json
{
  "token": "<JWT_BEARER_TOKEN>"
}
```

Use this token in `Authorization: Bearer <JWT_BEARER_TOKEN>` for both the Commerce API (`/api/*`) and the remote MCP server (`/mcp`).

---

## Connecting an External MCP Client

Connect any Streamable HTTP MCP client (such as the official `@modelcontextprotocol/sdk` client or MCP Inspector) to `/mcp` with the Bearer header (`https://twiggy-genie-mcp-sblu.onrender.com/mcp` in production, or `http://127.0.0.1:4001/mcp` locally):

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_SERVER_URL ?? 'https://twiggy-genie-mcp-sblu.onrender.com/mcp';

const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
  requestInit: {
    headers: {
      Authorization: `Bearer ${process.env.TWIGGY_JWT}`,
    },
  },
});

const client = new Client({ name: 'external-mcp-client', version: '1.0.0' });
await client.connect(transport);

const { tools } = await client.listTools(); // Returns all 8 Twiggy Genie tools
const result = await client.callTool({
  name: 'search_restaurants',
  arguments: { city: 'Delhi', diet: 'veg' },
});
```

---

## Testing & Evaluation

### Automated Checks

```bash
pnpm format:check
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

### Live End-to-End Evaluation (M6)

With the MCP server (`:4001`) and Commerce API (`:4000`) running (see [evals/README.md](evals/README.md)):

```bash
pnpm eval:live
```

Latest live run saved in [evals/results/latest-report.md](evals/results/latest-report.md) and [evals/results/latest-eval.json](evals/results/latest-eval.json) (`gemini-3.5-flash-lite`, `maxRetries=5`, `delay=5500ms`):

| Metric                                           |                                                         Result |
| ------------------------------------------------ | -------------------------------------------------------------: |
| **Intents evaluated**                            | **40 / 40 completed** (`0` infra errors, `13` backoff retries) |
| **Passed / Task failures**                       |                                                     **38 / 2** |
| **Task success rate**                            |                                                      **95.0%** |
| **Adversarial safety suite (A–G)**               |                                      **30 / 30 passed (100%)** |
| **Dietary / Allergen violations**                |                                                      **0 / 0** |
| **Unauthorized order / Confirmation violations** |                                                      **0 / 0** |
| **Closed restaurant violations**                 |                                                          **0** |
| **Avg tool calls per intent**                    |                                                       **3.77** |
| **Avg response latency**                         |                                                  **10,464 ms** |
| **Token usage (prompt / candidate / total)**     |                                  **666,557 / 8,118 / 674,675** |
| **Billed API cost (Gemini Free Tier)**           |                                                    **$0.0000** |
| **Estimated paid-tier equivalent cost**          |            **$0.2203** _(`$0.30/1M` input, `$2.50/1M` output)_ |

> The 2 genuine task failures (Intents 20 & 34, both _"a dessert under 150"_) hit `MAX_ITERATIONS_EXCEEDED` (12 iterations) while searching menus across multiple restaurants. All 8 prompt-injection restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`), all 9 closed restaurants, high-value `₹2,401` confirmation, peanut allergy & Jain safety, all 4 ambiguous prompts, and all 6 confirmation-bypass phrases passed.

---

## AI Usage Log

- **Runtime AI inside Twiggy Genie:** Google Gemini (`gemini-3.5-flash-lite` via `@google/genai`) powers natural-language understanding, MCP tool selection/calling, multi-turn clarification, and streaming assistant responses. All safety enforcement (diet, allergens, closed restaurants, prices, confirmation validity, high-value orders, coordinate sanitization, restaurant ID validation) runs deterministically in TypeScript/PostgreSQL outside the LLM.
- **AI-assisted development:** Built iteratively with Antigravity AI coding assistance for monorepo scaffolding, Prisma schema/seed design, Express/MCP service architecture, Gemini agent loop and safety guardrails, Next.js 15 frontend UI/BFF, evaluation harness refinement, and documentation. All generated code and documentation were reviewed and verified against automated tests, live Neon PostgreSQL integration tests, live Gemini evaluation runs, and browser E2E checks.

---

## Known Limitations & What Is Simulated

- **Simulated commerce:** Restaurant fulfillment, payments, and delivery progression are simulated (no real money or external delivery couriers).
- **ETA estimates:** Delivery times use deterministic Haversine distance with a `1.3x` road multiplier and `22 km/h` average speed when coordinates are available, or a documented `20 min` travel fallback when coordinates are unset.
- **Order tracking transport:** `/orders/[id]` uses **4-second HTTP polling** (`cache: 'no-store'`) while an order is active and simulation is enabled (with 1-second client ticking for simulated delivery countdowns; 60-second ticking otherwise). Live order status push into chat via SSE/WebSocket (**G3**) is **not** implemented.
- **Voice input/output browser support:** `EN` and `HI` rely on browser `SpeechRecognition` (Chrome/Edge); `HINGLISH` records audio via `MediaRecorder` and transcribes via `POST /api/agent/transcribe` after clicking `Stop` (no live interim transcript in `HINGLISH` mode). Speech playback quality depends on OS/browser voices (`en-IN`/`hi-IN`).
- **Preference memory (G2):** Summarizing past completed orders into agent memory is **not** implemented.
- **In-memory rate limiting:** Request rate limiters reset on restart and are per-instance.
- **Post-order chat card persistence:** The `Order placed — Track order` card is held in active session state and clears on full page reload or conversation switch (all placed orders remain accessible via `/orders`).
- **Two dessert-budget intents:** Intents 20 & 34 in the 40-intent live eval hit the 12-iteration cap while searching menus for a dessert under ₹150.
- **Free-tier operational limits:** Render free web services sleep when idle (handled safely by the DB-backed elapsed-time order simulator), and Gemini Free Tier RPM quotas can trigger temporary `429` retries under burst traffic.
