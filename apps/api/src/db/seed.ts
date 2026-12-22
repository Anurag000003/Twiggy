import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { config } from "../config/env.js";
import { openDatabase, withTransaction } from "./database.js";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface SeedResult {
  restaurants: number;
  dishes: number;
}

export function seedDatabase(
  db: DatabaseSync,
  datasetDir: string = config.datasetDir
): SeedResult {
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8")
  ) as RawRestaurant[];

  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8")
  ) as RawDish[];

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens = excluded.allergens,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  withTransaction(db, () => {
    for (const r of restaurantsRaw) {
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    for (const d of dishesRaw) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }
  });

  return {
    restaurants: restaurantsRaw.length,
    dishes: dishesRaw.length,
  };
}

// Run directly via `npm run seed`
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join("db", "seed.ts"));

if (isMain) {
  const db = openDatabase(config.sqlitePath);
  const result = seedDatabase(db);
  db.close();
  console.log(
    `Seeded ${result.restaurants} restaurants and ${result.dishes} dishes into ${config.sqlitePath}`
  );
}
