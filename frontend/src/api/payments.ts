import apiClient from './client';
import type { OrderPaymentStatus, PaymentMethod, PaymentSummary } from '../types';

export interface GatewayPublicConfig {
  provider: 'TEST_GATEWAY' | 'RAZORPAY';
  mode: 'test' | 'live';
  keyId: string;
  currency: string;
  methods: PaymentMethod[];
}

export const paymentsApi = {
  config: () => apiClient.get<GatewayPublicConfig>('/payments/config'),

  getForOrder: (orderId: string) =>
    apiClient.get<{
      orderId: string;
      orderStatus: string;
      amountPaise: number;
      paymentStatus: OrderPaymentStatus;
      latestPayment: PaymentSummary | null;
      payments: PaymentSummary[];
    }>(`/payments/order/${orderId}`),

  initiate: (orderId: string, data: { method?: PaymentMethod }, idempotencyKey?: string) =>
    apiClient.post<{
      payment: PaymentSummary;
      gateway: GatewayPublicConfig;
      idempotent: boolean;
    }>(
      `/payments/orders/${orderId}/initiate`,
      data,
      idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined
    ),

  simulate: (
    paymentId: string,
    data: { method: PaymentMethod; vpa?: string; bankCode?: string; cardLast4?: string }
  ) =>
    apiClient.post<{
      paymentId: string;
      gatewayOrderId: string;
      gatewayPaymentId: string;
      signature: string;
      method: PaymentMethod;
    }>(`/payments/${paymentId}/simulate`, data),

  verify: (data: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
    method?: PaymentMethod;
  }) =>
    apiClient.post<{
      payment: PaymentSummary;
      paymentStatus: OrderPaymentStatus;
      idempotent: boolean;
    }>('/payments/verify', data),

  fail: (paymentId: string, data: { reason?: string; method?: PaymentMethod }) =>
    apiClient.post<{
      payment: PaymentSummary;
      paymentStatus: OrderPaymentStatus;
      idempotent: boolean;
    }>(`/payments/${paymentId}/fail`, data),
};
