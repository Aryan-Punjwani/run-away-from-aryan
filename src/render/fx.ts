// Effects: cloud puffs you fly through, speed lines, two pooled particle systems. No per-frame allocation.

import * as THREE from 'three';
import { hash2 } from '../core/rng';
import { addNearFade, ball, merge, softDotTexture } from './stage';

// ------------------------------------------------------------------ particles
const PVERT = /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uScale / max(0.1, -mv.z), 0.0, 220.0);
  gl_Position = projectionMatrix * mv;
}`;
const PFRAG = /* glsl */ `
varying vec4 vColor;
uniform float uSoft;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, uSoft, d) * vColor.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor.rgb * a, a);
}`;

export class Particles {
  points: THREE.Points;
  private n: number;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private vel: Float32Array;
  private life: Float32Array; // remaining
  private span: Float32Array; // total
  private s0: Float32Array;
  private s1: Float32Array;
  private base: Float32Array; // rgba at birth
  private drag: Float32Array;
  private grav: Float32Array;
  private head = 0;
  private mat: THREE.ShaderMaterial;
  active = 0;

  constructor(count: number, additive: boolean) {
    this.n = count;
    this.pos = new Float32Array(count * 3);
    this.col = new Float32Array(count * 4);
    this.size = new Float32Array(count);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.span = new Float32Array(count);
    this.s0 = new Float32Array(count);
    this.s1 = new Float32Array(count);
    this.base = new Float32Array(count * 4);
    this.drag = new Float32Array(count);
    this.grav = new Float32Array(count);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PVERT,
      fragmentShader: PFRAG,
      uniforms: { uScale: { value: 600 }, uSoft: { value: additive ? 0.05 : 0.2 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 30 : 20;
    // park everything out of sight
    for (let i = 0; i < count; i++) this.pos[i * 3 + 1] = -9999;
  }

  /** Pixel scale so sizes are in world metres. */
  setScale(viewportHeightPx: number, fovDeg: number): void {
    this.mat.uniforms.uScale.value = (viewportHeightPx * 0.5) / Math.tan((fovDeg * Math.PI) / 360);
  }

  spawn(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, size0: number, size1: number, r: number, g: number, b: number, a: number,
    drag = 0, grav = 0,
  ): void {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    const i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.life[i] = life; this.span[i] = life;
    this.s0[i] = size0; this.s1[i] = size1;
    this.base[i4] = r; this.base[i4 + 1] = g; this.base[i4 + 2] = b; this.base[i4 + 3] = a;
    this.drag[i] = drag; this.grav[i] = grav;
  }

  update(dt: number, scrollZ: number): void {
    let active = 0;
    const n = this.n, pos = this.pos, vel = this.vel, life = this.life, col = this.col, base = this.base;
    for (let i = 0; i < n; i++) {
      if (life[i] <= 0) continue;
      const i3 = i * 3, i4 = i * 4;
      life[i] -= dt;
      if (life[i] <= 0) {
        pos[i3 + 1] = -9999;
        col[i4 + 3] = 0;
        this.size[i] = 0;
        continue;
      }
      active++;
      const dr = this.drag[i];
      if (dr > 0) {
        const k = Math.exp(-dr * dt);
        vel[i3] *= k; vel[i3 + 1] *= k; vel[i3 + 2] *= k;
      }
      vel[i3 + 1] -= this.grav[i] * dt;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += (vel[i3 + 2] + scrollZ) * dt;
      const t = 1 - life[i] / this.span[i]; // 0 → 1
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      const fade = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
      col[i4] = base[i4]; col[i4 + 1] = base[i4 + 1]; col[i4 + 2] = base[i4 + 2];
      col[i4 + 3] = base[i4 + 3] * fade;
    }
    this.active = active;
    const g = this.points.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i < this.n; i++) {
      this.life[i] = 0;
      this.pos[i * 3 + 1] = -9999;
      this.col[i * 4 + 3] = 0;
      this.size[i] = 0;
    }
  }
}

// ------------------------------------------------------------------ cloud puffs (instanced billboards)
const CVERT = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iCol;
attribute float iSize;
varying vec2 vUv;
varying vec4 vCol;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 mvPosition = viewMatrix * vec4(iPos, 1.0);
  float depth = -mvPosition.z;
  // dissolve as they reach the camera so they never hide what is coming
  float nearFade = smoothstep(7.0, 34.0, depth);
  float farFade = 1.0 - smoothstep(250.0, 310.0, depth);
  vCol = vec4(iCol.rgb, iCol.a * nearFade * farFade);
  mvPosition.xy += position.xy * iSize;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const CFRAG = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
varying vec4 vCol;
#include <common>
#include <fog_pars_fragment>
void main() {
  float a = texture2D(map, vUv).a * vCol.a;
  if (a < 0.006) discard;
  gl_FragColor = vec4(vCol.rgb, a);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const CLOUDS = 7;
const PUFFS = 4;
const C_LIT = new THREE.Color(0xffe9d6);
const C_SHADE = new THREE.Color(0xffa9a0);
const C_UNDER = new THREE.Color(0xb489c8);

export class Clouds {
  mesh: THREE.Mesh;
  private count = CLOUDS * PUFFS;
  private iPos: Float32Array;
  private iCol: Float32Array;
  private iSize: Float32Array;
  private offs: Float32Array; // per-puff offset inside its cloud
  private cd = new Float32Array(CLOUDS); // course distance of each cloud
  private cx = new Float32Array(CLOUDS);
  private cy = new Float32Array(CLOUDS);
  private serial = 0;
  private geo: THREE.InstancedBufferGeometry;
  density = 1;

  constructor() {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    this.iPos = new Float32Array(this.count * 3);
    this.iCol = new Float32Array(this.count * 4);
    this.iSize = new Float32Array(this.count);
    this.offs = new Float32Array(this.count * 3);
    geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.iPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('iCol', new THREE.InstancedBufferAttribute(this.iCol, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(this.iSize, 1).setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount = this.count;
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      vertexShader: CVERT,
      fragmentShader: CFRAG,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null } }]),
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    mat.uniforms.map.value = softDotTexture(128, 0, 0.7);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    for (let i = 0; i < CLOUDS; i++) this.place(i, 30 + (i / CLOUDS) * 290);
  }

  private place(i: number, d: number): void {
    const s = this.serial++;
    const r1 = hash2(s, 3), r2 = hash2(s, 7), r3 = hash2(s, 13), r4 = hash2(s, 17);
    this.cd[i] = d;
    // most clouds drift beside, above and below the flight corridor; a few sit right in it
    const inPath = r1 < 0.45;
    const side = r2 < 0.5 ? -1 : 1;
    this.cx[i] = inPath ? (r3 - 0.5) * 6 : side * (4.5 + r3 * 9);
    this.cy[i] = inPath ? (r4 - 0.5) * 5 : r4 < 0.6 ? -5 - r4 * 12 : 5 + r4 * 6;
    for (let p = 0; p < PUFFS; p++) {
      const k = i * PUFFS + p;
      const a = hash2(s * 8 + p, 29), b = hash2(s * 8 + p, 31), c = hash2(s * 8 + p, 41);
      this.iSize[k] = (inPath ? 5 : 8) + a * 9;
      const col = b < 0.45 ? C_LIT : b < 0.8 ? C_SHADE : C_UNDER;
      this.iCol[k * 4] = col.r;
      this.iCol[k * 4 + 1] = col.g;
      this.iCol[k * 4 + 2] = col.b;
      this.iCol[k * 4 + 3] = (inPath ? 0.2 : 0.3) * (0.7 + 0.3 * c);
      this.offs[k * 3] = (a - 0.5) * 9;
      this.offs[k * 3 + 1] = (b - 0.5) * 3.2;
      this.offs[k * 3 + 2] = (c - 0.5) * 10;
    }
    (this.geo.attributes.iCol as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.iSize as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dist: number): void {
    const offs = this.offs;
    for (let i = 0; i < CLOUDS; i++) {
      let z = -(this.cd[i] - dist);
      if (z > 12 || z < -400) {
        this.place(i, dist + 280 + hash2(this.serial, 5) * 40);
        z = -(this.cd[i] - dist);
      }
      for (let p = 0; p < PUFFS; p++) {
        const k = (i * PUFFS + p) * 3;
        this.iPos[k] = this.cx[i] + offs[k];
        this.iPos[k + 1] = this.cy[i] + offs[k + 1];
        this.iPos[k + 2] = z + offs[k + 2];
      }
    }
    (this.geo.attributes.iPos as THREE.BufferAttribute).needsUpdate = true;
    this.geo.instanceCount = Math.max(PUFFS, Math.floor(CLOUDS * this.density) * PUFFS);
  }

  /** Spread the clouds out again after a restart. */
  reset(dist: number): void {
    for (let i = 0; i < CLOUDS; i++) this.place(i, dist + 30 + (i / CLOUDS) * 290);
  }
}

// ------------------------------------------------------------------ speed lines
const LINES = 34;
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

export class SpeedLines {
  mesh: THREE.InstancedMesh;
  private z = new Float32Array(LINES);
  private x = new Float32Array(LINES);
  private y = new Float32Array(LINES);
  private len = new Float32Array(LINES);
  private mat: THREE.MeshBasicMaterial;
  private serial = 1;

  constructor() {
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.mat, LINES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 25;
    for (let i = 0; i < LINES; i++) {
      this.respawn(i);
      this.z[i] = -hash2(i, 77) * 110;
    }
  }

  private respawn(i: number): void {
    const s = this.serial++;
    const ang = hash2(s, 1) * Math.PI * 2;
    const rad = 3.6 + hash2(s, 2) * 6.5;
    this.x[i] = Math.cos(ang) * rad * 1.15;
    this.y[i] = Math.sin(ang) * rad;
    this.z[i] = -85 - hash2(s, 3) * 45;
    this.len[i] = 5 + hash2(s, 4) * 9;
  }

  /** k: 0..1 intensity (speed), boost: 0..1 */
  update(dt: number, speed: number, k: number, boost: number, camX: number, camY: number): void {
    const op = Math.min(0.55, k * 0.26 + boost * 0.34);
    this.mat.opacity = op;
    this.mesh.visible = op > 0.01;
    if (!this.mesh.visible) return;
    const v = speed * 1.9;
    const stretch = 1 + k * 1.1 + boost * 2.2;
    for (let i = 0; i < LINES; i++) {
      this.z[i] += v * dt;
      if (this.z[i] > 10) this.respawn(i);
      _p.set(this.x[i] + camX, this.y[i] + camY, this.z[i]);
      _s.set(0.035, 0.035, this.len[i] * stretch);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ lane lights
// Rows of small beacons along the lane boundaries, just under the flight corridor. They make the
// three lanes readable at a glance and sell the speed.
const LIGHT_SPACING = 9;
const LIGHT_ROWS = 24;
const LIGHT_X = [-3, -1, 1, 3];

export class LaneLights {
  mesh: THREE.InstancedMesh;
  private mat: THREE.MeshBasicMaterial;

  constructor() {
    this.mat = new THREE.MeshBasicMaterial({ color: 0xfff3d6, transparent: true, opacity: 0.6, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.03, 1.25), this.mat, LIGHT_ROWS * LIGHT_X.length);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    let k = 0;
    _q.identity();
    for (let r = 0; r < LIGHT_ROWS; r++) {
      for (let c = 0; c < LIGHT_X.length; c++) {
        const edge = c === 0 || c === 3;
        _p.set(LIGHT_X[c], -3.12, -r * LIGHT_SPACING);
        _s.set(edge ? 1.5 : 1, 1, edge ? 1.5 : 1);
        _m.compose(_p, _q, _s);
        this.mesh.setMatrixAt(k++, _m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dist: number, strength: number): void {
    this.mesh.visible = strength > 0.01;
    this.mat.opacity = 0.6 * strength;
    this.mesh.position.z = 9 + (dist % LIGHT_SPACING);
  }
}

// ------------------------------------------------------------------ low-poly clouds
// Chunky sunset clouds streaming past above and below the corridor (never inside it).
const PUFF_COUNT = 14;

function puffGeometry(): THREE.BufferGeometry {
  const top = 0xfff1e0, mid = 0xffc9b8, under = 0xd79ac4;
  return merge([
    ball(1.0, 1, top, { sy: 0.62, sz: 1.25 }),
    ball(0.8, 1, top, { x: 0.95, y: 0.12, z: 0.3, sy: 0.66 }),
    ball(0.72, 1, mid, { x: -0.95, y: -0.02, z: -0.2, sy: 0.6 }),
    ball(0.62, 1, top, { x: 0.25, y: 0.4, z: -0.5, sy: 0.7 }),
    ball(0.66, 1, mid, { x: -0.3, y: 0.05, z: 1.1, sy: 0.55 }),
    ball(0.9, 1, under, { x: 0.1, y: -0.3, z: 0.1, sx: 1.5, sy: 0.3, sz: 1.3 }),
  ]);
}

export class PuffClouds {
  mesh: THREE.InstancedMesh;
  private d = new Float32Array(PUFF_COUNT);
  private x = new Float32Array(PUFF_COUNT);
  private y = new Float32Array(PUFF_COUNT);
  private sc = new Float32Array(PUFF_COUNT);
  private serial = 0;

  constructor() {
    const mat = addNearFade(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.mesh = new THREE.InstancedMesh(puffGeometry(), mat, PUFF_COUNT);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < PUFF_COUNT; i++) this.place(i, 20 + (i / PUFF_COUNT) * 330);
  }

  private place(i: number, d: number): void {
    const s = this.serial++;
    const r1 = hash2(s, 211), r2 = hash2(s, 223), r3 = hash2(s, 227), r4 = hash2(s, 229);
    this.d[i] = d;
    this.sc[i] = 2.2 + r4 * 3.6;
    if (r1 < 0.6) {
      // overhead, anywhere across
      this.x[i] = (r2 - 0.5) * 34;
      this.y[i] = 6.5 + r3 * 11 + this.sc[i] * 0.4;
    } else {
      // below, in the canyon under the corridor
      this.x[i] = (r2 - 0.5) * 9;
      this.y[i] = -6.5 - r3 * 9 - this.sc[i] * 0.4;
    }
  }

  update(dist: number): void {
    _q.identity();
    for (let i = 0; i < PUFF_COUNT; i++) {
      let z = -(this.d[i] - dist);
      if (z > 14 || z < -420) {
        this.place(i, dist + 330 + hash2(this.serial, 5) * 50);
        z = -(this.d[i] - dist);
      }
      _p.set(this.x[i], this.y[i], z);
      _s.set(this.sc[i] * 1.5, this.sc[i], this.sc[i] * 1.3);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
