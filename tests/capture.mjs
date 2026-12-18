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
const only = process.argv.slice(4);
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
  await page.goto(url + '?debug', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 60000 });
  await page.waitForTimeout(1200); // music is composed in the background; let it finish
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
    window.__skipTo = (dist) => { const w = g.world; let n = 0; while (w.dist < dist && g.state === 'playing' && n++ < 40000) j.tick(1 / 60); };
    window.__next = (kind) => {
      const w = g.world;
      let best = null;
      for (const o of w.obs) if ((kind === undefined || o.kind === kind) && !o.hit && o.d - o.hz > w.dist + 0.5 && (!best || o.d < best.d)) best = o;
      return best;
    };
    window.__secondsTo = (o) => (o.d - o.hz - 0.4 - g.world.dist) / g.world.speed;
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

/** Record `seconds` of game time; `each(frame)` runs in the page before every frame. */
async function record(page, name, seconds, each) {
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
  // 1. the start screen: title, Aryan hovering behind the pilot
  async '01_start_screen'(page) {
    await page.evaluate(() => window.__step(90));
    await record(page, '01_start_screen', 7);
  },

  // 2. weaving at top speed
  async '02_high_speed_weaving'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      j.seed(20261217); g.setMode('endless'); g.startRun();
      j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch');
      window.__skipTo(2950);
      window.__step(2);
    });
    await record(page, '02_high_speed_weaving', 9);
  },

  // 3. a streak of close calls: the pilot dodges at the last moment, every time
  async '03_near_miss_streak'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      j.seed(777001); g.setMode('endless'); g.startRun();
      j.bot({ react: 0.16, stepT: 0.15 }, 'touch');
      window.__skipTo(1250);
      j.bot({ react: 0.16, stepT: 0.14 }, 'touch', 0.07);
      window.__step(2);
    });
    await record(page, '03_near_miss_streak', 9);
  },

  // 4. speed boost: grab it and smash through everything
  async '04_speed_boost'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game, w = g.world;
      j.seed(31337); g.setMode('endless'); g.startRun();
      j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch');
      // fly until a speed boost is 1.6 s ahead
      let n = 0;
      while (g.state === 'playing' && n++ < 30000) {
        const p = w.picks.find((p) => p.type === 0 && p.d > w.dist);
        if (p && w.dist > 900 && (p.d - w.dist) / w.speed < 1.6) break;
        j.tick(1 / 60);
      }
      window.__step(2);
    });
    await record(page, '04_speed_boost', 9, () => {
      const j = window.__jf, w = j.game.world;
      // while boosting: no dodging, just plough through; steer again just before it ends
      if (w.boostT > 0.9 && !window.__plough) { window.__plough = true; j.bot(null); window.__goTo(1, 1); }
      if (window.__plough && w.boostT <= 0.9) { window.__plough = false; j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch'); }
    });
  },

  // 5. clip an obstacle: stumble, and Aryan is suddenly right there
  async '05_stumble_aryan_close'(page) {
    await page.evaluate(() => {
      const j = window.__jf, g = j.game;
      j.seed(5150); g.setMode('endless'); g.startRun();
      j.bot({ followCoins: true, react: 0.16, stepT: 0.15 }, 'touch');
      window.__skipTo(1020);
      window.__stage = 0;
      window.__step(2);
    });
    await record(page, '05_stumble_aryan_close', 10, (f) => {
      const j = window.__jf, g = j.game, w = g.world;
      if (window.__stage === 0 && f > 70) {
        // pick the next solid obstacle, sit in front of it...
        const o = window.__next();
        if (o && !o.soft && o.kind !== 9 && window.__secondsTo(o) > 0.7 && window.__secondsTo(o) < 1.3) {
          j.bot(null);
          let cell = -1;
          for (let c = 0; c < 9; c++) if (o.mask & (1 << c)) { cell = c; break; }
          window.__goTo(cell % 3, (cell / 3) | 0);
          window.__ob = o;
          window.__stage = 1;
        }
      } else if (window.__stage === 1) {
        // ...and pull out a hair too late: the edge clips you
        const o = window.__ob;
        if (window.__secondsTo(o) < 0.035) {
          let to = -1;
          for (const c of [w.row * 3 + w.lane - 1, w.row * 3 + w.lane + 1, (w.row + 1) * 3 + w.lane, (w.row - 1) * 3 + w.lane]) {
            if (c < 0 || c > 8) continue;
            if (Math.abs((c % 3) - w.lane) + Math.abs(((c / 3) | 0) - w.row) !== 1) continue;
            if (!(o.mask & (1 << c))) { to = c; break; }
          }
          if (to >= 0) window.__goTo(to % 3, (to / 3) | 0);
          window.__stage = 2;
          window.__at = f;
        }
      } else if (window.__stage === 2 && f > window.__at + 8) {
        j.bot({ react: 0.16, stepT: 0.15 }, 'touch');
        window.__stage = 3;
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
      window.__skipTo(1560);
      window.__stage = 0;
      window.__step(2);
    });
    await record(page, '06_caught_game_over', 9, (f) => {
      const j = window.__jf, g = j.game, w = g.world;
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
