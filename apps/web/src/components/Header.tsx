import { useEffect, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/auth';
import { useMatchStore } from '../stores/match';
import { isPushSupported, subscribeWicketAlerts, unsubscribeWicketAlerts } from '../lib/push';
import { BellIcon, MicIcon, MoonIcon, SunIcon } from './Icons';
import styles from './Header.module.css';

const SECTIONS = [
  ['match', 'Match', 'M6 4h4m4 0h4M6 7v14m6-14v14m6-14v14'],
  ['predict', 'Predictions', 'M21 12a9 9 0 1 1-9-9 M16 12a4 4 0 1 1-4-4 M12 12l9-9m0 0v4m0-4h-4'],
  ['chat', 'Fan chat', 'M6 18l-3 3V6q0-3 3-3h12q3 0 3 3v9q0 3-3 3Z M8 11h.1m4 0h.1m4 0h.1'],
  ['ask', 'Ask Krikbuzz', ''],
] as const;
interface HeaderProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  matchId?: string;
}

export function Header({ theme, onToggleTheme, matchId }: HeaderProps) {
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);
  const location = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [location]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        !event.target.closest('#account-menu,[aria-controls="account-menu"]')
      )
        setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const path = matchId ? location.pathname : '/';
  const view = new URLSearchParams(location.search).get('view') ?? 'match';
  const watching = useMatchStore((s) => s.watching);
  const navigate = useNavigate();

  const [alertsOn, setAlertsOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const canPush = Boolean(matchId && isPushSupported());

  useEffect(() => {
    if (!canPush) return;
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setAlertsOn(Boolean(sub)))
      .catch(() => {});
  }, [canPush]);

  const handlePushToggle = async () => {
    if (!matchId || pushBusy) return;
    setPushBusy(true);
    setPushNote(null);
    try {
      if (!(await navigator.serviceWorker.getRegistration())) {
        setPushNote(
          'Wicket alerts require the installed service worker. Try the production build.',
        );
        return;
      }
      if (alertsOn) {
        await unsubscribeWicketAlerts();
        setAlertsOn(false);
        setPushNote('Wicket alerts turned off');
      } else {
        const ok = await subscribeWicketAlerts(matchId);
        setAlertsOn(ok);
        setPushNote(ok ? 'Wicket alerts enabled' : 'Push alerts are not configured on this server');
      }
    } catch {
      setPushNote('Could not update wicket alerts');
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link to="/" className={styles.wordmark}>
          <img width="39" height="39" alt="" src="/icon-192.svg" />
          Krikbuzz <em>LIVE</em>
        </Link>
        <nav className={styles.links} aria-label="Main navigation">
          <Link
            aria-current={
              view === 'match' && (matchId || location.pathname === '/matches') ? 'page' : undefined
            }
            to="/matches"
          >
            Matches
          </Link>
          {SECTIONS.slice(1).map(([key, label]) => (
            <Link
              key={key}
              to={path + '?view=' + key}
              aria-current={view === key ? 'page' : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className={styles.actions}>
          {canPush && (
            <button
              className={styles.iconBtn}
              onClick={handlePushToggle}
              disabled={pushBusy}
              aria-label={alertsOn ? 'Turn off wicket push alerts' : 'Turn on wicket push alerts'}
              aria-pressed={alertsOn}
              title="Wicket alerts"
            >
              <BellIcon active={alertsOn} />
            </button>
          )}
          <button
            aria-label="Menu"
            aria-expanded={open}
            aria-controls="account-menu"
            className={styles.menuButton}
            onClick={() => setOpen(!open)}
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d={open ? 'M4 4L20 20M4 20L20 4' : 'M3 5H21M3 12H21M3 19H21'} />
            </svg>
          </button>
          <div
            id="account-menu"
            className={styles.account}
            data-open={open}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
            }}
          >
            <Link className={styles.mobileOnly} to="/matches">
              All matches
            </Link>
            {matchId && watching > 0 && (
              <span className={styles.mobileOnly}>{watching} watching</span>
            )}
            <button
              type="button"
              className={styles.iconBtn}
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
              <span className={styles.mobileOnly}>{theme === 'dark' ? 'Light' : 'Dark'} theme</span>
            </button>
            {user?.role === 'admin' && <Link to="/admin">Admin</Link>}
            {user ? (
              <button
                className="btn btn-primary"
                onClick={() => {
                  clearSession();
                  navigate('/');
                }}
                aria-label={'Log out ' + user.name}
              >
                Log out
              </button>
            ) : (
              <Link to="/login" className="btn btn-primary">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </div>
      {pushNote && (
        <button role="status" className={styles.note} onClick={() => setPushNote(null)}>
          {pushNote} ×
        </button>
      )}
      {matchId && (
        <nav aria-label="Match navigation" className={styles.dock}>
          {SECTIONS.map(([key, label, d]) => (
            <Link
              key={key}
              aria-current={key === view ? 'page' : undefined}
              to={path + (key === 'match' ? '' : '?view=' + key)}
            >
              {key === 'ask' ? (
                <MicIcon />
              ) : (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={d} />
                </svg>
              )}
              {key === 'ask' ? 'Ask' : key === 'predict' ? 'Predict' : label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
