/*
 * The Vitrary Tithe — score for a small electric chapel.
 *
 * Concert pitch A4 = MIDI 69. One step is one sixteenth; bpm always counts
 * QUARTER notes, including in 7/8. Durations are gated lengths in steps;
 * the instrument's release is extra. Pan is [-1,1]. No samples, recorded
 * impulses, random melody generation or dependency on the gameplay RNG.
 *
 * A song's bars are fully orchestrated. Each track references an absolute,
 * sorted event list in PATTERNS. Tracks named `fight` can be mixed out
 * without removing the harmony or erasing the identity of the piece.
 * Begin at SCORE_MAP.cues[id].entryBar after a cut, then advance on musical
 * time. Suspending the AudioContext must not suspend the transport.
 */

function fixed(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const child of Object.values(v)) fixed(child);
    Object.freeze(v);
  }
  return v;
}

function env(attack, decay, sustain, release) {
  return { attack, decay, sustain, release };
}
function stop(wave, ratio, level, cents = 0) {
  return { wave, ratio, level, cents };
}
function filter(type, hz, q = 0.7) {
  return { type, hz, q };
}

// Stop levels precede the voice gain. Narrow detunes beat slowly rather
// than turning the organ into a bright chorus that competes with the chain.
export const INSTRUMENTS = fixed({
  principal: {
    kind: 'stops', bus: 'music', gain: 0.23, pan: -0.17,
    stops: [stop('sine',1,0.75),stop('sine',2,0.30,-2),
      stop('triangle',3,0.13,1.5),stop('sine',4,0.08)],
    envelope: env(0.023,0.16,0.83,0.18), filter: filter('lowpass',2940),
    vibrato: { hz: 4.1, cents: 1.8 }, send: 0.18, limit: 10
  },
  bourdon: {
    kind: 'stops', bus: 'music', gain: 0.26, pan: -0.08,
    stops: [stop('sine',1,0.91),stop('triangle',2,0.23),stop('sine',3,0.10)],
    envelope: env(0.042,0.29,0.78,0.22), filter: filter('lowpass',970),
    send: 0.10, limit: 3
  },
  positif: {
    kind: 'stops', bus: 'music', gain: 0.18, pan: 0.16,
    stops: [stop('triangle',1,0.71),stop('sine',2,0.37,2),stop('sine',5,0.13)],
    envelope: env(0.009,0.11,0.64,0.105), filter: filter('lowpass',2650),
    send: 0.16, limit: 6
  },
  choirGlass: {
    kind: 'stops', bus: 'music', gain: 0.15, pan: 0.23,
    stops: [stop('sine',1,0.66,-3),stop('sine',2,0.26,3),
      stop('triangle',1,0.17,4),stop('sine',3,0.07)],
    envelope: env(0.19,0.31,0.77,0.43), filter: filter('lowpass',1790),
    vibrato: { hz: 3.8, cents: 4.4 }, send: 0.26, limit: 5
  },
  bowed: {
    kind: 'bow', bus: 'music', gain: 0.15, pan: -0.28,
    stops: [stop('sawtooth',1,0.39,-3.3),stop('triangle',1,0.60,3.1)],
    envelope: env(0.061,0.16,0.69,0.17), filter: filter('lowpass',1820,0.82),
    vibrato: { hz: 5.15, cents: 6.3, delay: 0.085 }, send: 0.17, limit: 5
  },
  viol: {
    kind: 'bow', bus: 'music', gain: 0.17, pan: 0.18,
    stops: [stop('triangle',1,0.74),stop('sawtooth',1,0.24,-2.7)],
    envelope: env(0.041,0.17,0.73,0.14), filter: filter('lowpass',1440),
    vibrato: { hz: 4.67, cents: 4.2, delay: 0.12 }, send: 0.13, limit: 4
  },
  quill: {
    kind: 'pluck', bus: 'music', gain: 0.17, pan: 0.32,
    stops: [stop('triangle',1,0.73),stop('sawtooth',2,0.19),stop('sine',4,0.11)],
    envelope: env(0.003,0.14,0.12,0.10), filter: filter('lowpass',3170),
    filterEnd: 1110, send: 0.18, limit: 5
  },
  wireBass: {
    kind: 'pluck', bus: 'music', gain: 0.27, pan: -0.03,
    stops: [stop('triangle',1,0.82),stop('sawtooth',1,0.17),stop('sine',2,0.14)],
    envelope: env(0.004,0.13,0.49,0.072), filter: filter('lowpass',1480),
    filterEnd: 620, send: 0.045, limit: 3
  },
  bellMetal: {
    kind: 'metal', bus: 'music', gain: 0.18, pan: 0.11,
    stops: [stop('sine',1,0.64),stop('sine',2.37,0.21),stop('sine',3.98,0.13)],
    envelope: env(0.003,0.39,0.16,0.53), filter: filter('lowpass',3900),
    send: 0.24, limit: 4
  },
  kick: {
    kind: 'drum', bus: 'music', gain: 0.31, pan: 0,
    wave: 'sine', pitchHz: [129,43], pitchSeconds: 0.085,
    noise: 0.025, envelope: env(0.002,0.12,0.02,0.051), limit: 2
  },
  tabor: {
    kind: 'drum', bus: 'music', gain: 0.18, pan: -0.13,
    wave: 'triangle', pitchHz: [230,119], pitchSeconds: 0.063,
    noise: 0.69, filter: filter('bandpass',1770,0.78),
    envelope: env(0.002,0.091,0.10,0.07), limit: 3
  },
  brassHat: {
    kind: 'noise', bus: 'music', gain: 0.10, pan: 0.33,
    filter: filter('highpass',5140,0.66), metallicHz: [373,547,813],
    envelope: env(0.001,0.038,0.05,0.029), limit: 3
  },
  floorTom: {
    kind: 'drum', bus: 'music', gain: 0.215, pan: 0.19,
    wave: 'triangle', pitchHz: [157,76], pitchSeconds: 0.13,
    noise: 0.095, envelope: env(0.003,0.15,0.09,0.091), limit: 3
  }
});

// Chords are written out in voiced register. bass = pedal, hand = three
// adjacent manuals, high = a separate singing stop. Keeping common tones
// avoids the parallel root-position triads of an automatic harmonizer.
const chords = {
  d:   { bass: 38, hand: [53,57,62], high: 69 }, // D minor
  ds:  { bass: 38, hand: [52,55,62], high: 67 }, // suspension on D
  bb:  { bass: 34, hand: [53,58,62], high: 70 },
  g:   { bass: 31, hand: [55,58,62], high: 67 },
  e0:  { bass: 40, hand: [55,58,64], high: 67 },
  a:   { bass: 33, hand: [52,57,61], high: 69 },
  a7:  { bass: 33, hand: [55,57,61], high: 67 },
  f:   { bass: 41, hand: [53,57,60], high: 69 },
  c:   { bass: 36, hand: [52,55,60], high: 67 },
  eb:  { bass: 39, hand: [51,55,58], high: 67 },
  cm:  { bass: 36, hand: [51,55,60], high: 67 },
  fm:  { bass: 41, hand: [53,56,60], high: 68 },
  ab:  { bass: 32, hand: [51,56,60], high: 68 },
  b0:  { bass: 35, hand: [53,56,62], high: 68 },
  gs:  { bass: 31, hand: [53,55,59], high: 65 },
  dp:  { bass: 38, hand: [54,57,62], high: 69 }  // Picardy third
};

const patterns = Object.create(null);
const songs = Object.create(null);
function n(step, note, duration, velocity = 0.78) {
  return { step, note, duration, velocity };
}

// Triples in the melody book are onset, absolute pitch, gated duration.
// A fourth number accents a particular note. Rests are real negative
// space common to all arrangements, not MIDI note zero.
function phrase(rows, velocity = 0.78) {
  return rows.map(([s,p,d,v]) => n(s,p,d,v ?? velocity));
}
function pattern(id, length, events) {
  if (patterns[id]) throw new Error(`Duplicate pattern ${id}`);
  for (const e of events) {
    if (!(e.step >= 0 && e.step < length && e.duration > 0 &&
          e.note >= 0 && e.note <= 127 && e.velocity > 0 && e.velocity <= 1)) {
      throw new Error(`Invalid note in ${id}`);
    }
  }
  events.sort((a,b) => a.step - b.step || a.note - b.note);
  patterns[id] = { id, length, events };
  return id;
}

// The opening cell A–F–E–D is compressed to a mordent on the west road,
// displaced by two eighths in the mechanism and inverted in the furnace.
const book = {
  'peal-a': [[0,69,5.8],[8,65,3.65],[12,64,2.85]],
  'peal-b': [[0,62,9.8],[12,57,2.9]],
  'peal-c': [[0,67,4.6],[6,65,1.8],[8,62,5.7]],
  'peal-d': [[0,61,7.5],[10,64,2.4],[13,67,2.65]],
  'peal-e': [[0,69,4.6],[6,72,1.7],[8,70,3.55],[12,65,3.6]],
  'peal-f': [[0,64,7.2],[8,62,3.55],[12,61,3.7]],
  'peal-home': [[0,62,12.8]],

  'lane-a': [[0,69,2.8],[3,72,0.72],[4,69,2.7],[8,65,3.15],[12,64,2.8]],
  'lane-b': [[0,62,4.7],[6,65,1.7],[8,70,3.2],[12,69,1.6],[14,65,1.65]],
  'lane-c': [[0,67,2.8],[4,62,1.6],[6,65,1.7],[8,67,5.8],[14,70,1.5]],
  'lane-d': [[0,69,1.6],[2,67,1.6],[4,64,3.1],[8,61,2.7],[12,64,3.3]],
  'lane-e': [[0,72,3.5],[4,69,2.8],[8,65,2.7],[11,67,0.78],[12,69,3.5]],
  'lane-f': [[0,67,4.7],[6,64,1.6],[8,60,2.8],[12,62,1.7],[14,64,1.6]],
  'lane-g': [[0,70,3.7],[4,67,2.7],[8,64,3.6],[12,62,3.6]],

  'rook-a': [[2,69,3.4],[6,65,1.8],[8,64,2.8],[12,62,3.45]],
  'rook-b': [[0,65,5.6],[8,62,2.7],[12,58,3.55]],
  'rook-c': [[0,67,2.8],[4,70,3.1],[8,69,2.7],[12,67,3.5]],
  'rook-d': [[0,64,4.8],[6,61,1.5],[8,57,5.8]],
  'rook-e': [[0,72,5.3],[6,70,1.6],[8,69,4.3],[14,65,1.55]],
  'rook-f': [[0,67,6.6],[8,63,2.7],[12,62,3.55]],
  'rook-g': [[0,65,2.7],[4,62,2.8],[8,58,3.4],[12,62,3.2]],

  'stone-a': [[0,62,5.6],[6,69,1.8],[8,68,3.4],[12,65,3.3]],
  'stone-b': [[0,63,7.2],[9,67,2.2],[12,70,3.15]],
  'stone-c': [[0,72,4.8],[6,67,1.5],[8,63,6.0]],
  'stone-d': [[0,65,2.7],[4,62,2.8],[8,59,4.3],[14,62,1.55]],
  'stone-e': [[0,68,6.3],[8,65,3.3],[12,60,3.65]],
  'stone-f': [[0,67,5.3],[6,63,1.65],[8,60,5.7]],

  'wheel-a': [[0,69,2.6],[3,65,2.4],[6,64,1.65],[8,62,3.4],[12,57,1.45]],
  'wheel-b': [[0,58,3.7],[5,62,0.78],[6,65,2.6],[10,70,3.3]],
  'wheel-c': [[0,67,1.7],[2,62,2.7],[6,58,2.6],[10,62,1.65],[12,65,1.55]],
  'wheel-d': [[0,64,3.65],[4,61,1.6],[6,57,2.7],[10,61,1.65],[12,64,1.65]],
  'wheel-e': [[0,69,1.6],[2,72,1.65],[4,69,1.5],[6,65,3.6],[10,62,3.55]],
  'wheel-f': [[0,67,3.2],[4,63,1.55],[6,58,3.4],[10,63,3.5]],

  'font-a': [[2,67,4.45],[8,63,3.7]],
  'font-b': [[0,62,6.7],[9,60,2.5]],
  'font-c': [[0,65,5.4],[8,68,3.35]],
  'font-d': [[0,67,4.45],[6,62,1.75],[8,59,3.65]],
  'font-e': [[0,68,7.3],[8,63,3.55]],
  'font-f': [[0,60,9.8]],

  'lead-a': [[0,69,2.7],[4,77,1.55],[6,76,1.65],[8,74,4.55],[14,69,1.65]],
  'lead-b': [[0,70,4.35],[6,65,1.65],[8,62,2.75],[12,65,3.4]],
  'lead-c': [[0,67,3.45],[4,70,2.7],[8,74,3.3],[12,72,1.65],[14,70,1.65]],
  'lead-d': [[0,69,2.65],[3,70,0.71],[4,69,3.45],[8,64,2.65],[12,61,3.45]],
  'lead-e': [[0,75,3.45],[4,70,2.65],[8,67,4.65],[14,63,1.65]],

  'kiln-a': [[0,62,2.55],[3,65,0.7],[4,66,1.65],[6,69,3.4],
    [10,74,1.65],[12,72,1.6],[14,69,1.58]],
  'kiln-b': [[0,58,2.7],[4,62,1.65],[6,65,3.35],[10,70,3.45],[14,69,1.65]],
  'kiln-c': [[0,60,2.7],[4,64,1.65],[6,67,2.7],[10,72,3.4],[14,67,1.65]],
  'kiln-d': [[0,61,2.7],[4,64,1.65],[6,67,1.7],[8,69,3.45],[12,73,3.6]],
  'kiln-e': [[0,63,2.7],[4,67,1.65],[6,70,3.3],[10,75,2.7],[14,74,1.55]],
  'kiln-f': [[0,65,2.75],[4,68,1.65],[6,72,3.4],[10,77,3.5],[14,75,1.6]],

  'rain-a': [[0,69,4.5],[6,65,1.7],[8,64,3.5]],
  'rain-b': [[0,62,8.3],[10,65,1.5]],
  'rain-c': [[0,67,5.5],[6,64,2.8],[10,61,1.6]],
  'rain-d': [[0,62,10.9]]
};

// Onsets for hand articulation. Each entry: step, gate, fraction of
// manual velocity. A full held chord is three modest voices, not a stack
// of oscillators all played at solo velocity.
const manuals = {
  veil16: [[0,14.9,0.61]],
  arch16: [[0,7.5,0.73],[8,6.8,0.57]],
  foot16: [[0,4.9,0.74],[6,1.4,0.49],[8,5.8,0.67]],
  press16: [[0,2.8,0.76],[4,1.65,0.57],[8,3.5,0.70],[14,1.45,0.55]],
  jaws16: [[0,2.45,0.77],[3,0.72,0.46],[6,2.6,0.70],[10,2.5,0.71],[14,1.45,0.62]],
  tooth14: [[0,4.5,0.70],[6,2.8,0.62],[10,3.2,0.68]],
  veil12: [[0,10.9,0.56]],
  close12: [[0,5.6,0.65],[6,5.35,0.55]]
};

// The bass degrees here are SEMITONE displacements from the written pedal.
// Fifths can cross a harmony without changing the inversion of the hands.
const feet = {
  nave16: [[0,0,12.7,0.72]],
  road16: [[0,0,3.4],[4,12,1.7],[6,7,1.55],[8,0,4.2],[14,7,1.55]],
  root16: [[0,0,5.3],[6,7,1.6],[8,12,3.2],[12,7,2.8]],
  stone16: [[0,0,6.9],[8,7,3.4],[12,0,3.1]],
  iron16: [[0,0,2.6],[3,0,0.7],[4,7,2.6],[8,12,2.6],[11,7,0.72],[12,0,2.85]],
  fire16: [[0,0,1.65],[2,0,0.85],[3,12,1.55],[6,7,1.55],[8,0,1.6],
    [10,12,1.55],[12,7,1.55],[14,0,1.7]],
  gear14: [[0,0,2.65],[3,12,1.5],[5,7,0.7],[6,0,2.75],[10,7,1.55],[12,12,1.45]],
  crypt12: [[0,0,8.5]],
  rain12: [[0,0,5.55],[6,7,4.8]]
};

// Countermelodies pick from each chord voicing, in a lower tessitura than
// the tune. Clockwork quills use the same book an octave above the viol.
const counters = {
  answer16: [[4,0,3.2],[8,1,3.3],[12,2,3.4]],
  fold16: [[0,2,5.3],[6,1,1.7],[8,0,6.6]],
  quill16: [[2,0,1.3],[6,2,1.4],[10,1,1.3],[14,2,1.4]],
  wheel14: [[2,1,1.45],[4,2,1.4],[8,0,1.4],[12,1,1.45]],
  sigh12: [[3,2,2.4],[6,1,2.7],[9,0,2.45]]
};

// Step / velocity. Patterns contain off-beat kicks and ghost taps; no
// swing is applied to the conductor clock or to the game simulation.
const kit = {
  march: {
    kick: [[0,0.80],[8,0.70],[11,0.49]],
    tabor: [[4,0.70],[7,0.28],[12,0.81]],
    brassHat: [[2,0.43],[6,0.37],[10,0.46],[14,0.39]]
  },
  crossing: {
    kick: [[0,0.82],[6,0.50],[8,0.74]],
    tabor: [[4,0.68],[12,0.78],[15,0.32]],
    brassHat: [[0,0.34],[2,0.43],[6,0.40],[10,0.47],[14,0.42]]
  },
  organum: {
    kick: [[0,0.71],[10,0.40]], floorTom: [[6,0.56],[14,0.43]],
    tabor: [[12,0.53]]
  },
  seven: {
    kick: [[0,0.87],[5,0.42],[6,0.74],[10,0.78]],
    tabor: [[3,0.60],[8,0.73],[13,0.43]],
    brassHat: [[0,0.51],[2,0.36],[4,0.42],[6,0.46],[8,0.37],[10,0.51],[12,0.38]]
  },
  lead: {
    kick: [[0,0.89],[3,0.49],[8,0.77],[10,0.63]],
    tabor: [[4,0.78],[7,0.34],[12,0.85],[15,0.30]],
    brassHat: [[0,0.48],[2,0.38],[4,0.45],[6,0.39],[8,0.53],[10,0.39],[12,0.43],[14,0.41]]
  },
  fire: {
    kick: [[0,0.92],[3,0.71],[6,0.65],[8,0.84],[11,0.66],[14,0.60]],
    tabor: [[4,0.82],[7,0.32],[12,0.91],[15,0.43]],
    brassHat: [[0,0.51],[2,0.44],[4,0.43],[6,0.47],[8,0.54],[10,0.42],[12,0.46],[14,0.48]],
    floorTom: [[10,0.52]]
  },
  fill: {
    kick: [[0,0.83],[6,0.57],[8,0.77]],
    tabor: [[4,0.81],[10,0.48],[11,0.63],[14,0.77]],
    floorTom: [[12,0.75],[13,0.55],[15,0.84]],
    brassHat: [[2,0.45],[6,0.38],[8,0.49]]
  }
};

function spec(id, name, bpm, length, base, rows) {
  return { id, name, bpm, length, base, rows };
}
// [harmony, tune, counterpoint, bar overrides]. `air` is a single high
// glass stop. `bell` strikes only where written, not on every bar line.
const manuscripts = [
  spec('peal','The Ferry Register',68,16,{
    manual: 'veil16', pedal: 'nave16', handVoice: 'principal',
    footVoice: 'bourdon', leadVoice: 'positif', counterVoice: 'viol',
    leadGain: 0.73, kit: null
  },[
    ['d','peal-a',null,{ air: true, bell: 0 }],
    ['bb','peal-b','answer16'],
    ['g','peal-c','fold16'],
    ['a','peal-d',null,{ manual: 'arch16' }],
    ['f','peal-e','fold16',{ bell: 8 }],
    ['g','peal-c','answer16'],
    ['a7','peal-f',null,{ air: true }],
    ['d','peal-home','fold16']
  ]),
  spec('procession','A Coin for Each Knuckle',112,16,{
    manual: 'foot16', pedal: 'road16', handVoice: 'principal',
    footVoice: 'wireBass', leadVoice: 'positif', counterVoice: 'quill',
    counterOctave: 12, kit: 'march'
  },[
    ['d','lane-a','quill16'],['bb','lane-b',null],
    ['g','lane-c','quill16'],['a','lane-d','quill16',{ kit: 'crossing' }],
    ['f','lane-e',null],['c','lane-f','quill16'],
    ['e0','lane-g','answer16',{ counterOctave: 0 }],['a7','lane-d','quill16',{ kit: 'fill' }]
  ]),
  spec('rook-antiphon','The Hanging Path',97,16,{
    manual: 'arch16', pedal: 'root16', handVoice: 'positif', footVoice: 'wireBass',
    leadVoice: 'bowed', counterVoice: 'viol', kit: 'crossing', leadGain: 0.91
  },[
    ['d','rook-a','answer16'],['bb','rook-b','fold16'],
    ['g','rook-c','answer16'],['a','rook-d',null,{ air: true }],
    ['f','rook-e','fold16'],['eb','rook-f','answer16',{ bell: 6 }],
    ['bb','rook-g','fold16'],['a7','rook-d','answer16',{ kit: 'fill' }]
  ]),
  spec('stone-litany','Procession of the Empty Palms',88,16,{
    manual: 'arch16', pedal: 'stone16', handVoice: 'principal', footVoice: 'bourdon',
    leadVoice: 'bowed', counterVoice: 'positif', kit: 'organum'
  },[
    ['fm','stone-a','fold16',{ air: true }],['eb','stone-b','answer16'],
    ['cm','stone-c','fold16',{ bell: 8 }],['gs','stone-d','answer16'],
    ['ab','stone-e',null,{ air: true }],['fm','stone-e','fold16'],
    ['gs','stone-d','answer16'],['cm','stone-f','fold16',{ bell: 0 }]
  ]),
  spec('uneven-measure','Seven Teeth to the Turn',122,14,{
    manual: 'tooth14', pedal: 'gear14', handVoice: 'positif', footVoice: 'wireBass',
    leadVoice: 'principal', counterVoice: 'quill', counterOctave: 12, kit: 'seven'
  },[
    ['d','wheel-a','wheel14'],['bb','wheel-b','wheel14'],
    ['g','wheel-c','wheel14'],['a','wheel-d',null,{ bell: 10 }],
    ['f','wheel-e','wheel14'],['eb','wheel-f','wheel14'],
    ['e0','wheel-c','wheel14'],['a7','wheel-d','wheel14',{ air: true }]
  ]),
  spec('buried-voices','Silk on the Standing Water',62,12,{
    manual: 'veil12', pedal: 'crypt12', handVoice: 'choirGlass', footVoice: 'bourdon',
    leadVoice: 'viol', counterVoice: 'quill', kit: null, leadGain: 0.78
  },[
    ['cm','font-a',null,{ bell: 6 }],['ab','font-b','sigh12'],
    ['fm','font-c',null],['gs','font-d','sigh12'],
    ['ab','font-e',null,{ bell: 3 }],['cm','font-f','sigh12']
  ]),
  spec('crown-in-lead','The Child Behind the Lead',124,16,{
    manual: 'press16', pedal: 'iron16', handVoice: 'principal', footVoice: 'wireBass',
    leadVoice: 'bowed', counterVoice: 'positif', kit: 'lead', kitStem: 'score'
  },[
    ['d','lead-a','answer16',{ bell: 0 }],['bb','lead-b','fold16'],
    ['g','lead-c','answer16'],['a7','lead-d',null,{ kit: 'fill' }],
    ['d','lead-a','fold16'],['eb','lead-e','answer16'],
    ['g','lead-c','fold16'],['a','lead-d','quill16',{ kit: 'fill' }]
  ]),
  spec('furnace-inversion','The Red Side of the Pane',144,16,{
    manual: 'jaws16', pedal: 'fire16', handVoice: 'positif', footVoice: 'wireBass',
    leadVoice: 'principal', counterVoice: 'bowed', kit: 'fire', kitStem: 'score'
  },[
    ['d','kiln-a','fold16',{ bell: 0 }],['bb','kiln-b','answer16'],
    ['c','kiln-c','fold16'],['a','kiln-d','answer16',{ kit: 'fill' }],
    ['eb','kiln-e','answer16'],['fm','kiln-f','fold16'],
    ['b0','kiln-b','answer16',{ air: true }],['a7','kiln-d','fold16',{ kit: 'fill' }]
  ]),
  spec('rain-answer','Only the Rain Answered',73,12,{
    manual: 'close12', pedal: 'rain12', handVoice: 'principal', footVoice: 'bourdon',
    leadVoice: 'choirGlass', counterVoice: 'viol', kit: null, leadGain: 0.81
  },[
    ['d','rain-a','sigh12',{ bell: 0 }],['bb','rain-b',null],
    ['a7','rain-c','sigh12'],['dp','rain-d',null,{ air: true, manual: 'veil12' }]
  ])
];

function compile(m) {
  const bars = [];
  for (const [harmony, melody, counter, override] of m.rows) {
    const c = chords[harmony];
    const o = { ...m.base, ...override };
    const tracks = [];
    const prefix = `${m.id}/${bars.length}`;
    function track(tag, instrument, stem, events, gain = 1) {
      if (!INSTRUMENTS[instrument]) throw new Error(`Unknown voice ${instrument}`);
      tracks.push({
        pattern: pattern(`${prefix}/${tag}`,m.length,events),
        instrument, stem, gain
      });
    }

    track('hands',o.handVoice,'score',manuals[o.manual].flatMap(([s,d,v]) =>
      c.hand.map((pitch,j) => n(s,pitch,d,v * (j === 1 ? 0.84 : 0.94)))
    ));
    track('feet',o.footVoice,'score',feet[o.pedal].map(([s,i,d,v]) =>
      n(s,c.bass + i,d,v ?? (s === 0 ? 0.86 : 0.72))
    ));
    track('cantus',o.leadVoice,'score',phrase(book[melody]),o.leadGain ?? 0.90);

    if (counter) {
      track('answer',o.counterVoice,'score',counters[counter].map(([s,j,d]) =>
        n(s,c.hand[j] + (o.counterOctave ?? 0),d,0.64)
      ),0.72);
    }
    if (o.air) track('air','choirGlass','score',[n(0,c.high,m.length - 1.1,0.51)]);
    if (o.bell !== undefined) {
      track('bronze','bellMetal','score',[n(o.bell,c.hand[2] + 12,2.7,0.62)]);
    }
    if (o.kit) {
      for (const [drum, hits] of Object.entries(kit[o.kit])) {
        track(drum,drum,o.kitStem ?? 'fight',hits.map(([s,v]) => n(s,48,0.68,v)));
      }
    }
    bars.push({ index: bars.length, harmony, tracks });
  }
  songs[m.id] = {
    id: m.id, name: m.name, bpm: m.bpm, stepsPerBeat: 4,
    stepsPerBar: m.length, beatsPerBar: m.length / 4,
    grouping: m.length === 14 ? [6,4,4] : m.length === 12 ? [4,4,4] : [4,4,4,4],
    bars, loopStart: 0, loopEnd: bars.length
  };
}

for (const m of manuscripts) compile(m);
export const PATTERNS = fixed(patterns);
export const SONGS = fixed(songs);

// Stingers have their own local tempo. They are one-shots, not extra bars
// inserted into the transport. Short attacks leave room for the physical
// sound (glass, water, loose link) that caused them.
function sting(id, bpm, parts, duck, releaseSeconds) {
  const events = [];
  for (const [instrument, rows] of parts) {
    for (const e of phrase(rows)) events.push({ ...e, instrument });
  }
  events.sort((a,b) => a.step - b.step);
  return { id, bpm, stepsPerBeat: 4, events, duck, releaseSeconds };
}
export const STINGERS = fixed({
  'vigil-lit': sting('vigil-lit',90,[
    ['bellMetal',[[0,62,1.8,0.53],[3,69,1.7,0.45]]],
    ['choirGlass',[[3,65,4.0,0.40]]]
  ],0.87,0.30),
  'arms-open': sting('arms-open',104,[
    ['quill',[[0,50,1.5],[2,57,1.6],[4,62,1.7],[6,65,2.8]]],
    ['viol',[[0,53,4.7,0.57],[6,57,5.1,0.56]]]
  ],0.79,0.46),
  'glassfall': sting('glassfall',124,[
    ['bourdon',[[0,26,6.2,0.81]]],
    ['principal',[[0,57,2.3,0.65],[0,63,2.3,0.59],[4,53,4.5,0.71],[4,62,4.5,0.72]]],
    ['floorTom',[[0,48,0.8,0.93],[3,48,0.8,0.55]]]
  ],0.66,0.36),
  'ribs-part': sting('ribs-part',144,[
    ['bellMetal',[[0,62,1.5,0.56],[2,65,1.5,0.56],[4,66,1.5,0.54],[6,69,2,0.63]]],
    ['wireBass',[[0,38,3.3,0.91],[4,45,1.6,0.75],[6,50,3.6,0.82]]]
  ],0.72,0.29),
  'unsworn': sting('unsworn',118,[
    ['positif',[[0,62,4.8,0.63],[0,69,4.8,0.59],[1,74,4.0,0.49]]],
    ['bellMetal',[[0,81,1.8,0.49]]]
  ],0.74,0.35),
  'last-receipt': sting('last-receipt',80,[
    ['bourdon',[[0,26,6.3,0.76]]],
    ['bellMetal',[[1,69,3.5,0.61],[5,65,2.5,0.49]]]
  ],0.44,0.66),
  'cold-investiture': sting('cold-investiture',86,[
    ['principal',[[0,53,3.3,0.65],[0,57,3.3,0.62],[4,54,7.0,0.68],[4,62,7.0,0.66]]],
    ['bellMetal',[[0,69,1.8,0.53],[4,74,3.5,0.63]]]
  ],0.67,0.67)
});

function cue(song, entryBar, floor, peak, attack, release) {
  return { song, entryBar, fightFloor: floor, fightPeak: peak,
    attackSeconds: attack, releaseSeconds: release };
}
export const SCORE_MAP = fixed({
  lookAheadSeconds: 0.115, maxLateSeconds: 0.032,
  // Seconds of smooth gain crossover, not silence between pieces.
  spliceSeconds: 0.075,
  cues: {
    peal: cue('peal',0,0,0.38,0.44,1.7),
    procession: cue('procession',0,0.13,0.95,0.19,1.2),
    'rook-antiphon': cue('rook-antiphon',0,0.08,0.89,0.23,1.35),
    'stone-litany': cue('stone-litany',0,0.07,0.80,0.23,1.8),
    'uneven-measure': cue('uneven-measure',0,0.44,0.98,0.17,0.94),
    'buried-voices': cue('buried-voices',0,0,0.53,0.33,1.8),
    'crown-in-lead': cue('crown-in-lead',0,0.86,1,0.08,0.45),
    'furnace-inversion': cue('furnace-inversion',0,0.96,1,0.06,0.35),
    'rain-answer': cue('rain-answer',0,0,0,0.47,1.9)
  },
  // A continuous cue across a match cut may keep playing. For a cold
  // entrance/seek, these are musical pickup BAR indices, never seconds.
  // Add locally elapsed beats; don't schedule notes from the skipped bars.
  takeBars: {
    'wet-procession': 0, 'first-levy': 0, 'bell-clapper': 1, 'drain-comber': 2,
    'gibbet-path': 0, 'axe-window': 4, 'empty-palms': 0, 'silver-transfer': 1,
    'breaking-procession': 3, 'walking-choir': 5, 'counterturn': 0,
    'armorial-passage': 3, 'dry-choir': 0, 'silk-tremor': 2, 'royal-audience': 0
  },
  events: {
    checkpoint: { sting: 'vigil-lit', debounceTicks: 120 },
    passage: { sting: 'arms-open', debounceTicks: 60 },
    glassBreak: { sting: 'glassfall', debounceTicks: 90 },
    leadFracture: { sting: 'ribs-part', cue: 'furnace-inversion' },
    relicPulse: { sting: 'unsworn', debounceTicks: 45 },
    lastReceipt: { sting: 'last-receipt', fadeFight: true },
    bossDeathEnd: { sting: 'cold-investiture', cue: 'rain-answer' }
  }
});