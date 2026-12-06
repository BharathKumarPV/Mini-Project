# KisanConnect

**Mandi price tracking, plus a farmer-to-buyer marketplace that shows the delivered ("landed") price before you confirm.**

A student project (VTU mini project). Not a production service.

> **Problem statement:** this project is associated with Smart India Hackathon **SIH26033**. The official problem description has **not been verified** against the source; treat any wording of it in this repo as unverified.

---

## What it does

- **Mandi prices**: daily wholesale prices by commodity and market, 90-day history charts, side-by-side market comparison, a Leaflet map of markets. Source: [data.gov.in AGMARKNET](https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi) **once a sync has been run with your own API key**. Until then the database contains **seeded DEMO rows**, labelled `DEMO` on every price table.
- **Marketplace**: farmers list produce (priced per kg / quintal / tonne, or per box / dozen / piece). Buyers order in **kg, decimals allowed**.
- **Landed price before confirmation**: farm price + transport + packaging + last mile + platform fee + spoilage allowance + payment cost, with the assumptions shown. Compared with a local reference price (your own shop price, else the nearest mandi price). Decision rule: at or below reference → `PROCEED`; up to 5% above → `OFFER_ALTERNATIVES`; more than 5% above → `DO_NOT_AUTO_CONFIRM` (needs an explicit "Proceed anyway").
- **Farmer ranking by landed cost**, not sticker price (`GET /api/marketplace/offers`).
- **Pooled batches**: buyers in the same district can join one shipment from one farmer; transport cost is split by kg share. A batch locks at the minimum quantity, at the cutoff time, or when an admin locks it.
- **Order lifecycle**: `PENDING → ACCEPTED → PROCESSING → READY → COMPLETED`, `CANCELLED` only from `PENDING`/`ACCEPTED`. Illegal moves return `409`. Farmers, buyers and admins each get the controls for their role.
- **Reviews**: buyer ↔ farmer, 1–5 stars, only after an order is `COMPLETED`.
- **Price alerts**: set from commodity and mandi pages; checked hourly whether or not an API key is set. Alerts that fire on demo data are labelled `[DEMO]`.
- **Dashboards** for farmers, buyers and admins (admin: batches, order status counts, orders above the threshold, manual batch lock).

## Not built

Marked "Not built" in the UI as well.

- Online payment (no gateway; the 2% payment cost is an assumption only)
- Delivery-partner integration and delivery tracking (batch "Dispatched/Delivered" are manual admin marks)
- Collection centres (documented only)
- Route optimisation (distance is straight-line haversine, not road distance)
- Price forecasting
- B2B / FPO onboarding
- Scheduled alerts/sync on serverless hosting (see DEPLOY.md)

---

## Tech stack

React 18 + Vite + TypeScript + Tailwind + Recharts + Leaflet (frontend); Node + Express + TypeScript + Prisma + SQLite + zod + JWT (backend); helmet, express-rate-limit; vitest + supertest (tests).

## Quick start

Prerequisites: Node 18+, npm 9+.

```bash
npm run install:all
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
npm run db:setup      # prisma generate + db push + seed (demo data)
npm run dev           # frontend http://localhost:5173, API http://localhost:3000
```

### Database steps when upgrading an existing checkout

The changes are **additive** (new columns, tables `Batch` and `ReferencePrice`). From `backend/`:

```bash
npx prisma generate
npx prisma db push          # adds the new columns/tables; no data is dropped
npm run db:seed             # OPTIONAL: re-seeds demo data. Existing databases: see note
```

Legacy rows are backfilled automatically on server start (`pricePaise`, `quantityKg` on products). The new seed adds 10 farmers across 5 states and 3 buyers; for a clean demo, delete `database/kisanconnect.db` and run `npm run db:setup` again. The seed is not designed to be layered on a database that already holds the old demo users.

## Demo credentials (local development only)

| Role | Email | Password |
|------|-------|----------|
| Admin | admin@kisanconnect.in | admin123 |
| Farmer (Ramesh Kumar, Nashik) | farmer@demo.in | farmer123 |
| Farmers 2-10 | farmer2@demo.in … farmer10@demo.in | farmer123 |
| Buyer (Pune) | buyer@demo.in | buyer123 |
| Buyer 2 (Bangalore), Buyer 3 (Chennai) | buyer2@demo.in, buyer3@demo.in | buyer123 |

These passwords are unchanged from the previous version. **In production** the seed refuses to run unless both `ALLOW_DEMO_SEED_IN_PRODUCTION=true` and `SEED_DEMO_PASSWORD` (≥ 8 chars) are set; that password then replaces the defaults for every demo account. Existing demo accounts keep their password hashes unless `SEED_RESET_PASSWORDS=true` is explicitly set. Login-page quick-fill buttons only appear in `npm run dev` (or with `VITE_SHOW_DEMO_LOGINS=true`).

## Demo data vs real data

| What | Where | How it is labelled |
|---|---|---|
| Mandi prices from `prisma/seed` | `MarketPrice.source = "demo-seed"` | `Demo data` / `DEMO` badge on every price table |
| Farmers, listings, the sample order | `isDemo = true`, names end in `[DEMO]` | `DEMO` badge on product cards and pages |
| National reference price per commodity | `ReferencePrice.source = "demo-assumption"` | Shown as "demo value" in the checkout |
| Real AGMARKNET rows | `source = "data.gov.in"` | Source link, price date, market name |

The seed's demo prices and reference prices are **invented placeholders**, not real figures.

### Real-data sync log

| Date | Rows fetched | Result |
|---|---|---|
| _not yet run_ | - | A real sync needs your own `DATA_GOV_API_KEY` and network access. It has **not** been run for this repo. After running Admin → "Trigger Sync Now", record the date, row count and result here. |

---

## Pricing model (assumptions, not facts)

```
landed total = farm price
             + transport share
             + packaging
             + last mile
             + platform fee
             + spoilage allowance   (spoilage % × farm price)
             + payment cost         (payment % × subtotal before payment)
```

Each component is rounded to paise on its own and the total is their sum, so the lines always add up exactly.

| Assumption | Default | Env var | Basis |
|---|---|---|---|
| Mini-truck rate | ₹27 / km | `PRICING_TRUCK_RATE_PER_KM` | TruckGuru published rate, **indicative**, not re-verified |
| Truck capacity | 1000 kg | `PRICING_TRUCK_CAPACITY_KG` | assumption |
| Haul multiplier | ×2 (empty return counted) | `PRICING_HAUL_KM_MULTIPLIER` | assumption |
| Packaging | ₹20 single / ₹10 pooled | `PRICING_PACKAGING_SINGLE`, `_BULK` | assumption |
| Last mile | ₹60 doorstep / ₹15 community drop | `PRICING_LASTMILE_DOORSTEP`, `_COMMUNITY` | assumption |
| Platform fee | ₹10 per order | `PRICING_PLATFORM_FEE` | assumption |
| Payment cost | 2% | `PRICING_PAYMENT_PCT` | assumption (no gateway integrated) |
| Spoilage | 3% of farm price (3–5% range) | `PRICING_SPOILAGE_PCT` | assumption |
| Threshold | 5% | `PRICING_THRESHOLD_PCT` | design choice |

The "farmers receive a small share of the consumer price" motivation comes from an RBI study as reported by Scroll. It is **context only**, not an input to any calculation, and the exact figure has not been re-verified here. All numbers above are returned verbatim in API responses under `assumptions` and shown as assumptions in the UI. No component hard-codes them.

Transport: a single order pays for the whole haul (`ceil(kg/1000)` trucks × 2 × km × rate). A pooled order pays `haul(batch kg) × its kg ÷ batch kg`, and shares are allocated by largest remainder so they sum exactly to the batch total. Distance is haversine between coordinates, falling back to district centroids (a small indicative table in `backend/src/lib/geo.ts`).

**Worked example and a discrepancy.** For 5 kg onions (farm ₹220, shop ₹350): nearby farmer + ₹20 transport ≈ ₹343 and a 20×5 kg pooled batch at 15 km ≈ ₹308 (−12%) both reproduce within ₹1. The "distant farmer, ₹100 transport = ₹408" figure reproduces **only if platform fee and spoilage are left out**. With the full cost stack the same order is **₹424.93 (+21%)**. The decision (`DO_NOT_AUTO_CONFIRM`) is the same either way; both cases are covered by tests.

### Money

All **new** money fields are **integer paise** (`pricePaise`, `totalPaise`, `farmTotalPaise`, `transportSharePaise`, …). Legacy `Float` rupee columns (`Product.price`, `Order.totalAmount`) are kept in sync for old code. Mandi prices stay as `Float` ₹/quintal as reported by the source.

Quantities are canonical **kg** (`Product.quantityKg`, `Order.quantityKg`) for weight units. Box/Dozen/Piece listings use `quantity` and are "not comparable" to mandi prices and get no landed price.

---

## Environment variables

Defined in `backend/.env.example` and `frontend/.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `file:../database/kisanconnect.db` | Prisma connection |
| `JWT_SECRET` | example value | **Required in production**; the server refuses to start if missing, < 16 chars or an example value |
| `NODE_ENV` | `development` | `production` turns on the safety checks |
| `PORT` | `3000` | API port |
| `CORS_ORIGINS` | none | Comma-separated allowed browser origins (production default: none) |
| `TRUST_PROXY` | unset | Set to `1` behind a proxy so rate limits see real IPs |
| `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_MIN` | `20` / `15` | Login + register limit per IP |
| `DATA_GOV_API_KEY` | unset | Enables real AGMARKNET sync |
| `SYNC_INTERVAL_HOURS` | `6` | Scheduled sync interval (needs the key) |
| `SEED_DEMO_PASSWORD` | unset | Required (with `ALLOW_DEMO_SEED_IN_PRODUCTION=true`) to seed in production; sets the password for new demo accounts |
| `ALLOW_DEMO_SEED_IN_PRODUCTION` | unset | Must be `true` to allow `db:seed` when `NODE_ENV=production` |
| `SEED_RESET_PASSWORDS` | unset | Set to `true` to explicitly overwrite existing demo user passwords during `db:seed` |
| `PRICING_*` | see table above | Pricing assumptions |
| `BATCH_MIN_KG` / `BATCH_CUTOFF_HOURS` | `100` / `48` | Batch lock rules |
| `BATCH_DISPATCH_START_HOURS` / `_END_HOURS` | `12` / `36` | Informational dispatch window |
| `OFFERS_DEFAULT_RADIUS_KM` | `150` | Default sourcing radius |
| `VITE_API_URL` | `http://localhost:3000/api` (dev), `/api` (prod build) | Frontend → API base URL, build-time |
| `VITE_SHOW_DEMO_LOGINS` | `false` | Show demo login buttons on a deployed demo |

## API (main additions)

| Method | Endpoint | Notes |
|---|---|---|
| GET | `/api/marketplace/offers?commodityId=&qtyKg=&buyerLat=&buyerLng=&radiusKm=` | Farmers ranked by landed cost; falls back to buyer profile or `state`/`district` |
| GET | `/api/marketplace/products?farmerOnly=true` | Own listings (login required) |
| GET | `/api/marketplace/farmers/:id` | Public farmer page (rating, reviews, listings; no contact info) |
| POST | `/api/orders/quote` | Landed-price preview and alternatives |
| POST | `/api/orders` | Server recomputes price; `409 REQUIRES_ACKNOWLEDGEMENT` when above threshold |
| PATCH | `/api/orders/:id/status` | State machine; `409` illegal move, `403` wrong role |
| POST | `/api/reviews` | After `COMPLETED`, participants only |
| PATCH | `/api/auth/location` | Set district/state/coordinates |
| GET | `/api/admin/overview` | Batches, status counts, orders above threshold |
| POST | `/api/admin/batches/:id/lock` / `.../status` | Manual lock; manual Dispatched/Delivered |
| GET | `/health`, `/api/health` | `200` ok / `503` when the DB check fails |

Other endpoints are unchanged (markets, commodities, prices, alerts, dashboards).

## Privacy and security

- A counterparty's **mobile number** is shown only once the order is `ACCEPTED` or later. Emails are never returned in lists or order details; the public farmer page has no phone, email or coordinates.
- Product `PATCH` only accepts a whitelist of fields (`farmerId`, `isDemo`, `commodityId` are ignored); `POST` sets `isDemo=false` server-side.
- helmet, CORS allow-list, login/register rate limiting, production refusal of weak JWT secrets and of default seeds.
- **Known risk:** the JWT is kept in `localStorage`, so an XSS bug could steal it. Not changed; see Known limitations.

## Testing

```bash
npm run lint                    # ESLint: backend + frontend, zero warnings allowed
npm run typecheck               # backend tsc
cd backend && npm test          # vitest
npm run e2e --prefix backend    # manual e2e against a running, seeded server
```

Covered by automated tests: landed-price engine (worked examples), batch allocation (20 × 5 kg), geo/haversine, unit normalisation, quantity validation, order state machine (including `409`s), product PATCH whitelist, `farmerOnly`, contact privacy, reviews, rate limiting, CORS/helmet, health, admin overview.

**Honest scope of those tests.** The route/flow tests and the e2e script run against an **in-memory stand-in for Prisma** (`backend/tests/helpers/fakePrisma.ts`), because the Prisma engine could not be downloaded in the authoring environment. They verify the application logic and the HTTP contract, **not** real SQL behaviour (unique-index races, real transactions). Run `npm run e2e --prefix backend` against a real seeded database before relying on them. The frontend was verified by `tsc`, ESLint, a production build, and a browser smoke test against mocked API responses.

## Known limitations

- **Demo data** unless you run a real sync; seeded prices and reference prices are placeholders.
- **SQLite is not durable on serverless hosting.** Use Postgres or call the deployment a read-only demo (see DEPLOY.md). Search filters use `contains`, which is case-sensitive on Postgres (not yet adjusted).
- **Tokens in `localStorage`** (XSS risk); no refresh tokens or httpOnly cookies.
- **One item per order** in this version (the API rejects multi-item orders).
- **Distance is straight-line**; district centroids are approximate. Pricing numbers are assumptions, not carrier quotes.
- The local reference price is the buyer's own shop price, else a mandi price or a national placeholder; it is not a measured retail price.
- Pooled orders are cancellable by the buyer only while the batch is `OPEN`.
- Cron jobs (alerts, sync, batch lock) need a long-running server; on serverless only lazy batch locking runs.
- Worked-example discrepancy described above (₹408 vs ₹424.93).
- The marketplace does **not** claim to be cheaper than retail. It shows the landed price and tells you when it is not.
- Database handles inside services are typed loosely (`Db` in `backend/src/lib/dbTypes.ts`) because Prisma's generated types were unavailable while writing this. After `prisma generate` on your machine, `npm run typecheck` may surface type errors that could not be seen here; tighten `Db` to `Prisma.TransactionClient` then.

## Project structure

```
backend/src/config/     env + pricing assumptions
backend/src/lib/        geo, units, money, errors
backend/src/services/   landedPrice, allocation, batching, orderService, offers, quote, referencePrice, ...
backend/src/routes/     Express routers
backend/tests/          vitest suites (+ in-memory Prisma stand-in)
backend/scripts/e2e.ts  manual end-to-end script
frontend/src/           pages, components (Orders, Marketplace, Alerts, UI), api clients
api/[...path].ts, vercel.json, DEPLOY.md, scripts/verify-persistence.mjs
```

## Data disclaimers

Mandi prices are indicative wholesale rates reported by APMC markets via data.gov.in (NDSAP/OGD licence). Comparisons do not include transport, fees, quality or local factors; the landed price does, using the stated assumptions.

## License

MIT. Data sourced from Government of India open data portals.
