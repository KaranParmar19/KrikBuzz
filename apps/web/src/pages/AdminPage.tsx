import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { SimulateForceOutcome } from '@krikbuzz/shared';
import { api, ApiError } from '../lib/api';
import { useAuthStore } from '../stores/auth';
import styles from './AdminPage.module.css';

const FORCE_OPTIONS: SimulateForceOutcome[] = ['0', '1', '2', '3', '4', '6', 'W', 'wd', 'nb'];

export function AdminPage() {
  const user = useAuthStore((s) => s.user);
  const [intervalMs, setIntervalMs] = useState(2500);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Admin controls | Krikbuzz Live';
  }, []);

  const statsQuery = useQuery({
    queryKey: ['admin-stats'],
    queryFn: api.adminStats,
    enabled: user?.role === 'admin',
    refetchInterval: 3000,
  });

  const simMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.simulate>[1]) => api.simulate('demo', payload),
    onSuccess: (_res, vars) => {
      setMessage(`Action "${vars.action}" completed.`);
      void statsQuery.refetch();
    },
    onError: (err) => {
      setMessage(err instanceof ApiError ? err.message : 'Simulation command failed.');
    },
  });

  if (!user || user.role !== 'admin') {
    return (
      <main id="main-content" className={styles.page}>
        <section className="panel">
          <h1 className={styles.title} style={{ marginBottom: 8 }}>
            Admin access required
          </h1>
          <p style={{ marginBottom: 16 }}>
            Sign in with an administrator account to control the demo match simulator.
          </p>
          <Link to="/login" className="btn btn-primary">
            Log in
          </Link>
        </section>
      </main>
    );
  }

  const stats = statsQuery.data;

  return (
    <main id="main-content" className={styles.page}>
      <div className={styles.mast}>
        <p className="kicker">Match administration</p>
        <h1 className={styles.title}>Simulator controls</h1>
        <Link to="/">Watch match →</Link>
      </div>

      {statsQuery.isLoading ? (
        <div className="panel" role="status">
          Loading instance stats...
        </div>
      ) : stats ? (
        <section className={styles.statsGrid} aria-label="Live server stats">
          <div className={styles.statItem}>
            <div className={styles.statLabel}>Instance</div>
            <div className={styles.statValue}>{stats.instanceId}</div>
          </div>
          <div className={styles.statItem}>
            <div className={styles.statLabel}>Bus mode</div>
            <div className={styles.statValue}>{stats.busMode}</div>
          </div>
          <div className={styles.statItem}>
            <div className={styles.statLabel}>Simulator leader</div>
            <div className={styles.statValue}>{stats.isLeader ? 'Yes' : 'No'}</div>
          </div>
          <div className={styles.statItem}>
            <div className={styles.statLabel}>Connections (aggregate)</div>
            <div className={`${styles.statValue} tabular`}>{stats.connections.demoAggregate}</div>
          </div>
        </section>
      ) : (
        <div role="alert" className="alert-error">
          Unable to load match stats.{' '}
          <button className="btn" onClick={() => void statsQuery.refetch()}>
            Retry
          </button>
        </div>
      )}

      <section className="panel">
        <h2 style={{ fontSize: '1.35rem', marginBottom: 12 }}>Playback</h2>
        <div className={styles.btnRow} style={{ marginBottom: 16 }}>
          <button
            type="button"
            disabled={simMutation.isPending}
            className="btn btn-primary"
            onClick={() => simMutation.mutate({ action: 'step', count: 1 })}
          >
            Bowl 1 ball
          </button>
          <button
            type="button"
            disabled={simMutation.isPending}
            className="btn"
            onClick={() => simMutation.mutate({ action: 'step', count: 6 })}
          >
            Bowl 6 balls
          </button>
          <button
            type="button"
            disabled={simMutation.isPending}
            className="btn"
            onClick={() => simMutation.mutate({ action: 'pause' })}
          >
            Pause (60s max)
          </button>
          <button
            type="button"
            disabled={simMutation.isPending}
            className="btn"
            onClick={() => simMutation.mutate({ action: 'resume' })}
          >
            Resume
          </button>
          <button
            type="button"
            disabled={simMutation.isPending}
            className="btn"
            onClick={() => simMutation.mutate({ action: 'new_cycle' })}
          >
            Start new cycle
          </button>
        </div>

        <div className="field" style={{ maxWidth: 340, marginBottom: 16 }}>
          <label htmlFor="sim-speed">Ball interval: {intervalMs} ms</label>
          <input
            id="sim-speed"
            type="range"
            min={500}
            max={3000}
            step={250}
            value={intervalMs}
            onChange={(e) => setIntervalMs(Number(e.target.value))}
          />
          <button
            type="button"
            disabled={simMutation.isPending}
            className="btn"
            onClick={() => simMutation.mutate({ action: 'speed', intervalMs })}
          >
            Apply speed
          </button>
        </div>

        <h3 style={{ fontSize: '1.15rem', marginBottom: 8 }}>Force next ball</h3>
        <div className={styles.btnRow}>
          {FORCE_OPTIONS.map((outcome) => (
            <button
              key={outcome}
              type="button"
              disabled={simMutation.isPending}
              className="btn"
              onClick={() => simMutation.mutate({ action: 'step', count: 1, force: outcome })}
            >
              {outcome}
            </button>
          ))}
        </div>

        {message && (
          <div
            className={simMutation.isError ? 'alert-error' : 'alert-success'}
            style={{ marginTop: 14 }}
            role="status"
          >
            {message}
          </div>
        )}
      </section>
    </main>
  );
}
