# Twiggy Genie

Order food from any AI assistant over MCP — built with a Twiggy Commerce API, a remote Streamable HTTP MCP server (`/mcp`), and the Genie web agent.

> **Build status — Day 1:** Project setup, dataset seeding (120 restaurants, 3,000 dishes across 6 cities), auth & profile management, `POST /api/eval/token`, Commerce API (search, ETA, menus, carts, orders), and order-status simulator.

## Tech Stack

- **Backend (`apps/api`)**: Node.js, TypeScript, Express, built-in `node:sqlite`, Zod validation
- **MCP Server (Day 2)**: `@modelcontextprotocol/sdk` Streamable HTTP at `/mcp`
- **Web App (Day 3)**: React + Vite + Tailwind CSS
- **Evals (Day 4)**: End-to-end harness against the 40 sample intents

## Quick Start (Day 1)

```bash
cp .env.example .env
npm install
npm run seed
npm run dev:api
```

Run tests:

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
