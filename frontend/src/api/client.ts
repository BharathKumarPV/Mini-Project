import axios from 'axios';

// Production builds default to a same-origin /api (see DEPLOY.md). Local dev falls back to the Express dev server.
// Override either with VITE_API_URL.
const API_URL =
  import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:3000/api');

export const apiClient = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
});

export const AUTH_CLEARED_EVENT = 'kisan:auth-cleared';

function getStoredToken(): string | null {
  const token = localStorage.getItem('kisan_token');
  if (!token) return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') {
    localStorage.removeItem('kisan_token');
    return null;
  }
  return trimmed;
}

function getHeaderValue(headers: unknown, name: string): string {
  if (!headers || typeof headers !== 'object') return '';
  const maybeHeaders = headers as { get?: (key: string) => unknown } & Record<string, unknown>;
  const val =
    typeof maybeHeaders.get === 'function'
      ? maybeHeaders.get(name)
      : (maybeHeaders[name] ?? maybeHeaders[name.toLowerCase()]);
  return typeof val === 'string' ? val : '';
}

function extractBearerToken(authHeader: string): string | null {
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

// KNOWN RISK: the JWT is kept in localStorage, so any XSS bug could read it. See README "Known limitations".
apiClient.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  } else if (config.headers) {
    delete config.headers.Authorization;
  }
  return config;
});

// Handle 401 globally: retry once if a newer session token appeared, otherwise clear storage & notify React auth state
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const originalConfig = error.config as
        | (typeof error.config & { _retry?: boolean; headers?: Record<string, unknown>; url?: string })
        | undefined;
      const sentToken = extractBearerToken(getHeaderValue(originalConfig?.headers, 'Authorization'));
      const latestToken = getStoredToken();
      const requestUrl = String(originalConfig?.url ?? '');

      if (
        originalConfig &&
        !originalConfig._retry &&
        !requestUrl.includes('/auth/') &&
        latestToken &&
        latestToken !== sentToken
      ) {
        originalConfig._retry = true;
        originalConfig.headers = originalConfig.headers ?? {};
        originalConfig.headers.Authorization = `Bearer ${latestToken}`;
        return apiClient(originalConfig);
      }

      localStorage.removeItem('kisan_token');
      localStorage.removeItem('kisan_user');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(AUTH_CLEARED_EVENT));
      }
      // Don't redirect here — let components handle it
    }
    return Promise.reject(error);
  }
);

export function formatApiErrorMessage(rawMessage: string | undefined, fallback = 'Something went wrong.'): string {
  if (!rawMessage) return fallback;
  if (rawMessage.trim().toLowerCase() === 'no token provided') {
    return 'Please sign in again';
  }
  return rawMessage;
}

/** Pull `{ error, code, ...extra }` out of an axios error without `any`. */
export function apiError(err: unknown, fallback = 'Something went wrong.') {
  const r = (err as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
  const rawMessage = r?.data?.error as string | undefined;
  return {
    status: r?.status,
    message: formatApiErrorMessage(rawMessage, fallback),
    code: r?.data?.code as string | undefined,
    data: r?.data,
  };
}

export default apiClient;
