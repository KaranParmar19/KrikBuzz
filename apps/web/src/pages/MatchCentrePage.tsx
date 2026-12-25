import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { LiveConnection } from '../lib/live';
import { formatRelativeAge, loadOfflineSnapshot, saveOfflineSnapshot } from '../lib/offline';
import { useAuthStore } from '../stores/auth';
import { useMatchStore } from '../stores/match';
import { Scoreboard } from '../components/Scoreboard';
import { BallFeed } from '../components/BallFeed';
import { PredictPanel } from '../components/PredictPanel';
import { ChatPanel } from '../components/ChatPanel';
import { AskPanel } from '../components/AskPanel';
import { ScorecardPanel } from '../components/ScorecardPanel';
import styles from './MatchCentrePage.module.css';

const TABS = [
  { id: 'live', label: 'Live' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
  { id: 'scorecard', label: 'Card' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function MatchCentrePage() {
  const { id = 'demo' } = useParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState<TabId>('live');
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const liveConnRef = useRef<LiveConnection | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const resetForMatch = useMatchStore((s) => s.resetForMatch);
  const setConnectionStatus = useMatchStore((s) => s.setConnectionStatus);
  const applyWsMessage = useMatchStore((s) => s.applyWsMessage);
  const seedBalls = useMatchStore((s) => s.seedBalls);
  const prependBalls = useMatchStore((s) => s.prependBalls);
  const setChatHistory = useMatchStore((s) => s.setChatHistory);
  const setLeaderboard = useMatchStore((s) => s.setLeaderboard);
  const setSummaries = useMatchStore((s) => s.setSummaries);
  const clearCaughtUp = useMatchStore((s) => s.clearCaughtUp);

  const connectionStatus = useMatchStore((s) => s.connectionStatus);
  const cycle = useMatchStore((s) => s.cycle);
  const liveScore = useMatchStore((s) => s.score);
  const balls = useMatchStore((s) => s.balls);
  const chat = useMatchStore((s) => s.chat);
  const leaderboard = useMatchStore((s) => s.leaderboard);
  const summaries = useMatchStore((s) => s.summaries);
  const lastOverResult = useMatchStore((s) => s.lastOverResult);
  const caughtUpCount = useMatchStore((s) => s.caughtUpCount);
  const flashKind = useMatchStore((s) => s.flashKind);
  const flashNonce = useMatchStore((s) => s.flashNonce);
  const liveAnnouncement = useMatchStore((s) => s.liveAnnouncement);

  const detailQuery = useQuery({
    queryKey: ['match', id],
    queryFn: () => api.getMatch(id),
    refetchInterval: connectionStatus === 'live' ? 8000 : 15000,
    retry: 2,
  });

  const ballsQuery = useQuery({
    queryKey: ['balls', id],
    queryFn: () => api.getBallsSince(id, Math.max(0, (detailQuery.data?.latestSeq ?? 0) - 200)),
    enabled: Boolean(detailQuery.data),
    staleTime: Infinity,
  });

  const chatQuery = useQuery({
    queryKey: ['chat', id],
    queryFn: () => api.getChat(id, 50),
  });

  const summariesQuery = useQuery({
    queryKey: ['summaries', id],
    queryFn: () => api.getSummaries(id),
  });

  // Load offline snapshot immediately if available.
  useEffect(() => {
    resetForMatch(id);
    const snap = loadOfflineSnapshot(id);
    if (snap && snap.balls.length > 0) {
      seedBalls(snap.balls, snap.detail?.cycle ?? 1, snap.detail?.score ?? null);
      setOfflineSavedAt(snap.savedAt);
    }

    const conn = new LiveConnection(id, {
      onStatus: setConnectionStatus,
      onMessage: applyWsMessage,
      getLastSeq: () => useMatchStore.getState().lastSeq,
      getToken: () => useAuthStore.getState().token,
    });
    liveConnRef.current = conn;
    conn.start();

    return () => {
      conn.dispose();
      liveConnRef.current = null;
    };
  }, [id, resetForMatch, seedBalls, setConnectionStatus, applyWsMessage]);

  useEffect(() => {
    if (detailQuery.data) {
      document.title = `${detailQuery.data.title} | Krikbuzz Live`;
    } else {
      document.title = 'Live match | Krikbuzz Live';
    }
  }, [detailQuery.data]);

  useEffect(() => {
    if (ballsQuery.data?.balls && detailQuery.data) {
      seedBalls(ballsQuery.data.balls, detailQuery.data.cycle, detailQuery.data.score);
    }
  }, [ballsQuery.data, detailQuery.data, seedBalls]);

  useEffect(() => {
    if (chatQuery.data?.messages) setChatHistory(chatQuery.data.messages);
  }, [chatQuery.data, setChatHistory]);

  useEffect(() => {
    if (summariesQuery.data?.summaries) setSummaries(summariesQuery.data.summaries);
  }, [summariesQuery.data, setSummaries]);

  // Persist offline snapshot whenever balls or detail change.
  useEffect(() => {
    if (balls.length > 0 || detailQuery.data) {
      saveOfflineSnapshot(id, detailQuery.data ?? null, balls);
      setOfflineSavedAt(new Date().toISOString());
    }
  }, [id, balls, detailQuery.data]);

  // Refresh scorecard detail shortly after each new ball so crease stats stay crisp.
  useEffect(() => {
    if (flashNonce > 0) {
      void detailQuery.refetch();
    }
  }, [flashNonce]);

  // Keep leaderboard seeded from REST if empty.
  const lbSeedQuery = useQuery({
    queryKey: ['leaderboard', id, 'seed'],
    queryFn: () => api.leaderboard(id),
    staleTime: 5000,
  });
  useEffect(() => {
    if (lbSeedQuery.data?.leaderboard && leaderboard.length === 0) {
      setLeaderboard(lbSeedQuery.data.leaderboard);
    }
  }, [lbSeedQuery.data, leaderboard.length, setLeaderboard]);

  const handleLoadEarlier = async () => {
    if (loadingEarlier || balls.length === 0) return;
    const minSeq = balls[0]?.seq ?? 1;
    if (minSeq <= 1) return;
    setLoadingEarlier(true);
    try {
      const startSince = Math.max(0, minSeq - 101);
      const res = await api.getBallsSince(id, startSince, 100);
      prependBalls(res.balls.filter((b) => b.seq < minSeq));
    } finally {
      setLoadingEarlier(false);
    }
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    else return;
    e.preventDefault();
    const target = TABS[next]!;
    setActiveTab(target.id);
    tabRefs.current[next]?.focus();
  };

  const detail = detailQuery.data;
  const activeScore = liveScore ?? detail?.score ?? null;
  const lastBall = balls[balls.length - 1];
  const currentOverBalls = balls.filter(
    (b) => b.cycle === cycle && b.innings === (lastBall?.innings ?? 1) && b.over === (lastBall?.over ?? 0),
  );
  const thisOver =
    detail?.thisOver && detail.thisOver.length > 0 && (!lastBall || detail.latestSeq >= lastBall.seq)
      ? detail.thisOver
      : currentOverBalls.map((b) => {
          if (b.wicket) return 'W';
          if (b.runs.extraType === 'wide') return b.runs.total > 1 ? `wd+${b.runs.total - 1}` : 'wd';
          if (b.runs.extraType === 'noball') return b.runs.bat > 0 ? `nb+${b.runs.bat}` : 'nb';
          if (b.runs.extraType === 'bye') return `${b.runs.extras}b`;
          if (b.runs.extraType === 'legbye') return `${b.runs.extras}lb`;
          return b.runs.total === 0 ? '·' : String(b.runs.total);
        });

  const hasEarlier = (balls[0]?.seq ?? 1) > 1;

  const feedNode = (
    <BallFeed
      balls={balls}
      cycle={cycle}
      loading={ballsQuery.isLoading && detailQuery.isLoading}
      onLoadEarlier={() => void handleLoadEarlier()}
      hasEarlier={hasEarlier}
      loadingEarlier={loadingEarlier}
    />
  );

  const predictNode = (
    <PredictPanel
      matchId={id}
      cycle={cycle}
      predictionWindow={detail?.predictionWindow ?? null}
      liveLeaderboard={leaderboard}
      lastOverResult={lastOverResult}
    />
  );

  const chatNode = <ChatPanel matchId={id} messages={chat} loading={chatQuery.isLoading} />;

  const askNode = <AskPanel matchId={id} currentOvers={activeScore?.overs ?? '0.0'} />;

  const scorecardNode = (
    <ScorecardPanel
      scorecard={detail?.scorecard ?? []}
      summaries={summaries}
      loading={detailQuery.isLoading}
    />
  );

  return (
    <>
      <h1 className="sr-only">{detail?.title ?? 'Krikbuzz Live match centre'}</h1>

      <Scoreboard
        title={detail?.title ?? 'Live match'}
        isSimulated={detail?.isSimulated ?? true}
        cycle={cycle}
        score={activeScore}
        striker={detail?.striker ?? null}
        nonStriker={detail?.nonStriker ?? null}
        currentBowler={detail?.currentBowler ?? null}
        thisOver={thisOver}
        flashKind={flashKind}
        flashNonce={flashNonce}
      />

      {connectionStatus === 'offline' && (
        <div className={styles.banner} role="status">
          <div className={styles.bannerInner}>
            <span>
              You are offline. Scorecard as of {activeScore?.overs ?? '0.0'} overs
              {offlineSavedAt ? `, ${formatRelativeAge(offlineSavedAt)}` : ''}.
            </span>
            <button type="button" className="btn" onClick={() => liveConnRef.current?.reconnectNow()}>
              Retry now
            </button>
          </div>
        </div>
      )}

      {caughtUpCount > 0 && connectionStatus === 'live' && (
        <div className={styles.banner} role="status">
          <div className={styles.bannerInner}>
            <span>Caught up {caughtUpCount} missed ball{caughtUpCount === 1 ? '' : 's'}.</span>
            <button type="button" className="btn" onClick={clearCaughtUp}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {detailQuery.isError && !detail && (
        <div className={styles.banner} role="alert">
          <div className={styles.bannerInner}>
            <span>Could not reach Krikbuzz. Showing cached match data if available.</span>
            <button type="button" className="btn btn-primary" onClick={() => void detailQuery.refetch()}>
              Retry now
            </button>
          </div>
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <main id="main-content" className={styles.page}>
        {/* Mobile ARIA tabs */}
        <div className={styles.tabs} role="tablist" aria-label="Match centre sections">
          {TABS.map((t, idx) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={activeTab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={activeTab === t.id ? 0 : -1}
              className={styles.tabBtn}
              onClick={() => setActiveTab(t.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div
          id={`panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeTab}`}
          className={styles.mobilePanel}
        >
          {activeTab === 'live' && feedNode}
          {activeTab === 'predict' && predictNode}
          {activeTab === 'chat' && chatNode}
          {activeTab === 'ask' && askNode}
          {activeTab === 'scorecard' && scorecardNode}
        </div>

        {/* Desktop two-column layout */}
        <div className={styles.desktopGrid}>
          <div className={styles.col}>
            {feedNode}
            {scorecardNode}
          </div>
          <div className={styles.col}>
            {predictNode}
            {chatNode}
            {askNode}
          </div>
        </div>
      </main>
    </>
  );
}
