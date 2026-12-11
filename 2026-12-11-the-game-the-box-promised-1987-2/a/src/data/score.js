import { clamp, wrap } from '../core/math.js';

// AGAINST THE EVENING CURRENT
// An original 42-bar E-minor score.
// 168 quarter notes per minute, 4/4, exactly 60 seconds.
//
// Pattern events use integer PPQ ticks. "at" is relative to a bar.
// Notes are MIDI numbers. An event may alternatively contain "notes"
// for a chord, or "drum" for a percussion voice.

export const TEMPO = 168;
export const PPQ = 96;
export const BEATS_PER_BAR = 4;

const BAR_TICKS = PPQ * BEATS_PER_BAR;
const SIXTEENTH = PPQ / 4;
const BAR_SECONDS = BEATS_PER_BAR * 60 / TEMPO;

function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

export const SCALE = freezeTree({
  name: 'E natural minor',
  tonic: 'E',
  root: 64,
  intervals: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  degrees: {
    E: 0,
    FSharp: 2,
    G: 3,
    A: 5,
    B: 7,
    C: 8,
    D: 10,
    DSharp: 11
  }
});

export const INSTRUMENTS = freezeTree({
  lead: {
    id: 'lead',
    name: 'Cobalt Ascendant',
    type: 'pulse',
    waveform: 'pulse',
    duty: 0.235,
    gain: 0.19,
    attack: 0.006,
    decay: 0.065,
    sustain: 0.72,
    release: 0.068,
    filter: 'lowpass',
    cutoff: 6700,
    resonance: 0.65,
    detune: 3.2,
    octaveLayer: -12,
    octaveGain: 0.12,
    vibratoRate: 5.8,
    vibratoDepth: 9,
    vibratoDelay: 0.115,
    delay: 0.15,
    pan: -0.075
  },
  harmony: {
    id: 'harmony',
    name: 'Ivory Answer',
    type: 'pulse',
    waveform: 'pulse',
    duty: 0.38,
    gain: 0.13,
    attack: 0.011,
    decay: 0.095,
    sustain: 0.57,
    release: 0.09,
    filter: 'lowpass',
    cutoff: 4550,
    resonance: 0.5,
    detune: -4.5,
    vibratoRate: 5.15,
    vibratoDepth: 5.5,
    vibratoDelay: 0.15,
    delay: 0.21,
    pan: 0.25
  },
  bass: {
    id: 'bass',
    name: 'Pressure Motor',
    type: 'bass',
    waveform: 'triangle',
    secondaryWaveform: 'pulse',
    duty: 0.31,
    secondaryGain: 0.29,
    gain: 0.29,
    attack: 0.003,
    decay: 0.051,
    sustain: 0.54,
    release: 0.027,
    filter: 'lowpass',
    cutoff: 1460,
    resonance: 1.15,
    filterEnvelope: 2480,
    filterDecay: 0.054,
    detune: 0,
    delay: 0,
    pan: 0
  },
  chords: {
    id: 'chords',
    name: 'Porcelain Overdrive',
    type: 'guitar',
    waveform: 'sawtooth',
    secondaryWaveform: 'square',
    secondaryGain: 0.19,
    gain: 0.095,
    attack: 0.006,
    decay: 0.15,
    sustain: 0.44,
    release: 0.085,
    filter: 'lowpass',
    cutoff: 2940,
    resonance: 0.82,
    filterEnvelope: 3900,
    filterDecay: 0.12,
    detune: 6,
    drive: 0.27,
    delay: 0.045,
    pan: -0.22
  },
  arp: {
    id: 'arp',
    name: 'Glass Relay',
    type: 'pulse',
    waveform: 'pulse',
    duty: 0.125,
    gain: 0.108,
    attack: 0.0025,
    decay: 0.048,
    sustain: 0.23,
    release: 0.052,
    filter: 'lowpass',
    cutoff: 5450,
    resonance: 0.48,
    detune: 2,
    delay: 0.28,
    pan: 0.31
  },
  bossLead: {
    id: 'bossLead',
    name: 'Furnace Choir',
    type: 'pulse',
    waveform: 'pulse',
    duty: 0.41,
    gain: 0.18,
    attack: 0.005,
    decay: 0.08,
    sustain: 0.69,
    release: 0.093,
    filter: 'lowpass',
    cutoff: 5110,
    resonance: 1.08,
    detune: 5,
    octaveLayer: -12,
    octaveGain: 0.21,
    vibratoRate: 5.6,
    vibratoDepth: 11,
    vibratoDelay: 0.093,
    delay: 0.14,
    pan: -0.04
  },
  drums: {
    id: 'drums',
    name: 'Municipal Thunder',
    type: 'percussion',
    gain: 0.78,
    pan: 0,
    delay: 0
  }
});

export const DRUM_MAP = freezeTree({
  kick: {
    id: 'kick',
    type: 'sweep',
    from: 154,
    to: 43,
    duration: 0.165,
    attack: 0.0015,
    gain: 0.56,
    click: 0.16,
    pan: 0
  },
  snare: {
    id: 'snare',
    type: 'noise',
    frequency: 194,
    cutoff: 3150,
    duration: 0.145,
    gain: 0.32,
    toneGain: 0.18,
    pan: 0.07
  },
  hat: {
    id: 'hat',
    type: 'noise',
    cutoff: 7380,
    duration: 0.047,
    gain: 0.115,
    pan: 0.24
  },
  openHat: {
    id: 'openHat',
    type: 'noise',
    cutoff: 6220,
    duration: 0.17,
    gain: 0.13,
    pan: 0.29
  },
  crash: {
    id: 'crash',
    type: 'noise',
    cutoff: 4830,
    duration: 0.73,
    gain: 0.24,
    pan: -0.19
  },
  tomHigh: {
    id: 'tomHigh',
    type: 'sweep',
    from: 272,
    to: 132,
    duration: 0.17,
    gain: 0.29,
    pan: -0.26
  },
  tomLow: {
    id: 'tomLow',
    type: 'sweep',
    from: 171,
    to: 79,
    duration: 0.23,
    gain: 0.34,
    pan: 0.2
  },
  clap: {
    id: 'clap',
    type: 'noise',
    cutoff: 2250,
    duration: 0.083,
    gain: 0.17,
    pan: -0.09
  }
});

const PITCHES = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11
};

function midi(note) {
  if (typeof note === 'number') return note;

  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(note);
  if (!match) throw new TypeError(`Invalid pitch: ${note}`);

  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  return (Number(match[3]) + 1) * 12 +
    PITCHES[match[1].toUpperCase()] + accidental;
}

export function noteFrequency(note) {
  const number = midi(note);
  return 440 * Math.pow(2, (number - 69) / 12);
}

function makePattern(id, instrument, events) {
  const ordered = events.slice().sort((a, b) => a.at - b.at);

  for (const event of ordered) {
    if (
      !Number.isFinite(event.at) ||
      !Number.isFinite(event.duration) ||
      event.at < 0 ||
      event.at >= BAR_TICKS ||
      event.duration <= 0
    ) {
      throw new RangeError(`Invalid event in score pattern ${id}`);
    }
  }

  return {
    id,
    instrument,
    length: BAR_TICKS,
    ticks: BAR_TICKS,
    beats: BEATS_PER_BAR,
    events: ordered
  };
}

// Tuple format: sixteenth position, pitch, sixteenth duration,
// velocity, optional bend in cents, optional gate ratio.
function melody(id, rows, instrument = 'lead') {
  const events = rows.map(row => {
    const [step, pitch, units, velocity = 1, bend = 0, gate = 0.91] = row;

    return {
      at: Math.round(step * SIXTEENTH),
      duration: Math.max(1, Math.round(units * SIXTEENTH * gate)),
      note: midi(pitch),
      velocity,
      bend,
      instrument
    };
  });

  return makePattern(id, instrument, events);
}

function transformMelody(id, source, offsets, instrument, velocity = 1) {
  const events = source.events.map((event, index) => ({
    ...event,
    note: event.note + (
      Array.isArray(offsets)
        ? offsets[index % offsets.length]
        : offsets
    ),
    velocity: event.velocity * velocity,
    instrument
  }));

  return makePattern(id, instrument, events);
}

const leadPatterns = {
  'signal-a': melody('signal-a', [
    [0, 'E5', 3, 1, 16],
    [3, 'B4', 1, 0.77],
    [4, 'E5', 2, 0.94],
    [6, 'G5', 1, 0.84],
    [7, 'A5', 1, 0.87],
    [8, 'B5', 4, 1, 23],
    [12, 'G5', 2, 0.92],
    [14, 'F#5', 2, 0.83]
  ]),
  'signal-b': melody('signal-b', [
    [0, 'D5', 2, 0.96],
    [2, 'F#5', 2, 0.91],
    [4, 'A5', 3, 1, 12],
    [7, 'F#5', 1, 0.78],
    [8, 'B5', 2, 0.99],
    [10, 'A5', 1, 0.85],
    [11, 'G5', 1, 0.83],
    [12, 'F#5', 3, 0.97],
    [15, 'D5', 1, 0.72]
  ]),
  'signal-c': melody('signal-c', [
    [0, 'E5', 2, 0.95],
    [2, 'G5', 1, 0.8],
    [3, 'B5', 1, 0.87],
    [4, 'C6', 4, 1, 18],
    [8, 'B5', 2, 0.96],
    [10, 'G5', 2, 0.89],
    [12, 'E5', 2, 0.87],
    [14, 'D5', 1, 0.78],
    [15, 'E5', 1, 0.88]
  ]),
  'signal-d': melody('signal-d', [
    [0, 'F#5', 3, 0.97],
    [3, 'B4', 1, 0.75],
    [4, 'D#5', 2, 0.91],
    [6, 'F#5', 2, 0.93],
    [8, 'A5', 2, 0.98],
    [10, 'F#5', 2, 0.87],
    [12, 'D#5', 3, 0.94, 15],
    [15, 'B4', 1, 0.78]
  ]),
  'stride-a': melody('stride-a', [
    [0, 'B4', 2, 0.96],
    [2, 'E5', 1, 0.87],
    [3, 'F#5', 1, 0.88],
    [4, 'G5', 3, 1, 14],
    [7, 'E5', 1, 0.76],
    [8, 'B5', 2, 1],
    [10, 'G5', 1, 0.84],
    [11, 'F#5', 1, 0.83],
    [12, 'E5', 3, 0.93],
    [15, 'B4', 1, 0.78]
  ]),
  'stride-b': melody('stride-b', [
    [0, 'C5', 2, 0.97],
    [2, 'E5', 2, 0.88],
    [4, 'G5', 2, 0.92],
    [6, 'A5', 1, 0.81],
    [7, 'G5', 1, 0.79],
    [8, 'E5', 3, 0.96],
    [11, 'G5', 1, 0.84],
    [12, 'C6', 4, 1, 27]
  ]),
  'stride-c': melody('stride-c', [
    [0, 'B5', 3, 1, 14],
    [3, 'A5', 1, 0.8],
    [4, 'G5', 2, 0.93],
    [6, 'D5', 2, 0.85],
    [8, 'B4', 1, 0.82],
    [9, 'D5', 1, 0.85],
    [10, 'G5', 2, 0.93],
    [12, 'A5', 2, 0.91],
    [14, 'B5', 2, 0.98]
  ]),
  'stride-d': melody('stride-d', [
    [0, 'A5', 2, 0.99],
    [2, 'F#5', 1, 0.82],
    [3, 'E5', 1, 0.8],
    [4, 'D5', 3, 0.94],
    [7, 'A4', 1, 0.74],
    [8, 'D5', 2, 0.91],
    [10, 'F#5', 2, 0.96],
    [12, 'A5', 3, 1, 13],
    [15, 'B5', 1, 0.86]
  ]),
  'current-a': melody('current-a', [
    [0, 'E6', 4, 1, 32, 0.98],
    [4, 'B5', 2, 0.89],
    [6, 'A5', 1, 0.83],
    [7, 'G5', 1, 0.82],
    [8, 'B5', 3, 0.97],
    [11, 'E5', 1, 0.78],
    [12, 'G5', 2, 0.89],
    [14, 'B5', 2, 0.94]
  ]),
  'current-b': melody('current-b', [
    [0, 'C6', 3, 1, 19],
    [3, 'B5', 1, 0.84],
    [4, 'A5', 2, 0.91],
    [6, 'E5', 2, 0.85],
    [8, 'A5', 2, 0.95],
    [10, 'C6', 2, 0.98],
    [12, 'B5', 2, 0.94],
    [14, 'A5', 2, 0.89]
  ]),
  'current-c': melody('current-c', [
    [0, 'G5', 1, 0.91],
    [1, 'A5', 1, 0.89],
    [2, 'B5', 2, 0.97],
    [4, 'D6', 3, 1, 23],
    [7, 'B5', 1, 0.83],
    [8, 'A5', 2, 0.91],
    [10, 'G5', 1, 0.83],
    [11, 'F#5', 1, 0.8],
    [12, 'G5', 4, 0.97, 10]
  ]),
  'current-d': melody('current-d', [
    [0, 'F#5', 2, 0.92],
    [2, 'A5', 1, 0.85],
    [3, 'B5', 1, 0.89],
    [4, 'D#6', 4, 1, 20],
    [8, 'B5', 2, 0.94],
    [10, 'F#5', 2, 0.87],
    [12, 'D#5', 2, 0.9],
    [14, 'F#5', 2, 0.93]
  ]),
  'crossing-a': melody('crossing-a', [
    [0, 'E5', 5, 0.97, 15, 0.98],
    [5, 'D5', 1, 0.73],
    [6, 'C5', 2, 0.83],
    [8, 'G5', 4, 0.98, 12],
    [12, 'B5', 2, 0.94],
    [14, 'G5', 2, 0.85]
  ]),
  'crossing-b': melody('crossing-b', [
    [0, 'F#5', 4, 0.95],
    [4, 'A5', 2, 0.91],
    [6, 'D6', 2, 0.98],
    [8, 'C6', 3, 0.93],
    [11, 'A5', 1, 0.78],
    [12, 'F#5', 4, 0.95, 11]
  ]),
  'crossing-c': melody('crossing-c', [
    [0, 'B5', 6, 1, 24, 0.98],
    [6, 'G5', 2, 0.85],
    [8, 'E5', 3, 0.9],
    [11, 'B4', 1, 0.77],
    [12, 'E5', 2, 0.91],
    [14, 'F#5', 2, 0.92]
  ]),
  'crossing-d': melody('crossing-d', [
    [0, 'A5', 2, 0.96],
    [2, 'B5', 2, 0.93],
    [4, 'C6', 2, 0.98],
    [6, 'B5', 1, 0.84],
    [7, 'A5', 1, 0.81],
    [8, 'F#5', 2, 0.92],
    [10, 'D#5', 2, 0.91],
    [12, 'B4', 3, 0.89],
    [15, 'D#5', 1, 0.8]
  ]),
  'ascent-a': melody('ascent-a', [
    [0, 'E5', 1, 0.95],
    [1, 'G5', 1, 0.86],
    [2, 'B5', 2, 0.99],
    [4, 'G5', 1, 0.87],
    [5, 'B5', 1, 0.9],
    [6, 'D6', 2, 1],
    [8, 'B5', 1, 0.88],
    [9, 'D6', 1, 0.92],
    [10, 'E6', 3, 1, 20],
    [13, 'D6', 1, 0.82],
    [14, 'B5', 2, 0.94]
  ]),
  'ascent-b': melody('ascent-b', [
    [0, 'C6', 2, 0.98],
    [2, 'G5', 1, 0.84],
    [3, 'E5', 1, 0.8],
    [4, 'G5', 2, 0.91],
    [6, 'B5', 2, 0.94],
    [8, 'C6', 3, 1, 17],
    [11, 'D6', 1, 0.86],
    [12, 'E6', 4, 1, 28]
  ]),
  'ascent-c': melody('ascent-c', [
    [0, 'D6', 2, 1],
    [2, 'B5', 2, 0.92],
    [4, 'A5', 1, 0.86],
    [5, 'B5', 1, 0.88],
    [6, 'D6', 2, 0.97],
    [8, 'G6', 3, 1, 18],
    [11, 'D6', 1, 0.84],
    [12, 'B5', 2, 0.92],
    [14, 'A5', 2, 0.9]
  ]),
  'ascent-d': melody('ascent-d', [
    [0, 'F#5', 2, 0.94],
    [2, 'B5', 2, 0.97],
    [4, 'D#6', 2, 1],
    [6, 'B5', 1, 0.86],
    [7, 'A5', 1, 0.82],
    [8, 'F#5', 2, 0.91],
    [10, 'D#5', 2, 0.9],
    [12, 'F#5', 1, 0.9],
    [13, 'A5', 1, 0.92],
    [14, 'B5', 2, 1, 18]
  ]),
  'regent-a': melody('regent-a', [
    [0, 'E4', 2, 1],
    [2, 'E5', 1, 0.83],
    [3, 'B4', 1, 0.82],
    [4, 'G4', 3, 0.96],
    [7, 'F#4', 1, 0.79],
    [8, 'E4', 2, 0.96],
    [10, 'B4', 2, 0.89],
    [12, 'E5', 4, 1, 24]
  ], 'bossLead'),
  'regent-b': melody('regent-b', [
    [0, 'C5', 3, 0.99],
    [3, 'B4', 1, 0.81],
    [4, 'G4', 2, 0.91],
    [6, 'E4', 2, 0.89],
    [8, 'A4', 2, 0.95],
    [10, 'C5', 2, 0.96],
    [12, 'E5', 2, 0.99],
    [14, 'G5', 2, 1, 13]
  ], 'bossLead'),
  'regent-c': melody('regent-c', [
    [0, 'B4', 2, 1],
    [2, 'D#5', 2, 0.94],
    [4, 'F#5', 3, 1, 18],
    [7, 'D#5', 1, 0.78],
    [8, 'B4', 2, 0.96],
    [10, 'A4', 1, 0.8],
    [11, 'B4', 1, 0.84],
    [12, 'F#5', 4, 1, 26]
  ], 'bossLead'),
  'regent-d': melody('regent-d', [
    [0, 'E5', 2, 1],
    [2, 'B5', 2, 0.96],
    [4, 'G5', 2, 0.91],
    [6, 'F#5', 2, 0.9],
    [8, 'E5', 2, 0.95],
    [10, 'D5', 1, 0.81],
    [11, 'B4', 1, 0.79],
    [12, 'E5', 4, 1, 18]
  ], 'bossLead'),
  'breakthrough': melody('breakthrough', [
    [0, 'E5', 1, 0.94],
    [1, 'F#5', 1, 0.86],
    [2, 'G5', 1, 0.89],
    [3, 'B5', 1, 0.93],
    [4, 'C6', 2, 1],
    [6, 'B5', 2, 0.97],
    [8, 'A5', 1, 0.88],
    [9, 'B5', 1, 0.91],
    [10, 'D#6', 2, 1],
    [12, 'B5', 4, 0.99, 32]
  ]),
  'cadence-a': melody('cadence-a', [
    [0, 'E6', 6, 1, 27, 0.99],
    [6, 'B5', 2, 0.92],
    [8, 'G5', 2, 0.93],
    [10, 'B5', 2, 0.96],
    [12, 'E6', 4, 1, 18]
  ]),
  'cadence-b': melody('cadence-b', [
    [0, 'E6', 8, 1, 9, 0.99],
    [8, 'B5', 2, 0.9],
    [10, 'G5', 2, 0.88],
    [12, 'E5', 4, 0.98, 0, 0.98]
  ])
};

leadPatterns['answer-a'] = transformMelody(
  'answer-a',
  leadPatterns['signal-a'],
  [-3, -4, -3, -3, -4, -4, -3, -4],
  'harmony',
  0.8
);

leadPatterns['answer-b'] = transformMelody(
  'answer-b',
  leadPatterns['signal-b'],
  [-3, -4, -3, -4, -4, -3, -3, -4, -3],
  'harmony',
  0.79
);

leadPatterns['answer-c'] = transformMelody(
  'answer-c',
  leadPatterns['current-a'],
  [-5, -4, -4, -3, -4, -3, -3, -4],
  'harmony',
  0.75
);

leadPatterns['answer-d'] = transformMelody(
  'answer-d',
  leadPatterns['ascent-b'],
  [-5, -3, -3, -3, -4, -5, -4, -5],
  'harmony',
  0.77
);

leadPatterns['answer-regent'] = transformMelody(
  'answer-regent',
  leadPatterns['regent-d'],
  12,
  'harmony',
  0.65
);

leadPatterns['answer-cadence'] = transformMelody(
  'answer-cadence',
  leadPatterns['cadence-a'],
  [-5, -4, -3, -4, -5],
  'harmony',
  0.78
);

export const LEAD_PATTERNS = freezeTree(leadPatterns);

const HARMONIES = freezeTree({
  Em: {
    bass: 40,
    fifth: 47,
    approach: 38,
    chord: [52, 59, 64],
    arp: [64, 67, 71, 76]
  },
  C: {
    bass: 36,
    fifth: 43,
    approach: 35,
    chord: [48, 55, 60],
    arp: [60, 64, 67, 72]
  },
  G: {
    bass: 31,
    fifth: 38,
    approach: 33,
    chord: [43, 50, 55],
    arp: [59, 62, 67, 71]
  },
  D: {
    bass: 38,
    fifth: 45,
    approach: 36,
    chord: [50, 57, 62],
    arp: [62, 66, 69, 74]
  },
  Am: {
    bass: 33,
    fifth: 40,
    approach: 35,
    chord: [45, 52, 57],
    arp: [60, 64, 69, 72]
  },
  B: {
    bass: 35,
    fifth: 42,
    approach: 39,
    chord: [47, 54, 59],
    arp: [59, 63, 66, 71]
  },
  B7: {
    bass: 35,
    fifth: 42,
    approach: 39,
    chord: [47, 54, 57, 63],
    arp: [63, 66, 69, 71]
  },
  Fdim: {
    bass: 30,
    fifth: 36,
    approach: 35,
    chord: [42, 48, 54],
    arp: [60, 66, 69, 72]
  },
  E: {
    bass: 40,
    fifth: 47,
    approach: 39,
    chord: [52, 59, 64, 68],
    arp: [64, 68, 71, 76]
  }
});

function bassPattern(harmonyId, variant) {
  const h = HARMONIES[harmonyId];
  const root = h.bass;
  const fifth = h.fifth;
  const octave = root + 12;
  const approach = h.approach;

  const patterns = {
    gallop: [
      [0, root, 2, 1],
      [2, root, 1, 0.74],
      [3, root, 1, 0.84],
      [4, fifth, 2, 0.96],
      [6, root, 1, 0.72],
      [7, root, 1, 0.84],
      [8, octave, 2, 1],
      [10, root, 1, 0.75],
      [11, root, 1, 0.84],
      [12, fifth, 2, 0.97],
      [14, root, 1, 0.77],
      [15, approach, 1, 0.89]
    ],
    reverse: [
      [0, root, 1, 1],
      [1, root, 1, 0.77],
      [2, fifth, 2, 0.92],
      [4, root, 1, 0.98],
      [5, root, 1, 0.76],
      [6, octave, 2, 0.94],
      [8, root, 2, 1],
      [10, fifth, 1, 0.78],
      [11, root, 1, 0.87],
      [12, octave, 2, 0.95],
      [14, fifth, 1, 0.81],
      [15, approach, 1, 0.89]
    ],
    climb: [
      [0, root, 2, 1],
      [2, root, 1, 0.74],
      [3, fifth, 1, 0.85],
      [4, octave, 2, 0.99],
      [6, fifth, 1, 0.79],
      [7, root, 1, 0.84],
      [8, root, 2, 1],
      [10, fifth, 2, 0.91],
      [12, octave, 2, 0.99],
      [14, fifth, 1, 0.81],
      [15, approach, 1, 0.91]
    ],
    motor: [
      [0, root, 1, 1],
      [1, root, 1, 0.68],
      [2, root, 1, 0.79],
      [3, fifth, 1, 0.88],
      [4, root, 1, 0.98],
      [5, root, 1, 0.68],
      [6, octave, 1, 0.83],
      [7, root, 1, 0.78],
      [8, root, 1, 1],
      [9, root, 1, 0.68],
      [10, fifth, 1, 0.86],
      [11, root, 1, 0.78],
      [12, octave, 2, 0.97],
      [14, fifth, 1, 0.81],
      [15, approach, 1, 0.92]
    ],
    sustain: [
      [0, root, 6, 1, 0, 0.98],
      [6, fifth, 2, 0.87],
      [8, octave, 4, 0.96],
      [12, root, 4, 1, 0, 0.98]
    ],
    finish: [
      [0, root, 8, 1, 0, 0.98],
      [8, fifth, 2, 0.84],
      [10, octave, 2, 0.9],
      [12, root, 4, 1, 0, 0.98]
    ]
  };

  return melody(`${harmonyId}-${variant}`, patterns[variant], 'bass');
}

const bassPatterns = {};

for (const chord of Object.keys(HARMONIES)) {
  for (const variant of [
    'gallop', 'reverse', 'climb', 'motor', 'sustain', 'finish'
  ]) {
    const pattern = bassPattern(chord, variant);
    bassPatterns[pattern.id] = pattern;
  }
}

export const BASS_PATTERNS = freezeTree(bassPatterns);

function chordPattern(harmonyId, variant) {
  const harmony = HARMONIES[harmonyId];

  const rhythm = {
    drive: [
      [0, 3, 1],
      [4, 1.5, 0.78],
      [7, 2, 0.92],
      [10, 1.5, 0.77],
      [12, 3, 0.97]
    ],
    sync: [
      [0, 2, 1],
      [3, 1, 0.73],
      [6, 2, 0.91],
      [8, 2, 0.93],
      [11, 1, 0.76],
      [14, 2, 0.94]
    ],
    sustain: [
      [0, 7.5, 0.94],
      [8, 7.5, 0.89]
    ],
    hammer: [
      [0, 1.5, 1],
      [2, 1, 0.76],
      [4, 2, 0.96],
      [7, 1, 0.82],
      [8, 1.5, 1],
      [10, 1, 0.77],
      [12, 2, 0.95],
      [15, 1, 0.84]
    ],
    finish: [
      [0, 7.7, 1],
      [8, 1.75, 0.84],
      [10, 1.75, 0.88],
      [12, 4, 1]
    ]
  }[variant];

  const events = rhythm.map(([step, units, velocity]) => ({
    at: Math.round(step * SIXTEENTH),
    duration: Math.round(units * SIXTEENTH),
    notes: harmony.chord.slice(),
    velocity,
    instrument: 'chords'
  }));

  return makePattern(`${harmonyId}-${variant}`, 'chords', events);
}

const chordPatterns = {};

for (const chord of Object.keys(HARMONIES)) {
  for (const variant of ['drive', 'sync', 'sustain', 'hammer', 'finish']) {
    const pattern = chordPattern(chord, variant);
    chordPatterns[pattern.id] = pattern;
  }
}

export const CHORD_PATTERNS = freezeTree(chordPatterns);

function arpPattern(harmonyId, variant) {
  const notes = HARMONIES[harmonyId].arp;

  const orders = {
    rise: [0, 1, 2, 3, 1, 2, 3, 2, 0, 1, 2, 3, 2, 1, 2, 3],
    fall: [3, 2, 1, 0, 2, 1, 0, 1, 3, 2, 1, 0, 1, 2, 1, 0],
    mirror: [0, 2, 1, 3, 2, 1, 0, 2, 1, 3, 2, 0, 3, 1, 2, 3],
    sparse: [0, 2, 1, 3, 2, 1, 3, 2],
    bell: [3, 1, 2, 3]
  };

  const order = orders[variant];
  const stepSize = 16 / order.length;

  const events = order.map((degree, i) => ({
    at: Math.round(i * stepSize * SIXTEENTH),
    duration: Math.round(SIXTEENTH * stepSize * 0.69),
    note: notes[degree] + 12,
    velocity: i % 4 === 0 ? 0.87 : i % 2 === 0 ? 0.71 : 0.57,
    instrument: 'arp'
  }));

  return makePattern(`${harmonyId}-${variant}`, 'arp', events);
}

const arpPatterns = {};

for (const chord of Object.keys(HARMONIES)) {
  for (const variant of ['rise', 'fall', 'mirror', 'sparse', 'bell']) {
    const pattern = arpPattern(chord, variant);
    arpPatterns[pattern.id] = pattern;
  }
}

export const ARP_PATTERNS = freezeTree(arpPatterns);

// Drum notation: uppercase X is an accent, x is a normal hit,
// lowercase o is a ghost hit, and a period is a rest.
function percussionPattern(id, rows) {
  const events = [];

  for (const [drum, notation] of Object.entries(rows)) {
    const sequence = notation.replace(/\s/g, '');

    if (sequence.length !== 16) {
      throw new RangeError(`Drum row ${id}/${drum} must have 16 steps`);
    }

    for (let i = 0; i < sequence.length; i++) {
      const symbol = sequence[i];
      if (symbol === '.') continue;

      const velocity = symbol === 'X' ? 1 : symbol === 'x' ? 0.79 : 0.47;
      const voice = DRUM_MAP[drum];

      events.push({
        at: i * SIXTEENTH,
        duration: Math.max(1, Math.round(voice.duration * PPQ * TEMPO / 60)),
        drum,
        velocity,
        instrument: 'drums'
      });
    }
  }

  return makePattern(id, 'drums', events);
}

export const DRUM_PATTERNS = freezeTree({
  ignition: percussionPattern('ignition', {
    kick:  'X... ..x. X... ..x.',
    snare: '.... X... .... X...',
    hat:   'x.x. x.x. x.x. x.x.',
    crash: 'X... .... .... ....'
  }),
  drive: percussionPattern('drive', {
    kick:  'X..x ..x. X..x ..x.',
    snare: '.... X... .... X...',
    hat:   'X.x. x.x. X.x. x.x.'
  }),
  gallop: percussionPattern('gallop', {
    kick:  'X.xx ..x. X.xx ..x.',
    snare: '.... X... ...o X...',
    hat:   'X.x. x.x. X.x. x.x.'
  }),
  open: percussionPattern('open', {
    kick:    'X... ..x. X.x. ..x.',
    snare:   '.... X... .... X...',
    hat:     'X.x. x... X.x. x...',
    openHat: '.... ..x. .... ..x.'
  }),
  crossing: percussionPattern('crossing', {
    kick:  'X... .x.. X... ..x.',
    snare: '.... X... .... X...',
    hat:   'X.xo x.x. X.xo x.x.',
    clap:  '.... x... .... x...'
  }),
  stair: percussionPattern('stair', {
    kick:  'X.xx ..x. X..x .xx.',
    snare: '.... X..o .... X...',
    hat:   'X.x. x.x. X.x. x.x.',
    tomLow: '.... .... .... ...x'
  }),
  furnace: percussionPattern('furnace', {
    kick:    'X.x. X..x X.x. X..x',
    snare:   '.... X... ...o X...',
    hat:     'X.xo X.xo X.xo X.xo',
    tomLow:  'X... .... X... ....'
  }),
  furnaceOpen: percussionPattern('furnaceOpen', {
    kick:    'X.xx X..x X.xx X.x.',
    snare:   '.... X... .... X...',
    hat:     'X.x. X... X.x. X...',
    openHat: '.... ..x. .... ..x.',
    crash:   'X... .... .... ....'
  }),
  fillA: percussionPattern('fillA', {
    kick:    'X..x ..x. X... ..x.',
    snare:   '.... X... ..xx X.xx',
    hat:     'X.x. x.x. X... ....',
    tomHigh: '.... .... x... .x..',
    tomLow:  '.... .... .... ...X'
  }),
  fillB: percussionPattern('fillB', {
    kick:    'X... X... X... X...',
    snare:   '.... X... x.xx ....',
    hat:     'X.x. x.x. .... ....',
    tomHigh: '.... .... .... X.x.',
    tomLow:  '.... .... .... .x.X',
    crash:   'X... .... .... ....'
  }),
  release: percussionPattern('release', {
    kick:    'X... .... X... ....',
    snare:   '.... X... .... X...',
    hat:     'x.x. x.x. x.x. x.x.',
    crash:   'X... .... .... ....'
  }),
  final: percussionPattern('final', {
    kick:  'X... .... X.x. X...',
    snare: '.... X... .... X...',
    crash: 'X... .... .... X...',
    tomLow: '.... .... x.x. ....'
  })
});

function bar(
  chord,
  lead,
  bass = 'gallop',
  chords = 'drive',
  arp = 'sparse',
  drums = 'drive',
  harmony = null,
  options = {}
) {
  const tracks = {
    lead: lead ? LEAD_PATTERNS[lead] : null,
    harmony: harmony ? LEAD_PATTERNS[harmony] : null,
    bass: bass ? BASS_PATTERNS[`${chord}-${bass}`] : null,
    chords: chords ? CHORD_PATTERNS[`${chord}-${chords}`] : null,
    arp: arp ? ARP_PATTERNS[`${chord}-${arp}`] : null,
    drums: drums ? DRUM_PATTERNS[drums] : null
  };

  for (const [name, pattern] of Object.entries(tracks)) {
    if (pattern === undefined) {
      throw new Error(`Unknown ${name} pattern in ${chord}/${lead}`);
    }
  }

  return {
    chord,
    lead,
    harmony,
    bass,
    chords,
    arp,
    drums,
    tracks,
    transpose: 0,
    velocity: 1,
    intensity: 1,
    ...options
  };
}

const opening = [
  bar('Em', 'signal-a', 'gallop', 'sustain', 'rise', 'ignition', null, {
    section: 'Opening signal', velocity: 0.88
  }),
  bar('D', 'signal-b', 'reverse', 'drive', 'fall', 'drive'),
  bar('C', 'signal-c', 'climb', 'sync', 'rise', 'open'),
  bar('B7', 'signal-d', 'gallop', 'drive', 'mirror', 'fillA')
];

const plains = [
  bar('Em', 'stride-a', 'gallop', 'drive', 'sparse', 'gallop', null, {
    section: 'Tangerine Expanse'
  }),
  bar('C', 'stride-b', 'gallop', 'sync', 'fall', 'drive'),
  bar('G', 'stride-c', 'reverse', 'drive', 'sparse', 'open'),
  bar('D', 'stride-d', 'gallop', 'drive', 'mirror', 'fillA'),
  bar('Em', 'current-a', 'gallop', 'drive', 'rise', 'gallop', 'answer-c'),
  bar('Am', 'current-b', 'climb', 'sync', 'fall', 'open'),
  bar('G', 'current-c', 'reverse', 'drive', 'mirror', 'gallop'),
  bar('B7', 'current-d', 'motor', 'hammer', 'rise', 'fillB'),
  bar('Em', 'signal-a', 'gallop', 'drive', 'sparse', 'gallop', 'answer-a'),
  bar('D', 'signal-b', 'reverse', 'sync', 'mirror', 'fillA', 'answer-b')
];

const city = [
  bar('C', 'crossing-a', 'gallop', 'sustain', 'rise', 'crossing', null, {
    section: 'Ivory Junction'
  }),
  bar('D', 'crossing-b', 'reverse', 'sync', 'fall', 'open'),
  bar('Em', 'crossing-c', 'climb', 'drive', 'mirror', 'crossing'),
  bar('B7', 'crossing-d', 'gallop', 'drive', 'rise', 'fillA'),
  bar('C', 'signal-c', 'reverse', 'sustain', 'mirror', 'open'),
  bar('G', 'stride-c', 'climb', 'drive', 'rise', 'crossing'),
  bar('Am', 'current-b', 'gallop', 'sync', 'fall', 'drive'),
  bar('B', 'current-d', 'motor', 'hammer', 'mirror', 'fillB'),
  bar('Em', 'current-a', 'climb', 'drive', 'rise', 'gallop', 'answer-c'),
  bar('D', 'stride-d', 'motor', 'hammer', 'fall', 'fillA')
];

const tower = [
  bar('Em', 'ascent-a', 'climb', 'drive', 'rise', 'stair', null, {
    section: 'The Amethyst Stair'
  }),
  bar('C', 'ascent-b', 'climb', 'sync', 'mirror', 'stair', 'answer-d'),
  bar('G', 'ascent-c', 'gallop', 'drive', 'rise', 'open'),
  bar('B7', 'ascent-d', 'motor', 'hammer', 'fall', 'fillA'),
  bar('Em', 'current-a', 'motor', 'drive', 'mirror', 'stair', 'answer-c'),
  bar('C', 'ascent-b', 'climb', 'sync', 'rise', 'stair', 'answer-d'),
  bar('G', 'ascent-c', 'reverse', 'hammer', 'mirror', 'gallop'),
  bar('B7', 'ascent-d', 'motor', 'hammer', 'rise', 'fillB')
];

const boss = [
  bar('Em', 'regent-a', 'motor', 'hammer', 'sparse', 'furnaceOpen', null, {
    section: 'The Kiln Regent', intensity: 1.08
  }),
  bar('C', 'regent-b', 'motor', 'hammer', 'mirror', 'furnace'),
  bar('B7', 'regent-c', 'gallop', 'sync', 'fall', 'fillA'),
  bar('Em', 'regent-d', 'motor', 'hammer', 'rise', 'furnaceOpen', 'answer-regent'),
  bar('Am', 'current-b', 'climb', 'hammer', 'mirror', 'furnace'),
  bar('B7', 'regent-c', 'motor', 'hammer', 'rise', 'furnaceOpen'),
  bar('Em', 'ascent-a', 'motor', 'drive', 'mirror', 'furnace'),
  bar('B7', 'breakthrough', 'motor', 'hammer', 'rise', 'fillB')
];

const cadence = [
  bar('Em', 'cadence-a', 'sustain', 'sustain', 'bell', 'release', 'answer-cadence', {
    section: 'The evening current'
  }),
  bar('Em', 'cadence-b', 'finish', 'finish', 'bell', 'final', null, {
    velocity: 0.96
  })
];

function arrangement(id, bars, options = {}) {
  const indexed = bars.map((definition, index) => ({
    ...definition,
    index,
    startTick: index * BAR_TICKS,
    startBeat: index * BEATS_PER_BAR,
    startTime: index * BAR_SECONDS
  }));

  return {
    id,
    title: 'Against the Evening Current',
    tempo: TEMPO,
    ppq: PPQ,
    beatsPerBar: BEATS_PER_BAR,
    ticksPerBar: BAR_TICKS,
    barDuration: BAR_SECONDS,
    bars: indexed,
    barCount: indexed.length,
    length: indexed.length * BAR_TICKS,
    duration: indexed.length * BAR_SECONDS,
    loop: true,
    loopStart: 0,
    loopEnd: indexed.length,
    ...options
  };
}

const directorBars = [
  ...opening,
  ...plains,
  ...city,
  ...tower,
  ...boss,
  ...cadence
];

if (directorBars.length !== 42) {
  throw new Error('The director arrangement must contain exactly 42 bars');
}

export const DIRECTOR_SCORE = freezeTree(arrangement(
  'director',
  directorBars,
  {
    duration: 60,
    loop: true,
    sections: [
      { id: 'title', bar: 0 },
      { id: 'plains', bar: 4 },
      { id: 'city', bar: 14 },
      { id: 'tower', bar: 24 },
      { id: 'arena', bar: 32 },
      { id: 'victory', bar: 40 }
    ]
  }
));

export const ARRANGEMENTS = freezeTree({
  director: DIRECTOR_SCORE,
  title: arrangement('title', opening),
  plains: arrangement('plains', [
    ...plains,
    ...opening.slice(0, 2),
    ...plains.slice(4, 8)
  ]),
  city: arrangement('city', [
    ...city,
    ...city.slice(0, 4),
    ...city.slice(8)
  ]),
  tower: arrangement('tower', [
    ...tower,
    ...tower.slice(2, 6),
    ...tower.slice(4)
  ]),
  arena: arrangement('arena', [
    ...boss,
    ...boss.slice(1, 7),
    ...boss.slice(6)
  ]),
  boss: arrangement('boss', boss),
  victory: arrangement('victory', cadence, {
    loop: false,
    loopEnd: 2
  }),
  defeat: arrangement('defeat', [
    bar('C', 'crossing-a', 'sustain', 'sustain', 'bell', 'release', null, {
      velocity: 0.64,
      transpose: -12
    }),
    bar('B7', 'signal-d', 'sustain', 'sustain', null, 'final', null, {
      velocity: 0.55,
      transpose: -12
    })
  ], { loop: false })
});

export function patternLength(pattern) {
  if (!pattern) return 0;
  if (typeof pattern.length === 'number' && !Array.isArray(pattern)) {
    return pattern.length;
  }

  const events = Array.isArray(pattern) ? pattern : pattern.events;
  if (!events || events.length === 0) return 0;

  let end = 0;
  for (const event of events) {
    end = Math.max(end, event.at + event.duration);
  }

  return end;
}

export function getArrangement(mode, zoneId) {
  if (mode && typeof mode === 'object' && mode.bars) return mode;

  if (mode === 'director' || mode === 'autoplay') {
    return DIRECTOR_SCORE;
  }

  if (mode === 'title' || mode === 'victory' || mode === 'defeat') {
    return ARRANGEMENTS[mode];
  }

  if (mode === 'boss') return ARRANGEMENTS.boss;

  if (mode === 'play' || mode === 'manual' || mode === 'game') {
    return ARRANGEMENTS[zoneId] ?? ARRANGEMENTS.plains;
  }

  return ARRANGEMENTS[mode] ??
    ARRANGEMENTS[zoneId] ??
    DIRECTOR_SCORE;
}

export function getScoreBar(arrangementValue, barIndex) {
  const score = typeof arrangementValue === 'string'
    ? getArrangement(arrangementValue)
    : arrangementValue;

  if (!score || !score.bars || score.bars.length === 0) return null;

  let index = Math.floor(barIndex);

  if (!score.loop) {
    if (index < 0 || index >= score.bars.length) return null;
    return score.bars[index];
  }

  const start = clamp(score.loopStart ?? 0, 0, score.bars.length - 1);
  const end = clamp(score.loopEnd ?? score.bars.length, start + 1, score.bars.length);

  if (index >= end || index < 0) {
    index = start + wrap(index - start, end - start);
  }

  return score.bars[index] ?? null;
}