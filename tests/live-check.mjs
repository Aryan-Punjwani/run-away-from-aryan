// Screenshots of the key moments on a (live) site at phone size, with measurements.
//   node tests/live-check.mjs <url> <outDir> [WxH]
// 01 start screen (plain URL, no test hooks) · 02 first 3 s of a run · 03 a stumble · 04 game over · 05 share card
// 06 the three heights mid-run · 07 game over with CHALLENGE A FRIEND · 08 nickname · 09 the link
// 10 the link opened on a friend's phone · 11 the challenge run · 12 result (lost) · 13 result (won)
// 14 SEND IT BACK · 15 the reply opened · 16 an edited link
import fs from 'node:fs';
import { chromium, devices } from 'playwright';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const out = process.argv[3] || 'shots/live-check';
const [W, H] = (process.argv[4] || '390x844').split('x').map(Number);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const phoneOpts = { ...devices['iPhone 14'], viewport: { width: W, height: H }, deviceScaleFactor: 3, permissions: ['clipboard-read', 'clipboard-write'] };
const ctx = await browser.newContext(phoneOpts);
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
    best: document.querySelector('#aryan-best').textContent, start: document.querySelector('#start-text').textContent,
    oldNote: !!document.querySelector('#aryan-note') || /hasn.{0,8}t played/i.test(document.documentElement.innerHTML),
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

// 02: a real tap on TAP TO START, then the first 3 seconds in real time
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
await page.evaluate(() => document.getElementById('btn-share-close').click());

// 06: the three heights, mid-run: one frame on each height, with a row of obstacles about 1.5 s ahead
const ROWS = ['LOW', 'MID', 'TOP'];
for (const row of [0, 1, 2]) {
  const got = await page.evaluate((row) => {
    const j = window.__jf, g = j.game, w = g.world;
    j.manual(true); j.bot(null); j.seed(7001 + row * 13);
    if (g.state !== 'menu') g.home();
    g.startRun();
    j.heights(); // (switches the recording of frames on)
    j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, false);
    const ahead = () => { let b = null; for (const o of w.obs) if (!o.hit && o.d - o.hz > w.dist + 0.5 && (!b || o.d < b.d)) b = o; return b ? (b.d - b.hz - w.dist) / w.speed : 9; };
    let n = 0;
    while (g.state === 'playing' && n++ < 20000) {
      w.shield = false; w.boostT = 0; // (no power-ups in these pictures)
      j.tick(1 / 60);
      const s = ahead();
      // an ordinary moment: no boost, no shield, not blinking after a knock, and obstacle frames in view
      if (w.dist > 500 && w.row === row && s > 1.0 && s < 1.6 && Math.abs(w.vx) + Math.abs(w.vy) < 0.05 && w.boostT <= 0 && w.mercyT <= 0 && !w.shield
        && j.heights().marks.filter((m) => m.strength >= 0.5).length >= 2) break;
    }
    const h = j.heights();
    const lit = [...document.querySelectorAll('#alt .on')];
    return { state: g.state, row: w.row, dist: Math.round(w.dist), altimeter: lit.map((e) => e.textContent).join(','), altColor: lit.length ? getComputedStyle(lit[0]).backgroundColor : '', ring: h.ring.color, sight: h.sight.color, frames: h.marks.length, colors: h.colors };
  }, row);
  // (the run above was fast-forwarded: let the announcements it left on screen fade before the picture)
  await page.waitForTimeout(1700);
  await page.screenshot({ path: `${out}/06-heights-${ROWS[row].toLowerCase()}.png` });
  note(`06 heights, pilot on ${ROWS[row]}: ${JSON.stringify(got)}`);
}

// 07: game over → the card has CHALLENGE A FRIEND next to PLAY AGAIN
const me = await page.evaluate(() => {
  const j = window.__jf, g = j.game, w = g.world;
  j.bot(null);
  let n = 0;
  while (g.state === 'playing' && n++ < 8000) { w.shield = false; w.boostT = 0; j.tick(1 / 60); }
  n = 0;
  while (g.state !== 'over' && n++ < 2000) j.tick(1 / 60);
  j.manual(false);
  return { state: g.state, score: g.last ? g.last.score : -1, seed: g.seed };
});
await page.waitForTimeout(2500);
const card = await page.evaluate(() => {
  const r = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) }; };
  return { button: document.getElementById('challenge-text').textContent, again: r('btn-again'), challenge: r('btn-challenge'), cause: document.getElementById('over-cause').textContent, score: document.getElementById('over-score').textContent, w: innerWidth, h: innerHeight };
});
await page.screenshot({ path: `${out}/07-game-over-challenge.png` });
note(`07 game over: ${JSON.stringify({ ...me, ...card })}`);

// 08: the first time, it asks for a nickname (real taps from here on)
await page.locator('#btn-challenge').tap({ force: true });
await page.waitForSelector('#nick:not(.hidden)');
await page.locator('#nick-input').fill('Sam 🚀');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/08-nickname.png` });
note(`08 nickname: ${JSON.stringify(await page.evaluate(() => ({ tip: document.querySelector('#nick .dlg-tip').textContent, note: document.getElementById('nick-note').textContent, fields: document.querySelectorAll('#nick input, #nick textarea, #nick select').length })))}`);

// 09: no share sheet here (as in an app's built-in browser): the link is copied and shown in a box
await page.waitForSelector('#nick:not(.opening)'); // (a dialog takes no taps in its first moments)
await page.locator('#nick-ok').tap({ force: true });
await page.waitForSelector('#link:not(.hidden)');
await page.waitForTimeout(400);
const made = await page.evaluate(async () => ({ link: document.getElementById('link-box').value, status: document.getElementById('link-status').textContent, clipboard: await navigator.clipboard.readText().catch((e) => 'unreadable: ' + e.message), stored: Object.keys(localStorage), cookies: document.cookie }));
await page.screenshot({ path: `${out}/09-link-copied.png` });
note(`09 link: ${JSON.stringify(made)}`);
const link = made.link;

// 10: the friend's phone: a fresh browser profile, the link exactly as it was shared (no test hooks)
const friend = await browser.newContext(phoneOpts);
const fp = await friend.newPage();
fp.on('pageerror', (e) => note('[friend pageerror] ' + e.message));
await fp.goto(link, { waitUntil: 'load' });
await fp.waitForSelector('#menu:not(.hidden)');
await fp.waitForTimeout(2500);
const opened = await fp.evaluate(() => {
  const vis = (id) => { const e = document.getElementById(id); return !e.classList.contains('hidden') && e.getClientRects().length > 0; };
  return { banner: vis('challenge') ? document.getElementById('ch-line').textContent.replace(/\s+/g, ' ').trim() : '(no banner)', button: document.getElementById('start-text').textContent, aryanBest: document.getElementById('aryan-best').textContent, aryanBestVisible: vis('aryan-best'), modeButtons: vis('modes'), hooks: typeof window.__jf };
});
await fp.screenshot({ path: `${out}/10-challenge-opened.png` });
note(`10 friend opens the link: ${JSON.stringify(opened)}`);

// 11: a real tap on PLAY THE CHALLENGE; 2 s into the run the HUD shows the friend's score to beat
await fp.locator('#btn-start').tap({ force: true });
await fp.waitForTimeout(2000);
const hud = await fp.evaluate(() => ({ rival: document.getElementById('rival').textContent, rivalVisible: !document.getElementById('rival').classList.contains('hidden'), target: document.getElementById('target').textContent, score: document.getElementById('score').textContent }));
await fp.screenshot({ path: `${out}/11-challenge-run.png` });
note(`11 challenge run: ${JSON.stringify(hud)}`);

// 12: nobody steers, so Aryan catches this player soon: "<name> wins by <difference>" + SEND IT BACK
await fp.waitForSelector('#over:not(.hidden)', { timeout: 120000 });
await fp.waitForTimeout(2600);
const lost = await fp.evaluate(() => ({ result: document.getElementById('over-challenge').textContent, score: document.getElementById('over-score').textContent, button: document.getElementById('challenge-text').textContent, title: document.getElementById('over-title').textContent }));
await fp.screenshot({ path: `${out}/12-result-lost.png` });
note(`12 result (lost): ${JSON.stringify(lost)}`);

// 13: the same link again, flown well this time (test pilot): "YOU BEAT <name>! 🏆"
await fp.goto(link + '&debug', { waitUntil: 'load' });
await fp.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
await fp.locator('#btn-start').tap({ force: true });
await fp.waitForFunction(() => window.__jf.game.state === 'playing');
const won = await fp.evaluate((beat) => {
  const j = window.__jf, g = j.game, w = g.world;
  navigator.share = undefined; navigator.canShare = undefined;
  j.manual(true);
  j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, false);
  let n = 0;
  while (g.state === 'playing' && w.score < beat + 150 && n++ < 60000) j.tick(1 / 60);
  const marker = document.getElementById('rival').textContent;
  j.bot(null);
  n = 0;
  while (g.state === 'playing' && n++ < 8000) { w.shield = false; w.boostT = 0; j.tick(1 / 60); }
  n = 0;
  while (g.state !== 'over' && n++ < 2000) j.tick(1 / 60);
  j.manual(false);
  return { seed: g.seed, score: g.last ? g.last.score : -1, marker };
}, me.score);
await fp.waitForTimeout(2600);
const wonCard = await fp.evaluate(() => ({ result: document.getElementById('over-challenge').textContent, button: document.getElementById('challenge-text').textContent, badges: [...document.querySelectorAll('#over-badges > *')].map((e) => e.textContent) }));
await fp.screenshot({ path: `${out}/13-result-won.png` });
note(`13 result (won): ${JSON.stringify({ ...won, sameCourse: won.seed === me.seed, ...wonCard })}`);

// 14: SEND IT BACK: this player's own nickname, their score, the same course
await fp.locator('#btn-challenge').tap({ force: true });
await fp.waitForSelector('#nick:not(.hidden)');
await fp.locator('#nick-input').fill('Bo');
await fp.waitForSelector('#nick:not(.opening)');
await fp.locator('#nick-ok').tap({ force: true });
await fp.waitForSelector('#link:not(.hidden)');
await fp.waitForTimeout(400);
const back = await fp.evaluate(() => ({ title: document.getElementById('link-title').textContent, link: document.getElementById('link-box').value, status: document.getElementById('link-status').textContent }));
await fp.screenshot({ path: `${out}/14-send-it-back.png` });
note(`14 send it back: ${JSON.stringify(back)}`);

// 15: the reply, opened on the first phone
const p2 = await ctx.newPage();
await p2.goto(back.link, { waitUntil: 'load' });
await p2.waitForSelector('#menu:not(.hidden)');
await p2.waitForTimeout(2500);
const reply = await p2.evaluate(() => ({ banner: document.getElementById('challenge').classList.contains('hidden') ? '(no banner)' : document.getElementById('ch-line').textContent.replace(/\s+/g, ' ').trim(), button: document.getElementById('start-text').textContent, aryanBest: document.getElementById('aryan-best').textContent }));
await p2.screenshot({ path: `${out}/15-reply-opened.png` });
note(`15 the reply opened: ${JSON.stringify(reply)}`);

// 16: an edited link (one character changed): ignored quietly, the normal game opens
const cut = link.indexOf('?c=') + 3;
const edited = link.slice(0, cut + 4) + (link[cut + 4] === 'A' ? 'B' : 'A') + link.slice(cut + 5);
await p2.goto(edited, { waitUntil: 'load' });
await p2.waitForSelector('#menu:not(.hidden)');
await p2.waitForTimeout(1500);
const plain = await p2.evaluate(() => ({ banner: !document.getElementById('challenge').classList.contains('hidden'), button: document.getElementById('start-text').textContent, modeButtons: !document.getElementById('modes').classList.contains('hidden'), address: location.search }));
await p2.screenshot({ path: `${out}/16-edited-link.png` });
note(`16 edited link (${edited}): ${JSON.stringify(plain)}`);

fs.writeFileSync(`${out}/notes.txt`, log.join('\n') + '\n');
await browser.close();
