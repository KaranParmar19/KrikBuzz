import { Scoreboard } from '../components/Scoreboard';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import styles from './MatchListPage.module.css';

export function MatchListPage() {
  useEffect(() => {
    document.title = 'Live matches | Krikbuzz Live';
  }, []);

  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: api.listMatches,
    refetchInterval: 5000,
  });

  return (
    <main id="main-content" className={styles.page}>
      <div className={styles.intro}>
        <p className="kicker">Krikbuzz Live</p>
        <h1 className={styles.title}>Matches</h1>
      </div>

      {matchesQuery.isLoading ? (
        <div className="panel" role="status">
          Loading live matches...
        </div>
      ) : matchesQuery.isError ? (
        <div className="panel" role="alert">
          <p className="alert-error" style={{ marginBottom: 12 }}>
            Could not reach Krikbuzz right now. Check your connection and try again.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void matchesQuery.refetch()}
          >
            Retry now
          </button>
        </div>
      ) : !matchesQuery.data || matchesQuery.data.matches.length === 0 ? (
        <div className="panel">No live matches are scheduled yet.</div>
      ) : (
        <div className={styles.grid}>
          {matchesQuery.data.matches.map((m) => (
            <Link key={m.id} to={`/m/${m.id}`} className={styles.card}>
              <Scoreboard detail={m} score={m.score} status={m.status} />
              <div className={styles.foot}>
                <b>{m.title}</b>
                <span>Follow live &nbsp;→</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
