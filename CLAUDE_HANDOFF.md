# KisanConnect (Rev 2) — SQLite Concurrency Diagnosis, Fix & Verification Report for Claude

**Project root:** `C:\Users\bhara\OneDrive\Documents\New project\kisanconnect for rev 2\kc`  
**Context:** VTU mini project (`SIH26033` association — problem statement remains **unverified**).  
**Guardrails preserved:** `backend/database/kisanconnect.db` untouched (SHA-256 unchanged: `4C4CDE7BDEAEDA5376298A75B071EF5CC0D87A81A63F5BF4AD27FA760C7D3A6F`); demo passwords, theme, page names, and `localStorage` JWT risk note untouched.

---

## 1. Step 1 — Instrumented Failure Path & Exact Timeout Observation (Linux WSL, SQLite)

### Instrumentation Added
1. `backend/src/routes/orders.ts` (`handle()`, lines 25–38 — **kept in codebase**): logs `{ name, code, message, stack }` for every non-`HttpError` exception instead of a bare string message.
2. Temporary `stage` tracker inside `createOrderOnce` in `backend/src/services/orderService.ts` (`product.findFirst`, `loadQuoteContext`, `$transaction.enter`, `tx.*`) — **used only to pinpoint the failing call, then removed during Step 3**.

### Observed Server Output Under Contended SQLite Lock (5 parallel `POST /api/orders`)
When 5 parallel `POST /api/orders` requests executed in WSL Ubuntu Linux against a fresh copy of `kisanconnect.db` while SQLite's write lock exceeded the 5000 ms timeout:

- All 5 pre-transaction reads (`product.findFirst` + `loadQuoteContext`) completed and then **failed at `$transaction.enter`** (`prisma.$transaction(...)`):
```text
5x POST /api/orders under busy SQLite: [{"status":500,"body":{"error":"Internal server error"}},{"status":500,"body":{"error":"Internal server error"}},{"status":500,"body":{"error":"Internal server error"}},{"status":500,"body":{"error":"Internal server error"}},{"status":500,"body":{"error":"Internal server error"}}]

[createOrderOnce] non-HttpError at stage="$transaction.enter" P1008 Operations timed out after `N/A`. Context: The database failed to respond to a query within the configured timeout — see https://pris.ly/d/sqlite-connector for more details. Database: /tmp/kc-step1-cap.db
[orders] {
  name: 'PrismaClientKnownRequestError',
  code: 'P1008',
  message: 'Operations timed out after `N/A`. Context: The database failed to respond to a query within the configured timeout — see https://pris.ly/d/sqlite-connector for more details. Database: /tmp/kc-step1-cap.db',
  stack: 'PrismaClientKnownRequestError: Operations timed out after `N/A`. Context: The database failed to respond to a query within the configured timeout — see https://pris.ly/d/sqlite-connector for more details. Database: /tmp/kc-step1-cap.db\n' +
    '    at _r.transaction (.../@prisma/client/runtime/library.js:111:12319)\n' +
    '    at async Proxy._transactionWithCallback (.../@prisma/client/runtime/library.js:130:7924)\n' +
    '    at async createOrderOnce (.../src/services/orderService.ts:238:12)\n' +
    '    at async createOrder (.../src/services/orderService.ts:334:14)\n' +
    '    at async <anonymous> (.../src/routes/orders.ts:238:19)'
}
```
- **SQLite PRAGMAs verified directly via `PrismaClient`:** `journal_mode = 'delete'`, `busy_timeout = 5000`, `synchronous = 2` (`FULL`).
- Also reproduced identically with 5 parallel `$transaction` calls (~6297 ms default URL vs ~6250 ms `connection_limit=5`: 4 succeeded, 1 failed `P1008`).

---

## 2. Step 2 — Root Cause Explanation (Recorded Before Fix Changes)

1. **Why SQLite fails under concurrent `POST /api/orders`:**
   - Prisma's SQLite driver leaves SQLite in `journal_mode = DELETE`, `synchronous = FULL`, and `busy_timeout = 5000` ms across Prisma's pooled SQLite connections.
   - Moving `product.findFirst` and `loadQuoteContext` (profiles, reference price lookup, quote, open-batch lookup) outside `prisma.$transaction` shortened each individual write transaction, **but** meant that when 5 `POST /api/orders` requests arrive concurrently, those external reads run **in parallel on SQLite** at the same time other requests enter `$transaction` (`BEGIN IMMEDIATE` -> `RESERVED` -> `PENDING` -> `EXCLUSIVE` on commit) and sync rollback journals.
   - Because SQLite supports only one writer at a time and `DELETE`-mode commits must clear active `SHARED` read locks before taking an `EXCLUSIVE` lock + calling `fsync()`, slower container/virtualized filesystems (or multi-request write lock contention) push queued `$transaction` starts past the 5000 ms `busy_timeout`. That also explains why `(b)` (only 2 parallel requests) consistently passed on slower Linux disks while `(a)` and `(c)` (5 parallel requests) hit `[201, 500, 500, 500, 500]`.
2. **Why it returned HTTP `500` instead of `503 BUSY_RETRY`:**
   - Prisma's `sqlite-connector` surfaces that timeout as **`PrismaClientKnownRequestError` with `code: 'P1008'`** (`"Operations timed out after \`N/A\` ... sqlite-connector"`).
   - Previously, `isTxBusyOrTimeoutError()` in `orderService.ts` only checked `P2028`, `P2024`, `P2034`, and substrings such as `'transaction already closed'`, `'sqlite_busy'`, `'database is locked'` — **not `P1008`** or `'operations timed out'`. Thus `P1008` bypassed `503 BUSY_RETRY` and hit `routes/orders.ts` `handle()`, returning `500`.

---

## 3. Step 3 — Evaluation of Fix Options & Chosen Approach

| Option | Assessment | Decision |
|---|---|---|
| **(a) Serialize `createOrder` per process with a promise queue on SQLite only (`file:` URLs)** | Eliminates intra-process parallel read/write lock contention and `BEGIN IMMEDIATE` queuing on `DELETE`-mode SQLite. Concurrent callers get deterministic stock checks and batch joins (`5×201` on `(c)`) while Postgres (`postgresql://`) remains 100% concurrent. | **CHOSEN (primary fix)** |
| **(b) Keep reads inside `$transaction` and raise SQLite busy timeout** | Increases lock hold duration across 6+ quote reads for *both* SQLite and Postgres, requires changing SQLite pragmas/connection behavior, and still breaks if N concurrent writers exceed the raised timeout or collide upgrading `SHARED -> RESERVED`. | **REJECTED** |
| **(c) Map confirmed timeout error code (`P1008`) to `503 BUSY_RETRY`** | Essential defense-in-depth now that `P1008` is confirmed from Step 1 logs, preventing `500` if an *external* writer/cron locks SQLite past 5000 ms or Postgres times out. Insufficient alone because check `(a)` requires `accepted === 2` on 10 kg stock rather than `4×503`. | **CHOSEN (paired with (a))** |

### Changes Implemented (`backend/src/services/orderService.ts`)
- Added `isSqliteUrl()` (`(process.env.DATABASE_URL ?? '').trim().startsWith('file:')`) and `withSqliteOrderQueue()` FIFO promise chain around `createOrder()` (swallowing tail rejections via `next.catch(() => undefined)` so a failed order never stalls subsequent requests; no queuing on Postgres).
- Updated `isTxBusyOrTimeoutError()` to recognize **`P1008`** and `'operations timed out'` after confirming `P1008` in Step 1, mapping them to **`503 { code: 'BUSY_RETRY' }`**.
- Removed temporary `stage` debug instrumentation from `createOrderOnce()` while retaining structured error logging (`name`, `code`, `message`, `stack`) in `routes/orders.ts` `handle()`.

---

## 4. Step 4 — `scripts/concurrency.ts` & Unit Test Updates

- **`backend/scripts/concurrency.ts`:**
  - Non-2xx responses without a `body.code` now log `HTTP_<status>` (never `"OK"` for `500` or any non-2xx).
  - Step `(c)` asserts `statuses.every(s => s !== 500)`, every response is `201` or `503 BUSY_RETRY`, `accepted.length >= 1`, `openBatches.length === 1`, and `batch.totalKg === accepted.length * 5`.
- **`backend/tests/flows.test.ts`:**
  - Added fake-DB coverage confirming `P1008` (`PrismaClientKnownRequestError`, `"Operations timed out after \`N/A\`..."`) maps to **`503 BUSY_RETRY`**, and verifying that `withSqliteOrderQueue()` recovers cleanly on the following `201` order when `DATABASE_URL` starts with `file:`.

---

## 5. Step 5 — Ten Consecutive Linux (`WSL Ubuntu`) `e2e:concurrency` Runs on Fresh DB Copies

Environment: WSL Ubuntu (`Node v24.15.0`, Linux `libquery_engine-debian-openssl-3.0.x.so.node`), fresh copy of `backend/database/kisanconnect.db` per run (`/tmp/kc-linux-run-1..10.db`), `AUTH_RATE_LIMIT_MAX=1000`, `ENABLE_CRON=false`, server log checked for zero `[orders]` errors on every run.

```text
================ LINUX RUN 1/10 (port=3101, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 2/10 (port=3102, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 3/10 (port=3103, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 4/10 (port=3104, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 5/10 (port=3105, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 6/10 (port=3106, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 7/10 (port=3107, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 8/10 (port=3108, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 9/10 (port=3109, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ LINUX RUN 10/10 (port=3110, ready=1) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
```

**External Lock `P1008` Fallback Check After Fix (Linux WSL):** Re-ran the 5.5s external SQLite lock contention test against updated code: Request 1 returned `503 {"code":"BUSY_RETRY"}` instead of `500`, the queue recovered cleanly once the external lock released, Requests 2–5 returned `201`, and server stderr contained zero `[orders]` errors.

---

## 6. Step 6 — Windows Verification & Comparison

### Windows Acceptance Checks (All Run After Final Code Edit)
- **Backend (`vitest` / `tsc` / `lint`):** `Test Files 9 passed (9)`, `Tests 91 passed (91)`, `tsc --noEmit` `0` errors, `eslint src tests scripts --ext ts --max-warnings 0` `0` warnings.
- **Frontend (`lint` / `build`):** `eslint src --ext ts,tsx --report-unused-disable-directives --max-warnings 0` `0` warnings, `tsc && vite build` succeeded (`2323 modules transformed`, built in `13.77s`).
- **`backend/database/kisanconnect.db` SHA-256:** `4C4CDE7BDEAEDA5376298A75B071EF5CC0D87A81A63F5BF4AD27FA760C7D3A6F` (before == after).

### Windows `npm run e2e` and 3× `npm run e2e:concurrency` on Fresh DB Copies
```text
================ WINDOWS e2e (port=3201, ready=True) ================
22 passed, 0 failed, 22 steps
EXIT=0
================ WINDOWS concurrency-1 (port=3202, ready=True) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ WINDOWS concurrency-2 (port=3203, ready=True) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
================ WINDOWS concurrency-3 (port=3204, ready=True) ================
PASS  setup: health check, logins, location, and clean commodity slot
      (a) statuses=[201,201,400,400,400] codes=["OK","OK","INVALID_QUANTITY","INVALID_QUANTITY","INVALID_QUANTITY"]
PASS  (a) 5 x 4 kg parallel orders on 10 kg stock -> exactly 2 accepted, stock = 2 kg, never 500
      (b) statuses=[201,400] codes=["OK","INVALID_QUANTITY"]
PASS  (b) 2 x 6 kg parallel orders on 10 kg stock -> 1 accepted, 4 kg left, never 500
      (c) statuses=[201,201,201,201,201] codes=["OK","OK","OK","OK","OK"]
      (c) accepted=5, openBatches=1, batch.totalKg=25
PASS  (c) 5 concurrent BATCH joiners -> each 201 or 503 BUSY_RETRY, <= 1 OPEN batch, totalKg = accepted * 5

4 passed, 0 failed, 4 steps
EXIT=0
```

**Comparison (Linux vs Windows):**
- **Before the fix (reported on Linux):** `DELETE`-mode SQLite write contention + parallel external reads triggered `P1008` at `$transaction.enter`, yielding `[201, 500, 500, 500, 500]` on `(a)` and `500`s on `(c)`. (No pre-fix Windows run was captured.)
- **After the fix (Linux 10/10 & Windows 3/3):** Both Linux WSL and Windows produce identical, deterministic outcomes:
  - `(a)` `[201, 201, 400, 400, 400]` (`["OK", "OK", "INVALID_QUANTITY", "INVALID_QUANTITY", "INVALID_QUANTITY"]`, `2 kg` left)
  - `(b)` `[201, 400]` (`["OK", "INVALID_QUANTITY"]`, `4 kg` left)
  - `(c)` `[201, 201, 201, 201, 201]` (`["OK", "OK", "OK", "OK", "OK"]`, `accepted=5`, `openBatches=1`, `batch.totalKg=25`)
  - Notice why `(a)` rejected orders return `400 INVALID_QUANTITY` instead of `409 OUT_OF_STOCK`: with per-process serialization on `file:` SQLite, orders 3–5 run after orders 1–2 commit and see `2 kg` remaining during `validateOrderQuantity()`. Both `400` and `409` satisfy `e2e:concurrency` and leave zero `500`s.

---

## 7. Remaining Unverified / Out-of-Scope Items

1. **PostgreSQL concurrency & schema switch:** `DATABASE_URL` with `postgresql://` keeps `createOrder` parallel (`withSqliteOrderQueue` is a no-op when URL does not start with `file:`). Real Postgres concurrency, `db push`, `mode: 'insensitive'`, and `scripts/verify-persistence.mjs` remain **unverified** pending a Postgres URL.
2. **Vercel build & preview deployment:** `vercel build`, `vercel.json` function bundling for `api/[...path].ts`, and live `/api/health` (`200`) / `/api/orders` (`401`) remain **unverified**.
3. **Real AGMARKNET sync (`DATA_GOV_API_KEY`):** Not yet run.
