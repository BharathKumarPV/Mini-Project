/**
 * Concurrency smoke check against a RUNNING backend pointed at a COPY of the seeded database.
 * NEVER run against backend/database/kisanconnect.db.
 *
 * Checks:
 *  (a) 5 x 4 kg parallel orders on 10 kg stock -> exact 2 accepted, stock = 2 kg, others 409 OUT_OF_STOCK or 503 (never 500)
 *  (b) 2 x 6 kg parallel orders on 10 kg stock -> exact 1 accepted, stock = 4 kg, other 409 OUT_OF_STOCK or 503 (never 500)
 *  (c) 5 concurrent first BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5
 *  (d) busy lock returns 503 and rolls back (external SQLite write lock 7.5s, >= 1 503 BUSY_RETRY, zero 500s)
 *
 * Usage:
 *   API_URL=http://localhost:3099/api CONCURRENCY_LOCK_DB_URL=file:/tmp/copy.db npm run e2e:concurrency
 */
import { PrismaClient } from '@prisma/client';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

interface StepResult {
  name: string;
  ok: boolean;
  detail?: string;
}

async function call(apiUrl: string, method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const res = await fetch(apiUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let parsed: Json = null;
  try {
    parsed = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, body: parsed };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

export async function runConcurrency(
  apiUrl: string,
  pw: { admin: string; farmer: string; buyer: string },
  log: (s: string) => void = console.log
): Promise<StepResult[]> {
  const results: StepResult[] = [];
  const base = apiUrl.replace(/\/api\/?$/, '');

  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      results.push({ name, ok: true });
      log(`PASS  ${name}`);
    } catch (e) {
      const detail = (e as Error).message;
      results.push({ name, ok: false, detail });
      log(`FAIL  ${name}\n        ${detail}`);
    }
  }

  let adminTok = '';
  let farmerTok = '';
  let buyerTok = '';
  let farmerId = '';
  let commodityId = '';
  let commodityName = '';

  await step('setup: health check, logins, location, and clean commodity slot', async () => {
    const h = await fetch(base + '/health');
    const hb: Json = await h.json();
    assert(h.status === 200 && hb?.db?.ok === true, `health check failed: ${h.status} ${JSON.stringify(hb)}`);

    const login = async (email: string, password: string) => {
      const r = await call(apiUrl, 'POST', '/auth/login', undefined, { email, password });
      assert(r.status === 200 && r.body?.token, `login failed for ${email}: ${r.status}`);
      return r.body as { token: string; user: { id: string } };
    };

    const a = await login('admin@kisanconnect.in', pw.admin);
    const f = await login('farmer@demo.in', pw.farmer);
    const b = await login('buyer@demo.in', pw.buyer);
    adminTok = a.token;
    farmerTok = f.token;
    farmerId = f.user.id;
    buyerTok = b.token;

    const fl = await call(apiUrl, 'PATCH', '/auth/location', farmerTok, { state: 'Maharashtra', district: 'Pune', latitude: 18.4967, longitude: 73.9417 });
    const bl = await call(apiUrl, 'PATCH', '/auth/location', buyerTok, { state: 'Maharashtra', district: 'Pune' });
    assert(fl.status === 200 && bl.status === 200, 'setting Pune location failed');

    const comms = await call(apiUrl, 'GET', '/commodities?search=Onion&limit=5');
    const onion = (comms.body?.data as Json[] | undefined)?.find((c) => /onion/i.test(c.name));
    assert(onion, 'seeded Onion commodity not found');
    commodityId = onion.id;
    commodityName = onion.name;

    // Lock any pre-existing OPEN batches for this farmer+commodity so (c) tests a fresh first-batch join race.
    const ov = await call(apiUrl, 'GET', '/admin/overview', adminTok);
    assert(ov.status === 200, `admin overview failed: ${ov.status}`);
    for (const batch of (ov.body?.batches ?? []) as Json[]) {
      if (batch.status === 'OPEN' && batch.farmerId === farmerId && batch.commodityId === commodityId) {
        const lk = await call(apiUrl, 'POST', `/admin/batches/${batch.id}/lock`, adminTok);
        assert(lk.status === 200 || lk.status === 409, `could not lock pre-existing OPEN batch: ${lk.status}`);
      }
    }
  });

  if (!farmerTok || !buyerTok || !commodityId) return results;

  await step('(a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500', async () => {
    const created = await call(apiUrl, 'POST', '/marketplace/products', farmerTok, {
      commodityId,
      title: `Concurrency A ${Date.now()}`,
      quantity: 10,
      unit: 'KG',
      price: 14,
      location: 'Pune, Maharashtra',
    });
    assert(created.status === 201, `create product failed: ${created.status}`);
    const pid = created.body.product.id as string;

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        call(apiUrl, 'POST', '/orders', buyerTok, {
          items: [{ productId: pid, quantity: 4, unit: 'KG' }],
          fulfilment: 'SINGLE',
          acknowledgeAboveReference: true,
        })
      )
    );
    const statuses = responses.map((r) => r.status);
    const codes = responses.map((r) => (r.status >= 200 && r.status < 300 ? (r.body?.code ?? 'OK') : (r.body?.code ?? `HTTP_${r.status}`)));
    log(`      (a) statuses=${JSON.stringify(statuses)} codes=${JSON.stringify(codes)}`);

    assert(statuses.every((s) => s !== 500), `got HTTP 500: ${JSON.stringify(responses)}`);
    const accepted = responses.filter((r) => r.status === 201);
    const rejected = responses.filter((r) => r.status !== 201);
    assert(accepted.length === 2, `expected exactly 2 accepted orders, got ${accepted.length}`);
    assert(rejected.every((r) => [409, 503].includes(r.status)), `unexpected rejection status in ${JSON.stringify(statuses)}`);
    assert(
      rejected.every((r) => r.status === 503 || (r.body?.code === 'OUT_OF_STOCK' && /Only 2 kg left|Not enough stock left/.test(String(r.body?.error)))),
      `expected 409 OUT_OF_STOCK with remaining kg for rejected orders, got ${JSON.stringify(rejected)}`
    );

    const prod = await call(apiUrl, 'GET', `/marketplace/products/${pid}`);
    assert(prod.body?.product?.quantityKg === 2, `expected stock 2 kg, got ${prod.body?.product?.quantityKg}`);
  });

  await step('(b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500', async () => {
    const created = await call(apiUrl, 'POST', '/marketplace/products', farmerTok, {
      commodityId,
      title: `Concurrency B ${Date.now()}`,
      quantity: 10,
      unit: 'KG',
      price: 14,
      location: 'Pune, Maharashtra',
    });
    assert(created.status === 201, `create product failed: ${created.status}`);
    const pid = created.body.product.id as string;

    const responses = await Promise.all(
      Array.from({ length: 2 }, () =>
        call(apiUrl, 'POST', '/orders', buyerTok, {
          items: [{ productId: pid, quantity: 6, unit: 'KG' }],
          fulfilment: 'SINGLE',
          acknowledgeAboveReference: true,
        })
      )
    );
    const statuses = responses.map((r) => r.status);
    const codes = responses.map((r) => (r.status >= 200 && r.status < 300 ? (r.body?.code ?? 'OK') : (r.body?.code ?? `HTTP_${r.status}`)));
    log(`      (b) statuses=${JSON.stringify(statuses)} codes=${JSON.stringify(codes)}`);

    assert(statuses.every((s) => s !== 500), `got HTTP 500: ${JSON.stringify(responses)}`);
    const accepted = responses.filter((r) => r.status === 201);
    const rejected = responses.filter((r) => r.status !== 201);
    assert(accepted.length === 1, `expected exactly 1 accepted order, got ${accepted.length}`);
    assert(rejected.every((r) => [409, 503].includes(r.status)), `unexpected rejection status in ${JSON.stringify(statuses)}`);
    assert(
      rejected.every((r) => r.status === 503 || (r.body?.code === 'OUT_OF_STOCK' && /Only 4 kg left|Not enough stock left/.test(String(r.body?.error)))),
      `expected 409 OUT_OF_STOCK with remaining kg for rejected orders, got ${JSON.stringify(rejected)}`
    );

    const prod = await call(apiUrl, 'GET', `/marketplace/products/${pid}`);
    assert(prod.body?.product?.quantityKg === 4, `expected stock 4 kg, got ${prod.body?.product?.quantityKg}`);
  });

  await step('(c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5', async () => {
    const created = await call(apiUrl, 'POST', '/marketplace/products', farmerTok, {
      commodityId,
      title: `Concurrency C ${Date.now()}`,
      quantity: 500,
      unit: 'KG',
      price: 14,
      location: 'Pune, Maharashtra',
    });
    assert(created.status === 201, `create product failed: ${created.status}`);
    const pid = created.body.product.id as string;

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        call(apiUrl, 'POST', '/orders', buyerTok, {
          items: [{ productId: pid, quantity: 5, unit: 'KG' }],
          fulfilment: 'BATCH',
        })
      )
    );
    const statuses = responses.map((r) => r.status);
    const codes = responses.map((r) => (r.status >= 200 && r.status < 300 ? (r.body?.code ?? 'OK') : (r.body?.code ?? `HTTP_${r.status}`)));
    log(`      (c) statuses=${JSON.stringify(statuses)} codes=${JSON.stringify(codes)}`);

    assert(statuses.every((s) => s !== 500), `got HTTP 500 in (c): ${JSON.stringify(responses)}`);
    assert(
      responses.every((r) => r.status === 201 || (r.status === 503 && r.body?.code === 'BUSY_RETRY')),
      `each response must be 201 or 503 BUSY_RETRY, got ${JSON.stringify(responses)}`
    );

    const accepted = responses.filter((r) => r.status === 201);
    assert(accepted.length >= 1, `expected at least one 201 in (c), got ${accepted.length}`);
    const batchIds = new Set(accepted.map((r) => r.body?.order?.batchId as string));
    assert(batchIds.size <= 1, `expected at most 1 batchId across accepted orders, got ${batchIds.size}`);

    const ov = await call(apiUrl, 'GET', '/admin/overview', adminTok);
    assert(ov.status === 200, `admin overview failed: ${ov.status}`);
    const openBatches = ((ov.body?.batches ?? []) as Json[]).filter(
      (b) => b.status === 'OPEN' && b.farmerId === farmerId && b.commodityId === commodityId
    );
    assert(openBatches.length <= 1, `expected at most 1 OPEN batch for ${commodityName}, got ${openBatches.length}`);

    assert(openBatches.length === 1, `expected 1 OPEN batch when ${accepted.length} joined, got ${openBatches.length}`);
    const b = openBatches[0];
    assert(b.id === [...batchIds][0], `overview OPEN batch ${b.id} mismatches order batchId ${[...batchIds][0]}`);
    assert(b.totalKg === accepted.length * 5, `expected batch totalKg=${accepted.length * 5}, got ${b.totalKg}`);
    log(`      (c) accepted=${accepted.length}, openBatches=${openBatches.length}, batch.totalKg=${b.totalKg}`);

    const prod = await call(apiUrl, 'GET', `/marketplace/products/${pid}`);
    assert(prod.body?.product?.quantityKg === 500 - accepted.length * 5, `expected stock ${500 - accepted.length * 5}, got ${prod.body?.product?.quantityKg}`);
  });

  await step('(d) busy lock returns 503 and rolls back (external SQLite write lock 7.5s)', async () => {
    const lockDbUrl = (process.env.CONCURRENCY_LOCK_DB_URL ?? process.env.DATABASE_URL ?? '').trim();
    assert(lockDbUrl.startsWith('file:'), 'CONCURRENCY_LOCK_DB_URL (or file: DATABASE_URL) is required for scenario (d)');
    assert(!/database[\\/]kisanconnect\.db$/i.test(lockDbUrl), `refusing to lock seed database ${lockDbUrl}`);

    const created = await call(apiUrl, 'POST', '/marketplace/products', farmerTok, {
      commodityId,
      title: `Concurrency D ${Date.now()}`,
      quantity: 20,
      unit: 'KG',
      price: 14,
      location: 'Pune, Maharashtra',
    });
    assert(created.status === 201, `create product failed: ${created.status}`);
    const pid = created.body.product.id as string;

    const lockPrisma = new PrismaClient({ datasources: { db: { url: lockDbUrl } } });
    try {
      const lockPromise = lockPrisma.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS _diag_lock (x INTEGER)');
          await tx.$executeRawUnsafe('INSERT INTO _diag_lock VALUES (1)');
          await new Promise((r) => setTimeout(r, 7500));
        },
        { timeout: 15000 }
      );

      await new Promise((r) => setTimeout(r, 150));

      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          call(apiUrl, 'POST', '/orders', buyerTok, {
            items: [{ productId: pid, quantity: 1, unit: 'KG' }],
            fulfilment: 'SINGLE',
            acknowledgeAboveReference: true,
          })
        )
      );

      await lockPromise;
      await lockPrisma.$executeRawUnsafe('DROP TABLE IF EXISTS _diag_lock').catch(() => undefined);

      const statuses = responses.map((r) => r.status);
      const codes = responses.map((r) => (r.status >= 200 && r.status < 300 ? (r.body?.code ?? 'OK') : (r.body?.code ?? `HTTP_${r.status}`)));
      log(`      (d) statuses=${JSON.stringify(statuses)} codes=${JSON.stringify(codes)}`);

      assert(statuses.every((s) => s !== 500), `got HTTP 500 in (d): ${JSON.stringify(responses)}`);
      assert(statuses.every((s) => s === 201 || s === 503), `expected only 201 or 503 in (d), got ${JSON.stringify(statuses)}`);
      const busy = responses.filter((r) => r.status === 503);
      assert(busy.length >= 1, `expected at least one 503 BUSY_RETRY in (d), got ${JSON.stringify(statuses)}`);
      assert(busy.every((r) => r.body?.code === 'BUSY_RETRY'), `expected code BUSY_RETRY on 503s, got ${JSON.stringify(busy)}`);

      const accepted = responses.filter((r) => r.status === 201);
      const prod = await call(apiUrl, 'GET', `/marketplace/products/${pid}`);
      assert(prod.body?.product?.quantityKg === 20 - accepted.length, `expected stock ${20 - accepted.length}, got ${prod.body?.product?.quantityKg}`);
    } finally {
      await lockPrisma.$disconnect();
    }
  });

  const failed = results.filter((r) => !r.ok).length;
  log(`\n${results.length - failed} passed, ${failed} failed, ${results.length} steps`);
  return results;
}

if (require.main === module) {
  const apiUrl = process.env.API_URL || 'http://localhost:3000/api';
  runConcurrency(apiUrl, {
    admin: process.env.ADMIN_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'admin123',
    farmer: process.env.FARMER_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'farmer123',
    buyer: process.env.BUYER_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'buyer123',
  })
    .then((r) => process.exit(r.some((x) => !x.ok) ? 1 : 0))
    .catch((e) => {
      console.error(e);
      process.exit(2);
    });
}
