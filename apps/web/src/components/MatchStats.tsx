import type { InningsScorecard, MatchDetail, ScoreSnapshot } from '@krikbuzz/shared';
import { computeWinProbability, deriveTeamCode } from '../lib/winProbability';
import styles from './MatchStats.module.css';

interface Props {
  detail?: MatchDetail;
  score: ScoreSnapshot | null;
  mobile?: boolean;
  mobileChart?: boolean;
  onOver?: (innings: number, over: number) => void;
}

function WormGraph({
  scorecard,
  formatOvers,
  teamACode,
  teamBCode,
}: {
  scorecard: InningsScorecard[];
  formatOvers: number;
  teamACode: string;
  teamBCode: string;
}) {
  const inn1 = scorecard.find((c) => c.innings === 1);
  const inn2 = scorecard.find((c) => c.innings === 2);
  if (!inn1 || inn1.runsByOver.length === 0) return null;

  const toCumulative = (card: InningsScorecard) => {
    let total = 0;
    const pts: Array<{ over: number; runs: number; wickets: number }> = [
      { over: 0, runs: 0, wickets: 0 },
    ];
    for (const o of card.runsByOver) {
      total += o.runs;
      pts.push({ over: o.over + 1, runs: total, wickets: o.wickets });
    }
    return pts;
  };

  const p1 = toCumulative(inn1);
  const p2 = inn2 ? toCumulative(inn2) : [];
  const maxRuns = Math.max(
    20,
    ...p1.map((p) => p.runs),
    ...p2.map((p) => p.runs),
  );
  const maxOvers = Math.max(
    formatOvers,
    p1.at(-1)?.over ?? 1,
    p2.at(-1)?.over ?? 1,
  );

  const W = 280;
  const H = 112;
  const padL = 26;
  const padR = 8;
  const padT = 10;
  const padB = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xOf = (over: number) => padL + (over / maxOvers) * plotW;
  const yOf = (runs: number) => padT + plotH - (runs / maxRuns) * plotH;
  const linePath = (pts: Array<{ over: number; runs: number }>) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.over).toFixed(1)},${yOf(p.runs).toFixed(1)}`).join(' ');

  return (
    <div className={styles.wormBox}>
      <div className={styles.wormHead}>
        <h2 className="section-title">Run worm</h2>
        <div className={styles.wormLegend}>
          <span className={styles.legA}>{teamACode}</span>
          {p2.length > 1 && <span className={styles.legB}>{teamBCode}</span>}
        </div>
      </div>
      <svg
        className={styles.wormSvg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Cumulative runs worm chart for ${inn1.battingTeam}${inn2 ? ` vs ${inn2.battingTeam}` : ''}`}
      >
        {[0, 0.5, 1].map((frac) => {
          const val = Math.round(maxRuns * frac);
          const y = yOf(val);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} className={styles.gridLine} />
              <text x={padL - 4} y={y + 3} textAnchor="end" className={styles.axisText}>
                {val}
              </text>
            </g>
          );
        })}
        <text x={padL} y={H - 4} textAnchor="start" className={styles.axisText}>
          0 ov
        </text>
        <text x={W - padR} y={H - 4} textAnchor="end" className={styles.axisText}>
          {maxOvers} ov
        </text>
        <path d={linePath(p1)} className={styles.lineA} fill="none" />
        {p1.map(
          (pt) =>
            pt.wickets > 0 && (
              <circle
                key={`w1-${pt.over}`}
                cx={xOf(pt.over)}
                cy={yOf(pt.runs)}
                r="3.2"
                className={styles.wicketDot}
              />
            ),
        )}
        {p2.length > 1 && (
          <>
            <path d={linePath(p2)} className={styles.lineB} fill="none" />
            {p2.map(
              (pt) =>
                pt.wickets > 0 && (
                  <circle
                    key={`w2-${pt.over}`}
                    cx={xOf(pt.over)}
                    cy={yOf(pt.runs)}
                    r="3.2"
                    className={styles.wicketDot}
                  />
                ),
            )}
          </>
        )}
      </svg>
    </div>
  );
}

export function MatchStats({ detail, score, mobile, mobileChart, onOver }: Props) {
  const players = [detail?.striker, detail?.nonStriker];
  const bowler = detail?.currentBowler;
  const card = detail?.scorecard.find((c) => c.battingTeam === score?.battingTeam);
  const lastOut = card?.fallOfWickets.at(-1);
  const overs = card?.runsByOver ?? [];
  const max = Math.max(6, ...overs.map((o) => o.runs));
  const partnership = (score?.runs ?? 0) - (lastOut?.runs ?? 0);
  const winProb = computeWinProbability(detail, score);
  const teamACode = detail ? deriveTeamCode(detail.teamA, detail.teamACode) : 'T1';
  const teamBCode = detail ? deriveTeamCode(detail.teamB, detail.teamBCode) : 'T2';

  const winProbNode = winProb && (
    <div className={styles.winBox}>
      <div className={styles.winHead}>
        <h2 className="section-title">Win probability</h2>
        <span className={styles.modelTag}>Live model</span>
      </div>
      <div className={styles.winLabels}>
        <span>
          <strong>{winProb.teamACode}</strong> {winProb.teamAPct}%
        </span>
        <span>
          {winProb.teamBPct}% <strong>{winProb.teamBCode}</strong>
        </span>
      </div>
      <div
        className={styles.winTrack}
        role="img"
        aria-label={`Win probability model: ${winProb.teamAName} ${winProb.teamAPct} percent, ${winProb.teamBName} ${winProb.teamBPct} percent`}
      >
        <div className={styles.winBarA} style={{ width: `${winProb.teamAPct}%` }} />
        <div className={styles.winBarB} style={{ width: `${winProb.teamBPct}%` }} />
      </div>
    </div>
  );

  if (mobile)
    return (
      <div className={styles.mobile}>
        <div>
          {players.map(
            (b, i) =>
              b && (
                <span key={i}>
                  {b.name.split(' ').at(-1)}
                  {!i ? '*' : ''} &nbsp; {b.runs} ({b.balls})
                </span>
              ),
          )}
        </div>
        <div>
          {bowler && (
            <span>
              {bowler.name.split(' ').at(-1)} &nbsp;{bowler.wickets}/{bowler.runs} ({bowler.overs})
            </span>
          )}
          <span>CRR &nbsp;{score?.runRate.toFixed(2) ?? '-'}</span>
          {score?.requiredRunRate !== undefined && (
            <span>RRR &nbsp;{score.requiredRunRate.toFixed(2)}</span>
          )}
        </div>
        {winProb && (
          <div className={styles.mobileWin}>
            <span>
              {winProb.teamACode} {winProb.teamAPct}%
            </span>
            <span className={styles.mobileWinBar} aria-hidden="true">
              <i style={{ width: `${winProb.teamAPct}%` }} />
            </span>
            <span>
              {winProb.teamBCode} {winProb.teamBPct}%
            </span>
          </div>
        )}
      </div>
    );

  const chart = overs.length > 0 && (
    <div className={styles.chartBox}>
      <h2 className="section-title">Runs per over</h2>
      <div className={styles.chart}>
        {overs.map((o) => (
          <button
            type="button"
            key={o.over}
            disabled={!onOver}
            title={'Over ' + (o.over + 1) + ' · ' + o.runs + ' runs · ' + o.wickets + ' wickets'}
            aria-label={'Over ' + (o.over + 1) + ', ' + o.runs + ' runs, ' + o.wickets + ' wickets'}
            onClick={() => onOver?.(card!.innings, o.over)}
          >
            {o.wickets > 0 && (
              <em className={styles.wktPin} aria-hidden="true">
                {o.wickets > 1 ? `${o.wickets}W` : 'W'}
              </em>
            )}
            <b>{o.runs}</b>
            <i style={{ height: Math.max(2, (o.runs / max) * 82) }} />
            <span>{o.over + 1}</span>
          </button>
        ))}
      </div>
    </div>
  );

  const worm = detail && (
    <WormGraph
      scorecard={detail.scorecard}
      formatOvers={detail.formatOvers}
      teamACode={teamACode}
      teamBCode={teamBCode}
    />
  );

  if (mobileChart)
    return (
      <div className={styles.smallChart}>
        {chart}
        {worm}
      </div>
    );

  return (
    <aside className={styles.aside}>
      {winProbNode}
      <h2 className="section-title">At the crease</h2>
      <table>
        <thead>
          <tr>
            <th>Batter</th>
            <th>R</th>
            <th>B</th>
            <th>SR</th>
          </tr>
        </thead>
        <tbody>
          {players.map(
            (b, i) =>
              b && (
                <tr key={i}>
                  <th scope="row">
                    {b.name}
                    {!i ? ' *' : ''}
                  </th>
                  <td>{b.runs}</td>
                  <td>{b.balls}</td>
                  <td>{b.strikeRate.toFixed(1)}</td>
                </tr>
              ),
          )}
        </tbody>
      </table>
      <h2 className="section-title">Bowling</h2>
      {bowler ? (
        <div className={styles.bowler}>
          <b>{bowler.name}</b>
          <span>
            {bowler.wickets}/{bowler.runs}
          </span>
          <span>
            {bowler.overs} ov · Ec {bowler.economy.toFixed(1)}
          </span>
        </div>
      ) : (
        <p>Waiting for the bowler</p>
      )}
      {chart}
      {worm}
      {card && (
        <>
          <h2 className="section-title">Partnership</h2>
          <p>
            {partnership} run{partnership === 1 ? '' : 's'} since{' '}
            {lastOut ? 'the last wicket' : 'the start of the innings'}
          </p>
        </>
      )}
      {lastOut && (
        <>
          <h2 className="section-title">Last wicket</h2>
          <p>
            <b>{lastOut.playerOut}</b> {lastOut.dismissal} · {lastOut.overs} ov
          </p>
        </>
      )}
    </aside>
  );
}
