import { hashString } from './rng';

/** Today's date in America/Toronto as YYYY-MM-DD. The daily course resets at Toronto midnight. */
export function torontoDateKey(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Toronto',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    let y = '', m = '', d = '';
    for (const p of parts) {
      if (p.type === 'year') y = p.value;
      else if (p.type === 'month') m = p.value;
      else if (p.type === 'day') d = p.value;
    }
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    /* fall through */
  }
  // Fallback: Toronto is UTC-5 (standard) — close enough if Intl time zones are missing.
  const t = new Date(now.getTime() - 5 * 3600 * 1000);
  return t.toISOString().slice(0, 10);
}

export function dailySeed(dateKey: string = torontoDateKey()): number {
  return hashString('run-away-from-aryan-daily:' + dateKey);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 17" from "2026-12-17" */
export function prettyDate(dateKey: string, withYear = false): string {
  const [y, m, d] = dateKey.split('-').map((s) => parseInt(s, 10));
  const base = `${MONTHS[(m || 1) - 1]} ${d}`;
  return withYear ? `${base}, ${y}` : base;
}

export function randomSeed(): number {
  return (Math.floor(Math.random() * 0xffffffff) ^ (Date.now() & 0xffffffff)) >>> 0;
}
