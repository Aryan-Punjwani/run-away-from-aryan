// Autopilot. Used by the fairness tests (strict, by-the-book timing), by play-tests through real
// input events, and to record footage. It only ever acts through `world.input()` or an `act` callback.

import { CFG } from '../config';
import { Rng } from '../core/rng';
import { ALL_CELLS, RowInfo, manhattan } from './types';
import { DIR_DOWN, DIR_LEFT, DIR_RIGHT, DIR_UP, World } from './world';

export interface BotOpts {
  react: number; // seconds after a row is cleared before the first swipe
  stepT: number; // seconds per swipe
  jitter: number; // 0..1 random spread on both timings (human-like)
  mistake: number; // chance per row of misreading it
  followCoins: boolean; // prefer the coin trail when it is reachable in time
  eager: boolean; // start moving before the previous row is fully passed when that is safe
  seed: number;
}

export const BOT_STRICT: BotOpts = {
  react: CFG.REACT_T, stepT: CFG.STEP_T, jitter: 0, mistake: 0, followCoins: false, eager: false, seed: 1,
};

export class Bot {
  private w: World;
  private o: BotOpts;
  private rng: Rng;
  private target: RowInfo | null = null;
  private goal = -1; // target cell index
  private nextAt = 0; // world time of the next swipe
  private armed = false;
  /** Optional: send moves somewhere else (e.g. real key presses) instead of straight into the world. */
  act: ((dir: number) => void) | null = null;
  /** Bias for footage: wait until the last moment before dodging. */
  lateDodge = 0;

  constructor(world: World, opts: BotOpts) {
    this.w = world;
    this.o = opts;
    this.rng = new Rng(opts.seed);
  }

  reset(): void {
    this.target = null;
    this.goal = -1;
    this.armed = false;
  }

  private nextRow(): RowInfo | null {
    const c = this.w.course;
    for (let i = c.rowHead; i < c.rows.length; i++) {
      const r = c.rows[i];
      if (r.back + CFG.PHZ > this.w.dist) return r;
    }
    return null;
  }

  private rowAfter(r: RowInfo): RowInfo | null {
    const c = this.w.course;
    for (let i = c.rowHead; i < c.rows.length; i++) {
      if (c.rows[i] === r) return i + 1 < c.rows.length ? c.rows[i + 1] : null;
    }
    return null;
  }

  update(): void {
    const w = this.w;
    if (!w.alive) return;
    let r = this.nextRow();
    if (!r) return;
    const inside = w.dist + CFG.PHZ >= r.front; // currently passing this row
    if (inside) {
      if (!this.o.eager) return; // hold position until it is behind us
      // eager: only pre-move if where we stand stays safe in this row and the next move is too
      const nxt = this.rowAfter(r);
      if (!nxt) return;
      const cur = w.row * 3 + w.lane;
      if (r.mask === 0 || ((~r.mask & ALL_CELLS) & (1 << cur))) {
        // plan against the union: cells safe in both rows
        r = { front: nxt.front, back: nxt.back, mask: nxt.mask | r.mask, guide: nxt.guide };
        if ((~r.mask & ALL_CELLS) === 0) return;
      } else return;
    }

    if (this.target === null || this.target.front !== r.front) {
      this.target = r;
      this.plan(r);
      const j = this.o.jitter;
      const react = this.o.react * (1 + (j ? (this.rng.next() * 2 - 1) * j : 0));
      this.nextAt = w.time + react;
      this.armed = true;
      if (this.lateDodge > 0) {
        // hold until just before the row arrives (still leaves room for the swipes needed)
        const cur = w.row * 3 + w.lane;
        const steps = manhattan(cur, this.goal);
        const tArrive = (r.front - CFG.PHZ - w.dist) / w.speed;
        const hold = tArrive - (steps * this.o.stepT + this.lateDodge);
        if (hold > react) this.nextAt = w.time + hold;
      }
    }
    if (!this.armed || this.goal < 0) return;
    if (w.time < this.nextAt) return;

    const gl = this.goal % 3, gr = (this.goal / 3) | 0;
    let dir = -1;
    if (w.lane !== gl) dir = w.lane < gl ? DIR_RIGHT : DIR_LEFT;
    else if (w.row !== gr) dir = w.row < gr ? DIR_UP : DIR_DOWN;
    if (dir < 0) {
      this.armed = false;
      return;
    }
    if (this.act) this.act(dir);
    else w.input(dir);
    const j = this.o.jitter;
    this.nextAt += this.o.stepT * (1 + (j ? (this.rng.next() * 2 - 1) * j : 0));
  }

  private plan(r: RowInfo): void {
    const w = this.w;
    const cur = w.row * 3 + w.lane;
    const safe = ~r.mask & ALL_CELLS;
    if (this.o.mistake > 0 && this.rng.chance(this.o.mistake)) {
      // misread: stay put or drift to a neighbour without checking
      this.goal = this.rng.chance(0.5) ? cur : this.rng.int(9);
      return;
    }
    // time until the row arrives → how many swipes this bot can fit in
    const t = (r.front - CFG.PHZ - w.dist) / w.speed;
    const fit = Math.floor((t - this.o.react) / this.o.stepT + 1e-6);
    if (this.o.followCoins && (safe & (1 << r.guide)) && manhattan(cur, r.guide) <= Math.max(0, fit)) {
      this.goal = r.guide;
      return;
    }
    let best = -1, bestCost = 99;
    for (let c = 0; c < 9; c++) {
      if (!(safe & (1 << c))) continue;
      // nearest safe cell; break ties towards the centre (more options next time)
      const cost = manhattan(cur, c) + (c === 4 ? 0 : 0.01 * manhattan(c, 4));
      if (cost < bestCost) {
        bestCost = cost;
        best = c;
      }
    }
    this.goal = best;
  }
}
