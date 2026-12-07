/**
 * Split an integer amount (paise) across weights using the largest-remainder method.
 * Guarantees: sum(result) === total exactly; each share is within 1 paise of the exact proportional share.
 * Ties are broken by lowest index, so the result is deterministic.
 */
export function allocateByWeight(totalPaise: number, weights: number[]): number[] {
  if (!Number.isInteger(totalPaise) || totalPaise < 0) throw new Error('totalPaise must be a non-negative integer');
  if (weights.length === 0) return [];
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (!(sumW > 0)) throw new Error('weights must sum to > 0');

  const exact = weights.map((w) => (totalPaise * w) / sumW);
  const floors = exact.map((x) => Math.floor(x + 1e-9));
  let remainder = totalPaise - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - floors[i] }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  const result = [...floors];
  for (let k = 0; remainder > 0 && k < order.length; k++, remainder--) result[order[k].i] += 1;
  // remainder can be < 0 only through the 1e-9 tolerance; correct defensively
  for (let k = order.length - 1; remainder < 0 && k >= 0; k--, remainder++) result[order[k].i] -= 1;
  return result;
}

export function assertSharesSum(shares: number[], totalPaise: number): void {
  const s = shares.reduce((a, b) => a + b, 0);
  if (s !== totalPaise) throw new Error(`Allocated shares (${s}) do not sum to total (${totalPaise})`);
}
