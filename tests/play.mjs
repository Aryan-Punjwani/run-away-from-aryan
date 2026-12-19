// Play-tests the game in a real browser, like a player would: touch swipes on an emulated iPhone,
// keys on a desktop, every obstacle, every screen.
//
//   npm run dev                         (in another terminal), then
//   node tests/play.mjs                 → tests http://localhost:5173/
//   node tests/play.mjs <url>           → tests any build, including the live site
//
// The game exposes test hooks only when the address has ?debug (see src/debug.ts).

import fs from 'node:fs';
import { chromium, devices } from 'playwright';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const outDir = process.argv[3] || 'shots/tests';
fs.mkdirSync(outDir, { recursive: true });

const results = [];
let section = '';
function check(name, ok, detail = '') {
  results.push({ section, name, ok: !!ok, detail });
  console.log(`  ${ok ? '✔' : '✖'} ${name}${detail ? `  (${detail})` : ''}`);
}
function head(s) {
  section = s;
  console.log(`\n${s}`);
}

const PATTERNS = [
  'tower', 'twoTowers', 'skyline', 'billboard', 'billboardTall', 'masts', 'droneDiagonal', 'heliHover', 'birds', 'storm',
  'heliPatrol', 'blimp', 'crane', 'slalom', 'stairs', 'limbo', 'stormAlley', 'mastForest', 'cornerSqueeze', 'window',
  'birdWave', 'droneBobs', 'droneWall', 'heliDuo', 'canyon', 'letterbox', 'stormWall', 'blimpDrones', 'craneGate', 'heliTower', 'zigzag',
];
const KINDS = ['tower', 'corner', 'mast', 'billboard', 'heli', 'drone', 'birds', 'blimp', 'crane', 'storm'];

const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

const pageErrors = [];
const foreign = new Set();
const origin = new URL(url).origin;

async function open(kind) {
  const opts = kind === 'phone'
    ? { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
    : { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 };
  const ctx = await browser.newContext({ ...opts, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`[${kind}] ${m.text()}`); });
  page.on('pageerror', (e) => pageErrors.push(`[${kind}] ${e.message}`));
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) foreign.add(u);
  });
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp, kind };
}

async function load(page) {
  await page.goto(url + '?debug', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 30000 });
  // helpers that live in the page
  await page.evaluate(() => {
    const j = window.__jf, g = j.game, ui = g.ui;
    const log = (window.__log = { pops: [], banners: [] });
    const pop = ui.pop.bind(ui), ban = ui.banner.bind(ui);
    ui.pop = (t, ...a) => { log.pops.push(t); return pop(t, ...a); };
    ui.banner = (t, ...a) => { log.banners.push(t); return ban(t, ...a); };
    window.T = {
      /** Fresh frame-stepped run. */
      begin(mode = 'endless', seed = 4242, only = null) {
        j.manual(true);
        j.bot(null);
        j.only(only);
        j.seed(seed);
        if (g.state !== 'menu') g.home();
        g.setMode(mode);
        g.startRun();
        log.pops.length = 0;
        log.banners.length = 0;
      },
      ticks(n) { j.tick(1 / 60, n); },
      /** Step until `stop(world)` is true, the run ends, or the frame budget runs out. */
      until(stop, max = 30000) {
        const w = g.world;
        let n = 0;
        while (n < max && g.state === 'playing' && !stop(w)) { j.tick(1 / 60); n++; }
        return n;
      },
      goTo(lane, row) {
        const w = g.world;
        for (let k = 0; k < 8 && (w.lane !== lane || w.row !== row); k++) {
          if (w.lane !== lane) w.input(w.lane < lane ? 1 : 0);
          else w.input(w.row < row ? 2 : 3);
          j.tick(1 / 60);
        }
      },
      /** Next obstacle ahead (optionally of one kind). */
      next(kind) {
        const w = g.world;
        let best = null;
        for (const o of w.obs) if ((kind === undefined || o.kind === kind) && !o.hit && o.d - o.hz > w.dist + 0.5 && (!best || o.d < best.d)) best = o;
        return best;
      },
      /** A blocked cell of an obstacle → [lane, row]. */
      cellIn(o) {
        for (let c = 0; c < 9; c++) if (o.mask & (1 << c)) return [c % 3, (c / 3) | 0];
        return [1, 1];
      },
      secondsTo(o) { const w = g.world; return (o.d - o.hz - 0.4 - w.dist) / w.speed; },
      finishCaught() { let n = 0; while (g.state === 'caught' && n++ < 400) j.tick(1 / 60); j.tick(1 / 60, 30); },
    };
  });
}

async function swipe(cdp, dir, opts = {}) {
  const { x = 195, y = 520, len = 60, steps = 3, end = true } = opts;
  const d = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (d[0] * len * i) / steps, y: y + (d[1] * len * i) / steps }] });
  }
  if (end) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const cell = (page) => page.evaluate(() => [window.__jf.game.world.lane, window.__jf.game.world.row]);
const state = (page) => page.evaluate(() => window.__jf.game.state);
const visible = (page, sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e) return false;
  const cs = getComputedStyle(e);
  return cs.display !== 'none' && cs.visibility !== 'hidden' && e.getClientRects().length > 0;
}, sel);
const text = (page, sel) => page.evaluate((s) => (document.querySelector(s)?.textContent || '').trim(), sel);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// =====================================================================================================
const phone = await open('phone');
const P = phone.page;
await load(P);

head('Start screen (iPhone 390x844)');
{
  check('page title is "Run Away From Aryan"', (await P.title()) === 'Run Away From Aryan');
  check('menu is showing', await visible(P, '#menu'));
  check('title text', (await text(P, '#title')).replace(/\s+/g, ' ').startsWith('RUN AWAY FROM ARYAN'));
  const ab = await text(P, '#aryan-best');
  check(`"ARYAN'S BEST" shows 9,217`, ab === '9,217' && (await visible(P, '#aryan-best')), ab);
  const stale = await P.evaluate(() => ({ note: !!document.querySelector('#aryan-note'), html: /hasn.{0,8}t played/i.test(document.documentElement.innerHTML), dash: /[—–-]/.test(document.querySelector('#aryan-best').textContent) }));
  check(`no "Aryan hasn't played yet" anywhere on the page`, !stale.note && !stale.html && !stale.dash, JSON.stringify(stale));
  const face = await P.evaluate(() => { const L = window.__jf.layout(); return { ok: L.head.y0 >= L.title.y1 - 2 && L.head.y1 <= L.bests.y0 + 2 && L.head.x0 >= 0 && L.head.x1 <= L.W, head: L.head, title: L.title.y1, bests: L.bests.y0 }; });
  check("Aryan's face is fully visible between the title and the score boxes", face.ok, `face ${face.head.y0}..${face.head.y1}, title ends ${face.title}, boxes start ${face.bests}`);
  check('shows your best', (await text(P, '#your-best')) === '0');
  check('mode buttons', (await visible(P, '#mode-daily')) && (await visible(P, '#mode-endless')));
  check('touch device: the main button says "TAP TO START"', (await text(P, '#start-text')) === 'TAP TO START', await text(P, '#start-text'));
  check('mute button', await visible(P, '#btn-mute'));
  const credit = await P.evaluate(() => {
    const a = document.querySelector('#credit-menu');
    return { href: a.href, target: a.target, rel: a.rel, text: a.textContent.replace(/\u00a0/g, ' ').trim() };
  });
  check('credit link → instagram.com/thearyanpunj in a new tab', credit.href === 'https://instagram.com/thearyanpunj' && credit.target === '_blank' && /noopener/.test(credit.rel), credit.text);
  check('credit text', credit.text === 'Made by @thearyanpunj with AI — follow for the next game');
  const faces = await P.evaluate(() => [...document.querySelectorAll('#best-face, #meter-face img, #over-face')].map((i) => i.naturalWidth > 0 || i.tagName !== 'IMG'));
  check("Aryan's face is loaded into the UI", faces.length >= 2 && faces.every(Boolean));
  const meta = await P.evaluate(() => {
    const g = (s) => document.querySelector(s)?.getAttribute('content') || '';
    return {
      ogt: g('meta[property="og:title"]'), ogd: g('meta[property="og:description"]'), ogi: g('meta[property="og:image"]'),
      ogu: g('meta[property="og:url"]'), tw: g('meta[name="twitter:card"]'), twi: g('meta[name="twitter:image"]'),
      vp: g('meta[name="viewport"]'), manifest: document.querySelector('link[rel="manifest"]')?.href || '',
      icon: document.querySelector('link[rel="apple-touch-icon"]')?.href || '',
    };
  });
  check('link preview title + description', meta.ogt === 'Run Away From Aryan' && meta.ogd === 'Run Away From Aryan: an endless jetpack chase in your browser. Can you escape?', meta.ogt);
  check('link preview points at this address', meta.ogu === url && meta.ogi === url + 'og-image.jpg', meta.ogu);
  check('link preview image is an absolute URL', /^https?:\/\/.+\/og-image\.jpg$/.test(meta.ogi) && meta.twi === meta.ogi, meta.ogi);
  check('twitter card = summary_large_image', meta.tw === 'summary_large_image');
  check('viewport blocks zoom and covers the notch', /user-scalable=no/.test(meta.vp) && /viewport-fit=cover/.test(meta.vp));
  const assets = await P.evaluate(async (m) => {
    const out = {};
    for (const [k, u] of Object.entries(m)) {
      try { const r = await fetch(u); out[k] = `${r.status} ${r.headers.get('content-type') || ''}`; } catch (e) { out[k] = 'ERR'; }
    }
    return out;
  }, { manifest: meta.manifest, icon: meta.icon, favicon: new URL('favicon.svg', url).href });
  check('manifest + icons load', Object.values(assets).every((v) => v.startsWith('200')), JSON.stringify(assets));
  await P.screenshot({ path: `${outDir}/phone-menu.png` });
}

head('Touch controls');
{
  // a real swipe on the start screen starts the run
  await swipe(phone.cdp, 'up');
  check('swipe starts the game', (await state(P)) === 'playing');
  check('HUD is showing', (await visible(P, '#hud')) && (await visible(P, '#score')) && (await visible(P, '#meter')));
  check('first-run hint is showing', await visible(P, '#hint'));
  check('touch device: the hint says "SWIPE TO FLY"', (await text(P, '#hint-text')) === 'SWIPE TO FLY', await text(P, '#hint-text'));
  // Aryan is on screen, chasing, from the start of the run
  const chase = await P.evaluate(() => {
    const j = window.__jf; const was = j.game.manual; j.manual(true);
    const seen = [];
    for (let f = 1; f <= 120; f++) { j.tick(1 / 60); if (f % 20 === 0) { const L = j.layout(); const h = L.head; seen.push(L.chaserVisible && h.y0 >= 0 && h.y1 <= L.H && h.x0 >= 0 && h.x1 <= L.W); } }
    j.manual(was);
    return seen;
  });
  check('Aryan is fully on screen behind you within the first 2 seconds of the run', chase.every(Boolean), chase.join(','));
  await P.evaluate(() => window.__jf.manual(true));
  // the opening swipe only starts the run: you begin in the middle
  check('you start in the centre', eq(await cell(P), [1, 1]));

  const path = [['left', [0, 1]], ['up', [0, 2]], ['right', [1, 2]], ['right', [2, 2]], ['down', [2, 1]], ['down', [2, 0]], ['left', [1, 0]], ['left', [0, 0]], ['up', [0, 1]], ['right', [1, 1]]];
  const seen = new Set(['1,1']);
  let allOk = true;
  for (const [dir, want] of path) {
    await swipe(phone.cdp, dir);
    const got = await cell(P);
    seen.add(got.join(','));
    if (!eq(got, want)) { allOk = false; check(`swipe ${dir} → ${want}`, false, `got ${got}`); }
    await P.evaluate(() => window.T.ticks(3));
  }
  check('each swipe moves exactly one step (left, right, up, down)', allOk);
  check('all 9 positions reachable', seen.size === 9, `${seen.size}/9`);
  check('first-run hint hides after the first move', !(await visible(P, '#hint')));

  const settled = await P.evaluate(() => { window.T.ticks(14); const w = window.__jf.game.world; return [w.px, w.py]; });
  check('the pilot ends up exactly on the grid', Math.abs(settled[0]) < 0.01 && Math.abs(settled[1]) < 0.01, settled.map((v) => v.toFixed(3)).join(','));

  // detection happens while the finger is still down
  await swipe(phone.cdp, 'left', { end: false, len: 30, steps: 2 });
  check('move registers on touchmove, before the finger lifts', eq(await cell(P), [0, 1]));
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  // a long drag is still one step
  await swipe(phone.cdp, 'right', { len: 260, steps: 12 });
  check('a long swipe is still one step', eq(await cell(P), [1, 1]));

  // one touch, two directions: right then up
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 150, y: 600 }] });
  for (const [x, y] of [[170, 600], [200, 600], [200, 580], [200, 550]]) await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('one touch can chain two directions (right, then up)', eq(await cell(P), [2, 2]));

  // tiny movement = no move
  await swipe(phone.cdp, 'down', { len: 9, steps: 2 });
  check('a resting thumb (9 px) does not move you', eq(await cell(P), [2, 2]));

  // edge of the grid
  await swipe(phone.cdp, 'right');
  await swipe(phone.cdp, 'up');
  check('swiping into the edge keeps you in the grid', eq(await cell(P), [2, 2]));

  // swipes anywhere on the screen count, including over the HUD
  await swipe(phone.cdp, 'left', { x: 300, y: 120 });
  check('swipes work anywhere on screen', eq(await cell(P), [1, 2]));
  const th = await P.evaluate(() => window.__jf.game.input.threshold);
  check('swipe threshold is small', th >= 16 && th <= 30, `${th.toFixed(1)} px`);
}

head('Obstacles: every pattern, flown by the strict test pilot');
{
  const kindsSeen = new Set();
  const bad = [];
  for (const name of PATTERNS) {
    const r = await P.evaluate((name) => {
      const j = window.__jf, g = j.game, w = g.world;
      window.T.begin('endless', 9001, [name]);
      j.bot({}, false);
      const kinds = new Set();
      let maxLive = 0;
      window.T.until((w) => { for (const o of w.obs) kinds.add(o.kind); if (w.obs.length > maxLive) maxLive = w.obs.length; return w.dist > 520; });
      return { alive: w.alive, stumbles: w.stumbleCount, dist: Math.floor(w.dist), kinds: [...kinds], maxLive };
    }, name);
    r.kinds.forEach((k) => kindsSeen.add(k));
    if (!r.alive || r.stumbles > 0) bad.push(`${name}: alive=${r.alive} stumbles=${r.stumbles} at ${r.dist} m`);
  }
  check(`all ${PATTERNS.length} patterns can be flown clean`, bad.length === 0, bad.join('; '));
  check('all 10 obstacle types appear', kindsSeen.size === KINDS.length, [...kindsSeen].sort().map((k) => KINDS[k]).join(', '));
}

head('Lightning');
{
  const r = await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    const out = {};
    // 1) sit under the cloud: warning first, then the strike
    T.begin('endless', 77, ['storm']);
    T.until((w) => !!T.next(9));
    let o = T.next(9);
    T.goTo(o.lane, 1);
    let warnAt = -1, liveAt = -1;
    T.until((w) => {
      if (warnAt < 0 && o.warn > 0) warnAt = T.secondsTo(o);
      if (liveAt < 0 && o.live) liveAt = T.secondsTo(o);
      return false;
    }, 4000);
    out.warnAt = warnAt; out.liveAt = liveAt; out.state1 = g.state; out.kind = g.last ? g.last.kind : -1;
    // 2) leave the lane after the warning starts
    T.begin('endless', 77, ['storm']);
    T.until((w) => !!T.next(9));
    o = T.next(9);
    T.goTo(o.lane, 1);
    T.until(() => o.warn > 0.3);
    T.goTo(o.lane === 1 ? 0 : 1, 1);
    T.until((w) => w.dist > o.d + 6);
    out.dodged = w.alive && w.stumbleCount === 0;
    return out;
  });
  check('warning starts well before the strike', r.warnAt > 1.2 && r.liveAt > 0 && r.liveAt < 0.45, `warning ${r.warnAt.toFixed(2)} s out, strike ${r.liveAt.toFixed(2)} s out`);
  check('staying under the cloud gets you caught', r.state1 !== 'playing' && r.kind === 9);
  check('moving out after the warning is safe', r.dodged);
}

head('Coins, score, multiplier');
{
  const r = await P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    T.begin('endless', 31337);
    j.bot({ followCoins: true }, false);
    T.until((w) => w.dist > 720);
    T.ticks(2);
    return {
      coins: w.coinCount, score: w.score, dist: w.dist, mult: w.mult, alive: w.alive, near: w.nearCount,
      hudCoins: document.querySelector('#coin-count').textContent, hudMult: document.querySelector('#mult').textContent.trim(),
      hudScore: document.querySelector('#score').textContent.replace(/,/g, ''),
    };
  });
  check('coins are collected', r.coins > 10, `${r.coins} coins in ${Math.floor(r.dist)} m`);
  check('multiplier rises with distance', r.mult === 3, `x${r.mult} at ${Math.floor(r.dist)} m`);
  check('score = distance x multiplier + coins (+ bonuses)', r.score >= r.dist + r.coins * 10 && r.score > r.dist * 1.5, `${Math.floor(r.score)}`);
  check('HUD shows coins, multiplier, score', r.hudCoins === String(r.coins) && r.hudMult.includes(String(r.mult)) && Math.abs(Number(r.hudScore) - r.score) < 60, `${r.hudCoins} / ${r.hudMult} / ${r.hudScore}`);
}

head('Near miss');
{
  const r = await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    T.begin('endless', 5, ['tower']);
    T.until(() => !!T.next(0));
    const o = T.next(0);
    const [lane, row] = T.cellIn(o);
    T.goTo(lane, row);
    T.until(() => T.secondsTo(o) < 0.3);
    const before = w.score;
    w.input(lane === 0 ? 1 : 0); // dodge at the last moment
    T.until((w) => w.dist > o.d + o.hz + 2);
    return { alive: w.alive, near: w.nearCount, stumbles: w.stumbleCount, pops: window.__log.pops.slice(), gain: w.score - before };
  });
  check('a last-moment dodge counts as a close call', r.alive && r.near === 1 && r.stumbles === 0);
  check('"CLOSE!" pops up with a bonus', r.pops.some((p) => /^CLOSE! \+\d+$/.test(p)), r.pops.join(' | '));
  const early = await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    T.begin('endless', 5, ['tower']);
    T.until(() => !!T.next(0));
    const o = T.next(0);
    const [lane, row] = T.cellIn(o);
    T.goTo(lane, row);
    T.until(() => T.secondsTo(o) < 1.0);
    w.input(lane === 0 ? 1 : 0); // dodge early
    T.until((w) => w.dist > o.d + o.hz + 2);
    return w.nearCount;
  });
  check('an early dodge does not', early === 0);
}

head('Stumble → Aryan closes in → caught');
{
  const r = await P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    const out = {};
    // clip a flock of birds: stumble only
    T.begin('endless', 12, ['birds']);
    T.until(() => !!T.next(6));
    let o = T.next(6);
    T.goTo(...T.cellIn(o));
    T.until((w) => w.stumbleCount > 0 || w.dist > o.d + 8);
    out.stumbled = w.stumbleCount === 1 && w.alive;
    out.close = w.chaserClose;
    out.closeT = w.closeT;
    T.ticks(40);
    out.gap = w.chaserGap;
    out.meterClose = document.querySelector('#meter').classList.contains('close');
    out.banner = window.__log.banners.slice();
    // then fly clean: he drops back
    j.bot({}, false);
    const t0 = w.time;
    T.until((w) => !w.chaserClose, 2000);
    out.escapedAfter = w.time - t0;
    out.escaped = w.alive && !w.chaserClose;
    out.banner2 = window.__log.banners.slice();
    T.ticks(240);
    out.gapAfter = w.chaserGap;

    // second run: two stumbles in a row
    T.begin('endless', 12, ['birds']);
    let hits = 0;
    for (let k = 0; k < 6 && g.state === 'playing'; k++) {
      T.until(() => !!T.next(6));
      o = T.next(6);
      if (!o) break;
      T.until(() => T.secondsTo(o) < 1.2);
      T.goTo(...T.cellIn(o));
      const n = w.stumbleCount;
      T.until((w) => w.stumbleCount > n || w.dist > o.d + 8);
      if (w.stumbleCount > n) hits++;
    }
    out.caughtState = g.state;
    out.reason = w.caughtReason;
    out.hits = hits;
    return out;
  });
  check('clipping something makes you stumble, not crash', r.stumbled);
  check('Aryan closes in for a few seconds', r.close && r.closeT > 6 && r.gap < 5, `${r.closeT.toFixed(1)} s, ${r.gap.toFixed(1)} m behind`);
  check('HUD meter + warning banner react', r.meterClose && r.banner.some((b) => /RIGHT BEHIND YOU/.test(b)));
  check('fly clean and he drops back', r.escaped && r.escapedAfter > 5 && r.escapedAfter < 8 && r.gapAfter > 12 && r.banner2.some((b) => /LOST HIM/.test(b)), `after ${r.escapedAfter.toFixed(1)} s`);
  check('a second stumble while he is close = caught', r.caughtState !== 'playing' && r.reason === 1 && r.hits === 2, `state ${r.caughtState}, stumbles ${r.hits}`);
}

head('Direct crash → caught sequence → game over');
let firstScore = 0;
{
  await P.evaluate(() => { localStorage.clear(); });
  await load(P);
  const r = await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    T.begin('endless', 5, ['tower']);
    T.until(() => !!T.next(0));
    const o = T.next(0);
    T.goTo(...T.cellIn(o));
    T.until(() => false, 3000);
    const out = { state: g.state, reason: w.caughtReason, stumbles: w.stumbleCount, hudHidden: document.querySelector('#hud').classList.contains('hidden') };
    T.ticks(34);
    out.zoom = !document.querySelector('#facezoom').classList.contains('hidden');
    out.timeScale = g.timeScale;
    return out;
  });
  check('flying straight into a building = caught on the spot', r.state === 'caught' && r.reason === 0 && r.stumbles === 0);
  check("caught moment: Aryan's face zooms in", r.zoom);
  await P.waitForTimeout(150);
  await P.screenshot({ path: `${outDir}/phone-caught.png` });
  await P.evaluate(() => window.T.finishCaught());
  await P.waitForTimeout(1300);
  await P.evaluate(() => window.T.ticks(50));
  const o = await P.evaluate(() => {
    const g = window.__jf.game;
    const q = (s) => (document.querySelector(s)?.textContent || '').trim();
    return {
      state: g.state, title: q('#over-title'), cause: q('#over-cause'), score: q('#over-score'), mode: q('#over-mode'),
      badges: [...document.querySelectorAll('#over-badges .badge')].map((b) => b.textContent.trim()),
      coins: q('#st-coins'), dist: q('#st-dist'), best: q('#st-best'), real: g.last.score,
      again: !!document.querySelector('#btn-again'), share: !!document.querySelector('#btn-share'),
      credit: document.querySelector('#credit-over').href, creditTarget: document.querySelector('#credit-over').target,
      saved: JSON.parse(localStorage.getItem('run-away-from-aryan:v1') || '{}'),
    };
  });
  firstScore = o.real;
  check('game over screen says "ARYAN CAUGHT YOU 😤"', o.state === 'over' && o.title === 'ARYAN CAUGHT YOU 😤', o.title);
  check('it says what caught you: "You hit … Aryan caught up."', /^You (hit|clipped|got hit by) .+\. Aryan caught up\.$/.test(o.cause), o.cause);
  check('score, coins, distance shown', Number(o.score.replace(/,/g, '')) === o.real && o.real > 0 && Number(o.dist.replace(/,/g, '')) > 100, `${o.score} pts, ${o.dist} m`);
  check('"NEW BEST!" on a first run', o.badges.includes('NEW BEST!'), o.badges.join(' | '));
  check('Play again + Share buttons', o.again && o.share && (await visible(P, '#btn-again')) && (await visible(P, '#btn-share')));
  check('credit link on game over', o.credit === 'https://instagram.com/thearyanpunj' && o.creditTarget === '_blank');
  check('best score saved on the device', JSON.stringify(o.saved).includes(String(o.real)), JSON.stringify(o.saved).slice(0, 120));
  await P.screenshot({ path: `${outDir}/phone-over.png` });

  // instant restart
  const t = await P.evaluate(() => {
    const g = window.__jf.game;
    const t0 = performance.now();
    document.querySelector('#btn-again').click();
    return { ms: performance.now() - t0, state: g.state, dist: g.world.dist, overHidden: document.querySelector('#over').classList.contains('hidden') };
  });
  check('Play again restarts instantly', t.state === 'playing' && t.overHidden && t.ms < 50, `${t.ms.toFixed(1)} ms`);

  // a worse run is not a new best
  const o2 = await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    T.until(() => !!T.next());
    const o = T.next();
    T.goTo(...T.cellIn(o));
    T.until(() => T.secondsTo(o) < 0.2);
    w.score = 3; // (make sure this run scores less)
    T.until(() => false, 3000);
    T.finishCaught();
    return { state: g.state, badges: [...document.querySelectorAll('#over-badges .badge')].map((b) => b.textContent.trim()), best: document.querySelector('#st-best').textContent.replace(/,/g, '') };
  });
  check('a lower score is not a new best; best is kept', o2.state === 'over' && !o2.badges.includes('NEW BEST!') && Number(o2.best) === firstScore, `best ${o2.best}`);
}

head('Saved after a refresh');
{
  await P.evaluate(() => { window.__jf.game.home(); window.__jf.game.setMode('daily'); window.__jf.game.toggleMute(); });
  await load(P);
  const r = await P.evaluate(() => ({
    best: (document.querySelector('#your-best').textContent || '').replace(/,/g, ''), mode: window.__jf.game.mode, muted: window.__jf.game.audio.muted,
    dailySel: document.querySelector('#mode-daily').classList.contains('on') || document.querySelector('#mode-daily').getAttribute('aria-pressed') === 'true',
  }));
  check('mode choice is remembered', r.mode === 'daily' && r.dailySel);
  check('mute is remembered', r.muted === true);
  await P.evaluate(() => window.__jf.game.setMode('endless'));
  const best = await text(P, '#your-best');
  check('best score is remembered', Number(best.replace(/,/g, '')) === firstScore, best);
  await P.evaluate(() => window.__jf.game.toggleMute());
  check('un-mute works', (await P.evaluate(() => window.__jf.game.audio.muted)) === false);
}

head('Mute button');
{
  await P.locator('#btn-mute').tap();
  const m1 = await P.evaluate(() => ({ muted: window.__jf.game.audio.muted, saved: JSON.parse(localStorage.getItem('run-away-from-aryan:v1')).muted }));
  check('tapping the speaker mutes and saves it', m1.muted && m1.saved);
  await P.locator('#btn-mute').tap();
  const m2 = await P.evaluate(() => ({ muted: window.__jf.game.audio.muted, ctx: window.__jf.game.audio.ready }));
  check('tapping again un-mutes', !m2.muted);
}

head('Power-ups');
{
  const r = await P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    const out = {};
    // speed boost: fly straight through everything
    T.begin('endless', 808, ['skyline', 'twoTowers', 'billboardTall']);
    T.until((w) => w.dist > 110);
    w.grant(0);
    T.ticks(3);
    out.boostHud = !document.querySelector('#pw-boost').classList.contains('hidden');
    out.banner = window.__log.banners.slice();
    const v0 = w.baseSpeed;
    T.ticks(30);
    out.faster = w.speed / v0;
    T.until((w) => w.boostT <= 0, 2000);
    out.smashed = w.smashCount;
    out.aliveAfterBoost = w.alive;
    out.boostLasted = w.time;
    T.ticks(50);
    out.aliveAfterLanding = w.alive && w.stumbleCount === 0;
    out.boostHudAfter = !document.querySelector('#pw-boost').classList.contains('hidden');
    out.pops = window.__log.pops.filter((p) => /SMASH/.test(p)).length;

    // shield: absorbs one direct hit
    T.begin('endless', 5, ['tower']);
    w.grant(1);
    T.ticks(2);
    out.shieldHud = !document.querySelector('#pw-shield').classList.contains('hidden');
    T.until(() => !!T.next(0));
    let o = T.next(0);
    T.goTo(...T.cellIn(o));
    T.until((w) => !w.shield, 3000);
    out.shieldSaved = w.alive && !w.shield && g.state === 'playing' && !w.chaserClose;
    T.ticks(90); // mercy runs out
    T.until(() => !!T.next(0));
    o = T.next(0);
    T.until(() => T.secondsTo(o) < 1.0);
    T.goTo(...T.cellIn(o));
    T.until(() => false, 3000);
    out.secondHit = g.state;

    // shield also blocks one stumble
    T.begin('endless', 12, ['birds']);
    w.grant(1);
    T.until(() => !!T.next(6));
    o = T.next(6);
    T.goTo(...T.cellIn(o));
    T.until((w) => !w.shield || w.dist > o.d + 8, 3000);
    out.shieldStumble = w.alive && !w.shield && !w.chaserClose;

    // pick-ups appear on a normal course and the coin trail leads through them
    T.begin('endless', 31337);
    j.bot({ followCoins: true }, false);
    let sawBoost = false, sawShield = false, picks = 0;
    T.until((w) => { if (w.boostT > 0) sawBoost = true; if (w.shield) sawShield = true; if (w.picks.length > picks) picks = w.picks.length; return w.dist > 4200; }, 12000);
    out.natural = { sawBoost, sawShield, alive: w.alive, dist: Math.floor(w.dist) };
    return out;
  });
  check('Speed Boost: indicator + banner', r.boostHud && r.banner.includes('SPEED BOOST!'));
  check('Speed Boost: faster and smashes through obstacles', r.faster > 1.5 && r.smashed > 0 && r.aliveAfterBoost && r.pops > 0, `x${r.faster.toFixed(2)} speed, ${r.smashed} smashed`);
  check('Speed Boost: lands safely when it ends', r.aliveAfterLanding && !r.boostHudAfter);
  check('Shield: indicator shows', r.shieldHud);
  check('Shield: absorbs one direct hit', r.shieldSaved);
  check('...and only one', r.secondHit !== 'playing');
  check('Shield: also blocks one stumble', r.shieldStumble);
  check('power-ups turn up during a normal run', r.natural.sawBoost && r.natural.sawShield, JSON.stringify(r.natural));
}

head("Aryan's best: 9,217");
{
  const r = await P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    T.begin('endless', 2024);
    T.ticks(2); // (the HUD is filled in by the first frame of the run)
    const best = w.aryanBest;
    const noGateAtStart = w.gateD < 0;
    const target0 = document.querySelector('#target').textContent;
    w.score = best - 320; // (flying 9,000 points takes minutes: start close to his score)
    j.bot({}, false);
    T.until((w) => w.gateD > 0, 4000);
    const gateAhead = w.gateD - w.dist;
    let early = false;
    T.until((w) => { if (w.beatAryan && w.score < best + 1) early = true; return w.beatAryan; }, 6000);
    const score = w.score;
    T.ticks(3);
    const out = { best, noGateAtStart, gateAhead, target0, early, beat: w.beatAryan, score, gate: j.info().gate, banners: window.__log.banners.slice(), targetDone: document.querySelector('#target').classList.contains('done') };
    j.bot(null);
    T.until(() => false, 6000);
    T.finishCaught();
    out.state = g.state;
    out.badges = [...document.querySelectorAll('#over-badges .badge')].map((b) => b.textContent.trim());
    return out;
  });
  check("the score to beat is Aryan's own 9,217", r.best === 9217, String(r.best));
  check('his score is shown as a target in the HUD', r.target0 === "ARYAN'S BEST 9,217", r.target0);
  check('a banner appears in the sky where you pass his score, with his score on it', r.noGateAtStart && r.gateAhead > 40 && r.gate === "ARYAN'S BEST 9,217" && r.banners.some((b) => /ARYAN'S BEST AHEAD/.test(b)), `${r.gateAhead.toFixed(0)} m ahead, "${r.gate}"`);
  check('"YOU BEAT ARYAN 🏆" celebration mid-run, only above 9,217', r.beat && !r.early && r.score >= 9218 && r.banners.includes('YOU BEAT ARYAN 🏆') && r.targetDone, `at ${r.score.toFixed(1)}`);
  check('"YOU BEAT ARYAN 🏆" on the game over screen', r.state === 'over' && r.badges.includes('YOU BEAT ARYAN 🏆'), r.badges.join(' | '));
  await P.waitForTimeout(1200);
  await P.evaluate(() => window.T.ticks(50));
  await P.screenshot({ path: `${outDir}/phone-over-beat.png` });
}

head('Daily course');
let dailySig = '';
{
  const sig = () => P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    j.manual(true); j.bot(null); j.only(null); j.seed(null);
    if (g.state !== 'menu') g.home();
    g.setMode('daily');
    g.startRun();
    w.course.ensure(3000);
    const c = w.course;
    const all = [...w.obs, ...c.obs.slice(c.obHead)].filter((o) => o.d < 2500).map((o) => `${o.kind}:${o.d.toFixed(1)}:${o.lane}:${o.row}`);
    return { seed: g.seed, dateKey: g.dateKey, n: all.length, sig: all.join('|'), mode: document.querySelector('#over-mode') ? g.mode : '' };
  });
  const a = await sig();
  const b = await sig();
  await load(P);
  const c = await sig();
  const toronto = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  check("seed comes from today's date in Toronto", a.dateKey === toronto, `${a.dateKey} → seed ${a.seed}`);
  check('identical course on every run', a.n > 60 && a.sig === b.sig && a.seed === b.seed, `${a.n} obstacles compared`);
  check('identical after a page reload', a.sig === c.sig);
  dailySig = a.sig;
  const e = await P.evaluate(() => {
    const j = window.__jf, g = j.game;
    j.seed(null);
    g.home(); g.setMode('endless');
    const seeds = [];
    for (let i = 0; i < 3; i++) { g.startRun(); seeds.push(g.seed); }
    g.home();
    return { seeds, label: document.querySelector('#daily-date').textContent };
  });
  check('endless is a new sky every run', new Set(e.seeds).size === 3, e.seeds.join(', '));
  check('start screen shows the daily date', /\w{3} \d{1,2}/.test(e.label), e.label);
  // daily scores are kept apart from endless ones
  const d = await P.evaluate(() => {
    const g = window.__jf.game;
    g.setMode('daily');
    const daily = document.querySelector('#your-best').textContent;
    g.setMode('endless');
    return { daily, endless: document.querySelector('#your-best').textContent };
  });
  check('daily best and endless best are separate', d.daily !== d.endless, `daily ${d.daily} / endless ${d.endless}`);
}

head('Pause');
{
  await P.evaluate(() => { const j = window.__jf; j.manual(false); j.seed(4242); j.only(null); j.bot({}, false); j.game.startRun(); });
  await P.waitForTimeout(700);
  await P.locator('#btn-pause').tap();
  const d1 = await P.evaluate(() => window.__jf.game.world.dist);
  await P.waitForTimeout(450);
  const p = await P.evaluate(() => ({ state: window.__jf.game.state, dist: window.__jf.game.world.dist }));
  check('pause button freezes the run', p.state === 'paused' && p.dist === d1 && (await visible(P, '#pause')));
  await P.screenshot({ path: `${outDir}/phone-pause.png` });
  await P.locator('#btn-resume').tap();
  check('resume counts down 3-2-1 first', (await state(P)) === 'resuming' && (await visible(P, '#countdown')), await text(P, '#countdown'));
  await P.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 4000 });
  await P.waitForTimeout(300);
  const d3 = await P.evaluate(() => window.__jf.game.world.dist);
  check('...then the run continues', d3 > d1);

  // auto-pause when the tab is hidden / the window loses focus
  await P.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const h = await P.evaluate(() => ({ state: window.__jf.game.state, audio: window.__jf.game.audio.ctx ? window.__jf.game.audio.ctx.state : 'none' }));
  check('auto-pause when the tab is hidden', h.state === 'paused', `audio context: ${h.audio}`);
  await P.evaluate(() => {
    delete document.hidden; delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  check('stays paused when you come back (no surprise restart)', (await state(P)) === 'paused');
  await P.locator('#btn-resume').tap();
  await P.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 4000 });
  await P.evaluate(() => window.dispatchEvent(new Event('blur')));
  check('auto-pause when the window loses focus', (await state(P)) === 'paused');
  await P.locator('#btn-restart').tap();
  check('restart from the pause menu', (await state(P)) === 'playing' && (await P.evaluate(() => window.__jf.game.world.dist)) < 30);
  await P.evaluate(() => window.__jf.game.pause());
  await P.locator('#btn-home').tap();
  check('home from the pause menu', (await state(P)) === 'menu' && (await visible(P, '#menu')));
}

head('Share your score');
{
  // finish a run so there is something to share
  await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    T.begin('endless', 5, ['tower']);
    window.__jf.bot({}, false);
    T.until((w) => w.dist > 420);
    window.__jf.bot(null);
    T.until(() => false, 4000);
    T.finishCaught();
  });
  const score = await P.evaluate(() => window.__jf.game.last.score);
  // 1) the phone share sheet (Web Share API with the image as a file)
  await P.evaluate(() => {
    window.__shared = null;
    navigator.canShare = (d) => !!(d && d.files && d.files.length);
    navigator.share = async (d) => { window.__shared = { text: d.text, title: d.title, files: d.files.map((f) => ({ name: f.name, type: f.type, size: f.size })) }; };
  });
  await P.locator('#btn-share').tap();
  await P.waitForFunction(() => window.__shared !== null, null, { timeout: 5000 }).catch(() => {});
  const shared = await P.evaluate(() => window.__shared);
  const link = url; // the game's own address, without ?debug
  const wantText = `I scored ${score.toLocaleString('en-US')} in Run Away From Aryan 🚀 Can you escape? ${link}`;
  check('share sheet gets the score card as an image file', !!shared && shared.files.length === 1 && shared.files[0].type === 'image/png' && shared.files[0].size > 40000, shared ? `${(shared.files[0].size / 1024).toFixed(0)} KB ${shared.files[0].name}` : 'no share call');
  check('share text has the score and the game link', !!shared && shared.text === wantText, shared ? shared.text : '');
  check('no fallback dialog when the share sheet works', !(await visible(P, '#share')));

  // 2) no share sheet: download + copy fallback
  await P.evaluate(() => { navigator.share = undefined; navigator.canShare = undefined; });
  await P.locator('#btn-share').tap();
  await P.waitForFunction(() => !document.querySelector('#share').classList.contains('hidden'), null, { timeout: 5000 }).catch(() => {});
  const fb = await P.evaluate(async () => {
    const img = document.querySelector('#share-img');
    if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; });
    const a = document.querySelector('#btn-download');
    return { visible: !document.querySelector('#share').classList.contains('hidden'), w: img.naturalWidth, h: img.naturalHeight, text: document.querySelector('#share-text').textContent, href: a.href.slice(0, 5), download: a.download };
  });
  check('fallback dialog shows the score card', fb.visible && fb.w === 1080 && fb.h === 1350, `${fb.w}x${fb.h}`);
  check('fallback: save-image button downloads a PNG', fb.href === 'blob:' && /\.png$/.test(fb.download), fb.download);
  check('fallback: text has the score and the game link', fb.text === wantText, fb.text);
  await P.locator('#btn-copy').tap();
  await P.waitForTimeout(250);
  const clip = await P.evaluate(() => navigator.clipboard.readText()).catch(() => '(clipboard not readable)');
  check('fallback: copy button copies the text', clip === wantText, clip.slice(0, 60));
  check('fallback: confirmation toast', await visible(P, '#toast'), await text(P, '#toast'));
  await P.screenshot({ path: `${outDir}/phone-share.png` });
  // save the card itself for review
  const b64 = await P.evaluate(() => window.__jf.game.sharer.card.toDataURL('image/png').split(',')[1]);
  fs.writeFileSync(`${outDir}/share-card.png`, Buffer.from(b64, 'base64'));
  await P.locator('#btn-share-close').tap();
  check('dialog closes', !(await visible(P, '#share')));
  await P.locator('#btn-home2').tap();
  check('home button on game over', (await state(P)) === 'menu');
}

head('Rotating the phone');
{
  await P.evaluate(() => { const j = window.__jf; j.manual(false); j.seed(4242); j.bot({}, false); j.game.startRun(); });
  await P.waitForTimeout(300);
  await P.setViewportSize({ width: 844, height: 390 });
  await P.waitForTimeout(500);
  const r1 = { rotate: await visible(P, '#rotate'), state: await state(P) };
  check('sideways: a clean "rotate your phone" card, and the run pauses', r1.rotate && r1.state === 'paused', `state ${r1.state}`);
  await P.screenshot({ path: `${outDir}/phone-rotated.png` });
  await P.setViewportSize({ width: 390, height: 844 });
  await P.waitForTimeout(500);
  check('upright again: card goes away, game waits on pause', !(await visible(P, '#rotate')) && (await state(P)) === 'paused' && (await visible(P, '#pause')));
  const canvas = await P.evaluate(() => { const c = document.querySelector('#game'); return [c.clientWidth, c.clientHeight, window.innerWidth, window.innerHeight]; });
  check('canvas fills the screen again', canvas[0] === canvas[2] && canvas[1] === canvas[3], canvas.join('x'));
  await P.evaluate(() => window.__jf.game.home());
}

head('Rapid swiping (real-time, 300 swipes through the touch pipeline)');
{
  await P.evaluate(() => { const j = window.__jf; j.manual(false); j.bot(null); j.seed(99); j.only(null); j.game.startRun(); });
  const dirs = ['left', 'right', 'up', 'down'];
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  let runs = 0, bad = 0;
  for (let i = 0; i < 300; i++) {
    await swipe(phone.cdp, dirs[(rnd() * 4) | 0], { x: 60 + rnd() * 270, y: 200 + rnd() * 500, len: 26 + rnd() * 60, steps: 1 + ((rnd() * 3) | 0) });
    if (i % 25 === 24) {
      const st = await P.evaluate(() => { const g = window.__jf.game, w = g.world; return { s: g.state, lane: w.lane, row: w.row, px: w.px, py: w.py }; });
      if (st.lane < 0 || st.lane > 2 || st.row < 0 || st.row > 2 || Math.abs(st.px) > 2.01 || Math.abs(st.py) > 2.01) bad++;
      if (st.s === 'over') { runs++; await P.locator('#btn-again').tap(); }
    }
  }
  const st = await P.evaluate(() => ({ s: window.__jf.game.state, swipes: window.__jf.game.input.swipes }));
  check('no errors, never leaves the grid', bad === 0 && pageErrors.length === 0, `${st.swipes} swipes registered, ${runs} restarts, state ${st.s}`);
  await P.evaluate(() => window.__jf.game.home());
}

head('A whole run through real touch swipes (autopilot swiping on the canvas)');
{
  const r = await P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    T.begin('endless', 20261217);
    const before = g.input.swipes;
    j.bot({ followCoins: true }, 'touch');
    T.until((w) => w.dist > 3300, 12000);
    return { alive: w.alive, dist: Math.floor(w.dist), stumbles: w.stumbleCount, swipes: g.input.swipes - before, score: Math.floor(w.score), speed: w.baseSpeed };
  });
  check('3.3 km flown with nothing but swipes, up to top speed', r.alive && r.stumbles === 0 && r.swipes > 50 && r.speed > 56, JSON.stringify(r));
  await P.evaluate(() => { window.__jf.bot(null); window.__jf.game.home(); });
}

// =====================================================================================================
const desk = await open('desktop');
const D = desk.page;
await load(D);

head('Desktop (1366x768, keyboard)');
{
  check('desktop: the main button says "CLICK OR PRESS SPACE TO START"', (await text(D, '#start-text')) === 'CLICK OR PRESS SPACE TO START', await text(D, '#start-text'));
  check('desktop: the hint mentions the keys', /ARROW KEYS/.test(await text(D, '#hint-text')), await text(D, '#hint-text'));
  await D.screenshot({ path: `${outDir}/desktop-menu.png` });
  await D.keyboard.press('Space');
  check('Space starts the game', (await state(D)) === 'playing');
  await D.evaluate(() => window.__jf.manual(true));
  const seq = [['ArrowLeft', [0, 1]], ['ArrowUp', [0, 2]], ['ArrowRight', [1, 2]], ['ArrowDown', [1, 1]], ['KeyA', [0, 1]], ['KeyW', [0, 2]], ['KeyD', [1, 2]], ['KeyS', [1, 1]]];
  let ok = true;
  for (const [key, want] of seq) {
    await D.keyboard.press(key);
    const got = await cell(D);
    if (!eq(got, want)) { ok = false; check(`${key} → ${want}`, false, `got ${got}`); }
    await D.evaluate(() => window.T.ticks(3));
  }
  check('arrow keys and WASD move one step each', ok);
  await D.keyboard.down('ArrowLeft');
  for (let i = 0; i < 6; i++) await D.keyboard.down('ArrowLeft'); // key repeat
  await D.keyboard.up('ArrowLeft');
  check('holding a key does not repeat', eq(await cell(D), [0, 1]));
  await D.evaluate(() => window.__jf.manual(false));
  await D.keyboard.press('KeyP');
  check('P pauses', (await state(D)) === 'paused');
  await D.keyboard.press('Escape');
  check('Esc resumes (with countdown)', (await state(D)) === 'resuming');
  await D.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 4000 });
  await D.keyboard.press('KeyM');
  check('M mutes', await D.evaluate(() => window.__jf.game.audio.muted));
  await D.keyboard.press('KeyM');
  // mouse drag works as a swipe
  await D.evaluate(() => { window.__jf.manual(true); window.T.goTo(1, 1); });
  await D.mouse.move(600, 400); await D.mouse.down(); await D.mouse.move(680, 400, { steps: 4 }); await D.mouse.up();
  check('dragging the mouse works as a swipe', eq(await cell(D), [2, 1]));
  // crash, then restart with the keyboard
  await D.evaluate(() => { const T = window.T; T.until(() => !!T.next()); const o = T.next(); T.goTo(...T.cellIn(o)); T.until(() => false, 6000); T.finishCaught(); });
  check('game over on desktop', (await state(D)) === 'over');
  await D.waitForTimeout(900);
  await D.evaluate(() => window.T.ticks(50));
  await D.screenshot({ path: `${outDir}/desktop-over.png` });
  await D.keyboard.press('Enter');
  check('Enter plays again', (await state(D)) === 'playing');
  await D.evaluate(() => { const j = window.__jf; j.bot({ followCoins: true }, true); window.T.until((w) => w.dist > 1500, 8000); });
  const k = await D.evaluate(() => { const w = window.__jf.game.world; return { alive: w.alive, dist: Math.floor(w.dist), stumbles: w.stumbleCount }; });
  check('1.5 km flown through real key presses', k.alive && k.stumbles === 0, JSON.stringify(k));
  await D.screenshot({ path: `${outDir}/desktop-play.png` });
  check('no "rotate" card on a laptop', !(await visible(D, '#rotate')));
  const dd = await D.evaluate(() => {
    const j = window.__jf, g = j.game, w = g.world;
    j.manual(true); j.bot(null); j.only(null); j.seed(null);
    g.home(); g.setMode('daily'); g.startRun();
    w.course.ensure(3000);
    const c = w.course;
    return [...w.obs, ...c.obs.slice(c.obHead)].filter((o) => o.d < 2500).map((o) => `${o.kind}:${o.d.toFixed(1)}:${o.lane}:${o.row}`).join('|');
  });
  check('daily course is the same on phone and desktop', dd === dailySig && dd.length > 100);
}

head('Privacy + errors');
check('no requests to any other server (no tracking, no analytics, no fonts, no CDNs)', foreign.size === 0, [...foreign].slice(0, 5).join(', '));
check('nothing stored except the local save', await D.evaluate(() => Object.keys(localStorage).every((k) => k === 'run-away-from-aryan:v1') && document.cookie === ''), await D.evaluate(() => Object.keys(localStorage).join(',')));
check('no console errors or exceptions during the whole session', pageErrors.length === 0, [...new Set(pageErrors)].slice(0, 6).join(' || '));

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('\nFAILED:');
  for (const f of failed) console.log(`  ✖ [${f.section}] ${f.name}${f.detail ? `  (${f.detail})` : ''}`);
  process.exit(1);
}
