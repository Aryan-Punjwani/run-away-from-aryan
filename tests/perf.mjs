// Frame-rate check: real-time bot runs in a phone-sized page; reports frame pacing, hitches and
// how the adaptive quality behaves.
//   node tests/perf.mjs [url]
// It runs on whatever GPU this machine has, so read it as "is anything unexpectedly slow or
// hitching", not as an iPhone benchmark.
import { chromium, devices } from 'playwright';
const url = process.argv[2] || 'http://localhost:5173/';
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
let failed = 0;
const check = (ok, msg) => { console.log(`   ${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

async function open({ viewport = { width: 390, height: 844 }, dsf = 3, throttle = 1, halfRate = false } = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], viewport, deviceScaleFactor: dsf });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('   [pageerror]', e.message); failed++; });
  if (halfRate) {
    // a browser that only gives the page every other frame, like iPhone Low Power Mode does
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => raf(() => raf(cb));
    });
  }
  await page.goto(url + '?debug', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
  const cdp = await ctx.newCDPSession(page);
  if (throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  return { ctx, page, cdp };
}

/** Real-time bot run; returns pacing stats. */
async function fly(page, { seconds, startDist = 0, quality = null }) {
  return page.evaluate(async ({ seconds, startDist, quality }) => {
    const j = window.__jf, g = j.game;
    j.seed(20261217);
    if (quality !== null) j.quality(quality, false);
    g.startRun();
    j.bot({}, false);
    if (startDist > 0) { g.manual = true; let n = 0; while (g.world.dist < startDist && n++ < 20000) j.tick(1 / 60); g.manual = false; await new Promise((r) => setTimeout(r, 1200)); }
    const d = [], longs = [];
    let last = performance.now();
    const t0 = last;
    await new Promise((done) => {
      const f = (now) => {
        const dt = now - last; last = now; d.push(dt);
        if (dt > 45 && d.length > 2) longs.push(`${Math.round(dt)}ms@${Math.floor(g.world.dist)}m`);
        if (!g.world.alive) g.startRun();
        if (now - t0 < seconds * 1000) requestAnimationFrame(f); else done();
      };
      requestAnimationFrame(f);
    });
    d.splice(0, 2);
    const s = d.slice().sort((a, b) => a - b);
    const sum = d.reduce((a, b) => a + b, 0);
    const r = g.stage.renderer.info.render;
    return {
      fps: +(1000 / (sum / d.length)).toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), p99: +s[Math.floor(s.length * 0.99)].toFixed(1),
      over20pct: +((d.filter((x) => x > 20).length / d.length) * 100).toFixed(2), longs,
      quality: g.stage.qLevel, auto: g.stage.autoQuality, dpr: +g.stage.renderer.getPixelRatio().toFixed(2), calls: r.calls, tris: r.triangles, dist: Math.floor(g.world.dist),
    };
  }, { seconds, startDist, quality });
}

console.log('GPU:', await (async () => { const p = await browser.newPage(); const r = await p.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c && c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; }); await p.close(); return r; })());

{
  console.log('1. first swipe, 0.4 s after the start screen appears');
  const { ctx, page, cdp } = await open();
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.__d = []; let last = performance.now(); const f = (now) => { window.__d.push(now - last); last = now; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 500 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: 440 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(3000);
  const r = await page.evaluate(() => { const a = window.__jf.game.audio, d = window.__d.slice(2); return { state: window.__jf.game.state, worst: Math.round(Math.max(...d)), over34: d.filter((x) => x > 34).length, ctx: a.ctx && a.ctx.state, stems: a.stemSrc.filter(Boolean).length }; });
  console.log('  ', JSON.stringify(r));
  check(r.state === 'playing', 'the swipe started a run');
  check(r.worst <= 70, `no freeze on the first swipe (worst frame ${r.worst} ms)`);
  check(r.ctx === 'running' && r.stems === 4, `sound is on and all 4 music stems are playing (${r.stems})`);
  await ctx.close();
}
{
  console.log('2. a whole minute in real time, from the start');
  const { ctx, page } = await open();
  await page.waitForTimeout(1200);
  const r = await fly(page, { seconds: 62 });
  console.log('  ', JSON.stringify(r));
  check(r.fps >= 57, `holds ~60 fps (${r.fps})`);
  check(r.over20pct < 2, `under 2% slow frames (${r.over20pct}%)`);
  check(r.longs.length <= 6, `few hitches over 45 ms (${r.longs.length}: ${r.longs.join(' ')})`);
  check(r.quality === 0, 'quality stayed at full');
  await ctx.close();
}
{
  console.log('3. top speed (from 3 km)');
  const { ctx, page } = await open();
  const r = await fly(page, { seconds: 20, startDist: 3000 });
  console.log('  ', JSON.stringify(r));
  check(r.fps >= 55, `holds frame rate at top speed (${r.fps})`);
  await ctx.close();
}
{
  console.log('4. browser capped at 30 fps (like iPhone Low Power Mode)');
  const { ctx, page } = await open({ halfRate: true });
  const r = await fly(page, { seconds: 16 });
  console.log('  ', JSON.stringify(r));
  check(r.fps > 27 && r.fps < 33, `runs at the capped rate (${r.fps})`);
  check(r.quality === 0, `resolution was put back, not left blurry (quality ${r.quality}, adapting ${r.auto})`);
  await ctx.close();
}
{
  console.log('5. CPU four times slower (informational)');
  const { ctx, page } = await open({ throttle: 4 });
  const r = await fly(page, { seconds: 16, startDist: 3000 });
  console.log('  ', JSON.stringify(r));
  await ctx.close();
}
{
  console.log('6. other sizes at top speed');
  for (const [name, viewport, dsf] of [['small phone 360x640', { width: 360, height: 640 }, 3], ['tablet 820x1180', { width: 820, height: 1180 }, 2], ['laptop 1366x768', { width: 1366, height: 768 }, 1]]) {
    const { ctx, page } = await open({ viewport, dsf });
    const r = await fly(page, { seconds: 10, startDist: 3000 });
    console.log('  ', name, JSON.stringify(r));
    // the tablet case is 3.9 megapixels, more than this machine's integrated graphics can fill at 60: informational
    if (!name.startsWith('tablet')) check(r.fps >= 50, `${name}: ${r.fps} fps`);
    await ctx.close();
  }
}
await browser.close();
console.log(failed ? `\n${failed} PERF CHECK(S) FAILED` : '\nPERF OK');
process.exit(failed ? 1 : 0);
