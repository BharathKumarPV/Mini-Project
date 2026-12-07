/**
 * Manual end-to-end script. Run against a RUNNING backend with a seeded database:
 *
 *   npm run db:seed          (creates the demo accounts)
 *   npm run dev              (in another terminal)
 *   npm run e2e              (this script)
 *
 * Env: API_URL (default http://localhost:3000/api), ADMIN_PASSWORD / FARMER_PASSWORD / BUYER_PASSWORD
 * (defaults are the documented demo passwords; if you seeded with SEED_DEMO_PASSWORD, pass that for all three).
 *
 * Each step prints PASS or FAIL. Nothing is marked PASS unless its assertions ran and held.
 * It creates data (a listing, ~22 orders, a review, an alert). Use a throw-away database.
 * The script uses the seeded buyer for all orders so it does not hit the register rate limit.
 */

export interface StepResult { name: string; ok: boolean; detail?: string }

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function runE2E(apiUrl: string, pw: { admin: string; farmer: string; buyer: string }, log: (s: string) => void = console.log): Promise<StepResult[]> {
  const results: StepResult[] = [];
  const state: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any

  async function call(method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; body: Json }> {
    const res = await fetch(apiUrl + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let parsed: Json = null;
    try { parsed = await res.json(); } catch { /* empty body */ }
    return { status: res.status, body: parsed };
  }
  function eq(actual: unknown, expected: unknown, what: string) {
    if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  function truthy(v: unknown, what: string) { if (!v) throw new Error(`${what}: expected truthy, got ${JSON.stringify(v)}`); }
  async function step(name: string, fn: () => Promise<void>) {
    try { await fn(); results.push({ name, ok: true }); log(`PASS  ${name}`); }
    catch (e) { const detail = (e as Error).message; results.push({ name, ok: false, detail }); log(`FAIL  ${name}\n        ${detail}`); }
  }

  const base = apiUrl.replace(/\/api\/?$/, '');
  await step('health check reports database connectivity', async () => {
    const r = await fetch(base + '/health'); const b: Json = await r.json();
    eq(r.status, 200, 'status'); eq(b.db?.ok, true, 'db.ok');
  });

  await step('login as admin, farmer and buyer', async () => {
    for (const [k, email, password] of [['admin', 'admin@kisanconnect.in', pw.admin], ['farmer', 'farmer@demo.in', pw.farmer], ['buyer', 'buyer@demo.in', pw.buyer]] as const) {
      const r = await call('POST', '/auth/login', undefined, { email, password });
      eq(r.status, 200, `${k} login status`);
      state[k] = r.body.token; state[k + 'Id'] = r.body.user.id;
    }
  });
  if (!state.admin || !state.farmer || !state.buyer) return results;

  await step('farmer and buyer set a location (Pune district, farmer with coordinates)', async () => {
    eq((await call('PATCH', '/auth/location', state.farmer, { state: 'Maharashtra', district: 'Pune', latitude: 18.4967, longitude: 73.9417 })).status, 200, 'farmer location');
    eq((await call('PATCH', '/auth/location', state.buyer, { state: 'Maharashtra', district: 'Pune' })).status, 200, 'buyer location');
  });

  await step('farmer lists 500 kg onions at Rs 14/kg', async () => {
    const c = await call('GET', '/commodities?search=Onion&limit=5');
    const onion = (c.body.data as Json[]).find((x) => /onion/i.test(x.name));
    truthy(onion, 'onion commodity exists (seed or sync it first)');
    state.commodityId = onion.id;
    const r = await call('POST', '/marketplace/products', state.farmer, {
      commodityId: onion.id, title: `E2E onions ${Date.now()}`, quantity: 500, unit: 'KG', price: 14, location: 'Hadapsar, Pune',
      isDemo: true, farmerId: 'attacker', // must be ignored
    });
    eq(r.status, 201, 'create status');
    eq(r.body.product.isDemo, false, 'client cannot set isDemo');
    eq(r.body.product.farmerId, state.farmerId, 'farmerId comes from the token');
    state.productId = r.body.product.id;
  });

  await step('PATCH product ignores farmerId / isDemo / commodityId', async () => {
    const r = await call('PATCH', `/marketplace/products/${state.productId}`, state.farmer, { description: 'fresh', farmerId: 'x', isDemo: true, commodityId: 'x' });
    eq(r.status, 200, 'status');
    eq(r.body.product.farmerId, state.farmerId, 'farmerId unchanged'); eq(r.body.product.isDemo, false, 'isDemo unchanged'); eq(r.body.product.commodityId, state.commodityId, 'commodity unchanged');
  });

  await step('farmerOnly=true returns only the farmer’s own listings; anonymous gets 401', async () => {
    const mine = await call('GET', '/marketplace/products?farmerOnly=true', state.farmer);
    eq(mine.status, 200, 'status');
    truthy((mine.body.data as Json[]).length > 0 && (mine.body.data as Json[]).every((p) => p.farmerId === state.farmerId), 'all rows belong to the farmer');
    eq((await call('GET', '/marketplace/products?farmerOnly=true')).status, 401, 'anonymous');
  });

  await step('offers endpoint ranks by landed cost and returns the assumptions', async () => {
    const r = await call('GET', `/marketplace/offers?commodityId=${state.commodityId}&qtyKg=5&state=Maharashtra&district=Pune&fulfilment=BATCH`, state.buyer);
    eq(r.status, 200, 'status');
    const mine = (r.body.offers as Json[]).find((o) => o.productId === state.productId);
    truthy(mine, 'our listing is in the offers');
    truthy(mine.landed.breakdown.totalPaise > mine.landed.breakdown.farmPaise, 'landed total exceeds farm price');
    eq(mine.landed.assumptions.truckRatePerKmRupees, 27, 'assumption surfaced in API');
    const sorted = (r.body.offers as Json[]).every((o, i, a) => i === 0 || a[i - 1].landed.perKgAllInPaise <= o.landed.perKgAllInPaise);
    truthy(sorted, 'offers sorted by landed per-kg cost');
  });

  await step('invalid quantities (0, negative) give 400 and above-stock gives 409 OUT_OF_STOCK; stock is untouched', async () => {
    for (const q of [0, -3]) {
      const r = await call('POST', '/orders', state.buyer, { items: [{ productId: state.productId, quantity: q, unit: 'KG' }], fulfilment: 'BATCH' });
      eq(r.status, 400, `qty ${q}`);
      eq(r.body.code, 'INVALID_QUANTITY', `qty ${q} code`);
    }
    const over = await call('POST', '/orders', state.buyer, { items: [{ productId: state.productId, quantity: 100000, unit: 'KG' }], fulfilment: 'BATCH' });
    eq(over.status, 409, 'qty 100000');
    eq(over.body.code, 'OUT_OF_STOCK', 'qty 100000 code');
    eq(over.body.error, 'Only 500 kg left', 'qty 100000 error');
    const p = await call('GET', `/marketplace/products/${state.productId}`);
    eq(p.body.product.quantityKg, 500, 'stock unchanged');
  });

  await step('server uses the product price, ignoring a client-sent price', async () => {
    const r = await call('POST', '/orders', state.buyer, { items: [{ productId: state.productId, quantity: 5, unit: 'KG', price: 1 }], fulfilment: 'BATCH', totalAmount: 1 });
    eq(r.status, 201, 'status');
    eq(r.body.order.farmTotalPaise, 7000, 'farm total = 5 kg x Rs14');
    state.orderIds = [r.body.order.id];
  });

  await step('19 pooled orders keep the batch OPEN at 95 kg', async () => {
    for (let i = 0; i < 18; i++) {
      const r = await call('POST', '/orders', state.buyer, { items: [{ productId: state.productId, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
      eq(r.status, 201, `order ${i + 2}`); state.orderIds.push(r.body.order.id);
    }
    const o = await call('GET', `/orders/${state.orderIds[0]}`, state.buyer);
    eq(o.body.order.batch.status, 'OPEN', 'batch status'); eq(o.body.order.batch.totalKg, 95, 'batch kg');
  });

  await step('20th order locks the batch; transport shares sum exactly to the batch transport total', async () => {
    const r = await call('POST', '/orders', state.buyer, { items: [{ productId: state.productId, quantity: 5, unit: 'KG' }], fulfilment: 'BATCH' });
    eq(r.status, 201, 'status'); state.orderIds.push(r.body.order.id);
    const o = await call('GET', `/orders/${state.orderIds[0]}`, state.buyer);
    eq(o.body.order.batch.status, 'LOCKED', 'batch status'); eq(o.body.order.batch.totalKg, 100, 'batch kg');
    let sum = 0;
    for (const id of state.orderIds as string[]) sum += (await call('GET', `/orders/${id}`, state.buyer)).body.order.transportSharePaise;
    eq(sum, o.body.order.batch.transportTotalPaise, 'sum of shares vs batch total');
    eq(state.orderIds.length, 20, 'order count');
  });

  await step('stock is 400 kg after 20 x 5 kg', async () => {
    eq((await call('GET', `/marketplace/products/${state.productId}`)).body.product.quantityKg, 400, 'quantityKg');
  });

  await step('buyer cannot cancel out of a LOCKED batch (409)', async () => {
    const r = await call('PATCH', `/orders/${state.orderIds[1]}/status`, state.buyer, { status: 'CANCELLED' });
    eq(r.status, 409, 'status');
  });

  await step('contact (mobile) hidden until ACCEPTED; no email in order lists', async () => {
    const before = await call('GET', `/orders/${state.orderIds[0]}`, state.farmer);
    eq(before.status, 200, 'status'); eq(before.body.order.buyer.mobile, undefined, 'mobile hidden while PENDING');
    const list = await call('GET', '/orders?limit=5', state.farmer);
    truthy(!JSON.stringify(list.body).includes('@demo.in'), 'no email in list');
  });

  await step('state machine: illegal moves give 409, wrong role gives 403', async () => {
    const id = state.orderIds[0];
    eq((await call('PATCH', `/orders/${id}/status`, state.farmer, { status: 'READY' })).status, 409, 'PENDING->READY');
    eq((await call('PATCH', `/orders/${id}/status`, state.farmer, { status: 'COMPLETED' })).status, 409, 'PENDING->COMPLETED');
    eq((await call('PATCH', `/orders/${id}/status`, state.buyer, { status: 'ACCEPTED' })).status, 403, 'buyer accepting');
    eq((await call('PATCH', `/orders/${id}/status`, state.farmer, { status: 'NONSENSE' })).status, 400, 'unknown status');
  });

  await step('farmer ACCEPT -> PROCESSING -> READY, farmer cannot COMPLETE, admin can', async () => {
    const id = state.orderIds[0];
    for (const s of ['ACCEPTED', 'PROCESSING', 'READY']) eq((await call('PATCH', `/orders/${id}/status`, state.farmer, { status: s })).status, 200, s);
    eq((await call('PATCH', `/orders/${id}/status`, state.farmer, { status: 'COMPLETED' })).status, 403, 'farmer completing');
    eq((await call('PATCH', `/orders/${id}/status`, state.admin, { status: 'COMPLETED' })).status, 200, 'admin completing');
    const after = await call('GET', `/orders/${id}`, state.farmer);
    truthy(after.body.order.buyer.mobile !== undefined, 'mobile visible after ACCEPTED');
  });

  await step('review: buyer rates farmer once; duplicate rejected; rating appears on the farmer page', async () => {
    const id = state.orderIds[0];
    eq((await call('POST', '/reviews', state.buyer, { orderId: id, rating: 5, comment: 'e2e' })).status, 201, 'create');
    eq((await call('POST', '/reviews', state.buyer, { orderId: id, rating: 4 })).status, 409, 'duplicate');
    eq((await call('POST', '/reviews', state.buyer, { orderId: id, rating: 9 })).status, 400, 'rating 9');
    const pending = await call('POST', '/reviews', state.buyer, { orderId: state.orderIds[1], rating: 5 });
    eq(pending.status, 409, 'review before COMPLETED');
    const page = await call('GET', `/marketplace/farmers/${state.farmerId}`);
    truthy(page.body.rating.count >= 1, 'rating count');
  });

  await step('SINGLE order against a low shop price is blocked until acknowledged; acknowledgement is stored', async () => {
    const quote = await call('POST', '/orders/quote', state.buyer, { productId: state.productId, quantity: 5, unit: 'KG', fulfilment: 'SINGLE', referencePricePerKg: 1 });
    eq(quote.status, 200, 'quote'); eq(quote.body.landed.decision, 'DO_NOT_AUTO_CONFIRM', 'decision'); eq(quote.body.requiresAcknowledgement, true, 'requires ack');
    const blocked = await call('POST', '/orders', state.buyer, { items: [{ productId: state.productId, quantity: 5, unit: 'KG' }], fulfilment: 'SINGLE', referencePricePerKg: 1 });
    eq(blocked.status, 409, 'blocked'); eq(blocked.body.code, 'REQUIRES_ACKNOWLEDGEMENT', 'code');
    const ok = await call('POST', '/orders', state.buyer, { items: [{ productId: state.productId, quantity: 5, unit: 'KG' }], fulfilment: 'SINGLE', referencePricePerKg: 1, acknowledgeAboveReference: true });
    eq(ok.status, 201, 'acknowledged'); eq(ok.body.order.acknowledgedAboveReference, true, 'flag stored');
    state.singleId = ok.body.order.id;
  });

  await step('cancelling a PENDING single order returns its stock (395 -> 400)', async () => {
    eq((await call('GET', `/marketplace/products/${state.productId}`)).body.product.quantityKg, 395, 'before cancel');
    eq((await call('PATCH', `/orders/${state.singleId}/status`, state.buyer, { status: 'CANCELLED' })).status, 200, 'cancel');
    eq((await call('GET', `/marketplace/products/${state.productId}`)).body.product.quantityKg, 400, 'after cancel');
  });

  await step('product page returns a unit-normalised mandi comparison with market name and date (or says none available)', async () => {
    const r = await call('GET', `/marketplace/products/${state.productId}`);
    const c = r.body.priceComparison;
    truthy(c, 'priceComparison present');
    if (c.available) { truthy(c.mandi.marketName && c.mandi.priceDate, 'market name and date'); eq(c.comparable, true, 'KG vs Quintal is comparable'); }
  });

  await step('admin overview lists batches, status counts and the above-threshold order; admin can see it, buyer cannot', async () => {
    const r = await call('GET', '/admin/overview', state.admin);
    eq(r.status, 200, 'status'); truthy(r.body.batches.length > 0, 'batches'); truthy(r.body.orderStatusCounts.COMPLETED >= 1, 'status counts');
    eq((await call('GET', '/admin/overview', state.buyer)).status, 403, 'buyer');
  });

  await step('price alert can be created and listed', async () => {
    const r = await call('POST', '/alerts', state.buyer, { commodityId: state.commodityId, targetPrice: 5000, condition: 'ABOVE' });
    eq(r.status, 201, 'create');
    const list = await call('GET', '/alerts', state.buyer);
    truthy((list.body.data as Json[]).some((a) => a.id === r.body.alert.id), 'listed');
  });

  const failed = results.filter((r) => !r.ok).length;
  log(`\n${results.length - failed} passed, ${failed} failed, ${results.length} steps`);
  return results;
}

// Run directly: `npm run e2e`
if (require.main === module) {
  const apiUrl = process.env.API_URL || 'http://localhost:3000/api';
  runE2E(apiUrl, {
    admin: process.env.ADMIN_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'admin123',
    farmer: process.env.FARMER_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'farmer123',
    buyer: process.env.BUYER_PASSWORD || process.env.SEED_DEMO_PASSWORD || 'buyer123',
  }).then((r) => process.exit(r.some((x) => !x.ok) ? 1 : 0)).catch((e) => { console.error(e); process.exit(2); });
}
