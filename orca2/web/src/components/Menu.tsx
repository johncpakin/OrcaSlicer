import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cssVars } from '../lib/cssVars';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

export type MenuItem =
  | { sep: true }
  | { label: string; icon?: IconName; onClick: () => void; hint?: string; danger?: boolean; ai?: boolean; sep?: false; checked?: boolean };

/** Action menu anchored to a button (`.menu.o2-menu`), like Orca2.menu. AI items hide when AI is off. Items with
    `checked` (true or false) are a choice: the chosen one shows a check, the others keep its space. `align="start"`
    lines the menu up with the anchor's left edge (default: its right edge). The anchor can also be a point (a
    right-click): the menu opens with its top-left corner there, flipped to stay on screen. */
export type MenuAnchor = HTMLElement | { x: number; y: number };
export function Menu({ anchor, items, onClose, align = 'end' }: { anchor: MenuAnchor; items: MenuItem[]; onClose: () => void; align?: 'start' | 'end' }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const m = ref.current!.getBoundingClientRect();
    if (!(anchor instanceof HTMLElement)) {
      const x = anchor.x + m.width > innerWidth - 8 ? Math.max(8, anchor.x - m.width) : anchor.x;
      const y = anchor.y + m.height > innerHeight - 8 ? Math.max(8, anchor.y - m.height) : anchor.y;
      setPos({ x, y });
      return;
    }
    const r = anchor.getBoundingClientRect();
    const x = Math.max(8, Math.min(align === 'start' ? r.left : r.right - m.width, innerWidth - m.width - 8));
    const y = r.bottom + 4 + m.height > innerHeight - 8 ? r.top - 4 - m.height : r.bottom + 4;
    setPos({ x, y });
  }, [anchor, align]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !(anchor instanceof HTMLElement && anchor.contains(e.target as Node))) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [anchor, onClose]);
  return createPortal(
    <div ref={ref} className="menu o2-menu" role="menu" style={cssVars({ '--x': `${pos?.x ?? -9999}px`, '--y': `${pos?.y ?? -9999}px` })}>
      {items.map((it, i) => it.sep ? <hr key={i} /> : (
        <button type="button" role={it.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={it.checked} key={i}
          className={cx(it.danger && 'danger', it.ai && 'ai-only')} onClick={() => { onClose(); it.onClick(); }}>
          {it.checked !== undefined && <span className="check">{it.checked && <Icon name="check" />}</span>}
          {it.icon && <Icon name={it.icon} />}{it.label}{it.hint && <span className="faint">{it.hint}</span>}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** A "…" (or any) button that opens a Menu. */
export function MenuButton({ items, icon = 'more', label = 'More', size, children }: { items: MenuItem[]; icon?: IconName; label?: string; size?: 'sm'; children?: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className={cx('btn', size, !children && 'icon')} title={label} aria-label={children ? undefined : label} aria-haspopup="menu" aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <Icon name={icon} />{children}
      </button>
      {anchor && <Menu anchor={anchor} items={items} onClose={() => setAnchor(null)} />}
    </>
  );
}
