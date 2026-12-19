# Run Away From Aryan 🚀

**An endless jetpack chase in your browser. Can you escape?**

An endless jetpack runner you play in your browser. You never touch the ground: weave through a sunset skyline,
dodge cranes, drones, helicopters, blimps and lightning, grab coins, and stay ahead of Aryan, who is chasing you on
his own jetpack. If he catches you, it's over.

**▶ Play: https://aryan-punjwani.github.io/run-away-from-aryan/**

Made with AI by [@thearyanpunj](https://instagram.com/thearyanpunj). Follow for the next game.

## How to play

| | Phone | Laptop |
|---|---|---|
| Move one step | Swipe left / right / up / down | Arrow keys or WASD |
| Start / play again | Swipe or tap | Space or Enter |
| Pause | Pause button | P or Esc |
| Mute | Speaker button | M |

- The sky is a 3 x 3 grid: three lanes, three heights. Each swipe moves you one step.
- **Each height has its own colour: TOP is cyan, MIDDLE is pale yellow, LOW is orange.** Every obstacle wears a
  glowing frame in the colour of the height it blocks (two heights = two colours), three faint rails in the same
  colours run ahead of you, the ring around your pilot and the TOP / MID / LOW indicator on the left show the
  height you are on.
- The bracket ahead of you shows where you will pass the next obstacle, in the colour of your height.
  A red X on it means that spot is blocked: move.
- **Clip an edge** and you stumble: Aryan closes in for a few seconds. Stumble again while he is close and he catches you.
- **The buildings on both sides are walls.** Swipe left in the left lane (or right in the right lane) and you
  bump the wall, which counts as a stumble. Up at the top and down at the bottom are harmless.
- **Hit something head-on** and he catches you on the spot.
- **Close calls** (dodging at the last moment) pay a bonus, and chaining them pays more.
- ⚡ **Speed Boost** makes you invincible for a few seconds: smash through everything.
- 🛡 **Shield** absorbs one hit.
- Score = distance x multiplier + coins + close-call bonuses. The multiplier climbs the longer you survive.
- **Daily Course** is the same sky for everyone, and changes at midnight Toronto time. **Endless** is a new sky every run.
- **Aryan's best is 9,217.** Fly past his banner in the sky with a higher score to earn the trophy.
- **Challenge a friend:** after a run, CHALLENGE A FRIEND makes a link with your nickname, your score and the
  course you flew. Your friend flies the exact same course, sees who won, and can send it back.
  The whole challenge lives in the link: nothing is stored or sent anywhere.

Scores, settings and your optional nickname are saved on your device only. No accounts, no ads, no tracking,
no analytics, nothing collected.

## Run it yourself

```bash
npm install
npm run dev        # play at http://localhost:5173
npm run build      # type-check and build into dist/
npm run test:fair       # generate hundreds of courses and prove each one is beatable
npm run test:wall       # wall bumps and the stumble rules
npm run test:challenge  # challenge links: round trip, edited links, nicknames
npm run test:colors     # the three height colours stay apart, also for colour-blind players
npm run test:start      # the start screen with real touch: a tap or a swipe starts the game
npm run test:play       # play-test the whole game in a real browser (phone and desktop)
npm run test:perf       # frame pacing and hitch check
```

The browser tests need the game running (`npm run dev`, or `npm run preview` after a build).

## Publish an update

```bash
npm run deploy
```

That builds, commits, pushes, and waits until the new version is live on GitHub Pages
(the workflow in `.github/workflows/deploy.yml` does the publishing).

### Setting "Aryan's best"

`ARYAN_BEST` in `src/config.ts` is the score players try to beat: **9,217**, Aryan's own score. It is shown on the start
screen, in the HUD and on the banner you fly through, and "YOU BEAT ARYAN 🏆" needs a score above it (9,218 or more).
When you set a new record, put **your own real score** there and run `npm run deploy`. Never put a bot's or a test's
score there.

Speed, spacing and every other difficulty knob live in the same file, and so do the three height colours
(`ROW_COLORS`).

### Challenge links

A challenge link is the game's address plus `?c=<code>`: a few bytes (course version, score, course seed,
nickname, and a short checksum) in URL-safe text. The checksum only stops casual edits of the address; it is not
security. An edited, cut or outdated link is ignored and the normal game opens. If you change anything that alters
what a seed generates or how a run is scored, bump `COURSE_VERSION` in `src/config.ts`: links made for the old
course are then ignored instead of comparing scores from two different courses.

## How it is built

- [Three.js](https://threejs.org) for rendering, [Vite](https://vite.dev) + TypeScript for the build. That's the whole stack.
- The simulation (`src/sim`) is plain logic with no graphics, so the same code runs in the browser and in headless tests.
- Courses are stitched from hand-designed patterns by a seeded generator. Every row is checked by a validator:
  there is always a safe spot you can reach in time, at the speed you are flying. `npm run test:fair` re-checks that
  across hundreds of seeds, with a bot that has to fly them without touching anything.
- Everything is tuned for phones: instanced geometry, pooled objects, no shadows, capped pixel ratio, adaptive quality.

## Assets and credits

Everything you see and hear was made for this game:

- **Models, textures, effects, UI, icons:** generated in code (procedural low-poly geometry, canvas textures, shaders).
- **Music and sound effects:** composed and synthesised in code with the Web Audio API. No samples or recordings.
- **The face:** `assets/aryan-face.png` is a photo of Aryan, cut out from his own footage and used with his permission.
  It is the only photo in the project. Please don't reuse it.
- **Fonts:** the system's own rounded/sans fonts. Nothing is downloaded.
- **Libraries:** [three](https://github.com/mrdoob/three.js) (MIT). Build and test tools: Vite (MIT), TypeScript (Apache-2.0),
  Playwright (Apache-2.0), sharp (Apache-2.0), tsx (MIT).
- **Tools used once, locally, to make the face cutout:** FFmpeg, MediaPipe, rembg and PyMatting (all free and open source).

No third-party art, audio, characters or branding are used. This is an original game and is not affiliated with,
or endorsed by, any other game or company.

## License

The code is public so you can read it and learn from it. No license is granted to re-publish the game,
and the face image stays Aryan's.
