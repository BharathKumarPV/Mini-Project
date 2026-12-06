import { describe, it, expect } from 'vitest';
import { validateOrderQuantity } from '../src/services/quantity';

const onions = { unit: 'Quintal', quantityKg: 500, quantity: 5 }; // listed in quintals, 500 kg in stock
const dozens = { unit: 'Dozen', quantityKg: null, quantity: 10 };

describe('order quantity validation', () => {
  it('rejects 0', () => {
    const r = validateOrderQuantity({ quantity: 0, unit: 'KG' }, onions);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_QUANTITY');
  });
  it('rejects negative', () => {
    const r = validateOrderQuantity({ quantity: -3, unit: 'KG' }, onions);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_QUANTITY');
  });
  it('rejects NaN / non-number', () => {
    const r1 = validateOrderQuantity({ quantity: NaN, unit: 'KG' }, onions);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.code).toBe('INVALID_QUANTITY');
    const r2 = validateOrderQuantity({ quantity: '5' as unknown as number, unit: 'KG' }, onions);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.code).toBe('INVALID_QUANTITY');
  });
  it('rejects above stock (in kg) with OUT_OF_STOCK and kilos left', () => {
    const r = validateOrderQuantity({ quantity: 501, unit: 'KG' }, onions);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('OUT_OF_STOCK');
      expect(r.error).toBe('Only 500 kg left');
    }
    const r2 = validateOrderQuantity({ quantity: 5.01, unit: 'Quintal' }, onions);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.code).toBe('OUT_OF_STOCK');
  });
  it('decimal with a wrong unit (count unit) is rejected', () => {
    expect(validateOrderQuantity({ quantity: 2.5, unit: 'Dozen' }, dozens).ok).toBe(false);
    expect(validateOrderQuantity({ quantity: 2.5, unit: 'KG' }, dozens).ok).toBe(false); // KG not supported for a Dozen listing
  });
  it('unknown unit is rejected', () => expect(validateOrderQuantity({ quantity: 1, unit: 'Bushel' }, onions).ok).toBe(false));
  it('5 kg of a quintal-priced listing is accepted (decimals allowed) and stored in kg', () => {
    const r = validateOrderQuantity({ quantity: 5, unit: 'KG' }, onions);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.quantityKg).toBe(5);
    const r2 = validateOrderQuantity({ quantity: 0.05, unit: 'Quintal' }, onions);
    expect(r2.ok && r2.quantityKg).toBe(5);
    const r3 = validateOrderQuantity({ quantity: 2.5, unit: 'KG' }, onions);
    expect(r3.ok && r3.quantityKg).toBe(2.5);
  });
  it('exactly the stock is accepted', () => expect(validateOrderQuantity({ quantity: 500, unit: 'KG' }, onions).ok).toBe(true));
  it('count units accept whole numbers within stock and reject above stock with OUT_OF_STOCK', () => {
    expect(validateOrderQuantity({ quantity: 3, unit: 'Dozen' }, dozens).ok).toBe(true);
    const r = validateOrderQuantity({ quantity: 11, unit: 'Dozen' }, dozens);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('OUT_OF_STOCK');
      expect(r.error).toBe('Only 10 Dozen left');
    }
  });
  it('client-supplied missing unit defaults to the listing unit', () => {
    const r = validateOrderQuantity({ quantity: 1, unit: undefined }, onions);
    expect(r.ok && r.unit).toBe('Quintal');
  });
});
