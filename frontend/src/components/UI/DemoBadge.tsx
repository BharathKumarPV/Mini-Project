/** Quiet neutral badge for catalog sample rows. */
export default function DemoBadge({ label = 'Sample', title }: { label?: string; title?: string }) {
  return (
    <span
      className="badge badge-demo"
      title={title ?? 'Sample catalog entry'}
    >
      {label}
    </span>
  );
}
