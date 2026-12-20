// DESIGN.md §3.1 contrast audit over design-system/tokens/tokens.json, both themes, against every surface.
//   node tools/contrast-audit.mjs   (exit 1 on any failure)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokens = JSON.parse(fs.readFileSync(path.join(root, 'design-system/tokens/tokens.json'), 'utf8')).color;
const SURFACES = ['bg', 'surface', 'panel', 'panel-2', 'panel-3'];
const RULES = [['fg', 12], ['fg-2', 7], ['fg-3', 4.5], ['accent', 4.5]];
const SOFT = ['accent', 'ok', 'warn', 'danger', 'info', 'muted', 'ai'];

const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => { const h = hex.replace('#', '').slice(0, 6); const n = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); return 0.2126 * lin(n[0]) + 0.7152 * lin(n[1]) + 0.0722 * lin(n[2]); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

let fails = 0;
for (const theme of ['light', 'dark']) {
  const t = tokens[theme], v = (k) => t[k];
  const rows = [];
  for (const [fg, min] of RULES) for (const s of SURFACES) {
    const r = ratio(v(fg), v(s)); if (r < min) { fails++; rows.push(`  FAIL ${fg} on ${s}: ${r.toFixed(2)} < ${min}`); }
  }
  for (const k of SOFT) {
    const fg = v(`${k}-soft-fg`) ?? v(`${k}-fg`), soft = v(`${k}-soft`);
    if (!fg || !soft || /^\{|^var/.test(fg + soft)) continue;
    const r = ratio(fg, soft); if (r < 4.5) { fails++; rows.push(`  FAIL ${k}-fg on ${k}-soft: ${r.toFixed(2)} < 4.5`); }
  }
  const min = Math.min(...SURFACES.map((s) => ratio(v('fg-3'), v(s))));
  console.log(`${theme}: ${rows.length ? 'FAIL' : 'ok'} (lowest fg-3 ${min.toFixed(2)}, fg on panel-3 ${ratio(v('fg'), v('panel-3')).toFixed(2)})`);
  rows.forEach((r) => console.log(r));
}
process.exitCode = fails ? 1 : 0;
