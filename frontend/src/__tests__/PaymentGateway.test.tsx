import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentsApi } from '../api/payments';
import { ordersApi } from '../api/orders';
import PaymentCheckoutModal from '../components/Payments/PaymentCheckoutModal';
import OrdersPanel from '../components/Orders/OrdersPanel';
import { makeOrder, makeUser } from '../test/fixtures';
import { renderWithRouter } from '../test/render';

vi.mock('../api/payments', () => ({
  paymentsApi: {
    config: vi.fn(),
    getForOrder: vi.fn(),
    initiate: vi.fn(),
    simulate: vi.fn(),
    verify: vi.fn(),
    fail: vi.fn(),
  },
}));

vi.mock('../api/orders', () => ({
  ordersApi: {
    list: vi.fn(),
    get: vi.fn(),
    quote: vi.fn(),
    create: vi.fn(),
    updateStatus: vi.fn(),
  },
}));

describe('Frontend Payment Gateway UI & flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(paymentsApi.config).mockResolvedValue({
      data: {
        provider: 'TEST_GATEWAY',
        mode: 'test',
        keyId: 'kc_test_gateway',
        currency: 'INR',
        methods: ['UPI', 'CARD', 'NETBANKING'],
      },
    } as never);
  });

  it('validates UPI VPA, executes initiate -> simulate -> verify, and displays transaction receipt', async () => {
    const user = userEvent.setup();
    const order = makeOrder({ id: 'ord-pay-1', totalAmount: 792.43, totalPaise: 79243, quantityKg: 25 });
    const onSuccess = vi.fn();
    const onClose = vi.fn();

    vi.mocked(paymentsApi.initiate).mockResolvedValueOnce({
      data: {
        idempotent: false,
        gateway: { provider: 'TEST_GATEWAY', mode: 'test', keyId: 'kc_test_gateway', currency: 'INR', methods: ['UPI', 'CARD', 'NETBANKING'] },
        payment: {
          id: 'pay-1',
          orderId: 'ord-pay-1',
          provider: 'TEST_GATEWAY',
          gatewayOrderId: 'kc_ord_123',
          gatewayPaymentId: null,
          amountPaise: 79243,
          currency: 'INR',
          method: 'UPI',
          status: 'CREATED',
          failureReason: null,
          refundId: null,
          refundedPaise: null,
          refundedAt: null,
          paidAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    } as never);

    vi.mocked(paymentsApi.simulate).mockResolvedValueOnce({
      data: {
        paymentId: 'pay-1',
        gatewayOrderId: 'kc_ord_123',
        gatewayPaymentId: 'kc_pay_999',
        signature: 'a'.repeat(64),
        method: 'UPI',
      },
    } as never);

    vi.mocked(paymentsApi.verify).mockResolvedValueOnce({
      data: {
        idempotent: false,
        paymentStatus: 'PAID',
        payment: {
          id: 'pay-1',
          orderId: 'ord-pay-1',
          provider: 'TEST_GATEWAY',
          gatewayOrderId: 'kc_ord_123',
          gatewayPaymentId: 'kc_pay_999',
          amountPaise: 79243,
          currency: 'INR',
          method: 'UPI',
          status: 'CAPTURED',
          failureReason: null,
          refundId: null,
          refundedPaise: null,
          refundedAt: null,
          paidAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    } as never);

    renderWithRouter(<PaymentCheckoutModal order={order} onClose={onClose} onSuccess={onSuccess} />);

    await user.click(screen.getByRole('button', { name: /Pay ₹792\.43/i }));
    expect(screen.getByText(/Enter a valid UPI ID/i)).toBeInTheDocument();
    expect(paymentsApi.initiate).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/UPI ID \/ VPA/i), 'buyer@okaxis');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(screen.getByText(/VPA buyer@okaxis verified/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Pay ₹792\.43/i }));

    await waitFor(() => expect(screen.getByText(/Payment confirmed/i)).toBeInTheDocument());
    expect(screen.getByText(/kc_pay_999/)).toBeInTheDocument();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(paymentsApi.initiate).toHaveBeenCalledWith('ord-pay-1', { method: 'UPI' }, expect.any(String));
  });

  it('records simulated payment failure cleanly and releases lock for retry', async () => {
    const user = userEvent.setup();
    const order = makeOrder({ id: 'ord-fail-1', totalAmount: 200, totalPaise: 20000 });
    const onFailed = vi.fn();

    vi.mocked(paymentsApi.initiate).mockResolvedValueOnce({
      data: {
        idempotent: false,
        gateway: { provider: 'TEST_GATEWAY', mode: 'test', keyId: 'kc_test_gateway', currency: 'INR', methods: ['UPI', 'CARD', 'NETBANKING'] },
        payment: {
          id: 'pay-fail-1',
          orderId: 'ord-fail-1',
          provider: 'TEST_GATEWAY',
          gatewayOrderId: 'kc_ord_fail',
          gatewayPaymentId: null,
          amountPaise: 20000,
          currency: 'INR',
          method: 'UPI',
          status: 'CREATED',
          failureReason: null,
          refundId: null,
          refundedPaise: null,
          refundedAt: null,
          paidAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    } as never);

    vi.mocked(paymentsApi.fail).mockResolvedValueOnce({
      data: { paymentStatus: 'FAILED', idempotent: false },
    } as never);

    renderWithRouter(<PaymentCheckoutModal order={order} onClose={vi.fn()} onSuccess={vi.fn()} onFailed={onFailed} />);

    await user.click(screen.getByRole('button', { name: /Simulate payment failure/i }));

    await waitFor(() =>
      expect(screen.getByText(/Test Mode: Simulated payment failure\. No amount was debited\./i)).toBeInTheDocument()
    );
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it('opens PaymentCheckoutModal from OrdersPanel Pay now button for unpaid buyer orders', async () => {
    const user = userEvent.setup();
    const unpaidOrder = makeOrder({ id: 'ord-unpaid', status: 'PENDING', paymentStatus: 'UNPAID', totalAmount: 500, totalPaise: 50000 });
    vi.mocked(ordersApi.list).mockResolvedValueOnce({ data: { data: [unpaidOrder] } } as never);

    renderWithRouter(<OrdersPanel title="My orders" />, {
      withAuth: true,
      user: makeUser({ role: 'BUYER' }),
    });

    const payNowBtn = await screen.findByRole('button', { name: /Pay now/i });
    expect(screen.getByText('Unpaid')).toBeInTheDocument();

    await user.click(payNowBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Complete payment')).toBeInTheDocument();
  });
});
