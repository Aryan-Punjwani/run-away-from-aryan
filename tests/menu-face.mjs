// Start screen check: is Aryan's face fully visible between the title and the score boxes?
//   node tests/menu-face.mjs [url] [outDir]
// Measures the face cutout's on-screen box at several phone sizes (after the camera settles, and
// right after the start screen appears), and saves a screenshot of each.
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const out = process.argv[3] || 'shots/menu-face';
fs.mkdirSync(out, { recursive: true });
const SIZES = [[375, 812], [390, 844], [430, 932], [375, 667], [390, 664], [375, 553], [320, 568], [360, 640], [412, 915]];
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
let fails = 0;
for (const [W, H] of SIZES) {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(url + '?debug', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
  const r = await page.evaluate(() => {
    const j = window.__jf;
    j.manual(true);
    const m = (L) => {
      const hd = L.head, t = L.title, b = L.bests;
      return { head: hd, titleBottom: t.y1, bestsTop: b.y0, ok: L.chaserVisible && hd.y0 >= t.y1 - 2 && hd.y1 <= b.y0 + 2 && hd.x0 >= 0 && hd.x1 <= L.W };
    };
    j.tick(1 / 60, 6);
    const first = m(j.layout());
    j.tick(1 / 60, 240);
    for (const a of document.getAnimations()) { try { a.finish(); } catch { /* endless loop animation */ } }
    const settled = m(j.layout());
    return { first, settled };
  });
  await page.screenshot({ path: `${out}/menu-${W}x${H}.png` });
  const s = r.settled;
  if (!s.ok) fails++;
  console.log(`${s.ok ? '✔' : '✘'} ${W}x${H}  face ${s.head.y0}..${s.head.y1} (x ${s.head.x0}..${s.head.x1})  title ends ${s.titleBottom}, score boxes start ${s.bestsTop}  | 0.1 s after load: ${r.first.ok ? 'clear' : 'overlapping'} (${r.first.head.y0}..${r.first.head.y1})`);
  await ctx.close();
}
await browser.close();
console.log(fails ? `${fails} size(s) hide part of the face` : 'face fully visible at every size');
process.exit(fails ? 1 : 0);
