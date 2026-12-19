// Every tunable number lives here.

export const LANE_X = [-2, 0, 2] as const;
export const ROW_Y = [-2, 0, 2] as const;
export const CELL = 2;

export const CFG = {
  // --- movement
  MOVE_TIME: 0.09, // seconds per grid step (ease-out). Was 0.13: dodges are ~30% quicker, same easing
  BOUNCE_TIME: 0.11,
  STUMBLE_LOCK: 0.1, // input lock after a stumble (inputs are buffered)
  INPUT_BUFFER: 2,
  // Wall bump: a swipe past the left / right edge of the grid hits the building wall and counts as a stumble.
  // Only a deliberate swipe does: one that arrives this soon after a sideways move began is the second half
  // of a quick double swipe, and is forgiven. Buffered inputs and swipes during mercy frames never bump.
  WALL_GRACE: 0.25,

  // --- speed (function of distance, so a seed fully defines a course)
  V0: 25,
  VMAX: 57,
  RAMP_D: 3100, // metres until top speed
  RAMP_POW: 1.55,
  INTRO_D: 150, // obstacle-free runway at the start
  WARM_D: 440, // warm-up (~16 s): gentle single-row patterns, wider gaps, speed held near V0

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
  BEAT_HARD: 0.66, // seconds between rows when top speed is reached
  BEAT_END: 0.54, // ...and it keeps tightening slowly after that, so every run ends eventually
  END_D: 4500, // metres after RAMP_D over which that happens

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
  NEAR_PTS: 40,
  NEAR_STREAK_MAX: 5,
  NEAR_STREAK_T: 4.0,
  SMASH_PTS: 30,
  NEAR_T: 0.33, // "on a collision course" this many seconds before impact = near miss if dodged
  NEAR_GAP: 0.4, // or passing closer than this (metres)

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

/**
 * Aryan's best: the score to beat. Shown on the start screen, in the HUD and on the banner you fly through.
 * "YOU BEAT ARYAN" needs a score above this number (9,218 or more).
 *
 * ARYAN: when you set a new record, put YOUR OWN real score here, then run `npm run deploy`.
 * Never put a bot's or a test's score here.
 */
export const ARYAN_BEST = 9217;

/**
 * Version of the course itself. A challenge link carries the seed of a course, so the friend flies exactly
 * the same sky. Bump this whenever a change alters what a seed generates or how a run is scored (patterns,
 * speeds, spacing, points): links made for an older course are then ignored instead of comparing scores
 * from two different courses.
 */
export const COURSE_VERSION = 1;

/** The three heights. Row 0 = LOW, 1 = MID, 2 = TOP. One colour each, used by every height cue in the game. */
export const ROW_NAMES = ['LOW', 'MID', 'TOP'] as const;
export const ROW_COLORS = [0xff7a1a, 0xfff2a6, 0x2fdcff] as const;
export const ROW_CSS = ['#ff7a1a', '#fff2a6', '#2fdcff'] as const;

export const GAME_URL_FALLBACK = 'https://github.com/';
export const CREDIT_URL = 'https://instagram.com/thearyanpunj';
export const CREDIT_TEXT = 'Made by @thearyanpunj with AI — follow for the next game';

export function speedAt(d: number): number {
  const t = d <= 0 ? 0 : d >= CFG.RAMP_D ? 1 : d / CFG.RAMP_D;
  const v = CFG.V0 + (CFG.VMAX - CFG.V0) * (1 - Math.pow(1 - t, CFG.RAMP_POW));
  if (d >= CFG.WARM_D) return v;
  // warm-up: hold close to the starting speed, then blend into the normal ramp (smooth, no jolt)
  const k = d <= 0 ? 0 : d / CFG.WARM_D;
  return CFG.V0 + (v - CFG.V0) * k * k * (3 - 2 * k);
}

/** 1 at the very start of a run, 0 once the warm-up is over. */
export function warmAt(d: number): number {
  if (d >= CFG.WARM_D) return 0;
  const k = d <= CFG.INTRO_D ? 0 : (d - CFG.INTRO_D) / (CFG.WARM_D - CFG.INTRO_D);
  return 1 - k * k;
}

/** 0 at the start, 1 at top difficulty. */
export function difficultyAt(d: number): number {
  const t = (d - CFG.INTRO_D) / (CFG.RAMP_D - CFG.INTRO_D);
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

/** Seconds between rows of obstacles at course distance d (before the fairness check stretches a gap). */
export function beatAt(d: number): number {
  if (d < CFG.RAMP_D) return CFG.BEAT_EASY + (CFG.BEAT_HARD - CFG.BEAT_EASY) * Math.pow(difficultyAt(d), 0.85);
  let t = (d - CFG.RAMP_D) / CFG.END_D;
  if (t > 1) t = 1;
  return CFG.BEAT_HARD + (CFG.BEAT_END - CFG.BEAT_HARD) * t * t * (3 - 2 * t);
}
