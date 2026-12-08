import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { getJwtSecret } from '../config/env';
import type { JwtLocation } from '../services/authService';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    name: string;
  };
}

function isEphemeralVercelDb(): boolean {
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const dbUrl = (process.env.DATABASE_URL ?? '').trim();
  return isServerless && !dbUrl.startsWith('postgres://') && !dbUrl.startsWith('postgresql://');
}

async function syncEphemeralLocationProfile(userId: string, role: string, loc?: JwtLocation): Promise<void> {
  if (!loc?.state || !loc?.district) return;
  try {
    if (role === 'BUYER') {
      const delegate = (prisma as unknown as { buyerProfile?: typeof prisma.buyerProfile }).buyerProfile;
      if (!delegate?.upsert) return;
      const existing = delegate.findUnique ? await delegate.findUnique({ where: { userId } }) : null;
      const existingUpdatedMs = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
      if (!existing || (typeof loc.syncedAt === 'number' && loc.syncedAt > existingUpdatedMs)) {
        await delegate.upsert({
          where: { userId },
          create: {
            userId,
            state: loc.state,
            district: loc.district,
            latitude: loc.latitude ?? null,
            longitude: loc.longitude ?? null,
          },
          update: {
            state: loc.state,
            district: loc.district,
            latitude: loc.latitude ?? null,
            longitude: loc.longitude ?? null,
          },
        });
      }
    } else if (role === 'FARMER') {
      const delegate = (prisma as unknown as { farmerProfile?: typeof prisma.farmerProfile }).farmerProfile;
      if (!delegate?.upsert) return;
      const existing = delegate.findUnique ? await delegate.findUnique({ where: { userId } }) : null;
      const existingUpdatedMs = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
      if (!existing || (typeof loc.syncedAt === 'number' && loc.syncedAt > existingUpdatedMs)) {
        await delegate.upsert({
          where: { userId },
          create: {
            userId,
            state: loc.state,
            district: loc.district,
            ...(loc.village ? { village: loc.village } : {}),
            latitude: loc.latitude ?? null,
            longitude: loc.longitude ?? null,
          },
          update: {
            state: loc.state,
            district: loc.district,
            ...(loc.village !== undefined ? { village: loc.village } : {}),
            latitude: loc.latitude ?? null,
            longitude: loc.longitude ?? null,
          },
        });
      }
    }
  } catch {
    // Non-fatal in serverless or mock contexts.
  }
}

async function resolveUser(token: string): Promise<AuthRequest['user'] | null> {
  const decoded = jwt.verify(token, getJwtSecret()) as {
    id?: string;
    email?: string;
    role?: string;
    name?: string;
    purpose?: string;
    loc?: JwtLocation;
  };
  if (!decoded.id || decoded.purpose === 'google_onboarding') return null;

  const user = await prisma.user.findUnique({
    where: { id: decoded.id },
    select: { id: true, email: true, role: true, name: true, isActive: true },
  });
  if (user) {
    if (!user.isActive) return null;
    if (isEphemeralVercelDb()) {
      await syncEphemeralLocationProfile(user.id, user.role, decoded.loc);
    }
    return { id: user.id, email: user.email, role: user.role, name: user.name };
  }

  // On Vercel without DATABASE_URL, each serverless container has its own ephemeral /tmp SQLite copy.
  // A cryptographically verified JWT signed with JWT_SECRET remains valid across containers.
  if (isEphemeralVercelDb() && decoded.email && decoded.role && decoded.name) {
    let resolvedId = decoded.id;
    try {
      await prisma.user.upsert({
        where: { id: decoded.id },
        update: {},
        create: {
          id: decoded.id,
          email: decoded.email,
          name: decoded.name,
          role: decoded.role,
          passwordHash: 'serverless-jwt-synced',
          isActive: true,
        },
      });
    } catch {
      try {
        const byEmail = await prisma.user.findUnique({
          where: { email: decoded.email },
          select: { id: true, role: true, isActive: true },
        });
        if (byEmail) {
          if (!byEmail.isActive) return null;
          resolvedId = byEmail.id;
        }
      } catch {
        // Non-fatal; JWT claims are already verified.
      }
    }
    await syncEphemeralLocationProfile(resolvedId, decoded.role, decoded.loc);
    return { id: resolvedId, email: decoded.email, role: decoded.role, name: decoded.name };
  }

  return null;
}

export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No token provided' });
    return;
  }
  try {
    const user = await resolveUser(authHeader.substring(7));
    if (!user) {
      res.status(401).json({ error: 'Invalid or inactive user' });
      return;
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
};

/**
 * Attaches req.user when a valid token is present, otherwise continues anonymously.
 * Use on public routes that behave differently for signed-in users (e.g. farmerOnly).
 */
export const optionalAuth = async (req: AuthRequest, _res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const user = await resolveUser(authHeader.substring(7));
      if (user) req.user = user;
    } catch {
      // invalid token on an optional route: treat as anonymous
    }
  }
  next();
};
