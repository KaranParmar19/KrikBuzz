import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import styles from './LiveScoresTicker.module.css';

export function LiveScoresTicker() {
  const query = useQuery({
    queryKey: ['live-scores'],
    queryFn: () => api.liveScores(false),
    refetchInterval: 60_000,
    staleTime: 45_000,
    retry: 1,
  });

  const liveMatches = (query.data?.matches ?? []).filter((m) => m.status === 'live').slice(0, 8);
  const displayMatches =
    liveMatches.length > 0 ? liveMatches : (query.data?.matches ?? []).slice(0, 6);

  if (query.isError || (!query.isLoading && displayMatches.length === 0)) {
    return null;
  }

  return (
    <div className={styles.bar} role="region" aria-label="Live international cricket scores">
      <div className={styles.inner}>
        <div className={styles.brand}>
          <span className={styles.dot} aria-hidden="true" />
          <span>Live feed</span>
        </div>

        <div className={styles.track}>
          {query.isLoading ? (
            <span className={styles.loading}>Loading live ESPNcricinfo scores...</span>
          ) : (
            displayMatches.map((m) => (
              <Link
                key={m.id}
                to={`/live/${m.id}`}
                className={styles.item}
                aria-label={`Open live match ${m.rawTitle}`}
              >
                <span className={styles.side}>
                  <span className={m.teamABatting ? styles.batting : undefined}>{m.teamA}</span>
                  {m.teamAScore && (
                    <strong className="tabular">
                      {m.teamAScore}
                      {m.teamABatting ? '*' : ''}
                    </strong>
                  )}
                </span>
                <span className={styles.vs}>v</span>
                <span className={styles.side}>
                  <span className={m.teamBBatting ? styles.batting : undefined}>{m.teamB}</span>
                  {m.teamBScore && (
                    <strong className="tabular">
                      {m.teamBScore}
                      {m.teamBBatting ? '*' : ''}
                    </strong>
                  )}
                </span>
              </Link>
            ))
          )}
        </div>

        <Link to="/matches" className={styles.more}>
          All scores
        </Link>
      </div>
    </div>
  );
}
