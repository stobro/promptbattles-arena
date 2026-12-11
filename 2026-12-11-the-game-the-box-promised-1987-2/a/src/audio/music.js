import {
  clamp,
  saturate,
  wrap
} from '../core/math.js';

import {
  AUDIO,
  GAME
} from '../data/tuning.js';

import {
  ZONE_IDS
} from '../data/zones.js';

import {
  TEMPO,
  PPQ,
  BEATS_PER_BAR,
  SCALE,
  INSTRUMENTS,
  DRUM_MAP,
  LEAD_PATTERNS,
  BASS_PATTERNS,
  CHORD_PATTERNS,
  ARP_PATTERNS,
  DRUM_PATTERNS,
  ARRANGEMENTS,
  DIRECTOR_SCORE,
  noteFrequency,
  patternLength,
  getArrangement,
  getScoreBar
} from '../data/score.js';

const BAR_TICKS = PPQ * BEATS_PER_BAR;

const BAR_SECONDS = BEATS_PER_BAR * 60 / TEMPO;

const TICK_SECONDS = 60 / (TEMPO * PPQ);

const LOOK_AHEAD = AUDIO.lookAhead ??
  AUDIO.musicLookAhead ??
  AUDIO.scheduleAhead ??
  0.157;

const SCHEDULING_LEAD = 0.009;

const TRACKS = Object.freeze([
  'lead',
  'harmony',
  'bass',
  'chords',
  'arp',
  'drums'
]);

const BANKS = Object.freeze({
  lead: LEAD_PATTERNS,
  harmony: LEAD_PATTERNS,

  bass: BASS_PATTERNS,

  chords: CHORD_PATTERNS,

  arp: ARP_PATTERNS,

  drums: DRUM_PATTERNS
});

const TRACK_ALIASES = Object.freeze({
  lead: [
    'lead',
    'melody',
    'solo',
    'leadPattern'
  ],

  harmony: [
    'harmony',
    'counter',
    'countermelody',
    'response',
    'lead2',
    'harmonyPattern'
  ],

  bass: [
    'bass',
    'low',
    'bassPattern'
  ],

  chords: [
    'chords',
    'chord',
    'guitar',
    'power',
    'rhythm',
    'chordPattern'
  ],

  arp: [
    'arp',
    'arpeggio',
    'arpeggios',
    'arpPattern'
  ],

  drums: [
    'drums',
    'drum',
    'percussion',
    'beat',
    'drumPattern'
  ]
});

const INSTRUMENT_NAMES = Object.freeze({
  lead: ['lead', 'solo', 'pulse'],

  harmony: [
    'harmony',
    'counter',
    'response',
    'lead'
  ],

  bass: [
    'bass',
    'gallop',
    'triangle'
  ],

  chords: [
    'chords',
    'chord',
    'guitar',
    'power',
    'rhythm'
  ],

  arp: [
    'arp',
    'arpeggio',
    'sparkle',
    'lead'
  ],

  drums: ['drums', 'percussion']
});

const DEFAULT_INSTRUMENTS = Object.freeze({
  lead: {
    id: 'lead',

    waveform: 'pulse',
    duty: 0.235,

    gain: 0.19,

    attack: 0.006,
    decay: 0.065,

    sustain: 0.72,
    release: 0.068,

    cutoff: 6700,

    vibratoDepth: 9,
    vibratoRate: 5.71
  },

  harmony: {
    id: 'harmony',

    waveform: 'pulse',
    duty: 0.373,

    gain: 0.109,

    attack: 0.009,
    decay: 0.069,

    sustain: 0.57,
    release: 0.087,

    cutoff: 5137
  },

  bass: {
    id: 'bass',

    waveform: 'triangle',

    gain: 0.231,

    attack: 0.003,
    decay: 0.039,

    sustain: 0.71,
    release: 0.031,

    cutoff: 1837,

    subGain: 0.137
  },

  chords: {
    id: 'chords',

    type: 'guitar',
    waveform: 'sawtooth',

    gain: 0.119,

    attack: 0.007,
    decay: 0.071,

    sustain: 0.57,
    release: 0.089,

    cutoff: 3917,

    drive: 1.37
  },

  arp: {
    id: 'arp',

    waveform: 'pulse',
    duty: 0.167,

    gain: 0.089,

    attack: 0.003,
    decay: 0.039,

    sustain: 0.31,
    release: 0.037,

    cutoff: 7391
  },

  drums: {
    id: 'drums',
    type: 'percussion'
  }
});

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function normalizedName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function arrangementBars(arrangement) {
  if (Array.isArray(arrangement)) {
    return arrangement;
  }

  if (!arrangement) return [];

  const bars = arrangement.bars ??
    arrangement.sequence ??
    arrangement.score ??
    arrangement.order ??
    arrangement.sections;

  if (Array.isArray(bars)) return bars;

  if (Array.isArray(bars?.bars)) {
    return bars.bars;
  }

  return [];
}

function barCount(arrangement) {
  const bars = arrangementBars(arrangement);

  if (bars.length) return bars.length;

  const count = arrangement?.barCount ??
    arrangement?.lengthBars ??
    arrangement?.totalBars ??
    arrangement?.length;

  return Math.max(
    1,
    Math.floor(
      finite(
        count,
        arrangement === DIRECTOR_SCORE ? 42 : 8
      )
    )
  );
}

function tempoOf(arrangement) {
  return Math.max(
    1,
    finite(
      arrangement?.tempo ??
      arrangement?.bpm,
      TEMPO
    )
  );
}

function beatsPerBarOf(arrangement) {
  return Math.max(
    1,
    finite(
      arrangement?.beatsPerBar ??
      arrangement?.meter?.[0],
      BEATS_PER_BAR
    )
  );
}

function durationOf(arrangement) {
  return barCount(arrangement) *
    beatsPerBarOf(arrangement) *
    60 / tempoOf(arrangement);
}

function normalizeTrack(track) {
  const name = normalizedName(track);

  for (const key of TRACKS) {
    if (
      TRACK_ALIASES[key].some(alias =>
        normalizedName(alias) === name
      )
    ) return key;
  }

  return track;
}

function instrumentFor(track, requested = null) {
  if (requested && typeof requested === 'object') {
    return requested;
  }

  if (requested && INSTRUMENTS[requested]) {
    return INSTRUMENTS[requested];
  }

  for (const key of INSTRUMENT_NAMES[track] ?? []) {
    if (INSTRUMENTS[key]) {
      return INSTRUMENTS[key];
    }
  }

  return DEFAULT_INSTRUMENTS[track] ??
    DEFAULT_INSTRUMENTS.lead;
}

function resolveArrangement(value, zoneId = ZONE_IDS.PLAINS) {
  if (value && typeof value === 'object') {
    return value;
  }

  const id = String(value ?? 'director');

  if (
    id === 'director' ||
    id === 'title' ||
    id === 'trailer' ||
    id === 'demo'
  ) return DIRECTOR_SCORE;

  if (ARRANGEMENTS?.[id]) {
    return ARRANGEMENTS[id];
  }

  let source = null;

  try {
    source = getArrangement(
      id === 'victory' ? 'victory' : 'play',
      id === 'play' ? zoneId : id
    );
  } catch {
    source = null;
  }

  if (source) return source;

  try {
    source = getArrangement(id, zoneId);
  } catch {
    source = null;
  }

  if (source) return source;

  return ARRANGEMENTS?.[zoneId] ??
    ARRANGEMENTS?.plains ??
    DIRECTOR_SCORE;
}

function arrangementId(arrangement) {
  if (arrangement === DIRECTOR_SCORE) {
    return 'director';
  }

  if (typeof arrangement === 'string') {
    return arrangement;
  }

  const explicit = arrangement?.id ??
    arrangement?.key ??
    arrangement?.mode;

  if (explicit) return explicit;

  for (const [key, value] of Object.entries(ARRANGEMENTS ?? {})) {
    if (value === arrangement) return key;
  }

  return 'custom';
}

function patternEvents(pattern) {
  if (!pattern) return [];

  if (Array.isArray(pattern)) return pattern;

  const events = pattern.events ??
    pattern.notes ??
    pattern.steps ??
    pattern.hits ??
    pattern.sequence ??
    pattern.pattern;

  return Array.isArray(events)
    ? events
    : [];
}

function findPattern(bank, id) {
  if (!bank || id == null) return null;

  if (bank[id] != null) return bank[id];

  if (Array.isArray(bank)) {
    return bank.find(item =>
      item?.id === id ||
      item?.name === id
    ) ?? null;
  }

  const key = normalizedName(id);

  for (const [name, pattern] of Object.entries(bank)) {
    if (
      normalizedName(name) === key ||
      normalizedName(pattern?.id) === key
    ) {
      return pattern;
    }
  }

  return null;
}

function resolvePattern(track, source) {
  if (source == null || source === false) {
    return null;
  }

  if (typeof source === 'string' || typeof source === 'number') {
    return findPattern(BANKS[track], source);
  }

  if (Array.isArray(source)) {
    return source;
  }

  if (
    Array.isArray(source.events) ||
    Array.isArray(source.notes) ||
    Array.isArray(source.steps) ||
    Array.isArray(source.hits)
  ) return source;

  const id = source.patternId ??
    source.pattern ??
    source.id ??
    source.name;

  if (Array.isArray(id)) return id;

  if (id && typeof id === 'object') {
    return id;
  }

  return findPattern(BANKS[track], id);
}

function barTrack(bar, track) {
  if (!bar) return null;

  const sources = [
    bar,
    bar.tracks,
    bar.patterns,
    bar.parts,
    bar.voices
  ];

  for (const source of sources) {
    if (!source) continue;

    if (Array.isArray(source)) {
      const found = source.find(item =>
        normalizeTrack(
          item?.track ??
          item?.instrument ??
          item?.name
        ) === track
      );

      if (found) return found;

      continue;
    }

    for (const name of TRACK_ALIASES[track]) {
      if (source[name] !== undefined) {
        return source[name];
      }
    }
  }

  return null;
}

function noteNumber(value) {
  if (Number.isFinite(value)) return value;

  if (typeof value !== 'string') return null;

  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(
    value.trim()
  );

  if (!match) {
    const numeric = Number(value);

    return Number.isFinite(numeric)
      ? numeric
      : null;
  }

  const offsets = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11
  };

  const accidental = match[2] === '#'
    ? 1
    : match[2] === 'b'
      ? -1
      : 0;

  return 12 * (Number(match[3]) + 1) +
    offsets[match[1].toUpperCase()] +
    accidental;
}

function normalizedEvent(raw, index = 0) {
  if (raw == null || raw === false) return null;

  if (typeof raw === 'number') {
    return {
      at: index * PPQ / 4,

      note: raw,

      duration: PPQ / 4,

      velocity: 1
    };
  }

  if (typeof raw === 'string') {
    const note = noteNumber(raw);

    return {
      at: index * PPQ / 4,

      ...(note == null
        ? { drum: raw }
        : { note }),

      duration: PPQ / 4,

      velocity: 1
    };
  }

  if (Array.isArray(raw)) {
    if (!raw.length) return null;

    const [at, value, duration, velocity] = raw;

    const result = {
      at: finite(at),

      duration: finite(duration, PPQ / 4),

      velocity: finite(velocity, 1)
    };

    if (Array.isArray(value)) {
      result.notes = value;
    } else if (
      typeof value === 'string' &&
      noteNumber(value) == null
    ) {
      result.drum = value;
    } else {
      result.note = noteNumber(value);
    }

    return result;
  }

  const event = { ...raw };

  event.at = finite(
    raw.at ??
    raw.tick ??
    raw.offset ??
    raw.startTick ??
    (
      Number.isFinite(raw.beat)
        ? raw.beat * PPQ
        : raw.start
    ),
    index * PPQ / 4
  );

  event.duration = Math.max(
    1,
    finite(
      raw.duration ??
      raw.durationTicks ??
      raw.length ??
      raw.len ??
      raw.dur ??
      raw.ticks ??
      (
        Number.isFinite(raw.beats)
          ? raw.beats * PPQ
          : undefined
      ),
      PPQ / 4
    )
  );

  event.velocity = finite(
    raw.velocity ??
    raw.vel ??
    raw.volume ??
    raw.accent,
    1
  );

  if (event.velocity > 2) {
    event.velocity /= 127;
  }

  if (event.note == null) {
    event.note = raw.midi ??
      raw.pitch ??
      raw.key;
  }

  if (!event.notes && Array.isArray(raw.chord)) {
    event.notes = raw.chord;
  }

  return event;
}

function drumName(value) {
  if (value == null) return 'hat';

  if (typeof value === 'object') {
    return value.id ??
      value.type ??
      value.name ??
      value.drum ??
      'hat';
  }

  const mapped = DRUM_MAP?.[value];

  if (mapped && typeof mapped === 'object') {
    return mapped.voice ??
      mapped.type ??
      mapped.id ??
      mapped.name ??
      value;
  }

  if (typeof mapped === 'string') {
    return mapped;
  }

  if (typeof value === 'number') {
    for (const [key, item] of Object.entries(DRUM_MAP ?? {})) {
      if (item === value || item?.note === value) {
        return key;
      }
    }
  }

  return value;
}

function safeScoreBar(arrangement, index) {
  let bar = null;

  try {
    bar = getScoreBar(arrangement, index);
  } catch {
    bar = null;
  }

  if (bar) return bar;

  const bars = arrangementBars(arrangement);

  if (!bars.length) return null;

  return bars[wrap(index, bars.length)] ?? null;
}

export function beatToSeconds(beat, tempo = TEMPO) {
  return finite(beat) * 60 /
    Math.max(1, finite(tempo, TEMPO));
}

export function secondsToBeat(seconds, tempo = TEMPO) {
  return finite(seconds) *
    Math.max(1, finite(tempo, TEMPO)) / 60;
}

export function expandPattern(
  pattern,
  transpose = 0,
  velocity = 1
) {
  if (!pattern) return [];

  const events = patternEvents(pattern);
  const output = [];

  const shift = finite(transpose) +
    finite(pattern.transpose);

  const gain = finite(velocity, 1) *
    finite(
      pattern.velocity ??
      pattern.velocityScale ??
      pattern.gain,
      1
    );

  const gate = finite(pattern.gate, 1);

  for (let i = 0; i < events.length; i++) {
    const event = normalizedEvent(events[i], i);

    if (
      !event ||
      event.rest ||
      event.disabled ||
      event.enabled === false
    ) continue;

    const offset = finite(event.transpose);

    if (event.note != null && event.drum == null) {
      const note = noteNumber(event.note);

      if (!Number.isFinite(note)) continue;

      event.note = clamp(
        note + shift + offset,
        0,
        127
      );
    }

    if (Array.isArray(event.notes)) {
      event.notes = event.notes
        .map(noteNumber)
        .filter(Number.isFinite)
        .map(note => clamp(
          note + shift + offset,
          0,
          127
        ));

      if (!event.notes.length) continue;
    }

    event.velocity = clamp(
      event.velocity * gain,
      0,
      1.71
    );

    event.duration = Math.max(
      1,
      event.duration *
        finite(event.gate, gate)
    );

    if (
      event.velocity <= 0 ||
      event.at < 0
    ) continue;

    output.push(event);
  }

  output.sort((a, b) =>
    a.at - b.at ||
    finite(a.note) - finite(b.note)
  );

  return output;
}

export function musicPosition(
  seconds = 0,
  arrangement = DIRECTOR_SCORE
) {
  arrangement = resolveArrangement(arrangement);

  const tempo = tempoOf(arrangement);
  const beatsPerBar = beatsPerBarOf(arrangement);

  const bars = barCount(arrangement);

  const barSeconds = beatToSeconds(
    beatsPerBar,
    tempo
  );

  const duration = bars * barSeconds;

  const absolute = finite(seconds);

  const position = wrap(
    absolute,
    duration
  );

  const beat = secondsToBeat(
    position,
    tempo
  );

  const bar = Math.min(
    bars - 1,
    Math.floor(beat / beatsPerBar + 1e-9)
  );

  const beatInBar = Math.max(
    0,
    beat - bar * beatsPerBar
  );

  const tickInBar = beatInBar * PPQ;

  return {
    seconds: position,
    absoluteSeconds: absolute,

    duration,
    tempo,
    beatsPerBar,

    bars,
    barCount: bars,

    bar,
    barIndex: bar,

    barNumber: bar + 1,

    barSeconds,

    barTime: position - bar * barSeconds,

    beat,
    beatInBar,

    beatIndex: Math.floor(beatInBar),

    tick: beat * PPQ,

    tickInBar,
    ppq: PPQ,

    sixteenth: Math.floor(
      tickInBar / (PPQ / 4)
    ),

    progress: position / duration,

    barProgress: beatInBar / beatsPerBar,

    loop: Math.floor(absolute / duration),

    arrangement,

    scoreBar: safeScoreBar(
      arrangement,
      bar
    )
  };
}

export class MusicDirector {
  constructor(synth) {
    if (!synth) {
      throw new TypeError('MusicDirector requires a Synth');
    }

    this.synth = synth;

    this.initialized = false;

    this.playing = false;
    this.paused = false;

    this.arrangement = DIRECTOR_SCORE;
    this.arrangementId = 'director';

    this.tempo = TEMPO;
    this.beatsPerBar = BEATS_PER_BAR;

    this.barSeconds = BAR_SECONDS;
    this.tickSeconds = TICK_SECONDS;

    this.duration = durationOf(DIRECTOR_SCORE);
    this.barCount = barCount(DIRECTOR_SCORE);

    this.lookAhead = clamp(
      finite(LOOK_AHEAD, 0.157),
      0.071,
      0.391
    );

    this.origin = 0;
    this.offset = 0;

    this.position = 0;

    this.scheduledUntil = 0;

    this._windowStart = -Infinity;
    this._windowEnd = Infinity;

    this._lastNow = null;

    this._lastMode = null;
    this._lastZone = null;

    this._lastDirectorTime = null;
    this._lastDirectorLoop = -1;

    this._lastSynchronization = -Infinity;

    this._pendingArrangement = null;

    this._resumeOffset = 0;

    this._generation = 0;

    this._barCache = new Map();

    this._scheduledKeys = new Map();

    this._activeTrack = null;
    this._activeBarIndex = 0;

    this._eventSerial = 0;

    this.stats = {
      bars: 0,
      notes: 0,
      chords: 0,
      drums: 0,
      windows: 0,

      lateEvents: 0,
      skippedEvents: 0,

      synchronizations: 0,
      arrangements: 0,

      maximumDrift: 0
    };
  }

  initialize() {
    if (this.initialized) return true;

    if (!this.synth.initialize()) {
      return false;
    }

    for (const track of TRACKS) {
      if (!this.synth.channels.has(track)) {
        this.synth.createChannel(track, {
          bus: 'music',
          gain: 1
        });
      }
    }

    this.initialized = true;

    return true;
  }

  _configureArrangement(arrangement) {
    this.arrangement = resolveArrangement(
      arrangement,
      this._lastZone ?? ZONE_IDS.PLAINS
    );

    this.arrangementId = arrangementId(
      this.arrangement
    );

    this.tempo = tempoOf(this.arrangement);

    this.beatsPerBar = beatsPerBarOf(
      this.arrangement
    );

    this.barSeconds = beatToSeconds(
      this.beatsPerBar,
      this.tempo
    );

    this.tickSeconds = 60 /
      (this.tempo * PPQ);

    this.barCount = barCount(
      this.arrangement
    );

    this.duration = this.barCount *
      this.barSeconds;

    this._barCache.clear();

    this._generation++;

    this.stats.arrangements++;
  }

  start(
    arrangement = DIRECTOR_SCORE,
    offset = 0
  ) {
    if (!this.initialize()) return false;

    if (this.playing || this.paused) {
      this.synth.stopScheduled(
        this.synth.time,
        'music'
      );

      this.synth.releaseVoices(
        'music',
        0.019
      );
    }

    this._configureArrangement(arrangement);

    const now = this.synth.time;

    this.offset = wrap(
      finite(offset),
      this.duration
    );

    this.origin = now +
      SCHEDULING_LEAD -
      this.offset;

    this.scheduledUntil = now;

    this.position = this.offset;

    this._resumeOffset = this.offset;

    this._lastNow = now;

    this._pendingArrangement = null;

    this._scheduledKeys.clear();

    this._lastSynchronization = now;

    this.playing = true;
    this.paused = false;

    if (this.synth.running) {
      this._resumeSustainedNotes(
        this.offset,
        now + SCHEDULING_LEAD
      );

      this.scheduleWindow(
        now,
        now + this.lookAhead
      );
    }

    return true;
  }

  _barEvents(index) {
    const wrapped = wrap(
      index,
      this.barCount
    );

    if (this._barCache.has(wrapped)) {
      return this._barCache.get(wrapped);
    }

    const raw = safeScoreBar(
      this.arrangement,
      wrapped
    );

    const bar = typeof raw === 'string'
      ? { lead: raw }
      : raw ?? {};

    const tracks = [];

    for (const track of TRACKS) {
      const source = barTrack(bar, track);

      if (
        source == null ||
        source === false ||
        source === 'rest' ||
        source === 'none' ||
        source === '-'
      ) continue;

      const pattern = resolvePattern(
        track,
        source
      );

      if (!pattern) continue;

      const config = typeof source === 'object' &&
        !Array.isArray(source)
        ? source
        : {};

      const trackTranspose = finite(
        config.transpose ??
        bar[`${track}Transpose`] ??
        bar.transposeByTrack?.[track]
      );

      const globalTranspose = track === 'drums'
        ? 0
        : finite(
          bar.transpose ??
          bar.shift ??
          bar.keyShift
        );

      const duplicateTranspose = config === pattern
        ? finite(config.transpose)
        : 0;

      const velocity = finite(
        config.velocityScale ??
        config.gainScale ??
        bar[`${track}Velocity`] ??
        bar.mix?.[track],
        1
      ) * finite(
        bar.velocity ??
        bar.velocityScale ??
        bar.intensity,
        1
      );

      const events = expandPattern(
        pattern,
        trackTranspose +
          globalTranspose -
          duplicateTranspose,
        velocity
      );

      const instrument = instrumentFor(
        track,
        config.instrument ??
          bar.instruments?.[track] ??
          pattern.instrument
      );

      let length = BAR_TICKS;

      try {
        const size = patternLength(pattern);

        if (Number.isFinite(size) && size > 0) {
          length = size;
        }
      } catch {
        length = BAR_TICKS;
      }

      const repeat = config.repeat ??
        pattern.repeat ??
        false;

      const repeats = repeat === true
        ? Math.ceil(BAR_TICKS / length)
        : Math.max(
          1,
          Math.floor(finite(repeat, 1))
        );

      const expanded = [];

      for (let repetition = 0; repetition < repeats; repetition++) {
        for (const event of events) {
          const at = event.at +
            length * repetition +
            finite(config.offsetTicks);

          if (at >= BAR_TICKS || at < 0) continue;

          expanded.push({
            ...event,

            at,

            track,

            instrument: event.instrument ??
              instrument,

            pan: event.pan ??
              config.pan ??
              pattern.pan,

            barIndex: wrapped
          });
        }
      }

      tracks.push({
        track,
        pattern,
        instrument,
        events: expanded
      });
    }

    if (Array.isArray(bar.events)) {
      const grouped = new Map();

      for (let i = 0; i < bar.events.length; i++) {
        const rawEvent = bar.events[i];

        const event = normalizedEvent(rawEvent, i);

        if (!event) continue;

        const track = normalizeTrack(
          event.track ??
          event.channel ??
          (event.drum ? 'drums' : 'lead')
        );

        if (!grouped.has(track)) {
          grouped.set(track, []);
        }

        grouped.get(track).push({
          ...event,
          track,

          instrument: event.instrument ??
            instrumentFor(track)
        });
      }

      for (const [track, events] of grouped) {
        const existing = tracks.find(item =>
          item.track === track
        );

        if (!existing) {
          tracks.push({
            track,
            pattern: events,
            instrument: instrumentFor(track),
            events
          });
        }
      }
    }

    const result = {
      index: wrapped,
      bar,
      tracks
    };

    this._barCache.set(wrapped, result);

    return result;
  }

  _resumeSustainedNotes(offset, audioTime) {
    const position = musicPosition(
      offset,
      this.arrangement
    );

    const currentTick = position.tickInBar;

    if (currentTick < 1) return;

    const bar = this._barEvents(position.bar);

    for (const track of bar.tracks) {
      if (
        track.track === 'drums' ||
        track.track === 'bass' ||
        track.track === 'arp'
      ) continue;

      for (const event of track.events) {
        const endTick = event.at + event.duration;

        if (
          event.at >= currentTick ||
          endTick <= currentTick + PPQ * 0.13
        ) continue;

        const remaining = endTick - currentTick;

        this.scheduleNote(
          {
            ...event,

            duration: remaining,

            velocity: event.velocity * 0.71,

            attack: 0.017,

            resumed: true,

            track: track.track
          },
          audioTime,
          track.instrument
        );
      }
    }
  }

  scheduleNote(event, start, instrument = null) {
    if (!event || !this.synth.available) {
      return null;
    }

    const track = normalizeTrack(
      event.track ??
      this._activeTrack ??
      'lead'
    );

    const channel = event.channel ??
      track;

    const definition = instrumentFor(
      track,
      event.instrument ?? instrument
    );

    const now = this.synth.time;

    const originalStart = start;

    const late = Math.max(0, now - start);

    const seconds = Math.max(
      0.007,
      (
        event.durationSeconds ??
        finite(event.duration, PPQ / 4) *
          this.tickSeconds
      )
    );

    if (
      late > 0.079 &&
      (
        track === 'drums' ||
        late >= seconds - 0.013
      )
    ) {
      this.stats.skippedEvents++;
      return null;
    }

    if (start < now) {
      this.stats.lateEvents++;
      start = now + 0.001;
    }

    const duration = Math.max(
      0.009,
      seconds - late
    );

    const velocity = clamp(
      finite(event.velocity, 1),
      0,
      1.71
    );

    if (velocity <= 0) return null;

    const priority = track === 'lead'
      ? 7
      : track === 'bass'
        ? 6
        : track === 'drums'
          ? 5
          : 3;

    const common = {
      priority,

      tag: 'score',

      pan: event.pan,

      velocity
    };

    if (
      track === 'drums' ||
      event.drum != null ||
      event.percussion != null
    ) {
      const drum = drumName(
        event.drum ??
        event.percussion ??
        event.voice ??
        event.note
      );

      const result = this.synth.percussion(
        'drums',
        drum,
        start,
        common
      );

      this.stats.drums++;

      return result;
    }

    const options = {
      ...common,

      ...(event.options ?? {}),

      gainScale: finite(
        event.gainScale,
        1
      ),

      attack: event.attack ??
        definition.attack,

      decay: event.decay ??
        definition.decay,

      sustain: event.sustain ??
        definition.sustain,

      release: event.release ??
        definition.release,

      duty: event.duty ??
        definition.duty,

      detune: event.detune ??
        definition.detune,

      cutoff: event.cutoff ??
        definition.cutoff
    };

    if (event.bend != null) {
      if (typeof event.bend === 'object') {
        options.bend = event.bend.to ??
          event.bend.semitones ??
          0;

        options.bendFrom = event.bend.from;

        options.bendTime = event.bend.time ??
          event.bend.duration ??
          duration * 0.71;
      } else {
        options.bend = event.bend;

        options.bendTime = event.bendTime ??
          duration * 0.71;
      }
    }

    if (Number.isFinite(event.bendFrom)) {
      options.bendFrom = event.bendFrom;
    }

    if (event.slide != null) {
      const slide = typeof event.slide === 'object'
        ? event.slide
        : { to: event.slide };

      if (Number.isFinite(slide.to)) {
        options.toHz = noteFrequency(
          slide.to
        );

        options.bendTime = slide.time ??
          duration;
      }
    }

    if (track === 'lead' && duration >= 0.239) {
      options.vibratoDepth = finite(
        event.vibratoDepth ??
        definition.vibratoDepth,
        11
      );

      options.vibratoRate = finite(
        definition.vibratoRate,
        5.73
      );

      options.vibratoDelay = Math.min(
        0.139,
        duration * 0.31
      );
    }

    if (
      track === 'harmony' &&
      !Number.isFinite(options.pan)
    ) {
      options.pan = 0.23;
    }

    if (track === 'arp') {
      const step = Math.floor(
        finite(event.at) / (PPQ / 4)
      );

      options.pan = event.pan ??
        (step % 2 === 0 ? -0.29 : 0.29);
    }

    if (Array.isArray(event.notes)) {
      const notes = event.notes
        .map(noteNumber)
        .filter(Number.isFinite)
        .map(note =>
          noteFrequency(
            clamp(note, 0, 127)
          )
        );

      if (!notes.length) return null;

      const result = this.synth.chord(
        channel,
        notes,
        start,
        duration,
        {
          ...options,

          instrument: definition,

          velocity,

          strum: event.strum ??
            definition.strum ??
            0.0027,

          spread: event.spread ??
            definition.spread ??
            0.237
        }
      );

      this.stats.chords++;

      return result;
    }

    const note = noteNumber(event.note);

    const frequency = Number.isFinite(event.frequency)
      ? event.frequency
      : Number.isFinite(note)
        ? noteFrequency(note)
        : null;

    if (
      !Number.isFinite(frequency) ||
      frequency <= 0
    ) return null;

    const voice = this.synth.note(
      channel,
      definition,
      frequency,
      start,
      duration,
      velocity,
      options
    );

    if (voice) {
      voice.scoreTime = originalStart - this.origin;
      voice.scoreTrack = track;

      this.stats.notes++;
    }

    return voice;
  }

  scheduleTrack(track, pattern, start, bar = {}) {
    const name = normalizeTrack(track);

    const resolved = resolvePattern(
      name,
      pattern
    );

    if (!resolved) return 0;

    const transpose = finite(
      bar.transpose ??
      bar.shift
    );

    const velocity = finite(
      bar.velocity ??
      bar.velocityScale,
      1
    );

    const events = pattern?.expanded
      ? pattern.events
      : expandPattern(
        resolved,
        name === 'drums' ? 0 : transpose,
        velocity
      );

    const instrument = instrumentFor(
      name,
      pattern?.instrument ??
        resolved.instrument
    );

    const oldTrack = this._activeTrack;

    this._activeTrack = name;

    let count = 0;

    for (let i = 0; i < events.length; i++) {
      const event = events[i];

      const time = start +
        event.at * this.tickSeconds;

      if (
        time < this._windowStart - 1e-7 ||
        time >= this._windowEnd - 1e-7
      ) continue;

      const key = [
        this._generation,
        this._activeBarIndex,
        name,
        i,
        event.at
      ].join(':');

      if (this._scheduledKeys.has(key)) {
        continue;
      }

      const result = this.scheduleNote(
        {
          ...event,

          track: name,

          instrument: event.instrument ??
            instrument
        },
        time,
        instrument
      );

      this._scheduledKeys.set(key, time);

      if (result) count++;
    }

    this._activeTrack = oldTrack;

    return count;
  }

  scheduleBar(barIndex, time) {
    if (!this.initialized) return 0;

    const index = Math.floor(
      finite(barIndex)
    );

    const record = this._barEvents(index);

    this._activeBarIndex = index;

    let count = 0;

    for (const track of record.tracks) {
      count += this.scheduleTrack(
        track.track,
        {
          expanded: true,

          events: track.events,

          instrument: track.instrument
        },
        time,
        record.bar
      );
    }

    if (count > 0) {
      this.stats.bars++;
    }

    return count;
  }

  scheduleWindow(from, to) {
    if (
      !this.playing ||
      this.paused ||
      !this.synth.running ||
      !(to > from)
    ) return 0;

    const start = Math.max(
      finite(from),
      this.scheduledUntil
    );

    const end = finite(to);

    if (end <= start + 1e-7) return 0;

    this._windowStart = start;
    this._windowEnd = end;

    const firstBar = Math.floor(
      (start - this.origin) /
        this.barSeconds +
        1e-8
    );

    const lastBar = Math.floor(
      (end - this.origin) /
        this.barSeconds +
        1e-8
    );

    let count = 0;

    for (
      let index = firstBar;
      index <= lastBar;
      index++
    ) {
      const time = this.origin +
        index * this.barSeconds;

      count += this.scheduleBar(
        index,
        time
      );
    }

    this._windowStart = -Infinity;
    this._windowEnd = Infinity;

    this.scheduledUntil = end;

    this.stats.windows++;

    const expiry = this.synth.time -
      this.barSeconds * 2;

    if (this._scheduledKeys.size > 257) {
      for (const [key, time] of this._scheduledKeys) {
        if (time < expiry) {
          this._scheduledKeys.delete(key);
        }
      }
    }

    return count;
  }

  setArrangement(id, transition = 'bar') {
    const arrangement = resolveArrangement(
      id,
      this._lastZone ?? ZONE_IDS.PLAINS
    );

    if (
      this.arrangement === arrangement &&
      !this._pendingArrangement
    ) return false;

    if (
      !this.playing ||
      transition === false ||
      transition === 'immediate' ||
      transition === 'cut' ||
      transition === 0
    ) {
      this.start(arrangement, 0);
      return true;
    }

    const now = this.synth.time;

    const elapsed = now - this.origin;

    const nextBar = Math.floor(
      elapsed / this.barSeconds
    ) + 1;

    const time = typeof transition === 'number'
      ? now + Math.max(0, transition)
      : this.origin +
        nextBar * this.barSeconds;

    this._pendingArrangement = {
      arrangement,
      time,
      transition
    };

    this.synth.stopScheduled(
      time,
      'music'
    );

    this.scheduledUntil = Math.min(
      this.scheduledUntil,
      time
    );

    return true;
  }

  synchronize(seconds) {
    if (!this.initialized) {
      if (!this.initialize()) return false;
    }

    const now = this.synth.time;

    const offset = wrap(
      finite(seconds),
      this.duration
    );

    this.synth.stopScheduled(now, 'music');

    this.synth.releaseVoices(
      'music',
      0.017
    );

    this.origin = now +
      SCHEDULING_LEAD -
      offset;

    this.offset = offset;
    this.position = offset;

    this.scheduledUntil = now;

    this._lastNow = now;

    this._lastSynchronization = now;

    this._generation++;

    this._scheduledKeys.clear();

    this.stats.synchronizations++;

    if (
      this.synth.running &&
      this.playing &&
      !this.paused
    ) {
      this._resumeSustainedNotes(
        offset,
        now + SCHEDULING_LEAD
      );

      this.scheduleWindow(
        now,
        now + this.lookAhead
      );
    }

    return true;
  }

  update(game, director = null, now = null) {
    if (!this.initialized && !this.initialize()) {
      return;
    }

    if (!this.synth.running) {
      this._lastNow = null;
      return;
    }

    const audioNow = this.synth.time;

    const cue = director?.getMusicCue?.();

    const active = Boolean(
      director?.active ??
      game?.directorActive
    );

    if (game?.paused || cue?.paused) {
      if (this.playing && !this.paused) {
        this.pause();
      }

      return;
    }

    const zoneId = game?.zoneId ??
      cue?.zoneId ??
      ZONE_IDS.PLAINS;

    const mode = active
      ? 'director'
      : game?.victory
        ? 'victory'
        : game?.defeat
          ? 'defeat'
          : 'play';

    const directorSeconds = finite(
      cue?.seconds ??
      cue?.offset ??
      director?.seconds ??
      director?.time
    );

    const directorLoop = cue?.loop ??
      director?.loop ??
      0;

    if (mode === 'defeat') {
      if (this.playing) this.stop();

      this._lastMode = mode;
      this._lastZone = zoneId;

      return;
    }

    if (this.paused) {
      this.resume();

      if (active) {
        this.synchronize(directorSeconds);
      }
    }

    const unlockedLate =
      this._lastNow === null &&
      this.playing;

    if (!this.playing) {
      const arrangement = active
        ? DIRECTOR_SCORE
        : resolveArrangement(
          mode === 'victory'
            ? 'victory'
            : zoneId,
          zoneId
        );

      this.start(
        arrangement,
        active ? directorSeconds : 0
      );
    } else if (
      mode !== this._lastMode &&
      this._lastMode !== null
    ) {
      if (active) {
        this.start(
          DIRECTOR_SCORE,
          directorSeconds
        );
      } else {
        const arrangement = resolveArrangement(
          mode === 'victory'
            ? 'victory'
            : zoneId,
          zoneId
        );

        this.start(arrangement, 0);
      }
    } else if (
      !active &&
      mode === 'play' &&
      this._lastZone !== null &&
      zoneId !== this._lastZone
    ) {
      this.setArrangement(
        resolveArrangement(zoneId, zoneId),
        'bar'
      );
    } else if (unlockedLate) {
      this.synchronize(
        active
          ? directorSeconds
          : this.position
      );
    }

    if (
      this._pendingArrangement &&
      audioNow + this.lookAhead >=
        this._pendingArrangement.time
    ) {
      const pending = this._pendingArrangement;

      this.scheduleWindow(
        this.scheduledUntil,
        pending.time
      );

      this.synth.stopScheduled(
        pending.time,
        'music'
      );

      this._configureArrangement(
        pending.arrangement
      );

      this.origin = pending.time;

      this.position = 0;
      this.offset = 0;

      this.scheduledUntil = pending.time;

      this._scheduledKeys.clear();

      this._pendingArrangement = null;
    }

    if (active && this.playing) {
      const current = wrap(
        audioNow - this.origin,
        this.duration
      );

      const drift = wrap(
        directorSeconds -
          current +
          this.duration * 0.5,
        this.duration
      ) - this.duration * 0.5;

      this.stats.maximumDrift = Math.max(
        this.stats.maximumDrift,
        Math.abs(drift)
      );

      const movedBackward =
        this._lastDirectorTime !== null &&
        directorSeconds <
          this._lastDirectorTime - 0.31 &&
        directorLoop === this._lastDirectorLoop;

      const audioGap = this._lastNow !== null &&
        audioNow - this._lastNow > 0.391;

      if (
        movedBackward ||
        audioGap ||
        (
          Math.abs(drift) > 0.091 &&
          audioNow - this._lastSynchronization > 0.31
        )
      ) {
        this.synchronize(directorSeconds);
      } else if (
        Math.abs(drift) > 0.021 &&
        this._lastNow !== null
      ) {
        const elapsed = clamp(
          audioNow - this._lastNow,
          0,
          0.071
        );

        const correction = clamp(
          drift * elapsed * 0.37,
          -0.0017,
          0.0017
        );

        this.origin -= correction;
      }

      this._lastDirectorTime = directorSeconds;
      this._lastDirectorLoop = directorLoop;
    } else {
      this._lastDirectorTime = null;
      this._lastDirectorLoop = -1;
    }

    if (this.scheduledUntil < audioNow - 0.071) {
      this.scheduledUntil = audioNow;
    }

    const end = this._pendingArrangement
      ? Math.min(
        audioNow + this.lookAhead,
        this._pendingArrangement.time
      )
      : audioNow + this.lookAhead;

    this.scheduleWindow(
      Math.max(
        audioNow - 0.013,
        this.scheduledUntil
      ),
      end
    );

    this.position = wrap(
      Math.max(0, audioNow - this.origin),
      this.duration
    );

    this._lastMode = mode;
    this._lastZone = zoneId;

    this._lastNow = audioNow;

    this.lastFrameTime = now;
  }

  pause() {
    if (!this.playing || this.paused) {
      return false;
    }

    this._resumeOffset = wrap(
      this.synth.time - this.origin,
      this.duration
    );

    this.position = this._resumeOffset;

    this.paused = true;

    this.synth.stopScheduled(
      this.synth.time,
      'music'
    );

    this.synth.releaseVoices(
      'music',
      0.031
    );

    this._scheduledKeys.clear();

    return true;
  }

  resume() {
    if (!this.paused) return false;

    this.paused = false;

    return this.start(
      this.arrangement,
      this._resumeOffset
    );
  }

  stop() {
    this.synth.stopScheduled(
      this.synth.time,
      'music'
    );

    this.synth.releaseVoices(
      'music',
      0.039
    );

    this.playing = false;
    this.paused = false;

    this._pendingArrangement = null;

    this._scheduledKeys.clear();

    this._lastNow = null;

    this.position = 0;
    this.offset = 0;

    this.scheduledUntil = this.synth.time;

    this._generation++;

    return this;
  }

  reset() {
    this.stop();

    this._configureArrangement(DIRECTOR_SCORE);

    this._lastMode = null;
    this._lastZone = null;

    this._lastDirectorTime = null;
    this._lastDirectorLoop = -1;

    this._lastSynchronization = -Infinity;

    this._resumeOffset = 0;

    this._barCache.clear();
    this._scheduledKeys.clear();

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }

    return this;
  }

  get currentPosition() {
    return musicPosition(
      this.position,
      this.arrangement
    );
  }

  get currentBar() {
    return this.currentPosition.bar;
  }

  get currentBeat() {
    return this.currentPosition.beatInBar;
  }
}

export const MUSIC_TIMING = Object.freeze({
  tempo: TEMPO,
  ppq: PPQ,

  beatsPerBar: BEATS_PER_BAR,

  barTicks: BAR_TICKS,

  barSeconds: BAR_SECONDS,

  tickSeconds: TICK_SECONDS,

  directorBars: 42,

  directorDuration: 42 * BAR_SECONDS,

  lookAhead: LOOK_AHEAD,

  tonic: SCALE.tonic ?? 'E'
});