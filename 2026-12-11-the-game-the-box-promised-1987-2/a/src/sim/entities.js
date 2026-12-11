import {
  clamp,
  saturate,
  lerp,
  lerpAngle,
  hash32,
  createRng
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  HERO,
  SUIT,
  PROJECTILES,
  ENEMIES,
  BOSS,
  PARTICLES,
  COLLISION_GROUPS,
  ENTITY_TYPES,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  ENEMY_ARCHETYPES,
  BOSS_COMPONENTS,
  getEnemySpec
} from '../data/waves.js';

// Entity identity is assigned by EntityStore. Factory-created entities
// remain independent of a particular game instance until they are added.
//
// Flat transform fields are authoritative. The non-enumerable transform,
// position and velocity views share those fields rather than copying them.
// Snapshots therefore contain no circular references or duplicated motion.

const TYPE = Object.freeze({
  hero: ENTITY_TYPES.HERO ?? ENTITY_TYPES.PLAYER ?? 'hero',
  enemy: ENTITY_TYPES.ENEMY ?? ENTITY_TYPES.MACHINE ?? 'enemy',
  projectile: ENTITY_TYPES.PROJECTILE ?? ENTITY_TYPES.SHOT ?? 'projectile',
  boss: ENTITY_TYPES.BOSS ?? 'boss',
  hazard: ENTITY_TYPES.HAZARD ?? 'hazard',
  pickup: ENTITY_TYPES.PICKUP ?? 'pickup',
  effect: ENTITY_TYPES.EFFECT ?? 'effect'
});

const GROUP = Object.freeze({
  hero: COLLISION_GROUPS.HERO ??
    COLLISION_GROUPS.PLAYER ??
    1,

  enemy: COLLISION_GROUPS.ENEMY ??
    COLLISION_GROUPS.MACHINE ??
    2,

  heroShot: COLLISION_GROUPS.HERO_SHOT ??
    COLLISION_GROUPS.PLAYER_SHOT ??
    COLLISION_GROUPS.HERO_PROJECTILE ??
    COLLISION_GROUPS.FRIENDLY_PROJECTILE ??
    4,

  enemyShot: COLLISION_GROUPS.ENEMY_SHOT ??
    COLLISION_GROUPS.ENEMY_PROJECTILE ??
    COLLISION_GROUPS.HOSTILE_PROJECTILE ??
    8,

  world: COLLISION_GROUPS.WORLD ??
    COLLISION_GROUPS.TERRAIN ??
    COLLISION_GROUPS.SOLID ??
    16,

  hazard: COLLISION_GROUPS.HAZARD ?? 32,
  pickup: COLLISION_GROUPS.PICKUP ?? 64,
  boss: COLLISION_GROUPS.BOSS ?? 128,

  structure: COLLISION_GROUPS.STRUCTURE ??
    COLLISION_GROUPS.DESTRUCTIBLE ??
    256
});

const DEFAULT_CAPACITIES = Object.freeze({
  heroes: 1,
  enemies: WORLD.maxEnemies ?? 92,
  projectiles: WORLD.maxProjectiles ??
    PROJECTILES.capacity ??
    384,
  hazards: WORLD.maxHazards ?? 96,
  pickups: WORLD.maxPickups ?? 64,
  effects: PARTICLES.effectCapacity ?? 512,
  bosses: 1,
  total: WORLD.maxEntities ?? 1536
});

const ENEMY_ALIASES = Object.freeze({
  walker: 'brassback',
  brassback: 'brassback',
  brassBack: 'brassback',
  sentry: 'iris',
  turret: 'iris',
  iris: 'iris',
  drone: 'pendulum',
  flyer: 'pendulum',
  pendulum: 'pendulum',
  roller: 'inductionPod',
  pod: 'inductionPod',
  induction: 'inductionPod',
  inductionpod: 'inductionPod',
  inductionPod: 'inductionPod'
});

const TRANSFORM_KEYS = Object.freeze([
  'x',
  'y',
  'prevX',
  'prevY',
  'vx',
  'vy',
  'rotation',
  'prevRotation',
  'scale',
  'prevScale',
  'facing'
]);

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clone(value) {
  if (value === null || value === undefined) return value;

  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
}

function list(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;

  if (value instanceof Map) {
    return Array.from(value.entries(), ([id, entry]) => ({
      id,
      ...entry
    }));
  }

  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([, entry]) => entry && typeof entry === 'object')
      .map(([id, entry]) => ({ id, ...entry }));
  }

  return [];
}

function directionOf(value, fallback = 1) {
  if (value === 'left') return -1;
  if (value === 'right') return 1;

  return Number.isFinite(value) && value !== 0
    ? Math.sign(value)
    : fallback;
}

function coordinate(source, key, fallback = 0) {
  return finite(
    source?.[key] ??
    source?.transform?.[key] ??
    source?.position?.[key],
    fallback
  );
}

function healthValue(spec, fallback) {
  return Math.max(
    1,
    finite(
      spec?.maxHealth ??
      spec?.maxHp ??
      spec?.health ??
      spec?.hp,
      fallback
    )
  );
}

function normalizeEnemyType(type) {
  if (typeof type === 'object') {
    type = type.enemyType ??
      type.archetypeId ??
      type.id ??
      type.type;
  }

  const value = String(type ?? 'brassback');

  const alias = ENEMY_ALIASES[value] ??
    ENEMY_ALIASES[value.toLowerCase()] ??
    value;

  if (ENEMY_ARCHETYPES[alias]) return alias;
  if (ENEMY_ARCHETYPES[value]) return value;

  if (alias === 'inductionPod') {
    if (ENEMY_ARCHETYPES.pod) return 'pod';
    if (ENEMY_ARCHETYPES.induction) return 'induction';
  }

  return alias;
}

function resolveEnemySpec(type) {
  const key = normalizeEnemyType(type);

  return ENEMY_ARCHETYPES[key] ??
    ENEMIES[key] ??
    getEnemySpec(key) ??
    ENEMY_ARCHETYPES.brassback ??
    {};
}

function normalizeCategory(entity) {
  if (!entity) return 'unknown';

  if (entity.category) return entity.category;

  const type = entity.type;

  if (type === TYPE.hero || type === 'hero' || type === 'player') {
    return 'hero';
  }

  if (type === TYPE.boss || type === 'boss') return 'boss';

  if (
    type === TYPE.projectile ||
    type === 'projectile' ||
    type === 'shot'
  ) return 'projectile';

  if (type === TYPE.hazard || type === 'hazard') return 'hazard';
  if (type === TYPE.pickup || type === 'pickup') return 'pickup';
  if (type === TYPE.effect || type === 'effect') return 'effect';

  if (
    type === TYPE.enemy ||
    type === 'enemy' ||
    entity.enemyType ||
    ENEMY_ALIASES[type]
  ) return 'enemy';

  return 'unknown';
}

function installScalarAlias(entity, alias, key) {
  const descriptor = Object.getOwnPropertyDescriptor(entity, alias);

  if (descriptor?.get || descriptor?.configurable === false) return;

  if (
    entity[key] === undefined &&
    descriptor &&
    descriptor.value !== undefined
  ) {
    entity[key] = descriptor.value;
  }

  Object.defineProperty(entity, alias, {
    configurable: true,
    enumerable: false,

    get() {
      return this[key];
    },

    set(value) {
      this[key] = value;
    }
  });
}

function installView(entity, name, mapping) {
  const descriptor = Object.getOwnPropertyDescriptor(entity, name);

  if (descriptor?.get || descriptor?.configurable === false) return;

  const initial = descriptor?.value;

  if (initial && typeof initial === 'object') {
    for (const [viewKey, entityKey] of Object.entries(mapping)) {
      if (initial[viewKey] !== undefined) {
        entity[entityKey] = initial[viewKey];
      }
    }
  }

  const view = {};

  for (const [viewKey, entityKey] of Object.entries(mapping)) {
    Object.defineProperty(view, viewKey, {
      enumerable: true,
      configurable: false,

      get() {
        return entity[entityKey];
      },

      set(value) {
        entity[entityKey] = value;
      }
    });
  }

  Object.defineProperty(entity, name, {
    configurable: true,
    enumerable: false,

    get() {
      return view;
    },

    set(value) {
      if (!value || typeof value !== 'object') return;

      for (const [viewKey, entityKey] of Object.entries(mapping)) {
        if (value[viewKey] !== undefined) {
          this[entityKey] = value[viewKey];
        }
      }
    }
  });
}

function attachViews(entity) {
  const transformMapping = {};

  for (const key of TRANSFORM_KEYS) transformMapping[key] = key;

  transformMapping.previousX = 'prevX';
  transformMapping.previousY = 'prevY';

  installView(entity, 'transform', transformMapping);

  installView(entity, 'position', {
    x: 'x',
    y: 'y',
    prevX: 'prevX',
    prevY: 'prevY'
  });

  installView(entity, 'velocity', {
    x: 'vx',
    y: 'vy'
  });

  installView(entity, 'previous', {
    x: 'prevX',
    y: 'prevY',
    rotation: 'prevRotation',
    scale: 'prevScale'
  });

  installScalarAlias(entity, 'previousX', 'prevX');
  installScalarAlias(entity, 'previousY', 'prevY');

  if (entity.health !== undefined || entity.hp !== undefined) {
    installScalarAlias(entity, 'hp', 'health');
    installScalarAlias(entity, 'maxHp', 'maxHealth');
  }

  if (entity.animation !== undefined) {
    installScalarAlias(entity, 'anim', 'animation');
  }

  if (entity.category === 'hero' || entity.category === 'enemy') {
    installScalarAlias(entity, 'groundSurfaceId', 'supportId');
    installScalarAlias(entity, 'surfaceId', 'supportId');
  }

  installScalarAlias(entity, 'collisionGroup', 'group');
  installScalarAlias(entity, 'collisionMask', 'mask');

  return entity;
}

function setPreviousTransform(entity) {
  entity.prevX = entity.x;
  entity.prevY = entity.y;
  entity.prevRotation = entity.rotation ?? 0;
  entity.prevScale = entity.scale ?? 1;
  entity.prevAge = entity.age ?? 0;

  if (entity.animation) {
    const anim = entity.animation;

    if (Number.isFinite(anim.runPhase)) {
      anim.prevRunPhase = anim.runPhase;
    }

    if (Number.isFinite(anim.walkPhase)) {
      anim.prevWalkPhase = anim.walkPhase;
    }

    if (Number.isFinite(anim.crouchBlend)) {
      anim.prevCrouchBlend = anim.crouchBlend;
    }

    if (Number.isFinite(anim.aimAngle)) {
      anim.prevAimAngle = anim.aimAngle;
    }
  }

  if (entity.category === 'boss') {
    entity.prevEmergenceProgress = entity.emergenceProgress ?? 0;
    entity.prevCollapseProgress = entity.collapseProgress ?? 0;
    entity.prevHeartExposure = entity.heartExposure ?? 0;
  }
}

function baseEntity(category, type, x, y, seed = 1) {
  return {
    id: null,
    category,
    type,
    kind: category,
    seed: seed >>> 0,

    ...createTransform(x, y),

    age: 0,
    prevAge: 0,
    lifetime: Infinity,

    active: true,
    enabled: true,
    alive: true,
    visible: true,
    removed: false,
    destroyed: false,
    pendingRemoval: false,

    opacity: 1,

    state: 'idle',
    stateTime: 0,
    stateDuration: 0,

    width: 1,
    height: 1,
    anchor: 'center',

    group: 0,
    mask: 0,
    solid: false,
    sensor: false,
    collidable: true,

    hitFlash: 0,
    damageFlash: 0,

    spawnTick: 0,
    creationTick: 0,
    generation: 0,
    zoneId: null
  };
}

export function createTransform(x = 0, y = 0) {
  if (x && typeof x === 'object') {
    const source = x;

    const px = coordinate(source, 'x');
    const py = coordinate(source, 'y');

    const rotation = finite(source.rotation, 0);
    const scale = finite(source.scale, 1);

    return {
      x: px,
      y: py,
      prevX: finite(source.prevX ?? source.previousX, px),
      prevY: finite(source.prevY ?? source.previousY, py),
      vx: finite(source.vx ?? source.velocity?.x),
      vy: finite(source.vy ?? source.velocity?.y),
      rotation,
      prevRotation: finite(source.prevRotation, rotation),
      scale,
      prevScale: finite(source.prevScale, scale),
      facing: directionOf(source.facing ?? source.direction, 1)
    };
  }

  const px = finite(x);
  const py = finite(y);

  return {
    x: px,
    y: py,
    prevX: px,
    prevY: py,
    vx: 0,
    vy: 0,
    rotation: 0,
    prevRotation: 0,
    scale: 1,
    prevScale: 1,
    facing: 1
  };
}

export function createHero(x = 0, y = 0) {
  const spawn = x && typeof x === 'object'
    ? x
    : { x, y };

  const px = coordinate(spawn, 'x');
  const py = coordinate(spawn, 'y');

  const health = healthValue(HERO, 8);

  const visualHeight = HERO.visualHeight ??
    HERO.renderHeight ??
    HERO.height ??
    198;

  const width = HERO.colliderWidth ??
    HERO.collisionWidth ??
    HERO.width ??
    67;

  const height = HERO.colliderHeight ??
    HERO.collisionHeight ??
    HERO.standingHeight ??
    HERO.height ??
    178;

  const crouchHeight = HERO.crouchHeight ??
    HERO.crouchedHeight ??
    HERO.crouchColliderHeight ??
    133;

  const facing = directionOf(spawn.facing, 1);

  const hero = {
    ...baseEntity(
      'hero',
      TYPE.hero,
      px,
      py,
      spawn.seed ?? GAME.seed
    ),

    id: spawn.id ?? null,

    name: GAME.heroName,
    occupation: GAME.heroOccupation,

    kind: 'hero',
    team: 'hero',
    faction: 'hero',

    anchor: 'feet',
    facing,

    vx: spawn.vx ?? spawn.velocityX ?? 0,
    vy: spawn.vy ?? spawn.velocityY ?? 0,

    width,
    height,
    standingWidth: width,
    standingHeight: height,
    crouchHeight,
    crouchedHeight: crouchHeight,
    colliderWidth: width,
    colliderHeight: height,

    visualHeight,
    renderHeight: visualHeight,
    visualWidth: HERO.visualWidth ?? 158,

    visualScale: spawn.visualScale ??
      visualHeight / 198,

    collider: {
      shape: 'aabb',
      anchor: 'feet',
      width,
      height,
      offsetX: HERO.colliderOffsetX ?? 0,
      offsetY: HERO.colliderOffsetY ?? 0
    },

    group: GROUP.hero,
    mask: GROUP.enemy |
      GROUP.enemyShot |
      GROUP.world |
      GROUP.hazard |
      GROUP.pickup |
      GROUP.boss,

    solid: false,
    collidable: true,

    health: clamp(spawn.health ?? health, 0, health),
    maxHealth: health,
    lives: spawn.lives ?? GAME.startingLives,

    score: spawn.score ?? GAME.startingScore,
    chain: 0,
    chainTimer: 0,

    grounded: spawn.grounded ?? true,
    wasGrounded: spawn.grounded ?? true,

    groundY: spawn.groundY ?? py,
    supportY: spawn.supportY ?? py,
    supportId: spawn.supportId ?? spawn.surfaceId ?? null,
    platformId: spawn.platformId ?? null,

    groundNormalX: 0,
    groundNormalY: -1,

    crouching: false,
    crouchBlend: 0,
    wantsCrouch: false,
    standingBlocked: false,

    jumping: false,
    jumpHeld: false,
    jumpReleased: true,
    jumpBuffer: 0,
    jumpBufferTimer: 0,
    coyoteTime: 0,
    coyoteTimer: 0,
    jumpHoldTime: 0,
    jumpCount: 0,

    airTime: 0,
    landingTimer: 0,
    landingSpeed: 0,

    invulnerability: 0,
    invulnerable: 0,
    invulnerableTime: 0,
    hurtTimer: 0,
    hitTimer: 0,
    stunTimer: 0,

    knockbackX: 0,
    knockbackY: 0,

    dead: false,
    respawning: false,
    respawnTimer: 0,

    state: 'idle',
    animationState: 'idle',

    coverPose: false,
    victory: false,

    firing: false,
    shooting: false,
    fireCooldown: 0,
    shotCooldown: 0,
    lastShotTick: -1,
    shotAge: 10,
    timeSinceShot: 10,
    recoil: 0,
    recoilTimer: 0,
    muzzleFlash: 0,

    aimAngle: facing > 0 ? 0 : Math.PI,
    localAimAngle: 0,
    aimSpace: 'world',

    aimDirection: {
      x: facing,
      y: 0
    },

    aimTargetId: null,
    aimTarget: null,

    muzzle: {
      x: px + facing * 92,
      y: py - 132
    },

    runPhase: 0,
    prevRunPhase: 0,
    runDistance: 0,
    distanceTravelled: 0,
    distanceTraveled: 0,

    footstepIndex: 0,
    footstepTimer: 0,

    movementX: 0,
    moveDirection: 0,

    zoneId: spawn.zoneId ?? null,
    checkpointId: spawn.checkpointId ?? null,

    animation: {
      state: 'idle',
      previousState: 'idle',
      stateTime: 0,
      time: 0,
      runPhase: 0,
      prevRunPhase: 0,
      stridePhase: 0,
      phaseUnits: 'radians',
      runBlend: 0,
      crouchBlend: 0,
      prevCrouchBlend: 0,
      airBlend: 0,
      landing: 0,
      landBlend: 0,
      hurtBlend: 0,
      aimAngle: facing > 0 ? 0 : Math.PI,
      localAimAngle: 0,
      recoil: 0,
      muzzleFlash: 0,
      firing: false,
      coverPose: false,
      victory: false,
      grounded: spawn.grounded ?? true,
      distance: 0
    },

    stats: {
      shotsFired: 0,
      shotsHit: 0,
      damageTaken: 0,
      damageDealt: 0,
      jumps: 0,
      machinesDestroyed: 0,
      pickupsCollected: 0,
      platformsRidden: 0,
      bossHits: 0
    }
  };

  return attachViews(hero);
}

export function createEnemy(type, spawn = {}, seed = GAME.seed) {
  if (typeof type === 'object' && type !== null) {
    const source = type;

    seed = typeof spawn === 'number'
      ? spawn
      : source.seed ?? seed;

    spawn = source;

    type = source.enemyType ??
      source.archetypeId ??
      source.archetype ??
      source.kind ??
      source.type;
  }

  const key = normalizeEnemyType(type);
  const defaults = resolveEnemySpec(key);

  const spec = {
    ...defaults,
    ...(spawn.spec ?? {}),
    ...(spawn.overrides ?? {})
  };

  const x = coordinate(spawn, 'x');
  const y = coordinate(spawn, 'y');

  const localSeed = (
    spawn.seed ??
    hash32(seed ^ Math.floor(x * 17) ^
      Math.floor(y * 31) ^ (spec.seedSalt ?? 0))
  ) >>> 0;

  const rng = createRng(localSeed);

  const hp = healthValue({
    maxHealth: spawn.maxHealth ??
      spawn.maxHp ??
      spec.maxHealth ??
      spec.maxHp,
    health: spawn.health ?? spawn.hp ?? spec.health ?? spec.hp
  }, 3);

  const width = spawn.width ??
    spec.width ??
    91;

  const height = spawn.height ??
    spec.height ??
    104;

  const colliderWidth = spawn.colliderWidth ??
    spec.colliderWidth ??
    width * 0.76;

  const colliderHeight = spawn.colliderHeight ??
    spec.colliderHeight ??
    height * 0.81;

  const anchor = spawn.anchor ??
    spec.anchor ??
    (key === 'pendulum' ? 'center' : 'feet');

  const flying = key === 'pendulum' ||
    spec.flying === true ||
    spec.family === 'flyer';

  const sentry = key === 'iris' ||
    spec.family === 'sentry';

  const pod = key === 'inductionPod' ||
    key === 'pod' ||
    spec.family === 'roller';

  const initialState = spawn.state ??
    spawn.initialState ??
    (spawn.hidden ? 'hidden' :
      spawn.emerge === false ? 'active' : 'emerge');

  const duration = spawn.stateDuration ??
    spec.emergence ??
    spec.emergeDuration ??
    0.47;

  const exposure = spawn.exposure ??
    (
      initialState === 'hidden' ||
      initialState === 'dormant' ||
      initialState === 'emerge'
        ? 0
        : 1
    );

  const facing = directionOf(spawn.facing ?? spawn.direction, -1);

  const initialCooldown = spawn.cooldown ??
    spawn.fireCooldown ??
    spec.initialCooldown ??
    rng.range(0.41, 1.19);

  const enemy = {
    ...baseEntity('enemy', TYPE.enemy, x, y, localSeed),

    id: spawn.id ?? null,
    spawnId: spawn.spawnId ?? spawn.id ?? null,
    enemyType: key,
    archetypeId: key,
    archetype: key,
    kind: key,
    family: spec.family ?? key,
    name: spec.name ?? key.toUpperCase(),

    spec,
    team: 'enemy',
    faction: 'enemy',
    facing,

    anchor,
    width,
    height,
    colliderWidth,
    colliderHeight,
    visualWidth: spawn.visualWidth ?? spec.visualWidth ?? width,
    visualHeight: spawn.visualHeight ?? spec.visualHeight ?? height,
    visualScale: spawn.visualScale ?? 1,

    collider: {
      shape: spec.colliderShape ?? 'aabb',
      anchor,
      width: colliderWidth,
      height: colliderHeight,
      offsetX: spec.colliderOffsetX ?? 0,
      offsetY: spec.colliderOffsetY ?? 0
    },

    group: GROUP.enemy,
    mask: GROUP.hero | GROUP.heroShot | GROUP.world,

    solid: false,
    collidable: spawn.collidable ?? exposure > 0.21,

    health: clamp(spawn.health ?? spawn.hp ?? hp, 0, hp),
    maxHealth: hp,

    damageRatio: 0,
    contactDamage: spawn.contactDamage ??
      spec.contactDamage ??
      spec.damage ??
      1,

    score: spawn.score ?? spec.score ?? spec.reward ?? 100,
    reward: spawn.reward ?? spec.reward ?? spec.score ?? 100,

    pickupChance: spawn.pickupChance ??
      spec.pickupChance ??
      0.13,

    armor: spawn.armor ?? spec.armor ?? 'brass',
    lensColor: spawn.lensColor ?? spec.lensColor ?? '#ff792b',

    flying,
    sentry,
    pod,
    grounded: spawn.grounded ??
      (spec.grounded ?? (!flying && !sentry)),

    groundY: spawn.groundY ??
      (flying ? undefined : y),

    supportY: spawn.supportY ??
      (flying ? undefined : y),

    supportId: spawn.supportId ?? spawn.surfaceId ?? null,

    vx: spawn.vx ?? spawn.velocityX ?? 0,
    vy: spawn.vy ?? spawn.velocityY ?? 0,

    homeX: spawn.homeX ?? x,
    homeY: spawn.homeY ?? y,
    originX: x,
    originY: y,

    patrolLeft: spawn.patrolLeft ??
      x - (spec.patrolDistance ?? 176),

    patrolRight: spawn.patrolRight ??
      x + (spec.patrolDistance ?? 176),

    socketId: spawn.socketId ?? spawn.socket?.id ?? null,
    hatchId: spawn.hatchId ?? spawn.socketId ?? null,
    buildingId: spawn.buildingId ?? null,
    platformId: spawn.platformId ?? null,

    zoneId: spawn.zoneId ?? null,
    waveId: spawn.waveId ?? null,
    formationId: spawn.formationId ?? null,
    formationIndex: spawn.formationIndex ?? spawn.index ?? 0,
    encounterId: spawn.encounterId ?? null,

    state: initialState,
    stateTime: 0,
    stateAge: 0,
    stateDuration: duration,
    stateTimer: duration,
    stateProgress: 0,

    exposure,
    emergenceProgress: exposure,
    hidden: initialState === 'hidden',
    visible: spawn.visible ?? true,
    spawnDelay: spawn.delay ?? spawn.spawnDelay ?? 0,

    telegraph: 0,
    telegraphProgress: 0,
    charging: false,

    staggerTimer: 0,
    staggerBlend: 0,
    hitFlash: 0,
    damageFlash: 0,
    invulnerability: 0,

    targetId: null,
    targetX: x + facing * 200,
    targetY: y - height * 0.5,

    aimAngle: facing > 0 ? 0 : Math.PI,
    localAimAngle: 0,
    aimDirection: { x: facing, y: 0 },

    aimOffset: {
      x: spec.aimOffset?.x ?? 0,
      y: spec.aimOffset?.y ??
        (anchor === 'center' ? 0 : -height * 0.57)
    },

    muzzle: {
      x: spec.muzzle?.x ?? width * 0.37,
      y: spec.muzzle?.y ??
        (anchor === 'center' ? 0 : -height * 0.57)
    },

    projectileType: spawn.projectile ??
      spec.projectile ??
      key,

    fireCooldown: initialCooldown,
    cooldown: initialCooldown,
    burstRemaining: 0,
    burstTimer: 0,
    shotAge: 10,
    recoil: 0,

    walkPhase: rng.range(0, Math.PI * 2),
    distanceTravelled: 0,
    distanceTraveled: 0,

    spin: 0,
    bank: 0,
    unfold: 0,
    unfoldProgress: 0,

    flightPhase: rng.range(0, Math.PI * 2),
    hoverHeight: spawn.hoverHeight ??
      spec.hoverHeight ??
      174,

    bounceCount: 0,

    ai: {
      state: initialState,
      previousState: null,
      stateTime: 0,
      stateDuration: duration,
      timer: duration,
      cooldown: initialCooldown,
      decisionTime: 0,
      phase: rng.range(0, Math.PI * 2),
      direction: facing,
      targetId: null,
      targetX: x,
      targetY: y,
      originX: x,
      originY: y,
      cycle: 0,
      attackCount: 0,
      patternIndex: 0,
      intent: 'emerge',
      lastShotTick: -1,
      predictedX: x,
      predictedY: y,
      variation: rng.range(0.88, 1.13),
      seed: localSeed
    },

    animation: {
      state: initialState,
      walkPhase: 0,
      prevWalkPhase: 0,
      exposure,
      telegraph: 0,
      recoil: 0,
      hitFlash: 0
    },

    flags: {
      director: Boolean(spawn.director),
      persistent: Boolean(spawn.persistent),
      mandatory: Boolean(spawn.mandatory),
      spawnedFromBuilding: Boolean(spawn.buildingId || spawn.socketId)
    }
  };

  enemy.animation.walkPhase = enemy.walkPhase;
  enemy.animation.prevWalkPhase = enemy.walkPhase;

  return attachViews(enemy);
}

function projectileDefaults(type) {
  const aliases = {
    hero: ['hero', 'player', 'pistol', 'heroShot', 'playerShot'],
    player: ['player', 'hero', 'pistol', 'heroShot'],
    brassback: ['brassback', 'enemy', 'bolt'],
    iris: ['iris', 'sentry', 'enemy'],
    pendulum: ['pendulum', 'drone', 'enemy'],
    inductionPod: ['inductionPod', 'pod', 'enemy'],
    boss: ['boss', 'regent', 'enemy']
  };

  const keys = aliases[type] ?? [type];

  for (const key of keys) {
    if (PROJECTILES[key]) return PROJECTILES[key];
  }

  return {};
}

function makeProjectileData(spec = {}) {
  const owner = spec.owner;
  const ownerType = spec.ownerType ??
    owner?.category ??
    owner?.type ??
    owner?.kind;

  const type = spec.projectileType ??
    spec.shotType ??
    spec.specId ??
    (
      spec.kind && spec.kind !== 'projectile'
        ? spec.kind
        : undefined
    ) ??
    (
      spec.type && spec.type !== TYPE.projectile && spec.type !== 'projectile'
        ? spec.type
        : undefined
    ) ??
    (ownerType === TYPE.hero ? 'hero' : 'enemy');

  const defaults = {
    ...projectileDefaults(type),
    ...(spec.spec ?? {})
  };

  const x = spec.origin?.x ?? coordinate(spec, 'x');
  const y = spec.origin?.y ?? coordinate(spec, 'y');

  const friendly = spec.friendly ??
    (
      spec.team === 'hero' ||
      spec.team === 'player' ||
      spec.faction === 'hero' ||
      ownerType === TYPE.hero ||
      ownerType === 'hero' ||
      ownerType === 'player' ||
      type === 'hero' ||
      type === 'player' ||
      type === 'pistol'
    );

  const angle = spec.angle ??
    (friendly ? 0 : Math.PI);

  const direction = spec.direction ??
    spec.aimDirection ??
    {};

  const dx = finite(
    direction.x ?? spec.dx,
    Math.cos(angle)
  );

  const dy = finite(
    direction.y ?? spec.dy,
    Math.sin(angle)
  );

  const magnitude = Math.max(0.00001, Math.hypot(dx, dy));

  const speed = spec.speed ??
    defaults.speed ??
    (friendly ? 1110 : 429);

  const vx = spec.vx ?? spec.velocity?.x ?? dx / magnitude * speed;
  const vy = spec.vy ?? spec.velocity?.y ?? dy / magnitude * speed;

  const radius = Math.max(
    0.1,
    spec.radius ?? defaults.radius ?? (friendly ? 4.7 : 6.3)
  );

  const lifetime = Math.max(
    CLOCK.dt,
    spec.lifetime ??
    spec.duration ??
    spec.life ??
    defaults.lifetime ??
    defaults.duration ??
    defaults.life ??
    (friendly ? 1.33 : 2.71)
  );

  const seed = spec.seed ??
    hash32(Math.floor(x * 13) ^ Math.floor(y * 29) ^ 0x71319);

  return {
    ...baseEntity('projectile', TYPE.projectile, x, y, seed),

    id: spec.id ?? null,

    kind: type,
    projectileType: type,
    shotType: type,
    specId: type,
    spec: defaults,

    ownerId: spec.ownerId ??
      owner?.id ??
      (typeof owner === 'number' || typeof owner === 'string'
        ? owner
        : null),

    ownerType: ownerType ?? (friendly ? 'hero' : 'enemy'),

    sourceId: spec.sourceId ?? spec.ownerId ?? owner?.id ?? null,
    sourceType: spec.sourceType ?? ownerType,

    team: spec.team ?? (friendly ? 'hero' : 'enemy'),
    faction: spec.faction ?? (friendly ? 'hero' : 'enemy'),
    friendly,
    heroShot: friendly,

    group: spec.group ?? spec.collisionGroup ??
      (friendly ? GROUP.heroShot : GROUP.enemyShot),

    mask: spec.mask ?? spec.collisionMask ??
      (friendly
        ? GROUP.enemy | GROUP.boss | GROUP.world | GROUP.structure
        : GROUP.hero | GROUP.world),

    anchor: 'center',
    solid: false,
    sensor: true,
    collidable: spec.collidable !== false,

    width: radius * 2,
    height: radius * 2,
    radius,
    visualRadius: spec.visualRadius ?? defaults.visualRadius ?? radius,

    collider: {
      shape: 'circle',
      radius,
      width: radius * 2,
      height: radius * 2,
      offsetX: 0,
      offsetY: 0,
      anchor: 'center'
    },

    originX: x,
    originY: y,

    vx,
    vy,
    speed: Math.hypot(vx, vy),
    angle: Math.atan2(vy, vx),
    rotation: Math.atan2(vy, vx),
    prevRotation: Math.atan2(vy, vx),
    facing: directionOf(vx, 1),

    gravity: spec.gravity ?? defaults.gravity ?? 0,
    acceleration: spec.acceleration ?? defaults.acceleration ?? 0,
    drag: spec.drag ?? defaults.drag ?? 0,

    damage: spec.damage ?? defaults.damage ?? 1,
    knockback: spec.knockback ?? defaults.knockback ?? 0,

    lifetime,
    duration: lifetime,
    life: lifetime,
    age: 0,
    prevAge: 0,

    maxDistance: spec.maxDistance ??
      defaults.maxDistance ??
      Math.hypot(vx, vy) * lifetime + 1,

    distance: 0,

    pierce: spec.pierce ?? defaults.pierce ?? 0,
    pierceRemaining: spec.pierce ?? defaults.pierce ?? 0,

    bounces: spec.bounces ?? defaults.bounces ?? 0,
    bounceCount: 0,

    hitIds: [],
    lastHitId: null,
    targetId: spec.targetId ?? null,
    componentId: spec.componentId ?? null,

    color: spec.color ??
      defaults.color ??
      (friendly ? '#55dfff' : '#ff602c'),

    innerColor: spec.innerColor ??
      defaults.innerColor ??
      (friendly ? '#b3f8ff' : '#ffca49'),

    coreColor: spec.coreColor ??
      defaults.coreColor ??
      '#fffde6',

    glow: spec.glow ?? defaults.glow ?? 1,
    trailLength: spec.trailLength ??
      defaults.trailLength ??
      (friendly ? 43 : 31),

    state: 'flying',
    zoneId: spec.zoneId ?? owner?.zoneId ?? null,
    spawnTick: spec.spawnTick ?? 0,
    creationTick: spec.creationTick ?? spec.spawnTick ?? 0,

    ignoreOneWay: spec.ignoreOneWay ??
      defaults.ignoreOneWay ??
      true,

    ignoreTerrain: spec.ignoreTerrain ??
      defaults.ignoreTerrain ??
      false,

    pooled: true,
    consumed: false
  };
}

export function createProjectile(spec = {}) {
  return attachViews(makeProjectileData(spec));
}

function createComponent(source, index, seed) {
  const id = source.id ??
    source.componentId ??
    `component:${index}`;

  const health = healthValue(source, 8);

  const offsetX = source.offsetX ??
    source.offset?.x ??
    source.localX ??
    source.x ??
    0;

  const offsetY = source.offsetY ??
    source.offset?.y ??
    source.localY ??
    source.y ??
    0;

  const width = source.width ??
    source.colliderWidth ??
    source.radius * 2;

  const height = source.height ??
    source.colliderHeight ??
    source.radius * 2;

  const role = source.role ??
    source.kind ??
    source.type ??
    id;

  const name = String(role).toLowerCase();

  const heart = name.includes('heart') ||
    name.includes('core') ||
    name.includes('crucible');

  const side = source.side ??
    (String(id).toLowerCase().includes('left')
      ? -1
      : String(id).toLowerCase().includes('right')
        ? 1
        : Math.sign(offsetX));

  return {
    ...clone(source),

    id,
    componentId: id,
    index,
    role,
    kind: source.kind ?? role,
    type: source.type ?? 'bossComponent',

    seed: hash32(seed ^ Math.imul(index + 1, 0x31879)),

    side,
    offsetX,
    offsetY,
    localX: offsetX,
    localY: offsetY,

    offset: {
      x: offsetX,
      y: offsetY
    },

    width: finite(width, heart ? 91 : 67),
    height: finite(height, heart ? 91 : 71),

    health: Math.min(
      health,
      source.health ?? source.hp ?? health
    ),

    maxHealth: health,
    hp: Math.min(health, source.health ?? source.hp ?? health),
    maxHp: health,

    active: source.active !== false,
    enabled: source.enabled !== false,
    visible: source.visible !== false,
    destroyed: false,
    detached: false,
    broken: false,

    vulnerable: source.vulnerable ?? !heart,
    exposed: source.exposed ?? !heart,
    exposure: source.exposure ?? (heart ? 0 : 1),

    state: source.state ?? 'attached',
    stateTime: 0,
    hitFlash: 0,
    damageRatio: 0,

    armor: source.armor ?? 0,
    score: source.score ?? source.reward ?? 0,

    group: GROUP.boss,
    mask: GROUP.heroShot,

    worldX: undefined,
    worldY: undefined,

    animation: {
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      openness: 0
    }
  };
}

function fallbackBossComponents() {
  return [
    {
      id: 'crown',
      role: 'crown',
      offsetX: 0,
      offsetY: -352,
      width: 185,
      height: 100,
      health: 12
    },
    {
      id: 'leftFurnace',
      role: 'furnace',
      side: -1,
      offsetX: -181,
      offsetY: -231,
      width: 97,
      height: 119,
      health: 12
    },
    {
      id: 'rightFurnace',
      role: 'furnace',
      side: 1,
      offsetX: 181,
      offsetY: -231,
      width: 97,
      height: 119,
      health: 12
    },
    {
      id: 'eye',
      role: 'eye',
      offsetX: 0,
      offsetY: -273,
      width: 76,
      height: 76,
      health: 13
    },
    {
      id: 'heart',
      role: 'heart',
      offsetX: 0,
      offsetY: -146,
      width: 91,
      height: 91,
      health: 24,
      exposed: false,
      vulnerable: false
    }
  ];
}

export function createBoss(spawn = {}, seed = GAME.seed) {
  const source = spawn ?? {};

  const x = coordinate(source, 'x');
  const y = coordinate(source, 'y');

  const localSeed = source.seed ??
    hash32(seed ^ 0xc011055);

  const health = healthValue({
    ...BOSS,
    ...source
  }, 64);

  const width = source.width ??
    source.visualWidth ??
    BOSS.visualWidth ??
    BOSS.width ??
    536;

  const height = source.height ??
    source.visualHeight ??
    BOSS.visualHeight ??
    BOSS.height ??
    418;

  let records = list(source.components ?? BOSS_COMPONENTS);

  if (!records.length) records = fallbackBossComponents();

  const components = records.map(
    (item, index) => createComponent(item, index, localSeed)
  );

  const initial = source.state ?? 'hidden';

  const rise = source.emergenceProgress ??
    source.riseProgress ??
    (initial === 'active' ? 1 : 0);

  const boss = {
    ...baseEntity('boss', TYPE.boss, x, y, localSeed),

    id: source.id ?? null,
    name: source.name ?? GAME.bossName,
    kind: 'kilnRegent',
    bossType: 'kilnRegent',

    team: 'enemy',
    faction: 'enemy',

    anchor: source.anchor ?? 'base',
    componentAnchor: source.componentAnchor ?? 'base',

    group: GROUP.boss,
    mask: GROUP.heroShot | GROUP.hero,

    width,
    height,
    visualWidth: width,
    visualHeight: height,

    visualScale: source.visualScale ?? height / 418,

    collider: {
      shape: 'aabb',
      anchor: 'feet',
      width: source.colliderWidth ?? width * 0.73,
      height: source.colliderHeight ?? height * 0.83,
      offsetX: 0,
      offsetY: 0
    },

    solid: false,
    collidable: source.collidable ?? rise > 0.62,
    visible: source.visible ?? true,

    baseX: source.baseX ?? x,
    baseY: source.baseY ?? y,

    origin: {
      x: source.baseX ?? x,
      y: source.baseY ?? y
    },

    floorY: source.floorY ?? y,
    domeY: source.domeY ?? y,
    occlusionY: source.occlusionY ?? source.domeY ?? y,
    clipAtFloor: source.clipAtFloor ?? true,

    health: clamp(source.health ?? source.hp ?? health, 0, health),
    maxHealth: health,

    contactDamage: source.contactDamage ?? BOSS.contactDamage ?? 2,
    damageRatio: 0,

    state: initial,
    stateTime: 0,
    stateDuration: 0,

    phase: 0,
    phaseIndex: 0,
    phaseTime: 0,
    patternIndex: 0,
    pattern: null,
    patternTime: 0,

    emergenceProgress: rise,
    prevEmergenceProgress: rise,
    riseProgress: rise,
    emergenceDuration: source.emergenceDuration ??
      BOSS.emergenceDuration ??
      BOSS.riseDuration ??
      2.42,

    collapseProgress: 0,
    prevCollapseProgress: 0,
    collapseTime: 0,
    collapseDuration: source.collapseDuration ??
      BOSS.collapseDuration ??
      2.16,

    domeOpen: source.domeOpen ?? 0,
    domeProgress: source.domeProgress ?? 0,

    heartExposure: 0,
    prevHeartExposure: 0,
    heartExposed: false,
    coreExposed: false,
    exposureTimer: 0,
    heartOpen: 0,

    mantleOpen: 0,
    eyeOpen: 0,
    charge: 0,
    chargeProgress: 0,
    telegraphProgress: 0,

    eyeAngle: Math.PI * 0.87,

    eyeAim: {
      x: -1,
      y: 0.38
    },

    aimDirection: {
      x: -1,
      y: 0.38
    },

    targetId: null,
    targetX: x - 270,
    targetY: y - 91,

    motion: {
      x: 0,
      y: 0,
      rotation: 0
    },

    components,
    beams: [],
    hazards: [],
    detachedParts: [],

    defeated: false,
    dying: false,
    keepWreck: false,

    score: source.score ?? BOSS.score ?? BOSS.reward ?? 15000,

    zoneId: source.zoneId ?? 'arena',

    animation: {
      state: initial,
      time: 0,
      emergence: rise,
      collapse: 0,
      heartOpen: 0,
      charge: 0,
      recoil: 0
    },

    stats: {
      hits: 0,
      damageTaken: 0,
      componentsDestroyed: 0,
      patternsCompleted: 0
    }
  };

  return attachViews(boss);
}

export function createHazard(spec = {}) {
  const x = spec.origin?.x ?? coordinate(spec, 'x');
  const y = spec.origin?.y ?? coordinate(spec, 'y');

  const kind = spec.hazardType ??
    spec.kind ??
    (spec.type !== TYPE.hazard ? spec.type : null) ??
    'eruption';

  const radius = Math.max(0.1, spec.radius ?? spec.size ?? 71);

  const width = spec.width ?? radius * 2;
  const height = spec.height ?? radius * (spec.aspect ?? 0.73);

  const delay = Math.max(
    0,
    spec.delay ?? spec.telegraphDuration ?? spec.warningTime ?? 0
  );

  const duration = Math.max(
    CLOCK.dt,
    spec.duration ?? spec.lifetime ?? 0.97
  );

  const seed = spec.seed ??
    hash32(Math.floor(x * 7) ^ Math.floor(y * 17) ^ 0xead13);

  const hazard = {
    ...baseEntity('hazard', TYPE.hazard, x, y, seed),

    id: spec.id ?? null,
    hazardType: kind,
    kind,

    ownerId: spec.ownerId ?? spec.owner?.id ?? null,
    sourceId: spec.sourceId ?? spec.ownerId ?? null,

    team: spec.team ?? 'environment',
    faction: spec.faction ?? 'environment',

    group: spec.group ?? GROUP.hazard,
    mask: spec.mask ?? GROUP.hero,

    anchor: spec.anchor ?? 'ground',

    radius,
    maxRadius: spec.maxRadius ?? radius,
    currentRadius: spec.currentRadius ?? 0,
    width,
    height,

    collider: {
      shape: spec.shape ?? 'hemisphere',
      anchor: spec.anchor ?? 'ground',
      width,
      height,
      radius,
      offsetX: 0,
      offsetY: 0
    },

    solid: false,
    sensor: true,
    collidable: spec.collidable ?? delay <= 0,

    groundY: spec.groundY ?? y,

    vx: spec.vx ?? 0,
    vy: spec.vy ?? 0,

    damage: spec.damage ?? 1,
    knockback: spec.knockback ?? 132,

    delay,
    initialDelay: delay,
    telegraphDuration: delay,

    duration,
    lifetime: duration,
    life: duration,

    age: 0,
    prevAge: 0,

    state: delay > 0 ? 'warning' : 'active',
    triggered: false,
    damaging: spec.damaging !== false,

    damageStart: spec.damageStart ?? 0.071,
    damageEnd: spec.damageEnd ?? duration * 0.73,

    hitIds: [],
    hitCooldown: spec.hitCooldown ?? Infinity,
    lastHitTime: -Infinity,

    shape: spec.shape ?? 'hemisphere',

    start: spec.start ? { ...spec.start } : null,
    end: spec.end ? { ...spec.end } : null,

    color: spec.color ?? '#ff7625',
    intensity: spec.intensity ?? 1,
    visual: spec.visual !== false,

    zoneId: spec.zoneId ?? null,
    waveId: spec.waveId ?? null,
    encounterId: spec.encounterId ?? null,

    repeat: spec.repeat ?? false,
    repeatInterval: spec.repeatInterval ?? 0,
    repeatsRemaining: spec.repeatsRemaining ?? 0,

    spawnTick: spec.spawnTick ?? 0
  };

  return attachViews(hazard);
}

export function createPickup(spec = {}) {
  const x = coordinate(spec, 'x');
  const y = coordinate(spec, 'y');

  const kind = spec.pickupType ??
    spec.kind ??
    (spec.type !== TYPE.pickup ? spec.type : null) ??
    'energy';

  const radius = Math.max(1, spec.radius ?? 13);
  const lifetime = spec.lifetime ?? GAME.pickupLifetime ?? 9;

  const seed = spec.seed ??
    hash32(Math.floor(x * 11) ^ Math.floor(y * 23) ^ 0x81317);

  const pickup = {
    ...baseEntity('pickup', TYPE.pickup, x, y, seed),

    id: spec.id ?? null,
    kind,
    pickupType: kind,

    team: 'neutral',
    faction: 'neutral',

    group: GROUP.pickup,
    mask: GROUP.hero | GROUP.world,

    width: radius * 2,
    height: radius * 2,
    radius,

    anchor: 'center',

    collider: {
      shape: 'circle',
      anchor: 'center',
      radius,
      width: radius * 2,
      height: radius * 2,
      offsetX: 0,
      offsetY: 0
    },

    solid: false,
    sensor: true,
    collidable: true,

    vx: spec.vx ?? 0,
    vy: spec.vy ?? -131,

    gravity: spec.gravity ?? 543,
    bounce: spec.bounce ?? 0.29,
    bounceCount: 0,

    grounded: false,
    groundY: spec.groundY,

    state: 'falling',
    collected: false,
    attracted: false,

    value: spec.value ??
      (kind === 'score' ? 350 : kind === 'life' ? 1 : 2),

    score: spec.score ?? 100,

    magnetRadius: spec.magnetRadius ??
      GAME.pickupMagnetRadius ??
      115,

    collectRadius: spec.collectRadius ??
      GAME.pickupCollectRadius ??
      48,

    lifetime,
    duration: lifetime,
    life: lifetime,

    phase: (seed & 65535) / 65535 * Math.PI * 2,
    spin: 0,

    color: spec.color ??
      (kind === 'energy'
        ? '#6cf9ff'
        : kind === 'life'
          ? '#ff84c3'
          : '#ffdc62'),

    sourceId: spec.sourceId ?? null,
    zoneId: spec.zoneId ?? null,

    spawnTick: spec.spawnTick ?? 0
  };

  return attachViews(pickup);
}

export function interpolateEntity(entity, alpha = 1) {
  if (!entity) return null;

  const t = saturate(alpha);

  const p = entity.transform ?? entity.position ?? entity;

  const x = finite(p.x ?? entity.x);
  const y = finite(p.y ?? entity.y);

  const px = finite(
    p.prevX ?? p.previousX ?? entity.prevX,
    x
  );

  const py = finite(
    p.prevY ?? p.previousY ?? entity.prevY,
    y
  );

  const currentRotation = p.rotation ?? entity.rotation ?? 0;

  const previousRotation = p.prevRotation ??
    entity.prevRotation ??
    currentRotation;

  const scale = p.scale ?? entity.scale ?? 1;
  const previousScale = p.prevScale ?? entity.prevScale ?? scale;

  const result = {
    ...entity,

    x: lerp(px, x, t),
    y: lerp(py, y, t),

    rotation: lerpAngle(
      previousRotation,
      currentRotation,
      t
    ),

    scale: lerp(previousScale, scale, t),

    age: lerp(
      entity.prevAge ?? entity.age ?? 0,
      entity.age ?? 0,
      t
    ),

    interpolated: true,
    interpolationAlpha: t
  };

  // An already-interpolated render state should not acquire another
  // fractional movement when passed through an actor painter.
  result.prevX = result.x;
  result.prevY = result.y;
  result.prevRotation = result.rotation;
  result.prevScale = result.scale;
  result.prevAge = result.age;

  if (entity.animation) {
    result.animation = { ...entity.animation };

    const a = result.animation;

    if (
      Number.isFinite(a.prevRunPhase) &&
      Number.isFinite(a.runPhase)
    ) {
      a.runPhase = lerpAngle(a.prevRunPhase, a.runPhase, t);
      a.prevRunPhase = a.runPhase;
    }

    if (
      Number.isFinite(a.prevWalkPhase) &&
      Number.isFinite(a.walkPhase)
    ) {
      a.walkPhase = lerpAngle(a.prevWalkPhase, a.walkPhase, t);
      a.prevWalkPhase = a.walkPhase;
    }

    if (
      Number.isFinite(a.prevCrouchBlend) &&
      Number.isFinite(a.crouchBlend)
    ) {
      a.crouchBlend = lerp(a.prevCrouchBlend, a.crouchBlend, t);
      a.prevCrouchBlend = a.crouchBlend;
    }
  }

  if (entity.category === 'boss') {
    for (const [current, previous] of [
      ['emergenceProgress', 'prevEmergenceProgress'],
      ['collapseProgress', 'prevCollapseProgress'],
      ['heartExposure', 'prevHeartExposure']
    ]) {
      if (!Number.isFinite(entity[current])) continue;

      result[current] = lerp(
        entity[previous] ?? entity[current],
        entity[current],
        t
      );

      result[previous] = result[current];
    }
  }

  return attachViews(result);
}

export function isAlive(entity) {
  if (!entity) return false;

  if (
    entity.active === false ||
    entity.enabled === false ||
    entity.alive === false ||
    entity.removed ||
    entity.pendingRemoval ||
    entity.destroyed ||
    entity.dead ||
    entity.defeated ||
    entity.consumed
  ) return false;

  const hp = entity.health ?? entity.hp;

  if (typeof hp === 'number' && hp <= 0) return false;

  if (
    Number.isFinite(entity.lifetime) &&
    Number.isFinite(entity.age) &&
    entity.age >= entity.lifetime
  ) return false;

  return true;
}

function categoryCapacity(category, capacities) {
  switch (category) {
    case 'hero':
      return capacities.heroes;

    case 'enemy':
      return capacities.enemies;

    case 'projectile':
      return capacities.projectiles;

    case 'hazard':
      return capacities.hazards;

    case 'pickup':
      return capacities.pickups;

    case 'boss':
      return capacities.bosses;

    case 'effect':
      return capacities.effects;

    default:
      return capacities.total;
  }
}

function resetPooledEntity(entity, data) {
  for (const key of Object.keys(entity)) {
    delete entity[key];
  }

  Object.assign(entity, data);

  return attachViews(entity);
}

function entitySnapshot(entity) {
  const result = {};

  for (const key of Object.keys(entity)) {
    const value = entity[key];

    if (typeof value === 'function') continue;

    if (
      key === 'owner' ||
      key === 'target' ||
      key === 'support' ||
      key === 'game' ||
      key === 'store'
    ) {
      continue;
    }

    result[key] = value;
  }

  return clone(result);
}

export class EntityStore {
  constructor(capacities = {}) {
    this.capacities = {
      ...DEFAULT_CAPACITIES,
      ...capacities
    };

    this._entities = new Map();
    this._byType = new Map();
    this._byCategory = new Map();

    this._pendingAdds = [];
    this._pendingById = new Map();
    this._pendingRemovals = new Set();

    this._pools = {
      projectile: [],
      effect: [],
      hazard: [],
      pickup: []
    };

    this._nextId = 1;
    this._generation = 1;
    this._step = 0;
    this._stepping = false;
    this._iterationDepth = 0;

    this.stats = {
      added: 0,
      removed: 0,
      rejected: 0,
      recycled: 0,
      peak: 0,
      peakProjectiles: 0,
      peakEnemies: 0
    };
  }

  get size() {
    return this._entities.size;
  }

  get count() {
    return this._entities.size;
  }

  get activeCount() {
    let count = 0;

    for (const entity of this._entities.values()) {
      if (entity.active && !entity.pendingRemoval) count++;
    }

    return count;
  }

  get tick() {
    return this._step;
  }

  get stepping() {
    return this._stepping;
  }

  get entities() {
    return this._entities;
  }

  get items() {
    return Array.from(this._entities.values());
  }

  get hero() {
    const bucket = this._byCategory.get('hero');

    return bucket?.values().next().value ?? null;
  }

  get enemies() {
    return this.findByType('enemy');
  }

  get projectiles() {
    return this.findByType('projectile');
  }

  get hazards() {
    return this.findByType('hazard');
  }

  get pickups() {
    return this.findByType('pickup');
  }

  get boss() {
    const bucket = this._byCategory.get('boss');

    return bucket?.values().next().value ?? null;
  }

  [Symbol.iterator]() {
    return this._entities.values();
  }

  values() {
    return this._entities.values();
  }

  entries() {
    return this._entities.entries();
  }

  has(id) {
    if (typeof id === 'object') id = id?.id;

    return (
      this._entities.has(id) ||
      this._pendingById.has(id)
    ) && !this._pendingRemovals.has(id);
  }

  _allocateId() {
    while (
      this._entities.has(this._nextId) ||
      this._pendingById.has(this._nextId)
    ) {
      this._nextId++;
    }

    return this._nextId++;
  }

  _countCategory(category) {
    let count = this._byCategory.get(category)?.size ?? 0;

    for (const entity of this._pendingAdds) {
      if (
        entity.category === category &&
        !entity.pendingRemoval
      ) count++;
    }

    if (this._pendingRemovals.size) {
      for (const id of this._pendingRemovals) {
        const entity = this._entities.get(id);

        if (entity?.category === category) count--;
      }
    }

    return Math.max(0, count);
  }

  _canAdd(entity) {
    const category = normalizeCategory(entity);

    const total = this._entities.size +
      this._pendingAdds.length -
      this._pendingRemovals.size;

    if (total >= this.capacities.total) return false;

    return this._countCategory(category) <
      categoryCapacity(category, this.capacities);
  }

  _index(entity) {
    let typeBucket = this._byType.get(entity.type);

    if (!typeBucket) {
      typeBucket = new Set();
      this._byType.set(entity.type, typeBucket);
    }

    typeBucket.add(entity);

    let categoryBucket = this._byCategory.get(entity.category);

    if (!categoryBucket) {
      categoryBucket = new Set();
      this._byCategory.set(entity.category, categoryBucket);
    }

    categoryBucket.add(entity);
  }

  _unindex(entity) {
    const typeBucket = this._byType.get(entity.type);

    if (typeBucket) {
      typeBucket.delete(entity);

      if (!typeBucket.size) this._byType.delete(entity.type);
    }

    const categoryBucket = this._byCategory.get(entity.category);

    if (categoryBucket) {
      categoryBucket.delete(entity);

      if (!categoryBucket.size) {
        this._byCategory.delete(entity.category);
      }
    }
  }

  _insert(entity) {
    if (this._entities.has(entity.id)) {
      throw new Error(`Duplicate entity id: ${entity.id}`);
    }

    entity.pendingRemoval = false;
    entity.removed = false;

    this._entities.set(entity.id, entity);
    this._index(entity);

    this.stats.added++;
    this.stats.peak = Math.max(this.stats.peak, this._entities.size);

    this.stats.peakProjectiles = Math.max(
      this.stats.peakProjectiles,
      this._byCategory.get('projectile')?.size ?? 0
    );

    this.stats.peakEnemies = Math.max(
      this.stats.peakEnemies,
      this._byCategory.get('enemy')?.size ?? 0
    );

    return entity;
  }

  _recycle(entity) {
    const pool = this._pools[entity.category];

    if (!pool || entity.pooled === false) return;

    const maximum = categoryCapacity(entity.category, this.capacities);

    if (pool.length >= maximum) return;

    entity.active = false;
    entity.enabled = false;
    entity.removed = true;
    entity.pendingRemoval = false;
    entity.visible = false;

    pool.push(entity);
  }

  _erase(id) {
    const entity = this._entities.get(id);

    if (!entity) return false;

    this._unindex(entity);
    this._entities.delete(id);

    entity.active = false;
    entity.removed = true;
    entity.pendingRemoval = false;

    this.stats.removed++;

    this._recycle(entity);

    return true;
  }

  add(entity) {
    if (!entity || typeof entity !== 'object') {
      throw new TypeError('EntityStore.add requires an entity object');
    }

    if (
      entity.id !== null &&
      entity.id !== undefined &&
      (
        this._entities.has(entity.id) ||
        this._pendingById.has(entity.id)
      )
    ) {
      const existing = this._entities.get(entity.id) ??
        this._pendingById.get(entity.id);

      if (existing === entity) return entity;

      throw new Error(`Duplicate entity id: ${entity.id}`);
    }

    entity.category = normalizeCategory(entity);

    if (!this._canAdd(entity)) {
      this.stats.rejected++;
      return null;
    }

    if (entity.id === null || entity.id === undefined) {
      entity.id = this._allocateId();
    } else if (
      Number.isInteger(entity.id) &&
      entity.id >= this._nextId
    ) {
      this._nextId = entity.id + 1;
    }

    entity.generation = this._generation++;
    entity.creationTick = this._step;

    if (!entity.spawnTick) entity.spawnTick = this._step;

    entity.active = entity.active !== false;
    entity.enabled = entity.enabled !== false;
    entity.visible = entity.visible !== false;
    entity.alive = entity.alive !== false;
    entity.removed = false;
    entity.pendingRemoval = false;

    entity.x = coordinate(entity, 'x');
    entity.y = coordinate(entity, 'y');

    entity.prevX = finite(entity.prevX, entity.x);
    entity.prevY = finite(entity.prevY, entity.y);

    entity.vx = finite(entity.vx ?? entity.velocity?.x);
    entity.vy = finite(entity.vy ?? entity.velocity?.y);

    entity.rotation = finite(entity.rotation);
    entity.prevRotation = finite(entity.prevRotation, entity.rotation);
    entity.scale = finite(entity.scale, 1);
    entity.prevScale = finite(entity.prevScale, entity.scale);

    attachViews(entity);

    if (this._stepping || this._iterationDepth > 0) {
      this._pendingAdds.push(entity);
      this._pendingById.set(entity.id, entity);

      return entity;
    }

    return this._insert(entity);
  }

  acquireProjectile(spec = {}) {
    const pool = this._pools.projectile;

    if (!pool.length) return createProjectile(spec);

    const entity = pool.pop();

    this.stats.recycled++;

    return resetPooledEntity(entity, makeProjectileData(spec));
  }

  spawnProjectile(spec = {}) {
    const projectile = this.acquireProjectile(spec);
    projectile.id = null;
    const result = this.add(projectile);

    if (!result) this._recycle(projectile);

    return result;
  }

  acquireEffect(spec = {}) {
    const data = {
      ...baseEntity(
        'effect',
        TYPE.effect,
        coordinate(spec, 'x'),
        coordinate(spec, 'y'),
        spec.seed ?? GAME.seed
      ),
      ...spec,
      category: 'effect',
      type: TYPE.effect,
      kind: spec.kind ?? spec.effectType ?? 'flash',
      pooled: true,
      collidable: false,
      solid: false,
      lifetime: spec.lifetime ?? spec.duration ?? 0.37
    };

    const pool = this._pools.effect;

    if (!pool.length) return attachViews(data);

    this.stats.recycled++;

    return resetPooledEntity(pool.pop(), data);
  }

  spawnEffect(spec = {}) {
    const effect = this.acquireEffect(spec);
    const result = this.add(effect);

    if (!result) this._recycle(effect);

    return result;
  }

  remove(id) {
    if (typeof id === 'object') id = id?.id;

    if (id === undefined || id === null) return false;
    if (this._pendingRemovals.has(id)) return false;

    const entity = this._entities.get(id) ??
      this._pendingById.get(id);

    if (!entity) return false;

    entity.pendingRemoval = true;
    entity.active = false;
    entity.collidable = false;

    if (
      this._stepping ||
      this._iterationDepth > 0 ||
      this._pendingById.has(id)
    ) {
      this._pendingRemovals.add(id);
      return true;
    }

    return this._erase(id);
  }

  get(id) {
    if (typeof id === 'object') id = id?.id;

    if (this._pendingRemovals.has(id)) return null;

    return this._entities.get(id) ??
      this._pendingById.get(id) ??
      null;
  }

  findByType(type) {
    if (Array.isArray(type)) {
      const unique = new Map();

      for (const entry of type) {
        for (const entity of this.findByType(entry)) {
          unique.set(entity.id, entity);
        }
      }

      return Array.from(unique.values());
    }

    const bucket = this._byCategory.get(type) ??
      this._byType.get(type);

    if (bucket) {
      return Array.from(bucket).filter(entity =>
        entity.active !== false &&
        !entity.pendingRemoval &&
        !entity.removed
      );
    }

    const result = [];

    for (const entity of this._entities.values()) {
      if (
        !entity.active ||
        entity.pendingRemoval ||
        entity.removed
      ) continue;

      if (
        entity.kind === type ||
        entity.enemyType === type ||
        entity.archetypeId === type ||
        entity.projectileType === type ||
        entity.hazardType === type ||
        entity.pickupType === type
      ) {
        result.push(entity);
      }
    }

    return result;
  }

  forEachActive(callback) {
    if (typeof callback !== 'function') return;

    this._iterationDepth++;

    try {
      for (const entity of this._entities.values()) {
        if (
          entity.active === false ||
          entity.enabled === false ||
          entity.pendingRemoval ||
          entity.removed
        ) continue;

        callback(entity, entity.id, this);
      }
    } finally {
      this._iterationDepth--;

      if (!this._stepping && this._iterationDepth === 0) {
        this.commit();
      }
    }
  }

  beginStep() {
    if (this._stepping) {
      throw new Error('EntityStore.beginStep called before commit');
    }

    if (this._pendingAdds.length || this._pendingRemovals.size) {
      this.commit();
    }

    this._stepping = true;
    this._step++;

    for (const entity of this._entities.values()) {
      if (
        entity.active === false ||
        entity.pendingRemoval ||
        entity.removed
      ) continue;

      setPreviousTransform(entity);
    }

    return this._step;
  }

  commit() {
    if (this._iterationDepth > 0) return this;

    this._stepping = false;

    for (const id of this._pendingRemovals) {
      if (this._entities.has(id)) {
        this._erase(id);
      } else {
        const pending = this._pendingById.get(id);

        if (pending) {
          pending.active = false;
          pending.removed = true;
          pending.pendingRemoval = false;

          this._recycle(pending);
        }
      }
    }

    for (const entity of this._pendingAdds) {
      if (
        this._pendingRemovals.has(entity.id) ||
        entity.removed
      ) continue;

      this._insert(entity);
    }

    this._pendingAdds.length = 0;
    this._pendingById.clear();
    this._pendingRemovals.clear();

    return this;
  }

  clear() {
    for (const entity of this._entities.values()) {
      entity.active = false;
      entity.removed = true;
      entity.pendingRemoval = false;
    }

    for (const entity of this._pendingAdds) {
      entity.active = false;
      entity.removed = true;
      entity.pendingRemoval = false;
    }

    this._entities.clear();
    this._byType.clear();
    this._byCategory.clear();

    this._pendingAdds.length = 0;
    this._pendingById.clear();
    this._pendingRemovals.clear();

    for (const pool of Object.values(this._pools)) {
      pool.length = 0;
    }

    this._nextId = 1;
    this._generation = 1;
    this._step = 0;
    this._stepping = false;
    this._iterationDepth = 0;

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }

    return this;
  }

  snapshot() {
    return {
      version: 1,
      capacities: { ...this.capacities },
      nextId: this._nextId,
      generation: this._generation,
      step: this._step,
      stepping: this._stepping,

      entities: Array.from(
        this._entities.values(),
        entitySnapshot
      ),

      pendingAdds: this._pendingAdds.map(entitySnapshot),
      pendingRemovals: Array.from(this._pendingRemovals),
      stats: { ...this.stats }
    };
  }

  restore(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.entities)) {
      throw new TypeError('Invalid entity store snapshot');
    }

    this.clear();

    this.capacities = {
      ...DEFAULT_CAPACITIES,
      ...snapshot.capacities
    };

    this._nextId = snapshot.nextId ?? 1;
    this._generation = snapshot.generation ?? 1;
    this._step = snapshot.step ?? 0;

    for (const source of snapshot.entities) {
      const entity = attachViews(clone(source));

      this._entities.set(entity.id, entity);
      this._index(entity);

      if (Number.isInteger(entity.id)) {
        this._nextId = Math.max(this._nextId, entity.id + 1);
      }

      this._generation = Math.max(
        this._generation,
        (entity.generation ?? 0) + 1
      );
    }

    for (const source of snapshot.pendingAdds ?? []) {
      const entity = attachViews(clone(source));

      this._pendingAdds.push(entity);
      this._pendingById.set(entity.id, entity);
    }

    this._pendingRemovals = new Set(
      snapshot.pendingRemovals ?? []
    );

    this._stepping = Boolean(snapshot.stepping);

    Object.assign(this.stats, snapshot.stats ?? {});

    return this;
  }
}

export class EventQueue {
  constructor() {
    this._events = [];
    this._sequence = 0;
    this._tick = 0;
    this._draining = false;
  }

  get length() {
    return this._events.length;
  }

  get size() {
    return this._events.length;
  }

  get tick() {
    return this._tick;
  }

  set tick(value) {
    this._tick = Math.max(0, Math.floor(finite(value)));
  }

  setTick(value) {
    this.tick = value;
    return this;
  }

  [Symbol.iterator]() {
    return this._events.values();
  }

  emit(type, payload = {}) {
    if (type && typeof type === 'object') {
      const source = type;

      type = source.type ?? source.kind;
      payload = source.payload ?? source;
    }

    if (type === undefined || type === null) {
      throw new TypeError('An event must have a type');
    }

    const data = payload && typeof payload === 'object'
      ? payload
      : { value: payload };

    const sequence = this._sequence++;

    const event = {
      ...data,
      type,
      payload: data,
      sequence,
      eventId: sequence,
      tick: data.tick ?? this._tick,
      time: data.time ?? this._tick * CLOCK.dt
    };

    if (
      event.position === undefined &&
      Number.isFinite(data.x) &&
      Number.isFinite(data.y)
    ) {
      event.position = {
        x: data.x,
        y: data.y
      };
    }

    this._events.push(event);

    return event;
  }

  read(type) {
    if (type === undefined || type === null) {
      return this._events.slice();
    }

    if (Array.isArray(type)) {
      const types = new Set(type);

      return this._events.filter(event => types.has(event.type));
    }

    if (typeof type === 'function') {
      return this._events.filter(type);
    }

    return this._events.filter(event => event.type === type);
  }

  drain(callback) {
    if (this._draining) {
      throw new Error('EventQueue.drain cannot be re-entered');
    }

    if (!this._events.length) return [];

    // Events emitted by a consumer belong to the next drain. A sound or
    // decorative particle handler cannot recursively extend the same batch.
    const batch = this._events;

    this._events = [];

    if (typeof callback !== 'function') return batch;

    this._draining = true;

    let index = 0;

    try {
      for (; index < batch.length; index++) {
        callback(batch[index], index, batch);
      }
    } catch (error) {
      this._events = [
        ...batch.slice(index + 1),
        ...this._events
      ];

      throw error;
    } finally {
      this._draining = false;
    }

    return batch;
  }

  clear() {
    this._events.length = 0;

    return this;
  }

  reset() {
    this.clear();
    this._sequence = 0;
    this._tick = 0;
    this._draining = false;

    return this;
  }

  snapshot() {
    return {
      version: 1,
      tick: this._tick,
      sequence: this._sequence,
      events: clone(this._events)
    };
  }

  restore(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.events)) {
      throw new TypeError('Invalid event queue snapshot');
    }

    this._tick = snapshot.tick ?? 0;
    this._sequence = snapshot.sequence ?? 0;
    this._events = clone(snapshot.events);
    this._draining = false;

    return this;
  }
}

export const ENTITY_CATEGORIES = TYPE;
export const ENTITY_GROUPS = GROUP;
export const ENTITY_CAPACITIES = DEFAULT_CAPACITIES;