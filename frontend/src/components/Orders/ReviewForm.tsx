import { useState } from 'react';
import { reviewsApi } from '../../api/reviews';
import { apiError } from '../../api/client';
import { StarInput } from '../UI/StarRating';

export default function ReviewForm({ orderId, counterparty, onDone }: { orderId: string; counterparty: string; onDone: () => void }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    if (rating < 1) { setErr('Pick 1 to 5 stars.'); return; }
    setBusy(true); setErr('');
    try {
      await reviewsApi.create({ orderId, rating, comment: comment.trim() || undefined });
      onDone();
    } catch (e) {
      setErr(apiError(e, 'Could not save review.').message);
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-2 rounded-lg bg-gray-50 border border-gray-200 p-3">
      <p className="text-xs text-gray-600 mb-1">Rate {counterparty}</p>
      <StarInput value={rating} onChange={setRating} />
      <textarea
        className="input mt-2 text-sm" rows={2} maxLength={500} placeholder="Optional comment"
        value={comment} onChange={(e) => setComment(e.target.value)}
      />
      {err && <p className="text-xs text-red-600 mt-1">{err}</p>}
      <button className="btn-primary text-xs mt-2" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Submit review'}</button>
    </div>
  );
}
