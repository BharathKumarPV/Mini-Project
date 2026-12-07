import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { apiClient } from '../api/client';
import { AuthProvider } from '../hooks/useAuth';
import Navbar from '../components/Layout/Navbar';
import MandiMapPage from '../pages/MandiMapPage';
import { makeMarket, makeUser } from '../test/fixtures';

vi.mock('leaflet', () => {
  const markerObj = { addTo: vi.fn(() => ({ bindPopup: vi.fn() })) };
  const mapObj = { setView: vi.fn(), remove: vi.fn() };
  mapObj.setView.mockReturnValue(mapObj);
  return {
    default: {
      map: vi.fn(() => mapObj),
      tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn(() => ({})),
      marker: vi.fn(() => markerObj),
    },
  };
});

function readAuthHeader(config: InternalAxiosRequestConfig): string | undefined {
  const headers = config.headers as unknown as {
    get?: (k: string) => unknown;
    Authorization?: unknown;
    authorization?: unknown;
  };
  const val =
    typeof headers?.get === 'function'
      ? headers.get('Authorization')
      : (headers?.Authorization ?? headers?.authorization);
  return typeof val === 'string' ? val : undefined;
}

describe('MarketMap navigation, request-time Authorization, 401 auth sync, and error mapping', () => {
  let originalAdapter: typeof apiClient.defaults.adapter;

  beforeEach(() => {
    originalAdapter = apiClient.defaults.adapter;
    localStorage.clear();
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    localStorage.clear();
  });

  it('carries valid Authorization header on initial load and across Market Map <-> Marketplace <-> Mandi Prices navigation', async () => {
    const user = userEvent.setup();
    const buyer = makeUser({ id: 'buyer-bharath', name: 'Bharath', role: 'BUYER' });
    localStorage.setItem('kisan_token', 'buyer-jwt-123');
    localStorage.setItem('kisan_user', JSON.stringify(buyer));

    const capturedAuthHeaders: Array<string | undefined> = [];
    const markets = [
      makeMarket({
        id: 'mkt-lasalgaon',
        name: 'Lasalgaon APMC',
        latitude: 20.145,
        longitude: 74.229,
      }),
    ];

    const mockAdapter: AxiosAdapter = async (config) => {
      if (config.url?.includes('/markets')) {
        capturedAuthHeaders.push(readAuthHeader(config));
        const res: AxiosResponse = {
          data: { data: markets, pagination: { page: 1, limit: 200, total: 1, totalPages: 1 } },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
        return res;
      }
      throw new Error(`Unexpected request: ${config.url}`);
    };
    apiClient.defaults.adapter = mockAdapter;

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/mandi-map']}>
          <Navbar />
          <Routes>
            <Route path="/mandi-map" element={<MandiMapPage />} />
            <Route path="/marketplace" element={<div>Marketplace Stub</div>} />
            <Route path="/mandi-prices" element={<div>Mandi Prices Stub</div>} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    expect(await screen.findByText('Lasalgaon APMC')).toBeInTheDocument();
    expect(screen.getAllByText('Bharath').length).toBeGreaterThan(0);

    // Market Map -> Marketplace -> back to Market Map
    await user.click(screen.getAllByRole('link', { name: /Marketplace/i })[0]);
    expect(await screen.findByText('Marketplace Stub')).toBeInTheDocument();

    await user.click(screen.getAllByRole('link', { name: /Market Map/i })[0]);
    expect(await screen.findByText('Lasalgaon APMC')).toBeInTheDocument();
    expect(screen.queryByText(/Something went wrong/i)).not.toBeInTheDocument();

    // Market Map -> Mandi Prices -> back to Market Map
    await user.click(screen.getAllByRole('link', { name: /Mandi Prices/i })[0]);
    expect(await screen.findByText('Mandi Prices Stub')).toBeInTheDocument();

    await user.click(screen.getAllByRole('link', { name: /Market Map/i })[0]);
    expect(await screen.findByText('Lasalgaon APMC')).toBeInTheDocument();
    expect(screen.queryByText(/No token provided/i)).not.toBeInTheDocument();

    expect(capturedAuthHeaders.length).toBeGreaterThanOrEqual(3);
    for (const authHeader of capturedAuthHeaders) {
      expect(authHeader).toBe('Bearer buyer-jwt-123');
    }
  });

  it('retries once when a newer session token is stored, and clears React AuthProvider state on confirmed 401', async () => {
    const buyer = makeUser({ id: 'buyer-bharath', name: 'Bharath', role: 'BUYER' });
    localStorage.setItem('kisan_token', 'stale-token-1');
    localStorage.setItem('kisan_user', JSON.stringify(buyer));

    let attempts = 0;
    const seenHeaders: Array<string | undefined> = [];

    const mockAdapter: AxiosAdapter = async (config) => {
      attempts += 1;
      const auth = readAuthHeader(config);
      seenHeaders.push(auth);

      if (config.url === '/markets' && attempts === 1) {
        // Simulate newer token appearing before retry
        localStorage.setItem('kisan_token', 'fresh-token-2');
        throw {
          response: { status: 401, data: { error: 'Invalid or expired token' } },
          config,
        };
      }

      if (config.url === '/markets') {
        return {
          data: { data: [makeMarket()], pagination: { page: 1, limit: 200, total: 1, totalPages: 1 } },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }

      if (config.url === '/orders/quote') {
        throw {
          response: { status: 401, data: { error: 'Invalid or inactive user' } },
          config,
        };
      }

      throw new Error(`Unexpected request: ${config.url}`);
    };
    apiClient.defaults.adapter = mockAdapter;

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/mandi-map']}>
          <Navbar />
          <Routes>
            <Route path="/mandi-map" element={<MandiMapPage />} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    expect(await screen.findByText('Lasalgaon APMC')).toBeInTheDocument();
    expect(seenHeaders).toEqual(['Bearer stale-token-1', 'Bearer fresh-token-2']);

    await expect(apiClient.post('/orders/quote', {})).rejects.toBeTruthy();

    await waitFor(() => {
      expect(localStorage.getItem('kisan_token')).toBeNull();
      expect(screen.queryByText('Bharath')).not.toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: /Sign in/i }).length).toBeGreaterThan(0);
    });
  });

  it('maps "No token provided" to "Please sign in again" with a Sign In link instead of "Something went wrong"', async () => {
    const mockAdapter: AxiosAdapter = async (config) => {
      throw {
        response: { status: 401, data: { error: 'No token provided' } },
        config,
      };
    };
    apiClient.defaults.adapter = mockAdapter;

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/mandi-map']}>
          <Routes>
            <Route path="/mandi-map" element={<MandiMapPage />} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    expect(await screen.findByText('Please sign in again')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Sign In/i })).toHaveAttribute('href', '/login');
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(screen.queryByText('No token provided')).not.toBeInTheDocument();
  });
});
