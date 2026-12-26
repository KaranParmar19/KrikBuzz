import type { BallMessage, MatchDetail } from '@krikbuzz/shared';

interface OfflineSnapshot {
  version: 2;
  savedAt: string;
  detail: MatchDetail | null;
  balls: BallMessage[];
}

const LEGACY_PREFIX = 'kb_offline_';
const KEY_PREFIX = 'kb_offline_v2_';
const MAX_CACHED_BALLS = 120;

export function clearLegacySnapshots(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(LEGACY_PREFIX) && !k.startsWith(KEY_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) window.localStorage.removeItem(k);
  } catch {
    // Ignore storage errors.
  }
}

export function clearOfflineSnapshot(matchId: string): void {
  try {
    window.localStorage.removeItem(`${KEY_PREFIX}${matchId}`);
  } catch {
    // Ignore storage errors.
  }
}

export function saveOfflineSnapshot(
  matchId: string,
  detail: MatchDetail | null,
  balls: readonly BallMessage[],
): void {
  try {
    const payload: OfflineSnapshot = {
      version: 2,
      savedAt: new Date().toISOString(),
      detail,
      balls: balls.slice(-MAX_CACHED_BALLS),
    };
    window.localStorage.setItem(`${KEY_PREFIX}${matchId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadOfflineSnapshot(matchId: string): OfflineSnapshot | null {
  try {
    clearLegacySnapshots();
    const raw = window.localStorage.getItem(`${KEY_PREFIX}${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineSnapshot>;
    if (parsed.version !== 2 || !Array.isArray(parsed.balls)) {
      window.localStorage.removeItem(`${KEY_PREFIX}${matchId}`);
      return null;
    }
    return parsed as OfflineSnapshot;
  } catch {
    return null;
  }
}

export function formatRelativeAge(isoTs: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(isoTs)) / 1000));
  if (diffSec < 60) return `${diffSec} s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  return `${hours} hr ago`;
}
