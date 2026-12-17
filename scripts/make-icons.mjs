// Draws the app icon (a little jetpack over the sunset) and writes every size the page links to.
// Run with `npm run icons`. The outputs in public/ are committed; nothing here uses a photo.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = (f) => resolve(root, 'public', f);
mkdirSync(resolve(root, 'public'), { recursive: true });

const INK = '#1b1530';

/** `rounded`: clip to a rounded square (browser tabs). Home-screen icons are full-bleed squares. */
function icon(rounded) {
  const windows = [];
  const lit = [
    [22, 372], [38, 404], [70, 356], [86, 388], [118, 420], [160, 322], [176, 354], [192, 402], [160, 434],
    [268, 400], [284, 432], [316, 440], [356, 318], [372, 350], [388, 398], [356, 430], [420, 372], [436, 404], [470, 350], [486, 398],
  ];
  for (const [x, y] of lit) windows.push(`<rect x="${x}" y="${y}" width="10" height="14" fill="#ffd97a"/>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4b2a86"/>
      <stop offset="0.34" stop-color="#c2488f"/>
      <stop offset="0.62" stop-color="#ff7d6e"/>
      <stop offset="0.86" stop-color="#ffbe62"/>
      <stop offset="1" stop-color="#ffe39a"/>
    </linearGradient>
    <linearGradient id="flame" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff6c2"/>
      <stop offset="0.4" stop-color="#ffb52e"/>
      <stop offset="1" stop-color="#ff4a2a"/>
    </linearGradient>
    <linearGradient id="tank" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#ffe066"/>
      <stop offset="0.6" stop-color="#ffc93a"/>
      <stop offset="1" stop-color="#f29e1f"/>
    </linearGradient>
    <clipPath id="clip"><rect width="512" height="512" rx="${rounded ? 112 : 0}"/></clipPath>
  </defs>
  <g clip-path="url(#clip)">
    <rect width="512" height="512" fill="url(#sky)"/>
    <circle cx="256" cy="418" r="150" fill="#fff1b8" opacity="0.5"/>
    <path fill="#3a2370" d="M0 512V340h56v-30h46v64h44V292h62v130h44v-64h52v84h44V288h62v96h46v-56h56v184z"/>
    ${windows.join('\n    ')}
    <g transform="rotate(-14 256 250)" stroke="${INK}" stroke-width="15" stroke-linejoin="round" stroke-linecap="round">
      <path d="M150 300h76c-2 52-14 92-38 128-24-36-36-76-38-128z" fill="url(#flame)"/>
      <path d="M286 300h76c-2 52-14 92-38 128-24-36-36-76-38-128z" fill="url(#flame)"/>
      <rect x="214" y="150" width="84" height="76" rx="14" fill="#f4efff"/>
      <rect x="140" y="96" width="96" height="196" rx="46" fill="url(#tank)"/>
      <rect x="276" y="96" width="96" height="196" rx="46" fill="url(#tank)"/>
      <path d="M142 176h92M278 176h92" stroke-width="13" fill="none" stroke="#ff5c7a"/>
      <rect x="156" y="284" width="64" height="26" rx="8" fill="#3b3157"/>
      <rect x="292" y="284" width="64" height="26" rx="8" fill="#3b3157"/>
    </g>
  </g>
</svg>
`;
}

const square = Buffer.from(icon(false));
const round = icon(true);

writeFileSync(out('favicon.svg'), round);
const png = (svg, size, file) => sharp(Buffer.from(svg), { density: 96 }).resize(size, size).png({ compressionLevel: 9 }).toFile(out(file));

await Promise.all([
  png(round, 32, 'favicon-32.png'),
  png(square, 180, 'apple-touch-icon.png'),
  png(square, 192, 'icon-192.png'),
  png(square, 512, 'icon-512.png'),
]);
console.log('icons written to public/');
