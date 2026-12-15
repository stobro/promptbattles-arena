// World convention: right-handed, +Y up, +Z toward the portrait camera.
// Flight coordinates are in metres, +X downrange, +Y up. Angles are radians.
// Simulation and animation times are seconds. No renderer dependency here.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}

export function saturate(x) {
  return clamp(x, 0, 1);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, x) {
  return a === b ? 0 : (x - a) / (b - a);
}

export function remap(x, a, b, c, d) {
  return lerp(c, d, invLerp(a, b, x));
}

export function smooth(a, b, x) {
  if (a === b) return x < a ? 0 : 1;
  const t = saturate(invLerp(a, b, x));
  return t * t * (3 - 2 * t);
}

export function smoother(a, b, x) {
  if (a === b) return x < a ? 0 : 1;
  const t = saturate(invLerp(a, b, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function damp(a, b, rate, dt) {
  return a + (b - a) * -Math.expm1(-Math.max(0, rate * dt));
}

export function dampAngle(a, b, rate, dt) {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return damp(a, a + delta, rate, dt);
}

export function pulse(t, center, width) {
  if (width <= 0) return t === center ? 1 : 0;
  return 1 - smoother(0, width, Math.abs(t - center));
}

// Integer avalanche hash. Accepts numeric seeds and stable textual stream names.
export function hash32(value) {
  let x;
  if (typeof value === 'string') {
    x = 2166136261;
    for (let i = 0; i < value.length; i++) {
      x = Math.imul(x ^ value.charCodeAt(i), 16777619);
    }
  } else {
    x = Number(value) | 0;
  }

  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

const UINT_SCALE = 1 / 4294967296;

// Callable random stream. Forks depend on the original seed, not draw order.
// In particular, changing a texture must never change an encounter.
export function createRandom(seed = 0x91e10da5) {
  const initial = hash32(seed);
  let state = initial;
  let spare = null;

  function next() {
    let x = state = (state + 0x6d2b79f5) >>> 0;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) * UINT_SCALE;
  }

  next.seed = initial;
  next.next = next;
  next.float = next.range = (a = 0, b = 1) => a + (b - a) * next();
  next.int = (a, b) => {
    if (b === undefined) {
      b = a - 1;
      a = 0;
    }
    return Math.floor(next() * (b - a + 1)) + a;
  };
  next.signed = () => next() * 2 - 1;
  next.sign = () => next() < 0.5 ? -1 : 1;
  next.chance = probability => next() < probability;
  next.pick = items => items[Math.floor(next() * items.length)];
  next.angle = () => next() * TAU;

  next.gaussian = (mean = 0, deviation = 1) => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return mean + deviation * value;
    }
    const r = Math.sqrt(-2 * Math.log(Math.max(1e-12, next())));
    const a = next() * TAU;
    spare = r * Math.sin(a);
    return mean + deviation * r * Math.cos(a);
  };

  // Accepts [{value, weight}], [[value, weight]], or (items, weights).
  next.weighted = (items, weights) => {
    if (!items.length) return undefined;
    const weight = i => Math.max(0, weights
      ? weights[i] ?? 0
      : Array.isArray(items[i]) ? items[i][1] : items[i].weight ?? 1);
    const value = i => weights
      ? items[i]
      : Array.isArray(items[i]) ? items[i][0] : items[i].value ?? items[i];

    let sum = 0;
    for (let i = 0; i < items.length; i++) sum += weight(i);
    if (sum <= 0) return value(0);

    let n = next() * sum;
    for (let i = 0; i < items.length; i++) {
      n -= weight(i);
      if (n < 0) return value(i);
    }
    return value(items.length - 1);
  };

  next.shuffle = items => {
    for (let i = items.length - 1; i > 0; i--) {
      const j = next.int(0, i);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  };

  next.fork = name => createRandom(hash32(initial ^ hash32(name)));
  next.getState = () => ({ state, spare });
  next.setState = snapshot => {
    state = snapshot.state >>> 0;
    spare = snapshot.spare ?? null;
    return next;
  };
  next.reset = () => {
    state = initial;
    spare = null;
    return next;
  };

  return next;
}

function lattice(x, y, seed) {
  return hash32(
    Math.imul(x, 0x1f123bb5) ^
    Math.imul(y, 0x5f356495) ^
    seed
  ) * (2 * UINT_SCALE) - 1;
}

function wrapIndex(i, period) {
  return period > 0 ? ((i % period) + period) % period : i;
}

// Smooth value noise in [-1, 1]. Optional integer periods make seamless tiles.
export function noise1(x, seed = 0, period = 0) {
  const i = Math.floor(x);
  const f = smoother(0, 1, x - i);
  const s = typeof seed === 'string' ? hash32(seed) : seed;
  return lerp(
    lattice(wrapIndex(i, period), 0, s),
    lattice(wrapIndex(i + 1, period), 0, s),
    f
  );
}

export function noise2(x, y, seed = 0, periodX = 0, periodY = periodX) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoother(0, 1, x - ix);
  const fy = smoother(0, 1, y - iy);
  const x0 = wrapIndex(ix, periodX);
  const x1 = wrapIndex(ix + 1, periodX);
  const y0 = wrapIndex(iy, periodY);
  const y1 = wrapIndex(iy + 1, periodY);
  const s = typeof seed === 'string' ? hash32(seed) : seed;

  return lerp(
    lerp(lattice(x0, y0, s), lattice(x1, y0, s), fx),
    lerp(lattice(x0, y1, s), lattice(x1, y1, s), fx),
    fy
  );
}

const keyTime = key => key.time ?? key.t ?? key[0];
const keyValue = key => key.value ?? key.v ?? key[1];

// Scalar Hermite keyframes: [time, value, interpolation] or
// {time, value, ease, inTangent, outTangent}. Ease belongs to the starting key.
export function sampleCurve(keys, t) {
  const n = keys.length;
  if (!n) return 0;
  if (n === 1 || t <= keyTime(keys[0])) return keyValue(keys[0]);
  if (t >= keyTime(keys[n - 1])) return keyValue(keys[n - 1]);

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (keyTime(keys[mid]) <= t) lo = mid;
    else hi = mid;
  }

  const a = keys[lo];
  const b = keys[hi];
  const av = keyValue(a);
  const bv = keyValue(b);
  const span = keyTime(b) - keyTime(a);
  if (span <= 0) return bv;

  let u = (t - keyTime(a)) / span;
  const ease = a.ease ?? a[2] ?? 'smooth';

  if (ease === 'step' || ease === 'hold') return av;
  if (ease === 'linear') return lerp(av, bv, u);
  if (ease === 'smoother') return lerp(av, bv, smoother(0, 1, u));
  if (ease === 'in') return lerp(av, bv, u * u);
  if (ease === 'out') return lerp(av, bv, 1 - (1 - u) ** 2);
  if (typeof ease === 'function') return lerp(av, bv, ease(u));

  if (ease === 'cubic' || a.outTangent != null || b.inTangent != null) {
    const prev = keys[Math.max(0, lo - 1)];
    const next = keys[Math.min(n - 1, hi + 1)];
    const m0 = a.outTangent ??
      (bv - keyValue(prev)) / Math.max(1e-8, keyTime(b) - keyTime(prev));
    const m1 = b.inTangent ??
      (keyValue(next) - av) / Math.max(1e-8, keyTime(next) - keyTime(a));
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * av +
      (u3 - 2 * u2 + u) * span * m0 +
      (-2 * u3 + 3 * u2) * bv +
      (u3 - u2) * span * m1;
  }

  return lerp(av, bv, u * u * (3 - 2 * u));
}

// Exact integration of a damped harmonic oscillator with a constant target.
// state = {value, velocity}; frequency is in Hz; damping = 1 is critical.
export function spring(state, target, frequency, damping, dt) {
  const value = state.value ?? state.x ?? target;
  const velocity = state.velocity ?? state.v ?? 0;
  if (dt <= 0) return value;

  const w = TAU * Math.max(0, frequency);
  const z = Math.max(0, damping);
  const x = value - target;
  let y;
  let v;

  if (w < 1e-7) {
    y = x + velocity * dt;
    v = velocity;
  } else if (Math.abs(z - 1) < 1e-4) {
    const e = Math.exp(-w * dt);
    const b = velocity + w * x;
    y = (x + b * dt) * e;
    v = (velocity - w * b * dt) * e;
  } else if (z < 1) {
    const a = w * z;
    const b = w * Math.sqrt(1 - z * z);
    const e = Math.exp(-a * dt);
    const c = Math.cos(b * dt);
    const s = Math.sin(b * dt) / b;
    y = e * (x * c + (velocity + a * x) * s);
    v = e * (velocity * c - (a * velocity + w * w * x) * s);
  } else {
    const root = Math.sqrt(z * z - 1);
    const r1 = -w / (z + root);
    const r2 = -w * (z + root);
    const c1 = (velocity - r2 * x) / (r1 - r2);
    const c2 = x - c1;
    const e1 = c1 * Math.exp(r1 * dt);
    const e2 = c2 * Math.exp(r2 * dt);
    y = e1 + e2;
    v = r1 * e1 + r2 * e2;
  }

  state.value = target + y;
  state.velocity = v;
  if ('x' in state) state.x = state.value;
  if ('v' in state) state.v = v;
  return state.value;
}

// Small circular arenas for transient calculation results. Do not retain
// references across frames; persistent simulation objects own their storage.
const v2Pool = Array.from({ length: 64 }, () => ({ x: 0, y: 0 }));
const v3Pool = Array.from({ length: 64 }, () => ({ x: 0, y: 0, z: 0 }));
const listPool = Array.from({ length: 16 }, () => []);
let i2 = 0;
let i3 = 0;
let il = 0;

export const scratch = {
  v2(x = 0, y = 0) {
    const p = v2Pool[i2++ & 63];
    p.x = x;
    p.y = y;
    return p;
  },

  v3(x = 0, y = 0, z = 0) {
    const p = v3Pool[i3++ & 63];
    p.x = x;
    p.y = y;
    p.z = z;
    return p;
  },

  list() {
    const result = listPool[il++ & 15];
    result.length = 0;
    return result;
  },

  normalize2(x, y, out) {
    out ??= this.v2();
    const length = Math.hypot(x, y);
    const k = length > 1e-9 ? 1 / length : 0;
    out.x = x * k;
    out.y = y * k;
    return out;
  },

  mix3(a, b, t, out) {
    out ??= this.v3();
    out.x = lerp(a.x, b.x, t);
    out.y = lerp(a.y, b.y, t);
    out.z = lerp(a.z, b.z, t);
    return out;
  },

  reset() {
    i2 = i3 = il = 0;
  }
};