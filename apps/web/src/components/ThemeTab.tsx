import { useEffect, useState } from 'react';
import styles from './ThemeTab.module.css';

export type ThemeMode = 'light' | 'dark';

interface ThemeTabProps {
  theme: ThemeMode;
  onChangeTheme: (next: ThemeMode) => void;
  edge?: 'left' | 'right' | 'top' | 'bottom';
  reveal?: 'circle' | 'fade' | 'none';
  revealDuration?: number;
  buttonSize?: number;
  padding?: number;
  gap?: number;
  shoulder?: number;
  roundness?: number;
}

/**
 * Generates the curved-shoulder tab SVG path in edge space
 * (u along the screen edge, v projecting inward from the edge).
 */
function tabPath(edge: 'left' | 'right' | 'top' | 'bottom', L: number, T: number, f: number, r: number): string {
  const map = (u: number, v: number) => {
    let x = u;
    let y = v;
    if (edge === 'left') {
      x = v;
      y = u;
    } else if (edge === 'right') {
      x = T - v;
      y = u;
    } else if (edge === 'top') {
      x = u;
      y = v;
    } else {
      x = u;
      y = T - v;
    }
    return `${x.toFixed(2)} ${y.toFixed(2)}`;
  };

  const a = 0.56; // shoulder curve tension
  const k = 0.5523; // quarter-circle Bezier constant
  const u0 = f;
  const u1 = f + L;

  return [
    `M ${map(0, 0)}`,
    `C ${map(f * a, 0)} ${map(u0, f * (1 - a))} ${map(u0, f)}`,
    `L ${map(u0, T - r)}`,
    `C ${map(u0, T - r + r * k)} ${map(u0 + r - r * k, T)} ${map(u0 + r, T)}`,
    `L ${map(u1 - r, T)}`,
    `C ${map(u1 - r + r * k, T)} ${map(u1, T - r + r * k)} ${map(u1, T - r)}`,
    `L ${map(u1, f)}`,
    `C ${map(u1, f * (1 - a))} ${map(u1 + f - f * a, 0)} ${map(u1 + f, 0)}`,
    'Z',
  ].join(' ');
}

function SunGlyph() {
  return (
    <g fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round">
      <circle cx="12" cy="12" r="4.2" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
        const t = (deg * Math.PI) / 180;
        return (
          <line
            key={deg}
            x1={12 + Math.cos(t) * 7}
            y1={12 + Math.sin(t) * 7}
            x2={12 + Math.cos(t) * 9.2}
            y2={12 + Math.sin(t) * 9.2}
          />
        );
      })}
    </g>
  );
}

function MoonGlyph() {
  return (
    <path
      d="M19.6 14.6A7.9 7.9 0 0 1 9.4 4.4a7.9 7.9 0 1 0 10.2 10.2z"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinejoin="round"
    />
  );
}

function runCircularReveal(
  next: ThemeMode,
  apply: (mode: ThemeMode) => void,
  how: 'circle' | 'fade' | 'none',
  origin: { x: number; y: number } | null,
  duration: number,
) {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
  };
  let applied = false;
  const update = () => {
    if (applied) return;
    applied = true;
    apply(next);
  };

  const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (
    how === 'none' ||
    reduced ||
    !doc.startViewTransition ||
    document.visibilityState !== 'visible'
  ) {
    update();
    return;
  }

  const styleEl = document.createElement('style');
  styleEl.textContent =
    how === 'circle'
      ? '::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}'
      : `::view-transition-old(root),::view-transition-new(root){animation-duration:${duration}ms}`;
  document.head.appendChild(styleEl);

  const vt = doc.startViewTransition(update);
  window.setTimeout(update, 300);

  if (how === 'circle' && origin) {
    const radius = Math.hypot(
      Math.max(origin.x, window.innerWidth - origin.x),
      Math.max(origin.y, window.innerHeight - origin.y),
    );
    vt.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${origin.x}px ${origin.y}px)`,
              `circle(${radius}px at ${origin.x}px ${origin.y}px)`,
            ],
          },
          {
            duration,
            easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {});
  }

  vt.finished.finally(() => styleEl.remove());
}

export function ThemeTab({
  theme,
  onChangeTheme,
  edge = 'right',
  reveal = 'circle',
  revealDuration = 700,
  buttonSize = 44,
  padding = 9,
  gap = 8,
  shoulder = 22,
  roundness = 1,
}: ThemeTabProps) {
  const [ringOn, setRingOn] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setRingOn(true), 60);
    return () => window.clearTimeout(t);
  }, []);

  const options: ThemeMode[] = ['light', 'dark'];
  const b = Math.max(24, buttonSize);
  const T = b + padding * 2;
  const L = options.length * b + (options.length - 1) * gap + padding * 2;
  const r = Math.max(0, Math.min(T - 1, (T / 2) * Math.max(0, Math.min(1, roundness)), L / 2));
  const f = Math.max(0, Math.min(shoulder, T - r));
  const vertical = edge === 'left' || edge === 'right';
  const W = vertical ? T : L + 2 * f;
  const H = vertical ? L + 2 * f : T;
  const ringR = b / 2 - 2;
  const circ = 2 * Math.PI * ringR;

  const handlePick = (next: ThemeMode, el: HTMLButtonElement) => {
    if (next === theme) return;
    const rect = el.getBoundingClientRect();
    const origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    runCircularReveal(next, onChangeTheme, reveal, origin, Math.max(150, revealDuration));
  };

  const tabBg = theme === 'dark' ? '#161616' : '#0a0a0a';
  const accentOf = (m: ThemeMode) => (m === 'light' ? '#ffda46' : '#8f9bff');
  const labelOf: Record<ThemeMode, string> = {
    light: 'Light theme',
    dark: 'Dark theme',
  };

  return (
    <div className={styles.anchor} data-edge={edge}>
      <div
        role="radiogroup"
        aria-label="Color theme"
        className={styles.tab}
        style={{ width: W, height: H }}
      >
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className={styles.shape}
          aria-hidden="true"
        >
          <path d={tabPath(edge, L, T, f, r)} fill={tabBg} />
        </svg>

        {options.map((m, idx) => {
          const along = f + padding + idx * (b + gap);
          const across = (T - b) / 2;
          const pos = vertical ? { left: across, top: along } : { left: along, top: across };
          const isOn = theme === m;

          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={isOn}
              aria-label={labelOf[m]}
              title={labelOf[m]}
              className={styles.btn}
              style={{ ...pos, width: b, height: b }}
              onClick={(e) => handlePick(m, e.currentTarget)}
            >
              <svg
                width={b}
                height={b}
                viewBox={`0 0 ${b} ${b}`}
                className={styles.ringSvg}
                aria-hidden="true"
              >
                <circle
                  cx={b / 2}
                  cy={b / 2}
                  r={ringR}
                  fill="none"
                  stroke="rgba(255, 250, 240, 0.16)"
                  strokeWidth={2}
                />
                <circle
                  cx={b / 2}
                  cy={b / 2}
                  r={ringR}
                  fill="none"
                  stroke={accentOf(m)}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeDasharray={circ}
                  strokeDashoffset={isOn && ringOn ? 0 : circ}
                  className={styles.ringProgress}
                />
              </svg>
              <svg
                width={Math.round(b * 0.46)}
                height={Math.round(b * 0.46)}
                viewBox="0 0 24 24"
                className={styles.glyph}
                data-on={isOn ? '' : undefined}
                aria-hidden="true"
              >
                {m === 'light' ? <SunGlyph /> : <MoonGlyph />}
              </svg>
            </button>
          );
        })}
      </div>
    </div>
  );
}
