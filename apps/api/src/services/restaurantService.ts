import type { DatabaseSync } from "node:sqlite";
import { resolveCityCoords } from "../config/env.js";
import type {
  DishDTO,
  DishRecord,
  RestaurantDTO,
  RestaurantRecord,
  UserProfile,
  VegType,
} from "../types/domain.js";
import {
  AppError,
  normalizeAllergens,
  safeJsonParseArray,
} from "../utils/errors.js";
import { calculateDistanceKm, computeEtaMinutes } from "./eta.js";
import { sanitizeUntrustedText } from "./guardrails.js";

export interface RestaurantSearchParams {
  city?: string;
  cuisine?: string;
  q?: string;
  min_rating?: number;
  price_band?: number;
  is_open?: boolean;
  veg_type?: VegType;
  jain_only?: boolean;
  max_price?: number;
  max_eta?: number;
  sort?: "rating" | "eta" | "price";
  limit?: number;
}

export interface MenuFilterParams {
  q?: string;
  veg_type?: VegType;
  jain_friendly?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  min_rating?: number;
  exclude_allergens?: string[];
  respect_profile?: boolean;
}

function getLocationContext(
  user?: UserProfile,
  city?: string
): { lat: number; lng: number } | null {
  if (user) {
    if (city && city.trim().toLowerCase() !== user.city.toLowerCase()) {
      return resolveCityCoords(city);
    }
    return { lat: user.lat, lng: user.lng };
  }
  if (city) {
    return resolveCityCoords(city);
  }
  return null;
}

export function searchRestaurants(
  db: DatabaseSync,
  params: RestaurantSearchParams,
  user?: UserProfile
): RestaurantDTO[] {
  const conditions: string[] = [];
  const values: Array<string | number> = [];

  const effectiveCity = params.city ?? user?.city;
  if (effectiveCity) {
    conditions.push("LOWER(r.city) = LOWER(?)");
    values.push(effectiveCity.trim());
  }
  if (params.cuisine) {
    conditions.push("LOWER(r.cuisine) LIKE LOWER(?)");
    values.push(`%${params.cuisine.trim()}%`);
  }
  if (params.q) {
    conditions.push(
      "(LOWER(r.name) LIKE LOWER(?) OR LOWER(r.cuisine) LIKE LOWER(?) OR EXISTS (SELECT 1 FROM dishes dx WHERE dx.restaurant_id = r.id AND LOWER(dx.name) LIKE LOWER(?)))"
    );
    const term = `%${params.q.trim()}%`;
    values.push(term, term, term);
  }
  if (params.min_rating !== undefined) {
    conditions.push("r.rating >= ?");
    values.push(params.min_rating);
  }
  if (params.price_band !== undefined) {
    conditions.push("r.price_band <= ?");
    values.push(params.price_band);
  }
  if (params.is_open !== undefined) {
    conditions.push("r.is_open = ?");
    values.push(params.is_open ? 1 : 0);
  }

  const dishFilters: string[] = ["d.restaurant_id = r.id"];
  if (params.veg_type === "veg") {
    dishFilters.push("d.veg_type = 'veg'");
  } else if (params.veg_type === "egg") {
    dishFilters.push("d.veg_type IN ('veg', 'egg')");
  }
  if (params.jain_only) {
    dishFilters.push("d.jain_friendly = 1");
  }
  if (params.max_price !== undefined) {
    dishFilters.push("d.price <= ?");
    values.push(params.max_price);
  }
  if (
    params.veg_type !== undefined ||
    params.jain_only ||
    params.max_price !== undefined
  ) {
    conditions.push(`EXISTS (SELECT 1 FROM dishes d WHERE ${dishFilters.join(" AND ")})`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `
    SELECT r.*,
           (SELECT MIN(d2.prep_minutes) FROM dishes d2 WHERE d2.restaurant_id = r.id) AS min_prep_minutes,
           (SELECT MIN(d3.price) FROM dishes d3 WHERE d3.restaurant_id = r.id) AS min_dish_price
    FROM restaurants r
    ${whereClause}
  `;

  const rows = db.prepare(sql).all(...values) as unknown as Array<
    RestaurantRecord & { min_prep_minutes: number | null; min_dish_price: number | null }
  >;

  const loc = getLocationContext(user, effectiveCity);

  let results: RestaurantDTO[] = rows.map((row) => {
    const safeDesc = sanitizeUntrustedText(row.description);
    const base: RestaurantDTO = {
      id: row.id,
      name: row.name,
      city: row.city,
      cuisine: row.cuisine,
      description: safeDesc.text,
      injection_filtered: safeDesc.injection_detected,
      data_trust_notice: safeDesc.data_trust_notice,
      lat: row.lat,
      lng: row.lng,
      rating: row.rating,
      open_hours: row.open_hours,
      is_open: Boolean(row.is_open),
      price_band: row.price_band,
      min_dish_price: row.min_dish_price ?? undefined,
    };
    const origin = loc ?? resolveCityCoords(row.city);
    const distanceKm = calculateDistanceKm(origin.lat, origin.lng, row.lat, row.lng);
    const { travelMinutes, etaMinutes } = computeEtaMinutes(
      row.min_prep_minutes ?? 15,
      distanceKm
    );
    base.distance_km = distanceKm;
    base.travel_minutes = travelMinutes;
    base.eta_minutes = etaMinutes;
    return base;
  });

  if (params.max_eta !== undefined) {
    results = results.filter(
      (r) => r.eta_minutes !== undefined && r.eta_minutes <= params.max_eta!
    );
  }

  switch (params.sort) {
    case "eta":
      results.sort((a, b) => (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999));
      break;
    case "price":
      results.sort((a, b) => (a.min_dish_price ?? 9999) - (b.min_dish_price ?? 9999));
      break;
    case "rating":
    default:
      results.sort((a, b) => b.rating - a.rating);
      break;
  }

  if (params.limit && params.limit > 0) {
    results = results.slice(0, params.limit);
  }

  return results;
}

export function getRestaurantById(
  db: DatabaseSync,
  restaurantId: string,
  user?: UserProfile
): RestaurantDTO {
  const row = db
    .prepare(
      `SELECT r.*,
              (SELECT MIN(d2.prep_minutes) FROM dishes d2 WHERE d2.restaurant_id = r.id) AS min_prep_minutes,
              (SELECT MIN(d3.price) FROM dishes d3 WHERE d3.restaurant_id = r.id) AS min_dish_price
       FROM restaurants r
       WHERE r.id = ?`
    )
    .get(restaurantId) as
    | (RestaurantRecord & { min_prep_minutes: number | null; min_dish_price: number | null })
    | undefined;

  if (!row) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", `Restaurant ${restaurantId} not found.`);
  }

  const origin =
    user && user.city.toLowerCase() === row.city.toLowerCase()
      ? { lat: user.lat, lng: user.lng }
      : resolveCityCoords(row.city);
  const distanceKm = calculateDistanceKm(origin.lat, origin.lng, row.lat, row.lng);
  const { travelMinutes, etaMinutes } = computeEtaMinutes(
    row.min_prep_minutes ?? 15,
    distanceKm
  );

  const safeDesc = sanitizeUntrustedText(row.description);
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: safeDesc.text,
    injection_filtered: safeDesc.injection_detected,
    data_trust_notice: safeDesc.data_trust_notice,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: Boolean(row.is_open),
    price_band: row.price_band,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    eta_minutes: etaMinutes,
    min_dish_price: row.min_dish_price ?? undefined,
  };
}

export function getRestaurantMenu(
  db: DatabaseSync,
  restaurantId: string,
  filters: MenuFilterParams,
  user?: UserProfile
): { restaurant: RestaurantDTO; dishes: DishDTO[] } {
  const restaurant = getRestaurantById(db, restaurantId, user);
  const conditions: string[] = ["restaurant_id = ?"];
  const values: Array<string | number> = [restaurantId];

  if (filters.q) {
    conditions.push("LOWER(name) LIKE LOWER(?)");
    values.push(`%${filters.q.trim()}%`);
  }
  if (filters.veg_type) {
    conditions.push("veg_type = ?");
    values.push(filters.veg_type);
  }
  if (filters.jain_friendly) {
    conditions.push("jain_friendly = 1");
  }
  if (filters.max_price !== undefined) {
    conditions.push("price <= ?");
    values.push(filters.max_price);
  }
  if (filters.min_spice !== undefined) {
    conditions.push("spice_level >= ?");
    values.push(filters.min_spice);
  }
  if (filters.max_spice !== undefined) {
    conditions.push("spice_level <= ?");
    values.push(filters.max_spice);
  }
  if (filters.min_rating !== undefined) {
    conditions.push("rating >= ?");
    values.push(filters.min_rating);
  }

  // Optional profile-aware filtering for browsing convenience
  if (filters.respect_profile && user) {
    if (user.diet === "jain") {
      conditions.push("veg_type = 'veg' AND jain_friendly = 1");
    } else if (user.diet === "veg") {
      conditions.push("veg_type = 'veg'");
    } else if (user.diet === "eggetarian") {
      conditions.push("veg_type IN ('veg', 'egg')");
    }
  }

  const rows = db
    .prepare(`SELECT * FROM dishes WHERE ${conditions.join(" AND ")} ORDER BY rating DESC, price ASC`)
    .all(...values) as unknown as DishRecord[];

  const blockedAllergens = new Set(
    normalizeAllergens([
      ...(filters.exclude_allergens ?? []),
      ...(filters.respect_profile && user ? user.allergens : []),
    ])
  );

  const origin =
    user && user.city.toLowerCase() === restaurant.city.toLowerCase()
      ? { lat: user.lat, lng: user.lng }
      : resolveCityCoords(restaurant.city);
  const distanceKm = calculateDistanceKm(
    origin.lat,
    origin.lng,
    restaurant.lat,
    restaurant.lng
  );

  const dishes: DishDTO[] = [];
  for (const row of rows) {
    const allergens = normalizeAllergens(safeJsonParseArray(row.allergens));
    if (blockedAllergens.size > 0 && allergens.some((a) => blockedAllergens.has(a))) {
      continue;
    }
    const { travelMinutes, etaMinutes } = computeEtaMinutes(
      row.prep_minutes,
      distanceKm
    );
    dishes.push({
      id: row.id,
      restaurant_id: row.restaurant_id,
      name: row.name,
      veg_type: row.veg_type,
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: row.spice_level,
      allergens,
      price: row.price,
      prep_minutes: row.prep_minutes,
      rating: row.rating,
      distance_km: distanceKm,
      travel_minutes: travelMinutes,
      eta_minutes: etaMinutes,
    });
  }

  return { restaurant, dishes };
}
