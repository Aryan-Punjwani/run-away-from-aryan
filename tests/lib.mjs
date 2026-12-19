// Small helpers shared by the browser test scripts.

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
export const rect = (page, sel) => page.evaluate((s) => {
  const b = document.querySelector(s).getBoundingClientRect();
  return { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
}, sel);
