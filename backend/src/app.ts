/**
 * Express app factory. Kept separate from index.ts (which listens and schedules cron jobs)
 * so the same app can be used by tests and by a serverless entry point.
 */
import 'express-async-errors'; // Express 4 does not forward rejected promises from async handlers; this makes DB errors reach the 500 handler instead of hanging the request.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

import { createAuthRouter } from './routes/auth';
import { createPaymentsRouter } from './routes/payments';
import marketsRouter from './routes/markets';
import commoditiesRouter from './routes/commodities';
import pricesRouter from './routes/prices';
import marketplaceRouter from './routes/marketplace';
import ordersRouter from './routes/orders';
import alertsRouter from './routes/alerts';
import adminRouter from './routes/admin';
import dashboardRouter from './routes/dashboard';
import reviewsRouter from './routes/reviews';

import { dataGovProvider } from './services/dataGovProvider';
import { prisma } from './lib/prisma';
import { getJwtSecret, numEnv, resolveCorsOrigins } from './config/env';

export async function checkHealth() {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, latencyMs: Date.now() - started };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - started, error: (e as Error).message.slice(0, 200) };
  }
}

export function createApp(env?: NodeJS.ProcessEnv) {
  const activeEnv = env ?? process.env;
  // Fail fast in production if JWT_SECRET is missing or an example value.
  getJwtSecret();

  const app = express();
  if (activeEnv.TRUST_PROXY) app.set('trust proxy', Number(activeEnv.TRUST_PROXY) || activeEnv.TRUST_PROXY);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", 'https://accounts.google.com'],
          frameSrc: ["'self'", 'https://accounts.google.com'],
          connectSrc: ["'self'", 'https://accounts.google.com', 'https://*.tile.openstreetmap.org'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com', 'https://accounts.google.com', 'https://fonts.googleapis.com'],
          imgSrc: [
            "'self'",
            'data:',
            'blob:',
            'https://*.tile.openstreetmap.org',
            'https://*.googleusercontent.com',
            'https://unpkg.com',
          ],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        },
      },
    })
  );

  const origins = resolveCorsOrigins(activeEnv);
  app.use(
    cors({
      origin: (origin, cb) => {
        // Same-origin / curl requests have no Origin header.
        if (!origin || origins.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    },
  }));
  app.use(express.urlencoded({ extended: true }));

  const authLimiter = rateLimit({
    windowMs: numEnv('AUTH_RATE_LIMIT_WINDOW_MIN', 15, activeEnv) * 60_000,
    limit: numEnv('AUTH_RATE_LIMIT_MAX', 20, activeEnv),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again later.' },
  });
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/auth/google', authLimiter);
  app.use('/api/auth/google/complete', authLimiter);

  const health = async (_req: express.Request, res: express.Response) => {
    const db = await checkHealth();
    res.status(db.ok ? 200 : 503).json({
      status: db.ok ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      db,
      apiConfigured: dataGovProvider.isConfigured(),
    });
  };
  app.get('/health', health);
  app.get('/api/health', health);

  app.use('/api/auth', createAuthRouter(env));
  app.use('/api/payments', createPaymentsRouter(env));
  app.use('/api/markets', marketsRouter);
  app.use('/api/commodities', commoditiesRouter);
  app.use('/api/prices', pricesRouter);
  app.use('/api/marketplace', marketplaceRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/alerts', alertsRouter);
  app.use('/api/reviews', reviewsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/dashboard', dashboardRouter);

  if (activeEnv.SERVE_FRONTEND === 'true' && !activeEnv.VERCEL && !activeEnv.AWS_LAMBDA_FUNCTION_NAME) {
    const distDir = path.resolve(__dirname, '..', '..', ['frontend', 'dist'].join(path.sep));
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path === '/api' || req.path.startsWith('/api/')) return next();
        res.sendFile(indexHtml);
      });
    }
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[Error]', err.message);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
