import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../api/auth';
import { ordersApi } from '../api/orders';
import CheckoutPanel from '../components/Marketplace/CheckoutPanel';
import ProductCard from '../components/Marketplace/ProductCard';
import OrdersPanel from '../components/Orders/OrdersPanel';
import {
  axiosError,
  makeOrder,
  makeProduct,
  makeQuoteResponse,
  makeUser,
} from '../test/fixtures';
import { renderWithRouter } from '../test/render';

vi.mock('../api/orders', () => ({
  ordersApi: {
    list: vi.fn(),
    get: vi.fn(),
    quote: vi.fn(),
    create: vi.fn(),
    updateStatus: vi.fn(),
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

describe('Marketplace & Orders: ProductCard, CheckoutPanel, OrdersPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  describe('ProductCard', () => {
    it('displays named farmer without [DEMO] suffix and shows price/kg for non-KG units', () => {
      const product = makeProduct({
        unit: 'Quintal',
        price: 2400,
        pricePerKg: 24,
        quantity: 5,
        quantityKg: 500,
        isDemo: true,
        farmer: { id: 'f-1', name: 'Ramesh Patil [DEMO]' },
      });

      renderWithRouter(<ProductCard product={product} />);

      expect(screen.queryByText('DEMO')).not.toBeInTheDocument();
      expect(screen.queryByText(/\[DEMO\]/)).not.toBeInTheDocument();
      const img = screen.getByRole('img', { name: /Fresh Nashik Onions/i });
      expect(img).toHaveAttribute(
        'src',
        expect.stringContaining('/images/produce/'),
      );
      expect(img).not.toHaveAttribute('loading', 'lazy');
      expect(screen.getByText('₹2,400')).toBeInTheDocument();
      expect(screen.getByText('/Quintal')).toBeInTheDocument();
      expect(screen.getByText('≈ ₹24/kg')).toBeInTheDocument();
      expect(screen.getByText('Ramesh Patil')).toBeInTheDocument();
      expect(screen.queryByText(/Direct farm listing/i)).not.toBeInTheDocument();
    });

    it('renders farmer fallback label when farmer is missing and omits redundant price/kg for KG unit', () => {
      const product = makeProduct({
        unit: 'KG',
        price: 28,
        pricePerKg: 28,
        farmer: undefined,
      });

      renderWithRouter(<ProductCard product={product} />);

      expect(screen.getByText('Direct farm listing')).toBeInTheDocument();
      expect(screen.getByText('₹28')).toBeInTheDocument();
      expect(screen.getByText('/KG')).toBeInTheDocument();
      expect(screen.queryByText(/≈ ₹28\/kg/)).not.toBeInTheDocument();
    });
  });

  describe('CheckoutPanel', () => {
    it('validates quantity bounds, fetches landed quote, and confirms order', async () => {
      const user = userEvent.setup();
      const product = makeProduct({ quantity: 500, quantityKg: 500, unit: 'KG' });
      vi.mocked(ordersApi.quote).mockResolvedValueOnce({ data: makeQuoteResponse() } as never);
      vi.mocked(ordersApi.create).mockResolvedValueOnce({
        data: { order: makeOrder({ id: 'ord-ok', fulfilment: 'BATCH' }) },
      } as never);

      renderWithRouter(<CheckoutPanel product={product} />);

      const qtyInput = screen.getByPlaceholderText('e.g. 5 or 2.5');
      const quoteBtn = screen.getByRole('button', { name: /Show landed price/i });
      expect(quoteBtn).toBeDisabled();

      await user.type(qtyInput, '0');
      expect(quoteBtn).toBeDisabled();

      await user.clear(qtyInput);
      await user.type(qtyInput, '600');
      expect(quoteBtn).toBeDisabled();

      await user.clear(qtyInput);
      await user.type(qtyInput, '20');
      expect(quoteBtn).toBeEnabled();

      await user.click(quoteBtn);

      await waitFor(() => {
        expect(ordersApi.quote).toHaveBeenCalledWith({
          productId: 'prod-1',
          quantity: 20,
          unit: 'KG',
          fulfilment: 'BATCH',
          lastMile: 'DOORSTEP',
          referencePricePerKg: undefined,
        });
      });

      expect(await screen.findByText('All-in price is at or below the local reference.')).toBeInTheDocument();
      expect(screen.getByText('Farm price')).toBeInTheDocument();
      expect(screen.getByText('Transport (your share)')).toBeInTheDocument();
      expect(screen.getByText('All-in total')).toBeInTheDocument();
      expect(screen.getByText('₹689.72')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Confirm order · ₹689\.72/i }));

      await waitFor(() => {
        expect(ordersApi.create).toHaveBeenCalledTimes(1);
      });
      expect(await screen.findByText(/Order placed\. Waiting for the farmer to accept\./i)).toBeInTheDocument();
    });

    it('shows inline location prompt on LOCATION_UNKNOWN, saves location, and retries quote', async () => {
      const user = userEvent.setup();
      const product = makeProduct({ quantity: 500, quantityKg: 500, unit: 'KG' });

      vi.mocked(ordersApi.quote)
        .mockRejectedValueOnce(axiosError(422, 'Delivery location is required.', 'LOCATION_UNKNOWN'))
        .mockResolvedValueOnce({ data: makeQuoteResponse() } as never);
      vi.mocked(authApi.updateLocation).mockResolvedValueOnce({ data: { ok: true, token: 'synced-loc-jwt' } } as never);

      renderWithRouter(<CheckoutPanel product={product} />);
      expect(screen.queryByText(/configurable assumptions/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/HMAC-verified test gateway/i)).not.toBeInTheDocument();

      await user.type(screen.getByPlaceholderText('e.g. 5 or 2.5'), '20');
      await user.click(screen.getByRole('button', { name: /Show landed price/i }));

      expect(await screen.findByText('Delivery location is required.')).toBeInTheDocument();
      expect(screen.getByText('We need your delivery location to price transport.')).toBeInTheDocument();

      await user.type(screen.getByPlaceholderText('State (e.g. Maharashtra)'), 'Maharashtra');
      await user.type(screen.getByPlaceholderText('District (e.g. Pune)'), 'Pune');
      await user.click(screen.getByRole('button', { name: 'Save and continue' }));

      await waitFor(() => {
        expect(authApi.updateLocation).toHaveBeenCalledWith({
          state: 'Maharashtra',
          district: 'Pune',
        });
      });
      await waitFor(() => {
        expect(localStorage.getItem('kisan_token')).toBe('synced-loc-jwt');
        expect(ordersApi.quote).toHaveBeenCalledTimes(2);
      });
      expect(await screen.findByText('All-in price is at or below the local reference.')).toBeInTheDocument();
    });

    it('reuses the exact same Idempotency-Key across automatic 503 retry and manual retry', async () => {
      const user = userEvent.setup();
      const product = makeProduct({ quantity: 500, quantityKg: 500, unit: 'KG' });

      vi.mocked(ordersApi.quote).mockResolvedValueOnce({ data: makeQuoteResponse() } as never);
      vi.mocked(ordersApi.create)
        .mockRejectedValueOnce(axiosError(503, 'Service busy, retry', 'BUSY_RETRY'))
        .mockRejectedValueOnce(axiosError(503, 'Still busy, please retry', 'BUSY_RETRY'))
        .mockResolvedValueOnce({
          data: { order: makeOrder({ id: 'ord-retried', fulfilment: 'BATCH' }) },
        } as never);

      renderWithRouter(<CheckoutPanel product={product} />);

      await user.type(screen.getByPlaceholderText('e.g. 5 or 2.5'), '20');
      await user.click(screen.getByRole('button', { name: /Show landed price/i }));

      const confirmBtn = await screen.findByRole('button', { name: /Confirm order · ₹689\.72/i });
      await user.click(confirmBtn);

      await waitFor(() => {
        expect(ordersApi.create).toHaveBeenCalledTimes(2);
      });
      expect(await screen.findByText('Still busy, please retry')).toBeInTheDocument();

      const key1 = vi.mocked(ordersApi.create).mock.calls[0]?.[1];
      const key2 = vi.mocked(ordersApi.create).mock.calls[1]?.[1];
      expect(key1).toBeTruthy();
      expect(key2).toBe(key1);

      await user.click(screen.getByRole('button', { name: /Confirm order · ₹689\.72/i }));

      await waitFor(() => {
        expect(ordersApi.create).toHaveBeenCalledTimes(3);
      });
      const key3 = vi.mocked(ordersApi.create).mock.calls[2]?.[1];
      expect(key3).toBe(key1);
      expect(await screen.findByText(/Order placed\. Waiting for the farmer to accept\./i)).toBeInTheDocument();
    });

    it('lets buyers confirm seamlessly without a blocking checkbox when quote is above wholesale benchmark', async () => {
      const user = userEvent.setup();
      const product = makeProduct({ quantity: 500, quantityKg: 500, unit: 'KG' });
      const highQuote = makeQuoteResponse();
      highQuote.landed.decision = 'DO_NOT_AUTO_CONFIRM';
      highQuote.landed.pctVsReference = 28;
      vi.mocked(ordersApi.quote).mockResolvedValueOnce({ data: highQuote } as never);
      vi.mocked(ordersApi.create).mockResolvedValueOnce({
        data: { order: makeOrder({ id: 'ord-high', fulfilment: 'BATCH' }) },
      } as never);

      renderWithRouter(<CheckoutPanel product={product} />);
      await user.type(screen.getByPlaceholderText('e.g. 5 or 2.5'), '10');
      await user.click(screen.getByRole('button', { name: /Show landed price/i }));

      const confirmBtn = await screen.findByRole('button', { name: /Confirm order · ₹689\.72/i });
      expect(screen.queryByRole('button', { name: /Proceed anyway/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/ASSUMPTIONS, not measured values/i)).not.toBeInTheDocument();

      await user.click(confirmBtn);
      await waitFor(() => {
        expect(ordersApi.create).toHaveBeenCalledWith(
          expect.objectContaining({ acknowledgeAboveReference: true }),
          expect.any(String),
        );
      });
    });
  });

  describe('OrdersPanel', () => {
    it('shows ErrorState on list failure and loads orders on retry', async () => {
      const user = userEvent.setup();
      vi.mocked(ordersApi.list)
        .mockRejectedValueOnce(axiosError(500, 'Orders service unavailable'))
        .mockResolvedValueOnce({
          data: { data: [makeOrder({ isDemo: true, decision: 'DO_NOT_AUTO_CONFIRM' })] },
        } as never);

      renderWithRouter(<OrdersPanel />, {
        withAuth: true,
        user: makeUser({ id: 'buyer-1', role: 'BUYER' }),
      });

      expect(await screen.findByText('Orders service unavailable')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Try again/i }));

      expect(await screen.findByText('Fresh Nashik Onions')).toBeInTheDocument();
      expect(screen.queryByText('Sample')).not.toBeInTheDocument();
      expect(screen.queryByText(/proceed anyway/i)).not.toBeInTheDocument();
      expect(screen.getByText('PENDING')).toBeInTheDocument();
      expect(screen.getByText(/Batch OPEN: 120\/200 kg/)).toBeInTheDocument();
    });

    it('runs farmer status transition action and renders inline error on failure', async () => {
      const user = userEvent.setup();
      const onChanged = vi.fn();
      const pendingOrder = makeOrder({ id: 'order-12345678', status: 'PENDING' });
      const acceptedOrder = makeOrder({ id: 'order-12345678', status: 'ACCEPTED' });

      vi.mocked(ordersApi.list)
        .mockResolvedValueOnce({ data: { data: [pendingOrder] } } as never)
        .mockResolvedValueOnce({ data: { data: [acceptedOrder] } } as never);
      vi.mocked(ordersApi.updateStatus)
        .mockRejectedValueOnce(axiosError(409, 'Order was already updated'))
        .mockResolvedValueOnce({ data: { order: acceptedOrder } } as never);

      renderWithRouter(<OrdersPanel onChanged={onChanged} />, {
        withAuth: true,
        user: makeUser({ id: 'farmer-1', role: 'FARMER' }),
      });

      const acceptBtn = await screen.findByRole('button', { name: 'Accept' });
      await user.click(acceptBtn);

      expect(await screen.findByText('Order was already updated')).toBeInTheDocument();
      expect(onChanged).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Accept' }));

      await waitFor(() => {
        expect(ordersApi.updateStatus).toHaveBeenNthCalledWith(2, 'order-12345678', 'ACCEPTED');
      });
      await waitFor(() => {
        expect(onChanged).toHaveBeenCalledTimes(1);
      });
      expect(await screen.findByText('ACCEPTED')).toBeInTheDocument();
    });

    it('hides internal TEST_GATEWAY label on expanded order payment details', async () => {
      const user = userEvent.setup();
      const paidOrder = makeOrder({
        id: 'ord-paid-1',
        status: 'ACCEPTED',
        paymentStatus: 'PAID',
        latestPayment: {
          id: 'pay-1',
          orderId: 'ord-paid-1',
          provider: 'TEST_GATEWAY',
          gatewayOrderId: 'kc_ord_1',
          gatewayPaymentId: 'kc_pay_1',
          amountPaise: 68972,
          currency: 'INR',
          method: 'UPI',
          status: 'CAPTURED',
          failureReason: null,
          refundId: null,
          refundedPaise: null,
          refundedAt: null,
          paidAt: '2026-12-01T09:00:00.000Z',
          createdAt: '2026-12-01T09:00:00.000Z',
          updatedAt: '2026-12-01T09:00:00.000Z',
        },
      });
      vi.mocked(ordersApi.list).mockResolvedValueOnce({ data: { data: [paidOrder] } } as never);
      vi.mocked(ordersApi.get).mockResolvedValueOnce({ data: { order: paidOrder } } as never);

      renderWithRouter(<OrdersPanel />, {
        withAuth: true,
        user: makeUser({ id: 'buyer-1', role: 'BUYER' }),
      });

      const expandBtn = await screen.findByRole('button', { name: /Fresh Nashik Onions/i });
      await user.click(expandBtn);

      expect(await screen.findByText(/Payment: CAPTURED via UPI/i)).toBeInTheDocument();
      expect(screen.queryByText(/TEST_GATEWAY/i)).not.toBeInTheDocument();
    });
  });
});
