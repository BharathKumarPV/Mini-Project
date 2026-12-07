import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { makeFakePrisma } from './helpers/fakePrisma';

const h = vi.hoisted(() => ({ prisma: {} as any }));
vi.mock('../src/lib/prisma', () => ({ prisma: h.prisma }));

import { createApp } from '../src/app';
import { HttpError } from '../src/lib/httpError';
import {
  resetGoogleTokenVerifier,
  setGoogleTokenVerifier,
  signGoogleOnboardingToken,
} from '../src/services/googleAuthService';

const fake = makeFakePrisma();
Object.assign(h.prisma, fake);
const db = fake.__db as Record<string, any[]>;

const TEST_CLIENT_ID = '1234567890-test.apps.googleusercontent.com';

describe('Google Sign-In auth flow', () => {
  beforeEach(() => {
    Object.values(db).forEach((a) => (a.length = 0));
    resetGoogleTokenVerifier();
  });

  afterEach(() => {
    resetGoogleTokenVerifier();
  });

  it('returns 503 GOOGLE_AUTH_NOT_CONFIGURED when GOOGLE_CLIENT_ID is unset', async () => {
    const app = createApp({ ...process.env, GOOGLE_CLIENT_ID: '' } as NodeJS.ProcessEnv);
    const res = await request(app).post('/api/auth/google').send({ idToken: 'x'.repeat(30) });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('GOOGLE_AUTH_NOT_CONFIGURED');
  });

  it('rejects invalid Google ID token and unverified Google emails with 401', async () => {
    const app = createApp({ ...process.env, GOOGLE_CLIENT_ID: TEST_CLIENT_ID } as NodeJS.ProcessEnv);

    setGoogleTokenVerifier(async () => {
      throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Bad token');
    });
    const invalidRes = await request(app).post('/api/auth/google').send({ idToken: 'bad-token-'.padEnd(30, 'x') });
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.body.code).toBe('INVALID_GOOGLE_TOKEN');

    setGoogleTokenVerifier(async () => {
      throw new HttpError(401, 'GOOGLE_EMAIL_NOT_VERIFIED', 'Unverified email');
    });
    const unverifiedRes = await request(app).post('/api/auth/google').send({ idToken: 'unverified-'.padEnd(30, 'x') });
    expect(unverifiedRes.status).toBe(401);
    expect(unverifiedRes.body.code).toBe('GOOGLE_EMAIL_NOT_VERIFIED');
  });

  it('links googleSub to an existing local account and rejects mismatching sub with 409', async () => {
    const passwordHash = await bcrypt.hash('secret123', 4);
    db.user.push({
      id: 'u_local_1',
      name: 'Ramesh Farmer',
      email: 'ramesh@demo.in',
      passwordHash,
      googleSub: null,
      authProvider: 'LOCAL',
      role: 'FARMER',
      isActive: true,
      createdAt: new Date(),
    });

    const app = createApp({ ...process.env, GOOGLE_CLIENT_ID: TEST_CLIENT_ID } as NodeJS.ProcessEnv);
    setGoogleTokenVerifier(async (_token, clientId) => {
      expect(clientId).toBe(TEST_CLIENT_ID);
      return { sub: 'google-sub-111', email: 'ramesh@demo.in', name: 'Ramesh Google' };
    });

    const res = await request(app).post('/api/auth/google').send({ idToken: 'valid-google-token-1234567890' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('SIGNED_IN');
    expect(res.body.user).toEqual({
      id: 'u_local_1',
      name: 'Ramesh Farmer',
      email: 'ramesh@demo.in',
      role: 'FARMER',
    });
    expect(typeof res.body.token).toBe('string');
    expect(db.user[0].googleSub).toBe('google-sub-111');
    expect(db.user[0].authProvider).toBe('BOTH');

    // Different Google sub for the same email must fail cleanly with 409
    setGoogleTokenVerifier(async () => ({
      sub: 'google-sub-999',
      email: 'ramesh@demo.in',
      name: 'Other Google',
    }));
    const mismatchRes = await request(app).post('/api/auth/google').send({ idToken: 'valid-google-token-0987654321' });
    expect(mismatchRes.status).toBe(409);
    expect(mismatchRes.body.code).toBe('GOOGLE_ACCOUNT_MISMATCH');
  });

  it('handles new Google user onboarding end-to-end and guards password login when passwordHash is null', async () => {
    const app = createApp({ ...process.env, GOOGLE_CLIENT_ID: TEST_CLIENT_ID } as NodeJS.ProcessEnv);
    setGoogleTokenVerifier(async () => ({
      sub: 'google-sub-new-1',
      email: 'anita.buyer@example.com',
      name: 'Anita Traders',
    }));

    const initRes = await request(app).post('/api/auth/google').send({ idToken: 'new-google-user-token-12345' });
    expect(initRes.status).toBe(200);
    expect(initRes.body.status).toBe('NEEDS_ONBOARDING');
    expect(initRes.body.profile).toEqual({ email: 'anita.buyer@example.com', name: 'Anita Traders' });
    expect(typeof initRes.body.pendingToken).toBe('string');

    const completeRes = await request(app).post('/api/auth/google/complete').send({
      pendingToken: initRes.body.pendingToken,
      role: 'BUYER',
      district: 'Pune',
      state: 'Maharashtra',
      companyName: 'Anita Agro',
    });
    expect(completeRes.status).toBe(201);
    expect(completeRes.body.user.email).toBe('anita.buyer@example.com');
    expect(completeRes.body.user.role).toBe('BUYER');
    expect(typeof completeRes.body.token).toBe('string');
    expect(db.buyerProfile).toHaveLength(1);
    expect(db.buyerProfile[0]).toMatchObject({ district: 'Pune', state: 'Maharashtra', companyName: 'Anita Agro' });

    // Password login on Google-only account (passwordHash: null) must return 401 cleanly
    const pwAttempt = await request(app)
      .post('/api/auth/login')
      .send({ email: 'anita.buyer@example.com', password: 'any-password' });
    expect(pwAttempt.status).toBe(401);

    // Subsequent Google sign-in returns SIGNED_IN directly
    const secondRes = await request(app).post('/api/auth/google').send({ idToken: 'new-google-user-token-12345' });
    expect(secondRes.status).toBe(200);
    expect(secondRes.body.status).toBe('SIGNED_IN');
    expect(secondRes.body.user.id).toBe(completeRes.body.user.id);
  });

  it('rejects tampered onboarding tokens and duplicate completion', async () => {
    const app = createApp({ ...process.env, GOOGLE_CLIENT_ID: TEST_CLIENT_ID } as NodeJS.ProcessEnv);

    const badComplete = await request(app).post('/api/auth/google/complete').send({
      pendingToken: 'tampered.jwt.token.value.123456',
      role: 'FARMER',
      district: 'Nashik',
      state: 'Maharashtra',
    });
    expect(badComplete.status).toBe(401);
    expect(badComplete.body.code).toBe('INVALID_ONBOARDING_TOKEN');

    const pendingToken = signGoogleOnboardingToken({
      sub: 'google-sub-dup',
      email: 'dup@example.com',
      name: 'Dup Farmer',
    });
    const first = await request(app).post('/api/auth/google/complete').send({
      pendingToken,
      role: 'FARMER',
      district: 'Nashik',
      state: 'Maharashtra',
    });
    expect(first.status).toBe(201);
    expect(db.farmerProfile).toHaveLength(1);

    const second = await request(app).post('/api/auth/google/complete').send({
      pendingToken,
      role: 'FARMER',
      district: 'Nashik',
      state: 'Maharashtra',
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('ACCOUNT_EXISTS');
  });

  it('rate limits /api/auth/google and /api/auth/google/complete', async () => {
    const limited = createApp({
      ...process.env,
      GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
      AUTH_RATE_LIMIT_MAX: '2',
    } as NodeJS.ProcessEnv);
    setGoogleTokenVerifier(async () => {
      throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Bad token');
    });

    expect((await request(limited).post('/api/auth/google').send({ idToken: 'a'.repeat(30) })).status).toBe(401);
    expect((await request(limited).post('/api/auth/google').send({ idToken: 'b'.repeat(30) })).status).toBe(401);
    expect((await request(limited).post('/api/auth/google').send({ idToken: 'c'.repeat(30) })).status).toBe(429);
    expect((await request(limited).post('/api/auth/google/complete').send({})).status).toBe(429);
  });
});
