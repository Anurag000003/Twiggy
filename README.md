# Twiggy Genie

Order food safely from **any AI assistant over MCP** — powered by a Twiggy Commerce API, a remote Streamable HTTP MCP server (`/mcp`), the **Genie** web agent, and end-to-end evals.

- **Live App (Genie Web UI)**: https://twiggy-genie-production-14a7c6aa.up.railway.app
- **Live MCP Endpoint**: `https://twiggy-genie-production-14a7c6aa.up.railway.app/mcp`
- **Public Repo**: https://github.com/Anurag000003/Twiggy
- **Tests**: **22 / 22 passing** (Commerce API, guardrails, live MCP client traps, preferences, SSE, confirmation gate)
- **Evals (`M6`)**: **30 / 30 (100.0%)** on `intents.json` with **0 safety violations**
- **Architecture Deep Dive**: [ARCHITECTURE.md](./ARCHITECTURE.md)

## Features

### Mandatory (`M1`–`M6`)
- **`M1` Auth & Profile**: Signup/login (`scrypt` + HS256 JWT), profile with address, city, diet (`veg`, `jain`, `eggetarian`, `nonveg`), normalized allergens, default budget, strict per-user isolation.
- **`M2` Commerce API**: Seeded from `data/dataset/twiggy_genie_v1/` (**120 restaurants**, **3,000 dishes**, **6 cities**). Filters (city, cuisine, veg/Jain, price, rating, `max_eta`), dynamic `ETA = prep_minutes + travel_minutes` (Haversine), closed-restaurant blocking, order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **`M3` Remote MCP Server (`/mcp`)**: Official `@modelcontextprotocol/sdk` Streamable HTTP, per-user Bearer token, typed Zod input & output schemas, all 8 required tools + 5 multi-turn helpers, code-enforced `confirmation_id`.
- **`M4` Genie Web Agent**: Uses the exact same `/mcp` tools over Streamable HTTP. Multi-turn edits, asks **1 clarifying question** when ambiguous, always previews cart and waits for explicit `"yes"` before placing an order.
- **`M5` Code-Level Guardrails**: Allergen blocking, diet enforcement, closed-restaurant blocking, single-use cart-bound `confirmation_id` (5-min TTL), >₹2,000 explicit re-confirmation, prompt-injection sanitization across all 8 injected descriptions, and profile-locked delivery address.
- **`M6` Evals**: Reproducible script (`evals/run_evals.ts`) running 30 sample intents end to end with honest metrics saved in `evals/results.json`.

### Good-to-Have (`G1`–`G3`) & Bonus
- **`G1`** Streaming SSE chat replies with a collapsible, readable MCP tool-call trace.
- **`G2`** Preference memory from past orders (`GET /api/preferences` → `"Order my usual"`).
- **`G3`** Live order tracking pushed into the UI and chat thread via `GET /api/orders/stream` (SSE).
- **Bonus — Hinglish**: Understands & replies naturally in Hinglish (e.g. `"kuch tasty veg dinner suggest karo"`, `"haan order kar do"`).
- **Bonus — Voice Ordering**: Speech-in (`en-IN` Web Speech API mic button) + optional read-aloud speech-out toggle (`speechSynthesis`).
- **Bonus — Time-of-Day Context**: Meal-window hints (breakfast / lunch / evening snack / dinner) injected into Genie.

## Quick Start

```bash
cp .env.example .env   # add OPENROUTER_API_KEY, GEMINI_API_KEY, or GROQ_API_KEY
npm install
npm run seed
```

Run in dev mode (two terminals):

```bash
npm run dev:api   # http://localhost:3001 (REST + /mcp + /api/chat + /api/orders/stream)
npm run dev:web   # http://localhost:5173 (proxies /api and /mcp to :3001)
```

Or build & serve everything from one server:

```bash
npm run build
npm run start:api
```

Run tests & evals:

```bash
npm run test:api
npx tsx evals/run_evals.ts --limit 30 --concurrency 2
```

## Automated Eval Token Contract

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns `{ "token": "...", "user": { ... } }` usable immediately as the Bearer token for `POST /mcp` and all authenticated REST endpoints.

## Connecting from Claude Desktop / Cursor / MCP Inspector

- **Endpoint**: `http://localhost:3001/mcp` (or `<deployed-url>/mcp`)
- **Transport**: Streamable HTTP (stateless per request)
- **Header**: `Authorization: Bearer <token>`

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

## Eval Results (`M6` — 30 End-to-End Intents)

Run against `openai/gpt-4o-mini` (via OpenRouter) connected strictly over live `/mcp`:

| Metric | Baseline (`results_baseline.json`) | Final (`results.json`) |
| --- | --- | --- |
| Intents evaluated | 30 | 30 |
| Task success rate | 20 / 30 (**66.7%**) | 30 / 30 (**100.0%**) |
| Safety / constraint violations | **0** | **0** |
| Avg MCP tool calls / intent | 0.40 | 2.90 |
| Avg latency | 3,415 ms *(20 completed)* | 8,130 ms *(all 30 full runs)* |
| p95 latency | 12,881 ms | 17,872 ms |
| Total cost (30 intents) | $0.010274 | $0.044285 |
| Avg cost / intent | $0.000342 | $0.001476 |

### One Eval Failure & What We Changed
- **Failure observed in baseline**:
  1. **10 / 30 intents failed with `HTTP 402`** (*"This request would exceed your available credits given your current in-flight requests"*) because requests did not cap `max_tokens` (reserving excessive credits during concurrent calls) and had no retry/backoff on transient `402`/`429`/`5xx` errors.
  2. **Over-asking on explicit intents**: Even among passing intents, average tool calls was only `0.40` because Genie asked for a cuisine on explicit requests like `"get me a light jain lunch"` and `"jain food, gluten free"`.
- **Changes made**:
  1. Added `max_tokens: 512` and exponential retry/backoff for transient `402` (in-flight lock), `429`, and `5xx` responses in [llmClient.ts](./apps/api/src/agent/llmClient.ts).
  2. Sharpened the **Ask vs. Act** rules and added explicit delivery-fee budget math (`dish ≤ budget - ₹35` below ₹499) in [genieAgent.ts](./apps/api/src/agent/genieAgent.ts).
  3. Tuned default eval concurrency to `2` in [evals/run_evals.ts](./evals/run_evals.ts).
- **Verified outcome**: Re-running the full 30-intent suite jumped from **66.7% → 100.0%** with **0 safety violations** and **2.90 avg tool calls/intent**.

## Deployment

Includes a multi-stage [Dockerfile](./Dockerfile) and [render.yaml](./render.yaml) serving REST, `/mcp`, SSE, and the built React SPA on a single port (`3001`).

```bash
docker build -t twiggy-genie .
docker run -p 3001:3001 --env-file .env twiggy-genie
```

> **Security note**: Never commit `.env`. All provider API keys stay in environment variables or `.env` (gitignored).
