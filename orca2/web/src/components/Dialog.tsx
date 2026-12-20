import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/cx';
import { Button, IconButton } from './Button';

/** Modal dialog (`.o2-scrim` > `.dialog`); `sheet` slides in from the right edge. Escape and the scrim close it.
    Footer convention: secondary actions left, `<span className="spacer" />`, then Cancel + primary.
    `headExtra` sits after the title; `closeLabel` swaps the × for a small ghost text button; `bare` drops the padded
    `.dialog-body` so the children lay out the dialog themselves. */
export function Dialog({ open, title, onClose, footer, size, sheet, className, headExtra, closeLabel, bare, children }: {
  open: boolean; title: ReactNode; onClose: () => void; footer?: ReactNode; size?: 'wide' | 'narrow'; sheet?: boolean;
  className?: string; headExtra?: ReactNode; closeLabel?: string; bare?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className={cx('o2-scrim', sheet && 'sheet')} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={cx('dialog', size, className)} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} tabIndex={-1}>
        <div className="dialog-head"><h2>{title}</h2>{headExtra}
          {closeLabel ? <Button size="sm" variant="ghost" className="close" onClick={onClose}>{closeLabel}</Button> : <IconButton icon="x" aria-label="Close" onClick={onClose} />}
        </div>
        {bare ? children : <div className="dialog-body">{children}</div>}
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
