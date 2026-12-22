import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { createAuthMiddleware } from "../middleware/auth.js";
import {
  authenticateUser,
  createEvalUser,
  createUser,
  updateUserProfile,
} from "../services/userService.js";
import { AppError } from "../utils/errors.js";

const dietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(100),
  address: z.string().min(3).max(300),
  city: z.string().min(2).max(60),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: dietSchema.default("veg"),
  allergens: z.array(z.string()).default([]),
  default_budget: z.number().positive().max(50000).default(500),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profilePatchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  address: z.string().min(3).max(300).optional(),
  city: z.string().min(2).max(60).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().positive().max(50000).optional(),
});

const evalTokenSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string()).default([]),
  city: z.string().min(2).max(60),
  budget: z.number().positive().max(50000).default(500),
  name: z.string().min(1).max(100).optional(),
  address: z.string().min(3).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

function parseOrThrow<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Invalid request payload.",
      result.error.flatten()
    );
  }
  return result.data;
}

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.post("/auth/signup", (req, res, next) => {
    try {
      const payload = parseOrThrow(signupSchema, req.body);
      const result = createUser(db, payload);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/auth/login", (req, res, next) => {
    try {
      const payload = parseOrThrow(loginSchema, req.body);
      const result = authenticateUser(db, payload.email, payload.password);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/profile", requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  router.patch("/profile", requireAuth, (req, res, next) => {
    try {
      const patch = parseOrThrow(profilePatchSchema, req.body);
      const user = updateUserProfile(db, req.user!.id, patch);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  // Required contract for automated evaluations
  router.post("/eval/token", (req, res, next) => {
    try {
      const payload = parseOrThrow(evalTokenSchema, req.body);
      const result = createEvalUser(db, payload);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
