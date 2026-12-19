// Test and capture hooks, only active with ?debug in the address. Nothing here runs for players.
//
//   __jf.game            the Game instance (state, world, view, stage ...)
//   __jf.bot(opts)       attach an autopilot that plays through real key events
//   __jf.manual(true)    stop the clock; then __jf.tick(1/60) advances exactly one frame
//   __jf.fps()           frames per second measured by the stage

import * as THREE from 'three';
import type { Game } from './main';
import { ROW_CSS, ROW_Y } from './config';
import { RAIL_X } from './render/heights';
import { BOT_STRICT, Bot, BotOpts } from './sim/bot';
import { Course } from './sim/generator';

const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
const SWIPE = [[-1, 0], [1, 0], [0, -1], [0, 1]];
let touchId = 1;

/** A finger swipe on the canvas, as the browser would deliver it (start, two moves, end). */
function swipe(dir: number): void {
  const el = document.getElementById('game');
  if (!el || typeof Touch === 'undefined') return;
  const id = touchId++;
  const x0 = window.innerWidth * 0.5, y0 = window.innerHeight * 0.62;
  const fire = (type: string, x: number, y: number): void => {
    const t = new Touch({ identifier: id, target: el, clientX: x, clientY: y, pageX: x, pageY: y });
    const list = type === 'touchend' ? [] : [t];
    el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: [t] }));
  };
  const [dx, dy] = SWIPE[dir];
  fire('touchstart', x0, y0);
  fire('touchmove', x0 + dx * 14, y0 + dy * 14);
  fire('touchmove', x0 + dx * 34, y0 + dy * 34);
  fire('touchend', x0 + dx * 40, y0 + dy * 40);
}

export function installDebug(game: Game): void {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(window.location.search);
  } catch {
    return;
  }
  if (!params.has('debug')) return;

  let bot: Bot | null = null;
  let cueWas: [THREE.Object3D, boolean][] | null = null;
  const api = {
    game,
    /**
     * Attach (or with null, detach) the autopilot. `via`: true = real keyboard events, 'touch' = real
     * touch swipes on the canvas, false = straight into the simulation.
     */
    bot(opts: Partial<BotOpts> | null, via: boolean | 'touch' = true, lateDodge = 0): void {
      if (!opts) {
        bot = null;
        game.beforeStep = null;
        return;
      }
      bot = new Bot(game.world, { ...BOT_STRICT, ...opts });
      bot.lateDodge = lateDodge;
      if (via === 'touch') {
        bot.act = (dir: number) => swipe(dir);
      } else if (via) {
        bot.act = (dir: number) => {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: KEYS[dir], key: KEYS[dir], bubbles: true }));
        };
      }
      let lastSeedTime = -1;
      game.beforeStep = () => {
        if (!bot) return;
        // a new run resets the world clock: forget the old plan
        if (game.world.time < lastSeedTime) bot.reset();
        lastSeedTime = game.world.time;
        bot.update();
      };
    },
    manual(on: boolean): void {
      game.manual = on;
    },
    tick(dt = 1 / 60, n = 1): void {
      for (let i = 0; i < n; i++) game.tick(dt);
    },
    /** Build courses from only these patterns (null = normal). */
    only(names: string[] | null): void {
      Course.debugOnly = names;
    },
    seed(s: number | null): void {
      game.forcedSeed = s;
    },
    fps(): number {
      return game.stage.fps;
    },
    quality(level: number, auto = false): void {
      game.stage.autoQuality = auto;
      game.stage.setQuality(level);
    },
    /**
     * Screen rectangles in CSS pixels {x0, y0, x1, y1}: Aryan (whole body and the face cutout), the
     * player, the obstacles in the next 70 m, and on the start screen the title and score boxes.
     */
    layout(): Record<string, unknown> {
      const cam = game.stage.camera, v = game.view, w = game.world;
      const W = window.innerWidth, H = window.innerHeight;
      const box = new THREE.Box3(), p = new THREE.Vector3();
      const fromBox = (b: THREE.Box3) => {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (let i = 0; i < 8; i++) {
          p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(cam);
          const sx = (p.x * 0.5 + 0.5) * W, sy = (-p.y * 0.5 + 0.5) * H;
          x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
        }
        return { x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1) };
      };
      const of = (o: THREE.Object3D) => { o.updateWorldMatrix(true, true); box.setFromObject(o, true); return fromBox(box); };
      const head = v.chaser.head!;
      head.updateWorldMatrix(true, false);
      const hp = head.getWorldPosition(new THREE.Vector3()), hs = head.getWorldScale(new THREE.Vector3());
      // the cutout is a sprite (faces the camera): its size in world units is its scale
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      const cy = 0.5 - head.center.y;
      box.makeEmpty();
      for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
        box.expandByPoint(hp.clone().addScaledVector(right, a * hs.x).addScaledVector(up, (b + cy) * hs.y));
      }
      const headRect = fromBox(box);
      const obs = [];
      for (const o of w.obs) {
        const z = -(o.d - w.dist);
        if (z > 0 || z < -70) continue;
        box.min.set(o.cx - o.hx, Math.max(o.cy - o.hy, -4), z - o.hz);
        box.max.set(o.cx + o.hx, Math.min(o.cy + o.hy, 5), z + o.hz);
        obs.push({ kind: o.kind, z: Math.round(z), ...fromBox(box) });
      }
      const el = (id: string) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return { x0: Math.round(r.left), y0: Math.round(r.top), x1: Math.round(r.right), y1: Math.round(r.bottom) }; };
      return {
        W, H, state: game.state, chaserVisible: v.chaser.root.visible && head.visible, chaser: of(v.chaser.root), head: headRect,
        player: of(v.player.root), obs, title: el('title'), bests: el('bests'), menuBottom: el('menu-bottom'), hud: el('hud-center'),
        gap: +w.chaserGap.toFixed(2), close: w.chaserClose,
      };
    },
    info(): Record<string, unknown> {
      const w = game.world;
      const r = game.stage.renderer.info;
      return {
        state: game.state, mode: game.mode, seed: game.seed, dateKey: game.dateKey,
        score: Math.floor(w.score), coins: w.coinCount, mult: w.mult, dist: Math.floor(w.dist), speed: +w.speed.toFixed(1),
        lane: w.lane, row: w.row, alive: w.alive, near: w.nearCount, stumbles: w.stumbleCount, smashed: w.smashCount,
        boostT: +w.boostT.toFixed(2), shield: w.shield, chaserClose: w.chaserClose, closeT: +w.closeT.toFixed(2),
        beatAryan: w.beatAryan, obs: w.obs.length, coinsLive: w.coins.length,
        fps: +game.stage.fps.toFixed(1), quality: game.stage.qLevel, calls: r.render.calls, tris: r.render.triangles,
        sfx: game.audio.sfxCount, audio: game.audio.ready, muted: game.audio.muted,
        wallBumps: w.wallBumps, caughtReason: w.caughtReason, time: +w.time.toFixed(3), mercyT: +w.mercyT.toFixed(2),
        px: +w.px.toFixed(3), py: +w.py.toFixed(3), pilotOffsetX: +game.view.pilotOffsetX.toFixed(3),
        swipes: game.input.swipes, ring: game.view.ring.shown, marks: game.view.marks.count,
        challenge: game.challenge, rival: game.rival, aryanBest: w.aryanBest,
        // what a wall bump looks and sounds like: live sparks and dust, how hard the camera is shaking
        sparks: game.view.sparks.active, dust: game.view.smoke.active,
        shake: +(game.view as unknown as { trauma: number }).trauma.toFixed(3),
        camX: +game.stage.camera.position.x.toFixed(3),
        gate: game.view.gateLabel, gateAhead: w.gateD >= 0 ? +(w.gateD - w.dist).toFixed(1) : -1,
      };
    },
    /**
     * The height cues drawn this frame, in CSS pixels: every obstacle frame (which height, where on screen),
     * the ring around the pilot and the three rails. Tests read the screenshot at these places.
     */
    heights(): Record<string, unknown> {
      const cam = game.stage.camera, v = game.view;
      const W = window.innerWidth, H = window.innerHeight;
      const p = new THREE.Vector3();
      const at = (x: number, y: number, z: number): { x: number; y: number } => {
        p.set(x, y, z).project(cam);
        return { x: +((p.x * 0.5 + 0.5) * W).toFixed(1), y: +((-p.y * 0.5 + 0.5) * H).toFixed(1) };
      };
      v.marks.record = true;
      const d = v.marks.drawn;
      const marks = [];
      for (let i = 0; i + 7 < d.length; i += 8) {
        const [x, y, z, hw, hh, row, k, rot] = d.slice(i, i + 8);
        const a = at(x - hw, y + hh, z), b = at(x + hw, y - hh, z);
        marks.push({ row, z: +z.toFixed(1), strength: +k.toFixed(2), rot: +rot.toFixed(3), x0: a.x, y0: a.y, x1: b.x, y1: b.y, wx: +x.toFixed(2), wy: +y.toFixed(2), hw: +hw.toFixed(2), hh: +hh.toFixed(2) });
      }
      const rp = v.ring.mesh.position;
      const c = at(rp.x, rp.y, rp.z), e = at(rp.x + 0.627, rp.y, rp.z);
      // points along each rail (both sides), from near to far
      const rails = [0, 1, 2].map((row) => ({
        row,
        pts: [-5, -7, -9, -12, -15, -19, -24, -30, -38, -48].flatMap((z) => [at(-RAIL_X, ROW_Y[row], z), at(RAIL_X, ROW_Y[row], z)]),
      }));
      const sv = v as unknown as { sight: THREE.Mesh; sightX: THREE.Mesh };
      const sm = sv.sight.material as THREE.MeshBasicMaterial, sp = sv.sight.position;
      const sc = at(sp.x, sp.y, sp.z), se = at(sp.x + 0.875 * sv.sight.scale.x, sp.y, sp.z);
      return {
        W, H, row: game.world.row, lane: game.world.lane, colors: ROW_CSS,
        ring: { visible: v.ring.mesh.visible, color: v.ring.shown, x: c.x, y: c.y, r: +(e.x - c.x).toFixed(1) },
        sight: {
          visible: sv.sight.visible, color: '#' + sm.color.getHexString(THREE.SRGBColorSpace), opacity: +sm.opacity.toFixed(2),
          blocked: sv.sightX.visible, cross: '#' + (sv.sightX.material as THREE.MeshBasicMaterial).color.getHexString(THREE.SRGBColorSpace),
          x: sc.x, y: sc.y, half: +(se.x - sc.x).toFixed(1), z: +sp.z.toFixed(1),
        },
        marks, rails, recording: true,
      };
    },
    /**
     * Tests: draw the same frame again with the height cues hidden (all of them, or one kind), then with
     * `on` put them back. Comparing the two pictures shows exactly what a cue adds to the screen.
     */
    cues(on: boolean, only?: 'marks' | 'rails' | 'ring' | 'sight'): void {
      const v = game.view;
      const sv = v as unknown as { sight: THREE.Mesh; sightX: THREE.Mesh };
      if (!on) {
        const all: Record<string, THREE.Object3D[]> = { marks: [v.marks.mesh], rails: [v.rails.mesh], ring: [v.ring.mesh], sight: [sv.sight, sv.sightX] };
        const list = only ? all[only] : Object.values(all).flat();
        if (!cueWas) cueWas = list.map((m) => [m, m.visible] as [THREE.Object3D, boolean]);
        for (const m of list) m.visible = false;
      } else if (cueWas) {
        for (const [m, vis] of cueWas) m.visible = vis;
        cueWas = null;
      }
      game.stage.render();
    },
  };
  (window as unknown as { __jf: typeof api }).__jf = api;

  if (params.has('fps')) {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99;font:700 12px monospace;color:#fff;background:rgba(0,0,0,.6);padding:4px 7px;border-radius:6px;pointer-events:none';
    document.body.appendChild(el);
    window.setInterval(() => {
      const r = game.stage.renderer.info.render;
      el.textContent = `${game.stage.fps.toFixed(0)} fps · q${game.stage.qLevel} · ${r.calls} calls · ${(r.triangles / 1000).toFixed(1)}k tris`;
    }, 500);
  }
}
