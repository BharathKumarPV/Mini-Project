/** All new money fields are integer paise. Convert only for display. */
export function rupeesFromPaise(paise: number | null | undefined, digits = 2): string {
  if (paise === null || paise === undefined || Number.isNaN(paise)) return '—';
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function pct(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

export function shortDate(d: string | Date): string {
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function stripDemoTag(value: string | null | undefined): string {
  return (value ?? '').replace(/\s*\[DEMO\]/gi, '').trim();
}

export function formatCategory(category: string | null | undefined): string {
  if (!category) return '';
  return category.charAt(0).toUpperCase() + category.slice(1).toLowerCase();
}
