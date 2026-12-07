import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { authApi } from '../../api/auth';
import { apiError } from '../../api/client';

interface SavedLocation {
  state?: string | null;
  district?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** Lets farmers and buyers set district/state (and optional lat/lng). Distance, batching and local reference prices depend on it. */
export default function LocationForm({ onSaved, initialLocation }: { onSaved?: () => void; initialLocation?: SavedLocation | null }) {
  const [state, setState] = useState(initialLocation?.state ?? '');
  const [district, setDistrict] = useState(initialLocation?.district ?? '');
  const [lat, setLat] = useState(initialLocation?.latitude != null ? String(initialLocation.latitude) : '');
  const [lng, setLng] = useState(initialLocation?.longitude != null ? String(initialLocation.longitude) : '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setState(initialLocation?.state ?? '');
    setDistrict(initialLocation?.district ?? '');
    setLat(initialLocation?.latitude != null ? String(initialLocation.latitude) : '');
    setLng(initialLocation?.longitude != null ? String(initialLocation.longitude) : '');
  }, [initialLocation?.state, initialLocation?.district, initialLocation?.latitude, initialLocation?.longitude]);

  const save = async () => {
    const hasCoords = lat.trim() !== '' || lng.trim() !== '';
    if (hasCoords && (lat.trim() === '' || lng.trim() === '')) { setMsg('Give both latitude and longitude, or neither.'); return; }
    setBusy(true); setMsg('');
    try {
      await authApi.updateLocation({
        state: state.trim(), district: district.trim(),
        ...(hasCoords ? { latitude: parseFloat(lat), longitude: parseFloat(lng) } : {}),
      });
      setMsg('Location saved.'); onSaved?.();
    } catch (e) { setMsg(apiError(e, 'Could not save location.').message); } finally { setBusy(false); }
  };

  return (
    <div className="card p-5">
      <h2 className="font-semibold mb-1 flex items-center gap-1.5"><MapPin className="w-4 h-4 text-green-700" /> My location</h2>
      <p className="text-xs text-gray-500 mb-3">Used to estimate distance and pick a local reference price. Coordinates are optional and never shown publicly.</p>
      <div className="grid grid-cols-2 gap-2 mb-2">
        <input className="input" placeholder="State" value={state} onChange={(e) => setState(e.target.value)} />
        <input className="input" placeholder="District" value={district} onChange={(e) => setDistrict(e.target.value)} />
        <input className="input" placeholder="Latitude (optional)" value={lat} onChange={(e) => setLat(e.target.value)} />
        <input className="input" placeholder="Longitude (optional)" value={lng} onChange={(e) => setLng(e.target.value)} />
      </div>
      <button className="btn-primary text-sm" disabled={busy || state.trim().length < 2 || district.trim().length < 2} onClick={save}>{busy ? 'Saving…' : 'Save location'}</button>
      {msg && <p className="text-xs text-gray-600 mt-2">{msg}</p>}
    </div>
  );
}
