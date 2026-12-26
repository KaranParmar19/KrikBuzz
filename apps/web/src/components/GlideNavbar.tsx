import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import styles from './GlideNavbar.module.css';

export interface GlideNavItem {
  id: string;
  label: string;
  to: string;
  icon: ReactNode;
}

interface GlideNavbarProps {
  items: GlideNavItem[];
  activeId: string;
  bounce?: number;
  radius?: number;
  iconSize?: number;
  slotWidth?: number;
  barHeight?: number;
  gap?: number;
  ariaLabel?: string;
  className?: string;
}

const PAD = 5;
const NAME_PAD_L = 10;
const NAME_PAD_R = 8;
const NAV_DELAY_MS = 220;

export function GlideNavbar({
  items,
  activeId,
  bounce = 35,
  radius = 16,
  iconSize = 20,
  slotWidth = 64,
  barHeight = 44,
  gap = 6,
  ariaLabel = 'Main navigation',
  className,
}: GlideNavbarProps) {
  const navigate = useNavigate();
  const navRef = useRef<HTMLElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const navTimer = useRef<number | undefined>(undefined);
  const pendingRef = useRef<{ id: string | null; until: number }>({ id: null, until: 0 });

  const resolvedIndex = items.findIndex((it) => it.id === activeId);
  const [activeIndex, setActiveIndex] = useState(resolvedIndex);
  const [ready, setReady] = useState(false);
  const [labelWidths, setLabelWidths] = useState<number[]>([]);

  const labelsKey = items.map((it) => it.label).join('|');

  // Sync active tab with route changes unless a freshly clicked glide is mid-flight.
  useLayoutEffect(() => {
    const pending = pendingRef.current;
    if (pending.id && Date.now() < pending.until) {
      if (pending.id !== activeId) return;
      pendingRef.current = { id: null, until: 0 };
    }
    setActiveIndex(resolvedIndex);
  }, [activeId, resolvedIndex]);

  // Measure each label's exact width once in the active font so the gliding tile
  // moves using pure arithmetic with zero layout reads mid-animation.
  useLayoutEffect(() => {
    const container = measureRef.current;
    if (!container) return;
    const kids = Array.from(container.children) as HTMLElement[];

    const measure = () => {
      const next = kids.map((el) => el.getBoundingClientRect().width);
      setLabelWidths((prev) =>
        prev.length === next.length && prev.every((v, idx) => Math.abs(v - next[idx]!) < 0.05)
          ? prev
          : next,
      );
    };

    measure();
    let live = true;
    document.fonts?.ready?.then(() => {
      if (live) measure();
    });

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (live) measure();
          })
        : null;
    kids.forEach((k) => ro?.observe(k));

    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [labelsKey]);

  const measured = labelWidths.length === items.length;

  // Enable CSS transitions two frames after first placement so initial paint never jumps.
  useEffect(() => {
    if (ready || activeIndex < 0 || !measured) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setReady(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [ready, activeIndex, measured]);

  useEffect(() => () => window.clearTimeout(navTimer.current), []);

  const tabW = Math.max(slotWidth, iconSize + 24);
  const sidePad = (tabW - iconSize) / 2;

  let cursorX = PAD;
  let tileX = PAD;
  let tileW = tabW;
  items.forEach((_, idx) => {
    const w = tabW + (idx === activeIndex ? (labelWidths[idx] ?? 0) : 0);
    if (idx === activeIndex) {
      tileX = cursorX;
      tileW = w;
    }
    cursorX += w + gap;
  });

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>, item: GlideNavItem, idx: number) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (idx === activeIndex) return;

    e.preventDefault();
    pendingRef.current = { id: item.id, until: Date.now() + 2500 };
    setActiveIndex(idx);

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    window.clearTimeout(navTimer.current);
    if (prefersReduced) {
      navigate(item.to);
    } else {
      navTimer.current = window.setTimeout(() => {
        navigate(item.to);
      }, NAV_DELAY_MS);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir || !navRef.current) return;
    const links = Array.from(navRef.current.querySelectorAll<HTMLAnchorElement>('a[data-glide-tab]'));
    const current = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (current < 0) return;
    e.preventDefault();
    links[(current + dir + links.length) % links.length]?.focus();
  };

  // Concentric inner/outer radii and Framer bounce spring curve.
  const outerRadius = `${radius}px`;
  const innerRadius = `${Math.max(0, radius - PAD)}px`;
  const overshoot = 1 + Math.max(0, Math.min(100, bounce)) * 0.006;

  const navStyle = {
    '--glide-d': '0.28s',
    '--glide-td': '0.28s',
    '--glide-spring': `cubic-bezier(.34,${overshoot.toFixed(3)},.5,1)`,
    '--glide-pad': `${PAD}px`,
    '--glide-h': `${barHeight}px`,
    '--glide-gap': `${gap}px`,
    '--glide-outer': outerRadius,
    '--glide-inner': innerRadius,
  } as CSSProperties;

  return (
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      className={`${styles.bar}${className ? ` ${className}` : ''}`}
      data-ready={ready ? '' : undefined}
      onKeyDown={handleKeyDown}
      style={navStyle}
    >
      <span
        className={styles.tile}
        aria-hidden="true"
        style={{
          width: tileW,
          transform: `translateX(${tileX}px)`,
          opacity: activeIndex >= 0 && measured ? 1 : 0,
        }}
      />

      {items.map((item, idx) => {
        const isActive = idx === activeIndex;
        return (
          <Link
            key={item.id}
            to={item.to}
            data-glide-tab=""
            data-on={isActive ? '' : undefined}
            className={styles.tab}
            aria-label={item.label}
            aria-current={isActive ? 'page' : undefined}
            title={isActive ? undefined : item.label}
            style={{ paddingLeft: sidePad, paddingRight: sidePad }}
            onClick={(e) => handleLinkClick(e, item, idx)}
          >
            <span
              className={styles.icon}
              style={{ width: iconSize, height: iconSize }}
              aria-hidden="true"
            >
              {item.icon}
            </span>
            <span className={styles.name}>
              <span className={styles.nameClip}>
                <span
                  className={styles.nameText}
                  style={{ padding: `0 ${NAME_PAD_R}px 0 ${NAME_PAD_L}px` }}
                >
                  {item.label}
                </span>
              </span>
            </span>
          </Link>
        );
      })}

      <div ref={measureRef} className={styles.measure} aria-hidden="true">
        {items.map((item) => (
          <span
            key={item.id}
            className={styles.measureItem}
            style={{ padding: `0 ${NAME_PAD_R}px 0 ${NAME_PAD_L}px` }}
          >
            {item.label}
          </span>
        ))}
      </div>
    </nav>
  );
}
