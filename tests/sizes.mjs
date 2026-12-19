// Layout check at several phone sizes: every screen of the game on one sheet per size, plus a list of
// anything that does not fit (off screen, overlapping, text cut off).
//   node tests/sizes.mjs [url] [outDir] [WxH,WxH,…]
import fs from 'node:fs';
import { chromium, devices } from 'playwright';
import sharp from 'sharp';
import { forge } from './lib.mjs';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const outDir = process.argv[3] || 'shots/sizes';
fs.mkdirSync(outDir, { recursive: true });
const sizes = process.argv[4] ? process.argv[4].split(',').map((s) => s.split('x').map(Number)) : [[375, 667], [375, 812], [390, 844], [430, 932], [360, 640], [320, 568]];
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const SEED = 20260214;
// the widest things a friend can send: twelve wide letters and an eight-digit score
const WIDE = forge({ name: 'WWWWWWWWWWWW', score: 98765432, seed: SEED });
const problems = [];
let checks = 0;

for (const [w, h] of sizes) {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], viewport: { width: w, height: h }, deviceScaleFactor: 1, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${w}x${h}: page error: ${e.message}`));
  const shots = [];
  const snap = async (name) => { shots.push({ name, buf: await page.screenshot() }); };
  /**
   * `inside`: selectors that must be fully on screen. `apart`: pairs that must not overlap.
   * `whole`: selectors whose text must not be cut off or spill out of their box.
   */
  const fit = async (screen, { inside = [], apart = [], whole = [] }) => {
    const bad = await page.evaluate(({ inside, apart, whole }) => {
      const out = [];
      const box = (q) => { const e = document.querySelector(q); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom }; };
      for (const q of inside) {
        const b = box(q);
        if (!b) { out.push(`${q} is not showing`); continue; }
        if (b.x < -0.5 || b.y < -0.5 || b.r > innerWidth + 0.5 || b.b > innerHeight + 0.5) out.push(`${q} is off screen (${Math.round(b.x)},${Math.round(b.y)} to ${Math.round(b.r)},${Math.round(b.b)})`);
      }
      for (const [p, q] of apart) {
        const a = box(p), b = box(q);
        if (!a || !b) continue;
        if (!(a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5)) out.push(`${p} overlaps ${q}`);
      }
      for (const q of whole) {
        const e = document.querySelector(q);
        if (!e || !e.getClientRects().length) { out.push(`${q} is not showing`); continue; }
        if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) out.push(`${q} is cut off (${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight})`);
      }
      return out;
    }, { inside, apart, whole });
    checks += inside.length + apart.length + whole.length;
    for (const b of bad) problems.push(`${w}x${h} ${screen}: ${b}`);
  };
  const load = async (addr) => {
    await page.goto(addr, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
    await page.waitForTimeout(700);
  };
  const face = async (screen) => {
    const L = await page.evaluate(() => { const L = window.__jf.layout(); return { head: L.head, title: L.title, bests: L.bests, W: L.W }; });
    checks++;
    if (!(L.head.y0 >= L.title.y1 - 2 && L.head.y1 <= L.bests.y0 + 2 && L.head.x0 >= 0 && L.head.x1 <= L.W)) problems.push(`${w}x${h} ${screen}: Aryan's face (${L.head.y0}..${L.head.y1}) is not clear of the title (ends ${L.title.y1}) and the score boxes (start ${L.bests.y0})`);
  };
  const overCard = async () => { await page.waitForTimeout(1300); await page.evaluate(() => window.__jf.tick(1 / 60, 50)); await page.waitForTimeout(250); };

  // 1 start screen
  await load(url + '?debug');
  await fit('start screen', { inside: ['#title', '#bests', '#modes', '#btn-start', '#credit-menu', '#btn-mute'], apart: [['#bests', '#modes'], ['#modes', '#btn-start'], ['#btn-start', '#credit-menu'], ['#title', '#bests'], ['#btn-mute', '#title']], whole: ['#btn-start'] });
  await face('start screen');
  await snap('start');

  // 2 first seconds of a run: HUD, hint, altimeter
  await page.evaluate((seed) => { const j = window.__jf; j.manual(true); j.seed(seed); j.game.startRun(); j.tick(1 / 60, 50); }, SEED);
  await page.waitForTimeout(400);
  await fit('run start', { inside: ['#score', '#hud-row', '#target', '#alt', '#meter', '#btn-pause', '#hint'], apart: [['#alt', '#btn-pause'], ['#alt', '#hud-center'], ['#alt', '#meter'], ['#alt', '#hint'], ['#hud-center', '#meter'], ['#hud-center', '#btn-pause'], ['#hud-center', '#hint']] });
  await snap('hint');

  // 3 mid-run: obstacles at all heights, a power-up chip showing
  await page.evaluate(() => {
    const j = window.__jf, g = j.game, w = g.world;
    j.bot({}, false);
    let n = 0;
    while (w.dist < 900 && g.state === 'playing' && n++ < 4000) j.tick(1 / 60);
    w.grant(1); w.grant(0);
    j.tick(1 / 60, 8);
  });
  await page.waitForTimeout(300);
  await fit('mid-run', { inside: ['#score', '#hud-row', '#target', '#alt', '#meter', '#btn-pause', '#powers'], apart: [['#alt', '#hud-center'], ['#hud-center', '#meter'], ['#hud-center', '#btn-pause'], ['#target', '#powers'], ['#hud-row', '#target']] });
  await snap('mid-run');

  // 4 pause
  await page.evaluate(() => window.__jf.game.pause());
  await page.waitForTimeout(300);
  await fit('pause', { inside: ['#pause .card', '#btn-resume', '#btn-restart', '#btn-home', '#btn-mute2'] });
  await snap('pause');

  // 5 game over
  await page.evaluate(() => { const j = window.__jf, g = j.game; g.resume(); j.tick(1 / 60, 100); j.bot(null); let n = 0; while (g.state === 'playing' && n++ < 6000) { g.world.shield = false; g.world.boostT = 0; j.tick(1 / 60); } n = 0; while (g.state === 'caught' && n++ < 400) j.tick(1 / 60); j.tick(1 / 60, 30); });
  await overCard();
  await fit('game over', { inside: ['.over-card', '#over-title', '#over-score', '#over-stats', '#btn-again', '#btn-challenge', '#btn-share', '#btn-home2', '#credit-over'], apart: [['#btn-again', '#btn-challenge'], ['#btn-share', '#btn-home2'], ['#btn-again', '#btn-share'], ['#over-stats', '#btn-again'], ['#btn-share', '#credit-over']], whole: ['#btn-challenge', '#btn-again'] });
  await snap('game over');

  // 6 nickname question
  await page.evaluate(() => { navigator.share = undefined; navigator.canShare = undefined; });
  await page.locator('#btn-challenge').tap();
  await page.waitForSelector('#nick:not(.hidden)');
  await page.locator('#nick-input').fill('Maximilian W');
  await page.waitForTimeout(300);
  await fit('nickname', { inside: ['.nick-card', '#nick-input', '#nick-note', '#nick-ok', '#nick-skip'], apart: [['#nick-input', '#nick-ok'], ['#nick-ok', '#nick-skip']] });
  await snap('nickname');

  // 7 the link box (no share sheet)
  await page.locator('#nick-ok').tap();
  await page.waitForSelector('#link:not(.hidden)');
  await page.waitForTimeout(300);
  await fit('link box', { inside: ['.link-card', '#link-status', '#link-box', '#btn-link-copy', '#btn-link-close'], apart: [['#link-box', '#btn-link-copy'], ['#link-status', '#link-box']], whole: ['#link-box'] });
  await snap('link box');

  // 8 a challenge link opened (the widest name and score)
  await load(`${url}?c=${WIDE}&debug`);
  await fit('challenge start screen', { inside: ['#title', '#bests', '#challenge', '#ch-line', '#ch-close', '#btn-start', '#credit-menu'], apart: [['#bests', '#challenge'], ['#challenge', '#btn-start'], ['#btn-start', '#credit-menu'], ['#ch-line', '#ch-close']], whole: ['#btn-start'] });
  await face('challenge start screen');
  await snap('challenge');

  // 9 the challenge run: two chips in the HUD
  await page.evaluate(() => { const j = window.__jf; j.manual(true); j.game.startRun(); j.tick(1 / 60, 80); });
  await page.waitForTimeout(300);
  await fit('challenge run', { inside: ['#score', '#hud-row', '#rival', '#target', '#alt', '#meter', '#btn-pause'], apart: [['#rival', '#target'], ['#rival', '#meter'], ['#target', '#meter'], ['#rival', '#btn-pause'], ['#target', '#btn-pause'], ['#alt', '#hud-center'], ['#hud-row', '#rival'], ['#hud-row', '#target']] });
  await snap('challenge run');

  // 10 the result
  await page.evaluate(() => { const j = window.__jf, g = j.game; let n = 0; while (g.state === 'playing' && n++ < 6000) { g.world.shield = false; g.world.boostT = 0; j.tick(1 / 60); } n = 0; while (g.state === 'caught' && n++ < 400) j.tick(1 / 60); j.tick(1 / 60, 30); });
  await overCard();
  await fit('challenge result', { inside: ['.over-card', '#over-title', '#over-score', '#over-challenge', '#over-stats', '#btn-again', '#btn-challenge', '#btn-share', '#btn-home2', '#credit-over'], apart: [['#over-score', '#over-challenge'], ['#over-challenge', '#over-stats'], ['#btn-again', '#btn-challenge'], ['#over-stats', '#btn-again']], whole: ['#btn-challenge', '#over-challenge'] });
  await snap('result');

  // one sheet: two rows of five
  const cols = 5, gap = 6;
  await sharp({ create: { width: cols * w + (cols - 1) * gap, height: 2 * h + gap, channels: 3, background: '#111' } })
    .composite(shots.map((s, i) => ({ input: s.buf, left: (i % cols) * (w + gap), top: Math.floor(i / cols) * (h + gap) })))
    .png().toFile(`${outDir}/${w}x${h}.png`);
  console.log(`${w}x${h}: ${shots.map((s) => s.name).join(', ')} → ${outDir}/${w}x${h}.png`);
  await ctx.close();
}
await browser.close();

console.log(`\n${checks} layout checks at ${sizes.length} sizes`);
if (problems.length) {
  console.log(`\n${problems.length} PROBLEM(S):`);
  for (const p of problems) console.log('  ✖ ' + p);
  process.exit(1);
}
console.log('everything fits ✔');
