import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { isExplicitConfirmation } from "../src/agent/genieAgent.js";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import { seedDatabase } from "../src/db/seed.js";
import { OrderSimulator } from "../src/services/orderService.js";

let db: DatabaseSync;
let server: http.Server;
let baseUrl: string;
let simulator: OrderSimulator;

async function req(
  path: string,
  options: { method?: string; body?: unknown; token?: string } = {}
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

before(async () => {
  db = openDatabase(":memory:");
  seedDatabase(db);
  simulator = new OrderSimulator(db, 0);
  const app = createApp(db);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  simulator.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

describe("Genie Agent helpers, preferences & live SSE (Day 3)", () => {
  it("detects explicit English and Hinglish confirmations while rejecting negations", () => {
    assert.equal(isExplicitConfirmation("yes"), true);
    assert.equal(isExplicitConfirmation("Yes, please place the order!"), true);
    assert.equal(isExplicitConfirmation("haan order kar do"), true);
    assert.equal(isExplicitConfirmation("bilkul, confirm"), true);
    assert.equal(isExplicitConfirmation("no, wait"), false);
    assert.equal(isExplicitConfirmation("don't order yet"), false);
    assert.equal(isExplicitConfirmation("nahi, swap the paneer"), false);
    assert.equal(isExplicitConfirmation("can you add a dessert?"), false);
    assert.equal(isExplicitConfirmation("order something spicy under 300"), false);
  });

  it("derives preference memory from past orders (G2)", async () => {
    const evalRes = await req("/api/eval/token", {
      method: "POST",
      body: { diet: "veg", allergens: [], city: "Bengaluru", budget: 800 },
    });
    const token = evalRes.data.token as string;

    const emptyPrefs = await req("/api/preferences", { token });
    assert.equal(emptyPrefs.status, 200);
    assert.equal(emptyPrefs.data.preferences.total_orders, 0);
    assert.equal(emptyPrefs.data.preferences.usual_suggestion, null);

    // Place an order with D0001 qty 2
    await req("/api/cart/items", {
      method: "POST",
      token,
      body: { dish_id: "D0001", quantity: 2 },
    });
    const order = await req("/api/orders", { method: "POST", token });
    assert.equal(order.status, 201);

    const prefs = await req("/api/preferences", { token });
    assert.equal(prefs.status, 200);
    assert.equal(prefs.data.preferences.total_orders, 1);
    assert.equal(prefs.data.preferences.favorite_restaurant.id, "R001");
    assert.equal(prefs.data.preferences.top_dishes[0].dish_id, "D0001");
    assert.ok(prefs.data.preferences.usual_suggestion.includes("Mysore Masala Dosa"));
  });

  it("pushes live order lifecycle updates over GET /api/orders/stream SSE (G3)", async () => {
    const evalRes = await req("/api/eval/token", {
      method: "POST",
      body: { diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 },
    });
    const token = evalRes.data.token as string;

    await req("/api/cart/items", {
      method: "POST",
      token,
      body: { dish_id: "D0001", quantity: 1 },
    });
    const placed = await req("/api/orders", { method: "POST", token });
    const orderId = placed.data.order.id as string;

    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/orders/stream`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get("content-type")?.includes("text/event-stream"));

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    // Wait for initial snapshot event
    const first = await reader.read();
    const firstText = decoder.decode(first.value);
    assert.ok(firstText.includes("event: snapshot"));

    // Advance order and verify live SSE push
    simulator.tick();
    const second = await reader.read();
    const secondText = decoder.decode(second.value);
    assert.ok(secondText.includes("event: order_update"));
    assert.ok(secondText.includes(orderId));
    assert.ok(secondText.includes("ACCEPTED"));

    controller.abort();
  });

  it("enforces auth and isolation on chat session routes", async () => {
    const noAuth = await req("/api/chat/sessions");
    assert.equal(noAuth.status, 401);

    const userA = await req("/api/eval/token", {
      method: "POST",
      body: { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 },
    });
    const sessions = await req("/api/chat/sessions", { token: userA.data.token });
    assert.equal(sessions.status, 200);
    assert.deepEqual(sessions.data.sessions, []);
  });
});
