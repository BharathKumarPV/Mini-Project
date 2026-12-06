/**
 * Catch-all Vercel serverless entry: the whole Express app as ONE function (see DEPLOY.md).
 * UNTESTED ON VERCEL - verify with `vercel build` and a preview deploy (/api/health 200, /api/orders 401).
 *
 * Serverless means: no long-running process, so the node-cron jobs in backend/src/index.ts do NOT run here
 * (alert checks, scheduled sync, batch locking). Batches are still locked lazily on reads; alerts and sync would
 * need an external scheduler (not built). A file-based SQLite database is NOT durable on Vercel - use Postgres.
 */
import { createApp } from '../backend/src/app';

export default createApp();
