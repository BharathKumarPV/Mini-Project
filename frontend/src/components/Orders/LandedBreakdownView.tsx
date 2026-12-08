import { rupeesFromPaise, pct } from '../../lib/format';
import type { LandedResult } from '../../types';

const ROWS: Array<[keyof LandedResult['breakdown'], string]> = [
  ['farmPaise', 'Farm price'],
  ['transportPaise', 'Transport (your share)'],
  ['packagingPaise', 'Packaging'],
  ['lastMilePaise', 'Last mile'],
  ['platformFeePaise', 'Platform fee'],
  ['spoilagePaise', 'Spoilage allowance'],
  ['paymentPaise', 'Payment cost'],
];

/** Displays the itemized delivered-price breakdown. */
export default function LandedBreakdownView({ landed, showAssumptions: _showAssumptions }: { landed: LandedResult; showAssumptions?: boolean }) {
  void _showAssumptions;
  const a = landed.assumptions;
  const hints: Record<string, string> = {
    transportPaise:
      landed.mode === 'BATCH'
        ? `${landed.distanceKm} km, shared across pooled batch`
        : `${landed.distanceKm} km, dedicated truck`,
    packagingPaise: `₹${landed.packagingMode === 'BULK' ? a.packagingBulkRupees : a.packagingSingleRupees} (${landed.packagingMode.toLowerCase()})`,
    lastMilePaise: landed.lastMileMode === 'DOORSTEP' ? `doorstep ₹${a.lastMileDoorstepRupees}` : `community drop ₹${a.lastMileCommunityRupees}`,
    platformFeePaise: `₹${a.platformFeeRupees}`,
    spoilagePaise: `${a.spoilagePct}% handling allowance`,
    paymentPaise: `${a.paymentPct}%`,
  };
  return (
    <div className="text-sm">
      <table className="w-full">
        <tbody>
          {ROWS.map(([k, label]) => (
            <tr key={k} className="border-b border-[#171717]/[0.06]">
              <td className="py-1.5 text-[#525252]">
                {label}
                {hints[k] && <span className="block text-[11px] text-[#737373]">{hints[k]}</span>}
              </td>
              <td className="py-1.5 text-right text-[#171717] tabular-nums">{rupeesFromPaise(landed.breakdown[k])}</td>
            </tr>
          ))}
          <tr>
            <td className="pt-2.5 font-medium text-[#171717]">All-in total</td>
            <td className="pt-2.5 text-right font-medium text-[#171717] tabular-nums">{rupeesFromPaise(landed.breakdown.totalPaise)}</td>
          </tr>
          <tr>
            <td className="text-[#737373] text-xs">≈ per kg</td>
            <td className="text-right text-[#737373] text-xs tabular-nums">{rupeesFromPaise(landed.perKgAllInPaise)}</td>
          </tr>
        </tbody>
      </table>
      {landed.referencePricePerKgPaise !== null && (
        <p className="mt-2 text-xs text-[#525252] tabular-nums">
          Local reference: {rupeesFromPaise(landed.referencePricePerKgPaise)}/kg
          {landed.referenceTotalPaise !== null && <> → {rupeesFromPaise(landed.referenceTotalPaise)} for this quantity</>}
          {landed.pctVsReference !== null && <> · all-in is <strong>{pct(landed.pctVsReference)}</strong> vs reference</>}
        </p>
      )}
    </div>
  );
}
