// HOME BY SIX — foundations with no rendering dependency:
// math helpers, easing, seeded random numbers, event bus, object pool, timers and the Clock.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

// ------------------------------------------------------------------ math
export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, v) {
  return a === b ? 0 : (v - a) / (b - a);
}

// Maps v from [a, b] to [c, d], clamped to the output range.
export function remap(v, a, b, c, d) {
  return lerp(c, d, clamp01(invLerp(a, b, v)));
}

export function smoothstep(a, b, v) {
  const t = clamp01(invLerp(a, b, v));
  return t * t * (3 - 2 * t);
}

// Frame-rate independent exponential approach: larger lambda = faster.
export function damp(a, b, lambda, dt) {
  return a + (b - a) * (1 - Math.exp(-lambda * dt));
}

// Moves a towards b by at most step.
export function approach(a, b, step) {
  return a < b ? Math.min(a + step, b) : Math.max(a - step, b);
}

// Wraps an angle to (-PI, PI].
export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

export function dampAngle(a, b, lambda, dt) {
  return a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));
}

export function sign(v) {
  return v < 0 ? -1 : v > 0 ? 1 : 0;
}

// 0 -> 1 -> 0 triangle over t in [0, 1].
export function pingPong(t) {
  t = t - Math.floor(t);
  return t < 0.5 ? t * 2 : 2 - t * 2;
}

// A bump that rises over `attack` and falls over the rest of [0, 1].
export function pulse(t, attack = 0.2) {
  if (t <= 0 || t >= 1) return 0;
  return t < attack ? t / attack : 1 - (t - attack) / (1 - attack);
}

export function dist2(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

// Critically damped spring. state = {x, v}; returns state.x.
export function spring(state, target, stiffness, damping, dt) {
  const a = (target - state.x) * stiffness - state.v * damping;
  state.v += a * dt;
  state.x += state.v * dt;
  return state.x;
}

// Mixes two 0xRRGGBB colours in sRGB space (for UI and data, not for lighting).
export function lerpHex(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = Math.round(lerp(ar, br, t));
  const g = Math.round(lerp(ag, bg, t));
  const bl = Math.round(lerp(ab, bb, t));
  return (r << 16) | (g << 8) | bl;
}

export function hexToCss(hex) {
  return '#' + (hex & 0xffffff).toString(16).padStart(6, '0');
}

// Minutes since midnight -> '4:47 PM'.
export function fmtClock(minutes) {
  let m = Math.floor(minutes);
  m = ((m % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const pm = h24 >= 12;
  let h = h24 % 12;
  if (h === 0) h = 12;
  return h + ':' + (mm < 10 ? '0' : '') + mm + (pm ? ' PM' : ' AM');
}

// Index of the entry of a [{t0, t1}] list that contains t, or -1.
export function findSpan(list, t) {
  for (let i = 0; i < list.length; i++) {
    if (t >= list[i].t0 && t < list[i].t1) return i;
  }
  return -1;
}

// ------------------------------------------------------------------ easing (t in 0..1)
export const ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  outElastic: (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const c4 = TAU / 3;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
  },
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inExpo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  outBounce: (t) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  }
};

// ------------------------------------------------------------------ seeded random (mulberry32)
export class RNG {
  constructor(seed = 1) {
    this.seed(seed);
  }

  seed(seed) {
    this._s = (seed >>> 0) || 0x9e3779b9;
    return this;
  }

  // [0, 1)
  next() {
    let t = (this._s = (this._s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // [a, b)
  range(a, b) {
    return a + (b - a) * this.next();
  }

  // integer in [a, b], both inclusive
  int(a, b) {
    return a + Math.floor(this.next() * (b - a + 1));
  }

  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  chance(p) {
    return this.next() < p;
  }

  // roughly normal, mean 0, standard deviation about 1
  gauss() {
    return (this.next() + this.next() + this.next() + this.next() - 2) * 1.7320508;
  }

  // picks a key of {key: weight}
  weighted(table) {
    let total = 0;
    for (const k in table) total += table[k];
    let r = this.next() * total;
    let last = null;
    for (const k in table) {
      last = k;
      r -= table[k];
      if (r <= 0) return k;
    }
    return last;
  }

  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }

  fork() {
    return new RNG(Math.floor(this.next() * 4294967296));
  }
}

// ------------------------------------------------------------------ event bus
// Listener lists are copy-on-write, so emitting allocates nothing and listeners may
// subscribe or unsubscribe while an event is being delivered.
export class Bus {
  constructor() {
    this._map = new Map();
  }

  on(evt, fn) {
    const list = this._map.get(evt);
    this._map.set(evt, list ? list.concat(fn) : [fn]);
    return () => this.off(evt, fn);
  }

  once(evt, fn) {
    const off = this.on(evt, (payload) => {
      off();
      fn(payload);
    });
    return off;
  }

  off(evt, fn) {
    const list = this._map.get(evt);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i < 0) return;
    const next = list.slice();
    next.splice(i, 1);
    this._map.set(evt, next);
  }

  emit(evt, payload) {
    const list = this._map.get(evt);
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](payload);
      } catch (err) {
        console.error('[bus] listener for "' + evt + '" failed:', err);
      }
    }
  }

  clear() {
    this._map.clear();
  }
}

// ------------------------------------------------------------------ object pool
export class Pool {
  constructor(factory, reset = null, prewarm = 0) {
    this._factory = factory;
    this._reset = reset;
    this._free = [];
    this.live = 0;
    this.created = 0;
    for (let i = 0; i < prewarm; i++) {
      const o = this._make();
      o.__pooled = true;
      this._free.push(o);
    }
  }

  _make() {
    this.created++;
    return this._factory();
  }

  get() {
    const o = this._free.length ? this._free.pop() : this._make();
    o.__pooled = false;
    this.live++;
    return o;
  }

  release(o) {
    if (!o || o.__pooled) return;
    if (this._reset) this._reset(o);
    o.__pooled = true;
    this._free.push(o);
    if (this.live > 0) this.live--;
  }
}

// ------------------------------------------------------------------ delayed calls in game time
export class Timers {
  constructor() {
    this._items = [];
  }

  // Calls fn after sec seconds of the time base that update() is fed. Returns a cancel function.
  after(sec, fn) {
    const item = { t: sec, fn, dead: false };
    this._items.push(item);
    return () => {
      item.dead = true;
    };
  }

  update(dt) {
    const items = this._items;
    const n = items.length;
    for (let i = 0; i < n; i++) {
      const it = items[i];
      if (it.dead) continue;
      it.t -= dt;
      if (it.t <= 0) {
        it.dead = true;
        try {
          it.fn();
        } catch (err) {
          console.error('[timers] callback failed:', err);
        }
      }
    }
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].dead) {
        items[i] = items[items.length - 1];
        items.pop();
      }
    }
  }

  clear() {
    this._items.length = 0;
  }

  get count() {
    return this._items.length;
  }
}

// ------------------------------------------------------------------ clock
// Turns requestAnimationFrame timestamps into fixed 60 Hz steps.
//   time   game time in seconds (advances only through fixed steps, so it slows in slow motion)
//   real   unscaled seconds since the clock was created (for the director, camera and UI)
//   scale  current time scale (1 = normal); ramps towards the target set by setTimeScale
//   frame  number of ticks so far
// tick() returns one reused object:
//   steps    fixed steps to run this frame
//   dt       length of one fixed step (1/60 s)
//   realDt   real seconds since the previous tick, clamped
//   frameDt  scaled seconds this frame (0 while paused or in hit-stop) for per-frame visuals
//   alpha    fraction of a step left in the accumulator, for interpolation
export class Clock {
  constructor(fixedDt = 1 / 60, maxSteps = 5, maxFrame = 0.1) {
    this.fixedDt = fixedDt;
    this.maxSteps = maxSteps;
    this.maxFrame = maxFrame;
    this.time = 0;
    this.real = 0;
    this.scale = 1;
    this.frame = 0;
    this.paused = false;
    this._last = -1;
    this._acc = 0;
    this._target = 1;
    this._rampLeft = 0;
    this._hitStop = 0;
    this._out = { steps: 0, dt: fixedDt, realDt: 0, frameDt: 0, alpha: 0 };
  }

  tick(nowMs) {
    const out = this._out;
    if (this._last < 0) this._last = nowMs;
    let realDt = (nowMs - this._last) / 1000;
    this._last = nowMs;
    if (!(realDt > 0)) realDt = 0;
    if (realDt > this.maxFrame) realDt = this.maxFrame;   // a tab switch never causes a spiral
    this.real += realDt;
    this.frame++;

    // time scale ramp, in real time
    if (this._rampLeft > 0) {
      const k = realDt >= this._rampLeft ? 1 : realDt / this._rampLeft;
      this.scale += (this._target - this.scale) * k;
      this._rampLeft -= realDt;
      if (this._rampLeft <= 0) {
        this._rampLeft = 0;
        this.scale = this._target;
      }
    }

    let eff = this.scale;
    if (this.paused) {
      eff = 0;
    } else if (this._hitStop > 0) {
      this._hitStop -= realDt;
      eff = 0;
    }

    const scaled = realDt * eff;
    this._acc += scaled;
    let steps = Math.floor(this._acc / this.fixedDt + 1e-6);
    if (steps > this.maxSteps) {
      steps = this.maxSteps;
      this._acc = 0;                                      // drop the backlog instead of chasing it
    } else {
      this._acc -= steps * this.fixedDt;
      if (this._acc < 0) this._acc = 0;
    }
    this.time += steps * this.fixedDt;

    out.steps = steps;
    out.dt = this.fixedDt;
    out.realDt = realDt;
    out.frameDt = scaled;
    out.alpha = this._acc / this.fixedDt;
    return out;
  }

  // Ramps the time scale to target over rampSec real seconds (0 = at once).
  setTimeScale(target, rampSec = 0) {
    this._target = target < 0 ? 0 : target;
    if (rampSec > 0) {
      this._rampLeft = rampSec;
    } else {
      this._rampLeft = 0;
      this.scale = this._target;
    }
  }

  get targetScale() {
    return this._target;
  }

  // Freezes game time for a moment on heavy impacts.
  hitStop(sec) {
    if (sec > this._hitStop) this._hitStop = sec > 0.25 ? 0.25 : sec;
  }

  get inHitStop() {
    return this._hitStop > 0;
  }

  // Forget the time that passed since the last tick (after the tab was hidden).
  skip() {
    this._last = -1;
  }

  // Restarts game time. The real-time channel keeps running.
  reset() {
    this.time = 0;
    this.frame = 0;
    this.scale = 1;
    this.paused = false;
    this._target = 1;
    this._rampLeft = 0;
    this._hitStop = 0;
    this._acc = 0;
    this._last = -1;
  }
}