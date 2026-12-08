import { Link } from 'react-router-dom';
import { MapPin, Package, Heart } from 'lucide-react';
import type { Product } from '../../types';
import { RatingBadge } from '../UI/StarRating';
import { formatCategory, stripDemoTag } from '../../lib/format';
import { getProduceImageUrl } from '../../lib/produceImages';

interface ProductCardProps {
  product: Product;
  onFavorite?: (id: string) => void;
}

export default function ProductCard({ product, onFavorite }: ProductCardProps) {
  const cleanTitle = stripDemoTag(product.title);
  const cleanFarmer = stripDemoTag(product.farmer?.name);
  const categoryLabel = formatCategory(product.commodity?.category);
  const imageUrl = getProduceImageUrl(product);

  return (
    <div className="bg-white rounded-2xl border border-[#171717]/[0.08] p-3.5 flex flex-col hover:border-[#171717]/[0.18] transition-colors">
      {/* Product Photo */}
      <Link
        to={`/marketplace/${product.id}`}
        className="relative block aspect-[4/3] rounded-xl overflow-hidden bg-[#F8F9F7] border border-[#171717]/[0.06] mb-3 group"
      >
        <img
          src={imageUrl}
          alt={cleanTitle}
          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200 ease-out"
        />
        {categoryLabel && (
          <span className="absolute top-2.5 left-2.5 inline-flex items-center px-2 py-0.5 rounded-md bg-white/95 backdrop-blur-sm border border-[#171717]/[0.08] text-[11px] font-medium text-[#171717]">
            {categoryLabel}
          </span>
        )}
      </Link>

      {/* Header */}
      <div className="flex items-start justify-between mb-1.5">
        <div className="flex-1 min-w-0">
          <h3 className="font-medium text-[#171717] text-sm leading-tight truncate">
            <Link to={`/marketplace/${product.id}`} className="hover:text-[#15803D] transition-colors">
              {cleanTitle}
            </Link>
          </h3>
        </div>
        {onFavorite && (
          <button
            onClick={() => onFavorite(product.id)}
            className="p-1 ml-2 text-[#737373] hover:text-red-500 transition-colors flex-shrink-0"
            title="Save to favorites"
          >
            <Heart className="w-4 h-4" strokeWidth={1.5} />
          </button>
        )}
      </div>

      {/* Commodity */}
      <p className="text-xs text-[#525252] mb-2">{product.commodity?.name}</p>

      {/* Price */}
      <div className="flex items-baseline gap-1 mb-3">
        <span className="text-xl font-medium text-[#15803D] tabular-nums">
          ₹{product.price.toLocaleString('en-IN')}
        </span>
        <span className="text-xs text-[#525252]">/{product.unit}</span>
        {product.pricePerKg != null && product.unit.toUpperCase() !== 'KG' && (
          <span className="text-[11px] text-[#737373] ml-1 tabular-nums">
            ≈ ₹{product.pricePerKg.toLocaleString('en-IN', { maximumFractionDigits: 2 })}/kg
          </span>
        )}
      </div>

      {/* Details */}
      <div className="flex items-center justify-between text-xs text-[#525252] mb-2.5 tabular-nums">
        <div className="flex items-center gap-1">
          <Package className="w-3.5 h-3.5 text-[#737373]" strokeWidth={1.5} />
          {product.quantityKg != null
            ? `${product.quantityKg.toLocaleString('en-IN')} kg available`
            : `${product.quantity.toLocaleString('en-IN')} ${product.unit} available`}
        </div>
      </div>

      {/* Location */}
      <div className="flex items-center gap-1 text-xs text-[#525252] mb-3">
        <MapPin className="w-3.5 h-3.5 flex-shrink-0 text-[#737373]" strokeWidth={1.5} />
        <span className="truncate">{product.location}</span>
      </div>

      <div className="mb-2"><RatingBadge rating={product.farmerRating} /></div>

      {/* Farmer */}
      <div className="flex items-center justify-between mt-auto pt-3 border-t border-[#171717]/[0.06]">
        {cleanFarmer ? (
          <span className="text-xs text-[#525252]">
            by <span className="font-medium text-[#171717]">{cleanFarmer}</span>
          </span>
        ) : (
          <span className="text-xs text-[#737373]">Direct farm listing</span>
        )}
        <Link
          to={`/marketplace/${product.id}`}
          className="text-xs font-medium text-[#15803D] hover:text-[#166534]"
        >
          View details →
        </Link>
      </div>
    </div>
  );
}
