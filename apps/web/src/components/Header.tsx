import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../stores/auth';
import { useMatchStore } from '../stores/match';
import { isPushSupported, subscribeWicketAlerts, unsubscribeWicketAlerts } from '../lib/push';
import { BellIcon, MoonIcon, SunIcon } from './Icons';
import styles from './Header.module.css';

interface HeaderProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  matchId?: string;
}

export function Header({ theme, onToggleTheme, matchId }: HeaderProps) {
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);
  const connectionStatus = useMatchStore((s) => s.connectionStatus);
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

  const statusText =
    connectionStatus === 'live'
      ? 'Live'
      : connectionStatus === 'reconnecting'
        ? 'Reconnecting'
        : connectionStatus === 'offline'
          ? 'Offline'
          : 'Connecting';

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <div className={styles.brandGroup}>
          <Link to="/" className={styles.wordmark}>
            Krikbuzz Live
          </Link>
          {matchId && (
            <>
              <span
                className={`${styles.status} ${connectionStatus === 'live' ? styles.statusLive : ''}`}
                aria-label={`Connection status: ${statusText}`}
              >
                <span
                  className={`${styles.statusDot} ${
                    connectionStatus === 'live'
                      ? styles.statusDotLive
                      : connectionStatus === 'offline'
                        ? styles.statusDotOffline
                        : ''
                  }`}
                  aria-hidden="true"
                />
                {statusText}
              </span>
              {watching > 0 && (
                <span className={`${styles.watching} tabular`}>{watching} watching</span>
              )}
            </>
          )}
        </div>

        <nav className={styles.nav} aria-label="Main navigation">
          {canPush && (
            <button
              type="button"
              className={`${styles.iconBtn} ${alertsOn ? styles.iconBtnActive : ''}`}
              onClick={handlePushToggle}
              disabled={pushBusy}
              aria-label={alertsOn ? 'Turn off wicket push alerts' : 'Turn on wicket push alerts'}
              aria-pressed={alertsOn}
              title={pushNote ?? (alertsOn ? 'Wicket alerts on' : 'Wicket alerts off')}
            >
              <BellIcon active={alertsOn} />
            </button>
          )}
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          >
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>

          {user?.role === 'admin' && (
            <Link to="/admin" className={styles.navLink}>
              Admin
            </Link>
          )}

          {user ? (
            <button
              type="button"
              className={styles.navLink}
              onClick={() => {
                clearSession();
                navigate('/');
              }}
              aria-label={`Log out ${user.name}`}
            >
              Log out
            </button>
          ) : (
            <Link to="/login" className={styles.navLink}>
              Log in
            </Link>
          )}
        </nav>
      </div>
      {pushNote && (
        <div className="sr-only" role="status" aria-live="polite">
          {pushNote}
        </div>
      )}
    </header>
  );
}
