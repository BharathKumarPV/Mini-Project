/**
 * Order creation and status changes. All stock/batch mutations happen inside one prisma.$transaction
 * so two buyers cannot oversell and a batch can never disagree with its orders.
 */
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { HttpError } from '../lib/httpError';
import { pricing } from '../config/pricing';
import { clusterKey, resolveLocation } from '../lib/geo';
import { isWeightUnit, kgPerUnit } from '../lib/units';
import { toPaise } from '../lib/money';
import { validateOrderQuantity, round3 } from './quantity';
import { buildQuote, Fulfilment, QuoteResult } from './quote';
import { findReferencePrice, buyerReference, ReferenceResult } from './referencePrice';
import { afterOrderCancelledTx, lockBatchTx } from './batching';
import { checkTransition } from './orderStateMachine';
import { LastMileMode } from './landedPrice';
import { refundOrderPaymentsTx } from './paymentService';
import {
  enqueueSqliteWrite,
  getSqliteQueueTimeoutMs,
  isSqliteUrl,
  isTxBusyOrTimeoutError,
  waitWithTimeout,
} from '../lib/sqliteQueue';
import type { Db } from '../lib/dbTypes';

type Tx = Db;

/** The parts of a Product row that quoting needs. */
interface QuoteProduct {
  farmerId: string;
  commodityId: string;
  unit: string;
  price: number;
  pricePaise?: number | null;
  [k: string]: unknown;
}
interface QuoteBuyerProfile { state: string; district: string; latitude?: number | null; longitude?: number | null; [k: string]: unknown }
interface QuoteBatch { id: string; totalKg: number; distanceKm?: number | null; [k: string]: unknown }

export const CreateOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().finite(),
        unit: z.string().optional(), // validated against the listing; never used for price
      })
    )
    .length(1, 'v1 supports exactly one product per order (landed price and batching are per product)'),
  notes: z.string().max(500).optional(),
  fulfilment: z.enum(['SINGLE', 'BATCH']).default('SINGLE'),
  lastMile: z.enum(['DOORSTEP', 'COMMUNITY_DROP']).default('DOORSTEP'),
  acknowledgeAboveReference: z.boolean().default(false),
  /** Buyer-entered local shop price, rupees per kg. */
  referencePricePerKg: z.number().positive().max(100000).optional(),
  /** Optional caller key (from Idempotency-Key header or body) making 503 BUSY_RETRY retries safe against late commits. */
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});
export type CreateOrderInput = z.infer<typeof CreateOrderSchema>;

export const QuoteSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().finite(),
  unit: z.string().optional(),
  fulfilment: z.enum(['SINGLE', 'BATCH']).default('BATCH'),
  lastMile: z.enum(['DOORSTEP', 'COMMUNITY_DROP']).default('DOORSTEP'),
  referencePricePerKg: z.number().positive().max(100000).optional(),
});

interface QuoteContext {
  quote: QuoteResult;
  reference: ReferenceResult | null;
  buyerProfile: QuoteBuyerProfile | null;
  openBatch: QuoteBatch | null;
  clusterKey: string | null;
}

export async function loadQuoteContext(
  db: Tx,
  a: { product: QuoteProduct; buyerId: string; orderKg: number; fulfilment: Fulfilment; lastMile: LastMileMode; referencePricePerKg?: number }
): Promise<QuoteContext> {
  const [farmerProfile, buyerProfile] = await Promise.all([
    db.farmerProfile.findUnique({ where: { userId: a.product.farmerId } }),
    db.buyerProfile.findUnique({ where: { userId: a.buyerId } }),
  ]);
  const key = buyerProfile ? clusterKey(buyerProfile.state, buyerProfile.district) : null;
  const openBatch =
    a.fulfilment === 'BATCH' && key
      ? await db.batch.findFirst({
          where: { commodityId: a.product.commodityId, farmerId: a.product.farmerId, clusterKey: key, status: 'OPEN' },
        })
      : null;
  const reference = a.referencePricePerKg
    ? buyerReference(a.referencePricePerKg)
    : await findReferencePrice(a.product.commodityId, buyerProfile?.state, buyerProfile?.district, db);

  let quote: QuoteResult;
  if (a.fulfilment === 'BATCH' && !key) {
    quote = { ok: false, code: 'LOCATION_UNKNOWN', error: 'Set your delivery state and district to calculate delivery pricing.' };
  } else {
    quote = buildQuote({
      pricePaisePerListingUnit: a.product.pricePaise ?? toPaise(a.product.price),
      listingUnit: a.product.unit,
      orderKg: a.orderKg,
      farmerLoc: resolveLocation(farmerProfile),
      buyerLoc: resolveLocation(buyerProfile),
      fulfilment: a.fulfilment,
      lastMile: a.lastMile,
      currentBatchKg: openBatch?.totalKg ?? 0,
      existingBatchDistanceKm: openBatch?.distanceKm ?? null,
      referencePricePerKgPaise: reference?.pricePerKgPaise ?? null,
    });
  }
  return { quote, reference, buyerProfile, openBatch, clusterKey: key };
}

function syncDisplayQuantity(product: { unit: string }, quantityKg: number): number {
  const f = kgPerUnit(product.unit) as number;
  return round3(quantityKg / f);
}

const ORDER_IDEMPOTENCY_TTL_MS = 15 * 60_000;
const ORDER_IDEMPOTENCY_MAX_ENTRIES = 1000;

const ORDER_INCLUDE = {
  items: { include: { product: { select: { id: true, title: true, isDemo: true, commodity: { select: { name: true } } } } } },
  batch: true,
  buyer: { select: { id: true, name: true } },
  farmer: { select: { id: true, name: true } },
} as const;

type CreatedOrderResult = NonNullable<Awaited<ReturnType<typeof prisma.order.findUnique<{ where: { id: string }; include: typeof ORDER_INCLUDE }>>>>;

type IdempotencyEntry =
  | { status: 'pending'; sig: string; taskPromise: Promise<CreatedOrderResult | null>; createdAt: number }
  | { status: 'done'; sig: string; orderId: string; createdAt: number };

const orderIdempotencyStore = new Map<string, IdempotencyEntry>();

function pruneIdempotencyStore(now: number): void {
  for (const [k, entry] of orderIdempotencyStore) {
    if (entry.status === 'done' && now - entry.createdAt > ORDER_IDEMPOTENCY_TTL_MS) {
      orderIdempotencyStore.delete(k);
    }
  }
  while (orderIdempotencyStore.size >= ORDER_IDEMPOTENCY_MAX_ENTRIES) {
    const oldest = orderIdempotencyStore.keys().next();
    if (oldest.done) break;
    orderIdempotencyStore.delete(oldest.value);
  }
}

function orderSignature(input: CreateOrderInput): string {
  const item = input.items[0];
  return JSON.stringify([
    item.productId,
    item.quantity,
    item.unit ?? null,
    input.fulfilment,
    input.lastMile,
    input.acknowledgeAboveReference,
    input.referencePricePerKg ?? null,
  ]);
}

async function createOrderOnce(buyerId: string, input: CreateOrderInput, signal?: { aborted: boolean }) {
  if (signal?.aborted) {
    throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent orders. Please retry.');
  }
  const item = input.items[0];
  // Read-only lookups and pricing checks happen BEFORE the write transaction so locks stay short.
  const product = await prisma.product.findFirst({ where: { id: item.productId, isActive: true } });
  if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found or inactive');
  if (product.farmerId === buyerId) throw new HttpError(400, 'OWN_PRODUCT', 'You cannot order your own listing');

  const qc = validateOrderQuantity(
    { quantity: item.quantity, unit: item.unit },
    { unit: product.unit, quantityKg: product.quantityKg ?? (isWeightUnit(product.unit) ? (kgPerUnit(product.unit) as number) * product.quantity : null), quantity: product.quantity }
  );
  if (!qc.ok) throw new HttpError(qc.code === 'OUT_OF_STOCK' ? 409 : 400, qc.code, qc.error);

  // Price ALWAYS comes from the product row, never from the client.
  const pricePaise: number = product.pricePaise ?? toPaise(product.price);
  const weight = isWeightUnit(product.unit);

  let kg = 0;
  let ctx: QuoteContext | null = null;
  let orderData: Prisma.OrderUncheckedCreateInput;

  if (weight) {
    kg = qc.quantityKg as number;
    ctx = await loadQuoteContext(prisma, {
      product, buyerId, orderKg: kg, fulfilment: input.fulfilment, lastMile: input.lastMile, referencePricePerKg: input.referencePricePerKg,
    });
    if (!ctx.quote.ok) throw new HttpError(422, ctx.quote.code, ctx.quote.error);
    const { landed } = ctx.quote;

    if (landed.decision === 'DO_NOT_AUTO_CONFIRM' && !input.acknowledgeAboveReference) {
      throw new HttpError(409, 'REQUIRES_ACKNOWLEDGEMENT',
        `Delivered total is ${landed.pctVsReference}% above the local retail rate. Review lower-cost options or confirm to place your order.`,
        { landed });
    }

    const stored = { ...landed, referenceScope: ctx.reference?.scope ?? null, referenceIsDemo: ctx.reference?.isDemo ?? null, distanceSource: ctx.quote.distanceSource, final: false };
    orderData = {
      buyerId,
      farmerId: product.farmerId,
      status: 'PENDING',
      notes: input.notes,
      totalAmount: landed.breakdown.totalPaise / 100,
      totalPaise: landed.breakdown.totalPaise,
      farmTotalPaise: landed.breakdown.farmPaise,
      quantityKg: kg,
      fulfilment: input.fulfilment,
      lastMile: input.lastMile,
      decision: landed.decision,
      acknowledgedAboveReference: landed.decision === 'DO_NOT_AUTO_CONFIRM' && input.acknowledgeAboveReference,
      landedBreakdown: JSON.stringify(stored),
      referencePricePerKgPaise: ctx.reference?.pricePerKgPaise ?? null,
      referenceSource: ctx.reference?.source ?? null,
      pctVsReference: landed.pctVsReference,
      transportSharePaise: input.fulfilment === 'BATCH' ? landed.breakdown.transportPaise : null,
      batchId: null,
      isDemo: false,
      items: {
        create: [{
          productId: product.id,
          quantity: qc.quantity,
          unit: qc.unit,
          price: product.price,
          quantityKg: qc.quantityKg,
          pricePaise,
          lineTotalPaise: landed.breakdown.farmPaise,
        }],
      },
    };
  } else {
    // Count units: plain price x quantity, no landed price (not comparable)
    const line = Math.round(pricePaise * qc.quantity);
    orderData = {
      buyerId,
      farmerId: product.farmerId,
      status: 'PENDING',
      notes: input.notes,
      totalAmount: line / 100,
      totalPaise: line,
      farmTotalPaise: line,
      quantityKg: null,
      fulfilment: 'SINGLE',
      lastMile: null,
      decision: null,
      acknowledgedAboveReference: false,
      landedBreakdown: null,
      referencePricePerKgPaise: null,
      referenceSource: null,
      pctVsReference: null,
      transportSharePaise: null,
      batchId: null,
      isDemo: false,
      items: {
        create: [{
          productId: product.id,
          quantity: qc.quantity,
          unit: qc.unit,
          price: product.price,
          quantityKg: qc.quantityKg,
          pricePaise,
          lineTotalPaise: line,
        }],
      },
    };
  }

  if (signal?.aborted) {
    throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent orders. Please retry.');
  }

  return prisma.$transaction(async (tx: Tx) => {
    let batchToLock: string | null = null;

    if (weight) {
      // Atomic stock decrement: matches only if enough stock remains (1e-6 kg float tolerance).
      const upd = await tx.product.updateMany({
        where: { id: product.id, isActive: true, quantityKg: { gte: kg - 1e-6 } },
        data: { quantityKg: { decrement: kg } },
      });
      if (upd.count !== 1) throw new HttpError(409, 'OUT_OF_STOCK', 'Not enough stock left. Someone else may have just ordered it.');
      const after = await tx.product.findUnique({ where: { id: product.id } });
      const afterKg = Math.max(0, round3(after?.quantityKg ?? 0));
      await tx.product.update({
        where: { id: product.id },
        data: { quantityKg: afterKg, quantity: Math.max(0, syncDisplayQuantity(product, afterKg)) },
      });

      // Re-read the open batch inside the transaction; the openSlot unique index remains the final guard.
      if (input.fulfilment === 'BATCH' && ctx && ctx.quote.ok) {
        const key = ctx.clusterKey as string;
        let batch = await tx.batch.findFirst({
          where: { commodityId: product.commodityId, farmerId: product.farmerId, clusterKey: key, status: 'OPEN' },
        });
        if (!batch) {
          batch = await tx.batch.create({
            data: {
              commodityId: product.commodityId,
              farmerId: product.farmerId,
              clusterKey: key,
              clusterLabel: ctx.buyerProfile ? `${ctx.buyerProfile.district}, ${ctx.buyerProfile.state}` : key,
              minKg: pricing.batchMinKg,
              totalKg: 0,
              cutoffAt: new Date(Date.now() + pricing.batchCutoffHours * 3600_000),
              distanceKm: ctx.quote.landed.distanceKm,
              isDemo: !!product.isDemo,
            },
          });
        }
        const newTotal = round3(batch.totalKg + kg);
        await tx.batch.update({ where: { id: batch.id }, data: { totalKg: newTotal } });
        orderData.batchId = batch.id;
        if (newTotal >= batch.minKg) batchToLock = batch.id;
      }
    } else {
      const upd = await tx.product.updateMany({
        where: { id: product.id, isActive: true, quantity: { gte: qc.quantity } },
        data: { quantity: { decrement: qc.quantity } },
      });
      if (upd.count !== 1) throw new HttpError(409, 'OUT_OF_STOCK', 'Not enough stock left.');
    }

    const order = await tx.order.create({
      data: orderData,
      include: { items: true, buyer: { select: { id: true, name: true } }, farmer: { select: { id: true, name: true } } },
    });

    if (batchToLock) await lockBatchTx(tx, batchToLock);

    await tx.notification.create({
      data: {
        userId: product.farmerId,
        type: 'ORDER_UPDATE',
        title: 'New Order Received',
        message: `New order from ${order.buyer.name}: ${qc.quantity} ${qc.unit} of ${product.title}.`,
        data: JSON.stringify({ orderId: order.id }),
      },
    });

    if (signal?.aborted) {
      throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent orders. Please retry.');
    }

    return tx.order.findUnique({
      where: { id: order.id },
      include: ORDER_INCLUDE,
    });
  }, { timeout: 15000, maxWait: 10000 });
}

async function createOrderWithRetries(buyerId: string, input: CreateOrderInput, signal?: { aborted: boolean }) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await createOrderOnce(buyerId, input, signal);
    } catch (e: unknown) {
      if ((e as { code?: string })?.code === 'P2002') {
        // Retry the whole createOrder once outside the aborted transaction if another buyer won the batch-create race.
        if (attempt === 0) continue;
        throw new HttpError(409, 'CONFLICT_RETRY', 'Another order was being placed at the same time. Please retry.');
      }
      if (isTxBusyOrTimeoutError(e)) {
        throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent orders. Please retry.');
      }
      throw e;
    }
  }
  throw new HttpError(409, 'CONFLICT_RETRY', 'Another order was being placed at the same time. Please retry.');
}

export async function createOrder(buyerId: string, input: CreateOrderInput) {
  const idemKey = input.idempotencyKey?.trim();
  if (!idemKey) {
    return enqueueSqliteWrite((signal) => createOrderWithRetries(buyerId, input, signal)).waitPromise;
  }

  const now = Date.now();
  pruneIdempotencyStore(now);
  const cacheKey = `${buyerId}:${idemKey}`;
  const sig = orderSignature(input);
  const existing = orderIdempotencyStore.get(cacheKey);
  const timeoutMs = getSqliteQueueTimeoutMs();

  if (existing) {
    if (existing.sig !== sig) {
      throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used for a different order request.');
    }
    if (existing.status === 'pending') {
      return isSqliteUrl() ? waitWithTimeout(existing.taskPromise, timeoutMs) : existing.taskPromise;
    }
    const persisted = await prisma.order.findUnique({ where: { id: existing.orderId }, include: ORDER_INCLUDE });
    if (persisted) return persisted;
    orderIdempotencyStore.delete(cacheKey);
  }

  // Note: when idempotencyKey is supplied, do not abort a late commit after client wait timeout because the
  // key tracks both in-flight coalescing and completed order reuse so retries return cleanly without double-ordering.
  const { taskPromise, waitPromise } = enqueueSqliteWrite(
    () => createOrderWithRetries(buyerId, input),
    timeoutMs
  );
  orderIdempotencyStore.set(cacheKey, { status: 'pending', sig, taskPromise, createdAt: now });
  taskPromise.then(
    (order) => {
      if (order?.id) {
        orderIdempotencyStore.set(cacheKey, { status: 'done', sig, orderId: order.id, createdAt: Date.now() });
      } else if (orderIdempotencyStore.get(cacheKey)?.status === 'pending') {
        orderIdempotencyStore.delete(cacheKey);
      }
    },
    () => {
      const cur = orderIdempotencyStore.get(cacheKey);
      if (cur?.status === 'pending' && cur.taskPromise === taskPromise) {
        orderIdempotencyStore.delete(cacheKey);
      }
    }
  );
  return waitPromise;
}

export interface Actor { id: string; role: string }

export async function changeOrderStatus(orderId: string, actor: Actor, status: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true, batch: true } });
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'Order not found');

  const owns =
    actor.role === 'ADMIN' ||
    (actor.role === 'FARMER' && order.farmerId === actor.id) ||
    (actor.role === 'BUYER' && order.buyerId === actor.id);
  if (!owns) throw new HttpError(403, 'FORBIDDEN', 'Not authorized for this order');

  const t = checkTransition(actor.role, order.status, status);
  if (!t.ok) throw new HttpError(t.httpStatus, t.httpStatus === 409 ? 'ILLEGAL_TRANSITION' : 'FORBIDDEN', t.error);

  // Batch rules: no processing before the batch is locked; buyers cannot cancel out of a locked batch.
  if (order.batch) {
    const b = order.batch.status;
    if (['PROCESSING', 'READY'].includes(status) && b === 'OPEN') {
      throw new HttpError(409, 'BATCH_OPEN', 'The shipment batch is still open. It locks at the minimum quantity or at the cutoff.');
    }
    if (status === 'CANCELLED' && actor.role === 'BUYER' && b !== 'OPEN') {
      throw new HttpError(409, 'BATCH_LOCKED', 'This order is in a locked shipment batch. Contact the farmer or admin to cancel.');
    }
  }

  try {
    return await enqueueSqliteWrite(async (signal) => {
      if (signal.aborted) {
        throw new HttpError(503, 'BUSY_RETRY', 'Server is busy updating orders. Please retry.');
      }
      return prisma.$transaction(async (tx: Tx) => {
        // Optimistic guard: only transition if status is still what we validated against.
        const g = await tx.order.updateMany({ where: { id: orderId, status: order.status }, data: { status } });
        if (g.count !== 1) throw new HttpError(409, 'ILLEGAL_TRANSITION', 'Order was changed by someone else. Reload and retry.');

        if (status === 'CANCELLED') {
          for (const it of order.items) {
            const product = await tx.product.findUnique({ where: { id: it.productId } });
            if (!product) continue;
            if (it.quantityKg != null && isWeightUnit(product.unit)) {
              const upd = await tx.product.update({ where: { id: product.id }, data: { quantityKg: { increment: it.quantityKg } } });
              await tx.product.update({ where: { id: product.id }, data: { quantity: syncDisplayQuantity(product, upd.quantityKg ?? 0) } });
            } else {
              await tx.product.update({ where: { id: product.id }, data: { quantity: { increment: it.quantity } } });
            }
          }
          if (order.batchId && order.quantityKg) await afterOrderCancelledTx(tx, order.batchId, order.quantityKg);
          await refundOrderPaymentsTx(tx, orderId, 'Order cancelled');
        }

        const other = actor.id === order.farmerId ? order.buyerId : order.farmerId;
        await tx.notification.create({
          data: {
            userId: other,
            type: 'ORDER_UPDATE',
            title: 'Order Status Updated',
            message: `Order #${order.id.slice(-8)} is now ${status}.`,
            data: JSON.stringify({ orderId: order.id }),
          },
        });

        return tx.order.findUnique({ where: { id: orderId }, include: { items: true, batch: true } });
      }, { timeout: 15000, maxWait: 10000 });
    }).waitPromise;
  } catch (e) {
    if (isTxBusyOrTimeoutError(e)) {
      throw new HttpError(503, 'BUSY_RETRY', 'Server is busy updating orders. Please retry.');
    }
    throw e;
  }
}
