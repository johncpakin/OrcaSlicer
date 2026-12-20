/* orca2d API client (BLUEPRINT §4.1–4.2). orca2d serves this app at http://127.0.0.1:<port>/app/, so the API
   is same-origin by default. The session token travels as `Authorization: Bearer <token>` on every request,
   never in a cookie (/app/* and /openapi.json are public). Endpoint types will come from /openapi.json via
   codegen; until then a few are hand-typed. */

import type { BedMesh, Calibration, DeviceAction, DeviceDetail, DeviceSummary, History, Temperatures } from '../pages/device/types';

export interface Health { ok: boolean; version: string; schema?: number }
/** GET /api/v1/journal/sync. Times are local ISO strings; age_s = seconds since the last good sync (null: none yet). */
export interface JournalSyncStatus {
  state: 'idle' | 'syncing' | 'error'; started_at: string | null; finished_at: string | null; last_ok_at: string | null; age_s: number | null;
  added: number; updated: number; timelapses: number; error: string | null; interval_s: number;
  printers: Array<{ printer_id: number; name: string | null; added: number; error: string | null }>;
}
export interface OrcaEvent { kind: string; id?: string; [k: string]: unknown }

/** Hand-typed until OpenAPI codegen lands (orca2d /openapi.json). */
export const api = {
  journal: (c: Orca2dClient, limit = 50, offset = 0) => c.get<{ items: unknown[] }>(`/api/v1/journal?limit=${limit}&offset=${offset}`),
  journalEntry: (c: Orca2dClient, id: string) => c.get<unknown>(`/api/v1/journal/${encodeURIComponent(id)}`),
  journalDiff: (c: Orca2dClient, a: string, b: string) => c.get<unknown>(`/api/v1/journal/diff?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),
  setPrint: (c: Orca2dClient, id: string, body: { outcome?: string; notes?: string }) => c.patch<unknown>(`/api/v1/prints/${encodeURIComponent(id)}`, body),
  parts: (c: Orca2dClient) => c.get<unknown>('/api/v1/parts?limit=20000'),
  part: (c: Orca2dClient, id: string) => c.get<unknown>(`/api/v1/parts/${encodeURIComponent(id)}`),
  tags: (c: Orca2dClient) => c.get<unknown>('/api/v1/tags'),
  collections: (c: Orca2dClient) => c.get<unknown>('/api/v1/collections'),
  blobUrl: (c: Orca2dClient, sha256: string) => `${c.baseUrl}/api/v1/blobs/${sha256}`,
};

export class ApiError extends Error {
  /** `detail` is the server's own explanation (orca2d's `{error, detail}` body), when it sent one. */
  constructor(readonly status: number, readonly path: string, message: string, readonly detail?: string) { super(detail ?? message); }
}

/** orca2d's error body `{error, detail}` → the most specific message, or undefined. */
async function errorDetail(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: unknown; detail?: unknown };
    const text = typeof body.detail === 'string' && body.detail ? body.detail : typeof body.error === 'string' ? body.error : '';
    return text || undefined;
  } catch { return undefined; }
}

/** One physical filament spool (orca2d /api/v1/spools). Weights in grams; toolhead is 0-based, null = on the shelf. */
export interface Spool {
  id: number; brand: string | null; material: string | null; sub_type: string | null; color_name: string | null; color_hex: string | null;
  diameter_mm: number; initial_g: number; remaining_g: number; price: number | null; currency: string; vendor: string | null; purchased_at: string | null;
  sku: number | string | null; notes: string | null; archived: boolean | number; printer_id: number | null; toolhead: number | null; used_g: number; cost_per_g: number | null;
  /** chip serials of this spool's RFID tags: a tagged spool is recognised on its own, apart from spools of the same product */
  tag_uids?: string[];
  /** false: orca2d started this spool by itself when its tag was first read; nobody has said yet if it was new */
  confirmed?: boolean;
}
export type SpoolInput = Partial<Omit<Spool, 'id' | 'used_g' | 'cost_per_g'>>;   // tag_uids: [] forgets the spool's tags
export interface SpoolUsage { id: number; at: string; grams: number; kind: 'print' | 'weigh' | 'adjust'; toolhead: number | null; job_ref: string | null; estimated: boolean | number; note: string | null }
/** What the printer says is on a toolhead, and the spool matched to it. */
export interface Toolhead {
  printer_id: number; printer_name: string | null; toolhead: number; spool_id: number | null; status: 'matched' | 'ambiguous' | 'unknown' | 'empty'; candidates: number[];
  reported: { vendor: string | null; type: string | null; sub_type: string | null; color_hex: string | null; sku: number | string | null; exist: boolean | number; tag_uid?: string | null } | null;
}

/** A folder import running in orca2d: every model file under a folder, subfolders becoming nested collections. */
export interface ImportJob { id: number; state: 'running' | 'done' | 'failed'; total: number; done: number; added?: number; existing?: number; failed?: number; current?: string; detail?: string }

export interface ClientOptions { /** default: this page's origin */ baseUrl?: string; token: string; fetchImpl?: typeof fetch; timeoutMs?: number }

export class Orca2dClient {
  private readonly base: string;
  get baseUrl() { return this.base; }
  constructor(private opts: ClientOptions) {
    this.base = (opts.baseUrl ?? location.origin).replace(/\/+$/, '');
  }

  async request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.opts.timeoutMs ?? 15000);
    try {
      const res = await (this.opts.fetchImpl ?? fetch)(this.base + path, {
        method,
        headers: { Authorization: `Bearer ${this.opts.token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        credentials: 'omit',
        mode: 'cors',
        signal: ctl.signal,
      });
      if (!res.ok) throw new ApiError(res.status, path, `${method} ${path} → ${res.status}`, await errorDetail(res));
      return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Import a picked or dropped file as a new part: raw bytes, because a browser File has no path. */
  async uploadPart(file: File, folder = ''): Promise<{ id: number; name: string; existing: boolean }> {
    const path = `/api/v1/parts/upload?filename=${encodeURIComponent(file.name)}&folder=${encodeURIComponent(folder)}`;
    const res = await (this.opts.fetchImpl ?? fetch)(this.base + path, {
      method: 'POST', headers: { Authorization: `Bearer ${this.opts.token}`, 'Content-Type': 'application/octet-stream' }, body: file, credentials: 'omit', mode: 'cors',
    });
    if (!res.ok) throw new ApiError(res.status, path, `POST ${path} → ${res.status}`);
    return res.json();
  }

  /** Show the OS folder dialog (orca2d runs it; a browser cannot hand over a folder path). null = cancelled. */
  async pickFolder(): Promise<string | null> {
    const res = await (this.opts.fetchImpl ?? fetch)(this.base + '/api/v1/folders/pick', { method: 'POST', headers: { Authorization: `Bearer ${this.opts.token}` }, credentials: 'omit', mode: 'cors' });
    if (!res.ok) throw new ApiError(res.status, '/api/v1/folders/pick', `folder dialog → ${res.status}`);
    return ((await res.json()) as { path: string | null }).path;
  }
  spools() { return this.get<{ items: Spool[] }>('/api/v1/spools'); }
  createSpool(s: SpoolInput) { return this.post<Spool>('/api/v1/spools', s); }
  updateSpool(id: number, s: SpoolInput) { return this.patch<Spool>(`/api/v1/spools/${id}`, s); }
  archiveSpool(id: number) { return this.request<unknown>('DELETE', `/api/v1/spools/${id}`); }
  weighSpool(id: number, remaining_g: number) { return this.post<Spool>(`/api/v1/spools/${id}/weigh`, { remaining_g }); }
  loadSpool(id: number, printer_id: number, toolhead: number) { return this.post<Spool>(`/api/v1/spools/${id}/load`, { printer_id, toolhead }); }
  unloadSpool(id: number) { return this.post<Spool>(`/api/v1/spools/${id}/unload`, {}); }
  spoolUsage(id: number) { return this.get<{ items: SpoolUsage[] }>(`/api/v1/spools/${id}/usage`); }
  toolheads() { return this.get<{ items: Toolhead[] }>('/api/v1/toolheads'); }
  /** Read the printer now (and register it when base_url is new). Slow when the printer is off, hence its own timeout. */
  syncPrinters(base_url?: string) { return this.post<{ items: Toolhead[] }>('/api/v1/printers/sync', base_url ? { base_url } : {}); }
  /** Pull a Moonraker printer's job history into the journal (background job; poll backfillStatus). */
  startBackfill(base_url: string) { return this.post<ImportJob & { updated?: number }>('/api/v1/printers/backfill', { base_url }); }
  /** The automatic printer-history sync orca2d runs (at start, hourly): its status, and "sync now if older than max_age_s". */
  journalSync() { return this.get<JournalSyncStatus>('/api/v1/journal/sync'); }
  syncJournal(body: { max_age_s?: number; force?: boolean } = {}) { return this.post<JournalSyncStatus>('/api/v1/journal/sync', body); }
  backfillStatus(id: number) { return this.get<ImportJob & { updated?: number }>(`/api/v1/printers/backfill/${id}`); }
  printers() { return this.get<{ items: { id: number; name: string | null; host: string | null; bed?: { w: number; d: number; h: number } | null }[] }>('/api/v1/printers'); }
  updatePart(id: number | string, body: { name?: string; description?: string; tags?: string[]; archived?: boolean; favorite?: boolean }) {
    return this.patch<unknown>(`/api/v1/parts/${encodeURIComponent(String(id))}`, body);
  }
  reveal(body: { part_id?: number; version_no?: number; slice_id?: number }) {
    return this.post<{ ok: boolean; path: string }>('/api/v1/reveal', body);
  }
  /* printers (Devices screen) */
  devices() { return this.get<{ items: DeviceSummary[] }>('/api/v1/devices'); }
  device(id: number) { return this.get<DeviceDetail>(`/api/v1/devices/${id}`); }
  deviceTemperatures(id: number, minutes = 60) { return this.get<Temperatures>(`/api/v1/devices/${id}/temperatures?minutes=${minutes}`); }
  /** 404 when the printer has no stored mesh. */
  deviceBedMesh(id: number) { return this.get<BedMesh>(`/api/v1/devices/${id}/bed_mesh`); }
  deviceCalibration(id: number) { return this.get<Calibration>(`/api/v1/devices/${id}/calibration`); }
  deviceHistory(id: number, limit = 10) { return this.get<History>(`/api/v1/devices/${id}/history?limit=${limit}`); }
  /** 409 = not allowed in the printer's current state. */
  deviceAction(id: number, body: DeviceAction) { return this.post<{ ok: true }>(`/api/v1/devices/${id}/actions`, body); }
  /** Stop treating a printer as a device: orca2d clears its address and unloads its spools; its history stays. */
  removeDevice(id: number) { return this.request<{ ok: true; id: number; name: string | null; unloaded_spools: number[] }>('DELETE', `/api/v1/devices/${id}`); }
  startImport(path: string) { return this.post<ImportJob>('/api/v1/import', { path }); }
  importStatus(id: number) { return this.get<ImportJob>(`/api/v1/import/${id}`); }

  get<T>(path: string) { return this.request<T>('GET', path); }
  post<T>(path: string, body?: unknown) { return this.request<T>('POST', path, body); }

  health() { return this.get<Health>('/health'); }

  patch<T>(path: string, body?: unknown) { return this.request<T>('PATCH', path, body); }

  /** WebSocket event channel (`/events?token=`; browsers cannot set WS headers).
      Pushes {kind: 'journal.slice' | 'journal.print' | 'library.part' | …, id, …}. */
  events(onEvent: (ev: OrcaEvent) => void): WebSocket {
    const ws = new WebSocket(`${this.base.replace(/^http/, 'ws')}/events?token=${encodeURIComponent(this.opts.token)}`);
    ws.addEventListener('message', (m) => { try { onEvent(JSON.parse(String(m.data))); } catch { /* ignore malformed */ } });
    return ws;
  }
}
