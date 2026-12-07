# Deploying KisanConnect

> **Status: none of this has been executed against a live Vercel project from the environment where the code was written.**
> The config files are provided and reasoned through, but every item in the checklist at the bottom is **unverified until you tick it**.

## 1. Pick a topology

| Option | What runs where | Cron jobs (alerts, sync, batch lock) | Recommended for |
|---|---|---|---|
| **A. Split (recommended)** | Frontend on Vercel (static). API on a long-running Node host (Render, Railway, Fly, a VPS). | Run normally (`backend/src/index.ts`) | Anything beyond a read-only demo |
| **B. Vercel full-stack** | `vercel.json` serves the SPA and runs the Express app as one serverless function (`api/index.ts`). | **Do not run** (no long-lived process) | Quick demo |

Batches still lock lazily on read in option B (the lock check runs when orders/offers are fetched). Price alerts and the scheduled mandi sync do **not** run on serverless; they would need an external scheduler (not built).

## 2. The database (the part that usually breaks)

**SQLite is a file. Vercel's filesystem is read-only/ephemeral, so a file database will lose writes or fail.** Do not rely on it in production. Either:

* **Move to Postgres** (Neon, Supabase, Railway, Render), or
* Label the deployment a **read-only demo** (seed at build time, accept that registrations/orders vanish).

### Switching to Postgres

1. In `backend/prisma/schema.prisma` change the datasource:
   ```prisma
   datasource db {
     provider = "postgresql"
     url      = env("DATABASE_URL")
   }
   ```
2. Set `DATABASE_URL` to your Postgres connection string (use the pooled/serverless URL on Vercel, e.g. Neon's pooler).
3. `cd backend && npx prisma generate && npx prisma db push` (this project uses `db push`, not migration files).
4. Seed once (see §4 for production seeding rules): `SEED_DEMO_PASSWORD=<strong password> NODE_ENV=production npm run db:seed`.

Known portability caveat (**not fixed, not tested on Postgres**): several search filters use Prisma `contains`, which is case-insensitive on SQLite but **case-sensitive on Postgres**. Searching "onion" may stop matching "Onion". Fix by adding `mode: 'insensitive'` to those filters before relying on search in production.

The `rhel-openssl-3.0.x` entry in `binaryTargets` (already in the schema) is what Vercel/Lambda needs for the Prisma engine.

## 3. Environment variables

Set these in the Vercel project (or your API host). Full list with defaults: README → "Environment variables".

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV=production` | yes | Enables the production safety checks |
| `JWT_SECRET` | **yes** | The server refuses to boot if missing, < 16 chars, or an example value. `openssl rand -hex 32` |
| `DATABASE_URL` | yes | Postgres URL (see §2) |
| `CORS_ORIGINS` | split deploy | e.g. `https://kisanconnect.vercel.app`. Production default is "none". Not needed for same-origin option B |
| `TRUST_PROXY=1` | yes behind a proxy | Otherwise rate limiting sees the proxy IP for everyone |
| `DATA_GOV_API_KEY` | for real prices | Without it only DEMO prices exist |
| `SEED_DEMO_PASSWORD` | only if you seed | Required (min 8 chars) to seed in production |
| `ALLOW_DEMO_SEED_IN_PRODUCTION` | only if you seed | Must be `true` to allow `db:seed` when `NODE_ENV=production` |
| `SEED_RESET_PASSWORDS` | optional | Set `true` to overwrite existing demo user passwords during `db:seed` |
| `VITE_API_URL` | split deploy only | Frontend build-time. Leave empty for option B (defaults to `/api`) |
| `VITE_SHOW_DEMO_LOGINS` | optional | `true` shows one-click demo logins (demo deployments only) |

`VITE_*` variables are baked in **at build time**: changing `VITE_API_URL` requires a rebuild/redeploy of the frontend.

## 4. Seeding and demo accounts in production

`npm run db:seed` **refuses to run** with `NODE_ENV=production` unless both `ALLOW_DEMO_SEED_IN_PRODUCTION=true` and `SEED_DEMO_PASSWORD` (≥ 8 chars) are set. When set, that password is used for newly created demo accounts (or existing ones if `SEED_RESET_PASSWORDS=true`) instead of the documented `admin123` / `farmer123` / `buyer123`. The documented defaults are for local development only. Never run a public site with them.

## 5. Option A (split) in short

1. Deploy `backend/` to your Node host: build `npm run build`, start `npm start`, set the env vars above, `TRUST_PROXY=1`.
2. Deploy the frontend to Vercel with root directory `frontend/`, build `npm run build`, output `dist`, and `VITE_API_URL=https://<your-api-host>/api`.
3. Add a SPA fallback rewrite for the frontend project: `{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }`.
4. Set `CORS_ORIGINS` on the API to the frontend's origin.

## 6. Option B (Vercel full-stack) in short

The root `vercel.json` builds the frontend (`npm run vercel-build` runs `prisma generate` then the Vite build), serves `frontend/dist`, maps `/api/*` directly to the catch-all function `api/[...path].ts` and rewrites `/health` to `/api/health`. Import the repo root as the Vercel project; set the env vars from §3 (`VITE_API_URL` empty).

Things to watch (all unverified until `vercel build` + a preview deploy are run): the TypeScript import of `../backend/src/app` from `api/[...path].ts`, the `vercel.json` `functions` glob matching `api/[...path].ts`, and Prisma's engine being bundled (`includeFiles` + `binaryTargets` are set for this).

## 7. Verification checklist (nothing here is pre-ticked)

- [ ] `GET <site>/health` returns `200` with `"db": {"ok": true}` (a broken DB returns `503`)
- [ ] Production boot with no/example `JWT_SECRET` fails (try it once on a preview deployment)
- [ ] Register a user, log in, place an order: the app works end to end on the live URL
- [ ] **Persistence:** `node scripts/verify-persistence.mjs write https://<site>/api`, redeploy or wait 30+ minutes, then `node scripts/verify-persistence.mjs check https://<site>/api` prints PASS. If FAIL, the database is not persistent: use Postgres or label the site a read-only demo
- [ ] Frontend calls the right API (browser network tab shows `/api/...` or your `VITE_API_URL`, no calls to `localhost`)
- [ ] A cross-origin request from a non-listed origin is refused (split deploy)
- [ ] Response headers include `x-content-type-options: nosniff` (helmet)
- [ ] Admin → "Trigger Sync Now" works with `DATA_GOV_API_KEY` set; note the result in the README sync log
- [ ] Demo logins are hidden (or intentionally enabled) and the default demo passwords do **not** work

## 8. Known security note

The JWT is stored in the browser's `localStorage`, so any XSS vulnerability could steal it. This is a documented, accepted risk for a student project; moving to an httpOnly, SameSite cookie is the standard fix and is **not built**. Helmet, CORS allow-listing and auth rate limiting are in place.
