// Dev tool: a strip of consecutive frames, to judge how the game reads in motion.
//   node tests/strip.mjs <out.png> [url] [startDist] [frames] [everyNth] [seed]
import { chromium, devices } from 'playwright';
import sharp from 'sharp';
const out = process.argv[2] || 'shots/strip.png';
const url = process.argv[3] || 'http://localhost:5173/';
const startDist = Number(process.argv[4] || 2800);
const frames = Number(process.argv[5] || 8);
const every = Number(process.argv[6] || 6);
const seed = Number(process.argv[7] || 20261217);
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })).newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
await page.evaluate(([seed, startDist]) => {
  const j = window.__jf, g = j.game;
  j.manual(true); j.seed(seed); g.setMode('endless'); g.startRun();
  j.bot({ followCoins: true, react: 0.2, stepT: 0.16 }, false);
  let n = 0;
  while (g.world.dist < startDist && g.state === 'playing' && n++ < 40000) j.tick(1 / 60);
}, [seed, startDist]);
const tiles = [];
for (let i = 0; i < frames; i++) {
  await page.evaluate((n) => window.__jf.tick(1 / 60, n), every);
  tiles.push(await page.screenshot({ type: 'png' }));
}
const cols = Math.min(frames, 4), rows = Math.ceil(frames / cols);
await sharp({ create: { width: cols * 390, height: rows * 844, channels: 3, background: '#000' } })
  .composite(tiles.map((t, i) => ({ input: t, left: (i % cols) * 390, top: Math.floor(i / cols) * 844 }))).png().toFile(out);
console.log('wrote', out, JSON.stringify(await page.evaluate(() => window.__jf.info())));
await browser.close();
