import { describe, it, expect } from 'vitest';
import { allocateByWeight, assertSharesSum } from '../src/services/allocation';
import { haulCostPaise } from '../src/services/landedPrice';
import { loadPricingConfig } from '../src/config/pricing';

const cfg = loadPricingConfig({} as NodeJS.ProcessEnv);

describe('batch transport allocation', () => {
  it('20 orders x 5 kg = 100 kg batch: per-order shares sum to the batch transport total', () => {
    const total = haulCostPaise(100, 15, cfg); // 81000 paise
    const shares = allocateByWeight(total, Array(20).fill(5));
    expect(shares).toHaveLength(20);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
    expect(new Set(shares)).toEqual(new Set([4050]));
    expect(() => assertSharesSum(shares, total)).not.toThrow();
  });

  it('uneven totals still sum exactly (largest remainder, rounded to paise)', () => {
    const total = 100001;
    const weights = [3, 7, 11, 13, 17, 19];
    const shares = allocateByWeight(total, weights);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
    shares.forEach((s) => expect(Number.isInteger(s)).toBe(true));
  });

  it('property: sums match for many random batches and shares track kg', () => {
    for (let i = 0; i < 300; i++) {
      const n = 1 + Math.floor(Math.random() * 40);
      const weights = Array.from({ length: n }, () => Math.round((0.5 + Math.random() * 50) * 100) / 100);
      const total = Math.floor(Math.random() * 500000);
      const shares = allocateByWeight(total, weights);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
      const sumW = weights.reduce((a, b) => a + b, 0);
      shares.forEach((s, k) => expect(Math.abs(s - (total * weights[k]) / sumW)).toBeLessThan(1));
    }
  });

  it('is deterministic and handles edge cases', () => {
    expect(allocateByWeight(100, [1, 1, 1])).toEqual(allocateByWeight(100, [1, 1, 1]));
    expect(allocateByWeight(0, [1, 2])).toEqual([0, 0]);
    expect(allocateByWeight(10, [])).toEqual([]);
    expect(() => allocateByWeight(10, [0, 0])).toThrow();
    expect(() => allocateByWeight(1.5, [1])).toThrow();
  });
});
