import type { MatchDetail, ScoreSnapshot } from '@krikbuzz/shared';
import styles from './MatchStats.module.css';

interface Props {
  detail?: MatchDetail;
  score: ScoreSnapshot | null;
  mobile?: boolean;
  mobileChart?: boolean;
  onOver?: (innings: number, over: number) => void;
}

export function MatchStats({ detail, score, mobile, mobileChart, onOver }: Props) {
  const players = [detail?.striker, detail?.nonStriker];
  const bowler = detail?.currentBowler;
  const card = detail?.scorecard.find((c) => c.battingTeam === score?.battingTeam);
  const lastOut = card?.fallOfWickets.at(-1);
  const overs = card?.runsByOver ?? [];
  const max = Math.max(6, ...overs.map((o) => o.runs));
  const partnership = (score?.runs ?? 0) - (lastOut?.runs ?? 0);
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
          <span>CRR &nbsp;{score?.runRate.toFixed(2) ?? '—'}</span>
          {score?.requiredRunRate !== undefined && (
            <span>RRR &nbsp;{score.requiredRunRate.toFixed(2)}</span>
          )}
        </div>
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
            <b>{o.runs}</b>
            <i style={{ height: Math.max(2, (o.runs / max) * 86) }} />
            <span>{o.over + 1}</span>
          </button>
        ))}
      </div>
    </div>
  );
  if (mobileChart) return <div className={styles.smallChart}>{chart}</div>;
  return (
    <aside className={styles.aside}>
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
          <span>{bowler.overs} ov</span>
        </div>
      ) : (
        <p>Waiting for the bowler</p>
      )}
      {chart}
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
