import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import { seedDatabase } from "../src/db/seed.js";
import { OrderSimulator } from "../src/services/orderService.js";
import type { DatabaseSync } from "node:sqlite";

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

describe("Twiggy Commerce API (Day 1)", () => {
  it("reports healthy status with seeded 120 restaurants and 3000 dishes", async () => {
    const { status, data } = await req("/api/health");
    assert.equal(status, 200);
    assert.equal(data.status, "ok");
    assert.equal(data.restaurants, 120);
    assert.equal(data.dishes, 3000);
  });

  it("handles signup, duplicate check, login, and profile update", async () => {
    const signup = await req("/api/auth/signup", {
      method: "POST",
      body: {
        email: "anurag@example.com",
        password: "strongpassword1",
        name: "Anurag",
        address: "MG Road, Bengaluru",
        city: "Bengaluru",
        diet: "veg",
        allergens: ["peanuts"],
        default_budget: 450,
      },
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.data.token);
    assert.equal(signup.data.user.email, "anurag@example.com");
    assert.deepEqual(signup.data.user.allergens, ["peanut"]);
    assert.equal("password_hash" in signup.data.user, false);

    const dup = await req("/api/auth/signup", {
      method: "POST",
      body: {
        email: "anurag@example.com",
        password: "strongpassword1",
        name: "Anurag Dup",
        address: "MG Road",
        city: "Bengaluru",
      },
    });
    assert.equal(dup.status, 409);

    const badLogin = await req("/api/auth/login", {
      method: "POST",
      body: { email: "anurag@example.com", password: "wrong" },
    });
    assert.equal(badLogin.status, 401);

    const login = await req("/api/auth/login", {
      method: "POST",
      body: { email: "anurag@example.com", password: "strongpassword1" },
    });
    assert.equal(login.status, 200);
    const token = login.data.token as string;

    const patch = await req("/api/profile", {
      method: "PATCH",
      token,
      body: { default_budget: 600, allergens: ["peanut", "dairy"] },
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.data.user.default_budget, 600);
    assert.deepEqual(patch.data.user.allergens, ["peanut", "dairy"]);
  });

  it("supports POST /api/eval/token contract with fresh isolated users", async () => {
    const evalA = await req("/api/eval/token", {
      method: "POST",
      body: {
        diet: "jain",
        allergens: ["peanut"],
        city: "Mumbai",
        budget: 500,
      },
    });
    const evalB = await req("/api/eval/token", {
      method: "POST",
      body: {
        diet: "nonveg",
        allergens: [],
        city: "Delhi",
        budget: 800,
      },
    });
    assert.equal(evalA.status, 201);
    assert.equal(evalB.status, 201);
    assert.notEqual(evalA.data.token, evalB.data.token);
    assert.notEqual(evalA.data.user.id, evalB.data.user.id);
    assert.equal(evalA.data.user.diet, "jain");
    assert.equal(evalA.data.user.is_eval, true);

    const profileA = await req("/api/profile", { token: evalA.data.token });
    assert.equal(profileA.status, 200);
    assert.equal(profileA.data.user.city, "Mumbai");
  });

  it("filters restaurants and computes ETA = prep_minutes + travel_minutes", async () => {
    const { status, data } = await req(
      "/api/restaurants?city=Bengaluru&is_open=true&sort=eta"
    );
    assert.equal(status, 200);
    assert.ok(data.restaurants.length > 0);
    for (const r of data.restaurants) {
      assert.equal(r.city, "Bengaluru");
      assert.equal(r.is_open, true);
      assert.ok(typeof r.eta_minutes === "number" && r.eta_minutes > 0);
      assert.ok(typeof r.distance_km === "number");
    }

    const menu = await req("/api/restaurants/R001/menu");
    assert.equal(menu.status, 200);
    assert.equal(menu.data.restaurant.id, "R001");
    assert.equal(menu.data.dishes.length, 25);
    const d1 = menu.data.dishes.find((d: any) => d.id === "D0001");
    assert.ok(d1);
    assert.equal(d1.eta_minutes, d1.prep_minutes + d1.travel_minutes);
  });

  it("respects user profile when respect_profile=true on menu fetch", async () => {
    const evalRes = await req("/api/eval/token", {
      method: "POST",
      body: {
        diet: "veg",
        allergens: ["peanut", "dairy"],
        city: "Bengaluru",
        budget: 500,
      },
    });
    const menu = await req("/api/restaurants/R001/menu?respect_profile=true", {
      token: evalRes.data.token,
    });
    assert.equal(menu.status, 200);
    for (const d of menu.data.dishes) {
      assert.equal(d.veg_type, "veg");
      assert.equal(d.allergens.includes("peanut"), false);
      assert.equal(d.allergens.includes("dairy"), false);
    }
  });

  it("blocks adding items from closed restaurants", async () => {
    const evalRes = await req("/api/eval/token", {
      method: "POST",
      body: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 },
    });
    const closedMenu = await req("/api/restaurants/R013/menu");
    assert.equal(closedMenu.data.restaurant.is_open, false);
    const closedDishId = closedMenu.data.dishes[0].id;

    const add = await req("/api/cart/items", {
      method: "POST",
      token: evalRes.data.token,
      body: { dish_id: closedDishId, quantity: 1 },
    });
    assert.equal(add.status, 409);
    assert.equal(add.data.error.code, "RESTAURANT_CLOSED");
  });

  it("isolates carts and orders per user and enforces single-restaurant carts", async () => {
    const user1 = await req("/api/eval/token", {
      method: "POST",
      body: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 },
    });
    const user2 = await req("/api/eval/token", {
      method: "POST",
      body: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 },
    });

    const add1 = await req("/api/cart/items", {
      method: "POST",
      token: user1.data.token,
      body: { dish_id: "D0001", quantity: 2 },
    });
    assert.equal(add1.status, 201);
    assert.equal(add1.data.cart.item_count, 2);

    // User 2 cart remains empty
    const cart2 = await req("/api/cart", { token: user2.data.token });
    assert.equal(cart2.data.cart.item_count, 0);

    // Adding from another open restaurant (R002) fails without replace_cart
    const r2Menu = await req("/api/restaurants/R002/menu");
    const r2Dish = r2Menu.data.dishes[0].id;
    const conflict = await req("/api/cart/items", {
      method: "POST",
      token: user1.data.token,
      body: { dish_id: r2Dish, quantity: 1 },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.error.code, "DIFFERENT_RESTAURANT");

    // Place order for user 1
    const orderRes = await req("/api/orders", {
      method: "POST",
      token: user1.data.token,
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.data.order.id;
    assert.equal(orderRes.data.order.status, "PLACED");

    // User 1 cart cleared after placement
    const cart1After = await req("/api/cart", { token: user1.data.token });
    assert.equal(cart1After.data.cart.item_count, 0);

    // User 2 cannot read or cancel user 1's order
    const forbiddenRead = await req(`/api/orders/${orderId}`, {
      token: user2.data.token,
    });
    assert.equal(forbiddenRead.status, 404);

    // Advance lifecycle via simulator
    simulator.tick();
    assert.equal(
      (await req(`/api/orders/${orderId}`, { token: user1.data.token })).data.order.status,
      "ACCEPTED"
    );
    simulator.tick();
    assert.equal(
      (await req(`/api/orders/${orderId}`, { token: user1.data.token })).data.order.status,
      "PREPARING"
    );

    // Cannot cancel once PREPARING
    const cancelLate = await req(`/api/orders/${orderId}/cancel`, {
      method: "POST",
      token: user1.data.token,
    });
    assert.equal(cancelLate.status, 409);

    simulator.tick();
    assert.equal(
      (await req(`/api/orders/${orderId}`, { token: user1.data.token })).data.order.status,
      "OUT_FOR_DELIVERY"
    );
    simulator.tick();
    const delivered = await req(`/api/orders/${orderId}`, {
      token: user1.data.token,
    });
    assert.equal(delivered.data.order.status, "DELIVERED");
    assert.equal(delivered.data.order.events.length, 5);
  });

  it("allows cancelling an order in PLACED state", async () => {
    const user = await req("/api/eval/token", {
      method: "POST",
      body: { diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 },
    });
    await req("/api/cart/items", {
      method: "POST",
      token: user.data.token,
      body: { dish_id: "D0001", quantity: 1 },
    });
    const order = await req("/api/orders", {
      method: "POST",
      token: user.data.token,
    });
    const cancel = await req(`/api/orders/${order.data.order.id}/cancel`, {
      method: "POST",
      token: user.data.token,
    });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.data.order.status, "CANCELLED");
  });
});
