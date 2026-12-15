import {
  TAU, clamp, saturate, lerp, smooth, hash32, createRandom
} from '../core/math.js';

import { GAME } from '../data/game.js';
import {
  LOOP_SECONDS, getMusicSection
} from '../data/cues.js';

import { EVENT } from '../sim/entities.js';

export const BPM = 180;
export const BAR_SECONDS = 240 / BPM;

const BEAT_SECONDS = 60 / BPM;
const STEP_SECONDS = BEAT_SECONDS / 4;
const STEPS_PER_BAR = 16;
const BAR_COUNT = 48;
const STEP_COUNT = BAR_COUNT * STEPS_PER_BAR;

const DEFAULT_SEED = 0x1904e917;
const EPSILON = 0.00001;

const OPEN_STRINGS = [62, 59, 55, 50, 67];

const CHORDS = Object.freeze({
  G: {
    name: 'G', root: 43, bass: 31,
    tones: [55, 59, 62, 67, 71, 74, 79],
    strings: [62, 59, 55, 50, 67],
    colors: [57, 64, 69, 76]
  },

  G6: {
    name: 'G6', root: 43, bass: 31,
    tones: [55, 59, 62, 64, 67, 71, 74, 76],
    strings: [64, 59, 55, 50, 67],
    colors: [57, 69, 74]
  },

  C: {
    name: 'C', root: 48, bass: 36,
    tones: [55, 60, 64, 67, 72, 76, 79],
    strings: [64, 60, 55, 52, 67],
    colors: [57, 62, 69, 74]
  },

  C9: {
    name: 'C9', root: 48, bass: 36,
    tones: [55, 60, 62, 64, 67, 72, 74, 76],
    strings: [62, 60, 55, 52, 67],
    colors: [57, 69, 79]
  },

  D: {
    name: 'D', root: 50, bass: 38,
    tones: [54, 57, 62, 66, 69, 74, 78],
    strings: [62, 62, 57, 50, 69],
    colors: [59, 64, 67, 71]
  },

  D7: {
    name: 'D7', root: 50, bass: 38,
    tones: [54, 57, 60, 62, 66, 69, 72, 74],
    strings: [62, 60, 57, 50, 69],
    colors: [55, 64, 67, 71]
  },

  Em: {
    name: 'Em', root: 40, bass: 28,
    tones: [52, 55, 59, 64, 67, 71, 76, 79],
    strings: [64, 59, 55, 52, 67],
    colors: [57, 62, 69, 74]
  },

  Am: {
    name: 'Am', root: 45, bass: 33,
    tones: [52, 57, 60, 64, 69, 72, 76],
    strings: [64, 60, 57, 52, 69],
    colors: [55, 59, 62, 67]
  },

  Bm: {
    name: 'Bm', root: 47, bass: 35,
    tones: [54, 59, 62, 66, 71, 74, 78],
    strings: [66, 59, 59, 54, 71],
    colors: [57, 64, 69, 76]
  },

  Dsus: {
    name: 'Dsus', root: 50, bass: 38,
    tones: [55, 57, 62, 67, 69, 74, 79],
    strings: [62, 62, 57, 50, 67],
    colors: [59, 64, 71]
  }
});

// Forty-eight bars at 180 BPM occupy exactly sixty-four seconds.
// The repeated opening intervals are answered differently in every act.
export const HARMONY = Object.freeze({
  porch: ['G', 'G6', 'C9', 'G', 'D7'],
  capture: ['Em', 'C', 'Dsus', 'D'],
  honeyglass: [
    'G', 'G6', 'C', 'G', 'Em',
    'C9', 'D', 'G', 'Am', 'D7', 'G'
  ],
  cathedral: [
    'Em', 'C9', 'G', 'D',
    'Em', 'Bm', 'C', 'Am', 'Dsus', 'D7'
  ],
  exchange: ['Em', 'Em', 'C', 'Am', 'Dsus', 'D'],
  boss: [
    'Em', 'C', 'G', 'D',
    'Em', 'Bm', 'C9', 'Am', 'Dsus', 'D7'
  ],
  epilogue: ['G6', 'G'],

  sequence: [
    'G', 'G6', 'C9', 'G',
    'D7', 'Em', 'C', 'Dsus', 'D',
    'G', 'G6', 'C', 'G', 'Em',
    'C9', 'D', 'G', 'Am', 'D7', 'G',
    'Em', 'C9', 'G', 'D', 'Em',
    'Bm', 'C', 'Am', 'Dsus', 'D7',
    'Em', 'Em', 'C', 'Am', 'Dsus', 'D',
    'Em', 'C', 'G', 'D', 'Em',
    'Bm', 'C9', 'Am', 'Dsus', 'D7',
    'G6', 'G'
  ]
});

// Numbers are MIDI pitches, not samples. The recurring phrase has a
// three-note pickup and a deliberate missing resolution until the last bar.
export const MELODIES = Object.freeze({
  porch: [
    [67, 71, 74, 71, 69, 67, 64, 62],
    [67, 71, 76, 74, 71, 67, 69, 71],
    [72, 76, 74, 67, 64, 67, 72, 69],
    [71, 74, 79, 76, 74, 71, 69, 62]
  ],

  capture: [
    [64, 67, 71, 74, 76, 71, 67, 64],
    [60, 64, 67, 72, 76, 74, 72, 67],
    [62, 67, 69, 74, 79, 74, 69, 67],
    [62, 66, 69, 74, 78, 81, 78, 74]
  ],

  honeyglass: [
    [67, 71, 74, 79, 76, 74, 71, 69],
    [67, 74, 76, 71, 79, 74, 69, 67],
    [72, 67, 76, 74, 72, 79, 76, 67],
    [71, 74, 79, 76, 74, 67, 69, 71],
    [76, 71, 67, 64, 71, 74, 76, 79],
    [72, 74, 76, 79, 76, 72, 67, 64],
    [69, 66, 62, 69, 74, 78, 74, 69],
    [67, 71, 74, 71, 79, 76, 74, 67]
  ],

  cathedral: [
    [76, 79, 83, 79, 76, 71, 67, 64],
    [72, 76, 79, 74, 72, 67, 64, 60],
    [79, 74, 71, 67, 74, 76, 79, 83],
    [78, 74, 69, 66, 74, 81, 78, 74],
    [64, 71, 76, 79, 83, 79, 76, 71],
    [71, 74, 78, 74, 71, 66, 62, 59]
  ],

  exchange: [
    [64, 67, 71, 76, 79, 76, 71, 67],
    [71, 76, 79, 83, 79, 71, 67, 64],
    [72, 76, 79, 84, 79, 76, 72, 67],
    [69, 72, 76, 81, 76, 72, 69, 64],
    [62, 67, 69, 74, 79, 81, 79, 74],
    [66, 69, 74, 78, 81, 78, 74, 69]
  ],

  boss: [
    [64, 67, 71, 74, 76, 79, 83, 79],
    [72, 67, 76, 79, 84, 79, 76, 72],
    [67, 71, 74, 79, 83, 79, 74, 71],
    [69, 74, 78, 81, 86, 81, 78, 74],
    [76, 79, 83, 79, 76, 71, 67, 64],
    [71, 74, 78, 83, 86, 83, 78, 74],
    [72, 74, 76, 79, 84, 79, 76, 74],
    [69, 72, 76, 81, 84, 81, 76, 72]
  ],

  epilogue: [
    [67, 71, 74, 71, 69, 67, 64, 62],
    [67, 71, 74, 76, 74, 71, 67, 67]
  ]
});

const ROLLS = [
  [3, 1, 0, 4, 2, 1, 0, 4, 3, 0, 1, 4, 2, 1, 0, 4],
  [4, 1, 2, 0, 4, 2, 1, 0, 3, 1, 0, 4, 2, 0, 1, 4],
  [3, 2, 1, 0, 4, 1, 2, 0, 3, 1, 4, 0, 2, 1, 4, 0],
  [2, 0, 4, 1, 3, 0, 4, 1, 2, 0, 1, 4, 3, 0, 1, 4],
  [3, 1, 4, 0, 2, 1, 4, 0, 3, 2, 0, 1, 4, 2, 0, 1]
];

const SECTION_STARTS = {
  porch: 0,
  capture: 4,
  honeyglass: 9,
  cathedral: 19,
  exchange: 30,
  boss: 36,
  epilogue: 45
};

function mod(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

function sectionAt(time) {
  const t = mod(time, LOOP_SECONDS);

  if (t < 6) return 'porch';
  if (t < 12) return 'capture';
  if (t < 26) return 'honeyglass';
  if (t < 40) return 'cathedral';
  if (t < 48) return 'exchange';
  if (t < 61) return 'boss';

  return 'epilogue';
}

function sectionName(section, bar = 0) {
  const name = String(
    typeof section === 'string'
      ? section
      : section?.key ?? section?.id ??
        section?.name ?? section?.section ?? ''
  ).toLowerCase();

  if (/porch|title|evening|intro|opening/.test(name)) {
    return 'porch';
  }

  if (/capture|launch|notice|snag|departure|hook/.test(name)) {
    return 'capture';
  }

  if (/honey|belt|prospect|stage.?1/.test(name)) {
    return 'honeyglass';
  }

  if (/cathedral|ice|fetch|hound|clemen|stage.?2/.test(name)) {
    return 'cathedral';
  }

  if (/exchange|rest|freeze|stage.?3/.test(name)) {
    return 'exchange';
  }

  if (/boss|deed|collapse|reprise|eclipse/.test(name)) {
    return 'boss';
  }

  if (/epilogue|return|home|sunset|outro|victory/.test(name)) {
    return 'epilogue';
  }

  if (Number.isFinite(section?.start)) {
    return sectionAt(section.start + 0.001);
  }

  return sectionAt(bar * BAR_SECONDS);
}

function closestPitch(notes, desired, minimum = 0, maximum = 127) {
  let best = minimum;
  let error = Infinity;

  for (const base of notes) {
    for (let octave = -2; octave <= 2; octave++) {
      const candidate = base + octave * 12;

      if (candidate < minimum || candidate > maximum) continue;

      const difference = Math.abs(candidate - desired);

      if (difference < error) {
        best = candidate;
        error = difference;
      }
    }
  }

  return best;
}

export function getChord(section, bar = 0) {
  const name = sectionName(section, bar);

  const index = mod(Math.floor(bar), BAR_COUNT);

  const naturalSection = sectionAt(
    index * BAR_SECONDS + BAR_SECONDS * 0.5
  );

  if (name === naturalSection) {
    return CHORDS[HARMONY.sequence[index]];
  }

  const progression = HARMONY[name] ?? HARMONY.porch;

  const local = mod(
    Math.floor(bar) - SECTION_STARTS[name],
    progression.length
  );

  return CHORDS[progression[local]];
}

export function chooseShotNote(
  section,
  beat = 0,
  string = 0,
  combo = 0
) {
  const bar = Math.floor(beat / 4);
  const chord = getChord(section, bar);

  const index = mod(Math.floor(string), 5);

  const base = chord.strings[index];

  const accent = mod(Math.floor(beat * 4 + 0.001), 16);

  const octave = combo >= 12 && accent % 4 === 0 ? 12 : 0;

  const desired = base +
    (index === 3 ? 12 : 7) +
    octave +
    (accent % 3 === 0 ? 3 : 0);

  return closestPitch(
    chord.tones,
    desired,
    Math.max(55, OPEN_STRINGS[index]),
    Math.min(88, OPEN_STRINGS[index] + 24)
  );
}

export function composeRoll(
  section,
  bar = 0,
  seed = DEFAULT_SEED
) {
  const name = sectionName(section, bar);

  const rng = createRandom(hash32(
    seed ^ Math.imul(bar + 1, 19049) ^
    hash32(name)
  ));

  const chord = getChord(name, bar);
  const melodies = MELODIES[name];

  const localBar = Math.floor(bar) - SECTION_STARTS[name];

  const melody = melodies[
    mod(localBar, melodies.length)
  ];

  const pattern = ROLLS[
    mod(bar + Math.floor(rng() * ROLLS.length), ROLLS.length)
  ];

  const result = [];

  const quiet = name === 'porch' || name === 'epilogue';
  const icy = name === 'cathedral';
  const urgent = name === 'exchange' || name === 'boss';

  for (let step = 0; step < STEPS_PER_BAR; step++) {
    const downbeat = step % 4 === 0;
    const melodyStep = step % 2 === 0;

    if (quiet && step % 2 && step !== 7 && step !== 13) {
      continue;
    }

    if (name === 'capture' && localBar < 2 &&
      step % 2 && step !== 3 && step !== 11) {
      continue;
    }

    if (icy && mod(localBar, 6) === 4 &&
      [3, 5, 9, 13].includes(step)) {
      continue;
    }

    let string = pattern[step];

    const desired = melody[Math.floor(step / 2)];

    if (melodyStep) {
      const candidates = [0, 1, 2, 3, 4];

      let bestCost = Infinity;

      for (const candidate of candidates) {
        const fret = desired - OPEN_STRINGS[candidate];

        if (fret < 0 || fret > (candidate === 4 ? 12 : 22)) {
          continue;
        }

        const previousString = result.at(-1)?.string;

        const cost =
          Math.abs(fret - (candidate === 4 ? 2 : 6)) * 0.19 +
          (candidate === previousString ? 3.13 : 0) +
          (candidate === pattern[step] ? -0.71 : 0);

        if (cost < bestCost) {
          bestCost = cost;
          string = candidate;
        }
      }
    }

    const minimum = OPEN_STRINGS[string];

    const maximum = minimum + (string === 4 ? 12 : 22);

    let note = chord.strings[string];

    if (melodyStep) {
      note = closestPitch(
        downbeat ? chord.tones : [...chord.tones, ...chord.colors],
        desired,
        minimum,
        maximum
      );
    } else if (step === 7 || step === 15) {
      note = closestPitch(
        [...chord.tones, ...chord.colors],
        chord.strings[string] + (rng() < 0.5 ? 2 : 5),
        minimum,
        maximum
      );
    }

    const accent = downbeat
      ? 1.07 : melodyStep ? 0.91 :
        string === 4 ? 0.69 : 0.57;

    const velocity = clamp(
      accent *
        (quiet ? 0.83 : urgent ? 1.039 : 0.93) *
        rng.range(0.91, 1.07),
      0.29, 1.17
    );

    const stepOffset = step * STEP_SECONDS;

    const swing = step % 2
      ? (quiet ? 0.009 : 0.0031)
      : 0;

    const offset = Math.max(
      0,
      stepOffset + swing +
        (downbeat ? 0 : rng.signed() * 0.0019)
    );

    result.push({
      type: 'pluck',
      step,
      offset,
      time: bar * BAR_SECONDS + offset,
      bar,
      beat: bar * 4 + step / 4,
      string,
      stringIndex: string,
      note,
      midi: note,
      fret: clamp(note - minimum, 0, 22),
      velocity,
      accent: downbeat,
      melody: melodyStep,
      brightness: quiet ? 0.61 : urgent ? 0.91 : 0.73,
      pan: (string - 2) * 0.039 + rng.signed() * 0.019,
      variation: Math.floor(rng() * 2)
    });
  }

  return result;
}

export function buildDrumPattern(section, bar = 0) {
  const name = sectionName(section, bar);
  const events = [];

  function hit(type, step, velocity, offset = 0) {
    events.push({
      type,
      step,
      velocity,
      offset: step * STEP_SECONDS + offset
    });
  }

  if (name === 'porch' || name === 'epilogue') {
    return events;
  }

  if (name === 'capture') {
    if (bar < 6) {
      hit('tom', 0, 0.53);
      hit('rim', 12, 0.43);
    } else {
      hit('kick', 0, 0.79);
      hit('kick', 8, 0.69);
      hit('snare', 12, 0.63);

      for (let i = 0; i < 16; i += 2) {
        hit('hat', i, 0.31 + i * 0.017);
      }

      if (bar === 8) {
        for (let i = 8; i < 16; i++) {
          hit(i < 12 ? 'tom' : 'snare', i,
            0.31 + (i - 8) * 0.073
          );
        }
      }
    }

    return events.sort((a, b) => a.offset - b.offset);
  }

  const boss = name === 'boss';
  const ice = name === 'cathedral';
  const exchange = name === 'exchange';

  const kicks = boss
    ? [0, 3, 6, 8, 10, 14]
    : ice
      ? [0, 7, 8, 11]
      : exchange
        ? [0, 3, 6, 8, 11, 14]
        : [0, 6, 8, 11];

  for (const step of kicks) {
    hit('kick', step,
      step === 0 || step === 8 ? 1 : 0.71
    );
  }

  for (const step of [4, 12]) {
    hit('snare', step, boss ? 1.07 : 0.91);

    if (boss || exchange) {
      hit('clap', step, 0.47, 0.007);
    }
  }

  const hatStride = boss || exchange ? 1 : 2;

  for (let i = 0; i < 16; i += hatStride) {
    const accent = i % 4 === 2;

    hit(
      i === 14 && bar % 2 ? 'open' : 'hat',
      i,
      accent ? 0.73 : i % 2 ? 0.31 : 0.49,
      i % 2 ? 0.003 : 0
    );
  }

  if (ice) {
    hit('ride', 2, 0.41);
    hit('ride', 10, 0.49);
  }

  if (bar % 4 === 3) {
    hit('tom', 10, 0.43);
    hit('snare', 13, 0.39);
    hit('tom', 14, 0.71);
    hit('snare', 15, 0.63);
  }

  if ([9, 20, 30, 36, 40, 44].includes(bar)) {
    hit('crash', 0, 0.91);
  }

  return events.sort((a, b) => a.offset - b.offset);
}

function buildBassPattern(name, bar, chord) {
  const events = [];

  if (name === 'porch' || name === 'epilogue') {
    return events;
  }

  const root = chord.bass;
  const fifth = root + 7;

  const line = name === 'capture'
    ? [[0, root, 0.43], [8, fifth, 0.39]]
    : name === 'cathedral'
      ? [
          [0, root, 0.31], [6, fifth, 0.13],
          [8, root + 12, 0.23], [14, fifth, 0.11]
        ]
      : name === 'boss'
        ? [
            [0, root, 0.19], [3, root, 0.11],
            [6, fifth, 0.13], [8, root + 12, 0.17],
            [10, fifth, 0.13], [14, root, 0.15]
          ]
        : [
            [0, root, 0.23], [4, fifth, 0.17],
            [6, root + 12, 0.091],
            [8, root, 0.21], [11, fifth, 0.13],
            [14, root + 12, 0.13]
          ];

  for (const [step, note, duration] of line) {
    events.push({
      type: 'bass',
      step,
      offset: step * STEP_SECONDS + 0.007,
      note,
      duration,
      velocity: step % 8 === 0 ? 0.91 : 0.63
    });
  }

  return events;
}

function buildBar(name, bar, seed) {
  const roll = composeRoll(name, bar, seed);
  const drumPattern = buildDrumPattern(name, bar);
  const chord = getChord(name, bar);

  const bass = buildBassPattern(name, bar, chord);

  const steps = Array.from({ length: 16 }, () => ({
    notes: [],
    drums: [],
    bass: [],
    colors: []
  }));

  for (const note of roll) steps[note.step].notes.push(note);

  for (const hit of drumPattern) {
    steps[hit.step].drums.push(hit);
  }

  for (const note of bass) steps[note.step].bass.push(note);

  if (name === 'cathedral') {
    for (const step of [2, 10]) {
      const pitch = chord.tones[
        mod(bar + step, chord.tones.length)
      ];

      steps[step].colors.push({
        type: 'harmonic',
        note: closestPitch(chord.tones, pitch + 12, 72, 95),
        velocity: 0.29,
        duration: 0.71,
        pan: step === 2 ? -0.47 : 0.47
      });
    }
  }

  if (name === 'boss' || name === 'capture') {
    for (const interval of [0, 7, 12]) {
      steps[0].colors.push({
        type: 'pad',
        note: chord.root + interval,
        duration: BAR_SECONDS * 1.17,
        velocity: name === 'boss' ? 0.49 : 0.31,
        pan: (interval - 6) * 0.047
      });
    }
  }

  return { name, bar, chord, steps };
}

export function createScore(synth, options = {}) {
  const seed = options.seed ?? DEFAULT_SEED;

  const lookahead = options.lookahead ?? 0.117;

  const cache = new Map();

  const picking = [];
  const handles = new Set();

  let mode = options.mode ?? 'director';
  let started = false;
  let paused = false;
  let disposed = false;

  let transport = 0;
  let previousTransport = 0;
  let musicalTime = 0;
  let previousMusicalTime = 0;
  let editorTime = 0;

  let audioOrigin = 0;
  let audioRunning = false;
  let nextStep = 0;
  let lastVisualStep = -1;

  let lastPresentation = null;
  let lastFrame = null;

  let currentSection = 'porch';
  let currentBar = 0;
  let currentBeat = 0;

  let eventIndex = 0;
  let shotIndex = 0;
  let lastEnemy = -100;
  let lastExplosion = -100;
  let lastImpact = -100;
  let lastGraze = -100;
  let lastBoss = -100;

  let explosionCount = 0;
  let scheduledCount = 0;
  let lastMusicScale = 1;

  function getBar(name, bar) {
    const index = mod(bar, BAR_COUNT);
    const key = `${name}:${index}`;

    if (!cache.has(key)) {
      cache.set(key, buildBar(name, index, seed));
    }

    return cache.get(key);
  }

  function contextRunning() {
    return Boolean(
      synth?.context &&
      synth.context.state === 'running' &&
      !synth.paused
    );
  }

  function remember(handle) {
    if (handle?.stop) handles.add(handle);
    return handle;
  }

  function cleanupHandles() {
    for (const handle of handles) {
      if (handle.ended) handles.delete(handle);
    }
  }

  function cancelScheduled() {
    const now = synth?.context?.currentTime ?? 0;

    for (const handle of handles) {
      if (!handle.ended) handle.stop(now);
    }

    handles.clear();
  }

  function alignAudio() {
    audioOrigin = (synth?.context?.currentTime ?? 0) -
      transport + 0.019;

    nextStep = Math.max(
      0, Math.ceil(transport / STEP_SECONDS - EPSILON)
    );

    audioRunning = contextRunning();
  }

  function reset(time = 0) {
    cancelScheduled();

    transport = Math.max(0, time);
    previousTransport = transport;

    musicalTime = mod(time, LOOP_SECONDS);
    previousMusicalTime = musicalTime;
    editorTime = musicalTime;

    picking.length = 0;

    lastVisualStep = Math.floor(
      transport / STEP_SECONDS + EPSILON
    ) - 1;

    currentSection = sectionAt(musicalTime);
    currentBar = Math.floor(musicalTime / BAR_SECONDS);
    currentBeat = musicalTime / BEAT_SECONDS;

    shotIndex = 0;
    eventIndex = 0;
    explosionCount = 0;

    lastEnemy = -100;
    lastExplosion = -100;
    lastImpact = -100;
    lastGraze = -100;
    lastBoss = -100;

    alignAudio();

    return api;
  }

  function start(time = 0) {
    if (disposed) return api;

    started = true;
    paused = false;

    return reset(time);
  }

  function setMode(value) {
    const next = value === 'player' || value === 'manual'
      ? 'player' : 'director';

    if (next === mode) return mode;

    mode = next;

    cancelScheduled();

    picking.length = 0;
    lastVisualStep = -1;

    alignAudio();

    return mode;
  }

  function describeStep(absoluteStep) {
    const absoluteBar = Math.floor(
      absoluteStep / STEPS_PER_BAR
    );

    const step = mod(absoluteStep, STEPS_PER_BAR);

    const absoluteTime = absoluteStep * STEP_SECONDS;

    const scoreTime = mode === 'director'
      ? mod(absoluteTime, LOOP_SECONDS)
      : mod(
          musicalTime + absoluteTime - transport,
          LOOP_SECONDS
        );

    const name = sectionAt(scoreTime);

    const bar = mode === 'director'
      ? mod(absoluteBar, BAR_COUNT)
      : mod(
          SECTION_STARTS[name] + absoluteBar,
          BAR_COUNT
        );

    const data = getBar(name, bar);

    return {
      time: absoluteTime,
      scoreTime,
      bar,
      absoluteBar,
      step,
      name,
      data: data.steps[step],
      chord: data.chord
    };
  }

  function dynamics(scoreTime) {
    if (scoreTime < 6) {
      return {
        strings: 1.07,
        drums: 0,
        bass: 0,
        color: 0.37
      };
    }

    if (scoreTime < 12) {
      const rise = smooth(6.1, 11.7, scoreTime);

      return {
        strings: lerp(0.91, 1, rise),
        drums: rise,
        bass: rise,
        color: 0.79
      };
    }

    if (scoreTime >= 29.71 && scoreTime < 32.43) {
      const beat = smooth(29.71, 30.31, scoreTime) *
        (1 - smooth(31.79, 32.43, scoreTime));

      return {
        strings: 0.91,
        drums: 1 - beat * 0.73,
        bass: 1 - beat * 0.63,
        color: 1.31
      };
    }

    if (scoreTime >= 44.13 && scoreTime < 47.31) {
      const rest = smooth(44.13, 44.91, scoreTime) *
        (1 - smooth(46.13, 47.31, scoreTime));

      return {
        strings: 1 - rest * 0.79,
        drums: 1 - rest * 0.97,
        bass: 1 - rest * 0.91,
        color: 1 - rest * 0.43
      };
    }

    if (scoreTime >= 58.51 && scoreTime < 61) {
      const release = smooth(58.51, 59.17, scoreTime);

      return {
        strings: 1 - release * 0.83,
        drums: 1 - release * 0.97,
        bass: 1 - release * 0.91,
        color: 0.73
      };
    }

    if (scoreTime >= 61) {
      return {
        strings: 0.97,
        drums: 0,
        bass: 0,
        color: 0.19
      };
    }

    return {
      strings: 0.87,
      drums: 1,
      bass: 1,
      color: 0.87
    };
  }

  function scheduleStep(info) {
    const base = audioOrigin + info.time;
    const mix = dynamics(info.scoreTime);

    const stepOffset = info.step * STEP_SECONDS;
    const data = info.data;

    for (const note of data.notes) {
      const t = base + note.offset - stepOffset;

      remember(synth.pluck(
        note.note,
        t,
        note.velocity * mix.strings,
        {
          string: note.string,
          brightness: note.brightness,
          pan: note.pan,
          variation: note.variation,
          gain: note.melody ? 0.73 : 0.59
        }
      ));
    }

    if (mix.drums > 0.01) {
      for (const hit of data.drums) {
        remember(synth.drum(
          hit.type,
          base + hit.offset - stepOffset,
          hit.velocity * mix.drums
        ));
      }
    }

    if (mix.bass > 0.01) {
      for (const note of data.bass) {
        remember(synth.bass(
          note.note,
          base + note.offset - stepOffset,
          note.duration,
          note.velocity * mix.bass
        ));
      }
    }

    for (const color of data.colors) {
      remember(synth.tone(
        color.type,
        base,
        {
          ...color,
          velocity: color.velocity * mix.color
        }
      ));
    }

    scheduledCount++;
  }

  function collectVisualNotes() {
    const currentStep = Math.floor(
      transport / STEP_SECONDS + EPSILON
    );

    lastVisualStep = Math.max(
      lastVisualStep,
      currentStep - 24
    );

    for (
      let i = lastVisualStep + 1;
      i <= currentStep;
      i++
    ) {
      const info = describeStep(i);

      const mix = dynamics(info.scoreTime);

      for (const note of info.data.notes) {
        if (mix.strings < 0.23 && !note.accent) continue;

        const time = info.time +
          note.offset - info.step * STEP_SECONDS;

        picking.push({
          ...note,
          id: `score:${eventIndex++}`,
          type: 'pluck',
          source: 'score',
          musical: true,
          time,
          presentationTime: time,
          simulationTime:
            lastFrame?.simulationTime ?? time,
          velocity: note.velocity * mix.strings
        });
      }
    }

    lastVisualStep = currentStep;

    while (
      picking.length > 0 &&
      picking[0].time < transport - 0.29
    ) {
      picking.shift();
    }
  }

  function sync(frame = {}, presentation = frame.presentation ?? {}) {
    if (disposed) return;

    if (!started) {
      start(presentation.time ?? 0);
    }

    lastFrame = frame;
    lastPresentation = presentation;

    const nextMode = presentation.mode ??
      frame.mode ?? mode;

    if (nextMode !== mode) {
      setMode(nextMode);

      transport = Math.max(
        0,
        presentation.presentationTime ??
        presentation.time ?? 0
      );

      previousTransport = transport;

      lastVisualStep = Math.floor(
        transport / STEP_SECONDS
      ) - 1;

      alignAudio();
    }

    const shouldPause = Boolean(
      presentation.paused ?? frame.paused
    );

    if (shouldPause && !paused) pause();
    if (!shouldPause && paused) resume();

    if (paused) return;

    previousTransport = transport;
    previousMusicalTime = musicalTime;

    const dt = clamp(
      frame.presentationDelta ??
      presentation.presentationDelta ??
      frame.frameDelta ?? frame.dt ?? 0,
      0, 0.5
    );

    transport = Math.max(
      0,
      presentation.presentationTime ??
      presentation.time ??
      frame.presentationTime ??
      transport + dt
    );

    editorTime = mod(
      presentation.directorTime ??
      presentation.time ?? transport,
      LOOP_SECONDS
    );

    musicalTime = mod(
      presentation.musicTime ?? editorTime,
      LOOP_SECONDS
    );

    const discontinuity =
      presentation.wrapped ||
      transport < previousTransport - 0.031 ||
      Math.abs(transport - previousTransport - dt) > 0.39;

    if (discontinuity) {
      cancelScheduled();

      picking.length = 0;

      lastVisualStep = Math.floor(
        transport / STEP_SECONDS
      ) - 1;

      alignAudio();
    }

    currentSection = sectionAt(musicalTime);

    currentBar = mode === 'director'
      ? Math.floor(musicalTime / BAR_SECONDS)
      : mod(
          SECTION_STARTS[currentSection] +
            Math.floor(transport / BAR_SECONDS),
          BAR_COUNT
        );

    currentBeat = mode === 'director'
      ? musicalTime / BEAT_SECONDS
      : currentBar * 4 +
        mod(transport / BEAT_SECONDS, 4);

    const running = contextRunning();

    if (running !== audioRunning) {
      if (running) alignAudio();
      else audioRunning = false;
    }

    if (running) {
      const observedOrigin =
        synth.context.currentTime - transport;

      const drift = observedOrigin - audioOrigin;

      if (Math.abs(drift) > 0.137) {
        cancelScheduled();
        alignAudio();
      } else {
        audioOrigin += (drift + 0.019) * 0.037;
      }

      synth.setEngine(
        presentation.flight ?? frame.flight ?? 0,
        presentation.tension ?? 0
      );
    }

    lastMusicScale = presentation.timeScale ?? 1;

    collectVisualNotes();
  }

  function schedule(frame = lastFrame ?? {}) {
    if (disposed || paused || !started) return 0;

    if (!contextRunning()) {
      audioRunning = false;
      return 0;
    }

    if (!audioRunning) alignAudio();

    cleanupHandles();

    const now = synth.context.currentTime;

    const lower = Math.floor(
      Math.max(0, now - audioOrigin - 0.037) /
        STEP_SECONDS
    );

    nextStep = Math.max(nextStep, lower);

    const horizon = now + lookahead;

    let count = 0;

    while (
      audioOrigin + nextStep * STEP_SECONDS <= horizon &&
      count < 24
    ) {
      const info = describeStep(nextStep);

      if (
        mode !== 'director' ||
        info.time < LOOP_SECONDS - EPSILON
      ) {
        scheduleStep(info);
      }

      nextStep++;
      count++;
    }

    return count;
  }

  function getPickingEvents(time = transport, out = []) {
    if (Array.isArray(time)) {
      out = time;
      time = transport;
    }

    out.length = 0;

    if (paused || disposed) return out;

    const cutoff = Number.isFinite(time)
      ? time : transport;

    while (
      picking.length &&
      picking[0].time <= cutoff + 0.004
    ) {
      const event = picking.shift();

      if (event.time >= cutoff - 0.21) {
        out.push(event);
      }
    }

    return out;
  }

  function eventPan(event) {
    return clamp((event.x ?? 0) / 6.1, -0.83, 0.83);
  }

  function handleEvent(event, state = {}) {
    if (!event || disposed) return;

    if (event.type === EVENT.RESET) {
      if (event.mode && event.mode !== mode) {
        setMode(event.mode);
      }

      if (event.mode === 'director' &&
        (event.presentationTime ?? 0) < 0.13) {
        reset(lastPresentation?.time ?? 0);
      }

      return;
    }

    if (!contextRunning() || paused) return;

    const now = synth.context.currentTime;
    const t = now + 0.0037;

    const pan = eventPan(event);
    const chord = getChord(currentSection, currentBar);

    switch (event.type) {
      case EVENT.SHOT: {
        const string = event.string ?? 0;

        const pitch = chooseShotNote(
          currentSection,
          currentBeat,
          string,
          event.combo ?? state.combo ?? 0
        );

        const velocity = event.harmony ? 0.43 : 0.73;

        synth.pluck(pitch, t, velocity, {
          string,
          pan: pan * 0.47,
          brightness: 0.97,
          variation: shotIndex++ % 2,
          gain: 0.67,
          duration: event.harmony ? 0.23 : 0.39
        });

        if (!event.harmony) {
          synth.tone('shot', t, {
            note: pitch,
            velocity: 0.79,
            pan
          });
        }

        break;
      }

      case EVENT.ENEMY_FIRE:
        if (now - lastEnemy > 0.051) {
          synth.tone('enemy', t, {
            pan, velocity: 0.63
          });

          lastEnemy = now;
        }
        break;

      case EVENT.IMPACT:
        if (now - lastImpact > 0.037) {
          synth.tone('impact', t, {
            pan,
            velocity: event.style === 'boss' ? 1.19 : 0.71
          });

          lastImpact = now;
        }
        break;

      case EVENT.EXPLOSION: {
        if (now - lastExplosion > 0.073) {
          explosionCount = 0;
        }

        lastExplosion = now;

        const size = event.strength ?? 1;
        const important = event.style === 'boss' ||
          event.style === 'spool';

        if (explosionCount < 5 || important) {
          const delay = event.style === 'chain'
            ? Math.min(0.37, explosionCount * 0.047)
            : 0;

          synth.explosion(
            t + delay,
            size * (important ? 1 : 0.79),
            pan
          );
        }

        explosionCount++;
        break;
      }

      case EVENT.HERO_HIT:
        synth.explosion(t, 0.91, -0.31);

        synth.tone('shield', t, {
          note: 43,
          velocity: 1.07,
          pan: -0.31
        });
        break;

      case EVENT.SHIELD_HIT:
        synth.tone('shield', t, {
          note: chord.tones[3] ?? 67,
          velocity: 0.57,
          pan
        });
        break;

      case EVENT.SHIELD_BREAK:
      case EVENT.TETHER_BREAK:
        synth.tone('shield', t, {
          note: chord.tones[4] ?? 71,
          velocity: 1.31,
          pan
        });

        synth.tone('graze', t + 0.019, {
          velocity: 1.19,
          pan: -pan
        });
        break;

      case EVENT.PICKUP:
        synth.tone(
          event.pickupType === 'tea' ? 'repair' : 'pickup',
          t,
          {
            note: chord.tones[3] ?? 67,
            pan
          }
        );
        break;

      case EVENT.SPECIAL_READY:
        synth.tone('ready', t, {
          note: chord.tones[2] ?? 62,
          velocity: 0.79
        });
        break;

      case EVENT.SPECIAL_START:
        synth.tone('charge', t, {
          duration: 0.49,
          velocity: 1.31,
          pan: -0.17
        });

        for (let i = 0; i < 5; i++) {
          synth.pluck(
            chord.strings[4 - i],
            t + i * 0.013,
            0.87,
            {
              string: 4 - i,
              brightness: 1,
              pan: (i - 2) * 0.071
            }
          );
        }
        break;

      case EVENT.SPECIAL_PULSE:
        synth.tone('special', t, {
          note: chord.root,
          velocity: event.strength ?? 1
        });
        break;

      case EVENT.DOG_BARK:
        synth.bark(
          t, event.size ?? event.strength ?? 1
        );
        break;

      case EVENT.FETCH_START:
        synth.tone('rush', t, {
          velocity: 0.57,
          duration: 0.57
        });
        break;

      case EVENT.FETCH_HIT:
        synth.tone('bell', t, {
          note: 79,
          duration: 0.39,
          velocity: 1.13,
          pan
        });
        break;

      case EVENT.HOOK_ATTACH:
        synth.tone('hook', t, { pan });
        break;

      case EVENT.HOOK_RELEASE:
        synth.tone('shield', t, {
          note: 62, pan, velocity: 0.91
        });
        break;

      case EVENT.LAUNCH:
        synth.tone('launch', t, {
          velocity: 0.91,
          duration: event.duration ?? 1.31
        });
        break;

      case EVENT.BOOST:
        synth.tone('rush', t, {
          velocity: 1.17,
          duration: 0.91
        });
        break;

      case EVENT.CROSSING:
        synth.tone('crossing', t, {
          duration: 0.71,
          velocity: 0.91
        });
        break;

      case EVENT.GRAZE:
        if (now - lastGraze > 0.19) {
          synth.tone('graze', t, {
            pan, velocity: 0.73
          });

          lastGraze = now;
        }
        break;

      case EVENT.BOSS_START:
        synth.tone('boss', t, {
          duration: 2.13,
          velocity: 1.19
        });
        break;

      case EVENT.BOSS_CHARGE:
        if (now - lastBoss > 0.23) {
          synth.tone('charge', t, {
            duration: event.duration ?? 0.49,
            pan,
            velocity: 0.83
          });

          lastBoss = now;
        }
        break;

      case EVENT.BOSS_FIRE:
        synth.tone('enemy', t, {
          velocity: 1.71,
          pan
        });

        synth.explosion(t, 0.39, pan);
        break;

      case EVENT.BOSS_DESTROYED:
        synth.tone('boss', t, {
          duration: 2.71,
          velocity: 1.39
        });

        for (let i = 0; i < 7; i++) {
          synth.explosion(
            t + 0.117 + i * 0.109,
            0.71 + (i % 3) * 0.29,
            Math.sin(i * 2.17) * 0.71
          );
        }

        synth.explosion(t + 0.91, 2.71, 0.13);
        break;

      case EVENT.SUN_RELEASE:
      case EVENT.VICTORY:
        for (let i = 0; i < 5; i++) {
          synth.tone('harmonic', t + i * 0.071, {
            note: [55, 62, 67, 71, 79][i],
            velocity: 0.91,
            duration: 1.71,
            pan: (i - 2) * 0.13
          });
        }
        break;

      case EVENT.DEFEAT:
        synth.tone('boss', t, {
          velocity: 0.73,
          duration: 1.13
        });
        break;
    }
  }

  function getBeat() {
    const phase = mod(currentBeat, 1);

    return {
      bpm: BPM,
      beat: currentBeat,
      index: Math.floor(currentBeat),
      phase,
      pulse: Math.exp(-phase * 7.31),
      bar: currentBar,
      barPhase: mod(currentBeat, 4) / 4,
      step: Math.floor(mod(currentBeat * 4, 16)),
      section: currentSection,
      chord: getChord(currentSection, currentBar),
      time: musicalTime,
      transport
    };
  }

  function pause() {
    if (disposed || paused) return;

    paused = true;
    synth.pause?.();
  }

  function resume() {
    if (disposed || !paused) return;

    paused = false;

    synth.resume?.();

    audioRunning = false;
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    cancelScheduled();

    cache.clear();
    picking.length = 0;

    if (options.ownsSynth) synth.dispose?.();
  }

  const api = {
    start,
    sync,
    schedule,
    handleEvent,
    getPickingEvents,
    getBeat,
    setMode,
    pause,
    resume,
    reset,
    dispose,

    get mode() { return mode; },
    get time() { return musicalTime; },
    get transport() { return transport; },
    get section() { return currentSection; },
    get paused() { return paused; },

    getMetrics() {
      return {
        mode,
        started,
        paused,
        audioRunning,
        transport,
        musicalTime,
        editorTime,
        currentBar,
        currentBeat,
        currentSection,
        scheduledCount,
        lookahead,
        cachedBars: cache.size,
        activeHandles: handles.size,
        pendingPicks: picking.length,
        scale: lastMusicScale
      };
    }
  };

  return api;
}