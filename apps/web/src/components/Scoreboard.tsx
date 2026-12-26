import { matchEquation } from '../lib/matchEquation';
import { deriveTeamCode } from '../lib/winProbability';
import { useState, useEffect, useRef } from 'react';
import type { MatchSummary, MatchDetail, ScoreSnapshot } from '@krikbuzz/shared';
import { BallPip } from './BallPip';
import styles from './Scoreboard.module.css';

interface Props {
  detail?: MatchSummary | MatchDetail;
  score: ScoreSnapshot | null;
  status: string;
  thisOver?: string[];
  overRuns?: number;
  watching?: number;
  flashKind?: 'wicket' | 'boundary' | null;
  flashNonce?: number;
  compact?: boolean;
}

export function Scoreboard({
  detail,
  score,
  status,
  thisOver,
  overRuns,
  watching,
  flashKind,
  flashNonce,
  compact,
}: Props) {
  const marker = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    if (!marker.current || !thisOver) return;
    const observer = new IntersectionObserver(([entry]) =>
      setPinned(!!entry && entry.boundingClientRect.bottom < 0),
    );
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [!!thisOver]);
  const batting = score?.battingTeam ?? detail?.teamA;
  const other = batting === detail?.teamA ? detail?.teamB : detail?.teamA;
  const first =
    detail && 'scorecard' in detail
      ? detail.scorecard.find((c) => c.innings === 1)?.score
      : undefined;
  const overs = detail?.formatOvers;
  const left = overs !== undefined ? Math.max(0, overs * 6 - (score?.legalBalls ?? 0)) : null;
  const chase = score?.target !== undefined && left !== null;
  const equation = matchEquation(score, left, other);
  const total = score ? score.runs + '/' + score.wickets : detail ? '0/0' : '–';
  const legal = thisOver?.filter((x) => !x.startsWith('wd') && !x.startsWith('nb')).length ?? 0;
  const battingCode = batting
    ? deriveTeamCode(batting, batting === detail?.teamA ? detail?.teamACode : detail?.teamBCode)
    : null;
  const projected =
    !chase && overs && score && score.legalBalls >= 6
      ? Math.round(score.runRate * overs)
      : null;
  const isTeamABatting = !detail || batting === detail.teamA;
  return (
    <>
      <div
        ref={marker}
        className={styles.board}
        data-compact={compact}
        aria-label="Live scoreboard"
        role="region"
      >
        <div className={styles.hero}>
          <img
            className={styles.poster}
            src={isTeamABatting ? '/monsoon.webp' : '/heatwave.webp'}
            alt=""
            fetchPriority="high"
          />
          <div className={styles.meta}>
            <span data-live={status === 'live'}>{status}</span>
            {overs && (
              <span>
                {overs === 10 || overs === 20 ? 'T' + overs : overs + ' OV'}
                {detail?.series ? ` · ${detail.series}` : ''}
              </span>
            )}
            {!!watching && <i>{watching} watching</i>}
          </div>
          {detail?.venue && <p className={styles.venue}>{detail.venue}</p>}
          <div className={styles.teams}>
            {battingCode && <span className={styles.teamCode}>{battingCode}</span>}
            <strong>{batting ?? 'Match centre'}</strong>
            {other && (
              <span>
                <small>vs</small> {other}{' '}
                {chase && (first ? first.runs + '/' + first.wickets : (score?.target ?? 1) - 1)}
              </span>
            )}
          </div>
          <div className={styles.row}>
            <strong key={total} className={styles.score} data-long={total.length >= 5}>
              {total}
            </strong>
            <span>
              {score?.overs ?? '0.0'} ov<i>ers</i>
            </span>
            <div className={styles.rates}>
              <span>
                CRR <b>{score?.runRate.toFixed(2) ?? '-'}</b>
              </span>
              {score?.requiredRunRate !== undefined ? (
                <span>
                  RRR <b>{score.requiredRunRate.toFixed(2)}</b>
                </span>
              ) : projected !== null ? (
                <span>
                  PROJ <b>{projected}</b>
                </span>
              ) : null}
            </div>
          </div>
          <div className={styles.equation} data-tight={chase && left <= 12}>
            {equation}
          </div>
          {flashKind && !!flashNonce && (
            <div key={flashNonce} aria-hidden className={styles[flashKind]}>
              {flashKind === 'boundary' ? (
                <img src="/icon-192.svg" alt="" />
              ) : (
                <>
                  <i />
                  <i />
                  <i />
                </>
              )}
            </div>
          )}
        </div>
        {thisOver && (
          <div className={styles.strip}>
            <span>This over</span>
            <div className={styles.pips}>
              {thisOver.map((p, i) => (
                <BallPip key={i} label={p} />
              ))}
              {Array.from({ length: Math.max(0, 6 - legal) }, (_, i) => (
                <i key={'empty' + i} />
              ))}
            </div>
            {overRuns !== undefined && (
              <span className={styles.runs}>
                {overRuns} run{overRuns === 1 ? '' : 's'}
              </span>
            )}
            {score?.target !== undefined && (
              <span className={styles.target}>Target {score.target}</span>
            )}
          </div>
        )}
      </div>
      {pinned && (
        <button
          className={styles.pinned}
          onClick={() => window.scrollTo(0, 0)}
          aria-label="Back to live scoreboard"
        >
          <strong>
            {batting} &nbsp;{total}
          </strong>
          <span>{score?.overs} ov</span>
          <b>{chase ? equation : status} ↑</b>
        </button>
      )}
    </>
  );
}
