// Screenshots of the screens as Orca shows them (host mode: a simulated window.orca bridge + the plugin's boot URL),
// to check that nothing but the screen renders inside a native Orca tab.
//   npm run build && node tools/shots-host.mjs [outDir=web/_shots]
// Writes host-{library,journal,inspector-part,inspector-print}-{light,dark}.png at 1440×900 and fails if any
// dev-harness chrome (.o2-window, .o2-titlebar, .o2-tabs, .o2-statusbar) is present.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../web');
const out = resolve(process.argv[2] || resolve(web, '_shots'));
mkdirSync(out, { recursive: true });
const port = 4318;
const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' });
const url = `http://127.0.0.1:${port}/`;
for (let i = 0; i < 50; i++) { try { await fetch(url); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }

// what PluginPages.cpp injects; the plugin answers hello with the session (no orca2d here → sample data)
const fakeHost = () => {
  const cbs = [];
  window.orca = {
    postMessage(m) { (window.__sent ||= []).push(m); if (m && m.kind === 'hello') setTimeout(() => cbs.forEach((f) => f({ kind: 'session', data: { orca2dUrl: location.origin, token: 't', nonce: 'n', capabilities: { openInSlicer: false, presetWrite: false, designTab: false, selectTab: false } } })), 10); },
    onMessage(f) { cbs.push(f); },
  };
};

const browser = await chromium.launch();
const errors = [];
const noChrome = async (p, label) => {
  const n = await p.locator('.o2-window, .o2-titlebar, .o2-tabs, .o2-statusbar, .o2-lights').count();
  if (n) errors.push(`${label}: ${n} dev-harness chrome element(s) rendered in host mode`);
};
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
    await ctx.addInitScript(fakeHost);
    await ctx.addInitScript((t) => { try { localStorage.setItem('orca2.theme', t); } catch (e) {} }, theme);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`${theme}: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(m.text())) errors.push(`${theme}: ${m.text()}`); });
    const shot = (name) => p.screenshot({ path: resolve(out, `host-${name}-${theme}.png`) });

    await p.goto(url + '#page=library&token=t');
    await p.waitForSelector('.o2-host .part-card');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(400);
    await noChrome(p, `${theme} library`);
    await shot('library');

    await p.locator('.part-card').first().click();
    await p.waitForSelector('.insp');
    await p.waitForTimeout(900);
    await noChrome(p, `${theme} inspector`);
    await shot('inspector-part');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);

    await p.goto(url + '#page=journal&token=t');
    await p.reload();
    await p.waitForSelector('.o2-host .o2-journal');
    await p.waitForTimeout(500);
    await noChrome(p, `${theme} journal`);
    await shot('journal');
    const row = p.locator('.o2-journal .entry[data-id] .what').first();
    if (await row.count()) {
      await row.click();
      await p.waitForSelector('.insp', { timeout: 3000 }).catch(() => errors.push(`${theme}: journal row did not open the inspector`));
      await p.waitForTimeout(900);
      await shot('inspector-print');
    } else errors.push(`${theme}: no journal row found`);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
console.log('host shots →', out);
