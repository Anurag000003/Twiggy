import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "../db/database.js";
import {
  CANCELLABLE_STATUSES,
  ORDER_FLOW,
  type OrderDTO,
  type OrderEventDTO,
  type OrderItemDTO,
  type OrderStatus,
  type RestaurantRecord,
  type UserProfile,
} from "../types/domain.js";
import { AppError, safeJsonParseArray } from "../utils/errors.js";
import { getCart } from "./cartService.js";
import {
  HIGH_VALUE_THRESHOLD_INR,
  assertItemsAllowedForUser,
  requiresHighValueConfirmation,
} from "./guardrails.js";
import { orderEventBus } from "./orderEvents.js";

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: "Order received by Twiggy.",
  ACCEPTED: "Restaurant accepted your order.",
  PREPARING: "Kitchen is preparing your food.",
  OUT_FOR_DELIVERY: "Delivery partner picked up your order.",
  DELIVERED: "Order delivered. Enjoy your meal!",
  CANCELLED: "Order cancelled by user.",
};

interface RawOrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  total: number;
  delivery_address: string;
  delivery_lat: number;
  delivery_lng: number;
  eta_minutes: number;
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
}

function hydrateOrder(db: DatabaseSync, row: RawOrderRow): OrderDTO {
  const itemRows = db
    .prepare("SELECT * FROM order_items WHERE order_id = ?")
    .all(row.id) as unknown as Array<{
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: number;
    allergens: string;
  }>;

  const eventRows = db
    .prepare(
      "SELECT status, note, created_at FROM order_events WHERE order_id = ? ORDER BY created_at ASC, rowid ASC"
    )
    .all(row.id) as unknown as OrderEventDTO[];

  const items: OrderItemDTO[] = itemRows.map((i) => ({
    dish_id: i.dish_id,
    dish_name: i.dish_name,
    unit_price: i.unit_price,
    quantity: i.quantity,
    line_total: Math.round(i.unit_price * i.quantity * 100) / 100,
    veg_type: i.veg_type,
    jain_friendly: Boolean(i.jain_friendly),
    allergens: safeJsonParseArray(i.allergens),
  }));

  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    total: row.total,
    delivery_address: row.delivery_address,
    delivery_lat: row.delivery_lat,
    delivery_lng: row.delivery_lng,
    eta_minutes: row.eta_minutes,
    placed_at: row.placed_at,
    updated_at: row.updated_at,
    cancelled_at: row.cancelled_at,
    items,
    events: eventRows,
  };
}

export function placeOrderFromCart(
  db: DatabaseSync,
  user: UserProfile,
  deliveryAddressOverride?: string,
  confirmHighValue?: boolean
): OrderDTO {
  const cart = getCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new AppError(400, "EMPTY_CART", "Cannot place an order with an empty cart.");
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

  // Re-check diet & allergen guardrails even on direct REST order placement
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

  if (requiresHighValueConfirmation(cart.total) && confirmHighValue !== true) {
    throw new AppError(
      409,
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total is ₹${cart.total} (above ₹${HIGH_VALUE_THRESHOLD_INR}). Explicit confirmation is required (pass confirm_high_value: true).`,
      { total: cart.total, threshold: HIGH_VALUE_THRESHOLD_INR }
    );
  }

  const orderId = `ORD_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const now = new Date().toISOString();
  const deliveryAddress = deliveryAddressOverride?.trim() || user.address;

  withTransaction(db, () => {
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
      deliveryAddress,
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
    ).run(`OE_${crypto.randomUUID()}`, orderId, STATUS_NOTES.PLACED, now);

    // Clear user's cart after order placement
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

export function listOrders(db: DatabaseSync, userId: string): OrderDTO[] {
  const rows = db
    .prepare(
      `SELECT o.*, r.name AS restaurant_name
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = ?
       ORDER BY o.placed_at DESC`
    )
    .all(userId) as unknown as RawOrderRow[];

  return rows.map((row) => hydrateOrder(db, row));
}

export function getOrderById(
  db: DatabaseSync,
  userId: string,
  orderId: string
): OrderDTO {
  const row = db
    .prepare(
      `SELECT o.*, r.name AS restaurant_name
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = ? AND o.user_id = ?`
    )
    .get(orderId, userId) as RawOrderRow | undefined;

  if (!row) {
    throw new AppError(404, "ORDER_NOT_FOUND", `Order ${orderId} not found.`);
  }

  return hydrateOrder(db, row);
}

export function cancelOrder(
  db: DatabaseSync,
  userId: string,
  orderId: string
): OrderDTO {
  const order = getOrderById(db, userId, orderId);

  if (order.status === "CANCELLED") {
    throw new AppError(409, "ALREADY_CANCELLED", "This order is already cancelled.");
  }

  if (!CANCELLABLE_STATUSES.has(order.status)) {
    throw new AppError(
      409,
      "CANNOT_CANCEL",
      `Cannot cancel order while status is ${order.status}. Cancellation is allowed only in PLACED or ACCEPTED states.`
    );
  }

  const now = new Date().toISOString();
  withTransaction(db, () => {
    db.prepare(
      "UPDATE orders SET status = 'CANCELLED', cancelled_at = ?, updated_at = ? WHERE id = ? AND user_id = ?"
    ).run(now, now, orderId, userId);

    db.prepare(
      "INSERT INTO order_events (id, order_id, status, note, created_at) VALUES (?, ?, 'CANCELLED', ?, ?)"
    ).run(`OE_${crypto.randomUUID()}`, orderId, STATUS_NOTES.CANCELLED, now);
  });

  const cancelled = getOrderById(db, userId, orderId);
  orderEventBus.emitOrderUpdate(cancelled);
  return cancelled;
}

export function advanceOrderStatus(
  db: DatabaseSync,
  orderId: string,
  userId?: string
): OrderDTO | null {
  const where = userId ? "id = ? AND user_id = ?" : "id = ?";
  const args = userId ? [orderId, userId] : [orderId];

  const row = db
    .prepare(`SELECT id, user_id, status FROM orders WHERE ${where}`)
    .get(...args) as { id: string; user_id: string; status: OrderStatus } | undefined;

  if (!row) {
    if (userId) {
      throw new AppError(404, "ORDER_NOT_FOUND", `Order ${orderId} not found.`);
    }
    return null;
  }

  if (row.status === "CANCELLED" || row.status === "DELIVERED") {
    return getOrderById(db, row.user_id, row.id);
  }

  const currentIdx = ORDER_FLOW.indexOf(row.status);
  const nextStatus = ORDER_FLOW[currentIdx + 1];
  if (!nextStatus) {
    return getOrderById(db, row.user_id, row.id);
  }

  const now = new Date().toISOString();
  withTransaction(db, () => {
    db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(
      nextStatus,
      now,
      row.id
    );
    db.prepare(
      "INSERT INTO order_events (id, order_id, status, note, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(`OE_${crypto.randomUUID()}`, row.id, nextStatus, STATUS_NOTES[nextStatus], now);
  });

  const updated = getOrderById(db, row.user_id, row.id);
  orderEventBus.emitOrderUpdate(updated);
  return updated;
}

export class OrderSimulator {
  private timer: NodeJS.Timeout | null = null;
  private readonly db: DatabaseSync;
  private readonly intervalMs: number;
  private readonly onTransition?: (order: OrderDTO) => void;

  constructor(
    db: DatabaseSync,
    intervalMs: number,
    onTransition?: (order: OrderDTO) => void
  ) {
    this.db = db;
    this.intervalMs = intervalMs;
    this.onTransition = onTransition;
  }

  tick(): OrderDTO[] {
    const active = this.db
      .prepare(
        "SELECT id FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')"
      )
      .all() as Array<{ id: string }>;

    const updated: OrderDTO[] = [];
    for (const row of active) {
      const next = advanceOrderStatus(this.db, row.id);
      if (next) {
        updated.push(next);
        this.onTransition?.(next);
      }
    }
    return updated;
  }

  start(): void {
    if (this.timer || this.intervalMs <= 0) return;
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        console.error("OrderSimulator tick failed:", err);
      }
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
