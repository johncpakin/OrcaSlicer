/* The Journal's header strips: the totals line (bound to the active filter) and "Needs your verdict" (UX-REVIEW §2.3). */
import { useState } from 'react';
import { SrcChip } from '../../components/Chip';
import { Icon } from '../../components/Icon';
import { PartThumb } from '../../components/Thumb';
import type { Model } from '../../data/model';
import type { JournalEntry } from '../../data/types';
import { cx } from '../../lib/cx';
import { store } from '../../lib/storage';
import { partOf, rangeLabel, rateTone, type Range } from './logic';
import { VerdictButtons, stop, type JournalActions } from './shared';

export function Totals({ model, list, range }: { model: Model; list: JournalEntry[]; range: Range }) {
  const { fmt, data } = model;
  const prints = list.filter((e) => e.type === 'print'), slices = list.length - prints.length;
  const decided = prints.filter((e) => e.outcome === 'pass' || e.outcome === 'fail' || e.outcome === 'partial');
  const n = (o: string) => decided.filter((e) => e.outcome === o).length;
  const passes = n('pass'), rate = decided.length ? Math.round(passes / decided.length * 100) : null;
  const unrated = prints.filter((e) => e.state === 'complete' && !e.outcome).length;
  const grams = prints.reduce((s, e) => s + (e.state === 'printing' ? 0 : (e.grams || 0)), 0);
  const secs = prints.reduce((s, e) => s + (e.actual_time_s || 0), 0);
  const perKg = data.meta.costPerKg || 20, cost = grams / 1000 * perKg;
  return (
    <div className="win-strip totals">
      <span className="eyebrow">{rangeLabel(range)}</span>
      <span className="t"><b>{list.length}</b> entries<small>{prints.length} prints{slices ? ` · ${slices} slices` : ''}</small></span>
      <span className="t">
        <b className={rate == null ? undefined : rateTone(rate, 60)}>{rate == null ? '—' : `${rate} %`}</b> pass
        <small>{passes} ✓ · {n('partial')} ~ · {n('fail')} ✗{unrated ? ` · ${unrated} unrated` : ''}</small>
      </span>
      <span className="t"><b>{fmt.duration(secs)}</b><small>printing</small></span>
      <span className="t"><b>{grams >= 1000 ? `${(grams / 1000).toFixed(2)} kg` : `${Math.round(grams)} g`}</b><small>≈ ${cost.toFixed(0)} at ${perKg}/kg</small></span>
      <SrcChip kind="auto" label="Automatic" title="Summed from the journal for the entries in view. Cost uses the price per kg from Settings → Units & cost." />
    </div>
  );
}

function VerdictCard({ a, e, tagging, onDefect, onDone }: {
  a: JournalActions; e: JournalEntry; tagging: boolean; onDefect: (code: string) => void; onDone: () => void;
}) {
  const m = a.model, p = partOf(m, e), { fmt } = m;
  const head = <b>{p.name}<span className="v">v{e.versionNo}</span></b>;
  const open = () => a.openPrint(e.id);
  if (tagging) {
    return (
      <div className="vcard tagging" data-entry={e.id} title="What went wrong? Tick all that apply" onClick={open}>
        <div className="t">{head}<small>what went wrong?</small></div>
        <div className="chips">
          {m.data.defectTypes.map((d) => (
            <button type="button" key={d.code} className="chip" aria-pressed={(e.defects || []).includes(d.code)} onClick={stop(() => onDefect(d.code))}>{d.label}</button>
          ))}
        </div>
        <span className={`pill ${e.outcome ?? ''}`}>{m.outcomeLabel(e)}</span>
        <button type="button" className="btn sm" title="Keep these defects and move on" onClick={stop(onDone)}>Done</button>
      </div>
    );
  }
  return (
    <div className="vcard" data-entry={e.id} title="Open print" role="link" tabIndex={0} onClick={open}
      onKeyDown={(ev) => { if (ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); open(); } }}>
      <PartThumb part={p} />
      <div className="t">
        {head}
        <small>{m.printerById(e.printerId)?.name ?? '—'} · {fmt.ago(e.finishedAt)} · {fmt.duration(e.actual_time_s)} · {fmt.grams(e.grams)}</small>
      </div>
      <VerdictButtons a={a} e={e} />
    </div>
  );
}

const OPEN_KEY = 'orca2.journal.verdicts.open';

/** A 44 px banner (title, count, thumbnail stack, the two newest names) that opens to one row of ≤ 2 cards
    (3 from 1600 px) + "and n more". Closed by default; the choice is remembered. A card that just got
    Fail/Partial stays to collect defects, and keeps the row open while it does. Nothing pending: no banner. */
export function VerdictStrip({ a, pending, tagging, max, onDefect, onDone, onMore }: {
  a: JournalActions; pending: JournalEntry[]; tagging: Record<string, boolean>; max: number;
  onDefect: (e: JournalEntry, code: string) => void; onDone: (e: JournalEntry) => void; onMore: () => void;
}) {
  const [open, setOpen] = useState(() => store(OPEN_KEY) === '1');
  let show = pending.slice(0, max);
  for (const id of Object.keys(tagging)) { const e = a.model.entryById(id); if (e && !show.includes(e)) show.unshift(e); }
  show = show.slice(0, max);
  if (!show.length) return null;
  const more = pending.length - show.filter((e) => !e.outcome).length;
  const collecting = show.some((e) => tagging[e.id]);
  const expanded = open || collecting;
  const toggle = () => { const next = !expanded; setOpen(next); store(OPEN_KEY, next ? '1' : null); };
  // the two newest distinct parts by name (repeat runs of one part read as one name), then how many prints are left
  const label = (e: JournalEntry) => `${partOf(a.model, e).name} v${e.versionNo}`;
  const names = [...new Set(pending.map(label))].slice(0, 2);
  const rest = pending.filter((e) => !names.includes(label(e))).length;
  const count = `${pending.length} finished print${pending.length === 1 ? ' has' : 's have'} no verdict yet`;
  return (
    <section className={cx('vstrip', expanded && 'open')} aria-label="Needs your verdict">
      <div className="vbar" onClick={collecting ? undefined : toggle}>
        <h2 className="vtitle"><Icon name="alert" />Needs your verdict</h2>
        {pending.length > 0 && <span className="vcount" title={count}>{pending.length}</span>}
        {!expanded && (
          <>
            <span className="stack" aria-hidden="true">
              {pending.slice(0, 4).map((e) => <PartThumb key={e.id} part={partOf(a.model, e)} shape="sq" />)}
            </span>
            <span className="peek">
              {names.map((n, i) => <span key={n}>{i > 0 && ', '}<b>{n}</b></span>)}
              {rest > 0 && ` and ${rest} more`}
            </span>
          </>
        )}
        <button type="button" className="toggle" aria-expanded={expanded} disabled={collecting}
          title={collecting ? 'Finish the defects on this print first' : undefined} onClick={stop(toggle)}>
          {expanded ? 'Hide' : 'Review'}<Icon name={expanded ? 'chevronUp' : 'chevronDown'} size="sm" />
        </button>
      </div>
      {expanded && (
        <div className="vbody">
          {show.map((e) => <VerdictCard key={e.id} a={a} e={e} tagging={!!tagging[e.id]} onDefect={(c) => onDefect(e, c)} onDone={() => onDone(e)} />)}
          {more > 0 && (
            <button type="button" className="vmore" title="Show every print awaiting review" onClick={stop(onMore)}>
              and {more} more<Icon name="chevronRight" size="sm" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
