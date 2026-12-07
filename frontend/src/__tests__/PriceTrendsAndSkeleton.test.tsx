import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { apiClient } from '../api/client';
import PriceTrendsPage from '../pages/PriceTrendsPage';
import LoadingSkeleton from '../components/UI/LoadingSkeleton';
import { makeCommodity, makeMarketPrice } from '../test/fixtures';

vi.mock('../components/Charts/PriceTrendChart', () => ({
  default: ({ prices }: { prices: Array<{ id: string }> }) => (
    <div data-testid="price-trend-chart">Points: {prices.length}</div>
  ),
}));

describe('LoadingSkeleton shimmer variants & PriceTrendsPage 30d/60d/90d history', () => {
  let originalAdapter: typeof apiClient.defaults.adapter;

  beforeEach(() => {
    originalAdapter = apiClient.defaults.adapter;
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
  });

  it('renders shimmer skeleton variants without animate-pulse', () => {
    const types = ['chart', 'map', 'detail', 'list', 'dashboard', 'card', 'table', 'text'] as const;
    for (const t of types) {
      const { container, unmount } = render(<LoadingSkeleton type={t} rows={2} cols={3} />);
      expect(container.querySelector('.skeleton-shimmer')).toBeTruthy();
      expect(container.querySelector('.animate-pulse')).toBeNull();
      unmount();
    }
  });

  it('shows chart shimmer skeleton while loading and cleanly switches 90d -> 30d -> 60d without false error', async () => {
    const user = userEvent.setup();
    let resolve30d: ((value: AxiosResponse) => void) | null = null;
    const seenSignals: Array<AbortSignal | undefined> = [];

    const mockAdapter: AxiosAdapter = (config: InternalAxiosRequestConfig) => {
      if (config.url?.includes('/commodities')) {
        return Promise.resolve({
          data: { data: [makeCommodity({ name: 'Onion' })], pagination: { page: 1, limit: 200, total: 1, pages: 1 } },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        });
      }

      if (config.url?.includes('/prices/history')) {
        seenSignals.push(config.signal as AbortSignal | undefined);
        const fromStr = String(config.params?.from ?? '');
        const toStr = String(config.params?.to ?? '');
        const diffDays = Math.round((new Date(toStr).getTime() - new Date(fromStr).getTime()) / (24 * 60 * 60 * 1000));

        if (diffDays === 30) {
          return new Promise((resolve, reject) => {
            resolve30d = resolve;
            config.signal?.addEventListener?.('abort', () => {
              reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' }));
            });
          });
        }

        const count = diffDays === 60 ? 2 : 3;
        return Promise.resolve({
          data: {
            data: Array.from({ length: count }, (_, idx) =>
              makeMarketPrice({ id: `p-${diffDays}-${idx}`, modalPrice: 1200 + idx * 100 })
            ),
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        });
      }

      return Promise.reject(new Error(`Unexpected request: ${config.url}`));
    };

    apiClient.defaults.adapter = mockAdapter;

    render(
      <MemoryRouter initialEntries={['/price-trends?commodity=Onion']}>
        <PriceTrendsPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('price-trend-chart')).toHaveTextContent('Points: 3');

    // Click 30 days -> stays loading with chart shimmer skeleton while 30d request is pending
    await user.click(screen.getByRole('button', { name: '30 days' }));
    expect(screen.getByRole('status', { name: 'Loading chart data' })).toBeInTheDocument();

    // Immediately switch to 60 days while 30 days is in-flight -> aborts 30d safely without showing "Failed to load price history."
    await user.click(screen.getByRole('button', { name: '60 days' }));

    await waitFor(() => {
      expect(screen.getByTestId('price-trend-chart')).toHaveTextContent('Points: 2');
    });
    expect(screen.queryByText(/Failed to load price history/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Something went wrong/i)).not.toBeInTheDocument();
    expect(seenSignals[1]?.aborted).toBe(true);
    expect(resolve30d).not.toBeNull();
  });
});
