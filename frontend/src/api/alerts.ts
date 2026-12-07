import apiClient from './client';
import type { PriceAlert, Notification } from '../types';

export interface AlertPayload {
  commodityId: string;
  marketId?: string;
  targetPrice: number; // rupees per quintal (same unit as the mandi tables)
  condition: 'ABOVE' | 'BELOW';
}

export const alertsApi = {
  list: () => apiClient.get<{ data: PriceAlert[] }>('/alerts'),
  create: (data: AlertPayload) => apiClient.post<{ alert: PriceAlert }>('/alerts', data),
  setActive: (id: string, isActive: boolean) => apiClient.patch<{ alert: PriceAlert }>(`/alerts/${id}`, { isActive }),
  remove: (id: string) => apiClient.delete<{ success: boolean }>(`/alerts/${id}`),
  notifications: () => apiClient.get<{ data: Notification[]; unreadCount?: number }>('/alerts/notifications'),
};
