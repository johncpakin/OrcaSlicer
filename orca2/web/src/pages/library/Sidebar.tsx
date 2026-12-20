import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../../components/Icon';
import { Progress } from '../../components/Data';
import type { Model } from '../../data/model';
import { cx } from '../../lib/cx';
import { fmt } from '../../data/model';
import { folderCounts, folderName, folderPath, SMART, tagCounts, type LibState } from './logic';
import type { Collection } from '../../data/types';
import { cssVars, setCssVar } from '../../lib/cssVars';
import { store } from '../../lib/storage';
import { PARTS_DRAG } from './Results';

/** A rescan of the watched folders running in orca2d: the folder it is reading now and the files done of all. */
export interface ScanProgress { path?: string; done: number; total: number }

const OPEN_KEY = 'orca2.libtree', SECT_KEY = 'orca2.libsections', WIDTH_KEY = 'orca2.libsidew';
const MIN_W = 200, MAX_W = 520;   // px: narrow enough to give the parts room, wide enough for long folder names
const clampW = (w: number) => Math.round(Math.max(MIN_W, Math.min(MAX_W, w)));

/** The full name of a row whose name is cut off, shown beside it after a short hover. */
interface Tip { text: string; x: number; y: number }
const readSet = (key: string): Set<string> | null => { try { const v = JSON.parse(store(key) ?? 'null'); return Array.isArray(v) ? new Set(v.map(String)) : null; } catch { return null; } };

/** Something that folds away smoothly: its content keeps its place in the page and its height animates. */
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return <div className={cx('fold', open && 'open')} {...(open ? {} : { inert: '' })}><div className="fold-in">{children}</div></div>;
}

/** A sidebar section with a heading that folds it (remembered). `extra` sits at the right of the heading. */
function Section({ id, title, closed, toggle, extra, children }: { id: string; title: string; closed: Set<string>; toggle: (id: string) => void; extra?: ReactNode; children: ReactNode }) {
  const open = !closed.has(id);
  return (
    <div className="side-sect">
      <div className="side-head">
        <button type="button" className="side-title" aria-expanded={open} onClick={() => toggle(id)}><Icon name="chevronRight" size="sm" /><span className="eyebrow">{title}</span></button>
        {extra}
      </div>
      <Fold open={open}>{children}</Fold>
    </div>
  );
}

/** Library sidebar: smart views, the collection tree (folders fold, the open ones are remembered), tag cloud,
    imported folders (+ duplicates). */
export function Sidebar({ m, st, set, onNewCollection, onDuplicates, onFolderMenu, onDropParts, scan }: {
  m: Model; st: LibState; set: (p: Partial<LibState>) => void;
  onNewCollection: () => void; onDuplicates: () => void; onFolderMenu: (anchor: HTMLElement, i: number) => void;
  /** tiles dragged from the results onto a collection */
  onDropParts?: (collectionId: string, partIds: string[]) => void;
  scan?: ScanProgress | null;
}) {
  const [over, setOver] = useState<string | null>(null);
  // width: dragged at the right edge like the inspector's, remembered; double-click goes back to the default
  const aside = useRef<HTMLElement>(null);
  const [width, setWidth] = useState<number | null>(() => { const w = Number(store(WIDTH_KEY)); return w > 0 ? clampW(w) : null; });
  const [resizing, setResizing] = useState(false);
  useLayoutEffect(() => { if (aside.current) setCssVar(aside.current, '--side-w', width != null ? `${width}px` : null); }, [width]);
  const startResize = (e: PointerEvent<HTMLDivElement>) => {
    const el = aside.current; if (!el || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget, left = el.getBoundingClientRect().left;
    let latest = el.getBoundingClientRect().width;
    handle.setPointerCapture(e.pointerId);
    setResizing(true);
    const move = (ev: globalThis.PointerEvent) => { latest = clampW(ev.clientX - left); setCssVar(el, '--side-w', `${latest}px`); };
    const end = () => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end);
      setResizing(false); setWidth(latest); store(WIDTH_KEY, String(latest));
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  };
  const resetWidth = () => { setWidth(null); store(WIDTH_KEY, null); };
  // full name on hover, only when the name does not fit
  const [tip, setTip] = useState<Tip | null>(null);
  const tipTimer = useRef<number | null>(null);
  const hideTip = () => { if (tipTimer.current != null) { clearTimeout(tipTimer.current); tipTimer.current = null; } setTip(null); };
  const showTip = (e: MouseEvent<HTMLElement>, text: string) => {
    const name = e.currentTarget.querySelector<HTMLElement>('.name, .nm');
    if (!name || name.scrollWidth <= name.clientWidth + 1) return;
    const row = e.currentTarget.getBoundingClientRect(), edge = aside.current?.getBoundingClientRect().right ?? row.right;
    if (tipTimer.current != null) clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => setTip({ text, x: edge + 6, y: row.top + row.height / 2 }), 350);
  };
  useEffect(() => () => { if (tipTimer.current != null) clearTimeout(tipTimer.current); }, []);
  const partsDrag = (e: DragEvent) => [...e.dataTransfer.types].includes(PARTS_DRAG);
  const dropProps = (id: string) => ({
    onDragOver: (e: DragEvent) => { if (!partsDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== id) setOver(id); },
    onDragLeave: () => setOver((o) => (o === id ? null : o)),
    onDrop: (e: DragEvent) => {
      if (!partsDrag(e)) return;
      e.preventDefault(); setOver(null);
      try { onDropParts?.(id, JSON.parse(e.dataTransfer.getData(PARTS_DRAG)) as string[]); } catch { /* not ours */ }
    },
  });
  const { counts, tags } = tagCounts(m);
  const shown = st.allTags ? tags : tags.slice(0, 12);
  const inFolder = useMemo(() => folderCounts(m), [m]);
  const kids = useMemo(() => {
    const known = new Set(m.data.collections.map((c) => c.id)), map = new Map<string, Collection[]>();
    m.data.collections.forEach((c) => { const k = c.parentId && known.has(c.parentId) ? c.parentId : ''; map.set(k, [...(map.get(k) ?? []), c]); });
    map.forEach((list) => list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    return map;
  }, [m]);
  // which folders are open: remembered; the first time only the top level is. The folder being viewed is always reachable.
  const [open, setOpen] = useState<Set<string>>(() => readSet(OPEN_KEY) ?? new Set((kids.get('') ?? []).map((c) => c.id)));
  const [closed, setClosed] = useState<Set<string>>(() => readSet(SECT_KEY) ?? new Set());
  const flip = (id: string) => setOpen((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); store(OPEN_KEY, JSON.stringify([...next])); return next; });
  const flipSect = (id: string) => setClosed((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); store(SECT_KEY, JSON.stringify([...next])); return next; });
  useEffect(() => {
    const above = folderPath(m, st.coll).slice(0, -1).map((c) => c.id);
    if (above.some((id) => !open.has(id))) setOpen((cur) => { const next = new Set([...cur, ...above]); store(OPEN_KEY, JSON.stringify([...next])); return next; });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the folder being viewed changes
  }, [st.coll, m]);
  const node = (c: Collection, depth: number): ReactNode => {
    const inside = kids.get(c.id) ?? [], isOpen = open.has(c.id);
    return (
      <div key={c.id} role="treeitem" aria-expanded={inside.length ? isOpen : undefined} aria-selected={st.coll === c.id}>
        <div className={cx('tree-row', st.coll === c.id && 'current', over === c.id && 'drop-over')} style={cssVars({ '--depth': depth })} {...dropProps(c.id)}>
          {inside.length
            ? <button type="button" className={cx('twist', isOpen && 'open')} aria-label={isOpen ? `Close ${c.name}` : `Open ${c.name}`} onClick={() => flip(c.id)}><Icon name="chevronRight" size="sm" /></button>
            : <span className="twist" />}
          <button type="button" className="tree-label" onClick={() => { hideTip(); set({ coll: c.id }); }} onDoubleClick={() => { if (inside.length) flip(c.id); }}
            onMouseEnter={(e) => showTip(e, c.name)} onMouseLeave={hideTip}>
            <Icon name={c.icon as IconName} /><span className="name">{c.name}</span><span className="count">{inFolder.get(c.id) ?? 0}</span>
          </button>
        </div>
        {inside.length > 0 && <Fold open={isOpen}><div role="group">{inside.map((k) => node(k, depth + 1))}</div></Fold>}
      </div>
    );
  };
  const folderCtx = (e: MouseEvent<HTMLDivElement>, i: number) => {
    e.preventDefault();
    const b = e.currentTarget.querySelector<HTMLElement>('[data-folder-menu]');
    if (b) onFolderMenu(b, i);
  };
  return (
    <aside ref={aside} className={cx('sidebar pane lib-side', resizing && 'resizing')}>
      <div className="side-resize" role="separator" aria-orientation="vertical" aria-label="Resize sidebar (double-click to reset)"
        onPointerDown={startResize} onDoubleClick={resetWidth} />
      {tip && createPortal(<div className="o2-tip" role="tooltip" style={cssVars({ '--x': `${tip.x}px`, '--y': `${tip.y}px` })}>{tip.text}</div>, document.body)}
      <div className="pane-body" onScroll={hideTip}>
        <div>
          <div className="eyebrow">Library</div>
          <div className="navlist">
            {SMART.map((s) => {
              const n = m.data.parts.filter((p) => s.test(m, p)).length;
              return (
                <button type="button" key={s.id} className="navitem" aria-current={st.coll === s.id} onClick={() => set({ coll: s.id })}>
                  <Icon name={s.icon} />{s.label}<span className={cx('count', s.warn && n > 0 && 'warn')}>{n}</span>
                </button>
              );
            })}
          </div>
        </div>
        <Section id="collections" title="Collections" closed={closed} toggle={flipSect}
          extra={<button type="button" className="btn ghost sm icon" title="New collection" onClick={onNewCollection}><Icon name="plus" size="sm" /></button>}>
          <div className="tree" role="tree" aria-label="Collections">
            {(kids.get('') ?? []).map((c) => node(c, 0))}
            {!m.data.collections.length && <span className="small muted side-empty">Import a folder and it shows up here.</span>}
          </div>
        </Section>
        {tags.length > 0 && (
          <Section id="tags" title="Tags" closed={closed} toggle={flipSect}>
            <div className="tagcloud">
              {shown.map((t) => (
                <span key={t} role="button" tabIndex={0} className={cx('tag', st.tag === t && 'on')} onClick={() => set({ tag: st.tag === t ? null : t })}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set({ tag: st.tag === t ? null : t }); } }}>
                  {t} <span className="faint">{counts[t]}</span>
                </span>
              ))}
              {tags.length > 12 && <button type="button" className="more" onClick={() => set({ allTags: !st.allTags })}>{st.allTags ? 'fewer' : `${tags.length - 12} more…`}</button>}
            </div>
          </Section>
        )}
        {(m.data.watchFolders.length > 0 || m.data.duplicates.length > 0) && (
          <Section id="folders" title="Imported folders" closed={closed} toggle={flipSect}>
            <div className="folders">
              {m.data.watchFolders.map((w, i) => {
                const live = scan && scan.path === w.path ? scan : null;
                const busy = w.state === 'scanning' || !!live;
                const done = live ? live.done : w.done ?? 0, total = live ? live.total : w.total ?? 0;
                return (
                <div key={w.path + i} className="folder hover-host" onContextMenu={(e) => folderCtx(e, i)} onMouseEnter={(e) => showTip(e, w.path)} onMouseLeave={hideTip}>
                  <Icon name="folder" size="sm" />
                  <span className="nm">{folderName(w.path)}</span>
                  <button type="button" className="btn ghost icon on-hover" data-folder-menu title="Folder actions" onClick={(e) => onFolderMenu(e.currentTarget, i)}><Icon name="more" size="sm" /></button>
                  <span className="st">
                    {busy ? <span>scanning {done} of {total}</span> : w.exists === false ? <span className="warn">folder not found</span> : (
                      <>
                        <span>{w.files ?? 0} files · {w.lastScan ? `scanned ${fmt.ago(w.lastScan)}` : 'not scanned yet'}</span>
                        {w.missing > 0 && <><span>·</span><span className="warn" title="Files the library knows but the folder no longer has">{w.missing} missing</span></>}
                      </>
                    )}
                  </span>
                  {busy && <Progress tone="info" pct={(done / (total || 1)) * 100} label={`Scanning ${folderName(w.path)}`} />}
                </div>
                );
              })}
            </div>
            {m.data.duplicates.length > 0 && (
              <div className="navlist nav-dups">
                <button type="button" className="navitem" onClick={onDuplicates}><Icon name="copy" />Duplicates<span className="count warn">{m.data.duplicates.length}</span></button>
              </div>
            )}
          </Section>
        )}
      </div>
    </aside>
  );
}
