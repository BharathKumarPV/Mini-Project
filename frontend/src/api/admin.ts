import apiClient from './client';
import type { Decision, Fulfilment, OrderStatus } from '../types';

export interface AdminOverview {
  thresholdPct: number;
  orderStatusCounts: Partial<Record<OrderStatus, number>>;
  batchSummary: Record<string, { count: number; totalKg: number }>;
  batches: Array<{
    id: string; status: string; totalKg: number; minKg: number; cutoffAt: string; clusterLabel?: string | null;
    transportTotalPaise?: number | null; trucks?: number | null; distanceKm?: number | null;
    commodity?: { name: string }; farmer?: { name: string }; _count?: { orders: number };
  }>;
  ordersAboveThreshold: Array<{
    id: string; status: OrderStatus; pctVsReference: number | null; decision: Decision | null;
    acknowledgedAboveReference: boolean; totalPaise: number | null; createdAt: string; fulfilment: Fulfilment;
    buyer?: { name: string }; farmer?: { name: string };
    items?: Array<{ quantityKg: number | null; product?: { title: string } }>;
  }>;
}

export const adminApi = {
  stats: () => apiClient.get('/admin/stats'),
  overview: () => apiClient.get<AdminOverview>('/admin/overview'),
  lockBatch: (id: string) => apiClient.post(`/admin/batches/${id}/lock`),
  setBatchStatus: (id: string, status: 'DISPATCHED' | 'DELIVERED') => apiClient.post(`/admin/batches/${id}/status`, { status }),
  users: (params?: Record<string, string | number>) => apiClient.get('/admin/users', { params }),
  updateUser: (id: string, data: Record<string, unknown>) => apiClient.patch(`/admin/users/${id}`, data),
  triggerSync: (states?: string[]) => apiClient.post('/admin/sync', { states }),
  syncStatus: () => apiClient.get('/admin/sync/status'),
  syncLogs: (params?: Record<string, string | number>) => apiClient.get('/admin/sync/logs', { params }),
};
