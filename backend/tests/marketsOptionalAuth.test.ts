import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const mocks = vi.hoisted(() => ({
  prisma: {
    market: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock('../src/lib/prisma', () => ({ prisma: mocks.prisma }));

import { createApp } from '../src/app';
import { getJwtSecret } from '../src/config/env';

describe('GET /api/markets optionalAuth behavior', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.market.findMany.mockResolvedValue([
      {
        id: 'mkt-1',
        name: 'Yeshwanthpur Market',
        state: 'Karnataka',
        district: 'Bangalore',
        apmc: 'Yeshwanthpur APMC',
        eNamStatus: true,
        isActive: true,
        latitude: 13.0285,
        longitude: 77.5409,
      },
    ]);
    mocks.prisma.market.count.mockResolvedValue(1);
  });

  it('returns 200 without an Authorization header', async () => {
    const res = await request(app).get('/api/markets?limit=200');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('returns 200 even when Authorization carries an invalid or expired token', async () => {
    const res = await request(app)
      .get('/api/markets?limit=200')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('returns 200 when Authorization carries a valid user token', async () => {
    const token = jwt.sign({ id: 'buyer-1' }, getJwtSecret(), { expiresIn: '1h' });
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: 'buyer-1',
      email: 'bharath@example.com',
      role: 'BUYER',
      name: 'Bharath',
      isActive: true,
    });

    const res = await request(app)
      .get('/api/markets?limit=200')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(mocks.prisma.user.findUnique).toHaveBeenCalledTimes(1);
  });
});
