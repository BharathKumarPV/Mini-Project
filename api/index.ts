/**
 * Catch-all Vercel serverless entry: mounts the Express app for `/api/*` and `/health`.
 * Notice `_vercelDb` runs first so Vercel serverless requests without Postgres use `/tmp/kisanconnect.db`.
 */
import './_vercelDb';
import { createApp } from '../backend/src/app';

export default createApp();
