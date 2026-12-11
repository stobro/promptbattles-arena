// ============================================================================
// src/audio/audio.js
// WebAudio synthesis engine. Every sound in the game is generated here from
// layered noise bursts, oscillators, distortion waveshapers and envelopes —
// no samples. Voices route through an optional PannerNode (positional) into
// a shared SFX bus -> master compressor -> destination. A global pitch scale
// lets slow motion drop every voice (one-shots by rate, live loops by
// retuning their oscillators).
// ============================================================================

import { clamp } from '../core/loop.js';

function toArr3(v) {
  if (!v) return [0, 0, 0];
  if (Array.isArray(v)) return v;
  if (v.isVector3 || (v.x !== undefined)) return [v.x, v.y, v.z];
  return [0, 0, 0];
}

export class AudioSys {
  constructor() {
    this.ac = null;
    this.master = null;
    this.sfxBus = null;
    this.pitch = 1;
    this.volume = 0.85;
    this.noiseBuf = null;
    this.distCurve = null;
    this.loops = new Set();       // live loop handles (chainsaw etc.)
    this._warned = new Set();
  }

  // ------------------------------------------------------------- lifecycle --
  init() {
    if (this.ac) {
      this._armResume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ac = new AC();

    // Master chain: sfx -> master gain -> compressor -> destination.
    this.master = this.ac.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ac.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    this.master.connect(comp);
    comp.connect(this.ac.destination);

    this.sfxBus = this.ac.createGain();
    this.sfxBus.gain.value = 1;
    this.sfxBus.connect(this.master);

    // Shared white noise buffer (2 s mono).
    const len = this.ac.sampleRate * 2;
    const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // Shared heavy distortion curve (tanh).
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 6.5);
    }
    this.distCurve = curve;

    this._armResume();
  }

  /** Autoplay policy: the context resumes on the first user gesture. */
  _armResume() {
    const tryResume = () => {
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    };
    window.addEventListener('pointerdown', tryResume, { once: true });
    window.addEventListener('keydown', tryResume, { once: true });
  }

  // ------------------------------------------------------------ routing ---
  /** Destination node for a voice: the bus, or a positional panner. */
  _out(pos) {
    if (!pos) return this.sfxBus;
    const p = this.ac.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 3.5;
    p.maxDistance = 90;
    p.rolloffFactor = 1.25;
    const a = toArr3(pos);
    if (p.positionX) {
      p.positionX.value = a[0];
      p.positionY.value = a[1];
      p.positionZ.value = a[2];
    } else {
      p.setPosition(a[0], a[1], a[2]);
    }
    p.connect(this.sfxBus);
    return p;
  }

  setListener(pos, dir) {
    if (!this.ac) return;
    const l = this.ac.listener;
    const p = toArr3(pos);
    const d = toArr3(dir);
    const t = this.ac.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(p[0], t, 0.02);
      l.positionY.setTargetAtTime(p[1], t, 0.02);
      l.positionZ.setTargetAtTime(p[2], t, 0.02);
      l.forwardX.setTargetAtTime(d[0], t, 0.02);
      l.forwardY.setTargetAtTime(d[1], t, 0.02);
      l.forwardZ.setTargetAtTime(d[2], t, 0.02);
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      l.setPosition(p[0], p[1], p[2]);
      l.setOrientation(d[0], d[1], d[2], 0, 1, 0);
    }
  }

  /** Slow-motion pitch drop: affects new voices and retunes live loops. */
  setPitchScale(s) {
    this.pitch = clamp(s, 0.05, 4);
    for (const h of this.loops) {
      if (h.setPitch) h.setPitch(this.pitch);
    }
  }

  // ---------------------------------------------------------- voice cores --
  /** Filtered noise burst with a frequency sweep and gain envelope. */
  _noise({ t, dur, vol, f0 = 1000, f1 = f0, type = 'lowpass', q = 0.8,
          pos = null, attack = 0.002, rate = 1 }) {
    const src = this.ac.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = rate * this.pitch;
    src.loop = true;
    const filt = this.ac.createBiquadFilter();
    filt.type = type;
    filt.Q.value = q;
    const fScale = rate * this.pitch;
    filt.frequency.setValueAtTime(Math.max(20, f0 * fScale), t);
    if (f1 !== f0) {
      filt.frequency.exponentialRampToValueAtTime(
        Math.max(20, f1 * fScale), t + dur);
    }
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(filt).connect(g).connect(this._out(pos));
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
    src.onended = () => { try { g.disconnect(); } catch (e) {} };
    return { src, filt, g };
  }

  /** Oscillator voice with pitch sweep, optional distortion and vibrato. */
  _tone({ t, dur, vol, type = 'sine', f0, f1 = f0, pos = null, attack = 0.004,
          rate = 1, dist = false, distLowpass = 900, lfoHz = 0, lfoDepth = 0 }) {
    const osc = this.ac.createOscillator();
    osc.type = type;
    const fScale = rate * this.pitch;
    osc.frequency.setValueAtTime(Math.max(10, f0 * fScale), t);
    if (f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(10, f1 * fScale), t + dur);
    }
    let lfo = null, lfoG = null;
    if (lfoHz > 0) {
      lfo = this.ac.createOscillator();
      lfo.frequency.value = lfoHz;
      lfoG = this.ac.createGain();
      lfoG.gain.value = lfoDepth * fScale;
      lfo.connect(lfoG).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.1);
    }
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    let head = osc;
    if (dist) {
      const ws = this.ac.createWaveShaper();
      ws.curve = this.distCurve;
      const lp = this.ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = distLowpass;
      osc.connect(ws).connect(lp);
      head = lp;
    }
    head.connect(g).connect(this._out(pos));
    osc.start(t);
    osc.stop(t + dur + 0.05);
    osc.onended = () => {
      try { g.disconnect(); if (lfo) lfo.disconnect(); } catch (e) {}
    };
    return { osc, g };
  }

  // -------------------------------------------------------------- recipes --
  _shotgun(t, v, rate, pos) {
    this._noise({ t, dur: 0.30, vol: 0.9 * v, f0: 3800, f1: 320, rate, pos });
    this._noise({ t, dur: 0.07, vol: 0.55 * v, f0: 5500, type: 'highpass', rate, pos });
    this._tone({ t, dur: 0.22, vol: 0.9 * v, f0: 130, f1: 42, rate, pos });
    this._tone({ t, dur: 0.38, vol: 0.5 * v, type: 'triangle', f0: 70, f1: 36, rate, pos });
    this._noise({ t: t + 0.04, dur: 0.55, vol: 0.16 * v, f0: 500, type: 'bandpass', q: 0.5, pos });
  }

  _plasma(t, v, rate, pos) {
    this._tone({ t, dur: 0.11, vol: 0.28 * v, type: 'square', f0: 1600, f1: 260, rate, pos });
    this._tone({ t, dur: 0.08, vol: 0.12 * v, type: 'sawtooth', f0: 2300, f1: 900, rate, pos });
    this._noise({ t, dur: 0.05, vol: 0.1 * v, f0: 4200, type: 'highpass', pos });
  }

  _plasmaHit(t, v, rate, pos) {
    this._noise({ t, dur: 0.12, vol: 0.28 * v, f0: 2400, f1: 500, type: 'bandpass', q: 1.2, pos });
    this._tone({ t, dur: 0.07, vol: 0.15 * v, type: 'triangle', f0: 900, f1: 300, pos });
  }

  _rocket(t, v, rate, pos) {
    this._noise({ t, dur: 0.55, vol: 0.8 * v, f0: 1200, f1: 180, rate, pos });
    this._tone({ t, dur: 0.3, vol: 0.4 * v, type: 'sawtooth', f0: 110, f1: 48, rate, pos });
    this._noise({ t: t + 0.05, dur: 0.25, vol: 0.2 * v, f0: 600, f1: 2400, type: 'bandpass', q: 1.5, pos });
  }

  _explosion(t, v, rate, pos) {
    this._noise({ t, dur: 1.25, vol: 1.2 * v, f0: 2600, f1: 70, rate, pos });
    this._tone({ t, dur: 0.9, vol: 1.0 * v, f0: 70, f1: 24, rate, pos });
    this._noise({ t, dur: 0.05, vol: 0.3 * v, f0: 6000, type: 'highpass', pos });
    // Debris crackle tail.
    for (let i = 0; i < 4; i++) {
      this._noise({
        t: t + 0.15 + Math.random() * 0.6, dur: 0.06,
        vol: 0.14 * v, f0: 900 + Math.random() * 1400, type: 'bandpass', q: 2, pos,
      });
    }
  }

  _fireball(t, v, rate, pos) {
    this._noise({ t, dur: 0.5, vol: 0.5 * v, f0: 260, f1: 1500, type: 'bandpass', q: 1.1, rate, pos });
    this._noise({ t: t + 0.3, dur: 0.45, vol: 0.35 * v, f0: 1500, f1: 220, type: 'bandpass', q: 1.1, rate, pos });
    this._tone({ t, dur: 0.4, vol: 0.15 * v, type: 'sawtooth', f0: 180, f1: 90, rate, pos });
  }

  _growl(t, v, rate, pos) {
    this._tone({ t, dur: 0.55, vol: 0.5 * v, type: 'sawtooth', f0: 95, f1: 68, rate, pos, dist: true, lfoHz: 6, lfoDepth: 9 });
    this._noise({ t, dur: 0.4, vol: 0.18 * v, f0: 500, f1: 240, rate, pos });
  }

  _bruteRoar(t, v, rate, pos) {
    this._tone({ t, dur: 1.1, vol: 0.85 * v, type: 'sawtooth', f0: 66, f1: 40, rate, pos, dist: true, lfoHz: 5, lfoDepth: 6 });
    this._tone({ t, dur: 1.0, vol: 0.4 * v, f0: 42, f1: 30, rate, pos });
    this._noise({ t, dur: 0.9, vol: 0.35 * v, f0: 450, f1: 180, rate, pos });
  }

  _wardenRoar(t, v, rate, pos) {
    this._tone({ t, dur: 2.2, vol: 1.0 * v, type: 'sawtooth', f0: 48, f1: 26, rate, pos, dist: true, lfoHz: 3, lfoDepth: 5 });
    this._tone({ t, dur: 2.0, vol: 0.7 * v, f0: 32, f1: 20, rate, pos });
    this._noise({ t, dur: 1.8, vol: 0.4 * v, f0: 600, f1: 120, rate, pos });
  }

  _skullCackle(t, v, rate, pos) {
    for (let i = 0; i < 6; i++) {
      this._tone({
        t: t + i * 0.07, dur: 0.05, vol: 0.2 * v,
        type: 'square', f0: 420 + Math.random() * 520, f1: 300 + Math.random() * 300,
        rate, pos,
      });
    }
  }

  _footstep(t, v, rate, pos) {
    this._noise({ t, dur: 0.08, vol: 0.2 * v, f0: 700, f1: 170, rate, pos });
    if (Math.random() < 0.35) {
      this._tone({ t, dur: 0.05, vol: 0.08 * v, type: 'triangle', f0: 120, f1: 70, rate, pos });
    }
  }

  _jump(t, v, rate, pos) {
    this._noise({ t, dur: 0.16, vol: 0.2 * v, f0: 350, f1: 900, type: 'bandpass', q: 1, rate, pos });
  }

  _land(t, v, rate, pos) {
    this._noise({ t, dur: 0.16, vol: 0.42 * v, f0: 500, f1: 110, rate, pos });
    this._tone({ t, dur: 0.12, vol: 0.35 * v, f0: 85, f1: 42, rate, pos });
  }

  _dash(t, v, rate, pos) {
    this._noise({ t, dur: 0.25, vol: 0.38 * v, f0: 500, f1: 3200, type: 'bandpass', q: 1.4, rate, pos });
  }

  _hurt(t, v, rate, pos) {
    this._tone({ t, dur: 0.18, vol: 0.45 * v, type: 'sawtooth', f0: 190, f1: 90, rate, pos, dist: true });
    this._noise({ t, dur: 0.22, vol: 0.3 * v, f0: 800, f1: 200, rate, pos });
  }

  _pickupHealth(t, v, rate, pos) {
    this._tone({ t, dur: 0.1, vol: 0.28 * v, f0: 520, f1: 780, rate, pos });
    this._tone({ t: t + 0.08, dur: 0.14, vol: 0.28 * v, f0: 780, f1: 1040, rate, pos });
  }

  _pickupAmmo(t, v, rate, pos) {
    this._tone({ t, dur: 0.05, vol: 0.22 * v, type: 'square', f0: 300, rate, pos });
    this._tone({ t: t + 0.05, dur: 0.06, vol: 0.2 * v, type: 'square', f0: 460, rate, pos });
    this._noise({ t, dur: 0.04, vol: 0.12 * v, f0: 3000, type: 'bandpass', q: 3, pos });
  }

  _pickupArmor(t, v, rate, pos) {
    this._tone({ t, dur: 0.18, vol: 0.22 * v, type: 'triangle', f0: 1500, f1: 950, rate, pos });
    this._noise({ t, dur: 0.05, vol: 0.15 * v, f0: 5000, type: 'highpass', pos });
  }

  _door(t, v, rate, pos) {
    this._noise({ t, dur: 1.6, vol: 0.65 * v, f0: 160, f1: 90, pos, attack: 0.12, rate });
    this._tone({ t, dur: 1.5, vol: 0.3 * v, type: 'sawtooth', f0: 44, f1: 30, rate, pos });
    this._noise({ t: t + 1.3, dur: 0.25, vol: 0.3 * v, f0: 300, f1: 80, pos, rate });
  }

  _doorLocked(t, v, rate, pos) {
    this._tone({ t, dur: 0.1, vol: 0.25 * v, type: 'square', f0: 140, rate, pos });
    this._tone({ t: t + 0.14, dur: 0.1, vol: 0.22 * v, type: 'square', f0: 110, rate, pos });
  }

  _reload1(t, v, rate, pos) {
    this._noise({ t, dur: 0.05, vol: 0.3 * v, f0: 1900, type: 'bandpass', q: 2.5, pos, rate });
    this._tone({ t: t + 0.03, dur: 0.04, vol: 0.15 * v, type: 'triangle', f0: 260, rate, pos });
  }

  _reload2(t, v, rate, pos) {
    this._noise({ t, dur: 0.06, vol: 0.35 * v, f0: 1400, type: 'bandpass', q: 2, pos, rate });
    this._tone({ t, dur: 0.05, vol: 0.2 * v, type: 'triangle', f0: 320, f1: 180, rate, pos });
  }

  _dryfire(t, v, rate, pos) {
    this._noise({ t, dur: 0.03, vol: 0.2 * v, f0: 2500, type: 'bandpass', q: 4, pos, rate });
  }

  _switch(t, v, rate, pos) {
    this._noise({ t, dur: 0.12, vol: 0.22 * v, f0: 1200, f1: 2600, type: 'bandpass', q: 1.6, rate, pos });
  }

  _hitmark(t, v, rate, pos) {
    this._tone({ t, dur: 0.035, vol: 0.12 * v, type: 'triangle', f0: 2400, rate, pos });
  }

  _gloryKill(t, v, rate, pos) {
    // Rev + wet crunch.
    this._tone({ t, dur: 0.5, vol: 0.4 * v, type: 'sawtooth', f0: 90, f1: 190, rate, pos, dist: true, lfoHz: 14, lfoDepth: 24 });
    this._noise({ t: t + 0.15, dur: 0.5, vol: 0.55 * v, f0: 900, f1: 140, rate, pos });
    this._noise({ t: t + 0.2, dur: 0.3, vol: 0.3 * v, f0: 400, f1: 120, type: 'bandpass', q: 0.7, pos, rate });
  }

  _ui(t, v, rate, pos) {
    // Minor chord stab through the distortion.
    for (const f of [220, 261.63, 329.63]) {
      this._tone({ t, dur: 0.45, vol: 0.2 * v, type: 'sawtooth', f0: f, rate, pos, dist: true, distLowpass: 2200 });
    }
  }

  _slowIn(t, v, rate, pos) {
    this._tone({ t, dur: 0.8, vol: 0.25 * v, f0: 420, f1: 55, rate, pos });
  }

  _slowOut(t, v, rate, pos) {
    this._tone({ t, dur: 0.5, vol: 0.2 * v, f0: 55, f1: 380, rate, pos });
  }

  // ---------------------------------------------------- looping: chainsaw --
  _chainsaw(t, v, rate, pos) {
    const out = this._out(pos);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.42 * v, t + 0.09);
    g.connect(out);

    const ws = this.ac.createWaveShaper();
    ws.curve = this.distCurve;
    const bp = this.ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 720;
    bp.Q.value = 0.7;
    ws.connect(bp).connect(g);

    const mk = (f, type, gain) => {
      const o = this.ac.createOscillator();
      o.type = type;
      o.frequency.value = f * rate * this.pitch;
      const og = this.ac.createGain();
      og.gain.value = gain;
      o.connect(og).connect(ws);
      o.start(t);
      return o;
    };
    const oscs = [
      { o: mk(52, 'sawtooth', 0.9), base: 52 },
      { o: mk(55.5, 'sawtooth', 0.8), base: 55.5 },
      { o: mk(26, 'square', 0.5), base: 26 },
    ];

    // Engine rasp noise.
    const ns = this.ac.createBufferSource();
    ns.buffer = this.noiseBuf;
    ns.loop = true;
    ns.playbackRate.value = rate * this.pitch;
    const nf = this.ac.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 980;
    nf.Q.value = 0.8;
    const ng = this.ac.createGain();
    ng.gain.value = 0.14;
    ns.connect(nf).connect(ng).connect(g);
    ns.start(t);

    // Amplitude tremolo for the revving tooth chatter.
    const lfo = this.ac.createOscillator();
    lfo.frequency.value = 17 * rate;
    const lg = this.ac.createGain();
    lg.gain.value = 0.13 * v;
    lfo.connect(lg).connect(g.gain);
    lfo.start(t);

    const sys = this;
    const handle = {
      _oscs: oscs,
      setPitch(s) {
        for (const { o, base } of oscs) {
          o.frequency.setTargetAtTime(base * rate * s, sys.ac.currentTime, 0.04);
        }
        ns.playbackRate.setTargetAtTime(rate * s, sys.ac.currentTime, 0.04);
      },
      stop() {
        const tt = sys.ac.currentTime;
        g.gain.cancelScheduledValues(tt);
        g.gain.setTargetAtTime(0, tt, 0.05);
        const end = tt + 0.25;
        for (const { o } of oscs) o.stop(end);
        ns.stop(end);
        lfo.stop(end);
        ns.onended = () => {
          try { g.disconnect(); } catch (e) {}
        };
        sys.loops.delete(handle);
      },
    };
    this.loops.add(handle);
    return handle;
  }

  // ---------------------------------------------------------------- play ---
  /**
   * Fire a named recipe. opts: { pos (array/Vector3, positional), vol,
   * rate }. Returns a handle with .stop() for loop recipes (chainsaw),
   * otherwise null. Unknown names warn once and no-op.
   */
  play(name, { pos = null, vol = 1, rate = 1 } = {}) {
    if (!this.ac || this.ac.state !== 'running') return null;
    const fn = this['_' + name];
    if (!fn) {
      if (!this._warned.has(name)) {
        this._warned.add(name);
        console.warn('[AudioSys] no recipe "' + name + '"');
      }
      return null;
    }
    const t = this.ac.currentTime + 0.005;
    try {
      return fn.call(this, t, vol, rate, pos);
    } catch (err) {
      console.warn('[AudioSys] recipe "' + name + '" failed:', err);
      return null;
    }
  }

  /** Hard-stop every live loop (level transitions, tour resets). */
  stopLoops() {
    for (const h of [...this.loops]) {
      try { h.stop(); } catch (e) {}
    }
    this.loops.clear();
  }
}