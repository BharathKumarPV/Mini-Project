import { Router, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate, AuthRequest } from '../middleware/auth';
import { HttpError } from '../lib/httpError';
import { isWeightUnit } from '../lib/units';
import { validateOrderQuantity } from '../services/quantity';
import { changeOrderStatus, createOrder, CreateOrderSchema, QuoteSchema, loadQuoteContext } from '../services/orderService';
import { computeOffers } from '../services/offers';
import { lockDueBatches } from '../services/batching';
import { isOrderStatus } from '../services/orderStateMachine';
import { resolveLocation } from '../lib/geo';
import { summarise } from '../services/quote';
import { deriveOrderPaymentStatus, PaymentSummary, sanitizePayment } from '../services/paymentService';

const router = Router();

/** Contact details are revealed only once the farmer has accepted the order. */
const CONTACT_VISIBLE = ['ACCEPTED', 'PROCESSING', 'READY', 'COMPLETED'];

const batchSelect = {
  id: true, status: true, cutoffAt: true, totalKg: true, minKg: true, clusterLabel: true,
  dispatchWindowStart: true, dispatchWindowEnd: true, transportTotalPaise: true, trucks: true,
};

function handle(res: Response, e: unknown): void {
  if (e instanceof HttpError) {
    res.status(e.status).json({ error: e.message, code: e.code, ...(e.extra ?? {}) });
    return;
  }
  const err = e as { name?: string; code?: unknown; message?: string; stack?: string } | null;
  console.error('[orders]', {
    name: err?.name,
    code: err?.code,
    message: err?.message,
    stack: err?.stack,
  });
  res.status(500).json({ error: 'Internal server error' });
}

function parseBreakdown(o: { landedBreakdown?: string | null } | null | undefined): Record<string, unknown> | null {
  if (!o?.landedBreakdown) return null;
  try { return JSON.parse(o.landedBreakdown); } catch { return null; }
}

async function fetchPaymentsMap(orderIds: string[]): Promise<Map<string, PaymentSummary[]>> {
  const map = new Map<string, PaymentSummary[]>();
  if (orderIds.length === 0) return map;
  const delegate = (prisma as unknown as { payment?: typeof prisma.payment }).payment;
  if (!delegate) return map;
  try {
    const rows = await delegate.findMany({
      where: { orderId: { in: orderIds } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        orderId: true,
        provider: true,
        gatewayOrderId: true,
        gatewayPaymentId: true,
        amountPaise: true,
        currency: true,
        method: true,
        status: true,
        failureReason: true,
        refundId: true,
        refundedPaise: true,
        refundedAt: true,
        paidAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    for (const r of rows) {
      const list = map.get(r.orderId) ?? [];
      list.push(sanitizePayment(r));
      map.set(r.orderId, list);
    }
  } catch {
    // Gracefully fall back if querying an un-migrated SQLite copy without Payment table.
  }
  return map;
}

// GET /api/orders - list orders for current user (no contact details, no email)
router.get('/', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await lockDueBatches().catch(() => undefined);
  const { role } = req.user!;
  const { status, page = '1', limit = '20' } = req.query;
  const pageNum = Math.max(1, parseInt(String(page)) || 1);
  const limitNum = Math.min(50, Math.max(1, parseInt(String(limit)) || 20));
  const skip = (pageNum - 1) * limitNum;

  const where: Record<string, unknown> = {};
  if (role === 'FARMER') where.farmerId = req.user!.id;
  else if (role === 'BUYER') where.buyerId = req.user!.id;
  if (status) {
    const s = String(status).toUpperCase();
    if (!isOrderStatus(s)) {
      res.status(400).json({ error: `Unknown status "${status}"` });
      return;
    }
    where.status = s;
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where, skip, take: limitNum, orderBy: { createdAt: 'desc' },
      include: {
        buyer: { select: { id: true, name: true } },
        farmer: { select: { id: true, name: true } },
        batch: { select: batchSelect },
        items: { include: { product: { select: { id: true, title: true, isDemo: true, commodity: { select: { name: true } } } } } },
        reviews: { select: { id: true, reviewerId: true, rating: true } },
      },
    }),
    prisma.order.count({ where }),
  ]);

  const payMap = await fetchPaymentsMap(orders.map((o: (typeof orders)[number]) => o.id));

  res.json({
    data: orders.map((o: (typeof orders)[number]) => {
      const pays = payMap.get(o.id) ?? [];
      return {
        ...o,
        landedBreakdown: undefined,
        landed: parseBreakdown(o),
        paymentStatus: deriveOrderPaymentStatus(pays),
        latestPayment: pays[0] ?? null,
      };
    }),
    pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
  });
});

// POST /api/orders/quote - landed price preview shown BEFORE the order is confirmed
router.post('/quote', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (req.user!.role !== 'BUYER' && req.user!.role !== 'ADMIN') {
    res.status(403).json({ error: 'Only buyers can request quotes' });
    return;
  }
  const parsed = QuoteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }
  const b = parsed.data;
  try {
    const product = await prisma.product.findFirst({ where: { id: b.productId, isActive: true } });
    if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found or inactive');
    const qc = validateOrderQuantity({ quantity: b.quantity, unit: b.unit }, {
      unit: product.unit, quantityKg: product.quantityKg ?? null, quantity: product.quantity,
    });
    if (!qc.ok) throw new HttpError(qc.code === 'OUT_OF_STOCK' ? 409 : 400, qc.code, qc.error);

    if (!isWeightUnit(product.unit)) {
      res.json({
        applicable: false,
        reason: `Landed price is only available for weight units (KG, Quintal, Tonne). This listing is priced per ${product.unit}.`,
        totalPaise: Math.round((product.pricePaise ?? Math.round(product.price * 100)) * qc.quantity),
      });
      return;
    }
    const kg = qc.quantityKg as number;
    const ctx = await loadQuoteContext(prisma, {
      product, buyerId: req.user!.id, orderKg: kg, fulfilment: b.fulfilment, lastMile: b.lastMile, referencePricePerKg: b.referencePricePerKg,
    });
    if (!ctx.quote.ok) {
      res.status(422).json({ error: ctx.quote.error, code: ctx.quote.code });
      return;
    }
    const q = ctx.quote;

    // Alternatives that are actually cheaper than the current choice
    const alternatives: Array<Record<string, unknown>> = [];
    const cur = q.landed.breakdown.totalPaise;
    if (b.lastMile === 'DOORSTEP') {
      const c = await loadQuoteContext(prisma, { product, buyerId: req.user!.id, orderKg: kg, fulfilment: b.fulfilment, lastMile: 'COMMUNITY_DROP', referencePricePerKg: b.referencePricePerKg });
      if (c.quote.ok && c.quote.landed.breakdown.totalPaise < cur) {
        alternatives.push({ type: 'COMMUNITY_DROP', label: 'Collect from a community drop-off point', ...summarise(c.quote.landed), savesPaise: cur - c.quote.landed.breakdown.totalPaise });
      }
    }
    if (b.fulfilment === 'SINGLE') {
      const c = await loadQuoteContext(prisma, { product, buyerId: req.user!.id, orderKg: kg, fulfilment: 'BATCH', lastMile: b.lastMile, referencePricePerKg: b.referencePricePerKg });
      if (c.quote.ok) {
        const l = c.quote.landed;
        if (l.breakdown.totalPaise < cur) {
          alternatives.push({
            type: 'WAIT_FOR_BATCH',
            label: 'Join a pooled shipment (waits for the batch to fill)',
            ...summarise(l),
            savesPaise: cur - l.breakdown.totalPaise,
            openBatch: c.openBatch ? { totalKg: c.openBatch.totalKg, minKg: c.openBatch.minKg, cutoffAt: c.openBatch.cutoffAt } : null,
          });
        }
      }
    }
    // Nearer / cheaper farmer for the same commodity (cluster sourcing)
    const buyerLoc = resolveLocation(ctx.buyerProfile);
    if (buyerLoc) {
      const offers = await computeOffers({
        commodityId: product.commodityId, qtyKg: kg, buyerLoc,
        buyerState: ctx.buyerProfile?.state, buyerDistrict: ctx.buyerProfile?.district,
        fulfilment: b.fulfilment, lastMile: b.lastMile, referencePricePerKg: b.referencePricePerKg,
      });
      const better = offers.offers.find((o) => o.productId !== product.id && o.landed.breakdown.totalPaise < cur);
      if (better) {
        const cleanFarmerName = better.farmer.name.replace(/\s*\[DEMO\]/gi, '').trim();
        alternatives.push({
          type: 'NEARER_FARMER', label: `${cleanFarmerName} offers a lower delivered total`,
          productId: better.productId, farmerName: cleanFarmerName, distanceKm: better.distanceKm,
          ...summarise(better.landed), savesPaise: cur - better.landed.breakdown.totalPaise,
        });
      }
    }

    res.json({
      applicable: true,
      quantityKg: kg,
      unit: qc.unit,
      distanceKm: q.distanceKm,
      distanceSource: q.distanceSource,
      landed: q.landed,
      currentPool: q.currentPool,
      reference: ctx.reference,
      openBatch: ctx.openBatch ? { id: ctx.openBatch.id, totalKg: ctx.openBatch.totalKg, minKg: ctx.openBatch.minKg, cutoffAt: ctx.openBatch.cutoffAt } : null,
      requiresAcknowledgement: q.landed.decision === 'DO_NOT_AUTO_CONFIRM',
      alternatives,
    });
  } catch (e) {
    handle(res, e);
  }
});

// GET /api/orders/:id
router.get('/:id', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await lockDueBatches().catch(() => undefined);
  const order = await prisma.order.findUnique({
    where: { id: req.params.id },
    include: {
      buyer: { select: { id: true, name: true, mobile: true } },
      farmer: { select: { id: true, name: true, mobile: true } },
      batch: { select: batchSelect },
      items: { include: { product: { select: { id: true, title: true, location: true, isDemo: true, commodity: { select: { name: true } } } } } },
      reviews: true,
    },
  });
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const isAdmin = req.user!.role === 'ADMIN';
  if (order.buyerId !== req.user!.id && order.farmerId !== req.user!.id && !isAdmin) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  const payMap = await fetchPaymentsMap([order.id]);
  const pays = payMap.get(order.id) ?? [];

  const showContact = isAdmin || CONTACT_VISIBLE.includes(order.status);
  const mine = (u: { id: string; name: string; mobile?: string | null }, isMe: boolean) => ({
    id: u.id,
    name: u.name,
    ...(isMe || showContact ? { mobile: u.mobile } : {}),
  });
  res.json({
    order: {
      ...order,
      landedBreakdown: undefined,
      landed: parseBreakdown(order),
      buyer: mine(order.buyer, order.buyerId === req.user!.id),
      // A party only sees the other side's number once accepted (and always sees their own)
      farmer: mine(order.farmer, order.farmerId === req.user!.id),
      contactVisible: showContact,
      paymentStatus: deriveOrderPaymentStatus(pays),
      latestPayment: pays[0] ?? null,
    },
  });
});

// POST /api/orders - create new order (buyer only). Price and landed cost are recomputed server-side.
router.post('/', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (req.user!.role !== 'BUYER' && req.user!.role !== 'ADMIN') {
    res.status(403).json({ error: 'Only buyers can create orders' });
    return;
  }
  const headerKey = req.header('idempotency-key')?.trim();
  const payload =
    headerKey && req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? { idempotencyKey: headerKey, ...(req.body as Record<string, unknown>) }
      : req.body;
  const parsed = CreateOrderSchema.safeParse(payload);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }
  try {
    const order = await createOrder(req.user!.id, parsed.data);
    res.status(201).json({
      order: {
        ...order,
        landedBreakdown: undefined,
        landed: parseBreakdown(order),
        paymentStatus: 'UNPAID',
        latestPayment: null,
      },
    });
  } catch (e) {
    handle(res, e);
  }
});

const StatusSchema = z.object({ status: z.string() });

// PATCH /api/orders/:id/status
router.patch('/:id/status', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = StatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'status is required' });
    return;
  }
  try {
    const updated = await changeOrderStatus(req.params.id, { id: req.user!.id, role: req.user!.role }, parsed.data.status);
    const payMap = updated ? await fetchPaymentsMap([updated.id]) : new Map<string, PaymentSummary[]>();
    const pays = updated ? (payMap.get(updated.id) ?? []) : [];
    res.json({
      order: {
        ...updated,
        landedBreakdown: undefined,
        landed: parseBreakdown(updated),
        paymentStatus: deriveOrderPaymentStatus(pays),
        latestPayment: pays[0] ?? null,
      },
    });
  } catch (e) {
    handle(res, e);
  }
});

export default router;
