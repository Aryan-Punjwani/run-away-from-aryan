// Headless logic test for the wall bump and the "beat Aryan" rule.  Run: npm run test:wall
//
// Wall bump: swiping past the left / right edge of the grid hits the building wall. It is a stumble:
// Aryan closes in, and a second stumble before he drops back ends the run. Swiping up at the top height
// or down at the lowest one is harmless (there is no wall there), and so is anything the player did not
// mean: the second half of a quick double swipe, a swipe replayed from the input buffer, mercy frames.

import { ARYAN_BEST, CFG } from '../src/config';
import { E, PICK_BOOST, PICK_SHIELD } from '../src/sim/types';
import { CAUGHT_WALL, DIR_DOWN, DIR_LEFT, DIR_RIGHT, DIR_UP, World } from '../src/sim/world';

let failures = 0, checks = 0;
function check(name: string, ok: boolean, detail = ''): void {
  checks++;
  if (!ok) failures++;
  console.log(`  ${ok ? '✔' : '✖'} ${name}${detail ? `  (${detail})` : ''}`);
}

const DT = 1 / 60;

/** A fresh run with the obstacles switched off, so only the walls matter. Events are collected per step. */
class Rig {
  w = new World();
  seen: number[] = [];
  last: { type: number; a: number; b: number }[] = [];
  constructor(aryanBest = 0) {
    this.w.reset(12345, aryanBest);
    this.w.clearEvents();
  }
  private collect(): void {
    const w = this.w;
    for (let i = 0; i < w.evCount; i++) {
      const e = w.events[i];
      this.seen.push(e.type);
      this.last.push({ type: e.type, a: e.a, b: e.b });
    }
    w.clearEvents();
  }
  /** Fly for `seconds`. */
  fly(seconds: number): void {
    const w = this.w;
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n && w.alive; i++) {
      for (const o of w.obs) { o.hit = true; o.judged = true; } // ghosts: nothing to hit but the walls
      w.step(DT);
      this.collect();
    }
  }
  /** One swipe, exactly as the game sends it. Returns the events it caused straight away. */
  swipe(dir: number): number[] {
    const before = this.seen.length;
    this.w.input(dir);
    this.collect();
    return this.seen.slice(before);
  }
  count(type: number): number {
    return this.seen.filter((t) => t === type).length;
  }
}

console.log('\nWall bump');
{
  // ---- left edge
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5); // settled in the far-left lane
  const ev = r.swipe(DIR_LEFT);
  const w = r.w;
  check('left edge: swiping left from the far-left lane bumps the wall', ev.includes(E.WallBump) && w.wallBumps === 1, `events ${ev.join(',')}`);
  check('...it is a stumble: Aryan closes in, you are still flying, still in your lane', ev.includes(E.Stumble) && ev.includes(E.ChaserClose) && w.stumbleCount === 1 && w.chaserClose && w.alive && w.lane === 0 && Math.abs(w.closeT - CFG.CLOSE_TIME) < 1e-9);
  const bumpEvt = r.last.find((e) => e.type === E.WallBump);
  check('...the event says which wall (left)', !!bumpEvt && bumpEvt.a === DIR_LEFT && bumpEvt.b === 0);
  r.fly(0.4);
  check('...you end up back on your lane, exactly on the grid', Math.abs(w.px - -2) < 1e-6 && w.lane === 0, `x ${w.px.toFixed(3)}`);
}
{
  // ---- right edge
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_RIGHT);
  r.fly(0.5);
  const ev = r.swipe(DIR_RIGHT);
  const w = r.w;
  const bumpEvt = r.last.find((e) => e.type === E.WallBump);
  check('right edge: swiping right from the far-right lane bumps the wall', ev.includes(E.WallBump) && ev.includes(E.Stumble) && w.wallBumps === 1 && w.chaserClose && w.alive && w.lane === 2 && !!bumpEvt && bumpEvt.a === DIR_RIGHT);
}
{
  // ---- bump + bump = caught
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5);
  r.swipe(DIR_LEFT); // first bump
  r.fly(1.5); // mercy frames are over, Aryan is still close
  const w = r.w;
  const stillClose = w.chaserClose && w.alive;
  const ev = r.swipe(DIR_LEFT); // second bump
  const crash = r.last.find((e) => e.type === E.Crash);
  check('bump + bump = caught', stillClose && !w.alive && w.caughtReason === CAUGHT_WALL && ev.includes(E.WallBump) && ev.includes(E.Caught), `alive ${w.alive}, reason ${w.caughtReason}`);
  check('...and the game is told it was the wall (for "You hit the wall. Aryan caught up.")', !!crash && crash.a === -1 && crash.b === CAUGHT_WALL);
}
{
  // ---- bump on the left, then bump on the right = caught too
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(1.0);
  r.swipe(DIR_RIGHT);
  r.fly(0.4);
  r.swipe(DIR_RIGHT);
  r.fly(0.5);
  r.swipe(DIR_RIGHT);
  check('a bump on one wall, then the other wall while he is close = caught', !r.w.alive && r.w.caughtReason === CAUGHT_WALL && r.w.wallBumps === 2);
}
{
  // ---- an obstacle stumble, then a wall bump = caught (and the other way round is the existing logic)
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5);
  const w = r.w;
  w.chaserClose = true; // as after clipping an obstacle
  w.closeT = 5;
  r.swipe(DIR_LEFT);
  check('stumble on an obstacle, then bump the wall while he is close = caught', !w.alive && w.caughtReason === CAUGHT_WALL);
}
{
  // ---- bump, recovery timer runs out, bump again = not caught
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  const w = r.w;
  r.fly(CFG.CLOSE_TIME - 0.2);
  const closeJustBefore = w.chaserClose;
  r.fly(0.4);
  const escaped = !w.chaserClose && r.count(E.Escaped) === 1;
  const ev = r.swipe(DIR_LEFT);
  check('bump, wait for the recovery timer, bump again = NOT caught (just a new stumble)', closeJustBefore && escaped && w.alive && ev.includes(E.WallBump) && ev.includes(E.Stumble) && w.chaserClose && w.wallBumps === 2, `close before ${closeJustBefore}, escaped ${escaped}, alive ${w.alive}`);
}

console.log('\nNo bumps the player did not mean');
{
  // ---- quick double swipe from the middle lane
  for (const [label, gap] of [['in the same instant', 0], ['0.10 s apart', 0.1], ['0.20 s apart', 0.2]] as [string, number][]) {
    const r = new Rig();
    r.fly(0.5);
    r.swipe(DIR_LEFT);
    if (gap > 0) r.fly(gap);
    const ev = r.swipe(DIR_LEFT);
    r.fly(0.5);
    const w = r.w;
    check(`quick double swipe left from the middle lane (${label}): no bump, no stumble`, w.wallBumps === 0 && w.stumbleCount === 0 && !w.chaserClose && w.lane === 0 && !ev.includes(E.WallBump) && ev.includes(E.Bump));
  }
  {
    const r = new Rig();
    r.fly(0.5);
    r.swipe(DIR_RIGHT);
    r.swipe(DIR_RIGHT);
    r.fly(0.5);
    check('...same to the right', r.w.wallBumps === 0 && r.w.stumbleCount === 0 && r.w.lane === 2);
  }
  {
    // two real moves from the middle: both must happen, at once
    const r = new Rig();
    r.fly(0.5);
    r.swipe(DIR_LEFT);
    r.swipe(DIR_UP);
    const a = [r.w.lane, r.w.row].join(',');
    r.fly(0.5);
    r.swipe(DIR_RIGHT);
    r.swipe(DIR_RIGHT);
    const b = [r.w.lane, r.w.row].join(',');
    r.fly(0.5);
    r.swipe(DIR_LEFT);
    r.swipe(DIR_RIGHT);
    const c = [r.w.lane, r.w.row].join(',');
    check('double swipes that are two real moves still make both moves (left+up, right+right from the left lane, left+right)', a === '0,2' && b === '2,2' && c === '2,2' && r.w.wallBumps === 0 && r.count(E.Move) === 6, `${a} / ${b} / ${c}, moves ${r.count(E.Move)}`);
  }
  {
    // ...but a swipe once you have settled in the edge lane is deliberate
    const r = new Rig();
    r.fly(0.5);
    r.swipe(DIR_LEFT);
    r.fly(CFG.WALL_GRACE + 0.05);
    r.swipe(DIR_LEFT);
    check(`a swipe at the wall ${(CFG.WALL_GRACE + 0.05).toFixed(2)} s after arriving in the edge lane does bump`, r.w.wallBumps === 1);
  }
  {
    // the forgiveness is for a double swipe in ONE direction only
    const r = new Rig();
    r.fly(0.5);
    r.swipe(DIR_LEFT);
    r.fly(0.5); // settled on the left
    r.swipe(DIR_UP);
    const ev = r.swipe(DIR_LEFT); // up, then straight into the wall
    check('moving up and then swiping into the wall bumps (only a same-direction double swipe is forgiven)', ev.includes(E.WallBump) && r.w.wallBumps === 1);
  }
}
{
  // ---- the input buffer never bumps
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5);
  r.swipe(DIR_LEFT); // bump: inputs are locked for a moment
  const w = r.w;
  const locked = w.lockT > 0;
  r.swipe(DIR_LEFT); // swiped again while bouncing off: buffered
  r.swipe(DIR_LEFT);
  r.fly(0.3);
  check('swipes made while bouncing off the wall are replayed without a second bump', locked && w.alive && w.wallBumps === 1 && w.stumbleCount === 1);
  r.fly(1.0);
  r.swipe(DIR_LEFT);
  check('...the run only ends on a second deliberate bump', !w.alive && w.caughtReason === CAUGHT_WALL);
}
{
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_RIGHT);
  r.fly(0.5);
  r.swipe(DIR_RIGHT); // bump
  r.swipe(DIR_LEFT); // buffered: an escape back towards the middle
  r.fly(0.3);
  check('a swipe away from the wall made while bouncing off is replayed as a normal move', r.w.lane === 1 && r.w.alive);
}
{
  // ---- mercy frames
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.3); // inside the 0.7 s of mercy
  const ev = r.swipe(DIR_LEFT);
  check('a second swipe at the wall during the mercy frames is harmless', r.w.alive && r.w.wallBumps === 1 && !ev.includes(E.WallBump) && ev.includes(E.Bump));
}
{
  // ---- vertical limits
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_UP);
  r.fly(0.5);
  const up = r.swipe(DIR_UP);
  r.fly(0.5);
  const up2 = r.swipe(DIR_UP);
  r.swipe(DIR_DOWN);
  r.fly(0.3);
  r.swipe(DIR_DOWN);
  r.fly(0.5);
  const down = r.swipe(DIR_DOWN);
  r.fly(0.5);
  const down2 = r.swipe(DIR_DOWN);
  const w = r.w;
  check('swiping up at the top height: a tiny bounce, no stumble', up.includes(E.Bump) && !up.includes(E.WallBump) && !up.includes(E.Stumble) && up2.includes(E.Bump));
  check('swiping down at the lowest height: a tiny bounce, no stumble', down.includes(E.Bump) && !down.includes(E.WallBump) && down2.includes(E.Bump));
  check('...however often: never a stumble, never caught', w.alive && w.stumbleCount === 0 && w.wallBumps === 0 && !w.chaserClose && w.row === 0);
}
{
  // ---- power-ups
  const r = new Rig();
  r.fly(0.5);
  r.swipe(DIR_LEFT);
  r.fly(0.5);
  r.w.grant(PICK_SHIELD);
  const ev = r.swipe(DIR_LEFT);
  const w = r.w;
  const evt = r.last.find((e) => e.type === E.WallBump);
  check('a shield takes a wall bump (like any other stumble): shield gone, Aryan stays back', ev.includes(E.WallBump) && ev.includes(E.ShieldBreak) && !w.shield && !w.chaserClose && w.alive && !!evt && evt.b === 1);
  r.fly(1.5);
  r.w.grant(PICK_BOOST);
  r.fly(0.3);
  const ev2 = r.swipe(DIR_LEFT);
  check('during a speed boost the wall cannot hurt you', !ev2.includes(E.WallBump) && w.wallBumps === 1 && w.alive && !w.chaserClose);
}

console.log("\nAryan's best");
{
  check("Aryan's best is 9,217 (src/config.ts)", ARYAN_BEST === 9217, String(ARYAN_BEST));
  const r = new Rig(ARYAN_BEST);
  const w = r.w;
  r.fly(0.5);
  // already past the banner, score exactly on his best: not beaten yet
  w.gateD = w.dist - 1;
  w.score = ARYAN_BEST - 0.9; // a fraction below 9,217
  r.fly(DT); // one frame adds ~0.4 points
  const at = Math.floor(w.score);
  const notYet = !w.beatAryan && r.count(E.BeatAryan) === 0;
  w.score = ARYAN_BEST + 0.2; // shows as 9,217: a tie, not a win
  r.fly(DT);
  const tie = Math.floor(w.score) === ARYAN_BEST && !w.beatAryan;
  w.score = ARYAN_BEST + 0.95;
  r.fly(DT);
  check('"YOU BEAT ARYAN" needs MORE than 9,217: 9,217 itself is not enough, 9,218 is', notYet && at <= ARYAN_BEST && tie && w.beatAryan && Math.floor(w.score) >= ARYAN_BEST + 1 && r.count(E.BeatAryan) === 1, `score ${w.score.toFixed(2)}, beat ${w.beatAryan}`);
}
{
  // the banner in the sky is placed where the score passes his best
  const r = new Rig(ARYAN_BEST);
  const w = r.w;
  r.fly(0.5);
  w.score = ARYAN_BEST - 60;
  r.fly(DT);
  check("the fly-through banner appears just before his score", w.gateD > w.dist && r.count(E.GateSpawn) === 1, `${(w.gateD - w.dist).toFixed(0)} m ahead`);
  r.fly(4);
  check('...and flying through it with a higher score sets off the celebration', w.beatAryan && w.score > ARYAN_BEST && r.count(E.BeatAryan) === 1);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) {
  console.error(`${failures} FAILURE(S)`);
  process.exit(1);
}
