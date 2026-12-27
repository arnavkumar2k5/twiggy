import {
  DEFAULT_TRAVEL_FALLBACK_MINUTES,
  DEFAULT_URBAN_SPEED_KMH,
  ROAD_DISTANCE_MULTIPLIER,
} from '@twiggy/shared';

export interface EtaInput {
  prepMinutesList: readonly number[];
  restaurantLat: number;
  restaurantLng: number;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
}

export interface EtaEstimate {
  prepMinutes: number;
  travelMinutes: number;
  estimatedMinutes: number;
  distanceKm: number | null;
  etaSource: 'haversine_estimated' | 'fallback_no_coordinates';
  disclaimer: string;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Deterministic delivery ETA estimate:
 *   ETA = max(item.prep_minutes) + estimated_travel_minutes
 *
 * When delivery coordinates are supplied:
 *   road_distance_km = haversine_km * 1.3 (urban road multiplier)
 *   travel_minutes   = max(5, ceil((road_distance_km / 22) * 60))
 *
 * When delivery coordinates are unavailable:
 *   travel_minutes   = 20 (clearly documented fallback)
 */
export function calculateDeliveryEta(input: EtaInput): EtaEstimate {
  const prepMinutes = input.prepMinutesList.length > 0 ? Math.max(...input.prepMinutesList) : 0;

  const hasCoords =
    typeof input.deliveryLat === 'number' &&
    Number.isFinite(input.deliveryLat) &&
    typeof input.deliveryLng === 'number' &&
    Number.isFinite(input.deliveryLng);

  if (!hasCoords) {
    return {
      prepMinutes,
      travelMinutes: DEFAULT_TRAVEL_FALLBACK_MINUTES,
      estimatedMinutes: prepMinutes + DEFAULT_TRAVEL_FALLBACK_MINUTES,
      distanceKm: null,
      etaSource: 'fallback_no_coordinates',
      disclaimer: `Travel time uses a deterministic ${DEFAULT_TRAVEL_FALLBACK_MINUTES}-minute fallback because delivery coordinates were not supplied. Not a real-time traffic quote.`,
    };
  }

  const straightLineKm = haversineDistanceKm(
    input.restaurantLat,
    input.restaurantLng,
    input.deliveryLat as number,
    input.deliveryLng as number,
  );
  const roadDistanceKm = straightLineKm * ROAD_DISTANCE_MULTIPLIER;
  const travelMinutes = Math.max(5, Math.ceil((roadDistanceKm / DEFAULT_URBAN_SPEED_KMH) * 60));

  return {
    prepMinutes,
    travelMinutes,
    estimatedMinutes: prepMinutes + travelMinutes,
    distanceKm: Number(roadDistanceKm.toFixed(2)),
    etaSource: 'haversine_estimated',
    disclaimer: `Deterministic estimate using Haversine distance × ${ROAD_DISTANCE_MULTIPLIER} road factor at ${DEFAULT_URBAN_SPEED_KMH} km/h. Not a real-time traffic quote.`,
  };
}
