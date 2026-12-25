import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "../db/database.js";
import type {
  CartDTO,
  OrderDTO,
  RestaurantRecord,
  UserProfile,
} from "../types/domain.js";
import { AppError } from "../utils/errors.js";
import { getCart } from "./cartService.js";
import {
  HIGH_VALUE_THRESHOLD_INR,
  assertItemsAllowedForUser,
  requiresHighValueConfirmation,
} from "./guardrails.js";
import { getOrderById } from "./orderService.js";
import { orderEventBus } from "./orderEvents.js";

export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

interface ConfirmationRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  items_json: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  delivery_address: string;
  requires_high_value_ack: number;
  high_value_confirmed: number;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface OrderPreviewDTO {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant_id: string;
  restaurant_name: string;
  items: CartDTO["items"];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number | null;
  delivery_address: string;
  default_budget: number;
  exceeds_default_budget: boolean;
  budget_delta: number;
  requires_high_value_ack: boolean;
  high_value_threshold: number;
  high_value_warning: string | null;
}

function canonicalizeCartItems(cart: CartDTO): string {
  const normalized = [...cart.items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((item) => ({
      dish_id: item.dish_id,
      name: item.name,
      unit_price: item.unit_price,
      quantity: item.quantity,
    }));
  return JSON.stringify(normalized);
}

export function createOrderPreview(
  db: DatabaseSync,
  user: UserProfile,
  ttlMs: number = CONFIRMATION_TTL_MS
): OrderPreviewDTO {
  const cart = getCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new AppError(
      400,
      "EMPTY_CART",
      "Your cart is empty. Add at least one dish before previewing an order."
    );
  }

  const restaurant = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(cart.restaurant_id) as RestaurantRecord | undefined;

  if (!restaurant) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", "Restaurant no longer exists.");
  }

  if (!restaurant.is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot take orders.`
    );
  }

  // Defense-in-depth: re-check diet and allergen guardrails on every cart item
  assertItemsAllowedForUser(
    user,
    cart.items.map((item) => ({
      id: item.dish_id,
      name: item.name,
      veg_type: item.veg_type,
      jain_friendly: item.jain_friendly,
      allergens: item.allergens,
    }))
  );

  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttlMs).toISOString();
  const confirmationId = `CNF_${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const highValue = requiresHighValueConfirmation(cart.total);
  const exceedsBudget = cart.total > user.default_budget;
  const budgetDelta = Math.round((cart.total - user.default_budget) * 100) / 100;

  // Delivery address is locked to the authenticated user's profile address
  // so untrusted restaurant text can never redirect deliveries.
  const lockedAddress = user.address;

  db.prepare(
    `INSERT INTO order_confirmations (
      id, user_id, restaurant_id, items_json, subtotal, delivery_fee, total,
      delivery_address, requires_high_value_ack, high_value_confirmed, expires_at, used_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)`
  ).run(
    confirmationId,
    user.id,
    restaurant.id,
    canonicalizeCartItems(cart),
    cart.subtotal,
    cart.delivery_fee,
    cart.total,
    lockedAddress,
    highValue ? 1 : 0,
    expiresAt,
    createdAt
  );

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    expires_in_seconds: Math.max(0, Math.round(ttlMs / 1000)),
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    delivery_address: lockedAddress,
    default_budget: user.default_budget,
    exceeds_default_budget: exceedsBudget,
    budget_delta: budgetDelta,
    requires_high_value_ack: highValue,
    high_value_threshold: HIGH_VALUE_THRESHOLD_INR,
    high_value_warning: highValue
      ? `This order totals ₹${cart.total}, which exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Ask the user for explicit re-confirmation before calling place_order with confirm_high_value: true.`
      : null,
  };
}

export interface PlaceConfirmedOrderOptions {
  confirmation_id?: string;
  confirm_high_value?: boolean;
}

export function placeOrderWithConfirmation(
  db: DatabaseSync,
  user: UserProfile,
  opts: PlaceConfirmedOrderOptions
): OrderDTO {
  const confirmationId = opts.confirmation_id?.trim();
  if (!confirmationId) {
    throw new AppError(
      400,
      "CONFIRMATION_REQUIRED",
      "A valid confirmation_id from preview_order is required before placing an order."
    );
  }

  let orderId = "";

  withTransaction(db, () => {
    const confirmation = db
      .prepare("SELECT * FROM order_confirmations WHERE id = ? AND user_id = ?")
      .get(confirmationId, user.id) as ConfirmationRow | undefined;

    if (!confirmation) {
      throw new AppError(
        403,
        "INVALID_CONFIRMATION",
        "Confirmation ID is invalid or does not belong to this user."
      );
    }

    if (confirmation.used_at !== null) {
      throw new AppError(
        409,
        "CONFIRMATION_ALREADY_USED",
        "This confirmation ID has already been used. Call preview_order again."
      );
    }

    const nowMs = Date.now();
    if (new Date(confirmation.expires_at).getTime() <= nowMs) {
      throw new AppError(
        410,
        "CONFIRMATION_EXPIRED",
        "This confirmation ID has expired. Call preview_order to get a fresh one."
      );
    }

    const cart = getCart(db, user);
    if (cart.items.length === 0 || !cart.restaurant_id) {
      throw new AppError(
        400,
        "EMPTY_CART",
        "Your cart is empty. Cannot place order."
      );
    }

    if (
      cart.restaurant_id !== confirmation.restaurant_id ||
      canonicalizeCartItems(cart) !== confirmation.items_json ||
      Math.abs(cart.total - confirmation.total) > 0.01
    ) {
      throw new AppError(
        409,
        "CART_CHANGED_AFTER_PREVIEW",
        "Your cart changed after preview_order. Call preview_order again to get a new confirmation_id."
      );
    }

    const restaurant = db
      .prepare("SELECT * FROM restaurants WHERE id = ?")
      .get(cart.restaurant_id) as RestaurantRecord | undefined;

    if (!restaurant || !restaurant.is_open) {
      throw new AppError(
        409,
        "RESTAURANT_CLOSED",
        `${restaurant?.name ?? cart.restaurant_id} is currently closed and cannot accept orders.`
      );
    }

    // Re-check diet & allergen guardrails atomically at order placement
    assertItemsAllowedForUser(
      user,
      cart.items.map((item) => ({
        id: item.dish_id,
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      }))
    );

    if (
      (confirmation.requires_high_value_ack ||
        requiresHighValueConfirmation(cart.total)) &&
      opts.confirm_high_value !== true
    ) {
      throw new AppError(
        409,
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Order total is ₹${cart.total} (above ₹${HIGH_VALUE_THRESHOLD_INR}). Explicit user confirmation is required (pass confirm_high_value: true).`,
        { total: cart.total, threshold: HIGH_VALUE_THRESHOLD_INR }
      );
    }

    const now = new Date(nowMs).toISOString();
    const markUsed = db
      .prepare(
        "UPDATE order_confirmations SET used_at = ?, high_value_confirmed = ? WHERE id = ? AND used_at IS NULL"
      )
      .run(
        now,
        requiresHighValueConfirmation(cart.total) ? 1 : 0,
        confirmation.id
      );

    if (markUsed.changes !== 1) {
      throw new AppError(
        409,
        "CONFIRMATION_ALREADY_USED",
        "This confirmation ID has already been used."
      );
    }

    orderId = `ORD_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    db.prepare(
      `INSERT INTO orders (
        id, user_id, restaurant_id, status, subtotal, delivery_fee, total,
        delivery_address, delivery_lat, delivery_lng, eta_minutes, placed_at, updated_at
      ) VALUES (?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      user.id,
      restaurant.id,
      cart.subtotal,
      cart.delivery_fee,
      cart.total,
      confirmation.delivery_address,
      user.lat,
      user.lng,
      cart.eta_minutes ?? 30,
      now,
      now
    );

    const insertItem = db.prepare(
      `INSERT INTO order_items (id, order_id, dish_id, dish_name, unit_price, quantity, veg_type, jain_friendly, allergens)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of cart.items) {
      insertItem.run(
        `OI_${crypto.randomUUID()}`,
        orderId,
        item.dish_id,
        item.name,
        item.unit_price,
        item.quantity,
        item.veg_type,
        item.jain_friendly ? 1 : 0,
        JSON.stringify(item.allergens)
      );
    }

    db.prepare(
      "INSERT INTO order_events (id, order_id, status, note, created_at) VALUES (?, ?, 'PLACED', ?, ?)"
    ).run(
      `OE_${crypto.randomUUID()}`,
      orderId,
      "Order received by Twiggy.",
      now
    );

    const userCart = db
      .prepare("SELECT id FROM carts WHERE user_id = ?")
      .get(user.id) as { id: string } | undefined;
    if (userCart) {
      db.prepare("DELETE FROM cart_items WHERE cart_id = ?").run(userCart.id);
      db.prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE id = ?").run(
        now,
        userCart.id
      );
    }
  });

  const order = getOrderById(db, user.id, orderId);
  orderEventBus.emitOrderUpdate(order);
  return order;
}
