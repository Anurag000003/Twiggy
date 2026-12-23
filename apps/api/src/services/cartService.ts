import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  CartDTO,
  CartItemDTO,
  DishRecord,
  RestaurantRecord,
  UserProfile,
} from "../types/domain.js";
import { withTransaction } from "../db/database.js";
import { AppError, safeJsonParseArray } from "../utils/errors.js";
import {
  calculateDeliveryFee,
  calculateDistanceKm,
  computeEtaMinutes,
} from "./eta.js";
import { assertDishAllowedForUser } from "./guardrails.js";

function ensureCart(db: DatabaseSync, userId: string): { id: string; restaurant_id: string | null } {
  const existing = db
    .prepare("SELECT id, restaurant_id FROM carts WHERE user_id = ?")
    .get(userId) as { id: string; restaurant_id: string | null } | undefined;

  if (existing) return existing;

  const id = `C_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO carts (id, user_id, restaurant_id, updated_at) VALUES (?, ?, NULL, ?)"
  ).run(id, userId, now);
  return { id, restaurant_id: null };
}

export function getCart(db: DatabaseSync, user: UserProfile): CartDTO {
  const cart = ensureCart(db, user.id);

  const rows = db
    .prepare(
      `SELECT ci.quantity, d.*
       FROM cart_items ci
       JOIN dishes d ON d.id = ci.dish_id
       WHERE ci.cart_id = ?
       ORDER BY d.name ASC`
    )
    .all(cart.id) as unknown as Array<DishRecord & { quantity: number }>;

  if (rows.length === 0) {
    if (cart.restaurant_id !== null) {
      db.prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        cart.id
      );
    }
    return {
      restaurant_id: null,
      restaurant_name: null,
      restaurant_is_open: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      total: 0,
      distance_km: null,
      travel_minutes: null,
      eta_minutes: null,
    };
  }

  const restaurantId = rows[0].restaurant_id;
  const restaurant = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(restaurantId) as RestaurantRecord | undefined;

  const items: CartItemDTO[] = rows.map((row) => ({
    dish_id: row.id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: row.spice_level,
    allergens: safeJsonParseArray(row.allergens),
    unit_price: row.price,
    quantity: row.quantity,
    line_total: Math.round(row.price * row.quantity * 100) / 100,
    prep_minutes: row.prep_minutes,
  }));

  const subtotal = Math.round(items.reduce((sum, i) => sum + i.line_total, 0) * 100) / 100;
  const deliveryFee = calculateDeliveryFee(subtotal);
  const total = Math.round((subtotal + deliveryFee) * 100) / 100;
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));

  let distanceKm: number | null = null;
  let travelMinutes: number | null = null;
  let etaMinutes: number | null = null;

  if (restaurant) {
    distanceKm = calculateDistanceKm(
      user.lat,
      user.lng,
      restaurant.lat,
      restaurant.lng
    );
    const eta = computeEtaMinutes(maxPrep, distanceKm);
    travelMinutes = eta.travelMinutes;
    etaMinutes = eta.etaMinutes;
  }

  return {
    restaurant_id: restaurant?.id ?? restaurantId,
    restaurant_name: restaurant?.name ?? null,
    restaurant_is_open: restaurant ? Boolean(restaurant.is_open) : null,
    items,
    item_count: itemCount,
    subtotal,
    delivery_fee: deliveryFee,
    total,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    eta_minutes: etaMinutes,
  };
}

export interface AddCartItemInput {
  dish_id: string;
  quantity?: number;
  replace_cart?: boolean;
}

export function addCartItem(
  db: DatabaseSync,
  user: UserProfile,
  input: AddCartItemInput
): CartDTO {
  const quantity = input.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
    throw new AppError(400, "INVALID_QUANTITY", "Quantity must be an integer between 1 and 20.");
  }

  const dish = db
    .prepare("SELECT * FROM dishes WHERE id = ?")
    .get(input.dish_id) as DishRecord | undefined;

  if (!dish) {
    throw new AppError(404, "DISH_NOT_FOUND", `Dish ${input.dish_id} not found.`);
  }

  const restaurant = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(dish.restaurant_id) as RestaurantRecord | undefined;

  if (!restaurant) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${dish.restaurant_id} not found.`);
  }

  if (!restaurant.is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`
    );
  }

  // Code-level guardrails: never allow blocked allergens or diet violations into the cart
  assertDishAllowedForUser(user, {
    id: dish.id,
    name: dish.name,
    veg_type: dish.veg_type,
    jain_friendly: Boolean(dish.jain_friendly),
    allergens: safeJsonParseArray(dish.allergens),
  });

  withTransaction(db, () => {
    const cart = ensureCart(db, user.id);
    const now = new Date().toISOString();

    if (cart.restaurant_id && cart.restaurant_id !== restaurant.id) {
      if (!input.replace_cart) {
        throw new AppError(
          409,
          "DIFFERENT_RESTAURANT",
          "Your cart already has items from another restaurant. Clear the cart or pass replace_cart: true.",
          { current_restaurant_id: cart.restaurant_id, requested_restaurant_id: restaurant.id }
        );
      }
      db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(cart.id);
    }

    db.prepare("UPDATE carts SET restaurant_id = ?, updated_at = ? WHERE id = ?").run(
      restaurant.id,
      now,
      cart.id
    );

    const existingItem = db
      .prepare("SELECT id, quantity FROM cart_items WHERE cart_id = ? AND dish_id = ?")
      .get(cart.id, dish.id) as { id: string; quantity: number } | undefined;

    if (existingItem) {
      const nextQty = Math.min(20, existingItem.quantity + quantity);
      db.prepare("UPDATE cart_items SET quantity = ? WHERE id = ?").run(
        nextQty,
        existingItem.id
      );
    } else {
      db.prepare(
        "INSERT INTO cart_items (id, cart_id, dish_id, quantity) VALUES (?, ?, ?, ?)"
      ).run(`CI_${crypto.randomUUID()}`, cart.id, dish.id, quantity);
    }
  });

  return getCart(db, user);
}

export function updateCartItemQuantity(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string,
  quantity: number
): CartDTO {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 20) {
    throw new AppError(400, "INVALID_QUANTITY", "Quantity must be an integer between 0 and 20.");
  }

  const cart = ensureCart(db, user.id);
  const existing = db
    .prepare("SELECT id FROM cart_items WHERE cart_id = ? AND dish_id = ?")
    .get(cart.id, dishId) as { id: string } | undefined;

  if (!existing) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", `Dish ${dishId} is not in your cart.`);
  }

  withTransaction(db, () => {
    if (quantity === 0) {
      db.prepare("DELETE FROM cart_items WHERE id = ?").run(existing.id);
    } else {
      db.prepare("UPDATE cart_items SET quantity = ? WHERE id = ?").run(
        quantity,
        existing.id
      );
    }
    const remaining = db
      .prepare("SELECT COUNT(*) as cnt FROM cart_items WHERE cart_id = ?")
      .get(cart.id) as { cnt: number };
    db.prepare("UPDATE carts SET restaurant_id = ?, updated_at = ? WHERE id = ?").run(
      remaining.cnt === 0 ? null : cart.restaurant_id,
      new Date().toISOString(),
      cart.id
    );
  });

  return getCart(db, user);
}

export function removeCartItem(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string
): CartDTO {
  return updateCartItemQuantity(db, user, dishId, 0);
}

export function clearCart(db: DatabaseSync, user: UserProfile): CartDTO {
  const cart = ensureCart(db, user.id);
  withTransaction(db, () => {
    db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(cart.id);
    db.prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      cart.id
    );
  });
  return getCart(db, user);
}
