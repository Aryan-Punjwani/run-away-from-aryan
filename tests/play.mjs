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
import sharp from 'sharp';
import { fmt, forge, rect, rot13, settled, swipe, tapAt } from './lib.mjs';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const outDir = process.argv[3] || 'shots/tests';
fs.mkdirSync(outDir, { recursive: true });

const results = [];
let section = '';
function check(name, ok, detail = '') {
  results.push({ section, name, ok: !!ok, detail });
  console.log(`  ${ok ? '✔' : '✖'} ${name}${detail ? `  (${detail})` : ''}`);
}
// SECTIONS="wall,heights" runs only the sections whose title contains one of these words (for quick re-runs)
const onlySections = (process.env.SECTIONS || '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
function head(s) {
  section = s;
  const run = !onlySections.length || onlySections.some((v) => s.toLowerCase().includes(v));
  console.log(`\n${s}${run ? '' : '  (skipped)'}`);
  return run;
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

async function load(page, addr = url + '?debug') {
  await page.goto(addr, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 30000 });
  // helpers that live in the page
  await page.evaluate(() => {
    const j = window.__jf, g = j.game, ui = g.ui;
    const log = (window.__log = { pops: [], banners: [], thuds: 0, bumps: 0 });
    const pop = ui.pop.bind(ui), ban = ui.banner.bind(ui);
    ui.pop = (t, ...a) => { log.pops.push(t); return pop(t, ...a); };
    ui.banner = (t, ...a) => { log.banners.push(t); return ban(t, ...a); };
    const thud = g.audio.thud.bind(g.audio), bump = g.audio.bump.bind(g.audio);
    g.audio.thud = () => { log.thuds++; return thud(); };
    g.audio.bump = () => { log.bumps++; return bump(); };
    let ghost = false;
    const T = (window.T = {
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
        log.thuds = 0;
        log.bumps = 0;
        ghost = false;
      },
      /**
       * Nothing can hit the pilot from here on (every obstacle counts as already passed through): for tests
       * about the walls and the look of things, not about collisions. Ends with the next begin() or crashNow().
       */
      ghost() { ghost = true; g.beforeStep = () => { for (const o of g.world.obs) o.hit = true; }; },
      /** The course of the run that has just begun, as text (the first 2.5 km), to compare two runs. */
      sig() {
        const w = g.world, c = w.course;
        c.ensure(3000);
        return [...w.obs, ...c.obs.slice(c.obHead)].filter((o) => o.d < 2500).map((o) => `${o.kind}:${o.d.toFixed(1)}:${o.lane}:${o.row}`).join('|');
      },
      /** Steer into the next thing in the sky until Aryan has you, then on to the game-over card. */
      crashNow() {
        j.bot(null);
        const w = g.world;
        if (ghost) { ghost = false; for (const o of w.obs) o.hit = false; }
        let n = 0;
        while (g.state === 'playing' && n++ < 6000) {
          w.shield = false; w.boostT = 0;
          const o = T.next();
          if (o && T.secondsTo(o) < 1.2) { const [l, r] = T.cellIn(o); if (w.lane !== l || w.row !== r) T.goTo(l, r); }
          if (g.state === 'playing') j.tick(1 / 60);
        }
        T.finishCaught();
      },
      /** A lane that is free at this height in the next row of obstacles (-1: that height is blocked right across). */
      freeLane(row) {
        const w = g.world, rows = w.course.rows;
        for (let i = w.course.rowHead; i < rows.length; i++) {
          const r = rows[i];
          if (r.front - w.dist <= 0.5 || r.mask === 0) continue;
          for (const lane of [1, 0, 2]) if (!((r.mask >> (row * 3 + lane)) & 1)) return lane;
          return -1;
        }
        return 1;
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
        for (const o of w.obs) if ((kind === undefined || o.kind === kind) && (ghost || !o.hit) && o.d - o.hz > w.dist + 0.5 && (!best || o.d < best.d)) best = o;
        return best;
      },
      /** A blocked cell of an obstacle → [lane, row]. */
      cellIn(o) {
        for (let c = 0; c < 9; c++) if (o.mask & (1 << c)) return [c % 3, (c / 3) | 0];
        return [1, 1];
      },
      secondsTo(o) { const w = g.world; return (o.d - o.hz - 0.4 - w.dist) / w.speed; },
      finishCaught() { let n = 0; while (g.state === 'caught' && n++ < 400) j.tick(1 / 60); j.tick(1 / 60, 30); },
    });
  });
}

// ---- the three height colours, as the request describes them (LOW orange, MID white-yellow, TOP cyan)
const ROW_HEX = ['#ff7a1a', '#fff2a6', '#2fdcff'];
const ROW_NAME = ['LOW', 'MID', 'TOP'];
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const ROW_RGB = ROW_HEX.map(hexRgb);
const cdist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The page as pixels. `at(x, y)` takes device pixels (2 per CSS pixel on the test phone) and returns [r, g, b]. */
async function pixels(page, dpr = 2) {
  const buf = await page.screenshot();
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (dx, dy) => {
    const x = Math.max(0, Math.min(info.width - 1, Math.round(dx))), y = Math.max(0, Math.min(info.height - 1, Math.round(dy)));
    const i = (y * info.width + x) * 3;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { buf, w: info.width, h: info.height, dpr, at };
}
/** The pixel closest to one of the height colours on a short line through (x, y): which colour, and how close (0 = exact). */
function nearestRow(img, x, y, rad, dirx, diry) {
  let best = { row: -1, d: 1e9 };
  for (let k = -rad; k <= rad; k++) {
    const px = img.at(x + k * dirx, y + k * diry);
    for (let r = 0; r < 3; r++) { const d = cdist(px, ROW_RGB[r]); if (d < best.d) best = { row: r, d }; }
  }
  return best;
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

if (head('Start screen (iPhone 390x844)')) {
  check('page title is "Run Away From Aryan"', (await P.title()) === 'Run Away From Aryan');
  check('menu is showing', await visible(P, '#menu'));
  check('title text', (await text(P, '#title')).replace(/\s+/g, ' ').startsWith('RUN AWAY FROM ARYAN'));
  const ab = await text(P, '#aryan-best');
  check(`"ARYAN'S BEST" shows 9,217`, ab === '9,217' && (await visible(P, '#aryan-best')), ab);
  const stale = await P.evaluate(() => ({ note: !!document.querySelector('#aryan-note'), html: /hasn.{0,6}t played/i.test(document.documentElement.innerHTML), dash: /[—–-]/.test(document.querySelector('#aryan-best').textContent) }));
  check(`no "Aryan hasn't played yet" anywhere on the page`, !stale.note && !stale.html && !stale.dash, JSON.stringify(stale));
  const face = await P.evaluate(() => { const L = window.__jf.layout(); return { ok: L.head.y0 >= L.title.y1 - 2 && L.head.y1 <= L.bests.y0 + 2 && L.head.x0 >= 0 && L.head.x1 <= L.W, head: L.head, title: L.title.y1, bests: L.bests.y0 }; });
  check("Aryan's face is fully visible between the title and the score boxes", face.ok, `face ${face.head.y0}..${face.head.y1}, title ends ${face.title}, boxes start ${face.bests}`);
  check('shows your best', (await text(P, '#your-best')) === '0');
  check('mode buttons', (await visible(P, '#mode-daily')) && (await visible(P, '#mode-endless')));
  check('touch device: the main button says "TAP TO START"', (await text(P, '#start-text')) === 'TAP TO START', await text(P, '#start-text'));
  const touchy = await P.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, points: navigator.maxTouchPoints }));
  check('...decided from pointer: coarse / maxTouchPoints', touchy.coarse && touchy.points > 0, JSON.stringify(touchy));
  const sb = await rect(P, '#btn-start');
  check('the start button is big and fully on screen', sb.h >= 56 && sb.w >= 260 && sb.x >= 0 && sb.r <= 390 && sb.b <= 844, `${Math.round(sb.w)}x${Math.round(sb.h)} px`);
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

if (head('Starting the game: a tap on the button, or a swipe anywhere (real touch events)')) {
  const started = () => P.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 1500 }).then(() => true, () => false);
  /** Back to the start screen, running in real time. Returns how many runs have been started so far. */
  const menu = async () => {
    await P.evaluate(() => { const j = window.__jf; j.manual(false); j.bot(null); j.only(null); j.seed(4242); if (j.game.state !== 'menu') j.game.home(); });
    await P.waitForTimeout(80);
    return P.evaluate(() => window.__jf.game.runs);
  };
  /** Freeze the run that just began and report where the pilot is. */
  const pilot = () => P.evaluate(() => {
    const j = window.__jf, g = j.game, w = g.world;
    j.manual(true); j.tick(1 / 60, 4);
    return { state: g.state, lane: w.lane, row: w.row, px: w.px, py: w.py, runs: g.runs, bumps: w.wallBumps, stumbles: w.stumbleCount, mode: g.mode, muted: g.audio.muted };
  });
  const centred = (q) => q.state === 'playing' && q.lane === 1 && q.row === 1 && Math.abs(q.px) < 0.01 && Math.abs(q.py) < 0.01 && q.bumps === 0 && q.stumbles === 0;

  // ---- taps
  let runs = await menu();
  let b = await rect(P, '#btn-start');
  await tapAt(phone.cdp, b.cx, b.cy);
  let ok = await started();
  let q = await pilot();
  check('a tap on "TAP TO START" starts the game', ok && q.runs === runs + 1, `runs ${runs} → ${q.runs}`);
  check('...and the tap is not a move: the pilot is in the centre', centred(q), `${q.lane},${q.row}`);

  const spots = [[0.04, 0.15], [0.96, 0.15], [0.04, 0.85], [0.96, 0.85], [0.5, 0.05], [0.5, 0.95], [0.2, 0.5], [0.8, 0.5]];
  const missed = [];
  for (const [fx, fy] of spots) {
    runs = await menu();
    b = await rect(P, '#btn-start');
    await tapAt(phone.cdp, b.x + b.w * fx, b.y + b.h * fy);
    const s = await started();
    q = await pilot();
    if (!s || q.runs !== runs + 1 || !centred(q)) missed.push(`${fx},${fy}: started=${s} runs+${q.runs - runs}`);
  }
  check('a tap anywhere on the button works: corners, edges, either side', missed.length === 0, missed.join(' | '));

  runs = await menu(); b = await rect(P, '#btn-start');
  await tapAt(phone.cdp, b.cx - 40, b.cy, { slide: 12 });
  ok = await started(); q = await pilot();
  check('a sloppy tap (the thumb slides 12 px) starts it too, exactly once', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);
  await P.waitForTimeout(500);

  runs = await menu(); b = await rect(P, '#btn-start');
  await tapAt(phone.cdp, b.cx + 30, b.cy, { hold: 700 });
  ok = await started(); q = await pilot();
  check('a long press (0.7 s) starts it too, exactly once', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);
  await P.waitForTimeout(500);

  // ---- swipes: anywhere on the start screen
  runs = await menu();
  const title = await rect(P, '#title'), bests = await rect(P, '#bests'), modes = await rect(P, '#modes'), credit = await rect(P, '#credit-menu'), mute = await rect(P, '#btn-mute');
  b = await rect(P, '#btn-start');
  const places = [
    ['on the start button', b.cx, b.cy, ['up', 'left', 'right', 'down']], ['on the sky', 195, title.b + 70, ['up', 'left', 'right', 'down']],
    ['on the title', title.cx, title.cy, ['left', 'down']], ['on the score boxes', bests.cx - 70, bests.cy, ['right', 'up']],
    ['on a mode button', modes.x + modes.w * 0.25, modes.cy, ['up', 'right']], ['on the credit line', credit.cx, credit.cy, ['up', 'left']],
    ['on the mute button', mute.cx, mute.cy, ['down', 'left']], ['at the bottom edge', 195, 838, ['up']], ['in a top corner', 16, 70, ['right', 'down']],
  ];
  const bad = [];
  let tried = 0;
  for (const [name, x, y, dirs] of places) {
    for (const dir of dirs) {
      runs = await menu();
      const before = await P.evaluate(() => ({ mode: window.__jf.game.mode, muted: window.__jf.game.audio.muted }));
      await swipe(phone.cdp, dir, { x, y, len: 70 });
      const s = await started();
      q = await pilot();
      tried++;
      if (!s || q.runs !== runs + 1 || !centred(q) || q.mode !== before.mode || q.muted !== before.muted) bad.push(`${name}, ${dir}: started=${s} runs+${q.runs - runs} at ${q.lane},${q.row} mode ${q.mode} muted ${q.muted}`);
    }
  }
  check(`a swipe starts the game from anywhere on the start screen (${places.length} places, ${tried} swipes, all four directions)`, bad.length === 0, bad.join(' | '));
  check('...and it is only a start: no move, no button pressed underneath, no link opened', bad.length === 0 && phone.ctx.pages().length === 1, `${phone.ctx.pages().length} page open`);

  // a short flick (the finger leaves the screen before a move event is delivered)
  runs = await menu();
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 430 }] });
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: 392 }] });
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  ok = await started(); q = await pilot();
  check('a quick short flick (38 px) starts it', ok && q.runs === runs + 1 && centred(q));

  // one long gesture: up (the run starts), then on to the left without lifting the finger
  runs = await menu();
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 220, y: 520 }] });
  for (const [x, y] of [[220, 495], [220, 460], [205, 455], [170, 452], [130, 450], [90, 450], [90, 410], [90, 360]]) {
    await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  }
  const mid = await P.evaluate(() => { const g = window.__jf.game; return { state: g.state, lane: g.world.lane, row: g.world.row }; });
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  q = await pilot();
  check('the rest of the starting swipe does not steer either (up, then left, then up in one gesture: still in the centre)', mid.state === 'playing' && eq([mid.lane, mid.row], [1, 1]) && centred(q) && q.runs === runs + 1, `${q.lane},${q.row}`);
  await swipe(phone.cdp, 'left');
  check('the next swipe is the first move', eq(await cell(P), [0, 1]));

  // a tap on the mute button is a tap on the mute button
  runs = await menu();
  const m0 = await P.evaluate(() => window.__jf.game.audio.muted);
  await tapAt(phone.cdp, mute.cx, mute.cy);
  await P.waitForTimeout(250);
  const m1 = await P.evaluate(() => ({ state: window.__jf.game.state, muted: window.__jf.game.audio.muted, runs: window.__jf.game.runs }));
  check('a tap on the speaker only mutes (the game does not start)', m1.state === 'menu' && m1.muted === !m0 && m1.runs === runs, JSON.stringify(m1));
  await tapAt(phone.cdp, mute.cx, mute.cy);
  await P.waitForTimeout(250);

  // leave a clean page for what follows
  await P.evaluate(() => { try { localStorage.clear(); } catch { /* fine */ } });
  await load(P);
}

if (head('Touch controls')) {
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
  await P.evaluate(() => { window.__jf.manual(true); window.T.ghost(); });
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

  // above the top height there is only sky: a harmless little bounce (the side walls have their own section below)
  await P.evaluate(() => window.T.ticks(30));
  await swipe(phone.cdp, 'up');
  const top = await P.evaluate(() => { window.T.ticks(12); const w = window.__jf.game.world; return { cell: [w.lane, w.row], bumps: w.wallBumps, stumbles: w.stumbleCount, close: w.chaserClose, alive: w.alive }; });
  check('swiping up at the top height keeps you in the grid: a tiny bounce, no stumble', eq(top.cell, [2, 2]) && top.bumps === 0 && top.stumbles === 0 && !top.close && top.alive, JSON.stringify(top));

  // swipes anywhere on the screen count, including over the HUD
  await swipe(phone.cdp, 'left', { x: 300, y: 120 });
  check('swipes work anywhere on screen', eq(await cell(P), [1, 2]));
  const th = await P.evaluate(() => window.__jf.game.input.threshold);
  check('swipe threshold is small', th >= 16 && th <= 30, `${th.toFixed(1)} px`);
}

if (head('Wall bump: past the side of the grid is the building wall (real swipes)')) {
  /** A fresh run with the pilot settled in a cell for 0.6 s, so the next swipe is a deliberate one. Nothing else can hit them. */
  const settle = (lane, row) => P.evaluate(([lane, row]) => {
    const T = window.T;
    T.begin('endless', 4242);
    T.ghost();
    T.goTo(lane, row);
    T.ticks(36);
    return window.__jf.info();
  }, [lane, row]);
  const info = () => P.evaluate(() => ({ ...window.__jf.info(), gap: window.__jf.game.world.chaserGap }));
  const ticks = (n) => P.evaluate((n) => window.T.ticks(n), n);
  /** Step frame by frame and report how the pilot, the camera and the effects move. */
  const watch = (frames) => P.evaluate((frames) => {
    const j = window.__jf, out = { off: [], cam: [], sparks: 0, dust: 0, shake: 0 };
    const cam0 = j.info().camX;
    for (let i = 0; i < frames; i++) {
      j.tick(1 / 60);
      const v = j.info();
      out.off.push(v.pilotOffsetX);
      out.cam.push(+(v.camX - cam0).toFixed(3));
      if (v.sparks > out.sparks) out.sparks = v.sparks;
      if (v.dust > out.dust) out.dust = v.dust;
      if (v.shake > out.shake) out.shake = v.shake;
    }
    return out;
  }, frames);

  for (const [side, lane, dir] of [[-1, 0, 'left'], [1, 2, 'right']]) {
    await settle(lane, 1);
    const calm = await info();
    await swipe(phone.cdp, dir);
    const hit = await info(); // the instant the swipe lands
    const w1 = await watch(5);
    await P.screenshot({ path: `${outDir}/phone-wallbump-${dir}.png` });
    const w2 = await watch(40);
    const after = await info();
    const log = await P.evaluate(() => ({ thuds: window.__log.thuds, banners: window.__log.banners.slice() }));
    const offs = [...w1.off, ...w2.off];
    const lunge = side < 0 ? Math.min(...offs) : Math.max(...offs);
    check(`far-${dir} lane + swipe ${dir} = a wall bump: you stay in your lane`, hit.wallBumps === 1 && hit.lane === lane && hit.row === 1 && hit.alive && after.lane === lane && Math.abs(after.px - (lane - 1) * 2) < 0.001 && after.state === 'playing', `lane ${after.lane}, x ${after.px}`);
    check('...a short sideways bounce: into the wall and back into the lane', lunge * side > 0.45 && lunge * side < 1.2 && Math.abs(offs[offs.length - 1]) < 0.02, `${lunge.toFixed(2)} m toward the wall, then back to ${offs[offs.length - 1].toFixed(3)}`);
    check('...the camera shakes and is shoved toward the wall', Math.max(w1.shake, w2.shake) >= 0.4 && w1.cam.some((c) => c * side > 0.08), `shake ${Math.max(w1.shake, w2.shake)}, camera ${w1.cam.map((c) => c.toFixed(2)).join(' ')}`);
    check('...a thud, with sparks and dust where it hit', log.thuds === 1 && w1.sparks - calm.sparks >= 10 && w1.dust - calm.dust >= 5, `${log.thuds} thud, +${w1.sparks - calm.sparks} sparks, +${w1.dust - calm.dust} dust puffs`);
    check('...it counts as a stumble: Aryan jumps closer', hit.chaserClose && hit.stumbles === 1 && hit.closeT > 6.9 && after.chaserClose && after.gap < 6 && calm.gap > 10 && log.banners.includes('YOU HIT THE WALL!'), `Aryan ${calm.gap.toFixed(1)} m → ${after.gap.toFixed(1)} m behind, close for ${hit.closeT} s`);
  }

  // bump + bump while he is close = caught, with the normal sequence
  await settle(0, 1);
  await swipe(phone.cdp, 'left');
  await ticks(60); // a second later: the bounce is over, Aryan is still right behind
  const b1 = await info();
  await swipe(phone.cdp, 'left');
  await ticks(2);
  const b2 = await info();
  check('bump + bump before he has dropped back = caught', b1.alive && b1.chaserClose && b1.wallBumps === 1 && !b2.alive && b2.state === 'caught' && b2.caughtReason === 2 && b2.wallBumps === 2, `state ${b2.state}, reason ${b2.caughtReason}`);
  await ticks(34);
  const zoom = await P.evaluate(() => !document.querySelector('#facezoom').classList.contains('hidden'));
  await P.evaluate(() => window.T.finishCaught());
  await P.waitForTimeout(1300);
  await ticks(50);
  const wo = await P.evaluate(() => ({ state: window.__jf.game.state, title: document.querySelector('#over-title').textContent.trim(), cause: document.querySelector('#over-cause').textContent.trim() }));
  check('...the normal "ARYAN CAUGHT YOU 😤" sequence (face zoom, then the card)', zoom && wo.state === 'over' && wo.title === 'ARYAN CAUGHT YOU 😤', wo.title);
  check('...with the subtitle "You hit the wall. Aryan caught up."', wo.cause === 'You hit the wall. Aryan caught up.', wo.cause);
  await P.screenshot({ path: `${outDir}/phone-over-wall.png` });

  // an obstacle stumble first, then the wall
  const s1 = await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    T.begin('endless', 12, ['birds']);
    T.until(() => !!T.next(6));
    const o = T.next(6);
    T.goTo(...T.cellIn(o));
    T.until((w) => w.stumbleCount > 0 || w.dist > o.d + 8);
    const stumbled = w.stumbleCount === 1 && w.alive && w.chaserClose;
    T.ghost();
    T.ticks(50); // the mercy frames are over
    T.goTo(0, w.row);
    T.ticks(30); // settled at the left edge
    return { stumbled, lane: w.lane, bumps: w.wallBumps, close: w.chaserClose };
  });
  await swipe(phone.cdp, 'left');
  await ticks(2);
  const s2 = await info();
  check('an obstacle stumble, then a wall bump = caught', s1.stumbled && s1.lane === 0 && s1.close && s1.bumps === 0 && !s2.alive && s2.caughtReason === 2, JSON.stringify(s1));

  // the wall first, then an obstacle stumble
  const s3 = await P.evaluate(() => {
    const T = window.T, g = window.__jf.game, w = g.world;
    T.begin('endless', 12, ['birds']);
    T.until(() => !!T.next(6));
    const o = T.next(6);
    T.until(() => T.secondsTo(o) < 4.4);
    T.goTo(0, 1);
    T.ticks(30);
    w.input(0); // left, into the wall
    T.ticks(2);
    const bumped = w.wallBumps === 1 && w.alive && w.chaserClose;
    T.ticks(48);
    T.goTo(...T.cellIn(o));
    T.until((w) => w.dist > o.d + 8, 900);
    return { bumped, alive: w.alive, reason: w.caughtReason, stumbles: w.stumbleCount, state: g.state };
  });
  check('a wall bump, then an obstacle stumble = caught', s3.bumped && !s3.alive && s3.reason === 1 && s3.stumbles === 2, JSON.stringify(s3));

  // the recovery timer
  await settle(2, 1);
  await swipe(phone.cdp, 'right');
  await ticks(390); // 6.5 s: he has not dropped back yet
  const t1 = await info();
  await swipe(phone.cdp, 'right');
  await ticks(2);
  const t2 = await info();
  check('a second bump 6.5 s after the first (he is still close) = caught', t1.alive && t1.chaserClose && !t2.alive && t2.caughtReason === 2, `closeT ${t1.closeT}`);

  await settle(2, 1);
  await swipe(phone.cdp, 'right');
  const rec = await P.evaluate(() => {
    const T = window.T, w = window.__jf.game.world;
    const t0 = w.time;
    T.until((w) => !w.chaserClose, 900);
    return { waited: w.time - t0, close: w.chaserClose, alive: w.alive, lost: window.__log.banners.includes('YOU LOST HIM!') };
  });
  await ticks(6);
  await swipe(phone.cdp, 'right');
  await ticks(30);
  const t3 = await info();
  check('bump, fly clean until "YOU LOST HIM!" (7 s), bump again = not caught: the timer starts over', rec.alive && !rec.close && rec.lost && rec.waited > 6.8 && rec.waited < 7.2 && t3.alive && t3.state === 'playing' && t3.wallBumps === 2 && t3.chaserClose && t3.closeT > 6, `he dropped back after ${rec.waited.toFixed(2)} s; second bump: alive=${t3.alive}`);

  // quick double swipes: the buffer never turns into a bump nobody meant
  await settle(1, 1);
  await swipe(phone.cdp, 'left'); await swipe(phone.cdp, 'left'); // as fast as fingers go
  await ticks(20);
  const d1 = await info();
  await settle(1, 1);
  await swipe(phone.cdp, 'right'); await ticks(9); await swipe(phone.cdp, 'right'); // 0.15 s apart
  await ticks(20);
  const d2 = await info();
  check('a quick double swipe from the middle lane = one move, no bump (left and right)', d1.lane === 0 && d2.lane === 2 && d1.wallBumps === 0 && d2.wallBumps === 0 && !d1.chaserClose && !d2.chaserClose && d1.stumbles === 0 && d2.stumbles === 0, `lanes ${d1.lane}/${d2.lane}, bumps ${d1.wallBumps}/${d2.wallBumps}`);
  await settle(2, 1);
  await swipe(phone.cdp, 'left'); await ticks(4); await swipe(phone.cdp, 'left');
  await ticks(20);
  const d3 = await info();
  await settle(1, 1);
  await swipe(phone.cdp, 'up'); await swipe(phone.cdp, 'left'); // two moves in two directions
  await ticks(20);
  const d4 = await info();
  check('a double swipe across the grid, or in two directions, is simply two moves', d3.lane === 0 && d3.wallBumps === 0 && !d3.chaserClose && d4.lane === 0 && d4.row === 2 && d4.wallBumps === 0, `${d3.lane},${d3.row} / ${d4.lane},${d4.row}`);
  await settle(1, 1);
  await swipe(phone.cdp, 'left'); await ticks(24); await swipe(phone.cdp, 'left'); // 0.4 s apart: two separate decisions
  await ticks(2);
  const d5 = await info();
  check('...only a swipe that would really go past the edge bumps (a second swipe 0.4 s after arriving)', d5.lane === 0 && d5.wallBumps === 1 && d5.chaserClose && d5.alive, `bumps ${d5.wallBumps}`);
  await settle(0, 1);
  await swipe(phone.cdp, 'left'); await ticks(3); await swipe(phone.cdp, 'left'); await ticks(27); await swipe(phone.cdp, 'left'); await ticks(20);
  const d6 = await info();
  check('panic swipes right after a bump (0.05 s and 0.5 s later) do not count again', d6.alive && d6.wallBumps === 1 && d6.state === 'playing', `bumps ${d6.wallBumps}`);

  // above and below there is no wall
  await settle(1, 2);
  for (let i = 0; i < 3; i++) { await swipe(phone.cdp, 'up'); await ticks(18); }
  const up = await info();
  await settle(1, 0);
  for (let i = 0; i < 3; i++) { await swipe(phone.cdp, 'down'); await ticks(18); }
  const down = await info();
  const vlog = await P.evaluate(() => ({ bumps: window.__log.bumps, thuds: window.__log.thuds }));
  check('swiping up at the top or down at the bottom: a tiny bounce only, no stumble', up.row === 2 && down.row === 0 && up.wallBumps + down.wallBumps === 0 && up.stumbles + down.stumbles === 0 && !up.chaserClose && !down.chaserClose && up.alive && down.alive && vlog.bumps === 3 && vlog.thuds === 0, `${vlog.bumps} soft bounces, ${vlog.thuds} thuds`);

  // a shield takes the bump
  await settle(0, 1);
  await P.evaluate(() => { window.__jf.game.world.grant(1); window.T.ticks(2); });
  await swipe(phone.cdp, 'left');
  await ticks(3);
  const sh = await info();
  const shPops = await P.evaluate(() => window.__log.pops.slice());
  check('a shield takes the bump instead', sh.wallBumps === 1 && !sh.shield && !sh.chaserClose && sh.alive && shPops.includes('SHIELD SAVED YOU!'), shPops.join(' | '));
}

if (head('The three heights: one colour each (TOP cyan, MID cream, LOW orange)')) {
  const HUD = ['#hud-center', '#alt', '#meter', '#btn-pause', '#hint'];
  const hudRects = () => P.evaluate((sels) => sels.map((q) => { const e = document.querySelector(q); if (!e || e.classList.contains('hidden') || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom }; }).filter(Boolean), HUD);
  const covered = (hud, x, y) => hud.some((r) => x >= r.x - 4 && x <= r.r + 4 && y >= r.y - 4 && y <= r.b + 4);
  const H = () => P.evaluate(() => window.__jf.heights());

  // the palette itself: three hues that also differ in brightness
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const L = ROW_RGB.map((c) => 116 * Math.cbrt(lum(c)) - 16);
  await P.evaluate(() => { window.T.begin('endless', 4242); window.__jf.heights(); window.T.ticks(2); });
  const h0 = await H();
  const [lo, mi, hi] = ROW_RGB;
  check('TOP is cyan, MIDDLE is a white-yellow, LOW is orange', eq(h0.colors, ROW_HEX) && hi[2] > 230 && hi[1] > 190 && hi[0] < 90 && mi[0] > 240 && mi[1] > 230 && mi[2] > 140 && mi[2] < 200 && lo[0] > 240 && lo[1] > 90 && lo[1] < 150 && lo[2] < 60, h0.colors.join(' '));
  check('they differ in brightness too, not only in hue (colour-blind check; see also npm run test:colors)', L[1] - L[2] >= 10 && L[2] - L[0] >= 10, `lightness L*: LOW ${L[0].toFixed(0)}, TOP ${L[2].toFixed(0)}, MID ${L[1].toFixed(0)}`);

  // the altimeter
  const alt = await P.evaluate(() => {
    const r = (q) => { const e = document.querySelector(q); const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, text: e.textContent.trim() }; };
    return { box: r('#alt'), segs: [r('#alt-2'), r('#alt-1'), r('#alt-0')], pause: r('#btn-pause'), hud: r('#hud-center'), meter: r('#meter'), left: getComputedStyle(document.querySelector('#alt')).left, W: innerWidth, H: innerHeight };
  });
  const apart = (a, b2) => a.r <= b2.x || b2.r <= a.x || a.b <= b2.y || b2.b <= a.y;
  check('altimeter: three segments TOP / MID / LOW, stacked top to bottom on the left edge', alt.segs.map((v) => v.text).join('/') === 'TOP/MID/LOW' && alt.segs[0].b <= alt.segs[1].y + 1 && alt.segs[1].b <= alt.segs[2].y + 1 && alt.box.x >= 4 && alt.box.r <= 80, `x ${Math.round(alt.box.x)}..${Math.round(alt.box.r)}, y ${Math.round(alt.box.y)}..${Math.round(alt.box.b)}`);
  check('...inside the screen and the safe area, not under the pause button or the score', alt.box.x >= 0 && alt.box.y >= 0 && alt.box.b <= alt.H && apart(alt.box, alt.pause) && apart(alt.box, alt.hud) && apart(alt.box, alt.meter) && alt.box.y - alt.pause.b >= 20, `pause button ends at y ${Math.round(alt.pause.b)}, altimeter starts at y ${Math.round(alt.box.y)}`);

  /**
   * Which height colour is really on screen at each frame the game drew? Read from the picture.
   * A frame can only be read where nothing nearer lies over it: the frame of a nearer obstacle (frames are
   * drawn farthest first) and the sight bracket are both painted on top of it, in their own colours.
   */
  function readMarks(img, h, hud, stats) {
    const s = h.sight;
    const under = (m, x, y) =>
      (s.visible && Math.abs(x - s.x) <= s.half + 2 && Math.abs(y - s.y) <= s.half + 2) ||
      h.marks.some((n) => n !== m && n.strength >= 0.5 && n.z > m.z + 0.5 && x >= Math.min(n.x0, n.x1) - 2 && x <= Math.max(n.x0, n.x1) + 2 && y >= Math.min(n.y0, n.y1) - 2 && y <= Math.max(n.y0, n.y1) + 2);
    for (const m of h.marks) {
      if (m.rot !== 0 || m.strength < 0.97) continue;
      const w = m.x1 - m.x0, hh = m.y1 - m.y0;
      if (w < 12 || hh < 12) { stats.tiny++; continue; } // far away: a dot of colour, too small to measure side by side
      if (m.x0 < 3 || m.x1 > h.W - 3 || m.y0 < 3 || m.y1 > h.H - 3) continue; // partly off screen
      stats.total++;
      const votes = [0, 0, 0];
      let seen = 0;
      for (const sx of [m.x0, m.x1]) {
        for (let k = 0; k < 9; k++) {
          const y = m.y0 + hh * (0.25 + (0.5 * k) / 8);
          if (covered(hud, sx, y) || under(m, sx, y)) continue;
          const n = nearestRow(img, sx * img.dpr, y * img.dpr, 2, 1, 0);
          if (n.d <= 36) { votes[n.row]++; seen++; }
        }
      }
      if (seen < 4) { stats.hidden++; continue; } // behind something nearer, or under the sight or the HUD
      stats.seen++;
      const top = votes.indexOf(Math.max(...votes));
      if (top === m.row) { stats.right++; stats.byRow[m.row]++; } else stats.wrong.push(`${stats.where}: ${ROW_NAME[m.row]} frame read as ${ROW_NAME[top]} at ${Math.round(m.x0)},${Math.round(m.y0)} size ${Math.round(w)}x${Math.round(hh)} z ${m.z} [${votes}]`);
    }
  }
  /** The ring around the pilot, read from the picture: votes per height colour around the circle. */
  function readRing(img, h) {
    const votes = [0, 0, 0];
    const { x, y, r } = h.ring;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2, cx = Math.cos(a), cy = Math.sin(a);
      const n = nearestRow(img, (x + cx * r) * img.dpr, (y + cy * r) * img.dpr, 3, cx, cy);
      if (n.d <= 36) votes[n.row]++;
    }
    return votes;
  }
  /** What one kind of cue adds to the picture: compare the frame with it (on) and without it (off). */
  function moved(on, off, x, y, rad, dirx, diry) {
    let best = null;
    for (let k = -rad; k <= rad; k++) {
      const a = on.at(x + k * dirx, y + k * diry), b2 = off.at(x + k * dirx, y + k * diry);
      const d = cdist(a, b2);
      if (!best || d > best.d) best = { d, a, b: b2 };
    }
    if (best.d < 6) return -1; // nothing drawn here
    return toward(best.a, best.b);
  }
  /**
   * Which height colour did a pixel move toward (b = without the cue, a = with it)? Blending a colour over
   * the scene moves the pixel in a straight line toward that colour, so the distance to it drops by the full
   * length of the move; -1 if the pixel went somewhere else (a dark outline, say).
   */
  function toward(a, b2) {
    const d = cdist(a, b2);
    const gain = ROW_RGB.map((c) => cdist(b2, c) - cdist(a, c));
    const top = gain.indexOf(Math.max(...gain));
    return gain[top] >= 0.8 * d ? top : -1;
  }

  const marks = { total: 0, seen: 0, hidden: 0, tiny: 0, right: 0, byRow: [0, 0, 0], wrong: [] };
  const rows = [];
  for (const row of [0, 1, 2]) {
    // a scene with something ahead at every height; the pilot sits on `row`, in a lane that is free there
    const scene = await P.evaluate((row) => {
      const T = window.T, j = window.__jf, w = j.game.world;
      T.begin('endless', 4242, ['droneDiagonal', 'masts', 'billboardTall', 'heliHover', 'blimp', 'tower']);
      T.ghost();
      T.until(() => { const o = T.next(); return !!o && T.secondsTo(o) < 2.3; });
      let lane = T.freeLane(row);
      if (lane < 0) lane = 1;
      T.goTo(lane, row);
      T.ticks(40);
      return { lane, row: w.row, ringHex: '#' + j.info().ring.toString(16).padStart(6, '0') };
    }, row);
    const hud = await hudRects();
    const h = await H();
    const img = await pixels(P);
    fs.writeFileSync(`${outDir}/phone-height-${ROW_NAME[row].toLowerCase()}.png`, img.buf);
    marks.where = `scene ${ROW_NAME[row]}`;
    readMarks(img, h, hud, marks);
    const ring = readRing(img, h);
    const lit = await P.evaluate(() => [...document.querySelectorAll('#alt span')].map((e) => ({ id: e.id, on: e.classList.contains('on'), bg: getComputedStyle(e).backgroundColor })));
    // the altimeter as the screen shows it: the middle of each segment
    const segs = await P.evaluate(() => ['#alt-0', '#alt-1', '#alt-2'].map((q) => { const b = document.querySelector(q).getBoundingClientRect(); return { x: b.left + 6, y: b.top + b.height / 2 }; }));
    const altPx = segs.map((v) => img.at(v.x * 2, v.y * 2));
    // rails: the same frame without them
    await P.evaluate(() => window.__jf.cues(false, 'rails'));
    const noRails = await pixels(P);
    await P.evaluate(() => window.__jf.cues(true));
    const rails = h.rails.map((rail) => {
      let n = 0, seen = 0, right = 0;
      for (const pt of rail.pts) {
        if (pt.x < 3 || pt.x > h.W - 3 || pt.y < 3 || pt.y > h.H - 3 || covered(hud, pt.x, pt.y)) continue;
        n++;
        const r = moved(img, noRails, pt.x * 2, pt.y * 2, 5, 0, 1);
        if (r < 0) continue;
        seen++;
        if (r === rail.row) right++;
      }
      return { row: rail.row, n, seen, right };
    });
    // how much of the screen the rails touch at all (they must stay subtle)
    let changed = 0, strong = 0, total = 0;
    for (let y = 0; y < img.h; y += 2) for (let x = 0; x < img.w; x += 2) { total++; const d = cdist(img.at(x, y), noRails.at(x, y)); if (d > 8) changed++; if (d > 90) strong++; }
    // the sight bracket: the same frame without it
    await P.evaluate(() => window.__jf.cues(false, 'sight'));
    const noSight = await pixels(P);
    await P.evaluate(() => window.__jf.cues(true));
    const sv = [0, 0, 0];
    if (h.sight.visible) {
      const { x, y, half } = h.sight;
      for (let dy = -half; dy <= half; dy += 0.5) for (let dx = -half; dx <= half; dx += 0.5) {
        const a = img.at((x + dx) * 2, (y + dy) * 2), b2 = noSight.at((x + dx) * 2, (y + dy) * 2);
        if (cdist(a, b2) < 40) continue;
        const r = toward(a, b2);
        if (r >= 0) sv[r]++;
      }
    }
    rows.push({ row, scene, h, ring, lit, altPx, rails, changed: changed / total, strong: strong / total, sight: h.sight, sv });
  }

  const ringOk = rows.every((v) => v.h.ring.visible && v.scene.ringHex === ROW_HEX[v.row] && v.ring[v.row] >= 12 && v.ring[v.row] >= 0.9 * (v.ring[0] + v.ring[1] + v.ring[2]));
  check('player: a ring around the pilot in the colour of their height (read from the screenshot at all three heights)', ringOk, rows.map((v) => `${ROW_NAME[v.row]}: ring ${v.scene.ringHex}, pixels L/M/T ${v.ring}`).join(' · '));
  const altOk = rows.every((v) => v.lit.filter((e) => e.on).length === 1 && v.lit.find((e) => e.on).id === `alt-${v.row}` && cdist(v.altPx[v.row], ROW_RGB[v.row]) < 30 && [0, 1, 2].filter((r) => r !== v.row).every((r) => cdist(v.altPx[r], ROW_RGB[r]) > 90));
  check('altimeter: only the segment of your height is lit, in its colour', altOk, rows.map((v) => `${ROW_NAME[v.row]}: lit ${v.lit.filter((e) => e.on).map((e) => e.id)} rgb(${v.altPx[v.row]})`).join(' · '));
  const railRows = [0, 1, 2].map((r) => rows.reduce((a, v) => { const k = v.rails[r]; return { n: a.n + k.n, seen: a.seen + k.seen, right: a.right + k.right }; }, { n: 0, seen: 0, right: 0 }));
  check('guide lines: a rail at each height on both sides, running ahead, each in its colour', railRows.every((k) => k.n >= 30 && k.seen >= 0.8 * k.n && k.right >= 0.9 * k.seen), railRows.map((k, r) => `${ROW_NAME[r]}: drawn at ${k.seen}/${k.n} points, right colour at ${k.right}`).join(' · '));
  const maxChanged = Math.max(...rows.map((v) => v.changed)), maxStrong = Math.max(...rows.map((v) => v.strong));
  check('...and subtle: thin lines, not blocks of colour', maxChanged < 0.04 && maxStrong < 0.006, `they touch ${(maxChanged * 100).toFixed(1)}% of the screen; ${(maxStrong * 100).toFixed(2)}% changes strongly`);
  const sightOk = rows.every((v) => v.sight.visible && !v.sight.blocked && v.sight.color === ROW_HEX[v.row] && v.sv[v.row] >= 20 && v.sv[v.row] >= 0.85 * (v.sv[0] + v.sv[1] + v.sv[2]));
  check('the sight bracket on the next row uses the same colours', sightOk, rows.map((v) => `${ROW_NAME[v.row]}: ${v.sight.color}${v.sight.blocked ? ' (blocked)' : ''}, pixels L/M/T ${v.sv}`).join(' · '));
  const blockedSight = await P.evaluate(() => {
    const T = window.T, j = window.__jf, w = j.game.world;
    T.begin('endless', 5, ['tower']);
    T.ghost();
    T.until(() => { const o = T.next(0); return !!o && T.secondsTo(o) < 2.2; });
    T.goTo(...T.cellIn(T.next(0)));
    T.ticks(30);
    const h = j.heights();
    return { row: w.row, sight: h.sight, colors: h.colors };
  });
  check('...and a cell that is blocked ahead still shows its height colour, crossed out in red', blockedSight.sight.visible && blockedSight.sight.blocked && blockedSight.sight.color === blockedSight.colors[blockedSight.row] && blockedSight.sight.cross === '#ff3b52', JSON.stringify(blockedSight.sight));

  // obstacles: every pattern in the game, one frame each, read from the picture
  const shapes = [];
  for (const name of PATTERNS) {
    const got = await P.evaluate((name) => {
      const T = window.T, j = window.__jf, w = j.game.world;
      T.begin('endless', 9001, [name]);
      T.ghost();
      T.until(() => { const o = T.next(); return !!o && T.secondsTo(o) < 1.7; });
      // lightning has nothing to frame until its warning starts: then the whole lane is framed
      if (w.obs.some((o) => o.kind === 9)) T.until(() => w.obs.some((o) => o.kind === 9 && o.warn > 0.5), 600);
      T.ticks(1);
      const h = j.heights();
      // what the simulation says is blocked (the rows of every blocked cell), for everything that stands still
      const want = [];
      for (const o of w.obs) {
        if (o.motion !== 0) continue;
        if (o.kind === 9 && o.warn <= 0) continue;
        const rows = new Set();
        for (let c = 0; c < 9; c++) if (o.mask & (1 << c)) rows.add((c / 3) | 0);
        const z = -(o.d - w.dist) + o.hz;
        const got = new Set(h.marks.filter((m) => m.rot === 0 && Math.abs(m.z - z) < 0.06 && Math.abs(m.wx - o.cx) < 0.01 && Math.abs(m.hw - (o.hx + 0.1)) < 0.02 && Math.abs(m.wy - o.cy) <= o.hy + 0.15).map((m) => m.row));
        want.push({ kind: o.kind, rows: [...rows].sort().join(''), got: [...got].sort().join(''), z: +z.toFixed(1) });
      }
      return { h, want, n: w.obs.length };
    }, name);
    const hud = await hudRects();
    const img = await pixels(P);
    marks.where = name;
    readMarks(img, got.h, hud, marks);
    if (process.env.KEEP_ALL) fs.writeFileSync(`${outDir}/phone-heights-${name}.png`, img.buf);
    const offRows = got.want.filter((v) => v.z > -160 && v.z < 2 && v.rows !== v.got);
    shapes.push({ name, frames: got.h.marks.length, bad: offRows });
    if (['masts', 'billboardTall', 'droneDiagonal', 'blimp', 'crane', 'cornerSqueeze', 'storm', 'window', 'canyon'].includes(name)) fs.writeFileSync(`${outDir}/phone-heights-${name}.png`, img.buf);
  }
  const noFrames = shapes.filter((v) => v.frames === 0).map((v) => v.name);
  const badShape = shapes.filter((v) => v.bad.length).map((v) => `${v.name}: ${v.bad.map((k) => `${KINDS[k.kind]} blocks ${k.rows} framed ${k.got}`).join(', ')}`);
  check(`obstacles: every obstacle is framed (all ${PATTERNS.length} patterns)`, noFrames.length === 0, noFrames.join(', '));
  check('...one frame per height it blocks: an obstacle spanning two heights shows both colours', badShape.length === 0, badShape.slice(0, 4).join(' | '));
  check('...and the colour on screen is the colour of that height (frames read from screenshots)', marks.seen >= 100 && marks.right >= 0.98 * marks.seen && marks.byRow.every((n) => n >= 20), `${marks.right}/${marks.seen} frames read right (LOW ${marks.byRow[0]}, MID ${marks.byRow[1]}, TOP ${marks.byRow[2]}; ${marks.hidden} hidden behind nearer things, ${marks.tiny} too far away to measure)${marks.wrong.length ? ' · wrong: ' + marks.wrong.slice(0, 4).join('; ') : ''}`);

  // the ring follows the pilot within a few frames of a swipe
  const follow = await P.evaluate(() => {
    const T = window.T, j = window.__jf, w = j.game.world;
    T.begin('endless', 4242);
    T.ghost();
    T.ticks(30);
    const hex = () => '#' + j.info().ring.toString(16).padStart(6, '0');
    const out = [hex()];
    w.input(2); T.ticks(12); out.push(hex());
    w.input(3); w.input(3); T.ticks(12); out.push(hex());
    return out;
  });
  check('the ring changes colour as you move (mid → top → low within 0.2 s)', [1, 2, 0].every((r, i) => cdist(hexRgb(follow[i]), ROW_RGB[r]) < 5), follow.join(' → '));
}

if (head('Obstacles: every pattern, flown by the strict test pilot')) {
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

if (head('Lightning')) {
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

if (head('Coins, score, multiplier')) {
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

if (head('Near miss')) {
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

if (head('Stumble → Aryan closes in → caught')) {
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

let firstScore = 0;
if (head('Direct crash → caught sequence → game over')) {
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

if (head('Saved after a refresh')) {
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

if (head('Mute button')) {
  await P.locator('#btn-mute').tap();
  const m1 = await P.evaluate(() => ({ muted: window.__jf.game.audio.muted, saved: JSON.parse(localStorage.getItem('run-away-from-aryan:v1')).muted }));
  check('tapping the speaker mutes and saves it', m1.muted && m1.saved);
  await P.locator('#btn-mute').tap();
  const m2 = await P.evaluate(() => ({ muted: window.__jf.game.audio.muted, ctx: window.__jf.game.audio.ready }));
  check('tapping again un-mutes', !m2.muted);
}

if (head('Power-ups')) {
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

if (head("Aryan's best: 9,217")) {
  const r = await P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    T.begin('endless', 2024);
    j.bot({}, false);
    T.ticks(4);
    const out = { best: w.aryanBest, target0: document.querySelector('#target').textContent, gateLabel: j.info().gate };
    // fly the opening for real, then put the score just under his best (the course and the speed stay as they are)
    T.until((w) => w.dist > 400);
    w.score = 9217 - 500;
    T.until((w) => w.gateD > 0, 4000);
    out.gateAhead = w.gateD - w.dist;
    out.scoreAtBanner = Math.floor(w.score);
    T.until((w) => w.gateD - w.dist < 34, 4000);
    return out;
  });
  await P.screenshot({ path: `${outDir}/phone-aryan-banner.png` });
  const r2 = await P.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    let before = 0;
    T.until((w) => { if (!w.beatAryan) before = w.score; return w.beatAryan; }, 4000);
    T.ticks(3);
    const out = { beat: w.beatAryan, lastScoreWithout: Math.floor(before), score: Math.floor(w.score), banners: window.__log.banners.slice(), target: document.querySelector('#target').textContent, targetDone: document.querySelector('#target').classList.contains('done') };
    T.crashNow();
    out.state = g.state;
    out.badges = [...document.querySelectorAll('#over-badges .badge')].map((b) => b.textContent.trim());
    return out;
  });
  check('the value is 9,217 in the game (src/config.ts: ARYAN_BEST)', r.best === 9217 && /export const ARYAN_BEST = 9217;/.test(fs.readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8')));
  check(`HUD shows "ARYAN'S BEST 9,217"`, r.target0 === "ARYAN'S BEST 9,217", r.target0);
  check('the fly-through banner in the sky reads "ARYAN\'S BEST 9,217"', r.gateLabel === "ARYAN'S BEST 9,217" && r.gateAhead > 40 && r.scoreAtBanner <= 9217, `"${r.gateLabel}", placed ${r.gateAhead.toFixed(0)} m ahead at ${r.scoreAtBanner} points`);
  check('"YOU BEAT ARYAN 🏆" triggers above 9,217, not before', r2.beat && r2.score > 9217 && r2.lastScoreWithout >= 9100 && r2.banners.includes('YOU BEAT ARYAN 🏆') && r2.target === '🏆 YOU BEAT ARYAN' && r2.targetDone, `not yet at ${fmt(r2.lastScoreWithout)}, celebrated at ${fmt(r2.score)}`);
  check('"YOU BEAT ARYAN 🏆" on the game over screen', r2.state === 'over' && r2.badges.includes('YOU BEAT ARYAN 🏆'), r2.badges.join(' | '));
  await P.waitForTimeout(1200);
  await P.evaluate(() => window.T.ticks(50));
  await P.screenshot({ path: `${outDir}/phone-over-beat.png` });

  // the exact line: 9,217 is a tie with Aryan, 9,218 beats him
  const edge = async (score) => P.evaluate((score) => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    T.begin('endless', 4242);
    T.ghost();
    T.goTo(0, 1);
    T.ticks(36);
    w.chaserClose = true; w.closeT = 5;
    w.input(0); // into the wall with Aryan right behind: the run ends here
    w.score = score;
    T.ticks(1);
    T.finishCaught();
    return { state: g.state, score: g.last.score, beat: g.last.beatAryan, badges: [...document.querySelectorAll('#over-badges .badge')].map((b) => b.textContent.trim()) };
  }, score);
  const tie = await edge(9217), win = await edge(9218);
  check('finishing on exactly 9,217 does not beat him; 9,218 does', tie.score === 9217 && !tie.beat && !tie.badges.includes('YOU BEAT ARYAN 🏆') && win.score === 9218 && win.beat && win.badges.includes('YOU BEAT ARYAN 🏆'), `9,217: ${tie.badges.join(',') || 'no badge'} · 9,218: ${win.badges.join(',')}`);
}

let dailySig = '';
if (head('Daily course')) {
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

if (head('Pause')) {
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

if (head('Share your score')) {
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

let friend = null;
if (head('Challenge a friend: the whole challenge lives in the link (no server, no account)')) {
  const SEED = 20260214;
  const SAVE = 'run-away-from-aryan:v1';
  const shown = (page, sel) => page.waitForFunction((q) => !document.querySelector(q).classList.contains('hidden'), sel, { timeout: 3000 }).then(() => true, () => false);
  const settleOver = async (page) => { await page.waitForTimeout(1200); await page.evaluate(() => window.T.ticks(50)); };
  const q = (page, sel) => page.evaluate((v) => (document.querySelector(v)?.textContent || '').replace(/\s+/g, ' ').trim(), sel);
  const saved = (page) => page.evaluate((k) => ({ save: JSON.parse(localStorage.getItem(k) || '{}'), keys: Object.keys(localStorage), cookie: document.cookie }), SAVE);

  // ---- device A: finish a run on a known course
  await P.evaluate(() => { try { localStorage.clear(); } catch { /* fine */ } });
  await load(P);
  const runA = await P.evaluate((seed) => {
    const T = window.T, j = window.__jf, g = j.game;
    T.begin('endless', seed);
    const sig = T.sig();
    j.bot({}, false);
    T.until((w) => w.dist > 520);
    T.crashNow();
    return { sig, seed: g.seed, score: g.last.score, state: g.state };
  }, SEED);
  await settleOver(P);
  const A = fmt(runA.score);
  const lay = await P.evaluate(() => {
    const r = (v) => { const b = document.querySelector(v).getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
    return { again: r('#btn-again'), ch: r('#btn-challenge'), share: r('#btn-share'), card: r('.over-card'), text: document.querySelector('#btn-challenge').textContent.trim(), W: innerWidth, H: innerHeight };
  });
  check('game over has a big "CHALLENGE A FRIEND" button next to PLAY AGAIN', lay.text === 'CHALLENGE A FRIEND' && Math.abs(lay.ch.y - lay.again.y) < 3 && lay.ch.x >= lay.again.r && lay.ch.h >= 52 && lay.ch.h >= lay.share.h && lay.ch.w >= 130 && lay.ch.r <= lay.card.r && lay.card.b <= lay.H && lay.card.y >= 0, `${Math.round(lay.ch.w)}x${Math.round(lay.ch.h)} px beside PLAY AGAIN ${Math.round(lay.again.w)}x${Math.round(lay.again.h)} px`);
  await P.screenshot({ path: `${outDir}/phone-over-challenge.png` });

  // ---- the nickname question (first time only)
  await P.evaluate(() => {
    window.__shares = [];
    navigator.canShare = () => true;
    navigator.share = async (d) => { window.__shares.push({ ...d }); };
  });
  // a double tap on the button: its second tap lands on the dimmed background, and must not close the question again
  {
    const cb = await rect(P, '#btn-challenge');
    const res = [];
    for (const gap of [60, 200, 350]) {
      await tapAt(phone.cdp, cb.cx, cb.cy);
      await P.waitForTimeout(gap);
      await tapAt(phone.cdp, cb.cx, cb.cy);
      await P.waitForTimeout(450);
      res.push(await visible(P, '#nick'));
      // ...a moment later a tap on the dimmed background does close it, and nothing was made
      await P.waitForTimeout(600);
      await tapAt(phone.cdp, 195, lay.H - 26);
      await P.waitForTimeout(250);
      res.push(!(await visible(P, '#nick')) && (await P.evaluate(() => window.__shares.length === 0 && window.__jf.game.state === 'over' && document.querySelector('#link').classList.contains('hidden'))));
    }
    check('a double tap on CHALLENGE A FRIEND leaves the nickname question open (taps 60, 200 and 350 ms apart)', res[0] && res[2] && res[4], res.join(' '));
    check('...and a tap outside the card, a moment later, closes it without making a link', res[1] && res[3] && res[5], res.join(' '));
  }
  await P.locator('#btn-challenge').tap();
  check('the first time, it asks for a nickname', await shown(P, '#nick'));
  const nk = await P.evaluate(() => {
    const i = document.querySelector('#nick-input');
    const fields = [...document.querySelectorAll('#nick input, #nick textarea, #nick select')];
    return { type: i.type, placeholder: i.placeholder, fields: fields.length, tip: document.querySelector('#nick .dlg-tip').textContent, shares: window.__shares.length, words: document.querySelector('#nick').textContent };
  });
  check('...a nickname and nothing else: one optional text field, no email or phone', nk.fields === 1 && nk.type === 'text' && /optional/i.test(nk.placeholder) && /optional/i.test(nk.tip) && !/e-?mail|phone|password|sign|log ?in|account/i.test(nk.words) && nk.shares === 0, nk.tip);
  await P.screenshot({ path: `${outDir}/phone-nickname.png` });
  const field = P.locator('#nick-input');
  const val = () => P.evaluate(() => ({ v: document.querySelector('#nick-input').value, n: [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(document.querySelector('#nick-input').value)].length, note: document.querySelector('#nick-note').textContent, bad: document.querySelector('#nick-note').classList.contains('bad') }));
  await field.fill('abcdefghijklmnopqrstuvwxyz');
  const long = await val();
  await field.fill('👩‍🚀🚀🔥😎🎉🤖👻🦄🐙🍕🌈⭐💥🎈');
  const emo = await val();
  await field.fill('<b>Sam</b> & "co"! #1 @home');
  const odd = await val();
  check('max 12 characters; letters, numbers, spaces and emoji only', long.v === 'abcdefghijkl' && emo.n === 12 && /^[\p{L}\p{N} ]+$/u.test(odd.v) && odd.n <= 12, `"${long.v}" · ${emo.n} emoji · "${odd.v}"`);
  await field.fill(rot13('fuvg'));
  const rude = await val();
  await P.locator('#nick-ok').tap();
  await P.waitForTimeout(200);
  const still = await P.evaluate(() => ({ open: !document.querySelector('#nick').classList.contains('hidden'), shares: window.__shares.length }));
  check('basic profanity filter: a rude nickname is turned down, no link is made', rude.bad && /friendly/i.test(rude.note) && still.open && still.shares === 0, rude.note);
  await field.fill('');
  await field.tap();
  await field.pressSequentially('Sam 🚀');
  const typed = await val();
  check('typing a nickname: "Sam 🚀"', typed.v === 'Sam 🚀' && typed.note === 'Your friend will see: Sam 🚀', typed.note);

  // ---- share sheet
  await P.locator('#nick-ok').tap();
  await P.waitForFunction(() => window.__shares.length > 0, null, { timeout: 3000 }).catch(() => {});
  const sh1 = await P.evaluate(() => ({ shares: window.__shares, nick: !document.querySelector('#nick').classList.contains('hidden'), link: !document.querySelector('#link').classList.contains('hidden') }));
  const text1 = sh1.shares[0] ? sh1.shares[0].text : '';
  const m = /^Sam 🚀 scored ([\d,]+) in Run Away From Aryan\. Can you beat it\? (\S+)$/u.exec(text1);
  const link = m ? m[2] : '';
  const code = link.split('?c=')[1] || '';
  check('share sheet (Web Share API) gets "<name> scored <score> in Run Away From Aryan. Can you beat it? <link>"', sh1.shares.length === 1 && !!m && m[1] === A && Object.keys(sh1.shares[0]).join() === 'text' && !sh1.nick && !sh1.link, text1);
  check('the link is the same game address + ?c=<code>', link === `${url}?c=${code}` && /^[A-Za-z0-9_-]{12,60}$/.test(code), link);
  check('...compact, and exactly what the format says: version, score, course seed, name, checksum', code === forge({ name: 'Sam 🚀', score: runA.score, seed: SEED }) && code.length <= 30, `${code.length} characters: ${code}`);
  const sv1 = await saved(P);
  check('the nickname is saved on this device only (the one local save, no cookie)', sv1.save.nick === 'Sam 🚀' && sv1.save.nickAsked === true && sv1.keys.join() === SAVE && sv1.cookie === '', sv1.keys.join(','));
  await P.locator('#btn-challenge').tap();
  await P.waitForFunction(() => window.__shares.length > 1, null, { timeout: 3000 }).catch(() => {});
  const sh2 = await P.evaluate(() => ({ n: window.__shares.length, same: window.__shares.length > 1 && window.__shares[1].text === window.__shares[0].text, nick: !document.querySelector('#nick').classList.contains('hidden') }));
  check('the second time it does not ask again', sh2.n === 2 && sh2.same && !sh2.nick);

  // ---- no share sheet (Instagram / TikTok in-app browsers): copy + confirmation + a box to select from
  await P.evaluate(() => { navigator.share = undefined; navigator.canShare = undefined; });
  {
    // a double tap here must not flash the link box and take it away again
    const cb = await rect(P, '#btn-challenge');
    const res = [];
    for (const gap of [60, 200, 350]) {
      await tapAt(phone.cdp, cb.cx, cb.cy);
      await P.waitForTimeout(gap);
      await tapAt(phone.cdp, cb.cx, cb.cy);
      await P.waitForTimeout(450);
      res.push(await visible(P, '#link'));
      await P.waitForTimeout(600);
      await tapAt(phone.cdp, 195, lay.H - 26); // (out on the dimmed background: closes it)
      await P.waitForTimeout(250);
      res.push(!(await visible(P, '#link')));
    }
    check('a double tap on the button leaves the link box open; a later tap outside closes it', res.every(Boolean), res.join(' '));
    // The box opens right where the finger is: on some screens its DONE button is under the second tap.
    // Open it, tap DONE at once (ignored), then again after a moment (closes).
    await tapAt(phone.cdp, cb.cx, cb.cy);
    await shown(P, '#link');
    const done = await rect(P, '#btn-link-close');
    await P.waitForTimeout(900);
    await tapAt(phone.cdp, done.cx, done.cy);
    await P.waitForTimeout(250);
    const closed0 = !(await visible(P, '#link'));
    await tapAt(phone.cdp, cb.cx, cb.cy);
    await shown(P, '#link'); // (the moment it opens...)
    await tapAt(phone.cdp, done.cx, done.cy); // (...a tap on DONE: the second tap of a double tap)
    await P.waitForTimeout(250);
    const kept = await visible(P, '#link');
    await P.waitForTimeout(650);
    await tapAt(phone.cdp, done.cx, done.cy);
    await P.waitForTimeout(250);
    check('...also when the second tap lands on its DONE button: ignored in the first moments, pressed after that', closed0 && kept && !(await visible(P, '#link')), `${closed0} ${kept}`);
  }
  await P.evaluate(() => navigator.clipboard.writeText('something else'));
  await P.locator('#btn-challenge').tap();
  const fbShown = await shown(P, '#link');
  await P.waitForTimeout(150);
  const fb = await P.evaluate(async () => {
    const box = document.querySelector('#link-box'), cs = getComputedStyle(box), st = document.querySelector('#link-status');
    const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom }; };
    return {
      status: st.textContent, statusSeen: st.getClientRects().length > 0 && getComputedStyle(st).visibility !== 'hidden', value: box.value, tag: box.tagName, readOnly: box.readOnly,
      select: cs.userSelect || cs.webkitUserSelect, whole: box.scrollHeight <= box.clientHeight + 2, box: r(box), card: r(document.querySelector('.link-card')), H: innerHeight, W: innerWidth,
      title: document.querySelector('#link-title').textContent, clip: await navigator.clipboard.readText().catch(() => '(clipboard not readable)'),
    };
  });
  check('without a share sheet the link is copied to the clipboard, with a visible "Link copied ✅"', fbShown && fb.status === 'Link copied ✅' && fb.statusSeen && fb.clip === link, `${fb.status} · clipboard: ${fb.clip.slice(-28)}`);
  check('...and the link is shown, whole, in a text box you can select', fb.value === link && fb.tag === 'TEXTAREA' && fb.readOnly && fb.select !== 'none' && fb.whole && fb.box.x >= fb.card.x && fb.box.r <= fb.card.r && fb.card.b <= fb.H && fb.card.y >= 0, `select: ${fb.select}`);
  await P.screenshot({ path: `${outDir}/phone-challenge-link.png` });
  await P.locator('#link-box').tap();
  await P.waitForTimeout(150);
  const sel = await P.evaluate(() => { const b = document.querySelector('#link-box'); return { a: b.selectionStart, z: b.selectionEnd, n: b.value.length, focus: document.activeElement === b, state: window.__jf.game.state }; });
  check('a tap on the box selects the whole link', sel.focus && sel.a === 0 && sel.z === sel.n && sel.state === 'over', JSON.stringify(sel));
  await P.evaluate(() => navigator.clipboard.writeText('something else'));
  await P.locator('#btn-link-copy').tap();
  await P.waitForTimeout(200);
  const again = await P.evaluate(async () => ({ clip: await navigator.clipboard.readText().catch(() => ''), status: document.querySelector('#link-status').textContent }));
  check('COPY LINK copies it again', again.clip === link && again.status === 'Link copied ✅');
  await P.locator('#btn-link-close').tap();
  check('DONE closes the box (still on the game-over card)', !(await visible(P, '#link')) && (await state(P)) === 'over');

  // the clipboard is blocked as well: never claim "copied" when it was not
  await P.evaluate(() => {
    const c = navigator.clipboard;
    window.__realWrite = c.writeText.bind(c);
    c.writeText = () => Promise.reject(new Error('blocked'));
    window.__realExec = document.execCommand.bind(document);
    document.execCommand = () => false;
  });
  await P.locator('#btn-challenge').tap();
  await shown(P, '#link');
  await P.waitForTimeout(150);
  const blocked = await P.evaluate(() => ({ status: document.querySelector('#link-status').textContent, value: document.querySelector('#link-box').value }));
  check('clipboard blocked too: no false "copied", it says "Copy the link below" and the link is there to select', blocked.status === 'Copy the link below' && blocked.value === link, blocked.status);
  await P.evaluate(() => { navigator.clipboard.writeText = window.__realWrite; document.execCommand = window.__realExec; });
  await P.locator('#btn-link-close').tap();

  // the player closes the share sheet / the share sheet fails
  await P.evaluate(() => { navigator.share = async () => { throw new DOMException('closed', 'AbortError'); }; });
  await P.locator('#btn-challenge').tap();
  await P.waitForTimeout(400);
  const aborted = await P.evaluate(() => ({ link: !document.querySelector('#link').classList.contains('hidden'), nick: !document.querySelector('#nick').classList.contains('hidden'), state: window.__jf.game.state }));
  check('closing the share sheet without sending: nothing else pops up', !aborted.link && !aborted.nick && aborted.state === 'over');
  await P.evaluate(() => { navigator.share = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
  await P.locator('#btn-challenge').tap();
  const failShown = await shown(P, '#link');
  check('a share sheet that fails falls back to the link box', failShown && (await P.evaluate(() => document.querySelector('#link-box').value)) === link);
  await P.locator('#btn-link-close').tap();
  await P.evaluate(() => { navigator.share = undefined; });

  // ---- device B: a friend opens the link (a separate browser profile: the link is all they share)
  friend = await open('phone');
  const F = friend.page;
  await load(F, link + '&debug');
  const opened = await F.evaluate(() => {
    const t = (v) => (document.querySelector(v)?.textContent || '').replace(/\s+/g, ' ').trim();
    const r = (v) => { const b = document.querySelector(v).getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, on: b.width > 0 && !document.querySelector(v).classList.contains('hidden') }; };
    const L = window.__jf.layout();
    return {
      line: t('#ch-line'), start: t('#start-text'), aryan: t('#aryan-best'), aryanLabel: t('#bests .aryan small'), banner: r('#challenge'), modes: r('#modes'), btn: r('#btn-start'), bests: r('#bests'), credit: r('#credit-menu'),
      search: location.search, face: L.head, title: L.title, W: innerWidth, H: innerHeight, your: t('#your-best'),
    };
  });
  check('opening the link: the start screen says "<name> challenged you: beat <score>"', opened.banner.on && opened.line === `Sam 🚀 challenged you: beat ${A}`, opened.line);
  check('...with a "PLAY THE CHALLENGE" button', opened.start === 'PLAY THE CHALLENGE' && opened.btn.on && !opened.modes.on);
  check(`...and "ARYAN'S BEST 9,217" stays visible: the challenge banner does not replace it`, opened.aryan === '9,217' && opened.aryanLabel === "ARYAN'S BEST" && opened.bests.on && opened.bests.b <= opened.banner.y + 1, `${opened.aryanLabel} ${opened.aryan}`);
  check('...everything fits: banner, button and credit on screen, Aryan\'s face still clear of the text', opened.banner.x >= 0 && opened.banner.r <= opened.W && opened.banner.b <= opened.btn.y + 1 && opened.credit.b <= opened.H + 1 && opened.face.y0 >= opened.title.y1 - 2 && opened.face.y1 <= opened.bests.y + 2, `face ${opened.face.y0}..${opened.face.y1}, boxes at ${Math.round(opened.bests.y)}`);
  await F.waitForTimeout(500);
  await F.screenshot({ path: `${outDir}/phone-challenge-opened.png` });

  let fbtn = await rect(F, '#btn-start');
  await tapAt(friend.cdp, fbtn.cx, fbtn.cy);
  await F.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 2000 }).catch(() => {});
  const runB = await F.evaluate(() => {
    const T = window.T, j = window.__jf, g = j.game;
    j.manual(true);
    const sig = T.sig();
    j.tick(1 / 60, 3);
    const t = (v) => (document.querySelector(v)?.textContent || '').replace(/\s+/g, ' ').trim();
    const r = (v) => { const b = document.querySelector(v).getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, on: b.width > 0 && !document.querySelector(v).classList.contains('hidden') }; };
    return { state: g.state, seed: g.seed, sig, rival: t('#rival'), target: t('#target'), rr: r('#rival'), tr: r('#target'), score: r('#score'), alt: r('#alt'), meter: r('#meter'), pause: r('#btn-pause'), W: innerWidth, kids: document.querySelector('#rival').children.length };
  });
  check('PLAY THE CHALLENGE loads that exact course (same seed, same obstacles)', runB.state === 'playing' && runB.seed === SEED && runB.sig === runA.sig && runA.sig.split('|').length > 40, `seed ${runB.seed}, ${runA.sig.split('|').length} obstacles compared`);
  check('during the run a "<name>: <score>" marker sits in the HUD right under your score', runB.rr.on && runB.rival === `Sam 🚀: ${A}` && runB.rr.y >= runB.score.b - 2 && runB.rr.y - runB.score.b < 60 && runB.rr.x >= 0 && runB.rr.r <= runB.W, runB.rival);
  const clear = (a, b2) => a.r <= b2.x || b2.r <= a.x || a.b <= b2.y || b2.b <= a.y;
  check(`...beside "ARYAN'S BEST 9,217", nothing overlapping`, runB.tr.on && runB.target === "ARYAN'S BEST 9,217" && clear(runB.rr, runB.tr) && runB.tr.r <= runB.W && runB.tr.x >= 0 && clear(runB.rr, runB.meter) && clear(runB.tr, runB.meter) && clear(runB.rr, runB.pause) && clear(runB.tr, runB.alt), `${runB.rival} | ${runB.target}`);
  await F.evaluate(() => { window.T.ghost(); window.T.ticks(50); });
  await F.screenshot({ path: `${outDir}/phone-challenge-hud.png` });

  // lose
  const lose = await F.evaluate(() => { const T = window.T, g = window.__jf.game; T.crashNow(); return { state: g.state, score: g.last.score }; });
  await settleOver(F);
  const lost = { line: await q(F, '#over-challenge'), btn: await q(F, '#btn-challenge'), win: await F.evaluate(() => document.querySelector('#over-challenge').classList.contains('win')), on: await visible(F, '#over-challenge'), title: await q(F, '#over-title') };
  check('result when you lose: "<name> wins by <difference>"', lose.state === 'over' && lose.score < runA.score && lost.on && lost.line === `Sam 🚀 wins by ${fmt(runA.score - lose.score)}` && !lost.win, `${lost.line} (you scored ${fmt(lose.score)})`);
  check('...and the button is now "SEND IT BACK"', lost.btn === 'SEND IT BACK' && (await visible(F, '#btn-challenge')));
  await F.screenshot({ path: `${outDir}/phone-challenge-lost.png` });

  // play again: the same course; fly further this time
  await F.locator('#btn-again').tap();
  const win = await F.evaluate((target) => {
    const T = window.T, j = window.__jf, g = j.game, w = g.world;
    j.manual(true);
    const seed = g.seed, sig = T.sig();
    const t = () => document.querySelector('#rival').textContent;
    const before = t();
    j.bot({}, false);
    T.until((w) => w.score > target + 150, 6000);
    T.ticks(3);
    const chip = { text: t(), done: document.querySelector('#rival').classList.contains('done') };
    T.crashNow();
    return { seed, sig, before, chip, score: g.last.score, state: g.state };
  }, runA.score);
  await settleOver(F);
  const won = { line: await q(F, '#over-challenge'), btn: await q(F, '#btn-challenge'), win: await F.evaluate(() => document.querySelector('#over-challenge').classList.contains('win')) };
  check('PLAY AGAIN replays the same course', win.seed === SEED && win.sig === runA.sig);
  check('passing their score mid-run ticks the marker off', win.before === `Sam 🚀: ${A}` && win.chip.text === `✓ Sam 🚀: ${A}` && win.chip.done, win.chip.text);
  check('result when you win: "YOU BEAT <name>! 🏆"', win.state === 'over' && win.score > runA.score && won.line === 'YOU BEAT Sam 🚀! 🏆' && won.win, `${won.line} (${fmt(win.score)} against ${A})`);
  await F.screenshot({ path: `${outDir}/phone-challenge-won.png` });

  // send it back
  await F.locator('#btn-challenge').tap();
  check('SEND IT BACK asks this player for their nickname (their first challenge)', await shown(F, '#nick'));
  await F.locator('#nick-input').fill('Bo');
  await F.locator('#nick-ok').tap();
  const backShown = await shown(F, '#link');
  await F.waitForTimeout(150);
  const back = await F.evaluate(async () => ({ title: document.querySelector('#link-title').textContent, status: document.querySelector('#link-status').textContent, value: document.querySelector('#link-box').value, clip: await navigator.clipboard.readText().catch(() => '') }));
  const link2 = back.value;
  check('SEND IT BACK creates a new link with their own name and score, on the same course', backShown && back.title === 'SEND IT BACK' && back.status === 'Link copied ✅' && back.clip === link2 && link2 === `${url}?c=${forge({ name: 'Bo', score: win.score, seed: SEED })}` && link2 !== link, link2);
  await F.screenshot({ path: `${outDir}/phone-send-it-back.png` });
  await F.locator('#btn-link-close').tap();
  const svB = await saved(F);
  check('nothing but the local save on the friend\'s device either', svB.save.nick === 'Bo' && svB.keys.join() === SAVE && svB.cookie === '', svB.keys.join(','));
  // HOME keeps the challenge until it is dismissed
  await F.locator('#btn-home2').tap();
  const homeAgain = { state: await state(F), line: await q(F, '#ch-line'), on: await visible(F, '#challenge'), best: await q(F, '#your-best') };
  check('HOME: the challenge is still on the start screen, and your best on that course counts as an endless best', homeAgain.state === 'menu' && homeAgain.on && homeAgain.line === `Sam 🚀 challenged you: beat ${A}` && homeAgain.best === fmt(win.score), `${homeAgain.line} · your best ${homeAgain.best}`);

  // ---- back on device A: the reply opens, and this time a swipe starts it
  await load(P, link2 + '&debug');
  const reply = { line: await q(P, '#ch-line'), start: await q(P, '#start-text') };
  await swipe(phone.cdp, 'up', { x: 200, y: 330 });
  await P.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 2000 }).catch(() => {});
  const runC = await P.evaluate(() => { const T = window.T, j = window.__jf, g = j.game; j.manual(true); const sig = T.sig(); j.tick(1 / 60, 3); return { state: g.state, seed: g.seed, sig, rival: document.querySelector('#rival').textContent, cell: [g.world.lane, g.world.row] }; });
  check('the reply bounces back: "Bo challenged you: beat <their score>"', reply.line === `Bo challenged you: beat ${fmt(win.score)}` && reply.start === 'PLAY THE CHALLENGE', reply.line);
  check('...a swipe starts the challenge too, on the same course again', runC.state === 'playing' && runC.seed === SEED && runC.sig === runA.sig && runC.rival === `Bo: ${fmt(win.score)}` && eq(runC.cell, [1, 1]), `seed ${runC.seed}`);
  await P.evaluate(() => { window.T.crashNow(); navigator.share = undefined; });
  await settleOver(P);
  await P.locator('#btn-challenge').tap();
  const third = await shown(P, '#link');
  const l3 = await P.evaluate(() => ({ value: document.querySelector('#link-box').value, nick: !document.querySelector('#nick').classList.contains('hidden'), score: window.__jf.game.last.score, title: document.querySelector('#link-title').textContent }));
  check('...and Sam can send it back again without being asked for a name', third && !l3.nick && l3.title === 'SEND IT BACK' && l3.value === `${url}?c=${forge({ name: 'Sam 🚀', score: l3.score, seed: SEED })}`, l3.value);
  await P.locator('#btn-link-close').tap();

  // ---- skipping the nickname → "A friend"
  const anon = await open('phone');
  const N = anon.page;
  await load(N);
  await N.evaluate((seed) => { const T = window.T; T.begin('endless', seed); T.crashNow(); navigator.share = undefined; }, SEED);
  await settleOver(N);
  await N.locator('#btn-challenge').tap();
  await shown(N, '#nick');
  await N.locator('#nick-skip').tap();
  await shown(N, '#link');
  const l4 = await N.evaluate(() => ({ value: document.querySelector('#link-box').value, score: window.__jf.game.last.score }));
  const svN = await saved(N);
  await load(N, l4.value + '&debug');
  const anonLine = await q(N, '#ch-line');
  check('the nickname is optional: SKIP makes the link from "A friend"', anonLine === `A friend challenged you: beat ${fmt(l4.score)}` && svN.save.nick === '' && svN.save.nickAsked === true, anonLine);
  await anon.ctx.close();

  // ---- links that were edited, cut, made for another version, or are junk: the normal game opens, quietly
  const flip = (t, i) => t.slice(0, i) + (t[i] === 'A' ? 'B' : 'A') + t.slice(i + 1);
  const junk = {
    'score edited': flip(code, 2), 'seed edited': flip(code, 6), 'name edited': flip(code, 11), 'last character edited': flip(code, code.length - 1),
    'cut short': code.slice(0, -3), 'extra characters': code + 'AA', 'upper/lower case changed': code.toLowerCase() === code ? code.toUpperCase() : code.toLowerCase(),
    'made for another course version': forge({ name: 'Sam', score: 4321, seed: SEED, version: 2 }), 'an older version': forge({ name: 'Sam', score: 4321, seed: SEED, version: 0 }),
    'not a code': 'hello-world', 'empty': '', 'markup': '<script>alert(1)</script>', 'very long': 'A'.repeat(4000),
  };
  const errorsBefore = pageErrors.length;
  const notQuiet = [];
  for (const [what, bad] of Object.entries(junk)) {
    await load(F, `${url}?c=${encodeURIComponent(bad)}&debug`);
    const v = await F.evaluate(() => {
      const hid = (v) => document.querySelector(v).classList.contains('hidden');
      return { banner: !hid('#challenge'), modes: !hid('#modes'), start: document.querySelector('#start-text').textContent, search: location.search, ch: window.__jf.game.challenge, dialogs: !hid('#link') || !hid('#nick') || !hid('#toast') || !hid('#share'), aryan: document.querySelector('#aryan-best').textContent };
    });
    if (v.banner || !v.modes || v.start !== 'TAP TO START' || /[?&]c=/.test(v.search) || v.ch !== null || v.dialogs || v.aryan !== '9,217') notQuiet.push(`${what}: ${JSON.stringify(v)}`);
  }
  check(`an edited, cut, outdated or junk link is ignored quietly: the normal game opens (${Object.keys(junk).length} kinds tried)`, notQuiet.length === 0 && pageErrors.length === errorsBefore, notQuiet.slice(0, 3).join(' | '));
  const strip = await F.evaluate(() => location.search);
  check('...and the broken code is dropped from the address', strip === '?debug', strip);

  // a link shared through an app that adds its own tracking parameters still works
  await load(F, `${link}&fbclid=IwAR0abc123&utm_source=ig&debug`);
  check('extra parameters added by apps (fbclid, utm_…) do not break a real link', (await q(F, '#ch-line')) === `Sam 🚀 challenged you: beat ${A}`);
  // ...and neither does the full stop, bracket or space of the sentence the link was pasted into
  const tails = [];
  for (const tail of ['.', ')', '%20', ',', '!']) {
    await load(F, `${link}${tail}&debug`);
    const v = await F.evaluate(() => ({ line: document.querySelector('#challenge').classList.contains('hidden') ? '(no banner)' : document.querySelector('#ch-line').textContent.replace(/\s+/g, ' ').trim(), seed: window.__jf.game.challenge ? window.__jf.game.challenge.seed : -1 }));
    if (v.line !== `Sam 🚀 challenged you: beat ${A}` || v.seed !== SEED) tails.push(`"${tail}": ${v.line}`);
  }
  check('a link pasted with a full stop, bracket, comma or space after it still opens the challenge', tails.length === 0, tails.join(' | '));

  // ---- names are text, never markup
  const evil = forge({ name: '<img src=x onerror="window.__xss=1">', score: 777, seed: SEED });
  await load(F, `${url}?c=${evil}&debug`);
  const x1 = await F.evaluate(() => ({ line: document.querySelector('#ch-line').textContent.replace(/\s+/g, ' ').trim(), kids: document.querySelector('#ch-name').children.length, imgs: document.querySelectorAll('#challenge img, #challenge script').length, xss: window.__xss }));
  fbtn = await rect(F, '#btn-start');
  await tapAt(friend.cdp, fbtn.cx, fbtn.cy);
  await F.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 2000 }).catch(() => {});
  const x2 = await F.evaluate(() => {
    const T = window.T, j = window.__jf;
    j.manual(true); j.tick(1 / 60, 3);
    // the marker is two plain parts, the name and the score: nothing from the name may turn into an element
    const rv = document.querySelector('#rival');
    const parts = [...rv.children].map((e) => e.className).join(',');
    const hud = { text: rv.textContent, kids: (parts === 'rv-name,rv-score' ? 0 : 99) + rv.querySelectorAll('.rv-name *, .rv-score *').length, name: rv.querySelector('.rv-name').textContent };
    T.crashNow();
    return { hud, over: { text: document.querySelector('#over-challenge').textContent, kids: document.querySelector('#over-challenge').children.length }, xss: window.__xss, imgs: document.querySelectorAll('#hud img[src="x"], #over img[src="x"], #menu img[src="x"]').length };
  });
  check('a hand-made link with markup in the name shows as plain letters everywhere (start screen, HUD, result)', x1.line === 'img srcx one challenged you: beat 777' && x1.kids === 0 && x1.imgs === 0 && x1.xss === undefined && x2.hud.text === 'img srcx one: 777' && x2.hud.kids === 0 && /^img srcx one wins by /.test(x2.over.text) && x2.over.kids === 0 && x2.xss === undefined && x2.imgs === 0, `${x1.line} · ${x2.hud.text} · ${x2.over.text}`);
  await load(F, `${url}?c=${forge({ name: rot13('fuvg') + ' head', score: 900, seed: SEED })}&debug`);
  check('a rude name that arrives in a link is shown as "A friend"', (await q(F, '#ch-line')) === 'A friend challenged you: beat 900', await q(F, '#ch-line'));

  // ---- ✕: play the normal game instead
  await load(F, link + '&debug');
  const x = await settled(F, '#ch-close'); // (the banner pops in: wait until it has landed)
  await tapAt(friend.cdp, x.cx, x.cy);
  await F.waitForTimeout(250);
  const dis = await F.evaluate(() => { const hid = (v) => document.querySelector(v).classList.contains('hidden'); return { state: window.__jf.game.state, banner: !hid('#challenge'), modes: !hid('#modes'), start: document.querySelector('#start-text').textContent, search: location.search, ch: window.__jf.game.challenge }; });
  check('the ✕ on the banner drops the challenge: normal start screen, clean address', dis.state === 'menu' && !dis.banner && dis.modes && dis.start === 'TAP TO START' && dis.search === '?debug' && dis.ch === null, JSON.stringify(dis));
  // the ✕ is small: a thumb that lands just beside it (9 px outside, on any side that is still on the banner) still presses it
  const near = [];
  for (const [dx, dy] of [[-26, 0], [0, -26], [0, 26], [-20, -20], [-20, 20]]) {
    await load(F, link + '&debug');
    const b2 = await settled(F, '#ch-close');
    await tapAt(friend.cdp, b2.cx + dx, b2.cy + dy);
    await F.waitForTimeout(200);
    near.push(await F.evaluate(() => `${window.__jf.game.state}${window.__jf.game.challenge ? '+challenge' : ''}`));
  }
  check('...and a near miss of the small ✕ still presses it (it does not start the challenge by accident)', near.every((v) => v === 'menu'), near.join(' '));
  fbtn = await rect(F, '#btn-start');
  await tapAt(friend.cdp, fbtn.cx, fbtn.cy);
  await F.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 2000 }).catch(() => {});
  const normal = await F.evaluate(() => ({ seed: window.__jf.game.seed, rival: !document.querySelector('#rival').classList.contains('hidden') }));
  check('...and the next run is a normal one (new sky, no marker)', normal.seed !== SEED && !normal.rival, `seed ${normal.seed}`);
  await F.evaluate(() => window.__jf.game.home());
}

if (head('Rotating the phone')) {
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

if (head('Rapid swiping (real-time, 300 swipes through the touch pipeline)')) {
  await P.evaluate(() => { const j = window.__jf; j.manual(false); j.bot(null); j.seed(99); j.only(null); j.game.startRun(); });
  const dirs = ['left', 'right', 'up', 'down'];
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  let runs = 0, bad = 0;
  for (let i = 0; i < 300; i++) {
    await swipe(phone.cdp, dirs[(rnd() * 4) | 0], { x: 60 + rnd() * 270, y: 200 + rnd() * 500, len: 26 + rnd() * 60, steps: 1 + ((rnd() * 3) | 0) });
    if (i % 6 === 5) {
      const st = await P.evaluate(() => { const g = window.__jf.game, w = g.world; return { s: g.state, lane: w.lane, row: w.row, px: w.px, py: w.py }; });
      if (st.lane < 0 || st.lane > 2 || st.row < 0 || st.row > 2 || Math.abs(st.px) > 2.01 || Math.abs(st.py) > 2.01) bad++;
      if (st.s === 'over') { runs++; await P.locator('#btn-again').tap(); }
    }
  }
  const st = await P.evaluate(() => ({ s: window.__jf.game.state, swipes: window.__jf.game.input.swipes, dialogs: ['#nick', '#link', '#share'].some((v) => !document.querySelector(v).classList.contains('hidden')) }));
  check('no errors, never leaves the grid, nothing opens by accident', bad === 0 && pageErrors.length === 0 && !st.dialogs && phone.ctx.pages().length === 1, `${st.swipes} swipes registered, ${runs} restarts (wall bumps end runs now), state ${st.s}`);
  await P.evaluate(() => window.__jf.game.home());
}

if (head('A whole run through real touch swipes (autopilot swiping on the canvas)')) {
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

if (head('Desktop (1366x768, keyboard)')) {
  check('desktop: the main button says "CLICK OR PRESS SPACE TO START"', (await text(D, '#start-text')) === 'CLICK OR PRESS SPACE TO START', await text(D, '#start-text'));
  const dbtn = await D.evaluate(() => { const b = document.querySelector('#btn-start'), t = document.querySelector('#start-text'), r = b.getBoundingClientRect(), tr = t.getBoundingClientRect(); return { w: r.width, h: r.height, fits: tr.left >= r.left && tr.right <= r.right && tr.height < 40, onScreen: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, fine: matchMedia('(pointer: fine)').matches, points: navigator.maxTouchPoints }; });
  check('...on one line inside the button (a laptop with a touchscreen still counts as desktop)', dbtn.fits && dbtn.onScreen && dbtn.fine, JSON.stringify(dbtn));
  check(`desktop start screen shows "ARYAN'S BEST 9,217" too`, (await text(D, '#aryan-best')) === '9,217');
  {
    const r = await rect(D, '#btn-start');
    await D.mouse.click(r.cx, r.cy);
    check('a click on the button starts the game', (await state(D)) === 'playing');
    const c0 = await D.evaluate(() => { const j = window.__jf, w = j.game.world; j.manual(true); j.tick(1 / 60, 3); const v = [w.lane, w.row]; j.manual(false); j.game.home(); return v; });
    check('...and the click is not a move', eq(c0, [1, 1]));
    await D.mouse.click(683, 250);
    check('a click on the sky starts it as well', (await state(D)) === 'playing');
    await D.evaluate(() => window.__jf.game.home());
  }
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
  {
    // the wall, with keys: left again from the left lane after settling
    await D.evaluate(() => { window.T.ghost(); window.T.ticks(36); });
    await D.keyboard.down('ArrowLeft');
    for (let i = 0; i < 5; i++) await D.keyboard.down('ArrowLeft'); // held: key repeat
    await D.keyboard.up('ArrowLeft');
    const kb = await D.evaluate(() => { window.T.ticks(3); const v = window.__jf.info(); return { ...v, thuds: window.__log.thuds }; });
    check('pressing left in the far-left lane bumps the wall once (a held key does not bump again)', kb.wallBumps === 1 && kb.lane === 0 && kb.chaserClose && kb.alive && kb.thuds === 1, `bumps ${kb.wallBumps}`);
    await D.evaluate(() => window.T.ticks(60));
    await D.keyboard.press('KeyA');
    const kb2 = await D.evaluate(() => { window.T.ticks(2); return window.__jf.info(); });
    check('...and again while Aryan is close = caught ("You hit the wall. Aryan caught up.")', !kb2.alive && kb2.caughtReason === 2);
    await D.evaluate(() => window.T.finishCaught());
    check('...and the card says so on desktop too', (await text(D, '#over-cause')) === 'You hit the wall. Aryan caught up.', await text(D, '#over-cause'));
    await D.waitForTimeout(400);
    await D.evaluate(() => window.T.ticks(30));
    await D.keyboard.press('Enter');
    await D.evaluate(() => { window.__jf.manual(true); window.T.ghost(); });
    for (const key of ['ArrowRight', 'KeyD']) { await D.keyboard.press(key); await D.evaluate(() => window.T.ticks(30)); }
    const kb3 = await D.evaluate(() => window.__jf.info());
    check('the right wall with D / →: one move to the right lane, then a bump', kb3.lane === 2 && kb3.wallBumps === 1 && kb3.alive, `lane ${kb3.lane}, bumps ${kb3.wallBumps}`);
    await D.evaluate(() => { const T = window.T; T.begin('endless', 4242); });
  }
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
{
  const stores = [];
  for (const pg of [D, P, friend ? friend.page : null]) {
    if (!pg) continue;
    stores.push(await pg.evaluate(async () => ({ keys: Object.keys(localStorage), session: Object.keys(sessionStorage), cookie: document.cookie, dbs: indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name) : [], sw: 'serviceWorker' in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0 })));
  }
  check('nothing stored except the one local save, on any of the devices (no cookies, no databases)', stores.every((v) => v.keys.every((k) => k === 'run-away-from-aryan:v1') && v.session.length === 0 && v.cookie === '' && v.dbs.length === 0), JSON.stringify(stores[0]));
}
check('no console errors or exceptions during the whole session', pageErrors.length === 0, [...new Set(pageErrors)].slice(0, 6).join(' || '));

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('\nFAILED:');
  for (const f of failed) console.log(`  ✖ [${f.section}] ${f.name}${f.detail ? `  (${f.detail})` : ''}`);
  process.exit(1);
}
