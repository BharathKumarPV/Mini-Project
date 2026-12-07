import { Router, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate, AuthRequest } from '../middleware/auth';
import { ratingsFor } from '../services/ratings';

const router = Router();

const ReviewSchema = z.object({
  orderId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
});

// POST /api/reviews - only after the order is COMPLETED, only by that order's buyer or farmer
router.post('/', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = ReviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }
  const { orderId, rating, comment } = parsed.data;
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const uid = req.user!.id;
  if (uid !== order.buyerId && uid !== order.farmerId) {
    res.status(403).json({ error: 'Only the buyer or farmer of this order can review it' });
    return;
  }
  if (order.status !== 'COMPLETED') {
    res.status(409).json({ error: 'Reviews are allowed only after the order is COMPLETED' });
    return;
  }
  const revieweeId = uid === order.buyerId ? order.farmerId : order.buyerId;
  const existing = await prisma.review.findUnique({ where: { orderId_reviewerId: { orderId, reviewerId: uid } } });
  if (existing) {
    res.status(409).json({ error: 'You have already reviewed this order' });
    return;
  }
  try {
    const review = await prisma.review.create({ data: { orderId, reviewerId: uid, revieweeId, rating, comment } });
    res.status(201).json({ review });
  } catch (e: unknown) {
    if ((e as { code?: string })?.code === 'P2002') {
      res.status(409).json({ error: 'You have already reviewed this order' });
      return;
    }
    throw e;
  }
});

// GET /api/reviews/user/:id - rating summary + recent reviews received (public; first names only)
router.get('/user/:id', async (req, res: Response): Promise<void> => {
  const [summary, reviews] = await Promise.all([
    ratingsFor([req.params.id]),
    prisma.review.findMany({
      where: { revieweeId: req.params.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, rating: true, comment: true, createdAt: true, reviewer: { select: { name: true } } },
    }),
  ]);
  res.json({
    rating: summary[req.params.id],
    reviews: reviews.map((r: (typeof reviews)[number]) => ({ ...r, reviewer: { name: String(r.reviewer.name).split(' ')[0] } })),
  });
});

export default router;
