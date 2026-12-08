import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { authApi } from '../../api/auth';
import { apiError } from '../../api/client';
import { useOptionalAuth } from '../../hooks/useAuth';
import { INDIAN_STATES, getDistrictSuggestions } from '../../lib/states';

interface SavedLocation {
  state?: string | null;
  district?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** Lets farmers and buyers set district/state (and optional lat/lng). Distance, batching and local reference prices depend on it. */
export default function LocationForm({ onSaved, initialLocation }: { onSaved?: () => void; initialLocation?: SavedLocation | null }) {
  const auth = useOptionalAuth();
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

  const districtSuggestions = getDistrictSuggestions(state);

  const save = async () => {
    const hasCoords = lat.trim() !== '' || lng.trim() !== '';
    if (hasCoords && (lat.trim() === '' || lng.trim() === '')) { setMsg('Give both latitude and longitude, or neither.'); return; }
    setBusy(true); setMsg('');
    try {
      const { data } = await authApi.updateLocation({
        state: state.trim(), district: district.trim(),
        ...(hasCoords ? { latitude: parseFloat(lat), longitude: parseFloat(lng) } : {}),
      });
      if (data?.token) {
        if (auth?.updateToken) auth.updateToken(data.token);
        else localStorage.setItem('kisan_token', data.token);
      }
      setMsg('Location saved.'); onSaved?.();
    } catch (e) { setMsg(apiError(e, 'Could not save location.').message); } finally { setBusy(false); }
  };

  return (
    <div className="card p-5">
      <h2 className="font-semibold mb-1 flex items-center gap-1.5"><MapPin className="w-4 h-4 text-[#15803D]" strokeWidth={1.5} /> My location</h2>
      <p className="text-xs text-[#525252] mb-3">Used to calculate delivery distance and regional market rates.</p>
      <div className="grid grid-cols-2 gap-2 mb-2">
        <input list="kc-loc-states" className="input" placeholder="State" value={state} onChange={(e) => setState(e.target.value)} />
        <input list="kc-loc-districts" className="input" placeholder="District" value={district} onChange={(e) => setDistrict(e.target.value)} />
        <input className="input" placeholder="Latitude (optional)" value={lat} onChange={(e) => setLat(e.target.value)} />
        <input className="input" placeholder="Longitude (optional)" value={lng} onChange={(e) => setLng(e.target.value)} />
      </div>
      <datalist id="kc-loc-states">
        {INDIAN_STATES.map((s) => <option key={s} value={s} />)}
      </datalist>
      <datalist id="kc-loc-districts">
        {districtSuggestions.map((d) => <option key={d} value={d} />)}
      </datalist>
      <button className="btn-primary text-sm" disabled={busy || state.trim().length < 2 || district.trim().length < 2} onClick={save}>{busy ? 'Saving…' : 'Save location'}</button>
      {msg && <p className="text-xs text-[#525252] mt-2">{msg}</p>}
    </div>
  );
}
