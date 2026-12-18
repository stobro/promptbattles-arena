// HOME BY SIX — 2D collision world on the gameplay plane (z = 0).
//
// Conventions (see src/data/config.js and src/data/levels.js):
//   bodies   x = horizontal CENTRE, y = BOTTOM (feet), w = full width, h = full height
//   solids   x = LEFT edge, y = BOTTOM edge, w, h (the walkable top is y + h)
//   oneway   x = LEFT edge, y = TOP surface, w (landed on from above, passed from below)
//   ladders  x = CENTRE, y0 = bottom, y1 = top
//
// moveBody(body, dt) applies gravity, sweeps the body along X and then along Y (so nothing
// tunnels at any speed) and writes back:
//   onGround, onOneway (standing on a one-way platform and on nothing solid), onWall (-1 | 0 | 1),
//   hitCeil, groundY (the surface under the feet, -Infinity over a pit).
// Optional body fields read by moveBody:
//   gravityScale (default 1; 0 = flying), onLadder (no gravity, one-ways ignored),
//   dropThrough (truthy = one-ways ignored), maxFall (m/s), bounded (clamp x to the level bounds).
//
// Solids and one-way platforms live in uniform grids; nothing is allocated per step.
// raycast() returns a shared result object: read it before the next raycast, or pass your own.

import { CFG } from '../data/config.js';

const SKIN = 0.001;
const CELL = 8;
const BIG = 1e9;
const ONEWAY_THICK = 0.05;

class Grid {
  constructor() {
    this.n = 0;
    this.box = new Float64Array(0);       // x0, y0, x1, y1 per item
    this.cells = [[]];
    this.cols = 1;
    this.rows = 1;
    this.x0 = 0;
    this.y0 = 0;
    this.stamp = new Int32Array(0);
    this.out = new Int32Array(0);
    this.tick = 0;
  }

  build(box, n) {
    this.n = n;
    this.box = box;
    let minX = BIG, minY = BIG, maxX = -BIG, maxY = -BIG;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      if (box[j] < minX) minX = box[j];
      if (box[j + 1] < minY) minY = box[j + 1];
      if (box[j + 2] > maxX) maxX = box[j + 2];
      if (box[j + 3] > maxY) maxY = box[j + 3];
    }
    if (!n) {
      minX = minY = 0;
      maxX = maxY = 1;
    }
    this.x0 = minX;
    this.y0 = minY;
    this.cols = Math.max(1, Math.min(512, Math.ceil((maxX - minX) / CELL)));
    this.rows = Math.max(1, Math.min(128, Math.ceil((maxY - minY) / CELL)));
    this.cells = new Array(this.cols * this.rows);
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = [];
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      const c0 = this._col(box[j]), c1 = this._col(box[j + 2]);
      const r0 = this._row(box[j + 1]), r1 = this._row(box[j + 3]);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) this.cells[r * this.cols + c].push(i);
      }
    }
    this.stamp = new Int32Array(Math.max(1, n));
    this.out = new Int32Array(Math.max(1, n));
    this.tick = 0;
  }

  _col(x) {
    const c = Math.floor((x - this.x0) / CELL);
    return c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c;
  }

  _row(y) {
    const r = Math.floor((y - this.y0) / CELL);
    return r < 0 ? 0 : r >= this.rows ? this.rows - 1 : r;
  }

  // Collects the items whose cells touch the rectangle into out[0 .. count). Returns count.
  // The candidates are a superset: callers still test the exact boxes.
  query(x0, y0, x1, y1) {
    if (!this.n) return 0;
    const tick = ++this.tick;
    const c0 = this._col(x0), c1 = this._col(x1);
    const r0 = this._row(y0), r1 = this._row(y1);
    const stamp = this.stamp, out = this.out, cols = this.cols;
    let count = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const list = this.cells[r * cols + c];
        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          if (stamp[idx] !== tick) {
            stamp[idx] = tick;
            out[count++] = idx;
          }
        }
      }
    }
    return count;
  }
}

function makeRay() {
  return { hit: false, x: 0, y: 0, dist: 0, nx: 0, ny: 0 };
}

export class Physics {
  constructor() {
    this.solids = [];
    this.oneway = [];
    this.ladders = [];
    this.bounds = { x0: -BIG, x1: BIG, y0: -BIG, y1: BIG };
    this._sg = new Grid();
    this._og = new Grid();
    this._ray = makeRay();
    this._los = makeRay();
  }

  // Accepts a level record (or any object with solids, oneway, ladders and bounds).
  setLevel(level) {
    const lv = level || {};
    const solids = lv.solids || [];
    const oneway = lv.oneway || [];
    this.solids = solids;
    this.oneway = oneway;
    this.ladders = (lv.ladders || []).map((l) => ({ x: l.x, y0: Math.min(l.y0, l.y1), y1: Math.max(l.y0, l.y1) }));
    const b = lv.bounds;
    this.bounds = b ? { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 } : { x0: -BIG, x1: BIG, y0: -BIG, y1: BIG };

    const sb = new Float64Array(solids.length * 4);
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      sb[i * 4] = s.x;
      sb[i * 4 + 1] = s.y;
      sb[i * 4 + 2] = s.x + s.w;
      sb[i * 4 + 3] = s.y + s.h;
    }
    this._sg.build(sb, solids.length);

    const ob = new Float64Array(oneway.length * 4);
    for (let i = 0; i < oneway.length; i++) {
      const o = oneway[i];
      ob[i * 4] = o.x;
      ob[i * 4 + 1] = o.y - ONEWAY_THICK;
      ob[i * 4 + 2] = o.x + o.w;
      ob[i * 4 + 3] = o.y;
    }
    this._og.build(ob, oneway.length);
  }

  clear() {
    this.setLevel(null);
  }

  // ---------------------------------------------------------------- movement
  moveBody(body, dt) {
    if (!(dt > 0)) return body;
    const hw = body.w * 0.5;
    const h = body.h;
    const sg = this._sg;
    const sb = sg.box;
    body.onWall = 0;
    body.hitCeil = false;

    const gs = body.gravityScale === undefined ? 1 : body.gravityScale;
    if (gs !== 0 && !body.onLadder) {
      body.vy += CFG.GRAVITY * gs * dt;
      const maxFall = body.maxFall > 0 ? body.maxFall : CFG.player.maxFallSpeed;
      if (body.vy < -maxFall) body.vy = -maxFall;
    }

    // ---- X sweep
    const dx = body.vx * dt;
    if (dx !== 0) {
      const yb = body.y + SKIN, yt = body.y + h - SKIN;
      let hit = false;
      if (dx > 0) {
        const edge = body.x + hw;
        let target = edge + dx;
        const n = sg.query(edge - SKIN, yb, target, yt);
        for (let i = 0; i < n; i++) {
          const j = sg.out[i] * 4;
          if (sb[j + 3] <= yb || sb[j + 1] >= yt) continue;
          const face = sb[j];
          if (face >= edge - SKIN && face < target) {
            target = face;
            hit = true;
          }
        }
        body.x = target - hw;
        if (hit) {
          body.vx = 0;
          body.onWall = 1;
        }
      } else {
        const edge = body.x - hw;
        let target = edge + dx;
        const n = sg.query(target, yb, edge + SKIN, yt);
        for (let i = 0; i < n; i++) {
          const j = sg.out[i] * 4;
          if (sb[j + 3] <= yb || sb[j + 1] >= yt) continue;
          const face = sb[j + 2];
          if (face <= edge + SKIN && face > target) {
            target = face;
            hit = true;
          }
        }
        body.x = target + hw;
        if (hit) {
          body.vx = 0;
          body.onWall = -1;
        }
      }
    }

    if (body.bounded) {
      const b = this.bounds;
      if (body.x < b.x0 + hw) {
        body.x = b.x0 + hw;
        if (body.vx < 0) body.vx = 0;
        body.onWall = -1;
      } else if (body.x > b.x1 - hw) {
        body.x = b.x1 - hw;
        if (body.vx > 0) body.vx = 0;
        body.onWall = 1;
      }
    }

    // ---- Y sweep
    const dy = body.vy * dt;
    const xl = body.x - hw + SKIN, xr = body.x + hw - SKIN;
    let landed = false;
    let onOne = false;
    if (dy > 0) {
      const edge = body.y + h;
      let target = edge + dy;
      let hit = false;
      const n = sg.query(xl, edge - SKIN, xr, target);
      for (let i = 0; i < n; i++) {
        const j = sg.out[i] * 4;
        if (sb[j + 2] <= xl || sb[j] >= xr) continue;
        const face = sb[j + 1];
        if (face >= edge - SKIN && face < target) {
          target = face;
          hit = true;
        }
      }
      body.y = target - h;
      if (hit) {
        body.vy = 0;
        body.hitCeil = true;
      }
    } else {
      // a resting body still probes a little way down, so that it stays grounded
      const probe = dy < -0.002 ? dy : -0.002;
      const edge = body.y;
      let target = edge + probe;
      let hit = false;
      const n = sg.query(xl, target, xr, edge + SKIN);
      for (let i = 0; i < n; i++) {
        const j = sg.out[i] * 4;
        if (sb[j + 2] <= xl || sb[j] >= xr) continue;
        const face = sb[j + 3];
        if (face <= edge + SKIN && face > target) {
          target = face;
          hit = true;
        }
      }
      if (!body.dropThrough && !body.onLadder) {
        const og = this._og;
        const ob = og.box;
        const m = og.query(xl, target, xr, edge + SKIN);
        for (let i = 0; i < m; i++) {
          const j = og.out[i] * 4;
          if (ob[j + 2] <= xl || ob[j] >= xr) continue;
          const face = ob[j + 3];
          if (face <= edge + SKIN && face > target) {
            target = face;
            hit = true;
            onOne = true;
          }
        }
      }
      if (hit) {
        body.y = target;
        if (body.vy < 0) body.vy = 0;
        landed = true;
      } else {
        body.y = edge + dy;
      }
    }
    body.onGround = landed;
    body.onOneway = landed && onOne;

    // ---- recover a body that was spawned or pushed inside a solid
    const n2 = sg.query(xl, body.y + SKIN, xr, body.y + h - SKIN);
    for (let i = 0; i < n2; i++) {
      const j = sg.out[i] * 4;
      const px = Math.min(body.x + hw - sb[j], sb[j + 2] - (body.x - hw));
      const py = Math.min(body.y + h - sb[j + 1], sb[j + 3] - body.y);
      if (px <= SKIN * 2 || py <= SKIN * 2) continue;
      if (py <= px) {
        if (sb[j + 3] - body.y <= body.y + h - sb[j + 1]) {
          body.y = sb[j + 3];
          if (body.vy < 0) body.vy = 0;
          body.onGround = true;
          body.onOneway = false;
        } else {
          body.y = sb[j + 1] - h;
          if (body.vy > 0) body.vy = 0;
          body.hitCeil = true;
        }
      } else if (body.x < (sb[j] + sb[j + 2]) * 0.5) {
        body.x = sb[j] - hw;
        if (body.vx > 0) body.vx = 0;
        body.onWall = 1;
      } else {
        body.x = sb[j + 2] + hw;
        if (body.vx < 0) body.vx = 0;
        body.onWall = -1;
      }
    }

    body.groundY = body.onGround ? body.y : this._support(body.x - hw + SKIN, body.x + hw - SKIN, body.y);
    return body;
  }

  // The highest surface under the span [xl, xr] at or below fromY.
  _support(xl, xr, fromY) {
    let best = -Infinity;
    const top = fromY + SKIN;
    const sg = this._sg, sb = sg.box;
    const n = sg.query(xl, -BIG, xr, top);
    for (let i = 0; i < n; i++) {
      const j = sg.out[i] * 4;
      if (sb[j + 2] <= xl || sb[j] >= xr) continue;
      const t = sb[j + 3];
      if (t <= top && t > best) best = t;
    }
    const og = this._og, ob = og.box;
    const m = og.query(xl, -BIG, xr, top);
    for (let i = 0; i < m; i++) {
      const j = og.out[i] * 4;
      if (ob[j + 2] <= xl || ob[j] >= xr) continue;
      const t = ob[j + 3];
      if (t <= top && t > best) best = t;
    }
    return best;
  }

  // ---------------------------------------------------------------- probes
  // The highest surface at x that is at or below fromY (omit fromY for the topmost surface).
  // A point inside a solid gets that solid's top. Returns -Infinity over a pit.
  groundYAt(x, fromY, includeOneway = true) {
    const top = typeof fromY === 'number' ? fromY : BIG;
    let best = -Infinity;
    const sg = this._sg, sb = sg.box;
    const n = sg.query(x, -BIG, x, top + SKIN);
    for (let i = 0; i < n; i++) {
      const j = sg.out[i] * 4;
      if (x < sb[j] || x > sb[j + 2]) continue;
      const t = sb[j + 3];
      if (t <= top + SKIN || sb[j + 1] <= top) {
        if (t > best) best = t;
      }
    }
    if (includeOneway) {
      const og = this._og, ob = og.box;
      const m = og.query(x, -BIG, x, top + SKIN);
      for (let i = 0; i < m; i++) {
        const j = og.out[i] * 4;
        if (x < ob[j] || x > ob[j + 2]) continue;
        const t = ob[j + 3];
        if (t <= top + SKIN && t > best) best = t;
      }
    }
    return best;
  }

  // The ladder a body at (x, y) of height h can hold: the nearest one within reach whose span
  // [y0, y1] touches [y, y + h]. Callers decide whether climbing up or down makes sense there.
  ladderAt(x, y, h = 0, snap = CFG.player.ladderSnap) {
    let best = null;
    let bestD = snap;
    const list = this.ladders;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const d = Math.abs(x - l.x);
      if (d > bestD) continue;
      if (y + h < l.y0 - SKIN || y > l.y1 + SKIN) continue;
      best = l;
      bestD = d;
    }
    return best;
  }

  // True when the ground `dist` ahead of a walker at (x, y) falls away by more than `drop`.
  edgeAhead(x, y, dir, dist = 0.6, drop = 0.6) {
    const gy = this.groundYAt(x + dir * dist, y + 0.1);
    return !(gy > y - drop);
  }

  // True when a solid blocks a walker of height h within `dist` in direction dir.
  wallAhead(x, y, h, dir, dist = 0.5) {
    const x0 = dir >= 0 ? x : x - dist;
    const x1 = dir >= 0 ? x + dist : x;
    const y0 = y + 0.12, y1 = y + Math.max(0.2, h) - 0.05;
    const sg = this._sg, sb = sg.box;
    const n = sg.query(x0, y0, x1, y1);
    for (let i = 0; i < n; i++) {
      const j = sg.out[i] * 4;
      if (sb[j + 2] > x0 && sb[j] < x1 && sb[j + 3] > y0 && sb[j + 1] < y1) return true;
    }
    return false;
  }

  pointSolid(x, y) {
    const sg = this._sg, sb = sg.box;
    const n = sg.query(x, y, x, y);
    for (let i = 0; i < n; i++) {
      const j = sg.out[i] * 4;
      if (x >= sb[j] && x <= sb[j + 2] && y >= sb[j + 1] && y < sb[j + 3]) return true;
    }
    return false;
  }

  // True when a body-convention box (x centre, y bottom, w, h) overlaps any solid.
  boxSolid(x, y, w, h) {
    const x0 = x - w * 0.5 + SKIN, x1 = x + w * 0.5 - SKIN, y0 = y + SKIN, y1 = y + h - SKIN;
    const sg = this._sg, sb = sg.box;
    const n = sg.query(x0, y0, x1, y1);
    for (let i = 0; i < n; i++) {
      const j = sg.out[i] * 4;
      if (sb[j + 2] > x0 && sb[j] < x1 && sb[j + 3] > y0 && sb[j + 1] < y1) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- rays
  // Casts a ray against the solids (one-way platforms let shots through).
  // Returns {hit, x, y, dist, nx, ny}: a shared object unless `out` is given.
  raycast(x, y, dx, dy, maxDist = 100, out) {
    const r = out || this._ray;
    r.hit = false;
    r.x = x;
    r.y = y;
    r.dist = 0;
    r.nx = 0;
    r.ny = 0;
    const len = Math.hypot(dx, dy);
    if (!(len > 0) || !(maxDist > 0)) return r;
    dx /= len;
    dy /= len;
    const ex = x + dx * maxDist, ey = y + dy * maxDist;
    const sg = this._sg, sb = sg.box;
    const n = sg.query(Math.min(x, ex), Math.min(y, ey), Math.max(x, ex), Math.max(y, ey));
    let best = maxDist;
    let bnx = 0, bny = 0;
    let hit = false;
    for (let i = 0; i < n; i++) {
      const j = sg.out[i] * 4;
      let t0 = 0, t1 = best;
      let nx = 0, ny = 0;
      if (dx !== 0) {
        let ta = (sb[j] - x) / dx, tb = (sb[j + 2] - x) / dx;
        let sn = -1;
        if (ta > tb) {
          const tmp = ta;
          ta = tb;
          tb = tmp;
          sn = 1;
        }
        if (ta > t0) {
          t0 = ta;
          nx = sn;
          ny = 0;
        }
        if (tb < t1) t1 = tb;
      } else if (x < sb[j] || x > sb[j + 2]) {
        continue;
      }
      if (dy !== 0) {
        let ta = (sb[j + 1] - y) / dy, tb = (sb[j + 3] - y) / dy;
        let sn = -1;
        if (ta > tb) {
          const tmp = ta;
          ta = tb;
          tb = tmp;
          sn = 1;
        }
        if (ta > t0) {
          t0 = ta;
          nx = 0;
          ny = sn;
        }
        if (tb < t1) t1 = tb;
      } else if (y < sb[j + 1] || y > sb[j + 3]) {
        continue;
      }
      if (t0 > t1 || t0 >= best) continue;
      best = t0;
      hit = true;
      if (nx === 0 && ny === 0) {       // started inside the solid
        bnx = -dx;
        bny = -dy;
      } else {
        bnx = nx;
        bny = ny;
      }
    }
    r.hit = hit;
    r.dist = best;
    r.x = x + dx * best;
    r.y = y + dy * best;
    r.nx = bnx;
    r.ny = bny;
    return r;
  }

  lineOfSight(x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) return true;
    const r = this.raycast(x0, y0, dx, dy, d, this._los);
    return !r.hit || r.dist >= d - 0.01;
  }
}

// Both boxes in the body convention: x = centre, y = bottom, w, h.
export function overlapBox(a, b) {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// A circle against a body-convention box.
export function circleBox(cx, cy, r, box) {
  const hw = box.w * 0.5;
  const px = cx < box.x - hw ? box.x - hw : cx > box.x + hw ? box.x + hw : cx;
  const py = cy < box.y ? box.y : cy > box.y + box.h ? box.y + box.h : cy;
  const dx = cx - px, dy = cy - py;
  return dx * dx + dy * dy <= r * r;
}