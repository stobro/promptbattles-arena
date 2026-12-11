import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  approach,
  hash32
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  HERO,
  PROJECTILES
} from '../data/tuning.js';

import {
  ZONE_IDS,
  ARENA_LAYOUT,
  PLATFORM_PATHS,
  samplePlatformPath
} from '../data/zones.js';

import {
  createCommand
} from '../core/input.js';

import {
  PhysicsSystem,
  PHYSICS_CONSTANTS,
  getCollider,
  segmentAabb
} from '../sim/physics.js';

import {
  isAlive
} from '../sim/entities.js';

import {
  getHeroCollider,
  chooseAimTarget,
  HERO_CONTROLLER_TUNING
} from '../sim/hero.js';

import {
  getEnemyIntent,
  predictEnemyPosition,
  isEnemyExposed
} from '../sim/enemies.js';

import {
  getExplosionEnvelope
} from '../sim/combat.js';

const STEP = CLOCK.dt;

const P = PHYSICS_CONSTANTS;
const H = HERO_CONTROLLER_TUNING;

const SHOT = PROJECTILES.hero ??
  PROJECTILES.player ??
  PROJECTILES.pistol ??
  PROJECTILES.heroShot ??
  {};

const JUMP_APEX = P.jumpSpeed * P.jumpSpeed /
  (2 * P.gravity);

const JUMP_TIME = 2 * P.jumpSpeed /
  P.gravity;

const JUMP_RANGE = P.runSpeed * JUMP_TIME;

const ACTION_HORIZON = 0.91;
const OBSERVATION_RANGE = 1171;

const DECISION_INTERVAL = 4;

const SAFETY = Object.freeze({
  edgeInset: 17,
  landingInset: 23,
  platformInset: 19,
  reactionTime: 0.079,
  hazardLead: 0.19,
  jumpMargin: 17,
  crouchMargin: 7,
  projectileMargin: 9,
  targetLock: 0.19,
  steeringDeadband: 6,
  bossDistance: 381,
  bossMinimumDistance: 279,
  bossMaximumDistance: 547
});

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clone(value) {
  if (value === null || value === undefined) {
    return value;
  }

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

function heroOf(game) {
  return game.hero ?? game.player;
}

function bossOf(game) {
  return game.bossController ?? game.boss;
}

function values(source) {
  if (!source) return [];

  if (Array.isArray(source)) return source;

  if (
    source instanceof Map ||
    source instanceof Set
  ) {
    return Array.from(source.values());
  }

  if (typeof source.values === 'function') {
    return Array.from(source.values());
  }

  if (typeof source === 'object') {
    return Object.values(source);
  }

  return [];
}

function normalizeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function intentName(intent) {
  return normalizeName(
    intent.action ??
    intent.behavior ??
    intent.kind ??
    intent.mode ??
    intent.id ??
    intent.sceneId ??
    intent.scene ??
    ''
  );
}

function intentHas(intent, ...names) {
  const name = intentName(intent);

  return names.some(key =>
    name.includes(normalizeName(key))
  );
}

function intentX(intent) {
  return intent.targetX ??
    intent.goalX ??
    intent.destinationX ??
    intent.endX ??
    intent.moveToX ??
    intent.desiredX ??
    intent.position?.x ??
    intent.target?.x ??
    intent.goal?.x ??
    intent.destination?.x;
}

function intentY(intent) {
  return intent.targetY ??
    intent.goalY ??
    intent.destinationY ??
    intent.endY ??
    intent.desiredY ??
    intent.position?.y ??
    intent.target?.y ??
    intent.goal?.y ??
    intent.destination?.y;
}

function axisOf(input = {}) {
  return clamp(
    finite(
      input.moveX ??
        input.axisX ??
        input.horizontal ??
        input.x,

      Number(Boolean(input.right)) -
        Number(Boolean(input.left))
    ),
    -1,
    1
  );
}

function surfaceBounds(surface) {
  if (!surface) return null;

  const left = surface.left ??
    surface.x ??
    0;

  const width = surface.width ??
    (
      Number.isFinite(surface.right)
        ? surface.right - left
        : 0
    );

  const right = surface.right ??
    left + width;

  const top = surface.top ??
    surface.y ??
    0;

  const bottom = surface.bottom ??
    top + (surface.height ?? 1);

  return {
    left,
    right,
    top,
    bottom,
    width,
    height: bottom - top,

    centerX: surface.centerX ??
      (left + right) * 0.5,

    centerY: surface.centerY ??
      (top + bottom) * 0.5
  };
}

function surfacePoint(surface, x) {
  const bounds = surfaceBounds(surface);

  if (!bounds) return null;

  const px = clamp(
    x,
    bounds.left,
    bounds.right
  );

  return {
    x: px,
    y: bounds.top +
      (surface.slope ?? 0) *
      (px - bounds.left)
  };
}

function usableSurface(surface) {
  return Boolean(
    surface &&
    surface.active !== false &&
    surface.enabled !== false &&
    surface.solid !== false &&
    surface.walkable !== false &&
    !surface.destroyed &&
    !surface.hazard
  );
}

function surfaceById(game, id) {
  if (id == null) return null;

  return game._movingById?.get(id) ??
    game.terrain?.getSurface?.(id) ??
    game.physics?.surfaces?.find(
      surface => surface.id === id
    ) ??
    null;
}

function surfaceQuery(game, bounds) {
  const source = game.querySurfaces?.(bounds) ??
    game.physics?.terrain?.querySurfaces?.(bounds) ??
    game.terrain?.querySurfaces?.(bounds) ??
    game.physics?.surfaces ??
    [];

  const result = [];

  const seen = new Set();

  for (const raw of values(source)) {
    const surface = raw?.surface ?? raw;

    if (
      !usableSurface(surface) ||
      seen.has(surface.id)
    ) continue;

    const b = surfaceBounds(surface);

    if (
      b.right < bounds.left ||
      b.left > bounds.right ||
      b.bottom < bounds.top ||
      b.top > bounds.bottom
    ) continue;

    seen.add(surface.id);
    result.push(surface);
  }

  return result;
}

function routeEntries(route) {
  if (!route) return [];

  if (Array.isArray(route)) return route;

  return route.points ??
    route.nodes ??
    route.waypoints ??
    route.landings ??
    route.steps ??
    route.surfaces ??
    [];
}

function targetPoint(target) {
  if (!target) return null;

  if (target.aimPoint) {
    return {
      x: target.aimPoint.x,
      y: target.aimPoint.y
    };
  }

  if (Number.isFinite(target.aimX)) {
    return {
      x: target.aimX,
      y: target.aimY
    };
  }

  const offset = target.aimOffset ??
    target.spec?.aimOffset;

  if (offset) {
    return {
      x: target.x +
        (offset.x ?? 0) * (target.facing ?? 1),

      y: target.y +
        (offset.y ?? 0) *
        (target.sentry ? target.exposure ?? 1 : 1)
    };
  }

  const bounds = getCollider(target);

  return {
    x: bounds.centerX,
    y: bounds.centerY
  };
}

function heroBoundsAt(hero, x, y, crouching) {
  const width = hero.standingWidth ??
    hero.colliderWidth ??
    67;

  const height = crouching
    ? hero.crouchHeight ?? 133
    : hero.standingHeight ?? 178;

  const cx = x + (hero.collider?.offsetX ?? 0);

  const bottom = y +
    (hero.collider?.offsetY ?? 0);

  return {
    left: cx - width * 0.5,
    right: cx + width * 0.5,

    top: bottom - height,
    bottom,

    width,
    height,

    centerX: cx,
    centerY: bottom - height * 0.5
  };
}

function expand(bounds, radius) {
  return {
    left: bounds.left - radius,
    right: bounds.right + radius,

    top: bounds.top - radius,
    bottom: bounds.bottom + radius
  };
}

function overlaps(a, b) {
  return a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top;
}

function pointToBoxDistance(x, y, bounds) {
  const px = clamp(
    x,
    bounds.left,
    bounds.right
  );

  const py = clamp(
    y,
    bounds.top,
    bounds.bottom
  );

  return Math.hypot(x - px, y - py);
}

function arrivalAxis(hero, targetX, speed, margin = 5) {
  const delta = targetX - hero.x;

  const velocity = hero.vx ?? 0;

  const braking = velocity * Math.abs(velocity) /
    (2 * Math.max(1, P.deceleration));

  if (
    Math.abs(delta) <= margin &&
    Math.abs(velocity) < 31
  ) return 0;

  if (
    Math.sign(delta) === Math.sign(velocity) &&
    Math.abs(braking) + margin >= Math.abs(delta)
  ) return 0;

  const approachSpeed = Math.sqrt(
    2 * P.deceleration * Math.abs(delta)
  );

  return Math.sign(delta) *
    clamp(
      approachSpeed / Math.max(1, speed),
      0.17,
      1
    );
}

function pathDefinition(id) {
  if (id == null) return null;

  if (Array.isArray(PLATFORM_PATHS)) {
    return PLATFORM_PATHS.find(
      path => path.id === id
    ) ?? null;
  }

  return PLATFORM_PATHS[id] ?? null;
}

function projectedPlatform(surface, seconds, game) {
  const bounds = surfaceBounds(surface);

  if (!surface?.moving) return bounds;

  const platform = game.setpieces?.getPlatform?.(
    surface.platformId ??
    surface.pathId ??
    surface.id
  );

  const pathId = surface.pathId ??
    platform?.pathId ??
    platform?.id;

  const path = pathDefinition(pathId);

  if (path) {
    const time = platform?.pathTime ??
      platform?.time ??
      platform?.elapsed ??
      game.setpieces?.time ??
      game.zoneTime ??
      game.time ??
      0;

    const now = samplePlatformPath(
      pathId,
      time
    );

    const future = samplePlatformPath(
      pathId,
      time + seconds
    );

    if (
      Number.isFinite(now?.x) &&
      Number.isFinite(now?.y) &&
      Number.isFinite(future?.x) &&
      Number.isFinite(future?.y)
    ) {
      const dx = future.x - now.x;
      const dy = future.y - now.y;

      return {
        ...bounds,

        left: bounds.left + dx,
        right: bounds.right + dx,

        top: bounds.top + dy,
        bottom: bounds.bottom + dy,

        centerX: bounds.centerX + dx,
        centerY: bounds.centerY + dy
      };
    }
  }

  const dx = (surface.vx ?? 0) * seconds;
  const dy = (surface.vy ?? 0) * seconds;

  return {
    ...bounds,

    left: bounds.left + dx,
    right: bounds.right + dx,

    top: bounds.top + dy,
    bottom: bounds.bottom + dy,

    centerX: bounds.centerX + dx,
    centerY: bounds.centerY + dy
  };
}

function groundUnder(surfaces, x, y, tolerance = 4) {
  let best = null;
  let bestY = Infinity;

  for (const surface of surfaces) {
    if (!usableSurface(surface)) continue;

    const bounds = surfaceBounds(surface);

    if (
      x < bounds.left ||
      x > bounds.right
    ) continue;

    const point = surfacePoint(surface, x);

    if (point.y < y - tolerance) continue;

    if (
      point.y < bestY ||
      (
        Math.abs(point.y - bestY) < 0.01 &&
        surface.moving
      )
    ) {
      best = surface;
      bestY = point.y;
    }
  }

  return best;
}

function targetLandingX(surface, direction, desiredX) {
  const bounds = surfaceBounds(surface);

  const inset = Math.min(
    SAFETY.landingInset,
    bounds.width * 0.27
  );

  if (Number.isFinite(desiredX)) {
    return clamp(
      desiredX,
      bounds.left + inset,
      bounds.right - inset
    );
  }

  const offset = Math.min(
    bounds.width * 0.47,
    79
  );

  return direction > 0
    ? bounds.left + Math.max(inset, offset)
    : bounds.right - Math.max(inset, offset);
}

function threatKind(threat) {
  if (!threat) return 'unknown';

  if (
    threat.shape === 'segment' ||
    (threat.start && threat.end)
  ) return 'beam';

  if (threat.category === 'projectile') {
    return 'projectile';
  }

  if (threat.category === 'hazard') {
    return 'eruption';
  }

  if (threat.category === 'enemy') {
    if (threat.flying) return 'drone';
    if (threat.pod) return 'pod';

    return 'machine';
  }

  return threat.kind ?? 'unknown';
}

function predictBeamContact(beam, actorBounds) {
  const start = beam.start ?? beam.from;
  const end = beam.end ?? beam.to;

  if (!start || !end) return null;

  const margin = Math.max(
    2,
    (beam.currentWidth ?? beam.width ?? 9) * 0.5 +
      3
  );

  return segmentAabb(
    start,
    end,
    expand(actorBounds, margin)
  );
}

function overlapDome(hazard, age, bounds) {
  const envelope = getExplosionEnvelope(
    hazard,
    age
  );

  if (!envelope.damaging) return false;

  const rx = envelope.radius + 7;
  const ry = envelope.height + 5;

  if (
    bounds.top > hazard.y ||
    bounds.bottom < hazard.y - ry
  ) return false;

  const dx = (
    clamp(hazard.x, bounds.left, bounds.right) -
    hazard.x
  ) / rx;

  const dy = (
    clamp(hazard.y, bounds.top, bounds.bottom) -
    hazard.y
  ) / ry;

  return dx * dx + dy * dy <= 1;
}

function commandDefaults() {
  const command = createCommand();

  return Object.assign(command, {
    moveX: 0,
    moveY: 0,

    axisX: 0,
    axisY: 0,

    left: false,
    right: false,
    up: false,
    down: false,

    crouch: false,

    jump: false,
    jumpHeld: false,
    jumpPressed: false,
    jumpReleased: false,

    fire: false,
    fireHeld: false,
    firePressed: false,
    fireReleased: false,

    pause: false,

    targetId: null,
    aimTargetId: null,

    aimPoint: null,
    aimDirection: null,

    facing: undefined,

    lockFacing: false,
    aimSpace: 'world',

    source: 'director',
    director: true
  });
}

export function estimateJumpTime(
  rise = 0,
  jumpSpeed = P.jumpSpeed,
  gravity = P.gravity
) {
  const speed = Math.abs(jumpSpeed);
  const g = Math.max(1, gravity);

  const discriminant = speed * speed -
    2 * g * rise;

  if (discriminant < 0) return Infinity;

  return (
    speed + Math.sqrt(discriminant)
  ) / g;
}

export function estimateArrivalTime(
  actor,
  targetX,
  speed = P.runSpeed,
  acceleration = P.acceleration
) {
  if (!actor || !Number.isFinite(targetX)) {
    return Infinity;
  }

  const dx = targetX - actor.x;

  const distance = Math.abs(dx);

  if (distance < 0.001) return 0;

  const direction = Math.sign(dx);

  const initial = clamp(
    (actor.vx ?? 0) * direction,
    -speed,
    speed
  );

  const a = Math.max(1, acceleration);

  const toSpeed = Math.max(
    0,
    (speed - initial) / a
  );

  const accelerationDistance =
    initial * toSpeed +
    0.5 * a * toSpeed * toSpeed;

  if (distance <= accelerationDistance) {
    return Math.max(
      0,
      (
        -initial +
        Math.sqrt(
          Math.max(
            0,
            initial * initial +
            2 * a * distance
          )
        )
      ) / a
    );
  }

  return toSpeed +
    (distance - accelerationDistance) /
      Math.max(1, speed);
}

export function predictTrajectory(
  actor,
  input = {},
  duration = ACTION_HORIZON,
  terrain = null
) {
  if (!actor) return [];

  const horizon = clamp(
    finite(duration, ACTION_HORIZON),
    STEP,
    4
  );

  const command = {
    ...input
  };

  const sample = {
    ...actor,

    collider: actor.collider
      ? { ...actor.collider }
      : undefined,

    animation: actor.animation
      ? { ...actor.animation }
      : undefined
  };

  const axis = axisOf(command);

  const crouch = Boolean(
    command.crouch || command.down
  );

  const wantsJump = Boolean(
    command.jumpPressed ??
    command.jump ??
    false
  );

  const heldFor = command.jumpHold ??
    command.jumpDuration ??
    (
      command.jumpHeld === false
        ? 0.071
        : 0.39
    );

  const speed = crouch
    ? P.crouchSpeed
    : P.runSpeed;

  const source = terrain?.terrain &&
    terrain?.physics
    ? terrain
    : null;

  const physics = terrain instanceof PhysicsSystem
    ? terrain
    : source?.physics ??
      new PhysicsSystem(terrain);

  const query = source?.querySurfaces
    ? bounds => source.querySurfaces(bounds)
    : terrain instanceof PhysicsSystem
      ? bounds =>
        terrain.terrain?.querySurfaces?.(bounds) ??
        terrain.surfaces
      : bounds =>
        terrain?.querySurfaces?.(bounds) ??
        terrain?.surfaces ??
        [];

  const range = P.runSpeed * horizon + 193;

  const surfaces = values(
    query({
      left: sample.x - range,
      right: sample.x + range,
      top: sample.y - 751,
      bottom: sample.y + 1471
    })
  ).filter(usableSurface);

  const initialY = sample.y;

  if (
    wantsJump &&
    (
      sample.grounded ||
      sample.coyoteTimer > 0
    )
  ) {
    sample.grounded = false;

    sample.supportId = null;
    sample.platformId = null;

    sample.vy = -P.jumpSpeed +
      Math.min(
        0,
        sample.platformVelocityY ?? 0
      ) * H.platformInheritance;

    sample.vx += clamp(
      (sample.platformVelocityX ?? 0) *
        H.platformInheritance,
      -117,
      117
    );
  }

  sample.crouching = crouch &&
    sample.grounded;

  if (sample.collider) {
    sample.collider.height = sample.crouching
      ? sample.crouchHeight ??
        sample.collider.height
      : sample.standingHeight ??
        sample.collider.height;
  }

  const trace = [];

  let elapsed = 0;
  let cut = false;
  let airborne = !sample.grounded;

  let apexY = sample.y;
  let apexTime = 0;
  let landing = null;

  const pushSample = () => {
    trace.push({
      time: elapsed,

      x: sample.x,
      y: sample.y,

      vx: sample.vx,
      vy: sample.vy,

      grounded: sample.grounded,

      supportId: sample.supportId ?? null,
      platformId: sample.platformId ?? null,

      crouching: sample.crouching,

      bounds: heroBoundsAt(
        sample,
        sample.x,
        sample.y,
        sample.crouching
      )
    });
  };

  pushSample();

  const count = Math.ceil(horizon / STEP);

  for (let index = 0; index < count; index++) {
    const dt = Math.min(
      STEP,
      horizon - elapsed
    );

    if (!(dt > 0)) break;

    sample.prevX = sample.x;
    sample.prevY = sample.y;

    const acceleration = sample.grounded
      ? Math.abs(axis) > 0.01
        ? sample.vx * axis < 0
          ? H.turnAcceleration
          : P.acceleration
        : P.deceleration
      : Math.abs(axis) > 0.01
        ? P.airAcceleration
        : H.airDeceleration;

    sample.vx = approach(
      sample.vx ?? 0,
      axis * speed,
      acceleration * dt
    );

    if (
      !cut &&
      elapsed >= heldFor &&
      sample.vy < -35 &&
      (wantsJump || actor.jumping)
    ) {
      sample.vy *= P.jumpCut;
      cut = true;
    }

    sample.gravityScale = HERO.gravityScale ?? 1;

    if (sample.vy > 0) {
      sample.gravityScale *=
        HERO.fallGravityMultiplier ?? 1;
    }

    const projected = surfaces.map(surface => {
      if (!surface.moving) return surface;

      const current = source
        ? projectedPlatform(
          surface,
          elapsed + dt,
          source
        )
        : null;

      const previous = source
        ? projectedPlatform(
          surface,
          elapsed,
          source
        )
        : null;

      const b = surfaceBounds(surface);

      const dx = current
        ? current.left - b.left
        : (surface.vx ?? 0) * (elapsed + dt);

      const dy = current
        ? current.top - b.top
        : (surface.vy ?? 0) * (elapsed + dt);

      const left = b.left + dx;
      const top = b.top + dy;

      const right = b.right + dx;
      const bottom = b.bottom + dy;

      return {
        ...surface,

        x: left,
        y: top,

        left,
        right,
        top,
        bottom,

        centerX: (left + right) * 0.5,
        centerY: (top + bottom) * 0.5,

        endY: top +
          (surface.slope ?? 0) * b.width,

        dx: previous
          ? current.left - previous.left
          : (surface.vx ?? 0) * dt,

        dy: previous
          ? current.top - previous.top
          : (surface.vy ?? 0) * dt,

        bounds: {
          left,
          right,
          top,
          bottom,
          width: b.width,
          height: b.height
        }
      };
    });

    if (projected.length) {
      physics.moveCharacter(
        sample,
        projected,
        dt
      );
    } else {
      if (!sample.grounded) {
        sample.vy = Math.min(
          P.terminalVelocity,
          sample.vy +
            P.gravity * sample.gravityScale * dt
        );
      }

      sample.x += sample.vx * dt;
      sample.y += sample.vy * dt;

      if (
        !terrain &&
        sample.vy >= 0 &&
        sample.y >= initialY
      ) {
        sample.y = initialY;
        sample.vy = 0;
        sample.grounded = true;
      }
    }

    elapsed += dt;

    if (!sample.grounded) airborne = true;

    if (sample.y < apexY) {
      apexY = sample.y;
      apexTime = elapsed;
    }

    if (
      airborne &&
      sample.grounded &&
      !landing
    ) {
      landing = {
        x: sample.x,
        y: sample.y,

        time: elapsed,

        surfaceId: sample.supportId,
        platformId: sample.platformId,

        speed: sample.landingSpeed ?? 0
      };
    }

    if (
      index % 4 === 3 ||
      index === count - 1 ||
      sample.justLanded
    ) {
      pushSample();
    }
  }

  Object.defineProperties(trace, {
    trace: { value: trace },

    landing: { value: landing },

    apexY: { value: apexY },
    apexTime: { value: apexTime },

    height: { value: initialY - apexY },

    duration: { value: elapsed },

    final: {
      value: trace[trace.length - 1]
    },

    landed: { value: Boolean(landing) }
  });

  return trace;
}

export function estimateThreatTime(
  threat,
  actor,
  horizon = 1.47
) {
  if (!threat || !actor) return Infinity;

  const kind = threatKind(threat);

  const bounds = getHeroCollider(
    actor,
    actor.crouching
  );

  if (kind === 'beam') {
    if (
      !predictBeamContact(
        threat,
        bounds
      )
    ) return Infinity;

    if (threat.damaging) return 0;

    return Math.max(
      0,
      threat.timeToAttack ??
      threat.remaining ??
      (
        1 - (threat.telegraphProgress ?? 0)
      ) * 0.57
    );
  }

  if (kind === 'eruption') {
    const delay = threat.triggered
      ? 0
      : threat.delay ?? 0;

    const start = delay +
      Math.max(
        0,
        (threat.damageStart ?? 0.071) -
        (threat.age ?? 0)
      );

    const radius = threat.maxRadius ??
      threat.radius ??
      71;

    const dx = threat.x - actor.x;

    const enter = Math.abs(actor.vx ?? 0) > 1
      ? (
        Math.abs(dx) -
        radius -
        bounds.width * 0.5
      ) / Math.abs(actor.vx)
      : Math.abs(dx) <= radius + bounds.width * 0.5
        ? 0
        : Infinity;

    if (
      dx * (actor.vx ?? 0) < 0 &&
      Math.abs(dx) > radius + bounds.width * 0.5
    ) return Infinity;

    const time = Math.max(0, start, enter);

    return time <= horizon ? time : Infinity;
  }

  const vx = (threat.vx ?? 0) -
    (actor.vx ?? 0);

  const vy = (threat.vy ?? 0) -
    (actor.vy ?? 0);

  const radius = threat.radius ??
    threat.colliderWidth * 0.5 ??
    7;

  const hit = segmentAabb(
    {
      x: threat.x,
      y: threat.y
    },
    {
      x: threat.x + vx * horizon,
      y: threat.y + vy * horizon
    },
    expand(bounds, finite(radius, 7))
  );

  return hit ? hit.t * horizon : Infinity;
}

export class ExpertPilot {
  constructor(seed = GAME.seed) {
    this.seed = seed >>> 0;

    this._game = null;

    this.tick = 0;
    this.time = 0;

    this.intent = {};

    this._lastCommand = commandDefaults();

    this._lastObservation = null;
    this._lastPlan = null;

    this._lastTargetId = null;
    this._targetLock = 0;

    this._jumpHeld = false;
    this._jumpHoldRemaining = 0;

    this._jumpCooldown = 0;
    this._crouchRemaining = 0;
    this._evasionRemaining = 0;

    this._evasionAxis = null;

    this._decisionTick = -Infinity;
    this._cachedEvasion = null;

    this._previousX = 0;
    this._previousY = 0;

    this._stuckTime = 0;
    this._recoveryTime = 0;

    this._rideTime = 0;
    this._riddenPlatform = null;

    this._landingTarget = null;

    this._zoneId = null;

    this._lastIntentName = '';

    this._bossTime = 0;
    this._bossActiveTime = 0;

    this._routeIndex = 0;
    this._routeKey = null;

    this._markerMemory = new Set();

    this._debug = {};

    this.stats = {
      commands: 0,
      decisions: 0,
      jumps: 0,
      crouches: 0,
      evasions: 0,
      targets: 0,
      platformTicks: 0,
      towerJumps: 0,
      recoveries: 0,
      bossCommands: 0
    };
  }

  reset(game = this._game, intent = {}) {
    this._game = game;

    this.tick = 0;
    this.time = 0;

    this.intent = intent ?? {};

    this._lastCommand = commandDefaults();

    this._lastObservation = null;
    this._lastPlan = null;

    this._lastTargetId = null;
    this._targetLock = 0;

    this._jumpHeld = false;
    this._jumpHoldRemaining = 0;
    this._jumpCooldown = 0;

    this._crouchRemaining = 0;

    this._evasionRemaining = 0;
    this._evasionAxis = null;

    this._decisionTick = -Infinity;
    this._cachedEvasion = null;

    const hero = game ? heroOf(game) : null;

    this._previousX = hero?.x ?? 0;
    this._previousY = hero?.y ?? 0;

    this._stuckTime = 0;
    this._recoveryTime = 0;

    this._rideTime = 0;
    this._riddenPlatform = null;

    this._landingTarget = null;

    this._zoneId = game?.zoneId ?? null;

    this._lastIntentName = intentName(
      this.intent
    );

    this._bossTime = 0;
    this._bossActiveTime = 0;

    this._routeIndex = 0;
    this._routeKey = null;

    this._markerMemory.clear();

    this._debug = {};

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }

    return this;
  }

  observe(game, intent = {}) {
    const hero = heroOf(game);

    if (!hero) return null;

    const zoneId = game.zoneId ??
      hero.zoneId ??
      ZONE_IDS.PLAINS;

    const desiredX = intentX(intent);
    const desiredY = intentY(intent);

    const direction = Number.isFinite(intent.direction)
      ? Math.sign(intent.direction) || 1
      : Number.isFinite(intent.moveX) &&
        Math.abs(intent.moveX) > 0.01
        ? Math.sign(intent.moveX)
        : Number.isFinite(desiredX) &&
          desiredX < hero.x - 19
          ? -1
          : 1;

    const bounds = {
      left: hero.x - OBSERVATION_RANGE,

      right: hero.x + OBSERVATION_RANGE,

      top: hero.y - 921,
      bottom: hero.y + 751
    };

    const surfaces = surfaceQuery(
      game,
      bounds
    );

    const support = surfaceById(
      game,
      hero.supportId
    ) ?? (
      hero.grounded
        ? groundUnder(
          surfaces,
          hero.x,
          hero.y,
          9
        )
        : null
    );

    const supportBounds = surfaceBounds(
      support
    );

    const heroBounds = getHeroCollider(
      hero,
      hero.crouching
    );

    const standingBounds = getHeroCollider(
      hero,
      false
    );

    const crouchBounds = getHeroCollider(
      hero,
      true
    );

    const enemies = game.enemyDirector?.getActiveThreats?.(
      game
    ) ?? game.entities?.findByType?.('enemy') ?? [];

    const livingEnemies = enemies.filter(enemy =>
      isAlive(enemy) &&
      Math.abs(enemy.x - hero.x) <
        OBSERVATION_RANGE &&
      Math.abs(enemy.y - hero.y) < 781
    );

    const projectiles = (
      game.entities?.findByType?.('projectile') ??
      []
    ).filter(shot =>
      isAlive(shot) &&
      !shot.friendly &&
      Math.abs(shot.x - hero.x) < 1091 &&
      Math.abs(shot.y - hero.y) < 751
    );

    const hazards = (
      game.entities?.findByType?.('hazard') ??
      []
    ).filter(item =>
      item.active !== false &&
      !item.pendingRemoval &&
      item.damaging !== false &&
      Math.abs(item.x - hero.x) < 971
    );

    const bossController = bossOf(game);

    const boss = bossController?.entity ??
      game.bossEntity ??
      null;

    const bossTargets = bossController?.getTargets?.() ??
      [];

    const beams = (
      boss?.beams ?? []
    ).filter(beam =>
      beam.active !== false &&
      beam.visible !== false &&
      beam.enabled !== false
    );

    const route = game.terrain?.getRoute?.(
      zoneId
    ) ?? [];

    const routePoints = routeEntries(route);

    const platforms = surfaces.filter(
      surface => surface.moving
    );

    const cameraBounds = game.camera?.getVisibleBounds?.(
      0
    ) ?? {
      left: hero.x - 357,
      right: hero.x + 681,
      top: hero.y - 531,
      bottom: hero.y + 137
    };

    const observation = {
      game,
      intent,

      tick: game.tick ?? this.tick,
      time: game.time ?? this.time,

      zoneId,
      zone: game.zone,

      hero,
      actor: hero,

      x: hero.x,
      y: hero.y,

      vx: hero.vx,
      vy: hero.vy,

      direction,

      desiredX,
      desiredY,

      bounds,
      cameraBounds,

      heroBounds,
      standingBounds,
      crouchBounds,

      grounded: Boolean(hero.grounded),

      support,
      supportBounds,

      edgeDistance: supportBounds
        ? direction > 0
          ? supportBounds.right - hero.x
          : hero.x - supportBounds.left
        : Infinity,

      surfaces,
      platforms,

      route,
      routePoints,

      enemies: livingEnemies,
      projectiles,
      hazards,

      boss,
      bossController,
      bossTargets,
      beams,

      riding: hero.platformId != null ||
        Boolean(support?.moving),

      canJump: Boolean(
        (
          hero.grounded ||
          hero.coyoteTimer > 0
        ) &&
        hero.stunTimer <= 0 &&
        !hero.standingBlocked &&
        this._jumpCooldown <= 0
      ),

      inTower: zoneId === ZONE_IDS.TOWER,

      inArena: zoneId === ZONE_IDS.ARENA ||
        Boolean(
          boss &&
          boss.state !== 'hidden' &&
          !boss.defeated
        ),

      threats: [],

      currentPlan: null,
      target: null
    };

    return observation;
  }

  chooseRoute(observation) {
    if (!observation) return null;

    const {
      hero,
      intent,
      direction,
      surfaces,
      support,
      desiredX,
      desiredY
    } = observation;

    const suppliedRoute = intent.route ??
      intent.waypoints ??
      intent.landings;

    const route = suppliedRoute
      ? routeEntries(suppliedRoute)
      : observation.routePoints;

    const routeKey = [
      observation.zoneId,
      intent.routeId ?? '',
      intent.sceneId ?? '',
      suppliedRoute ? 'authored' : 'terrain'
    ].join(':');

    if (this._routeKey !== routeKey) {
      this._routeKey = routeKey;
      this._routeIndex = 0;
    }

    const points = [];

    for (const raw of values(route)) {
      let entry = raw;

      if (typeof raw === 'string') {
        entry = { surfaceId: raw };
      } else if (typeof raw === 'number') {
        entry = { x: raw };
      }

      if (!entry) continue;

      const surface = surfaceById(
        observation.game,
        entry.surfaceId ??
          entry.platformId ??
          entry.supportId
      );

      const b = surfaceBounds(surface);

      const x = entry.x ??
        entry.targetX ??
        entry.landingX ??
        b?.centerX;

      const y = entry.y ??
        entry.targetY ??
        entry.landingY ??
        b?.top;

      if (!Number.isFinite(x)) continue;

      points.push({
        ...entry,
        x,
        y,

        surface,

        surfaceId: entry.surfaceId ??
          surface?.id ??
          null
      });
    }

    while (this._routeIndex < points.length) {
      const point = points[this._routeIndex];

      const passed = (
        hero.x - point.x
      ) * direction > (
        point.tolerance ?? 21
      );

      const reached = (
        Math.abs(hero.x - point.x) < 19 &&
        (
          !Number.isFinite(point.y) ||
          hero.y <= point.y + 19
        )
      );

      if (!passed && !reached) break;

      this._routeIndex++;
    }

    const waypoint = points[this._routeIndex] ??
      null;

    let goalX = desiredX;

    if (!Number.isFinite(goalX)) {
      goalX = waypoint?.x ??
        hero.x + direction * 731;
    }

    const goalY = desiredY ??
      waypoint?.y ??
      hero.y;

    let best = null;
    let bestScore = -Infinity;

    const reachableRange = JUMP_RANGE * 1.31;

    for (const surface of surfaces) {
      if (
        !usableSurface(surface) ||
        surface.id === support?.id
      ) continue;

      const b = surfaceBounds(surface);

      const pointX = targetLandingX(
        surface,
        direction,
        waypoint?.surfaceId === surface.id
          ? waypoint.x
          : undefined
      );

      const dx = (pointX - hero.x) * direction;

      const nearest = direction > 0
        ? b.left - hero.x
        : hero.x - b.right;

      const rise = hero.y - b.top;

      if (
        dx < -37 ||
        nearest > reachableRange ||
        rise > JUMP_APEX + 13 ||
        rise < -391
      ) continue;

      const time = estimateJumpTime(rise);

      if (!Number.isFinite(time)) continue;

      const maxRange = P.runSpeed * time +
        Math.max(0, hero.vx * direction) * 0.037;

      if (nearest > maxRange + 23) continue;

      const verticalBenefit = observation.inTower
        ? clamp(rise / Math.max(1, JUMP_APEX), -1, 1) * 4.1
        : -Math.abs(rise) / 231;

      const goalBenefit = 1 -
        Math.min(
          1,
          Math.abs(goalX - pointX) / 713
        );

      const forwardBenefit = clamp(
        dx / Math.max(1, JUMP_RANGE),
        0,
        1
      );

      let score = verticalBenefit +
        goalBenefit +
        forwardBenefit * 0.79;

      score -= Math.abs(
        pointX - hero.x
      ) / 731;

      if (surface.moving) {
        score += intent.ridePlatform ||
          intent.platformId ||
          intentHas(intent, 'platform', 'lift', 'spires')
          ? 3.71
          : 0.13;
      }

      if (waypoint?.surfaceId === surface.id) {
        score += 7;
      }

      if (intent.surfaceId === surface.id) {
        score += 11;
      }

      if (intent.platformId === surface.platformId) {
        score += 9;
      }

      if (
        observation.inTower &&
        rise <= P.stepHeight
      ) {
        score -= 2.7;
      }

      if (b.width < 53) score -= 0.71;

      if (score > bestScore) {
        bestScore = score;

        best = {
          surface,

          id: surface.id,
          surfaceId: surface.id,

          x: pointX,
          y: b.top,

          bounds: b,

          rise,
          dx,
          nearest,

          time,

          moving: Boolean(surface.moving),

          score
        };
      }
    }

    let gap = false;
    let gapWidth = 0;

    const supportBounds = observation.supportBounds;

    if (
      supportBounds &&
      observation.edgeDistance < JUMP_RANGE + 73
    ) {
      const edge = direction > 0
        ? supportBounds.right
        : supportBounds.left;

      const next = groundUnder(
        surfaces,
        edge + direction * 13,
        hero.y - P.stepHeight - 3,
        3
      );

      const height = next
        ? surfacePoint(
          next,
          edge + direction * 13
        ).y
        : Infinity;

      gap = !next ||
        height - hero.y > 59;

      if (gap && best) {
        gapWidth = Math.max(
          0,
          best.nearest -
            observation.edgeDistance
        );
      }
    }

    return {
      direction,

      goalX,
      goalY,

      desiredX: goalX,
      desiredY: goalY,

      waypoint,
      waypointIndex: this._routeIndex,

      support,
      next: best,
      target: best,

      gap,
      gapWidth,

      edgeDistance: observation.edgeDistance,

      mustClimb: Boolean(
        best &&
        best.rise > P.stepHeight + 1
      ),

      stop: Boolean(
        intent.stop ||
        intent.holdPosition ||
        intent.stationary
      )
    };
  }

  evaluateJump(game, observation, target = null) {
    const hero = observation.hero;

    const destination = target ??
      observation.routePlan?.next;

    const direction = destination
      ? Math.sign(destination.x - hero.x) ||
        observation.direction
      : observation.direction;

    const rise = destination
      ? hero.y - destination.y
      : 0;

    const flightTime = estimateJumpTime(rise);

    if (
      !Number.isFinite(flightTime) ||
      rise > JUMP_APEX + 1
    ) {
      return {
        possible: false,
        safe: false,
        score: -Infinity,
        reason: 'above-apex'
      };
    }

    const distance = destination
      ? Math.abs(destination.x - hero.x)
      : P.runSpeed * flightTime;

    const requiredSpeed = distance /
      Math.max(STEP, flightTime);

    const maxRange = P.runSpeed * flightTime +
      Math.abs(hero.platformVelocityX ?? 0) *
        flightTime * 0.17;

    const width = destination?.bounds?.width ??
      destination?.surface?.width ??
      0;

    const possible = distance <=
      maxRange +
      width * 0.39 +
      23;

    let axis = direction *
      clamp(
        requiredSpeed / P.runSpeed,
        0.39,
        1
      );

    if (destination?.surface?.moving) {
      const projected = projectedPlatform(
        destination.surface,
        flightTime,
        game
      );

      const dx = projected.centerX - hero.x;

      axis = clamp(
        dx / Math.max(
          1,
          P.runSpeed * flightTime
        ),
        -1,
        1
      );
    }

    if (!possible) {
      return {
        possible: false,
        safe: false,
        score: -37,
        reason: 'out-of-range',
        time: flightTime,
        range: maxRange,
        axis
      };
    }

    const fullHold = Math.max(
      0.19,
      P.jumpSpeed / P.gravity + 0.039
    );

    const command = {
      moveX: axis,
      jump: true,
      jumpPressed: true,
      jumpHeld: true,
      jumpHold: fullHold
    };

    const prediction = game.physics?.predictLanding?.(
      hero,
      command,
      Math.min(
        1.57,
        flightTime + 0.37
      )
    );

    let score = 0;

    if (prediction?.landed) {
      score += 3;

      if (prediction.safe) score += 2;

      if (
        destination &&
        prediction.surfaceId === (
          destination.surfaceId ??
          destination.id
        )
      ) {
        score += 7;
      }

      if (destination) {
        score -= Math.abs(
          prediction.x - destination.x
        ) / 73;

        score -= Math.abs(
          prediction.y - destination.y
        ) / 97;
      }

      if (
        prediction.surfaceId === hero.supportId &&
        rise > P.stepHeight
      ) {
        score -= 5;
      }
    } else {
      score -= 1.7;
    }

    const landingX = prediction?.x ??
      hero.x + axis * P.runSpeed * flightTime;

    const landingY = prediction?.y ??
      destination?.y ??
      hero.y;

    const landingBounds = heroBoundsAt(
      hero,
      landingX,
      landingY,
      false
    );

    let hazardRisk = 0;

    for (const hazard of observation.hazards) {
      const age = (hazard.age ?? 0) +
        (prediction?.time ?? flightTime) -
        (hazard.delay ?? 0);

      if (
        age >= 0 &&
        overlapDome(
          hazard,
          age,
          landingBounds
        )
      ) {
        hazardRisk++;
        score -= 11;
      }
    }

    return {
      possible,
      safe: possible &&
        hazardRisk === 0 &&
        (
          prediction?.safe ||
          Boolean(destination?.surface) ||
          !observation.routePlan?.gap
        ),

      score,

      time: prediction?.time ?? flightTime,

      axis,

      hold: fullHold,

      destination,

      landingX,
      landingY,

      surfaceId: prediction?.surfaceId ??
        destination?.surfaceId ??
        null,

      prediction,

      hazardRisk,

      reason: hazardRisk
        ? 'unsafe-landing'
        : 'reachable'
    };
  }

  planTraversal(game, observation, route) {
    const hero = observation.hero;
    const intent = observation.intent;

    const direction = route.direction;

    const goalX = route.goalX;

    const explicitAxis = intent.moveX ??
      intent.axisX ??
      intent.horizontal;

    let axis = Number.isFinite(explicitAxis)
      ? clamp(explicitAxis, -1, 1)
      : direction;

    const desiredSpeed = intent.speed ??
      intent.runSpeed ??
      intent.targetSpeed;

    if (Number.isFinite(desiredSpeed)) {
      axis = direction * clamp(
        Math.abs(desiredSpeed) / P.runSpeed,
        0,
        1
      );
    }

    if (Number.isFinite(intent.speedScale)) {
      axis *= clamp(intent.speedScale, 0, 1);
    }

    if (Number.isFinite(intent.moveScale)) {
      axis *= clamp(intent.moveScale, 0, 1);
    }

    if (
      Number.isFinite(intentX(intent)) &&
      !intent.runThrough
    ) {
      const arrival = arrivalAxis(
        hero,
        goalX,
        P.runSpeed,
        intent.tolerance ??
          SAFETY.steeringDeadband
      );

      if (
        Math.abs(goalX - hero.x) < 91 ||
        route.stop ||
        intent.arrive ||
        intent.precise
      ) {
        axis = arrival;
      }
    }

    if (route.stop) {
      axis = Number.isFinite(intentX(intent))
        ? arrivalAxis(hero, goalX, P.runSpeed, 7)
        : 0;
    }

    if (intent.run === false && explicitAxis == null) {
      axis = 0;
    }

    const plan = {
      axis,

      jump: false,
      jumpHold: 0.39,

      crouch: Boolean(
        intent.crouch ||
        intent.duck ||
        intent.crouchWalk
      ),

      facing: intent.facing ??
        intent.faceDirection ??
        direction,

      reason: 'advance',

      targetX: goalX,

      landingTarget: null,

      priority: 1
    };

    if (!hero.grounded) {
      const landing = this._landingTarget;

      if (landing) {
        const surface = surfaceById(
          game,
          landing.surfaceId
        );

        let destinationX = landing.x;

        if (surface?.moving) {
          const remaining = Math.max(
            0,
            landing.flightTime -
              (this.time - landing.started)
          );

          destinationX = projectedPlatform(
            surface,
            remaining,
            game
          ).centerX;
        }

        const time = Math.max(
          0.11,
          landing.flightTime -
            (this.time - landing.started)
        );

        const dx = destinationX - hero.x;

        plan.axis = clamp(
          dx / (P.runSpeed * time),
          -1,
          1
        );

        if (
          Math.abs(dx) < 13 &&
          hero.vy > 0
        ) {
          plan.axis = 0;
        }

        plan.reason = 'air-correction';
      }

      plan.crouch = false;

      return plan;
    }

    const target = route.next;

    const speed = Math.max(
      147,
      Math.abs(hero.vx),
      P.runSpeed * Math.abs(axis)
    );

    const edgeLead = clamp(
      speed * 0.19 +
        SAFETY.edgeInset,
      33,
      97
    );

    const forwardWall = direction > 0
      ? hero.wallRight
      : hero.wallLeft;

    const approachingStep = target &&
      target.rise > P.stepHeight &&
      target.nearest <=
        speed * 0.31 +
        hero.colliderWidth * 0.5 +
        19;

    const crossingGap = route.gap &&
      route.edgeDistance <= edgeLead;

    const jumpMarker = this._jumpMarker(
      intent,
      observation
    );

    const requestedJump = Boolean(
      jumpMarker ||
      intent.jumpPressed ||
      intent.forceJump
    );

    if (
      observation.canJump &&
      (
        requestedJump ||
        crossingGap ||
        approachingStep ||
        forwardWall
      )
    ) {
      const destination = approachingStep ||
        crossingGap ||
        forwardWall
        ? target
        : null;

      const jump = this.evaluateJump(
        game,
        observation,
        destination
      );

      if (
        requestedJump ||
        forwardWall ||
        jump.possible &&
          (jump.safe || crossingGap || approachingStep)
      ) {
        plan.jump = true;
        plan.crouch = false;

        plan.jumpHold = intent.jumpHold ??
          intent.holdJumpFor ??
          jump.hold ??
          0.41;

        if (destination) {
          plan.axis = jump.axis ??
            direction;

          plan.landingTarget = {
            surfaceId: destination.surfaceId,
            x: destination.x,
            y: destination.y,
            flightTime: jump.time ??
              JUMP_TIME,
            started: this.time
          };
        }

        plan.reason = requestedJump
          ? 'authored-jump'
          : crossingGap
            ? 'clear-gap'
            : 'clear-step';

        plan.priority = 7;
      }
    }

    if (
      route.gap &&
      route.edgeDistance < 27 &&
      !target &&
      !plan.jump &&
      !intent.allowDrop
    ) {
      plan.axis = -direction * 0.21;
      plan.reason = 'wait-for-landing';
      plan.priority = 5;
    }

    if (
      this._stuckTime > 0.29 &&
      observation.canJump &&
      Math.abs(axis) > 0.39 &&
      !route.stop
    ) {
      plan.jump = true;

      plan.jumpHold = 0.43;
      plan.axis = direction;

      plan.reason = 'step-recovery';
      plan.priority = 8;

      this._stuckTime = 0;
      this._recoveryTime = 0.39;

      this.stats.recoveries++;
    }

    return plan;
  }

  _jumpMarker(intent, observation) {
    const hero = observation.hero;

    const markers = intent.jumpMarkers ??
      intent.jumpAt ??
      intent.jumps ??
      intent.jumpX ??
      (
        typeof intent.jump === 'number'
          ? intent.jump
          : null
      );

    if (intent.jump === true) {
      const key = [
        'jump',
        intent.sceneId ??
          intent.id ??
          this._lastIntentName,
        intent.jumpId ?? ''
      ].join(':');

      if (
        !this._markerMemory.has(key) &&
        observation.canJump
      ) {
        this._markerMemory.add(key);
        return true;
      }
    }

    if (markers == null) return false;

    const entries = Array.isArray(markers)
      ? markers
      : [markers];

    for (let i = 0; i < entries.length; i++) {
      const raw = entries[i];

      const item = typeof raw === 'number'
        ? { x: raw }
        : raw;

      if (!item) continue;

      const x = item.x ?? item.atX;

      const time = item.time ??
        item.at ??
        item.localTime;

      const key = [
        intent.sceneId ?? intent.id ?? '',
        item.id ?? i,
        x ?? '',
        time ?? ''
      ].join(':');

      if (this._markerMemory.has(key)) continue;

      const localTime = intent.localTime ??
        intent.sceneTime ??
        this.time;

      const reachedX = Number.isFinite(x) &&
        (
          hero.x - x
        ) * observation.direction >= -7 &&
        Math.abs(hero.x - x) < (
          item.window ?? 97
        );

      const reachedTime = Number.isFinite(time) &&
        localTime >= time &&
        localTime < time + (
          item.windowTime ?? 0.43
        );

      if (
        observation.canJump &&
        (reachedX || reachedTime)
      ) {
        this._markerMemory.add(key);
        return true;
      }
    }

    return false;
  }

  planPlatformRide(game, observation) {
    const hero = observation.hero;
    const intent = observation.intent;

    const id = intent.platformId ??
      intent.liftId ??
      intent.pathId ??
      intent.platform?.id;

    const platforms = observation.platforms;

    let selected = null;

    if (id != null) {
      selected = platforms.find(surface =>
        surface.id === id ||
        surface.platformId === id ||
        surface.pathId === id
      );

      if (!selected) {
        const platform = game.setpieces?.getPlatform?.(
          id
        );

        selected = platform?.surface ??
          surfaceById(game, id);
      }
    }

    if (!selected && observation.riding) {
      selected = observation.support;
    }

    if (!selected) {
      let best = Infinity;

      for (const platform of platforms) {
        const b = surfaceBounds(platform);

        const dx = b.centerX - hero.x;
        const dy = b.top - hero.y;

        if (
          dx * observation.direction < -117 ||
          dy < -JUMP_APEX - 31 ||
          dy > 317
        ) continue;

        const distance = Math.abs(dx) +
          Math.abs(dy) * 0.73;

        if (distance < best) {
          best = distance;
          selected = platform;
        }
      }
    }

    if (!selected) return null;

    const b = surfaceBounds(selected);

    const riding = Boolean(
      hero.grounded &&
      (
        hero.supportId === selected.id ||
        (
          hero.platformId != null &&
          (
            hero.platformId === selected.platformId ||
            hero.platformId === selected.id ||
            hero.platformId === selected.pathId
          )
        )
      )
    );

    const direction = observation.direction;

    if (riding) {
      const preferredX = b.centerX +
        direction *
        Math.min(
          17,
          b.width * 0.13
        );

      const exitTime = intent.rideDuration ??
        intent.minimumRideTime ??
        1.19;

      const wantsExit = Boolean(
        intent.exitPlatform ||
        intent.disembark ||
        intent.jumpOff ||
        (
          this._rideTime >= exitTime &&
          !intent.holdPlatform &&
          !intent.stayOnPlatform
        )
      );

      let exit = null;
      let exitScore = -Infinity;

      for (const surface of observation.surfaces) {
        if (
          surface.id === selected.id ||
          surface.moving ||
          !usableSurface(surface)
        ) continue;

        const bounds = surfaceBounds(surface);

        const x = targetLandingX(
          surface,
          direction
        );

        const dx = (x - hero.x) * direction;
        const rise = hero.y - bounds.top;

        if (
          dx < 39 ||
          dx > JUMP_RANGE + 59 ||
          rise > JUMP_APEX - 9 ||
          rise < -231
        ) continue;

        const flight = estimateJumpTime(rise);

        const nearest = direction > 0
          ? bounds.left - hero.x
          : hero.x - bounds.right;

        if (
          !Number.isFinite(flight) ||
          nearest > P.runSpeed * flight - 7
        ) continue;

        let score = 3 -
          Math.abs(rise) / 153 -
          Math.abs(dx - 173) / 173;

        if (
          intent.exitSurfaceId === surface.id
        ) score += 17;

        if (
          Number.isFinite(intent.exitX)
        ) {
          score -= Math.abs(
            x - intent.exitX
          ) / 91;
        }

        if (score > exitScore) {
          exitScore = score;

          exit = {
            x,
            y: bounds.top,
            surface,
            surfaceId: surface.id,
            bounds,
            rise,
            nearest
          };
        }
      }

      if (
        wantsExit &&
        exit &&
        observation.canJump
      ) {
        const evaluation = this.evaluateJump(
          game,
          observation,
          exit
        );

        if (
          evaluation.possible &&
          evaluation.hazardRisk === 0
        ) {
          return {
            axis: evaluation.axis ??
              direction,

            jump: true,
            jumpHold: evaluation.hold ?? 0.43,

            crouch: false,

            facing: direction,

            priority: 9,
            reason: 'leave-lift',

            landingTarget: {
              x: exit.x,
              y: exit.y,

              surfaceId: exit.surfaceId,

              flightTime: evaluation.time ??
                JUMP_TIME,

              started: this.time
            }
          };
        }
      }

      return {
        axis: arrivalAxis(
          hero,
          preferredX,
          P.runSpeed,
          6
        ),

        jump: false,
        jumpHold: 0,

        crouch: Boolean(intent.crouch),

        facing: intent.facing ?? 1,

        priority: 8,
        reason: 'ride-lift',

        platformId: selected.platformId ??
          selected.id,

        targetX: preferredX
      };
    }

    if (!hero.grounded) {
      if (
        this._landingTarget?.surfaceId !==
          selected.id
      ) return null;

      const remaining = Math.max(
        0.09,
        this._landingTarget.flightTime -
          (this.time - this._landingTarget.started)
      );

      const projected = projectedPlatform(
        selected,
        remaining,
        game
      );

      const dx = projected.centerX - hero.x;

      return {
        axis: clamp(
          dx / (
            P.runSpeed * remaining
          ),
          -1,
          1
        ),

        jump: false,
        crouch: false,
        facing: direction,

        priority: 9,
        reason: 'intercept-lift',

        targetX: projected.centerX
      };
    }

    let best = null;

    for (let i = 0; i <= 9; i++) {
      const wait = i * 0.079;

      const approximate = projectedPlatform(
        selected,
        wait + JUMP_TIME,
        game
      );

      const rise = hero.y - approximate.top;

      const flight = estimateJumpTime(rise);

      if (
        !Number.isFinite(flight) ||
        rise > JUMP_APEX - 7
      ) continue;

      const projected = projectedPlatform(
        selected,
        wait + flight,
        game
      );

      const dx = projected.centerX -
        (hero.x + hero.vx * wait * 0.37);

      const maxDistance = P.runSpeed * flight;

      const reachable = Math.abs(dx) <=
        maxDistance +
        projected.width * 0.31;

      if (!reachable) continue;

      const score = 5 -
        wait * 1.31 -
        Math.abs(dx) /
          Math.max(1, maxDistance) -
        Math.abs(rise) / 291;

      if (!best || score > best.score) {
        best = {
          wait,
          flight,
          projected,
          dx,
          score
        };
      }
    }

    if (
      best &&
      best.wait <= 0.091 &&
      observation.canJump
    ) {
      const axis = clamp(
        best.dx /
          (
            P.runSpeed *
            Math.max(0.1, best.flight)
          ),
        -1,
        1
      );

      return {
        axis,

        jump: true,
        jumpHold: 0.43,

        crouch: false,
        facing: direction,

        priority: 10,

        reason: 'board-lift',

        landingTarget: {
          surfaceId: selected.id,

          x: best.projected.centerX,
          y: best.projected.top,

          flightTime: best.flight,
          started: this.time
        }
      };
    }

    const support = observation.supportBounds;

    const waitingX = support
      ? direction > 0
        ? support.right -
          Math.min(
            39,
            support.width * 0.21
          )
        : support.left +
          Math.min(
            39,
            support.width * 0.21
          )
      : b.centerX -
        direction * 171;

    return {
      axis: arrivalAxis(
        hero,
        waitingX,
        P.runSpeed,
        9
      ),

      jump: false,
      jumpHold: 0.41,

      crouch: Boolean(intent.crouch),

      facing: direction,

      priority: 6,

      reason: 'approach-lift',

      targetX: waitingX
    };
  }

  planTowerAscent(game, observation) {
    const hero = observation.hero;
    const intent = observation.intent;

    if (!hero.grounded) {
      if (!this._landingTarget) return null;

      const target = this._landingTarget;

      const remaining = Math.max(
        0.087,
        target.flightTime -
          (this.time - target.started)
      );

      const dx = target.x - hero.x;

      let axis = clamp(
        dx /
          (P.runSpeed * remaining),
        -1,
        1
      );

      if (
        Math.abs(dx) < 9 &&
        hero.vy > 0
      ) {
        axis = 0;
      }

      return {
        axis,

        jump: false,
        crouch: false,

        facing: Math.sign(dx) ||
          observation.direction,

        priority: 9,
        reason: 'tower-air-correction',

        targetX: target.x
      };
    }

    const direction = observation.direction;

    const specifiedId = intent.stepId ??
      intent.landingId ??
      intent.surfaceId ??
      intent.nextSurfaceId;

    const candidates = [];

    for (const surface of observation.surfaces) {
      if (
        !usableSurface(surface) ||
        surface.id === hero.supportId
      ) continue;

      const b = surfaceBounds(surface);

      const rise = hero.y - b.top;

      if (
        rise <= P.stepHeight + 1 ||
        rise >= JUMP_APEX - 3
      ) continue;

      const x = targetLandingX(
        surface,
        direction
      );

      const dx = (x - hero.x) * direction;

      const nearest = direction > 0
        ? b.left - hero.x
        : hero.x - b.right;

      if (
        dx < -37 ||
        nearest > JUMP_RANGE + 97
      ) continue;

      const flight = estimateJumpTime(rise);

      if (!Number.isFinite(flight)) continue;

      const expectedRange = P.runSpeed * flight;

      const requiredApproach = Math.max(
        0,
        nearest -
          expectedRange * 0.73
      );

      const stepName = normalizeName(
        `${surface.kind ?? ''} ${surface.id ?? ''}`
      );

      const step = stepName.includes('step') ||
        stepName.includes('stair') ||
        stepName.includes('tower') ||
        stepName.includes('terrace');

      let score = 5.1;

      score -= requiredApproach / 61;

      score -= Math.abs(dx - 149) / 131;
      score -= Math.abs(rise - 83) / 157;

      if (step) score += 2.7;

      if (surface.moving) score -= 0.57;

      if (surface.id === specifiedId) score += 17;

      if (
        observation.routePlan?.waypoint?.surfaceId ===
          surface.id
      ) score += 7;

      if (b.width > 109) score += 0.49;

      if (nearest < -47 && !surface.oneWay) {
        score -= 7;
      }

      if (
        Number.isFinite(intentY(intent)) &&
        b.top < intentY(intent) - 91
      ) score -= 3;

      candidates.push({
        id: surface.id,
        surfaceId: surface.id,

        surface,
        bounds: b,

        x,
        y: b.top,

        rise,
        dx,
        nearest,

        flight,
        expectedRange,

        requiredApproach,

        score
      });
    }

    candidates.sort((a, b) =>
      b.score - a.score ||
      a.dx - b.dx ||
      a.rise - b.rise
    );

    const destination = candidates[0];

    if (!destination) {
      return null;
    }

    const requiredDistance = Math.min(
      destination.expectedRange * 0.79,
      213
    );

    const travelDistance = Math.abs(
      destination.x - hero.x
    );

    const closeToFace =
      destination.nearest <=
        hero.colliderWidth * 0.5 + 69;

    const ready = travelDistance <=
      requiredDistance +
      destination.bounds.width * 0.23;

    const wall = hero.wallLeft || hero.wallRight;

    if (
      observation.canJump &&
      (
        ready ||
        closeToFace ||
        wall ||
        this._stuckTime > 0.19
      )
    ) {
      const evaluation = this.evaluateJump(
        game,
        observation,
        destination
      );

      let axis = evaluation.axis ??
        direction;

      const desiredSpeed = travelDistance /
        Math.max(0.1, destination.flight);

      if (
        travelDistance <
          destination.expectedRange * 0.57
      ) {
        axis = direction * clamp(
          desiredSpeed / P.runSpeed,
          0.37,
          0.91
        );
      }

      if (
        evaluation.possible ||
        closeToFace ||
        wall
      ) {
        return {
          axis,

          jump: true,
          jumpHold: 0.43,

          crouch: false,

          facing: direction,

          priority: 11,

          reason: 'tower-step',

          landingTarget: {
            x: destination.x,
            y: destination.y,

            surfaceId: destination.surfaceId,

            flightTime: destination.flight,
            started: this.time
          }
        };
      }
    }

    const approachX = destination.x -
      direction *
      Math.min(
        requiredDistance,
        destination.expectedRange * 0.71
      );

    return {
      axis: Math.abs(
        approachX - hero.x
      ) > 19
        ? arrivalAxis(
          hero,
          approachX,
          P.runSpeed,
          7
        )
        : direction,

      jump: false,
      jumpHold: 0.43,

      crouch: false,

      facing: direction,

      priority: 5,
      reason: 'tower-approach',

      targetX: approachX
    };
  }

  predictThreats(game, observation) {
    const hero = observation.hero;

    const threats = [];

    const horizon = observation.inArena
      ? 1.31
      : 1.09;

    for (const shot of observation.projectiles) {
      const time = estimateThreatTime(
        shot,
        hero,
        horizon
      );

      const velocity = Math.hypot(
        shot.vx,
        shot.vy
      );

      const closing = (
        shot.x - hero.x
      ) * (
        shot.vx - hero.vx
      ) + (
        shot.y - observation.heroBounds.centerY
      ) * (
        shot.vy - hero.vy
      ) < 0;

      if (!Number.isFinite(time) && !closing) {
        continue;
      }

      const hitTime = Number.isFinite(time)
        ? time
        : Math.min(
          horizon,
          Math.abs(shot.x - hero.x) /
            Math.max(1, velocity)
        );

      const px = shot.x +
        shot.vx * hitTime;

      const py = shot.y +
        shot.vy * hitTime +
        0.5 * (shot.gravity ?? 0) *
          hitTime * hitTime;

      const actorX = hero.x +
        hero.vx * hitTime;

      const standing = heroBoundsAt(
        hero,
        actorX,
        hero.y,
        false
      );

      const crouching = heroBoundsAt(
        hero,
        actorX,
        hero.y,
        true
      );

      const radius = shot.radius ?? 6;

      const standingHit = pointToBoxDistance(
        px,
        py,
        standing
      ) <= radius + SAFETY.projectileMargin;

      const crouchingHit = pointToBoxDistance(
        px,
        py,
        crouching
      ) <= radius + SAFETY.crouchMargin;

      if (
        !standingHit &&
        !Number.isFinite(time)
      ) continue;

      threats.push({
        id: shot.id,

        kind: 'projectile',
        source: shot,

        x: shot.x,
        y: shot.y,

        vx: shot.vx,
        vy: shot.vy,

        time: hitTime,
        timeToImpact: hitTime,

        impactX: px,
        impactY: py,

        damage: shot.damage ?? 1,

        danger: (
          standingHit ? 1 : 0.57
        ) * (
          1 - saturate(hitTime / horizon) * 0.61
        ),

        canDuck: standingHit &&
          !crouchingHit &&
          py < crouching.top,

        canJump: hitTime > 0.071,

        low: py > hero.y -
          hero.crouchHeight * 0.63,

        high: py < crouching.top,

        radius
      });
    }

    for (const hazard of observation.hazards) {
      const radius = hazard.maxRadius ??
        hazard.radius ??
        71;

      const delay = hazard.triggered
        ? 0
        : hazard.delay ?? 0;

      const damageStart = delay +
        Math.max(
          0,
          (hazard.damageStart ?? 0.071) -
            (hazard.age ?? 0)
        );

      const damageEnd = delay +
        Math.max(
          0,
          (
            hazard.damageEnd ??
            hazard.duration * 0.73
          ) - (hazard.age ?? 0)
        );

      if (damageEnd <= 0) continue;

      const direction = observation.direction;

      const dx = (
        hazard.x - hero.x
      ) * direction;

      const horizontalSpeed = Math.max(
        73,
        Math.abs(hero.vx),
        Math.abs(
          observation.currentPlan?.axis ?? 1
        ) * P.runSpeed
      );

      const enter = Math.max(
        0,
        (
          dx -
          radius -
          observation.heroBounds.width * 0.5
        ) / horizontalSpeed
      );

      const leave = Math.max(
        0,
        (
          dx +
          radius +
          observation.heroBounds.width * 0.5
        ) / horizontalSpeed
      );

      if (
        dx < -radius - 61 ||
        enter > horizon ||
        enter > damageEnd ||
        leave < damageStart
      ) continue;

      const time = Math.max(
        damageStart,
        enter
      );

      threats.push({
        id: hazard.id,

        kind: 'eruption',
        source: hazard,

        x: hazard.x,
        y: hazard.y,

        radius,

        time,
        timeToImpact: time,

        enter,
        leave,

        damageStart,
        damageEnd,

        damage: hazard.damage ?? 1,

        danger: 1.31 -
          saturate(time / horizon) * 0.57,

        canDuck: false,
        canJump: true,

        low: true,
        high: false
      });
    }

    for (const enemy of observation.enemies) {
      if (!isEnemyExposed(enemy)) continue;

      const intent = getEnemyIntent(enemy);

      const dx = enemy.x - hero.x;

      const relativeSpeed = Math.max(
        1,
        Math.abs(
          (hero.vx ?? 0) -
          (enemy.vx ?? 0)
        )
      );

      const edges = (
        hero.colliderWidth +
        enemy.colliderWidth
      ) * 0.5;

      const horizontalTime = Math.max(
        0,
        (Math.abs(dx) - edges) / relativeSpeed
      );

      const dive = intent.diving ||
        (
          intent.telegraph &&
          intent.intent === 'dive'
        );

      if (dive) {
        let nearest = Infinity;
        let contactTime = Infinity;
        let closest = null;

        for (let t = 0; t <= horizon; t += 0.057) {
          const predicted = predictEnemyPosition(
            enemy,
            t
          );

          if (!predicted) continue;

          const actorX = hero.x + hero.vx * t;

          const bounds = heroBoundsAt(
            hero,
            actorX,
            hero.y,
            false
          );

          const distance = pointToBoxDistance(
            predicted.x,
            predicted.y,
            bounds
          );

          if (distance < nearest) {
            nearest = distance;
            contactTime = t;
            closest = predicted;
          }
        }

        if (
          nearest < (
            enemy.colliderWidth ?? 71
          ) * 0.67 + 21 ||
          intent.telegraph &&
            Math.abs(dx) < 417
        ) {
          threats.push({
            id: enemy.id,

            kind: 'drone',
            source: enemy,

            x: enemy.x,
            y: enemy.y,

            time: contactTime,
            timeToImpact: contactTime,

            impactX: closest?.x ?? enemy.x,
            impactY: closest?.y ?? enemy.y,

            damage: enemy.contactDamage ?? 1,

            danger: 0.97,

            canDuck: Boolean(
              closest &&
              closest.y <
                hero.y - hero.crouchHeight - 17
            ),

            canJump: true,

            diving: true,
            intent
          });
        }
      } else if (
        !enemy.sentry &&
        !enemy.flying &&
        horizontalTime < 0.79 &&
        (
          dx * (
            hero.vx - enemy.vx
          ) > 0 ||
          Math.abs(dx) < edges + 37
        ) &&
        Math.abs(enemy.y - hero.y) < 109
      ) {
        const shotsNeeded = Math.ceil(
          enemy.health /
          Math.max(1, SHOT.damage ?? 1)
        );

        const defeatTime =
          Math.max(
            0,
            hero.fireCooldown ?? 0
          ) +
          Math.max(0, shotsNeeded - 1) *
            H.fireInterval +
          Math.max(
            0,
            Math.abs(dx) - 77
          ) / (SHOT.speed ?? 1110);

        if (
          defeatTime >= horizontalTime - 0.091 ||
          enemy.pod
        ) {
          threats.push({
            id: enemy.id,

            kind: enemy.pod
              ? 'pod'
              : 'machine',

            source: enemy,

            x: enemy.x,
            y: enemy.y,

            time: horizontalTime,
            timeToImpact: horizontalTime,

            damage: enemy.contactDamage ?? 1,

            danger: enemy.pod ? 0.97 : 0.81,

            canDuck: false,
            canJump: true,

            low: true,

            intent
          });
        }
      }

      if (
        intent.telegraph &&
        intent.intent === 'fire' &&
        intent.timeToAttack < 0.47 &&
        Math.abs(dx) < 619
      ) {
        const high = intent.targetY <
          observation.crouchBounds.top - 3;

        if (high) {
          threats.push({
            id: `${enemy.id}:windup`,

            kind: 'telegraph',
            source: enemy,

            x: enemy.x,
            y: intent.origin.y,

            time: intent.timeToAttack +
              Math.abs(dx) /
              (
                PROJECTILES[
                  enemy.projectileType
                ]?.speed ?? 429
              ),

            damage: 1,

            danger: 0.39,

            high: true,

            canDuck: true,
            canJump: false,

            intent
          });
        }
      }
    }

    for (const beam of observation.beams) {
      const pattern = observation.boss?.pattern ??
        observation.bossController?.pattern;

      const remaining = beam.damaging
        ? 0
        : Math.max(
          0,
          (pattern?.telegraph ?? 0.57) +
          (beam.delay ?? 0) -
          (pattern?.time ?? 0)
        );

      const standing = predictBeamContact(
        beam,
        observation.standingBounds
      );

      const crouching = predictBeamContact(
        beam,
        observation.crouchBounds
      );

      const column = beam.kind === 'column' ||
        beam.type === 'column';

      const distance = column
        ? Math.abs(
          (beam.start?.x ?? beam.x) - hero.x
        )
        : 0;

      if (
        !standing &&
        !column &&
        !beam.damaging &&
        remaining > 0.39
      ) continue;

      if (column && distance > 231) continue;

      if (
        !standing &&
        !column &&
        beam.damaging
      ) continue;

      threats.push({
        id: beam.id,

        kind: column ? 'column' : 'beam',
        source: beam,

        x: beam.start?.x ?? beam.x,
        y: beam.start?.y ?? beam.y,

        time: remaining,
        timeToImpact: remaining,

        distance,

        damage: beam.damage ?? 1,

        danger: column
          ? 1.43 - saturate(distance / 231)
          : 1.31,

        canDuck: Boolean(
          standing && !crouching
        ),

        canJump: !column,

        high: Boolean(
          standing && !crouching
        ),

        low: Boolean(crouching),

        warning: Boolean(beam.warning),

        pattern
      });
    }

    threats.sort((a, b) =>
      a.time - b.time ||
      b.danger - a.danger ||
      String(a.id).localeCompare(String(b.id))
    );

    return threats;
  }

  chooseTarget(game, observation, intent = {}) {
    const hero = observation.hero;

    const forced = intent.targetId ??
      intent.enemyId ??
      intent.componentId ??
      intent.aimTargetId;

    const targets = [
      ...observation.enemies.filter(
        isEnemyExposed
      ),
      ...observation.bossTargets
    ];

    if (!targets.length) return null;

    const requestedType = normalizeName(
      intent.targetType ??
      intent.preferEnemy ??
      intent.preferredTarget ??
      intent.enemyType
    );

    let best = null;
    let bestScore = -Infinity;

    for (const target of targets) {
      if (
        !isAlive(target) ||
        target.hidden ||
        target.visible === false ||
        target.collidable === false ||
        target.vulnerable === false
      ) continue;

      const point = targetPoint(target);

      if (!point) continue;

      const dx = point.x - hero.x;

      const dy = point.y -
        (
          hero.y -
          (hero.crouching ? 93 : 132) *
            (hero.visualScale ?? 1)
        );

      const distance = Math.hypot(dx, dy);

      const bossTarget =
        target.category === 'bossComponent';

      const forcedTarget = forced != null &&
        (
          target.id === forced ||
          target.componentId === forced ||
          target.spawnId === forced
        );

      if (
        distance > (intent.aimRange ?? H.aimRange) &&
        !forcedTarget
      ) continue;

      const forward = dx *
        observation.direction;

      const angle = Math.atan2(
        dy,
        Math.max(1, Math.abs(dx) - 27)
      );

      if (
        angle < -H.aimUp - 0.17 &&
        !forcedTarget
      ) continue;

      if (
        angle > H.aimDown + 0.17 &&
        distance > 111 &&
        !forcedTarget
      ) continue;

      if (
        !bossTarget &&
        !forcedTarget &&
        (
          point.x <
            observation.cameraBounds.left - 97 ||
          point.x >
            observation.cameraBounds.right + 117 ||
          point.y <
            observation.cameraBounds.top - 107 ||
          point.y >
            observation.cameraBounds.bottom + 117
        )
      ) continue;

      let score = 5.1 -
        distance / 191 -
        Math.abs(angle) * 0.53;

      if (forward < -37) {
        score -= Math.abs(forward) < 171
          ? 0.91
          : 3.71;
      }

      if (Math.abs(dx) < 173) score += 1.13;

      if (target.flying) score += 0.41;
      if (target.sentry) score += 0.67;

      if (target.charging) score += 1.79;
      if (target.state === 'dive') score += 3.11;

      if (target.health <= (SHOT.damage ?? 1)) {
        score += 0.57;
      }

      if (target.id === this._lastTargetId) {
        score += this._targetLock > 0
          ? 1.37
          : 0.37;
      }

      if (
        requestedType &&
        normalizeName(
          target.enemyType ??
          target.kind ??
          target.componentId
        ).includes(requestedType)
      ) {
        score += 4.7;
      }

      if (bossTarget) {
        score += 3.1 +
          (target.priority ?? 0);

        if (target.isHeart || target.isCore) {
          score += 31;
        }

        if (target.isEye) score += 1.7;

        if (
          !target.isHeart &&
          !target.isCore
        ) {
          score += 1.1 *
            (
              1 - target.health /
                Math.max(1, target.maxHealth)
            );
        }
      }

      const threat = observation.threats.find(
        item => item.source === target
      );

      if (threat) {
        score += threat.danger *
          (
            1.7 -
            saturate(threat.time)
          );
      }

      if (forcedTarget) score += 101;

      if (score > bestScore) {
        bestScore = score;
        best = target;
      }
    }

    if (!best) {
      best = chooseAimTarget(
        hero,
        targets,
        {
          up: intent.aimUp,
          targetId: forced
        },
        game.camera
      );
    }

    if (best && best.id !== this._lastTargetId) {
      this.stats.targets++;

      this._lastTargetId = best.id;
      this._targetLock = SAFETY.targetLock;
    }

    return best;
  }

  _candidateTrace(candidate, observation) {
    const hero = observation.hero;

    const dt = 1 / 30;

    const horizon = candidate.horizon ??
      ACTION_HORIZON;

    const trace = [];

    let x = hero.x;
    let y = hero.y;

    let vx = hero.vx ?? 0;
    let vy = hero.vy ?? 0;

    let grounded = hero.grounded;

    let support = observation.support;

    const direction = candidate.axis ??
      candidate.moveX ??
      0;

    const jump = Boolean(
      candidate.jump &&
      observation.canJump
    );

    const jumpHold = candidate.jumpHold ?? 0.43;

    if (jump) {
      vy = -P.jumpSpeed;

      if (hero.platformVelocityY < 0) {
        vy += hero.platformVelocityY *
          H.platformInheritance;
      }

      vx += clamp(
        (hero.platformVelocityX ?? 0) *
          H.platformInheritance,
        -117,
        117
      );

      grounded = false;
      support = null;
    }

    let cut = false;

    let t = 0;

    while (t < horizon - 0.00001) {
      const step = Math.min(dt, horizon - t);

      const crouching = candidate.crouch &&
        grounded;

      const speed = crouching
        ? P.crouchSpeed
        : P.runSpeed;

      const acceleration = grounded
        ? Math.abs(direction) > 0.01
          ? P.acceleration
          : P.deceleration
        : Math.abs(direction) > 0.01
          ? P.airAcceleration
          : H.airDeceleration;

      vx = approach(
        vx,
        direction * speed,
        acceleration * step
      );

      if (
        jump &&
        !cut &&
        t >= jumpHold &&
        vy < -35
      ) {
        vy *= P.jumpCut;
        cut = true;
      }

      const oldY = y;

      x += vx * step;

      if (grounded && support) {
        const b = support.moving
          ? projectedPlatform(
            support,
            t + step,
            observation.game
          )
          : surfaceBounds(support);

        if (support.moving) {
          const previous = projectedPlatform(
            support,
            t,
            observation.game
          );

          x += b.centerX - previous.centerX;
        }

        if (
          x >= b.left - 13 &&
          x <= b.right + 13
        ) {
          y = b.top +
            (support.slope ?? 0) *
              (x - b.left);

          vy = 0;
        } else {
          const next = groundUnder(
            observation.surfaces,
            x,
            y - P.stepHeight,
            3
          );

          if (next) {
            const nextY = surfacePoint(
              next,
              x
            ).y;

            if (
              Math.abs(nextY - y) <=
                P.stepHeight + P.groundSnap
            ) {
              support = next;
              y = nextY;
            } else {
              grounded = false;
              support = null;
            }
          } else {
            grounded = false;
            support = null;
          }
        }
      }

      if (!grounded) {
        vy = Math.min(
          P.terminalVelocity,
          vy + P.gravity * step *
            (
              vy > 0
                ? HERO.fallGravityMultiplier ?? 1
                : 1
            )
        );

        y += vy * step;

        if (vy >= 0) {
          let floor = Infinity;
          let landing = null;

          for (const surface of observation.surfaces) {
            const b = surface.moving
              ? projectedPlatform(
                surface,
                t + step,
                observation.game
              )
              : surfaceBounds(surface);

            if (
              x < b.left - 13 ||
              x > b.right + 13
            ) continue;

            const top = b.top +
              (surface.slope ?? 0) *
              (x - b.left);

            if (
              oldY <= top + 3 &&
              y >= top &&
              top < floor
            ) {
              floor = top;
              landing = surface;
            }
          }

          if (landing) {
            y = floor;
            vy = 0;

            grounded = true;
            support = landing;
          }
        }
      }

      t += step;

      trace.push({
        t,
        x,
        y,
        vx,
        vy,
        grounded,

        supportId: support?.id ?? null,

        bounds: heroBoundsAt(
          hero,
          x,
          y,
          crouching
        )
      });
    }

    return trace;
  }

  scoreCandidate(candidate, observation) {
    const trace = candidate.trace ??
      this._candidateTrace(
        candidate,
        observation
      );

    const hero = observation.hero;
    const intent = observation.intent;

    if (!trace.length) return -Infinity;

    const last = trace[trace.length - 1];

    const direction = observation.direction;

    const progress = (
      last.x - hero.x
    ) * direction;

    const goal = observation.routePlan?.goalX;

    let score = 0;

    if (
      Number.isFinite(goal) &&
      (
        intent.stop ||
        intent.holdPosition ||
        observation.inArena
      )
    ) {
      score -= Math.abs(
        last.x - goal
      ) / 91;
    } else {
      score += progress / 137;
    }

    if (candidate.jump) score -= 0.39;
    if (candidate.crouch) score -= 0.17;

    if (
      Math.sign(candidate.axis) !==
        Math.sign(
          observation.currentPlan?.axis ?? 1
        )
    ) score -= 0.37;

    const dangerIds = new Set();

    let damageCost = 0;
    let nearCost = 0;

    let worstDrop = 0;

    for (const sample of trace) {
      const t = sample.t;
      const bounds = sample.bounds;

      worstDrop = Math.max(
        worstDrop,
        sample.y - hero.y
      );

      if (t < hero.invulnerability) continue;

      for (const threat of observation.threats) {
        if (dangerIds.has(threat.id)) continue;

        const source = threat.source;

        let hit = false;
        let distance = Infinity;

        switch (threat.kind) {
          case 'projectile': {
            if (
              t >
              (source.life ?? source.lifetime ?? 3)
            ) break;

            const px = source.x +
              source.vx * t;

            const py = source.y +
              source.vy * t +
              0.5 * (source.gravity ?? 0) *
                t * t;

            distance = pointToBoxDistance(
              px,
              py,
              bounds
            );

            hit = distance <
              (source.radius ?? 6) + 5;

            break;
          }

          case 'eruption': {
            const age = (source.age ?? 0) +
              t -
              (
                source.triggered
                  ? 0
                  : source.delay ?? 0
              );

            if (age >= 0) {
              hit = overlapDome(
                source,
                age,
                bounds
              );
            }

            break;
          }

          case 'machine':
          case 'pod':
          case 'drone': {
            const point = predictEnemyPosition(
              source,
              t
            );

            if (!point) break;

            const current = getCollider(source);

            const dx = point.x - source.x;
            const dy = point.y - source.y;

            const future = {
              left: current.left + dx,
              right: current.right + dx,
              top: current.top + dy,
              bottom: current.bottom + dy
            };

            hit = overlaps(bounds, future);

            break;
          }

          case 'column':
          case 'beam': {
            const activeDuration =
              threat.pattern?.active ??
              0.71;

            if (
              t < threat.time ||
              t > threat.time + activeDuration
            ) break;

            hit = Boolean(
              predictBeamContact(
                source,
                bounds
              )
            );

            break;
          }

          case 'telegraph':
            if (
              threat.canDuck &&
              !candidate.crouch &&
              !candidate.jump &&
              Math.abs(
                t - threat.time
              ) < 0.071
            ) {
              nearCost += 0.13;
            }
            break;
        }

        if (hit) {
          dangerIds.add(threat.id);

          const urgency = 1.49 -
            saturate(t / ACTION_HORIZON) * 0.57;

          damageCost += (
            threat.damage ?? 1
          ) * (
            threat.danger ?? 1
          ) * urgency;
        } else if (distance < 23) {
          nearCost += (
            1 - distance / 23
          ) * 0.091;
        }
      }
    }

    score -= damageCost * 17;
    score -= nearCost;

    if (worstDrop > 149) {
      score -= 7 +
        (worstDrop - 149) / 19;
    }

    if (
      observation.routePlan?.gap &&
      !last.grounded &&
      last.vy > 0 &&
      last.y > hero.y + 59
    ) {
      score -= 31;
    }

    const landingTarget =
      observation.currentPlan?.landingTarget ??
      this._landingTarget;

    if (landingTarget) {
      if (
        last.supportId === landingTarget.surfaceId
      ) {
        score += 6;
      } else if (last.grounded) {
        score -= 3.7;
      }

      score -= Math.min(
        3,
        Math.abs(
          last.x - landingTarget.x
        ) / 113
      );
    }

    if (observation.riding && !intent.exitPlatform) {
      if (
        last.supportId === hero.supportId
      ) {
        score += 4;
      } else if (!candidate.jump) {
        score -= 5;
      }
    }

    if (observation.inTower) {
      score += clamp(
        (hero.y - last.y) / 61,
        -7,
        4
      );
    }

    if (observation.inArena && observation.boss) {
      const boss = observation.boss;

      const distance = Math.abs(
        last.x - boss.x
      );

      if (distance < SAFETY.bossMinimumDistance) {
        score -= (
          SAFETY.bossMinimumDistance - distance
        ) / 29;
      }

      if (distance > SAFETY.bossMaximumDistance) {
        score -= (
          distance - SAFETY.bossMaximumDistance
        ) / 71;
      }
    }

    candidate.predictedDamage = damageCost;

    candidate.nearCost = nearCost;

    candidate.predictedEnd = {
      x: last.x,
      y: last.y,
      grounded: last.grounded,
      supportId: last.supportId
    };

    candidate.score = score;

    return score;
  }

  chooseEvasion(game, observation) {
    const threats = observation.threats;

    const hero = observation.hero;

    const base = observation.currentPlan ?? {
      axis: observation.direction,
      crouch: false,
      jump: false,
      jumpHold: 0.43,
      priority: 1
    };

    if (
      !threats.length ||
      hero.invulnerability > 0.39 ||
      hero.stunTimer > 0
    ) {
      return {
        ...base,

        evasive: false,
        score: 0,

        predictedDamage: 0
      };
    }

    const imminent = threats.filter(threat =>
      threat.time < (
        threat.kind === 'eruption'
          ? 0.71
          : threat.kind === 'column'
            ? 0.79
            : 0.61
      )
    );

    if (!imminent.length) {
      return {
        ...base,
        evasive: false,
        score: 0,
        predictedDamage: 0
      };
    }

    const candidates = [];

    const unique = new Set();

    const add = (
      axis,
      jump,
      crouch,
      hold,
      reason
    ) => {
      axis = clamp(
        finite(axis),
        -1,
        1
      );

      if (jump && !observation.canJump) {
        return;
      }

      if (jump) crouch = false;

      const key = [
        Math.round(axis * 20),
        Number(jump),
        Number(crouch),
        Math.round(hold * 100)
      ].join(':');

      if (unique.has(key)) return;

      unique.add(key);

      candidates.push({
        ...base,

        axis,

        jump: Boolean(jump),
        crouch: Boolean(crouch),

        jumpHold: hold,

        reason,

        evasive: reason !== 'continue'
      });
    };

    add(
      base.axis,
      base.jump,
      base.crouch,
      base.jumpHold ?? 0.43,
      'continue'
    );

    const canDuck = imminent.some(
      threat => threat.canDuck
    );

    const canJump = imminent.some(
      threat => threat.canJump
    );

    const eruption = imminent.find(
      threat => threat.kind === 'eruption'
    );

    const column = imminent.find(
      threat => threat.kind === 'column'
    );

    const lowBeam = imminent.find(
      threat => (
        threat.kind === 'beam' &&
        threat.low
      )
    );

    if (
      canDuck &&
      hero.grounded &&
      !hero.standingBlocked
    ) {
      add(
        base.axis,
        false,
        true,
        0,
        'duck'
      );

      add(
        0,
        false,
        true,
        0,
        'brace'
      );
    }

    if (canJump && observation.canJump) {
      add(
        base.axis || observation.direction,
        true,
        false,
        0.43,
        'vault'
      );

      add(
        observation.direction,
        true,
        false,
        0.43,
        'long-vault'
      );

      if (!eruption && !lowBeam) {
        add(
          base.axis,
          true,
          false,
          0.17,
          'short-vault'
        );
      }

      if (observation.inArena) {
        add(
          0,
          true,
          false,
          0.43,
          'vertical-vault'
        );

        add(
          -observation.direction,
          true,
          false,
          0.43,
          'retreat-vault'
        );
      }
    }

    if (column) {
      const sign = Math.sign(
        hero.x - column.x
      ) || (
        hero.x < observation.boss.x - 379
          ? 1
          : -1
      );

      add(
        sign,
        false,
        false,
        0,
        'escape-column'
      );

      add(
        -sign,
        false,
        false,
        0,
        'cross-column'
      );

      if (observation.canJump) {
        add(
          sign,
          true,
          false,
          0.43,
          'vault-column'
        );
      }
    }

    if (
      !base.jump &&
      !observation.routePlan?.gap
    ) {
      add(
        0,
        false,
        false,
        0,
        'check-stride'
      );

      add(
        base.axis * 0.53,
        false,
        false,
        0,
        'short-stride'
      );

      if (!observation.riding) {
        add(
          -observation.direction * 0.71,
          false,
          false,
          0,
          'sidestep'
        );
      }
    }

    let best = candidates[0] ?? base;

    let bestScore = -Infinity;

    for (const candidate of candidates) {
      let score = this.scoreCandidate(
        candidate,
        observation
      );

      if (
        candidate.reason === 'continue'
      ) score += 0.37;

      if (
        candidate.crouch &&
        canDuck &&
        !eruption
      ) {
        score += 1.17;
      }

      if (
        candidate.jump &&
        eruption &&
        eruption.time < 0.39
      ) {
        score += 1.71;
      }

      if (
        candidate.jump &&
        lowBeam &&
        lowBeam.time < 0.23
      ) {
        score += 1.39;
      }

      if (
        base.priority >= 9 &&
        base.jump &&
        !candidate.jump
      ) {
        score -= 7;
      }

      if (
        base.priority >= 9 &&
        base.landingTarget &&
        Math.abs(
          candidate.axis - base.axis
        ) > 0.39
      ) score -= 4.7;

      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    if (
      eruption &&
      observation.canJump &&
      eruption.time < 0.27 &&
      eruption.leave > 0.13 &&
      !observation.riding &&
      !base.landingTarget &&
      !best.jump
    ) {
      const vault = candidates.find(
        candidate =>
          candidate.reason === 'long-vault' &&
          candidate.predictedDamage <=
            (
              best.predictedDamage ?? Infinity
            )
      );

      if (vault) best = vault;
    }

    if (
      best.evasive &&
      best.reason !== this._cachedEvasion?.reason
    ) {
      this.stats.evasions++;
    }

    best.score = bestScore;

    return best;
  }

  planBossFight(game, observation, intent = {}) {
    const hero = observation.hero;
    const boss = observation.boss;

    if (!boss) return null;

    this.stats.bossCommands++;

    const arena = observation.bossController?.arena ??
      ARENA_LAYOUT;

    const left = arena.combatLeft ??
      arena.minPlayerX ??
      arena.playerBounds?.left ??
      boss.x - 671;

    const right = Math.max(
      left,
      arena.combatRight ??
        arena.maxPlayerX ??
        arena.playerBounds?.right ??
        boss.x - 193
    );

    const preferredDistance = intent.bossDistance ??
      intent.distance ??
      SAFETY.bossDistance;

    const desiredX = clamp(
      intentX(intent) ??
      arena.heroX ??
      arena.playerX ??
      boss.x - preferredDistance,
      left,
      right
    );

    const facing = Math.sign(
      boss.x - hero.x
    ) || 1;

    let axis = arrivalAxis(
      hero,
      desiredX,
      P.runSpeed,
      13
    );

    const distance = Math.abs(
      hero.x - boss.x
    );

    if (distance < SAFETY.bossMinimumDistance) {
      axis = -facing;
    }

    if (distance > SAFETY.bossMaximumDistance) {
      axis = facing;
    }

    let crouch = Boolean(
      intent.crouch ??
      intent.duck ??
      (
        boss.state === 'active' &&
        Math.abs(hero.x - desiredX) < 73
      )
    );

    const plan = {
      axis,

      facing,

      jump: false,
      jumpHold: 0.43,

      crouch,

      fire: true,

      aimUp: true,

      priority: 5,

      reason: 'foundry-stance',

      targetX: desiredX,

      lockFacing: true
    };

    if (
      boss.state === 'hidden' ||
      boss.state === 'emerging'
    ) {
      plan.crouch =
        boss.emergenceProgress > 0.43 &&
        Math.abs(hero.x - desiredX) < 71;

      plan.fire = observation.bossTargets.length > 0;

      plan.reason = 'watch-emergence';
    }

    if (
      boss.dying ||
      boss.defeated ||
      boss.state === 'collapsing'
    ) {
      plan.fire = false;
      plan.crouch = false;
      plan.jump = false;

      plan.axis = arrivalAxis(
        hero,
        desiredX,
        P.runSpeed,
        17
      );

      plan.reason = 'watch-breakdown';

      return plan;
    }

    const columns = observation.threats.filter(
      threat => threat.kind === 'column' &&
        threat.time < 0.83
    );

    if (columns.length) {
      const candidates = [];

      const pattern = boss.pattern;

      const allColumns = pattern?.columns ??
        columns.map(item => ({ x: item.x }));

      for (let x = left + 17; x <= right - 17; x += 17) {
        let clearance = Infinity;

        for (const column of allColumns) {
          clearance = Math.min(
            clearance,
            Math.abs(x - column.x)
          );
        }

        const arrival = estimateArrivalTime(
          hero,
          x
        );

        const timeAvailable = Math.max(
          0.17,
          columns[0].time
        );

        const reachable = arrival <=
          timeAvailable + 0.23;

        const score =
          Math.min(113, clearance) -
          Math.abs(x - desiredX) * 0.09 -
          Math.abs(x - hero.x) * 0.13 -
          Math.max(
            0,
            arrival - timeAvailable
          ) * 91 +
          (reachable ? 13 : 0);

        candidates.push({
          x,
          score,
          clearance
        });
      }

      candidates.sort((a, b) =>
        b.score - a.score
      );

      const safe = candidates[0];

      if (safe && safe.clearance > 37) {
        plan.axis = arrivalAxis(
          hero,
          safe.x,
          P.runSpeed,
          5
        );

        plan.crouch = false;

        plan.priority = 9;
        plan.reason = 'column-gap';

        plan.targetX = safe.x;
      }
    }

    const sweep = observation.threats.find(
      threat =>
        threat.kind === 'beam' &&
        threat.time < 0.39
    );

    if (sweep) {
      if (sweep.canDuck && hero.grounded) {
        plan.crouch = true;
        plan.reason = 'under-sweep';
        plan.priority = 9;
      } else if (
        sweep.canJump &&
        sweep.time < 0.21 &&
        observation.canJump
      ) {
        plan.jump = true;
        plan.crouch = false;

        plan.jumpHold = 0.43;

        plan.axis = clamp(
          plan.axis,
          -0.71,
          0.71
        );

        plan.reason = 'over-sweep';
        plan.priority = 10;
      }
    }

    const heart = observation.bossTargets.find(
      target => target.isHeart || target.isCore
    );

    if (heart) {
      plan.targetId = heart.id;

      const point = targetPoint(heart);

      const shoulderY = hero.y -
        (
          plan.crouch ? 93 : 132
        ) * (hero.visualScale ?? 1);

      plan.aimUp = point.y < shoulderY - 7;

      if (
        !plan.jump &&
        Math.abs(hero.x - desiredX) < 57 &&
        columns.length === 0
      ) {
        plan.crouch = true;
      }
    }

    if (hero.x <= left + 9 && plan.axis < 0) {
      plan.axis = 0;
    }

    if (hero.x >= right - 9 && plan.axis > 0) {
      plan.axis = 0;
    }

    return plan;
  }

  _aimCommand(command, observation, target, intent) {
    const hero = observation.hero;

    if (!target) {
      if (intent.aimPoint) {
        command.aimPoint = {
          ...intent.aimPoint
        };
      }

      if (Number.isFinite(intent.aimAngle)) {
        command.aimAngle = intent.aimAngle;

        command.aimSpace = intent.aimSpace ??
          'world';
      }

      return;
    }

    command.targetId = target.id;
    command.aimTargetId = target.id;

    const point = targetPoint(target);

    const dx = point.x - hero.x;

    if (Math.abs(dx) > 13) {
      command.facing = Math.sign(dx);
      command.lockFacing = true;
    }

    const shoulderHeight = (
      command.crouch ? 93 : 132
    ) * (hero.visualScale ?? 1);

    const shoulderX = hero.x +
      (command.facing ?? hero.facing) *
      27 * (hero.visualScale ?? 1);

    const shoulderY = hero.y - shoulderHeight;

    const flight = clamp(
      Math.hypot(
        point.x - shoulderX,
        point.y - shoulderY
      ) / Math.max(1, SHOT.speed ?? 1110),
      0,
      0.61
    );

    if (
      target.flying &&
      (
        target.state === 'dive' ||
        target.state === 'return'
      )
    ) {
      const predicted = predictEnemyPosition(
        target,
        flight * 0.91
      );

      command.aimPoint = {
        x: predicted.x +
          (point.x - target.x),

        y: predicted.y +
          (point.y - target.y)
      };
    } else if (target.category === 'bossComponent') {
      command.aimPoint = {
        x: point.x +
          clamp(
            (target.vx ?? 0) * flight * 0.43,
            -17,
            17
          ),

        y: point.y +
          clamp(
            (target.vy ?? 0) * flight * 0.43,
            -17,
            17
          )
      };
    }

    command.up = Boolean(
      intent.aimUp ||
      point.y < shoulderY - 57
    );

    command.aimUp = command.up;

    command.aimSpace = 'world';
  }

  _shouldFire(observation, target, intent, plan) {
    const hero = observation.hero;

    if (
      hero.dead ||
      hero.coverPose ||
      hero.victory ||
      hero.stunTimer > 0 ||
      intent.fire === false ||
      intent.shoot === false ||
      intent.holdFire ||
      plan.fire === false
    ) return false;

    if (target) {
      const point = targetPoint(target);

      const distance = Math.hypot(
        point.x - hero.x,
        point.y - hero.y
      );

      if (
        distance >
          (intent.fireRange ?? H.aimRange) &&
        !intent.forceFire
      ) return false;

      if (
        target.sentry &&
        target.exposure < 0.29
      ) return false;

      if (
        target.category === 'bossComponent' &&
        (
          target.vulnerable === false ||
          target.exposed === false
        )
      ) return false;

      return true;
    }

    if (observation.inArena) {
      return false;
    }

    if (
      intent.fire === true ||
      intent.shoot === true ||
      intent.continuousFire ||
      intent.forceFire
    ) {
      return true;
    }

    const forward = observation.enemies.some(enemy =>
      (enemy.x - hero.x) *
        observation.direction > 37 &&
      Math.abs(enemy.x - hero.x) < 731 &&
      !enemy.hidden &&
      enemy.exposure >= 0.13
    );

    return forward;
  }

  _advanceTimers(dt) {
    this._targetLock = Math.max(
      0,
      this._targetLock - dt
    );

    this._jumpCooldown = Math.max(
      0,
      this._jumpCooldown - dt
    );

    this._jumpHoldRemaining = Math.max(
      0,
      this._jumpHoldRemaining - dt
    );

    this._crouchRemaining = Math.max(
      0,
      this._crouchRemaining - dt
    );

    this._evasionRemaining = Math.max(
      0,
      this._evasionRemaining - dt
    );

    this._recoveryTime = Math.max(
      0,
      this._recoveryTime - dt
    );

    if (this._evasionRemaining <= 0) {
      this._evasionAxis = null;
    }
  }

  _updateMotionMemory(observation, dt) {
    const hero = observation.hero;

    const dx = hero.x - this._previousX -
      (hero.platformDeltaX ?? 0);

    const trying = Math.abs(
      this._lastCommand.moveX ?? 0
    ) > 0.37;

    if (
      trying &&
      hero.grounded &&
      !observation.riding &&
      !hero.dead &&
      !hero.coverPose &&
      hero.stunTimer <= 0 &&
      Math.abs(dx) < 0.13
    ) {
      this._stuckTime += dt;
    } else {
      this._stuckTime = Math.max(
        0,
        this._stuckTime - dt * 2.9
      );
    }

    this._previousX = hero.x;
    this._previousY = hero.y;

    if (observation.riding) {
      const id = hero.platformId ??
        hero.supportId;

      if (id !== this._riddenPlatform) {
        this._riddenPlatform = id;
        this._rideTime = 0;
      }

      this._rideTime += dt;
      this.stats.platformTicks++;
    } else if (
      hero.grounded &&
      this._riddenPlatform != null
    ) {
      this._rideTime = 0;
      this._riddenPlatform = null;
    }

    if (
      hero.grounded &&
      this._landingTarget &&
      this.time - this._landingTarget.started > 0.13
    ) {
      this._landingTarget = null;
    }

    if (
      this._landingTarget &&
      this.time - this._landingTarget.started >
        this._landingTarget.flightTime + 0.71
    ) {
      this._landingTarget = null;
    }

    if (observation.inArena) {
      this._bossTime += dt;

      if (observation.boss?.state === 'active') {
        this._bossActiveTime += dt;
      }
    }

    if (observation.zoneId !== this._zoneId) {
      this._zoneId = observation.zoneId;

      this._routeIndex = 0;
      this._routeKey = null;

      this._decisionTick = -Infinity;

      this._cachedEvasion = null;
      this._landingTarget = null;

      this._stuckTime = 0;

      this._lastTargetId = null;
      this._targetLock = 0;
    }
  }

  stabilizeCommand(command, observation) {
    const hero = observation.hero;

    const previous = this._lastCommand;

    let axis = clamp(
      finite(command.moveX),
      -1,
      1
    );

    if (Math.abs(axis) < 0.047) axis = 0;

    if (
      this._evasionRemaining > 0 &&
      this._evasionAxis != null &&
      !command.jumpPressed &&
      !observation.riding &&
      !observation.inTower &&
      !observation.inArena
    ) {
      const previousAxis = this._evasionAxis;

      if (
        Math.sign(axis) !== Math.sign(previousAxis) &&
        Math.abs(axis) < 0.71
      ) {
        axis = previousAxis;
      }
    }

    let jumpPressed = Boolean(
      command.jumpPressed &&
      observation.canJump &&
      !this._jumpHeld
    );

    if (jumpPressed) {
      this._jumpHoldRemaining = Math.max(
        STEP * 2,
        command.jumpHold ??
          0.43
      );

      this._jumpCooldown = 0.19;
      this._jumpHeld = true;

      this._crouchRemaining = 0;

      this.stats.jumps++;

      if (observation.inTower) {
        this.stats.towerJumps++;
      }
    }

    let jumpHeld = this._jumpHeld &&
      this._jumpHoldRemaining > 0;

    if (
      !jumpPressed &&
      (
        hero.hitCeiling ||
        hero.vy > 0 ||
        hero.grounded &&
          this._jumpCooldown < 0.11
      )
    ) {
      jumpHeld = false;
      this._jumpHoldRemaining = 0;
    }

    if (!jumpHeld) this._jumpHeld = false;

    if (
      command.crouch &&
      !jumpPressed &&
      hero.grounded
    ) {
      if (!previous.crouch) {
        this.stats.crouches++;
      }

      this._crouchRemaining = Math.max(
        this._crouchRemaining,
        command.crouchDuration ?? 0.117
      );
    }

    let crouch = Boolean(
      (
        command.crouch ||
        this._crouchRemaining > 0
      ) &&
      hero.grounded &&
      !jumpPressed &&
      !jumpHeld
    );

    if (hero.standingBlocked && !jumpPressed) {
      crouch = true;
    }

    const fire = Boolean(command.fire);

    const aimUp = Boolean(
      command.up || command.aimUp
    );

    command.moveX = axis;
    command.axisX = axis;
    command.horizontal = axis;
    command.x = axis;

    command.left = axis < -0.047;
    command.right = axis > 0.047;

    command.crouch = crouch;
    command.crouching = crouch;
    command.down = crouch;

    command.up = aimUp;
    command.aimUp = aimUp;

    command.moveY = crouch
      ? 1
      : aimUp
        ? -1
        : 0;

    command.axisY = command.moveY;
    command.vertical = command.moveY;
    command.y = command.moveY;

    command.jump = jumpHeld;
    command.jumpHeld = jumpHeld;
    command.jumpPressed = jumpPressed;

    command.jumpReleased = Boolean(
      previous.jumpHeld && !jumpHeld
    );

    command.jumpBuffered = false;
    command.jumpBufferTime = 0;

    command.fire = fire;
    command.fireHeld = fire;

    command.shoot = fire;
    command.shooting = fire;

    command.firePressed = Boolean(
      fire && !previous.fireHeld
    );

    command.fireReleased = Boolean(
      !fire && previous.fireHeld
    );

    command.pause = false;
    command.pausePressed = false;

    command.director = true;
    command.source = 'director';

    if (
      !Number.isFinite(command.facing) ||
      command.facing === 0
    ) {
      command.facing = hero.facing ??
        observation.direction;
    } else {
      command.facing = Math.sign(
        command.facing
      );
    }

    command.tick = observation.tick;

    return command;
  }

  command(
    game = this._game,
    intent = this.intent,
    dt = STEP
  ) {
    const result = commandDefaults();

    if (!game || !(dt > 0)) return result;

    if (game !== this._game) {
      this.reset(game, intent);
    }

    this._game = game;
    this.intent = intent ?? {};

    this.tick++;
    this.time += dt;

    this.stats.commands++;

    this._advanceTimers(dt);

    const hero = heroOf(game);

    if (!hero) return result;

    if (
      hero.dead ||
      hero.respawning ||
      hero.coverPose ||
      hero.victory ||
      game.victory ||
      game.defeat ||
      game.paused ||
      game.mode === GAME.modes.TITLE ||
      this.intent.coverPose ||
      this.intent.disabled
    ) {
      this._jumpHeld = false;
      this._jumpHoldRemaining = 0;

      this._crouchRemaining = 0;

      result.facing = this.intent.facing ??
        hero.facing ??
        1;

      result.tick = game.tick ?? this.tick;

      result.jumpReleased = Boolean(
        this._lastCommand.jumpHeld
      );

      result.fireReleased = Boolean(
        this._lastCommand.fireHeld
      );

      this._lastCommand = result;

      this._debug = {
        tick: this.tick,
        time: this.time,
        state: hero.state,
        reason: 'inactive',
        command: { ...result }
      };

      return result;
    }

    const name = intentName(this.intent);

    if (name !== this._lastIntentName) {
      this._lastIntentName = name;
      this._decisionTick = -Infinity;
      this._cachedEvasion = null;
    }

    const observation = this.observe(
      game,
      this.intent
    );

    if (!observation) return result;

    this._lastObservation = observation;

    this._updateMotionMemory(
      observation,
      dt
    );

    const route = this.chooseRoute(
      observation
    );

    observation.routePlan = route;

    let plan = this.planTraversal(
      game,
      observation,
      route
    );

    const wantsPlatform = Boolean(
      this.intent.ridePlatform ||
      this.intent.platformId ||
      this.intent.liftId ||
      this.intent.boardPlatform ||
      observation.riding ||
      intentHas(
        this.intent,
        'platform',
        'lift',
        'spires',
        'ride'
      )
    );

    const wantsTower = observation.inTower ||
      this.intent.climb ||
      this.intent.climbTower ||
      intentHas(
        this.intent,
        'towerascent',
        'stair',
        'climb'
      );

    if (
      wantsPlatform &&
      !observation.inArena &&
      !this.intent.ignorePlatforms
    ) {
      const platformPlan = this.planPlatformRide(
        game,
        observation
      );

      if (platformPlan) {
        plan = {
          ...plan,
          ...platformPlan
        };
      }
    }

    if (
      wantsTower &&
      !observation.riding &&
      !observation.inArena
    ) {
      const towerPlan = this.planTowerAscent(
        game,
        observation
      );

      if (towerPlan) {
        plan = {
          ...plan,
          ...towerPlan
        };
      }
    }

    observation.currentPlan = plan;

    observation.threats = this.predictThreats(
      game,
      observation
    );

    if (observation.inArena) {
      const bossPlan = this.planBossFight(
        game,
        observation,
        this.intent
      );

      if (bossPlan) {
        plan = {
          ...plan,
          ...bossPlan
        };
      }
    }

    observation.currentPlan = plan;

    const target = this.chooseTarget(
      game,
      observation,
      this.intent
    );

    observation.target = target;

    const urgent = observation.threats.some(
      threat =>
        threat.time < 0.137 &&
        threat.danger > 0.71
    );

    const decisionDue =
      this.tick - this._decisionTick >=
        DECISION_INTERVAL ||
      urgent ||
      !this._cachedEvasion ||
      hero.justLanded;

    let evasion = null;

    if (
      this.intent.evade !== false &&
      !this.intent.disableEvasion &&
      !hero.dead &&
      observation.threats.length
    ) {
      if (decisionDue) {
        this._decisionTick = this.tick;

        this.stats.decisions++;

        evasion = this.chooseEvasion(
          game,
          observation
        );

        this._cachedEvasion = {
          ...evasion,
          cachedAt: this.tick
        };
      } else if (this._cachedEvasion?.evasive) {
        evasion = {
          ...this._cachedEvasion,

          jump: false,

          landingTarget:
            plan.landingTarget ??
            this._cachedEvasion.landingTarget
        };
      }

      if (evasion?.evasive) {
        if (
          plan.priority < 9 ||
          evasion.predictedDamage === 0 ||
          evasion.jump ||
          evasion.crouch
        ) {
          const preservedLanding =
            plan.landingTarget;

          plan = {
            ...plan,
            ...evasion
          };

          if (
            preservedLanding &&
            !plan.landingTarget &&
            plan.jump
          ) {
            plan.landingTarget =
              preservedLanding;
          }

          this._evasionRemaining = 0.071;
          this._evasionAxis = plan.axis;
        }
      }
    } else {
      this._cachedEvasion = null;
    }

    if (
      this.intent.crouch === true ||
      this.intent.duck === true
    ) {
      if (
        hero.grounded &&
        !plan.jump &&
        !observation.threats.some(
          threat =>
            threat.low &&
            threat.time < 0.29 &&
            !threat.canDuck
        )
      ) {
        plan.crouch = true;
      }
    }

    if (
      this.intent.jumpPressed &&
      observation.canJump
    ) {
      plan.jump = true;
      plan.crouch = false;

      plan.jumpHold = this.intent.jumpHold ??
        0.43;
    }

    if (this.intent.noJump) {
      plan.jump = false;
    }

    if (
      this.intent.holdPosition &&
      !plan.jump &&
      !plan.evasive &&
      !observation.riding
    ) {
      const holdX = intentX(this.intent);

      plan.axis = Number.isFinite(holdX)
        ? arrivalAxis(
          hero,
          holdX,
          P.runSpeed,
          7
        )
        : 0;
    }

    result.moveX = clamp(
      finite(plan.axis),
      -1,
      1
    );

    result.crouch = Boolean(plan.crouch);

    result.jumpPressed = Boolean(
      plan.jump &&
      observation.canJump
    );

    result.jumpHold = plan.jumpHold ?? 0.43;

    result.crouchDuration =
      this.intent.crouchDuration ??
      0.117;

    result.facing = plan.facing ??
      observation.direction;

    result.lockFacing = Boolean(
      plan.lockFacing ||
      this.intent.lockFacing
    );

    result.aimUp = Boolean(
      plan.aimUp ||
      this.intent.aimUp
    );

    result.up = result.aimUp;

    result.fire = this._shouldFire(
      observation,
      target,
      this.intent,
      plan
    );

    this._aimCommand(
      result,
      observation,
      target,
      this.intent
    );

    if (
      result.jumpPressed &&
      plan.landingTarget
    ) {
      this._landingTarget = {
        ...plan.landingTarget,
        started: this.time
      };
    }

    const command = this.stabilizeCommand(
      result,
      observation
    );

    this._lastPlan = {
      ...plan,

      landingTarget: plan.landingTarget
        ? { ...plan.landingTarget }
        : null
    };

    this._lastCommand = {
      ...command,

      aimPoint: command.aimPoint
        ? { ...command.aimPoint }
        : null
    };

    this._debug = {
      tick: this.tick,
      gameTick: game.tick,
      time: this.time,

      zoneId: observation.zoneId,

      intent: name,

      hero: {
        x: hero.x,
        y: hero.y,

        vx: hero.vx,
        vy: hero.vy,

        grounded: hero.grounded,

        supportId: hero.supportId,
        platformId: hero.platformId,

        health: hero.health
      },

      reason: plan.reason,

      action: {
        axis: command.moveX,
        jump: command.jumpPressed,
        jumpHeld: command.jumpHeld,
        crouch: command.crouch,
        fire: command.fire,
        facing: command.facing
      },

      route: {
        goalX: route.goalX,
        goalY: route.goalY,
        gap: route.gap,
        gapWidth: route.gapWidth,

        edgeDistance: route.edgeDistance,

        nextSurfaceId: route.next?.surfaceId ??
          null,

        nextX: route.next?.x ?? null,
        nextY: route.next?.y ?? null
      },

      targetId: target?.id ?? null,

      targetType: target?.enemyType ??
        target?.componentId ??
        null,

      threats: observation.threats.map(
        threat => ({
          id: threat.id,
          kind: threat.kind,

          time: threat.time,
          danger: threat.danger,

          canDuck: threat.canDuck,
          canJump: threat.canJump
        })
      ),

      predictedDamage:
        evasion?.predictedDamage ?? 0,

      candidateScore:
        evasion?.score ?? 0,

      riding: observation.riding,
      rideTime: this._rideTime,

      stuckTime: this._stuckTime,

      bossTime: this._bossTime,
      bossActiveTime: this._bossActiveTime,

      landingTarget: this._landingTarget
        ? { ...this._landingTarget }
        : null,

      command: {
        ...this._lastCommand
      }
    };

    return command;
  }

  getDebugState() {
    return {
      ...clone(this._debug),

      stats: {
        ...this.stats
      },

      jumpHoldRemaining:
        this._jumpHoldRemaining,

      jumpCooldown: this._jumpCooldown,

      crouchRemaining: this._crouchRemaining,

      targetLock: this._targetLock,

      routeIndex: this._routeIndex
    };
  }

  snapshot() {
    const cachedEvasion = this._cachedEvasion
      ? {
        ...this._cachedEvasion
      }
      : null;

    if (cachedEvasion) {
      delete cachedEvasion.trace;
      delete cachedEvasion.prediction;
      delete cachedEvasion.destination;
    }

    return {
      version: 1,

      seed: this.seed,

      tick: this.tick,
      time: this.time,

      intent: clone(this.intent),

      lastCommand: clone(this._lastCommand),

      lastTargetId: this._lastTargetId,
      targetLock: this._targetLock,

      jumpHeld: this._jumpHeld,

      jumpHoldRemaining:
        this._jumpHoldRemaining,

      jumpCooldown: this._jumpCooldown,

      crouchRemaining: this._crouchRemaining,

      evasionRemaining: this._evasionRemaining,
      evasionAxis: this._evasionAxis,

      decisionTick: this._decisionTick,

      cachedEvasion: clone(cachedEvasion),

      previousX: this._previousX,
      previousY: this._previousY,

      stuckTime: this._stuckTime,
      recoveryTime: this._recoveryTime,

      rideTime: this._rideTime,

      riddenPlatform: this._riddenPlatform,

      landingTarget: clone(
        this._landingTarget
      ),

      zoneId: this._zoneId,

      lastIntentName: this._lastIntentName,

      bossTime: this._bossTime,
      bossActiveTime: this._bossActiveTime,

      routeIndex: this._routeIndex,
      routeKey: this._routeKey,

      markerMemory: Array.from(
        this._markerMemory
      ),

      debug: clone(this._debug),

      stats: { ...this.stats }
    };
  }

  restore(snapshot, game = this._game) {
    if (
      !snapshot ||
      snapshot.version !== 1
    ) {
      throw new TypeError(
        'Invalid expert pilot snapshot'
      );
    }

    this.reset(
      game,
      snapshot.intent ?? {}
    );

    this.seed = snapshot.seed ?? this.seed;

    this.tick = snapshot.tick ?? 0;
    this.time = snapshot.time ?? 0;

    this._lastCommand = clone(
      snapshot.lastCommand ??
      commandDefaults()
    );

    this._lastTargetId =
      snapshot.lastTargetId ?? null;

    this._targetLock =
      snapshot.targetLock ?? 0;

    this._jumpHeld = Boolean(
      snapshot.jumpHeld
    );

    this._jumpHoldRemaining =
      snapshot.jumpHoldRemaining ?? 0;

    this._jumpCooldown =
      snapshot.jumpCooldown ?? 0;

    this._crouchRemaining =
      snapshot.crouchRemaining ?? 0;

    this._evasionRemaining =
      snapshot.evasionRemaining ?? 0;

    this._evasionAxis =
      snapshot.evasionAxis ?? null;

    this._decisionTick =
      snapshot.decisionTick ?? -Infinity;

    this._cachedEvasion = clone(
      snapshot.cachedEvasion ?? null
    );

    this._previousX =
      snapshot.previousX ??
      game?.hero?.x ??
      0;

    this._previousY =
      snapshot.previousY ??
      game?.hero?.y ??
      0;

    this._stuckTime = snapshot.stuckTime ?? 0;

    this._recoveryTime =
      snapshot.recoveryTime ?? 0;

    this._rideTime = snapshot.rideTime ?? 0;

    this._riddenPlatform =
      snapshot.riddenPlatform ?? null;

    this._landingTarget = clone(
      snapshot.landingTarget ?? null
    );

    this._zoneId = snapshot.zoneId ??
      game?.zoneId ??
      null;

    this._lastIntentName =
      snapshot.lastIntentName ?? '';

    this._bossTime = snapshot.bossTime ?? 0;

    this._bossActiveTime =
      snapshot.bossActiveTime ?? 0;

    this._routeIndex = snapshot.routeIndex ?? 0;

    this._routeKey = snapshot.routeKey ?? null;

    this._markerMemory = new Set(
      snapshot.markerMemory ?? []
    );

    this._debug = clone(
      snapshot.debug ?? {}
    );

    Object.assign(
      this.stats,
      snapshot.stats ?? {}
    );

    return this;
  }
}

export const PILOT_CONSTANTS = Object.freeze({
  jumpApex: JUMP_APEX,
  jumpTime: JUMP_TIME,
  jumpRange: JUMP_RANGE,

  observationRange: OBSERVATION_RANGE,
  decisionInterval: DECISION_INTERVAL,
  actionHorizon: ACTION_HORIZON,

  safety: SAFETY
});

export const estimateJumpDuration = estimateJumpTime;
export const estimateTravelTime = estimateArrivalTime;
export const estimateTimeToImpact = estimateThreatTime;