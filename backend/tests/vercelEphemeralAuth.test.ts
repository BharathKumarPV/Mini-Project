import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Response } from 'express';
import jwt from 'jsonwebtoken';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
  },
}));

vi.mock('../src/lib/prisma', () => ({ prisma: mocks.prisma }));

import { authenticate, type AuthRequest } from '../src/middleware/auth';
import { getJwtSecret } from '../src/config/env';

function makeRes() {
  const state = { statusCode: 200, body: undefined as unknown };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;
  return { res, state };
}

describe('authenticate serverless ephemeral DB fallback', () => {
  const prevVercel = process.env.VERCEL;
  const prevDbUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  });

  it('materializes verified JWT user on ephemeral Vercel SQLite when absent from container DB', async () => {
    process.env.VERCEL = '1';
    process.env.DATABASE_URL = 'file:/tmp/kisanconnect.db';

    const token = jwt.sign(
      { id: 'usr-google-1', email: 'vishal@example.com', role: 'BUYER', name: 'Vishal Raj' },
      getJwtSecret(),
      { expiresIn: '1h' }
    );
    mocks.prisma.user.findUnique.mockResolvedValueOnce(null);
    mocks.prisma.user.upsert.mockResolvedValueOnce({ id: 'usr-google-1' });

    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as AuthRequest;
    const { res, state } = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticate(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toEqual({
      id: 'usr-google-1',
      email: 'vishal@example.com',
      role: 'BUYER',
      name: 'Vishal Raj',
    });
    expect(mocks.prisma.user.upsert).toHaveBeenCalledTimes(1);
    expect(state.statusCode).toBe(200);
  });

  it('rejects google_onboarding pending tokens even on ephemeral Vercel SQLite', async () => {
    process.env.VERCEL = '1';
    process.env.DATABASE_URL = 'file:/tmp/kisanconnect.db';

    const pending = jwt.sign(
      { id: 'pending-1', email: 'vishal@example.com', role: 'BUYER', name: 'Vishal Raj', purpose: 'google_onboarding' },
      getJwtSecret(),
      { expiresIn: '10m' }
    );

    const req = { headers: { authorization: `Bearer ${pending}` } } as unknown as AuthRequest;
    const { res, state } = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(state).toEqual({ statusCode: 401, body: { error: 'Invalid or inactive user' } });
  });

  it('rejects inactive users even when VERCEL=1', async () => {
    process.env.VERCEL = '1';
    process.env.DATABASE_URL = 'file:/tmp/kisanconnect.db';

    const token = jwt.sign(
      { id: 'usr-banned', email: 'banned@example.com', role: 'BUYER', name: 'Banned' },
      getJwtSecret(),
      { expiresIn: '1h' }
    );
    mocks.prisma.user.findUnique.mockResolvedValueOnce({
      id: 'usr-banned',
      email: 'banned@example.com',
      role: 'BUYER',
      name: 'Banned',
      isActive: false,
    });

    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as AuthRequest;
    const { res, state } = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticate(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(state).toEqual({ statusCode: 401, body: { error: 'Invalid or inactive user' } });
  });
});
