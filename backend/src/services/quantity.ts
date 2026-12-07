/** Order quantity validation (pure). Quantities are converted to kg for weight units; count units stay in their unit. */
import { canonicalUnit, isWeightUnit, supportedOrderUnits, toKg } from '../lib/units';

export const MIN_ORDER_KG = 0.01;

export interface StockedProduct {
  unit: string;
  /** Authoritative stock in kg for weight units; null for count units. */
  quantityKg: number | null;
  /** Stock in the listing's own unit (authoritative for count units). */
  quantity: number;
}

export type QuantityCheck =
  | { ok: true; unit: string; quantity: number; quantityKg: number | null; stockUnits: number }
  | { ok: false; code: 'INVALID_QUANTITY' | 'OUT_OF_STOCK'; error: string };

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function availableStock(p: StockedProduct): { amount: number; label: string } {
  return isWeightUnit(p.unit)
    ? { amount: p.quantityKg ?? 0, label: 'kg' }
    : { amount: p.quantity, label: p.unit };
}

export function validateOrderQuantity(
  input: { quantity: unknown; unit: unknown },
  product: StockedProduct
): QuantityCheck {
  const q = input.quantity;
  if (typeof q !== 'number' || !Number.isFinite(q)) return { ok: false, code: 'INVALID_QUANTITY', error: 'Quantity must be a number' };
  if (q <= 0) return { ok: false, code: 'INVALID_QUANTITY', error: 'Quantity must be greater than 0' };

  const unit = canonicalUnit(typeof input.unit === 'string' && input.unit ? input.unit : product.unit);
  const supported = supportedOrderUnits(product.unit);
  if (!unit || !supported.includes(unit)) {
    return { ok: false, code: 'INVALID_QUANTITY', error: `Unit must be one of: ${supported.join(', ')}` };
  }

  if (isWeightUnit(unit)) {
    const kg = round3(toKg(q, unit) as number);
    if (kg < MIN_ORDER_KG) return { ok: false, code: 'INVALID_QUANTITY', error: `Minimum order is ${MIN_ORDER_KG} kg` };
    const avail = product.quantityKg ?? 0;
    if (kg > avail + 1e-9) return { ok: false, code: 'OUT_OF_STOCK', error: `Only ${round3(avail)} kg left` };
    return { ok: true, unit, quantity: q, quantityKg: kg, stockUnits: kg };
  }

  // Count units (Box, Dozen, Piece): whole numbers only
  if (!Number.isInteger(q)) return { ok: false, code: 'INVALID_QUANTITY', error: `${unit} orders must be whole numbers` };
  if (q > product.quantity + 1e-9) return { ok: false, code: 'OUT_OF_STOCK', error: `Only ${product.quantity} ${product.unit} left` };
  return { ok: true, unit, quantity: q, quantityKg: null, stockUnits: q };
}
