// Shared maths. Everything here is pure and allocation free unless noted.

export const TAU = Math.PI * 2;

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, v) {
  return a === b ? 0 : (v - a) / (b - a);
}

export function remap(v, a, b, c, d) {
  return c + (d - c) * clamp(invLerp(a, b, v), 0, 1);
}

// Works with a > b as well, which gives a falling edge.
export function smoothstep(a, b, v) {
  if (a === b) return v < a ? 0 : 1;
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Frame-rate independent exponential approach. Larger lambda = faster.
export function damp(current, target, lambda, dt) {
  return target + (current - target) * Math.exp(-lambda * dt);
}

// Same for angles in radians, always along the shorter way round.
export function dampAngle(current, target, lambda, dt) {
  let delta = (target - current) % TAU;
  if (delta > Math.PI) delta -= TAU;
  else if (delta < -Math.PI) delta += TAU;
  return current + delta * (1 - Math.exp(-lambda * dt));
}

export const ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t) => 0.5 - 0.5 * Math.cos(Math.PI * t),
  outBack: (t) => {
    const c = 1.70158;
    const u = t - 1;
    return 1 + (c + 1) * u * u * u + c * u * u;
  },
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  outElastic: (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (TAU / 3)) + 1;
  },
};

// Seeded random numbers (mulberry32). The same seed always gives the same day.
export class Rng {
  constructor(seed = 1) {
    this.state = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
    this.next();
  }

  // 0 <= value < 1
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(a, b) {
    return a + (b - a) * this.next();
  }

  // Whole number, both ends included.
  int(a, b) {
    return a + Math.floor(this.next() * (b - a + 1));
  }

  pick(array) {
    return array[Math.floor(this.next() * array.length)];
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
}

function hash2(ix, iy) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash3(ix, iy, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647 ^ 0x2545f491)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise, range -1..1.
export function noise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  const top = a + (b - a) * u;
  const bottom = c + (d - c) * u;
  return (top + (bottom - top) * v) * 2 - 1;
}

// Smooth value noise in three dimensions, range -1..1.
export function noise3(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const a0 = lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), u);
  const b0 = lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), u);
  const a1 = lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), u);
  const b1 = lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), u);
  return lerp(lerp(a0, b0, v), lerp(a1, b1, v), w) * 2 - 1;
}

// Layered noise, normalised to roughly -1..1.
export function fbm2(x, y, octaves = 4) {
  let sum = 0;
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise2(x, y) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
    x = x * 2.03 + 17.17;
    y = y * 2.03 + 9.73;
  }
  return total > 0 ? sum / total : 0;
}

// Damped spring. stiffness in 1/s^2, damping in 1/s. Substeps keep it stable.
export class Spring {
  constructor(stiffness = 120, damping = 14, value = 0) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  update(dt) {
    if (dt <= 0) return this.value;
    const count = Math.min(8, Math.ceil(dt / 0.008));
    const h = Math.min(dt, 0.1) / count;
    for (let i = 0; i < count; i++) {
      this.velocity += (this.target - this.value) * this.stiffness * h;
      this.velocity *= Math.exp(-this.damping * h);
      this.value += this.velocity * h;
    }
    return this.value;
  }

  kick(v) {
    this.velocity += v;
  }

  snap(value = this.target) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }
}