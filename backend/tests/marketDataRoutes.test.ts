import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

const mocks = vi.hoisted(() => ({
  prisma: {
    market: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    commodity: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    marketPrice: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    dataSource: {
      findUnique: vi.fn(),
    },
  },
  isConfigured: vi.fn<() => boolean>(),
}));

vi.mock('../src/lib/prisma', () => ({ prisma: mocks.prisma }));
vi.mock('../src/services/dataGovProvider', () => ({
  dataGovProvider: {
    isConfigured: mocks.isConfigured,
  },
}));

import { createApp } from '../src/app';

describe('markets routes', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isConfigured.mockReturnValue(false);
    mocks.prisma.market.findMany.mockResolvedValue([]);
    mocks.prisma.market.count.mockResolvedValue(0);
    mocks.prisma.marketPrice.findMany.mockResolvedValue([]);
    mocks.prisma.marketPrice.count.mockResolvedValue(0);
    mocks.prisma.dataSource.findUnique.mockResolvedValue(null);
  });

  it('GET /api/markets applies state, district, and search filters with pagination', async () => {
    mocks.prisma.market.findMany.mockResolvedValue([
      { id: 'mkt-1', name: 'Lasalgaon APMC', state: 'Maharashtra', district: 'Nashik', _count: { prices: 12 } },
    ]);
    mocks.prisma.market.count.mockResolvedValue(1);

    const res = await request(app).get('/api/markets?state=Maharashtra&district=Nashik&search=Lasal&page=2&limit=10');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination).toEqual({ page: 2, limit: 10, total: 1, pages: 1 });
    expect(mocks.prisma.market.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        where: {
          isActive: true,
          state: { equals: 'Maharashtra' },
          district: { contains: 'Nashik' },
          OR: [
            { name: { contains: 'Lasal' } },
            { district: { contains: 'Lasal' } },
            { state: { contains: 'Lasal' } },
          ],
        },
      }),
    );
  });

  it('GET /api/markets/states maps grouped state counts', async () => {
    mocks.prisma.market.groupBy.mockResolvedValue([
      { state: 'Karnataka', _count: { id: 4 } },
      { state: 'Maharashtra', _count: { id: 9 } },
    ]);

    const res = await request(app).get('/api/markets/states');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { state: 'Karnataka', count: 4 },
      { state: 'Maharashtra', count: 9 },
    ]);
  });

  it('GET /api/markets/:id returns 404 when missing and market detail when found', async () => {
    mocks.prisma.market.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app).get('/api/markets/missing-mkt');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('Market not found');

    const marketObj = { id: 'mkt-1', name: 'APMC Pune', state: 'Maharashtra', _count: { prices: 40 } };
    mocks.prisma.market.findUnique.mockResolvedValueOnce(marketObj);
    const found = await request(app).get('/api/markets/mkt-1');
    expect(found.status).toBe(200);
    expect(found.body).toEqual({ market: marketObj });
  });

  it('GET /api/markets/:id/prices filters by commodity and dates and includes sync meta', async () => {
    const syncTime = new Date('2026-11-25T06:00:00.000Z');
    mocks.prisma.marketPrice.findMany.mockResolvedValue([{ id: 'p-1', modalPrice: 2400 }]);
    mocks.prisma.marketPrice.count.mockResolvedValue(1);
    mocks.prisma.dataSource.findUnique.mockResolvedValue({ lastSyncAt: syncTime, status: 'SUCCESS' });

    const res = await request(app).get(
      '/api/markets/mkt-1/prices?commodity=Green%20Chilli&from=2026-11-01T00:00:00.000Z&to=2026-11-30T00:00:00.000Z',
    );
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toMatchObject({
      source: 'AGMARKNET via data.gov.in',
      lastSynchronized: syncTime.toISOString(),
      syncStatus: 'SUCCESS',
    });
    expect(mocks.prisma.marketPrice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          marketId: 'mkt-1',
          commodity: { normalizedName: { contains: 'green_chilli' } },
          priceDate: {
            gte: new Date('2026-11-01T00:00:00.000Z'),
            lte: new Date('2026-11-30T00:00:00.000Z'),
          },
        },
      }),
    );
  });
});

describe('commodities routes', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.commodity.findMany.mockResolvedValue([]);
    mocks.prisma.commodity.count.mockResolvedValue(0);
    mocks.prisma.marketPrice.findMany.mockResolvedValue([]);
    mocks.prisma.marketPrice.count.mockResolvedValue(0);
  });

  it('GET /api/commodities filters by uppercased category and search', async () => {
    mocks.prisma.commodity.findMany.mockResolvedValue([{ id: 'c-1', name: 'Onion', category: 'VEGETABLE' }]);
    mocks.prisma.commodity.count.mockResolvedValue(1);

    const res = await request(app).get('/api/commodities?category=vegetable&search=Oni');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(mocks.prisma.commodity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          category: 'VEGETABLE',
          name: { contains: 'Oni' },
        },
      }),
    );
  });

  it('GET /api/commodities/categories returns grouped category counts', async () => {
    mocks.prisma.commodity.groupBy.mockResolvedValue([
      { category: 'GRAIN', _count: { id: 3 } },
      { category: 'VEGETABLE', _count: { id: 8 } },
    ]);

    const res = await request(app).get('/api/commodities/categories');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { category: 'GRAIN', count: 3 },
      { category: 'VEGETABLE', count: 8 },
    ]);
  });

  it('GET /api/commodities/:id supports id or normalizedName and returns 404 when absent', async () => {
    mocks.prisma.commodity.findFirst.mockResolvedValueOnce(null);
    const notFound = await request(app).get('/api/commodities/unknown-crop');
    expect(notFound.status).toBe(404);
    expect(notFound.body.error).toBe('Commodity not found');

    const onion = { id: 'c-onion', name: 'Onion', normalizedName: 'onion' };
    mocks.prisma.commodity.findFirst.mockResolvedValueOnce(onion);
    const found = await request(app).get('/api/commodities/Onion');
    expect(found.status).toBe(200);
    expect(found.body).toEqual({ commodity: onion });
    expect(mocks.prisma.commodity.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { OR: [{ id: 'Onion' }, { normalizedName: 'onion' }] },
      }),
    );
  });

  it('GET /api/commodities/:id/prices returns 404 if commodity missing and filters by state/dates when present', async () => {
    mocks.prisma.commodity.findFirst.mockResolvedValueOnce(null);
    const notFound = await request(app).get('/api/commodities/nope/prices');
    expect(notFound.status).toBe(404);

    const tomato = { id: 'c-tom', name: 'Tomato', normalizedName: 'tomato' };
    mocks.prisma.commodity.findFirst.mockResolvedValueOnce(tomato);
    mocks.prisma.marketPrice.findMany.mockResolvedValue([{ id: 'mp-1', modalPrice: 1800 }]);
    mocks.prisma.marketPrice.count.mockResolvedValue(1);

    const res = await request(app).get('/api/commodities/tomato/prices?state=Karnataka&from=2026-11-01T00:00:00.000Z');
    expect(res.status).toBe(200);
    expect(res.body.commodity).toEqual(tomato);
    expect(res.body.data).toHaveLength(1);
    expect(mocks.prisma.marketPrice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          commodityId: 'c-tom',
          priceDate: { gte: new Date('2026-11-01T00:00:00.000Z') },
          market: { state: { equals: 'Karnataka' } },
        },
      }),
    );
  });
});

describe('prices routes', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isConfigured.mockReturnValue(false);
    mocks.prisma.marketPrice.findFirst.mockResolvedValue(null);
    mocks.prisma.marketPrice.findMany.mockResolvedValue([]);
    mocks.prisma.marketPrice.count.mockResolvedValue(0);
    mocks.prisma.dataSource.findUnique.mockResolvedValue(null);
  });

  it('GET /api/prices/latest applies 7-day cutoff from latestRecord and reports apiConfigured state', async () => {
    const latestDate = new Date('2026-11-20T00:00:00.000Z');
    mocks.prisma.marketPrice.findFirst.mockResolvedValueOnce({ priceDate: latestDate });
    mocks.prisma.marketPrice.findMany.mockResolvedValueOnce([{ id: 'mp-latest', modalPrice: 2200 }]);
    mocks.prisma.marketPrice.count.mockResolvedValueOnce(1);

    const unconfigured = await request(app).get('/api/prices/latest?commodity=Green%20Peas&state=Punjab&district=Ludhiana&market=Khanna');
    expect(unconfigured.status).toBe(200);
    expect(unconfigured.body.meta.apiConfigured).toBe(false);
    expect(unconfigured.body.meta.note).toContain('API key not configured');

    const expectedCutoff = new Date('2026-11-13T00:00:00.000Z');
    expect(mocks.prisma.marketPrice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          commodity: {
            OR: [{ name: { contains: 'Green Peas' } }, { normalizedName: { contains: 'green_peas' } }],
          },
          market: {
            state: { equals: 'Punjab' },
            district: { contains: 'Ludhiana' },
            name: { contains: 'Khanna' },
          },
          priceDate: { gte: expectedCutoff },
        },
      }),
    );

    mocks.isConfigured.mockReturnValue(true);
    mocks.prisma.marketPrice.findFirst.mockResolvedValueOnce(null);
    const configured = await request(app).get('/api/prices/latest');
    expect(configured.status).toBe(200);
    expect(configured.body.meta.apiConfigured).toBe(true);
    expect(configured.body.meta.note).toBeNull();
  });

  it('GET /api/prices/history requires commodity, validates dates, and defaults to 90-day window', async () => {
    const missing = await request(app).get('/api/prices/history');
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe('commodity parameter is required');

    const badTo = await request(app).get('/api/prices/history?commodity=Onion&to=bad-date');
    expect(badTo.status).toBe(400);

    mocks.prisma.marketPrice.findMany.mockResolvedValueOnce([{ id: 'h-1', modalPrice: 1500 }]);
    const ok = await request(app).get('/api/prices/history?commodity=Onion&market=Pune&variety=Red');
    expect(ok.status).toBe(200);
    expect(ok.body.data).toHaveLength(1);

    const callArg = mocks.prisma.marketPrice.findMany.mock.calls[0][0] as {
      where: {
        priceDate: { gte: Date; lte: Date };
        market: unknown;
        variety: unknown;
      };
    };
    const diffDays = Math.round((callArg.where.priceDate.lte.getTime() - callArg.where.priceDate.gte.getTime()) / (24 * 60 * 60 * 1000));
    expect(diffDays).toBe(90);
    expect(callArg.where.market).toEqual({ OR: [{ id: 'Pune' }, { name: { contains: 'Pune' } }] });
    expect(callArg.where.variety).toEqual({ name: { contains: 'Red' } });
  });

  it('GET /api/prices/compare validates commodity, handles 404, deduplicates per market, and filters markets list', async () => {
    const missing = await request(app).get('/api/prices/compare');
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe('commodity parameter is required');

    mocks.prisma.commodity.findFirst.mockResolvedValueOnce(null);
    const unknown = await request(app).get('/api/prices/compare?commodity=Saffron');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toBe('Commodity not found');

    const commodity = { id: 'c-onion', name: 'Onion', normalizedName: 'onion' };
    mocks.prisma.commodity.findFirst.mockResolvedValueOnce(commodity);
    mocks.prisma.marketPrice.findMany.mockResolvedValueOnce([
      {
        marketId: 'm1',
        minPrice: 1000,
        maxPrice: 1400,
        modalPrice: 1250,
        priceDate: new Date('2026-11-25'),
        market: { id: 'm1', name: 'APMC Pune', state: 'Maharashtra', district: 'Pune' },
        variety: { id: 'v1', name: 'Red' },
      },
      {
        marketId: 'm1',
        minPrice: 900,
        maxPrice: 1300,
        modalPrice: 1100,
        priceDate: new Date('2026-11-24'),
        market: { id: 'm1', name: 'APMC Pune', state: 'Maharashtra', district: 'Pune' },
        variety: null,
      },
      {
        marketId: 'm2',
        minPrice: 1500,
        maxPrice: 1800,
        modalPrice: 1650,
        priceDate: new Date('2026-11-25'),
        market: { id: 'm2', name: 'Azadpur Mandi', state: 'Delhi', district: 'North West Delhi' },
        variety: null,
      },
    ]);

    const res = await request(app).get('/api/prices/compare?commodity=Onion&markets=m1,Azadpur');
    expect(res.status).toBe(200);
    expect(res.body.commodity).toEqual(commodity);
    expect(res.body.disclaimer).toContain('Prices are indicative');
    expect(res.body.comparison).toHaveLength(2);
    expect(res.body.comparison[0]).toMatchObject({
      marketId: 'm1',
      marketName: 'APMC Pune',
      modalPrice: 1250,
      variety: 'Red',
    });
    expect(res.body.comparison[1]).toMatchObject({
      marketId: 'm2',
      marketName: 'Azadpur Mandi',
      modalPrice: 1650,
      variety: null,
    });
    expect(mocks.prisma.marketPrice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          commodityId: 'c-onion',
          market: {
            OR: [
              { OR: [{ id: 'm1' }, { name: { contains: 'm1' } }] },
              { OR: [{ id: 'Azadpur' }, { name: { contains: 'Azadpur' } }] },
            ],
          },
        }),
      }),
    );
  });
});
