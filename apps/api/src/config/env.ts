import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../../../..");

function loadDotEnv(): void {
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

export type LlmProvider = "groq" | "openrouter" | "gemini";

export const config = {
  port: Number(process.env.PORT ?? 3001),
  nodeEnv: process.env.NODE_ENV ?? "development",
  sqlitePath: process.env.SQLITE_PATH
    ? path.resolve(REPO_ROOT, process.env.SQLITE_PATH)
    : path.join(REPO_ROOT, "data", "twiggy.db"),
  jwtSecret: process.env.JWT_SECRET ?? "twiggy-dev-secret-change-in-production",
  jwtExpiresInSeconds: Number(process.env.JWT_EXPIRES_IN_SECONDS ?? 60 * 60 * 24 * 7),
  orderSimulatorIntervalMs: Number(process.env.ORDER_SIMULATOR_INTERVAL_MS ?? 15000),
  corsOrigin: process.env.CORS_ORIGIN ?? "*",
  datasetDir: path.join(REPO_ROOT, "data", "dataset", "twiggy_genie_v1"),
  webDistDir: path.join(REPO_ROOT, "apps", "web", "dist"),
  deliveryFeeFlat: 35,
  freeDeliveryAbove: 499,
  llmProvider: (process.env.LLM_PROVIDER ?? "groq").toLowerCase() as LlmProvider,
  llmModel: process.env.LLM_MODEL?.trim() || undefined,
  groqApiKey: process.env.GROQ_API_KEY?.trim() || "",
  openrouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || "",
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || "",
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
