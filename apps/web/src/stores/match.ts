import { create } from 'zustand';
import type {
  BallMessage,
  ChatMessageDTO,
  InningsSummaryDTO,
  LeaderboardEntry,
  PredictionBucket,
  ScoreSnapshot,
  WsServerMessage,
} from '@krikbuzz/shared';
import type { ConnectionStatus } from '../lib/live';

const MAX_BALLS_IN_DOM = 300;

export interface OverResultBanner {
  cycle: number;
  innings: 1 | 2;
  over: number;
  runs: number;
  bucket: PredictionBucket;
}

interface MatchLiveState {
  matchId: string | null;
  connectionStatus: ConnectionStatus;
  watching: number;
  cycle: number;
  lastSeq: number;
  score: ScoreSnapshot | null;
  balls: BallMessage[];
  chat: ChatMessageDTO[];
  leaderboard: LeaderboardEntry[];
  summaries: InningsSummaryDTO[];
  lastOverResult: OverResultBanner | null;
  caughtUpCount: number;
  caughtUpThrough: number;
  replayingSinceOpen: boolean;
  flashKind: 'wicket' | 'boundary' | null;
  flashNonce: number;
  liveAnnouncement: string;

  resetForMatch: (matchId: string) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  seedBalls: (
    balls: BallMessage[],
    cycle: number,
    score: ScoreSnapshot | null,
    replace?: boolean,
  ) => void;
  prependBalls: (older: BallMessage[]) => void;
  setChatHistory: (messages: ChatMessageDTO[]) => void;
  setLeaderboard: (entries: LeaderboardEntry[]) => void;
  setSummaries: (items: InningsSummaryDTO[]) => void;
  clearCaughtUp: () => void;
  applyWsMessage: (msg: WsServerMessage) => void;
}

export const useMatchStore = create<MatchLiveState>((set, get) => ({
  matchId: null,
  connectionStatus: 'connecting',
  watching: 0,
  cycle: 1,
  lastSeq: 0,
  score: null,
  balls: [],
  chat: [],
  leaderboard: [],
  summaries: [],
  lastOverResult: null,
  caughtUpCount: 0,
  caughtUpThrough: 0,
  replayingSinceOpen: false,
  flashKind: null,
  flashNonce: 0,
  liveAnnouncement: '',

  resetForMatch: (matchId) =>
    set({
      matchId,
      connectionStatus: 'connecting',
      watching: 0,
      cycle: 1,
      lastSeq: 0,
      score: null,
      balls: [],
      chat: [],
      leaderboard: [],
      summaries: [],
      lastOverResult: null,
      caughtUpCount: 0,
      caughtUpThrough: 0,
      replayingSinceOpen: false,
      flashKind: null,
      flashNonce: 0,
      liveAnnouncement: '',
    }),

  setConnectionStatus: (status) =>
    set((s) => ({
      connectionStatus: status,
      replayingSinceOpen:
        status === 'reconnecting' || status === 'offline' ? true : s.replayingSinceOpen,
    })),

  seedBalls: (balls, cycle, score, replace = false) =>
    set((s) => {
      const merged = new Map<number, BallMessage>();
      if (!replace) {
        for (const b of s.balls) merged.set(b.seq, b);
      }
      for (const b of balls) {
        if (!merged.get(b.seq)?.commentary) merged.set(b.seq, b);
      }
      const sorted = Array.from(merged.values())
        .sort((a, b) => a.seq - b.seq)
        .slice(-MAX_BALLS_IN_DOM);
      const latest = sorted.at(-1);
      const maxSeq = latest?.seq ?? (replace ? 0 : s.lastSeq);
      return {
        balls: sorted,
        lastSeq: replace ? maxSeq : Math.max(s.lastSeq, maxSeq),
        cycle: replace ? Math.max(cycle, latest?.cycle ?? 1) : Math.max(cycle, s.cycle, latest?.cycle ?? 1),
        score: latest && latest.cycle >= cycle ? latest.score : (score ?? (replace ? null : s.score)),
      };
    }),

  prependBalls: (older) =>
    set((s) => {
      const merged = new Map<number, BallMessage>();
      for (const b of older) merged.set(b.seq, b);
      for (const b of s.balls) merged.set(b.seq, b);
      return {
        balls: Array.from(merged.values()).sort((a, b) => a.seq - b.seq),
      };
    }),

  setChatHistory: (messages) => set({ chat: messages }),
  setLeaderboard: (entries) => set({ leaderboard: entries }),
  setSummaries: (items) => set({ summaries: items }),
  clearCaughtUp: () => set({ caughtUpCount: 0, replayingSinceOpen: false }),

  applyWsMessage: (msg) => {
    const state = get();
    switch (msg.type) {
      case 'hello': {
        // If server sequence was reset (e.g. fresh DB/match migration), discard stale local balls.
        if (msg.latestSeq < state.lastSeq) {
          set({
            balls: [],
            lastSeq: msg.latestSeq,
            cycle: msg.cycle,
            score: msg.score,
            caughtUpCount: 0,
            caughtUpThrough: msg.latestSeq,
            replayingSinceOpen: false,
          });
          return;
        }
        const catchup =
          state.replayingSinceOpen && msg.latestSeq > state.lastSeq
            ? msg.latestSeq - state.lastSeq
            : state.caughtUpCount;
        set({
          cycle: msg.cycle,
          score: msg.score ?? state.score,
          caughtUpCount: catchup,
          caughtUpThrough: state.replayingSinceOpen ? msg.latestSeq : state.caughtUpThrough,
          replayingSinceOpen: false,
        });
        return;
      }

      case 'ball': {
        if (msg.seq <= state.lastSeq && state.balls.some((b) => b.seq === msg.seq)) {
          return;
        }
        const nextBalls = [...state.balls, msg]
          .sort((a, b) => a.seq - b.seq)
          .slice(-MAX_BALLS_IN_DOM);

        let flashKind: 'wicket' | 'boundary' | null = state.flashKind;
        let flashNonce = state.flashNonce;
        let liveAnnouncement = state.liveAnnouncement;

        if (msg.wicket) {
          flashKind = 'wicket';
          flashNonce += 1;
          liveAnnouncement = `Wicket! ${msg.wicket.playerOut} out. ${msg.score.battingTeam} ${msg.score.runs} for ${msg.score.wickets} in ${msg.score.overs} overs.`;
        } else if (msg.event === 'four' || msg.event === 'six') {
          flashKind = 'boundary';
          flashNonce += 1;
          liveAnnouncement = `${msg.event === 'six' ? 'Six' : 'Four'} by ${msg.batter}. Score ${msg.score.runs} for ${msg.score.wickets}.`;
        }

        set({
          balls: nextBalls,
          lastSeq: Math.max(state.lastSeq, msg.seq),
          cycle: Math.max(msg.cycle, state.cycle),
          score: msg.seq >= state.lastSeq ? msg.score : state.score,
          flashKind,
          flashNonce,
          liveAnnouncement,
        });
        return;
      }

      case 'commentary': {
        set({
          balls: state.balls.map((b) =>
            b.seq === msg.ballSeq
              ? { ...b, commentary: msg.text, commentarySource: msg.source }
              : b,
          ),
        });
        return;
      }

      case 'chat': {
        if (state.chat.some((c) => c.id === msg.id)) return;
        const nextChat = [
          ...state.chat,
          { id: msg.id, matchId: msg.matchId, user: msg.user, text: msg.text, ts: msg.ts },
        ].slice(-120);
        set({ chat: nextChat });
        return;
      }

      case 'over_result': {
        set({
          lastOverResult: {
            cycle: msg.cycle,
            innings: msg.innings,
            over: msg.over,
            runs: msg.runs,
            bucket: msg.bucket,
          },
          liveAnnouncement: `End of over ${msg.over + 1}. ${msg.runs} runs in that over (${msg.bucket}).`,
        });
        return;
      }

      case 'leaderboard': {
        set({ leaderboard: msg.top });
        return;
      }

      case 'innings_summary': {
        const exists = state.summaries.some(
          (s) => s.cycle === msg.cycle && s.innings === msg.innings,
        );
        if (exists) return;
        set({
          summaries: [
            ...state.summaries,
            {
              matchId: msg.matchId,
              cycle: msg.cycle,
              innings: msg.innings,
              headline: msg.headline,
              highlights: msg.highlights,
              source: msg.source,
              ts: msg.ts,
            },
          ],
        });
        return;
      }

      case 'presence': {
        set({ watching: msg.watching });
        return;
      }
    }
  },
}));
