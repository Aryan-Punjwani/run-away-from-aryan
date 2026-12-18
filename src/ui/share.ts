// "Share your score": draws a score card image on a canvas and hands it to the native share sheet.
// Falls back to a dialog with the image, a save button and copyable text.

import { GAME_URL_FALLBACK } from '../config';
import { prettyDate } from '../core/daily';
import { Rng } from '../core/rng';
import { fmt, Mode } from './ui';

export interface CardData {
  score: number;
  mode: Mode;
  dateKey: string;
  beatAryan: boolean;
  isBest: boolean;
}

const W = 1080, H = 1350;
const INK = '#1b1530';
const FONT = 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** The public address of the game (no query string), e.g. https://name.github.io/run-away-from-aryan/ */
export function gameUrl(): string {
  try {
    const { protocol, host, pathname } = window.location;
    if (protocol.startsWith('http')) {
      let p = pathname.replace(/index\.html$/, '');
      if (!p.endsWith('/')) p += '/';
      return `${protocol}//${host}${p}`;
    }
  } catch {
    /* fall through */
  }
  return GAME_URL_FALLBACK;
}

export function shareText(score: number): string {
  return `I scored ${fmt(score)} in Run Away From Aryan 🚀 Can you escape? ${gameUrl()}`;
}

function text(
  g: CanvasRenderingContext2D, s: string, x: number, y: number, px: number, fill: string,
  stroke = 0, italic = false, maxW = 0,
): void {
  g.font = `${italic ? 'italic ' : ''}900 ${px}px ${FONT}`;
  if (maxW > 0) {
    const w = g.measureText(s).width;
    if (w > maxW) g.font = `${italic ? 'italic ' : ''}900 ${Math.floor((px * maxW) / w)}px ${FONT}`;
  }
  if (stroke > 0) {
    g.lineJoin = 'round';
    g.lineWidth = stroke;
    g.strokeStyle = INK;
    g.strokeText(s, x, y);
    g.strokeText(s, x, y + stroke * 0.28); // hard drop shadow
  }
  g.fillStyle = fill;
  g.fillText(s, x, y);
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function limb(g: CanvasRenderingContext2D, pts: number[], width: number, color: string): void {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    g.beginPath();
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.lineWidth = pass === 0 ? width + 14 : width;
    g.strokeStyle = pass === 0 ? INK : color;
    g.stroke();
  }
}

function flame(g: CanvasRenderingContext2D, x: number, y: number, len: number, wide: number): void {
  const grd = g.createLinearGradient(x, y, x, y + len);
  grd.addColorStop(0, '#fff6b0');
  grd.addColorStop(0.3, '#ffc93a');
  grd.addColorStop(0.75, '#ff7a2a');
  grd.addColorStop(1, 'rgba(255,90,40,0)');
  g.fillStyle = grd;
  g.beginPath();
  g.moveTo(x - wide, y);
  g.quadraticCurveTo(x - wide * 1.25, y + len * 0.5, x, y + len);
  g.quadraticCurveTo(x + wide * 1.25, y + len * 0.5, x + wide, y);
  g.closePath();
  g.fill();
}

/** Cartoon Aryan: cutout head on a navy-hoodie body with a red jetpack. Origin = centre of the chest. */
function drawAryan(g: CanvasRenderingContext2D, face: HTMLCanvasElement, x: number, y: number, s: number, tilt: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(tilt);
  g.scale(s, s);
  const HOOD = '#23305c', HOOD_D = '#1a2446', JEANS = '#262a36', SKIN = '#c48a62', RED = '#e23a3f';
  // jetpack + flames behind everything
  flame(g, -128, 150, 330, 44);
  flame(g, 128, 150, 330, 44);
  for (const sx of [-1, 1]) {
    g.fillStyle = INK;
    roundRect(g, sx * 128 - 55, -132, 110, 292, 46); g.fill();
    g.fillStyle = RED;
    roundRect(g, sx * 128 - 43, -120, 86, 268, 38); g.fill();
    g.fillStyle = '#ff8a8a';
    roundRect(g, sx * 128 - 30, -108, 22, 120, 11); g.fill();
    g.fillStyle = '#3a3f52';
    roundRect(g, sx * 128 - 34, 128, 68, 40, 10); g.fill();
  }
  // legs trailing
  limb(g, [-52, 150, -76, 330, -64, 420], 74, JEANS);
  limb(g, [52, 150, 60, 330, 96, 410], 74, JEANS);
  limb(g, [-66, 440, -40, 468], 62, '#f2f2f2');
  limb(g, [100, 430, 132, 452], 62, '#f2f2f2');
  // left arm (with the watch) hangs back
  limb(g, [-116, -76, -196, 30, -214, 122], 70, HOOD);
  limb(g, [-216, 132, -218, 140], 58, SKIN);
  limb(g, [-208, 96, -221, 98], 20, '#c9ceda');
  // torso
  g.fillStyle = INK;
  roundRect(g, -137, -147, 274, 320, 66); g.fill();
  g.fillStyle = HOOD;
  roundRect(g, -125, -135, 250, 296, 56); g.fill();
  g.fillStyle = HOOD_D;
  roundRect(g, -125, 112, 250, 49, 24); g.fill();
  roundRect(g, -76, 20, 152, 62, 20); g.fill();
  // black tee at the collar + zip
  g.fillStyle = '#101014';
  g.beginPath(); g.moveTo(-50, -135); g.lineTo(50, -135); g.lineTo(0, -52); g.closePath(); g.fill();
  g.fillStyle = '#c9ceda';
  g.fillRect(-5, -56, 10, 216);
  // hood
  g.fillStyle = INK;
  roundRect(g, -100, -176, 200, 70, 34); g.fill();
  g.fillStyle = HOOD_D;
  roundRect(g, -89, -165, 178, 50, 25); g.fill();
  // right arm reaching forward to grab
  limb(g, [116, -80, 214, -150, 292, -252], 70, HOOD);
  limb(g, [300, -264, 304, -270], 62, SKIN);
  // the head: his real face, oversized, with its sticker outline
  const fh = 470, fw = fh * (face.width / face.height);
  g.save();
  g.translate(0, -150);
  g.rotate(-0.1);
  g.drawImage(face, -fw / 2, -fh * 0.93, fw, fh);
  g.restore();
  g.restore();
}

/** The player, small, getting away. */
function drawPilot(g: CanvasRenderingContext2D, x: number, y: number, s: number, tilt: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(tilt);
  g.scale(s, s);
  flame(g, -34, 70, 190, 22);
  flame(g, 34, 70, 190, 22);
  for (const sx of [-1, 1]) {
    g.fillStyle = INK; roundRect(g, sx * 34 - 26, -52, 52, 130, 20); g.fill();
    g.fillStyle = '#ffc61a'; roundRect(g, sx * 34 - 18, -44, 36, 114, 14); g.fill();
  }
  limb(g, [-20, 60, -26, 150], 34, '#f5f7ff');
  limb(g, [20, 60, 30, 146], 34, '#f5f7ff');
  limb(g, [-44, -30, -86, 30], 30, '#f5f7ff');
  limb(g, [44, -30, 92, -76], 30, '#f5f7ff');
  g.fillStyle = INK; roundRect(g, -55, -62, 110, 140, 30); g.fill();
  g.fillStyle = '#19c8e6'; roundRect(g, -45, -52, 90, 120, 22); g.fill();
  g.fillStyle = '#f5f7ff'; g.fillRect(-9, -52, 18, 120);
  // scarf
  limb(g, [-30, -58, -96, -36, -134, -50], 22, '#ff3f7f');
  // helmet
  g.fillStyle = INK; g.beginPath(); g.arc(0, -108, 68, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#f5f7ff'; g.beginPath(); g.arc(0, -108, 58, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#20284a'; roundRect(g, -4, -128, 58, 38, 14); g.fill();
  g.fillStyle = '#ffc61a'; roundRect(g, -40, -178, 60, 22, 10); g.fill();
  g.restore();
}

export function drawCard(face: HTMLCanvasElement, d: CardData): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';

  // sunset sky
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#1d1340');
  sky.addColorStop(0.3, '#4a2478');
  sky.addColorStop(0.55, '#c0487e');
  sky.addColorStop(0.74, '#ff8a5c');
  sky.addColorStop(0.88, '#ffc977');
  sky.addColorStop(1, '#ffe2a8');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // stars
  const rng = new Rng(7);
  for (let i = 0; i < 70; i++) {
    const y = rng.next() * H * 0.34;
    g.fillStyle = `rgba(255,255,255,${0.15 + rng.next() * 0.55})`;
    g.fillRect(rng.next() * W, y, 3, 3);
  }
  // sun
  const sx = 780, sy = 1010;
  const sun = g.createRadialGradient(sx, sy, 0, sx, sy, 520);
  sun.addColorStop(0, 'rgba(255,246,200,1)');
  sun.addColorStop(0.16, 'rgba(255,224,150,0.95)');
  sun.addColorStop(0.2, 'rgba(255,190,120,0.5)');
  sun.addColorStop(1, 'rgba(255,150,90,0)');
  g.fillStyle = sun;
  g.fillRect(0, 400, W, H - 400);
  // streak clouds
  for (let i = 0; i < 9; i++) {
    const y = 520 + rng.next() * 420, x = rng.next() * W, w = 240 + rng.next() * 460, h = 10 + rng.next() * 16;
    g.fillStyle = `rgba(255,${200 + Math.floor(rng.next() * 40)},${190 + Math.floor(rng.next() * 40)},${0.18 + rng.next() * 0.2})`;
    roundRect(g, x - w / 2, y, w, h, h / 2);
    g.fill();
  }
  // skyline, two layers, with lit windows
  for (let layer = 0; layer < 2; layer++) {
    let x = -20;
    const base = layer === 0 ? '#5a2f72' : '#2a1a55';
    while (x < W + 20) {
      const bw = 70 + rng.next() * 110;
      const bh = (layer === 0 ? 150 : 90) + rng.next() * (layer === 0 ? 230 : 200);
      g.fillStyle = base;
      g.fillRect(x, H - bh, bw, bh);
      if (rng.next() < 0.3) g.fillRect(x + bw * 0.44, H - bh - 46, 6, 46);
      const cols = Math.floor(bw / 22), rows = Math.floor(bh / 26);
      for (let r = 0; r < rows; r++) {
        for (let k = 0; k < cols; k++) {
          if (rng.next() < (layer === 0 ? 0.3 : 0.42)) {
            g.fillStyle = layer === 0 ? 'rgba(255,196,120,0.5)' : rng.next() < 0.8 ? '#ffc46a' : '#d8ecff';
            g.fillRect(x + 9 + k * 22, H - bh + 12 + r * 26, 10, 13);
          }
        }
      }
      x += bw + 4 + rng.next() * 10;
    }
  }
  // soft dark band so the footer reads
  const foot = g.createLinearGradient(0, H - 260, 0, H);
  foot.addColorStop(0, 'rgba(27,21,48,0)');
  foot.addColorStop(1, 'rgba(27,21,48,0.82)');
  g.fillStyle = foot;
  g.fillRect(0, H - 260, W, 260);

  // title
  g.save();
  g.translate(W / 2 - 60, 150);
  g.rotate(-0.055);
  text(g, 'RUN AWAY', -10, 0, 128, '#ffffff', 24, true);
  text(g, 'FROM', -10, 82, 64, '#ffffff', 14, true);
  text(g, 'ARYAN', 20, 212, 150, '#ffd23f', 26, true);
  g.restore();

  // the chase
  drawPilot(g, 890, 482, 0.92, 0.5); // clear of the title's "N"
  // his legs end behind the link bar, not below it
  g.save();
  g.beginPath();
  g.rect(0, 0, W, H - 72);
  g.clip();
  drawAryan(g, face, 272, 930, 0.8, 0.24); // his fist ends left of the score (x ≈ 550)
  g.restore();

  // score
  // the number stays right of his fist at any length (squeezed to fit, never over him)
  text(g, 'I SCORED', 812, 700, 52, '#ffffff', 12);
  text(g, fmt(d.score), 818, 846, 168, '#ffd23f', 28, false, 400);
  // mode pill
  const modeText = d.mode === 'daily' ? `DAILY COURSE · ${prettyDate(d.dateKey, true).toUpperCase()}` : 'ENDLESS MODE';
  g.font = `900 34px ${FONT}`;
  const mw = Math.min(600, g.measureText(modeText).width + 56);
  g.fillStyle = INK;
  roundRect(g, 760 - mw / 2, 878, mw, 64, 32);
  g.fill();
  text(g, modeText, 760, 922, 34, '#ffffff', 0, false, mw - 40);
  // stamp
  if (d.beatAryan || d.isBest) {
    const label = d.beatAryan ? 'BEAT ARYAN 🏆' : 'NEW BEST!';
    g.save();
    g.translate(790, 1010);
    g.rotate(-0.09);
    g.font = `900 46px ${FONT}`;
    const bw = g.measureText(label).width + 60;
    g.fillStyle = INK;
    roundRect(g, -bw / 2 - 6, -52, bw + 12, 96, 26); g.fill();
    g.fillStyle = d.beatAryan ? '#ffd23f' : '#3fe0b8';
    roundRect(g, -bw / 2, -46, bw, 78, 20); g.fill();
    text(g, label, 0, 10, 46, INK);
    g.restore();
  }

  // footer: tagline + link
  text(g, 'Can you escape Aryan?', W / 2, H - 146, 58, '#ffffff', 14, true, W - 120);
  const link = gameUrl().replace(/^https?:\/\//, '').replace(/\/$/, '');
  g.font = `900 40px ${FONT}`;
  const lw = Math.min(W - 80, g.measureText(link).width + 150);
  g.fillStyle = INK;
  roundRect(g, W / 2 - lw / 2, H - 112, lw, 76, 38);
  g.fill();
  g.fillStyle = '#ffd23f';
  roundRect(g, W / 2 - lw / 2 + 8, H - 104, 92, 60, 30);
  g.fill();
  text(g, 'PLAY', W / 2 - lw / 2 + 54, H - 61, 30, INK);
  g.textAlign = 'left';
  text(g, link, W / 2 - lw / 2 + 118, H - 60, 38, '#ffffff', 0, false, lw - 150);
  g.textAlign = 'center';
  return c;
}

function dataUrlToBlob(url: string): Blob {
  const [head, body] = url.split(',');
  const mime = /:(.*?);/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export type ShareResult = 'shared' | 'cancelled' | 'fallback';

export class Sharer {
  private face: HTMLCanvasElement;
  private data: CardData | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private blob: Blob | null = null;
  private objectUrl = '';
  private timer = 0;

  constructor(face: HTMLCanvasElement) {
    this.face = face;
  }

  /** Called when a run ends: builds the card a moment later so the share tap can use it instantly. */
  prepare(d: CardData, delayMs = 650): void {
    this.data = d;
    this.canvas = null;
    this.blob = null;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = '';
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.build(), delayMs);
  }

  cancel(): void {
    window.clearTimeout(this.timer);
  }

  private build(): void {
    if (!this.data || this.canvas) return;
    this.canvas = drawCard(this.face, this.data);
    const cv = this.canvas;
    try {
      cv.toBlob((b) => {
        if (b && this.canvas === cv) this.blob = b;
      }, 'image/png');
    } catch {
      /* toDataURL is used instead */
    }
  }

  /** The card as it was drawn (tests look at this). */
  get card(): HTMLCanvasElement | null {
    return this.canvas;
  }

  text(): string {
    return shareText(this.data ? this.data.score : 0);
  }

  imageUrl(): string {
    this.build();
    if (!this.objectUrl) {
      const blob = this.blob ?? dataUrlToBlob(this.canvas!.toDataURL('image/png'));
      this.blob = blob;
      this.objectUrl = URL.createObjectURL(blob);
    }
    return this.objectUrl;
  }

  /** Must run inside the tap handler. Resolves to how it went. */
  async share(): Promise<ShareResult> {
    if (!this.data) return 'fallback';
    window.clearTimeout(this.timer);
    this.build();
    const blob = this.blob ?? dataUrlToBlob(this.canvas!.toDataURL('image/png'));
    this.blob = blob;
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    try {
      if (typeof File !== 'undefined' && nav.share && nav.canShare) {
        const file = new File([blob], 'run-away-from-aryan-score.png', { type: 'image/png' });
        const payload: ShareData = { files: [file], text: this.text(), title: 'Run Away From Aryan' };
        if (nav.canShare(payload)) {
          await nav.share(payload);
          return 'shared';
        }
      }
    } catch (err) {
      if (err && (err as DOMException).name === 'AbortError') return 'cancelled';
    }
    return 'fallback';
  }
}

export async function copyText(s: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(s);
      return true;
    }
  } catch {
    /* try the old way */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, s.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
