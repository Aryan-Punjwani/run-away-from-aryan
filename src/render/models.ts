// Procedural low-poly characters, flames, coins and pickups. Everything is built in code;
// the only image used anywhere is Aryan's face cutout (assets/aryan-face.png).

import * as THREE from 'three';
import { Mats, ball, box, cone, cyl, merge, part, softDotTexture } from './stage';

// ------------------------------------------------------------------ the face ("cutout head" sticker)
export interface FaceArt {
  canvas: HTMLCanvasElement; // face with a white sticker outline
  texture: THREE.CanvasTexture;
  url: string; // same picture for DOM <img> elements
  aspect: number; // width / height
  chin: number; // 0..1 from the bottom of the canvas: where the neck attaches
}

/** Draws the face with a chunky white sticker outline so the cutout head looks deliberate. */
export function buildFaceArt(img: HTMLImageElement | ImageBitmap): FaceArt {
  const iw = img.width, ih = img.height;
  const R = Math.round(iw * 0.03); // white border
  const D = Math.round(iw * 0.011); // dark rim outside the border
  const pad = R + D + 6;
  const W = iw + pad * 2, H = ih + pad * 2;

  const sil = (fill: string): HTMLCanvasElement => {
    const c = document.createElement('canvas');
    c.width = iw; c.height = ih;
    const g = c.getContext('2d')!;
    g.drawImage(img as CanvasImageSource, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = fill;
    g.fillRect(0, 0, iw, ih);
    return c;
  };
  const white = sil('#ffffff');
  const dark = sil('#2b1d4d');

  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const ring = (src: HTMLCanvasElement, r: number, n: number): void => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      g.drawImage(src, pad + Math.cos(a) * r, pad + Math.sin(a) * r);
    }
  };
  ring(dark, R + D, 28);
  ring(dark, R + D * 0.5, 20);
  ring(white, R, 28);
  ring(white, R * 0.55, 16);
  g.drawImage(white, pad, pad);
  g.drawImage(img as CanvasImageSource, pad, pad);

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  let url = '';
  try {
    url = c.toDataURL('image/png');
  } catch {
    url = '';
  }
  return { canvas: c, texture, url, aspect: W / H, chin: (pad + ih * 0.035) / H };
}

// ------------------------------------------------------------------ jetpack flame
// Two nested cones with a colour ramp along their length. Alpha blended (not additive) so the flame
// keeps its colour against the bright sunset instead of burning out to white.
const FLAME_VERT = /* glsl */ `
attribute float aT;
varying float vT;
void main() {
  vT = aT;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FLAME_FRAG = /* glsl */ `
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uTip;
uniform float uAlpha;
varying float vT;
void main() {
  vec3 c = mix(uCore, uMid, smoothstep(0.0, 0.42, vT));
  c = mix(c, uTip, smoothstep(0.42, 1.0, vT));
  float a = (1.0 - smoothstep(0.5, 1.0, vT)) * uAlpha;
  gl_FragColor = vec4(c, a);
  #include <colorspace_fragment>
}`;

export interface FlameMats {
  outer: THREE.ShaderMaterial;
  inner: THREE.ShaderMaterial;
}

const F_WARM = { core: new THREE.Color(0xfff2a8), mid: new THREE.Color(0xff9a1f), tip: new THREE.Color(0xff3d1f) };
const F_COOL = { core: new THREE.Color(0xffffff), mid: new THREE.Color(0x4fdcff), tip: new THREE.Color(0x3a5cff) };

export class Flame {
  group = new THREE.Group();
  private outer: THREE.Mesh;
  private core: THREE.Mesh;
  private seed: number;
  private static geoOuter: THREE.BufferGeometry | null = null;
  private static geoCore: THREE.BufferGeometry | null = null;

  private static makeGeo(radius: number, len: number): THREE.BufferGeometry {
    const g = new THREE.ConeGeometry(radius, len, 7, 4, true);
    g.rotateX(Math.PI); // tip points down (-Y), towards the feet
    g.translate(0, -len / 2, 0);
    const pos = g.attributes.position;
    const t = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) t[i] = Math.min(1, Math.max(0, -pos.getY(i) / len)); // 0 at the nozzle, 1 at the tip
    g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    return g;
  }

  static materials(): FlameMats {
    const mk = (alpha: number): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        uniforms: {
          uCore: { value: F_WARM.core.clone() }, uMid: { value: F_WARM.mid.clone() }, uTip: { value: F_WARM.tip.clone() },
          uAlpha: { value: alpha },
        },
        transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      });
    const m = { outer: mk(0.82), inner: mk(1) };
    m.inner.uniforms.uMid.value.set(0xffe27a);
    m.inner.uniforms.uTip.value.set(0xffb02f);
    return m;
  }

  /** k = 0 normal orange flame, 1 = blue-white boost flame. */
  static tint(m: FlameMats, k: number): void {
    m.outer.uniforms.uCore.value.copy(F_WARM.core).lerp(F_COOL.core, k);
    m.outer.uniforms.uMid.value.copy(F_WARM.mid).lerp(F_COOL.mid, k);
    m.outer.uniforms.uTip.value.copy(F_WARM.tip).lerp(F_COOL.tip, k);
    m.inner.uniforms.uMid.value.setHex(0xffe27a).lerp(F_COOL.core, k);
    m.inner.uniforms.uTip.value.setHex(0xffb02f).lerp(F_COOL.mid, k);
  }

  constructor(mats: FlameMats, seed: number) {
    if (!Flame.geoOuter) {
      Flame.geoOuter = Flame.makeGeo(0.1, 1);
      Flame.geoCore = Flame.makeGeo(0.052, 0.6);
    }
    this.seed = seed;
    this.outer = new THREE.Mesh(Flame.geoOuter!, mats.outer);
    this.core = new THREE.Mesh(Flame.geoCore!, mats.inner);
    this.outer.renderOrder = 28;
    this.core.renderOrder = 29;
    this.group.add(this.outer, this.core);
  }

  /** power: 0.6 idle … 1 cruising … 2.2 boosting */
  update(time: number, power: number): void {
    const f = 0.84 + 0.16 * Math.sin(time * 47 + this.seed * 9) + 0.09 * Math.sin(time * 83 + this.seed * 5);
    const len = (0.5 + 0.4 * power) * f;
    const wide = 0.9 + 0.22 * power;
    this.outer.scale.set(wide, len, wide);
    this.core.scale.set(wide, len * 0.92, wide);
  }
}

// ------------------------------------------------------------------ characters
export interface CharRig {
  root: THREE.Group; // sits at the hitbox centre
  body: THREE.Group; // leaned into the flying pose
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  scarf: THREE.Group[];
  head: THREE.Sprite | null;
  headBaseScale: number;
  flames: Flame[];
  flameMats: FlameMats;
  glow: THREE.Sprite;
  nozzleY: number;
  nozzleZ: number;
}

function limb(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.add(new THREE.Mesh(geo, mat));
  return g;
}

let glowTex: THREE.Texture | null = null;
function glowSprite(color: number, size: number): THREE.Sprite {
  if (!glowTex) glowTex = softDotTexture(64, 0, 1);
  const m = new THREE.SpriteMaterial({
    map: glowTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.4,
  });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(size);
  s.renderOrder = 27;
  return s;
}

function jetpackParts(tank: number, trim: number, r = 0.115, h = 0.42, y0 = 0.03, z = 0.25): THREE.BufferGeometry[] {
  const dark = 0x3a3f52, metal = 0x8d93a8;
  const p: THREE.BufferGeometry[] = [];
  const sx0 = r + 0.01;
  for (const sx of [-1, 1]) {
    p.push(cyl(r, r, h, 8, tank, { x: sx * sx0, y: y0, z }));
    p.push(ball(r, 0, trim, { x: sx * sx0, y: y0 + h / 2, z, sy: 0.7 }));
    p.push(cyl(r * 0.65, r, 0.14, 8, dark, { x: sx * sx0, y: y0 - h / 2 - 0.07, z }));
    p.push(cyl(r + 0.004, r + 0.004, 0.05, 8, trim, { x: sx * sx0, y: y0 - h * 0.26, z }));
  }
  p.push(box(0.17, h * 0.7, 0.1, metal, { y: y0, z: z - 0.04 }));
  p.push(box(0.4, 0.06, 0.06, dark, { y: y0 + h * 0.4, z: z - 0.09 }));
  return p;
}

/** The player: an original jetpack pilot — white helmet with a yellow fin, cyan suit, pink scarf. */
export function buildPlayer(mats: Mats): CharRig {
  const SUIT = 0x19c8e6, WHITE = 0xf5f7ff, NAVY = 0x1b2340, PINK = 0xff3f7f, YELLOW = 0xffc61a, VISOR = 0x20284a;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const torso = merge([
    box(0.44, 0.5, 0.27, SUIT),
    box(0.46, 0.08, 0.29, NAVY, { y: -0.25 }),
    box(0.4, 0.15, 0.25, WHITE, { y: -0.36 }),
    box(0.12, 0.5, 0.02, WHITE, { z: -0.137 }), // chest stripe
    // helmet
    ball(0.26, 1, WHITE, { y: 0.52, sx: 1.0, sy: 0.96, sz: 1.04 }),
    box(0.36, 0.15, 0.14, VISOR, { y: 0.52, z: -0.19 }),
    box(0.08, 0.1, 0.52, YELLOW, { y: 0.74, z: 0.02 }), // fin
    cyl(0.07, 0.07, 0.06, 6, YELLOW, { x: 0.26, y: 0.5, rz: Math.PI / 2 }),
    cyl(0.07, 0.07, 0.06, 6, YELLOW, { x: -0.26, y: 0.5, rz: Math.PI / 2 }),
    // scarf knot
    box(0.34, 0.09, 0.32, PINK, { y: 0.29 }),
    ...jetpackParts(YELLOW, 0xfff0b0),
  ]);
  body.add(new THREE.Mesh(torso, mats.char));

  const armGeo = merge([
    box(0.13, 0.34, 0.13, WHITE, { y: -0.17 }),
    box(0.135, 0.07, 0.135, SUIT, { y: -0.08 }),
    box(0.15, 0.13, 0.15, NAVY, { y: -0.39 }),
  ]);
  const legGeo = merge([
    box(0.165, 0.5, 0.17, WHITE, { y: -0.25 }),
    box(0.17, 0.08, 0.175, SUIT, { y: -0.2 }),
    box(0.18, 0.15, 0.26, NAVY, { y: -0.56, z: -0.035 }),
  ]);
  const armL = limb(armGeo, mats.char, -0.285, 0.2, 0);
  const armR = limb(armGeo, mats.char, 0.285, 0.2, 0);
  const legL = limb(legGeo, mats.char, -0.115, -0.42, 0);
  const legR = limb(legGeo, mats.char, 0.115, -0.42, 0);
  body.add(armL, armR, legL, legR);

  // scarf tails: three little segments that whip in the wind
  const scarf: THREE.Group[] = [];
  const segGeo = merge([box(0.13, 0.035, 0.24, PINK, { z: 0.12 })]);
  let parent: THREE.Object3D = body;
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Group();
    s.add(new THREE.Mesh(segGeo, mats.char));
    if (i === 0) s.position.set(0.06, 0.31, 0.16);
    else s.position.set(0, 0, 0.23);
    parent.add(s);
    parent = s;
    scarf.push(s);
  }

  const flameMats = Flame.materials();
  const flames = [new Flame(flameMats, 0.13), new Flame(flameMats, 0.71)];
  flames[0].group.position.set(-0.125, -0.31, 0.25);
  flames[1].group.position.set(0.125, -0.31, 0.25);
  body.add(flames[0].group, flames[1].group);
  const glow = glowSprite(0xff8a30, 1.2);
  glow.position.set(0, -0.55, 0.3);
  body.add(glow);

  body.rotation.x = -1.02;
  root.scale.setScalar(1.18);
  return { root, body, armL, armR, legL, legR, scarf, head: null, headBaseScale: 1, flames, flameMats, glow, nozzleY: -0.31, nozzleZ: 0.25 };
}

/** The chaser: Aryan. Low-poly body in a navy zip hoodie over a black tee, with his real face as a cutout head. */
export function buildChaser(mats: Mats, face: FaceArt): CharRig {
  const HOOD = 0x23305c, HOOD_D = 0x1a2446, TEE = 0x101014, JEANS = 0x262a36, SHOE = 0xf2f2f2, SOLE = 0x1a1a1f;
  const SKIN = 0xc48a62, ZIP = 0xc9ceda, STEEL = 0xb9c0cc, RED = 0xe23a3f;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const torso = merge([
    box(0.5, 0.56, 0.3, HOOD),
    box(0.52, 0.07, 0.32, HOOD_D, { y: -0.27 }), // hem
    box(0.035, 0.5, 0.02, ZIP, { y: 0.0, z: -0.155 }), // zip
    box(0.17, 0.13, 0.02, TEE, { y: 0.22, z: -0.156 }), // black tee at the collar
    box(0.3, 0.13, 0.03, HOOD_D, { y: -0.13, z: -0.16 }), // pocket
    box(0.4, 0.2, 0.17, HOOD_D, { y: 0.27, z: 0.17 }), // hood bunched at the back
    box(0.42, 0.1, 0.3, HOOD, { y: 0.31 }), // collar
    cyl(0.085, 0.085, 0.12, 6, SKIN, { y: 0.36 }),
    box(0.43, 0.16, 0.26, JEANS, { y: -0.37 }),
    ...jetpackParts(0x30343f, RED, 0.092, 0.3, -0.12, 0.23),
  ]);
  body.add(new THREE.Mesh(torso, mats.char));

  const sleeve = [
    box(0.15, 0.4, 0.15, HOOD, { y: -0.2 }),
    box(0.16, 0.06, 0.16, HOOD_D, { y: -0.38 }),
    box(0.125, 0.14, 0.125, SKIN, { y: -0.47 }),
  ];
  const armRGeo = merge(sleeve.map((g) => g.clone()));
  // left arm wears the watch
  const armLGeo = merge([
    ...sleeve,
    box(0.14, 0.05, 0.14, 0x15151a, { y: -0.425 }),
    box(0.03, 0.07, 0.09, STEEL, { x: -0.075, y: -0.425 }),
  ]);
  const legGeo = merge([
    box(0.185, 0.52, 0.19, JEANS, { y: -0.26 }),
    box(0.2, 0.11, 0.31, SHOE, { y: -0.57, z: -0.05 }),
    box(0.205, 0.035, 0.32, SOLE, { y: -0.64, z: -0.05 }),
  ]);
  const armL = limb(armLGeo, mats.char, -0.325, 0.2, 0);
  const armR = limb(armRGeo, mats.char, 0.325, 0.2, 0);
  const legL = limb(legGeo, mats.char, -0.125, -0.44, 0);
  const legR = limb(legGeo, mats.char, 0.125, -0.44, 0);
  body.add(armL, armR, legL, legR);

  // the cutout head: an oversized billboard that always faces the camera, anchored at the chin
  // depth-tested (see View.placeHead: it sits just in front of his body along the line of sight)
  const headMat = new THREE.SpriteMaterial({ map: face.texture, transparent: true, depthWrite: false, depthTest: true, fog: false });
  const head = new THREE.Sprite(headMat);
  head.center.set(0.5, face.chin);
  const headH = 1.22;
  head.scale.set(headH * face.aspect, headH, 1);
  head.position.set(0, 0.36, 0.02);
  head.renderOrder = 60;
  body.add(head);

  const flameMats = Flame.materials();
  const flames = [new Flame(flameMats, 0.37), new Flame(flameMats, 0.93)];
  flames[0].group.position.set(-0.102, -0.34, 0.23);
  flames[1].group.position.set(0.102, -0.34, 0.23);
  body.add(flames[0].group, flames[1].group);
  const glow = glowSprite(0xff7030, 1.2);
  glow.position.set(0, -0.55, 0.28);
  body.add(glow);

  body.rotation.x = -0.6;
  root.scale.setScalar(1.15);
  return { root, body, armL, armR, legL, legR, scarf: [], head, headBaseScale: headH, flames, flameMats, glow, nozzleY: -0.34, nozzleZ: 0.23 };
}

// ------------------------------------------------------------------ coins
export function coinGeometry(): THREE.BufferGeometry {
  const rim = 0xe09a00, faceC = 0xffd23f, shine = 0xfff0a0;
  return merge([
    cyl(0.36, 0.36, 0.075, 12, rim, { rx: Math.PI / 2 }),
    cyl(0.3, 0.3, 0.09, 12, faceC, { rx: Math.PI / 2 }),
    cyl(0.14, 0.14, 0.105, 4, shine, { rx: Math.PI / 2, rz: Math.PI / 4 }),
  ]);
}

// ------------------------------------------------------------------ pickups
function extrude(points: [number, number][], depth: number, hex: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return part(g, hex);
}

export interface PickupModels {
  boost: THREE.BufferGeometry;
  shield: THREE.BufferGeometry;
  ring: THREE.BufferGeometry;
}

export function pickupGeometries(): PickupModels {
  const bolt: [number, number][] = [
    [0.1, 0.52], [-0.3, -0.06], [-0.04, -0.06], [-0.14, -0.52], [0.3, 0.1], [0.03, 0.1], [0.26, 0.52],
  ];
  const sh: [number, number][] = [
    [-0.36, 0.4], [0.36, 0.4], [0.36, -0.02], [0.22, -0.3], [0, -0.48], [-0.22, -0.3], [-0.36, -0.02],
  ];
  const shIn: [number, number][] = sh.map(([x, y]) => [x * 0.62, y * 0.62 - 0.01]);
  return {
    boost: merge([extrude(bolt, 0.16, 0xffe14a), extrude(bolt.map(([x, y]) => [x * 0.6, y * 0.6] as [number, number]), 0.2, 0xffffff)]),
    shield: merge([extrude(sh, 0.14, 0x7a4dff), extrude(shIn, 0.18, 0xece2ff)]), // violet (cyan is the colour of the top height)
    ring: part(new THREE.TorusGeometry(0.66, 0.05, 5, 20), 0xffffff),
  };
}

/** Bubble shown around the player while shielded. */
export function shieldBubble(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0xb794ff) }, uPulse: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vF;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vF = 1.0 - abs(dot(n, normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uPulse;
      varying float vF;
      void main() {
        float a = pow(vF, 2.2) * 0.9 + 0.06 + uPulse * 0.25;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 2), mat);
  m.renderOrder = 26;
  m.scale.set(1, 0.9, 1.25);
  return m;
}

export { glowSprite, cone };
