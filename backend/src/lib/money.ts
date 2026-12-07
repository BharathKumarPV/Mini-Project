/**
 * Money helpers. New money fields are stored as integer PAISE (Int) to avoid float drift.
 * Legacy Float rupee columns are kept in sync for backward compatibility.
 */
export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}
export function toRupees(paise: number): number {
  return paise / 100;
}
export function pctOf(paise: number, pct: number): number {
  return Math.round((paise * pct) / 100);
}
