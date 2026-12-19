// The three heights, made readable at a glance. One colour per height (config.ROW_COLORS), used by:
//   - HeightMarks: a glowing frame on every obstacle, one per height it blocks (two heights = two colours)
//   - Rails: three faint lines per side running into the distance at the three heights
//   - PlayerRing: a ring around the pilot in the colour of the height they are on
// (plus the altimeter in the HUD and the sight bracket, which use the same colours).

import * as THREE from 'three';
import { ROW_COLORS, ROW_Y } from '../config';
import { K, Ob } from '../sim/types';

/** sRGB components of a hex colour, as the screen shows them (these shaders write display colours directly). */
function rgb(hex: number): [number, number, number] {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}
const ROW_RGB = [rgb(ROW_COLORS[0]), rgb(ROW_COLORS[1]), rgb(ROW_COLORS[2])];
const INK = '0.105, 0.082, 0.188'; // --ink

const BAND = 1; // half height of a row band: rows are 2 m apart
const TOP = ROW_Y[2] + BAND; // the flyable corridor is y -3 .. +3
const BOTTOM = ROW_Y[0] - BAND;

// ------------------------------------------------------------------ obstacle frames
const MARK_CAP = 128;
const MARK_MARGIN = 0.42; // the quad is larger than the frame, for its glow
/** Frames appear this far ahead (metres)... */
const MARK_FAR = 168;
/** ...and are at full strength from here. */
const MARK_FULL = 112;

const MVERT = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iBox;   // half width, half height, rotation, strength
attribute vec3 iCol;
varying vec2 vP;
varying vec2 vHalf;
varying vec3 vCol;
varying float vA;
void main() {
  float c = cos(iBox.z), s = sin(iBox.z);
  vec2 l = position.xy * 2.0 * (iBox.xy + ${MARK_MARGIN.toFixed(2)});
  vP = l;
  vHalf = iBox.xy;
  vCol = iCol;
  vA = iBox.w;
  vec4 mv = viewMatrix * vec4(iPos + vec3(c * l.x - s * l.y, s * l.x + c * l.y, 0.0), 1.0);
  gl_Position = projectionMatrix * mv;
  // Depth of a point a little closer to the camera: the frame lies on the obstacle's front face,
  // and the model (which is a touch bigger than its hitbox) must not swallow it.
  vec4 closer = mv;
  closer.z = min(mv.z + 1.6, -0.3);
  vec4 cn = projectionMatrix * closer;
  gl_Position.z = cn.z / cn.w * gl_Position.w;
}`;

const MFRAG = /* glsl */ `
varying vec2 vP;
varying vec2 vHalf;
varying vec3 vCol;
varying float vA;
float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  float r = min(0.2, min(vHalf.x, vHalf.y) * 0.7);
  float d = sdBox(vP, vHalf, r);
  float px = max(fwidth(d), 0.0005);             // metres per pixel at this fragment
  float ad = abs(d);
  float t = max(0.05, 1.15 * px);                // half thickness of the line: never under ~2.3 px
  float core = 1.0 - smoothstep(t - 0.6 * px, t + 0.6 * px, ad);
  float ink = (1.0 - smoothstep(t + 0.8 * px, t + 2.4 * px, ad)) * 0.62;   // dark rim: keeps it readable on the bright sky
  float inside = 1.0 - smoothstep(-px, px, d);
  // the face is tinted too, more strongly when the frame is only a few pixels across
  float tiny = clamp(px * 9.0, 0.0, 1.0);
  float fill = inside * mix(0.13, 0.4, tiny);
  float glow = exp(-max(ad - t, 0.0) / 0.12) * 0.42 + exp(-max(ad - t, 0.0) / 0.035) * 0.3;
  vec3 col = vCol * fill;
  float a = fill;
  col = vec3(${INK}) * ink + col * (1.0 - ink);
  a = ink + a * (1.0 - ink);
  col = vCol * core + col * (1.0 - core);
  a = core + a * (1.0 - core);
  col += vCol * glow * (1.0 - core);
  if (a * vA < 0.003 && glow * vA < 0.003) discard;
  gl_FragColor = vec4(col * vA, a * vA);
}`;

export class HeightMarks {
  mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private iPos = new Float32Array(MARK_CAP * 3);
  private iBox = new Float32Array(MARK_CAP * 4);
  private iCol = new Float32Array(MARK_CAP * 3);
  // Frames are collected here first, then handed to the GPU farthest first (see flush).
  private sPos = new Float32Array(MARK_CAP * 3);
  private sBox = new Float32Array(MARK_CAP * 4);
  private sRow = new Uint8Array(MARK_CAP);
  private order = new Uint16Array(MARK_CAP);
  private aPos: THREE.InstancedBufferAttribute;
  private aBox: THREE.InstancedBufferAttribute;
  private aCol: THREE.InstancedBufferAttribute;
  private n = 0;
  /** For tests: the frames drawn this frame, as [x, y, z, halfW, halfH, row, strength, rotation] per frame. */
  readonly drawn: number[] = [];
  /** Tests switch this on; it costs nothing when off. */
  record = false;

  constructor() {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    this.aPos = new THREE.InstancedBufferAttribute(this.iPos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aBox = new THREE.InstancedBufferAttribute(this.iBox, 4).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(this.iCol, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.aPos);
    geo.setAttribute('iBox', this.aBox);
    geo.setAttribute('iCol', this.aCol);
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      vertexShader: MVERT,
      fragmentShader: MFRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 14;
  }

  private push(x: number, y: number, z: number, hw: number, hh: number, rot: number, row: number, strength: number): void {
    if (this.n >= MARK_CAP || strength <= 0.01) return;
    const i = this.n++;
    this.sPos[i * 3] = x; this.sPos[i * 3 + 1] = y; this.sPos[i * 3 + 2] = z;
    this.sBox[i * 4] = hw; this.sBox[i * 4 + 1] = hh; this.sBox[i * 4 + 2] = rot; this.sBox[i * 4 + 3] = strength;
    this.sRow[i] = row;
    if (this.record) this.drawn.push(x, y, z, hw, hh, row, strength, rot);
  }

  /**
   * Hands the collected frames to the GPU, farthest first. They are see-through and drawn in this order, so
   * the frame of a nearer obstacle always lies on top of the frames of the rows behind it: looking through a
   * gap at the next row, the near frame keeps its own colour and the far ones show inside it.
   */
  private flush(): void {
    const n = this.n, ord = this.order, sp = this.sPos;
    // obstacles arrive roughly nearest first: start from the reverse, then a short insertion sort (no garbage)
    for (let i = 0; i < n; i++) ord[i] = n - 1 - i;
    for (let i = 1; i < n; i++) {
      const k = ord[i], z = sp[k * 3 + 2];
      let j = i - 1;
      while (j >= 0 && sp[ord[j] * 3 + 2] > z) { ord[j + 1] = ord[j]; j--; }
      ord[j + 1] = k;
    }
    for (let i = 0; i < n; i++) {
      const k = ord[i];
      this.iPos[i * 3] = sp[k * 3]; this.iPos[i * 3 + 1] = sp[k * 3 + 1]; this.iPos[i * 3 + 2] = sp[k * 3 + 2];
      this.iBox[i * 4] = this.sBox[k * 4]; this.iBox[i * 4 + 1] = this.sBox[k * 4 + 1]; this.iBox[i * 4 + 2] = this.sBox[k * 4 + 2]; this.iBox[i * 4 + 3] = this.sBox[k * 4 + 3];
      const c = ROW_RGB[this.sRow[k]];
      this.iCol[i * 3] = c[0]; this.iCol[i * 3 + 1] = c[1]; this.iCol[i * 3 + 2] = c[2];
    }
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) {
      this.aPos.needsUpdate = true;
      this.aBox.needsUpdate = true;
      this.aCol.needsUpdate = true;
    }
  }

  /**
   * One frame per height an upright box blocks. `y0..y1` is the part of the hitbox inside the corridor.
   * A sliver poking into the next height (under 0.3 m) does not get that height's colour.
   */
  private bands(x: number, z: number, hw: number, y0: number, y1: number, strength: number): void {
    if (y0 < BOTTOM) y0 = BOTTOM;
    if (y1 > TOP) y1 = TOP;
    const h = y1 - y0;
    if (h <= 0.05) return;
    const need = Math.min(0.3, h * 0.45);
    let a = -1, b = -1;
    for (let r = 0; r < 3; r++) {
      const lo = Math.max(y0, ROW_Y[r] - BAND), hi = Math.min(y1, ROW_Y[r] + BAND);
      if (hi - lo >= need) {
        if (a < 0) a = r;
        b = r;
      }
    }
    if (a < 0) return;
    const pad = 0.1, gap = 0.045;
    for (let r = a; r <= b; r++) {
      const lo = r === a ? y0 - pad : ROW_Y[r] - BAND + gap;
      const hi = r === b ? y1 + pad : ROW_Y[r] + BAND - gap;
      this.push(x, (lo + hi) / 2, z, hw + pad, (hi - lo) / 2, 0, r, strength);
    }
  }

  update(obs: readonly Ob[], dist: number, show: number): void {
    this.n = 0;
    if (this.record) this.drawn.length = 0;
    if (show > 0.01) {
      for (let i = 0; i < obs.length; i++) {
        const o = obs[i];
        if (o.view < 0 || o.smashed) continue;
        const toGo = o.d - dist;
        const zf = -toGo + o.hz; // world z of the front face (the side you see coming)
        if (toGo > MARK_FAR || zf > 2.6) continue;
        // fades in far ahead, and out again once the obstacle is level with you
        let k = toGo > MARK_FULL ? (MARK_FAR - toGo) / (MARK_FAR - MARK_FULL) : 1;
        if (zf > 0.2) k *= Math.max(0, 1 - (zf - 0.2) / 2.4);
        k *= show;
        if (o.kind === K.Storm) {
          // lightning: the lane is marked from the warning on (all three heights)
          if (o.warn <= 0) continue;
          k *= o.live ? 1 : 0.45 + 0.55 * o.warn;
        }
        this.bands(o.cx, zf, o.hx, o.cy - o.hy, o.cy + o.hy, k);
        if (o.kind === K.Crane) {
          // the cable sweeps the height above the crate: a thin mark along it, from the crate up to the top of the corridor
          const px = o.x, py = o.y + o.amp; // pivot
          const ax = o.cx, ay = o.cy + o.hy; // top of the crate
          const yA = Math.max(ay, ROW_Y[2] - BAND + 0.045);
          if (py > TOP && yA < TOP) {
            const xa = ax + ((px - ax) * (yA - ay)) / (py - ay);
            const xb = ax + ((px - ax) * (TOP - ay)) / (py - ay);
            const len = Math.hypot(xb - xa, TOP - yA);
            this.push((xa + xb) / 2, (yA + TOP) / 2, zf, 0.3, len / 2, -Math.atan2(xb - xa, TOP - yA), 2, k);
          }
        }
      }
    }
    this.flush();
  }

  get count(): number {
    return this.n;
  }

  /** One far-away frame, so the shader is built and drawn once before the first run (see View.prewarm). */
  warm(): void {
    this.n = 0;
    this.push(0, 0, -60, 0.8, 0.8, 0, 1, 0.02);
    this.flush();
  }
}

// ------------------------------------------------------------------ altitude rails
/** The rails run along the edges of the flight corridor (the wall you bump into), at the three heights. */
export const RAIL_X = 3.36;
const RAIL_Z = [8, 5, 2, -2, -7, -13, -21, -31, -44, -62, -86, -118, -160, -215, -290];
const DASH = 8; // metres per dash + gap

const RVERT = /* glsl */ `
attribute float aSide;
attribute vec3 aCol;
attribute float aWall;
uniform float uScroll;
uniform vec2 uFlash;
varying float vV;
varying vec3 vCol;
varying float vDepth;
varying float vW;
varying float vFlash;
void main() {
  vec4 mv0 = viewMatrix * vec4(position, 1.0);
  float depth = -mv0.z;
  // at least ~2 px thick however far away, so the lines carry to the horizon
  float hw = max(0.05, 0.0019 * depth);
  vV = aSide;
  vCol = aCol;
  vDepth = depth;
  vW = uScroll - position.z;
  vFlash = aWall < 0.0 ? uFlash.x : uFlash.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(position.x, position.y + aSide * hw, position.z, 1.0);
}`;

const RFRAG = /* glsl */ `
uniform float uAlpha;
varying float vV;
varying vec3 vCol;
varying float vDepth;
varying float vW;
varying float vFlash;
void main() {
  float v = abs(vV);
  float core = 1.0 - smoothstep(0.28, 0.62, v);
  float soft = (1.0 - v) * (1.0 - v);
  // long dashes streaming past; they melt into a plain line in the distance
  float ph = abs(fract(vW / ${DASH.toFixed(1)}) - 0.5);
  float dash = smoothstep(0.1, 0.16, ph);
  float nearK = 1.0 - smoothstep(30.0, 110.0, vDepth);
  float on = mix(0.72, 0.42 + 0.58 * dash, nearK);
  float fade = smoothstep(2.5, 9.0, vDepth) * (1.0 - smoothstep(150.0, 285.0, vDepth));
  float a = (core * 0.78 + soft * 0.22) * on * fade * uAlpha;
  float fl = vFlash * (1.0 - smoothstep(4.0, 46.0, vDepth));
  a = min(1.0, a * (1.0 + fl * 2.2) + fl * soft * 0.5);
  if (a < 0.004) discard;
  vec3 col = mix(vCol, vec3(1.0), fl * 0.55);
  // a little extra light on top of the line itself, so it glows on the dark city
  gl_FragColor = vec4(col * a + vCol * soft * 0.1 * on * fade * uAlpha, a);
}`;

export class Rails {
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private flashL = 0;
  private flashR = 0;

  constructor() {
    const pos: number[] = [], side: number[] = [], col: number[] = [], wall: number[] = [], idx: number[] = [];
    let v = 0;
    for (let w = -1; w <= 1; w += 2) {
      for (let r = 0; r < 3; r++) {
        const c = ROW_RGB[r];
        for (let i = 0; i < RAIL_Z.length; i++) {
          for (let s = -1; s <= 1; s += 2) {
            pos.push(w * RAIL_X, ROW_Y[r], RAIL_Z[i]);
            side.push(s);
            col.push(c[0], c[1], c[2]);
            wall.push(w);
          }
          if (i > 0) {
            const a = v + (i - 1) * 2;
            idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
        v += RAIL_Z.length * 2;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
    geo.setAttribute('aCol', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aWall', new THREE.Float32BufferAttribute(wall, 1));
    geo.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: RVERT,
      fragmentShader: RFRAG,
      uniforms: { uScroll: { value: 0 }, uAlpha: { value: 0 }, uFlash: { value: new THREE.Vector2(0, 0) } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 13;
  }

  /** The rails on one side light up for a moment: you just hit that wall. */
  flash(side: number): void {
    if (side < 0) this.flashL = 1;
    else this.flashR = 1;
  }

  update(dist: number, strength: number, rdt: number): void {
    this.flashL = Math.max(0, this.flashL - rdt * 3.2);
    this.flashR = Math.max(0, this.flashR - rdt * 3.2);
    this.mesh.visible = strength > 0.01;
    const u = this.mat.uniforms;
    u.uScroll.value = dist % DASH;
    u.uAlpha.value = 0.62 * strength;
    (u.uFlash.value as THREE.Vector2).set(this.flashL * this.flashL, this.flashR * this.flashR);
  }
}

// ------------------------------------------------------------------ the ring around the pilot
const PVERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy * 2.0;   // -1 .. 1
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const PFRAG = /* glsl */ `
uniform vec3 uCol;
uniform float uAlpha;
uniform float uPulse;
varying vec2 vP;
void main() {
  float d = length(vP);
  float px = max(fwidth(d), 0.0005);
  float R = 0.66;
  float t = max(0.03, 1.05 * px);
  float ad = abs(d - R);
  float core = 1.0 - smoothstep(t - 0.6 * px, t + 0.6 * px, ad);
  float ink = (1.0 - smoothstep(t + 0.8 * px, t + 2.6 * px, ad)) * 0.6;
  float glow = exp(-max(ad - t, 0.0) / 0.06) * (0.3 + 0.4 * uPulse);
  float halo = (1.0 - smoothstep(0.0, R, d)) * 0.08;        // a faint wash of the colour behind the pilot
  vec3 col = uCol * halo;
  float a = halo;
  col = vec3(${INK}) * ink + col * (1.0 - ink);
  a = ink + a * (1.0 - ink);
  col = uCol * core + col * (1.0 - core);
  a = core + a * (1.0 - core);
  col += uCol * glow * (1.0 - core);
  float edge = 1.0 - smoothstep(0.9, 1.0, d);
  gl_FragColor = vec4(col * uAlpha * edge, a * uAlpha * edge);
}`;

const _c = new THREE.Color();
const RING_SIZE = 1.9; // the quad; the ring itself has a radius of 0.66 of half of this (~0.63 m)

export class PlayerRing {
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private col = [ROW_RGB[1][0], ROW_RGB[1][1], ROW_RGB[1][2]];
  private alpha = 0;
  private pulse = 0;
  private lastRow = -1;
  /** For tests: the colour shown right now, as 0xRRGGBB. */
  shown = 0;

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PVERT,
      fragmentShader: PFRAG,
      uniforms: { uCol: { value: new THREE.Vector3(1, 1, 1) }, uAlpha: { value: 0 }, uPulse: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mat);
    this.mesh.scale.setScalar(RING_SIZE);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 16;
    this.mesh.visible = false;
  }

  /** `row` is the height the pilot is on (or heading for); the ring takes its colour within a few frames. */
  update(x: number, y: number, z: number, row: number, show: number, camera: THREE.Camera, rdt: number): void {
    const k = 1 - Math.exp(-rdt * 26);
    const t = ROW_RGB[row];
    for (let i = 0; i < 3; i++) this.col[i] += (t[i] - this.col[i]) * k;
    if (row !== this.lastRow) {
      if (this.lastRow >= 0) this.pulse = 1; // a small flare when the height changes
      this.lastRow = row;
    }
    this.pulse = Math.max(0, this.pulse - rdt * 3.4);
    this.alpha += (show - this.alpha) * (1 - Math.exp(-rdt * 10));
    this.mesh.visible = this.alpha > 0.02;
    this.shown = _c.setRGB(this.col[0], this.col[1], this.col[2], THREE.SRGBColorSpace).getHex(THREE.SRGBColorSpace);
    if (!this.mesh.visible) return;
    this.mesh.position.set(x, y + 0.1, z);
    this.mesh.quaternion.copy(camera.quaternion);
    this.mesh.scale.setScalar(RING_SIZE * (1 + this.pulse * this.pulse * 0.2));
    const u = this.mat.uniforms;
    (u.uCol.value as THREE.Vector3).set(this.col[0], this.col[1], this.col[2]);
    u.uAlpha.value = this.alpha;
    u.uPulse.value = this.pulse;
  }
}

/** The colour of a height as [r, g, b] in 0..1 (display values). */
export function rowRgb(row: number): [number, number, number] {
  return ROW_RGB[row];
}
