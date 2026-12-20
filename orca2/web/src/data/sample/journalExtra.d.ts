import type { JournalEntry, Part } from '../types';

export interface DiffEffect { effect: string; dir: 'up' | 'down'; w: number }
export interface DiffRow { key: string; label: string; from: unknown; to: unknown; area: string; why: string; effects: DiffEffect[]; weight: number; top: DiffEffect | null }
export interface DiffGroup { area: string; rows: DiffRow[] }
export interface Baseline { entry: JournalEntry | null; rule: 'version' | 'part' | 'printer-filament' | 'none' | 'picked'; label: string }
export interface PhotoSpec { defect: string; caption: string; source: 'user' | 'camera_snapshot'; at?: string }
export interface Summary { text: string; tone: 'ok' | 'info' | 'warn'; culprit: DiffRow | null; causes: Array<{ tag: string; rows: DiffRow[] }> }
export interface ToolheadInfo { t: number; color: string; colorName: string; material: string; filament: string }

/** Journal / print-detail helpers (mockups/journal.data.js), bound to one dataset. */
export interface JournalExtra {
  AREA_ORDER: string[];
  areaOf(key: string): string;
  DEFECTS: Record<string, { label: string; area: string }>;
  TAGS: Record<string, { label: string; effect: string | null; family: string[]; note?: string }>;
  TAG_ORDER: string[];
  tagsOf(e: JournalEntry): string[];
  causesFor(rows: DiffRow[], tags: string[]): Array<{ tag: string; rows: DiffRow[] }>;
  defectsOf(e: JournalEntry): string[];
  defaults: Record<string, unknown>;
  resolved(e: JournalEntry): Record<string, unknown>;
  changedFromDefault(e: JournalEntry): number;
  fmtVal(key: string, v: unknown): string;
  gcodeFile(e: JournalEntry): string;
  layers(e: JournalEntry): number | null;
  explainChange(key: string, from: unknown, to: unknown): DiffRow;
  diff(a: JournalEntry, b: JournalEntry): DiffGroup[];
  baselineFor(e: JournalEntry): Baseline;
  pickedBaseline(e: JournalEntry, base: JournalEntry): Baseline;
  baseWas(base: JournalEntry, rule: string): string;
  summarize(e: JournalEntry, base: JournalEntry, groups: DiffGroup[], rule: string, phase: string, tags: string[]): Summary;
  photosOf(e: JournalEntry): PhotoSpec[];
  /** SVG markup string (sample data only; built from fixed templates + escaped text). */
  photoSVG(part: Part, spec: PhotoSpec, opts?: { w?: number; h?: number; big?: boolean; rotate?: number }): string;
  runsOf(partId: string): JournalEntry[];
  diffCount(a: JournalEntry, b: JournalEntry): number;
  bestRun(runs: JournalEntry[]): JournalEntry | null;
  shortDate(iso: string): string;
  applyStoredVerdicts(): void;
  setVerdict(e: JournalEntry, patch: Partial<Pick<JournalEntry, 'outcome' | 'notes' | 'defects' | 'isBaseline'>>): void;
  materialOf(filament: string): string;
  toolheadsOf(e: JournalEntry): ToolheadInfo[];
}
/** O: the data/model.ts helper object (data, esc, fmt, session, partById, printerById, settingByKey, outcomeLabel, baselineFor, thumbSVG). */
export function extendJournal(O: object): JournalExtra;
