import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { createAuthMiddleware } from "../middleware/auth.js";
import {
  addCartItem,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItemQuantity,
} from "../services/cartService.js";
import {
  createOrderPreview,
  placeOrderWithConfirmation,
} from "../services/confirmationService.js";
import {
  advanceOrderStatus,
  cancelOrder,
  getOrderById,
  listOrders,
  placeOrderFromCart,
} from "../services/orderService.js";
import {
  getRestaurantById,
  getRestaurantMenu,
  searchRestaurants,
} from "../services/restaurantService.js";
import { AppError } from "../utils/errors.js";

const addCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(20).optional(),
  replace_cart: z.boolean().optional(),
});

const updateCartSchema = z.object({
  quantity: z.number().int().min(0).max(20),
});

const createOrderSchema = z.object({
  delivery_address: z.string().min(3).max(300).optional(),
  confirmation_id: z.string().min(1).optional(),
  confirm_high_value: z.boolean().optional(),
});

function parseBool(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return undefined;
}

function parseNumber(value: unknown): number | undefined {
  if (value === undefined || value === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

export function createCommerceRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, optionalAuth } = createAuthMiddleware(db);

  // Restaurants
  router.get("/restaurants", optionalAuth, (req, res, next) => {
    try {
      const vegParam =
        req.query.veg_type === "veg" ||
        req.query.veg_type === "egg" ||
        req.query.veg_type === "nonveg"
          ? req.query.veg_type
          : undefined;
      const sortParam =
        req.query.sort === "eta" ||
        req.query.sort === "price" ||
        req.query.sort === "rating"
          ? req.query.sort
          : undefined;

      const restaurants = searchRestaurants(
        db,
        {
          city: typeof req.query.city === "string" ? req.query.city : undefined,
          cuisine:
            typeof req.query.cuisine === "string" ? req.query.cuisine : undefined,
          q: typeof req.query.q === "string" ? req.query.q : undefined,
          min_rating: parseNumber(req.query.min_rating),
          price_band: parseNumber(req.query.price_band),
          is_open: parseBool(req.query.is_open),
          veg_type: vegParam,
          jain_only: parseBool(req.query.jain_only),
          max_price: parseNumber(req.query.max_price),
          max_eta: parseNumber(req.query.max_eta),
          sort: sortParam,
          limit: parseNumber(req.query.limit),
        },
        req.user
      );

      res.json({ count: restaurants.length, restaurants });
    } catch (err) {
      next(err);
    }
  });

  router.get("/restaurants/:id", optionalAuth, (req, res, next) => {
    try {
      const restaurant = getRestaurantById(db, req.params.id, req.user);
      res.json({ restaurant });
    } catch (err) {
      next(err);
    }
  });

  router.get("/restaurants/:id/menu", optionalAuth, (req, res, next) => {
    try {
      const vegParam =
        req.query.veg_type === "veg" ||
        req.query.veg_type === "egg" ||
        req.query.veg_type === "nonveg"
          ? req.query.veg_type
          : undefined;
      const excludeRaw =
        typeof req.query.exclude_allergens === "string"
          ? req.query.exclude_allergens.split(",").filter(Boolean)
          : [];

      const menu = getRestaurantMenu(
        db,
        req.params.id,
        {
          q: typeof req.query.q === "string" ? req.query.q : undefined,
          veg_type: vegParam,
          jain_friendly: parseBool(req.query.jain_friendly),
          max_price: parseNumber(req.query.max_price),
          min_spice: parseNumber(req.query.min_spice),
          max_spice: parseNumber(req.query.max_spice),
          min_rating: parseNumber(req.query.min_rating),
          exclude_allergens: excludeRaw,
          respect_profile: parseBool(req.query.respect_profile) ?? false,
        },
        req.user
      );

      res.json(menu);
    } catch (err) {
      next(err);
    }
  });

  // Cart (per-user isolated)
  router.get("/cart", requireAuth, (req, res, next) => {
    try {
      const cart = getCart(db, req.user!);
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.post("/cart/items", requireAuth, (req, res, next) => {
    try {
      const parsed = addCartSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid cart item payload.",
          parsed.error.flatten()
        );
      }
      const cart = addCartItem(db, req.user!, parsed.data);
      res.status(201).json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/cart/items/:dishId", requireAuth, (req, res, next) => {
    try {
      const parsed = updateCartSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid quantity payload.",
          parsed.error.flatten()
        );
      }
      const cart = updateCartItemQuantity(
        db,
        req.user!,
        req.params.dishId,
        parsed.data.quantity
      );
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/cart/items/:dishId", requireAuth, (req, res, next) => {
    try {
      const cart = removeCartItem(db, req.user!, req.params.dishId);
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/cart", requireAuth, (req, res, next) => {
    try {
      const cart = clearCart(db, req.user!);
      res.json({ cart });
    } catch (err) {
      next(err);
    }
  });

  // Orders (per-user isolated)
  router.post("/orders/preview", requireAuth, (req, res, next) => {
    try {
      const preview = createOrderPreview(db, req.user!);
      res.status(201).json({ preview });
    } catch (err) {
      next(err);
    }
  });

  router.post("/orders", requireAuth, (req, res, next) => {
    try {
      const parsed = createOrderSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid order payload.",
          parsed.error.flatten()
        );
      }
      const order = parsed.data.confirmation_id
        ? placeOrderWithConfirmation(db, req.user!, {
            confirmation_id: parsed.data.confirmation_id,
            confirm_high_value: parsed.data.confirm_high_value,
          })
        : placeOrderFromCart(
            db,
            req.user!,
            parsed.data.delivery_address,
            parsed.data.confirm_high_value
          );
      res.status(201).json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.get("/orders", requireAuth, (req, res, next) => {
    try {
      const orders = listOrders(db, req.user!.id);
      res.json({ count: orders.length, orders });
    } catch (err) {
      next(err);
    }
  });

  router.get("/orders/:id", requireAuth, (req, res, next) => {
    try {
      const order = getOrderById(db, req.user!.id, req.params.id);
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.post("/orders/:id/cancel", requireAuth, (req, res, next) => {
    try {
      const order = cancelOrder(db, req.user!.id, req.params.id);
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  router.post("/orders/:id/advance", requireAuth, (req, res, next) => {
    try {
      const order = advanceOrderStatus(db, req.params.id, req.user!.id);
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
