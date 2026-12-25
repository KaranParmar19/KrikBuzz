import { formatDismissal, pipForBall, type BallMessage } from '@krikbuzz/shared';
import { BallPip } from './BallPip';
import styles from './BallFeed.module.css';

interface BallFeedProps {
  balls: BallMessage[];
  cycle: number;
  loading: boolean;
  onLoadEarlier: () => void;
  hasEarlier: boolean;
  loadingEarlier: boolean;
}

function ballHeadline(b: BallMessage): string {
  if (b.wicket) {
    return `${b.bowler} to ${b.batter}, OUT (${b.wicket.playerOut} ${formatDismissal(b.wicket, b.bowler)})`;
  }
  if (b.runs.extraType === 'wide') {
    return `${b.bowler} to ${b.batter}, wide (${b.runs.total} run${b.runs.total === 1 ? '' : 's'})`;
  }
  if (b.runs.extraType === 'noball') {
    return `${b.bowler} to ${b.batter}, no-ball (${b.runs.total} run${b.runs.total === 1 ? '' : 's'}, free hit next)`;
  }
  if (b.runs.extraType === 'bye') {
    return `${b.bowler} to ${b.batter}, ${b.runs.extras} bye${b.runs.extras === 1 ? '' : 's'}`;
  }
  if (b.runs.extraType === 'legbye') {
    return `${b.bowler} to ${b.batter}, ${b.runs.extras} leg bye${b.runs.extras === 1 ? '' : 's'}`;
  }
  if (b.runs.bat === 6) return `${b.bowler} to ${b.batter}, SIX`;
  if (b.runs.bat === 4) return `${b.bowler} to ${b.batter}, FOUR`;
  if (b.runs.bat === 0) return `${b.bowler} to ${b.batter}, no run`;
  return `${b.bowler} to ${b.batter}, ${b.runs.bat} run${b.runs.bat === 1 ? '' : 's'}`;
}

export function BallFeed({
  balls,
  cycle,
  loading,
  onLoadEarlier,
  hasEarlier,
  loadingEarlier,
}: BallFeedProps) {
  if (loading && balls.length === 0) {
    return (
      <div className="panel" role="status">
        Loading ball-by-ball commentary...
      </div>
    );
  }

  const cycleBalls = balls.filter((b) => b.cycle === cycle);
  const displayBalls = cycleBalls.length > 0 ? cycleBalls : balls;

  if (displayBalls.length === 0) {
    return (
      <div className={`panel ${styles.empty}`}>
        No balls yet this innings. The first ball is due within 3 seconds.
      </div>
    );
  }

  // Group by (innings, over), newest over first.
  const groups = new Map<string, { innings: number; over: number; balls: BallMessage[]; runs: number }>();
  for (const b of displayBalls) {
    const key = `${b.cycle}-${b.innings}-${b.over}`;
    let g = groups.get(key);
    if (!g) {
      g = { innings: b.innings, over: b.over, balls: [], runs: 0 };
      groups.set(key, g);
    }
    g.balls.push(b);
    g.runs += b.runs.total;
  }

  const orderedGroups = Array.from(groups.values()).sort((a, b) => {
    if (b.innings !== a.innings) return b.innings - a.innings;
    return b.over - a.over;
  });

  return (
    <div className={styles.feed}>
      {orderedGroups.map((g) => {
        const newestFirst = [...g.balls].sort((a, b) => b.seq - a.seq);
        const pips = [...g.balls].sort((a, b) => a.seq - b.seq).map((b) => pipForBall(b));
        return (
          <article key={`${g.innings}-${g.over}`} className={styles.overGroup}>
            <header className={styles.overHeader}>
              <span className={`${styles.overTitle} tabular`}>
                Inn {g.innings} · Over {g.over + 1} · {g.runs} run{g.runs === 1 ? '' : 's'}
              </span>
              <div className={styles.overPips}>
                {pips.map((p, idx) => (
                  <BallPip key={`${idx}-${p}`} label={p} />
                ))}
              </div>
            </header>
            <ol className={styles.ballList}>
              {newestFirst.map((b) => (
                <li key={b.seq} className={styles.ballRow}>
                  <span className={`${styles.ballRef} tabular`}>
                    {b.over}.{b.ball}
                  </span>
                  <BallPip label={pipForBall(b)} />
                  <div className={styles.ballBody}>
                    <div className={styles.ballHeadline}>{ballHeadline(b)}</div>
                    {b.commentary && (
                      <p className={styles.commentary}>
                        {b.commentary}
                        {b.commentarySource === 'ai' && (
                          <span className={styles.aiTag} title="Generated from ball data by Gemini">
                            AI
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </article>
        );
      })}

      {hasEarlier && (
        <div className={styles.moreRow}>
          <button
            type="button"
            className="btn"
            onClick={onLoadEarlier}
            disabled={loadingEarlier}
          >
            {loadingEarlier ? 'Loading earlier balls...' : 'Show earlier balls'}
          </button>
        </div>
      )}
    </div>
  );
}
