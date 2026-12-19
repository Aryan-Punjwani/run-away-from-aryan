# Progress — Run Away From Aryan

**Build started:** 2026-12-17 13:45 (America/Toronto)

> Note: the computer was in standby from about 15:02 to 17:57 (nothing ran in that window).

## Next up (read this first after a crash or a restart)

**STOPPED HERE (2026-12-19, about 13:05 Toronto): usage limit reached mid-fix. Nothing half-done was pushed.**
The live site is still build `d054461` (Phase 2, fully tested). `main` = `origin/main` = `d054461`.
Everything below is on the local branch `phase2` only, as a work-in-progress commit.

Independent review round 1 is done (report: `shots/review-round1/REPORT.md`). Three failures:
- F1 "NEW BEST!" badge stretched next to "YOU BEAT ARYAN 🏆": fixed in `722f974`, checked, NOT deployed.
- F2 a double tap on CHALLENGE A FRIEND / SEND IT BACK opened the dialog and closed it again: fix written
  (`UI.openDialog`, a just-opened dialog takes no taps for `DIALOG_GUARD_MS`), NOT finished:
  raise `DIALOG_GUARD_MS` in `src/ui/ui.ts` from 500 to 700 (a slow double tap got through at 500), and in
  `tests/play.mjs` make the "second tap lands on DONE" check wait for the box to be shown before the second tap.
- F3 a short drag from the credit line at the bottom did not start the game on a 430 px wide phone: fixed
  (`EASY_SWIPE` in `src/input.ts`), `tests/start.mjs` 61/61 with the new check.
- Also done: a link pasted with a full stop, bracket or space after it (or missing its last "-" / "_")
  still opens the challenge (`decodeArrived`), `npm run test:challenge` 20/20.

Still to do, in order: finish F2 as above, `npm run build`, run the whole chain on that build (unit tests,
`test:fair`, `tests/play.mjs`, `tests/start.mjs`, `tests/sizes.mjs` at the 4 sizes, `tests/webkit.mjs`,
`tests/perf.mjs`), then `git switch main`, `git merge --ff-only phase2`, `npm run deploy`, live checks
(`tests/live-check.mjs` and `tests/start.mjs` against the live address), review round 2, final summary.
Not fixed, to tell Aryan: challenge runs count toward YOUR BEST; HOME after a challenge returns to the
challenge screen (the ✕ leaves it); billboard posts have no height frame; the moment of beating Aryan can be
cluttered when a billboard sits right behind the gate.

**Update 3 ships in two parts.**

- **Phase 1 is LIVE** (2026-12-19, 09:59 Toronto): commit `ae8779a` on `main`, pushed, deployed, and checked on
  the live site at phone size (`node tests/start.mjs <live url> shots/live-phase1`: 59/59).
  Aryan's best 9,217 everywhere, "YOU BEAT ARYAN" only above 9,217, TAP TO START, a tap or a swipe starts.
- **Phase 2 is LIVE** (2026-12-19, 11:55 Toronto): commit `d054461` on `main`, pushed, Pages workflow green,
  the live page reports build `d054461`.
  Height colours (item 2), challenge a friend (item 3), wall bump (item 3b), rewritten browser tests (item 4).
  Still to do after the deploy: live checks with screenshots, self-review, independent review (see the list below).
  Fixes from the reviews are made on the local branch `phase2`, tested, then fast-forwarded into `main` and deployed.

Rules:
- `main` = what is live. Only finished, fully tested work goes on `main`.
  `npm run deploy` pushes whatever is checked out to `main`, so run it only while on `main`.
- Never push half-done work. Commit locally after every milestone (a crash must not lose work).

Phase 2 checklist (tick as it goes):
- [x] code for the three features written, type-checks
- [x] Phase 1 merged in (the `phase2` side kept where the two overlapped)
- [x] unit tests: `test:wall` 30/30, `test:challenge` 16/16, `test:colors` 11/11, `test:fair` (150 seeds, 10 flights)
- [x] browser suite, heights part: the open check was a real flaw (far frames were painted over near ones);
      frames are now drawn farthest first. 17/17
- [x] browser suite, challenge part: 49/49
- [x] full `test:play` on the production build (phone with real touch + desktop): 235/235 (10:28)
- [x] Safari engine (`tests/webkit.mjs`, now with heights, wall bump and the challenge round trip): 39 checks
- [x] layout at 375x667, 375x812, 390x844, 430x932 (`tests/sizes.mjs`): 488 checks. One real find: a very long
      friend name pushed their score out of the HUD marker; the name is now cut short (…), never the score
- [x] perf: the first-swipe check failed (worst frame 67 to 100 ms on a cold start; the live Phase 1 build: 50 ms).
      Cause: the browser builds what it needs to paint the HUD the first time it appears. Fix: the HUD is
      painted once, all but invisible, behind the start screen (`UI.prewarm`). Now 17 to 33 ms
- [x] README, `tests/webkit.mjs`, `tests/live-check.mjs` updated for the new features
- [x] one more real find in the final run: the small ✕ on the challenge banner was easy to miss by a few
      pixels, and a near miss started the challenge instead. Its touch target is now thumb-sized
- [x] final run of everything on the final build (commit `68ac17e`, 11:27 to 11:48): `test:play` 236/236,
      `tests/start.mjs` 59/59, `tests/sizes.mjs` 488 checks at the 4 sizes, `tests/webkit.mjs` all pass,
      `tests/perf.mjs` PERF OK (first swipe: worst frame 33 ms), `tests/live-check.mjs` rehearsed locally
- [x] screenshots of 3 runs looked at (`shots/livecheck-local/06-heights-*.png`): the pilot's height is
      obvious (altimeter + ring); obstacles wear their height's colour, two-height ones show both.
      Honest note: an obstacle more than about 1.5 s away is still small on a phone
- [x] merged into `main` and deployed (11:55)
- [x] live checks with screenshots, on the live site at 390x844 (11:56 to 11:58): `tests/live-check.mjs` every
      step right (screenshots in `shots/live-phase2/`, notes in `shots/live-phase2/notes.txt`),
      `tests/start.mjs` 59/59 (`shots/live-phase2-start/`). Self-review round 1 of those screenshots: nothing to fix
- [ ] full `tests/play.mjs` against the live site (after the review, so the two do not slow each other down)
- [ ] NOT LIVE YET, local commit `722f974` on `phase2`: the "NEW BEST!" badge was stretched into a wide bar
      next to "YOU BEAT ARYAN 🏆" (an old class-name clash, found in self-review round 1 of the live
      screenshots). Fixed and checked on the dev server; goes out with the next deploy, after the full
      test chain has run on that build
- [ ] independent review, round 1: started 12:02 (a fresh reviewer with only the list and the live address;
      it writes to `shots/review-round1/`, report in `shots/review-round1/REPORT.md`)

Decisions made along the way (say so in the final summary):
- There is no service worker in this project (there never was), so there is no cache version to bump.
  Pages serves `index.html` fresh and every build has new file names, so returning players get the new build.
- Wall bump forgiveness: the second half of a quick double swipe (same direction, within 0.25 s of the first
  move starting), a swipe replayed from the input buffer, and swipes during mercy frames or a boost do not
  count as wall bumps. A deliberate swipe at the wall does.
- "The wall" is the edge of the 3-lane corridor (where the rails run), not the face of a particular building.
- A challenge run is recorded as an endless run. A tie is worded "A TIE WITH <name>!".
- The shield (pick-up, bubble, banner) is violet now: cyan means "top height".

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
- [x] `node tests/pilot.mjs` — human-speed test pilot (difficulty check only; never used for "Aryan's best")
- [x] `node tests/sizes.mjs` — screenshots of every screen at 6 screen sizes
- [x] `node tests/webkit.mjs` — smoke test in the Safari engine (loads, start screen, a run, game over, share card)
- [x] `node tests/capture.mjs` — records the reel clips (`--dry` rehearses the seven clips and prints what happens)
- [x] Clean-clone build: `npm ci` → fairness check → build works from a fresh checkout, exactly as the Pages workflow runs it

### Publishing
- [x] Pages workflow, one-command deploy script (`npm run deploy`), README
- [x] Live: https://aryan-punjwani.github.io/run-away-from-aryan/ (repo: github.com/Aryan-Punjwani/run-away-from-aryan)
- [x] Commits use the account's GitHub noreply address; the only photo in the repo is `assets/aryan-face.png`

### Update 2 (2026-12-17): play-test fixes, faster dodges, renamed to "Run Away From Aryan"
- [x] "Aryan's best" is no longer a bot's score: it stayed unset (shown as "—", no sky banner, no "YOU BEAT ARYAN")
      until Aryan set his own real score (done in Update 3: 9,217)
- [x] Aryan is on screen during the whole run: low behind you and smaller while he is back, bigger at your shoulder
      after a stumble, never over the lane ahead (`tests/chaser-probe.mjs` measures it for all 9 positions)
- [x] Start screen frames his face fully between the title and the score boxes from the first frame
      (`tests/menu-face.mjs` checks 9 phone sizes)
- [x] Share card says "I SCORED"; share text "I scored X in Run Away From Aryan 🚀 Can you escape? <link>"
- [x] Warm-up: the first ~16 s (440 m) use only single-row patterns, ~35% wider gaps, speed held near 25 m/s
- [x] Hint says "SWIPE TO FLY" on any touch device (decided up front), keys only on desktop
- [x] Game-over line: "You hit a skyscraper. Aryan caught up." (same pattern for every cause)
- [x] Dodges ~30% faster: move time 0.13 s → 0.09 s, same easing, input buffering unchanged
- [x] Renamed everywhere: title, logo (3 lines), tab title, link preview, manifest, share card, billboard, README

### Update 3, Phase 1 (2026-12-19): Aryan's best 9,217 + TAP TO START (shipped on its own, before the Day 10 reel)
- [x] `ARYAN_BEST = 9217`: on the start screen, in the HUD ("ARYAN'S BEST 9,217") and on the banner you fly through.
      "YOU BEAT ARYAN 🏆" needs more than 9,217, mid-run and on the game-over card. The old "no score yet" note is
      gone from the page, the code and the README.
- [x] The start button says "TAP TO START" on touch devices and "CLICK OR PRESS SPACE TO START" on desktop
      (decided from the pointer type / touch points, before any input).
- [x] A tap anywhere on the button, or a swipe anywhere on the start screen (button, title, score boxes, sky),
      starts the game. Touches are followed wherever they begin (`src/input.ts`), and the gesture that starts a
      run never also steers the pilot.
- [x] `npm run test:start` (`tests/start.mjs`): real touch taps and swipes on a phone profile, mouse + keys on
      desktop, and the plain address with no test hooks. `tests/webkit.mjs` checks tap + swipe starts in the
      Safari engine.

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
- "Aryan's best" is Aryan's own real score (9,217, `ARYAN_BEST` in `src/config.ts`). Beating him takes 9,218 or more.
