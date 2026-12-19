// Run Away From Aryan — entry point and game state machine.

import './ui/style.css';
import faceUrl from '../assets/aryan-face.png';
import { GameAudio } from './audio/audio';
import { ARYAN_BEST, CFG } from './config';
import { dailySeed, randomSeed, torontoDateKey } from './core/daily';
import { bestFor, loadSave, persist, recordRun } from './core/storage';
import { installDebug } from './debug';
import { Input } from './input';
import { FaceArt, buildFaceArt } from './render/models';
import { Stage } from './render/stage';
import { View } from './render/view';
import { E, Evt, PICK_BOOST } from './sim/types';
import { World } from './sim/world';
import { Sharer, copyText } from './ui/share';
import { Mode, OverData, UI } from './ui/ui';

export type State = 'loading' | 'menu' | 'playing' | 'paused' | 'resuming' | 'caught' | 'over';

const COUNT_STEP = 0.45; // seconds per number of the resume countdown
const CAUGHT_ZOOM_AT = 0.46;
const CAUGHT_END_AT = 1.22;

export class Game {
  stage!: Stage;
  world = new World();
  view!: View;
  ui!: UI;
  audio = new GameAudio();
  input!: Input;
  sharer!: Sharer;
  face!: FaceArt;

  state: State = 'loading';
  mode: Mode = 'endless';
  dateKey = torontoDateKey();
  seed = 0;
  /** Tests and footage: pin the next endless run to a seed. */
  forcedSeed: number | null = null;
  timeScale = 1;
  /** When true the loop is driven by `tick()` (frame-stepped capture and tests). */
  manual = false;
  runs = 0;
  last: OverData | null = null;
  /** Called before each sim step while flying (autopilot hook for tests and footage). */
  beforeStep: (() => void) | null = null;

  private lastT = 0;
  private clock = 0; // seconds of real time since boot
  private caughtT = 0;
  private zoomed = false;
  private resumeT = 0;
  private resumeN = 0;
  private pos = { x: 0, y: 0 };
  private rotated = false;
  private resizeQueued = false;
  private rendered = false;

  async boot(): Promise<void> {
    const canvas = document.getElementById('game') as HTMLCanvasElement;
    const save = loadSave();
    this.mode = save.mode;

    try {
      this.stage = new Stage(canvas);
    } catch {
      this.fail('This browser could not start WebGL. Try Safari or Chrome.');
      return;
    }

    const img = new Image();
    img.decoding = 'async';
    img.src = faceUrl;
    try {
      await img.decode();
    } catch {
      await new Promise<void>((res) => {
        if (img.complete) res();
        else { img.onload = () => res(); img.onerror = () => res(); }
      });
    }
    this.face = buildFaceArt(img);

    this.view = new View(this.stage, this.world, this.face);
    this.sharer = new Sharer(this.face.canvas);
    this.audio.muted = save.muted;

    this.ui = new UI({
      start: () => this.startFromGesture(),
      mode: (m) => this.setMode(m),
      pause: () => this.pause(),
      resume: () => this.resume(),
      restart: () => this.restart(),
      home: () => this.home(),
      mute: () => this.toggleMute(),
      share: () => void this.share(),
    });
    this.ui.aryanBest = ARYAN_BEST;
    this.ui.setFace(this.face.url);
    this.ui.setMuted(save.muted);

    this.input = new Input(canvas, {
      move: (dir) => this.onMove(dir),
      tap: () => this.onTap(),
      pause: () => this.onPauseKey(),
      confirm: () => this.onConfirm(),
      mute: () => this.toggleMute(),
    });

    window.addEventListener('resize', () => this.queueResize());
    window.addEventListener('orientationchange', () => this.queueResize());
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => this.queueResize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.autoPause();
        this.audio.suspend();
      } else {
        this.audio.resume();
        this.lastT = 0;
      }
    });
    window.addEventListener('blur', () => this.autoPause());
    window.addEventListener('pagehide', () => { this.autoPause(); this.audio.suspend(); });
    // any gesture keeps the audio context alive (iOS suspends it when it feels like it)
    const wake = (): void => this.audio.unlock();
    window.addEventListener('pointerdown', wake, { passive: true });
    window.addEventListener('touchend', wake, { passive: true });
    window.addEventListener('keydown', wake);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.autoPause(); });
    canvas.addEventListener('webglcontextrestored', () => window.location.reload());

    // compile every shader up front so the first run never hitches
    this.view.prewarm();
    // same idea for sound: build the mixer now (it stays silent until the first tap unlocks it)
    // and start composing the music, which renders on background threads
    this.audio.build();
    this.audio.prerender();
    this.goMenu();
    this.checkRotate();

    installDebug(this);
    requestAnimationFrame(this.loop);
  }

  private fail(msg: string): void {
    const t = document.getElementById('loading-text');
    if (t) t.textContent = msg;
    const bar = document.querySelector('#loading u') as HTMLElement | null;
    if (bar) bar.style.display = 'none';
  }

  // ------------------------------------------------------------------ state changes
  private goMenu(): void {
    this.state = 'menu';
    this.timeScale = 1;
    this.world.clear();
    this.view.setScene('menu');
    this.dateKey = torontoDateKey();
    this.ui.hideOver();
    this.ui.showMenu(this.mode, this.dateKey, bestFor(this.mode, this.dateKey));
    this.syncMenuBand();
    this.view.settleMenu();
    this.sharer.cancel();
  }

  private syncMenuBand(): void {
    const b = this.ui.menuBand();
    this.view.setMenuBand(b.top, b.bottom);
  }

  setMode(m: Mode): void {
    this.mode = m;
    const s = loadSave();
    s.mode = m;
    persist();
    this.audio.unlock();
    this.audio.click();
    this.dateKey = torontoDateKey();
    this.ui.setMode(m, bestFor(m, this.dateKey));
  }

  private startFromGesture(): void {
    this.audio.unlock();
    if (this.state === 'menu') this.startRun();
  }

  startRun(): void {
    this.dateKey = torontoDateKey();
    this.seed = this.mode === 'daily' ? dailySeed(this.dateKey) : this.forcedSeed ?? randomSeed();
    this.world.reset(this.seed, ARYAN_BEST);
    // whatever gesture started this run (a swipe, a tap) is spent: it must not also steer the pilot
    this.input.swallow();
    this.view.onRunStart();
    this.view.setScene('play');
    this.ui.showHud(loadSave().runs < 2);
    this.state = 'playing';
    this.timeScale = 1;
    this.runs++;
    this.sharer.cancel();
    this.audio.startMusic();
    this.audio.go();
  }

  restart(): void {
    if (this.state === 'over' && this.clock - this.ui.overShownAt < 0.3) return; // ignore a stray tap as the card lands
    if (this.state === 'loading') return;
    this.audio.unlock();
    this.startRun();
  }

  home(): void {
    if (this.state === 'loading') return;
    this.audio.unlock();
    this.audio.click();
    this.goMenu();
  }

  pause(): void {
    if (this.state !== 'playing' && this.state !== 'resuming') return;
    this.state = 'paused';
    this.ui.showPause();
    this.audio.click();
  }

  private autoPause(): void {
    if (this.state === 'playing' || this.state === 'resuming') {
      this.state = 'paused';
      this.ui.showPause();
    }
  }

  resume(): void {
    if (this.state !== 'paused' || this.rotated) return;
    this.audio.unlock();
    this.ui.hidePause();
    this.state = 'resuming';
    this.resumeN = 3;
    this.resumeT = 0;
    this.ui.countdown(3);
    this.audio.count(false);
  }

  toggleMute(): void {
    const s = loadSave();
    s.muted = !s.muted;
    persist();
    this.audio.unlock();
    this.audio.setMuted(s.muted);
    this.ui.setMuted(s.muted);
    if (!s.muted) this.audio.click();
  }

  private async share(): Promise<void> {
    if (!this.last) return;
    this.audio.click();
    const result = await this.sharer.share();
    if (result !== 'fallback') return;
    const text = this.sharer.text();
    this.ui.shareFallback(this.sharer.imageUrl(), text, () => {
      void copyText(text).then((ok) => this.ui.toast(ok ? 'Copied! Paste it anywhere.' : 'Press and hold the text to copy it'));
    });
  }

  // ------------------------------------------------------------------ input
  private onMove(dir: number): void {
    if (this.state === 'playing') this.world.input(dir);
    else if (this.state === 'menu') this.startFromGesture();
    else if (this.state === 'caught') this.skipCaught();
  }

  private onTap(): void {
    if (this.state === 'menu') this.startFromGesture();
    else if (this.state === 'caught') this.skipCaught();
  }

  private onConfirm(): void {
    if (this.ui.shareVisible) return;
    if (this.state === 'menu') this.startFromGesture();
    else if (this.state === 'over') this.restart();
    else if (this.state === 'paused') this.resume();
    else if (this.state === 'caught') this.skipCaught();
  }

  private onPauseKey(): void {
    if (this.state === 'playing' || this.state === 'resuming') this.pause();
    else if (this.state === 'paused') this.resume();
  }

  // ------------------------------------------------------------------ caught
  private enterCaught(): void {
    const w = this.world;
    this.state = 'caught';
    this.caughtT = 0;
    this.zoomed = false;
    this.timeScale = 0.2;
    this.view.setScene('caught');
    this.ui.hideHud();
    this.audio.caught();
    this.ui.flash(0.55);
    if (navigator.vibrate) {
      try { navigator.vibrate([60, 40, 120]); } catch { /* not allowed */ }
    }
    const score = Math.floor(w.score);
    // beating Aryan = finishing with more than his best (also if you were caught just before the banner)
    const beat = w.beatAryan || (w.aryanBest > 0 && score > w.aryanBest);
    const isBest = recordRun(this.mode, this.dateKey, score, w.coinCount, beat);
    this.last = {
      score, coins: w.coinCount, near: w.nearCount, dist: Math.floor(w.dist), best: bestFor(this.mode, this.dateKey),
      isBest: isBest && score > 0, beatAryan: beat, mode: this.mode, dateKey: this.dateKey,
      kind: this.crashKind, reason: w.caughtReason,
    };
    this.sharer.prepare({ score, mode: this.mode, dateKey: this.dateKey, beatAryan: beat, isBest: this.last.isBest }, 1700);
  }
  private crashKind = 0;

  private skipCaught(): void {
    if (this.state === 'caught' && this.caughtT > 0.3) this.caughtT = CAUGHT_END_AT;
  }

  private showOver(): void {
    this.state = 'over';
    this.timeScale = 1;
    this.view.setScene('over');
    // his 3D head comes back only once the close-up has gone, so there is never a second face
    this.view.headHidden = true;
    this.ui.hideFaceZoom(() => { if (this.state === 'over') this.view.headHidden = false; });
    if (this.last) {
      this.ui.showOver(this.last, this.clock);
      if (this.last.beatAryan) this.audio.fanfare(true);
      else if (this.last.isBest) this.audio.fanfare(false);
    }
  }

  // ------------------------------------------------------------------ sim events → sound + UI
  private onEvent(e: Evt): void {
    const ui = this.ui, audio = this.audio, w = this.world;
    this.view.onEvent(e);
    switch (e.type) {
      case E.Coin:
        audio.coin();
        break;
      case E.Move:
        audio.swoosh(e.a);
        ui.hideHint();
        break;
      case E.Bump:
        audio.bump();
        break;
      case E.Near: {
        audio.near(e.b);
        this.view.playerScreenPos(this.pos);
        const side = e.x > w.px + 0.3 ? 62 : e.x < w.px - 0.3 ? -62 : 0;
        ui.pop(e.b > 1 ? `CLOSE ×${e.b}! +${e.a}` : `CLOSE! +${e.a}`, 'near', this.pos.x + side, this.pos.y - 54);
        break;
      }
      case E.Stumble:
        audio.stumble();
        ui.flash(0.3);
        ui.banner('ARYAN IS RIGHT BEHIND YOU!', 'red', "DON'T SLIP AGAIN", 1500);
        if (navigator.vibrate) {
          try { navigator.vibrate(50); } catch { /* not allowed */ }
        }
        break;
      case E.ChaserClose:
        audio.chaserClose();
        break;
      case E.Escaped:
        audio.escaped();
        ui.banner('YOU LOST HIM!', 'white', '', 1000);
        break;
      case E.ShieldBreak:
        audio.shieldBreak();
        ui.flash(0.25);
        this.view.playerScreenPos(this.pos);
        ui.pop('SHIELD SAVED YOU!', 'near', this.pos.x, this.pos.y - 70);
        break;
      case E.Pickup:
        audio.pickup(e.a === PICK_BOOST);
        ui.banner(e.a === PICK_BOOST ? 'SPEED BOOST!' : 'SHIELD!', e.a === PICK_BOOST ? 'gold' : 'cyan', e.a === PICK_BOOST ? 'SMASH THROUGH EVERYTHING' : 'BLOCKS ONE HIT', 1200);
        break;
      case E.BoostEnd:
        audio.boostEnd();
        break;
      case E.Smash:
        audio.smash();
        if (e.b > 0) {
          this.view.playerScreenPos(this.pos);
          ui.pop(`SMASH! +${CFG.SMASH_PTS * w.mult}`, 'smash', this.pos.x, this.pos.y - 60);
        }
        break;
      case E.Warn:
        audio.warn();
        break;
      case E.Strike:
        audio.strike();
        ui.flash(0.4);
        break;
      case E.Mult:
        audio.mult();
        break;
      case E.GateSpawn:
        ui.banner("ARYAN'S BEST AHEAD", 'white', 'FLY THROUGH THE BANNER', 1400);
        break;
      case E.BeatAryan:
        audio.fanfare(true);
        ui.flash(0.35);
        ui.banner('YOU BEAT ARYAN 🏆', 'gold', "NOW DON'T GET CAUGHT", 2300);
        break;
      case E.Crash:
        this.crashKind = e.a;
        break;
    }
  }

  // ------------------------------------------------------------------ frame
  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    if (this.manual) return;
    let rdt = this.lastT ? (now - this.lastT) / 1000 : 1 / 60;
    this.lastT = now;
    if (rdt > 0.25) rdt = 1 / 60; // came back from a stall: do not jump
    if (rdt > 0.05) rdt = 0.05;
    this.stage.trackFrame(rdt, this.state === 'playing');
    this.frame(rdt);
  };

  /** Advance exactly `rdt` seconds and draw (also used by tests and frame-stepped capture). */
  tick(rdt: number): void {
    this.frame(rdt);
  }

  private frame(rdt: number): void {
    this.clock += rdt;
    const w = this.world;
    const s = this.state;

    if (this.resizeQueued) {
      this.resizeQueued = false;
      this.stage.resize();
      this.input.resize();
      this.checkRotate();
      if (this.state === 'menu') this.syncMenuBand();
      this.rendered = false;
    }

    if (s === 'paused') {
      // frozen: draw once (e.g. after a resize) and idle
      if (!this.rendered) { this.stage.render(); this.rendered = true; }
      this.audio.update(this.clock, 2, 0, 0, false);
      return;
    }
    this.rendered = false;

    let dt = rdt * this.timeScale;
    if (s === 'resuming') {
      dt = 0;
      this.resumeT += rdt;
      if (this.resumeT >= COUNT_STEP) {
        this.resumeT -= COUNT_STEP;
        this.resumeN--;
        if (this.resumeN <= 0) {
          this.ui.countdown(0);
          this.state = 'playing';
          this.audio.count(true);
        } else {
          this.ui.countdown(this.resumeN);
          this.audio.count(false);
        }
      }
    } else if (s === 'playing') {
      if (this.beforeStep) this.beforeStep();
      w.step(dt);
      for (let i = 0; i < w.evCount; i++) this.onEvent(w.events[i]);
      w.clearEvents();
      if (!w.alive) this.enterCaught();
    } else if (s === 'caught') {
      this.caughtT += rdt;
      // slow motion on impact, easing back to real time
      this.timeScale = this.caughtT < 0.3 ? 0.2 : Math.min(1, 0.2 + (this.caughtT - 0.3) * 2.4);
      w.coast(dt);
      if (!this.zoomed && this.caughtT >= CAUGHT_ZOOM_AT) {
        this.zoomed = true;
        this.view.chaserScreenPos(this.pos);
        this.ui.faceZoom(this.pos.x, this.pos.y, this.stage.width, this.stage.height);
        this.view.headHidden = true;
      }
      if (this.caughtT >= CAUGHT_END_AT) this.showOver();
    } else if (s === 'over') {
      w.coast(dt);
    } else if (s === 'menu') {
      dt = rdt;
    }

    this.view.update(dt, rdt);
    this.stage.render();
    this.ui.update(w, rdt);

    const speedK = Math.max(0, Math.min(1, (w.baseSpeed - CFG.V0) / (CFG.VMAX - CFG.V0)));
    const mode = s === 'menu' ? 0 : s === 'playing' ? 1 : s === 'resuming' ? 2 : 3;
    this.audio.update(this.clock, mode, speedK, w.boostK, w.chaserClose);
  }

  // ------------------------------------------------------------------ layout
  private queueResize(): void {
    this.resizeQueued = true;
  }

  /** Phones held sideways get a "rotate" card; laptops and tablets play in landscape. */
  private checkRotate(): void {
    const coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
    const rot = coarse && window.innerWidth > window.innerHeight && window.innerHeight < 520;
    if (rot === this.rotated) return;
    this.rotated = rot;
    this.ui.rotate(rot);
    if (rot) this.autoPause();
  }
}

const game = new Game();
game.boot().then(
  () => {
    const l = document.getElementById('loading');
    if (l && game.state !== 'loading') {
      l.classList.add('gone');
      window.setTimeout(() => l.remove(), 500);
    }
  },
  (err) => {
    console.error(err);
    const t = document.getElementById('loading-text');
    if (t) t.textContent = 'Something went wrong. Please reload.';
  },
);
