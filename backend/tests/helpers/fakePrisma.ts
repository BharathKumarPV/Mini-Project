/**
 * Minimal in-memory stand-in for PrismaClient, used because the real engine cannot be downloaded in the
 * review sandbox. It implements only what the routes/services use. It supports transactions with rollback.
 * It is NOT a substitute for running scripts/e2e.ts against the real SQLite database.
 */
let counter = 0;
const newId = (p: string) => `${p}_${(++counter).toString(36).padStart(6, '0')}`;

type Row = Record<string, any>;

function cmp(v: any, cond: any): boolean {
  if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
    for (const [op, arg] of Object.entries(cond)) {
      const a = v instanceof Date ? v.getTime() : v;
      const b = arg instanceof Date ? (arg as Date).getTime() : (arg as any);
      switch (op) {
        case 'equals': if (a !== b) return false; break;
        case 'not': if (cmp(v, arg) ) return false; break;
        case 'in': if (!(arg as any[]).includes(v)) return false; break;
        case 'gte': if (!(a >= b)) return false; break;
        case 'gt': if (!(a > b)) return false; break;
        case 'lte': if (!(a <= b)) return false; break;
        case 'lt': if (!(a < b)) return false; break;
        case 'contains': if (!String(v ?? '').toLowerCase().includes(String(arg).toLowerCase())) return false; break;
        default: return false;
      }
    }
    return true;
  }
  return v === cond;
}

function match(row: Row, where: Row = {}): boolean {
  for (const [k, cond] of Object.entries(where)) {
    if (k === 'OR') { if (!(cond as Row[]).some((w) => match(row, w))) return false; continue; }
    if (k === 'AND') { if (!(cond as Row[]).every((w) => match(row, w))) return false; continue; }
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && row[k] !== undefined && typeof row[k] === 'object' && row[k] !== null && !(row[k] instanceof Date)) {
      if (!match(row[k], cond as Row)) return false; continue;
    }
    if (!cmp(row[k], cond)) return false;
  }
  return true;
}

function applyData(row: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && !(v instanceof Date) && ('increment' in v || 'decrement' in v)) {
      row[k] = (row[k] ?? 0) + ((v as any).increment ?? 0) - ((v as any).decrement ?? 0);
    } else row[k] = v;
  }
  row.updatedAt = new Date();
}


// Apply Prisma-style projection: `select` limits fields; nested `include`/`select` on relations recurse.
function project(value: any, spec: Row | undefined): any {
  if (value == null || !spec) return value;
  if (Array.isArray(value)) return value.map((v) => project(v, spec));
  if (spec.select) {
    const out: Row = {};
    for (const [k, v] of Object.entries(spec.select)) {
      if (!v) continue;
      out[k] = v === true ? value[k] : project(value[k], v as Row);
    }
    return out;
  }
  if (spec.include) {
    const out: Row = { ...value };
    for (const [k, v] of Object.entries(spec.include)) {
      if (v && typeof v === 'object') out[k] = project(value[k], v as Row);
    }
    return out;
  }
  return value;
}

export function makeFakePrisma() {
  let txQueue: Promise<unknown> = Promise.resolve();
  const db: Record<string, Row[]> = {
    user: [], product: [], order: [], orderItem: [], batch: [], notification: [], review: [], payment: [],
    farmerProfile: [], buyerProfile: [], referencePrice: [], commodity: [], marketPrice: [], priceAlert: [],
  };

  const resolveOrder = (o: Row | undefined, include?: Row) => {
    if (!o) return null;
    const out: Row = { ...o };
    if (include?.items) out.items = db.orderItem.filter((i) => i.orderId === o.id).map((i) => ({ ...i, product: db.product.find((p) => p.id === i.productId) }));
    if (include?.batch) out.batch = o.batchId ? db.batch.find((b) => b.id === o.batchId) ?? null : null;
    if (include?.buyer) out.buyer = db.user.find((u) => u.id === o.buyerId);
    if (include?.farmer) out.farmer = db.user.find((u) => u.id === o.farmerId);
    if (include?.reviews) out.reviews = db.review.filter((r) => r.orderId === o.id);
    return out;
  };

  const resolveUser = (u: Row | undefined) => u && {
    ...u,
    farmerProfile: db.farmerProfile.find((p) => p.userId === u.id) ?? null,
    buyerProfile: db.buyerProfile.find((p) => p.userId === u.id) ?? null,
  };
  const resolveProduct = (p: Row | undefined) => p && {
    ...p,
    commodity: db.commodity.find((c) => c.id === p.commodityId) ?? null,
    farmer: resolveUser(db.user.find((u) => u.id === p.farmerId)) ?? null,
  };
  const resolveReview = (r: Row | undefined) => r && { ...r, reviewer: db.user.find((u) => u.id === r.reviewerId) ?? null };
  const resolvePayment = (p: Row | undefined, include?: Row) => {
    if (!p) return null;
    const out: Row = { ...p };
    if (include?.order) out.order = resolveOrder(db.order.find((o) => o.id === p.orderId), typeof include.order === 'object' ? (include.order as Row).include : undefined);
    return out;
  };

  const model = (name: string, defaults: () => Row, post?: (r: Row, include?: Row) => Row | null) => {
    const t = () => db[name];
    const out = (r: Row | undefined, include?: Row, select?: Row) => {
      if (!r) return null;
      const full = post ? post(r, include) : { ...r };
      return select ? project(full, { select }) : project(full, include ? { include } : undefined);
    };
    return {
      findUnique: async ({ where, include, select }: Row) => {
        const w: Row = {};
        for (const [k, v] of Object.entries(where)) {
          if (v && typeof v === 'object' && !(v instanceof Date)) Object.assign(w, v); else w[k] = v;
        }
        return out(t().find((r) => match(r, w)), include, select);
      },
      findFirst: async ({ where, include, select, orderBy }: Row = {}) => {
        let rows = t().filter((r) => match(r, where));
        if (orderBy) { const [[k, d]] = Object.entries(orderBy) as any; rows = [...rows].sort((a, b) => (a[k] > b[k] ? 1 : -1) * (d === 'desc' ? -1 : 1)); }
        return out(rows[0], include, select);
      },
      findMany: async ({ where, include, select, orderBy, take, skip }: Row = {}) => {
        let rows = t().filter((r) => match(r, where));
        if (orderBy) { const [[k, d]] = Object.entries(Array.isArray(orderBy) ? orderBy[0] : orderBy) as any; rows = [...rows].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (d === 'desc' ? -1 : 1)); }
        if (skip) rows = rows.slice(skip);
        if (take) rows = rows.slice(0, take);
        return rows.map((r) => out(r, include, select));
      },
      count: async ({ where }: Row = {}) => t().filter((r) => match(r, where)).length,
      create: async ({ data, include, select }: Row) => {
        const row: Row = { id: newId(name), createdAt: new Date(), updatedAt: new Date(), ...defaults() };
        const nested: Row = {};
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === 'object' && !(v instanceof Date) && 'create' in (v as any)) nested[k] = (v as any).create; else row[k] = v;
        }
        if (name === 'batch' && row.openSlot) {
          const dup = t().find((b) => b.openSlot === row.openSlot && b.commodityId === row.commodityId && b.farmerId === row.farmerId && b.clusterKey === row.clusterKey);
          if (dup) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        if (name === 'user') {
          const dup = t().find((u) => (row.email && u.email === row.email) || (row.googleSub && u.googleSub === row.googleSub));
          if (dup) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        if (name === 'payment') {
          const dup = t().find(
            (p) =>
              (row.gatewayOrderId && p.gatewayOrderId === row.gatewayOrderId) ||
              (row.gatewayPaymentId && p.gatewayPaymentId === row.gatewayPaymentId) ||
              (row.idempotencyKey && p.idempotencyKey === row.idempotencyKey) ||
              (row.activeLockOrderId && p.activeLockOrderId === row.activeLockOrderId)
          );
          if (dup) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        t().push(row);
        if (name === 'order' && nested.items) {
          for (const it of [].concat(nested.items)) db.orderItem.push({ id: newId('item'), orderId: row.id, ...(it as Row) });
        }
        if (name === 'user' && nested.farmerProfile) {
          db.farmerProfile.push({ id: newId('farmerProfile'), userId: row.id, createdAt: new Date(), updatedAt: new Date(), ...(nested.farmerProfile as Row) });
        }
        if (name === 'user' && nested.buyerProfile) {
          db.buyerProfile.push({ id: newId('buyerProfile'), userId: row.id, createdAt: new Date(), updatedAt: new Date(), ...(nested.buyerProfile as Row) });
        }
        return out(row, include, select);
      },
      update: async ({ where, data, include, select }: Row) => {
        const row = t().find((r) => match(r, where));
        if (!row) throw new Error(`${name} not found`);
        applyData(row, data);
        return out(row, include, select);
      },
      updateMany: async ({ where, data }: Row) => {
        const rows = t().filter((r) => match(r, where));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
      groupBy: async ({ where, by }: Row) => {
        const rows = t().filter((r) => match(r, where));
        const groups = new Map<string, Row[]>();
        rows.forEach((r) => { const k = r[by[0]]; groups.set(k, [...(groups.get(k) ?? []), r]); });
        return [...groups.entries()].map(([k, rs]) => ({
          [by[0]]: k,
          _avg: { rating: rs.reduce((a, r) => a + (r.rating ?? 0), 0) / rs.length },
          _count: { rating: rs.length, id: rs.length },
          _sum: { totalKg: rs.reduce((a, r) => a + (r.totalKg ?? 0), 0) },
        }));
      },
      upsert: async ({ where, create, update, include, select }: Row) => {
        const w: Row = {};
        for (const [k, v] of Object.entries(where)) { if (v && typeof v === 'object' && !(v instanceof Date)) Object.assign(w, v); else w[k] = v; }
        const row = t().find((r) => match(r, w));
        if (row) { applyData(row, update); return out(row, include, select); }
        const created: Row = { id: newId(name), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...create };
        t().push(created);
        return out(created, include, select);
      },
    };
  };

  const prisma: Row = {
    __db: db,
    user: model('user', () => ({ isActive: true }), (r) => resolveUser(r) as Row),
    product: model('product', () => ({ isActive: true, isDemo: false }), (r) => resolveProduct(r) as Row),
    order: model('order', () => ({ status: 'PENDING', acknowledgedAboveReference: false, fulfilment: 'SINGLE' }), resolveOrder),
    batch: model('batch', () => ({ status: 'OPEN', openSlot: 'OPEN', totalKg: 0 })),
    payment: model('payment', () => ({ status: 'CREATED', provider: 'TEST_GATEWAY', currency: 'INR' }), resolvePayment),
    notification: model('notification', () => ({ isRead: false })),
    review: model('review', () => ({}), (r) => resolveReview(r) as Row),
    farmerProfile: model('farmerProfile', () => ({})),
    buyerProfile: model('buyerProfile', () => ({})),
    referencePrice: model('referencePrice', () => ({})),
    commodity: model('commodity', () => ({})),
    marketPrice: model('marketPrice', () => ({})),
    priceAlert: model('priceAlert', () => ({ isActive: true })),
    $queryRaw: async () => [{ 1: 1 }],
    $connect: async () => undefined,
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      // Serialise transactions like SQLite's single writer.
      const run = async () => {
      const snapshot = Object.fromEntries(Object.entries(db).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
      try {
        return await fn(prisma);
      } catch (e) {
        for (const k of Object.keys(db)) db[k].splice(0, db[k].length, ...snapshot[k]);
        throw e;
      }
      };
      const next = txQueue.then(run, run);
      txQueue = next.catch(() => undefined);
      return next;
    },
  };
  // review compound key lookup
  const origReviewFind = prisma.review.findUnique;
  prisma.review.findUnique = async (args: Row) => {
    const w = args.where.orderId_reviewerId ?? args.where;
    return db.review.find((r) => (w.orderId ? r.orderId === w.orderId && r.reviewerId === w.reviewerId : r.id === w.id)) ?? null;
  };
  void origReviewFind;
  return prisma;
}

export type FakePrisma = ReturnType<typeof makeFakePrisma>;
