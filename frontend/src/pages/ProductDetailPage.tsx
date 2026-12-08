import { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, ChevronRight, MapPin, User } from 'lucide-react';
import { marketplaceApi } from '../api/marketplace';
import { apiError } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import PriceTransparency from '../components/Marketplace/PriceTransparency';
import CheckoutPanel from '../components/Marketplace/CheckoutPanel';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';
import { RatingBadge } from '../components/UI/StarRating';
import { formatCategory, stripDemoTag } from '../lib/format';
import { getProduceImageUrl } from '../lib/produceImages';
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

  if (isLoading) return <div className="page-container"><LoadingSkeleton type="detail" /></div>;
  if (error) return (
    <div className="page-container max-w-5xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex">
        <ArrowLeft className="w-4 h-4" /> Back to Marketplace
      </Link>
      <ErrorState message={error} onRetry={loadProduct} />
    </div>
  );
  if (notFound || !product) return (
    <div className="page-container max-w-5xl">
      <Link to="/marketplace" className="btn-ghost text-sm mb-6 inline-flex">
        <ArrowLeft className="w-4 h-4" /> Back to Marketplace
      </Link>
      <div className="card p-8 text-center">
        <h1 className="text-lg font-medium text-[#171717] mb-1">Product not found</h1>
        <p className="text-sm text-[#525252]">Product not found. This listing may have been removed or deactivated.</p>
      </div>
    </div>
  );

  const isOwnProduct = user?.id === product.farmerId;
  const canOrder = isAuthenticated && user?.role === 'BUYER' && !isOwnProduct;
  const perKg = product.pricePerKg;
  const cleanTitle = stripDemoTag(product.title);
  const cleanFarmerName = stripDemoTag(product.farmer?.name) || 'Direct farmer';
  const categoryLabel = formatCategory(product.commodity?.category);
  const stockLabel = product.quantityKg != null
    ? `${product.quantityKg.toLocaleString('en-IN')} kg`
    : `${product.quantity.toLocaleString('en-IN')} ${product.unit}`;

  return (
    <div className="page-container max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-[#525252]">
          <Link to="/marketplace" className="hover:text-[#171717] transition-colors">Marketplace</Link>
          {categoryLabel && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-[#737373]" strokeWidth={1.5} />
              <span>{categoryLabel}</span>
            </>
          )}
          <ChevronRight className="w-3.5 h-3.5 text-[#737373]" strokeWidth={1.5} />
          <span className="text-[#171717] font-medium truncate max-w-[240px]">{cleanTitle}</span>
        </nav>

        <Link to="/marketplace" className="btn-ghost text-xs px-3 py-1.5 inline-flex">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Marketplace
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Product Showcase & Farmer Seller Card */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-[#171717]/[0.08] rounded-2xl p-4">
            <div className="relative rounded-xl overflow-hidden bg-[#F8F9F7] border border-[#171717]/[0.06] aspect-[4/3]">
              <img
                src={getProduceImageUrl(product)}
                alt={cleanTitle}
                className="w-full h-full object-cover"
              />
              <div className="inline-flex items-center gap-1.5 bg-white/95 backdrop-blur-sm border border-[#171717]/[0.08] rounded-lg px-2.5 py-1 text-xs font-medium text-[#171717] absolute top-3 left-3">
                <MapPin className="w-3.5 h-3.5 text-[#15803D]" strokeWidth={1.5} />
                <span>{product.location}</span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="bg-[#F8F9F7] border border-[#171717]/[0.06] rounded-lg p-2.5">
                <p className="text-[11px] text-[#737373]">Category</p>
                <p className="text-xs font-medium text-[#171717] mt-0.5 truncate">{categoryLabel || 'Produce'}</p>
              </div>
              <div className="bg-[#F8F9F7] border border-[#171717]/[0.06] rounded-lg p-2.5">
                <p className="text-[11px] text-[#737373]">Pricing unit</p>
                <p className="text-xs font-medium text-[#171717] mt-0.5">{product.unit}</p>
              </div>
              <div className="bg-[#F8F9F7] border border-[#171717]/[0.06] rounded-lg p-2.5">
                <p className="text-[11px] text-[#737373]">In stock</p>
                <p className="text-xs font-medium text-[#171717] tabular-nums mt-0.5">{stockLabel}</p>
              </div>
            </div>
          </div>

          <div className="bg-white border border-[#171717]/[0.08] rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#F8F9F7] border border-[#171717]/[0.08] flex items-center justify-center shrink-0">
                <User className="w-4 h-4 text-[#525252]" strokeWidth={1.5} />
              </div>
              <div className="min-w-0">
                <Link to={`/farmers/${product.farmerId}`} className="text-sm font-medium text-[#171717] hover:text-[#15803D] hover:underline block truncate">
                  {cleanFarmerName}
                </Link>
                {product.farmer?.farmerProfile && (
                  <p className="text-xs text-[#525252] truncate">
                    {product.farmer.farmerProfile.district}, {product.farmer.farmerProfile.state}
                  </p>
                )}
              </div>
            </div>
            <div className="pt-2 border-t border-[#171717]/[0.06] flex flex-wrap items-center justify-between gap-2">
              <RatingBadge rating={rating} />
              <span className="inline-flex items-center gap-1 text-xs text-[#525252]">
                <MapPin className="w-3.5 h-3.5 text-[#737373]" strokeWidth={1.5} />
                {product.location}
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Title, Price, Mandi Benchmark, Checkout */}
        <div className="lg:col-span-7 space-y-4">
          <div>
            <div className="flex flex-wrap gap-2 mb-2.5">
              {categoryLabel && (
                <span className="bg-white border border-[#171717]/[0.08] rounded-lg px-2.5 py-0.5 text-xs font-medium text-[#525252]">
                  {categoryLabel}
                </span>
              )}
              {product.commodity?.name && (
                <span className="bg-green-50 border border-[#15803D]/20 rounded-lg px-2.5 py-0.5 text-xs font-medium text-[#15803D]">
                  {product.commodity.name}
                </span>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-medium text-[#171717] tracking-[-0.01em] mb-1.5">
              {cleanTitle}
            </h1>
            {product.description && <p className="text-sm text-[#525252]">{product.description}</p>}
          </div>

          <div className="bg-white border border-[#171717]/[0.08] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-3xl font-medium text-[#15803D] tabular-nums">
                  ₹{product.price.toLocaleString('en-IN')}
                </span>
                <span className="text-sm text-[#525252]">/ {product.unit}</span>
              </div>
              {perKg != null && product.unit.toUpperCase() !== 'KG' && (
                <p className="text-xs text-[#525252] tabular-nums mt-1">
                  ₹{perKg.toLocaleString('en-IN', { maximumFractionDigits: 2 })} per kg · Farm-gate rate
                </p>
              )}
            </div>

            <div className="inline-flex items-center gap-2 text-sm text-[#171717]">
              <span className="w-2 h-2 rounded-full bg-[#15803D]" />
              <span className="font-medium tabular-nums">{stockLabel}</span>
              <span className="text-[#525252]">available</span>
            </div>
          </div>

          <PriceTransparency comparison={comparison} />

          {canOrder && <CheckoutPanel product={product} />}

          {isAuthenticated && !canOrder && !isOwnProduct && user?.role !== 'BUYER' && (
            <p className="text-xs text-[#525252]">Only buyer accounts can place orders.</p>
          )}
          {!isAuthenticated && (
            <Link to="/login" className="btn-primary w-full justify-center py-3">
              Sign in to see the delivered price
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
