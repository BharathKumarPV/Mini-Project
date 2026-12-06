import { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, MapPin, Building2 } from 'lucide-react';
import { marketsApi } from '../api/markets';
import { apiError } from '../api/client';
import PriceTable from '../components/Mandi/PriceTable';
import PriceAlertControl from '../components/Alerts/PriceAlertControl';
import DataFreshnessBadge from '../components/UI/DataFreshnessBadge';
import Pagination from '../components/UI/Pagination';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';
import type { Market, MarketPrice, DataFreshnessMeta } from '../types';

export default function MandiDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [market, setMarket] = useState<Market | null>(null);
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [prices, setPrices] = useState<MarketPrice[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(0);
  const [meta, setMeta] = useState<DataFreshnessMeta | null>(null);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [pricesError, setPricesError] = useState<string | null>(null);
  const [alertCommodityId, setAlertCommodityId] = useState('');

  const commodityOptions = useMemo(
    () =>
      Array.from(
        new Map(
          prices.filter((p) => p.commodity).map((p) => [p.commodityId, { id: p.commodityId, name: p.commodity!.name }])
        ).values()
      ),
    [prices]
  );

  useEffect(() => {
    if (!alertCommodityId && commodityOptions.length > 0) setAlertCommodityId(commodityOptions[0].id);
  }, [commodityOptions, alertCommodityId]);

  const loadMarket = useCallback(() => {
    if (!id) return;
    setMarketLoading(true);
    setMarketError(null);
    setNotFound(false);
    marketsApi
      .get(id)
      .then(({ data }) => setMarket(data.market))
      .catch((err) => {
        const parsed = apiError(err, 'Failed to load market details.');
        if (parsed.status === 404) setNotFound(true);
        else setMarketError(parsed.message);
      })
      .finally(() => setMarketLoading(false));
  }, [id]);

  const loadPrices = useCallback(() => {
    if (!id) return;
    setIsLoading(true);
    setPricesError(null);
    marketsApi
      .prices(id, { page, limit: 30 })
      .then(({ data }) => {
        setPrices(data.data);
        setTotal(data.pagination?.total ?? 0);
        setPages(data.pagination?.pages ?? 0);
        if (data.meta) {
          setMeta({
            source: data.meta.source ?? 'AGMARKNET via data.gov.in',
            sourceUrl: data.meta.sourceUrl,
            lastSynchronized: data.meta.lastSynchronized ?? null,
            apiConfigured: data.meta.apiConfigured ?? false,
          });
        }
      })
      .catch((err) => setPricesError(apiError(err, 'Failed to load mandi prices.').message))
      .finally(() => setIsLoading(false));
  }, [id, page]);

  useEffect(() => {
    loadMarket();
  }, [loadMarket]);

  useEffect(() => {
    loadPrices();
  }, [loadPrices]);

  if (marketLoading) return <div className="page-container"><LoadingSkeleton type="text" rows={4} /></div>;
  if (notFound || (!market && !marketError)) {
    return (
      <div className="page-container">
        <Link to="/mandi-prices" className="btn-ghost text-sm mb-6 inline-flex">
          <ArrowLeft className="w-4 h-4" /> Back to Mandi Prices
        </Link>
        <div className="card p-8 text-center">
          <h1 className="text-lg font-semibold text-gray-900 mb-1">Market not found</h1>
          <p className="text-sm text-gray-500">This APMC market does not exist or may have been removed.</p>
        </div>
      </div>
    );
  }
  if (marketError || !market) {
    return (
      <div className="page-container">
        <Link to="/mandi-prices" className="btn-ghost text-sm mb-6 inline-flex">
          <ArrowLeft className="w-4 h-4" /> Back to Mandi Prices
        </Link>
        <ErrorState message={marketError ?? 'Could not load market.'} onRetry={loadMarket} />
      </div>
    );
  }

  return (
    <div className="page-container">
      <Link to="/mandi-prices" className="btn-ghost text-sm mb-6 inline-flex">
        <ArrowLeft className="w-4 h-4" /> Back to Mandi Prices
      </Link>

      <div className="card p-6 mb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="section-heading mb-1">{market.name}</h1>
            <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500">
              <span className="flex items-center gap-1">
                <MapPin className="w-4 h-4" />
                {market.district}, {market.state}
              </span>
              {market.apmc && (
                <span className="flex items-center gap-1">
                  <Building2 className="w-4 h-4" />
                  {market.apmc}
                </span>
              )}
            </div>
          </div>
          <div className="flex gap-2">
            {market.eNamStatus && <span className="badge badge-green">e-NAM Enabled</span>}
            <span className={`badge ${market.isActive ? 'badge-green' : 'badge-gray'}`}>
              {market.isActive ? 'Active' : 'Inactive'}
            </span>
          </div>
        </div>
      </div>

      {meta && <DataFreshnessBadge meta={meta} className="mb-4" />}

      {commodityOptions.length > 0 && (
        <div className="card p-4 mb-6">
          <p className="text-sm font-medium mb-2">Price alert for this market</p>
          <div className="flex flex-wrap items-start gap-3">
            <select className="select w-56" value={alertCommodityId} onChange={(e) => setAlertCommodityId(e.target.value)}>
              {commodityOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {alertCommodityId && (
              <PriceAlertControl
                key={alertCommodityId}
                commodityId={alertCommodityId}
                commodityName={commodityOptions.find((c) => c.id === alertCommodityId)?.name ?? ''}
                marketId={market.id}
                marketName={market.name}
              />
            )}
          </div>
        </div>
      )}

      <h2 className="text-lg font-semibold mb-3">Price Data ({total.toLocaleString('en-IN')} records)</h2>

      {pricesError ? (
        <ErrorState message={pricesError} onRetry={loadPrices} />
      ) : isLoading ? (
        <LoadingSkeleton rows={10} cols={6} />
      ) : (
        <>
          <PriceTable prices={prices} showMarket={false} showSource />
          <Pagination page={page} pages={pages} total={total} limit={30} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}
