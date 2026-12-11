export const TAU = Math.PI * 2;
export const HALF_PI = Math.PI * 0.5;
export const EPSILON = 1e-8;

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function saturate(value) {
  return clamp(value, 0, 1);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function inverseLerp(a, b, value) {
  return Math.abs(b - a) < EPSILON ? 0 : (value - a) / (b - a);
}

export function smoothstep(a, b, value) {
  const t = saturate(inverseLerp(a, b, value));
  return t * t * (3 - 2 * t);
}

export function smootherstep(a, b, value) {
  const t = saturate(inverseLerp(a, b, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function approach(value, target, delta) {
  const amount = Math.max(0, delta);
  if (value < target) return Math.min(value + amount, target);
  return Math.max(value - amount, target);
}

export function damp(value, target, rate, dt) {
  return lerp(value, target, -Math.expm1(-Math.max(0, rate * dt)));
}

export function wrap(value, period) {
  if (period === 0) return 0;
  const p = Math.abs(period);
  return ((value % p) + p) % p;
}

export function angleDelta(a, b) {
  return wrap(b - a + Math.PI, TAU) - Math.PI;
}

export function lerpAngle(a, b, t) {
  return a + angleDelta(a, b) * t;
}

export function easeInOut(t) {
  t = saturate(t);
  return t < 0.5
    ? 4 * t * t * t
    : 1 - Math.pow(-2 * t + 2, 3) * 0.5;
}

export function easeOutBack(t) {
  const u = saturate(t) - 1;
  return 1 + 2.70158 * u * u * u + 1.70158 * u * u;
}

// A single smooth pulse centered in the normalized interval.
export function pulse(t, width = 1) {
  if (width <= 0) return 0;
  const d = Math.abs(t - 0.5) * 2 / width;
  return 1 - smoothstep(0, 1, d);
}

// Integer avalanche hash. Values are always returned as unsigned integers.
export function hash32(n) {
  n |= 0;
  n ^= n >>> 16;
  n = Math.imul(n, 0x7feb352d);
  n ^= n >>> 15;
  n = Math.imul(n, 0x846ca68b);
  n ^= n >>> 16;
  return n >>> 0;
}

export function hash2(x, y, seed = 0) {
  const a = Math.imul(x | 0, 0x1f123bb5);
  const b = Math.imul(y | 0, 0x5f356495);
  return hash32(a ^ b ^ hash32(seed));
}

function signedHash(value) {
  return value / 2147483648 - 1;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// Smooth value noise in approximately [-1, 1].
export function noise1(x, seed = 0) {
  const i = Math.floor(x);
  const t = fade(x - i);
  const a = signedHash(hash2(i, 0, seed));
  const b = signedHash(hash2(i + 1, 0, seed));
  return lerp(a, b, t);
}

export function noise2(x, y, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const tx = fade(x - ix);
  const ty = fade(y - iy);

  const a = signedHash(hash2(ix, iy, seed));
  const b = signedHash(hash2(ix + 1, iy, seed));
  const c = signedHash(hash2(ix, iy + 1, seed));
  const d = signedHash(hash2(ix + 1, iy + 1, seed));

  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}

export function fbm(x, y, octaves = 5, seed = 0) {
  let amplitude = 1;
  let sum = 0;
  let weight = 0;

  for (let i = 0; i < octaves; i++) {
    sum += noise2(x, y, seed + i * 1013) * amplitude;
    weight += amplitude;

    // Rotation reduces visible alignment of successive octaves.
    const nx = (x * 0.8 - y * 0.6) * 2.03 + 17.17;
    const ny = (x * 0.6 + y * 0.8) * 2.03 - 9.31;
    x = nx;
    y = ny;
    amplitude *= 0.5;
  }

  return weight ? sum / weight : 0;
}

// Callable deterministic PRNG with serializable state. Forks do not advance
// the parent, allowing scenery generation to remain independent of gameplay.
export function createRng(seed = 1) {
  const initialSeed = hash32(seed);
  let state = initialSeed;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  next.next = next;
  next.float = next;
  next.range = (min, max) => lerp(min, max, next());

  next.int = (min, max) => {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    return lo + Math.floor(next() * (hi - lo + 1));
  };

  next.sign = () => next() < 0.5 ? -1 : 1;
  next.chance = probability => next() < saturate(probability);
  next.pick = array => array.length
    ? array[Math.floor(next() * array.length)]
    : undefined;

  next.shuffle = array => {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  };

  next.fork = salt => createRng(hash32(initialSeed ^ hash32(salt)));
  next.getState = () => state;
  next.setState = value => {
    state = value >>> 0;
    return next;
  };

  next.reset = () => {
    state = initialSeed;
    return next;
  };

  return next;
}

export function length(x, y) {
  return Math.hypot(x, y);
}

export function normalize(x, y) {
  const magnitude = Math.hypot(x, y);
  if (magnitude < EPSILON) return { x: 0, y: 0 };
  return { x: x / magnitude, y: y / magnitude };
}

export function rotate(x, y, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: x * c - y * s, y: x * s + y * c };
}

function cross(ax, ay, bx, by) {
  return ax * by - ay * bx;
}

// Returns the first intersection along AB, including collinear overlaps.
export function segmentIntersection(a, b, c, d) {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const qx = c.x - a.x;
  const qy = c.y - a.y;
  const denominator = cross(rx, ry, sx, sy);

  if (Math.abs(denominator) < EPSILON) {
    if (Math.abs(cross(qx, qy, rx, ry)) > EPSILON) return null;

    const rr = rx * rx + ry * ry;
    const ss = sx * sx + sy * sy;

    if (rr < EPSILON) {
      if (pointSegmentDistance(a, c, d) > EPSILON) return null;
      const u = ss < EPSILON
        ? 0
        : clamp(((a.x - c.x) * sx + (a.y - c.y) * sy) / ss, 0, 1);
      return { x: a.x, y: a.y, t: 0, u };
    }

    const t0 = (qx * rx + qy * ry) / rr;
    const t1 = t0 + (sx * rx + sy * ry) / rr;
    const low = Math.max(0, Math.min(t0, t1));
    const high = Math.min(1, Math.max(t0, t1));

    if (low > high + EPSILON) return null;

    const t = saturate(low);
    const x = a.x + t * rx;
    const y = a.y + t * ry;
    const u = ss < EPSILON
      ? 0
      : saturate(((x - c.x) * sx + (y - c.y) * sy) / ss);

    return { x, y, t, u };
  }

  const t = cross(qx, qy, sx, sy) / denominator;
  const u = cross(qx, qy, rx, ry) / denominator;

  if (
    t < -EPSILON || t > 1 + EPSILON ||
    u < -EPSILON || u > 1 + EPSILON
  ) return null;

  return {
    x: a.x + rx * saturate(t),
    y: a.y + ry * saturate(t),
    t: saturate(t),
    u: saturate(u)
  };
}

export function pointSegmentDistance(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const denominator = dx * dx + dy * dy;

  if (denominator < EPSILON) {
    return Math.hypot(point.x - a.x, point.y - a.y);
  }

  const t = saturate(
    ((point.x - a.x) * dx + (point.y - a.y) * dy) / denominator
  );

  return Math.hypot(
    point.x - (a.x + dx * t),
    point.y - (a.y + dy * t)
  );
}

// Supports both edge-based bounds and {x,y,width,height} rectangles.
export function aabbOverlap(a, b) {
  const al = a.left ?? a.x;
  const at = a.top ?? a.y;
  const ar = a.right ?? al + (a.width ?? a.w);
  const ab = a.bottom ?? at + (a.height ?? a.h);

  const bl = b.left ?? b.x;
  const bt = b.top ?? b.y;
  const br = b.right ?? bl + (b.width ?? b.w);
  const bb = b.bottom ?? bt + (b.height ?? b.h);

  return al < br && ar > bl && at < bb && ab > bt;
}