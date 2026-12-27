# @twiggy/mcp-server

Remote **Streamable HTTP** Model Context Protocol (MCP) server for Twiggy Genie.

Reuses the exact same business logic, authentication verifier, dietary/allergen enforcement, confirmation-ID security, and Prisma layer from `@twiggy/commerce-api`, `@twiggy/database`, and `@twiggy/shared`.

## Endpoints

- `GET /health` — Public health check
- `POST /mcp` — Authenticated stateless Streamable HTTP MCP endpoint (`Authorization: Bearer <JWT>`)
- `GET /mcp` / `DELETE /mcp` — Authenticated; returns `405` in stateless mode (no server-side session state to leak across users)

## Tools

1. `search_restaurants`
2. `get_menu` (filtered strictly by authenticated user's profile diet & allergens)
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

## Running

Ensure `.env` at the repository root defines `DATABASE_URL`, `DIRECT_URL`, and `JWT_SECRET` (optional: `MCP_PORT`, `MCP_HOST`, `MCP_ALLOWED_ORIGINS`), then:

```bash
pnpm --filter @twiggy/mcp-server build
pnpm --filter @twiggy/mcp-server start
```
