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

/** Shows the landed-price components. Every figure except the farm price is an ASSUMPTION - labelled as such. */
export default function LandedBreakdownView({ landed, showAssumptions = true }: { landed: LandedResult; showAssumptions?: boolean }) {
  const a = landed.assumptions;
  const hints: Record<string, string> = {
    transportPaise:
      landed.mode === 'BATCH'
        ? `${landed.distanceKm} km, split by kg share of the pooled shipment`
        : `${landed.distanceKm} km, whole truck for this order, empty return counted`,
    packagingPaise: `₹${landed.packagingMode === 'BULK' ? a.packagingBulkRupees : a.packagingSingleRupees} (${landed.packagingMode.toLowerCase()})`,
    lastMilePaise: landed.lastMileMode === 'DOORSTEP' ? `doorstep ₹${a.lastMileDoorstepRupees}` : `community drop ₹${a.lastMileCommunityRupees}`,
    platformFeePaise: `₹${a.platformFeeRupees}`,
    spoilagePaise: `${a.spoilagePct}% of farm price`,
    paymentPaise: `${a.paymentPct}%`,
  };
  return (
    <div className="text-sm">
      <table className="w-full">
        <tbody>
          {ROWS.map(([k, label]) => (
            <tr key={k} className="border-b border-gray-100">
              <td className="py-1.5 text-gray-600">
                {label}
                {hints[k] && <span className="block text-[11px] text-gray-400">{hints[k]}</span>}
              </td>
              <td className="py-1.5 text-right tabular-nums">{rupeesFromPaise(landed.breakdown[k])}</td>
            </tr>
          ))}
          <tr>
            <td className="pt-2 font-semibold text-gray-900">All-in total</td>
            <td className="pt-2 text-right font-semibold text-gray-900 tabular-nums">{rupeesFromPaise(landed.breakdown.totalPaise)}</td>
          </tr>
          <tr>
            <td className="text-gray-500 text-xs">≈ per kg</td>
            <td className="text-right text-gray-500 text-xs tabular-nums">{rupeesFromPaise(landed.perKgAllInPaise)}</td>
          </tr>
        </tbody>
      </table>
      {landed.referencePricePerKgPaise !== null && (
        <p className="mt-2 text-xs text-gray-600">
          Local reference: {rupeesFromPaise(landed.referencePricePerKgPaise)}/kg
          {landed.referenceTotalPaise !== null && <> → {rupeesFromPaise(landed.referenceTotalPaise)} for this quantity</>}
          {landed.pctVsReference !== null && <> · all-in is <strong>{pct(landed.pctVsReference)}</strong> vs reference</>}
        </p>
      )}
      {showAssumptions && (
        <p className="mt-2 text-[11px] text-gray-400">
          ASSUMPTIONS, not measured values: truck ₹{a.truckRatePerKmRupees}/km, {a.truckCapacityKg} kg capacity, return trip counted (×{a.haulKmMultiplier}). {a.note}
        </p>
      )}
    </div>
  );
}
