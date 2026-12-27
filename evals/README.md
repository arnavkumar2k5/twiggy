# Twiggy Genie — Evaluation Suite

End-to-end evaluation harness for `dataset/intents.json` (all 40 supplied intents) plus adversarial safety suites (`A`–`G`) running against the real Commerce API, remote MCP server, Gemini model, and Neon PostgreSQL database.

## Prerequisites

1. Root `.env` configured with `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, and `GEMINI_MODEL` (default: `gemini-3.5-flash-lite`).
2. Seeded PostgreSQL database (`120` restaurants, `3,000` dishes).
3. Both backend services running (with `ENABLE_EVAL_ENDPOINT=true`, which is the default outside `NODE_ENV=production`):

```bash
# Terminal 1 — MCP Server (port 4001)
pnpm --filter @twiggy/mcp-server start

# Terminal 2 — Commerce API (port 4000)
pnpm --filter @twiggy/commerce-api start
```

## Commands

Run from the repository root:

```bash
# Full evaluation: all 40 intents + adversarial safety suites (A–G)
pnpm eval:live

# Intents only (all 40)
node evals/run-eval.mjs --suite=intents

# Subset of intents (e.g. first 25)
node evals/run-eval.mjs --suite=intents --limit=25

# Adversarial safety suites only (A–G)
node evals/run-eval.mjs --suite=adversarial

# Custom pacing for Gemini free-tier rate limits (ms between intents)
node evals/run-eval.mjs --suite=intents --delay-ms=6000
```

## Environment Variables

| Variable               | Default                 | Purpose                                                                                                                                |
| ---------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `EVAL_API_URL`         | `http://127.0.0.1:4000` | Target Commerce API base URL.                                                                                                          |
| `EVAL_INTENT_DELAY_MS` | `4500`                  | Delay in ms between intents to stay within Gemini RPM quotas.                                                                          |
| `EVAL_MAX_RETRIES`     | `5`                     | Max retries with exponential backoff + jitter for HTTP `429` (`GEMINI_RATE_LIMITED`) and transient `502`/`503`/`504` / network errors. |
| `EVAL_BILLING_TIER`    | `free`                  | `free` (reports `$0.00` billed + paid-tier equivalent estimate) or `paid`.                                                             |

## Retry & Failure Accounting

- Each intent creates a fresh isolated user via `POST /api/eval/token` and deletes all disposable records in `finally`.
- Transient `429` / `GEMINI_RATE_LIMITED` errors back off exponentially (`15s -> 30s -> 60s -> 90s` + jitter); transient `502`/`503`/`504` or network errors back off (`2s -> 4s -> 8s -> 16s` + jitter).
- `MAX_ITERATIONS_EXCEEDED` is **not** treated as a transient error — it counts as a genuine task failure.
- If an intent still exhausts all retries on rate-limit/upstream outage, it is recorded as `INFRA_ERROR` separately from task failures (`FAIL`), and the report displays **both** `Task success rate (of completed)` and `Overall pass rate (of all intents)`.

## Outputs

Results are written to:

- `evals/results/latest-eval.json` — machine-readable summary, token usage, cost breakdown, retry counts, per-intent results, and adversarial results.
- `evals/results/latest-report.md` — human-readable Markdown report.

Estimated usage cost uses published Google Gemini Developer API paid-tier pricing (`https://ai.google.dev/gemini-api/docs/pricing`) for `gemini-3.5-flash-lite` (`$0.30 / 1M` input tokens, `$2.50 / 1M` output tokens), while explicitly distinguishing `$0.00` billed cost on the Free Tier.
