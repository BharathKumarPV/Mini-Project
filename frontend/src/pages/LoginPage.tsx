import { useEffect, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Sprout } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { apiError } from '../api/client';
import GoogleSignInButton from '../components/Auth/GoogleSignInButton';
import { INDIAN_STATES, getDistrictSuggestions } from '../lib/states';

// Quick-login buttons exist for local demos only. Enable on a deployed demo with VITE_SHOW_DEMO_LOGINS=true.
const SHOW_DEMO_LOGINS = import.meta.env.DEV || import.meta.env.VITE_SHOW_DEMO_LOGINS === 'true';

interface OnboardingState {
  pendingToken: string;
  profile: {
    email: string;
    name: string;
    picture?: string;
  };
}

export default function LoginPage() {
  const { user, isAuthenticated, isLoading: authLoading, login, loginWithGoogle, completeGoogleSignIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string } })?.from?.pathname || '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  // Inline onboarding when a first-time Google user signs in
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const [role, setRole] = useState<'FARMER' | 'BUYER'>('BUYER');
  const [district, setDistrict] = useState('');
  const [stateName, setStateName] = useState('');
  const [village, setVillage] = useState('');
  const [companyName, setCompanyName] = useState('');

  useEffect(() => {
    if (!authLoading && isAuthenticated && user && !onboarding) {
      const destination =
        from !== '/' && from !== '/login'
          ? from
          : user.role === 'FARMER'
            ? '/farmer-dashboard'
            : user.role === 'ADMIN'
              ? '/admin'
              : '/buyer-dashboard';
      navigate(destination, { replace: true });
    }
  }, [authLoading, isAuthenticated, user, onboarding, from, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (err: unknown) {
      setError(apiError(err, 'Invalid email or password').message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleCredential = async (idToken: string) => {
    setError('');
    setIsLoading(true);
    try {
      const result = await loginWithGoogle(idToken);
      if (result.status === 'SIGNED_IN') {
        navigate(from, { replace: true });
      } else {
        setOnboarding({
          pendingToken: result.pendingToken,
          profile: result.profile,
        });
      }
    } catch (err: unknown) {
      setError(apiError(err, 'Google sign-in failed').message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onboarding) return;
    setError('');
    setIsLoading(true);
    try {
      const createdUser = await completeGoogleSignIn({
        pendingToken: onboarding.pendingToken,
        role,
        district: district.trim(),
        state: stateName,
        ...(role === 'FARMER' && village.trim() ? { village: village.trim() } : {}),
        ...(role === 'BUYER' && companyName.trim() ? { companyName: companyName.trim() } : {}),
      });
      const destination =
        from !== '/'
          ? from
          : createdUser.role === 'FARMER'
            ? '/farmer-dashboard'
            : '/buyer-dashboard';
      navigate(destination, { replace: true });
    } catch (err: unknown) {
      setError(apiError(err, 'Could not complete account setup').message);
    } finally {
      setIsLoading(false);
    }
  };

  const quickLogin = async (demoEmail: string, demoPassword: string) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setError('');
    setIsLoading(true);
    try {
      await login(demoEmail, demoPassword);
      navigate(from, { replace: true });
    } catch {
      setError('Demo login failed');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center bg-[#F8F9F7] px-4 py-12">
      <div className="w-full max-w-[420px] bg-white rounded-2xl border border-[#171717]/[0.08] p-6">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-9 h-9 rounded-lg bg-[#15803D] flex items-center justify-center mb-4">
            <Sprout className="w-[18px] h-[18px] text-white" strokeWidth={1.5} />
          </div>
          <h1 className="text-xl font-medium text-[#171717] tracking-[-0.01em]">
            {onboarding ? 'Complete your profile' : 'Sign in to KisanConnect'}
          </h1>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 bg-[#FEF2F2] border border-[#DC2626]/20 text-[#B91C1C] text-sm rounded-lg px-3 py-2.5 mb-4"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        )}

        {onboarding ? (
          <div className="space-y-4" data-testid="google-onboarding-panel">
            <button
              type="button"
              onClick={() => {
                setOnboarding(null);
                setError('');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] hover:text-[#171717] transition-colors duration-150"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
              <span>Use a different account</span>
            </button>

            <div className="rounded-lg bg-[#F8F9F7] border border-[#171717]/[0.08] px-3 py-2.5">
              <p className="text-sm font-medium text-[#171717]">{onboarding.profile.name}</p>
              <p className="text-xs text-[#525252]">{onboarding.profile.email}</p>
            </div>

            <form onSubmit={handleCompleteOnboarding} className="space-y-4">
              <div>
                <span className="block text-sm font-medium text-[#171717] mb-1.5">Account role</span>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F8F9F7] border border-[#171717]/[0.08] p-1">
                  {(['FARMER', 'BUYER'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRole(r)}
                      className={`h-9 rounded-md text-sm font-medium transition-colors duration-150 ${
                        role === r
                          ? 'bg-[#15803D] text-white'
                          : 'text-[#525252] hover:text-[#171717]'
                      }`}
                    >
                      {r === 'FARMER' ? 'Farmer' : 'Buyer'}
                    </button>
                  ))}
                </div>
              </div>

              {role === 'FARMER' ? (
                <div>
                  <label htmlFor="google-village" className="block text-sm font-medium text-[#171717] mb-1.5">
                    Village
                  </label>
                  <input
                    id="google-village"
                    type="text"
                    value={village}
                    onChange={(e) => setVillage(e.target.value)}
                    placeholder="Optional"
                    className="w-full h-11 px-3 rounded-lg bg-white border border-[#171717]/[0.12] text-sm text-[#171717] placeholder:text-[#737373] focus:outline-none focus:border-[#15803D] transition-colors duration-150"
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="google-company" className="block text-sm font-medium text-[#171717] mb-1.5">
                    Company name
                  </label>
                  <input
                    id="google-company"
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Optional"
                    className="w-full h-11 px-3 rounded-lg bg-white border border-[#171717]/[0.12] text-sm text-[#171717] placeholder:text-[#737373] focus:outline-none focus:border-[#15803D] transition-colors duration-150"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="google-district" className="block text-sm font-medium text-[#171717] mb-1.5">
                    District
                  </label>
                  <input
                    id="google-district"
                    list="kc-google-districts"
                    type="text"
                    required
                    minLength={2}
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="Pune"
                    className="w-full h-11 px-3 rounded-lg bg-white border border-[#171717]/[0.12] text-sm text-[#171717] placeholder:text-[#737373] focus:outline-none focus:border-[#15803D] transition-colors duration-150"
                  />
                  <datalist id="kc-google-districts">
                    {getDistrictSuggestions(stateName).map((d) => <option key={d} value={d} />)}
                  </datalist>
                </div>
                <div>
                  <label htmlFor="google-state" className="block text-sm font-medium text-[#171717] mb-1.5">
                    State
                  </label>
                  <select
                    id="google-state"
                    required
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg bg-white border border-[#171717]/[0.12] text-sm text-[#171717] focus:outline-none focus:border-[#15803D] transition-colors duration-150"
                  >
                    <option value="">Select</option>
                    {INDIAN_STATES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full h-11 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-sm font-medium transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Creating account...' : 'Complete sign in'}
              </button>
            </form>
          </div>
        ) : (
          <>
            <GoogleSignInButton
              onCredential={handleGoogleCredential}
              onError={setError}
              disabled={isLoading}
            />

            <div className="relative flex items-center my-5">
              <div className="flex-grow border-t border-[#171717]/[0.08]" />
              <span className="px-3 text-xs text-[#737373]">or sign in with email</span>
              <div className="flex-grow border-t border-[#171717]/[0.08]" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-sm font-medium text-[#171717] mb-1.5">
                  Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  className="w-full h-11 px-3 rounded-lg bg-white border border-[#171717]/[0.12] text-sm text-[#171717] placeholder:text-[#737373] focus:outline-none focus:border-[#15803D] transition-colors duration-150"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-sm font-medium text-[#171717] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="Enter your password"
                    className="w-full h-11 pl-3 pr-10 rounded-lg bg-white border border-[#171717]/[0.12] text-sm text-[#171717] placeholder:text-[#737373] focus:outline-none focus:border-[#15803D] transition-colors duration-150"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-[#737373] hover:text-[#171717] transition-colors duration-150"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.5} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.5} />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full h-11 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-sm font-medium transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Signing in...' : 'Sign in'}
              </button>
            </form>

            {SHOW_DEMO_LOGINS && (
              <div className="mt-5 pt-4 border-t border-[#171717]/[0.08]">
                <p className="text-xs text-[#737373] text-center mb-2">
                  Demo accounts (local development only)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: 'Admin', email: 'admin@kisanconnect.in', password: 'admin123' },
                    { label: 'Farmer', email: 'farmer@demo.in', password: 'farmer123' },
                    { label: 'Buyer', email: 'buyer@demo.in', password: 'buyer123' },
                  ].map(({ label, email: e, password: p }) => (
                    <button
                      key={label}
                      type="button"
                      disabled={isLoading}
                      onClick={() => quickLogin(e, p)}
                      className="h-9 text-xs px-2 rounded-lg border border-[#171717]/[0.12] hover:border-[#171717]/[0.24] text-[#525252] hover:text-[#171717] transition-colors duration-150 disabled:opacity-50"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="text-sm text-center text-[#525252] mt-6">
              New to KisanConnect?{' '}
              <Link to="/register" className="text-[#15803D] font-medium hover:underline">
                Create an account
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
