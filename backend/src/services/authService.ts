import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config/env';

const JWT_EXPIRES_IN = '7d';

export interface JwtLocation {
  state: string;
  district: string;
  village?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  syncedAt?: number;
}

export interface JwtPayload {
  id: string;
  email: string;
  role: string;
  name: string;
  loc?: JwtLocation;
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN });
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, getJwtSecret()) as JwtPayload;
}
