/**
 * Bulk batch aggregation (DB-backed).
 * A Batch pools orders for ONE commodity from ONE farmer to ONE cluster (district).
 * - OPEN: accepting orders. Buyers may cancel.
 * - LOCKED: totalKg >= minKg or cutoffAt passed (or admin locked). One transport cost is split by kg share.
 */
import { prisma } from '../lib/prisma';
import { pricing, PricingConfig } from '../config/pricing';
import type { Db } from '../lib/dbTypes';
import { allocateByWeight, assertSharesSum } from './allocation';
import { haulCostPaise, decide, withFinalTransport, LandedBreakdown } from './landedPrice';

type Tx = Db;

/** Shape of the JSON stored in Order.landedBreakdown (written by orderService, re-read when a batch locks). */
interface StoredLanded {
  breakdown?: LandedBreakdown;
  assumptions?: { paymentPct?: number };
  [k: string]: unknown;
}

function parseStored(json: string | null): StoredLanded | null {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

/**
 * (Re)compute the final transport allocation for a batch from its non-cancelled orders and mark it LOCKED.
 * Safe to call again after a cancellation inside an already-locked batch.
 */
export async function lockBatchTx(tx: Tx, batchId: string, cfg: PricingConfig = pricing, now = new Date()) {
  const batch = await tx.batch.findUnique({ where: { id: batchId } });
  if (!batch) throw new Error('Batch not found');
  const orders = await tx.order.findMany({
    where: { batchId, status: { not: 'CANCELLED' } },
    orderBy: { createdAt: 'asc' },
  });

  if (orders.length === 0) {
    await tx.batch.update({ where: { id: batchId }, data: { status: 'CANCELLED', openSlot: null, totalKg: 0 } });
    return { batchId, status: 'CANCELLED', totalKg: 0, transportTotalPaise: 0, shares: [] as number[] };
  }

  const kgs: number[] = orders.map((o: (typeof orders)[number]) => o.quantityKg as number);
  const totalKg = kgs.reduce((a, b) => a + b, 0);
  const trucks = Math.max(1, Math.ceil(totalKg / cfg.truckCapacityKg));
  const transportTotalPaise = haulCostPaise(totalKg, batch.distanceKm ?? 0, cfg);
  const shares = allocateByWeight(transportTotalPaise, kgs);
  assertSharesSum(shares, transportTotalPaise);

  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    const stored = parseStored(o.landedBreakdown);
    const paymentPct = stored?.assumptions?.paymentPct ?? cfg.paymentPct;
    let data: Record<string, unknown> = { transportSharePaise: shares[i] };
    if (stored?.breakdown) {
      const b: LandedBreakdown = withFinalTransport(stored.breakdown, shares[i], paymentPct);
      const refTotal = o.referencePricePerKgPaise && o.quantityKg != null ? Math.round(o.referencePricePerKgPaise * o.quantityKg) : null;
      const pct = refTotal ? Math.round(((b.totalPaise - refTotal) / refTotal) * 10000) / 100 : null;
      data = {
        ...data,
        landedBreakdown: JSON.stringify({ ...stored, breakdown: b, final: true, batchKg: totalKg, pctVsReference: pct, decision: decide(pct, cfg.thresholdPct) }),
        totalPaise: b.totalPaise,
        totalAmount: b.totalPaise / 100,
        pctVsReference: pct,
        decision: decide(pct, cfg.thresholdPct),
      };
    }
    await tx.order.update({ where: { id: o.id }, data });
  }

  const lockedAt = batch.lockedAt ?? now;
  await tx.batch.update({
    where: { id: batchId },
    data: {
      status: batch.status === 'OPEN' ? 'LOCKED' : batch.status,
      openSlot: null,
      totalKg,
      trucks,
      transportTotalPaise,
      lockedAt,
      dispatchWindowStart: new Date(lockedAt.getTime() + cfg.dispatchWindowStartHours * 3600_000),
      dispatchWindowEnd: new Date(lockedAt.getTime() + cfg.dispatchWindowEndHours * 3600_000),
    },
  });
  return { batchId, status: 'LOCKED', totalKg, transportTotalPaise, shares };
}

/** Lock every OPEN batch whose cutoff has passed. Returns the ids handled. */
export async function lockDueBatches(cfg: PricingConfig = pricing, now = new Date()): Promise<string[]> {
  const due = await prisma.batch.findMany({ where: { status: 'OPEN', cutoffAt: { lte: now } }, select: { id: true } });
  const handled: string[] = [];
  for (const b of due) {
    await prisma.$transaction(async (tx: Tx) => {
      const fresh = await tx.batch.findUnique({ where: { id: b.id } });
      if (fresh && fresh.status === 'OPEN') {
        await lockBatchTx(tx, b.id, cfg, now);
        handled.push(b.id);
      }
    });
  }
  return handled;
}

export async function lockBatchManually(batchId: string) {
  return prisma.$transaction(async (tx: Tx) => {
    const b = await tx.batch.findUnique({ where: { id: batchId } });
    if (!b) return { error: 'NOT_FOUND' as const };
    if (b.status !== 'OPEN') return { error: 'NOT_OPEN' as const, status: b.status };
    return { result: await lockBatchTx(tx, batchId) };
  });
}

/** Called after an order in a batch is cancelled: shrink an OPEN batch, or re-split a LOCKED one. */
export async function afterOrderCancelledTx(tx: Tx, batchId: string, kg: number) {
  const batch = await tx.batch.findUnique({ where: { id: batchId } });
  if (!batch) return;
  if (batch.status === 'OPEN') {
    const remaining = Math.max(0, Math.round((batch.totalKg - kg) * 1000) / 1000);
    await tx.batch.update({
      where: { id: batchId },
      data: remaining === 0 ? { totalKg: 0, status: 'CANCELLED', openSlot: null } : { totalKg: remaining },
    });
  } else if (batch.status === 'LOCKED') {
    await lockBatchTx(tx, batchId);
  }
}

export const BATCH_STATUSES = ['OPEN', 'LOCKED', 'DISPATCHED', 'DELIVERED', 'CANCELLED'] as const;
