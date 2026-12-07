import { describe, it, expect } from 'vitest';
import { resolveJwtSecret, resolveCorsOrigins } from '../src/config/env';

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

describe('JWT secret', () => {
  it('production refuses a missing secret', () => expect(() => resolveJwtSecret(env({ NODE_ENV: 'production' }))).toThrow());
  it('production refuses the example values', () => {
    expect(() => resolveJwtSecret(env({ NODE_ENV: 'production', JWT_SECRET: 'change-me-in-production-use-a-long-random-string' }))).toThrow();
    expect(() => resolveJwtSecret(env({ NODE_ENV: 'production', JWT_SECRET: 'default-secret-change-in-production' }))).toThrow();
  });
  it('production refuses a short secret', () => expect(() => resolveJwtSecret(env({ NODE_ENV: 'production', JWT_SECRET: 'short' }))).toThrow());
  it('production accepts a long real secret', () => {
    expect(resolveJwtSecret(env({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40) }))).toBe('x'.repeat(40));
  });
  it('development falls back to a dev-only secret', () => expect(resolveJwtSecret(env({ NODE_ENV: 'development' }))).toContain('dev-only'));
});

describe('CORS origins', () => {
  it('reads CORS_ORIGINS and trims trailing slashes', () => {
    const o = resolveCorsOrigins(env({ NODE_ENV: 'production', CORS_ORIGINS: 'https://kisanconnect-app.vercel.app/, https://x.example' }));
    expect(o).toEqual(['https://kisanconnect-app.vercel.app', 'https://x.example']);
  });
  it('production without CORS_ORIGINS allows no cross-origin', () => expect(resolveCorsOrigins(env({ NODE_ENV: 'production' }))).toEqual([]));
  it('development always includes localhost', () => expect(resolveCorsOrigins(env({ NODE_ENV: 'development', CORS_ORIGINS: 'https://a.b' }))).toContain('http://localhost:5173'));
});
