// The score: one heroic theme in D minor at 168 beats per minute, which he finally hears in
// D major, slowly, on the front step.
//
// play(section, { at, offset, restart })   switches on the next beat. `at` is a moment on the
//                 clock that update() is given, for exact starts; offset = seconds into the piece.
//                 Asking for the section that is already playing changes nothing.
// update(now)     every frame, now = real seconds (time.real). Writes the next notes.
// setIntensity    0..1: guitar from 0.25, broken chords from 0.45, second voice from 0.7
// stinger(name)   'stage' 'clockIn' 'special' 'milk' 'danger' 'victory' 'home'
// stop(seconds)   fades out
//
// While the browser still holds the sound back, the score goes on silently on the same clock.
// When it is unlocked, it joins in at the bar where it would have been.
//
// NOTATION   'D5.3' = note and length in sixteenths, '-.4' = rest. Patterns have 16 places:
//   drums  X loud, x normal, o soft      bass  r root, o octave, f fifth
//   chug   X open, x muted               arp   number of the chord tone

import { clamp } from '../core/math.js';

const BPM = 168;
const LOOK_AHEAD = 0.17;
const LEVEL = { X: 1, x: 0.75, o: 0.4 };

// ================================================================ notation
const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACCIDENTAL = { '#': 1, b: -1 };

const pitchClass = (name) => SEMITONES[name[0]] + (ACCIDENTAL[name[1]] || 0);
const frequency = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

function line(text) {
  const events = new Map();
  let at = 0;
  for (const token of text.trim().split(/\s+/)) {
    const [, note, octave, length] = /^(-|[A-G][#b]?)(\d?)\.(\d+)$/.exec(token);
    if (note !== '-') events.set(at, { midi: 12 * (Number(octave) + 1) + pitchClass(note), length: Number(length) });
    at += Number(length);
  }
  return events;
}

const QUALITIES = {
  '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m9: [0, 3, 7, 14], sus: [0, 5, 7], maj7: [0, 4, 7, 11], add9: [0, 4, 7, 14],
};
const chordCache = new Map();

// Bass note from D1 upwards, and the tones folded into the octave above A3.
function chord(name) {
  let found = chordCache.get(name);
  if (!found) {
    const [, root, quality] = /^([A-G][#b]?)(.*)$/.exec(name);
    const pc = ((pitchClass(root) % 12) + 12) % 12;
    const tones = QUALITIES[quality].map((step) => 57 + ((((pc + step - 9) % 12) + 12) % 12)).sort((a, b) => a - b);
    found = { bass: 26 + ((((pc - 2) % 12) + 12) % 12), tones };
    chordCache.set(name, found);
  }
  return found;
}

// ================================================================ the tunes
// Three short steps up and then the long one: that is how he gets out of a chair.
const THEME_A = `
  D5.3 E5.1 F5.2 A5.6 G5.2 E5.2      F5.6 D5.2 Bb4.3 D5.3 F5.2
  A5.3 G5.1 F5.2 C6.6 A5.2 F5.2      G5.8 E5.2 G5.2 C6.2 Bb5.2
  A5.3 F5.1 D5.2 D6.6 C6.2 A5.2      Bb5.6 F5.2 G5.3 A5.3 Bb5.2
  D6.4 Bb5.2 G5.2 C6.4 Bb5.2 A5.2    A5.6 C#6.2 E6.4 A5.4`;
const CHORDS_A = ['Dm', 'Bb', 'F', 'C', 'Dm', 'Bb', 'Gm', 'A'];

const THEME_B = `
  Bb5.4 A5.2 G5.2 D5.4 G5.4          E5.3 G5.3 C6.2 Bb5.4 A5.2 G5.2
  A5.6 F5.2 C5.4 F5.4                D5.3 F5.3 Bb5.2 A5.4 G5.2 F5.2
  G5.2 A5.2 Bb5.4 D6.4 C6.2 Bb5.2    C#6.6 A5.2 E5.4 G5.4
  F5.3 E5.1 D5.2 A5.6 D6.4           D6.8 C#6.4 E6.4`;
const CHORDS_B = ['Gm', 'C', 'F', 'Bb', 'Gm', 'A', 'Dm', 'A'];

const TITLE_TUNE = `
  D5.3 E5.1 F5.2 A5.6 G5.2 E5.2      F5.6 D5.2 Bb4.8
  E5.3 F5.1 G5.2 C6.6 Bb5.2 G5.2     A5.8 C#5.4 E5.4`;

const MORNING_TUNE = `
  -.4 A4.4 D5.6 -.2                  -.4 Bb4.4 D5.4 C5.4
  -.4 F4.4 Bb4.6 -.2                 A4.4 C#5.4 E5.4 A5.4`;

const SHAFT_TUNE = `
  G4.2 -.2 G4.2 Bb4.2 D5.4 C5.2 Bb4.2   A4.2 -.2 A4.2 F4.2 D4.4 E4.2 F4.2
  F4.2 -.2 F4.2 G4.2 Bb4.4 D5.4         C#5.6 E5.2 A4.4 G4.4`;

const DEBT_TUNE = `
  D5.2 -.2 Eb5.2 D5.2 A4.4 C5.4      Bb4.2 -.2 Eb5.2 G5.2 F5.4 Eb5.4
  D5.2 -.2 F5.2 Ab5.2 G5.4 F5.4      E5.4 G5.4 Bb5.4 C#5.4`;

const PAID_TUNE = `
  D5.3 E5.1 F#5.2 A5.6 B5.2 C#6.2    D6.6 C6.2 Bb5.4 F5.4
  E5.3 F#5.1 G5.2 C6.4 D6.2 E6.4     F#6.4 D6.4 A5.2 D6.6`;

const HOME_TUNE = `
  D5.3 E5.1 F#5.2 A5.6 G5.4          F#5.6 E5.2 D5.8
  D5.3 E5.1 F#5.2 B5.6 A5.4          G5.4 E5.4 D5.8`;

// ================================================================ arrangements
const STREET = {
  kick: ['X.....x.X.x.....', 'X.....x.X.x...x.'], snare: '....X.......X...', hat: 'x.o.x.o.x.o.x.o.', busyHat: '.o.o.o.o.o.o.o.o', open: '..............x.',
};
const SPRINT = {
  kick: 'X...X...X...X...', snare: ['..X...X...X...X.', '..X...X...X..oXo'], hat: 'x...x...x...x...', busyHat: '.o.o.o.o.o.o.o.o', open: '......x.......x.',
};
const SIEGE = {
  kick: ['X.xx..x.X.xx..x.', 'X.xx..x.X.x.x.xx'], snare: '....X.......X..o', hat: 'x.x.x.x.x.x.x.x.', busyHat: '.o.o.o.o.o.o.o.o', tom: ['..........x.x...', '............xxx.'],
};
const GALLOP = 'r.rrr.rrr.rrr.ro';
const GALLOP_CHUG = 'X.xxX.xxX.xxX.xx';

const part = (bars, options) => ({ bars, ...options, lead: options.lead ? line(options.lead) : null, low: options.low ? line(options.low) : null });

// pickup  steps of run-up before the first bar; title and clock-in get one beat, which makes
//         them end exactly on the cuts of the trailer
// loop    false = play once, then leave the last chord in the air
export const SECTIONS = {
  title: {
    pickup: 4,
    form: [part(4, {
      chords: ['Dm', 'Bb', 'C', 'A'], lead: TITLE_TUNE, voice: 'brass', double: true, pad: 0.9,
      kick: 'X.......X.....x.', snare: '........X.......', tom: ['............x.x.', '..........x.x.xx'], hat: 'o...o...o...o...',
      bass: 'r...r...r...r.r.', arp: '0.2.1.2.3.2.1.2.', stab: 'X...............', fill: true,
    })],
  },
  morning: {
    pickup: 4,
    quiet: true,
    form: [part(4, {
      chords: ['Dm9', 'Gm', 'Bb', 'A7'], lead: MORNING_TUNE, voice: 'pluck', pad: 0.6,
      tick: 'X...o...x...o...', bass: ['r.......f.......', 'r.......f...r...'], keys: 'x.........x.....', build: true,
    })],
  },
  promenade: {
    form: [
      part(8, { ...STREET, chords: CHORDS_A, lead: THEME_A, bass: GALLOP, chug: GALLOP_CHUG, arp: '0121323134323121', stab: 'X.....x.........', fill: true }),
      part(8, { ...STREET, chords: CHORDS_B, lead: THEME_B, bass: GALLOP, chug: GALLOP_CHUG, arp: '0.1.2.3.4.3.2.1.', pad: 0.8, stab: 'X.........x.....', fill: true }),
    ],
  },
  waterworks: {
    form: [
      part(4, {
        chords: ['Gm', 'Dm', 'Bb', 'A'], low: SHAFT_TUNE, kick: 'X..x..x...x..x..', snare: '........X.......', hat: 'x.oxx.oxx.oxx.ox', tom: ['', '', '', '..........x.xxxx'],
        bass: 'r..r..r...r..o..', arp: '0123432101234321', pad: 1, chug: 'X.....X.........',
      }),
      part(8, { ...STREET, chords: CHORDS_B, lead: THEME_B, voice: 'pluck', double: true, bass: 'r..rr.r.r..rr.ro', chug: 'X..xX.x.X..xX.x.', arp: '0123432101234321', stab: '......X.......X.', fill: true }),
    ],
  },
  grid: {
    form: [
      part(8, { ...SPRINT, chords: CHORDS_A, lead: THEME_A, double: true, bass: 'r.r.r.o.r.r.r.o.', chug: 'X.x.X.x.X.x.X.x.', arp: '0132435443253120', pad: 0.8, stab: 'X...............', fill: true }),
    ],
  },
  boss: {
    form: [
      part(4, { ...SIEGE, chords: ['Dm', 'Eb', 'Dm', 'A'], low: DEBT_TUNE, bass: 'rr.rr.rrr.rr.rro', chug: 'Xx.xX.xxX.xx.xXx', pad: 0.9, stab: 'X.....X...X.....', fill: true }),
      part(8, { ...SIEGE, chords: CHORDS_A, lead: THEME_A, double: true, bass: GALLOP, chug: GALLOP_CHUG, arp: '0121323134323121', stab: 'X.....X.........', fill: true }),
      part(4, { ...SPRINT, chords: ['Bb', 'C', 'Dm:Eb', 'A'], low: DEBT_TUNE, bass: 'rrrrrrrrrrrrrrrr', chug: 'XxxxXxxxXxxxXxxx', pad: 1, fill: true }),
    ],
  },
  finale: {
    loop: false,
    form: [part(4, {
      chords: ['D', 'Bb', 'C', 'D'], lead: PAID_TUNE, voice: 'brass', double: true, pad: 1.1,
      kick: 'X.......X...x...', snare: ['........X.......', '........X.......', '....X.......X.xx', 'X...............'], tom: ['............x.x.', '..........x.x.xx', '', ''],
      hat: 'x...x...x...x...', bass: 'r...r...r...r.r.', arp: '0.1.2.3.4.3.2.1.', stab: 'X...............', last: 'D',
    })],
  },
  home: {
    bpm: 84,
    quiet: true,
    form: [part(4, {
      chords: ['Dadd9:Gmaj7', 'Dadd9:A', 'Bm:Gmaj7', 'Asus:D'], lead: HOME_TUNE, voice: 'keys', pad: 0.5, keys: 'x.......x.......', bass: 'r.......r.......', softBass: true,
    })],
  },
};

// Every section knows its bars and its tempo.
for (const section of Object.values(SECTIONS)) {
  section.step = 60 / (section.bpm || BPM) / 4;
  section.pickup = section.pickup || 0;
  section.bars = [];
  for (const p of section.form) for (let bar = 0; bar < p.bars; bar++) section.bars.push({ part: p, bar });
}

const STINGERS = {
  stage: [['boom', 'D2', 0, 4], ['brass', 'D4', 0, 3], ['brass', 'A4', 0, 3], ['brass', 'D5', 3, 6], ['crash', 'D4', 3, 4]],
  clockIn: [['bell', 'D5', 0, 4], ['bell', 'A5', 2, 8]],
  special: [['boom', 'D2', 0, 8], ['brass', 'D4', 0, 8], ['brass', 'F#4', 0, 8], ['brass', 'A4', 0, 8], ['brass', 'D5', 0, 8], ['crash', 'D4', 0, 8]],
  milk: [['bell', 'F#5', 0, 3], ['bell', 'A5', 2, 3], ['bell', 'D6', 4, 8]],
  danger: [['brass', 'D3', 0, 3], ['brass', 'Eb4', 0, 3], ['brass', 'D3', 4, 8], ['brass', 'Ab4', 4, 8], ['boom', 'D2', 4, 8]],
  victory: [['brass', 'D5', 0, 3], ['brass', 'E5', 3, 1], ['brass', 'F#5', 4, 2], ['brass', 'A5', 6, 10], ['brass', 'D4', 6, 10], ['brass', 'F#4', 6, 10], ['boom', 'D2', 6, 8], ['crash', 'D4', 6, 8]],
  home: [['keys', 'D5', 0, 4], ['keys', 'F#5', 2, 4], ['keys', 'A5', 4, 12], ['keys', 'D4', 4, 12]],
};

const at = (pattern, bar, s) => {
  if (!pattern) return '.';
  const row = Array.isArray(pattern) ? pattern[bar % pattern.length] : pattern;
  return row[s] || '.';
};

// Second voice: the next chord tone that is at least a third below
function below(midi, tones) {
  let best = midi - 12;
  for (const tone of tones) {
    for (let t = tone; t <= midi - 3; t += 12) if (t > best) best = t;
  }
  return best;
}

// ================================================================ player
export class Music {
  constructor(audio) {
    this.audio = audio;
    this.intensity = 0.75;
    this._now = null;
    this._current = null;         // { name, section, wall, origin, step }
    this._pending = null;
    this._running = false;
    this._silent = false;
    this._stopAt = Infinity;
  }

  get currentSection() {
    if (this._pending) return this._pending.name;
    return this._current ? this._current.name : null;
  }

  play(name, { at: moment = null, offset = 0, restart = false } = {}) {
    if (!SECTIONS[name]) {
      console.warn(`Music: no section called "${name}"`);
      return;
    }
    const stopping = this._stopAt !== Infinity || this._silent;
    if (this.currentSection === name && !restart && moment === null && !stopping) return;
    this._pending = { name, moment, offset };
  }

  setIntensity(value) {
    this.intensity = clamp(value, 0, 1);
  }

  stop(seconds = 1) {
    this._pending = null;
    if (!this._current) return;
    this.audio.musicLevel(0, seconds);
    this._silent = true;
    this._stopAt = (this._now ?? 0) + seconds;
  }

  stinger(name = 'stage') {
    const notes = STINGERS[name] || STINGERS.stage;
    if (!this.audio.ready) return;
    const start = this.audio.context.currentTime + 0.02;
    const step = 60 / BPM / 4;
    for (const [instrument, note, when, length] of notes) {
      const [, pitch, octave] = /^([A-G][#b]?)(\d)$/.exec(note);
      this.audio.instrument(instrument, {
        time: start + when * step, freq: frequency(12 * (Number(octave) + 1) + pitchClass(pitch)), duration: length * step, velocity: 0.9,
      });
    }
  }

  // ---------------------------------------------------------------- frame
  update(nowSeconds) {
    const now = Number.isFinite(nowSeconds) ? nowSeconds : performance.now() / 1000;
    this._now = now;
    if (now >= this._stopAt) {
      this._current = null;
      this._stopAt = Infinity;
    }

    if (!this.audio.ready) {
      this._running = false;
      if (this._pending) {
        const { name, moment, offset } = this._pending;
        if (moment === null || moment <= now) {
          this._current = this._open(name, (moment ?? now) - offset);
          this._pending = null;
        }
      }
      return;
    }

    const clock = this.audio.context.currentTime;
    if (!this._running) {
      this._running = true;
      if (this._current) this._align(this._current, now, clock);
    }
    if (this._pending) this._switch(now, clock);

    const c = this._current;
    if (!c) return;
    const { step } = c.section;
    // After a long pause of the page: carry on where the piece would be by now
    if (c.origin + c.step * step < clock - 0.25) c.step = Math.ceil((clock + 0.03 - c.origin) / step);
    while (c.origin + c.step * step < clock + LOOK_AHEAD) {
      const time = c.origin + c.step * step;
      if (c.until !== undefined && time >= c.until - 0.001) break;
      if (time >= clock - 0.02) this._write(c, c.step, time);
      c.step++;
    }
  }

  _open(name, wall) {
    return { name, section: SECTIONS[name], wall, origin: 0, step: 0, until: undefined };
  }

  _align(c, now, clock) {
    c.origin = clock + (c.wall - now);
    c.step = Math.max(0, Math.ceil((clock + 0.04 - c.origin) / c.section.step));
  }

  _switch(now, clock) {
    const { name, moment, offset } = this._pending;
    const old = this._current;
    let start = clock + 0.04;
    if (moment !== null) {
      start = clock + (moment - now);
      if (start > clock + LOOK_AHEAD) {
        if (old) old.until = start;
        return;
      }
    } else if (old && !this._silent) {
      // First beat that has not been written yet
      const beat = Math.ceil(old.step / 4) * 4;
      start = Math.max(start, old.origin + beat * old.section.step);
      if (start > clock + LOOK_AHEAD) {
        old.until = start;
        return;
      }
    }
    const next = this._open(name, now + (start - clock) - offset);
    next.origin = start - offset;
    next.step = Math.max(0, Math.ceil((Math.max(start, clock) - next.origin) / next.section.step - 0.001));
    this._current = next;
    this._pending = null;
    this._stopAt = Infinity;
    if (this._silent) {
      this._silent = false;
      this.audio.musicLevel(1, 0.03);
    }
  }

  // ---------------------------------------------------------------- one sixteenth
  _write(c, index, time) {
    const { section } = c;
    const { step, pickup } = section;
    const play = (name, velocity, midi = 0, length = 1) => {
      this.audio.instrument(name, { time, freq: midi ? frequency(midi) : undefined, duration: length * step, velocity });
    };
    if (index < pickup) {
      if (index === 0 && !section.quiet) play('riser', 0.8, 0, pickup);
      if (section.quiet && index === 0) play('tick', 0.8);
      return;
    }
    let i = index - pickup;
    const total = section.bars.length * 16;
    if (i >= total) {
      if (section.loop === false) return;
      i %= total;
    }
    const s = i % 16;
    const { part: p, bar } = section.bars[(i - s) / 16];
    const power = this.intensity;
    const lastBar = bar === p.bars - 1;

    const halves = p.chords[bar % p.chords.length].split(':');
    const harmony = chord(halves[s >= 8 && halves.length > 1 ? 1 : 0]);

    if (index === pickup && !section.quiet) {
      play('crash', 0.9);
      play('boom', 0.6);
    } else if (s === 0 && bar === 0 && !section.quiet) {
      play('crash', 0.7);
    }

    this._drums(p, bar, s, lastBar, power, play);
    this._rhythm(p, bar, s, harmony, power, play);
    this._voices(p, bar, s, harmony, power, play);
  }

  _drums(p, bar, s, lastBar, power, play) {
    const beat = (name, pattern, scale = 1) => {
      const level = LEVEL[at(pattern, bar, s)];
      if (level) play(name, level * scale);
    };
    const filling = p.fill && lastBar && s >= 8;
    if (filling) {
      // Down the stairs, carefully
      const k = s - 8;
      if (k % 2 === 0 || k > 3) play(k < 3 ? 'snare' : 'tom', 0.65 + k * 0.045, 52 - k * 1.7);
      if (k % 4 === 0) play('kick', 0.9);
      return;
    }
    beat('kick', p.kick);
    beat('snare', p.snare);
    beat('hat', p.hat);
    if (power > 0.55) beat('hat', p.busyHat, 0.8);
    beat('openHat', p.open);
    const tom = LEVEL[at(p.tom, bar, s)];
    if (tom) play('tom', tom, 50 - (s % 8));
    beat('tick', p.tick);
    if (p.build && lastBar) {
      if (s === 0) play('riser', 0.9, 0, 16);
      if (s >= 8 || s % 4 === 0) play('snare', 0.2 + s * 0.04);
      if (s % 4 === 0) play('kick', 0.5 + s * 0.03);
    }
  }

  _rhythm(p, bar, s, harmony, power, play) {
    const note = at(p.bass, bar, s);
    if (note !== '.') {
      const midi = harmony.bass + 12 + (note === 'o' ? 12 : note === 'f' ? 7 : 0);
      // Lasts until the next one
      let length = 1;
      while (s + length < 16 && at(p.bass, bar, s + length) === '.') length++;
      if (p.softBass) play('keys', 0.6, harmony.bass + 12, length);
      else play('bass', s % 4 === 0 ? 1 : 0.82, midi, Math.min(length, 5) * 0.92);
    }
    const chug = LEVEL[at(p.chug, bar, s)];
    if (chug && power > 0.25) play('chug', chug, harmony.bass + 12, at(p.chug, bar, s) === 'X' ? 1.8 : 0.8);

    const stab = LEVEL[at(p.stab, bar, s)];
    if (stab) for (const tone of harmony.tones) play('brass', stab * 0.5, tone, 2.4);

    const keys = LEVEL[at(p.keys, bar, s)];
    if (keys) for (const tone of harmony.tones) play('keys', keys * 0.55, tone, 8);
  }

  _voices(p, bar, s, harmony, power, play) {
    const broken = at(p.arp, bar, s);
    if (broken !== '.' && power > 0.45) {
      const n = Number(broken);
      const count = harmony.tones.length;
      play('pluck', s % 4 === 0 ? 0.62 : 0.45, harmony.tones[n % count] + 12 + 12 * Math.floor(n / count), 1.6);
    }
    if (p.pad && s === 0) {
      for (const tone of harmony.tones) play('pad', p.pad, tone, p.chords[bar % p.chords.length].includes(':') ? 8 : 16);
    } else if (p.pad && s === 8 && p.chords[bar % p.chords.length].includes(':')) {
      for (const tone of harmony.tones) play('pad', p.pad, tone, 8);
    }

    const low = p.low && p.low.get(bar * 16 + s);
    if (low) {
      play('brass', 1, low.midi, low.length * 0.94);
      play('brass', 0.7, low.midi - 12, low.length * 0.94);
      if (power > 0.7) play('lead', 0.45, low.midi + 12, low.length * 0.9);
    }
    const tune = p.lead && p.lead.get(bar * 16 + s);
    if (!tune) return;
    const voice = p.voice || 'lead';
    const length = tune.length * 0.95;
    play(voice, 1, tune.midi, length);
    if (voice === 'pluck' && p.double) play('lead', 0.72, tune.midi, length);
    else if (p.double) play(voice === 'brass' ? 'lead' : 'brass', 0.6, tune.midi - (voice === 'brass' ? 0 : 12), length);
    if (power > 0.7 && voice !== 'keys' && voice !== 'pluck' && tune.length > 1) play('lead', 0.5, below(tune.midi, harmony.tones), length);
    if (p.last && bar === p.bars - 1 && s === 0) {
      for (const tone of chord(p.last).tones) play('brass', 0.6, tone, 14);
      play('crash', 0.9);
    }
  }
}