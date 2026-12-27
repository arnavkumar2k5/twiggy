# @twiggy/agent

Twiggy Genie AI ordering agent built with Google's official `@google/genai` SDK and connected to the remote Twiggy MCP server over `StreamableHTTPClientTransport` with per-user Bearer JWT authentication.

## Key Safety Properties

- Discovers tools dynamically via MCP `listTools()` and rejects any model call outside the allowlist.
- Never talks directly to commerce tables; all catalog, cart, and order operations flow through the authenticated MCP server.
- Enforces explicit user confirmation in backend code before allowing `place_order` (rejecting phrases like "looks good", "maybe", or questions).
- Enforces extra confirmation (`confirmHighValue: true`) for totals exceeding ₹2,000 after warning the user.
- Invalidates pending preview confirmation state whenever `add_to_cart` mutates the cart.
- Redacts JWTs, API keys, and raw confirmation IDs from tool traces and logs.
- Treats all restaurant and dish descriptions strictly as untrusted external data.
