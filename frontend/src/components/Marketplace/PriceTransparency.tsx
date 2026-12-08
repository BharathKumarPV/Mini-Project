import { BarChart3, ExternalLink } from 'lucide-react';
import { shortDate } from '../../lib/format';
import type { PriceComparison } from '../../types';

/**
 * Displays a clean market price benchmark for the produce listing against the nearest mandi modal rate.
 */
export default function PriceTransparency({ comparison }: { comparison?: PriceComparison | null }) {
  if (!comparison || !comparison.available || !comparison.mandi) {
    return (
      <div className="bg-white border border-[#171717]/[0.08] rounded-2xl p-4 text-sm text-[#525252]">
        Mandi price benchmark is currently unavailable for this commodity.
      </div>
    );
  }

  const m = comparison.mandi;
  const diff = comparison.diffPct;
  const above = (diff ?? 0) > 0;

  return (
    <div className="bg-white border border-[#171717]/[0.08] rounded-2xl p-4 sm:p-5 text-sm">
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[#525252] flex-shrink-0" strokeWidth={1.5} />
          <span className="font-medium text-[#171717]">Mandi price reference</span>
        </div>

        {comparison.comparable && diff !== null && diff !== undefined && (
          <span
            className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium tabular-nums border ${
              above
                ? 'bg-[#F8F9F7] text-[#525252] border-[#171717]/[0.08]'
                : 'bg-green-50 text-[#15803D] border-[#15803D]/20'
            }`}
          >
            {above ? `+${Math.abs(diff)}% vs mandi` : `${Math.abs(diff)}% below mandi`}
          </span>
        )}
      </div>

      {!comparison.comparable ? (
        <p className="text-xs text-[#525252]">
          {comparison.reason ?? 'Priced per unit rather than by weight.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-[#F8F9F7] border border-[#171717]/[0.06] rounded-lg p-3">
            <p className="text-xs text-[#525252] mb-0.5">Farm-gate price</p>
            <p className="text-base font-medium text-[#171717] tabular-nums">
              ₹{comparison.listingPricePerKg?.toLocaleString('en-IN', { maximumFractionDigits: 2 })} / kg
            </p>
          </div>
          <div className="bg-[#F8F9F7] border border-[#171717]/[0.06] rounded-lg p-3">
            <p className="text-xs text-[#525252] mb-0.5 truncate">{m.marketName || 'Mandi modal'}</p>
            <p className="text-base font-medium text-[#171717] tabular-nums">
              ₹{comparison.referencePricePerKg?.toLocaleString('en-IN', { maximumFractionDigits: 2 })} / kg
            </p>
            <p className="text-[11px] text-[#737373] tabular-nums mt-0.5">
              ₹{m.modalPrice.toLocaleString('en-IN')}/{m.unit}
            </p>
          </div>
        </div>
      )}

      <div className="mt-3 pt-3 border-t border-[#171717]/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-[#525252]">
        <span>
          {m.marketName}
          {m.district && m.state ? ` (${m.district}, ${m.state})` : ''} · {shortDate(m.priceDate)}
        </span>
        {!m.isDemo && (
          <a
            href="https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#15803D] hover:underline inline-flex items-center gap-0.5 font-medium"
          >
            AGMARKNET <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
}
