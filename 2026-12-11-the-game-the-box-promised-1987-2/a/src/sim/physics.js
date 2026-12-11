import {
  EPSILON,
  clamp,
  lerp,
  approach
} from '../core/math.js';

import {
  CLOCK,
  WORLD,
  HERO
} from '../data/tuning.js';

import {
  surfaceHeightAt
} from '../world/terrain.js';

import {
  ENTITY_GROUPS
} from './entities.js';

const GROUP = ENTITY_GROUPS;

const STEP = CLOCK.dt;
const SKIN = 0.001;
const CONTACT_EPSILON = 0.01;

export const PHYSICS_CONSTANTS = Object.freeze({
  gravity: WORLD.gravity ?? HERO.gravity ?? 2250,
  terminalVelocity: WORLD.terminalVelocity ??
    WORLD.maxFallSpeed ??
    HERO.maxFallSpeed ??
    1190,

  runSpeed: HERO.runSpeed ??
    HERO.moveSpeed ??
    HERO.speed ??
    345,

  crouchSpeed: HERO.crouchSpeed ??
    HERO.crouchWalkSpeed ??
    143,

  acceleration: HERO.acceleration ??
    HERO.groundAcceleration ??
    2470,

  airAcceleration: HERO.airAcceleration ??
    HERO.airControlAcceleration ??
    1450,

  deceleration: HERO.deceleration ??
    HERO.friction ??
    2830,

  jumpSpeed: Math.abs(
    HERO.jumpSpeed ??
    HERO.jumpVelocity ??
    HERO.jumpImpulse ??
    855
  ),

  jumpCut: HERO.jumpCutMultiplier ??
    HERO.jumpReleaseMultiplier ??
    0.49,

  stepHeight: HERO.stepHeight ??
    WORLD.stepHeight ??
    23,

  groundSnap: HERO.groundSnap ??
    WORLD.groundSnap ??
    7,

  cellSize: WORLD.spatialHashCellSize ??
    WORLD.cellSize ??
    160
});

const P = PHYSICS_CONSTANTS;

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function box(left, top, right, bottom) {
  return {
    x: left,
    y: top,
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    centerX: (left + right) * 0.5,
    centerY: (top + bottom) * 0.5
  };
}

function boundsOf(value) {
  if (!value) return box(0, 0, 0, 0);

  const left = value.left ?? value.minX ?? value.x ?? 0;
  const top = value.top ?? value.minY ?? value.y ?? 0;

  const right = value.right ??
    value.maxX ??
    left + (value.width ?? value.w ?? 0);

  const bottom = value.bottom ??
    value.maxY ??
    top + (value.height ?? value.h ?? 0);

  return box(
    Math.min(left, right),
    Math.min(top, bottom),
    Math.max(left, right),
    Math.max(top, bottom)
  );
}

function translated(bounds, dx, dy) {
  return box(
    bounds.left + dx,
    bounds.top + dy,
    bounds.right + dx,
    bounds.bottom + dy
  );
}

function expanded(bounds, x, y = x) {
  return box(
    bounds.left - x,
    bounds.top - y,
    bounds.right + x,
    bounds.bottom + y
  );
}

function union(a, b) {
  return box(
    Math.min(a.left, b.left),
    Math.min(a.top, b.top),
    Math.max(a.right, b.right),
    Math.max(a.bottom, b.bottom)
  );
}

function overlaps(a, b, tolerance = 0) {
  return a.left <= b.right + tolerance &&
    a.right >= b.left - tolerance &&
    a.top <= b.bottom + tolerance &&
    a.bottom >= b.top - tolerance;
}

function strictOverlap(a, b) {
  return a.left < b.right - SKIN &&
    a.right > b.left + SKIN &&
    a.top < b.bottom - SKIN &&
    a.bottom > b.top + SKIN;
}

function active(entity) {
  return Boolean(
    entity &&
    entity.active !== false &&
    entity.enabled !== false &&
    entity.collidable !== false &&
    !entity.removed &&
    !entity.pendingRemoval &&
    !entity.destroyed &&
    !entity.dead &&
    !entity.consumed
  );
}

function solidSurface(surface) {
  return Boolean(
    surface &&
    surface.active !== false &&
    surface.enabled !== false &&
    surface.solid !== false
  );
}

function isSurface(value) {
  return Boolean(
    value &&
    !value.category &&
    (
      value.walkable !== undefined ||
      value.oneWay !== undefined ||
      value.material === 'grid' ||
      value.isSurface
    )
  );
}

function groupOf(entity) {
  if (isSurface(entity)) return GROUP.world;

  return entity.group ??
    entity.collisionGroup ??
    0;
}

function matchesMask(entity, mask) {
  if (mask === undefined || mask === null || mask === -1) {
    return true;
  }

  if (typeof mask === 'function') return mask(entity);

  if (Array.isArray(mask)) {
    return mask.includes(entity.category) ||
      mask.includes(entity.type) ||
      mask.includes(entity.kind) ||
      mask.includes(groupOf(entity));
  }

  if (typeof mask === 'string') {
    return entity.category === mask ||
      entity.type === mask ||
      entity.kind === mask;
  }

  return Boolean(groupOf(entity) & mask);
}

function surfaceBox(surface) {
  if (surface.bounds) return boundsOf(surface.bounds);

  const left = surface.left ?? surface.x;
  const top = surface.top ?? surface.y;
  const right = surface.right ?? left + surface.width;
  const endY = surface.endY ?? top;
  const height = surface.height ?? 1;

  return box(
    left,
    Math.min(top, endY),
    right,
    Math.max(top, endY) + height
  );
}

function surfaceTop(surface, x) {
  return surfaceHeightAt(surface, x);
}

function sourceValues(source) {
  if (!source) return [];

  if (Array.isArray(source)) return source;

  if (source instanceof Map || source instanceof Set) {
    return source.values();
  }

  if (typeof source.values === 'function') {
    return source.values();
  }

  if (source.entities instanceof Map) {
    return source.entities.values();
  }

  if (Array.isArray(source.items)) return source.items;

  if (typeof source[Symbol.iterator] === 'function') {
    return source;
  }

  return [];
}

export function getCollider(entity) {
  if (!entity) return box(0, 0, 0, 0);

  if (isSurface(entity)) return surfaceBox(entity);

  if (
    entity.category === 'bossComponent' &&
    entity.bounds
  ) {
    return boundsOf(entity.bounds);
  }

  if (
    entity.worldBounds ||
    entity.collisionBounds
  ) {
    return boundsOf(
      entity.worldBounds ?? entity.collisionBounds
    );
  }

  if (
    entity.left !== undefined &&
    entity.right !== undefined &&
    entity.top !== undefined &&
    entity.bottom !== undefined &&
    !entity.collider &&
    !entity.category
  ) {
    return boundsOf(entity);
  }

  const collider = entity.collider ?? {};

  const x = finite(
    entity.worldX ??
    entity.x ??
    entity.transform?.x
  );

  const y = finite(
    entity.worldY ??
    entity.y ??
    entity.transform?.y
  );

  const radius = collider.radius ?? entity.radius ?? 0;

  let width = Math.max(
    SKIN,
    collider.width ??
    entity.colliderWidth ??
    entity.width ??
    radius * 2
  );

  let height = Math.max(
    SKIN,
    collider.height ??
    entity.colliderHeight ??
    entity.height ??
    radius * 2
  );

  if (entity.category === 'hero' && entity.crouching) {
    height = entity.crouchHeight ??
      entity.crouchedHeight ??
      height;
  }

  if (
    entity.category === 'enemy' &&
    entity.sentry &&
    entity.exposure !== undefined
  ) {
    height *= clamp(entity.exposure, 0.04, 1);
  }

  if (
    entity.category === 'hazard' &&
    entity.currentRadius > 0 &&
    entity.shape === 'hemisphere'
  ) {
    const ratio = entity.height /
      Math.max(SKIN, entity.maxRadius ?? entity.radius);

    width = entity.currentRadius * 2;
    height = entity.currentRadius * ratio;
  }

  const offsetX = collider.offsetX ??
    entity.colliderOffsetX ??
    0;

  const offsetY = collider.offsetY ??
    entity.colliderOffsetY ??
    0;

  const anchor = collider.anchor ??
    entity.anchor ??
    'center';

  const cx = x + offsetX;
  const cy = y + offsetY;

  let left = cx - width * 0.5;
  let top = cy - height * 0.5;

  if (
    anchor === 'feet' ||
    anchor === 'base' ||
    anchor === 'ground' ||
    anchor === 'socket' ||
    anchor === 'bottom'
  ) {
    top = cy - height;
  } else if (
    anchor === 'left' ||
    anchor === 'topLeft' ||
    anchor === 'topleft'
  ) {
    left = cx;
    top = cy;
  } else if (anchor === 'top') {
    top = cy;
  }

  const result = box(
    left,
    top,
    left + width,
    top + height
  );

  result.shape = collider.shape ?? 'aabb';
  result.radius = radius;
  result.anchor = anchor;
  result.entityId = entity.id;

  return result;
}

export function movingSurfaceDelta(surface) {
  if (!surface) {
    return { x: 0, y: 0, dx: 0, dy: 0 };
  }

  const x = finite(
    surface.dx,
    finite(surface.x) -
      finite(surface.prevX, surface.x)
  );

  const y = finite(
    surface.dy,
    finite(surface.y) -
      finite(surface.prevY, surface.y)
  );

  return { x, y, dx: x, dy: y };
}

export function overlapDepth(a, b) {
  const aa = boundsOf(a);
  const bb = boundsOf(b);

  const ox = Math.min(aa.right, bb.right) -
    Math.max(aa.left, bb.left);

  const oy = Math.min(aa.bottom, bb.bottom) -
    Math.max(aa.top, bb.top);

  if (ox <= 0 || oy <= 0) return null;

  const left = bb.left - aa.right;
  const right = bb.right - aa.left;
  const up = bb.top - aa.bottom;
  const down = bb.bottom - aa.top;

  const dx = Math.abs(left) < Math.abs(right)
    ? left
    : right;

  const dy = Math.abs(up) < Math.abs(down)
    ? up
    : down;

  const horizontal = Math.abs(dx) < Math.abs(dy);

  const normal = horizontal
    ? { x: Math.sign(dx), y: 0 }
    : { x: 0, y: Math.sign(dy) };

  return {
    x: horizontal ? dx : 0,
    y: horizontal ? 0 : dy,
    dx,
    dy,
    overlapX: ox,
    overlapY: oy,
    depth: horizontal ? Math.abs(dx) : Math.abs(dy),
    normal,
    normalX: normal.x,
    normalY: normal.y
  };
}

export function segmentAabb(start, end, bounds) {
  const b = boundsOf(bounds);

  const x = start.x;
  const y = start.y;

  const dx = end.x - x;
  const dy = end.y - y;

  let near = 0;
  let far = 1;

  let nx = 0;
  let ny = 0;

  const inside =
    x >= b.left &&
    x <= b.right &&
    y >= b.top &&
    y <= b.bottom;

  if (Math.abs(dx) < EPSILON) {
    if (x < b.left || x > b.right) return null;
  } else {
    let t0 = (b.left - x) / dx;
    let t1 = (b.right - x) / dx;

    let normal = -1;

    if (t0 > t1) {
      [t0, t1] = [t1, t0];
      normal = 1;
    }

    if (t0 > near) {
      near = t0;
      nx = normal;
      ny = 0;
    }

    far = Math.min(far, t1);

    if (near > far) return null;
  }

  if (Math.abs(dy) < EPSILON) {
    if (y < b.top || y > b.bottom) return null;
  } else {
    let t0 = (b.top - y) / dy;
    let t1 = (b.bottom - y) / dy;

    let normal = -1;

    if (t0 > t1) {
      [t0, t1] = [t1, t0];
      normal = 1;
    }

    if (t0 > near) {
      near = t0;
      nx = 0;
      ny = normal;
    }

    far = Math.min(far, t1);

    if (near > far) return null;
  }

  if (far < 0 || near > 1) return null;

  if (inside || (nx === 0 && ny === 0)) {
    if (Math.abs(dx) > Math.abs(dy)) {
      nx = -Math.sign(dx);
      ny = 0;
    } else {
      nx = 0;
      ny = -Math.sign(dy);
    }

    if (!nx && !ny) ny = -1;
  }

  const t = clamp(near, 0, 1);

  const point = {
    x: x + dx * t,
    y: y + dy * t
  };

  return {
    t,
    time: t,
    fraction: t,
    entryTime: t,
    exitTime: clamp(far, 0, 1),
    x: point.x,
    y: point.y,
    point,
    normal: { x: nx, y: ny },
    normalX: nx,
    normalY: ny,
    inside,
    startedInside: inside
  };
}

export function sweepAabb(moving, delta, target) {
  const a = boundsOf(moving);
  const b = boundsOf(target);

  const dx = delta.x ?? delta.dx ?? 0;
  const dy = delta.y ?? delta.dy ?? 0;

  const penetration = overlapDepth(a, b);

  if (penetration) {
    return {
      t: 0,
      time: 0,
      fraction: 0,
      entryTime: 0,
      exitTime: 0,
      x: a.centerX,
      y: a.centerY,
      point: {
        x: a.centerX,
        y: a.centerY
      },
      normal: penetration.normal,
      normalX: penetration.normal.x,
      normalY: penetration.normal.y,
      inside: true,
      startedInside: true,
      penetration
    };
  }

  const halfWidth = a.width * 0.5;
  const halfHeight = a.height * 0.5;

  const targetBox = expanded(
    b,
    halfWidth,
    halfHeight
  );

  const hit = segmentAabb(
    { x: a.centerX, y: a.centerY },
    {
      x: a.centerX + dx,
      y: a.centerY + dy
    },
    targetBox
  );

  if (!hit) return null;

  if (hit.t <= EPSILON) {
    const movingAway =
      (a.right <= b.left + SKIN && dx <= 0) ||
      (a.left >= b.right - SKIN && dx >= 0) ||
      (a.bottom <= b.top + SKIN && dy <= 0) ||
      (a.top >= b.bottom - SKIN && dy >= 0);

    if (movingAway) return null;

    if (a.right <= b.left + SKIN && dx > 0) {
      hit.normal = { x: -1, y: 0 };
    } else if (a.left >= b.right - SKIN && dx < 0) {
      hit.normal = { x: 1, y: 0 };
    } else if (a.bottom <= b.top + SKIN && dy > 0) {
      hit.normal = { x: 0, y: -1 };
    } else if (a.top >= b.bottom - SKIN && dy < 0) {
      hit.normal = { x: 0, y: 1 };
    }

    hit.normalX = hit.normal.x;
    hit.normalY = hit.normal.y;

    hit.inside = false;
    hit.startedInside = false;
  }

  hit.contact = {
    x: hit.point.x - hit.normal.x * halfWidth,
    y: hit.point.y - hit.normal.y * halfHeight
  };

  return hit;
}

export class SpatialHash {
  constructor(cellSize = P.cellSize) {
    this.cellSize = Math.max(8, finite(cellSize, 160));
    this.inverseCellSize = 1 / this.cellSize;

    this.cells = new Map();
    this.bounds = new Map();

    this._oversized = new Set();
    this._seen = new Set();
    this._pool = [];

    this.maxCellsPerItem = 1024;
  }

  clear() {
    for (const bucket of this.cells.values()) {
      bucket.length = 0;

      if (this._pool.length < 512) {
        this._pool.push(bucket);
      }
    }

    this.cells.clear();
    this.bounds.clear();
    this._oversized.clear();
    this._seen.clear();

    return this;
  }

  _key(x, y) {
    return `${x}:${y}`;
  }

  insert(id, bounds) {
    if (id === undefined || id === null || !bounds) {
      return false;
    }

    const b = boundsOf(bounds);

    if (
      !Number.isFinite(b.left) ||
      !Number.isFinite(b.top) ||
      !Number.isFinite(b.right) ||
      !Number.isFinite(b.bottom)
    ) return false;

    this.bounds.set(id, b);

    const x0 = Math.floor(b.left * this.inverseCellSize);
    const x1 = Math.floor(b.right * this.inverseCellSize);
    const y0 = Math.floor(b.top * this.inverseCellSize);
    const y1 = Math.floor(b.bottom * this.inverseCellSize);

    const count = (x1 - x0 + 1) * (y1 - y0 + 1);

    if (count > this.maxCellsPerItem) {
      this._oversized.add(id);
      return true;
    }

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const key = this._key(x, y);

        let bucket = this.cells.get(key);

        if (!bucket) {
          bucket = this._pool.pop() ?? [];
          this.cells.set(key, bucket);
        }

        bucket.push(id);
      }
    }

    return true;
  }

  query(bounds, output = []) {
    const b = boundsOf(bounds);

    const seen = this._seen;
    seen.clear();

    if (output instanceof Set) output.clear();
    else output.length = 0;

    const append = id => {
      if (seen.has(id)) return;
      seen.add(id);

      const itemBounds = this.bounds.get(id);

      if (!itemBounds || !overlaps(itemBounds, b)) return;

      if (output instanceof Set) output.add(id);
      else output.push(id);
    };

    const x0 = Math.floor(b.left * this.inverseCellSize);
    const x1 = Math.floor(b.right * this.inverseCellSize);
    const y0 = Math.floor(b.top * this.inverseCellSize);
    const y1 = Math.floor(b.bottom * this.inverseCellSize);

    const count = (x1 - x0 + 1) * (y1 - y0 + 1);

    if (!Number.isFinite(count) || count > 4096) {
      for (const id of this.bounds.keys()) append(id);
    } else {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const bucket = this.cells.get(this._key(x, y));

          if (!bucket) continue;

          for (const id of bucket) append(id);
        }
      }

      for (const id of this._oversized) append(id);
    }

    return output;
  }
}

function releaseSupport(character) {
  character.grounded = false;
  character.supportId = null;
  character.platformId = null;
  character.supportY = Infinity;
  character.groundNormalX = 0;
  character.groundNormalY = -1;
}

function attachSupport(character, surface, height) {
  const slope = surface.slope ?? 0;
  const inverse = 1 / Math.sqrt(1 + slope * slope);

  character.grounded = true;
  character.supportId = surface.id;
  character.platformId = surface.moving
    ? surface.platformId ?? surface.id
    : null;

  character.supportY = height;
  character.groundY = height;

  character.groundNormalX = slope * inverse;
  character.groundNormalY = -inverse;

  character.vy = 0;
}

function usableFloor(surface, character) {
  if (!solidSurface(surface)) return false;
  if (surface.walkable === false) return false;

  if (
    surface.oneWay &&
    (
      character.dropThroughTimer > 0 ||
      character.ignoreOneWay ||
      character.ignoreSurfaceId === surface.id
    )
  ) return false;

  return true;
}

function footSpan(character, bounds) {
  const inset = Math.min(
    bounds.width * 0.27,
    character.footInset ?? 13
  );

  return {
    left: bounds.left + inset,
    right: bounds.right - inset
  };
}

function floorHeight(surface, bounds) {
  return surfaceTop(
    surface,
    clamp(bounds.centerX, surface.left, surface.right)
  );
}

function oldSurfaceTop(surface, x) {
  const delta = movingSurfaceDelta(surface);

  return surfaceTop(surface, x + delta.x) - delta.y;
}

function projectedSurface(surface, time, dt) {
  if (!surface.moving) return surface;

  const dx = (surface.vx ?? 0) * time;
  const dy = (surface.vy ?? 0) * time;

  const x = surface.left + dx;
  const y = surface.top + dy;

  const endY = y + (surface.slope ?? 0) * surface.width;

  return {
    ...surface,
    x,
    y,
    left: x,
    top: y,
    right: x + surface.width,
    bottom: y + surface.height,
    centerX: x + surface.width * 0.5,
    centerY: y + surface.height * 0.5,
    endY,
    dx: (surface.vx ?? 0) * dt,
    dy: (surface.vy ?? 0) * dt,
    bounds: {
      left: x,
      right: x + surface.width,
      top: Math.min(y, endY),
      bottom: Math.max(y, endY) + surface.height
    }
  };
}

export class PhysicsSystem {
  constructor(terrain) {
    this.terrain = terrain;

    this.hash = new SpatialHash();
    this.spatialHash = this.hash;

    this.entities = null;
    this.surfaces = [];

    this._records = [];
    this._indices = [];
    this._surfaceMap = new Map();

    this._revision = 0;

    this.stats = {
      rebuilds: 0,
      indexedEntities: 0,
      indexedSurfaces: 0,
      queries: 0,
      sweeps: 0,
      narrowPhaseTests: 0,
      contacts: 0
    };
  }

  rebuild(entities, surfaces = this.terrain?.surfaces ?? []) {
    this.entities = entities;
    this.surfaces = Array.from(sourceValues(surfaces));

    this.hash.clear();
    this._records.length = 0;
    this._surfaceMap.clear();

    this._revision++;

    this.stats.rebuilds++;
    this.stats.indexedEntities = 0;
    this.stats.indexedSurfaces = 0;
    this.stats.queries = 0;
    this.stats.sweeps = 0;
    this.stats.narrowPhaseTests = 0;
    this.stats.contacts = 0;

    const insert = (target, bounds, previous, surface) => {
      const index = this._records.length;

      const broad = previous
        ? union(bounds, previous)
        : bounds;

      this._records.push({
        target,
        bounds,
        previous: previous ?? bounds,
        surface,
        group: surface ? GROUP.world : groupOf(target),
        index
      });

      this.hash.insert(index, broad);
    };

    for (const surface of this.surfaces) {
      if (!solidSurface(surface)) continue;
      if (this._surfaceMap.has(surface.id)) continue;

      this._surfaceMap.set(surface.id, surface);

      const bounds = surfaceBox(surface);
      const delta = movingSurfaceDelta(surface);

      insert(
        surface,
        bounds,
        surface.moving
          ? translated(bounds, -delta.x, -delta.y)
          : bounds,
        true
      );

      this.stats.indexedSurfaces++;
    }

    for (const entity of sourceValues(entities)) {
      if (!active(entity)) continue;

      if (
        entity.category === 'effect' ||
        entity.category === 'particle'
      ) continue;

      if (
        entity.category === 'boss' &&
        Array.isArray(entity.collisionTargets)
      ) {
        for (const component of entity.collisionTargets) {
          if (!active(component)) continue;

          const current = getCollider(component);

          const previous = component.previousBounds
            ? boundsOf(component.previousBounds)
            : current;

          insert(component, current, previous, false);
          this.stats.indexedEntities++;
        }

        continue;
      }

      const current = getCollider(entity);

      const previous = translated(
        current,
        finite(entity.prevX, entity.x) - entity.x,
        finite(entity.prevY, entity.y) - entity.y
      );

      insert(entity, current, previous, false);
      this.stats.indexedEntities++;
    }

    return this;
  }

  integrate(entity, dt = STEP) {
    if (!entity || !(dt > 0)) return entity;

    const gravity = entity.gravity ??
      (
        entity.flying ||
        entity.sentry ||
        entity.category === 'projectile'
          ? 0
          : P.gravity
      );

    const gravityScale = entity.gravityScale ?? 1;

    const ax = entity.ax ?? entity.accelerationX ?? 0;
    const ay = entity.ay ?? entity.accelerationY ?? 0;

    entity.vx = finite(entity.vx) + ax * dt;
    entity.vy = finite(entity.vy) +
      (ay + gravity * gravityScale) * dt;

    if (entity.drag > 0) {
      const drag = Math.exp(-entity.drag * dt);

      entity.vx *= drag;
      entity.vy *= drag;
    }

    const terminal = entity.terminalVelocity ??
      entity.maxFallSpeed ??
      P.terminalVelocity;

    if (gravity > 0) {
      entity.vy = Math.min(terminal, entity.vy);
    }

    entity.x += entity.vx * dt;
    entity.y += entity.vy * dt;

    if (entity.angularVelocity) {
      entity.rotation = (entity.rotation ?? 0) +
        entity.angularVelocity * dt;
    }

    return entity;
  }

  ridePlatform(character, platform, dt = STEP) {
    if (!character || !platform || !character.grounded) {
      return false;
    }

    const surface = platform.surface ?? platform;

    if (!solidSurface(surface)) {
      releaseSupport(character);
      return false;
    }

    const support = character.supportId ??
      character.platformId;

    if (
      support !== surface.id &&
      support !== platform.id &&
      support !== surface.platformId &&
      support !== surface.pathId
    ) return false;

    const delta = movingSurfaceDelta(surface);

    character.x += delta.x;
    character.y += delta.y;

    character.supportY = finite(
      character.supportY,
      character.y - delta.y
    ) + delta.y;

    character.groundY = character.supportY;

    character.platformVelocityX = dt > 0
      ? delta.x / dt
      : 0;

    character.platformVelocityY = dt > 0
      ? delta.y / dt
      : 0;

    character.platformDeltaX = delta.x;
    character.platformDeltaY = delta.y;

    character.platformId = surface.platformId ??
      surface.id;

    return true;
  }

  _surfacesFor(character, dt) {
    const current = getCollider(character);

    const dx = finite(character.vx) * dt;
    const dy = finite(character.vy) * dt;

    const area = expanded(
      union(current, translated(current, dx, dy)),
      Math.max(16, P.stepHeight + 3),
      Math.max(32, P.stepHeight + P.groundSnap + 5)
    );

    if (this.terrain?.querySurfaces) {
      return this.terrain.querySurfaces(area);
    }

    return this.surfaces.filter(surface =>
      solidSurface(surface) &&
      overlaps(surfaceBox(surface), area)
    );
  }

  _canStep(character, candidate, surfaces, rise) {
    if (!character.grounded || rise <= 0) return false;

    const maxStep = character.stepHeight ?? P.stepHeight;

    if (rise > maxStep + SKIN) return false;

    const current = getCollider(character);
    const raised = translated(current, 0, -rise - SKIN);

    for (const surface of surfaces) {
      if (
        !solidSurface(surface) ||
        surface === candidate ||
        surface.oneWay ||
        surface.id === character.supportId
      ) continue;

      const b = surfaceBox(surface);

      if (!strictOverlap(raised, b)) continue;

      const top = floorHeight(surface, raised);

      if (raised.bottom <= top + SKIN) continue;

      return false;
    }

    return true;
  }

  _moveHorizontal(character, surfaces, dx) {
    if (Math.abs(dx) < EPSILON) return;

    const before = getCollider(character);

    character.x += dx;

    for (const surface of surfaces) {
      if (
        !solidSurface(surface) ||
        surface.oneWay ||
        surface.ignoreSides ||
        surface.id === character.supportId
      ) continue;

      const after = getCollider(character);

      const left = surface.left;
      const right = surface.right;

      if (
        after.right <= left + SKIN ||
        after.left >= right - SKIN
      ) continue;

      const top = floorHeight(surface, after);
      const bottom = surface.bottom ??
        top + surface.height;

      if (
        after.bottom <= top + SKIN ||
        after.top >= bottom - SKIN
      ) continue;

      const fromLeft = dx > 0 &&
        before.right <= left + CONTACT_EPSILON;

      const fromRight = dx < 0 &&
        before.left >= right - CONTACT_EPSILON;

      if (!fromLeft && !fromRight) continue;

      const rise = after.bottom - top;

      if (this._canStep(character, surface, surfaces, rise)) {
        character.y -= rise;

        attachSupport(character, surface, top);

        character.steppedUp = true;
        character.stepRise = rise;

        continue;
      }

      if (fromLeft) {
        character.x -= after.right - left;
        character.wallRight = true;
        character.wallNormalX = -1;
      } else {
        character.x += right - after.left;
        character.wallLeft = true;
        character.wallNormalX = 1;
      }

      character.wallSurfaceId = surface.id;
      character.vx = 0;
    }
  }

  _moveVertical(character, surfaces, dy, initialBounds) {
    const before = getCollider(character);

    character.y += dy;

    const after = getCollider(character);
    const feet = footSpan(character, after);

    let landing = null;
    let landingY = Infinity;

    let ceiling = null;
    let ceilingBottom = -Infinity;

    const wasSupported = character.grounded;

    const snap = wasSupported && dy >= 0
      ? character.groundSnap ?? P.groundSnap
      : 0;

    for (const surface of surfaces) {
      if (!solidSurface(surface)) continue;

      if (
        feet.right <= surface.left + SKIN ||
        feet.left >= surface.right - SKIN
      ) continue;

      const top = floorHeight(surface, after);
      const priorTop = oldSurfaceTop(
        surface,
        initialBounds.centerX
      );

      const supporting = character.supportId === surface.id;

      const fromAbove =
        initialBounds.bottom <= priorTop + CONTACT_EPSILON ||
        before.bottom <= top + CONTACT_EPSILON ||
        supporting;

      const relativeDown =
        dy - (supporting ? 0 : surface.dy ?? 0);

      if (
        usableFloor(surface, character) &&
        relativeDown >= -CONTACT_EPSILON &&
        fromAbove &&
        after.bottom >= top - snap - CONTACT_EPSILON &&
        after.top < top
      ) {
        if (
          top < landingY - SKIN ||
          (
            Math.abs(top - landingY) <= SKIN &&
            surface.moving &&
            !landing?.moving
          )
        ) {
          landing = surface;
          landingY = top;
        }
      }

      if (
        dy < 0 &&
        !surface.oneWay &&
        !surface.ignoreUnderside
      ) {
        const bottom = surface.bottom ??
          top + surface.height;

        const previousBottom = bottom -
          (surface.dy ?? 0);

        const fromBelow =
          initialBounds.top >= previousBottom - CONTACT_EPSILON ||
          before.top >= bottom - CONTACT_EPSILON;

        if (
          fromBelow &&
          after.top <= bottom &&
          after.bottom > bottom &&
          bottom > ceilingBottom
        ) {
          ceiling = surface;
          ceilingBottom = bottom;
        }
      }
    }

    if (ceiling && dy < 0) {
      character.y += ceilingBottom - after.top;

      character.vy = 0;
      character.hitCeiling = true;
      character.ceilingSurfaceId = ceiling.id;

      releaseSupport(character);

      return null;
    }

    if (landing && dy >= -CONTACT_EPSILON) {
      character.y += landingY - after.bottom;

      const velocity = character.vy;

      attachSupport(character, landing, landingY);

      if (!character.wasGrounded) {
        character.justLanded = true;
        character.landingSpeed = Math.max(
          0,
          velocity - (landing.vy ?? 0)
        );
      }

      return landing;
    }

    releaseSupport(character);

    return null;
  }

  moveCharacter(character, surfaces = null, dt = STEP) {
    if (!character || !(dt > 0)) return character;

    if (typeof surfaces === 'number') {
      dt = surfaces;
      surfaces = null;
    }

    const available = surfaces
      ? Array.from(sourceValues(surfaces))
      : this._surfacesFor(character, dt);

    character.wasGrounded = Boolean(character.grounded);

    character.justLanded = false;
    character.justLeftGround = false;
    character.hitCeiling = false;
    character.steppedUp = false;
    character.stepRise = 0;

    character.wallLeft = false;
    character.wallRight = false;
    character.wallNormalX = 0;
    character.wallSurfaceId = null;
    character.ceilingSurfaceId = null;

    character.platformDeltaX = 0;
    character.platformDeltaY = 0;
    character.platformVelocityX = 0;
    character.platformVelocityY = 0;

    const initialBounds = getCollider(character);

    if (character.grounded && character.supportId != null) {
      const support = available.find(surface =>
        surface.id === character.supportId
      );

      if (!support || !solidSurface(support)) {
        releaseSupport(character);
      } else if (support.moving) {
        this.ridePlatform(character, support, dt);
      }
    }

    if (
      character.flying ||
      character.ignoreTerrain ||
      character.noClip
    ) {
      character.x += finite(character.vx) * dt;
      character.y += finite(character.vy) * dt;

      return character;
    }

    const gravity = character.gravity ??
      P.gravity;

    const gravityScale = character.gravityScale ?? 1;

    if (!character.grounded || character.vy < 0) {
      character.vy = Math.min(
        character.maxFallSpeed ?? P.terminalVelocity,
        finite(character.vy) + gravity * gravityScale * dt
      );
    } else {
      character.vy = Math.max(0, character.vy ?? 0);
    }

    this._moveHorizontal(
      character,
      available,
      finite(character.vx) * dt
    );

    const dy = finite(character.vy) * dt;

    this._moveVertical(
      character,
      available,
      dy,
      initialBounds
    );

    character.justLeftGround =
      character.wasGrounded && !character.grounded;

    if (character.grounded) {
      character.airTime = 0;
    } else {
      character.airTime = (character.airTime ?? 0) + dt;
    }

    return character;
  }

  resolveGround(character, surfaces = null) {
    if (!character) return null;

    const bounds = getCollider(character);
    const feet = footSpan(character, bounds);

    const available = surfaces
      ? Array.from(sourceValues(surfaces))
      : this._surfacesFor(character, STEP);

    const previousBottom = bounds.bottom +
      finite(character.prevY, character.y) -
      character.y;

    const snap = character.groundSnap ?? P.groundSnap;

    let best = null;
    let bestY = Infinity;

    for (const surface of available) {
      if (!usableFloor(surface, character)) continue;

      if (
        feet.right < surface.left ||
        feet.left > surface.right
      ) continue;

      const top = floorHeight(surface, bounds);
      const oldTop = oldSurfaceTop(surface, bounds.centerX);

      const supported = surface.id === character.supportId;

      if (
        !supported &&
        previousBottom > oldTop + CONTACT_EPSILON &&
        bounds.bottom > top + snap
      ) continue;

      if (bounds.bottom < top - snap) continue;

      if (bounds.top >= top) continue;

      if (character.vy < -CONTACT_EPSILON) continue;

      if (
        top < bestY - SKIN ||
        (
          Math.abs(top - bestY) <= SKIN &&
          surface.moving
        )
      ) {
        best = surface;
        bestY = top;
      }
    }

    if (!best) {
      releaseSupport(character);
      return null;
    }

    const oldGrounded = character.grounded;
    const speed = character.vy ?? 0;

    character.y += bestY - bounds.bottom;

    attachSupport(character, best, bestY);

    character.justLanded = !oldGrounded;

    if (character.justLanded) {
      character.landingSpeed = Math.max(0, speed);
    }

    return best;
  }

  queryBounds(bounds, mask = -1) {
    const area = boundsOf(bounds);
    const result = [];

    this.stats.queries++;

    this.hash.query(area, this._indices);

    for (const index of this._indices) {
      const record = this._records[index];

      if (!record) continue;

      const target = record.target;

      if (record.surface) {
        if (!solidSurface(target)) continue;
      } else if (!active(target)) {
        continue;
      }

      if (!matchesMask(target, mask)) continue;

      const current = record.surface
        ? surfaceBox(target)
        : getCollider(target);

      if (overlaps(area, current)) result.push(target);
    }

    return result;
  }

  queryContacts(entity, mask = entity?.mask ?? -1) {
    if (!entity) return [];

    const bounds = getCollider(entity);
    const candidates = this.queryBounds(bounds, mask);
    const contacts = [];

    for (const target of candidates) {
      if (
        target === entity ||
        (
          target.id === entity.id &&
          !isSurface(target)
        )
      ) continue;

      if (
        !isSurface(target) &&
        target.mask !== undefined &&
        entity.group !== undefined &&
        !(target.mask & entity.group)
      ) continue;

      const targetBounds = getCollider(target);

      const overlap = overlapDepth(bounds, targetBounds);

      if (!overlap) continue;

      const point = {
        x: clamp(bounds.centerX, targetBounds.left, targetBounds.right),
        y: clamp(bounds.centerY, targetBounds.top, targetBounds.bottom)
      };

      contacts.push({
        entity,
        target,
        other: target,
        targetId: target.id,
        surface: isSurface(target) ? target : null,
        point,
        normal: overlap.normal,
        normalX: overlap.normal.x,
        normalY: overlap.normal.y,
        depth: overlap.depth,
        overlap,
        x: point.x,
        y: point.y
      });
    }

    this.stats.contacts += contacts.length;

    return contacts;
  }

  sweepProjectile(projectile, dt = STEP) {
    if (
      !projectile ||
      !active(projectile) ||
      !(dt > 0)
    ) return null;

    this.stats.sweeps++;

    const dx = finite(projectile.vx) * dt;
    const dy = finite(projectile.vy) * dt;

    const start = {
      x: projectile.x,
      y: projectile.y
    };

    const end = {
      x: start.x + dx,
      y: start.y + dy
    };

    const bounds = getCollider(projectile);

    const radiusX = bounds.width * 0.5;
    const radiusY = bounds.height * 0.5;

    const area = expanded(
      union(bounds, translated(bounds, dx, dy)),
      CONTACT_EPSILON
    );

    this.hash.query(area, this._indices);

    let best = null;

    for (const index of this._indices) {
      const record = this._records[index];

      if (!record) continue;

      const target = record.target;

      if (target === projectile) continue;

      if (record.surface) {
        if (
          projectile.ignoreTerrain ||
          !solidSurface(target) ||
          target.blocksProjectiles === false ||
          (target.oneWay && projectile.ignoreOneWay)
        ) continue;

        if (
          target.oneWay &&
          (
            dy <= 0 ||
            start.y + radiusY >
              surfaceTop(target, start.x) + CONTACT_EPSILON
          )
        ) continue;
      } else {
        if (!active(target)) continue;

        if (
          target.id === projectile.ownerId ||
          target.ownerId === projectile.ownerId &&
          target.category === 'projectile'
        ) continue;

        if (
          target.team &&
          projectile.team &&
          target.team === projectile.team
        ) continue;

        if (
          target.mask !== undefined &&
          !(target.mask & projectile.group)
        ) continue;

        if (
          target.category === 'projectile' ||
          target.category === 'pickup' ||
          target.category === 'hazard'
        ) continue;
      }

      if (
        projectile.mask !== undefined &&
        !(projectile.mask & record.group)
      ) continue;

      if (
        projectile.hitIds?.includes(target.id) ||
        (
          target.componentId !== undefined &&
          projectile.hitIds?.includes(target.componentId)
        )
      ) continue;

      if (
        projectile.ignoreTargetId !== undefined &&
        projectile.ignoreTargetId === target.id
      ) continue;

      this.stats.narrowPhaseTests++;

      const current = record.surface
        ? surfaceBox(target)
        : getCollider(target);

      const previous = record.previous;

      const tx = current.centerX - previous.centerX;
      const ty = current.centerY - previous.centerY;

      let hit;

      if (
        record.surface &&
        Math.abs(target.slope ?? 0) > EPSILON
      ) {
        const slope = target.slope;

        const oldTop = oldSurfaceTop(target, start.x);
        const newTop = surfaceTop(target, end.x);

        const separation0 = start.y + radiusY - oldTop;
        const separation1 = end.y + radiusY - newTop;

        if (
          separation0 <= CONTACT_EPSILON &&
          separation1 >= 0 &&
          separation1 > separation0
        ) {
          const t = clamp(
            -separation0 / (separation1 - separation0),
            0,
            1
          );

          const x = lerp(start.x, end.x, t);

          if (
            x >= target.left - radiusX &&
            x <= target.right + radiusX
          ) {
            const inverse = 1 / Math.sqrt(1 + slope * slope);

            hit = {
              t,
              time: t,
              fraction: t,
              normal: {
                x: slope * inverse,
                y: -inverse
              }
            };
          }
        }

        if (!hit) continue;
      } else {
        const targetBounds = expanded(
          previous,
          radiusX,
          radiusY
        );

        hit = segmentAabb(
          start,
          {
            x: end.x - tx,
            y: end.y - ty
          },
          targetBounds
        );
      }

      if (!hit) continue;

      const t = hit.t;

      const priority = record.surface
        ? 2
        : target.category === 'bossComponent'
          ? 0
          : 1;

      if (best) {
        if (t > best.t + EPSILON) continue;

        if (
          Math.abs(t - best.t) <= EPSILON &&
          priority >= best.priority
        ) continue;
      }

      const center = {
        x: start.x + dx * t,
        y: start.y + dy * t
      };

      const normal = hit.normal;

      const point = {
        x: center.x - normal.x * radiusX,
        y: center.y - normal.y * radiusY
      };

      best = {
        ...hit,
        hit: true,
        t,
        time: t,
        fraction: t,
        priority,
        projectile,
        target,
        entity: record.surface ? null : target,
        targetId: target.id,
        componentId: target.componentId ?? null,
        bossId: target.bossId ?? null,
        surface: record.surface ? target : null,
        surfaceId: record.surface ? target.id : null,
        isSurface: record.surface,
        kind: record.surface
          ? 'terrain'
          : target.category ?? 'entity',
        start,
        end,
        center,
        position: center,
        point,
        x: center.x,
        y: center.y,
        normal,
        normalX: normal.x,
        normalY: normal.y,
        distance: Math.hypot(dx, dy) * t,
        remainingTime: dt * (1 - t)
      };
    }

    return best;
  }

  testClearance(bounds, options = {}) {
    const area = boundsOf(bounds);

    const surfaces = options.surfaces ??
      this.terrain?.querySurfaces?.(area) ??
      this.surfaces;

    for (const surface of surfaces) {
      if (!solidSurface(surface)) continue;

      if (
        surface.id === options.ignoreSurfaceId ||
        (
          options.ignoreSurfaceIds &&
          options.ignoreSurfaceIds.includes(surface.id)
        )
      ) continue;

      if (surface.oneWay && options.includeOneWay !== true) {
        continue;
      }

      const b = surfaceBox(surface);

      if (!strictOverlap(area, b)) continue;

      const top = surfaceTop(
        surface,
        clamp(area.centerX, surface.left, surface.right)
      );

      if (area.bottom <= top + SKIN) continue;

      return false;
    }

    if (options.entityMask !== undefined) {
      const entities = this.queryBounds(
        area,
        options.entityMask
      );

      for (const entity of entities) {
        if (
          entity.id === options.ignoreEntityId ||
          isSurface(entity) ||
          !entity.solid
        ) continue;

        if (strictOverlap(area, getCollider(entity))) {
          return false;
        }
      }
    }

    return true;
  }

  predictLanding(actor, command = {}, seconds = 1.5) {
    if (!actor) return null;

    const duration = clamp(seconds, STEP, 6);

    const dt = STEP;

    const sample = {
      ...actor,
      collider: actor.collider
        ? { ...actor.collider }
        : undefined
    };

    const direction = clamp(
      command.moveX ??
      command.axisX ??
      command.x ??
      (
        Number(Boolean(command.right)) -
        Number(Boolean(command.left))
      ),
      -1,
      1
    );

    const crouch = Boolean(command.crouch ?? command.down);

    const speed = crouch
      ? P.crouchSpeed
      : P.runSpeed;

    const wantsJump = Boolean(
      command.jumpPressed ??
      command.pressJump ??
      command.jump
    );

    const jumpHeld = command.jumpHeld ??
      command.jump ??
      true;

    const initialX = sample.x;
    const initialY = sample.y;

    if (
      wantsJump &&
      (
        sample.grounded ||
        sample.coyoteTimer > 0 ||
        sample.coyoteTime > 0
      )
    ) {
      sample.vy = -P.jumpSpeed;

      if (sample.platformVelocityY < 0) {
        sample.vy += sample.platformVelocityY * 0.43;
      }

      releaseSupport(sample);
    }

    const range = Math.abs(sample.vx ?? 0) * duration +
      P.runSpeed * duration + 200;

    const source = this.terrain?.querySurfaces?.({
      left: sample.x - range,
      right: sample.x + range,
      top: sample.y - 1600,
      bottom: sample.y + 2600
    }) ?? this.surfaces;

    const trace = [{
      time: 0,
      x: sample.x,
      y: sample.y,
      vx: sample.vx,
      vy: sample.vy
    }];

    let airborne = !sample.grounded;
    let apexY = sample.y;
    let apexTime = 0;
    let elapsed = 0;

    const count = Math.ceil(duration / dt);

    for (let i = 0; i < count; i++) {
      const step = Math.min(dt, duration - elapsed);

      if (step <= EPSILON) break;

      sample.prevX = sample.x;
      sample.prevY = sample.y;

      const acceleration = sample.grounded
        ? direction
          ? P.acceleration
          : P.deceleration
        : P.airAcceleration;

      sample.vx = approach(
        sample.vx ?? 0,
        direction * speed,
        acceleration * step
      );

      if (
        !jumpHeld &&
        sample.vy < 0 &&
        !sample.predictionJumpCut
      ) {
        sample.vy *= P.jumpCut;
        sample.predictionJumpCut = true;
      }

      const surfaces = source.map(surface =>
        projectedSurface(surface, elapsed + step, step)
      );

      this.moveCharacter(sample, surfaces, step);

      elapsed += step;

      if (!sample.grounded) airborne = true;

      if (sample.y < apexY) {
        apexY = sample.y;
        apexTime = elapsed;
      }

      if (i % 4 === 0 || sample.justLanded) {
        trace.push({
          time: elapsed,
          x: sample.x,
          y: sample.y,
          vx: sample.vx,
          vy: sample.vy,
          grounded: sample.grounded
        });
      }

      if (airborne && sample.grounded) {
        const surface = source.find(item =>
          item.id === sample.supportId
        ) ?? null;

        return {
          landed: true,
          success: true,
          x: sample.x,
          y: sample.y,
          vx: sample.vx,
          vy: sample.vy,
          time: elapsed,
          seconds: elapsed,
          ticks: i + 1,
          apexY,
          apexTime,
          height: initialY - apexY,
          distance: sample.x - initialX,
          surface,
          surfaceId: sample.supportId,
          supportId: sample.supportId,
          platformId: sample.platformId,
          moving: Boolean(surface?.moving),
          safe: Boolean(surface && !surface.hazard),
          landingSpeed: sample.landingSpeed ?? 0,
          trace
        };
      }
    }

    const surface = sample.grounded
      ? source.find(item => item.id === sample.supportId)
      : null;

    return {
      landed: false,
      success: false,
      grounded: sample.grounded,
      x: sample.x,
      y: sample.y,
      vx: sample.vx,
      vy: sample.vy,
      time: elapsed,
      seconds: elapsed,
      ticks: Math.round(elapsed / dt),
      apexY,
      apexTime,
      height: initialY - apexY,
      distance: sample.x - initialX,
      surface: surface ?? null,
      surfaceId: sample.supportId ?? null,
      supportId: sample.supportId ?? null,
      platformId: sample.platformId ?? null,
      moving: Boolean(surface?.moving),
      safe: Boolean(surface && !surface.hazard),
      trace
    };
  }
}