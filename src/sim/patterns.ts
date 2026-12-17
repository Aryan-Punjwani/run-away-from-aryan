// Hand-designed sky patterns. Each one only describes rows of obstacles in grid terms;
// the generator spaces them out, validates fairness and lays coins.

import { LANE_X, ROW_Y } from '../config';
import { Rng } from '../core/rng';
import { K, M, bit, colMask, rowMask } from './types';

export interface ObSpec {
  kind: number;
  x: number;
  y: number;
  hx: number;
  hy: number;
  hz: number;
  dz: number; // offset inside the row (metres, + = further away)
  soft: boolean;
  motion: number;
  amp: number;
  freq: number;
  phase: number;
  mask: number;
  lane: number;
  row: number;
  span: number;
}

export interface RowSpec {
  beats: number; // gap before this row, in beats
  obs: ObSpec[];
}

const TWO_PI = Math.PI * 2;
const DEEP = -60; // towers and masts come up from far below

/** Pattern builder. `mx` mirrors the whole pattern left/right. */
export class PB {
  rows: RowSpec[] = [];
  mx = false;
  private cur: RowSpec | null = null;

  reset(mirror: boolean): void {
    this.rows.length = 0;
    this.cur = null;
    this.mx = mirror;
  }
  private L(lane: number): number {
    return this.mx ? 2 - lane : lane;
  }
  row(beats = 1): this {
    this.cur = { beats, obs: [] };
    this.rows.push(this.cur);
    return this;
  }
  private add(o: ObSpec): this {
    if (!this.cur) this.row(1);
    this.cur!.obs.push(o);
    return this;
  }
  private base(kind: number, lane: number, row: number): ObSpec {
    return {
      kind, x: 0, y: 0, hx: 0.5, hy: 0.5, hz: 0.5, dz: 0, soft: false,
      motion: M.None, amp: 0, freq: 0, phase: 0, mask: 0, lane, row, span: 0,
    };
  }

  /** Skyscraper filling `lane` from below up to and including row `top`. */
  tower(lane: number, top: number, dz = 0): this {
    lane = this.L(lane);
    const o = this.base(K.Tower, lane, top);
    const topY = ROW_Y[top] + 0.82;
    o.x = LANE_X[lane]; o.hx = 0.86;
    o.y = (topY + DEEP) / 2; o.hy = (topY - DEEP) / 2;
    o.hz = 3.3; o.dz = dz; o.span = top;
    for (let r = 0; r <= top; r++) o.mask |= bit(lane, r);
    return this.add(o);
  }
  /** Skyscraper corner filling two lanes, full height. side 0 = left pair, 1 = right pair. */
  corner(side: number, dz = 0): this {
    if (this.mx) side = 1 - side;
    const o = this.base(K.Corner, side, 2);
    o.x = side === 0 ? -1 : 1; o.hx = 1.86;
    o.y = (9 + DEEP) / 2; o.hy = (9 - DEEP) / 2;
    o.hz = 4.6; o.dz = dz;
    o.mask = colMask(side) | colMask(side + 1);
    return this.add(o);
  }
  /** Thin radio mast, full height of one lane. */
  mast(lane: number, dz = 0): this {
    lane = this.L(lane);
    const o = this.base(K.Mast, lane, 2);
    o.x = LANE_X[lane]; o.hx = 0.3;
    o.y = (4 + DEEP) / 2; o.hy = (4 - DEEP) / 2;
    o.hz = 0.4; o.dz = dz;
    o.mask = colMask(lane);
    return this.add(o);
  }
  /** Billboard across all three lanes on `row` (tall = also the row above). */
  billboard(row: number, tall = false, dz = 0): this {
    const o = this.base(K.Billboard, 1, row);
    o.x = 0; o.hx = 2.95;
    o.y = tall ? ROW_Y[row] + 1 : ROW_Y[row];
    o.hy = tall ? 1.8 : 0.8;
    o.hz = 0.45; o.dz = dz; o.span = tall ? 2 : 1;
    o.mask = rowMask(row) | (tall ? rowMask(row + 1) : 0);
    return this.add(o);
  }
  /** Helicopter hovering in one cell. */
  heli(lane: number, row: number, dz = 0): this {
    lane = this.L(lane);
    const o = this.base(K.Heli, lane, row);
    o.x = LANE_X[lane]; o.y = ROW_Y[row]; o.hx = 0.82; o.hy = 0.6; o.hz = 1.2; o.dz = dz;
    o.mask = bit(lane, row);
    return this.add(o);
  }
  /** Helicopter patrolling a whole row, side to side. */
  heliPatrol(row: number, phase: number, dz = 0): this {
    const o = this.base(K.Heli, 1, row);
    o.x = 0; o.y = ROW_Y[row]; o.hx = 0.82; o.hy = 0.6; o.hz = 1.2; o.dz = dz;
    o.motion = M.SineX; o.amp = 2; o.freq = TWO_PI / 70; o.phase = this.mx ? phase + Math.PI : phase;
    o.mask = rowMask(row);
    return this.add(o);
  }
  drone(lane: number, row: number, dz = 0): this {
    lane = this.L(lane);
    const o = this.base(K.Drone, lane, row);
    o.x = LANE_X[lane]; o.y = ROW_Y[row]; o.hx = 0.55; o.hy = 0.4; o.hz = 0.55; o.dz = dz;
    o.mask = bit(lane, row);
    return this.add(o);
  }
  /** Drone bobbing up and down through a whole lane. */
  droneBob(lane: number, phase: number, dz = 0): this {
    lane = this.L(lane);
    const o = this.base(K.Drone, lane, 1);
    o.x = LANE_X[lane]; o.y = 0; o.hx = 0.55; o.hy = 0.4; o.hz = 0.55; o.dz = dz;
    o.motion = M.SineY; o.amp = 2; o.freq = TWO_PI / 62; o.phase = phase;
    o.mask = colMask(lane);
    return this.add(o);
  }
  /** Flock of birds crossing `row` from lane `from` to lane `to` (soft: stumble only). */
  birds(row: number, from: number, to: number, dz = 0): this {
    from = this.L(from); to = this.L(to);
    const o = this.base(K.Birds, to, row);
    o.x = LANE_X[to]; o.y = ROW_Y[row]; o.hx = 0.85; o.hy = 0.5; o.hz = 0.7; o.dz = dz;
    o.soft = true;
    o.motion = M.LinX; o.amp = LANE_X[from] - LANE_X[to]; o.freq = 55;
    const a = Math.min(from, to), b = Math.max(from, to);
    for (let l = a; l <= b; l++) o.mask |= bit(l, row);
    return this.add(o);
  }
  /** Airship filling the 2x2 block whose lower-left cell is (l0, r0). */
  blimp(l0: number, r0: number, dz = 0): this {
    if (this.mx) l0 = 1 - l0;
    const o = this.base(K.Blimp, l0, r0);
    o.x = LANE_X[l0] + 1; o.y = ROW_Y[r0] + 1; o.hx = 1.62; o.hy = 1.5; o.hz = 4.6; o.dz = dz;
    o.mask = bit(l0, r0) | bit(l0 + 1, r0) | bit(l0, r0 + 1) | bit(l0 + 1, r0 + 1);
    return this.add(o);
  }
  /** Crane crate swinging across the mid row; its cable sweeps the top row. Low row is always clear. */
  crane(phase: number, dz = 0): this {
    const o = this.base(K.Crane, 1, 1);
    // (x, y) is the rest position of the crate; pivot is `amp` above it.
    o.x = 0; o.y = 0; o.hx = 0.7; o.hy = 0.7; o.hz = 0.75; o.dz = dz;
    o.motion = M.Pendulum; o.amp = 4.3; o.freq = TWO_PI / 80; o.phase = this.mx ? phase + Math.PI : phase;
    o.mask = rowMask(1) | rowMask(2);
    return this.add(o);
  }
  /** Storm cloud: lightning strikes the whole lane after a warning. */
  storm(lane: number, dz = 0): this {
    lane = this.L(lane);
    const o = this.base(K.Storm, lane, 2);
    o.x = LANE_X[lane]; o.hx = 0.62;
    o.y = (5 + DEEP) / 2; o.hy = (5 - DEEP) / 2;
    o.hz = 1.3; o.dz = dz;
    o.mask = colMask(lane);
    return this.add(o);
  }
}

export interface PatternDef {
  name: string;
  lo: number; // difficulty window
  hi: number;
  w: number; // weight
  build: (b: PB, r: Rng, diff: number) => void;
}

function otherLanes(l: number): [number, number] {
  return l === 0 ? [1, 2] : l === 1 ? [0, 2] : [0, 1];
}

export const PATTERNS: PatternDef[] = [
  // ---------- gentle
  {
    name: 'tower', lo: 0, hi: 0.4, w: 3,
    build: (b, r) => { b.row(1).tower(r.int(3), r.int(3)); },
  },
  {
    name: 'twoTowers', lo: 0, hi: 0.65, w: 3,
    build: (b, r) => {
      const free = r.int(3); const [a, c] = otherLanes(free);
      b.row(1).tower(a, 2).tower(c, r.int(3));
    },
  },
  {
    name: 'skyline', lo: 0.05, hi: 0.75, w: 2.2,
    build: (b, r) => {
      const v = r.int(4);
      const tops = v === 0 ? [0, 1, 0] : v === 1 ? [1, 0, 1] : v === 2 ? [0, 0, 0] : [1, 1, 0];
      b.row(1).tower(0, tops[0], 0).tower(1, tops[1], 0.6).tower(2, tops[2], -0.4);
    },
  },
  {
    name: 'billboard', lo: 0, hi: 0.55, w: 3,
    build: (b, r) => { b.row(1).billboard(r.int(3)); },
  },
  {
    name: 'billboardTall', lo: 0.12, hi: 0.85, w: 2.2,
    build: (b, r) => { b.row(1).billboard(r.int(2), true); },
  },
  {
    name: 'masts', lo: 0, hi: 0.6, w: 2.2,
    build: (b, r) => {
      const free = r.int(3); const [a, c] = otherLanes(free);
      b.row(1).mast(a, 0).mast(c, r.chance(0.5) ? 4 : 0);
    },
  },
  {
    name: 'droneDiagonal', lo: 0, hi: 0.55, w: 2.2,
    build: (b, r) => {
      const up = r.chance(0.5);
      b.row(1).drone(0, up ? 0 : 2, 0).drone(1, 1, 2.5).drone(2, up ? 2 : 0, 5);
    },
  },
  {
    name: 'heliHover', lo: 0, hi: 0.5, w: 2.2,
    build: (b, r) => {
      const l = r.int(3), rw = r.int(3);
      b.row(1).heli(l, rw);
      if (r.chance(0.5)) b.heli((l + 1 + r.int(2)) % 3, (rw + 1 + r.int(2)) % 3, 3);
    },
  },
  {
    name: 'birds', lo: 0, hi: 0.65, w: 2.2,
    build: (b, r) => {
      const dir = r.chance(0.5);
      b.row(1).birds(r.int(3), dir ? 0 : 2, dir ? 2 : 0);
    },
  },
  {
    name: 'storm', lo: 0.08, hi: 0.6, w: 2.4,
    build: (b, r) => { b.row(1.1).storm(r.int(3)); },
  },

  // ---------- medium
  {
    name: 'heliPatrol', lo: 0.18, hi: 0.9, w: 3,
    build: (b, r) => { b.row(1).heliPatrol(r.int(3), r.range(0, TWO_PI)); },
  },
  {
    name: 'blimp', lo: 0.12, hi: 0.8, w: 2.6,
    build: (b, r) => { b.row(1).blimp(r.int(2), r.int(2)); },
  },
  {
    name: 'crane', lo: 0.18, hi: 0.9, w: 2.6,
    build: (b, r) => { b.row(1).crane(r.range(0, TWO_PI)); },
  },
  {
    name: 'slalom', lo: 0.2, hi: 1, w: 3,
    build: (b, r, diff) => {
      let free = r.int(3);
      const n = diff > 0.6 ? 4 : 3;
      for (let i = 0; i < n; i++) {
        const [a, c] = otherLanes(free);
        b.row(i === 0 ? 1 : 0.92);
        if (r.chance(0.5)) b.tower(a, 2).mast(c); else b.mast(a).tower(c, 2);
        // next free lane is adjacent (one swipe)
        free = free === 1 ? (r.chance(0.5) ? 0 : 2) : 1;
      }
    },
  },
  {
    name: 'stairs', lo: 0.22, hi: 1, w: 2.6,
    build: (b, r) => {
      const up = r.chance(0.5);
      for (let i = 0; i < 3; i++) b.row(i === 0 ? 1 : 0.9).billboard(up ? i : 2 - i);
    },
  },
  {
    name: 'limbo', lo: 0.32, hi: 1, w: 2.2,
    build: (b, r) => {
      const first = r.int(2);
      b.row(1).billboard(first, true);
      b.row(1.15).billboard(1 - first, true);
    },
  },
  {
    name: 'stormAlley', lo: 0.28, hi: 1, w: 2.6,
    build: (b, r) => {
      const order = r.chance(0.5) ? [0, 2, 1] : [1, 0, 2];
      for (let i = 0; i < 3; i++) b.row(i === 0 ? 1.1 : 0.95).storm(order[i]);
    },
  },
  {
    name: 'mastForest', lo: 0.28, hi: 1, w: 2.6,
    build: (b, r) => {
      b.row(1).mast(0).mast(2);
      const side = r.chance(0.5) ? 0 : 2;
      b.row(0.9).mast(1).mast(side);
      b.row(0.9).mast(2 - side).mast(1, 3);
    },
  },
  {
    name: 'cornerSqueeze', lo: 0.3, hi: 1, w: 2.6,
    build: (b, r) => {
      const side = r.int(2);
      b.row(1).corner(side).drone(side === 0 ? 2 : 0, r.int(3), 1.5);
    },
  },
  {
    name: 'window', lo: 0.35, hi: 1, w: 2.2,
    build: (b, r) => {
      b.row(1).tower(0, 2).tower(2, 2);
      if (r.chance(0.5)) b.heli(1, 1, 0.5); else b.drone(1, r.int(3), 0.5);
    },
  },
  {
    name: 'birdWave', lo: 0.25, hi: 1, w: 2.2,
    build: (b, r) => {
      const a = r.int(3); const c = (a + 1 + r.int(2)) % 3;
      b.row(1).birds(a, 0, 2);
      b.row(0.85).birds(c, 2, 0);
    },
  },
  {
    name: 'droneBobs', lo: 0.4, hi: 1, w: 2.2,
    build: (b, r) => {
      const p = r.range(0, TWO_PI);
      b.row(1).droneBob(0, p).droneBob(2, p + Math.PI);
      b.row(1).droneBob(1, p + 1.3);
    },
  },

  // ---------- hard
  {
    name: 'droneWall', lo: 0.5, hi: 1, w: 2.6,
    build: (b, r) => {
      // a wall of drones with a 2-cell hole
      const hl = r.int(3), hr = r.int(3);
      const horiz = r.chance(0.5);
      const h2l = horiz ? (hl === 2 ? 1 : hl + 1) : hl;
      const h2r = horiz ? hr : hr === 2 ? 1 : hr + 1;
      b.row(1.1);
      for (let l = 0; l < 3; l++) {
        for (let rw = 0; rw < 3; rw++) {
          if ((l === hl && rw === hr) || (l === h2l && rw === h2r)) continue;
          b.drone(l, rw, ((l + rw) % 2) * 0.8);
        }
      }
    },
  },
  {
    name: 'heliDuo', lo: 0.45, hi: 1, w: 2.2,
    build: (b, r) => {
      const p = r.range(0, TWO_PI);
      const keep = r.int(3); // the row left free
      const rows = keep === 0 ? [1, 2] : keep === 1 ? [0, 2] : [0, 1];
      b.row(1).heliPatrol(rows[0], p).heliPatrol(rows[1], p + Math.PI, 2.5);
    },
  },
  {
    name: 'canyon', lo: 0.55, hi: 1, w: 2.6,
    build: (b, r) => {
      const s = r.int(2);
      b.row(1).corner(s);
      b.row(1.1).corner(1 - s);
      if (r.chance(0.5)) b.row(1.1).corner(s);
    },
  },
  {
    name: 'letterbox', lo: 0.5, hi: 1, w: 2.6,
    build: (b, r) => {
      b.row(1).billboard(2).tower(0, 0, 0.5).tower(1, 0, 0.5).tower(2, 0, 0.5);
      b.row(0.95).mast(r.int(3));
    },
  },
  {
    name: 'stormWall', lo: 0.55, hi: 1, w: 2.2,
    build: (b, r) => {
      const free = r.int(3); const [a, c] = otherLanes(free);
      b.row(1.15).storm(a).storm(c);
      const [d] = otherLanes(a);
      b.row(1).storm(free).storm(d === free ? c : d);
    },
  },
  {
    name: 'blimpDrones', lo: 0.5, hi: 1, w: 2.2,
    build: (b, r) => {
      const l0 = r.int(2), r0 = r.int(2);
      b.row(1).blimp(l0, r0);
      // free cells form an L: the lane beside the blimp and the row above/below it
      const fl = l0 === 0 ? 2 : 0, fr = r0 === 0 ? 2 : 0;
      b.drone(fl, r0 === 0 ? 0 : 2, -2);
      if (r.chance(0.6)) b.drone(l0, fr, 2);
    },
  },
  {
    name: 'craneGate', lo: 0.6, hi: 1, w: 2,
    build: (b, r) => {
      const open = r.int(3); const [a, c] = otherLanes(open);
      b.row(1.1).crane(r.range(0, TWO_PI)).tower(a, 0, 0).tower(c, 0, 0);
    },
  },
  {
    name: 'heliTower', lo: 0.5, hi: 1, w: 2.2,
    build: (b, r) => {
      b.row(1).heliPatrol(2, r.range(0, TWO_PI)).tower(r.int(3), 1, 1);
    },
  },
  {
    name: 'zigzag', lo: 0.45, hi: 1, w: 2.4,
    build: (b, r) => {
      // tight one-swipe rhythm: a free cell that walks around the grid
      let l = r.int(3);
      const rw = r.int(3);
      for (let i = 0; i < 4; i++) {
        const [a, c] = otherLanes(l);
        b.row(i === 0 ? 1 : 0.72).mast(a).mast(c, 1.5).billboard(rw === 1 ? (i % 2 ? 0 : 2) : rw === 0 ? 2 : 0);
        l = l === 1 ? (r.chance(0.5) ? 0 : 2) : 1;
      }
    },
  },
];
