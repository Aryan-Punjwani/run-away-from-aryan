// Input: swipes (detected while the finger is still moving), keyboard and mouse drags.
// One swipe = one step. A single touch can chain moves by changing direction (e.g. left, then up).
//
// Touches are followed wherever they begin, not only on the game canvas: a swipe that starts on a
// button, a score box or the title is still a swipe (that is how "swipe anywhere" starts a run).
// A touch that begins on a button and does not turn into a swipe is left alone, so the button gets
// its tap as usual. Text fields are never touched: typing and selecting work as in any page.

import { DIR_DOWN, DIR_LEFT, DIR_RIGHT, DIR_UP } from './sim/world';

export interface InputHandlers {
  move(dir: number): void;
  tap(): void; // tap on the game surface
  pause(): void; // P / Escape
  confirm(): void; // Space / Enter
  mute(): void; // M
}

interface Track {
  id: number;
  sx: number; // where the touch began
  sy: number;
  ax: number; // anchor
  ay: number;
  last: number; // last direction fired by this touch (-1 = none)
  moved: boolean; // fired at least one swipe
  far: number; // furthest it got from where it began (px)
  control: Element | null; // the button / link it began on, or null on the game surface
  dead: boolean; // swallowed: ignore it until the finger lifts
  t0: number; // when it began (ms)
  easy: boolean; // began where there is little room to swipe: a short drag counts (see alloc)
}

/** Finger travel below this is a clean tap: the browser's own click is trusted with it. */
const TAP_SLOP = 8;
/** The swipe distance for a touch that began where there is little room (px). */
const EASY_SWIPE = 12;
/** A press held longer than this is pressed here on release: browsers treat it as a long press and may send no click. */
const LONG_PRESS_MS = 320;
/** After a button was pressed here (or swiped across), the click the browser may still send for it is dropped for this long. */
const CLICK_GUARD_MS = 450;

export class Input {
  private h: InputHandlers;
  private el: HTMLElement;
  private tracks: Track[] = [];
  private pool: Track[] = [];
  threshold = 22;
  private mouseDown = false;
  private mouse: Track = { id: -1, sx: 0, sy: 0, ax: 0, ay: 0, last: -1, moved: false, far: 0, control: null, dead: false, t0: 0, easy: false };
  private guardUntil = 0;
  private guardEl: Element | null = null;
  enabled = true;
  /** For tests and tuning notes. */
  swipes = 0;

  constructor(el: HTMLElement, handlers: InputHandlers) {
    this.el = el;
    this.h = handlers;
    this.resize();

    const opt: AddEventListenerOptions = { passive: false };
    document.addEventListener('touchstart', this.onTouchStart, opt);
    document.addEventListener('touchmove', this.onTouchMove, opt);
    document.addEventListener('touchend', this.onTouchEnd, opt);
    document.addEventListener('touchcancel', this.onTouchEnd, opt);
    document.addEventListener('click', this.onClickCapture, true);
    el.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('keydown', this.onKey);

    // Stop the page itself from ever scrolling, zooming or rubber-banding.
    const stop = (e: Event): void => { e.preventDefault(); };
    document.addEventListener('gesturestart', stop, opt);
    document.addEventListener('gesturechange', stop, opt);
    document.addEventListener('gestureend', stop, opt);
    document.addEventListener('dblclick', stop, opt);
    document.addEventListener('contextmenu', (e) => {
      // the places a long press is useful: saving the score card picture, copying text or a link, typing
      if (this.isNative(e.target)) return;
      e.preventDefault();
    });
    window.addEventListener('wheel', stop, opt);
  }

  resize(): void {
    // ~22 px on a phone: small enough to feel instant, large enough to ignore a resting thumb
    const s = Math.min(window.innerWidth, window.innerHeight);
    this.threshold = Math.max(16, Math.min(30, s * 0.056));
  }

  /**
   * Forget every finger (and mouse button) that is down right now. Called when a gesture starts a run:
   * the rest of that same gesture must not also steer the pilot.
   */
  swallow(): void {
    for (const t of this.tracks) t.dead = true;
    this.mouse.dead = true;
  }

  /** Text fields and selectable text: the browser handles these touches by itself. */
  private isNative(target: EventTarget | null): boolean {
    const t = target as Element | null;
    if (!t || typeof t.closest !== 'function') return false;
    return !!t.closest('input, textarea, select, [contenteditable], #share-img, #share-text');
  }

  /** The button or link a touch began on (their taps are theirs), or null for the game surface. */
  private controlOf(target: EventTarget | null): Element | null {
    const t = target as Element | null;
    if (!t || typeof t.closest !== 'function') return null;
    return t.closest('button, a, .overlay, #rotate');
  }

  private alloc(id: number, x: number, y: number, control: Element | null): Track {
    const t = this.pool.pop() ?? { id: 0, sx: 0, sy: 0, ax: 0, ay: 0, last: -1, moved: false, far: 0, control: null, dead: false, t0: 0, easy: false };
    t.id = id; t.sx = x; t.sy = y; t.ax = x; t.ay = y; t.last = -1; t.moved = false; t.far = 0; t.control = control; t.dead = false;
    // The credit line sits on the bottom edge of the start screen, where a finger soon runs out of glass:
    // a short drag that begins on it already counts as a swipe (a still tap on it remains a tap on the link).
    t.easy = !!control && control.id === 'credit-menu';
    t.t0 = performance.now();
    return t;
  }

  /** Shared swipe logic for touches and mouse drags. */
  private feed(t: Track, x: number, y: number): void {
    if (t.dead) return;
    const far = Math.max(Math.abs(x - t.sx), Math.abs(y - t.sy));
    if (far > t.far) t.far = far;
    const dx = x - t.ax, dy = y - t.ay;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const th = t.easy ? Math.min(this.threshold, EASY_SWIPE) : this.threshold;
    if (adx < th && ady < th) {
      // Still inside the dead zone. After a swipe the anchor trails the finger along the direction
      // it just fired, so a reversal (or a turn) registers after one threshold, not two.
      if (t.last === DIR_LEFT && dx < 0) t.ax = x;
      else if (t.last === DIR_RIGHT && dx > 0) t.ax = x;
      else if (t.last === DIR_UP && dy < 0) t.ay = y;
      else if (t.last === DIR_DOWN && dy > 0) t.ay = y;
      return;
    }
    let dir: number;
    if (adx > ady * 1.08) dir = dx > 0 ? DIR_RIGHT : DIR_LEFT;
    else if (ady > adx * 1.08) dir = dy > 0 ? DIR_DOWN : DIR_UP;
    else {
      // perfectly diagonal: wait for it to commit, but do not let it grow forever
      if (adx + ady < th * 3) return;
      dir = adx >= ady ? (dx > 0 ? DIR_RIGHT : DIR_LEFT) : dy > 0 ? DIR_DOWN : DIR_UP;
    }
    t.ax = x; t.ay = y; // re-anchor: the next move is measured from here
    if (dir === t.last) return; // one swipe = one step; keep dragging the same way and nothing more happens
    t.last = dir;
    t.moved = true;
    this.swipes++;
    if (this.enabled) this.h.move(dir);
  }

  private onTouchStart = (e: TouchEvent): void => {
    if (this.isNative(e.target)) return;
    const control = this.controlOf(e.target);
    // On the game surface nothing else should happen (no scroll, no synthetic mouse events).
    // On a button the default is kept, so a plain tap still clicks it.
    if (!control && e.cancelable) e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const c = e.changedTouches[i];
      this.tracks.push(this.alloc(c.identifier, c.clientX, c.clientY, control));
    }
  };

  private onTouchMove = (e: TouchEvent): void => {
    if (this.isNative(e.target)) return;
    // nothing may pan the document
    if (e.cancelable) e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const c = e.changedTouches[i];
      for (let k = 0; k < this.tracks.length; k++) {
        if (this.tracks[k].id === c.identifier) {
          this.feed(this.tracks[k], c.clientX, c.clientY);
          break;
        }
      }
    }
  };

  private onTouchEnd = (e: TouchEvent): void => {
    const ended = e.type === 'touchend';
    for (let i = 0; i < e.changedTouches.length; i++) {
      const c = e.changedTouches[i];
      for (let k = 0; k < this.tracks.length; k++) {
        const t = this.tracks[k];
        if (t.id !== c.identifier) continue;
        // a quick flick can end before a touchmove was delivered
        if (ended) this.feed(t, c.clientX, c.clientY);
        if (!t.control) {
          if (e.cancelable) e.preventDefault();
          if (ended && !t.moved && !t.dead && this.enabled) this.h.tap();
        } else if (t.moved || t.dead) {
          // it was a swipe (or it already started the run): the button underneath must not also be pressed
          if (e.cancelable) e.preventDefault();
          this.guard(t.control);
        } else if (ended) {
          // A clean, quick tap is left to the browser: its own click presses the button.
          // Two kinds of press often get no click from the browser, so they are pressed here instead
          // (once: the browser's click, if it sends one after all, is dropped):
          //  - a sloppy tap: the finger slid a little, not enough for a swipe
          //  - a long press on a button: held, then let go
          const el = t.control as HTMLElement;
          const sloppy = t.far > TAP_SLOP;
          const held = performance.now() - t.t0 > LONG_PRESS_MS && el.matches('button');
          if (sloppy || held) {
            if (e.cancelable) e.preventDefault();
            this.guard(el);
            const r = el.getBoundingClientRect();
            if (el.matches('button, a') && c.clientX >= r.left && c.clientX <= r.right && c.clientY >= r.top && c.clientY <= r.bottom) el.click();
          }
        }
        this.tracks.splice(k, 1);
        this.pool.push(t);
        break;
      }
    }
  };

  /** For a moment, the browser's own click on this button is not wanted (it was swiped across, or already pressed here). */
  private guard(el: Element): void {
    if (!el.matches('button, a')) return; // only these can be clicked at all
    this.guardEl = el;
    this.guardUntil = performance.now() + CLICK_GUARD_MS;
  }

  /** Drops the browser's own click after a swipe or a hand-made press (see onTouchEnd). Clicks made by code pass. */
  private onClickCapture = (e: MouseEvent): void => {
    if (!e.isTrusted || !this.guardEl || performance.now() > this.guardUntil) return;
    // only for the button in question: a quick tap on another button right after is a new, deliberate press.
    // (Not judged by pointerType: Safari reports the click it makes from a touch as a mouse click.)
    if (!(e.target instanceof Node) || !this.guardEl.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    this.mouseDown = true;
    const m = this.mouse;
    m.sx = m.ax = e.clientX; m.sy = m.ay = e.clientY; m.last = -1; m.moved = false; m.far = 0; m.dead = false;
  };
  private onMouseMove = (e: MouseEvent): void => {
    if (this.mouseDown) this.feed(this.mouse, e.clientX, e.clientY);
  };
  private onMouseUp = (e: MouseEvent): void => {
    if (!this.mouseDown || e.button !== 0) return;
    this.mouseDown = false;
    if (!this.mouse.moved && !this.mouse.dead && this.enabled && e.target === this.el) this.h.tap();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.isNative(e.target)) return; // typing a nickname: every key belongs to the text field
    let dir = -1;
    switch (e.code) {
      case 'ArrowLeft': case 'KeyA': dir = DIR_LEFT; break;
      case 'ArrowRight': case 'KeyD': dir = DIR_RIGHT; break;
      case 'ArrowUp': case 'KeyW': dir = DIR_UP; break;
      case 'ArrowDown': case 'KeyS': dir = DIR_DOWN; break;
      case 'Space': case 'Enter': case 'NumpadEnter':
        e.preventDefault();
        if (!e.repeat) this.h.confirm();
        return;
      case 'KeyP': case 'Escape':
        e.preventDefault();
        if (!e.repeat) this.h.pause();
        return;
      case 'KeyM':
        if (!e.repeat) this.h.mute();
        return;
      default:
        return;
    }
    e.preventDefault();
    if (e.repeat) return; // one press = one step
    if (this.enabled) this.h.move(dir);
  };
}
