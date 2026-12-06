import { describe, it, expect, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import type { AddressInfo } from 'net';
import { makeFakePrisma } from './helpers/fakePrisma';

const h = vi.hoisted(() => ({ prisma: {} as any }));
vi.mock('../src/lib/prisma', () => ({ prisma: h.prisma }));

import { createApp } from '../src/app';
import { runE2E } from '../scripts/e2e';

/**
 * Executes scripts/e2e.ts against the real Express app over real HTTP, backed by the in-memory fake Prisma.
 * This proves the script's own logic and the API contract it relies on. It does NOT replace running the script
 * against a real SQLite/Postgres database (see README).
 */
describe('scripts/e2e.ts against the app (fake database)', () => {
  it('every step passes', async () => {
    Object.assign(h.prisma, makeFakePrisma());
    const db = h.prisma.__db as Record<string, any[]>;
    const hash = (p: string) => bcrypt.hashSync(p, 4);
    const mk = (id: string, name: string, email: string, role: string, pw: string, mobile: string) =>
      db.user.push({ id, name, email, role, mobile, isActive: true, passwordHash: hash(pw), createdAt: new Date() });
    mk('admin1', 'Admin', 'admin@kisanconnect.in', 'ADMIN', 'admin123', '9000000001');
    mk('farmer1', 'Ramesh Kumar [DEMO]', 'farmer@demo.in', 'FARMER', 'farmer123', '9000000002');
    mk('buyer1', 'Buyer [DEMO]', 'buyer@demo.in', 'BUYER', 'buyer123', '9000000003');
    db.farmerProfile.push({ id: 'fp1', userId: 'farmer1', district: 'Nashik', state: 'Maharashtra' });
    db.buyerProfile.push({ id: 'bp1', userId: 'buyer1', district: 'Mumbai', state: 'Maharashtra', buyerType: 'RETAILER' });
    db.commodity.push({ id: 'c_onion', name: 'Onion', normalizedName: 'onion', category: 'VEGETABLE', unit: 'Quintal' });
    db.referencePrice.push({ id: 'r1', commodityId: 'c_onion', state: null, district: null, pricePerKgPaise: 7000, source: 'demo-assumption', isDemo: true, observedAt: new Date() });
    db.market = db.market ?? [];
    db.marketPrice.push({ id: 'mp1', commodityId: 'c_onion', modalPrice: 1200, unit: 'Quintal', priceDate: new Date(), source: 'demo-seed', market: { id: 'm1', name: 'APMC Pune', state: 'Maharashtra', district: 'Pune' } });

    const server = createApp({ ...process.env, AUTH_RATE_LIMIT_MAX: '1000' } as NodeJS.ProcessEnv).listen(0);
    const port = (server.address() as AddressInfo).port;
    const lines: string[] = [];
    try {
      const results = await runE2E(`http://127.0.0.1:${port}/api`, { admin: 'admin123', farmer: 'farmer123', buyer: 'buyer123' }, (s) => lines.push(s));
      const failed = results.filter((r) => !r.ok);
      expect(failed, lines.join('\n')).toEqual([]);
      expect(results.length).toBeGreaterThanOrEqual(20);
    } finally {
      server.close();
    }
  }, 60_000);
});
