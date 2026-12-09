import { Router, Response } from 'express';
import { prisma } from '../lib/prisma';
import { parsePagination, prismaErrorCode } from '../lib/query';
import { authenticate, AuthRequest } from '../middleware/auth';
import { requireAdmin } from '../middleware/roles';
import { syncMandiData, getSyncStatus } from '../services/syncService';
import { dataGovProvider } from '../services/dataGovProvider';
import { lockBatchManually, lockDueBatches } from '../services/batching';
import { pricing } from '../config/pricing';

const router = Router();

// GET /api/admin/stats
router.get('/stats', authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  const [users, markets, commodities, products, orders, prices] = await Promise.all([
    prisma.user.count(),
    prisma.market.count(),
    prisma.commodity.count(),
    prisma.product.count({ where: { isActive: true } }),
    prisma.order.count(),
    prisma.marketPrice.count(),
  ]);

  const syncStatus = await getSyncStatus();

  res.json({ users, markets, commodities, products, orders, prices, syncStatus });
});

// GET /api/admin/overview - batches, order status counts, orders above the reference threshold
router.get('/overview', authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  await lockDueBatches().catch(() => undefined);
  const [batchGroups, orderGroups, batches, above] = await Promise.all([
    prisma.batch.groupBy({ by: ['status'], _count: { id: true }, _sum: { totalKg: true } }),
    prisma.order.groupBy({ by: ['status'], _count: { id: true } }),
    prisma.batch.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        commodity: { select: { name: true } },
        farmer: { select: { name: true } },
        _count: { select: { orders: true } },
      },
    }),
    prisma.order.findMany({
      where: { pctVsReference: { gt: pricing.thresholdPct }, status: { not: 'CANCELLED' } },
      orderBy: { pctVsReference: 'desc' },
      take: 50,
      select: {
        id: true, status: true, pctVsReference: true, decision: true, acknowledgedAboveReference: true, totalPaise: true, createdAt: true, fulfilment: true,
        buyer: { select: { name: true } }, farmer: { select: { name: true } },
        items: { select: { quantityKg: true, product: { select: { title: true } } } },
      },
    }),
  ]);
  const statusCounts: Record<string, number> = {};
  for (const g of orderGroups) statusCounts[g.status] = g._count.id;
  const batchSummary: Record<string, { count: number; totalKg: number }> = {};
  for (const g of batchGroups) batchSummary[g.status] = { count: g._count.id, totalKg: g._sum.totalKg ?? 0 };
  res.json({ thresholdPct: pricing.thresholdPct, orderStatusCounts: statusCounts, batchSummary, batches, ordersAboveThreshold: above });
});

// POST /api/admin/batches/:id/lock - lock an OPEN batch now
router.post('/batches/:id/lock', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const r = await lockBatchManually(req.params.id);
  if ('error' in r) {
    if (r.error === 'NOT_FOUND') res.status(404).json({ error: 'Batch not found' });
    else res.status(409).json({ error: `Batch is ${r.status}, only OPEN batches can be locked` });
    return;
  }
  res.json({ result: r.result });
});

// POST /api/admin/batches/:id/status - transition batch status between LOCKED, DISPATCHED, and DELIVERED
router.post('/batches/:id/status', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const next = String(req.body?.status ?? '');
  const allowed: Record<string, string> = { DISPATCHED: 'LOCKED', DELIVERED: 'DISPATCHED' };
  if (!(next in allowed)) {
    res.status(400).json({ error: 'status must be DISPATCHED or DELIVERED' });
    return;
  }
  const g = await prisma.batch.updateMany({ where: { id: req.params.id, status: allowed[next] }, data: { status: next } });
  if (g.count !== 1) {
    res.status(409).json({ error: `Batch must be ${allowed[next]} to become ${next}` });
    return;
  }
  res.json({ success: true });
});

// GET /api/admin/users
router.get('/users', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const { page = '1', limit = '20', role, search } = req.query;
  const { page: pageNum, limit: limitNum, skip } = parsePagination(page, limit, 20, 100);

  const where: Record<string, unknown> = {};
  if (role) where.role = String(role).toUpperCase();
  if (search) {
    where.OR = [
      { name: { contains: String(search) } },
      { email: { contains: String(search) } },
    ];
  }

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, name: true, email: true, mobile: true, role: true, isActive: true, createdAt: true,
        farmerProfile: { select: { district: true, state: true } },
        buyerProfile: { select: { district: true, state: true, companyName: true } },
        _count: { select: { products: true, ordersAsBuyer: true, ordersAsFarmer: true } },
      },
    }),
    prisma.user.count({ where }),
  ]);

  res.json({ data: users, pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) } });
});

// PATCH /api/admin/users/:id
router.patch('/users/:id', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const { isActive, role } = req.body;
  if (role !== undefined && !['FARMER', 'BUYER', 'ADMIN'].includes(role)) {
    res.status(400).json({ error: 'Invalid role' });
    return;
  }
  if (isActive !== undefined && typeof isActive !== 'boolean') {
    res.status(400).json({ error: 'isActive must be boolean' });
    return;
  }
  try {
    const updated = await prisma.user.update({
      where: { id: req.params.id },
      data: {
        ...(isActive !== undefined ? { isActive } : {}),
        ...(role ? { role } : {}),
      },
      select: { id: true, name: true, email: true, role: true, isActive: true },
    });
    res.json({ user: updated });
  } catch (err) {
    if (prismaErrorCode(err) === 'P2025') {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    throw err;
  }
});

// POST /api/admin/sync - trigger data sync
router.post('/sync', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!dataGovProvider.isConfigured()) {
    res.status(400).json({ error: 'DATA_GOV_API_KEY is not configured on the server.' });
    return;
  }

  const { states } = req.body as { states?: string[] };

  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const result = await syncMandiData(states);
    res.json({
      message: `Synced ${result.imported.toLocaleString('en-IN')} AGMARKNET price records`,
      imported: result.imported,
      errors: result.errors.length,
      duration: result.duration,
      apiConfigured: true,
    });
    return;
  }

  // Fire and forget sync in persistent server runtime
  syncMandiData(states).then((result) => {
    console.log(`[Admin Sync] Completed: ${result.imported} records, ${result.errors.length} errors`);
  }).catch((err) => {
    console.error('[Admin Sync] Failed:', err);
  });

  res.json({ message: 'Sync started in background', apiConfigured: true });
});

// GET /api/admin/sync/status
router.get('/sync/status', authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  const status = await getSyncStatus();
  res.json(status);
});

// GET /api/admin/sync/logs
router.get('/sync/logs', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const { page = '1', limit = '20' } = req.query;
  const { page: pageNum, limit: limitNum, skip } = parsePagination(page, limit, 20, 50);

  const [logs, total] = await Promise.all([
    prisma.dataSyncLog.findMany({
      skip,
      take: limitNum,
      orderBy: { startedAt: 'desc' },
      include: { dataSource: { select: { name: true } } },
    }),
    prisma.dataSyncLog.count(),
  ]);

  res.json({ data: logs, pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) } });
});

// DELETE /api/admin/products/:id - hard delete
router.delete('/products/:id', authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    await prisma.product.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  } catch (err) {
    const code = prismaErrorCode(err);
    if (code === 'P2025') {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    if (code === 'P2003') {
      res.status(409).json({ error: 'Cannot delete a product referenced by existing orders; deactivate it instead' });
      return;
    }
    throw err;
  }
});

export default router;
