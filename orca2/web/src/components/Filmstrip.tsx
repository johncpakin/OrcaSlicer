import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export interface FilmItem { id: string; thumb: ReactNode; title: ReactNode; sub?: ReactNode; label?: ReactNode; icon?: IconName; iconTone?: 'ai' | 'design' }

/** Version filmstrip (`.filmstrip` > `.film-tile`): four across, more scroll; optional "add" drop tile. */
export function Filmstrip({ items, current, onSelect, onAdd, addLabel = 'Add version', addSub = 'drop a file here' }: {
  items: FilmItem[]; current?: string; onSelect?: (id: string) => void; onAdd?: () => void; addLabel?: ReactNode; addSub?: ReactNode;
}) {
  return (
    <div className="filmstrip" role="listbox" aria-label="Versions">
      {items.map((it) => (
        <button type="button" key={it.id} className="film-tile" role="option" aria-selected={it.id === current} aria-current={it.id === current || undefined} onClick={() => onSelect?.(it.id)}>
          {it.thumb}
          <span className="t"><b>{it.title}</b>{it.sub}{it.icon && <Icon name={it.icon} className={it.iconTone} />}</span>
          {it.label && <span className="lbl">{it.label}</span>}
        </button>
      ))}
      {onAdd && (
        <button type="button" className="film-tile add" onClick={onAdd}>
          <span className="thumb"><Icon name="plus" /></span>
          <span className="t"><b>{addLabel}</b></span>
          <span className="lbl">{addSub}</span>
        </button>
      )}
    </div>
  );
}
