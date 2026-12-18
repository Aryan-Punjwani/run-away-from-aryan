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

  // a tap on the sky starts the run (this build cannot synthesise swipes, so the rest is flown with keys)
  await page.touchscreen.tap(menu.w / 2, menu.h * 0.4).catch((e) => errors.push('tap: ' + e.message));
  await page.waitForTimeout(400);
  const st = await page.evaluate(() => window.__jf.game.state);
  check(st === 'playing', `a tap starts a run (state: ${st})`);

  // fly 25 seconds of game time with the autopilot through real key events
  const run = await page.evaluate(() => {
    const j = window.__jf, g = j.game;
    j.manual(true); j.seed(20261217);
    if (g.state !== 'playing') g.startRun();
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
