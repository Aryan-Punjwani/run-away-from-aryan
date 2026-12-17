// Screenshot helper for visual review.
//   node tests/shot.mjs <outDir> [url] [device=phone|desktop] [scenario]
// Scenarios: menu, play (bot flies, shots at several distances), over
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'shots';
const url = process.argv[3] || 'http://localhost:5173/';
const device = process.argv[4] || 'phone';
const scenario = process.argv[5] || 'all';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'],
});
const ctxOpts = device === 'phone'
  ? { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
  : { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 };
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

const sep = url.includes('?') ? '&' : '?';
await page.goto(url + sep + 'debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu', null, { timeout: 30000 });
await page.waitForTimeout(900);
const shot = async (name) => {
  const f = path.join(outDir, `${device}-${name}.png`);
  await page.screenshot({ path: f });
  console.log('saved', f);
};

if (scenario === 'all' || scenario === 'menu') await shot('menu');

if (scenario === 'all' || scenario === 'play' || scenario === 'over') {
  // deterministic: fixed seed, frame-stepped, bot at the controls
  await page.evaluate(() => {
    const j = window.__jf;
    j.seed(12345);
    j.manual(true);
    j.game.setMode('endless');
    j.game.startRun();
    j.bot({ followCoins: true, eager: true, react: 0.12, stepT: 0.13 }, true);
  });
  const stepTo = async (dist) => {
    await page.evaluate((d) => {
      const j = window.__jf;
      let guard = 0;
      while (j.game.world.dist < d && j.game.state === 'playing' && guard++ < 20000) j.tick(1 / 60);
    }, dist);
  };
  if (scenario !== 'over') {
    for (const d of [60, 230, 420, 700, 1100, 1700, 2600, 3400]) {
      await stepTo(d);
      await shot('play-' + String(d).padStart(4, '0'));
      console.log(JSON.stringify(await page.evaluate(() => window.__jf.info())));
    }
  }
  if (scenario === 'all' || scenario === 'over') {
    // crash on purpose: detach the bot and fly straight
    await page.evaluate(() => {
      const j = window.__jf;
      j.bot(null);
      let guard = 0;
      while (j.game.state === 'playing' && guard++ < 6000) j.tick(1 / 60);
    });
    for (const [name, frames] of [['caught-a', 12], ['caught-b', 22], ['caught-c', 20], ['over', 60]]) {
      await page.evaluate((n) => window.__jf.tick(1 / 60, n), frames);
      await page.waitForTimeout(name === 'over' ? 900 : 80);
      await shot(name);
    }
    console.log(JSON.stringify(await page.evaluate(() => window.__jf.info())));
  }
}

if (errors.length) console.log('CONSOLE:\n' + [...new Set(errors)].slice(0, 30).join('\n'));
else console.log('no console errors');
await browser.close();
