import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { normalizeCity, resolveCityCoords } from "../config/env.js";
import type { Diet, UserProfile, UserRecord } from "../types/domain.js";
import { hashPassword, signToken, verifyPassword } from "../utils/crypto.js";
import {
  AppError,
  normalizeAllergens,
  safeJsonParseArray,
} from "../utils/errors.js";

export function toUserProfile(row: UserRecord): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: safeJsonParseArray(row.allergens),
    default_budget: row.default_budget,
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at,
  };
}

export interface CreateUserInput {
  email: string;
  password: string;
  name: string;
  address: string;
  city: string;
  lat?: number;
  lng?: number;
  diet: Diet;
  allergens?: string[];
  default_budget?: number;
}

export function createUser(
  db: DatabaseSync,
  input: CreateUserInput
): { token: string; user: UserProfile } {
  const email = input.email.trim().toLowerCase();
  const existing = db
    .prepare("SELECT id FROM users WHERE email = ?")
    .get(email) as { id: string } | undefined;

  if (existing) {
    throw new AppError(
      409,
      "EMAIL_EXISTS",
      "An account with this email already exists."
    );
  }

  const city = normalizeCity(input.city);
  const coords = resolveCityCoords(city);
  const id = `U_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const allergens = normalizeAllergens(input.allergens ?? []);

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens, default_budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    email,
    hashPassword(input.password),
    input.name.trim(),
    input.address.trim(),
    city,
    input.lat ?? coords.lat,
    input.lng ?? coords.lng,
    input.diet,
    JSON.stringify(allergens),
    input.default_budget ?? 500,
    now
  );

  db.prepare(
    `INSERT INTO carts (id, user_id, restaurant_id, updated_at) VALUES (?, ?, NULL, ?)`
  ).run(`C_${crypto.randomUUID()}`, id, now);

  const user = getUserProfileById(db, id);
  const token = signToken({ sub: user.id, email: user.email, is_eval: false });
  return { token, user };
}

export function authenticateUser(
  db: DatabaseSync,
  emailRaw: string,
  password: string
): { token: string; user: UserProfile } {
  const email = emailRaw.trim().toLowerCase();
  const row = db
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email) as UserRecord | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new AppError(
      401,
      "INVALID_CREDENTIALS",
      "Invalid email or password."
    );
  }

  const user = toUserProfile(row);
  const token = signToken({
    sub: user.id,
    email: user.email,
    is_eval: user.is_eval,
  });
  return { token, user };
}

export interface EvalTokenInput {
  diet: Diet;
  allergens?: string[];
  city: string;
  budget?: number;
  name?: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export function createEvalUser(
  db: DatabaseSync,
  input: EvalTokenInput
): { token: string; user: UserProfile } {
  const id = `U_eval_${crypto.randomUUID()}`;
  const email = `eval+${crypto.randomUUID()}@twiggy.local`;
  const city = normalizeCity(input.city);
  const coords = resolveCityCoords(city);
  const now = new Date().toISOString();
  const allergens = normalizeAllergens(input.allergens ?? []);

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens, default_budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    id,
    email,
    hashPassword(crypto.randomBytes(24).toString("hex")),
    input.name?.trim() || "Eval User",
    input.address?.trim() || `${city} City Center`,
    city,
    input.lat ?? coords.lat,
    input.lng ?? coords.lng,
    input.diet,
    JSON.stringify(allergens),
    input.budget ?? 500,
    now
  );

  db.prepare(
    `INSERT INTO carts (id, user_id, restaurant_id, updated_at) VALUES (?, ?, NULL, ?)`
  ).run(`C_${crypto.randomUUID()}`, id, now);

  const user = getUserProfileById(db, id);
  const token = signToken({ sub: user.id, email: user.email, is_eval: true });
  return { token, user };
}

export function getUserProfileById(
  db: DatabaseSync,
  userId: string
): UserProfile {
  const row = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(userId) as UserRecord | undefined;
  if (!row) {
    throw new AppError(404, "USER_NOT_FOUND", "User not found.");
  }
  return toUserProfile(row);
}

export interface UpdateProfileInput {
  name?: string;
  address?: string;
  city?: string;
  lat?: number;
  lng?: number;
  diet?: Diet;
  allergens?: string[];
  default_budget?: number;
}

export function updateUserProfile(
  db: DatabaseSync,
  userId: string,
  patch: UpdateProfileInput
): UserProfile {
  const current = getUserProfileById(db, userId);
  const nextCity = patch.city ? normalizeCity(patch.city) : current.city;
  const coords =
    patch.city && patch.lat === undefined && patch.lng === undefined
      ? resolveCityCoords(nextCity)
      : { lat: patch.lat ?? current.lat, lng: patch.lng ?? current.lng };

  const nextAllergens =
    patch.allergens !== undefined
      ? normalizeAllergens(patch.allergens)
      : current.allergens;

  db.prepare(
    `UPDATE users
     SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens = ?, default_budget = ?
     WHERE id = ?`
  ).run(
    patch.name?.trim() ?? current.name,
    patch.address?.trim() ?? current.address,
    nextCity,
    coords.lat,
    coords.lng,
    patch.diet ?? current.diet,
    JSON.stringify(nextAllergens),
    patch.default_budget ?? current.default_budget,
    userId
  );

  return getUserProfileById(db, userId);
}
