// The three height colours must be told apart at a glance by everyone: by hue for most players, and by
// brightness alone for players who see no colour difference.  Run: npm run test:colors
//
// Each colour is pushed through the standard simulations of the three kinds of colour blindness
// (Machado, Oliveira & Fernandes 2009, full severity) and through plain grey, and every pair must stay
// clearly apart (CIE Lab distance; 2.3 is "just noticeable", so 20+ is unmistakable).

import { ROW_COLORS, ROW_CSS, ROW_NAMES } from '../src/config';

type V3 = [number, number, number];
let failures = 0, checks = 0;
function check(name: string, ok: boolean, detail = ''): void {
  checks++;
  if (!ok) failures++;
  console.log(`  ${ok ? '✔' : '✖'} ${name}${detail ? `  (${detail})` : ''}`);
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hexLin = (hex: number): V3 => [toLinear(((hex >> 16) & 255) / 255), toLinear(((hex >> 8) & 255) / 255), toLinear((hex & 255) / 255)];
const mul = (m: number[][], v: V3): V3 => m.map((r) => Math.min(1, Math.max(0, r[0] * v[0] + r[1] * v[1] + r[2] * v[2]))) as V3;
const lum = (v: V3): number => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
function lab(v: V3): V3 {
  const x = (0.4124564 * v[0] + 0.3575761 * v[1] + 0.1804375 * v[2]) / 0.95047;
  const y = 0.2126729 * v[0] + 0.7151522 * v[1] + 0.072175 * v[2];
  const z = (0.0193339 * v[0] + 0.119192 * v[1] + 0.9503041 * v[2]) / 1.08883;
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const dE = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const SIMS: Record<string, number[][] | null> = {
  'typical vision': null,
  'protanopia (no red cones)': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  'deuteranopia (no green cones)': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  'tritanopia (no blue cones)': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

const cols = ROW_COLORS.map((h) => hexLin(h));
const PAIRS: [number, number][] = [[0, 1], [1, 2], [0, 2]];

console.log('\nThe three heights');
for (let r = 2; r >= 0; r--) {
  console.log(`  ${ROW_NAMES[r].padEnd(4)} ${ROW_CSS[r]}  brightness L* ${lab(cols[r])[0].toFixed(0)}  (relative luminance ${lum(cols[r]).toFixed(2)})`);
}
check('config: three names, three colours, CSS strings match the numbers', ROW_NAMES.join() === 'LOW,MID,TOP' && ROW_COLORS.length === 3
  && ROW_CSS.every((c, i) => c.toLowerCase() === '#' + ROW_COLORS[i].toString(16).padStart(6, '0')));

console.log('\nTold apart by colour');
for (const [name, m] of Object.entries(SIMS)) {
  const seen = cols.map((c) => lab(m ? mul(m, c) : c));
  const d = PAIRS.map(([a, b]) => dE(seen[a], seen[b]));
  check(`${name}: every pair is far apart`, Math.min(...d) >= 20,
    PAIRS.map(([a, b], i) => `${ROW_NAMES[a]}/${ROW_NAMES[b]} ${d[i].toFixed(0)}`).join(', ') + '; need 20+');
}

console.log('\nTold apart by brightness alone (no colour at all)');
{
  const L = cols.map((c) => lab(c)[0]);
  const d = PAIRS.map(([a, b]) => Math.abs(L[a] - L[b]));
  check('every pair differs in brightness, not just hue', Math.min(...d) >= 10,
    PAIRS.map(([a, b], i) => `${ROW_NAMES[a]}/${ROW_NAMES[b]} ΔL* ${d[i].toFixed(0)}`).join(', ') + '; need 10+');
  check('the order is unmistakable: MID is the brightest, LOW the darkest', L[1] > L[2] && L[2] > L[0], `LOW ${L[0].toFixed(0)} < TOP ${L[2].toFixed(0)} < MID ${L[1].toFixed(0)}`);
}

console.log('\nAgainst the scene (each frame also has a dark rim, so these are a floor, not the whole story)');
{
  const scene: Record<string, number> = { 'sunset sky (horizon)': 0xf7a676, 'sunset sky (pink, high)': 0xff9fb4, 'city in dusk': 0x33295f, 'dark ink (rim, HUD)': 0x1b1530 };
  for (const [name, hex] of Object.entries(scene)) {
    const bg = lab(hexLin(hex));
    const d = cols.map((c) => dE(lab(c), bg));
    check(`every height colour stands out on: ${name}`, Math.min(...d) >= 25, d.map((x, i) => `${ROW_NAMES[i]} ${x.toFixed(0)}`).join(', ') + '; need 25+');
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) {
  console.error(`${failures} FAILURE(S)`);
  process.exit(1);
}
