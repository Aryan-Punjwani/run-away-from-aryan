// Everything is stored on the player's device only. No network, no accounts.

const KEY = 'run-away-from-aryan:v1';
const OLD_KEY = 'jetpack-forever:v1'; // the game's working title: carry old saves over once

export interface SaveData {
  bestEndless: number;
  dailyKey: string; // date of the stored daily best
  bestDaily: number;
  totalCoins: number;
  runs: number;
  muted: boolean;
  mode: 'daily' | 'endless';
  beatAryan: boolean;
  /** Nickname for challenge links ('' = none: shown as "A friend"). Never leaves the device except inside a link the player shares. */
  nick: string;
  /** The nickname question is asked once, the first time a challenge is made. */
  nickAsked: boolean;
}

const DEFAULTS: SaveData = {
  bestEndless: 0,
  dailyKey: '',
  bestDaily: 0,
  totalCoins: 0,
  runs: 0,
  muted: false,
  mode: 'endless',
  beatAryan: false,
  nick: '',
  nickAsked: false,
};

let cache: SaveData | null = null;

export function loadSave(): SaveData {
  if (cache) return cache;
  let data: SaveData = { ...DEFAULTS };
  try {
    let raw = localStorage.getItem(KEY);
    if (!raw) {
      raw = localStorage.getItem(OLD_KEY);
      if (raw) {
        localStorage.setItem(KEY, raw);
        localStorage.removeItem(OLD_KEY);
      }
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') data = { ...DEFAULTS, ...parsed };
    }
  } catch {
    /* private mode / blocked storage: play without saving */
  }
  data.bestEndless = Math.max(0, Math.floor(Number(data.bestEndless) || 0));
  data.bestDaily = Math.max(0, Math.floor(Number(data.bestDaily) || 0));
  data.totalCoins = Math.max(0, Math.floor(Number(data.totalCoins) || 0));
  data.runs = Math.max(0, Math.floor(Number(data.runs) || 0));
  data.muted = !!data.muted;
  data.mode = data.mode === 'daily' ? 'daily' : 'endless';
  data.nick = typeof data.nick === 'string' ? data.nick.slice(0, 80) : '';
  data.nickAsked = !!data.nickAsked;
  cache = data;
  return data;
}

export function persist(): void {
  if (!cache) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* ignore */
  }
}

/** Best score for a mode. The daily best only counts for today's course. */
export function bestFor(mode: 'daily' | 'endless', dateKey: string): number {
  const s = loadSave();
  if (mode === 'endless') return s.bestEndless;
  return s.dailyKey === dateKey ? s.bestDaily : 0;
}

/** Records a finished run. Returns true if it is a new best for that mode. */
export function recordRun(mode: 'daily' | 'endless', dateKey: string, score: number, coins: number, beatAryan: boolean): boolean {
  const s = loadSave();
  s.runs += 1;
  s.totalCoins += coins;
  if (beatAryan) s.beatAryan = true;
  let isBest = false;
  if (mode === 'endless') {
    if (score > s.bestEndless) {
      s.bestEndless = score;
      isBest = true;
    }
  } else {
    if (s.dailyKey !== dateKey) {
      s.dailyKey = dateKey;
      s.bestDaily = 0;
    }
    if (score > s.bestDaily) {
      s.bestDaily = score;
      isBest = true;
    }
  }
  persist();
  return isBest;
}
