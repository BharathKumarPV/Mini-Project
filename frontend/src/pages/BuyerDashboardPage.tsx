import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ShoppingCart, TrendingUp, Heart, Bell } from 'lucide-react';
import apiClient, { apiError } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import ErrorState from '../components/UI/ErrorState';
import OrdersPanel from '../components/Orders/OrdersPanel';
import LocationForm from '../components/Auth/LocationForm';
import MyAlertsPanel from '../components/Alerts/MyAlertsPanel';
import { stripDemoTag } from '../lib/format';
import type { Order, Notification } from '../types';

interface DashboardData {
  profile?: { state?: string | null; district?: string | null; latitude?: number | null; longitude?: number | null } | null;
  stats: { totalOrders: number; totalSpent: number; pendingOrders: number; savedProducts: number };
  recentOrders: Order[];
  notifications: Notification[];
  favorites: Array<{ id: string; product: { id: string; title: string; price: number; unit: string; farmer: { name: string } } }>;
}

export default function BuyerDashboardPage() {
  const { user } = useAuth();
  const [dashData, setDashData] = useState<DashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback((silent = false) => {
    if (!silent) setIsLoading(true);
    setError(null);
    apiClient
      .get('/dashboard/buyer')
      .then(({ data }) => setDashData(data))
      .catch((err) => {
        if (!silent) setError(apiError(err, 'Failed to load buyer dashboard.').message);
      })
      .finally(() => {
        if (!silent) setIsLoading(false);
      });
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  if (isLoading) return <div className="page-container"><LoadingSkeleton type="dashboard" /></div>;
  if (error) return <div className="page-container"><ErrorState message={error} onRetry={loadDashboard} /></div>;

  const stats = dashData?.stats;

  return (
    <div className="page-container">
      <div className="mb-6">
        <h1 className="section-heading">Buyer Dashboard</h1>
        <p className="text-sm text-[#525252]">Account: {stripDemoTag(user?.name)}</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Total Orders', value: stats?.totalOrders ?? 0, icon: ShoppingCart, accent: true },
          { label: 'Pending Orders', value: stats?.pendingOrders ?? 0, icon: ShoppingCart, accent: false },
          { label: 'Total Spent (₹)', value: `₹${(stats?.totalSpent ?? 0).toLocaleString('en-IN')}`, icon: TrendingUp, accent: true },
          { label: 'Saved Products', value: stats?.savedProducts ?? 0, icon: Heart, accent: false },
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Orders: buyers may cancel while PENDING/ACCEPTED (and a pooled batch is still OPEN) */}
        <OrdersPanel title="My orders" />

        {/* Saved Products */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">Saved Products</h2>
          </div>
          {(dashData?.favorites ?? []).length === 0 ? (
            <p className="text-sm text-gray-500">No saved products yet. Browse the marketplace and save items.</p>
          ) : (
            <div className="space-y-3">
              {dashData?.favorites.map((f) => (
                <div key={f.id} className="flex items-center justify-between py-2 border-b border-gray-100 last:border-0">
                  <div>
                    <p className="text-sm font-medium">{stripDemoTag(f.product.title)}</p>
                    <p className="text-xs text-gray-500">
                      ₹{f.product.price.toLocaleString('en-IN')}/{f.product.unit} · {stripDemoTag(f.product.farmer.name)}
                    </p>
                  </div>
                  <Link to={`/marketplace/${f.product.id}`} className="text-xs text-green-700 hover:underline">View</Link>
                </div>
              ))}
            </div>
          )}
        </div>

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
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Price intelligence */}
      <div className="mt-6 card p-5 bg-[#F8F9F7]">
        <h3 className="font-medium text-[#171717] mb-1">Market Intelligence</h3>
        <p className="text-sm text-[#525252] mb-3">Compare delivered farm prices against regional mandi benchmarks before ordering.</p>
        <div className="flex gap-3">
          <Link to="/mandi-prices" className="btn-primary text-sm">Check Mandi Prices</Link>
          <Link to="/mandi-compare" className="btn-secondary text-sm">Compare Markets</Link>
        </div>
      </div>
    </div>
  );
}
