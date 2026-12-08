/**
 * Quote builder: turns (product, quantity, locations, fulfilment) into a landed-price result.
 * Pure — callers supply the data (including the kg already pooled in an open batch).
 */
import { PricingConfig, pricing as defaultPricing } from '../config/pricing';
import { haversineKm, ResolvedLocation } from '../lib/geo';
import { kgPerUnit } from '../lib/units';
import { computeLandedPrice, LandedResult, LastMileMode, withFinalTransport } from './landedPrice';

export type Fulfilment = 'SINGLE' | 'BATCH';

export interface QuoteInput {
  pricePaisePerListingUnit: number;
  listingUnit: string;
  orderKg: number;
  farmerLoc: ResolvedLocation | null;
  buyerLoc: ResolvedLocation | null;
  fulfilment: Fulfilment;
  lastMile: LastMileMode;
  /** kg already in the open batch for this farmer+commodity+cluster, excluding this order. */
  currentBatchKg: number;
  /** If a batch already exists its distance is used for everyone in it. */
  existingBatchDistanceKm?: number | null;
  referencePricePerKgPaise: number | null;
  config?: PricingConfig;
}

export type QuoteResult =
  | {
      ok: true;
      /** Basis for the decision and the stored estimate. Batch mode: price once the batch reaches its minimum size. */
      landed: LandedResult;
      /** Batch mode only: price if the batch stays at its CURRENT size (nobody else joins). Informational, pessimistic. */
      currentPool: LandedResult | null;
      distanceKm: number;
      distanceSource: string;
    }
  | { ok: false; code: 'LOCATION_UNKNOWN' | 'NOT_WEIGHT_UNIT'; error: string };

export function buildQuote(q: QuoteInput): QuoteResult {
  const cfg = q.config ?? defaultPricing;
  const factor = kgPerUnit(q.listingUnit);
  if (factor === null) return { ok: false, code: 'NOT_WEIGHT_UNIT', error: 'Landed price needs a weight unit (KG, Quintal or Tonne).' };

  let distanceKm: number;
  let distanceSource: string;
  if (q.fulfilment === 'BATCH' && q.existingBatchDistanceKm != null) {
    distanceKm = q.existingBatchDistanceKm;
    distanceSource = 'batch';
  } else if (q.farmerLoc && q.buyerLoc) {
    distanceKm = haversineKm(q.farmerLoc, q.buyerLoc);
    distanceSource =
      q.farmerLoc.source === 'coordinates' && q.buyerLoc.source === 'coordinates' ? 'straight-line (coordinates)' : 'straight-line (district centroid)';
  } else if (!q.farmerLoc) {
    return { ok: false, code: 'LOCATION_UNKNOWN', error: 'Origin farm location is unavailable for this listing.' };
  } else {
    return { ok: false, code: 'LOCATION_UNKNOWN', error: 'Set a valid Indian state and district to calculate delivery pricing.' };
  }

  const farmPricePerKgPaise = q.pricePaisePerListingUnit / factor;
  const isBatch = q.fulfilment === 'BATCH';
  const base = {
    farmPricePerKgPaise,
    distanceKm,
    orderKg: q.orderKg,
    lastMileMode: q.lastMile,
    referencePricePerKgPaise: q.referencePricePerKgPaise,
    config: cfg,
  };
  const poolKg = q.currentBatchKg + q.orderKg;
  const landed = computeLandedPrice({ ...base, ...(isBatch ? { batchKg: Math.max(cfg.batchMinKg, poolKg) } : {}) });
  const currentPool = isBatch ? computeLandedPrice({ ...base, batchKg: poolKg }) : null;
  return { ok: true, landed, currentPool, distanceKm, distanceSource };
}

/** Compact summary of a landed result for list/offer responses. */
export function summarise(l: LandedResult) {
  return {
    totalPaise: l.breakdown.totalPaise,
    perKgAllInPaise: l.perKgAllInPaise,
    pctVsReference: l.pctVsReference,
    decision: l.decision,
    mode: l.mode,
  };
}

export { withFinalTransport };
