#!/usr/bin/env node
/**
 * Standalone concurrency, idempotency, and retry demo script (no src changes).
 * Usage:
 *   API_URL=http://localhost:3000/api node demo-race.mjs
 * Requires a running backend pointed at a DB COPY with AUTH_RATE_LIMIT_MAX=1000.
 */
import crypto from 'node:crypto';

const API_URL = (process.env.API_URL || 'http://localhost:3000/api').replace(/\/$/, '');

async function api(method, path, token, body, headers = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function setupActors(commodityId) {
  const tag = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const pass = crypto.randomBytes(16).toString('hex');

  const reg = async (name, email, role) => {
    const r = await api('POST', '/auth/register', null, {
      name,
      email,
      password: pass,
      role,
      state: 'Maharashtra',
      district: 'Pune',
      latitude: role === 'FARMER' ? 18.4967 : 18.5314,
      longitude: role === 'FARMER' ? 73.9417 : 73.8446,
    });
    assert(r.status === 201 && r.data?.token, `Register ${email} failed: HTTP ${r.status}`);
    return { token: r.data.token, id: r.data.user.id };
  };

  const farmer = await reg('Race Demo Farmer', `race-farmer-${tag}@example.com`, 'FARMER');
  const buyer1 = await reg('Race Demo Buyer 1', `race-buyer1-${tag}@example.com`, 'BUYER');
  const buyer2 = await reg('Race Demo Buyer 2', `race-buyer2-${tag}@example.com`, 'BUYER');
  return { farmer, buyer1, buyer2, commodityId };
}

async function createLot(farmerToken, commodityId, label, kg = 10) {
  const res = await api('POST', '/marketplace/products', farmerToken, {
    commodityId,
    title: `${label} ${Date.now()}`,
    quantity: kg,
    unit: 'KG',
    price: 14,
    location: 'Pune, Maharashtra',
  });
  assert(res.status === 201 && res.data?.product?.id, `Product creation failed: HTTP ${res.status}`);
  return res.data.product;
}

async function runRaceOnce(runIndex, actors) {
  const product = await createLot(actors.farmer.token, actors.commodityId, `Demo Race Run ${runIndex}`, 10);
  const payload = (qtyKg) => ({
    items: [{ productId: product.id, quantity: qtyKg, unit: 'KG' }],
    fulfilment: 'SINGLE',
    lastMile: 'DOORSTEP',
    acknowledgeAboveReference: true,
  });

  const [r1, r2] = await Promise.all([
    api('POST', '/orders', actors.buyer1.token, payload(6), { 'Idempotency-Key': `race-${runIndex}-b1-${crypto.randomUUID()}` }),
    api('POST', '/orders', actors.buyer2.token, payload(6), { 'Idempotency-Key': `race-${runIndex}-b2-${crypto.randomUUID()}` }),
  ]);

  const prodAfter = await api('GET', `/marketplace/products/${product.id}`);
  assert(prodAfter.status === 200, `Failed to read product ${product.id}`);
  const finalStock = prodAfter.data.product.quantityKg;

  const statuses = [r1.status, r2.status];
  const accepted = statuses.filter((s) => s === 201).length;
  const serverErrors = statuses.filter((s) => s >= 500).length;

  console.log(`\n[Race Run ${runIndex}/5] Product ${product.id} (initial 10 kg, 2 buyers x 6 kg in parallel)`);
  console.log(`  Buyer 1 -> HTTP ${r1.status} ${r1.data?.code ?? (r1.status === 201 ? 'CREATED' : 'ERR')} ${r1.data?.order?.id ? `(order=${r1.data.order.id})` : `(${r1.data?.error ?? ''})`}`);
  console.log(`  Buyer 2 -> HTTP ${r2.status} ${r2.data?.code ?? (r2.status === 201 ? 'CREATED' : 'ERR')} ${r2.data?.order?.id ? `(order=${r2.data.order.id})` : `(${r2.data?.error ?? ''})`}`);
  console.log(`  Final stock: ${finalStock} kg | accepted=${accepted} | 500s=${serverErrors}`);

  assert(serverErrors === 0, `Unexpected 5xx response in run ${runIndex}`);
  assert(accepted === 1, `Expected 1 accepted order, got ${accepted}`);
  assert(finalStock === 4, `Expected final stock 4 kg, got ${finalStock} kg`);
  console.log(`  Result: PASS (no oversell, 1 winner, 4 kg remaining)`);
}

async function runKeyedIdempotencyDemo(actors) {
  const product = await createLot(actors.farmer.token, actors.commodityId, 'Demo Idempotency Keyed', 10);
  const idemKey = `demo-idem-${crypto.randomUUID()}`;
  const body = {
    items: [{ productId: product.id, quantity: 4, unit: 'KG' }],
    fulfilment: 'SINGLE',
    lastMile: 'DOORSTEP',
    acknowledgeAboveReference: true,
  };

  const first = await api('POST', '/orders', actors.buyer1.token, body, { 'Idempotency-Key': idemKey });
  const second = await api('POST', '/orders', actors.buyer1.token, body, { 'Idempotency-Key': idemKey });

  assert(first.status === 201 && second.status === 201, `Expected 201/201, got ${first.status}/${second.status}`);
  const id1 = first.data.order.id;
  const id2 = second.data.order.id;

  const farmerOrders = await api('GET', '/orders?limit=50', actors.farmer.token);
  const rowsForProduct = (farmerOrders.data?.data ?? []).filter((o) => o.items?.some((it) => it.productId === product.id));
  const prodAfter = await api('GET', `/marketplace/products/${product.id}`);

  console.log('\n[Idempotency Demo (b)] Same order sent twice WITH identical Idempotency-Key');
  console.log(`  Key: ${idemKey}`);
  console.log(`  Call 1 -> HTTP ${first.status} orderId=${id1}`);
  console.log(`  Call 2 -> HTTP ${second.status} orderId=${id2}`);
  console.log(`  Same order id returned: ${id1 === id2} | Orders in DB for product: ${rowsForProduct.length} | Remaining stock: ${prodAfter.data.product.quantityKg} kg`);

  assert(id1 === id2, `Idempotency returned different order ids: ${id1} vs ${id2}`);
  assert(rowsForProduct.length === 1, `Expected 1 DB row for product, found ${rowsForProduct.length}`);
  assert(prodAfter.data.product.quantityKg === 6, `Expected 6 kg remaining stock, got ${prodAfter.data.product.quantityKg}`);
  console.log('  Result: PASS (1 DB row, single 4 kg decrement, same order returned)');
}

async function runUnkeyedDemo(actors) {
  const product = await createLot(actors.farmer.token, actors.commodityId, 'Demo Unkeyed Retry Limit', 10);
  const body = {
    items: [{ productId: product.id, quantity: 2, unit: 'KG' }],
    fulfilment: 'SINGLE',
    lastMile: 'DOORSTEP',
    acknowledgeAboveReference: true,
  };

  const first = await api('POST', '/orders', actors.buyer1.token, body);
  const second = await api('POST', '/orders', actors.buyer1.token, body);
  const farmerOrders = await api('GET', '/orders?limit=50', actors.farmer.token);
  const rowsForProduct = (farmerOrders.data?.data ?? []).filter((o) => o.items?.some((it) => it.productId === product.id));
  const prodAfter = await api('GET', `/marketplace/products/${product.id}`);

  console.log('\n[Unkeyed Limit Demo (c)] Same order sent twice WITHOUT Idempotency-Key');
  console.log(`  Call 1 -> HTTP ${first.status} orderId=${first.data?.order?.id}`);
  console.log(`  Call 2 -> HTTP ${second.status} orderId=${second.data?.order?.id}`);
  console.log(`  Distinct order IDs: ${first.data?.order?.id !== second.data?.order?.id} | Orders created: ${rowsForProduct.length} | Remaining stock: ${prodAfter.data.product.quantityKg} kg`);
  console.log('  Documented limit: Without an Idempotency-Key header/body field, the server cannot deduplicate');
  console.log('  a client retry (whether normal repeat or after a forced post-commit 503 timeout, as proved in');
  console.log('  backend/tests/sqliteQueue.test.ts test 2(b)), and creates a duplicate order row.');
}

async function main() {
  const healthBase = API_URL.replace(/\/api$/, '');
  const h = await fetch(`${healthBase}/health`);
  assert(h.status === 200, `Backend health check failed: HTTP ${h.status}`);

  const comms = await api('GET', '/commodities?search=Onion&limit=5');
  const onion = (comms.data?.data ?? []).find((c) => /onion/i.test(c.name));
  assert(onion, 'Seeded Onion commodity not found');

  console.log('=== KisanConnect Concurrency & Idempotency Live Demo ===');
  console.log(`API target: ${API_URL}`);

  const actors = await setupActors(onion.id);
  for (let i = 1; i <= 5; i++) {
    await runRaceOnce(i, actors);
  }
  await runKeyedIdempotencyDemo(actors);
  await runUnkeyedDemo(actors);
  console.log('\nALL DEMO RACE & IDEMPOTENCY CHECKS COMPLETED.');
}

main().catch((err) => {
  console.error(`DEMO_RACE_FAILED: ${err.message}`);
  process.exit(1);
});
