import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { animate, easings, motion } from '../lib/motion';
import { setCssVar } from '../lib/cssVars';
import { store } from '../lib/storage';
import { cx } from '../lib/cx';

const WIDTH_KEY = 'orca2.insp.width';
const MIN_W = 420;
const MAX_W = 840;
const readSavedWidth = (): number | null => {
  const n = Number(store(WIDTH_KEY));
  return Number.isFinite(n) && n >= MIN_W && n <= MAX_W ? n : null;
};

/** The element the inspector mounts into (the window's `.o2-main`); AppShell provides it. */
export const InspectorHost = createContext<HTMLElement | null>(null);

export interface InspectorProps {
  open: boolean;
  onClose: () => void;
  /** Header row content (`.insp-head`): title line, sub line, actions. */
  head: ReactNode;
  /** Left column (gallery, ~53 %): a stack of sections. */
  left: ReactNode;
  /** Right column (information, ~47 %). */
  right: ReactNode;
  expanded?: boolean;
  onExpandedChange?: (v: boolean) => void;
  /** ↑ / ↓ step through the list the inspector was opened from. */
  onStep?: (dir: -1 | 1) => void;
  /** Change it when the inspected item changes: head and body crossfade in place, the panel stays put. */
  swapKey?: string;
  label?: string;
}

/** Slide-over inspector (INSPECTOR-SPEC-R4, locked motion):
    open: panel slides in over --dur-panel-open (280 ms, --ease-out) while the scrim fades; sections fade up
    --dur-stagger (30 ms) apart after --dur-stagger-delay. close: reverse, --dur-panel-close (180 ms, --ease-in).
    Item switches crossfade. prefers-reduced-motion: plain fades, no slide, no stagger.
    Transform and opacity only, on the compositor (WAAPI); every number comes from tokens.ts. */
export function Inspector({ open, onClose, head, left, right, expanded = false, onExpandedChange, onStep, swapKey, label = 'Inspector' }: InspectorProps) {
  const host = useContext(InspectorHost);
  const [mounted, setMounted] = useState(open);
  const [resizing, setResizing] = useState(false);
  const [dockWidth, setDockWidth] = useState<number | null>(readSavedWidth);
  const panel = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<Element | null>(null);
  const firstSwap = useRef(true);

  if (open && !mounted) setMounted(true);

  // apply persisted/dragged docked width via CSS custom property (no inline styles)
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    setCssVar(el, '--insp-w', !expanded && dockWidth != null ? `${dockWidth}px` : null);
  }, [dockWidth, expanded, mounted]);

  const startResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (expanded || !panel.current) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const el = panel.current;
    const hostEl = el.parentElement;
    const maxW = Math.min(MAX_W, Math.round((hostEl?.clientWidth ?? window.innerWidth) * 0.72));
    const startX = e.clientX, startW = el.getBoundingClientRect().width;
    let latest = Math.round(Math.min(maxW, Math.max(MIN_W, startW)));
    try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setResizing(true);
    const onMove = (ev: PointerEvent) => {
      latest = Math.round(Math.min(maxW, Math.max(MIN_W, startW + (startX - ev.clientX))));
      setCssVar(el, '--insp-w', `${latest}px`);
    };
    const done = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      window.removeEventListener('blur', done);
      try { if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      setResizing(false);
      setDockWidth(latest);
      store(WIDTH_KEY, String(latest));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    window.addEventListener('blur', done);
  }, [expanded]);

  const resetWidth = useCallback(() => {
    setDockWidth(null);
    store(WIDTH_KEY, null);
  }, []);

  // enter
  useLayoutEffect(() => {
    if (!open || !mounted) return;
    const d = motion(), still = d.stagger === 0;
    lastFocus.current = document.activeElement;
    if (expanded) animate(scrim.current, [{ opacity: 0 }, { opacity: 1 }], { duration: d['panel-open'], easing: still ? 'linear' : easings.out });
    if (still) { animate(panel.current, [{ opacity: 0 }, { opacity: 1 }], { duration: d['panel-open'], easing: easings.standard }); return; }
    animate(panel.current, [{ transform: 'translateX(32px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: d['panel-open'], easing: easings.out });
  }, [open, mounted, expanded]);

  // exit: animate, then unmount
  useEffect(() => {
    if (open || !mounted) return;
    const d = motion(), still = d.stagger === 0;
    const a = animate(panel.current, still ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: 'translateX(32px)', opacity: 0 }],
      { duration: d['panel-close'], easing: easings.in, fill: 'forwards' });
    if (expanded) animate(scrim.current, [{ opacity: 1 }, { opacity: 0 }], { duration: d['panel-close'], easing: 'linear', fill: 'forwards' });
    const done = () => setMounted(false);
    if (a) a.onfinish = done; else done();
    (lastFocus.current as HTMLElement | null)?.focus?.({ preventScroll: true });
  }, [open, mounted, expanded]);

  // crossfade on item change
  useLayoutEffect(() => {
    if (firstSwap.current) { firstSwap.current = false; return; }
    const d = motion();
    panel.current?.querySelectorAll('.insp-head, .insp-body').forEach((el) =>
      animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: d['swap-in'], easing: easings.standard }));
  }, [swapKey]);

  const onKey = useCallback((e: KeyboardEvent) => {
    if (!open) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (e.key === 'Escape') { e.preventDefault(); if (expanded && onExpandedChange) onExpandedChange(false); else onClose(); }
    else if ((e.key === 'f' || e.key === 'F') && onExpandedChange) onExpandedChange(!expanded);
    else if (e.key === 'ArrowDown' && onStep) { e.preventDefault(); onStep(1); }
    else if (e.key === 'ArrowUp' && onStep) { e.preventDefault(); onStep(-1); }
  }, [open, onClose, expanded, onExpandedChange, onStep]);
  useEffect(() => { document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }, [onKey]);

  if (!mounted) return null;
  return createPortal(
    <>
      {expanded && <div ref={scrim} className={cx('insp-scrim', !open && 'leaving')} aria-hidden="true" onClick={() => onExpandedChange?.(false)} />}
      <section ref={panel} className={cx('insp', expanded ? 'expanded' : 'docked', resizing && 'resizing', !open && 'leaving')}
        role={expanded ? 'dialog' : 'complementary'} aria-modal={expanded || undefined} aria-label={label} tabIndex={-1}>
        {!expanded && (
          <div className="insp-resize" role="separator" aria-orientation="vertical" aria-label="Resize inspector (double-click to reset)"
            title="Drag to resize · double-click to reset" onPointerDown={startResize} onDoubleClick={resetWidth} />
        )}
        <header className="insp-head">{head}</header>
        <div className="insp-body">
          <Column side="left">{left}</Column>
          <Column side="right">{right}</Column>
        </div>
      </section>
    </>,
    host ?? document.body,
  );
}

/** One scrolling column with a soft fade at the bottom while there is more below (`[data-more]`). */
function Column({ side, children }: { side: 'left' | 'right'; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const s = scroller.current; if (!s) return;
    const check = () => setMore(s.scrollHeight - s.scrollTop - s.clientHeight > 4);
    check();
    s.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(s);
    return () => { s.removeEventListener('scroll', check); ro?.disconnect(); };
  }, []);
  return <div className={`insp-${side}`} data-more={more || undefined}><div ref={scroller} className="scroll">{children}</div></div>;
}
