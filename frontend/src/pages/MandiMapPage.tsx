import { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { marketsApi } from '../api/markets';
import { apiError } from '../api/client';
import { useOptionalAuth } from '../hooks/useAuth';
import type { Market } from '../types';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export default function MandiMapPage() {
  const [markets, setMarkets] = useState<Market[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<unknown>(null);
  const auth = useOptionalAuth();
  const authLoading = auth?.isLoading ?? false;

  const loadMarkets = useCallback(() => {
    setIsLoading(true);
    setError(null);
    marketsApi
      .list({ limit: 200 })
      .then(({ data }) => setMarkets(data.data))
      .catch((err) => setError(apiError(err, 'Failed to load markets.').message))
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    if (authLoading) return;
    loadMarkets();
  }, [authLoading, loadMarkets]);

  useEffect(() => {
    if (!mapRef.current || markets.length === 0 || mapInstanceRef.current) return;

    // Dynamically import Leaflet to avoid SSR issues
    import('leaflet').then((L) => {
      if (!mapRef.current || mapInstanceRef.current) return;

      const map = L.default.map(mapRef.current).setView([22.5, 80], 5);
      mapInstanceRef.current = map;

      L.default.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 18,
      }).addTo(map);

      const icon = L.default.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;display:flex;align-items:center;justify-content:center;"><span style="width:10px;height:10px;background:#15803d;border:2px solid white;border-radius:50%;box-shadow:0 1px 3px rgba(0,0,0,0.3);display:block;"></span></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      markets
        .filter((m) => m.latitude && m.longitude)
        .forEach((m) => {
          L.default
            .marker([m.latitude!, m.longitude!], {
              icon,
              title: `${m.name} (${m.district}, ${m.state})`,
              alt: m.name,
            })
            .addTo(map)
            .bindPopup(
              `<strong>${escapeHtml(m.name)}</strong><br/>${escapeHtml(m.district)}, ${escapeHtml(m.state)}${
                m.eNamStatus ? '<br/><span style="color:#15803d;font-size:11px">e-NAM Enabled</span>' : ''
              }<br/><a href="/mandi-prices/${encodeURIComponent(m.id)}" style="color:#15803d;font-size:12px;text-decoration:underline">View mandi prices</a>`
            );
        });
    });

    return () => {
      if (mapInstanceRef.current) {
        (mapInstanceRef.current as { remove: () => void }).remove();
        mapInstanceRef.current = null;
      }
    };
  }, [markets]);

  const marketsWithCoords = markets.filter((m) => m.latitude && m.longitude);

  return (
    <div className="page-container">
      <div className="mb-6">
        <h1 className="section-heading">Market Map</h1>
        <p className="text-sm text-gray-500">
          APMC markets across India. Green dots indicate markets with location data.
          Map data © OpenStreetMap contributors.
        </p>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadMarkets} />
      ) : isLoading ? (
        <LoadingSkeleton type="text" rows={4} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4 text-sm text-gray-600">
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-3 h-3 bg-green-700 rounded-full border-2 border-white shadow inline-block flex-shrink-0" />
              Market location
            </span>
            <span className="font-medium whitespace-nowrap">
              {marketsWithCoords.length} of {markets.length} markets mapped
            </span>
          </div>

          <div
            ref={mapRef}
            aria-label="Interactive market map"
            className="w-full h-[320px] sm:h-[420px] md:h-[560px] rounded-xl border border-gray-200"
          />

          <div className="mt-4 card overflow-hidden">
            <div className="table-container">
              <table className="table-base" aria-label="APMC markets directory">
                <thead className="table-head">
                  <tr>
                    <th scope="col" className="table-th">Market</th>
                    <th scope="col" className="table-th">District</th>
                    <th scope="col" className="table-th">State</th>
                    <th scope="col" className="table-th">e-NAM</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-100">
                  {markets.slice(0, 20).map((m) => (
                    <tr key={m.id} className="table-tr">
                      <td className="table-td font-medium">
                        <Link to={`/mandi-prices/${m.id}`} className="text-green-700 hover:underline">
                          {m.name}
                        </Link>
                      </td>
                      <td className="table-td text-gray-600">{m.district}</td>
                      <td className="table-td text-gray-600">{m.state}</td>
                      <td className="table-td">
                        {m.eNamStatus ? <span className="badge badge-green">Yes</span> : <span className="badge badge-gray">No</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
