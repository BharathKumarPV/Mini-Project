export interface User {
  id: string;
  name: string;
  email: string;
  mobile?: string;
  role: 'FARMER' | 'BUYER' | 'ADMIN';
  authProvider?: 'LOCAL' | 'GOOGLE' | 'BOTH';
  isActive: boolean;
  createdAt: string;
  farmerProfile?: FarmerProfile;
  buyerProfile?: BuyerProfile;
}

export interface FarmerProfile {
  id: string;
  userId: string;
  village?: string;
  district: string;
  state: string;
  pincode?: string;
  farmSize?: number;
  farmSizeUnit?: string;
  preferredMarkets?: string;
  bio?: string;
}

export interface BuyerProfile {
  id: string;
  userId: string;
  companyName?: string;
  district: string;
  state: string;
  buyerType: string;
  gstin?: string;
}

export interface Market {
  id: string;
  name: string;
  state: string;
  district: string;
  address?: string;
  apmc?: string;
  eNamStatus: boolean;
  latitude?: number;
  longitude?: number;
  isActive: boolean;
  _count?: { prices: number };
}

export interface Commodity {
  id: string;
  name: string;
  normalizedName: string;
  category: string;
  unit: string;
  imageUrl?: string;
  description?: string;
  varieties?: CommodityVariety[];
  _count?: { prices: number };
}

export interface CommodityVariety {
  id: string;
  commodityId: string;
  name: string;
  normalizedName: string;
}

export interface MarketPrice {
  id: string;
  marketId: string;
  commodityId: string;
  varietyId?: string;
  minPrice: number;
  maxPrice: number;
  modalPrice: number;
  arrivals?: number;
  unit: string;
  priceDate: string;
  source: string;
  sourceUrl?: string;
  retrievedAt: string;
  commodity?: Pick<Commodity, 'id' | 'name' | 'category' | 'unit'>;
  market?: Pick<Market, 'id' | 'name' | 'state' | 'district'>;
  variety?: Pick<CommodityVariety, 'id' | 'name'>;
}

export interface Product {
  id: string;
  farmerId: string;
  commodityId: string;
  title: string;
  description?: string;
  quantity: number;
  unit: string;
  price: number;
  images?: string;
  location: string;
  isDemo: boolean;
  isActive: boolean;
  createdAt: string;
  /** Authoritative stock in kg for weight units (KG/Quintal/Tonne); null for Box/Dozen/Piece. */
  quantityKg?: number | null;
  /** Server-derived price per kg (rupees) for weight units; null otherwise. */
  pricePerKg?: number | null;
  farmerRating?: Rating;
  commodity?: Pick<Commodity, 'id' | 'name' | 'category' | 'unit'>;
  farmer?: { id: string; name: string; farmerProfile?: Pick<FarmerProfile, 'village' | 'district' | 'state'> };
  _count?: { favorites: number };
}

export interface Rating { avg: number | null; count: number }

/** Server-computed unit-normalised comparison of a listing with a mandi (AGMARKNET / demo) price. */
export interface PriceComparison {
  available: boolean;
  comparable?: boolean;
  reason?: string;
  listingPricePerKg?: number | null;
  referencePricePerKg?: number | null;
  diffPct?: number | null;
  mandi?: {
    marketName: string | null; state: string | null; district: string | null;
    priceDate: string; modalPrice: number; unit: string; source: string; isDemo: boolean;
  };
  matchedBy?: 'district' | 'state' | 'any';
  isLocal?: boolean;
}

export type Decision = 'PROCEED' | 'OFFER_ALTERNATIVES' | 'DO_NOT_AUTO_CONFIRM' | 'NO_REFERENCE';
export type Fulfilment = 'SINGLE' | 'BATCH';
export type LastMileMode = 'DOORSTEP' | 'COMMUNITY_DROP';

/** All money fields are integer paise (1 rupee = 100 paise). */
export interface LandedBreakdown {
  farmPaise: number; transportPaise: number; packagingPaise: number; lastMilePaise: number;
  platformFeePaise: number; spoilagePaise: number; paymentPaise: number; totalPaise: number;
}

export interface PricingAssumptions {
  note: string;
  truckRatePerKmRupees: number; truckCapacityKg: number; haulKmMultiplier: number;
  packagingSingleRupees: number; packagingBulkRupees: number;
  lastMileDoorstepRupees: number; lastMileCommunityRupees: number;
  platformFeeRupees: number; paymentPct: number; spoilagePct: number; thresholdPct: number;
}

export interface LandedResult {
  mode: Fulfilment;
  orderKg: number;
  batchKg: number | null;
  distanceKm: number;
  breakdown: LandedBreakdown;
  perKgAllInPaise: number;
  referencePricePerKgPaise: number | null;
  referenceTotalPaise: number | null;
  pctVsReference: number | null;
  decision: Decision;
  packagingMode: string;
  lastMileMode: LastMileMode;
  assumptions: PricingAssumptions;
  final?: boolean;
}

export interface QuoteAlternative {
  type: 'COMMUNITY_DROP' | 'WAIT_FOR_BATCH' | 'NEARER_FARMER';
  label: string;
  savesPaise: number;
  productId?: string;
  farmerName?: string;
  distanceKm?: number;
  totalPaise?: number;
  perKgAllInPaise?: number;
  decision?: Decision;
  openBatch?: { totalKg: number; minKg: number; cutoffAt: string } | null;
}

export interface ReferenceInfo {
  pricePerKgPaise: number;
  source: string;
  label?: string;
  isDemo?: boolean;
  [k: string]: unknown;
}

export type QuoteResponse =
  | { applicable: false; reason: string; totalPaise: number }
  | {
      applicable: true;
      quantityKg: number;
      unit: string;
      distanceKm: number;
      distanceSource: string;
      landed: LandedResult;
      currentPool: LandedResult | null;
      reference: ReferenceInfo | null;
      openBatch: { id: string; totalKg: number; minKg: number; cutoffAt: string } | null;
      requiresAcknowledgement: boolean;
      alternatives: QuoteAlternative[];
    };

export interface BatchInfo {
  id: string;
  status: 'OPEN' | 'LOCKED' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
  cutoffAt: string;
  totalKg: number;
  minKg: number;
  clusterLabel?: string | null;
  dispatchWindowStart?: string | null;
  dispatchWindowEnd?: string | null;
  transportTotalPaise?: number | null;
  trucks?: number | null;
}

export interface Offer {
  rank: number;
  stickerRank: number;
  productId: string;
  title: string;
  isDemo: boolean;
  farmer: { id: string; name: string; district: string | null; state: string | null; rating: Rating };
  distanceKm: number;
  listingUnit: string;
  listingPricePerKgPaise: number;
  stockKg: number;
  canFulfilFully: boolean;
  offeredKg: number;
  openBatch: { id: string; totalKg: number; minKg: number; cutoffAt: string } | null;
  landed: LandedResult;
}

export interface OffersResponse {
  offers: Offer[];
  partialOffers?: Offer[];
  nearestCheapest?: Offer | null;
  split?: { feasible: boolean; note: string; parts: Array<{ productId: string; farmerName: string; kg: number; totalPaise: number }>; totalPaise: number; coveredKg: number } | null;
  excluded?: { outsideRadius?: number; noLocation?: number; notWeightUnit?: number };
  reference?: ReferenceInfo | null;
  assumptions?: PricingAssumptions;
}

export interface Review {
  id: string;
  rating: number;
  comment?: string | null;
  createdAt: string;
  reviewer: { name: string };
}

export type OrderStatus = 'PENDING' | 'ACCEPTED' | 'PROCESSING' | 'READY' | 'COMPLETED' | 'CANCELLED';
export type PaymentMethod = 'UPI' | 'CARD' | 'NETBANKING';
export type PaymentStatus = 'CREATED' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';
export type OrderPaymentStatus = 'UNPAID' | 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export interface PaymentSummary {
  id: string;
  orderId: string;
  provider: string;
  gatewayOrderId: string;
  gatewayPaymentId: string | null;
  amountPaise: number;
  currency: string;
  method: string | null;
  status: PaymentStatus;
  failureReason: string | null;
  refundId: string | null;
  refundedPaise: number | null;
  refundedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Order {
  id: string;
  buyerId: string;
  farmerId: string;
  status: OrderStatus;
  totalAmount: number;
  totalPaise?: number | null;
  farmTotalPaise?: number | null;
  quantityKg?: number | null;
  fulfilment?: Fulfilment;
  lastMile?: LastMileMode | null;
  decision?: Decision | null;
  acknowledgedAboveReference?: boolean;
  pctVsReference?: number | null;
  transportSharePaise?: number | null;
  isDemo?: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  paymentStatus?: OrderPaymentStatus;
  latestPayment?: PaymentSummary | null;
  /** Contact (mobile) is only present once the order is ACCEPTED or later. Emails are never returned. */
  buyer?: { id: string; name: string; mobile?: string };
  farmer?: { id: string; name: string; mobile?: string };
  contactVisible?: boolean;
  items?: OrderItem[];
  batch?: BatchInfo | null;
  landed?: LandedResult | null;
  reviews?: Array<{ id: string; reviewerId: string; rating: number }>;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  quantity: number;
  unit: string;
  price: number;
  quantityKg?: number | null;
  pricePaise?: number | null;
  product?: { id: string; title: string; isDemo?: boolean; location?: string; commodity?: { name: string } };
}

export interface PriceAlert {
  id: string;
  userId: string;
  commodityId: string;
  marketId?: string;
  targetPrice: number;
  condition: 'ABOVE' | 'BELOW';
  isActive: boolean;
  lastTriggered?: string;
  commodity?: Pick<Commodity, 'id' | 'name'>;
  market?: Pick<Market, 'id' | 'name'> | null;
}

export interface Notification {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  isDemo?: boolean;
  data?: string;
  createdAt: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export interface ApiResponse<T> {
  data: T;
  pagination?: PaginationMeta;
  meta?: {
    source?: string;
    sourceUrl?: string;
    lastSynchronized?: string;
    apiConfigured?: boolean;
    note?: string;
  };
}

export interface DataFreshnessMeta {
  source: string;
  sourceUrl?: string;
  lastSynchronized: string | null;
  apiConfigured: boolean;
  note?: string | null;
}
