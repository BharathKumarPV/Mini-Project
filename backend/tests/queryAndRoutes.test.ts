import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { signToken } from '../src/services/authService';
import { parseOptionalDate, parsePagination, prismaErrorCode } from '../src/lib/query';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    product: {
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    commodity: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    market: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    marketPrice: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    dataSource: {
      findUnique: vi.fn(),
    },
    dataSyncLog: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    notification: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    priceAlert: {
      create: vi.fn(),
    },
    favorite: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock('../src/lib/prisma', () => ({ prisma: mocks.prisma }));

import { createApp } from '../src/app';

describe('query helpers', () => {
  it('sanitizes invalid, non-positive, and oversized pagination inputs', () => {
    expect(parsePagination('abc', 'xyz', 20, 100)).toEqual({ page: 1, limit: 20, skip: 0 });
    expect(parsePagination('0', '0', 20, 100)).toEqual({ page: 1, limit: 20, skip: 0 });
    expect(parsePagination('-3', '-5', 30, 100)).toEqual({ page: 1, limit: 30, skip: 0 });
    expect(parsePagination('3', '500', 20, 50)).toEqual({ page: 3, limit: 50, skip: 100 });
  });

  it('validates optional date inputs', () => {
    expect(parseOptionalDate(undefined)).toEqual({ ok: true });
    expect(parseOptionalDate('   ')).toEqual({ ok: true });
    expect(parseOptionalDate('not-a-date')).toEqual({ ok: false, error: 'Invalid date "not-a-date"' });
    const parsed = parseOptionalDate('2026-01-15T00:00:00.000Z');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.date?.toISOString()).toBe('2026-01-15T00:00:00.000Z');
    }
  });

  it('extracts Prisma error codes safely', () => {
    expect(prismaErrorCode({ code: 'P2025' })).toBe('P2025');
    expect(prismaErrorCode(new Error('plain'))).toBeUndefined();
    expect(prismaErrorCode(null)).toBeUndefined();
  });
});

describe('route error & pagination hardening', () => {
  let adminToken = '';
  let buyerToken = '';
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    adminToken = signToken({ id: 'admin-1', email: 'admin@test.local', role: 'ADMIN', name: 'Admin' });
    buyerToken = signToken({ id: 'buyer-1', email: 'buyer@test.local', role: 'BUYER', name: 'Buyer' });
    mocks.prisma.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      if (where.id === 'admin-1') {
        return { id: 'admin-1', name: 'Admin', email: 'admin@test.local', role: 'ADMIN', isActive: true };
      }
      if (where.id === 'buyer-1') {
        return { id: 'buyer-1', name: 'Buyer', email: 'buyer@test.local', role: 'BUYER', isActive: true };
      }
      return null;
    });
    mocks.prisma.user.findMany.mockResolvedValue([]);
    mocks.prisma.user.count.mockResolvedValue(0);
    mocks.prisma.dataSyncLog.findMany.mockResolvedValue([]);
    mocks.prisma.dataSyncLog.count.mockResolvedValue(0);
    mocks.prisma.notification.findMany.mockResolvedValue([]);
    mocks.prisma.notification.count.mockResolvedValue(0);
    mocks.prisma.commodity.findMany.mockResolvedValue([]);
    mocks.prisma.commodity.count.mockResolvedValue(0);
    mocks.prisma.market.findMany.mockResolvedValue([]);
    mocks.prisma.market.count.mockResolvedValue(0);
    mocks.prisma.marketPrice.findFirst.mockResolvedValue(null);
    mocks.prisma.marketPrice.findMany.mockResolvedValue([]);
    mocks.prisma.marketPrice.count.mockResolvedValue(0);
    mocks.prisma.dataSource.findUnique.mockResolvedValue(null);
  });

  it('handles NaN and zero pagination across paginated routes without passing NaN to Prisma', async () => {
    const adminUsers = await request(app)
      .get('/api/admin/users?page=abc&limit=0')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminUsers.status, JSON.stringify(adminUsers.body)).toBe(200);
    expect(adminUsers.body.pagination).toEqual({ page: 1, limit: 20, total: 0, pages: 0 });
    expect(mocks.prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20 }));

    const syncLogs = await request(app)
      .get('/api/admin/sync/logs?page=bad&limit=999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(syncLogs.status).toBe(200);
    expect(syncLogs.body.pagination).toEqual({ page: 1, limit: 50, total: 0, pages: 0 });

    const notifications = await request(app)
      .get('/api/alerts/notifications?page=NaN&limit=0')
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(notifications.status).toBe(200);
    expect(notifications.body.pagination).toEqual({ page: 1, limit: 20, total: 0, pages: 0 });

    const latestPrices = await request(app).get('/api/prices/latest?page=abc&limit=abc');
    expect(latestPrices.status).toBe(200);
    expect(latestPrices.body.pagination).toEqual({ page: 1, limit: 30, total: 0, pages: 0 });

    const commodities = await request(app).get('/api/commodities?page=0&limit=0');
    expect(commodities.status).toBe(200);
    expect(commodities.body.pagination).toEqual({ page: 1, limit: 50, total: 0, pages: 0 });

    const markets = await request(app).get('/api/markets?page=foo&limit=-1');
    expect(markets.status).toBe(200);
    expect(markets.body.pagination).toEqual({ page: 1, limit: 20, total: 0, pages: 0 });
  });

  it('rejects invalid from/to dates with 400 across prices, commodities, and markets', async () => {
    const priceHistory = await request(app).get('/api/prices/history?commodity=Onion&from=not-a-date');
    expect(priceHistory.status).toBe(400);

    const commodityPrices = await request(app).get('/api/commodities/onion/prices?to=invalid-date');
    expect(commodityPrices.status).toBe(400);

    const marketPrices = await request(app).get('/api/markets/mkt-1/prices?from=bad-date');
    expect(marketPrices.status).toBe(400);
  });

  it('returns 404/409 for missing or FK-referenced admin mutations instead of 500', async () => {
    mocks.prisma.user.update.mockRejectedValue(Object.assign(new Error('missing'), { code: 'P2025' }));
    const userRes = await request(app)
      .patch('/api/admin/users/missing-user')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(userRes.status).toBe(404);

    mocks.prisma.product.delete.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'P2025' }));
    const missingProd = await request(app)
      .delete('/api/admin/products/missing-prod')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(missingProd.status).toBe(404);

    mocks.prisma.product.delete.mockRejectedValueOnce(Object.assign(new Error('fk'), { code: 'P2003' }));
    const referencedProd = await request(app)
      .delete('/api/admin/products/in-use-prod')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(referencedProd.status).toBe(409);
  });

  it('returns 400 when creating alert with unknown marketId and 404 when favoriting unknown product', async () => {
    mocks.prisma.commodity.findUnique.mockResolvedValue({ id: 'comm-1' });
    mocks.prisma.market.findUnique.mockResolvedValue(null);

    const alertRes = await request(app)
      .post('/api/alerts')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ commodityId: 'comm-1', marketId: 'unknown-market', targetPrice: 2000, condition: 'ABOVE' });
    expect(alertRes.status).toBe(400);
    expect(alertRes.body.error).toBe('Unknown market');

    mocks.prisma.product.findUnique.mockResolvedValue(null);
    const favRes = await request(app)
      .post('/api/marketplace/products/missing-prod/favorite')
      .set('Authorization', `Bearer ${buyerToken}`);
    expect(favRes.status).toBe(404);
  });
});
