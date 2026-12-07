import { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, MapPin, Package, User } from 'lucide-react';
import { marketplaceApi } from '../api/marketplace';
import { apiError } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import PriceTransparency from '../components/Marketplace/PriceTransparency';
import CheckoutPanel from '../components/Marketplace/CheckoutPanel';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';
import DemoBadge from '../components/UI/DemoBadge';
import NotBuiltNotice from '../components/UI/NotBuiltNotice';
import { RatingBadge } from '../components/UI/StarRating';
import type { Product, PriceComparison, Rating } from '../types';

export default function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, isAuthenticated } = useAuth();
  const [product, setProduct] = useState<Product | null>(null);
  const [comparison, setComparison] = useState<PriceComparison | null>(null);
  const [rating, setRating] = useState<Rating | undefined>();
  const [isLoading, setIsLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProduct = useCallback(() => {
    if (!id) return;
    setIsLoading(true);
    setNotFound(false);
    setError(null);
    setProduct(null);
    setComparison(null);
    setRating(undefined);
    marketplaceApi.getProduct(id)
      .then(({ data }) => {
        setProduct(data.product);
        setComparison(data.priceComparison);
        setRating(data.farmerRating ?? data.product.farmerRating);
      })
      .catch((err) => {
        const parsed = apiError(err, 'Failed to load product.');
        if (parsed.status === 404) setNotFound(true);
        else setError(parsed.message);
      })
      .finally(() => setIsLoading(false));
  }, [id]);

  useEffect(() => {
    loadProduct();
  }, [loadProduct]);

  if (isLoading) return <div className="page-container"><LoadingSkeleton type="text" rows={8} /></div>;
  if (error) return (
    <div className="page-container max-w-4xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex">
        <ArrowLeft className="w-4 h-4" /> Back to Marketplace
      </Link>
      <ErrorState message={error} onRetry={loadProduct} />
    </div>
  );
  if (notFound || !product) return (
    <div className="page-container max-w-4xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex">
        <ArrowLeft className="w-4 h-4" /> Back to Marketplace
      </Link>
      <div className="card p-8 text-center">
        <h1 className="text-lg font-semibold text-gray-900 mb-1">Product not found</h1>
        <p className="text-sm text-gray-500">Product not found. This listing may have been removed or deactivated.</p>
      </div>
    </div>
  );

  const isOwnProduct = user?.id === product.farmerId;
  const canOrder = isAuthenticated && user?.role === 'BUYER' && !isOwnProduct;
  const perKg = product.pricePerKg;

  return (
    <div className="page-container max-w-4xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex">
        <ArrowLeft className="w-4 h-4" /> Back to Marketplace
      </Link>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <div className="w-full h-56 bg-gradient-to-br from-green-100 to-green-200 rounded-xl flex items-center justify-center mb-4">
            <Package className="w-16 h-16 text-green-400" />
          </div>

          <div className="card p-4 space-y-2">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-gray-400" />
              <span className="text-sm text-gray-600">
                <Link to={`/farmers/${product.farmerId}`} className="font-medium text-green-700 hover:underline">
                  {product.farmer?.name?.replace(' [DEMO]', '')}
                </Link>
                {product.farmer?.farmerProfile && (
                  <span className="text-gray-400"> · {product.farmer.farmerProfile.district}, {product.farmer.farmerProfile.state}</span>
                )}
              </span>
            </div>
            <RatingBadge rating={rating} />
            <div className="flex items-center gap-1 text-sm text-gray-600">
              <MapPin className="w-4 h-4 text-gray-400" />
              {product.location}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {product.isDemo && <DemoBadge label="DEMO listing" title="Seeded demonstration listing - not a real farmer's produce." />}
              <span className="badge badge-gray">{product.commodity?.category}</span>
              <span className="badge badge-green">{product.commodity?.name}</span>
            </div>
            <h1 className="text-xl font-bold text-gray-900 mb-1">{product.title}</h1>
            {product.description && <p className="text-sm text-gray-600">{product.description}</p>}
          </div>

          <div className="card p-4">
            <div className="flex items-baseline gap-1 mb-1">
              <span className="text-3xl font-bold text-green-700">₹{product.price.toLocaleString('en-IN')}</span>
              <span className="text-gray-500">/ {product.unit}</span>
            </div>
            {perKg != null && product.unit.toUpperCase() !== 'KG' && (
              <p className="text-xs text-gray-500 mb-2">≈ ₹{perKg.toLocaleString('en-IN', { maximumFractionDigits: 2 })} per kg (farm price, before transport and fees)</p>
            )}
            <p className="text-sm text-gray-600">
              <span className="font-medium">
                {product.quantityKg != null ? `${product.quantityKg.toLocaleString('en-IN')} kg` : `${product.quantity.toLocaleString('en-IN')} ${product.unit}`}
              </span>{' '}available
            </p>
          </div>

          <PriceTransparency comparison={comparison} />

          {canOrder && <CheckoutPanel product={product} />}

          {isAuthenticated && !canOrder && !isOwnProduct && user?.role !== 'BUYER' && (
            <p className="text-xs text-gray-500">Only buyer accounts can place orders.</p>
          )}
          {!isAuthenticated && (
            <Link to="/login" className="btn-primary w-full justify-center">Sign in to see the delivered price</Link>
          )}
          <NotBuiltNotice compact />
        </div>
      </div>
    </div>
  );
}
