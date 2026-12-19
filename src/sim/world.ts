// The simulation. Pure logic: no DOM, no Three.js. The view reads this state every frame.

import { CFG, LANE_X, ROW_Y, speedAt } from '../config';
import { Course } from './generator';
import { Coin, E, Evt, K, M, Ob, PICK_BOOST, Pickup } from './types';

export const DIR_LEFT = 0;
export const DIR_RIGHT = 1;
export const DIR_UP = 2;
export const DIR_DOWN = 3;

export const CAUGHT_CRASH = 0;
export const CAUGHT_STUMBLE = 1;
export const CAUGHT_WALL = 2; // bumped the building wall while Aryan was already close

const MAX_EVENTS = 48;

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

export class World {
  course: Course;
  seed = 0;

  // ---- player
  lane = 1;
  row = 1;
  prevLane = 1;
  prevRow = 1;
  px = 0;
  py = 0;
  vx = 0; // lateral velocity, for banking
  vy = 0;
  private fromX = 0;
  private fromY = 0;
  private toX = 0;
  private toY = 0;
  private moveT = 1;
  private moveDur: number = CFG.MOVE_TIME;
  lockT = 0;
  private buf = [0, 0, 0, 0];
  private bufN = 0;
  /** When the last sideways move began, and which way: tells a deliberate swipe at the wall from a double swipe. */
  private sideT = -99;
  private sideDir = -1;

  // ---- run
  alive = true;
  started = false;
  time = 0;
  dist = 0;
  speed: number = CFG.V0;
  baseSpeed: number = CFG.V0;
  score = 0;
  coinCount = 0;
  mult = 1;
  nearCount = 0;
  nearStreak = 0;
  private lastNearT = -99;
  smashCount = 0;
  stumbleCount = 0;
  wallBumps = 0;
  caughtReason = CAUGHT_CRASH;

  // ---- power-ups
  boostT = 0;
  boostK = 0; // 0..1 eased boost amount
  shield = false;
  mercyT = 0;

  // ---- chaser
  chaserClose = false;
  closeT = 0;
  chaserGap: number = CFG.CHASER_FAR;

  // ---- Aryan's best marker
  aryanBest = 0;
  gateD = -1;
  beatAryan = false;

  // ---- active entities
  obs: Ob[] = [];
  coins: Coin[] = [];
  picks: Pickup[] = [];

  // ---- events for the presentation layer
  events: Evt[] = [];
  evCount = 0;

  // ---- hooks for the view (null when headless)
  onObSpawn: ((o: Ob) => void) | null = null;
  onObRemove: ((o: Ob) => void) | null = null;
  onCoinSpawn: ((c: Coin) => void) | null = null;
  onCoinRemove: ((c: Coin, collected: boolean) => void) | null = null;
  onPickSpawn: ((p: Pickup) => void) | null = null;
  onPickRemove: ((p: Pickup, collected: boolean) => void) | null = null;

  constructor() {
    for (let i = 0; i < MAX_EVENTS; i++) this.events.push({ type: 0, x: 0, y: 0, z: 0, a: 0, b: 0 });
    this.course = new Course(1);
  }

  /** Hand every live entity back to the view. */
  private dropEntities(): void {
    for (let i = 0; i < this.obs.length; i++) if (this.onObRemove) this.onObRemove(this.obs[i]);
    for (let i = 0; i < this.coins.length; i++) if (this.onCoinRemove) this.onCoinRemove(this.coins[i], false);
    for (let i = 0; i < this.picks.length; i++) if (this.onPickRemove) this.onPickRemove(this.picks[i], false);
    this.obs.length = 0;
    this.coins.length = 0;
    this.picks.length = 0;
  }

  /** Empty sky, nobody flying: the state behind the start screen. */
  clear(): void {
    this.dropEntities();
    this.alive = false; this.started = false;
    this.px = 0; this.py = 0; this.vx = 0; this.vy = 0; this.lane = 1; this.row = 1;
    this.moveT = 1; this.lockT = 0; this.bufN = 0; this.sideT = -99; this.sideDir = -1;
    this.speed = CFG.V0; this.baseSpeed = CFG.V0;
    this.boostT = 0; this.boostK = 0; this.shield = false; this.mercyT = 0;
    this.chaserClose = false; this.closeT = 0; this.chaserGap = CFG.CHASER_FAR;
    this.gateD = -1;
    this.evCount = 0;
  }

  reset(seed: number, aryanBest: number): void {
    this.dropEntities();

    this.seed = seed >>> 0;
    this.course = new Course(this.seed);
    this.aryanBest = aryanBest;

    this.lane = 1; this.row = 1; this.prevLane = 1; this.prevRow = 1;
    this.px = 0; this.py = 0; this.vx = 0; this.vy = 0;
    this.fromX = 0; this.fromY = 0; this.toX = 0; this.toY = 0; this.moveT = 1; this.moveDur = CFG.MOVE_TIME;
    this.lockT = 0; this.bufN = 0; this.sideT = -99; this.sideDir = -1;
    this.alive = true; this.started = true;
    this.time = 0; this.dist = 0; this.speed = CFG.V0; this.baseSpeed = CFG.V0;
    this.score = 0; this.coinCount = 0; this.mult = 1;
    this.nearCount = 0; this.nearStreak = 0; this.lastNearT = -99; this.smashCount = 0; this.stumbleCount = 0;
    this.wallBumps = 0; this.caughtReason = CAUGHT_CRASH;
    this.boostT = 0; this.boostK = 0; this.shield = false; this.mercyT = 0;
    this.chaserClose = false; this.closeT = 0; this.chaserGap = CFG.CHASER_FAR;
    this.gateD = -1; this.beatAryan = false;
    this.evCount = 0;
    this.course.ensure(CFG.SPAWN_AHEAD + 120);
    this.spawn();
  }

  private emit(type: number, x = 0, y = 0, z = 0, a = 0, b = 0): void {
    if (this.evCount >= MAX_EVENTS) return;
    const e = this.events[this.evCount++];
    e.type = type; e.x = x; e.y = y; e.z = z; e.a = a; e.b = b;
  }
  /** Call after the presentation layer has consumed the events. */
  clearEvents(): void {
    this.evCount = 0;
  }

  get invincible(): boolean {
    return this.boostT > 0 || this.mercyT > 0;
  }

  // ------------------------------------------------------------------ input
  input(dir: number): void {
    if (!this.alive) return;
    if (this.lockT > 0) {
      if (this.bufN < CFG.INPUT_BUFFER) this.buf[this.bufN++] = dir;
      return;
    }
    this.applyMove(dir, false);
  }

  /** `buffered`: the swipe was made during an input lock and is being replayed now. */
  private applyMove(dir: number, buffered: boolean): void {
    const nl = this.lane + (dir === DIR_LEFT ? -1 : dir === DIR_RIGHT ? 1 : 0);
    const nr = this.row + (dir === DIR_UP ? 1 : dir === DIR_DOWN ? -1 : 0);
    if (nr < 0 || nr > 2) {
      // nothing above the top height or below the lowest one: a tiny bounce, no harm done
      this.emit(E.Bump, this.px, this.py, 0, dir);
      return;
    }
    if (nl < 0 || nl > 2) {
      // past the side of the grid: that is the building wall. Only a deliberate swipe counts:
      //  - not a swipe replayed from the input buffer (you made it before you could see where you ended up),
      //  - not the second half of a quick double swipe (the first half is still carrying you to the edge lane),
      //  - not during mercy frames or a boost (nothing can hurt you then).
      const doubleSwipe = dir === this.sideDir && this.time - this.sideT < CFG.WALL_GRACE;
      if (buffered || doubleSwipe || this.invincible) this.emit(E.Bump, this.px, this.py, 0, dir);
      else this.wallBump(dir);
      return;
    }
    if (nl !== this.lane) {
      this.sideT = this.time;
      this.sideDir = dir;
    }
    this.prevLane = this.lane;
    this.prevRow = this.row;
    this.lane = nl;
    this.row = nr;
    this.fromX = this.px;
    this.fromY = this.py;
    this.toX = LANE_X[nl];
    this.toY = ROW_Y[nr];
    this.moveT = 0;
    this.moveDur = CFG.MOVE_TIME;
    this.emit(E.Move, this.px, this.py, 0, dir);
  }

  /** Hit the building wall: a stumble like any other (the shield takes it; a second one while Aryan is close ends the run). */
  private wallBump(dir: number): void {
    this.wallBumps++;
    this.stumbleCount++;
    this.lockT = CFG.STUMBLE_LOCK; // bouncing off: swipes made now are held for a moment, then replayed
    if (this.shield) {
      this.shield = false;
      this.mercyT = CFG.MERCY_SHIELD;
      this.emit(E.WallBump, this.px, this.py, 0, dir, 1);
      this.emit(E.ShieldBreak, this.px, this.py);
      return;
    }
    this.emit(E.WallBump, this.px, this.py, 0, dir, 0);
    if (this.chaserClose) {
      this.caught(CAUGHT_WALL, -1);
      return;
    }
    this.mercyT = CFG.MERCY_STUMBLE;
    this.chaserClose = true;
    this.closeT = CFG.CLOSE_TIME;
    this.emit(E.Stumble, this.px, this.py, 0, -1, 0);
    this.emit(E.ChaserClose);
  }

  // ------------------------------------------------------------------ stepping
  step(dt: number): void {
    if (!this.alive) return;
    this.baseSpeed = speedAt(this.dist);
    this.speed = this.baseSpeed * (1 + (CFG.BOOST_MULT - 1) * this.boostK);
    const travel = this.speed * dt;
    let n = Math.ceil(travel / CFG.MAX_STEP);
    if (n < 1) n = 1;
    if (n > 12) n = 12;
    const sdt = dt / n;
    for (let i = 0; i < n && this.alive; i++) this.substep(sdt);
    this.course.ensure(this.dist + CFG.SPAWN_AHEAD + 120);
    this.course.compact();
  }

  /** After being caught: keep drifting forward for the cinematic, no collisions. */
  coast(dt: number): void {
    this.speed *= Math.exp(-dt * 3.2);
    this.dist += this.speed * dt;
    this.updateMotionOnly();
  }

  private substep(dt: number): void {
    this.time += dt;
    const dd = this.speed * dt;
    this.dist += dd;
    this.score += dd * this.mult;

    // multiplier grows with distance
    let m = 1 + Math.floor(this.dist / CFG.MULT_D);
    if (m > CFG.MULT_MAX) m = CFG.MULT_MAX;
    if (m !== this.mult) {
      this.mult = m;
      this.emit(E.Mult, 0, 0, 0, m);
    }

    // timers
    if (this.boostT > 0) {
      this.boostT -= dt;
      if (this.boostT <= 0) this.endBoost();
    }
    const kTarget = this.boostT > 0 ? 1 : 0;
    this.boostK += (kTarget - this.boostK) * (1 - Math.exp(-dt * (kTarget ? 9 : 5)));
    if (this.mercyT > 0) this.mercyT -= dt;
    if (this.chaserClose) {
      this.closeT -= dt;
      if (this.closeT <= 0) {
        this.chaserClose = false;
        this.emit(E.Escaped);
      }
    }
    const gapTarget = this.chaserClose ? CFG.CHASER_CLOSE : CFG.CHASER_FAR;
    this.chaserGap += (gapTarget - this.chaserGap) * (1 - Math.exp(-dt * (this.chaserClose ? 5.5 : 1.5)));

    this.updatePlayer(dt);
    this.spawn();
    this.updateObstacles();
    this.updateCoins(dt);
    this.updatePickups();
    this.updateGate();
  }

  private updatePlayer(dt: number): void {
    if (this.moveT < 1) {
      this.moveT += dt / this.moveDur;
      if (this.moveT > 1) this.moveT = 1;
      const s = easeOutCubic(this.moveT);
      const nx = this.fromX + (this.toX - this.fromX) * s;
      const ny = this.fromY + (this.toY - this.fromY) * s;
      this.vx = (nx - this.px) / dt;
      this.vy = (ny - this.py) / dt;
      this.px = nx;
      this.py = ny;
    } else {
      this.vx = 0;
      this.vy = 0;
    }
    if (this.lockT > 0) {
      this.lockT -= dt;
      if (this.lockT <= 0) {
        const n = this.bufN;
        this.bufN = 0;
        for (let i = 0; i < n && this.alive; i++) this.applyMove(this.buf[i], true);
      }
    }
  }

  private spawn(): void {
    const c = this.course;
    const limit = this.dist + CFG.SPAWN_AHEAD;
    while (c.obHead < c.obs.length) {
      const o = c.obs[c.obHead];
      if (o.d - o.hz > limit) break;
      c.obHead++;
      this.obs.push(o);
      if (this.onObSpawn) this.onObSpawn(o);
    }
    while (c.coinHead < c.coins.length) {
      const k = c.coins[c.coinHead];
      if (k.d > limit) break;
      c.coinHead++;
      this.coins.push(k);
      if (this.onCoinSpawn) this.onCoinSpawn(k);
    }
    while (c.pickHead < c.picks.length) {
      const p = c.picks[c.pickHead];
      if (p.d > limit) break;
      c.pickHead++;
      this.picks.push(p);
      if (this.onPickSpawn) this.onPickSpawn(p);
    }
    while (c.rowHead < c.rows.length && c.rows[c.rowHead].back < this.dist - 3) c.rowHead++;
  }

  /** Position of a moving obstacle as a pure function of distance-to-player. */
  private moveOb(o: Ob, toGo: number): void {
    switch (o.motion) {
      case M.SineX:
        o.cx = o.x + o.amp * Math.sin(o.freq * toGo + o.phase);
        break;
      case M.SineY:
        o.cy = o.y + o.amp * Math.sin(o.freq * toGo + o.phase);
        break;
      case M.LinX: {
        let t = toGo / o.freq;
        if (t < 0) t = 0;
        else if (t > 1.6) t = 1.6;
        o.cx = o.x + o.amp * t;
        break;
      }
      case M.Pendulum: {
        const th = 0.48 * Math.sin(o.freq * toGo + o.phase);
        o.cx = o.x + o.amp * Math.sin(th);
        o.cy = o.y + o.amp * (1 - Math.cos(th));
        break;
      }
    }
  }

  private updateMotionOnly(): void {
    for (let i = 0; i < this.obs.length; i++) {
      const o = this.obs[i];
      this.moveOb(o, o.d - this.dist);
    }
  }

  private updateObstacles(): void {
    const obs = this.obs;
    const px = this.px, py = this.py;
    for (let i = obs.length - 1; i >= 0; i--) {
      const o = obs[i];
      const toGo = o.d - this.dist;
      if (toGo < -(o.hz + CFG.DESPAWN_BEHIND)) {
        obs[i] = obs[obs.length - 1];
        obs.length--;
        if (this.onObRemove) this.onObRemove(o);
        this.course.releaseOb(o);
        continue;
      }
      if (o.motion !== M.None) this.moveOb(o, toGo);

      const frontGap = toGo - o.hz - CFG.PHZ; // metres until the front face reaches the player

      if (o.kind === K.Storm) {
        const warnD = this.baseSpeed * CFG.STORM_WARN_T;
        const strikeD = this.baseSpeed * CFG.STORM_STRIKE_T;
        if (!o.live) {
          if (frontGap < strikeD) {
            o.live = true;
            o.warn = 1;
            this.emit(E.Strike, o.cx, 0, -toGo, o.lane);
          } else if (frontGap < warnD) {
            if (o.warn === 0) this.emit(E.Warn, o.cx, 0, -toGo, o.lane);
            const w = (warnD - frontGap) / (warnD - strikeD);
            o.warn = w < 0.02 ? 0.02 : w > 0.99 ? 0.99 : w;
          }
        }
      }

      if (o.judged) continue;

      if (o.hit) {
        if (frontGap < -(2 * o.hz + 2 * CFG.PHZ)) o.judged = true;
        continue;
      }
      if (!o.live) continue;

      const dx = Math.abs(px - o.cx), dy = Math.abs(py - o.cy);
      const ox = o.hx + CFG.PHX - dx, oy = o.hy + CFG.PHY - dy;

      // "on a collision course" shortly before impact → counts as a near miss if dodged
      if (frontGap > 0) {
        if (frontGap < this.baseSpeed * CFG.NEAR_T && ox > 0.04 && oy > 0.04) o.threat = true;
        continue;
      }

      if (frontGap >= -(2 * o.hz + 2 * CFG.PHZ)) {
        // overlapping in depth
        if (ox > 0 && oy > 0) {
          this.collide(o, dx, dy);
          if (!this.alive) return;
          continue;
        }
        const gap = Math.max(-ox, -oy);
        if (gap < o.minGap) o.minGap = gap;
        if (o.kind === K.Crane && this.cableHit(o)) {
          this.collide(o, 99, 99); // the cable only ever clips you
          if (!this.alive) return;
        }
      } else {
        // fully passed
        o.judged = true;
        if ((o.threat || o.minGap < CFG.NEAR_GAP) && !this.invincible) this.nearMiss(o);
      }
    }
  }

  /** Crane cable: segment from the pivot down to the crate. */
  private cableHit(o: Ob): boolean {
    const pivX = o.x, pivY = o.y + o.amp;
    const ax = o.cx, ay = o.cy + o.hy; // top of the crate
    const vx = pivX - ax, vy = pivY - ay;
    const wx = this.px - ax, wy = this.py - ay;
    let t = (wx * vx + wy * vy) / (vx * vx + vy * vy);
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const ex = wx - vx * t, ey = wy - vy * t;
    return ex * ex + ey * ey < 0.3 * 0.3;
  }

  private collide(o: Ob, dx: number, dy: number): void {
    if (this.boostT > 0 || this.boostK > 0.6) {
      this.smash(o, true);
      return;
    }
    if (this.mercyT > 0) {
      o.hit = true; // phased through during mercy frames
      return;
    }
    const targetBlocked = Math.abs(this.toX - o.cx) < o.hx && Math.abs(this.toY - o.cy) < o.hy;
    const deep = dx < o.hx - CFG.EDGE && dy < o.hy - CFG.EDGE;

    if (!o.soft && targetBlocked && deep) {
      // direct crash
      o.hit = true;
      if (this.shield) {
        this.shield = false;
        this.mercyT = CFG.MERCY_SHIELD;
        this.smash(o, false);
        this.emit(E.ShieldBreak, this.px, this.py);
        return;
      }
      this.caught(CAUGHT_CRASH, o.kind);
      return;
    }

    // clipped an edge (or flew through birds): stumble
    o.hit = true;
    const bounce = !o.soft && targetBlocked;
    if (bounce) {
      // knocked back to the cell you came from
      this.lane = this.prevLane;
      this.row = this.prevRow;
      this.fromX = this.px;
      this.fromY = this.py;
      this.toX = LANE_X[this.lane];
      this.toY = ROW_Y[this.row];
      this.moveT = 0;
      this.moveDur = CFG.BOUNCE_TIME;
      this.lockT = CFG.STUMBLE_LOCK;
    }
    this.stumbleCount++;
    if (this.shield) {
      this.shield = false;
      this.mercyT = CFG.MERCY_SHIELD;
      this.emit(E.ShieldBreak, this.px, this.py);
      return;
    }
    if (this.chaserClose) {
      this.caught(CAUGHT_STUMBLE, o.kind);
      return;
    }
    this.mercyT = CFG.MERCY_STUMBLE;
    this.chaserClose = true;
    this.closeT = CFG.CLOSE_TIME;
    this.emit(E.Stumble, this.px, this.py, 0, o.kind, bounce ? 1 : 0);
    this.emit(E.ChaserClose);
  }

  private smash(o: Ob, score: boolean): void {
    o.hit = true;
    o.smashed = true;
    if (score) {
      this.smashCount++;
      this.score += CFG.SMASH_PTS * this.mult;
    }
    this.emit(E.Smash, o.cx, o.cy, -(o.d - this.dist), o.kind, score ? 1 : 0);
  }

  private nearMiss(o: Ob): void {
    this.nearStreak = this.time - this.lastNearT < CFG.NEAR_STREAK_T ? this.nearStreak + 1 : 1;
    if (this.nearStreak > CFG.NEAR_STREAK_MAX) this.nearStreak = CFG.NEAR_STREAK_MAX;
    this.lastNearT = this.time;
    this.nearCount++;
    const pts = CFG.NEAR_PTS * this.nearStreak;
    this.score += pts;
    this.emit(E.Near, o.cx, o.cy, 0, pts, this.nearStreak);
  }

  /** `kind`: the obstacle type that did it, or -1 for the wall. */
  private caught(reason: number, kind: number): void {
    this.alive = false;
    this.caughtReason = reason;
    this.boostT = 0;
    this.emit(E.Crash, this.px, this.py, 0, kind, reason);
    this.emit(E.Caught, this.px, this.py, 0, reason);
  }

  private endBoost(): void {
    this.boostT = 0;
    if (this.mercyT < CFG.BOOST_END_MERCY) this.mercyT = CFG.BOOST_END_MERCY;
    // Shockwave: everything you would reach before you can react again is knocked out of the way.
    const reach = this.speed * CFG.BOOST_END_CLEAR_T;
    for (let i = 0; i < this.obs.length; i++) {
      const o = this.obs[i];
      if (!o.hit && o.d - o.hz - this.dist < reach) this.smash(o, false);
    }
    this.emit(E.BoostEnd);
  }

  private updateCoins(dt: number): void {
    const coins = this.coins;
    const px = this.px, py = this.py;
    const magnet = this.boostT > 0;
    const r2 = CFG.COIN_R * CFG.COIN_R;
    const m2 = CFG.BOOST_MAGNET * CFG.BOOST_MAGNET;
    for (let i = coins.length - 1; i >= 0; i--) {
      const c = coins[i];
      const toGo = c.d - this.dist;
      let got = false;
      if (c.pull > 0) {
        c.pull += dt * 7;
        if (c.pull >= 1) got = true;
      } else {
        const dx = c.x - px, dy = c.y - py;
        const dd = dx * dx + dy * dy;
        if (toGo < CFG.COIN_Z && toGo > -CFG.COIN_Z && dd < r2) got = true;
        else if (magnet && toGo < 9 && toGo > -1 && dd < m2) c.pull = 0.001;
      }
      if (got) {
        this.coinCount++;
        this.score += CFG.COIN_PTS;
        this.emit(E.Coin, c.x, c.y, 0, this.coinCount);
      }
      if (got || toGo < -4) {
        coins[i] = coins[coins.length - 1];
        coins.length--;
        if (this.onCoinRemove) this.onCoinRemove(c, got);
        this.course.releaseCoin(c);
      }
    }
  }

  private updatePickups(): void {
    const picks = this.picks;
    const r2 = CFG.PICK_R * CFG.PICK_R;
    for (let i = picks.length - 1; i >= 0; i--) {
      const p = picks[i];
      const toGo = p.d - this.dist;
      const dx = p.x - this.px, dy = p.y - this.py;
      const got = toGo < 1.3 && toGo > -1.3 && dx * dx + dy * dy < r2;
      if (got) this.grant(p.type);
      if (got || toGo < -4) {
        picks[i] = picks[picks.length - 1];
        picks.length--;
        if (this.onPickRemove) this.onPickRemove(p, got);
      }
    }
  }

  /** Give a power-up (also used by tests). */
  grant(type: number): void {
    if (type === PICK_BOOST) {
      this.boostT = CFG.BOOST_TIME;
      this.emit(E.Pickup, this.px, this.py, 0, type);
      this.emit(E.BoostStart);
    } else {
      if (this.shield) this.score += 100; // already shielded: bonus instead
      this.shield = true;
      this.emit(E.Pickup, this.px, this.py, 0, type);
    }
  }

  private updateGate(): void {
    if (this.aryanBest <= 0 || this.beatAryan) return;
    const target = this.aryanBest + 1; // beating him means scoring MORE than his best
    if (this.gateD < 0) {
      // place the "ARYAN'S BEST" banner where the score will cross it
      const need = target - this.score;
      if (need <= 170 * this.mult) {
        let ahead = need / this.mult;
        if (ahead < 75) ahead = 75;
        this.gateD = this.dist + ahead;
        this.emit(E.GateSpawn, 0, 0, 0, this.gateD);
      }
    } else if (this.dist >= this.gateD && this.score >= target) {
      this.beatAryan = true;
      this.emit(E.BeatAryan);
    }
  }
}
