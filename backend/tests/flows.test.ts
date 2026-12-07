import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { makeFakePrisma } from './helpers/fakePrisma';

const h = vi.hoisted(() => ({ prisma: {} as any }));
vi.mock('../src/lib/prisma', () => ({ prisma: h.prisma }));

import { createApp } from '../src/app';
import { signToken } from '../src/services/authService';
import { lockBatchTx } from '../src/services/batching';

const fake = makeFakePrisma();
Object.assign(h.prisma, fake);
const db = fake.__db as Record<string, any[]>;
const app = createApp();

let seq = 0;
function mkUser(role: string, name: string, profile?: Record<string, unknown>) {
  const id = `u${++seq}_${role.toLowerCase()}`;
  const user = { id, name, email: `${id}@secret.example`, mobile: `9${String(seq).padStart(9, '0')}`, role, isActive: true, passwordHash: 'x', createdAt: new Date() };
  db.user.push(user);
  if (profile) db[role === 'FARMER' ? 'farmerProfile' : 'buyerProfile'].push({ id: `p${id}`, userId: id, ...profile });
  return { user, token: signToken({ id, email: user.email, role, name }) };
}
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

function mkProduct(farmerId: string, over: Record<string, unknown> = {}) {
  const p = {
    id: `prod${++seq}`, farmerId, commodityId: 'c_onion', title: 'Onion test lot', unit: 'KG', price: 14, pricePaise: 1400,
    quantity: 500, quantityKg: 500, location: 'x', isDemo: false, isActive: true, createdAt: new Date(), ...over,
  };
  db.product.push(p);
  return p;
}

const PUNE_FARM = { district: 'Pune', state: 'Maharashtra', latitude: 18.4967, longitude: 73.9417 };
const NASHIK_FARM = { district: 'Nashik', state: 'Maharashtra', latitude: 20.0112, longitude: 73.7605 };
const PUNE_BUYER = { district: 'Pune', state: 'Maharashtra' }; // no coords: district-centroid fallback

beforeEach(() => {
  Object.values(db).forEach((a) => (a.length = 0));
  db.commodity.push({ id: 'c_onion', name: 'Onion', category: 'VEGETABLE', unit: 'Quintal' });
  db.referencePrice.push({ id: 'r1', commodityId: 'c_onion', state: null, district: null, pricePerKgPaise: 7000, source: 'demo-assumption', isDemo: true, observedAt: new Date() });
});

describe('P0 2.2 order quantity, stock and price', () => {
  it('rejects 0 and negative with 400 INVALID_QUANTITY, above-stock with 409 OUT_OF_STOCK, without touching stock', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM); const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    const p = mkProduct(f.user.id);
    for (const q of [0, -5]) {
      const r = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: q, unit: 'KG' }], fulfilment: 'BATCH' });
      expect(r.status, `qty ${q}`).toBe(400);
      expect(r.body.code).toBe('INVALID_QUANTITY');
    }
    for (const q of [500.5, 1000]) {
      const r = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: q, unit: 'KG' }], fulfilment: 'BATCH' });
      expect(r.status, `qty ${q}`).toBe(409);
      expect(r.body.code).toBe('OUT_OF_STOCK');
      expect(r.body.error).toBe('Only 500 kg left');
    }
    const bad = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 'abc', unit: 'KG' }] });
    expect(bad.status).toBe(400);
    expect(db.product[0].quantityKg).toBe(500);
    expect(db.order).toHaveLength(0);
  });

  it('unsupported unit rejected; decimals allowed for kg; 5 kg of a quintal-priced listing works', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM); const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    const q = mkProduct(f.user.id, { unit: 'Quintal', price: 1400, pricePaise: 140000, quantity: 5, quantityKg: 500 });
    const wrong = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: q.id, quantity: 1, unit: 'Bushel' }], fulfilment: 'BATCH' });
    expect(wrong.status).toBe(400);
    const ok = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: q.id, quantity: 2.5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(ok.status).toBe(201);
    expect(ok.body.order.quantityKg).toBe(2.5);
    expect(db.product[0].quantityKg).toBe(497.5);
    expect(db.product[0].quantity).toBeCloseTo(4.975, 3);
  });

  it('ignores client supplied price / total; price comes from the product', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM); const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    const p = mkProduct(f.user.id);
    const r = await request(app).post('/api/orders').set(auth(b.token)).send({
      items: [{ productId: p.id, quantity: 5, unit: 'KG', price: 1, pricePaise: 1 }], fulfilment: 'BATCH', totalAmount: 1, totalPaise: 1,
    });
    expect(r.status).toBe(201);
    expect(r.body.order.items[0].pricePaise).toBe(1400);
    expect(r.body.order.farmTotalPaise).toBe(7000);
    expect(r.body.order.totalPaise).toBeGreaterThan(7000);
    expect(r.body.order.landed.breakdown.farmPaise).toBe(7000);
  });

  it('two buyers racing for the last stock cannot oversell; losing order leaves no trace', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM);
    const a = mkUser('BUYER', 'A', PUNE_BUYER); const b = mkUser('BUYER', 'B', PUNE_BUYER);
    const p = mkProduct(f.user.id, { quantity: 10, quantityKg: 10 });
    const body = { items: [{ productId: p.id, quantity: 6, unit: 'KG' }], fulfilment: 'BATCH' };
    const [r1, r2] = await Promise.all([
      request(app).post('/api/orders').set(auth(a.token)).send(body),
      request(app).post('/api/orders').set(auth(b.token)).send(body),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.code).toBe('OUT_OF_STOCK');
    expect(loser.body.error).toBe('Only 4 kg left');
    expect(db.product[0].quantityKg).toBe(4);
    expect(db.order).toHaveLength(1);
    expect(db.batch[0].totalKg).toBe(6);
  });

  it('batch join race (P2002 on batch.create) retries once outside tx and joins the competing OPEN batch', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM);
    const a = mkUser('BUYER', 'Buyer A', PUNE_BUYER);
    const b = mkUser('BUYER', 'Buyer B', PUNE_BUYER);
    const p = mkProduct(f.user.id, { quantity: 100, quantityKg: 100 });

    const origBatchCreate = h.prisma.batch.create;
    let injected = false;
    h.prisma.batch.create = async (args: any) => {
      if (!injected) {
        injected = true;
        // Throw P2002 as if a concurrent transaction grabbed the openSlot first.
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      }
      return origBatchCreate(args);
    };

    const origTx = h.prisma.$transaction;
    let firstTx = true;
    h.prisma.$transaction = async (fn: any, opts?: any) => {
      try {
        return await origTx(fn, opts);
      } catch (e: any) {
        if (firstTx && e?.code === 'P2002') {
          firstTx = false;
          // After rollback of our losing tx, the competing buyer's OPEN batch is visible in DB.
          db.batch.push({
            id: 'competing_batch_1',
            commodityId: p.commodityId,
            farmerId: f.user.id,
            clusterKey: 'maharashtra|pune',
            clusterLabel: 'Pune, Maharashtra',
            status: 'OPEN',
            openSlot: 'OPEN',
            minKg: 100,
            totalKg: 5,
            cutoffAt: new Date(Date.now() + 3600_000),
            distanceKm: 15,
            isDemo: false,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
        throw e;
      }
    };

    try {
      const r = await request(app).post('/api/orders').set(auth(b.token)).send({
        items: [{ productId: p.id, quantity: 5, unit: 'KG' }],
        fulfilment: 'BATCH',
      });
      expect(r.status).toBe(201);
      expect(r.body.order.batchId).toBe('competing_batch_1');
      expect(db.batch).toHaveLength(1);
      expect(db.batch[0].totalKg).toBe(10);
      expect(db.product[0].quantityKg).toBe(95);
      expect(db.order).toHaveLength(1);
      void a;
    } finally {
      h.prisma.batch.create = origBatchCreate;
      h.prisma.$transaction = origTx;
    }
  });

  it('batch join race returns 409 CONFLICT_RETRY when P2002 persists on retry and maps P2028 timeout to 503 BUSY_RETRY', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM);
    const b = mkUser('BUYER', 'Buyer B', PUNE_BUYER);
    const p = mkProduct(f.user.id, { quantity: 100, quantityKg: 100 });

    const origBatchCreate = h.prisma.batch.create;
    h.prisma.batch.create = async () => {
      throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    };
    try {
      const conflict = await request(app).post('/api/orders').set(auth(b.token)).send({
        items: [{ productId: p.id, quantity: 5, unit: 'KG' }],
        fulfilment: 'BATCH',
      });
      expect(conflict.status).toBe(409);
      expect(conflict.body.code).toBe('CONFLICT_RETRY');
      expect(db.product[0].quantityKg).toBe(100);
      expect(db.order).toHaveLength(0);
    } finally {
      h.prisma.batch.create = origBatchCreate;
    }

    const origTx = h.prisma.$transaction;
    h.prisma.$transaction = async () => {
      throw Object.assign(new Error('Transaction already closed: A query cannot be executed on an expired transaction. The timeout for this transaction was 5000 ms'), { code: 'P2028' });
    };
    try {
      const busy = await request(app).post('/api/orders').set(auth(b.token)).send({
        items: [{ productId: p.id, quantity: 5, unit: 'KG' }],
        fulfilment: 'BATCH',
      });
      expect(busy.status).toBe(503);
      expect(busy.body.code).toBe('BUSY_RETRY');
      expect(db.product[0].quantityKg).toBe(100);
    } finally {
      h.prisma.$transaction = origTx;
    }

    h.prisma.$transaction = async () => {
      throw Object.assign(
        new Error('Operations timed out after `N/A`. Context: The database failed to respond to a query within the configured timeout — see https://pris.ly/d/sqlite-connector for more details.'),
        { code: 'P1008', name: 'PrismaClientKnownRequestError' }
      );
    };
    const prevDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'file:/tmp/test.db';
    try {
      const busyP1008 = await request(app).post('/api/orders').set(auth(b.token)).send({
        items: [{ productId: p.id, quantity: 5, unit: 'KG' }],
        fulfilment: 'BATCH',
      });
      expect(busyP1008.status).toBe(503);
      expect(busyP1008.body.code).toBe('BUSY_RETRY');

      // Queue tail must recover cleanly after a failure on SQLite mode.
      h.prisma.$transaction = origTx;
      const afterErr = await request(app).post('/api/orders').set(auth(b.token)).send({
        items: [{ productId: p.id, quantity: 5, unit: 'KG' }],
        fulfilment: 'BATCH',
      });
      expect(afterErr.status).toBe(201);
      expect(db.product[0].quantityKg).toBe(95);
    } finally {
      h.prisma.$transaction = origTx;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
    }
  });

  it('a hanging createOrder on SQLite times out with 503 BUSY_RETRY and does not block the next order', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM);
    const b = mkUser('BUYER', 'Buyer B', PUNE_BUYER);
    const p = mkProduct(f.user.id, { quantity: 100, quantityKg: 100 });

    const origTx = h.prisma.$transaction;
    let first = true;
    h.prisma.$transaction = (fn: any, opts?: any) => {
      if (first) {
        first = false;
        return new Promise(() => {}); // Never settles
      }
      return origTx(fn, opts);
    };

    const prevDbUrl = process.env.DATABASE_URL;
    const prevQueueTimeout = process.env.SQLITE_QUEUE_TIMEOUT_MS;
    const prevOrphanCap = process.env.SQLITE_QUEUE_ORPHAN_CAP_MS;
    process.env.DATABASE_URL = 'file:/tmp/test.db';
    process.env.SQLITE_QUEUE_TIMEOUT_MS = '60';
    process.env.SQLITE_QUEUE_ORPHAN_CAP_MS = '100';
    try {
      const hung = await request(app).post('/api/orders').set(auth(b.token)).send({
        items: [{ productId: p.id, quantity: 5, unit: 'KG' }],
        fulfilment: 'BATCH',
      });
      // Send nextOrder right after hung times out at 60ms (while orphan cap holds queue until ~160ms).
      process.env.SQLITE_QUEUE_TIMEOUT_MS = '500';
      const nextOrder = await request(app).post('/api/orders').set(auth(b.token)).send({
        items: [{ productId: p.id, quantity: 5, unit: 'KG' }],
        fulfilment: 'BATCH',
      });
      expect(hung.status).toBe(503);
      expect(hung.body.code).toBe('BUSY_RETRY');
      expect(nextOrder.status).toBe(201);
      expect(db.product[0].quantityKg).toBe(95);
      expect(db.order).toHaveLength(1);
    } finally {
      h.prisma.$transaction = origTx;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevQueueTimeout === undefined) delete process.env.SQLITE_QUEUE_TIMEOUT_MS;
      else process.env.SQLITE_QUEUE_TIMEOUT_MS = prevQueueTimeout;
      if (prevOrphanCap === undefined) delete process.env.SQLITE_QUEUE_ORPHAN_CAP_MS;
      else process.env.SQLITE_QUEUE_ORPHAN_CAP_MS = prevOrphanCap;
    }
  });

  it('when $transaction commits after SQLITE_QUEUE_TIMEOUT_MS fires, retrying the 503 with the same Idempotency-Key is safe (no double order)', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM);
    const b = mkUser('BUYER', 'Buyer B', PUNE_BUYER);
    const p = mkProduct(f.user.id, { quantity: 100, quantityKg: 100 });

    const origTx = h.prisma.$transaction;
    let first = true;
    h.prisma.$transaction = async (fn: any, opts?: any) => {
      if (first) {
        first = false;
        const committed = await origTx(fn, opts);
        // Resolve after the 60ms queue timeout has already rejected the HTTP caller with 503.
        await new Promise((r) => setTimeout(r, 140));
        return committed;
      }
      return origTx(fn, opts);
    };

    const prevDbUrl = process.env.DATABASE_URL;
    const prevQueueTimeout = process.env.SQLITE_QUEUE_TIMEOUT_MS;
    process.env.DATABASE_URL = 'file:/tmp/test.db';
    process.env.SQLITE_QUEUE_TIMEOUT_MS = '60';
    try {
      const payload = { items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' };
      const key = 'late-commit-idem-key-1';
      const firstResp = await request(app)
        .post('/api/orders')
        .set({ ...auth(b.token), 'Idempotency-Key': key })
        .send(payload);
      expect(firstResp.status).toBe(503);
      expect(firstResp.body.code).toBe('BUSY_RETRY');

      // Retry immediately while tx #1 is still settling (with normal retry timeout budget)
      process.env.SQLITE_QUEUE_TIMEOUT_MS = '500';
      const immediateRetry = await request(app)
        .post('/api/orders')
        .set({ ...auth(b.token), 'Idempotency-Key': key })
        .send(payload);
      expect(immediateRetry.status).toBe(201);

      // Retry again after tx #1 has settled/committed
      await new Promise((r) => setTimeout(r, 40));
      const postSettleRetry = await request(app)
        .post('/api/orders')
        .set({ ...auth(b.token), 'Idempotency-Key': key })
        .send(payload);
      expect(postSettleRetry.status).toBe(201);

      expect(db.order).toHaveLength(1);
      expect(db.product[0].quantityKg).toBe(95);
      expect(immediateRetry.body.order.id).toBe(db.order[0].id);
      expect(postSettleRetry.body.order.id).toBe(db.order[0].id);
    } finally {
      h.prisma.$transaction = origTx;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevQueueTimeout === undefined) delete process.env.SQLITE_QUEUE_TIMEOUT_MS;
      else process.env.SQLITE_QUEUE_TIMEOUT_MS = prevQueueTimeout;
    }
  });

  it('a failed order rolls back the stock decrement (transaction)', async () => {
    const f = mkUser('FARMER', 'Farmer N', NASHIK_FARM); const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    const p = mkProduct(f.user.id);
    const r = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'SINGLE' });
    expect(r.status).toBe(409);
    expect(db.product[0].quantityKg).toBe(500);
  });
});

describe('6.4 checkout decision and server-side landed price', () => {
  it('single parcel from a distant farmer is NOT auto-confirmed; needs explicit acknowledgement and is flagged', async () => {
    const f = mkUser('FARMER', 'Farmer N', NASHIK_FARM); const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    const p = mkProduct(f.user.id);
    const blocked = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'SINGLE' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('REQUIRES_ACKNOWLEDGEMENT');
    expect(blocked.body.landed.decision).toBe('DO_NOT_AUTO_CONFIRM');
    expect(db.order).toHaveLength(0);
    const ok = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'SINGLE', acknowledgeAboveReference: true });
    expect(ok.status).toBe(201);
    expect(ok.body.order.acknowledgedAboveReference).toBe(true);
    expect(ok.body.order.decision).toBe('DO_NOT_AUTO_CONFIRM');
    expect(ok.body.order.landed.assumptions.truckRatePerKmRupees).toBe(27);
  });

  it('buyer without a location cannot get a landed price (422), nothing is invented', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM); const b = mkUser('BUYER', 'No Location');
    const p = mkProduct(f.user.id);
    const r = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(r.status).toBe(422);
  });

  it('POST /orders/quote returns breakdown, decision and cheaper alternatives', async () => {
    const far = mkUser('FARMER', 'Far', NASHIK_FARM); const near = mkUser('FARMER', 'Near', PUNE_FARM);
    const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    const pFar = mkProduct(far.user.id, { price: 12, pricePaise: 1200 });
    mkProduct(near.user.id, { price: 15, pricePaise: 1500 });
    const r = await request(app).post('/api/orders/quote').set(auth(b.token)).send({ productId: pFar.id, quantity: 5, unit: 'KG', fulfilment: 'SINGLE' });
    expect(r.status).toBe(200);
    expect(r.body.requiresAcknowledgement).toBe(true);
    const bd = r.body.landed.breakdown;
    expect(bd.farmPaise + bd.transportPaise + bd.packagingPaise + bd.lastMilePaise + bd.platformFeePaise + bd.spoilagePaise + bd.paymentPaise).toBe(bd.totalPaise);
    const types = r.body.alternatives.map((a: any) => a.type);
    expect(types).toContain('COMMUNITY_DROP');
    expect(types).toContain('WAIT_FOR_BATCH');
    expect(types).toContain('NEARER_FARMER');
  });
});

describe('6.3 cluster sourcing ranks by landed cost, not sticker price', () => {
  it('cheapest sticker price is not the cheapest landed price', async () => {
    const far = mkUser('FARMER', 'Far Cheap', NASHIK_FARM); const near = mkUser('FARMER', 'Near', PUNE_FARM);
    const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    mkProduct(far.user.id, { price: 12, pricePaise: 1200, title: 'far' });
    mkProduct(near.user.id, { price: 15, pricePaise: 1500, title: 'near' });
    const r = await request(app).get('/api/marketplace/offers').set(auth(b.token)).query({ commodityId: 'c_onion', qtyKg: 5, fulfilment: 'SINGLE', radiusKm: 300 });
    expect(r.status).toBe(200);
    expect(r.body.offers.map((o: any) => o.title)).toEqual(['near', 'far']);
    expect(r.body.offers[0].stickerRank).toBe(2);
    expect(r.body.offers[1].stickerRank).toBe(1);
    expect(r.body.nearestCheapest.title).toBe('near');
    expect(r.body.offers[0].landed.breakdown.totalPaise).toBeLessThan(r.body.offers[1].landed.breakdown.totalPaise);
    expect(JSON.stringify(r.body)).not.toMatch(/latitude|longitude/); // no farm coordinates leak
  });

  it('radius filter and location requirement', async () => {
    const far = mkUser('FARMER', 'Far', NASHIK_FARM);
    mkProduct(far.user.id);
    const r = await request(app).get('/api/marketplace/offers').query({ commodityId: 'c_onion', qtyKg: 5, state: 'Maharashtra', district: 'Pune', radiusKm: 50 });
    expect(r.status).toBe(200);
    expect(r.body.offers).toHaveLength(0);
    expect(r.body.excluded.outsideRadius).toBe(1);
    const none = await request(app).get('/api/marketplace/offers').query({ commodityId: 'c_onion', qtyKg: 5 });
    expect(none.status).toBe(400);
    expect(none.body.code).toBe('LOCATION_REQUIRED');
  });

  it('when no single farmer has enough stock, an informational split is returned', async () => {
    const a = mkUser('FARMER', 'A', PUNE_FARM); const c = mkUser('FARMER', 'C', NASHIK_FARM);
    mkProduct(a.user.id, { quantity: 100, quantityKg: 100 }); mkProduct(c.user.id, { quantity: 80, quantityKg: 80 });
    const r = await request(app).get('/api/marketplace/offers').query({ commodityId: 'c_onion', qtyKg: 150, state: 'Maharashtra', district: 'Pune', fulfilment: 'SINGLE', radiusKm: 300 });
    expect(r.body.offers).toHaveLength(0);
    expect(r.body.split.feasible).toBe(true);
    expect(r.body.split.parts.reduce((s: number, p: any) => s + p.kg, 0)).toBe(150);
    expect(r.body.split.note).toMatch(/one order per farmer/);
  });
});

describe('6.5 bulk batch aggregation: 20 orders x 5 kg', () => {
  it('batch locks at 100 kg, transport split sums exactly, stock and cancel rules hold', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM);
    const p = mkProduct(f.user.id);
    const buyers = Array.from({ length: 20 }, (_, i) => mkUser('BUYER', `Buyer ${i + 1}`, PUNE_BUYER));
    const ids: string[] = [];
    for (let i = 0; i < 19; i++) {
      const r = await request(app).post('/api/orders').set(auth(buyers[i].token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(['PROCEED', 'OFFER_ALTERNATIVES']).toContain(r.body.order.decision);
      ids.push(r.body.order.id);
    }
    expect(db.batch).toHaveLength(1);
    expect(db.batch[0].status).toBe('OPEN');
    expect(db.batch[0].totalKg).toBe(95);

    // Buyer cancels while OPEN: stock returns and batch shrinks
    const c = await request(app).patch(`/api/orders/${ids[0]}/status`).set(auth(buyers[0].token)).send({ status: 'CANCELLED' });
    expect(c.status).toBe(200);
    expect(db.product[0].quantityKg).toBe(500 - 90);
    expect(db.batch[0].totalKg).toBe(90);

    // 6 more buyers (incl. the one who cancelled) -> reach 100 kg
    const more = [buyers[0], buyers[19]];
    const extra = Array.from({ length: 0 });
    void extra;
    const r20 = await request(app).post('/api/orders').set(auth(more[1].token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(r20.status).toBe(201);
    const r21 = await request(app).post('/api/orders').set(auth(more[0].token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(r21.status).toBe(201);

    const batch = db.batch[0];
    expect(batch.totalKg).toBe(100);
    expect(batch.status).toBe('LOCKED');
    expect(batch.openSlot).toBeNull();
    expect(batch.dispatchWindowStart).toBeInstanceOf(Date);

    const live = db.order.filter((o) => o.batchId === batch.id && o.status !== 'CANCELLED');
    expect(live).toHaveLength(20);
    const shareSum = live.reduce((s, o) => s + o.transportSharePaise, 0);
    expect(shareSum).toBe(batch.transportTotalPaise);
    expect(new Set(live.map((o) => o.transportSharePaise)).size).toBe(1);
    for (const o of live) {
      const l = JSON.parse(o.landedBreakdown);
      expect(l.final).toBe(true);
      expect(l.breakdown.transportPaise).toBe(o.transportSharePaise);
      expect(o.totalPaise).toBe(l.breakdown.totalPaise);
    }

    // A buyer cannot cancel out of a LOCKED batch; the farmer can, and the split is redone over the remaining kg
    const locked = await request(app).patch(`/api/orders/${live[1].id}/status`).set(auth(buyers[2].token)).send({ status: 'CANCELLED' });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('BATCH_LOCKED');
    const fc = await request(app).patch(`/api/orders/${live[1].id}/status`).set(auth(f.token)).send({ status: 'CANCELLED' });
    expect(fc.status).toBe(200);
    const after = db.order.filter((o) => o.batchId === batch.id && o.status !== 'CANCELLED');
    expect(after).toHaveLength(19);
    expect(after.reduce((s, o) => s + o.transportSharePaise, 0)).toBe(db.batch[0].transportTotalPaise);
    expect(db.batch[0].totalKg).toBe(95);

    // New order starts a fresh OPEN batch (only one OPEN per commodity/farmer/cluster)
    const nb = await request(app).post('/api/orders').set(auth(buyers[3].token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(nb.status).toBe(201);
    expect(db.batch).toHaveLength(2);
    expect(db.batch.filter((x) => x.status === 'OPEN')).toHaveLength(1);
  });

  it('lockBatchTx: 20 x 5 kg shares sum to the haul total for 15 km (Rs 810 -> Rs 40.50 each)', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM);
    const batch = { id: 'b1', commodityId: 'c_onion', farmerId: f.user.id, clusterKey: 'k', status: 'OPEN', openSlot: 'OPEN', totalKg: 100, minKg: 100, distanceKm: 15, cutoffAt: new Date() };
    db.batch.push(batch);
    for (let i = 0; i < 20; i++) {
      const bd = { farmPaise: 7000, transportPaise: 4050, packagingPaise: 1000, lastMilePaise: 6000, platformFeePaise: 1000, spoilagePaise: 210, paymentPaise: 400, totalPaise: 19660 };
      db.order.push({ id: `o${i}`, batchId: 'b1', quantityKg: 5, status: 'PENDING', createdAt: new Date(Date.now() + i), referencePricePerKgPaise: 7000, landedBreakdown: JSON.stringify({ breakdown: bd, assumptions: { paymentPct: 2 } }) });
    }
    const r = await h.prisma.$transaction((tx: any) => lockBatchTx(tx, 'b1'));
    expect(r.transportTotalPaise).toBe(81000);
    expect(r.shares).toHaveLength(20);
    expect(r.shares.reduce((a: number, b: number) => a + b, 0)).toBe(81000);
    expect(new Set(r.shares)).toEqual(new Set([4050]));
    expect(db.batch[0].status).toBe('LOCKED');
  });

  it('cutoff passing locks the batch lazily (GET /orders) even below minKg', async () => {
    const f = mkUser('FARMER', 'Farmer P', PUNE_FARM); const b = mkUser('BUYER', 'Buyer', PUNE_BUYER);
    const p = mkProduct(f.user.id);
    const r = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(r.status).toBe(201);
    db.batch[0].cutoffAt = new Date(Date.now() - 1000);
    await request(app).get('/api/orders').set(auth(b.token));
    expect(db.batch[0].status).toBe('LOCKED');
    expect(db.order[0].transportSharePaise).toBe(db.batch[0].transportTotalPaise);
  });
});

describe('P0 2.1 order state machine over HTTP', () => {
  function plainOrder(farmerId: string, buyerId: string, status = 'PENDING', extra: Record<string, unknown> = {}) {
    const o = { id: `ord${++seq}`, farmerId, buyerId, status, totalAmount: 100, createdAt: new Date(), quantityKg: null, ...extra };
    db.order.push(o);
    return o;
  }
  it('legal path, then 409 for illegal moves, 403 for wrong role/owner', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM); const f2 = mkUser('FARMER', 'F2', PUNE_FARM);
    const b = mkUser('BUYER', 'B', PUNE_BUYER); const admin = mkUser('ADMIN', 'Admin');
    const o = plainOrder(f.user.id, b.user.id);
    const set = (tok: string, status: string) => request(app).patch(`/api/orders/${o.id}/status`).set(auth(tok)).send({ status });

    expect((await set(f.token, 'READY')).status).toBe(409);
    expect((await set(f.token, 'PROCESSING')).status).toBe(409);
    expect((await set(f.token, 'COMPLETED')).status).toBe(409);
    expect((await set(f2.token, 'ACCEPTED')).status).toBe(403);
    expect((await set(b.token, 'ACCEPTED')).status).toBe(403);
    expect((await set(f.token, 'BOGUS')).status).toBe(400);
    expect((await set(f.token, 'ACCEPTED')).status).toBe(200);
    expect((await set(f.token, 'ACCEPTED')).status).toBe(409);
    expect((await set(f.token, 'PROCESSING')).status).toBe(200);
    expect((await set(b.token, 'CANCELLED')).status).toBe(409); // buyer cannot cancel once PROCESSING
    expect((await set(f.token, 'READY')).status).toBe(200);
    expect((await set(f.token, 'COMPLETED')).status).toBe(403); // farmers cannot complete
    expect((await set(admin.token, 'COMPLETED')).status).toBe(200);
    expect((await set(admin.token, 'ACCEPTED')).status).toBe(409);
    expect(db.order.find((x) => x.id === o.id).status).toBe('COMPLETED');
    expect(db.notification.length).toBeGreaterThan(0);
  });

  it('cancelling a normal order returns stock', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM); const b = mkUser('BUYER', 'B', PUNE_BUYER);
    const p = mkProduct(f.user.id);
    const r = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 7.5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(db.product[0].quantityKg).toBe(492.5);
    await request(app).patch(`/api/orders/${r.body.order.id}/status`).set(auth(b.token)).send({ status: 'CANCELLED' });
    expect(db.product[0].quantityKg).toBe(500);
    expect(db.product[0].quantity).toBe(500);
  });

  it('batch orders cannot be PROCESSING before the batch locks', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM); const b = mkUser('BUYER', 'B', PUNE_BUYER);
    const p = mkProduct(f.user.id);
    const r = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    const id = r.body.order.id;
    expect((await request(app).patch(`/api/orders/${id}/status`).set(auth(f.token)).send({ status: 'ACCEPTED' })).status).toBe(200);
    const pr = await request(app).patch(`/api/orders/${id}/status`).set(auth(f.token)).send({ status: 'PROCESSING' });
    expect(pr.status).toBe(409);
    expect(pr.body.code).toBe('BATCH_OPEN');
  });
});

describe('P1 3.3 privacy', () => {
  it('contact details only after ACCEPTED; never email; lists never include contact info', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM); const b = mkUser('BUYER', 'B', PUNE_BUYER);
    const o = { id: 'ordP', farmerId: f.user.id, buyerId: b.user.id, status: 'PENDING', totalAmount: 1, createdAt: new Date() };
    db.order.push(o);
    let r = await request(app).get('/api/orders/ordP').set(auth(b.token));
    expect(r.status).toBe(200);
    expect(r.body.order.farmer.mobile).toBeUndefined();
    expect(r.body.order.buyer.mobile).toBe(b.user.mobile); // own number is fine
    expect(JSON.stringify(r.body)).not.toContain('@secret.example');
    r = await request(app).get('/api/orders/ordP').set(auth(f.token));
    expect(r.body.order.buyer.mobile).toBeUndefined();
    o.status = 'ACCEPTED';
    r = await request(app).get('/api/orders/ordP').set(auth(f.token));
    expect(r.body.order.buyer.mobile).toBe(b.user.mobile);
    expect(r.body.order.contactVisible).toBe(true);
    const list = await request(app).get('/api/orders').set(auth(f.token));
    expect(JSON.stringify(list.body)).not.toContain('@secret.example');
    expect(JSON.stringify(list.body)).not.toContain(b.user.mobile);
    const stranger = mkUser('BUYER', 'S', PUNE_BUYER);
    expect((await request(app).get('/api/orders/ordP').set(auth(stranger.token))).status).toBe(403);
  });
});

describe('P0 2.4 / 2.5 marketplace filters and mass assignment', () => {
  it('farmerOnly=true returns only the signed-in farmer products; anonymous gets 401; default lists all', async () => {
    const a = mkUser('FARMER', 'A', PUNE_FARM); const c = mkUser('FARMER', 'C', NASHIK_FARM);
    mkProduct(a.user.id, { title: 'A one' }); mkProduct(a.user.id, { title: 'A two' }); mkProduct(c.user.id, { title: 'C one' });
    const mine = await request(app).get('/api/marketplace/products?farmerOnly=true').set(auth(a.token));
    expect(mine.status).toBe(200);
    expect(mine.body.data.map((p: any) => p.title).sort()).toEqual(['A one', 'A two']);
    expect((await request(app).get('/api/marketplace/products?farmerOnly=true')).status).toBe(401);
    expect((await request(app).get('/api/marketplace/products')).body.data).toHaveLength(3);
  });

  it('PATCH ignores farmerId, isDemo, commodityId; whitelisted fields apply and stay in sync', async () => {
    const a = mkUser('FARMER', 'A', PUNE_FARM); const evil = mkUser('FARMER', 'Evil', NASHIK_FARM);
    const p = mkProduct(a.user.id, { unit: 'Quintal', price: 1400, pricePaise: 140000, quantity: 5, quantityKg: 500 });
    const r = await request(app).patch(`/api/marketplace/products/${p.id}`).set(auth(a.token))
      .send({ title: 'Renamed lot', farmerId: evil.user.id, isDemo: true, commodityId: 'other', price: 1500, quantity: 4 });
    expect(r.status).toBe(200);
    const row = db.product.find((x) => x.id === p.id);
    expect(row.farmerId).toBe(a.user.id);
    expect(row.isDemo).toBe(false);
    expect(row.commodityId).toBe('c_onion');
    expect(row.title).toBe('Renamed lot');
    expect(row.pricePaise).toBe(150000);
    expect(row.quantityKg).toBe(400);
    expect((await request(app).patch(`/api/marketplace/products/${p.id}`).set(auth(evil.token)).send({ title: 'Hijack' })).status).toBe(403);
    const onlyForbidden = await request(app).patch(`/api/marketplace/products/${p.id}`).set(auth(a.token)).send({ farmerId: evil.user.id, isDemo: true });
    expect(onlyForbidden.status).toBe(400);
    expect((await request(app).patch(`/api/marketplace/products/${p.id}`).set(auth(a.token)).send({ price: -4 })).status).toBe(400);
  });

  it('POST /products ignores isDemo/farmerId from the client and sets paise + kg', async () => {
    const a = mkUser('FARMER', 'A', PUNE_FARM);
    const r = await request(app).post('/api/marketplace/products').set(auth(a.token))
      .send({ commodityId: 'c_onion', title: 'My onions', quantity: 500, unit: 'kg', price: 14, location: 'Pune', isDemo: true, farmerId: 'someone' });
    expect(r.status).toBe(201);
    const row = db.product[0];
    expect(row.isDemo).toBe(false);
    expect(row.farmerId).toBe(a.user.id);
    expect(row.unit).toBe('KG');
    expect(row.pricePaise).toBe(1400);
    expect(row.quantityKg).toBe(500);
  });
});

describe('P0 2.3 price comparison with unit conversion and local market', () => {
  const mkMandi = (state: string, district: string, name: string, modal: number, source = 'demo-seed', date = new Date()) =>
    db.marketPrice.push({ id: `mp${++seq}`, commodityId: 'c_onion', modalPrice: modal, unit: 'Quintal', priceDate: date, source, market: { id: `m${seq}`, name, state, district } });

  it('KG listing vs quintal mandi price compares per kg and prefers the local market; shows name, date and demo flag', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM);
    const p = mkProduct(f.user.id);
    mkMandi('Delhi', 'North West Delhi', 'Azadpur Mandi', 2000, 'demo-seed', new Date('2026-11-24'));
    mkMandi('Maharashtra', 'Pune', 'APMC Market Pune', 1200, 'demo-seed', new Date('2026-11-20'));
    const r = await request(app).get(`/api/marketplace/products/${p.id}`);
    const c = r.body.priceComparison;
    expect(c.comparable).toBe(true);
    expect(c.mandi.marketName).toBe('APMC Market Pune');
    expect(c.matchedBy).toBe('district');
    expect(c.listingPricePerKg).toBe(14);
    expect(c.referencePricePerKg).toBe(12);
    expect(c.diffPct).toBeCloseTo(16.7, 1);
    expect(c.mandi.isDemo).toBe(true);
    expect(c.mandi.priceDate).toBeDefined();
  });

  it('falls back to another state (flagged not local) and Dozen listings are "not comparable"', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM);
    const p = mkProduct(f.user.id);
    const d = mkProduct(f.user.id, { unit: 'Dozen', price: 60, pricePaise: 6000, quantity: 10, quantityKg: null });
    mkMandi('Delhi', 'North West Delhi', 'Azadpur Mandi', 1200);
    const r = await request(app).get(`/api/marketplace/products/${p.id}`);
    expect(r.body.priceComparison.isLocal).toBe(false);
    const rd = await request(app).get(`/api/marketplace/products/${d.id}`);
    expect(rd.body.priceComparison.comparable).toBe(false);
    expect(rd.body.priceComparison.diffPct).toBeNull();
  });
});

describe('P0 2.6 reviews', () => {
  it('only after COMPLETED, only participants, rating 1-5, once per reviewer; rating shows on farmer page', async () => {
    const f = mkUser('FARMER', 'Farmer F', PUNE_FARM); const b = mkUser('BUYER', 'Buyer B', PUNE_BUYER); const x = mkUser('BUYER', 'X', PUNE_BUYER);
    const o = { id: 'ordR', farmerId: f.user.id, buyerId: b.user.id, status: 'READY', totalAmount: 1, createdAt: new Date() };
    db.order.push(o);
    const post = (tok: string, body: object) => request(app).post('/api/reviews').set(auth(tok)).send(body);
    expect((await post(b.token, { orderId: 'ordR', rating: 5 })).status).toBe(409);
    o.status = 'COMPLETED';
    expect((await post(x.token, { orderId: 'ordR', rating: 5 })).status).toBe(403);
    expect((await post(b.token, { orderId: 'ordR', rating: 0 })).status).toBe(400);
    expect((await post(b.token, { orderId: 'ordR', rating: 6 })).status).toBe(400);
    expect((await post(b.token, { orderId: 'ordR', rating: 4.5 })).status).toBe(400);
    expect((await post(b.token, { orderId: 'ordR', rating: 4, comment: 'Good onions' })).status).toBe(201);
    expect((await post(b.token, { orderId: 'ordR', rating: 5 })).status).toBe(409);
    expect((await post(f.token, { orderId: 'ordR', rating: 5 })).status).toBe(201);
    expect(db.review.find((r) => r.reviewerId === b.user.id).revieweeId).toBe(f.user.id);
    const page = await request(app).get(`/api/marketplace/farmers/${f.user.id}`);
    expect(page.body.rating).toEqual({ avg: 4, count: 1 });
    expect(page.body.reviews[0].reviewer.name).toBe('Buyer');
    expect(JSON.stringify(page.body)).not.toContain('@secret.example');
    expect(JSON.stringify(page.body)).not.toMatch(/latitude|mobile/);
  });
});

describe('P1 security and ops', () => {
  it('a database error inside an async route returns 500 instead of hanging the request', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM);
    const orig = h.prisma.order.findMany;
    h.prisma.order.findMany = async () => { throw new Error('db exploded'); };
    const r = await request(app).get('/api/orders').set(auth(f.token));
    h.prisma.order.findMany = orig;
    expect(r.status).toBe(500);
    expect(r.body.error).toBe('Internal server error');
  });

  it('health reports DB connectivity (200 ok / 503 degraded)', async () => {
    const ok = await request(app).get('/health');
    expect(ok.status).toBe(200);
    expect(ok.body.db.ok).toBe(true);
    const orig = h.prisma.$queryRaw;
    h.prisma.$queryRaw = async () => { throw new Error('db down'); };
    const bad = await request(app).get('/api/health');
    h.prisma.$queryRaw = orig;
    expect(bad.status).toBe(503);
    expect(bad.body.status).toBe('degraded');
    expect(bad.body.db.ok).toBe(false);
  });

  it('login and register are rate limited', async () => {
    const limited = createApp({ ...process.env, AUTH_RATE_LIMIT_MAX: '3' } as NodeJS.ProcessEnv);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await request(limited).post('/api/auth/login').send({ email: 'a@b.co', password: 'nope' })).status);
    expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
    expect(codes.slice(3)).toEqual([429, 429]);
    expect((await request(limited).post('/api/auth/register').send({})).status).toBe(429);
  });

  it('sets security headers (helmet) and honours CORS_ORIGINS', async () => {
    const withCors = createApp({ ...process.env, CORS_ORIGINS: 'https://kisanconnect-app.vercel.app' } as NodeJS.ProcessEnv);
    const r = await request(withCors).get('/health').set('Origin', 'https://kisanconnect-app.vercel.app');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['access-control-allow-origin']).toBe('https://kisanconnect-app.vercel.app');
    const other = await request(withCors).get('/health').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects tokens for inactive users and missing tokens', async () => {
    const f = mkUser('FARMER', 'F', PUNE_FARM);
    f.user.isActive = false;
    expect((await request(app).get('/api/orders').set(auth(f.token))).status).toBe(401);
    expect((await request(app).get('/api/orders')).status).toBe(401);
  });
});

describe('6.6 admin overview', () => {
  it('shows batches, status counts and orders above the threshold; admin can lock a batch; others cannot', async () => {
    const f = mkUser('FARMER', 'F', NASHIK_FARM); const b = mkUser('BUYER', 'B', PUNE_BUYER); const admin = mkUser('ADMIN', 'A');
    const p = mkProduct(f.user.id);
    const above = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p.id, quantity: 5, unit: 'KG' }], fulfilment: 'SINGLE', acknowledgeAboveReference: true });
    expect(above.status).toBe(201);
    const f2 = mkUser('FARMER', 'F2', PUNE_FARM);
    const p2 = mkProduct(f2.user.id);
    const bo = await request(app).post('/api/orders').set(auth(b.token)).send({ items: [{ productId: p2.id, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    expect(bo.status).toBe(201);

    expect((await request(app).get('/api/admin/overview').set(auth(b.token))).status).toBe(403);
    const ov = await request(app).get('/api/admin/overview').set(auth(admin.token));
    expect(ov.status).toBe(200);
    expect(ov.body.orderStatusCounts.PENDING).toBe(2);
    expect(ov.body.batchSummary.OPEN.count).toBe(1);
    expect(ov.body.ordersAboveThreshold.map((o: any) => o.id)).toEqual([above.body.order.id]);

    const batchId = db.batch[0].id;
    expect((await request(app).post(`/api/admin/batches/${batchId}/lock`).set(auth(f2.token))).status).toBe(403);
    expect((await request(app).post(`/api/admin/batches/${batchId}/lock`).set(auth(admin.token))).status).toBe(200);
    expect(db.batch[0].status).toBe('LOCKED');
    expect((await request(app).post(`/api/admin/batches/${batchId}/lock`).set(auth(admin.token))).status).toBe(409);
  });
});
