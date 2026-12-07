import apiClient from './client';
import type { Product, ApiResponse, PriceComparison, MarketPrice, OffersResponse, Rating, Review, Fulfilment, LastMileMode } from '../types';

export interface ProductPayload {
  commodityId: string;
  title: string;
  description?: string;
  quantity: number;
  unit: string;
  price: number;
  images?: string[];
  location: string;
}

export interface OffersParams {
  commodityId: string;
  qtyKg: number;
  buyerLat?: number;
  buyerLng?: number;
  state?: string;
  district?: string;
  radiusKm?: number;
  fulfilment?: Fulfilment;
  lastMile?: LastMileMode;
  referencePricePerKg?: number;
}

export const marketplaceApi = {
  listProducts: (params?: Record<string, string | number | boolean>) =>
    apiClient.get<ApiResponse<Product[]>>('/marketplace/products', { params }),

  getProduct: (id: string) =>
    apiClient.get<{
      product: Product;
      farmerRating?: Rating;
      priceComparison: PriceComparison;
      latestMarketPrice: MarketPrice | null;
    }>(`/marketplace/products/${id}`),

  createProduct: (data: ProductPayload) =>
    apiClient.post<{ product: Product }>('/marketplace/products', data),

  updateProduct: (id: string, data: Partial<ProductPayload> & { isActive?: boolean }) =>
    apiClient.patch<{ product: Product }>(`/marketplace/products/${id}`, data),

  deleteProduct: (id: string) =>
    apiClient.delete<{ success: boolean }>(`/marketplace/products/${id}`),

  toggleFavorite: (id: string) =>
    apiClient.post<{ favorited: boolean }>(`/marketplace/products/${id}/favorite`),

  /** Farmers ranked by TOTAL LANDED COST (sticker rank returned alongside for contrast). */
  offers: (params: OffersParams) => apiClient.get<OffersResponse>('/marketplace/offers', { params }),

  getFarmer: (id: string) =>
    apiClient.get<{
      farmer: { id: string; name: string; createdAt: string; farmerProfile?: { village?: string; district: string; state: string; bio?: string } | null };
      rating: Rating;
      reviews: Review[];
      products: Product[];
    }>(`/marketplace/farmers/${id}`),
};
