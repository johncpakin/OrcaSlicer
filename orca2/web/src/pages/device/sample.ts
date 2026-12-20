/* Sample printers for the browser dev harness (orca2d unreachable or no printers): the approved Devices mockup's data
   (mockups/device-claude). Same shapes as the orca2d device API, and actions change this in-memory copy so the screen
   behaves. Preview other fleet sizes with ?fleet=1|2|3|4|6 in the URL or localStorage `orca2.devices.fleet`. */
import { store } from '../../lib/storage';
import type {
  BedMesh, Calibration, DeviceAction, DeviceDetail, DeviceSummary, History, Temperatures, TempSeries, Toolhead,
} from './types';
import u1Clean from './sample-assets/u1_clean.jpg';
import u1Monitor from './sample-assets/u1_monitor.jpg';
import job0 from './sample-assets/job0.png';
import job1 from './sample-assets/job1.png';
import job2 from './sample-assets/job2.png';
import job3 from './sample-assets/job3.png';
import job4 from './sample-assets/job4.png';
import job5 from './sample-assets/job5.png';
import job6 from './sample-assets/job6.png';
import job7 from './sample-assets/job7.png';
import job8 from './sample-assets/job8.png';
import job9 from './sample-assets/job9.png';

const THUMBS = [job0, job1, job2, job3, job4, job5, job6, job7, job8, job9];

export const MESH = [[0.406, 0.354, 0.344, 0.313, 0.236, 0.21, 0.204, 0.26, 0.316, 0.364, 0.487], [0.384, 0.367, 0.323, 0.261, 0.191, 0.172, 0.171, 0.245, 0.326, 0.389, 0.482], [0.366, 0.318, 0.231, 0.143, 0.099, 0.071, 0.119, 0.194, 0.286, 0.401, 0.473], [0.412, 0.315, 0.205, 0.099, 0.043, 0.043, 0.195, 0.228, 0.338, 0.454, 0.488], [0.384, 0.316, 0.205, 0.086, 0.019, 0.022, 0.146, 0.226, 0.402, 0.523, 0.493], [0.393, 0.376, 0.31, 0.133, 0.066, 0.018, 0.093, 0.165, 0.493, 0.691, 0.523], [0.452, 0.418, 0.387, 0.247, 0.127, 0.066, 0.099, 0.251, 0.623, 0.838, 0.574], [0.469, 0.406, 0.334, 0.248, 0.178, 0.15, 0.174, 0.271, 0.438, 0.597, 0.491], [0.474, 0.408, 0.337, 0.259, 0.237, 0.23, 0.256, 0.273, 0.286, 0.391, 0.452], [0.458, 0.418, 0.377, 0.307, 0.285, 0.302, 0.318, 0.337, 0.337, 0.396, 0.451], [0.452, 0.421, 0.446, 0.381, 0.377, 0.421, 0.438, 0.453, 0.466, 0.464, 0.562]];
const JOBS = [{ n: '6 piece one plate', s: 'completed', d: 396, f: 26.4, t: 1796589943 }, { n: 'Montagem_B', s: 'completed', d: 19, f: 2.0, t: 1796534937 }, { n: 'Montagem_B', s: 'cancelled', d: 0, f: 0.0, t: 1796534890 }, { n: 'fruit_stem_hollow', s: 'completed', d: 180, f: 14.9, t: 1796521766 }, { n: '6 piece one plate', s: 'completed', d: 60, f: 3.2, t: 1796504967 }, { n: 'Funky Fyyran-Trug', s: 'completed', d: 18, f: 0.6, t: 1796433137 }, { n: 'two_colour_test_corner', s: 'completed', d: 101, f: 11.1, t: 1796356865 }, { n: 'test_corner_80mm_FACE_DOWN', s: 'completed', d: 62, f: 6.4, t: 1796348985 }, { n: 'U1_9_Point_First_Layer_Test', s: 'completed', d: 17, f: 0.7, t: 1796344972 }, { n: 'U1_9_Point_First_Layer_Test', s: 'completed', d: 9, f: 0.7, t: 1796340910 }];

/** How many sample printers to show: ?fleet=N, else localStorage `orca2.devices.fleet`, else 3. */
export function sampleFleetSize(): number {
  const q = new URLSearchParams(location.search).get('fleet') ?? store('orca2.devices.fleet');
  const n = Number(q);
  return Number.isFinite(n) && n >= 1 ? Math.min(6, Math.round(n)) : 3;
}

/* temperature history, last hour at 30 s steps (the mockup's curves) */
function curves(printing: boolean) {
  const t1: number[] = [], bed: number[] = [], idle: number[] = [];
  for (let i = 0; i < 121; i++) {
    const t = -60 + i * 0.5;
    if (printing) {
      const u = (t + 56) / 3.5, b = (t + 56) / 3;
      t1.push(t < -56 ? 26 : u < 1 ? 26 + 194 * (1 - Math.pow(1 - u, 2)) : 220 + 5 * Math.exp(-(t + 52.5) / 1.2) + 1.1 * Math.sin(t * 1.7) + 0.5 * Math.sin(t * 4.3));
      bed.push(t < -56 ? 24 : b < 1 ? 24 + 36 * b : 60 + 0.4 * Math.sin(t * 0.9));
      idle.push(t < -56 ? 26 : 26 + 13 * (1 - Math.exp(-(t + 56) / 14)) + 0.3 * Math.sin(t * 0.6));
    } else {
      t1.push(t < -22 ? 220 + 1.1 * Math.sin(t * 1.7) : 34 + 186 * Math.exp(-(t + 22) / 4.5));
      bed.push(t < -22 ? 60 + 0.4 * Math.sin(t * 0.9) : 29 + 31 * Math.exp(-(t + 22) / 11));
      idle.push(t < -22 ? 39 : 31 + 8 * Math.exp(-(t + 22) / 12));
    }
  }
  return { t1, bed, idle };
}

interface Seed {
  name: string; model: string; host: string; state: DeviceDetail['state']; dark?: boolean; pct?: number; left?: number; layer?: [number, number];
  job?: string; last?: { title: string; ago_h: number; dur_min: number };
  tools: Array<{ label: string; hex: string; type: string; sub?: string; color: string; tag?: boolean; target?: number }>;
  chamber?: boolean; u1?: boolean;
}

const SEEDS: Seed[] = [
  { name: 'Snapmaker U1', model: 'Snapmaker U1', host: '192.168.0.222', state: 'printing', pct: 0.49, left: 52, layer: [142, 288], job: 'drift_planter_80pct', chamber: true, u1: true,
    last: { title: 'drift_planter_80pct', ago_h: 0.4, dur_min: 104 },
    tools: [
      { label: 'T1', hex: '68724D', type: 'PLA', sub: 'Matte', color: 'Olive Green', tag: true, target: 220 },
      { label: 'T2', hex: '6C5BB1', type: 'PLA', sub: 'SnapSpeed', color: 'Purple', tag: true },
      { label: 'T3', hex: 'E2DEDB', type: 'PLA', sub: 'SnapSpeed', color: 'Pearl White', tag: true },
      { label: 'T4', hex: '080A0D', type: 'PLA', sub: 'SnapSpeed', color: 'Black', tag: true },
    ] },
  { name: 'Voron 2.4', model: 'Voron 2.4 350', host: '192.168.0.31', state: 'idle', dark: true, last: { title: 'Stealthburner shroud', ago_h: 26, dur_min: 131 },
    tools: [{ label: 'T0', hex: 'E72F1D', type: 'ASA', color: 'Red' }] },
  { name: 'Snapmaker Artisan', model: 'Snapmaker Artisan', host: '192.168.0.40', state: 'offline', last: { title: 'Phone stand', ago_h: -1, dur_min: 75 },
    tools: [{ label: 'L', hex: '8C9099', type: 'PETG', color: 'Grey' }, { label: 'R', hex: '2D9E59', type: 'PLA', color: 'Green' }] },
  { name: 'Prusa MK4', model: 'Original Prusa MK4', host: '192.168.0.52', state: 'printing', dark: true, pct: 0.81, left: 14, layer: [96, 118], job: 'cable_clip_x12',
    tools: [{ label: 'T0', hex: 'E8792B', type: 'PETG', color: 'Orange', target: 220 }] },
  { name: 'Voron Trident', model: 'Voron Trident 300', host: '192.168.0.33', state: 'idle', dark: true, last: { title: 'Fan duct', ago_h: 72, dur_min: 48 },
    tools: [{ label: 'T0', hex: '2B6FD6', type: 'ABS', color: 'Blue' }] },
  { name: 'Ender 3 V3', model: 'Creality Ender 3 V3', host: '192.168.0.61', state: 'idle', dark: true, last: { title: 'Benchy', ago_h: 170, dur_min: 31 },
    tools: [{ label: 'T0', hex: 'E2DEDB', type: 'PLA', color: 'White' }] },
];

interface SampleDevice { d: DeviceDetail; temps: Temperatures; seed: Seed }

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const yesterdayAt = (h: number, m: number) => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(h, m, 0, 0); return d.toISOString(); };

function build(seed: Seed, i: number): SampleDevice {
  const prt = seed.state === 'printing' || seed.state === 'paused';
  const c = curves(prt);
  const tools = seed.tools;
  const series: TempSeries[] = tools.map((t, k) => ({
    key: k === 0 ? 'extruder' : `extruder${k}`, label: t.label,
    temps: k === 0 ? c.t1 : c.idle.map((v) => v + (k - 2)), targets: c.t1.map(() => (prt && k === 0 ? t.target ?? 0 : 0)),
  }));
  series.push({ key: 'heater_bed', label: 'Bed', temps: c.bed, targets: c.bed.map(() => (prt ? 60 : 0)) });
  const end = (s: TempSeries) => Math.round(s.temps[s.temps.length - 1]);
  const toolheads: Toolhead[] = tools.map((t, k) => ({
    index: k, label: t.label, temp: end(series[k]), target: prt ? t.target ?? 0 : 0, active: tools.length > 1 ? k === 0 : true,
    filament: {
      type: t.type, sub_type: t.sub ?? null, vendor: t.tag ? 'Polymaker' : null, color_hex: t.hex, color_name: t.color, detected: true,
      tag: t.tag ? { manufacturer: 'Polymaker', weight_g: 1000, nozzle_min: 190, nozzle_max: 230, bed_temp: 60, dry_temp: 55, dry_hours: 6 } : null,
    },
  }));
  const online = seed.state !== 'offline';
  const left = (seed.left ?? 0) * 60, elapsed = seed.u1 ? 52 * 60 : 61 * 60;
  const d: DeviceDetail = {
    id: i + 1, name: seed.name, model: seed.model, host: seed.host, online, state: seed.state,
    job: prt ? {
      filename: `${seed.job}.gcode`, title: seed.job!, progress: seed.pct ?? 0, layer: seed.layer ? { current: seed.layer[0], total: seed.layer[1] } : null,
      started_at: iso(elapsed * 1000), elapsed_s: elapsed, remaining_s: left, eta: new Date(Date.now() + left * 1000).toISOString(), thumbnail_url: null,
    } : null,
    last_job: seed.last ? { title: seed.last.title, finished_at: seed.last.ago_h < 0 ? yesterdayAt(18, 40) : iso(seed.last.ago_h * 3600_000), duration_s: seed.last.dur_min * 60, outcome: 'completed' } : null,
    bed: online ? { temp: end(series[series.length - 1]), target: prt ? 60 : 0 } : null,
    chamber: seed.chamber ? { temp: prt ? 34 : 23 } : null,
    toolheads,
    // the U1 has no stream, only the still the firmware last wrote (here: hours ago, as on a real U1 mid-print)
    camera: seed.u1 ? { snapshot_url: online ? u1Clean : null, stream_url: null, snapshot_at: online ? iso(6 * 3600_000) : null }
      : { snapshot_url: null, stream_url: online ? (seed.dark ? u1Monitor : u1Clean) : null, snapshot_at: null },
    position: { x: 134, y: 119, z: 34.1 }, homed: 'xyz', speed_factor: 1,
    fans: seed.u1
      ? [{ key: 'fan', label: 'Part fan', speed: 0.75, controllable: true }, { key: 'aux', label: 'Auxiliary fan', speed: 0.4, controllable: true }, { key: 'chamber', label: 'Chamber fan', speed: 0, controllable: true }]
      : [{ key: 'fan', label: 'Part fan', speed: prt ? 1 : 0, controllable: true }],
    light: { on: true },
    purifier: seed.u1 ? { attached: false } : null,
    defect_detection: seed.u1 ? { enabled: true, checks: [
      { key: 'clean_bed', enabled: true, sensitivity: 'low' }, { key: 'spaghetti', enabled: true, sensitivity: 'low' },
      { key: 'residue', enabled: false, sensitivity: 'low' }, { key: 'nozzle', enabled: false, sensitivity: 'low' }] } : null,
    timelapse: { enabled: false },
    exceptions: [],
    totals: seed.u1 ? { jobs: 59, print_time_s: 99 * 3600, filament_mm: 480_000, longest_s: 20.5 * 3600 } : null,
    firmware: seed.u1 ? 'Moonraker 2.1.2' : 'Moonraker',
  };
  return { d, temps: { step_s: 30, series }, seed };
}

let all: SampleDevice[] | null = null;
const removed = new Set<number>();
const fleet = () => (all ??= SEEDS.map(build)).slice(0, sampleFleetSize()).filter((s) => !removed.has(s.d.id));
const find = (id: number) => {
  const s = fleet().find((x) => x.d.id === id);
  if (!s) throw new Error(`no sample device ${id}`);
  return s;
};
const copy = <T>(v: T): T => structuredClone(v);
const summary = (d: DeviceDetail): DeviceSummary => ({
  id: d.id, name: d.name, model: d.model, host: d.host, online: d.online, state: d.state, job: d.job, last_job: d.last_job,
  bed: d.bed, chamber: d.chamber, toolheads: d.toolheads, camera: d.camera,
});

/** Any of the six sample printers regardless of the fleet size (gallery). */
export const sampleDevice = (i: number) => {
  const s = (all ??= SEEDS.map(build))[i];
  return { d: copy(s.d), temps: copy(s.temps), mesh: s.seed.u1 ? { profile: 'default', min: [3, 3] as [number, number], max: [267, 267] as [number, number], points: MESH } : null };
};

export const sample = {
  list: (): DeviceSummary[] => fleet().map((s) => copy(summary(s.d))),
  /** "Remove printer": gone from the sample fleet until the page reloads. */
  remove: (id: number) => { find(id); removed.add(id); },
  detail: (id: number): DeviceDetail => copy(find(id).d),
  temps: (id: number): Temperatures => copy(find(id).temps),
  mesh: (id: number): BedMesh | null => (find(id).seed.u1 ? { profile: 'default', min: [3, 3], max: [267, 267], points: MESH } : null),
  calibration: (id: number): Calibration => (find(id).seed.u1
    ? { vibration: { x_hz: 54, y_hz: 47.5, type: 'mzv' }, tilt: { tolerance_mm: 0.025 }, offsets: null }
    : { vibration: null, tilt: null, offsets: null }),
  history: (id: number): History => (find(id).seed.u1 ? {
    total: 59,
    items: JOBS.map((j, k) => ({
      job_id: `j${k}`, title: j.n, status: j.s, started_at: new Date(j.t * 1000).toISOString(), print_duration_s: j.d * 60, filament_mm: j.f * 1000,
      thumbnail_url: THUMBS[k], has_timelapse: j.s === 'completed',
    })),
  } : { total: 0, items: [] }),
  /** Apply an action to the in-memory printer. Mirrors orca2d's 409 for things a printing printer refuses. */
  act(id: number, a: DeviceAction): { ok: true } | { conflict: string } {
    const s = find(id), d = s.d;
    const busy = d.state === 'printing';
    switch (a.action) {
      case 'pause': if (d.state !== 'printing') return { conflict: 'Nothing is printing' }; d.state = 'paused'; break;
      case 'resume': if (d.state !== 'paused') return { conflict: 'The print is not paused' }; d.state = 'printing'; break;
      case 'cancel':
        if (!d.job) return { conflict: 'Nothing is printing' };
        d.last_job = { title: d.job.title, finished_at: new Date().toISOString(), duration_s: d.job.elapsed_s, outcome: 'cancelled' };
        d.state = 'idle'; d.job = null; d.toolheads.forEach((t) => { t.target = 0; }); if (d.bed) d.bed.target = 0;
        break;
      case 'set_target':
        if (a.heater === 'heater_bed') { if (d.bed) d.bed.target = a.target; } else {
          const t = d.toolheads[a.heater === 'extruder' ? 0 : Number(a.heater.slice(8))];
          if (t) t.target = a.target;
        }
        break;
      case 'jog': if (busy) return { conflict: 'Pause the print first' }; if (d.position) d.position[a.axis] = Math.round((d.position[a.axis] + a.distance) * 10) / 10; break;
      case 'home':
        if (busy) return { conflict: 'Pause the print first' };
        if (d.position) { if (a.axes !== 'z') { d.position.x = 0; d.position.y = 0; } if (a.axes !== 'xy') d.position.z = 0; }
        break;
      case 'pick': case 'park': case 'load': case 'unload': case 'extrude': case 'retract':
        if (busy) return { conflict: 'Pause the print first' };
        if (a.action === 'pick') d.toolheads.forEach((t) => { t.active = t.index === a.toolhead; });
        if (a.action === 'park') d.toolheads[a.toolhead].active = false;
        break;
      case 'set_fan': { const f = d.fans.find((x) => x.key === a.key); if (f) f.speed = a.speed; break; }
      case 'set_speed': d.speed_factor = a.factor; break;
      case 'set_light':
        d.light = { on: a.on };
        if (s.seed.u1) { d.camera.snapshot_url = a.on ? u1Clean : u1Monitor; d.camera.snapshot_at = new Date().toISOString(); }   // a new still
        else d.camera.stream_url = a.on && !s.seed.dark ? u1Clean : u1Monitor;
        break;
      case 'set_defect_detection': {
        const dd = d.defect_detection; if (!dd) return { conflict: 'Not supported' };
        if (a.enabled != null) dd.enabled = a.enabled;
        const c = a.check ? dd.checks.find((x) => x.key === a.check) : undefined;
        if (c && a.check_enabled != null) c.enabled = a.check_enabled;
        if (c && a.sensitivity) c.sensitivity = a.sensitivity;
        break;
      }
      case 'set_timelapse': d.timelapse = { enabled: a.enabled }; break;
      case 'reprint': case 'run_calibration': if (busy || d.state === 'paused') return { conflict: 'The printer is busy' }; break;
      case 'reconnect': break;
    }
    return { ok: true };
  },
};
