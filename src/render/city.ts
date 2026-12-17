// The skyline: one instanced draw call of skyscrapers on a conveyor belt, with procedural lit windows,
// plus a glowing street grid far below. Scenery never consumes the course RNG.

import * as THREE from 'three';
import { hash2 } from '../core/rng';
import { FADE_FAR, FADE_NEAR, HAZE_COLOR } from './stage';

export const GROUND_Y = -84;

const BVERT = /* glsl */ `
attribute vec4 aInfo; // rgb tint, a = seed
varying vec2 vFace;
varying float vDown;
varying float vTop;
varying float vSeed;
varying vec3 vTint;
varying vec3 vN;
varying float vWorldY;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec3 scale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vec3 p = position * scale;
  vFace = abs(normal.x) > 0.5 ? vec2(p.z, p.y) : vec2(p.x, p.y);
  vDown = (0.5 - position.y) * scale.y; // metres below the roof line
  vTop = step(0.5, normal.y);
  vSeed = aInfo.a;
  vTint = aInfo.rgb;
  vN = normal;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorldY = wp.y;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const BFRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uAmbient;
uniform vec3 uFillCol;
uniform vec3 uHaze;
uniform vec3 uWinWarm;
uniform vec3 uWinCool;
uniform float uNearFade;
uniform float uHazeTop;
uniform float uHazeBottom;
uniform vec2 uWin;
uniform float uHazard;
uniform float uLit;
varying vec2 vFace;
varying float vDown;
varying float vTop;
varying float vSeed;
varying vec3 vTint;
varying vec3 vN;
varying float vWorldY;
#include <common>
#include <fog_pars_fragment>
float jfHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float jfDither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  if (uNearFade > 0.5 && vFogDepth < ${FADE_FAR.toFixed(2)}) {
    float a = smoothstep(${FADE_NEAR.toFixed(2)}, ${FADE_FAR.toFixed(2)}, vFogDepth);
    if (a <= jfDither(gl_FragCoord.xy)) discard;
  }
  vec3 n = normalize(vN);
  float sun = max(dot(n, uSunDir), 0.0);
  float fill = max(n.z, 0.0);
  vec3 wall = vTint * (uAmbient + uSunCol * sun + uFillCol * fill);
  // glassy vertical gradient: brighter towards the roof, where the sky reflects
  wall *= 1.0 + 0.55 * (1.0 - smoothstep(0.0, 46.0, vDown));

  vec3 col = wall;
  if (vTop < 0.5) {
    vec2 g = vec2(vFace.x / uWin.x + vSeed * 7.0, vDown / uWin.y);
    vec2 id = floor(g);
    vec2 f = fract(g);
    float inWin = step(0.2, f.x) * step(f.x, 0.82) * step(0.24, f.y) * step(f.y, 0.8) * step(0.9, vDown);
    float h = jfHash(id + vSeed * 91.7);
    // whole floors go dark or bright together sometimes, like real offices
    float floorMood = jfHash(vec2(id.y, vSeed * 17.0));
    float lit = step(uLit + 0.28 * (floorMood - 0.5), h);
    vec3 wc = mix(uWinWarm, uWinCool, step(0.78, jfHash(id.yx + vSeed * 13.1))) * (0.55 + 0.6 * h);
    float px = fwidth(g.y);
    float detail = 1.0 - smoothstep(0.22, 0.6, px);
    vec3 glass = wall * 0.5;
    col = mix(col, mix(glass, wc, lit), inWin * detail);
    // too far to resolve windows: keep the sparkle as an average glow
    col += wc * 0.17 * (1.0 - detail);
    // parapet highlight catching the sun
    col += uSunCol * 0.16 * (1.0 - smoothstep(0.0, 0.9, vDown));
    if (uHazard > 0.5) {
      // towers standing in your lane wear a hazard-striped crown
      float band = 1.0 - step(1.05, vDown);
      float stripe = step(0.5, fract((vFace.x + vDown) * 0.85));
      col = mix(col, mix(vec3(1.0, 0.74, 0.08), vec3(0.07, 0.05, 0.14), stripe), band);
    }
  } else {
    col = wall * 1.25 + uSunCol * 0.05;
  }
  // the city sinks into dusk haze
  float hz = smoothstep(uHazeTop, uHazeBottom, vWorldY);
  col = mix(col, uHaze, hz * 0.9);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export function makeBuildingMaterial(sunDir: THREE.Vector3, nearFade: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: BVERT,
    fragmentShader: BFRAG,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uSunDir: { value: sunDir.clone() },
        uSunCol: { value: new THREE.Color(0xff9a55).multiplyScalar(1.5) },
        uAmbient: { value: new THREE.Color(0x8f7fc8).multiplyScalar(0.95) },
        uFillCol: { value: new THREE.Color(0xb9a6ff).multiplyScalar(0.5) },
        uHaze: { value: new THREE.Color(HAZE_COLOR) },
        uWinWarm: { value: new THREE.Color(0xffc46a).multiplyScalar(1.3) },
        uWinCool: { value: new THREE.Color(0xd8ecff).multiplyScalar(1.1) },
        uNearFade: { value: nearFade ? 1 : 0 },
        uHazeTop: { value: -22 },
        uHazeBottom: { value: GROUND_Y + 6 },
        uWin: { value: new THREE.Vector2(2.3, 3.1) },
        uHazard: { value: 0 },
        uLit: { value: 0.66 },
      },
    ]),
    fog: true,
  });
}

const TINTS = [0x2b2f63, 0x33295f, 0x253763, 0x3a2a5c, 0x1f3358, 0x40305f, 0x2a3f6a, 0x35356e];

const ROW_SPACING = 17;
const ROWS = 27;
const COLS = 9; // per side
const SLOTS = COLS * 2 + 8; // main buildings + crowns per row
const BEHIND = 34;

const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scl = new THREE.Vector3();
const _color = new THREE.Color();

export class City {
  group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private info: THREE.InstancedBufferAttribute;
  private origin = 0; // course distance that maps to local z = 0
  private firstRow = 0;
  private ground: THREE.Mesh;
  private groundMat: THREE.ShaderMaterial;

  constructor(sunDir: THREE.Vector3) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const count = ROWS * SLOTS;
    this.mesh = new THREE.InstancedMesh(geo, makeBuildingMaterial(sunDir, false), count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.info.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInfo', this.info);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);

    // street grid glowing through the haze
    this.groundMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uScroll: { value: 0 },
          uHaze: { value: new THREE.Color(HAZE_COLOR).multiplyScalar(0.78) },
          uGlow: { value: new THREE.Color(0xff9a4a) },
        },
      ]),
      vertexShader: /* glsl */ `
        varying vec2 vW;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vW = wp.xz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uScroll;
        uniform vec3 uHaze;
        uniform vec3 uGlow;
        varying vec2 vW;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          float ax = abs(vW.x);
          float sx = abs(fract((ax - 4.5) / 15.0) - 0.5) * 15.0;   // avenues between building columns
          float z = vW.y - uScroll;
          float sz = abs(fract(z / ${ROW_SPACING.toFixed(1)} + 0.5) - 0.5) * ${ROW_SPACING.toFixed(1)};
          float line = max(smoothstep(6.4, 7.4, sx), smoothstep(7.3, 8.4, sz));
          float core = max(smoothstep(7.0, 7.5, sx), smoothstep(8.0, 8.5, sz));
          vec3 col = uHaze + uGlow * (line * 0.5 + core * 0.7);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      fog: true,
    });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1500, 1500), this.groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.set(0, GROUND_Y, -420);
    this.ground.frustumCulled = false;
    this.group.add(this.ground);

    this.rebuild(0);
  }

  private rebuild(dist: number): void {
    this.origin = dist;
    this.firstRow = Math.floor((dist - BEHIND) / ROW_SPACING);
    for (let i = 0; i < ROWS; i++) this.writeRow(this.firstRow + i);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.info.needsUpdate = true;
  }

  private put(slot: number, x: number, z: number, w: number, d: number, top: number, bottom: number, tint: number, seed: number, shade: number): void {
    const h = top - bottom;
    _pos.set(x, bottom + h / 2, z);
    _scl.set(w, h, d);
    _mat.compose(_pos, _quat, _scl);
    this.mesh.setMatrixAt(slot, _mat);
    _color.set(tint).multiplyScalar(shade);
    const a = this.info.array as Float32Array;
    a[slot * 4] = _color.r;
    a[slot * 4 + 1] = _color.g;
    a[slot * 4 + 2] = _color.b;
    a[slot * 4 + 3] = seed;
  }

  private writeRow(k: number): void {
    const ring = ((k % ROWS) + ROWS) % ROWS;
    const base = ring * SLOTS;
    const z = -(k * ROW_SPACING - this.origin);
    let crown = 0;
    const maxCrowns = SLOTS - COLS * 2;
    for (let side = 0; side < 2; side++) {
      const sgn = side === 0 ? -1 : 1;
      for (let c = 0; c < COLS; c++) {
        const slot = base + side * COLS + c;
        const key = k * 64 + side * 32 + c;
        const r1 = hash2(key, 11), r2 = hash2(key, 23), r3 = hash2(key, 37), r4 = hash2(key, 53), r5 = hash2(key, 71);
        const w = 8.5 + r1 * 3.5;
        const d = 9 + r2 * 5.5;
        const x = sgn * (12 + c * 15 + (r3 - 0.5) * 3);
        let top: number;
        if (c === 0) {
          // the canyon walls beside the flight path: often rise past you
          top = r4 < 0.44 ? -3 + r5 * 30 : -34 + r5 * 22;
        } else if (c === 1) {
          top = r4 < 0.3 ? 2 + r5 * 34 : -44 + r5 * 34;
        } else {
          top = r4 < 0.1 ? -4 + r5 * 44 : -62 + r5 * 46;
        }
        const tint = TINTS[Math.floor(hash2(key, 97) * TINTS.length)];
        const shade = 0.8 + hash2(key, 101) * 0.5;
        const seed = hash2(key, 113);
        this.put(slot, x, z + (r2 - 0.5) * 3, w, d, top, GROUND_Y, tint, seed, shade);
        // stepped crown on some of the tall ones
        if (crown < maxCrowns && top > -20 && hash2(key, 131) < 0.55) {
          const cw = w * (0.45 + hash2(key, 137) * 0.25);
          const ch = 5 + hash2(key, 139) * 13;
          this.put(base + COLS * 2 + crown, x + (hash2(key, 149) - 0.5) * (w - cw) * 0.6, z + (r2 - 0.5) * 3, cw, d * 0.6, top + ch, top - 0.5, tint, seed + 0.37, shade * 1.08);
          crown++;
        }
      }
    }
    // hide unused crown slots
    for (; crown < maxCrowns; crown++) {
      _pos.set(0, -9999, 0);
      _scl.set(0, 0, 0);
      _mat.compose(_pos, _quat, _scl);
      this.mesh.setMatrixAt(base + COLS * 2 + crown, _mat);
    }
  }

  update(dist: number): void {
    if (dist - this.origin > 3000 || dist < this.origin) {
      this.rebuild(dist);
    } else {
      const want = Math.floor((dist - BEHIND) / ROW_SPACING);
      let changed = false;
      let guard = 0;
      while (this.firstRow < want && guard++ < ROWS) {
        // the row that fell behind is reused as the new farthest row
        this.writeRow(this.firstRow + ROWS);
        this.firstRow++;
        changed = true;
      }
      if (changed) {
        this.mesh.instanceMatrix.needsUpdate = true;
        this.info.needsUpdate = true;
      }
    }
    this.mesh.position.z = dist - this.origin;
    this.groundMat.uniforms.uScroll.value = dist % ROW_SPACING;
  }
}
