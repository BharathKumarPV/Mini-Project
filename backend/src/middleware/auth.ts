import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { getJwtSecret } from '../config/env';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    name: string;
  };
}

async function resolveUser(token: string): Promise<AuthRequest['user'] | null> {
  const decoded = jwt.verify(token, getJwtSecret()) as { id: string };
  const user = await prisma.user.findUnique({
    where: { id: decoded.id },
    select: { id: true, email: true, role: true, name: true, isActive: true },
  });
  if (!user || !user.isActive) return null;
  return { id: user.id, email: user.email, role: user.role, name: user.name };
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
