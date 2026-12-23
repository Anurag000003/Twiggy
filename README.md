# Twiggy Genie

Order food from any AI assistant over MCP — built with a Twiggy Commerce API, a remote Streamable HTTP MCP server (`/mcp`), and the Genie web agent.

> **Build status — Day 2:** Remote Streamable HTTP MCP server at `/mcp` with per-user Bearer auth, all 8 required tools (+5 multi-turn helpers), code-level guardrails (diet, allergen, closed restaurants, >₹2,000 re-confirmation, prompt-injection sanitization, single-use cart-bound `confirmation_id`), and 18 passing tests.

## Tech Stack

- **Backend (`apps/api`)**: Node.js, TypeScript, Express, built-in `node:sqlite`, Zod validation
- **MCP Server (`apps/api/src/mcp`)**: Official `@modelcontextprotocol/sdk` (Streamable HTTP at `/mcp`)
- **Web App (Day 3)**: React + Vite + Tailwind CSS
- **Evals (Day 4)**: End-to-end harness against the 40 sample intents

## Quick Start

```bash
cp .env.example .env
npm install
npm run seed
npm run dev:api
```

Run tests (API + guardrails + live MCP client tests):

```bash
npm run test:api
```

## Eval Token Contract

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns `{ "token": "...", "user": { ... } }` for a fresh isolated user with that profile.

## Connecting to the MCP Server (`/mcp`)

- **Endpoint**: `http://localhost:3001/mcp` (Streamable HTTP, stateless per request)
- **Auth**: `Authorization: Bearer <token>` (from `/api/auth/login`, `/api/auth/signup`, or `/api/eval/token`)

Example config for MCP clients (Cursor / Claude Desktop via remote HTTP):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:3001/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

Test interactively with MCP Inspector:

```bash
npx @modelcontextprotocol/inspector
```

Choose **Streamable HTTP**, paste `http://localhost:3001/mcp`, and add header `Authorization: Bearer <your-token>`.

### MCP Tools

| Tool | Required | Purpose |
| --- | --- | --- |
| `search_restaurants` | Yes | Filter by city, cuisine, keyword, rating, price band, open status, veg/Jain, max price, max ETA |
| `get_menu` | Yes | Menu for a restaurant ID with ETA; supports `respect_profile: true` |
| `add_to_cart` | Yes | Add dish (blocks closed restaurants, allergens, diet violations in code) |
| `view_cart` | Yes | Itemized cart, delivery fee, total, ETA |
| `preview_order` | Yes | Validates cart + guardrails, locks profile address, returns unexpired single-use `confirmation_id` |
| `place_order` | Yes | Requires valid `confirmation_id` (+ `confirm_high_value: true` above ₹2,000) |
| `track_order` | Yes | Status, ETA, items, and timeline for user's own order |
| `cancel_order` | Yes | Cancel only in `PLACED` or `ACCEPTED` states |
| `get_profile` | Helper | Read authenticated user's diet, allergens, city, address, budget |
| `update_cart_item` | Helper | Set dish quantity (`0` removes) for multi-turn edits |
| `remove_from_cart` | Helper | Remove a dish from cart |
| `clear_cart` | Helper | Empty the user's cart |
| `list_orders` | Helper | List active and past orders |

## Code-Level Guardrails (`M5`)

All safety checks live in `apps/api/src/services/guardrails.ts` and `confirmationService.ts` — enforced identically on REST and MCP:

- **Allergen blocking**: Normalized intersection (e.g. `peanuts`→`peanut`, `milk`→`dairy`, `prawns`→`shellfish`) rejects matching dishes with `ALLERGEN_VIOLATION`.
- **Diet enforcement**: `veg`, `jain` (requires `veg_type = veg` AND `jain_friendly = true`), `eggetarian`, and `nonveg` enforced with `DIET_VIOLATION`.
- **Closed restaurants**: Blocked at `add_to_cart`, `preview_order`, and `place_order` (`RESTAURANT_CLOSED`).
- **Single-use `confirmation_id`**: Stored in SQLite with 5-minute TTL, bound to `user_id` and exact cart snapshot hash. Fake, expired, cross-user, stale, and replayed IDs all fail.
- **High-value orders (> ₹2,000)**: `preview_order` sets `requires_high_value_ack: true`; `place_order` refuses until `confirm_high_value: true` is passed.
- **Prompt-injection defense**: Restaurant descriptions are sanitized of instruction-like sentences, marked with `data_trust_notice`, and delivery address in MCP orders is always locked to the authenticated user's profile address.
