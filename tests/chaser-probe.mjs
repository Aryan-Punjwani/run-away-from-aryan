// Dev tool: where is Aryan drawn during play, relative to you and to the obstacles ahead?
//   node tests/chaser-probe.mjs [url] [WxH] [shotsDir]
// Prints, for every one of the 9 cells (far chase pose, then close pose after a stumble):
// Aryan's screen box, the player's, and whether Aryan covers any obstacle in the next 70 m.
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const [W, H] = (process.argv[3] || '390x844').split('x').map(Number);
const shots = process.argv[4] || '';
if (shots) fs.mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices['iPhone 14'], viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
// POSE='{"far":{...},"close":{...}}' tries another chase pose (see View.chPose)
if (process.env.POSE) await page.evaluate((p) => { const v = window.__jf.game.view; const P = JSON.parse(p); const k = v.stage.portrait ? 'chPose' : 'chPoseWide'; v[k] = { far: { ...v[k].far, ...P.far }, close: { ...v[k].close, ...P.close } }; }, process.env.POSE);

// 1. the opening: from the first frame of a run, is he on screen?
const early = await page.evaluate(() => {
  const j = window.__jf, g = j.game;
  j.manual(true); j.seed(77); g.setMode('endless'); g.startRun();
  const out = [];
  for (let f = 1; f <= 180; f++) {
    j.tick(1 / 60);
    if (f % 30 === 0) {
      const L = j.layout();
      const c = L.chaser;
      const on = L.chaserVisible && c.x1 > 0 && c.x0 < L.W && c.y1 > 0 && c.y0 < L.H;
      const headOn = L.head.y0 >= 0 && L.head.y1 <= L.H && L.head.x0 >= 0 && L.head.x1 <= L.W;
      out.push(`t=${(f / 60).toFixed(1)}s on=${on} headFullyOn=${headOn} head=[${L.head.x0},${L.head.y0}..${L.head.x1},${L.head.y1}]`);
    }
  }
  return out;
});
console.log(`${W}x${H} opening:\n  ` + early.join('\n  '));
if (shots) await page.screenshot({ path: `${shots}/opening-${W}x${H}.png` });

// 2. every cell, far and close
for (const close of [false, true]) {
  for (let cell = 0; cell < 9; cell++) {
    const r = await page.evaluate(([cell, close]) => {
      const j = window.__jf, g = j.game, w = g.world;
      // stay alive while probing: nothing to hit
      w.boostT = 0;
      const lane = cell % 3, row = (cell / 3) | 0;
      for (let k = 0; k < 6 && (w.lane !== lane || w.row !== row); k++) {
        if (w.lane !== lane) w.input(w.lane < lane ? 1 : 0); else w.input(w.row < row ? 2 : 3);
      }
      w.chaserClose = close; w.closeT = close ? 5 : 0;
      w.mercyT = 99;
      for (let i = 0; i < 90; i++) j.tick(1 / 60);
      const L = j.layout();
      const c = L.chaser, hd = L.head, p = L.player;
      const over = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
      const hidden = L.obs.filter((o) => o.z < -8 && over(c, o)).map((o) => `k${o.kind}@${o.z}`);
      return {
        cell, close, gap: L.gap,
        chaser: `${c.x0},${c.y0}..${c.x1},${c.y1}`, head: `${hd.x0},${hd.y0}..${hd.x1},${hd.y1}`, player: `${p.x0},${p.y0}..${p.x1},${p.y1}`,
        headOn: hd.y0 >= 0 && hd.y1 <= L.H && hd.x0 >= 0 && hd.x1 <= L.W,
        belowPlayer: c.y0 >= p.y0, hidesAhead: hidden.join(' '), overPlayer: over(c, p),
        alive: w.alive,
      };
    }, [cell, close]);
    console.log(`${close ? 'CLOSE' : 'far  '} cell ${r.cell} gap ${r.gap}  aryan ${r.chaser}  head ${r.head} (fully on screen: ${r.headOn})  player ${r.player}  overlaps player: ${r.overPlayer}  covers obstacles ahead: ${r.hidesAhead || 'none'}${r.alive ? '' : '  [DEAD]'}`);
    if (shots && (r.cell === 0 || r.cell === 4 || r.cell === 8)) await page.screenshot({ path: `${shots}/${close ? 'close' : 'far'}-cell${r.cell}-${W}x${H}.png` });
  }
}
await browser.close();
