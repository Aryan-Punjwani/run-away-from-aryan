// Golden-hour sky dome: gradient, sun, painted far skyline, streaky clouds, first stars.
// Colours are authored and output directly in sRGB so they look exactly as chosen.

import * as THREE from 'three';
import { FOG_COLOR } from './stage';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always at the far plane
}`;

const FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uSunDir;
uniform vec3 uFog;
uniform float uTime;

float hash1(float n) { return fract(sin(n) * 43758.5453123); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec3 gradient(float h) {
  vec3 c0 = uFog;                       // horizon
  vec3 c1 = vec3(1.000, 0.612, 0.435);  // #ff9c6f
  vec3 c2 = vec3(0.949, 0.412, 0.522);  // #f26985
  vec3 c3 = vec3(0.663, 0.318, 0.631);  // #a951a1
  vec3 c4 = vec3(0.337, 0.247, 0.573);  // #563f92
  vec3 c5 = vec3(0.157, 0.149, 0.380);  // #282661
  vec3 c = c0;
  c = mix(c, c1, smoothstep(0.00, 0.07, h));
  c = mix(c, c2, smoothstep(0.05, 0.20, h));
  c = mix(c, c3, smoothstep(0.16, 0.38, h));
  c = mix(c, c4, smoothstep(0.32, 0.62, h));
  c = mix(c, c5, smoothstep(0.55, 1.00, h));
  return c;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = gradient(max(h, 0.0));

  // sun
  float sd = dot(d, uSunDir);
  float ahead = smoothstep(-0.2, 0.9, sd);
  col += vec3(1.0, 0.62, 0.30) * pow(max(sd, 0.0), 5.0) * 0.42;      // wide warm bloom
  col += vec3(1.0, 0.80, 0.45) * pow(max(sd, 0.0), 40.0) * 0.55;     // tight glow
  float disc = smoothstep(0.99835, 0.99875, sd);
  col = mix(col, vec3(1.0, 0.965, 0.80), disc);

  // streaky clouds, lit from below by the sun
  float az = atan(d.x, -d.z);
  if (h > 0.015) {
    vec2 cp = vec2(az * 2.6, h * 21.0);
    float n = vnoise(cp + vec2(uTime * 0.004, 0.0)) * 0.62 + vnoise(cp * 2.7 + 13.0) * 0.38;
    float band = smoothstep(0.02, 0.10, h) * (1.0 - smoothstep(0.34, 0.62, h));
    float m = smoothstep(0.54, 0.80, n) * band;
    vec3 lit = mix(vec3(1.0, 0.72, 0.62), vec3(1.0, 0.90, 0.70), ahead);
    vec3 shade = vec3(0.60, 0.36, 0.62);
    vec3 cc = mix(shade, lit, smoothstep(0.60, 0.92, n) * 0.75 + 0.25 * ahead);
    col = mix(col, cc, m * 0.82);
  }

  // first stars high up
  if (h > 0.42) {
    vec3 q = floor(d * 150.0);
    float s = hash2(q.xz + q.y * 17.0);
    col += vec3(1.0, 0.95, 0.9) * step(0.9972, s) * smoothstep(0.42, 0.8, h) * 0.75;
  }

  // painted far skyline in the haze (two layers) – sits behind the real 3D city
  if (h < 0.11) {
    float a1 = az * 34.0;
    float b1 = hash1(floor(a1)) ;
    float top1 = 0.012 + 0.052 * b1 * b1 + 0.018 * step(0.86, b1);
    float a2 = az * 19.0 + 4.3;
    float b2 = hash1(floor(a2) + 71.0);
    float top2 = 0.006 + 0.036 * b2 * b2;
    vec3 far = mix(uFog, vec3(0.58, 0.33, 0.56), 0.34);
    vec3 near = mix(uFog, vec3(0.45, 0.26, 0.52), 0.52);
    float e1 = fract(a1), e2 = fract(a2);
    float m1 = step(h, top1) * step(0.06, e1) * step(e1, 0.94);
    float m2 = step(h, top2) * step(0.04, e2) * step(e2, 0.96);
    col = mix(col, far, m1 * (0.55 + 0.45 * (1.0 - ahead)));
    col = mix(col, near, m2 * (0.6 + 0.4 * (1.0 - ahead)));
    // a few lit windows in the far skyline
    float w = step(0.93, hash2(floor(vec2(a2 * 5.0, h * 420.0)))) * m2;
    col += vec3(1.0, 0.85, 0.5) * w * 0.35;
  }

  // below the horizon everything dissolves into the haze
  col = mix(col, uFog, smoothstep(0.012, -0.05, h));

  // dither away gradient banding
  col += (hash2(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

export class Sky {
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;

  constructor(sunDir: THREE.Vector3) {
    // raw sRGB components of the fog colour (this shader works directly in sRGB)
    const fr = ((FOG_COLOR >> 16) & 255) / 255, fg = ((FOG_COLOR >> 8) & 255) / 255, fb = (FOG_COLOR & 255) / 255;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(0.16, 0.085, -1).normalize() },
        uFog: { value: new THREE.Vector3(fr, fg, fb) },
        uTime: { value: 0 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    void sunDir;
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  update(camera: THREE.Camera, time: number): void {
    this.mesh.position.copy(camera.position);
    this.mat.uniforms.uTime.value = time;
  }
}
