import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { ChatMessageDTO } from '@krikbuzz/shared';
import { api, ApiError } from '../lib/api';
import { useAuthStore } from '../stores/auth';
import { SendIcon } from './Icons';
import styles from './ChatPanel.module.css';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageDTO[];
  loading: boolean;
}

export function ChatPanel({ matchId, messages, loading }: ChatPanelProps) {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [showNewBtn, setShowNewBtn] = useState(false);

  const listRef = useRef<HTMLUListElement | null>(null);
  const nearBottomRef = useRef(true);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldownSec]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setShowNewBtn(false);
    } else if (messages.length > 0) {
      setShowNewBtn(true);
    }
  }, [messages.length]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNear = distanceFromBottom < 48;
    nearBottomRef.current = isNear;
    if (isNear) setShowNewBtn(false);
  };

  const scrollToBottom = () => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
    setShowNewBtn(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || cooldownSec > 0) return;
    setSending(true);
    setError(null);
    try {
      await api.postChat(matchId, trimmed);
      setText('');
      nearBottomRef.current = true;
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          const retry = typeof err.data.retryAfter === 'number' ? err.data.retryAfter : 5;
          setCooldownSec(retry);
          setError(`Slow down. You can send again in ${retry} s.`);
        } else if (err.status === 422) {
          // Keep text in the box so the fan can edit and resend.
          setError(`That message wasn't posted: ${err.message}. Edit it and try again.`);
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send message. Check your connection.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className={`panel ${styles.panel}`} aria-labelledby="chat-heading">
      <div className={styles.header}>
        <h2 id="chat-heading" className={styles.heading}>
          Fan chat
        </h2>
        <span className={`${styles.counter} tabular`}>{text.length}/280</span>
      </div>

      <div className={styles.listWrap}>
        <ul
          ref={listRef}
          className={styles.list}
          onScroll={handleScroll}
          aria-live="polite"
          aria-relevant="additions"
        >
          {loading && messages.length === 0 ? (
            <li className={styles.empty}>Loading chat messages...</li>
          ) : messages.length === 0 ? (
            <li className={styles.empty}>
              <strong>First one in the stands.</strong> Who are you backing today?
            </li>
          ) : (
            messages.map((m) => (
              <li key={m.id} className={styles.item}>
                <div className={styles.itemMeta}>
                  <span className={styles.itemUser}>
                    <span aria-hidden="true" className={styles.avatar}>
                      {m.user.name[0]?.toUpperCase()}
                    </span>
                    {m.user.name}
                  </span>
                  <time dateTime={m.ts}>
                    {new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </time>
                </div>
                <p className={styles.itemText}>{m.text}</p>
              </li>
            ))
          )}
        </ul>
        {showNewBtn && (
          <button
            type="button"
            className={`btn btn-primary ${styles.newBtn}`}
            onClick={scrollToBottom}
          >
            New messages
          </button>
        )}
      </div>

      {error && (
        <div className="alert-error" role="alert">
          {cooldownSec > 0 ? `Slow down. You can send again in ${cooldownSec} s.` : error}
        </div>
      )}

      {!user ? (
        <Link
          to="/login"
          state={{ from: location.pathname + location.search }}
          className="btn btn-primary"
        >
          Log in to join fan chat
        </Link>
      ) : (
        <form onSubmit={handleSubmit}>
          <div className={styles.reactions} aria-label="Quick reactions">
            {['What a shot!', 'Howzat!', 'Six!', 'Great spell'].map((s) => (
              <button key={s} type="button" onClick={() => setText(s)}>
                {s}
              </button>
            ))}
          </div>
          <div className={styles.form}>
            <div className={`field ${styles.inputGrow}`}>
              <label htmlFor="chat-message-input">Message</label>
              <input
                id="chat-message-input"
                className="input"
                type="text"
                maxLength={280}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onFocus={(e) =>
                  e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
                }
                placeholder="React to the latest ball..."
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={sending || cooldownSec > 0 || text.trim().length === 0}
              aria-label="Send message"
            >
              <SendIcon />
              <span>Send</span>
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
