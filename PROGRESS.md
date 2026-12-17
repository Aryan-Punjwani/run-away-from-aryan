# Progress

**Build started:** 2026-12-17 13:45 (America/Toronto)

> Note: the computer was in standby from about 15:02 to 17:57 (nothing ran in that window).

## Done
- [x] Project folder, git init, dependencies (three, vite, typescript, playwright)
- [x] PLAN.md
- [x] Face cutout → `assets/aryan-face.png` (the only image of Aryan in the repo)
- [x] Sim core: 3x3 grid, pattern-based generator, fairness validator, collision (crash / stumble / near miss),
      chaser, score + multiplier, coins, power-ups (boost + shield), "Aryan's best" gate
- [x] Fairness test (`npm run test:fair`): 400 seeds x 9 km, strict bot never touched anything
- [x] Rendering: sunset sky dome, instanced city with lit windows, low-poly clouds, 10 obstacle types,
      player + chaser (cutout head), coins, pickups, flames, particles, speed lines, lane lights, sight marker
- [x] Input (swipe on touchmove, keys, mouse), game loop + state machine, HUD, start / pause / game over screens
- [x] Audio engine (music stems rendered in code, jetpack hum, all effects), share card, debug hooks
- [x] First playable build runs clean (no console errors) on phone and desktop viewports

## Next up
1. GitHub: personal login → repo → Actions deploy → live link (publish early)
2. Automated play tests (Playwright, touch + keys), full fairness run, performance check
3. Feel + difficulty tuning, set "Aryan's best" from a real bot run
4. Icons, manifest, link-preview image, README
5. Footage clips of the live game

## Known issues
- Not yet tested on a real iPhone (only emulated viewports)

## Tuning notes
- Camera: narrowed FOV (56° portrait) and pulled back to 10 m so distant obstacles read larger.
- Added a "sight" bracket on the next row (cyan = clear, red = blocked) because judging which of the 9 cells an
  obstacle is in was hard in 3D.
- In-lane towers recoloured (warm, hazard-striped crown) so they never look like backdrop buildings.
- Scenery windows dimmed (fewer lit), drones/helicopters enlarged + red halo for contrast.
