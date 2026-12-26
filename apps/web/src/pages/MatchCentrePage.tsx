import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { pipForBall } from '@krikbuzz/shared';
import { MatchStats } from '../components/MatchStats';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { matchEquation } from '../lib/matchEquation';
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
  { id: 'live', label: 'Commentary' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'highlights', label: 'Highlights' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function MatchCentrePage() {
  const { id = 'demo' } = useParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState<TabId>('live');
  const [params] = useSearchParams();
  const view = params.get('view') ?? 'match';
  const secondary = ['predict', 'chat', 'ask'].includes(view);
  const [filter, setFilter] = useState('all');
  const [showFilters, setShowFilters] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const watching = useMatchStore((s) => s.watching);
  const lastSeq = useMatchStore((s) => s.lastSeq);
  const [snapshot] = useState(() => loadOfflineSnapshot(id));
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
  const caughtUpThrough = useMatchStore((s) => s.caughtUpThrough);
  const missedBalls = balls.filter(
    (b) => b.seq > caughtUpThrough - caughtUpCount && b.seq <= caughtUpThrough,
  );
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
    staleTime: 0,
    refetchInterval: connectionStatus === 'live' ? false : 15000,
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
  }, [id, resetForMatch, seedBalls]);

  // REST supplies the initial history. Replay only deliveries after its sequence.
  const ready = !!detailQuery.data || detailQuery.isError || detailQuery.isPaused;
  useEffect(() => {
    if (!ready) return;
    const start = detailQuery.data?.latestSeq ?? 0;
    const conn = new LiveConnection(id, {
      onStatus: setConnectionStatus,
      onMessage: applyWsMessage,
      getLastSeq: () => Math.max(start, useMatchStore.getState().lastSeq),
      getToken: () => useAuthStore.getState().token,
    });
    liveConnRef.current = conn;
    conn.start();

    return () => {
      conn.dispose();
      liveConnRef.current = null;
    };
  }, [id, ready, setConnectionStatus, applyWsMessage]);

  useEffect(() => {
    if (detailQuery.data) {
      document.title = `${detailQuery.data.title} | Krikbuzz Live`;
    } else {
      document.title = 'Live match | Krikbuzz Live';
    }
  }, [detailQuery.data]);

  useEffect(() => {
    if (ballsQuery.data?.balls && detailQuery.data) {
      const teams = new Set([detailQuery.data.teamA, detailQuery.data.teamB]);
      const currentBalls = useMatchStore.getState().balls;
      const hasStaleData =
        useMatchStore.getState().lastSeq > detailQuery.data.latestSeq ||
        currentBalls.some((b) => !teams.has(b.score.battingTeam));
      seedBalls(ballsQuery.data.balls, detailQuery.data.cycle, detailQuery.data.score, hasStaleData);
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
    if (detailQuery.data && balls.length && connectionStatus === 'live') {
      saveOfflineSnapshot(id, detailQuery.data ?? null, balls);
      setOfflineSavedAt(new Date().toISOString());
    }
  }, [id, balls, detailQuery.data, connectionStatus]);

  // Refresh scorecard detail shortly after each new ball so crease stats stay crisp.
  useEffect(() => {
    if (detailQuery.data && lastSeq > detailQuery.data.latestSeq) {
      void detailQuery.refetch();
    }
  }, [lastSeq]);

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
    setHistoryError(false);
    try {
      const startSince = Math.max(0, minSeq - 101);
      const res = await api.getBallsSince(id, startSince, 100);
      prependBalls(res.balls.filter((b) => b.seq < minSeq));
    } catch {
      setHistoryError(true);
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
    chooseTab(target.id);
    tabRefs.current[next]?.focus();
  };

  const detail = detailQuery.data ?? snapshot?.detail ?? undefined;
  const activeScore =
    detail && detail.latestSeq >= lastSeq ? detail.score : (liveScore ?? detail?.score ?? null);
  const current = balls.filter((b) => b.cycle === cycle);
  const previous = balls.filter((b) => b.cycle === cycle - 1).at(-1);
  const previousScore = previous?.score;
  const priorResult =
    detail &&
    previousScore?.target !== undefined &&
    (previousScore.runs >= previousScore.target ||
      previousScore.wickets === 10 ||
      previousScore.legalBalls >= detail.formatOvers * 6)
      ? matchEquation(previousScore, 0, detail.teamA)
      : null;
  const lastBall = current.at(-1);
  const currentOverBalls = current.filter(
    (b) => b.innings === lastBall?.innings && b.over === lastBall.over,
  );
  const card = detail?.scorecard.find((c) => c.battingTeam === activeScore?.battingTeam);
  const ahead =
    detail &&
    (detail.latestSeq > (lastBall?.seq ?? 0) ||
      (detail.latestSeq === lastBall?.seq && lastBall.innings !== detail.liveInnings));
  const thisOver = ahead ? detail.thisOver : currentOverBalls.map(pipForBall);
  const overRuns = ahead
    ? (card?.runsByOver.find((o) => o.over === detail.liveOver)?.runs ?? 0)
    : currentOverBalls.reduce((sum, b) => sum + b.runs.total, 0);
  const firstBall = balls[0];
  const hasEarlier =
    !!firstBall &&
    firstBall.seq > 1 &&
    firstBall.cycle === cycle &&
    !(firstBall.innings === 1 && firstBall.over === 0 && firstBall.ball === 1);
  const chooseTab = (tab: TabId) => {
    setActiveTab(tab);
    setFilter('all');
    setShowFilters(false);
  };
  const jumpToOver = (innings: number, over: number) => {
    chooseTab('live');
    requestAnimationFrame(() =>
      document.getElementById('over-' + innings + '-' + over)?.scrollIntoView({ block: 'start' }),
    );
  };
  const feedNode = (
    <BallFeed
      balls={current}
      formatOvers={detail?.formatOvers}
      filter={filter}
      highlights={activeTab === 'highlights'}
      loading={ballsQuery.isLoading || detailQuery.isLoading}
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
      lastOverResult={lastOverResult?.cycle === cycle ? lastOverResult : null}
    />
  );

  const chatNode =
    chatQuery.isError && !chat.length ? (
      <p className="alert-error">
        Chat unavailable.{' '}
        <button className="btn" onClick={() => void chatQuery.refetch()}>
          Retry
        </button>
      </p>
    ) : (
      <ChatPanel matchId={id} messages={chat} loading={chatQuery.isLoading} />
    );

  const askNode = <AskPanel matchId={id} currentOvers={activeScore?.overs ?? '0.0'} />;

  const scorecardNode = (
    <ScorecardPanel
      scorecard={detail?.scorecard ?? []}
      summaries={summaries.filter((s) => s.cycle === cycle)}
      loading={detailQuery.isLoading}
    />
  );

  return (
    <>
      <h1 className="sr-only">{detail?.title ?? 'Krikbuzz Live match centre'}</h1>

      <Scoreboard
        compact={secondary}
        detail={detail}
        score={activeScore}
        status={connectionStatus}
        watching={watching}
        thisOver={thisOver}
        overRuns={overRuns}
        flashNonce={flashNonce}
        flashKind={flashKind}
      />

      {connectionStatus === 'offline' && (
        <div className={styles.banner} role="status">
          <div className={styles.bannerInner}>
            <span>
              You are offline. Scorecard as of {activeScore?.overs ?? '0.0'} overs
              {offlineSavedAt ? `, ${formatRelativeAge(offlineSavedAt)}` : ''}.
            </span>
            <button
              type="button"
              className="btn"
              onClick={() => liveConnRef.current?.reconnectNow()}
            >
              Retry now
            </button>
          </div>
        </div>
      )}

      {priorResult && current.length <= 6 && (
        <div className={styles.banner} role="status">
          <div className={styles.bannerInner}>
            <span>
              Last match · <strong>{priorResult}</strong> · {previousScore?.runs}/
              {previousScore?.wickets}
            </span>
            <span>New match underway</span>
          </div>
        </div>
      )}

      {caughtUpCount > 0 && lastSeq >= caughtUpThrough && connectionStatus === 'live' && (
        <div className={styles.banner} role="status">
          <div className={styles.bannerInner}>
            <span>
              While you were away ·{' '}
              {missedBalls.length === caughtUpCount ? (
                <>
                  {missedBalls.reduce((s, b) => s + b.runs.total, 0)} runs,{' '}
                  {missedBalls.filter((b) => b.wicket).length} wickets in{' '}
                </>
              ) : null}
              {caughtUpCount} ball{caughtUpCount === 1 ? '' : 's'}.
            </span>
            <button type="button" className="btn" onClick={clearCaughtUp}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {detailQuery.isError && !detail && (
        <div className={styles.banner} role="alert">
          <div className={styles.bannerInner}>
            <span>Could not load the match.</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void detailQuery.refetch()}
            >
              Retry now
            </button>
          </div>
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <main id="main-content" className={styles.page}>
        {!secondary && <MatchStats detail={detail} score={activeScore} mobile />}
        <div className={styles.col}>
          {secondary && (
            <Link onClick={() => chooseTab('live')} to="?" className="back-link">
              ← Live commentary
            </Link>
          )}
          {view === 'predict' ? (
            predictNode
          ) : view === 'chat' ? (
            chatNode
          ) : view === 'ask' ? (
            askNode
          ) : (
            <>
              <div className={styles.tabBar}>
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
                      onClick={() => chooseTab(t.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {activeTab !== 'scorecard' && (
                  <button
                    aria-label="Filter deliveries"
                    onClick={() => setShowFilters(!showFilters)}
                    className={styles.filter}
                    aria-expanded={showFilters}
                    data-filtered={filter !== 'all'}
                  >
                    <svg
                      width="23"
                      height="23"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      <path d="M2 7h10m6 0h4M2 17h4m6 0h10" />
                      <circle cx="15" cy="7" r="3" />
                      <circle cx="9" cy="17" r="3" />
                    </svg>
                  </button>
                )}
              </div>
              {activeTab !== 'scorecard' && showFilters && (
                <div className={styles.options}>
                  {[
                    'all',
                    'boundaries',
                    'wickets',
                    ...(activeTab === 'live' ? ['extras'] : []),
                  ].map((opt) => (
                    <button
                      key={opt}
                      className={'btn ' + (filter === opt ? 'btn-primary' : '')}
                      aria-pressed={opt === filter}
                      onClick={() => setFilter(opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}
              <div id={'panel-' + activeTab} role="tabpanel" aria-labelledby={'tab-' + activeTab}>
                {activeTab === 'scorecard' ? (
                  <>
                    <MatchStats
                      detail={detail}
                      score={activeScore}
                      mobileChart
                      onOver={jumpToOver}
                    />
                    {scorecardNode}
                  </>
                ) : (
                  <>
                    {(historyError || ballsQuery.isError) && (
                      <p role="alert">
                        Could not load earlier balls.{' '}
                        <button
                          className="btn"
                          onClick={() =>
                            historyError ? void handleLoadEarlier() : void ballsQuery.refetch()
                          }
                        >
                          Retry
                        </button>
                      </p>
                    )}
                    {feedNode}
                  </>
                )}
              </div>
            </>
          )}
        </div>
        <MatchStats
          detail={detail}
          score={activeScore}
          onOver={secondary ? undefined : jumpToOver}
        />
      </main>
    </>
  );
}
