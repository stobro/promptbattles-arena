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
  HERO,
  BOSS,
  PROJECTILES,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  ZONE_IDS,
  ARENA_LAYOUT
} from '../data/zones.js';

import {
  BOSS_PHASES,
  BOSS_COMPONENTS,
  getBossPhase
} from '../data/waves.js';

import {
  createBoss,
  ENTITY_GROUPS
} from './entities.js';

const STEP = CLOCK.dt;
const GROUP = ENTITY_GROUPS;

const PATTERN_LIBRARY = Object.freeze({
  spindleSweep: Object.freeze({
    id: 'spindleSweep',
    kind: 'sweep',
    telegraph: 0.59,
    active: 0.71,
    recovery: 0.49,
    width: 13,
    damage: 1,
    color: '#ff6c32',
    startHeight: 157,
    endHeight: 51,
    spread: 97
  }),

  amberCurtain: Object.freeze({
    id: 'amberCurtain',
    kind: 'columns',
    telegraph: 0.71,
    active: 0.37,
    recovery: 0.53,
    width: 29,
    count: 3,
    spacing: 137,
    stagger: 0.119,
    damage: 1,
    color: '#ff9437'
  }),

  furnaceVolley: Object.freeze({
    id: 'furnaceVolley',
    kind: 'volley',
    telegraph: 0.47,
    active: 0.77,
    recovery: 0.43,
    count: 5,
    interval: 0.157,
    speed: 441,
    damage: 1,
    color: '#ff7637'
  }),

  lowSweep: Object.freeze({
    id: 'lowSweep',
    kind: 'sweep',
    telegraph: 0.53,
    active: 0.79,
    recovery: 0.37,
    width: 15,
    damage: 1,
    color: '#ff493b',
    startHeight: 39,
    endHeight: 151,
    spread: 131
  }),

  crucibleRain: Object.freeze({
    id: 'crucibleRain',
    kind: 'eruption',
    telegraph: 0.51,
    active: 0.91,
    recovery: 0.42,
    count: 4,
    interval: 0.219,
    radius: 69,
    damage: 1,
    color: '#ff8a28'
  }),

  whiteArc: Object.freeze({
    id: 'whiteArc',
    kind: 'sweep',
    telegraph: 0.45,
    active: 0.67,
    recovery: 0.33,
    width: 17,
    damage: 1,
    color: '#ffca61',
    startHeight: 169,
    endHeight: 135,
    spread: 81
  })
});

const FALLBACK_PHASES = Object.freeze([
  Object.freeze({
    id: 'ignition',
    name: 'IGNITION',
    threshold: 1,
    patterns: [
      'spindleSweep',
      'furnaceVolley',
      'amberCurtain'
    ],
    cooldown: 0.29,
    speed: 1
  }),

  Object.freeze({
    id: 'pressure',
    name: 'OVERPRESSURE',
    threshold: 0.66,
    patterns: [
      'amberCurtain',
      'lowSweep',
      'furnaceVolley',
      'crucibleRain'
    ],
    cooldown: 0.23,
    speed: 1.1
  }),

  Object.freeze({
    id: 'incandescence',
    name: 'INCANDESCENCE',
    threshold: 0.33,
    patterns: [
      'whiteArc',
      'crucibleRain',
      'lowSweep',
      'amberCurtain'
    ],
    cooldown: 0.17,
    speed: 1.19
  })
]);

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

  return Object.entries(source)
    .filter(([, item]) => item && typeof item === 'object')
    .map(([id, item]) => ({ id, ...item }));
}

function normalized(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function stringSeed(value) {
  let h = 0x811c9dc5;

  for (const character of String(value ?? '')) {
    h ^= character.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }

  return hash32(h);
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

function componentName(component) {
  return normalized(
    `${component?.id ?? ''} ` +
    `${component?.role ?? ''} ` +
    `${component?.kind ?? ''} ` +
    `${component?.type ?? ''}`
  );
}

function isHeart(component) {
  const name = componentName(component);

  return Boolean(
    component?.isHeart ||
    component?.isCore ||
    name.includes('heart') ||
    name.includes('core') ||
    name.includes('crucible') ||
    name.includes('reactor')
  );
}

function isEye(component) {
  const name = componentName(component);

  return name.includes('eye') ||
    name.includes('lens') ||
    name.includes('optic');
}

function isFurnace(component) {
  const name = componentName(component);

  return name.includes('furnace') ||
    name.includes('shoulder') ||
    name.includes('boiler') ||
    name.includes('kiln') ||
    name.includes('arm');
}

function isCrown(component) {
  const name = componentName(component);

  return name.includes('crown') ||
    name.includes('cap') ||
    name.includes('spire');
}

function componentSide(component) {
  if (component.side === 'left') return -1;
  if (component.side === 'right') return 1;

  if (
    Number.isFinite(component.side) &&
    component.side !== 0
  ) return Math.sign(component.side);

  const name = componentName(component);

  if (name.includes('left')) return -1;
  if (name.includes('right')) return 1;

  return Math.sign(component.offsetX ?? 0);
}

function phaseRecords() {
  const phases = list(BOSS_PHASES);

  return phases.length ? phases : FALLBACK_PHASES;
}

function phaseAt(index) {
  const phases = phaseRecords();

  const i = clamp(
    Math.floor(finite(index)),
    0,
    phases.length - 1
  );

  const authored = phases[i] ??
    getBossPhase(i) ??
    {};

  const fallback = FALLBACK_PHASES[
    Math.min(i, FALLBACK_PHASES.length - 1)
  ];

  return {
    ...fallback,
    ...authored,
    index: i,
    id: authored.id ??
      fallback.id ??
      `phase:${i}`,
    patterns: authored.patterns ??
      authored.attacks ??
      authored.sequence ??
      authored.patternSequence ??
      fallback.patterns
  };
}

function phaseThreshold(phase, index, count) {
  const source = phase.healthThreshold ??
    phase.threshold ??
    phase.healthRatio ??
    phase.startHealth ??
    phase.hpThreshold ??
    phase.startAt;

  if (Number.isFinite(source)) {
    if (source >= 0 && source <= 1) return source;
    if (source > 1 && source <= 100) return source / 100;
  }

  return 1 - index / Math.max(1, count);
}

function patternKind(source) {
  const name = normalized(
    typeof source === 'string'
      ? source
      : source.kind ??
        source.type ??
        source.id ??
        source.pattern
  );

  if (
    name.includes('column') ||
    name.includes('curtain') ||
    name.includes('pillar') ||
    name.includes('shaft') ||
    name.includes('vertical')
  ) return 'columns';

  if (
    name.includes('volley') ||
    name.includes('bolt') ||
    name.includes('barrage') ||
    name.includes('salvo') ||
    name.includes('pellet') ||
    name.includes('shot')
  ) return 'volley';

  if (
    name.includes('eruption') ||
    name.includes('rain') ||
    name.includes('burst') ||
    name.includes('ground') ||
    name.includes('cascade') ||
    name.includes('flare')
  ) return 'eruption';

  return 'sweep';
}

function patternDefinition(source) {
  const supplied = typeof source === 'object'
    ? source
    : { id: source };

  const id = supplied.id ??
    supplied.pattern ??
    supplied.type ??
    supplied.kind ??
    'spindleSweep';

  const kind = patternKind(supplied);

  const direct = PATTERN_LIBRARY[id];

  const fallback = direct ??
    (
      kind === 'columns'
        ? PATTERN_LIBRARY.amberCurtain
        : kind === 'volley'
          ? PATTERN_LIBRARY.furnaceVolley
          : kind === 'eruption'
            ? PATTERN_LIBRARY.crucibleRain
            : PATTERN_LIBRARY.spindleSweep
    );

  const configured = BOSS.patterns?.[id] ??
    BOSS.attacks?.[id] ??
    {};

  const result = {
    ...fallback,
    ...configured,
    ...supplied,
    id,
    kind: patternKind({
      ...fallback,
      ...configured,
      ...supplied
    })
  };

  const telegraph = result.telegraphDuration ??
    result.warningDuration ??
    result.chargeDuration ??
    result.windup ??
    result.telegraph;

  const active = result.activeDuration ??
    result.fireDuration ??
    result.beamDuration ??
    result.active;

  const recovery = result.recoveryDuration ??
    result.cooldownDuration ??
    result.recovery;

  result.telegraph = Math.max(
    STEP,
    finite(telegraph, fallback.telegraph)
  );

  result.active = Math.max(
    STEP,
    finite(active, fallback.active)
  );

  result.recovery = Math.max(
    0,
    finite(recovery, fallback.recovery)
  );

  result.width = Math.max(
    1,
    result.beamWidth ??
    result.width ??
    fallback.width ??
    13
  );

  result.damage = Math.max(
    0,
    result.damage ??
    fallback.damage ??
    1
  );

  return result;
}

function arenaFloor(arena, game, x) {
  const ground = arena.floorY ??
    arena.groundY ??
    arena.boss?.floorY ??
    arena.observatory?.groundY;

  if (Number.isFinite(ground)) return ground;

  const sampled = game?.terrain?.groundAt?.(x);

  return Number.isFinite(sampled)
    ? sampled
    : heroOf(game)?.y ?? 0;
}

function bossOrigin(arena, game) {
  const dome = game?.setpieces?.observatory ??
    arena.observatory ??
    arena.dome ??
    {};

  const spawn = arena.bossSpawn ??
    arena.boss ??
    arena.spawn ??
    {};

  const bounds = game?.terrain?.getBounds?.(
    ZONE_IDS.ARENA
  );

  const x = arena.bossX ??
    spawn.x ??
    spawn.centerX ??
    dome.x ??
    arena.centerX ??
    (
      bounds
        ? (bounds.left + bounds.right) * 0.5
        : (heroOf(game)?.x ?? 0) + 431
    );

  const floorY = arenaFloor(arena, game, x);

  const y = arena.bossY ??
    spawn.y ??
    spawn.baseY ??
    floorY;

  return { x, y, floorY };
}

function componentOffset(component, boss) {
  let x = component.offsetX ??
    component.offset?.x ??
    component.localX ??
    0;

  let y = component.offsetY ??
    component.offset?.y ??
    component.localY ??
    0;

  if (
    component.normalized ||
    component.space === 'normalized'
  ) {
    x *= boss.width;
    y *= boss.height;
  }

  if (Math.abs(x) < 0.001 && Math.abs(y) < 0.001) {
    if (isHeart(component)) {
      y = -146;
    } else if (isEye(component)) {
      y = -273;
    } else if (isFurnace(component)) {
      x = componentSide(component) * 181;
      y = -231;
    } else if (isCrown(component)) {
      y = -352;
    } else {
      y = -209;
    }
  }

  if (
    y > 0 &&
    component.allowPositiveY !== true &&
    component.space !== 'world'
  ) {
    y = -y;
  }

  return { x, y };
}

function makeBounds(x, y, width, height) {
  const left = x - width * 0.5;
  const top = y - height * 0.5;

  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    centerX: x,
    centerY: y
  };
}

function componentOf(boss, componentId) {
  if (!boss) return null;

  if (componentId && typeof componentId === 'object') {
    componentId = componentId.componentId ??
      componentId.id;
  }

  const components = boss.components ?? [];

  if (!Array.isArray(components)) {
    return components[componentId] ?? null;
  }

  const direct = components.find(component =>
    component.id === componentId ||
    component.componentId === componentId ||
    component.targetId === componentId
  );

  if (direct) return direct;

  const name = normalized(componentId);

  if (name === 'heart' || name === 'core') {
    return components.find(isHeart) ?? null;
  }

  if (name === 'eye') {
    return components.find(isEye) ?? null;
  }

  if (name === 'crown') {
    return components.find(isCrown) ?? null;
  }

  return components.find(component =>
    normalized(component.role) === name ||
    normalized(component.id) === name
  ) ?? null;
}

function componentWorldPosition(boss, component) {
  const offset = componentOffset(component, boss);

  const scale = boss.visualScale ??
    boss.height / 418;

  const motion = boss.motion ?? {};

  const animation = component.animation ?? {};

  const rise = boss.emergenceProgress ?? 1;

  const displacement = (
    1 - smootherstep(0, 1, rise)
  ) * boss.height * 0.93;

  const collapse = boss.collapseProgress ?? 0;

  const sinking = smoothstep(
    0.13,
    0.97,
    collapse
  ) * boss.height * 0.63;

  const localX = (
    offset.x + (animation.offsetX ?? 0)
  ) * scale;

  const localY = (
    offset.y + (animation.offsetY ?? 0)
  ) * scale;

  const rotation = motion.rotation ?? 0;

  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);

  return {
    x: boss.x +
      (motion.x ?? 0) +
      localX * cosine -
      localY * sine,

    y: boss.y +
      (motion.y ?? 0) +
      localX * sine +
      localY * cosine +
      displacement +
      sinking
  };
}

export function getBossComponentBounds(boss, componentId) {
  const entity = boss?.entity ?? boss?.boss ?? boss;

  if (!entity) return null;

  const component = componentOf(entity, componentId);

  if (!component) return null;

  const position = componentWorldPosition(entity, component);

  const scale = entity.visualScale ??
    entity.height / 418;

  const collider = component.collider ?? {};

  const width = Math.max(
    1,
    (
      collider.width ??
      component.colliderWidth ??
      component.width ??
      (component.radius ?? 35) * 2
    ) * scale
  );

  const height = Math.max(
    1,
    (
      collider.height ??
      component.colliderHeight ??
      component.height ??
      (component.radius ?? 35) * 2
    ) * scale
  );

  const bounds = makeBounds(
    position.x + (collider.offsetX ?? 0) * scale,
    position.y + (collider.offsetY ?? 0) * scale,
    width,
    height
  );

  bounds.componentId = component.id;
  bounds.bossId = entity.id;

  bounds.radius = component.radius !== undefined
    ? component.radius * scale
    : Math.min(width, height) * 0.5;

  return bounds;
}

export function getBossPattern(phase, index = 0) {
  const definition = typeof phase === 'number'
    ? phaseAt(phase)
    : phase ?? phaseAt(0);

  const sequence = definition.patterns ??
    definition.attacks ??
    definition.sequence ??
    FALLBACK_PHASES[0].patterns;

  const entries = Array.isArray(sequence)
    ? sequence
    : list(sequence);

  const fallback = FALLBACK_PHASES[
    clamp(
      definition.index ?? 0,
      0,
      FALLBACK_PHASES.length - 1
    )
  ];

  const source = entries.length
    ? entries[wrap(Math.floor(index), entries.length)]
    : fallback.patterns[
      wrap(Math.floor(index), fallback.patterns.length)
    ];

  return patternDefinition(source);
}

export function sampleBossMotion(boss, time = 0) {
  const entity = boss?.entity ?? boss?.boss ?? boss;

  if (!entity) {
    return {
      x: 0,
      y: 0,
      rotation: 0,
      sway: 0,
      bob: 0,
      vibration: 0
    };
  }

  const seedPhase = ((entity.seed ?? 0) & 65535) /
    65535 * TAU;

  const rise = saturate(entity.emergenceProgress ?? 0);
  const collapse = saturate(entity.collapseProgress ?? 0);

  const exposure = smoothstep(0.13, 1, rise) *
    (1 - smoothstep(0.49, 1, collapse));

  const phase = entity.phaseIndex ?? entity.phase ?? 0;

  const charge = saturate(
    entity.chargeProgress ?? entity.charge ?? 0
  );

  const sway = Math.sin(
    time * (0.97 + phase * 0.09) + seedPhase
  );

  const bob = Math.sin(
    time * 1.77 + seedPhase * 0.57
  );

  const tremor = (
    Math.sin(time * 43.7 + seedPhase) * 0.61 +
    Math.sin(time * 71.3 + seedPhase * 0.29) * 0.39
  );

  const vibration = tremor *
    (
      charge * 1.21 +
      Math.sin(collapse * Math.PI) * 7.9 +
      Math.sin(rise * Math.PI) * 1.41
    );

  const lean = smoothstep(0.11, 0.91, collapse);

  return {
    x: exposure * sway * 9.7 +
      vibration * 0.79 -
      lean * 17,

    y: exposure * bob * 5.3 +
      vibration * 0.47 +
      charge * 2.9,

    rotation: exposure * sway * 0.014 +
      tremor * charge * 0.0029 -
      lean * 0.117,

    sway,
    bob,
    vibration,
    charge,
    emergence: rise,
    collapse,
    time
  };
}

function makeHeart(boss) {
  const health = Math.max(
    1,
    BOSS.heartHealth ??
      BOSS.coreHealth ??
      Math.round(boss.maxHealth * 0.39)
  );

  return {
    id: 'heart',
    componentId: 'heart',
    role: 'heart',
    kind: 'heart',
    type: 'bossComponent',
    index: boss.components.length,

    isHeart: true,
    isCore: true,

    offsetX: 0,
    offsetY: -146,

    width: 91,
    height: 91,
    radius: 45.5,

    health,
    hp: health,
    maxHealth: health,
    maxHp: health,

    active: true,
    enabled: true,
    visible: true,
    vulnerable: false,
    exposed: false,
    exposure: 0,

    destroyed: false,
    detached: false,
    broken: false,

    damageRatio: 0,
    hitFlash: 0,

    state: 'shielded',
    stateTime: 0,
    seed: hash32(boss.seed ^ 0x71177),

    animation: {
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      openness: 0
    }
  };
}

function normalizeComponents(boss) {
  if (!boss.components.some(isHeart)) {
    boss.components.push(makeHeart(boss));
  }

  let heartFound = false;

  for (let i = 0; i < boss.components.length; i++) {
    const component = boss.components[i];

    component.index = i;
    component.componentId = component.id;

    component.targetId = `${boss.id}:component:${component.id}`;

    component.isHeart = isHeart(component) && !heartFound;
    component.isCore = component.isHeart;

    if (component.isHeart) heartFound = true;

    component.isEye = isEye(component);
    component.isFurnace = isFurnace(component);
    component.isCrown = isCrown(component);

    component.side = componentSide(component);

    component.maxHealth = Math.max(
      1,
      component.maxHealth ??
      component.maxHp ??
      component.health ??
      component.hp ??
      8
    );

    component.health = clamp(
      component.health ??
        component.hp ??
        component.maxHealth,
      0,
      component.maxHealth
    );

    component.hp = component.health;
    component.maxHp = component.maxHealth;

    component.animation = {
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      openness: 0,
      ...component.animation
    };

    component.baseOffset = componentOffset(component, boss);

    component.baseVulnerable = component.vulnerable ??
      !component.isHeart;

    component.baseExposed = component.exposed ??
      !component.isHeart;

    component.initialHealth = component.health;

    component.stateTime = 0;
    component.hitFlash = 0;

    component.damageRatio = saturate(
      1 - component.health / component.maxHealth
    );

    if (component.isHeart) {
      component.vulnerable = false;
      component.exposed = false;
      component.exposure = 0;
      component.state = 'shielded';
    }
  }
}

function findEye(boss) {
  return boss.components.find(component =>
    component.isEye &&
    !component.destroyed
  ) ?? boss.components.find(component => component.isEye);
}

function findHeart(boss) {
  return boss.components.find(component => component.isHeart);
}

function positionOfComponent(boss, component) {
  if (!component) {
    return {
      x: boss.x,
      y: boss.y - boss.height * 0.63
    };
  }

  return componentWorldPosition(boss, component);
}

function makeBeam(id, kind, start, end, options = {}) {
  const width = options.width ?? 13;

  return {
    id,
    kind,
    type: kind,
    shape: 'segment',

    start: { ...start },
    end: { ...end },

    from: { ...start },
    to: { ...end },

    x: start.x,
    y: start.y,
    x1: start.x,
    y1: start.y,
    x2: end.x,
    y2: end.y,

    prevStart: { ...start },
    prevEnd: { ...end },

    width,
    radius: width * 0.5,

    color: options.color ?? '#ff8739',
    coreColor: options.coreColor ?? '#fffbd5',

    age: 0,
    duration: options.duration ?? 1,
    lifetime: options.duration ?? 1,

    active: true,
    visible: true,
    enabled: true,

    warning: true,
    telegraph: true,
    telegraphProgress: 0,

    damaging: false,
    damage: options.damage ?? 1,

    intensity: 0,
    opacity: 1,

    ownerId: options.ownerId,
    sourceId: options.ownerId,
    sourceType: 'boss',

    group: GROUP.hazard,
    mask: GROUP.hero,

    hitIds: [],
    hitCooldown: options.hitCooldown ?? 0.43,
    lastHitTime: -Infinity,

    seed: options.seed ?? 1,
    index: options.index ?? 0,
    delay: options.delay ?? 0
  };
}

function updateBeamEndpoints(beam, start, end) {
  beam.prevStart = { ...beam.start };
  beam.prevEnd = { ...beam.end };

  beam.start = { ...start };
  beam.end = { ...end };

  beam.from = beam.start;
  beam.to = beam.end;

  beam.x = start.x;
  beam.y = start.y;

  beam.x1 = start.x;
  beam.y1 = start.y;
  beam.x2 = end.x;
  beam.y2 = end.y;

  beam.angle = Math.atan2(
    end.y - start.y,
    end.x - start.x
  );

  beam.length = Math.hypot(
    end.x - start.x,
    end.y - start.y
  );

  const pad = beam.width * 0.5;

  beam.bounds = {
    left: Math.min(start.x, end.x) - pad,
    top: Math.min(start.y, end.y) - pad,
    right: Math.max(start.x, end.x) + pad,
    bottom: Math.max(start.y, end.y) + pad
  };

  beam.bounds.width = beam.bounds.right - beam.bounds.left;
  beam.bounds.height = beam.bounds.bottom - beam.bounds.top;
}

function attackTarget(hero, boss) {
  if (!hero) {
    return {
      x: boss.x - 301,
      y: boss.floorY - 103,
      feetY: boss.floorY,
      vx: 0,
      vy: 0
    };
  }

  return {
    x: hero.x,
    y: hero.y - (
      hero.colliderHeight ??
      hero.height ??
      178
    ) * 0.56,

    feetY: hero.y,
    vx: hero.vx ?? 0,
    vy: hero.vy ?? 0
  };
}

export class BossController {
  constructor(seed = GAME.seed) {
    this.seed = seed >>> 0;

    this.entity = null;
    this.boss = null;
    this.arena = null;

    this.time = 0;
    this.tick = 0;
    this.activeTime = 0;

    this.phase = null;
    this.pattern = null;
    this.patternCooldown = 0;

    this.targets = [];
    this.hazards = [];

    this._game = null;
    this._heart = null;
    this._eye = null;

    this._patternSerial = 0;
    this._hitSerial = 0;
    this._phaseSerial = 0;

    this._collapseSchedule = [];
    this._collapseIndex = 0;

    this._openRequested = false;
    this._emergenceEmitted = false;
    this._finalBurst = false;
    this._victoryEmitted = false;

    this._permanentExposure = false;

    this._targetHistory = new Map();

    this.stats = {
      hits: 0,
      damage: 0,
      heartDamage: 0,
      componentsDestroyed: 0,
      patterns: 0,
      beams: 0,
      projectiles: 0,
      eruptions: 0,
      phaseChanges: 0,
      defeated: false
    };
  }

  get active() {
    return Boolean(
      this.entity &&
      this.entity.active !== false &&
      this.entity.state !== 'hidden' &&
      this.entity.state !== 'defeated'
    );
  }

  get defeated() {
    return Boolean(this.entity?.defeated);
  }

  get health() {
    return this.entity?.health ?? 0;
  }

  get maxHealth() {
    return this.entity?.maxHealth ?? 0;
  }

  spawn(game, arena = ARENA_LAYOUT) {
    if (!game?.entities) {
      throw new Error('BossController.spawn requires an EntityStore');
    }

    if (
      this.entity &&
      !this.entity.removed &&
      game.entities.get(this.entity.id)
    ) {
      return this.entity;
    }

    this.reset();

    this._game = game;

    this.arena = {
      ...clone(ARENA_LAYOUT),
      ...clone(arena ?? {})
    };

    const origin = bossOrigin(this.arena, game);

    const source = this.arena.boss ??
      this.arena.bossSpawn ??
      {};

    const seed = hash32(
      this.seed ^ 0xc011055 ^ Math.floor(origin.x)
    );

    const spawn = {
      ...source,
      id: source.entityId ??
        this.arena.bossEntityId ??
        'kilnRegent',

      x: origin.x,
      y: origin.y,

      baseX: origin.x,
      baseY: origin.y,

      floorY: origin.floorY,
      domeY: this.arena.observatory?.y ??
        origin.floorY,

      occlusionY: origin.floorY,

      seed,
      state: 'hidden',
      visible: false,
      collidable: false,
      zoneId: ZONE_IDS.ARENA,

      emergenceDuration: source.emergenceDuration ??
        this.arena.emergenceDuration ??
        BOSS.emergenceDuration ??
        BOSS.riseDuration ??
        2.42,

      collapseDuration: source.collapseDuration ??
        this.arena.collapseDuration ??
        BOSS.collapseDuration ??
        2.16
    };

    const boss = createBoss(spawn, seed);

    const added = game.entities.add(boss);

    if (!added) {
      throw new Error('Unable to allocate the Kiln Regent');
    }

    this.entity = added;
    this.boss = added;

    game.bossEntity = added;

    normalizeComponents(added);

    this._heart = findHeart(added);
    this._eye = findEye(added);

    added.collisionTargets = [];

    added.phase = 0;
    added.phaseIndex = 0;
    added.phaseTime = 0;

    added.emergenceProgress = 0;
    added.prevEmergenceProgress = 0;
    added.riseProgress = 0;

    added.coreHealth = this._heart.health;
    added.maxCoreHealth = this._heart.maxHealth;

    added.shieldHealth = Math.max(
      0,
      added.maxHealth - this._heart.maxHealth
    );

    added.maxShieldHealth = added.shieldHealth;

    added.heartExposure = 0;
    added.heartExposed = false;

    added.armorBroken = false;
    added.armorDamage = 0;

    added.defeated = false;
    added.dying = false;

    added.motion = sampleBossMotion(added, 0);

    added.state = 'hidden';
    added.stateTime = 0;
    added.visible = false;
    added.collidable = false;

    added.animation.state = 'hidden';

    this.phase = phaseAt(0);

    this.patternCooldown = 0.19;

    emit(game, 'BOSS_SPAWN', 'bossSpawn', {
      id: added.id,
      bossId: added.id,
      name: added.name,
      x: added.x,
      y: added.y,
      width: added.width,
      height: added.height,
      health: added.health,
      maxHealth: added.maxHealth,
      seed: added.seed
    });

    if (
      arena.autoStart === true ||
      arena.beginEmergence === true
    ) {
      this.beginEmergence(game);
    }

    return added;
  }

  beginEmergence(game = this._game) {
    if (!game) return false;

    if (!this.entity) {
      this.spawn(game, this.arena ?? ARENA_LAYOUT);
    }

    const boss = this.entity;

    if (
      boss.state !== 'hidden' &&
      boss.state !== 'waiting'
    ) return false;

    this._game = game;

    boss.state = 'emerging';
    boss.stateTime = 0;
    boss.stateDuration = boss.emergenceDuration;

    boss.visible = true;
    boss.active = true;
    boss.enabled = true;
    boss.alive = true;

    boss.collidable = false;

    boss.emergenceProgress = 0;
    boss.prevEmergenceProgress = 0;
    boss.riseProgress = 0;

    boss.animation.state = 'emerging';

    this._openRequested = true;

    game.setpieces?.openObservatory?.(game);

    emit(game, 'BOSS_RISE', 'bossRise', {
      id: boss.id,
      bossId: boss.id,
      x: boss.x,
      y: boss.floorY,
      duration: boss.emergenceDuration,
      width: boss.width,
      height: boss.height,
      seed: boss.seed,
      intensity: 1.21
    });

    return true;
  }

  updateEmergence(game, dt = STEP) {
    const boss = this.entity;

    if (!boss || boss.state !== 'emerging') return;

    const dome = game?.setpieces?.observatory;

    if (!this._openRequested) {
      this._openRequested = true;
      game.setpieces?.openObservatory?.(game);
    }

    const duration = Math.max(
      STEP,
      boss.emergenceDuration
    );

    const t = saturate(boss.stateTime / duration);

    const domeOpen = dome?.openness ??
      smootherstep(0, 0.86, t);

    const clearance = dome
      ? smoothstep(0.023, 0.73, domeOpen)
      : 1;

    const rise = Math.min(
      smootherstep(0.047, 0.991, t),
      0.11 + clearance * 0.89
    );

    boss.emergenceProgress = rise;
    boss.riseProgress = rise;
    boss.domeOpen = domeOpen;

    boss.domeProgress = dome?.progress ??
      domeOpen;

    boss.eyeOpen = smoothstep(0.39, 0.87, rise);
    boss.mantleOpen = smoothstep(0.29, 0.93, rise) * 0.31;

    boss.charge = Math.sin(t * Math.PI) * 0.39;
    boss.chargeProgress = boss.charge;

    boss.collidable = rise >= 0.63;

    if (
      rise >= 0.49 &&
      !this._emergenceEmitted
    ) {
      this._emergenceEmitted = true;

      emit(game, 'BOSS_REVEAL', 'bossReveal', {
        id: boss.id,
        bossId: boss.id,
        x: boss.x,
        y: boss.y - boss.height * 0.51,
        radius: boss.width * 0.33,
        intensity: 1.17,
        seed: hash32(boss.seed ^ 0x1f41)
      });

      for (const side of [-1, 1]) {
        emit(game, 'STRUCTURE_STEAM', 'structureSteam', {
          id: `${boss.id}:rise:${side}`,
          bossId: boss.id,
          sourceId: boss.id,
          sourceType: 'boss',
          x: boss.x + side * boss.width * 0.37,
          y: boss.floorY - 17,
          direction: side,
          radius: 51,
          count: 21,
          hot: true,
          seed: hash32(boss.seed ^ (side + 3) * 0x1431)
        });
      }
    }

    if (t >= 1 && rise >= 0.985) {
      boss.emergenceProgress = 1;
      boss.riseProgress = 1;

      boss.state = 'active';
      boss.stateTime = 0;
      boss.stateDuration = 0;

      boss.collidable = true;
      boss.eyeOpen = 1;

      boss.charge = 0;
      boss.chargeProgress = 0;

      this.activeTime = 0;
      this.patternCooldown = 0.13;

      boss.animation.state = 'active';

      this._enterPhase(0, game, true);

      emit(game, 'BOSS_ACTIVE', 'bossActive', {
        id: boss.id,
        bossId: boss.id,
        x: boss.x,
        y: boss.y - boss.height * 0.63,
        health: boss.health,
        maxHealth: boss.maxHealth,
        seed: boss.seed
      });
    }
  }

  _enterPhase(index, game, force = false) {
    const boss = this.entity;

    if (!boss) return false;

    const phases = phaseRecords();

    const next = clamp(
      Math.floor(index),
      0,
      phases.length - 1
    );

    if (!force && boss.phaseIndex === next) return false;

    const previous = boss.phaseIndex;

    this.phase = phaseAt(next);

    boss.phase = next;
    boss.phaseIndex = next;
    boss.phaseTime = 0;

    boss.phaseId = this.phase.id;
    boss.phaseName = this.phase.name ??
      this.phase.id;

    boss.patternIndex = 0;

    this._phaseSerial++;
    this.stats.phaseChanges++;

    if (this.phase.exposeHeart === true) {
      this.exposeHeart(
        game,
        this.phase.exposureDuration ??
          this.phase.heartDuration ??
          1.71
      );
    }

    if (
      this.phase.permanentExposure ||
      this.phase.heartAlwaysOpen
    ) {
      this._permanentExposure = true;
      this.exposeHeart(game, Infinity);
    }

    emit(game, 'BOSS_PHASE', 'bossPhase', {
      id: boss.id,
      bossId: boss.id,
      previousPhase: previous,
      phase: next,
      phaseIndex: next,
      phaseId: this.phase.id,
      name: boss.phaseName,
      x: boss.x,
      y: boss.y - boss.height * 0.61,
      health: boss.health,
      maxHealth: boss.maxHealth,
      seed: hash32(boss.seed ^ this._phaseSerial)
    });

    return true;
  }

  _armorComponents() {
    const boss = this.entity;

    if (!boss) return [];

    return boss.components.filter(component =>
      !component.isHeart &&
      component.active !== false &&
      component.enabled !== false &&
      !component.destroyed &&
      !component.detached &&
      !component.decorative &&
      !component.indestructible &&
      component.damageable !== false
    );
  }

  _updateHealth() {
    const boss = this.entity;

    if (!boss || !this._heart) return;

    const heart = this._heart;

    const coreRatio = saturate(
      heart.health / Math.max(1, heart.maxHealth)
    );

    const coreWeight = Math.min(
      boss.maxHealth,
      heart.maxHealth
    );

    const shieldWeight = Math.max(
      0,
      boss.maxHealth - coreWeight
    );

    const allArmor = boss.components.filter(component =>
      !component.isHeart &&
      !component.decorative &&
      !component.indestructible &&
      component.damageable !== false
    );

    let armorHealth = 0;
    let armorMaximum = 0;

    for (const component of allArmor) {
      armorMaximum += component.maxHealth;

      if (!component.destroyed && !component.detached) {
        armorHealth += component.health;
      }
    }

    const armorRatio = armorMaximum > 0
      ? saturate(armorHealth / armorMaximum)
      : 0;

    const shieldRatio = this._permanentExposure
      ? 0
      : armorRatio;

    boss.coreHealth = heart.health;
    boss.maxCoreHealth = heart.maxHealth;

    boss.shieldHealth = shieldWeight * shieldRatio;
    boss.maxShieldHealth = shieldWeight;

    boss.armorDamage = 1 - armorRatio;

    boss.health = heart.health <= 0
      ? 0
      : Math.max(
        1,
        Math.ceil(
          coreWeight * coreRatio +
          shieldWeight * shieldRatio
        )
      );

    boss.health = Math.min(
      boss.maxHealth,
      boss.health
    );

    boss.damageRatio = saturate(
      1 - boss.health / Math.max(1, boss.maxHealth)
    );
  }

  updatePhase(game, dt = STEP) {
    const boss = this.entity;

    if (!boss || boss.state !== 'active') return;

    this.activeTime += dt;
    boss.phaseTime += dt;

    this._updateHealth();

    const phases = phaseRecords();

    const ratio = boss.health /
      Math.max(1, boss.maxHealth);

    let index = boss.phaseIndex;

    for (let i = 1; i < phases.length; i++) {
      const threshold = phaseThreshold(
        phases[i],
        i,
        phases.length
      );

      if (ratio <= threshold + 1e-7) {
        index = Math.max(index, i);
      }
    }

    if (
      boss.armorBroken &&
      phases.length > 1
    ) {
      index = Math.max(
        index,
        phases.length - 1
      );
    }

    if (index !== boss.phaseIndex) {
      this._enterPhase(index, game);
    }

    const remaining = this._armorComponents();

    const armorDestroyed = boss.stats.componentsDestroyed;

    const threshold = BOSS.armorBreakCount ??
      BOSS.componentsToExpose ??
      this.arena?.componentsToExpose ??
      Math.min(
        2,
        boss.components.filter(component =>
          !component.isHeart &&
          !component.decorative &&
          component.damageable !== false
        ).length
      );

    if (
      !this._permanentExposure &&
      (
        remaining.length === 0 ||
        armorDestroyed >= threshold ||
        boss.armorDamage >= (
          BOSS.armorBreakRatio ?? 0.72
        )
      )
    ) {
      boss.armorBroken = true;

      this._permanentExposure = true;

      this.exposeHeart(game, Infinity);

      this._updateHealth();

      emit(game, 'BOSS_ARMOR_BREAK', 'bossArmorBreak', {
        id: boss.id,
        bossId: boss.id,
        x: boss.x,
        y: boss.y - boss.height * 0.43,
        intensity: 1.27,
        seed: hash32(boss.seed ^ 0xba771)
      });
    }

    if (
      boss.exposureTimer > 0 &&
      Number.isFinite(boss.exposureTimer)
    ) {
      boss.exposureTimer = Math.max(
        0,
        boss.exposureTimer - dt
      );
    }

    const exposed = this._permanentExposure ||
      boss.exposureTimer > 0;

    boss.heartExposed = exposed;
    boss.coreExposed = exposed;

    boss.heartExposure = approach(
      boss.heartExposure,
      exposed ? 1 : 0,
      dt * (exposed ? 4.9 : 3.3)
    );

    boss.heartOpen = boss.heartExposure;

    boss.mantleOpen = damp(
      boss.mantleOpen,
      exposed ? 1 : 0.29,
      7.3,
      dt
    );

    if (this._heart && !this._heart.destroyed) {
      this._heart.exposure = boss.heartExposure;

      this._heart.exposed = exposed &&
        boss.heartExposure >= 0.29;

      this._heart.vulnerable = this._heart.exposed;

      this._heart.state = this._heart.vulnerable
        ? 'exposed'
        : 'shielded';
    }

    this.patternCooldown = Math.max(
      0,
      this.patternCooldown - dt
    );

    if (!this.pattern && this.patternCooldown <= 0) {
      const definition = getBossPattern(
        this.phase,
        boss.patternIndex
      );

      this.beginPattern(definition, game);
    }

    if (
      !this._permanentExposure &&
      !boss.heartExposed &&
      boss.stats.patternsCompleted > 0 &&
      (boss.stats.patternsCompleted % 2) === 0 &&
      boss.lastExposurePattern !==
        boss.stats.patternsCompleted
    ) {
      boss.lastExposurePattern =
        boss.stats.patternsCompleted;

      this.exposeHeart(
        game,
        this.phase.heartWindow ??
          this.phase.exposureDuration ??
          BOSS.exposureDuration ??
          1.49
      );
    }
  }

  _buildTargets() {
    const boss = this.entity;

    this.targets.length = 0;

    if (
      !boss ||
      !boss.collidable ||
      boss.dying ||
      boss.defeated ||
      boss.state === 'hidden'
    ) {
      if (boss) boss.collisionTargets = [];
      return;
    }

    const replacements = new Map();

    for (const component of boss.components) {
      if (
        component.active === false ||
        component.enabled === false ||
        component.destroyed ||
        component.detached ||
        component.visible === false ||
        component.vulnerable === false ||
        component.exposed === false ||
        component.indestructible ||
        component.decorative ||
        component.damageable === false
      ) continue;

      const bounds = getBossComponentBounds(
        boss,
        component.id
      );

      if (!bounds) continue;

      if (
        boss.clipAtFloor &&
        bounds.top >= boss.floorY - 3
      ) continue;

      const previousBounds = this._targetHistory.get(
        component.id
      ) ?? bounds;

      const x = bounds.centerX;
      const y = bounds.centerY;

      const previousX = previousBounds.centerX;
      const previousY = previousBounds.centerY;

      const target = {
        id: component.targetId,
        targetId: component.targetId,
        componentId: component.id,
        bossId: boss.id,

        category: 'bossComponent',
        type: 'bossComponent',
        kind: component.role ?? component.kind,

        ownerId: boss.id,
        ownerType: 'boss',
        sourceType: 'kilnRegent',

        team: 'enemy',
        faction: 'enemy',

        group: GROUP.boss,
        mask: GROUP.heroShot,
        collisionGroup: GROUP.boss,
        collisionMask: GROUP.heroShot,

        active: true,
        enabled: true,
        alive: true,
        visible: true,
        collidable: true,
        vulnerable: true,
        exposed: true,
        exposure: component.exposure ?? 1,

        anchor: 'center',
        x,
        y,
        worldX: x,
        worldY: y,

        prevX: previousX,
        prevY: previousY,

        vx: clamp(
          (x - previousX) / STEP,
          -370,
          370
        ),

        vy: clamp(
          (y - previousY) / STEP,
          -370,
          370
        ),

        width: bounds.width,
        height: bounds.height,

        collider: {
          shape: 'aabb',
          anchor: 'center',
          width: bounds.width,
          height: bounds.height,
          offsetX: 0,
          offsetY: 0
        },

        bounds: { ...bounds },
        previousBounds: { ...previousBounds },

        aimPoint: { x, y },
        aimX: x,
        aimY: y,

        health: component.health,
        maxHealth: component.maxHealth,
        hp: component.health,
        maxHp: component.maxHealth,

        isHeart: component.isHeart,
        isCore: component.isHeart,
        isEye: component.isEye,

        priority: component.isHeart
          ? 4.7
          : component.isEye
            ? 0.97
            : component.isFurnace
              ? 0.73
              : 0.37,

        seed: component.seed,
        damageRatio: component.damageRatio
      };

      this.targets.push(target);

      replacements.set(
        component.id,
        { ...bounds }
      );
    }

    this._targetHistory = replacements;

    boss.collisionTargets = this.targets;
  }

  updateComponents(game, dt = STEP) {
    const boss = this.entity;

    if (!boss) return;

    const hero = heroOf(game);

    boss.motion = sampleBossMotion(boss, this.time);

    boss.hitFlash = Math.max(
      0,
      (boss.hitFlash ?? 0) - dt
    );

    boss.damageFlash = boss.hitFlash;

    const eye = this._eye ?? findEye(boss);
    const eyePosition = positionOfComponent(boss, eye);

    const target = attackTarget(hero, boss);

    boss.targetId = hero?.id ?? null;

    boss.targetX = target.x;
    boss.targetY = target.y;

    const eyeTarget = Math.atan2(
      target.y - eyePosition.y,
      target.x - eyePosition.x
    );

    boss.eyeAngle = lerpAngle(
      boss.eyeAngle,
      eyeTarget,
      1 - Math.exp(-7.1 * dt)
    );

    boss.eyeAim = {
      x: Math.cos(boss.eyeAngle),
      y: Math.sin(boss.eyeAngle)
    };

    boss.aimDirection = { ...boss.eyeAim };

    for (const component of boss.components) {
      component.stateTime += dt;

      component.hitFlash = Math.max(
        0,
        (component.hitFlash ?? 0) - dt
      );

      component.damageRatio = saturate(
        1 -
        component.health /
          Math.max(1, component.maxHealth)
      );

      component.hp = component.health;
      component.maxHp = component.maxHealth;

      if (component.destroyed || component.detached) {
        component.vulnerable = false;
        component.exposed = false;
        component.exposure = 0;

        continue;
      }

      const anim = component.animation;

      const phase = this.time * 2.11 +
        component.index * 0.91;

      const side = component.side ?? 0;

      const charge = boss.chargeProgress ?? 0;

      if (component.isFurnace) {
        anim.offsetX = side * (
          boss.mantleOpen * 17 +
          Math.sin(phase) * 3.9
        );

        anim.offsetY = Math.sin(phase * 0.81) * 6.3 -
          charge * 7.7;

        anim.rotation = side * (
          Math.sin(phase * 0.71) * 0.037 +
          boss.mantleOpen * 0.083
        );

        anim.openness = clamp(
          charge * 0.7 +
          boss.mantleOpen * 0.3,
          0,
          1
        );
      } else if (component.isEye) {
        anim.offsetX = boss.eyeAim.x * 4.7;
        anim.offsetY = boss.eyeAim.y * 3.9;

        anim.rotation = boss.eyeAngle;
        anim.openness = boss.eyeOpen;
      } else if (component.isHeart) {
        anim.offsetX = 0;
        anim.offsetY = Math.sin(
          this.time * 3.71
        ) * 1.73;

        anim.rotation = wrap(
          (anim.rotation ?? 0) +
            dt * (1.7 + charge * 3.1),
          TAU
        );

        anim.openness = boss.heartExposure;
      } else if (component.isCrown) {
        anim.offsetX = 0;
        anim.offsetY = -charge * 8.1 +
          Math.sin(phase) * 1.7;

        anim.rotation = Math.sin(phase) * 0.019;
        anim.openness = charge;
      } else {
        anim.offsetX = side * boss.mantleOpen * 7.9;
        anim.offsetY = Math.sin(phase) * 2.9;
        anim.rotation = side * charge * 0.043;
        anim.openness = boss.mantleOpen;
      }

      if (!component.isHeart) {
        const requiredPhase = component.phase ??
          component.unlockPhase ??
          component.activePhase ??
          0;

        const phaseReady = typeof requiredPhase === 'number'
          ? boss.phaseIndex >= requiredPhase
          : true;

        const ready = phaseReady &&
          boss.collidable &&
          !boss.dying;

        component.exposure = ready ? 1 : 0;

        component.exposed = ready &&
          (
            component.baseExposed !== false ||
            component.unlockPhase !== undefined ||
            this._armorComponents().every(item =>
              item.baseExposed === false
            )
          );

        component.vulnerable = component.exposed &&
          (
            component.baseVulnerable !== false ||
            component.unlockPhase !== undefined ||
            this._armorComponents().every(item =>
              item.baseVulnerable === false
            )
          );
      }

      component.prevWorldX = component.worldX;
      component.prevWorldY = component.worldY;

      const position = componentWorldPosition(
        boss,
        component
      );

      component.worldX = position.x;
      component.worldY = position.y;

      component.rotation = anim.rotation;
      component.openness = anim.openness;
    }

    if (
      boss.state === 'active' &&
      !boss.heartExposed &&
      !boss.components.some(component =>
        !component.isHeart &&
        component.vulnerable &&
        !component.destroyed &&
        !component.detached &&
        !component.decorative &&
        !component.indestructible
      )
    ) {
      this._permanentExposure = true;
      boss.armorBroken = true;

      this.exposeHeart(game, Infinity);
    }

    boss.animation.state = boss.state;
    boss.animation.time = boss.age;
    boss.animation.emergence = boss.emergenceProgress;
    boss.animation.collapse = boss.collapseProgress;
    boss.animation.heartOpen = boss.heartExposure;
    boss.animation.charge = boss.chargeProgress;
    boss.animation.recoil = boss.hitFlash;
    boss.animation.mantleOpen = boss.mantleOpen;
    boss.animation.eyeOpen = boss.eyeOpen;
    boss.animation.eyeAngle = boss.eyeAngle;

    this._buildTargets();
  }

  beginPattern(id, game = this._game) {
    const boss = this.entity;

    if (
      !boss ||
      boss.state !== 'active' ||
      boss.dying ||
      boss.defeated
    ) return null;

    const definition = patternDefinition(id);

    const speed = Math.max(
      0.33,
      this.phase?.patternSpeed ??
      this.phase?.attackSpeed ??
      this.phase?.speed ??
      1
    );

    const serial = ++this._patternSerial;

    const seed = hash32(
      boss.seed ^
      Math.imul(serial, 0x8171) ^
      stringSeed(definition.id)
    );

    const target = attackTarget(
      heroOf(game),
      boss
    );

    const pattern = {
      ...definition,

      serial,
      seed,

      state: 'telegraph',
      time: 0,
      age: 0,

      telegraph: definition.telegraph / speed,
      active: definition.active / speed,
      recovery: definition.recovery / speed,

      progress: 0,
      activeProgress: 0,
      telegraphProgress: 0,

      lockedTarget: target,

      count: Math.max(
        1,
        Math.round(definition.count ?? 1)
      ),

      fired: 0,
      nextFireTime: 0,
      started: false,
      completed: false,

      beams: [],
      columns: []
    };

    const stagger = definition.stagger ?? 0;

    pattern.stagger = stagger / speed;

    pattern.activeSpan = pattern.active +
      (
        pattern.kind === 'columns'
          ? pattern.stagger * (pattern.count - 1)
          : 0
      );

    pattern.duration = pattern.telegraph +
      pattern.activeSpan +
      pattern.recovery;

    const eye = positionOfComponent(boss, this._eye);

    if (pattern.kind === 'sweep') {
      const end = {
        x: target.x - (pattern.spread ?? 97),
        y: target.feetY -
          (pattern.startHeight ?? 157)
      };

      const beam = makeBeam(
        `${boss.id}:beam:${serial}`,
        'sweep',
        eye,
        end,
        {
          width: pattern.width,
          damage: pattern.damage,
          color: pattern.color,
          ownerId: boss.id,
          duration: pattern.duration,
          seed
        }
      );

      pattern.beams.push(beam);
      this.stats.beams++;
    }

    if (pattern.kind === 'columns') {
      const rng = createRng(seed);

      const spacing = pattern.spacing ??
        137;

      const center = target.x +
        clamp(target.vx * 0.19, -73, 73);

      const left = this.arena?.combatLeft ??
        this.arena?.left ??
        -Infinity;

      const right = this.arena?.combatRight ??
        this.arena?.right ??
        Infinity;

      for (let i = 0; i < pattern.count; i++) {
        const offset = (
          i - (pattern.count - 1) * 0.5
        ) * spacing;

        const x = clamp(
          center + offset + rng.range(-9, 9),
          left,
          right
        );

        const floor = game?.terrain?.groundAt?.(x);

        const y = Number.isFinite(floor)
          ? floor
          : boss.floorY;

        const start = {
          x,
          y: Math.min(
            boss.y - boss.height - 79,
            target.feetY - 537
          )
        };

        const end = { x, y };

        const beam = makeBeam(
          `${boss.id}:column:${serial}:${i}`,
          'column',
          start,
          end,
          {
            width: pattern.width,
            damage: pattern.damage,
            color: pattern.color,
            ownerId: boss.id,
            duration: pattern.duration,
            index: i,
            delay: i * pattern.stagger,
            seed: hash32(seed ^ (i + 1) * 0x7113)
          }
        );

        pattern.beams.push(beam);
        pattern.columns.push({
          index: i,
          x,
          y,
          delay: beam.delay
        });

        this.stats.beams++;
      }
    }

    this.pattern = pattern;

    boss.pattern = pattern;
    boss.patternId = pattern.id;
    boss.patternTime = 0;

    boss.beams = pattern.beams;
    boss.hazards = [];

    this.hazards = [];

    boss.charge = 0;
    boss.chargeProgress = 0;
    boss.telegraphProgress = 0;

    this.stats.patterns++;

    emit(game, 'BOSS_TELEGRAPH', 'bossTelegraph', {
      id: pattern.id,
      bossId: boss.id,
      patternId: pattern.id,
      kind: pattern.kind,
      x: eye.x,
      y: eye.y,
      targetX: target.x,
      targetY: target.y,
      duration: pattern.telegraph,
      color: pattern.color,
      seed
    });

    return pattern;
  }

  _fireVolley(game, pattern, index) {
    const boss = this.entity;

    const hero = heroOf(game);

    if (!hero || hero.dead) return;

    const furnaces = boss.components.filter(component =>
      component.isFurnace &&
      !component.destroyed &&
      !component.detached
    );

    const source = furnaces.length
      ? furnaces[index % furnaces.length]
      : this._eye;

    const origin = positionOfComponent(boss, source);

    const target = pattern.lockedTarget;

    const rng = createRng(
      hash32(pattern.seed ^ (index + 1) * 0x7131)
    );

    const speed = pattern.speed ??
      PROJECTILES.boss?.speed ??
      451;

    const leadTime = clamp(
      Math.abs(target.x - origin.x) /
      Math.max(1, speed),
      0,
      0.61
    );

    const aimX = target.x +
      target.vx * leadTime * 0.49 +
      (index - (pattern.count - 1) * 0.5) * 19;

    const aimY = target.y +
      Math.sin(index * 1.89) * 38;

    const angle = Math.atan2(
      aimY - origin.y,
      aimX - origin.x
    ) + rng.range(-0.019, 0.019);

    const direction = {
      x: Math.cos(angle),
      y: Math.sin(angle)
    };

    const spec = {
      ...PROJECTILES.boss,

      projectileType: 'boss',
      kind: 'boss',

      ownerId: boss.id,
      ownerType: 'boss',
      sourceId: boss.id,
      sourceType: 'kilnRegent',

      componentId: source?.id,

      team: 'enemy',
      friendly: false,

      speed,
      damage: pattern.damage ?? 1,

      radius: pattern.radius ??
        PROJECTILES.boss?.radius ??
        8.1,

      lifetime: 2.87,

      color: pattern.color ?? '#ff7637',
      innerColor: '#ffce52',
      coreColor: '#fffbd6',

      ignoreOneWay: true,

      zoneId: ZONE_IDS.ARENA,

      seed: hash32(
        pattern.seed ^
        Math.imul(index + 1, 0x4119)
      )
    };

    if (game.combat?.spawnShot) {
      game.combat.spawnShot(
        game,
        boss,
        origin,
        direction,
        spec
      );
    } else {
      const shot = game.entities?.spawnProjectile?.({
        ...spec,
        origin,
        direction
      });

      if (shot) {
        emit(game, 'SHOT', 'shot', {
          id: shot.id,
          ownerId: boss.id,
          ownerType: 'boss',
          projectileType: 'boss',
          x: origin.x,
          y: origin.y,
          direction,
          friendly: false,
          seed: spec.seed
        });
      }
    }

    this.stats.projectiles++;
  }

  _spawnEruption(game, pattern, index) {
    const boss = this.entity;

    const target = pattern.lockedTarget;

    const rng = createRng(
      hash32(pattern.seed ^ (index + 1) * 0x5177)
    );

    const spacing = pattern.spacing ?? 104;

    const offset = (
      index - (pattern.count - 1) * 0.5
    ) * spacing;

    const x = target.x +
      clamp(target.vx * 0.23, -83, 83) +
      offset +
      rng.range(-13, 13);

    const ground = game?.terrain?.groundAt?.(x);

    const y = Number.isFinite(ground)
      ? ground
      : boss.floorY;

    const spec = {
      id: `${boss.id}:eruption:${pattern.serial}:${index}`,

      kind: 'eruption',
      hazardType: 'eruption',

      ownerId: boss.id,
      sourceId: boss.id,
      sourceType: 'boss',

      x,
      y,

      radius: pattern.radius ??
        rng.range(59, 81),

      damage: pattern.damage ?? 1,

      delay: pattern.warningTime ?? 0.39,
      lifetime: pattern.eruptionDuration ?? 0.91,

      damageStart: 0.067,
      damageEnd: 0.63,

      color: pattern.color ?? '#ff8a28',

      zoneId: ZONE_IDS.ARENA,

      seed: hash32(
        pattern.seed ^
        Math.imul(index + 1, 0x8819)
      )
    };

    if (game.combat?.spawnHazard) {
      game.combat.spawnHazard(game, spec);
      this.stats.eruptions++;
    }
  }

  _updateSweep(pattern) {
    const boss = this.entity;

    const beam = pattern.beams[0];

    if (!beam) return;

    const origin = positionOfComponent(
      boss,
      this._eye
    );

    const target = pattern.lockedTarget;

    const activeTime = pattern.time -
      pattern.telegraph;

    const t = saturate(
      activeTime / Math.max(STEP, pattern.active)
    );

    const u = smoothstep(0, 1, t);

    const startHeight = pattern.startHeight ??
      157;

    const endHeight = pattern.endHeight ??
      51;

    const height = lerp(
      startHeight,
      endHeight,
      u
    );

    const spread = pattern.spread ?? 97;

    const aimX = target.x +
      lerp(-spread, spread, u);

    const aimY = target.feetY - height;

    const dx = aimX - origin.x;
    const dy = aimY - origin.y;

    const length = Math.max(
      1,
      Math.hypot(dx, dy)
    );

    const maxLength = pattern.length ??
      Math.max(
        1137,
        length + 539
      );

    let end = {
      x: origin.x + dx / length * maxLength,
      y: origin.y + dy / length * maxLength
    };

    if (end.y > boss.floorY && dy > 0.001) {
      const floorT = (
        boss.floorY - origin.y
      ) / dy;

      end = {
        x: origin.x + dx * floorT,
        y: boss.floorY
      };
    }

    updateBeamEndpoints(beam, origin, end);

    beam.age = pattern.time;
    beam.progress = t;

    beam.telegraphProgress =
      pattern.telegraphProgress;

    beam.warning = activeTime < 0;
    beam.telegraph = beam.warning;

    beam.damaging = activeTime >= 0 &&
      activeTime < pattern.active;

    beam.active = activeTime <
      pattern.active + 0.17;

    beam.visible = beam.active;

    beam.intensity = beam.warning
      ? 0.19 +
        pattern.telegraphProgress * 0.49
      : beam.damaging
        ? 0.91 + Math.sin(this.time * 51.7) * 0.09
        : 1 - smoothstep(
          pattern.active,
          pattern.active + 0.17,
          activeTime
        );

    beam.opacity = beam.intensity;

    beam.currentWidth = beam.warning
      ? Math.max(1.1, beam.width * 0.13)
      : beam.width *
        (0.91 + Math.sin(this.time * 39) * 0.09);

    beam.charge = pattern.telegraphProgress;
  }

  _updateColumns(pattern, game) {
    for (const beam of pattern.beams) {
      const local = pattern.time - beam.delay;
      const age = local - pattern.telegraph;

      beam.age = Math.max(0, local);

      beam.active = local >= 0 &&
        age < pattern.active + 0.19;

      beam.visible = beam.active;

      beam.warning = local >= 0 && age < 0;
      beam.telegraph = beam.warning;

      beam.telegraphProgress = saturate(
        local / Math.max(STEP, pattern.telegraph)
      );

      beam.damaging = age >= 0 &&
        age < pattern.active;

      beam.progress = saturate(
        age / Math.max(STEP, pattern.active)
      );

      const column = pattern.columns[beam.index];

      const targetY = column.y;

      const startY = Math.min(
        this.entity.y - this.entity.height - 91,
        targetY - 577
      );

      updateBeamEndpoints(
        beam,
        { x: column.x, y: startY },
        { x: column.x, y: targetY }
      );

      beam.intensity = beam.warning
        ? 0.19 + beam.telegraphProgress * 0.49
        : beam.damaging
          ? 0.93 + Math.sin(
            this.time * 57 + beam.index
          ) * 0.07
          : age >= pattern.active
            ? 1 - smoothstep(
              pattern.active,
              pattern.active + 0.19,
              age
            )
            : 0;

      beam.opacity = beam.intensity;

      beam.currentWidth = beam.warning
        ? Math.max(1.3, beam.width * 0.11)
        : beam.width * (
          0.81 +
          Math.sin(beam.progress * Math.PI) * 0.19
        );

      beam.charge = beam.telegraphProgress;

      if (beam.damaging && !beam.impactEmitted) {
        beam.impactEmitted = true;

        emit(game, 'BOSS_BEAM_IMPACT', 'bossBeamImpact', {
          id: beam.id,
          bossId: this.entity.id,
          x: column.x,
          y: targetY,
          width: beam.width,
          radius: beam.width * 1.59,
          color: beam.color,
          intensity: 0.83,
          seed: beam.seed
        });
      }
    }
  }

  _finishPattern(game) {
    const boss = this.entity;
    const pattern = this.pattern;

    if (!boss || !pattern) return;

    pattern.completed = true;
    pattern.state = 'complete';

    for (const beam of pattern.beams) {
      beam.active = false;
      beam.visible = false;
      beam.damaging = false;
    }

    boss.stats.patternsCompleted++;

    boss.patternIndex++;
    boss.patternTime = 0;

    boss.pattern = null;
    boss.patternId = null;

    boss.beams = [];
    boss.hazards = [];

    boss.charge = 0;
    boss.chargeProgress = 0;
    boss.telegraphProgress = 0;

    this.pattern = null;
    this.hazards = [];

    this.patternCooldown = Math.max(
      0.049,
      this.phase?.patternCooldown ??
      this.phase?.cooldown ??
      0.21
    );

    emit(game, 'BOSS_PATTERN_END', 'bossPatternEnd', {
      id: pattern.id,
      bossId: boss.id,
      patternId: pattern.id,
      kind: pattern.kind,
      x: boss.x,
      y: boss.y,
      seed: pattern.seed
    });
  }

  updatePattern(game, dt = STEP) {
    const boss = this.entity;
    const pattern = this.pattern;

    if (
      !boss ||
      !pattern ||
      boss.state !== 'active'
    ) return;

    pattern.time += dt;
    pattern.age = pattern.time;

    const activeTime = pattern.time -
      pattern.telegraph;

    pattern.progress = saturate(
      pattern.time / Math.max(STEP, pattern.duration)
    );

    pattern.telegraphProgress = saturate(
      pattern.time / Math.max(STEP, pattern.telegraph)
    );

    pattern.activeProgress = saturate(
      activeTime / Math.max(STEP, pattern.activeSpan)
    );

    if (activeTime < 0) {
      pattern.state = 'telegraph';
    } else if (activeTime < pattern.activeSpan) {
      pattern.state = 'active';
    } else {
      pattern.state = 'recover';
    }

    boss.patternTime = pattern.time;

    boss.telegraphProgress =
      pattern.telegraphProgress;

    boss.chargeProgress = pattern.state === 'telegraph'
      ? smoothstep(0, 1, pattern.telegraphProgress)
      : pattern.state === 'active'
        ? 1 - pattern.activeProgress * 0.47
        : 1 - smoothstep(
          pattern.activeSpan,
          pattern.activeSpan + pattern.recovery,
          activeTime
        );

    boss.charge = boss.chargeProgress;

    if (activeTime >= 0 && !pattern.started) {
      pattern.started = true;

      const eye = positionOfComponent(
        boss,
        this._eye
      );

      emit(game, 'BOSS_ATTACK', 'bossAttack', {
        id: pattern.id,
        bossId: boss.id,
        patternId: pattern.id,
        kind: pattern.kind,
        x: eye.x,
        y: eye.y,
        duration: pattern.activeSpan,
        color: pattern.color,
        seed: pattern.seed
      });

      if (
        pattern.kind === 'sweep' ||
        pattern.kind === 'columns'
      ) {
        emit(game, 'ENERGY_SWEEP', 'energySweep', {
          id: pattern.id,
          bossId: boss.id,
          kind: pattern.kind,
          x: eye.x,
          y: eye.y,
          duration: pattern.activeSpan,
          width: pattern.width,
          color: pattern.color,
          seed: pattern.seed
        });
      }
    }

    switch (pattern.kind) {
      case 'sweep':
        this._updateSweep(pattern);
        break;

      case 'columns':
        this._updateColumns(pattern, game);
        break;

      case 'volley':
      case 'eruption': {
        if (activeTime >= 0) {
          const interval = Math.max(
            STEP,
            pattern.interval ??
              pattern.active / Math.max(1, pattern.count)
          );

          while (
            pattern.fired < pattern.count &&
            activeTime + 1e-8 >= pattern.nextFireTime
          ) {
            if (pattern.kind === 'volley') {
              this._fireVolley(
                game,
                pattern,
                pattern.fired
              );
            } else {
              this._spawnEruption(
                game,
                pattern,
                pattern.fired
              );
            }

            pattern.fired++;
            pattern.nextFireTime += interval;
          }
        }
        break;
      }
    }

    boss.beams = pattern.beams;

    this.hazards = pattern.beams.filter(beam =>
      beam.active &&
      beam.damaging &&
      beam.enabled !== false
    );

    boss.hazards = this.hazards;

    if (pattern.time >= pattern.duration) {
      this._finishPattern(game);
    }
  }

  exposeHeart(game = this._game, duration = 1.71) {
    const boss = this.entity;

    if (
      !boss ||
      boss.dying ||
      boss.defeated ||
      !this._heart ||
      this._heart.destroyed
    ) return false;

    const alreadyOpen = boss.heartExposed;

    if (duration === Infinity) {
      this._permanentExposure = true;
      boss.exposureTimer = Infinity;
    } else {
      boss.exposureTimer = Math.max(
        boss.exposureTimer ?? 0,
        Math.max(STEP, duration)
      );
    }

    boss.heartExposed = true;
    boss.coreExposed = true;

    if (!alreadyOpen) {
      const position = positionOfComponent(
        boss,
        this._heart
      );

      emit(game, 'BOSS_HEART_OPEN', 'bossHeartOpen', {
        id: this._heart.id,
        bossId: boss.id,
        componentId: this._heart.id,
        x: position.x,
        y: position.y,
        duration: Number.isFinite(duration)
          ? duration
          : null,
        permanent: this._permanentExposure,
        seed: hash32(boss.seed ^ this.tick ^ 0x119)
      });
    }

    return true;
  }

  _detachComponent(component, game, options = {}) {
    const boss = this.entity;

    if (!boss || !component || component.detached) {
      return false;
    }

    const position = positionOfComponent(
      boss,
      component
    );

    const side = component.side ||
      (component.index % 2 ? 1 : -1);

    const rng = createRng(
      hash32(
        component.seed ^
        this._hitSerial ^
        0x3117
      )
    );

    component.detached = true;
    component.destroyed = true;
    component.broken = true;

    component.health = 0;
    component.hp = 0;

    component.damageRatio = 1;
    component.vulnerable = false;
    component.exposed = false;
    component.exposure = 0;

    component.state = 'detached';
    component.stateTime = 0;
    component.visible = false;

    const fragment = {
      id: `${boss.id}:fragment:${component.id}`,
      bossId: boss.id,
      componentId: component.id,
      sourceId: boss.id,
      sourceType: 'kilnRegent',

      kind: component.kind ?? component.role,
      role: component.role,
      piece: component.role ?? component.id,

      x: position.x,
      y: position.y,
      prevX: position.x,
      prevY: position.y,

      vx: side * rng.range(107, 231),
      vy: rng.range(-347, -171),

      width: component.width,
      height: component.height,

      rotation: component.animation?.rotation ?? 0,
      angularVelocity: side * rng.range(1.37, 4.19),

      size: Math.max(
        component.width ?? 61,
        component.height ?? 61
      ),

      gravity: rng.range(491, 739),
      lifetime: rng.range(1.19, 1.91),
      age: 0,

      side,

      seed: component.seed,

      material: component.material ??
        component.armor ??
        'ivory'
    };

    boss.detachedParts.push(fragment);

    if (!options.collapse) {
      boss.stats.componentsDestroyed++;
      this.stats.componentsDestroyed++;
    }

    emit(game, 'BOSS_COMPONENT_BREAK', 'bossComponentBreak', {
      id: component.id,
      componentId: component.id,
      bossId: boss.id,

      sourceId: boss.id,
      sourceType: 'kilnRegent',

      x: position.x,
      y: position.y,

      width: component.width,
      height: component.height,

      radius: clamp(
        Math.max(
          component.width ?? 71,
          component.height ?? 71
        ) * 0.73,
        47,
        137
      ),

      side,
      part: fragment,
      fragment,
      parts: [fragment],

      collapse: Boolean(options.collapse),

      score: options.collapse
        ? 0
        : component.score ?? 0,

      intensity: 1.09,

      seed: component.seed
    });

    this._emitExplosion(
      game,
      position,
      clamp(
        Math.max(
          component.width ?? 67,
          component.height ?? 67
        ) * 0.81,
        53,
        143
      ),
      {
        seed: component.seed ^ 0xa173,
        lifetime: 0.93,
        intensity: 1.07,
        ground: false
      }
    );

    return true;
  }

  applyHit(componentId, hit = {}, game = this._game) {
    const boss = this.entity;

    if (
      !boss ||
      !boss.collidable ||
      boss.dying ||
      boss.defeated ||
      boss.state === 'hidden'
    ) return false;

    const component = componentOf(
      boss,
      componentId ??
        hit.componentId ??
        hit.target?.componentId
    );

    if (
      !component ||
      component.destroyed ||
      component.detached ||
      component.vulnerable === false ||
      component.exposed === false ||
      component.health <= 0 ||
      component.damageable === false ||
      component.indestructible
    ) return false;

    if (
      component.isHeart &&
      !boss.heartExposed
    ) return false;

    const raw = typeof hit === 'number'
      ? hit
      : hit.damage ??
        hit.amount ??
        hit.projectile?.damage ??
        hit.source?.damage ??
        1;

    if (!(raw > 0)) return false;

    const multiplier = component.damageMultiplier ??
      component.damageScale ??
      1;

    const armor = typeof component.armor === 'number'
      ? Math.max(0, component.armor)
      : 0;

    const damage = Math.max(
      1,
      Math.round(raw * multiplier - armor)
    );

    const previous = component.health;

    component.health = Math.max(
      0,
      component.health - damage
    );

    component.hp = component.health;

    const applied = previous - component.health;

    component.damageRatio = saturate(
      1 - component.health /
        Math.max(1, component.maxHealth)
    );

    component.hitFlash = 0.119;

    boss.hitFlash = 0.083;
    boss.damageFlash = boss.hitFlash;

    boss.stats.hits++;
    boss.stats.damageTaken += applied;

    this._hitSerial++;

    this.stats.hits++;
    this.stats.damage += applied;

    if (component.isHeart) {
      this.stats.heartDamage += applied;
    }

    const position = hit.point ??
      positionOfComponent(boss, component);

    const seed = hash32(
      boss.seed ^
      Math.imul(this._hitSerial, 0x8117)
    );

    this._updateHealth();

    emit(game, 'BOSS_HIT', 'bossHit', {
      id: boss.id,
      bossId: boss.id,
      componentId: component.id,

      sourceId: hit.sourceId ??
        hit.projectile?.ownerId ??
        hit.source?.id ??
        null,

      projectileId: hit.projectile?.id ??
        hit.projectileId ??
        null,

      x: position.x,
      y: position.y,

      damage: applied,
      amount: applied,

      health: boss.health,
      maxHealth: boss.maxHealth,

      componentHealth: component.health,
      componentMaxHealth: component.maxHealth,

      heart: component.isHeart,
      core: component.isHeart,

      intensity: component.isHeart ? 1.13 : 0.79,

      seed
    });

    if (component.health <= 0) {
      if (component.isHeart) {
        component.destroyed = true;
        component.vulnerable = false;
        component.exposed = false;
        component.state = 'ruptured';

        boss.health = 0;
        boss.coreHealth = 0;

        this.beginCollapse(game);
      } else {
        this._detachComponent(component, game);

        const remaining = this._armorComponents();

        const threshold = BOSS.armorBreakCount ??
          BOSS.componentsToExpose ??
          this.arena?.componentsToExpose ??
          2;

        if (
          !remaining.length ||
          boss.stats.componentsDestroyed >= threshold
        ) {
          boss.armorBroken = true;
          this._permanentExposure = true;

          this.exposeHeart(game, Infinity);
        } else {
          this.exposeHeart(
            game,
            component.exposureReward ??
              BOSS.componentExposureDuration ??
              0.97
          );
        }

        this._updateHealth();
      }
    }

    this._buildTargets();

    this.lastHit = {
      componentId: component.id,
      damage: applied,
      destroyed: component.destroyed,
      heart: component.isHeart,
      health: boss.health,
      tick: this.tick
    };

    return true;
  }

  _emitExplosion(game, position, radius, options = {}) {
    const boss = this.entity;

    const seed = options.seed ??
      hash32(
        boss.seed ^
        this.tick ^
        Math.floor(radius * 31)
      );

    const lifetime = options.lifetime ?? 1.09;

    return emit(game, 'EXPLOSION', 'explosion', {
      id: options.id ??
        `${boss.id}:burst:${seed >>> 0}`,

      sourceId: boss.id,
      sourceType: 'kilnRegent',
      bossId: boss.id,

      x: position.x,
      y: position.y,

      position: {
        x: position.x,
        y: position.y
      },

      origin: {
        x: position.x,
        y: position.y
      },

      radius,
      maxRadius: radius,

      aspect: options.aspect ?? 0.77,

      ground: options.ground ?? false,
      groundY: options.ground
        ? position.y
        : undefined,

      lifetime,
      duration: lifetime,

      intensity: options.intensity ?? 1,

      layer: options.layer ?? 'back',

      damaging: false,
      decorative: true,

      final: Boolean(options.final),

      color: options.color ?? '#ff822a',

      seed
    });
  }

  beginCollapse(game = this._game) {
    const boss = this.entity;

    if (
      !boss ||
      boss.dying ||
      boss.defeated ||
      boss.state === 'collapsing' ||
      !this._heart ||
      this._heart.health > 0
    ) return false;

    boss.state = 'collapsing';
    boss.stateTime = 0;
    boss.stateDuration = boss.collapseDuration;

    boss.collapseTime = 0;
    boss.collapseProgress = 0;
    boss.prevCollapseProgress = 0;

    boss.health = 0;
    boss.damageRatio = 1;

    boss.dying = true;
    boss.collidable = false;

    boss.charge = 0;
    boss.chargeProgress = 0;

    boss.pattern = null;
    boss.patternId = null;
    boss.patternTime = 0;

    boss.animation.state = 'collapsing';

    for (const beam of boss.beams) {
      beam.active = false;
      beam.damaging = false;
      beam.visible = false;
    }

    boss.beams = [];
    boss.hazards = [];
    boss.collisionTargets = [];

    this.targets = [];
    this.hazards = [];
    this.pattern = null;

    this._targetHistory.clear();

    const duration = Math.max(
      0.53,
      boss.collapseDuration
    );

    const rng = createRng(
      boss.seed ^ 0xc1771
    );

    const schedule = [];

    const surviving = boss.components.filter(component =>
      !component.isHeart &&
      !component.detached
    );

    for (let i = 0; i < surviving.length; i++) {
      const component = surviving[i];

      schedule.push({
        kind: 'detach',
        at: duration * (
          0.047 +
          i / Math.max(1, surviving.length) * 0.49
        ),
        componentId: component.id,
        seed: hash32(component.seed ^ 0x411)
      });
    }

    const count = Math.max(
      9,
      BOSS.collapseBursts ??
        BOSS.explosionCount ??
        17
    );

    for (let i = 0; i < count; i++) {
      const progress = i / Math.max(1, count - 1);

      const side = i % 2 === 0 ? -1 : 1;

      schedule.push({
        kind: 'burst',

        at: duration * (
          0.017 + progress * 0.79
        ),

        x: boss.x +
          side * rng.range(0.031, 0.43) *
          boss.width *
          (1 - progress * 0.31),

        y: boss.y -
          boss.height *
          rng.range(0.23, 0.91) *
          (1 - progress * 0.49),

        radius: rng.range(51, 111) *
          (0.91 + progress * 0.61),

        lifetime: rng.range(0.71, 1.17),

        intensity: 0.79 +
          progress * 0.49,

        seed: hash32(
          boss.seed ^
          Math.imul(i + 1, 0xc197)
        )
      });
    }

    schedule.push({
      kind: 'final',
      at: duration * 0.73,
      seed: hash32(boss.seed ^ 0xc1de87)
    });

    schedule.sort((a, b) => a.at - b.at);

    this._collapseSchedule = schedule;
    this._collapseIndex = 0;

    this._finalBurst = false;
    this._victoryEmitted = false;

    emit(game, 'BOSS_COLLAPSE', 'bossCollapse', {
      id: boss.id,
      bossId: boss.id,
      name: boss.name,
      x: boss.x,
      y: boss.y - boss.height * 0.43,
      width: boss.width,
      height: boss.height,
      duration,
      intensity: 1.41,
      seed: boss.seed
    });

    return true;
  }

  _finalExplosion(game, seed) {
    const boss = this.entity;

    if (this._finalBurst) return;

    this._finalBurst = true;

    const radius = Math.max(
      213,
      boss.width * 0.71
    );

    this._emitExplosion(
      game,
      {
        x: boss.x,
        y: boss.floorY
      },
      radius,
      {
        id: `${boss.id}:final-dome`,
        lifetime: 1.87,
        intensity: 1.97,
        aspect: 0.81,
        ground: true,
        final: true,
        layer: 'back',
        seed
      }
    );

    this._emitExplosion(
      game,
      {
        x: boss.x - boss.width * 0.13,
        y: boss.floorY - boss.height * 0.27
      },
      radius * 0.59,
      {
        id: `${boss.id}:final-heart`,
        lifetime: 1.27,
        intensity: 1.53,
        aspect: 0.97,
        ground: false,
        final: true,
        layer: 'back',
        seed: hash32(seed ^ 0x1987)
      }
    );

    for (const side of [-1, 1]) {
      this._emitExplosion(
        game,
        {
          x: boss.x +
            side * boss.width * 0.39,
          y: boss.floorY
        },
        radius * 0.47,
        {
          id: `${boss.id}:final-side:${side}`,
          lifetime: 1.37,
          intensity: 1.23,
          ground: true,
          final: true,
          seed: hash32(
            seed ^ (side + 3) * 0x5717
          )
        }
      );
    }

    emit(game, 'BOSS_EXPLOSION', 'bossExplosion', {
      id: boss.id,
      bossId: boss.id,
      x: boss.x,
      y: boss.floorY - boss.height * 0.27,
      floorY: boss.floorY,
      width: boss.width,
      height: boss.height,
      radius,
      lifetime: 1.87,
      duration: 1.87,
      intensity: 2,
      final: true,
      seed
    });
  }

  updateCollapse(game, dt = STEP) {
    const boss = this.entity;

    if (!boss || boss.state !== 'collapsing') return;

    const duration = Math.max(
      0.53,
      boss.collapseDuration
    );

    boss.collapseTime += dt;

    boss.collapseProgress = saturate(
      boss.collapseTime / duration
    );

    const t = boss.collapseProgress;

    boss.mantleOpen = lerp(
      1,
      0.17,
      smoothstep(0.19, 0.91, t)
    );

    boss.eyeOpen = 1 - smoothstep(
      0.31,
      0.77,
      t
    );

    boss.heartExposure = 1 -
      smoothstep(0.41, 0.89, t);

    boss.heartOpen = boss.heartExposure;

    boss.charge = 0;
    boss.chargeProgress = 0;

    boss.opacity = 1 - smoothstep(
      0.71,
      0.97,
      t
    );

    while (
      this._collapseIndex <
        this._collapseSchedule.length &&
      this._collapseSchedule[
        this._collapseIndex
      ].at <= boss.collapseTime + 1e-8
    ) {
      const item = this._collapseSchedule[
        this._collapseIndex++
      ];

      if (item.kind === 'detach') {
        const component = componentOf(
          boss,
          item.componentId
        );

        this._detachComponent(
          component,
          game,
          { collapse: true }
        );
      } else if (item.kind === 'burst') {
        this._emitExplosion(
          game,
          { x: item.x, y: item.y },
          item.radius,
          {
            seed: item.seed,
            lifetime: item.lifetime,
            intensity: item.intensity,
            ground: false
          }
        );
      } else if (item.kind === 'final') {
        this._finalExplosion(game, item.seed);
      }
    }

    if (t < 1) return;

    if (!this._finalBurst) {
      this._finalExplosion(
        game,
        hash32(boss.seed ^ 0x1877)
      );
    }

    boss.state = 'defeated';
    boss.stateTime = 0;

    boss.dying = false;
    boss.defeated = true;
    boss.alive = false;

    boss.health = 0;
    boss.collidable = false;

    boss.visible = Boolean(boss.keepWreck);
    boss.opacity = boss.keepWreck ? 0.61 : 0;

    boss.animation.state = 'defeated';
    boss.animation.collapse = 1;

    boss.beams = [];
    boss.hazards = [];
    boss.collisionTargets = [];

    this.targets = [];
    this.hazards = [];

    this.stats.defeated = true;

    if (!this._victoryEmitted) {
      this._victoryEmitted = true;

      emit(game, 'BOSS_DEFEATED', 'bossDefeated', {
        id: boss.id,
        bossId: boss.id,
        name: boss.name,
        x: boss.x,
        y: boss.floorY,
        score: boss.score,
        reward: boss.score,
        hits: boss.stats.hits,
        componentsDestroyed: boss.stats.componentsDestroyed,
        duration: this.activeTime,
        seed: boss.seed
      });

      if (typeof game?.beginVictory === 'function') {
        game.beginVictory();
      } else {
        const hero = heroOf(game);

        if (hero) {
          hero.victory = true;
          hero.coverPose = true;
          hero.vx = 0;
          hero.vy = 0;
        }

        game.victory = true;
      }
    }
  }

  update(game, dt = STEP) {
    if (!game || !(dt > 0)) return;

    this._game = game;

    const boss = this.entity;

    if (!boss || boss.removed) return;

    this.tick++;
    this.time += dt;

    boss.age += dt;

    if (boss.state === 'defeated') {
      boss.stateTime += dt;
      return;
    }

    boss.stateTime += dt;

    if (boss.state === 'hidden') {
      const dome = game.setpieces?.observatory;

      const hero = heroOf(game);

      const triggerX = this.arena?.bossTriggerX ??
        this.arena?.triggerX ??
        this.arena?.activationX;

      const reached = Number.isFinite(triggerX) &&
        hero &&
        hero.x >= triggerX;

      if (
        dome?.opening ||
        dome?.opened ||
        reached
      ) {
        this.beginEmergence(game);
      } else {
        return;
      }
    }

    if (boss.state === 'emerging') {
      this.updateEmergence(game, dt);
    } else if (boss.state === 'active') {
      this.updatePhase(game, dt);
      this.updatePattern(game, dt);
    } else if (boss.state === 'collapsing') {
      this.updateCollapse(game, dt);
    }

    if (boss.state !== 'defeated') {
      this.updateComponents(game, dt);
    }

    if (boss.detachedParts.length) {
      for (const fragment of boss.detachedParts) {
        fragment.age += dt;
      }

      boss.detachedParts = boss.detachedParts.filter(
        fragment => fragment.age <
          (fragment.lifetime ?? 1.5)
      );
    }
  }

  getTargets() {
    if (
      !this.entity ||
      this.entity.dying ||
      this.entity.defeated ||
      !this.entity.collidable
    ) return [];

    return this.targets.filter(target =>
      target.active &&
      target.vulnerable &&
      target.health > 0
    );
  }

  getHazardShapes() {
    if (
      !this.entity ||
      this.entity.dying ||
      this.entity.defeated
    ) return [];

    return this.hazards.filter(hazard =>
      hazard.active &&
      hazard.damaging &&
      hazard.enabled !== false
    );
  }

  getVisualState() {
    return this.entity;
  }

  getComponent(id) {
    return componentOf(this.entity, id);
  }

  getComponentBounds(id) {
    return getBossComponentBounds(this.entity, id);
  }

  getCurrentPattern() {
    return this.pattern;
  }

  getPhase() {
    return this.phase;
  }

  snapshot() {
    let entity = null;

    if (this.entity) {
      const raw = {};

      for (const key of Object.keys(this.entity)) {
        if (
          key === 'collisionTargets' ||
          key === 'pattern' ||
          key === 'beams' ||
          key === 'hazards'
        ) continue;

        raw[key] = this.entity[key];
      }

      entity = clone(raw);
    }

    return {
      version: 1,
      seed: this.seed,

      entityId: this.entity?.id ?? null,
      entity,

      arena: clone(this.arena),

      time: this.time,
      tick: this.tick,
      activeTime: this.activeTime,

      phase: clone(this.phase),
      pattern: clone(this.pattern),
      patternCooldown: this.patternCooldown,

      patternSerial: this._patternSerial,
      hitSerial: this._hitSerial,
      phaseSerial: this._phaseSerial,

      collapseSchedule: clone(this._collapseSchedule),
      collapseIndex: this._collapseIndex,

      openRequested: this._openRequested,
      emergenceEmitted: this._emergenceEmitted,
      finalBurst: this._finalBurst,
      victoryEmitted: this._victoryEmitted,

      permanentExposure: this._permanentExposure,

      targetHistory: clone(
        Array.from(this._targetHistory.entries())
      ),

      targets: clone(this.targets),

      lastHit: clone(this.lastHit),

      stats: { ...this.stats }
    };
  }

  restore(snapshot, game = this._game) {
    if (!snapshot || typeof snapshot !== 'object') {
      throw new TypeError('Invalid boss controller snapshot');
    }

    this.reset();

    this._game = game;

    this.seed = snapshot.seed ?? this.seed;

    this.arena = clone(snapshot.arena ?? null);

    this.time = snapshot.time ?? 0;
    this.tick = snapshot.tick ?? 0;
    this.activeTime = snapshot.activeTime ?? 0;

    this.phase = clone(snapshot.phase ?? null);
    this.pattern = clone(snapshot.pattern ?? null);
    this.patternCooldown = snapshot.patternCooldown ?? 0;

    this._patternSerial = snapshot.patternSerial ?? 0;
    this._hitSerial = snapshot.hitSerial ?? 0;
    this._phaseSerial = snapshot.phaseSerial ?? 0;

    this._collapseSchedule = clone(
      snapshot.collapseSchedule ?? []
    );

    this._collapseIndex = snapshot.collapseIndex ?? 0;

    this._openRequested = Boolean(snapshot.openRequested);

    this._emergenceEmitted = Boolean(
      snapshot.emergenceEmitted
    );

    this._finalBurst = Boolean(snapshot.finalBurst);

    this._victoryEmitted = Boolean(
      snapshot.victoryEmitted
    );

    this._permanentExposure = Boolean(
      snapshot.permanentExposure
    );

    this._targetHistory = new Map(
      clone(snapshot.targetHistory ?? [])
    );

    this.lastHit = clone(snapshot.lastHit);

    Object.assign(this.stats, snapshot.stats ?? {});

    if (!snapshot.entity) {
      if (game) game.bossEntity = null;
      return this;
    }

    let boss = game?.entities?.get?.(
      snapshot.entityId
    );

    if (!boss) {
      boss = createBoss(
        snapshot.entity,
        snapshot.entity.seed ?? this.seed
      );

      Object.assign(boss, clone(snapshot.entity));

      if (game?.entities) {
        const added = game.entities.add(boss);

        if (!added) {
          throw new Error('Unable to restore the Kiln Regent');
        }

        boss = added;
      }
    } else {
      Object.assign(boss, clone(snapshot.entity));
    }

    this.entity = boss;
    this.boss = boss;

    if (game) game.bossEntity = boss;

    this._heart = findHeart(boss);
    this._eye = findEye(boss);

    boss.pattern = this.pattern;

    boss.beams = this.pattern?.beams ?? [];

    this.hazards = boss.beams.filter(beam =>
      beam.active && beam.damaging
    );

    boss.hazards = this.hazards;

    if (snapshot.targets) {
      this.targets = clone(snapshot.targets);
      boss.collisionTargets = this.targets;
    } else {
      this._buildTargets();
    }

    return this;
  }

  reset() {
    this.entity = null;
    this.boss = null;
    this.arena = null;

    this.time = 0;
    this.tick = 0;
    this.activeTime = 0;

    this.phase = null;
    this.pattern = null;
    this.patternCooldown = 0;

    this.targets = [];
    this.hazards = [];

    this._game = null;
    this._heart = null;
    this._eye = null;

    this._patternSerial = 0;
    this._hitSerial = 0;
    this._phaseSerial = 0;

    this._collapseSchedule = [];
    this._collapseIndex = 0;

    this._openRequested = false;
    this._emergenceEmitted = false;
    this._finalBurst = false;
    this._victoryEmitted = false;

    this._permanentExposure = false;

    this._targetHistory.clear();

    this.lastHit = null;

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = key === 'defeated'
        ? false
        : 0;
    }

    return this;
  }
}

export const BOSS_PATTERN_LIBRARY = PATTERN_LIBRARY;