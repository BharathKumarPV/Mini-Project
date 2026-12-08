import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { alertsApi } from '../api/alerts';
import { authApi } from '../api/auth';
import apiClient from '../api/client';
import { commoditiesApi } from '../api/commodities';
import { marketplaceApi } from '../api/marketplace';
import { marketsApi } from '../api/markets';
import { pricesApi } from '../api/prices';
import MyAlertsPanel from '../components/Alerts/MyAlertsPanel';
import PriceAlertControl from '../components/Alerts/PriceAlertControl';
import LocationForm from '../components/Auth/LocationForm';
import CommodityDetailPage from '../pages/CommodityDetailPage';
import FarmerPublicPage from '../pages/FarmerPublicPage';
import HomePage from '../pages/HomePage';
import MandiDetailPage from '../pages/MandiDetailPage';
import PrivacyPolicyPage from '../pages/PrivacyPolicyPage';
import ProductDetailPage from '../pages/ProductDetailPage';
import TermsOfServicePage from '../pages/TermsOfServicePage';
import Footer from '../components/Layout/Footer';
import {
  axiosError,
  makeCommodity,
  makeMarket,
  makeMarketPrice,
  makeNotification,
  makePriceAlert,
  makePriceComparison,
  makeProduct,
  makeUser,
} from '../test/fixtures';
import { renderWithRouter } from '../test/render';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client');
  return {
    ...actual,
    default: {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock('../api/markets', () => ({
  marketsApi: {
    list: vi.fn(),
    states: vi.fn(),
    get: vi.fn(),
    prices: vi.fn(),
  },
}));

vi.mock('../api/commodities', () => ({
  commoditiesApi: {
    list: vi.fn(),
    categories: vi.fn(),
    get: vi.fn(),
    prices: vi.fn(),
  },
}));

vi.mock('../api/prices', () => ({
  pricesApi: {
    latest: vi.fn(),
    history: vi.fn(),
    compare: vi.fn(),
  },
}));

vi.mock('../api/marketplace', () => ({
  marketplaceApi: {
    listProducts: vi.fn(),
    getProduct: vi.fn(),
    createProduct: vi.fn(),
    updateProduct: vi.fn(),
    deleteProduct: vi.fn(),
    toggleFavorite: vi.fn(),
    offers: vi.fn(),
    getFarmer: vi.fn(),
  },
}));

vi.mock('../api/auth', () => ({
  authApi: {
    login: vi.fn(),
    googleSignIn: vi.fn(),
    googleComplete: vi.fn(),
    register: vi.fn(),
    updateLocation: vi.fn(),
    me: vi.fn(),
  },
}));

vi.mock('../api/alerts', () => ({
  alertsApi: {
    list: vi.fn(),
    create: vi.fn(),
    setActive: vi.fn(),
    remove: vi.fn(),
    notifications: vi.fn(),
  },
}));

describe('Market pages, LocationForm, and Alerts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  describe('HomePage', () => {
    it('renders stats bar and recovers when /prices/latest fails then succeeds on retry', async () => {
      const user = userEvent.setup();
      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url === '/dashboard/stats') {
          return Promise.resolve({
            data: { markets: 120, commodities: 45, states: 18, products: 64 },
          }) as never;
        }
        if (url === '/prices/latest') {
          return Promise.reject(axiosError(500, 'Price feed temporarily down'));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      renderWithRouter(<HomePage />, { route: '/', path: '/' });

      expect(await screen.findByText('120')).toBeInTheDocument();
      expect(screen.getByText('APMC Markets')).toBeInTheDocument();
      expect(screen.getByText('45')).toBeInTheDocument();
      expect(screen.getByText('18')).toBeInTheDocument();
      expect(screen.getByText('64')).toBeInTheDocument();
      expect(await screen.findByText('Price feed temporarily down')).toBeInTheDocument();

      vi.mocked(apiClient.get).mockImplementation((url: string) => {
        if (url === '/prices/latest') {
          return Promise.resolve({
            data: { data: [makeMarketPrice()] },
          }) as never;
        }
        return Promise.resolve({ data: {} }) as never;
      });

      await user.click(screen.getByRole('button', { name: /Try again/i }));

      expect(await screen.findByText('Onion')).toBeInTheDocument();
      expect(screen.getByText(/Lasalgaon APMC, Maharashtra/)).toBeInTheDocument();
      expect(screen.queryByText(/Data disclaimer/i)).not.toBeInTheDocument();
    });
  });

  describe('Detail pages: 404 vs non-404 ErrorState retry', () => {
    it('MandiDetailPage renders 404 UI with Back link and retries on non-404 error', async () => {
      const user = userEvent.setup();
      vi.mocked(marketsApi.get).mockRejectedValueOnce(axiosError(404, 'Not found'));
      vi.mocked(marketsApi.prices).mockResolvedValue({ data: { data: [], pagination: { total: 0, pages: 0 } } } as never);

      renderWithRouter(<MandiDetailPage />, {
        route: '/mandi-prices/missing-mkt',
        path: '/mandi-prices/:id',
      });

      expect(await screen.findByText('Market not found')).toBeInTheDocument();
      const backLink = screen.getByRole('link', { name: /Back to Mandi Prices/i });
      expect(backLink).toHaveAttribute('href', '/mandi-prices');
      expect(screen.queryByRole('button', { name: /Try again/i })).not.toBeInTheDocument();

      vi.mocked(marketsApi.get)
        .mockRejectedValueOnce(axiosError(500, 'Market DB timeout'))
        .mockResolvedValueOnce({ data: { market: makeMarket() } } as never);

      renderWithRouter(<MandiDetailPage />, {
        route: '/mandi-prices/mkt-1',
        path: '/mandi-prices/:id',
      });

      expect(await screen.findByText('Market DB timeout')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Try again/i }));

      expect(await screen.findByRole('heading', { name: 'Lasalgaon APMC' })).toBeInTheDocument();
    });

    it('CommodityDetailPage renders 404 UI with Back link and retries on non-404 error', async () => {
      const user = userEvent.setup();
      vi.mocked(commoditiesApi.get).mockRejectedValueOnce(axiosError(404, 'Not found'));
      vi.mocked(pricesApi.history).mockResolvedValue({ data: { data: [] } } as never);
      vi.mocked(commoditiesApi.prices).mockResolvedValue({
        data: { data: [], pagination: { total: 0, pages: 0 } },
      } as never);

      renderWithRouter(<CommodityDetailPage />, {
        route: '/commodities/missing-comm',
        path: '/commodities/:id',
      });

      expect(await screen.findByText('Commodity not found')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Back to Commodities/i })).toHaveAttribute('href', '/commodities');
      expect(screen.queryByRole('button', { name: /Try again/i })).not.toBeInTheDocument();

      vi.mocked(commoditiesApi.get)
        .mockRejectedValueOnce(axiosError(502, 'Upstream commodity failure'))
        .mockResolvedValueOnce({ data: { commodity: makeCommodity() } } as never);

      renderWithRouter(<CommodityDetailPage />, {
        route: '/commodities/comm-1',
        path: '/commodities/:id',
        withAuth: true,
      });

      expect(await screen.findByText('Upstream commodity failure')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Try again/i }));

      expect(await screen.findByRole('heading', { name: 'Onion' })).toBeInTheDocument();
    });

    it('ProductDetailPage renders 404 UI with Back link and retries on non-404 error', async () => {
      const user = userEvent.setup();
      vi.mocked(marketplaceApi.getProduct).mockRejectedValueOnce(axiosError(404, 'Listing gone'));

      renderWithRouter(<ProductDetailPage />, {
        route: '/marketplace/missing-prod',
        path: '/marketplace/:id',
        withAuth: true,
      });

      expect(await screen.findByText('Product not found')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Back to Marketplace/i })).toHaveAttribute('href', '/marketplace');
      expect(screen.queryByRole('button', { name: /Try again/i })).not.toBeInTheDocument();

      vi.mocked(marketplaceApi.getProduct)
        .mockRejectedValueOnce(axiosError(500, 'Product load failed'))
        .mockResolvedValueOnce({
          data: {
            product: makeProduct(),
            priceComparison: makePriceComparison(),
            latestMarketPrice: makeMarketPrice(),
          },
        } as never);

      renderWithRouter(<ProductDetailPage />, {
        route: '/marketplace/prod-1',
        path: '/marketplace/:id',
        withAuth: true,
      });

      expect(await screen.findByText('Product load failed')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Try again/i }));

      expect(await screen.findByRole('heading', { name: 'Fresh Nashik Onions' })).toBeInTheDocument();
    });

    it('ProductDetailPage strips [DEMO] tags and omits caution disclaimers and not-built notices for clean e-commerce shopping', async () => {
      vi.mocked(marketplaceApi.getProduct).mockResolvedValueOnce({
        data: {
          product: makeProduct({
            title: 'Onion, Bhopal [DEMO]',
            isDemo: true,
            unit: 'Quintal',
            price: 1380,
            pricePerKg: 13.8,
            quantity: 90,
            quantityKg: 9000,
            location: 'Bhopal, Madhya Pradesh',
            farmer: {
              id: 'farmer-10',
              name: 'Meena Verma [DEMO]',
              farmerProfile: { district: 'Bhopal', state: 'Madhya Pradesh' },
            },
          }),
          priceComparison: makePriceComparison({
            listingPricePerKg: 13.8,
            referencePricePerKg: 13,
            diffPct: 6.2,
            isLocal: false,
            matchedBy: 'any',
            mandi: {
              marketName: 'Ahmedabad APMC',
              state: 'Gujarat',
              district: 'Ahmedabad',
              priceDate: '2026-12-07T00:00:00.000Z',
              modalPrice: 1300,
              unit: 'Quintal',
              source: 'demo-seed',
              isDemo: true,
            },
          }),
          latestMarketPrice: makeMarketPrice(),
        },
      } as never);

      renderWithRouter(<ProductDetailPage />, {
        route: '/marketplace/prod-demo-1',
        path: '/marketplace/:id',
        withAuth: true,
      });

      expect(await screen.findByRole('heading', { name: 'Onion, Bhopal' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Onion, Bhopal' })).toHaveAttribute(
        'src',
        expect.stringContaining('/images/produce/onion.jpg'),
      );
      expect(screen.queryByText(/\[DEMO\]/)).not.toBeInTheDocument();
      expect(screen.queryByText(/DEMO listing/i)).not.toBeInTheDocument();
      expect(screen.getByText('Mandi price reference')).toBeInTheDocument();
      expect(screen.getByText('+6.2% vs mandi')).toBeInTheDocument();
      expect(screen.queryByText(/Not a real market price/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/No mandi in your district or state had data/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/it is not what you will pay delivered/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Not built in this version/i)).not.toBeInTheDocument();
    });

    it('FarmerPublicPage renders 404 UI with Back link and retries on non-404 error', async () => {
      const user = userEvent.setup();
      vi.mocked(marketplaceApi.getFarmer).mockRejectedValueOnce(axiosError(404, 'No farmer'));

      renderWithRouter(<FarmerPublicPage />, {
        route: '/farmers/missing-farmer',
        path: '/farmers/:id',
      });

      expect(await screen.findByText('Farmer not found')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Back to Marketplace/i })).toHaveAttribute('href', '/marketplace');
      expect(screen.queryByRole('button', { name: /Try again/i })).not.toBeInTheDocument();

      vi.mocked(marketplaceApi.getFarmer)
        .mockRejectedValueOnce(axiosError(503, 'Farmer lookup error'))
        .mockResolvedValueOnce({
          data: {
            farmer: {
              id: 'farmer-1',
              name: 'Ramesh Patil [DEMO]',
              createdAt: '2026-01-01T00:00:00.000Z',
              farmerProfile: { village: 'Niphad', district: 'Nashik', state: 'Maharashtra' },
            },
            rating: { avg: 4.8, count: 4 },
            reviews: [
              {
                id: 'rev-1',
                orderId: 'ord-1',
                reviewerId: 'buyer-1',
                farmerId: 'farmer-1',
                rating: 5,
                comment: 'Fresh produce and timely dispatch.',
                createdAt: '2026-12-01T00:00:00.000Z',
                reviewer: { id: 'buyer-1', name: 'Priya Traders [DEMO]' },
              },
            ],
            products: [makeProduct()],
          },
        } as never);

      renderWithRouter(<FarmerPublicPage />, {
        route: '/farmers/farmer-1',
        path: '/farmers/:id',
      });

      expect(await screen.findByText('Farmer lookup error')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Try again/i }));

      expect(await screen.findByRole('heading', { name: 'Ramesh Patil' })).toBeInTheDocument();
      expect(screen.getByText('Fresh Nashik Onions')).toBeInTheDocument();
      expect(screen.getByText(/Priya Traders/)).toBeInTheDocument();
      expect(screen.queryByText(/\[DEMO\]/)).not.toBeInTheDocument();
    });
  });

  describe('LocationForm', () => {
    it('pre-populates from initialLocation and validates paired coordinates before saving', async () => {
      const user = userEvent.setup();
      const onSaved = vi.fn();
      vi.mocked(authApi.updateLocation).mockResolvedValueOnce({ data: { ok: true } } as never);

      const { rerender } = render(
        <LocationForm
          initialLocation={{ state: 'Maharashtra', district: 'Nashik', latitude: 20.0, longitude: 73.78 }}
          onSaved={onSaved}
        />
      );

      const stateInput = screen.getByPlaceholderText('State') as HTMLInputElement;
      const districtInput = screen.getByPlaceholderText('District') as HTMLInputElement;
      const latInput = screen.getByPlaceholderText('Latitude (optional)') as HTMLInputElement;
      const lngInput = screen.getByPlaceholderText('Longitude (optional)') as HTMLInputElement;

      expect(stateInput.value).toBe('Maharashtra');
      expect(districtInput.value).toBe('Nashik');
      expect(latInput.value).toBe('20');
      expect(lngInput.value).toBe('73.78');

      rerender(
        <LocationForm
          initialLocation={{ state: 'Karnataka', district: 'Kolar', latitude: null, longitude: null }}
          onSaved={onSaved}
        />
      );

      expect(stateInput.value).toBe('Karnataka');
      expect(districtInput.value).toBe('Kolar');
      expect(latInput.value).toBe('');
      expect(lngInput.value).toBe('');

      await user.type(latInput, '13.13');
      await user.click(screen.getByRole('button', { name: 'Save location' }));

      expect(screen.getByText('Give both latitude and longitude, or neither.')).toBeInTheDocument();
      expect(authApi.updateLocation).not.toHaveBeenCalled();

      await user.type(lngInput, '78.13');
      await user.click(screen.getByRole('button', { name: 'Save location' }));

      await waitFor(() => {
        expect(authApi.updateLocation).toHaveBeenCalledWith({
          state: 'Karnataka',
          district: 'Kolar',
          latitude: 13.13,
          longitude: 78.13,
        });
      });
      expect(await screen.findByText('Location saved.')).toBeInTheDocument();
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
  });

  describe('PriceAlertControl and MyAlertsPanel', () => {
    it('PriceAlertControl validates input, creates & deletes alerts, and displays errors cleanly', async () => {
      const user = userEvent.setup();

      renderWithRouter(
        <PriceAlertControl commodityId="comm-1" commodityName="Onion" />,
        { withAuth: true }
      );
      expect(screen.getByRole('link', { name: /Sign in to set a price alert/i })).toHaveAttribute('href', '/login');

      const savedAlert = makePriceAlert({ id: 'alert-new', targetPrice: 2500 });
      vi.mocked(alertsApi.list)
        .mockResolvedValueOnce({ data: { data: [] } } as never)
        .mockResolvedValueOnce({ data: { data: [savedAlert] } } as never)
        .mockResolvedValueOnce({ data: { data: [] } } as never);
      vi.mocked(alertsApi.create)
        .mockRejectedValueOnce(axiosError(400, 'Alert limit reached'))
        .mockResolvedValueOnce({ data: { alert: savedAlert } } as never);
      vi.mocked(alertsApi.remove)
        .mockRejectedValueOnce(axiosError(500, 'Could not remove right now'))
        .mockResolvedValueOnce({ data: { success: true } } as never);

      renderWithRouter(
        <PriceAlertControl commodityId="comm-1" commodityName="Onion" />,
        { withAuth: true, user: makeUser() }
      );

      await user.click(screen.getByRole('button', { name: /Set price alert/i }));
      await user.click(screen.getByRole('button', { name: 'Save alert' }));
      expect(screen.getByText('Enter a positive price.')).toBeInTheDocument();

      await user.type(screen.getByPlaceholderText('₹ per quintal'), '2500');
      await user.click(screen.getByRole('button', { name: 'Save alert' }));
      expect(await screen.findByText('Alert limit reached')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Save alert' }));
      expect(await screen.findByText(/Alert saved\./i)).toBeInTheDocument();
      expect(screen.getByText(/≥ ₹2,500\/qtl/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Delete alert' }));
      expect(await screen.findByText('Could not remove right now')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Delete alert' }));
      await waitFor(() => {
        expect(screen.queryByText(/≥ ₹2,500\/qtl/)).not.toBeInTheDocument();
      });
    });

    it('MyAlertsPanel toggles, deletes, and handles API errors without unhandled rejections', async () => {
      const user = userEvent.setup();
      const activeAlert = makePriceAlert({
        id: 'alert-1',
        isActive: true,
        market: { id: 'mkt-1', name: 'Lasalgaon APMC' },
      });
      const pausedAlert = makePriceAlert({
        id: 'alert-1',
        isActive: false,
        market: { id: 'mkt-1', name: 'Lasalgaon APMC' },
      });
      const note = makeNotification();

      vi.mocked(alertsApi.list)
        .mockRejectedValueOnce(axiosError(500, 'Alerts load failed'))
        .mockResolvedValueOnce({ data: { data: [activeAlert] } } as never)
        .mockResolvedValueOnce({ data: { data: [pausedAlert] } } as never)
        .mockResolvedValueOnce({ data: { data: [] } } as never);
      vi.mocked(alertsApi.notifications).mockResolvedValue({ data: { data: [note] } } as never);

      const { unmount } = renderWithRouter(<MyAlertsPanel />);
      expect(await screen.findByText('Alerts load failed')).toBeInTheDocument();
      unmount();

      vi.mocked(alertsApi.setActive)
        .mockRejectedValueOnce(axiosError(500, 'Toggle failed'))
        .mockResolvedValueOnce({ data: { alert: pausedAlert } } as never);
      vi.mocked(alertsApi.remove)
        .mockRejectedValueOnce(axiosError(500, 'Delete failed'))
        .mockResolvedValueOnce({ data: { success: true } } as never);

      renderWithRouter(<MyAlertsPanel />);

      expect(await screen.findByText(/Onion @ Lasalgaon APMC ≥ ₹2,500\/qtl/)).toBeInTheDocument();
      expect(screen.getByText('Onion price alert triggered')).toBeInTheDocument();
      expect(screen.queryByText('DEMO')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Pause' }));
      expect(await screen.findByText('Toggle failed')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Pause' }));
      expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Delete alert' }));
      expect(await screen.findByText('Delete failed')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Delete alert' }));
      await waitFor(() => {
        expect(screen.getByText(/No alerts yet\./i)).toBeInTheDocument();
      });
    });

    it('renders Privacy Policy, Terms of Service, and Footer legal links cleanly', () => {
      const { unmount } = renderWithRouter(<PrivacyPolicyPage />, { route: '/privacy' });
      expect(screen.getByRole('heading', { name: 'KisanConnect Privacy Policy' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /How Google Sign-In works/i })).toBeInTheDocument();
      expect(screen.queryByText(/test-mode/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/evaluation/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/student project/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/disclaimer/i)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Read Terms of Service' })).toHaveAttribute('href', '/terms');
      unmount();

      const termsRender = renderWithRouter(<TermsOfServicePage />, { route: '/terms' });
      expect(screen.getByRole('heading', { name: 'KisanConnect Terms of Service' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /Checkout, payments, and refunds/i })).toBeInTheDocument();
      expect(screen.queryByText(/student project/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/unbuilt integrations/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/\[DEMO\]/i)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Read Privacy Policy' })).toHaveAttribute('href', '/privacy');
      termsRender.unmount();

      renderWithRouter(<Footer />);
      expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
      expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
      expect(screen.getByText(/KisanConnect\. All rights reserved\./i)).toBeInTheDocument();
      expect(screen.queryByText(/Student project/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Test-mode HMAC/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/are not built/i)).not.toBeInTheDocument();
    });
  });
});
