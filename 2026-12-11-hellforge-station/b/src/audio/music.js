// ============================================================================
// src/audio/music.js
// Procedural heavy metal. Everything is synthesised on a lookahead scheduler
// (interval pump, notes booked ~150 ms ahead on the AudioContext clock):
//  - guitar: two detuned sawtooths (+ sub octave) through a shared tanh
//    distortion + cabinet lowpass; palm-muted chugs decay fast, accent notes
//    ring open with an added fifth
//  - bass: triangle/square stack an octave below the riff root
//  - drums: kick = sine drop + click transient; snare = noise band + body
//    tone; hats = highpassed noise; crash + tom fills on bar boundaries
//  - riff sequencer: four 16-step E-minor riff patterns (with a tritone spice
//    at max intensity), chosen by setIntensity(); setTempo() drives bpm and
//    the boss phase modulates it live.
// ============================================================================

import { clamp } from '../core/loop.js';

// Low chug register: E2. semitone offsets from E.
const NOTE = (semi) => 82.407 * Math.pow(2, semi / 12);

// ---------------------------------------------------------------------------
// Riff table. Each pattern: 16 steps of the bar.
//  riff:  semitone offset from E, or -1 for rest
//  opens: step indices that ring open (no palm mute, fifth added)
//  kick:  kick step list, or 'double' for constant double-kick 8ths
//  snare: backbeat steps
//  hat:   0 none, 1 quarter 8ths, 2 driving 8ths
// ---------------------------------------------------------------------------
const PATTERNS = {
  1: { // corridor / calm: sparse menace
    riff:  [0, -1, -1, -1, 0, -1, -1, -1, 0, -1, -1, -1, 3, -1, -1, -1],
    opens: [12],
    kick:  [0, 8],
    snare: [],
    hat:   0,
  },
  2: { // reactor: mid-gallop
    riff:  [0, -1, 0, -1, 0, 0, -1, 3, 0, -1, 0, -1, 5, -1, 3, 0],
    opens: [13],
    kick:  [0, 4, 8, 12],
    snare: [4, 12],
    hat:   1,
  },
  3: { // foundry: driving 8ths, power accents
    riff:  [0, 0, 0, 3, 0, 0, 5, -1, 0, 0, 0, 3, 6, -1, 5, 3],
    opens: [5, 12],
    kick:  [0, 2, 4, 6, 8, 10, 12, 14],
    snare: [4, 12],
    hat:   2,
  },
  4: { // boss: tritone chug + double kick
    riff:  [0, 0, 6, 0, 0, 8, 0, 6, 0, 0, 6, 0, 1, -1, 0, -1],
    opens: [4, 8],
    kick:  'double',
    snare: [4, 12],
    hat:   2,
  },
};

export class Music {
  constructor(ac = null) {
    this.ac = ac;
    this.playing = false;
    this.intensity = 1;
    this.bpm = 128;
    this.volume = 0.5;
    this.stepIdx = 0;
    this.bar = 0;
    this.nextTime = 0;
    this._timer = null;
    this.bus = null;
    this.distIn = null;
  }

  _ensureRig() {
    if (this.bus) return;
    if (!this.ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ac = new AC();
    }
    // Music bus: gain -> compressor -> destination.
    this.bus = this.ac.createGain();
    this.bus.gain.value = 0;
    const comp = this.ac.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 10;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    this.bus.connect(comp);
    comp.connect(this.ac.destination);

    // Shared guitar rig: voices -> distIn -> tanh waveshaper -> cab lowpass.
    this.distIn = this.ac.createGain();
    this.distIn.gain.value = 1;
    const ws = this.ac.createWaveShaper();
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 8);
    }
    ws.curve = curve;
    const cab = this.ac.createBiquadFilter();
    cab.type = 'lowpass';
    cab.frequency.value = 3800;
    cab.Q.value = 0.5;
    const guitarOut = this.ac.createGain();
    guitarOut.gain.value = 0.34;
    this.distIn.connect(ws).connect(cab).connect(guitarOut).connect(this.bus);

    this.noiseBuf = (() => {
      const len = this.ac.sampleRate;
      const b = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      return b;
    })();
  }

  // ---------------------------------------------------------------- voices --
  _noiseHit(t, dur, vol, f0, type = 'highpass', q = 0.8) {
    const src = this.ac.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ac.createBiquadFilter();
    f.type = type;
    f.frequency.value = f0;
    f.Q.value = q;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f).connect(g).connect(this.bus);
    src.start(t, Math.random() * 0.9);
    src.stop(t + dur + 0.03);
    src.onended = () => { try { g.disconnect(); } catch (e) {} };
  }

  /** Palm-muted / open guitar chug through the shared rig. */
  _gtr(t, semi, dur, open) {
    const f = NOTE(semi);
    const g = this.ac.createGain();
    const peak = open ? 0.5 : 0.46;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.006);
    if (open) {
      g.gain.setValueAtTime(peak * 0.8, t + dur * 0.7);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.06);
    } else {
      // Palm mute: fast decay to a choked tail.
      g.gain.exponentialRampToValueAtTime(0.05, t + Math.min(0.14, dur));
      g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.03);
    }
    g.connect(this.distIn);

    const stack = [
      [f, 'sawtooth', 0.9],
      [f * 1.006, 'sawtooth', 0.85],   // detune
      [f / 2, 'square', 0.5],          // sub octave body
    ];
    if (open) {
      stack.push([f * 1.5, 'sawtooth', 0.35]); // fifth ring
      stack.push([f * 2, 'sawtooth', 0.2]);    // octave sparkle
    }
    const end = t + dur + 0.08;
    for (const [freq, type, vol] of stack) {
      const o = this.ac.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const og = this.ac.createGain();
      og.gain.value = vol;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(end);
    }
    // Track cleanup on the last oscillator.
    g.onended = null;
  }

  _bass(t, semi, dur) {
    const f = NOTE(semi) / 2;    // an octave under the guitar
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.05, t + dur * 0.8);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.04);
    const lp = this.ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    g.connect(lp).connect(this.bus);
    const end = t + dur + 0.06;
    for (const [freq, type, vol] of [[f, 'triangle', 0.9], [f, 'square', 0.3]]) {
      const o = this.ac.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const og = this.ac.createGain();
      og.gain.value = vol;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(end);
    }
  }

  _kick(t) {
    const o = this.ac.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.09);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + 0.16);
    o.onended = () => { try { g.disconnect(); } catch (e) {} };
    this._noiseHit(t, 0.02, 0.25, 3200, 'bandpass', 1.5); // beater click
  }

  _snare(t, vol = 0.5) {
    this._noiseHit(t, 0.14, vol, 1900, 'bandpass', 0.9);
    this._noiseHit(t, 0.06, vol * 0.5, 5200, 'highpass', 0.7);
    const o = this.ac.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(196, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.06);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(vol * 0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + 0.09);
    o.onended = () => { try { g.disconnect(); } catch (e) {} };
  }

  _hat(t, open = false) {
    this._noiseHit(t, open ? 0.16 : 0.035, open ? 0.16 : 0.12, 8200, 'highpass', 0.7);
  }

  _crash(t) {
    this._noiseHit(t, 1.2, 0.32, 5200, 'highpass', 0.4);
    this._noiseHit(t + 0.02, 0.8, 0.16, 7200, 'highpass', 0.4);
  }

  _tom(t, f) {
    const o = this.ac.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.12);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + 0.2);
    o.onended = () => { try { g.disconnect(); } catch (e) {} };
  }

  // ------------------------------------------------------------- sequencer --
  _stepDur() {
    return 60 / (this.bpm * 4);   // one 16th note
  }

  _pump() {
    if (!this.playing || !this.ac) return;
    const now = this.ac.currentTime;
    // Recover cleanly after a suspended/hidden tab jump.
    if (this.nextTime < now - 0.25) this.nextTime = now + 0.05;
    while (this.nextTime < now + 0.16) {
      this._scheduleStep(this.stepIdx, this.nextTime);
      this.nextTime += this._stepDur();
      this.stepIdx++;
      if (this.stepIdx >= 16) {
        this.stepIdx = 0;
        this.bar++;
      }
    }
  }

  _scheduleStep(i, t) {
    const pat = PATTERNS[clamp(this.intensity, 1, 4)];
    const sd = this._stepDur();

    // Guitar riff step.
    const semi = pat.riff[i];
    if (semi >= 0) {
      const open = pat.opens.includes(i);
      this._gtr(t, semi, open ? sd * 3.2 : sd * 0.92, open);
      // Bass doubles the root on riff hits.
      this._bass(t, semi, sd * 1.6);
    }

    // Drums.
    const kickSteps = pat.kick === 'double'
      ? [0, 2, 4, 6, 8, 10, 12, 14]
      : pat.kick;
    if (kickSteps.includes(i)) this._kick(t);
    if (pat.snare.includes(i)) this._snare(t);
    if (pat.hat >= 1 && i % 2 === 0) this._hat(t, false);
    if (pat.hat >= 2 && i % 2 === 1) this._hat(t, i === 15);
    if (pat.hat >= 1 && i % 8 === 4) this._hat(t, true);

    // Crash on every 8th bar downbeat.
    if (i === 0 && this.bar % 8 === 0) this._crash(t);

    // Fill on the last bar of each 4-bar phrase: rising snare/tom run.
    if (this.bar % 4 === 3 && i >= 12) {
      this._snare(t, 0.3 + (i - 12) * 0.09);
      if (i === 14) this._tom(t, 130);
      if (i === 15) this._tom(t, 100);
    }
  }

  // -------------------------------------------------------------- controls --
  start() {
    this._ensureRig();
    if (this.ac.state === 'suspended') {
      const resume = () => { this.ac.resume(); };
      window.addEventListener('pointerdown', resume, { once: true });
      window.addEventListener('keydown', resume, { once: true });
    }
    if (this.playing) return;
    this.playing = true;
    this.stepIdx = 0;
    this.bar = 0;
    this.nextTime = this.ac.currentTime + 0.08;
    this.bus.gain.cancelScheduledValues(this.ac.currentTime);
    this.bus.gain.setTargetAtTime(this.volume, this.ac.currentTime, 0.4);
    this._timer = setInterval(() => this._pump(), 30);
    this._pump();
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    if (this.ac && this.bus) {
      this.bus.gain.setTargetAtTime(0, this.ac.currentTime, 0.25);
    }
  }

  /** 1..4. Higher intensity swaps in a denser riff and marks it with a crash. */
  setIntensity(level) {
    const l = clamp(Math.round(level), 1, 4);
    if (l === this.intensity) return;
    this.intensity = l;
    if (this.playing && this.ac) {
      this._crash(this.ac.currentTime + 0.03);
    }
  }

  /** Live tempo modulation (boss phase pushes the bpm up). */
  setTempo(bpm) {
    this.bpm = clamp(bpm, 60, 220);
  }
}