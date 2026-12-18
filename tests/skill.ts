// Difficulty study: flies "human-like" bots (slower reactions, jitter, the odd misread) through
// many courses and reports how long they last. Used to tune the speed ramp so a good run is 60-90 s.
//   npx tsx tests/skill.ts [runs=300]

import { hashString } from '../src/core/rng';
import { Bot, BotOpts } from '../src/sim/bot';
import { KIND_NAMES, E } from '../src/sim/types';
import { World } from '../src/sim/world';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const RUNS = parseInt(args.runs ?? '300', 10);

const PROFILES: Record<string, Partial<BotOpts>> = {
  beginner: { react: 0.4, stepT: 0.25, jitter: 0.4, mistake: 0.07, followCoins: false },
  casual: { react: 0.32, stepT: 0.21, jitter: 0.35, mistake: 0.035, followCoins: true },
  good: { react: 0.26, stepT: 0.185, jitter: 0.3, mistake: 0.014, followCoins: true },
  expert: { react: 0.22, stepT: 0.17, jitter: 0.2, mistake: 0.005, followCoins: true },
};

const pct = (a: number[], p: number): number => a[Math.min(a.length - 1, Math.floor(a.length * p))];

for (const [name, opts] of Object.entries(PROFILES)) {
  const times: number[] = [], dists: number[] = [], scores: number[] = [], nears: number[] = [];
  const killers = new Array(KIND_NAMES.length).fill(0);
  let byStumble = 0;
  for (let i = 0; i < RUNS; i++) {
    const seed = hashString(`skill-${name}-${i}`);
    const w = new World();
    w.reset(seed, 0);
    const bot = new Bot(w, { react: 0.22, stepT: 0.17, jitter: 0, mistake: 0, followCoins: false, eager: false, seed: seed ^ 0x5bd1e995, ...opts });
    let guard = 0;
    let lastKind = -1;
    while (w.alive && guard++ < 60 * 900) {
      bot.update();
      w.step(1 / 60);
      for (let k = 0; k < w.evCount; k++) if (w.events[k].type === E.Crash) lastKind = w.events[k].a;
      w.clearEvents();
    }
    times.push(w.time); dists.push(w.dist); scores.push(Math.floor(w.score)); nears.push(w.nearCount);
    if (lastKind >= 0) killers[lastKind]++;
    if (w.caughtReason === 1) byStumble++;
  }
  times.sort((a, b) => a - b); dists.sort((a, b) => a - b); scores.sort((a, b) => a - b);
  const avgNear = nears.reduce((a, b) => a + b, 0) / RUNS;
  console.log(`${name.padEnd(9)} time s  p10 ${pct(times, 0.1).toFixed(0).padStart(3)}  p50 ${pct(times, 0.5).toFixed(0).padStart(3)}  p90 ${pct(times, 0.9).toFixed(0).padStart(3)}  max ${times[RUNS - 1].toFixed(0).padStart(3)}`
    + `  | dist p50 ${pct(dists, 0.5).toFixed(0).padStart(5)}  | score p50 ${String(pct(scores, 0.5)).padStart(6)}  p90 ${String(pct(scores, 0.9)).padStart(6)}  max ${String(scores[RUNS - 1]).padStart(7)}`
    + `  | near/run ${avgNear.toFixed(1)}  | caught by 2nd stumble ${(100 * byStumble / RUNS).toFixed(0)}%`);
  console.log('          killers: ' + KIND_NAMES.map((n, k) => `${n} ${killers[k]}`).join(', '));
}
