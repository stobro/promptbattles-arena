export const TAU = Math.PI * 2;
export const EPSILON = 1e-6;

/** Deterministic Mulberry32 random stream. */
export class RNG {
  constructor(seed = 0x6d2b79f5) {
    this.seed = typeof seed === 'string' ? RNG.hashString(seed) : seed >>> 0;
    this.state = this.seed || 0x6d2b79f5;
  }

  static hashString(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(a, b) {
    return a + (b - a) * this.next();
  }

  int(a, b) {
    return Math.floor(this.range(a, b + 1));
  }

  pick(array) {
    return array.length ? array[this.int(0, array.length - 1)] : undefined;
  }

  chance(probability) {
    return this.next() < probability;
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  fork(salt = 0) {
    return new RNG((this.state ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0);
  }
}

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function saturate(v) {
  return clamp(v, 0, 1);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function inverseLerp(a, b, v) {
  return Math.abs(b - a) < EPSILON ? 0 : (v - a) / (b - a);
}

export function remap(v, inA, inB, outA, outB) {
  return lerp(outA, outB, saturate(inverseLerp(inA, inB, v)));
}

/** Frame-rate independent exponential approach. */
export function damp(a, b, lambda, dt) {
  return lerp(a, b, 1 - Math.exp(-lambda * dt));
}

export function smoothstep(a, b, v) {
  const t = saturate(inverseLerp(a, b, v));
  return t * t * (3 - 2 * t);
}

export function smootherstep(a, b, v) {
  const t = saturate(inverseLerp(a, b, v));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function easeOutCubic(t) {
  return 1 - Math.pow(1 - saturate(t), 3);
}

export function easeInOutCubic(t) {
  t = saturate(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  t = saturate(t);
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export function pingPong(t, length = 1) {
  const value = Math.abs(t) % (length * 2);
  return value <= length ? value : length * 2 - value;
}

export function wrap(value, length) {
  return ((value % length) + length) % length;
}

export function angleDelta(a, b) {
  return wrap(b - a + Math.PI, TAU) - Math.PI;
}

export function dampAngle(a, b, lambda, dt) {
  return a + angleDelta(a, b) * (1 - Math.exp(-lambda * dt));
}

/** Stable scalar hash in [-1, 1], suitable for procedural shaders and art. */
export function hashNoise(x, y = 0, z = 0) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return (n - Math.floor(n)) * 2 - 1;
}

export function valueNoise(x, y = 0, z = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const h000 = hashNoise(ix, iy, iz);
  const h100 = hashNoise(ix + 1, iy, iz);
  const h010 = hashNoise(ix, iy + 1, iz);
  const h110 = hashNoise(ix + 1, iy + 1, iz);
  const h001 = hashNoise(ix, iy, iz + 1);
  const h101 = hashNoise(ix + 1, iy, iz + 1);
  const h011 = hashNoise(ix, iy + 1, iz + 1);
  const h111 = hashNoise(ix + 1, iy + 1, iz + 1);

  const x00 = lerp(h000, h100, ux);
  const x10 = lerp(h010, h110, ux);
  const x01 = lerp(h001, h101, ux);
  const x11 = lerp(h011, h111, ux);
  return lerp(lerp(x00, x10, uy), lerp(x01, x11, uy), uz);
}

export function fbm(x, y = 0, z = 0, octaves = 4) {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let normalization = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * frequency, y * frequency, z * frequency) * amplitude;
    normalization += amplitude;
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return sum / Math.max(normalization, EPSILON);
}

export function randomDirection(rng, out) {
  const z = rng.range(-1, 1);
  const angle = rng.range(0, TAU);
  const radius = Math.sqrt(Math.max(0, 1 - z * z));
  if (out?.set) out.set(Math.cos(angle) * radius, z, Math.sin(angle) * radius);
  else {
    out.x = Math.cos(angle) * radius;
    out.y = z;
    out.z = Math.sin(angle) * radius;
  }
  return out;
}

function component(value, axis) {
  return Array.isArray(value) || ArrayBuffer.isView(value) ? value[axis] : value[['x', 'y', 'z'][axis]];
}

function setComponent(out, axis, value) {
  if (Array.isArray(out) || ArrayBuffer.isView(out)) out[axis] = value;
  else out[['x', 'y', 'z'][axis]] = value;
}

/** Accepts THREE.Box3-like objects or {min:[x,y,z], max:[x,y,z]}. */
export function closestPointOnAABB(point, box, out) {
  for (let axis = 0; axis < 3; axis++) {
    setComponent(out, axis, clamp(component(point, axis), component(box.min, axis), component(box.max, axis)));
  }
  return out;
}

export function pointInAABB(point, box, padding = 0) {
  for (let axis = 0; axis < 3; axis++) {
    const p = component(point, axis);
    if (p < component(box.min, axis) - padding || p > component(box.max, axis) + padding) return false;
  }
  return true;
}

export function distanceSquaredToAABB(point, box) {
  let distance = 0;
  for (let axis = 0; axis < 3; axis++) {
    const p = component(point, axis);
    const d = Math.max(component(box.min, axis) - p, 0, p - component(box.max, axis));
    distance += d * d;
  }
  return distance;
}

/** Catmull-Rom interpolation of scalar arrays, with clamped endpoints. */
export function catmullRomArray(points, t, out = []) {
  if (!points.length) return out;
  const scaled = saturate(t) * (points.length - 1);
  const i = Math.min(points.length - 2, Math.floor(scaled));
  const f = scaled - i;
  const p0 = points[Math.max(0, i - 1)];
  const p1 = points[i];
  const p2 = points[Math.min(points.length - 1, i + 1)];
  const p3 = points[Math.min(points.length - 1, i + 2)];
  const f2 = f * f;
  const f3 = f2 * f;
  for (let axis = 0; axis < p1.length; axis++) {
    out[axis] = 0.5 * (
      2 * p1[axis] +
      (-p0[axis] + p2[axis]) * f +
      (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * f2 +
      (-p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis]) * f3
    );
  }
  return out;
}