import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { getJwtSecret, getGoogleClientId } from '../config/env';
import { HttpError } from '../lib/httpError';
import { signToken, type JwtLocation } from '../services/authService';
import {
  signGoogleOnboardingToken,
  verifyGoogleIdToken,
  verifyGoogleOnboardingToken,
} from '../services/googleAuthService';
import { authenticate, AuthRequest } from '../middleware/auth';

const RegisterSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  mobile: z.string().optional(),
  password: z.string().min(6),
  role: z.enum(['FARMER', 'BUYER']).default('FARMER'),
  // Optional profile fields
  district: z.string().optional(),
  state: z.string().optional(),
  village: z.string().optional(),
  companyName: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

const LocationSchema = z
  .object({
    state: z.string().min(2).max(60),
    district: z.string().min(2).max(60),
    village: z.string().max(80).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
  })
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    message: 'latitude and longitude must be given together',
  });

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

const GoogleAuthSchema = z.object({
  idToken: z.string().min(20),
});

const GoogleCompleteSchema = z
  .object({
    pendingToken: z.string().min(20),
    role: z.enum(['FARMER', 'BUYER']).default('BUYER'),
    district: z.string().trim().min(2).max(60),
    state: z.string().trim().min(2).max(60),
    village: z.string().trim().max(80).optional(),
    companyName: z.string().trim().max(100).optional(),
    mobile: z.string().trim().max(20).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
  })
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    message: 'latitude and longitude must be given together',
  });

function buildProfileRelation(input: {
  role: 'FARMER' | 'BUYER';
  district?: string;
  state?: string;
  village?: string;
  companyName?: string;
  latitude?: number;
  longitude?: number;
}) {
  const { role, district, state, village, companyName, latitude, longitude } = input;
  if (!district || !state) return {};
  if (role === 'FARMER') {
    return {
      farmerProfile: {
        create: { district, state, village, latitude, longitude },
      },
    };
  }
  return {
    buyerProfile: {
      create: { district, state, companyName, latitude, longitude },
    },
  };
}

function sendAuthHttpError(res: Response, err: unknown): boolean {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra ?? {}) });
    return true;
  }
  return false;
}

export function createAuthRouter(env?: NodeJS.ProcessEnv): Router {
  const router = Router();
  const activeEnv = () => env ?? process.env;

  router.post('/register', async (req: Request, res: Response): Promise<void> => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    const { name, email, mobile, password, role, district, state, village, companyName, latitude, longitude } = parsed.data;

    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: {
        name,
        email,
        mobile,
        passwordHash,
        role,
        ...buildProfileRelation({ role, district, state, village, companyName, latitude, longitude }),
      },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    });

    const loc: JwtLocation | undefined =
      state && district
        ? {
            state,
            district,
            ...(village ? { village } : {}),
            ...(latitude !== undefined && longitude !== undefined ? { latitude, longitude } : {}),
            syncedAt: Date.now(),
          }
        : undefined;
    const token = signToken({ id: user.id, email: user.email, role: user.role, name: user.name, ...(loc ? { loc } : {}) });
    res.status(201).json({ user, token });
  });

  router.post('/login', async (req: Request, res: Response): Promise<void> => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    const rawEmail = parsed.data.email.trim();
    const lowerEmail = rawEmail.toLowerCase();
    const loginSelect = {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      passwordHash: true,
      farmerProfile: { select: { state: true, district: true, village: true, latitude: true, longitude: true, updatedAt: true } },
      buyerProfile: { select: { state: true, district: true, latitude: true, longitude: true, updatedAt: true } },
    } as const;
    const user =
      (await prisma.user.findUnique({ where: { email: rawEmail }, select: loginSelect })) ??
      (lowerEmail !== rawEmail ? await prisma.user.findUnique({ where: { email: lowerEmail }, select: loginSelect }) : null);

    if (!user || !user.isActive || !user.passwordHash) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const existingProfile = user.role === 'FARMER' ? user.farmerProfile : user.role === 'BUYER' ? user.buyerProfile : null;
    const loc: JwtLocation | undefined =
      existingProfile?.state && existingProfile?.district
        ? {
            state: existingProfile.state,
            district: existingProfile.district,
            latitude: existingProfile.latitude ?? null,
            longitude: existingProfile.longitude ?? null,
            syncedAt: existingProfile.updatedAt ? new Date(existingProfile.updatedAt).getTime() : Date.now(),
          }
        : undefined;
    const token = signToken({ id: user.id, email: user.email, role: user.role, name: user.name, ...(loc ? { loc } : {}) });
    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      token,
    });
  });

  router.post('/google', async (req: Request, res: Response): Promise<void> => {
    const parsed = GoogleAuthSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    const clientId = getGoogleClientId(activeEnv());
    if (!clientId) {
      res.status(503).json({ error: 'Google sign-in is not configured on the server', code: 'GOOGLE_AUTH_NOT_CONFIGURED' });
      return;
    }

    let claims;
    try {
      claims = await verifyGoogleIdToken(parsed.data.idToken, clientId);
    } catch (err) {
      if (sendAuthHttpError(res, err)) return;
      throw err;
    }

    const existing =
      (await prisma.user.findUnique({
        where: { googleSub: claims.sub },
        include: { farmerProfile: true, buyerProfile: true },
      })) ??
      (await prisma.user.findUnique({
        where: { email: claims.email },
        include: { farmerProfile: true, buyerProfile: true },
      }));

    if (existing) {
      if (!existing.isActive) {
        res.status(401).json({ error: 'Account is disabled', code: 'ACCOUNT_INACTIVE' });
        return;
      }
      if (existing.googleSub && existing.googleSub !== claims.sub) {
        res.status(409).json({
          error: 'This email is already linked to a different Google account',
          code: 'GOOGLE_ACCOUNT_MISMATCH',
        });
        return;
      }
      if (!existing.googleSub) {
        await prisma.user.update({
          where: { id: existing.id },
          data: {
            googleSub: claims.sub,
            authProvider: existing.passwordHash ? 'BOTH' : 'GOOGLE',
          },
        });
      }

      const googleProfile = existing.role === 'FARMER' ? existing.farmerProfile : existing.role === 'BUYER' ? existing.buyerProfile : null;
      const loc: JwtLocation | undefined =
        googleProfile?.state && googleProfile?.district
          ? {
              state: googleProfile.state,
              district: googleProfile.district,
              latitude: googleProfile.latitude ?? null,
              longitude: googleProfile.longitude ?? null,
              syncedAt: googleProfile.updatedAt ? new Date(googleProfile.updatedAt).getTime() : Date.now(),
            }
          : undefined;
      const token = signToken({
        id: existing.id,
        email: existing.email,
        role: existing.role,
        name: existing.name,
        ...(loc ? { loc } : {}),
      });
      res.json({
        status: 'SIGNED_IN',
        user: { id: existing.id, name: existing.name, email: existing.email, role: existing.role },
        token,
      });
      return;
    }

    // Ensure JWT secret cache is initialized cleanly when issuing onboarding tokens
    getJwtSecret();
    const pendingToken = signGoogleOnboardingToken({
      sub: claims.sub,
      email: claims.email,
      name: claims.name,
    });
    res.json({
      status: 'NEEDS_ONBOARDING',
      pendingToken,
      profile: {
        email: claims.email,
        name: claims.name,
        ...(claims.picture ? { picture: claims.picture } : {}),
      },
    });
  });

  router.post('/google/complete', async (req: Request, res: Response): Promise<void> => {
    const parsed = GoogleCompleteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }

    let claims;
    try {
      claims = verifyGoogleOnboardingToken(parsed.data.pendingToken);
    } catch (err) {
      if (sendAuthHttpError(res, err)) return;
      throw err;
    }

    const { role, district, state, village, companyName, mobile, latitude, longitude } = parsed.data;

    try {
      const user = await prisma.$transaction(async (tx) => {
        const dupSub = await tx.user.findUnique({ where: { googleSub: claims.sub } });
        const dupEmail = dupSub ?? (await tx.user.findUnique({ where: { email: claims.email } }));
        if (dupEmail) {
          throw new HttpError(409, 'ACCOUNT_EXISTS', 'Account already exists. Please sign in again.');
        }

        return tx.user.create({
          data: {
            name: claims.name,
            email: claims.email,
            mobile: mobile || undefined,
            passwordHash: null,
            googleSub: claims.sub,
            authProvider: 'GOOGLE',
            role,
            ...buildProfileRelation({ role, district, state, village, companyName, latitude, longitude }),
          },
          select: { id: true, name: true, email: true, role: true, createdAt: true },
        });
      });

      const loc: JwtLocation = {
        state,
        district,
        ...(village ? { village } : {}),
        ...(latitude !== undefined && longitude !== undefined ? { latitude, longitude } : {}),
        syncedAt: Date.now(),
      };
      const token = signToken({ id: user.id, email: user.email, role: user.role, name: user.name, loc });
      res.status(201).json({ user, token });
    } catch (err) {
      if (sendAuthHttpError(res, err)) return;
      if ((err as { code?: string })?.code === 'P2002') {
        res.status(409).json({ error: 'Account already exists. Please sign in again.', code: 'ACCOUNT_EXISTS' });
        return;
      }
      throw err;
    }
  });

  router.get('/me', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        name: true,
        email: true,
        mobile: true,
        role: true,
        createdAt: true,
        farmerProfile: true,
        buyerProfile: true,
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ user });
  });

  // PATCH /api/auth/location - set district/state (and optional coordinates) used for distance and batching
  router.patch('/location', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
    const parsed = LocationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    const { state, district, village, latitude, longitude } = parsed.data;
    const role = req.user!.role;
    const loc: JwtLocation = {
      state,
      district,
      ...(village !== undefined ? { village } : {}),
      latitude: latitude ?? null,
      longitude: longitude ?? null,
      syncedAt: Date.now(),
    };
    const issueLocationToken = () =>
      signToken({
        id: req.user!.id,
        email: req.user!.email,
        role: req.user!.role,
        name: req.user!.name,
        loc,
      });
    if (role === 'FARMER') {
      const profile = await prisma.farmerProfile.upsert({
        where: { userId: req.user!.id },
        create: { userId: req.user!.id, state, district, village, latitude, longitude },
        update: { state, district, ...(village !== undefined ? { village } : {}), latitude: latitude ?? null, longitude: longitude ?? null },
      });
      res.json({ profile, token: issueLocationToken() });
    } else if (role === 'BUYER') {
      const profile = await prisma.buyerProfile.upsert({
        where: { userId: req.user!.id },
        create: { userId: req.user!.id, state, district, latitude, longitude },
        update: { state, district, latitude: latitude ?? null, longitude: longitude ?? null },
      });
      res.json({ profile, token: issueLocationToken() });
    } else {
      res.status(400).json({ error: 'Only farmers and buyers have a location profile' });
    }
  });

  return router;
}

export default createAuthRouter();
