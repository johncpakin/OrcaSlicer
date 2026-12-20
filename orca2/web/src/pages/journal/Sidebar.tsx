/* Journal sidebar facets: type, outcome, printer, filament. Each count is "what you'd get" with that facet changed. */
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../components/Icon';
import type { Model } from '../../data/model';
import { filtered, OUTCOMES, outcomeKey, type Filters, type TypeFacet } from './logic';

interface Item { id: string; label: string; n: number; on: boolean; icon: ReactNode }

/** `check`: each row is a filter you switch on and off, so it carries a tick box that shows which one is on (and
    that a second click takes it off). Without it the rows are a choice of one, like the Journal's type. */
function Facet({ title, items, onPick, check, extra }: { title: string; items: Item[]; onPick: (id: string) => void; check?: boolean; extra?: ReactNode }) {
  return (
    <div>
      {extra ? <div className="eyebrow facet-head"><span>{title}</span>{extra}</div> : <div className="eyebrow">{title}</div>}
      <div className="navlist facet">
        {items.map((it) => (check ? (
          <button type="button" key={it.id} className="navitem" role="checkbox" aria-checked={it.on} title={it.on ? `Showing only ${it.label}. Click to show everything again.` : `Show only ${it.label}`} onClick={() => onPick(it.id)}>
            <span className="box">{it.on && <Icon name="check" size="sm" />}</span>{it.icon}{it.label}<span className="count">{it.n}</span>
          </button>
        ) : (
          <button type="button" key={it.id} className="navitem" aria-current={it.on ? 'true' : undefined} onClick={() => onPick(it.id)}>
            {it.icon}{it.label}<span className="count">{it.n}</span>
          </button>
        )))}
      </div>
    </div>
  );
}

const TYPES: Array<[TypeFacet, string, IconName]> = [['all', 'Everything', 'book'], ['print', 'Prints', 'printer'], ['slice', 'Slices only', 'layers']];

/** `narrowed`: something is hiding entries (a filter, a search, a date range); `onClear` shows everything again. */
export function Sidebar({ model, s, set, narrowed, onClear }: { model: Model; s: Filters; set: (patch: Partial<Filters>) => void; narrowed?: boolean; onClear?: () => void }) {
  const byType = filtered(model, s, 'type');
  const typeN: Record<TypeFacet, number> = {
    all: byType.length, print: byType.filter((e) => e.type === 'print').length,
    slice: byType.filter((e) => e.type === 'slice').length,
  };
  const byO = filtered(model, s, 'outcome');
  const outcomes = OUTCOMES.map(([id, label]) => ({
    id, label, n: byO.filter((e) => outcomeKey(model, e) === id).length, on: s.outcome === id, icon: <span className={`pill ${id} bare sw`} />,
  })).filter((x) => x.n || x.on);
  const byP = filtered(model, s, 'printer');
  const printers = model.data.printers.map((p) => ({
    id: p.id, label: p.name, n: byP.filter((e) => e.printerId === p.id).length, on: s.printer === p.id, icon: <Icon name="printer" />,
  }));
  const mats: Record<string, number> = {};
  filtered(model, s, 'material').forEach((e) => { const m = model.materialOf(e.filament) || '—'; mats[m] = (mats[m] || 0) + 1; });
  if (s.material && !mats[s.material]) mats[s.material] = 0;
  const materials = Object.keys(mats).sort().map((m) => ({ id: m, label: m, n: mats[m], on: s.material === m, icon: <Icon name="spool" /> }));
  const toggle = (k: 'outcome' | 'printer' | 'material') => (id: string) => set({ [k]: s[k] === id ? null : id });
  return (
    <aside className="sidebar pane">
      <div className="pane-body">
        <Facet title="Journal" items={TYPES.map(([id, label, icon]) => ({ id, label, n: typeN[id], on: s.type === id, icon: <Icon name={icon} /> }))}
          onPick={(id) => set({ type: id as TypeFacet })}
          // in the heading row, and its place is kept when there is nothing to clear: ticking a filter moves nothing
          extra={onClear && <button type="button" className={`facet-clear${narrowed ? '' : ' off'}`} tabIndex={narrowed ? 0 : -1} aria-hidden={!narrowed} onClick={onClear}><Icon name="x" size="sm" />Show everything</button>} />
        <Facet check title="Outcome" items={outcomes} onPick={toggle('outcome')} />
        <Facet check title="Printer" items={printers} onPick={toggle('printer')} />
        <Facet check title="Filament" items={materials} onPick={toggle('material')} />
      </div>
    </aside>
  );
}
