import { AlertCircle, LogIn, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';

interface ErrorStateProps {
  message?: string;
  onRetry?: () => void;
}

export default function ErrorState({
  message = 'Something went wrong. Please try again.',
  onRetry,
}: ErrorStateProps) {
  const isAuthError =
    message.trim().toLowerCase() === 'please sign in again' ||
    message.trim().toLowerCase() === 'no token provided';
  const heading = isAuthError ? 'Please sign in again' : 'Something went wrong';
  const body = isAuthError ? 'Your session is missing or has expired. Sign in to continue.' : message;

  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="w-14 h-14 bg-red-50 rounded-full flex items-center justify-center mb-4">
        <AlertCircle className="w-7 h-7 text-red-500" />
      </div>
      <h3 className="text-base font-semibold text-gray-700 mb-1">{heading}</h3>
      <p className="text-sm text-gray-500 max-w-sm">{body}</p>
      {(isAuthError || onRetry) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          {isAuthError && (
            <Link to="/login" className="btn-primary text-sm inline-flex items-center gap-1.5">
              <LogIn className="w-4 h-4" />
              Sign In
            </Link>
          )}
          {onRetry && (
            <button onClick={onRetry} className="btn-secondary text-sm">
              <RefreshCw className="w-4 h-4" />
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
