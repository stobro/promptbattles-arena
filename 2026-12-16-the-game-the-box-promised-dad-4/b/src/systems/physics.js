// Two-dimensional gameplay physics.
//
// Bodies   { x, y, vx, vy, w, h, onGround, dropThrough }: x = centre, y = FEET, box upwards.
//          Optional: stepUp (tallest stair it walks up), ignore (a solid to pass through).
//          moveBody also writes body.lift (the lift it stands on) and body.surface (the kind
//          of the ground, for footsteps). Gravity is the business of the caller.
// Solids   { x, y, w, h, oneWay, kind }: x = left edge, y = TOP, h downwards, as in levels.js.
// Boxes    in overlapBox and circleBox follow the body convention.
//
// Call update(dt) once per fixed step, before the bodies move. Lifts and hazards run on the
// clock of this world, not on wall time, so a stage always plays the same.

import { HERO, HAZARDS } from '../data/tuning.js';
import { TAU, clamp } from '../core/math.js';

const CELL = 4;                 // metres per grid cell
const SKIN = 0.001;
const SIDE_INSET = 0.02;        // feet are a touch narrower than shoulders, so walls do not catch
const TOP_TOLERANCE = 0.035;    // how far below a surface still counts as standing on it
const STUCK = 0.02;
const NO_HAZARDS = Object.freeze([]);

// ================================================================ overlap tests
export function overlapBox(a, b) {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function circleBox(cx, cy, r, box) {
  const dx = cx - clamp(cx, box.x - box.w / 2, box.x + box.w / 2);
  const dy = cy - clamp(cy, box.y, box.y + box.h);
  return dx * dx + dy * dy <= r * r;
}

const cellKey = (ix, iy) => (ix + 2048) * 8192 + (iy + 2048);

// ================================================================ world
export class PhysicsWorld {
  constructor() {
    this.clock = 0;
    this.solids = [];
    this.ladders = [];
    this.lifts = [];
    this.hazards = [];
    this.dynamic = [];
    this.bounds = { minX: -Infinity, maxX: Infinity, minY: -Infinity, maxY: Infinity };
    this.killY = -10;
    this.gapStart = 0;          // distance to the edge found by the last gapAhead()
    this._cells = new Map();
    this._lowest = -20;
    this._stamp = 0;
    this._near = [];
    this._fit = [];
    this._column = [];
    this._ray = [];
    this._spans = [];
  }

  // ---------------------------------------------------------------- level
  setLevel(stageData) {
    this.clock = 0;
    this._cells.clear();
    this.dynamic.length = 0;
    this._lowest = -20;

    this.solids = (stageData.solids || []).map((s) => ({
      x: s.x, y: s.y, w: s.w, h: s.h, kind: s.kind || 'concrete', oneWay: !!s.oneWay, source: s, mark: 0,
    }));
    for (const s of this.solids) {
      this._insert(s);
      this._lowest = Math.min(this._lowest, s.y - s.h);
    }

    this.ladders = (stageData.ladders || []).map((l) => ({ x: l.x, y0: l.y0, y1: l.y1, source: l }));

    this.lifts = (stageData.lifts || []).map((l) => ({
      x: l.x, y: l.y, w: l.w, h: l.h || 0.2, kind: 'lift', oneWay: true, isLift: true,
      homeX: l.x, homeY: l.y, travelX: l.dx || 0, travelY: l.dy || 0, period: l.period || 4,
      lastX: l.x, lastY: l.y, dx: 0, dy: 0, vx: 0, vy: 0, source: l, mark: 0,
    }));

    this.hazards = (stageData.hazards || []).map((z) => {
      const rule = HAZARDS[z.type] || { damage: 1, warn: 0.5 };
      return {
        type: z.type, x: z.x, y: z.y, w: z.w, h: z.h,
        period: z.period || 0, on: z.on ?? 0.4, phase: z.phase || 0,
        damage: rule.damage, warn: rule.warn,
        active: !z.period,      // it hurts now
        warning: false,         // it is about to
        progress: 0,            // 0..1 through the active part, or through the warning
        untilActive: 0,         // seconds
        untilSafe: z.period ? 0 : Infinity,
        source: z,
      };
    });

    this.bounds = { ...this.bounds, ...(stageData.bounds || {}) };
    this.killY = stageData.killY ?? -10;
    this.update(0);
  }

  // A moving or temporary solid, such as a shield or a falling slab. The owner may change
  // its x and y at any time.
  addDynamicSolid(s) {
    if (!this.dynamic.includes(s)) this.dynamic.push(s);
    return s;
  }

  removeDynamicSolid(s) {
    const i = this.dynamic.indexOf(s);
    if (i >= 0) this.dynamic.splice(i, 1);
  }

  update(dt) {
    this.clock += dt;
    for (const lift of this.lifts) {
      const k = 0.5 - 0.5 * Math.cos((this.clock / lift.period) * TAU);
      lift.lastX = lift.x;
      lift.lastY = lift.y;
      lift.x = lift.homeX + lift.travelX * k;
      lift.y = lift.homeY + lift.travelY * k;
      lift.dx = lift.x - lift.lastX;
      lift.dy = lift.y - lift.lastY;
      lift.vx = dt > 0 ? lift.dx / dt : 0;
      lift.vy = dt > 0 ? lift.dy / dt : 0;
    }
    for (const z of this.hazards) {
      if (!z.period) continue;
      const at = (this.clock / z.period + z.phase) % 1;
      z.active = at < z.on;
      z.untilActive = z.active ? 0 : (1 - at) * z.period;
      z.untilSafe = z.active ? (z.on - at) * z.period : 0;
      z.warning = !z.active && z.untilActive <= z.warn;
      z.progress = z.active ? at / z.on : z.warning ? 1 - z.untilActive / z.warn : 0;
    }
  }

  // ---------------------------------------------------------------- bodies
  moveBody(body, dt) {
    const result = { hitX: 0, hitY: 0, landed: false, impact: 0, lift: null };
    const wasOnGround = !!body.onGround;

    // Whoever stands on a lift travels with it before doing anything of his own.
    const ride = body.lift;
    if (wasOnGround && ride && this.lifts.includes(ride)) {
      body.y += ride.dy;
      if (ride.dx !== 0) this._moveX(body, ride.dx, false);
    }

    this._unstick(body);

    const hit = this._moveX(body, body.vx * dt, wasOnGround && body.vy <= 0);
    if (hit !== 0) {
      result.hitX = hit;
      if (Math.sign(body.vx) === hit) body.vx = 0;
    }

    const dy = body.vy * dt;
    if (body.vy > 0) {
      body.onGround = false;
      body.lift = null;
      if (this._moveUp(body, dy)) {
        result.hitY = 1;
        body.vy = 0;
      }
      return result;
    }

    const ground = this._findFloor(body, dy, wasOnGround);
    if (ground) {
      const impact = -body.vy;
      body.y = ground.y;
      body.vy = 0;
      body.onGround = true;
      body.lift = ground.isLift ? ground : null;
      body.surface = ground.kind || 'concrete';
      result.hitY = -1;
      result.lift = body.lift;
      if (!wasOnGround) {
        result.landed = true;
        result.impact = impact;
      }
    } else {
      body.y += dy;
      body.onGround = false;
      body.lift = null;
    }
    return result;
  }

  // Is there room for a box standing here? Used before getting up from a slide.
  canFit(x, y, w, h, ignore = null) {
    const half = w / 2 - SKIN;
    const list = this._query(x - half, y + SKIN, x + half, y + h - SKIN, this._fit);
    for (const s of list) {
      if (s.oneWay || s === ignore) continue;
      if (s.x < x + half && s.x + s.w > x - half && s.y > y + SKIN && s.y - s.h < y + h - SKIN) return false;
    }
    return true;
  }

  // Small bouncing things: { x, y, vx, vy, r, bounce?, friction?, gravity?, z?, vz?, spin?, asleep? }
  // Returns the speed of an impact worth a sound, otherwise 0.
  moveDebris(d, dt) {
    if (d.asleep) return 0;
    const r = d.r || 0.05;
    const bounce = d.bounce ?? 0.42;
    const friction = d.friction ?? 0.72;
    d.vy -= (d.gravity ?? 22) * dt;
    let x = d.x + d.vx * dt;
    const y = d.y + d.vy * dt;
    if (d.z !== undefined && d.vz) d.z += d.vz * dt;

    if (Math.abs(d.vx) > 0.4) {
      const wall = this.raycast(d.x, d.y, x + Math.sign(d.vx) * r, d.y);
      if (wall && wall.nx !== 0 && wall.t > 0) {
        x = wall.x + wall.nx * r;
        d.vx *= -bounce;
      }
    }
    d.x = x;

    let impact = 0;
    const ground = d.vy < 0 ? this.groundAt(x, d.y - r + 0.06) : null;
    if (ground !== null && y - r <= ground) {
      impact = -d.vy;
      d.y = ground + r;
      d.vy = impact * bounce;
      d.vx *= friction;
      if (d.vz) d.vz *= friction;
      if (d.spin) d.spin *= friction;
      if (d.vy < 0.7) {
        d.vy = 0;
        if (Math.abs(d.vx) < 0.25) {
          d.vx = 0;
          d.vz = 0;
          d.spin = 0;
          d.asleep = true;
        }
      }
    } else {
      d.y = y;
    }
    return impact > 1.5 ? impact : 0;
  }

  // ---------------------------------------------------------------- queries
  // Highest surface at or below yFrom, or null over a drop. One-way ledges and lifts count.
  groundAt(x, yFrom) {
    const s = this.surfaceAt(x, yFrom);
    return s ? s.y : null;
  }

  surfaceAt(x, yFrom) {
    const list = this._query(x, this._lowest, x, yFrom + SKIN, this._column);
    let best = null;
    for (const s of list) {
      if (x < s.x || x > s.x + s.w || s.y > yFrom + SKIN) continue;
      if (!best || s.y > best.y) best = s;
    }
    return best;
  }

  // First solid on the way. One-way ledges let shots through unless asked otherwise.
  raycast(x0, y0, x1, y1, { oneWay = false } = {}) {
    const list = this._query(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1), this._ray);
    const dx = x1 - x0;
    const dy = y1 - y0;
    let t = Infinity;
    let nx = 0;
    let ny = 0;
    let solid = null;
    for (const s of list) {
      if (s.oneWay && !oneWay) continue;
      const left = s.x;
      const right = s.x + s.w;
      const top = s.y;
      const bottom = s.y - s.h;
      let enter = -Infinity;
      let leave = Infinity;
      let hx = 0;
      let hy = 0;
      if (Math.abs(dx) < 1e-9) {
        if (x0 <= left || x0 >= right) continue;
      } else {
        const a = (left - x0) / dx;
        const b = (right - x0) / dx;
        enter = Math.min(a, b);
        leave = Math.max(a, b);
        hx = -Math.sign(dx);
      }
      if (Math.abs(dy) < 1e-9) {
        if (y0 <= bottom || y0 >= top) continue;
      } else {
        const a = (bottom - y0) / dy;
        const b = (top - y0) / dy;
        const near = Math.min(a, b);
        if (near > enter) {
          enter = near;
          hx = 0;
          hy = -Math.sign(dy);
        }
        leave = Math.min(leave, Math.max(a, b));
      }
      if (enter > leave || leave < 0 || enter > 1) continue;
      const at = Math.max(0, enter);
      if (at < t) {
        t = at;
        nx = hx;
        ny = hy;
        solid = s;
      }
    }
    if (!solid) return null;
    return { x: x0 + dx * t, y: y0 + dy * t, nx, ny, t, solid };
  }

  ladderAt(x, y, reach = HERO.ladderReach) {
    let best = null;
    let nearest = reach;
    for (const l of this.ladders) {
      if (y < l.y0 - 0.15 || y > l.y1 + 0.08) continue;
      const d = Math.abs(x - l.x);
      if (d <= nearest) {
        nearest = d;
        best = l;
      }
    }
    return best;
  }

  // Width of the first bottomless gap whose edge lies within `distance`, or 0.
  // Lifts do not count as ground here: nobody plans a day around a lift.
  gapAhead(x, y, dir, distance) {
    const spans = this._spans;
    spans.length = 0;
    const sign = dir < 0 ? -1 : 1;
    const limit = y + 0.6;
    const collect = (s) => {
      // Ledges above his head are no floor. Walls are in the way, but they are not a gap.
      if (s.oneWay ? s.y > limit : s.y - s.h > limit) return;
      spans.push(sign > 0 ? [s.x, s.x + s.w] : [-(s.x + s.w), -s.x]);
    };
    for (const s of this.solids) collect(s);

    const start = x * sign;
    let cursor = start;
    for (let guard = 0; guard <= spans.length; guard++) {
      let end = cursor;
      for (const [a, b] of spans) {
        if (a <= cursor + 0.03 && b > end) end = b;
      }
      if (end <= cursor) break;
      cursor = end;
      if (cursor - start > distance) return 0;
    }
    this.gapStart = cursor - start;
    if (this.gapStart > distance) return 0;
    let next = Infinity;
    for (const [a] of spans) {
      if (a > cursor && a < next) next = a;
    }
    return next === Infinity ? 99 : next - cursor;
  }

  // Active hazards that touch the body.
  hazardsAt(body) {
    let found = null;
    const half = body.w / 2;
    for (const z of this.hazards) {
      if (!z.active) continue;
      if (body.x + half <= z.x || body.x - half >= z.x + z.w) continue;
      if (body.y >= z.y + z.h || body.y + body.h <= z.y) continue;
      if (found) found.push(z);
      else found = [z];
    }
    return found || NO_HAZARDS;
  }

  // ---------------------------------------------------------------- movement
  // Returns the direction of a wall that stopped the body, or 0.
  _moveX(body, dx, canStep) {
    if (dx === 0) return 0;
    const dir = Math.sign(dx);
    const half = body.w / 2;
    const stepUp = body.stepUp ?? HERO.stepUp;
    let left = Math.abs(dx);

    for (let round = 0; round < 4; round++) {
      const ahead = body.x + dir * left;
      const list = this._query(Math.min(body.x, ahead) - half - SKIN, body.y, Math.max(body.x, ahead) + half + SKIN, body.y + body.h, this._near);
      let travel = left;
      let wall = null;
      for (const s of list) {
        if (s.oneWay || s === body.ignore) continue;
        if (s.y <= body.y + SKIN || s.y - s.h >= body.y + body.h - SKIN) continue;
        const gap = dir > 0 ? s.x - (body.x + half) : body.x - half - (s.x + s.w);
        if (gap < -STUCK) continue;
        // Of two walls in the same place the taller one decides.
        if (gap < travel - 1e-6 || (wall && gap < travel + 1e-6 && s.y > wall.y)) {
          travel = Math.min(travel, Math.max(0, gap));
          wall = s;
        }
      }
      body.x += dir * travel;
      left -= travel;
      if (!wall) return 0;

      const rise = wall.y - body.y;
      if (!canStep || rise > stepUp + SKIN || !this.canFit(body.x + dir * 0.03, wall.y, body.w, body.h, body.ignore)) return dir;
      body.y = wall.y;
      if (left <= 1e-6) return 0;
    }
    return 0;
  }

  _moveUp(body, dy) {
    const half = body.w / 2 - SIDE_INSET;
    const head = body.y + body.h;
    const list = this._query(body.x - half, head, body.x + half, head + dy + SKIN, this._near);
    let room = dy;
    let blocked = false;
    for (const s of list) {
      if (s.oneWay || s === body.ignore) continue;
      if (s.x >= body.x + half || s.x + s.w <= body.x - half) continue;
      const gap = s.y - s.h - head;
      if (gap < -STUCK || gap >= room) continue;
      room = Math.max(0, gap);
      blocked = true;
    }
    body.y += room;
    return blocked;
  }

  // The surface the body ends up on when it moves by dy (<= 0), or null.
  // Someone who was already standing is also taken down small steps instead of hopping.
  _findFloor(body, dy, wasOnGround) {
    const half = Math.max(0.01, body.w / 2 - SIDE_INSET);
    const reach = wasOnGround && !body.dropThrough ? body.stepUp ?? HERO.stepUp : 0;
    const lowest = body.y + dy - reach - SKIN;
    const list = this._query(body.x - half, lowest, body.x + half, body.y + 0.25, this._near);
    let best = null;
    for (const s of list) {
      if (s === body.ignore || (s.oneWay && body.dropThrough)) continue;
      if (s.x >= body.x + half || s.x + s.w <= body.x - half) continue;
      if (s.y < lowest) continue;
      // A rising lift may have passed his feet within this step, so compare with where it was.
      const before = s.isLift ? Math.min(s.lastY, s.y) : s.y;
      if (body.y < before - TOP_TOLERANCE) continue;
      if (!best || s.y > best.y) best = s;
    }
    return best;
  }

  // Push a body out of a solid it should not be in, the shortest sensible way.
  _unstick(body) {
    const half = body.w / 2;
    const list = this._query(body.x - half, body.y, body.x + half, body.y + body.h, this._near);
    const stepUp = body.stepUp ?? HERO.stepUp;
    for (const s of list) {
      if (s.oneWay || s === body.ignore) continue;
      const toLeft = body.x + half - s.x;
      const toRight = s.x + s.w - (body.x - half);
      const toTop = s.y - body.y;
      const toBottom = body.y + body.h - (s.y - s.h);
      if (toLeft <= STUCK || toRight <= STUCK || toTop <= STUCK || toBottom <= STUCK) continue;
      if (toTop <= stepUp) body.y = s.y;
      else if (Math.min(toLeft, toRight) < 1.4) body.x += toLeft < toRight ? -toLeft : toRight;
      else if (toBottom < toTop) body.y -= toBottom;
      else body.y = s.y;
    }
  }

  // ---------------------------------------------------------------- spatial grid
  _insert(s) {
    const x0 = Math.floor(s.x / CELL);
    const x1 = Math.floor((s.x + s.w) / CELL);
    const y0 = Math.floor((s.y - s.h) / CELL);
    const y1 = Math.floor(s.y / CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const key = cellKey(ix, iy);
        const cell = this._cells.get(key);
        if (cell) cell.push(s);
        else this._cells.set(key, [s]);
      }
    }
  }

  // Everything near a rectangle. `out` is reused, so finish with it before asking again
  // with the same array.
  _query(x0, y0, x1, y1, out) {
    out.length = 0;
    const stamp = ++this._stamp;
    const cx0 = Math.floor(x0 / CELL);
    const cx1 = Math.floor(x1 / CELL);
    const cy0 = Math.floor(y0 / CELL);
    const cy1 = Math.floor(y1 / CELL);
    for (let ix = cx0; ix <= cx1; ix++) {
      for (let iy = cy0; iy <= cy1; iy++) {
        const cell = this._cells.get(cellKey(ix, iy));
        if (!cell) continue;
        for (const s of cell) {
          if (s.mark === stamp) continue;
          s.mark = stamp;
          out.push(s);
        }
      }
    }
    const margin = 0.3;
    for (const s of this.lifts) {
      if (s.x <= x1 + margin && s.x + s.w >= x0 - margin && s.y >= y0 - margin && s.y - s.h <= y1 + margin) out.push(s);
    }
    for (const s of this.dynamic) {
      if (s.x <= x1 + margin && s.x + s.w >= x0 - margin && s.y >= y0 - margin && s.y - s.h <= y1 + margin) out.push(s);
    }
    return out;
  }
}