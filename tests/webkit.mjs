// Safari-engine smoke test: loads the game in Playwright's WebKit build with an iPhone profile.
// It is not a real iPhone (no iOS, no Apple GPU), but it is the same browser engine family, so it
// catches CSS, JavaScript and Web Audio differences that Chromium hides.
//   node tests/webkit.mjs [url] [outDir]
import fs from 'node:fs';
import { webkit, devices } from 'playwright';
const url = process.argv[2] || 'http://localhost:5173/';
const outDir = process.argv[3] || 'shots/webkit';
fs.mkdirSync(outDir, { recursive: true });
let failed = 0;
const check = (ok, msg) => { console.log(`  ${ok ? '✔' : '✘'} ${msg}`); if (!ok) failed++; };

const browser = await webkit.launch();
const ctx = await browser.newContext({ ...devices['iPhone 14'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(url + '?debug', { waitUntil: 'load' });
const ready = await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 60000 }).then(() => true, () => false);
check(ready, 'the game loads and reaches the start screen');
if (ready) {
  const gl = await page.evaluate(() => { const g = window.__jf.game.stage.renderer.getContext(); const e = g.getExtension('WEBGL_debug_renderer_info'); return { version: g.getParameter(g.VERSION), renderer: e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?' }; });
  console.log('  WebGL:', JSON.stringify(gl));
  // this build draws with a slow software renderer: step 3 s of game time by hand so the start screen has settled
  await page.evaluate(() => { const j = window.__jf; j.manual(true); j.tick(1 / 60, 180); j.manual(false); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${outDir}/1-menu.png` });
  const menu = await page.evaluate(() => {
    const r = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) }; };
    const a = window.__jf.game.audio;
    return { w: innerWidth, h: innerHeight, title: r('title'), start: r('btn-start'), credit: r('credit-menu'), stems: a.stems.filter(Boolean).length, stemsDone: a.stemsDone, ctx: a.ctx ? a.ctx.state : 'none' };
  });
  console.log('  menu:', JSON.stringify(menu));
  check(menu.start.bottom <= menu.h && menu.credit.bottom <= menu.h + 1 && menu.title.top >= 0, 'start screen fits the screen');
  if (menu.ctx === 'none') console.log('  (this WebKit build has no Web Audio, so sound is not exercised here; the game must simply carry on without it)');
  else check(menu.stems === 4, `all 4 music stems rendered (${menu.stems})`);

  // ---- the start screen, as a phone shows it
  const start = await page.evaluate(() => ({
    label: document.getElementById('start-text').textContent, best: document.getElementById('aryan-best').textContent,
    old: !!document.getElementById('aryan-note') || /hasn.{0,8}t played/i.test(document.documentElement.innerHTML),
    coarse: matchMedia('(pointer: coarse)').matches,
    bests: (() => { const b = document.getElementById('bests').getBoundingClientRect(); return { x: b.left + b.width * 0.3, y: b.top + b.height / 2 }; })(),
  }));
  check(start.label === 'TAP TO START', `touch device: the button says "TAP TO START" (${start.label}, pointer coarse: ${start.coarse})`);
  check(start.best === '9,217' && !start.old, `"ARYAN'S BEST" shows 9,217, and nothing says he has not played (${start.best})`);

  // ---- starting the game: a tap on the button, or a swipe anywhere
  const home = () => page.evaluate(() => { const j = window.__jf; j.manual(false); j.bot(null); if (j.game.state !== 'menu') j.game.home(); return j.game.runs; });
  const started = () => page.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 3000 }).then(() => true, () => false);
  const where = () => page.evaluate(() => { const g = window.__jf.game; return { state: g.state, lane: g.world.lane, row: g.world.row, runs: g.runs }; });
  const centre = (q) => q.state === 'playing' && q.lane === 1 && q.row === 1;
  const bx = (menu.start.left + menu.start.right) / 2, by = (menu.start.top + menu.start.bottom) / 2;
  /**
   * The touch events a swiping finger makes, sent to whatever is under the finger. This WebKit build has no
   * swipe gesture and cannot construct real Touch objects ("Illegal constructor"), so the events carry plain
   * look-alikes: the game's own handlers still run in the Safari engine exactly as they do for a finger.
   * (Taps, above, go through WebKit's real touch pipeline.)
   */
  const swipe = (x, y, dx, dy) => page.evaluate(([x, y, dx, dy]) => {
    const el = document.elementFromPoint(x, y) || document.body;
    const fire = (type, px, py, down) => {
      const t = { identifier: 7, target: el, clientX: px, clientY: py, pageX: px, pageY: py, screenX: px, screenY: py };
      const e = new Event(type, { bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(e, 'changedTouches', { value: [t] });
      Object.defineProperty(e, 'touches', { value: down ? [t] : [] });
      Object.defineProperty(e, 'targetTouches', { value: down ? [t] : [] });
      el.dispatchEvent(e);
    };
    fire('touchstart', x, y, true);
    for (let i = 1; i <= 4; i++) fire('touchmove', x + (dx * i) / 4, y + (dy * i) / 4, true);
    fire('touchend', x + dx, y + dy, false);
    return el.id || el.tagName;
  }, [x, y, dx, dy]);

  let runs = await home();
  await page.touchscreen.tap(bx, by).catch((e) => errors.push('tap: ' + e.message));
  let ok = await started();
  let q = await where();
  check(ok && q.runs === runs + 1 && centre(q), `a tap on "TAP TO START" starts a run, once, in the centre (state ${q.state}, runs +${q.runs - runs}, cell ${q.lane},${q.row})`);

  runs = await home();
  await page.touchscreen.tap(menu.w / 2, menu.h * 0.4).catch((e) => errors.push('tap: ' + e.message));
  ok = await started(); q = await where();
  check(ok && q.runs === runs + 1 && centre(q), `a tap on the sky starts a run too (state ${q.state})`);

  for (const [name, x, y, dx, dy] of [['up, on the button', bx, by, 0, -70], ['sideways, on the button', bx - 60, by, 70, 0], ['on the sky', menu.w / 2, menu.h * 0.45, -70, 0], ['on the score boxes', start.bests.x, start.bests.y, 0, 70]]) {
    runs = await home();
    await page.waitForTimeout(150);
    const on = await swipe(x, y, dx, dy);
    ok = await started(); q = await where();
    check(ok && q.runs === runs + 1 && centre(q), `a swipe ${name} starts a run and is not a move (began on: ${on}, state ${q.state}, runs +${q.runs - runs}, cell ${q.lane},${q.row})`);
  }
  await swipe(menu.w / 2, menu.h * 0.6, -70, 0);
  q = await where();
  check(q.state === 'playing' && q.lane === 0 && q.row === 1, `in the run, the next swipe steers (cell ${q.lane},${q.row})`);

  // fly 25 seconds of game time with the autopilot through real key events
  const run = await page.evaluate(() => {
    const j = window.__jf, g = j.game;
    j.manual(true); j.seed(20261217);
    if (g.state !== 'menu') g.home();
    g.startRun();
    j.bot({}, true);
    let n = 0; while (g.world.alive && n++ < 1500) j.tick(1 / 60);
    return j.info();
  });
  console.log('  run:', JSON.stringify(run));
  check(run.alive && run.dist > 500, `autopilot flies ${run.dist} m without a scratch`);
  await page.screenshot({ path: `${outDir}/2-flying.png` });
  // real-time frame rate for a few seconds
  const fps = await page.evaluate(async () => {
    const j = window.__jf, g = j.game; j.manual(false);
    let n = 0; const t0 = performance.now();
    await new Promise((done) => { const f = (now) => { n++; if (now - t0 < 4000) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); });
    j.manual(true);
    return +(n / 4).toFixed(1);
  });
  console.log('  real-time frame rate here:', fps, 'fps (software or desktop GPU, informational)');
  // crash on purpose: caught sequence and game over card
  await page.evaluate(() => { const j = window.__jf, g = j.game; j.bot(null); let n = 0; while (g.state === 'playing' && n++ < 4000) j.tick(1 / 60); for (let k = 0; k < 60; k++) j.tick(1 / 60); });
  await page.screenshot({ path: `${outDir}/3-caught.png` });
  await page.evaluate(() => { const j = window.__jf; for (let k = 0; k < 200; k++) j.tick(1 / 60); });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outDir}/4-over.png` });
  const over = await page.evaluate(() => { const b = document.querySelector('.over-card').getBoundingClientRect(); return { state: window.__jf.game.state, title: document.getElementById('over-title').textContent, top: Math.round(b.top), bottom: Math.round(b.bottom), h: innerHeight }; });
  console.log('  over:', JSON.stringify(over));
  check(over.state === 'over' && /ARYAN CAUGHT YOU/.test(over.title), 'game over card shows "ARYAN CAUGHT YOU"');
  check(over.bottom <= over.h + 1, 'game over card fits the screen');
  // share card renders (canvas text, emoji, face)
  const share = await page.evaluate(() => {
    const sh = window.__jf.game.sharer;
    try { const u = sh.imageUrl(); const c = sh.card; return { ok: !!c && !!u, w: c ? c.width : 0, h: c ? c.height : 0, data: c ? c.toDataURL('image/jpeg', 0.8) : '' }; } catch (e) { return { ok: false, err: String(e) }; }
  }).catch((e) => ({ ok: false, err: e.message }));
  if (share.data) fs.writeFileSync(`${outDir}/5-share-card.jpg`, Buffer.from(share.data.split(',')[1], 'base64'));
  check(share.ok && share.w === 1080, `share card renders (${share.w}x${share.h}${share.err ? ', ' + share.err : ''})`);
}
check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''}`);
await browser.close();
console.log(failed ? `\n${failed} WEBKIT CHECK(S) FAILED` : '\nWEBKIT OK');
process.exit(failed ? 1 : 0);
