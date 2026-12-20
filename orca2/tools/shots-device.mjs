// Screenshots of the Devices screen next to the approved mockup (mockups/device-claude/index.html), same sizes.
//   npm run dev -w web   (another terminal), then:  node tools/shots-device.mjs [baseUrl=http://127.0.0.1:5174/] [sizes=1440x900,1920x1080,2552x1249]
// The app runs full-bleed (host frame via #page=device) on the sample printers (?fleet=N); the mockup's own top bar is
// hidden so both fill the same viewport. Writes web/_shots/device-{state}-{w}x{h}[-light].png and device-mock-….png,
// and prints any element in the screen that clips its content (overflow hidden + content larger than the box).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../web/_shots');
mkdirSync(out, { recursive: true });
const base = process.argv[2] || 'http://127.0.0.1:5174/';
const sizes = (process.argv[3] || '1440x900,1920x1080,2552x1249').split(',').map((s) => s.split('x').map(Number));
const mock = pathToFileURL(resolve(here, '../mockups/device-claude/index.html')).href;
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;

const STATES = [
  { name: 'fleet2', fleet: 2 }, { name: 'fleet3', fleet: 3 }, { name: 'fleet4', fleet: 4 }, { name: 'fleet6', fleet: 6 },
  { name: 'printing', fleet: 3, open: true }, { name: 'paused', fleet: 3, open: true, pause: true },
  { name: 'calib', fleet: 3, open: true, modal: 'calib' }, { name: 'settings', fleet: 3, open: true, modal: 'settings' },
];

const clipping = () => {
  const root = document.querySelector('.o2-device');
  if (!root) return ['no .o2-device'];
  const bad = [];
  for (const el of root.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (el.closest('svg') || el.matches('.truncate, .truncate *, img, video, .thumb, .dv-cam, .dv-prints, .dv-fgrid, .dv-rail, .sub')) continue;
    if (cs.textOverflow === 'ellipsis') continue;
    const hid = cs.overflowX === 'hidden' || cs.overflowY === 'hidden' || cs.overflow === 'hidden';
    if (hid && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) bad.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} ${el.scrollWidth}x${el.scrollHeight} > ${el.clientWidth}x${el.clientHeight}`);
  }
  // anything poking out of the viewport sideways
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${innerWidth}`);
  return bad;
};

const browser = await chromium.launch();
try {
  for (const [w, h] of sizes) {
    for (const theme of ['dark', 'light']) {
      for (const st of STATES) {
        if (theme === 'light' && !(w === 1440 && (st.name === 'printing' || st.name === 'fleet3'))) continue;
        if (only && !only.includes(st.name)) continue;
        const tag = `${st.name}-${w}x${h}${theme === 'light' ? '-light' : ''}`;
        // ---- app
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme });
        await ctx.addInitScript((t) => { try { localStorage.setItem('orca2.theme', t); } catch { /* */ } }, theme);
        const p = await ctx.newPage();
        const errs = [];
        p.on('pageerror', (e) => errs.push(e.message));
        await p.goto(`${base}?fleet=${st.fleet}#page=device&token=t`);
        await p.waitForSelector('.o2-device .dv-fpane, .o2-device .dv-body');
        await p.evaluate(() => document.fonts.ready);
        if (st.open) { await p.locator('.dv-fpane').first().click(); await p.waitForSelector('.dv-body .dv-th'); }
        if (st.pause) { await p.getByRole('button', { name: 'Pause' }).first().click(); await p.waitForSelector('.dv-job .progress.warn'); }
        if (st.modal === 'calib') { await p.getByRole('button', { name: 'Calibration' }).click(); await p.waitForSelector('.dv-calib .dv-mesh'); }
        if (st.modal === 'settings') { await p.getByRole('button', { name: 'Settings' }).click(); await p.waitForSelector('.dv-settings'); }
        await p.waitForTimeout(700);
        await p.mouse.move(1, h - 1);
        await p.screenshot({ path: resolve(out, `device-${tag}.png`) });
        const bad = await p.evaluate(clipping);
        if (bad.length || errs.length) console.log(`app ${tag}:`, [...errs, ...bad].join('\n   '));
        await ctx.close();
        // ---- mockup
        const m = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
        await m.goto(mock);
        await m.addStyleTag({ content: '.mock{display:none!important}' });
        await m.evaluate(({ st, theme }) => {
          /* global state, render, openPrinter, cur, set */
          state.theme = theme; state.fleetN = st.fleet; state.view = 'list'; render();
          if (st.open) openPrinter('u1');
          if (st.pause) { cur().paused = true; render(); }
          if (st.modal) set('modal', st.modal);
          window.dispatchEvent(new Event('resize'));
        }, { st, theme });
        await m.evaluate(() => document.fonts.ready);
        await m.waitForTimeout(500);
        await m.screenshot({ path: resolve(out, `device-mock-${tag}.png`) });
        await m.context().close();
        console.log('shot', tag);
      }
    }
  }
} finally {
  await browser.close();
}
