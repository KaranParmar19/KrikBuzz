import { useEffect, useState } from 'react';
import type { BatterStats, BowlerStats, ScoreSnapshot } from '@krikbuzz/shared';
import { BallPip } from './BallPip';
import styles from './Scoreboard.module.css';

interface ScoreboardProps {
  title: string;
  isSimulated: boolean;
  cycle: number;
  score: ScoreSnapshot | null;
  striker: BatterStats | null;
  nonStriker: BatterStats | null;
  currentBowler: BowlerStats | null;
  thisOver: string[];
  flashKind: 'wicket' | 'boundary' | null;
  flashNonce: number;
}

export function Scoreboard({
  title,
  isSimulated,
  cycle,
  score,
  striker,
  nonStriker,
  currentBowler,
  thisOver,
  flashKind,
  flashNonce,
}: ScoreboardProps) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const flashClass =
    flashNonce > 0 && flashKind === 'wicket'
      ? styles.flashWicket
      : flashNonce > 0 && flashKind === 'boundary'
        ? styles.flashBoundary
        : '';

  const scoreKey = score ? `${score.runs}-${score.wickets}` : '0-0';

  return (
    <section
      key={`flash-${flashNonce}`}
      className={`${styles.wrap} ${scrolled ? styles.scrolled : ''} ${flashClass}`}
      aria-label="Live scoreboard"
    >
      <div className={styles.inner}>
        <div className={styles.topRow}>
          <span className={styles.matchTitle}>
            {score?.battingTeam ? `${score.battingTeam} batting` : title}
          </span>
          {isSimulated && (
            <span className={styles.simLabel}>Simulated demo match, cycle {cycle}</span>
          )}
        </div>

        <div className={styles.scoreRow}>
          <div key={scoreKey} className={`${styles.scoreMain} tabular ${styles.digitRoll}`}>
            {score ? `${score.runs}/${score.wickets}` : '0/0'}
          </div>
          <div className={`${styles.overs} tabular`}>({score?.overs ?? '0.0'} ov)</div>
          <div className={`${styles.rates} tabular`}>
            <span>
              CRR <strong>{score ? score.runRate.toFixed(2) : '0.00'}</strong>
            </span>
            {score?.target !== undefined && (
              <>
                <span>
                  Target <strong>{score.target}</strong>
                </span>
                <span>
                  Need <strong>{Math.max(0, score.target - score.runs)}</strong>
                </span>
                {score.requiredRunRate !== undefined && (
                  <span>
                    RRR <strong>{score.requiredRunRate.toFixed(2)}</strong>
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {(striker || nonStriker || currentBowler) && (
          <div className={styles.creaseRow}>
            <div className={styles.batters}>
              {striker && (
                <span className={`${styles.batterItem} tabular`}>
                  <strong>{striker.name}</strong>
                  <span className={styles.strikerMark} aria-label="on strike">
                    *
                  </span>
                  <span>
                    {striker.runs}({striker.balls})
                  </span>
                </span>
              )}
              {nonStriker && (
                <span className={`${styles.batterItem} tabular`}>
                  <span>{nonStriker.name}</span>
                  <span>
                    {nonStriker.runs}({nonStriker.balls})
                  </span>
                </span>
              )}
            </div>
            {currentBowler && (
              <div className={`${styles.bowler} tabular`}>
                <strong>{currentBowler.name}</strong> {currentBowler.wickets}/{currentBowler.runs}{' '}
                ({currentBowler.overs})
              </div>
            )}
          </div>
        )}

        <div className={styles.overStrip}>
          <span className={styles.overLabel}>This over</span>
          <div className={styles.pips}>
            {thisOver.length === 0 ? (
              <span className={styles.overLabel}>Waiting for first delivery</span>
            ) : (
              thisOver.map((pip, idx) => <BallPip key={`${idx}-${pip}`} label={pip} />)
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
