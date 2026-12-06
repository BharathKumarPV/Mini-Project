import { useCallback, useEffect, useState } from 'react';
import { Bell, Trash2 } from 'lucide-react';
import { alertsApi } from '../../api/alerts';
import { apiError } from '../../api/client';
import { useAuth } from '../../hooks/useAuth';
import { Link } from 'react-router-dom';
import type { PriceAlert } from '../../types';

interface Props {
  commodityId: string;
  commodityName: string;
  marketId?: string;
  marketName?: string;
}

/** "Set price alert" on commodity and mandi pages. Prices are ₹ per quintal, like the mandi tables. */
export default function PriceAlertControl({ commodityId, commodityName, marketId, marketName }: Props) {
  const { isAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const [condition, setCondition] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [price, setPrice] = useState('');
  const [mine, setMine] = useState<PriceAlert[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () => alertsApi.list().then(({ data }) => setMine(data.data.filter((a) => a.commodityId === commodityId && (!marketId || a.marketId === marketId)))).catch(() => undefined),
    [commodityId, marketId]
  );
  useEffect(() => { if (isAuthenticated) load(); }, [isAuthenticated, load]);

  if (!isAuthenticated) {
    return <Link to="/login" className="btn-secondary text-sm inline-flex"><Bell className="w-4 h-4" /> Sign in to set a price alert</Link>;
  }

  const save = async () => {
    const t = parseFloat(price);
    if (!Number.isFinite(t) || t <= 0) { setMsg('Enter a positive price.'); return; }
    setBusy(true); setMsg('');
    try {
      await alertsApi.create({ commodityId, marketId, targetPrice: t, condition });
      setPrice(''); setOpen(false); await load();
      setMsg('Alert saved. Checked hourly against the latest synced price.');
    } catch (e) { setMsg(apiError(e, 'Could not save alert.').message); } finally { setBusy(false); }
  };

  const remove = async (id: string) => {
    setMsg('');
    try {
      await alertsApi.remove(id);
      await load();
    } catch (e) {
      setMsg(apiError(e, 'Could not delete alert.').message);
    }
  };

  return (
    <div className="inline-block text-left">
      <button className="btn-secondary text-sm" onClick={() => setOpen(!open)}>
        <Bell className="w-4 h-4" /> Set price alert
      </button>
      {open && (
        <div className="card p-3 mt-2 w-72 text-xs space-y-2">
          <p className="text-gray-600">
            Notify me when the modal price of <strong>{commodityName}</strong>{marketName ? <> at <strong>{marketName}</strong></> : ' in any market'} goes
          </p>
          <div className="flex gap-2">
            <select className="select" value={condition} onChange={(e) => setCondition(e.target.value as 'ABOVE' | 'BELOW')}>
              <option value="ABOVE">above</option>
              <option value="BELOW">below</option>
            </select>
            <input className="input" type="number" min={0} step="any" placeholder="₹ per quintal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <button className="btn-primary text-xs" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save alert'}</button>
          <p className="text-[11px] text-gray-400">If only demo prices exist, a triggered alert is labelled [DEMO] and does not reflect a real market.</p>
        </div>
      )}
      {msg && <p className="text-xs text-gray-600 mt-1">{msg}</p>}
      {mine.length > 0 && (
        <ul className="mt-2 text-xs text-gray-600 space-y-1">
          {mine.map((a) => (
            <li key={a.id} className="flex items-center gap-2">
              <span>{a.condition === 'ABOVE' ? '≥' : '≤'} ₹{a.targetPrice.toLocaleString('en-IN')}/qtl {a.isActive ? '' : '(paused)'}</span>
              <button aria-label="Delete alert" onClick={() => void remove(a.id)}><Trash2 className="w-3.5 h-3.5 text-gray-400 hover:text-red-500" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
