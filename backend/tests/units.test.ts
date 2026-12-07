import { describe, it, expect } from 'vitest';
import { comparePerKg, toKg, fromKg, kgPerUnit, supportedOrderUnits, unitKind } from '../src/lib/units';

describe('unit normalisation', () => {
  it('KG x1, Quintal x100, Tonne x1000', () => {
    expect(kgPerUnit('KG')).toBe(1);
    expect(kgPerUnit('Quintal')).toBe(100);
    expect(kgPerUnit('tonne')).toBe(1000);
    expect(toKg(5, 'Quintal')).toBe(500);
    expect(fromKg(250, 'Quintal')).toBe(2.5);
  });
  it('Box, Dozen, Piece are not weight units', () => {
    for (const u of ['Box', 'Dozen', 'Piece']) {
      expect(kgPerUnit(u)).toBeNull();
      expect(unitKind(u)).toBe('COUNT');
    }
    expect(unitKind('furlong')).toBeNull();
  });
  it('KG listing at Rs 14/kg vs mandi Rs 1200/quintal => per-kg comparison, +16.7% (NOT ~99% gap)', () => {
    const r = comparePerKg(14, 'KG', 1200, 'Quintal');
    expect(r.comparable).toBe(true);
    expect(r.listingPricePerKg).toBe(14);
    expect(r.referencePricePerKg).toBe(12);
    expect(r.diffPct).toBeCloseTo(16.667, 2);
  });
  it('quintal listing vs quintal mandi price compares like for like', () => {
    expect(comparePerKg(1400, 'Quintal', 1200, 'Quintal').diffPct).toBeCloseTo(16.667, 2);
  });
  it('tonne listing vs quintal mandi price', () => {
    expect(comparePerKg(12000, 'Tonne', 1200, 'Quintal').diffPct).toBeCloseTo(0, 6);
  });
  it('Box/Dozen/Piece listings are "not comparable"', () => {
    for (const u of ['Box', 'Dozen', 'Piece']) {
      const r = comparePerKg(100, u, 1200, 'Quintal');
      expect(r.comparable).toBe(false);
      expect(r.diffPct).toBeUndefined();
    }
  });
  it('supported order units', () => {
    expect(supportedOrderUnits('Quintal')).toEqual(['KG', 'Quintal', 'Tonne']);
    expect(supportedOrderUnits('Dozen')).toEqual(['Dozen']);
  });
});
