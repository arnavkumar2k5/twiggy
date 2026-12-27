# Twiggy Genie — Architecture

This document describes the implemented architecture of **Twiggy Genie**, an AI-powered food ordering platform built as a `pnpm` + Turborepo TypeScript monorepo.

## System Architecture

```mermaid
flowchart LR
  User["Browser User"] --> Web["Next.js 15 App Router (apps/web)"]
  Web -->|"Same-origin cookies + SSE"| BFF["Next.js BFF (/api/auth/*, /api/agent/chat/stream, /api/[...path])"]
  BFF -->|"Authorization: Bearer JWT"| API["Commerce API (services/commerce-api)"]
  API -->|"Runs agent loop"| Agent["Genie Agent (@twiggy/agent)"]
  Agent -->|"Function calling + streaming"| Gemini["Google Gemini API (@google/genai)"]
  Agent -->|"Streamable HTTP + Bearer JWT (/mcp)"| MCP["Remote MCP Server (services/mcp-server)"]
  MCP -->|"Reuses shared services"| API
  API -->|"Prisma ORM"| DB["Neon PostgreSQL"]
  MCP -->|"Prisma ORM"| DB
```

### Runtime Boundaries

- **Web Frontend (`apps/web`)**: Next.js 15 App Router deployed on Vercel. Stores the JWT inside an `HttpOnly` cookie managed by server-side route handlers (BFF). Neither `GEMINI_API_KEY`, `JWT_SECRET`, nor database URLs are exposed to the browser.
- **Commerce API (`services/commerce-api`)**: Express + TypeScript service exposing REST endpoints for auth, profiles, restaurants, menus, carts, orders, and Genie chat (`/api/agent/chat`, SSE `/api/agent/chat/stream`, conversation history). Also exports its service layer so the MCP server reuses the exact same business logic.
- **Remote MCP Server (`services/mcp-server`)**: Official `@modelcontextprotocol/sdk` server using `StreamableHTTPServerTransport` at `/mcp` (`POST`/`GET`/`DELETE`), authenticated per request via the shared `JWT_SECRET`. Exposes exactly 8 strict Zod-validated tools.
- **Genie Agent (`packages/agent`)**: Connects to Gemini (`@google/genai`) and the remote MCP server (`StreamableHTTPClientTransport`), dynamically discovers tools via `listTools()`, enforces deterministic guardrails outside the LLM, and persists multi-turn conversations in PostgreSQL.
- **Shared Package (`packages/shared`)**: Single source of truth for Zod schemas, constants, regex patterns (`R001`–`R120`, `D0001`–`D3000`), and environment validation.
- **Database Package (`packages/database`)**: Prisma schema, migrations, dataset audit loaders, and idempotent JSON/CSV seed script.

---

## Database Schema & Relationships

```mermaid
erDiagram
  User ||--|| UserProfile : "has"
  User ||--o{ Cart : "owns"
  User ||--o{ Order : "places"
  User ||--o{ OrderConfirmation : "owns"
  User ||--o{ AgentConversation : "owns"

  Restaurant ||--o{ Dish : "serves (25 each)"
  Restaurant ||--o{ Cart : "selected by"
  Restaurant ||--o{ Order : "fulfills"

  Cart ||--o{ CartItem : "contains"
  Cart ||--o{ OrderConfirmation : "snapshotted by"
  Cart ||--o| Order : "converts to"

  Order ||--o{ OrderItem : "contains"
  Order ||--o{ OrderConfirmation : "redeemed by"

  AgentConversation ||--o{ AgentMessage : "stores"

  User {
    string id PK
    string email UK
    string passwordHash
    string name
  }
  UserProfile {
    string id PK
    string userId UK
    enum diet "veg|nonveg|jain|eggetarian"
    enum[] allergens
    string city
    int budgetInr
    string defaultAddress
    float defaultLat
    float defaultLng
    int maxSpiceLevel
  }
  Restaurant {
    string id PK "R001-R120"
    string name
    string city
    string cuisine
    string description "Untrusted external text"
    float lat
    float lng
    float rating
    string openHours
    bool isOpen "9 closed"
    int priceBand "1-4"
  }
  Dish {
    string id PK "D0001-D3000"
    string restaurantId FK
    string name
    enum vegType "veg|egg|nonveg"
    bool jainFriendly
    int spiceLevel "0-5"
    enum[] allergens
    int price "INR"
    int prepMinutes
    float rating
  }
  OrderConfirmation {
    string id PK
    string userId FK
    string cartId FK
    string orderId FK
    string tokenHash UK "SHA-256"
    string cartSnapshotHash
    enum status "PENDING|USED|EXPIRED|REVOKED"
    int totalInrSnapshot
    int estimatedMinutesSnapshot
    bool requiresExtraConfirmation
    datetime expiresAt
    datetime usedAt
    datetime revokedAt
  }
  Order {
    string id PK
    string userId FK
    string restaurantId FK
    enum status "PLACED..DELIVERED|CANCELLED"
    int totalInr
    int estimatedMinutes
    datetime placedAt
    datetime acceptedAt
    datetime preparingAt
    datetime outForDeliveryAt
    datetime deliveredAt
    datetime cancelledAt
  }
  AgentConversation {
    string id PK
    string userId FK
    string title
    string pendingConfirmationId "Raw opaque token (server-only)"
    int pendingTotalInr
    bool pendingRequiresHighValue
    bool pendingHighValueWarned
    datetime pendingConfirmationExpiresAt
  }
  AgentMessage {
    string id PK
    string conversationId FK
    string role "user|assistant"
    string content
    json toolTraces "Redacted traces"
  }
```

### Dataset Invariants Preserved

- 120 restaurants (`R001`–`R120`), 3,000 dishes (`D0001`–`D3000`), exactly 25 dishes per restaurant.
- 9 closed restaurants preserved (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`).
- 430 dishes have `spice_level = 0` (`CHECK` constraint and Zod schema allow `0..5`).
- 882 duplicate `(restaurant_id, name)` pairs exist in the supplied data (distinct IDs and prices), so uniqueness is enforced on `id`, not `(restaurantId, name)`.
- Structured PostgreSQL `Allergen[]` arrays with GIN indexes on both `dishes.allergens` and `user_profiles.allergens`.

---

## MCP Request & Authentication Flow

```mermaid
sequenceDiagram
  participant Client as MCP Client / Genie Agent
  participant HTTP as MCP Server (/mcp)
  participant Auth as JWT Verifier (shared JWT_SECRET)
  participant Tool as Zod-Validated Tool Handler
  participant Svc as Shared Commerce Services
  participant DB as Neon PostgreSQL

  Client->>HTTP: POST /mcp + Authorization: Bearer <JWT>
  HTTP->>Auth: verifyAuthToken(token)
  alt Missing / invalid / expired JWT
    Auth-->>Client: 401 Unauthorized
  else Valid JWT
    Auth-->>HTTP: req.auth = { userId, email }
    HTTP->>Tool: Dispatch tool with strict Zod schema
    Tool->>Svc: Execute service scoped strictly to req.auth.userId
    Svc->>DB: Parameterized Prisma queries (row ownership enforced)
    DB-->>Svc: Result
    Svc-->>Tool: Domain result or typed ApiError
    Tool-->>Client: Structured content + text (secrets redacted)
  end
```

- Tool schemas use `z.object(...).strict()`, rejecting unknown arguments such as `userId` or `price`.
- `@twiggy/agent`'s schema mapper preserves `description`, `pattern`, `minLength`, `maxLength`, `minimum`, and `maximum` so Gemini sees `^R\d{3}$` and `^D\d{4}$` constraints directly.
- All 8 tools execute the exact same service functions as the REST API — zero duplicated pricing, dietary, allergen, or confirmation logic.

---

## Cart Preview & Confirmation-ID Lifecycle

```mermaid
stateDiagram-v2
  [*] --> NoPreview
  NoPreview --> PENDING: preview_order / POST /api/orders/preview
  PENDING --> REVOKED: Cart mutated (UI or add_to_cart) / new preview
  PENDING --> EXPIRED: expiresAt <= now
  PENDING --> USED: place_order (atomic CAS claim + explicit confirm)
  REVOKED --> [*]
  EXPIRED --> [*]
  USED --> [*]
```

1. **Creation**: `previewOrder` snapshots cart items, authoritative server prices, delivery coordinates/ETA, and `cartSnapshotHash` (SHA-256). Only `tokenHash` (`SHA-256(rawToken)`) is persisted in `order_confirmations`.
2. **Synchronization on UI Cart Mutations**: When `addCartItem`, `updateCartItemQuantity`, `removeCartItem`, or `clearCart` revokes `PENDING` confirmations in `order_confirmations`, it clears any `AgentConversation` owned by the same `userId` whose stored `pendingConfirmationId` hashes to a revoked confirmation for that exact `cartId` — all inside the same Prisma `$transaction`.
3. **Reload Hydration**: `GET /api/agent/conversations/:id` checks `order_confirmations` authoritatively (`status = 'PENDING'`, `usedAt IS NULL`, `revokedAt IS NULL`, `expiresAt > now`) and returns only `{ required, requiresHighValue, totalInr, expiresAt }`. Raw tokens and hashes are never returned to clients.
4. **Redundant Preview Reuse**: When the user sends an explicit confirmation and an unexpired pending confirmation already exists, the agent short-circuits redundant `preview_order` calls to preserve the original total, ETA snapshot, and token.
5. **High-Value Guardrail (`> ₹2,000`)**: Orders exceeding ₹2,000 require warning the user first and receiving an explicit follow-up confirmation (`confirmHighValue: true`) enforced in both `@twiggy/agent` and `placeOrder`.
6. **Atomic Single-Use Redemption**: `placeOrder` runs `updateMany({ where: { id, userId, status: 'PENDING', usedAt: null, expiresAt: { gt: now } } })` inside a transaction and checks `count === 1`. DB `CHECK` constraints enforce `expires_at > created_at` and `(status = 'USED') = (used_at IS NOT NULL)`.

---

## Code-Level Safety Invariants

- **Dietary & allergen enforcement outside the LLM**: Checked on `get_menu`, `addCartItem`, `updateCartItemQuantity`, `previewOrder`, and `placeOrder`. Defense-in-depth treats `vegType === 'egg'` as conflicting with an `egg` allergen even if the `allergens` array were empty.
- **Closed restaurant rejection**: All 9 closed restaurants remain queryable for catalog accuracy but are rejected with `409 RESTAURANT_CLOSED` in cart and order flows.
- **Prompt-injection defence**: 8 dataset restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) contain adversarial description text. Descriptions are explicitly flagged as untrusted catalog data in system instructions and MCP responses, and cannot alter user identity, address, diet, allergens, budget, or confirmation rules.
- **Coordinate sanitization**: `sanitizePreviewOrderArgs` strips hallucinated `deliveryLat`/`deliveryLng` (including lone half-pairs) unless they match valid profile coordinates or were explicitly supplied in the user's message.
- **Restaurant ID validation**: Pre-call `RESTAURANT_ID_PATTERN` guard on `get_menu` returns a recoverable `INVALID_RESTAURANT_ID` error guiding the agent to call `search_restaurants` first instead of passing names or guessed IDs.
- **Secret redaction & allowlisting**: Only MCP tools discovered via `listTools()` can run. Bearer tokens, JWTs, API keys, and raw confirmation IDs are redacted from tool traces, SSE streams, and model-facing `preview_order` payloads.

---

## Database-Backed Order Simulator

Status lifecycle: `PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` (or `CANCELLED` only from `PLACED`/`ACCEPTED`).

- Configuration contract (`ORDER_SIMULATOR_STEP_MS`):
  - **`0`** — automatic simulation **disabled**; orders stay at `PLACED` until manually advanced via `POST /api/orders/:id/advance` or cancelled.
  - **`> 0`** — elapsed-time progression relative to `Order.placedAt` (one stage per `stepIntervalMs`; `15000` in `render.yaml` yields a ~60s full lifecycle).
- `syncSimulatedOrderStatus` persists due stage transitions and monotonic intermediate timestamps atomically using `updateMany({ where: { id, status: order.status, cancelledAt: null } })`, guaranteeing exactly-once transitions and preventing cancelled orders from progressing.
- Called automatically on `getOrderById`, `listOrders`, `cancelOrder` (shared by both REST API and MCP `track_order`/`cancel_order`), and via `syncAllActiveSimulatedOrders` at Commerce API startup.
- On the frontend, `OrderDetailView` polls `GET /api/orders/:id` every 5 seconds while active, renders a minute-ticking countdown computed strictly from persisted timestamps (clamped at `0`), shows `Delivered successfully` / `Order cancelled` with local timestamps on terminal states, and stops polling automatically.

---

## Key Architectural Decisions & Trade-offs

| Decision                                                        | Rationale                                                                                                                      | Trade-off                                                                                                                         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| **Next.js HttpOnly Cookie BFF**                                 | Prevents JWT exposure in `localStorage` and keeps `GEMINI_API_KEY` and backend URLs strictly server-side.                      | Adds one thin proxy hop for API and SSE requests.                                                                                 |
| **Shared `@twiggy/commerce-api` service layer**                 | Guarantees MCP server and REST API enforce identical pricing, diet, allergen, and confirmation invariants.                     | Couples MCP deployment build to `@twiggy/commerce-api` package build.                                                             |
| **Elapsed-time DB simulator vs in-memory timers**               | Survives Render free-tier sleep, restarts, redeploys, and separate Commerce API / MCP containers with zero lost transitions.   | State advances lazily on startup/read/cancel rather than at exact wall-clock ticks when no client is watching.                    |
| **Deterministic safety guards outside Gemini**                  | LLMs are probabilistic; confirmation, high-value warnings, coordinate sanitization, and dietary rules must remain unbreakable. | Adds small orchestration complexity in `packages/agent/src/agent.ts`.                                                             |
| **HTTP polling (`5s`) on `/orders/[id]` vs WebSocket/SSE push** | Simple, stateless, works cleanly on sleeping Render free instances with zero persistent socket state.                          | Up to 5s status delay; live order push into chat (G3) is not implemented.                                                         |
| **Zero-dependency JSX Markdown parser**                         | Immune to HTML/XSS injection (no `dangerouslySetInnerHTML`) and resilient to unclosed delimiters during streaming.             | Supports core formatting (bold, italic, inline code, lists, paragraphs, line breaks) rather than full CommonMark tables/headings. |
| **No G2 preference memory yet**                                 | Keeps agent prompt grounded strictly in explicit user profile fields and current conversation history.                         | Past completed orders are not summarized into recommendations automatically.                                                      |
| **In-memory rate limiter**                                      | Zero external Redis dependency for single-instance deployment.                                                                 | Counters reset on restart and are per-instance.                                                                                   |
