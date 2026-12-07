import fs from 'node:fs';
import path from 'node:path';

/**
 * Prepares a writable SQLite copy in `/tmp/kisanconnect.db` on Vercel serverless
 * whenever Postgres (`postgres://` / `postgresql://`) is not configured.
 */
export function prepareVercelDatabase(): void {
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (!isServerless) return;

  const currentUrl = (process.env.DATABASE_URL ?? '').trim();
  if (currentUrl.startsWith('postgres://') || currentUrl.startsWith('postgresql://')) {
    return;
  }

  const tmpDb = '/tmp/kisanconnect.db';
  if (!fs.existsSync(tmpDb)) {
    const candidates = [
      path.join(process.cwd(), 'backend', 'prisma', 'vercel-seed.db'),
      path.join(__dirname, '..', 'backend', 'prisma', 'vercel-seed.db'),
      path.join(process.cwd(), 'backend', 'database', 'kisanconnect.db'),
      path.join(__dirname, '..', 'backend', 'database', 'kisanconnect.db'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        fs.copyFileSync(candidate, tmpDb);
        break;
      }
    }
  }

  process.env.DATABASE_URL = `file:${tmpDb}`;
}

prepareVercelDatabase();
