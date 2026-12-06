import { useCallback, useEffect, useState } from 'react';
import { Bell, Trash2 } from 'lucide-react';
import { alertsApi } from '../../api/alerts';
import { apiError } from '../../api/client';
import DemoBadge from '../UI/DemoBadge';
import type { PriceAlert, Notification } from '../../types';

export default function MyAlertsPanel() {
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [notes, setNotes] = useState<Notification[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    Promise.all([alertsApi.list(), alertsApi.notifications()])
      .then(([alertsRes, notesRes]) => {
        setError('');
        setAlerts(alertsRes.data.data);
        setNotes(notesRes.data.data.filter((n) => n.type === 'PRICE_ALERT').slice(0, 5));
      })
      .catch((e) => setError(apiError(e, 'Could not load price alerts.').message));
  }, []);

  useEffect(() => { load(); }, [load]);

  const toggleActive = async (alert: PriceAlert) => {
    setError('');
    try {
      await alertsApi.setActive(alert.id, !alert.isActive);
      load();
    } catch (e) {
      setError(apiError(e, 'Could not update alert.').message);
    }
  };

  const removeAlert = async (id: string) => {
    setError('');
    try {
      await alertsApi.remove(id);
      load();
    } catch (e) {
      setError(apiError(e, 'Could not remove alert.').message);
    }
  };

  return (
    <div className="card p-5">
      <h2 className="font-semibold mb-3 flex items-center gap-1.5"><Bell className="w-4 h-4 text-green-700" /> Price alerts</h2>
      {error && <p className="text-xs text-red-600 mb-2">{error}</p>}
      {alerts.length === 0 ? (
        <p className="text-sm text-gray-500">No alerts yet. Open a commodity or mandi page and choose “Set price alert”.</p>
      ) : (
        <ul className="space-y-2 mb-3">
          {alerts.map((a) => (
            <li key={a.id} className="flex items-center justify-between text-sm">
              <span>{a.commodity?.name}{a.market ? ` @ ${a.market.name}` : ''} {a.condition === 'ABOVE' ? '≥' : '≤'} ₹{a.targetPrice.toLocaleString('en-IN')}/qtl</span>
              <span className="flex items-center gap-2">
                <button className="text-xs text-gray-500 underline" onClick={() => void toggleActive(a)}>{a.isActive ? 'Pause' : 'Resume'}</button>
                <button aria-label="Delete alert" onClick={() => void removeAlert(a.id)}><Trash2 className="w-3.5 h-3.5 text-gray-400 hover:text-red-500" /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <div className="border-t border-gray-100 pt-3 space-y-2">
          {notes.map((n) => (
            <div key={n.id} className="text-xs">
              <p className="font-medium flex items-center gap-1.5">{n.title}{n.isDemo && <DemoBadge label="DEMO" />}</p>
              <p className="text-gray-500">{n.message}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
