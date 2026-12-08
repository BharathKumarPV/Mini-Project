import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Package, ShoppingCart, TrendingUp, Bell } from 'lucide-react';
import apiClient, { apiError } from '../api/client';
import { marketplaceApi } from '../api/marketplace';
import { useAuth } from '../hooks/useAuth';
import ProductForm from '../components/Marketplace/ProductForm';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';
import OrdersPanel from '../components/Orders/OrdersPanel';
import LocationForm from '../components/Auth/LocationForm';
import MyAlertsPanel from '../components/Alerts/MyAlertsPanel';
import { stripDemoTag } from '../lib/format';
import type { ProductPayload } from '../api/marketplace';
import type { Order, Product, Notification } from '../types';

interface DashboardData {
  profile?: { state?: string | null; district?: string | null; latitude?: number | null; longitude?: number | null } | null;
  stats: { totalRevenue: number; activeProducts: number; pendingOrders: number; totalOrders: number };
  recentProducts: Product[];
  recentOrders: Order[];
  notifications: Notification[];
}

export default function FarmerDashboardPage() {
  const { user } = useAuth();
  const [dashData, setDashData] = useState<DashboardData | null>(null);
  const [showProductForm, setShowProductForm] = useState(false);
  const [formLoading, setFormLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback((silent = false) => {
    if (!silent) setIsLoading(true);
    setError(null);
    apiClient
      .get('/dashboard/farmer')
      .then(({ data }) => setDashData(data))
      .catch((err) => {
        if (!silent) setError(apiError(err, 'Failed to load farmer dashboard.').message);
      })
      .finally(() => {
        if (!silent) setIsLoading(false);
      });
  }, []);

  useEffect(() => { loadDashboard(); }, [loadDashboard]);

  const handleCreateProduct = async (data: ProductPayload) => {
    setFormLoading(true);
    setSubmitError(null);
    try {
      await marketplaceApi.createProduct(data);
      setShowProductForm(false);
      loadDashboard();
    } catch (err: unknown) {
      setSubmitError(apiError(err, 'Failed to create listing.').message);
    } finally {
      setFormLoading(false);
    }
  };

  if (isLoading) return <div className="page-container"><LoadingSkeleton type="dashboard" /></div>;
  if (error) return <div className="page-container"><ErrorState message={error} onRetry={loadDashboard} /></div>;

  const stats = dashData?.stats;

  return (
    <div className="page-container">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="section-heading">Farmer Dashboard</h1>
          <p className="text-sm text-[#525252]">Account: {stripDemoTag(user?.name)}</p>
        </div>
        <button onClick={() => { setShowProductForm(!showProductForm); setSubmitError(null); }} className="btn-primary">
          <Plus className="w-4 h-4" />
          {showProductForm ? 'Cancel' : 'List Produce'}
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Active Listings', value: stats?.activeProducts ?? 0, icon: Package, accent: true },
          { label: 'Pending Orders', value: stats?.pendingOrders ?? 0, icon: ShoppingCart, accent: false },
          { label: 'Total Orders', value: stats?.totalOrders ?? 0, icon: TrendingUp, accent: false },
          { label: 'Revenue (₹)', value: `₹${(stats?.totalRevenue ?? 0).toLocaleString('en-IN')}`, icon: TrendingUp, accent: true },
        ].map(({ label, value, icon: Icon, accent }) => (
          <div key={label} className="card p-4">
            <div className="flex items-center gap-2 mb-2">
              <Icon className={`w-4 h-4 ${accent ? 'text-[#15803D]' : 'text-[#525252]'}`} strokeWidth={1.5} />
              <span className="text-xs text-[#525252]">{label}</span>
            </div>
            <p className={`text-xl font-medium tabular-nums ${accent ? 'text-[#15803D]' : 'text-[#171717]'}`}>{value}</p>
          </div>
        ))}
      </div>

      {/* New product form */}
      {showProductForm && (
        <div className="card p-6 mb-6">
          <h2 className="text-base font-semibold mb-4">New Listing</h2>
          <ProductForm onSubmit={handleCreateProduct} isLoading={formLoading} submitError={submitError} />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* My Products */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">My Listings</h2>
            <Link to="/marketplace?farmerOnly=true" className="text-xs text-green-700 hover:underline">View all</Link>
          </div>
          {(dashData?.recentProducts ?? []).length === 0 ? (
            <p className="text-sm text-gray-500">No listings yet. Click "List Produce" to start.</p>
          ) : (
            <div className="space-y-3">
              {dashData?.recentProducts.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2 border-b border-gray-100 last:border-0">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{stripDemoTag(p.title)}</p>
                    <p className="text-xs text-gray-500">{p.quantity} {p.unit} · ₹{p.price.toLocaleString('en-IN')}/{p.unit}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`badge ${p.isActive ? 'badge-green' : 'badge-gray'}`}>
                      {p.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Orders with status controls (Accept / Processing / Ready / Cancel) */}
        <OrdersPanel title="Orders received" onChanged={() => loadDashboard(true)} />

        <LocationForm initialLocation={dashData?.profile} onSaved={() => loadDashboard(true)} />
        <MyAlertsPanel />

        {/* Notifications */}
        {(dashData?.notifications ?? []).length > 0 && (
          <div className="card p-5 lg:col-span-2">
            <div className="flex items-center gap-2 mb-4">
              <Bell className="w-4 h-4 text-green-700" />
              <h2 className="font-semibold">Notifications</h2>
            </div>
            <div className="space-y-3">
              {dashData?.notifications.map((n) => (
                <div key={n.id} className="flex gap-3 py-2 border-b border-gray-100 last:border-0">
                  <div className="w-2 h-2 rounded-full bg-green-500 mt-1.5 flex-shrink-0" />
                  <div>
                    <p className="text-sm font-medium">{stripDemoTag(n.title)}</p>
                    <p className="text-xs text-gray-500">{stripDemoTag(n.message)}</p>
                    <p className="text-xs text-gray-400 mt-1">{new Date(n.createdAt).toLocaleString('en-IN')}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Price intelligence link */}
      <div className="mt-6 card p-5 bg-[#F8F9F7]">
        <h3 className="font-medium text-[#171717] mb-1">Check Market Prices</h3>
        <p className="text-sm text-[#525252] mb-3">
          Compare mandi prices before deciding where to sell your produce.
        </p>
        <div className="flex gap-3">
          <Link to="/mandi-prices" className="btn-primary text-sm">Mandi Prices</Link>
          <Link to="/mandi-compare" className="btn-secondary text-sm">Compare Markets</Link>
        </div>
      </div>
    </div>
  );
}
