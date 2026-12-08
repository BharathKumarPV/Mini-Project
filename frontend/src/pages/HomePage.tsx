import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, ShoppingBag, MapPin, TrendingUp, ArrowRight, Sprout, AlertTriangle } from 'lucide-react';
import apiClient, { apiError } from '../api/client';
import PriceCard from '../components/Mandi/PriceCard';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';
import type { MarketPrice } from '../types';

interface Stats {
  markets: number;
  commodities: number;
  products: number;
  states: number;
}

const FEATURES = [
  {
    icon: BarChart3,
    title: 'Mandi Prices',
    description: 'Daily wholesale prices from APMC markets across India, filterable by commodity, state, and district.',
    link: '/mandi-prices',
    color: 'bg-[#F8F9F7] border border-[#171717]/[0.08]',
    iconColor: 'text-[#15803D]',
  },
  {
    icon: TrendingUp,
    title: 'Price Trends & History',
    description: 'Analyse 90-day price history, spot seasonal patterns, and compare prices across multiple markets.',
    link: '/price-trends',
    color: 'bg-[#F8F9F7] border border-[#171717]/[0.08]',
    iconColor: 'text-[#15803D]',
  },
  {
    icon: ShoppingBag,
    title: 'Direct Marketplace',
    description: 'Order fresh produce directly from farmers with an upfront delivery and total cost breakdown before checkout.',
    link: '/marketplace',
    color: 'bg-[#F8F9F7] border border-[#171717]/[0.08]',
    iconColor: 'text-[#15803D]',
  },
  {
    icon: MapPin,
    title: 'Market Map',
    description: 'Visualise APMC markets across India on an interactive map to find nearby trading centres.',
    link: '/mandi-map',
    color: 'bg-[#F8F9F7] border border-[#171717]/[0.08]',
    iconColor: 'text-[#15803D]',
  },
];

export default function HomePage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [latestPrices, setLatestPrices] = useState<MarketPrice[]>([]);
  const [pricesLoading, setPricesLoading] = useState(true);
  const [pricesError, setPricesError] = useState<string | null>(null);

  const loadLatestPrices = useCallback(() => {
    setPricesLoading(true);
    setPricesError(null);
    apiClient
      .get('/prices/latest', { params: { limit: 6 } })
      .then(({ data }) => setLatestPrices(data.data))
      .catch((err) => setPricesError(apiError(err, 'Failed to load mandi prices.').message))
      .finally(() => setPricesLoading(false));
  }, []);

  useEffect(() => {
    apiClient.get('/dashboard/stats').then(({ data }) => setStats(data)).catch(() => undefined);
    loadLatestPrices();
  }, [loadLatestPrices]);

  return (
    <div>
      {/* Hero */}
      <section className="bg-[#14532D] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
          <div className="max-w-3xl">
            <div className="flex items-center gap-2 mb-4">
              <Sprout className="w-5 h-5 text-green-300" strokeWidth={1.5} />
              <span className="text-green-200 text-sm font-medium">Direct farm-to-buyer marketplace & mandi price intelligence</span>
            </div>
            <h1 className="text-4xl sm:text-5xl font-semibold leading-tight mb-4 tracking-[-0.02em]">
              India&apos;s Agriculture Market,{' '}
              <span className="text-amber-300">Connected.</span>
            </h1>
            <p className="text-lg text-green-100 mb-8 leading-relaxed">
              Track mandi prices, compare regional markets, and order fresh agricultural produce directly
              from farmers with transparent delivered pricing.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link to="/marketplace" className="btn-accent text-base px-6 py-3">
                Shop Marketplace <ArrowRight className="w-5 h-5" />
              </Link>
              <Link to="/mandi-prices" className="bg-white/10 hover:bg-white/20 text-white border border-white/25 inline-flex items-center gap-2 px-6 py-3 rounded-lg font-medium transition-colors text-base">
                Check Mandi Prices
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Stats bar */}
      {stats && (
        <section className="bg-white border-b border-[#171717]/[0.08]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
              {[
                { label: 'APMC Markets', value: stats.markets.toLocaleString('en-IN') },
                { label: 'Commodities Tracked', value: stats.commodities.toLocaleString('en-IN') },
                { label: 'States Covered', value: stats.states.toLocaleString('en-IN') },
                { label: 'Marketplace Listings', value: stats.products.toLocaleString('en-IN') },
              ].map(({ label, value }) => (
                <div key={label} className="text-center">
                  <p className="text-2xl font-semibold text-[#15803D] tabular-nums">{value}</p>
                  <p className="text-sm text-[#525252]">{label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Latest Prices */}
      <section className="py-12 bg-[#F8F9F7]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="section-heading">Today&apos;s Mandi Prices</h2>
              <p className="section-subheading">Latest wholesale prices from APMC markets</p>
            </div>
            <Link to="/mandi-prices" className="btn-secondary text-sm hidden sm:inline-flex">
              View all <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {pricesLoading ? (
            <LoadingSkeleton type="card" rows={6} />
          ) : pricesError ? (
            <ErrorState message={pricesError} onRetry={loadLatestPrices} />
          ) : latestPrices.length === 0 ? (
            <div className="card p-8 text-center">
              <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto mb-3" />
              <h3 className="font-semibold text-[#171717] mb-1">No price data yet</h3>
              <p className="text-sm text-[#525252] mb-4">
                Market price records are currently unavailable. Check back shortly or browse the Marketplace.
              </p>
              <Link to="/mandi-prices" className="btn-secondary text-sm">Go to Mandi Prices</Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {latestPrices.map((p) => (
                <PriceCard key={p.id} price={p} />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Features */}
      <section className="py-12 bg-white border-t border-[#171717]/[0.06]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-10">
            <h2 className="text-3xl font-semibold text-[#171717] mb-2">Everything You Need</h2>
            <p className="text-[#525252]">From farm gate to doorstep delivery — one platform</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {FEATURES.map(({ icon: Icon, title, description, link, color, iconColor }) => (
              <Link key={link} to={link} className="card p-6 hover:border-[#171717]/[0.18] transition-colors group">
                <div className={`w-12 h-12 ${color} rounded-xl flex items-center justify-center mb-4`}>
                  <Icon className={`w-5 h-5 ${iconColor}`} strokeWidth={1.5} />
                </div>
                <h3 className="font-semibold text-[#171717] mb-2 group-hover:text-[#15803D] transition-colors">{title}</h3>
                <p className="text-sm text-[#525252] leading-relaxed">{description}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-12 bg-[#F8F9F7] border-t border-[#171717]/[0.06]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-10">
            <h2 className="text-3xl font-semibold text-[#171717] mb-2">How It Works</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {[
              { step: '01', title: 'Check Prices', desc: 'Browse current APMC mandi prices across India and filter by commodity, state, or market.' },
              { step: '02', title: 'Analyse & Compare', desc: 'View historical price trends, compare rates across mandis, and benchmark farm-gate listings.' },
              { step: '03', title: 'Order Direct', desc: 'Select your quantity and delivery option, review the full delivered total upfront, and pay securely.' },
            ].map(({ step, title, desc }) => (
              <div key={step} className="text-center">
                <div className="w-12 h-12 bg-[#15803D] rounded-full flex items-center justify-center mx-auto mb-4">
                  <span className="text-white font-medium text-sm tabular-nums">{step}</span>
                </div>
                <h3 className="font-semibold text-[#171717] mb-2">{title}</h3>
                <p className="text-sm text-[#525252] leading-relaxed">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
