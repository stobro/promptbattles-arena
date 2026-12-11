import {
  TAU,
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  approach,
  damp,
  wrap,
  lerpAngle,
  hash32,
  createRng
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  ENEMIES,
  PROJECTILES,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  ZONE_IDS
} from '../data/zones.js';

import {
  ENEMY_ARCHETYPES,
  WAVE_LISTS,
  FORMATIONS,
  HAZARD_GROUPS,
  DIRECTOR_ENCOUNTERS,
  wavesForZone,
  resolveFormation,
  getEnemySpec,
  getEncounter
} from '../data/waves.js';

import {
  createEnemy,
  isAlive
} from './entities.js';

import {
  getCollider,
  PHYSICS_CONSTANTS
} from './physics.js';

const STEP = CLOCK.dt;

const MAX_ACTIVE = WORLD.maxActiveEnemies ??
  ENEMIES.maxActive ??
  18;

const MAX_NEAR = WORLD.maxNearbyEnemies ??
  ENEMIES.maxNearby ??
  9;

const DEFAULTS = Object.freeze({
  brassback: {
    speed: 81,
    acceleration: 580,
    range: 625,
    telegraph: 0.43,
    cooldown: 1.39,
    recovery: 0.31,
    emerge: 0.47,
    stride: 76
  },

  iris: {
    speed: 0,
    range: 773,
    telegraph: 0.39,
    cooldown: 1.17,
    recovery: 0.31,
    emerge: 0.59,
    burstCount: 2,
    burstSpacing: 0.18
  },

  pendulum: {
    speed: 171,
    range: 741,
    telegraph: 0.45,
    cooldown: 1.13,
    recovery: 0.67,
    emerge: 0.41,
    diveDuration: 0.81,
    returnDuration: 0.88
  },

  inductionPod: {
    speed: 211,
    acceleration: 510,
    range: 512,
    telegraph: 0.31,
    cooldown: 1.24,
    recovery: 0.37,
    emerge: 0.39,
    bounceSpeed: 439
  }
});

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

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function list(source) {
  if (!source) return [];
  if (Array.isArray(source)) return source;

  if (source instanceof Map) {
    return Array.from(
      source.entries(),
      ([id, item]) => ({ id, ...item })
    );
  }

  if (typeof source === 'object') {
    return Object.entries(source)
      .filter(([, item]) => item && typeof item === 'object')
      .map(([id, item]) => ({ id, ...item }));
  }

  return [];
}

function lookup(source, id) {
  if (!source || id === undefined || id === null) {
    return null;
  }

  if (source instanceof Map) return source.get(id) ?? null;

  if (Array.isArray(source)) {
    return source.find(item => item.id === id) ?? null;
  }

  return source[id] ??
    list(source).find(item => item.id === id) ??
    null;
}

function stringSeed(text) {
  let value = 0x811c9dc5;

  const source = String(text ?? '');

  for (let i = 0; i < source.length; i++) {
    value ^= source.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }

  return hash32(value);
}

function normalizeType(value) {
  const type = typeof value === 'object'
    ? value.enemyType ??
      value.archetypeId ??
      value.archetype ??
      value.type ??
      value.kind
    : value;

  const name = String(type ?? 'brassback')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

  if (
    name === 'brassback' ||
    name === 'walker' ||
    name === 'walkingmachine'
  ) return 'brassback';

  if (
    name === 'iris' ||
    name === 'sentry' ||
    name === 'turret' ||
    name === 'irissentry'
  ) return 'iris';

  if (
    name === 'pendulum' ||
    name === 'drone' ||
    name === 'flyer' ||
    name === 'pendulumdrone'
  ) return 'pendulum';

  if (
    name === 'inductionpod' ||
    name === 'pod' ||
    name === 'roller' ||
    name === 'induction'
  ) {
    if (ENEMY_ARCHETYPES.inductionPod) return 'inductionPod';
    if (ENEMY_ARCHETYPES.pod) return 'pod';
    if (ENEMY_ARCHETYPES.induction) return 'induction';

    return 'inductionPod';
  }

  return type ?? 'brassback';
}

function familyOf(enemy) {
  if (enemy.sentry) return 'iris';
  if (enemy.flying) return 'pendulum';
  if (enemy.pod) return 'inductionPod';

  const type = normalizeType(enemy.enemyType ?? enemy.kind);

  if (type === 'pod' || type === 'induction') {
    return 'inductionPod';
  }

  return type;
}

function defaultsOf(enemy) {
  return DEFAULTS[familyOf(enemy)] ??
    DEFAULTS.brassback;
}

function specValue(enemy, keys, fallback) {
  const spec = enemy.spec ?? {};

  for (const key of keys) {
    if (Number.isFinite(spec[key])) return spec[key];

    if (Number.isFinite(spec.ai?.[key])) {
      return spec.ai[key];
    }

    if (Number.isFinite(spec.behavior?.[key])) {
      return spec.behavior[key];
    }
  }

  return fallback;
}

function emit(game, key, fallback, payload) {
  const type = EVENT_TYPES[key] ?? fallback;

  if (game?.events?.emit) {
    return game.events.emit(type, payload);
  }

  return game?.emit?.(type, payload);
}

function heroOf(game) {
  return game?.hero ?? game?.player ?? null;
}

function groundAt(game, x, fallback = 0, maxY = -Infinity) {
  const ground = game?.terrain?.groundAt?.(x, maxY);

  return Number.isFinite(ground)
    ? ground
    : fallback;
}

function currentBounds(game) {
  const camera = game?.camera;

  if (camera?.getVisibleBounds) {
    return camera.getVisibleBounds(0);
  }

  const hero = heroOf(game);

  return {
    left: (hero?.x ?? 0) - 439,
    right: (hero?.x ?? 0) + 697,
    top: (hero?.y ?? 0) - 579,
    bottom: (hero?.y ?? 0) + 157
  };
}

function heroTarget(hero, high = false) {
  const height = high
    ? hero.standingHeight ?? 178
    : hero.colliderHeight ??
      hero.height ??
      178;

  return {
    x: hero.x,
    y: hero.y - height * (high ? 0.81 : 0.56)
  };
}

function enemyMuzzle(enemy) {
  const muzzle = enemy.muzzle ??
    enemy.spec?.muzzle ??
    {};

  const exposure = enemy.sentry
    ? enemy.exposure ?? 1
    : 1;

  const offsetX = muzzle.x ??
    enemy.width * 0.37;

  const offsetY = muzzle.y ??
    (enemy.flying ? 0 : -enemy.height * 0.61);

  return {
    x: enemy.x + offsetX * enemy.facing,
    y: enemy.y + offsetY * exposure
  };
}

function setTarget(enemy, hero, dt, high = false) {
  const point = heroTarget(hero, high);

  const origin = enemyMuzzle(enemy);

  const dx = point.x - origin.x;
  const dy = point.y - origin.y;

  const distance = Math.hypot(dx, dy);

  const desired = Math.atan2(dy, dx);

  enemy.targetId = hero.id;
  enemy.targetX = point.x;
  enemy.targetY = point.y;

  enemy.ai.targetId = hero.id;
  enemy.ai.targetX = point.x;
  enemy.ai.targetY = point.y;

  enemy.aimAngle = lerpAngle(
    enemy.aimAngle,
    desired,
    1 - Math.exp(-11.7 * dt)
  );

  enemy.localAimAngle = Math.atan2(
    Math.sin(enemy.aimAngle),
    Math.cos(enemy.aimAngle) * enemy.facing
  );

  enemy.aimDirection = {
    x: Math.cos(enemy.aimAngle),
    y: Math.sin(enemy.aimAngle)
  };

  return {
    point,
    origin,
    dx,
    dy,
    distance,
    direction: Math.sign(hero.x - enemy.x) ||
      enemy.facing
  };
}

function fireRange(enemy) {
  return specValue(
    enemy,
    [
      'fireRange',
      'attackRange',
      'shootRange',
      'range',
      'detectionRange'
    ],
    defaultsOf(enemy).range
  );
}

function telegraphDuration(enemy) {
  return Math.max(
    STEP,
    specValue(
      enemy,
      [
        'telegraphDuration',
        'windup',
        'windupDuration',
        'chargeDuration',
        'telegraph'
      ],
      defaultsOf(enemy).telegraph
    )
  );
}

function attackCooldown(enemy) {
  const base = specValue(
    enemy,
    [
      'fireCooldown',
      'attackCooldown',
      'cooldown',
      'fireInterval',
      'attackInterval'
    ],
    defaultsOf(enemy).cooldown
  );

  const variation = enemy.ai.variation ?? 1;

  return Math.max(
    0.15,
    base * variation *
      (enemy.cooldownMultiplier ?? 1)
  );
}

function setCooldown(enemy, duration) {
  enemy.cooldown = duration;
  enemy.fireCooldown = duration;
  enemy.ai.cooldown = duration;
}

function beginTelegraph(enemy, game, intent) {
  const duration = telegraphDuration(enemy);

  setEnemyState(enemy, 'telegraph', duration);

  enemy.charging = true;
  enemy.telegraph = 0;
  enemy.telegraphProgress = 0;
  enemy.ai.intent = intent;

  const point = {
    x: enemy.targetX,
    y: enemy.targetY
  };

  enemy.ai.lockedTarget = point;

  emit(game, 'ENEMY_TELEGRAPH', 'enemyTelegraph', {
    id: enemy.id,
    enemyId: enemy.id,
    enemyType: enemy.enemyType,
    x: enemy.x,
    y: enemy.y - (enemy.flying ? 0 : enemy.height * 0.59),
    targetX: point.x,
    targetY: point.y,
    duration,
    intent,
    color: enemy.lensColor,
    seed: hash32(enemy.seed ^ enemy.ai.attackCount)
  });
}

function advanceTelegraph(enemy) {
  enemy.telegraphProgress = saturate(
    enemy.stateTime / Math.max(STEP, enemy.stateDuration)
  );

  enemy.telegraph = smoothstep(
    0,
    1,
    enemy.telegraphProgress
  );

  enemy.charging = true;

  return enemy.stateTime + 1e-8 >= enemy.stateDuration;
}

function cubic(a, b, c, d, t) {
  const u = 1 - t;

  return u * u * u * a +
    3 * u * u * t * b +
    3 * u * t * t * c +
    t * t * t * d;
}

function sampleFlight(path, t) {
  const u = saturate(t);

  return {
    x: cubic(
      path.start.x,
      path.controlA.x,
      path.controlB.x,
      path.end.x,
      u
    ),

    y: cubic(
      path.start.y,
      path.controlA.y,
      path.controlB.y,
      path.end.y,
      u
    )
  };
}

function setFlightPosition(enemy, point, dt) {
  const x = enemy.x;
  const y = enemy.y;

  enemy.x = point.x;
  enemy.y = point.y;

  enemy.vx = dt > 0
    ? (enemy.x - x) / dt
    : 0;

  enemy.vy = dt > 0
    ? (enemy.y - y) / dt
    : 0;

  enemy.bank = damp(
    enemy.bank ?? 0,
    clamp(enemy.vx / 713, -0.57, 0.57),
    12,
    dt
  );

  enemy.rotation = damp(
    enemy.rotation ?? 0,
    clamp(
      enemy.vy / 940 +
      enemy.bank * 0.17,
      -0.51,
      0.51
    ),
    10,
    dt
  );
}

function waveRecords(zoneId) {
  const source = wavesForZone(zoneId) ??
    lookup(WAVE_LISTS, zoneId) ??
    [];

  const records = Array.isArray(source)
    ? source
    : source.waves ??
      source.encounters ??
      list(source);

  return records.map((item, index) => ({
    ...clone(item),
    id: item.id ?? `${zoneId}:wave:${index}`,
    zoneId: item.zoneId ?? zoneId,
    index
  }));
}

function normalizeWaveId(value) {
  return typeof value === 'object'
    ? value.id ?? value.waveId
    : value;
}

function triggerPosition(wave) {
  return wave.triggerX ??
    wave.activationX ??
    wave.atX ??
    wave.startX ??
    wave.trigger?.x ??
    (
      typeof wave.trigger === 'number'
        ? wave.trigger
        : undefined
    ) ??
    wave.x;
}

function waveOrigin(wave, game) {
  const hero = heroOf(game);

  const origin = wave.origin ??
    wave.position ??
    wave.spawn ??
    {};

  const x = origin.x ??
    wave.originX ??
    wave.spawnX ??
    wave.x ??
    (
      (hero?.x ?? 0) + (wave.offsetX ?? 519)
    );

  const y = origin.y ??
    wave.originY ??
    wave.spawnY ??
    wave.y ??
    groundAt(game, x, hero?.y ?? 0);

  return { x, y };
}

function relativePosition(item, origin, direction = 1) {
  const relative = item.relative ??
    item.local ??
    item.space === 'local';

  const x = Number.isFinite(item.x)
    ? relative
      ? origin.x + item.x * direction
      : item.x
    : origin.x + (
      item.offsetX ??
      item.dx ??
      item.offset?.x ??
      0
    ) * direction;

  const y = Number.isFinite(item.y)
    ? relative
      ? origin.y + item.y
      : item.y
    : origin.y + (
      item.offsetY ??
      item.dy ??
      item.offset?.y ??
      0
    );

  return { x, y };
}

export function setEnemyState(enemy, state, duration = 0) {
  if (!enemy) return null;

  const previous = enemy.state;

  enemy.state = state;
  enemy.stateTime = 0;
  enemy.stateAge = 0;

  enemy.stateDuration = Math.max(
    0,
    finite(duration, 0)
  );

  enemy.stateTimer = enemy.stateDuration;
  enemy.stateProgress = 0;

  enemy.previousState = previous;

  if (!enemy.ai) enemy.ai = {};

  enemy.ai.previousState = previous;
  enemy.ai.state = state;
  enemy.ai.stateTime = 0;
  enemy.ai.stateDuration = enemy.stateDuration;
  enemy.ai.timer = enemy.stateDuration;
  enemy.ai.intent = state;

  if (state !== 'telegraph' && state !== 'charge') {
    enemy.charging = false;
    enemy.telegraph = 0;
    enemy.telegraphProgress = 0;
  }

  if (enemy.animation) {
    enemy.animation.previousState = previous;
    enemy.animation.state = state;
    enemy.animation.stateTime = 0;
  }

  return enemy;
}

export function isEnemyExposed(enemy) {
  if (!isAlive(enemy)) return false;

  if (
    enemy.hidden ||
    enemy.spawnDelay > 0 ||
    enemy.visible === false ||
    enemy.collidable === false ||
    enemy.state === 'hidden' ||
    enemy.state === 'dormant' ||
    enemy.state === 'destroyed'
  ) return false;

  return (enemy.exposure ?? 1) >= (
    enemy.sentry ? 0.27 : 0.19
  );
}

export function predictEnemyPosition(enemy, seconds = 0) {
  if (!enemy) return null;

  const time = Math.max(0, finite(seconds));

  if (
    enemy.ai?.flightPath &&
    (
      enemy.state === 'dive' ||
      enemy.state === 'return' ||
      enemy.state === 'recoverFlight'
    )
  ) {
    const path = enemy.ai.flightPath;

    const t = (enemy.stateTime + time) /
      Math.max(STEP, enemy.stateDuration);

    const point = sampleFlight(path, t);

    return {
      ...point,
      vx: enemy.vx,
      vy: enemy.vy,
      time,
      state: enemy.state
    };
  }

  let x = enemy.x + (enemy.vx ?? 0) * time;
  let y = enemy.y + (enemy.vy ?? 0) * time;

  if (enemy.flying && enemy.state === 'hover') {
    const phase = enemy.flightPhase +
      time * (enemy.hoverFrequency ?? 2.71);

    y = (enemy.ai.hoverY ?? enemy.homeY) +
      Math.sin(phase) * (enemy.hoverAmplitude ?? 23);
  } else if (enemy.pod && !enemy.grounded) {
    const gravity = enemy.gravity ??
      PHYSICS_CONSTANTS.gravity;

    y += 0.5 * gravity * time * time;

    if (Number.isFinite(enemy.groundY)) {
      y = Math.min(y, enemy.groundY);
    }
  } else if (
    !enemy.flying &&
    !enemy.sentry &&
    enemy.state === 'patrol'
  ) {
    x = clamp(x, enemy.patrolLeft, enemy.patrolRight);
  }

  return {
    x,
    y,
    vx: enemy.vx ?? 0,
    vy: enemy.vy ?? 0,
    time,
    state: enemy.state
  };
}

export function getEnemyIntent(enemy) {
  if (!enemy) return null;

  const ai = enemy.ai ?? {};

  const telegraph = enemy.state === 'telegraph' ||
    enemy.state === 'charge';

  const diving = enemy.state === 'dive';

  const remaining = Math.max(
    0,
    (enemy.stateDuration ?? 0) -
      (enemy.stateTime ?? 0)
  );

  const point = ai.lockedTarget ?? {
    x: enemy.targetX,
    y: enemy.targetY
  };

  const origin = enemyMuzzle(enemy);

  const predicted = predictEnemyPosition(
    enemy,
    Math.min(remaining, 0.45)
  );

  return {
    id: enemy.id,
    enemyId: enemy.id,
    enemyType: enemy.enemyType,
    state: enemy.state,
    intent: ai.intent ?? enemy.state,
    action: ai.intent ?? enemy.state,
    x: enemy.x,
    y: enemy.y,
    vx: enemy.vx,
    vy: enemy.vy,
    origin,
    target: { ...point },
    targetX: point.x,
    targetY: point.y,
    predicted,
    direction: { ...enemy.aimDirection },
    aimAngle: enemy.aimAngle,
    facing: enemy.facing,
    telegraph,
    charging: Boolean(enemy.charging),
    telegraphProgress: enemy.telegraphProgress ?? 0,
    exposure: enemy.exposure ?? 1,
    exposed: isEnemyExposed(enemy),
    diving,
    flying: Boolean(enemy.flying),
    sentry: Boolean(enemy.sentry),
    contactDamage: enemy.contactDamage ?? 1,
    projectileType: enemy.projectileType,
    cooldown: enemy.fireCooldown ?? 0,
    timeToAttack: telegraph
      ? remaining
      : enemy.state === 'burst'
        ? enemy.burstTimer ?? 0
        : enemy.fireCooldown ?? 0,
    timeRemaining: remaining,
    danger: !isEnemyExposed(enemy)
      ? 0
      : diving
        ? 1
        : telegraph
          ? 0.63 + (enemy.telegraph ?? 0) * 0.37
          : enemy.pod
            ? 0.68
            : 0.29
  };
}

export class EnemyDirector {
  constructor(seed = GAME.seed) {
    this.seed = seed >>> 0;

    this.zoneId = null;
    this.time = 0;
    this.zoneTime = 0;
    this.tick = 0;

    this.waves = [];
    this.waveById = new Map();

    this.activated = new Set();
    this.completed = new Set();
    this.destroyed = new Set();

    this.pending = [];
    this.activeWaves = new Map();

    this.encounters = new Set();

    this._spawnSerial = 0;
    this._scheduleSerial = 0;
    this._game = null;

    this.stats = {
      spawned: 0,
      destroyed: 0,
      retired: 0,
      wavesActivated: 0,
      wavesCompleted: 0,
      shots: 0,
      dives: 0,
      hazards: 0
    };
  }

  loadZone(zoneId) {
    const id = typeof zoneId === 'object'
      ? zoneId.id ?? zoneId.zoneId
      : zoneId;

    this.zoneId = id;
    this.zoneTime = 0;

    this.waves = waveRecords(id);
    this.waveById.clear();

    for (const wave of this.waves) {
      this.waveById.set(wave.id, wave);
    }

    this.pending = this.pending.filter(item =>
      item.persistent ||
      item.zoneId === id
    );

    return this;
  }

  _schedule(kind, spec, delay = 0) {
    const item = {
      kind,
      spec: clone(spec),
      at: this.time + Math.max(0, finite(delay)),
      serial: this._scheduleSerial++,
      zoneId: spec.zoneId ?? this.zoneId,
      persistent: Boolean(spec.persistent)
    };

    this.pending.push(item);

    this.pending.sort((a, b) =>
      a.at - b.at ||
      a.serial - b.serial
    );

    return item;
  }

  _processPending(game) {
    let processed = 0;

    while (
      this.pending.length &&
      this.pending[0].at <= this.time + 1e-8 &&
      processed < 128
    ) {
      const item = this.pending.shift();
      processed++;

      if (
        !item.persistent &&
        item.zoneId &&
        item.zoneId !== this.zoneId
      ) continue;

      const spec = item.spec;

      if (item.kind === 'enemy') {
        const enemy = this.spawnEnemy({
          ...spec,
          delay: 0,
          spawnDelay: 0,
          scheduled: true
        }, game);

        if (!enemy && !spec.optional) {
          const attempts = (spec.attempts ?? 0) + 1;

          if (attempts < 12) {
            this._schedule('enemy', {
              ...spec,
              attempts
            }, 0.17);
          }
        }
      } else if (item.kind === 'formation') {
        this.spawnFormation({
          ...spec,
          delay: 0,
          scheduled: true
        }, game);
      } else if (item.kind === 'wave') {
        this.activateWave(spec.waveId ?? spec.id, game);
      } else if (item.kind === 'hazard') {
        if (game?.combat?.spawnHazard) {
          game.combat.spawnHazard(game, spec);
          this.stats.hazards++;
        }
      } else if (item.kind === 'setpiece') {
        game?.setpieces?.activate?.(
          spec.id ?? spec.targetId ?? spec.type,
          spec
        );
      }
    }
  }

  _waveEligible(wave, game) {
    const hero = heroOf(game);

    if (!hero || hero.dead || hero.coverPose) return false;

    if (
      this.activated.has(wave.id) ||
      wave.enabled === false ||
      wave.manual ||
      wave.manualOnly ||
      wave.directorOnly &&
        game.mode !== GAME.modes.DIRECTOR
    ) return false;

    const inDirector = Boolean(
      game.directorActive ||
      game.mode === GAME.modes.DIRECTOR ||
      game.director?.active
    );

    if (wave.playerOnly && inDirector) return false;

    if (wave.auto === false || wave.automatic === false) {
      return false;
    }

    if (
      inDirector &&
      game.suppressAutomaticWaves === true
    ) return false;

    const trigger = triggerPosition(wave);

    const time = wave.triggerTime ??
      wave.atTime ??
      wave.trigger?.time;

    if (Number.isFinite(trigger) && hero.x < trigger) {
      return false;
    }

    if (Number.isFinite(time) && this.zoneTime < time) {
      return false;
    }

    if (
      Number.isFinite(wave.endTriggerX) &&
      hero.x > wave.endTriggerX
    ) return false;

    if (
      Number.isFinite(trigger) &&
      hero.x - trigger >
        (wave.activationWindow ?? 1270) &&
      !wave.mandatory
    ) return false;

    if (
      wave.requiresWave &&
      !this.completed.has(wave.requiresWave)
    ) return false;

    if (wave.requires && Array.isArray(wave.requires)) {
      for (const id of wave.requires) {
        if (!this.completed.has(id)) return false;
      }
    }

    return Number.isFinite(trigger) ||
      Number.isFinite(time) ||
      wave.auto === true;
  }

  _scheduleHazardGroup(source, game, wave = {}) {
    const group = typeof source === 'string'
      ? lookup(HAZARD_GROUPS, source)
      : source;

    if (!group) return;

    const origin = waveOrigin(wave, game);

    const entries = Array.isArray(group)
      ? group
      : group.hazards ??
        group.eruptions ??
        group.points ??
        group.bursts ??
        group.items ??
        [group];

    const interval = group.interval ??
      group.spacingTime ??
      0;

    let index = 0;

    for (const raw of entries) {
      const item = Array.isArray(raw)
        ? { x: raw[0], y: raw[1] }
        : typeof raw === 'number'
          ? { x: raw }
          : raw;

      if (!item) continue;

      const point = relativePosition(
        item,
        origin,
        wave.direction ?? 1
      );

      const x = point.x;
      const y = item.y !== undefined ||
        item.offsetY !== undefined
        ? point.y
        : groundAt(game, x, origin.y);

      const delay = item.at ??
        item.time ??
        item.spawnDelay ??
        index * interval;

      this._schedule('hazard', {
        ...group.defaults,
        ...item,
        id: item.id ??
          `${wave.id ?? group.id ?? 'hazard'}:hazard:${index}`,
        kind: item.kind ?? group.kind ?? 'eruption',
        hazardType: item.hazardType ??
          group.hazardType ??
          'eruption',
        x,
        y,
        radius: item.radius ??
          group.radius ??
          73,
        delay: item.warningTime ??
          item.telegraphDuration ??
          item.delay ??
          group.warningTime ??
          0.51,
        lifetime: item.lifetime ??
          group.lifetime ??
          0.97,
        damage: item.damage ?? group.damage ?? 1,
        waveId: wave.id,
        zoneId: this.zoneId,
        seed: hash32(
          this.seed ^ stringSeed(wave.id) ^ index
        )
      }, delay);

      index++;
    }
  }

  activateWave(id, game = this._game) {
    if (!game) return null;

    const supplied = typeof id === 'object'
      ? id
      : null;

    const key = normalizeWaveId(id);

    let wave = supplied ??
      this.waveById.get(key) ??
      this.waves.find(item => item.id === key);

    if (!wave) {
      const encounter = lookup(DIRECTOR_ENCOUNTERS, key);

      if (encounter) {
        return this.activateEncounter(encounter, game);
      }

      for (const records of Object.values(WAVE_LISTS)) {
        const candidate = Array.isArray(records)
          ? records.find(item => item.id === key)
          : lookup(records, key);

        if (candidate) {
          wave = candidate;
          break;
        }
      }
    }

    if (!wave) return null;

    const waveId = wave.id ??
      `${this.zoneId}:wave:${this._scheduleSerial}`;

    if (
      this.activated.has(waveId) &&
      !wave.repeatable &&
      !wave.force
    ) {
      return this.activeWaves.get(waveId) ?? null;
    }

    this.activated.add(waveId);

    const origin = waveOrigin(wave, game);

    const state = {
      id: waveId,
      zoneId: this.zoneId,
      startTime: this.time,
      age: 0,
      active: true,
      completed: false,
      spawned: 0,
      destroyed: 0,
      retired: 0,
      enemyIds: [],
      remaining: 0,
      mandatory: Boolean(wave.mandatory),
      origin,
      seed: hash32(this.seed ^ stringSeed(waveId))
    };

    this.activeWaves.set(waveId, state);

    this.stats.wavesActivated++;

    emit(game, 'WAVE_START', 'waveStart', {
      id: waveId,
      waveId,
      zoneId: this.zoneId,
      x: origin.x,
      y: origin.y,
      seed: state.seed
    });

    const base = {
      waveId,
      zoneId: this.zoneId,
      encounterId: wave.encounterId,
      director: Boolean(wave.director),
      mandatory: Boolean(wave.mandatory),
      facing: wave.facing ?? -1,
      direction: wave.direction ?? 1,
      origin
    };

    const formationEntries = wave.formations ??
      (
        wave.formation || wave.formationId
          ? [wave.formation ?? wave.formationId]
          : []
      );

    for (const entry of formationEntries) {
      const formation = typeof entry === 'string'
        ? { formationId: entry }
        : entry;

      const spec = {
        ...base,
        ...formation,
        formationId: formation.formationId ??
          formation.formation ??
          formation.id,
        origin: formation.origin ?? origin,
        delay: formation.delay ??
          wave.delay ??
          0
      };

      if (spec.delay > 0) {
        this._schedule('formation', spec, spec.delay);
      } else {
        this.spawnFormation(spec, game);
      }
    }

    let entries = wave.enemies ??
      wave.spawns ??
      wave.members ??
      wave.units ??
      [];

    if (!Array.isArray(entries)) entries = list(entries);

    if (
      !entries.length &&
      !formationEntries.length &&
      (
        wave.enemyType ||
        wave.archetype ||
        ENEMY_ARCHETYPES[wave.type]
      )
    ) {
      const count = Math.max(1, wave.count ?? 1);

      entries = Array.from({ length: count }, (_, index) => ({
        ...wave,
        id: undefined,
        enemyType: wave.enemyType ??
          wave.archetype ??
          wave.type,

        x: origin.x +
          index * (wave.spacing ?? 137) *
          (wave.direction ?? 1),

        y: wave.y,
        delay: (wave.delay ?? 0) +
          index * (wave.interval ?? 0)
      }));
    }

    for (let i = 0; i < entries.length; i++) {
      const raw = entries[i];

      const item = typeof raw === 'string'
        ? { enemyType: raw }
        : raw;

      if (!item) continue;

      if (item.formationId || item.formation) {
        this.spawnFormation({
          ...base,
          ...item,
          origin: item.origin ?? origin
        }, game);

        continue;
      }

      const point = relativePosition(
        item,
        origin,
        wave.direction ?? 1
      );

      const spec = {
        ...base,
        ...item,
        x: point.x,
        y: item.y !== undefined ||
          item.offsetY !== undefined ||
          item.dy !== undefined
          ? point.y
          : undefined,
        spawnId: item.spawnId ??
          item.id ??
          `${waveId}:unit:${i}`,
        formationIndex: i
      };

      delete spec.origin;

      const delay = item.delay ??
        item.at ??
        item.time ??
        item.spawnDelay ??
        (
          (wave.delay ?? 0) +
          i * (wave.interval ?? wave.stagger ?? 0)
        );

      if (delay > 0) {
        this._schedule('enemy', spec, delay);
      } else {
        this.spawnEnemy(spec, game);
      }
    }

    const hazards = wave.hazardGroups ??
      wave.hazards ??
      (
        wave.hazardGroup
          ? [wave.hazardGroup]
          : []
      );

    for (const hazard of hazards) {
      this._scheduleHazardGroup(hazard, game, wave);
    }

    for (const setpiece of wave.setpieces ?? []) {
      const spec = typeof setpiece === 'string'
        ? { id: setpiece }
        : setpiece;

      this._schedule(
        'setpiece',
        spec,
        spec.delay ?? spec.at ?? 0
      );
    }

    this._processPending(game);

    return state;
  }

  activateEncounter(id, game = this._game) {
    if (!game) return null;

    const encounter = typeof id === 'object'
      ? id
      : lookup(DIRECTOR_ENCOUNTERS, id) ??
        getEncounter(id);

    if (!encounter) return null;

    const key = encounter.id ??
      String(id);

    if (
      this.encounters.has(key) &&
      !encounter.repeatable
    ) return encounter;

    this.encounters.add(key);

    const waves = encounter.waves ??
      encounter.waveIds ??
      (
        encounter.waveId
          ? [encounter.waveId]
          : []
      );

    for (const entry of waves) {
      if (typeof entry === 'string') {
        this.activateWave(entry, game);
      } else if (entry) {
        const waveId = entry.waveId ?? entry.id;

        if (
          waveId &&
          this.waveById.has(waveId) &&
          !entry.enemies &&
          !entry.spawns
        ) {
          if (entry.delay > 0 || entry.at > 0) {
            this._schedule('wave', {
              waveId,
              zoneId: this.zoneId
            }, entry.delay ?? entry.at);
          } else {
            this.activateWave(waveId, game);
          }
        } else {
          this.activateWave({
            ...entry,
            director: true,
            encounterId: key
          }, game);
        }
      }
    }

    if (
      encounter.enemies ||
      encounter.spawns ||
      encounter.formation ||
      encounter.formations ||
      encounter.hazards ||
      encounter.hazardGroups
    ) {
      this.activateWave({
        ...encounter,
        id: `${key}:direct`,
        director: true,
        encounterId: key
      }, game);
    }

    return encounter;
  }

  spawnFormation(spec, game = this._game) {
    if (!game || !spec) return [];

    if (typeof spec === 'string') {
      spec = { formationId: spec };
    }

    if (spec.delay > 0 && !spec.scheduled) {
      this._schedule('formation', spec, spec.delay);
      return [];
    }

    const id = spec.formationId ??
      spec.formation ??
      spec.id;

    const definition = typeof id === 'object'
      ? id
      : lookup(FORMATIONS, id);

    const origin = spec.origin ??
      waveOrigin(spec, game);

    const direction = spec.direction < 0 ? -1 : 1;

    let members = null;
    let resolved = false;

    if (definition && typeof id !== 'object') {
      const result = resolveFormation(
        id,
        origin,
        direction
      );

      if (Array.isArray(result)) {
        members = result;
        resolved = true;
      } else if (result?.members || result?.spawns) {
        members = result.members ?? result.spawns;
        resolved = true;
      }
    }

    if (!members?.length) {
      members = spec.members ??
        spec.enemies ??
        definition?.members ??
        definition?.enemies ??
        definition?.spawns ??
        definition?.units ??
        (
          Array.isArray(definition)
            ? definition
            : []
        );
    }

    if (!members.length && spec.enemyType) {
      members = Array.from(
        { length: Math.max(1, spec.count ?? 1) },
        (_, index) => ({
          enemyType: spec.enemyType,
          offsetX: index * (spec.spacing ?? 137),
          delay: index * (spec.interval ?? 0)
        })
      );
    }

    const result = [];

    for (let i = 0; i < members.length; i++) {
      const source = members[i];

      const member = typeof source === 'string'
        ? { enemyType: source }
        : source;

      if (!member) continue;

      const point = resolved
        ? {
          x: member.x ?? origin.x,
          y: member.y ?? origin.y
        }
        : relativePosition(
          {
            ...member,
            relative: member.relative ??
              member.local ??
              true
          },
          origin,
          direction
        );

      const enemySpec = {
        ...spec.defaults,
        ...member,

        enemyType: member.enemyType ??
          member.archetype ??
          member.type ??
          member.kind ??
          spec.enemyType ??
          definition?.enemyType ??
          'brassback',

        x: point.x,

        y: member.y !== undefined ||
          member.offsetY !== undefined ||
          member.dy !== undefined ||
          resolved
          ? point.y
          : undefined,

        facing: member.facing ??
          spec.facing ??
          -direction,

        waveId: spec.waveId,
        encounterId: spec.encounterId,
        formationId: typeof id === 'object'
          ? id.id
          : id,

        formationIndex: i,

        spawnId: member.spawnId ??
          member.id ??
          `${spec.waveId ?? id ?? 'group'}:member:${i}`,

        zoneId: spec.zoneId ?? this.zoneId,
        director: spec.director ?? false,
        mandatory: member.mandatory ??
          spec.mandatory ??
          false
      };

      const delay = member.delay ??
        member.at ??
        member.time ??
        (
          i * (
            spec.interval ??
            spec.stagger ??
            definition?.interval ??
            definition?.stagger ??
            0
          )
        );

      if (delay > 0) {
        this._schedule('enemy', enemySpec, delay);
      } else {
        const enemy = this.spawnEnemy(enemySpec, game);

        if (enemy) result.push(enemy);
      }
    }

    return result;
  }

  spawnEnemy(spec = {}, game = this._game) {
    if (!game?.entities) return null;

    if (typeof spec === 'string') {
      spec = { enemyType: spec };
    }

    if (
      !spec.scheduled &&
      (spec.delay > 0 || spec.spawnDelay > 0)
    ) {
      this._schedule(
        'enemy',
        spec,
        spec.delay ?? spec.spawnDelay
      );

      return null;
    }

    const activeEnemies = game.entities.findByType('enemy');

    if (
      activeEnemies.length >= MAX_ACTIVE &&
      !spec.mandatory &&
      !spec.force
    ) return null;

    const hero = heroOf(game);

    const type = normalizeType(spec);

    const archetype = ENEMY_ARCHETYPES[type] ??
      getEnemySpec(type) ??
      {};

    const flying = type === 'pendulum' ||
      archetype.flying;

    const sentry = type === 'iris' ||
      archetype.family === 'sentry';

    const socketId = spec.socketId ??
      spec.hatchId ??
      (
        typeof spec.socket === 'string'
          ? spec.socket
          : spec.socket?.id
      );

    let socket = socketId
      ? game.terrain?.getSocket?.(socketId)
      : null;

    if (!socket && spec.buildingId) {
      socket = game.terrain?.getSocket?.(spec.buildingId);
    }

    if (socket?.occupied && !spec.force) {
      const occupant = game.entities.get(socket.occupantId);

      if (occupant && isAlive(occupant)) return null;
    }

    const x = spec.x ??
      socket?.x ??
      spec.position?.x ??
      (hero?.x ?? 0) + (spec.offsetX ?? 483);

    const floor = groundAt(
      game,
      x,
      hero?.groundY ?? hero?.y ?? 0
    );

    const ground = spec.groundY ?? floor;

    const height = spec.hoverHeight ??
      archetype.hoverHeight ??
      archetype.altitude ??
      223;

    let y = spec.y ??
      socket?.y ??
      spec.position?.y;

    if (!Number.isFinite(y)) {
      y = flying
        ? ground - height
        : ground;
    }

    if (
      flying &&
      spec.absoluteY !== true &&
      Math.abs(y - ground) < 42
    ) {
      y = ground - height;
    }

    if (
      !flying &&
      !sentry &&
      spec.snapToGround !== false &&
      !spec.platformId &&
      (
        !Number.isFinite(spec.y) ||
        Math.abs(y - ground) < 31
      )
    ) {
      y = ground;
    }

    if (sentry && socket) {
      y = socket.baseY ?? socket.y;
    }

    const serial = ++this._spawnSerial;

    const seed = spec.seed ??
      hash32(
        this.seed ^
        Math.imul(serial, 0x71319) ^
        stringSeed(spec.spawnId ?? type)
      );

    const entityId = spec.entityId ??
      (
        spec.id !== undefined &&
        !game.entities.has(spec.id)
          ? spec.id
          : null
      );

    const spawn = {
      ...spec,
      id: entityId,
      spawnId: spec.spawnId ??
        spec.id ??
        `${this.zoneId}:enemy:${serial}`,

      x,
      y,
      seed,
      groundY: ground,

      facing: spec.facing ??
        Math.sign((hero?.x ?? x - 1) - x) ??
        -1,

      socketId: socket?.id ?? socketId ?? null,

      hatchId: spec.hatchId ??
        socket?.hatchId ??
        socket?.id ??
        null,

      buildingId: spec.buildingId ??
        socket?.buildingId ??
        null,

      zoneId: spec.zoneId ?? this.zoneId,

      delay: 0,
      spawnDelay: 0
    };

    const enemy = createEnemy(type, spawn, seed);

    enemy.ai.spawnSerial = serial;
    enemy.ai.initialX = x;
    enemy.ai.initialY = y;

    enemy.ai.hoverY = y;
    enemy.ai.hoverX = x;

    enemy.ai.attackCount = 0;
    enemy.ai.cycle = 0;

    enemy.cooldownMultiplier = spec.cooldownMultiplier ??
      1;

    enemy.speedMultiplier = spec.speedMultiplier ??
      1;

    enemy.ai.aggression = spec.aggression ??
      archetype.aggression ??
      1;

    enemy.ai.initialDelay = spec.initialDelay ??
      enemy.fireCooldown;

    enemy.ai.highShot = spec.highShot ??
      (sentry && serial % 2 === 1);

    enemy.ai.noRetreat = Boolean(spec.noRetreat);
    enemy.ai.noFire = Boolean(spec.noFire);

    enemy.ai.behavior = spec.behavior ??
      archetype.behavior ??
      'standard';

    enemy.ai.activationRange = spec.activationRange ??
      archetype.activationRange ??
      831;

    enemy.ai.retireDistance = spec.retireDistance ??
      972;

    enemy.gravity = spec.gravity ??
      archetype.gravity ??
      PHYSICS_CONSTANTS.gravity;

    enemy.stepHeight = spec.stepHeight ??
      archetype.stepHeight ??
      17;

    enemy.hoverAmplitude = spec.hoverAmplitude ??
      archetype.hoverAmplitude ??
      23;

    enemy.hoverFrequency = spec.hoverFrequency ??
      archetype.hoverFrequency ??
      2.71;

    if (spec.emerge === false || spec.activeImmediately) {
      enemy.exposure = 1;
      enemy.emergenceProgress = 1;
      enemy.collidable = true;

      setEnemyState(
        enemy,
        flying
          ? 'hover'
          : sentry
            ? 'track'
            : enemy.pod
              ? 'roll'
              : 'advance'
      );
    }

    const added = game.entities.add(enemy);

    if (!added) return null;

    if (socket) {
      socket.occupied = true;
      socket.occupantId = enemy.id;

      if (game.setpieces?.activate) {
        game.setpieces.activate(
          enemy.hatchId ?? socket.id,
          {
            action: 'openHatch',
            socketId: socket.id,
            occupantId: enemy.id,
            automatic: true,
            hold: 3.4
          }
        );
      }
    }

    if (enemy.waveId) {
      const state = this.activeWaves.get(enemy.waveId);

      if (state) {
        state.enemyIds.push(enemy.id);
        state.spawned++;
        state.remaining++;
      }
    }

    this.stats.spawned++;

    emit(game, 'ENEMY_SPAWN', 'enemySpawn', {
      id: enemy.id,
      enemyId: enemy.id,
      enemyType: enemy.enemyType,
      spawnId: enemy.spawnId,
      waveId: enemy.waveId,
      x: enemy.x,
      y: enemy.y,
      socketId: enemy.socketId,
      buildingId: enemy.buildingId,
      duration: enemy.stateDuration,
      seed: enemy.seed
    });

    return enemy;
  }

  _beginBurst(enemy, game) {
    const count = Math.max(
      1,
      Math.round(
        specValue(
          enemy,
          ['burstCount', 'burst', 'shotsPerBurst'],
          defaultsOf(enemy).burstCount ?? 1
        )
      )
    );

    enemy.burstRemaining = count;
    enemy.burstTotal = count;
    enemy.burstTimer = 0;

    enemy.ai.attackCount++;

    setEnemyState(
      enemy,
      'burst',
      count * (
        enemy.spec.burstSpacing ??
        defaultsOf(enemy).burstSpacing ??
        0.16
      )
    );

    enemy.ai.intent = 'fire';

    this._updateBurst(enemy, game, 0);
  }

  _fire(enemy, game) {
    const hero = heroOf(game);

    if (
      !hero ||
      !isAlive(hero) ||
      enemy.ai.noFire ||
      !isEnemyExposed(enemy)
    ) return null;

    const origin = enemyMuzzle(enemy);

    const projectileType = enemy.projectileType ??
      enemy.enemyType;

    const projectile = typeof projectileType === 'object'
      ? projectileType
      : PROJECTILES[projectileType] ??
        PROJECTILES.enemy ??
        {};

    const speed = projectile.speed ??
      enemy.spec.projectileSpeed ??
      429;

    const locked = enemy.ai.lockedTarget ??
      heroTarget(hero, enemy.ai.highShot);

    const dx = locked.x - origin.x;

    const flightTime = clamp(
      Math.abs(dx) / Math.max(1, speed),
      0,
      0.57
    );

    const leading = enemy.sentry ? 0.37 : 0.2;

    let targetX = locked.x +
      hero.vx * flightTime * leading;

    let targetY = locked.y;

    if (enemy.sentry && enemy.ai.highShot) {
      targetY = hero.y -
        (hero.standingHeight ?? 178) * 0.83;
    }

    if (
      enemy.burstTotal > 1 &&
      enemy.burstRemaining < enemy.burstTotal
    ) {
      targetX += hero.vx * 0.057;

      targetY += (
        enemy.burstTotal - enemy.burstRemaining
      ) * 7;
    }

    const shotIndex = enemy.burstTotal -
      enemy.burstRemaining;

    const seed = hash32(
      enemy.seed ^
      Math.imul(enemy.ai.attackCount + 1, 0x8191) ^
      Math.imul(shotIndex + 1, 0x731)
    );

    const rng = createRng(seed);

    const spread = enemy.spec.spread ??
      enemy.spec.aimSpread ??
      (enemy.sentry ? 0.012 : 0.019);

    const angle = Math.atan2(
      targetY - origin.y,
      targetX - origin.x
    ) + rng.range(-spread, spread);

    const direction = {
      x: Math.cos(angle),
      y: Math.sin(angle)
    };

    enemy.aimAngle = angle;
    enemy.aimDirection = direction;

    const spec = {
      ...projectile,
      projectileType: typeof projectileType === 'string'
        ? projectileType
        : enemy.enemyType,

      kind: enemy.enemyType,
      ownerId: enemy.id,
      ownerType: 'enemy',
      sourceId: enemy.id,
      sourceType: enemy.enemyType,
      team: 'enemy',
      friendly: false,
      speed,
      damage: projectile.damage ??
        enemy.spec.projectileDamage ??
        1,
      seed,
      zoneId: this.zoneId,
      ignoreOneWay: true,
      spawnTick: game.tick ?? this.tick
    };

    let shot;

    if (game.combat?.spawnShot) {
      shot = game.combat.spawnShot(
        game,
        enemy,
        origin,
        direction,
        spec
      );
    } else {
      shot = game.entities?.spawnProjectile?.({
        ...spec,
        owner: enemy,
        origin,
        direction
      });

      if (shot) {
        emit(game, 'SHOT', 'shot', {
          id: shot.id,
          ownerId: enemy.id,
          ownerType: 'enemy',
          enemyType: enemy.enemyType,
          projectileType: spec.projectileType,
          x: origin.x,
          y: origin.y,
          direction,
          friendly: false,
          seed
        });
      }
    }

    if (shot === null || shot === false) return null;

    enemy.shotAge = 0;
    enemy.recoil = 1;
    enemy.ai.lastShotTick = game.tick ?? this.tick;

    this.stats.shots++;

    return shot ?? true;
  }

  _updateBurst(enemy, game, dt) {
    enemy.burstTimer -= dt;

    if (
      enemy.burstRemaining > 0 &&
      enemy.burstTimer <= 0
    ) {
      this._fire(enemy, game);

      enemy.burstRemaining--;

      enemy.burstTimer += Math.max(
        STEP,
        specValue(
          enemy,
          ['burstSpacing', 'burstInterval'],
          defaultsOf(enemy).burstSpacing ?? 0.16
        )
      );
    }

    if (enemy.burstRemaining <= 0) {
      const recovery = specValue(
        enemy,
        ['recovery', 'recoveryDuration'],
        defaultsOf(enemy).recovery
      );

      setCooldown(enemy, attackCooldown(enemy));

      setEnemyState(enemy, 'recover', recovery);
      enemy.ai.intent = 'recover';
    }
  }

  updateEmergence(enemy, game, dt = STEP) {
    const hero = heroOf(game);

    if (!hero) return false;

    if (enemy.state === 'hidden' || enemy.state === 'dormant') {
      const distance = Math.abs(hero.x - enemy.x);

      if (
        distance > enemy.ai.activationRange ||
        enemy.spawnDelay > 0
      ) {
        enemy.hidden = true;
        enemy.collidable = false;
        enemy.exposure = 0;
        enemy.emergenceProgress = 0;

        return true;
      }

      enemy.hidden = false;

      setEnemyState(
        enemy,
        'emerge',
        specValue(
          enemy,
          ['emergence', 'emergeDuration'],
          defaultsOf(enemy).emerge
        )
      );

      if (enemy.hatchId) {
        game.setpieces?.activate?.(enemy.hatchId, {
          action: 'openHatch',
          occupantId: enemy.id,
          automatic: true
        });
      }
    }

    if (
      enemy.state !== 'emerge' &&
      enemy.state !== 'emerging' &&
      enemy.state !== 'rise'
    ) return false;

    const duration = Math.max(
      STEP,
      enemy.stateDuration ||
        defaultsOf(enemy).emerge
    );

    const t = saturate(enemy.stateTime / duration);

    let exposure = smootherstep(0, 1, t);

    if (enemy.sentry && enemy.hatchId) {
      const hatch = game.setpieces?.getHatch?.(
        enemy.hatchId
      );

      if (hatch && !hatch.destroyed) {
        exposure = Math.min(
          exposure,
          smoothstep(0.13, 0.93, hatch.openness)
        );
      }
    }

    enemy.exposure = exposure;
    enemy.emergenceProgress = exposure;
    enemy.hidden = false;

    enemy.collidable = exposure > (
      enemy.sentry ? 0.27 : 0.19
    );

    if (enemy.flying) {
      enemy.y = enemy.homeY -
        (1 - exposure) * 79;

      enemy.bank = (1 - exposure) *
        enemy.facing * -0.37;
    }

    if (t >= 1 && exposure >= 0.97) {
      enemy.exposure = 1;
      enemy.emergenceProgress = 1;
      enemy.collidable = true;

      const next = enemy.flying
        ? 'hover'
        : enemy.sentry
          ? 'track'
          : enemy.pod
            ? 'roll'
            : 'advance';

      setEnemyState(enemy, next);

      emit(game, 'ENEMY_EMERGED', 'enemyEmerged', {
        id: enemy.id,
        enemyId: enemy.id,
        enemyType: enemy.enemyType,
        x: enemy.x,
        y: enemy.y,
        seed: enemy.seed
      });
    }

    return true;
  }

  updateBrassback(enemy, game, dt = STEP) {
    const hero = heroOf(game);
    const target = setTarget(enemy, hero, dt);

    const spec = enemy.spec;
    const defaults = DEFAULTS.brassback;

    const speed = specValue(
      enemy,
      ['walkSpeed', 'moveSpeed', 'speed', 'patrolSpeed'],
      defaults.speed
    ) * enemy.speedMultiplier;

    const acceleration = spec.acceleration ??
      defaults.acceleration;

    const range = fireRange(enemy);
    const minimum = spec.minimumRange ?? 163;
    const preferred = spec.preferredRange ?? 335;

    const beforeX = enemy.x;

    let desiredVX = 0;

    if (
      enemy.state !== 'telegraph' &&
      enemy.state !== 'burst' &&
      enemy.state !== 'recover' &&
      Math.abs(hero.x - enemy.x) > 13
    ) {
      enemy.facing = target.direction;
    }

    switch (enemy.state) {
      case 'telegraph':
        desiredVX = 0;

        if (advanceTelegraph(enemy)) {
          this._beginBurst(enemy, game);
        }
        break;

      case 'burst':
        this._updateBurst(enemy, game, dt);
        break;

      case 'recover':
        if (enemy.stateTime >= enemy.stateDuration) {
          setEnemyState(enemy, 'advance');
        }
        break;

      case 'turn':
        if (enemy.stateTime >= enemy.stateDuration) {
          enemy.facing *= -1;
          setEnemyState(enemy, 'patrol');
        }
        break;

      case 'patrol':
        desiredVX = enemy.facing * speed * 0.67;

        if (
          enemy.x <= enemy.patrolLeft ||
          enemy.x >= enemy.patrolRight
        ) {
          enemy.facing = enemy.x <= enemy.patrolLeft ? 1 : -1;

          setEnemyState(enemy, 'advance');

          desiredVX = enemy.facing * speed * 0.51;
        }

        if (target.distance < range) {
          setEnemyState(enemy, 'advance');
        }
        break;

      default: {
        if (enemy.state !== 'advance') {
          setEnemyState(enemy, 'advance');
        }

        const horizontal = Math.abs(hero.x - enemy.x);

        if (horizontal > preferred) {
          desiredVX = target.direction * speed;
        } else if (horizontal > minimum) {
          desiredVX = target.direction * speed * 0.46;
        } else if (horizontal < minimum * 0.61) {
          desiredVX = -target.direction * speed * 0.34;
        }

        if (
          !enemy.ai.noFire &&
          enemy.fireCooldown <= 0 &&
          target.distance < range &&
          horizontal > 63 &&
          Math.abs(target.dy) < 333
        ) {
          beginTelegraph(enemy, game, 'fire');
          desiredVX = 0;
        }
        break;
      }
    }

    if (enemy.staggerTimer > 0) desiredVX *= 0.13;

    const probeX = enemy.x +
      Math.sign(desiredVX) *
      (enemy.colliderWidth * 0.47 + 9);

    if (Math.abs(desiredVX) > 1 && enemy.grounded) {
      const next = game.terrain?.surfaceBelow?.(
        probeX,
        enemy.y - 27
      );

      if (
        !next ||
        next.top - enemy.y > 79 ||
        next.hazard
      ) {
        desiredVX = 0;

        if (
          enemy.state === 'advance' &&
          enemy.fireCooldown <= 0 &&
          target.distance < range
        ) {
          beginTelegraph(enemy, game, 'fire');
        }
      }
    }

    enemy.vx = approach(
      enemy.vx,
      desiredVX,
      acceleration * dt
    );

    game.physics?.moveCharacter?.(enemy, null, dt);

    const travelled = Math.abs(
      enemy.x - beforeX -
      (enemy.platformDeltaX ?? 0)
    );

    const previous = enemy.walkPhase;

    enemy.walkPhase = wrap(
      enemy.walkPhase +
        travelled /
        Math.max(1, spec.stride ?? defaults.stride) *
        TAU,
      TAU
    );

    enemy.distanceTravelled += travelled;
    enemy.distanceTraveled = enemy.distanceTravelled;

    if (
      enemy.grounded &&
      travelled > 0.05 &&
      Math.floor(previous / Math.PI) !==
        Math.floor(enemy.walkPhase / Math.PI)
    ) {
      emit(game, 'MACHINE_STEP', 'machineStep', {
        id: enemy.id,
        enemyType: enemy.enemyType,
        x: enemy.x,
        y: enemy.y,
        intensity: clamp(Math.abs(enemy.vx) / 127, 0.21, 0.79),
        seed: hash32(enemy.seed ^ this.tick)
      });
    }

    enemy.ai.intent = enemy.charging
      ? 'fire'
      : Math.abs(enemy.vx) > 8
        ? 'advance'
        : enemy.state;
  }

  updateIris(enemy, game, dt = STEP) {
    const hero = heroOf(game);

    const socket = enemy.socketId
      ? game.terrain?.getSocket?.(enemy.socketId)
      : null;

    const hatch = enemy.hatchId
      ? game.setpieces?.getHatch?.(enemy.hatchId)
      : null;

    if (hatch?.destroyed || socket?.active === false) {
      if (game.combat?.destroyMachine) {
        game.combat.destroyMachine(game, enemy, {
          sourceType: 'architecture',
          damage: enemy.health,
          point: { x: enemy.x, y: enemy.y }
        });
      } else {
        this.notifyDestroyed(enemy, game);
        game.entities.remove(enemy.id);
      }

      return;
    }

    if (socket) {
      enemy.x = socket.baseX ?? socket.x;
      enemy.y = socket.baseY ?? socket.y;
    }

    enemy.vx = 0;
    enemy.vy = 0;

    const target = setTarget(
      enemy,
      hero,
      dt,
      enemy.ai.highShot
    );

    if (
      enemy.state !== 'telegraph' &&
      enemy.state !== 'burst'
    ) {
      enemy.facing = target.direction;
    }

    const range = fireRange(enemy);

    switch (enemy.state) {
      case 'retract':
      case 'retracting': {
        const t = saturate(
          enemy.stateTime /
          Math.max(STEP, enemy.stateDuration)
        );

        enemy.exposure = 1 - smootherstep(0, 1, t);
        enemy.emergenceProgress = enemy.exposure;

        enemy.collidable = enemy.exposure > 0.27;

        if (t >= 1) {
          enemy.exposure = 0;
          enemy.collidable = false;
          enemy.hidden = true;

          setEnemyState(
            enemy,
            'sheltered',
            enemy.spec.hiddenDuration ??
              enemy.spec.retractedDuration ??
              0.81
          );

          if (hatch) {
            game.setpieces.activate(hatch.id, {
              action: 'closeHatch',
              open: false,
              occupantId: null,
              automatic: false
            });
          }
        }
        break;
      }

      case 'sheltered': {
        enemy.hidden = true;
        enemy.collidable = false;
        enemy.exposure = 0;

        if (
          enemy.stateTime >= enemy.stateDuration &&
          Math.abs(hero.x - enemy.x) < range + 117
        ) {
          enemy.hidden = false;
          enemy.ai.cycle++;
          enemy.ai.highShot = !enemy.ai.highShot;

          setEnemyState(
            enemy,
            'emerge',
            specValue(
              enemy,
              ['emergence', 'emergeDuration'],
              DEFAULTS.iris.emerge
            )
          );

          if (hatch) {
            game.setpieces.activate(hatch.id, {
              action: 'openHatch',
              occupantId: enemy.id,
              automatic: true
            });
          }
        }
        break;
      }

      case 'telegraph':
        if (advanceTelegraph(enemy)) {
          this._beginBurst(enemy, game);
        }
        break;

      case 'burst':
        this._updateBurst(enemy, game, dt);
        break;

      case 'recover':
        if (enemy.stateTime >= enemy.stateDuration) {
          const cycles = enemy.spec.burstsBeforeRetreat ??
            enemy.spec.burstsPerCycle ??
            2;

          if (
            !enemy.ai.noRetreat &&
            enemy.ai.attackCount > 0 &&
            enemy.ai.attackCount % cycles === 0
          ) {
            setEnemyState(
              enemy,
              'retract',
              enemy.spec.retractDuration ?? 0.43
            );
          } else {
            setEnemyState(enemy, 'track');

            enemy.ai.highShot = !enemy.ai.highShot;
          }
        }
        break;

      default:
        if (enemy.state !== 'track') {
          setEnemyState(enemy, 'track');
        }

        if (
          target.distance < range &&
          enemy.fireCooldown <= 0 &&
          !enemy.ai.noFire &&
          enemy.staggerTimer <= 0 &&
          enemy.exposure > 0.83
        ) {
          beginTelegraph(enemy, game, 'fire');
        }
        break;
    }

    enemy.hatchProgress = hatch?.openness ??
      enemy.exposure;

    enemy.extension = enemy.exposure;
    enemy.riseProgress = enemy.exposure;
  }

  _beginDive(enemy, game) {
    const hero = heroOf(game);

    const direction = Math.sign(hero.x - enemy.x) ||
      enemy.facing;

    const duration = Math.max(
      0.37,
      specValue(
        enemy,
        ['diveDuration', 'diveTime'],
        DEFAULTS.pendulum.diveDuration
      )
    );

    const predictedX = hero.x +
      clamp(hero.vx * duration * 0.49, -149, 149);

    const floor = groundAt(
      game,
      predictedX,
      hero.y
    );

    const targetY = Math.min(
      floor - 47,
      hero.y - (
        hero.crouching ? 79 : 104
      )
    );

    const endX = predictedX + direction * 151;
    const endY = targetY - 63;

    const path = {
      start: { x: enemy.x, y: enemy.y },

      controlA: {
        x: lerp(enemy.x, predictedX, 0.39),
        y: enemy.y - 33
      },

      controlB: {
        x: predictedX - direction * 41,
        y: targetY + 94
      },

      end: { x: endX, y: endY }
    };

    enemy.ai.flightPath = path;
    enemy.ai.diveTarget = {
      x: predictedX,
      y: targetY
    };

    enemy.ai.lockedTarget = {
      x: predictedX,
      y: targetY
    };

    enemy.ai.diveShot = false;
    enemy.ai.attackCount++;
    enemy.ai.cycle++;

    enemy.facing = direction;

    setEnemyState(enemy, 'dive', duration);

    enemy.ai.intent = 'dive';

    this.stats.dives++;

    emit(game, 'DRONE_DIVE', 'droneDive', {
      id: enemy.id,
      enemyType: enemy.enemyType,
      x: enemy.x,
      y: enemy.y,
      targetX: predictedX,
      targetY,
      duration,
      direction,
      seed: hash32(enemy.seed ^ enemy.ai.cycle)
    });
  }

  _beginReturn(enemy, game) {
    const hero = heroOf(game);

    const side = enemy.ai.cycle % 2 ? 1 : -1;

    const x = hero.x + side *
      (enemy.spec.returnDistance ?? 291);

    const floor = groundAt(game, x, hero.y);

    const y = floor -
      (enemy.hoverHeight ?? 223) -
      31;

    enemy.ai.hoverX = x;
    enemy.ai.hoverY = y;

    enemy.ai.flightPath = {
      start: {
        x: enemy.x,
        y: enemy.y
      },

      controlA: {
        x: enemy.x + enemy.facing * 93,
        y: enemy.y - 97
      },

      controlB: {
        x: x - side * 47,
        y: y - 83
      },

      end: { x, y }
    };

    setEnemyState(
      enemy,
      'return',
      specValue(
        enemy,
        ['returnDuration', 'recoveryDuration'],
        DEFAULTS.pendulum.returnDuration
      )
    );

    enemy.ai.intent = 'return';
  }

  updatePendulum(enemy, game, dt = STEP) {
    const hero = heroOf(game);

    const target = setTarget(enemy, hero, dt);

    const range = fireRange(enemy);

    enemy.flightPhase = wrap(
      enemy.flightPhase +
        dt * enemy.hoverFrequency,
      TAU
    );

    enemy.spin = wrap(
      enemy.spin +
        dt * (enemy.state === 'dive' ? 13.1 : 7.7),
      TAU
    );

    switch (enemy.state) {
      case 'telegraph': {
        const t = saturate(
          enemy.stateTime /
          Math.max(STEP, enemy.stateDuration)
        );

        const baseY = enemy.ai.windupY ??
          enemy.y;

        const baseX = enemy.ai.windupX ??
          enemy.x;

        setFlightPosition(enemy, {
          x: baseX - enemy.facing * smoothstep(0, 1, t) * 19,
          y: baseY - Math.sin(t * Math.PI * 0.5) * 27
        }, dt);

        if (advanceTelegraph(enemy)) {
          this._beginDive(enemy, game);
        }
        break;
      }

      case 'dive': {
        const t = saturate(
          enemy.stateTime /
          Math.max(STEP, enemy.stateDuration)
        );

        const point = sampleFlight(enemy.ai.flightPath, t);

        setFlightPosition(enemy, point, dt);

        enemy.diveProgress = t;
        enemy.telegraphProgress = 0;
        enemy.ai.intent = 'dive';

        if (
          t >= 0.27 &&
          !enemy.ai.diveShot &&
          enemy.spec.fireDuringDive !== false &&
          !enemy.ai.noFire
        ) {
          enemy.ai.diveShot = true;

          enemy.burstTotal = 1;
          enemy.burstRemaining = 1;

          this._fire(enemy, game);
        }

        if (t >= 1) {
          this._beginReturn(enemy, game);
        }
        break;
      }

      case 'return':
      case 'recoverFlight': {
        const t = saturate(
          enemy.stateTime /
          Math.max(STEP, enemy.stateDuration)
        );

        setFlightPosition(
          enemy,
          sampleFlight(
            enemy.ai.flightPath,
            smootherstep(0, 1, t)
          ),
          dt
        );

        if (t > 0.37) {
          enemy.facing = Math.sign(hero.x - enemy.x) ||
            enemy.facing;
        }

        if (t >= 1) {
          enemy.ai.flightPath = null;

          setCooldown(enemy, attackCooldown(enemy));
          setEnemyState(enemy, 'hover');
        }
        break;
      }

      default: {
        if (enemy.state !== 'hover') {
          setEnemyState(enemy, 'hover');
        }

        const side = Math.sign(
          enemy.ai.hoverX - hero.x
        ) || 1;

        const desiredX = hero.x + side *
          clamp(
            Math.abs(enemy.ai.hoverX - hero.x),
            191,
            481
          );

        enemy.ai.hoverX = damp(
          enemy.ai.hoverX,
          desiredX,
          1.73,
          dt
        );

        const floor = groundAt(
          game,
          enemy.ai.hoverX,
          hero.y
        );

        const desiredY = floor -
          Math.max(147, enemy.hoverHeight);

        enemy.ai.hoverY = damp(
          enemy.ai.hoverY,
          desiredY,
          2.1,
          dt
        );

        const amplitude = enemy.hoverAmplitude;

        const x = enemy.ai.hoverX +
          Math.cos(enemy.flightPhase * 0.71) *
          amplitude * 0.83;

        const y = enemy.ai.hoverY +
          Math.sin(enemy.flightPhase) * amplitude;

        const maxSpeed = specValue(
          enemy,
          ['hoverSpeed', 'moveSpeed', 'speed'],
          DEFAULTS.pendulum.speed
        ) * enemy.speedMultiplier;

        setFlightPosition(enemy, {
          x: approach(enemy.x, x, maxSpeed * dt),
          y: approach(enemy.y, y, maxSpeed * dt)
        }, dt);

        enemy.facing = target.direction;

        if (
          enemy.fireCooldown <= 0 &&
          enemy.staggerTimer <= 0 &&
          target.distance < range &&
          Math.abs(hero.x - enemy.x) > 87
        ) {
          enemy.ai.windupX = enemy.x;
          enemy.ai.windupY = enemy.y;

          beginTelegraph(enemy, game, 'dive');
        }
        break;
      }
    }

    enemy.grounded = false;
    enemy.supportId = null;
    enemy.platformId = null;
  }

  updateInductionPod(enemy, game, dt = STEP) {
    const hero = heroOf(game);

    const target = setTarget(enemy, hero, dt);

    const defaults = DEFAULTS.inductionPod;

    const speed = specValue(
      enemy,
      ['rollSpeed', 'moveSpeed', 'speed'],
      defaults.speed
    ) * enemy.speedMultiplier;

    const radius = enemy.spec.radius ??
      enemy.width * 0.41;

    const beforeX = enemy.x;

    let desiredVX = enemy.facing * speed;

    switch (enemy.state) {
      case 'telegraph':
        desiredVX = 0;

        enemy.unfold = smoothstep(
          0,
          enemy.stateDuration,
          enemy.stateTime
        );

        if (advanceTelegraph(enemy)) {
          if (enemy.spec.projectile && !enemy.ai.noFire) {
            this._beginBurst(enemy, game);
          } else {
            setEnemyState(enemy, 'leap', 0.73);

            enemy.vy = -Math.abs(
              enemy.spec.bounceSpeed ??
              defaults.bounceSpeed
            );

            enemy.grounded = false;
            enemy.supportId = null;
            enemy.platformId = null;

            enemy.bounceCount++;
            enemy.ai.attackCount++;

            enemy.vx = target.direction *
              speed * 1.13;

            desiredVX = enemy.vx;

            emit(game, 'POD_LAUNCH', 'podLaunch', {
              id: enemy.id,
              enemyType: enemy.enemyType,
              x: enemy.x,
              y: enemy.y,
              vx: enemy.vx,
              vy: enemy.vy,
              seed: hash32(enemy.seed ^ enemy.bounceCount)
            });
          }
        }
        break;

      case 'burst':
        desiredVX = 0;
        enemy.unfold = 1;
        this._updateBurst(enemy, game, dt);
        break;

      case 'recover':
        desiredVX = 0;

        enemy.unfold = 1 - smoothstep(
          0,
          enemy.stateDuration,
          enemy.stateTime
        );

        if (enemy.stateTime >= enemy.stateDuration) {
          enemy.unfold = 0;
          setEnemyState(enemy, 'roll');
        }
        break;

      case 'leap':
        desiredVX = enemy.vx;
        enemy.unfold = approach(enemy.unfold, 0.37, dt * 3);

        if (enemy.grounded && enemy.stateTime > 0.09) {
          setCooldown(enemy, attackCooldown(enemy));
          setEnemyState(enemy, 'recover', 0.29);
        }
        break;

      default:
        if (enemy.state !== 'roll') {
          setEnemyState(enemy, 'roll');
        }

        enemy.unfold = approach(enemy.unfold, 0, dt * 4.7);

        if (
          Math.abs(hero.x - enemy.x) > 89 &&
          enemy.stateTime > 0.2
        ) {
          enemy.facing = target.direction;
        }

        desiredVX = enemy.facing * speed;

        if (
          enemy.fireCooldown <= 0 &&
          enemy.grounded &&
          enemy.staggerTimer <= 0 &&
          target.distance < fireRange(enemy) &&
          Math.abs(hero.x - enemy.x) < 345
        ) {
          beginTelegraph(enemy, game, 'unfold');
          desiredVX = 0;
        }
        break;
    }

    enemy.vx = approach(
      enemy.vx,
      desiredVX,
      (
        enemy.spec.acceleration ??
        defaults.acceleration
      ) * dt
    );

    game.physics?.moveCharacter?.(enemy, null, dt);

    if (enemy.wallLeft || enemy.wallRight) {
      enemy.facing = enemy.wallLeft ? 1 : -1;

      if (enemy.grounded && enemy.state === 'roll') {
        enemy.vy = -Math.abs(
          enemy.spec.bounceSpeed ??
          defaults.bounceSpeed
        ) * 0.77;

        enemy.grounded = false;
        enemy.supportId = null;
        enemy.platformId = null;

        setEnemyState(enemy, 'leap', 0.71);
      }
    }

    const distance = enemy.x - beforeX;

    enemy.spin = wrap(
      enemy.spin + distance / Math.max(1, radius),
      TAU
    );

    enemy.rotation = enemy.spin *
      (1 - enemy.unfold);

    enemy.unfoldProgress = enemy.unfold;

    enemy.distanceTravelled += Math.abs(distance);
    enemy.distanceTraveled = enemy.distanceTravelled;
  }

  _updateTimers(enemy, dt) {
    enemy.age += dt;

    enemy.stateTime += dt;
    enemy.stateAge = enemy.stateTime;

    enemy.stateTimer = Math.max(
      0,
      enemy.stateDuration - enemy.stateTime
    );

    enemy.stateProgress = enemy.stateDuration > 0
      ? saturate(enemy.stateTime / enemy.stateDuration)
      : 1;

    enemy.ai.stateTime = enemy.stateTime;
    enemy.ai.timer = enemy.stateTimer;

    enemy.ai.decisionTime = Math.max(
      0,
      (enemy.ai.decisionTime ?? 0) - dt
    );

    enemy.spawnDelay = Math.max(
      0,
      (enemy.spawnDelay ?? 0) - dt
    );

    enemy.fireCooldown = Math.max(
      0,
      (enemy.fireCooldown ?? 0) - dt
    );

    enemy.cooldown = enemy.fireCooldown;
    enemy.ai.cooldown = enemy.fireCooldown;

    enemy.staggerTimer = Math.max(
      0,
      (enemy.staggerTimer ?? 0) - dt
    );

    enemy.staggerBlend = damp(
      enemy.staggerBlend ?? 0,
      enemy.staggerTimer > 0 ? 1 : 0,
      21,
      dt
    );

    enemy.invulnerability = Math.max(
      0,
      (enemy.invulnerability ?? 0) - dt
    );

    enemy.hitFlash = Math.max(
      0,
      (enemy.hitFlash ?? 0) - dt
    );

    enemy.damageFlash = enemy.hitFlash;

    enemy.shotAge = (enemy.shotAge ?? 10) + dt;

    enemy.recoil = Math.max(
      0,
      (enemy.recoil ?? 0) - dt * 7.3
    );

    enemy.damageRatio = saturate(
      1 - enemy.health / Math.max(1, enemy.maxHealth)
    );
  }

  _syncAnimation(enemy) {
    const anim = enemy.animation;

    anim.state = enemy.state;
    anim.stateTime = enemy.stateTime;
    anim.stateProgress = enemy.stateProgress;
    anim.time = enemy.age;

    anim.walkPhase = enemy.walkPhase;
    anim.runPhase = enemy.walkPhase;

    anim.exposure = enemy.exposure;
    anim.emergence = enemy.emergenceProgress;

    anim.telegraph = enemy.telegraph;
    anim.telegraphProgress = enemy.telegraphProgress;

    anim.recoil = enemy.recoil;
    anim.hitFlash = enemy.hitFlash;

    anim.spin = enemy.spin;
    anim.bank = enemy.bank;
    anim.unfold = enemy.unfold;
    anim.unfoldProgress = enemy.unfoldProgress;

    anim.flightPhase = enemy.flightPhase;
    anim.diveProgress = enemy.diveProgress ?? 0;

    anim.aimAngle = enemy.aimAngle;
    anim.localAimAngle = enemy.localAimAngle;

    anim.facing = enemy.facing;
    anim.grounded = enemy.grounded;
    anim.vx = enemy.vx;
    anim.vy = enemy.vy;

    anim.damageRatio = enemy.damageRatio;
    anim.stagger = enemy.staggerBlend;

    anim.speed = Math.hypot(enemy.vx, enemy.vy);
    anim.charging = enemy.charging;
  }

  _releaseSocket(enemy, game) {
    if (!enemy.socketId && !enemy.hatchId) return;

    const socket = game.terrain?.getSocket?.(
      enemy.socketId
    );

    if (
      socket &&
      (
        socket.occupantId === enemy.id ||
        socket.occupantId === null
      )
    ) {
      socket.occupied = false;
      socket.occupantId = null;
    }

    const hatch = game.setpieces?.getHatch?.(
      enemy.hatchId ?? enemy.socketId
    );

    if (hatch && hatch.occupantId === enemy.id) {
      game.setpieces.activate(hatch.id, {
        action: 'closeHatch',
        open: false,
        occupantId: null,
        automatic: true
      });
    }
  }

  _retire(enemy, game) {
    if (enemy.retired || enemy.pendingRemoval) return;

    enemy.retired = true;
    enemy.collidable = false;

    this._releaseSocket(enemy, game);

    const state = this.activeWaves.get(enemy.waveId);

    if (state) {
      state.retired++;
      state.remaining = Math.max(0, state.remaining - 1);
    }

    this.stats.retired++;

    game.entities.remove(enemy.id);
  }

  notifyDestroyed(enemy, game = this._game) {
    if (!enemy || !game) return false;

    const key = `${enemy.id}:${enemy.generation ?? 0}`;

    if (this.destroyed.has(key)) return false;

    this.destroyed.add(key);

    enemy.ai.destroyed = true;
    enemy.ai.intent = 'destroyed';

    this._releaseSocket(enemy, game);

    const state = this.activeWaves.get(enemy.waveId);

    if (state) {
      state.destroyed++;
      state.remaining = Math.max(0, state.remaining - 1);
    }

    this.stats.destroyed++;

    return true;
  }

  _updateWaves(game, dt) {
    for (const state of this.activeWaves.values()) {
      if (!state.active || state.completed) continue;

      state.age += dt;

      const pending = this.pending.some(item =>
        item.spec.waveId === state.id
      );

      let remaining = 0;

      for (const id of state.enemyIds) {
        const enemy = game.entities.get(id);

        if (enemy && isAlive(enemy)) remaining++;
      }

      state.remaining = remaining;

      if (
        !pending &&
        remaining === 0 &&
        state.age > 0.05
      ) {
        state.active = false;
        state.completed = true;
        state.endTime = this.time;

        this.completed.add(state.id);
        this.stats.wavesCompleted++;

        emit(game, 'WAVE_COMPLETE', 'waveComplete', {
          id: state.id,
          waveId: state.id,
          zoneId: state.zoneId,
          x: state.origin.x,
          y: state.origin.y,
          destroyed: state.destroyed,
          spawned: state.spawned,
          duration: state.age,
          seed: state.seed
        });
      }
    }
  }

  update(game, dt = STEP) {
    if (!game || !(dt > 0)) return;

    this._game = game;

    const zoneId = game.zoneId ??
      game.zone?.id ??
      game.terrain?.currentZoneId ??
      ZONE_IDS.PLAINS;

    if (zoneId !== this.zoneId) {
      this.loadZone(zoneId);
    }

    this.tick++;
    this.time += dt;
    this.zoneTime += dt;

    const hero = heroOf(game);

    if (
      !hero ||
      hero.coverPose ||
      hero.victory ||
      game.mode === GAME.modes.TITLE
    ) return;

    const enemies = game.entities.findByType('enemy');

    const nearby = enemies.filter(enemy =>
      isAlive(enemy) &&
      Math.abs(enemy.x - hero.x) < 751
    ).length;

    if (
      !hero.dead &&
      nearby < MAX_NEAR &&
      enemies.length < MAX_ACTIVE
    ) {
      for (const wave of this.waves) {
        if (this._waveEligible(wave, game)) {
          this.activateWave(wave, game);
        }
      }
    }

    this._processPending(game);

    const bounds = currentBounds(game);

    for (const enemy of enemies) {
      if (!isAlive(enemy)) continue;

      this._updateTimers(enemy, dt);

      if (enemy.spawnDelay > 0) {
        enemy.collidable = false;
        enemy.visible = false;
        continue;
      }

      if (enemy.visible === false && !enemy.hidden) {
        enemy.visible = true;
      }

      const persistent = enemy.flags?.persistent ||
        enemy.flags?.mandatory;

      const retireDistance = enemy.ai.retireDistance ??
        972;

      if (
        !persistent &&
        (
          enemy.x < hero.x - retireDistance ||
          enemy.x > hero.x + 2271 ||
          enemy.y > hero.y + 1270 ||
          (
            enemy.zoneId !== this.zoneId &&
            (
              enemy.x < bounds.left - 141 ||
              enemy.x > bounds.right + 291
            )
          )
        )
      ) {
        this._retire(enemy, game);
        continue;
      }

      if (this.updateEmergence(enemy, game, dt)) {
        this._syncAnimation(enemy);
        continue;
      }

      if (hero.dead || hero.respawning) {
        enemy.vx = approach(enemy.vx, 0, dt * 471);
        this._syncAnimation(enemy);
        continue;
      }

      if (
        Math.abs(enemy.x - hero.x) >
          enemy.ai.activationRange + 431 &&
        !enemy.flags?.mandatory
      ) {
        this._syncAnimation(enemy);
        continue;
      }

      switch (familyOf(enemy)) {
        case 'iris':
          this.updateIris(enemy, game, dt);
          break;

        case 'pendulum':
          this.updatePendulum(enemy, game, dt);
          break;

        case 'inductionPod':
          this.updateInductionPod(enemy, game, dt);
          break;

        default:
          this.updateBrassback(enemy, game, dt);
          break;
      }

      this._syncAnimation(enemy);
    }

    this._updateWaves(game, dt);
  }

  getActiveThreats(game = this._game) {
    if (!game?.entities) return [];

    const hero = heroOf(game);

    const enemies = game.entities.findByType('enemy');

    return enemies
      .filter(enemy =>
        isAlive(enemy) &&
        !enemy.retired &&
        enemy.visible !== false &&
        enemy.spawnDelay <= 0
      )
      .sort((a, b) => {
        const ax = Math.abs(a.x - (hero?.x ?? 0));
        const bx = Math.abs(b.x - (hero?.x ?? 0));

        const aDanger = a.state === 'dive'
          ? 257
          : a.charging
            ? 137
            : 0;

        const bDanger = b.state === 'dive'
          ? 257
          : b.charging
            ? 137
            : 0;

        return (ax - aDanger) - (bx - bDanger) ||
          (a.ai.spawnSerial ?? 0) -
          (b.ai.spawnSerial ?? 0);
      });
  }

  getIntent(enemy) {
    return getEnemyIntent(enemy);
  }

  snapshot() {
    return {
      version: 1,
      seed: this.seed,
      zoneId: this.zoneId,
      time: this.time,
      zoneTime: this.zoneTime,
      tick: this.tick,
      waves: clone(this.waves),
      activated: Array.from(this.activated),
      completed: Array.from(this.completed),
      destroyed: Array.from(this.destroyed),
      encounters: Array.from(this.encounters),
      pending: clone(this.pending),
      activeWaves: clone(
        Array.from(this.activeWaves.entries())
      ),
      spawnSerial: this._spawnSerial,
      scheduleSerial: this._scheduleSerial,
      stats: { ...this.stats }
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
      throw new TypeError('Invalid enemy director snapshot');
    }

    this.reset();

    this.seed = snapshot.seed ?? this.seed;

    if (snapshot.zoneId) {
      this.loadZone(snapshot.zoneId);
    }

    this.time = snapshot.time ?? 0;
    this.zoneTime = snapshot.zoneTime ?? 0;
    this.tick = snapshot.tick ?? 0;

    if (snapshot.waves) {
      this.waves = clone(snapshot.waves);

      this.waveById = new Map(
        this.waves.map(wave => [wave.id, wave])
      );
    }

    this.activated = new Set(snapshot.activated ?? []);
    this.completed = new Set(snapshot.completed ?? []);
    this.destroyed = new Set(snapshot.destroyed ?? []);
    this.encounters = new Set(snapshot.encounters ?? []);

    this.pending = clone(snapshot.pending ?? []);

    this.activeWaves = new Map(
      clone(snapshot.activeWaves ?? [])
    );

    this._spawnSerial = snapshot.spawnSerial ?? 0;
    this._scheduleSerial = snapshot.scheduleSerial ?? 0;

    Object.assign(this.stats, snapshot.stats ?? {});

    return this;
  }

  reset() {
    this.zoneId = null;
    this.time = 0;
    this.zoneTime = 0;
    this.tick = 0;

    this.waves.length = 0;
    this.waveById.clear();

    this.activated.clear();
    this.completed.clear();
    this.destroyed.clear();
    this.encounters.clear();

    this.pending.length = 0;
    this.activeWaves.clear();

    this._spawnSerial = 0;
    this._scheduleSerial = 0;
    this._game = null;

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }

    return this;
  }
}

export const ENEMY_BEHAVIOR_DEFAULTS = DEFAULTS;