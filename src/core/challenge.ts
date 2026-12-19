// "Challenge a friend": a link that carries a nickname, a score and the seed of the course it was set on,
// so the friend flies exactly the same sky. Nothing is stored or sent anywhere: the whole challenge lives
// in the link itself (…/?c=<code>).
//
// The code is a few bytes in URL-safe base64:
//   [course version] [score, varint] [seed, 4 bytes] [nickname, UTF-8] [checksum, 3 bytes]
// The checksum only stops casual edits of the address (changing the score by hand); it is not security.

import { COURSE_VERSION } from '../config';

export interface Challenge {
  /** Cleaned nickname; '' when the sender did not give one (shown as "A friend"). */
  name: string;
  score: number;
  seed: number;
}

export const DEFAULT_NAME = 'A friend';
export const NAME_MAX = 12; // characters (an emoji counts as one)
const NAME_MAX_BYTES = 60;
const SCORE_MAX = 99_999_999;
const SALT = 'run-away-from-aryan:challenge';

// ---------------------------------------------------------------- nicknames
function rx(src: string): RegExp | null {
  try {
    return new RegExp(src, 'u');
  } catch {
    return null; // an old browser without Unicode classes: the plain fallback below is used
  }
}
const LETTER = rx('^[\\p{L}\\p{M}\\p{N}]+$');
const EMOJI = rx('^(?:\\p{Extended_Pictographic}|\\p{Regional_Indicator}|[\\u200d\\ufe0f\\u{1f3fb}-\\u{1f3ff}])+$');

function graphemes(s: string): string[] {
  try {
    const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
    if (Seg) {
      const out: string[] = [];
      for (const g of new Seg(undefined, { granularity: 'grapheme' }).segment(s)) out.push(g.segment);
      return out;
    }
  } catch {
    /* fall through */
  }
  return Array.from(s); // by code point: emoji made of several parts count as several characters
}

function allowed(g: string): boolean {
  if (LETTER && EMOJI) return LETTER.test(g) || EMOJI.test(g);
  // fallback: ASCII letters and digits, and anything outside ASCII that is not a control or punctuation block
  return /^[A-Za-z0-9]+$/.test(g) || /^[\u00c0-\u024f\u0370-\u1fff\u2190-\u2bff\u3040-\ufaff\ud800-\udfff\u200d\ufe0f]+$/.test(g);
}

/** Length of a name the way a person counts it (an emoji is one character). */
export function nameLength(s: string): number {
  return graphemes(s).length;
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Letters, numbers, spaces and emoji only, at most 12 characters. Returns '' if nothing usable is left. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw;
  try {
    s = s.normalize('NFC');
  } catch {
    /* keep as is */
  }
  const out: string[] = [];
  let pendingSpace = false;
  for (const g of graphemes(s.slice(0, 400))) {
    if (/^\s+$/.test(g)) {
      pendingSpace = out.length > 0;
      continue;
    }
    if (!allowed(g)) continue;
    if (pendingSpace) {
      if (out.length >= NAME_MAX - 1) break; // no room for a space and another character
      out.push(' ');
      pendingSpace = false;
    }
    if (out.length >= NAME_MAX) break;
    out.push(g);
  }
  while (out.length && utf8Length(out.join('')) > NAME_MAX_BYTES) out.pop();
  while (out.length && out[out.length - 1] === ' ') out.pop();
  return out.join('');
}

// A basic swear filter. The list is kept ROT13-encoded so the source file does not read like one.
const rot13 = (s: string): string => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
// matched anywhere inside the name
const RUDE_ANY = 'shpx,fuvg,ovgpu,phag,avttre,avttn,snttbg,juber,fyhg,encvfg,cravf,intvan,chffl,nffubyr,onfgneq,ergneq,cbea,wvmm,qvyqb,uvgyre,genaal,qvpxurnq,jnaxre'
  .split(',').map(rot13);
// matched only as a whole word (they sit inside too many harmless names)
const RUDE_WORD = 'nff,snt,frk,ubr,pbba,phz,encr,gvgf,obbo,obbof,fcvp,cnxv,anmv,qvpx,pbpx,jnax,gjng,xvxr,puvax'.split(',').map(rot13);
// harmless words that contain one of the above
const FINE = 'fphagubecr,fuvvgnxr'.split(',').map(rot13);
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };

/** True if a (cleaned) name contains a swear word. Deliberately basic. */
export function isRude(name: string): boolean {
  let s = name.toLowerCase();
  try {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    /* keep as is */
  }
  s = s.replace(/[013456789]/g, (c) => LEET[c] ?? c);
  const words = s.split(/[^a-z]+/).filter(Boolean);
  for (const w of words) if (RUDE_WORD.indexOf(w) >= 0) return true;
  let joined = words.join('');
  for (const f of FINE) joined = joined.split(f).join('_');
  // stretched spellings: "fuuuck" reads as "fuck" (only for words without a double letter of their own)
  const squeezed = joined.replace(/([a-z])\1+/g, '$1');
  const trimmed = joined.replace(/([a-z])\1{2,}/g, '$1$1');
  for (const r of RUDE_ANY) {
    if (joined.indexOf(r) >= 0 || trimmed.indexOf(r) >= 0) return true;
    if (!/([a-z])\1/.test(r) && squeezed.indexOf(r) >= 0) return true;
  }
  return false;
}

/** The name to show for a nickname that came from a link or from the save file. */
export function displayName(raw: unknown): string {
  const n = cleanName(raw);
  return n && !isRude(n) ? n : DEFAULT_NAME;
}

// ---------------------------------------------------------------- the link code
function checksum(bytes: ArrayLike<number>): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < SALT.length; i++) {
    h ^= SALT.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i] & 0xff;
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function toBase64Url(bytes: number[]): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b & 0xff);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): number[] | null {
  try {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
    const out: number[] = [];
    for (let i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
    return out;
  } catch {
    return null;
  }
}

export function encodeChallenge(c: Challenge, version: number = COURSE_VERSION): string {
  const bytes: number[] = [version & 0xff];
  let s = Math.max(0, Math.min(SCORE_MAX, Math.floor(Number(c.score) || 0)));
  do {
    let b = s % 128;
    s = Math.floor(s / 128);
    if (s > 0) b |= 0x80;
    bytes.push(b);
  } while (s > 0);
  const seed = c.seed >>> 0;
  bytes.push(seed >>> 24, (seed >>> 16) & 0xff, (seed >>> 8) & 0xff, seed & 0xff);
  const clean = cleanName(c.name);
  const name = new TextEncoder().encode(clean && !isRude(clean) ? clean : '');
  for (let i = 0; i < name.length; i++) bytes.push(name[i]);
  const sum = checksum(bytes);
  bytes.push((sum >>> 16) & 0xff, (sum >>> 8) & 0xff, sum & 0xff);
  return toBase64Url(bytes);
}

/** The challenge in a link code, or null for anything that is not a code this version of the game made. */
export function decodeChallenge(code: unknown): Challenge | null {
  if (typeof code !== 'string' || code.length < 12 || code.length > 140 || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  const bytes = fromBase64Url(code);
  if (!bytes || bytes.length < 9) return null;
  if (toBase64Url(bytes) !== code) return null; // not the canonical spelling (stray bits): somebody edited it
  const body = bytes.slice(0, -3);
  const sum = checksum(body) & 0xffffff;
  const got = (bytes[bytes.length - 3] << 16) | (bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1];
  if (sum !== got) return null; // edited by hand
  if (body[0] !== (COURSE_VERSION & 0xff)) return null; // made for an older course: the scores would not compare
  let i = 1, score = 0, mul = 1, done = false;
  for (let k = 0; k < 4 && i < body.length; k++) {
    const b = body[i++];
    score += (b & 0x7f) * mul;
    mul *= 128;
    if (!(b & 0x80)) {
      done = true;
      break;
    }
  }
  if (!done || score > SCORE_MAX || body.length - i < 4) return null;
  const seed = ((body[i] << 24) | (body[i + 1] << 16) | (body[i + 2] << 8) | body[i + 3]) >>> 0;
  i += 4;
  if (body.length - i > NAME_MAX_BYTES) return null;
  let raw = '';
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(body.slice(i)));
  } catch {
    return null;
  }
  // cleaned again here: whatever the link carries, only letters, numbers, spaces and emoji are ever shown
  const name = cleanName(raw);
  return { name: isRude(name) ? '' : name, score, seed };
}

/** `…/?c=<code>` on the game's own address. */
export function challengeLink(base: string, c: Challenge): string {
  return `${base}?c=${encodeChallenge(c)}`;
}

/** "<name> scored <score> in Run Away From Aryan. Can you beat it? <link>" */
export function challengeText(name: string, scoreText: string, link: string): string {
  return `${name} scored ${scoreText} in Run Away From Aryan. Can you beat it? ${link}`;
}

/**
 * The challenge in a code as it arrives in an address. Links travel inside messages, and a message
 * does things to the end of a link: the full stop, comma, bracket or space that followed it comes
 * along, or the app that turned it into a link left off a last "-" or "_". Both are forgiven here.
 * Nothing else is: the checksum still decides, so a code somebody changed stays rejected.
 */
export function decodeArrived(raw: unknown): Challenge | null {
  if (typeof raw !== 'string') return null;
  const m = /^\s*([A-Za-z0-9_-]+)/.exec(raw);
  if (!m) return null;
  const code = m[1];
  return decodeChallenge(code) ?? decodeChallenge(code + '-') ?? decodeChallenge(code + '_');
}

/**
 * The challenge in the page address, if there is a valid one. A broken, edited or outdated code is
 * dropped from the address quietly, and the normal game opens.
 */
export function challengeFromLocation(): Challenge | null {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(window.location.search);
  } catch {
    return null;
  }
  if (!params.has('c')) return null;
  const c = decodeArrived(params.get('c'));
  if (!c) clearChallengeFromLocation();
  return c;
}

/** Take `c=…` out of the address bar (no reload), keeping anything else that is there. */
export function clearChallengeFromLocation(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('c')) return;
    url.searchParams.delete('c');
    const q = url.searchParams.toString().replace(/=(?=&|$)/g, ''); // "?debug=" → "?debug"
    window.history.replaceState(window.history.state, '', url.pathname + (q ? '?' + q : '') + url.hash);
  } catch {
    /* the address simply stays as it is */
  }
}
