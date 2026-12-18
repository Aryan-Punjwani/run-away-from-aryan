// Screenshots of the key moments on a (live) site at phone size, with measurements.
//   node tests/live-check.mjs <url> <outDir> [WxH]
// 01 start screen (plain URL, no test hooks) · 02 first 3 s of a run · 03 a stumble · 04 game over · 05 share card
import fs from 'node:fs';
import { chromium, devices } from 'playwright';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const out = process.argv[3] || 'shots/live-check';
const [W, H] = (process.argv[4] || '390x844').split('x').map(Number);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices['iPhone 14'], viewport: { width: W, height: H }, deviceScaleFactor: 3 });
const log = [];
const note = (s) => { console.log(s); log.push(s); };

// 01: what a visitor sees, no test hooks at all
{
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('#menu:not(.hidden)');
  await page.waitForTimeout(2500);
  const m = await page.evaluate(() => ({
    title: document.title, logo: document.querySelector('#title').innerText.replace(/\s+/g, ' '),
    best: document.querySelector('#aryan-best').textContent, note: document.querySelector('#aryan-note').textContent,
    noteShown: !document.querySelector('#aryan-note').classList.contains('hidden'), start: document.querySelector('#start-text').textContent,
  }));
  await page.screenshot({ path: `${out}/01-start-screen.png` });
  note(`01 start screen: ${JSON.stringify(m)} errors=${errors.length}`);
  await page.close();
}

const page = await ctx.newPage();
page.on('pageerror', (e) => note('[pageerror] ' + e.message));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
const L = () => page.evaluate(() => { const L = window.__jf.layout(); return { head: L.head, chaser: L.chaser, player: L.player, vis: L.chaserVisible, H: L.H, W: L.W, gap: L.gap }; });
const onScreen = (l) => l.vis && l.head.y0 >= 0 && l.head.y1 <= l.H && l.head.x0 >= 0 && l.head.x1 <= l.W;

// 02: a real tap on SWIPE TO START, then the first 3 seconds in real time
await page.locator('#btn-start').tap({ force: true }); // it pulses, so it is never "stable"
for (const s of [1, 2, 3]) {
  await page.waitForTimeout(1000);
  const l = await L();
  await page.screenshot({ path: `${out}/02-run-${s}s.png` });
  note(`02 run ${s}s: Aryan fully on screen=${onScreen(l)} face ${l.head.y0}..${l.head.y1} (screen ${l.H}), player ${l.player.y0}..${l.player.y1}, hint="${await page.textContent('#hint-text')}"`);
}

// 03: stumble — sit in front of a wide obstacle and pull out one frame late
const st = await page.evaluate(() => {
  const j = window.__jf, g = j.game, w = g.world;
  j.manual(true);
  j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, false);
  let n = 0;
  while (w.dist < 700 && g.state === 'playing' && n++ < 20000) { w.shield = false; w.boostT = 0; j.tick(1 / 60); }
  const next = () => { let b = null; for (const o of w.obs) if (!o.hit && o.d - o.hz > w.dist + 0.5 && (!b || o.d < b.d)) b = o; return b; };
  const secTo = (o) => (o.d - o.hz - 0.4 - w.dist) / w.speed;
  const goTo = (lane, row) => { for (let k = 0; k < 6 && (w.lane !== lane || w.row !== row); k++) { if (w.lane !== lane) w.input(w.lane < lane ? 1 : 0); else w.input(w.row < row ? 2 : 3); } };
  for (let tries = 0; tries < 4000 && g.state === 'playing' && w.stumbleCount === 0; tries++) {
    w.shield = false; w.boostT = 0;
    const o = next();
    if (o && !o.soft && (o.kind === 0 || o.kind === 1 || o.kind === 3) && secTo(o) > 0.7 && secTo(o) < 1.3) {
      let rowMask = 0, busy = 0;
      for (const x of w.obs) { if (Math.abs(x.d - o.d) < 8) rowMask |= x.mask; if (x !== o && !x.hit && x.d + x.hz > w.dist - 1.5 && x.d - x.hz < w.dist + w.speed * 0.6) busy |= x.mask; }
      let pick = null;
      for (let c = 0; c < 9 && !pick; c++) {
        if (!(o.mask & (1 << c)) || (busy & (1 << c))) continue;
        const lane = c % 3, row = (c / 3) | 0;
        for (const [dl, dr] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
          const l2 = lane + dl, r2 = row + dr;
          if (l2 >= 0 && l2 <= 2 && r2 >= 0 && r2 <= 2 && !(rowMask & (1 << (r2 * 3 + l2)))) { pick = [c, r2 * 3 + l2]; break; }
        }
      }
      if (pick && !(busy & (1 << (w.row * 3 + (pick[0] % 3))))) {
        j.bot(null);
        goTo(pick[0] % 3, (pick[0] / 3) | 0);
        let k = 0;
        while (secTo(o) > 1 / 60 + 1e-4 && g.state === 'playing' && k++ < 400) j.tick(1 / 60);
        goTo(pick[1] % 3, (pick[1] / 3) | 0);
        for (let i = 0; i < 6 && w.stumbleCount === 0 && g.state === 'playing'; i++) j.tick(1 / 60);
        if (w.stumbleCount === 0) j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, false);
        continue;
      }
    }
    j.tick(1 / 60);
  }
  j.bot(null);
  for (let i = 0; i < 40 && g.state === 'playing'; i++) j.tick(1 / 60);
  return { state: g.state, stumbles: w.stumbleCount, close: w.chaserClose, gap: +w.chaserGap.toFixed(2) };
});
{
  const l = await L();
  await page.screenshot({ path: `${out}/03-stumble.png` });
  note(`03 stumble: ${JSON.stringify(st)} Aryan fully on screen=${onScreen(l)} face ${l.head.y0}..${l.head.y1} (bigger now: ${l.head.y1 - l.head.y0}px tall)`);
}

// 04: crash → caught → game over
await page.evaluate(() => {
  const j = window.__jf, g = j.game, w = g.world;
  w.chaserClose = false; w.closeT = 0;
  let n = 0;
  while (g.state === 'playing' && n++ < 6000) { w.shield = false; w.boostT = 0; w.mercyT = 0; j.tick(1 / 60); }
  n = 0;
  while (g.state !== 'over' && n++ < 2000) j.tick(1 / 60);
  j.manual(false);
});
await page.waitForTimeout(2500);
const over = await page.evaluate(() => ({ title: document.querySelector('#over-title').textContent, cause: document.querySelector('#over-cause').textContent, score: document.querySelector('#over-score').textContent, badges: [...document.querySelectorAll('#over-badges .badge')].map((b) => b.textContent) }));
await page.screenshot({ path: `${out}/04-game-over.png` });
note(`04 game over: ${JSON.stringify(over)}`);

// 05: share (no share sheet, as in an app's built-in browser: the game shows the card itself)
await page.evaluate(() => { navigator.share = undefined; navigator.canShare = undefined; });
await page.locator('#btn-share').tap({ force: true });
await page.waitForSelector('#share:not(.hidden)');
await page.waitForTimeout(800);
const share = await page.evaluate(() => ({ text: document.querySelector('#share-text').textContent, img: document.querySelector('#share-img').src }));
await page.screenshot({ path: `${out}/05-share-sheet.png` });
const b64 = await page.evaluate(async (src) => { const r = await fetch(src); const b = await r.blob(); return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result.split(',')[1]); fr.readAsDataURL(b); }); }, share.img);
fs.writeFileSync(`${out}/05-share-card.png`, Buffer.from(b64, 'base64'));
note(`05 share text: ${share.text}`);
fs.writeFileSync(`${out}/notes.txt`, log.join('\n') + '\n');
await browser.close();
