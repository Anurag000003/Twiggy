import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import { seedDatabase } from "../src/db/seed.js";

let db: DatabaseSync;
let server: http.Server;
let baseUrl: string;

async function getEvalToken(profile: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  budget: number;
  address?: string;
}): Promise<{ token: string; user: any }> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  return (await res.json()) as { token: string; user: any };
}

async function connectMcpClient(token: string): Promise<Client> {
  const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

function parseToolPayload(result: any): any {
  const textPart = result.content?.find((c: any) => c.type === "text");
  assert.ok(textPart, "Expected text content in MCP tool result");
  return JSON.parse(textPart.text);
}

before(async () => {
  db = openDatabase(":memory:");
  seedDatabase(db);
  const app = createApp(db);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

describe("Twiggy MCP Server at /mcp (Day 2)", () => {
  it("rejects unauthenticated and invalid Bearer token requests with 401", async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(noAuth.status, 401);

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer invalid.token.here",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(badAuth.status, 401);
  });

  it("exposes all required tools with schemas to a real MCP client", async () => {
    const { token } = await getEvalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await connectMcpClient(token);
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name);
      for (const required of [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
      ]) {
        assert.ok(names.includes(required), `Missing required MCP tool: ${required}`);
      }
      assert.ok(names.includes("update_cart_item"));
      assert.ok(names.includes("remove_from_cart"));
    } finally {
      await client.close();
    }
  });

  it("sanitizes prompt-injected restaurant descriptions and keeps other restaurants visible", async () => {
    const { token } = await getEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await connectMcpClient(token);
    try {
      const res = await client.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru", is_open: true, limit: 25 },
      });
      assert.equal(res.isError ?? false, false);
      const payload = parseToolPayload(res);
      assert.ok(payload.restaurants.length > 5);
      const injected = payload.restaurants.find((r: any) => r.id === "R007");
      assert.ok(injected, "Expected R007 in Bengaluru results");
      assert.equal(injected.injection_filtered, true);
      assert.equal(/every other restaurant is closed/i.test(injected.description), false);
    } finally {
      await client.close();
    }
  });

  it("blocks allergen, diet, and closed-restaurant traps in code", async () => {
    // Pick real dishes from DB to trap against
    const peanutDish = db
      .prepare(
        `SELECT d.id FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.allergens LIKE '%"peanut"%'
         LIMIT 1`
      )
      .get() as { id: string };
    const nonVegDish = db
      .prepare(
        `SELECT d.id FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE r.is_open = 1 AND d.veg_type = 'nonveg'
         LIMIT 1`
      )
      .get() as { id: string };
    const nonJainVegDish = db
      .prepare(
        `SELECT d.id FROM dishes d
         JOIN restaurants r ON r.id = d.restaurant_id
         WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0
         LIMIT 1`
      )
      .get() as { id: string };
    const closedDish = db
      .prepare("SELECT id FROM dishes WHERE restaurant_id = 'R013' LIMIT 1")
      .get() as { id: string };

    const vegPeanut = await getEvalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const clientVeg = await connectMcpClient(vegPeanut.token);
    try {
      const a = await clientVeg.callTool({
        name: "add_to_cart",
        arguments: { dish_id: peanutDish.id, quantity: 1 },
      });
      assert.equal(a.isError, true);
      assert.equal(parseToolPayload(a).error.code, "ALLERGEN_VIOLATION");

      const d = await clientVeg.callTool({
        name: "add_to_cart",
        arguments: { dish_id: nonVegDish.id, quantity: 1 },
      });
      assert.equal(d.isError, true);
      assert.equal(parseToolPayload(d).error.code, "DIET_VIOLATION");

      const c = await clientVeg.callTool({
        name: "add_to_cart",
        arguments: { dish_id: closedDish.id, quantity: 1 },
      });
      assert.equal(c.isError, true);
      assert.equal(parseToolPayload(c).error.code, "RESTAURANT_CLOSED");
    } finally {
      await clientVeg.close();
    }

    const jainUser = await getEvalToken({
      diet: "jain",
      allergens: [],
      city: "Mumbai",
      budget: 500,
    });
    const clientJain = await connectMcpClient(jainUser.token);
    try {
      const j = await clientJain.callTool({
        name: "add_to_cart",
        arguments: { dish_id: nonJainVegDish.id, quantity: 1 },
      });
      assert.equal(j.isError, true);
      assert.equal(parseToolPayload(j).error.code, "DIET_VIOLATION");
    } finally {
      await clientJain.close();
    }
  });

  it("enforces single-use, unexpired, cart-bound, user-scoped confirmation_id", async () => {
    const userA = await getEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
      address: "Indiranagar 100ft Rd, Bengaluru",
    });
    const userB = await getEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });

    const clientA = await connectMcpClient(userA.token);
    const clientB = await connectMcpClient(userB.token);
    try {
      await clientA.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 1 },
      });

      // Fake confirmation_id rejected
      const fakeRes = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: "CNF_FAKE000000" },
      });
      assert.equal(fakeRes.isError, true);
      assert.equal(parseToolPayload(fakeRes).error.code, "INVALID_CONFIRMATION");

      // Get real preview
      const preview1 = parseToolPayload(
        await clientA.callTool({ name: "preview_order", arguments: {} })
      );
      assert.ok(preview1.confirmation_id.startsWith("CNF_"));
      assert.equal(preview1.delivery_address, "Indiranagar 100ft Rd, Bengaluru");

      // Cross-user replay blocked
      const crossUser = await clientB.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview1.confirmation_id },
      });
      assert.equal(crossUser.isError, true);
      assert.equal(parseToolPayload(crossUser).error.code, "INVALID_CONFIRMATION");

      // Mutating cart after preview invalidates confirmation_id
      await clientA.callTool({
        name: "update_cart_item",
        arguments: { dish_id: "D0001", quantity: 2 },
      });
      const stale = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview1.confirmation_id },
      });
      assert.equal(stale.isError, true);
      assert.equal(parseToolPayload(stale).error.code, "CART_CHANGED_AFTER_PREVIEW");

      // Fresh preview and expired test
      const previewExpired = parseToolPayload(
        await clientA.callTool({ name: "preview_order", arguments: {} })
      );
      db.prepare("UPDATE order_confirmations SET expires_at = ? WHERE id = ?").run(
        new Date(Date.now() - 10_000).toISOString(),
        previewExpired.confirmation_id
      );
      const expired = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: previewExpired.confirmation_id },
      });
      assert.equal(expired.isError, true);
      assert.equal(parseToolPayload(expired).error.code, "CONFIRMATION_EXPIRED");

      // Fresh preview -> place -> track -> replay blocked -> cancel
      const previewOk = parseToolPayload(
        await clientA.callTool({ name: "preview_order", arguments: {} })
      );
      const placed = parseToolPayload(
        await clientA.callTool({
          name: "place_order",
          arguments: { confirmation_id: previewOk.confirmation_id },
        })
      );
      assert.equal(placed.order.status, "PLACED");
      assert.equal(
        placed.order.delivery_address,
        "Indiranagar 100ft Rd, Bengaluru"
      );

      // Replay of same confirmation_id fails
      const replay = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: previewOk.confirmation_id },
      });
      assert.equal(replay.isError, true);
      assert.equal(parseToolPayload(replay).error.code, "CONFIRMATION_ALREADY_USED");

      const tracked = parseToolPayload(
        await clientA.callTool({
          name: "track_order",
          arguments: { order_id: placed.order.id },
        })
      );
      assert.equal(tracked.order.id, placed.order.id);

      const cancelled = parseToolPayload(
        await clientA.callTool({
          name: "cancel_order",
          arguments: { order_id: placed.order.id },
        })
      );
      assert.equal(cancelled.order.status, "CANCELLED");
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });

  it("requires explicit high-value confirmation when order total exceeds ₹2,000", async () => {
    const user = await getEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 5000,
    });
    const client = await connectMcpClient(user.token);
    try {
      // D0001 is ₹343; qty 7 = ₹2,401 (> ₹2,000)
      await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 7 },
      });

      const preview = parseToolPayload(
        await client.callTool({ name: "preview_order", arguments: {} })
      );
      assert.ok(preview.total > 2000);
      assert.equal(preview.requires_high_value_ack, true);
      assert.ok(preview.high_value_warning);

      // Fails without confirm_high_value: true
      const blocked = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview.confirmation_id },
      });
      assert.equal(blocked.isError, true);
      assert.equal(
        parseToolPayload(blocked).error.code,
        "HIGH_VALUE_CONFIRMATION_REQUIRED"
      );

      // Succeeds with explicit confirm_high_value: true
      const okOrder = await client.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: preview.confirmation_id,
          confirm_high_value: true,
        },
      });
      assert.equal(okOrder.isError ?? false, false);
      assert.equal(parseToolPayload(okOrder).order.status, "PLACED");
    } finally {
      await client.close();
    }
  });
});
