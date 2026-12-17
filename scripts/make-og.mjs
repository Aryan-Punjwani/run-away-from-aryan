// Builds the link-preview image (dist/og-image.jpg, 1200x630) at build time:
// the committed background plate (rendered from the game, no face) + assets/aryan-face.png with the same
// sticker outline the game draws. The result only ever exists in the built site, never in the repository.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = resolve(root, process.argv[2] || 'dist/og-image.jpg');
const plate = JSON.parse(readFileSync(resolve(root, 'scripts/og-plate.json'), 'utf8'));

/** Same construction as buildFaceArt() in src/render/models.ts: white border, thin dark rim. */
async function sticker() {
  const src = sharp(resolve(root, 'assets/aryan-face.png')).ensureAlpha();
  const { data, info } = await src.raw().toBuffer({ resolveWithObject: true });
  const iw = info.width, ih = info.height;
  const R = Math.round(iw * 0.03), D = Math.round(iw * 0.011);
  const pad = R + D + 6;
  const W = iw + pad * 2, H = ih + pad * 2;

  const silhouette = (r, g, b) => {
    const buf = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i += 4) {
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = data[i + 3];
    }
    return { input: buf, raw: { width: iw, height: ih, channels: 4 } };
  };
  const white = silhouette(255, 255, 255), dark = silhouette(0x2b, 0x1d, 0x4d);
  const layers = [];
  const ring = (img, r, n) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      layers.push({ ...img, left: Math.round(pad + Math.cos(a) * r), top: Math.round(pad + Math.sin(a) * r) });
    }
  };
  ring(dark, R + D, 28);
  ring(dark, R + D * 0.5, 20);
  ring(white, R, 28);
  ring(white, R * 0.55, 16);
  layers.push({ ...white, left: pad, top: pad });
  layers.push({ input: data, raw: { width: iw, height: ih, channels: 4 }, left: pad, top: pad });

  const png = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(layers).png().toBuffer();
  return { png, W, H };
}

const { png, W, H } = await sticker();
const f = plate.face;
const h = Math.round(f.h), w = Math.round((f.h * W) / H);
const deg = (-f.rot * 180) / Math.PI; // sprite rotation is counter-clockwise, sharp turns clockwise
const turned = await sharp(await sharp(png).resize(w, h).toBuffer())
  .rotate(deg, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true });

// where the neck anchor ended up after the turn (rotation is about the image centre)
const ax = 0, ay = h * (1 - f.anchorY) - h / 2;
const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
const left = Math.round(f.x - (turned.info.width / 2 + ax * c - ay * s));
const top = Math.round(f.y - (turned.info.height / 2 + ax * s + ay * c));

// soft drop shadow so the cutout sits in the scene
const shadow = await sharp(turned.data).ensureAlpha().linear([0, 0, 0, 0.42], [20, 12, 40, 0]).blur(7).png().toBuffer();

await sharp(resolve(root, 'scripts/og-plate.webp'))
  .composite([
    { input: shadow, left: left + 5, top: top + 9 },
    { input: turned.data, left, top },
  ])
  .jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' })
  .toFile(outFile);
console.log(`link preview written: ${outFile}`);
