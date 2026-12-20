/* Library rules, ported from mockups/index.html: facts per part (journal + file), search with the field that matched,
   smart views, filters and sort. */
import type { IconName } from '../../components/Icon';
import type { Model } from '../../data/model';
import type { Part } from '../../data/types';

export type Sort = 'updated' | 'printed' | 'created' | 'name' | 'time' | 'prints';
export type TileSize = 'sm' | 'md' | 'lg';
export interface LibState {
  coll: string; q: string; sort: Sort; view: 'grid' | 'list'; tile: TileSize;
  format: string[]; printed: 'yes' | 'no' | 'fail' | null; material: string | null; printer: string | null; tag: string | null; allTags: boolean;
  /** show everything inside the folder in one flat list, instead of its subfolders as folders */
  deep: boolean;
}
export const INITIAL: LibState = { coll: 'all', q: '', sort: 'updated', view: 'grid', tile: 'md', format: [], printed: null, material: null, printer: null, tag: null, allTags: false, deep: false };

/** "Recently printed": the last 30 days, counted from the dataset's clock (sample data is frozen at meta.now). */
const RECENT_DAYS = 30;
const recentFrom = (m: Model) => new Date((m.sample ? new Date(m.data.meta.now).getTime() : Date.now()) - RECENT_DAYS * 864e5).toISOString();

export const latest = (p: Part) => p.versions[p.versions.length - 1];
export const pendingEntry = (m: Model, p: Part) => m.printsForPart(p.id).find((e) => e.state === 'complete' && !e.outcome);
const lastPrintedAt = (m: Model, p: Part) => m.lastPrint(p.id)?.createdAt ?? '';
const printTime = (m: Model, p: Part) => { const l = m.lastPrint(p.id) ?? m.entriesForPart(p.id)[0]; return l ? l.actual_time_s || l.est_time_s || 0 : 0; };
const materials = (m: Model, p: Part) => m.printsForPart(p.id).map((e) => m.materialOf(e.filament)).filter(Boolean) as string[];
const printerIds = (m: Model, p: Part) => m.printsForPart(p.id).map((e) => e.printerId);

export interface Smart { id: string; label: string; icon: IconName; warn?: boolean; sub: (m: Model) => string; test: (m: Model, p: Part) => boolean }
export const SMART: Smart[] = [
  { id: 'all', label: 'Library', icon: 'library', sub: () => 'Your folders and parts', test: () => true },
  { id: 'review', label: 'Awaiting review', icon: 'clock', warn: true, sub: () => 'Finished prints with no verdict yet — give one in the Journal', test: (m, p) => !!pendingEntry(m, p) },
  { id: 'recent', label: 'Recently printed', icon: 'printer', sub: () => `Printed in the last ${RECENT_DAYS} days`, test: (m, p) => { const from = recentFrom(m); return m.printsForPart(p.id).some((e) => e.createdAt >= from); } },
  { id: 'never', label: 'Never printed', icon: 'box', sub: () => 'Imported or designed, never sent to a printer', test: (m, p) => !m.printsForPart(p.id).length },
  { id: 'fav', label: 'Favorites', icon: 'star', sub: () => 'Parts you starred', test: (_m, p) => p.favorite },
];
export const smartById = (id: string) => SMART.find((s) => s.id === id);

/* search: which field matched (§3.1) */
export interface Match { field: string; text: string; at: number }
function fields(m: Model, p: Part): Array<[string, string]> {
  const j = m.entriesForPart(p.id);
  const uniq = (xs: Array<string | undefined | null | false>) => xs.filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
  return [
    ['name', p.name], ['tag', p.tags.join(' ')],
    ['notes', uniq([p.description, ...p.versions.map((v) => v.notes), ...j.map((e) => e.notes)]).join(' · ')],
    ['source', uniq([p.creator, p.sourceUrl, p.license]).join(' · ')],
    ['file', uniq(p.versions.map((v) => v.fileName)).join(' · ')],
    ['filament', uniq(j.map((e) => e.filament)).join(' · ')],
    ['printer', uniq(j.map((e) => { const pr = m.printerById(e.printerId); return pr && `${pr.name} ${pr.model}`; })).join(' · ')],
  ];
}
function matchOf(m: Model, p: Part, q: string): Match | null {
  for (const [field, text] of fields(m, p)) { const at = (text || '').toLowerCase().indexOf(q); if (at >= 0) return { field, text, at }; }
  return null;
}
export function snippet(mt: Match, q: string) {
  const s = Math.max(0, mt.at - 24), t = mt.text;
  return { pre: (s ? '…' : '') + t.slice(s, mt.at), hit: t.substr(mt.at, q.length), post: t.slice(mt.at + q.length, mt.at + q.length + 60) };
}

/** A collection and every collection nested inside it: opening a folder shows what its subfolders hold too. */
export function collectionScope(m: Model, id: string): Set<string> {
  const scope = new Set([id]);
  m.data.collections.forEach((c) => { if (c.parentId && scope.has(c.parentId)) scope.add(c.id); });   // parents come first in display order
  return scope;
}

/** Folders are shown as folders (and only the parts directly in this one) while the user is just looking around:
    at the top of the Library or inside a collection, with no search, filter or "everything inside" on. */
export function browsing(st: LibState) {
  return !st.deep && !st.q.trim() && !st.format.length && !st.printed && !st.material && !st.printer && !st.tag && (st.coll === 'all' || !smartById(st.coll));
}

/** The collections directly inside a collection, or the top-level ones for the Library itself (`null`). */
export function childFolders(m: Model, id: string | null) {
  const known = new Set(m.data.collections.map((c) => c.id));
  return m.data.collections.filter((c) => (id ? c.parentId === id : !c.parentId || !known.has(c.parentId)));
}

/** The one folder everything lives in, when the library has exactly one top-level collection: the Library then opens
    straight into it instead of showing a single tile. */
export function soleRoot(m: Model) {
  const tops = childFolders(m, null);
  return tops.length === 1 ? tops[0] : null;
}

/** Recently printed and recently sliced parts (newest first, each part once), from the journal. */
export function recentFromJournal(m: Model, limit = 12) {
  const printed: Part[] = [], sliced: Part[] = [], seenP = new Set<string>(), seenS = new Set<string>();
  [...m.data.journal].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).forEach((e) => {
    const p = m.partById((e as { libPartId?: string }).libPartId ?? e.partId) ?? m.partById(e.partId);
    if (!p || p.id.startsWith('job:')) return;
    const [list, seen] = e.type === 'print' ? [printed, seenP] : [sliced, seenS];
    if (!seen.has(p.id) && list.length < limit) { seen.add(p.id); list.push(p); }
  });
  return { printed, sliced };
}

/** A collection's path from the top: [top-level, …, itself]. */
export function folderPath(m: Model, id: string) {
  const byId = new Map(m.data.collections.map((c) => [c.id, c]));
  const path = [];
  for (let c = byId.get(id); c; c = c.parentId ? byId.get(c.parentId) : undefined) path.unshift(c);
  return path;
}

/** How many parts each collection holds, counting what its subfolders hold. */
export function folderCounts(m: Model) {
  const byId = new Map(m.data.collections.map((c) => [c.id, c]));
  const counts = new Map<string, number>();
  m.data.parts.forEach((p) => {
    for (let c = p.collection ? byId.get(p.collection) : undefined; c; c = c.parentId ? byId.get(c.parentId) : undefined) counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
  });
  return counts;
}

export function filtered(m: Model, st: LibState) {
  const sm = smartById(st.coll);
  const inColl = sm ? null : collectionScope(m, st.coll);
  const known = new Set(m.data.collections.map((c) => c.id));
  let list = browsing(st)
    ? m.data.parts.filter((p) => (sm ? !p.collection || !known.has(p.collection) || p.collection === soleRoot(m)?.id : p.collection === st.coll))   // just what is directly here
    : m.data.parts.filter((p) => (sm ? sm.test(m, p) : !!p.collection && inColl!.has(p.collection)));
  if (st.format.length) list = list.filter((p) => p.formats.some((f) => st.format.includes(f)));
  if (st.printed === 'yes') list = list.filter((p) => m.printsForPart(p.id).length > 0);
  if (st.printed === 'no') list = list.filter((p) => !m.printsForPart(p.id).length);
  if (st.printed === 'fail') list = list.filter((p) => { const l = m.lastPrint(p.id); return !!l && (l.outcome === 'fail' || l.state === 'error'); });
  if (st.material) list = list.filter((p) => materials(m, p).includes(st.material!));
  if (st.printer) list = list.filter((p) => printerIds(m, p).includes(st.printer!));
  if (st.tag) list = list.filter((p) => p.tags.includes(st.tag!));
  const q = st.q.trim().toLowerCase(), matches: Record<string, Match> = {};
  if (q) list = list.filter((p) => { const mt = matchOf(m, p, q); if (mt) matches[p.id] = mt; return !!mt; });
  const s = st.sort;
  list.sort((a, b) => {
    if (s === 'name') return a.name.localeCompare(b.name);
    if (s === 'created') return a.createdAt < b.createdAt ? 1 : -1;
    if (s === 'printed') { const x = lastPrintedAt(m, a), y = lastPrintedAt(m, b); return x < y ? 1 : x > y ? -1 : 0; }
    if (s === 'time') return printTime(m, b) - printTime(m, a);
    if (s === 'prints') return m.printsForPart(b.id).length - m.printsForPart(a.id).length;
    return a.updatedAt < b.updatedAt ? 1 : -1;
  });
  return { list, matches };
}

export function activeFilters(m: Model, st: LibState) {
  const a: string[] = [];
  if (st.format.length) a.push(st.format.map((f) => f.toUpperCase()).join('/'));
  if (st.printed) a.push({ yes: 'printed', no: 'not printed', fail: 'failed' }[st.printed]);
  if (st.material) a.push(st.material);
  if (st.printer) a.push(m.printerById(st.printer)?.name ?? st.printer);
  if (st.tag) a.push('#' + st.tag);
  if (st.q.trim()) a.push(`"${st.q.trim()}"`);
  return a;
}

/** Material and printer chips come from what the journal has actually printed. */
export function chipFacets(m: Model) {
  const mats: string[] = [], prs: string[] = [];
  m.data.journal.forEach((e) => {
    if (e.type !== 'print') return;
    const mt = m.materialOf(e.filament); if (mt && !mats.includes(mt)) mats.push(mt);
    if (e.printerId && !prs.includes(e.printerId)) prs.push(e.printerId);
  });
  return { mats, prs };
}

export function tagCounts(m: Model) {
  const counts: Record<string, number> = {};
  m.data.parts.forEach((p) => p.tags.forEach((t) => { counts[t] = (counts[t] || 0) + 1; }));
  return { counts, tags: Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b)) };
}

export const folderName = (path: string) => path.replace(/\/$/, '').split('/').pop() ?? path;
