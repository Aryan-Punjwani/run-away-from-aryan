// Renderer, camera, lights, fog, shared materials and adaptive quality.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const FOG_COLOR = 0xf7a676; // must match the sky at the horizon
export const HAZE_COLOR = 0x6b4a8a; // dusk haze the city sinks into
export const FOG_DENSITY = 0.0062;

// Obstacles dissolve (dithered) once they are between the player and the camera, so nothing
// ever blocks the view after it has passed you.
export const FADE_NEAR = 2.6;
export const FADE_FAR = 6.3;

const DITHER_GLSL = `
float jfDither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

/** Patch a built-in material so it dithers away close to the camera. */
export function addNearFade<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + DITHER_GLSL)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        #ifdef USE_FOG
          if (vFogDepth < ${FADE_FAR.toFixed(2)}) {
            float jfA = smoothstep(${FADE_NEAR.toFixed(2)}, ${FADE_FAR.toFixed(2)}, vFogDepth);
            if (jfA <= jfDither(gl_FragCoord.xy)) discard;
          }
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => 'jf-nearfade';
  return mat;
}

export interface Mats {
  lit: THREE.MeshLambertMaterial; // obstacles (vertex colours, flat shaded, near fade)
  glow: THREE.MeshBasicMaterial; // unlit emissive parts of obstacles (near fade)
  char: THREE.MeshLambertMaterial; // player + chaser (no fade)
  charGlow: THREE.MeshBasicMaterial;
}

export const QUALITY_STEPS = [1, 0.85, 0.7, 0.58, 0.5];

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  mats: Mats;
  sunDir = new THREE.Vector3(-0.34, 0.26, -0.9).normalize(); // direction TOWARDS the sun
  width = 1;
  height = 1;
  portrait = true;

  // adaptive quality
  maxDpr = 2;
  qLevel = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private lowStreak = 0;
  private highStreak = 0;
  private qCooldown = 3;
  private upgrades = 0;
  private fpsBeforeDrop = 0; // frame rate that triggered the last quality drop (0 = nothing to judge)
  private levelBeforeDrop = 0;
  fps = 60;
  effects = 1; // 1 = all effects, lower = fewer particles / clouds
  onQuality: ((level: number) => void) | null = null;
  autoQuality = true;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(FOG_COLOR, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.sortObjects = true;
    this.renderer.info.autoReset = true;

    this.scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
    this.scene.matrixWorldAutoUpdate = false; // see updateVisible()

    this.camera = new THREE.PerspectiveCamera(66, 1, 0.25, 1400);
    this.camera.rotation.order = 'YXZ';

    // Golden-hour rig: warm low sun ahead-left, cool sky fill, lavender bounce from behind the camera
    const hemi = new THREE.HemisphereLight(0xffd9c2, 0x5a3f8c, 1.15);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffb070, 2.3);
    sun.position.copy(this.sunDir).multiplyScalar(100);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xcdbcff, 1.05);
    fill.position.set(0.25, 0.35, 1).multiplyScalar(100);
    this.scene.add(fill);

    this.mats = {
      lit: addNearFade(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })),
      glow: addNearFade(new THREE.MeshBasicMaterial({ vertexColors: true })),
      char: new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      charGlow: new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }),
    };

    this.resize();
  }

  get dpr(): number {
    return Math.min(window.devicePixelRatio || 1, this.maxDpr) * QUALITY_STEPS[this.qLevel];
  }

  resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.width = w;
    this.height = h;
    this.portrait = h >= w;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    if (!this.camera.view) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Base vertical FOV: wide in portrait so all three lanes read, tighter on wide screens. */
  baseFov(): number {
    const a = this.width / this.height;
    if (a < 0.75) return 56;
    if (a > 1.4) return 46;
    return 56 - ((a - 0.75) / 0.65) * 10;
  }

  setQuality(level: number): void {
    level = Math.max(0, Math.min(QUALITY_STEPS.length - 1, level));
    if (level === this.qLevel) return;
    this.qLevel = level;
    this.effects = level >= 3 ? 0.45 : level >= 2 ? 0.7 : 1;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);
    if (this.onQuality) this.onQuality(level);
  }

  /**
   * Feed real frame times. Drops resolution when the device can't hold ~60 fps, but only keeps a
   * drop that actually bought frames. If lowering resolution changes nothing, the limit is not the
   * graphics chip (iPhone Low Power Mode caps every page at 30 fps, for one), and a blurrier
   * picture would be all loss: put the resolution back and stop adjusting.
   */
  trackFrame(dtReal: number, active: boolean): void {
    if (!active || dtReal <= 0 || dtReal > 0.25) return;
    this.fpsAcc += dtReal;
    this.fpsFrames++;
    if (this.fpsAcc < 1) return;
    this.fps = this.fpsFrames / this.fpsAcc;
    this.fpsAcc = 0;
    this.fpsFrames = 0;
    if (!this.autoQuality) return;
    if (this.qCooldown > 0) {
      this.qCooldown--;
      return;
    }
    if (this.fpsBeforeDrop > 0) {
      const gained = this.fps > this.fpsBeforeDrop * 1.12;
      this.fpsBeforeDrop = 0;
      if (!gained) {
        this.setQuality(this.levelBeforeDrop);
        this.autoQuality = false;
        return;
      }
    }
    if (this.fps < 51) {
      this.lowStreak++;
      this.highStreak = 0;
      if (this.lowStreak >= 2 && this.qLevel < QUALITY_STEPS.length - 1) {
        this.fpsBeforeDrop = this.fps;
        this.levelBeforeDrop = this.qLevel;
        this.setQuality(this.qLevel + (this.fps < 38 ? 2 : 1));
        this.lowStreak = 0;
        this.qCooldown = 2;
      }
    } else {
      this.lowStreak = 0;
      if (this.fps > 58.5) this.highStreak++;
      else this.highStreak = 0;
      // cautiously claw quality back, at most twice per session
      if (this.highStreak >= 20 && this.qLevel > 0 && this.upgrades < 2) {
        this.setQuality(this.qLevel - 1);
        this.upgrades++;
        this.highStreak = 0;
        this.qCooldown = 4;
      }
    }
  }

  render(): void {
    updateVisible(this.scene, false);
    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * Three's own scene update recomputes every object's matrices each frame, including the few
 * hundred pooled obstacle parts that are parked and hidden. This walks only what is visible.
 */
function updateVisible(o: THREE.Object3D, force: boolean): void {
  if (o.visible === false) return;
  if (o.matrixAutoUpdate) o.updateMatrix();
  if (o.matrixWorldNeedsUpdate || force) {
    if (o.parent === null) o.matrixWorld.copy(o.matrix);
    else o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
    o.matrixWorldNeedsUpdate = false;
    force = true;
  }
  const c = o.children;
  for (let i = 0, l = c.length; i < l; i++) updateVisible(c[i], force);
}

// ---------------------------------------------------------------- small geometry toolkit

const _col = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export interface PartOpts {
  x?: number; y?: number; z?: number;
  rx?: number; ry?: number; rz?: number;
  sx?: number; sy?: number; sz?: number;
}

/** Bake a transform and a flat colour into a geometry (non-indexed, ready to merge). */
export function part(g: THREE.BufferGeometry, hex: number, o: PartOpts = {}): THREE.BufferGeometry {
  let geo = g.index ? g.toNonIndexed() : g;
  if (geo === g) geo = g.clone();
  _e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
  _q.setFromEuler(_e);
  _p.set(o.x ?? 0, o.y ?? 0, o.z ?? 0);
  _s.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  _m.compose(_p, _q, _s);
  geo.applyMatrix4(_m);
  geo.deleteAttribute('uv');
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  _col.set(hex);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = _col.r;
    arr[i * 3 + 1] = _col.g;
    arr[i * 3 + 2] = _col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (g.index) g.dispose();
  return geo;
}

export function box(w: number, h: number, d: number, hex: number, o: PartOpts = {}): THREE.BufferGeometry {
  return part(new THREE.BoxGeometry(w, h, d), hex, o);
}
export function cyl(rTop: number, rBot: number, h: number, seg: number, hex: number, o: PartOpts = {}): THREE.BufferGeometry {
  return part(new THREE.CylinderGeometry(rTop, rBot, h, seg), hex, o);
}
export function ball(r: number, detail: number, hex: number, o: PartOpts = {}): THREE.BufferGeometry {
  return part(new THREE.IcosahedronGeometry(r, detail), hex, o);
}
export function cone(r: number, h: number, seg: number, hex: number, o: PartOpts = {}): THREE.BufferGeometry {
  return part(new THREE.ConeGeometry(r, h, seg), hex, o);
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Vertical colour gradient baked into vertex colours (y from yMin..yMax). */
export function gradeY(g: THREE.BufferGeometry, bottomHex: number, topHex: number, yMin: number, yMax: number, amount = 1): void {
  const pos = g.attributes.position;
  const col = g.attributes.color as THREE.BufferAttribute;
  const a = new THREE.Color(bottomHex), b = new THREE.Color(topHex), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    let t = (pos.getY(i) - yMin) / (yMax - yMin);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    c.copy(a).lerp(b, t);
    col.setXYZ(
      i,
      col.getX(i) * (1 - amount) + col.getX(i) * c.r * amount,
      col.getY(i) * (1 - amount) + col.getY(i) * c.g * amount,
      col.getZ(i) * (1 - amount) + col.getZ(i) * c.b * amount,
    );
  }
}

/** A soft round sprite texture drawn on a canvas. */
export function softDotTexture(size = 64, inner = 0.0, hardness = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(size / 2, size / 2, size * 0.5 * inner, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35 * hardness + (1 - hardness) * 0.1, 'rgba(255,255,255,0.75)');
  grd.addColorStop(0.7, 'rgba(255,255,255,0.22)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
