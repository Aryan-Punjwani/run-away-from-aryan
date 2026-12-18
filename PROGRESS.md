# Progress

**Build started:** 2026-12-17 13:45 (America/Toronto)

> Note: the computer was in standby from about 15:02 to 17:57 (nothing ran in that window).

## Done

### Tier 1 (the core)
- [x] Project folder, git, dependencies (three, vite, typescript; playwright + sharp for tests and build)
- [x] PLAN.md
- [x] Face cutout → `assets/aryan-face.png` (the only image of Aryan in the repo)
- [x] Sim core: 3x3 grid, 31 hand-designed patterns, generator, fairness validator, collision
      (crash / stumble / near miss), chaser, score + multiplier, coins, speed ramp
- [x] Rendering: sunset sky, instanced city, clouds, 10 obstacle types, player + chaser (cutout head),
      coins, flames, particles, speed lines, lane lights, sight marker
- [x] Input (swipe on touchmove, keys, mouse drag), state machine, HUD, start / pause / game over, best score saved
- [x] Caught sequence: slow-mo, spin, face zoom, "ARYAN CAUGHT YOU 😤" card, instant restart

### Tier 2
- [x] Power-ups (speed boost, shield) with timers
- [x] Near-miss bonus with streaks ("CLOSE! +40")
- [x] "Aryan's best" on the start screen, as the banner you fly through, and "YOU BEAT ARYAN 🏆"
- [x] Share card image (Web Share with file; fallback: download + copy text)
- [x] Link preview tags + 1200x630 image (built from the face file at build time)
- [x] Sound: music in 4 stems, jetpack hum, all effects, mute (remembered), paused when hidden
- [x] Pause, auto-pause, 3-2-1 resume
- [x] Credit link on start and game over

### Tier 3
- [x] Daily course (seeded by the Toronto date) + Endless
- [x] Web app manifest, icons, favicon
- [x] Juice: FOV kick, camera shake, confetti, banners, aura on hazards, lightning warning

### Testing
- [x] `npm run test:fair` — every course checked by the validator and flown by a by-the-book bot
- [x] `npm run test:play` — 120+ Playwright checks, phone (real touch events) and desktop (keys)
- [x] `node tests/perf.mjs` — frame pacing, hitches, adaptive quality
- [x] `node tests/pilot.mjs` — human-speed test pilot (sets the "Aryan's best" placeholder)
- [x] `node tests/sizes.mjs` — screenshots of every screen at 6 screen sizes
- [x] `node tests/webkit.mjs` — smoke test in the Safari engine (loads, start screen, a run, game over, share card)
- [x] `node tests/capture.mjs` — records the reel clips (`--dry` rehearses the six clips and prints what happens)
- [x] Clean-clone build: `npm ci` → fairness check → build works from a fresh checkout, exactly as the Pages workflow runs it

### Publishing
- [x] Pages workflow, one-command deploy script, README
- [ ] GitHub login with the personal account → repo → live link → live verification → clips of the live game

## Next (in this order)
1. GitHub login with the personal account (the only step that needs Aryan). Check `gh auth status` before anything else.
2. Set this repo's commit identity to the account's GitHub noreply address and rewrite the existing commits to it.
3. Put the live link in README (`__LIVE_URL__`), create the public repo, turn on Pages (workflow build), push.
4. Wait for the workflow, then verify the LIVE site: `node tests/play.mjs <live url> shots/live`, meta tags, link preview image.
5. Record the six clips from the live site: `node tests/capture.mjs <live url> <clips folder>`.
6. Final report.

## Known issues
- Not tested on a real iPhone: only Chromium's phone emulation plus a smoke test in the Safari engine (WebKit).
  Frame rate numbers come from a laptop.
- Difficulty was tuned with bots and reasoning, not human hands. The knobs are all in `src/config.ts`.
- The clips have no sound (they are frame-stepped screenshots).
- iPhone's silent switch mutes the game (that is how web audio works on iOS).

## Tuning notes
- Camera: narrowed FOV (56° portrait) and pulled back to 10 m so distant obstacles read larger.
- Added a "sight" bracket on the next row (cyan = clear, red = blocked) because judging which of the 9 cells an
  obstacle is in was hard in 3D.
- In-lane towers recoloured (warm, hazard-striped crown) so they never look like backdrop buildings.
- Scenery windows dimmed (fewer lit), drones/helicopters enlarged + red halo for contrast.
- Speed: 25 → 57 m/s over 3.1 km (about 74 s). Gaps between rows: 1.08 s → 0.66 s at top speed, then they keep
  tightening to 0.54 s over the next 4.5 km so no run lasts forever. Tightest gap in 5,000 courses: ~0.43 s.
- Near miss: tightened to 0.33 s and +40 so it is a reward for cutting it fine, not a constant drip.
- Chaser close-up distance 3.3 m (he fills the lower-left of the screen without hiding the lane ahead).
- Start screen frames Aryan's face in the gap between the title and the buttons, whatever the screen height
  (Safari with its toolbars showing leaves ~660 px; an iPhone SE ~550 px).
- Performance pass: double-sided see-through materials were being drawn twice with a shader lookup each time;
  ~450 parked pool objects had their matrices recomputed every frame; both fixed. The pre-warm now really draws
  every model once. A full minute of real-time play on a laptop's integrated graphics: 60.0 fps, no frame over 45 ms.
- First tap used to freeze the page (creating the audio context took 0.3–3 s on Windows). The mixer is now built
  behind the loading screen; a tap only resumes it.
- Music used to take ~11 s to render after load (so a quick first run started with drums only). It is now rendered
  one bar at a time on several threads and is complete about half a second after the start screen appears.
- Emoji font is loaded on the start screen (it caused a ~250 ms hitch the first time "🏆" appeared mid-run).
- Adaptive quality only keeps a resolution drop that actually bought frames, so iPhone Low Power Mode (30 fps cap)
  does not make the game blurry.
- Score pop-ups ("CLOSE ×4! +160") are kept fully on screen when you are in an outside lane.
- Reel clips: all six rehearsed and recorded once from the local production build and reviewed frame by frame
  (the stumble clip now picks an obstacle with a real way out, so it is a clip, not a crash).
- "Aryan's best" = 36,721: the best of 12 runs by the human-speed test pilot (a 97 s, 4.6 km run; its median
  was 6,311). Aryan should replace it with his own best in `src/config.ts`.
