import { describe, it, expect } from 'vitest';
import { computeLandedPrice, haulCostPaise, withFinalTransport } from '../src/services/landedPrice';
import { loadPricingConfig } from '../src/config/pricing';

const cfg = loadPricingConfig({} as NodeJS.ProcessEnv); // pure defaults (Rs 27/km, 1000 kg, ...)
const farmPerKg = 4400; // Rs 220 per 5 kg = Rs 44/kg
const shopPerKg = 7000; // Rs 350 per 5 kg = Rs 70/kg

const rupees = (p: number) => p / 100;

describe('landed price engine - section 1 worked example (5 kg onions, farm Rs 220, shop Rs 350)', () => {
  it('default assumptions match the brief', () => {
    expect(cfg.truckRatePerKmPaise).toBe(2700);
    expect(cfg.truckCapacityKg).toBe(1000);
    expect(cfg.packagingSinglePaise).toBe(2000);
    expect(cfg.packagingBulkPaise).toBe(1000);
    expect(cfg.lastMileDoorstepPaise).toBe(6000);
    expect(cfg.lastMileCommunityPaise).toBe(1500);
    expect(cfg.platformFeePaise).toBe(1000);
    expect(cfg.paymentPct).toBe(2);
    expect(cfg.spoilagePct).toBe(3);
  });

  it('nearby farmer, single order, Rs 20 transport => ~Rs 343 (full cost stack)', () => {
    const r = computeLandedPrice({
      farmPricePerKgPaise: farmPerKg, distanceKm: 0, orderKg: 5, transportOverridePaise: 2000,
      lastMileMode: 'DOORSTEP', referencePricePerKgPaise: shopPerKg, config: cfg,
    });
    expect(rupees(r.breakdown.totalPaise)).toBeCloseTo(343, 0);
    expect(Math.abs(rupees(r.breakdown.totalPaise) - 343)).toBeLessThanOrEqual(1);
    expect(r.mode).toBe('SINGLE');
    expect(r.decision).toBe('PROCEED'); // below Rs 350
    expect(r.pctVsReference as number).toBeLessThan(0);
  });

  it('20 x 5 kg = 100 kg batch, 15 km, one truck => ~Rs 308 (-12% vs shop)', () => {
    const r = computeLandedPrice({
      farmPricePerKgPaise: farmPerKg, distanceKm: 15, orderKg: 5, batchKg: 100,
      lastMileMode: 'COMMUNITY_DROP', referencePricePerKgPaise: shopPerKg, config: cfg,
    });
    expect(haulCostPaise(100, 15, cfg)).toBe(81000); // 2 x 15 km x Rs 27 = Rs 810
    expect(r.breakdown.transportPaise).toBe(4050); // Rs 40.50 per 5 kg
    expect(r.breakdown.packagingPaise).toBe(1000); // bulk packaging
    expect(Math.abs(rupees(r.breakdown.totalPaise) - 308)).toBeLessThanOrEqual(1);
    expect(Math.round(r.pctVsReference as number)).toBe(-12);
    expect(r.decision).toBe('PROCEED');
    expect(r.mode).toBe('BATCH');
  });

  it('distant farmer, single order, Rs 100 transport: Rs 408 reproduces with fee and spoilage excluded (the brief arithmetic)', () => {
    const r = computeLandedPrice({
      farmPricePerKgPaise: farmPerKg, distanceKm: 0, orderKg: 5, transportOverridePaise: 10000,
      platformFeePaise: 0, spoilagePct: 0, lastMileMode: 'DOORSTEP', referencePricePerKgPaise: shopPerKg, config: cfg,
    });
    expect(Math.abs(rupees(r.breakdown.totalPaise) - 408)).toBeLessThanOrEqual(1);
    expect(Math.round(r.pctVsReference as number)).toBe(17);
    expect(r.decision).toBe('DO_NOT_AUTO_CONFIRM');
  });

  it('distant farmer, Rs 100 transport, FULL stack => Rs 424.93 (+21%): inconsistent with the brief 408 but same decision', () => {
    const r = computeLandedPrice({
      farmPricePerKgPaise: farmPerKg, distanceKm: 0, orderKg: 5, transportOverridePaise: 10000,
      lastMileMode: 'DOORSTEP', referencePricePerKgPaise: shopPerKg, config: cfg,
    });
    expect(r.breakdown.totalPaise).toBe(42493);
    expect(r.decision).toBe('DO_NOT_AUTO_CONFIRM');
  });

  it('breakdown lines always sum to the total', () => {
    const r = computeLandedPrice({ farmPricePerKgPaise: 1234, distanceKm: 37.3, orderKg: 7.5, referencePricePerKgPaise: 5000, config: cfg });
    const b = r.breakdown;
    expect(b.farmPaise + b.transportPaise + b.packagingPaise + b.lastMilePaise + b.platformFeePaise + b.spoilagePaise + b.paymentPaise).toBe(b.totalPaise);
    expect(Number.isInteger(b.totalPaise)).toBe(true);
  });
});

describe('decision thresholds', () => {
  const base = { farmPricePerKgPaise: 4400, distanceKm: 0, orderKg: 5, transportOverridePaise: 0, config: cfg };
  it('at or below shop price => PROCEED', () => {
    const t = computeLandedPrice({ ...base, referencePricePerKgPaise: 100000 }).breakdown.totalPaise;
    const r = computeLandedPrice({ ...base, referencePricePerKgPaise: t / 5 });
    expect(r.pctVsReference).toBe(0);
    expect(r.decision).toBe('PROCEED');
  });
  it('within 5% above => OFFER_ALTERNATIVES', () => {
    const t = computeLandedPrice({ ...base, referencePricePerKgPaise: 100000 }).breakdown.totalPaise;
    const r = computeLandedPrice({ ...base, referencePricePerKgPaise: t / 5 / 1.03 });
    expect(r.pctVsReference as number).toBeGreaterThan(0);
    expect(r.pctVsReference as number).toBeLessThanOrEqual(5);
    expect(r.decision).toBe('OFFER_ALTERNATIVES');
  });
  it('more than 5% above => DO_NOT_AUTO_CONFIRM', () => {
    const t = computeLandedPrice({ ...base, referencePricePerKgPaise: 100000 }).breakdown.totalPaise;
    const r = computeLandedPrice({ ...base, referencePricePerKgPaise: t / 5 / 1.08 });
    expect(r.decision).toBe('DO_NOT_AUTO_CONFIRM');
  });
  it('no reference => NO_REFERENCE (never silently PROCEED)', () => {
    expect(computeLandedPrice({ ...base, referencePricePerKgPaise: null }).decision).toBe('NO_REFERENCE');
  });
});

describe('transport model', () => {
  it('uses one truck per capacity block', () => {
    expect(haulCostPaise(1000, 10, cfg)).toBe(54000);
    expect(haulCostPaise(1001, 10, cfg)).toBe(108000);
  });
  it('single parcel pays the full empty-return haul', () => {
    const r = computeLandedPrice({ farmPricePerKgPaise: 1400, distanceKm: 15, orderKg: 5, config: cfg });
    expect(r.breakdown.transportPaise).toBe(81000);
  });
  it('rejects invalid input', () => {
    expect(() => computeLandedPrice({ farmPricePerKgPaise: 1400, distanceKm: 5, orderKg: 0, config: cfg })).toThrow();
  });
  it('withFinalTransport re-prices only transport and payment', () => {
    const r = computeLandedPrice({ farmPricePerKgPaise: 1400, distanceKm: 15, orderKg: 5, batchKg: 100, config: cfg });
    const b2 = withFinalTransport(r.breakdown, 5000, 2);
    expect(b2.farmPaise).toBe(r.breakdown.farmPaise);
    expect(b2.transportPaise).toBe(5000);
    expect(b2.farmPaise + b2.transportPaise + b2.packagingPaise + b2.lastMilePaise + b2.platformFeePaise + b2.spoilagePaise + b2.paymentPaise).toBe(b2.totalPaise);
  });
  it('env overrides are respected', () => {
    const c = loadPricingConfig({ PRICING_TRUCK_RATE_PER_KM: '30', PRICING_SPOILAGE_PCT: '5' } as unknown as NodeJS.ProcessEnv);
    expect(c.truckRatePerKmPaise).toBe(3000);
    expect(c.spoilagePct).toBe(5);
  });
});
