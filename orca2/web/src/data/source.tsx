/* Where the screens get their data: orca2d (parts, journal). Inside Orca that is the only source, so an empty
   library shows as empty. The browser dev harness (mock bridge) falls back to the locked mockup dataset while orca2d
   is unreachable or empty, behind a "Sample data" chip, so the screens can be developed and screenshotted. */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, Orca2dClient, type Spool, type Toolhead } from '../api/client';
import { getBridge } from '../bridge/bridge';
import { isHost } from '../app/nav';
import { buildModel, type Model } from './model';
import { createSampleData } from './sample/data.js';
import type { Collection, Dataset, JournalEntry, Part, RecentPart, VersionKind, WatchFolder } from './types';

interface ApiVersion { blob_sha256?: string | null; file_size?: number | null; version_no: number; kind: VersionKind; format?: string | null; file_name?: string | null; notes?: string; created_at: string; gen_prompt?: string | null }
interface ApiCollection { id: number; name: string; parent_id: number | null }
interface ApiPart { id: number; favorite?: boolean; collection_id?: number | null; thumbnail_sha256?: string | null; name: string; description: string; created_at: string; updated_at: string; tags?: string[]; latest_version?: ApiVersion | null }
interface ApiPrint {
  id: number; state: string; outcome: 'pass' | 'fail' | 'partial' | null; printer_id: number | null; started_at: string | null; finished_at: string | null;
  /** printer-history prints (orca2d backfill) */
  title?: string | null; upload_name?: string | null; remote_filename?: string | null; notes?: string | null; defects?: string[]; print_duration_s?: number | null; filament_used_g?: number | null; thumbnail_blob_sha256?: string | null; printer_name?: string | null;
  /** journal: the printer's timelapse video of this job (camera root), the layer height from the printer's file metadata */
  timelapse_file?: string | null; layer_height?: number | null;
}
interface ApiSlice {
  id: number; created_at: string; trigger: string; project_path: string | null; orca_version: string | null; printer_settings_id: string | null;
  print_settings_id: string | null; filament_settings_ids: string[]; est_time_s: number | null; filament_used_g: number | null; gcode_blob_sha256: string | null; prints: ApiPrint[];
  /** the layer height the G-code was sliced with (the preset name can say otherwise when it was edited) */
  layer_height?: number | null;
}

const SHAPES = ['bracket', 'bin', 'clip', 'mount', 'enclosure', 'knob', 'hook', 'tray', 'plate', 'stand', 'duct', 'handle'];
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const fileTitle = (path?: string | null) => (path ? path.split(/[\\/]/).pop()!.replace(/\.(3mf|gcode)$/i, '') : '');

interface ApiPrinter { id: number; name: string | null; host: string | null; bed?: { w: number; d: number; h: number } | null }
interface ApiWatchFolder { id: number; path: string; last_scan_at: string | null; files: number; missing: number; exists: boolean }

/** orca2d rows → the screen model. `img` turns an API path into an <img> URL (it adds the session token). */
function fromOrca2d(parts: ApiPart[], slices: ApiSlice[], colls: ApiCollection[] = [], img: (path: string) => string = (p) => p, apiPrinters: ApiPrinter[] = [], folders: ApiWatchFolder[] = []): Dataset {
  const base = createSampleData();
  // collections as a tree in display order: each parent directly followed by its children, by name
  const collections: Collection[] = [];
  const walk = (parent: number | null, depth: number) => colls.filter((c) => c.parent_id === parent).sort((a, b) => a.name.localeCompare(b.name))
    .forEach((c) => { collections.push({ id: String(c.id), name: c.name, icon: 'folder', parentId: parent == null ? null : String(parent), depth }); walk(c.id, depth + 1); });
  walk(null, 0);
  const blank = { collection: null, tags: [], dims: null, formats: [], description: '', versions: [], creator: null, license: null, sourceUrl: null, inbox: false, favorite: false, real: true };
  const lib: Part[] = parts.map((p) => {
    const v = p.latest_version;
    return {
      ...blank, id: String(p.id), favorite: !!p.favorite, name: p.name, shape: SHAPES[hash(p.name) % SHAPES.length], color: base.colors.grey, collection: p.collection_id != null ? String(p.collection_id) : null, tags: p.tags ?? [],
      formats: v?.format ? [v.format] : [], createdAt: p.created_at, updatedAt: p.updated_at, description: p.description,
      image: p.thumbnail_sha256 ? `${img(`/api/v1/parts/${p.id}/thumbnail`)}&v=${p.thumbnail_sha256}` : undefined,   // v = cache key
      versions: v ? [{ no: v.version_no, kind: v.kind, format: v.format ?? '', createdAt: v.created_at, notes: v.notes ?? '', fileName: v.file_name ?? undefined, prompt: v.gen_prompt ?? undefined,
        fileUrl: v.blob_sha256 ? img(`/api/v1/blobs/${v.blob_sha256}`) : undefined, fileSize: v.file_size ?? undefined }] : [],
    };
  });
  // A slice or print that is not tied to a library part still needs a name and a picture: one stand-in part per
  // job title, so repeat prints of the same file group together in the journal.
  const jobParts = new Map<string, Part>();
  const jobPart = (title: string, at: string, sha?: string | null, imgPath?: string) => {
    const id = `job:${title}`;
    const jp = jobParts.get(id) ?? { ...blank, id, name: title, shape: 'plate', color: base.colors.grey, createdAt: at, updatedAt: at };
    if (sha && !jp.image) jp.image = img(`/api/v1/blobs/${sha}`);
    else if (imgPath && !jp.image) jp.image = img(imgPath);
    jobParts.set(id, jp);
    return id;
  };
  const printers = new Map<string, Dataset['printers'][number]>();
  for (const ap of apiPrinters) {
    const pid = String(ap.id);
    if (!ap.name && !ap.host) continue;
    printers.set(pid, {
      id: pid, name: ap.name || ap.host || 'Printer', model: ap.name || '', agent: 'moonraker', host: ap.host || '', firmware: '',
      state: 'idle', bed: ap.bed ?? { w: 0, d: 0, h: 0 }, nozzle: 0.4, temps: { bed: [null, 0], chamber: null },
      toolheads: [], camera: false, job: null, lastSeen: '',
    });
  }
  const journal: JournalEntry[] = slices.flatMap((s) => {
    const sliceTitle = fileTitle(s.project_path) || 'Untitled slice';
    const sliceThumb = s.gcode_blob_sha256 ? `/api/v1/journal/${s.id}/thumbnail` : undefined;
    const common = {
      versionNo: 1, printerId: '', preset: s.print_settings_id ?? '', filament: s.filament_settings_ids[0] ?? '', est_time_s: s.est_time_s ?? undefined,
      grams: s.filament_used_g ?? undefined, notes: '', photos: 0, trigger: s.trigger, orcaVersion: s.orca_version ?? '', config: {}, gcodeCached: !!s.gcode_blob_sha256, defects: [],
      layerHeight: s.layer_height ?? undefined,
    };
    // Orca's upload event leaves an 'uploaded' print with no printer and no start: the file was sent, nothing printed
    // yet. That is still a slice (sent), not a print; orca2d folds it into the printer's job once that is synced.
    const prints = s.prints.filter((p) => p.state !== 'uploaded');
    if (!prints.length) return [{ ...common, sliceId: s.id, partId: jobPart(sliceTitle, s.created_at, null, sliceThumb), id: `s-${s.id}`, type: 'slice', createdAt: s.created_at, state: 'sliced', outcome: null, printerName: s.printer_settings_id ?? undefined, trigger: s.prints.length ? 'sent' : s.trigger }];
    return prints.map((p): JournalEntry => {
      const pid = p.printer_id != null ? String(p.printer_id) : '';
      if (pid && !printers.has(pid)) {
        printers.set(pid, { id: pid, name: p.printer_name || s.printer_settings_id || 'Printer', model: s.printer_settings_id ?? '', agent: 'moonraker', host: '', firmware: '', state: 'idle',
          bed: { w: 0, d: 0, h: 0 }, nozzle: 0.4, temps: { bed: [null, 0], chamber: null }, toolheads: [], camera: false, job: null, lastSeen: p.finished_at ?? p.started_at ?? s.created_at });
      }
      return {
        ...common, partId: jobPart(p.title || fileTitle(p.upload_name) || sliceTitle, p.started_at ?? s.created_at, p.thumbnail_blob_sha256, sliceThumb), id: String(p.id), type: 'print', sliceId: s.id, printId: p.id,
        fileName: p.remote_filename ?? p.upload_name ?? undefined, notes: p.notes ?? '', defects: p.defects ?? [],
        createdAt: p.started_at ?? s.created_at, finishedAt: p.finished_at ?? undefined, actual_time_s: p.print_duration_s ?? undefined, grams: p.filament_used_g ?? common.grams,
        printerId: pid, state: p.state as JournalEntry['state'], outcome: p.outcome,
        layerHeight: s.layer_height ?? p.layer_height ?? undefined,
        timelapse: p.timelapse_file ? img(`/api/v1/prints/${p.id}/timelapse`) : undefined, timelapseFile: p.timelapse_file ?? undefined,
      };
    });
  });
  const recentParts = linkLibraryParts(lib, journal, jobParts);
  const watchFolders: WatchFolder[] = folders.map((w) => ({ id: String(w.id), path: w.path, state: 'idle', files: w.files, missing: w.missing, lastScan: w.last_scan_at ?? '', exists: w.exists }));
  return { ...base, parts: lib, jobParts: [...jobParts.values()], journal, collections, recentParts, watchFolders, duplicates: [], printers: [...printers.values()] };
}

/* orca2d links a slice to library parts only when the slice was made from them (slice_part); prints pulled from a
   printer's history, or sliced from a project Orca opened itself, carry only a file name. Match that name to a library
   part the way people name files: "6 piece one plate_PLA_1h15m.gcode" is the part "6+piece+one+plate". The entry keeps
   its job stand-in for the Journal; `libPartId` is what the Library and the part inspector count. */
const normName = (s: string) => s.toLowerCase().replace(/\.(gcode|3mf|stl|step|stp|obj)$/i, '')
  .replace(/_(pla|petg|asa|abs|tpu|pa|pc|pla-cf|petg-cf|[a-z]+)_(\d+h)?(\d+m)?(\d+s)?$/i, '')
  .replace(/[\s+_\-.]+/g, ' ').trim();
function linkLibraryParts(lib: Part[], journal: JournalEntry[], jobParts: Map<string, Part>): RecentPart[] {
  const byName = new Map<string, string>();
  for (const p of lib) {
    for (const n of [p.name, p.versions[0]?.fileName ?? '']) { const k = normName(n); if (k && !byName.has(k)) byName.set(k, p.id); }
  }
  const recent = new Map<string, RecentPart>();
  for (const e of journal) {
    const names = [jobParts.get(e.partId)?.name, e.fileName].filter((x): x is string => !!x);
    const hit = names.map((n) => byName.get(normName(n))).find(Boolean);
    if (!hit) continue;
    e.libPartId = hit;
    if (e.type === 'print' && !recent.has(hit)) recent.set(hit, { partId: hit, why: 'printed', at: e.createdAt });
  }
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  for (const p of lib) if (!recent.has(p.id) && p.createdAt >= weekAgo) recent.set(p.id, { partId: p.id, why: 'added', at: p.createdAt });
  return [...recent.values()].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 12);
}

interface ApiDetail {
  orca_version?: string | null; filament_settings_ids?: string[]; stats?: Record<string, string> | null; resolved_config?: Record<string, unknown> | null;
  prints?: Array<{ id: number; metadata?: Record<string, unknown> | null }>;
}
const numeric = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);

/** Fetch what the journal list leaves out for one entry: the full settings parsed from its G-code and which filament
    slots the job used. Per-filament values (Orca writes "65,65,65,65") are narrowed to the first slot the job used. */
export async function loadEntryDetail(client: Orca2dClient, e: JournalEntry): Promise<void> {
  if (e.sliceId == null || e.detail === 'loading' || e.detail === 'loaded') return;
  e.detail = 'loading';
  try {
    const d = await client.get<ApiDetail>(`/api/v1/journal/${e.sliceId}`);
    const cfg = d.resolved_config ?? {}, stats = d.stats ?? {}, n = d.filament_settings_ids?.length || 1;
    const list = (v: unknown) => String(v ?? '').split(/[;,]/).map((x) => x.trim().replace(/^"|"$/g, ''));
    const usedG = list(stats.filament_used_g).map(Number);
    const used = usedG.map((g, i) => (g > 0 ? i : -1)).filter((i) => i >= 0);
    const first = used[0] ?? 0;
    const config: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(cfg)) {
      if (v == null) continue;
      const s = String(v), parts = n > 1 && s.length < 400 && !s.includes('\n') ? list(s) : null;
      config[k] = numeric(parts && parts.length === n ? parts[first] : s.replace(/^"|"$/g, ''));
    }
    e.config = config;
    const at = (key: string, i: number) => list(cfg[key])[i] ?? '';
    e.slots = (used.length ? used : [first]).map((i) => ({
      t: i, color: at('filament_colour', i), colorName: '', material: at('filament_type', i),
      filament: d.filament_settings_ids?.[i] ?? at('filament_settings_id', i),
      grams: Number.isFinite(usedG[i]) && usedG[i] > 0 ? Math.round(usedG[i] * 10) / 10 : undefined,
    }));
    e.toolheads = e.slots.map((x) => x.t); e.toolhead = first;
    if (e.slots[0].filament) e.filament = e.slots[0].filament;
    const meta = d.prints?.find((p) => p.id === e.printId)?.metadata ?? d.prints?.[0]?.metadata ?? {};
    e.orcaVersion = [meta.slicer, meta.slicer_version].filter(Boolean).join(' ') || d.orca_version || '';
    e.layers = Number(stats.total_layer_number ?? meta.layer_count) || undefined;
    e.detail = 'loaded';
  } catch { e.detail = 'failed'; }
}

export interface DataState {
  model: Model | null; source: 'loading' | 'orca2d' | 'sample'; client: Orca2dClient | null;
  spools: Spool[]; toolheads: Toolhead[];
}
/** reload: read orca2d again after something changed there (an import) */
const Ctx = createContext<DataState & { reload: () => void }>({ model: null, source: 'loading', client: null, spools: [], toolheads: [], reload: () => {} });

export function DataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DataState>({ model: null, source: 'loading', client: null, spools: [], toolheads: [] });
  const [gen, setGen] = useState(0);
  const value = useMemo(() => ({ ...state, reload: () => setGen((n) => n + 1) }), [state]);
  useEffect(() => {
    let live = true, token = '';
    const host = isHost(); // inside the slicer never fall back to sample data, even without window.orca
    const real = (client: Orca2dClient, parts: ApiPart[], slices: ApiSlice[], colls: ApiCollection[] = [], apiPrinters: ApiPrinter[] = [], spools: Spool[] = [], toolheads: Toolhead[] = [], folders: ApiWatchFolder[] = []) => live && setState({
      model: buildModel(fromOrca2d(parts, slices, colls, (path) => `${client.baseUrl}${path}?token=${encodeURIComponent(token)}`, apiPrinters, folders), {
        sample: false,
        // a verdict, its defect chips or the notes changed: save it on the print (slices have no verdict)
        persist: (e, patch) => {
          if (e.printId == null) return;
          const body = Object.fromEntries(Object.entries(patch).filter(([k]) => k === 'outcome' || k === 'notes' || k === 'defects'));
          if (Object.keys(body).length) client.patch(`/api/v1/prints/${e.printId}`, body).catch((err) => console.warn('verdict not saved', err));
        },
      }),
      source: 'orca2d', client, spools, toolheads,
    });
    const sample = (client: Orca2dClient) => (host ? real(client, [], []) : live && setState({ model: buildModel(createSampleData(), { sample: true }), source: 'sample', client, spools: [], toolheads: [] }));
    getBridge().session().then(async (s) => {
      const client = new Orca2dClient({ baseUrl: s.orca2dUrl, token: s.token, timeoutMs: 15000 });
      token = s.token;
      try {
        const [p, j, c, pr, sp, th, wf] = await Promise.all([
          api.parts(client) as Promise<{ items: ApiPart[] }>,
          api.journal(client, 500) as Promise<{ items: ApiSlice[] }>,
          api.collections(client) as Promise<{ items: ApiCollection[] }>,
          client.printers().catch(() => ({ items: [] as ApiPrinter[] })),
          client.spools().catch(() => ({ items: [] as Spool[] })),
          client.toolheads().catch(() => ({ items: [] as Toolhead[] })),
          client.get<{ items: ApiWatchFolder[] }>('/api/v1/watch-folders').catch(() => ({ items: [] as ApiWatchFolder[] })),
        ]);
        if (!p.items.length && !j.items.length && !wf.items.length) return sample(client);
        real(client, p.items, j.items, c.items, pr.items, sp.items, th.items, wf.items);
      } catch (e) {
        console.warn('orca2d unreachable', e);
        sample(client);
      }
    });
    return () => { live = false; };
  }, [gen]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData() { return useContext(Ctx); }

/** Re-render after a mutation of the in-memory model (sample mode edits mutate it in place, like the mockups). */
export function useRefresh(): [number, () => void] {
  const [n, setN] = useState(0);
  return useMemo(() => [n, () => setN((x) => x + 1)], [n]);
}
