// Every tunable number lives here.

export const LANE_X = [-2, 0, 2] as const;
export const ROW_Y = [-2, 0, 2] as const;
export const CELL = 2;

export const CFG = {
  // --- movement
  MOVE_TIME: 0.13, // seconds per grid step (ease-out)
  BOUNCE_TIME: 0.11,
  STUMBLE_LOCK: 0.1, // input lock after a stumble (inputs are buffered)
  INPUT_BUFFER: 2,

  // --- speed (function of distance, so a seed fully defines a course)
  V0: 25,
  VMAX: 57,
  RAMP_D: 3100, // metres until top speed
  RAMP_POW: 1.55,
  INTRO_D: 150, // obstacle-free runway at the start

  // --- world
  SPAWN_AHEAD: 250,
  DESPAWN_BEHIND: 14,
  MAX_STEP: 0.75, // sim sub-step: max metres travelled per step

  // --- player hitbox (half extents). The model is roughly 0.55 x 0.5 x 0.8.
  PHX: 0.3,
  PHY: 0.27,
  PHZ: 0.4,
  EDGE: 0.1, // how far inside an obstacle your centre must be for a "direct crash"

  // --- fairness model (must match the validator)
  REACT_T: 0.22, // seconds of reaction before the first swipe
  STEP_T: 0.17, // seconds budgeted per swipe
  BEAT_EASY: 1.08, // seconds between rows at the start
  BEAT_HARD: 0.66, // seconds between rows at top difficulty

  // --- chaser
  CLOSE_TIME: 7.0, // seconds Aryan stays close after a stumble
  CHASER_FAR: 17,
  CHASER_CLOSE: 3.3,
  MERCY_STUMBLE: 0.7,
  MERCY_SHIELD: 1.0,

  // --- score
  MULT_D: 340, // metres per +1 multiplier
  MULT_MAX: 10,
  COIN_PTS: 10,
  NEAR_PTS: 50,
  NEAR_STREAK_MAX: 5,
  NEAR_STREAK_T: 4.0,
  SMASH_PTS: 30,
  NEAR_T: 0.28, // "on a collision course" this many seconds before impact = near miss if dodged
  NEAR_GAP: 0.26, // or passing closer than this (metres)

  // --- pickups
  COIN_R: 1.15,
  COIN_Z: 1.1,
  PICK_R: 1.3,
  BOOST_TIME: 4.2,
  BOOST_MULT: 1.75,
  BOOST_MAGNET: 3.4,
  BOOST_END_CLEAR_T: 1.35, // seconds of course cleared when boost ends
  BOOST_END_MERCY: 1.0,
  POWERUP_MIN_D: 520,
  POWERUP_MAX_D: 880,

  // --- storm
  STORM_WARN_T: 1.45, // warning starts this many seconds before you arrive
  STORM_STRIKE_T: 0.34, // bolt is live for the last 0.34 s
} as const;

/** Aryan's best: set from the best legit test-run score. */
export const ARYAN_BEST = 12000;

export const GAME_URL_FALLBACK = 'https://github.com/';
export const CREDIT_URL = 'https://instagram.com/thearyanpunj';
export const CREDIT_TEXT = 'Made by @thearyanpunj with AI — follow for the next game';

export function speedAt(d: number): number {
  const t = d <= 0 ? 0 : d >= CFG.RAMP_D ? 1 : d / CFG.RAMP_D;
  return CFG.V0 + (CFG.VMAX - CFG.V0) * (1 - Math.pow(1 - t, CFG.RAMP_POW));
}

/** 0 at the start, 1 at top difficulty. */
export function difficultyAt(d: number): number {
  const t = (d - CFG.INTRO_D) / (CFG.RAMP_D - CFG.INTRO_D);
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

export function beatSeconds(diff: number): number {
  return CFG.BEAT_EASY + (CFG.BEAT_HARD - CFG.BEAT_EASY) * Math.pow(diff, 0.85);
}
