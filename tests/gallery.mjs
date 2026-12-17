// Close-up review of every obstacle pattern: flies each one with the autopilot (frame-stepped) and
// saves contact sheets.   node tests/gallery.mjs <outDir> [url] [pattern,pattern,...]
import { chromium, devices } from 'playwright';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'shots/gallery';
const url = process.argv[3] || 'http://localhost:5173/';
const ALL = ['tower', 'twoTowers', 'skyline', 'billboard', 'billboardTall', 'masts', 'droneDiagonal', 'heliHover', 'birds', 'storm',
  'heliPatrol', 'blimp', 'crane', 'cornerSqueeze', 'droneBobs', 'window'];
const names = process.argv[4] ? process.argv[4].split(',') : ALL;
const AT = (process.argv[5] || '34,15,7').split(',').map(Number); // metres to the first obstacle when each shot is taken
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url + (url.includes('?') ? '&' : '?') + 'debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 30000 });
await page.evaluate(() => { window.__jf.manual(true); window.__jf.game.setMode('endless'); });

const tiles = [];
for (const name of names) {
  await page.evaluate((n) => {
    const j = window.__jf;
    j.only([n]);
    j.seed(777);
    j.game.startRun();
    j.bot({ react: 0.1, stepT: 0.14 }, true);
  }, name);
  for (const at of AT) {
    const ok = await page.evaluate((at) => {
      const j = window.__jf, w = j.game.world;
      let guard = 0;
      const first = () => {
        let best = 1e9;
        for (const o of w.obs) { const g = o.d - o.hz - w.dist; if (g > -2 && g < best) best = g; }
        return best;
      };
      while (j.game.state === 'playing' && guard++ < 4000) {
        if (w.dist > 120 && first() <= at) break;
        j.tick(1 / 60);
      }
      return j.game.state;
    }, at);
    const buf = await page.screenshot();
    tiles.push({ name: `${name}@${at}m ${ok}`, buf });
  }
}
await page.evaluate(() => window.__jf.only(null));

// contact sheets, four tiles each
for (let i = 0; i < tiles.length; i += 4) {
  const group = tiles.slice(i, i + 4);
  const sheet = sharp({ create: { width: 390 * group.length, height: 844, channels: 3, background: '#000' } });
  const comp = group.map((t, k) => ({ input: t.buf, left: 390 * k, top: 0 }));
  const f = path.join(outDir, `sheet-${String(i / 4).padStart(2, '0')}.png`);
  await sheet.composite(comp).png().toFile(f);
  console.log(f, '=>', group.map((t) => t.name).join(' | '));
}
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
