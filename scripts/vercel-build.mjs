import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const seedDbPath = path.join(backendDir, 'prisma', 'vercel-seed.db');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function run(cmd, args, cwd, env = process.env) {
  execFileSync(cmd, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

run(npmCmd, ['run', 'db:generate', '--prefix', 'backend'], rootDir);

const dbUrl = (process.env.DATABASE_URL ?? '').trim();
const isVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const isPostgres = dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://');

if (isVercel && !isPostgres) {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const file = `${seedDbPath}${suffix}`;
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  }

  const buildEnv = {
    ...process.env,
    DATABASE_URL: 'file:./vercel-seed.db',
    NODE_ENV: 'production',
    ALLOW_DEMO_SEED_IN_PRODUCTION: 'true',
    SEED_DEMO_PASSWORD:
      (process.env.SEED_DEMO_PASSWORD ?? '').trim().length >= 8
        ? process.env.SEED_DEMO_PASSWORD.trim()
        : crypto.randomBytes(18).toString('base64url'),
  };

  run(npxCmd, ['prisma', 'db', 'push', '--schema=prisma/schema.prisma', '--skip-generate', '--accept-data-loss'], backendDir, buildEnv);
  run(npxCmd, ['tsx', 'src/seed.ts'], backendDir, buildEnv);
}

run(npmCmd, ['run', 'build', '--prefix', 'frontend'], rootDir);
