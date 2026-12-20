/* Isometric part thumbnails: the port of mockups/shell.js Orca2.thumbSVG. A shape is a list of primitives in
   millimetres, z up (box, cyl, prism, cone, hole decal); it projects to sorted, shaded polygons.
   Face colours are derived from the filament colour, which is data, so they travel as SVG fill attributes. */
import { ring, shapes } from '../data/sample/shapes.js';
import type { ShapeDef, ShapeName } from '../data/types';

type Pt = [number, number];
interface Prism { k: 'prism'; pts: Pt[]; z: number; h: number; inner?: boolean; lid?: boolean; round?: boolean }
interface Cone { k: 'cone'; x: number; y: number; z: number; r0: number; r1: number; h: number }
interface Hole { k: 'hole'; x: number; y: number; z: number; r: number; axis?: 'x' | 'y' | 'z' }
type Prim = Prism | Cone | Hole;

export interface IsoFace { points: string; fill: string; edge: 'line' | 'self' | 'none' }
export interface IsoRender { w: number; h: number; faces: IsoFace[]; shadow: { cx: number; cy: number; rx: number; ry: number }; edge: string }

export function shapeDef(shape: ShapeName | ShapeDef | undefined): ShapeDef {
  return typeof shape === 'object' && shape ? shape : shapes[shape ?? ''] ?? shapes.bracket;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- primitives are loosely shaped mockup data */
function expand(prims: any[]): Prim[] {
  return prims.map((p): Prim => {
    if (p.k === 'box') return { k: 'prism', pts: [[p.x, p.y], [p.x + p.w, p.y], [p.x + p.w, p.y + p.d], [p.x, p.y + p.d]], z: p.z, h: p.h, inner: p.inner, lid: p.lid };
    if (p.k === 'cyl') return { k: 'prism', pts: ring(p.x, p.y, p.r, p.n || 32), z: p.z, h: p.h, round: true };
    return p;
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function hexToRgb(h: string): number[] {
  const m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(h); if (m) return [+m[1], +m[2], +m[3]];
  let s = h.replace('#', ''); if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  const n = parseInt(s, 16); if (isNaN(n)) return [120, 128, 136];
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
function shade(hex: string, f: number): string {
  const c = hexToRgb(hex).map((v) => (f >= 1 ? v + (255 - v) * (f - 1) : v * f));
  return 'rgb(' + c.map((v) => Math.max(0, Math.min(255, Math.round(v)))).join(',') + ')';
}

const COS30 = 0.8660254, SIN30 = 0.5;
const proj = (x: number, y: number, z: number): Pt => [(x - y) * COS30, (x + y) * SIN30 - z];

export function renderIso(shape: ShapeName | ShapeDef | undefined, opts: { color?: string; size?: [number, number]; pad?: number; rotate?: number } = {}): IsoRender {
  const color = opts.color || '#2a7f8f';
  const prims = expand(shapeDef(shape).prims);
  const rot = opts.rotate || 0;
  const R = (x: number, y: number): Pt => { for (let i = 0; i < rot; i++) { const t = x; x = -y; y = t; } return [x, y]; };
  const faces: Array<{ pts: Pt[]; fill: string; key: number; edge: IsoFace['edge'] }> = [];
  let minU = 1e9, maxU = -1e9, minV = 1e9, maxV = -1e9;
  const grow = (p: Pt) => { minU = Math.min(minU, p[0]); maxU = Math.max(maxU, p[0]); minV = Math.min(minV, p[1]); maxV = Math.max(maxV, p[1]); return p; };
  const P2 = (x: number, y: number, z: number) => { const r = R(x, y); return grow(proj(r[0], r[1], z)); };

  for (const p of prims) {
    if (p.k === 'prism') {
      const pts = p.pts.map((q) => R(q[0], q[1]));
      let area = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
      if (area < 0) pts.reverse();
      let cx = 0, cy = 0; pts.forEach((q) => { cx += q[0]; cy += q[1]; }); cx /= pts.length; cy /= pts.length;
      const base = p.inner ? shade(color, 0.55) : p.lid ? shade(color, 1.08) : color;
      const zTop = p.z + p.h;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        let nx = b[1] - a[1], ny = -(b[0] - a[0]);
        if (nx + ny <= 0) continue;
        const len = Math.hypot(nx, ny) || 1; nx /= len; ny /= len;
        const quad: Pt[] = [grow(proj(a[0], a[1], p.z)), grow(proj(b[0], b[1], p.z)), grow(proj(b[0], b[1], zTop)), grow(proj(a[0], a[1], zTop))];
        faces.push({ pts: quad, fill: shade(base, 0.62 + 0.26 * nx), key: (a[0] + b[0]) / 2 + (a[1] + b[1]) / 2 + p.z * 0.01 - 0.001, edge: p.round ? 'self' : 'line' });
      }
      faces.push({ pts: pts.map((q) => grow(proj(q[0], q[1], zTop))), fill: shade(base, 1), key: cx + cy + zTop * 0.01 + 0.002, edge: 'line' });
    } else if (p.k === 'cone') {
      const n = 36, c = R(p.x, p.y);
      const top = ring(c[0], c[1], p.r1, n), bot = ring(c[0], c[1], p.r0, n);
      for (let j = 0; j < n; j++) {
        const a2 = bot[j], b2 = bot[(j + 1) % n], a3 = top[j], b3 = top[(j + 1) % n];
        let mx = (a2[0] + b2[0]) / 2 - c[0], my = (a2[1] + b2[1]) / 2 - c[1];
        const ln = Math.hypot(mx, my) || 1; mx /= ln; my /= ln;
        if (mx + my <= -0.05) continue;
        // ring() already returns rotated-space points, matching the mockup (which re-rotates them through P2)
        faces.push({ pts: [P2(a2[0], a2[1], p.z), P2(b2[0], b2[1], p.z), P2(b3[0], b3[1], p.z + p.h), P2(a3[0], a3[1], p.z + p.h)],
          fill: shade(color, 0.6 + 0.3 * mx), key: (a2[0] + b2[0]) / 2 + (a2[1] + b2[1]) / 2 + p.z * 0.01, edge: 'self' });
      }
      faces.push({ pts: top.map((q) => P2(q[0], q[1], p.z + p.h)), fill: shade(color, 1), key: c[0] + c[1] + (p.z + p.h) * 0.01 + 0.002, edge: 'line' });
    } else {
      const hc = R(p.x, p.y), ax = p.axis || 'z', hp: Pt[] = [];
      for (let m = 0; m < 24; m++) {
        const t = m / 24 * Math.PI * 2;
        if (ax === 'z') hp.push(P2(hc[0] + p.r * Math.cos(t), hc[1] + p.r * Math.sin(t), p.z));
        else if (ax === 'x') hp.push(P2(hc[0], hc[1] + p.r * Math.cos(t), p.z + p.r * Math.sin(t)));
        else hp.push(P2(hc[0] + p.r * Math.cos(t), hc[1], p.z + p.r * Math.sin(t)));
      }
      faces.push({ pts: hp, fill: shade(color, 0.38), key: hc[0] + hc[1] + p.z * 0.01 + 0.5, edge: 'none' });
    }
  }
  faces.sort((a, b) => a.key - b.key);

  const W = opts.size?.[0] ?? 240, H = opts.size?.[1] ?? 180, pad = opts.pad ?? 0.14;
  const bw = maxU - minU || 1, bh = maxV - minV || 1;
  const s = Math.min(W * (1 - pad * 2) / bw, H * (1 - pad * 2) / bh);
  const ox = W / 2 - (minU + bw / 2) * s, oy = H / 2 - (minV + bh / 2) * s;
  const fmt = (p: Pt) => (ox + p[0] * s).toFixed(1) + ',' + (oy + p[1] * s).toFixed(1);
  const gy = oy + maxV * s;
  return {
    w: W, h: H, edge: shade(color, 0.45),
    shadow: { cx: W / 2, cy: gy + 4, rx: bw * s * 0.5, ry: Math.max(4, bw * s * 0.07) },
    faces: faces.map((f) => ({ points: f.pts.map(fmt).join(' '), fill: f.fill, edge: f.edge })),
  };
}

/** Markup string of the same render, for code that composes SVG strings (sample photo renders). */
export function isoSVG(shape: ShapeName | ShapeDef | undefined, opts: { color?: string; size?: [number, number]; pad?: number; rotate?: number } = {}): string {
  const r = renderIso(shape, opts);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r.w} ${r.h}" preserveAspectRatio="xMidYMid meet">` +
    `<ellipse cx="${r.shadow.cx.toFixed(1)}" cy="${r.shadow.cy.toFixed(1)}" rx="${r.shadow.rx.toFixed(1)}" ry="${r.shadow.ry.toFixed(1)}" fill="rgba(0,0,0,.16)"/>` +
    r.faces.map((f) => `<polygon points="${f.points}" fill="${f.fill}"` + (f.edge === 'none' ? '' : f.edge === 'self' ? ` stroke="${f.fill}" stroke-width=".6"` :
      ` stroke="${r.edge}" stroke-width=".7" stroke-linejoin="round" stroke-opacity=".55"`) + '/>').join('') + '</svg>';
}
