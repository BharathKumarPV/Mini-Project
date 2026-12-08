/**
 * Cluster sourcing: rank farmer listings for a commodity by TOTAL LANDED COST (not sticker price).
 * v1 places one farmer per order; `split` is an informational nearest-cheapest combination
 * when no single farmer has enough stock.
 */
import { prisma } from '../lib/prisma';
import { pricing, PricingConfig } from '../config/pricing';
import { clusterKey, haversineKm, resolveLocation, ResolvedLocation } from '../lib/geo';
import { kgPerUnit, isWeightUnit } from '../lib/units';
import { toPaise } from '../lib/money';
import { buildQuote, Fulfilment } from './quote';
import { LastMileMode, LandedResult } from './landedPrice';
import { findReferencePrice, buyerReference, ReferenceResult } from './referencePrice';
import { ratingsFor } from './ratings';

export interface OfferProduct {
  id: string;
  title: string;
  unit: string;
  price: number;
  pricePaise: number | null;
  quantityKg: number | null;
  isDemo: boolean;
  farmer: { id: string; name: string; farmerProfile: { district: string; state: string; latitude?: number | null; longitude?: number | null } | null };
}

export interface OfferParams {
  qtyKg: number;
  buyerLoc: ResolvedLocation;
  buyerClusterKey: string | null;
  radiusKm: number;
  fulfilment: Fulfilment;
  lastMile: LastMileMode;
  reference: ReferenceResult | null;
  openBatchByFarmer: Record<string, { id: string; totalKg: number; minKg: number; cutoffAt: Date; distanceKm: number | null }>;
  ratings?: Record<string, { avg: number | null; count: number }>;
  config?: PricingConfig;
}

export interface Offer {
  rank: number;
  stickerRank: number;
  productId: string;
  title: string;
  isDemo: boolean;
  farmer: { id: string; name: string; district: string | null; state: string | null; rating: { avg: number | null; count: number } };
  distanceKm: number;
  listingUnit: string;
  listingPricePerKgPaise: number;
  stockKg: number;
  canFulfilFully: boolean;
  offeredKg: number;
  openBatch: { id: string; totalKg: number; minKg: number; cutoffAt: Date } | null;
  landed: LandedResult;
  currentPool: LandedResult | null;
}

export interface SplitPlan {
  feasible: boolean;
  note: string;
  parts: Array<{ productId: string; farmerId: string; farmerName: string; kg: number; totalPaise: number; perKgAllInPaise: number }>;
  totalPaise: number;
  coveredKg: number;
}

export function computeOffersFromData(products: OfferProduct[], p: OfferParams) {
  const cfg = p.config ?? pricing;
  let excludedNoLocation = 0;
  let excludedOutOfRadius = 0;
  const raw: Omit<Offer, 'rank' | 'stickerRank'>[] = [];

  for (const prod of products) {
    const factor = kgPerUnit(prod.unit);
    if (factor === null || !(prod.quantityKg && prod.quantityKg > 0)) continue;
    const farmerLoc = resolveLocation(prod.farmer.farmerProfile);
    if (!farmerLoc) { excludedNoLocation++; continue; }
    const distanceKm = haversineKm(farmerLoc, p.buyerLoc);
    if (distanceKm > p.radiusKm) { excludedOutOfRadius++; continue; }

    const offeredKg = Math.min(p.qtyKg, prod.quantityKg);
    const batch = p.fulfilment === 'BATCH' ? p.openBatchByFarmer[prod.farmer.id] ?? null : null;
    const pricePaise = prod.pricePaise ?? toPaise(prod.price);
    const q = buildQuote({
      pricePaisePerListingUnit: pricePaise,
      listingUnit: prod.unit,
      orderKg: offeredKg,
      farmerLoc,
      buyerLoc: p.buyerLoc,
      fulfilment: p.fulfilment,
      lastMile: p.lastMile,
      currentBatchKg: batch?.totalKg ?? 0,
      existingBatchDistanceKm: batch?.distanceKm ?? null,
      referencePricePerKgPaise: p.reference?.pricePerKgPaise ?? null,
      config: cfg,
    });
    if (!q.ok) continue;
    raw.push({
      productId: prod.id,
      title: prod.title,
      isDemo: prod.isDemo,
      farmer: {
        id: prod.farmer.id,
        name: prod.farmer.name.replace(/\s*\[DEMO\]/gi, '').trim(),
        district: prod.farmer.farmerProfile?.district ?? null,
        state: prod.farmer.farmerProfile?.state ?? null,
        rating: p.ratings?.[prod.farmer.id] ?? { avg: null, count: 0 },
      },
      distanceKm: Math.round(q.distanceKm * 10) / 10,
      listingUnit: prod.unit,
      listingPricePerKgPaise: Math.round(pricePaise / factor),
      stockKg: prod.quantityKg,
      canFulfilFully: prod.quantityKg + 1e-9 >= p.qtyKg,
      offeredKg,
      openBatch: batch ? { id: batch.id, totalKg: batch.totalKg, minKg: batch.minKg, cutoffAt: batch.cutoffAt } : null,
      landed: q.landed,
      currentPool: q.currentPool,
    });
  }

  // Sort by landed all-in price per kg (ties: nearer first). Sticker rank is shown alongside for contrast.
  const bySticker = [...raw].sort((a, b) => a.listingPricePerKgPaise - b.listingPricePerKgPaise || a.distanceKm - b.distanceKm);
  const stickerRankOf = new Map(bySticker.map((o, i) => [o.productId, i + 1]));
  const sorted = [...raw].sort((a, b) => a.landed.perKgAllInPaise - b.landed.perKgAllInPaise || a.distanceKm - b.distanceKm);
  const ranked: Offer[] = sorted.map((o, i) => ({ ...o, rank: i + 1, stickerRank: stickerRankOf.get(o.productId) as number }));

  const full = ranked.filter((o) => o.canFulfilFully);
  const partial = ranked.filter((o) => !o.canFulfilFully);

  // Informational split when nobody can cover the whole quantity.
  let split: SplitPlan | null = null as SplitPlan | null;
  if (full.length === 0 && partial.length > 0) {
    let remaining = p.qtyKg;
    const parts: SplitPlan['parts'] = [];
    for (const o of partial) {
      if (remaining <= 1e-9) break;
      const kg = Math.min(remaining, o.stockKg);
      const prod = products.find((x) => x.id === o.productId)!;
      const farmerLoc = resolveLocation(prod.farmer.farmerProfile)!;
      const batch = p.fulfilment === 'BATCH' ? p.openBatchByFarmer[o.farmer.id] ?? null : null;
      const q = buildQuote({
        pricePaisePerListingUnit: prod.pricePaise ?? toPaise(prod.price),
        listingUnit: prod.unit, orderKg: kg, farmerLoc, buyerLoc: p.buyerLoc,
        fulfilment: p.fulfilment, lastMile: p.lastMile, currentBatchKg: batch?.totalKg ?? 0,
        existingBatchDistanceKm: batch?.distanceKm ?? null,
        referencePricePerKgPaise: p.reference?.pricePerKgPaise ?? null, config: cfg,
      });
      if (!q.ok) continue;
      parts.push({ productId: o.productId, farmerId: o.farmer.id, farmerName: o.farmer.name.replace(/\s*\[DEMO\]/gi, '').trim(), kg, totalPaise: q.landed.breakdown.totalPaise, perKgAllInPaise: q.landed.perKgAllInPaise });
      remaining -= kg;
    }
    const covered = parts.reduce((a, b) => a + b.kg, 0);
    split = {
      feasible: remaining <= 1e-9,
      note: 'Informational. v1 places one order per farmer, so place each part as a separate order.',
      parts,
      totalPaise: parts.reduce((a, b) => a + b.totalPaise, 0),
      coveredKg: Math.round(covered * 1000) / 1000,
    };
  }

  return {
    offers: full,
    partialOffers: partial,
    nearestCheapest: full[0] ?? null,
    split,
    excluded: { noLocation: excludedNoLocation, outsideRadius: excludedOutOfRadius },
  };
}

export async function computeOffers(args: {
  commodityId: string;
  qtyKg: number;
  buyerLoc: ResolvedLocation;
  buyerState?: string | null;
  buyerDistrict?: string | null;
  radiusKm?: number;
  fulfilment?: Fulfilment;
  lastMile?: LastMileMode;
  referencePricePerKg?: number;
}) {
  const fulfilment = args.fulfilment ?? 'BATCH';
  const lastMile = args.lastMile ?? 'DOORSTEP';
  const products = (await prisma.product.findMany({
    where: { commodityId: args.commodityId, isActive: true, quantityKg: { gt: 0 } },
    include: {
      farmer: { select: { id: true, name: true, farmerProfile: { select: { district: true, state: true, latitude: true, longitude: true } } } },
    },
  })) as OfferProduct[];
  const weightProducts = products.filter((x) => isWeightUnit(x.unit));
  const farmerIds = [...new Set(weightProducts.map((x) => x.farmer.id))];

  const key = args.buyerState && args.buyerDistrict ? clusterKey(args.buyerState, args.buyerDistrict) : null;
  const openBatches =
    fulfilment === 'BATCH' && key && farmerIds.length
      ? await prisma.batch.findMany({ where: { commodityId: args.commodityId, farmerId: { in: farmerIds }, clusterKey: key, status: 'OPEN' } })
      : [];
  const openBatchByFarmer: OfferParams['openBatchByFarmer'] = {};
  for (const b of openBatches) openBatchByFarmer[b.farmerId] = b;

  const reference = args.referencePricePerKg
    ? buyerReference(args.referencePricePerKg)
    : await findReferencePrice(args.commodityId, args.buyerState, args.buyerDistrict);
  const ratings = await ratingsFor(farmerIds);

  const result = computeOffersFromData(weightProducts, {
    qtyKg: args.qtyKg,
    buyerLoc: args.buyerLoc,
    buyerClusterKey: key,
    radiusKm: args.radiusKm ?? pricing.defaultRadiusKm,
    fulfilment,
    lastMile,
    reference,
    openBatchByFarmer,
    ratings,
  });
  return { ...result, fulfilment, lastMile, reference, assumptions: result.offers[0]?.landed.assumptions ?? null };
}
