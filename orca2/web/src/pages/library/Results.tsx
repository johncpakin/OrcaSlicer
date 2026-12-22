import { useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { KindLabel } from '../../components/Chip';
import { PartThumb } from '../../components/Thumb';
import { fmt, type Model } from '../../data/model';
import type { Collection, Part } from '../../data/types';
import { cx } from '../../lib/cx';
import { fmtBytes } from '../inspector/facts';
import { latest, pendingEntry, snippet, type Match } from './logic';

export interface CardActions {
  model: Model;
  open(partId: string): void;
  openPrint(entryId: string): void;
  printAgain(p: Part): void;
  prepare(p: Part): void;
  more(anchor: HTMLElement, p: Part): void;
  /** right-click: the same menu as ⋯, at the pointer */
  context(at: { x: number; y: number }, p: Part): void;
  favorite(p: Part): void;
  /** multi-select: ids picked, and whether any are (then every tile shows its circle and a click toggles) */
  selected: ReadonlySet<string>;
  /** a click on a tile or row; returns true when it was a selection gesture (Cmd/Ctrl/Shift, or a selection is open) */
  select(e: MouseEvent, p: Part, force?: boolean): boolean;
  dragStart(e: DragEvent, p: Part): void;
}

/** MIME type of a Library drag: the ids of the parts being dragged onto a collection */
export const PARTS_DRAG = 'application/x-orca2-parts';

/** A collection shown as something to open: up to four of its parts as a preview, its name, and what it holds. */
export interface FolderInfo { c: Collection; parts: number; folders: number; preview: Part[] }
export interface FolderActions { open(id: string): void; drop(id: string, partIds: string[]): void }

function useFolderDrop(f: FolderInfo, a: FolderActions) {
  const [over, setOver] = useState(false);
  const ours = (e: DragEvent) => [...e.dataTransfer.types].includes(PARTS_DRAG);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => { if (!ours(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => { if (!ours(e)) return; e.preventDefault(); setOver(false); try { a.drop(f.c.id, JSON.parse(e.dataTransfer.getData(PARTS_DRAG)) as string[]); } catch { /* not ours */ } },
    },
  };
}
const holds = (f: FolderInfo) => [f.parts === 1 ? '1 part' : `${f.parts} parts`, f.folders ? (f.folders === 1 ? '1 folder' : `${f.folders} folders`) : null].filter(Boolean).join(' · ');

export function FolderCard({ f, a }: { f: FolderInfo; a: FolderActions }) {
  const drop = useFolderDrop(f, a);
  return (
    <a className={cx('card hover folder-card', drop.over && 'drop-over')} href={`#folder/${f.c.id}`} title={f.c.name} onClick={(e) => { e.preventDefault(); a.open(f.c.id); }} {...drop.props}>
      <span className="folder-ico"><Icon name="folder" /></span>
      <div className="body">
        <div className="name"><span>{f.c.name}</span></div>
        <div className="meta"><span>{holds(f)}</span></div>
      </div>
      {f.preview.length > 0 && (
        <div className={cx('folder-preview', `n${Math.min(f.preview.length, 5)}`)}>
          {f.preview.slice(0, 5).map((p) => <PartThumb key={p.id} part={p} shape="sq" lazy />)}
        </div>
      )}
      <Icon name="chevronRight" size="sm" />
    </a>
  );
}

export function FolderRow({ f, a }: { f: FolderInfo; a: FolderActions }) {
  const drop = useFolderDrop(f, a);
  return (
    <div className={cx('list-item folder-row', drop.over && 'drop-over')} role="button" tabIndex={0} onClick={() => a.open(f.c.id)} onKeyDown={(e) => { if (e.key === 'Enter') a.open(f.c.id); }} {...drop.props}>
      <span className="folder-ico"><Icon name="folder" /></span>
      <div className="cols"><div className="name-cell"><div className="name truncate">{f.c.name}</div><div className="small faint truncate">{holds(f)}</div></div></div>
      <Icon name="chevronRight" size="sm" />
    </div>
  );
}

const act = (fn: (e: MouseEvent<HTMLElement>) => void) => (e: MouseEvent<HTMLElement>) => { e.preventDefault(); e.stopPropagation(); fn(e); };

/** Corner pill: print state only (§2.2) — "Printed ×3 · ✓"; Awaiting review opens that print. */
function StatePill({ a, p }: { a: CardActions; p: Part }) {
  const m = a.model, prints = m.printsForPart(p.id), last = prints[0];
  if (!last) return <span className="pill bare" title="No print in the journal">Never printed</span>;
  const pend = pendingEntry(m, p);
  if (last.state === 'printing') return <span className="pill printing">Printing{prints.length > 1 ? ` · ×${prints.length}` : ''}</span>;
  if (pend) {
    return (
      <span className="pill pending" role="button" tabIndex={0} title={`Finished ${fmt.ago(pend.finishedAt)} — give it a verdict in the Journal`}
        onClick={act(() => a.openPrint(pend.id))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); a.openPrint(pend.id); } }}>
        Awaiting review
      </span>
    );
  }
  const cls = m.outcomeClass(last);
  const mark = ({ pass: '✓', fail: 'last failed', partial: 'partial', cancelled: 'cancelled', error: 'error' } as Record<string, string>)[cls] ?? '';
  return <span className={cx('pill', cls)} title={`Last print ${m.outcomeLabel(last)} · ${fmt.date(last.createdAt)}`}>Printed ×{prints.length}{mark ? ` · ${mark}` : ''}</span>;
}

/** What the last print of this part was, in words, for the card's second line. Nothing for a part never printed or one
    printing now: its pill already says so. */
function lastPrintText(a: CardActions, p: Part): string | null {
  const m = a.model, last = m.printsForPart(p.id)[0];
  if (!last || last.state === 'printing') return null;
  const pend = pendingEntry(m, p);
  return pend ? `Finished ${fmt.ago(pend.finishedAt)}` : `Last print: ${m.outcomeLabel(last)} · ${fmt.date(last.createdAt)}`;
}

function Actions({ a, p }: { a: CardActions; p: Part }) {
  const plan = a.model.printAgainPlan(p), good = !!plan.entry;
  return (
    <>
      {good && <button type="button" className="btn sm primary" title={plan.reason} onClick={act(() => a.printAgain(p))}><Icon name="printer" size="sm" />Print again</button>}
      <button type="button" className={cx('btn sm', !good && 'primary')} title={`Add ${p.name} to current plate (keeps your printer & presets)`} onClick={act(() => a.prepare(p))}><Icon name="layers" size="sm" />Add to plate</button>
      <button type="button" className="btn sm icon" title="More actions" onClick={act((e) => a.more(e.currentTarget, p))}><Icon name="more" size="sm" /></button>
    </>
  );
}

/** Star toggle: shows on hover, stays when starred. */
function Star({ a, p }: { a: CardActions; p: Part }) {
  return (
    <button type="button" className={cx('fav-btn', p.favorite && 'on')} aria-pressed={p.favorite} title={p.favorite ? 'Remove from favorites' : 'Add to favorites'}
      onClick={act(() => a.favorite(p))}><Icon name={p.favorite ? 'starFill' : 'star'} size="sm" /></button>
  );
}

/** Selection circle (top-right): shows on hover, on every tile once anything is selected. */
function SelDot({ a, p }: { a: CardActions; p: Part }) {
  const on = a.selected.has(p.id);
  return (
    <button type="button" className={cx('sel-dot', on && 'on')} role="checkbox" aria-checked={on} title={on ? 'Deselect' : 'Select'}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); a.select(e, p, true); }}>{on && <Icon name="check" size="sm" />}</button>
  );
}

const ctx = (a: CardActions, p: Part) => (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); a.context({ x: e.clientX, y: e.clientY }, p); };

function Snip({ mt, q }: { mt: Match; q: string }) {
  const s = snippet(mt, q.trim().toLowerCase());
  return <>{s.pre}<mark>{s.hit}</mark>{s.post}</>;
}

const showsMatch = (mt?: Match) => !!mt && mt.field !== 'name' && mt.field !== 'tag';

export function PartCard({ a, p, match, q }: { a: CardActions; p: Part; match?: Match; q: string }) {
  const v = latest(p), sel = a.selected.has(p.id);
  const kind = v && v.kind !== 'imported' ? v.kind : null;
  // the second line: what the file is, and what the last print of it was. No placeholder when a fact is unknown.
  const facts = [p.formats.map((f) => f.toUpperCase()).join(' '), v?.fileSize ? fmtBytes(v.fileSize) : null].filter(Boolean).join(' · ');
  const last = lastPrintText(a, p);
  return (
    <a className={cx('card hover part-card', sel && 'selected')} href={`#part/${p.id}`} draggable onDragStart={(e) => a.dragStart(e, p)}
      onClick={act((e) => { if (!a.select(e, p)) a.open(p.id); })} onContextMenu={ctx(a, p)}>
      <PartThumb part={p} lazy>
        <div className="corner"><StatePill a={a} p={p} /></div>
        <div className="corner tr"><Star a={a} p={p} /><SelDot a={a} p={p} /></div>
        <div className="corner br on-hover"><Actions a={a} p={p} /></div>
        {(kind || p.tags.length > 0) && (
          <div className="corner bl">
            {kind && <KindLabel kind={kind} />}
            {p.tags.slice(0, 3).map((t) => <span key={t} className="tag">{t}</span>)}
          </div>
        )}
      </PartThumb>
      <div className="body">
        <div className="name">
          <span>{p.name}</span>
          {v && v.no > 1 && <span className="vcount" title={`${p.versions.length} versions`}>v{v.no}</span>}
        </div>
        <div className="meta">
          <span className="facts">{facts}</span>
          {last && <span className="last">{last}</span>}
        </div>
        {showsMatch(match) && <div className="match"><span className="k">{match!.field}</span><Snip mt={match!} q={q} /></div>}
      </div>
    </a>
  );
}

export function PartRow({ a, p, match, q }: { a: CardActions; p: Part; match?: Match; q: string }) {
  const m = a.model, last = m.lastPrint(p.id), v = latest(p), n = m.printsForPart(p.id).length;
  const coll = m.data.collections.find((c) => c.id === p.collection);
  const sub: ReactNode = showsMatch(match) ? <><span className="mono match-k">{match!.field}</span> <Snip mt={match!} q={q} /></> : p.tags.map((t) => '#' + t).join(' ');
  return (
    <div className={cx('list-item', a.selected.has(p.id) && 'selected')} role="button" tabIndex={0} draggable onDragStart={(e) => a.dragStart(e, p)}
      onClick={(e) => { if (!a.select(e, p)) a.open(p.id); }} onContextMenu={ctx(a, p)} onKeyDown={(e) => { if (e.key === 'Enter') a.open(p.id); }}>
      <SelDot a={a} p={p} />
      <PartThumb part={p} shape="sq" lazy />
      <div className="cols">
        <div className="name-cell">
          <div className="name truncate"><Star a={a} p={p} />{p.name}</div>
          <div className="small faint truncate">{sub}</div>
        </div>
        <div className="small muted truncate">{coll ? coll.name : '—'}</div>
        <div className="small mono muted nw">{fmt.dims(p.dims)}</div>
        <div className="small nw">{v && <><KindLabel kind={v.kind} /> <span className="faint mono">v{v.no}</span></>}</div>
        <div className="small mono num">{n ? `×${n}` : <span className="faint">—</span>}</div>
        <div className="small nw">{last ? <><span className={cx('pill', m.outcomeClass(last))}>{m.outcomeLabel(last)}</span> <span className="faint mono">{fmt.date(last.createdAt)}</span></> : <span className="faint">Never</span>}</div>
        <div className="acts on-hover"><Actions a={a} p={p} /></div>
      </div>
    </div>
  );
}

/** Recent rail: parts only, last printed or added. */
export function RecentRail({ m, onOpen, onContext }: { m: Model; onOpen: (id: string) => void; onContext?: (at: { x: number; y: number }, p: Part) => void }) {
  const items = m.data.recentParts.map((r) => ({ r, p: m.partById(r.partId) })).filter((x): x is { r: typeof x.r; p: Part } => !!x.p);
  if (!items.length) return null;
  return (
    <nav className="rail-strip" aria-label="Recent parts">
      <span className="eyebrow">Recent</span>
      {items.map(({ r, p }) => {
        const last = m.lastPrint(p.id), pr = last && m.printerById(last.printerId);
        const sub = r.why === 'added' ? `added ${fmt.ago(r.at)}`
          : last && last.state === 'printing' ? `printing now · ${pr ? pr.name : ''}`
            : `printed ${fmt.ago(r.at)}${last && last.outcome ? ' · ' + (({ pass: '✓ pass', fail: '✗ fail' } as Record<string, string>)[last.outcome] ?? last.outcome) : ''}`;
        return (
          <a key={p.id} className="rail-chip" href={`#part/${p.id}`} title={p.name} onClick={act(() => onOpen(p.id))}
            onContextMenu={(e) => { if (!onContext) return; e.preventDefault(); onContext({ x: e.clientX, y: e.clientY }, p); }}>
            <PartThumb part={p} shape="sq" />
            <span className="t"><b>{p.name}</b><span>{sub}</span></span>
          </a>
        );
      })}
    </nav>
  );
}
