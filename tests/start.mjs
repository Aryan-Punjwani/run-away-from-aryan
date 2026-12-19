// The start screen and "Aryan's best", tested the way a player meets them.
//
//   node tests/start.mjs [url] [outDir]        (default: http://localhost:5173/  shots/start)
//
// Phone: real touch events through the browser's input pipeline (taps and swipes), iPhone-sized.
// Desktop: mouse and keyboard. The last part opens the plain address, with no test hooks at all.
// Works on the local build and on the live site.

import fs from 'node:fs';
import { chromium, devices } from 'playwright';
import { fmt, rect, settled, swipe, tapAt } from './lib.mjs';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const outDir = process.argv[3] || 'shots/start';
fs.mkdirSync(outDir, { recursive: true });

const BEST = 9217; // Aryan's own score (src/config.ts)
const BEST_TEXT = fmt(BEST); // "9,217"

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

const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const pageErrors = [];
const origin = new URL(url).origin;
// every text file the game is made of, as served: nothing in it may still carry the old wording
const served = [];
const pending = [];

async function open(kind) {
  const opts = kind === 'phone'
    ? { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
    : { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 };
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  watch(page, kind);
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp, kind };
}
function watch(page, kind) {
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`[${kind}] ${m.text()}`); });
  page.on('pageerror', (e) => pageErrors.push(`[${kind}] ${e.message}`));
  page.on('response', (r) => {
    const u = r.url();
    const type = r.headers()['content-type'] || '';
    if (!u.startsWith(origin) || !/html|javascript|css|json/.test(type)) return;
    pending.push(r.text().then((t) => served.push({ u, t }), () => undefined));
  });
}
async function load(page, hooks = true) {
  await page.goto(url + (hooks ? '?debug' : ''), { waitUntil: 'load' });
  if (!hooks) {
    await page.waitForSelector('#menu:not(.hidden)', { timeout: 30000 });
    return;
  }
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 30000 });
  // keep a list of the big banners the game shows ("YOU BEAT ARYAN 🏆", ...)
  await page.evaluate(() => {
    const ui = window.__jf.game.ui;
    window.__banners = [];
    const ban = ui.banner.bind(ui);
    ui.banner = (t, ...a) => { window.__banners.push(t); return ban(t, ...a); };
  });
}
const text = (page, sel) => page.evaluate((s) => (document.querySelector(s)?.textContent || '').trim(), sel);
const visible = (page, sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e) return false;
  const cs = getComputedStyle(e);
  return cs.display !== 'none' && cs.visibility !== 'hidden' && e.getClientRects().length > 0;
}, sel);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Nothing on the page (shown or hidden) says Aryan has no score. */
const stale = (page) => page.evaluate(() => ({
  note: !!document.querySelector('#aryan-note'),
  html: /hasn.{0,8}t played/i.test(document.documentElement.innerHTML),
  dash: /[—–-]/.test(document.querySelector('#aryan-best').textContent),
}));

// ===================================================================================================== phone
const phone = await open('phone');
const P = phone.page;
await load(P);

head('Start screen on a phone (390x844)');
{
  const ab = await text(P, '#aryan-best');
  check(`"ARYAN'S BEST" shows ${BEST_TEXT}`, ab === BEST_TEXT && (await visible(P, '#aryan-best')), ab);
  const st = await stale(P);
  check(`no "Aryan hasn't played yet" (and no "—") anywhere on the page`, !st.note && !st.html && !st.dash, JSON.stringify(st));
  check('touch device: the main button says "TAP TO START"', (await text(P, '#start-text')) === 'TAP TO START', await text(P, '#start-text'));
  const touchy = await P.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, points: navigator.maxTouchPoints }));
  check('...decided from pointer: coarse / maxTouchPoints, before any input', touchy.coarse && touchy.points > 0, JSON.stringify(touchy));
  const sb = await rect(P, '#btn-start'), sl = await rect(P, '#start-text');
  check('the start button is big and fully on screen', sb.h >= 56 && sb.w >= 260 && sb.x >= 0 && sb.r <= 390 && sb.b <= 844, `${Math.round(sb.w)}x${Math.round(sb.h)} px`);
  check('...and its label fits inside it', sl.x >= sb.x && sl.r <= sb.r && sl.y >= sb.y && sl.b <= sb.b, `label ${Math.round(sl.w)} px wide in a ${Math.round(sb.w)} px button`);
  const face = await P.evaluate(() => { const L = window.__jf.layout(); return { ok: L.head.y0 >= L.title.y1 - 2 && L.head.y1 <= L.bests.y0 + 2 && L.head.x0 >= 0 && L.head.x1 <= L.W, head: L.head, title: L.title.y1, bests: L.bests.y0 }; });
  check("Aryan's face is fully visible between the title and the score boxes", face.ok, `face ${face.head.y0}..${face.head.y1}, title ends ${face.title}, boxes start ${face.bests}`);
  await P.waitForTimeout(600);
  await P.screenshot({ path: `${outDir}/phone-start.png` });
}

head('Starting the game: a tap on the button, or a swipe anywhere (real touch events)');
{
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
    return { state: g.state, lane: w.lane, row: w.row, px: w.px, py: w.py, runs: g.runs, stumbles: w.stumbleCount, mode: g.mode, muted: g.audio.muted };
  });
  const centred = (q) => q.state === 'playing' && q.lane === 1 && q.row === 1 && Math.abs(q.px) < 0.01 && Math.abs(q.py) < 0.01 && q.stumbles === 0;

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
  check('...still exactly once half a second later (no late second press)', (await P.evaluate(() => window.__jf.game.runs)) === runs + 1);

  runs = await menu(); b = await rect(P, '#btn-start');
  await tapAt(phone.cdp, b.cx + 30, b.cy, { hold: 700 });
  ok = await started(); q = await pilot();
  check('a long press (0.7 s) starts it too, exactly once', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);
  await P.waitForTimeout(500);

  runs = await menu();
  const title = await rect(P, '#title');
  await tapAt(phone.cdp, 195, title.b + 70);
  ok = await started(); q = await pilot();
  check('a tap on the sky starts it as well', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);

  // ---- swipes: anywhere on the start screen
  runs = await menu();
  const bests = await rect(P, '#bests'), modes = await rect(P, '#modes'), credit = await rect(P, '#credit-menu'), mute = await rect(P, '#btn-mute');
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

  // The credit line sits on the bottom edge, where a finger soon runs out of glass: a short drag that
  // begins on it counts as a swipe (shorter than a swipe has to be anywhere else).
  const shortBad = [];
  for (const [dx, dy] of [[0, 16], [0, -16], [16, 0], [-16, 0]]) {
    runs = await menu();
    const c = await rect(P, '#credit-menu');
    await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.cx, y: c.cy }] });
    await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c.cx + dx / 2, y: c.cy + dy / 2 }] });
    await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c.cx + dx, y: c.cy + dy }] });
    await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const s = await started();
    q = await pilot();
    if (!s || q.runs !== runs + 1 || !centred(q) || phone.ctx.pages().length !== 1) shortBad.push(`${dx},${dy}: started=${s} runs+${q.runs - runs} at ${q.lane},${q.row}, ${phone.ctx.pages().length} page(s)`);
  }
  check('a short drag (16 px, any direction) that begins on the credit line at the bottom starts it too, and opens no link', shortBad.length === 0, shortBad.join(' | '));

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
  check('the next swipe is the first move', eq(await P.evaluate(() => [window.__jf.game.world.lane, window.__jf.game.world.row]), [0, 1]));
  await swipe(phone.cdp, 'up');
  await swipe(phone.cdp, 'right', { x: 300, y: 130 });
  check('...and swipes keep steering, anywhere on screen', eq(await P.evaluate(() => [window.__jf.game.world.lane, window.__jf.game.world.row]), [1, 2]));

  // the other buttons on the start screen still do their own job on a tap
  runs = await menu();
  const m0 = await P.evaluate(() => window.__jf.game.audio.muted);
  await tapAt(phone.cdp, mute.cx, mute.cy);
  await P.waitForTimeout(250);
  const m1 = await P.evaluate(() => ({ state: window.__jf.game.state, muted: window.__jf.game.audio.muted, runs: window.__jf.game.runs }));
  check('a tap on the speaker only mutes (the game does not start)', m1.state === 'menu' && m1.muted === !m0 && m1.runs === runs, JSON.stringify(m1));
  await tapAt(phone.cdp, mute.cx, mute.cy);
  await P.waitForTimeout(250);
  const daily = await rect(P, '#mode-daily'), endless = await rect(P, '#mode-endless');
  await tapAt(phone.cdp, daily.cx, daily.cy);
  await P.waitForTimeout(250);
  const d1 = await P.evaluate(() => ({ state: window.__jf.game.state, mode: window.__jf.game.mode, runs: window.__jf.game.runs }));
  await tapAt(phone.cdp, endless.cx, endless.cy);
  await P.waitForTimeout(250);
  const d2 = await P.evaluate(() => ({ state: window.__jf.game.state, mode: window.__jf.game.mode, runs: window.__jf.game.runs }));
  check('a tap on a mode button only picks the mode', d1.state === 'menu' && d1.mode === 'daily' && d2.state === 'menu' && d2.mode === 'endless' && d2.runs === runs, `${JSON.stringify(d1)} ${JSON.stringify(d2)}`);
}

head('In a run: the buttons still take taps (pause, resume, play again)');
{
  await P.evaluate(() => { const j = window.__jf; j.manual(false); j.bot(null); j.only(null); j.seed(4242); if (j.game.state !== 'menu') j.game.home(); });
  await P.waitForTimeout(80);
  const b = await rect(P, '#btn-start');
  await tapAt(phone.cdp, b.cx, b.cy);
  await P.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 1500 }).catch(() => undefined);
  const pb = await rect(P, '#btn-pause');
  await tapAt(phone.cdp, pb.cx, pb.cy);
  await P.waitForTimeout(250);
  const s1 = await P.evaluate(() => window.__jf.game.state);
  check('a tap on the pause button pauses', s1 === 'paused', s1);
  const rb = await rect(P, '#btn-resume');
  await tapAt(phone.cdp, rb.cx, rb.cy);
  await P.waitForTimeout(250);
  const s2 = await P.evaluate(() => window.__jf.game.state);
  check('a tap on RESUME resumes (with the countdown)', s2 === 'resuming' || s2 === 'playing', s2);
  await P.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 5000 }).catch(() => undefined);
  // fly into something, then PLAY AGAIN with a tap
  await P.evaluate(() => {
    const j = window.__jf, g = j.game, w = g.world;
    j.manual(true);
    let n = 0;
    while (g.state === 'playing' && n++ < 8000) { w.shield = false; w.boostT = 0; w.mercyT = 0; j.tick(1 / 60); }
    n = 0;
    while (g.state !== 'over' && n++ < 2000) j.tick(1 / 60);
    j.tick(1 / 60, 40);
    j.manual(false);
  });
  await P.waitForTimeout(700);
  const runs = await P.evaluate(() => window.__jf.game.runs);
  const ab = await settled(P, '#btn-again'); // (the card slides in: tap the button where it comes to rest)
  await tapAt(phone.cdp, ab.cx, ab.cy);
  await P.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 1500 }).catch(() => undefined);
  const s3 = await P.evaluate(() => ({ state: window.__jf.game.state, runs: window.__jf.game.runs, lane: window.__jf.game.world.lane, row: window.__jf.game.world.row }));
  check('a tap on PLAY AGAIN starts the next run, once, in the centre', s3.state === 'playing' && s3.runs === runs + 1 && s3.lane === 1 && s3.row === 1, JSON.stringify(s3));
}

head(`Aryan's best in a run: ${BEST_TEXT} in the HUD and on the banner, "YOU BEAT ARYAN" only above it`);
{
  const r = await P.evaluate((BEST) => {
    const j = window.__jf, g = j.game, w = g.world;
    const fresh = (seed) => { j.manual(true); j.bot(null); j.only(null); j.seed(seed); if (g.state !== 'menu') g.home(); g.setMode('endless'); g.startRun(); window.__banners.length = 0; j.tick(1 / 60, 3); };
    const out = {};
    fresh(2024);
    out.cfg = w.aryanBest;
    out.hud0 = document.querySelector('#target').textContent;
    out.hudShown = document.querySelector('#target').getClientRects().length > 0;
    out.gateLabel = j.info().gate;
    out.gateAtStart = w.gateD;
    // flying 9,000 points takes minutes: start close to his score, then fly on with the autopilot
    w.score = BEST - 320;
    j.bot({}, false);
    let n = 0;
    while (g.state === 'playing' && w.gateD < 0 && n++ < 4000) j.tick(1 / 60);
    out.gateAhead = +(w.gateD - w.dist).toFixed(1);
    out.gateScore = Math.floor(w.score);
    // hold the score under his while flying through the banner (well under: a coin or a close call adds points in one go):
    // passing the banner is not enough
    n = 0;
    while (g.state === 'playing' && w.dist < w.gateD + 30 && n++ < 4000) { if (w.score > BEST - 150) w.score = BEST - 150; j.tick(1 / 60); }
    out.passedGateUnder = { beat: w.beatAryan, past: +(w.dist - w.gateD).toFixed(1), score: Math.floor(w.score) };
    // now let it climb from exactly his score: the celebration comes with the first point above
    w.score = BEST;
    let early = false, last = w.score;
    n = 0;
    while (g.state === 'playing' && !w.beatAryan && n++ < 4000) { last = w.score; j.tick(1 / 60); if (w.beatAryan && w.score < BEST + 1) early = true; }
    out.beat = w.beatAryan;
    out.early = early;
    out.scoreBefore = +last.toFixed(2);
    out.scoreAtBeat = +w.score.toFixed(2);
    j.tick(1 / 60, 3);
    out.banners = window.__banners.slice();
    out.hud1 = document.querySelector('#target').textContent;
    out.hudDone = document.querySelector('#target').classList.contains('done');
    out.alive = g.state === 'playing';

    // the game-over card: one point decides it
    const endAt = (score) => {
      fresh(77);
      w.score = score;
      w.caught(0, 0); // (ends the run on the spot, so the score is exactly this)
      let k = 0;
      while (g.state !== 'over' && k++ < 1500) j.tick(1 / 60);
      j.tick(1 / 60, 40);
      const all = [...document.querySelectorAll('#over-badges .badge')];
      // (laid-out size: the pop-in animation does not change it)
      return { state: g.state, score: g.last ? g.last.score : -1, beat: g.last ? g.last.beatAryan : null, badges: all.map((b) => b.textContent.trim()), boxes: all.map((b) => [b.textContent.trim(), b.offsetWidth, b.offsetHeight]) };
    };
    out.under = endAt(BEST - 1 + 0.9);
    out.equal = endAt(BEST + 0.9);
    out.above = endAt(BEST + 1 + 0.2);
    return out;
  }, BEST).catch((e) => ({ error: String(e) }));
  if (r.error) check('the run could be driven by the test', false, r.error);
  else {
    check(`the score to beat is ${BEST_TEXT} (from src/config.ts)`, r.cfg === BEST, String(r.cfg));
    check(`HUD: "ARYAN'S BEST ${BEST_TEXT}" from the first frame of a run`, r.hud0 === `ARYAN'S BEST ${BEST_TEXT}` && r.hudShown, r.hud0);
    check(`fly-through banner: reads "ARYAN'S BEST ${BEST_TEXT}"`, r.gateLabel === `ARYAN'S BEST ${BEST_TEXT}`, r.gateLabel);
    check('...and it is placed in the sky as your score gets near his (not at the start of a run)', r.gateAtStart < 0 && r.gateAhead >= 40 && r.gateScore > BEST - 200 && r.gateScore <= BEST, `placed ${r.gateAhead} m ahead at ${fmt(r.gateScore)} points`);
    check(`flying through the banner with less than ${BEST_TEXT} is not a win`, r.passedGateUnder.past > 0 && !r.passedGateUnder.beat, JSON.stringify(r.passedGateUnder));
    check(`"YOU BEAT ARYAN 🏆" comes with the first point above ${BEST_TEXT}, not at ${BEST_TEXT} itself`, r.beat && !r.early && r.scoreAtBeat >= BEST + 1 && r.scoreBefore < BEST + 1, `${r.scoreBefore} → ${r.scoreAtBeat}`);
    check('...as a banner across the screen, and in the HUD as "🏆 YOU BEAT ARYAN"', r.banners.includes('YOU BEAT ARYAN 🏆') && r.hud1 === '🏆 YOU BEAT ARYAN' && r.hudDone && r.alive, `${r.hud1} / ${r.banners.join(' | ')}`);
    check('...after the "ARYAN\'S BEST AHEAD" heads-up when the banner appears in the sky', r.banners.some((b) => /ARYAN'S BEST AHEAD/.test(b)), r.banners.join(' | '));
    check(`game over at ${fmt(BEST - 1)}: no "YOU BEAT ARYAN"`, r.under.state === 'over' && r.under.score === BEST - 1 && r.under.beat === false && !r.under.badges.some((b) => /BEAT ARYAN/.test(b)), JSON.stringify(r.under));
    check(`game over at exactly ${BEST_TEXT}: no "YOU BEAT ARYAN"`, r.equal.state === 'over' && r.equal.score === BEST && r.equal.beat === false && !r.equal.badges.some((b) => /BEAT ARYAN/.test(b)), JSON.stringify(r.equal));
    check(`game over at ${fmt(BEST + 1)}: "YOU BEAT ARYAN 🏆"`, r.above.state === 'over' && r.above.score === BEST + 1 && r.above.beat === true && r.above.badges.includes('YOU BEAT ARYAN 🏆'), JSON.stringify(r.above));
    const box = Object.fromEntries(r.above.boxes.map(([t, w, h]) => [t, { w, h }]));
    const nb = box['NEW BEST!'], ba = box['YOU BEAT ARYAN 🏆'];
    check('...and both badges on that card are small pills ("NEW BEST!" is not stretched across the card)', !!nb && !!ba && nb.w < ba.w && nb.h <= 46 && ba.h <= 46, JSON.stringify(r.above.boxes));
  }
  await P.waitForTimeout(1300);
  await P.evaluate(() => window.__jf.tick(1 / 60, 60));
  await P.screenshot({ path: `${outDir}/phone-over-beat.png` });

  // a look at the HUD and the banner in the sky
  await P.evaluate((BEST) => {
    const j = window.__jf, g = j.game, w = g.world;
    j.manual(true); j.bot(null); j.only(null); j.seed(2024); g.home(); g.setMode('endless'); g.startRun(); j.tick(1 / 60, 3);
    w.score = BEST - 320;
    j.bot({}, false);
    let n = 0;
    while (g.state === 'playing' && w.gateD < 0 && n++ < 4000) j.tick(1 / 60);
    n = 0;
    while (g.state === 'playing' && w.gateD - w.dist > 26 && n++ < 4000) { if (w.score > BEST - 150) w.score = BEST - 150; j.tick(1 / 60); }
  }, BEST);
  await P.screenshot({ path: `${outDir}/phone-banner.png` });
  await P.evaluate(() => { window.__jf.bot(null); window.__jf.game.home(); window.__jf.manual(false); });
}

// ===================================================================================================== desktop
const desk = await open('desktop');
const D = desk.page;
await load(D);

head('Desktop (1366x768): mouse and keyboard');
{
  const label = await text(D, '#start-text');
  check('desktop: the main button says "CLICK OR PRESS SPACE TO START"', label === 'CLICK OR PRESS SPACE TO START', label);
  const ptr = await D.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, fine: matchMedia('(pointer: fine)').matches, points: navigator.maxTouchPoints }));
  check('...decided from the pointer type (a mouse), not from the first input', !ptr.coarse && ptr.fine, JSON.stringify(ptr));
  const sb = await rect(D, '#btn-start'), sl = await rect(D, '#start-text');
  check('...and the longer label fits inside the button on one line', sl.x >= sb.x + 4 && sl.r <= sb.r - 4 && sl.y >= sb.y && sl.b <= sb.b && sl.h < 34, `label ${Math.round(sl.w)}x${Math.round(sl.h)} px in a ${Math.round(sb.w)}x${Math.round(sb.h)} px button`);
  check(`"ARYAN'S BEST" shows ${BEST_TEXT}`, (await text(D, '#aryan-best')) === BEST_TEXT, await text(D, '#aryan-best'));
  const st = await stale(D);
  check(`no "Aryan hasn't played yet" anywhere on the page`, !st.note && !st.html && !st.dash, JSON.stringify(st));
  await D.waitForTimeout(600);
  await D.screenshot({ path: `${outDir}/desktop-start.png` });

  const started = () => D.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 1500 }).then(() => true, () => false);
  const menu = async () => {
    await D.evaluate(() => { const j = window.__jf; j.manual(false); j.bot(null); j.only(null); j.seed(4242); if (j.game.state !== 'menu') j.game.home(); });
    await D.waitForTimeout(80);
    return D.evaluate(() => window.__jf.game.runs);
  };
  const pilot = () => D.evaluate(() => { const j = window.__jf, g = j.game, w = g.world; j.manual(true); j.tick(1 / 60, 4); return { state: g.state, lane: w.lane, row: w.row, runs: g.runs }; });
  const centred = (q) => q.state === 'playing' && q.lane === 1 && q.row === 1;

  let runs = await menu();
  await D.mouse.click(sb.cx, sb.cy);
  let ok = await started(); let q = await pilot();
  check('a click on the button starts the game, once, in the centre', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);
  await D.keyboard.press('ArrowLeft');
  check('...and the keys steer', eq(await D.evaluate(() => [window.__jf.game.world.lane, window.__jf.game.world.row]), [0, 1]));

  runs = await menu();
  await D.keyboard.press('Space');
  ok = await started(); q = await pilot();
  check('Space starts the game', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);

  runs = await menu();
  await D.keyboard.press('Enter');
  ok = await started(); q = await pilot();
  check('Enter starts it too', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);

  runs = await menu();
  await D.mouse.click(683, 250);
  ok = await started(); q = await pilot();
  check('a click on the sky starts it too', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}`);

  runs = await menu();
  await D.mouse.move(600, 300); await D.mouse.down(); await D.mouse.move(700, 300, { steps: 5 });
  ok = await started();
  await D.mouse.move(700, 200, { steps: 5 }); await D.mouse.up();
  q = await pilot();
  check('a mouse drag on the start screen starts it and does not steer', ok && q.runs === runs + 1 && centred(q), `runs ${runs} → ${q.runs}, at ${q.lane},${q.row}`);
  await D.evaluate(() => { window.__jf.game.home(); window.__jf.manual(false); });
}

// ===================================================================================================== plain address
head('The plain address, no test hooks: what a visitor gets (phone, real touch)');
{
  const V = await phone.ctx.newPage();
  watch(V, 'visitor');
  const cdp = await phone.ctx.newCDPSession(V);
  const inRun = () => V.waitForFunction(() => !document.querySelector('#hud').classList.contains('hidden') && document.querySelector('#menu').classList.contains('hidden'), null, { timeout: 2000 }).then(() => true, () => false);

  await load(V, false);
  await V.bringToFront();
  check('test hooks are off', await V.evaluate(() => typeof window.__jf === 'undefined'));
  check('"TAP TO START"', (await text(V, '#start-text')) === 'TAP TO START', await text(V, '#start-text'));
  check(`"ARYAN'S BEST" ${BEST_TEXT}`, (await text(V, '#aryan-best')) === BEST_TEXT, await text(V, '#aryan-best'));
  const st = await stale(V);
  check(`no "Aryan hasn't played yet"`, !st.note && !st.html && !st.dash, JSON.stringify(st));
  await V.waitForTimeout(1500);
  await V.screenshot({ path: `${outDir}/visitor-1-start.png` });

  let b = await rect(V, '#btn-start');
  await tapAt(cdp, b.cx, b.cy);
  check('a tap on the button starts the game', await inRun());
  await V.waitForTimeout(1800);
  check(`the HUD shows "ARYAN'S BEST ${BEST_TEXT}" during the run`, (await text(V, '#target')) === `ARYAN'S BEST ${BEST_TEXT}`, await text(V, '#target'));
  await V.screenshot({ path: `${outDir}/visitor-2-run-after-tap.png` });

  await load(V, false);
  await V.waitForTimeout(700);
  b = await rect(V, '#btn-start');
  await swipe(cdp, 'up', { x: b.cx, y: b.cy, len: 70 });
  check('a swipe that begins on the button starts the game', await inRun());
  await V.waitForTimeout(1200);
  await V.screenshot({ path: `${outDir}/visitor-3-run-after-swipe.png` });

  await load(V, false);
  await V.waitForTimeout(700);
  await swipe(cdp, 'left', { x: 195, y: 420, len: 70 });
  check('a swipe on the sky starts the game', await inRun());

  await load(V, false);
  await V.waitForTimeout(700);
  const bests = await rect(V, '#bests');
  await swipe(cdp, 'right', { x: bests.cx - 60, y: bests.cy, len: 70 });
  check('a swipe on the score boxes starts the game', await inRun());
  await V.close();
}

head('Everything served + errors');
{
  await Promise.all(pending);
  const hits = served.filter((f) => /hasn.{0,8}t played/i.test(f.t) || /SWIPE TO START/.test(f.t)).map((f) => f.u.replace(origin, ''));
  check(`none of the ${served.length} files served (page, scripts, styles) still says "Aryan hasn't played yet" or "SWIPE TO START"`, served.length > 0 && hits.length === 0, [...new Set(hits)].slice(0, 6).join(', '));
  const has = served.some((f) => /9217/.test(f.t));
  check(`the ${BEST_TEXT} is in the game's own code (not typed in by this test)`, has);
  check('no console errors or exceptions', pageErrors.length === 0, [...new Set(pageErrors)].slice(0, 6).join(' || '));
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed  (${url})`);
if (failed.length) {
  console.log('\nFAILED:');
  for (const f of failed) console.log(`  ✖ [${f.section}] ${f.name}${f.detail ? `  (${f.detail})` : ''}`);
  process.exit(1);
}
