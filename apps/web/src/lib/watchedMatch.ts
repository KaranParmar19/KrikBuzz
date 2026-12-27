import { useEffect, useState } from 'react';

const WATCHED_LIVE_KEY = 'kb_watched_live_id';
const WATCHED_EVENT = 'kb-watched-live-change';

export function isDemoAccount(user?: { email?: string; role?: string } | null): boolean {
  if (!user) return false;
  return user.email === 'demo@krikbuzz.local' || user.role === 'admin';
}

export function getWatchedLiveId(): string | null {
  try {
    return window.localStorage.getItem(WATCHED_LIVE_KEY);
  } catch {
    return null;
  }
}

export function setWatchedLiveId(id: string): void {
  if (!id) return;
  try {
    window.localStorage.setItem(WATCHED_LIVE_KEY, id);
  } catch {
    // Ignore storage error.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(WATCHED_EVENT, { detail: id }));
  }
}

export function useWatchedLiveId(): string | null {
  const [watchedId, setWatchedId] = useState<string | null>(() => getWatchedLiveId());

  useEffect(() => {
    const onCustom = (event: Event) => {
      const next = (event as CustomEvent<string>).detail;
      if (next) setWatchedId(next);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === WATCHED_LIVE_KEY) {
        setWatchedId(event.newValue);
      }
    };
    window.addEventListener(WATCHED_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(WATCHED_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return watchedId;
}
