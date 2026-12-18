// Course generator: turns patterns into a concrete, validated stream of obstacles, coins and pickups.
//
// FAIRNESS GUARANTEE (enforced while generating, and re-checked by `validateRows`):
//   1. every row leaves at least one safe cell (using conservative masks: a moving obstacle blocks
//      everything it can sweep), and
//   2. from EVERY safe cell of a row, some safe cell of the next row can be reached with the swipes a
//      human has time for:  K = floor((gapTime - REACT_T) / STEP_T), capped at 4.
// A row that would break this is pushed further away until it holds (K = 4 reaches any cell), so an
// impossible wall or a dead end can never be emitted.

import { CFG, LANE_X, ROW_Y, beatAt, difficultyAt, speedAt, warmAt } from '../config';
import { Rng } from '../core/rng';
import { PATTERNS, PB, PatternDef, ObSpec } from './patterns';
import {
  ALL_CELLS, Coin, K, M, Ob, PICK_BOOST, PICK_SHIELD, Pickup, RowInfo, manhattan, stepsNeeded,
} from './types';

export interface FairnessIssue {
  index: number;
  reason: string;
}

/** Seconds the player has between leaving row `prev` and reaching row `cur`. */
export function gapSeconds(prev: RowInfo, cur: RowInfo): number {
  const metres = cur.front - prev.back - 2 * CFG.PHZ;
  return metres / speedAt(cur.front);
}

/** Swipes a human can make in `t` seconds (reaction first, then one per STEP_T). */
export function stepsAllowed(t: number): number {
  if (t < CFG.REACT_T) return 0;
  const k = Math.floor((t - CFG.REACT_T) / CFG.STEP_T + 1e-6);
  return k > 4 ? 4 : k;
}

/** Independent re-check of the fairness guarantee over a list of rows. */
export function validateRows(rows: readonly RowInfo[]): FairnessIssue[] {
  const issues: FairnessIssue[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cur = rows[i];
    if ((~cur.mask & ALL_CELLS) === 0) issues.push({ index: i, reason: 'no safe cell' });
    if (cur.back < cur.front) issues.push({ index: i, reason: 'negative depth' });
    if (i === 0) continue;
    const prev = rows[i - 1];
    if (cur.front <= prev.back) {
      issues.push({ index: i, reason: 'rows overlap' });
      continue;
    }
    const need = stepsNeeded(prev.mask, cur.mask);
    const allowed = stepsAllowed(gapSeconds(prev, cur));
    if (need > allowed) issues.push({ index: i, reason: `needs ${need} steps, only ${allowed} possible` });
  }
  return issues;
}

const WEIGHT_BY_STEPS = [2.2, 3.2, 1.6, 0.5, 0.25];

/** The only patterns used during the warm-up: single rows, at most two static obstacles. */
const WARM_PATTERNS = ['tower', 'twoTowers', 'billboard', 'masts', 'birds'];

export class Course {
  readonly seed: number;
  private rng: Rng;
  private pb = new PB();

  // generated, not yet consumed by the world (sorted by distance)
  obs: Ob[] = [];
  coins: Coin[] = [];
  picks: Pickup[] = [];
  rows: RowInfo[] = [];
  obHead = 0;
  coinHead = 0;
  pickHead = 0;
  rowHead = 0; // rows before this index are fully behind the player (maintained by the world)

  // free lists (the world hands objects back)
  private freeOb: Ob | null = null;
  private freeCoin: Coin | null = null;
  private nextId = 1;

  private last: RowInfo = { front: 0, back: 0, mask: 0, guide: 4 };
  private guide = 4; // cell index the coin trail is currently in
  private sinceBreather = 0;
  private nextPowerD: number;
  private recent: string[] = [];
  /** The patterns used in the first kilometre and where they start (for the warm-up check). */
  opening: { name: string; d: number }[] = [];
  private pickToggle: number;
  generatedTo = 0;
  rowCount = 0;
  fallbackCount = 0; // rows replaced by the safety net (should stay 0)

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed);
    this.last = { front: CFG.INTRO_D - 40, back: CFG.INTRO_D - 40, mask: 0, guide: 4 };
    this.nextPowerD = 330 + this.rng.range(0, 160);
    this.pickToggle = this.rng.int(2);
    this.introCoins();
    this.generatedTo = this.last.back;
  }

  // ---------- pooling
  allocOb(): Ob {
    let o = this.freeOb;
    if (o) {
      this.freeOb = o.next;
      o.next = null;
    } else {
      o = {
        id: 0, kind: 0, d: 0, hz: 0, x: 0, y: 0, hx: 0, hy: 0, soft: false, motion: 0, amp: 0, freq: 0, phase: 0,
        mask: 0, lane: 0, row: 0, span: 0, variant: 0, cx: 0, cy: 0, live: true, warn: 0, hit: false, smashed: false,
        threat: false, minGap: 99, judged: false, view: -1, next: null,
      };
    }
    o.id = this.nextId++;
    return o;
  }
  releaseOb(o: Ob): void {
    o.view = -1;
    o.next = this.freeOb;
    this.freeOb = o;
  }
  private allocCoin(): Coin {
    let c = this.freeCoin;
    if (c) {
      this.freeCoin = c.next;
      c.next = null;
    } else {
      c = { d: 0, x: 0, y: 0, pull: 0, view: -1, next: null };
    }
    return c;
  }
  releaseCoin(c: Coin): void {
    c.view = -1;
    c.next = this.freeCoin;
    this.freeCoin = c;
  }
  /** Drop consumed entries so the queues do not grow forever. */
  compact(): void {
    if (this.obHead > 256) { this.obs.splice(0, this.obHead); this.obHead = 0; }
    if (this.coinHead > 512) { this.coins.splice(0, this.coinHead); this.coinHead = 0; }
    if (this.pickHead > 32) { this.picks.splice(0, this.pickHead); this.pickHead = 0; }
    if (this.rowHead > 128) { this.rows.splice(0, this.rowHead); this.rowHead = 0; }
  }

  // ---------- generation
  /** Make sure the course exists up to distance `d`. */
  ensure(d: number): void {
    let guard = 0;
    while (this.generatedTo < d && guard++ < 64) this.nextSegment();
  }

  private introCoins(): void {
    // a welcoming line of coins down the middle, then a gentle rise
    for (let s = 34; s < CFG.INTRO_D - 46; s += 4.4) this.addCoin(s, 0, 0);
  }

  private nextSegment(): void {
    const start = this.last.back;
    const diff = difficultyAt(start);
    const breatherEvery = diff < 0.3 ? 5 : diff < 0.7 ? 7 : 9;
    if (this.sinceBreather >= breatherEvery && this.rng.chance(0.75)) {
      this.breather(diff);
      this.sinceBreather = 0;
    } else {
      const warm = start < CFG.WARM_D;
      const p = this.choosePattern(diff, warm);
      this.pb.reset(this.rng.chance(0.5));
      p.build(this.pb, this.rng, diff);
      // spacing between patterns loosens a little at low difficulty, and a lot during the warm-up
      const lead = warm ? this.rng.range(1.2, 1.45) : diff < 0.35 ? this.rng.range(1.0, 1.35) : this.rng.range(1.0, 1.15);
      for (let i = 0; i < this.pb.rows.length; i++) {
        const rs = this.pb.rows[i];
        this.emitRow(rs.obs, i === 0 ? Math.max(rs.beats, lead) : rs.beats);
      }
      this.sinceBreather++;
    }
    this.generatedTo = this.last.back;
  }

  /** Tests and footage only: when set, courses are built from just these patterns, in order. */
  static debugOnly: string[] | null = null;
  private debugIdx = 0;

  private choosePattern(diff: number, warm = false): PatternDef {
    const only = Course.debugOnly;
    if (only && only.length) {
      const name = only[this.debugIdx++ % only.length];
      for (const p of PATTERNS) if (p.name === name) return p;
    }
    // warm-up: one obstacle row at a time, nothing staggered or moving fast (no combos)
    const ok = (p: PatternDef): boolean => (warm ? WARM_PATTERNS.indexOf(p.name) >= 0 : diff >= p.lo && diff <= p.hi);
    let total = 0;
    for (const p of PATTERNS) {
      if (!ok(p)) continue;
      if (this.recent.indexOf(p.name) >= 0) continue;
      total += p.w;
    }
    let pick = this.rng.next() * total;
    let chosen: PatternDef | null = null;
    for (const p of PATTERNS) {
      if (!ok(p)) continue;
      if (this.recent.indexOf(p.name) >= 0) continue;
      chosen = p;
      pick -= p.w;
      if (pick <= 0) break;
    }
    if (!chosen) chosen = PATTERNS[0];
    if (this.last.back < 1000) this.opening.push({ name: chosen.name, d: this.last.back });
    this.recent.push(chosen.name);
    if (this.recent.length > 3) this.recent.shift();
    return chosen;
  }

  /** Place one row of obstacles after the previous row, as close as the pattern asks but never unfairly close. */
  private emitRow(specs: ObSpec[], beats: number): void {
    const prev = this.last;
    let mask = 0, zMin = Infinity, zMax = -Infinity;
    for (const s of specs) {
      mask |= s.mask;
      if (s.dz - s.hz < zMin) zMin = s.dz - s.hz;
      if (s.dz + s.hz > zMax) zMax = s.dz + s.hz;
    }
    mask &= ALL_CELLS;
    if ((~mask & ALL_CELLS) === 0 || specs.length === 0) {
      // Safety net: a pattern asked for a full wall. Never emit it.
      this.fallbackCount++;
      return;
    }
    const diff = difficultyAt(prev.back);
    const need = stepsNeeded(prev.mask, mask);
    // wanted gap, from the pattern rhythm (stretched during the warm-up)
    let gap = beats * beatAt(prev.back) * speedAt(prev.back) * (1 + 0.35 * warmAt(prev.back));
    // required gap, from the fairness model (with 4% slack so the validator never sits on the edge)
    const tNeed = (need === 0 ? 0.3 : CFG.REACT_T + need * CFG.STEP_T) * 1.04 + 0.01;
    for (let it = 0; it < 4; it++) {
      const v = speedAt(prev.back + gap);
      const needMetres = tNeed * v + 2 * CFG.PHZ;
      if (gap >= needMetres) break;
      gap = needMetres;
    }
    const front = prev.back + gap;
    const D = front - zMin;
    const row: RowInfo = { front, back: D + zMax, mask, guide: 4 };

    // Belt and braces: re-check with the exact validator maths and stretch if needed.
    let guard = 0;
    while (stepsNeeded(prev.mask, mask) > stepsAllowed(gapSeconds(prev, row)) && guard++ < 40) {
      row.front += 2;
      row.back += 2;
    }
    const shift = row.front - front;

    for (const s of specs) {
      const o = this.allocOb();
      o.kind = s.kind; o.d = D + shift + s.dz; o.hz = s.hz;
      o.x = s.x; o.y = s.y; o.hx = s.hx; o.hy = s.hy; o.soft = s.soft;
      o.motion = s.motion; o.amp = s.amp; o.freq = s.freq; o.phase = s.phase;
      o.mask = s.mask; o.lane = s.lane; o.row = s.row; o.span = s.span;
      o.variant = this.rng.next();
      o.cx = s.x; o.cy = s.y;
      o.live = s.kind !== K.Storm; o.warn = 0;
      o.hit = false; o.smashed = false; o.threat = false; o.minGap = 99; o.judged = false; o.view = -1;
      this.insertOb(o);
    }
    this.rows.push(row);
    this.rowCount++;
    this.guideTo(prev, row);
    this.last = row;
  }

  private insertOb(o: Ob): void {
    // keep the queue sorted by the obstacle's FRONT (d - hz) so spawning is a simple head scan
    const arr = this.obs;
    let i = arr.length;
    arr.push(o);
    const key = o.d - o.hz;
    while (i > this.obHead && arr[i - 1].d - arr[i - 1].hz > key) {
      arr[i] = arr[i - 1];
      i--;
    }
    arr[i] = o;
  }

  // ---------- coins: a trail that always follows a safe, reachable route
  private guideTo(prev: RowInfo, row: RowInfo): void {
    const allowed = stepsAllowed(gapSeconds(prev, row));
    const safe = ~row.mask & ALL_CELLS;
    const from = this.guide;
    let total = 0;
    for (let c = 0; c < 9; c++) {
      if (!(safe & (1 << c))) continue;
      const m = manhattan(from, c);
      if (m <= allowed) total += WEIGHT_BY_STEPS[m];
    }
    let to = from;
    if (total > 0) {
      let pick = this.rng.next() * total;
      for (let c = 0; c < 9; c++) {
        if (!(safe & (1 << c))) continue;
        const m = manhattan(from, c);
        if (m > allowed) continue;
        to = c;
        pick -= WEIGHT_BY_STEPS[m];
        if (pick <= 0) break;
      }
    } else {
      // cannot happen while the guarantee holds; fall back to the nearest safe cell
      let best = 99;
      for (let c = 0; c < 9; c++) {
        if ((safe & (1 << c)) && manhattan(from, c) < best) { best = manhattan(from, c); to = c; }
      }
    }
    this.guide = to;

    row.guide = to;
    const fl = from % 3, fr = (from / 3) | 0, tl = to % 3, tr = (to / 3) | 0;
    const sStart = prev.back + 4;
    const sEnd = row.back + 2.5;
    const gapLen = row.front - prev.back;
    // The route turns early in the gap, one grid step at a time (an L, never a diagonal), and is
    // settled before the row arrives.
    const stepsL = Math.abs(tl - fl), stepsR = Math.abs(tr - fr);
    const offset = Math.min(6, gapLen * 0.18);
    const avail = Math.max(1, gapLen - offset - 2.5);
    const unit = stepsL + stepsR > 0 ? Math.min(9, avail / (stepsL + stepsR)) : 0;
    const laneFirst = this.rng.chance(0.5);
    const lenL = stepsL * unit, lenR = stepsR * unit;
    const t0 = prev.back + offset;
    const startL = laneFirst ? t0 : t0 + lenR;
    const startR = laneFirst ? t0 + lenL : t0;
    const hasCoins = this.rng.chance(0.8);
    const wantPower = row.front >= this.nextPowerD && gapLen > 16;
    const powerS = prev.back + gapLen * 0.62;
    const spacing = 4.3;
    let placedPower = false;

    for (let s = sStart; s <= sEnd; s += spacing) {
      const ul = lenL > 0 ? smooth((s - startL) / lenL) : 1;
      const ur = lenR > 0 ? smooth((s - startR) / lenR) : 1;
      const x = LANE_X[fl] + (LANE_X[tl] - LANE_X[fl]) * ul;
      const y = ROW_Y[fr] + (ROW_Y[tr] - ROW_Y[fr]) * ur;
      if (wantPower && !placedPower && s >= powerS) {
        this.addPickup(s, x, y);
        placedPower = true;
        continue;
      }
      if (hasCoins) this.addCoin(s, x, y);
    }
    if (wantPower && placedPower) {
      this.nextPowerD = row.front + this.rng.range(CFG.POWERUP_MIN_D, CFG.POWERUP_MAX_D);
    }
  }

  private addCoin(d: number, x: number, y: number): void {
    const c = this.allocCoin();
    c.d = d; c.x = x; c.y = y; c.pull = 0; c.view = -1;
    this.coins.push(c);
  }

  private addPickup(d: number, x: number, y: number): void {
    // alternate with a little randomness; both types show up early in every course
    let type = this.pickToggle % 2 === 0 ? PICK_BOOST : PICK_SHIELD;
    if (this.rng.chance(0.25)) type = 1 - type;
    this.pickToggle++;
    this.picks.push({ d, x, y, type, view: -1 });
  }

  // ---------- breathers: obstacle-free stretches with a coin formation (arcs, spirals, waves)
  private breather(diff: number): void {
    const prev = this.last;
    const v = speedAt(prev.back);
    const len = v * (2.4 + this.rng.range(0, 0.6));
    const s0 = prev.back + v * 0.55;
    const s1 = s0 + len;
    const kind = this.rng.int(4);
    const spacing = 3.6;
    const n = Math.floor(len / spacing);
    const dir = this.rng.sign();
    let endCell = 4;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const s = s0 + i * spacing;
      let x = 0, y = 0;
      if (kind === 0) {
        // rainbow: over the top from one side to the other
        const a = Math.PI * t;
        x = -dir * 2 * Math.cos(a);
        y = -2 + 4 * Math.sin(a);
        endCell = (dir > 0 ? 2 : 0) + 0;
      } else if (kind === 1) {
        // spiral: one full turn around the grid
        const a = Math.PI * 2 * t * dir + Math.PI / 2;
        x = 2 * Math.cos(a);
        y = 2 * Math.sin(a);
        endCell = 7; // back at top-middle
      } else if (kind === 2) {
        // wave: side to side along the middle row
        x = 2 * Math.sin(Math.PI * 2 * t * dir);
        y = 0;
        endCell = 4;
      } else {
        // dive: down and back up in one lane
        x = dir * 2;
        y = 2 * Math.cos(Math.PI * 2 * t);
        endCell = (dir > 0 ? 2 : 0) + 6;
      }
      this.addCoin(s, x, y);
    }
    // a breather is an "open row": everything is safe there
    const row: RowInfo = { front: s0, back: s1, mask: 0, guide: endCell };
    this.rows.push(row);
    this.rowCount++;
    this.guide = endCell;
    this.last = row;
    void diff;
  }
}

function smooth(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

export { PICK_BOOST, PICK_SHIELD, M };
