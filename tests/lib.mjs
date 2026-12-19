// Small helpers shared by the browser test scripts.

/**
 * A challenge link code built byte by byte, the way somebody with the source code could make one:
 *   [course version] [score, varint] [seed, 4 bytes] [nickname, UTF-8] [checksum, 3 bytes] → URL-safe base64
 * Nothing is cleaned or checked here (that is the game's job), so tests can send it awkward names.
 */
export function forge({ name, score, seed, version = 1 }) {
  const bytes = [version & 255];
  let v = score;
  do { let b = v % 128; v = Math.floor(v / 128); if (v > 0) b |= 128; bytes.push(b); } while (v > 0);
  bytes.push(seed >>> 24, (seed >>> 16) & 255, (seed >>> 8) & 255, seed & 255);
  bytes.push(...Buffer.from(name, 'utf8'));
  let h = 0x811c9dc5;
  for (const ch of 'run-away-from-aryan:challenge') { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  for (const b of bytes) { h ^= b; h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; h >>>= 0;
  bytes.push((h >>> 16) & 255, (h >>> 8) & 255, h & 255);
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const rot13 = (t) => t.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));

export const fmt = (n) => Math.floor(n).toLocaleString('en-US');

/** A finger tap through the browser's real input pipeline (Chromium): down, a short hold, up. */
export async function tapAt(cdp, x, y, opts = {}) {
  const { hold = 45, slide = 0 } = opts;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  if (slide) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + slide, y: y + slide * 0.4 }] });
  if (hold) await new Promise((r) => setTimeout(r, hold));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** A finger swipe through the browser's real input pipeline (Chromium). */
export async function swipe(cdp, dir, opts = {}) {
  const { x = 195, y = 520, len = 60, steps = 3, end = true } = opts;
  const d = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (d[0] * len * i) / steps, y: y + (d[1] * len * i) / steps }] });
  }
  if (end) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** Where an element is on screen (CSS px). */
/** The same, once the element has stopped moving (things pop in with a short animation): two equal frames in a row. */
export const settled = (page, sel) => page.evaluate((s) => new Promise((done) => {
  const read = () => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, cx: b.left + b.width / 2, cy: b.top + b.height / 2 }; };
  let last = read(), same = 0;
  const t0 = performance.now();
  const f = () => {
    const now = read();
    same = Math.abs(now.x - last.x) + Math.abs(now.y - last.y) + Math.abs(now.w - last.w) < 0.05 ? same + 1 : 0;
    last = now;
    if (same >= 3 || performance.now() - t0 > 2500) done(now); else requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}), sel);

export const rect = (page, sel) => page.evaluate((s) => {
  const b = document.querySelector(s).getBoundingClientRect();
  return { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
}, sel);
