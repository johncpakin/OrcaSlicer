import type { ReactNode } from 'react';
import { cssVars } from '../lib/cssVars';
import { cx } from '../lib/cx';

export interface SpecCell { k: ReactNode; v: ReactNode; unit?: ReactNode; wide?: boolean }

/** Hairline spec table (`.spec-table`): one line per cell, "Label … value unit", 3 columns
    (2 when its container is narrow, or always with `two`). Put it inside a `.cq` container. */
export function SpecTable({ cells, two, facts }: { cells: SpecCell[]; two?: boolean; facts?: boolean }) {
  return (
    <div className={cx('spec-table', two && 'two', facts && 'facts')}>
      {cells.map((c, i) => (
        <div className={cx('c', c.wide && 'wide')} key={i}>
          <span className="k">{c.k}</span>
          <span className="v">{c.v}{c.unit != null && <span className="u">{c.unit}</span>}</span>
        </div>
      ))}
    </div>
  );
}

export interface Fact { k: ReactNode; v: ReactNode; wide?: boolean }

/** Two-column label/value grid (`.fact-grid`). */
export function FactGrid({ items }: { items: Fact[] }) {
  return (
    <div className="fact-grid">
      {items.map((f, i) => <div className={cx(f.wide && 'wide')} key={i}><span className="k">{f.k}</span><span className="v">{f.v}</span></div>)}
    </div>
  );
}

/** One tight row of results, each value followed by its small label (`.results`). */
export function ResultsStrip({ items }: { items: Array<{ v: ReactNode; k: ReactNode }> }) {
  return (
    <div className="results">
      {items.map((r, i) => <span className="r" key={i}><span className="v">{r.v}</span><span className="k">{r.k}</span></span>)}
    </div>
  );
}

/** Detail-header fact strip (`.factstrip` > `.fact`): one row, never wraps. */
export function FactStrip({ facts }: { facts: Array<{ k: ReactNode; v: ReactNode; sub?: ReactNode; mono?: boolean; grow?: boolean }> }) {
  return (
    <div className="factstrip">
      {facts.map((f, i) => (
        <div className={cx('fact', f.grow && 'grow')} key={i}>
          <span className="k">{f.k}</span>
          <span className={cx('v', f.mono && 'mono')}>{f.v}</span>
          {f.sub && <span className="sub">{f.sub}</span>}
        </div>
      ))}
    </div>
  );
}

/** Filament colour dot. The colour is data, so it travels as a CSS variable. */
export function Swatch({ color, big, title }: { color: string; big?: boolean; title?: string }) {
  return <span className={cx('swatch', big && 'big')} title={title} style={cssVars({ '--swatch': color })} />;
}

/** `.progress` bar; `pct` 0–100. */
export function Progress({ pct, tone, label }: { pct: number; tone?: 'info' | 'warn'; label?: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div className={cx('progress', tone)} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <i style={cssVars({ '--pct': `${v}%` })} />
    </div>
  );
}

/** Key/value list (`dl.kv`). */
export function KeyValue({ rows }: { rows: Array<[ReactNode, ReactNode]> }) {
  return <dl className="kv">{rows.map(([k, v], i) => [<dt key={`k${i}`}>{k}</dt>, <dd key={`v${i}`}>{v}</dd>])}</dl>;
}
