/** Mandi (AGMARKNET) reference selection and per-kg comparison for the product page. */
import { prisma } from '../lib/prisma';
import { comparePerKg } from '../lib/units';

export interface Place { state?: string | null; district?: string | null }

/**
 * Pick the most local latest mandi price for a commodity:
 * buyer district -> farmer district -> buyer state -> farmer state -> anywhere (flagged as not local).
 */
export async function findLocalMandiPrice(commodityId: string, buyer?: Place, farmer?: Place) {
  const include = { market: { select: { id: true, name: true, state: true, district: true } } };
  const tries: Array<{ matchedBy: 'district' | 'state' | 'any'; where: Record<string, unknown> }> = [];
  for (const p of [buyer, farmer]) {
    if (p?.district) tries.push({ matchedBy: 'district', where: { market: { district: { contains: p.district } } } });
  }
  for (const p of [buyer, farmer]) {
    if (p?.state) tries.push({ matchedBy: 'state', where: { market: { state: { contains: p.state } } } });
  }
  tries.push({ matchedBy: 'any', where: {} });
  for (const t of tries) {
    const price = await prisma.marketPrice.findFirst({
      where: { commodityId, ...t.where },
      orderBy: { priceDate: 'desc' },
      include,
    });
    if (price) return { price, matchedBy: t.matchedBy };
  }
  return null;
}

export interface MandiPriceRow {
  modalPrice: number;
  unit: string;
  priceDate: Date | string;
  source: string;
  market?: { name?: string | null; state?: string | null; district?: string | null } | null;
}

export function buildPriceComparison(
  listing: { price: number; unit: string },
  found: { price: MandiPriceRow; matchedBy: 'district' | 'state' | 'any' } | null
) {
  if (!found) return { available: false as const };
  const m = found.price;
  const cmp = comparePerKg(listing.price, listing.unit, m.modalPrice, m.unit);
  return {
    available: true as const,
    comparable: cmp.comparable,
    reason: cmp.reason,
    listingPricePerKg: cmp.listingPricePerKg ?? null,
    referencePricePerKg: cmp.referencePricePerKg ?? null,
    diffPct: cmp.diffPct === undefined ? null : Math.round(cmp.diffPct * 10) / 10,
    mandi: {
      marketName: m.market?.name ?? null,
      state: m.market?.state ?? null,
      district: m.market?.district ?? null,
      priceDate: m.priceDate,
      modalPrice: m.modalPrice,
      unit: m.unit,
      source: m.source,
      isDemo: m.source === 'demo-seed',
    },
    matchedBy: found.matchedBy,
    isLocal: found.matchedBy !== 'any',
  };
}
