/**
 * Geo helpers: haversine distance and a small district-level fallback.
 * The district centroid table is INDICATIVE (approximate district headquarters) and only used
 * when a profile has no latitude/longitude of its own.
 */

const EARTH_RADIUS_KM = 6371.0088;

export interface LatLng {
  lat: number;
  lng: number;
}

const toRad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' && typeof lng === 'number' &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  );
}

export function normaliseKey(s: string): string {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Cluster key for batching: normalised "state|district". */
export function clusterKey(state: string, district: string): string {
  return `${normaliseKey(state)}|${normaliseKey(district)}`;
}

// Approximate district centroids ("state|district"). Indicative only.
export const DISTRICT_CENTROIDS: Record<string, LatLng> = {
  'maharashtra|nashik': { lat: 19.9975, lng: 73.7898 },
  'maharashtra|pune': { lat: 18.5204, lng: 73.8567 },
  'maharashtra|mumbai': { lat: 19.076, lng: 72.8777 },
  'maharashtra|nagpur': { lat: 21.1458, lng: 79.0882 },
  'maharashtra|sangli': { lat: 16.8524, lng: 74.5815 },
  'karnataka|bangalore': { lat: 12.9716, lng: 77.5946 },
  'karnataka|bengaluru': { lat: 12.9716, lng: 77.5946 },
  'karnataka|mysuru': { lat: 12.2958, lng: 76.6394 },
  'karnataka|belagavi': { lat: 15.8497, lng: 74.4977 },
  'karnataka|dharwad': { lat: 15.4589, lng: 75.0078 },
  'tamil nadu|chennai': { lat: 13.0827, lng: 80.2707 },
  'tamil nadu|erode': { lat: 11.341, lng: 77.7172 },
  'tamil nadu|coimbatore': { lat: 11.0168, lng: 76.9558 },
  'uttar pradesh|agra': { lat: 27.1767, lng: 78.0081 },
  'uttar pradesh|ghazipur': { lat: 25.5858, lng: 83.563 },
  'uttar pradesh|bulandshahr': { lat: 28.4069, lng: 77.8498 },
  'uttar pradesh|lucknow': { lat: 26.8467, lng: 80.9462 },
  'madhya pradesh|bhopal': { lat: 23.2599, lng: 77.4126 },
  'madhya pradesh|indore': { lat: 22.7196, lng: 75.8577 },
  'gujarat|ahmedabad': { lat: 23.0225, lng: 72.5714 },
  'gujarat|rajkot': { lat: 22.3039, lng: 70.8022 },
  'punjab|jalandhar': { lat: 31.326, lng: 75.5762 },
  'punjab|ludhiana': { lat: 30.901, lng: 75.8573 },
  'delhi|north west delhi': { lat: 28.7225, lng: 77.1617 },
  'delhi|new delhi': { lat: 28.6139, lng: 77.209 },
};

/** District-level fallback centroid, or null if unknown. */
export function districtCentroid(state: string, district: string): LatLng | null {
  return DISTRICT_CENTROIDS[clusterKey(state, district)] ?? null;
}

export interface LocatedProfile {
  latitude?: number | null;
  longitude?: number | null;
  state?: string | null;
  district?: string | null;
}

export interface ResolvedLocation extends LatLng {
  source: 'coordinates' | 'district-centroid';
}

/** Prefer exact coordinates; fall back to the district centroid; else null. */
export function resolveLocation(p: LocatedProfile | null | undefined): ResolvedLocation | null {
  if (!p) return null;
  if (isValidLatLng(p.latitude, p.longitude)) {
    return { lat: p.latitude as number, lng: p.longitude as number, source: 'coordinates' };
  }
  if (p.state && p.district) {
    const c = districtCentroid(p.state, p.district);
    if (c) return { ...c, source: 'district-centroid' };
  }
  return null;
}
