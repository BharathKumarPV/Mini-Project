/**
 * Landed-price engine (pure, no I/O).
 *
 * landed all-in = farm + transport share + packaging + last-mile + platform fee + spoilage + payment cost
 *   - farm       : farm price/kg x order kg
 *   - transport  : single order -> full haul (2 x km x rate, empty return counted, per truck)
 *                  batch        -> haul for the whole batch split by kg share
 *   - spoilage   : spoilagePct of the farm price
 *   - payment    : paymentPct of the sum of everything above (what the buyer would pay through a gateway)
 *
 * Every component is rounded to whole paise independently; total is the sum of the rounded components,
 * so the displayed breakdown always adds up exactly.
 *
 * All rates come from config/pricing.ts (env-overridable). They are ASSUMPTIONS and are returned
 * in the result as `assumptions`.
 */
import { PricingConfig, pricing as defaultPricing, PRICING_NOTE } from '../config/pricing';

export type PackagingMode = 'SINGLE' | 'BULK';
export type LastMileMode = 'DOORSTEP' | 'COMMUNITY_DROP';
export type Decision = 'PROCEED' | 'OFFER_ALTERNATIVES' | 'DO_NOT_AUTO_CONFIRM' | 'NO_REFERENCE';

export interface LandedInput {
  /** Farm price in paise per kg (may be fractional). */
  farmPricePerKgPaise: number;
  /** One-way farmer-to-buyer distance in km. Ignored if transportOverridePaise is given. */
  distanceKm: number;
  orderKg: number;
  /** Total kg in the pooled batch INCLUDING this order. Omit for a single-parcel order. */
  batchKg?: number;
  packagingMode?: PackagingMode;
  lastMileMode?: LastMileMode;
  /** Overrides (paise / %) for what-if analysis; default from config. */
  platformFeePaise?: number;
  paymentPct?: number;
  spoilagePct?: number;
  /** Local shop reference price in paise per kg. */
  referencePricePerKgPaise?: number | null;
  /** Fixed transport for this order, bypassing the km x rate formula (used for the worked example and what-ifs). */
  transportOverridePaise?: number;
  config?: PricingConfig;
}

export interface LandedBreakdown {
  farmPaise: number;
  transportPaise: number;
  packagingPaise: number;
  lastMilePaise: number;
  platformFeePaise: number;
  spoilagePaise: number;
  paymentPaise: number;
  totalPaise: number;
}

export interface LandedResult {
  mode: 'SINGLE' | 'BATCH';
  orderKg: number;
  batchKg: number | null;
  distanceKm: number;
  breakdown: LandedBreakdown;
  perKgAllInPaise: number;
  referencePricePerKgPaise: number | null;
  referenceTotalPaise: number | null;
  /** (all-in - reference) / reference x 100, 2 d.p.; null when no reference. */
  pctVsReference: number | null;
  decision: Decision;
  packagingMode: PackagingMode;
  lastMileMode: LastMileMode;
  assumptions: AssumptionsView;
}

export interface AssumptionsView {
  note: string;
  truckRatePerKmRupees: number;
  truckCapacityKg: number;
  haulKmMultiplier: number;
  packagingSingleRupees: number;
  packagingBulkRupees: number;
  lastMileDoorstepRupees: number;
  lastMileCommunityRupees: number;
  platformFeeRupees: number;
  paymentPct: number;
  spoilagePct: number;
  thresholdPct: number;
}

export function assumptionsView(cfg: PricingConfig, over?: { platformFeePaise?: number; paymentPct?: number; spoilagePct?: number }): AssumptionsView {
  return {
    note: PRICING_NOTE,
    truckRatePerKmRupees: cfg.truckRatePerKmPaise / 100,
    truckCapacityKg: cfg.truckCapacityKg,
    haulKmMultiplier: cfg.haulKmMultiplier,
    packagingSingleRupees: cfg.packagingSinglePaise / 100,
    packagingBulkRupees: cfg.packagingBulkPaise / 100,
    lastMileDoorstepRupees: cfg.lastMileDoorstepPaise / 100,
    lastMileCommunityRupees: cfg.lastMileCommunityPaise / 100,
    platformFeeRupees: (over?.platformFeePaise ?? cfg.platformFeePaise) / 100,
    paymentPct: over?.paymentPct ?? cfg.paymentPct,
    spoilagePct: over?.spoilagePct ?? cfg.spoilagePct,
    thresholdPct: cfg.thresholdPct,
  };
}

/** Total cost (paise) of hauling `totalKg` over `distanceKm` one-way, empty return counted, one truck per capacity block. */
export function haulCostPaise(totalKg: number, distanceKm: number, cfg: PricingConfig = defaultPricing): number {
  const trucks = Math.max(1, Math.ceil(totalKg / cfg.truckCapacityKg));
  return Math.round(trucks * cfg.haulKmMultiplier * distanceKm * cfg.truckRatePerKmPaise);
}

export function decide(pctVsReference: number | null, thresholdPct: number): Decision {
  if (pctVsReference === null) return 'NO_REFERENCE';
  if (pctVsReference <= 0) return 'PROCEED';
  if (pctVsReference <= thresholdPct) return 'OFFER_ALTERNATIVES';
  return 'DO_NOT_AUTO_CONFIRM';
}

export function computeLandedPrice(input: LandedInput): LandedResult {
  const cfg = input.config ?? defaultPricing;
  if (!(input.orderKg > 0)) throw new Error('orderKg must be > 0');
  if (!(input.farmPricePerKgPaise >= 0)) throw new Error('farmPricePerKgPaise must be >= 0');
  if (!(input.distanceKm >= 0) && input.transportOverridePaise === undefined) throw new Error('distanceKm must be >= 0');

  const isBatch = input.batchKg !== undefined && input.batchKg > 0;
  const batchKg = isBatch ? Math.max(input.batchKg as number, input.orderKg) : null;
  const packagingMode: PackagingMode = input.packagingMode ?? (isBatch ? 'BULK' : 'SINGLE');
  const lastMileMode: LastMileMode = input.lastMileMode ?? 'DOORSTEP';
  const feePaise = input.platformFeePaise ?? cfg.platformFeePaise;
  const paymentPct = input.paymentPct ?? cfg.paymentPct;
  const spoilagePct = input.spoilagePct ?? cfg.spoilagePct;

  const farmPaise = Math.round(input.farmPricePerKgPaise * input.orderKg);

  let transportPaise: number;
  if (input.transportOverridePaise !== undefined) {
    transportPaise = Math.round(input.transportOverridePaise);
  } else if (isBatch) {
    transportPaise = Math.round((haulCostPaise(batchKg as number, input.distanceKm, cfg) * input.orderKg) / (batchKg as number));
  } else {
    transportPaise = haulCostPaise(input.orderKg, input.distanceKm, cfg);
  }

  const packagingPaise = packagingMode === 'BULK' ? cfg.packagingBulkPaise : cfg.packagingSinglePaise;
  const lastMilePaise = lastMileMode === 'COMMUNITY_DROP' ? cfg.lastMileCommunityPaise : cfg.lastMileDoorstepPaise;
  const spoilagePaise = Math.round((farmPaise * spoilagePct) / 100);
  const preGateway = farmPaise + transportPaise + packagingPaise + lastMilePaise + feePaise + spoilagePaise;
  const paymentPaise = Math.round((preGateway * paymentPct) / 100);
  const totalPaise = preGateway + paymentPaise;

  const refPerKg = input.referencePricePerKgPaise ?? null;
  const referenceTotalPaise = refPerKg === null ? null : Math.round(refPerKg * input.orderKg);
  const pctVsReference =
    referenceTotalPaise && referenceTotalPaise > 0
      ? Math.round(((totalPaise - referenceTotalPaise) / referenceTotalPaise) * 10000) / 100
      : null;

  return {
    mode: isBatch ? 'BATCH' : 'SINGLE',
    orderKg: input.orderKg,
    batchKg,
    distanceKm: Math.round(input.distanceKm * 10) / 10,
    breakdown: { farmPaise, transportPaise, packagingPaise, lastMilePaise, platformFeePaise: feePaise, spoilagePaise, paymentPaise, totalPaise },
    perKgAllInPaise: Math.round(totalPaise / input.orderKg),
    referencePricePerKgPaise: refPerKg,
    referenceTotalPaise,
    pctVsReference,
    decision: decide(pctVsReference, cfg.thresholdPct),
    packagingMode,
    lastMileMode,
    assumptions: assumptionsView(cfg, { platformFeePaise: feePaise, paymentPct, spoilagePct }),
  };
}

/**
 * Re-price an existing breakdown after the transport share is finalised (batch lock).
 * Only transport (and the dependent payment cost) change; every other line is preserved.
 */
export function withFinalTransport(b: LandedBreakdown, transportPaise: number, paymentPct: number): LandedBreakdown {
  const pre = b.farmPaise + transportPaise + b.packagingPaise + b.lastMilePaise + b.platformFeePaise + b.spoilagePaise;
  const paymentPaise = Math.round((pre * paymentPct) / 100);
  return { ...b, transportPaise, paymentPaise, totalPaise: pre + paymentPaise };
}
