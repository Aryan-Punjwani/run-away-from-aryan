// Obstacle visuals: procedural low-poly models, pooled and reused. Hitboxes (in sim/patterns.ts) are
// deliberately smaller than what you see here.

import * as THREE from 'three';
import { K, M, Ob } from '../sim/types';
import { GROUND_Y, makeBuildingMaterial } from './city';
import { FaceArt } from './models';
import { Mats, Stage, addNearFade, ball, box, cone, cyl, gradeY, merge, part, softDotTexture } from './stage';

const UI_FONT = '"Avenir Next", "Arial Black", "Segoe UI Black", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

export interface ObView {
  kind: number;
  free: boolean;
  bind(o: Ob): void;
  update(o: Ob, z: number, time: number, dt: number): void;
  unbind(): void;
}

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();

function fitText(g: CanvasRenderingContext2D, text: string, weight: number, maxW: number, maxPx: number): number {
  let px = maxPx;
  g.font = `${weight} ${px}px ${UI_FONT}`;
  const w = g.measureText(text).width;
  if (w > maxW) px = Math.floor((px * maxW) / w);
  g.font = `${weight} ${px}px ${UI_FONT}`;
  return px;
}

// ------------------------------------------------------------------ billboard ads (all original)
function buildAdAtlas(face: FaceArt): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 2048;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  const stripes = (x: number, y: number, w: number, h: number, a: string, b: string): void => {
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.fillStyle = a; g.fillRect(x, y, w, h);
    g.fillStyle = b;
    for (let i = -h; i < w + h; i += 44) {
      g.beginPath();
      g.moveTo(x + i, y + h); g.lineTo(x + i + 22, y + h); g.lineTo(x + i + 22 + h, y); g.lineTo(x + i + h, y);
      g.closePath(); g.fill();
    }
    g.restore();
  };

  // 0: follow
  let y = 0;
  g.fillStyle = '#ffd23f'; g.fillRect(0, y, 1024, 256);
  stripes(0, y, 70, 256, '#ffd23f', '#1c1c24'); stripes(954, y, 70, 256, '#ffd23f', '#1c1c24');
  g.fillStyle = '#1c1c24';
  fitText(g, 'FOLLOW @THEARYANPUNJ', 900, 820, 92); g.fillText('FOLLOW @THEARYANPUNJ', 512, y + 104);
  fitText(g, 'FOR THE NEXT GAME', 800, 620, 44); g.fillText('FOR THE NEXT GAME', 512, y + 192);

  // 1: no fuel
  y = 256;
  let grd = g.createLinearGradient(0, y, 1024, y + 256);
  grd.addColorStop(0, '#6a2bd9'); grd.addColorStop(1, '#ff4f9a');
  g.fillStyle = grd; g.fillRect(0, y, 1024, 256);
  g.fillStyle = '#ffffff';
  fitText(g, 'NO FUEL. NO LIMITS.', 900, 900, 100); g.fillText('NO FUEL. NO LIMITS.', 512, y + 106);
  g.fillStyle = '#ffe66d';
  fitText(g, 'RUN AWAY FROM ARYAN', 800, 640, 46); g.fillText('RUN AWAY FROM ARYAN', 512, y + 196);

  // 2: wanted
  y = 512;
  g.fillStyle = '#fff3d6'; g.fillRect(0, y, 1024, 256);
  g.strokeStyle = '#d7263d'; g.lineWidth = 16; g.strokeRect(16, y + 16, 992, 224);
  g.fillStyle = '#d7263d';
  fitText(g, 'WANTED: YOU', 900, 800, 118); g.fillText('WANTED: YOU', 512, y + 104);
  g.fillStyle = '#3a2a1a';
  fitText(g, 'LAST SEEN FLYING AWAY FROM ARYAN', 800, 800, 40); g.fillText('LAST SEEN FLYING AWAY FROM ARYAN', 512, y + 196);

  // 3: aryan air
  y = 768;
  grd = g.createLinearGradient(0, y, 0, y + 256);
  grd.addColorStop(0, '#12c2b3'); grd.addColorStop(1, '#0b7f9e');
  g.fillStyle = grd; g.fillRect(0, y, 1024, 256);
  g.fillStyle = '#ffffff';
  fitText(g, 'ARYAN AIR', 900, 760, 128); g.fillText('ARYAN AIR', 512, y + 104);
  g.fillStyle = '#d6fff9';
  fitText(g, 'NOW BOARDING: NOBODY', 800, 700, 44); g.fillText('NOW BOARDING: NOBODY', 512, y + 198);

  // 4 (tall): he's behind you — with the face
  y = 1024;
  grd = g.createLinearGradient(0, y, 0, y + 512);
  grd.addColorStop(0, '#231a4f'); grd.addColorStop(1, '#3d1f63');
  g.fillStyle = grd; g.fillRect(0, y, 1024, 512);
  const fh = 440, fw = fh * face.aspect;
  g.save();
  g.translate(250, y + 262); g.rotate(-0.09);
  g.drawImage(face.canvas, -fw / 2, -fh / 2, fw, fh);
  g.restore();
  g.fillStyle = '#ffe14a';
  g.textAlign = 'left';
  fitText(g, 'BEHIND', 900, 470, 150);
  g.fillText("HE'S", 500, y + 110); g.fillText('BEHIND', 500, y + 256); g.fillText('YOU', 500, y + 402);
  g.textAlign = 'center';

  // 5 (tall): slow down
  y = 1536;
  g.fillStyle = '#e23a3f'; g.fillRect(0, y, 1024, 512);
  stripes(0, y, 1024, 46, '#ffffff', '#e23a3f'); stripes(0, y + 466, 1024, 46, '#ffffff', '#e23a3f');
  g.fillStyle = '#ffffff';
  fitText(g, 'SLOW DOWN!', 900, 900, 170); g.fillText('SLOW DOWN!', 512, y + 216);
  g.fillStyle = '#ffe9a8';
  fitText(g, "(PLEASE. I'M TIRED.)  — ARYAN", 800, 820, 52); g.fillText("(PLEASE. I'M TIRED.)  — ARYAN", 512, y + 370);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function warningTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.lineJoin = 'round';
  g.beginPath(); g.moveTo(64, 10); g.lineTo(120, 112); g.lineTo(8, 112); g.closePath();
  g.fillStyle = '#ffe14a'; g.strokeStyle = '#1b1530'; g.lineWidth = 10; g.stroke(); g.fill();
  g.fillStyle = '#1b1530';
  g.beginPath();
  g.moveTo(70, 36); g.lineTo(46, 76); g.lineTo(62, 76); g.lineTo(54, 104); g.lineTo(84, 62); g.lineTo(67, 62); g.closePath();
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ towers (instanced, lit windows)
const TOWER_CAP = 30;

class TowerBatch {
  mesh: THREE.InstancedMesh;
  info: THREE.InstancedBufferAttribute;
  used: boolean[] = [];
  constructor(sunDir: THREE.Vector3) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = makeBuildingMaterial(sunDir, true);
    // in-lane towers read brighter and warmer than the backdrop, so they pop as obstacles
    mat.uniforms.uAmbient.value.multiplyScalar(1.3);
    mat.uniforms.uHazeTop.value = -26;
    mat.uniforms.uWin.value.set(0.78, 1.25);
    mat.uniforms.uHazard.value = 1;
    this.mesh = new THREE.InstancedMesh(geo, mat, TOWER_CAP);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(TOWER_CAP * 4), 4);
    this.info.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInfo', this.info);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < TOWER_CAP; i++) {
      this.used.push(false);
      this.hide(i);
    }
  }
  hide(i: number): void {
    _p.set(0, -9999, 0); _s.set(0, 0, 0);
    _m.compose(_p, _q.identity(), _s);
    this.mesh.setMatrixAt(i, _m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  alloc(): number {
    for (let i = 0; i < TOWER_CAP; i++) if (!this.used[i]) { this.used[i] = true; return i; }
    return -1;
  }
  set(i: number, x: number, z: number, w: number, d: number, top: number): void {
    const h = top - GROUND_Y;
    _p.set(x, GROUND_Y + h / 2, z); _s.set(w, h, d);
    _m.compose(_p, _q.identity(), _s);
    this.mesh.setMatrixAt(i, _m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  tint(i: number, hex: number, seed: number): void {
    _c.set(hex);
    const a = this.info.array as Float32Array;
    a[i * 4] = _c.r; a[i * 4 + 1] = _c.g; a[i * 4 + 2] = _c.b; a[i * 4 + 3] = seed;
    this.info.needsUpdate = true;
  }
}

// warm, sun-lit colours: nothing in the backdrop looks like these
const TOWER_TINTS = [0xd9634f, 0xc9577a, 0xe07a45, 0xb85a8c, 0xd86a60];

function roofDeco(variant: number): { lit: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const steel = 0x8089a6, dark = 0x3a3f58, wood = 0xb9764a, red = 0xff3b3b;
  const lit: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  // parapet lip + red aircraft lights on the corners
  lit.push(box(1.96, 0.1, 6.86, 0x6a6fa0, { y: 0.02 }));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) glow.push(box(0.12, 0.12, 0.12, red, { x: sx * 0.86, y: 0.14, z: sz * 3.2 }));
  if (variant === 0) {
    // water tank
    lit.push(cyl(0.42, 0.42, 0.34, 8, wood, { y: 0.42, z: 1.2 }));
    lit.push(cone(0.46, 0.2, 8, dark, { y: 0.69, z: 1.2 }));
    for (const a of [0, 1, 2, 3]) lit.push(box(0.05, 0.26, 0.05, dark, { x: Math.cos(a * 1.57 + 0.78) * 0.3, y: 0.15, z: 1.2 + Math.sin(a * 1.57 + 0.78) * 0.3 }));
    lit.push(box(0.6, 0.22, 0.9, steel, { y: 0.16, z: -1.6 }));
  } else if (variant === 1) {
    // AC units and a vent stack
    lit.push(box(0.7, 0.3, 0.9, steel, { x: -0.3, y: 0.2, z: 2.0 }));
    lit.push(box(0.5, 0.24, 0.6, 0x9aa3bd, { x: 0.4, y: 0.17, z: 0.3 }));
    lit.push(cyl(0.12, 0.12, 0.5, 6, dark, { x: 0.45, y: 0.3, z: -2.0 }));
    lit.push(box(0.8, 0.12, 1.4, dark, { x: -0.2, y: 0.1, z: -1.2 }));
  } else {
    // helipad
    lit.push(cyl(0.8, 0.8, 0.06, 12, 0x4a4f6e, { y: 0.09 }));
    glow.push(part(new THREE.TorusGeometry(0.66, 0.035, 4, 16), 0xffe14a, { y: 0.13, rx: Math.PI / 2 }));
    glow.push(box(0.09, 0.02, 0.6, 0xffffff, { x: -0.2, y: 0.13 }));
    glow.push(box(0.09, 0.02, 0.6, 0xffffff, { x: 0.2, y: 0.13 }));
    glow.push(box(0.4, 0.02, 0.09, 0xffffff, { y: 0.13 }));
    lit.push(box(0.4, 0.26, 0.5, steel, { x: 0.5, y: 0.18, z: 2.6 }));
  }
  return { lit: merge(lit), glow: merge(glow) };
}

class TowerView implements ObView {
  kind: number = K.Tower;
  free = true;
  private slot = -1;
  private w = 1.9;
  private d = 6.8;
  private top = 0;
  private sink = 0;
  private deco: THREE.Group;
  constructor(private batch: TowerBatch, mats: Mats, scene: THREE.Object3D, variant: number, kind: number) {
    this.kind = kind;
    this.deco = new THREE.Group();
    if (kind === K.Tower) {
      const g = roofDeco(variant);
      this.deco.add(new THREE.Mesh(g.lit, mats.lit), new THREE.Mesh(g.glow, mats.glow));
    }
    this.deco.visible = false;
    scene.add(this.deco);
  }
  bind(o: Ob): void {
    this.slot = this.batch.alloc();
    this.sink = 0;
    if (o.kind === K.Tower) { this.w = 1.9; this.d = 6.8; this.top = o.y + o.hy + 0.13; }
    else { this.w = 3.9; this.d = 9.4; this.top = 9.6; }
    if (this.slot >= 0) this.batch.tint(this.slot, TOWER_TINTS[Math.floor(o.variant * TOWER_TINTS.length) % TOWER_TINTS.length], o.variant);
    this.deco.visible = o.kind === K.Tower;
  }
  update(o: Ob, z: number, _time: number, dt: number): void {
    if (o.smashed) this.sink += dt * (60 + this.sink * 6); // knocked out: the whole tower drops away
    if (this.slot >= 0) this.batch.set(this.slot, o.cx, z, this.w, this.d, this.top - this.sink);
    this.deco.position.set(o.cx, this.top - this.sink, z);
  }
  unbind(): void {
    if (this.slot >= 0) { this.batch.hide(this.slot); this.batch.used[this.slot] = false; }
    this.slot = -1;
    this.deco.visible = false;
  }
}

// ------------------------------------------------------------------ generic mesh-group view with "fling" on smash
let auraTex: THREE.Texture | null = null;
/** Soft red halo behind small hazards so they stand out against the busy skyline. */
function makeAura(size: number, opacity = 0.42): THREE.Sprite {
  if (!auraTex) auraTex = softDotTexture(64, 0, 1);
  const m = new THREE.SpriteMaterial({ map: auraTex, color: 0xff2f4f, transparent: true, depthWrite: false, fog: false, opacity });
  const sp = new THREE.Sprite(m);
  sp.scale.setScalar(size);
  sp.renderOrder = 8;
  sp.userData.base = opacity;
  return sp;
}

abstract class GroupView implements ObView {
  abstract kind: number;
  free = true;
  group = new THREE.Group();
  protected flingT = 0;
  protected flingDir = 1;
  protected baseScale = 1;
  protected aura: THREE.Sprite | null = null;
  constructor(scene: THREE.Object3D) {
    this.group.visible = false;
    scene.add(this.group);
  }
  bind(o: Ob): void {
    this.group.visible = true;
    this.flingT = 0;
    this.flingDir = o.variant < 0.5 ? -1 : 1;
    this.group.rotation.set(0, 0, 0);
    this.group.scale.setScalar(this.baseScale);
    this.onBind(o);
  }
  protected onBind(_o: Ob): void {}
  update(o: Ob, z: number, time: number, dt: number): void {
    this.place(o, z, time, dt);
    if (this.aura) {
      // gone by the time it is level with the camera
      const k = o.smashed ? 0 : z < 0 ? 1 : Math.max(0, 1 - z / 3);
      (this.aura.material as THREE.SpriteMaterial).opacity = (this.aura.userData.base as number) * k * (0.85 + 0.15 * Math.sin(time * 7 + o.variant * 9));
    }
    if (o.smashed) {
      this.flingT += dt;
      const t = this.flingT;
      this.group.position.x += this.flingDir * (18 * t + 30 * t * t);
      this.group.position.y += 16 * t - 20 * t * t;
      this.group.rotation.z += dt * 11 * this.flingDir;
      this.group.rotation.x += dt * 7;
    }
  }
  protected abstract place(o: Ob, z: number, time: number, dt: number): void;
  unbind(): void {
    this.group.visible = false;
  }
}

// ---- mast
function mastGeo(): { lit: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const red = 0xe8463c, white = 0xf3f1ea, dark = 0x3b3f55;
  const lit: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  const bottom = -34, top = 4.6;
  let i = 0;
  for (let y = bottom; y < top; y += 2) {
    const h = Math.min(2, top - y);
    lit.push(box(0.32, h, 0.32, i % 2 ? white : red, { y: y + h / 2 }));
    i++;
  }
  // climbing cage rings + cross arms
  for (const y of [-2.9, -0.9, 1.1, 3.1]) lit.push(box(0.62, 0.08, 0.62, dark, { y }));
  for (const y of [3.7, 4.2]) {
    lit.push(box(1.0, 0.05, 0.05, dark, { y }));
    lit.push(box(0.05, 0.05, 1.0, dark, { y }));
  }
  lit.push(box(0.06, 0.9, 0.06, dark, { y: top + 0.45 }));
  glow.push(ball(0.12, 0, 0xff3030, { y: top + 0.95 }));
  for (const y of [-2, 0, 2]) glow.push(box(0.4, 0.1, 0.4, 0xff4a3a, { y: y + 1.0 }));
  return { lit: merge(lit), glow: merge(glow) };
}

class MastView extends GroupView {
  kind = K.Mast;
  constructor(scene: THREE.Object3D, mats: Mats, g: { lit: THREE.BufferGeometry; glow: THREE.BufferGeometry }) {
    super(scene);
    this.group.add(new THREE.Mesh(g.lit, mats.lit), new THREE.Mesh(g.glow, mats.glow));
  }
  protected place(o: Ob, z: number): void {
    this.group.position.set(o.cx, 0, z);
  }
}

// ---- billboard
class BillboardView extends GroupView {
  kind = K.Billboard;
  tall: boolean;
  constructor(scene: THREE.Object3D, mats: Mats, adMat: THREE.Material, ad: number, tall: boolean) {
    super(scene);
    this.tall = tall;
    const steel = 0x2c3050, trim = 0xffc93a, dark = 0x1a1c30;
    const pw = 6.1, ph = tall ? 3.55 : 1.62;
    const lit: THREE.BufferGeometry[] = [];
    lit.push(box(pw + 0.24, ph + 0.24, 0.26, steel, { z: -0.1 }));
    lit.push(box(pw + 0.3, 0.1, 0.34, trim, { y: ph / 2 + 0.17, z: -0.08 }));
    lit.push(box(pw + 0.3, 0.1, 0.34, trim, { y: -ph / 2 - 0.17, z: -0.08 }));
    // pylons outside the lanes
    for (const sx of [-1, 1]) {
      lit.push(box(0.26, 44, 0.26, steel, { x: sx * 3.42, y: ph / 2 - 22 + 0.4, z: -0.2 }));
      lit.push(box(0.5, 0.14, 0.5, dark, { x: sx * 3.42, y: ph / 2 + 0.5, z: -0.2 }));
    }
    // catwalk + lamp arms
    lit.push(box(pw, 0.06, 0.5, dark, { y: -ph / 2 - 0.26, z: 0.2 }));
    const glow: THREE.BufferGeometry[] = [];
    for (let i = -2; i <= 2; i++) {
      lit.push(box(0.05, 0.05, 0.6, dark, { x: i * 1.3, y: ph / 2 + 0.24, z: 0.25 }));
      glow.push(box(0.22, 0.09, 0.12, 0xfff3c0, { x: i * 1.3, y: ph / 2 + 0.2, z: 0.56 }));
    }
    for (const sx of [-1, 1]) glow.push(ball(0.11, 0, 0xff3030, { x: sx * 3.42, y: ph / 2 + 0.7, z: -0.2 }));
    this.group.add(new THREE.Mesh(merge(lit), mats.lit), new THREE.Mesh(merge(glow), mats.glow));

    // the ad itself (unlit, so it glows at dusk)
    const plane = new THREE.PlaneGeometry(pw, ph);
    const uv = plane.attributes.uv as THREE.BufferAttribute;
    const v0 = tall ? 1 - (1024 + (ad + 1) * 512) / 2048 : 1 - ((ad + 1) * 256) / 2048;
    const v1 = tall ? 1 - (1024 + ad * 512) / 2048 : 1 - (ad * 256) / 2048;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) > 0.5 ? v1 : v0);
    const adMesh = new THREE.Mesh(plane, adMat);
    adMesh.position.z = 0.04;
    this.group.add(adMesh);
  }
  protected place(o: Ob, z: number): void {
    this.group.position.set(0, o.cy, z);
  }
}

// ---- helicopter
class HeliView extends GroupView {
  kind = K.Heli;
  private rotor: THREE.Mesh;
  private beacon: THREE.Mesh;
  private lastX = 0;
  private roll = 0;
  private seed = 0;
  constructor(scene: THREE.Object3D, mats: Mats, g: HeliGeo, discMat: THREE.Material) {
    super(scene);
    this.group.add(new THREE.Mesh(g.lit, mats.lit), new THREE.Mesh(g.glow, mats.glow));
    this.rotor = new THREE.Mesh(g.rotor, mats.lit);
    this.rotor.position.y = 0.8;
    const disc = new THREE.Mesh(g.disc, discMat);
    disc.position.y = 0.81;
    disc.rotation.x = -Math.PI / 2;
    this.beacon = new THREE.Mesh(g.beacon, mats.glow);
    this.aura = makeAura(3.3);
    this.group.add(this.rotor, disc, this.beacon, this.aura);
    this.baseScale = 1.22;
  }
  protected onBind(o: Ob): void {
    this.lastX = o.cx;
    this.roll = 0;
    this.seed = o.variant * 10;
  }
  protected place(o: Ob, z: number, time: number, dt: number): void {
    const vx = dt > 0 ? (o.cx - this.lastX) / dt : 0;
    this.lastX = o.cx;
    this.roll += (Math.max(-0.5, Math.min(0.5, -vx * 0.035)) - this.roll) * Math.min(1, dt * 8);
    this.group.position.set(o.cx, o.cy + Math.sin(time * 2.2 + this.seed) * 0.06, z);
    if (!o.smashed) this.group.rotation.set(0.06, 0, this.roll);
    this.rotor.rotation.y += dt * 34;
    this.beacon.visible = Math.sin(time * 9 + this.seed) > 0.2;
  }
}

interface HeliGeo {
  lit: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  rotor: THREE.BufferGeometry;
  disc: THREE.BufferGeometry;
  beacon: THREE.BufferGeometry;
}

function heliGeo(): HeliGeo {
  const red = 0xe8433f, white = 0xf4f1ea, glass = 0x1d2b50, dark = 0x2a2d3e, grey = 0x8f96ab;
  const body = ball(0.62, 1, red, { sx: 1.0, sy: 0.86, sz: 1.42 });
  gradeY(body, 0xfff2ea, 0xffffff, -0.5, 0.1, 0.0);
  const lit = merge([
    body,
    box(1.05, 0.12, 1.5, white, { y: -0.3 }),
    ball(0.5, 1, glass, { y: 0.1, z: 0.6, sx: 0.92, sy: 0.74, sz: 0.82 }),
    box(0.17, 0.17, 1.5, red, { y: 0.14, z: -1.45 }),
    box(0.06, 0.6, 0.36, white, { y: 0.42, z: -2.12 }),
    box(0.5, 0.05, 0.22, white, { y: 0.16, z: -2.05 }),
    cyl(0.25, 0.25, 0.03, 8, grey, { x: 0.1, y: 0.42, z: -2.12, rz: Math.PI / 2 }),
    cyl(0.07, 0.07, 0.3, 6, dark, { y: 0.64 }),
    box(0.06, 0.06, 1.55, dark, { x: -0.42, y: -0.72, z: 0.05 }),
    box(0.06, 0.06, 1.55, dark, { x: 0.42, y: -0.72, z: 0.05 }),
    box(0.05, 0.3, 0.05, dark, { x: -0.42, y: -0.56, z: 0.45 }),
    box(0.05, 0.3, 0.05, dark, { x: 0.42, y: -0.56, z: 0.45 }),
    box(0.05, 0.3, 0.05, dark, { x: -0.42, y: -0.56, z: -0.35 }),
    box(0.05, 0.3, 0.05, dark, { x: 0.42, y: -0.56, z: -0.35 }),
  ]);
  const glow = merge([
    box(0.1, 0.08, 0.1, 0xff3030, { x: -0.62, y: -0.05, z: 0.1 }),
    box(0.1, 0.08, 0.1, 0x41ff7a, { x: 0.62, y: -0.05, z: 0.1 }),
    ball(0.13, 0, 0xfff3b0, { y: -0.36, z: 0.72 }),
  ]);
  const rotor = merge([
    box(2.7, 0.035, 0.17, dark),
    box(0.17, 0.035, 2.7, dark),
    cyl(0.12, 0.12, 0.1, 6, grey),
  ]);
  return { lit, glow, rotor, disc: new THREE.CircleGeometry(1.36, 20), beacon: ball(0.09, 0, 0xff2a2a, { y: -0.52, z: -0.2 }) };
}

// ---- drone
function droneGeo(): { lit: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const shell = 0xf1f1f6, arm = 0x2c3040, disc = 0xdde6f5, yellow = 0xff3b4e;
  const lit: THREE.BufferGeometry[] = [
    box(0.5, 0.17, 0.5, shell),
    ball(0.2, 0, 0x2c3040, { y: 0.11, sy: 0.6 }),
    box(0.08, 0.05, 1.3, arm, { ry: Math.PI / 4 }),
    box(0.08, 0.05, 1.3, arm, { ry: -Math.PI / 4 }),
    box(0.52, 0.05, 0.1, yellow, { y: -0.02, z: 0.22 }),
    box(0.04, 0.2, 0.04, arm, { x: -0.2, y: -0.17, z: 0.1 }),
    box(0.04, 0.2, 0.04, arm, { x: 0.2, y: -0.17, z: 0.1 }),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      lit.push(cyl(0.07, 0.07, 0.12, 6, arm, { x: sx * 0.45, y: 0.05, z: sz * 0.45 }));
      lit.push(cyl(0.27, 0.27, 0.016, 10, disc, { x: sx * 0.45, y: 0.13, z: sz * 0.45 }));
    }
  }
  const glow = merge([
    ball(0.13, 0, 0xff2f45, { y: -0.03, z: 0.27 }),
    box(0.06, 0.04, 0.06, 0x41ff7a, { x: -0.45, y: 0.0, z: -0.45 }),
    box(0.06, 0.04, 0.06, 0x41ff7a, { x: 0.45, y: 0.0, z: -0.45 }),
    box(0.06, 0.04, 0.06, 0xff3b3b, { x: -0.45, y: 0.0, z: 0.45 }),
    box(0.06, 0.04, 0.06, 0xff3b3b, { x: 0.45, y: 0.0, z: 0.45 }),
  ]);
  return { lit: merge(lit), glow };
}

class DroneView extends GroupView {
  kind = K.Drone;
  private seed = 0;
  private lastY = 0;
  constructor(scene: THREE.Object3D, mats: Mats, g: { lit: THREE.BufferGeometry; glow: THREE.BufferGeometry }) {
    super(scene);
    this.aura = makeAura(2.3);
    this.group.add(new THREE.Mesh(g.lit, mats.lit), new THREE.Mesh(g.glow, mats.glow), this.aura);
    this.baseScale = 1.3;
  }
  protected onBind(o: Ob): void {
    this.seed = o.variant * 20;
    this.lastY = o.cy;
  }
  protected place(o: Ob, z: number, time: number, dt: number): void {
    const vy = dt > 0 ? (o.cy - this.lastY) / dt : 0;
    this.lastY = o.cy;
    this.group.position.set(o.cx, o.cy + Math.sin(time * 5 + this.seed) * 0.05, z);
    if (!o.smashed) this.group.rotation.set(0.12 + Math.max(-0.3, Math.min(0.3, vy * 0.02)), 0, Math.sin(time * 3.1 + this.seed) * 0.1);
  }
}

// ---- birds (one instanced draw call for every bird on screen)
const BIRDS_PER_FLOCK = 8;
const FLOCKS = 8;

function birdGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // wings as a shallow V; flapping flips the V by scaling Y
  const v = [
    // left wing
    0, 0, -0.1, 0, 0, 0.13, -0.46, 0.15, 0.03,
    // right wing
    0, 0, 0.13, 0, 0, -0.1, 0.46, 0.15, 0.03,
    // body
    -0.05, -0.02, 0, 0.05, -0.02, 0, 0, 0.0, 0.26,
    0.05, -0.02, 0, -0.05, -0.02, 0, 0, 0.0, -0.2,
  ];
  const w = 0.98, t = 0.3, b = 1.0;
  const c = [
    w, w, w, w, w, w, t, t, t + 0.05,
    w, w, w, w, w, w, t, t, t + 0.05,
    b, b, b, b, b, b, 1.0, 0.72, 0.2,
    b, b, b, b, b, b, w, w, w,
  ];
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c), 3));
  g.computeVertexNormals();
  return g;
}

class BirdBatch {
  mesh: THREE.InstancedMesh;
  constructor() {
    const mat = addNearFade(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    this.mesh = new THREE.InstancedMesh(birdGeometry(), mat, BIRDS_PER_FLOCK * FLOCKS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < BIRDS_PER_FLOCK * FLOCKS; i++) this.hide(i);
  }
  hide(i: number): void {
    _p.set(0, -9999, 0); _s.set(0, 0, 0);
    _m.compose(_p, _q.identity(), _s);
    this.mesh.setMatrixAt(i, _m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const BIRD_OFF = [
  [0, 0.05, 0.8], [-0.7, 0.3, 0.1], [0.7, 0.24, 0.0], [-1.25, -0.16, -0.6], [1.25, -0.2, -0.7], [0.05, -0.4, -0.3],
  [-0.55, -0.34, -1.1], [0.6, 0.42, -1.2],
];

class BirdsView implements ObView {
  kind = K.Birds;
  free = true;
  private seed = 0;
  private scatter = 0;
  constructor(private batch: BirdBatch, private base: number) {}
  bind(o: Ob): void {
    this.seed = o.variant * 30;
    this.scatter = 0;
  }
  update(o: Ob, z: number, time: number, dt: number): void {
    if (o.hit) this.scatter += dt * 5; // you flew through them: feathers everywhere
    const dir = o.amp > 0 ? -1 : 1; // direction of travel across the lanes
    _e.set(0, dir * 0.9, dir * -0.12);
    _q.setFromEuler(_e);
    for (let i = 0; i < BIRDS_PER_FLOCK; i++) {
      const off = BIRD_OFF[i];
      const sc = 1 + this.scatter * 1.6;
      const flap = Math.sin(time * 15 + this.seed + i * 1.9);
      _p.set(o.cx + off[0] * sc, o.cy + off[1] * sc + this.scatter * (i % 2 ? 0.7 : -0.5), z + off[2] * sc);
      _s.set(2.3, 0.35 + flap * 2.3, 2.3);
      _m.compose(_p, _q, _s);
      this.batch.mesh.setMatrixAt(this.base + i, _m);
    }
    this.batch.mesh.instanceMatrix.needsUpdate = true;
  }
  unbind(): void {
    for (let i = 0; i < BIRDS_PER_FLOCK; i++) this.batch.hide(this.base + i);
  }
}

// ---- blimp
function blimpGeo(): { lit: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const teal = new THREE.Color(0x18b6a8), cream = new THREE.Color(0xfff0cf), nose = new THREE.Color(0xff5a5f);
  let env: THREE.BufferGeometry = new THREE.SphereGeometry(1, 16, 10);
  env.rotateX(Math.PI / 2); // poles along Z
  env = env.toNonIndexed();
  env.deleteAttribute('uv');
  const pos = env.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const ang = Math.atan2(cy, cx);
    const stripe = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 8 + 0.001) % 2;
    const c = cz > 0.78 ? nose : stripe ? teal : cream;
    for (let k = 0; k < 3; k++) { col[(i + k) * 3] = c.r; col[(i + k) * 3 + 1] = c.g; col[(i + k) * 3 + 2] = c.b; }
  }
  env.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // teardrop: slim the tail
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const k = z < 0 ? 1 - 0.38 * z * z : 1;
    pos.setXYZ(i, pos.getX(i) * 1.78 * k, pos.getY(i) * 1.66 * k, z * 4.7);
  }
  const fin = 0xff5a5f, gond = 0x2e3350;
  const lit = merge([
    env,
    box(0.08, 1.5, 1.5, fin, { y: 1.0, z: -4.0 }),
    box(0.08, 1.5, 1.5, fin, { y: -1.0, z: -4.0 }),
    box(1.5, 0.08, 1.5, fin, { x: 1.0, z: -4.0 }),
    box(1.5, 0.08, 1.5, fin, { x: -1.0, z: -4.0 }),
    box(0.9, 0.5, 2.0, gond, { y: -1.82, z: 0.6 }),
    box(0.3, 0.3, 0.5, 0x8f96ab, { x: 0.75, y: -1.6, z: -0.4 }),
    box(0.3, 0.3, 0.5, 0x8f96ab, { x: -0.75, y: -1.6, z: -0.4 }),
  ]);
  const glow = merge([
    box(0.92, 0.16, 1.6, 0xffe6a0, { y: -1.76, z: 0.62 }),
    ball(0.1, 0, 0xff3030, { y: -2.12, z: 0.6 }),
    ball(0.1, 0, 0xffffff, { z: 4.72 }),
  ]);
  return { lit, glow };
}

class BlimpView extends GroupView {
  kind = K.Blimp;
  private seed = 0;
  constructor(scene: THREE.Object3D, mats: Mats, g: { lit: THREE.BufferGeometry; glow: THREE.BufferGeometry }) {
    super(scene);
    this.group.add(new THREE.Mesh(g.lit, mats.lit), new THREE.Mesh(g.glow, mats.glow));
  }
  protected onBind(o: Ob): void {
    this.seed = o.variant * 10;
  }
  protected place(o: Ob, z: number, time: number): void {
    this.group.position.set(o.cx, o.cy + Math.sin(time * 0.9 + this.seed) * 0.1, z);
    if (!o.smashed) this.group.rotation.set(0, 0, Math.sin(time * 0.6 + this.seed) * 0.025);
  }
}

// ---- crane
function craneGeo(): { frame: THREE.BufferGeometry; swing: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const yel = 0xffb81f, dark = 0x2a2d3e, steel = 0x7e869e;
  const f: THREE.BufferGeometry[] = [];
  const mx = -5.7, jibY = 5.15;
  // mast: four rails + braces (only the top stretch is ever visible above the haze)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) f.push(box(0.1, 46, 0.1, yel, { x: mx + sx * 0.3, y: jibY - 23, z: sz * 0.3 }));
  for (let y = jibY - 1.2; y > -16; y -= 1.5) {
    f.push(box(0.84, 0.06, 0.06, yel, { x: mx, y, z: 0.3, rz: 0.75 }));
    f.push(box(0.84, 0.06, 0.06, yel, { x: mx, y, z: -0.3, rz: -0.75 }));
  }
  // jib: runs across all three lanes
  f.push(box(13.2, 0.12, 0.12, yel, { x: -0.6, y: jibY, z: 0.28 }));
  f.push(box(13.2, 0.12, 0.12, yel, { x: -0.6, y: jibY, z: -0.28 }));
  f.push(box(13.2, 0.12, 0.12, yel, { x: -0.6, y: jibY + 0.62 }));
  for (let x = -7; x < 6; x += 1.1) {
    f.push(box(0.07, 0.72, 0.07, yel, { x, y: jibY + 0.3, z: 0.14, rz: 0.5, rx: 0.4 }));
    f.push(box(0.07, 0.72, 0.07, yel, { x: x + 0.55, y: jibY + 0.3, z: -0.14, rz: -0.5, rx: -0.4 }));
  }
  f.push(box(1.3, 0.9, 0.8, dark, { x: -7.2, y: jibY - 0.3 })); // counterweight
  f.push(box(0.8, 0.8, 0.8, steel, { x: mx + 0.75, y: jibY - 0.75 })); // cab
  f.push(box(0.82, 0.3, 0.82, 0x1d2b50, { x: mx + 0.75, y: jibY - 0.62 }));
  f.push(box(0.5, 0.22, 0.6, dark, { x: 0, y: jibY - 0.14 })); // trolley
  // swinging part, modelled hanging straight down from the pivot at the origin
  const L = 4.3;
  const s: THREE.BufferGeometry[] = [
    box(0.05, L - 1.1, 0.05, dark, { y: -(L - 1.1) / 2 }),
    box(0.3, 0.26, 0.3, yel, { y: -(L - 1.0) }),
    box(1.45, 1.45, 1.45, 0xd9722e, { y: -L }),
    box(1.5, 0.12, 1.5, dark, { y: -L + 0.5 }),
    box(1.5, 0.12, 1.5, dark, { y: -L - 0.5 }),
    box(0.12, 1.5, 1.5, dark, { x: -0.5, y: -L }),
    box(0.12, 1.5, 1.5, dark, { x: 0.5, y: -L }),
  ];
  const glow = merge([
    box(0.16, 0.16, 0.16, 0xff3030, { x: 0.74, y: -L + 0.74, z: 0.74 }),
    box(0.16, 0.16, 0.16, 0xff3030, { x: -0.74, y: -L + 0.74, z: 0.74 }),
    box(1.2, 0.18, 0.05, 0xffe14a, { y: -L, z: 0.74 }),
  ]);
  return { frame: merge(f), swing: merge(s), glow };
}

class CraneView extends GroupView {
  kind = K.Crane;
  private swing = new THREE.Group();
  private frame: THREE.Mesh;
  constructor(scene: THREE.Object3D, mats: Mats, g: { frame: THREE.BufferGeometry; swing: THREE.BufferGeometry; glow: THREE.BufferGeometry }) {
    super(scene);
    this.frame = new THREE.Mesh(g.frame, mats.lit);
    this.aura = makeAura(3.4, 0.36);
    this.aura.position.set(0, -4.3, 0);
    this.swing.add(new THREE.Mesh(g.swing, mats.lit), new THREE.Mesh(g.glow, mats.glow), this.aura);
    this.group.add(this.frame, this.swing);
  }
  protected onBind(o: Ob): void {
    this.frame.scale.x = o.variant < 0.5 ? 1 : -1; // mast on either side
    this.swing.position.set(0, o.y + o.amp, 0);
  }
  protected place(o: Ob, z: number): void {
    this.group.position.set(o.x, 0, z);
    const s = Math.max(-1, Math.min(1, (o.cx - o.x) / o.amp));
    this.swing.rotation.z = Math.asin(s);
  }
}

// ---- storm cloud + lightning
function boltGeometry(seed: number, width: number): THREE.BufferGeometry {
  const pts: number[] = [];
  let x = 0;
  let r = seed * 9301 + 49297;
  const rnd = (): number => { r = (r * 233280 + 49297) % 2147483647; return (r % 10000) / 10000; };
  const top = 4.5, bottom = -34;
  const ys: number[] = [];
  const xs: number[] = [];
  for (let y = top; y > bottom; y -= 1.5 + rnd() * 1.4) {
    ys.push(y); xs.push(x);
    x = (rnd() - 0.5) * 0.9;
  }
  for (let i = 0; i < ys.length - 1; i++) {
    const w0 = width * (0.6 + 0.4 * rnd()), w1 = width * (0.6 + 0.4 * rnd());
    pts.push(xs[i] - w0, ys[i], 0, xs[i] + w0, ys[i], 0, xs[i + 1] - w1, ys[i + 1], 0);
    pts.push(xs[i] + w0, ys[i], 0, xs[i + 1] + w1, ys[i + 1], 0, xs[i + 1] - w1, ys[i + 1], 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
  return g;
}

interface StormShared {
  cloud: THREE.BufferGeometry;
  cloudMat: THREE.MeshLambertMaterial;
  bolts: THREE.BufferGeometry[];
  glows: THREE.BufferGeometry[];
  column: THREE.BufferGeometry;
  warnTex: THREE.Texture;
  dot: THREE.Texture;
}

class StormView extends GroupView {
  kind = K.Storm;
  private bolt: THREE.Mesh;
  private boltGlow: THREE.Mesh;
  private column: THREE.Mesh;
  private icon: THREE.Sprite;
  private belly: THREE.Sprite;
  private colMat: THREE.MeshBasicMaterial;
  private boltMat: THREE.MeshBasicMaterial;
  private glowMat: THREE.MeshBasicMaterial;
  private cloudMat: THREE.MeshLambertMaterial;
  private struckT = 0;
  constructor(scene: THREE.Object3D, sh: StormShared, private idx: number) {
    super(scene);
    this.cloudMat = sh.cloudMat.clone();
    this.cloudMat.onBeforeCompile = sh.cloudMat.onBeforeCompile;
    this.cloudMat.customProgramCacheKey = sh.cloudMat.customProgramCacheKey;
    const cloud = new THREE.Mesh(sh.cloud, this.cloudMat);
    cloud.position.y = 5.25;
    this.boltMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, forceSinglePass: true });
    this.glowMat = new THREE.MeshBasicMaterial({
      color: 0x8fd4ff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide, forceSinglePass: true,
    });
    this.bolt = new THREE.Mesh(sh.bolts[idx % sh.bolts.length], this.boltMat);
    this.boltGlow = new THREE.Mesh(sh.glows[idx % sh.glows.length], this.glowMat);
    this.bolt.renderOrder = 22; this.boltGlow.renderOrder = 21;
    this.colMat = new THREE.MeshBasicMaterial({
      color: 0xfff2a0, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide, forceSinglePass: true,
    });
    this.column = new THREE.Mesh(sh.column, this.colMat);
    this.column.renderOrder = 15;
    this.icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: sh.warnTex, transparent: true, depthWrite: false, fog: false }));
    this.icon.scale.setScalar(1.25);
    this.icon.renderOrder = 23;
    this.belly = new THREE.Sprite(new THREE.SpriteMaterial({
      map: sh.dot, color: 0xbfe6ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0,
    }));
    this.belly.scale.set(4.2, 2.2, 1);
    this.belly.position.y = 4.55;
    this.group.add(cloud, this.bolt, this.boltGlow, this.column, this.icon, this.belly);
  }
  protected onBind(): void {
    this.struckT = 0;
    this.bolt.visible = false;
    this.boltGlow.visible = false;
    this.column.visible = false;
    this.icon.visible = false;
    (this.belly.material as THREE.SpriteMaterial).opacity = 0;
    this.cloudMat.emissive.setHex(0x000000);
  }
  protected place(o: Ob, z: number, time: number, dt: number): void {
    this.group.position.set(o.cx, 0, z);
    const belly = this.belly.material as THREE.SpriteMaterial;
    if (o.live && !o.smashed) {
      // the strike
      this.struckT += dt;
      const flick = 0.75 + 0.25 * Math.sin(time * 90 + this.idx);
      this.bolt.visible = true;
      this.boltGlow.visible = true;
      this.bolt.scale.x = 0.9 + 0.5 * flick;
      this.boltGlow.scale.x = 1 + 0.6 * Math.sin(time * 61);
      this.glowMat.opacity = 0.32 + 0.2 * flick;
      this.column.visible = true;
      this.colMat.opacity = 0.16 + 0.1 * flick;
      this.icon.visible = false;
      belly.opacity = 0.9 * flick;
      this.cloudMat.emissive.setRGB(0.5 * flick, 0.6 * flick, 0.8 * flick);
    } else if (o.warn > 0 && !o.smashed) {
      // telegraph: the lane lights up and flickers faster and faster
      const rate = 7 + o.warn * 22;
      const blink = Math.sin(time * rate) > 0 ? 1 : 0.25;
      this.column.visible = true;
      this.colMat.opacity = (0.05 + 0.13 * o.warn) * blink;
      this.icon.visible = true;
      this.icon.position.y = 0;
      (this.icon.material as THREE.SpriteMaterial).opacity = 0.35 + 0.65 * blink;
      this.icon.scale.setScalar(1.15 + 0.35 * o.warn + 0.1 * blink);
      belly.opacity = (0.2 + 0.5 * o.warn) * blink;
      this.cloudMat.emissive.setRGB(0.16 * blink * o.warn, 0.2 * blink * o.warn, 0.3 * blink * o.warn);
      this.bolt.visible = false;
      this.boltGlow.visible = false;
    } else {
      this.column.visible = false;
      this.icon.visible = false;
      this.bolt.visible = false;
      this.boltGlow.visible = false;
      belly.opacity = 0.12 + 0.1 * Math.sin(time * 3 + this.idx);
      this.cloudMat.emissive.setHex(0x000000);
    }
  }
}

function stormShared(mats: Mats): StormShared {
  const c1 = 0x4c4468, c2 = 0x3a3352, c3 = 0x5a5178;
  const cloud = merge([
    ball(1.15, 1, c1, { sy: 0.62, sz: 1.5 }),
    ball(0.95, 1, c2, { x: -0.95, y: -0.1, z: 0.6, sy: 0.6 }),
    ball(0.9, 1, c2, { x: 0.95, y: -0.12, z: -0.4, sy: 0.6 }),
    ball(0.8, 1, c3, { x: 0.2, y: 0.42, z: 0.5, sy: 0.7 }),
    ball(0.75, 1, c3, { x: -0.4, y: 0.36, z: -0.9, sy: 0.7 }),
    ball(0.85, 1, c1, { x: 0.3, y: -0.05, z: 1.6, sy: 0.55 }),
    ball(0.8, 1, c2, { x: -0.2, y: -0.05, z: -1.7, sy: 0.55 }),
  ]);
  const cloudMat = addNearFade(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  void mats;
  const col = new THREE.BoxGeometry(1.34, 39, 1.34);
  col.translate(0, 4.4 - 19.5, 0);
  return {
    cloud, cloudMat,
    bolts: [boltGeometry(1, 0.1), boltGeometry(2, 0.1), boltGeometry(3, 0.1)],
    glows: [boltGeometry(1, 0.42), boltGeometry(2, 0.42), boltGeometry(3, 0.42)],
    column: col,
    warnTex: warningTexture(),
    dot: softDotTexture(64, 0, 1),
  };
}

// ------------------------------------------------------------------ the kit: pools for everything
const POOL: Record<number, number> = {
  // measured over 400 courses, the most alive at once is: tower 10, corner 4, mast 15, billboard 8 + 4 tall,
  // heli 5, drone 18, birds 5, blimp 3, crane 3, storm 7. Pools keep a margin on top.
  [K.Tower]: 16, [K.Corner]: 7, [K.Mast]: 21, [K.Billboard]: 18, [K.Heli]: 8, [K.Drone]: 26,
  [K.Birds]: FLOCKS, [K.Blimp]: 5, [K.Crane]: 5, [K.Storm]: 10,
};

export class ObstacleKit {
  group = new THREE.Group();
  private pools: ObView[][] = [];
  private views: ObView[] = [];
  private towers: TowerBatch;
  private birds: BirdBatch;
  private tallBoards: BillboardView[] = [];
  private boards: BillboardView[] = [];

  constructor(stage: Stage, face: FaceArt) {
    const mats = stage.mats;
    const scene = this.group;
    this.towers = new TowerBatch(stage.sunDir);
    this.birds = new BirdBatch();
    scene.add(this.towers.mesh, this.birds.mesh);

    const adMat = addNearFade(new THREE.MeshBasicMaterial({ map: buildAdAtlas(face) }));
    const discMat = new THREE.MeshBasicMaterial({ color: 0xdfe6f5, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    const mastG = mastGeo(), heliG = heliGeo(), droneG = droneGeo(), blimpG = blimpGeo(), craneG = craneGeo();
    const storm = stormShared(mats);

    for (let k = 0; k < 10; k++) this.pools.push([]);
    const add = (v: ObView): void => { this.pools[v.kind].push(v); this.views.push(v); };

    for (let i = 0; i < POOL[K.Tower]; i++) add(new TowerView(this.towers, mats, scene, i % 3, K.Tower));
    for (let i = 0; i < POOL[K.Corner]; i++) add(new TowerView(this.towers, mats, scene, 0, K.Corner));
    for (let i = 0; i < POOL[K.Mast]; i++) add(new MastView(scene, mats, mastG));
    for (let i = 0; i < 12; i++) { const b = new BillboardView(scene, mats, adMat, i % 4, false); this.boards.push(b); add(b); }
    for (let i = 0; i < 6; i++) { const b = new BillboardView(scene, mats, adMat, i % 2, true); this.tallBoards.push(b); add(b); }
    for (let i = 0; i < POOL[K.Heli]; i++) add(new HeliView(scene, mats, heliG, discMat));
    for (let i = 0; i < POOL[K.Drone]; i++) add(new DroneView(scene, mats, droneG));
    for (let i = 0; i < POOL[K.Birds]; i++) add(new BirdsView(this.birds, i * BIRDS_PER_FLOCK));
    for (let i = 0; i < POOL[K.Blimp]; i++) add(new BlimpView(scene, mats, blimpG));
    for (let i = 0; i < POOL[K.Crane]; i++) add(new CraneView(scene, mats, craneG));
    for (let i = 0; i < POOL[K.Storm]; i++) add(new StormView(scene, storm, i));
  }

  /** Attach a pooled view to a newly spawned obstacle. */
  acquire(o: Ob): void {
    let pool: ObView[] = this.pools[o.kind];
    if (o.kind === K.Billboard) pool = o.span >= 2 ? this.tallBoards : this.boards;
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!v.free) continue;
      v.free = false;
      v.bind(o);
      o.view = this.views.indexOf(v);
      return;
    }
    o.view = -1; // pool exhausted (never happens in practice): the obstacle is skipped by the sim too
    o.hit = true;
  }

  release(o: Ob): void {
    if (o.view < 0) return;
    const v = this.views[o.view];
    v.unbind();
    v.free = true;
    o.view = -1;
  }

  update(obs: readonly Ob[], dist: number, time: number, dt: number): void {
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (o.view < 0) continue;
      this.views[o.view].update(o, -(o.d - dist), time, dt);
    }
  }

  /** Show one of everything once so every shader is compiled before the first run. */
  prewarm(show: boolean): void {
    for (const v of this.views) {
      const g = (v as unknown as { group?: THREE.Object3D }).group;
      if (g) g.visible = show;
    }
  }
}

export { M };
