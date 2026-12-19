// DOM overlay: start screen, HUD, pause, game over, pops. The markup lives in index.html.

import { CFG } from '../config';
import { prettyDate } from '../core/daily';
import { KIND_NAMES } from '../sim/types';
import { CAUGHT_STUMBLE, World } from '../sim/world';

export type Mode = 'daily' | 'endless';

export interface UICallbacks {
  start(): void;
  mode(m: Mode): void;
  pause(): void;
  resume(): void;
  restart(): void;
  home(): void;
  mute(): void;
  share(): void;
}

export interface OverData {
  score: number;
  coins: number;
  near: number;
  dist: number;
  best: number;
  isBest: boolean;
  beatAryan: boolean;
  mode: Mode;
  dateKey: string;
  kind: number;
  reason: number;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export function fmt(n: number): string {
  n = Math.max(0, Math.floor(n));
  if (n < 1000) return '' + n;
  let s = '' + n, out = '';
  while (s.length > 3) {
    out = ',' + s.slice(-3) + out;
    s = s.slice(0, -3);
  }
  return s + out;
}

// "You hit X. Aryan caught up." for every way a run can end, so it reads with "ARYAN CAUGHT YOU"
const CRASH_LINES = [
  'You hit a skyscraper. Aryan caught up.',
  'You hit a skyscraper. Aryan caught up.',
  'You hit a radio mast. Aryan caught up.',
  'You hit a billboard. Aryan caught up.',
  'You hit a helicopter. Aryan caught up.',
  'You hit a drone. Aryan caught up.',
  'You hit a flock of birds. Aryan caught up.',
  'You hit a blimp. Aryan caught up.',
  'You hit a crane. Aryan caught up.',
  'You got hit by lightning. Aryan caught up.',
];
const A_OR_AN = ['a skyscraper', 'a skyscraper', 'a radio mast', 'a billboard', 'a helicopter', 'a drone', 'a flock of birds', 'a blimp', 'a crane', 'lightning'];

export class UI {
  private cb: UICallbacks;
  private hud = $('hud');
  private menu = $('menu');
  private pauseEl = $('pause');
  private over = $('over');
  private scoreEl = $('score');
  private multEl = $('mult');
  private coinEl = $('coin-count');
  private targetEl = $('target');
  private meter = $('meter');
  private meterFace = $('meter-face');
  private meterFill = $('meter-fill');
  private boostEl = $('pw-boost');
  private boostBar = $('pw-boost-bar');
  private shieldEl = $('pw-shield');
  private hint = $('hint');
  private vignette = $('vignette');
  private flashEl = $('flash');
  private bannerEl = $('banner');
  private countdownEl = $('countdown');
  private faceZoomEl = $('facezoom');
  private toastEl = $('toast');
  private rotateEl = $('rotate');
  private pops: HTMLDivElement[] = [];
  private popIdx = 0;
  private bans: HTMLDivElement[] = [];
  private banIdx = 0;

  // cached HUD state, so the DOM is only touched when something changed
  private lastScore = -1;
  private lastSize = 0;
  private lastCoins = -1;
  private lastMult = -1;
  private lastMeter = -1;
  private lastBoost = -1;
  private lastShield = false;
  private lastClose = false;
  private lastTarget = -1;
  private coarse = false;
  private lastVig = -1;
  private flashV = 0;
  private frame = 0;
  private hintT = 0;
  private toastTimer = 0;
  private countFrom = 0;
  private countTo = 0;
  private countT = 1;
  private overScoreEl = $('over-score');
  overShownAt = 0;
  aryanBest = 0;

  constructor(cb: UICallbacks) {
    this.cb = cb;
    const popRoot = $('pops');
    for (let i = 0; i < 8; i++) {
      const d = document.createElement('div');
      d.className = 'pop';
      popRoot.appendChild(d);
      this.pops.push(d);
    }
    for (let i = 0; i < 3; i++) {
      const d = document.createElement('div');
      d.className = 'ban';
      this.bannerEl.appendChild(d);
      this.bans.push(d);
    }

    const on = (id: string, fn: () => void): void => {
      $(id).addEventListener('click', (e) => {
        e.preventDefault();
        fn();
      });
    };
    on('btn-start', () => cb.start());
    on('mode-daily', () => cb.mode('daily'));
    on('mode-endless', () => cb.mode('endless'));
    on('btn-pause', () => cb.pause());
    on('btn-resume', () => cb.resume());
    on('btn-restart', () => cb.restart());
    on('btn-home', () => cb.home());
    on('btn-home2', () => cb.home());
    on('btn-again', () => cb.restart());
    on('btn-mute', () => cb.mute());
    on('btn-mute2', () => cb.mute());
    on('btn-share', () => cb.share());
    on('btn-share-close', () => $('share').classList.add('hidden'));
    // keep a finger resting on the HUD from scrolling or selecting anything
    for (const el of [this.pauseEl, this.over, $('share'), this.rotateEl]) {
      el.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    }

    // A touch device, decided up front (not from the first input): the main pointer is a finger (every phone
    // and tablet), or there are touch points and no mouse/trackpad. A touchscreen laptop keeps the key hints.
    const mq = (q: string): boolean => !!window.matchMedia && window.matchMedia(q).matches;
    const coarse = mq('(pointer: coarse)') || ((navigator.maxTouchPoints || 0) > 0 && !mq('(pointer: fine)'));
    this.coarse = coarse;
    this.setStartLabel();
    $('hint-text').textContent = coarse ? 'SWIPE TO FLY' : 'ARROW KEYS OR WASD TO FLY';
    $('share-tip').textContent = coarse ? 'Press and hold the picture to save it, or just screenshot it.' : '';
  }

  setFace(url: string): void {
    if (!url) return;
    for (const sel of ['#meter-face img', '#best-face', '#over-face', '#facezoom img']) {
      const img = document.querySelector<HTMLImageElement>(sel);
      if (img) img.src = url;
    }
  }

  /** True on phones and tablets (the main pointer is a finger). */
  get touch(): boolean {
    return this.coarse;
  }

  private setStartLabel(): void {
    const text = this.coarse ? 'TAP TO START' : 'CLICK OR PRESS SPACE TO START';
    $('start-text').textContent = text;
    $('btn-start').classList.toggle('long', text.length > 20);
  }

  // ---------------------------------------------------------------- menu
  showMenu(mode: Mode, dateKey: string, yourBest: number): void {
    $('aryan-best').textContent = this.aryanBest > 0 ? fmt(this.aryanBest) : '—';
    $('daily-date').textContent = prettyDate(dateKey) + ' · same for everyone';
    this.setMode(mode, yourBest);
    this.menu.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.over.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.countdownEl.classList.add('hidden');
    this.faceZoomEl.classList.add('hidden');
    this.danger(0);
  }

  /** Free vertical space on the start screen, between the title and the buttons (CSS px). */
  menuBand(): { top: number; bottom: number } {
    const title = $('title'), bottom = $('menu-bottom');
    return { top: title.offsetTop + title.offsetHeight, bottom: bottom.offsetTop };
  }

  setMode(mode: Mode, yourBest: number): void {
    $('mode-daily').classList.toggle('on', mode === 'daily');
    $('mode-endless').classList.toggle('on', mode === 'endless');
    $('mode-daily').setAttribute('aria-pressed', String(mode === 'daily'));
    $('mode-endless').setAttribute('aria-pressed', String(mode === 'endless'));
    $('your-best-label').textContent = mode === 'daily' ? "YOUR BEST TODAY" : 'YOUR BEST';
    $('your-best').textContent = fmt(yourBest);
  }

  // ---------------------------------------------------------------- HUD
  showHud(showHint: boolean): void {
    this.menu.classList.add('hidden');
    this.over.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.faceZoomEl.classList.add('hidden');
    $('share').classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.lastScore = this.lastCoins = this.lastMult = this.lastMeter = this.lastBoost = this.lastTarget = -1;
    this.lastShield = false;
    this.lastClose = false;
    this.boostEl.classList.add('hidden');
    this.shieldEl.classList.add('hidden');
    this.meter.classList.remove('close');
    this.hint.classList.toggle('hidden', !showHint);
    this.hintT = showHint ? 4.2 : 0;
    this.danger(0);
  }

  hideHud(): void {
    this.hud.classList.add('hidden');
    this.danger(0);
  }

  hideHint(): void {
    if (this.hintT > 0) {
      this.hintT = 0;
      this.hint.classList.add('hidden');
    }
  }

  /** Per-frame HUD refresh. */
  update(w: World, dt: number): void {
    this.frame++;
    if (this.hintT > 0) {
      this.hintT -= dt;
      if (this.hintT <= 0) this.hint.classList.add('hidden');
    }
    if (this.flashV > 0) {
      this.flashV = Math.max(0, this.flashV - dt * 3.2);
      this.flashEl.style.opacity = this.flashV.toFixed(3);
    }
    if (this.countT < 1) {
      this.countT = Math.min(1, this.countT + dt / 0.7);
      const k = 1 - Math.pow(1 - this.countT, 3);
      this.overScoreEl.textContent = fmt(this.countFrom + (this.countTo - this.countFrom) * k);
    }
    if (this.hud.classList.contains('hidden')) return;

    const sc = Math.floor(w.score);
    if (sc !== this.lastScore && (this.frame & 1) === 0) {
      this.lastScore = sc;
      this.scoreEl.textContent = fmt(sc);
      // long scores shrink a little so they never run into the Aryan meter
      const size = sc >= 100000 ? 2 : sc >= 10000 ? 1 : 0;
      if (size !== this.lastSize) {
        this.lastSize = size;
        this.scoreEl.classList.toggle('long', size === 1);
        this.scoreEl.classList.toggle('xlong', size === 2);
      }
    }
    if (w.coinCount !== this.lastCoins) {
      this.lastCoins = w.coinCount;
      this.coinEl.textContent = '' + w.coinCount;
    }
    if (w.mult !== this.lastMult) {
      const first = this.lastMult < 0;
      this.lastMult = w.mult;
      this.multEl.textContent = '×' + w.mult;
      if (!first) {
        this.multEl.classList.remove('bump');
        void this.multEl.offsetWidth;
        this.multEl.classList.add('bump');
      }
    }
    // Aryan meter
    const p = Math.max(0, Math.min(1, (CFG.CHASER_FAR - w.chaserGap) / (CFG.CHASER_FAR - CFG.CHASER_CLOSE)));
    const px = Math.round(p * 48);
    if (px !== this.lastMeter) {
      this.lastMeter = px;
      this.meterFace.style.transform = `translate3d(${px}px,0,0)`;
      this.meterFill.style.transform = `scaleX(${(0.12 + p * 0.74).toFixed(3)})`;
    }
    if (w.chaserClose !== this.lastClose) {
      this.lastClose = w.chaserClose;
      this.meter.classList.toggle('close', w.chaserClose);
    }
    // red vignette while he is close, pulsing harder as time runs... in your favour
    const vig = w.chaserClose ? 0.5 + 0.3 * Math.sin(w.time * 9) : 0;
    this.danger(vig);

    // power-ups
    const b = w.boostT > 0 ? Math.ceil((w.boostT / CFG.BOOST_TIME) * 40) : 0;
    if (b !== this.lastBoost) {
      if ((b > 0) !== (this.lastBoost > 0)) this.boostEl.classList.toggle('hidden', b === 0);
      this.lastBoost = b;
      this.boostBar.style.transform = `scaleX(${(b / 40).toFixed(3)})`;
    }
    if (w.shield !== this.lastShield) {
      this.lastShield = w.shield;
      this.shieldEl.classList.toggle('hidden', !w.shield);
    }
    // score to beat
    const tgt = w.beatAryan ? 1 : 0;
    if (tgt !== this.lastTarget) {
      this.lastTarget = tgt;
      this.targetEl.textContent = tgt ? '🏆 YOU BEAT ARYAN' : this.aryanBest > 0 ? `ARYAN'S BEST ${fmt(this.aryanBest)}` : '';
      this.targetEl.classList.toggle('done', !!tgt);
    }
  }

  danger(v: number): void {
    const q = Math.round(v * 20);
    if (q === this.lastVig) return;
    this.lastVig = q;
    this.vignette.style.opacity = (q / 20).toFixed(2);
  }

  flash(v: number): void {
    this.flashV = Math.max(this.flashV, v);
    this.flashEl.style.opacity = this.flashV.toFixed(3);
  }

  /** Small floating text at a screen position (e.g. "CLOSE! +50"). */
  pop(text: string, cls: string, x: number, y: number): void {
    // one close-call label at a time: two near misses a frame apart would print on top of each other
    if (cls === 'near') {
      for (const p of this.pops) if (p.classList.contains('near') && p.getAnimations) for (const a of p.getAnimations()) a.cancel();
    }
    const el = this.pops[this.popIdx];
    this.popIdx = (this.popIdx + 1) % this.pops.length;
    el.className = 'pop ' + cls;
    el.textContent = text;
    // keep the whole label on screen: estimate its half-width from the text (no layout read needed)
    const W = window.innerWidth;
    const font = cls === 'near' ? Math.min(30, Math.max(22, W * 0.074)) : cls === 'coin' ? 20 : cls === 'bad' ? 28 : 24;
    const half = text.length * font * 0.39 + 8; // measured: ≤ 0.66 em per character, × 1.18 at the peak of the pop
    if (half * 2 >= W) x = W / 2;
    else if (x < half) x = half;
    else if (x > W - half) x = W - half;
    // ...and below a big announcement that is showing ("ARYAN IS RIGHT BEHIND YOU!"), not printed over it
    if (cls !== 'coin') {
      for (const b of this.bans) {
        if (!b.getAnimations || b.getAnimations().length === 0) continue;
        const r = b.getBoundingClientRect();
        if (r.height > 0) y = Math.max(y, r.bottom + 64);
      }
    }
    const tx = Math.round(x), ty = Math.round(y);
    const rot = (Math.random() - 0.5) * 14;
    if (el.animate) {
      el.animate(
        [
          { transform: `translate(${tx}px,${ty}px) translate(-50%,-50%) scale(0.4) rotate(${rot}deg)`, opacity: 0 },
          { transform: `translate(${tx}px,${ty - 26}px) translate(-50%,-50%) scale(1.18) rotate(${rot}deg)`, opacity: 1, offset: 0.16 },
          { transform: `translate(${tx}px,${ty - 44}px) translate(-50%,-50%) scale(1) rotate(${rot}deg)`, opacity: 1, offset: 0.6 },
          { transform: `translate(${tx}px,${ty - 86}px) translate(-50%,-50%) scale(0.9) rotate(${rot}deg)`, opacity: 0 },
        ],
        { duration: 820, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      );
    }
  }

  /** Big centred announcement ("YOU BEAT ARYAN 🏆", "×3", "SHIELD!"). */
  banner(text: string, cls: string, sub = '', ms = 1300): void {
    // one announcement at a time: a new one replaces whatever is showing
    const prev = this.bans[this.banIdx];
    if (prev.getAnimations) for (const a of prev.getAnimations()) a.cancel();
    this.banIdx = (this.banIdx + 1) % this.bans.length;
    const el = this.bans[this.banIdx];
    el.className = 'ban ' + cls;
    el.textContent = text;
    if (sub) {
      const s = document.createElement('small');
      s.textContent = sub;
      el.appendChild(s);
    }
    if (el.animate) {
      el.animate(
        [
          { transform: 'scale(2.2) rotate(-6deg)', opacity: 0 },
          { transform: 'scale(1) rotate(-3deg)', opacity: 1, offset: 0.14 },
          { transform: 'scale(1.04) rotate(-3deg)', opacity: 1, offset: 0.8 },
          { transform: 'scale(0.9) rotate(-3deg) translateY(-24px)', opacity: 0 },
        ],
        { duration: ms, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
      );
    }
  }

  // ---------------------------------------------------------------- pause
  showPause(): void {
    this.pauseEl.classList.remove('hidden');
    this.countdownEl.classList.add('hidden');
  }
  hidePause(): void {
    this.pauseEl.classList.add('hidden');
  }
  get pauseVisible(): boolean {
    return !this.pauseEl.classList.contains('hidden');
  }
  countdown(n: number): void {
    if (n <= 0) {
      this.countdownEl.classList.add('hidden');
      return;
    }
    this.countdownEl.classList.remove('hidden');
    this.countdownEl.innerHTML = `<span>${n}</span>`;
  }

  setMuted(m: boolean): void {
    $('btn-mute').classList.toggle('muted', m);
    $('btn-mute').setAttribute('aria-label', m ? 'Unmute sound' : 'Mute sound');
    $('btn-mute2').textContent = m ? 'SOUND: OFF' : 'SOUND: ON';
  }

  // ---------------------------------------------------------------- caught + game over
  /** His face rushes from where he is on screen to fill it. */
  faceZoom(fromX: number, fromY: number, w: number, h: number): void {
    const img = this.faceZoomEl.firstElementChild as HTMLElement;
    this.faceZoomEl.classList.remove('hidden');
    const dx = fromX - w / 2, dy = fromY - h / 2;
    if (img.animate) {
      img.animate(
        [
          { transform: `translate(${dx}px,${dy}px) scale(0.12) rotate(-18deg)`, opacity: 0.9 },
          { transform: 'translate(0,0) scale(1.06) rotate(5deg)', opacity: 1, offset: 0.62 },
          { transform: 'translate(0,0) scale(0.98) rotate(3deg)', opacity: 1, offset: 0.8 },
          { transform: 'translate(0,0) scale(1) rotate(3deg)', opacity: 1 },
        ],
        { duration: 700, easing: 'cubic-bezier(0.3, 0.1, 0.3, 1)', fill: 'forwards' },
      );
      // dim the scene behind him (his tumbling body has no head while the close-up is up)
      this.faceZoomEl.animate(
        [{ backgroundColor: 'rgba(27, 21, 48, 0)' }, { backgroundColor: 'rgba(27, 21, 48, 0.6)' }],
        { duration: 420, fill: 'forwards' },
      );
    }
  }
  /** The close-up stays solid until the game-over card arrives, then gets out of its way fast. */
  hideFaceZoom(done?: () => void): void {
    const el = this.faceZoomEl;
    const img = el.firstElementChild as HTMLElement;
    if (el.classList.contains('hidden') || !img.animate) {
      el.classList.add('hidden');
      done?.();
      return;
    }
    const a = img.animate(
      [{ opacity: 1 }, { transform: 'translate(0,-6%) scale(0.55) rotate(-4deg)', opacity: 0 }],
      { duration: 200, easing: 'ease-in', fill: 'forwards' },
    );
    el.animate([{ backgroundColor: 'rgba(27, 21, 48, 0.6)' }, { backgroundColor: 'rgba(27, 21, 48, 0)' }], { duration: 200, fill: 'forwards' });
    a.onfinish = () => {
      el.classList.add('hidden');
      for (const x of [el, img]) for (const an of x.getAnimations()) an.cancel();
      done?.();
    };
  }

  showOver(d: OverData, now: number): void {
    this.hud.classList.add('hidden');
    this.danger(0);
    $('over-cause').textContent = d.reason === CAUGHT_STUMBLE
      ? (d.kind === 9 ? 'Lightning clipped you. Aryan caught up.' : `You clipped ${A_OR_AN[d.kind] ?? 'something'}. Aryan caught up.`)
      : CRASH_LINES[d.kind] ?? 'You hit something. Aryan caught up.';
    const badges = $('over-badges');
    badges.textContent = '';
    if (d.beatAryan) {
      const b = document.createElement('div');
      b.className = 'badge beat';
      b.textContent = 'YOU BEAT ARYAN 🏆';
      badges.appendChild(b);
    }
    if (d.isBest) {
      const b = document.createElement('div');
      b.className = 'badge best';
      b.textContent = 'NEW BEST!';
      badges.appendChild(b);
    }
    $('over-mode').textContent = d.mode === 'daily' ? `DAILY COURSE · ${prettyDate(d.dateKey, true).toUpperCase()}` : 'ENDLESS';
    $('st-coins').textContent = fmt(d.coins);
    $('st-near').textContent = fmt(d.near);
    $('st-dist').textContent = fmt(d.dist);
    $('st-best').textContent = fmt(d.best);
    this.countFrom = 0;
    this.countTo = d.score;
    this.countT = 0;
    this.overScoreEl.textContent = '0';
    this.over.classList.remove('hidden');
    // restart the entrance animations
    const card = this.over.firstElementChild as HTMLElement;
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = '';
    this.overShownAt = now;
  }
  hideOver(): void {
    this.over.classList.add('hidden');
  }
  get overVisible(): boolean {
    return !this.over.classList.contains('hidden');
  }

  // ---------------------------------------------------------------- share fallback, toast, rotate
  shareFallback(imgUrl: string, text: string, onCopy: () => void): void {
    ($('share-img') as HTMLImageElement).src = imgUrl;
    ($('btn-download') as HTMLAnchorElement).href = imgUrl;
    // the link may wrap only after "github.io/", never at its hyphens ("aryan-/punjwani…from-/aryan/")
    const st = $('share-text');
    st.textContent = '';
    for (const part of text.split(/(https?:\/\/\S+)/)) {
      if (!/^https?:\/\//.test(part)) { st.append(part); continue; }
      const cut = part.indexOf('/', part.indexOf('//') + 2) + 1;
      for (const [i, seg] of [part.slice(0, cut), part.slice(cut)].entries()) {
        if (!seg) continue;
        if (i) st.append(document.createElement('wbr'));
        const sp = document.createElement('span');
        sp.className = 'nobr';
        sp.textContent = seg;
        st.append(sp);
      }
    }
    const copy = $('btn-copy');
    copy.onclick = (e) => {
      e.preventDefault();
      onCopy();
    };
    $('share').classList.remove('hidden');
  }
  get shareVisible(): boolean {
    return !$('share').classList.contains('hidden');
  }

  toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), 1900);
  }

  rotate(show: boolean): void {
    this.rotateEl.classList.toggle('hidden', !show);
  }

  kindName(k: number): string {
    return KIND_NAMES[k] ?? '';
  }
}
