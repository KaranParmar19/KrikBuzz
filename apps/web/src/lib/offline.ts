import type { BallMessage, MatchDetail } from '@krikbuzz/shared';

interface OfflineSnapshot {
  savedAt: string;
  detail: MatchDetail | null;
  balls: BallMessage[];
}

const KEY_PREFIX = 'kb_offline_';
const MAX_CACHED_BALLS = 120;

export function saveOfflineSnapshot(
  matchId: string,
  detail: MatchDetail | null,
  balls: readonly BallMessage[],
): void {
  try {
    const payload: OfflineSnapshot = {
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
    const raw = window.localStorage.getItem(`${KEY_PREFIX}${matchId}`);
    if (!raw) return null;
    return JSON.parse(raw) as OfflineSnapshot;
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
