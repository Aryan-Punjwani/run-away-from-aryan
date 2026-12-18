// Input: swipes (detected while the finger is still moving), keyboard and mouse drags.
// One swipe = one step. A single touch can chain moves by changing direction (e.g. left, then up).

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
  ax: number; // anchor
  ay: number;
  last: number; // last direction fired by this touch (-1 = none)
  moved: boolean;
}

export class Input {
  private h: InputHandlers;
  private el: HTMLElement;
  private tracks: Track[] = [];
  private pool: Track[] = [];
  private threshold = 22;
  private mouseDown = false;
  private mouse: Track = { id: -1, ax: 0, ay: 0, last: -1, moved: false };
  enabled = true;
  /** For tests and tuning notes. */
  swipes = 0;

  constructor(el: HTMLElement, handlers: InputHandlers) {
    this.el = el;
    this.h = handlers;
    this.resize();

    const opt: AddEventListenerOptions = { passive: false };
    el.addEventListener('touchstart', this.onTouchStart, opt);
    el.addEventListener('touchmove', this.onTouchMove, opt);
    el.addEventListener('touchend', this.onTouchEnd, opt);
    el.addEventListener('touchcancel', this.onTouchEnd, opt);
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
      // the one place a long press is useful: saving the score card picture, or copying its text
      const t = e.target as HTMLElement | null;
      if (t && (t.id === 'share-img' || t.id === 'share-text')) return;
      e.preventDefault();
    });
    document.addEventListener('touchmove', (e) => {
      // allow nothing to pan the document (text in the share dialog can still be selected with a long press)
      if (e.cancelable) e.preventDefault();
    }, opt);
    window.addEventListener('wheel', stop, opt);
  }

  resize(): void {
    // ~22 px on a phone: small enough to feel instant, large enough to ignore a resting thumb
    const s = Math.min(window.innerWidth, window.innerHeight);
    this.threshold = Math.max(16, Math.min(30, s * 0.056));
  }

  private alloc(id: number, x: number, y: number): Track {
    const t = this.pool.pop() ?? { id: 0, ax: 0, ay: 0, last: -1, moved: false };
    t.id = id; t.ax = x; t.ay = y; t.last = -1; t.moved = false;
    return t;
  }

  /** Shared swipe logic for touches and mouse drags. */
  private feed(t: Track, x: number, y: number): void {
    const dx = x - t.ax, dy = y - t.ay;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const th = this.threshold;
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
    if (e.cancelable) e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const c = e.changedTouches[i];
      this.tracks.push(this.alloc(c.identifier, c.clientX, c.clientY));
    }
  };

  private onTouchMove = (e: TouchEvent): void => {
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
    if (e.cancelable) e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const c = e.changedTouches[i];
      for (let k = 0; k < this.tracks.length; k++) {
        const t = this.tracks[k];
        if (t.id !== c.identifier) continue;
        // a quick flick can end before a touchmove was delivered
        if (e.type === 'touchend') this.feed(t, c.clientX, c.clientY);
        if (!t.moved && e.type === 'touchend' && this.enabled) this.h.tap();
        this.tracks.splice(k, 1);
        this.pool.push(t);
        break;
      }
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    this.mouseDown = true;
    this.mouse.ax = e.clientX; this.mouse.ay = e.clientY; this.mouse.last = -1; this.mouse.moved = false;
  };
  private onMouseMove = (e: MouseEvent): void => {
    if (this.mouseDown) this.feed(this.mouse, e.clientX, e.clientY);
  };
  private onMouseUp = (e: MouseEvent): void => {
    if (!this.mouseDown || e.button !== 0) return;
    this.mouseDown = false;
    if (!this.mouse.moved && this.enabled && e.target === this.el) this.h.tap();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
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
