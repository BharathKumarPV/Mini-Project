/**
 * Payment gateway service with strict ACID guarantees, HMAC-SHA256 verification,
 * idempotency keys, and concurrency-safe CAS / SQLite single-writer serialization.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { HttpError } from '../lib/httpError';
import { getPaymentGatewayConfig, PaymentGatewayConfig } from '../config/env';
import { enqueueSqliteWrite, isTxBusyOrTimeoutError } from '../lib/sqliteQueue';
import { prismaErrorCode } from '../lib/query';
import type { Db } from '../lib/dbTypes';

type Tx = Db;

export type PaymentMethod = 'UPI' | 'CARD' | 'NETBANKING';
export type PaymentStatus = 'CREATED' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';

export const InitiatePaymentSchema = z.object({
  method: z.enum(['UPI', 'CARD', 'NETBANKING']).optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

export const SimulateTestPaymentSchema = z.object({
  method: z.enum(['UPI', 'CARD', 'NETBANKING']).default('UPI'),
  vpa: z.string().trim().optional(),
  bankCode: z.string().trim().optional(),
  cardLast4: z.string().trim().optional(),
});

export const VerifyPaymentSchema = z.object({
  gatewayOrderId: z.string().min(1),
  gatewayPaymentId: z.string().min(1),
  signature: z.string().min(1),
  method: z.enum(['UPI', 'CARD', 'NETBANKING']).optional(),
});

export const FailPaymentSchema = z.object({
  reason: z.string().trim().max(300).optional(),
  method: z.enum(['UPI', 'CARD', 'NETBANKING']).optional(),
});

export interface PaymentActor {
  id: string;
  role: string;
}

export interface PaymentSummary {
  id: string;
  orderId: string;
  provider: string;
  gatewayOrderId: string;
  gatewayPaymentId: string | null;
  amountPaise: number;
  currency: string;
  method: string | null;
  status: string;
  failureReason: string | null;
  refundId: string | null;
  refundedPaise: number | null;
  refundedAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type OrderPaymentStatus = 'UNPAID' | 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

const PAYMENT_PUBLIC_SELECT = {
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
} as const;

export function signPaymentPayload(secret: string, gatewayOrderId: string, gatewayPaymentId: string): string {
  return crypto.createHmac('sha256', secret).update(`${gatewayOrderId}|${gatewayPaymentId}`).digest('hex');
}

export function verifyHmacHex(secret: string, message: string, providedHex: string): boolean {
  const expectedHex = crypto.createHmac('sha256', secret).update(message).digest('hex');
  const cleanProvided = providedHex.trim().toLowerCase();
  if (!/^[a-f0-9]+$/.test(cleanProvided) || cleanProvided.length !== expectedHex.length) {
    return false;
  }
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(cleanProvided, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function deriveOrderPaymentStatus(payments: Array<Pick<PaymentSummary, 'status'>>): OrderPaymentStatus {
  if (!payments || payments.length === 0) return 'UNPAID';
  if (payments.some((p) => p.status === 'CAPTURED')) return 'PAID';
  if (payments.some((p) => p.status === 'CREATED' || p.status === 'AUTHORIZED')) return 'PENDING';
  if (payments.some((p) => p.status === 'REFUNDED')) return 'REFUNDED';
  if (payments.some((p) => p.status === 'FAILED')) return 'FAILED';
  return 'UNPAID';
}

export function sanitizePayment(p: PaymentSummary): PaymentSummary {
  return {
    id: p.id,
    orderId: p.orderId,
    provider: p.provider,
    gatewayOrderId: p.gatewayOrderId,
    gatewayPaymentId: p.gatewayPaymentId,
    amountPaise: p.amountPaise,
    currency: p.currency,
    method: p.method,
    status: p.status,
    failureReason: p.failureReason,
    refundId: p.refundId,
    refundedPaise: p.refundedPaise,
    refundedAt: p.refundedAt,
    paidAt: p.paidAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function getPublicGatewayConfig(env?: NodeJS.ProcessEnv) {
  const cfg = getPaymentGatewayConfig(env);
  return {
    provider: cfg.provider,
    mode: cfg.mode,
    keyId: cfg.keyId,
    currency: 'INR',
    methods: ['UPI', 'CARD', 'NETBANKING'] as PaymentMethod[],
  };
}

async function createGatewayOrderId(
  cfg: PaymentGatewayConfig,
  orderId: string,
  amountPaise: number
): Promise<string> {
  if (cfg.provider === 'RAZORPAY') {
    const auth = Buffer.from(`${cfg.keyId}:${cfg.secret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: orderId.slice(0, 40),
        notes: { orderId },
      }),
    });
    if (!resp.ok) {
      throw new HttpError(502, 'GATEWAY_UNAVAILABLE', `Payment gateway returned HTTP ${resp.status}`);
    }
    const body = (await resp.json()) as { id?: string };
    if (!body?.id) {
      throw new HttpError(502, 'GATEWAY_UNAVAILABLE', 'Payment gateway did not return an order id');
    }
    return body.id;
  }

  return `kc_ord_${crypto.randomBytes(10).toString('hex')}`;
}

export async function getOrderPayments(orderId: string, actor: PaymentActor) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, buyerId: true, farmerId: true, status: true, totalPaise: true, totalAmount: true },
  });
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
  const allowed = actor.role === 'ADMIN' || order.buyerId === actor.id || order.farmerId === actor.id;
  if (!allowed) throw new HttpError(403, 'FORBIDDEN', 'Not authorized for this order');

  const payments = await prisma.payment.findMany({
    where: { orderId },
    orderBy: { createdAt: 'desc' },
    select: PAYMENT_PUBLIC_SELECT,
  });

  return {
    orderId: order.id,
    orderStatus: order.status,
    amountPaise: order.totalPaise ?? Math.round(order.totalAmount * 100),
    paymentStatus: deriveOrderPaymentStatus(payments),
    latestPayment: payments[0] ? sanitizePayment(payments[0]) : null,
    payments: payments.map(sanitizePayment),
  };
}

export async function initiateOrderPayment(
  orderId: string,
  actor: PaymentActor,
  input: z.infer<typeof InitiatePaymentSchema>,
  env?: NodeJS.ProcessEnv
) {
  const cfg = getPaymentGatewayConfig(env);
  const idemKey = input.idempotencyKey?.trim() || undefined;

  try {
    return await enqueueSqliteWrite(async (signal) => {
      if (signal.aborted) {
        throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
      }

      if (idemKey) {
        const replay = await prisma.payment.findUnique({
          where: { idempotencyKey: idemKey },
          select: { ...PAYMENT_PUBLIC_SELECT, buyerId: true },
        });
        if (replay) {
          if (replay.orderId !== orderId || (actor.role !== 'ADMIN' && replay.buyerId !== actor.id)) {
            throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key already used for another payment.');
          }
          return {
            payment: sanitizePayment(replay),
            gateway: getPublicGatewayConfig(env),
            idempotent: true,
          };
        }
      }

      const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, buyerId: true, status: true, totalPaise: true, totalAmount: true },
      });
      if (!order) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
      if (actor.role !== 'ADMIN' && order.buyerId !== actor.id) {
        throw new HttpError(403, 'FORBIDDEN', 'Only the buyer of this order can initiate payment');
      }
      if (order.status === 'CANCELLED') {
        throw new HttpError(409, 'ORDER_CANCELLED', 'Cancelled orders cannot be paid');
      }

      const amountPaise = order.totalPaise ?? Math.round(order.totalAmount * 100);
      if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
        throw new HttpError(400, 'INVALID_AMOUNT', 'Order has no payable total');
      }

      const preActive = await prisma.payment.findUnique({
        where: { activeLockOrderId: order.id },
        select: PAYMENT_PUBLIC_SELECT,
      });
      if (preActive) {
        if (preActive.status === 'CAPTURED') {
          throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
        }
        return {
          payment: sanitizePayment(preActive),
          gateway: getPublicGatewayConfig(env),
          idempotent: true,
        };
      }

      const gatewayOrderId = await createGatewayOrderId(cfg, order.id, amountPaise);

      try {
        const created = await prisma.$transaction(async (tx: Tx) => {
          const freshOrder = await tx.order.findUnique({
            where: { id: order.id },
            select: { id: true, buyerId: true, status: true, totalPaise: true, totalAmount: true },
          });
          if (!freshOrder) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
          if (freshOrder.status === 'CANCELLED') {
            throw new HttpError(409, 'ORDER_CANCELLED', 'Cancelled orders cannot be paid');
          }
          const existingActive = await tx.payment.findUnique({
            where: { activeLockOrderId: freshOrder.id },
            select: PAYMENT_PUBLIC_SELECT,
          });
          if (existingActive) {
            if (existingActive.status === 'CAPTURED') {
              throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
            }
            return { payment: existingActive, reused: true };
          }
          const payment = await tx.payment.create({
            data: {
              orderId: freshOrder.id,
              buyerId: freshOrder.buyerId,
              provider: cfg.provider,
              gatewayOrderId,
              idempotencyKey: idemKey ?? null,
              activeLockOrderId: freshOrder.id,
              amountPaise,
              currency: 'INR',
              method: input.method ?? null,
              status: 'CREATED',
            },
            select: PAYMENT_PUBLIC_SELECT,
          });
          return { payment, reused: false };
        }, { timeout: 15000, maxWait: 10000 });

        return {
          payment: sanitizePayment(created.payment),
          gateway: getPublicGatewayConfig(env),
          idempotent: created.reused,
        };
      } catch (err) {
        if (prismaErrorCode(err) === 'P2002') {
          if (idemKey) {
            const byKey = await prisma.payment.findUnique({
              where: { idempotencyKey: idemKey },
              select: { ...PAYMENT_PUBLIC_SELECT, buyerId: true },
            });
            if (byKey && byKey.orderId === order.id && (actor.role === 'ADMIN' || byKey.buyerId === actor.id)) {
              return { payment: sanitizePayment(byKey), gateway: getPublicGatewayConfig(env), idempotent: true };
            }
          }
          const active = await prisma.payment.findUnique({
            where: { activeLockOrderId: order.id },
            select: PAYMENT_PUBLIC_SELECT,
          });
          if (active) {
            if (active.status === 'CAPTURED') {
              throw new HttpError(409, 'ALREADY_PAID', 'This order has already been paid');
            }
            return { payment: sanitizePayment(active), gateway: getPublicGatewayConfig(env), idempotent: true };
          }
        }
        throw err;
      }
    }).waitPromise;
  } catch (e) {
    if (isTxBusyOrTimeoutError(e)) {
      throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
    }
    throw e;
  }
}

export async function simulateTestPaymentAuthorization(
  paymentId: string,
  actor: PaymentActor,
  input: z.infer<typeof SimulateTestPaymentSchema>,
  env?: NodeJS.ProcessEnv
) {
  const cfg = getPaymentGatewayConfig(env);
  if (cfg.provider !== 'TEST_GATEWAY') {
    throw new HttpError(403, 'LIVE_GATEWAY_ONLY', 'Test-mode payment authorization is disabled for live gateway configurations');
  }

  if (input.method === 'UPI') {
    const vpa = (input.vpa ?? '').trim();
    if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(vpa)) {
      throw new HttpError(400, 'INVALID_UPI_ID', 'Enter a valid UPI ID (e.g. buyer@okaxis)');
    }
  } else if (input.method === 'NETBANKING') {
    if (!input.bankCode?.trim()) {
      throw new HttpError(400, 'BANK_REQUIRED', 'Select a bank for NetBanking');
    }
  } else if (input.method === 'CARD') {
    if (input.cardLast4 && !/^\d{4}$/.test(input.cardLast4)) {
      throw new HttpError(400, 'INVALID_CARD', 'Enter valid card details');
    }
  }

  try {
    return await enqueueSqliteWrite(async (signal) => {
      if (signal.aborted) {
        throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
      }
      return prisma.$transaction(async (tx: Tx) => {
        const payment = await tx.payment.findUnique({
          where: { id: paymentId },
          include: { order: { select: { id: true, status: true, buyerId: true } } },
        });
        if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment intent not found');
        if (actor.role !== 'ADMIN' && payment.buyerId !== actor.id) {
          throw new HttpError(403, 'FORBIDDEN', 'Not authorized for this payment');
        }
        if (payment.order.status === 'CANCELLED') {
          throw new HttpError(409, 'ORDER_CANCELLED', 'Cancelled orders cannot be paid');
        }
        if (payment.status === 'CAPTURED') {
          throw new HttpError(409, 'ALREADY_PAID', 'Payment is already captured');
        }
        if (payment.status === 'FAILED' || payment.status === 'REFUNDED') {
          throw new HttpError(409, 'PAYMENT_CLOSED', `Cannot authorize a ${payment.status.toLowerCase()} payment`);
        }

        const gatewayPaymentId = payment.gatewayPaymentId ?? `kc_pay_${crypto.randomBytes(10).toString('hex')}`;
        const signature = signPaymentPayload(cfg.secret, payment.gatewayOrderId, gatewayPaymentId);

        const updated = await tx.payment.updateMany({
          where: { id: payment.id, status: { in: ['CREATED', 'AUTHORIZED'] } },
          data: { status: 'AUTHORIZED', gatewayPaymentId, method: input.method },
        });
        if (updated.count !== 1) {
          throw new HttpError(409, 'PAYMENT_CONFLICT', 'Payment state changed concurrently. Refresh and retry.');
        }

        return {
          paymentId: payment.id,
          gatewayOrderId: payment.gatewayOrderId,
          gatewayPaymentId,
          signature,
          method: input.method,
        };
      }, { timeout: 15000, maxWait: 10000 });
    }).waitPromise;
  } catch (e) {
    if (isTxBusyOrTimeoutError(e)) {
      throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
    }
    throw e;
  }
}

export async function verifyAndCapturePayment(
  actor: PaymentActor,
  input: z.infer<typeof VerifyPaymentSchema>,
  env?: NodeJS.ProcessEnv
) {
  const cfg = getPaymentGatewayConfig(env);
  const sigMessage = `${input.gatewayOrderId}|${input.gatewayPaymentId}`;
  if (!verifyHmacHex(cfg.secret, sigMessage, input.signature)) {
    throw new HttpError(401, 'INVALID_PAYMENT_SIGNATURE', 'Payment verification signature is invalid');
  }

  try {
    return await enqueueSqliteWrite(async (signal) => {
      if (signal.aborted) {
        throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
      }
      return prisma.$transaction(async (tx: Tx) => {
        const payment = await tx.payment.findUnique({
          where: { gatewayOrderId: input.gatewayOrderId },
          include: {
            order: {
              select: { id: true, buyerId: true, farmerId: true, status: true, totalPaise: true, totalAmount: true },
            },
          },
        });
        if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment order not found');
        if (actor.role !== 'ADMIN' && payment.buyerId !== actor.id) {
          throw new HttpError(403, 'FORBIDDEN', 'Not authorized for this payment');
        }

        if (payment.status === 'CAPTURED') {
          if (payment.gatewayPaymentId === input.gatewayPaymentId) {
            return {
              payment: sanitizePayment(payment),
              paymentStatus: 'PAID' as OrderPaymentStatus,
              idempotent: true,
            };
          }
          throw new HttpError(409, 'ALREADY_PAID', 'Order is already paid with a different transaction');
        }

        if (payment.order.status === 'CANCELLED') {
          throw new HttpError(409, 'ORDER_CANCELLED', 'Cancelled orders cannot be captured');
        }
        if (payment.status === 'FAILED' || payment.status === 'REFUNDED') {
          throw new HttpError(409, 'PAYMENT_CLOSED', `Payment is already ${payment.status.toLowerCase()}`);
        }

        // Optimistic CAS: only transition from CREATED/AUTHORIZED with the order lock held.
        const cas = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: { in: ['CREATED', 'AUTHORIZED'] },
            activeLockOrderId: payment.orderId,
          },
          data: {
            status: 'CAPTURED',
            gatewayPaymentId: input.gatewayPaymentId,
            signature: input.signature,
            method: input.method ?? payment.method,
            paidAt: new Date(),
          },
        });
        if (cas.count !== 1) {
          const reread = await tx.payment.findUnique({
            where: { id: payment.id },
            select: PAYMENT_PUBLIC_SELECT,
          });
          if (reread?.status === 'CAPTURED' && reread.gatewayPaymentId === input.gatewayPaymentId) {
            return {
              payment: sanitizePayment(reread),
              paymentStatus: 'PAID' as OrderPaymentStatus,
              idempotent: true,
            };
          }
          throw new HttpError(409, 'PAYMENT_CONFLICT', 'Payment state changed concurrently. Reload and retry.');
        }

        const captured = await tx.payment.findUnique({
          where: { id: payment.id },
          select: PAYMENT_PUBLIC_SELECT,
        });
        if (!captured) throw new HttpError(500, 'PAYMENT_ERROR', 'Captured payment vanished');

        const amountLabel = `₹${(captured.amountPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        await tx.notification.create({
          data: {
            userId: payment.order.buyerId,
            type: 'PAYMENT_UPDATE',
            title: 'Payment Confirmed',
            message: `Payment of ${amountLabel} succeeded for order #${payment.orderId.slice(-8)}.`,
            data: JSON.stringify({ orderId: payment.orderId, paymentId: captured.id }),
          },
        });
        await tx.notification.create({
          data: {
            userId: payment.order.farmerId,
            type: 'PAYMENT_UPDATE',
            title: 'Order Payment Received',
            message: `Buyer paid ${amountLabel} (${captured.provider}) for order #${payment.orderId.slice(-8)}.`,
            data: JSON.stringify({ orderId: payment.orderId, paymentId: captured.id }),
          },
        });

        return {
          payment: sanitizePayment(captured),
          paymentStatus: 'PAID' as OrderPaymentStatus,
          idempotent: false,
        };
      }, { timeout: 15000, maxWait: 10000 });
    }).waitPromise;
  } catch (e) {
    if (isTxBusyOrTimeoutError(e)) {
      throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
    }
    throw e;
  }
}

export async function failOrderPayment(
  paymentId: string,
  actor: PaymentActor,
  input: z.infer<typeof FailPaymentSchema>
) {
  try {
    return await enqueueSqliteWrite(async (signal) => {
      if (signal.aborted) {
        throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
      }
      return prisma.$transaction(async (tx: Tx) => {
        const payment = await tx.payment.findUnique({
          where: { id: paymentId },
          select: { ...PAYMENT_PUBLIC_SELECT, buyerId: true },
        });
        if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment intent not found');
        if (actor.role !== 'ADMIN' && payment.buyerId !== actor.id) {
          throw new HttpError(403, 'FORBIDDEN', 'Not authorized for this payment');
        }
        if (payment.status === 'FAILED') {
          return {
            payment: sanitizePayment(payment),
            paymentStatus: 'FAILED' as OrderPaymentStatus,
            idempotent: true,
          };
        }
        if (payment.status === 'CAPTURED' || payment.status === 'REFUNDED') {
          throw new HttpError(409, 'ALREADY_SETTLED', `Cannot fail a ${payment.status.toLowerCase()} payment`);
        }

        const updated = await tx.payment.updateMany({
          where: { id: payment.id, status: { in: ['CREATED', 'AUTHORIZED'] } },
          data: {
            status: 'FAILED',
            activeLockOrderId: null,
            failureReason: input.reason ?? 'Payment declined or cancelled',
            method: input.method ?? payment.method,
          },
        });
        if (updated.count !== 1) {
          throw new HttpError(409, 'PAYMENT_CONFLICT', 'Payment state changed concurrently.');
        }

        const fresh = await tx.payment.findUnique({
          where: { id: payment.id },
          select: PAYMENT_PUBLIC_SELECT,
        });
        return {
          payment: sanitizePayment(fresh ?? payment),
          paymentStatus: 'FAILED' as OrderPaymentStatus,
          idempotent: false,
        };
      }, { timeout: 15000, maxWait: 10000 });
    }).waitPromise;
  } catch (e) {
    if (isTxBusyOrTimeoutError(e)) {
      throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent payments. Please retry.');
    }
    throw e;
  }
}

/**
 * Called inside `changeOrderStatus(..., 'CANCELLED')` transaction so stock restoration,
 * batch release, and payment refund/void happen atomically in one transaction.
 */
export async function refundOrderPaymentsTx(tx: Tx, orderId: string, reason: string): Promise<void> {
  const paymentDelegate = (tx as unknown as { payment?: typeof prisma.payment }).payment;
  if (!paymentDelegate) return;

  await paymentDelegate.updateMany({
    where: { orderId, status: { in: ['CREATED', 'AUTHORIZED'] } },
    data: {
      status: 'FAILED',
      activeLockOrderId: null,
      failureReason: reason,
    },
  });

  const captured = await paymentDelegate.findFirst({
    where: { orderId, status: 'CAPTURED' },
    select: { id: true, buyerId: true, amountPaise: true },
  });
  if (!captured) return;

  const refundId = `kc_rfnd_${crypto.randomBytes(10).toString('hex')}`;
  const refunded = await paymentDelegate.updateMany({
    where: { id: captured.id, status: 'CAPTURED' },
    data: {
      status: 'REFUNDED',
      activeLockOrderId: null,
      refundId,
      refundedPaise: captured.amountPaise,
      refundedAt: new Date(),
    },
  });
  if (refunded.count === 1) {
    const amountLabel = `₹${(captured.amountPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    await tx.notification.create({
      data: {
        userId: captured.buyerId,
        type: 'PAYMENT_UPDATE',
        title: 'Refund Initiated',
        message: `Refund ${refundId} of ${amountLabel} initiated after order #${orderId.slice(-8)} cancellation.`,
        data: JSON.stringify({ orderId, paymentId: captured.id, refundId }),
      },
    });
  }
}

const WebhookSchema = z.object({
  event: z.enum(['payment.captured', 'payment.failed']),
  gatewayOrderId: z.string().min(1),
  gatewayPaymentId: z.string().min(1).optional(),
  method: z.enum(['UPI', 'CARD', 'NETBANKING']).optional(),
  reason: z.string().max(300).optional(),
});

export async function processPaymentWebhook(
  rawBody: string,
  signatureHeader: string | undefined,
  body: unknown,
  env?: NodeJS.ProcessEnv
) {
  const cfg = getPaymentGatewayConfig(env);
  if (!signatureHeader || !verifyHmacHex(cfg.webhookSecret, rawBody, signatureHeader)) {
    throw new HttpError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid webhook signature');
  }
  const parsed = WebhookSchema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Malformed payment webhook payload');
  }
  const ev = parsed.data;

  try {
    return await enqueueSqliteWrite(async (signal) => {
      if (signal.aborted) {
        throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing payment webhook.');
      }
      return prisma.$transaction(async (tx: Tx) => {
        const payment = await tx.payment.findUnique({
          where: { gatewayOrderId: ev.gatewayOrderId },
          include: { order: { select: { id: true, buyerId: true, farmerId: true, status: true } } },
        });
        if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment order not found');

        if (ev.event === 'payment.captured') {
          if (payment.status === 'CAPTURED') {
            return { received: true, idempotent: true, status: payment.status };
          }
          if (payment.order.status === 'CANCELLED' || payment.status === 'REFUNDED') {
            return { received: true, ignored: true, status: payment.status };
          }
          const payId = ev.gatewayPaymentId ?? payment.gatewayPaymentId ?? `kc_pay_${crypto.randomBytes(10).toString('hex')}`;
          const cas = await tx.payment.updateMany({
            where: { id: payment.id, status: { in: ['CREATED', 'AUTHORIZED', 'FAILED'] } },
            data: {
              status: 'CAPTURED',
              activeLockOrderId: payment.orderId,
              gatewayPaymentId: payId,
              method: ev.method ?? payment.method,
              paidAt: new Date(),
              failureReason: null,
            },
          });
          if (cas.count === 1) {
            await tx.notification.create({
              data: {
                userId: payment.order.buyerId,
                type: 'PAYMENT_UPDATE',
                title: 'Payment Confirmed',
                message: `Webhook confirmed payment for order #${payment.orderId.slice(-8)}.`,
                data: JSON.stringify({ orderId: payment.orderId, paymentId: payment.id }),
              },
            });
          }
          return { received: true, idempotent: cas.count === 0, status: 'CAPTURED' };
        }

        if (payment.status === 'FAILED' || payment.status === 'CAPTURED' || payment.status === 'REFUNDED') {
          return { received: true, idempotent: true, status: payment.status };
        }
        await tx.payment.updateMany({
          where: { id: payment.id, status: { in: ['CREATED', 'AUTHORIZED'] } },
          data: {
            status: 'FAILED',
            activeLockOrderId: null,
            failureReason: ev.reason ?? 'Gateway reported payment failure',
          },
        });
        return { received: true, idempotent: false, status: 'FAILED' };
      }, { timeout: 15000, maxWait: 10000 });
    }).waitPromise;
  } catch (e) {
    if (isTxBusyOrTimeoutError(e)) {
      throw new HttpError(503, 'BUSY_RETRY', 'Server is busy processing payment webhook.');
    }
    throw e;
  }
}
