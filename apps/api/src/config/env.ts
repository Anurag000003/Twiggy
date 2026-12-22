import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../../../..");

export const config = {
  port: Number(process.env.PORT ?? 3001),
  nodeEnv: process.env.NODE_ENV ?? "development",
  sqlitePath: process.env.SQLITE_PATH
    ? path.resolve(process.env.SQLITE_PATH)
    : path.join(REPO_ROOT, "data", "twiggy.db"),
  jwtSecret: process.env.JWT_SECRET ?? "twiggy-dev-secret-change-in-production",
  jwtExpiresInSeconds: Number(process.env.JWT_EXPIRES_IN_SECONDS ?? 60 * 60 * 24 * 7),
  orderSimulatorIntervalMs: Number(process.env.ORDER_SIMULATOR_INTERVAL_MS ?? 15000),
  corsOrigin: process.env.CORS_ORIGIN ?? "*",
  datasetDir: path.join(REPO_ROOT, "data", "dataset", "twiggy_genie_v1"),
  deliveryFeeFlat: 35,
  freeDeliveryAbove: 499,
};

export const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

export const SUPPORTED_CITIES = Object.keys(CITY_COORDS);

export function resolveCityCoords(city: string): { lat: number; lng: number } {
  const match = Object.entries(CITY_COORDS).find(
    ([name]) => name.toLowerCase() === city.trim().toLowerCase()
  );
  return match ? match[1] : CITY_COORDS.Bengaluru;
}

export function normalizeCity(city: string): string {
  const match = SUPPORTED_CITIES.find(
    (name) => name.toLowerCase() === city.trim().toLowerCase()
  );
  return match ?? city.trim();
}
