/**
 * Unit handling. Weight units are normalised to kilograms; count units (Box, Dozen, Piece)
 * are NOT convertible to kg and therefore not comparable against mandi (per-quintal) prices.
 */

export type UnitKind = 'WEIGHT' | 'COUNT';

const WEIGHT_KG: Record<string, number> = {
  KG: 1,
  KGS: 1,
  KILOGRAM: 1,
  QUINTAL: 100,
  QTL: 100,
  TONNE: 1000,
  TON: 1000,
  MT: 1000,
};

const COUNT_UNITS = new Set(['BOX', 'DOZEN', 'PIECE', 'PC', 'PCS']);

/** Canonical display names for units we accept. */
export const CANONICAL_UNITS: Record<string, string> = {
  KG: 'KG', KGS: 'KG', KILOGRAM: 'KG',
  QUINTAL: 'Quintal', QTL: 'Quintal',
  TONNE: 'Tonne', TON: 'Tonne', MT: 'Tonne',
  BOX: 'Box', DOZEN: 'Dozen', PIECE: 'Piece', PC: 'Piece', PCS: 'Piece',
};

function key(unit: string): string {
  return String(unit ?? '').trim().toUpperCase();
}

export function canonicalUnit(unit: string): string | null {
  return CANONICAL_UNITS[key(unit)] ?? null;
}

export function unitKind(unit: string): UnitKind | null {
  const k = key(unit);
  if (k in WEIGHT_KG) return 'WEIGHT';
  if (COUNT_UNITS.has(k)) return 'COUNT';
  return null;
}

/** kg in one `unit`, or null for count/unknown units. */
export function kgPerUnit(unit: string): number | null {
  const v = WEIGHT_KG[key(unit)];
  return v === undefined ? null : v;
}

export function isWeightUnit(unit: string): boolean {
  return kgPerUnit(unit) !== null;
}

/** Quantity in `unit` -> kg. Null if not a weight unit. */
export function toKg(quantity: number, unit: string): number | null {
  const f = kgPerUnit(unit);
  return f === null ? null : quantity * f;
}

/** kg -> quantity in `unit`. Null if not a weight unit. */
export function fromKg(kg: number, unit: string): number | null {
  const f = kgPerUnit(unit);
  return f === null ? null : kg / f;
}

/** Units a buyer may order a listing in: weight listings accept any weight unit; count listings only their own unit. */
export function supportedOrderUnits(listingUnit: string): string[] {
  if (isWeightUnit(listingUnit)) return ['KG', 'Quintal', 'Tonne'];
  const c = canonicalUnit(listingUnit);
  return c ? [c] : [];
}

export interface PriceComparison {
  comparable: boolean;
  reason?: string;
  listingPricePerKg?: number;
  referencePricePerKg?: number;
  diffPct?: number;
}

/**
 * Compare a listing price (per listing unit) with a mandi price (per mandi unit) on a per-kg basis.
 * Returns comparable=false for Box/Dozen/Piece (or unknown) units.
 */
export function comparePerKg(
  listingPrice: number,
  listingUnit: string,
  mandiPrice: number,
  mandiUnit: string
): PriceComparison {
  const lf = kgPerUnit(listingUnit);
  const mf = kgPerUnit(mandiUnit);
  if (lf === null) {
    return { comparable: false, reason: `Listing unit "${listingUnit}" has no fixed weight, so it cannot be compared with mandi prices.` };
  }
  if (mf === null) {
    return { comparable: false, reason: `Mandi unit "${mandiUnit}" is not a weight unit.` };
  }
  const listingPricePerKg = listingPrice / lf;
  const referencePricePerKg = mandiPrice / mf;
  if (referencePricePerKg <= 0) return { comparable: false, reason: 'Reference price is zero.' };
  const diffPct = ((listingPricePerKg - referencePricePerKg) / referencePricePerKg) * 100;
  return { comparable: true, listingPricePerKg, referencePricePerKg, diffPct };
}
