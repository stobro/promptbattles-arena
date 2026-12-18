// HOME BY SIX — the score and its sequencer.
//
// "Second Shift": a fast heroic theme in D minor with a rising brass melody over a driving
// sixteenth-note bass. Everything is original pattern data; nothing quotes an existing tune.
//
// Data format (sixteen steps to the bar):
//   DRUMS   k / s / h / t / c strings: 'x' hit, 'X' accent, 'g' ghost, 'o' open hat,
//           toms 'h' 'm' 'l', clock 'T' tick and 't' tock, '.' rest.
//   BASS    'r' root, 'o' octave, 'f' fifth, 't' third, 'u' octave below, '-' ties the note on.
//   ARPS    digits pick a chord tone (0 root, 1 third, 2 fifth, 3 octave, 4, 5 above), '.' rest.
//   PHRASES one string per bar of 'NOTE.LENGTH' tokens (length in steps, '-' is a rest),
//           for example 'D4.3 D4.3 F4.2'. Notes may ring across the bar line.
//   TRACKS  {bpm, key, transpose, loopFrom, sections: [{name, chords (one per bar), drums, fill,
//           bass, arp, pad, lead, voice, dbl, crash, riserAt}]}. drums / bass / arp may be one
//           key or one key per bar; `fill` replaces the drums of the section's last bar.
//
// The sequencer is a look-ahead scheduler: update() is called every frame and queues the steps
// of the next 140 ms on the audio clock. While the audio context is still suspended it keeps
// counting on the wall clock, silently, so beatPhase and bar always run.

import { clamp01 } from '../core/engine.js';

const LOOKAHEAD = 0.14;
const TOM = { h: 50, m: 45, l: 41 };
const BASS_OFF = { r: 0, o: 12, f: 7, s: 10, u: -12 };
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// ------------------------------------------------------------------ pattern libraries
const DRUMS = {
  none:     {},
  title:    { k: 'x.........x.....', h: 'x...x...x...x...', t: '............l.l.' },
  tick:     { k: 'x...............', c: 'T...t...T...t...' },
  tickB:    { k: 'x.....x.x.......', h: '..x...x...x...x.', c: 'T...t...T...t...' },
  build:    { k: 'x...x...x...x...', s: 'g...g...g.g.xxXX', t: '............mmll', c: 'T...t...T...t...' },
  roll:     { k: 'x...x...x...x...', s: 'gxgxgxgxxxxxXXXX' },
  drive:    { k: 'X.....x.x.....x.', s: '....X.......X...', h: 'x.x.x.x.x.x.x.x.' },
  driveB:   { k: 'X..x..x.x..x..x.', s: '....X.......X..g', h: 'x.xxx.xxx.xxx.xo' },
  fill:     { k: 'X.....x.x...x...', s: '....X.....x.xxxx', h: 'x.x.x.x.x.......', t: '..........h.hmml' },
  sync:     { k: 'X..x....x.x..x..', s: '....X..g....X.g.', h: 'x.x.o.x.x.x.o.x.' },
  syncFill: { k: 'X..x....x..x..x.', s: '....X.....XX.XXX', h: 'x.x.o.x.........', t: '........h.m.l.ll' },
  double:   { k: 'X.xxX.xxX.xxX.xx', s: '....X.......X...', h: 'x.x.x.x.x.x.x.x.' },
  doubleB:  { k: 'XxxxXxxxXxxxXxxx', s: '....X.......X...', h: 'o...o...o...o...' },
  boss:     { k: 'X.....x.x.x.....', s: '........X.......', h: 'x.x.x.x.x.x.x.x.', t: '..............l.' },
  bossB:    { k: 'X..x..x.X..x..xx', s: '....X.......X...', h: 'xxxxxxxxxxxxxxxx' },
  home:     { c: 'T...t...T...t...' }
};

const BASS = {
  pedal:  'r---------------',
  pulse:  'r.r.r.r.r.r.r.r.',
  heart:  'r.......r.r.....',
  drive:  'rrorrrorrrorrfro',
  gallop: 'r.rrr.rrr.rro.rf',
  sync:   'r..r..o.r..r.fo.',
  relent: 'rrrrorrrrrrrorof',
  boss:   'r.rr.rr.r.rro.f.',
  bossB:  'rrorrfrorrorfoor',
  home:   'r-------f-------'
};

const ARPS = {
  up:      '0123012301230123',
  updown:  '0123432101234321',
  sparkle: '0...2...3...2...',
  high:    '3.4.5.4.3.4.5.4.',
  sync:    '0.23.1.30.23.1.3',
  home:    '0.2.3.2.4.2.3.2.'
};

const PHRASES = {
  // the main theme: it climbs, like the man
  themeA: [
    'D4.3 D4.3 F4.2 A4.3 G4.3 F4.2',
    'A4.6 -.2 D4.2 F4.2 A4.2 D5.2',
    'D5.3 C5.3 Bb4.2 F4.4 Bb4.2 D5.2',
    'E5.6 D5.2 C5.2 G4.2 C5.4',
    'D4.3 D4.3 F4.2 A4.3 G4.3 A4.2',
    'C5.6 -.2 F4.2 A4.2 C5.2 F5.2',
    'G5.3 F5.3 D5.2 Bb4.4 D5.2 G5.2',
    'A5.8 -.2 A4.2 C#5.2 E5.2'
  ],
  themeB: [
    'F5.4 D5.2 Bb4.2 D5.4 F5.2 D5.2',
    'G5.4 E5.2 C5.2 E5.4 G5.2 E5.2',
    'A5.6 G5.2 F5.2 E5.2 D5.4',
    '-.2 D5.2 E5.2 F5.2 E5.2 D5.2 A4.4',
    'Bb4.3 D5.3 F5.2 Bb5.6 A5.2',
    'G5.3 E5.3 C5.2 G5.6 A5.2',
    'A5.3 G5.3 E5.2 C#5.3 E5.3 A5.2',
    'C#6.4 A5.4 E5.2 A5.2 C#6.2 E6.2'
  ],
  // stage 2: the same man, off the beat
  stacks: [
    '-.2 A4.2 D5.3 A4.1 -.2 F5.3 E5.3',
    '-.2 G4.2 C5.3 G4.1 -.2 E5.3 D5.3',
    '-.2 F4.2 Bb4.3 F4.1 -.2 D5.3 F5.3',
    'E5.3 C#5.3 A4.2 E5.3 A5.5',
    '-.2 A4.2 D5.3 A4.1 -.2 F5.3 A5.3',
    '-.2 G4.2 C5.3 G4.1 -.2 E5.3 G5.3',
    'Bb5.3 A5.3 G5.2 D5.3 G5.3 Bb5.2',
    'A5.6 E5.2 C#5.2 E5.2 A5.4'
  ],
  boss: [
    'D4.6 F4.2 E4.2 D4.2 A3.4',
    'D4.6 F4.2 G4.2 A4.2 D5.4',
    'Eb5.6 D5.2 Bb4.2 G4.2 Bb4.4',
    'Eb5.3 D5.3 Bb4.2 Eb5.3 G5.5',
    'A5.6 F5.2 E5.2 D5.2 A4.4',
    'D5.3 F5.3 A5.2 D6.8',
    'C6.4 A5.4 F5.4 A5.2 C6.2',
    'C#6.6 A5.2 E5.2 A5.2 C#6.2 E6.2'
  ],
  title: [
    'D4.8 F4.4 A4.4',
    'D5.12 A4.4',
    'Bb4.8 D5.4 F5.4',
    'E5.12 -.4'
  ],
  pickup: [
    '-.16',
    '-.16',
    'D4.8 A4.8',
    'A4.8 A4.2 C#5.2 E5.2 A5.2'
  ],
  // the theme's first climb, in the major, on a music box
  home: [
    'C5.2 F5.2 A5.2 C6.4 A5.2 F5.4',
    'D5.4 F5.4 Bb5.4 A5.4',
    'A5.6 G5.2 F5.4 C5.4',
    'E5.4 G5.4 C6.8'
  ]
};

const CH_A = ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'F', 'Gm', 'A'];
const CH_B = ['Bb', 'C', 'Dm', 'Dm', 'Bb', 'C', 'A', 'A'];
const CH_C = ['Dm', 'C', 'Bb', 'A', 'Dm', 'C', 'Gm', 'A'];

// ------------------------------------------------------------------ the tracks
export const TRACKS = {
  // held and expectant: the theme at half speed over a pedal
  title: {
    bpm: 168, key: 'D minor', transpose: 0, loopFrom: 0,
    sections: [
      { name: 'held', chords: ['Dm', 'Dm', 'Bb', 'C'], drums: 'title', bass: 'pedal', arp: 'sparkle', pad: 0.9, lead: PHRASES.title, voice: 'brass', leadVel: 0.8 }
    ]
  },
  // 4:47 PM: a clock, a heartbeat, then the build
  intro: {
    bpm: 168, key: 'D minor', transpose: 0, loopFrom: 1,
    sections: [
      { name: 'clock', chords: ['Dm', 'Dm', 'Dm', 'A'], drums: ['tick', 'tick', 'tickB', 'build'], bass: 'heart', arp: [null, null, 'sparkle', 'sparkle'], pad: 0.6, lead: PHRASES.pickup, voice: 'brass', leadVel: 0.8, riserAt: 3 },
      { name: 'hold', chords: ['A'], drums: 'roll', bass: 'pulse', arp: 'high', pad: 0.6, lead: null, riserAt: 0 }
    ]
  },
  stage1: {
    bpm: 168, key: 'D minor', transpose: 0, loopFrom: 0,
    sections: [
      { name: 'A', chords: CH_A, drums: 'drive', fill: 'fill', bass: 'drive', arp: 'up', pad: 0.5, lead: PHRASES.themeA, voice: 'brass', crash: true },
      { name: 'B', chords: CH_B, drums: 'driveB', fill: 'fill', bass: 'gallop', arp: 'updown', pad: 0.5, lead: PHRASES.themeB, voice: 'brass', dbl: true, crash: true }
    ]
  },
  // a half step up, syncopated
  stage2: {
    bpm: 168, key: 'E flat minor', transpose: 1, loopFrom: 0,
    sections: [
      { name: 'C', chords: CH_C, drums: 'sync', fill: 'syncFill', bass: 'sync', arp: 'sync', pad: 0.5, lead: PHRASES.stacks, voice: 'lead', crash: true },
      { name: 'A', chords: CH_A, drums: 'sync', fill: 'syncFill', bass: 'drive', arp: 'up', pad: 0.5, lead: PHRASES.themeA, voice: 'brass', dbl: true, crash: true }
    ]
  },
  // relentless: double kick, the high strain first
  stage3: {
    bpm: 176, key: 'D minor', transpose: 0, loopFrom: 0,
    sections: [
      { name: 'B', chords: CH_B, drums: 'double', fill: 'doubleB', bass: 'relent', arp: 'updown', pad: 0.5, lead: PHRASES.themeB, voice: 'brass', dbl: true, crash: true },
      { name: 'A', chords: CH_A, drums: 'double', fill: 'fill', bass: 'relent', arp: 'up', pad: 0.5, lead: PHRASES.themeA, voice: 'lead', dbl: true, crash: true }
    ]
  },
  // The Closer: heavy, with a flat second
  boss: {
    bpm: 160, key: 'D phrygian', transpose: 0, loopFrom: 0,
    sections: [
      {
        name: 'closer', chords: ['Dm', 'Dm', 'Eb', 'Eb', 'Dm', 'Dm', 'F', 'A'],
        drums: ['boss', 'boss', 'boss', 'bossB', 'bossB', 'bossB', 'bossB', 'syncFill'],
        bass: ['boss', 'boss', 'boss', 'boss', 'bossB', 'bossB', 'bossB', 'bossB'],
        arp: 'sync', pad: 0.7, lead: PHRASES.boss, voice: 'brass', dbl: true, crash: true
      }
    ]
  },
  // home: slow, warm, F major, and the kitchen clock
  ending: {
    bpm: 92, key: 'F major', transpose: 0, loopFrom: 0,
    sections: [
      { name: 'home', chords: ['F', 'Bb', 'F', 'C'], drums: 'home', bass: 'home', arp: 'home', pad: 0.9, lead: PHRASES.home, voice: 'bell' }
    ]
  }
};

// ------------------------------------------------------------------ parsing
function noteToMidi(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) return null;
  return 12 * (parseInt(m[3], 10) + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

function parseChord(name) {
  const m = /^([A-G])([#b]?)(m|sus|5)?$/.exec(name) || ['', 'D', '', 'm'];
  const pc = (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  const third = m[3] === 'm' ? 3 : m[3] === 'sus' ? 5 : m[3] === '5' ? 7 : 4;
  return { pc, third };
}

// Bars of tokens -> [{step, midi, len}], steps counted from the start of the phrase.
function parsePhrase(bars) {
  const out = [];
  let step = 0;
  const tokens = bars.join(' ').split(/\s+/);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const dot = tok.lastIndexOf('.');
    const len = dot >= 0 ? parseInt(tok.slice(dot + 1), 10) || 1 : 1;
    const name = dot >= 0 ? tok.slice(0, dot) : tok;
    if (name !== '-') {
      const midi = noteToMidi(name);
      if (midi !== null) out.push({ step, midi, len });
    }
    step += len;
  }
  return out;
}

function pick(v, i) {
  return Array.isArray(v) ? v[i % v.length] : v;
}

function compileTrack(tr) {
  const tp = tr.transpose || 0;
  const bars = [];
  const starts = [];
  for (let si = 0; si < tr.sections.length; si++) {
    const sec = tr.sections[si];
    const start = bars.length;
    starts.push(start);
    const n = sec.chords.length;
    for (let b = 0; b < n; b++) {
      const ch = parseChord(sec.chords[b]);
      const pc = (ch.pc + tp + 120) % 12;
      let bassRoot = 36 + pc;
      if (bassRoot > 45) bassRoot -= 12;
      let padRoot = 48 + pc;
      if (padRoot > 56) padRoot -= 12;
      let arpRoot = 60 + pc;
      if (arpRoot > 67) arpRoot -= 12;
      const drumKey = b === n - 1 && sec.fill ? sec.fill : pick(sec.drums, b);
      bars.push({
        section: sec.name,
        chord: sec.chords[b],
        first: b === 0,
        drums: DRUMS[drumKey] || DRUMS.none,
        bass: BASS[pick(sec.bass, b)] || null,
        arp: ARPS[pick(sec.arp, b)] || null,
        pad: sec.pad || 0,
        bassRoot,
        third: ch.third,
        padTones: [padRoot, padRoot + 7, padRoot + 12, padRoot + 12 + ch.third],
        arpTones: [arpRoot, arpRoot + ch.third, arpRoot + 7, arpRoot + 12, arpRoot + 12 + ch.third, arpRoot + 19],
        notes: new Array(16).fill(null),
        voice: sec.voice || 'brass',
        dbl: !!sec.dbl,
        leadVel: sec.leadVel || 1,
        crash: !!sec.crash && b === 0,
        riser: sec.riserAt === b
      });
    }
    if (sec.lead) {
      const notes = parsePhrase(sec.lead);
      for (let i = 0; i < notes.length; i++) {
        const nt = notes[i];
        const bi = Math.floor(nt.step / 16);
        if (bi >= n) continue;
        const bar = bars[start + bi];
        const s = nt.step % 16;
        if (!bar.notes[s]) bar.notes[s] = [];
        bar.notes[s].push({ midi: nt.midi + tp, len: nt.len });
      }
    }
  }
  return { bpm: tr.bpm, key: tr.key, bars, loopBar: starts[tr.loopFrom || 0] || 0 };
}

const at = (str, s) => (str ? str[s] || '.' : '.');

// ------------------------------------------------------------------ sequencer
export class Music {
  constructor(audioEngine) {
    this.audio = audioEngine;
    this.bpm = 168;
    this.bar = 0;
    this.beat = 0;
    this.beatPhase = 0;
    this.trackId = null;
    this.intensity = 0.7;

    this._compiled = {};
    for (const id of Object.keys(TRACKS)) this._compiled[id] = compileTrack(TRACKS[id]);

    this._cur = null;
    this._pending = null;
    this._deck = null;
    this._stingDeck = null;
    this._barIndex = 0;
    this._step = 0;
    this._stepDur = 60 / 168 / 4;
    this._nextTime = 0;
    this._anchor = 0;
    this._running = false;     // which clock the times above are on: audio (true) or wall (false)
  }

  _now() {
    const a = this.audio;
    return this._running && a && a.ctx ? a.ctx.currentTime : performance.now() / 1000;
  }

  // Starts a track. By default the change lands on the next beat of the playing track;
  // immediate: true cuts at once. fade is the fade-out of the old track's tails in seconds.
  play(trackId, opts = {}) {
    if (!this._compiled[trackId]) return;
    if (this._pending) {
      if (this._pending.id === trackId) return;
      if (this.trackId === trackId) {
        this._pending = null;
        return;
      }
    } else if (this.trackId === trackId) {
      return;
    }
    const fade = opts.fade !== undefined ? opts.fade : 0.3;
    const immediate = !!opts.immediate || !this._cur;
    const now = this._now();
    let when = now + 0.03;
    if (!immediate) {
      const beatDur = this._stepDur * 4;
      when = this._anchor + Math.ceil((now + 0.03 - this._anchor) / beatDur) * beatDur;
    }
    this._pending = { id: trackId, at: when, fade: immediate ? Math.min(fade, 0.08) : fade };
  }

  stop(fadeSec = 0.5) {
    const a = this.audio;
    if (this._deck && a && a.ready) a.fadeDeck(this._deck, a.now(), fadeSec);
    this._deck = null;
    this._cur = null;
    this._pending = null;
    this.trackId = null;
  }

  // 0 = sparse, 1 = everything: drum weight, arpeggio level and the doubled lead.
  setIntensity(v) {
    this.intensity = clamp01(v || 0);
  }

  // Call once per frame.
  update() {
    const a = this.audio;
    const running = !!(a && a.ready);
    const wall = performance.now() / 1000;
    const ctxNow = a && a.ctx ? a.ctx.currentTime : 0;
    const now = running ? ctxNow : wall;
    if (running !== this._running) {
      // the audio clock started or stopped: carry every scheduled time over to the other clock
      const delta = now - (this._running ? ctxNow : wall);
      this._nextTime += delta;
      this._anchor += delta;
      if (this._pending) this._pending.at += delta;
      this._running = running;
    }

    if (this._pending && now >= this._pending.at - LOOKAHEAD) this._startPending(running);
    if (!this._cur) return;

    if (this._nextTime < now - 0.3) {
      // the tab was hidden: skip ahead without sound
      while (this._nextTime < now) this._advance();
    }
    while (this._nextTime < now + LOOKAHEAD) {
      if (running) this._scheduleStep(this._nextTime);
      this._advance();
    }

    const pos = (now - this._anchor) / this._stepDur;
    if (pos >= 0) {
      const beats = pos / 4;
      this.beat = Math.floor(beats);
      this.beatPhase = beats - this.beat;
      this.bar = Math.floor(pos / 16);
    }
  }

  _startPending(running) {
    const p = this._pending;
    const a = this.audio;
    this._pending = null;
    if (running) {
      if (this._deck) a.fadeDeck(this._deck, p.at, p.fade);
      this._deck = a.makeDeck();
    } else {
      this._deck = null;
    }
    const tr = this._compiled[p.id];
    this._cur = tr;
    this.trackId = p.id;
    this.bpm = tr.bpm;
    this._stepDur = 60 / tr.bpm / 4;
    this._barIndex = 0;
    this._step = 0;
    this._nextTime = p.at;
    this._anchor = p.at;
    this.bar = 0;
    this.beat = 0;    this.beatPhase = 0;
  }

  _advance() {
    this._nextTime += this._stepDur;
    this._step++;
    if (this._step >= 16) {
      this._step = 0;
      this._barIndex++;
      if (this._barIndex >= this._cur.bars.length) this._barIndex = this._cur.loopBar;
    }
  }

  _scheduleStep(time) {
    const a = this.audio;
    if (!this._deck) this._deck = a.makeDeck();
    if (!this._deck) return;
    const prev = a.routeTo(this._deck);
    try {
      this._playStep(time);
    } finally {
      a.routeTo(prev);
    }
  }

  _playStep(time) {
    const v = this.audio.voice;
    const bar = this._cur.bars[this._barIndex];
    const s = this._step;
    const sd = this._stepDur;
    const I = this.intensity;
    const dv = 0.72 + 0.28 * I;
    const d = bar.drums;
    const onBeat = (s & 3) === 0;
    let c;

    // drums
    c = at(d.k, s);
    if (c !== '.') v.kick(time, (c === 'X' ? 1 : 0.72) * dv);
    c = at(d.s, s);
    if (c !== '.') v.snare(time, (c === 'X' ? 1 : c === 'g' ? 0.3 : 0.7) * dv);
    c = at(d.h, s);
    if (c !== '.') v.hat(time, (onBeat ? 1 : 0.62 + Math.random() * 0.12) * (0.6 + 0.4 * I), c === 'o');
    c = at(d.t, s);
    if (c !== '.') v.tom(time, TOM[c] || 45, 0.9 * dv);
    c = at(d.c, s);
    if (c !== '.') v.tick(time, 0.8, c === 't');
    if (s === 0 && bar.crash) v.crash(time, 0.5 + 0.3 * I);
    if (s === 0 && bar.riser) v.riser(time, sd * 16);

    // bass
    c = at(bar.bass, s);
    if (c !== '.' && c !== '-') {
      let len = 1;
      while (s + len < 16 && bar.bass[s + len] === '-') len++;
      const midi = bar.bassRoot + (c === 't' ? bar.third : BASS_OFF[c] || 0);
      v.bass(time, midi, sd * (len > 1 ? len * 0.96 : 0.82), (onBeat ? 1 : 0.8) * (0.8 + 0.2 * I));
    }

    // arpeggio
    c = at(bar.arp, s);
    if (c !== '.' && I > 0.15) {
      const tone = bar.arpTones[+c];
      if (tone !== undefined) v.arp(time, tone, sd * 0.9, (0.5 + 0.5 * I) * (s & 1 ? 0.75 : 1));
    }

    // pad
    if (s === 0 && bar.pad > 0) v.pad(time, bar.padTones, sd * 16 * 0.98, bar.pad);

    // melody
    const notes = bar.notes[s];
    if (notes) {
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const dur = sd * n.len * 0.94;
        const vel = (s === 0 ? 1 : 0.88) * bar.leadVel;
        if (bar.voice === 'bell') {
          v.bell(time, n.midi, vel);
        } else if (bar.voice === 'lead') {
          v.lead(time, n.midi, dur, vel, I > 0.6);
        } else {
          v.brass(time, n.midi, dur, vel);
        }
        if (bar.dbl && I > 0.5) v.lead(time, n.midi - 12, dur, vel * 0.45, false);
      }
    }
  }

  // One-shot fanfares on top of whatever is playing: 'clear', 'bossRise', 'victory', 'special'.
  sting(name) {
    const a = this.audio;
    if (!a || !a.ready) return;
    if (!this._stingDeck) this._stingDeck = a.makeDeck();
    if (!this._stingDeck) return;
    const v = a.voice;
    const t = a.now() + 0.02;
    const chord = (tt, midis, dur, vel) => {
      for (let i = 0; i < midis.length; i++) v.brass(tt, midis[i], dur, vel);
    };
    const prev = a.routeTo(this._stingDeck);
    try {
      switch (name) {
        case 'clear': {
          const q = 0.107;
          v.kick(t, 1);
          v.crash(t, 0.6);
          chord(t, [62, 66, 69], 0.09, 0.7);
          chord(t + q * 1.5, [62, 66, 69], 0.09, 0.7);
          v.kick(t + q * 3, 1);
          v.snare(t + q * 3, 0.9);
          chord(t + q * 3, [62, 69, 74, 78], 0.9, 0.75);
          v.bell(t + q * 3, 86, 0.8);
          a.duck(0.4, 0.9);
          break;
        }
        case 'bossRise': {
          v.impact(t);
          v.riser(t + 0.2, 2.3);
          v.pad(t, [38, 39, 45, 50], 2.8, 1.1);
          v.brass(t + 0.1, 38, 1.2, 0.9);
          v.brass(t + 1.3, 39, 1.3, 1);
          for (let i = 0; i < 8; i++) v.tom(t + 1.6 + i * 0.11, 45 - (i % 4) * 2, 0.6 + i * 0.05);
          v.impact(t + 2.55);
          v.crash(t + 2.55, 0.9);
          a.duck(0.45, 2.4);
          break;
        }
        case 'victory': {
          v.impact(t);
          v.crash(t, 0.9);
          v.brass(t, 69, 0.12, 0.9);
          v.brass(t + 0.13, 74, 0.12, 0.9);
          v.brass(t + 0.26, 78, 0.12, 0.95);
          v.brass(t + 0.39, 81, 1.5, 1);
          chord(t + 0.39, [50, 62, 66, 69], 1.5, 0.7);
          v.pad(t + 0.39, [50, 57, 62, 66], 2.0, 1);
          v.kick(t + 0.39, 1);
          v.snare(t + 0.39, 1);
          v.bell(t + 0.39, 86, 0.9);
          v.bell(t + 0.6, 90, 0.7);
          v.bell(t + 0.8, 93, 0.7);
          a.duck(0.6, 1.8);
          break;
        }
        case 'special': {
          v.impact(t);
          v.bell(t, 86, 0.9);
          v.bell(t + 0.12, 93, 0.7);
          v.pad(t, [50, 57, 62, 67], 1.6, 0.9);
          v.riser(t + 0.9, 0.7);
          a.duck(0.35, 1.2);
          break;
        }
        default:
          break;
      }
    } catch (err) {
      console.warn('[music] sting "' + name + '" failed:', err);
    } finally {
      a.routeTo(prev);
    }
  }
}