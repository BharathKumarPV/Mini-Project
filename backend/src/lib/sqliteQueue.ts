/**
 * Process-wide SQLite single-writer serialization queue + busy-error detection.
 * Prevents concurrent writes (orders, order status/cancellation, payments) from hitting SQLITE_BUSY / P1008
 * on file: URLs while allowing full concurrency when backed by PostgreSQL.
 */
import { HttpError } from './httpError';

const DEFAULT_QUEUE_TIMEOUT_MS = 30_000;
const DEFAULT_ORPHAN_CAP_MS = 26_000;

export function isSqliteUrl(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.DATABASE_URL ?? '').trim().startsWith('file:');
}

export function isTxBusyOrTimeoutError(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null;
  const code = err?.code;
  if (code === 'P1008' || code === 'P2028' || code === 'P2024' || code === 'P2034') return true;
  const msg = (err?.message ?? '').toLowerCase();
  return (
    msg.includes('operations timed out') ||
    msg.includes('transaction already closed') ||
    msg.includes('expired transaction') ||
    msg.includes('unable to start a transaction') ||
    msg.includes('sqlite_busy') ||
    msg.includes('database is locked')
  );
}

export function getSqliteQueueTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.SQLITE_QUEUE_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_QUEUE_TIMEOUT_MS;
}

export function getSqliteQueueOrphanCapMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.SQLITE_QUEUE_ORPHAN_CAP_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_ORPHAN_CAP_MS;
}

export function waitWithTimeout<T>(promise: Promise<T>, timeoutMs: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.();
      reject(new HttpError(503, 'BUSY_RETRY', 'Server is busy processing concurrent requests. Please retry.'));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function trackQueueRelease<T>(
  taskPromise: Promise<T>,
  waitPromise: Promise<T>,
  orphanCapMs: number
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    let orphanTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (orphanTimer) clearTimeout(orphanTimer);
      resolve();
    };
    taskPromise.then(finish, finish);
    waitPromise.catch(() => {
      if (settled) return;
      if (orphanCapMs <= 0) {
        finish();
        return;
      }
      orphanTimer = setTimeout(finish, orphanCapMs);
      orphanTimer.unref?.();
    });
  });
}

let sqliteWriteQueue: Promise<unknown> = Promise.resolve();

/**
 * Serializes SQLite write transactions through one process-wide FIFO queue.
 * On non-SQLite databases (e.g. Postgres), executes immediately in parallel.
 */
export function enqueueSqliteWrite<T>(
  fn: (signal: { aborted: boolean }) => Promise<T>,
  timeoutMs = getSqliteQueueTimeoutMs(),
  orphanCapMs = getSqliteQueueOrphanCapMs()
): { taskPromise: Promise<T>; waitPromise: Promise<T> } {
  if (!isSqliteUrl()) {
    const p = fn({ aborted: false });
    return { taskPromise: p, waitPromise: p };
  }
  const signal = { aborted: false };
  const taskPromise = sqliteWriteQueue.then(
    () => fn(signal),
    () => fn(signal)
  );
  const waitPromise = waitWithTimeout(taskPromise, timeoutMs, () => {
    signal.aborted = true;
  });
  sqliteWriteQueue = trackQueueRelease(taskPromise, waitPromise, orphanCapMs);
  return { taskPromise, waitPromise };
}
