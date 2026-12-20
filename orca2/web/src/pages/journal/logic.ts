/* Journal screen logic: the filter/sort/grouping rules of mockups/journal.html, over the shared Model. No React. */
import type { Model } from '../../data/model';
import type { JournalEntry, Part } from '../../data/types';

export type TypeFacet = 'all' | 'print' | 'slice';
export type Range = 'month' | '30' | '90' | 'all';
export type Sort = 'new' | 'old' | 'longest';
export type View = 'timeline' | 'part';

export interface Filters {
  type: TypeFacet; outcome: string | null; printer: string | null; material: string | null;
  part: string; q: string; range: Range; sort: Sort; view: View;
}
export type Facet = 'type' | 'outcome' | 'printer' | 'material';

export const OUTCOMES: Array<[string, string]> = [
  ['pass', 'Pass'], ['partial', 'Partial'], ['fail', 'Fail'], ['cancelled', 'Cancelled'], ['pending', 'Awaiting review'], ['printing', 'Printing'],
];
export const RANGES: Array<[Range, string]> = [['month', 'This month'], ['30', 'Last 30 days'], ['90', '90 days'], ['all', 'All time']];
const RANGE_LABEL: Record<Range, string> = { month: 'this month', '30': 'last 30 days', '90': 'last 90 days', all: 'all time' };
export const rangeLabel = (r: Range) => RANGE_LABEL[r];

export const CLEAR: Pick<Filters, 'type' | 'outcome' | 'printer' | 'material' | 'part' | 'q'> = { type: 'all', outcome: null, printer: null, material: null, part: '', q: '' };

/** "Now": the sample dataset is frozen at its own clock (meta.now), like the mockups; real data uses the wall clock. */
export function nowOf(m: Model): Date { return m.sample ? new Date(m.data.meta.now) : new Date(); }
const pad = (n: number) => (n < 10 ? '0' : '') + n;
export function localDayKey(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
/** the entry's day in local time (orca2d timestamps are UTC, so the first ten characters can be the wrong day) */
export const dayKey = (iso: string) => localDayKey(new Date(iso));

/** The part an entry belongs to; a stand-in if orca2d returned a print for a part it no longer lists. */
export function partOf(m: Model, e: JournalEntry): Part {
  return m.partById(e.partId) ?? {
    id: e.partId, name: 'Unknown part', shape: 'bracket', color: '#8a9099', collection: null, tags: [], dims: null, formats: [],
    createdAt: e.createdAt, updatedAt: e.createdAt, description: '', versions: [], creator: null, license: null, sourceUrl: null, inbox: false, favorite: false,
  };
}

export const outcomeKey = (m: Model, e: JournalEntry) => (e.type === 'slice' ? 'sliced' : m.outcomeClass(e));
export const defectLabels = (m: Model, e: JournalEntry) => (e.defects || []).map(m.defectLabel);
export const isPending = (e: JournalEntry) => e.type === 'print' && e.state === 'complete' && !e.outcome;

export function rangeStart(m: Model, r: Range): Date | null {
  if (r === 'all') return null;
  const now = nowOf(m);
  if (r === 'month') return new Date(now.getFullYear(), now.getMonth(), 1);
  return new Date(now.getTime() - parseInt(r, 10) * 86400000);
}

export function runPos(m: Model, e: JournalEntry) {
  const runs = m.journal.runsOf(e.partId);
  return runs.length > 1 && e.type === 'print' ? { n: runs.indexOf(e) + 1, of: runs.length } : null;
}

/** Filter, with one facet ignored so the sidebar counts show "what you'd get". */
export function filtered(m: Model, s: Filters, ignore?: Facet): JournalEntry[] {
  const rs = rangeStart(m, s.range), q = s.q.toLowerCase();
  return m.data.journal.filter((e) => {
    if (rs && new Date(e.createdAt) < rs) return false;
    if (ignore !== 'type') {
      if (s.type === 'print' && e.type !== 'print') return false;
      if (s.type === 'slice' && e.type !== 'slice') return false;
    }
    if (ignore !== 'outcome' && s.outcome && outcomeKey(m, e) !== s.outcome) return false;
    if (ignore !== 'printer' && s.printer && e.printerId !== s.printer) return false;
    if (ignore !== 'material' && s.material && m.materialOf(e.filament) !== s.material) return false;
    if (s.part && e.partId !== s.part) return false;
    if (q) {
      const p = m.partById(e.partId), pr = m.printerById(e.printerId);
      const hay = [p?.name, 'v' + e.versionNo, pr?.name, pr?.model, e.preset, e.filament, e.notes, e.id, Object.keys(e.config || {}).join(' '), defectLabels(m, e).join(' ')].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function pendingList(m: Model): JournalEntry[] {
  return m.data.journal.filter(isPending).sort((a, b) => ((a.finishedAt ?? '') < (b.finishedAt ?? '') ? 1 : -1));
}

export function sortEntries(list: JournalEntry[], sort: Sort): JournalEntry[] {
  return list.slice().sort((a, b) => {
    if (sort === 'longest') return (b.actual_time_s || b.est_time_s || 0) - (a.actual_time_s || a.est_time_s || 0);
    return sort === 'old' ? (a.createdAt < b.createdAt ? -1 : 1) : (a.createdAt < b.createdAt ? 1 : -1);
  });
}

export function groupByDay(sorted: JournalEntry[]): Array<{ key: string; entries: JournalEntry[] }> {
  const days: Array<{ key: string; entries: JournalEntry[] }> = [], map: Record<string, JournalEntry[]> = {};
  for (const e of sorted) {
    const k = dayKey(e.createdAt);
    if (!map[k]) { map[k] = []; days.push({ key: k, entries: map[k] }); }
    map[k].push(e);
  }
  return days;
}

export interface PartRow { part: Part; all: JournalEntry[]; runs: JournalEntry[]; slices: number; last: JournalEntry; secs: number; grams: number }

/** By part: one row per part in the filtered list, its runs oldest first. */
export function partRows(m: Model, list: JournalEntry[], sort: Sort): PartRow[] {
  const map: Record<string, JournalEntry[]> = {}, order: string[] = [];
  for (const e of list) { if (!map[e.partId]) { map[e.partId] = []; order.push(e.partId); } map[e.partId].push(e); }
  const rows = order.map((id): PartRow => {
    const all = m.journal.runsOf(id), es = map[id].slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const runs = es.filter((e) => e.type === 'print'), done = runs.filter((e) => e.state !== 'printing');
    return {
      part: partOf(m, es[0]), all, runs, slices: es.length - runs.length, last: es[es.length - 1],
      secs: done.reduce((s, e) => s + (e.actual_time_s || 0), 0), grams: done.reduce((s, e) => s + (e.grams || 0), 0),
    };
  });
  return rows.sort((a, b) => {
    if (sort === 'longest') return b.secs - a.secs;
    return sort === 'old' ? (a.last.createdAt < b.last.createdAt ? -1 : 1) : (a.last.createdAt < b.last.createdAt ? 1 : -1);
  });
}

/** Percent over/under the estimate, or null when either time is missing. */
export function overPct(e: JournalEntry, onlyComplete = false): number | null {
  if (!e.actual_time_s || !e.est_time_s || (onlyComplete && e.state !== 'complete')) return null;
  return Math.round((e.actual_time_s - e.est_time_s) / e.est_time_s * 100);
}

/** Pass-rate tone; the totals line and the By-part yield use different thresholds in the mockup. */
export const rateTone = (rate: number, warnAt: number) => (rate >= 80 ? 'ok' : rate >= warnAt ? 'warn' : 'danger');

export const stripPreset = (s: string) => s.replace(/ @.*$/, '');

/** What a row shows for the process settings. Orca's preset NAME starts with the layer height it was made for
    ("0.24mm Standard"), but the user can change layer_height without renaming it, so the name alone can be wrong.
    With the layer height read from the sliced G-code: "0.20 mm · Standard" (+ whether it differs from the name).
    Without it (sample data, a print known only by name): the preset name as it is, labelled as a preset. */
export function presetLabel(e: { preset: string; layerHeight?: number }) {
  const name = stripPreset(e.preset || '');
  // "0.24mm Standard", "0.20 Standard", "0.2mm Fine": a leading decimal (mm optional) or a whole number + mm
  const m = /^(?:(\d+\.\d+)\s*(?:mm\b)?|(\d+)\s*mm\b)\s*/i.exec(name);
  const named = m ? Number(m[1] ?? m[2]) : null, rest = m ? name.slice(m[0].length) : name;
  const lh = e.layerHeight;
  if (lh == null || !Number.isFinite(lh)) {
    return { text: name || '—', title: e.preset ? `Preset: ${e.preset} (the layer height actually used is not known for this entry)` : '', edited: false };
  }
  const mm = `${lh.toFixed(2)}\u00a0mm`;
  const edited = named != null && Math.abs(named - lh) > 1e-6;
  return {
    text: rest ? `${mm} · ${rest}` : mm, edited,
    title: `Sliced at ${lh.toFixed(2)} mm layers` + (e.preset ? ` · preset ${e.preset}` : '') + (edited ? ` (its layer height was changed from ${named!.toFixed(2)} mm)` : ''),
  };
}

/** "Sliced, not sent" / "Exported G-code" / "Sent to the printer, not printed": what happened to a slice. */
export function sliceNote(trigger: string) {
  return trigger === 'export' ? 'Exported G-code' : trigger === 'sent' ? 'Sent to printer, not printed' : 'Sliced, not sent';
}

/** Entries with a picture of the finished print: the printer's timelapse video (real data) or a photo (sample data). */
export const hasMedia = (e: JournalEntry) => !!e.timelapse || e.photos > 0;
