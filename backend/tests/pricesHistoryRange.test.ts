import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const mocks = vi.hoisted(() => ({
  prisma: {
    marketPrice: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock('../src/lib/prisma', () => ({ prisma: mocks.prisma }));

import { createApp } from '../src/app';

describe('GET /api/prices/history 30d/60d/90d date boundary and limit', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.marketPrice.findMany.mockResolvedValue([]);
  });

  it('sets end-of-day UTC on date-only `to` queries and queries with take: 1000', async () => {
    const res = await request(app).get('/api/prices/history?commodity=Onion&from=2026-11-07&to=2026-12-07');
    expect(res.status).toBe(200);
    expect(mocks.prisma.marketPrice.findMany).toHaveBeenCalledTimes(1);

    const callArg = mocks.prisma.marketPrice.findMany.mock.calls[0][0] as {
      where: { priceDate: { gte: Date; lte: Date } };
      take: number;
    };
    expect(callArg.take).toBe(1000);
    expect(callArg.where.priceDate.gte.toISOString()).toBe('2026-11-07T00:00:00.000Z');
    expect(callArg.where.priceDate.lte.toISOString()).toBe('2026-12-07T23:59:59.999Z');
  });
});
