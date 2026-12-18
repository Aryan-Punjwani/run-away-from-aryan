// Dev tool: renders the link-preview background ("plate") from the running game, WITHOUT Aryan's face,
// and records where the face goes. `scripts/make-og.mjs` then adds assets/aryan-face.png at build time,
// so the repository never holds a second image of him.
//
//   npm run dev            (in another terminal)
//   node tests/og-plate.mjs [url] [previewOut.png]
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import sharp from 'sharp';

const url = process.argv[2] || 'http://localhost:5173/';
const preview = process.argv[3] || '';
const W = 1200, H = 630;

const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url + '?debug', { waitUntil: 'load' });
await page.waitForFunction(() => window.__jf && window.__jf.game.state === 'menu');
await page.addStyleTag({ content: `
  #menu-bottom, #btn-mute, #loading { display: none !important; }
  #title { margin: 30px 0 0 56px !important; padding: 0 !important; }
  #title .t1, #title .t2 { font-size: 104px !important; -webkit-text-stroke-width: 13px !important; }
  #title .t3 { font-size: 50px !important; margin-left: -0.2em !important; }
  #title .tag { font-size: 33px !important; margin-top: 26px !important; max-width: 560px; line-height: 1.22 !important; text-align: left !important; }
  #og-pill { position: fixed; left: 62px; bottom: 54px; z-index: 50; padding: 15px 28px 17px; border-radius: 999px; background: #ffd23f; color: #1b1530;
    font: 900 30px/1 ui-rounded, 'Arial Rounded MT Bold', 'Segoe UI', system-ui, sans-serif; letter-spacing: 0.05em; border: 4px solid #1b1530; box-shadow: 0 7px 0 #1b1530; }
` });
await page.evaluate(() => {
  const p = document.createElement('div');
  p.id = 'og-pill';
  p.textContent = 'PLAY FREE IN YOUR BROWSER';
  document.body.appendChild(p);
});

const face = await page.evaluate(() => {
  const j = window.__jf, g = j.game, v = g.view, cam = g.stage.camera;
  j.manual(true);
  j.tick(1 / 60, 400); // let the camera and both characters settle
  // step until the head is tilted a little to the left: it reads as attitude
  for (let i = 0; i < 240; i++) {
    j.tick(1 / 60);
    if (v.chaser.head.material.rotation > 0.055) break;
  }
  const head = v.chaser.head;
  // punch in on the two of them (a crop of the same view, so the perspective does not change)
  const Z = 1.27, W = window.innerWidth, H = window.innerHeight;
  cam.aspect = W / H;
  cam.fov = 50;
  cam.setViewOffset(W * Z, H * Z, 196, H * (Z - 1) - 6, W, H);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  const P = head.getWorldPosition(head.position.clone());
  const S = head.getWorldScale(head.scale.clone());
  const up = head.position.clone().set(0, 1, 0).applyQuaternion(cam.quaternion);
  const top = P.clone().addScaledVector(up, S.y);
  const a = P.clone().project(cam), b = top.project(cam);
  const sx = (n) => (n.x * 0.5 + 0.5) * window.innerWidth, sy = (n) => (-n.y * 0.5 + 0.5) * window.innerHeight;
  const out = {
    // anchor = the point on the sticker that sits on the neck; h = full sticker height in px
    x: +sx(a).toFixed(1), y: +sy(a).toFixed(1), h: +Math.hypot(sx(b) - sx(a), sy(b) - sy(a)).toFixed(1),
    rot: +head.material.rotation.toFixed(4), anchorY: +head.center.y.toFixed(4),
  };
  v.headHidden = true;
  head.visible = false;
  g.stage.render();
  return out;
});
console.log('face placement', JSON.stringify(face));

const shot = await page.screenshot({ type: 'png' });
await sharp(shot).webp({ quality: 92 }).toFile('scripts/og-plate.webp');
writeFileSync('scripts/og-plate.json', JSON.stringify({ width: W, height: H, face }, null, 2) + '\n');
console.log('wrote scripts/og-plate.webp + scripts/og-plate.json');
if (preview) await sharp(shot).toFile(preview);
await browser.close();
