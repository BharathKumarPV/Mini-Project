import type { Prisma } from '@prisma/client';

/**
 * `Db` is "a Prisma client OR an interactive-transaction client" (what `prisma.$transaction(async (tx) => ...)` hands you).
 * Services take it as a parameter so the same code runs inside a transaction, against the shared client, and against the
 * in-memory fake used by the tests.
 */
export type Db = Prisma.TransactionClient;
