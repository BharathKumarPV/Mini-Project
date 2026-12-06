import { Router, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate, optionalAuth, AuthRequest } from '../middleware/auth';
import { requireFarmer } from '../middleware/roles';
import { canonicalUnit, isWeightUnit, kgPerUnit, toKg } from '../lib/units';
import { toPaise } from '../lib/money';
import { resolveLocation, isValidLatLng } from '../lib/geo';
import { round3 } from '../services/quantity';
import { ratingsFor } from '../services/ratings';
import { findLocalMandiPrice, buildPriceComparison } from '../services/marketReference';
import { computeOffers } from '../services/offers';

const router = Router();

const UnitSchema = z
  .string()
  .refine((u) => canonicalUnit(u) !== null, 'Unsupported unit (use KG, Quintal, Tonne, Box, Dozen or Piece)')
  .transform((u) => canonicalUnit(u) as string);

export const ProductSchema = z.object({
  commodityId: z.string().min(1),
  title: z.string().min(3).max(120),
  description: z.string().max(1000).optional(),
  quantity: z.number().positive(),
  unit: UnitSchema.default('Quintal'),
  price: z.number().positive(),
  images: z.array(z.string()).max(10).optional(),
  location: z.string().min(2).max(200),
});

/** Whitelist for PATCH: only these fields can ever be written. farmerId / isDemo / commodityId are never accepted. */
export const ProductUpdateSchema = ProductSchema.pick({
  title: true, description: true, quantity: true, unit: true, price: true, images: true, location: true,
})
  .partial()
  .extend({ isActive: z.boolean().optional() });

function withDerived<T extends { price: number; unit: string }>(p: T) {
  const f = kgPerUnit(p.unit);
  return { ...p, pricePerKg: f === null ? null : Math.round((p.price / f) * 100) / 100 };
}

// GET /api/marketplace/products
router.get('/products', optionalAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { commodity, state, search, page = '1', limit = '20', farmerOnly } = req.query;

  const pageNum = Math.max(1, parseInt(String(page)) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(limit)) || 20));
  const skip = (pageNum - 1) * limitNum;

  const where: Record<string, unknown> = { isActive: true };

  if (farmerOnly === 'true') {
    if (!req.user) {
      res.status(401).json({ error: 'Sign in to view your own listings' });
      return;
    }
    where.farmerId = req.user.id;
  }

  if (commodity) {
    where.commodity = {
      OR: [
        { name: { contains: String(commodity) } },
        { normalizedName: { contains: String(commodity).toLowerCase().replace(/\s+/g, '_') } },
      ],
    };
  }
  if (state) where.location = { contains: String(state) };
  if (search) {
    where.OR = [
      { title: { contains: String(search) } },
      { description: { contains: String(search) } },
      { location: { contains: String(search) } },
    ];
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { createdAt: 'desc' },
      include: {
        commodity: { select: { id: true, name: true, category: true, unit: true } },
        farmer: { select: { id: true, name: true } },
        _count: { select: { favorites: true } },
      },
    }),
    prisma.product.count({ where }),
  ]);

  const ratings = await ratingsFor([...new Set(products.map((p: (typeof products)[number]) => p.farmerId))] as string[]);
  res.json({
    data: products.map((p: (typeof products)[number]) => ({ ...withDerived(p), farmerRating: ratings[p.farmerId] })),
    pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
  });
});

const OffersQuery = z.object({
  commodityId: z.string().min(1),
  qtyKg: z.coerce.number().positive().max(1_000_000),
  buyerLat: z.coerce.number().optional(),
  buyerLng: z.coerce.number().optional(),
  state: z.string().optional(),
  district: z.string().optional(),
  radiusKm: z.coerce.number().positive().max(5000).optional(),
  fulfilment: z.enum(['SINGLE', 'BATCH']).optional(),
  lastMile: z.enum(['DOORSTEP', 'COMMUNITY_DROP']).optional(),
  referencePricePerKg: z.coerce.number().positive().optional(),
});

// GET /api/marketplace/offers?commodityId=&qtyKg=&buyerLat=&buyerLng=&radiusKm=
// Cluster sourcing: farmers ranked by landed all-in price, not by sticker price.
router.get('/offers', optionalAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = OffersQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }
  const q = parsed.data;

  let state = q.state ?? null;
  let district = q.district ?? null;
  let profile: { state?: string | null; district?: string | null; latitude?: number | null; longitude?: number | null } | null = null;
  if (req.user && !(q.buyerLat !== undefined && q.buyerLng !== undefined && q.state && q.district)) {
    profile = await prisma.buyerProfile.findUnique({ where: { userId: req.user.id } });
    state = state ?? profile?.state ?? null;
    district = district ?? profile?.district ?? null;
  }

  let buyerLoc = null as ReturnType<typeof resolveLocation>;
  if (q.buyerLat !== undefined || q.buyerLng !== undefined) {
    if (!isValidLatLng(q.buyerLat, q.buyerLng)) {
      res.status(400).json({ error: 'buyerLat and buyerLng must both be valid coordinates' });
      return;
    }
    buyerLoc = { lat: q.buyerLat as number, lng: q.buyerLng as number, source: 'coordinates' };
  } else {
    buyerLoc = resolveLocation({ latitude: profile?.latitude, longitude: profile?.longitude, state, district });
  }
  if (!buyerLoc) {
    res.status(400).json({ error: 'Buyer location required: pass buyerLat & buyerLng, or state & district, or sign in with a saved location.', code: 'LOCATION_REQUIRED' });
    return;
  }

  const commodity = await prisma.commodity.findUnique({ where: { id: q.commodityId }, select: { id: true, name: true } });
  if (!commodity) {
    res.status(404).json({ error: 'Commodity not found' });
    return;
  }

  const result = await computeOffers({
    commodityId: q.commodityId,
    qtyKg: q.qtyKg,
    buyerLoc,
    buyerState: state,
    buyerDistrict: district,
    radiusKm: q.radiusKm,
    fulfilment: q.fulfilment,
    lastMile: q.lastMile,
    referencePricePerKg: q.referencePricePerKg,
  });
  res.json({
    commodity,
    qtyKg: q.qtyKg,
    buyerLocationSource: buyerLoc.source,
    rankedBy: 'landed all-in price per kg (not listing price)',
    ...result,
  });
});

// GET /api/marketplace/farmers/:id  (public farmer page: no contact details, no coordinates)
router.get('/farmers/:id', async (req, res: Response): Promise<void> => {
  const farmer = await prisma.user.findFirst({
    where: { id: req.params.id, role: 'FARMER', isActive: true },
    select: {
      id: true, name: true, createdAt: true,
      farmerProfile: { select: { village: true, district: true, state: true, bio: true } },
    },
  });
  if (!farmer) {
    res.status(404).json({ error: 'Farmer not found' });
    return;
  }
  const [ratings, reviews, products] = await Promise.all([
    ratingsFor([farmer.id]),
    prisma.review.findMany({
      where: { revieweeId: farmer.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, rating: true, comment: true, createdAt: true, reviewer: { select: { name: true } } },
    }),
    prisma.product.findMany({
      where: { farmerId: farmer.id, isActive: true },
      orderBy: { createdAt: 'desc' },
      include: {
        commodity: { select: { id: true, name: true, category: true, unit: true } },
        farmer: { select: { id: true, name: true } },
      },
    }),
  ]);
  res.json({
    farmer,
    rating: ratings[farmer.id],
    reviews: reviews.map((r: (typeof reviews)[number]) => ({ ...r, reviewer: { name: String(r.reviewer.name).split(' ')[0] } })),
    products: products.map(withDerived),
  });
});

// GET /api/marketplace/products/:id
router.get('/products/:id', optionalAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const product = await prisma.product.findUnique({
    where: { id: req.params.id },
    include: {
      commodity: { select: { id: true, name: true, category: true, unit: true } },
      farmer: {
        select: { id: true, name: true, farmerProfile: { select: { village: true, district: true, state: true } } },
      },
      _count: { select: { favorites: true } },
    },
  });

  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }

  let buyerPlace: { state?: string | null; district?: string | null } = {
    state: typeof req.query.state === 'string' ? req.query.state : null,
    district: typeof req.query.district === 'string' ? req.query.district : null,
  };
  if (!buyerPlace.state && !buyerPlace.district && req.user) {
    const bp = await prisma.buyerProfile.findUnique({ where: { userId: req.user.id } });
    if (bp) buyerPlace = { state: bp.state, district: bp.district };
  }

  const found = await findLocalMandiPrice(product.commodityId, buyerPlace, product.farmer.farmerProfile ?? undefined);
  const priceComparison = buildPriceComparison({ price: product.price, unit: product.unit }, found);
  const ratings = await ratingsFor([product.farmerId]);

  res.json({
    product: withDerived(product),
    farmerRating: ratings[product.farmerId],
    priceComparison,
    // kept for older clients; prefer priceComparison
    latestMarketPrice: found?.price ?? null,
  });
});

// POST /api/marketplace/products - create product (farmer only)
router.post('/products', authenticate, requireFarmer, async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = ProductSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }

  const { images, ...data } = parsed.data;
  const commodity = await prisma.commodity.findUnique({ where: { id: data.commodityId }, select: { id: true } });
  if (!commodity) {
    res.status(400).json({ error: 'Unknown commodity' });
    return;
  }
  const kg = toKg(data.quantity, data.unit);
  const product = await prisma.product.create({
    data: {
      ...data,
      pricePaise: toPaise(data.price),
      quantityKg: kg === null ? null : round3(kg),
      images: images ? JSON.stringify(images) : null,
      farmerId: req.user!.id,
      isDemo: false, // server-controlled
    },
    include: { commodity: { select: { id: true, name: true } } },
  });

  res.status(201).json({ product });
});

// PATCH /api/marketplace/products/:id
router.patch('/products/:id', authenticate, requireFarmer, async (req: AuthRequest, res: Response): Promise<void> => {
  const product = await prisma.product.findUnique({ where: { id: req.params.id } });
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  if (product.farmerId !== req.user!.id && req.user!.role !== 'ADMIN') {
    res.status(403).json({ error: 'Not authorized to update this product' });
    return;
  }

  // zod strips every key not in the whitelist, so farmerId / isDemo / commodityId in the body are ignored.
  const parsed = ProductUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  if (Object.keys(d).length === 0) {
    res.status(400).json({ error: 'No updatable fields supplied (allowed: title, description, quantity, unit, price, images, location, isActive)' });
    return;
  }
  if (d.unit !== undefined && d.unit !== product.unit && (d.quantity === undefined || d.price === undefined)) {
    res.status(400).json({ error: 'Changing the unit also requires quantity and price in the new unit' });
    return;
  }

  const { images, ...rest } = d;
  const data: Record<string, unknown> = { ...rest };
  if (images !== undefined) data.images = JSON.stringify(images);
  if (d.price !== undefined) data.pricePaise = toPaise(d.price);
  if (d.quantity !== undefined || d.unit !== undefined) {
    const unit = d.unit ?? product.unit;
    const qty = d.quantity ?? product.quantity;
    data.quantity = qty;
    data.quantityKg = isWeightUnit(unit) ? round3(toKg(qty, unit) as number) : null;
  }

  const updated = await prisma.product.update({ where: { id: req.params.id }, data });
  res.json({ product: updated });
});

// DELETE /api/marketplace/products/:id
router.delete('/products/:id', authenticate, requireFarmer, async (req: AuthRequest, res: Response): Promise<void> => {
  const product = await prisma.product.findUnique({ where: { id: req.params.id } });
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  if (product.farmerId !== req.user!.id && req.user!.role !== 'ADMIN') {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  await prisma.product.update({ where: { id: req.params.id }, data: { isActive: false } });
  res.json({ success: true });
});

// POST /api/marketplace/products/:id/favorite
router.post('/products/:id/favorite', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const product = await prisma.product.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  const existing = await prisma.favorite.findUnique({
    where: { userId_productId: { userId: req.user!.id, productId: req.params.id } },
  });
  if (existing) {
    await prisma.favorite.delete({ where: { id: existing.id } });
    res.json({ favorited: false });
  } else {
    await prisma.favorite.create({ data: { userId: req.user!.id, productId: req.params.id } });
    res.json({ favorited: true });
  }
});

export default router;
