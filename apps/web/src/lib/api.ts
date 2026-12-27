import type {
  BallMessage,
  ChatMessageDTO,
  InningsSummaryDTO,
  LeaderboardEntry,
  LiveExternalMatchDetail,
  LiveScoresResponse,
  MatchDetail,
  MatchSummary,
  PredictionBucket,
  PublicUser,
  SimulateActionInput,
} from '@krikbuzz/shared';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly data: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let getTokenFn: () => string | null = () => null;
export function registerTokenGetter(fn: () => string | null): void {
  getTokenFn = fn;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getTokenFn();
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof body.error === 'string' ? body.error : 'request_failed',
      typeof body.message === 'string' ? body.message : `Request failed (${res.status})`,
      body,
    );
  }
  return body as T;
}

export const api = {
  authProviders: () => apiFetch<{ googleClientId: string | null }>('/api/auth/providers'),
  googleAuth: (credential: string) =>
    apiFetch<{ token: string; user: PublicUser }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    }),
  signup: (email: string, password: string, name: string) =>
    apiFetch<{ token: string; user: PublicUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    }),
  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => apiFetch<{ user: PublicUser }>('/api/auth/me'),
  liveScores: (refresh = false) =>
    apiFetch<LiveScoresResponse>(refresh ? '/api/live-scores?refresh=1' : '/api/live-scores'),
  liveScoreDetail: (id: string, refresh = false) =>
    apiFetch<LiveExternalMatchDetail>(
      `/api/live-scores/${encodeURIComponent(id)}${refresh ? '?refresh=1' : ''}`,
    ),
  askLiveMatch: (id: string, question: string) =>
    apiFetch<{ answer: string; grounded: boolean }>(
      `/api/live-scores/${encodeURIComponent(id)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question }),
      },
    ),
  listMatches: () => apiFetch<{ matches: MatchSummary[] }>('/api/matches'),
  getMatch: (id: string) => apiFetch<MatchDetail>(`/api/matches/${encodeURIComponent(id)}`),
  getBallsSince: (id: string, since: number, limit?: number) => {
    const qs = new URLSearchParams({ since: String(since) });
    if (limit !== undefined) qs.set('limit', String(limit));
    return apiFetch<{ balls: BallMessage[] }>(
      `/api/matches/${encodeURIComponent(id)}/balls?${qs.toString()}`,
    );
  },
  getSummaries: (id: string) =>
    apiFetch<{ summaries: InningsSummaryDTO[] }>(
      `/api/matches/${encodeURIComponent(id)}/summaries`,
    ),
  predict: (id: string, innings: 1 | 2, over: number, bucket: PredictionBucket) =>
    apiFetch<{
      prediction: {
        id: number;
        innings: 1 | 2;
        over: number;
        bucket: PredictionBucket;
        points: number | null;
      };
    }>(`/api/matches/${encodeURIComponent(id)}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings, over, bucket }),
    }),
  myPredictions: (id: string) =>
    apiFetch<{
      predictions: Array<{
        id: number;
        cycle: number;
        innings: 1 | 2;
        over: number;
        bucket: PredictionBucket;
        points: number | null;
      }>;
    }>(`/api/matches/${encodeURIComponent(id)}/predictions/me`),
  leaderboard: (id: string) =>
    apiFetch<{ leaderboard: LeaderboardEntry[]; me: LeaderboardEntry | null }>(
      `/api/matches/${encodeURIComponent(id)}/leaderboard`,
    ),
  getChat: (id: string, limit = 50) =>
    apiFetch<{ messages: ChatMessageDTO[] }>(
      `/api/matches/${encodeURIComponent(id)}/chat?limit=${limit}`,
    ),
  postChat: (id: string, text: string) =>
    apiFetch<{ message: ChatMessageDTO }>(`/api/matches/${encodeURIComponent(id)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  ask: (id: string, question: string) =>
    apiFetch<{ answer: string; grounded: boolean; asOfSeq: number }>(
      `/api/matches/${encodeURIComponent(id)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question }),
      },
    ),
  simulate: (id: string, payload: SimulateActionInput) =>
    apiFetch<{ ok: boolean; emitted?: number; state: Record<string, unknown> }>(
      `/api/matches/${encodeURIComponent(id)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  adminStats: () =>
    apiFetch<{
      instanceId: string;
      busMode: string;
      isLeader: boolean;
      llmProvider: string;
      connections: {
        localTotal: number;
        byMatchLocal: Record<string, number>;
        demoAggregate: number;
      };
      simulator: Record<string, unknown>;
      serverTime: string;
    }>('/api/admin/stats'),
  vapidKey: () => apiFetch<{ enabled: boolean; publicKey: string | null }>('/api/push/vapid-key'),
  pushSubscribe: (matchId: string, subscription: PushSubscriptionJSON) =>
    apiFetch<{ ok: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ matchId, subscription }),
    }),
  pushUnsubscribe: (endpoint: string) =>
    apiFetch<{ ok: boolean }>('/api/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint }),
    }),
};
