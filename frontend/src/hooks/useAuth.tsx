import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { authApi, type GoogleCompletePayload, type GoogleSignInResponse } from '../api/auth';
import type { User } from '../types';

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<GoogleSignInResponse>;
  completeGoogleSignIn: (payload: GoogleCompletePayload) => Promise<User>;
  setAuth: (user: User, token: string) => void;
  updateToken: (nextToken: string) => void;
  logout: () => void;
  isLoading: boolean;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

import { AUTH_CLEARED_EVENT } from '../api/client';

function readStoredSession(): { token: string; user: User } | null {
  const savedToken = localStorage.getItem('kisan_token')?.trim();
  const savedUser = localStorage.getItem('kisan_user');
  if (!savedToken || savedToken === 'null' || savedToken === 'undefined' || !savedUser) {
    if (savedToken || savedUser) {
      localStorage.removeItem('kisan_token');
      localStorage.removeItem('kisan_user');
    }
    return null;
  }
  try {
    return { token: savedToken, user: JSON.parse(savedUser) as User };
  } catch {
    localStorage.removeItem('kisan_token');
    localStorage.removeItem('kisan_user');
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const syncFromStorage = () => {
      const session = readStoredSession();
      setToken(session?.token ?? null);
      setUser(session?.user ?? null);
    };

    syncFromStorage();
    setIsLoading(false);

    const handleAuthCleared = () => {
      setToken(null);
      setUser(null);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === 'kisan_token' || event.key === 'kisan_user') {
        syncFromStorage();
      }
    };

    window.addEventListener(AUTH_CLEARED_EVENT, handleAuthCleared);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(AUTH_CLEARED_EVENT, handleAuthCleared);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const setAuth = (nextUser: User, nextToken: string) => {
    setUser(nextUser);
    setToken(nextToken);
    localStorage.setItem('kisan_token', nextToken);
    localStorage.setItem('kisan_user', JSON.stringify(nextUser));
  };

  const updateToken = (nextToken: string) => {
    setToken(nextToken);
    localStorage.setItem('kisan_token', nextToken);
  };

  const login = async (email: string, password: string) => {
    const { data } = await authApi.login(email, password);
    setAuth(data.user, data.token);
  };

  const loginWithGoogle = async (idToken: string): Promise<GoogleSignInResponse> => {
    const { data } = await authApi.googleSignIn(idToken);
    if (data.status === 'SIGNED_IN') {
      setAuth(data.user, data.token);
    }
    return data;
  };

  const completeGoogleSignIn = async (payload: GoogleCompletePayload): Promise<User> => {
    const { data } = await authApi.googleComplete(payload);
    setAuth(data.user, data.token);
    return data.user;
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    localStorage.removeItem('kisan_token');
    localStorage.removeItem('kisan_user');
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        login,
        loginWithGoogle,
        completeGoogleSignIn,
        setAuth,
        updateToken,
        logout,
        isLoading,
        isAuthenticated: !!user,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useOptionalAuth() {
  return useContext(AuthContext);
}
