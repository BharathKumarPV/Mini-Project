import apiClient from './client';
import type { User } from '../types';

export interface LoginResponse {
  user: User;
  token: string;
}

export type GoogleSignInResponse =
  | {
      status: 'SIGNED_IN';
      user: User;
      token: string;
    }
  | {
      status: 'NEEDS_ONBOARDING';
      pendingToken: string;
      profile: {
        email: string;
        name: string;
        picture?: string;
      };
    };

export interface GoogleCompletePayload {
  pendingToken: string;
  role: 'FARMER' | 'BUYER';
  district: string;
  state: string;
  village?: string;
  companyName?: string;
  mobile?: string;
}

export interface RegisterPayload {
  name: string;
  email: string;
  mobile?: string;
  password: string;
  role: 'FARMER' | 'BUYER';
  district?: string;
  state?: string;
  village?: string;
  companyName?: string;
}

export const authApi = {
  login: (email: string, password: string) =>
    apiClient.post<LoginResponse>('/auth/login', { email, password }),

  googleSignIn: (idToken: string) =>
    apiClient.post<GoogleSignInResponse>('/auth/google', { idToken }),

  googleComplete: (payload: GoogleCompletePayload) =>
    apiClient.post<LoginResponse>('/auth/google/complete', payload),

  register: (payload: RegisterPayload) =>
    apiClient.post<LoginResponse>('/auth/register', payload),

  /** Set district/state (and optional coordinates). Used for distance, batching and local reference prices. */
  updateLocation: (data: { state: string; district: string; village?: string; latitude?: number; longitude?: number }) =>
    apiClient.patch<{ profile: unknown; token?: string }>('/auth/location', data),

  me: () => apiClient.get<{ user: User }>('/auth/me'),
};
