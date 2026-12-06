import { prisma } from '../lib/prisma';

export interface RatingSummary { avg: number | null; count: number }

/** Average rating received by each user id (reviews where they are the reviewee). */
export async function ratingsFor(userIds: string[]): Promise<Record<string, RatingSummary>> {
  const out: Record<string, RatingSummary> = {};
  for (const id of userIds) out[id] = { avg: null, count: 0 };
  if (userIds.length === 0) return out;
  const groups = await prisma.review.groupBy({
    by: ['revieweeId'],
    where: { revieweeId: { in: userIds } },
    _avg: { rating: true },
    _count: { rating: true },
  });
  for (const g of groups) {
    out[g.revieweeId] = { avg: g._avg.rating == null ? null : Math.round(g._avg.rating * 10) / 10, count: g._count.rating };
  }
  return out;
}
