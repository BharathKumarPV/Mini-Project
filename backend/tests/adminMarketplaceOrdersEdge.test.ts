import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { signToken } from '../src/services/authService';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    market: {
      count: vi.fn(),
    },
    commodity: {
      count: vi.fn(),
      findUnique: vi.fn(),
    },
    product: {
      count: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    order: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    marketPrice: {
      count: vi.fn(),
    },
    dataSource: {
      findUnique: vi.fn(),
    },
    dataSyncLog: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    batch: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    favorite: {
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    buyerProfile: {
      findUnique: vi.fn(),
    },
  },
  isConfigured: vi.fn<() => boolean>(),
  syncMandiData: vi.fn<(states?: string[]) => Promise<{ imported: number; errors: string[]; duration: number }>>(),
  getSyncStatus: vi.fn<() => Promise<{ isConfigured: boolean; lastSync: Date | null; totalRecords: number; recentLogs: unknown[] }>>(),
}));

vi.mock('../src/lib/prisma', () => ({ prisma: mocks.prisma }));
vi.mock('../src/services/dataGovProvider', () => ({
  dataGovProvider: {
    isConfigured: mocks.isConfigured,
  },
}));
vi.mock('../src/services/syncService', () => ({
  syncMandiData: mocks.syncMandiData,
  getSyncStatus: mocks.getSyncStatus,
}));

import { createApp } from '../src/app';

describe('admin, marketplace, and orders route edge cases', () => {
  const app = createApp();
  let adminToken = '';
  let farmerToken = '';
  let otherFarmerToken = '';
  let buyerToken = '';

  beforeEach(() => {
    vi.clearAllMocks();
    adminToken = signToken({ id: 'admin-1', email: 'admin@test.local', role: 'ADMIN', name: 'Admin' });
    farmerToken = signToken({ id: 'farmer-1', email: 'farmer@test.local', role: 'FARMER', name: 'Farmer One' });
    otherFarmerToken = signToken({ id: 'farmer-2', email: 'farmer2@test.local', role: 'FARMER', name: 'Farmer Two' });
    buyerToken = signToken({ id: 'buyer-1', email: 'buyer@test.local', role: 'BUYER', name: 'Buyer One' });

    mocks.prisma.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      if (where.id === 'admin-1') return { id: 'admin-1', email: 'admin@test.local', role: 'ADMIN', name: 'Admin', isActive: true };
      if (where.id === 'farmer-1') return { id: 'farmer-1', email: 'farmer@test.local', role: 'FARMER', name: 'Farmer One', isActive: true };
      if (where.id === 'farmer-2') return { id: 'farmer-2', email: 'farmer2@test.local', role: 'FARMER', name: 'Farmer Two', isActive: true };
      if (where.id === 'buyer-1') return { id: 'buyer-1', email: 'buyer@test.local', role: 'BUYER', name: 'Buyer One', isActive: true };
      return null;
    });
    mocks.prisma.batch.findMany.mockResolvedValue([]);
    mocks.isConfigured.mockReturnValue(false);
    mocks.getSyncStatus.mockResolvedValue({ isConfigured: false, lastSync: null, totalRecords: 0, recentLogs: [] });
    mocks.syncMandiData.mockResolvedValue({ imported: 5, errors: [], duration: 12 });
  });

  describe('admin routes', () => {
    it('GET /api/admin/stats requires ADMIN and returns system counts + syncStatus', async () => {
      expect((await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${farmerToken}`)).status).toBe(403);

      mocks.prisma.user.count.mockResolvedValueOnce(10);
      mocks.prisma.market.count.mockResolvedValueOnce(20);
      mocks.prisma.commodity.count.mockResolvedValueOnce(30);
      mocks.prisma.product.count.mockResolvedValueOnce(40);
      mocks.prisma.order.count.mockResolvedValueOnce(50);
      mocks.prisma.marketPrice.count.mockResolvedValueOnce(60);
      mocks.getSyncStatus.mockResolvedValueOnce({
        isConfigured: true,
        lastSync: new Date('2026-11-20T00:00:00.000Z'),
        totalRecords: 60,
        recentLogs: [],
      });

      const res = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        users: 10,
        markets: 20,
        commodities: 30,
        products: 40,
        orders: 50,
        prices: 60,
        syncStatus: { isConfigured: true, totalRecords: 60 },
      });
    });

    it('POST /api/admin/batches/:id/status validates transitions for DISPATCHED and DELIVERED', async () => {
      const bad = await request(app)
        .post('/api/admin/batches/b-1/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'OPEN' });
      expect(bad.status).toBe(400);

      mocks.prisma.batch.updateMany.mockResolvedValueOnce({ count: 0 });
      const wrongState = await request(app)
        .post('/api/admin/batches/b-1/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'DISPATCHED' });
      expect(wrongState.status).toBe(409);
      expect(wrongState.body.error).toBe('Batch must be LOCKED to become DISPATCHED');

      mocks.prisma.batch.updateMany.mockResolvedValueOnce({ count: 1 });
      const dispatched = await request(app)
        .post('/api/admin/batches/b-1/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'DISPATCHED' });
      expect(dispatched.status).toBe(200);
      expect(dispatched.body).toEqual({ success: true });
      expect(mocks.prisma.batch.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'b-1', status: 'LOCKED' },
        data: { status: 'DISPATCHED' },
      });

      mocks.prisma.batch.updateMany.mockResolvedValueOnce({ count: 1 });
      const delivered = await request(app)
        .post('/api/admin/batches/b-1/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'DELIVERED' });
      expect(delivered.status).toBe(200);
      expect(mocks.prisma.batch.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'b-1', status: 'DISPATCHED' },
        data: { status: 'DELIVERED' },
      });
    });

    it('GET /api/admin/users filters by role and search, and PATCH /api/admin/users/:id validates inputs', async () => {
      mocks.prisma.user.findMany.mockResolvedValueOnce([{ id: 'u1', name: 'Ramesh', role: 'FARMER' }]);
      mocks.prisma.user.count.mockResolvedValueOnce(1);

      const listRes = await request(app)
        .get('/api/admin/users?role=farmer&search=Ramesh')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(listRes.status).toBe(200);
      expect(mocks.prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            role: 'FARMER',
            OR: [{ name: { contains: 'Ramesh' } }, { email: { contains: 'Ramesh' } }],
          },
        }),
      );

      const badRole = await request(app)
        .patch('/api/admin/users/u1')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'SUPERUSER' });
      expect(badRole.status).toBe(400);

      const badActive = await request(app)
        .patch('/api/admin/users/u1')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: 'false' });
      expect(badActive.status).toBe(400);

      mocks.prisma.user.update.mockResolvedValueOnce({ id: 'u1', name: 'Ramesh', email: 'r@x.in', role: 'BUYER', isActive: false });
      const ok = await request(app)
        .patch('/api/admin/users/u1')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'BUYER', isActive: false });
      expect(ok.status).toBe(200);
      expect(ok.body.user.isActive).toBe(false);
    });

    it('sync endpoints and admin product delete behave properly', async () => {
      mocks.isConfigured.mockReturnValueOnce(false);
      const unconfigured = await request(app)
        .post('/api/admin/sync')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ states: ['Maharashtra'] });
      expect(unconfigured.status).toBe(400);

      mocks.isConfigured.mockReturnValueOnce(true);
      const started = await request(app)
        .post('/api/admin/sync')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ states: ['Maharashtra'] });
      expect(started.status).toBe(200);
      expect(started.body).toEqual({ message: 'Sync started in background', apiConfigured: true });
      expect(mocks.syncMandiData).toHaveBeenCalledWith(['Maharashtra']);

      const syncStatus = await request(app)
        .get('/api/admin/sync/status')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(syncStatus.status).toBe(200);
      expect(syncStatus.body.isConfigured).toBe(false);

      mocks.prisma.dataSyncLog.findMany.mockResolvedValueOnce([{ id: 'log-1', status: 'SUCCESS' }]);
      mocks.prisma.dataSyncLog.count.mockResolvedValueOnce(1);
      const logs = await request(app).get('/api/admin/sync/logs').set('Authorization', `Bearer ${adminToken}`);
      expect(logs.status).toBe(200);
      expect(logs.body.data).toHaveLength(1);

      mocks.prisma.product.delete.mockResolvedValueOnce({ id: 'prod-1' });
      const del = await request(app).delete('/api/admin/products/prod-1').set('Authorization', `Bearer ${adminToken}`);
      expect(del.status).toBe(200);
      expect(del.body).toEqual({ success: true });
    });
  });

  describe('marketplace edge cases', () => {
    it('returns 404 for unknown product and unknown farmer', async () => {
      mocks.prisma.product.findUnique.mockResolvedValueOnce(null);
      expect((await request(app).get('/api/marketplace/products/missing')).status).toBe(404);

      mocks.prisma.user.findFirst.mockResolvedValueOnce(null);
      expect((await request(app).get('/api/marketplace/farmers/missing')).status).toBe(404);
    });

    it('DELETE /api/marketplace/products/:id enforces 404, 403, and soft-deletes for owner or admin', async () => {
      mocks.prisma.product.findUnique.mockResolvedValueOnce(null);
      expect((await request(app).delete('/api/marketplace/products/missing').set('Authorization', `Bearer ${farmerToken}`)).status).toBe(404);

      mocks.prisma.product.findUnique.mockResolvedValueOnce({ id: 'p-1', farmerId: 'farmer-1' });
      expect((await request(app).delete('/api/marketplace/products/p-1').set('Authorization', `Bearer ${otherFarmerToken}`)).status).toBe(403);

      mocks.prisma.product.findUnique.mockResolvedValueOnce({ id: 'p-1', farmerId: 'farmer-1' });
      mocks.prisma.product.update.mockResolvedValueOnce({ id: 'p-1', isActive: false });
      const ownerDel = await request(app).delete('/api/marketplace/products/p-1').set('Authorization', `Bearer ${farmerToken}`);
      expect(ownerDel.status).toBe(200);
      expect(ownerDel.body).toEqual({ success: true });
      expect(mocks.prisma.product.update).toHaveBeenLastCalledWith({ where: { id: 'p-1' }, data: { isActive: false } });

      mocks.prisma.product.findUnique.mockResolvedValueOnce({ id: 'p-1', farmerId: 'farmer-1' });
      mocks.prisma.product.update.mockResolvedValueOnce({ id: 'p-1', isActive: false });
      const adminDel = await request(app).delete('/api/marketplace/products/p-1').set('Authorization', `Bearer ${adminToken}`);
      expect(adminDel.status).toBe(200);
    });

    it('POST /api/marketplace/products/:id/favorite toggles favorited state', async () => {
      mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-1' });
      mocks.prisma.favorite.findUnique.mockResolvedValueOnce(null);
      mocks.prisma.favorite.create.mockResolvedValueOnce({ id: 'fav-1' });
      const addFav = await request(app)
        .post('/api/marketplace/products/p-1/favorite')
        .set('Authorization', `Bearer ${buyerToken}`);
      expect(addFav.status).toBe(200);
      expect(addFav.body).toEqual({ favorited: true });

      mocks.prisma.favorite.findUnique.mockResolvedValueOnce({ id: 'fav-1' });
      mocks.prisma.favorite.delete.mockResolvedValueOnce({ id: 'fav-1' });
      const removeFav = await request(app)
        .post('/api/marketplace/products/p-1/favorite')
        .set('Authorization', `Bearer ${buyerToken}`);
      expect(removeFav.status).toBe(200);
      expect(removeFav.body).toEqual({ favorited: false });
    });

    it('GET /api/marketplace/offers rejects invalid coordinates (400) and unknown commodity (404)', async () => {
      const badCoords = await request(app).get('/api/marketplace/offers?commodityId=c1&qtyKg=5&buyerLat=18.5');
      expect(badCoords.status).toBe(400);
      expect(badCoords.body.error).toContain('buyerLat and buyerLng');

      mocks.prisma.commodity.findUnique.mockResolvedValueOnce(null);
      const unknownComm = await request(app).get(
        '/api/marketplace/offers?commodityId=missing&qtyKg=5&buyerLat=18.52&buyerLng=73.85',
      );
      expect(unknownComm.status).toBe(404);
      expect(unknownComm.body.error).toBe('Commodity not found');
    });
  });

  describe('orders edge cases', () => {
    it('GET /api/orders scopes by role and validates status filter', async () => {
      const badStatus = await request(app)
        .get('/api/orders?status=NOT_A_STATUS')
        .set('Authorization', `Bearer ${buyerToken}`);
      expect(badStatus.status).toBe(400);

      mocks.prisma.order.findMany.mockResolvedValue([]);
      mocks.prisma.order.count.mockResolvedValue(0);

      await request(app).get('/api/orders?status=pending').set('Authorization', `Bearer ${farmerToken}`);
      expect(mocks.prisma.order.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { farmerId: 'farmer-1', status: 'PENDING' } }),
      );

      await request(app).get('/api/orders').set('Authorization', `Bearer ${buyerToken}`);
      expect(mocks.prisma.order.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { buyerId: 'buyer-1' } }),
      );

      await request(app).get('/api/orders').set('Authorization', `Bearer ${adminToken}`);
      expect(mocks.prisma.order.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: {} }),
      );
    });

    it('POST /api/orders/quote guards farmer role, validates body, handles missing product and non-weight units', async () => {
      expect((await request(app).post('/api/orders/quote').set('Authorization', `Bearer ${farmerToken}`).send({})).status).toBe(403);

      const badBody = await request(app)
        .post('/api/orders/quote')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ productId: '', quantity: 0 });
      expect(badBody.status).toBe(400);

      mocks.prisma.product.findFirst.mockResolvedValueOnce(null);
      const missingProd = await request(app)
        .post('/api/orders/quote')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ productId: 'p-missing', quantity: 2, unit: 'KG' });
      expect(missingProd.status).toBe(404);
      expect(missingProd.body.code).toBe('PRODUCT_NOT_FOUND');

      mocks.prisma.product.findFirst.mockResolvedValueOnce({
        id: 'p-dozen',
        unit: 'Dozen',
        quantity: 20,
        quantityKg: null,
        price: 60,
        pricePaise: 6000,
      });
      const nonWeight = await request(app)
        .post('/api/orders/quote')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ productId: 'p-dozen', quantity: 3, unit: 'Dozen' });
      expect(nonWeight.status).toBe(200);
      expect(nonWeight.body).toMatchObject({
        applicable: false,
        totalPaise: 18000,
      });
    });

    it('GET /api/orders/:id handles 404 and reveals both contacts to ADMIN while PENDING; POST /api/orders rejects FARMER', async () => {
      mocks.prisma.order.findUnique.mockResolvedValueOnce(null);
      expect((await request(app).get('/api/orders/missing').set('Authorization', `Bearer ${buyerToken}`)).status).toBe(404);

      mocks.prisma.order.findUnique.mockResolvedValueOnce({
        id: 'ord-1',
        buyerId: 'buyer-1',
        farmerId: 'farmer-1',
        status: 'PENDING',
        landedBreakdown: null,
        buyer: { id: 'buyer-1', name: 'Buyer One', mobile: '9111111111' },
        farmer: { id: 'farmer-1', name: 'Farmer One', mobile: '9222222222' },
        batch: null,
        items: [],
        reviews: [],
      });
      const adminView = await request(app).get('/api/orders/ord-1').set('Authorization', `Bearer ${adminToken}`);
      expect(adminView.status).toBe(200);
      expect(adminView.body.order.contactVisible).toBe(true);
      expect(adminView.body.order.buyer.mobile).toBe('9111111111');
      expect(adminView.body.order.farmer.mobile).toBe('9222222222');

      expect((await request(app).post('/api/orders').set('Authorization', `Bearer ${farmerToken}`).send({})).status).toBe(403);
      expect((await request(app).post('/api/orders').set('Authorization', `Bearer ${buyerToken}`).send({ items: [] })).status).toBe(400);
    });
  });
});
