import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PREDICTION_BUCKETS,
  type LeaderboardEntry,
  type PredictionBucket,
  type PredictionWindow,
} from '@krikbuzz/shared';
import { api, ApiError } from '../lib/api';
import { useAuthStore } from '../stores/auth';
import type { OverResultBanner } from '../stores/match';
import styles from './PredictPanel.module.css';

interface PredictPanelProps {
  matchId: string;
  cycle: number;
  predictionWindow: PredictionWindow | null;
  liveLeaderboard: LeaderboardEntry[];
  lastOverResult: OverResultBanner | null;
}

export function PredictPanel({
  matchId,
  cycle,
  predictionWindow,
  liveLeaderboard,
  lastOverResult,
}: PredictPanelProps) {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<PredictionBucket>('6-10');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null,
  );

  const myPredsQuery = useQuery({
    queryKey: ['predictions', matchId, user?.id],
    queryFn: () => api.myPredictions(matchId),
    enabled: Boolean(user),
    refetchInterval: 8000,
  });

  const lbQuery = useQuery({
    queryKey: ['leaderboard', matchId, user?.id],
    queryFn: () => api.leaderboard(matchId),
    refetchInterval: 10000,
  });

  const mutation = useMutation({
    mutationFn: (vars: { innings: 1 | 2; over: number; bucket: PredictionBucket }) =>
      api.predict(matchId, vars.innings, vars.over, vars.bucket),
    onSuccess: (res) => {
      setFeedback({
        kind: 'success',
        text: `Locked in ${res.prediction.bucket} for over ${res.prediction.over + 1}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['predictions', matchId] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFeedback({ kind: 'error', text: err.message });
      } else {
        setFeedback({ kind: 'error', text: 'Could not submit your prediction. Try again.' });
      }
    },
  });

  useEffect(() => {
    setFeedback(null);
  }, [cycle, predictionWindow?.innings, predictionWindow?.over]);
  useEffect(() => {
    if (!user || !lastOverResult) return;
    void queryClient.invalidateQueries({ queryKey: ['predictions', matchId, user.id] });
    void queryClient.invalidateQueries({ queryKey: ['leaderboard', matchId, user.id] });
  }, [lastOverResult, matchId, queryClient, user]);
  const currentPick =
    predictionWindow &&
    myPredsQuery.data?.predictions.find(
      (p) =>
        p.cycle === cycle &&
        p.innings === predictionWindow.innings &&
        p.over === predictionWindow.over,
    );

  const lastResultPick =
    lastOverResult &&
    myPredsQuery.data?.predictions.find(
      (p) =>
        p.cycle === lastOverResult.cycle &&
        p.innings === lastOverResult.innings &&
        p.over === lastOverResult.over,
    );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!predictionWindow || mutation.isPending) return;
    setFeedback(null);
    mutation.mutate({
      innings: predictionWindow.innings,
      over: predictionWindow.over,
      bucket: selected,
    });
  };

  const leaderboard =
    liveLeaderboard.length > 0 ? liveLeaderboard : (lbQuery.data?.leaderboard ?? []);

  return (
    <div className={styles.wrap}>
      <section className="panel" aria-labelledby="predict-heading">
        <p className="kicker">Next over prediction</p>
        <div className={styles.headingRow}>
          <h2 id="predict-heading" className={styles.heading}>
            {predictionWindow
              ? `Over ${predictionWindow.over + 1}: how many runs?`
              : 'Waiting for next over'}
          </h2>
          {predictionWindow && (
            <span className={styles.meta}>
              Locks at {predictionWindow.locksWhen}
              {predictionWindow.ballsLeftInCurrentOver > 0
                ? `, ${predictionWindow.ballsLeftInCurrentOver} ball${predictionWindow.ballsLeftInCurrentOver === 1 ? '' : 's'} left`
                : ''}
            </span>
          )}
        </div>

        {!user ? (
          <div style={{ marginTop: 12 }}>
            <p className={styles.meta} style={{ marginBottom: 12 }}>
              Pick a range before the first ball. Earn 10 points for a direct hit or 3 for the next
              closest range.
            </p>
            <div className={styles.preview}>
              {PREDICTION_BUCKETS.map((bucket) => (
                <span key={bucket}>
                  {bucket} <small>runs</small>
                </span>
              ))}
            </div>
            <Link
              to="/login"
              state={{ from: location.pathname + location.search }}
              className="btn btn-primary"
            >
              Log in to predict
            </Link>
          </div>
        ) : !predictionWindow ? (
          <p className={styles.empty} style={{ marginTop: 10 }}>
            Predictions reopen as soon as the next innings starts.
          </p>
        ) : currentPick ? (
          <div className="alert-success" style={{ marginTop: 12 }} role="status">
            Pick locked: <strong>{currentPick.bucket}</strong> runs for innings{' '}
            {currentPick.innings}, over {currentPick.over + 1}. Results post when the over ends.
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <fieldset className={styles.bucketGroup}>
              <legend className="sr-only">
                Predicted runs bucket for over {predictionWindow.over + 1}
              </legend>
              {PREDICTION_BUCKETS.map((bucket) => {
                const isSelected = selected === bucket;
                return (
                  <label
                    key={bucket}
                    className={`${styles.bucketOption} ${isSelected ? styles.bucketSelected : ''}`}
                  >
                    <input
                      type="radio"
                      name="prediction-bucket"
                      value={bucket}
                      checked={isSelected}
                      onChange={() => setSelected(bucket)}
                      className={styles.bucketInput}
                    />
                    <span className={styles.bucketLabel}>{bucket}</span>
                    <span className={styles.bucketHint}>runs</span>
                  </label>
                );
              })}
            </fieldset>
            <button
              type="submit"
              className={`btn btn-primary ${styles.submitBtn}`}
              disabled={mutation.isPending}
            >
              {mutation.isPending ? 'Locking in...' : 'Lock in my pick'}
            </button>
          </form>
        )}

        {feedback && (
          <div
            className={`${feedback.kind === 'error' ? 'alert-error' : 'alert-success'} ${styles.feedback}`}
            role="status"
          >
            {feedback.text}
          </div>
        )}

        {lastOverResult && (
          <div className={styles.resultBanner} style={{ marginTop: 12 }}>
            Over {lastOverResult.over + 1} went for <strong>{lastOverResult.runs}</strong> runs (
            {lastOverResult.bucket}).
            {lastResultPick && lastResultPick.points !== null && (
              <>
                {' '}
                Your pick {lastResultPick.bucket}: <strong>+{lastResultPick.points} points</strong>.
              </>
            )}
          </div>
        )}
      </section>

      <section className="panel" aria-label="Prediction leaderboard">
        {leaderboard.length > 0 && (
          <>
            <h2 className="section-title">Leaderboard</h2>
            <div className={styles.podium}>
              {leaderboard.slice(0, 3).map((entry) => (
                <div key={entry.userId}>
                  <b>#{entry.rank}</b>
                  <strong>{entry.name}</strong>
                  <span>{entry.points} pts</span>
                </div>
              ))}
            </div>
            {lbQuery.data?.me && (
              <p className={styles.meta}>
                Your rank <strong>#{lbQuery.data.me.rank}</strong> · {lbQuery.data.me.points} points
              </p>
            )}
          </>
        )}
        {lbQuery.isLoading && leaderboard.length === 0 ? (
          <p className={styles.empty} role="status">
            Loading leaderboard...
          </p>
        ) : lbQuery.isError && leaderboard.length === 0 ? (
          <div className="alert-error" role="alert">
            Could not load the leaderboard right now.
          </div>
        ) : leaderboard.length === 0 ? (
          <>
            <h2 className={styles.heading} style={{ marginBottom: 6 }}>
              Leaderboard
            </h2>
            <p className={styles.empty}>
              No scored predictions yet. Lock in a pick before the next over starts.
            </p>
          </>
        ) : (
          <table className={styles.lbTable}>
            <caption className="sr-only">Leaderboard</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Fan</th>
                <th scope="col">Exact</th>
                <th scope="col">Pts</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.slice(0, 10).map((entry) => {
                const isMe = user && entry.userId === user.id;
                return (
                  <tr key={entry.userId} className={isMe ? styles.meRow : undefined}>
                    <td className="tabular">{entry.rank}</td>
                    <td>
                      {entry.name}
                      {isMe ? ' (you)' : ''}
                    </td>
                    <td className="tabular">{entry.exact}</td>
                    <td className="tabular">{entry.points}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {!!myPredsQuery.data?.predictions.length && (
        <section className="panel">
          <h2 className="section-title">Your picks</h2>
          <table className={styles.lbTable}>
            <thead>
              <tr>
                <th>Match</th>
                <th>Innings · Over</th>
                <th>Runs</th>
                <th>Pts</th>
              </tr>
            </thead>
            <tbody>
              {myPredsQuery.data.predictions.slice(0, 10).map((p) => (
                <tr key={p.id}>
                  <td>{p.cycle}</td>
                  <td>
                    {p.innings} · {p.over + 1}
                  </td>
                  <td>{p.bucket}</td>
                  <td>{p.points ?? 'Pending'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
