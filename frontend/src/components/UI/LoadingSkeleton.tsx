interface LoadingSkeletonProps {
  rows?: number;
  cols?: number;
  type?: 'table' | 'card' | 'text' | 'chart' | 'map' | 'detail' | 'list' | 'dashboard';
}

const LINE_WIDTHS = ['w-11/12', 'w-4/5', 'w-3/4', 'w-5/6', 'w-2/3', 'w-9/12'];
const CELL_WIDTHS = ['w-28', 'w-24', 'w-20', 'w-16', 'w-32', 'w-24'];

function ShimmerBar({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded skeleton-shimmer ${className}`} />;
}

export default function LoadingSkeleton({ rows = 5, cols = 5, type = 'table' }: LoadingSkeletonProps) {
  if (type === 'chart') {
    return (
      <div className="space-y-6" role="status" aria-label="Loading chart data">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="bg-white rounded-xl border border-[#171717]/[0.08] p-4 space-y-3">
              <ShimmerBar className="h-3.5 w-28" />
              <ShimmerBar className="h-7 w-36" />
              <ShimmerBar className="h-3 w-20" />
            </div>
          ))}
        </div>

        <div className="bg-white rounded-xl border border-[#171717]/[0.08] p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-2">
              <ShimmerBar className="h-4 w-44" />
              <ShimmerBar className="h-3 w-56" />
            </div>
            <div className="flex gap-2">
              <ShimmerBar className="h-8 w-16 rounded-lg" />
              <ShimmerBar className="h-8 w-16 rounded-lg" />
              <ShimmerBar className="h-8 w-16 rounded-lg" />
            </div>
          </div>

          <div className="relative h-72 w-full flex flex-col justify-between py-2">
            {[0, 1, 2, 3, 4].map((line) => (
              <div key={line} className="w-full border-b border-[#171717]/[0.06] flex items-center pb-2">
                <ShimmerBar className="h-2.5 w-10" />
              </div>
            ))}
            <div
              aria-hidden="true"
              className="absolute inset-x-12 bottom-4 top-2 rounded-lg skeleton-shimmer opacity-60"
            />
          </div>
        </div>
      </div>
    );
  }

  if (type === 'map') {
    return (
      <div className="space-y-4" role="status" aria-label="Loading market map">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ShimmerBar className="h-4 w-32" />
          <ShimmerBar className="h-4 w-36" />
        </div>
        <div
          aria-hidden="true"
          className="w-full h-[320px] sm:h-[420px] md:h-[560px] rounded-xl border border-[#171717]/[0.08] skeleton-shimmer"
        />
        <div className="bg-white rounded-xl border border-[#171717]/[0.08] overflow-hidden">
          <div className="divide-y divide-[#171717]/[0.06] p-4 space-y-3">
            {Array.from({ length: Math.min(rows, 5) }).map((_, i) => (
              <div key={i} className="grid grid-cols-4 gap-4 pt-3 first:pt-0">
                <ShimmerBar className="h-4 w-32" />
                <ShimmerBar className="h-4 w-24" />
                <ShimmerBar className="h-4 w-20" />
                <ShimmerBar className="h-4 w-12 justify-self-end" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (type === 'detail') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6" role="status" aria-label="Loading details">
        <div className="lg:col-span-7 bg-white rounded-xl border border-[#171717]/[0.08] p-6 space-y-5">
          <div className="h-52 w-full rounded-lg skeleton-shimmer" aria-hidden="true" />
          <div className="space-y-2.5">
            <ShimmerBar className="h-5 w-24 rounded-lg" />
            <ShimmerBar className="h-7 w-2/3" />
            <ShimmerBar className="h-4 w-1/2" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-4 border-t border-[#171717]/[0.06]">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2">
                <ShimmerBar className="h-3 w-20" />
                <ShimmerBar className="h-5 w-24" />
              </div>
            ))}
          </div>
        </div>
        <div className="lg:col-span-5 bg-white rounded-xl border border-[#171717]/[0.08] p-6 space-y-4">
          <ShimmerBar className="h-5 w-36" />
          <ShimmerBar className="h-10 w-full rounded-lg" />
          <ShimmerBar className="h-10 w-full rounded-lg" />
          <ShimmerBar className="h-16 w-full rounded-lg" />
          <ShimmerBar className="h-11 w-full rounded-lg" />
        </div>
      </div>
    );
  }

  if (type === 'list') {
    return (
      <div
        className="bg-white rounded-xl border border-[#171717]/[0.08] divide-y divide-[#171717]/[0.06]"
        role="status"
        aria-label="Loading list"
      >
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <ShimmerBar className="h-4 w-32" />
              <ShimmerBar className="h-5 w-20 rounded-lg" />
            </div>
            <ShimmerBar className="h-4 w-48" />
            <ShimmerBar className="h-3 w-28" />
          </div>
        ))}
      </div>
    );
  }

  if (type === 'dashboard') {
    return (
      <div className="space-y-6" role="status" aria-label="Loading dashboard">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-white rounded-xl border border-[#171717]/[0.08] p-4 space-y-2.5">
              <ShimmerBar className="h-3.5 w-24" />
              <ShimmerBar className="h-7 w-20" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-[#171717]/[0.08] p-5 space-y-3">
            <ShimmerBar className="h-5 w-32" />
            <ShimmerBar className="h-16 w-full rounded-lg" />
            <ShimmerBar className="h-16 w-full rounded-lg" />
          </div>
          <div className="bg-white rounded-xl border border-[#171717]/[0.08] p-5 space-y-3">
            <ShimmerBar className="h-5 w-36" />
            <ShimmerBar className="h-16 w-full rounded-lg" />
            <ShimmerBar className="h-16 w-full rounded-lg" />
          </div>
        </div>
      </div>
    );
  }

  if (type === 'card') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" role="status" aria-label="Loading cards">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="bg-white rounded-xl border border-[#171717]/[0.08] p-4 space-y-4">
            <ShimmerBar className="h-5 w-20 rounded-lg" />
            <div className="space-y-2">
              <ShimmerBar className="h-5 w-3/4" />
              <ShimmerBar className="h-7 w-1/2" />
            </div>
            <div className="pt-3 border-t border-[#171717]/[0.06] flex items-center justify-between gap-2">
              <ShimmerBar className="h-3.5 w-32" />
              <ShimmerBar className="h-3.5 w-16" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (type === 'text') {
    return (
      <div
        className="bg-white rounded-xl border border-[#171717]/[0.08] p-6 space-y-3"
        role="status"
        aria-label="Loading text"
      >
        {Array.from({ length: rows }).map((_, i) => (
          <ShimmerBar key={i} className={`h-4 ${LINE_WIDTHS[i % LINE_WIDTHS.length]}`} />
        ))}
      </div>
    );
  }

  return (
    <div className="table-container bg-white" role="status" aria-label="Loading table">
      <table className="table-base">
        <thead className="table-head">
          <tr>
            {Array.from({ length: cols }).map((_, i) => (
              <th key={i} className="table-th">
                <ShimmerBar className="h-3 w-16" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="bg-white divide-y divide-[#171717]/[0.06]">
          {Array.from({ length: rows }).map((_, i) => (
            <tr key={i}>
              {Array.from({ length: cols }).map((_, j) => (
                <td key={j} className="table-td">
                  <ShimmerBar className={`h-4 ${CELL_WIDTHS[(i + j) % CELL_WIDTHS.length]}`} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
