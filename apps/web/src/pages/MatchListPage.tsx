import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { LiveExternalMatch } from '@krikbuzz/shared';
import { api } from '../lib/api';
import { formatRelativeAge } from '../lib/offline';
import { deriveTeamCode } from '../lib/winProbability';
import { useAuthStore } from '../stores/auth';
import { getWatchedLiveId, isDemoAccount, setWatchedLiveId } from '../lib/watchedMatch';
import styles from './MatchListPage.module.css';

export function MatchListPage() {
  const user = useAuthStore((s) => s.user);
  const demoAccess = isDemoAccount(user);

  const [liveFilter, setLiveFilter] = useState<'live' | 'all'>('live');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [selectedLiveId, setSelectedLiveId] = useState<string | null>(() => getWatchedLiveId());

  useEffect(() => {
    document.title = 'Krikbuzz Live | World Cricket Wire';
  }, []);

  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: api.listMatches,
    enabled: demoAccess,
    refetchInterval: 5000,
  });

  const liveFeedQuery = useQuery({
    queryKey: ['live-scores'],
    queryFn: () => api.liveScores(false),
    refetchInterval: 60_000,
    staleTime: 45_000,
  });

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await api.liveScores(true);
      await liveFeedQuery.refetch();
    } finally {
      setRefreshing(false);
    }
  };

  const allExternal = useMemo(() => liveFeedQuery.data?.matches ?? [], [liveFeedQuery.data]);
  const liveExternal = useMemo(
    () => allExternal.filter((m) => m.status === 'live'),
    [allExternal],
  );
  const towerMatches = useMemo(
    () => (liveExternal.length > 0 ? liveExternal : allExternal).slice(0, 6),
    [liveExternal, allExternal],
  );

  const spotlight: LiveExternalMatch | null = useMemo(() => {
    if (towerMatches.length === 0) return null;
    if (selectedLiveId) {
      const found = towerMatches.find((m) => m.id === selectedLiveId);
      if (found) return found;
    }
    return towerMatches[0] ?? null;
  }, [towerMatches, selectedLiveId]);

  useEffect(() => {
    if (spotlight?.id) {
      setWatchedLiveId(spotlight.id);
    }
  }, [spotlight?.id]);

  const filteredExternal = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allExternal.filter((m) => {
      if (liveFilter === 'live' && m.status !== 'live') return false;
      if (!q) return true;
      return (
        m.teamA.toLowerCase().includes(q) ||
        m.teamB.toLowerCase().includes(q) ||
        m.rawTitle.toLowerCase().includes(q)
      );
    });
  }, [allExternal, liveFilter, search]);

  const spotlightScoreA = spotlight?.teamAScore
    ? `${spotlight.teamAScore}${spotlight.teamABatting ? '*' : ''}`
    : 'Yet to bat';
  const spotlightScoreB = spotlight?.teamBScore
    ? `${spotlight.teamBScore}${spotlight.teamBBatting ? '*' : ''}`
    : 'Yet to bat';

  return (
    <main id="main-content" className={styles.root}>
      {/* BAND 1: Full-bleed floodlit stadium stage + interactive F1-style timing tower */}
      <section className={styles.stageBand} aria-label="Live world cricket spotlight">
        <img
          className={styles.stageArt}
          src={spotlight?.teamBBatting ? '/heatwave.webp' : '/monsoon.webp'}
          alt=""
          width={960}
          height={540}
          fetchPriority="high"
        />
        <div className={styles.stageInner}>
          <div className={styles.spotlight}>
            <div className={styles.dateline}>
              <span className={styles.liveSignal} data-live={liveExternal.length > 0}>
                {liveExternal.length > 0 ? `${liveExternal.length} LIVE NOW` : 'WORLD WIRE'}
              </span>
              <span>ESPNCRICINFO LIVE FEED</span>
              {liveFeedQuery.data?.updatedAt && (
                <span>UPDATED {formatRelativeAge(liveFeedQuery.data.updatedAt).toUpperCase()}</span>
              )}
            </div>

            {liveFeedQuery.isLoading ? (
              <div className={styles.stageState} role="status">
                <h1>Connecting to live cricket wire...</h1>
                <p>Pulling active international and domestic scorelines from ESPNcricinfo.</p>
              </div>
            ) : liveFeedQuery.isError || !spotlight ? (
              <div className={styles.stageState} role="alert">
                <h1>World cricket wire unavailable</h1>
                <p>Could not reach the live feed right now. Interactive match centres remain active below.</p>
                <button
                  type="button"
                  className={styles.stageAction}
                  onClick={() => void handleManualRefresh()}
                >
                  Retry live feed
                </button>
              </div>
            ) : (
              <div key={spotlight.id} className={styles.spotlightBody}>
                <h1 className={styles.stageTitle}>
                  <span className={styles.stageRow} data-batting={spotlight.teamABatting}>
                    <span className={styles.stageTeam}>{spotlight.teamA}</span>
                    <strong className={`${styles.stageScore} tabular`}>{spotlightScoreA}</strong>
                  </span>
                  <span className={styles.stageDivider} aria-hidden="true" />
                  <span className={styles.stageRow} data-batting={spotlight.teamBBatting}>
                    <span className={styles.stageTeam}>{spotlight.teamB}</span>
                    <strong className={`${styles.stageScore} tabular`}>{spotlightScoreB}</strong>
                  </span>
                </h1>

                <div className={styles.stageFooter}>
                  <Link to={`/live/${spotlight.id}?view=ballbyball`} className={styles.stageAction}>
                    Ball-by-ball live →
                  </Link>
                  {demoAccess ? (
                    <a href="#match-centres" className={styles.stageJump}>
                      Demo sandbox ↓
                    </a>
                  ) : (
                    <Link to={`/live/${spotlight.id}?view=scorecard`} className={styles.stageJump}>
                      Full scorecard →
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>

          <aside className={styles.tower} aria-label="Live match timing tower">
            <header className={styles.towerHead}>
              <span>TIMING TOWER</span>
              <span>SELECT MATCH</span>
            </header>
            {towerMatches.length === 0 ? (
              <p className={styles.towerEmpty}>
                {liveFeedQuery.isLoading ? 'Loading active fixtures...' : 'No active matches in tower.'}
              </p>
            ) : (
              <ol className={styles.towerList}>
                {towerMatches.map((m, idx) => {
                  const active = spotlight?.id === m.id;
                  const num = String(idx + 1).padStart(2, '0');
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        className={styles.towerBtn}
                        data-active={active}
                        aria-pressed={active}
                        onClick={() => {
                          setSelectedLiveId(m.id);
                          setWatchedLiveId(m.id);
                        }}
                      >
                        <span className={`${styles.towerNum} tabular`}>{num}</span>
                        <span className={styles.towerMatch}>
                          <span className={styles.towerLine}>
                            <span data-batting={m.teamABatting}>{m.teamA}</span>
                            <b className="tabular">
                              {m.teamAScore ?? '-'}
                              {m.teamABatting ? '*' : ''}
                            </b>
                          </span>
                          <span className={styles.towerLine}>
                            <span data-batting={m.teamBBatting}>{m.teamB}</span>
                            <b className="tabular">
                              {m.teamBScore ?? '-'}
                              {m.teamBBatting ? '*' : ''}
                            </b>
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>
        </div>
      </section>

      {/* BAND 2: Demo Sandbox (shown ONLY when signed in with a demo/admin test account) */}
      {demoAccess && (
        <section
          id="match-centres"
          className={styles.runwaySection}
          aria-labelledby="centres-heading"
        >
          <div className={styles.runwayRail}>
            <h2 id="centres-heading" className="section-title">
              Demo Sandbox
            </h2>
            <p className={styles.railHeadline}>Simulated test rooms</p>
            <p className={styles.railDeck}>
              Unlocked for your test account. Stress-test WebSocket delivery streams, win
              probability curves, over predictions, and moderated chat without waiting for live
              overs.
            </p>
          </div>

          <div className={styles.runwayList}>
            {matchesQuery.isLoading ? (
              <p className={styles.inlineState} role="status">
                Loading demo rooms...
              </p>
            ) : matchesQuery.isError ? (
              <div className={styles.inlineState} role="alert">
                <p>Could not load demo rooms right now.</p>
                <button
                  type="button"
                  className={styles.ruleBtn}
                  onClick={() => void matchesQuery.refetch()}
                >
                  Retry now
                </button>
              </div>
            ) : !matchesQuery.data || matchesQuery.data.matches.length === 0 ? (
              <p className={styles.inlineState}>No simulated demo rooms are active right now.</p>
            ) : (
              matchesQuery.data.matches.map((m, idx) => {
                const codeA = deriveTeamCode(m.teamA, m.teamACode);
                const codeB = deriveTeamCode(m.teamB, m.teamBCode);
                const battingIsA = !m.score || m.score.battingTeam === m.teamA;
                const oversDone = m.score ? m.score.legalBalls / Math.max(1, m.formatOvers * 6) : 0;
                const pct = Math.min(100, Math.round(oversDone * 100));
                const scoreText = m.score ? `${m.score.runs}/${m.score.wickets}` : '0/0';
                const oversText = m.score ? `${m.score.overs}/${m.formatOvers} ov` : `0.0/${m.formatOvers} ov`;

                return (
                  <Link key={m.id} to={`/m/${m.id}`} className={styles.runwayRow}>
                    <span className={`${styles.runwayIdx} tabular`}>
                      {String(idx + 1).padStart(2, '0')}
                    </span>

                    <div className={styles.runwayMain}>
                      <div className={styles.runwayMeta}>
                        <span className={styles.runwayStatus} data-live={m.status === 'live'}>
                          DEMO · {m.status === 'live' ? 'LIVE' : m.status.toUpperCase()}
                        </span>
                        <span>T{m.formatOvers}</span>
                        {m.series && <span>{m.series}</span>}
                      </div>

                      <div className={styles.runwayMatchup}>
                        <span className={battingIsA ? styles.activeSide : undefined}>
                          <abbr title={m.teamA}>{codeA}</abbr> {m.teamA}
                        </span>
                        <span className={styles.runwayVs}>vs</span>
                        <span className={!battingIsA ? styles.activeSide : undefined}>
                          <abbr title={m.teamB}>{codeB}</abbr> {m.teamB}
                        </span>
                      </div>

                      {m.venue && <p className={styles.runwayVenue}>{m.venue}</p>}
                    </div>

                    <div className={styles.runwayScoreCol}>
                      <div className={styles.runwayNumbers}>
                        <strong className="tabular">{scoreText}</strong>
                        <span className="tabular">{oversText}</span>
                      </div>
                      <div className={styles.progressTrack} aria-hidden="true">
                        <span style={{ width: `${pct}%` }} />
                      </div>
                      <span className={styles.enterCue}>Open sandbox →</span>
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* BAND 3: Full-width Swiss broadsheet wire ledger (zero cards) */}
      <section className={styles.wireSection} aria-labelledby="world-wire-heading">
        <div className={styles.wireHeader}>
          <div>
            <h2 id="world-wire-heading" className="section-title">
              World Wire
            </h2>
            <p className={styles.wireSub}>
              {liveFeedQuery.data?.source ?? 'ESPNcricinfo Live RSS'}
              {liveFeedQuery.data?.updatedAt
                ? ` · updated ${formatRelativeAge(liveFeedQuery.data.updatedAt)}`
                : ''}
              {liveFeedQuery.data?.stale ? ' (cached)' : ''}
            </p>
          </div>

          <div className={styles.wireControls}>
            <div className={styles.wireTabs} role="group" aria-label="Filter world fixtures">
              <button
                type="button"
                className={styles.wireTab}
                data-active={liveFilter === 'live'}
                aria-pressed={liveFilter === 'live'}
                onClick={() => setLiveFilter('live')}
              >
                Live ({liveExternal.length})
              </button>
              <button
                type="button"
                className={styles.wireTab}
                data-active={liveFilter === 'all'}
                aria-pressed={liveFilter === 'all'}
                onClick={() => setLiveFilter('all')}
              >
                All fixtures ({allExternal.length})
              </button>
            </div>

            <label htmlFor="wire-search" className="sr-only">
              Filter fixtures by team name
            </label>
            <input
              id="wire-search"
              type="search"
              className={styles.wireSearch}
              placeholder="Filter team..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            <button
              type="button"
              className={styles.ruleBtn}
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
            >
              {refreshing ? 'Syncing...' : 'Refresh wire'}
            </button>
          </div>
        </div>

        {liveFeedQuery.isLoading ? (
          <p className={styles.inlineState} role="status">
            Loading world fixtures...
          </p>
        ) : filteredExternal.length === 0 ? (
          <p className={styles.inlineState}>
            {search.trim()
              ? `No fixtures matching "${search.trim()}". Clear the filter to view all ${allExternal.length} fixtures.`
              : 'No matches currently live in this filter. Switch to All fixtures to see today’s schedule.'}
          </p>
        ) : (
          <ul className={styles.ledger}>
            {filteredExternal.map((m) => (
              <li key={m.id} className={styles.ledgerRow}>
                <span className={styles.ledgerStatus} data-live={m.status === 'live'}>
                  {m.status === 'live' ? 'LIVE' : 'SCHED'}
                </span>

                <span className={styles.ledgerSide} data-batting={m.teamABatting}>
                  <span className={styles.ledgerTeam}>
                    {m.teamA}
                    {m.teamABatting ? ' *' : ''}
                  </span>
                  <strong className="tabular">{m.teamAScore ?? 'Yet to bat'}</strong>
                </span>

                <span className={styles.ledgerVs} aria-hidden="true">
                  v
                </span>

                <span className={styles.ledgerSide} data-batting={m.teamBBatting}>
                  <span className={styles.ledgerTeam}>
                    {m.teamB}
                    {m.teamBBatting ? ' *' : ''}
                  </span>
                  <strong className="tabular">{m.teamBScore ?? 'Yet to bat'}</strong>
                </span>

                <Link to={`/live/${m.id}`} className={styles.ledgerLink}>
                  Open live →
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
