import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { useAuthStore } from '../stores/auth';
import styles from './AuthPage.module.css';

interface AuthPageProps {
  mode: 'login' | 'signup';
}

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    ux_mode?: 'popup' | 'redirect';
    itp_support?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill';
      width?: number;
    },
  ) => void;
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

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In'));
    document.head.appendChild(script);
  });
}

export function AuthPage({ mode }: AuthPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providersQuery = useQuery({
    queryKey: ['auth-providers'],
    queryFn: api.authProviders,
    staleTime: 5 * 60_000,
  });

  const googleClientId = providersQuery.data?.googleClientId ?? null;

  useEffect(() => {
    document.title = mode === 'login' ? 'Log in | Krikbuzz Live' : 'Create account | Krikbuzz Live';
    setError(null);
  }, [mode]);

  useEffect(() => {
    if (!googleClientId || !googleBtnRef.current) return;
    let cancelled = false;
    const container = googleBtnRef.current;

    void loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !window.google?.accounts?.id || !container) return;
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        container.innerHTML = '';
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          ux_mode: 'popup',
          itp_support: true,
          callback: async (response) => {
            if (!response.credential) {
              setError('Google sign-in did not return a valid token. Try again.');
              return;
            }
            setGoogleBusy(true);
            setError(null);
            try {
              const res = await api.googleAuth(response.credential);
              setSession(res.token, res.user);
              navigate(location.state?.from || '/');
            } catch (err) {
              if (err instanceof ApiError) setError(err.message);
              else setError('Could not complete Google sign-in. Try again.');
            } finally {
              setGoogleBusy(false);
            }
          },
        });
        window.google.accounts.id.renderButton(container, {
          type: 'standard',
          theme: isDark ? 'filled_black' : 'outline',
          size: 'large',
          text: mode === 'login' ? 'continue_with' : 'signup_with',
          shape: 'rectangular',
          width: Math.min(360, Math.max(260, container.clientWidth || 320)),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setError('Could not load Google Sign-In script. Use email login below.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [googleClientId, mode, navigate, location.state, setSession]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'signup' && name.trim().length < 1) {
      setError('Enter your name.');
      return;
    }
    if (!email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email.trim(), password)
          : await api.signup(email.trim(), password, name.trim());
      setSession(res.token, res.user);
      navigate(location.state?.from || '/');
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main-content" className={styles.page}>
      <div className={styles.poster} aria-hidden="true">
        <img src={mode === 'login' ? '/heatwave.webp' : '/monsoon.webp'} alt="" />
      </div>
      <section className={`panel ${styles.card}`}>
        <div>
          <p className="kicker">Krikbuzz Live</p>
          <h1 className={styles.title}>{mode === 'login' ? 'Log in' : 'Create account'}</h1>
          <p className={styles.subtitle}>
            {mode === 'login'
              ? 'Sign in to join fan chat or open the practice match rooms.'
              : 'Create an account to join live fan chat and match rooms.'}
          </p>
        </div>

        {googleClientId && (
          <div className={styles.googleBlock}>
            <div
              ref={googleBtnRef}
              className={styles.googleMount}
              aria-busy={googleBusy}
            />
            {googleBusy && (
              <p className={styles.googleStatus} role="status">
                Signing in with Google...
              </p>
            )}
            <div className={styles.orDivider} aria-hidden="true">
              <span>or continue with email</span>
            </div>
          </div>
        )}

        <form className={styles.form} onSubmit={handleSubmit} noValidate>
          {mode === 'signup' && (
            <div className="field">
              <label htmlFor="auth-name">Name</label>
              <input
                id="auth-name"
                className="input"
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your Name"
                maxLength={40}
                required
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              className="input"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email@example.com"
              required
            />
          </div>

          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              className="input"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              minLength={8}
              required
            />
          </div>

          {error && (
            <div className="alert-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={busy || googleBusy}>
            {busy
              ? mode === 'login'
                ? 'Logging in...'
                : 'Creating account...'
              : mode === 'login'
                ? 'Log in'
                : 'Create my account'}
          </button>
        </form>

        {mode === 'login' && (
          <div className={styles.demoBox}>
            <p className={styles.demoTitle}>Test Account</p>
            <p className={styles.demoCopy}>
              You can follow live cricket without signing in. Use the demo fan login below to try
              over predictions, fan chat, and the practice match rooms.
            </p>
            <div className={styles.demoActions}>
              <button
                type="button"
                className={styles.demoBtn}
                onClick={() => {
                  setEmail('demo@krikbuzz.local');
                  setPassword('demo-test-1234');
                }}
              >
                <strong>Demo Fan</strong>
                <span>demo@krikbuzz.local</span>
              </button>
              {typeof window !== 'undefined' &&
                ['localhost', '127.0.0.1'].includes(window.location.hostname) && (
                  <button
                    type="button"
                    className={styles.demoBtn}
                    onClick={() => {
                      setEmail('admin@krikbuzz.local');
                      setPassword('change-me-admin-password-123');
                    }}
                  >
                    <strong>Local Referee Admin</strong>
                    <span>admin@krikbuzz.local</span>
                  </button>
                )}
            </div>
          </div>
        )}

        <p className={styles.footer}>
          {mode === 'login' ? (
            <>
              New here?{' '}
              <Link state={location.state} to="/signup">
                Create my account
              </Link>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <Link state={location.state} to="/login">
                Log in
              </Link>
            </>
          )}
        </p>
      </section>
    </main>
  );
}
