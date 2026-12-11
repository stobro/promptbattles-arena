// ============================================================================
// src/core/loop.js
// Fixed-timestep game loop with an accumulator, variable render dt, a global
// timescale with eased slow-motion, plus shared math helpers, a generic object
// pool and a tiny event emitter. Everything in the simulation reads the loop
// clock so slow motion is consistent across systems.
// ============================================================================

export const TAU = Math.PI * 2;

// ------------------------------------------------------------------- math --
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));

// Frame-rate independent exponential smoothing towards a target.
export const damp = (current, target, lambda, dt) =>
  lerp(current, target, 1 - Math.exp(-lambda * dt));

// Smoothstep for camera keyframes and scripted easing.
export const smoothstep = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};

// Unseeded randomness.
export const rand = () => Math.random();
export const randRange = (min, max) => min + Math.random() * (max - min);
export const randInt = (min, max) => Math.floor(randRange(min, max + 1));
export const randSign = () => (Math.random() < 0.5 ? -1 : 1);

// Deterministic seeded RNG (mulberry32) for procedural textures/level detail
// so the base looks identical on every load.
export function makeRng(seed) {
  let s = seed >>> 0;
  return function rng() {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Random point in a sphere (uniform-ish, for bursts).
export function randomDir(out) {
  const z = randRange(-1, 1);
  const a = rand() * TAU;
  const r = Math.sqrt(1 - z * z);
  out[0] = r * Math.cos(a);
  out[1] = z;
  out[2] = r * Math.sin(a);
  return out;
}

// ------------------------------------------------------------------- pool --
/**
 * Generic object pool. `factory` produces new items; `reset` reinitialises a
 * recycled one. Items are leased via get() and returned via release(item) —
 * or kept until explicit release, which callers track themselves.
 */
export class Pool {
  constructor(factory, reset, initial = 0) {
    this.factory = factory;
    this.reset = reset;
    this.free = [];
    this.active = [];
    for (let i = 0; i < initial; i++) this.free.push(factory());
  }
  get() {
    const item = this.free.pop() ?? this.factory();
    this.active.push(item);
    return item;
  }
  release(item) {
    const i = this.active.indexOf(item);
    if (i !== -1) {
      this.active.splice(i, 1);
      this.free.push(item);
    }
  }
  releaseAll() {
    for (const item of this.active) this.free.push(item);
    this.active.length = 0;
  }
}

// ---------------------------------------------------------------- emitter --
/** Minimal synchronous event emitter used to decouple systems (e.g. enemy
 *  died -> spawner + HUD + audio all listen). */
export class Emitter {
  constructor() {
    this.map = new Map();
  }
  on(event, fn) {
    let list = this.map.get(event);
    if (!list) {
      list = [];
      this.map.set(event, list);
    }
    list.push(fn);
    return () => this.off(event, fn);
  }
  off(event, fn) {
    const list = this.map.get(event);
    if (list) {
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    }
  }
  emit(event, ...args) {
    const list = this.map.get(event);
    if (list) {
      for (let i = 0; i < list.length; i++) list[i](...args);
    }
  }
  clear() {
    this.map.clear();
  }
}

// ------------------------------------------------------------------- loop --
/**
 * Fixed-timestep loop.
 *  - simStep(dt) runs at FIXED_DT seconds while accumulated scaled time allows
 *    (clamped to avoid spiral-of-death after tab switches).
 *  - renderStep(alpha, frameDt) runs once per animation frame with the
 *    interpolation alpha and real (unscaled) frame time.
 *  - Timescale easing: setTimescaleTarget(s, easeRate) glides the global
 *    scale for slow motion in and out; sim dt is multiplied by it.
 */
export class Loop {
  constructor() {
    this.FIXED_DT = 1 / 60;         // 60 Hz simulation
    this.MAX_FRAME = 0.1;           // clamp raw frame time (s)
    this.MAX_STEPS = 5;             // max sim steps per frame
    this.accumulator = 0;
    this.timeScale = 1;
    this.timeScaleTarget = 1;
    this.timeScaleRate = 8;         // easing rate (1/s)
    this.elapsed = 0;               // scaled sim time (s)
    this.realElapsed = 0;           // wall time since start (s)
    this.running = false;
    this._last = 0;
    this._raf = 0;
    this.frameCount = 0;
    this.simFn = null;
    this.renderFn = null;
    this._tick = this._tick.bind(this);
  }

  /** Start the loop. simFn(dt) fixed-step, renderFn(alpha, frameDt) per raf. */
  start(simFn, renderFn) {
    this.simFn = simFn;
    this.renderFn = renderFn;
    if (this.running) return;
    this.running = true;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
  }

  /** Ease the global timescale towards a target (1 = normal, 0.22 = slowmo). */
  setTimescaleTarget(scale, rate) {
    this.timeScaleTarget = scale;
    if (rate !== undefined) this.timeScaleRate = rate;
  }

  /** Immediate timescale snap (used by the director on loop reset). */
  snapTimescale(scale) {
    this.timeScale = scale;
    this.timeScaleTarget = scale;
  }

  _tick(now) {
    if (!this.running) return;
    this._raf = requestAnimationFrame(this._tick);

    let frameDt = (now - this._last) / 1000;
    this._last = now;
    frameDt = clamp(frameDt, 0, this.MAX_FRAME);
    this.realElapsed += frameDt;

    // Ease timescale with real time so slow-mo eases in even while scaled.
    this.timeScale = damp(this.timeScale, this.timeScaleTarget, this.timeScaleRate, frameDt);

    const scaledDt = frameDt * this.timeScale;
    this.accumulator += scaledDt;

    let steps = 0;
    while (this.accumulator >= this.FIXED_DT && steps < this.MAX_STEPS) {
      if (this.simFn) this.simFn(this.FIXED_DT);
      this.accumulator -= this.FIXED_DT;
      this.elapsed += this.FIXED_DT;
      steps++;
    }
    // Drop backlog if we hit the step cap (prevents spiral of death).
    if (steps === this.MAX_STEPS) this.accumulator = 0;

    const alpha = this.accumulator / this.FIXED_DT;
    if (this.renderFn) this.renderFn(alpha, frameDt);
    this.frameCount++;
  }
}