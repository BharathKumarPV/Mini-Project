import { ExternalLink, Info } from 'lucide-react';
import DemoBadge from '../UI/DemoBadge';
import { shortDate } from '../../lib/format';
import type { PriceComparison } from '../../types';

/**
 * Compares the listing with the nearest mandi (AGMARKNET) modal price. The unit conversion and market choice are
 * done by the server; this component only renders. It never compares different units (per kg vs per quintal) itself.
 */
export default function PriceTransparency({ comparison }: { comparison?: PriceComparison | null }) {
  if (!comparison || !comparison.available || !comparison.mandi) {
    return (
      <div className="bg-gray-50 rounded-lg p-4 text-sm text-gray-500">
        No mandi price is available for this commodity, so we cannot compare this listing.
      </div>
    );
  }
  const m = comparison.mandi;
  const diff = comparison.diffPct;
  const above = (diff ?? 0) > 0;

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <Info className="w-4 h-4 text-amber-600 flex-shrink-0" />
        <span className="font-semibold text-amber-800">Listing vs mandi price</span>
        {m.isDemo && <DemoBadge />}
      </div>

      {!comparison.comparable ? (
        <p className="text-xs text-gray-600">
          {comparison.reason ?? 'This listing is priced per piece/box/dozen, which cannot be compared with a per-quintal mandi price.'}{' '}
          <strong>Not comparable.</strong>
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div>
              <p className="text-xs text-gray-500 mb-0.5">Listing (per kg)</p>
              <p className="font-bold text-gray-900">₹{comparison.listingPricePerKg?.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500 mb-0.5">Mandi modal (per kg)</p>
              <p className="font-bold text-gray-700">₹{comparison.referencePricePerKg?.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
              <p className="text-[11px] text-gray-400">₹{m.modalPrice.toLocaleString('en-IN')}/{m.unit} converted</p>
            </div>
          </div>
          {diff !== null && diff !== undefined && (
            <div className={`text-xs px-2 py-1.5 rounded ${above ? 'bg-orange-100 text-orange-700' : 'bg-green-100 text-green-700'}`}>
              Farm-gate listing is {Math.abs(diff)}% {above ? 'above' : 'below'} this mandi price. A mandi price is a wholesale price; it is not what you will pay delivered.
            </div>
          )}
        </>
      )}

      <div className="mt-2 text-xs text-gray-500 space-y-0.5">
        <p>
          Market: <strong>{m.marketName}</strong>
          {m.district && m.state ? ` (${m.district}, ${m.state})` : ''} · price date {shortDate(m.priceDate)}
        </p>
        {!comparison.isLocal && <p className="text-orange-700">No mandi in your district or state had data; this is the nearest available market elsewhere.</p>}
        {m.isDemo ? (
          <p>Source: seeded demo data. Not a real market price.</p>
        ) : (
          <p>
            Source:{' '}
            <a href="https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi" target="_blank" rel="noopener noreferrer" className="text-green-700 hover:underline inline-flex items-center gap-0.5">
              AGMARKNET via data.gov.in <ExternalLink className="w-3 h-3" />
            </a>
            . Prices are indicative.
          </p>
        )}
      </div>
    </div>
  );
}
