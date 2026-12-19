// Safari-engine smoke test: loads the game in Playwright's WebKit build with an iPhone profile.
// It is not a real iPhone (no iOS, no Apple GPU), but it is the same browser engine family, so it
// catches CSS, JavaScript and Web Audio differences that Chromium hides.
//   node tests/webkit.mjs [url] [outDir]
import fs from 'node:fs';
import { webkit, devices } from 'playwright';
import sharp from 'sharp';
const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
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

  // ---- the three heights: the cues are drawn in this engine (their shaders compile) and follow the pilot
  const ROW = [[255, 122, 26], [255, 242, 166], [47, 220, 255]], ROW_NAME = ['LOW', 'MID', 'TOP'];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const begun = await page.evaluate(() => {
    const j = window.__jf, g = j.game, w = g.world;
    j.manual(true); j.bot(null); j.seed(4242);
    if (g.state !== 'menu') g.home();
    g.startRun();
    g.beforeStep = () => { for (const o of w.obs) o.hit = true; }; // nothing can hit the pilot in this part
    j.heights(); // (switches the recording of frames on)
    let most = 0;
    for (let i = 0; i < 240; i++) { j.tick(1 / 60); most = Math.max(most, g.view.marks.count); }
    const b = document.getElementById('alt').getBoundingClientRect(), p = document.getElementById('btn-pause').getBoundingClientRect();
    return { most, alt: { left: b.left, right: b.right, top: b.top, bottom: b.bottom }, pauseBottom: p.bottom, h: innerHeight, labels: [...document.querySelectorAll('#alt span')].map((e) => e.textContent.trim()).join('/') };
  });
  check(begun.most >= 3, `obstacles ahead wear height frames (${begun.most} frames in view at once)`);
  check(begun.labels === 'TOP/MID/LOW' && begun.alt.left >= 0 && begun.alt.right <= 90 && begun.alt.top > begun.pauseBottom + 10 && begun.alt.bottom < begun.h, `altimeter TOP / MID / LOW on the left edge, below the pause button (x ${Math.round(begun.alt.left)}..${Math.round(begun.alt.right)}, y ${Math.round(begun.alt.top)}..${Math.round(begun.alt.bottom)})`);
  const dpr = devices['iPhone 14'].deviceScaleFactor;
  for (const [dir, row] of [[2, 2], [3, 1], [3, 0]]) {
    const h = await page.evaluate(([dir, row]) => {
      const j = window.__jf, w = j.game.world;
      w.input(dir);
      for (let i = 0; i < 24; i++) j.tick(1 / 60);
      const on = [...document.querySelectorAll('#alt span')].filter((e) => e.classList.contains('on'));
      const H = j.heights();
      return { row: w.row, lit: on.map((e) => e.id).join(','), bg: on.length ? getComputedStyle(on[0]).backgroundColor : '', ring: H.ring, sight: H.sight.color, want: H.colors[row] };
    }, [dir, row]);
    const buf = await page.screenshot({ path: `${outDir}/2-height-${ROW_NAME[row].toLowerCase()}.png` });
    const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => { const px = Math.max(0, Math.min(info.width - 1, Math.round(x * dpr))), py = Math.max(0, Math.min(info.height - 1, Math.round(y * dpr))); const i = (py * info.width + px) * 3; return [data[i], data[i + 1], data[i + 2]]; };
    // the ring around the pilot, read from the picture: which height colour is on the circle?
    const votes = [0, 0, 0];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      let best = { r: -1, d: 1e9 };
      for (let k = -1.5; k <= 1.5; k += 0.5) {
        const px = at(h.ring.x + Math.cos(a) * (h.ring.r + k), h.ring.y + Math.sin(a) * (h.ring.r + k));
        for (let r = 0; r < 3; r++) { const d = dist(px, ROW[r]); if (d < best.d) best = { r, d }; }
      }
      if (best.d <= 45) votes[best.r]++;
    }
    const bg = (h.bg.match(/\d+/g) || []).slice(0, 3).map(Number);
    check(h.row === row && h.lit === `alt-${row}` && bg.length === 3 && dist(bg, ROW[row]) < 12, `${ROW_NAME[row]}: the altimeter lights ${ROW_NAME[row]} in its colour (${h.lit} ${h.bg})`);
    // (the ring's colour is a number and it eases from one colour to the next: compare as colours, with a little slack)
    const rgbOf = (c) => { const v = typeof c === 'number' ? c : parseInt(String(c).replace('#', ''), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
    const ringOff = dist(rgbOf(h.ring.color), ROW[row]), sightOff = dist(rgbOf(h.sight), ROW[row]);
    check(h.ring.visible && ringOff < 8 && sightOff < 8 && votes[row] >= 10 && votes[row] >= 0.85 * (votes[0] + votes[1] + votes[2]), `${ROW_NAME[row]}: the ring around the pilot and the sight are ${h.want} (ring pixels L/M/T ${votes}; ring ${JSON.stringify(h.ring.color)}, sight ${h.sight})`);
  }

  // ---- the wall: a swipe past the side of the grid is a stumble; up at the top is harmless
  const atWall = await page.evaluate(() => {
    const j = window.__jf, w = j.game.world;
    w.input(2); for (let i = 0; i < 20; i++) j.tick(1 / 60); // back to the middle height
    w.input(0); for (let i = 0; i < 40; i++) j.tick(1 / 60); // into the left lane; 0.67 s later a swipe is a new decision
    return { lane: w.lane, row: w.row, bumps: w.wallBumps, close: w.chaserClose };
  });
  await swipe(menu.w / 2, menu.h * 0.6, -70, 0);
  const hitWall = await page.evaluate(() => { const j = window.__jf, g = j.game, w = g.world; j.tick(1 / 60, 3); return { lane: w.lane, bumps: w.wallBumps, close: w.chaserClose, alive: w.alive, off: +g.view.pilotOffsetX.toFixed(2), banner: document.getElementById('banner').textContent.replace(/\s+/g, ' ').trim() }; });
  check(atWall.lane === 0 && atWall.bumps === 0 && hitWall.bumps === 1 && hitWall.close && hitWall.alive && hitWall.lane === 0, `left lane, swipe left = a wall bump, and Aryan closes in (bumps ${hitWall.bumps}, pilot drawn ${hitWall.off} m toward the wall, banner "${hitWall.banner}")`);
  const ceiling = await page.evaluate(() => { const j = window.__jf, w = j.game.world; j.tick(1 / 60, 120); w.input(2); j.tick(1 / 60, 20); const b = w.wallBumps, st = w.stumbleCount; w.input(2); j.tick(1 / 60, 20); return { row: w.row, bumps: w.wallBumps - b, stumbles: w.stumbleCount - st, alive: w.alive }; });
  check(ceiling.row === 2 && ceiling.bumps === 0 && ceiling.stumbles === 0 && ceiling.alive, 'top height, swipe up = nothing happens (no wall there)');
  await page.evaluate(() => { const g = window.__jf.game; g.beforeStep = null; g.home(); });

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

  // ---- challenge a friend, with no share sheet (as in an app's built-in browser): nickname → link box
  const mine = await page.evaluate(() => {
    const j = window.__jf, g = j.game;
    j.manual(false);
    try { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); } catch { /* stays as it is */ }
    const r = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
    return { again: r('btn-again'), ch: r('btn-challenge'), label: document.getElementById('challenge-text').textContent, seed: g.seed, score: g.last.score, w: innerWidth, h: innerHeight, share: typeof navigator.share };
  });
  check(mine.label === 'CHALLENGE A FRIEND' && mine.ch.left >= 0 && mine.ch.right <= mine.w && mine.ch.bottom <= mine.h && Math.abs(mine.ch.top - mine.again.top) < 2, `game over has "CHALLENGE A FRIEND" next to PLAY AGAIN, on screen (${mine.label})`);
  await page.touchscreen.tap(mine.ch.x, mine.ch.y).catch((e) => errors.push('tap: ' + e.message));
  const asked = await page.waitForSelector('#nick:not(.hidden)', { timeout: 5000 }).then(() => true, () => false);
  check(asked, 'the first time, it asks for a nickname');
  let link = '';
  if (asked) {
    await page.locator('#nick-input').fill('<b>Zed</b> 7!');
    const typed = await page.evaluate(() => ({ value: document.getElementById('nick-input').value, note: document.getElementById('nick-note').textContent }));
    check(typed.value === 'bZedb 7' && typed.note === 'Your friend will see: bZedb 7', `only letters, numbers, spaces and emoji stay in the field ("${typed.value}")`);
    await page.locator('#nick-input').fill('Zed 7');
    await page.waitForTimeout(900); // (the card pops in; this engine draws slowly here)
    await page.screenshot({ path: `${outDir}/6-nickname.png` });
    await page.waitForSelector('#nick:not(.opening)'); // (a dialog takes no taps in its first moments)
    const okBtn = await page.evaluate(() => { const b = document.getElementById('nick-ok').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await page.touchscreen.tap(okBtn.x, okBtn.y).catch((e) => errors.push('tap: ' + e.message));
    const boxed = await page.waitForSelector('#link:not(.hidden)', { timeout: 8000 }).then(() => true, () => false);
    const box = await page.evaluate(() => ({ link: document.getElementById('link-box').value, status: document.getElementById('link-status').textContent, nick: JSON.parse(localStorage.getItem('run-away-from-aryan:v1') || '{}').nick, keys: Object.keys(localStorage) }));
    link = box.link;
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${outDir}/7-link-box.png` });
    check(boxed && link.startsWith(url + '?c=') && /^[A-Za-z0-9_-]{12,}$/.test(link.slice((url + '?c=').length)), `no share sheet here (navigator.share: ${mine.share}): the link is shown in a box (${link})`);
    check(box.status === 'Link copied ✅' || box.status === 'Copy the link below', `...with an honest status line ("${box.status}")`);
    check(box.nick === 'Zed 7' && box.keys.length === 1, `the nickname is kept in the one local save only (${box.keys})`);
  }

  // ---- the friend opens the link on their own phone (a fresh browser profile)
  if (link) {
    const friend = await browser.newContext({ ...devices['iPhone 14'] });
    const fp = await friend.newPage();
    fp.on('pageerror', (e) => errors.push('friend: ' + e.message));
    fp.on('console', (m) => { if (m.type() === 'error') errors.push('friend console: ' + m.text()); });
    await fp.goto(link + '&debug', { waitUntil: 'load' });
    const up = await fp.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 60000 }).then(() => true, () => false);
    check(up, 'the challenge link opens the game');
    if (up) {
      await fp.evaluate(() => { const j = window.__jf; j.manual(true); j.tick(1 / 60, 180); j.manual(false); });
      await fp.waitForTimeout(500);
      await fp.screenshot({ path: `${outDir}/8-challenge-opened.png` });
      const m2 = await fp.evaluate(() => {
        const vis = (id) => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden') && e.getClientRects().length > 0; };
        const r = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, bottom: b.bottom }; };
        return { banner: vis('challenge'), line: document.getElementById('ch-line').textContent.replace(/\s+/g, ' ').trim(), start: document.getElementById('start-text').textContent, modes: vis('modes'), best: document.getElementById('aryan-best').textContent, bestVis: vis('aryan-best'), btn: r('btn-start'), credit: r('credit-menu'), h: innerHeight };
      });
      check(m2.banner && m2.line === `Zed 7 challenged you: beat ${mine.score.toLocaleString('en-US')}`, `start screen: "${m2.line}"`);
      check(m2.start === 'PLAY THE CHALLENGE' && !m2.modes && m2.best === '9,217' && m2.bestVis && m2.credit.bottom <= m2.h + 1, `"PLAY THE CHALLENGE", and "ARYAN'S BEST 9,217" is still there (${m2.start}, ${m2.best})`);
      await fp.touchscreen.tap(m2.btn.x, m2.btn.y).catch((e) => errors.push('tap: ' + e.message));
      const going = await fp.waitForFunction(() => window.__jf.game.state === 'playing', null, { timeout: 4000 }).then(() => true, () => false);
      const run2 = await fp.evaluate(() => {
        const j = window.__jf, g = j.game;
        j.manual(true); j.tick(1 / 60, 30);
        const out = { seed: g.seed, rival: document.getElementById('rival').textContent, rivalVis: !document.getElementById('rival').classList.contains('hidden'), target: document.getElementById('target').textContent };
        let n = 0; while (g.state === 'playing' && n++ < 6000) j.tick(1 / 60); // sit still until Aryan has you
        n = 0; while (g.state !== 'over' && n++ < 600) j.tick(1 / 60);
        j.tick(1 / 60, 200);
        out.state = g.state; out.score = g.last ? g.last.score : -1;
        out.result = document.getElementById('over-challenge').textContent; out.button = document.getElementById('challenge-text').textContent;
        j.manual(false);
        return out;
      });
      await fp.waitForTimeout(900);
      await fp.screenshot({ path: `${outDir}/9-challenge-result.png` });
      check(going && run2.seed === mine.seed, `PLAY THE CHALLENGE flies the same course (seed ${run2.seed})`);
      check(run2.rivalVis && run2.rival === `Zed 7: ${mine.score.toLocaleString('en-US')}` && /9,217/.test(run2.target), `HUD: "${run2.rival}" beside "${run2.target}"`);
      const diff = run2.score - mine.score, n = (v) => v.toLocaleString('en-US');
      const want = diff > 0 ? 'YOU BEAT Zed 7! 🏆' : diff === 0 ? 'A TIE WITH Zed 7!' : `Zed 7 wins by ${n(-diff)}`;
      check(run2.state === 'over' && run2.result === want && run2.button === 'SEND IT BACK', `result: "${run2.result}", and the button says "${run2.button}"`);
    }
    // an edited link is ignored quietly
    const code = link.slice((url + '?c=').length);
    const bad = url + '?c=' + code.slice(0, 3) + (code[3] === 'A' ? 'B' : 'A') + code.slice(4);
    await fp.goto(bad, { waitUntil: 'load' });
    await fp.waitForSelector('#menu:not(.hidden)', { timeout: 60000 }).catch(() => {});
    const plain = await fp.evaluate(() => ({ banner: !document.getElementById('challenge').classList.contains('hidden'), start: document.getElementById('start-text').textContent, search: location.search }));
    check(!plain.banner && plain.start === 'TAP TO START' && !/c=/.test(plain.search), `an edited link opens the normal game, and the code is dropped from the address ("${plain.search}")`);
    await friend.close();
  }
}
check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''}`);
await browser.close();
console.log(failed ? `\n${failed} WEBKIT CHECK(S) FAILED` : '\nWEBKIT OK');
process.exit(failed ? 1 : 0);
