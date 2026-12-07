import apiClient from './client';

export const reviewsApi = {
  create: (data: { orderId: string; rating: number; comment?: string }) =>
    apiClient.post<{ review: unknown }>('/reviews', data),
};
