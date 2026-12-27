import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { LiveConnection } from '../lib/live';
import { setWatchedLiveId } from '../lib/watchedMatch';
import { useAuthStore } from '../stores/auth';
import { useMatchStore } from '../stores/match';
import { BallPip } from '../components/BallPip';
import { ChatPanel } from '../components/ChatPanel';
import { MicIcon } from '../components/Icons';
import styles from './LiveMatchPage.module.css';

type LiveViewTab = 'ballbyball' | 'scorecard' | 'moments' | 'chat' | 'ask';

const QUICK_QUESTIONS = [
  'What happened on the last ball?',
  'Who is batting right now?',
  'Who is the top scorer?',
  'Who is the best bowler?',
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function strikeRate(runs: string, balls: string): string {
  const r = Number(runs);
  const b = Number(balls);
  if (!Number.isFinite(r) || !Number.isFinite(b) || b <= 0) return '-';
  return ((r / b) * 100).toFixed(1);
}

function parseViewParam(raw: string | null): LiveViewTab | null {
  if (raw === 'ballbyball' || raw === 'scorecard' || raw === 'moments' || raw === 'chat' || raw === 'ask') {
    return raw;
  }
  return null;
}

export function LiveMatchPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string; grounded: boolean }>>(
    [],
  );

  const resetForMatch = useMatchStore((s) => s.resetForMatch);
  const setConnectionStatus = useMatchStore((s) => s.setConnectionStatus);
  const applyWsMessage = useMatchStore((s) => s.applyWsMessage);
  const setChatHistory = useMatchStore((s) => s.setChatHistory);
  const chat = useMatchStore((s) => s.chat);

  useEffect(() => {
    setSpeechSupported(Boolean(getSpeechCtor()));
  }, []);

  useEffect(() => {
    if (id) setWatchedLiveId(id);
    setQaHistory([]);
  }, [id]);

  const detailQuery = useQuery({
    queryKey: ['live-match-detail', id],
    queryFn: () => api.liveScoreDetail(id, false),
    enabled: Boolean(id),
    refetchInterval: 20_000,
    staleTime: 12_000,
  });

  const chatMatchId = detailQuery.data?.chatMatchId;

  const chatQuery = useQuery({
    queryKey: ['chat', chatMatchId],
    queryFn: () => api.getChat(chatMatchId!, 50),
    enabled: Boolean(chatMatchId),
  });

  const explicitView = parseViewParam(searchParams.get('view'));
  const hasBalls = (detailQuery.data?.recentBalls.length ?? 0) > 0;
  const activeTab: LiveViewTab = explicitView ?? (hasBalls ? 'ballbyball' : 'scorecard');

  const selectTab = (next: LiveViewTab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('view', next);
    setSearchParams(nextParams, { replace: true });
  };

  useEffect(() => {
    if (detailQuery.data?.match) {
      const m = detailQuery.data.match;
      document.title = `${m.teamA} vs ${m.teamB} Live | Krikbuzz Live`;
    } else {
      document.title = 'Live Match | Krikbuzz Live';
    }
  }, [detailQuery.data]);

  useEffect(() => {
    if (!chatMatchId) return;
    resetForMatch(chatMatchId);
    const conn = new LiveConnection(chatMatchId, {
      onStatus: setConnectionStatus,
      onMessage: applyWsMessage,
      getLastSeq: () => 0,
      getToken: () => useAuthStore.getState().token,
    });
    conn.start();
    return () => conn.dispose();
  }, [chatMatchId, resetForMatch, setConnectionStatus, applyWsMessage]);

  useEffect(() => {
    if (chatQuery.data?.messages) {
      setChatHistory(chatQuery.data.messages);
    }
  }, [chatQuery.data, setChatHistory]);

  const submitQuestion = async (qText: string, voice = false) => {
    const trimmed = qText.trim();
    if (!trimmed || !id || asking) return;
    setAsking(true);
    try {
      const res = await api.askLiveMatch(id, trimmed);
      setQaHistory((prev) => [{ q: trimmed, a: res.answer, grounded: res.grounded }, ...prev]);
      setQuestion('');
      if (typeof window !== 'undefined' && 'speechSynthesis' in window && voice) {
        const utter = new SpeechSynthesisUtterance(res.answer);
        utter.lang = 'en-IN';
        window.speechSynthesis.speak(utter);
      }
    } catch {
      setQaHistory((prev) => [
        { q: trimmed, a: 'Could not reach live match Q&A right now. Try again.', grounded: false },
        ...prev,
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleAskSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const handleVoice = () => {
    const Ctor = getSpeechCtor();
    if (!Ctor || listening) return;
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListening(true);
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript, true);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  if (detailQuery.isLoading) {
    return (
      <main id="main-content" className={styles.stateWrap}>
        <p role="status">Loading live match feed...</p>
      </main>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <main id="main-content" className={styles.stateWrap}>
        <div role="alert" className={styles.stateBox}>
          <h1>Live match unavailable</h1>
          <p>This fixture could not be found in the active live feed right now.</p>
          <Link to="/" className={styles.backAction}>
            ← Back to all live matches
          </Link>
        </div>
      </main>
    );
  }

  const data = detailQuery.data;
  const { match } = data;
  const scoreA = match.teamAScore
    ? `${match.teamAScore}${match.teamABatting ? '*' : ''}`
    : 'Yet to bat';
  const scoreB = match.teamBScore
    ? `${match.teamBScore}${match.teamBBatting ? '*' : ''}`
    : 'Yet to bat';

  const activeBatters = data.battingCard.filter((b) => b.runs !== '' || b.balls !== '');
  const yetToBat = data.battingCard.filter((b) => b.runs === '' && b.balls === '');
  const hasRichSummary = data.battingNow.length > 0 || data.bowlingNow.length > 0;

  return (
    <main id="main-content" className={styles.root}>
      {/* Full-bleed Floodlit Stadium Scoreboard */}
      <section className={styles.heroBand} aria-label="Live match scoreboard">
        <img
          className={styles.heroArt}
          src={match.teamBBatting ? '/heatwave.webp' : '/monsoon.webp'}
          alt=""
          width={960}
          height={540}
          fetchPriority="high"
        />

        <div className={styles.heroInner}>
          <div className={styles.topRow}>
            <Link to="/" className={styles.backLink}>
              ← All live matches
            </Link>
            <div className={styles.topMeta}>
              {typeof data.currentRunRate === 'number' && (
                <span className={`${styles.crrTag} tabular`}>
                  CRR {data.currentRunRate.toFixed(2)}
                </span>
              )}
              <span className={styles.statusPill} data-live={match.status === 'live'}>
                {match.statusText || (match.status === 'live' ? 'LIVE' : 'SCHEDULED')}
              </span>
            </div>
          </div>

          <h1 className={styles.matchup}>
            <span className={styles.sideLine} data-batting={match.teamABatting}>
              <span className={styles.teamIdentity}>
                {match.teamALogo && (
                  <img
                    src={match.teamALogo}
                    alt=""
                    width={42}
                    height={42}
                    className={styles.crest}
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <span className={styles.teamName}>{match.teamA}</span>
              </span>
              <span className={styles.scoreCluster}>
                <strong className={`${styles.scoreVal} tabular`}>{scoreA}</strong>
                {match.teamAOvers && (
                  <span className={`${styles.oversTag} tabular`}>({match.teamAOvers})</span>
                )}
              </span>
            </span>

            <span className={styles.hairline} aria-hidden="true" />

            <span className={styles.sideLine} data-batting={match.teamBBatting}>
              <span className={styles.teamIdentity}>
                {match.teamBLogo && (
                  <img
                    src={match.teamBLogo}
                    alt=""
                    width={42}
                    height={42}
                    className={styles.crest}
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <span className={styles.teamName}>{match.teamB}</span>
              </span>
              <span className={styles.scoreCluster}>
                <strong className={`${styles.scoreVal} tabular`}>{scoreB}</strong>
                {match.teamBOvers && (
                  <span className={`${styles.oversTag} tabular`}>({match.teamBOvers})</span>
                )}
              </span>
            </span>
          </h1>

          <div className={styles.situationBlock}>
            <p className={styles.equation}>{data.summary}</p>
            {data.matchSubline && <p className={styles.subline}>{data.matchSubline}</p>}
          </div>

          {/* Live bowling / batting crease split */}
          {hasRichSummary && (
            <div className={styles.creaseSplit}>
              <div className={styles.creaseCol}>
                <span className={styles.creaseHead}>{data.bowlingTeamLabel ?? 'Bowling'}</span>
                {data.bowlingNow.map((bw, idx) => (
                  <span key={bw.name} className={styles.creaseRow}>
                    <i
                      className={styles.activeDot}
                      data-on={idx === 0 ? '' : undefined}
                      aria-hidden="true"
                    />
                    <span className={styles.playerLabel}>{bw.name}:</span>
                    <strong className="tabular">
                      {bw.wickets}/{bw.runs} ({bw.overs})
                    </strong>
                  </span>
                ))}
              </div>

              <div className={`${styles.creaseCol} ${styles.creaseRight}`}>
                <span className={styles.creaseHead}>{data.battingTeamLabel ?? 'Batting'}</span>
                {data.battingNow.map((bt, idx) => (
                  <span key={bt.name} className={styles.creaseRow}>
                    <span className={styles.playerLabel}>{bt.name}:</span>
                    <strong className="tabular">
                      {bt.runs}* ({bt.balls})
                    </strong>
                    <i
                      className={styles.activeDot}
                      data-on={idx === 0 ? '' : undefined}
                      aria-hidden="true"
                    />
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Real This Over pip strip */}
          {data.thisOverPips.length > 0 && (
            <div className={styles.thisOverBar} aria-label="Deliveries in current over">
              <span className={styles.thisOverLabel}>THIS OVER</span>
              <div className={styles.thisOverPips}>
                {data.thisOverPips.map((pip, idx) => (
                  <BallPip key={`${pip}-${idx}`} label={pip === '0' ? '·' : pip} />
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Asymmetric Swiss Editorial Body */}
      <div className={styles.body}>
        <div className={styles.mainCol}>
          <div className={styles.tabBar} role="tablist" aria-label="Live match views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ballbyball'}
              className={styles.tabBtn}
              onClick={() => selectTab('ballbyball')}
            >
              Ball-by-Ball
              {data.recentBalls.length > 0 ? ` (${data.recentBalls.length})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'scorecard'}
              className={styles.tabBtn}
              onClick={() => selectTab('scorecard')}
            >
              Scorecard
            </button>
            {data.matchNotes.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'moments'}
                className={styles.tabBtn}
                onClick={() => selectTab('moments')}
              >
                Key moments ({data.matchNotes.length})
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              className={styles.tabBtn}
              onClick={() => selectTab('chat')}
            >
              Fan chat ({chat.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ask'}
              className={styles.tabBtn}
              onClick={() => selectTab('ask')}
            >
              Ask Krikbuzz
            </button>
          </div>

          {activeTab === 'ballbyball' && (
            <section className={styles.feedSection} aria-label="Live ball-by-ball commentary">
              <div className={styles.feedHead}>
                <h2 className="section-title">Live Ball-by-Ball</h2>
                <span className={styles.feedMeta}>Ball-by-ball commentary</span>
              </div>

              {data.recentBalls.length > 0 ? (
                <ol className={styles.ballList}>
                  {data.recentBalls.map((b) => (
                    <li
                      key={b.id}
                      className={styles.ballRow}
                      data-wicket={b.isWicket ? '' : undefined}
                      data-boundary={b.isFour || b.isSix ? '' : undefined}
                    >
                      <span className={`${styles.ballOver} tabular`}>{b.overLabel}</span>
                      <div className={styles.ballPipCol}>
                        <BallPip label={b.pip === '0' ? '·' : b.pip} />
                      </div>
                      <div className={styles.ballCopy}>
                        <div className={styles.ballTop}>
                          <strong className={styles.ballTitle}>{b.shortText}</strong>
                          {b.scoreText && (
                            <span className={`${styles.ballScore} tabular`}>{b.scoreText}</span>
                          )}
                        </div>
                        {b.text && b.text !== b.shortText && (
                          <p className={styles.ballDesc}>{b.text}</p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className={styles.fallbackSummary}>
                  <p>
                    Ball-by-ball text isn&apos;t available for this match yet. You can still check
                    the live score and match notes.
                  </p>
                  <button
                    type="button"
                    className={styles.inlineLinkBtn}
                    onClick={() => selectTab('scorecard')}
                  >
                    Open scorecard
                  </button>
                </div>
              )}
            </section>
          )}

          {activeTab === 'scorecard' && (
            <section className={styles.cardSection} aria-label="Live scorecard">
              {activeBatters.length > 0 ? (
                <>
                  <h2 className="section-title">{data.battingTeamLabel ?? 'Batting'}</h2>
                  <div className={styles.tableScroll}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th scope="col">Batter</th>
                          <th scope="col" className={styles.num}>R</th>
                          <th scope="col" className={styles.num}>B</th>
                          <th scope="col" className={styles.num}>4s</th>
                          <th scope="col" className={styles.num}>6s</th>
                          <th scope="col" className={styles.num}>SR</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeBatters.map((b) => (
                          <tr key={b.name} data-notout={b.notOut ? '' : undefined}>
                            <td>
                              <strong>
                                {b.name}
                                {b.notOut ? ' *' : ''}
                              </strong>
                              <span className={styles.dismissal}>{b.dismissal}</span>
                            </td>
                            <td className={`${styles.num} tabular`}><strong>{b.runs}</strong></td>
                            <td className={`${styles.num} tabular`}>{b.balls}</td>
                            <td className={`${styles.num} tabular`}>{b.fours}</td>
                            <td className={`${styles.num} tabular`}>{b.sixes}</td>
                            <td className={`${styles.num} tabular`}>{strikeRate(b.runs, b.balls)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {yetToBat.length > 0 && (
                    <p className={styles.yetToBat}>
                      <strong>Yet to bat:</strong> {yetToBat.map((b) => b.name).join(', ')}
                    </p>
                  )}
                </>
              ) : (
                <div className={styles.fallbackSummary}>
                  <h2 className="section-title">Match Summary</h2>
                  <p>
                    {match.teamA} {scoreA} vs {match.teamB} {scoreB}. Player-by-player batting and
                    bowling tables are available for international and major league matches.
                  </p>
                </div>
              )}

              {data.bowlingCard.length > 0 && (
                <div className={styles.subTable}>
                  <h2 className="section-title">{data.bowlingTeamLabel ?? 'Bowling'}</h2>
                  <div className={styles.tableScroll}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th scope="col">Bowler</th>
                          <th scope="col" className={styles.num}>O</th>
                          <th scope="col" className={styles.num}>M</th>
                          <th scope="col" className={styles.num}>R</th>
                          <th scope="col" className={styles.num}>W</th>
                          <th scope="col" className={styles.num}>Econ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.bowlingCard.map((bw) => (
                          <tr key={bw.name}>
                            <td><strong>{bw.name}</strong></td>
                            <td className={`${styles.num} tabular`}>{bw.overs}</td>
                            <td className={`${styles.num} tabular`}>{bw.maidens}</td>
                            <td className={`${styles.num} tabular`}>{bw.runs}</td>
                            <td className={`${styles.num} tabular`}><strong>{bw.wickets}</strong></td>
                            <td className={`${styles.num} tabular`}>{bw.economy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {data.partnerships.length > 0 && (
                <div className={styles.subTable}>
                  <h2 className="section-title">Partnerships</h2>
                  <ul className={styles.partnerList}>
                    {data.partnerships.map((p, idx) => (
                      <li key={idx} className={styles.partnerRow}>
                        <span className={styles.partnerWkt}>{p.wicket}</span>
                        <span className={styles.partnerPair}>
                          {p.batter1} ({p.batter1Runs}) &amp; {p.batter2} ({p.batter2Runs})
                        </span>
                        <strong className="tabular">
                          {p.runs} runs ({p.overs} ov)
                        </strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {activeTab === 'moments' && (
            <section className={styles.momentsPanel} aria-label="Match key moments">
              <h2 className="section-title">Session &amp; Match Notes</h2>
              {data.toss && (
                <p className={styles.tossLine}>
                  <strong>Toss:</strong> {data.toss}
                </p>
              )}
              <ol className={styles.notesList}>
                {data.matchNotes.map((note, idx) => (
                  <li key={idx} className={styles.noteRow}>
                    {note}
                  </li>
                ))}
              </ol>
            </section>
          )}

          {activeTab === 'chat' && (
            <section aria-label="Live fan chat">
              <ChatPanel
                matchId={data.chatMatchId}
                messages={chat}
                loading={chatQuery.isLoading}
              />
            </section>
          )}

          {activeTab === 'ask' && (
            <section className={styles.askPanel} aria-label="Ask about this live match">
              <div className={styles.askHead}>
                <h2 className="section-title">Ask Krikbuzz</h2>
                <p className={styles.askSub}>
                  Ask about {match.teamA} vs {match.teamB}. Answers come straight from the live
                  scorecard and recent overs.
                </p>
              </div>

              <div className={styles.promptGrid} role="group" aria-label="Suggested questions">
                {QUICK_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className={styles.promptRow}
                    disabled={asking}
                    onClick={() => void submitQuestion(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAskSubmit} className={styles.askForm}>
                <div className={styles.askInputWrap}>
                  <label htmlFor="live-ask-input" className={styles.askLabel}>
                    Your question
                  </label>
                  <input
                    id="live-ask-input"
                    type="text"
                    className={styles.askInput}
                    placeholder={`Ask about ${match.teamA} vs ${match.teamB}...`}
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    onFocus={(e) =>
                      e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
                    }
                    maxLength={240}
                  />
                </div>
                {speechSupported && (
                  <button
                    type="button"
                    className={`${styles.voiceBtn} ${listening ? styles.listening : ''}`}
                    onClick={handleVoice}
                    aria-label={listening ? 'Listening for voice question' : 'Ask with voice'}
                    title="Ask with voice (en-IN)"
                  >
                    <MicIcon />
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={asking || !question.trim()}
                >
                  {asking ? 'Checking...' : 'Ask'}
                </button>
              </form>

              {qaHistory.length > 0 && (
                <ul className={styles.qaList}>
                  {qaHistory.map((item, i) => (
                    <li key={i} className={styles.qaItem} data-grounded={item.grounded}>
                      <p className={styles.qaQ}>{item.q}</p>
                      <p className={styles.qaA}>{item.a}</p>
                      <span className={styles.qaMeta}>
                        {item.grounded
                          ? `From live match scorecard (${match.teamA} vs ${match.teamB})`
                          : "Not covered in this match's scorecard"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        <aside className={styles.rail} aria-label="Match info and live switcher">
          <div className={styles.telemetry}>
            <h2 className="section-title">Match Info</h2>
            <dl className={styles.dl}>
              {match.series && (
                <div>
                  <dt>Series</dt>
                  <dd>{match.series}</dd>
                </div>
              )}
              {match.venue && (
                <div>
                  <dt>Venue</dt>
                  <dd>{match.venue}</dd>
                </div>
              )}
              {data.toss && (
                <div>
                  <dt>Toss</dt>
                  <dd>{data.toss}</dd>
                </div>
              )}
              {typeof data.currentRunRate === 'number' && (
                <div>
                  <dt>Current run rate</dt>
                  <dd className="tabular">{data.currentRunRate.toFixed(2)}</dd>
                </div>
              )}
              {data.wicketsInHand !== null && (
                <div>
                  <dt>Wickets in hand</dt>
                  <dd className="tabular">{data.wicketsInHand}</dd>
                </div>
              )}
              {data.leadOrTrail && (
                <div>
                  <dt>Situation</dt>
                  <dd>{data.leadOrTrail}</dd>
                </div>
              )}
            </dl>
          </div>

          <div className={styles.switcher}>
            <h2 className="section-title">Switch Live Match</h2>
            <ul className={styles.switchList}>
              {data.otherLive.map((other) => (
                <li key={other.id}>
                  <Link
                    to={`/live/${other.id}${explicitView ? `?view=${explicitView}` : ''}`}
                    className={styles.switchLink}
                  >
                    <span className={styles.switchLine}>
                      <span data-batting={other.teamABatting}>{other.teamA}</span>
                      <strong className="tabular">
                        {other.teamAScore ?? '-'}
                        {other.teamABatting ? '*' : ''}
                      </strong>
                    </span>
                    <span className={styles.switchLine}>
                      <span data-batting={other.teamBBatting}>{other.teamB}</span>
                      <strong className="tabular">
                        {other.teamBScore ?? '-'}
                        {other.teamBBatting ? '*' : ''}
                      </strong>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </main>
  );
}
