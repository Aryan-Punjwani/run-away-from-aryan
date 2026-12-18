// The test pilot: plays whole runs through real touch swipes at human speed (slow reactions,
// uneven timing, the odd misread) and reports the scores. A difficulty check only: its scores are
// never Aryan's (ARYAN_BEST in src/config.ts is his own real score, set by him).
//   node tests/pilot.mjs [url] [runs] [profile]
import { chromium, devices } from 'playwright';
const url = process.argv[2] || 'http://localhost:5173/';
const runs = +(process.argv[3] || 10);
const PROFILES = {
  // reaction time, seconds per swipe, timing spread, chance of misreading a row
  newcomer: { react: 0.4, stepT: 0.25, jitter: 0.4, mistake: 0.07, followCoins: false },
  regular: { react: 0.32, stepT: 0.21, jitter: 0.35, mistake: 0.035, followCoins: true },
};
const profile = process.argv[4] || 'newcomer';
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
const out = [];
for (let i = 1; i <= runs; i++) {
  const r = await page.evaluate(({ seed, opts }) => {
    const j = window.__jf, g = j.game;
    j.manual(true);
    j.seed(1000 + seed);
    if (g.state !== 'menu') g.goMenu();
    g.setMode('endless');
    g.startRun();
    j.bot({ ...opts, seed }, 'touch');
    let n = 0;
    while (g.state === 'playing' && n++ < 60 * 600) j.tick(1 / 60);
    const w = g.world;
    const res = { seed: 1000 + seed, score: Math.floor(w.score), seconds: +w.time.toFixed(1), metres: Math.floor(w.dist), coins: w.coinCount, close: w.nearCount, stumbles: w.stumbleCount, mult: w.mult };
    j.bot(null);
    for (let k = 0; k < 260; k++) j.tick(1 / 60);
    return res;
  }, { seed: i, opts: PROFILES[profile] });
  out.push(r);
  console.log(JSON.stringify(r));
}
await browser.close();
const s = out.map((r) => r.score).sort((a, b) => a - b);
const t = out.map((r) => r.seconds).sort((a, b) => a - b);
console.log(`\n${profile}: ${runs} runs | best ${s[s.length - 1]} | median ${s[Math.floor(s.length / 2)]} | worst ${s[0]} | median run ${t[Math.floor(t.length / 2)]} s, longest ${t[t.length - 1]} s`);
