# KisanConnect - implementation status (brief "Correct and complete the KisanConnect project")

Legend: DONE = implemented and checked as stated. PARTIAL = built but part not verified/finished. NOT DONE = not done.
"fake DB" = verified against the in-memory Prisma stand-in (`backend/tests/helpers/fakePrisma.ts`), NOT a real database.

| # | Item | Status | Evidence / gap |
|---|------|--------|----------------|
| 0 | Ground rules | DONE | No rewrite; .env gitignored and excluded; unbuilt items marked "Not built"; demo data labelled |
| 1 | Landed price / ranking / pooling / threshold / configurable assumptions | DONE | `config/pricing.ts`, `services/landedPrice.ts`; unit tests + fake DB |
| 2.1 | Order status UI + state machine (409) | DONE | Unit + fake-DB tests; UI buttons smoke-tested in a browser against mocked API |
| 2.2 | kg quantities, decimals, zod, stock check, transaction, server price | VERIFIED (SQLite) | Above-stock returns `409 OUT_OF_STOCK` (`Only X kg left`); `0`/negative/`NaN` return `400 INVALID_QUANTITY`. Client `CheckoutPanel.tsx` sends `Idempotency-Key` header (reused per checkout attempt and preserved across 503 retries). Unkeyed `POST /orders` retry after a post-commit timeout creates a duplicate (explicit limit; keyed retry deduplicates to 1 DB row). Verified by `vitest` (`96/96` across `10` files, including real SQLite `sqliteQueue.test.ts` late-commit & orphan-cap tests), `e2e` (`22/22` on SQLite copy), `e2e:concurrency` (`5/5` WSL Linux Node 22 native + `5/5` WSL Node 22 `rhel` env [same binary `35860a5c...`] + `5/5` Windows `win32` native DLL [`7d58cada...`], including `(d) busy lock returns 503 and rolls back`). SQLite `file:` queue is per-process only (`30 s` caller timeout > `25 s` Prisma max tx + `26 s` orphan cap); Postgres concurrency NOT RUN |
| 2.3 | Unit-normalised mandi comparison, local market, name + date | DONE | fake DB + verified in `e2e.ts` on real SQLite |
| 2.4 | optionalAuth + farmerOnly | DONE | fake DB + verified in `e2e.ts` on real SQLite; UI reads `?farmerOnly=true` |
| 2.5 | PATCH mass-assignment whitelist | DONE | fake DB + verified in `e2e.ts` on real SQLite |
| 2.6 | Reviews API + UI | DONE | fake DB + verified on real SQLite; rating shown on product, card, farmer page; review form on dashboards (COMPLETED orders) |
| 2.7 | Alerts frontend + cron regardless of key + demo labels | PARTIAL | Controls on commodity + mandi pages; `ENABLE_CRON=false` verified in server startup log (`[Cron] Scheduled jobs disabled (ENABLE_CRON=false)`), default ON (`process.env.ENABLE_CRON !== 'false'`). Live hourly `0 * * * *` / `*/5` firing NOT re-run in this pass |
| 3.1-3.8 | JWT guard, localStorage risk documented, contact privacy, seed guard, rate limit, CORS, paise, helmet | DONE | Tests for 3.1/3.3/3.5/3.6/3.8; seed executed on real SQLite (prod guard code-reviewed) |
| 4.1 | vercel.json + DEPLOY.md | PARTIAL | Deleted duplicate `api/index.ts`; single `api/[...path].ts` entrypoint + `vercel.json` updated; unverified until `vercel build` and preview deploy |
| 4.2 | Verify SQLite persistence live / move to Postgres | NOT DONE | Awaiting Postgres `DATABASE_URL` + live Vercel target before switching `schema.prisma` to `postgresql` and adding `mode: 'insensitive'` |
| 4.3 | VITE_API_URL for prod | DONE | Defaults to `/api` in production builds; documented |
| 4.4 | Health check with DB | DONE | Verified `200` with `db.ok: true` on live SQLite process + `200`/`503` in tests |
| 5.1 | 10 farmers / 5 states / 2+ buyers with lat/lng | DONE | Executed `prisma generate`, `db push`, and `seed.ts` on real SQLite (`1 admin, 10 farmers across 5 states, 3 buyers, 10 markets, 24 commodities`); fixed empty `SEED_DEMO_PASSWORD` handling |
| 5.2 | DEMO badges on price tables + ProductCard | DONE | Browser smoke test (mocked API) |
| 5.3 | README corrected; one real sync recorded | PARTIAL | README corrected; **real sync NOT run** (needs user's `DATA_GOV_API_KEY`); log table left blank on purpose |
| 5.4 | Remove transparency/cheaper claims | DONE | grep clean; homepage/marketplace copy rewritten |
| 6.1 | lat/lng, haversine + tests, district fallback | DONE | |
| 6.2 | landedPrice engine + config | DONE | |
| 6.3 | GET /marketplace/offers | DONE | fake DB + verified in `e2e.ts` on real SQLite |
| 6.4 | Checkout confirmation, Proceed anyway, server recompute, stored breakdown | DONE | fake DB + real SQLite `e2e.ts` + browser smoke test (mocked API) |
| 6.5 | Batches, kg-share split, 20x5 kg test | VERIFIED (SQLite / fake DB; Postgres NOT RUN) | fake DB (`P2002` retry, `P2028`/`P1008` -> `503 BUSY_RETRY`, hanging-task orphan-cap queue recovery, late-commit `Idempotency-Key` retry safety) + real SQLite `sqliteQueue.test.ts` (keyed late commit -> 1 DB row; unkeyed late commit -> duplicate documented limit; still-running orphan cap `SQLITE_QUEUE_ORPHAN_CAP_MS=26_000` avoids `P1008`) + real SQLite `e2e` (`20x5kg` lock) + `e2e:concurrency` (`5/5` WSL native + `5/5` WSL `rhel` env [same binary `35860a5c...`] + `5/5` Windows `win32` native) + `(d) busy lock returns 503 and rolls back`. Queue is per-process only (not across instances / not Vercel) |
| 6.6 | Admin batches/status counts/above-5%/manual lock | DONE | fake DB + real SQLite `e2e.ts` |
| 6.7 | "Not built" in UI + docs | DONE | |
| 7 | README cleanup | DONE | Pricing sources are named (TruckGuru, RBI via Scroll) with no URLs; not re-verified |
| 8 | Tests + manual e2e script | VERIFIED | `vitest` (`10` files, `96` tests — `89` pre-Pass-1 -> `91` -> `92` -> `93` -> `96`), `tsc --noEmit` (`0` errors), backend+frontend `lint` (`0` warnings), frontend `build`, `e2e` (`22/22` on SQLite copy), `e2e:concurrency` (`5/5` WSL Linux native + `5/5` WSL Linux `rhel` env [same binary] + `5/5` Windows `win32` native on fresh `cp` copies, 5 steps including `(d) busy lock returns 503 and rolls back`) |
| 9 | Do-nots | DONE | Theme/pages unchanged, demo passwords unchanged, SIH26033 still marked unverified |

## Known gaps
- Real `data.gov.in` sync (`DATA_GOV_API_KEY`) not yet run; hourly alert cron (`0 * * * *`) not waited out at `:00` (`checkAndTriggerAlerts()` verified directly on real SQLite; `*/5` batch-lock cron verified live).
- Postgres migration (`schema.prisma` datasource change, `db push`, `mode: 'insensitive'` on search filters, concurrent Postgres `createOrder`), `vercel build`, and live Vercel/GitHub deployment have **NOT RUN** — do not treat SQLite queue fixes as multi-instance / serverless concurrency safety.
- Unkeyed `POST /api/orders` retry limit: a client retrying without `Idempotency-Key` after a post-commit timeout creates a duplicate second order (`tests/sqliteQueue.test.ts` `2(b)`); `CheckoutPanel.tsx` always sends and preserves `Idempotency-Key` across 503 retries, and callers must supply `Idempotency-Key`.
- Baseline archive provenance: `baseline/` (`orderService.ts` SHA-256 `1addf4ec...`, matching `kisanconnect for rev 2.zip` from `2026-11-26T08:15:17Z`) already includes the initial `withSqliteOrderQueue()` pass; pre-queue `500` reproduction (`6bded3ca...`) is NOT VERIFIED against this local `baseline/`.
- Worked example: the brief's Rs408 needs platform fee + spoilage excluded; full stack is Rs424.93 (+21%).
- One item per order; straight-line distances; tokens in localStorage (accepted risk documented in README/DEPLOY/client.ts); `OrdersPanel.tsx` verified clean without `|| true`.
