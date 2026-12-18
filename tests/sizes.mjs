// Dev tool: menu, first-run hint and game over at several screen sizes, one sheet per size.
//   node tests/sizes.mjs [url] [outDir]
import fs from 'node:fs';
import { chromium, devices } from 'playwright';
import sharp from 'sharp';
const url = process.argv[2] || 'http://localhost:5173/';
const outDir = process.argv[3] || 'shots/sizes';
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sizes = (process.argv[4] ? process.argv[4].split(',').map((s) => s.split('x').map(Number)) : [[390, 664], [375, 553], [360, 640], [430, 932], [768, 1024], [320, 568]]);
for (const [w, h] of sizes) {
  const page = await (await browser.newContext({ ...devices['iPhone 14'], viewport: { width: w, height: h }, deviceScaleFactor: 1 })).newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(url + '?debug', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
  await page.waitForTimeout(700);
  const a = await page.screenshot();
  await page.evaluate(() => { const j = window.__jf; j.manual(true); j.seed(5); j.game.startRun(); j.tick(1 / 60, 50); });
  await page.waitForTimeout(500);
  const b = await page.screenshot();
  await page.evaluate(() => { const j = window.__jf; j.game.pause(); });
  await page.waitForTimeout(300);
  const p = await page.screenshot();
  await page.evaluate(() => { const j = window.__jf, g = j.game; g.resume(); j.tick(1 / 60, 100); j.bot({}, false); let n = 0; while (g.world.dist < 500 && n++ < 3000) j.tick(1 / 60); j.bot(null); n = 0; while (g.state === 'playing' && n++ < 3000) j.tick(1 / 60); j.tick(1 / 60, 110); });
  await page.waitForTimeout(1300);
  await page.evaluate(() => window.__jf.tick(1 / 60, 50));
  const c = await page.screenshot();
  await sharp({ create: { width: w * 4 + 12, height: h, channels: 3, background: '#111' } })
    .composite([a, b, p, c].map((s, i) => ({ input: s, left: i * (w + 4), top: 0 }))).png().toFile(`${outDir}/${w}x${h}.png`);
  console.log('wrote', `${outDir}/${w}x${h}.png`);
  await page.context().close();
}
await browser.close();
