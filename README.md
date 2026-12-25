# Twiggy Genie

Order food from any AI assistant over MCP — built with a Twiggy Commerce API, a remote Streamable HTTP MCP server (`/mcp`), and the Genie web agent.

> **Build status — Day 3:** Complete Genie AI Agent (`M4`) connected strictly over `/mcp`, streaming SSE chat with readable tool-call trace (`G1`), preference memory from past orders (`G2`), live order tracking pushed into chat via SSE (`G3`), and the React + Vite + Tailwind web app (`apps/web`). **22 passing tests.**

## Tech Stack

- **Backend (`apps/api`)**: Node.js, TypeScript, Express, built-in `node:sqlite`, Zod validation
- **MCP Server (`apps/api/src/mcp`)**: Official `@modelcontextprotocol/sdk` (Streamable HTTP at `/mcp`)
- **Genie Agent (`apps/api/src/agent`)**: Multi-provider LLM adapter (Gemini / OpenRouter / Groq) talking to `/mcp` with streaming SSE, tool-call trace, Hinglish support, and code-level confirmation gates
- **Web App (`apps/web`)**: React 19 + Vite + Tailwind CSS (streaming chat, collapsible tool trace, preview card, live cart panel, live SSE order tracker, profile & MCP config modal)
- **Evals (Day 4)**: End-to-end harness against the 40 sample intents

## Quick Start

```bash
cp .env.example .env   # add GEMINI_API_KEY, OPENROUTER_API_KEY, or GROQ_API_KEY
npm install
npm run seed
```

Run backend + web app in two terminals:

```bash
npm run dev:api   # http://localhost:3001 (REST + /mcp + /api/chat + /api/orders/stream)
npm run dev:web   # http://localhost:5173 (proxies /api and /mcp to :3001)
```

Or build both and serve everything from one process:

```bash
npm run build
npm run start:api
```

Run tests (Commerce API + Guardrails + Live MCP Client + Agent helpers/SSE/Preferences):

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

## Genie Agent Endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /api/chat` | SSE streaming chat (`session`, `tool_call`, `tool_result`, `preview`, `order`, `delta`, `cart`, `done`) |
| `GET /api/chat/sessions` | List user's chat sessions |
| `GET /api/chat/sessions/:id/messages` | Persisted chat history (per-user isolated) |
| `GET /api/preferences` | Preference memory derived from past orders (`G2`) |
| `GET /api/orders/stream` | Live order tracking SSE stream pushed to UI & chat (`G3`) |

## Code-Level Guardrails (`M5`)

All safety checks live in `apps/api/src/services/guardrails.ts` and `confirmationService.ts` — enforced identically on REST and MCP:

- **Allergen blocking**: Normalized intersection (e.g. `peanuts`→`peanut`, `milk`→`dairy`, `prawns`→`shellfish`) rejects matching dishes with `ALLERGEN_VIOLATION`.
- **Diet enforcement**: `veg`, `jain` (requires `veg_type = veg` AND `jain_friendly = true`), `eggetarian`, and `nonveg` enforced with `DIET_VIOLATION`.
- **Closed restaurants**: Blocked at `add_to_cart`, `preview_order`, and `place_order` (`RESTAURANT_CLOSED`).
- **Single-use `confirmation_id`**: Stored in SQLite with 5-minute TTL, bound to `user_id` and exact cart snapshot hash. Fake, expired, cross-user, stale, and replayed IDs all fail.
- **High-value orders (> ₹2,000)**: `preview_order` sets `requires_high_value_ack: true`; `place_order` refuses until `confirm_high_value: true` is passed.
- **Prompt-injection defense**: Restaurant descriptions are sanitized of instruction-like sentences, marked with `data_trust_notice`, and delivery address in MCP orders is always locked to the authenticated user's profile address.
- **Confirmation gate in agent loop**: Even if tricked, Genie refuses to call `place_order` in code unless the user explicitly confirmed in the current turn after seeing a preview.
