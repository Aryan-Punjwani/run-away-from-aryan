// Headless fairness + logic test.  Run: npm run test:fair [-- seeds=3000]
//
// 1. Generates thousands of courses and re-validates every row with the independent validator:
//    always >= 1 safe cell, and no dead ends within human swipe timing.
// 2. Checks every coin inside a row sits on a safe cell.
// 3. Flies a strict, by-the-book bot (same reaction model as the validator, real collision code)
//    through real courses: it must never be touched.

import { CFG, speedAt } from '../src/config';
import { hashString } from '../src/core/rng';
import { Course, validateRows } from '../src/sim/generator';
import { ALL_CELLS, KIND_NAMES } from '../src/sim/types';
import { World } from '../src/sim/world';
import { Bot, BOT_STRICT } from '../src/sim/bot';
import { LANE_X, ROW_Y } from '../src/config';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const SEEDS = parseInt(args.seeds ?? '3000', 10);
const DIST = parseInt(args.dist ?? '9000', 10);
const FLY_SEEDS = parseInt(args.fly ?? '400', 10);
const FLY_DIST = parseInt(args.flydist ?? '7000', 10);

let failures = 0;
function fail(msg: string): void {
  failures++;
  if (failures <= 25) console.error('FAIL: ' + msg);
}

// ---------------------------------------------------------------- 1 + 2: structure
const t0 = Date.now();
let totalRows = 0, totalObs = 0, totalCoins = 0, minSafe = 9, fallbacks = 0, tightest = 99;
const kindCount = new Array(KIND_NAMES.length).fill(0);
const safeHist = new Array(10).fill(0);

for (let i = 0; i < SEEDS; i++) {
  const seed = hashString('fair-' + i);
  const c = new Course(seed);
  c.ensure(DIST);
  const issues = validateRows(c.rows);
  for (const is of issues) fail(`seed ${seed} row ${is.index} @${c.rows[is.index].front.toFixed(0)}m: ${is.reason}`);
  fallbacks += c.fallbackCount;
  totalRows += c.rows.length;
  totalObs += c.obs.length;
  totalCoins += c.coins.length;
  for (const r of c.rows) {
    let n = 0;
    for (let b = 0; b < 9; b++) if ((~r.mask & ALL_CELLS) & (1 << b)) n++;
    safeHist[n]++;
    if (n < minSafe) minSafe = n;
    if (!((~r.mask & ALL_CELLS) & (1 << r.guide))) fail(`seed ${seed}: coin trail cell blocked at ${r.front.toFixed(0)}m`);
  }
  for (let k = 1; k < c.rows.length; k++) {
    const t = (c.rows[k].front - c.rows[k - 1].back) / speedAt(c.rows[k].front);
    if (t < tightest) tightest = t;
  }
  // every obstacle must lie inside some row, and the row mask must cover it
  let ri = 0;
  for (const o of c.obs) {
    kindCount[o.kind]++;
    while (ri < c.rows.length && c.rows[ri].back < o.d - o.hz - 1e-6) ri++;
    const r = c.rows[ri];
    if (!r || o.d - o.hz < r.front - 1e-6 || o.d + o.hz > r.back + 1e-6) fail(`seed ${seed}: obstacle outside its row at ${o.d.toFixed(0)}m`);
    else if ((o.mask & r.mask) !== o.mask) fail(`seed ${seed}: row mask misses an obstacle at ${o.d.toFixed(0)}m`);
  }
  // coins inside a row's depth must be on a safe cell
  ri = 0;
  for (const coin of c.coins) {
    while (ri < c.rows.length && c.rows[ri].back < coin.d - 1) ri++;
    const r = c.rows[ri];
    if (!r || coin.d < r.front - 1 || r.mask === 0) continue;
    let ok = false;
    for (let b = 0; b < 9; b++) {
      if (!((~r.mask & ALL_CELLS) & (1 << b))) continue;
      if (Math.abs(LANE_X[b % 3] - coin.x) < 0.3 && Math.abs(ROW_Y[(b / 3) | 0] - coin.y) < 0.3) ok = true;
    }
    if (!ok) fail(`seed ${seed}: coin inside a blocked cell at ${coin.d.toFixed(0)}m (${coin.x.toFixed(1)}, ${coin.y.toFixed(1)})`);
  }
}
console.log(`structure: ${SEEDS} courses x ${DIST} m, ${totalRows} rows, ${totalObs} obstacles, ${totalCoins} coins in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(`  fewest safe cells in any row: ${minSafe}   safe-cell histogram [1..9]: ${safeHist.slice(1).join(' ')}`);
console.log(`  tightest gap between rows: ${tightest.toFixed(3)} s   safety-net rows: ${fallbacks}`);
console.log('  obstacles by kind: ' + KIND_NAMES.map((n, i) => `${n} ${kindCount[i]}`).join(', '));
if (fallbacks > 0) fail(`${fallbacks} rows needed the safety net`);

// ---------------------------------------------------------------- 3: strict bot through real collisions
const t1 = Date.now();
let flown = 0, touched = 0, near = 0, coinsGot = 0, coinsSeen = 0;
for (let i = 0; i < FLY_SEEDS; i++) {
  const seed = hashString('fly-' + i);
  const w = new World();
  w.reset(seed, 0);
  let spawned = 0;
  w.onCoinSpawn = () => { spawned++; };
  const bot = new Bot(w, BOT_STRICT);
  const dt = 1 / 60;
  let guard = 0;
  while (w.alive && w.dist < FLY_DIST && guard++ < 60 * 600) {
    bot.update();
    w.step(dt);
    w.clearEvents();
  }
  flown += w.dist;
  near += w.nearCount;
  coinsGot += w.coinCount;
  coinsSeen += spawned;
  if (!w.alive || w.stumbleCount > 0) {
    touched++;
    fail(`strict bot was hit: seed ${seed} at ${w.dist.toFixed(0)} m (alive=${w.alive}, stumbles=${w.stumbleCount}, t=${w.time.toFixed(1)}s)`);
  }
}
console.log(`strict bot: ${FLY_SEEDS} runs, ${(flown / 1000).toFixed(0)} km flown, touched in ${touched} runs, ${near} near misses, coins ${coinsGot}/${coinsSeen} in ${((Date.now() - t1) / 1000).toFixed(1)} s`);

// time to reach landmarks (for tuning notes)
{
  let t = 0, d = 0;
  const marks = [500, 1000, 2000, CFG.RAMP_D, 5000];
  let mi = 0;
  const out: string[] = [];
  while (mi < marks.length) {
    d += speedAt(d) * 0.01;
    t += 0.01;
    if (d >= marks[mi]) { out.push(`${marks[mi]} m @ ${t.toFixed(0)} s`); mi++; }
  }
  console.log('  speed ramp: ' + out.join(', '));
}

if (failures > 0) {
  console.error(`\n${failures} FAILURE(S)`);
  process.exit(1);
}
console.log('\nALL FAIR: every row has a reachable safe cell, no dead ends, strict bot untouched.');
