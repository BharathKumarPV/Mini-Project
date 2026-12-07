/** Shown on every price table / product card that can contain demo (non-real) data. */
export default function DemoBadge({ label = 'Demo data', title }: { label?: string; title?: string }) {
  return (
    <span
      className="badge badge-demo"
      title={title ?? 'Seeded demonstration data - not a real market price or a real farmer listing.'}
    >
      {label}
    </span>
  );
}
