/* Where the Devices screen gets its printers. LIVE: orca2d's /api/v1/devices, polled (fleet every 5 s, the open
   printer every 2 s) and refreshed at once on a `device.status` WebSocket event. SAMPLE: the approved mockup's
   printers (sample.ts), only in the browser dev harness while orca2d is unreachable or knows no printers; inside Orca
   an empty or unreachable orca2d shows as such. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, type Orca2dClient } from '../../api/client';
import { getBridge } from '../../bridge/bridge';
import { useData } from '../../data/source';
import { sample } from './sample';
import type { BedMesh, Calibration, DeviceAction, DeviceDetail, DeviceSummary, History, Temperatures } from './types';

export interface DeviceApi {
  list(): Promise<DeviceSummary[]>;
  detail(id: number): Promise<DeviceDetail>;
  temps(id: number): Promise<Temperatures>;
  mesh(id: number): Promise<BedMesh | null>;
  calibration(id: number): Promise<Calibration>;
  history(id: number): Promise<History>;
  /** Throws ApiError (409 = not allowed in this state). */
  act(id: number, a: DeviceAction): Promise<void>;
  /** An API image path → an <img> URL (adds the session token, like source.tsx). */
  img(url: string | null | undefined): string | null;
  /** Called on every `device.status` event (live) or after every sample action. Returns unsubscribe. */
  subscribe(fn: () => void): () => void;
  /** Register a printer by its normalised address and read it once (orca2d's printers/sync): the printer as a device,
      and whether it was already known. A failed first read takes the half-added printer out again. Throws ApiError. */
  addPrinter(url: string): Promise<{ device: DeviceSummary | null; already: boolean }>;
  /** Stop treating a printer as a device (DELETE /devices/{id}); its journal history stays. */
  removePrinter(id: number): Promise<void>;
}

function liveApi(client: Orca2dClient, token: string): DeviceApi {
  const subs = new Set<() => void>();
  let ws: WebSocket | null = null;
  const img = (url: string | null | undefined) => {
    if (!url) return null;
    if (/^(https?:|data:|blob:)/.test(url)) return url;
    return `${client.baseUrl}${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  };
  return {
    list: async () => (await client.devices()).items,
    detail: (id) => client.device(id),
    temps: (id) => client.deviceTemperatures(id, 60),
    mesh: async (id) => { try { return await client.deviceBedMesh(id); } catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; } },
    calibration: (id) => client.deviceCalibration(id),
    history: (id) => client.deviceHistory(id, 10),
    act: async (id, a) => { await client.deviceAction(id, a); },
    img,
    subscribe(fn) {
      subs.add(fn);
      if (!ws) {
        try { ws = client.events((ev) => { if (ev.kind === 'device.status') subs.forEach((f) => f()); }); } catch { ws = null; }
      }
      return () => { subs.delete(fn); if (!subs.size && ws) { ws.close(); ws = null; } };
    },
    addPrinter: async (url) => {
      const before = new Set((await client.devices()).items.map((d) => d.id));
      const at = (items: DeviceSummary[]) => items.find((d) => d.host === url) ?? null;
      try {
        await client.syncPrinters(url);
      } catch (e) {
        const added = at((await client.devices().catch(() => ({ items: [] as DeviceSummary[] }))).items);
        if (added && !before.has(added.id)) await client.removeDevice(added.id).catch(() => undefined);   // a typo leaves nothing behind
        throw e;
      }
      const device = at((await client.devices()).items);
      return { device, already: !!device && before.has(device.id) };
    },
    removePrinter: async (id) => { await client.removeDevice(id); subs.forEach((f) => f()); },
  };
}

function sampleApi(): DeviceApi {
  const subs = new Set<() => void>();
  const later = <T,>(f: () => T) => new Promise<T>((res, rej) => { try { res(f()); } catch (e) { rej(e); } });
  return {
    list: () => later(sample.list),
    detail: (id) => later(() => sample.detail(id)),
    temps: (id) => later(() => sample.temps(id)),
    mesh: (id) => later(() => sample.mesh(id)),
    calibration: (id) => later(() => sample.calibration(id)),
    history: (id) => later(() => sample.history(id)),
    act: async (id, a) => {
      const r = sample.act(id, a);
      if ('conflict' in r) throw new ApiError(409, `/api/v1/devices/${id}/actions`, r.conflict, r.conflict);
      subs.forEach((f) => f());
    },
    img: (url) => url ?? null,
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
    addPrinter: async (url) => {
      const device = sample.list().find((d) => d.host && url.includes(`//${d.host}:`)) ?? null;
      if (!device) throw new ApiError(501, '/api/v1/printers/sync', 'Sample data', 'Sample data: connect orca2d to add a real printer.');
      return { device, already: true };
    },
    removePrinter: async (id) => { sample.remove(id); subs.forEach((f) => f()); },
  };
}

interface Ctx { api: DeviceApi | null; source: 'loading' | 'orca2d' | 'sample' }
const DeviceCtx = createContext<Ctx>({ api: null, source: 'loading' });

/** Decides once per mount: orca2d when it answers with printers (or always inside Orca), else the sample printers. */
export function DeviceProvider({ children }: { children: ReactNode }) {
  const { client } = useData();
  const [ctx, setCtx] = useState<Ctx>({ api: null, source: 'loading' });
  useEffect(() => {
    if (!client) return;
    let live = true;
    const host = getBridge().mode === 'host';
    getBridge().session().then(async (s) => {
      const api = liveApi(client, s.token);
      try {
        const items = await api.list();
        if (!live) return;
        if (items.length || host) setCtx({ api, source: 'orca2d' });
        else setCtx({ api: sampleApi(), source: 'sample' });
      } catch (e) {
        if (!live) return;
        console.warn('orca2d devices unreachable', e);
        setCtx(host ? { api, source: 'orca2d' } : { api: sampleApi(), source: 'sample' });
      }
    });
    return () => { live = false; };
  }, [client]);
  return <DeviceCtx.Provider value={ctx}>{children}</DeviceCtx.Provider>;
}

export function useDeviceApi() { return useContext(DeviceCtx); }

/** The sample printers without asking orca2d (component gallery). */
export function SampleDeviceProvider({ children }: { children: ReactNode }) {
  const [ctx] = useState<Ctx>(() => ({ api: sampleApi(), source: 'sample' }));
  return <DeviceCtx.Provider value={ctx}>{children}</DeviceCtx.Provider>;
}

/** Re-run `load` every `ms`, on every device event, and when `refresh()` is called. Keeps the last good value. */
function usePoll<T>(load: (() => Promise<T>) | null, ms: number, deps: unknown[], events = true): { value: T | null; down: boolean; refresh: () => void } {
  const { api } = useDeviceApi();
  const [value, setValue] = useState<T | null>(null);
  const [down, setDown] = useState(false);
  const [gen, setGen] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => { setValue(null); setDown(false); }, deps);   // eslint-disable-line react-hooks/exhaustive-deps -- reset when the subject changes
  useEffect(() => {
    if (!loadRef.current || !api) return;
    let live = true;
    const tick = () => loadRef.current?.().then((v) => { if (live) { setValue(v); setDown(false); } }, () => { if (live) setDown(true); });
    tick();
    const t = ms > 0 ? setInterval(tick, ms) : undefined;
    const un = events ? api.subscribe(tick) : () => {};
    return () => { live = false; clearInterval(t); un(); };
  }, [api, ms, gen, events, ...deps]);   // eslint-disable-line react-hooks/exhaustive-deps -- deps are the caller's subject
  return { value, down, refresh: useCallback(() => setGen((n) => n + 1), []) };
}

/** The fleet: every printer orca2d knows, polled every 5 s. */
export function useDevices() {
  const { api, source } = useDeviceApi();
  const p = usePoll(api ? () => api.list() : null, 5000, [api]);
  return { items: p.value, down: p.down, refresh: p.refresh, source, api };
}

/** Last hour of temperatures for one printer (fleet panes and the device view), every 10 s. */
export function useTemps(id: number | null) {
  const { api } = useDeviceApi();
  return usePoll(api && id != null ? () => api.temps(id) : null, 10000, [api, id]).value;
}

/** One printer in full: status every 2 s, temperatures every 10 s, prints every 30 s, bed mesh and calibration on open. */
export function useDevice(id: number | null) {
  const { api } = useDeviceApi();
  const on = api && id != null;
  const detail = usePoll(on ? () => api.detail(id) : null, 2000, [api, id]);
  const temps = usePoll(on ? () => api.temps(id) : null, 10000, [api, id]);
  const history = usePoll(on ? () => api.history(id) : null, 30000, [api, id], false);
  const mesh = usePoll(on ? () => api.mesh(id) : null, 0, [api, id], false);
  const calibration = usePoll(on ? () => api.calibration(id) : null, 0, [api, id], false);
  return {
    detail: detail.value, down: detail.down, temps: temps.value, history: history.value, mesh: mesh.value, calibration: calibration.value,
    /** after an action that changes more than the status (cancel, reprint, calibration) */
    refreshAll: () => { detail.refresh(); temps.refresh(); history.refresh(); mesh.refresh(); calibration.refresh(); },
  };
}
