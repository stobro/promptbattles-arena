/**
 * Simulation conventions:
 *   x increases right, y increases down; positions are in native pixels.
 *   Angles are turns, positive clockwise. A turn of zero points right.
 *   Bounds are {x, y, w, h}, with nonnegative extents. Touching edges
 *   do not overlap. A face contact is a physics query, not an overlap.
 *
 * Nothing here consults the clock or Math.random().
 */

const U32_SPAN = 0x100000000;
const UNIT_U32 = 1 / U32_SPAN;

function avalanche(x) {
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

// Integer coordinates (including negative chunk indices) and string IDs can
// both be used as keys. Hash UTF-16 code units rather than locale encodings.
function word(value) {
  if (typeof value !== 'string') return value >>> 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  }
  return avalanche(h ^ value.length);
}

export function hash32(a, b = 0, c = 0) {
  let h = word(a) ^ 0x9e3779b9;
  h = Math.imul(h ^ word(b), 0x85ebca6b);
  h = (h << 13) | (h >>> 19);
  h = Math.imul(h ^ word(c), 0xc2b2ae35);
  return avalanche(h);
}

/**
 * A small Weyl-sequence generator with an integer output mixer. Zero is
 * a valid state. Store {seed, state} in snapshots; reconstruct with
 * makeRng(seed), then assign state. Forks depend on the original seed,
 * never on how many samples have already been consumed.
 *
 * float() is [0,1); range(lo,hi) is [lo,hi); int(lo,hi) includes hi.
 */
export function makeRng(seed = 0) {
  const root = word(seed);
  let cursor = root;

  function u32() {
    cursor = (cursor + 0x9e3779b9) >>> 0;
    return avalanche(cursor);
  }

  function float() {
    return u32() * UNIT_U32;
  }

  function int(lo, hi) {
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi)) {
      throw new TypeError('Integer draw requires integer bounds');
    }
    const span = hi - lo + 1;
    if (span < 1 || span > U32_SPAN) {
      throw new RangeError('Integer draw outside 32-bit span');
    }
    // Rejection avoids weighting the first few loot entries more heavily.
    const limit = U32_SPAN - (U32_SPAN % span);
    let n = u32();
    while (n >= limit) n = u32();
    return lo + (n % span);
  }

  return {
    get seed() { return root; },
    get state() { return cursor; },
    set state(n) { cursor = n >>> 0; },
    u32,
    float,
    int,
    range(lo, hi) {
      return lo + (hi - lo) * float();
    },
    chance(probability) {
      return float() < probability;
    },
    pick(sequence) {
      return sequence.length ? sequence[int(0, sequence.length - 1)] : undefined;
    },
    shuffle(sequence) {
      for (let i = sequence.length - 1; i > 0; i--) {
        const j = int(0, i);
        const tmp = sequence[j];
        sequence[j] = sequence[i];
        sequence[i] = tmp;
      }
      return sequence;
    },
    fork(label, index = 0) {
      return makeRng(hash32(root, label, index));
    }
  };
}

export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

// Intentionally unclamped: supports a small amount of look-ahead for AI.
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

const TABLE_BITS = 12;
const TABLE_SIZE = 1 << TABLE_BITS;
const TABLE_MASK = TABLE_SIZE - 1;
const QUARTER = TABLE_SIZE >>> 2;
const sine = new Float64Array(TABLE_SIZE + 1);

// Mirror one quadrant, so a flipped joint has the exact negative offset
// of its partner. Set cardinal entries exactly (important for straight casts).
for (let i = 0; i <= QUARTER; i++) {
  const s = i === QUARTER ? 1 : Math.sin(i * (Math.PI / 2) / QUARTER);
  sine[i] = s;
  sine[2 * QUARTER - i] = s;
  sine[2 * QUARTER + i] = -s;
  sine[4 * QUARTER - i] = -s;
}
sine[0] = sine[2 * QUARTER] = sine[TABLE_SIZE] = 0;

function sampleSine(turns, offset) {
  const f = (turns - Math.floor(turns)) * TABLE_SIZE;
  const base = Math.floor(f);
  const i = (base + offset) & TABLE_MASK;
  return sine[i] + (sine[i + 1] - sine[i]) * (f - base);
}

export function sinTurn(t) {
  return sampleSine(t, 0);
}

export function cosTurn(t) {
  return sampleSine(t, QUARTER);
}

/**
 * Squared distance to the finite segment, not its infinite line.
 * A coincident pair of sockets is a valid, zero-length weapon segment.
 */
export function segmentDistanceSq(a, b, p) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const px = p.x - a.x;
  const py = p.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 0) t = clamp((px * dx + py * dy) / len2, 0, 1);
  const ex = px - t * dx;
  const ey = py - t * dy;
  return ex * ex + ey * ey;
}

export function overlap(a, b) {
  return a.w > 0 && b.w > 0 && a.h > 0 && b.h > 0 &&
    a.x < b.x + b.w && a.x + a.w > b.x &&
    a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Canvas affine order: {a,b,c,d,e,f} or a six-number array in that
 * order. out may be reused; transform points, not normals, with this.
 */
export function transformPoint(matrix, x, y, out = {}) {
  if (matrix.a !== undefined) {
    out.x = matrix.a * x + matrix.c * y + matrix.e;
    out.y = matrix.b * x + matrix.d * y + matrix.f;
  } else {
    out.x = matrix[0] * x + matrix[2] * y + matrix[4];
    out.y = matrix[1] * x + matrix[3] * y + matrix[5];
  }
  return out;
}