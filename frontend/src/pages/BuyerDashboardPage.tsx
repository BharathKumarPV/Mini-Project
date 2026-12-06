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
import NotBuiltNotice from '../components/UI/NotBuiltNotice';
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

  const loadDashboard = useCallback(() => {
    setIsLoading(true);
    setError(null);
    apiClient
      .get('/dashboard/buyer')
      .then(({ data }) => setDashData(data))
      .catch((err) => setError(apiError(err, 'Failed to load buyer dashboard.').message))
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  if (isLoading) return <div className="page-container"><LoadingSkeleton type="card" rows={4} /></div>;
  if (error) return <div className="page-container"><ErrorState message={error} onRetry={loadDashboard} /></div>;

  const stats = dashData?.stats;

  return (
    <div className="page-container">
      <div className="mb-6">
        <h1 className="section-heading">Buyer Dashboard</h1>
        <p className="text-sm text-gray-500">Welcome, {user?.name.replace(' [DEMO]', '')} 🛒</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Total Orders', value: stats?.totalOrders ?? 0, icon: ShoppingCart, color: 'text-green-700' },
          { label: 'Pending Orders', value: stats?.pendingOrders ?? 0, icon: ShoppingCart, color: 'text-amber-600' },
          { label: 'Total Spent (₹)', value: `₹${(stats?.totalSpent ?? 0).toLocaleString('en-IN')}`, icon: TrendingUp, color: 'text-blue-600' },
          { label: 'Saved Products', value: stats?.savedProducts ?? 0, icon: Heart, color: 'text-pink-500' },
        ].map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="card p-4">
            <div className="flex items-center gap-2 mb-2">
              <Icon className={`w-4 h-4 ${color}`} />
              <span className="text-xs text-gray-500">{label}</span>
            </div>
            <p className={`text-xl font-bold ${color}`}>{value}</p>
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
                    <p className="text-sm font-medium">{f.product.title}</p>
                    <p className="text-xs text-gray-500">
                      ₹{f.product.price.toLocaleString('en-IN')}/{f.product.unit} · {f.product.farmer.name.replace(' [DEMO]', '')}
                    </p>
                  </div>
                  <Link to={`/marketplace/${f.product.id}`} className="text-xs text-green-700 hover:underline">View</Link>
                </div>
              ))}
            </div>
          )}
        </div>

        <LocationForm initialLocation={dashData?.profile} onSaved={loadDashboard} />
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
                    <p className="text-sm font-medium">{n.title}</p>
                    <p className="text-xs text-gray-500">{n.message}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="mt-6"><NotBuiltNotice /></div>

      {/* Price intelligence */}
      <div className="mt-6 card p-5 bg-amber-50 border-amber-200">
        <h3 className="font-semibold text-amber-800 mb-1">Market Intelligence</h3>
        <p className="text-sm text-amber-700 mb-3">Compare the delivered (landed) price with mandi prices before placing large orders.</p>
        <div className="flex gap-3">
          <Link to="/mandi-prices" className="btn-accent text-sm">Check Mandi Prices</Link>
          <Link to="/mandi-compare" className="btn-ghost text-sm">Compare Markets</Link>
        </div>
      </div>
    </div>
  );
}
