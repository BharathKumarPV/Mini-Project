/**
 * Pricing assumptions for the landed-price engine.
 *
 * ALL values are INDICATIVE ASSUMPTIONS, not measured data. They are configurable via env vars
 * (see README "Pricing assumptions") and are returned verbatim in every API response that uses
 * them under the key `assumptions`, so the UI can label them as assumptions.
 *
 * Money is expressed in integer paise (1 rupee = 100 paise) everywhere in this config.
 */
import { numEnv } from './env';

export interface PricingConfig {
  /** Mini-truck rate per km, paise. Default Rs 27/km (indicative). */
  truckRatePerKmPaise: number;
  /** Mini-truck capacity in kg. Default 1000. */
  truckCapacityKg: number;
  /** Multiplier on one-way km for the haul. 2 = empty return counted. */
  haulKmMultiplier: number;
  /** Packaging per order, paise: single parcel vs bulk. */
  packagingSinglePaise: number;
  packagingBulkPaise: number;
  /** Last-mile per order, paise: doorstep vs community drop-off. */
  lastMileDoorstepPaise: number;
  lastMileCommunityPaise: number;
  /** Platform fee per order, paise (assumption). */
  platformFeePaise: number;
  /** Payment gateway cost as % of pre-payment subtotal (assumption; no gateway is integrated). */
  paymentPct: number;
  /** Spoilage allowance as % of farm price (3-5% indicative range). */
  spoilagePct: number;
  /** Decision threshold: within this % above reference => OFFER_ALTERNATIVES; beyond => DO_NOT_AUTO_CONFIRM. */
  thresholdPct: number;
  /** Batch defaults. */
  batchMinKg: number;
  batchCutoffHours: number;
  dispatchWindowStartHours: number;
  dispatchWindowEndHours: number;
  /** Radius (km) used when searching for offers if the caller does not pass radiusKm. */
  defaultRadiusKm: number;
}

export function loadPricingConfig(env: NodeJS.ProcessEnv = process.env): PricingConfig {
  const rs = (name: string, defRupees: number) => Math.round(numEnv(name, defRupees, env) * 100);
  return {
    truckRatePerKmPaise: rs('PRICING_TRUCK_RATE_PER_KM', 27),
    truckCapacityKg: numEnv('PRICING_TRUCK_CAPACITY_KG', 1000, env),
    haulKmMultiplier: numEnv('PRICING_HAUL_KM_MULTIPLIER', 2, env),
    packagingSinglePaise: rs('PRICING_PACKAGING_SINGLE', 20),
    packagingBulkPaise: rs('PRICING_PACKAGING_BULK', 10),
    lastMileDoorstepPaise: rs('PRICING_LASTMILE_DOORSTEP', 60),
    lastMileCommunityPaise: rs('PRICING_LASTMILE_COMMUNITY', 15),
    platformFeePaise: rs('PRICING_PLATFORM_FEE', 10),
    paymentPct: numEnv('PRICING_PAYMENT_PCT', 2, env),
    spoilagePct: numEnv('PRICING_SPOILAGE_PCT', 3, env),
    thresholdPct: numEnv('PRICING_THRESHOLD_PCT', 5, env),
    batchMinKg: numEnv('BATCH_MIN_KG', 100, env),
    batchCutoffHours: numEnv('BATCH_CUTOFF_HOURS', 48, env),
    dispatchWindowStartHours: numEnv('BATCH_DISPATCH_START_HOURS', 12, env),
    dispatchWindowEndHours: numEnv('BATCH_DISPATCH_END_HOURS', 36, env),
    defaultRadiusKm: numEnv('OFFERS_DEFAULT_RADIUS_KM', 150, env),
  };
}

export const PRICING_NOTE =
  'Indicative assumptions, not measured data. Truck rate and farmer-share figures are illustrative; see README for sources.';

export const pricing: PricingConfig = loadPricingConfig();
