// Records gameplay clips of the game for reels: 1080x1920, 60 fps, frame-perfect.
//
//   node tests/capture.mjs <url> <outDir> [clip ...]
//
// Every frame is stepped by hand (1/60 s of game time, then a screenshot), so the video is perfectly
// smooth however slow the capture machine is. The clips have no sound.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const url = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const outDir = process.argv[3] || 'shots/clips';
const DRY = process.argv.includes('--dry'); // rehearse: run the choreography and print what happens, record nothing
const only = process.argv.slice(4).filter((a) => !a.startsWith('--'));
fs.mkdirSync(outDir, { recursive: true });

const FPS = 60;
const W = 360, H = 640, SCALE = 3; // → 1080 x 1920

const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

async function newPage() {
  const ctx = await browser.newContext({
    ...devices['iPhone 14'], viewport: { width: W, height: H }, screen: { width: W, height: H }, deviceScaleFactor: SCALE,
  });
  const page = await ctx.newPage();
  page.__cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  if (process.env.TRACE) page.on('console', (m) => { if (m.text().startsWith('f')) console.log(m.text()); });
  await page.goto(url + '?debug', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 60000 });
  await page.waitForTimeout(1200); // music is composed in the background; let it finish
  if (process.env.NM) await page.evaluate((v) => { const [s, d] = v.split(','); window.__nmSeed = +s; window.__nmDist = +d; }, process.env.NM);
  await page.evaluate(() => {
    const j = window.__jf, g = j.game;
    g.audio.setMuted(true);
    // full-resolution 3D for the recording, and no automatic quality changes
    g.stage.maxDpr = 3;
    g.stage.autoQuality = false;
    g.stage.resize();
    j.manual(true);
    // UI animations are stepped with the game clock (see step())
    window.__held = new WeakSet();
    window.__trace = true; // the staged clips log their timing (shown with TRACE=1)
    window.__step = (n = 1) => {
      for (let i = 0; i < n; i++) j.tick(1 / 60);
      for (const a of document.getAnimations()) {
        if (!window.__held.has(a)) { window.__held.add(a); a.pause(); }
        const end = a.effect ? a.effect.getComputedTiming().endTime : Infinity;
        const t = (Number(a.currentTime) || 0) + (1000 / 60) * n;
        if (t >= end) a.finish(); else a.currentTime = t;
      }
    };
    /** Run game time forward without recording. */
    /** Fly ahead off camera. `clean` keeps power-ups out of the lead-in too, so no stale banner opens the clip. */
    window.__skipTo = (dist, clean) => { const w = g.world; let n = 0; while (w.dist < dist && g.state === 'playing' && n++ < 40000) { if (clean) window.__noPower(); j.tick(1 / 60); } };
    window.__next = (kind) => {
      const w = g.world;
      let best = null;
      for (const o of w.obs) if ((kind === undefined || o.kind === kind) && !o.hit && o.d - o.hz > w.dist + 0.5 && (!best || o.d < best.d)) best = o;
      return best;
    };
    window.__secondsTo = (o) => (o.d - o.hz - 0.4 - g.world.dist) / g.world.speed;
    /** For the staged clips: no shield or boost in play, and none to pick up. */
    window.__noPower = () => { const w = g.world; w.shield = false; w.boostT = 0; for (const p of w.picks) p.x = 99; };
    window.__goTo = (lane, row) => {
      const w = g.world;
      for (let k = 0; k < 6 && (w.lane !== lane || w.row !== row); k++) {
        if (w.lane !== lane) w.input(w.lane < lane ? 1 : 0);
        else w.input(w.row < row ? 2 : 3);
      }
    };
  });
  return page;
}

/** What the rehearsal prints: one line whenever something worth seeing changes. */
const STATE = () => { const g = window.__jf.game, w = g.world; return `${g.state} stumbles=${w.stumbleCount} close=${w.chaserClose} near=${w.nearCount} smashed=${w.smashCount} boost=${w.boostT > 0} shield=${w.shield} beat=${w.beatAryan} stage=${window.__stage ?? '-'} dist=${Math.round(w.dist / 50) * 50}`; };

/** Record `seconds` of game time; `each(frame)` runs in the page before every frame. */
async function record(page, name, seconds, each) {
  if (DRY) {
    let last = '';
    const off = [];
    for (let f = 0; f < Math.round(seconds * FPS); f++) {
      const [st, vis] = await page.evaluate(([fn, f, state]) => {
        if (fn) (0, eval)(`(${fn})`)(f);
        window.__step(1);
        // is Aryan's face fully on screen this frame? (only matters while flying)
        const L = window.__jf.layout(), h = L.head;
        const vis = L.state !== 'playing' || (L.chaserVisible && h.y0 >= 0 && h.y1 <= L.H - 12 && h.x0 >= 0 && h.x1 <= L.W)
          ? '' : `${L.chaserVisible ? '' : 'hidden '}head ${h.x0},${h.y0}..${h.x1},${h.y1} player ${L.player.x0},${L.player.y0}..${L.player.x1},${L.player.y1}`;
        return [(0, eval)(`(${state})`)(), vis];
      }, [each ? each.toString() : '', f, STATE.toString()]);
      if (st !== last) { console.log(`  ${name} @${(f / FPS).toFixed(2)}s  ${st}`); last = st; }
      if (vis) off.push(`${(f / FPS).toFixed(2)}s ${vis}`);
    }
    console.log(`  ${name}: Aryan's face fully on screen (12 px clear of the bottom) in ${Math.round(seconds * FPS) - off.length}/${Math.round(seconds * FPS)} playing frames`);
    for (const o of off.slice(0, 12)) console.log(`    off: ${o}`);
    return null;
  }
  const file = path.join(outDir, `${name}.mp4`);
  // JPEG frames in (full-range), standard HD video out (BT.709, limited range) so every editor and phone shows the same colours
  const ff = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', 'scale=1080:1920:flags=lanczos:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-pix_fmt', 'yuv420p',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-r', String(FPS), '-movflags', '+faststart', '-an', file,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => { ff.on('close', (c) => (c === 0 ? res() : rej(new Error('ffmpeg exit ' + c)))); });
  const frames = Math.round(seconds * FPS);
  const t0 = Date.now();
  for (let f = 0; f < frames; f++) {
    await page.evaluate(([fn, f]) => { if (fn) (0, eval)(`(${fn})`)(f); window.__step(1); }, [each ? each.toString() : '', f]);
    const { data } = await page.__cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 96, optimizeForSpeed: true });
    if (!ff.stdin.write(Buffer.from(data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await done;
  console.log(`${name}.mp4  ${seconds}s  (${((Date.now() - t0) / 1000).toFixed(0)}s to record)`);
  return file;
}

const CLIPS = {
  // 1. the start screen: the title, Aryan's face, "Aryan hasn't played yet"
  async '01_start_screen'(page) {
    await page.evaluate(() => window.__step(90));
    await record(page, '01_start_screen', 7);
  },

  // 2. the first seconds of a run: the swipe that starts it, and Aryan right there chasing you
  async '02_chase_opening'(page) {
    await page.evaluate(() => window.__step(60));
    await record(page, '02_chase_opening', 5, (f) => {
      const j = window.__jf, g = j.game;
      if (f === 24) {
        j.seed(4242); g.setMode('endless'); g.startRun();
        j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch');
      }
    });
  },

  // 3. weaving at speed, Aryan behind you the whole time
  async '03_weaving_with_aryan'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      j.seed(20261217); g.setMode('endless'); g.startRun();
      j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch');
      window.__skipTo(2600, true);
      window.__step(2);
    });
    await record(page, '03_weaving_with_aryan', 9, () => window.__noPower());
  },

  // 4. a streak of close calls: the pilot dodges at the last moment, every time
  async '04_near_miss_streak'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      j.seed(window.__nmSeed || 9090); g.setMode('endless'); g.startRun();
      j.bot({ react: 0.16, stepT: 0.15 }, 'touch');
      window.__skipTo(window.__nmDist || 2000, true);
      j.bot({ react: 0.16, stepT: 0.14 }, 'touch', 0.07);
      window.__step(2);
    });
    await record(page, '04_near_miss_streak', 9, () => window.__noPower());
  },

  // 5. clip an obstacle: stumble, and Aryan is suddenly right there
  async '05_stumble_aryan_close'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      j.seed(5150); g.setMode('endless'); g.startRun();
      j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch');
      window.__skipTo(1160, true);
      window.__stage = 0;
      window.__step(2);
    });
    await record(page, '05_stumble_aryan_close', 10, (f) => {
      const j = window.__jf, g = j.game, w = g.world;
      window.__noPower();
      if (window.__stage === 0 && f > 40) {
        // pick the next solid, stationary obstacle that has a way out beside it, and sit in front of it...
        const o = window.__next();
        // (towers, skyscraper corners and billboards: wide enough that a late dodge always clips them)
        if (o && !o.soft && (o.kind === 0 || o.kind === 1 || o.kind === 3) && window.__secondsTo(o) > 0.7 && window.__secondsTo(o) < 1.3) {
          let rowMask = 0;
          for (const x of w.obs) if (Math.abs(x.d - o.d) < 8) rowMask |= x.mask;
          let pick = null;
          for (let c = 0; c < 9 && !pick; c++) {
            if (!(o.mask & (1 << c))) continue;
            const lane = c % 3, row = (c / 3) | 0;
            for (const [dl, dr] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
              const l2 = lane + dl, r2 = row + dr;
              if (l2 < 0 || l2 > 2 || r2 < 0 || r2 > 2) continue;
              if (!(rowMask & (1 << (r2 * 3 + l2)))) { pick = [c, r2 * 3 + l2]; break; }
            }
          }
          // the move into position must not pass through anything you are flying alongside right now
          if (pick) {
            let busy = 0;
            for (const x of w.obs) if (x !== o && !x.hit && x.d + x.hz > w.dist - 1.5 && x.d - x.hz < w.dist + w.speed * 0.6) busy |= x.mask;
            let l = w.lane, rw = w.row;
            const tl = pick[0] % 3, tr = (pick[0] / 3) | 0;
            while (l !== tl) { l += l < tl ? 1 : -1; if (busy & (1 << (rw * 3 + l))) pick = null; }
            while (pick && rw !== tr) { rw += rw < tr ? 1 : -1; if (busy & (1 << (rw * 3 + l))) pick = null; }
          }
          if (pick) {
            j.bot(null);
            window.__goTo(pick[0] % 3, (pick[0] / 3) | 0);
            window.__ob = o;
            window.__to = pick[1];
            window.__stage = 1;
          }
        }
      } else if (window.__stage === 1) {
        if (window.__trace) console.log(`f${f} secTo=${window.__secondsTo(window.__ob).toFixed(4)} kind=${window.__ob.kind} cell=${w.lane},${w.row} to=${window.__to} px=${w.px.toFixed(2)},${w.py.toFixed(2)} ob=${window.__ob.cx.toFixed(2)},${window.__ob.cy.toFixed(2)} hx=${window.__ob.hx} hy=${window.__ob.hy} mask=${window.__ob.mask.toString(2)} alive=${w.alive}`);
        // ...and pull out one frame too late: the edge clips you
        if (window.__secondsTo(window.__ob) <= 1 / 60 + 1e-4) {
          window.__goTo(window.__to % 3, (window.__to / 3) | 0);
          window.__stage = 2;
          window.__at = f;
        }
      } else if (window.__stage === 2 && f > window.__at + 8) {
        j.bot({ react: 0.16, stepT: 0.15 }, 'touch');
        // got away clean after all? line up the next one (while there is still clip left to show him close)
        window.__stage = w.stumbleCount === 0 && f < 300 ? 0 : 3;
      }
    });
  },

  // 6. caught: the crash, his face, and the game over card
  async '06_caught_game_over'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      localStorage.clear();
      j.seed(424242); g.setMode('endless'); g.startRun();
      j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch');
      window.__skipTo(1560, true);
      window.__stage = 0;
      window.__step(2);
    });
    await record(page, '06_caught_game_over', 9, (f) => {
      const j = window.__jf, g = j.game, w = g.world;
      if (g.state === 'playing') window.__noPower();
      if (window.__stage === 0 && f > 80) {
        const o = window.__next();
        if (o && !o.soft && (o.kind === 0 || o.kind === 3 || o.kind === 7) && window.__secondsTo(o) > 0.5 && window.__secondsTo(o) < 1.1) {
          j.bot(null);
          let cell = -1;
          for (let c = 0; c < 9; c++) if (o.mask & (1 << c)) { cell = c; break; }
          window.__goTo(cell % 3, (cell / 3) | 0);
          window.__stage = 1;
        }
      }
    });
  },

  // 7. the share card: game over, tap SHARE YOUR SCORE, the card ("I SCORED …" + the link)
  async '07_share_card'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      // as in an app's built-in browser: no share sheet, so the game shows the card itself
      navigator.share = undefined; navigator.canShare = undefined;
      j.seed(515151); g.setMode('endless'); g.startRun();
      j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, false);
      window.__skipTo(900, true);
      j.bot(null);
      let n = 0;
      while (g.state === 'playing' && n++ < 6000) { window.__noPower(); j.tick(1 / 60); }
      n = 0;
      while (g.state !== 'over' && n++ < 2000) window.__step(1);
      window.__step(120);
    });
    await record(page, '07_share_card', 8, (f) => {
      if (f === 70) document.querySelector('#btn-share').click();
    });
  },
};

for (const [name, fn] of Object.entries(CLIPS)) {
  if (only.length && !only.some((o) => name.includes(o))) continue;
  const page = await newPage();
  try {
    await fn(page);
  } catch (e) {
    console.log(`${name} FAILED: ${e.message}`);
  }
  await page.context().close();
}
await browser.close();
