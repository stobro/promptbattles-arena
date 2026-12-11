import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  hash32,
  createRng
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  HERO,
  PROJECTILES,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  createProjectile,
  createHazard,
  createPickup,
  isAlive,
  ENTITY_GROUPS
} from './entities.js';

import {
  getCollider,
  segmentAabb,
  overlapDepth
} from './physics.js';

import {
  isEnemyExposed
} from './enemies.js';

const STEP = CLOCK.dt;
const GROUP = ENTITY_GROUPS;

const MAX_SWEEPS = 6;
const EPS = 0.00001;

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clone(value) {
  if (value === undefined || value === null) return value;

  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }

  if (Array.isArray(value)) return value.map(clone);

  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        clone(item)
      ])
    );
  }

  return value;
}

function emit(game, key, fallback, data) {
  const type = EVENT_TYPES[key] ?? fallback;

  if (game.events?.emit) {
    return game.events.emit(type, data);
  }

  return game.emit?.(type, data);
}

function heroOf(game) {
  return game.hero ?? game.player;
}

function bossOf(game) {
  return game.bossController ?? game.boss;
}

function isFriendly(source) {
  return Boolean(
    source?.friendly ||
    source?.heroShot ||
    source?.team === 'hero' ||
    source?.team === 'player' ||
    source?.category === 'hero' ||
    source?.ownerType === 'hero'
  );
}

function pointInside(bounds, x, y, margin = 0) {
  return x >= bounds.left - margin &&
    x <= bounds.right + margin &&
    y >= bounds.top - margin &&
    y <= bounds.bottom + margin;
}

function normalizeDirection(direction, fallback = 1) {
  if (typeof direction === 'number') {
    return {
      x: Math.cos(direction),
      y: Math.sin(direction)
    };
  }

  const x = finite(direction?.x, fallback);
  const y = finite(direction?.y);

  const magnitude = Math.hypot(x, y);

  if (magnitude < EPS) {
    return { x: fallback, y: 0 };
  }

  return {
    x: x / magnitude,
    y: y / magnitude
  };
}

function distanceToBounds(point, bounds) {
  const x = clamp(point.x, bounds.left, bounds.right);
  const y = clamp(point.y, bounds.top, bounds.bottom);

  return Math.hypot(point.x - x, point.y - y);
}

function projectileSpec(type) {
  if (typeof type === 'object') return type;

  if (type === 'hero' || type === 'player') {
    return PROJECTILES.hero ??
      PROJECTILES.player ??
      PROJECTILES.pistol ??
      PROJECTILES.heroShot ??
      {};
  }

  return PROJECTILES[type] ??
    PROJECTILES.enemy ??
    {};
}

function currentSurfaceHeight(game, x, fallback) {
  const ground = game.terrain?.groundAt?.(x);

  if (Number.isFinite(ground)) return ground;

  return fallback;
}

function expandedBox(box, radius) {
  return {
    left: box.left - radius,
    top: box.top - radius,
    right: box.right + radius,
    bottom: box.bottom + radius
  };
}

function intersectsBeam(beam, collider) {
  const radius = Math.max(
    0.5,
    (beam.currentWidth ?? beam.width ?? 2) * 0.5
  );

  const bounds = expandedBox(collider, radius);

  const start = beam.start ??
    beam.from ??
    { x: beam.x1 ?? beam.x, y: beam.y1 ?? beam.y };

  const end = beam.end ??
    beam.to ??
    { x: beam.x2, y: beam.y2 };

  if (
    !Number.isFinite(start?.x) ||
    !Number.isFinite(start?.y) ||
    !Number.isFinite(end?.x) ||
    !Number.isFinite(end?.y)
  ) return null;

  const current = segmentAabb(start, end, bounds);

  if (current) return current;

  if (!beam.prevStart || !beam.prevEnd) return null;

  const previous = segmentAabb(
    beam.prevStart,
    beam.prevEnd,
    bounds
  );

  if (previous) return previous;

  const displacement = Math.max(
    Math.hypot(
      beam.prevStart.x - start.x,
      beam.prevStart.y - start.y
    ),
    Math.hypot(
      beam.prevEnd.x - end.x,
      beam.prevEnd.y - end.y
    )
  );

  if (displacement < radius) return null;

  const samples = clamp(
    Math.ceil(displacement / Math.max(5, radius)),
    2,
    8
  );

  for (let i = 1; i < samples; i++) {
    const t = i / samples;

    const hit = segmentAabb(
      {
        x: lerp(beam.prevStart.x, start.x, t),
        y: lerp(beam.prevStart.y, start.y, t)
      },
      {
        x: lerp(beam.prevEnd.x, end.x, t),
        y: lerp(beam.prevEnd.y, end.y, t)
      },
      bounds
    );

    if (hit) return hit;
  }

  return null;
}

function intersectsDome(hazard, collider, envelope) {
  const rx = envelope.radius;
  const ry = envelope.height;

  if (rx <= EPS || ry <= EPS) return null;

  const x = hazard.x;
  const y = hazard.y;

  if (
    collider.top >= y + 2 ||
    collider.bottom <= y - ry ||
    collider.right < x - rx ||
    collider.left > x + rx
  ) return null;

  const point = {
    x: clamp(x, collider.left, collider.right),
    y: clamp(y, collider.top, Math.min(y, collider.bottom))
  };

  const dx = (point.x - x) / rx;
  const dy = (point.y - y) / ry;

  if (dx * dx + dy * dy > 1) return null;

  const normal = normalizeDirection({
    x: dx,
    y: Math.min(-0.15, dy)
  });

  return { point, normal };
}

function sourceCategory(source) {
  return source?.ownerType ??
    source?.sourceType ??
    source?.category ??
    source?.type ??
    'environment';
}

export function canHit(projectile, target) {
  if (!projectile || !target || projectile === target) {
    return false;
  }

  if (
    projectile.consumed ||
    projectile.pendingRemoval ||
    projectile.active === false ||
    projectile.collidable === false
  ) return false;

  if (
    target.active === false ||
    target.enabled === false ||
    target.collidable === false ||
    target.removed ||
    target.pendingRemoval ||
    target.destroyed ||
    target.dead ||
    target.defeated ||
    target.detached ||
    target.vulnerable === false
  ) return false;

  if (
    target.id === projectile.ownerId ||
    target.id === projectile.sourceId
  ) return false;

  if (
    projectile.hitIds?.includes(target.id) ||
    (
      target.componentId != null &&
      projectile.hitIds?.includes(target.componentId)
    )
  ) return false;

  if (
    target.team &&
    projectile.team &&
    target.team === projectile.team
  ) return false;

  if (
    projectile.mask !== undefined &&
    target.group !== undefined &&
    !(projectile.mask & target.group)
  ) return false;

  if (
    target.mask !== undefined &&
    projectile.group !== undefined &&
    !(target.mask & projectile.group)
  ) return false;

  if (target.category === 'enemy') {
    return isFriendly(projectile) &&
      isEnemyExposed(target);
  }

  if (target.category === 'hero') {
    return !isFriendly(projectile) &&
      isAlive(target) &&
      !target.coverPose &&
      !target.victory;
  }

  if (
    target.category === 'boss' ||
    target.category === 'bossComponent'
  ) {
    return isFriendly(projectile) &&
      target.exposed !== false &&
      target.vulnerable !== false &&
      !target.dying;
  }

  if (
    target.category === 'structure' ||
    target.destructible ||
    target.breakable
  ) {
    return target.damageable !== false;
  }

  return Boolean(
    target.solid &&
    !projectile.ignoreTerrain
  );
}

export function createHit(
  source,
  target,
  point = null,
  normal = null
) {
  const origin = {
    x: source?.originX ?? source?.x ?? 0,
    y: source?.originY ?? source?.y ?? 0
  };

  const position = point
    ? { x: point.x, y: point.y }
    : {
      x: target?.x ?? origin.x,
      y: target?.y ?? origin.y
    };

  const direction = normalizeDirection({
    x: source?.vx ??
      source?.direction?.x ??
      position.x - origin.x,

    y: source?.vy ??
      source?.direction?.y ??
      position.y - origin.y
  });

  return {
    source,
    target,
    sourceId: source?.ownerId ??
      source?.sourceId ??
      source?.id ??
      null,

    sourceType: sourceCategory(source),

    targetId: target?.id ?? null,
    targetType: target?.category ?? target?.type,

    projectile: source?.category === 'projectile'
      ? source
      : null,

    projectileId: source?.category === 'projectile'
      ? source.id
      : null,

    ownerId: source?.ownerId ?? source?.id ?? null,
    ownerType: source?.ownerType ?? source?.category,

    bossId: target?.bossId ?? null,
    componentId: target?.componentId ?? null,

    point: position,
    position,
    origin,

    normal: normal
      ? { x: normal.x, y: normal.y }
      : { x: -direction.x, y: -direction.y },

    direction,

    x: position.x,
    y: position.y,

    vx: source?.vx ?? 0,
    vy: source?.vy ?? 0,

    damage: Math.max(
      0,
      source?.damage ??
      source?.contactDamage ??
      1
    ),

    knockback: source?.knockback ??
      source?.contactKnockback ??
      117,

    friendly: isFriendly(source),
    team: source?.team ?? 'environment',
    seed: source?.seed ?? 1
  };
}

export function scoreForEnemy(enemy, chain = 1) {
  const base = Math.max(
    0,
    enemy?.score ??
    enemy?.reward ??
    enemy?.spec?.score ??
    100
  );

  const multiplier = clamp(
    Math.floor(chain || 1),
    1,
    GAME.maxChain ?? 8
  );

  return Math.round(
    base * (1 + (multiplier - 1) * 0.25)
  );
}

export function getExplosionEnvelope(hazard, age = 0) {
  const duration = Math.max(
    STEP,
    hazard?.duration ??
    hazard?.lifetime ??
    0.97
  );

  const t = saturate(age / duration);

  const maximum = Math.max(
    0,
    hazard?.maxRadius ??
    hazard?.radius ??
    71
  );

  const growth = 1 - Math.pow(
    1 - smoothstep(0, 0.24, t),
    2
  );

  const recession = 1 - smoothstep(0.49, 1, t);

  const radius = maximum *
    growth *
    (0.71 + recession * 0.29);

  const aspect = hazard?.aspect ??
    (
      hazard?.height && maximum > 0
        ? hazard.height / maximum
        : 0.73
    );

  const height = radius *
    aspect *
    (0.59 + recession * 0.41);

  const start = hazard?.damageStart ?? 0.071;

  const end = hazard?.damageEnd ??
    duration * 0.73;

  return {
    age,
    duration,
    t,
    progress: t,

    radius,
    currentRadius: radius,
    maxRadius: maximum,

    height,
    width: radius * 2,
    aspect,

    growth,
    recession,

    intensity: growth *
      (1 - smoothstep(0.35, 1, t)),

    opacity: 1 - smoothstep(0.51, 1, t),

    active: age >= 0 && age < duration,

    damaging: age >= start &&
      age < end &&
      age < duration &&
      hazard?.damaging !== false,

    finished: age >= duration
  };
}

export class CombatSystem {
  constructor(physics) {
    this.physics = physics;

    this.time = 0;
    this.tick = 0;

    this._game = null;

    this._serial = 0;
    this._explosionSerial = 0;

    this._pendingBursts = [];

    this._lastThreats = [];
    this._contactTimes = new Map();

    this._bossCleared = false;

    this.stats = {
      shots: 0,
      friendlyShots: 0,
      hostileShots: 0,
      impacts: 0,
      hits: 0,
      misses: 0,
      machinesDestroyed: 0,
      bossHits: 0,
      bossDamage: 0,
      hazardsSpawned: 0,
      explosions: 0,
      pickupsSpawned: 0,
      pickupsCollected: 0,
      damageDealt: 0,
      damageTaken: 0,
      structuresHit: 0
    };
  }

  spawnShot(
    game,
    owner,
    origin,
    direction,
    spec = {}
  ) {
    if (!game?.entities || !owner || !origin) {
      return null;
    }

    if (
      owner.dead ||
      owner.destroyed ||
      owner.defeated ||
      owner.pendingRemoval ||
      owner.active === false
    ) return null;

    const supplied = typeof spec === 'string'
      ? { projectileType: spec }
      : spec;

    const friendly = supplied.friendly ??
      isFriendly(owner);

    const type = supplied.projectileType ??
      supplied.shotType ??
      owner.enemyType ??
      (friendly ? 'hero' : owner.category ?? 'enemy');

    const defaults = projectileSpec(type);

    const aim = normalizeDirection(
      direction,
      owner.facing ?? 1
    );

    const serial = ++this._serial;

    const seed = supplied.seed ??
      hash32(
        (owner.seed ?? GAME.seed) ^
        Math.imul(serial, 0x71913)
      );

    const source = {
      ...defaults,
      ...supplied,

      projectileType: type,

      owner,
      ownerId: owner.id,
      ownerType: supplied.ownerType ??
        owner.category ??
        owner.type,

      sourceId: supplied.sourceId ?? owner.id,
      sourceType: supplied.sourceType ??
        owner.enemyType ??
        owner.category,

      team: supplied.team ??
        (friendly ? 'hero' : 'enemy'),

      friendly,
      heroShot: friendly,

      origin: {
        x: finite(origin.x),
        y: finite(origin.y)
      },

      direction: aim,

      angle: Math.atan2(aim.y, aim.x),

      speed: Math.max(
        1,
        supplied.speed ??
        defaults.speed ??
        (friendly ? 1110 : 429)
      ),

      seed,

      zoneId: supplied.zoneId ??
        owner.zoneId ??
        game.zoneId,

      spawnTick: game.tick ?? this.tick
    };

    const shot = game.entities.spawnProjectile
      ? game.entities.spawnProjectile(source)
      : game.entities.add(createProjectile(source));

    if (!shot) return null;

    shot.serial = serial;

    const muzzle = supplied.muzzle ?? origin;

    this.stats.shots++;

    if (friendly) this.stats.friendlyShots++;
    else this.stats.hostileShots++;

    emit(game, 'SHOT', 'shot', {
      id: shot.id,
      projectileId: shot.id,

      ownerId: owner.id,
      ownerType: shot.ownerType,
      enemyType: owner.enemyType,

      sourceId: shot.sourceId,
      sourceType: shot.sourceType,

      projectileType: type,
      componentId: supplied.componentId ?? null,

      x: muzzle.x,
      y: muzzle.y,

      origin: { ...source.origin },
      direction: { ...aim },

      angle: shot.angle,
      vx: shot.vx,
      vy: shot.vy,

      friendly,
      team: shot.team,

      radius: shot.radius,
      color: shot.color,
      innerColor: shot.innerColor,
      coreColor: shot.coreColor,

      intensity: friendly ? 0.91 : 0.79,
      seed
    });

    return shot;
  }

  spawnHazard(game, spec = {}) {
    if (!game?.entities) return null;

    if (typeof spec === 'string') {
      spec = { kind: spec };
    }

    const id = spec.id;

    if (id != null && game.entities.has(id)) {
      return game.entities.get(id);
    }

    const serial = ++this._serial;

    const x = spec.origin?.x ??
      spec.x ??
      heroOf(game)?.x ??
      0;

    const y = spec.origin?.y ??
      spec.y ??
      currentSurfaceHeight(
        game,
        x,
        heroOf(game)?.groundY ?? 0
      );

    const hazard = createHazard({
      ...spec,

      x,
      y,

      origin: { x, y },

      seed: spec.seed ??
        hash32(
          (game.seed ?? GAME.seed) ^
          Math.imul(serial, 0x81179)
        ),

      zoneId: spec.zoneId ?? game.zoneId,

      spawnTick: game.tick ?? this.tick
    });

    hazard.aspect = spec.aspect ??
      hazard.height / Math.max(EPS, hazard.radius);

    hazard.sourceType = spec.sourceType ??
      spec.ownerType ??
      'environment';

    hazard.ownerType = spec.ownerType ??
      hazard.sourceType;

    hazard.initialDelay = hazard.delay;
    hazard.warningAge = 0;
    hazard.warningProgress = 0;

    hazard.warning = hazard.delay > 0;
    hazard.telegraph = hazard.warning;

    hazard.serial = serial;

    hazard.layer = spec.layer ?? 'back';

    hazard.hitEnemies = Boolean(spec.hitEnemies);
    hazard.hitHero = spec.hitHero !== false;

    hazard.onlyVisual = spec.onlyVisual === true;

    hazard.safeForOwner = spec.safeForOwner !== false;

    hazard.currentHeight = 0;

    hazard.hitTimes = [];

    if (spec.start) hazard.start = { ...spec.start };
    if (spec.end) hazard.end = { ...spec.end };

    if (spec.width) hazard.width = spec.width;

    const added = game.entities.add(hazard);

    if (!added) return null;

    this.stats.hazardsSpawned++;

    if (hazard.delay > 0) {
      emit(game, 'HAZARD_WARNING', 'hazardWarning', {
        id: hazard.id,
        hazardId: hazard.id,
        hazardType: hazard.hazardType,

        x: hazard.x,
        y: hazard.y,

        radius: hazard.radius,
        aspect: hazard.aspect,

        duration: hazard.delay,
        delay: hazard.delay,

        color: hazard.color,
        intensity: hazard.intensity,

        sourceId: hazard.sourceId,
        sourceType: hazard.sourceType,

        seed: hazard.seed
      });
    }

    return added;
  }

  _consumeProjectile(game, projectile, reason) {
    if (projectile.consumed || projectile.pendingRemoval) {
      return;
    }

    projectile.consumed = true;
    projectile.collidable = false;
    projectile.state = reason;
    projectile.alive = false;

    game.entities.remove(projectile.id);
  }

  _impact(game, projectile, collision, applied) {
    const point = collision.point ??
      collision.center ??
      projectile;

    const target = collision.target;

    const seed = hash32(
      projectile.seed ^
      Math.imul(
        projectile.hitIds.length + 1,
        0x33179
      )
    );

    this.stats.impacts++;

    emit(game, 'IMPACT', 'impact', {
      id: projectile.id,
      projectileId: projectile.id,
      projectileType: projectile.projectileType,

      ownerId: projectile.ownerId,
      ownerType: projectile.ownerType,

      targetId: target?.id ?? null,
      targetType: target?.category ??
        (collision.isSurface ? 'terrain' : 'unknown'),

      componentId: target?.componentId ?? null,
      surfaceId: collision.surfaceId ?? null,

      x: point.x,
      y: point.y,

      normal: {
        x: collision.normal?.x ?? 0,
        y: collision.normal?.y ?? -1
      },

      direction: normalizeDirection({
        x: projectile.vx,
        y: projectile.vy
      }),

      friendly: projectile.friendly,

      material: target?.material ??
        target?.armor ??
        'metal',

      color: projectile.color,
      innerColor: projectile.innerColor,

      intensity: collision.isSurface
        ? 0.53
        : applied
          ? 0.91
          : 0.67,

      damage: applied ? projectile.damage : 0,
      applied: Boolean(applied),

      seed
    });
  }

  resolveProjectile(game, projectile, collision) {
    if (
      !projectile ||
      !collision ||
      projectile.consumed
    ) return false;

    const target = collision.target;

    const point = collision.point ??
      collision.center ??
      { x: projectile.x, y: projectile.y };

    const normal = collision.normal ??
      { x: 0, y: -1 };

    if (collision.center) {
      projectile.x = collision.center.x;
      projectile.y = collision.center.y;
    }

    const hit = createHit(
      projectile,
      target,
      point,
      normal
    );

    let applied = false;

    if (collision.isSurface) {
      const structureId = target?.structureId ??
        target?.destructibleId ??
        target?.buildingId ??
        (
          target?.destructible || target?.breakable
            ? target.id
            : null
        );

      if (
        structureId != null &&
        game.setpieces?.damageStructure
      ) {
        const result = game.setpieces.damageStructure(
          structureId,
          hit.damage,
          hit,
          game
        );

        applied = result !== false;

        if (applied) this.stats.structuresHit++;
      }
    } else {
      if (!canHit(projectile, target)) {
        if (target?.id != null) {
          projectile.hitIds.push(target.id);
        }

        return true;
      }

      applied = this.applyDamage(game, target, hit);
    }

    projectile.lastHitId = target?.id ?? null;

    if (target?.id != null) {
      projectile.hitIds.push(target.id);
    }

    if (
      target?.componentId != null &&
      target.componentId !== target.id
    ) {
      projectile.hitIds.push(target.componentId);
    }

    this._impact(
      game,
      projectile,
      collision,
      applied
    );

    if (applied) {
      this.stats.hits++;

      const hero = heroOf(game);

      if (hero && projectile.friendly) {
        hero.stats.shotsHit++;
      }
    }

    if (
      collision.isSurface &&
      projectile.bounceCount <
        (projectile.bounces ?? 0)
    ) {
      const dot = projectile.vx * normal.x +
        projectile.vy * normal.y;

      projectile.vx -= 2 * dot * normal.x;
      projectile.vy -= 2 * dot * normal.y;

      projectile.vx *= 0.87;
      projectile.vy *= 0.87;

      projectile.x += normal.x * 0.19;
      projectile.y += normal.y * 0.19;

      projectile.bounceCount++;

      projectile.angle = Math.atan2(
        projectile.vy,
        projectile.vx
      );

      projectile.rotation = projectile.angle;

      return true;
    }

    if (
      !collision.isSurface &&
      projectile.pierceRemaining > 0
    ) {
      projectile.pierceRemaining--;

      const direction = normalizeDirection({
        x: projectile.vx,
        y: projectile.vy
      });

      projectile.x += direction.x * 0.13;
      projectile.y += direction.y * 0.13;

      return true;
    }

    this._consumeProjectile(
      game,
      projectile,
      'impact'
    );

    return false;
  }

  advanceProjectiles(game, dt = STEP) {
    const shots = game.entities.findByType('projectile');

    const world = game.worldBounds ??
      game.getWorldBounds?.();

    for (const projectile of shots) {
      if (
        projectile.pendingRemoval ||
        projectile.consumed
      ) continue;

      if (!isAlive(projectile)) {
        this._consumeProjectile(
          game,
          projectile,
          'expired'
        );
        continue;
      }

      const availableTime = Math.min(
        dt,
        Math.max(
          0,
          projectile.lifetime - projectile.age
        )
      );

      projectile.age += availableTime;

      projectile.life = Math.max(
        0,
        projectile.lifetime - projectile.age
      );

      if (projectile.gravity) {
        projectile.vy += projectile.gravity *
          availableTime;
      }

      if (projectile.acceleration) {
        const direction = normalizeDirection({
          x: projectile.vx,
          y: projectile.vy
        });

        projectile.vx += direction.x *
          projectile.acceleration * availableTime;

        projectile.vy += direction.y *
          projectile.acceleration * availableTime;
      }

      if (projectile.drag > 0) {
        const attenuation = Math.exp(
          -projectile.drag * availableTime
        );

        projectile.vx *= attenuation;
        projectile.vy *= attenuation;
      }

      projectile.speed = Math.hypot(
        projectile.vx,
        projectile.vy
      );

      projectile.angle = Math.atan2(
        projectile.vy,
        projectile.vx
      );

      projectile.rotation = projectile.angle;

      let remaining = availableTime;
      let passes = 0;

      while (
        remaining > EPS &&
        passes++ < MAX_SWEEPS &&
        !projectile.consumed
      ) {
        const collision = this.physics.sweepProjectile(
          projectile,
          remaining
        );

        if (!collision) {
          projectile.x += projectile.vx * remaining;
          projectile.y += projectile.vy * remaining;

          projectile.distance +=
            projectile.speed * remaining;

          remaining = 0;
          break;
        }

        const fraction = clamp(collision.t, 0, 1);

        projectile.distance +=
          projectile.speed * remaining * fraction;

        projectile.x = collision.center.x;
        projectile.y = collision.center.y;

        const continuing = this.resolveProjectile(
          game,
          projectile,
          collision
        );

        if (!continuing) break;

        remaining *= 1 - fraction;

        if (fraction < EPS) {
          remaining = Math.max(
            0,
            remaining - 0.000001
          );
        }
      }

      if (projectile.consumed) continue;

      const outside = world && (
        projectile.x < (world.left ?? -Infinity) - 451 ||
        projectile.x > (world.right ?? Infinity) + 451 ||
        projectile.y < (world.top ?? -Infinity) - 751 ||
        projectile.y > (world.bottom ?? Infinity) + 751
      );

      if (
        outside ||
        projectile.age + EPS >= projectile.lifetime ||
        projectile.distance >= projectile.maxDistance ||
        passes > MAX_SWEEPS
      ) {
        if (projectile.friendly) this.stats.misses++;

        this._consumeProjectile(
          game,
          projectile,
          'expired'
        );
      }
    }
  }

  applyDamage(game, target, hit = {}) {
    if (!target || !game) return false;

    const amount = Math.max(
      0,
      finite(hit.damage ?? hit.amount, 1)
    );

    if (amount <= 0) return false;

    const hero = heroOf(game);

    if (target.category === 'hero') {
      const before = target.health;

      const controller = game.heroController ??
        game.playerController;

      const applied = controller?.takeHit?.(
        game,
        {
          ...hit,
          damage: amount
        }
      ) ?? false;

      if (applied) {
        this.stats.damageTaken += Math.max(
          0,
          before - target.health
        );
      }

      return applied;
    }

    if (
      target.category === 'bossComponent' ||
      target.category === 'boss'
    ) {
      const boss = bossOf(game);

      if (!boss?.applyHit) return false;

      const componentId = target.componentId ??
        hit.componentId ??
        boss.getTargets?.()[0]?.componentId;

      if (componentId == null) return false;

      const applied = boss.applyHit(
        componentId,
        { ...hit, damage: amount },
        game
      );

      if (!applied) return false;

      const damage = boss.lastHit?.damage ?? amount;

      this.stats.bossHits++;
      this.stats.bossDamage += damage;
      this.stats.damageDealt += damage;

      if (hero && hit.friendly) {
        hero.stats.bossHits++;
        hero.stats.damageDealt += damage;
      }

      if (boss.lastHit?.destroyed) {
        target.active = false;
        target.collidable = false;
        target.health = 0;

        const component = boss.getComponent?.(
          componentId
        );

        if (
          component &&
          !component.isHeart &&
          component.score > 0
        ) {
          this._awardScore(
            game,
            component.score,
            'bossComponent',
            hit.point ?? target
          );
        }
      }

      return true;
    }

    if (
      target.category === 'structure' ||
      target.destructible ||
      target.breakable
    ) {
      const id = target.structureId ??
        target.buildingId ??
        target.id;

      if (!game.setpieces?.damageStructure) {
        return false;
      }

      const result = game.setpieces.damageStructure(
        id,
        amount,
        hit,
        game
      );

      if (result !== false) this.stats.structuresHit++;

      return result !== false;
    }

    if (
      target.category !== 'enemy' ||
      !isEnemyExposed(target) ||
      target.invulnerability > 0
    ) return false;

    const armor = typeof target.armor === 'number'
      ? Math.max(0, target.armor)
      : 0;

    const multiplier = target.spec?.damageMultiplier ??
      1;

    const damage = Math.max(
      1,
      Math.round(amount * multiplier - armor)
    );

    const before = target.health;

    target.health = Math.max(
      0,
      target.health - damage
    );

    const applied = before - target.health;

    if (!(applied > 0)) return false;

    target.hitFlash = 0.103;
    target.damageFlash = target.hitFlash;

    target.damageRatio = saturate(
      1 - target.health /
        Math.max(1, target.maxHealth)
    );

    target.staggerTimer = Math.max(
      target.staggerTimer ?? 0,
      target.spec?.stagger ??
        target.spec?.staggerDuration ??
        0.11
    );

    if (target.animation) {
      target.animation.hitFlash = target.hitFlash;
      target.animation.damageRatio = target.damageRatio;
    }

    target.lastHit = {
      sourceId: hit.sourceId ?? null,
      tick: game.tick ?? this.tick,
      damage: applied,
      x: hit.point?.x ?? target.x,
      y: hit.point?.y ?? target.y,
      friendly: Boolean(hit.friendly)
    };

    if (hit.friendly) {
      this.stats.damageDealt += applied;

      if (hero) {
        hero.stats.damageDealt += applied;
      }
    }

    const bounds = getCollider(target);

    emit(game, 'ENEMY_HIT', 'enemyHit', {
      id: target.id,
      enemyId: target.id,
      enemyType: target.enemyType,

      sourceId: hit.sourceId,
      projectileId: hit.projectileId,

      x: hit.point?.x ?? bounds.centerX,
      y: hit.point?.y ?? bounds.centerY,

      damage: applied,
      health: target.health,
      maxHealth: target.maxHealth,

      damageRatio: target.damageRatio,

      normal: hit.normal ??
        { x: -target.facing, y: 0 },

      color: target.lensColor,

      seed: hash32(
        target.seed ^
        (game.tick ?? this.tick) ^
        0x7119
      )
    });

    if (target.health <= 0) {
      this.destroyMachine(game, target, hit);
    }

    return true;
  }

  _awardScore(game, amount, reason, point = {}) {
    const hero = heroOf(game);

    if (!hero || !(amount > 0)) return 0;

    const value = Math.round(amount);

    const previous = hero.score ?? 0;

    hero.score = previous + value;

    const interval = GAME.extraLifeScore ?? 30000;

    const lives = interval > 0
      ? Math.floor(hero.score / interval) -
        Math.floor(previous / interval)
      : 0;

    if (lives > 0) {
      const before = hero.lives;

      hero.lives = Math.min(
        GAME.maxLives ?? 9,
        hero.lives + lives
      );

      if (hero.lives !== before) {
        emit(game, 'EXTRA_LIFE', 'extraLife', {
          heroId: hero.id,
          x: hero.x,
          y: hero.y - hero.colliderHeight,
          lives: hero.lives,
          amount: hero.lives - before,
          seed: hash32(hero.seed ^ hero.score)
        });
      }
    }

    emit(game, 'SCORE', 'score', {
      heroId: hero.id,
      x: point.x ?? hero.x,
      y: point.y ?? hero.y,
      amount: value,
      score: hero.score,
      chain: hero.chain,
      reason,
      seed: hash32(hero.seed ^ hero.score)
    });

    return value;
  }

  awardScore(game, amount, reason = 'bonus', point) {
    return this._awardScore(
      game,
      amount,
      reason,
      point
    );
  }

  destroyMachine(game, target, hit = {}) {
    if (
      !target ||
      target.destroyed ||
      target.pendingRemoval ||
      target.category !== 'enemy'
    ) return false;

    const bounds = getCollider(target);

    const origin = {
      x: bounds.centerX,
      y: bounds.centerY
    };

    const hero = heroOf(game);

    const friendly = hit.friendly ??
      isFriendly(hit.source ?? hit.projectile);

    const credited = friendly ||
      (
        target.lastHit?.friendly &&
        (game.tick ?? this.tick) -
          target.lastHit.tick < CLOCK.hz * 1.3
      );

    target.health = 0;
    target.alive = false;
    target.destroyed = true;
    target.collidable = false;
    target.state = 'destroyed';
    target.stateTime = 0;

    if (target.animation) {
      target.animation.state = 'destroyed';
    }

    const seed = hash32(
      target.seed ^
      Math.imul(
        (game.tick ?? this.tick) + 1,
        0x81917
      )
    );

    const rng = createRng(seed);

    let score = 0;

    if (hero && credited) {
      hero.chain = hero.chainTimer > 0
        ? Math.min(
          GAME.maxChain ?? 8,
          hero.chain + 1
        )
        : 1;

      hero.chainTimer = GAME.chainWindow ?? 2.25;

      hero.stats.machinesDestroyed++;

      score = this._awardScore(
        game,
        scoreForEnemy(target, hero.chain),
        'machine',
        origin
      );
    }

    const radius = target.spec?.explosionRadius ??
      Math.max(51, target.width * 0.83);

    const ground = !target.flying && (
      target.grounded ||
      target.sentry ||
      Math.abs(
        (target.groundY ?? target.y) - target.y
      ) < 37
    );

    const debrisCount = target.spec?.debrisCount ??
      (target.flying ? 9 : 13);

    emit(game, 'ENEMY_DESTROYED', 'enemyDestroyed', {
      id: target.id,
      enemyId: target.id,
      enemyType: target.enemyType,
      archetypeId: target.archetypeId,

      waveId: target.waveId,
      encounterId: target.encounterId,

      sourceId: hit.sourceId ??
        hit.source?.id ??
        null,

      x: origin.x,
      y: origin.y,

      baseX: target.x,
      baseY: target.y,

      groundY: target.groundY ?? target.y,

      width: target.width,
      height: target.height,

      facing: target.facing,
      vx: target.vx ?? 0,
      vy: target.vy ?? 0,

      flying: target.flying,
      sentry: target.sentry,

      material: target.armor,
      color: target.lensColor,

      radius,
      debrisCount,

      score,
      rewarded: credited,
      chain: hero?.chain ?? 0,

      seed
    });

    this.stats.machinesDestroyed++;

    const enemies = game.enemyDirector ??
      game.enemies;

    enemies?.notifyDestroyed?.(target, game);

    this.detonate(
      game,
      {
        x: origin.x,
        y: ground
          ? target.y
          : origin.y
      },
      {
        radius,
        ground,

        groundY: ground
          ? target.y
          : undefined,

        aspect: ground ? 0.77 : 0.91,

        sourceId: target.id,
        sourceType: target.enemyType,

        damage: 0,
        damaging: false,

        layer: 'back',

        lifetime: rng.range(0.79, 1.13),
        intensity: 0.93,

        seed: hash32(seed ^ 0xe117)
      }
    );

    if (
      target.spec?.chainExplosion ||
      target.spec?.volatile
    ) {
      this._pendingBursts.push({
        at: this.time + rng.range(0.087, 0.17),

        origin: { ...origin },

        spec: {
          radius: radius * 1.09,
          ground: false,
          damage: target.spec.chainDamage ?? 2,
          hitEnemies: true,
          hitHero: false,
          friendly: credited,
          sourceId: target.id,
          sourceType: target.enemyType,
          seed: hash32(seed ^ 0x711877)
        }
      });
    }

    const chance = clamp(
      target.pickupChance ?? 0.13,
      0,
      1
    );

    if (credited && rng.range(0, 1) < chance) {
      const needEnergy = hero &&
        hero.health < hero.maxHealth;

      const roll = rng.range(0, 1);

      const pickupType = needEnergy && roll < 0.71
        ? 'energy'
        : roll > 0.981
          ? 'life'
          : 'score';

      const pickup = createPickup({
        x: origin.x,
        y: origin.y,

        vx: rng.range(-89, 89),
        vy: rng.range(-231, -117),

        pickupType,

        sourceId: target.id,

        groundY: target.groundY ?? target.y,

        zoneId: game.zoneId,

        seed: hash32(seed ^ 0x9317)
      });

      if (game.entities.add(pickup)) {
        this.stats.pickupsSpawned++;

        emit(game, 'PICKUP_SPAWN', 'pickupSpawn', {
          id: pickup.id,
          pickupId: pickup.id,
          pickupType,
          x: pickup.x,
          y: pickup.y,
          color: pickup.color,
          seed: pickup.seed
        });
      }
    }

    game.entities.remove(target.id);

    return true;
  }

  detonate(game, origin, spec = {}) {
    if (!origin) return null;

    const serial = ++this._explosionSerial;

    const seed = spec.seed ??
      hash32(
        (game.seed ?? GAME.seed) ^
        Math.imul(serial, 0xb771)
      );

    const x = finite(origin.x);
    const y = finite(origin.y);

    const radius = Math.max(
      1,
      spec.radius ?? spec.maxRadius ?? 81
    );

    const duration = Math.max(
      STEP,
      spec.duration ??
      spec.lifetime ??
      0.97
    );

    const ground = spec.ground ??
      spec.grounded ??
      true;

    const payload = {
      ...spec,

      id: spec.id ??
        `burst:${game.tick ?? this.tick}:${serial}`,

      x,
      y,

      position: { x, y },
      origin: { x, y },

      radius,
      maxRadius: radius,

      aspect: spec.aspect ??
        (ground ? 0.75 : 0.97),

      ground,
      groundY: ground
        ? spec.groundY ?? y
        : undefined,

      duration,
      lifetime: duration,

      layer: spec.layer ?? 'back',

      intensity: spec.intensity ?? 1,
      color: spec.color ?? '#ff7927',

      sourceId: spec.sourceId ?? null,
      sourceType: spec.sourceType ?? 'environment',

      damaging: Boolean(
        spec.damaging ??
        (spec.damage > 0)
      ),

      seed
    };

    this.stats.explosions++;

    emit(game, 'EXPLOSION', 'explosion', payload);

    if (payload.damaging && spec.damage > 0) {
      const candidates = [];

      const hero = heroOf(game);

      if (spec.hitHero !== false && hero) {
        candidates.push(hero);
      }

      if (spec.hitEnemies !== false) {
        candidates.push(
          ...game.entities.findByType('enemy')
        );
      }

      for (const target of candidates) {
        if (
          !isAlive(target) ||
          target.id === spec.sourceId ||
          target.id === spec.ignoreId
        ) continue;

        const bounds = getCollider(target);

        const distance = distanceToBounds(
          origin,
          bounds
        );

        if (distance > radius) continue;

        const strength = 1 -
          saturate(distance / radius);

        const damage = spec.falloff === false
          ? spec.damage
          : Math.max(
            1,
            Math.round(
              spec.damage * (0.43 + strength * 0.57)
            )
          );

        this.applyDamage(game, target, {
          sourceId: spec.sourceId ?? null,
          sourceType: payload.sourceType,

          damage,
          friendly: Boolean(spec.friendly),

          origin: { x, y },

          point: {
            x: clamp(x, bounds.left, bounds.right),
            y: clamp(y, bounds.top, bounds.bottom)
          },

          direction: normalizeDirection({
            x: bounds.centerX - x,
            y: bounds.centerY - y
          }),

          knockback: (
            spec.knockback ?? 141
          ) * strength,

          seed
        });
      }
    }

    return payload;
  }

  resolveContacts(game) {
    const hero = heroOf(game);

    if (
      !isAlive(hero) ||
      hero.invulnerability > 0 ||
      hero.coverPose ||
      hero.victory
    ) return;

    const contacts = this.physics.queryContacts(
      hero,
      GROUP.enemy
    );

    for (const contact of contacts) {
      const target = contact.target;

      if (
        !target ||
        target.category !== 'enemy' ||
        !isEnemyExposed(target) ||
        target.contactDamage <= 0
      ) continue;

      const key = `${hero.id}:${target.id}`;

      const previous = this._contactTimes.get(key);

      if (
        previous !== undefined &&
        this.time - previous < 0.39
      ) continue;

      const hit = createHit(
        target,
        hero,
        contact.point,
        contact.normal
      );

      hit.damage = target.contactDamage;
      hit.direction = {
        x: Math.sign(hero.x - target.x) ||
          -hero.facing,
        y: -0.17
      };

      hit.knockback = target.spec?.contactKnockback ??
        147;

      if (this.applyDamage(game, hero, hit)) {
        this._contactTimes.set(key, this.time);
        break;
      }
    }

    if (this._contactTimes.size > 128) {
      for (const [key, time] of this._contactTimes) {
        if (this.time - time > 3) {
          this._contactTimes.delete(key);
        }
      }
    }
  }

  _startHazard(game, hazard) {
    hazard.triggered = true;
    hazard.state = 'active';
    hazard.stateTime = 0;

    hazard.warning = false;
    hazard.telegraph = false;

    hazard.delay = 0;
    hazard.collidable = true;

    hazard.age = 0;
    hazard.prevAge = 0;

    hazard.currentRadius = 0;
    hazard.currentHeight = 0;

    emit(game, 'HAZARD_TRIGGER', 'hazardTrigger', {
      id: hazard.id,
      hazardId: hazard.id,
      hazardType: hazard.hazardType,

      x: hazard.x,
      y: hazard.y,

      radius: hazard.radius,
      duration: hazard.duration,
      color: hazard.color,

      seed: hazard.seed
    });

    const segment = hazard.shape === 'segment' ||
      hazard.kind === 'beam' ||
      hazard.kind === 'laser';

    if (hazard.visual && !segment) {
      this.detonate(
        game,
        hazard,
        {
          id: `${hazard.id}:fire:${hazard.serial}`,

          hazardId: hazard.id,

          sourceId: hazard.sourceId ??
            hazard.ownerId,

          sourceType: hazard.sourceType,

          radius: hazard.maxRadius,
          aspect: hazard.aspect,
          ground: hazard.anchor !== 'center',
          groundY: hazard.groundY,

          duration: hazard.duration,
          lifetime: hazard.lifetime,

          color: hazard.color,
          intensity: hazard.intensity,

          layer: hazard.layer,

          damaging: false,
          damage: 0,

          seed: hazard.seed
        }
      );
    }
  }

  _hazardCanHit(hazard, target) {
    if (
      !isAlive(target) ||
      target.invulnerability > 0 ||
      hazard.damage <= 0 ||
      hazard.damaging === false
    ) return false;

    if (
      hazard.safeForOwner !== false &&
      target.id === hazard.ownerId
    ) return false;

    const hit = hazard.hitTimes?.find(
      item => item.id === target.id
    );

    if (hit) {
      return this.time - hit.time >=
        (hazard.hitCooldown ?? Infinity);
    }

    return !hazard.hitIds?.includes(target.id);
  }

  _hazardHit(game, hazard, target, contact) {
    const hit = createHit(
      hazard,
      target,
      contact.point,
      contact.normal
    );

    hit.damage = hazard.damage ?? 1;

    hit.direction = {
      x: Math.sign(
        target.x -
        (hazard.start?.x ?? hazard.x)
      ) || -target.facing,

      y: -0.17
    };

    hit.knockback = hazard.knockback ?? 119;

    if (!this.applyDamage(game, target, hit)) {
      return false;
    }

    if (!hazard.hitIds) hazard.hitIds = [];
    if (!hazard.hitTimes) hazard.hitTimes = [];

    if (!hazard.hitIds.includes(target.id)) {
      hazard.hitIds.push(target.id);
    }

    const previous = hazard.hitTimes.find(
      item => item.id === target.id
    );

    if (previous) {
      previous.time = this.time;
    } else {
      hazard.hitTimes.push({
        id: target.id,
        time: this.time
      });
    }

    hazard.lastHitTime = this.time;

    return true;
  }

  _finishHazard(game, hazard) {
    if (
      hazard.repeat &&
      (
        hazard.repeatsRemaining > 0 ||
        hazard.repeatsRemaining === Infinity
      )
    ) {
      if (Number.isFinite(hazard.repeatsRemaining)) {
        hazard.repeatsRemaining--;
      }

      hazard.age = 0;
      hazard.prevAge = 0;

      hazard.delay = Math.max(
        STEP,
        hazard.repeatInterval ||
          hazard.initialDelay ||
          0.51
      );

      hazard.initialDelay = hazard.delay;

      hazard.state = 'warning';
      hazard.warning = true;
      hazard.telegraph = true;
      hazard.triggered = false;

      hazard.collidable = false;
      hazard.warningAge = 0;
      hazard.warningProgress = 0;

      hazard.hitIds.length = 0;
      hazard.hitTimes.length = 0;

      hazard.serial = ++this._serial;

      hazard.seed = hash32(
        hazard.seed ^ hazard.serial
      );

      emit(game, 'HAZARD_WARNING', 'hazardWarning', {
        id: hazard.id,
        hazardId: hazard.id,
        hazardType: hazard.hazardType,
        x: hazard.x,
        y: hazard.y,
        radius: hazard.radius,
        duration: hazard.delay,
        delay: hazard.delay,
        color: hazard.color,
        seed: hazard.seed
      });

      return;
    }

    hazard.state = 'expired';
    hazard.collidable = false;
    hazard.alive = false;

    game.entities.remove(hazard.id);
  }

  resolveHazards(game, dt = STEP) {
    const hero = heroOf(game);

    const hazards = game.entities.findByType('hazard');

    for (const hazard of hazards) {
      if (
        hazard.pendingRemoval ||
        hazard.active === false
      ) continue;

      let elapsed = dt;

      if (!hazard.triggered) {
        if (hazard.delay > 0) {
          const consumed = Math.min(
            elapsed,
            hazard.delay
          );

          hazard.delay -= consumed;
          hazard.warningAge += consumed;
          elapsed -= consumed;

          hazard.warningProgress = saturate(
            hazard.warningAge /
            Math.max(STEP, hazard.initialDelay)
          );

          if (hazard.delay > EPS) continue;
        }

        this._startHazard(game, hazard);
      }

      hazard.age += elapsed;
      hazard.stateTime += elapsed;

      hazard.life = Math.max(
        0,
        hazard.duration - hazard.age
      );

      if (hazard.vx || hazard.vy) {
        hazard.x += hazard.vx * elapsed;
        hazard.y += hazard.vy * elapsed;
      }

      const envelope = getExplosionEnvelope(
        hazard,
        hazard.age
      );

      hazard.currentRadius = envelope.radius;
      hazard.currentHeight = envelope.height;
      hazard.progress = envelope.progress;
      hazard.damageActive = envelope.damaging;

      if (envelope.finished) {
        this._finishHazard(game, hazard);
        continue;
      }

      if (
        !envelope.damaging ||
        hazard.onlyVisual
      ) continue;

      const candidates = [];

      if (hazard.hitHero !== false && hero) {
        candidates.push(hero);
      }

      if (hazard.hitEnemies) {
        candidates.push(
          ...game.entities.findByType('enemy')
        );
      }

      for (const target of candidates) {
        if (!this._hazardCanHit(hazard, target)) {
          continue;
        }

        const collider = getCollider(target);

        let contact = null;

        if (
          hazard.shape === 'segment' ||
          hazard.kind === 'beam' ||
          hazard.kind === 'laser'
        ) {
          contact = intersectsBeam(hazard, collider);
        } else if (
          hazard.shape === 'hemisphere' ||
          hazard.kind === 'eruption'
        ) {
          contact = intersectsDome(
            hazard,
            collider,
            envelope
          );
        } else {
          const overlap = overlapDepth(
            getCollider(hazard),
            collider
          );

          if (overlap) {
            contact = {
              point: {
                x: collider.centerX,
                y: collider.centerY
              },
              normal: overlap.normal
            };
          }
        }

        if (contact) {
          this._hazardHit(
            game,
            hazard,
            target,
            contact
          );
        }
      }
    }

    if (
      !hero ||
      !isAlive(hero) ||
      hero.coverPose ||
      hero.victory ||
      hero.invulnerability > 0
    ) return;

    const boss = bossOf(game);

    const beams = boss?.getHazardShapes?.() ?? [];

    const bounds = getCollider(hero);

    for (const beam of beams) {
      if (
        !beam.active ||
        !beam.damaging ||
        beam.warning ||
        !this._hazardCanHit(beam, hero)
      ) continue;

      const contact = intersectsBeam(
        beam,
        bounds
      );

      if (contact) {
        this._hazardHit(
          game,
          beam,
          hero,
          contact
        );

        if (hero.invulnerability > 0) break;
      }
    }
  }

  collectPickup(game, pickup) {
    const hero = heroOf(game);

    if (
      !hero ||
      !isAlive(hero) ||
      !pickup ||
      pickup.collected ||
      pickup.pendingRemoval
    ) return false;

    pickup.collected = true;
    pickup.collidable = false;
    pickup.state = 'collected';

    const kind = pickup.pickupType ??
      pickup.kind ??
      'energy';

    const value = pickup.value ?? 1;

    const previousHealth = hero.health;
    const previousLives = hero.lives;

    if (kind === 'energy' || kind === 'health') {
      hero.health = Math.min(
        hero.maxHealth,
        hero.health + value
      );
    } else if (kind === 'life') {
      hero.lives = Math.min(
        GAME.maxLives ?? 9,
        hero.lives + value
      );
    } else if (kind === 'shield') {
      hero.invulnerability = Math.max(
        hero.invulnerability,
        value
      );

      hero.invulnerable = hero.invulnerability;
      hero.invulnerableTime = hero.invulnerability;
    }

    const score = kind === 'score'
      ? value
      : pickup.score ?? 100;

    this._awardScore(
      game,
      score,
      'pickup',
      pickup
    );

    hero.stats.pickupsCollected++;

    this.stats.pickupsCollected++;

    emit(game, 'PICKUP_COLLECT', 'pickupCollect', {
      id: pickup.id,
      pickupId: pickup.id,
      heroId: hero.id,
      pickupType: kind,

      x: pickup.x,
      y: pickup.y,

      color: pickup.color,
      value,
      score,

      health: hero.health,
      healthGained: hero.health - previousHealth,

      lives: hero.lives,
      livesGained: hero.lives - previousLives,

      seed: pickup.seed
    });

    game.entities.remove(pickup.id);

    return true;
  }

  _updatePickups(game, dt) {
    const hero = heroOf(game);

    for (const pickup of game.entities.findByType('pickup')) {
      if (pickup.collected || pickup.pendingRemoval) {
        continue;
      }

      pickup.age += dt;

      pickup.life = Math.max(
        0,
        pickup.lifetime - pickup.age
      );

      if (pickup.age >= pickup.lifetime) {
        game.entities.remove(pickup.id);
        continue;
      }

      pickup.spin += dt * 4.17;

      const targetX = hero?.x ?? pickup.x;

      const targetY = hero
        ? hero.y - hero.colliderHeight * 0.51
        : pickup.y;

      const dx = targetX - pickup.x;
      const dy = targetY - pickup.y;

      const distance = Math.hypot(dx, dy);

      if (
        hero &&
        isAlive(hero) &&
        !hero.coverPose &&
        (
          pickup.attracted ||
          distance < pickup.magnetRadius
        )
      ) {
        pickup.attracted = true;
        pickup.state = 'attracted';

        const speed = Math.min(
          771,
          189 + pickup.age * 311
        );

        const inverse = 1 / Math.max(1, distance);

        const blend = 1 - Math.exp(-17 * dt);

        pickup.vx = lerp(
          pickup.vx,
          dx * inverse * speed,
          blend
        );

        pickup.vy = lerp(
          pickup.vy,
          dy * inverse * speed,
          blend
        );

        pickup.x += pickup.vx * dt;
        pickup.y += pickup.vy * dt;
      } else if (!pickup.grounded) {
        const previousY = pickup.y;

        this.physics.integrate(pickup, dt);

        const surface = game.terrain?.surfaceBelow?.(
          pickup.x,
          previousY - 3
        );

        const floor = surface?.top ??
          pickup.groundY ??
          currentSurfaceHeight(
            game,
            pickup.x,
            Infinity
          );

        if (
          Number.isFinite(floor) &&
          pickup.vy >= 0 &&
          pickup.y + pickup.radius >= floor &&
          previousY <= floor + pickup.radius
        ) {
          pickup.y = floor - pickup.radius;
          pickup.groundY = floor;

          pickup.bounceCount++;

          if (
            pickup.bounceCount < 3 &&
            Math.abs(pickup.vy) > 73
          ) {
            pickup.vy = -pickup.vy * pickup.bounce;
            pickup.vx *= 0.71;
          } else {
            pickup.grounded = true;
            pickup.vx = 0;
            pickup.vy = 0;
            pickup.state = 'idle';
          }
        }
      } else {
        pickup.y = pickup.groundY -
          pickup.radius -
          7 -
          Math.sin(
            pickup.age * 4.1 + pickup.phase
          ) * 4;
      }

      pickup.opacity = pickup.life < 1.17
        ? 0.61 + Math.sin(pickup.age * 29) * 0.31
        : 1;

      if (
        hero &&
        isAlive(hero) &&
        !hero.coverPose &&
        (
          distance < pickup.collectRadius ||
          overlapDepth(
            getCollider(hero),
            getCollider(pickup)
          )
        )
      ) {
        this.collectPickup(game, pickup);
      }
    }
  }

  _clearBossThreats(game) {
    const boss = bossOf(game)?.entity;

    if (!boss || (!boss.dying && !boss.defeated)) {
      this._bossCleared = false;
      return;
    }

    if (this._bossCleared) return;

    this._bossCleared = true;

    for (const shot of game.entities.findByType('projectile')) {
      if (shot.friendly) continue;

      const normal = normalizeDirection({
        x: -shot.vx,
        y: -shot.vy
      });

      this._impact(
        game,
        shot,
        {
          point: { x: shot.x, y: shot.y },
          normal
        },
        false
      );

      this._consumeProjectile(
        game,
        shot,
        'discharged'
      );
    }

    for (const hazard of game.entities.findByType('hazard')) {
      if (
        hazard.ownerId === boss.id ||
        hazard.sourceId === boss.id ||
        hazard.sourceType === 'boss'
      ) {
        hazard.damaging = false;
        hazard.collidable = false;

        game.entities.remove(hazard.id);
      }
    }
  }

  _refreshThreats(game) {
    const threats = [];

    for (const shot of game.entities.findByType('projectile')) {
      if (!shot.friendly && isAlive(shot)) {
        threats.push(shot);
      }
    }

    for (const hazard of game.entities.findByType('hazard')) {
      if (
        !hazard.pendingRemoval &&
        hazard.damaging !== false
      ) {
        threats.push(hazard);
      }
    }

    const boss = bossOf(game)?.entity;

    if (boss && !boss.dying && !boss.defeated) {
      for (const beam of boss.beams ?? []) {
        if (beam.active && beam.visible !== false) {
          threats.push(beam);
        }
      }
    }

    this._lastThreats = threats;
  }

  getThreats(bounds = null) {
    if (!bounds) {
      return this._lastThreats.filter(item =>
        item.active !== false &&
        !item.pendingRemoval &&
        !item.consumed
      );
    }

    return this._lastThreats.filter(item => {
      if (
        item.active === false ||
        item.pendingRemoval ||
        item.consumed
      ) return false;

      if (item.start && item.end) {
        return Boolean(
          segmentAabb(
            item.start,
            item.end,
            expandedBox(
              bounds,
              (item.width ?? 1) * 0.5
            )
          )
        );
      }

      return pointInside(
        bounds,
        item.x,
        item.y,
        item.maxRadius ?? item.radius ?? 0
      );
    });
  }

  update(game, dt = STEP) {
    if (!game || !(dt > 0)) return;

    this._game = game;

    this.time += dt;
    this.tick++;

    if (this._pendingBursts.length) {
      const pending = this._pendingBursts;

      this._pendingBursts = [];

      for (const item of pending) {
        if (item.at <= this.time + EPS) {
          this.detonate(
            game,
            item.origin,
            item.spec
          );
        } else {
          this._pendingBursts.push(item);
        }
      }
    }

    this._clearBossThreats(game);

    this.advanceProjectiles(game, dt);

    this._clearBossThreats(game);

    this.resolveContacts(game);
    this.resolveHazards(game, dt);

    this._updatePickups(game, dt);

    this._refreshThreats(game);
  }

  snapshot() {
    return {
      version: 1,
      time: this.time,
      tick: this.tick,

      serial: this._serial,
      explosionSerial: this._explosionSerial,

      bossCleared: this._bossCleared,

      pendingBursts: clone(this._pendingBursts),

      contactTimes: Array.from(
        this._contactTimes.entries()
      ),

      stats: { ...this.stats }
    };
  }

  restore(snapshot = {}, game = this._game) {
    this.reset();

    this._game = game;

    this.time = snapshot.time ?? 0;
    this.tick = snapshot.tick ?? 0;

    this._serial = snapshot.serial ?? 0;

    this._explosionSerial =
      snapshot.explosionSerial ?? 0;

    this._bossCleared = Boolean(
      snapshot.bossCleared
    );

    this._pendingBursts = clone(
      snapshot.pendingBursts ?? []
    );

    this._contactTimes = new Map(
      snapshot.contactTimes ?? []
    );

    Object.assign(
      this.stats,
      snapshot.stats ?? {}
    );

    if (game) this._refreshThreats(game);

    return this;
  }

  reset() {
    this.time = 0;
    this.tick = 0;

    this._game = null;

    this._serial = 0;
    this._explosionSerial = 0;

    this._pendingBursts.length = 0;
    this._lastThreats.length = 0;

    this._contactTimes.clear();

    this._bossCleared = false;

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }

    return this;
  }
}