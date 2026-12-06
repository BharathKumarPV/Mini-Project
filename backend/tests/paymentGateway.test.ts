import crypto from 'node:crypto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { makeFakePrisma } from './helpers/fakePrisma';

const h = vi.hoisted(() => ({ prisma: {} as Record<string, unknown> }));
vi.mock('../src/lib/prisma', () => ({ prisma: h.prisma }));

import { createApp } from '../src/app';
import { getPaymentGatewayConfig } from '../src/config/env';

const fake = makeFakePrisma();
Object.assign(h.prisma, fake);
const db = fake.__db as Record<string, Array<Record<string, unknown>>>;

const app = createApp({ ...process.env, AUTH_RATE_LIMIT_MAX: '1000' } as NodeJS.ProcessEnv);

async function seedOrderFixture() {
  const passwordHash = await bcrypt.hash('secret123', 4);
  db.user.push(
    {
      id: 'farmer-1',
      name: 'Ramesh',
      email: 'farmer@test.in',
      passwordHash,
      role: 'FARMER',
      isActive: true,
    },
    {
      id: 'buyer-1',
      name: 'Priya',
      email: 'buyer@test.in',
      passwordHash,
      role: 'BUYER',
      isActive: true,
    },
    {
      id: 'buyer-2',
      name: 'Other Buyer',
      email: 'buyer2@test.in',
      passwordHash,
      role: 'BUYER',
      isActive: true,
    }
  );
  db.farmerProfile.push({ userId: 'farmer-1', state: 'Maharashtra', district: 'Pune', latitude: 18.5, longitude: 73.9 });
  db.buyerProfile.push({ userId: 'buyer-1', state: 'Maharashtra', district: 'Pune', latitude: 18.52, longitude: 73.85 });
  db.commodity.push({ id: 'comm-onion', name: 'Onion', normalizedName: 'onion', category: 'VEGETABLE', unit: 'Quintal' });
  db.product.push({
    id: 'prod-1',
    farmerId: 'farmer-1',
    commodityId: 'comm-onion',
    title: 'Fresh Onions',
    quantity: 50,
    unit: 'KG',
    price: 20,
    pricePaise: 2000,
    quantityKg: 50,
    location: 'Pune, Maharashtra',
    isDemo: false,
    isActive: true,
  });

  const buyerLogin = await request(app).post('/api/auth/login').send({ email: 'buyer@test.in', password: 'secret123' });
  const otherLogin = await request(app).post('/api/auth/login').send({ email: 'buyer2@test.in', password: 'secret123' });
  const farmerLogin = await request(app).post('/api/auth/login').send({ email: 'farmer@test.in', password: 'secret123' });

  const orderRes = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${buyerLogin.body.token}`)
    .send({
      items: [{ productId: 'prod-1', quantity: 5, unit: 'KG' }],
      fulfilment: 'SINGLE',
      acknowledgeAboveReference: true,
    });
  expect(orderRes.status).toBe(201);

  return {
    buyerTok: buyerLogin.body.token as string,
    otherTok: otherLogin.body.token as string,
    farmerTok: farmerLogin.body.token as string,
    orderId: orderRes.body.order.id as string,
    totalPaise: orderRes.body.order.totalPaise as number,
  };
}

describe('Payment gateway ACID & concurrency suite', () => {
  beforeEach(() => {
    Object.values(db).forEach((arr) => (arr.length = 0));
  });

  it('exposes non-secret test gateway config', async () => {
    const res = await request(app).get('/api/payments/config');
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe('TEST_GATEWAY');
    expect(res.body.mode).toBe('test');
    expect(res.body.currency).toBe('INR');
    expect(res.body.methods).toEqual(['UPI', 'CARD', 'NETBANKING']);
    expect(res.body.secret).toBeUndefined();
  });

  it('completes initiate -> simulate -> HMAC verify -> capture and notifies buyer & farmer', async () => {
    const { buyerTok, farmerTok, orderId, totalPaise } = await seedOrderFixture();

    const initRes = await request(app)
      .post(`/api/payments/orders/${orderId}/initiate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .set('Idempotency-Key', 'pay-idem-1')
      .send({ method: 'UPI' });
    expect(initRes.status).toBe(201);
    expect(initRes.body.payment.amountPaise).toBe(totalPaise);
    expect(initRes.body.payment.status).toBe('CREATED');

    const simRes = await request(app)
      .post(`/api/payments/${initRes.body.payment.id}/simulate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'UPI', vpa: 'priya@okaxis' });
    expect(simRes.status).toBe(200);
    expect(simRes.body.signature).toMatch(/^[a-f0-9]{64}$/);

    const verifyRes = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({
        gatewayOrderId: simRes.body.gatewayOrderId,
        gatewayPaymentId: simRes.body.gatewayPaymentId,
        signature: simRes.body.signature,
        method: 'UPI',
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.payment.status).toBe('CAPTURED');
    expect(verifyRes.body.paymentStatus).toBe('PAID');

    // Orders & farmer views expose PAID status cleanly
    const orderDetail = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${farmerTok}`);
    expect(orderDetail.status).toBe(200);
    expect(orderDetail.body.order.paymentStatus).toBe('PAID');
    expect(orderDetail.body.order.latestPayment.status).toBe('CAPTURED');

    const payNotes = db.notification.filter((n) => n.type === 'PAYMENT_UPDATE');
    expect(payNotes).toHaveLength(2);
  });

  it('rejects tampered HMAC signature with 401 and leaves payment uncaptured', async () => {
    const { buyerTok, orderId } = await seedOrderFixture();
    const initRes = await request(app)
      .post(`/api/payments/orders/${orderId}/initiate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'UPI' });
    const simRes = await request(app)
      .post(`/api/payments/${initRes.body.payment.id}/simulate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'UPI', vpa: 'priya@okaxis' });

    const verifyRes = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({
        gatewayOrderId: simRes.body.gatewayOrderId,
        gatewayPaymentId: simRes.body.gatewayPaymentId,
        signature: '0'.repeat(64),
      });
    expect(verifyRes.status).toBe(401);
    expect(verifyRes.body.code).toBe('INVALID_PAYMENT_SIGNATURE');

    const statusRes = await request(app)
      .get(`/api/payments/order/${orderId}`)
      .set('Authorization', `Bearer ${buyerTok}`);
    expect(statusRes.body.paymentStatus).toBe('PENDING');
  });

  it('enforces idempotency, prevents parallel double-capture, and blocks re-pay after CAPTURED', async () => {
    const { buyerTok, otherTok, orderId } = await seedOrderFixture();

    const forbiddenInit = await request(app)
      .post(`/api/payments/orders/${orderId}/initiate`)
      .set('Authorization', `Bearer ${otherTok}`)
      .send({ method: 'CARD' });
    expect(forbiddenInit.status).toBe(403);

    const [i1, i2] = await Promise.all([
      request(app)
        .post(`/api/payments/orders/${orderId}/initiate`)
        .set('Authorization', `Bearer ${buyerTok}`)
        .set('Idempotency-Key', 'same-pay-key')
        .send({ method: 'UPI' }),
      request(app)
        .post(`/api/payments/orders/${orderId}/initiate`)
        .set('Authorization', `Bearer ${buyerTok}`)
        .set('Idempotency-Key', 'same-pay-key')
        .send({ method: 'UPI' }),
    ]);
    expect(i1.body.payment.id).toBe(i2.body.payment.id);
    expect(db.payment).toHaveLength(1);

    const simRes = await request(app)
      .post(`/api/payments/${i1.body.payment.id}/simulate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'UPI', vpa: 'priya@okaxis' });

    const [v1, v2] = await Promise.all([
      request(app)
        .post('/api/payments/verify')
        .set('Authorization', `Bearer ${buyerTok}`)
        .send({
          gatewayOrderId: simRes.body.gatewayOrderId,
          gatewayPaymentId: simRes.body.gatewayPaymentId,
          signature: simRes.body.signature,
        }),
      request(app)
        .post('/api/payments/verify')
        .set('Authorization', `Bearer ${buyerTok}`)
        .send({
          gatewayOrderId: simRes.body.gatewayOrderId,
          gatewayPaymentId: simRes.body.gatewayPaymentId,
          signature: simRes.body.signature,
        }),
    ]);
    expect([v1.status, v2.status]).toEqual([200, 200]);
    expect(db.notification.filter((n) => n.type === 'PAYMENT_UPDATE')).toHaveLength(2);

    const secondInit = await request(app)
      .post(`/api/payments/orders/${orderId}/initiate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'CARD' });
    expect(secondInit.status).toBe(409);
    expect(secondInit.body.code).toBe('ALREADY_PAID');
  });

  it('allows clean retry after FAILED payment and atomically refunds + restores stock on order cancellation', async () => {
    const { buyerTok, orderId, totalPaise } = await seedOrderFixture();
    expect(db.product[0].quantityKg).toBe(45);

    const p1 = await request(app)
      .post(`/api/payments/orders/${orderId}/initiate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'CARD' });
    expect(p1.status).toBe(201);

    const failRes = await request(app)
      .post(`/api/payments/${p1.body.payment.id}/fail`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ reason: 'Simulated bank decline', method: 'CARD' });
    expect(failRes.status).toBe(200);
    expect(failRes.body.paymentStatus).toBe('FAILED');
    expect(db.payment[0].activeLockOrderId).toBeNull();

    // Retry with new intent succeeds cleanly
    const p2 = await request(app)
      .post(`/api/payments/orders/${orderId}/initiate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'NETBANKING' });
    expect(p2.status).toBe(201);
    expect(p2.body.payment.id).not.toBe(p1.body.payment.id);

    const simRes = await request(app)
      .post(`/api/payments/${p2.body.payment.id}/simulate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'NETBANKING', bankCode: 'sbi' });
    expect(simRes.status).toBe(200);

    const capRes = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({
        gatewayOrderId: simRes.body.gatewayOrderId,
        gatewayPaymentId: simRes.body.gatewayPaymentId,
        signature: simRes.body.signature,
        method: 'NETBANKING',
      });
    expect(capRes.status).toBe(200);
    expect(capRes.body.paymentStatus).toBe('PAID');

    // Cancel order -> stock restored AND payment refunded atomically
    const cancelRes = await request(app)
      .patch(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ status: 'CANCELLED' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.order.status).toBe('CANCELLED');
    expect(cancelRes.body.order.paymentStatus).toBe('REFUNDED');
    expect(cancelRes.body.order.latestPayment.refundedPaise).toBe(totalPaise);
    expect(cancelRes.body.order.latestPayment.refundId).toMatch(/^kc_rfnd_/);
    expect(db.product[0].quantityKg).toBe(50);
  });

  it('verifies webhook HMAC signature and handles duplicate webhook replays idempotently', async () => {
    const { buyerTok, orderId } = await seedOrderFixture();
    const initRes = await request(app)
      .post(`/api/payments/orders/${orderId}/initiate`)
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ method: 'UPI' });
    const gatewayOrderId = initRes.body.payment.gatewayOrderId as string;

    const payload = JSON.stringify({
      event: 'payment.captured',
      gatewayOrderId,
      gatewayPaymentId: 'kc_pay_webhook_123',
      method: 'UPI',
    });

    const badWebhook = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-kc-payment-signature', '0'.repeat(64))
      .send(payload);
    expect(badWebhook.status).toBe(401);

    const cfg = getPaymentGatewayConfig(process.env);
    const validSig = crypto.createHmac('sha256', cfg.webhookSecret).update(payload).digest('hex');

    const ok1 = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-kc-payment-signature', validSig)
      .send(payload);
    expect(ok1.status).toBe(200);
    expect(ok1.body.status).toBe('CAPTURED');
    expect(ok1.body.idempotent).toBe(false);

    const ok2 = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-kc-payment-signature', validSig)
      .send(payload);
    expect(ok2.status).toBe(200);
    expect(ok2.body.status).toBe('CAPTURED');
    expect(ok2.body.idempotent).toBe(true);
  });
});
