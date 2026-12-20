// Screenshots of the /design gallery (web/dist served from 127.0.0.1, as orca2d will serve it).
//   npm run build && node tools/shots-gallery.mjs [outDir=web/_shots]
// Full gallery (both theme columns) with the root in light and in dark, plus the shell with the inspector open.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../web');
const out = resolve(process.argv[2] || resolve(web, '_shots'));
mkdirSync(out, { recursive: true });
const port = 4317;
const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' });
const url = `http://127.0.0.1:${port}/`;
for (let i = 0; i < 50; i++) { try { await fetch(url); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }

const browser = await chromium.launch();
const errors = [];
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
    await ctx.addInitScript((t) => { try { localStorage.setItem('orca2.theme', t); } catch (e) {} }, theme);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`${theme}: ${e.message}`));
    // orca2d is not running here: the app's /health probe failing is expected (mock bridge)
    p.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('ERR_CONNECTION_REFUSED')) errors.push(`${theme}: ${m.text()}`); });
    await p.goto(url + '#/design');
    await p.waitForSelector('.gallery-theme');
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: resolve(out, `gallery-${theme}.png`), fullPage: true });
    await p.click('[data-open-inspector]');
    await p.waitForTimeout(900);
    await p.locator('.gallery-shell').screenshot({ path: resolve(out, `inspector-${theme}.png`) });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);
    if (await p.locator('.insp').count()) errors.push(`${theme}: inspector did not unmount after Escape`);
    await p.goto(url + '#/tab/library');
    await p.waitForSelector('.o2-window');
    await p.screenshot({ path: resolve(out, `app-${theme}.png`) });
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
console.log('shots →', out);
