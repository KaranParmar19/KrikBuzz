import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../stores/auth';
import { useMatchStore } from '../stores/match';
import { api } from '../lib/api';
import { isDemoAccount, useWatchedLiveId } from '../lib/watchedMatch';
import { isPushSupported, subscribeWicketAlerts, unsubscribeWicketAlerts } from '../lib/push';
import { BellIcon, MicIcon } from './Icons';
import { GlideNavbar, type GlideNavItem } from './GlideNavbar';
import styles from './Header.module.css';

function StumpsIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 4h4m4 0h4M6 7v14m6-14v14m6-14v14" />
    </svg>
  );
}

function TargetIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12a9 9 0 1 1-9-9" />
      <path d="M16 12a4 4 0 1 1-4-4" />
      <path d="M12 12l9-9m0 0v4m0-4h-4" />
    </svg>
  );
}

function DemoLabIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 3h6M10 3v6l-4.5 7.8A2 2 0 0 0 7.2 20h9.6a2 2 0 0 0 1.7-3.2L14 9V3" />
      <path d="M8 15h8" />
    </svg>
  );
}

function ChatBubbleIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 18l-3 3V6q0-3 3-3h12q3 0 3 3v9q0 3-3 3Z" />
      <path d="M8 11h.1m4 0h.1m4 0h.1" />
    </svg>
  );
}

function LivePulseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
      <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13" />
    </svg>
  );
}

function RefereeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6l7-3Z" />
      <path d="M9.5 12l1.8 1.8 3.7-3.8" />
    </svg>
  );
}

interface HeaderProps {
  matchId?: string;
}

export function Header({ matchId }: HeaderProps) {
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

  const liveRoute = /^\/live\/([^/]+)/.exec(location.pathname);
  const routeLiveId = liveRoute?.[1] ?? null;
  const watchedLiveId = useWatchedLiveId();

  const liveFeedQuery = useQuery({
    queryKey: ['live-scores'],
    queryFn: () => api.liveScores(false),
    staleTime: 45_000,
    refetchInterval: 60_000,
  });

  const activeLiveId = useMemo(() => {
    if (routeLiveId) return routeLiveId;
    const list = liveFeedQuery.data?.matches ?? [];
    if (watchedLiveId && (list.length === 0 || list.some((m) => m.id === watchedLiveId))) {
      return watchedLiveId;
    }
    const firstLive = list.find((m) => m.status === 'live') ?? list[0];
    return firstLive?.id ?? watchedLiveId ?? null;
  }, [routeLiveId, watchedLiveId, liveFeedQuery.data]);

  const demoAccess = isDemoAccount(user);
  const demoPath = matchId ? `/m/${matchId}` : '/m/demo';
  const liveBase = activeLiveId ? `/live/${activeLiveId}` : '/';
  const view = new URLSearchParams(location.search).get('view') ?? '';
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

  const navItems = useMemo<GlideNavItem[]>(() => {
    const inDemoRoom = Boolean(matchId);
    const base: GlideNavItem[] = [
      { id: 'matches', label: 'Matches', to: '/', icon: <LivePulseIcon /> },
      {
        id: 'ballbyball',
        label: 'Ball-by-Ball',
        to: inDemoRoom ? demoPath : activeLiveId ? `${liveBase}?view=ballbyball` : demoPath,
        icon: <StumpsIcon />,
      },
      {
        id: 'predict',
        label: 'Predictions',
        to: `${demoPath}?view=predict`,
        icon: <TargetIcon />,
      },
      {
        id: 'chat',
        label: 'Fan Chat',
        to: inDemoRoom ? `${demoPath}?view=chat` : activeLiveId ? `${liveBase}?view=chat` : `${demoPath}?view=chat`,
        icon: <ChatBubbleIcon />,
      },
      {
        id: 'ask',
        label: 'Ask Krikbuzz',
        to: inDemoRoom ? `${demoPath}?view=ask` : activeLiveId ? `${liveBase}?view=ask` : `${demoPath}?view=ask`,
        icon: <MicIcon />,
      },
    ];
    if (demoAccess) {
      base.push({ id: 'demo', label: 'Demo Lab', to: demoPath, icon: <DemoLabIcon /> });
    }
    if (user?.role === 'admin') {
      base.push({ id: 'admin', label: 'Referee', to: '/admin', icon: <RefereeIcon /> });
    }
    return base;
  }, [activeLiveId, liveBase, demoAccess, demoPath, matchId, user?.role]);

  const activeNavId = useMemo(() => {
    if (location.pathname === '/admin') return 'admin';
    if (location.pathname === '/login' || location.pathname === '/signup') return '';
    if (matchId) {
      if (view === 'predict') return 'predict';
      if (view === 'chat') return 'chat';
      if (view === 'ask') return 'ask';
      return demoAccess ? 'demo' : 'ballbyball';
    }
    if (routeLiveId) {
      if (view === 'chat') return 'chat';
      if (view === 'ask') return 'ask';
      return 'ballbyball';
    }
    return 'matches';
  }, [location.pathname, matchId, routeLiveId, view, demoAccess]);

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link to="/" className={styles.wordmark}>
          <img width="36" height="36" alt="" src="/icon-192.svg" />
          Krikbuzz <em>LIVE</em>
        </Link>

        <div className={styles.glideDesktop}>
          <GlideNavbar
            items={navItems}
            activeId={activeNavId}
            bounce={35}
            radius={16}
            iconSize={20}
            slotWidth={68}
            barHeight={44}
            gap={6}
            ariaLabel="Main navigation"
          />
        </div>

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
            {matchId && watching > 0 && (
              <span className={styles.mobileOnly}>{watching} watching</span>
            )}
            {user ? (
              <>
                <span className={styles.userName}>{user.name}</span>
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
              </>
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

      <div className={styles.dock}>
        <GlideNavbar
          items={navItems}
          activeId={activeNavId}
          bounce={35}
          radius={16}
          iconSize={18}
          slotWidth={44}
          barHeight={40}
          gap={2}
          ariaLabel="Mobile navigation"
        />
      </div>
    </header>
  );
}
