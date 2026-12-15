import {
  clamp, saturate, lerp, createRandom, hash32
} from '../core/math.js';

import {
  GAME, FLIGHT, PLAYFIELD, HERO, NOTES, ENEMY,
  PICKUPS, SPECIAL, BOSS, SCORING, POOLS
} from '../data/game.js';

// Simulation objects contain numbers, strings and generational handles.
// No scene objects, audio nodes or renderer-dependent coordinates live here.

export const ENTITY_KIND = Object.freeze({
  HERO: 'hero',
  DOG: 'dog',
  BOSS: 'boss',
  BOSS_PART: 'bossPart',
  ENEMY: 'enemy',
  FRIENDLY: 'friendly',
  NOTE: 'friendly',
  HOSTILE: 'hostile',
  HAZARD: 'hazard',
  MINE: 'hazard',
  PICKUP: 'pickup',
  DEBRIS: 'debris',
  TETHER: 'tether'
});

export const EVENT = Object.freeze({
  RESET: 'reset',
  MODE: 'mode',
  PHASE: 'phase',
  STAGE: 'stage',
  STAGE_START: 'stageStart',
  STAGE_CLEAR: 'stageClear',
  CROSSING: 'crossing',
  CAPTURE: 'capture',
  HOOK: 'hook',
  HOOK_ATTACH: 'hookAttach',
  HOOK_RELEASE: 'hookRelease',
  LAUNCH: 'launch',
  BOOST: 'boost',

  SPAWN: 'spawn',
  REMOVE: 'remove',
  WAVE: 'wave',
  ENEMY_SPAWN: 'enemySpawn',
  ENEMY_CHARGE: 'enemyCharge',
  ENEMY_FIRE: 'enemyFire',
  ENEMY_HIT: 'enemyHit',
  ENEMY_DESTROYED: 'enemyDestroyed',
  EXPLOSION: 'explosion',
  IMPACT: 'impact',

  SHOT: 'shot',
  NOTE: 'shot',
  PLUCK: 'pluck',
  HERO_HIT: 'heroHit',
  HERO_HEAL: 'heroHeal',
  DAMAGE: 'damage',
  SHIELD_HIT: 'shieldHit',
  SHIELD_BREAK: 'shieldBreak',
  GRAZE: 'graze',
  NEAR_MISS: 'graze',

  PICKUP_SPAWN: 'pickupSpawn',
  PICKUP: 'pickup',
  PICKUP_EXPIRED: 'pickupExpired',
  SCORE: 'score',
  COMBO: 'combo',
  COMBO_END: 'comboEnd',

  SPECIAL_READY: 'specialReady',
  SPECIAL: 'special',
  SPECIAL_START: 'specialStart',
  SPECIAL_PULSE: 'specialPulse',
  SPECIAL_END: 'specialEnd',

  DOG_WAKE: 'dogWake',
  DOG_BARK: 'dogBark',
  FETCH: 'fetch',
  FETCH_START: 'fetchStart',
  FETCH_HIT: 'fetchHit',
  FETCH_END: 'fetchEnd',

  TETHER_START: 'tetherStart',
  TETHER_BREAK: 'tetherBreak',
  MINE: 'mine',
  MINE_ARMED: 'mineArmed',

  BOSS_START: 'bossStart',
  BOSS_PHASE: 'bossPhase',
  BOSS_CHARGE: 'bossCharge',
  BOSS_FIRE: 'bossFire',
  BOSS_HIT: 'bossHit',
  BOSS_PART: 'bossPart',
  BOSS_PART_DESTROYED: 'bossPartDestroyed',
  BOSS_DESTROYED: 'bossDestroyed',
  SUN_RELEASE: 'sunRelease',

  VICTORY: 'victory',
  DEFEAT: 'defeat',
  RESTART: 'restart',
  EPILOGUE: 'epilogue'
});

function firstNumber(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function capacityOf(value, fallback) {
  const n = typeof value === 'object'
    ? value?.capacity ?? value?.max
    : value;

  return Math.max(1, Math.floor(
    Number.isFinite(n) ? n : fallback
  ));
}

function baseEntity(kind = '') {
  return {
    kind,
    type: '',
    id: 0,
    uid: 0,
    index: -1,
    generation: 0,
    handle: null,

    active: false,
    removed: false,
    visible: true,
    dead: false,
    destroyed: false,

    x: 0,
    y: 0,
    z: 0,
    px: 0,
    py: 0,
    pz: 0,
    prevX: 0,
    prevY: 0,
    prevZ: 0,

    vx: 0,
    vy: 0,
    vz: 0,
    ax: 0,
    ay: 0,

    angle: 0,
    prevAngle: 0,
    bank: 0,
    prevBank: 0,
    pitch: 0,
    prevPitch: 0,
    spin: 0,

    radius: 0.1,
    hitRadius: 0.1,
    grazeRadius: 0,
    scale: 1,
    viewScale: 1,

    hp: 1,
    maxHp: 1,
    health: 1,
    maxHealth: 1,

    age: 0,
    life: Infinity,
    ttl: Infinity,
    born: 0,
    delay: 0,

    damage: 0,
    invulnerable: 0,
    hitFlash: 0,
    shieldFlash: 0,

    state: 'idle',
    behavior: 'idle',
    phase: 0,
    phaseTime: 0,

    owner: null,
    target: null,
    source: null,
    partner: null,

    flags: 0,
    grazed: false,
    contacted: false,
    armed: true,

    charge: 0,
    telegraph: 0,
    seed: 0,

    _denseIndex: -1,
    _queryStamp: 0,
    _specialStamp: 0,
    _fetchStamp: 0
  };
}

function previousTransform(entity) {
  entity.px = entity.prevX = entity.x;
  entity.py = entity.prevY = entity.y;
  entity.pz = entity.prevZ = entity.z ?? 0;

  entity.prevAngle = entity.angle ?? 0;
  entity.prevBank = entity.bank ?? 0;
  entity.prevPitch = entity.pitch ?? 0;

  if (entity.kind === ENTITY_KIND.TETHER) {
    entity.pax = entity.ax;
    entity.pay = entity.ay;
    entity.pbx = entity.bx;
    entity.pby = entity.by;
  }
}

// Dense iteration and O(1) release. A slot's generation changes before
// re-use, so a shot cannot acquire a new target through a stale handle.
export function createPool(capacity, factory = () => ({})) {
  const maximum = capacityOf(capacity, 1);
  const slots = new Array(maximum);
  const defaults = new Array(maximum);
  const generations = new Uint32Array(maximum);
  const free = new Int32Array(maximum);

  const active = [];

  let freeCount = maximum;
  let highWater = 0;
  let rejected = 0;

  for (let i = 0; i < maximum; i++) {
    const object = factory(i) ?? {};

    slots[i] = object;
    defaults[i] = { ...object };

    object.index = i;
    object.active = false;
    object.removed = true;
    object._denseIndex = -1;

    free[i] = maximum - i - 1;
  }

  function acquire(spec = null) {
    if (freeCount === 0) {
      rejected++;
      return null;
    }

    const index = free[--freeCount];
    const object = slots[index];
    const baseline = defaults[index];

    for (const key in object) {
      if (!Object.prototype.hasOwnProperty.call(baseline, key)) {
        delete object[key];
      }
    }

    Object.assign(object, baseline);

    if (spec) Object.assign(object, spec);

    let generation = (generations[index] + 1) >>> 0;
    if (generation === 0) generation = 1;

    generations[index] = generation;

    object.index = index;
    object.generation = generation;
    object.active = true;
    object.removed = false;
    object._denseIndex = active.length;

    object.handle = {
      kind: object.kind,
      index,
      generation,
      id: object.id ?? 0
    };

    active.push(object);

    highWater = Math.max(highWater, active.length);

    return object;
  }

  function release(value) {
    const object = value?.handle && value.active != null
      ? value
      : get(value);

    if (!object || !object.active ||
      slots[object.index] !== object ||
      generations[object.index] !== object.generation) {
      return false;
    }

    const denseIndex = object._denseIndex;

    if (denseIndex < 0 || active[denseIndex] !== object) {
      return false;
    }

    const last = active.pop();

    if (last !== object) {
      active[denseIndex] = last;
      last._denseIndex = denseIndex;
    }

    object.active = false;
    object.removed = true;
    object._denseIndex = -1;

    free[freeCount++] = object.index;

    return true;
  }

  function get(handle, generation) {
    if (handle == null) return null;

    const index = typeof handle === 'number'
      ? handle : handle.index;

    if (!Number.isInteger(index) || index < 0 || index >= maximum) {
      return null;
    }

    const object = slots[index];

    if (!object.active) return null;

    const expected = generation ??
      (typeof handle === 'object' ? handle.generation : undefined);

    if (expected != null && object.generation !== expected) return null;

    if (typeof handle === 'object' && handle.id != null &&
      handle.id !== object.id) return null;

    return object;
  }

  function clear() {
    for (const object of active) {
      object.active = false;
      object.removed = true;
      object._denseIndex = -1;
    }

    active.length = 0;
    freeCount = maximum;

    for (let i = 0; i < maximum; i++) {
      free[i] = maximum - i - 1;
    }
  }

  function forEach(visitor) {
    for (let i = active.length - 1; i >= 0; i--) {
      visitor(active[i], i);
    }
  }

  return {
    capacity: maximum,
    slots,
    active,
    items: active,
    acquire,
    alloc: acquire,
    spawn: acquire,
    release,
    remove: release,
    get,
    resolve: get,
    clear,
    reset: clear,
    forEach,

    get size() { return active.length; },
    get count() { return active.length; },
    get available() { return freeCount; },
    get highWater() { return highWater; },
    get rejected() { return rejected; },

    [Symbol.iterator]() {
      return active[Symbol.iterator]();
    }
  };
}

// Event payloads are snapshots, never references to mutable pool slots.
// The queue is bounded even if a renderer misses several frames.
export function createEventQueue(capacity = 2048) {
  const maximum = capacityOf(capacity, 2048);
  const buffer = new Array(maximum);

  let head = 0;
  let length = 0;
  let sequence = 0;
  let dropped = 0;

  function push(type, payload = {}) {
    const event = typeof type === 'object' && type !== null
      ? { ...type }
      : { ...payload, type };

    event.sequence = ++sequence;

    if (length === maximum) {
      buffer[head] = undefined;
      head = (head + 1) % maximum;
      length--;
      dropped++;
    }

    buffer[(head + length) % maximum] = event;
    length++;

    return event;
  }

  function shift() {
    if (!length) return null;

    const event = buffer[head];
    buffer[head] = undefined;

    head = (head + 1) % maximum;
    length--;

    return event;
  }

  function drain(visitor) {
    const count = length;

    if (typeof visitor !== 'function') {
      const result = [];

      for (let i = 0; i < count; i++) result.push(shift());

      return result;
    }

    for (let i = 0; i < count; i++) {
      const event = shift();
      if (event) visitor(event);
    }

    return count;
  }

  function clear() {
    buffer.fill(undefined);
    head = 0;
    length = 0;
    sequence = 0;
    dropped = 0;
  }

  return {
    push,
    emit: push,
    shift,
    drain,
    clear,

    peek() { return length ? buffer[head] : null; },

    get length() { return length; },
    get size() { return length; },
    get capacity() { return maximum; },
    get dropped() { return dropped; },
    get sequence() { return sequence; }
  };
}

function normalizeBounds(source = PLAYFIELD) {
  const width = firstNumber(source.width, 11.2);
  const height = firstNumber(source.height, 6.4);

  const left = firstNumber(source.left, -width * 0.5);
  const right = firstNumber(source.right, width * 0.5);
  const bottom = firstNumber(source.bottom, -height * 0.5);
  const top = firstNumber(source.top, height * 0.5);

  const limits = source.heroBounds ??
    source.playerBounds ?? source.hero ?? {};

  return {
    width: right - left,
    height: top - bottom,
    halfWidth: (right - left) * 0.5,
    halfHeight: (top - bottom) * 0.5,
    left,
    right,
    bottom,
    top,

    heroLeft: firstNumber(
      limits.left, source.heroLeft, source.minX, left + 0.88
    ),

    heroRight: firstNumber(
      limits.right, source.heroRight, source.maxX, right - 1.55
    ),

    heroBottom: firstNumber(
      limits.bottom, source.heroBottom, source.minY, bottom + 0.91
    ),

    heroTop: firstNumber(
      limits.top, source.heroTop, source.maxY, top - 0.94
    )
  };
}

export function createHeroState() {
  const maxHp = firstNumber(
    HERO.maxHp, HERO.maxHP, HERO.maxHealth,
    HERO.health, HERO.hp, HERO.startingHealth, 6
  );

  const hp = clamp(firstNumber(
    HERO.startHp, HERO.startHealth, HERO.startingHealth, maxHp
  ), 1, maxHp);

  const x = firstNumber(
    HERO.startX, HERO.spawnX, HERO.start?.x,
    PLAYFIELD.startX, -3.38
  );

  const y = firstNumber(
    HERO.startY, HERO.spawnY, HERO.start?.y,
    PLAYFIELD.startY, -0.13
  );

  const radius = firstNumber(
    HERO.hitRadius, HERO.collisionRadius, HERO.radius, 0.245
  );

  const chargeMax = firstNumber(
    SPECIAL.maxCharge, SPECIAL.chargeMax, SPECIAL.capacity,
    SPECIAL.cost, 100
  );

  const hero = {
    ...baseEntity(ENTITY_KIND.HERO),

    id: -1,
    uid: -1,
    type: 'hollis',
    active: true,

    x, y,
    hp,
    maxHp,
    health: hp,
    maxHealth: maxHp,
    healthNormalized: hp / maxHp,

    radius,
    hitRadius: radius,

    grazeRadius: firstNumber(
      HERO.grazeRadius, HERO.nearMissRadius, radius + 0.37
    ),

    invulnerable: 0,
    invulnerability: 0,
    invulnerableTime: 0,
    impact: 0,
    recoil: 0,

    fireCooldown: 0,
    fireTimer: 0,
    fireHeld: false,
    shotIndex: 0,
    lastShotTime: -100,
    lastString: 0,
    lastNote: 67,
    picking: 0,

    aimX: 1,
    aimY: 0,
    aimAngle: 0,
    targetId: null,
    targetX: x + 4,
    targetY: y,

    muzzleX: x + 0.58,
    muzzleY: y + 0.34,

    charge: clamp(firstNumber(
      SPECIAL.initialCharge, SPECIAL.startCharge, 0
    ), 0, chargeMax),

    maxCharge: chargeMax,
    specialCharge: 0,
    specialReady: false,
    specialCooldown: 0,

    winding: 0,
    capo: 0,
    harmonyTime: 0,
    rapidTime: 0,

    speed: 0,
    thrust: 0,
    hover: 0,
    steeringX: 0,
    steeringY: 0,

    state: 'resting',
    behavior: 'resting'
  };

  hero.specialCharge = hero.charge;
  hero.specialReady = hero.charge >= chargeMax;

  previousTransform(hero);
  return hero;
}

export function createDogState() {
  const dog = {
    ...baseEntity(ENTITY_KIND.DOG),

    id: -2,
    uid: -2,
    type: 'clementine',
    active: true,

    state: 'sleep',
    behavior: 'sleep',
    mode: 'sleep',

    radius: 0.265,
    hitRadius: 0.265,

    x: -2.52,
    y: -0.53,
    z: 0.14,

    homeX: -2.52,
    homeY: -0.53,
    homeZ: 0.14,

    startX: 0,
    startY: 0,
    startZ: 0,

    endX: 0,
    endY: 0,
    endZ: 0,

    targetX: 0,
    targetY: 0,
    targetId: null,

    fetching: false,
    returning: false,
    attached: true,
    carrying: false,
    sleeping: true,

    fetchTime: 0,
    fetchProgress: 0,
    fetchDuration: 2.65,
    fetchCooldown: 0,
    fetchId: 0,
    fetchHits: 0,
    fetchRequested: false,

    barkTime: -100,
    bark: 0,
    excitement: 0,
    leap: 0,
    facing: 1,

    cableAX: 0,
    cableAY: 0,
    cableBX: 0,
    cableBY: 0
  };

  previousTransform(dog);
  return dog;
}

function bossPartData(id, index) {
  const source = BOSS.parts ?? BOSS.components ?? BOSS.hitRegions;
  let record;

  if (Array.isArray(source)) {
    record = source.find(item =>
      item?.id === id || item?.key === id || item?.type === id
    ) ?? source[index];
  } else {
    record = source?.[id] ??
      source?.[`${id}Drive`] ??
      source?.[id === 'upper' ? 'top' : id === 'lower' ? 'bottom' : 'core'];
  }

  if (typeof record === 'number') return { hp: record };

  return record ?? {};
}

function createBossPart(id, index) {
  const record = bossPartData(id, index);
  const core = id === 'core';

  const offset = record.offset ??
    record.position ?? record.localPosition;

  const ox = firstNumber(
    record.offsetX, record.ox, offset?.x, offset?.[0],
    record.x, core ? 0 : -0.964
  );

  const oy = firstNumber(
    record.offsetY, record.oy, offset?.y, offset?.[1],
    record.y, core ? 0 : id === 'upper' ? 1.354 : -1.354
  );

  const oz = firstNumber(
    record.offsetZ, record.oz, offset?.z, offset?.[2],
    core ? 0.503 : 0.445
  );

  const hp = firstNumber(
    record.hp, record.health, record.maxHp, record.maxHealth,
    core ? BOSS.coreHp : BOSS.driveHp,
    core ? BOSS.coreHealth : BOSS.driveHealth,
    core ? 42 : 20
  );

  const radius = firstNumber(
    record.hitRadius, record.radius,
    core ? BOSS.coreRadius : BOSS.driveRadius,
    core ? 0.66 : 0.443
  );

  return {
    ...baseEntity(ENTITY_KIND.BOSS_PART),

    id,
    key: id,
    type: id,
    uid: -10 - index,
    index,

    active: true,
    destroyed: false,
    detached: false,
    vulnerable: false,
    exposed: false,

    hp,
    maxHp: hp,
    health: hp,
    maxHealth: hp,
    healthNormalized: 1,

    baseHp: hp,
    radius,
    hitRadius: radius,

    ox, oy, oz,
    offsetX: ox,
    offsetY: oy,
    offsetZ: oz,

    x: ox,
    y: oy,
    z: oz,

    charge: 0,
    hitFlash: 0,
    destroyedAt: -1
  };
}

export function createBossState() {
  const parts = [
    createBossPart('upper', 0),
    createBossPart('lower', 1),
    createBossPart('core', 2)
  ];

  parts.upper = parts[0];
  parts.lower = parts[1];
  parts.core = parts[2];

  const hp = parts.reduce((sum, part) => sum + part.hp, 0);

  const boss = {
    ...baseEntity(ENTITY_KIND.BOSS),

    id: -3,
    uid: -3,
    type: 'deedholder',
    name: 'THE DEEDHOLDER',

    active: false,
    visible: false,
    present: false,

    x: firstNumber(BOSS.startX, BOSS.entryX, 6.71),
    y: firstNumber(BOSS.startY, BOSS.entryY, -1.18),
    z: -0.32,

    radius: firstNumber(BOSS.radius, 3.35),
    hitRadius: firstNumber(BOSS.hitRadius, 2.75),

    parts,
    components: parts,
    upper: parts[0],
    lower: parts[1],
    core: parts[2],
    drives: [parts[0], parts[1]],

    hp,
    maxHp: hp,
    health: hp,
    maxHealth: hp,
    healthNormalized: 1,

    phase: 'approach',
    phaseIndex: 0,
    phaseTime: 0,
    state: 'approach',
    behavior: 'approach',

    encounterTime: 0,
    attackTimer: 0,
    attackIndex: 0,
    attackType: '',
    attackPart: 'upper',
    attackCharge: 0,
    aimX: -1,
    aimY: 0,

    approachProgress: 0,
    entryProgress: 0,
    aggression: 0,
    irisOpen: 0.4,

    coreExposed: false,
    vulnerable: false,
    shielded: true,

    destructionElapsed: 0,
    deathTimeElapsed: 0,
    destroyedAt: -1,
    breakingApart: false,
    defeated: false,

    sunReleased: false,
    failure: 0,
    spin: 0,
    visualScale: 1
  };

  previousTransform(boss);

  for (const part of parts) {
    part.x += boss.x;
    part.y += boss.y;
    part.z += boss.z;
    previousTransform(part);
  }

  return boss;
}

function createSpecialState() {
  return {
    active: false,
    id: 0,
    age: 0,
    duration: 0,
    cooldown: 0,
    progress: 0,
    radius: 0,
    previousRadius: 0,
    maxRadius: 0,
    x: 0,
    y: 0,
    strength: 0,
    released: false,
    pulseCount: 0,
    hits: 0,
    charge: 0,
    ready: false,
    timeScale: 1
  };
}

function createStats() {
  return {
    shots: 0,
    notes: 0,
    hits: 0,
    kills: 0,
    enemiesSpawned: 0,
    pickups: 0,
    damageTaken: 0,
    grazes: 0,
    specials: 0,
    dogHits: 0,
    chains: 0,
    maxCombo: 0,
    score: 0,
    stagesCleared: 0,
    bossParts: 0
  };
}

const POOL_KINDS = [
  ENTITY_KIND.ENEMY,
  ENTITY_KIND.FRIENDLY,
  ENTITY_KIND.HOSTILE,
  ENTITY_KIND.HAZARD,
  ENTITY_KIND.PICKUP,
  ENTITY_KIND.DEBRIS,
  ENTITY_KIND.TETHER
];

function makePools(config) {
  const custom = config.pools ?? {};
  const pools = {};

  const sizes = {
    enemy: capacityOf(
      custom.enemy ?? custom.enemies ??
      POOLS.enemies ?? POOLS.enemy, 112
    ),

    friendly: capacityOf(
      custom.friendly ?? custom.notes ??
      POOLS.friendly ?? POOLS.notes ?? POOLS.playerShots, 256
    ),

    hostile: capacityOf(
      custom.hostile ?? custom.enemyShots ??
      POOLS.hostile ?? POOLS.enemyShots ?? POOLS.hostileShots, 448
    ),

    hazard: capacityOf(
      custom.hazard ?? custom.hazards ??
      POOLS.hazards ?? POOLS.mines, 96
    ),

    pickup: capacityOf(
      custom.pickup ?? custom.pickups ?? POOLS.pickups, 48
    ),

    debris: capacityOf(
      custom.debris ?? POOLS.debris ?? POOLS.fragments, 128
    ),

    tether: capacityOf(
      custom.tether ?? custom.tethers ?? POOLS.tethers, 48
    )
  };

  for (const kind of POOL_KINDS) {
    pools[kind] = createPool(sizes[kind], () => baseEntity(kind));
  }

  pools.enemies = pools.enemy;
  pools.notes = pools.friendly;
  pools.playerShots = pools.friendly;
  pools.enemyShots = pools.hostile;
  pools.hazards = pools.hazard;
  pools.pickups = pools.pickup;
  pools.tethers = pools.tether;

  return pools;
}

export function createSimulationState(config = {}) {
  const pools = makePools(config);

  const state = {
    config,
    mode: config.mode ?? 'director',
    seed: config.seed ?? GAME.directorSeed,
    rng: null,
    random: null,
    streams: null,

    bounds: normalizeBounds(config.bounds ?? PLAYFIELD),
    pools,
    poolKinds: POOL_KINDS,
    byId: new Map(),

    enemies: pools.enemy.active,
    opponents: pools.enemy.active,
    friendly: pools.friendly.active,
    notes: pools.friendly.active,
    playerShots: pools.friendly.active,
    hostile: pools.hostile.active,
    enemyShots: pools.hostile.active,
    hazards: pools.hazard.active,
    mines: pools.hazard.active,
    pickups: pools.pickup.active,
    debris: pools.debris.active,
    tethers: pools.tether.active,

    hero: createHeroState(),
    dog: createDogState(),
    boss: createBossState(),
    special: createSpecialState(),

    events: createEventQueue(
      config.eventCapacity ?? POOLS.events ?? 4096
    ),

    stats: createStats(),
    contacts: [],
    nextId: 1,
    epoch: 0,
    tick: 0,
    stepDt: GAME.fixedStep,

    time: 0,
    simulationTime: 0,
    presentationTime: 0,
    directorTime: 0,
    previousDirectorTime: 0,
    elapsed: 0,
    runTime: 0,

    stage: 1,
    stageId: 1,
    stageTime: 0,
    stageElapsed: 0,
    stageProgress: 0,
    stageDuration: 0,
    stageStartTime: 0,
    stageSimulationTime: 0,

    phase: 'title',
    previousPhase: '',
    phaseTime: 0,
    phaseProgress: 0,

    cue: null,
    cueId: '',
    cueProgress: 0,

    paused: false,
    finished: false,
    victory: false,
    defeat: false,

    flight: 0,
    speed: 0,
    speedNormalized: 0,
    travelDistance: 0,
    previousTravelDistance: 0,
    distance: 0,

    score: 0,
    combo: 0,
    comboTime: 0,
    comboTimer: 0,
    comboMultiplier: 1,
    bestCombo: 0,
    lastKillTime: -100,

    difficulty: 1,
    waveIndex: 0,
    wavesRemaining: 0,
    encounterComplete: false,

    hookState: 'hidden',
    hookProgress: 0,
    hookReleased: false,
    launchProgress: 0,

    fetchTriggered: false,
    specialTriggered: false,
    bossStarted: false,
    bossDestroyed: false,
    sunReleased: false,

    timeScale: 1,
    pendingStage: 0,
    transitionTime: 0,
    restartTimer: 0,
    lastCommand: null,

    emit(type, payload = {}) {
      return this.events.push(type, {
        time: this.time,
        simulationTime: this.time,
        presentationTime: this.presentationTime,
        tick: this.tick,
        stage: this.stage,
        phase: this.phase,
        ...payload
      });
    }
  };

  state.player = state.hero;
  state.clementine = state.dog;

  resetSimulationState(state, state.seed);

  return state;
}

function canonicalKind(kind) {
  switch (kind) {
    case 'enemies':
    case 'opponent':
      return ENTITY_KIND.ENEMY;

    case 'note':
    case 'notes':
    case 'playerShot':
    case 'playerShots':
      return ENTITY_KIND.FRIENDLY;

    case 'enemyShot':
    case 'enemyShots':
    case 'bullet':
      return ENTITY_KIND.HOSTILE;

    case 'mine':
    case 'hazards':
      return ENTITY_KIND.HAZARD;

    case 'pickups':
      return ENTITY_KIND.PICKUP;

    case 'tethers':
    case 'cable':
      return ENTITY_KIND.TETHER;

    default:
      return kind;
  }
}

export function spawnEntity(state, kind, spec = {}) {
  const key = canonicalKind(kind);
  const pool = state.pools[key];

  if (!pool) {
    throw new RangeError(`Unknown simulation entity kind: ${String(kind)}`);
  }

  const object = pool.acquire(spec);
  if (!object) return null;

  object.kind = key;
  object.id = state.nextId++;
  object.uid = object.id;
  object.handle.kind = key;
  object.handle.id = object.id;
  object.handle.epoch = state.epoch;

  object.born = state.time;
  object.age = spec.age ?? 0;

  object.x = firstNumber(spec.x, spec.position?.x, spec.position?.[0], 0);
  object.y = firstNumber(spec.y, spec.position?.y, spec.position?.[1], 0);
  object.z = firstNumber(spec.z, spec.position?.z, spec.position?.[2], 0);

  object.vx = firstNumber(spec.vx, spec.velocity?.x, 0);
  object.vy = firstNumber(spec.vy, spec.velocity?.y, 0);
  object.vz = firstNumber(spec.vz, spec.velocity?.z, 0);

  object.radius = firstNumber(spec.radius, spec.hitRadius, object.radius);
  object.hitRadius = firstNumber(spec.hitRadius, object.radius);

  object.hp = firstNumber(spec.hp, spec.health, object.hp);
  object.maxHp = firstNumber(
    spec.maxHp, spec.maxHealth, spec.maxHP, object.hp
  );

  object.health = object.hp;
  object.maxHealth = object.maxHp;

  object.life = spec.life ?? spec.ttl ?? Infinity;
  object.ttl = object.life;

  object.seed = spec.seed ?? hash32(
    state.seed ^ Math.imul(object.id, 0x9e3779b9)
  );

  object.behavior = spec.behavior ?? spec.state ?? object.behavior;
  object.state = spec.state ?? object.behavior;

  object.active = true;
  object.removed = false;
  object.dead = false;
  object.destroyed = false;

  previousTransform(object);

  state.byId.set(object.id, object);

  return object;
}

export function removeEntity(state, entity) {
  const object = entity?.active != null
    ? entity : resolveHandle(state, entity);

  if (!object || !object.active) return false;

  const pool = state.pools[object.kind];
  if (!pool || state.byId.get(object.id) !== object) return false;

  state.byId.delete(object.id);

  return pool.release(object);
}

export function resolveHandle(state, handle) {
  if (handle == null) return null;

  if (typeof handle === 'number') {
    if (handle === -1) return state.hero;
    if (handle === -2) return state.dog;
    if (handle === -3) return state.boss;

    return state.byId.get(handle) ?? null;
  }

  if (typeof handle === 'string') {
    if (handle === 'hero') return state.hero;
    if (handle === 'dog') return state.dog;
    if (handle === 'boss') return state.boss;

    return state.boss.parts.find(part => part.id === handle) ?? null;
  }

  if (handle.epoch != null && handle.epoch !== state.epoch) return null;

  if (handle.kind === ENTITY_KIND.BOSS_PART) {
    return state.boss.parts.find(part => part.id === handle.id) ?? null;
  }

  if (handle.kind === ENTITY_KIND.HERO) return state.hero;
  if (handle.kind === ENTITY_KIND.DOG) return state.dog;
  if (handle.kind === ENTITY_KIND.BOSS) return state.boss;

  if (handle.kind != null && handle.index != null) {
    return state.pools[canonicalKind(handle.kind)]?.get(handle) ?? null;
  }

  if (handle.id != null) return resolveHandle(state, handle.id);
  return null;
}

export function beginSimulationStep(state) {
  state.tick++;
  state.previousTravelDistance = state.travelDistance;
  state.previousDirectorTime = state.directorTime;

  previousTransform(state.hero);
  previousTransform(state.dog);
  previousTransform(state.boss);

  for (const part of state.boss.parts) previousTransform(part);

  state.special.previousRadius = state.special.radius;

  for (const kind of POOL_KINDS) {
    const active = state.pools[kind].active;

    for (let i = 0; i < active.length; i++) {
      previousTransform(active[i]);
    }
  }

  state.contacts.length = 0;

  return state;
}

function replaceState(target, source) {
  for (const key of Object.keys(target)) {
    if (!(key in source)) delete target[key];
  }

  Object.assign(target, source);
  return target;
}

export function resetSimulationState(state, seed = state.seed) {
  state.seed = (seed ?? GAME.seed) >>> 0;
  state.rng = createRandom(state.seed);
  state.random = state.rng;

  state.streams = {
    encounters: state.rng.fork('encounters'),
    combat: state.rng.fork('combat'),
    pickups: state.rng.fork('pickups'),
    debris: state.rng.fork('debris'),
    boss: state.rng.fork('deedholder')
  };

  for (const kind of POOL_KINDS) state.pools[kind].clear();

  state.byId.clear();
  state.events.clear();
  state.contacts.length = 0;

  replaceState(state.hero, createHeroState());
  replaceState(state.dog, createDogState());
  replaceState(state.boss, createBossState());
  replaceState(state.special, createSpecialState());
  replaceState(state.stats, createStats());

  state.player = state.hero;
  state.clementine = state.dog;

  state.epoch++;
  state.nextId = 1;
  state.tick = 0;

  state.time = 0;
  state.simulationTime = 0;
  state.presentationTime = 0;
  state.directorTime = 0;
  state.previousDirectorTime = 0;
  state.elapsed = 0;
  state.runTime = 0;

  state.stage = 1;
  state.stageId = 1;
  state.stageTime = 0;
  state.stageElapsed = 0;
  state.stageProgress = 0;
  state.stageDuration = 0;
  state.stageStartTime = 0;
  state.stageSimulationTime = 0;

  state.phase = 'title';
  state.previousPhase = '';
  state.phaseTime = 0;
  state.phaseProgress = 0;

  state.cue = null;
  state.cueId = '';
  state.cueProgress = 0;

  state.paused = false;
  state.finished = false;
  state.victory = false;
  state.defeat = false;

  state.flight = 0;
  state.speed = 0;
  state.speedNormalized = 0;
  state.travelDistance = 0;
  state.previousTravelDistance = 0;
  state.distance = 0;

  state.score = 0;
  state.combo = 0;
  state.comboTime = 0;
  state.comboTimer = 0;
  state.comboMultiplier = 1;
  state.bestCombo = 0;
  state.lastKillTime = -100;

  state.difficulty = 1;
  state.waveIndex = 0;
  state.wavesRemaining = 0;
  state.encounterComplete = false;

  state.hookState = 'hidden';
  state.hookProgress = 0;
  state.hookReleased = false;
  state.launchProgress = 0;

  state.fetchTriggered = false;
  state.specialTriggered = false;
  state.bossStarted = false;
  state.bossDestroyed = false;
  state.sunReleased = false;

  state.timeScale = 1;
  state.pendingStage = 0;
  state.transitionTime = 0;
  state.restartTimer = 0;
  state.lastCommand = null;

  state.special.charge = state.hero.charge;
  state.special.ready = state.hero.specialReady;

  return state;
}

function interpolateAngle(a, b, alpha) {
  const difference = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + difference * alpha;
}

// Public render records are flat and can be reused by the snapshot writer.
// Handles are immutable for a slot's lifetime and safe to copy by reference.
export function interpolateEntity(entity, alpha = 1, out = {}) {
  const t = saturate(alpha);

  for (const key in entity) {
    if (key[0] === '_') continue;

    const value = entity[key];

    if (value == null || typeof value !== 'object' ||
      key === 'handle' || key === 'owner' ||
      key === 'target' || key === 'partner') {
      out[key] = value;
    }
  }

  out.x = lerp(entity.px ?? entity.x, entity.x, t);
  out.y = lerp(entity.py ?? entity.y, entity.y, t);
  out.z = lerp(entity.pz ?? entity.z ?? 0, entity.z ?? 0, t);

  out.angle = interpolateAngle(
    entity.prevAngle ?? entity.angle ?? 0,
    entity.angle ?? 0,
    t
  );

  out.bank = lerp(entity.prevBank ?? 0, entity.bank ?? 0, t);
  out.pitch = lerp(entity.prevPitch ?? 0, entity.pitch ?? 0, t);

  if (entity.kind === ENTITY_KIND.TETHER) {
    out.ax = lerp(entity.pax ?? entity.ax, entity.ax, t);
    out.ay = lerp(entity.pay ?? entity.ay, entity.ay, t);
    out.bx = lerp(entity.pbx ?? entity.bx, entity.bx, t);
    out.by = lerp(entity.pby ?? entity.by, entity.by, t);
  }

  if (Number.isFinite(entity.hp) && entity.maxHp > 0) {
    out.health = entity.hp;
    out.maxHealth = entity.maxHp;
    out.healthNormalized = saturate(entity.hp / entity.maxHp);
  }

  return out;
}