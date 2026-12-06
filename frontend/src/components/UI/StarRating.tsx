import { Star } from 'lucide-react';
import type { Rating } from '../../types';

export function RatingBadge({ rating }: { rating?: Rating | null }) {
  if (!rating || !rating.count || rating.avg === null) {
    return <span className="text-xs text-gray-400">No ratings yet</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-gray-600">
      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
      <span className="font-medium">{rating.avg.toFixed(1)}</span>
      <span className="text-gray-400">({rating.count})</span>
    </span>
  );
}

export function StarInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="inline-flex gap-0.5" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          onClick={() => onChange(n)}
          className="p-0.5"
        >
          <Star className={`w-5 h-5 ${n <= value ? 'fill-amber-400 text-amber-400' : 'text-gray-300'}`} />
        </button>
      ))}
    </div>
  );
}
