import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { LiveConnection } from '../lib/live';
import { formatRelativeAge } from '../lib/offline';
import { useAuthStore } from '../stores/auth';
import { useMatchStore } from '../stores/match';
import { ChatPanel } from '../components/ChatPanel';
import styles from './LiveMatchPage.module.css';

const QUICK_QUESTIONS = [
  'What is the current score?',
  'Who is batting right now?',
  'What is the lead or trail?',
  'How many wickets are in hand?',
];

export function LiveMatchPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [tab, setTab] = useState<'wire' | 'chat' | 'ask'>('wire');
  const [syncing, setSyncing] = useState(false);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string; grounded: boolean }>>(
    [],
  );

  const resetForMatch = useMatchStore((s) => s.resetForMatch);
  const setConnectionStatus = useMatchStore((s) => s.setConnectionStatus);
  const applyWsMessage = useMatchStore((s) => s.applyWsMessage);
  const setChatHistory = useMatchStore((s) => s.setChatHistory);
  const chat = useMatchStore((s) => s.chat);

  const detailQuery = useQuery({
    queryKey: ['live-match-detail', id],
    queryFn: () => api.liveScoreDetail(id, false),
    enabled: Boolean(id),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const chatMatchId = detailQuery.data?.chatMatchId;

  const chatQuery = useQuery({
    queryKey: ['chat', chatMatchId],
    queryFn: () => api.getChat(chatMatchId!, 50),
    enabled: Boolean(chatMatchId),
  });

  useEffect(() => {
    setQaHistory([]);
    setTab('wire');
  }, [id]);

  useEffect(() => {
    if (detailQuery.data?.match) {
      const m = detailQuery.data.match;
      document.title = `${m.teamA} vs ${m.teamB} Live | Krikbuzz Live`;
    } else {
      document.title = 'Live Match | Krikbuzz Live';
    }
  }, [detailQuery.data]);

  useEffect(() => {
    if (!chatMatchId) return;
    resetForMatch(chatMatchId);
    const conn = new LiveConnection(chatMatchId, {
      onStatus: setConnectionStatus,
      onMessage: applyWsMessage,
      getLastSeq: () => 0,
      getToken: () => useAuthStore.getState().token,
    });
    conn.start();
    return () => conn.dispose();
  }, [chatMatchId, resetForMatch, setConnectionStatus, applyWsMessage]);

  useEffect(() => {
    if (chatQuery.data?.messages) {
      setChatHistory(chatQuery.data.messages);
    }
  }, [chatQuery.data, setChatHistory]);

  const handleSyncNow = async () => {
    if (!id || syncing) return;
    setSyncing(true);
    try {
      await api.liveScoreDetail(id, true);
      await detailQuery.refetch();
    } finally {
      setSyncing(false);
    }
  };

  const submitQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed || !id || asking) return;
    setAsking(true);
    try {
      const res = await api.askLiveMatch(id, trimmed);
      setQaHistory((prev) => [{ q: trimmed, a: res.answer, grounded: res.grounded }, ...prev]);
      setQuestion('');
    } catch {
      setQaHistory((prev) => [
        { q: trimmed, a: 'Could not reach live match Q&A right now. Try again.', grounded: false },
        ...prev,
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleAskSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  if (detailQuery.isLoading) {
    return (
      <main id="main-content" className={styles.stateWrap}>
        <p role="status">Loading live match from wire...</p>
      </main>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <main id="main-content" className={styles.stateWrap}>
        <div role="alert" className={styles.stateBox}>
          <h1>Live match unavailable</h1>
          <p>This fixture could not be found in the active live feed right now.</p>
          <Link to="/" className={styles.backAction}>
            ← Back to all live matches
          </Link>
        </div>
      </main>
    );
  }

  const data = detailQuery.data;
  const { match } = data;
  const scoreA = match.teamAScore ? `${match.teamAScore}${match.teamABatting ? '*' : ''}` : 'Yet to bat';
  const scoreB = match.teamBScore ? `${match.teamBScore}${match.teamBBatting ? '*' : ''}` : 'Yet to bat';

  return (
    <main id="main-content" className={styles.root}>
      {/* Full-bleed Floodlit Stadium Scoreboard */}
      <section className={styles.heroBand} aria-label="Live match scoreboard">
        <div className={styles.heroInner}>
          <img
            className={styles.heroArt}
            src={match.teamBBatting ? '/heatwave.webp' : '/monsoon.webp'}
            alt=""
            width={720}
            height={480}
            fetchPriority="high"
          />

          <div className={styles.topRow}>
            <Link to="/" className={styles.backLink}>
              ← All live matches
            </Link>
            <div className={styles.dateline}>
              <span className={styles.statusDot} data-live={match.status === 'live'}>
                {match.status === 'live' ? 'LIVE WIRE' : 'SCHEDULED'}
              </span>
              <span>AUTO-SYNC 30S</span>
              <span>UPDATED {formatRelativeAge(data.updatedAt).toUpperCase()}</span>
            </div>
            <button
              type="button"
              className={styles.syncBtn}
              onClick={() => void handleSyncNow()}
              disabled={syncing}
            >
              {syncing ? 'Syncing...' : 'Sync now'}
            </button>
          </div>

          <h1 className={styles.matchup}>
            <span className={styles.sideLine} data-batting={match.teamABatting}>
              <span className={styles.teamName}>{match.teamA}</span>
              <strong className={`${styles.scoreVal} tabular`}>{scoreA}</strong>
            </span>
            <span className={styles.hairline} aria-hidden="true" />
            <span className={styles.sideLine} data-batting={match.teamBBatting}>
              <span className={styles.teamName}>{match.teamB}</span>
              <strong className={`${styles.scoreVal} tabular`}>{scoreB}</strong>
            </span>
          </h1>

          <p className={styles.equation}>{data.summary}</p>
        </div>
      </section>

      {/* Asymmetric Swiss Editorial Body */}
      <div className={styles.body}>
        <div className={styles.mainCol}>
          <div className={styles.tabBar} role="tablist" aria-label="Live match views">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'wire'}
              className={styles.tabBtn}
              onClick={() => setTab('wire')}
            >
              Live wire ({data.timeline.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chat'}
              className={styles.tabBtn}
              onClick={() => setTab('chat')}
            >
              Fan chat ({chat.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'ask'}
              className={styles.tabBtn}
              onClick={() => setTab('ask')}
            >
              Ask Krikbuzz
            </button>
          </div>

          {tab === 'wire' && (
            <section className={styles.wirePanel} aria-label="Live score progression">
              <div className={styles.wireIntro}>
                <h2 className="section-title">Live Score Updates</h2>
                <p>
                  Every run and wicket change captured automatically from the live cricket wire as
                  play unfolds.
                </p>
              </div>

              <ol className={styles.timeline}>
                {data.timeline.map((tick, idx) => (
                  <li key={`${tick.ts}-${idx}`} className={styles.tickRow}>
                    <time className={`${styles.tickTime} tabular`} dateTime={tick.ts}>
                      {new Date(tick.ts).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                    <div className={styles.tickBody}>
                      <strong className={styles.tickScore}>{tick.rawTitle}</strong>
                      <span className={styles.tickNote}>{tick.note}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {tab === 'chat' && (
            <section aria-label="Live fan chat">
              <ChatPanel
                matchId={data.chatMatchId}
                messages={chat}
                loading={chatQuery.isLoading}
              />
            </section>
          )}

          {tab === 'ask' && (
            <section className={styles.askPanel} aria-label="Ask about this live match">
              <h2 className="section-title">Ask about this match</h2>
              <p className={styles.askSub}>
                Answers stay grounded strictly in the live scoreline data for {match.teamA} vs{' '}
                {match.teamB}.
              </p>

              <div className={styles.chips}>
                {QUICK_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className={styles.chip}
                    disabled={asking}
                    onClick={() => void submitQuestion(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAskSubmit} className={styles.askForm}>
                <label htmlFor="live-ask-input" className="sr-only">
                  Ask a question about this live match
                </label>
                <input
                  id="live-ask-input"
                  type="text"
                  className={styles.askInput}
                  placeholder="Ask about score, batting side, lead, or wickets..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  maxLength={240}
                />
                <button type="submit" className="btn btn-primary" disabled={asking || !question.trim()}>
                  {asking ? 'Checking...' : 'Ask'}
                </button>
              </form>

              {qaHistory.length > 0 && (
                <ul className={styles.qaList}>
                  {qaHistory.map((item, i) => (
                    <li key={i} className={styles.qaItem}>
                      <p className={styles.qaQ}>{item.q}</p>
                      <p className={styles.qaA}>{item.a}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        <aside className={styles.rail} aria-label="Match telemetry and live switcher">
          <div className={styles.telemetry}>
            <h2 className="section-title">Match State</h2>
            <dl className={styles.dl}>
              <div>
                <dt>Status</dt>
                <dd>{match.status === 'live' ? 'In play' : 'Scheduled'}</dd>
              </div>
              <div>
                <dt>Batting</dt>
                <dd>
                  {match.teamABatting
                    ? match.teamA
                    : match.teamBBatting
                      ? match.teamB
                      : 'Waiting for play'}
                </dd>
              </div>
              {data.wicketsInHand !== null && (
                <div>
                  <dt>Wickets in hand</dt>
                  <dd className="tabular">{data.wicketsInHand}</dd>
                </div>
              )}
              {data.leadOrTrail && (
                <div>
                  <dt>Situation</dt>
                  <dd>{data.leadOrTrail}</dd>
                </div>
              )}
              <div>
                <dt>Feed</dt>
                <dd>{match.source}</dd>
              </div>
            </dl>
          </div>

          <div className={styles.switcher}>
            <h2 className="section-title">Switch Live Match</h2>
            <ul className={styles.switchList}>
              {data.otherLive.map((other) => (
                <li key={other.id}>
                  <Link to={`/live/${other.id}`} className={styles.switchLink}>
                    <span className={styles.switchLine}>
                      <span data-batting={other.teamABatting}>{other.teamA}</span>
                      <strong className="tabular">
                        {other.teamAScore ?? '-'}
                        {other.teamABatting ? '*' : ''}
                      </strong>
                    </span>
                    <span className={styles.switchLine}>
                      <span data-batting={other.teamBBatting}>{other.teamB}</span>
                      <strong className="tabular">
                        {other.teamBScore ?? '-'}
                        {other.teamBBatting ? '*' : ''}
                      </strong>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </main>
  );
}
