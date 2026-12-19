// Shared simulation types. No DOM, no Three.js: this folder also runs headless in Node for tests.

export const K = {
  Tower: 0, // skyscraper rising into one lane, up to a given row
  Corner: 1, // big skyscraper corner filling two lanes, full height
  Mast: 2, // thin radio mast, full height of one lane
  Billboard: 3, // wide panel across all three lanes, one (or two) rows
  Heli: 4, // helicopter, hovering or patrolling a row
  Drone: 5, // small quadcopter, static or bobbing in a lane
  Birds: 6, // flock crossing a row (soft: stumble only)
  Blimp: 7, // airship filling a 2x2 block
  Crane: 8, // crane with a swinging crate
  Storm: 9, // storm cloud: lightning strikes a whole lane, with a warning
} as const;
export const KIND_COUNT = 10;
export const KIND_NAMES = ['tower', 'corner', 'mast', 'billboard', 'heli', 'drone', 'birds', 'blimp', 'crane', 'storm'];

/** Motion types. Every motion is a pure function of distance-to-player, so courses are deterministic. */
export const M = {
  None: 0,
  SineX: 1, // cx = x + amp * sin(freq * toGo + phase)
  SineY: 2, // cy = y + amp * sin(freq * toGo + phase)
  LinX: 3, // cx = x + amp * clamp(toGo / freq, 0, 1.6)   (freq is a distance here)
  Pendulum: 4, // crane: swings on a cable of length `amp` from pivot (x, y + amp)
} as const;

export interface Ob {
  id: number;
  kind: number;
  d: number; // course distance of the centre
  hz: number; // half depth of the hitbox
  x: number; // base centre
  y: number;
  hx: number; // half extents of the hitbox
  hy: number;
  soft: boolean; // soft obstacles only ever cause a stumble
  motion: number;
  amp: number;
  freq: number;
  phase: number;
  mask: number; // conservative 9-bit mask of blocked cells
  lane: number; // logical placement, for the view
  row: number;
  span: number; // rows covered (billboard) / top row (tower)
  variant: number; // visual variation seed 0..1

  // runtime
  cx: number; // current centre after motion
  cy: number;
  live: boolean; // collidable right now (storm: only while striking)
  warn: number; // storm: 0 = idle, 0..1 = warning progress, 1 = struck
  hit: boolean; // already collided / phased: no more collisions
  smashed: boolean; // knocked away by a boost or shield
  threat: boolean; // player was on a collision course late
  minGap: number; // closest approach while passing
  judged: boolean; // near-miss already evaluated
  view: number; // slot index used by the renderer (-1 = none)
  next: Ob | null; // free-list link
}

export interface Coin {
  d: number;
  x: number;
  y: number;
  pull: number; // 0..1 magnet progress (boost)
  view: number;
  next: Coin | null;
}

export const PICK_BOOST = 0;
export const PICK_SHIELD = 1;

export interface Pickup {
  d: number;
  x: number;
  y: number;
  type: number;
  view: number;
}

export interface RowInfo {
  front: number;
  back: number;
  mask: number; // conservative blocked cells
  guide: number; // cell the coin trail passes through (always safe)
}

// ---- 9-cell grid helpers. bit index = row * 3 + lane
export const ALL_CELLS = 0x1ff;
export function bit(lane: number, row: number): number {
  return 1 << (row * 3 + lane);
}
export function colMask(lane: number): number {
  return bit(lane, 0) | bit(lane, 1) | bit(lane, 2);
}
export function rowMask(row: number): number {
  return bit(0, row) | bit(1, row) | bit(2, row);
}
export function manhattan(a: number, b: number): number {
  const al = a % 3, ar = (a / 3) | 0, bl = b % 3, br = (b / 3) | 0;
  return Math.abs(al - bl) + Math.abs(ar - br);
}

/**
 * Minimum number of grid steps a player may need between two rows, in the worst case:
 * max over every safe cell of `prev` of the distance to the nearest safe cell of `cur`.
 * Returns 99 if `cur` has no safe cell at all.
 */
export function stepsNeeded(prevMask: number, curMask: number): number {
  const curSafe = ~curMask & ALL_CELLS;
  if (curSafe === 0) return 99;
  const prevSafe = ~prevMask & ALL_CELLS;
  let worst = 0;
  for (let p = 0; p < 9; p++) {
    if (!(prevSafe & (1 << p))) continue;
    let best = 99;
    for (let c = 0; c < 9; c++) {
      if (!(curSafe & (1 << c))) continue;
      const m = manhattan(p, c);
      if (m < best) best = m;
    }
    if (best > worst) worst = best;
  }
  return worst;
}

// ---- events (sim → presentation). Pooled, consumed once per frame.
export const E = {
  Coin: 1,
  Near: 2,
  Stumble: 3,
  Crash: 4,
  ShieldBreak: 5,
  BoostStart: 6,
  BoostEnd: 7,
  Pickup: 8,
  Smash: 9,
  Strike: 10, // lightning bolt lands
  Escaped: 11, // Aryan drops back after a close call
  BeatAryan: 12,
  GateSpawn: 13,
  Mult: 14,
  Move: 15,
  Bump: 16, // harmless nudge: swiped up at the top / down at the bottom, or a forgiven swipe at a side wall (a = dir)
  Caught: 17,
  Warn: 18, // storm warning begins
  ChaserClose: 19,
  WallBump: 20, // swiped past the left / right edge: hit the building wall (a = dir, b = 1 if a shield took it)
} as const;

export interface Evt {
  type: number;
  x: number;
  y: number;
  z: number;
  a: number;
  b: number;
}
