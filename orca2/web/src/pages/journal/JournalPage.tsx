/* Journal screen (mockups/journal.html): a browse window. Sidebar facets · header · totals · "Needs your verdict" ·
   filters · Timeline or By part. Every slice and print is recorded automatically; the only input is the verdict.
   Sample mode mutates the model in place (journalExtra.setVerdict), so the screen re-renders after each change. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SampleBadge, useAppMenuItems } from '../../app/AppMenu';
import { ThemeSwitch } from '../../app/ThemeSwitch';
import { onIntent, openInPrepare, openScreen, takeIntent, type Intent } from '../../app/nav';
import { Empty } from '../../components/Card';
import { Chip } from '../../components/Chip';
import { Icon } from '../../components/Icon';
import { Search } from '../../components/Inputs';
import { MenuButton, type MenuItem } from '../../components/Menu';
import { Segmented } from '../../components/Segmented';
import { useToast } from '../../components/Toast';
import { store } from '../../lib/storage';
import { NameDialog } from '../library/dialogs';
import type { Model } from '../../data/model';
import { useData, useRefresh } from '../../data/source';
import type { JournalEntry } from '../../data/types';
import { InspectorProvider } from '../inspector/PartPrintInspector';
import { useInspector } from '../inspector/context';
import { ByPart, byPartIds, type ByPartState } from './ByPart';
import { CLEAR, filtered, OUTCOMES, partOf, partRows, pendingList, rangeLabel, RANGES, sortEntries, type Filters, type Range, type Sort, type View } from './logic';
import type { JournalActions, Verdict } from './shared';
import { Totals, VerdictStrip } from './Strips';
import { Sidebar } from './Sidebar';
import { Timeline } from './Timeline';
import { SyncStatus, useJournalSync } from './SyncStatus';

export function JournalPage() {
  const { model, source } = useData();
  const [, refresh] = useRefresh();
  if (!model) {
    return (
      <div className="split o2-journal">
        <div className="win-body">
          <header className="win-head"><h1>Journal</h1><div className="actions"><ThemeSwitch /></div></header>
          <div className="pane-body list"><Empty icon="book" title="Loading the journal…">Reading your slices and prints from orca2d.</Empty></div>
        </div>
      </div>
    );
  }
  return (
    <InspectorProvider onClose={refresh}>
      <JournalScreen model={model} sample={source === 'sample'} refresh={refresh} />
    </InspectorProvider>
  );
}

const RANGE_KEY = 'orca2.journalRange';   // the date range chip, remembered; none saved means all time
const savedRange = (): Range => { const r = store(RANGE_KEY); return r === 'month' || r === '30' || r === '90' ? r : 'all'; };

const useWide = () => {
  const [wide, setWide] = useState(() => innerWidth >= 1600);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => { clearTimeout(t); t = setTimeout(() => setWide(innerWidth >= 1600), 120); };
    addEventListener('resize', on);
    return () => { clearTimeout(t); removeEventListener('resize', on); };
  }, []);
  return wide;
};

function JournalScreen({ model: m, sample, refresh }: { model: Model; sample: boolean; refresh: () => void }) {
  const toast = useToast();
  const inspector = useInspector();
  const appMenu = useAppMenuItems();
  const wide = useWide();
  const { client, reload } = useData();
  const [askPrinter, setAskPrinter] = useState(false);
  const [pulling, setPulling] = useState(false);
  /** Read the printer's own job history into the journal; prints already there are left alone. */
  const pullHistory = async (address: string) => {
    if (!client || pulling) return;
    let base = address.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
    if (!/:\d+$/.test(base)) base += ':7125';
    store('orca2.printer.url', base);
    setPulling(true); toast('Reading the printer\u2019s print history…');
    try {
      let job = await client.startBackfill(base);
      while (job.state === 'running') { await new Promise((r) => setTimeout(r, 800)); job = await client.backfillStatus(job.id); }
      if (job.state === 'failed') throw new Error(job.detail);
      reload();
      toast([`${job.added ?? 0} prints added`, job.existing ? `${job.existing} already here` : '', job.failed ? `${job.failed} failed` : ''].filter(Boolean).join(' · '), job.failed ? 'warn' : 'ok');
    } catch { toast('Could not read the printer. Check that it is on and the address is right.', 'warn'); }
    setPulling(false);
  };
  /* orca2d syncs printer history by itself (start, hourly, and here when the last sync is > 5 min old) */
  const sync = useJournalSync(client, !sample, reload);
  /** Sync now; a printer orca2d does not know yet (none connected yet) is asked for first. */
  const askOrPull = async () => {
    if (sync.status?.printers.length) { sync.syncNow(); return; }
    const known = store('orca2.printer.url') ?? (await client?.printers().catch(() => null))?.items.find((p) => p.host?.startsWith('http'))?.host;
    if (known) void pullHistory(known); else setAskPrinter(true);
  };
  const root = useRef<HTMLDivElement>(null);
  const [qRaw, setQRaw] = useState('');
  const [s, setS] = useState<Filters>(() => ({ ...CLEAR, range: savedRange(), sort: 'new', view: m.session('orca2.journalView') === 'part' ? 'part' : 'timeline' }));
  const set = useCallback((patch: Partial<Filters>) => setS((x) => ({ ...x, ...patch })), []);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [tagging, setTagging] = useState<Record<string, boolean>>({});
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);

  const list = filtered(m, s);
  const sorted = s.view === 'timeline' ? sortEntries(list, s.sort) : [];
  const rows = s.view === 'part' ? partRows(m, list, s.sort) : [];
  const ids = s.view === 'part' ? byPartIds(rows) : sorted.map((e) => e.id);
  const idsRef = useRef(ids);
  idsRef.current = ids;

  const openPrint = useCallback((id: string) => inspector.openPrint(id, { list: idsRef.current }), [inspector]);

  /* arriving from another screen: Library "All prints" (a part: By part, that part open, all time) or one print */
  const apply = useCallback((i: Intent) => {
    if (i.partId && m.partById(i.partId)) {
      setS((x) => ({ ...x, part: i.partId!, view: 'part', range: 'all' }));
      setExpanded((x) => ({ ...x, [i.partId!]: true }));
    }
    if (i.entryId && m.entryById(i.entryId)) setPendingOpen(i.entryId);
    if (i.printerId && m.printerById(i.printerId)) setS((x) => ({ ...x, printer: i.printerId!, range: 'all' }));
  }, [m]);
  useEffect(() => {
    const i = takeIntent('journal');
    if (i) apply(i);
    return onIntent('journal', apply);
  }, [apply]);
  useEffect(() => { if (pendingOpen) { setPendingOpen(null); openPrint(pendingOpen); } }, [pendingOpen, openPrint]);

  /* "/" focuses the search */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = (document.activeElement?.tagName || '').toLowerCase();
      if (e.key !== '/' || ['input', 'textarea', 'select'].includes(t)) return;
      e.preventDefault(); root.current?.querySelector<HTMLInputElement>('.filters input[type="search"]')?.focus();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const actions: JournalActions = useMemo(() => ({
    model: m,
    openPrint,
    setVerdict(e: JournalEntry, v: Verdict) {
      const name = partOf(m, e).name;
      m.journal.setVerdict(e, { outcome: v, defects: v === 'pass' ? [] : (e.defects || []) });
      if (v === 'pass') toast(`${name} marked as pass. It is now the baseline for this part.`, 'ok');
      else { setTagging((x) => ({ ...x, [e.id]: true })); toast(`${name} marked as ${v}. What went wrong? Tick what you saw.`, 'warn'); }
      refresh();
    },
    printAgain(e: JournalEntry) {
      // opens the library part in Prepare; a print from the printer's history only has one when its file name matched
      const plan = m.printAgainPlan(e);
      const own = plan.part && !plan.part.id.startsWith('job:') ? plan.part : undefined;
      const lib = own ?? (e.libPartId ? m.partById(e.libPartId) : undefined);
      if (plan.mode === 'none' || !lib) { toast('This print is not linked to a part in your library, so there is nothing to open in Prepare'); return; }
      const versionNo = (own ? plan.entry?.versionNo : undefined) ?? lib.versions[lib.versions.length - 1]?.no ?? 1;
      void openInPrepare(lib.id, versionNo, toast);
    },
  }), [m, openPrint, toast, refresh]);

  const toggleDefect = (e: JournalEntry, code: string) => {
    const defs = (e.defects || []).slice(), i = defs.indexOf(code);
    if (i >= 0) defs.splice(i, 1); else defs.push(code);
    m.journal.setVerdict(e, { defects: defs });
    refresh();
  };
  const byPart: ByPartState = {
    expanded, picked,
    toggle: (id) => setExpanded((x) => ({ ...x, [id]: !x[id] })),
    pick: (pid, eid) => setPicked((x) => {
      const pk = (x[pid] || []).slice(), i = pk.indexOf(eid);
      if (i >= 0) pk.splice(i, 1); else { pk.push(eid); if (pk.length > 2) pk.shift(); }
      return { ...x, [pid]: pk };
    }),
    compare: (pid) => {
      const pk = (picked[pid] || []).map((id) => m.entryById(id)).filter((e): e is JournalEntry => !!e).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
      if (pk.length !== 2) return;
      m.session('orca2.cmpPair', JSON.stringify([pk[0].id, pk[1].id]));   // the print inspector compares the later run against the earlier one
      openPrint(pk[1].id);
    },
  };

  // back to everything: filters, search and the date range (a range left on "this month" hides old prints just the same)
  const clearFilters = () => { setQRaw(''); store(RANGE_KEY, null); set({ ...CLEAR, range: 'all' }); };
  const setView = (view: View) => { m.session('orca2.journalView', view); set({ view }); };

  const active: string[] = [];
  if (s.type !== 'all') active.push({ print: 'prints', slice: 'slices' }[s.type]);
  if (s.outcome) active.push((OUTCOMES.concat([['sliced', 'sliced']]).find((o) => o[0] === s.outcome)?.[1] ?? s.outcome).toLowerCase());
  if (s.printer) active.push(m.printerById(s.printer)?.name ?? s.printer);
  if (s.material) active.push(s.material);
  if (s.part) active.push(m.partById(s.part)?.name ?? s.part);
  const narrowed = active.length > 0 || !!s.q || s.range !== 'all';
  if (s.q) active.push(`"${s.q}"`);
  const nParts = new Set(list.map((e) => e.partId)).size;
  const total = m.data.journal.length, prints = m.data.journal.filter((e) => e.type === 'print').length;

  const menu: MenuItem[] = [
    { label: pulling || sync.status?.state === 'syncing' ? 'Syncing printer history…' : 'Sync printer history now', icon: 'printer', onClick: () => void askOrPull() },
    { label: 'Change printer address…', icon: 'wifi', onClick: () => setAskPrinter(true) },
    ...(appMenu.length ? [{ sep: true } as const, ...appMenu] : []),
  ];

  let body;
  if (!total) {
    body = (
      <Empty icon="book" title="Nothing in the journal yet"
        action={<button type="button" className="btn" onClick={() => void openScreen('library', {}, toast)}>Open Library</button>}>
        Slice or print something and the journal fills itself in. What your connected printer has already printed is brought in automatically; to add a printer, use Sync printer history now in the menu.
      </Empty>
    );
  } else if (!list.length) {
    body = (
      <Empty icon="search" title="Nothing here" action={<button type="button" className="btn" onClick={clearFilters}>Clear filters</button>}>
        No entries match these filters{s.range !== 'all' ? ` in the ${rangeLabel(s.range)}` : ''}.
      </Empty>
    );
  } else if (s.view === 'part') body = <ByPart a={actions} rows={rows} s={byPart} />;
  else body = <Timeline a={actions} sorted={sorted} sort={s.sort} />;

  return (
    <div className="split o2-journal" ref={root}>
      <Sidebar model={m} s={s} set={set} narrowed={narrowed} onClear={clearFilters} />
      <div className="win-body">
        <header className="win-head">
          <h1>Journal</h1><span className="count">{total}</span>
          <span className="sub">{prints} prints · {total - prints} slices · recorded automatically, nothing to type</span>
          <div className="actions">
            {sample && <SampleBadge />}
            {!sample && <SyncStatus status={sync.status} onSync={() => void askOrPull()} />}
            <MenuButton items={menu} />
            <ThemeSwitch />
          </div>
        </header>
        <Totals model={m} list={list} range={s.range} />
        <VerdictStrip a={actions} pending={pendingList(m)} tagging={tagging} max={wide ? 3 : 2}
          onDefect={toggleDefect}
          onDone={(e) => setTagging((x) => { const y = { ...x }; delete y[e.id]; return y; })}
          onMore={() => set({ outcome: 'pending', range: 'all' })} />
        <div className="filters">
          <Segmented<View> value={s.view} onChange={setView} label="View"
            options={[{ value: 'timeline', label: 'Timeline', icon: 'list' }, { value: 'part', label: 'By part', icon: 'grid' }]} />
          <Search placeholder="Search parts, presets, notes, setting keys…" kbd="/" value={qRaw} onChange={(e) => { setQRaw(e.target.value); set({ q: e.target.value.trim() }); }} aria-label="Search the journal" />
          <div className="chiprow">
            {RANGES.map(([r, label]) => <Chip key={r} on={s.range === r} onClick={() => { store(RANGE_KEY, r === 'all' ? null : r); set({ range: r }); }}>{label}</Chip>)}
          </div>
          <div className="results-note">
            {s.view === 'part' && <><b>{nParts}</b> parts · </>}
            <b>{list.length}</b> of {total}<span className="rng"> · {rangeLabel(s.range)}</span>
            {active.length > 0 && <> · {active.join(' · ')}</>}{narrowed && <> <button type="button" className="chip" onClick={clearFilters}><Icon name="x" size="sm" />Show everything</button></>}
          </div>
          <select className="select sm" title="Sort" value={s.sort} onChange={(e) => set({ sort: e.target.value as Sort })}>
            <option value="new">Newest</option><option value="old">Oldest</option><option value="longest">Longest</option>
          </select>
        </div>
        <div className="pane-body list">{body}</div>
      </div>
      {askPrinter && <NameDialog title="Printer address" label="Address" initial={store('orca2.printer.url') ?? ''} placeholder="e.g. 192.168.0.222" ok="Pull prints"
        note="The printer's address on your network. Its print history is read; nothing on the printer is changed." onClose={() => setAskPrinter(false)} onOk={(v) => void pullHistory(v)} />}
    </div>
  );
}
