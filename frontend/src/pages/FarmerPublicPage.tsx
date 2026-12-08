import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, MapPin } from 'lucide-react';
import { marketplaceApi } from '../api/marketplace';
import { apiError } from '../api/client';
import ProductCard from '../components/Marketplace/ProductCard';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';
import { RatingBadge } from '../components/UI/StarRating';
import { shortDate, stripDemoTag } from '../lib/format';
import type { Product, Rating, Review } from '../types';

type FarmerData = { id: string; name: string; farmerProfile?: { village?: string; district: string; state: string; bio?: string } | null };

/** Public farmer page: name, area, rating, reviews and listings. No phone, email or coordinates. */
export default function FarmerPublicPage() {
  const { id } = useParams<{ id: string }>();
  const [farmer, setFarmer] = useState<FarmerData | null>(null);
  const [rating, setRating] = useState<Rating | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadFarmer = useCallback(() => {
    if (!id) return;
    setLoading(true);
    setMissing(false);
    setError(null);
    setFarmer(null);
    setRating(null);
    setReviews([]);
    setProducts([]);
    marketplaceApi.getFarmer(id)
      .then(({ data }) => { setFarmer(data.farmer); setRating(data.rating); setReviews(data.reviews); setProducts(data.products); })
      .catch((err) => {
        const parsed = apiError(err, 'Failed to load farmer profile.');
        if (parsed.status === 404) setMissing(true);
        else setError(parsed.message);
      })
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    loadFarmer();
  }, [loadFarmer]);

  if (loading) return <div className="page-container"><LoadingSkeleton type="detail" /></div>;
  if (error) return (
    <div className="page-container max-w-4xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex"><ArrowLeft className="w-4 h-4" /> Back to Marketplace</Link>
      <ErrorState message={error} onRetry={loadFarmer} />
    </div>
  );
  if (missing || !farmer) return (
    <div className="page-container max-w-4xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex"><ArrowLeft className="w-4 h-4" /> Back to Marketplace</Link>
      <div className="card p-8 text-center">
        <h1 className="text-lg font-semibold text-gray-900 mb-1">Farmer not found</h1>
        <p className="text-sm text-gray-500">Farmer not found. This farmer profile does not exist or is inactive.</p>
      </div>
    </div>
  );

  return (
    <div className="page-container max-w-4xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex"><ArrowLeft className="w-4 h-4" /> Back to Marketplace</Link>
      <div className="card p-5 mb-6">
        <h1 className="section-heading mb-1">{stripDemoTag(farmer.name)}</h1>
        {farmer.farmerProfile && (
          <p className="text-sm text-gray-500 flex items-center gap-1"><MapPin className="w-4 h-4" />
            {[farmer.farmerProfile.village, farmer.farmerProfile.district, farmer.farmerProfile.state].filter(Boolean).join(', ')}
          </p>
        )}
        {farmer.farmerProfile?.bio && <p className="text-sm text-gray-600 mt-2">{farmer.farmerProfile.bio}</p>}
        <div className="mt-2"><RatingBadge rating={rating} /></div>
        <p className="text-[11px] text-gray-400 mt-2">Contact details are shared only after this farmer accepts one of your orders.</p>
      </div>

      <h2 className="text-lg font-semibold mb-3">Listings</h2>
      {products.length === 0 ? <p className="text-sm text-gray-500 mb-6">No active listings.</p> : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8">{products.map((p) => <ProductCard key={p.id} product={p} />)}</div>
      )}

      <h2 className="text-lg font-semibold mb-3">Reviews</h2>
      {reviews.length === 0 ? <p className="text-sm text-gray-500">No reviews yet. Buyers can review after an order is completed.</p> : (
        <div className="space-y-3">
          {reviews.map((r) => (
            <div key={r.id} className="card p-4">
              <RatingBadge rating={{ avg: r.rating, count: 1 }} />
              {r.comment && <p className="text-sm text-gray-700 mt-1">{r.comment}</p>}
              <p className="text-xs text-gray-400 mt-1">{stripDemoTag(r.reviewer.name)} · {shortDate(r.createdAt)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
