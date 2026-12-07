import { describe, it, expect } from 'vitest';
import { haversineKm, resolveLocation, districtCentroid, clusterKey, isValidLatLng } from '../src/lib/geo';

describe('geo', () => {
  it('haversine: zero distance for same point', () => {
    expect(haversineKm({ lat: 19.99, lng: 73.79 }, { lat: 19.99, lng: 73.79 })).toBe(0);
  });
  it('haversine: Nashik to Pune is about 165 km (great circle)', () => {
    const d = haversineKm({ lat: 19.9975, lng: 73.7898 }, { lat: 18.5204, lng: 73.8567 });
    expect(d).toBeGreaterThan(160);
    expect(d).toBeLessThan(170);
  });
  it('haversine: Delhi to Mumbai is about 1150 km', () => {
    const d = haversineKm({ lat: 28.6139, lng: 77.209 }, { lat: 19.076, lng: 72.8777 });
    expect(d).toBeGreaterThan(1130);
    expect(d).toBeLessThan(1170);
  });
  it('haversine is symmetric', () => {
    const a = { lat: 12.97, lng: 77.59 }, b = { lat: 13.08, lng: 80.27 };
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 9);
  });
  it('one degree of latitude is about 111 km', () => {
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111.19, 1);
  });
  it('resolveLocation prefers coordinates, falls back to district centroid, else null', () => {
    expect(resolveLocation({ latitude: 20, longitude: 74, state: 'Maharashtra', district: 'Pune' })?.source).toBe('coordinates');
    const f = resolveLocation({ state: 'Maharashtra', district: ' PUNE ' });
    expect(f?.source).toBe('district-centroid');
    expect(f?.lat).toBeCloseTo(18.5204, 3);
    expect(resolveLocation({ state: 'Nowhere', district: 'Nada' })).toBeNull();
    expect(resolveLocation(null)).toBeNull();
  });
  it('validates coordinates', () => {
    expect(isValidLatLng(91, 0)).toBe(false);
    expect(isValidLatLng(0, 181)).toBe(false);
    expect(isValidLatLng(NaN, 0)).toBe(false);
    expect(isValidLatLng(12.9, 77.6)).toBe(true);
  });
  it('cluster key is case/space insensitive', () => {
    expect(clusterKey('Maharashtra', ' Pune ')).toBe(clusterKey('maharashtra', 'pune'));
    expect(districtCentroid('Karnataka', 'Bangalore')).not.toBeNull();
  });
});
