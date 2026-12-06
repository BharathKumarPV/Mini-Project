import type {
  Commodity,
  LandedResult,
  Market,
  MarketPrice,
  Notification,
  Order,
  PriceAlert,
  PriceComparison,
  Product,
  QuoteResponse,
  User,
} from '../types';

export function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    name: 'Asha Devi',
    email: 'asha@example.com',
    role: 'BUYER',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    farmerId: 'farmer-1',
    commodityId: 'comm-1',
    title: 'Fresh Nashik Onions',
    description: 'Grade-A red onions',
    quantity: 500,
    unit: 'KG',
    price: 28,
    location: 'Nashik, Maharashtra',
    isDemo: false,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    quantityKg: 500,
    pricePerKg: 28,
    commodity: { id: 'comm-1', name: 'Onion', category: 'VEGETABLE', unit: 'Quintal' },
    farmer: {
      id: 'farmer-1',
      name: 'Ramesh Patil',
      farmerProfile: { village: 'Niphad', district: 'Nashik', state: 'Maharashtra' },
    },
    farmerRating: { avg: 4.5, count: 8 },
    ...overrides,
  };
}

export function makeLandedResult(overrides: Partial<LandedResult> = {}): LandedResult {
  return {
    mode: 'BATCH',
    orderKg: 20,
    batchKg: 200,
    distanceKm: 45,
    breakdown: {
      farmPaise: 56000,
      transportPaise: 4500,
      packagingPaise: 2000,
      lastMilePaise: 3000,
      platformFeePaise: 1000,
      spoilagePaise: 1120,
      paymentPaise: 1352,
      totalPaise: 68972,
    },
    perKgAllInPaise: 3449,
    referencePricePerKgPaise: 3800,
    referenceTotalPaise: 76000,
    pctVsReference: -9.2,
    decision: 'PROCEED',
    packagingMode: 'BULK',
    lastMileMode: 'DOORSTEP',
    assumptions: {
      note: 'Estimated transport and handling assumptions.',
      truckRatePerKmRupees: 25,
      truckCapacityKg: 1000,
      haulKmMultiplier: 2,
      packagingSingleRupees: 40,
      packagingBulkRupees: 20,
      lastMileDoorstepRupees: 30,
      lastMileCommunityRupees: 10,
      platformFeeRupees: 10,
      paymentPct: 2,
      spoilagePct: 2,
      thresholdPct: 15,
    },
    ...overrides,
  };
}

export function makeQuoteResponse(
  overrides: Partial<Extract<QuoteResponse, { applicable: true }>> = {}
): Extract<QuoteResponse, { applicable: true }> {
  return {
    applicable: true,
    quantityKg: 20,
    unit: 'KG',
    distanceKm: 45,
    distanceSource: 'district_centroid',
    landed: makeLandedResult(),
    currentPool: null,
    reference: {
      pricePerKgPaise: 3800,
      source: 'AGMARKNET',
      label: 'Pune APMC modal price',
      isDemo: false,
    },
    openBatch: {
      id: 'batch-1',
      totalKg: 120,
      minKg: 200,
      cutoffAt: '2026-12-10T12:00:00.000Z',
    },
    requiresAcknowledgement: false,
    alternatives: [],
    ...overrides,
  };
}

export function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-12345678',
    buyerId: 'buyer-1',
    farmerId: 'farmer-1',
    status: 'PENDING',
    totalAmount: 689.72,
    totalPaise: 68972,
    quantityKg: 20,
    fulfilment: 'BATCH',
    lastMile: 'DOORSTEP',
    decision: 'PROCEED',
    isDemo: false,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    buyer: { id: 'buyer-1', name: 'Asha Devi' },
    farmer: { id: 'farmer-1', name: 'Ramesh Patil' },
    items: [
      {
        id: 'item-1',
        orderId: 'order-12345678',
        productId: 'prod-1',
        quantity: 20,
        unit: 'KG',
        price: 28,
        quantityKg: 20,
        pricePaise: 2800,
        product: { id: 'prod-1', title: 'Fresh Nashik Onions' },
      },
    ],
    batch: {
      id: 'batch-1',
      status: 'OPEN',
      cutoffAt: '2026-12-10T12:00:00.000Z',
      totalKg: 120,
      minKg: 200,
    },
    ...overrides,
  };
}

export function makeMarket(overrides: Partial<Market> = {}): Market {
  return {
    id: 'mkt-1',
    name: 'Lasalgaon APMC',
    state: 'Maharashtra',
    district: 'Nashik',
    apmc: 'Lasalgaon APMC Committee',
    eNamStatus: true,
    isActive: true,
    ...overrides,
  };
}

export function makeCommodity(overrides: Partial<Commodity> = {}): Commodity {
  return {
    id: 'comm-1',
    name: 'Onion',
    normalizedName: 'onion',
    category: 'VEGETABLE',
    unit: 'Quintal',
    _count: { prices: 12 },
    ...overrides,
  };
}

export function makeMarketPrice(overrides: Partial<MarketPrice> = {}): MarketPrice {
  return {
    id: 'price-1',
    marketId: 'mkt-1',
    commodityId: 'comm-1',
    minPrice: 1800,
    maxPrice: 2600,
    modalPrice: 2200,
    unit: 'Quintal',
    priceDate: '2026-12-01T00:00:00.000Z',
    source: 'agmarknet',
    retrievedAt: '2026-12-01T06:00:00.000Z',
    commodity: { id: 'comm-1', name: 'Onion', category: 'VEGETABLE', unit: 'Quintal' },
    market: { id: 'mkt-1', name: 'Lasalgaon APMC', state: 'Maharashtra', district: 'Nashik' },
    ...overrides,
  };
}

export function makePriceComparison(overrides: Partial<PriceComparison> = {}): PriceComparison {
  return {
    available: true,
    comparable: true,
    listingPricePerKg: 28,
    referencePricePerKg: 22,
    diffPct: 27.3,
    matchedBy: 'district',
    isLocal: true,
    mandi: {
      marketName: 'Lasalgaon APMC',
      state: 'Maharashtra',
      district: 'Nashik',
      priceDate: '2026-12-01T00:00:00.000Z',
      modalPrice: 2200,
      unit: 'Quintal',
      source: 'agmarknet',
      isDemo: false,
    },
    ...overrides,
  };
}

export function makePriceAlert(overrides: Partial<PriceAlert> = {}): PriceAlert {
  return {
    id: 'alert-1',
    userId: 'user-1',
    commodityId: 'comm-1',
    targetPrice: 2500,
    condition: 'ABOVE',
    isActive: true,
    commodity: { id: 'comm-1', name: 'Onion' },
    market: null,
    ...overrides,
  };
}

export function makeNotification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 'note-1',
    userId: 'user-1',
    type: 'PRICE_ALERT',
    title: 'Onion price alert triggered',
    message: 'Onion modal price reached ₹2,600/qtl at Lasalgaon APMC.',
    isRead: false,
    isDemo: false,
    createdAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

export function axiosError(status: number | undefined, error: string, code?: string) {
  if (status === undefined) {
    return Object.assign(new Error(error), { response: undefined });
  }
  return Object.assign(new Error(error), {
    response: {
      status,
      data: { error, ...(code ? { code } : {}) },
    },
  });
}
