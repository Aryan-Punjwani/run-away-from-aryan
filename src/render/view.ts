// Binds the simulation to the scene every frame: camera, characters, coins, pickups, effects.

import * as THREE from 'three';
import { CFG, LANE_X, ROW_Y, speedAt } from '../config';
import { Coin, E, Evt, K, Ob, PICK_BOOST, Pickup } from '../sim/types';
import { DIR_DOWN, DIR_LEFT, DIR_RIGHT, DIR_UP, World } from '../sim/world';
import { City } from './city';
import { Clouds, LaneLights, Particles, PuffClouds, SpeedLines } from './fx';
import { HeightMarks, PlayerRing, RAIL_X, Rails, rowRgb } from './heights';
import { CharRig, FaceArt, Flame, buildChaser, buildPlayer, coinGeometry, glowSprite, pickupGeometries, shieldBubble } from './models';
import { ObstacleKit } from './obstacles';
import { Sky } from './sky';
import { Stage } from './stage';

export type Scene3D = 'menu' | 'play' | 'caught' | 'over';

const COIN_CAP = 260;
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _hc = new THREE.Vector3();
const _hs = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function damp(cur: number, target: number, rate: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}

/** The pilot's sideways lunge into the wall and back: out fast, back with a small overshoot. t in seconds. */
function lunge(t: number): number {
  const OUT = 0.055, BACK = 0.21;
  if (t < 0) return 0;
  if (t < OUT) {
    const k = t / OUT;
    return 1 - (1 - k) * (1 - k);
  }
  const k = (t - OUT) / BACK;
  if (k >= 1) return 0;
  // back past the lane centre a little, then settle
  return (1 - k) * (1 - k) * Math.cos(k * Math.PI * 1.5);
}

/** Corner brackets (the sight), or a bold X drawn in the same square. White, tinted by the material. */
function sightTexture(cross: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const draw = (color: string, width: number): void => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    if (cross) {
      g.moveTo(44, 44); g.lineTo(84, 84);
      g.moveTo(84, 44); g.lineTo(44, 84);
    } else {
      const a = 14, b = 44, e = 114, f = 84;
      g.moveTo(a, b); g.lineTo(a, a); g.lineTo(b, a);
      g.moveTo(f, a); g.lineTo(e, a); g.lineTo(e, b);
      g.moveTo(e, f); g.lineTo(e, e); g.lineTo(f, e);
      g.moveTo(b, e); g.lineTo(a, e); g.lineTo(a, f);
    }
    g.stroke();
  };
  draw('rgba(27,21,48,0.85)', 17);
  draw('#ffffff', 9);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class View {
  stage: Stage;
  world: World;
  sky: Sky;
  city: City;
  clouds: Clouds;
  lines: SpeedLines;
  lights: LaneLights;
  /** Height cues: a coloured frame on every obstacle, rails at the three heights, a ring around the pilot. */
  marks: HeightMarks;
  rails: Rails;
  ring: PlayerRing;
  puffs: PuffClouds;
  sparks: Particles; // additive
  smoke: Particles; // alpha blended
  kit: ObstacleKit;
  player: CharRig;
  chaser: CharRig;
  private coinMesh: THREE.InstancedMesh;
  private pickBoost: THREE.Group[] = [];
  private pickShield: THREE.Group[] = [];
  private bubble: THREE.Mesh;
  private sight: THREE.Mesh;
  private sightX: THREE.Mesh;
  private sightA = 0;
  private sightBad = 0;
  private gate: THREE.Group;
  private gateTex: THREE.CanvasTexture;
  private gateCanvas: HTMLCanvasElement;
  /** What the fly-through banner says (for tests). */
  gateLabel = '';
  private face: FaceArt;

  time = 0;
  scene3d: Scene3D = 'menu';
  private sceneT = 0;

  // camera state
  private camX = 0.1;
  private camY = 1.5;
  private camZ = 6.4;
  private camPitch = -0.1;
  private shift = 0.14; // lens shift: moves the vanishing point up on the start screen
  private bandTop = 0; // free screen space on the start screen (CSS px), between the title and the buttons
  private bandBottom = 0;
  private shiftApplied = -1;
  private fovApplied = -1;
  private aspectApplied = -1;
  private camYaw = 0;
  private camRoll = 0;
  private fov = 54;
  private fovPunch = 0;
  private trauma = 0;

  // character animation state
  private pRoll = 0;
  private pPitch = 0;
  private pWobble = 0;
  private superman = 0;
  private cX = 0;
  private cY = -1;
  private cZ = 20;
  private cSide = -1;
  private cAnger = 0;
  private cShake = 0;
  private cGrab = 0;
  private spin = 0;
  private cScale = 1;
  /**
   * Aryan's chase poses during play (tuned with tests/chaser-probe.mjs so he is always in the lower part
   * of a phone screen, never over the lane ahead). far = normal chase distance, close = after a stumble.
   * z: distance behind you; x: sideways from you; dy: how far below you; yk: how much of your height
   * he follows; s: his size.
   */
  chPose = { far: { z: 4.4, x: 0.7, dy: 0.95, yk: 0.75, s: 0.68 }, close: { z: CFG.CHASER_CLOSE, x: 1.3, dy: 1.05, yk: 0.9, s: 1.12 } };
  /** Wide screens (laptops): you fly lower in the frame, so he sits higher and further to the side. */
  chPoseWide = { far: { z: 4.4, x: 1.5, dy: 0.4, yk: 0.75, s: 0.62 }, close: { z: CFG.CHASER_CLOSE, x: 2.0, dy: 0.7, yk: 0.9, s: 1 } };
  /** For tests: is Aryan drawn this frame. */
  chaserOnScreen = false;
  private menuGap = 0;
  private smokeAcc = 0;
  private boostFx = 0;
  private scroll = 0;
  private lastDist = 0;
  private flameTint = 0;
  /** The face-zoom overlay takes over from the 3D head for a moment. */
  headHidden = false;
  private lightK = 0;
  private cueK = 0; // height cues: 0 on the start screen, 1 in flight
  // wall bump / edge nudge: a view-only offset on the pilot (the sim keeps them in their lane)
  private bumpT = 9;
  private bumpDir = 0;
  private nudgeT = 9;
  private nudgeX = 0;
  private nudgeY = 0;
  private camKick = 0;
  /** For tests: where the pilot is drawn, sideways, relative to where the sim has them. */
  pilotOffsetX = 0;

  constructor(stage: Stage, world: World, face: FaceArt) {
    this.stage = stage;
    this.world = world;
    this.face = face;
    const scene = stage.scene;

    this.sky = new Sky(stage.sunDir);
    scene.add(this.sky.mesh);
    this.city = new City(stage.sunDir);
    scene.add(this.city.group);
    this.clouds = new Clouds();
    scene.add(this.clouds.mesh);
    this.lines = new SpeedLines();
    scene.add(this.lines.mesh);
    this.lights = new LaneLights();
    scene.add(this.lights.mesh);
    this.rails = new Rails();
    this.marks = new HeightMarks();
    this.ring = new PlayerRing();
    scene.add(this.rails.mesh, this.marks.mesh, this.ring.mesh);
    this.puffs = new PuffClouds();
    scene.add(this.puffs.mesh);

    // the sight: a bracket that shows where you will cross the next row, in the colour of the height you
    // are on. A red X on it = that spot is blocked.
    const sightMat = (tex: THREE.Texture): THREE.MeshBasicMaterial =>
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false, opacity: 0 });
    this.sight = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), sightMat(sightTexture(false)));
    this.sightX = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), sightMat(sightTexture(true)));
    (this.sightX.material as THREE.MeshBasicMaterial).color.set(0xff3b52);
    this.sight.renderOrder = 40;
    this.sightX.renderOrder = 41;
    this.sight.visible = this.sightX.visible = false;
    scene.add(this.sight, this.sightX);
    this.sparks = new Particles(360, true);
    this.smoke = new Particles(260, false);
    scene.add(this.smoke.points, this.sparks.points);

    this.kit = new ObstacleKit(stage, face);
    scene.add(this.kit.group);

    this.player = buildPlayer(stage.mats);
    this.chaser = buildChaser(stage.mats, face);
    scene.add(this.player.root, this.chaser.root);

    // coins: one instanced draw call, rewritten every frame from the live list
    const coinMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0xffb300, emissiveIntensity: 0.55 });
    this.coinMesh = new THREE.InstancedMesh(coinGeometry(), coinMat, COIN_CAP);
    this.coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coinMesh.frustumCulled = false;
    this.coinMesh.count = 0;
    scene.add(this.coinMesh);

    // pickups
    const pg = pickupGeometries();
    const mk = (geo: THREE.BufferGeometry, glow: number): THREE.Group => {
      const g = new THREE.Group();
      const icon = new THREE.Mesh(geo, stage.mats.charGlow);
      const ring = new THREE.Mesh(pg.ring, new THREE.MeshBasicMaterial({ color: glow, fog: false }));
      const halo = glowSprite(glow, 3.0);
      (halo.material as THREE.SpriteMaterial).opacity = 0.55;
      g.add(icon, ring, halo);
      g.visible = false;
      scene.add(g);
      return g;
    };
    for (let i = 0; i < 2; i++) {
      this.pickBoost.push(mk(pg.boost, 0xffb020));
      this.pickShield.push(mk(pg.shield, 0xa78bff)); // violet: cyan now means "top height"
    }

    this.bubble = shieldBubble();
    this.bubble.visible = false;
    scene.add(this.bubble);

    // "ARYAN'S BEST" banner you fly under when you pass his score
    this.gateCanvas = document.createElement('canvas');
    this.gateCanvas.width = 1024;
    this.gateCanvas.height = 256;
    this.gateTex = new THREE.CanvasTexture(this.gateCanvas);
    this.gateTex.colorSpace = THREE.SRGBColorSpace;
    this.gate = new THREE.Group();
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 1.9), new THREE.MeshBasicMaterial({ map: this.gateTex, fog: false, side: THREE.DoubleSide }));
    banner.position.y = 4.9;
    const poleMat = new THREE.MeshBasicMaterial({ color: 0xffe14a, fog: false });
    const poleGeo = new THREE.BoxGeometry(0.18, 40, 0.18);
    const pl = new THREE.Mesh(poleGeo, poleMat), pr = new THREE.Mesh(poleGeo, poleMat);
    pl.position.set(-3.8, -14.2, 0);
    pr.position.set(3.8, -14.2, 0);
    const gFace = new THREE.Sprite(new THREE.SpriteMaterial({ map: face.texture, transparent: true, depthWrite: false, fog: false }));
    gFace.scale.set(1.5 * face.aspect, 1.5, 1);
    gFace.position.set(0, 6.5, 0.1);
    this.gate.add(banner, pl, pr, gFace);
    this.gate.visible = false;
    scene.add(this.gate);

    this.bindWorld();
    this.drawGate(world.aryanBest);
  }

  drawGate(best: number): void {
    const g = this.gateCanvas.getContext('2d')!;
    g.fillStyle = '#ffe14a';
    g.fillRect(0, 0, 1024, 256);
    // chequered ends
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 3; x++) {
        g.fillStyle = (x + y) % 2 ? '#1b1530' : '#ffffff';
        g.fillRect(x * 64, y * 64, 64, 64);
        g.fillRect(1024 - 192 + x * 64, y * 64, 64, 64);
      }
    }
    g.fillStyle = '#1b1530';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 84px "Avenir Next", "Arial Black", "Segoe UI Black", Arial, sans-serif';
    g.fillText("ARYAN'S BEST", 512, 86);
    g.font = '900 96px "Avenir Next", "Arial Black", "Segoe UI Black", Arial, sans-serif';
    const num = Math.round(best).toLocaleString('en-US');
    g.fillText(num, 512, 186);
    this.gateLabel = `ARYAN'S BEST ${num}`;
    this.gateTex.needsUpdate = true;
  }

  private bindWorld(): void {
    const w = this.world;
    w.onObSpawn = (o: Ob) => this.kit.acquire(o);
    w.onObRemove = (o: Ob) => this.kit.release(o);
    w.onCoinSpawn = null;
    w.onCoinRemove = null;
    w.onPickSpawn = (p: Pickup) => {
      const pool = p.type === PICK_BOOST ? this.pickBoost : this.pickShield;
      p.view = pool[0].visible ? 1 : 0;
      pool[p.view].visible = true;
    };
    w.onPickRemove = (p: Pickup) => {
      const pool = p.type === PICK_BOOST ? this.pickBoost : this.pickShield;
      if (p.view >= 0) pool[p.view].visible = false;
      p.view = -1;
    };
  }

  /**
   * Put the start-screen camera and Aryan straight where they settle (his face framed between the
   * title and the buttons), so the first frame already looks right instead of gliding into place.
   */
  settleMenu(): void {
    if (this.scene3d !== 'menu') return;
    const cam = this.stage.camera;
    for (let i = 0; i < 60; i++) {
      this.updateChaser(0, 0.25);
      this.updateCamera(0.25, 0);
      this.placeHead();
      cam.updateMatrixWorld();
    }
  }

  /** The start screen tells the camera where the free space is. */
  setMenuBand(top: number, bottom: number): void {
    this.bandTop = top;
    this.bandBottom = bottom;
  }

  // ---------------------------------------------------------------- scene changes
  setScene(s: Scene3D): void {
    if (this.scene3d === s) return;
    this.scene3d = s;
    this.sceneT = 0;
    this.headHidden = false;
    if (s === 'play') {
      this.cGrab = 0;
      this.spin = 0;
      this.cAnger = 0;
      this.player.root.visible = true;
    }
  }

  onRunStart(): void {
    this.sparks.clear();
    this.smoke.clear();
    this.trauma = 0;
    this.fovPunch = 6;
    this.pWobble = 0;
    this.superman = 0;
    this.bumpT = this.nudgeT = 9;
    this.camKick = 0;
    this.gate.visible = false;
    this.bubble.visible = false;
    this.cZ = Math.max(this.cZ, 3.2);
    this.drawGate(this.world.aryanBest);
  }

  addTrauma(t: number): void {
    this.trauma = Math.min(1, this.trauma + t);
  }

  // ---------------------------------------------------------------- events → effects
  onEvent(e: Evt): void {
    const w = this.world;
    const fx = this.stage.effects;
    switch (e.type) {
      case E.Coin: {
        const n = fx > 0.8 ? 4 : 2;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * 6.283, sp = 2.5 + Math.random() * 3;
          this.sparks.spawn(w.px + (Math.random() - 0.5) * 0.3, w.py + (Math.random() - 0.5) * 0.3, -0.2,
            Math.cos(a) * sp, Math.sin(a) * sp + 1, 6, 0.32, 0.34, 0.02, 1, 0.82, 0.25, 0.95, 3);
        }
        break;
      }
      case E.Near: {
        const sx = Math.sign(e.x - w.px) || 1, sy = Math.sign(e.y - w.py);
        for (let i = 0; i < 12; i++) {
          this.sparks.spawn(w.px + sx * 0.5, w.py + sy * 0.3 + (Math.random() - 0.5) * 0.6, -0.5 - Math.random(),
            sx * (1 + Math.random() * 2), (Math.random() - 0.5) * 3, 16 + Math.random() * 14, 0.3, 0.26, 0.03, 0.75, 0.95, 1, 0.9, 1.5);
        }
        this.fovPunch += 2.5;
        break;
      }
      case E.Stumble: {
        this.addTrauma(0.55);
        this.pWobble = 1;
        this.cAnger = 1;
        if (e.a < 0) break; // a wall bump: its own sparks are on the wall (E.WallBump)
        for (let i = 0; i < 16; i++) {
          const a = Math.random() * 6.283, sp = 3 + Math.random() * 6;
          this.sparks.spawn(w.px, w.py, 0, Math.cos(a) * sp, Math.sin(a) * sp, 8 + Math.random() * 8, 0.45, 0.3, 0.04, 1, 0.55, 0.25, 1, 2.5);
        }
        if (e.a === K.Birds) {
          for (let i = 0; i < 14; i++) {
            const a = Math.random() * 6.283, sp = 1 + Math.random() * 4;
            this.smoke.spawn(w.px, w.py, -0.3, Math.cos(a) * sp, Math.sin(a) * sp + 1.5, 10 + Math.random() * 10, 0.9, 0.16, 0.1, 1, 1, 1, 0.95, 1.2, 3);
          }
        }
        break;
      }
      case E.Crash: {
        this.addTrauma(1);
        for (let i = 0; i < 40; i++) {
          const a = Math.random() * 6.283, sp = 4 + Math.random() * 11;
          this.sparks.spawn(w.px, w.py, 0, Math.cos(a) * sp, Math.sin(a) * sp, (Math.random() - 0.3) * 10, 0.7, 0.5, 0.05,
            1, 0.5 + Math.random() * 0.4, 0.2, 1, 2.2, 3);
        }
        for (let i = 0; i < 16; i++) {
          const a = Math.random() * 6.283, sp = 1 + Math.random() * 4;
          this.smoke.spawn(w.px, w.py, 0, Math.cos(a) * sp, Math.sin(a) * sp, (Math.random() - 0.5) * 4, 1.1, 0.5, 2.2, 0.25, 0.2, 0.3, 0.55, 1.5);
        }
        break;
      }
      case E.ShieldBreak: {
        this.addTrauma(0.5);
        for (let i = 0; i < 30; i++) {
          const a = Math.random() * 6.283, b = (Math.random() - 0.5) * 3, sp = 5 + Math.random() * 6;
          this.sparks.spawn(w.px + Math.cos(a) * 0.8, w.py + Math.sin(a) * 0.7, b * 0.4, Math.cos(a) * sp, Math.sin(a) * sp, b * 3 + 6,
            0.6, 0.3, 0.02, 0.72, 0.58, 1, 1, 2.4);
        }
        break;
      }
      case E.Pickup: {
        const boost = e.a === PICK_BOOST;
        for (let i = 0; i < 26; i++) {
          const a = (i / 26) * 6.283, sp = 6 + Math.random() * 3;
          this.sparks.spawn(w.px, w.py, 0, Math.cos(a) * sp, Math.sin(a) * sp, 2, 0.55, 0.36, 0.03,
            boost ? 1 : 0.72, boost ? 0.8 : 0.58, boost ? 0.2 : 1, 1, 2.6);
        }
        this.fovPunch += boost ? 9 : 3;
        break;
      }
      case E.BoostEnd: {
        for (let i = 0; i < 30; i++) {
          const a = (i / 30) * 6.283;
          this.sparks.spawn(w.px + Math.cos(a) * 0.6, w.py + Math.sin(a) * 0.6, -1, Math.cos(a) * 14, Math.sin(a) * 14, -60, 0.5, 0.5, 0.05, 0.6, 0.9, 1, 0.9, 0.5);
        }
        break;
      }
      case E.Smash: {
        this.addTrauma(e.b > 0 ? 0.28 : 0.1);
        const z = Math.min(0, e.z);
        const n = fx > 0.8 ? 16 : 8;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * 6.283, sp = 4 + Math.random() * 9;
          this.sparks.spawn(e.x + (Math.random() - 0.5), e.y + (Math.random() - 0.5), z, Math.cos(a) * sp, Math.sin(a) * sp, w.speed * 0.5,
            0.5, 0.42, 0.04, 1, 0.75, 0.35, 1, 1.5, 4);
        }
        break;
      }
      case E.Strike: {
        this.addTrauma(0.22);
        for (let i = 0; i < 14; i++) {
          this.sparks.spawn(e.x + (Math.random() - 0.5) * 0.6, -3 + Math.random() * 7, e.z, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8,
            w.speed * 0.9, 0.35, 0.3, 0.02, 0.8, 0.92, 1, 1, 1);
        }
        break;
      }
      case E.Escaped:
        this.cShake = 1.5;
        break;
      case E.BoostStart:
        this.boostFx = 1;
        break;
      case E.BeatAryan: {
        for (let i = 0; i < 60; i++) {
          const a = Math.random() * 6.283, sp = 3 + Math.random() * 9;
          const hue = i % 4;
          this.sparks.spawn(w.px, w.py + 1, -4, Math.cos(a) * sp, Math.sin(a) * sp + 3, -8 + Math.random() * 10, 1.4, 0.34, 0.1,
            hue === 0 ? 1 : hue === 1 ? 0.3 : 1, hue === 2 ? 0.4 : 0.9, hue === 3 ? 1 : 0.3, 1, 1.2, 5);
        }
        this.fovPunch += 6;
        break;
      }
      case E.Bump:
        // harmless: a tiny bounce against the edge (top, bottom, or a forgiven touch of a side wall)
        this.pWobble = Math.max(this.pWobble, 0.25);
        this.nudgeT = 0;
        this.nudgeX = e.a === DIR_LEFT ? -1 : e.a === DIR_RIGHT ? 1 : 0;
        this.nudgeY = e.a === DIR_UP ? 1 : e.a === DIR_DOWN ? -1 : 0;
        break;
      case E.WallBump: {
        // shoulder into the building wall: lunge and bounce back, sparks and dust where it hit, a hard shake
        const side = e.a === DIR_LEFT ? -1 : 1;
        this.bumpT = 0;
        this.bumpDir = side;
        this.camKick = side;
        this.addTrauma(0.5);
        this.rails.flash(side);
        const wx = side * (RAIL_X - 0.02), wy = w.py;
        const n = fx > 0.8 ? 22 : 12;
        for (let i = 0; i < n; i++) {
          // sparks spray back off the wall, toward the lane and along the direction of flight
          const up = (Math.random() - 0.5) * 9, back = 6 + Math.random() * 16;
          this.sparks.spawn(wx, wy + (Math.random() - 0.5) * 0.7, -0.1 - Math.random() * 0.5,
            -side * (2 + Math.random() * 7), up, back, 0.34 + Math.random() * 0.22, 0.26, 0.03,
            1, 0.72 + Math.random() * 0.25, 0.3 + Math.random() * 0.3, 1, 2.2, 6);
        }
        const d = fx > 0.8 ? 12 : 7;
        for (let i = 0; i < d; i++) {
          // a puff of masonry dust
          const g = 0.78 + Math.random() * 0.16;
          this.smoke.spawn(wx - side * Math.random() * 0.25, wy + (Math.random() - 0.5) * 0.9, -0.2 - Math.random() * 0.6,
            -side * (0.6 + Math.random() * 2.2), (Math.random() - 0.3) * 2.4, 5 + Math.random() * 9,
            0.5 + Math.random() * 0.3, 0.3, 1.25, g, g * 0.9, g * 0.95, 0.6, 1.6);
        }
        break;
      }
    }
  }

  // ---------------------------------------------------------------- per-frame update
  /** dt is game time (slow-mo aware); rdt is real time for camera easing. */
  update(dt: number, rdt: number): void {
    const w = this.world;
    const stage = this.stage;
    this.time += rdt;
    this.sceneT += rdt;
    const t = this.time;
    const speedK = Math.max(0, Math.min(1, (w.baseSpeed - CFG.V0) / (CFG.VMAX - CFG.V0)));
    const playing = this.scene3d === 'play';
    const menu = this.scene3d === 'menu';

    // ---- world scroll. Scenery has its own odometer so it never jumps when a run restarts.
    let dd = w.dist - this.lastDist;
    this.lastDist = w.dist;
    if (dd < 0 || dd > 60) dd = 0;
    if (menu) dd = rdt * 15;
    this.scroll += dd;
    this.city.update(this.scroll);
    this.clouds.density = stage.effects;
    this.clouds.update(this.scroll);
    this.puffs.update(this.scroll);
    this.kit.update(w.obs, w.dist, t, dt);
    this.lightK = damp(this.lightK, menu ? 0 : 1, 3, rdt);
    this.lights.update(w.dist, this.lightK);
    // height cues: in flight only (they fade as the run ends)
    this.cueK = damp(this.cueK, playing ? 1 : 0, playing ? 6 : 3.5, rdt);
    this.rails.update(w.dist, this.cueK, rdt);
    this.marks.update(w.obs, w.dist, this.cueK);

    // ---- coins
    const coins = w.coins;
    const n = Math.min(coins.length, COIN_CAP);
    const spin = t * 4.2;
    for (let i = 0; i < n; i++) {
      const c: Coin = coins[i];
      const z = -(c.d - w.dist);
      let x = c.x, y = c.y, sc = 1;
      if (c.pull > 0) {
        const k = c.pull * c.pull;
        x += (w.px - x) * k;
        y += (w.py - y) * k;
        sc = 1 - k * 0.5;
      }
      _e.set(0, spin + c.d * 0.37, 0);
      _q.setFromEuler(_e);
      _p.set(x, y + Math.sin(t * 3 + c.d * 0.5) * 0.06, c.pull > 0 ? z * (1 - c.pull) : z);
      _s.setScalar(sc);
      _m.compose(_p, _q, _s);
      this.coinMesh.setMatrixAt(i, _m);
    }
    this.coinMesh.count = n;
    this.coinMesh.instanceMatrix.needsUpdate = true;

    // ---- pickups
    for (let i = 0; i < w.picks.length; i++) {
      const p = w.picks[i];
      if (p.view < 0) continue;
      const g = (p.type === PICK_BOOST ? this.pickBoost : this.pickShield)[p.view];
      g.position.set(p.x, p.y + Math.sin(t * 3.2) * 0.14, -(p.d - w.dist));
      g.children[0].rotation.y = t * 2.6;
      g.children[1].rotation.x = t * 1.7;
      g.children[1].rotation.y = t * 2.3;
      const pulse = 1 + Math.sin(t * 6) * 0.08;
      g.scale.setScalar(pulse * 1.15);
    }

    // ---- "ARYAN'S BEST" gate
    if (w.gateD >= 0 && playing) {
      const gz = -(w.gateD - w.dist);
      this.gate.visible = gz < 12;
      this.gate.position.set(0, 0, gz);
    } else if (!playing) this.gate.visible = false;

    this.updatePlayer(dt, rdt, speedK);
    this.updateChaser(dt, rdt);
    this.updateCamera(rdt, speedK);
    this.placeHead();
    this.updateSight(rdt, playing);
    // the ring takes the colour of the height you are on (the one you just swiped to: it leads the pilot by a few frames)
    const pr = this.player.root.position;
    this.ring.update(pr.x, pr.y, pr.z, w.row, playing && w.alive && this.player.root.visible ? 1 : 0, stage.camera, rdt);

    // ---- effects
    const sk = playing ? speedK : menu ? 0.08 : 0;
    this.lines.update(rdt, Math.max(w.speed, 20), sk, playing ? w.boostK : 0, this.camX * 0.5, this.camY * 0.5);
    this.sparks.setScale(stage.height * stage.dpr, this.fov + this.fovPunch);
    this.smoke.setScale(stage.height * stage.dpr, this.fov + this.fovPunch);
    this.sparks.update(dt, 0);
    this.smoke.update(dt, 0);
    this.sky.update(stage.camera, t);
  }

  private updatePlayer(dt: number, rdt: number, speedK: number): void {
    const w = this.world;
    const r = this.player;
    const t = this.time;
    const playing = this.scene3d === 'play';

    let x = w.px, y = w.py, z = 0;
    if (this.scene3d === 'menu') {
      x = (this.stage.portrait ? 0.6 : 1.7) + Math.sin(t * 0.7) * 0.22;
      y = (this.stage.portrait ? 0.5 : 0.9) + Math.sin(t * 1.3) * 0.14;
    } else y += Math.sin(t * 2.4) * 0.035;

    // wall bump: a sideways lunge into the wall and back. Edge nudge: a tiny bounce. Both are drawn only:
    // the sim never moves the pilot out of their lane.
    this.bumpT += rdt;
    this.nudgeT += rdt;
    let offX = 0, offY = 0, bumpRoll = 0;
    if (playing) {
      const b = lunge(this.bumpT);
      offX += this.bumpDir * b * 0.92;
      bumpRoll = -this.bumpDir * b * 0.55; // leans into the wall, recoils with the bounce
      if (this.nudgeT < 0.17) {
        const k = this.nudgeT / 0.17;
        const n = Math.sin(k * Math.PI) * (1 - k * 0.4) * 0.24;
        offX += this.nudgeX * n;
        offY += this.nudgeY * n;
      }
    }
    this.pilotOffsetX = offX;
    x += offX;
    y += offY;

    // banking into moves, pitching into climbs and dives
    const rollT = playing ? Math.max(-0.75, Math.min(0.75, -w.vx * 0.05)) : Math.sin(t * 0.7 + 1) * 0.12;
    const pitchT = playing ? Math.max(-0.4, Math.min(0.4, w.vy * 0.03)) : 0;
    this.pRoll = damp(this.pRoll, rollT, 16, rdt);
    this.pPitch = damp(this.pPitch, pitchT, 14, rdt);
    this.superman = damp(this.superman, playing && w.boostT > 0 ? 1 : 0, 7, rdt);
    this.pWobble = Math.max(0, this.pWobble - rdt * 1.9);
    const wob = this.pWobble * this.pWobble;

    if (this.scene3d === 'caught' || this.scene3d === 'over') {
      // grabbed: both tumble together
      x = w.px; y = w.py;
      r.root.rotation.set(0, 0, this.spin);
    } else {
      r.root.rotation.set(this.pPitch * 0.5, -this.pRoll * 0.3 + Math.sin(t * 31) * wob * 0.25, this.pRoll + bumpRoll + Math.sin(t * 26) * wob * 0.6);
    }
    r.root.position.set(x, y, z);
    r.body.rotation.x = -1.02 - this.superman * 0.34 + this.pPitch * 0.5;

    // limbs
    const flut = Math.sin(t * 9) * 0.07;
    const sup = this.superman;
    r.armL.rotation.set(0.25 - sup * 0.2, 0, -0.5 + sup * 0.25 - this.pRoll * 0.5 + flut * 0.5);
    r.armR.rotation.set(0.25 - sup * 0.2, 0, 0.5 - sup * 0.25 - this.pRoll * 0.5 - flut * 0.5);
    if (sup > 0.02) {
      // superman pose while boosting: arms forward
      r.armL.rotation.x -= sup * 2.9;
      r.armR.rotation.x -= sup * 2.9;
    }
    r.legL.rotation.set(0.12 + flut + wob * Math.sin(t * 30) * 0.6, 0, -0.06);
    r.legR.rotation.set(0.12 - flut - wob * Math.sin(t * 33) * 0.6, 0, 0.06);
    for (let i = 0; i < r.scarf.length; i++) {
      r.scarf[i].rotation.x = -0.9 + (i === 0 ? 0.3 : 0.15) + Math.sin(t * 13 - i * 1.3) * 0.22;
      r.scarf[i].rotation.y = Math.sin(t * 9 - i * 1.1) * 0.28 + this.pRoll * 0.6;
    }

    // mercy frames blink (not while boosting)
    r.root.visible = !(playing && w.mercyT > 0 && w.boostT <= 0 && Math.sin(t * 42) > 0.25);

    // flames + smoke trail
    const power = this.scene3d === 'menu' ? 0.75 : 0.8 + speedK * 0.5 + w.boostK * 1.3;
    r.flames[0].update(t, power);
    r.flames[1].update(t, power);
    this.boostFx = damp(this.boostFx, playing && w.boostT > 0 ? 1 : 0, 6, rdt);
    if (Math.abs(this.boostFx - this.flameTint) > 0.01) {
      this.flameTint = this.boostFx;
      Flame.tint(r.flameMats, this.boostFx);
      (r.glow.material as THREE.SpriteMaterial).color.setRGB(1 - 0.6 * this.boostFx, 0.42 + 0.4 * this.boostFx, 0.12 + 0.88 * this.boostFx);
    }
    r.glow.scale.setScalar(1.0 + power * 0.4 + Math.sin(t * 40) * 0.08);

    if (r.root.visible || playing) this.trail(r, dt, power, this.boostFx);

    // shield bubble
    this.bubble.visible = playing && w.shield;
    if (this.bubble.visible) {
      this.bubble.position.set(x, y, 0.1);
      this.bubble.rotation.y = t * 0.9;
      (this.bubble.material as THREE.ShaderMaterial).uniforms.uPulse.value = 0.5 + 0.5 * Math.sin(t * 5);
    }
  }

  private trail(r: CharRig, dt: number, power: number, boost: number): void {
    if (dt <= 0) return;
    this.smokeAcc += dt * (26 + power * 22) * this.stage.effects;
    let guard = 0;
    while (this.smokeAcc >= 1 && guard++ < 6) {
      this.smokeAcc -= 1;
      const side = Math.random() < 0.5 ? -0.125 : 0.125;
      _v.set(side, r.nozzleY - 0.35, r.nozzleZ);
      r.body.localToWorld(_v);
      if (boost > 0.3) {
        this.sparks.spawn(_v.x, _v.y, _v.z, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, 16 + Math.random() * 8,
          0.32, 0.5, 0.05, 0.35, 0.8, 1, 0.9, 0.5);
      } else {
        this.sparks.spawn(_v.x, _v.y, _v.z, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8 - 0.6, 9 + Math.random() * 6,
          0.22, 0.3, 0.03, 1, 0.6, 0.2, 0.75, 0.5);
      }
      if (Math.random() < 0.55) {
        this.smoke.spawn(_v.x, _v.y - 0.1, _v.z + 0.4, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6 - 0.3, 10 + Math.random() * 5,
          0.5, 0.2, 0.75, 1, 0.92, 0.86, 0.3, 0.8);
      }
    }
  }

  /**
   * Aryan's cutout face is depth-tested like everything else, so a building or billboard between him and the
   * camera hides all of him (not just his body, leaving a floating face). His own hood and jetpack are between
   * the face's anchor and the camera, though, so the face slides toward the camera along the line of sight and
   * shrinks to match: exactly the same place and size on screen, but in front of his own body.
   */
  private placeHead(): void {
    const head = this.chaser.head;
    if (!head || !this.chaser.root.visible) return;
    const cam = this.stage.camera;
    cam.updateMatrixWorld();
    const sx = head.scale.x, sy = head.scale.y;
    for (let pass = 0; pass < 2; pass++) {
      head.position.set(0, 0.36, 0.02);
      head.scale.set(sx, sy, 1);
      this.chaser.root.updateMatrixWorld(true);
      head.getWorldPosition(_v);
      cam.getWorldPosition(_hc);
      const d = _v.distanceTo(_hc);
      if (d < 1e-3) return;
      const pull = Math.min(0.45, d * 0.5);
      _v.lerp(_hc, pull / d);
      head.parent!.worldToLocal(_v);
      head.position.copy(_v);
      const k = (d - pull) / d;
      head.scale.set(sx * k, sy * k, 1);
      head.updateMatrixWorld();
      if (pass === 1 || this.scene3d !== 'play') break;
      // Keep his whole face on screen while you fly: the camera follows a dive a moment after he does,
      // which could push his chin off the bottom edge. Lift him just enough (in world units at his depth).
      head.getWorldPosition(_v);
      head.getWorldScale(_hs);
      const dist = _v.distanceTo(_hc);
      _v.y -= head.center.y * _hs.y;
      _v.project(cam);
      const lim = -0.93; // about 3.5% of the screen height clear of the bottom edge
      if (_v.y >= lim) break;
      const dy = (lim - _v.y) * dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      this.chaser.root.position.y += dy;
      this.cY += dy;
    }
  }

  private updateChaser(dt: number, rdt: number): void {
    const w = this.world;
    const r = this.chaser;
    const t = this.time;
    const s = this.scene3d;
    this.cAnger = Math.max(0, this.cAnger - rdt * 0.9);
    this.cShake = Math.max(0, this.cShake - rdt);

    let tx: number, ty: number, tz: number;
    let follow = 7;
    let sc = 1; // the far chase pose is drawn smaller, so he reads as "further back"
    if (s === 'menu') {
      // hovering right behind the player, looming into frame
      tx = (this.stage.portrait ? -0.4 : -0.9) + Math.sin(t * 0.9) * 0.08;
      ty = -0.42 + Math.sin(t * 1.7) * 0.1;
      tz = 2.9;
      follow = 3;
    } else if (s === 'caught' || s === 'over') {
      // lunges in and grabs you
      this.cGrab = Math.min(1, this.cGrab + rdt * 3.4);
      const g = this.cGrab * this.cGrab * (3 - 2 * this.cGrab);
      tx = w.px + (this.cX - w.px) * (1 - g) + 0.2 * g;
      ty = w.py + (this.cY - w.py) * (1 - g) - 0.15 * g;
      tz = this.cZ + (0.75 - this.cZ) * g;
      this.cX = tx; this.cY = ty; this.cZ = tz;
      follow = 0;
      if (this.cGrab >= 1) this.spin += rdt * (9 - Math.min(6, this.sceneT * 4));
    } else {
      // Always on screen: low behind you and small while he is far back, up at your shoulder when close.
      // c = how close he is (0 = normal chase distance, 1 = right behind you after a stumble)
      if (w.px > 0.6) this.cSide = -1;
      else if (w.px < -0.6) this.cSide = 1;
      const c = Math.max(0, Math.min(1, (CFG.CHASER_FAR - w.chaserGap) / (CFG.CHASER_FAR - CFG.CHASER_CLOSE)));
      const P = this.stage.portrait ? this.chPose : this.chPoseWide;
      const F = P.far, C = P.close;
      tx = w.px + this.cSide * (F.x + (C.x - F.x) * c);
      ty = (w.py * F.yk - F.dy) * (1 - c) + (w.py * C.yk - C.dy) * c;
      tz = F.z + (C.z - F.z) * c;
      sc = F.s + (C.s - F.s) * c;
      follow = 3 + 3.5 * c;
      // the first moments of a run: swoop from the big start-screen pose to the chase pose quickly,
      // so he never hangs over you and the lane while the camera settles
      if (this.sceneT < 0.7) follow = Math.max(follow, 13);
    }
    const settling = s === 'play' && this.sceneT < 0.7;
    this.cScale = damp(this.cScale, sc, settling ? 13 : 5, rdt);
    r.root.scale.setScalar(this.cScale);
    if (follow > 0) {
      this.cX = damp(this.cX, tx, follow, rdt);
      this.cY = damp(this.cY, ty, follow, rdt);
      this.cZ = damp(this.cZ, tz, s === 'play' ? 12 : 4, rdt);
      // he may lag behind you when you climb (he stays lower, out of the way), but never when you dive:
      // a slow follow there would put him in front of you
      if (s === 'play') this.cY = Math.min(this.cY, ty + 0.1);
    }

    const bob = Math.sin(t * 3.1) * 0.07;
    r.root.position.set(this.cX, this.cY + bob, this.cZ);
    r.root.visible = this.cZ < 13.5;
    this.chaserOnScreen = r.root.visible && !this.headHidden;
    if (!r.root.visible) return;

    const near = Math.max(0, Math.min(1, (9 - this.cZ) / 6));
    const lean = s === 'play' ? near * 0.3 : s === 'menu' ? 0.12 : 0.35;
    if (s === 'caught' || s === 'over') r.root.rotation.set(0, 0, this.spin);
    else r.root.rotation.set(0, (w.px - this.cX) * -0.12, (w.px - this.cX) * -0.1 + Math.sin(t * 2.3) * 0.05);
    r.body.rotation.x = -0.6 - lean;

    // right arm reaches for you; left arm trails. Fist shake when you get away.
    const reach = s === 'menu' ? 0.55 + Math.sin(t * 2) * 0.1 : s === 'play' ? 0.5 + near * 0.5 : 1;
    if (this.cShake > 0) {
      r.armR.rotation.set(-2.5, 0, 0.5 + Math.sin(t * 26) * 0.45);
    } else {
      r.armR.rotation.set(-2.6 * reach + Math.sin(t * 6.3) * 0.12 * near, 0, 0.18 + Math.sin(t * 5) * 0.05);
    }
    r.armL.rotation.set(0.35 - (s === 'caught' || s === 'over' ? 2.6 * this.cGrab : 0), 0, -0.42 + Math.sin(t * 4.1) * 0.06);
    const flut = Math.sin(t * 8) * 0.08;
    r.legL.rotation.set(0.2 + flut, 0, -0.05);
    r.legR.rotation.set(0.2 - flut, 0, 0.05);

    // the cutout head: wobbles like a sign on a stick, swells when he is furious
    const head = r.head!;
    const angry = this.cAnger;
    const hs = r.headBaseScale * (1 + angry * 0.28 + Math.sin(t * 11) * 0.02 * (1 + near) + (s === 'caught' ? this.cGrab * 0.25 : 0));
    head.scale.set(hs * this.face.aspect, hs, 1);
    // (while they tumble together his body spins but the face stays upright: it is a cutout, after all)
    head.material.rotation = Math.sin(t * 3.4) * 0.07 + (w.px - this.cX) * -0.05 + Math.sin(t * 38) * angry * 0.1;
    head.visible = !this.headHidden;

    const power = 0.9 + near * 0.5;
    r.flames[0].update(t + 3, power);
    r.flames[1].update(t + 7, power);
    r.glow.scale.setScalar(1.15 + Math.sin(t * 37) * 0.1);
    if (r.root.visible && (s === 'play' || s === 'menu') && this.cZ < 10) {
      // his own smoke trail
      if (Math.random() < 0.5 * this.stage.effects && dt > 0) {
        _v.set(Math.random() < 0.5 ? -0.125 : 0.125, r.nozzleY - 0.35, r.nozzleZ);
        r.body.localToWorld(_v);
        this.sparks.spawn(_v.x, _v.y, _v.z, (Math.random() - 0.5) * 0.8, -0.8, 7 + Math.random() * 5, 0.2, 0.3, 0.03, 1, 0.5, 0.2, 0.7, 0.5);
      }
    }
  }

  private updateCamera(rdt: number, speedK: number): void {
    const w = this.world;
    const cam = this.stage.camera;
    const s = this.scene3d;
    let tx: number, ty: number, tz: number, pitch: number, yaw: number, fovT: number, rate = 9, shiftT = 0;
    const base = this.stage.baseFov();
    const portrait = this.stage.portrait;

    if (s === 'menu') {
      // just behind and above them, with the vanishing point shifted up so both sit clear of the buttons
      tx = portrait ? 0.1 : -1.7;
      ty = 1.5 + Math.sin(this.time * 0.5) * 0.06;
      tz = 6.4;
      pitch = -0.1;
      yaw = 0;
      fovT = base + (portrait ? 10 : 6);
      shiftT = portrait ? 0.14 : 0.03;
      rate = 3;
      if (portrait && this.bandBottom > this.bandTop) {
        // Phones come in every height (and browser toolbars eat into it): frame Aryan's face in the
        // gap between the title and the buttons, zooming out a little when that gap is small.
        const H = this.stage.height;
        const band = Math.max(80, this.bandBottom - this.bandTop);
        const zoom = Math.max(0.7, Math.min(1, band / (0.3 * H)));
        fovT = (2 * Math.atan(Math.tan(((base + 10) * Math.PI) / 360) / zoom) * 180) / Math.PI;
        _v.set(-0.4, -0.42 + 0.95, 2.9).project(cam);
        const yNow = (-_v.y * 0.5 + 0.5) * H;
        const yWant = this.bandTop + band * 0.5;
        const cur = this.shiftApplied > -0.5 ? this.shiftApplied : this.shift;
        shiftT = Math.max(-0.04, Math.min(0.32, cur + (yNow - yWant) / H));
      }
    } else if (s === 'caught' || s === 'over') {
      tx = w.px * 0.85;
      ty = w.py * 0.9 + 1.3;
      tz = 5.8;
      pitch = -0.13;
      yaw = 0;
      fovT = base - 4;
      shiftT = s === 'over' && portrait ? 0.1 : 0;
      rate = 5;
    } else {
      tx = w.px * 0.62;
      ty = w.py * 0.72 + 3.0;
      tz = 10;
      pitch = -0.15 - w.py * 0.004;
      yaw = -w.vx * 0.0013;
      fovT = base + 9 * speedK + 11 * w.boostK;
      rate = 11;
    }
    this.camX = damp(this.camX, tx, rate, rdt);
    this.camY = damp(this.camY, ty, rate, rdt);
    this.camZ = damp(this.camZ, tz, s === 'play' ? 5 : 4, rdt);
    this.camPitch = damp(this.camPitch, pitch, 6, rdt);
    this.camYaw = damp(this.camYaw, yaw, 8, rdt);
    this.camRoll = damp(this.camRoll, s === 'play' ? -w.vx * 0.003 : 0, 8, rdt);
    this.fovPunch = damp(this.fovPunch, 0, 5, rdt);
    this.fov = damp(this.fov, fovT, 4, rdt);
    this.shift = damp(this.shift, shiftT, 5, rdt);
    if (Math.abs(this.shift - shiftT) < 0.0008) this.shift = shiftT;
    this.trauma = Math.max(0, this.trauma - rdt * 1.6);

    const sh = this.trauma * this.trauma;
    const t = this.time;
    // a wall bump shoves the camera toward the wall for a moment, on top of the shake
    this.camKick = damp(this.camKick, 0, 9, rdt);
    const kick = s === 'play' ? this.camKick * 0.22 : 0;
    const sx = (Math.sin(t * 71.3) + Math.sin(t * 43.7 + 1.3)) * 0.5 * sh * 0.4 + kick;
    const sy = (Math.sin(t * 63.1 + 2.1) + Math.sin(t * 37.9)) * 0.5 * sh * 0.36;
    cam.position.set(this.camX + sx, this.camY + sy, this.camZ);
    cam.rotation.set(this.camPitch + sy * 0.03, this.camYaw + sx * 0.022, this.camRoll + Math.sin(t * 55) * sh * 0.045);

    // projection: logical FOV for the visible window, widened to the full frame when the lens is shifted
    const W = this.stage.width, H = this.stage.height;
    const f = Math.min(112, this.fov + this.fovPunch);
    const k = 1 + 2 * this.shift;
    const aspect = W / (H * k);
    if (Math.abs(f - this.fovApplied) > 0.01 || this.shift !== this.shiftApplied || aspect !== this.aspectApplied) {
      this.fovApplied = f;
      this.shiftApplied = this.shift;
      this.aspectApplied = aspect;
      if (this.shift > 0.0005) {
        cam.fov = (2 * Math.atan(Math.tan((f * Math.PI) / 360) * k) * 180) / Math.PI;
        cam.aspect = aspect;
        cam.setViewOffset(W, H * k, 0, H * 2 * this.shift, W, H);
      } else {
        cam.fov = f;
        cam.aspect = W / H;
        if (cam.view) cam.clearViewOffset();
      }
      cam.updateProjectionMatrix();
    }
  }

  /** The sight sits on the next row of obstacles, in the cell you are heading for. */
  private updateSight(rdt: number, playing: boolean): void {
    const w = this.world;
    let show = 0, bad = 0, z = 0;
    if (playing && w.alive) {
      const rows = w.course.rows;
      for (let i = w.course.rowHead; i < rows.length; i++) {
        const r = rows[i];
        const toGo = r.front - CFG.PHZ - w.dist;
        if (toGo <= 0.5 || r.mask === 0) continue;
        if (toGo > 150) break;
        z = -toGo;
        // (it fades as the row arrives: by then it would only sit on top of the pilot and their ring)
        show = toGo > 110 ? (150 - toGo) / 40 : toGo < 13 ? Math.max(0, (toGo - 4) / 9) : 1;
        bad = (r.mask >> (w.row * 3 + w.lane)) & 1;
        break;
      }
    }
    this.sightA = damp(this.sightA, show, show > this.sightA ? 14 : 30, rdt);
    this.sightBad = damp(this.sightBad, bad, 26, rdt);
    const on = this.sightA > 0.02;
    this.sight.visible = on;
    this.sightX.visible = on && this.sightBad > 0.05;
    if (!on) return;
    const x = LANE_X[w.lane], y = ROW_Y[w.row];
    const far = Math.sqrt(Math.max(1, -z / 45));
    const pulse = 1 + this.sightBad * 0.12 * Math.sin(this.time * 18);
    const m = this.sight.material as THREE.MeshBasicMaterial;
    // the bracket has the colour of the height it sits on; blocked = a red X across it
    const rc = rowRgb(w.row);
    m.color.setRGB(rc[0], rc[1], rc[2], THREE.SRGBColorSpace);
    m.opacity = this.sightA * (0.78 + 0.2 * this.sightBad);
    this.sight.position.set(x, y, z);
    this.sight.scale.setScalar(far * pulse);
    const mx = this.sightX.material as THREE.MeshBasicMaterial;
    mx.opacity = this.sightA * this.sightBad;
    this.sightX.position.set(x, y, z);
    this.sightX.scale.setScalar(far * pulse);
  }

  /** Screen position (CSS px) of the player, for floating score pops. */
  playerScreenPos(out: { x: number; y: number }): void {
    _v.set(this.world.px, this.world.py, 0);
    _v.project(this.stage.camera);
    out.x = (_v.x * 0.5 + 0.5) * this.stage.width;
    out.y = (-_v.y * 0.5 + 0.5) * this.stage.height;
  }

  /** Screen position (CSS px) of Aryan's head, used to launch the face-zoom overlay. */
  chaserScreenPos(out: { x: number; y: number }): void {
    _v.set(0, 0.6, 0);
    this.chaser.body.localToWorld(_v);
    _v.project(this.stage.camera);
    out.x = (_v.x * 0.5 + 0.5) * this.stage.width;
    out.y = (-_v.y * 0.5 + 0.5) * this.stage.height;
  }

  /**
   * Compile every shader, upload every texture and actually draw every model once before the
   * first run. Drawing matters: phones build the GPU pipeline for a material the first time it
   * is really drawn, and that would otherwise be a hitch the first time each obstacle shows up.
   */
  prewarm(): void {
    const hidden: THREE.Object3D[] = [];
    const culled: THREE.Object3D[] = [];
    this.stage.scene.traverse((o) => {
      if (!o.visible) {
        o.visible = true;
        hidden.push(o);
      }
      if (o.frustumCulled) {
        o.frustumCulled = false;
        culled.push(o);
      }
    });
    const coins = this.coinMesh.count;
    if (coins === 0) this.coinMesh.count = 1;
    this.marks.warm();
    try {
      this.stage.renderer.compile(this.stage.scene, this.stage.camera);
      this.stage.render();
    } catch {
      /* ignore */
    }
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    this.coinMesh.count = coins;
    this.marks.update(this.world.obs, this.world.dist, 0);
  }
}

export { UP, speedAt };
