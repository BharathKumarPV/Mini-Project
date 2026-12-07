import { useState, useEffect, useCallback } from 'react';
import { marketplaceApi } from '../api/marketplace';
import type { Product } from '../types';

interface UseMarketplaceOptions {
  commodity?: string;
  state?: string;
  search?: string;
  page?: number;
  limit?: number;
  farmerOnly?: boolean;
  autoFetch?: boolean;
  pollIntervalMs?: number;
  revalidateOnFocus?: boolean;
}

export function useMarketplace(options: UseMarketplaceOptions = {}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    commodity,
    state,
    search,
    page = 1,
    limit = 20,
    farmerOnly = false,
    autoFetch = true,
    pollIntervalMs = 0,
    revalidateOnFocus = false,
  } = options;

  const fetch = useCallback(
    async (silent = false) => {
      if (!silent) {
        setIsLoading(true);
        setError(null);
      }
      try {
        const params: Record<string, string | number | boolean> = { page, limit };
        if (commodity) params.commodity = commodity;
        if (state) params.state = state;
        if (search) params.search = search;
        if (farmerOnly) params.farmerOnly = true;

        const { data } = await marketplaceApi.listProducts(params);
        setProducts(data.data);
        setTotal(data.pagination?.total ?? 0);
        setPages(data.pagination?.pages ?? 0);
        if (silent) setError(null);
      } catch (err) {
        if (!silent) {
          setError('Failed to load products. Please try again.');
        }
        console.error(err);
      } finally {
        if (!silent) {
          setIsLoading(false);
        }
      }
    },
    [commodity, state, search, page, limit, farmerOnly]
  );

  useEffect(() => {
    if (autoFetch) {
      void fetch(false);
    }
  }, [fetch, autoFetch]);

  useEffect(() => {
    if (!autoFetch || !revalidateOnFocus || typeof window === 'undefined') return;
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetch(true);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [autoFetch, revalidateOnFocus, fetch]);

  useEffect(() => {
    if (!autoFetch || pollIntervalMs <= 0) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetch(true);
      }
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [autoFetch, pollIntervalMs, fetch]);

  return { products, total, pages, isLoading, error, refetch: () => fetch(false) };
}
