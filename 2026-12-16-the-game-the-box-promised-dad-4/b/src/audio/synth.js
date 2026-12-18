// Web Audio engine: mixing desk, instruments and every sound effect. Nothing is loaded.
//
// unlock()            call it from a key or pointer event; harmless to repeat
// ready               true while sound is really running. Browsers that allow it start without
//                     a gesture; until then every call is simply ignored.
// sfx(name, { x, gain, pitch, seconds, delay })   x = world position, for panning and distance
// instrument(name, { time, freq, duration, velocity })   time on the clock of context
//   kick snare hat openHat crash tom tick bass chug lead brass pad pluck keys bell riser boom
// musicLevel(0..1, seconds)   fader of the music, dry and reverberant part together
// duck(amount, seconds)       the music makes room for something
// setListener(x) setSlowmo(scale) setPaused(on)   cheap enough to call every frame
//
// Listens on the bus: callShown (the phone rings), callLine { who, seconds } (somebody talks,
// too far from the microphone to be understood), specialReady, combo.

import { Rng, clamp, lerp } from '../core/math.js';

const MUSIC_LEVEL = 0.5;
const SFX_LEVEL = 0.8;
const SILENCE = 0.0001;
const HEARING = 16;              // metres at full loudness

// Shortest pause between two of the same, in seconds
const GAPS = {
  shot: 0.035, hit: 0.035, ricochet: 0.05, footstep: 0.07, explosion: 0.04, explosionBig: 0.12, impact: 0.04,
  debris: 0.08, enemyShot: 0.05, enemyDrop: 0.05, spark: 0.05, shockwave: 0.2, phoneRing: 0.6, combo: 0.1, pickup: 0.05,
};
// Share sent into the reverb
const WET = {
  shot: 0.08, hit: 0.04, footstep: 0.03, explosion: 0.28, explosionBig: 0.45, backCrack: 0.6, shockwave: 0.4, bossRoar: 0.6,
  bossRise: 0.35, bossStamp: 0.4, bossStep: 0.3, siren: 0.2, splash: 0.2, voice: 0, phoneRing: 0.04, knee: 0.12, timeClock: 0.2,
};
// Always heard, however busy it is
const IMPORTANT = new Set(['backCrack', 'backCrackLoad', 'explosionBig', 'bossRoar', 'bossRise', 'bossStamp', 'hurt', 'phoneRing', 'voice', 'pickup', 'knee', 'timeClock']);

// Other names for the same thing, and a guess for names nobody has told us about
const GUESSES = [
  [/big|colossal|finale/i, 'explosionBig'],
  [/distant|far/i, 'distant'],
  [/explo|blast|boom/i, 'explosion'],
  [/steam|vent|hiss/i, 'steam'],
  [/splash|water/i, 'splash'],
  [/ring|phone/i, 'phoneRing'],
  [/voice|talk|murmur/i, 'voice'],
  [/clock|punch/i, 'timeClock'],
  [/helmet|visor/i, 'helmet'],
  [/coffee|sip|thermos/i, 'sip'],
  [/sigh|breath/i, 'sigh'],
  [/door|gate|tailgate/i, 'door'],
  [/lift|motor/i, 'lift'],
  [/milk|carton/i, 'milk'],
  [/whoosh|whip|swish/i, 'whoosh'],
  [/ui|select|pause|menu/i, 'ui'],
  [/alarm|siren/i, 'siren'],
  [/step/i, 'footstep'],
  [/cricket|evening/i, 'crickets'],
];

// ================================================================ instruments
// (engine, time, frequency, duration, velocity)
const INSTRUMENTS = {
  kick(a, t, f, d, v) {
    const out = a._music(0.95 * v, 0.02);
    a.tone(out, t, { f: 168, to: 47, glide: 0.075, h: 0.05, d: 0.17, g: 1 });
    a.tone(out, t, { type: 'triangle', f: 320, to: 70, glide: 0.03, d: 0.05, g: 0.5 });
    a.noise(out, t, { filter: 'highpass', f: 2600, d: 0.012, g: 0.4 });
    // The bass steps aside for a moment
    const pump = a._pump.gain;
    pump.setTargetAtTime(0.42, t, 0.004);
    pump.setTargetAtTime(1, t + 0.05, 0.05);
  },
  snare(a, t, f, d, v) {
    const out = a._music(0.62 * v, 0.16);
    a.tone(out, t, { type: 'triangle', f: 255, to: 172, glide: 0.04, d: 0.12, g: 0.75 });
    a.noise(out, t, { filter: 'bandpass', f: 1900, q: 0.6, d: 0.15, g: 0.85 });
    a.noise(out, t, { filter: 'highpass', f: 5200, d: 0.1, g: 0.55 });
  },
  hat(a, t, f, d, v) {
    a.noise(a._music(0.2 * v, 0.01), t, { filter: 'highpass', f: 8200, d: 0.035, g: 0.9 });
  },
  openHat(a, t, f, d, v) {
    a.noise(a._music(0.19 * v, 0.05), t, { filter: 'highpass', f: 7200, h: 0.04, d: 0.17, g: 0.9 });
  },
  crash(a, t, f, d, v) {
    const out = a._music(0.3 * v, 0.25);
    a.noise(out, t, { filter: 'highpass', f: 4200, h: 0.03, d: 1.5, g: 0.8 });
    a.noise(out, t, { filter: 'bandpass', f: 6400, q: 2.4, d: 0.7, g: 0.6 });
    for (const r of [1, 1.48, 2.11]) a.tone(out, t, { type: 'square', f: 2240 * r, d: 0.5, g: 0.035 });
  },
  tom(a, t, f, d, v) {
    const out = a._music(0.75 * v, 0.14);
    a.tone(out, t, { f: f * 1.75, to: f, glide: 0.07, h: 0.03, d: 0.24, g: 0.9 });
    a.noise(out, t, { filter: 'bandpass', f: 900, d: 0.04, g: 0.35 });
  },
  tick(a, t, f, d, v) {
    const out = a._music(0.24 * v, 0.14);
    a.tone(out, t, { type: 'triangle', f: f || 1500, to: (f || 1500) * 0.86, d: 0.035, g: 0.8 });
    a.noise(out, t, { filter: 'bandpass', f: 3600, q: 3, d: 0.018, g: 0.7 });
  },
  bass(a, t, f, d, v) {
    a.stack(a._bassIn, t, {
      f, oscs: [['sawtooth', 1, -5, 0.5], ['sawtooth', 1, 6, 0.5], ['square', 0.5, 0, 0.38]],
      a: 0.004, h: Math.max(0.01, d - 0.05), d: 0.05, g: 0.62 * v, cut: [2400, 2600, 480], sweep: [0.005, Math.max(0.06, d)], q: 2,
    });
  },
  // Two strings, palm on the bridge
  chug(a, t, f, d, v) {
    a.stack(a._chugIn, t, {
      f, oscs: [['sawtooth', 1, -8, 0.5], ['sawtooth', 1.4983, 7, 0.45], ['sawtooth', 2, 3, 0.22]],
      a: 0.003, h: Math.max(0.005, d * 0.45), d: 0.07, g: 0.5 * v, cut: [2800, 3000, 700], sweep: [0.004, 0.09],
    });
  },
  lead(a, t, f, d, v) {
    const out = a._music(0.25 * v, 0.16, 0.26);
    a.stack(out, t, {
      f, oscs: [['sawtooth', 1, -10, 0.42], ['sawtooth', 1, 9, 0.42], ['square', 1, 0, 0.2], ['sawtooth', 2, 4, 0.13]],
      a: 0.01, h: Math.max(0.02, d - 0.06), d: 0.11, g: 0.9, cut: [f * 3, Math.min(9500, f * 9), Math.min(7500, f * 5)], sweep: [0.03, 0.22], q: 1.4,
      vibrato: d > 0.3 ? 0.007 : 0,
    });
  },
  brass(a, t, f, d, v) {
    const out = a._music(0.26 * v, 0.26);
    a.stack(out, t, {
      f, oscs: [['sawtooth', 1, -7, 0.4], ['sawtooth', 1, 8, 0.4], ['sawtooth', 0.5, 0, 0.3]],
      a: 0.022, h: Math.max(0.02, d - 0.07), d: 0.14, g: 0.9, cut: [f * 1.4, Math.min(6200, f * 7), f * 3], sweep: [0.06, 0.25], q: 0.9,
    });
  },
  pad(a, t, f, d, v) {
    const out = a._music(0.1 * v, 0.45);
    a.stack(out, t, {
      f, oscs: [['sawtooth', 1, -13, 0.4], ['sawtooth', 1, 12, 0.4], ['triangle', 2, 0, 0.3]],
      a: Math.min(0.3, d * 0.25), h: d * 0.6, d: d * 0.45, g: 0.9, cut: [600, 1900, 800], sweep: [d * 0.5, d * 0.5],
    });
  },
  pluck(a, t, f, d, v) {
    const out = a._music(0.2 * v, 0.22, 0.2);
    a.stack(out, t, {
      f, oscs: [['triangle', 1, 0, 0.7], ['sawtooth', 1, 5, 0.3], ['triangle', 2, -4, 0.25]],
      a: 0.002, h: 0.01, d: Math.max(0.14, d), g: 0.9, cut: [Math.min(9000, f * 10), Math.min(9000, f * 10), f * 1.6], sweep: [0.002, 0.12], q: 1.6,
    });
  },
  // Soft electric piano, the one in the living room
  keys(a, t, f, d, v) {
    const out = a._music(0.34 * v, 0.36);
    a.fm(out, t, { f, ratio: 1, index: 1.1 * v, a: 0.004, h: 0.02, d: Math.max(0.8, d * 1.7), g: 0.62, fade: 0.5 });
    a.fm(out, t, { f, ratio: 14, index: 0.16 * v, a: 0.002, d: 0.16, g: 0.18, fade: 0.1 });
  },
  bell(a, t, f, d, v) {
    a.fm(a._music(0.2 * v, 0.5), t, { f, ratio: 3.51, index: 2.2, a: 0.002, d: Math.max(0.7, d), g: 0.6, fade: 0.4 });
  },
  riser(a, t, f, d, v) {
    const out = a._music(0.3 * v, 0.2);
    a.noise(out, t, { filter: 'bandpass', f: 400, to: 7000, q: 1.5, a: d * 0.95, d: 0.04, g: 0.8, glide: d });
    a.tone(out, t, { type: 'sawtooth', f: 110, to: 440, glide: d, a: d * 0.95, d: 0.04, g: 0.12 });
  },
  boom(a, t, f, d, v) {
    const out = a._music(0.9 * v, 0.3);
    a.tone(out, t, { f: 95, to: 32, glide: 0.5, h: 0.08, d: 0.8, g: 0.9 });
    a.noise(out, t, { filter: 'lowpass', f: 900, to: 90, d: 0.6, g: 0.6 });
  },
};

// ================================================================ effects
// (engine, output, time, pitch, seconds)
const EFFECTS = {
  // ---- Len
  shot(a, o, t, p) {
    const w = a.rng.range(0.96, 1.05) * p;
    a.tone(o, t, { type: 'square', f: 1750 * w, to: 210 * w, glide: 0.07, d: 0.085, g: 0.22 });
    a.tone(o, t, { f: 260 * w, to: 70, glide: 0.05, d: 0.08, g: 0.6 });
    a.noise(o, t, { filter: 'highpass', f: 2400, d: 0.035, g: 0.42 });
    a.noise(o, t, { f: 1100 * w, to: 500, q: 0.7, d: 0.09, g: 0.34 });
  },
  jump(a, o, t, p) {
    a.noise(o, t, { f: 500, to: 1300 * p, q: 0.9, a: 0.02, d: 0.13, g: 0.25 });
    a.tone(o, t, { type: 'triangle', f: 150 * p, to: 290 * p, glide: 0.1, d: 0.12, g: 0.22 });
    a.jingle(o, t + 0.02, 0.1);
  },
  land(a, o, t, p) {
    a.tone(o, t, { f: 130 * p, to: 46, glide: 0.08, d: 0.14, g: 0.8 });
    a.noise(o, t, { filter: 'lowpass', f: 900, to: 200, d: 0.12, g: 0.5 });
    a.jingle(o, t + 0.015, 0.2);
  },
  knee(a, o, t, p) {
    for (const [at, f, g] of [[0, 2300, 0.8], [0.021, 1650, 1], [0.058, 2700, 0.45]]) {
      a.noise(o, t + at, { f: f * p, q: 7, d: 0.016, g });
      a.tone(o, t + at, { type: 'triangle', f: f * 0.42 * p, to: f * 0.2, d: 0.018, g: g * 0.5 });
    }
  },
  footstep(a, o, t, p) {
    const w = a.rng.range(0.88, 1.12) * p;
    a.tone(o, t, { f: 105 * w, to: 50, d: 0.06, g: 0.55 });
    a.noise(o, t, { f: 750 * w, to: 320, q: 0.8, d: 0.05, g: 0.34 });
    if (a.rng.next() < 0.4) a.jingle(o, t + 0.01, 0.07);
  },
  ladder(a, o, t, p) {
    const w = a.rng.range(0.94, 1.07) * p;
    a.tone(o, t, { type: 'triangle', f: 620 * w, d: 0.12, g: 0.24 });
    a.tone(o, t, { f: 1480 * w, d: 0.09, g: 0.12 });
    a.noise(o, t, { f: 1500, q: 1, d: 0.03, g: 0.32 });
  },
  slide(a, o, t, p) {
    a.noise(o, t, { f: 2200 * p, to: 700, q: 0.7, a: 0.02, h: 0.18, d: 0.26, g: 0.45 });
    a.noise(o, t, { filter: 'highpass', f: 5200, a: 0.01, h: 0.1, d: 0.22, g: 0.14 });
  },
  hurt(a, o, t, p) {
    a.tone(o, t, { type: 'sawtooth', f: 210 * p, to: 88, glide: 0.2, d: 0.24, g: 0.32 });
    a.tone(o, t, { f: 120, to: 42, d: 0.2, g: 0.75 });
    a.noise(o, t, { f: 1300, to: 300, d: 0.13, g: 0.65 });
    // A short word that stays behind his teeth
    a.formant(o, t + 0.05, 112, 0.2, 460, 0.5);
  },
  shield(a, o, t, p) {
    a.fm(o, t, { f: 520 * p, ratio: 1.41, index: 3, d: 0.36, g: 0.36, fade: 0.2 });
    a.noise(o, t, { f: 900, to: 2600, d: 0.16, g: 0.3 });
  },
  backCrackLoad(a, o, t, p) {
    a.tone(o, t, { type: 'sawtooth', f: 48 * p, to: 112, glide: 0.52, a: 0.4, d: 0.12, g: 0.3 });
    a.noise(o, t, { f: 300, to: 2000, q: 3, a: 0.45, d: 0.08, g: 0.36, glide: 0.5 });
    for (let i = 0; i < 6; i++) a.noise(o, t + 0.12 + i * 0.07 - i * i * 0.003, { f: 1500 + i * 190, q: 9, d: 0.012, g: 0.3 + i * 0.07 });
  },
  // Seven vertebrae and one city block
  backCrack(a, o, t, p) {
    [0, 0.016, 0.029, 0.047, 0.07, 0.099, 0.15].forEach((at, i) => {
      a.noise(o, t + at, { f: (3100 - i * 260) * p, q: 4, d: 0.024, g: 1 - i * 0.08 });
      a.tone(o, t + at, { type: 'square', f: 980 - i * 95, to: 160, glide: 0.018, d: 0.022, g: 0.42 });
    });
    a.tone(o, t + 0.01, { f: 128, to: 25, glide: 0.9, h: 0.15, d: 1.3, g: 1 });
    a.noise(o, t + 0.015, { filter: 'lowpass', f: 5600, to: 130, h: 0.05, d: 1.3, g: 0.9 });
    a.noise(o, t + 0.08, { f: 500, to: 3800, q: 0.8, a: 0.3, d: 0.8, g: 0.3, glide: 0.9 });
    a.duck(0.75, 1);
  },
  nearMiss(a, o, t, p) {
    a.noise(o, t, { f: 3600 * p, to: 700, q: 2.4, a: 0.04, d: 0.16, g: 0.55 });
  },
  power(a, o, t, p) {
    [293.7, 440, 587.3].forEach((f, i) => a.tone(o, t + i * 0.055, { type: 'triangle', f: f * p, d: 0.24, g: 0.3 }));
  },
  splash(a, o, t) {
    a.noise(o, t, { filter: 'lowpass', f: 3600, to: 400, a: 0.01, h: 0.05, d: 0.55, g: 0.7 });
    for (let i = 0; i < 5; i++) {
      const f = a.rng.range(400, 1100);
      a.tone(o, t + 0.1 + i * 0.06, { f, to: f * 1.7, d: 0.05, g: 0.14 });
    }
  },

  // ---- shots and things that are hit
  hit(a, o, t, p) {
    const w = a.rng.range(0.9, 1.12) * p;
    a.tone(o, t, { type: 'square', f: 760 * w, to: 260, d: 0.05, g: 0.2 });
    a.noise(o, t, { f: 2500 * w, q: 1.4, d: 0.05, g: 0.5 });
    a.tone(o, t, { f: 190, to: 80, d: 0.06, g: 0.4 });
  },
  ricochet(a, o, t, p) {
    const f = a.rng.range(1700, 2700) * p;
    a.tone(o, t, { f, to: f * 0.45, glide: 0.2, d: 0.22, g: 0.2 });
    a.noise(o, t, { f: 4200, q: 3, d: 0.025, g: 0.45 });
  },
  impact(a, o, t, p) {
    a.noise(o, t, { f: 1700 * p, to: 500, d: 0.08, g: 0.5 });
    a.tone(o, t, { f: 150 * p, to: 60, d: 0.08, g: 0.45 });
  },
  tick(a, o, t, p) {
    a.tone(o, t, { type: 'triangle', f: 1500 * p, d: 0.03, g: 0.35 });
  },
  pickup(a, o, t, p) {
    [587.3, 740, 880, 1174.7].forEach((f, i) => {
      a.tone(o, t + i * 0.045, { type: 'square', f: f * p, d: 0.11, g: 0.12 });
      a.tone(o, t + i * 0.045, { f: f * 2 * p, d: 0.16, g: 0.15 });
    });
  },
  milk(a, o, t, p) {
    a.tone(o, t, { f: 240 * p, to: 330, d: 0.08, g: 0.4 });
    a.tone(o, t + 0.09, { f: 300 * p, to: 410, d: 0.09, g: 0.3 });
    a.noise(o, t, { f: 900, d: 0.06, g: 0.25 });
  },

  // ---- explosions: crack, body, sub, tail
  explosion(a, o, t, p) {
    const w = a.rng.range(0.85, 1.15) * p;
    a.noise(o, t, { filter: 'highpass', f: 1800, d: 0.04, g: 0.7 });
    a.noise(o, t, { filter: 'lowpass', f: 3600 * w, to: 140, h: 0.03, d: 0.55, g: 0.85 });
    a.tone(o, t, { f: 125 * w, to: 34, glide: 0.28, h: 0.03, d: 0.34, g: 0.85 });
    a.noise(o, t + 0.07, { f: 700 * w, to: 240, q: 0.6, a: 0.02, d: 0.5, g: 0.3 });
  },
  explosionBig(a, o, t, p) {
    a.noise(o, t, { filter: 'highpass', f: 1400, d: 0.07, g: 0.9 });
    a.noise(o, t, { filter: 'lowpass', f: 5200 * p, to: 70, h: 0.14, d: 2, g: 1 });
    a.tone(o, t, { f: 105 * p, to: 22, glide: 1.1, h: 0.2, d: 1.5, g: 1 });
    a.tone(o, t + 0.12, { type: 'triangle', f: 70, to: 28, glide: 0.7, d: 0.9, g: 0.5 });
    for (let i = 0; i < 5; i++) a.noise(o, t + 0.2 + i * 0.17, { filter: 'lowpass', f: a.rng.range(800, 2200), to: 120, d: 0.4, g: 0.36 });
    a.duck(0.5, 0.7);
  },
  distant(a, o, t) {
    a.noise(o, t, { filter: 'lowpass', f: 420, to: 60, a: 0.05, h: 0.1, d: 1.3, g: 0.55 });
    a.tone(o, t, { f: 62, to: 28, a: 0.03, d: 0.9, g: 0.45 });
  },
  shockwave(a, o, t) {
    a.tone(o, t, { f: 85, to: 26, glide: 0.5, d: 0.7, g: 0.8 });
    a.noise(o, t, { f: 260, to: 2400, q: 0.8, a: 0.12, d: 0.5, g: 0.42, glide: 0.5 });
  },
  debris(a, o, t, p) {
    for (let i = 0; i < 4; i++) {
      const at = t + i * 0.05 + a.rng.range(0, 0.04);
      const f = a.rng.range(500, 1900) * p;
      a.tone(o, at, { type: 'triangle', f, to: f * 0.7, d: 0.06, g: 0.14 });
      a.noise(o, at, { f: f * 1.6, q: 2, d: 0.03, g: 0.25 });
    }
  },

  // ---- the lender's machines
  enemyDrop(a, o, t, p) {
    a.tone(o, t, { f: 115 * p, to: 36, glide: 0.16, d: 0.26, g: 0.9 });
    a.noise(o, t, { filter: 'lowpass', f: 1600, to: 200, d: 0.22, g: 0.5 });
    a.fm(o, t, { f: 210 * p, ratio: 1.73, index: 2.5, d: 0.2, g: 0.2, fade: 0.1 });
  },
  enemyShot(a, o, t, p) {
    a.tone(o, t, { type: 'sawtooth', f: 520 * p, to: 130, glide: 0.18, d: 0.2, g: 0.26 });
    a.tone(o, t, { f: 820 * p, to: 240, glide: 0.1, d: 0.14, g: 0.28 });
  },
  siren(a, o, t, p) {
    for (let i = 0; i < 4; i++) {
      const f = (i % 2 ? 980 : 740) * p;
      a.tone(o, t + i * 0.17, { type: 'square', f, to: f * 1.12, a: 0.01, h: 0.1, d: 0.06, g: 0.13 });
    }
  },
  dive(a, o, t, p) {
    a.tone(o, t, { type: 'sawtooth', f: 1500 * p, to: 360, glide: 0.75, a: 0.03, h: 0.4, d: 0.35, g: 0.15 });
    a.noise(o, t, { f: 2400, to: 700, q: 0.8, a: 0.05, h: 0.35, d: 0.4, g: 0.36 });
  },
  rocket(a, o, t, p) {
    a.noise(o, t, { f: 700, to: 2600 * p, q: 0.7, a: 0.02, h: 0.1, d: 0.45, g: 0.55 });
    a.tone(o, t, { f: 170, to: 60, d: 0.18, g: 0.5 });
  },
  stampRaise(a, o, t, p) {
    a.tone(o, t, { type: 'sawtooth', f: 70 * p, to: 180, glide: 0.5, a: 0.06, h: 0.3, d: 0.14, g: 0.2 });
    for (let i = 0; i < 6; i++) a.noise(o, t + i * 0.08, { f: 1800 + i * 160, q: 5, d: 0.02, g: 0.24 });
  },
  stamp(a, o, t, p) {
    a.tone(o, t, { f: 150 * p, to: 34, glide: 0.14, d: 0.28, g: 1 });
    a.noise(o, t, { f: 620, to: 180, q: 0.6, d: 0.16, g: 0.8 });
    a.noise(o, t + 0.11, { f: 1500, q: 1.6, d: 0.05, g: 0.28 });
  },
  shieldBreak(a, o, t, p) {
    a.noise(o, t, { f: 1500 * p, to: 400, q: 0.7, d: 0.26, g: 0.85 });
    a.tone(o, t, { type: 'triangle', f: 320, to: 80, d: 0.2, g: 0.5 });
    EFFECTS.debris(a, o, t + 0.05, 0.7);
  },
  clampLeap(a, o, t, p) {
    a.tone(o, t, { type: 'triangle', f: 210 * p, to: 780, glide: 0.14, d: 0.2, g: 0.34 });
    a.tone(o, t + 0.02, { f: 420 * p, to: 1300, glide: 0.12, d: 0.14, g: 0.14 });
  },
  clampBite(a, o, t, p) {
    a.noise(o, t, { f: 2600 * p, q: 2, d: 0.035, g: 0.9 });
    a.fm(o, t, { f: 340 * p, ratio: 2.76, index: 4, d: 0.22, g: 0.32, fade: 0.1 });
  },
  laserCharge(a, o, t, p) {
    a.tone(o, t, { f: 420 * p, to: 2100, glide: 1.05, a: 0.8, h: 0.2, d: 0.08, g: 0.13 });
    for (let i = 0; i < 9; i++) a.tone(o, t + 1.1 * (1 - Math.pow(1 - i / 9, 1.7)), { type: 'square', f: 1900 * p, d: 0.016, g: 0.1 });
  },
  laser(a, o, t, p) {
    a.tone(o, t, { type: 'sawtooth', f: 2700 * p, to: 300, glide: 0.2, d: 0.24, g: 0.24 });
    a.tone(o, t, { type: 'square', f: 1350 * p, to: 110, glide: 0.16, d: 0.2, g: 0.18 });
    a.noise(o, t, { filter: 'highpass', f: 3000, d: 0.12, g: 0.4 });
  },
  split(a, o, t, p) {
    a.tone(o, t, { f: 260 * p, to: 620, glide: 0.09, d: 0.14, g: 0.45 });
    a.tone(o, t + 0.1, { f: 390 * p, to: 930, glide: 0.09, d: 0.16, g: 0.45 });
    a.noise(o, t, { f: 1800, d: 0.08, g: 0.35 });
  },
  roll(a, o, t, p) {
    a.noise(o, t, { filter: 'lowpass', f: 420 * p, a: 0.05, h: 0.2, d: 0.25, g: 0.5 });
  },

  // ---- the final instalment
  bossRise(a, o, t) {
    a.noise(o, t, { filter: 'lowpass', f: 120, to: 520, a: 0.5, h: 1, d: 1.2, g: 1, glide: 1.8 });
    a.tone(o, t, { type: 'sawtooth', f: 28, to: 58, glide: 1.9, a: 0.4, h: 1.1, d: 0.8, g: 0.45 });
    for (let i = 0; i < 7; i++) a.noise(o, t + i * 0.24, { f: a.rng.range(200, 600), q: 1, d: 0.22, g: 0.5 });
  },
  bossRoar(a, o, t, p) {
    for (const [r, g] of [[1, 0.42], [1.26, 0.3], [1.5, 0.28], [2.02, 0.16]]) {
      a.tone(o, t, { type: 'sawtooth', f: 73 * r * p, to: 58 * r, glide: 1.2, a: 0.06, h: 0.7, d: 0.6, g });
    }
    a.noise(o, t, { f: 420, to: 160, q: 0.8, a: 0.05, h: 0.5, d: 0.7, g: 0.6 });
    a.duck(0.4, 0.7);
  },
  bossStep(a, o, t, p) {
    a.tone(o, t, { f: 82 * p, to: 27, glide: 0.25, d: 0.42, g: 1 });
    a.noise(o, t, { filter: 'lowpass', f: 700, to: 90, d: 0.32, g: 0.5 });
  },
  bossStamp(a, o, t, p) {
    a.tone(o, t, { f: 118 * p, to: 24, glide: 0.4, h: 0.06, d: 0.7, g: 1 });
    a.noise(o, t, { filter: 'lowpass', f: 2600, to: 100, h: 0.03, d: 0.6, g: 0.95 });
    a.noise(o, t, { f: 1500, q: 0.9, d: 0.05, g: 0.8 });
    a.duck(0.35, 0.25);
  },
  clawSweep(a, o, t, p) {
    a.noise(o, t, { f: 400, to: 2300 * p, q: 1.1, a: 0.25, h: 0.25, d: 0.55, g: 0.55, glide: 0.8 });
    a.tone(o, t, { type: 'sawtooth', f: 92, to: 150, a: 0.1, h: 0.6, d: 0.3, g: 0.2 });
  },
  vault(a, o, t) {
    for (let i = 0; i < 6; i++) a.noise(o, t + i * 0.05, { f: 1300, q: 6, d: 0.02, g: 0.4 });
    a.fm(o, t + 0.32, { f: 128, ratio: 1.52, index: 4, d: 0.8, g: 0.5, fade: 0.4 });
    a.tone(o, t + 0.32, { f: 90, to: 38, d: 0.35, g: 0.8 });
  },
  suction(a, o, t) {
    a.noise(o, t, { f: 260, to: 1500, q: 1.6, a: 0.7, h: 1.7, d: 0.7, g: 0.7, glide: 2.4 });
    a.tone(o, t, { type: 'triangle', f: 90, to: 240, glide: 2.4, a: 0.6, h: 1.7, d: 0.6, g: 0.26 });
  },
  inflate(a, o, t) {
    a.noise(o, t, { f: 900, to: 3200, q: 2, a: 0.3, h: 0.5, d: 0.3, g: 0.4, glide: 1 });
    a.tone(o, t, { f: 88, to: 330, glide: 1, a: 0.1, h: 0.75, d: 0.25, g: 0.4 });
    // Rubber
    for (let i = 0; i < 4; i++) a.tone(o, t + 0.2 + i * 0.2, { type: 'sawtooth', f: 620 + i * 130, to: 900 + i * 170, d: 0.09, g: 0.07 });
  },
  bossHurt(a, o, t, p) {
    a.tone(o, t, { type: 'sawtooth', f: 150 * p, to: 52, glide: 0.4, d: 0.5, g: 0.5 });
    a.fm(o, t, { f: 190 * p, ratio: 1.37, index: 5, d: 0.5, g: 0.36, fade: 0.2 });
    a.noise(o, t, { f: 900, to: 240, d: 0.35, g: 0.6 });
  },

  // ---- the rest of his life
  phoneRing(a, o, t) {
    for (const start of [0, 0.42]) {
      for (let i = 0; i < 7; i++) {
        const f = i % 2 ? 1318.5 : 1046.5;
        a.tone(o, t + start + i * 0.042, { type: 'square', f, h: 0.02, d: 0.02, g: 0.14 });
        a.tone(o, t + start + i * 0.042, { f: f * 2, h: 0.02, d: 0.02, g: 0.12 });
      }
    }
  },
  phonePick(a, o, t) {
    a.noise(o, t, { f: 2200, q: 3, d: 0.02, g: 0.6 });
    a.tone(o, t + 0.04, { f: 950, d: 0.05, g: 0.2 });
    a.noise(o, t + 0.06, { f: 1400, q: 0.6, a: 0.05, d: 0.2, g: 0.1 });
  },
  // Family, through a small loudspeaker
  voice(a, o, t, p, seconds) {
    const end = Math.max(0.3, seconds || 1.2);
    const vowels = [420, 560, 720, 840, 640, 500];
    let at = 0;
    let n = 0;
    while (at < end - 0.08 && n < 26) {
      const long = a.rng.range(0.085, 0.19);
      const melody = 1 + 0.13 * Math.sin(n * 1.7) + a.rng.range(-0.06, 0.06) - 0.1 * (at / end);
      a.formant(o, t + at, 176 * p * melody, long, a.rng.pick(vowels) * lerp(1, p, 0.4), 0.55);
      at += long + (a.rng.next() < 0.17 ? 0.12 : 0.018);
      n++;
    }
  },
  timeClock(a, o, t) {
    a.noise(o, t, { f: 2600, q: 4, d: 0.02, g: 0.7 });
    a.tone(o, t + 0.07, { f: 165, to: 62, d: 0.13, g: 0.9 });
    a.noise(o, t + 0.07, { f: 1200, d: 0.07, g: 0.8 });
    a.fm(o, t + 0.13, { f: 1480, ratio: 2.4, index: 1.4, d: 0.7, g: 0.3, fade: 0.3 });
  },
  helmet(a, o, t) {
    a.noise(o, t, { f: 480, d: 0.09, g: 0.7 });
    a.tone(o, t, { f: 210, to: 120, d: 0.1, g: 0.6 });
    a.noise(o, t + 0.12, { f: 3000, q: 5, d: 0.02, g: 0.6 });
  },
  sip(a, o, t) {
    a.noise(o, t, { f: 2100, to: 3400, q: 3, a: 0.12, h: 0.14, d: 0.1, g: 0.2 });
    a.tone(o, t + 0.46, { f: 190, to: 120, d: 0.07, g: 0.22 });
  },
  sigh(a, o, t) {
    a.noise(o, t, { f: 900, to: 420, q: 0.9, a: 0.16, h: 0.15, d: 0.7, g: 0.34, glide: 0.9 });
  },
  door(a, o, t) {
    a.tone(o, t, { f: 120, to: 52, d: 0.2, g: 0.8 });
    a.noise(o, t, { f: 700, to: 260, d: 0.13, g: 0.6 });
    a.noise(o, t + 0.09, { f: 2400, q: 5, d: 0.02, g: 0.4 });
  },
  lift(a, o, t) {
    a.tone(o, t, { type: 'triangle', f: 82, to: 98, a: 0.1, h: 0.3, d: 0.2, g: 0.3 });
  },
  steam(a, o, t) {
    a.noise(o, t, { filter: 'highpass', f: 2600, a: 0.04, h: 0.25, d: 0.45, g: 0.28 });
  },
  whoosh(a, o, t, p) {
    a.noise(o, t, { f: 400, to: 2800 * p, q: 1, a: 0.14, d: 0.24, g: 0.5, glide: 0.3 });
  },
  crickets(a, o, t) {
    for (let i = 0; i < 6; i++) a.tone(o, t + i * 0.045 + (i > 2 ? 0.35 : 0), { f: 4300, d: 0.03, g: 0.05 });
  },
  ready(a, o, t) {
    a.fm(o, t, { f: 587.3, ratio: 2, index: 1.4, d: 0.5, g: 0.3, fade: 0.3 });
    a.fm(o, t + 0.09, { f: 880, ratio: 2, index: 1.4, d: 0.6, g: 0.3, fade: 0.3 });
  },
  combo(a, o, t, p) {
    a.tone(o, t, { type: 'square', f: 440 * p, d: 0.07, g: 0.13 });
    a.tone(o, t + 0.06, { type: 'square', f: 660 * p, d: 0.14, g: 0.13 });
    a.fm(o, t + 0.06, { f: 1320 * p, ratio: 3.5, index: 1, d: 0.35, g: 0.16, fade: 0.2 });
  },
  ui(a, o, t, p) {
    a.tone(o, t, { type: 'triangle', f: 620 * p, to: 820 * p, d: 0.07, g: 0.35 });
  },
};

function saturation(amount) {
  const size = 1024;
  const curve = new Float32Array(size);
  const top = Math.tanh(amount);
  for (let i = 0; i < size; i++) curve[i] = Math.tanh(((i / (size - 1)) * 2 - 1) * amount) / top;
  return curve;
}

// ================================================================ engine
export class AudioEngine {
  constructor(bus = null) {
    this.bus = bus;
    this.context = null;
    this.musicBus = null;
    this.rng = new Rng(16800);
    this._listener = 0;
    this._slow = 1;
    this._paused = false;
    this._last = new Map();
    this._names = new Map();
    this._recent = [];

    const Context = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (Context) {
      try {
        this.context = new Context({ latencyHint: 'interactive' });
        this._build();
        this.unlock();
      } catch (error) {
        console.warn('AudioEngine: no sound on this machine.', error);
        this.context = null;
      }
    }

    if (bus) {
      bus.on('callShown', () => this.sfx('phoneRing', { gain: 0.8 }));
      bus.on('callLine', (line) => this._talk(line || {}));
      bus.on('specialReady', () => this.sfx('ready', { gain: 0.7 }));
      bus.on('combo', (info) => this.sfx('combo', { gain: 0.6, pitch: 1 + 0.12 * ((info && info.level) || 0) }));
    }
  }

  get ready() {
    return !!this.context && this.context.state === 'running';
  }

  unlock() {
    const c = this.context;
    if (!c || c.state === 'running' || c.state === 'closed') return;
    const resumed = c.resume();
    if (resumed && resumed.catch) resumed.catch(() => {});
  }

  // ---------------------------------------------------------------- the desk
  _build() {
    const c = this.context;
    const gain = (value, to) => {
      const node = c.createGain();
      node.gain.value = value;
      if (to) node.connect(to);
      return node;
    };
    const filter = (type, frequency, to, q = 0.7) => {
      const node = c.createBiquadFilter();
      node.type = type;
      node.frequency.value = frequency;
      node.Q.value = q;
      if (to) node.connect(to);
      return node;
    };

    // Saturation, then a compressor that catches whatever is left
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -11;
    limiter.knee.value = 8;
    limiter.ratio.value = 9;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.16;
    limiter.connect(c.destination);
    const warmth = c.createWaveShaper();
    warmth.curve = saturation(1.25);
    warmth.connect(limiter);
    this._master = gain(0.85, warmth);

    // Room
    this._reverb = c.createConvolver();
    this._reverb.buffer = this._room(2.3);
    this._reverb.connect(gain(0.8, this._master));

    // Effects
    this._sfxTone = filter('lowpass', 19000, this._master);
    this._sfxBus = gain(SFX_LEVEL, this._sfxTone);
    this._sfxWet = gain(1, this._reverb);

    // Music: fader > duck > tone > master, and the same for what goes into the room
    this._musicTone = filter('lowpass', 19000, this._master);
    this._duckDry = gain(1, this._musicTone);
    this._duckWet = gain(1, this._reverb);
    this.musicBus = gain(MUSIC_LEVEL, this._duckDry);
    this._musicWet = gain(MUSIC_LEVEL, this._duckWet);

    // Bass and guitar have their own amplifiers
    this._pump = gain(1, this.musicBus);
    const bassAmp = c.createWaveShaper();
    bassAmp.curve = saturation(2.6);
    bassAmp.connect(filter('lowpass', 3400, gain(0.52, this._pump)));
    this._bassIn = gain(0.9, bassAmp);
    const chugAmp = c.createWaveShaper();
    chugAmp.curve = saturation(7);
    chugAmp.connect(filter('highpass', 130, filter('lowpass', 3100, gain(0.17, this._pump))));
    this._chugIn = gain(1, chugAmp);

    // Echo, three sixteenths at 168 beats per minute
    this._echo = gain(1);
    const delay = c.createDelay(1);
    delay.delayTime.value = (60 / 168 / 4) * 3;
    const back = gain(0.34, delay);
    const damped = filter('lowpass', 2800, back);
    this._echo.connect(delay);
    delay.connect(damped);
    delay.connect(gain(0.75, this.musicBus));

    // Two seconds of noise are enough for everything
    const length = c.sampleRate * 2;
    this._noise = c.createBuffer(1, length, c.sampleRate);
    const data = this._noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = this.rng.range(-1, 1);
  }

  _room(seconds) {
    const c = this.context;
    const length = Math.floor(c.sampleRate * seconds);
    const buffer = c.createBuffer(2, length, c.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      let low = 0;
      for (let i = 0; i < length; i++) {
        const k = i / length;
        // High tones die first, as in a street between concrete walls
        const soft = lerp(0.75, 0.08, Math.sqrt(k));
        low += (this.rng.range(-1, 1) - low) * soft;
        data[i] = low * Math.pow(1 - k, 2.7) * Math.min(1, i / 260);
      }
      for (const [at, level] of [[0.011, 0.6], [0.023, 0.45], [0.037, 0.4], [0.058, 0.3]]) {
        data[Math.floor((at + channel * 0.004) * c.sampleRate)] += level;
      }
    }
    return buffer;
  }

  // ---------------------------------------------------------------- building blocks
  _envelope(param, t, a, h, d, g) {
    param.setValueAtTime(SILENCE, t);
    param.linearRampToValueAtTime(Math.max(SILENCE, g), t + a);
    if (h > 0) param.setValueAtTime(Math.max(SILENCE, g), t + a + h);
    param.exponentialRampToValueAtTime(SILENCE, t + a + h + d);
  }

  // a = attack, h = hold, d = decay, glide = time from f to `to`
  tone(out, t, { type = 'sine', f = 440, to = f, a = 0.002, h = 0, d = 0.1, g = 0.5, glide = a + h + d, detune = 0 } = {}) {
    const c = this.context;
    const osc = c.createOscillator();
    const amp = c.createGain();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(Math.max(12, f), t);
    if (to !== f) osc.frequency.exponentialRampToValueAtTime(Math.max(12, to), t + glide);
    this._envelope(amp.gain, t, a, h, d, g);
    osc.connect(amp);
    amp.connect(out);
    osc.start(t);
    osc.stop(t + a + h + d + 0.03);
  }

  noise(out, t, { filter = 'bandpass', f = 1000, to = f, q = 0.8, a = 0.001, h = 0, d = 0.1, g = 0.5, glide = a + h + d } = {}) {
    const c = this.context;
    const source = c.createBufferSource();
    const shape = c.createBiquadFilter();
    const amp = c.createGain();
    source.buffer = this._noise;
    source.loop = true;
    shape.type = filter;
    shape.Q.value = q;
    shape.frequency.setValueAtTime(f, t);
    if (to !== f) shape.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + glide);
    this._envelope(amp.gain, t, a, h, d, g);
    source.connect(shape);
    shape.connect(amp);
    amp.connect(out);
    source.start(t, this.rng.range(0, 1.9));
    source.stop(t + a + h + d + 0.03);
  }

  // One sine bending another: bells, metal, electric piano
  fm(out, t, { f = 440, ratio = 2, index = 1, a = 0.002, h = 0, d = 0.4, g = 0.4, fade = d } = {}) {
    const c = this.context;
    const end = t + a + h + d + 0.03;
    const carrier = c.createOscillator();
    const modulator = c.createOscillator();
    const depth = c.createGain();
    const amp = c.createGain();
    carrier.frequency.value = f;
    modulator.frequency.value = f * ratio;
    depth.gain.setValueAtTime(Math.max(SILENCE, f * ratio * index), t);
    depth.gain.exponentialRampToValueAtTime(Math.max(SILENCE, f * ratio * index * 0.04), t + Math.max(0.02, fade));
    this._envelope(amp.gain, t, a, h, d, g);
    modulator.connect(depth);
    depth.connect(carrier.frequency);
    carrier.connect(amp);
    amp.connect(out);
    carrier.start(t);
    modulator.start(t);
    carrier.stop(end);
    modulator.stop(end);
  }

  // Several oscillators through one filter. oscs: [type, ratio, detune, gain]
  // cut: frequency of the filter at the start, at its peak and at the end; sweep: the times
  stack(out, t, { oscs, f, a = 0.005, h = 0.1, d = 0.1, g = 0.5, cut = [8000, 8000, 8000], sweep = [0.01, 0.2], q = 0.8, vibrato = 0 }) {
    const c = this.context;
    const end = t + a + h + d + 0.03;
    const shape = c.createBiquadFilter();
    const amp = c.createGain();
    shape.type = 'lowpass';
    shape.Q.value = q;
    shape.frequency.setValueAtTime(cut[0], t);
    shape.frequency.exponentialRampToValueAtTime(cut[1], t + sweep[0]);
    shape.frequency.exponentialRampToValueAtTime(cut[2], t + sweep[0] + sweep[1]);
    this._envelope(amp.gain, t, a, h, d, g);
    shape.connect(amp);
    amp.connect(out);

    let wobble = null;
    if (vibrato > 0) {
      const lfo = c.createOscillator();
      wobble = c.createGain();
      lfo.frequency.value = 5.6;
      wobble.gain.setValueAtTime(0, t);
      wobble.gain.setValueAtTime(0, t + 0.14);
      wobble.gain.linearRampToValueAtTime(f * vibrato, t + 0.34);
      lfo.connect(wobble);
      lfo.start(t);
      lfo.stop(end);
    }
    for (const [type, ratio, detune, level] of oscs) {
      const osc = c.createOscillator();
      const part = c.createGain();
      osc.type = type;
      osc.frequency.value = f * ratio;
      osc.detune.value = detune;
      part.gain.value = level;
      if (wobble) wobble.connect(osc.frequency);
      osc.connect(part);
      part.connect(shape);
      osc.start(t);
      osc.stop(end);
    }
  }

  // One syllable: a buzz through two resonances
  formant(out, t, f, seconds, vowel, g) {
    const c = this.context;
    const osc = c.createOscillator();
    const amp = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.linearRampToValueAtTime(f * 0.93, t + seconds);
    this._envelope(amp.gain, t, 0.022, Math.max(0.01, seconds - 0.06), 0.045, g);
    for (const [centre, q, level] of [[vowel, 5, 1], [vowel * 2.3 + 250, 7, 0.5]]) {
      const band = c.createBiquadFilter();
      const part = c.createGain();
      band.type = 'bandpass';
      band.frequency.value = centre;
      band.Q.value = q;
      part.gain.value = level;
      osc.connect(band);
      band.connect(part);
      part.connect(amp);
    }
    amp.connect(out);
    osc.start(t);
    osc.stop(t + seconds + 0.06);
  }

  // The keys on his belt
  jingle(out, t, g) {
    for (let i = 0; i < 3; i++) {
      this.tone(out, t + i * 0.018 + this.rng.range(0, 0.01), { f: this.rng.range(3400, 6200), d: 0.05, g: g * 0.5 });
    }
  }

  // ---------------------------------------------------------------- music
  _music(level, wet = 0, echo = 0) {
    const c = this.context;
    const out = c.createGain();
    out.gain.value = level;
    out.connect(this.musicBus);
    if (wet > 0) {
      const send = c.createGain();
      send.gain.value = wet;
      out.connect(send);
      send.connect(this._musicWet);
    }
    if (echo > 0) {
      const send = c.createGain();
      send.gain.value = echo;
      out.connect(send);
      send.connect(this._echo);
    }
    return out;
  }

  instrument(name, { time, freq = 220, duration = 0.2, velocity = 1 } = {}) {
    const play = INSTRUMENTS[name];
    if (!play || !this.ready || velocity <= 0) return;
    const t = Math.max(this.context.currentTime, time ?? this.context.currentTime);
    play(this, t, freq, duration, velocity);
  }

  musicLevel(value, seconds = 0.05) {
    if (!this.context) return;
    const now = this.context.currentTime;
    for (const fader of [this.musicBus, this._musicWet]) {
      const level = fader.gain;
      level.cancelScheduledValues(now);
      level.setValueAtTime(level.value, now);
      level.linearRampToValueAtTime(MUSIC_LEVEL * clamp(value, 0, 1), now + Math.max(0.01, seconds));
    }
  }

  duck(amount = 0.5, seconds = 0.4) {
    if (!this.ready) return;
    const now = this.context.currentTime;
    const low = 1 - clamp(amount, 0, 1);
    for (const node of [this._duckDry, this._duckWet]) {
      const level = node.gain;
      level.cancelScheduledValues(now);
      level.setTargetAtTime(low, now, 0.015);
      level.setTargetAtTime(1, now + seconds, 0.16);
    }
  }

  // ---------------------------------------------------------------- effects
  _resolve(name) {
    if (EFFECTS[name]) return name;
    let known = this._names.get(name);
    if (known === undefined) {
      const guess = GUESSES.find(([pattern]) => pattern.test(name));
      known = guess ? guess[1] : null;
      this._names.set(name, known);
    }
    return known;
  }

  sfx(name, { x, gain = 1, pitch = 1, seconds, delay = 0 } = {}) {
    if (!this.ready || this._paused || gain <= 0) return;
    const key = this._resolve(name);
    if (!key) return;
    const c = this.context;
    const now = c.currentTime;
    const before = this._last.get(key);
    if (before !== undefined && now - before < (GAPS[key] ?? 0.02)) return;

    // In a crowd, only what matters
    const recent = this._recent;
    while (recent.length && now - recent[0] > 0.12) recent.shift();
    if (recent.length > 11 && !IMPORTANT.has(key)) return;

    let level = gain;
    let pan = 0;
    if (Number.isFinite(x)) {
      const offset = x - this._listener;
      pan = clamp(offset / 11, -0.75, 0.75);
      const far = Math.max(0, Math.abs(offset) - HEARING);
      level /= 1 + far * 0.18;
      if (level < 0.03) return;
    }
    this._last.set(key, now);
    recent.push(now);

    const out = c.createGain();
    out.gain.value = level;
    let end = out;
    if (pan !== 0 && c.createStereoPanner) {
      end = c.createStereoPanner();
      end.pan.value = pan;
      out.connect(end);
    }
    end.connect(this._sfxBus);
    const wet = WET[key] ?? 0.1;
    if (wet > 0) {
      const send = c.createGain();
      send.gain.value = wet;
      end.connect(send);
      send.connect(this._sfxWet);
    }
    EFFECTS[key](this, out, now + 0.002 + Math.max(0, delay), pitch * lerp(0.62, 1, this._slow), seconds);
  }

  // Who is it? Marta is calm, the children are high and quick, Len is Len.
  _talk({ who = '', seconds = 1.4 }) {
    const name = String(who).toLowerCase();
    let pitch = 1;
    if (name.includes('pia')) pitch = 1.75;
    else if (name.includes('theo')) pitch = 1.5;
    else if (name.includes('len')) pitch = 0.62;
    else if (name.includes('marta')) pitch = 1.15;
    this.duck(0.45, seconds);
    this.sfx('voice', { gain: 0.55, pitch, seconds: Math.min(3.4, seconds * 0.75) });
  }

  // ---------------------------------------------------------------- state of the world
  setListener(x) {
    if (Number.isFinite(x)) this._listener = x;
  }

  setSlowmo(scale) {
    const value = clamp(scale, 0, 1);
    if (Math.abs(value - this._slow) < 0.03 && !(value === 1 && this._slow !== 1)) return;
    this._slow = value;
    this._tint();
  }

  setPaused(on) {
    if (this._paused === !!on) return;
    this._paused = !!on;
    this._tint();
  }

  // Slow motion and breaks are heard through a wall.
  _tint() {
    if (!this.context) return;
    const now = this.context.currentTime;
    const k = clamp((this._slow - 0.2) / 0.7, 0, 1);
    const music = this._paused ? 420 : 700 * Math.pow(27, k);
    const sounds = this._paused ? 500 : 2200 * Math.pow(8.6, k);
    this._musicTone.frequency.setTargetAtTime(music, now, 0.05);
    this._sfxTone.frequency.setTargetAtTime(sounds, now, 0.05);
  }
}