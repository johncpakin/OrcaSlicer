// Screenshots of the locked mockups, used to prove that moving tokens into the design system changed nothing.
//   node tools/shots-mockups.mjs <outDir>
// Pages × {light, dark} at 1440×900, plus the Part and Print inspectors. three.js canvases are hidden
// (auto-rotate makes them time-dependent); everything else must be pixel-stable.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mock = resolve(here, '../mockups');
const out = resolve(process.argv[2] || resolve(mock, '_shots/ds'));
mkdirSync(out, { recursive: true });

const pages = ['index', 'journal', 'device', 'prepare', 'preview', 'studio', 'design'];
const inspectors = [
  ['insp-part', 'index', "Orca2.inspector.openPart('p-pipe-bracket')"],
  ['insp-print', 'journal', "Orca2.inspector.openPrint('j-027')"],
];
const browser = await chromium.launch();
for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem('orca2.theme', t); } catch (e) {} }, theme);
  const shoot = async (name, page, js) => {
    const p = await ctx.newPage();
    await p.goto(pathToFileURL(resolve(mock, page + '.html')).href);
    await p.waitForLoadState('networkidle');
    await p.addStyleTag({ content: 'canvas{visibility:hidden!important} *{caret-color:transparent!important}' });
    if (js) { await p.evaluate(js); }
    await p.waitForTimeout(700);
    await p.screenshot({ path: resolve(out, `${name}-1440-${theme}.png`) });
    await p.close();
  };
  for (const pg of pages) await shoot(pg, pg);
  for (const [name, pg, js] of inspectors) await shoot(name, pg, js);
  await ctx.close();
}
await browser.close();
console.log('shots →', out);
