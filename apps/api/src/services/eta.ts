import { config } from "../config/env.js";

const EARTH_RADIUS_KM = 6371;
// Average urban delivery speed in Indian metro traffic (~22 km/h) plus 4 min pickup/handoff
const AVG_SPEED_KM_PER_HOUR = 22;
const HANDOFF_BUFFER_MINUTES = 4;

export function calculateDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export function estimateTravelMinutes(distanceKm: number): number {
  const travel = (distanceKm / AVG_SPEED_KM_PER_HOUR) * 60 + HANDOFF_BUFFER_MINUTES;
  return Math.max(5, Math.round(travel));
}

export function computeEtaMinutes(
  prepMinutes: number,
  distanceKm: number
): { travelMinutes: number; etaMinutes: number } {
  const travelMinutes = estimateTravelMinutes(distanceKm);
  return {
    travelMinutes,
    etaMinutes: Math.max(1, Math.round(prepMinutes)) + travelMinutes,
  };
}

export function calculateDeliveryFee(subtotal: number): number {
  if (subtotal <= 0) return 0;
  return subtotal >= config.freeDeliveryAbove ? 0 : config.deliveryFeeFlat;
}
