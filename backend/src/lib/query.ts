/**
 * Shared HTTP query parsing and Prisma error-code helpers.
 */

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

/**
 * Parses positive `page` and clamped `limit` query values, falling back safely on NaN or non-positive inputs.
 */
export function parsePagination(
  pageRaw: unknown,
  limitRaw: unknown,
  defaultLimit = 20,
  maxLimit = 100
): PaginationParams {
  const parsedPage = parseInt(String(pageRaw ?? ''), 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const parsedLimit = parseInt(String(limitRaw ?? ''), 10);
  const rawLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, rawLimit));

  return { page, limit, skip: (page - 1) * limit };
}

/**
 * Parses an optional ISO date/datetime query parameter and rejects invalid dates cleanly.
 */
export function parseOptionalDate(
  raw: unknown
): { ok: true; date?: Date } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true };
  const text = String(raw).trim();
  if (!text) return { ok: true };
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return { ok: false, error: `Invalid date "${text}"` };
  }
  return { ok: true, date };
}

/**
 * Extracts a Prisma known-request error code (e.g. P2003, P2025) when present.
 */
export function prismaErrorCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}
