// Ports the locked mockup dataset (mockups/data.js, mockups/journal.data.js) into ES modules for the web app's
// "Sample data" mode (web/src/data/sample/). Only the IIFE wrappers change; the data itself is copied verbatim.
//   node tools/port-sample-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'web/src/data/sample');
const lastLine = (l) => { let i = l.length - 1; while (!l[i].trim()) i--; return i; };
const fail = (m) => { throw new Error(`port-sample-data: ${m} (mockup layout changed; update this script)`); };

const d = fs.readFileSync(path.join(root, 'mockups/data.js'), 'utf8').split('\n');
if (!/^\(function \(\) \{/.test(d[2]) || !/window\.Orca2/.test(d[4])) fail('data.js head');
d[2] = 'export function createSampleData() {';
d[4] = '  var Orca2 = {};';
let i = lastLine(d); if (d[i].trim() !== '})();') fail('data.js tail');
d[i] = '  return Orca2.data;\n}';
d[0] = '/* GENERATED from orca2/mockups/data.js (the locked mockup dataset) — sample data shown while orca2d has no parts.\n   Re-run tools/port-sample-data.mjs after the mockup data changes; do not hand-edit beyond the wrapper. */\n' + d[0];
fs.writeFileSync(path.join(out, 'data.js'), d.join('\n'));

const j = fs.readFileSync(path.join(root, 'mockups/journal.data.js'), 'utf8').split('\n');
const a = j.findIndex((l) => /^\(function \(\) \{/.test(l)), b = j.findIndex((l) => /var O = window\.Orca2/.test(l));
const c = j.findIndex((l) => /var J = O\.journalExtra = \{\};/.test(l));
if (a < 0 || b < 0 || c < 0) fail('journal.data.js head');
j[a] = 'export function extendJournal(O) {';
j[b] = '  var D = O.data, esc = O.esc;';
j[c] = '  var J = {};';
i = lastLine(j); if (j[i].trim() !== '})();') fail('journal.data.js tail');
j[i] = '  return J;\n}';
j[0] = '/* GENERATED from orca2/mockups/journal.data.js — see data.js. */\n' + j[0];
fs.writeFileSync(path.join(out, 'journalExtra.js'), j.join('\n'));
// procedural part shapes (mockups/shell.js, Orca2.shapes) for the isometric thumbnail renderer (web/src/lib/iso.ts)
const sh = fs.readFileSync(path.join(root, 'mockups/shell.js'), 'utf8').split('\n');
const s0 = sh.findIndex((l) => /^  function ring\(/.test(l)), s1 = sh.findIndex((l) => /^  Orca2\.shapes = shapes;/.test(l));
if (s0 < 0 || s1 < 0) fail('shell.js shapes block');
fs.writeFileSync(path.join(out, 'shapes.js'), '/* GENERATED from orca2/mockups/shell.js (procedural part shapes) — see data.js. */\n' +
  sh.slice(s0, s1).join('\n') + '\nexport { shapes, ring };\n');
console.log('ported sample data →', path.relative(root, out));
