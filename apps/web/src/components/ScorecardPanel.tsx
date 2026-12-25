import type { InningsScorecard, InningsSummaryDTO } from '@krikbuzz/shared';
import styles from './ScorecardPanel.module.css';

interface ScorecardPanelProps {
  scorecard: InningsScorecard[];
  summaries: InningsSummaryDTO[];
  loading: boolean;
}

export function ScorecardPanel({ scorecard, summaries, loading }: ScorecardPanelProps) {
  if (loading && scorecard.length === 0) {
    return (
      <div className="panel" role="status">
        Loading the scorecard...
      </div>
    );
  }

  if (scorecard.length === 0) {
    return (
      <div className="panel">
        No innings data yet. The scorecard updates as deliveries are bowled.
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      {summaries.map((sum) => (
        <article key={`${sum.cycle}-${sum.innings}`} className={styles.summaryCard}>
          <h3 className={styles.summaryTitle}>
            Innings {sum.innings} recap: {sum.headline}
          </h3>
          <ul className={styles.summaryList}>
            {sum.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </article>
      ))}

      {scorecard.map((card) => (
        <section key={card.innings} className="panel">
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption>
                {card.battingTeam} innings ({card.score.runs}/{card.score.wickets},{' '}
                {card.score.overs} ov)
              </caption>
              <thead>
                <tr>
                  <th scope="col">Batter</th>
                  <th scope="col" className={styles.num}>
                    R
                  </th>
                  <th scope="col" className={styles.num}>
                    B
                  </th>
                  <th scope="col" className={styles.num}>
                    4s
                  </th>
                  <th scope="col" className={styles.num}>
                    6s
                  </th>
                  <th scope="col" className={styles.num}>
                    SR
                  </th>
                </tr>
              </thead>
              <tbody>
                {card.batters.length === 0 ? (
                  <tr>
                    <td colSpan={6}>No deliveries faced yet.</td>
                  </tr>
                ) : (
                  card.batters.map((b) => (
                    <tr key={b.name}>
                      <td>
                        <strong>{b.name}</strong>
                        <span className={styles.dismissal}>
                          {b.out ? b.dismissal : 'not out'}
                        </span>
                      </td>
                      <td className={styles.num}>{b.runs}</td>
                      <td className={styles.num}>{b.balls}</td>
                      <td className={styles.num}>{b.fours}</td>
                      <td className={styles.num}>{b.sixes}</td>
                      <td className={styles.num}>{b.strikeRate.toFixed(1)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <p className={`${styles.metaRow} tabular`}>
            Extras: <strong>{card.extras.total}</strong> (w {card.extras.wides}, nb{' '}
            {card.extras.noBalls}, b {card.extras.byes}, lb {card.extras.legByes})
          </p>

          {card.fallOfWickets.length > 0 && (
            <p className={styles.fowList}>
              <strong>Fall of wickets:</strong>{' '}
              {card.fallOfWickets
                .map((f) => `${f.wicketNumber}-${f.runs} (${f.playerOut}, ${f.overs})`)
                .join(' · ')}
            </p>
          )}

          <div className={styles.tableWrap} style={{ marginTop: 20 }}>
            <table className={styles.table}>
              <caption>{card.bowlingTeam} bowling</caption>
              <thead>
                <tr>
                  <th scope="col">Bowler</th>
                  <th scope="col" className={styles.num}>
                    O
                  </th>
                  <th scope="col" className={styles.num}>
                    R
                  </th>
                  <th scope="col" className={styles.num}>
                    W
                  </th>
                  <th scope="col" className={styles.num}>
                    Econ
                  </th>
                </tr>
              </thead>
              <tbody>
                {card.bowlers.length === 0 ? (
                  <tr>
                    <td colSpan={5}>No overs bowled yet.</td>
                  </tr>
                ) : (
                  card.bowlers.map((bowl) => (
                    <tr key={bowl.name}>
                      <td>
                        <strong>{bowl.name}</strong>
                      </td>
                      <td className={styles.num}>{bowl.overs}</td>
                      <td className={styles.num}>{bowl.runs}</td>
                      <td className={styles.num}>{bowl.wickets}</td>
                      <td className={styles.num}>{bowl.economy.toFixed(2)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
