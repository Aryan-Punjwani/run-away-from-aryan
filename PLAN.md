# RUN AWAY FROM ARYAN — Plan

An endless jetpack runner. You never touch the ground. The jetpack never runs out.
A cartoon Aryan (cutout face on a low-poly hoodie body) chases you on his own jetpack.

> If a session is interrupted: read this file and `PROGRESS.md`, then continue from "Next up" there. Do not restart.

## Stack

- **Vite + TypeScript** (strict), **Three.js** for rendering. No other runtime dependencies.
- **Web Audio API** for all music and sound (generated in code, no audio files).
- **DOM + CSS** for all UI (crisp text, safe-area insets), **Canvas 2D** for the share card.
- **Playwright** (dev only) for player-style testing, perf measurement, OG image and reel footage.
- **GitHub Pages** via a GitHub Actions workflow, base path `/run-away-from-aryan/`.
- No server, no accounts, no analytics, no ads, no network calls after load. `localStorage` only.

## Architecture

```
assets/aryan-face.png      the ONLY image of Aryan in the repo (head cutout, alpha)
index.html                 shell, meta/OG tags, critical CSS, loading screen
public/                    favicon, icons, manifest, og-image
src/
  main.ts                  boot, state machine, main loop
  config.ts                every tunable number in one place
  core/rng.ts              seeded PRNG (mulberry32) + string hash
  core/daily.ts            daily seed = date in America/Toronto
  core/storage.ts          bests, settings (localStorage, safe wrappers)
  sim/types.ts             grid, obstacle, coin, power-up types
  sim/patterns.ts          hand-designed sky patterns
  sim/generator.ts         course generator + fairness validator
  sim/world.ts             the simulation: player, collision, chaser, score (no DOM / no Three)
  sim/bot.ts               human-like autopilot (tests, footage)
  render/stage.ts          renderer, camera, lights, adaptive quality, pre-warm
  render/sky.ts            sunset dome, sun, fog
  render/city.ts           instanced skyline with lit windows, ground
  render/models.ts         low-poly player, chaser body, obstacle meshes (all procedural)
  render/view.ts           binds sim entities to pooled meshes each frame
  render/fx.ts             particles, speed lines, clouds, flames
  audio/audio.ts           music sequencer + sfx + jetpack hum
  ui/ui.ts                 start, HUD, pause, game over, rotate notice
  ui/share.ts              score card image + share sheet / fallback
  input.ts                 swipes (touchmove), keys, buffering
  debug.ts                 test hooks (?debug), frame stepping for capture
tests/                     fairness sim, Playwright play-tests, perf
scripts/                   deploy, og image, footage capture
```

### Game loop
`requestAnimationFrame` → clamp dt → apply time scale (slow-mo) → **sub-step the sim** so the player never moves
more than 0.75 m per step (no tunnelling at 58 m/s) → update view → render. One loop, no timers in gameplay.

### World model
- Player sits at z = 0; the course scrolls past. Everything is placed by **course distance `d`** (metres).
- Grid: 3 lanes × 3 heights = 9 cells, 2 m apart. Logical cell changes instantly on input; the visual position
  tweens there in ~0.13 s (ease-out), with banking. Collision uses the continuous position.
- Speed is a function of **distance** (not time), moving obstacles animate as a function of **distance-to-player**.
  So a course is fully determined by its seed: the daily course is identical for everyone.

### Sky pattern generator + fairness check
- `patterns.ts`: ~25 hand-designed patterns built from 10 obstacle kinds (tower, corner tower, radio mast,
  billboard, helicopter, drone, bird flock, blimp, crane hook, storm lightning). Each emits obstacles + coins.
- `generator.ts` groups obstacles into **rows** (overlapping depth ranges merge). Every row has a 9-bit
  *conservative* blocked mask: a moving obstacle blocks everything it can sweep.
- **Fairness guarantee (validated in code, every row, at runtime):**
  1. every row leaves ≥ 1 safe cell;
  2. *no dead ends*: from **every** safe cell of row *i*, some safe cell of row *i+1* is reachable within
     `K` steps, where `K = floor((gapTime − 0.22 s) / 0.17 s)` (human reaction + per-swipe budget);
  3. if a candidate row fails, the generator pushes it further away until it passes (K = 4 reaches any cell),
     and as a last resort swaps in a trivially safe row. The validator then re-asserts the whole chunk.
- `tests/fairness.ts` runs thousands of seeds headlessly and also flies a conservative bot through the real
  collision code.

### Input
Touch: direction decided on `touchmove` after ~22 px, re-armed without lifting (chain swipes in one gesture).
Keys: arrows / WASD. Moves are applied instantly; a 2-deep buffer holds inputs during the short stumble lock.
`touch-action: none`, `preventDefault`, gesture events blocked: no scroll / zoom / pull-to-refresh.

### Collision
AABB in XY per obstacle (smaller than the visuals), swept in Z by sub-stepping. Player hitbox is ~55% of the model.
- centre well inside the box → **direct crash** (caught);
- only an edge overlaps (late dodge, side-swipe) or a *soft* obstacle (birds) → **stumble**;
- passed while on a collision course ≤ 0.3 s before, or within 0.3 m → **near miss** (`CLOSE!`, streak bonus).

### Chaser (Aryan)
`far` → stumble → `close` for 7 s (visible behind you, HUD meter red) → second stumble = caught; timer runs out =
he drops back with a fist shake. Direct crash = caught immediately. Caught: slow-mo, grab + spin, face zooms into
the screen, then "ARYAN CAUGHT YOU 😤". Shield absorbs one crash or one stumble. Boost = invincible.

### Rendering
Sunset sky dome + sun, exponential fog, instanced skyline with procedural lit windows, cloud sprites, pooled
obstacle meshes with near-camera dither fade (nothing ever blocks the view after it passes you), instanced coins,
one pooled particle system, speed lines, FOV widening. DPR capped at 2, adaptive resolution, shaders pre-warmed.

### Audio
Look-ahead sequencer (kick, hat, snare, bass, arp, pad) at 132 BPM; filtered-noise jetpack hum tied to speed;
sfx synthesised per event. Unlock on first gesture, suspend when hidden, mute persisted.

### Daily seed
`Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' })` → `YYYY-MM-DD` → hash → seed. Resets at Toronto midnight.

### Share card
1080×1350 canvas: sunset, skyline, title, score, mode/date, Aryan (face + drawn body), link. Shared with
`navigator.share({ files })`; fallback shows the image (long-press to save), a download button and copy-text.

## Checklist

### Tier 1 — must be excellent
- [ ] 60 fps flying on phone (instancing, pooling, no per-frame allocation, DPR cap, adaptive quality)
- [ ] 3×3 grid, snappy swipes on touchmove, keys, buffering, 0.13 s tween, banking
- [ ] Sky obstacles: towers/rooftops, crane + swinging hook, billboard, helicopter, drone, birds, blimp, storm + warning
- [ ] Forgiving hitboxes; fairness validator in the generator
- [ ] Coins (trails, arcs, spirals), score, speed ramp, multiplier
- [ ] Chaser with Aryan's cutout face; stumble → close → caught; direct crash → caught
- [ ] Caught moment + "ARYAN CAUGHT YOU 😤" screen, instant restart
- [ ] Best score saved locally
- [ ] Looks great: sunset skyline, lit windows, fog, clouds
- [ ] Live on GitHub Pages (personal account)

### Tier 2 — important
- [ ] Power-ups: SPEED BOOST (invincible, timer) and SHIELD (absorbs one hit / stumble)
- [ ] Near-miss bonus + "CLOSE!" pop
- [ ] "Aryan's best" on start screen + in-run marker + "YOU BEAT ARYAN 🏆"
- [ ] "NEW BEST!" celebration
- [ ] Share score card image (share sheet + fallback download / copy text)
- [ ] Open Graph + Twitter meta tags, 1200×630 preview image rendered from the game
- [ ] Sound: music loop, jetpack hum, coin, swoosh, near-miss, power-up, stumble, caught; mute remembered; iOS unlock; pause when hidden
- [ ] Pause + auto-pause on background
- [ ] Credit link "Made by @thearyanpunj with AI — follow for the next game"
- [ ] HUD: score, coins, multiplier, power-up indicator, Aryan distance meter, pause
- [ ] Juice: flame + smoke, speed lines, FOV, shake, slow-mo, particles
- [ ] Full-screen portrait, safe areas, no scroll/zoom, rotate notice on phones in landscape, good on laptop

### Tier 3 — bonus
- [ ] Daily course mode (Toronto date seed), per-day best
- [ ] Favicon + manifest + icons (Add to Home Screen, full-screen launch)
- [ ] Extra juice

### Process
- [ ] Playwright play-tests (iPhone 390×844 touch + desktop), fairness run, perf run, look review
- [ ] Feel pass + tuning notes
- [ ] "Aryan's best": stays unset ("—") until Aryan posts his own real score
- [ ] Deploy, verify live, record 5–6 vertical clips to `Videos/Reels/Simulation/jetpack_broll/`

## Rules that must hold
- 100% original. No names, characters, art, music or UI from any other game.
- Everything procedural, except `assets/aryan-face.png` (Aryan's own face, from his own footage).
- No video, no reference frames, no other photo of Aryan in the repo. Commit identity = GitHub noreply address.
