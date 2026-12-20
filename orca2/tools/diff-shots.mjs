// Pixel-diff two screenshot folders: node tools/diff-shots.mjs <before> <after> [diffOut]
// Prints the share of changed pixels per file and writes a diff image for any file that differs.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const [a, b, d = resolve(b || '.', '../diff')] = process.argv.slice(2);
if (!a || !b) { console.error('usage: diff-shots <before> <after> [diffOut]'); process.exit(2); }
mkdirSync(d, { recursive: true });
let worst = 0;
for (const f of readdirSync(a).filter((x) => x.endsWith('.png'))) {
  if (!existsSync(resolve(b, f))) { console.log(`${f}: missing in after`); worst = 1; continue; }
  const A = PNG.sync.read(readFileSync(resolve(a, f))), B = PNG.sync.read(readFileSync(resolve(b, f)));
  if (A.width !== B.width || A.height !== B.height) { console.log(`${f}: size differs`); worst = 1; continue; }
  const out = new PNG({ width: A.width, height: A.height });
  const n = pixelmatch(A.data, B.data, out.data, A.width, A.height, { threshold: 0.1 });
  const share = n / (A.width * A.height);
  worst = Math.max(worst, share);
  if (n) writeFileSync(resolve(d, f), PNG.sync.write(out));
  console.log(`${f}: ${n} px (${(share * 100).toFixed(3)} %)`);
}
console.log(`worst: ${(worst * 100).toFixed(3)} %`);
