import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { stubGoogleEnv } = vi.hoisted(() => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-google-client-id');
  return { stubGoogleEnv: true };
});

import { authApi } from '../api/auth';
import GoogleSignInButton from '../components/Auth/GoogleSignInButton';
import ProtectedRoute from '../components/Auth/ProtectedRoute';
import LoginPage from '../pages/LoginPage';
import RegisterPage from '../pages/RegisterPage';
import { axiosError, makeUser } from '../test/fixtures';
import { renderWithRouter } from '../test/render';

function LocationDisplay() {
  const location = useLocation();
  const fromPath = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
  return (
    <div data-testid="location-display">
      <span data-testid="location-pathname">{location.pathname}</span>
      {fromPath && <span data-testid="location-from">{fromPath}</span>}
    </div>
  );
}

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

describe('Auth flow: GoogleSignInButton, LoginPage, RegisterPage, ProtectedRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    delete window.google;
    document.head.innerHTML = '';
    expect(stubGoogleEnv).toBe(true);
  });

  describe('GoogleSignInButton', () => {
    it('renders disabled fallback when clientId is unconfigured', () => {
      render(<GoogleSignInButton clientId="" onCredential={vi.fn()} />);

      const fallback = screen.getByTestId('google-signin-fallback');
      expect(fallback).toBeDisabled();
      expect(fallback).toHaveTextContent('Continue with Google');
      expect(screen.getByText('Configure VITE_GOOGLE_CLIENT_ID to enable Google sign-in')).toBeInTheDocument();
    });

    it('renders offline fallback and invokes onError when GIS script fails to load', async () => {
      const onError = vi.fn();
      render(<GoogleSignInButton clientId="client-abc" onCredential={vi.fn()} onError={onError} />);

      const script = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
      expect(script).not.toBeNull();

      act(() => {
        script?.dispatchEvent(new Event('error'));
      });

      await waitFor(() => {
        expect(screen.getByTestId('google-signin-fallback')).toBeInTheDocument();
      });
      expect(screen.getByText('Google Sign-In unavailable offline. Use email sign-in below.')).toBeInTheDocument();
      expect(onError).toHaveBeenCalledWith(
        'Could not load Google Sign-In. Use email sign-in or check your network connection.'
      );
    });

    it('initializes GIS, renders button, and forwards credential or missing-credential error', async () => {
      let capturedCallback: ((resp: { credential?: string }) => void) | undefined;
      const initialize = vi.fn((cfg: { callback: (resp: { credential?: string }) => void }) => {
        capturedCallback = cfg.callback;
      });
      const renderButton = vi.fn((host: HTMLElement) => {
        const btn = document.createElement('button');
        btn.textContent = 'Google Rendered';
        host.appendChild(btn);
      });
      window.google = { accounts: { id: { initialize, renderButton } } };

      const onCredential = vi.fn();
      const onError = vi.fn();
      render(<GoogleSignInButton clientId="client-abc" onCredential={onCredential} onError={onError} />);

      await waitFor(() => {
        expect(initialize).toHaveBeenCalledTimes(1);
      });
      expect(renderButton).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('google-signin-host')).toBeInTheDocument();

      act(() => {
        capturedCallback?.({ credential: 'valid-id-token' });
      });
      expect(onCredential).toHaveBeenCalledWith('valid-id-token');

      act(() => {
        capturedCallback?.({});
      });
      expect(onError).toHaveBeenCalledWith('Google Sign-In did not return a credential.');
    });
  });

  describe('LoginPage', () => {
    it('toggles password visibility between masked and plain text', async () => {
      const user = userEvent.setup();
      window.google = { accounts: { id: { initialize: vi.fn(), renderButton: vi.fn() } } };

      renderWithRouter(<LoginPage />, { route: '/login', path: '/login', withAuth: true });

      const passwordInput = screen.getByLabelText('Password');
      expect(passwordInput).toHaveAttribute('type', 'password');

      await user.click(screen.getByRole('button', { name: 'Show password' }));
      expect(passwordInput).toHaveAttribute('type', 'text');

      await user.click(screen.getByRole('button', { name: 'Hide password' }));
      expect(passwordInput).toHaveAttribute('type', 'password');
    });

    it('submits trimmed email and password, persists auth, and navigates on success', async () => {
      const user = userEvent.setup();
      window.google = { accounts: { id: { initialize: vi.fn(), renderButton: vi.fn() } } };
      const signedInUser = makeUser({ id: 'u-login', email: 'buyer@demo.in', role: 'BUYER' });
      vi.mocked(authApi.login).mockResolvedValueOnce({
        data: { user: signedInUser, token: 'jwt-login-1' },
      } as never);

      renderWithRouter(<LoginPage />, {
        route: '/login',
        path: '/login',
        withAuth: true,
        extraRoutes: [{ path: '/', element: <LocationDisplay /> }],
      });

      await user.type(screen.getByLabelText('Email'), '  buyer@demo.in  ');
      await user.type(screen.getByLabelText('Password'), 'buyer123');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));

      await waitFor(() => {
        expect(authApi.login).toHaveBeenCalledWith('buyer@demo.in', 'buyer123');
      });
      await waitFor(() => {
        expect(screen.getByTestId('location-pathname')).toHaveTextContent('/');
      });
      expect(localStorage.getItem('kisan_token')).toBe('jwt-login-1');
    });

    it('shows API error alert when email login fails', async () => {
      const user = userEvent.setup();
      window.google = { accounts: { id: { initialize: vi.fn(), renderButton: vi.fn() } } };
      vi.mocked(authApi.login).mockRejectedValueOnce(axiosError(401, 'Invalid credentials'));

      renderWithRouter(<LoginPage />, { route: '/login', path: '/login', withAuth: true });

      await user.type(screen.getByLabelText('Email'), 'bad@demo.in');
      await user.type(screen.getByLabelText('Password'), 'wrongpass');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
    });

    it('completes Google onboarding flow for first-time Google user and navigates to role dashboard', async () => {
      const user = userEvent.setup();
      let gsiCallback: ((resp: { credential?: string }) => void) | undefined;
      window.google = {
        accounts: {
          id: {
            initialize: vi.fn((cfg: { callback: (resp: { credential?: string }) => void }) => {
              gsiCallback = cfg.callback;
            }),
            renderButton: vi.fn(),
          },
        },
      };

      vi.mocked(authApi.googleSignIn).mockResolvedValueOnce({
        data: {
          status: 'NEEDS_ONBOARDING',
          pendingToken: 'pending-tok-99',
          profile: { email: 'newfarmer@gmail.com', name: 'Kisan New' },
        },
      } as never);

      const createdFarmer = makeUser({ id: 'u-google-1', name: 'Kisan New', role: 'FARMER' });
      vi.mocked(authApi.googleComplete).mockResolvedValueOnce({
        data: { user: createdFarmer, token: 'jwt-google-1' },
      } as never);

      renderWithRouter(<LoginPage />, {
        route: '/login',
        path: '/login',
        withAuth: true,
        extraRoutes: [{ path: '/farmer-dashboard', element: <LocationDisplay /> }],
      });

      await waitFor(() => {
        expect(gsiCallback).toBeDefined();
      });

      await act(async () => {
        gsiCallback?.({ credential: 'google-id-token-1' });
      });

      const panel = await screen.findByTestId('google-onboarding-panel');
      expect(within(panel).getByText('Kisan New')).toBeInTheDocument();
      expect(within(panel).getByText('newfarmer@gmail.com')).toBeInTheDocument();

      await user.click(within(panel).getByRole('button', { name: 'Farmer' }));
      await user.type(within(panel).getByLabelText('Village'), 'Niphad');
      await user.type(within(panel).getByLabelText('District'), 'Nashik');
      await user.selectOptions(within(panel).getByLabelText('State'), 'Maharashtra');
      await user.click(within(panel).getByRole('button', { name: 'Complete sign in' }));

      await waitFor(() => {
        expect(authApi.googleComplete).toHaveBeenCalledWith({
          pendingToken: 'pending-tok-99',
          role: 'FARMER',
          district: 'Nashik',
          state: 'Maharashtra',
          village: 'Niphad',
        });
      });
      await waitFor(() => {
        expect(screen.getByTestId('location-pathname')).toHaveTextContent('/farmer-dashboard');
      });
      expect(localStorage.getItem('kisan_token')).toBe('jwt-google-1');
    });
  });

  describe('RegisterPage', () => {
    it('shows validation errors on empty submission and password mismatch', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RegisterPage />, { route: '/register', path: '/register', withAuth: true });

      await user.click(screen.getByRole('button', { name: 'Create Account' }));

      expect(screen.getByText('Name is required')).toBeInTheDocument();
      expect(screen.getByText('Valid email is required')).toBeInTheDocument();
      expect(screen.getByText('Password must be at least 6 characters')).toBeInTheDocument();
      expect(screen.getByText('District is required')).toBeInTheDocument();
      expect(screen.getByText('State is required')).toBeInTheDocument();
      expect(authApi.register).not.toHaveBeenCalled();

      const emailContainer = screen.getByText('Email *').closest('div');
      const passContainer = screen.getByText('Password *').closest('div');
      const confirmContainer = screen.getByText('Confirm Password *').closest('div');
      expect(emailContainer).not.toBeNull();
      expect(passContainer).not.toBeNull();
      expect(confirmContainer).not.toBeNull();

      const emailInput = emailContainer?.querySelector('input');
      const passInput = passContainer?.querySelector('input');
      const confirmInput = confirmContainer?.querySelector('input');
      if (!emailInput || !passInput || !confirmInput) throw new Error('Expected register inputs');

      await user.type(emailInput, 'notanemail');
      await user.type(passInput, 'secret123');
      await user.type(confirmInput, 'different');

      const form = screen.getByRole('button', { name: 'Create Account' }).closest('form');
      if (!form) throw new Error('Expected form');
      fireEvent.submit(form);

      expect(screen.getByText('Valid email is required')).toBeInTheDocument();
      expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    });

    it('toggles role fields between Farmer and Buyer and submits registration', async () => {
      const user = userEvent.setup();
      const buyerUser = makeUser({ id: 'u-reg-1', role: 'BUYER', name: 'Meera Traders' });
      vi.mocked(authApi.register).mockResolvedValueOnce({
        data: { user: buyerUser, token: 'jwt-reg-1' },
      } as never);

      renderWithRouter(<RegisterPage />, {
        route: '/register',
        path: '/register',
        withAuth: true,
        extraRoutes: [{ path: '/buyer-dashboard', element: <LocationDisplay /> }],
      });

      expect(screen.getByText('Village')).toBeInTheDocument();
      expect(screen.queryByText('Company Name')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Buyer/i }));
      expect(screen.getByText('Company Name')).toBeInTheDocument();
      expect(screen.queryByText('Village')).not.toBeInTheDocument();

      const fieldInput = (labelText: string) => {
        const input = screen.getByText(labelText).closest('div')?.querySelector('input');
        if (!input) throw new Error(`Missing input for ${labelText}`);
        return input;
      };

      await user.type(fieldInput('Full Name *'), 'Meera Traders');
      await user.type(fieldInput('Email *'), 'meera@traders.in');
      await user.type(fieldInput('Company Name'), 'Meera Foods Pvt Ltd');
      await user.type(fieldInput('District *'), 'Pune');
      await user.selectOptions(screen.getByRole('combobox'), 'Maharashtra');
      await user.type(fieldInput('Password *'), 'secret123');
      await user.type(fieldInput('Confirm Password *'), 'secret123');

      await user.click(screen.getByRole('button', { name: 'Create Account' }));

      await waitFor(() => {
        expect(authApi.register).toHaveBeenCalledWith({
          name: 'Meera Traders',
          email: 'meera@traders.in',
          mobile: undefined,
          password: 'secret123',
          role: 'BUYER',
          district: 'Pune',
          state: 'Maharashtra',
          companyName: 'Meera Foods Pvt Ltd',
        });
      });
      await waitFor(() => {
        expect(screen.getByTestId('location-pathname')).toHaveTextContent('/buyer-dashboard');
      });
    });
  });

  describe('ProtectedRoute', () => {
    it('redirects unauthenticated users to /login with original location state', () => {
      renderWithRouter(
        <ProtectedRoute>
          <div>Private Dashboard</div>
        </ProtectedRoute>,
        {
          route: '/buyer-dashboard',
          path: '/buyer-dashboard',
          withAuth: true,
          extraRoutes: [{ path: '/login', element: <LocationDisplay /> }],
        }
      );

      expect(screen.queryByText('Private Dashboard')).not.toBeInTheDocument();
      expect(screen.getByTestId('location-pathname')).toHaveTextContent('/login');
      expect(screen.getByTestId('location-from')).toHaveTextContent('/buyer-dashboard');
    });

    it('redirects authenticated user with disallowed role to /', () => {
      renderWithRouter(
        <ProtectedRoute roles={['FARMER']}>
          <div>Farmer Only</div>
        </ProtectedRoute>,
        {
          route: '/farmer-dashboard',
          path: '/farmer-dashboard',
          withAuth: true,
          user: makeUser({ role: 'BUYER' }),
          extraRoutes: [{ path: '/', element: <LocationDisplay /> }],
        }
      );

      expect(screen.queryByText('Farmer Only')).not.toBeInTheDocument();
      expect(screen.getByTestId('location-pathname')).toHaveTextContent('/');
    });

    it('renders children when authenticated user matches allowed role', () => {
      renderWithRouter(
        <ProtectedRoute roles={['FARMER']}>
          <div>Farmer Only</div>
        </ProtectedRoute>,
        {
          route: '/farmer-dashboard',
          path: '/farmer-dashboard',
          withAuth: true,
          user: makeUser({ role: 'FARMER' }),
        }
      );

      expect(screen.getByText('Farmer Only')).toBeInTheDocument();
    });
  });
});
