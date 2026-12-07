import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { signToken } from '../src/services/authService';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
    market: {
      count: vi.fn(),
      groupBy: vi.fn(),
      findUnique: vi.fn(),
    },
    commodity: {
      count: vi.fn(),
      findUnique: vi.fn(),
    },
    product: {
      count: vi.fn(),
      findMany: vi.fn(),
    },
    order: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      aggregate: vi.fn(),
      count: vi.fn(),
    },
    notification: {
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
    },
    farmerProfile: {
      findUnique: vi.fn(),
    },
    buyerProfile: {
      findUnique: vi.fn(),
    },
    favorite: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    priceAlert: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    review: {
      findUnique: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn(),
    },
  },
}));

vi.mock('../src/lib/prisma', () => ({ prisma: mocks.prisma }));

import { createApp } from '../src/app';

describe('dashboard, alerts, and reviews routes', () => {
  const app = createApp();
  let farmerToken = '';
  let buyerToken = '';
  let otherBuyerToken = '';
  let adminToken = '';

  beforeEach(() => {
    vi.clearAllMocks();
    farmerToken = signToken({ id: 'farmer-1', email: 'farmer@test.local', role: 'FARMER', name: 'Ramesh Farmer' });
    buyerToken = signToken({ id: 'buyer-1', email: 'buyer@test.local', role: 'BUYER', name: 'Asha Deshmukh' });
    otherBuyerToken = signToken({ id: 'buyer-2', email: 'buyer2@test.local', role: 'BUYER', name: 'Other Buyer' });
    adminToken = signToken({ id: 'admin-1', email: 'admin@test.local', role: 'ADMIN', name: 'Admin' });

    mocks.prisma.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      if (where.id === 'farmer-1') return { id: 'farmer-1', email: 'farmer@test.local', role: 'FARMER', name: 'Ramesh Farmer', isActive: true };
      if (where.id === 'buyer-1') return { id: 'buyer-1', email: 'buyer@test.local', role: 'BUYER', name: 'Asha Deshmukh', isActive: true };
      if (where.id === 'buyer-2') return { id: 'buyer-2', email: 'buyer2@test.local', role: 'BUYER', name: 'Other Buyer', isActive: true };
      if (where.id === 'admin-1') return { id: 'admin-1', email: 'admin@test.local', role: 'ADMIN', name: 'Admin', isActive: true };
      return null;
    });
  });

  describe('dashboard routes', () => {
    it('GET /api/dashboard/stats returns public platform counts including state count', async () => {
      mocks.prisma.market.count.mockResolvedValueOnce(18);
      mocks.prisma.commodity.count.mockResolvedValueOnce(24);
      mocks.prisma.product.count.mockResolvedValueOnce(42);
      mocks.prisma.market.groupBy.mockResolvedValueOnce([{ state: 'Maharashtra' }, { state: 'Karnataka' }, { state: 'Punjab' }]);

      const res = await request(app).get('/api/dashboard/stats');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        markets: 18,
        commodities: 24,
        products: 42,
        states: 3,
      });
    });

    it('GET /api/dashboard/farmer enforces role guards and calculates farmTotalPaise revenue with totalAmount fallback', async () => {
      expect((await request(app).get('/api/dashboard/farmer')).status).toBe(401);
      const denied = await request(app).get('/api/dashboard/farmer').set('Authorization', `Bearer ${buyerToken}`);
      expect(denied.status).toBe(403);
      expect(denied.body.error).toBe('Farmer access required');

      mocks.prisma.product.findMany.mockResolvedValue([{ id: 'prod-1', title: 'Onion' }]);
      mocks.prisma.order.findMany.mockResolvedValue([{ id: 'ord-1', status: 'PENDING' }]);
      mocks.prisma.notification.findMany.mockResolvedValue([{ id: 'n-1', isRead: false }]);
      mocks.prisma.farmerProfile.findUnique.mockResolvedValue({ district: 'Nashik', state: 'Maharashtra' });
      mocks.prisma.order.aggregate.mockResolvedValueOnce({ _sum: { farmTotalPaise: 12550, totalAmount: 999 } });
      mocks.prisma.product.count.mockResolvedValue(3);
      mocks.prisma.order.count.mockResolvedValueOnce(2).mockResolvedValueOnce(7);

      const farmerRes = await request(app).get('/api/dashboard/farmer').set('Authorization', `Bearer ${farmerToken}`);
      expect(farmerRes.status).toBe(200);
      expect(farmerRes.body.profile).toEqual({ district: 'Nashik', state: 'Maharashtra' });
      expect(farmerRes.body.stats).toEqual({
        totalRevenue: 125.5,
        activeProducts: 3,
        pendingOrders: 2,
        totalOrders: 7,
      });

      // Fallback to totalAmount when farmTotalPaise is null, and allow ADMIN access
      mocks.prisma.order.aggregate.mockResolvedValueOnce({ _sum: { farmTotalPaise: null, totalAmount: 450 } });
      mocks.prisma.order.count.mockResolvedValueOnce(1).mockResolvedValueOnce(4);
      const adminRes = await request(app).get('/api/dashboard/farmer').set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.stats.totalRevenue).toBe(450);

      // Zero fallback when both sums are null
      mocks.prisma.order.aggregate.mockResolvedValueOnce({ _sum: { farmTotalPaise: null, totalAmount: null } });
      mocks.prisma.order.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0);
      const zeroRes = await request(app).get('/api/dashboard/farmer').set('Authorization', `Bearer ${farmerToken}`);
      expect(zeroRes.status).toBe(200);
      expect(zeroRes.body.stats.totalRevenue).toBe(0);
    });

    it('GET /api/dashboard/buyer enforces role guards and returns buyer stats', async () => {
      expect((await request(app).get('/api/dashboard/buyer')).status).toBe(401);
      const denied = await request(app).get('/api/dashboard/buyer').set('Authorization', `Bearer ${farmerToken}`);
      expect(denied.status).toBe(403);
      expect(denied.body.error).toBe('Buyer access required');

      mocks.prisma.order.findMany.mockResolvedValue([{ id: 'ord-b1' }]);
      mocks.prisma.notification.findMany.mockResolvedValue([]);
      mocks.prisma.favorite.findMany.mockResolvedValue([{ id: 'fav-1' }]);
      mocks.prisma.buyerProfile.findUnique.mockResolvedValue({ district: 'Pune', state: 'Maharashtra' });
      mocks.prisma.order.aggregate.mockResolvedValueOnce({ _sum: { totalAmount: 3200 } });
      mocks.prisma.order.count.mockResolvedValueOnce(5).mockResolvedValueOnce(1);
      mocks.prisma.favorite.count.mockResolvedValueOnce(2);

      const buyerRes = await request(app).get('/api/dashboard/buyer').set('Authorization', `Bearer ${buyerToken}`);
      expect(buyerRes.status).toBe(200);
      expect(buyerRes.body.favorites).toHaveLength(1);
      expect(buyerRes.body.stats).toEqual({
        totalOrders: 5,
        totalSpent: 3200,
        pendingOrders: 1,
        savedProducts: 2,
      });

      mocks.prisma.order.aggregate.mockResolvedValueOnce({ _sum: { totalAmount: null } });
      mocks.prisma.order.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0);
      mocks.prisma.favorite.count.mockResolvedValueOnce(0);
      const adminRes = await request(app).get('/api/dashboard/buyer').set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.stats.totalSpent).toBe(0);
    });
  });

  describe('alerts routes', () => {
    it('GET /api/alerts requires auth and lists current user alerts', async () => {
      expect((await request(app).get('/api/alerts')).status).toBe(401);
      mocks.prisma.priceAlert.findMany.mockResolvedValueOnce([{ id: 'al-1', targetPrice: 2000, condition: 'ABOVE' }]);

      const res = await request(app).get('/api/alerts').set('Authorization', `Bearer ${buyerToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(mocks.prisma.priceAlert.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: 'buyer-1' } }),
      );
    });

    it('POST /api/alerts validates body, commodity, market, and creates alert', async () => {
      const invalid = await request(app)
        .post('/api/alerts')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ commodityId: 'c-1', targetPrice: -5, condition: 'SIDEWAYS' });
      expect(invalid.status).toBe(400);

      mocks.prisma.commodity.findUnique.mockResolvedValueOnce(null);
      const unknownComm = await request(app)
        .post('/api/alerts')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ commodityId: 'missing', targetPrice: 1500, condition: 'BELOW' });
      expect(unknownComm.status).toBe(400);
      expect(unknownComm.body.error).toBe('Unknown commodity');

      mocks.prisma.commodity.findUnique.mockResolvedValueOnce({ id: 'c-onion' });
      mocks.prisma.market.findUnique.mockResolvedValueOnce({ id: 'mkt-1' });
      mocks.prisma.priceAlert.create.mockResolvedValueOnce({
        id: 'al-created',
        commodityId: 'c-onion',
        marketId: 'mkt-1',
        targetPrice: 1800,
        condition: 'BELOW',
        userId: 'buyer-1',
      });

      const created = await request(app)
        .post('/api/alerts')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ commodityId: 'c-onion', marketId: 'mkt-1', targetPrice: 1800, condition: 'BELOW' });
      expect(created.status).toBe(201);
      expect(created.body.alert.id).toBe('al-created');
    });

    it('PATCH and DELETE /api/alerts/:id enforce ownership 404, validate isActive, and mutate owned alerts', async () => {
      mocks.prisma.priceAlert.findUnique.mockResolvedValueOnce(null);
      expect((await request(app).patch('/api/alerts/missing').set('Authorization', `Bearer ${buyerToken}`).send({ isActive: false })).status).toBe(404);

      mocks.prisma.priceAlert.findUnique.mockResolvedValueOnce({ id: 'al-1', userId: 'buyer-2', isActive: true });
      expect((await request(app).patch('/api/alerts/al-1').set('Authorization', `Bearer ${buyerToken}`).send({ isActive: false })).status).toBe(404);

      mocks.prisma.priceAlert.findUnique.mockResolvedValueOnce({ id: 'al-1', userId: 'buyer-1', isActive: true });
      const badBody = await request(app)
        .patch('/api/alerts/al-1')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ isActive: 'yes' });
      expect(badBody.status).toBe(400);
      expect(badBody.body.error).toBe('isActive (boolean) is required');

      mocks.prisma.priceAlert.findUnique.mockResolvedValueOnce({ id: 'al-1', userId: 'buyer-1', isActive: true });
      mocks.prisma.priceAlert.update.mockResolvedValueOnce({ id: 'al-1', userId: 'buyer-1', isActive: false });
      const updated = await request(app)
        .patch('/api/alerts/al-1')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ isActive: false });
      expect(updated.status).toBe(200);
      expect(updated.body.alert.isActive).toBe(false);

      mocks.prisma.priceAlert.findUnique.mockResolvedValueOnce({ id: 'al-1', userId: 'buyer-2' });
      expect((await request(app).delete('/api/alerts/al-1').set('Authorization', `Bearer ${otherBuyerToken}`)).status).toBe(200);
      expect(mocks.prisma.priceAlert.delete).toHaveBeenCalledWith({ where: { id: 'al-1' } });

      mocks.prisma.priceAlert.findUnique.mockResolvedValueOnce({ id: 'al-2', userId: 'buyer-2' });
      expect((await request(app).delete('/api/alerts/al-2').set('Authorization', `Bearer ${buyerToken}`)).status).toBe(404);
    });

    it('notification endpoints support unreadOnly filter, single read, and read-all scoped to user', async () => {
      mocks.prisma.notification.findMany.mockResolvedValueOnce([{ id: 'n-1', isRead: false }]);
      mocks.prisma.notification.count.mockResolvedValueOnce(1);

      const unread = await request(app)
        .get('/api/alerts/notifications?unreadOnly=true&page=1&limit=10')
        .set('Authorization', `Bearer ${buyerToken}`);
      expect(unread.status).toBe(200);
      expect(mocks.prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'buyer-1', isRead: false },
          skip: 0,
          take: 10,
        }),
      );

      mocks.prisma.notification.updateMany.mockResolvedValue({ count: 1 });
      const readOne = await request(app)
        .patch('/api/alerts/notifications/n-1/read')
        .set('Authorization', `Bearer ${buyerToken}`);
      expect(readOne.status).toBe(200);
      expect(readOne.body).toEqual({ success: true });
      expect(mocks.prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { id: 'n-1', userId: 'buyer-1' },
        data: { isRead: true },
      });

      const readAll = await request(app)
        .patch('/api/alerts/notifications/read-all')
        .set('Authorization', `Bearer ${buyerToken}`);
      expect(readAll.status).toBe(200);
      expect(readAll.body).toEqual({ success: true });
      expect(mocks.prisma.notification.updateMany).toHaveBeenLastCalledWith({
        where: { userId: 'buyer-1', isRead: false },
        data: { isRead: true },
      });
    });
  });

  describe('reviews routes', () => {
    it('POST /api/reviews validates payload, missing order 404, non-participant 403, status 409, duplicate & P2002 409, and creates review', async () => {
      expect((await request(app).post('/api/reviews').send({ orderId: 'o1', rating: 5 })).status).toBe(401);

      const badPayload = await request(app)
        .post('/api/reviews')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ orderId: '', rating: 4.5, comment: 'x'.repeat(501) });
      expect(badPayload.status).toBe(400);

      mocks.prisma.order.findUnique.mockResolvedValueOnce(null);
      expect((await request(app).post('/api/reviews').set('Authorization', `Bearer ${buyerToken}`).send({ orderId: 'missing', rating: 5 })).status).toBe(404);

      mocks.prisma.order.findUnique.mockResolvedValueOnce({ id: 'o-1', buyerId: 'buyer-1', farmerId: 'farmer-1', status: 'COMPLETED' });
      expect((await request(app).post('/api/reviews').set('Authorization', `Bearer ${otherBuyerToken}`).send({ orderId: 'o-1', rating: 5 })).status).toBe(403);

      mocks.prisma.order.findUnique.mockResolvedValueOnce({ id: 'o-1', buyerId: 'buyer-1', farmerId: 'farmer-1', status: 'READY' });
      expect((await request(app).post('/api/reviews').set('Authorization', `Bearer ${buyerToken}`).send({ orderId: 'o-1', rating: 5 })).status).toBe(409);

      mocks.prisma.order.findUnique.mockResolvedValueOnce({ id: 'o-1', buyerId: 'buyer-1', farmerId: 'farmer-1', status: 'COMPLETED' });
      mocks.prisma.review.findUnique.mockResolvedValueOnce({ id: 'rev-existing' });
      expect((await request(app).post('/api/reviews').set('Authorization', `Bearer ${buyerToken}`).send({ orderId: 'o-1', rating: 5 })).status).toBe(409);

      // P2002 race during review.create
      mocks.prisma.order.findUnique.mockResolvedValueOnce({ id: 'o-1', buyerId: 'buyer-1', farmerId: 'farmer-1', status: 'COMPLETED' });
      mocks.prisma.review.findUnique.mockResolvedValueOnce(null);
      mocks.prisma.review.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
      const raceRes = await request(app)
        .post('/api/reviews')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ orderId: 'o-1', rating: 5 });
      expect(raceRes.status).toBe(409);
      expect(raceRes.body.error).toBe('You have already reviewed this order');

      // Farmer reviews buyer -> revieweeId must be buyer-1
      mocks.prisma.order.findUnique.mockResolvedValueOnce({ id: 'o-1', buyerId: 'buyer-1', farmerId: 'farmer-1', status: 'COMPLETED' });
      mocks.prisma.review.findUnique.mockResolvedValueOnce(null);
      mocks.prisma.review.create.mockResolvedValueOnce({ id: 'rev-1', orderId: 'o-1', reviewerId: 'farmer-1', revieweeId: 'buyer-1', rating: 5, comment: 'Prompt payment' });

      const ok = await request(app)
        .post('/api/reviews')
        .set('Authorization', `Bearer ${farmerToken}`)
        .send({ orderId: 'o-1', rating: 5, comment: 'Prompt payment' });
      expect(ok.status).toBe(201);
      expect(mocks.prisma.review.create).toHaveBeenLastCalledWith({
        data: { orderId: 'o-1', reviewerId: 'farmer-1', revieweeId: 'buyer-1', rating: 5, comment: 'Prompt payment' },
      });
    });

    it('GET /api/reviews/user/:id returns public rating summary and truncates reviewer names to first name', async () => {
      mocks.prisma.review.groupBy.mockResolvedValueOnce([{ revieweeId: 'farmer-1', _avg: { rating: 4.55 }, _count: { rating: 2 } }]);
      mocks.prisma.review.findMany.mockResolvedValueOnce([
        { id: 'r1', rating: 5, comment: 'Fresh produce', createdAt: new Date('2026-11-20'), reviewer: { name: 'Asha Deshmukh' } },
        { id: 'r2', rating: 4, comment: null, createdAt: new Date('2026-11-18'), reviewer: { name: 'Vikram' } },
      ]);

      const res = await request(app).get('/api/reviews/user/farmer-1');
      expect(res.status).toBe(200);
      expect(res.body.rating).toEqual({ avg: 4.6, count: 2 });
      expect(res.body.reviews).toHaveLength(2);
      expect(res.body.reviews[0].reviewer).toEqual({ name: 'Asha' });
      expect(res.body.reviews[1].reviewer).toEqual({ name: 'Vikram' });
    });
  });
});
