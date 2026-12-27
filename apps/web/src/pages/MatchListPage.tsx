import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { LiveExternalMatch, LiveMatchCategory } from '@krikbuzz/shared';
import { api } from '../lib/api';
import { formatRelativeAge } from '../lib/offline';
import { deriveTeamCode } from '../lib/winProbability';
import { useAuthStore } from '../stores/auth';
import { getWatchedLiveId, isDemoAccount, setWatchedLiveId } from '../lib/watchedMatch';
import styles from './MatchListPage.module.css';

type CategoryFilter = 'all' | LiveMatchCategory;

const CATEGORY_META: Record<LiveMatchCategory, { label: string; tag: string; order: number }> = {
  international: { label: 'International', tag: 'International', order: 0 },
  women: { label: "Women's", tag: "Women's", order: 1 },
  league: { label: 'T20 & Leagues', tag: 'T20 League', order: 2 },
  domestic: { label: 'Domestic & State', tag: 'Domestic', order: 3 },
};

interface TournamentGroup {
  key: string;
  seriesName: string;
  country: string;
  category: LiveMatchCategory;
  matches: LiveExternalMatch[];
  liveCount: number;
  subGroups: Array<{ label: string; count: number }>;
}

const DEFAULT_VISIBLE_LIMIT = 4;

function RevealBand({
  children,
  className,
  ariaLabel,
  delayMs = 0,
}: {
  children: React.ReactNode;
  className?: string;
  ariaLabel: string;
  delayMs?: number;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '0px 0px -40px 0px', threshold: 0.05 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={ref}
      className={className}
      aria-label={ariaLabel}
      data-revealed={visible}
      style={{ transitionDelay: `${delayMs}ms` }}
    >
      {children}
    </section>
  );
}

export function MatchListPage() {
  const user = useAuthStore((s) => s.user);
  const demoAccess = isDemoAccount(user);

  const [liveFilter, setLiveFilter] = useState<'live' | 'all'>('live');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [countryFilter, setCountryFilter] = useState<string>('all');
  const [subGroupByTournament, setSubGroupByTournament] = useState<Record<string, string>>({});
  const [expandedTournaments, setExpandedTournaments] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [selectedLiveId, setSelectedLiveId] = useState<string | null>(() => getWatchedLiveId());

  useEffect(() => {
    document.title = 'Krikbuzz Live | Live Cricket Scores';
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

  // Step 1: Status scope (Live vs All)
  const statusScoped = useMemo(() => {
    if (liveFilter === 'live') return allExternal.filter((m) => m.status === 'live');
    return allExternal;
  }, [allExternal, liveFilter]);

  // Category counts for format filter tabs
  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: statusScoped.length,
      international: 0,
      women: 0,
      league: 0,
      domestic: 0,
    };
    for (const m of statusScoped) {
      const cat = m.category ?? 'domestic';
      counts[cat] += 1;
    }
    return counts;
  }, [statusScoped]);

  // Step 2: Category scope
  const categoryScoped = useMemo(() => {
    if (categoryFilter === 'all') return statusScoped;
    return statusScoped.filter((m) => (m.category ?? 'domestic') === categoryFilter);
  }, [statusScoped, categoryFilter]);

  // Country index derived from active category
  const countryOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of categoryScoped) {
      const c = m.country || 'International';
      map.set(c, (map.get(c) ?? 0) + 1);
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([country, count]) => ({ country, count }));
  }, [categoryScoped]);

  const effectiveCountry = useMemo(() => {
    if (countryFilter === 'all') return 'all';
    return countryOptions.some((c) => c.country === countryFilter) ? countryFilter : 'all';
  }, [countryFilter, countryOptions]);

  // Step 3: Country + Search filter
  const filteredExternal = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categoryScoped.filter((m) => {
      if (effectiveCountry !== 'all' && (m.country || 'International') !== effectiveCountry) {
        return false;
      }
      if (!q) return true;
      return (
        m.teamA.toLowerCase().includes(q) ||
        m.teamB.toLowerCase().includes(q) ||
        (m.series ?? '').toLowerCase().includes(q) ||
        (m.country ?? '').toLowerCase().includes(q) ||
        (m.groupLabel ?? '').toLowerCase().includes(q) ||
        m.rawTitle.toLowerCase().includes(q)
      );
    });
  }, [categoryScoped, effectiveCountry, search]);

  // Step 4: Group by Tournament -> Country -> Division/State Group
  const tournamentGroups = useMemo<TournamentGroup[]>(() => {
    const map = new Map<string, TournamentGroup>();
    for (const m of filteredExternal) {
      const category = m.category ?? 'domestic';
      const country = m.country || 'International';
      const seriesName = m.series?.trim() || `${country} ${CATEGORY_META[category].label}`;
      const key = `${category}::${country}::${seriesName}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          seriesName,
          country,
          category,
          matches: [],
          liveCount: 0,
          subGroups: [],
        };
        map.set(key, group);
      }
      group.matches.push(m);
      if (m.status === 'live') group.liveCount += 1;
    }

    const list = [...map.values()];
    for (const group of list) {
      const subMap = new Map<string, number>();
      for (const m of group.matches) {
        const lbl = m.groupLabel?.trim();
        if (lbl && /\b(group|elite|plate|pool|zone|division|final|semi|quarter)\b/i.test(lbl)) {
          subMap.set(lbl, (subMap.get(lbl) ?? 0) + 1);
        }
      }
      if (subMap.size >= 2) {
        group.subGroups = [...subMap.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([label, count]) => ({ label, count }));
      }
    }

    list.sort((a, b) => {
      const ordA = CATEGORY_META[a.category].order;
      const ordB = CATEGORY_META[b.category].order;
      if (ordA !== ordB) return ordA - ordB;
      if (a.liveCount !== b.liveCount) return b.liveCount - a.liveCount;
      return a.seriesName.localeCompare(b.seriesName);
    });

    return list;
  }, [filteredExternal]);

  const spotlightScoreA = spotlight?.teamAScore
    ? `${spotlight.teamAScore}${spotlight.teamABatting ? '*' : ''}`
    : 'Yet to bat';
  const spotlightScoreB = spotlight?.teamBScore
    ? `${spotlight.teamBScore}${spotlight.teamBBatting ? '*' : ''}`
    : 'Yet to bat';

  const hasActiveDrilldown =
    Boolean(search.trim()) || effectiveCountry !== 'all' || categoryFilter !== 'all';

  return (
    <main id="main-content" className={styles.root}>
      {/* BAND 1: Full-bleed floodlit stadium stage + interactive timing tower */}
      <section className={styles.stageBand} aria-label="Featured live match">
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
                {liveExternal.length > 0 ? `${liveExternal.length} live` : 'Live scores'}
              </span>
              {spotlight?.series && (
                <span>
                  {spotlight.series}
                  {spotlight.groupLabel ? ` · ${spotlight.groupLabel}` : ''}
                </span>
              )}
              {liveFeedQuery.data?.updatedAt && (
                <span>Updated {formatRelativeAge(liveFeedQuery.data.updatedAt)}</span>
              )}
            </div>

            {liveFeedQuery.isLoading ? (
              <div className={styles.stageState} role="status">
                <h1>Loading live cricket scores...</h1>
                <p>Pulling today's international, league, and domestic scorecards.</p>
              </div>
            ) : liveFeedQuery.isError || !spotlight ? (
              <div className={styles.stageState} role="alert">
                <h1>Live score feed unavailable</h1>
                <p>Couldn't load today's matches right now. Try refreshing in a moment.</p>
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
                    Open ball-by-ball
                  </Link>
                  {demoAccess ? (
                    <a href="#match-centres" className={styles.stageJump}>
                      Demo rooms
                    </a>
                  ) : (
                    <Link to={`/live/${spotlight.id}?view=scorecard`} className={styles.stageJump}>
                      View scorecard
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>

          <aside className={styles.tower} aria-label="Featured live matches">
            <header className={styles.towerHead}>
              <span>Featured live</span>
              <span>Select match</span>
            </header>
            {towerMatches.length === 0 ? (
              <p className={styles.towerEmpty}>
                {liveFeedQuery.isLoading ? 'Loading active fixtures...' : 'No live matches right now.'}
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
              Demo Rooms
            </h2>
            <p className={styles.railHeadline}>Practice match rooms</p>
            <p className={styles.railDeck}>
              Signed in with a test account. Try ball-by-ball updates, win probability, over
              predictions, and fan chat without waiting for a live over.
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
                  Retry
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
                          Demo · {m.status === 'live' ? 'Live' : m.status}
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
                      <span className={styles.enterCue}>Open room</span>
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* BAND 3: Asymmetric Broadsheet Scores by Series, Country & State */}
      <section className={styles.wireSection} aria-labelledby="world-wire-heading">
        <div className={styles.wireHeader}>
          <div className={styles.wireTitleGroup}>
            <h2 id="world-wire-heading" className={styles.wireHeading}>
              Live Scores
            </h2>
            <p className={styles.wireSub}>
              {liveExternal.length} live right now
              {liveFeedQuery.data?.updatedAt
                ? ` · updated ${formatRelativeAge(liveFeedQuery.data.updatedAt)}`
                : ''}
              {liveFeedQuery.data?.stale ? ' (cached)' : ''}
            </p>
          </div>

          <div className={styles.wireControls}>
            <div className={styles.statusSwitch} role="group" aria-label="Filter live or all matches">
              <button
                type="button"
                className={styles.statusBtn}
                data-active={liveFilter === 'live'}
                aria-pressed={liveFilter === 'live'}
                onClick={() => setLiveFilter('live')}
              >
                Live ({liveExternal.length})
              </button>
              <button
                type="button"
                className={styles.statusBtn}
                data-active={liveFilter === 'all'}
                aria-pressed={liveFilter === 'all'}
                onClick={() => setLiveFilter('all')}
              >
                All ({allExternal.length})
              </button>
            </div>

            <label htmlFor="wire-search" className="sr-only">
              Search team, state, or tournament
            </label>
            <input
              id="wire-search"
              type="search"
              className={styles.wireSearch}
              placeholder="Search team, state, or series"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onFocus={(e) =>
                e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
              }
            />

            <button
              type="button"
              className={styles.ruleBtn}
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
            >
              {refreshing ? 'Updating...' : 'Refresh'}
            </button>
          </div>
        </div>

        {/* Unified Filter Bar: Category tabs + Country index */}
        <div className={styles.filterDock}>
          <div className={styles.scopeBar} role="tablist" aria-label="Filter by cricket format">
            {(
              [
                { id: 'all', label: 'All', count: categoryCounts.all },
                { id: 'international', label: 'International', count: categoryCounts.international },
                { id: 'league', label: 'T20 & Leagues', count: categoryCounts.league },
                { id: 'domestic', label: 'Domestic & State', count: categoryCounts.domestic },
                ...(categoryCounts.women > 0
                  ? [{ id: 'women' as const, label: "Women's", count: categoryCounts.women }]
                  : []),
              ] as Array<{ id: CategoryFilter; label: string; count: number }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={categoryFilter === item.id}
                className={styles.scopeTab}
                onClick={() => {
                  setCategoryFilter(item.id);
                  setCountryFilter('all');
                }}
              >
                <span>{item.label}</span>
                <b className="tabular">{item.count}</b>
              </button>
            ))}
          </div>

          {countryOptions.length > 1 && (
            <div className={styles.countryBar} role="group" aria-label="Filter by country">
              <button
                type="button"
                className={styles.countryBtn}
                data-active={effectiveCountry === 'all'}
                aria-pressed={effectiveCountry === 'all'}
                onClick={() => setCountryFilter('all')}
              >
                All countries
              </button>
              {countryOptions.map((c) => (
                <button
                  key={c.country}
                  type="button"
                  className={styles.countryBtn}
                  data-active={effectiveCountry === c.country}
                  aria-pressed={effectiveCountry === c.country}
                  onClick={() => setCountryFilter(c.country)}
                >
                  {c.country} <span className="tabular">({c.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {liveFeedQuery.isLoading ? (
          <p className={styles.inlineState} role="status">
            Loading live fixtures...
          </p>
        ) : tournamentGroups.length === 0 ? (
          <div className={styles.inlineState}>
            <p>
              {search.trim()
                ? `No matches found for "${search.trim()}". Clear the search or switch to All matches.`
                : 'No matches are active in this filter right now.'}
            </p>
            <button
              type="button"
              className={styles.ruleBtn}
              onClick={() => {
                setCategoryFilter('all');
                setCountryFilter('all');
                setSearch('');
              }}
            >
              Show all matches
            </button>
          </div>
        ) : (
          <div
            key={`${liveFilter}-${categoryFilter}-${effectiveCountry}`}
            className={styles.seriesStream}
          >
            {tournamentGroups.map((group, groupIdx) => {
              const activeSub = subGroupByTournament[group.key] ?? 'all';
              const effectiveSub =
                activeSub !== 'all' && group.subGroups.some((s) => s.label === activeSub)
                  ? activeSub
                  : 'all';

              const subFiltered =
                effectiveSub === 'all'
                  ? group.matches
                  : group.matches.filter((m) => m.groupLabel === effectiveSub);

              const shouldClamp =
                !hasActiveDrilldown &&
                effectiveSub === 'all' &&
                !expandedTournaments[group.key] &&
                subFiltered.length > DEFAULT_VISIBLE_LIMIT;

              const visibleMatches = shouldClamp
                ? subFiltered.slice(0, DEFAULT_VISIBLE_LIMIT)
                : subFiltered;

              return (
                <RevealBand
                  key={group.key}
                  className={styles.seriesBand}
                  ariaLabel={group.seriesName}
                  delayMs={Math.min(groupIdx * 55, 220)}
                >
                  {/* Sticky left column: Country, Series Name, Live count, and Division/State Group switcher */}
                  <div className={styles.seriesRail}>
                    <span className={styles.seriesOrigin}>
                      {group.country} · {CATEGORY_META[group.category].tag}
                    </span>
                    <h3 className={styles.seriesName}>{group.seriesName}</h3>
                    <p className={`${styles.seriesStat} tabular`}>
                      {group.liveCount > 0
                        ? `${group.liveCount} live`
                        : `${group.matches.length} scheduled`}
                      {group.matches.length > group.liveCount && group.liveCount > 0
                        ? ` · ${group.matches.length} total`
                        : ''}
                    </p>

                    {group.subGroups.length > 0 && (
                      <div
                        className={styles.groupPills}
                        role="group"
                        aria-label={`Filter ${group.seriesName} by division`}
                      >
                        <button
                          type="button"
                          className={styles.groupBtn}
                          data-active={effectiveSub === 'all'}
                          aria-pressed={effectiveSub === 'all'}
                          onClick={() =>
                            setSubGroupByTournament((prev) => ({ ...prev, [group.key]: 'all' }))
                          }
                        >
                          All ({group.matches.length})
                        </button>
                        {group.subGroups.map((sg) => (
                          <button
                            key={sg.label}
                            type="button"
                            className={styles.groupBtn}
                            data-active={effectiveSub === sg.label}
                            aria-pressed={effectiveSub === sg.label}
                            onClick={() =>
                              setSubGroupByTournament((prev) => ({ ...prev, [group.key]: sg.label }))
                            }
                          >
                            {sg.label} ({sg.count})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Right column: Generous, high-legibility full-row match links */}
                  <div className={styles.seriesMatches}>
                    <ul className={styles.matchList}>
                      {visibleMatches.map((m) => (
                        <li key={m.id}>
                          <Link
                            to={`/live/${m.id}?view=ballbyball`}
                            className={styles.matchRow}
                          >
                            <div className={styles.matchMeta}>
                              <span className={styles.liveLabel} data-live={m.status === 'live'}>
                                {m.status === 'live' ? 'Live' : 'Scheduled'}
                              </span>
                              {m.groupLabel && (
                                <span className={styles.stageText}>{m.groupLabel}</span>
                              )}
                            </div>

                            <div className={styles.teamsGrid}>
                              <div className={styles.teamSide} data-batting={m.teamABatting}>
                                <span className={styles.teamLabel}>
                                  {m.teamALogo && (
                                    <img
                                      src={m.teamALogo}
                                      alt=""
                                      width={24}
                                      height={24}
                                      className={styles.teamCrest}
                                      loading="lazy"
                                      onError={(e) => {
                                        e.currentTarget.style.display = 'none';
                                      }}
                                    />
                                  )}
                                  <span className={styles.teamText}>
                                    {m.teamA}
                                    {m.teamABatting ? ' *' : ''}
                                  </span>
                                </span>
                                <strong className={`${styles.teamScore} tabular`}>
                                  {m.teamAScore ?? 'Yet to bat'}
                                </strong>
                              </div>

                              <span className={styles.vsMark} aria-hidden="true">
                                v
                              </span>

                              <div className={styles.teamSide} data-batting={m.teamBBatting}>
                                <span className={styles.teamLabel}>
                                  {m.teamBLogo && (
                                    <img
                                      src={m.teamBLogo}
                                      alt=""
                                      width={24}
                                      height={24}
                                      className={styles.teamCrest}
                                      loading="lazy"
                                      onError={(e) => {
                                        e.currentTarget.style.display = 'none';
                                      }}
                                    />
                                  )}
                                  <span className={styles.teamText}>
                                    {m.teamB}
                                    {m.teamBBatting ? ' *' : ''}
                                  </span>
                                </span>
                                <strong className={`${styles.teamScore} tabular`}>
                                  {m.teamBScore ?? 'Yet to bat'}
                                </strong>
                              </div>
                            </div>
                          </Link>
                        </li>
                      ))}
                    </ul>

                    {subFiltered.length > DEFAULT_VISIBLE_LIMIT &&
                      !hasActiveDrilldown &&
                      effectiveSub === 'all' && (
                        <button
                          type="button"
                          className={styles.expandBtn}
                          onClick={() =>
                            setExpandedTournaments((prev) => ({
                              ...prev,
                              [group.key]: !prev[group.key],
                            }))
                          }
                        >
                          {expandedTournaments[group.key]
                            ? `Show fewer ${group.seriesName} matches`
                            : `Show all ${subFiltered.length} ${group.seriesName} matches`}
                        </button>
                      )}
                  </div>
                </RevealBand>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
