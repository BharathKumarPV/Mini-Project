/* eslint-disable @typescript-eslint/no-explicit-any */
import { rmSync } from 'fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  // Dynamically require Node built-ins inside hoisted setup so DATABASE_URL is pointed to a temp copy BEFORE prisma loads.
  /* eslint-disable @typescript-eslint/no-var-requires */
  const fs = require('fs') as typeof import('fs');
  const osMod = require('os') as typeof import('os');
  const pathMod = require('path') as typeof import('path');
  /* eslint-enable @typescript-eslint/no-var-requires */
  const seedDb = pathMod.resolve(__dirname, '../database/kisanconnect.db');
  const tmpDb = pathMod.join(osMod.tmpdir(), `kc-vitest-sqlite-${process.pid}-${Date.now()}.db`);
  fs.copyFileSync(seedDb, tmpDb);
  process.env.DATABASE_URL = 'file:' + tmpDb.replace(/\\/g, '/');
  process.env.AUTH_RATE_LIMIT_MAX = '1000';
  return { tmpDb };
});

import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const app = createApp({ ...process.env, AUTH_RATE_LIMIT_MAX: '1000' } as NodeJS.ProcessEnv);

describe('Real SQLite createOrder queue, late-commit & orphan release', () => {
  let farmerTok = '';
  let buyerTok = '';
  let commodityId = '';

  beforeAll(async () => {
    const fl = await request(app).post('/api/auth/login').send({
      email: 'farmer@demo.in',
      password: process.env.FARMER_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'farmer123',
    });
    expect(fl.status).toBe(200);
    farmerTok = fl.body.token;

    const bl = await request(app).post('/api/auth/login').send({
      email: 'buyer@demo.in',
      password: process.env.BUYER_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'buyer123',
    });
    expect(bl.status).toBe(200);
    buyerTok = bl.body.token;

    await request(app)
      .patch('/api/auth/location')
      .set('Authorization', `Bearer ${farmerTok}`)
      .send({ state: 'Maharashtra', district: 'Pune', latitude: 18.4967, longitude: 73.9417 });
    await request(app)
      .patch('/api/auth/location')
      .set('Authorization', `Bearer ${buyerTok}`)
      .send({ state: 'Maharashtra', district: 'Pune' });

    const comms = await request(app).get('/api/commodities?search=Onion&limit=5');
    const onion = (comms.body?.data as Array<{ id: string; name: string }> | undefined)?.find((c) => /onion/i.test(c.name));
    expect(onion).toBeTruthy();
    commodityId = onion!.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      try {
        rmSync(h.tmpDb + suffix, { force: true });
      } catch {
        /* ignore cleanup errors */
      }
    }
  });

  async function makeProduct(qtyKg = 100): Promise<string> {
    const res = await request(app)
      .post('/api/marketplace/products')
      .set('Authorization', `Bearer ${farmerTok}`)
      .send({
        commodityId,
        title: `SQLite Queue Test ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        quantity: qtyKg,
        unit: 'KG',
        price: 14,
        location: 'Pune, Maharashtra',
      });
    expect(res.status).toBe(201);
    return res.body.product.id as string;
  }

  it('2(a) real SQLite late-commit: keyed retry returns the exact same order and leaves 1 row in SQLite', async () => {
    const pid = await makeProduct(100);
    const origTx = prisma.$transaction.bind(prisma);
    let delayFirst = true;

    (prisma as unknown as { $transaction: typeof prisma.$transaction }).$transaction = (async (fn: any, opts?: any) => {
      if (delayFirst) {
        delayFirst = false;
        const committed = await origTx(fn, opts);
        // Real SQLite COMMIT has completed; hold resolution past 60ms queue timeout.
        await new Promise((r) => setTimeout(r, 220));
        return committed;
      }
      return origTx(fn, opts);
    }) as typeof prisma.$transaction;

    const prevTimeout = process.env.SQLITE_QUEUE_TIMEOUT_MS;
    process.env.SQLITE_QUEUE_TIMEOUT_MS = '60';
    try {
      const key = `real-sqlite-key-${Date.now()}`;
      const body = {
        items: [{ productId: pid, quantity: 5, unit: 'KG' }],
        fulfilment: 'SINGLE',
        acknowledgeAboveReference: true,
      };

      const r1 = await request(app)
        .post('/api/orders')
        .set({ Authorization: `Bearer ${buyerTok}`, 'Idempotency-Key': key })
        .send(body);
      expect(r1.status).toBe(503);
      expect(r1.body.code).toBe('BUSY_RETRY');

      process.env.SQLITE_QUEUE_TIMEOUT_MS = '5000';
      const r2 = await request(app)
        .post('/api/orders')
        .set({ Authorization: `Bearer ${buyerTok}`, 'Idempotency-Key': key })
        .send(body);
      expect(r2.status).toBe(201);

      await new Promise((r) => setTimeout(r, 50));
      const r3 = await request(app)
        .post('/api/orders')
        .set({ Authorization: `Bearer ${buyerTok}`, 'Idempotency-Key': key })
        .send(body);
      expect(r3.status).toBe(201);

      const rows = await prisma.orderItem.findMany({
        where: { productId: pid },
        include: { order: true },
      });
      const product = await prisma.product.findUnique({ where: { id: pid } });

      console.log('[SQLite-2a]', {
        statuses: [r1.status, r2.status, r3.status],
        orderIds: [r2.body.order.id, r3.body.order.id],
        dbOrderCount: rows.length,
        remainingKg: product?.quantityKg,
      });

      expect(rows).toHaveLength(1);
      expect(r2.body.order.id).toBe(rows[0].orderId);
      expect(r3.body.order.id).toBe(rows[0].orderId);
      expect(product?.quantityKg).toBe(95);
    } finally {
      (prisma as unknown as { $transaction: typeof prisma.$transaction }).$transaction = origTx;
      if (prevTimeout === undefined) delete process.env.SQLITE_QUEUE_TIMEOUT_MS;
      else process.env.SQLITE_QUEUE_TIMEOUT_MS = prevTimeout;
    }
  }, 15_000);

  it('2(b) real SQLite late-commit: unkeyed retry creates a duplicate row (explicit documented API limit)', async () => {
    const pid = await makeProduct(100);
    const origTx = prisma.$transaction.bind(prisma);
    let delayFirst = true;

    (prisma as unknown as { $transaction: typeof prisma.$transaction }).$transaction = (async (fn: any, opts?: any) => {
      if (delayFirst) {
        delayFirst = false;
        const committed = await origTx(fn, opts);
        await new Promise((r) => setTimeout(r, 220));
        return committed;
      }
      return origTx(fn, opts);
    }) as typeof prisma.$transaction;

    const prevTimeout = process.env.SQLITE_QUEUE_TIMEOUT_MS;
    process.env.SQLITE_QUEUE_TIMEOUT_MS = '60';
    try {
      const body = {
        items: [{ productId: pid, quantity: 5, unit: 'KG' }],
        fulfilment: 'SINGLE',
        acknowledgeAboveReference: true,
      };

      const r1 = await request(app)
        .post('/api/orders')
        .set({ Authorization: `Bearer ${buyerTok}` })
        .send(body);
      expect(r1.status).toBe(503);
      expect(r1.body.code).toBe('BUSY_RETRY');

      // Wait for post-commit settlement, then retry WITHOUT Idempotency-Key.
      await new Promise((r) => setTimeout(r, 240));
      process.env.SQLITE_QUEUE_TIMEOUT_MS = '5000';
      const r2 = await request(app)
        .post('/api/orders')
        .set({ Authorization: `Bearer ${buyerTok}` })
        .send(body);
      expect(r2.status).toBe(201);

      const rows = await prisma.orderItem.findMany({
        where: { productId: pid },
        orderBy: { order: { createdAt: 'asc' } },
        include: { order: true },
      });
      const product = await prisma.product.findUnique({ where: { id: pid } });

      console.log('[SQLite-2b-unkeyed]', {
        statuses: [r1.status, r2.status],
        retryOrderId: r2.body.order.id,
        dbOrderIds: rows.map((x) => x.orderId),
        dbOrderCount: rows.length,
        remainingKg: product?.quantityKg,
      });

      // Unkeyed POST does not deduplicate if post-commit delay caused caller timeout;
      // callers must send Idempotency-Key (enforced by CheckoutPanel).
      expect(rows).toHaveLength(2);
      expect(product?.quantityKg).toBe(90);
    } finally {
      (prisma as unknown as { $transaction: typeof prisma.$transaction }).$transaction = origTx;
      if (prevTimeout === undefined) delete process.env.SQLITE_QUEUE_TIMEOUT_MS;
      else process.env.SQLITE_QUEUE_TIMEOUT_MS = prevTimeout;
    }
  }, 15_000);

  it('4 real SQLite queue release: still-running timed-out tx does not cause P1008 on the next order', async () => {
    const pid1 = await makeProduct(100);
    const pid2 = await makeProduct(100);
    const origTx = prisma.$transaction.bind(prisma);
    let callIdx = 0;
    let secondTxErrCode: unknown = null;
    let secondTxErrMsg: string | null = null;
    let tx1Promise: Promise<unknown> | null = null;

    (prisma as unknown as { $transaction: typeof prisma.$transaction }).$transaction = (async (fn: any, opts?: any) => {
      const idx = ++callIdx;
      if (idx === 1) {
        // Hold SQLite's write lock inside an uncommitted interactive tx for 6000ms (> 5000ms busy_timeout)
        // before orderService hits the pre-commit signal.aborted check.
        const p = origTx(async (tx: any) => {
          const origNotifCreate = tx.notification.create.bind(tx.notification);
          tx.notification.create = async (...args: any[]) => {
            const res = await origNotifCreate(...args);
            await new Promise((r) => setTimeout(r, 6000));
            return res;
          };
          return fn(tx);
        }, opts);
        tx1Promise = p;
        return p;
      }
      try {
        return await origTx(fn, opts);
      } catch (e: any) {
        secondTxErrCode = e?.code ?? e?.name ?? 'UNKNOWN';
        secondTxErrMsg = String(e?.message ?? '');
        throw e;
      }
    }) as typeof prisma.$transaction;

    const prevTimeout = process.env.SQLITE_QUEUE_TIMEOUT_MS;
    const prevOrphanCap = process.env.SQLITE_QUEUE_ORPHAN_CAP_MS;
    process.env.SQLITE_QUEUE_TIMEOUT_MS = '80';
    process.env.SQLITE_QUEUE_ORPHAN_CAP_MS = '12000';
    try {
      const r1 = await request(app)
        .post('/api/orders')
        .set({ Authorization: `Bearer ${buyerTok}` })
        .send({
          items: [{ productId: pid1, quantity: 5, unit: 'KG' }],
          fulfilment: 'SINGLE',
          acknowledgeAboveReference: true,
        });
      expect(r1.status).toBe(503);
      expect(r1.body.code).toBe('BUSY_RETRY');

      // Now send Order #2 immediately while tx #1 is still holding the SQLite write lock in the background.
      process.env.SQLITE_QUEUE_TIMEOUT_MS = '15000';
      const tStart = Date.now();
      const r2 = await request(app)
        .post('/api/orders')
        .set({ Authorization: `Bearer ${buyerTok}` })
        .send({
          items: [{ productId: pid2, quantity: 5, unit: 'KG' }],
          fulfilment: 'SINGLE',
          acknowledgeAboveReference: true,
        });
      const r2ElapsedMs = Date.now() - tStart;

      await tx1Promise?.catch(() => undefined);
      const p1 = await prisma.product.findUnique({ where: { id: pid1 } });
      const p2 = await prisma.product.findUnique({ where: { id: pid2 } });

      console.log('[SQLite-4-orphan]', {
        order1Status: r1.status,
        order1Code: r1.body.code,
        order2Status: r2.status,
        order2Body: r2.status === 201 ? { orderId: r2.body.order.id } : r2.body,
        order2ElapsedMs: r2ElapsedMs,
        secondTxErrCode,
        secondTxErrMsg,
        p1RemainingKg: p1?.quantityKg,
        p2RemainingKg: p2?.quantityKg,
      });

      expect(secondTxErrCode).toBeNull();
      expect(r2.status).toBe(201);
      expect(p1?.quantityKg).toBe(100);
      expect(p2?.quantityKg).toBe(95);
    } finally {
      await tx1Promise?.catch(() => undefined);
      (prisma as unknown as { $transaction: typeof prisma.$transaction }).$transaction = origTx;
      if (prevTimeout === undefined) delete process.env.SQLITE_QUEUE_TIMEOUT_MS;
      else process.env.SQLITE_QUEUE_TIMEOUT_MS = prevTimeout;
      if (prevOrphanCap === undefined) delete process.env.SQLITE_QUEUE_ORPHAN_CAP_MS;
      else process.env.SQLITE_QUEUE_ORPHAN_CAP_MS = prevOrphanCap;
    }
  }, 25_000);
});
