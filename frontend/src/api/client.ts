import axios from 'axios';

// Production builds default to a same-origin /api (see DEPLOY.md). Local dev falls back to the Express dev server.
// Override either with VITE_API_URL.
const API_URL =
  import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:3000/api');

export const apiClient = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
});

// KNOWN RISK: the JWT is kept in localStorage, so any XSS bug could read it. See README "Known limitations".
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('kisan_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle 401 globally
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('kisan_token');
      localStorage.removeItem('kisan_user');
      // Don't redirect here — let components handle it
    }
    return Promise.reject(error);
  }
);

/** Pull `{ error, code, ...extra }` out of an axios error without `any`. */
export function apiError(err: unknown, fallback = 'Something went wrong.') {
  const r = (err as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
  return {
    status: r?.status,
    message: (r?.data?.error as string | undefined) ?? fallback,
    code: r?.data?.code as string | undefined,
    data: r?.data,
  };
}

export default apiClient;
