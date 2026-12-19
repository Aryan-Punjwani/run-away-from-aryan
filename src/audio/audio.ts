// All sound is synthesised in code with the Web Audio API. No audio files.
//
// Music: an original 8-bar loop rendered once into a few looping stems (OfflineAudioContext), so
// playing it costs nothing per frame; stems fade in and out with the action.
// Effects: tiny synth patches built from oscillators and filtered noise at trigger time.

const SR = 44100;
const STEP = 5000; // samples per 16th note  → 132.3 BPM
const STEP_S = STEP / SR;
const BAR = STEP * 16;
const BAR_S = BAR / SR;

const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

type Ctx = BaseAudioContext;

// ------------------------------------------------------------------ the tune (original)
// One chord per bar, D major: I  V  vi  IV | I  V  IV  V
const CHORDS: number[][] = [
  [62, 66, 69], [57, 61, 64], [59, 62, 66], [55, 59, 62],
  [62, 66, 69], [57, 61, 64], [55, 59, 62], [57, 61, 64],
];
const BASS = [38, 45, 47, 43, 38, 45, 43, 45];
// lead melody: [bar, step, midi, length in steps]
const LEAD: number[][] = [
  [0, 0, 78, 2], [0, 2, 81, 2], [0, 4, 83, 3], [0, 8, 81, 2], [0, 10, 78, 2], [0, 12, 76, 4],
  [1, 0, 76, 2], [1, 2, 78, 2], [1, 4, 81, 3], [1, 8, 76, 4], [1, 12, 73, 4],
  [2, 0, 74, 2], [2, 2, 78, 2], [2, 4, 83, 3], [2, 8, 81, 2], [2, 10, 78, 2], [2, 12, 74, 4],
  [3, 0, 71, 2], [3, 2, 74, 2], [3, 4, 79, 4], [3, 8, 78, 2], [3, 10, 76, 2], [3, 12, 74, 4],
  [4, 0, 81, 2], [4, 2, 83, 2], [4, 4, 86, 3], [4, 8, 83, 2], [4, 10, 81, 2], [4, 12, 78, 4],
  [5, 0, 76, 2], [5, 2, 81, 2], [5, 4, 85, 3], [5, 8, 83, 2], [5, 10, 81, 2], [5, 12, 76, 4],
  [6, 0, 79, 2], [6, 2, 83, 2], [6, 4, 86, 3], [6, 8, 83, 2], [6, 10, 79, 2], [6, 12, 83, 2], [6, 14, 86, 2],
  [7, 0, 88, 6], [7, 6, 85, 2], [7, 8, 81, 4], [7, 12, 76, 1], [7, 13, 81, 1], [7, 14, 85, 1], [7, 15, 88, 1],
];
const ARP = [0, 1, 2, 3, 2, 1, 3, 2, 0, 1, 2, 3, 4, 3, 2, 1]; // index into chord tones spread over two octaves
const COIN_SCALE = [81, 83, 86, 88, 90, 93, 95, 98];

function noiseBuffer(ctx: Ctx, seconds: number, brown = false): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let s = 0x1234abcd, last = 0;
  for (let i = 0; i < n; i++) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    const w = ((s >>> 0) / 4294967296) * 2 - 1;
    if (brown) {
      last = (last + 0.035 * w) / 1.035;
      d[i] = last * 3.2;
    } else d[i] = w;
  }
  if (brown) {
    // crossfade the seam so the loop is click-free
    const f = Math.min(2000, n >> 2);
    for (let i = 0; i < f; i++) {
      const k = i / f;
      d[i] = d[i] * k + d[n - f + i] * (1 - k);
    }
  }
  return buf;
}

// ------------------------------------------------------------------ stem builders (offline graph)
function env(g: AudioParam, t: number, peak: number, attack: number, decay: number): void {
  g.setValueAtTime(0.0001, t);
  g.exponentialRampToValueAtTime(peak, t + attack);
  g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function buildRhythm(ctx: Ctx, out: AudioNode, bar: number): void {
  const noise = stemNoise(ctx);
  const abs = bar * BAR_S; // where this bar sits in the loop
  const kick = (t: number, v: number): void => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(165, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    env(g.gain, t, v, 0.004, 0.24);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.3);
  };
  const hit = (t: number, v: number, type: BiquadFilterType, freq: number, q: number, dur: number): void => {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise;
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    env(g.gain, t, v, 0.002, dur);
    s.connect(f).connect(g).connect(out);
    s.start(t, ((abs + t) * 0.37) % 0.5); s.stop(t + dur + 0.05);
  };
  const snare = (t: number, v: number): void => {
    hit(t, v * 0.55, 'bandpass', 1900, 0.7, 0.17);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(200, t);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.08);
    env(g.gain, t, v * 0.35, 0.002, 0.1);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.15);
  };
  const bass = (t: number, midi: number, v: number): void => {
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.value = mtof(midi);
    f.type = 'lowpass'; f.Q.value = 5;
    f.frequency.setValueAtTime(1500, t);
    f.frequency.exponentialRampToValueAtTime(320, t + 0.16);
    env(g.gain, t, v, 0.006, 0.2);
    o.connect(f).connect(g).connect(out);
    o.start(t); o.stop(t + 0.26);
    // a square an octave up so the line survives phone speakers
    const o2 = ctx.createOscillator(), g2 = ctx.createGain();
    o2.type = 'square';
    o2.frequency.value = mtof(midi + 12);
    env(g2.gain, t, v * 0.16, 0.006, 0.14);
    o2.connect(g2).connect(out);
    o2.start(t); o2.stop(t + 0.2);
  };
  const BASS_PAT = [0, 0, 12, 0, 0, 12, 0, 12];
  for (let s = 0; s < 16; s++) {
    const t = s * STEP_S;
    if (s % 4 === 0) kick(t, 0.95);
    if (bar % 2 === 1 && s === 10) kick(t, 0.6);
    if (s === 4 || s === 12) snare(t, 0.8);
    if (s % 4 === 2) hit(t, 0.2, 'highpass', 7200, 0.5, 0.09);
    else if (s % 2 === 1) hit(t, 0.075, 'highpass', 8200, 0.5, 0.03);
    if (s % 2 === 0) bass(t, BASS[bar] + BASS_PAT[s >> 1], 0.34);
  }
  if (bar === 3) { snare(14 * STEP_S, 0.5); snare(15 * STEP_S, 0.65); }
  if (bar === 7) for (let s = 12; s < 16; s++) snare(s * STEP_S, 0.4 + (s - 12) * 0.14);
}

function buildHarmony(ctx: Ctx, out: AudioNode, bar: number): void {
  // pad, ducked on every kick for a pumping feel
  const padBus = ctx.createGain();
  padBus.connect(out);
  for (let b = 0; b < 8; b++) { // this bar's four kicks, and the next few while the pad rings out
    const t = b * 4 * STEP_S;
    padBus.gain.setValueAtTime(0.4, t);
    padBus.gain.linearRampToValueAtTime(1, t + 0.26);
  }
  const padF = ctx.createBiquadFilter();
  padF.type = 'lowpass'; padF.frequency.value = 1500; padF.Q.value = 0.6;
  padF.connect(padBus);
  for (const m of CHORDS[bar]) {
    for (const det of [-7, 7]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.value = mtof(m);
      o.detune.value = det;
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(0.034, 0.09);
      g.gain.setValueAtTime(0.034, BAR_S - 0.12);
      g.gain.linearRampToValueAtTime(0.0001, BAR_S + 0.04);
      o.connect(g).connect(padF);
      o.start(0); o.stop(BAR_S + 0.06);
    }
  }
  // plucked arpeggio, bouncing left / right
  const pan = (p: number): AudioNode => {
    if (!ctx.createStereoPanner) return out;
    const n = ctx.createStereoPanner();
    n.pan.value = p;
    n.connect(out);
    return n;
  };
  const left = pan(-0.55), right = pan(0.55);
  const ch = CHORDS[bar];
  const tones = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[0] + 24, ch[1] + 24];
  for (let s = 0; s < 16; s++) {
    const t = s * STEP_S;
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = mtof(tones[ARP[s]]);
    f.type = 'lowpass'; f.frequency.value = 2400; f.Q.value = 1.2;
    env(g.gain, t, s % 4 === 0 ? 0.075 : 0.05, 0.003, 0.15);
    o.connect(f).connect(g).connect(s % 2 ? right : left);
    o.start(t); o.stop(t + 0.2);
  }
}

function buildLead(ctx: Ctx, out: AudioNode, bar: number): void {
  const bus = ctx.createGain();
  bus.connect(out);
  // one echo, three 16ths later
  const delay = ctx.createDelay(1), fb = ctx.createGain();
  delay.delayTime.value = STEP_S * 3;
  fb.gain.value = 0.28;
  bus.connect(delay).connect(fb).connect(out);
  const lfo = ctx.createOscillator(), lfoG = ctx.createGain();
  lfo.frequency.value = 5.6;
  lfoG.gain.value = 9; // cents of vibrato
  lfo.connect(lfoG);
  lfo.start(0);
  for (const [noteBar, step, midi, len] of LEAD) {
    if (noteBar !== bar) continue;
    const t = step * STEP_S;
    const d = len * STEP_S;
    const f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = 'lowpass'; f.frequency.value = 3200; f.Q.value = 0.8;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.11, t + 0.012);
    g.gain.setValueAtTime(0.085, t + Math.max(0.03, d - 0.05));
    g.gain.linearRampToValueAtTime(0.0001, t + d + 0.03);
    f.connect(g).connect(bus);
    const types: OscillatorType[] = ['square', 'triangle'];
    for (let k = 0; k < 2; k++) {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = types[k];
      o.frequency.value = mtof(midi - (k ? 12 : 0));
      og.gain.value = k ? 0.9 : 0.55;
      lfoG.connect(o.detune);
      o.connect(og).connect(f);
      o.start(t); o.stop(t + d + 0.05);
    }
  }
}

/** Two bars of urgency that sit on top of every chord (an A pedal): plays while Aryan is close. */
function buildTension(ctx: Ctx, out: AudioNode, bar: number): void {
  const GALLOP = [1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1];
  for (let s = 0; s < 16; s++) {
    if (!GALLOP[s]) continue;
    const t = s * STEP_S;
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.value = mtof(s % 4 === 0 ? 69 : bar === 1 && s > 11 ? 70 : 57);
    f.type = 'bandpass'; f.frequency.value = 1500 + (bar * 16 + s) * 45; f.Q.value = 2.5;
    env(g.gain, t, 0.3, 0.003, 0.085);
    o.connect(f).connect(g).connect(out);
    o.start(t); o.stop(t + 0.12);
  }
}

// ------------------------------------------------------------------ offline rendering
// Each bar is rendered on its own small offline context and the results are laid end to end.
// One context for the whole loop would hold ~800 nodes for 16 seconds and takes several seconds
// to render; a bar at a time is 20x less work, runs on several threads at once, and never blocks
// the page for more than a few milliseconds. The music is ready by the time the start screen is.
type BarBuilder = (ctx: Ctx, out: AudioNode, bar: number) => void;
type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;
type Gate = <T>(job: () => Promise<T>) => Promise<T>;

const TAIL = Math.floor(SR * 1.1); // room for a bar's last notes (and their echo) to ring out

let stemNoiseBuf: AudioBuffer | null = null;
/** One second of white noise shared by every bar of the drum stem. */
function stemNoise(ctx: Ctx): AudioBuffer {
  if (!stemNoiseBuf) stemNoiseBuf = noiseBuffer(ctx, 1);
  return stemNoiseBuf;
}

function offlineCtor(): OfflineCtor | null {
  const w = window as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  return w.OfflineAudioContext ?? w.webkitOfflineAudioContext ?? null;
}

/**
 * At most `max` jobs at a time, first come first served, and never two starts in the same
 * breath: setting up a bar takes a few milliseconds of main-thread time, so starts are spaced
 * out to leave room for frames in between.
 */
function makeGate(max: number, spacingMs: number): Gate {
  let running = 0;
  let lastStart = -1e9;
  let timer = 0;
  const waiting: (() => void)[] = [];
  const pump = (): void => {
    timer = 0;
    if (!waiting.length || running >= max) return;
    const wait = lastStart + spacingMs - performance.now();
    if (wait > 0) {
      timer = window.setTimeout(pump, wait);
      return;
    }
    lastStart = performance.now();
    running++;
    (waiting.shift() as () => void)();
    if (waiting.length && running < max) timer = window.setTimeout(pump, spacingMs);
  };
  return <T>(job: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        let p: Promise<T>;
        try {
          p = job();
        } catch (err) {
          p = Promise.reject(err);
        }
        p.then(resolve, reject).then(() => {
          running--;
          if (!timer) timer = window.setTimeout(pump, 0);
        });
      });
      if (!timer) timer = window.setTimeout(pump, 0);
    });
}

function renderBar(Off: OfflineCtor, build: BarBuilder, bar: number, channels: number): Promise<AudioBuffer> {
  const off = new Off(channels, BAR + TAIL, SR);
  build(off, off.destination, bar);
  return new Promise((resolve, reject) => {
    let done = false;
    off.oncomplete = (e) => { if (!done) { done = true; resolve(e.renderedBuffer); } };
    try {
      const p = off.startRendering() as Promise<AudioBuffer> | undefined;
      if (p && typeof p.then === 'function') p.then((b) => { if (!done) { done = true; resolve(b); } }, reject);
    } catch (err) {
      reject(err);
    }
  });
}

async function renderStem(build: BarBuilder, bars: number, channels: number, gate: Gate): Promise<AudioBuffer | null> {
  const Off = offlineCtor();
  if (!Off) return null;
  const loopLen = bars * BAR;
  let out: AudioBuffer;
  try {
    out = new AudioBuffer({ numberOfChannels: channels, length: loopLen, sampleRate: SR });
  } catch {
    out = new Off(1, 1, SR).createBuffer(channels, loopLen, SR);
  }
  const jobs: Promise<void>[] = [];
  for (let bar = 0; bar < bars; bar++) {
    jobs.push(gate(() => renderBar(Off, build, bar, channels)).then((part) => {
      // lay the bar into the loop; whatever rings past the end wraps round to the start, so it loops seamlessly
      for (let c = 0; c < channels; c++) {
        const src = part.getChannelData(c), dst = out.getChannelData(c);
        let j = bar * BAR;
        for (let i = 0; i < src.length; i++) {
          dst[j] += src[i];
          if (++j === loopLen) j = 0;
        }
      }
    }));
  }
  await Promise.all(jobs);
  return out;
}

// ------------------------------------------------------------------ the engine
const STEM_RHYTHM = 0, STEM_HARMONY = 1, STEM_LEAD = 2, STEM_TENSION = 3;

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private musicFilter!: BiquadFilterNode;
  private sfxBus!: GainNode;
  private humGain!: GainNode;
  private humFilter!: BiquadFilterNode;
  private humOsc!: OscillatorNode;
  private noise!: AudioBuffer;
  private silence!: AudioBuffer;
  private stems: (AudioBuffer | null)[] = [null, null, null, null];
  private stemGains: GainNode[] = [];
  private stemSrc: (AudioBufferSourceNode | null)[] = [null, null, null, null];
  private stemLevel = [0, 0, 0, 0];
  private rendering: Promise<void> | null = null;
  private stemsDone = false;
  private musicT0 = 0;
  private musicOn = false;
  private wantMusic = false;
  private lastMix = 0;
  private coinStep = 0;
  private lastCoinT = -9;
  private lastSwooshT = -9;
  private tape = 1;
  muted = false;
  unlocked = false;
  /** Number of effects triggered (tests read this). */
  sfxCount = 0;

  /** Start composing the music stems. Safe before any user gesture. */
  prerender(): void {
    if (this.rendering) return;
    const gate = makeGate(3, 14);
    const one = async (i: number, build: BarBuilder, bars: number, channels: number): Promise<void> => {
      try {
        this.stems[i] = await renderStem(build, bars, channels, gate);
      } catch {
        /* this stem stays silent; the rest of the music and all effects still work */
      }
      if (this.musicOn) this.joinStem(i);
      else if (this.wantMusic) this.startMusic();
    };
    // drums and bass first: the music can start as soon as they exist, the rest joins in time
    this.rendering = Promise.all([
      one(STEM_RHYTHM, buildRhythm, 8, 1),
      one(STEM_HARMONY, buildHarmony, 8, 2),
      one(STEM_LEAD, buildLead, 8, 1),
      one(STEM_TENSION, buildTension, 2, 1),
    ]).then(() => { this.stemsDone = true; });
  }

  /**
   * Call from user gestures (tap / key). Browsers only let sound start inside a gesture, so this is
   * what actually turns the output on. It stays cheap: the slow part, creating the audio context,
   * was already done by build() while the game was loading.
   */
  unlock(): void {
    if (!this.ctx) this.build();
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state !== 'running' && !document.hidden) {
      if (!this.unlocked) {
        // older iOS: a silent buffer played inside the gesture unlocks output
        try {
          const b = ctx.createBufferSource();
          b.buffer = this.silence;
          b.connect(ctx.destination);
          b.start(0);
        } catch {
          /* resume() below is what matters */
        }
      }
      void ctx.resume().then(() => { this.unlocked = true; }).catch(() => undefined);
    }
    this.prerender();
    if (this.wantMusic) this.startMusic();
  }

  /**
   * Create the audio context and the whole mixer. Safe before any gesture: the context just stays
   * suspended until unlock(). Creating it can take a noticeable moment on some devices, which is
   * why it happens behind the loading screen and not on the player's first swipe.
   */
  build(): void {
    if (this.ctx) return;
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const AC = w.AudioContext ?? w.webkitAudioContext;
    if (!AC) return;
    let ctx: AudioContext;
    try {
      ctx = new AC({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(comp);

    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass'; this.musicFilter.frequency.value = 18000; this.musicFilter.Q.value = 0.3;
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.62;
    this.musicBus.connect(this.musicFilter).connect(this.master);
    for (let i = 0; i < 4; i++) {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.musicBus);
      this.stemGains.push(g);
    }
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(this.master);
    this.noise = noiseBuffer(ctx, 1.5);

    // jetpack: filtered noise + a low drone, always running, volume follows the action
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.humFilter = ctx.createBiquadFilter();
    this.humFilter.type = 'bandpass'; this.humFilter.frequency.value = 340; this.humFilter.Q.value = 0.7;
    const hn = ctx.createBufferSource();
    hn.buffer = noiseBuffer(ctx, 2.2, true);
    hn.loop = true;
    hn.connect(this.humFilter).connect(this.humGain).connect(this.sfxBus);
    hn.start();
    this.humOsc = ctx.createOscillator();
    this.humOsc.type = 'sawtooth'; this.humOsc.frequency.value = 58;
    const hof = ctx.createBiquadFilter();
    hof.type = 'lowpass'; hof.frequency.value = 260;
    const hog = ctx.createGain();
    hog.gain.value = 0.3;
    this.humOsc.connect(hof).connect(hog).connect(this.humGain);
    this.humOsc.start();

    this.silence = ctx.createBuffer(1, 1, ctx.sampleRate);
  }

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(m ? 0 : 0.9, t, 0.02);
  }

  /** Tab hidden / app backgrounded. */
  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined);
  }
  resume(): void {
    if (this.ctx && this.ctx.state !== 'running' && !document.hidden) void this.ctx.resume().catch(() => undefined);
  }

  startMusic(): void {
    this.wantMusic = true;
    const ctx = this.ctx;
    if (!ctx || this.musicOn || !this.stems[STEM_RHYTHM]) return;
    this.musicT0 = ctx.currentTime + 0.06;
    this.musicOn = true;
    for (let i = 0; i < 4; i++) this.joinStem(i);
    this.lastMix = 0;
  }

  /** Start one stem in time with the others. A stem that finishes rendering late joins mid-loop. */
  private joinStem(i: number): void {
    const ctx = this.ctx, buf = this.stems[i];
    if (!ctx || !buf || !this.musicOn || this.stemSrc[i]) return;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.connect(this.stemGains[i]);
    const when = Math.max(this.musicT0, ctx.currentTime + 0.06);
    s.start(when, (when - this.musicT0) % buf.duration);
    this.stemSrc[i] = s;
  }

  /**
   * Mix for the current moment. mode: 0 menu, 1 flying, 2 paused, 3 caught / game over.
   * Called every frame; only touches the graph ~8 times a second.
   */
  update(now: number, mode: number, speedK: number, boostK: number, close: boolean): void {
    const ctx = this.ctx;
    if (!ctx || now - this.lastMix < 0.12) return;
    this.lastMix = now;
    const t = ctx.currentTime;
    const playing = mode === 1;
    const lv = this.stemLevel;
    const want0 = mode === 0 ? 0 : mode === 2 ? 0.5 : mode === 3 ? 0.55 : 1;
    const want1 = mode === 0 ? 0.8 : 0.9;
    const want2 = playing ? (speedK > 0.22 || boostK > 0.3 ? 1 : 0) : mode === 0 ? 0.55 : 0;
    const want3 = playing && close ? 1 : 0;
    const wants = [want0, want1, want2, want3];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(wants[i] - lv[i]) > 0.01) {
        lv[i] = wants[i];
        this.stemGains[i].gain.setTargetAtTime(wants[i], t, i === 3 ? 0.12 : 0.35);
      }
    }
    // muffle the music behind menus, open it right up during a boost
    const cutoff = mode === 2 ? 700 : mode === 3 ? 1100 : mode === 0 ? 5200 : 9000 + boostK * 9000;
    this.musicFilter.frequency.setTargetAtTime(cutoff, t, 0.12);
    // the tape slows when you are caught, and snaps back on restart
    const tape = mode === 3 ? 0.84 : 1 + (playing ? speedK * 0.035 + boostK * 0.04 : 0);
    if (this.stemsDone && Math.abs(tape - this.tape) > 0.004) { // (not while a stem could still join: it would land out of time)
      this.tape = tape;
      for (const s of this.stemSrc) if (s) s.playbackRate.setTargetAtTime(tape, t, mode === 3 ? 0.25 : 0.4);
    }
    // jetpack
    const hum = playing ? 0.085 + speedK * 0.05 + boostK * 0.13 : mode === 0 ? 0.05 : 0;
    this.humGain.gain.setTargetAtTime(hum, t, 0.1);
    this.humFilter.frequency.setTargetAtTime(330 + speedK * 420 + boostK * 900, t, 0.12);
    this.humOsc.frequency.setTargetAtTime(58 + speedK * 22 + boostK * 40, t, 0.12);
  }

  // ---------------------------------------------------------------- effect building blocks
  private tone(
    type: OscillatorType, f0: number, f1: number, t0: number, dur: number, vol: number,
    attack = 0.004, filterHz = 0,
  ): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + t0;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (filterHz > 0) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = filterHz;
      o.connect(f).connect(g);
    } else o.connect(g);
    g.connect(this.sfxBus);
    o.start(t); o.stop(t + dur + 0.03);
  }

  private burst(
    type: BiquadFilterType, f0: number, f1: number, q: number, t0: number, dur: number, vol: number, attack = 0.004,
  ): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + t0;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = this.noise;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.sfxBus);
    s.start(t, Math.random() * 0.8); s.stop(t + dur + 0.03);
  }

  private ok(): boolean {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return false;
    this.sfxCount++;
    return true;
  }

  // ---------------------------------------------------------------- effects
  coin(): void {
    if (!this.ok()) return;
    const now = this.ctx!.currentTime;
    if (now - this.lastCoinT < 0.035) return;
    // a run of coins climbs the scale, in key with the music
    this.coinStep = now - this.lastCoinT < 0.55 ? Math.min(COIN_SCALE.length - 1, this.coinStep + 1) : 0;
    this.lastCoinT = now;
    const f = mtof(COIN_SCALE[this.coinStep]);
    this.tone('square', f, f, 0, 0.07, 0.055, 0.002, 5200);
    this.tone('triangle', f * 1.5, f * 1.5, 0.045, 0.13, 0.085, 0.002);
  }

  swoosh(dir: number): void {
    if (!this.ok()) return;
    const now = this.ctx!.currentTime;
    if (now - this.lastSwooshT < 0.03) return;
    this.lastSwooshT = now;
    const up = dir === 2, down = dir === 3;
    this.burst('bandpass', up ? 700 : down ? 2400 : 1200, up ? 2800 : down ? 600 : 2200, 1.6, 0, 0.11, 0.13, 0.012);
  }

  bump(): void {
    if (!this.ok()) return;
    this.tone('sine', 140, 90, 0, 0.07, 0.12);
  }

  /** Shoulder into the building wall: a heavy, dull thud with a little grit (mid body so phones play it). */
  thud(): void {
    if (!this.ok()) return;
    this.tone('sine', 150, 42, 0, 0.3, 0.6, 0.003);
    this.tone('triangle', 96, 60, 0, 0.2, 0.34, 0.003);
    this.tone('square', 310, 120, 0, 0.09, 0.13, 0.002, 1100);
    this.burst('lowpass', 950, 160, 0.8, 0, 0.2, 0.5, 0.003);
    this.burst('bandpass', 2600, 900, 1.4, 0.015, 0.16, 0.14, 0.004); // grit: bits of wall coming off
  }

  near(streak: number): void {
    if (!this.ok()) return;
    this.burst('bandpass', 500, 3600, 2.2, 0, 0.2, 0.3, 0.05);
    const base = mtof(81 + Math.min(4, streak - 1) * 2);
    this.tone('triangle', base, base, 0.02, 0.1, 0.13);
    this.tone('triangle', base * 1.335, base * 1.335, 0.085, 0.22, 0.15);
  }

  pickup(boost: boolean): void {
    if (!this.ok()) return;
    if (boost) {
      this.tone('sawtooth', 180, 1500, 0, 0.42, 0.16, 0.02, 3800);
      this.burst('bandpass', 400, 5000, 1.2, 0, 0.5, 0.2, 0.1);
      const arp = [74, 78, 81, 86, 90];
      for (let i = 0; i < arp.length; i++) this.tone('square', mtof(arp[i]), mtof(arp[i]), 0.05 + i * 0.055, 0.14, 0.07, 0.003, 5000);
    } else {
      const arp = [81, 85, 88, 93];
      for (let i = 0; i < arp.length; i++) {
        this.tone('sine', mtof(arp[i]), mtof(arp[i]), i * 0.06, 0.42, 0.11);
        this.tone('triangle', mtof(arp[i] + 12), mtof(arp[i] + 12), i * 0.06, 0.25, 0.04);
      }
    }
  }

  boostEnd(): void {
    if (!this.ok()) return;
    this.burst('bandpass', 3800, 300, 1.4, 0, 0.45, 0.22, 0.02);
    this.tone('sawtooth', 900, 120, 0, 0.4, 0.09, 0.01, 2400);
  }

  smash(): void {
    if (!this.ok()) return;
    this.burst('lowpass', 2600, 300, 0.8, 0, 0.2, 0.34);
    this.tone('sine', 190, 55, 0, 0.2, 0.3);
  }

  stumble(): void {
    if (!this.ok()) return;
    this.tone('sine', 170, 48, 0, 0.24, 0.5);
    this.burst('lowpass', 1800, 200, 0.7, 0, 0.26, 0.4);
    this.tone('sawtooth', 220, 150, 0.01, 0.28, 0.1, 0.004, 1500);
    this.tone('sawtooth', 233, 158, 0.01, 0.28, 0.1, 0.004, 1500);
  }

  /** He is right behind you: a quick rising growl. */
  chaserClose(): void {
    if (!this.ok()) return;
    this.tone('sawtooth', 110, 330, 0.08, 0.34, 0.13, 0.05, 1800);
    this.tone('square', 113, 336, 0.08, 0.34, 0.05, 0.05, 1500);
  }

  escaped(): void {
    if (!this.ok()) return;
    this.tone('triangle', mtof(81), mtof(81), 0, 0.1, 0.1);
    this.tone('triangle', mtof(86), mtof(86), 0.08, 0.2, 0.11);
  }

  shieldBreak(): void {
    if (!this.ok()) return;
    this.burst('highpass', 3200, 6500, 0.6, 0, 0.32, 0.3);
    for (let i = 0; i < 5; i++) {
      const f = 1800 + Math.random() * 3600;
      this.tone('sine', f, f * 0.96, i * 0.025, 0.16 + Math.random() * 0.12, 0.05);
    }
    this.tone('sine', 150, 60, 0, 0.18, 0.3);
  }

  warn(): void {
    if (!this.ok()) return;
    this.tone('square', 1175, 1175, 0, 0.07, 0.06, 0.002, 4000);
    this.tone('square', 1175, 1175, 0.13, 0.07, 0.06, 0.002, 4000);
    this.tone('square', 1568, 1568, 0.26, 0.1, 0.07, 0.002, 4000);
  }

  strike(): void {
    if (!this.ok()) return;
    this.burst('highpass', 1800, 900, 0.5, 0, 0.14, 0.42, 0.001);
    this.burst('lowpass', 420, 90, 0.9, 0.03, 0.7, 0.42, 0.02);
  }

  mult(): void {
    if (!this.ok()) return;
    this.tone('square', mtof(78), mtof(78), 0, 0.08, 0.05, 0.003, 4500);
    this.tone('square', mtof(85), mtof(85), 0.075, 0.16, 0.06, 0.003, 4500);
  }

  caught(): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    this.sfxCount++;
    // impact, then a deflating sad-trombone slide
    this.tone('sine', 200, 40, 0, 0.36, 0.6);
    this.burst('lowpass', 2400, 160, 0.7, 0, 0.4, 0.5);
    const notes = [62, 61, 60, 59];
    for (let i = 0; i < notes.length; i++) {
      const last = i === notes.length - 1;
      const f = mtof(notes[i]);
      this.tone('sawtooth', f, last ? f * 0.89 : f * 0.985, 0.28 + i * 0.2, last ? 0.62 : 0.19, 0.15, 0.02, 1300);
      this.tone('square', f * 0.5, last ? f * 0.445 : f * 0.49, 0.28 + i * 0.2, last ? 0.62 : 0.19, 0.06, 0.02, 900);
    }
  }

  fanfare(big: boolean): void {
    if (!this.ok()) return;
    const seq = big ? [74, 78, 81, 86, 90, 93] : [81, 86, 90];
    for (let i = 0; i < seq.length; i++) {
      const f = mtof(seq[i]);
      this.tone('square', f, f, i * 0.085, 0.2, 0.075, 0.004, 5200);
      this.tone('triangle', f * 2, f * 2, i * 0.085, 0.16, 0.04);
    }
    const t = seq.length * 0.085;
    for (const m of big ? [86, 90, 93] : [86, 93]) this.tone('triangle', mtof(m), mtof(m), t, 0.55, 0.09, 0.01);
  }

  click(): void {
    if (!this.ok()) return;
    this.tone('triangle', 660, 880, 0, 0.06, 0.1, 0.002);
  }

  count(final: boolean): void {
    if (!this.ok()) return;
    const f = final ? 1175 : 784;
    this.tone('square', f, f, 0, final ? 0.22 : 0.1, 0.08, 0.003, 4200);
  }

  go(): void {
    if (!this.ok()) return;
    this.burst('bandpass', 300, 3000, 1.2, 0, 0.35, 0.22, 0.06);
    this.tone('sawtooth', 140, 520, 0, 0.3, 0.1, 0.03, 2200);
  }
}
