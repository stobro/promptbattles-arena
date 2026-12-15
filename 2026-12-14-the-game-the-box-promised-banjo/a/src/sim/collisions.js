import {
  clamp, saturate, lerp
} from '../core/math.js';

import { PLAYFIELD, HERO } from '../data/game.js';
import { ENTITY_KIND } from './entities.js';

const EPSILON = 1e-9;
const MISS = Infinity;

function radiusOf(object) {
  const value = object?.hitRadius ?? object?.radius ?? 0;
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function previousX(object) {
  return object.px ?? object.prevX ?? object.x;
}

function previousY(object) {
  return object.py ?? object.prevY ?? object.y;
}

function active(object) {
  return Boolean(
    object &&
    object.active !== false &&
    !object.dead &&
    !object.destroyed &&
    !object.removed &&
    !object.broken &&
    !(object.delay > 0) &&
    object.visible !== false &&
    object.collidable !== false
  );
}

function firstQuadraticRoot(a, b, c) {
  if (!Number.isFinite(a) || !Number.isFinite(b) ||
    !Number.isFinite(c)) return MISS;

  if (c <= 0) return 0;

  if (Math.abs(a) < 1e-13) {
    if (b >= 0) return MISS;
    const t = -c / b;
    return t >= -EPSILON && t <= 1 + EPSILON
      ? saturate(t) : MISS;
  }

  const discriminant = b * b - 4 * a * c;
  const tolerance = EPSILON *
    Math.max(1, Math.abs(b * b), Math.abs(4 * a * c));

  if (discriminant < -tolerance) return MISS;

  const root = Math.sqrt(Math.max(0, discriminant));
  const q = -0.5 * (b + (b >= 0 ? root : -root));

  let t0;
  let t1;

  if (Math.abs(q) < 1e-14) {
    t0 = t1 = -b / (2 * a);
  } else {
    t0 = q / a;
    t1 = c / q;
  }

  if (t0 > t1) {
    const value = t0;
    t0 = t1;
    t1 = value;
  }

  if (t0 >= -EPSILON && t0 <= 1 + EPSILON) return saturate(t0);
  if (t1 >= -EPSILON && t1 <= 1 + EPSILON) return saturate(t1);

  return MISS;
}

export function sweepDisc(ax, ay, bx, by, cx, cy, radius) {
  if (!Number.isFinite(ax) || !Number.isFinite(ay) ||
    !Number.isFinite(bx) || !Number.isFinite(by) ||
    !Number.isFinite(cx) || !Number.isFinite(cy) ||
    !Number.isFinite(radius)) return MISS;

  const dx = bx - ax;
  const dy = by - ay;

  const fx = ax - cx;
  const fy = ay - cy;
  const r = Math.max(0, radius);

  const c = fx * fx + fy * fy - r * r;

  if (c <= 0) return 0;

  const a = dx * dx + dy * dy;
  const b = 2 * (fx * dx + fy * dy);

  if (a < 1e-18 || b >= 0) return MISS;

  return firstQuadraticRoot(a, b, c);
}

export function pointSegmentDistanceSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;

  if (lengthSq < 1e-18) {
    const x = px - ax;
    const y = py - ay;
    return x * x + y * y;
  }

  const t = saturate(
    ((px - ax) * dx + (py - ay) * dy) / lengthSq
  );

  const x = px - ax - dx * t;
  const y = py - ay - dy * t;

  return x * x + y * y;
}

function movingDisc(a, b, radius) {
  return sweepDisc(
    previousX(a) - previousX(b),
    previousY(a) - previousY(b),
    a.x - b.x,
    a.y - b.y,
    0, 0, radius
  );
}

function nearestApproach(a, b) {
  const x0 = previousX(a) - previousX(b);
  const y0 = previousY(a) - previousY(b);

  const dx = a.x - b.x - x0;
  const dy = a.y - b.y - y0;

  const denominator = dx * dx + dy * dy;

  return denominator < 1e-18
    ? 0 : saturate(-(x0 * dx + y0 * dy) / denominator);
}

function sweptCable(object, cable, radius, endRadius = radius) {
  const ox = previousX(object);
  const oy = previousY(object);

  const ax = (cable.pax ?? cable.ax) - ox;
  const ay = (cable.pay ?? cable.ay) - oy;
  const bx = (cable.pbx ?? cable.bx) - ox;
  const by = (cable.pby ?? cable.by) - oy;

  const dax = cable.ax - object.x - ax;
  const day = cable.ay - object.y - ay;
  const dbx = cable.bx - object.x - bx;
  const dby = cable.by - object.y - by;

  const dr = endRadius - radius;

  const speed = Math.max(
    Math.hypot(dax, day), Math.hypot(dbx, dby)
  ) + Math.abs(dr);

  function gap(t) {
    return Math.sqrt(pointSegmentDistanceSq(
      0, 0,
      ax + dax * t, ay + day * t,
      bx + dbx * t, by + dby * t
    )) - (radius + dr * t);
  }

  const initial = gap(0);

  if (initial <= 1e-7) return 0;
  if (!(speed > EPSILON) || initial > speed + 1e-7) return MISS;

  let t = 0;

  for (let i = 0; i < 32; i++) {
    const d = gap(t);

    if (d <= 1e-6) return t;

    const next = t + d / speed;

    if (next > 1 + EPSILON) return MISS;
    if (next <= t + 1e-12) break;

    t = Math.min(1, next);
  }

  function search(a, b, ga, gb, depth) {
    if (ga <= 1e-6) return a;

    const span = b - a;

    if (Math.min(ga, gb) > speed * span + 1e-6) return MISS;

    const mid = (a + b) * 0.5;
    const gm = gap(mid);

    if (gm > speed * span * 0.5 + 1e-6) return MISS;

    if (depth >= 16 || span < 1e-7) {
      if (gm <= 1e-6) return mid;
      if (gb <= 1e-6) return b;
      return MISS;
    }

    const first = search(a, mid, ga, gm, depth + 1);

    return Number.isFinite(first)
      ? first : search(mid, b, gm, gb, depth + 1);
  }

  return search(t, 1, gap(t), gap(1), 0);
}

function shieldEnabled(enemy) {
  return enemy.type === 'ledger' &&
    enemy.shieldActive !== false &&
    enemy.shielded !== false &&
    !(typeof enemy.shield === 'number' && enemy.shield <= 0) &&
    !(enemy.shieldCooldown > 0);
}

function shieldRadius(enemy) {
  return Math.max(
    radiusOf(enemy),
    enemy.shieldRadius ?? Math.max(radiusOf(enemy) * 1.27, 0.49)
  );
}

function shieldContactTime(shot, enemy) {
  if (!shieldEnabled(enemy) || shot.ignoreShield) return MISS;

  const radius = shieldRadius(enemy);
  const t = movingDisc(shot, enemy, radius + radiusOf(shot));

  if (!Number.isFinite(t)) return MISS;

  const dx = lerp(previousX(shot), shot.x, t) -
    lerp(previousX(enemy), enemy.x, t);

  const dy = lerp(previousY(shot), shot.y, t) -
    lerp(previousY(enemy), enemy.y, t);

  const length = Math.hypot(dx, dy);

  if (length < radius * 0.63) return MISS;

  const heading = enemy.shieldAngle ??
    ((enemy.heading ?? 0) + Math.PI);

  const facing = (
    dx * Math.cos(heading) + dy * Math.sin(heading)
  ) / Math.max(EPSILON, length);

  const half = enemy.shieldHalfAngle ??
    (enemy.shieldArc != null ? enemy.shieldArc * 0.5 : 1.08);

  return facing >= Math.cos(half) ? t : MISS;
}

export function testShieldArc(shot, enemy) {
  return Boolean(shot && enemy &&
    Number.isFinite(shieldContactTime(shot, enemy)));
}

function bossContactTime(shot, boss, part) {
  if (!boss?.active || boss.destroyed || boss.breakingApart ||
    boss.visible === false || !active(part) ||
    part.detached || part.hp <= 0) return MISS;

  const ox = part.ox ?? part.offsetX ??
    part.offset?.x ?? part.offset?.[0] ?? 0;

  const oy = part.oy ?? part.offsetY ??
    part.offset?.y ?? part.offset?.[1] ?? 0;

  const x = part.x ?? boss.x + ox;
  const y = part.y ?? boss.y + oy;

  const px = part.px ?? part.prevX ?? previousX(boss) + ox;
  const py = part.py ?? part.prevY ?? previousY(boss) + oy;

  return sweepDisc(
    previousX(shot) - px,
    previousY(shot) - py,
    shot.x - x, shot.y - y,
    0, 0,
    radiusOf(shot) + radiusOf(part)
  );
}

export function testBossPart(shot, boss, part) {
  return Boolean(shot && Number.isFinite(bossContactTime(shot, boss, part)));
}

export function clampToFlightBounds(entity, bounds = PLAYFIELD) {
  const nested = bounds.heroBounds ?? bounds.playerBounds ?? bounds.hero ?? {};

  const left = bounds.heroLeft ?? nested.left ??
    bounds.minX ?? bounds.left ?? -5.6;

  const right = bounds.heroRight ?? nested.right ??
    bounds.maxX ?? bounds.right ?? 5.6;

  const bottom = bounds.heroBottom ?? nested.bottom ??
    bounds.minY ?? bounds.bottom ?? -3.2;

  const top = bounds.heroTop ?? nested.top ??
    bounds.maxY ?? bounds.top ?? 3.2;

  const x = clamp(entity.x, left, right);
  const y = clamp(entity.y, bottom, top);

  if ((x <= left && entity.vx < 0) ||
    (x >= right && entity.vx > 0)) entity.vx = 0;

  if ((y <= bottom && entity.vy < 0) ||
    (y >= top && entity.vy > 0)) entity.vy = 0;

  entity.x = x;
  entity.y = y;

  return entity;
}

const PRIORITY = {
  special: 0,
  fetchTether: 1,
  fetch: 2,
  shield: 3,
  note: 4,
  boss: 5,
  pickup: 6,
  hostile: 7,
  hazard: 8,
  ram: 9,
  cable: 10,
  bossBody: 11,
  graze: 12
};

function compareContacts(a, b) {
  const difference = a.t - b.t;

  if (Math.abs(difference) > 1e-7) return difference;

  return (PRIORITY[a.type] ?? 99) -
    (PRIORITY[b.type] ?? 99) ||
    a.order - b.order;
}

function specialContact(special, entity) {
  const r0 = Math.max(0, special.previousRadius ?? 0) + radiusOf(entity);
  const r1 = Math.max(0, special.radius ?? 0) + radiusOf(entity);

  const x = previousX(entity) - previousX(special);
  const y = previousY(entity) - previousY(special);

  const dx = entity.x - special.x - x;
  const dy = entity.y - special.y - y;
  const dr = r1 - r0;

  return firstQuadraticRoot(
    dx * dx + dy * dy - dr * dr,
    2 * (x * dx + y * dy - r0 * dr),
    x * x + y * y - r0 * r0
  );
}

export function createCollisionWorld(bounds = PLAYFIELD, cellSize = 0.78) {
  const size = Number.isFinite(cellSize)
    ? Math.max(0.16, cellSize) : 0.78;

  let left;
  let right;
  let bottom;
  let top;

  let columns = 0;
  let rows = 0;
  let grid = [];

  const used = [];
  const candidates = [];
  const contactPool = [];

  const stamps = new WeakMap();
  const pierced = new WeakMap();

  let stamp = 0;
  let contactsUsed = 0;
  let order = 0;

  function configure() {
    const nextLeft = (bounds.left ?? -5.6) - 3.5;
    const nextRight = (bounds.right ?? 5.6) + 5;
    const nextBottom = (bounds.bottom ?? -3.2) - 3;
    const nextTop = (bounds.top ?? 3.2) + 3;

    if (nextLeft === left && nextRight === right &&
      nextBottom === bottom && nextTop === top) return;

    left = nextLeft;
    right = nextRight;
    bottom = nextBottom;
    top = nextTop;

    columns = Math.max(1, Math.ceil((right - left) / size));
    rows = Math.max(1, Math.ceil((top - bottom) / size));

    grid = Array.from({ length: columns * rows }, () => []);
    used.length = 0;
  }

  configure();

  const ix = x => clamp(
    Math.floor((x - left) / size), 0, columns - 1
  );

  const iy = y => clamp(
    Math.floor((y - bottom) / size), 0, rows - 1
  );

  function clear() {
    for (const index of used) grid[index].length = 0;
    used.length = 0;
    candidates.length = 0;
  }

  function insert(entity, padding = radiusOf(entity)) {
    if (!active(entity)) return;

    let x0;
    let x1;
    let y0;
    let y1;

    if (entity.kind === ENTITY_KIND.TETHER) {
      x0 = Math.min(
        entity.ax, entity.bx,
        entity.pax ?? entity.ax, entity.pbx ?? entity.bx
      );

      x1 = Math.max(
        entity.ax, entity.bx,
        entity.pax ?? entity.ax, entity.pbx ?? entity.bx
      );

      y0 = Math.min(
        entity.ay, entity.by,
        entity.pay ?? entity.ay, entity.pby ?? entity.by
      );

      y1 = Math.max(
        entity.ay, entity.by,
        entity.pay ?? entity.ay, entity.pby ?? entity.by
      );
    } else {
      x0 = Math.min(previousX(entity), entity.x);
      x1 = Math.max(previousX(entity), entity.x);
      y0 = Math.min(previousY(entity), entity.y);
      y1 = Math.max(previousY(entity), entity.y);
    }

    if (!Number.isFinite(x0 + x1 + y0 + y1)) return;

    const minX = ix(x0 - padding);
    const maxX = ix(x1 + padding);
    const minY = iy(y0 - padding);
    const maxY = iy(y1 + padding);

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const index = y * columns + x;
        const cell = grid[index];

        if (!cell.length) used.push(index);
        cell.push(entity);
      }
    }
  }

  function rebuild(state) {
    clear();
    configure();

    for (const enemy of state.enemies) {
      insert(enemy,
        shieldEnabled(enemy) ? shieldRadius(enemy) : radiusOf(enemy)
      );
    }

    for (const shot of state.hostile) insert(shot);
    for (const mine of state.hazards) insert(mine);

    for (const pickup of state.pickups) {
      insert(pickup,
        Math.max(radiusOf(pickup), pickup.collectRadius ?? 0.43)
      );
    }

    for (const cable of state.tethers) insert(cable);

    return api;
  }

  function queryBox(x0, y0, x1, y1, out) {
    out.length = 0;

    if (!Number.isFinite(x0 + y0 + x1 + y1)) return out;

    const minX = ix(Math.min(x0, x1));
    const maxX = ix(Math.max(x0, x1));
    const minY = iy(Math.min(y0, y1));
    const maxY = iy(Math.max(y0, y1));

    stamp++;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const cell = grid[y * columns + x];

        for (const entity of cell) {
          if (!active(entity) || stamps.get(entity) === stamp) continue;

          stamps.set(entity, stamp);
          out.push(entity);
        }
      }
    }

    return out;
  }

  function queryCircle(x, y, radius, out = []) {
    radius = Math.max(0, radius);

    queryBox(x - radius, y - radius, x + radius, y + radius, out);

    let count = 0;

    for (const entity of out) {
      const r = radius + radiusOf(entity);

      if (entity.kind === ENTITY_KIND.TETHER) {
        const point = { x, y };

        if (Number.isFinite(sweptCable(point, entity, r))) {
          out[count++] = entity;
        }

        continue;
      }

      const distance = pointSegmentDistanceSq(
        x, y,
        previousX(entity), previousY(entity),
        entity.x, entity.y
      );

      if (distance <= r * r) out[count++] = entity;
    }

    out.length = count;
    return out;
  }

  function querySegment(a, b, padding = 0, out = []) {
    return queryBox(
      Math.min(a.x, b.x) - padding,
      Math.min(a.y, b.y) - padding,
      Math.max(a.x, b.x) + padding,
      Math.max(a.y, b.y) + padding,
      out
    );
  }

  function queryMoving(entity, radius) {
    return queryBox(
      Math.min(previousX(entity), entity.x) - radius,
      Math.min(previousY(entity), entity.y) - radius,
      Math.max(previousX(entity), entity.x) + radius,
      Math.max(previousY(entity), entity.y) + radius,
      candidates
    );
  }

  function contact(out, type, a, b, t, extra = null) {
    if (!Number.isFinite(t) || t < 0 || t > 1) return;

    let record = contactPool[contactsUsed];

    if (!record) {
      record = {};
      contactPool[contactsUsed] = record;
    }

    contactsUsed++;

    record.type = record.kind = type;
    record.a = record.source = a;
    record.b = record.target = b;
    record.aId = a.id;
    record.bId = b.id;
    record.aGeneration = a.generation;
    record.bGeneration = b.generation;
    record.t = record.time = t;
    record.order = order++;
    record.part = extra;

    const moving = type === 'special' ? b : a;

    record.x = lerp(previousX(moving), moving.x, t);
    record.y = lerp(previousY(moving), moving.y, t);
    record.z = lerp(moving.pz ?? moving.z ?? 0, moving.z ?? 0, t);

    out.push(record);
  }

  function rememberedHits(shot) {
    let record = pierced.get(shot);

    if (!record ||
      record.generation !== shot.generation ||
      record.id !== shot.id) {
      record = {
        id: shot.id,
        generation: shot.generation,
        targets: new Set()
      };

      pierced.set(shot, record);
    }

    if (shot.lastHitId != null) record.targets.add(shot.lastHitId);

    return record.targets;
  }

  function collectFriendly(state, out) {
    const boss = state.boss;

    for (const shot of state.friendly) {
      if (!active(shot)) continue;

      const hit = rememberedHits(shot);
      const list = queryMoving(shot, radiusOf(shot) + 0.03);

      for (const target of list) {
        if (target.kind !== ENTITY_KIND.ENEMY &&
          target.kind !== ENTITY_KIND.HAZARD) continue;

        if (hit.has(target.id)) continue;

        if (target.kind === ENTITY_KIND.ENEMY &&
          shieldEnabled(target) && !shot.ignoreShield) {
          const t = shieldContactTime(shot, target);

          if (Number.isFinite(t)) {
            contact(out, 'shield', shot, target, t);
          }
        }

        contact(
          out, 'note', shot, target,
          movingDisc(shot, target, radiusOf(shot) + radiusOf(target))
        );
      }

      if (boss?.active && !boss.destroyed && !boss.breakingApart &&
        (boss.approachProgress ?? 1) > 0.23) {
        for (const part of boss.parts) {
          if (hit.has(part.id)) continue;

          contact(
            out, 'boss', shot, part,
            bossContactTime(shot, boss, part),
            part.id
          );
        }
      }
    }
  }

  function collectHero(state, out) {
    const hero = state.hero;

    if (!active(hero)) return;

    const hitRadius = radiusOf(hero);

    const grazeRadius = Math.max(
      hitRadius + 0.08,
      hero.grazeRadius ?? HERO.grazeRadius ?? 0.61
    );

    const list = queryMoving(hero, grazeRadius);

    for (const object of list) {
      if (object.kind === ENTITY_KIND.PICKUP) {
        contact(
          out, 'pickup', object, hero,
          movingDisc(
            object, hero, hitRadius + (object.collectRadius ?? 0.43)
          )
        );
        continue;
      }

      if (object.kind === ENTITY_KIND.TETHER) {
        if (!object.armed || object.broken) continue;

        contact(out, 'cable', hero, object,
          sweptCable(hero, object, hitRadius + radiusOf(object)));

        continue;
      }

      if (object.kind !== ENTITY_KIND.HOSTILE &&
        object.kind !== ENTITY_KIND.ENEMY &&
        object.kind !== ENTITY_KIND.HAZARD) continue;

      if (object.kind !== ENTITY_KIND.ENEMY &&
        object.armed === false) continue;

      const radius = radiusOf(object);
      const hit = movingDisc(object, hero, hitRadius + radius);

      if (Number.isFinite(hit)) {
        const type = object.kind === ENTITY_KIND.HOSTILE
          ? 'hostile'
          : object.kind === ENTITY_KIND.HAZARD ? 'hazard' : 'ram';

        contact(out, type, object, hero, hit);
        continue;
      }

      if (object.grazed || hero.invulnerable > 0) continue;

      const near = movingDisc(object, hero, grazeRadius + radius);

      if (!Number.isFinite(near)) continue;

      const dx = object.x - hero.x;
      const dy = object.y - hero.y;

      const relativeX = dx - (previousX(object) - previousX(hero));
      const relativeY = dy - (previousY(object) - previousY(hero));

      const speed2 = relativeX * relativeX + relativeY * relativeY;

      if (speed2 <= EPSILON) continue;

      const oldDot = (dx - relativeX) * relativeX +
        (dy - relativeY) * relativeY;

      const newDot = dx * relativeX + dy * relativeY;

      // Award only a genuine crossing of the closest point. A stationary
      // ship newly spawned inside the graze radius is not a near miss.
      if (oldDot < 0 && newDot >= -EPSILON) {
        contact(
          out, 'graze', object, hero,
          nearestApproach(object, hero)
        );
      }
    }

    const boss = state.boss;

    if (boss?.active && boss.visible !== false &&
      !boss.destroyed && !boss.breakingApart &&
      (boss.approachProgress ?? 1) > 0.83) {
      contact(
        out, 'bossBody', hero, boss,
        movingDisc(hero, boss, hitRadius + (boss.bodyRadius ?? 1.98))
      );
    }
  }

  function collectDog(state, out) {
    const dog = state.dog;

    if (!dog?.fetching || dog.dead ||
      dog.fetchProgress < 0.055 ||
      dog.fetchProgress > 0.92) return;

    const list = queryMoving(dog, radiusOf(dog) + 0.16);

    for (const object of list) {
      if (object._fetchStamp === dog.fetchId) continue;

      if (object.kind === ENTITY_KIND.TETHER) {
        if (object.broken || object.visible === false) continue;

        contact(
          out, 'fetchTether', dog, object,
          sweptCable(
            dog, object,
            radiusOf(dog) + radiusOf(object) + 0.1
          )
        );
      } else if (
        object.kind === ENTITY_KIND.ENEMY ||
        object.kind === ENTITY_KIND.HAZARD ||
        object.kind === ENTITY_KIND.HOSTILE
      ) {
        contact(
          out, 'fetch', dog, object,
          movingDisc(
            dog, object,
            radiusOf(dog) + radiusOf(object) + 0.11
          )
        );
      }
    }
  }

  function collectSpecial(state, out) {
    const special = state.special;

    if (!special?.active || !special.released ||
      !(special.radius > 0)) return;

    for (const list of [
      state.enemies,
      state.hostile,
      state.hazards,
      state.tethers
    ]) {
      for (const object of list) {
        if (!active(object) ||
          object._specialStamp === special.id) continue;

        const t = object.kind === ENTITY_KIND.TETHER
          ? sweptCable(
              special,
              object,
              Math.max(0, special.previousRadius ?? 0) + radiusOf(object),
              Math.max(0, special.radius ?? 0) + radiusOf(object)
            )
          : specialContact(special, object);

        contact(out, 'special', special, object, t);
      }
    }

    const boss = state.boss;

    if (boss?.active && !boss.destroyed && !boss.breakingApart) {
      for (const part of boss.parts) {
        if (!part.vulnerable || !active(part) || part.detached ||
          part._specialStamp === special.id) continue;

        contact(
          out, 'special', special, part,
          specialContact(special, part),
          part.id
        );
      }
    }
  }

  function collectContacts(state, out = state.contacts ?? []) {
    out.length = 0;
    contactsUsed = 0;
    order = 0;

    collectSpecial(state, out);
    collectDog(state, out);
    collectFriendly(state, out);
    collectHero(state, out);

    out.sort(compareContacts);

    return out;
  }

  const api = {
    rebuild,
    queryCircle,
    querySegment,
    collectContacts,
    clear,

    get cellSize() { return size; },
    get columns() { return columns; },
    get rows() { return rows; },
    get occupiedCells() { return used.length; },
    get contactCapacity() { return contactPool.length; }
  };

  return api;
}