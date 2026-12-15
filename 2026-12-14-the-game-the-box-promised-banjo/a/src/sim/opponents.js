import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, createRandom, hash32
} from '../core/math.js';

import {
  GAME, PLAYFIELD, ENEMY, ENEMY_TYPES,
  NOTES, BOSS, getDifficulty
} from '../data/game.js';

import {
  STAGES, FORMATIONS, BOSS_PHASES,
  getStage, getEncounterList, expandFormation
} from '../data/route.js';

import {
  ENTITY_KIND, EVENT,
  createBossState, spawnEntity, removeEntity, resolveHandle
} from './entities.js';

const TYPES = [
  'needle', 'clasp', 'ledger', 'bell', 'suture', 'crown'
];

const DEFAULTS = {
  needle: {
    hp: 1, radius: 0.226, speed: 4.76,
    score: 110, fireInterval: 1.43,
    projectileSpeed: 4.15, damage: 1, windup: 0.29
  },

  clasp: {
    hp: 3, radius: 0.293, speed: 2.78,
    score: 210, fireInterval: 2.17,
    projectileSpeed: 4.31, damage: 1, windup: 0.47
  },

  ledger: {
    hp: 4, radius: 0.337, speed: 1.76,
    score: 320, fireInterval: 1.77,
    projectileSpeed: 3.61, damage: 1, windup: 0.51
  },

  bell: {
    hp: 5, radius: 0.34, speed: 1.81,
    score: 370, fireInterval: 1.36,
    projectileSpeed: 3.07, damage: 1, windup: 0.41
  },

  suture: {
    hp: 2, radius: 0.244, speed: 2.53,
    score: 240, fireInterval: 1.63,
    projectileSpeed: 3.91, damage: 1, windup: 0.36
  },

  crown: {
    hp: 7, radius: 0.401, speed: 1.51,
    score: 550, fireInterval: 1.72,
    projectileSpeed: 3.51, damage: 1, windup: 0.56
  }
};

const AIM = { x: -1, y: 0, angle: Math.PI };
const TARGET = { x: 0, y: 0 };

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function typeName(value) {
  if (typeof value === 'object' && value) {
    value = value.type ?? value.enemyType ??
      value.key ?? value.enemy ?? value.id;
  }

  if (typeof value === 'number') {
    const item = Array.isArray(ENEMY_TYPES)
      ? ENEMY_TYPES[value] : null;

    value = typeof item === 'string'
      ? item : item?.key ?? item?.type ?? TYPES[value];
  }

  const key = String(value ?? 'needle').toLowerCase();

  if (TYPES.includes(key)) return key;

  for (const type of TYPES) {
    if (key.includes(type)) return type;
  }

  return 'needle';
}

function enemyData(type) {
  if (Array.isArray(ENEMY)) {
    return ENEMY.find(item =>
      item.type === type || item.key === type || item.id === type
    ) ?? {};
  }

  return ENEMY[type] ??
    ENEMY[type.toUpperCase()] ??
    ENEMY.types?.[type] ?? {};
}

function difficultyValue(state, field, fallback = 1) {
  const value = state.difficulty;

  if (typeof value === 'number') {
    return clamp(value, 0.45, 3.5);
  }

  if (!value) return fallback;

  const fields = {
    health: ['health', 'hp', 'healthScale', 'hpScale'],
    speed: ['speed', 'speedScale', 'enemySpeed'],
    fire: ['fire', 'fireScale', 'fireRate', 'fireRateScale'],
    projectile: ['projectileSpeed', 'bulletSpeed', 'shotSpeed'],
    damage: ['damage', 'damageScale']
  };

  for (const key of fields[field] ?? [field]) {
    if (Number.isFinite(value[key])) return value[key];
  }

  return fallback;
}

function waveTime(spec) {
  if (Array.isArray(spec)) return number(spec[0], 0);

  return Math.max(0, number(
    spec.time, spec.at, spec.t, spec.start,
    spec.delayFromStage, spec.offsetTime, 0
  ));
}

function waveSpec(spec) {
  if (!Array.isArray(spec)) return spec;

  return {
    time: spec[0],
    type: spec[1],
    formation: spec[2],
    count: spec[3],
    y: spec[4],
    ...(typeof spec[5] === 'object' ? spec[5] : {})
  };
}

function fallbackWaves(stage, mode) {
  const director = mode === 'director';

  const duration = director
    ? [14, 14, 8][stage - 1]
    : getStage(stage)?.duration ?? 36;

  const patterns = [
    ['needle', 'clasp', 'needle', 'ledger', 'bell'],
    ['suture', 'needle', 'bell', 'ledger', 'clasp', 'crown'],
    ['crown', 'needle', 'suture', 'bell', 'clasp', 'ledger']
  ][stage - 1];

  const interval = director ? (stage === 3 ? 0.69 : 1.31) : 2.13;
  const waves = [];

  for (let i = 0; i * interval < duration - 0.65; i++) {
    const type = patterns[i % patterns.length];

    waves.push({
      time: 0.04 + i * interval,
      type,
      formation: ['wedge', 'arc', 'line', 'stagger'][i % 4],
      count: type === 'crown' ? 2 :
        type === 'suture' ? 4 :
          stage === 3 ? 6 : 3 + i % 3,
      y: Math.sin(i * 1.73) * 0.83,
      spacing: 0.63
    });
  }

  return waves;
}

function formationFallback(spec, seed) {
  const rng = createRandom(seed);

  const formation = typeof spec.formation === 'string'
    ? spec.formation.toLowerCase()
    : spec.pattern ?? spec.shape ?? 'wedge';

  const configured = FORMATIONS?.[formation];

  const members = spec.members ?? spec.units ??
    spec.ships ?? spec.enemies;

  const count = Math.max(1, Math.floor(number(
    spec.count, spec.size, spec.quantity,
    Array.isArray(members) ? members.length : undefined,
    configured?.count, 3
  )));

  const spacing = number(
    spec.spacing, spec.spacingY, spec.dy,
    configured?.spacing, 0.67
  );

  const center = number(
    spec.y, spec.centerY, spec.lane, spec.baseY, 0
  );

  const types = spec.types ?? spec.mix;
  const result = [];

  for (let i = 0; i < count; i++) {
    const q = i - (count - 1) * 0.5;
    let x = Math.abs(q) * 0.31;
    let y = q * spacing;
    let delay = 0;

    switch (formation) {
      case 'line':
      case 'column':
      case 'wall':
        x = 0;
        break;

      case 'arc':
      case 'crescent':
        x = Math.cos(q / count * Math.PI) * 0.97;
        break;

      case 'stagger':
      case 'stair':
      case 'diagonal':
        x = i * 0.41;
        break;

      case 'swarm':
      case 'scatter':
        x = rng.range(0, 1.87);
        y = rng.range(-2.31, 2.31);
        delay = rng.range(0, 0.25);
        break;

      case 'train':
      case 'stream':
        x = i * 0.73;
        y = Math.sin(i * 1.7) * 0.67;
        break;

      case 'pair':
      case 'pincer':
        x = Math.floor(i / 2) * 0.64;
        y = (i % 2 ? 1 : -1) *
          (0.79 + Math.floor(i / 2) * spacing);
        break;

      case 'ring':
      case 'circle': {
        const a = i / count * TAU;
        x = 0.87 + Math.cos(a) * 0.87;
        y = Math.sin(a) * 1.71;
        break;
      }
    }

    const member = members?.[i];

    result.push({
      type: typeof member === 'string' ? member :
        member?.type ?? types?.[i % types.length] ??
        spec.type ?? spec.enemy ?? 'needle',

      x: number(spec.x, spec.spawnX, PLAYFIELD.right + 0.37) + x,
      y: center + y,
      delay: delay + i * number(spec.stagger, spec.interval, 0),
      ...(typeof member === 'object' ? member : {})
    });
  }

  return result;
}

function expandedMembers(spec, seed) {
  const explicit = spec.members ?? spec.units ??
    spec.ships ?? spec.enemies;

  if (Array.isArray(explicit) && explicit.length &&
    explicit.every(item => typeof item === 'object' &&
      (item.x != null || item.y != null ||
        item.offsetX != null || item.offsetY != null))) {
    return explicit;
  }

  if (!spec._localFormation && typeof expandFormation === 'function') {
    const result = expandFormation(spec, seed);

    const list = Array.isArray(result)
      ? result
      : result?.members ?? result?.ships ??
        result?.units ?? result?.enemies ?? result?.positions;

    if (Array.isArray(list) && list.length) return list;
  }

  return formationFallback(spec, seed);
}

function createOpponent(state, type, member, spec, index, count, seed) {
  const data = enemyData(type);
  const defaults = DEFAULTS[type];

  const rng = createRandom(seed);
  const b = state.bounds;

  const hpScale = clamp(
    difficultyValue(state, 'health'), 0.67, 2.8
  );

  const baseHp = number(
    member.hp, spec.hp, data.hp,
    data.health, data.maxHp, defaults.hp
  );

  const hp = Math.max(1, Math.round(
    baseHp * number(spec.hpScale, 1) * hpScale
  ));

  const radius = number(
    member.hitRadius, member.radius,
    data.hitRadius, data.radius,
    data.collisionRadius, defaults.radius
  );

  const speed = Math.max(0.25, number(
    member.speed, spec.speed, data.speed,
    data.cruiseSpeed, data.moveSpeed, defaults.speed
  ) * number(spec.speedScale, 1) *
    clamp(difficultyValue(state, 'speed'), 0.6, 2.1));

  const explicitX = number(
    member.x, member.spawnX, member.position?.x,
    member.position?.[0],
    number(spec.x, spec.spawnX, b.right + 0.47) +
      number(member.offsetX, member.dx, 0)
  );

  const explicitY = number(
    member.y, member.spawnY, member.position?.y,
    member.position?.[1],
    number(spec.y, spec.centerY, spec.lane, 0) +
      number(member.offsetY, member.dy, 0)
  );

  const x = clamp(explicitX, b.left - 2, b.right + 8);
  const y = clamp(explicitY, b.bottom + 0.24, b.top - 0.24);

  const delay = Math.max(0, number(
    member.delay, member.timeOffset,
    member.spawnDelay, member.offsetTime,
    index * number(spec.stagger, 0)
  ));

  const centerX = number(
    member.targetX, member.holdX, member.entryX,
    spec.targetX, spec.holdX,
    type === 'needle' ? 2.97 :
      type === 'clasp' ? 2.59 :
        type === 'suture' ? 3.15 : 3.74
  );

  const centerY = clamp(number(
    member.targetY, member.holdY,
    member.laneY, member.baseY, y
  ), b.bottom + 0.38, b.top - 0.38);

  const interval = Math.max(0.23, number(
    member.fireInterval, spec.fireInterval,
    data.fireInterval, data.cooldown, data.shotInterval,
    defaults.fireInterval
  ) / clamp(difficultyValue(state, 'fire'), 0.55, 2.5));

  const projectileSpeed = Math.max(0.5, number(
    data.projectileSpeed, data.bulletSpeed,
    data.shotSpeed, defaults.projectileSpeed
  ) * clamp(difficultyValue(state, 'projectile'), 0.6, 2.1));

  const shield = type === 'ledger'
    ? Math.max(1, number(data.shieldHp, data.shieldHP,
        data.shieldHealth, data.shield, 3))
    : 0;

  const enemy = spawnEntity(state, ENTITY_KIND.ENEMY, {
    type,
    x, y,
    z: number(member.z, spec.z, rng.range(-0.11, 0.07)),

    vx: -speed,
    vy: 0,

    hp,
    maxHp: hp,
    radius,
    hitRadius: radius,

    life: number(member.life, spec.life, data.life, 14),
    delay,
    visible: delay <= 0,
    collidable: delay <= 0,

    speed,
    baseSpeed: speed,
    projectileSpeed,
    damage: number(data.damage, data.contactDamage, defaults.damage),
    shotDamage: number(data.shotDamage, data.projectileDamage, 1),
    score: number(member.score, data.score, data.points, defaults.score),

    phaseOffset: rng.angle(),
    phaseTime: 0,
    seed,

    state: 'entry',
    behavior: 'entry',
    aiState: 'entry',

    startX: x,
    startY: y,
    baseX: centerX + rng.range(-0.19, 0.19),
    baseY: centerY,
    laneY: centerY,

    entryDuration: clamp(number(
      member.entryDuration, spec.entryDuration,
      data.entryDuration,
      Math.abs(x - centerX) / Math.max(3.9, speed * 1.42)
    ), 0.27, 1.57),

    entryProgress: 0,
    entryBend: rng.signed() * 0.76,

    fireInterval: interval,
    fireTimer: number(
      member.fireDelay, spec.fireDelay,
      data.firstShot, interval * rng.range(0.36, 0.91)
    ),

    windup: number(data.windup, data.telegraph, defaults.windup),
    telegraph: 0,
    attackIndex: 0,
    aimX: -1,
    aimY: 0,

    amplitude: number(
      member.amplitude, spec.amplitude,
      data.amplitude, rng.range(0.31, 0.83)
    ),

    frequency: number(
      member.frequency, spec.frequency,
      data.frequency, rng.range(1.17, 2.19)
    ),

    formationId: spec.id ?? spec.waveId ?? state.waveIndex,
    formationIndex: index,
    formationCount: count,
    formation: spec.formation ?? spec.pattern ?? 'wedge',

    pattern: member.pattern ?? spec.behavior ?? spec.pattern ?? '',
    side: member.side ?? (index % 2 ? -1 : 1),

    drop: member.drop ?? member.pickup ?? spec.drop ?? spec.pickup ?? null,
    dropChance: number(
      member.dropChance, spec.dropChance,
      data.dropChance, -1
    ),

    shield,
    maxShield: shield,
    shieldHP: shield,
    shieldActive: shield > 0,
    shielded: shield > 0,
    shieldCooldown: 0,
    shieldRadius: number(data.shieldRadius, radius * 1.37, 0.51),
    shieldHalfAngle: number(data.shieldHalfAngle, 1.08),

    jawOpen: 0.64,
    closure: 0,
    fold: 0.19,
    podsRemaining: number(data.pods, data.mineCount, 6),

    tetherActive: false,
    tetherId: null,
    partner: null,
    linked: false,

    holdDuration: number(
      member.holdDuration, spec.holdDuration,
      data.holdDuration,
      type === 'needle' ? 0.41 :
        type === 'clasp' ? 1.07 :
          type === 'crown' ? 4.87 : 3.51
    ),

    targetable: true,
    spawnScale: delay > 0 ? 0.01 : 1,
    modelScale: number(member.modelScale, spec.modelScale, 1)
  });

  if (!enemy) return null;

  state.stats.enemiesSpawned++;

  if (delay <= 0) {
    state.emit(EVENT.ENEMY_SPAWN, {
      id: enemy.id,
      entityId: enemy.id,
      enemyType: type,
      x, y,
      z: enemy.z,
      formationId: enemy.formationId
    });
  }

  return enemy;
}

function connectSutures(state, a, b) {
  if (!a || !b || a === b) return null;

  const tether = spawnEntity(state, ENTITY_KIND.TETHER, {
    type: 'suture',
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,

    ax: a.x,
    ay: a.y,
    bx: b.x,
    by: b.y,

    pax: a.x,
    pay: a.y,
    pbx: b.x,
    pby: b.y,

    a: a.handle,
    b: b.handle,
    owner: a.handle,
    partner: b.handle,

    aId: a.id,
    bId: b.id,
    radius: 0.049,
    hitRadius: 0.049,

    armed: false,
    damage: 1,
    warmup: 0.61,
    charge: 0,
    broken: false,
    visible: false,
    life: 12
  });

  if (!tether) return null;

  a.partner = b.handle;
  b.partner = a.handle;

  a.tetherId = b.tetherId = tether.id;
  a.linked = b.linked = true;

  return tether;
}

export function spawnFormation(state, source) {
  const spec = waveSpec(source);

  if (!spec) return [];

  const seed = spec.seed ?? hash32(
    state.seed ^
    Math.imul(state.stage, 0x6d2b79f5) ^
    Math.imul(state.waveIndex + 1, 0x9e3779b9)
  );

  const members = expandedMembers(spec, seed);
  const spawned = [];
  const sutures = [];

  for (let i = 0; i < members.length; i++) {
    const raw = members[i];

    let member;

    if (Array.isArray(raw)) {
      member = typeof raw[0] === 'string'
        ? { type: raw[0], x: raw[1], y: raw[2], delay: raw[3] }
        : { x: raw[0], y: raw[1], delay: raw[2] };
    } else if (typeof raw === 'string') {
      member = { type: raw };
    } else {
      member = raw ?? {};
    }

    const mix = spec.types ?? spec.mix;

    const type = typeName(
      member.type ?? member.enemyType ?? member.enemy ??
      member.kind ?? mix?.[i % mix.length] ??
      spec.enemyType ?? spec.enemy ?? spec.type ??
      spec.unit ?? 'needle'
    );

    const enemy = createOpponent(
      state, type, member, spec, i, members.length,
      hash32(seed ^ Math.imul(i + 1, 0x85ebca6b))
    );

    if (!enemy) break;

    spawned.push(enemy);

    if (enemy.type === 'suture') sutures.push(enemy);
  }

  for (let i = 0; i + 1 < sutures.length; i += 2) {
    connectSutures(state, sutures[i], sutures[i + 1]);
  }

  if (sutures.length % 2 === 1) {
    const last = sutures[sutures.length - 1];

    const existing = state.enemies.find(enemy =>
      enemy !== last && enemy.type === 'suture' &&
      enemy.active && !enemy.partner
    );

    if (existing) connectSutures(state, existing, last);
  }

  state.emit(EVENT.WAVE, {
    index: state.waveIndex,
    waveId: spec.id ?? state.waveIndex,
    formation: spec.formation ?? spec.pattern ?? 'wedge',
    count: spawned.length,
    enemyType: spawned[0]?.type ?? typeName(spec.type),
    seed
  });

  return spawned;
}

export function createEncounterController(config = {}) {
  let stage = 1;
  let mode = 'director';
  let seed = GAME.directorSeed;
  let waves = [];
  let cursor = 0;
  let duration = 0;
  let lastTime = 0;
  let complete = false;

  function reset(nextStage = 1, nextMode = 'director', nextSeed = seed) {
    stage = typeof nextStage === 'object'
      ? nextStage.id : nextStage;

    stage = clamp(Math.floor(stage || 1), 1, GAME.stageCount);
    mode = nextMode === 'director' ? 'director' : 'player';
    seed = nextSeed >>> 0;

    const data = getStage(stage);

    duration = mode === 'director'
      ? data.directorDuration ?? [14, 14, 8][stage - 1]
      : data.duration ?? 36;

    const supplied = config.waves?.[stage] ??
      getEncounterList(stage, mode);

    const source = Array.isArray(supplied)
      ? supplied : supplied?.waves ?? supplied?.encounters;

    const list = source?.length
      ? source : fallbackWaves(stage, mode);

    waves = list.map((entry, index) => {
      const spec = waveSpec(entry);

      return {
        ...spec,
        time: waveTime(spec),
        seed: spec.seed ?? hash32(
          seed ^ Math.imul(stage, 0x9e3779b9) ^
          Math.imul(index + 1, 0x85ebca6b)
        ),
        _order: index
      };
    });

    // The Exchange reserves its last screenful for the Long Rest.
    // These reserve columns use the same formation and enemy systems.
    if (mode === 'director' && stage === 3 &&
      config.reserveWaves !== false) {
      const reserveTimes = [3.51, 4.19, 4.83, 5.37];

      for (let i = 0; i < reserveTimes.length; i++) {
        waves.push({
          id: `exchange:reserve:${i}`,
          time: reserveTimes[i],
          type: ['needle', 'suture', 'clasp', 'needle'][i],
          formation: i % 2 ? 'wall' : 'arc',
          count: 6,
          spacing: 0.79,
          x: 5.31 + i * 0.13,
          targetX: 1.61 + i * 0.73,
          entryDuration: 0.81,
          holdDuration: 3.2,
          fireDelay: 1.27,
          speedScale: 0.81,
          seed: hash32(seed ^ (0x3701 + i)),
          _localFormation: true,
          _order: waves.length
        });
      }
    }

    waves.sort((a, b) =>
      a.time - b.time || a._order - b._order
    );

    cursor = 0;
    lastTime = 0;
    complete = false;

    return api;
  }

  function seek(time) {
    cursor = 0;

    while (cursor < waves.length &&
      waves[cursor].time < time - 0.000001) {
      cursor++;
    }

    lastTime = Math.max(0, time);
    complete = cursor >= waves.length;

    return cursor;
  }

  function update(state, dt) {
    const elapsed = Math.max(0,
      state.stageElapsed ?? state.stageTime ?? lastTime + dt
    );

    if (elapsed < lastTime - 0.001) seek(elapsed);

    lastTime = elapsed;

    let emitted = 0;

    while (cursor < waves.length &&
      waves[cursor].time <= elapsed + 0.000001) {
      const wave = waves[cursor++];

      state.waveIndex = cursor;
      spawnFormation(state, wave);

      emitted++;
    }

    complete = cursor >= waves.length;

    state.wavesRemaining = waves.length - cursor;
    state.encounterComplete = complete;

    return emitted;
  }

  const api = {
    reset,
    seek,
    update,

    isComplete() { return complete; },
    getRemaining() { return Math.max(0, waves.length - cursor); },

    get waves() { return waves; },
    get cursor() { return cursor; },
    get stage() { return stage; },
    get mode() { return mode; },
    get duration() { return duration; },
    get elapsed() { return lastTime; }
  };

  reset(
    config.stage ?? 1,
    config.mode ?? 'director',
    config.seed ?? GAME.directorSeed
  );

  return api;
}

function changeBehavior(enemy, behavior) {
  if (enemy.behavior === behavior) return;

  enemy.behavior = behavior;
  enemy.state = behavior;
  enemy.aiState = behavior;
  enemy.phaseTime = 0;
}

function aimAt(enemy, x, y, out) {
  const dx = x - enemy.x;
  const dy = y - enemy.y;
  const length = Math.max(0.0001, Math.hypot(dx, dy));

  out.x = dx / length;
  out.y = dy / length;
  out.angle = Math.atan2(dy, dx);

  return out;
}

export function getEnemyAim(enemy, hero, out = {}) {
  const dx = hero.x - enemy.x;
  const dy = hero.y - enemy.y;
  const velocity = Math.max(0.1, enemy.projectileSpeed ?? 4);

  const vx = hero.vx ?? 0;
  const vy = hero.vy ?? 0;

  const a = vx * vx + vy * vy - velocity * velocity;
  const b = 2 * (dx * vx + dy * vy);
  const c = dx * dx + dy * dy;

  let t = Math.sqrt(c) / velocity;

  if (Math.abs(a) > 0.00001) {
    const discriminant = b * b - 4 * a * c;

    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      const t0 = (-b - root) / (2 * a);
      const t1 = (-b + root) / (2 * a);

      if (t0 > 0 && t1 > 0) t = Math.min(t0, t1);
      else if (t0 > 0) t = t0;
      else if (t1 > 0) t = t1;
    }
  } else if (b < -0.00001) {
    t = -c / b;
  }

  const lead = clamp(t, 0, 0.74) *
    (enemy.lead ?? (enemy.type === 'needle' ? 0.61 : 0.39));

  return aimAt(
    enemy,
    hero.x + vx * lead,
    hero.y + vy * lead,
    out
  );
}

export function getThreatPrediction(enemy, horizon, out = {}) {
  const t = Math.max(0, horizon ?? 0);

  const vx = enemy.vx ?? 0;
  const vy = enemy.vy ?? 0;

  out.x = enemy.x + vx * t;
  out.y = enemy.y + vy * t;
  out.vx = vx;
  out.vy = vy;

  const type = enemy.type ?? '';

  if (enemy.kind === ENTITY_KIND.ENEMY) {
    const frequency = enemy.frequency ?? 1.7;
    const phase = enemy.phaseOffset ?? 0;
    const age = enemy.age ?? 0;

    if (enemy.behavior === 'hold' ||
      enemy.behavior === 'weave' ||
      enemy.behavior === 'escort') {
      const amplitude = enemy.amplitude ?? 0.5;

      out.y = enemy.y + amplitude * (
        Math.sin((age + t) * frequency + phase) -
        Math.sin(age * frequency + phase)
      );
    }

    if (type === 'clasp' && enemy.behavior === 'windup') {
      const remaining = Math.max(
        0, (enemy.windup ?? 0.4) - enemy.phaseTime
      );

      const dash = Math.max(0, t - remaining);

      out.x -= dash * 6.1;
      out.y += dash * (enemy.aimY ?? 0) * 3.7;
    }
  }

  out.radius = enemy.hitRadius ?? enemy.radius ?? 0.1;
  out.type = type;
  out.id = enemy.id;
  out.armed = enemy.armed !== false;
  out.danger = enemy.damage ?? 1;
  out.time = t;

  return out;
}

function hostileShot(state, origin, angle, speed, options = {}) {
  const vx = Math.cos(angle) * speed;
  const vy = Math.sin(angle) * speed;

  const radius = options.radius ?? 0.073;

  const shot = spawnEntity(state, ENTITY_KIND.HOSTILE, {
    type: options.type ?? 'red',
    x: origin.x,
    y: origin.y,
    z: origin.z ?? 0,

    vx,
    vy,
    angle,
    speed,

    radius,
    hitRadius: radius,

    damage: options.damage ?? 1,
    life: options.life ?? 5.75,

    owner: options.owner ?? origin.handle ?? null,
    sourceId: options.sourceId ?? origin.id,
    sourceType: options.sourceType ?? origin.type,

    color: options.color ?? 0xff5437,
    style: options.style ?? 'hostile',
    intensity: options.intensity ?? 1,

    delay: options.delay ?? 0,
    armed: options.armed ?? true,
    visible: true,

    curve: options.curve ?? 0,
    turnRate: options.turnRate ?? 0,
    homingTime: options.homingTime ?? 0,
    speedGrowth: options.speedGrowth ?? 0
  });

  if (!shot) return null;

  state.emit(EVENT.ENEMY_FIRE, {
    id: shot.id,
    entityId: shot.id,
    ownerId: shot.sourceId,
    enemyType: shot.sourceType,
    projectileType: shot.type,
    x: shot.x,
    y: shot.y,
    z: shot.z,
    vx,
    vy,
    angle,
    speed,
    radius,
    color: shot.color,
    style: shot.style
  });

  return shot;
}

function beginWindup(enemy, state) {
  getEnemyAim(enemy, state.hero, AIM);

  enemy.aimX = AIM.x;
  enemy.aimY = AIM.y;
  enemy.attackAngle = AIM.angle;

  enemy.telegraph = 0.001;
  enemy.charge = 0.001;

  state.emit(EVENT.ENEMY_CHARGE, {
    id: enemy.id,
    entityId: enemy.id,
    enemyType: enemy.type,
    x: enemy.x,
    y: enemy.y,
    z: enemy.z,
    aimX: enemy.aimX,
    aimY: enemy.aimY,
    duration: enemy.windup
  });
}

function deployMine(enemy, state) {
  if (enemy.podsRemaining <= 0) return;

  const index = --enemy.podsRemaining;
  const side = index % 2 ? 1 : -1;

  const mine = spawnEntity(state, ENTITY_KIND.HAZARD, {
    type: 'mine',
    x: enemy.x - 0.11,
    y: enemy.y + side * 0.23,
    z: enemy.z,

    vx: -1.53,
    vy: side * 0.83,

    hp: 1,
    maxHp: 1,

    radius: 0.147,
    hitRadius: 0.147,
    damage: 1,

    owner: enemy.handle,
    sourceId: enemy.id,

    armed: false,
    armTime: 0.43,
    proximity: 0.81,
    fuse: 4.81,
    life: 6.23,

    spin: 0,
    score: 65,
    phaseOffset: enemy.phaseOffset + index * 0.73
  });

  if (!mine) return;

  state.emit(EVENT.MINE, {
    id: mine.id,
    ownerId: enemy.id,
    x: mine.x,
    y: mine.y,
    z: mine.z,
    side
  });
}

function fireEnemy(enemy, state) {
  const angle = enemy.attackAngle ?? Math.PI;
  const speed = enemy.projectileSpeed;

  const options = {
    owner: enemy.handle,
    sourceId: enemy.id,
    sourceType: enemy.type,
    damage: enemy.shotDamage
  };

  const origin = {
    x: enemy.x - 0.17,
    y: enemy.y,
    z: enemy.z
  };

  switch (enemy.type) {
    case 'needle':
      hostileShot(state, origin, angle, speed, {
        ...options,
        type: 'survey',
        radius: 0.058,
        color: 0xff7343
      });
      break;

    case 'clasp':
      for (const side of [-1, 1]) {
        origin.y = enemy.y + side * 0.17;

        hostileShot(state, origin, angle - side * 0.11, speed, {
          ...options,
          type: 'clamp',
          radius: 0.082,
          color: 0xff4931
        });
      }
      break;

    case 'ledger':
      for (let i = -1; i <= 1; i++) {
        hostileShot(state, origin, angle + i * 0.21, speed, {
          ...options,
          type: 'audit',
          radius: 0.075,
          color: 0x64caff
        });
      }
      break;

    case 'bell':
      deployMine(enemy, state);
      break;

    case 'suture':
      hostileShot(state, origin, angle, speed, {
        ...options,
        type: 'thread',
        radius: 0.064,
        color: 0xda75ff,
        curve: enemy.side * 0.19
      });
      break;

    case 'crown': {
      const count = state.mode === 'director' ? 8 : 10;
      const rotation = enemy.attackIndex * 0.37;

      for (let i = 0; i < count; i++) {
        const a = i / count * TAU + rotation + angle;

        hostileShot(state, origin, a, speed, {
          ...options,
          type: 'census',
          radius: 0.079,
          color: i % 2 ? 0xff476b : 0xff963f,
          curve: i % 2 ? 0.085 : -0.085
        });
      }

      break;
    }
  }

  enemy.attackIndex++;
  enemy.fireTimer = enemy.fireInterval;
  enemy.telegraph = 0;
  enemy.charge = 0;
  enemy.charging = false;
}

function updateFiring(enemy, state, dt) {
  if (enemy.behavior === 'entry' ||
    enemy.behavior === 'escape' ||
    enemy.x < state.hero.x - 0.48 ||
    enemy.x > state.bounds.right + 0.23 ||
    enemy.type === 'clasp') {
    enemy.telegraph = 0;
    enemy.charge = 0;
    return;
  }

  enemy.fireTimer -= dt;

  if (enemy.fireTimer <= enemy.windup && !enemy.charging) {
    enemy.charging = true;
    beginWindup(enemy, state);
  }

  if (enemy.charging) {
    enemy.telegraph = saturate(
      1 - enemy.fireTimer / Math.max(0.001, enemy.windup)
    );

    enemy.charge = enemy.telegraph;
  }

  if (enemy.fireTimer <= 0) fireEnemy(enemy, state);
}

function approachPoint(enemy, x, y, response, maxSpeed, dt) {
  const dx = x - enemy.x;
  const dy = y - enemy.y;
  const distance = Math.hypot(dx, dy);

  const k = Math.min(
    response,
    maxSpeed / Math.max(0.001, distance)
  );

  enemy.vx = damp(enemy.vx, dx * k, 12, dt);
  enemy.vy = damp(enemy.vy, dy * k, 12, dt);

  enemy.x += enemy.vx * dt;
  enemy.y += enemy.vy * dt;
}

function updateEntry(enemy, state, dt) {
  const previousX = enemy.x;
  const previousY = enemy.y;

  const t = saturate(
    enemy.phaseTime / Math.max(0.001, enemy.entryDuration)
  );

  const u = 1 - t;
  const curve = enemy.entryBend;

  const x0 = enemy.startX;
  const y0 = enemy.startY;
  const x1 = enemy.baseX;
  const y1 = enemy.baseY;

  const dx = x1 - x0;

  enemy.x =
    u * u * u * x0 +
    3 * u * u * t * (x0 + dx * 0.43) +
    3 * u * t * t * (x1 - dx * 0.13) +
    t * t * t * x1;

  enemy.y =
    u * u * u * y0 +
    3 * u * u * t * (y0 + curve) +
    3 * u * t * t * (y1 - curve * 0.34) +
    t * t * t * y1;

  enemy.vx = (enemy.x - previousX) / Math.max(0.00001, dt);
  enemy.vy = (enemy.y - previousY) / Math.max(0.00001, dt);

  enemy.entryProgress = t;
  enemy.spawnScale = 0.76 + 0.24 * smooth(0, 0.25, t);

  if (t >= 1) {
    enemy.spawnScale = 1;

    switch (enemy.type) {
      case 'suture':
        changeBehavior(enemy, 'weave');
        break;

      case 'ledger':
        changeBehavior(enemy, 'escort');
        break;

      default:
        changeBehavior(enemy, 'hold');
    }
  }
}

function updateNeedle(enemy, state, dt) {
  const t = enemy.phaseTime;
  const p = enemy.phaseOffset;

  if (enemy.behavior === 'hold') {
    const y = enemy.baseY +
      Math.sin(enemy.age * enemy.frequency + p) * 0.33;

    approachPoint(
      enemy, enemy.baseX - 0.43 * t, y,
      5.3, 4.9, dt
    );

    enemy.fold = 0.17 + 0.09 * Math.sin(t * 7 + p);

    if (t >= enemy.holdDuration) {
      const hero = state.hero;

      enemy.passY = clamp(
        hero.y + hero.vy * 0.27 +
          Math.sin(p) * 0.36,
        state.bounds.bottom + 0.31,
        state.bounds.top - 0.31
      );

      enemy.passX = hero.x;
      enemy.passStartY = enemy.y;
      enemy.passStartX = enemy.x;

      changeBehavior(enemy, 'pass');
    }
  } else {
    const k = smooth(0, 0.34, t);

    enemy.fold = lerp(0.31, 0.94, k);

    const available = Math.max(
      0.41, enemy.passStartX - enemy.passX
    );

    const progress = saturate(
      (enemy.passStartX - enemy.x) / available
    );

    const y = lerp(
      enemy.passStartY,
      enemy.passY,
      smooth(0, 0.91, progress)
    ) + Math.sin(t * 4.3 + p) * 0.13;

    enemy.vx = damp(
      enemy.vx, -enemy.speed * (1.09 + k * 0.29), 10, dt
    );

    enemy.vy = damp(
      enemy.vy, clamp((y - enemy.y) * 6.7, -4.3, 4.3), 12, dt
    );

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
  }
}

function updateClasp(enemy, state, dt) {
  const t = enemy.phaseTime;
  const phase = enemy.phaseOffset;

  if (enemy.behavior === 'hold') {
    enemy.jawOpen = 0.73 + Math.sin(t * 3.17 + phase) * 0.11;

    approachPoint(
      enemy,
      enemy.baseX - t * 0.47,
      lerp(enemy.baseY, state.hero.y, 0.36) +
        Math.sin(t * 2.31 + phase) * 0.31,
      3.7, enemy.speed, dt
    );

    if (t >= enemy.holdDuration) {
      changeBehavior(enemy, 'windup');
      beginWindup(enemy, state);
    }
  } else if (enemy.behavior === 'windup') {
    const progress = saturate(t / Math.max(0.1, enemy.windup));

    enemy.telegraph = enemy.charge = progress;
    enemy.jawOpen = lerp(0.71, 1, progress);

    enemy.vx = damp(enemy.vx, 0.37, 8.5, dt);
    enemy.vy = damp(enemy.vy, 0, 9.1, dt);

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;

    if (progress >= 1) {
      fireEnemy(enemy, state);
      changeBehavior(enemy, 'capture');

      const speed = Math.max(5.7, enemy.speed * 2.41);

      enemy.vx = Math.min(-3.1, enemy.aimX * speed);
      enemy.vy = clamp(enemy.aimY * speed, -4.1, 4.1);
    }
  } else if (enemy.behavior === 'capture') {
    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;

    const distance = Math.hypot(
      state.hero.x - enemy.x,
      state.hero.y - enemy.y
    );

    enemy.jawOpen = saturate((distance - 0.19) / 0.93);

    if (t > 1.16 || enemy.x < state.hero.x - 0.57) {
      changeBehavior(enemy, 'escape');
    }
  } else {
    enemy.jawOpen = damp(enemy.jawOpen, 0.29, 7, dt);

    enemy.vx = damp(enemy.vx, -enemy.speed * 1.39, 4, dt);
    enemy.vy = damp(enemy.vy, enemy.side * 1.8, 4, dt);

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
  }

  enemy.closure = 1 - enemy.jawOpen;
}

function updateLedger(enemy, state, dt) {
  const t = enemy.phaseTime;
  const a = enemy.age * 1.31 + enemy.phaseOffset;

  if (enemy.shieldCooldown > 0) {
    enemy.shieldCooldown = Math.max(0, enemy.shieldCooldown - dt);

    if (enemy.shieldCooldown <= 0 && enemy.maxShield > 0) {
      enemy.shield = enemy.maxShield;
      enemy.shieldHP = enemy.shield;
      enemy.shielded = true;
      enemy.shieldActive = true;
    }
  }

  if (enemy.behavior === 'escort') {
    let escort = null;
    let distance = Infinity;

    for (const other of state.enemies) {
      if (other === enemy || other.delay > 0 ||
        other.type === 'ledger' || other.type === 'needle') continue;

      const d = Math.abs(other.y - enemy.y) +
        Math.abs(other.x - enemy.x) * 0.49;

      if (d < distance && d < 2.13) {
        distance = d;
        escort = other;
      }
    }

    const x = escort
      ? Math.min(enemy.baseX, escort.x - 0.67)
      : enemy.baseX - t * 0.39;

    const y = escort
      ? lerp(enemy.baseY, escort.y, 0.57)
      : enemy.baseY + Math.sin(a) * enemy.amplitude;

    approachPoint(
      enemy, x,
      y + Math.sin(a * 1.73) * 0.14,
      3.7, enemy.speed * 1.39, dt
    );

    if (t > enemy.holdDuration + 0.73) {
      changeBehavior(enemy, 'escape');
    }
  } else {
    enemy.vx = damp(enemy.vx, -enemy.speed * 1.71, 4.9, dt);
    enemy.vy = damp(enemy.vy, Math.cos(a) * 0.78, 4, dt);

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
  }

  enemy.shieldAngle = Math.PI + clamp(
    Math.atan2(
      enemy.y - state.hero.y,
      Math.max(0.3, enemy.x - state.hero.x)
    ), -0.43, 0.43
  );
}

function updateBell(enemy, state, dt) {
  const a = enemy.age * enemy.frequency + enemy.phaseOffset;

  if (enemy.behavior === 'hold') {
    const x = enemy.baseX - enemy.phaseTime * 0.49;
    const y = enemy.baseY + Math.sin(a) * enemy.amplitude;

    approachPoint(
      enemy, x, y,
      3.1, enemy.speed * 1.29, dt
    );

    if (enemy.phaseTime > enemy.holdDuration + 0.87 ||
      enemy.podsRemaining <= 0) {
      changeBehavior(enemy, 'escape');
    }
  } else {
    enemy.vx = damp(enemy.vx, -enemy.speed * 1.63, 4.1, dt);
    enemy.vy = damp(enemy.vy, Math.cos(a) * 0.61, 3.1, dt);

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
  }

  enemy.spin += dt * (0.91 + enemy.charge * 0.53);
}

function updateSuture(enemy, state, dt) {
  const partner = resolveHandle(state, enemy.partner);
  const phase = enemy.age * 1.73 + enemy.phaseOffset;

  if (enemy.behavior === 'weave') {
    const t = enemy.phaseTime;
    const spacing = partner
      ? Math.max(0.62, Math.abs(enemy.baseY - partner.baseY) * 0.5)
      : 0.73;

    const middle = partner
      ? (enemy.baseY + partner.baseY) * 0.5
      : enemy.baseY;

    const sharedPhase = enemy.age * 1.49 +
      (enemy.formationIndex >> 1) * 0.87;

    const side = partner
      ? (enemy.baseY < partner.baseY ||
        enemy.baseY === partner.baseY && enemy.id < partner.id ? -1 : 1)
      : enemy.side;

    const y = middle +
      side * spacing * (0.91 + Math.cos(sharedPhase) * 0.39) +
      Math.sin(sharedPhase * 1.41) * 0.53;

    const x = enemy.baseX - t * 0.71 +
      Math.cos(sharedPhase + side * 0.71) * 0.43;

    approachPoint(
      enemy, x, y,
      4.9, enemy.speed * 1.41, dt
    );

    if (t > enemy.holdDuration || (!partner && t > 1.43)) {
      changeBehavior(enemy, 'pass');
    }
  } else {
    enemy.vx = damp(enemy.vx, -enemy.speed * 1.47, 5.7, dt);
    enemy.vy = damp(enemy.vy, Math.sin(phase) * 1.67, 4.1, dt);

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
  }
}

function updateCrown(enemy, state, dt) {
  const t = enemy.phaseTime;
  const a = enemy.age * 1.13 + enemy.phaseOffset;

  enemy.spin += dt * (0.79 + enemy.charge * 2.91);

  if (enemy.behavior === 'hold') {
    TARGET.x = enemy.baseX +
      Math.cos(a * 0.81) * 0.49 - t * 0.23;

    TARGET.y = enemy.baseY +
      Math.sin(a) * Math.max(0.53, enemy.amplitude);

    approachPoint(
      enemy, TARGET.x, TARGET.y,
      3.61, enemy.speed * 1.27, dt
    );

    if (t > enemy.holdDuration) {
      changeBehavior(enemy, 'sweep');
    }
  } else if (enemy.behavior === 'sweep') {
    enemy.vx = damp(enemy.vx, -enemy.speed * 1.99, 3.17, dt);
    enemy.vy = damp(enemy.vy, Math.sin(a * 1.73) * 1.23, 4.7, dt);

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;

    if (t > 2.13 && enemy.x > state.bounds.left + 1.37) {
      changeBehavior(enemy, 'return');
    }
  } else {
    enemy.facing = 1;
    enemy.vx = damp(enemy.vx, enemy.speed * 2.19, 4.9, dt);
    enemy.vy = damp(enemy.vy, Math.cos(a) * 0.69, 4.9, dt);

    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
  }
}

export function updateEnemy(enemy, state, dt) {
  if (!enemy.active || enemy.dead) return;

  if (enemy.delay > 0) {
    enemy.delay -= dt;

    if (enemy.delay > 0) return;

    enemy.delay = 0;
    enemy.visible = true;
    enemy.collidable = true;
    enemy.spawnScale = 0.76;

    state.emit(EVENT.ENEMY_SPAWN, {
      id: enemy.id,
      entityId: enemy.id,
      enemyType: enemy.type,
      x: enemy.x,
      y: enemy.y,
      z: enemy.z,
      formationId: enemy.formationId
    });
  }

  enemy.age += dt;
  enemy.phaseTime += dt;

  enemy.hitFlash = Math.max(0, enemy.hitFlash - dt * 7.4);
  enemy.shieldFlash = Math.max(0, enemy.shieldFlash - dt * 6.8);
  enemy.invulnerable = Math.max(0, enemy.invulnerable - dt);

  if (enemy.behavior === 'entry') {
    updateEntry(enemy, state, dt);
  } else {
    switch (enemy.type) {
      case 'needle':
        updateNeedle(enemy, state, dt);
        break;

      case 'clasp':
        updateClasp(enemy, state, dt);
        break;

      case 'ledger':
        updateLedger(enemy, state, dt);
        break;

      case 'bell':
        updateBell(enemy, state, dt);
        break;

      case 'suture':
        updateSuture(enemy, state, dt);
        break;

      case 'crown':
        updateCrown(enemy, state, dt);
        break;
    }

    updateFiring(enemy, state, dt);
  }

  const bounds = state.bounds;

  if (enemy.behavior !== 'escape' && enemy.behavior !== 'capture') {
    enemy.y = clamp(
      enemy.y, bounds.bottom + 0.19, bounds.top - 0.19
    );
  }

  enemy.bank = clamp(-enemy.vy * 0.089, -0.61, 0.61);

  enemy.heading = clamp(
    Math.atan2(-enemy.vy, Math.max(0.31, Math.abs(enemy.vx))),
    -0.93, 0.93
  );

  enemy.angle = enemy.heading;
  enemy.thrust = clamp(Math.hypot(enemy.vx, enemy.vy) / 4.1, 0.31, 1.69);
  enemy.chargeNormalized = enemy.telegraph;

  const escaped =
    enemy.x < bounds.left - 1.41 ||
    enemy.y < bounds.bottom - 2.37 ||
    enemy.y > bounds.top + 2.37 ||
    (enemy.behavior === 'return' && enemy.x > bounds.right + 1.27) ||
    enemy.age > enemy.life;

  if (escaped) {
    state.emit(EVENT.REMOVE, {
      id: enemy.id,
      kind: enemy.kind,
      enemyType: enemy.type,
      reason: 'escaped'
    });

    removeEntity(state, enemy);
  }
}

function updateTethers(state, dt) {
  for (let i = state.tethers.length - 1; i >= 0; i--) {
    const tether = state.tethers[i];

    const a = resolveHandle(state, tether.a);
    const b = resolveHandle(state, tether.b);

    if (!a || !b || a.dead || b.dead ||
      tether.broken || tether.age > tether.life) {
      if (a) {
        a.linked = false;
        a.tetherActive = false;
        a.partner = null;
        a.tetherId = null;
      }

      if (b) {
        b.linked = false;
        b.tetherActive = false;
        b.partner = null;
        b.tetherId = null;
      }

      if (!tether.broken && tether.visible) {
        state.emit(EVENT.TETHER_BREAK, {
          id: tether.id,
          x: tether.x,
          y: tether.y,
          ax: tether.ax,
          ay: tether.ay,
          bx: tether.bx,
          by: tether.by
        });
      }

      removeEntity(state, tether);
      continue;
    }

    tether.ax = a.x;
    tether.ay = a.y;
    tether.bx = b.x;
    tether.by = b.y;

    tether.x = (a.x + b.x) * 0.5;
    tether.y = (a.y + b.y) * 0.5;

    if (a.delay > 0 || b.delay > 0) continue;

    if (!tether.visible) {
      tether.visible = true;
      tether.pax = tether.ax;
      tether.pay = tether.ay;
      tether.pbx = tether.bx;
      tether.pby = tether.by;

      state.emit(EVENT.TETHER_START, {
        id: tether.id,
        aId: a.id,
        bId: b.id,
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        duration: tether.warmup
      });
    }

    tether.age += dt;
    tether.charge = saturate(tether.age / tether.warmup);
    tether.armed = tether.charge >= 1;

    a.tetherActive = b.tetherActive = tether.armed;

    if (Math.hypot(a.x - b.x, a.y - b.y) > 6.37) {
      tether.broken = true;
    }
  }
}

function noteDPS() {
  const interval = number(
    NOTES.fireInterval, NOTES.interval,
    NOTES.cooldown, NOTES.shotInterval,
    1 / number(NOTES.fireRate, NOTES.rate, 10)
  );

  const damage = number(
    NOTES.damage, NOTES.baseDamage, NOTES.primary?.damage, 1
  );

  return damage / Math.max(0.035, interval);
}

function bossPhaseData(index) {
  if (Array.isArray(BOSS_PHASES)) {
    return BOSS_PHASES[index] ?? {};
  }

  const names = ['approach', 'spools', 'overload', 'exposed'];

  return BOSS_PHASES?.[names[index]] ??
    BOSS_PHASES?.[index] ?? {};
}

function changeBossPhase(boss, state, phase, index) {
  if (boss.phase === phase) return;

  boss.phase = phase;
  boss.phaseIndex = index;
  boss.state = phase;
  boss.behavior = phase;
  boss.phaseTime = 0;

  const data = bossPhaseData(index);

  state.emit(EVENT.BOSS_PHASE, {
    id: boss.id,
    bossPhase: phase,
    phaseIndex: index,
    name: data.name ?? phase,
    x: boss.x,
    y: boss.y,
    health: boss.healthNormalized
  });
}

export function beginBossEncounter(state) {
  if (state.bossStarted && state.boss.active) return state.boss;

  const boss = state.boss;
  const initial = createBossState();

  Object.assign(boss, initial);

  boss.active = true;
  boss.visible = true;
  boss.present = true;
  boss.age = 0;
  boss.encounterTime = 0;

  boss.phase = 'approach';
  boss.state = 'approach';

  boss.startX = number(BOSS.entryX, state.bounds.right + 1.39);
  boss.startY = number(BOSS.entryY, -2.31);

  boss.homeX = number(
    BOSS.homeX, BOSS.centerX, BOSS.x,
    state.bounds.right - 2.25
  );

  boss.homeY = number(BOSS.homeY, BOSS.centerY, BOSS.y, 0);

  boss.x = boss.px = boss.prevX = boss.startX;
  boss.y = boss.py = boss.prevY = boss.startY;

  boss.attackTimer = 1.47;
  boss.attackIndex = 0;
  boss.attackType = 'fan';
  boss.attackPart = 'upper';

  boss.entryDuration = state.mode === 'director'
    ? 1.19 : number(BOSS.entryDuration, 2.17);

  // The short exhibition route uses a smaller ledger of hit points.
  // Neither the damage calculation nor the opponents' hit tests change.
  if (state.mode === 'director') {
    const dps = noteDPS();

    const configured = BOSS.director ??
      BOSS.directorHealth ?? BOSS.trailer ?? {};

    for (const part of boss.parts) {
      const core = part.id === 'core';

      const health = Math.max(1, Math.round(number(
        configured[part.id]?.hp,
        configured[part.id],
        core ? BOSS.directorCoreHp : BOSS.directorDriveHp,
        core ? dps * 2.16 : dps * 1.33
      )));

      part.hp = part.maxHp = health;
      part.health = part.maxHealth = health;
    }
  }

  boss.hp = boss.maxHp = boss.parts.reduce(
    (sum, part) => sum + part.hp, 0
  );

  boss.health = boss.maxHealth = boss.hp;

  for (const part of boss.parts) {
    part.x = part.px = boss.x + part.ox;
    part.y = part.py = boss.y + part.oy;
    part.z = part.pz = boss.z + part.oz;
  }

  state.bossStarted = true;
  state.bossDestroyed = false;

  state.emit(EVENT.BOSS_START, {
    id: boss.id,
    name: boss.name,
    x: boss.x,
    y: boss.y,
    maxHp: boss.maxHp,
    duration: boss.entryDuration
  });

  return boss;
}

function startBossAttack(boss, state) {
  const intact = boss.parts.filter(part =>
    !part.destroyed && part.hp > 0
  );

  const drives = intact.filter(part => part.id !== 'core');

  const emitter = drives.length
    ? drives[boss.attackIndex % drives.length]
    : boss.core;

  const patterns = boss.coreExposed
    ? ['spiral', 'fork', 'sunburst', 'spiral', 'fan']
    : ['fan', 'fork', 'orbit', 'fan'];

  boss.attackType = patterns[boss.attackIndex % patterns.length];
  boss.attackPart = emitter.id;

  boss.windup = boss.coreExposed ? 0.43 : 0.57;

  const dx = state.hero.x - emitter.x;
  const dy = state.hero.y + state.hero.vy * 0.19 - emitter.y;
  const length = Math.max(0.0001, Math.hypot(dx, dy));

  boss.aimX = dx / length;
  boss.aimY = dy / length;
  boss.attackAngle = Math.atan2(dy, dx);

  boss.charging = true;
  boss.attackCharge = 0.001;

  state.emit(EVENT.BOSS_CHARGE, {
    id: boss.id,
    part: emitter.id,
    attack: boss.attackType,
    x: emitter.x,
    y: emitter.y,
    z: emitter.z,
    aimX: boss.aimX,
    aimY: boss.aimY,
    duration: boss.windup
  });
}

function releaseBossAttack(boss, state) {
  const emitter = boss.parts.find(part =>
    part.id === boss.attackPart && !part.destroyed
  ) ?? boss.core;

  const origin = {
    x: emitter.x - (emitter.id === 'core' ? 0.51 : 0.24),
    y: emitter.y,
    z: emitter.z,
    id: boss.id,
    type: 'deedholder'
  };

  const angle = boss.attackAngle ?? Math.PI;

  const config = bossPhaseData(boss.phaseIndex);

  const speed = number(
    config.projectileSpeed, config.shotSpeed,
    BOSS.projectileSpeed, BOSS.shotSpeed, 3.65
  );

  const options = {
    type: 'solar',
    sourceId: boss.id,
    sourceType: 'deedholder',
    owner: { kind: ENTITY_KIND.BOSS, id: boss.id },
    radius: 0.087,
    color: 0xff6c32,
    damage: 1,
    style: 'solar',
    life: 6.7
  };

  let count = 0;

  function shot(a, velocity, overrides = {}) {
    if (hostileShot(state, origin, a, velocity, {
      ...options, ...overrides
    })) count++;
  }

  switch (boss.attackType) {
    case 'fan': {
      const n = boss.coreExposed ? 7 : 5;

      for (let i = 0; i < n; i++) {
        const offset = (i - (n - 1) * 0.5) * 0.19;

        shot(angle + offset, speed * (1 + Math.abs(offset) * 0.21));
      }

      break;
    }

    case 'fork':
      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          shot(angle + side * (0.17 + i * 0.135),
            speed * (1.05 + i * 0.11), {
              color: 0xffb94e,
              curve: -side * 0.17,
              radius: 0.071
            }
          );
        }
      }
      break;

    case 'orbit':
      for (let i = 0; i < 12; i++) {
        shot(i / 12 * TAU + boss.spin * 0.3,
          speed * 0.83, {
            curve: 0.17,
            color: 0xff5d5d
          }
        );
      }
      break;

    case 'spiral':
      for (let i = 0; i < 15; i++) {
        const offset = i / 15 * TAU;

        shot(offset + boss.spin * 0.71,
          speed * (0.79 + (i % 3) * 0.13), {
            curve: i % 2 ? 0.21 : -0.21,
            color: i % 2 ? 0xff6133 : 0xffcf68,
            radius: 0.071
          }
        );
      }
      break;

    case 'sunburst':
      for (let i = 0; i < 19; i++) {
        const a = i / 19 * TAU + boss.spin * 0.19;
        const difference = Math.atan2(
          Math.sin(a - angle), Math.cos(a - angle)
        );

        // Leave a narrow, visible route through the radiant front.
        if (Math.abs(difference) < 0.28) continue;

        shot(a, speed * 0.91, {
          radius: 0.103,
          color: 0xffad49,
          speedGrowth: 0.39
        });
      }
      break;
  }

  state.emit(EVENT.BOSS_FIRE, {
    id: boss.id,
    part: emitter.id,
    attack: boss.attackType,
    count,
    x: origin.x,
    y: origin.y,
    z: origin.z,
    angle
  });

  boss.attackIndex++;
  boss.charging = false;
  boss.charge = 0;
  boss.telegraph = 0;
  boss.attackCharge = 0;

  boss.attackTimer = number(
    config.fireInterval,
    config.attackInterval,
    boss.coreExposed ? 0.91 : 1.21
  );
}

export function updateBossAI(boss, state, dt) {
  if (!boss.active && !boss.breakingApart) return;

  boss.age += dt;
  boss.phaseTime += dt;
  boss.encounterTime += dt;

  boss.hitFlash = Math.max(0, boss.hitFlash - dt * 7.1);

  for (const part of boss.parts) {
    part.hitFlash = Math.max(0, part.hitFlash - dt * 8.1);
    part.invulnerable = Math.max(0, part.invulnerable - dt);
  }

  if (boss.destroyed || boss.breakingApart) {
    boss.destructionElapsed += dt;
    boss.deathTimeElapsed = boss.destructionElapsed;
    boss.failure = smooth(0, 0.61, boss.destructionElapsed);

    if (!boss.sunReleased && boss.destructionElapsed >= 0.87) {
      boss.sunReleased = true;
      state.sunReleased = true;

      state.emit(EVENT.SUN_RELEASE, {
        id: boss.id,
        x: boss.x,
        y: boss.y,
        z: boss.z,
        strength: 1
      });
    }

    return;
  }

  const elapsed = boss.encounterTime;
  const director = state.mode === 'director';

  const presentationAge = director
    ? Math.max(0, state.directorTime - 48)
    : elapsed;

  const entry = saturate(
    presentationAge / Math.max(0.1, boss.entryDuration)
  );

  boss.approachProgress = entry;
  boss.entryProgress = entry;

  const u = smoother(0, 1, entry);
  const previousX = boss.x;
  const previousY = boss.y;

  const drift = smooth(0.47, 1, entry);

  boss.x = lerp(
    boss.startX, boss.homeX, u
  ) + Math.sin(elapsed * 0.61) * 0.17 * drift;

  boss.y = lerp(
    boss.startY, boss.homeY, u
  ) + Math.sin(elapsed * 0.97 + 0.29) * 0.43 * drift;

  boss.vx = (boss.x - previousX) / Math.max(0.00001, dt);
  boss.vy = (boss.y - previousY) / Math.max(0.00001, dt);

  boss.spin += dt * (0.91 + boss.aggression * 0.51);

  const upperDown = boss.upper.destroyed;
  const lowerDown = boss.lower.destroyed;

  const broken = Number(upperDown) + Number(lowerDown);

  if (entry < 0.69) {
    changeBossPhase(boss, state, 'approach', 0);
  } else if (broken === 0) {
    changeBossPhase(boss, state, 'spools', 1);
  } else if (broken === 1) {
    changeBossPhase(boss, state, 'overload', 2);
  } else {
    changeBossPhase(boss, state, 'exposed', 3);
  }

  // The aperture physically opens in successive passes. In the full
  // encounter the player controls the pace by breaking the two spools.
  const upperOpen = entry >= 0.69;
  const lowerOpen = entry >= 0.69 &&
    (!director || presentationAge >= 3.11);

  const coreOpen = broken === 2 &&
    (!director || presentationAge >= 6.63);

  boss.upper.vulnerable = upperOpen && !upperDown;
  boss.lower.vulnerable = lowerOpen && !lowerDown;
  boss.core.vulnerable = coreOpen && !boss.core.destroyed;

  boss.coreExposed = coreOpen;
  boss.vulnerable = coreOpen;
  boss.shielded = !coreOpen;

  boss.irisOpen = damp(
    boss.irisOpen,
    coreOpen ? 0.99 : 0.37 + boss.attackCharge * 0.19,
    7.3, dt
  );

  boss.aggression = clamp(
    broken * 0.31 + (1 - boss.healthNormalized) * 0.43,
    0, 1
  );

  for (const part of boss.parts) {
    if (part.destroyed) continue;

    part.x = boss.x + part.ox;
    part.y = boss.y + part.oy;
    part.z = boss.z + part.oz;

    part.vx = boss.vx;
    part.vy = boss.vy;
    part.exposed = part.vulnerable;

    part.charge = part.id === boss.attackPart
      ? boss.attackCharge : 0;

    part.health = part.hp;
    part.healthNormalized = saturate(part.hp / part.maxHp);
  }

  if (entry < 0.61) return;

  boss.attackTimer -= dt;

  const windup = boss.coreExposed ? 0.43 : 0.57;

  if (!boss.charging && boss.attackTimer <= windup) {
    startBossAttack(boss, state);
  }

  if (boss.charging) {
    boss.attackCharge = saturate(
      1 - boss.attackTimer / Math.max(0.001, boss.windup)
    );

    boss.telegraph = boss.charge = boss.attackCharge;

    if (boss.attackTimer <= 0) {
      releaseBossAttack(boss, state);
    }
  }

  if (!director && !boss.coreExposed) {
    const escortInterval = 5.67;
    const escort = Math.floor(elapsed / escortInterval);

    if (escort > 0 && escort !== boss.lastEscort) {
      boss.lastEscort = escort;

      spawnFormation(state, {
        id: `deedholder:escort:${escort}`,
        _localFormation: true,
        type: escort % 2 ? 'needle' : 'clasp',
        count: escort % 2 ? 3 : 2,
        formation: 'pincer',
        x: state.bounds.right + 0.19,
        y: 0,
        targetX: 1.37,
        entryDuration: 0.89,
        seed: hash32(state.seed ^ escort * 1039)
      });
    }
  }
}

export function updateOpponents(state, dt) {
  for (let i = state.enemies.length - 1; i >= 0; i--) {
    updateEnemy(state.enemies[i], state, dt);
  }

  updateTethers(state, dt);

  if (state.boss.active || state.boss.breakingApart) {
    updateBossAI(state.boss, state, dt);
  }
}