/* Domain helpers over one Dataset: the port of the mockup's Orca2.* data helpers (mockups/shell.js) that the Library,
   Journal and Inspector share. Same rules, same labels, so the screens read like the locked mockups. */
import { isoSVG, shapeDef } from '../lib/iso';
import type { Dataset, JournalEntry, Part, Printer } from './types';
import { extendJournal, type JournalExtra } from './sample/journalExtra.js';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** "Now" for relative times. The sample dataset is frozen at its own clock (meta.now) so "2 h ago" matches the mockups. */
let NOW: string | null = null;

export const fmt = {
  duration(s?: number | null) {
    if (s == null) return '—';
    const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    return h === 0 ? `${m}\u00a0min` : `${h}\u00a0h\u00a0${m < 10 ? '0' : ''}${m}\u00a0min`;   // no-break spaces: a number never wraps away from its unit
  },
  grams: (g?: number | null) => (g == null ? '—' : (Math.round(g * 10) / 10).toFixed(1) + '\u00a0g'),
  date: (iso?: string | null, opts?: Intl.DateTimeFormatOptions) => (iso ? new Date(iso).toLocaleDateString('en-GB', opts ?? { day: 'numeric', month: 'short' }) : '—'),
  dateTime(iso?: string | null) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  },
  ago(iso?: string | null, now?: string): string {
    if (!iso) return '—';
    const t = (now || NOW ? new Date(now ?? NOW!).getTime() : Date.now()) - new Date(iso).getTime();
    const m = Math.round(t / 60000); if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
    const d = Math.round(h / 24); if (d < 14) return `${d} d ago`;
    return fmt.date(iso);
  },
  dims: (d?: number[] | null) => (d ? d.map((v) => Math.round(v * 10) / 10).join('\u00a0×\u00a0') + '\u00a0mm' : '—'),
  pct: (v: number) => `${Math.round(v)}%`,
  clock: (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'),
};

function session(key: string, val?: string | null): string | null {
  try {
    if (val === undefined) return sessionStorage.getItem(key);
    if (val === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, val);
  } catch { /* storage unavailable */ }
  return val ?? null;
}

export type OutcomeClass = 'bare' | 'printing' | 'pass' | 'fail' | 'partial' | 'cancelled' | 'error' | 'pending';
export interface PrintAgainPlan { mode: 'send' | 'prepare' | 'none'; part?: Part; entry?: JournalEntry | null; printer?: Printer | null; cached?: boolean; reason: string }
export interface BaselineInfo { entry: JournalEntry | null; rule: 'version' | 'part' | 'printer-filament' | 'none'; label: string }

export type Model = ReturnType<typeof buildModel>;

export function buildModel(data: Dataset, opts: { sample: boolean; /** real data: save a verdict/notes change */ persist?: (e: JournalEntry, patch: Partial<JournalEntry>) => void }) {
  NOW = opts.sample ? data.meta.now : null;
  const partById = (id?: string | null) => data.parts.find((p) => p.id === id) ?? data.jobParts?.find((p) => p.id === id);
  const printerById = (id?: string | null) => data.printers.find((p) => p.id === id);
  const entryById = (id?: string | null) => data.journal.find((e) => e.id === id);
  // real data: an entry also belongs to the library part its file name matched (libPartId, see source.tsx)
  const entriesForPart = (id: string) => data.journal.filter((e) => e.partId === id || e.libPartId === id).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const printsForPart = (id: string) => entriesForPart(id).filter((e) => e.type === 'print');
  const lastPrint = (id: string) => printsForPart(id)[0];
  const lastGoodPrint = (id: string) => printsForPart(id).find((e) => e.outcome === 'pass');
  const settingByKey = (k: string) => data.settings.find((s) => s.key === k);

  const outcomeLabel = (e?: JournalEntry | null) => {
    if (!e) return 'Never printed';
    if (e.state === 'printing') return 'Printing';
    if (e.outcome) return ({ pass: 'Pass', fail: 'Fail', partial: 'Partial', cancelled: 'Cancelled' } as Record<string, string>)[e.outcome] ?? e.outcome;
    if (e.state === 'cancelled') return 'Cancelled';
    if (e.state === 'error') return 'Error';
    return 'Awaiting review';
  };
  const outcomeClass = (e?: JournalEntry | null): OutcomeClass => {
    if (!e) return 'bare';
    if (e.state === 'printing') return 'printing';
    if (e.outcome) return e.outcome;
    if (e.state === 'cancelled') return 'cancelled';
    if (e.state === 'error') return 'error';
    return 'pending';
  };
  const materialOf = (filament?: string | null) => { const m = /\b(PLA|PETG|ASA|ABS|TPU|PA|PC)\b/.exec(filament || ''); return m ? m[1] : null; };
  const defectLabel = (code: string) => data.defectTypes.find((x) => x.code === code)?.label ?? code;

  const endState = (e?: JournalEntry | null) => {
    if (!e) return null;
    if (e.type === 'slice') return { kind: 'sliced', label: 'sliced, not printed' };
    if (e.state === 'printing') return { kind: 'printing', label: 'printing' };
    const at = e.stop_layer ? ` at layer ${e.stop_layer}${e.stop_z != null ? ` · ${e.stop_z} mm` : ''}` : '';
    if (e.state === 'cancelled') return { kind: 'cancelled', label: 'cancelled' + at };
    if (e.state === 'error') return { kind: 'error', label: 'error' + (e.error_code ? ' ' + e.error_code : '') + at };
    return { kind: 'finished', label: 'finished' };
  };

  /* UX-REVIEW §2.5: last pass on this version → this part → same printer + filament preset → none */
  const baselineFor = (x: JournalEntry | string): BaselineInfo => {
    const e = typeof x === 'string' ? entryById(x) : x;
    if (!e) return { entry: null, rule: 'none', label: '' };
    const passes = data.journal.filter((p) => p.type === 'print' && p.outcome === 'pass' && p.id !== e.id && p.createdAt < e.createdAt)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    let b = passes.find((p) => p.partId === e.partId && p.versionNo === e.versionNo);
    if (b) return { entry: b, rule: 'version', label: `Last good print of this version · ${b.id} · ${fmt.date(b.createdAt)}` };
    b = passes.find((p) => p.partId === e.partId);
    if (b) return { entry: b, rule: 'part', label: `Last good print of this part (v${b.versionNo}) · ${b.id} · ${fmt.date(b.createdAt)}` };
    b = passes.find((p) => p.printerId === e.printerId && p.filament === e.filament);
    const pr = printerById(e.printerId);
    if (b) return { entry: b, rule: 'printer-filament', label: `No good print of this part yet — compared with the preset as last used on ${pr ? pr.name : 'this printer'} (${b.id} · ${fmt.date(b.createdAt)})` };
    return { entry: null, rule: 'none', label: 'No good print to compare with — showing the resolved settings only' };
  };

  const fitsPrinter = (part?: Part | null, printer?: Printer | string | null) => {
    const pr = typeof printer === 'string' ? printerById(printer) : printer;
    if (!part || !pr || !part.dims) return { fits: false, printer: pr };
    const [w, d, h] = part.dims, b = pr.bed;
    return { fits: h <= b.h && ((w <= b.w && d <= b.d) || (w <= b.d && d <= b.w)), printer: pr };
  };

  /* Print again (UX-REVIEW F1): G-code cached + same model/nozzle → Send sheet, else Prepare with that print's values */
  const printAgainPlan = (x: JournalEntry | Part | string | undefined, o: { printerId?: string } = {}): PrintAgainPlan => {
    const t = typeof x === 'string' ? entryById(x) ?? partById(x) : x;
    if (!t) return { mode: 'none', reason: 'Unknown part' };
    const e = 'partId' in t ? t : lastGoodPrint(t.id) ?? null;
    const part = 'partId' in t ? partById(t.partId) : t;
    if (!part) return { mode: 'none', reason: 'Unknown part' };
    if (!e) return { mode: 'prepare', part, entry: null, printer: null, cached: false, reason: 'No good print yet — opens Prepare' };
    const src = printerById(e.printerId), target = printerById(o.printerId) ?? src;
    const same = !!(target && src && target.model === src.model && target.nozzle === src.nozzle);
    if (e.gcodeCached && same) return { mode: 'send', part, entry: e, printer: target, cached: true, reason: `G-code cached · sends ${e.id} to ${target!.name}` };
    return { mode: 'prepare', part, entry: e, printer: target, cached: !!e.gcodeCached,
      reason: !e.gcodeCached ? `G-code not cached — re-slices in Prepare with ${e.id}'s settings` : `Different printer — re-slices in Prepare with ${e.id}'s settings` };
  };

  const thumbSVG = (shape: Part['shape'], o?: { color?: string; size?: [number, number]; rotate?: number; pad?: number }) => isoSVG(shape, o);
  const shapeOf = (part?: Part | null) => shapeDef(part?.shape);

  const model = {
    data, sample: opts.sample, esc, fmt, session,
    partById, printerById, entryById, entriesForPart, printsForPart, lastPrint, lastGoodPrint, settingByKey,
    outcomeLabel, outcomeClass, materialOf, defectLabel, endState, baselineFor, fitsPrinter, printAgainPlan, thumbSVG, shapeOf,
    journal: null as unknown as JournalExtra,
  };
  // journalExtra.js adds the mockup's repeat runs to data.journal and restores verdicts saved this session;
  // the repeat runs belong to the sample dataset only, so real data drops them again
  const own = new Set(data.journal);
  model.journal = extendJournal(model);
  if (!opts.sample) {
    data.journal = data.journal.filter((e) => own.has(e));
    // Real entries carry their own facts: the settings parsed from the print's G-code (fetched when the entry is
    // opened), not the mockup's preset defaults, and verdicts are saved in orca2d, not in this tab's session.
    const J = model.journal;
    J.resolved = (e) => e.config ?? {};
    J.gcodeFile = (e) => e.fileName ?? '';
    J.layers = (e) => e.layers ?? null;
    J.toolheadsOf = (e) => e.slots ?? [{ t: e.toolhead ?? 0, color: '', colorName: '', material: materialOf(e.filament) ?? '', filament: e.filament }];
    J.setVerdict = (e, patch) => { Object.assign(e, patch); opts.persist?.(e, patch); };
  }
  return model;
}
