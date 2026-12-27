import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { MicIcon } from './Icons';
import styles from './AskPanel.module.css';

interface AskPanelProps {
  matchId: string;
  currentOvers: string;
}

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

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'Who has taken the most wickets?',
  'What was the last wicket?',
];

export function AskPanel({ matchId, currentOvers }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [result, setResult] = useState<{
    answer: string;
    grounded: boolean;
    asOfSeq: number;
    oversLabel: string;
  } | null>(null);

  useEffect(() => {
    setSpeechSupported(Boolean(getSpeechCtor()));
  }, []);

  const submitQuestion = async (q: string, voice = false) => {
    const trimmed = q.trim();
    if (trimmed.length < 3 || busy) return;
    setResult(null);
    setBusy(true);
    setError(null);
    try {
      const res = await api.ask(matchId, trimmed);
      setResult({ ...res, oversLabel: currentOvers });
      if (typeof window !== 'undefined' && 'speechSynthesis' in window && voice) {
        const utter = new SpeechSynthesisUtterance(res.answer);
        utter.lang = 'en-IN';
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError('Could not reach the match analyst. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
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
    setError(null);
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript, true);
      }
    };
    rec.onerror = () => {
      setError('Voice recognition could not hear that. Try typing instead.');
      setListening(false);
    };
    rec.onend = () => setListening(false);
    rec.start();
  };

  return (
    <section className={styles.wrap} aria-labelledby="ask-heading">
      <div className={styles.head}>
        <h2 id="ask-heading" className="section-title">
          Ask Krikbuzz
        </h2>
        <p className={styles.desc}>
          Ask about the players, score, or a turning point. Answers stay strictly grounded in
          deliveries recorded for this match.
        </p>
      </div>

      <div className={styles.suggestions} role="group" aria-label="Suggested questions">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            disabled={busy}
            type="button"
            className={styles.chip}
            onClick={() => {
              setQuestion(q);
              void submitQuestion(q);
            }}
          >
            {q}
          </button>
        ))}
      </div>

      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={`field ${styles.inputGrow}`}>
          <label htmlFor="ask-question-input">Your question</label>
          <input
            id="ask-question-input"
            className={styles.inputLine}
            type="text"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onFocus={(e) =>
              e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
            }
            placeholder="Who hit the most sixes?"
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
          disabled={busy || question.trim().length < 3}
        >
          {busy ? 'Checking...' : 'Ask'}
        </button>
      </form>

      {error && (
        <div className="alert-error" role="alert">
          {error}
        </div>
      )}

      {result && (
        <div
          className={result.grounded ? styles.answerCard : styles.refusalCard}
          role="status"
          aria-live="polite"
        >
          <p>{result.answer}</p>
          <p className={`${styles.answerMeta} tabular`}>
            {result.grounded
              ? `Based on match data up to ${result.oversLabel} overs (ball #${result.asOfSeq})`
              : 'Out of scope for stored match data'}
          </p>
        </div>
      )}
    </section>
  );
}
