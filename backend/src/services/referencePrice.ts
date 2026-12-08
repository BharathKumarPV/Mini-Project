import { prisma } from '../lib/prisma';
import type { Db } from '../lib/dbTypes';

export interface ReferenceResult {
  pricePerKgPaise: number;
  source: string; // 'demo-assumption' | 'reference-price' | 'buyer-entered'
  label: string;
  isDemo: boolean;
  scope: 'district' | 'state' | 'national' | 'buyer';
  observedAt: Date | null;
}

/** Most specific local shop reference price: district, then state, then national. Null if none is stored. */
interface ReferenceRow {
  district?: string | null;
  state?: string | null;
  pricePerKgPaise: number;
  source: string;
  [k: string]: unknown;
}

export async function findReferencePrice(
  commodityId: string,
  state?: string | null,
  district?: string | null,
  db: Db = prisma
): Promise<ReferenceResult | null> {
  const rows = await db.referencePrice.findMany({
    where: { commodityId },
    orderBy: { observedAt: 'desc' },
  });
  const ci = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  const pick =
    rows.find((r: ReferenceRow) => ci(r.district, district) && ci(r.state, state)) ??
    rows.find((r: ReferenceRow) => !r.district && ci(r.state, state)) ??
    rows.find((r: ReferenceRow) => !r.district && !r.state);
  if (!pick) return null;
  return {
    pricePerKgPaise: pick.pricePerKgPaise,
    source: pick.source,
    label: 'Local retail market rate',
    isDemo: pick.isDemo,
    scope: pick.district ? 'district' : pick.state ? 'state' : 'national',
    observedAt: pick.observedAt,
  };
}

/** Buyer-entered override (rupees per kg) -> reference result. */
export function buyerReference(rupeesPerKg: number): ReferenceResult {
  return { pricePerKgPaise: Math.round(rupeesPerKg * 100), source: 'buyer-entered', label: 'Your local shop price', isDemo: false, scope: 'buyer', observedAt: null };
}
