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
        <h1 className={styles.title}>Live match centre</h1>
        <p className={styles.subtitle}>
          Real-time ball-by-ball scoreboards, over predictions, fan chat, and grounded Q&amp;A.
        </p>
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
          <button type="button" className="btn btn-primary" onClick={() => void matchesQuery.refetch()}>
            Retry now
          </button>
        </div>
      ) : !matchesQuery.data || matchesQuery.data.matches.length === 0 ? (
        <div className="panel">No live matches are scheduled yet.</div>
      ) : (
        <div className={styles.grid}>
          {matchesQuery.data.matches.map((m) => (
            <Link key={m.id} to={`/m/${m.id}`} className={styles.card}>
              <div className={styles.cardTop}>
                <span className={styles.liveLabel}>
                  <span className={styles.liveDot} aria-hidden="true" />
                  Live
                </span>
                {m.isSimulated && <span className={styles.simTag}>Simulated demo match</span>}
              </div>
              <h2 className={styles.matchName}>{m.title}</h2>
              <div className={`${styles.score} tabular`}>
                {m.score ? `${m.score.runs}/${m.score.wickets}` : '0/0'}{' '}
                <span className={styles.meta}>({m.score?.overs ?? '0.0'} ov)</span>
              </div>
              <p className={`${styles.meta} tabular`}>
                {m.score?.battingTeam ?? m.teamA} batting · CRR{' '}
                {m.score ? m.score.runRate.toFixed(2) : '0.00'} · {m.formatOvers}-over format
              </p>
              <span className={`btn btn-primary ${styles.cta}`}>Open match centre</span>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
