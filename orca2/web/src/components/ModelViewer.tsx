import { useEffect, useRef, useState, type ReactNode } from 'react';
import type * as Three from 'three';
import { cx } from '../lib/cx';
import { areColorsDark } from '../lib/imageLuma';

/** Embedded slicer settings & colors read from a 3MF archive's Metadata/project_settings.config. */
export interface Embedded3mfProfile {
  preset?: string;
  printer?: string;
  layerHeight?: string;
  nozzle?: string;
  walls?: string;
  infill?: string;
  supports?: string;
  brim?: string;
  filaments: Array<{ slot: number; hex: string; material: string; name: string }>;
}

/** What a loaded model measures; reported once through `onStats`. */
export interface ModelStats {
  size: [number, number, number]; /* bounding box X,Y,Z in mm */
  triangles: number;
  bodies: number; /* separate meshes/objects */
  volumeCm3?: number;
  profile3mf?: Embedded3mfProfile;
  isDarkModel?: boolean;
}

type T3 = typeof Three;
type Kind = 'stl' | '3mf' | 'obj';

const MAX_FILE_BYTES = 150 * 1024 * 1024;   // larger downloads keep the fallback picture
const MAX_XML_BYTES = 1024 ** 3;            // unpacked 3MF model XML
const SLICE_BYTES = 4 << 20;                // mesh XML parsed per main-thread slice, so the UI keeps painting

/* ---------------------------------------------------------------------------------------------------------
   3MF reader. three's 3MFLoader ignores the production extension (`p:path` on components and build items),
   which is how OrcaSlicer / Bambu Studio store every project, and it runs DOMParser over the whole mesh XML
   (hundreds of MB for a real project). This one reads vertices and triangles straight from the bytes, keeps
   only the small structural XML for DOMParser, resolves components across model files with their transforms,
   and takes colours from 3MF materials, the slicer's filament list and painted (multi-colour) triangles.
   --------------------------------------------------------------------------------------------------------- */

/** One mesh as stored in a model file. `groups` splits the index by colour key: 0 = the object's own colour,
    n > 0 = painted with filament n, n < 0 = a 3MF property (see `propKey`). */
interface MeshData { pos: Float32Array; idx: Uint32Array; groups: { key: number; start: number; count: number }[] }
interface ObjectDef { mesh?: MeshData; pid?: number; pindex: number; comps: { id: string; path: string | null; m: number[] | null }[] }
interface ModelPart { scale: number; objects: Map<string, ObjectDef>; colors: Map<number, string[]>; items: { id: string; path: string | null; m: number[] | null }[] }
/** One placed mesh: `chain` is its 3MF transforms from the build item inwards. */
interface Placed { mesh: MeshData; chain: number[][]; color: string | null; groupColors: (string | null)[] }
interface SlicerObject { extruder?: number; parts: Map<string, { subtype: string | null; extruder?: number }> }

const pause = (signal: AbortSignal) => new Promise<void>((resolve, reject) => setTimeout(() => (signal.aborted ? reject(signal.reason) : resolve()), 0));
const P10 = Array.from({ length: 23 }, (_, k) => 10 ** k);

/** Decimal number starting at byte `i` (stops at the first byte that is not part of one). */
function num(b: Uint8Array, i: number): number {
  let c = b[i], neg = false;
  if (c === 45) { neg = true; c = b[++i]; } else if (c === 43) c = b[++i];
  let m = 0, e = 0;
  while (c >= 48 && c <= 57) { m = m * 10 + c - 48; c = b[++i]; }
  if (c === 46) { c = b[++i]; while (c >= 48 && c <= 57) { m = m * 10 + c - 48; e--; c = b[++i]; } }
  if (c === 101 || c === 69) {
    c = b[++i];
    let eneg = false, x = 0;
    if (c === 45) { eneg = true; c = b[++i]; } else if (c === 43) c = b[++i];
    while (c >= 48 && c <= 57) { x = x * 10 + c - 48; c = b[++i]; }
    e += eneg ? -x : x;
  }
  const v = e === 0 ? m : e < 0 ? (e >= -22 ? m / P10[-e] : m * 10 ** e) : e <= 22 ? m * P10[e] : m * 10 ** e;
  return neg ? -v : v;
}

/** Slicer paint on one triangle (`paint_color` / `mmu_segmentation`): hex nibbles, last character first. A node is
    a leaf carrying a filament number or is split into 2–4 children. Returns the commonest leaf (0 = unpainted);
    the sub-triangles themselves are not rebuilt. */
function paintState(b: Uint8Array, s: number, e: number): number {
  let i = e - 1, open = 1, counts: number[] | null = null, first = -1;
  const nib = () => { if (i < s) return 0; const c = b[i--]; return c <= 57 ? c - 48 : (c | 32) - 87; };
  while (open > 0 && i >= s) {
    open--;
    const code = nib(), split = code & 3;
    if (split) { open += split + 1; counts ??= []; continue; }
    let st = code >> 2;
    if (st === 3) { let n = nib(); st += n; while (n === 15 && i >= s) { n = nib(); st += n; } }
    if (!counts) return st;
    if (first < 0) first = st;
    counts[st] = (counts[st] ?? 0) + 1;
  }
  let best = Math.max(first, 0);
  counts?.forEach((n, st) => { if (n > (counts[best] ?? 0)) best = st; });
  return best;
}

const propKey = (pid: number, p: number) => -(pid * 65536 + p + 1);
const propOf = (key: number): [number, number] => [Math.floor((-key - 1) / 65536), (-key - 1) % 65536];

/** `<vertex x y z/>` elements from byte `i` up to the closing `</vertices>`. */
async function readVertices(b: Uint8Array, i: number, signal: AbortSignal): Promise<{ pos: Float32Array; end: number }> {
  const len = b.length;
  let out = new Float32Array(1 << 16), n = 0, budget = i + SLICE_BYTES;
  for (;;) {
    while (i < len && b[i] !== 60) i++;
    if (i >= len || b[i + 1] === 47) break;
    if (b[i + 1] !== 118) { i++; continue; }
    i += 7;
    let x = 0, y = 0, z = 0;
    for (;;) {
      let c = b[i];
      while (c === 32 || c === 10 || c === 13 || c === 9) c = b[++i];
      if (c === 62 || c === 47 || i >= len) break;
      const at = i;
      while (b[i] !== 61 && i < len) i++;
      const single = i - at === 1;
      i++;
      const q = b[i++];
      if (single) { if (c === 120) x = num(b, i); else if (c === 121) y = num(b, i); else if (c === 122) z = num(b, i); }
      while (b[i] !== q && i < len) i++;
      i++;
    }
    if (n + 3 > out.length) { const g = new Float32Array(out.length * 2); g.set(out); out = g; }
    out[n++] = x; out[n++] = y; out[n++] = z;
    if (i > budget) { await pause(signal); budget = i + SLICE_BYTES; }
  }
  return { pos: out.slice(0, n), end: i };
}

/** `<triangle v1 v2 v3 [pid p1] [paint_color]/>` elements from byte `i` up to the closing `</triangles>`. */
async function readTriangles(b: Uint8Array, i: number, signal: AbortSignal): Promise<{ idx: Uint32Array; groups: MeshData['groups']; end: number }> {
  const len = b.length;
  let out = new Uint32Array(1 << 16), n = 0, budget = i + SLICE_BYTES;
  let slots: Uint16Array | null = null, lastKey = 0, lastSlot = 0;   // colour slot per triangle, allocated on the first coloured one
  const keys = [0], slotOf = new Map<number, number>([[0, 0]]);
  for (;;) {
    while (i < len && b[i] !== 60) i++;
    if (i >= len || b[i + 1] === 47) break;
    if (b[i + 1] !== 116) { i++; continue; }
    i += 9;
    let v1 = 0, v2 = 0, v3 = 0, pid = -1, p1 = 0, key = 0;
    for (;;) {
      let c = b[i];
      while (c === 32 || c === 10 || c === 13 || c === 9) c = b[++i];
      if (c === 62 || c === 47 || i >= len) break;
      const at = i;
      while (b[i] !== 61 && i < len) i++;
      const nl = i - at, last = b[i - 1];
      i++;
      const q = b[i++], vs = i;
      while (b[i] !== q && i < len) i++;
      if (nl === 2 && c === 118) { const v = num(b, vs); if (last === 49) v1 = v; else if (last === 50) v2 = v; else if (last === 51) v3 = v; }
      else if (nl === 2 && c === 112 && last === 49) p1 = num(b, vs);
      else if (nl === 3 && c === 112 && last === 100) pid = num(b, vs);
      else if ((nl >= 11 && last === 114 && b[at + nl - 6] === 95 && b[at + nl - 11] === 112) || (nl >= 16 && last === 110 && b[at + nl - 13] === 95 && b[at + nl - 16] === 109)) key = paintState(b, vs, i);
      i++;
    }
    if (n + 3 > out.length) {
      const g = new Uint32Array(out.length * 2); g.set(out); out = g;
      if (slots) { const s = new Uint16Array(out.length / 3 + 1); s.set(slots); slots = s; }
    }
    if (key === 0 && pid >= 0) key = propKey(pid, p1);
    if (key !== 0 || slots) {
      if (key !== lastKey) {
        let s = slotOf.get(key);
        if (s === undefined && keys.length < 65535) { s = keys.length; keys.push(key); slotOf.set(key, s); }
        lastKey = key; lastSlot = s ?? 0;
      }
      slots ??= new Uint16Array(out.length / 3 + 1);
      slots[n / 3] = lastSlot;
    }
    out[n++] = v1; out[n++] = v2; out[n++] = v3;
    if (i > budget) { await pause(signal); budget = i + SLICE_BYTES; }
  }
  if (!slots || keys.length === 1) return { idx: out.slice(0, n), groups: [], end: i };
  // counting sort by colour slot, so each colour is one contiguous draw group
  const tris = n / 3, counts = new Uint32Array(keys.length), at = new Uint32Array(keys.length), idx = new Uint32Array(n);
  for (let t = 0; t < tris; t++) counts[slots[t]]++;
  for (let s = 1; s < keys.length; s++) at[s] = at[s - 1] + counts[s - 1];
  const groups = keys.map((key, s) => ({ key, start: at[s] * 3, count: counts[s] * 3 })).filter((g) => g.count > 0);
  for (let t = 0; t < tris; t++) { const o = at[slots[t]]++ * 3; idx[o] = out[t * 3]; idx[o + 1] = out[t * 3 + 1]; idx[o + 2] = out[t * 3 + 2]; }
  return { idx, groups, end: i };
}

function isTag(b: Uint8Array, i: number, word: string): boolean {
  for (let k = 0; k < word.length; k++) if (b[i + 1 + k] !== word.charCodeAt(k)) return false;
  const c = b[i + 1 + word.length];
  return c === 62 || c === 47 || c === 32 || c === 10 || c === 13 || c === 9;
}

/** Attribute by name, whatever its namespace prefix (`path` finds `p:path`). */
function attr(el: Element, name: string): string | null {
  const v = el.getAttribute(name);
  if (v != null) return v;
  for (const a of Array.from(el.attributes)) if (a.localName === name) return a.value;
  return null;
}
const els = (root: Document | Element, name: string) => Array.from(root.getElementsByTagNameNS('*', name));
const kids = (el: Element, name: string) => Array.from(el.children).filter((c) => c.localName === name);
function transformOf(el: Element): number[] | null {
  const m = (attr(el, 'transform') ?? '').trim().split(/\s+/).map(Number);
  return m.length === 12 && m.every(Number.isFinite) ? m : null;
}
function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('malformed XML in 3MF');
  return doc;
}
const UNIT_MM: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

/** One `.model` file: meshes are read from the bytes, everything around them goes through DOMParser. */
async function readModelPart(b: Uint8Array, signal: AbortSignal): Promise<ModelPart> {
  const dec = new TextDecoder(), meshes: MeshData[] = [], len = b.length;
  let xml = '', from = 0, i = 0;
  while (i < len) {
    if (b[i] !== 60) { i++; continue; }
    const verts = b[i + 1] === 118 && isTag(b, i, 'vertices');
    if (!verts && !(b[i + 1] === 116 && isTag(b, i, 'triangles'))) { i++; continue; }
    let j = i;
    while (j < len && b[j] !== 62) j++;
    const empty = b[j - 1] === 47;
    if (verts) meshes.push({ pos: new Float32Array(0), idx: new Uint32Array(0), groups: [] });
    const mesh = meshes[meshes.length - 1];
    i = j + 1;
    if (empty || !mesh) continue;
    xml += dec.decode(b.subarray(from, i));
    if (verts) { const r = await readVertices(b, i, signal); mesh.pos = r.pos; i = r.end; }
    else { const r = await readTriangles(b, i, signal); mesh.idx = r.idx; mesh.groups = r.groups; i = r.end; }
    from = i;
  }
  const doc = parseXml(xml + dec.decode(b.subarray(from)));
  const colors = new Map<number, string[]>();
  for (const g of els(doc, 'basematerials')) colors.set(Number(attr(g, 'id')), kids(g, 'base').map((c) => attr(c, 'displaycolor') ?? ''));
  for (const g of els(doc, 'colorgroup')) colors.set(Number(attr(g, 'id')), kids(g, 'color').map((c) => attr(c, 'color') ?? ''));
  const meshOf = new Map<Element, MeshData>();
  els(doc, 'vertices').forEach((v, k) => { const o = v.parentElement?.parentElement; if (o && meshes[k]) meshOf.set(o, meshes[k]); });
  const objects = new Map<string, ObjectDef>();
  for (const o of els(doc, 'object')) {
    const pid = attr(o, 'pid');
    objects.set(attr(o, 'id') ?? '', {
      mesh: meshOf.get(o), pid: pid == null ? undefined : Number(pid), pindex: Number(attr(o, 'pindex') ?? 0),
      comps: els(o, 'component').map((c) => ({ id: attr(c, 'objectid') ?? '', path: attr(c, 'path'), m: transformOf(c) })),
    });
  }
  const items = els(doc, 'item').map((it) => ({ id: attr(it, 'objectid') ?? '', path: attr(it, 'path'), m: transformOf(it) }));
  return { scale: UNIT_MM[attr(doc.documentElement, 'unit') ?? 'millimeter'] ?? 1, objects, colors, items };
}

interface Zip {
  unzip(data: Uint8Array, opts: ZipOpts, cb: (err: Error | null, files: Record<string, Uint8Array>) => void): () => void;
  unzipSync(data: Uint8Array, opts: ZipOpts): Record<string, Uint8Array>;
}
interface ZipOpts { filter: (f: { name: string; originalSize: number }) => boolean }

/** Unpack only what the viewer reads (model XML, relationships, the slicer's settings), off the main thread where
    the host allows workers and inline otherwise. */
function unzipModel(zip: Zip, data: Uint8Array, signal: AbortSignal): Promise<Record<string, Uint8Array>> {
  let total = 0;
  const filter: ZipOpts['filter'] = (f) => {
    if (!/\.model$|(^|\/)_rels\/\.rels$|^Metadata\/(model|project)_settings\.config$/i.test(f.name)) return false;
    total += f.originalSize;
    return total <= MAX_XML_BYTES;
  };
  const inline = () => { total = 0; return zip.unzipSync(data, { filter }); };
  return new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    let stop = () => {};
    const onAbort = () => { stop(); reject(signal.reason); };
    signal.addEventListener('abort', onAbort, { once: true });
    const done = (err: Error | null, files?: Record<string, Uint8Array>) => {
      signal.removeEventListener('abort', onAbort);
      try { resolve(err || !files ? inline() : files); } catch (e) { reject(e); }
    };
    try { stop = zip.unzip(data, { filter }, done); } catch (e) { done(e as Error); }
  }).then((files) => {
    if (total > MAX_XML_BYTES) throw new Error('3MF model data is too large');
    return files;
  });
}

const hexColor = (v: string | null | undefined) => (v && /^#[0-9a-f]{6}/i.test(v) ? v.slice(0, 7) : null);

const firstScalar = (v: unknown): string => {
  if (v == null) return '';
  if (Array.isArray(v)) return v[0] != null ? String(v[0]) : '';
  return String(v);
};

async function read3mf(zip: Zip, data: Uint8Array, signal: AbortSignal): Promise<{ placed: Placed[]; scale: number; profile3mf?: Embedded3mfProfile }> {
  const files = await unzipModel(zip, data, signal);
  const names = Object.keys(files), text = (name: string) => (files[name] ? new TextDecoder().decode(files[name]) : null);
  const find = (path: string) => {
    const p = path.replace(/^\/+/, '');
    if (files[p]) return p;
    let d = p;
    try { d = decodeURIComponent(p); } catch { /* not percent-encoded */ }
    return files[d] ? d : names.find((n) => n.toLowerCase() === d.toLowerCase());
  };

  // the slicer's own bookkeeping (OrcaSlicer / Bambu Studio): which parts are solid, and which filament each uses
  const slicer = new Map<string, SlicerObject>();
  let filaments: (string | null)[] = [];
  let projCfg: Record<string, unknown> | null = null;
  try {
    const cfg = text('Metadata/model_settings.config');
    const extruder = (el: Element) => { const m = kids(el, 'metadata').find((k) => k.getAttribute('key') === 'extruder'); const n = Number(m?.getAttribute('value')); return m && n > 0 ? n : undefined; };
    if (cfg) for (const o of kids(parseXml(cfg).documentElement, 'object')) {
      slicer.set(o.getAttribute('id') ?? '', { extruder: extruder(o), parts: new Map(kids(o, 'part').map((p) => [p.getAttribute('id') ?? '', { subtype: p.getAttribute('subtype'), extruder: extruder(p) }])) });
    }
    const rawProj = text('Metadata/project_settings.config');
    if (rawProj) {
      projCfg = JSON.parse(rawProj) as Record<string, unknown>;
      const colours = projCfg.filament_colour;
      if (Array.isArray(colours)) filaments = colours.map((c) => hexColor(String(c)));
    }
  } catch { /* colours are optional */ }

  let rootPath = find('3D/3dmodel.model');
  try {
    const rels = text('_rels/.rels');
    const target = rels && els(parseXml(rels), 'Relationship').find((r) => (r.getAttribute('Type') ?? '').endsWith('/3dmodel'))?.getAttribute('Target');
    if (target && find(target)) rootPath = find(target);
  } catch { /* fall back to the conventional path */ }
  rootPath ??= names.find((n) => /\.model$/i.test(n));
  if (!rootPath) throw new Error('3MF has no model part');

  const parts = new Map<string, Promise<ModelPart>>();
  const load = (path: string) => {
    let p = parts.get(path);
    if (!p) { p = readModelPart(files[path], signal); parts.set(path, p); delete files[path]; }
    return p;
  };
  const placed: Placed[] = [];
  const usedSlots = new Set<number>();
  const colorOf = (part: ModelPart, pid: number | undefined, p: number) => (pid == null ? null : hexColor(part.colors.get(pid)?.[p]));
  const walk = async (path: string, id: string, chain: number[][], cfg: SlicerObject | undefined, ext: number | undefined, depth: number): Promise<void> => {
    const part = await load(path), o = part.objects.get(id);
    if (!o || depth > 16) return;
    for (const c of o.comps) {
      const pc = depth === 0 ? cfg?.parts.get(c.id) : undefined;
      if (pc?.subtype && pc.subtype !== 'normal_part') continue;   // modifiers, negative volumes, support blockers/enforcers
      const sub = c.path ? find(c.path) : path;
      if (sub) await walk(sub, c.id, c.m ? [...chain, c.m] : chain, cfg, pc?.extruder ?? ext, depth + 1);
    }
    if (o.mesh && o.mesh.idx.length) {
      if (ext != null && ext > 0) usedSlots.add(ext);
      for (const grp of o.mesh.groups) if (grp.key > 0) usedSlots.add(grp.key);
      const filament = ext == null ? null : filaments[ext - 1] ?? null;
      placed.push({
        mesh: o.mesh, chain, color: colorOf(part, o.pid, o.pindex) ?? filament,
        groupColors: o.mesh.groups.map(({ key }) => (key > 0 ? filaments[key - 1] ?? null : key < 0 ? colorOf(part, ...propOf(key)) : null)),
      });
    }
  };
  const root = await load(rootPath);
  for (const it of root.items) {
    const cfg = slicer.get(it.id), sub = it.path ? find(it.path) : rootPath;
    if (sub) await walk(sub, it.id, it.m ? [it.m] : [], cfg, cfg?.extruder ?? (filaments.length ? 1 : undefined), 0);
  }

  let profile3mf: Embedded3mfProfile | undefined;
  if (projCfg) {
    const types = Array.isArray(projCfg.filament_type) ? projCfg.filament_type.map(String) : [];
    const ids = Array.isArray(projCfg.filament_settings_id) ? projCfg.filament_settings_id.map(String) : [];
    const slotOrder = usedSlots.size ? [...usedSlots].sort((a, b) => a - b) : filaments.map((_, idx) => idx + 1);
    const profFils = slotOrder.map((slot) => {
      const hex = filaments[slot - 1];
      if (!hex) return null;
      const material = types[slot - 1] || 'PLA';
      const rawName = ids[slot - 1] || material;
      return { slot, hex, material, name: rawName.replace(/\s*@.*$/, '').trim() || material };
    }).filter((x): x is { slot: number; hex: string; material: string; name: string } => !!x);

    const lh = firstScalar(projCfg.layer_height);
    const noz = firstScalar(projCfg.nozzle_diameter);
    const walls = firstScalar(projCfg.wall_loops);
    const infPct = firstScalar(projCfg.sparse_infill_density);
    const infPat = firstScalar(projCfg.sparse_infill_pattern);
    const supOn = firstScalar(projCfg.enable_support);
    const supType = firstScalar(projCfg.support_type);
    const brim = firstScalar(projCfg.brim_type);
    const brimW = firstScalar(projCfg.brim_width);

    if (lh || walls || infPct || profFils.length) {
      const brimMap: Record<string, string> = { auto_brim: 'Auto', outer_only: 'Outer', inner_only: 'Inner', outer_and_inner: 'Outer + inner', no_brim: 'None' };
      const supMap: Record<string, string> = { 'tree(auto)': 'Tree', 'normal(auto)': 'Normal', 'tree(manual)': 'Tree (manual)', 'normal(manual)': 'Normal (manual)' };
      const brimLbl = brim ? (brimMap[brim] || brim) + (brim !== 'no_brim' && brimW && Number(brimW) > 0 ? ` ${brimW} mm` : '') : undefined;
      profile3mf = {
        preset: firstScalar(projCfg.print_settings_id) || undefined,
        printer: firstScalar(projCfg.printer_settings_id) || undefined,
        layerHeight: lh ? `${lh} mm` : undefined,
        nozzle: noz ? `${noz} mm` : undefined,
        walls: walls ? `${walls} ${Number(walls) === 1 ? 'loop' : 'loops'}` : undefined,
        infill: infPct ? `${infPct}${infPct.endsWith('%') ? '' : '%'}${infPat ? ' ' + infPat : ''}` : undefined,
        supports: supOn === '1' || supOn === 'true' ? (supMap[supType] || 'On') : supOn ? 'Off' : undefined,
        brim: brimLbl,
        filaments: profFils,
      };
    }
  }
  return { placed, scale: root.scale, profile3mf };
}

/* ---------------------------------------------------------------------------------------------------------
   Scene
   --------------------------------------------------------------------------------------------------------- */

/** Materials shared by colour. Colours come from the file or from design tokens read off `host`, never literals. */
function materialsFor(T: T3, host: HTMLElement) {
  const byColor = new Map<string, Three.MeshStandardMaterial>();
  const make = () => new T.MeshStandardMaterial({ roughness: 0.48, metalness: 0.04, flatShading: true, side: T.DoubleSide });
  const neutral = make();
  const token = (c: Three.Color, name: string, fallback: number) => {
    const v = getComputedStyle(host).getPropertyValue(name).trim();
    if (/^#[0-9a-f]{6}/i.test(v)) c.set(v.slice(0, 7)); else if (/^(#[0-9a-f]{3}$|rgb)/i.test(v)) c.set(v); else c.setScalar(fallback);
    return c;
  };
  const retheme = () => { token(neutral.color, '--filament-grey', 0.55); };
  retheme();
  return {
    token, retheme,
    get(color: string | null): Three.MeshStandardMaterial {
      if (!color) return neutral;
      let m = byColor.get(color);
      if (!m) {
        m = make();
        const hsl = m.color.set(color).getHSL({ h: 0, s: 0, l: 0 });
        m.color.setHSL(hsl.h, hsl.s, Math.min(Math.max(hsl.l, 0.14), 0.88));   // lift pure black PLA slightly so facets & shadows read clearly
        byColor.set(color, m);
      }
      return m;
    },
    dispose() { neutral.dispose(); byColor.forEach((m) => m.dispose()); },
  };
}

interface Content { root: Three.Object3D; triangles: number; bodies: number; geometries: Three.BufferGeometry[]; profile3mf?: Embedded3mfProfile }
type Materials = ReturnType<typeof materialsFor>;

function build3mf(T: T3, model: { placed: Placed[]; scale: number; profile3mf?: Embedded3mfProfile }, mats: Materials): Content {
  const root = new T.Group(), geoms = new Map<MeshData, Three.BufferGeometry>(), local = new T.Matrix4();
  let triangles = 0;
  for (const p of model.placed) {
    let g = geoms.get(p.mesh);
    if (!g) {
      g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(p.mesh.pos, 3));
      g.setIndex(new T.BufferAttribute(p.mesh.idx, 1));
      p.mesh.groups.forEach((grp, k) => g!.addGroup(grp.start, grp.count, k));
      geoms.set(p.mesh, g);
    }
    const own = mats.get(p.color);
    const mesh = new T.Mesh(g, p.groupColors.length ? p.groupColors.map((c) => (c ? mats.get(c) : own)) : own);
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldNeedsUpdate = true;
    // 3MF matrices are row-major with row vectors: transpose into three's column-vector convention
    for (const m of p.chain) mesh.matrix.multiply(local.set(m[0], m[3], m[6], m[9], m[1], m[4], m[7], m[10], m[2], m[5], m[8], m[11], 0, 0, 0, 1));
    root.add(mesh);
    triangles += p.mesh.idx.length / 3;
  }
  root.scale.setScalar(model.scale);
  return { root, triangles, bodies: model.placed.length, geometries: [...geoms.values()], profile3mf: model.profile3mf };
}

/** Signed tetrahedron volume in cm³ for meshes up to 2M triangles. */
function computeVolumeCm3(T: T3, root: Three.Object3D, triangles: number): number | undefined {
  if (triangles <= 0 || triangles > 2_000_000) return undefined;
  root.updateMatrixWorld(true);
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), cross = new T.Vector3();
  let totalMm3 = 0;
  root.traverse((obj) => {
    const mesh = obj as Three.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos) return;
    const idx = mesh.geometry.getIndex(), mw = mesh.matrixWorld;
    let meshVol = 0;
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mw);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mw);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mw);
      cross.crossVectors(b, c);
      meshVol += a.dot(cross) / 6;
    }
    totalMm3 += Math.abs(meshVol);
  });
  const cm3 = totalMm3 / 1000;
  if (!Number.isFinite(cm3) || cm3 <= 0) return undefined;
  return cm3 >= 10 ? Math.round(cm3 * 10) / 10 : Math.round(cm3 * 100) / 100;
}

async function loadContent(T: T3, kind: Kind, buf: ArrayBuffer, mats: Materials, signal: AbortSignal): Promise<Content> {
  if (kind === '3mf') {
    const zip = (await import('three/examples/jsm/libs/fflate.module.js')) as unknown as Zip;
    return build3mf(T, await read3mf(zip, new Uint8Array(buf), signal), mats);
  }
  const root = new T.Group(), geometries: Three.BufferGeometry[] = [];
  let triangles = 0;
  const add = (g: Three.BufferGeometry) => {
    g.deleteAttribute('normal');   // flat shading derives its own; drop the copy
    geometries.push(g);
    triangles += (g.index ? g.index.count : g.getAttribute('position')?.count ?? 0) / 3;
    root.add(new T.Mesh(g, mats.get(null)));
  };
  if (kind === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    add(new STLLoader().parse(buf));
  } else {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    new OBJLoader().parse(new TextDecoder().decode(buf)).traverse((o) => {
      const m = o as Three.Mesh;
      if (!m.isMesh) return;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      add(m.geometry);
    });
  }
  return { root, triangles: Math.round(triangles), bodies: geometries.length, geometries };
}

/** Print-bed style millimetre grid on the ground plane, sized to the model. */
function makeGrid(T: T3, span: number) {
  let step = 10;
  while ((span * 1.3) / step > 160) step *= 5;
  const major = step * 5, half = Math.max(major, Math.ceil((span * 0.65 + step) / major) * major);
  const minor: number[] = [], strong: number[] = [];
  for (let k = -half; k <= half; k += step) (k % major === 0 ? strong : minor).push(k, -half, 0, k, half, 0, -half, k, 0, half, k, 0);
  const line = (pts: number[]) => {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    return new T.LineSegments(g, new T.LineBasicMaterial({ transparent: true, depthWrite: false }));
  };
  const a = line(minor), b = line(strong), group = new T.Group();
  group.add(a, b);
  return { group, minor: a, major: b, dispose() { for (const l of [a, b]) { l.geometry.dispose(); l.material.dispose(); } } };
}

/** The live view: renderer, camera, controls and observers on one canvas inside `host`. Renders only on change. */
function createView(T: T3, Controls: typeof import('three/examples/jsm/controls/OrbitControls.js').OrbitControls, host: HTMLElement, content: Content, mats: Materials) {
  // rest the model on the ground plane, centred over the origin (Z up, as in a slicer)
  const box = new T.Box3().setFromObject(content.root, true);
  if (box.isEmpty()) throw new Error('model has no geometry');
  const size = box.getSize(new T.Vector3()), mid = box.getCenter(new T.Vector3());
  content.root.position.set(-mid.x, -mid.y, -box.min.z);
  const center = new T.Vector3(0, 0, size.z / 2), radius = Math.max(size.length() / 2, 1e-3);

  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '3D model');
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });   // throws when WebGL is unavailable

  const scene = new T.Scene(), camera = new T.PerspectiveCamera(32, 1, radius * 0.02, radius * 80);
  camera.up.set(0, 0, 1);
  const hemi = new T.HemisphereLight();
  hemi.position.set(0, 0, 1);
  hemi.groundColor.setScalar(0.36);
  hemi.intensity = 1.35;
  const key = new T.DirectionalLight(), fill = new T.DirectionalLight(), rim = new T.DirectionalLight();   // travel with the camera, so every side + rim reads
  key.intensity = 1.65; key.position.set(-0.7, 1, 0.6); key.target.position.set(0, 0, -1);
  fill.intensity = 0.55; fill.position.set(1, -0.2, 0.4); fill.target.position.set(0, 0, -1);
  rim.intensity = 1.05; rim.position.set(0.4, 1.15, -0.95); rim.target.position.set(0, 0, -1);
  camera.add(key, key.target, fill, fill.target, rim, rim.target);
  const grid = makeGrid(T, Math.max(size.x, size.y));
  grid.group.position.z = -radius * 0.002;
  scene.add(camera, hemi, grid.group, content.root);
  const theme = () => {
    mats.retheme();
    mats.token(grid.minor.material.color, '--grid-line', 0.5);
    mats.token(grid.major.material.color, '--grid-line-major', 0.4);
  };
  theme();

  let frame = 0, moved = false, disposed = false;
  const draw = () => { frame = 0; if (!disposed) renderer.render(scene, camera); };
  const invalidate = () => { if (!frame && !disposed) frame = requestAnimationFrame(draw); };

  const controls = new Controls(camera, canvas);
  controls.zoomToCursor = true;
  controls.minDistance = radius * 0.15;
  controls.maxDistance = radius * 14;
  controls.addEventListener('change', invalidate);
  controls.addEventListener('start', () => { moved = true; });
  const view = new T.Vector3(0.72, -1, 0.62).normalize();   // three-quarter view from the front right, slightly above
  const right = new T.Vector3(0, 0, 1).cross(view).normalize(), up = view.clone().cross(right), q = new T.Vector3();
  const fit = () => {
    // the nearest distance along `view` at which all eight corners of the bounding box are inside the frame
    const tv = Math.tan(T.MathUtils.degToRad(camera.fov) / 2), th = tv * camera.aspect;
    let dist = 0;
    for (let k = 0; k < 8; k++) {
      q.set(k & 1 ? size.x : -size.x, k & 2 ? size.y : -size.y, k & 4 ? size.z : -size.z).multiplyScalar(0.5);
      dist = Math.max(dist, q.dot(view) + Math.max(Math.abs(q.dot(right)) / th, Math.abs(q.dot(up)) / tv) * 1.12);
    }
    camera.position.copy(center).addScaledVector(view, Math.min(Math.max(dist, controls.minDistance), controls.maxDistance));
    controls.target.copy(center);
    controls.update();
    invalidate();
  };
  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!moved) fit();
    cancelAnimationFrame(frame);
    draw();   // in the same frame as the layout change, so the canvas never shows stretched
  };
  const onReset = () => { moved = false; fit(); };
  const onLost = (e: Event) => e.preventDefault();
  canvas.addEventListener('dblclick', onReset);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', invalidate);
  const sizes = new ResizeObserver(resize);
  sizes.observe(host);
  const onTheme = () => { theme(); invalidate(); };
  const themes = new MutationObserver(onTheme);
  const mediaHost = host.closest('.media');
  for (const el of [document.documentElement, document.body, ...(mediaHost ? [mediaHost] : [])]) {
    themes.observe(el, { attributes: true, attributeFilter: ['data-theme', 'data-stage', 'class'] });
  }
  const scheme = window.matchMedia('(prefers-color-scheme: dark)');
  scheme.addEventListener('change', onTheme);
  window.addEventListener('resize', resize);   // also catches a move to a display with another pixel ratio

  host.appendChild(canvas);
  resize();

  const round = (n: number) => Math.round(n * 100) / 100;
  const volumeCm3 = computeVolumeCm3(T, content.root, content.triangles);
  const isDarkModel = content.profile3mf?.filaments?.length ? areColorsDark(content.profile3mf.filaments.map((f) => f.hex)) : false;
  return {
    stats: {
      size: [round(size.x), round(size.y), round(size.z)],
      triangles: content.triangles,
      bodies: content.bodies,
      volumeCm3,
      profile3mf: content.profile3mf,
      isDarkModel,
    } as ModelStats,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      sizes.disconnect();
      themes.disconnect();
      scheme.removeEventListener('change', onTheme);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('dblclick', onReset);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', invalidate);
      controls.dispose();
      grid.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

async function fetchBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length')) > MAX_FILE_BYTES) throw new Error('file is too large to preview');
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_FILE_BYTES) throw new Error('file is too large to preview');
  return buf;
}

/** `.model-viewer`: the part's real geometry (STL, 3MF, OBJ), every object in the file, on a print-bed grid. Drag orbits,
    wheel/pinch zooms, right- or shift-drag pans, double-click resets. `fallback` (the flat picture) shows while the
    model loads, and stays when the format is unsupported, the file is too large, loading fails or there is no WebGL.
    three.js and the loaders are fetched on first use, in their own chunk. */
export function ModelViewer({ url, format, fallback, onStats, className }: {
  url: string; format: 'stl' | '3mf' | 'obj' | string; fallback?: ReactNode; onStats?: (s: ModelStats) => void; className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const report = useRef(onStats);
  report.current = onStats;
  const kind: Kind | null = format === 'stl' || format === '3mf' || format === 'obj' ? format : null;
  const key = `${format}\n${url}`;
  const [done, setDone] = useState<{ key: string; ok: boolean } | null>(null);
  const state = !kind ? 'failed' : done?.key !== key ? 'loading' : done.ok ? 'ready' : 'failed';

  useEffect(() => {
    const el = host.current;
    if (!kind || !el) return;
    const ac = new AbortController();
    let cleanup = () => {};
    (async () => {
      const [T, { OrbitControls }, buf] = await Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js'), fetchBytes(url, ac.signal)]);
      const mats = materialsFor(T, el);
      let content: Content | undefined, view: ReturnType<typeof createView> | undefined;
      const dispose = () => { view?.dispose(); content?.geometries.forEach((g) => g.dispose()); mats.dispose(); };
      try {
        content = await loadContent(T, kind, buf, mats, ac.signal);
        if (ac.signal.aborted) throw ac.signal.reason;
        view = createView(T, OrbitControls, el, content, mats);
      } catch (err) { dispose(); throw err; }
      cleanup = dispose;
      setDone({ key, ok: true });
      report.current?.(view.stats);
    })().catch((err: unknown) => {
      if (ac.signal.aborted) return;
      console.warn('[ModelViewer] showing the fallback:', err);
      setDone({ key, ok: false });
    });
    return () => { ac.abort(); cleanup(); };
  }, [kind, url, key]);

  return (
    <div ref={host} className={cx('model-viewer', state === 'ready' && 'ready', className)}>
      {state !== 'ready' && fallback}
      {state === 'loading' && <span className="mv-loading">Loading model…</span>}
    </div>
  );
}
