import { useEffect, useRef, useState } from 'react';

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
}

interface GoogleButtonOptions {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  width?: number;
  logo_alignment?: 'left' | 'center';
}

interface GoogleAccountsId {
  initialize: (config: GoogleIdConfiguration) => void;
  renderButton: (parent: HTMLElement, options: GoogleButtonOptions) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
let gisLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Sign-In requires a browser environment'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => {
        gisLoadPromise = null;
        reject(new Error('Failed to load Google Sign-In script'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Sign-In script'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
      <path
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
        fill="#4285F4"
      />
      <path
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
        fill="#34A853"
      />
      <path
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
        fill="#FBBC05"
      />
      <path
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
        fill="#EA4335"
      />
    </svg>
  );
}

interface GoogleSignInButtonProps {
  onCredential: (idToken: string) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
  clientId?: string;
}

const DEFAULT_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';

export default function GoogleSignInButton({
  onCredential,
  onError,
  disabled = false,
  clientId = DEFAULT_CLIENT_ID,
}: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onCredentialRef = useRef(onCredential);
  const onErrorRef = useRef(onError);
  const renderedWidthRef = useRef(0);
  const [scriptFailed, setScriptFailed] = useState(false);

  useEffect(() => {
    onCredentialRef.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    let observer: ResizeObserver | null = null;

    const renderGoogleButton = (gsi: GoogleAccountsId, host: HTMLDivElement) => {
      const available = Math.floor(host.clientWidth || 320);
      const nextWidth = Math.min(Math.max(available, 200), 400);
      if (Math.abs(nextWidth - renderedWidthRef.current) < 4 && host.childElementCount > 0) {
        return;
      }
      renderedWidthRef.current = nextWidth;
      host.innerHTML = '';
      gsi.renderButton(host, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        width: nextWidth,
        logo_alignment: 'center',
      });
    };

    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled) return;
        const gsi = window.google?.accounts?.id;
        const host = containerRef.current;
        if (!gsi || !host) {
          setScriptFailed(true);
          onErrorRef.current?.('Google Sign-In could not initialize in this browser.');
          return;
        }

        gsi.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (resp.credential) {
              onCredentialRef.current(resp.credential);
            } else {
              onErrorRef.current?.('Google Sign-In did not return a credential.');
            }
          },
          cancel_on_tap_outside: true,
        });

        renderedWidthRef.current = 0;
        renderGoogleButton(gsi, host);

        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => {
            if (!cancelled && containerRef.current) {
              renderGoogleButton(gsi, containerRef.current);
            }
          });
          observer.observe(host);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setScriptFailed(true);
        onErrorRef.current?.('Could not load Google Sign-In. Use email sign-in or check your network connection.');
      });

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [clientId]);

  if (!clientId || scriptFailed) {
    return (
      <div>
        <button
          type="button"
          disabled
          aria-disabled="true"
          data-testid="google-signin-fallback"
          className="w-full h-11 rounded-lg bg-white border border-[#171717]/[0.12] flex items-center justify-center gap-2.5 text-sm font-medium text-[#737373] cursor-not-allowed opacity-75"
        >
          <GoogleMark />
          <span>Continue with Google</span>
        </button>
        <p className="mt-2 text-xs text-[#737373] text-center">
          {scriptFailed
            ? 'Google Sign-In unavailable offline. Use email sign-in below.'
            : 'Configure VITE_GOOGLE_CLIENT_ID to enable Google sign-in'}
        </p>
      </div>
    );
  }

  return (
    <div
      className={`w-full min-h-[44px] overflow-hidden flex items-center justify-center transition-opacity duration-150 ${
        disabled ? 'pointer-events-none opacity-60' : ''
      }`}
      data-testid="google-signin-host"
    >
      <div ref={containerRef} className="w-full max-w-full flex justify-center" />
    </div>
  );
}
