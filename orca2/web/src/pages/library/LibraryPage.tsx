/* Library screen (mockups/index.html): a browse window. Sidebar (smart views, collections, tags, watched folders) ·
   header (Import…, ⋯) · Recent rail · search, sort, view · filter chips · card grid or list.
   Cards open the slide-over inspector; Print again / Prepare act from the hover corner. Right-click opens the ⋯ menu at
   the pointer; Cmd/Ctrl/Shift-click (or the circle on a tile) builds a selection that can be starred or moved into a
   collection, also by dragging it onto one in the sidebar. Sample mode mutates the model in place, like the mockup,
   and re-renders; real parts also save favorites, renames and collection moves in orca2d. */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { SampleBadge, useAppMenuItems } from '../../app/AppMenu';
import { ThemeSwitch } from '../../app/ThemeSwitch';
import { onIntent, openInPrepare, openScreen, takeIntent } from '../../app/nav';
import { Button } from '../../components/Button';
import { Empty } from '../../components/Card';
import type { IconName } from '../../components/Icon';
import { Search } from '../../components/Inputs';
import { Icon } from '../../components/Icon';
import { Menu, MenuButton, type MenuAnchor, type MenuItem } from '../../components/Menu';
import { Segmented } from '../../components/Segmented';
import { useToast } from '../../components/Toast';
import type { Model } from '../../data/model';
import { useData, useRefresh } from '../../data/source';
import type { ImportJob } from '../../api/client';
import type { Part, WatchFolder } from '../../data/types';
import { store } from '../../lib/storage';
import { InspectorProvider } from '../inspector/PartPrintInspector';
import { useInspector } from '../inspector/context';
import { ConfirmDialog } from '../inspector/dialogs';
import { DuplicatesDialog, ImportDialog, NameDialog, droppedFiles } from './dialogs';
import { activeFilters, browsing, childFolders, chipFacets, collectionScope, filtered, folderCounts, folderName, folderPath, INITIAL, recentFromJournal, smartById, soleRoot, type LibState, type Sort, type TileSize } from './logic';
import { moveToCollection, setFavorite } from './persist';
import { FolderCard, FolderRow, PARTS_DRAG, PartCard, PartRow, RecentRail, type CardActions, type FolderActions, type FolderInfo } from './Results';
import { Sidebar, type ScanProgress } from './Sidebar';

export function LibraryPage() {
  const { model, source } = useData();
  const [, refresh] = useRefresh();
  if (!model) {
    return (
      <div className="split o2-library">
        <section className="win-body">
          <header className="win-head lib-head"><h1>Library</h1><div className="actions"><ThemeSwitch /></div></header>
          <div className="pane-body"><Empty icon="library" title="Loading the library…">Reading your parts from orca2d.</Empty></div>
        </section>
      </div>
    );
  }
  return (
    <InspectorProvider onClose={refresh}>
      <LibraryScreen model={model} sample={source === 'sample'} refresh={refresh} />
    </InspectorProvider>
  );
}

const OPENED_KEY = 'orca2.libopened';   // ids of the parts opened lately, newest first (this computer only)
type Dlg = null | { kind: 'import'; files?: File[] } | { kind: 'newColl'; parts?: Part[] } | { kind: 'rename'; part: Part } | { kind: 'dups' } | { kind: 'unwatch'; i: number };

function LibraryScreen({ model: m, sample, refresh }: { model: Model; sample: boolean; refresh: () => void }) {
  const toast = useToast();
  const { client, reload } = useData();
  const inspector = useInspector();
  const appMenu = useAppMenuItems();
  const [st, setSt] = useState<LibState>(() => {
    const tile = store('orca2.libtile');
    return { ...INITIAL, view: store('orca2.libview') === 'list' ? 'list' : 'grid', tile: tile === 'sm' || tile === 'lg' ? tile : 'md' };
  });
  // going to another folder starts by looking around in it again ("Everything inside" is for the folder it was turned on in)
  const set = useCallback((patch: Partial<LibState>) => setSt((s) => ({ ...s, ...(patch.coll !== undefined && patch.coll !== s.coll ? { deep: false } : {}), ...patch })), []);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; items: MenuItem[] } | null>(null);
  const [sel, setSel] = useState<ReadonlySet<string>>(() => new Set());
  const selFrom = useRef<string | null>(null);   // Shift-click extends from here
  const clearSel = useCallback(() => { setSel((s) => (s.size ? new Set() : s)); selFrom.current = null; }, []);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const results = useRef<HTMLDivElement>(null);
  const q = useRef<HTMLInputElement>(null);

  const { list, matches } = filtered(m, st);
  const active = activeFilters(m, st);
  const facets = useMemo(() => chipFacets(m), [m]);
  const sm = smartById(st.coll), coll = m.data.collections.find((c) => c.id === st.coll);
  // looking around: the folders here are shown as folders to open, above the parts that sit directly in this one
  const browse = browsing(st);
  const root = useMemo(() => soleRoot(m), [m]);
  const counts = useMemo(() => folderCounts(m), [m]);
  const folders: FolderInfo[] = useMemo(() => {
    if (!browse) return [];
    return childFolders(m, coll ? coll.id : root ? root.id : null).map((c) => {
      const scope = collectionScope(m, c.id);
      return { c, parts: counts.get(c.id) ?? 0, folders: m.data.collections.filter((x) => x.parentId === c.id).length,
        preview: m.data.parts.filter((p) => !!p.collection && scope.has(p.collection)).slice(0, 4) };
    }).sort((a, b) => a.c.name.localeCompare(b.c.name, undefined, { numeric: true }));
  }, [browse, m, coll, counts, root]);
  // with one main folder it is the Library itself, so it is not repeated in the path
  const trail = coll ? folderPath(m, coll.id).filter((c) => c.id !== root?.id || c.id === coll.id) : [];
  // the Library's front page: folders, then what was printed, sliced and opened lately
  const home = browse && st.coll === 'all';
  const recent = useMemo(() => (home ? recentFromJournal(m) : { printed: [], sliced: [] }), [home, m]);
  const [lately, setOpened] = useState<string[]>(() => { try { const v = JSON.parse(store(OPENED_KEY) ?? '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } });
  const openedParts = home ? lately.map((id) => m.partById(id)).filter((p): p is Part => !!p).slice(0, 12) : [];
  const shelves = [{ id: 'printed', title: 'Recently printed', parts: recent.printed }, { id: 'sliced', title: 'Recently sliced', parts: recent.sliced }, { id: 'opened', title: 'Recently opened', parts: openedParts }].filter((x) => x.parts.length > 0);
  const canGoDeep = st.coll === 'all' || !!coll;
  const openFolder = (id: string) => { set({ coll: id }); results.current?.scrollTo({ top: 0 }); };

  // a selection belongs to the view it was made in
  useEffect(() => { clearSel(); }, [st.coll, clearSel]);

  // "/" focuses search; Esc clears the selection (unless a menu or dialog has it)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.o2-menu, dialog[open], .dialog')) clearSel();
      if (e.key === '/' && !/input|textarea|select/i.test((document.activeElement as HTMLElement | null)?.tagName ?? '')) { e.preventDefault(); q.current?.focus(); }
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [clearSel]);

  // another screen asked for a part ("Show in Library")
  useEffect(() => {
    const go = (i: { partId?: string }) => { if (i.partId && m.partById(i.partId)) inspector.openPart(i.partId, { list: [i.partId] }); };
    const i = takeIntent('library'); if (i) go(i);
    return onIntent('library', go);
  }, [m, inspector]);

  // watched-folder scans run in the background; the sidebar row is the progress (F4). Sample data simulates it.
  useEffect(() => {
    if (!sample) return;
    const t = setInterval(() => {
      let any = false;
      m.data.watchFolders.forEach((w) => {
        if (w.state !== 'scanning') return;
        any = true;
        w.done = Math.min(w.total ?? 0, (w.done ?? 0) + Math.max(1, Math.round((w.total ?? 60) / 60)));
        if (w.done >= (w.total ?? 0)) { w.state = 'idle'; w.files = w.total; w.lastScan = m.data.meta.now; toast(`Finished scanning ${w.path.split('/').pop()} · ${w.total} files`, 'ok'); }
      });
      m.data.watchFolders = m.data.watchFolders.filter((w) => !(w.once && w.state === 'idle'));
      if (any) refresh();
    }, 1500);
    return () => clearInterval(t);
  }, [m, sample, refresh, toast]);

  const imported = (r: { added: number; existing: number; failed: number; watching?: string }) => {
    reload();
    const parts = [r.added && `${r.added} imported`, r.existing && `${r.existing} already in the library`, r.failed && `${r.failed} failed`, r.watching && `watching ${folderName(r.watching)} for new files`].filter(Boolean);
    toast(parts.join(' · ') || 'No model files found', r.failed ? 'warn' : 'ok');
  };

  // Watched folders (real data): orca2d rescans them every few minutes and on request; the sidebar row of the
  // folder being read shows the progress, and the library reloads when new or changed files came in.
  const [scan, setScan] = useState<ScanProgress | null>(null);
  const scanning = useRef<number | null>(null);   // the scan this screen started and is polling
  useEffect(() => {
    if (sample || !client) return;
    let ws: WebSocket | null = null;
    try {
      ws = client.events((ev) => {
        if (ev.kind === 'library.import' && ev.event === 'done' && Number(ev.id) !== scanning.current && (Number(ev.added) > 0 || Number(ev.updated) > 0)) reload();
      });
    } catch { ws = null; }
    return () => ws?.close();
  }, [sample, client, reload]);
  useEffect(() => () => { scanning.current = null; }, []);
  const scanned = (job: ImportJob & { updated?: number; errors?: string[] }) => {
    const parts = [job.added && `${job.added} new`, job.updated && `${job.updated} changed`, job.failed && `${job.failed} could not be read`].filter(Boolean);
    const missing = job.errors?.filter((e) => e.endsWith('folder not found')).length ?? 0;
    if (job.state === 'failed') toast(`The rescan stopped: ${job.detail ?? 'the library service did not answer'}`, 'warn');
    else toast((parts.length ? `Rescan done · ${parts.join(' · ')}` : 'Rescan done · no new or changed files') + (missing ? ` · ${missing === 1 ? 'a watched folder is' : `${missing} watched folders are`} missing` : ''), job.failed || missing ? 'warn' : 'ok');
  };
  /** `quiet`: started by the screen itself (opening the Library), so it only speaks up when something came in. */
  async function rescan(ids?: string[], quiet = false) {
    if (sample) {
      m.data.watchFolders.forEach((w, i) => { if ((!ids || ids.includes(String(i))) && w.state !== 'scanning') { w.state = 'scanning'; w.done = 0; w.total = w.files || w.total || 40; } });
      refresh();
      return;
    }
    if (!client) { if (!quiet) toast('The library service is not running, so nothing can be rescanned.', 'warn'); return; }
    try {
      let job = await client.post<ImportJob & { path?: string }>('/api/v1/watch-folders/scan', ids ? { ids: ids.map(Number) } : {});
      scanning.current = job.id;
      while (job.state === 'running') {
        setScan({ path: job.path, done: job.done, total: job.total });
        await new Promise((r) => setTimeout(r, 500));
        if (scanning.current !== job.id) return;   // left the screen
        job = await client.importStatus(job.id);
      }
      scanning.current = null;
      setScan(null);
      reload();
      if (!quiet || job.added || (job as { updated?: number }).updated) scanned(job);
    } catch {
      scanning.current = null;
      setScan(null);
      if (!quiet) toast('Could not rescan the watched folders. Is the library service running?', 'warn');
    }
  }
  // opening the Library looks for new files in the imported folders straight away
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || sample || !client) return;
    opened.current = true;
    void rescan(undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the service is there
  }, [sample, client]);
  const folderKey = (w: WatchFolder, i: number) => w.id ?? String(i);

  const openPart = (id: string) => {
    if (!id.startsWith('job:')) setOpened((cur) => { const next = [id, ...cur.filter((x) => x !== id)].slice(0, 24); store(OPENED_KEY, JSON.stringify(next)); return next; });
    inspector.openPart(id, { list: list.map((p) => p.id) });
  };
  const clearFilters = () => set({ format: [], printed: null, material: null, printer: null, tag: null, q: '' });

  const actions: CardActions = {
    model: m,
    open: openPart,
    openPrint: (entryId) => inspector.openPrint(entryId),
    printAgain: (p) => {
      const plan = m.printAgainPlan(p);
      if (plan.mode === 'none') toast('Nothing to print');
      else void openInPrepare(p.id, plan.entry?.versionNo ?? p.versions[p.versions.length - 1].no, toast);
    },
    prepare: (p) => openInPrepare(p.id, p.versions[p.versions.length - 1].no, toast),
    more: (anchor, p) => setMenu({ anchor, items: partMenu(p, anchor) }),
    context: (at, p) => setMenu({ anchor: at, items: partMenu(p, at) }),
    favorite: (p) => favorite([p], !p.favorite),
    selected: sel,
    select: (e: MouseEvent, p: Part, force?: boolean) => {
      const range = e.shiftKey && !!selFrom.current, toggle = e.metaKey || e.ctrlKey;
      if (!force && !range && !toggle && !sel.size) return false;
      const next = new Set(sel);
      const ids = list.map((x) => x.id), i = range ? ids.indexOf(selFrom.current!) : -1, j = ids.indexOf(p.id);
      if (range && i >= 0 && j >= 0) ids.slice(Math.min(i, j), Math.max(i, j) + 1).forEach((id) => next.add(id));
      else { if (next.has(p.id)) next.delete(p.id); else next.add(p.id); selFrom.current = p.id; }
      setSel(next);
      return true;
    },
    dragStart: (e, p) => {
      const ids = sel.has(p.id) ? [...sel] : [p.id];
      e.dataTransfer.setData(PARTS_DRAG, JSON.stringify(ids));
      e.dataTransfer.effectAllowed = 'move';
    },
  };

  function favorite(parts: Part[], on: boolean) {
    parts.forEach((p) => setFavorite(client, p, on, refresh, () => toast(`Could not save the favorite for ${p.name}`, 'warn')));
    if (parts.length > 1) toast(on ? `${parts.length} parts added to favorites` : `${parts.length} parts removed from favorites`, 'ok');
  }
  function moveInto(parts: Part[], collId: string) {
    const c = m.data.collections.find((x) => x.id === collId);
    const where = c?.name ?? 'the collection', already = parts.filter((p) => p.collection === collId).length;
    void moveToCollection(client, parts, collId, refresh).then((n) => {
      const failed = parts.length - already - n;
      if (failed > 0) toast(`Could not move ${failed === 1 ? '1 part' : `${failed} parts`} to ${where}`, 'warn');
      else if (!n) toast(parts.length === 1 ? `${parts[0].name} is already in ${where}` : `All ${parts.length} parts are already in ${where}`);
      else if (parts.length === 1) toast(`${parts[0].name} moved to ${where}`, 'ok');
      else toast(`${parts.length} parts in ${where}${already ? ` (${n} moved, ${already} already there)` : ''}`, 'ok');
    });
  }
  const selParts = () => list.filter((p) => sel.has(p.id));

  function partMenu(p: Part, anchor: MenuAnchor): MenuItem[] {
    const latestVer = p.versions[p.versions.length - 1];
    const verNo = latestVer?.no ?? 1;
    const is3mf = !!latestVer && (latestVer.format.toLowerCase() === '3mf' || (latestVer.fileName?.toLowerCase().endsWith('.3mf') ?? false));
    return [
      { label: 'Add to current plate', icon: 'plus', hint: 'geometry only', onClick: () => void openInPrepare(p.id, verNo, toast, 'add') },
      { label: 'Open in new project', icon: 'layers', hint: 'keeps presets', onClick: () => void openInPrepare(p.id, verNo, toast, 'new_plate') },
      ...(is3mf ? [{ label: 'Open 3MF with its settings', icon: 'sliders' as const, hint: 'replaces project', onClick: () => void openInPrepare(p.id, verNo, toast, 'project') }] : []),
      { sep: true },
      { label: 'Add to collection…', icon: 'folderPlus', onClick: () => setTimeout(() => setMenu({ anchor, items: collectionMenu([p]) }), 0) },
      { label: p.favorite ? 'Remove from favorites' : 'Add to favorites', icon: p.favorite ? 'star' : 'starFill', onClick: () => favorite([p], !p.favorite) },
      { label: 'Rename…', icon: 'edit', onClick: () => setDlg({ kind: 'rename', part: p }) },
      ...(p.real && client ? [{ label: 'Reveal in Finder', icon: 'external' as const, onClick: () => { client.reveal({ part_id: Number(p.id), version_no: verNo }).catch(() => toast(`Could not find ${latestVer?.fileName ?? p.name} on disk`, 'warn')); } }] : []),
      { label: 'Show prints in Journal', icon: 'book', onClick: () => openScreen('journal', { partId: p.id }, toast) },
      { sep: true },
      { label: 'Open part', icon: 'arrowRight', onClick: () => openPart(p.id) },
    ];
  }
  function collectionMenu(parts: Part[]): MenuItem[] {
    const items: MenuItem[] = m.data.collections.map((c) => ({
      label: '\u2003'.repeat(Math.min(c.depth ?? 0, 5)) + c.name, icon: c.icon as IconName,
      hint: parts.length === 1 && parts[0].collection === c.id ? 'current' : '',
      onClick: () => moveInto(parts, c.id),
    }));
    return [...items, ...(items.length ? [{ sep: true } as const] : []), { label: 'New collection…', icon: 'plus', onClick: () => setDlg({ kind: 'newColl', parts }) }];
  }
  const headMenu: MenuItem[] = [
    ...(m.data.duplicates.length ? [{ label: 'Review duplicates', icon: 'copy' as const, hint: String(m.data.duplicates.length), onClick: () => setDlg({ kind: 'dups' }) }] : []),
  ];
  if (appMenu.length) headMenu.push(...(headMenu.length ? [{ sep: true } as const] : []), ...appMenu);

  const toggleChip = (f: 'format' | 'printed' | 'material' | 'printer', v: string) => {
    if (f === 'format') set({ format: st.format.includes(v) ? st.format.filter((x) => x !== v) : [...st.format, v] });
    else set({ [f]: st[f] === v ? null : v } as Partial<LibState>);
  };
  const chip = (f: 'format' | 'printed' | 'material' | 'printer', v: string, label: string, on: boolean) => (
    <button type="button" key={f + v} className="chip" aria-pressed={on} onClick={() => toggleChip(f, v)}>{label}</button>
  );

  // only files from outside import; a drag of tiles (PARTS_DRAG) is for the sidebar's collections
  const isFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');
  const onDragEnter = (e: DragEvent) => { if (dlg || !isFiles(e)) return; e.preventDefault(); depth.current++; setDragging(true); };
  const onDragLeave = (e: DragEvent) => { if (!isFiles(e)) return; if (--depth.current <= 0) { depth.current = 0; setDragging(false); } };
  const onDrop = (e: DragEvent) => { if (!isFiles(e)) return; e.preventDefault(); depth.current = 0; setDragging(false); void droppedFiles(e.dataTransfer).then((files) => setDlg({ kind: 'import', files })); };
  const dropParts = (collId: string, ids: string[]) => { const parts = ids.map((id) => m.partById(id)).filter((p): p is Part => !!p && !p.id.startsWith('job:')); if (parts.length) { moveInto(parts, collId); clearSel(); } };
  // a click on the empty space around the tiles clears the selection
  const onBlankClick = (e: MouseEvent<HTMLDivElement>) => { if ((e.target as HTMLElement).matches('.pane-body, .lib-view, .lib-grid, .part-grid, .list-view, .list')) clearSel(); };
  const selList = sel.size ? selParts() : [];
  const allFav = selList.length > 0 && selList.every((p) => p.favorite);

  const folderActions: FolderActions = { open: openFolder, drop: dropParts };
  const emptyView = !m.data.parts.length ? (
    <Empty icon="library" title="Your library is empty">Parts you import or print show up here.</Empty>
  ) : browse ? (
    <Empty icon="folder" title="Nothing in this folder yet">Drag parts onto it, or import a folder.</Empty>
  ) : (
    <Empty icon="search" title="No parts match" action={<Button onClick={clearFilters}>Clear filters</Button>}>
      Nothing in this view matches {active.join(' · ') || 'these filters'}.
    </Empty>
  );

  return (
    <div className="split o2-library">
      <Sidebar m={m} st={st} set={(p) => { set(p); if (p.coll) results.current?.scrollTo({ top: 0 }); }}
        onNewCollection={() => setDlg({ kind: 'newColl' })} onDuplicates={() => setDlg({ kind: 'dups' })}
        onFolderMenu={(anchor, i) => setMenu({ anchor, items: folderMenu(i) })} onDropParts={dropParts} scan={scan} />

      <section className={`win-body${dragging ? ' dragging' : ''}`} onDragEnter={onDragEnter} onDragOver={(e) => e.preventDefault()} onDragLeave={onDragLeave} onDrop={onDrop}>
        <header className="win-head lib-head">
          {coll && (
            <nav className="lib-crumbs" aria-label="Folder path">
              <button type="button" className="btn ghost sm icon" title={`Back to ${trail.length > 1 ? trail[trail.length - 2].name : 'Library'}`}
                onClick={() => openFolder(trail.length > 1 ? trail[trail.length - 2].id : 'all')}><Icon name="arrowLeft" /></button>
              <button type="button" className="crumb" onClick={() => openFolder('all')}>Library</button>
              {trail.slice(0, -1).map((c) => <span key={c.id} className="row gap-1"><Icon name="chevronRight" size="sm" /><button type="button" className="crumb" onClick={() => openFolder(c.id)}>{c.name}</button></span>)}
              <Icon name="chevronRight" size="sm" />
            </nav>
          )}
          <h1>{coll ? coll.name : sm?.label}</h1><span className="count">{browse ? counts.get(coll?.id ?? '') ?? m.data.parts.length : list.length}</span>
          <span className="sub">{active.length ? `Filtered by ${active.join(' · ')}` : coll ? '' : home && root ? root.name : sm?.sub(m)}</span>
          <div className="actions">
            {sample && <SampleBadge />}
            <Button variant="primary" icon="folderPlus" onClick={() => setDlg({ kind: 'import' })}>Import…</Button>
            <Button icon="refresh" disabled={!!scan} title="Look for new and changed files in the imported folders" onClick={() => void rescan()}>{scan ? 'Refreshing…' : 'Refresh'}</Button>
            {headMenu.length > 0 && <MenuButton items={headMenu} label="More" />}
            <ThemeSwitch />
          </div>
        </header>

        {!home && <RecentRail m={m} onOpen={openPart} onContext={(at, p) => setMenu({ anchor: at, items: partMenu(p, at) })} />}

        <div className="lib-tools">
          <div className="bar">
            <Search inputRef={q} kbd="/" placeholder="Search name, tags, notes, source, filament, printer…" value={st.q} onChange={(e) => set({ q: e.target.value.trim() ? e.target.value : '' })} />
            <span className="results-note">{browse
              ? <>{folders.length > 0 && <><b>{folders.length}</b> {folders.length === 1 ? 'folder' : 'folders'} · </>}<b>{list.length}</b> {list.length === 1 ? 'part' : 'parts'} here</>
              : <><b>{list.length}</b> of {m.data.parts.length} parts</>}</span>
            {canGoDeep && <button type="button" className="chip" aria-pressed={st.deep} title="Show every part in this folder and its subfolders as one list" onClick={() => set({ deep: !st.deep })}>Everything inside</button>}
            {active.length > 0 && <Button variant="ghost" size="sm" icon="x" onClick={clearFilters}>Clear</Button>}
            <span className="spacer" />
            <select className="select sort" aria-label="Sort" value={st.sort} onChange={(e) => set({ sort: e.target.value as Sort })}>
              <option value="updated">Recently updated</option>
              <option value="printed">Last printed</option>
              <option value="created">Date added</option>
              <option value="name">Name A–Z</option>
              <option value="time">Print time</option>
              <option value="prints">Most printed</option>
            </select>
            <Segmented label="View" value={st.view} onChange={(v) => { set({ view: v }); store('orca2.libview', v); }}
              options={[{ value: 'grid', label: 'Grid', icon: 'grid' }, { value: 'list', label: 'List', icon: 'list' }]} />
            {st.view === 'grid' && (
              <select className="select tile-size" aria-label="Tile size" title="Tile size" value={st.tile}
                onChange={(e) => { const tile = e.target.value as TileSize; set({ tile }); store('orca2.libtile', tile); }}>
                <option value="sm">Small</option>
                <option value="md">Medium</option>
                <option value="lg">Large</option>
              </select>
            )}
          </div>
          <div className="chiprow">
            <span className="lbl">Format</span>{['stl', '3mf', 'step'].map((f) => chip('format', f, f.toUpperCase(), st.format.includes(f)))}
            <span className="lbl">Printed</span>{chip('printed', 'yes', 'Printed', st.printed === 'yes')}{chip('printed', 'no', 'Not printed', st.printed === 'no')}{chip('printed', 'fail', 'Failed', st.printed === 'fail')}
            {facets.mats.length > 0 && <span className="lbl">Material</span>}{facets.mats.map((x) => chip('material', x, x, st.material === x))}
            {facets.prs.length > 0 && <span className="lbl">Printer</span>}{facets.prs.map((id) => chip('printer', id, m.printerById(id)?.name ?? id, st.printer === id))}
          </div>
        </div>

        {sel.size > 0 && (
          <div className="sel-bar" role="toolbar" aria-label="Selection">
            <b>{sel.size} selected</b>
            <Button size="sm" icon="folderPlus" onClick={(e) => setMenu({ anchor: e.currentTarget, items: collectionMenu(selList) })}>Add to collection…</Button>
            <Button size="sm" icon={allFav ? 'star' : 'starFill'} onClick={() => favorite(selList, !allFav)}>{allFav ? 'Unfavorite' : 'Favorite'}</Button>
            <span className="spacer" />
            <button type="button" className="btn sm ghost" title="Clear selection (Esc)" onClick={clearSel}><Icon name="x" size="sm" />Clear</button>
          </div>
        )}

        <div className="pane-body" ref={results} onClick={onBlankClick}>
          <div className="lib-view" key={`${st.coll}:${browse}`}>
            {st.view === 'grid' ? (
              <div className={`lib-grid${sel.size ? ' selecting' : ''}`}>
                {folders.length > 0 && (
                  <>
                    <div className="eyebrow lib-sect">Folders</div>
                    <div className={`part-grid folder-grid tile-${st.tile}`}>{folders.map((f) => <FolderCard key={f.c.id} f={f} a={folderActions} />)}</div>
                  </>
                )}
                {shelves.map((x) => (
                  <section key={x.id} className="lib-shelf">
                    <div className="eyebrow lib-sect row"><span className="grow">{x.title}</span>
                      {x.id === 'printed' && <button type="button" className="crumb" onClick={() => set({ coll: 'recent' })}>See all</button>}</div>
                    <div className={`part-grid one-row tile-${st.tile}`}>{x.parts.map((p) => <PartCard key={p.id} a={actions} p={p} q="" />)}</div>
                  </section>
                ))}
                {(folders.length > 0 || shelves.length > 0) && list.length > 0 && <div className="eyebrow lib-sect">{home && root ? `Loose in ${root.name}` : 'Parts'}</div>}
                {(list.length > 0 || !folders.length) && (
                  <div className={`part-grid tile-${st.tile}`}>
                    {list.length ? list.map((p) => <PartCard key={p.id} a={actions} p={p} match={matches[p.id]} q={st.q} />) : emptyView}
                  </div>
                )}
              </div>
            ) : (
              <div className={`list-view${sel.size ? ' selecting' : ''}`}>
                {folders.length > 0 && <div className="list folder-list">{folders.map((f) => <FolderRow key={f.c.id} f={f} a={folderActions} />)}</div>}
                {list.length ? (
                  <>
                    <div className="head"><div className="cols"><span>Part</span><span>Collection</span><span>Size</span><span>Latest version</span><span className="num">Printed</span><span>Last printed</span><span /></div></div>
                    <div className="list">{list.map((p) => <PartRow key={p.id} a={actions} p={p} match={matches[p.id]} q={st.q} />)}</div>
                  </>
                ) : !folders.length && emptyView}
              </div>
            )}
          </div>
        </div>
        <div className="drop-veil">Drop to import</div>
      </section>

      {menu && <Menu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} />}
      {dlg?.kind === 'import' && <ImportDialog client={client} initial={dlg.files} onClose={() => setDlg(null)} onDone={imported} />}
      {dlg?.kind === 'newColl' && <NameDialog title="New collection" placeholder="e.g. Desk organizers" ok="Create" onClose={() => setDlg(null)}
        onOk={(name) => {
          const into = dlg.parts;
          const made = (id: string) => {
            if (into?.length) { moveInto(into, id); clearSel(); } else { set({ coll: id }); toast(`Created "${name}" · drag parts in, or use … → Add to collection`, 'ok'); }
          };
          if (!sample && client) {
            client.post<{ id: number }>('/api/v1/collections', { name }).then((r) => {
              m.data.collections.push({ id: String(r.id), name, icon: 'folder', parentId: null, depth: 0 }); made(String(r.id));
            }).catch(() => toast(`Could not create "${name}"`, 'warn'));
            return;
          }
          const c = { id: 'c-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, icon: 'folder' };
          m.data.collections.push(c); made(c.id);
        }} />}
      {dlg?.kind === 'rename' && <NameDialog title="Rename part" initial={dlg.part.name} ok="Rename" note="Renames the part in the library. Files on disk keep their names." onClose={() => setDlg(null)}
        onOk={(name) => {
          const p = dlg.part; p.name = name; refresh(); toast(`Renamed to ${name}`, 'ok');
          if (p.real && client) client.updatePart(p.id, { name }).catch(() => toast(`Could not save the new name of ${name}`, 'warn'));
        }} />}
      {dlg?.kind === 'unwatch' && (() => { const w = m.data.watchFolders[dlg.i]; return (
        <ConfirmDialog title={`Stop watching ${folderName(w.path)}?`} ok="Stop watching" danger onClose={() => setDlg(null)}
          onOk={() => {
            if (sample || !w.id || !client) { m.data.watchFolders.splice(dlg.i, 1); refresh(); toast(`Stopped watching ${w.path}`); return; }
            client.request('DELETE', `/api/v1/watch-folders/${w.id}`)
              .then(() => { reload(); toast(`Stopped watching ${w.path}`); })
              .catch(() => toast(`Could not stop watching ${folderName(w.path)}`, 'warn'));
          }}>
          <p className="muted">Parts already in the library stay. Orca stops looking for new files in {w.path}.</p>
        </ConfirmDialog>
      ); })()}
      {dlg?.kind === 'dups' && <DuplicatesDialog m={m} onClose={() => setDlg(null)} onChange={refresh} toast={toast} />}
    </div>
  );

  function folderMenu(i: number): MenuItem[] {
    const w = m.data.watchFolders[i];
    return [
      { label: 'Rescan', icon: 'refresh', onClick: () => { if (!scan) void rescan([folderKey(w, i)]); } },
      ...(!sample && w.id && client && w.exists !== false ? [{ label: 'Reveal in Finder', icon: 'external' as const, onClick: () => { client.post('/api/v1/reveal', { watch_folder_id: Number(w.id) }).catch(() => toast(`Could not find ${w.path}`, 'warn')); } }] : []),
      { sep: true },
      { label: 'Stop watching', icon: 'x', danger: true, onClick: () => setDlg({ kind: 'unwatch', i }) },
    ];
  }
}

