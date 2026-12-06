/**
 * Idempotent backfill for databases created before the paise/kg columns existed:
 * - Product.pricePaise from Product.price
 * - Product.quantityKg from Product.quantity x kg-per-unit (weight units only)
 * Safe to run on every start.
 */
import { prisma } from '../lib/prisma';
import { kgPerUnit } from '../lib/units';
import { toPaise } from '../lib/money';

export async function backfillProducts(): Promise<number> {
  const rows = await prisma.product.findMany({
    where: { OR: [{ pricePaise: null }, { quantityKg: null }] },
    select: { id: true, price: true, quantity: true, unit: true, pricePaise: true, quantityKg: true },
  });
  let n = 0;
  for (const p of rows) {
    const f = kgPerUnit(p.unit);
    const data: Record<string, number> = {};
    if (p.pricePaise == null) data.pricePaise = toPaise(p.price);
    if (p.quantityKg == null && f !== null) data.quantityKg = Math.round(p.quantity * f * 1000) / 1000;
    if (Object.keys(data).length) {
      await prisma.product.update({ where: { id: p.id }, data });
      n++;
    }
  }
  return n;
}
