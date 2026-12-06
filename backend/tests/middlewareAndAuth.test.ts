import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { makeFakePrisma } from './helpers/fakePrisma';

const h = vi.hoisted(() => ({ prisma: {} as ReturnType<typeof makeFakePrisma> }));
vi.mock('../src/lib/prisma', () => ({ prisma: h.prisma }));

import { createApp } from '../src/app';
import { authenticate, optionalAuth, type AuthRequest } from '../src/middleware/auth';
import { requireRole, requireAdmin, requireFarmer, requireBuyer } from '../src/middleware/roles';
import { signToken, verifyToken } from '../src/services/authService';

const fake = makeFakePrisma();
Object.assign(h.prisma, fake);
const db = fake.__db as Record<string, Array<Record<string, unknown>>>;

interface MockResState {
  statusCode: number;
  body: unknown;
}

function makeMockRes(): { res: Response; state: MockResState } {
  const state: MockResState = { statusCode: 200, body: undefined };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
  } as unknown as Response;
  return { res, state };
}

function makeReq(headers: Record<string, string> = {}, user?: AuthRequest['user']): AuthRequest {
  return { headers, user } as unknown as AuthRequest;
}

describe('auth middleware', () => {
  beforeEach(() => {
    Object.values(db).forEach((arr) => {
      arr.length = 0;
    });
    vi.restoreAllMocks();
  });

  it('authenticate rejects missing or non-Bearer Authorization headers with 401', async () => {
    const next = vi.fn() as unknown as NextFunction;

    const r1 = makeMockRes();
    await authenticate(makeReq(), r1.res, next);
    expect(r1.state).toEqual({ statusCode: 401, body: { error: 'No token provided' } });

    const r2 = makeMockRes();
    await authenticate(makeReq({ authorization: 'Basic abc123' }), r2.res, next);
    expect(r2.state).toEqual({ statusCode: 401, body: { error: 'No token provided' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('authenticate rejects malformed JWT with 401 Invalid or expired token', async () => {
    const next = vi.fn() as unknown as NextFunction;
    const { res, state } = makeMockRes();

    await authenticate(makeReq({ authorization: 'Bearer not-a-valid-jwt' }), res, next);
    expect(state).toEqual({ statusCode: 401, body: { error: 'Invalid or expired token' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('authenticate rejects deleted or inactive users with 401', async () => {
    const next = vi.fn() as unknown as NextFunction;
    const missingTok = signToken({ id: 'missing-id', email: 'm@x.test', role: 'BUYER', name: 'Missing' });
    const rMissing = makeMockRes();
    await authenticate(makeReq({ authorization: `Bearer ${missingTok}` }), rMissing.res, next);
    expect(rMissing.state).toEqual({ statusCode: 401, body: { error: 'Invalid or inactive user' } });

    db.user.push({ id: 'u-inactive', name: 'Off', email: 'off@x.test', role: 'FARMER', isActive: false });
    const inactiveTok = signToken({ id: 'u-inactive', email: 'off@x.test', role: 'FARMER', name: 'Off' });
    const rInactive = makeMockRes();
    await authenticate(makeReq({ authorization: `Bearer ${inactiveTok}` }), rInactive.res, next);
    expect(rInactive.state).toEqual({ statusCode: 401, body: { error: 'Invalid or inactive user' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('authenticate attaches req.user and calls next for active users', async () => {
    db.user.push({ id: 'u-active', name: 'Active User', email: 'act@x.test', role: 'BUYER', isActive: true });
    const tok = signToken({ id: 'u-active', email: 'act@x.test', role: 'BUYER', name: 'Active User' });
    const req = makeReq({ authorization: `Bearer ${tok}` });
    const { res } = makeMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticate(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toEqual({ id: 'u-active', email: 'act@x.test', role: 'BUYER', name: 'Active User' });
  });

  it('optionalAuth leaves req.user undefined on missing/invalid/inactive token and attaches for active user', async () => {
    const anonNext = vi.fn() as unknown as NextFunction;
    const reqNoHdr = makeReq();
    await optionalAuth(reqNoHdr, makeMockRes().res, anonNext);
    expect(reqNoHdr.user).toBeUndefined();

    const reqBadJwt = makeReq({ authorization: 'Bearer invalid.jwt.value' });
    await optionalAuth(reqBadJwt, makeMockRes().res, anonNext);
    expect(reqBadJwt.user).toBeUndefined();

    db.user.push({ id: 'u-off', name: 'Off', email: 'off@x.test', role: 'FARMER', isActive: false });
    const offTok = signToken({ id: 'u-off', email: 'off@x.test', role: 'FARMER', name: 'Off' });
    const reqOff = makeReq({ authorization: `Bearer ${offTok}` });
    await optionalAuth(reqOff, makeMockRes().res, anonNext);
    expect(reqOff.user).toBeUndefined();

    db.user.push({ id: 'u-ok', name: 'Ok', email: 'ok@x.test', role: 'FARMER', isActive: true });
    const okTok = signToken({ id: 'u-ok', email: 'ok@x.test', role: 'FARMER', name: 'Ok' });
    const reqOk = makeReq({ authorization: `Bearer ${okTok}` });
    await optionalAuth(reqOk, makeMockRes().res, anonNext);
    expect(reqOk.user).toEqual({ id: 'u-ok', email: 'ok@x.test', role: 'FARMER', name: 'Ok' });
    expect(anonNext).toHaveBeenCalledTimes(4);
  });
});

describe('roles middleware', () => {
  it('requireRole returns 401 when req.user is missing and 403 for disallowed roles', () => {
    const next = vi.fn() as unknown as NextFunction;

    const unauth = makeMockRes();
    requireAdmin(makeReq(), unauth.res, next);
    expect(unauth.state).toEqual({ statusCode: 401, body: { error: 'Authentication required' } });

    const buyerAsFarmer = makeMockRes();
    requireFarmer(makeReq({}, { id: 'b1', email: 'b@x.test', role: 'BUYER', name: 'B' }), buyerAsFarmer.res, next);
    expect(buyerAsFarmer.state).toEqual({ statusCode: 403, body: { error: 'Access denied. Required role: FARMER or ADMIN' } });

    const farmerAsBuyer = makeMockRes();
    requireBuyer(makeReq({}, { id: 'f1', email: 'f@x.test', role: 'FARMER', name: 'F' }), farmerAsBuyer.res, next);
    expect(farmerAsBuyer.state).toEqual({ statusCode: 403, body: { error: 'Access denied. Required role: BUYER or ADMIN' } });

    const farmerAsAdmin = makeMockRes();
    requireAdmin(makeReq({}, { id: 'f1', email: 'f@x.test', role: 'FARMER', name: 'F' }), farmerAsAdmin.res, next);
    expect(farmerAsAdmin.state).toEqual({ statusCode: 403, body: { error: 'Access denied. Required role: ADMIN' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('requireRole allows matching role and ADMIN override on farmer/buyer guards', () => {
    const next = vi.fn() as unknown as NextFunction;
    const adminUser = { id: 'a1', email: 'a@x.test', role: 'ADMIN', name: 'Admin' };

    requireAdmin(makeReq({}, adminUser), makeMockRes().res, next);
    requireFarmer(makeReq({}, adminUser), makeMockRes().res, next);
    requireBuyer(makeReq({}, adminUser), makeMockRes().res, next);
    requireRole('FARMER')(makeReq({}, { id: 'f1', email: 'f@x.test', role: 'FARMER', name: 'F' }) as Request, makeMockRes().res, next);

    expect(next).toHaveBeenCalledTimes(4);
  });
});

describe('local auth & location routes', () => {
  const app = createApp({ ...process.env, AUTH_RATE_LIMIT_MAX: '1000' } as NodeJS.ProcessEnv);

  beforeEach(() => {
    Object.values(db).forEach((arr) => {
      arr.length = 0;
    });
    vi.restoreAllMocks();
  });

  it('POST /api/auth/register validates input, rejects duplicate email with 409, and creates farmer/buyer profiles', async () => {
    const bad = await request(app).post('/api/auth/register').send({
      name: 'A',
      email: 'not-email',
      password: '123',
      role: 'ADMIN',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Validation failed');

    const farmerRes = await request(app).post('/api/auth/register').send({
      name: 'Suresh Patil',
      email: 'suresh@farm.in',
      mobile: '9876543210',
      password: 'password123',
      role: 'FARMER',
      district: 'Nashik',
      state: 'Maharashtra',
      village: 'Lasalgaon',
      latitude: 20.14,
      longitude: 74.24,
    });
    expect(farmerRes.status).toBe(201);
    expect(farmerRes.body.user).toMatchObject({
      name: 'Suresh Patil',
      email: 'suresh@farm.in',
      role: 'FARMER',
    });
    expect(verifyToken(farmerRes.body.token)).toMatchObject({ id: farmerRes.body.user.id, role: 'FARMER' });
    expect(db.farmerProfile).toHaveLength(1);
    expect(db.farmerProfile[0]).toMatchObject({ district: 'Nashik', state: 'Maharashtra', village: 'Lasalgaon' });
    expect(String(db.user[0].passwordHash)).not.toBe('password123');

    const dupRes = await request(app).post('/api/auth/register').send({
      name: 'Duplicate',
      email: 'suresh@farm.in',
      password: 'password123',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error).toBe('Email already registered');

    const buyerRes = await request(app).post('/api/auth/register').send({
      name: 'Meera Agro',
      email: 'meera@trade.in',
      password: 'password123',
      role: 'BUYER',
      district: 'Pune',
      state: 'Maharashtra',
      companyName: 'Meera Foods',
    });
    expect(buyerRes.status).toBe(201);
    expect(db.buyerProfile).toHaveLength(1);
    expect(db.buyerProfile[0]).toMatchObject({ district: 'Pune', state: 'Maharashtra', companyName: 'Meera Foods' });

    const minimalRes = await request(app).post('/api/auth/register').send({
      name: 'Plain Buyer',
      email: 'plain@trade.in',
      password: 'password123',
      role: 'BUYER',
    });
    expect(minimalRes.status).toBe(201);
    expect(db.buyerProfile).toHaveLength(1);
  });

  it('POST /api/auth/login validates input, checks credentials/active state, and handles case-insensitive email fallback', async () => {
    const hash = await bcrypt.hash('pass1234', 4);
    db.user.push({
      id: 'u-login-1',
      name: 'Kavita',
      email: 'kavita@demo.in',
      role: 'BUYER',
      isActive: true,
      passwordHash: hash,
      createdAt: new Date(),
    });
    db.user.push({
      id: 'u-login-off',
      name: 'Suspended',
      email: 'off@demo.in',
      role: 'FARMER',
      isActive: false,
      passwordHash: hash,
      createdAt: new Date(),
    });

    const invalidPayload = await request(app).post('/api/auth/login').send({ email: 'bad', password: 'x' });
    expect(invalidPayload.status).toBe(400);

    const wrongPass = await request(app).post('/api/auth/login').send({ email: 'kavita@demo.in', password: 'wrong' });
    expect(wrongPass.status).toBe(401);

    const inactive = await request(app).post('/api/auth/login').send({ email: 'off@demo.in', password: 'pass1234' });
    expect(inactive.status).toBe(401);

    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@demo.in', password: 'pass1234' });
    expect(unknown.status).toBe(401);

    const mixedCase = await request(app).post('/api/auth/login').send({ email: 'Kavita@Demo.in', password: 'pass1234' });
    expect(mixedCase.status).toBe(200);
    expect(mixedCase.body.user).toEqual({
      id: 'u-login-1',
      name: 'Kavita',
      email: 'kavita@demo.in',
      role: 'BUYER',
    });
    expect(typeof mixedCase.body.token).toBe('string');
  });

  it('GET /api/auth/me returns profile without passwordHash and returns 404 if user vanishes after auth', async () => {
    db.user.push({
      id: 'u-me-1',
      name: 'Farmer Me',
      email: 'me@demo.in',
      mobile: '9999999999',
      role: 'FARMER',
      isActive: true,
      passwordHash: 'hashed-secret',
      createdAt: new Date(),
    });
    db.farmerProfile.push({ id: 'fp-me', userId: 'u-me-1', district: 'Pune', state: 'Maharashtra' });

    const token = signToken({ id: 'u-me-1', email: 'me@demo.in', role: 'FARMER', name: 'Farmer Me' });
    const unauth = await request(app).get('/api/auth/me');
    expect(unauth.status).toBe(401);

    const ok = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({
      id: 'u-me-1',
      name: 'Farmer Me',
      email: 'me@demo.in',
      mobile: '9999999999',
      role: 'FARMER',
      farmerProfile: { district: 'Pune', state: 'Maharashtra' },
    });
    expect(ok.body.user.passwordHash).toBeUndefined();

    const origFindUnique = h.prisma.user.findUnique;
    let calls = 0;
    vi.spyOn(h.prisma.user, 'findUnique').mockImplementation(async (args: Parameters<typeof origFindUnique>[0]) => {
      calls += 1;
      if (calls === 2) return null;
      return origFindUnique(args);
    });
    const missing = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('User not found');
  });

  it('PATCH /api/auth/location validates paired coords, upserts farmer/buyer profiles, and rejects ADMIN with 400', async () => {
    db.user.push(
      { id: 'u-f', name: 'F', email: 'f@demo.in', role: 'FARMER', isActive: true, createdAt: new Date() },
      { id: 'u-b', name: 'B', email: 'b@demo.in', role: 'BUYER', isActive: true, createdAt: new Date() },
      { id: 'u-a', name: 'A', email: 'a@demo.in', role: 'ADMIN', isActive: true, createdAt: new Date() },
    );
    const fTok = signToken({ id: 'u-f', email: 'f@demo.in', role: 'FARMER', name: 'F' });
    const bTok = signToken({ id: 'u-b', email: 'b@demo.in', role: 'BUYER', name: 'B' });
    const aTok = signToken({ id: 'u-a', email: 'a@demo.in', role: 'ADMIN', name: 'A' });

    const unpairedCoords = await request(app)
      .patch('/api/auth/location')
      .set('Authorization', `Bearer ${fTok}`)
      .send({ state: 'Maharashtra', district: 'Pune', latitude: 18.5 });
    expect(unpairedCoords.status).toBe(400);

    const farmerSet = await request(app)
      .patch('/api/auth/location')
      .set('Authorization', `Bearer ${fTok}`)
      .send({ state: 'Maharashtra', district: 'Pune', village: 'Baramati', latitude: 18.15, longitude: 74.58 });
    expect(farmerSet.status).toBe(200);
    expect(farmerSet.body.profile).toMatchObject({
      userId: 'u-f',
      state: 'Maharashtra',
      district: 'Pune',
      village: 'Baramati',
      latitude: 18.15,
      longitude: 74.58,
    });

    // Updating without coordinates clears latitude/longitude to null
    const farmerUpdate = await request(app)
      .patch('/api/auth/location')
      .set('Authorization', `Bearer ${fTok}`)
      .send({ state: 'Maharashtra', district: 'Satara' });
    expect(farmerUpdate.status).toBe(200);
    expect(farmerUpdate.body.profile).toMatchObject({
      district: 'Satara',
      latitude: null,
      longitude: null,
    });

    const buyerSet = await request(app)
      .patch('/api/auth/location')
      .set('Authorization', `Bearer ${bTok}`)
      .send({ state: 'Karnataka', district: 'Bengaluru' });
    expect(buyerSet.status).toBe(200);
    expect(buyerSet.body.profile).toMatchObject({ userId: 'u-b', state: 'Karnataka', district: 'Bengaluru' });

    const adminAttempt = await request(app)
      .patch('/api/auth/location')
      .set('Authorization', `Bearer ${aTok}`)
      .send({ state: 'Delhi', district: 'New Delhi' });
    expect(adminAttempt.status).toBe(400);
    expect(adminAttempt.body.error).toBe('Only farmers and buyers have a location profile');
  });
});
