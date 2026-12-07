import crypto from 'node:crypto';

/**
 * Environment helpers. Everything that depends on process.env at startup lives here
 * so that production safety checks are in one place and unit-testable.
 */

export const EXAMPLE_JWT_SECRETS = [
  'change-me-in-production-use-a-long-random-string',
  'default-secret-change-in-production',
];

const DEV_FALLBACK_SECRET = 'dev-only-insecure-secret-do-not-use-in-production';

export function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production';
}

/**
 * Resolve the JWT secret.
 * - production: throws if JWT_SECRET is missing, equals a published example value, or is shorter than 16 chars.
 * - otherwise: falls back to a dev-only secret with a warning.
 */
export function resolveJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.JWT_SECRET;
  if (isProduction(env)) {
    if (!secret || EXAMPLE_JWT_SECRETS.includes(secret) || secret.length < 16) {
      throw new Error(
        'JWT_SECRET is missing, too short (<16 chars) or equals an example value. Refusing to start in production.'
      );
    }
    return secret;
  }
  if (!secret || EXAMPLE_JWT_SECRETS.includes(secret)) {
    return DEV_FALLBACK_SECRET;
  }
  return secret;
}

let cachedSecret: string | null = null;
/** Cached accessor used by auth middleware and token signing. */
export function getJwtSecret(): string {
  if (cachedSecret === null) cachedSecret = resolveJwtSecret();
  return cachedSecret;
}
export function resetJwtSecretCache(): void {
  cachedSecret = null;
}

const DEFAULT_DEV_ORIGINS = ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:3000'];

/** CORS_ORIGINS is a comma separated list. In development localhost origins are always allowed. */
export function resolveCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromEnv = (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (isProduction(env)) return fromEnv;
  return Array.from(new Set([...DEFAULT_DEV_ORIGINS, ...fromEnv]));
}

export function numEnv(name: string, fallback: number, env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** Optional Google OAuth 2.0 Web Client ID for verifying Google Sign-In ID tokens. */
export function getGoogleClientId(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.GOOGLE_CLIENT_ID?.trim();
  return value ? value : null;
}

export type PaymentGatewayProvider = 'TEST_GATEWAY' | 'RAZORPAY';

export interface PaymentGatewayConfig {
  provider: PaymentGatewayProvider;
  mode: 'test' | 'live';
  keyId: string;
  secret: string;
  webhookSecret: string;
}

/**
 * Resolves payment gateway configuration cleanly.
 * - `PAYMENT_GATEWAY_PROVIDER=razorpay` requires `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
 * - Otherwise operates in HMAC-signed Test Mode (`TEST_GATEWAY`) with explicit test-mode metadata.
 */
export function getPaymentGatewayConfig(env: NodeJS.ProcessEnv = process.env): PaymentGatewayConfig {
  const requested = (env.PAYMENT_GATEWAY_PROVIDER ?? '').trim().toLowerCase();
  if (requested === 'razorpay') {
    const keyId = (env.RAZORPAY_KEY_ID ?? '').trim();
    const secret = (env.RAZORPAY_KEY_SECRET ?? '').trim();
    if (!keyId || !secret) {
      throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are required when PAYMENT_GATEWAY_PROVIDER=razorpay.');
    }
    const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET ?? '').trim() || secret;
    return {
      provider: 'RAZORPAY',
      mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
      keyId,
      secret,
      webhookSecret,
    };
  }

  const explicitSecret = (env.PAYMENT_GATEWAY_SECRET ?? '').trim();
  const secret =
    explicitSecret ||
    crypto.createHmac('sha256', resolveJwtSecret(env)).update('kisanconnect-payment-gateway-v1').digest('hex');
  const webhookSecret = (env.PAYMENT_WEBHOOK_SECRET ?? '').trim() || secret;

  return {
    provider: 'TEST_GATEWAY',
    mode: 'test',
    keyId: (env.PAYMENT_GATEWAY_KEY_ID ?? '').trim() || 'kc_test_gateway',
    secret,
    webhookSecret,
  };
}
