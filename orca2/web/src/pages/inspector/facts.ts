/* Inspector-local data extensions (mockups/inspector.js, "local data extensions (not in data.js)"): version labels,
   extra files per version, bodies per part, filament facts per preset, and what the mesh reports (volume, triangles,
   file sizes). Same numbers as the locked mockup so the two read alike. */
import type { Model } from '../../data/model';
import type { Part, PartVersion } from '../../data/types';
import type { IconName } from '../../components/Icon';

/* optional short labels per version, as the user typed them when adding the version */
const VLABELS: Record<string, Record<number, string>> = {
  'p-pipe-bracket': { 1: 'Printables download', 2: '4 mm base, gusset', 3: 'Fillets, M6 clearance' },
  'p-planetary': { 1: 'First mesh', 2: '0.35 mm clearance' },
  'p-gf-bin-1x3': { 2: 'Centre divider' },
  'p-u1-fan-duct': { 2: 'Wider outlet', 3: 'Mount tab for T1' },
};
/* files that belong to a version beyond its own source file (exports, project files) */
const VFILES: Record<string, Record<number, Array<[string, string]>>> = {
  'p-pipe-bracket': { 2: [['stl', 'pipe_bracket_25_v2.stl']], 3: [['stl', 'pipe_bracket_25_v3.stl'], ['3mf', 'pipe_bracket_25_v3.3mf']] },
  'p-planetary': { 1: [['stl', 'planetary_3to1.stl']], 2: [['stl', 'planetary_3to1_v2.stl'], ['3mf', 'planetary_3to1_v2.3mf']] },
  'p-cable-clip': { 1: [['stl', 'cable_clip_8.stl']] },
};
/* bodies per part (from the file); everything else about the mesh is derived below */
const BODIES: Record<string, number> = { 'p-planetary': 5, 'p-pi-enclosure': 2, 'p-hex-spacer': 8, 'p-coaster': 2 };
/* filament facts per preset: brand, density (g/cm³) and what a kilo costs you */
const FIL: Record<string, { brand: string; density: number; costPerKg: number }> = {
  'Generic PLA @U1 0.4 nozzle': { brand: 'Snapmaker', density: 1.24, costPerKg: 20 },
  'Generic PETG @U1 0.4 nozzle': { brand: 'Snapmaker', density: 1.27, costPerKg: 22 },
  'Generic TPU @U1 0.4 nozzle': { brand: 'Snapmaker', density: 1.21, costPerKg: 35 },
  'Polymaker ASA @Voron 0.4': { brand: 'Polymaker', density: 1.07, costPerKg: 30 },
  'Prusament PLA @MK4 0.4': { brand: 'Prusa', density: 1.24, costPerKg: 30 },
};
export const KIND_ICON: Record<string, IconName> = { imported: 'download', design: 'cube', ai_generated: 'sparkles', edited: 'edit' };
export const KIND_LABEL: Record<string, string> = { imported: 'Imported', design: 'Designed', ai_generated: 'Made with Claude', edited: 'Edited' };
export const BRIM: Record<string, string> = { auto_brim: 'auto', outer_only: 'outer', inner_only: 'inner', outer_and_inner: 'outer + inner', no_brim: 'none' };
export const SUPPORT: Record<string, string> = { 'tree(auto)': 'tree', 'normal(auto)': 'normal', 'tree(manual)': 'tree, manual', 'normal(manual)': 'normal, manual' };

export function filInfo(m: Model, preset?: string | null) {
  return (preset && FIL[preset]) || { brand: 'Generic', density: 1.24, costPerKg: m.data.meta.costPerKg || 20 };
}
/** metres of 1.75 mm filament */
export function metres(m: Model, g: number | null | undefined, preset?: string | null) {
  return g == null ? null : g / filInfo(m, preset).density * 1000 / 2.405 / 1000;
}
export function cost(m: Model, g: number | null | undefined, preset?: string | null) {
  return g == null ? null : '$' + (g / 1000 * filInfo(m, preset).costPerKg).toFixed(2);
}
export function fmtBytes(b: number) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB'; }
function hash(s: string) { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }

export function versionLabel(part: Part, v: PartVersion) { return (v as PartVersion & { label?: string }).label || VLABELS[part.id]?.[v.no] || ''; }
export function filesOf(part: Part, v: PartVersion): Array<[string, string]> {
  return [[v.format, v.fileName || `${part.id}_v${v.no}.${v.format}`], ...(VFILES[part.id]?.[v.no] ?? [])];
}
export function siteOf(url?: string | null) {
  if (!url) return '';
  if (/printables/.test(url)) return 'Printables';
  if (/thingiverse/.test(url)) return 'Thingiverse';
  if (/github/.test(url)) return 'GitHub';
  if (/gridfinity/.test(url)) return 'gridfinity.xyz';
  return url.split('/')[0];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- primitives are loosely shaped mockup data */
/** mesh volume in cm³: the procedural shape is the mesh in the sample data, scaled to the part's real dims */
export function volumeOf(m: Model, part: Part): number | null {
  if (part.real) return part.mesh?.volumeCm3 ?? null;
  const sh = m.shapeOf(part); if (!sh?.prims || !part.dims) return null;
  let v = 0; const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  const bb = (a: number[], b: number[]) => { for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], a[i]); mx[i] = Math.max(mx[i], b[i]); } };
  for (const p of sh.prims as any[]) {
    let vol = 0;
    if (p.k === 'box') { vol = p.w * p.d * p.h; bb([p.x, p.y, p.z], [p.x + p.w, p.y + p.d, p.z + p.h]); }
    else if (p.k === 'cyl') { vol = Math.PI * p.r * p.r * p.h; bb([p.x - p.r, p.y - p.r, p.z], [p.x + p.r, p.y + p.r, p.z + p.h]); }
    else if (p.k === 'cone') { vol = Math.PI * p.h / 3 * (p.r0 * p.r0 + p.r0 * p.r1 + p.r1 * p.r1); const r = Math.max(p.r0, p.r1); bb([p.x - r, p.y - r, p.z], [p.x + r, p.y + r, p.z + p.h]); }
    else if (p.k === 'prism') {
      let a = 0; const xs: number[] = [], ys: number[] = [];
      for (let i = 0; i < p.pts.length; i++) { const q = p.pts[i], n = p.pts[(i + 1) % p.pts.length]; a += q[0] * n[1] - n[0] * q[1]; xs.push(q[0]); ys.push(q[1]); }
      vol = Math.abs(a) / 2 * p.h; bb([Math.min(...xs), Math.min(...ys), p.z], [Math.max(...xs), Math.max(...ys), p.z + p.h]);
    }
    v += p.inner ? -vol : vol;
  }
  const s = [0, 1, 2].map((i) => { const d = mx[i] - mn[i]; return d > 0 ? part.dims![i] / d : 1; });
  const cm3 = Math.max(0, v) * s[0] * s[1] * s[2] / 1000;
  return cm3 >= 10 ? Math.round(cm3) : Math.round(cm3 * 10) / 10;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** what the file reports about the mesh: triangle count, bodies, file sizes (binary STL is exactly 84 + 50 B per triangle) */
export function meshMeta(m: Model, part: Part, v: PartVersion): { tris: number | null; bodies: number | null; sizes: Record<string, number | undefined> } {
  if (part.real) return { tris: part.mesh?.tris ?? null, bodies: part.mesh?.bodies ?? null, sizes: { [v.format]: v.fileSize, stl: v.fileSize } };
  const vol = volumeOf(m, part) || 8, h = hash(part.id + ':' + v.no);
  const tris = 2400 + (h % 11) * 1260 + Math.round(vol * 140);
  const sizes: Record<string, number> = { stl: 84 + 50 * tris, '3mf': Math.round(tris * 19 + 11000), step: Math.round(42000 + (h % 7) * 37000) };
  return { tris, bodies: BODIES[part.id] || 1, sizes };
}

/** the printer this window works with (the title-bar chip in the mockups) */
export function activePrinter(m: Model) {
  return m.printerById(m.session('orca2.printer') || m.data.activePrinterId) ?? m.data.printers[0];
}

export function readJSON<T>(m: Model, key: string, fallback: T): T {
  try { const v = JSON.parse(m.session(key) || 'null'); return v == null ? fallback : v as T; } catch { return fallback; }
}
export function partTags(m: Model, p: Part): string[] { return readJSON<string[] | null>(m, 'orca2.insp.tags.' + p.id, null) ?? p.tags; }
export function saveTags(m: Model, p: Part, tags: string[]) { m.session('orca2.insp.tags.' + p.id, JSON.stringify(tags)); p.tags = tags; }
export function partNotes(m: Model, p: Part) { return m.session('orca2.part.notes.' + p.id) || ''; }
export function partDesc(m: Model, p: Part) { const d = m.session('orca2.insp.desc.' + p.id); return d == null ? p.description || '' : d; }

/** every photo taken of this part, newest print first */
export function partPhotos(m: Model, p: Part) {
  return m.printsForPart(p.id).flatMap((entry) => m.journal.photosOf(entry).map((ph) => ({ entry, ph })));
}
