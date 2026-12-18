// HOME BY SIX — Web Audio engine: master chain, the synth voices of the score and every sound effect.
// No audio files: everything is oscillators and filtered noise.
//
// Signal path:
//   music voices -> deck {dry, wet} -> musicBus -> duck -> low-pass (slow motion) -> master
//   sfx                             -> sfxBus  ->          low-pass (slow motion) -> master
//   wet sends -> generated reverb -> master -> compressor -> output (mute) -> speakers
//
// Rules for callers:
//   * `ready` is true only while the context is running. Before the first key or pointer press most
//     browsers keep it suspended; every voice and effect is then a silent no-op, so nothing piles up.
//   * voice.*(t, ...) take a context time (seconds, see now()) and are used by src/audio/music.js.
//   * sfx.*() play at once. The same effect is never started twice within a few milliseconds
//     (see GAPS), so an event that reaches the engine both through the bus and through a direct
//     call still sounds once. Unknown effect names are silent no-ops.
//   * bind(bus) plays the sounds of these events; gameplay code only needs to emit them:
//       shot        {x, owner: 'player'|'enemy', kind, power}
//       enemyHit    {x, result: 'hit'|'blocked', heavy}
//       playerHurt  {shield}                       (shield: the drawing absorbed the hit)
//       pickup      {type}
//       nearMiss    {x}
//       callStart   {id}          callEnd {id, success}
//       special     {}            (back crack now, the boom after CFG.special.windup)
//       stageClear  {}
//       bossSpawn   {}            bossPhase {phase}          bossDead {}
//       footstep    {side}        land {speed | hard}
//       combo       {tier, up, broken}
//     Explosions play their own sound (src/fx/explosions.js), so 'explosion' is not bound here.
//   * listenerX is the world x of the camera; panFor(x) turns a world x into a stereo position.

import { CFG } from '../data/config.js';
import { clamp, clamp01 } from '../core/engine.js';

const NOOP = () => {};
const rnd = (a, b) => a + Math.random() * (b - a);
const jit = (amt = 0.05) => 1 + (Math.random() * 2 - 1) * amt;
const fq = (f) => (f < 20 ? 20 : f > 18000 ? 18000 : f);

export function mtof(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Minimum seconds between two starts of the same effect.
const DEFAULT_GAP = 0.028;
const GAPS = {
  shot: 0.035, enemyShot: 0.03, hit: 0.03, explode: 0.045, megaBoom: 1.0, distantBoom: 0.12,
  step: 0.07, ladder: 0.07, land: 0.08, knee: 0.1, hurt: 0.15, ricochet: 0.07, casing: 0.06,
  pickup: 0.05, phoneRing: 0.5, phoneBlip: 0.1, backCrack: 0.4, specialBoom: 0.6, specialReady: 0.5,
  punchClock: 0.3, carDoor: 0.3, bossRoar: 1.2, bossStomp: 0.12, bossStamp: 0.15, bossHit: 0.04,
  bossCharge: 0.2, bossLaser: 0.3, bossPhase: 0.8, bossDie: 1.5, shieldBlock: 0.05, shieldBreak: 0.2,
  nearMiss: 0.12, combo: 0.08, comboBreak: 0.3, stageClear: 0.8, whoosh: 0.1, steam: 0.2,
  telegraph: 0.1, hop: 0.06, split: 0.05, tankHiss: 0.15, paper: 0.08, debris: 0.15, gameOver: 1.0
};

// Attack, optional hold, exponential decay to silence at t + dur. Returns the end time.
function shape(param, t, peak, attack, hold, dur) {
  const p = Math.max(0.0002, peak);
  const a = Math.max(0.0005, attack);
  const end = t + Math.max(dur, a + hold + 0.01);
  param.setValueAtTime(0.0001, t);
  param.linearRampToValueAtTime(p, t + a);
  if (hold > 0) param.setValueAtTime(p, t + a + hold);
  param.exponentialRampToValueAtTime(0.0001, end);
  return end;
}

function sideOf(side) {
  if (side === 'l' || side === 'L' || side === 'left') return -1;
  if (side === 'r' || side === 'R' || side === 'right') return 1;
  if (typeof side === 'number') return side > 0 ? 1 : -1;
  return Math.random() < 0.5 ? -1 : 1;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.listenerX = 0;
    this.muted = false;
    this._last = Object.create(null);
    this._warned = Object.create(null);
    this._bound = false;
    this._slow = 0;
    this._route = null;
    this._mainDeck = null;

    const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (AC) {
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
        this._build();
      } catch (err) {
        console.warn('[audio] Web Audio is unavailable:', err);
        this.ctx = null;
      }
    }
    this.voice = this._makeVoices();
    this.sfx = this._makeSfx();
    this.resume();
  }

  // ---------------------------------------------------------------- state
  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  // Call inside a user gesture (Input.attachAudio does). Harmless at any other time.
  resume() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
    try {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(NOOP);
    } catch (err) {
      /* stays suspended until a gesture */
    }
  }

  suspend() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    try {
      const p = ctx.suspend();
      if (p && typeof p.catch === 'function') p.catch(NOOP);
    } catch (err) {
      /* ignore */
    }
  }

  now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  panFor(worldX) {
    if (typeof worldX !== 'number') return 0;
    return clamp((worldX - this.listenerX) / 14, -1, 1) * 0.7;
  }

  // Lowers the music by `amount` (0..1) for `sec` seconds, then lets it come back.
  duck(amount = 0.5, sec = 0.5) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const g = this._duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - clamp01(amount), t, 0.015);
    g.setTargetAtTime(1, t + Math.max(0.02, sec), 0.2);
  }

  // 0 = normal, 1 = deep slow motion: sweeps a low-pass over music and effects.
  setSlowmo(v) {
    v = clamp01(v || 0);
    if (!this.ctx || v === this._slow) return;
    if (Math.abs(v - this._slow) < 0.01 && v !== 0 && v !== 1) return;
    this._slow = v;
    const t = this.ctx.currentTime;
    this._musicLP.frequency.setTargetAtTime(18000 * Math.pow(420 / 18000, v), t, 0.05);
    this._sfxLP.frequency.setTargetAtTime(18000 * Math.pow(1500 / 18000, v), t, 0.05);
  }

  setMuted(b) {
    this.muted = !!b;
    if (!this.ctx) return;
    this._out.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.02);
  }

  setVolumes(v = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (typeof v.master === 'number') this.master.gain.setTargetAtTime(clamp01(v.master), t, 0.03);
    if (typeof v.sfx === 'number') this.sfxBus.gain.setTargetAtTime(clamp01(v.sfx), t, 0.03);
    if (typeof v.music === 'number') {
      this.musicBus.gain.setTargetAtTime(clamp01(v.music), t, 0.03);
      this._musicVerb.gain.setTargetAtTime(clamp01(v.music) * 0.5, t, 0.03);
    }
  }

  // ---------------------------------------------------------------- graph
  _build() {
    const ctx = this.ctx;
    const V = CFG.audio;

    this._out = ctx.createGain();
    this._out.connect(ctx.destination);

    this._comp = ctx.createDynamicsCompressor();
    this._comp.threshold.value = -16;
    this._comp.knee.value = 14;
    this._comp.ratio.value = 5;
    this._comp.attack.value = 0.004;
    this._comp.release.value = 0.2;
    this._comp.connect(this._out);

    this.master = ctx.createGain();
    this.master.gain.value = V.master;
    this.master.connect(this._comp);

    // music
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = V.music;
    this._duck = ctx.createGain();
    this._musicLP = ctx.createBiquadFilter();
    this._musicLP.type = 'lowpass';
    this._musicLP.frequency.value = 18000;
    this._musicLP.Q.value = 0.6;
    this.musicBus.connect(this._duck);
    this._duck.connect(this._musicLP);
    this._musicLP.connect(this.master);

    // effects
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = V.sfx;
    this._sfxLP = ctx.createBiquadFilter();
    this._sfxLP.type = 'lowpass';
    this._sfxLP.frequency.value = 18000;
    this._sfxLP.Q.value = 0.6;
    this.sfxBus.connect(this._sfxLP);
    this._sfxLP.connect(this.master);

    // reverb
    this._verb = ctx.createConvolver();
    this._verb.buffer = this._impulse(2.2, 2.8);
    this._verbRet = ctx.createGain();
    this._verbRet.gain.value = 0.8;
    this._verb.connect(this._verbRet);
    this._verbRet.connect(this.master);
    this._musicVerb = ctx.createGain();
    this._musicVerb.gain.value = V.music * 0.5;
    this._musicVerb.connect(this._verb);
    this._sfxVerb = ctx.createGain();
    this._sfxVerb.gain.value = V.sfx * 0.45;
    this._sfxVerb.connect(this._verb);

    // two seconds of white noise, looped from random offsets
    const len = Math.floor(ctx.sampleRate * 2);
    this._noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this._noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this._mainDeck = this.makeDeck();
    this._route = this._mainDeck;
  }

  _impulse(sec, decay) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * sec);
    const buf = ctx.createBuffer(2, len, rate);
    const fadeIn = rate * 0.004;
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const k = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - k, decay) * (i < fadeIn ? i / fadeIn : 1);
      }
    }
    return buf;
  }

  // ---------------------------------------------------------------- music decks
  // A deck is where the music voices play into. The sequencer gives every track its own deck, so
  // that the tails of the old track can fade while the new one starts at full level.
  makeDeck() {
    const ctx = this.ctx;
    if (!ctx) return null;
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    dry.connect(this.musicBus);
    wet.connect(this._musicVerb);
    return { dry, wet };
  }

  fadeDeck(deck, atTime, fadeSec = 0.3) {
    const ctx = this.ctx;
    if (!deck || !ctx) return;
    const t = Math.max(atTime || 0, ctx.currentTime);
    const f = Math.max(0.01, fadeSec);
    for (const g of [deck.dry, deck.wet]) {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(1, t);
      g.gain.linearRampToValueAtTime(0, t + f);
    }
    setTimeout(() => {
      try {
        deck.dry.disconnect();
        deck.wet.disconnect();
      } catch (err) {
        /* already gone */
      }
    }, (t - ctx.currentTime + f + 3) * 1000);
  }

  // Sets the deck the voices play into (null = the default deck). Returns the previous one.
  routeTo(deck) {
    const prev = this._route;
    this._route = deck || this._mainDeck;
    return prev;
  }

  // ---------------------------------------------------------------- building blocks
  _warn(name, err) {
    if (this._warned[name]) return;
    this._warned[name] = true;
    console.warn('[audio] "' + name + '" failed:', err);
  }

  _can(name) {
    if (!this.ready || this.muted) return false;
    const now = performance.now() / 1000;
    const gap = GAPS[name] !== undefined ? GAPS[name] : DEFAULT_GAP;
    const last = this._last[name];
    if (last !== undefined && now - last < gap) return false;
    this._last[name] = now;
    return true;
  }

  _noiseSrc() {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.loop = true;
    return src;
  }

  // One oscillator with an optional pitch glide.
  // o: {type, f0, f1, glide, t, dur, peak, attack, hold, detune}
  _tone(dest, o) {
    const ctx = this.ctx;
    const t = Math.max(o.t, ctx.currentTime);
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(fq(o.f0), t);
    if (o.f1 !== undefined && o.f1 !== o.f0) osc.frequency.exponentialRampToValueAtTime(fq(o.f1), t + (o.glide || o.dur));
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    const end = shape(g.gain, t, o.peak, o.attack !== undefined ? o.attack : 0.002, o.hold || 0, o.dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(end + 0.02);
    return end;
  }

  // A burst of filtered noise.
  // o: {t, dur, peak, attack, hold, type (filter), f0, f1, glide, q, rate}
  _noise(dest, o) {
    const ctx = this.ctx;
    const t = Math.max(o.t, ctx.currentTime);
    const src = this._noiseSrc();
    if (o.rate) src.playbackRate.value = o.rate;
    let node = src;
    if (o.type) {
      const f = ctx.createBiquadFilter();
      f.type = o.type;
      f.Q.value = o.q !== undefined ? o.q : 0.7;
      f.frequency.setValueAtTime(fq(o.f0), t);
      if (o.f1 !== undefined && o.f1 !== o.f0) f.frequency.exponentialRampToValueAtTime(fq(o.f1), t + (o.glide || o.dur));
      src.connect(f);
      node = f;
    }
    const g = ctx.createGain();
    const end = shape(g.gain, t, o.peak, o.attack !== undefined ? o.attack : 0.001, o.hold || 0, o.dur);
    node.connect(g);
    g.connect(dest);
    src.start(t, Math.random() * 1.5);
    src.stop(end + 0.02);
    return end;
  }

  // A sustained synth note into the current deck: oscillators -> filter -> ADSR.
  // o: {t, dur, peak, oscs: [{type, f, detune, gain}], attack, decay, sustain, release,
  //     filter: {type, q, f0, f1, t1, f2, t2}, vib: {rate, depth (cents), delay}, wet}
  _note(o) {
    const ctx = this.ctx;
    const r = this._route;
    const t = Math.max(o.t, ctx.currentTime);
    const a = o.attack !== undefined ? o.attack : 0.005;
    const rel = o.release !== undefined ? o.release : 0.06;
    const sus = o.sustain !== undefined ? o.sustain : 0.7;
    const dur = Math.max(o.dur, a + 0.015);
    const peak = Math.max(0.0002, o.peak);
    const stop = t + dur + rel * 3 + 0.02;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setTargetAtTime(peak * sus, t + a, o.decay || 0.09);
    g.gain.setTargetAtTime(0.0001, t + dur, rel / 2.5);

    let head = g;
    const fl = o.filter;
    if (fl) {
      const f = ctx.createBiquadFilter();
      f.type = fl.type || 'lowpass';
      f.Q.value = fl.q !== undefined ? fl.q : 1;
      const t1 = fl.t1 || 0.03;
      f.frequency.setValueAtTime(fq(fl.f0), t);
      f.frequency.exponentialRampToValueAtTime(fq(fl.f1), t + t1);
      if (fl.f2) f.frequency.setTargetAtTime(fq(fl.f2), t + t1, fl.t2 || 0.2);
      f.connect(g);
      head = f;
    }

    let vib = null;
    if (o.vib && dur > o.vib.delay + 0.08) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = o.vib.rate;
      vib = ctx.createGain();
      vib.gain.value = 0;
      vib.gain.setValueAtTime(0, t + o.vib.delay);
      vib.gain.linearRampToValueAtTime(o.vib.depth, t + o.vib.delay + 0.18);
      lfo.connect(vib);
      lfo.start(t);
      lfo.stop(stop);
    }

    for (let i = 0; i < o.oscs.length; i++) {
      const s = o.oscs[i];
      const osc = ctx.createOscillator();
      osc.type = s.type || 'sawtooth';
      osc.frequency.value = fq(s.f);
      if (s.detune) osc.detune.value = s.detune;
      if (vib) vib.connect(osc.detune);
      if (s.gain !== undefined && s.gain !== 1) {
        const og = ctx.createGain();
        og.gain.value = s.gain;
        osc.connect(og);
        og.connect(head);
      } else {
        osc.connect(head);
      }
      osc.start(t);
      osc.stop(stop);
    }

    g.connect(r.dry);
    if (o.wet > 0) {
      const w = ctx.createGain();
      w.gain.value = o.wet;
      g.connect(w);
      w.connect(r.wet);
    }
  }

  // The output of one sound effect: level -> pan -> sfx bus, with an optional reverb send.
  _sfxOut(pan, verb, level) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = level;
    let tail = g;
    if (pan && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      g.connect(p);
      tail = p;
    }
    tail.connect(this.sfxBus);
    if (verb > 0) {
      const s = ctx.createGain();
      s.gain.value = verb;
      tail.connect(s);
      s.connect(this._sfxVerb);
    }
    return g;
  }

  // Wraps a table of functions: silent while the context is not running, never throws,
  // unknown names are no-ops. With gated = true each name also obeys its minimum gap.
  _wrap(table, gated) {
    const A = this;
    const out = {};
    for (const name of Object.keys(table)) {
      const fn = table[name];
      out[name] = function () {
        if (gated ? !A._can(name) : !A.ready) return;
        try {
          fn.apply(null, arguments);
        } catch (err) {
          A._warn(name, err);
        }
      };
    }
    if (typeof Proxy !== 'function') return out;
    return new Proxy(out, { get: (t, p) => (p in t ? t[p] : NOOP) });
  }

  // ---------------------------------------------------------------- the instruments of the score
  _makeVoices() {
    const A = this;
    const T = (t) => Math.max(t, A.ctx.currentTime);

    return this._wrap({
      // layered kick: body, punch and click
      kick(t, vel = 1) {
        const d = A._route.dry;
        t = T(t);
        A._tone(d, { type: 'sine', f0: 165, f1: 46, glide: 0.085, t, dur: 0.24, peak: 0.95 * vel, attack: 0.001, hold: 0.025 });
        A._tone(d, { type: 'triangle', f0: 320, f1: 70, glide: 0.03, t, dur: 0.06, peak: 0.35 * vel, attack: 0.0005 });
        A._noise(d, { t, dur: 0.02, peak: 0.25 * vel, type: 'highpass', f0: 3000, attack: 0.0005 });
      },

      snare(t, vel = 1) {
        const r = A._route;
        t = T(t);
        A._noise(r.dry, { t, dur: 0.17, peak: 0.5 * vel, type: 'bandpass', f0: 2600, q: 0.6 });
        A._noise(r.dry, { t, dur: 0.08, peak: 0.3 * vel, type: 'highpass', f0: 6000 });
        A._tone(r.dry, { type: 'triangle', f0: 240, f1: 150, glide: 0.05, t, dur: 0.1, peak: 0.45 * vel, attack: 0.001 });
        A._noise(r.wet, { t, dur: 0.14, peak: 0.25 * vel, type: 'bandpass', f0: 2000, q: 0.5 });
      },

      hat(t, vel = 1, open = false) {
        t = T(t);
        A._noise(A._route.dry, {
          t, dur: open ? 0.24 : 0.045, peak: (open ? 0.2 : 0.16) * vel,
          type: 'highpass', f0: open ? 6500 : 8000, attack: 0.0005
        });
      },

      crash(t, vel = 1) {
        const r = A._route;
        t = T(t);
        A._noise(r.dry, { t, dur: 1.3, peak: 0.22 * vel, type: 'highpass', f0: 5200, attack: 0.002 });
        A._noise(r.wet, { t, dur: 0.9, peak: 0.15 * vel, type: 'bandpass', f0: 8000, q: 0.5 });
      },

      tom(t, midi = 45, vel = 1) {
        const r = A._route;
        const f = mtof(midi);
        t = T(t);
        A._tone(r.dry, { type: 'sine', f0: f * 1.7, f1: f, glide: 0.06, t, dur: 0.3, peak: 0.7 * vel, attack: 0.001, hold: 0.02 });
        A._noise(r.dry, { t, dur: 0.05, peak: 0.2 * vel, type: 'lowpass', f0: 1800 });
        A._tone(r.wet, { type: 'sine', f0: f * 1.4, f1: f, glide: 0.06, t, dur: 0.2, peak: 0.2 * vel });
      },

      // the clock on the wall
      tick(t, vel = 1, tock = false) {
        const r = A._route;
        t = T(t);
        A._tone(r.dry, { type: 'triangle', f0: tock ? 1450 : 1900, f1: tock ? 1200 : 1600, t, dur: 0.035, peak: 0.22 * vel, attack: 0.0005 });
        A._noise(r.dry, { t, dur: 0.012, peak: 0.18 * vel, type: 'highpass', f0: 5000, attack: 0.0005 });
        A._tone(r.wet, { type: 'triangle', f0: tock ? 1450 : 1900, t, dur: 0.03, peak: 0.08 * vel });
      },

      // saw and square over a sub, with a snapping filter
      bass(t, midi, dur = 0.1, vel = 1) {
        const f = mtof(midi);
        const top = Math.min(f * 9, 2600) * (0.6 + 0.4 * vel);
        A._note({
          t, dur, peak: 0.3 * vel, attack: 0.004, decay: 0.06, sustain: 0.75, release: 0.04,
          oscs: [{ type: 'sawtooth', f, gain: 0.8 }, { type: 'square', f, detune: 7, gain: 0.35 }],
          filter: { q: 3, f0: top, f1: Math.max(f * 2.2, 180), t1: Math.min(dur, 0.14) + 0.02 }
        });
        A._note({
          t, dur, peak: 0.34 * vel, attack: 0.004, sustain: 0.9, release: 0.04,
          oscs: [{ type: 'sine', f }]
        });
      },

      // bright detuned lead
      lead(t, midi, dur = 0.2, vel = 1, bright = false) {
        const f = mtof(midi);
        A._note({
          t, dur, peak: 0.2 * vel, attack: 0.006, decay: 0.1, sustain: 0.75, release: 0.06, wet: 0.25,
          oscs: [{ type: 'sawtooth', f, detune: -7 }, { type: 'sawtooth', f, detune: 7 }, { type: 'square', f, gain: 0.35 }],
          filter: { q: 1.2, f0: 900, f1: (bright ? 5200 : 3600) * (0.7 + 0.3 * vel), t1: 0.02, f2: 1800, t2: 0.25 },
          vib: { rate: 5.6, depth: 14, delay: 0.22 }
        });
      },

      // the brass of the main theme: three saws with a filter swell
      brass(t, midi, dur = 0.3, vel = 1) {
        const f = mtof(midi);
        A._note({
          t, dur, peak: 0.17 * vel, attack: 0.018, decay: 0.12, sustain: 0.82, release: 0.08, wet: 0.3,
          oscs: [
            { type: 'sawtooth', f, detune: -9 }, { type: 'sawtooth', f, detune: 9 },
            { type: 'sawtooth', f, gain: 0.8 }, { type: 'sawtooth', f: f / 2, gain: 0.25 }
          ],
          filter: { q: 0.9, f0: 500, f1: Math.min(f * 6, 4200) * (0.75 + 0.25 * vel), t1: 0.045, f2: Math.min(f * 3, 2600), t2: 0.3 },
          vib: { rate: 5.2, depth: 10, delay: 0.3 }
        });
      },

      // square pluck
      arp(t, midi, dur = 0.08, vel = 1) {
        const f = mtof(midi);
        A._note({
          t, dur, peak: 0.11 * vel, attack: 0.002, decay: 0.05, sustain: 0.15, release: 0.04, wet: 0.2,
          oscs: [{ type: 'square', f }, { type: 'square', f: f * 2.005, gain: 0.3 }],
          filter: { q: 1.5, f0: 3800, f1: 700, t1: 0.09 }
        });
      },

      // slow detuned chord
      pad(t, midis, dur = 1.4, vel = 1) {
        if (!midis || !midis.length) return;
        const oscs = [];
        for (let i = 0; i < midis.length; i++) {
          const f = mtof(midis[i]);
          oscs.push({ type: 'sawtooth', f, detune: -8, gain: 0.5 }, { type: 'sawtooth', f, detune: 8, gain: 0.5 });
        }
        A._note({
          t, dur, peak: 0.05 * vel, attack: Math.min(0.25, dur * 0.3), sustain: 1, release: 0.35, wet: 0.5,
          oscs,
          filter: { q: 0.5, f0: 500, f1: 1500, t1: dur * 0.4 }
        });
      },

      // FM bell
      bell(t, midi, vel = 1) {
        const ctx = A.ctx;
        const r = A._route;
        const f = mtof(midi);
        t = T(t);
        const car = ctx.createOscillator();
        car.frequency.value = f;
        const mod = ctx.createOscillator();
        mod.frequency.value = f * 3.51;
        const idx = ctx.createGain();
        idx.gain.setValueAtTime(f * 2.4, t);
        idx.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.7);
        mod.connect(idx);
        idx.connect(car.frequency);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(Math.max(0.0002, 0.16 * vel), t + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
        car.connect(g);
        g.connect(r.dry);
        const w = ctx.createGain();
        w.gain.value = 0.5;
        g.connect(w);
        w.connect(r.wet);
        car.start(t);
        mod.start(t);
        car.stop(t + 1.35);
        mod.stop(t + 1.35);
      },

      // rising noise and pitch into a downbeat
      riser(t, dur = 1.4) {
        const ctx = A.ctx;
        const r = A._route;
        t = T(t);
        const src = A._noiseSrc();
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 2.2;
        f.frequency.setValueAtTime(300, t);
        f.frequency.exponentialRampToValueAtTime(7500, t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.28, t + dur);
        g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.06);
        src.connect(f);
        f.connect(g);
        g.connect(r.dry);
        const w = ctx.createGain();
        w.gain.value = 0.4;
        g.connect(w);
        w.connect(r.wet);
        src.start(t, Math.random() * 1.5);
        src.stop(t + dur + 0.1);
        A._tone(r.dry, { type: 'sawtooth', f0: 110, f1: 880, glide: dur, t, dur: dur + 0.05, peak: 0.07, attack: dur * 0.9 });
      },

      // a cinematic low hit
      impact(t) {
        const r = A._route;
        t = T(t);
        A._tone(r.dry, { type: 'sine', f0: 95, f1: 28, glide: 0.5, t, dur: 1.4, peak: 0.9, attack: 0.002, hold: 0.05 });
        A._noise(r.dry, { t, dur: 0.9, peak: 0.5, type: 'lowpass', f0: 2500, f1: 120, q: 0.5 });
        A._noise(r.wet, { t, dur: 0.6, peak: 0.4, type: 'lowpass', f0: 1800, f1: 200 });
      }
    }, false);
  }

  // ---------------------------------------------------------------- sound effects
  _makeSfx() {
    const A = this;
    const tone = (d, o) => A._tone(d, o);
    const noise = (d, o) => A._noise(d, o);
    const out = (pan, verb, level) => A._sfxOut(pan || 0, verb || 0, level === undefined ? 1 : level);
    const now = () => A.ctx.currentTime + 0.003;
    const seq = (o, t, midis, type, peak, dur, gap) => {
      for (let i = 0; i < midis.length; i++) tone(o, { type, f0: mtof(midis[i]), t: t + i * gap, dur, peak, attack: 0.003 });
    };
    const ding = (o, t, level = 1) => {
      tone(o, { type: 'sine', f0: 2093, t, dur: 0.5, peak: 0.1 * level });
      tone(o, { type: 'sine', f0: 4186, t, dur: 0.25, peak: 0.04 * level });
    };

    return this._wrap({
      // ---- weapons
      // The service pistol: crack, zap body, thump and a short tail.
      shot(power = 1, pan = 0) {
        const t = now();
        const o = out(pan, 0.18, 0.9);
        const p = jit(0.04) * (power > 1.2 ? 0.86 : 1);
        noise(o, { t, dur: 0.05, peak: 0.55, type: 'highpass', f0: 2200, attack: 0.0005 });
        tone(o, { type: 'square', f0: 1500 * p, f1: 190 * p, glide: 0.06, t, dur: 0.09, peak: 0.22, attack: 0.0005 });
        tone(o, { type: 'sine', f0: 210 * p, f1: 62, glide: 0.07, t, dur: 0.12, peak: 0.5, attack: 0.001 });
        noise(o, { t: t + 0.01, dur: 0.2, peak: 0.12, type: 'bandpass', f0: 1100, f1: 500, q: 0.8 });
      },

      enemyShot(kind = 'dart', pan = 0) {
        const t = now();
        const o = out(pan, 0.12, 0.55);
        switch (kind) {
          case 'slug':
            tone(o, { type: 'square', f0: 340, f1: 110, glide: 0.08, t, dur: 0.12, peak: 0.3 });
            noise(o, { t, dur: 0.05, peak: 0.3, type: 'lowpass', f0: 1800 });
            break;
          case 'bomb':
            tone(o, { type: 'sine', f0: 260, f1: 620, glide: 0.1, t, dur: 0.16, peak: 0.35 });
            tone(o, { type: 'triangle', f0: 130, f1: 90, t, dur: 0.1, peak: 0.25 });
            break;
          case 'missile':
            noise(o, { t, dur: 0.4, peak: 0.3, type: 'bandpass', f0: 500, f1: 2600, q: 1.5, attack: 0.03 });
            tone(o, { type: 'sawtooth', f0: 180, f1: 520, t, dur: 0.3, peak: 0.12, attack: 0.02 });
            break;
          case 'burst':
            tone(o, { type: 'sawtooth', f0: 1100 * jit(), f1: 320, glide: 0.06, t, dur: 0.08, peak: 0.22 });
            noise(o, { t, dur: 0.03, peak: 0.2, type: 'highpass', f0: 3000 });
            break;
          case 'pen':
            tone(o, { type: 'sawtooth', f0: 2400, f1: 500, glide: 0.16, t, dur: 0.2, peak: 0.2 });
            tone(o, { type: 'square', f0: 1210, f1: 250, glide: 0.16, t, dur: 0.2, peak: 0.1 });
            break;
          case 'fineprint':
            for (let i = 0; i < 3; i++) noise(o, { t: t + i * 0.025, dur: 0.02, peak: 0.22, type: 'bandpass', f0: 3200 + i * 600, q: 3 });
            break;
          default:   // dart: a sheet of paper, thrown hard
            noise(o, { t, dur: 0.09, peak: 0.3, type: 'bandpass', f0: 2600, f1: 5200, q: 1.2, attack: 0.004 });
            tone(o, { type: 'triangle', f0: 900, f1: 1500, t, dur: 0.05, peak: 0.08 });
        }
      },

      ricochet(pan = 0) {
        const t = now();
        const o = out(pan, 0.2, 0.6);
        const f = rnd(2200, 3200);
        tone(o, { type: 'sine', f0: f, f1: f * 0.45, glide: 0.18, t, dur: 0.22, peak: 0.12 });
        noise(o, { t, dur: 0.02, peak: 0.25, type: 'highpass', f0: 4000, attack: 0.0005 });
      },

      hit(heavy = false, pan = 0) {
        const t = now();
        const o = out(pan, 0.1, heavy ? 0.9 : 0.65);
        const p = jit(0.08);
        noise(o, { t, dur: 0.04, peak: 0.4, type: 'bandpass', f0: 2500 * p, q: 1.2, attack: 0.0005 });
        tone(o, { type: 'triangle', f0: 420 * p, f1: 180, glide: 0.05, t, dur: 0.07, peak: 0.3, attack: 0.0005 });
        if (heavy) {
          tone(o, { type: 'sine', f0: 130, f1: 50, glide: 0.08, t, dur: 0.16, peak: 0.6 });
          tone(o, { type: 'triangle', f0: 640 * p, t, dur: 0.12, peak: 0.08 });
        }
      },

      // ---- explosions (size 0..3)
      explode(size = 1, pan = 0) {
        size = clamp(+size || 0, 0, 3);
        const k = size / 3;
        const t = now();
        const o = out(pan * 0.7, 0.25 + 0.2 * k, 0.55 + 0.45 * k);
        const dur = 0.45 + 0.55 * size;
        const p = jit(0.08);
        tone(o, { type: 'sine', f0: (130 - 22 * size) * p, f1: 30, glide: 0.25 + 0.1 * size, t, dur: dur * 0.8, peak: 0.9, attack: 0.002, hold: 0.04 });
        noise(o, { t, dur, peak: 0.7, type: 'lowpass', f0: 5200 - 600 * size, f1: 140, q: 0.4, attack: 0.002, hold: 0.03 + 0.03 * size });
        noise(o, { t, dur: 0.06, peak: 0.6, type: 'highpass', f0: 1800, attack: 0.0005 });
        const n = 2 + Math.round(size * 2);
        for (let i = 0; i < n; i++) {
          noise(o, { t: t + 0.08 + Math.random() * dur * 0.6, dur: rnd(0.05, 0.13), peak: 0.15, type: 'bandpass', f0: rnd(900, 3400), q: 2 });
        }
        if (size >= 2) {
          tone(o, { type: 'triangle', f0: 60, f1: 24, glide: 1, t: t + 0.03, dur: dur * 1.1, peak: 0.5, attack: 0.02 });
          A.duck(0.2 * k, 0.25);
        }
      },

      // the boss goes up
      megaBoom() {
        const t = now();
        const o = out(0, 0.7, 1);
        tone(o, { type: 'sine', f0: 110, f1: 20, glide: 1.6, t, dur: 3.2, peak: 1, attack: 0.003, hold: 0.15 });
        tone(o, { type: 'triangle', f0: 55, f1: 22, glide: 2, t: t + 0.05, dur: 3, peak: 0.6, attack: 0.03 });
        noise(o, { t, dur: 3, peak: 0.9, type: 'lowpass', f0: 7000, f1: 110, q: 0.4, attack: 0.002, hold: 0.15 });
        noise(o, { t, dur: 0.09, peak: 0.8, type: 'highpass', f0: 1500, attack: 0.0005 });
        for (let i = 0; i < 12; i++) {
          noise(o, { t: t + 0.15 + Math.random() * 1.9, dur: rnd(0.06, 0.2), peak: 0.2, type: 'bandpass', f0: rnd(500, 3000), q: 1.8 });
        }
        A.duck(0.6, 1.4);
      },

      distantBoom(pan = 0) {
        const t = now();
        const o = out(pan, 0.6, 0.5);
        tone(o, { type: 'sine', f0: 70 * jit(0.15), f1: 30, glide: 0.5, t, dur: 0.9, peak: 0.6, attack: 0.02 });
        noise(o, { t, dur: 1.1, peak: 0.45, type: 'lowpass', f0: 600, f1: 90, q: 0.5, attack: 0.03 });
      },

      // ---- Walt
      jump() {
        const t = now();
        const o = out(0, 0.05, 0.6);
        tone(o, { type: 'triangle', f0: 190, f1: 340, t, dur: 0.12, peak: 0.16 });
        noise(o, { t, dur: 0.12, peak: 0.12, type: 'bandpass', f0: 500, f1: 1600, q: 1, attack: 0.01 });
      },

      land(hard = false) {
        const t = now();
        const o = out(0, 0.1, hard ? 1 : 0.7);
        tone(o, { type: 'sine', f0: hard ? 130 : 110, f1: 42, glide: 0.09, t, dur: hard ? 0.22 : 0.14, peak: 0.6 });
        noise(o, { t, dur: 0.08, peak: 0.3, type: 'lowpass', f0: 900 });
        if (hard) {   // the armour rattles
          tone(o, { type: 'triangle', f0: 820, f1: 760, t: t + 0.01, dur: 0.07, peak: 0.08 });
          tone(o, { type: 'triangle', f0: 1130, f1: 1060, t: t + 0.025, dur: 0.06, peak: 0.05 });
        }
      },

      slide() {
        const t = now();
        const o = out(0, 0.08, 0.8);
        noise(o, { t, dur: 0.38, peak: 0.3, type: 'bandpass', f0: 1600, f1: 500, q: 0.9, attack: 0.02 });
        tone(o, { type: 'sawtooth', f0: 90, f1: 60, t, dur: 0.3, peak: 0.08, attack: 0.02 });
      },

      step(side) {
        const s = sideOf(side);
        const t = now();
        const o = out(s * 0.12, 0, 0.5);
        const p = s > 0 ? 1.08 : 0.94;
        tone(o, { type: 'sine', f0: 105 * p * jit(0.06), f1: 55, glide: 0.05, t, dur: 0.08, peak: 0.5 });
        noise(o, { t, dur: 0.035, peak: 0.22, type: 'bandpass', f0: 1500 * p, q: 1.2 });
        tone(o, { type: 'triangle', f0: 2100 * p, t: t + 0.012, dur: 0.02, peak: 0.03 });
      },

      ladder(side) {
        const s = sideOf(side);
        const t = now();
        const o = out(s * 0.1, 0.15, 0.5);
        const p = (s > 0 ? 1.06 : 0.95) * jit(0.03);
        tone(o, { type: 'triangle', f0: 620 * p, t, dur: 0.07, peak: 0.14, attack: 0.0005 });
        tone(o, { type: 'triangle', f0: 931 * p, t, dur: 0.05, peak: 0.07, attack: 0.0005 });
        noise(o, { t, dur: 0.02, peak: 0.15, type: 'bandpass', f0: 1800, q: 2 });
      },

      // the knee: a dry double click
      knee(delay = 0) {
        const t = now() + (delay > 0 ? delay : 0);
        const o = out(0.05, 0, 0.8);
        noise(o, { t, dur: 0.012, peak: 0.5, type: 'bandpass', f0: 2300, q: 4, attack: 0.0005 });
        tone(o, { type: 'triangle', f0: 1500, f1: 700, glide: 0.012, t, dur: 0.02, peak: 0.25, attack: 0.0005 });
        noise(o, { t: t + 0.045, dur: 0.01, peak: 0.3, type: 'bandpass', f0: 3100, q: 5, attack: 0.0005 });
      },

      hurt() {
        const t = now();
        const o = out(0, 0.2, 0.9);
        tone(o, { type: 'sawtooth', f0: 320, f1: 80, glide: 0.2, t, dur: 0.26, peak: 0.3 });
        tone(o, { type: 'square', f0: 160, f1: 60, glide: 0.2, t, dur: 0.22, peak: 0.18 });
        noise(o, { t, dur: 0.12, peak: 0.45, type: 'bandpass', f0: 1400, q: 0.8 });
        tone(o, { type: 'triangle', f0: 760, t: t + 0.01, dur: 0.12, peak: 0.1 });
      },

      gameOver() {
        const t = now();
        const o = out(0, 0.4, 0.7);
        seq(o, t, [69, 65, 62, 57], 'triangle', 0.22, 0.5, 0.22);
      },

      // ---- pickups
      pickup(kind) {
        const t = now();
        const o = out(0, 0.3, 0.6);
        switch (kind) {
          case 'coffee':
            seq(o, t, [74, 78, 81, 86], 'square', 0.14, 0.09, 0.05);
            noise(o, { t, dur: 0.25, peak: 0.08, type: 'highpass', f0: 5000, attack: 0.05 });
            break;
          case 'ibuprofen':
            for (let i = 0; i < 4; i++) noise(o, { t: t + i * 0.035, dur: 0.02, peak: 0.25, type: 'bandpass', f0: 2600 + rnd(-400, 400), q: 3 });
            seq(o, t + 0.12, [81, 85], 'triangle', 0.2, 0.14, 0.07);
            break;
          case 'sandwich':
            noise(o, { t, dur: 0.08, peak: 0.12, type: 'highpass', f0: 6000 });
            seq(o, t + 0.03, [69, 73, 76, 81], 'triangle', 0.24, 0.16, 0.07);
            break;
          case 'overtime':   // the till
            noise(o, { t, dur: 0.02, peak: 0.3, type: 'bandpass', f0: 3000, q: 2 });
            tone(o, { type: 'square', f0: 2637, t: t + 0.03, dur: 0.05, peak: 0.06 });
            seq(o, t + 0.06, [88, 93], 'sine', 0.25, 0.5, 0.09);
            break;
          case 'drawing':    // a music box
            seq(o, t, [81, 85, 88, 93, 88, 93], 'sine', 0.2, 0.3, 0.085);
            break;
          case 'nozzle':
            noise(o, { t, dur: 0.02, peak: 0.35, type: 'bandpass', f0: 2000, q: 2 });
            tone(o, { type: 'sawtooth', f0: 300, f1: 1200, t: t + 0.02, dur: 0.18, peak: 0.15 });
            tone(o, { type: 'square', f0: 600, f1: 2400, t: t + 0.02, dur: 0.18, peak: 0.06 });
            break;
          case 'lumbar':
            tone(o, { type: 'sine', f0: 200, f1: 1600, glide: 0.25, t, dur: 0.3, peak: 0.25 });
            tone(o, { type: 'triangle', f0: 400, f1: 3200, glide: 0.25, t, dur: 0.3, peak: 0.08 });
            noise(o, { t: t + 0.2, dur: 0.15, peak: 0.1, type: 'highpass', f0: 6000 });
            break;
          default:
            seq(o, t, [76, 83], 'square', 0.14, 0.1, 0.06);
        }
      },

      // ---- real life
      phoneRing() {
        const t = now();
        const o = out(0.25, 0.05, 0.5);
        for (let b = 0; b < 2; b++) {
          for (let i = 0; i < 8; i++) {
            tone(o, { type: 'square', f0: i % 2 ? 1568 : 1319, t: t + b * 0.42 + i * 0.04, dur: 0.045, peak: 0.12, attack: 0.002, hold: 0.03 });
          }
        }
      },

      phoneBlip(up = true) {
        const t = now();
        const o = out(0.25, 0.05, 0.5);
        tone(o, { type: 'sine', f0: 880, t, dur: 0.07, peak: 0.16, hold: 0.03 });
        tone(o, { type: 'sine', f0: up === false ? 660 : 1320, t: t + 0.08, dur: 0.1, peak: 0.16, hold: 0.04 });
      },

      punchClock() {
        const t = now();
        const o = out(0, 0.15, 1);
        noise(o, { t, dur: 0.03, peak: 0.6, type: 'bandpass', f0: 2400, q: 1.5, attack: 0.0005 });             // ka
        tone(o, { type: 'square', f0: 900, f1: 500, glide: 0.02, t, dur: 0.03, peak: 0.2 });
        tone(o, { type: 'sine', f0: 170, f1: 70, glide: 0.06, t: t + 0.085, dur: 0.16, peak: 0.8 });             // chunk
        noise(o, { t: t + 0.085, dur: 0.07, peak: 0.55, type: 'lowpass', f0: 1600 });
        ding(o, t + 0.2);
      },

      carDoor() {
        const t = now();
        const o = out(-0.2, 0.15, 0.9);
        tone(o, { type: 'sine', f0: 140, f1: 55, glide: 0.07, t, dur: 0.18, peak: 0.7 });
        noise(o, { t, dur: 0.06, peak: 0.4, type: 'lowpass', f0: 1200 });
        tone(o, { type: 'triangle', f0: 520, t: t + 0.03, dur: 0.1, peak: 0.05 });
        noise(o, { t: t + 0.09, dur: 0.02, peak: 0.12, type: 'bandpass', f0: 2600, q: 3 });
      },

      clockTick(tock = false) {
        const t = now();
        const o = out(0.2, 0.1, 0.5);
        tone(o, { type: 'triangle', f0: tock ? 1450 : 1900, f1: tock ? 1200 : 1600, t, dur: 0.035, peak: 0.22, attack: 0.0005 });
        noise(o, { t, dur: 0.012, peak: 0.18, type: 'highpass', f0: 5000, attack: 0.0005 });
      },

      // a fork on a plate
      plate() {
        const t = now();
        const o = out(0.1, 0.25, 0.6);
        tone(o, { type: 'sine', f0: 3100 * jit(0.03), t, dur: 0.3, peak: 0.07, attack: 0.0005 });
        tone(o, { type: 'sine', f0: 4650, t, dur: 0.15, peak: 0.03, attack: 0.0005 });
        noise(o, { t, dur: 0.01, peak: 0.15, type: 'highpass', f0: 5000, attack: 0.0005 });
      },

      // ---- The Adjustment
      backCrack() {
        const t = now();
        const o = out(0, 0.1, 1);
        let tt = t;
        for (let i = 0; i < 5; i++) {
          noise(o, { t: tt, dur: 0.02, peak: 0.6, type: 'bandpass', f0: 700 + i * 260, q: 2.5, attack: 0.0005 });
          tone(o, { type: 'triangle', f0: 420 + i * 90, f1: 160, glide: 0.02, t: tt, dur: 0.03, peak: 0.3, attack: 0.0005 });
          tt += 0.035 + Math.random() * 0.03;
        }
        tone(o, { type: 'sine', f0: 60, f1: 180, glide: 0.3, t, dur: 0.32, peak: 0.25, attack: 0.05 });   // the actuator spools up
      },

      specialBoom() {
        const t = now();
        const o = out(0, 0.6, 1);
        tone(o, { type: 'sine', f0: 140, f1: 24, glide: 1.1, t, dur: 1.9, peak: 1, attack: 0.003, hold: 0.08 });
        tone(o, { type: 'sawtooth', f0: 1800, f1: 90, glide: 0.7, t, dur: 0.9, peak: 0.18 });
        noise(o, { t, dur: 1.6, peak: 0.6, type: 'lowpass', f0: 9000, f1: 160, q: 0.5, hold: 0.05 });
        noise(o, { t, dur: 0.07, peak: 0.7, type: 'highpass', f0: 2500, attack: 0.0005 });
        seq(o, t + 0.02, [86, 93, 98], 'sine', 0.12, 1.2, 0.05);
        A.duck(0.5, 0.9);
      },

      specialReady() {
        const t = now();
        const o = out(0, 0.3, 0.6);
        seq(o, t, [74, 81, 86], 'triangle', 0.2, 0.2, 0.07);
        tone(o, { type: 'sine', f0: 120, f1: 240, t, dur: 0.25, peak: 0.15, attack: 0.05 });
      },

      // ---- the boss
      bossRoar() {
        const ctx = A.ctx;
        const t = now();
        const o = out(0, 0.5, 1);
        const dur = 1.9;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.5, t + 0.22);
        g.gain.setValueAtTime(0.5, t + dur * 0.6);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.Q.value = 5;
        f.frequency.setValueAtTime(160, t);
        f.frequency.exponentialRampToValueAtTime(1100, t + dur * 0.35);
        f.frequency.exponentialRampToValueAtTime(140, t + dur);
        const am = ctx.createGain();
        am.gain.value = 0.65;
        const lfo = ctx.createOscillator();
        lfo.frequency.setValueAtTime(19, t);
        lfo.frequency.linearRampToValueAtTime(31, t + dur);
        const lg = ctx.createGain();
        lg.gain.value = 0.35;
        lfo.connect(lg);
        lg.connect(am.gain);
        f.connect(am);
        am.connect(g);
        g.connect(o);
        const parts = [['sawtooth', 55, -16, 1], ['sawtooth', 55, 13, 1], ['square', 27.5, 0, 0.7], ['sawtooth', 82.5, 7, 0.6]];
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          const osc = ctx.createOscillator();
          osc.type = p[0];
          osc.detune.value = p[2];
          osc.frequency.setValueAtTime(p[1] * 0.7, t);
          osc.frequency.exponentialRampToValueAtTime(p[1] * 1.3, t + dur * 0.35);
          osc.frequency.exponentialRampToValueAtTime(p[1] * 0.55, t + dur);
          const og = ctx.createGain();
          og.gain.value = p[3];
          osc.connect(og);
          og.connect(f);
          osc.start(t);
          osc.stop(t + dur + 0.05);
        }
        lfo.start(t);
        lfo.stop(t + dur + 0.05);
        noise(o, { t, dur: dur * 0.9, peak: 0.25, type: 'lowpass', f0: 300, f1: 1400, glide: dur * 0.4, attack: 0.2, hold: 0.3 });
        A.duck(0.35, 1.4);
      },

      bossStomp() {
        const t = now();
        const o = out(0, 0.35, 1);
        tone(o, { type: 'sine', f0: 90, f1: 30, glide: 0.2, t, dur: 0.5, peak: 1, hold: 0.03 });
        noise(o, { t, dur: 0.5, peak: 0.6, type: 'lowpass', f0: 600, f1: 80, q: 0.5 });
        noise(o, { t: t + 0.05, dur: 0.12, peak: 0.12, type: 'bandpass', f0: 1800, q: 2 });
      },

      // FORECLOSED: a stomp with a clang on top
      bossStamp() {
        const t = now();
        const o = out(0, 0.4, 1);
        tone(o, { type: 'sine', f0: 100, f1: 28, glide: 0.22, t, dur: 0.6, peak: 1, hold: 0.04 });
        noise(o, { t, dur: 0.55, peak: 0.7, type: 'lowpass', f0: 2200, f1: 90, q: 0.5 });
        noise(o, { t, dur: 0.05, peak: 0.6, type: 'highpass', f0: 2000, attack: 0.0005 });
        for (const fr of [310, 467, 742]) tone(o, { type: 'triangle', f0: fr, f1: fr * 0.97, t, dur: 0.5, peak: 0.12, attack: 0.0005 });
      },

      bossHit(pan = 0) {
        const t = now();
        const o = out(pan, 0.25, 0.7);
        const p = jit(0.06);
        tone(o, { type: 'triangle', f0: 520 * p, t, dur: 0.12, peak: 0.2, attack: 0.0005 });
        tone(o, { type: 'triangle', f0: 811 * p, t, dur: 0.1, peak: 0.12, attack: 0.0005 });
        noise(o, { t, dur: 0.04, peak: 0.3, type: 'bandpass', f0: 3000, q: 1.5, attack: 0.0005 });
      },

      // the wind-up before an attack
      bossCharge(dur = 0.7) {
        const d = clamp(+dur || 0.7, 0.15, 3);
        const t = now();
        const o = out(0, 0.3, 0.8);
        tone(o, { type: 'sawtooth', f0: 200, f1: 1400, glide: d, t, dur: d + 0.05, peak: 0.14, attack: d * 0.8 });
        tone(o, { type: 'square', f0: 100, f1: 700, glide: d, t, dur: d + 0.05, peak: 0.07, attack: d * 0.8 });
      },

      bossLaser(dur = 1.2) {
        const d = clamp(+dur || 1.2, 0.2, 4);
        const t = now();
        const o = out(0, 0.3, 0.8);
        tone(o, { type: 'sawtooth', f0: 880, f1: 700, glide: d, t, dur: d, peak: 0.16, attack: 0.03, hold: Math.max(0, d - 0.2) });
        tone(o, { type: 'square', f0: 1765, f1: 1400, glide: d, t, dur: d, peak: 0.06, attack: 0.03, hold: Math.max(0, d - 0.2) });
        noise(o, { t, dur: d, peak: 0.12, type: 'bandpass', f0: 4000, q: 3, attack: 0.03, hold: Math.max(0, d - 0.2) });
      },

      bossPhase() {
        const t = now();
        const o = out(0, 0.4, 0.9);
        for (let i = 0; i < 4; i++) {
          tone(o, { type: 'square', f0: i % 2 ? 311 : 392, t: t + i * 0.16, dur: 0.15, peak: 0.16, hold: 0.1 });
          tone(o, { type: 'sawtooth', f0: i % 2 ? 155.5 : 196, t: t + i * 0.16, dur: 0.15, peak: 0.12, hold: 0.1 });
        }
        noise(o, { t, dur: 0.5, peak: 0.3, type: 'lowpass', f0: 1500, f1: 150 });
      },

      bossDie() {
        const t = now();
        const o = out(0, 0.6, 1);
        tone(o, { type: 'sawtooth', f0: 110, f1: 22, glide: 1.8, t, dur: 2, peak: 0.35, attack: 0.05, hold: 0.4 });
        tone(o, { type: 'square', f0: 55, f1: 18, glide: 1.8, t, dur: 2, peak: 0.25, attack: 0.05, hold: 0.4 });
        noise(o, { t, dur: 1.8, peak: 0.3, type: 'bandpass', f0: 900, f1: 120, q: 1.5, attack: 0.1 });
      },

      // ---- shields, near misses, score
      shieldBlock(pan = 0) {
        const t = now();
        const o = out(pan, 0.25, 0.7);
        const p = jit(0.05);
        tone(o, { type: 'triangle', f0: 1900 * p, t, dur: 0.09, peak: 0.16, attack: 0.0005 });
        tone(o, { type: 'sine', f0: 2850 * p, t, dur: 0.12, peak: 0.07, attack: 0.0005 });
        noise(o, { t, dur: 0.02, peak: 0.25, type: 'bandpass', f0: 5000, q: 2, attack: 0.0005 });
      },

      // the drawing tears
      shieldBreak() {
        const t = now();
        const o = out(0, 0.3, 0.8);
        noise(o, { t, dur: 0.22, peak: 0.4, type: 'bandpass', f0: 1200, f1: 4200, q: 1.2 });
        tone(o, { type: 'triangle', f0: 660, f1: 330, t, dur: 0.2, peak: 0.12 });
        seq(o, t + 0.08, [76, 72], 'sine', 0.14, 0.3, 0.12);
      },

      nearMiss(pan = 0) {
        const t = now();
        const o = out(pan, 0.1, 0.7);
        noise(o, { t, dur: 0.16, peak: 0.3, type: 'bandpass', f0: 700, f1: 3800, q: 1.5, attack: 0.05 });
        tone(o, { type: 'sine', f0: 1200, f1: 500, t, dur: 0.14, peak: 0.05, attack: 0.03 });
      },

      combo(tier = 1) {
        const t = now();
        const o = out(0, 0.3, 0.55);
        const b = 74 + clamp(Math.round(+tier || 0), 0, 5) * 2;
        seq(o, t, [b, b + 4, b + 7], 'square', 0.12, 0.1, 0.045);
        tone(o, { type: 'sine', f0: mtof(b + 12), t: t + 0.135, dur: 0.3, peak: 0.12 });
      },

      comboBreak() {
        const t = now();
        const o = out(0, 0.2, 0.4);
        seq(o, t, [69, 62], 'triangle', 0.14, 0.16, 0.09);
      },

      stageClear() {
        const t = now();
        const o = out(0, 0.3, 0.8);
        noise(o, { t, dur: 0.03, peak: 0.4, type: 'bandpass', f0: 2400, q: 1.5 });
        ding(o, t + 0.04, 1.2);
        ding(o, t + 0.22, 1);
      },

      // ---- world
      whoosh(dir = 1) {
        const t = now();
        const o = out((dir < 0 ? -1 : 1) * 0.5, 0.1, 0.7);
        noise(o, { t, dur: 0.24, peak: 0.3, type: 'bandpass', f0: 300, f1: 2400, q: 1, attack: 0.08 });
      },

      steam(pan = 0) {
        const t = now();
        const o = out(pan, 0.15, 0.6);
        noise(o, { t, dur: 0.5, peak: 0.12, type: 'highpass', f0: 3500, attack: 0.05, hold: 0.15 });
      },

      telegraph(pan = 0) {
        const t = now();
        const o = out(pan, 0.1, 0.5);
        tone(o, { type: 'square', f0: 1760, t, dur: 0.05, peak: 0.1, hold: 0.03 });
        tone(o, { type: 'square', f0: 1760, t: t + 0.09, dur: 0.05, peak: 0.1, hold: 0.03 });
      },

      hop(pan = 0) {
        const t = now();
        const o = out(pan, 0.1, 0.55);
        tone(o, { type: 'sine', f0: 180 * jit(0.08), f1: 520, glide: 0.1, t, dur: 0.14, peak: 0.2 });
        tone(o, { type: 'triangle', f0: 360, f1: 1040, glide: 0.1, t, dur: 0.12, peak: 0.06 });
      },

      split(pan = 0) {
        const t = now();
        const o = out(pan, 0.15, 0.6);
        tone(o, { type: 'sine', f0: 700, f1: 1400, t, dur: 0.06, peak: 0.2 });
        tone(o, { type: 'sine', f0: 900, f1: 1800, t: t + 0.05, dur: 0.06, peak: 0.2 });
      },

      tankHiss(pan = 0) {
        const t = now();
        const o = out(pan, 0.1, 0.6);
        noise(o, { t, dur: 0.3, peak: 0.2, type: 'highpass', f0: 2500, f1: 6000, attack: 0.1 });
      },

      paper(pan = 0) {
        const t = now();
        const o = out(pan, 0.05, 0.4);
        noise(o, { t, dur: 0.08, peak: 0.25, type: 'bandpass', f0: 3000, q: 1, attack: 0.01 });
        noise(o, { t: t + 0.07, dur: 0.07, peak: 0.18, type: 'bandpass', f0: 3600, q: 1, attack: 0.01 });
      },

      debris(pan = 0) {
        const t = now();
        const o = out(pan, 0.2, 0.5);
        for (let i = 0; i < 4; i++) {
          const tt = t + Math.random() * 0.4;
          noise(o, { t: tt, dur: 0.04, peak: 0.3, type: 'bandpass', f0: rnd(400, 1200), q: 1.5, attack: 0.0005 });
          tone(o, { type: 'triangle', f0: rnd(200, 500), t: tt, dur: 0.04, peak: 0.1, attack: 0.0005 });
        }
      },

      casing() {
        const t = now() + 0.35;
        const o = out(-0.1, 0.1, 0.5);
        const f = 4200 * jit(0.1);
        tone(o, { type: 'sine', f0: f, t, dur: 0.05, peak: 0.05, attack: 0.0005 });
        tone(o, { type: 'sine', f0: f * 1.08, t: t + 0.09, dur: 0.04, peak: 0.03, attack: 0.0005 });
      },

      // ---- menus
      uiBlip() {
        const t = now();
        tone(out(0, 0, 0.5), { type: 'sine', f0: 1320, t, dur: 0.04, peak: 0.12 });
      },

      uiConfirm() {
        const t = now();
        seq(out(0, 0.2, 0.5), t, [81, 88], 'triangle', 0.18, 0.12, 0.06);
      },

      pause(on = true) {
        const t = now();
        seq(out(0, 0.1, 0.5), t, on === false ? [69, 76] : [76, 69], 'triangle', 0.18, 0.12, 0.07);
      }
    }, true);
  }

  // ---------------------------------------------------------------- bus
  // Subscribes the engine to the gameplay events listed at the top of this file.
  bind(bus) {
    if (!bus || this._bound || typeof bus.on !== 'function') return;
    this._bound = true;
    const s = this.sfx;
    const pan = (p) => (p && typeof p.x === 'number' ? this.panFor(p.x) : 0);

    bus.on('shot', (p) => {
      if (p && (p.owner === 'enemy' || p.enemy)) s.enemyShot(p.kind, pan(p));
      else s.shot((p && p.power) || 1, pan(p) * 0.3);
    });
    bus.on('enemyHit', (p) => {
      if (p && p.result === 'blocked') s.shieldBlock(pan(p));
      else s.hit(!!(p && p.heavy), pan(p));
    });
    bus.on('playerHurt', (p) => {
      if (p && p.shield) s.shieldBreak();
      else s.hurt();
    });
    bus.on('pickup', (p) => s.pickup(p ? p.type || p.kind : undefined));
    bus.on('nearMiss', (p) => s.nearMiss(pan(p)));
    bus.on('callStart', () => s.phoneRing());
    bus.on('callEnd', (p) => s.phoneBlip(!(p && p.success === false)));
    bus.on('special', (p) => {
      if (p && p.phase === 'blast') {
        s.specialBoom();
        return;
      }
      s.backCrack();
      if (!(p && p.phase === 'windup')) setTimeout(() => s.specialBoom(), CFG.special.windup * 1000);
    });
    bus.on('stageClear', () => s.stageClear());
    bus.on('bossSpawn', () => s.bossRoar());
    bus.on('bossPhase', () => s.bossPhase());
    bus.on('bossDead', () => s.bossDie());
    bus.on('footstep', (p) => s.step(p ? p.side : undefined));
    bus.on('land', (p) => {
      const sp = p ? Math.abs(p.speed !== undefined ? p.speed : p.vy || 0) : 0;
      const hard = !!(p && p.hard) || sp >= CFG.player.kneeClickLandSpeed;
      s.land(hard);
      if (hard) s.knee(0.16);
    });
    bus.on('combo', (p) => {
      if (!p) return;
      if (p.broken) s.comboBreak();
      else if (p.up) s.combo(p.tier);
    });
  }
}