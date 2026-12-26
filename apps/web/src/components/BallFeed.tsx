import { formatDismissal, pipForBall, type BallMessage } from '@krikbuzz/shared';
import { BallPip } from './BallPip';
import styles from './BallFeed.module.css';

interface BallFeedProps {
  balls: BallMessage[];
  highlights: boolean;
  filter: string;
  formatOvers?: number;
  loading: boolean;
  onLoadEarlier: () => void;
  hasEarlier: boolean;
  loadingEarlier: boolean;
}

function deliveryContext(b: BallMessage, formatOvers?: number) {
  const total = b.score.runs + '/' + b.score.wickets;
  const left = (formatOvers ?? 0) * 6 - b.score.legalBalls;
  if (
    formatOvers &&
    b.score.target &&
    b.score.target > b.score.runs &&
    left > 0 &&
    b.score.wickets < 10
  ) {
    return (
      b.score.target -
      b.score.runs +
      ' needed from ' +
      left +
      ' ball' +
      (left === 1 ? '' : 's') +
      '.'
    );
  }
  return b.score.battingTeam + ' ' + total + ' after ' + b.score.overs + ' overs.';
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
  if (b.runs.bat === 6) return `${b.bowler} to ${b.batter}, SIX!`;
  if (b.runs.bat === 4) return `${b.bowler} to ${b.batter}, FOUR!`;
  if (b.runs.bat === 0) return `${b.bowler} to ${b.batter}, no run`;
  return `${b.bowler} to ${b.batter}, ${b.runs.bat} run${b.runs.bat === 1 ? '' : 's'}`;
}

export function BallFeed({
  balls,
  loading,
  onLoadEarlier,
  hasEarlier,
  loadingEarlier,
  highlights,
  filter,
  formatOvers,
}: BallFeedProps) {
  if (loading && balls.length === 0) {
    return (
      <div className="panel" role="status">
        Loading ball-by-ball commentary...
      </div>
    );
  }

  const displayBalls = balls.filter((b) => {
    const boundary =
      b.event === 'six' || b.event === 'four' || b.runs.bat === 6 || b.runs.bat === 4;
    if (filter === 'wickets') return !!b.wicket;
    if (filter === 'boundaries') return boundary;
    if (filter === 'extras') return !!b.runs.extras;
    return !highlights || boundary || b.wicket;
  });
  if (!displayBalls.length)
    return (
      <p className={styles.empty}>
        {!balls.length
          ? 'Waiting for the first delivery.'
          : highlights && filter === 'all'
            ? 'Boundaries and wickets will appear here.'
            : 'No matching deliveries yet.'}
      </p>
    );
  // Group by (innings, over), newest over first.
  const groups = new Map<
    string,
    { innings: number; over: number; balls: BallMessage[]; runs: number }
  >();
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
      {orderedGroups.map((g, index) => {
        const newestFirst = [...g.balls].sort((a, b) => b.seq - a.seq);
        const pips = [...g.balls].sort((a, b) => a.seq - b.seq).map((b) => pipForBall(b));
        return (
          <article
            id={'over-' + g.innings + '-' + g.over}
            key={`${g.innings}-${g.over}`}
            className={styles.overGroup}
          >
            {(index !== 0 || highlights || filter !== 'all') && (
              <header className={styles.overHeader}>
                <span className="tabular">
                  Inn {g.innings} · Over {g.over + 1}{' '}
                  {filter === 'all' && !highlights && (
                    <>
                      {' '}
                      · {g.runs} run{g.runs === 1 ? '' : 's'}
                    </>
                  )}
                </span>
                <div className={styles.overPips}>
                  {pips.map((p, idx) => (
                    <BallPip key={`${idx}-${p}`} label={p} />
                  ))}
                </div>
              </header>
            )}
            <ol className={styles.ballList}>
              {newestFirst.map((b) => (
                <li key={b.seq} className={styles.ballRow}>
                  <div className={styles.mark} data-extra={!!b.runs.extras}>
                    <span className={`${styles.ballRef} tabular`}>
                      {b.over}.{b.ball}
                    </span>
                    <BallPip label={pipForBall(b)} />
                  </div>
                  <div className={styles.ballBody}>
                    <div className={styles.ballHeadline}>
                      {ballHeadline({
                        ...b,
                        batter: b.batter.split(' ').at(-1)!,
                        bowler: b.bowler.split(' ').at(-1)!,
                      })}
                    </div>
                    <p className={styles.commentary}>
                      {b.commentary || deliveryContext(b, formatOvers)}
                      {b.commentary && b.commentarySource === 'ai' && (
                        <span className={styles.aiTag} title="Generated from ball data by Gemini">
                          AI
                        </span>
                      )}
                    </p>
                  </div>
                  {(b.event === 'four' || b.event === 'six') && (
                    <svg className={styles.trail} viewBox="0 0 150 70" aria-hidden="true">
                      <g transform="rotate(-15 100 35)" stroke="currentColor" fill="none">
                        <path d="M5 26h89M31 22h68M4 51h98M33 55h65M19 32h70M50 38h51M39 15h64" />
                        <path strokeWidth="2" d="M18 29h80M36 47h65M61 19h40" />
                        <image href="/icon-192.svg" x="83" y="7" width="56" height="56" />
                      </g>
                    </svg>
                  )}
                </li>
              ))}
            </ol>
          </article>
        );
      })}

      {hasEarlier && (
        <div className={styles.moreRow}>
          <button type="button" className="btn" onClick={onLoadEarlier} disabled={loadingEarlier}>
            {loadingEarlier ? 'Loading earlier balls...' : 'Show earlier balls'}
          </button>
        </div>
      )}
    </div>
  );
}
