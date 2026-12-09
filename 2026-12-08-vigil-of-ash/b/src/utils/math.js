/**
 * Deterministic PRNG, 2D vector and affine matrix mathematics,
 * spline/bezier curve evaluators for chain physics, collision geometry,
 * and easing functions for 16-bit gothic platformer action.
 */

export const PI = Math.PI;
export const TWO_PI = Math.PI * 2;
export const HALF_PI = Math.PI * 0.5;
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function inverseLerp(a, b, v) {
  if (Math.abs(b - a) < 1e-8) return 0;
  return clamp((v - a) / (b - a), 0, 1);
}

export function remap(inMin, inMax, outMin, outMax, v) {
  const t = inverseLerp(inMin, inMax, v);
  return lerp(outMin, outMax, t);
}

export function smoothstep(a, b, t) {
  const x = clamp((t - a) / (b - a || 1), 0, 1);
  return x * x * (3 - 2 * x);
}

export function smootherstep(a, b, t) {
  const x = clamp((t - a) / (b - a || 1), 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

export function easeInQuad(t) {
  return t * t;
}

export function easeOutQuad(t) {
  return t * (2 - t);
}

export function easeInOutQuad(t) {
  return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
}

export function easeInCubic(t) {
  return t * t * t;
}

export function easeOutCubic(t) {
  const u = t - 1;
  return u * u * u + 1;
}

export function easeOutBack(t, overshoot = 1.70158) {
  const u = t - 1;
  return u * u * ((overshoot + 1) * u + overshoot) + 1;
}

export function approach(current, target, maxDelta) {
  if (current < target) {
    return Math.min(current + maxDelta, target);
  }
  if (current > target) {
    return Math.max(current - maxDelta, target);
  }
  return target;
}

export function wrapAngle(angle) {
  let a = (angle + PI) % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a - PI;
}

export function lerpAngle(a, b, t) {
  const diff = wrapAngle(b - a);
  return a + diff * t;
}

export function snapToPixel(v) {
  return Math.round(v);
}

export function hash2D(x, y, seed = 1337) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/**
 * Mulberry32 / Xorshift deterministic pseudo-random number generator.
 */
export class SeededRandom {
  constructor(seed = 0x1991C457) {
    this.initialSeed = seed >>> 0;
    this.state = this.initialSeed || 1;
  }

  reset(seed = this.initialSeed) {
    this.initialSeed = seed >>> 0;
    this.state = this.initialSeed || 1;
  }

  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min, max) {
    return min + this.next() * (max - min);
  }

  int(min, maxInclusive) {
    return Math.floor(min + this.next() * (maxInclusive - min + 1));
  }

  chance(probability = 0.5) {
    return this.next() < probability;
  }

  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }

  pick(array) {
    if (!array || array.length === 0) return null;
    return array[Math.floor(this.next() * array.length)];
  }

  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
}

/**
 * 2D Vector class with chainable and non-allocating operations.
 */
export class Vec2 {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }

  set(x, y) {
    this.x = x;
    this.y = y;
    return this;
  }

  copy(v) {
    this.x = v.x;
    this.y = v.y;
    return this;
  }

  clone() {
    return new Vec2(this.x, this.y);
  }

  add(v) {
    this.x += v.x;
    this.y += v.y;
    return this;
  }

  addXY(x, y) {
    this.x += x;
    this.y += y;
    return this;
  }

  sub(v) {
    this.x -= v.x;
    this.y -= v.y;
    return this;
  }

  subXY(x, y) {
    this.x -= x;
    this.y -= y;
    return this;
  }

  scale(s) {
    this.x *= s;
    this.y *= s;
    return this;
  }

  dot(v) {
    return this.x * v.x + this.y * v.y;
  }

  cross(v) {
    return this.x * v.y - this.y * v.x;
  }

  lengthSq() {
    return this.x * this.x + this.y * this.y;
  }

  length() {
    return Math.hypot(this.x, this.y);
  }

  normalize() {
    const len = this.length();
    if (len > 1e-8) {
      this.x /= len;
      this.y /= len;
    } else {
      this.x = 0;
      this.y = 0;
    }
    return this;
  }

  distanceTo(v) {
    return Math.hypot(this.x - v.x, this.y - v.y);
  }

  distanceToSq(v) {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    return dx * dx + dy * dy;
  }

  angle() {
    return Math.atan2(this.y, this.x);
  }

  rotate(radians) {
    const c = Math.cos(radians);
    const s = Math.sin(radians);
    const nx = this.x * c - this.y * s;
    const ny = this.x * s + this.y * c;
    this.x = nx;
    this.y = ny;
    return this;
  }

  rotateAround(pivotX, pivotY, radians) {
    const dx = this.x - pivotX;
    const dy = this.y - pivotY;
    const c = Math.cos(radians);
    const s = Math.sin(radians);
    this.x = pivotX + dx * c - dy * s;
    this.y = pivotY + dx * s + dy * c;
    return this;
  }

  lerp(target, t) {
    this.x += (target.x - this.x) * t;
    this.y += (target.y - this.y) * t;
    return this;
  }

  perp() {
    const tmp = this.x;
    this.x = -this.y;
    this.y = tmp;
    return this;
  }

  static fromAngle(radians, length = 1) {
    return new Vec2(Math.cos(radians) * length, Math.sin(radians) * length);
  }

  static distance(x1, y1, x2, y2) {
    return Math.hypot(x2 - x1, y2 - y1);
  }
}

/**
 * 2D Affine Transformation Matrix (3x2 layout: [a, b, c, d, tx, ty])
 * Used for Mode-7 style rotating chambers, swinging chandeliers, and camera transforms.
 * | a  c  tx |
 * | b  d  ty |
 * | 0  0  1  |
 */
export class Mat2D {
  constructor(a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.tx = tx;
    this.ty = ty;
  }

  identity() {
    this.a = 1;
    this.b = 0;
    this.c = 0;
    this.d = 1;
    this.tx = 0;
    this.ty = 0;
    return this;
  }

  copy(m) {
    this.a = m.a;
    this.b = m.b;
    this.c = m.c;
    this.d = m.d;
    this.tx = m.tx;
    this.ty = m.ty;
    return this;
  }

  clone() {
    return new Mat2D(this.a, this.b, this.c, this.d, this.tx, this.ty);
  }

  translate(x, y) {
    this.tx += this.a * x + this.c * y;
    this.ty += this.b * x + this.d * y;
    return this;
  }

  scale(sx, sy = sx) {
    this.a *= sx;
    this.b *= sx;
    this.c *= sy;
    this.d *= sy;
    return this;
  }

  rotate(radians) {
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const a = this.a;
    const b = this.b;
    const c = this.c;
    const d = this.d;

    this.a = a * cos + c * sin;
    this.b = b * cos + d * sin;
    this.c = c * cos - a * sin;
    this.d = d * cos - b * sin;
    return this;
  }

  multiply(m) {
    const a1 = this.a;
    const b1 = this.b;
    const c1 = this.c;
    const d1 = this.d;
    const tx1 = this.tx;
    const ty1 = this.ty;

    this.a = a1 * m.a + c1 * m.b;
    this.b = b1 * m.a + d1 * m.b;
    this.c = a1 * m.c + c1 * m.d;
    this.d = b1 * m.c + d1 * m.d;
    this.tx = a1 * m.tx + c1 * m.ty + tx1;
    this.ty = b1 * m.tx + d1 * m.ty + ty1;
    return this;
  }

  invert() {
    const a = this.a;
    const b = this.b;
    const c = this.c;
    const d = this.d;
    const tx = this.tx;
    const ty = this.ty;

    const det = a * d - b * c;
    if (Math.abs(det) < 1e-10) {
      return this.identity();
    }
    const invDet = 1 / det;

    this.a = d * invDet;
    this.b = -b * invDet;
    this.c = -c * invDet;
    this.d = a * invDet;
    this.tx = (c * ty - d * tx) * invDet;
    this.ty = (b * tx - a * ty) * invDet;
    return this;
  }

  transformPoint(x, y, out = new Vec2()) {
    out.x = this.a * x + this.c * y + this.tx;
    out.y = this.b * x + this.d * y + this.ty;
    return out;
  }

  inverseTransformPoint(x, y, out = new Vec2()) {
    const det = this.a * this.d - this.b * this.c;
    if (Math.abs(det) < 1e-10) {
      out.x = x;
      out.y = y;
      return out;
    }
    const invDet = 1 / det;
    const dx = x - this.tx;
    const dy = y - this.ty;
    out.x = (this.d * dx - this.c * dy) * invDet;
    out.y = (-this.b * dx + this.a * dy) * invDet;
    return out;
  }

  applyToContext(ctx) {
    ctx.transform(this.a, this.b, this.c, this.d, this.tx, this.ty);
  }

  setToContext(ctx) {
    ctx.setTransform(this.a, this.b, this.c, this.d, this.tx, this.ty);
  }

  static fromRotationScalePivot(pivotX, pivotY, angle, scaleX = 1, scaleY = 1, screenX = pivotX, screenY = pivotY) {
    const m = new Mat2D();
    m.translate(screenX, screenY);
    m.rotate(angle);
    m.scale(scaleX, scaleY);
    m.translate(-pivotX, -pivotY);
    return m;
  }
}

/**
 * Evaluates a quadratic Bezier curve at parameter t in [0, 1].
 * Used for curved chain-whip Slack and flail trajectories.
 */
export function evalQuadraticBezier(x0, y0, cx, cy, x1, y1, t, out = new Vec2()) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const ut2 = 2 * u * t;
  out.x = uu * x0 + ut2 * cx + tt * x1;
  out.y = uu * y0 + ut2 * cy + tt * y1;
  return out;
}

/**
 * Evaluates a cubic Bezier curve at parameter t in [0, 1].
 */
export function evalCubicBezier(x0, y0, cx0, cy0, cx1, cy1, x1, y1, t, out = new Vec2()) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;

  out.x = uuu * x0 + 3 * uu * t * cx0 + 3 * u * tt * cx1 + ttt * x1;
  out.y = uuu * y0 + 3 * uu * t * cy0 + 3 * u * tt * cy1 + ttt * y1;
  return out;
}

/**
 * Evaluates a Catmull-Rom spline segment between p1 and p2 given control neighbors p0 and p3.
 */
export function evalCatmullRom(p0, p1, p2, p3, t, out = new Vec2()) {
  const t2 = t * t;
  const t3 = t2 * t;

  out.x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);

  out.y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * t +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);

  return out;
}

/**
 * Axis-Aligned Bounding Box (AABB) overlap check.
 */
export function aabbIntersects(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/**
 * Canonical AABB overlap check used by physics, combat, entities, and level gimmicks.
 */
export function aabbOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/**
 * Checks if point (px, py) lies inside AABB (rx, ry, rw, rh).
 */
export function pointInAABB(px, py, rx, ry, rw, rh) {
  return px >= rx && px <= rx + rw && py >= ry && py <= ry + rh;
}

/**
 * Checks if a circle (cx, cy, r) intersects an AABB (rx, ry, rw, rh).
 */
export function circleIntersectsAABB(cx, cy, r, rx, ry, rw, rh) {
  const closestX = clamp(cx, rx, rx + rw);
  const closestY = clamp(cy, ry, ry + rh);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy <= r * r;
}

/**
 * Liang-Barsky / slab intersection test between a 2D line segment (x1,y1)->(x2,y2)
 * and an Axis-Aligned Bounding Box (rx, ry, rw, rh).
 * Essential for 8-directional morningstar whip and angled lance collision.
 */
export function segmentIntersectsAABB(x1, y1, x2, y2, rx, ry, rw, rh) {
  const minX = rx;
  const minY = ry;
  const maxX = rx + rw;
  const maxY = ry + rh;

  if (
    (x1 >= minX && x1 <= maxX && y1 >= minY && y1 <= maxY) ||
    (x2 >= minX && x2 <= maxX && y2 >= minY && y2 <= maxY)
  ) {
    return true;
  }

  const dx = x2 - x1;
  const dy = y2 - y1;

  let tMin = 0;
  let tMax = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > tMax) return false;
        if (t > tMin) tMin = t;
      } else {
        if (t < tMin) return false;
        if (t < tMax) tMax = t;
      }
    }
  }

  return tMin <= tMax && tMax >= 0 && tMin <= 1;
}

/**
 * Checks if a point (px, py) lies inside a rectangle centered at (cx, cy)
 * with dimensions (w, h) rotated by `angle` radians.
 * Used for rotating chamber platforms, swinging chandeliers, and boss beams.
 */
export function pointInRotatedRect(px, py, cx, cy, w, h, angle) {
  const dx = px - cx;
  const dy = py - cy;
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const localX = dx * cos - dy * sin;
  const localY = dx * sin + dy * cos;
  const hw = w * 0.5;
  const hh = h * 0.5;
  return localX >= -hw && localX <= hw && localY >= -hh && localY <= hh;
}

/**
 * Computes the shortest distance squared from point (px, py) to segment (x1, y1)-(x2, y2).
 */
export function pointToSegmentDistSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ox = px - projX;
  const oy = py - projY;
  return ox * ox + oy * oy;
}