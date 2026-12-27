import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAuthStore } from '../stores/auth';
import styles from './AuthPage.module.css';

interface AuthPageProps {
  mode: 'login' | 'signup';
}

export function AuthPage({ mode }: AuthPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = mode === 'login' ? 'Log in | Krikbuzz Live' : 'Create account | Krikbuzz Live';
    setError(null);
  }, [mode]);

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
      else setError('Could not connect to Krikbuzz. Try again.');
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
              ? 'Sign in to predict overs and join fan chat.'
              : 'Join Krikbuzz Live to lock in predictions and chat with fans.'}
          </p>
        </div>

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

          <button type="submit" className="btn btn-primary" disabled={busy}>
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
            <p className={styles.demoTitle}>Demo &amp; Testing Sandbox</p>
            <p className={styles.demoCopy}>
              Standard browsing displays live international cricket. Sign in with a test account to
              unlock simulated ball-by-ball rooms.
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
                <strong>Demo Tester</strong>
                <span>demo@krikbuzz.local</span>
              </button>
              <button
                type="button"
                className={styles.demoBtn}
                onClick={() => {
                  setEmail('admin@krikbuzz.local');
                  setPassword('change-me-admin-password-123');
                }}
              >
                <strong>Referee Admin</strong>
                <span>admin@krikbuzz.local</span>
              </button>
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
