import {
  clamp,
  hash32,
  wrap
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  HERO,
  RENDER,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  ZONE_IDS
} from '../data/zones.js';

import {
  TEMPO,
  PPQ,
  BEATS_PER_BAR,
  DIRECTOR_SCORE,
  getScoreBar
} from '../data/score.js';

import {
  Input,
  KEY_BINDINGS,
  createCommand,
  copyCommand,
  clearCommand
} from '../core/input.js';

import {
  GameClock,
  createFrameStats,
  updateFrameStats,
  secondsToTicks,
  ticksToSeconds
} from '../core/time.js';

import {
  createGame
} from '../sim/game.js';

import {
  ExpertPilot
} from '../director/pilot.js';

import {
  TrailerDirector,
  SCENES,
  DIRECTOR_DURATION,
  DIRECTOR_TICKS,
  sceneAt,
  sceneAtTick,
  sampleIntent,
  sampleShot,
  directorTime
} from '../director/timeline.js';

import {
  Camera,
  computeComposition,
  fitWorldBounds,
  getCameraTransform,
  getParallaxTransform,
  projectWorldPoint
} from '../director/camera.js';

import {
  beatToSeconds,
  secondsToBeat,
  musicPosition
} from '../audio/music.js';

import {
  getScreenLayout,
  getTitleLayout,
  getHudLayout,
  getControlLayout,
  getCaptionLayout
} from '../ui/screens.js';

import {
  measureLettering,
  fitLettering,
  wrapLettering
} from '../ui/lettering.js';

const STEP = CLOCK.dt;

const DEFAULT_VIEWPORTS = Object.freeze([
  Object.freeze({
    width: 1440,
    height: 1080,
    dpr: 1
  }),

  Object.freeze({
    width: 1920,
    height: 1080,
    dpr: 1
  }),

  Object.freeze({
    width: 3440,
    height: 1440,
    dpr: 1
  }),

  Object.freeze({
    width: 1024,
    height: 1024,
    dpr: 1.5
  }),

  Object.freeze({
    width: 768,
    height: 1024,
    dpr: 2
  }),

  Object.freeze({
    width: 430,
    height: 932,
    dpr: 3
  }),

  Object.freeze({
    width: 320,
    height: 720,
    dpr: 2
  }),

  Object.freeze({
    width: 2560,
    height: 720,
    dpr: 1
  })
]);

const EVENT_NAMES = new Map();

for (const [key, value] of Object.entries(EVENT_TYPES)) {
  EVENT_NAMES.set(value, key);
}

const EXPECTED_SCENES = Object.freeze([
  ['title', 0, 6, ZONE_IDS.PLAINS],
  ['plains', 6, 11, ZONE_IDS.PLAINS],
  ['lattice', 11, 16, ZONE_IDS.PLAINS],
  ['flare', 16, 20, ZONE_IDS.PLAINS],

  ['junction', 20, 25, ZONE_IDS.CITY],
  ['spires', 25, 30, ZONE_IDS.CITY],
  ['collapse', 30, 34, ZONE_IDS.CITY],

  ['stair', 34, 38, ZONE_IDS.TOWER],
  ['pendulums', 38, 42, ZONE_IDS.TOWER],
  ['cascade', 42, 46, ZONE_IDS.TOWER],

  ['observatory', 46, 49, ZONE_IDS.ARENA],
  ['regent', 49, 53, ZONE_IDS.ARENA],
  ['heart', 53, 57.5, ZONE_IDS.ARENA],
  ['victory', 57.5, 60, ZONE_IDS.ARENA]
]);

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function nowMs() {
  return typeof performance !== 'undefined'
    ? performance.now()
    : Date.now();
}

function round(value, factor = 1000) {
  return Math.round(
    finite(value) * factor
  ) / factor;
}

function approx(a, b, tolerance = 1e-7) {
  return Math.abs(a - b) <= tolerance;
}

function list(value) {
  if (!value) return [];

  if (Array.isArray(value)) return value;

  if (
    value instanceof Map ||
    value instanceof Set
  ) return Array.from(value.values());

  if (typeof value === 'object') {
    return Object.values(value);
  }

  return [];
}

function eventName(event) {
  const value = event?.type ??
    event?.kind ??
    event?.eventType ??
    event;

  return String(
    EVENT_NAMES.get(value) ?? value ?? ''
  )
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toUpperCase();
}

function entityHealth(entity) {
  return finite(
    entity?.health ??
    entity?.hp ??
    entity?.energy,
    0
  );
}

function scoreOf(game) {
  if (Number.isFinite(game.score)) {
    return game.score;
  }

  return finite(
    game.score?.total ??
    game.score?.value ??
    game.progress?.score
  );
}

function integerHash(text) {
  let hash = 0x811c9dc5;

  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);

    hash = Math.imul(
      hash,
      0x01000193
    );
  }

  return hash >>> 0;
}

function hex(value) {
  return (value >>> 0)
    .toString(16)
    .padStart(8, '0');
}

function normalizedEntity(entity) {
  return {
    id: entity.id ?? null,

    type: entity.enemyType ??
      entity.projectileType ??
      entity.hazardType ??
      entity.archetypeId ??
      entity.type ??
      null,

    state: entity.state ?? null,

    x: round(entity.x),
    y: round(entity.y),

    vx: round(entity.vx),
    vy: round(entity.vy),

    hp: round(entityHealth(entity)),

    age: round(entity.age),

    facing: entity.facing ?? null,

    active: entity.active !== false,

    grounded: Boolean(entity.grounded),

    dead: Boolean(entity.dead),

    supportId: entity.supportId ?? null
  };
}

function normalizedEntities(source) {
  return list(source)
    .filter(entity =>
      entity &&
      entity.active !== false &&
      !entity.pendingRemoval
    )
    .map(normalizedEntity)
    .sort((a, b) => {
      const first = String(a.id);
      const second = String(b.id);

      return first < second
        ? -1
        : first > second
          ? 1
          : a.x - b.x;
    });
}

export function assertCondition(condition, message) {
  if (!condition) {
    const error = new Error(
      message ?? 'Validation assertion failed'
    );

    error.name = 'ValidationError';

    throw error;
  }

  return true;
}

function checkFinite(value, label) {
  assertCondition(
    Number.isFinite(value),
    `${label} is not finite: ${String(value)}`
  );
}

function checkRect(box, viewport, label, tolerance = 0.01) {
  assertCondition(
    box && typeof box === 'object',
    `${label} is missing`
  );

  for (const key of [
    'x',
    'y',
    'width',
    'height'
  ]) {
    checkFinite(
      box[key],
      `${label}.${key}`
    );
  }

  assertCondition(
    box.width >= 0 &&
    box.height >= 0,

    `${label} has negative dimensions`
  );

  assertCondition(
    box.x >= -tolerance &&
    box.y >= -tolerance &&
    box.x + box.width <= viewport.width + tolerance &&
    box.y + box.height <= viewport.height + tolerance,

    `${label} exceeds ${viewport.width}×${viewport.height}`
  );
}

function createRig(seed = GAME.seed, options = {}) {
  const viewport = options.viewport ??
    DEFAULT_VIEWPORTS[0];

  const game = createGame({
    seed,

    mode: GAME.modes.DIRECTOR,

    validation: true,

    audio: false
  });

  if (!game.hero || !game.terrain) {
    game.initialize();
  }

  const camera = new Camera(viewport);

  game.camera = camera;

  const pilot = new ExpertPilot(
    hash32(seed ^ 0xd1ec70)
  );

  const director = new TrailerDirector(
    game,
    pilot
  );

  director.start(0);

  camera.cutTo(
    director.getShot(0),
    game
  );

  return {
    game,

    camera,
    pilot,
    director,

    seed,

    tick: 0,

    events: [],

    viewport
  };
}

function advanceRig(rig, onEvent = null) {
  const {
    game,
    director,
    camera
  } = rig;

  const tick = rig.tick;

  director.beforeStep(
    game,
    tick
  );

  const command = director.getCommand(
    game,
    STEP
  );

  assertCondition(
    command && typeof command === 'object',
    `Pilot produced no command at tick ${tick}`
  );

  game.step(command, STEP);

  director.afterStep(
    game,
    tick
  );

  camera.update(
    game,
    director.getShot(0),
    STEP
  );

  game.flushEvents(event => {
    if (onEvent) {
      onEvent(event, rig);
    }
  });

  rig.tick++;

  return command;
}

export function captureSimulationDigest(game) {
  const boss = game.bossController?.entity ??
    game.boss?.entity ??
    game.bossEntity;

  const hero = game.hero;

  const state = {
    seed: game.seed,

    tick: game.tick,

    time: round(game.time, 100000),

    zone: game.zoneId,

    mode: game.mode,

    score: scoreOf(game),

    lives: game.lives ?? null,

    chain: finite(
      game.chain ??
      game.combo
    ),

    victory: Boolean(game.victory),
    defeat: Boolean(game.defeat),

    hero: hero
      ? {
        ...normalizedEntity(hero),

        crouching: Boolean(
          hero.crouching ??
          hero.crouch
        ),

        aimAngle: round(
          hero.aimAngle,
          100000
        ),

        platformId: hero.platformId ?? null,

        animation: hero.animationState ??
          hero.animation?.state ??
          null,

        coverPose: Boolean(hero.coverPose),

        victory: Boolean(hero.victory)
      }
      : null,

    enemies: normalizedEntities(
      game.activeEnemies
    ),

    projectiles: normalizedEntities(
      game.projectiles
    ),

    hazards: normalizedEntities(
      game.hazards
    ),

    pickups: normalizedEntities(
      game.pickups
    ),

    boss: boss
      ? {
        ...normalizedEntity(boss),

        phase: boss.phaseIndex ??
          boss.phase ??
          null,

        exposed: Boolean(
          boss.heartExposed ??
          boss.coreExposed
        ),

        emergence: round(
          boss.emergenceProgress ??
          boss.riseProgress,
          100000
        ),

        dying: Boolean(boss.dying),

        defeated: Boolean(boss.defeated),

        components: list(boss.components)
          .filter(Boolean)
          .map(component => ({
            id: component.id,

            health: round(
              entityHealth(component)
            ),

            state: component.state,

            destroyed: Boolean(
              component.destroyed
            )
          }))
      }
      : null
  };

  const encoded = JSON.stringify(state);

  return {
    hash: hex(integerHash(encoded)),

    tick: state.tick,

    zone: state.zone,

    score: state.score,

    state
  };
}

export function validateSceneBoundaries() {
  assertCondition(
    CLOCK.hz === 120,
    `Simulation frequency is ${CLOCK.hz}, expected 120`
  );

  assertCondition(
    DIRECTOR_DURATION === 60,
    'Director duration must be exactly 60 seconds'
  );

  assertCondition(
    DIRECTOR_TICKS === 7200,
    'Director must contain exactly 7200 simulation ticks'
  );

  assertCondition(
    SCENES.length === EXPECTED_SCENES.length,
    'Unexpected number of authored director scenes'
  );

  let previousEnd = 0;

  const boundaries = [];

  for (let i = 0; i < SCENES.length; i++) {
    const scene = SCENES[i];

    const [
      id,
      start,
      end,
      zoneId
    ] = EXPECTED_SCENES[i];

    assertCondition(
      scene.id === id,
      `Scene ${i} should be ${id}, got ${scene.id}`
    );

    assertCondition(
      scene.zoneId === zoneId,
      `Incorrect zone for ${id}`
    );

    assertCondition(
      scene.start === start &&
      scene.end === end,

      `Incorrect timing for ${id}`
    );

    assertCondition(
      scene.startTick === previousEnd,
      `Gap or overlap before ${id}`
    );

    assertCondition(
      scene.startTick === secondsToTicks(start),
      `Incorrect first tick for ${id}`
    );

    assertCondition(
      scene.endTick === secondsToTicks(end),
      `Incorrect last tick for ${id}`
    );

    assertCondition(
      scene.durationTicks ===
        scene.endTick - scene.startTick,

      `Incorrect duration for ${id}`
    );

    assertCondition(
      sceneAt(start).id === id,
      `sceneAt failed at ${start} seconds`
    );

    assertCondition(
      sceneAtTick(scene.startTick).id === id,

      `sceneAtTick failed at ${scene.startTick}`
    );

    assertCondition(
      sceneAtTick(scene.endTick - 1).id === id,
      `Last tick of ${id} belongs to another scene`
    );

    const midpoint = scene.duration * 0.5;

    const shot = sampleShot(
      scene,
      midpoint
    );

    const intent = sampleIntent(
      scene,
      midpoint
    );

    assertCondition(
      shot.sceneId === id &&
      intent.sceneId === id,

      `Shot or pilot intent disagrees with ${id}`
    );

    assertCondition(
      typeof shot.caption === 'string' &&
      shot.caption.length > 0,

      `Missing caption for ${id}`
    );

    assertCondition(
      shot.heroHeight > 0 &&
      shot.heroHeight < 1,

      `Invalid hero height in ${id}`
    );

    assertCondition(
      shot.zoom > 0,
      `Invalid zoom in ${id}`
    );

    assertCondition(
      shot.horizonRatio > 0 &&
      shot.horizonRatio < 1,

      `Invalid horizon in ${id}`
    );

    let previousMarker = -Infinity;

    for (const marker of scene.markers) {
      assertCondition(
        marker.at >= 0 &&
        marker.at < scene.duration,

        `Marker outside ${id}`
      );

      assertCondition(
        marker.at >= previousMarker,
        `Unsorted markers in ${id}`
      );

      previousMarker = marker.at;
    }

    boundaries.push({
      id,

      startTick: scene.startTick,
      endTick: scene.endTick,

      caption: scene.caption,

      zoneId
    });

    previousEnd = scene.endTick;
  }

  assertCondition(
    previousEnd === DIRECTOR_TICKS,
    'The final scene does not end on the loop boundary'
  );

  assertCondition(
    sceneAt(60).id === 'title' &&
    sceneAtTick(7200).id === 'title',

    'Director does not wrap to its title'
  );

  assertCondition(
    sceneAtTick(-1).id === 'victory',
    'Negative tick wrapping is inconsistent'
  );

  assertCondition(
    approx(directorTime(61000, 1000), 0),
    'Director epoch wrapping is incorrect'
  );

  assertCondition(
    approx(ticksToSeconds(7200), 60),
    'Simulation tick conversion is incorrect'
  );

  return {
    passed: true,

    duration: DIRECTOR_DURATION,

    ticks: DIRECTOR_TICKS,

    boundaries
  };
}

function createLoopMetrics(seed) {
  return {
    seed,

    scenes: [],

    visitedZones: [],

    cuts: 0,

    ticks: 0,

    commands: 0,

    runningTicks: 0,

    jumpCommands: 0,
    fireCommands: 0,

    crouchTicks: 0,

    airborneTicks: 0,
    groundedTicks: 0,

    platformTicks: 0,
    longestPlatformRide: 0,

    towerLandings: 0,

    towerStartY: null,
    towerHighestY: Infinity,

    maximumTowerAscent: 0,

    peakEnemies: 0,
    peakProjectiles: 0,

    enemyTypes: [],

    enemyDestructions: 0,
    explosions: 0,

    towerCollapses: 0,
    towerCascades: 0,

    heroHits: 0,
    heroDeaths: 0,

    minimumHealth: Infinity,

    bossSpawnTick: null,
    bossFirstDamageTick: null,
    bossCollapseTick: null,

    bossInitialHealth: null,
    bossMinimumHealth: Infinity,

    bossDamage: 0,

    bossAttackEvents: 0,

    bossComponentsBroken: 0,

    victoryTick: null,

    defeatTick: null,

    coverPoseTicks: 0,

    heroOutsideFrames: 0,

    events: {},

    sceneMetrics: {},

    checkpoints: [],

    score: 0,

    digest: '',

    looped: false
  };
}

function recordEvent(metrics, event, rig) {
  const key = eventName(event);

  if (!key) return;

  metrics.events[key] = (
    metrics.events[key] ?? 0
  ) + 1;

  switch (key) {
    case 'DIRECTOR_CUT':
      metrics.cuts++;
      break;

    case 'ENEMY_DESTROYED':
    case 'MACHINE_DESTROYED':
    case 'ENEMY_DEATH':
      metrics.enemyDestructions++;
      break;

    case 'EXPLOSION':
    case 'DOME_BURST':
    case 'DETONATION':
    case 'GROUND_EXPLOSION':
      metrics.explosions++;
      break;

    case 'TOWER_COLLAPSE':
    case 'STRUCTURE_COLLAPSE':
    case 'COLLAPSE_START':
      metrics.towerCollapses++;
      break;

    case 'TOWER_CASCADE':
    case 'CASCADE_START':
      metrics.towerCascades++;
      break;

    case 'HERO_HIT':
      metrics.heroHits++;
      break;

    case 'HERO_DEATH':
    case 'LIFE_LOST':
      metrics.heroDeaths++;
      break;

    case 'BOSS_COMPONENT_BREAK':
    case 'BOSS_ARMOR_BREAK':
      metrics.bossComponentsBroken++;
      break;

    case 'BOSS_DAMAGE':
    case 'BOSS_HIT':
    case 'BOSS_COMPONENT_HIT':
    case 'BOSS_HEART_HIT':
      if (metrics.bossFirstDamageTick === null) {
        metrics.bossFirstDamageTick = rig.tick;
      }

      break;

    case 'BOSS_BEAM':
    case 'BOSS_BEAM_FIRE':
    case 'BOSS_SWEEP':
    case 'BOSS_PATTERN':
    case 'BOSS_PATTERN_START':
    case 'BOSS_TELEGRAPH':
      metrics.bossAttackEvents++;
      break;

    case 'BOSS_BREAKDOWN':
    case 'BOSS_COLLAPSE':
    case 'BOSS_DEFEATED':
      if (metrics.bossCollapseTick === null) {
        metrics.bossCollapseTick = rig.tick;
      }

      break;

    case 'VICTORY':
      if (metrics.victoryTick === null) {
        metrics.victoryTick = rig.tick;
      }

      break;

    case 'DEFEAT':
      if (metrics.defeatTick === null) {
        metrics.defeatTick = rig.tick;
      }

      break;
  }
}

function runLoop(seed, options = {}) {
  const rig = createRig(
    seed,
    options
  );

  const {
    game,
    director,
    camera
  } = rig;

  const metrics = createLoopMetrics(seed);

  const zones = new Set();
  const enemyTypes = new Set();

  let rideTicks = 0;
  let lastScene = null;

  let previousGrounded = false;

  let cumulativeHash = 0x811c9dc5;

  let previousBossHealth = null;

  const startTime = nowMs();

  const sampleInterval = Math.max(
    1,
    Math.floor(options.sampleInterval ?? 60)
  );

  const stopTick = clamp(
    Math.floor(
      options.stopTick ?? DIRECTOR_TICKS
    ),
    1,
    DIRECTOR_TICKS
  );

  for (let tick = 0; tick < stopTick; tick++) {
    const expected = sceneAtTick(tick);

    assertCondition(
      director.tick === tick,

      `Director clock diverged at tick ${tick}: ${director.tick}`
    );

    assertCondition(
      director.scene.id === expected.id,

      `Expected ${expected.id}, got ${director.scene.id} at tick ${tick}`
    );

    const scene = director.scene;

    if (scene.id !== lastScene) {
      metrics.scenes.push(scene.id);

      lastScene = scene.id;

      previousGrounded = Boolean(
        game.hero.grounded
      );

      metrics.sceneMetrics[scene.id] = {
        id: scene.id,

        startTick: tick,

        startX: finite(game.hero.x),
        startY: finite(game.hero.y),

        endX: finite(game.hero.x),
        endY: finite(game.hero.y),

        minimumY: finite(game.hero.y),

        maximumX: finite(game.hero.x),

        airborneTicks: 0,
        platformTicks: 0,
        crouchTicks: 0,
        fireTicks: 0,

        ticks: 0
      };
    }

    const sceneMetrics = metrics.sceneMetrics[scene.id];

    const oldHero = game.hero;

    const command = advanceRig(
      rig,
      (event, currentRig) =>
        recordEvent(
          metrics,
          event,
          currentRig
        )
    );

    metrics.commands++;

    metrics.ticks++;

    const crossedBoundary = director.scene.id !==
      scene.id;

    const hero = crossedBoundary &&
      scene.load &&
      oldHero !== game.hero
      ? oldHero
      : game.hero;

    assertCondition(
      hero != null,
      `Hero disappeared at tick ${tick}`
    );

    checkFinite(hero.x, `hero.x at tick ${tick}`);
    checkFinite(hero.y, `hero.y at tick ${tick}`);

    checkFinite(camera.x, `camera.x at tick ${tick}`);
    checkFinite(camera.y, `camera.y at tick ${tick}`);

    checkFinite(
      camera.scale,
      `camera.scale at tick ${tick}`
    );

    assertCondition(
      camera.scale > 0,

      `Non-positive camera scale at tick ${tick}`
    );

    zones.add(scene.zoneId);

    sceneMetrics.ticks++;

    if (!crossedBoundary) {
      sceneMetrics.endX = hero.x;
      sceneMetrics.endY = hero.y;

      sceneMetrics.minimumY = Math.min(
        sceneMetrics.minimumY,
        hero.y
      );

      sceneMetrics.maximumX = Math.max(
        sceneMetrics.maximumX,
        hero.x
      );
    }

    const moveX = finite(
      command.moveX ??
      command.horizontal ??
      command.axisX ??
      command.x,

      Number(Boolean(command.right)) -
        Number(Boolean(command.left))
    );

    if (Math.abs(moveX) > 0.01) {
      metrics.runningTicks++;
    }

    if (
      command.jumpPressed ||
      command.jumpStart ||
      command.jump
    ) {
      metrics.jumpCommands++;
    }

    const firing = command.fire ||
      command.fireHeld ||
      command.shoot ||
      command.shooting;

    if (firing) {
      metrics.fireCommands++;

      sceneMetrics.fireTicks++;
    }

    const crouching = Boolean(
      hero.crouching ??
      hero.isCrouching ??
      command.crouch ??
      command.down
    );

    if (crouching) {
      metrics.crouchTicks++;
      sceneMetrics.crouchTicks++;
    }

    if (hero.grounded) {
      metrics.groundedTicks++;
    } else {
      metrics.airborneTicks++;

      sceneMetrics.airborneTicks++;
    }

    const riding = Boolean(
      hero.grounded &&
      (
        hero.platformId != null ||
        (
          hero.supportId != null &&
          game._movingById?.has?.(
            hero.supportId
          )
        ) ||
        list(
          game.setpieces?.getMovingSurfaces?.()
        ).some(surface =>
          hero.supportId != null &&
          (
            surface.id === hero.supportId ||
            surface.surface?.id === hero.supportId
          )
        )
      )
    );

    if (riding) {
      rideTicks++;

      metrics.platformTicks++;

      sceneMetrics.platformTicks++;

      metrics.longestPlatformRide = Math.max(
        metrics.longestPlatformRide,
        rideTicks
      );
    } else {
      rideTicks = 0;
    }

    if (
      scene.zoneId === ZONE_IDS.TOWER &&
      !crossedBoundary
    ) {
      if (metrics.towerStartY === null) {
        metrics.towerStartY = hero.y;
      }

      metrics.towerHighestY = Math.min(
        metrics.towerHighestY,
        hero.y
      );

      metrics.maximumTowerAscent = Math.max(
        metrics.maximumTowerAscent,

        metrics.towerStartY -
          metrics.towerHighestY
      );

      if (
        hero.grounded &&
        !previousGrounded
      ) {
        metrics.towerLandings++;
      }
    }

    previousGrounded = Boolean(hero.grounded);

    const health = entityHealth(hero);

    if (
      Number.isFinite(hero.health) ||
      Number.isFinite(hero.hp)
    ) {
      metrics.minimumHealth = Math.min(
        metrics.minimumHealth,
        health
      );
    }

    if (hero.coverPose) {
      metrics.coverPoseTicks++;
    }

    if (
      game.defeat &&
      metrics.defeatTick === null
    ) {
      metrics.defeatTick = tick;
    }

    if (
      game.victory &&
      metrics.victoryTick === null
    ) {
      metrics.victoryTick = tick;
    }

    const activeEnemies = list(
      game.activeEnemies
    );

    for (const enemy of activeEnemies) {
      const type = enemy.enemyType ??
        enemy.archetypeId ??
        enemy.kind ??
        enemy.type;

      if (type) enemyTypes.add(type);

      checkFinite(
        enemy.x,
        `enemy ${enemy.id} x at tick ${tick}`
      );

      checkFinite(
        enemy.y,
        `enemy ${enemy.id} y at tick ${tick}`
      );
    }

    metrics.peakEnemies = Math.max(
      metrics.peakEnemies,
      activeEnemies.length
    );

    metrics.peakProjectiles = Math.max(
      metrics.peakProjectiles,
      list(game.projectiles).length
    );

    const boss = game.bossController?.entity ??
      game.boss?.entity;

    if (
      boss &&
      scene.zoneId === ZONE_IDS.ARENA
    ) {
      const hp = entityHealth(boss);

      if (metrics.bossSpawnTick === null) {
        metrics.bossSpawnTick = tick;

        metrics.bossInitialHealth = Math.max(
          hp,

          finite(
            boss.maxHealth ??
            boss.maxHp,
            hp
          )
        );
      }

      metrics.bossMinimumHealth = Math.min(
        metrics.bossMinimumHealth,
        hp
      );

      if (
        previousBossHealth !== null &&
        hp < previousBossHealth
      ) {
        metrics.bossDamage += previousBossHealth - hp;

        if (metrics.bossFirstDamageTick === null) {
          metrics.bossFirstDamageTick = tick;
        }
      }

      previousBossHealth = hp;

      if (
        (
          boss.dying ||
          boss.defeated ||
          boss.state === 'collapsing'
        ) &&
        metrics.bossCollapseTick === null
      ) {
        metrics.bossCollapseTick = tick;
      }
    }

    if (
      !crossedBoundary &&
      !hero.dead
    ) {
      const projected = camera.worldToScreen(
        hero.x,
        hero.y
      );

      const v = camera.viewport;

      const height = finite(
        hero.visualHeight ??
        HERO.visualHeight ??
        HERO.height,
        198
      ) * camera.scale;

      if (
        projected.x < -1 ||
        projected.x > v.width + 1 ||
        projected.y < height * 0.71 ||
        projected.y > v.height + 1
      ) {
        metrics.heroOutsideFrames++;
      }
    }

    metrics.score = Math.max(
      metrics.score,
      scoreOf(game)
    );

    if (
      tick % sampleInterval === 0 ||
      crossedBoundary ||
      tick === stopTick - 1
    ) {
      const digest = captureSimulationDigest(
        game
      );

      cumulativeHash = hash32(
        cumulativeHash ^
        parseInt(digest.hash, 16) ^
        tick
      );

      metrics.checkpoints.push({
        tick,

        scene: scene.id,

        hash: digest.hash,

        x: round(hero.x),
        y: round(hero.y),

        score: scoreOf(game)
      });
    }

    if (options.onTick) {
      options.onTick({
        rig,
        game,

        director,
        camera,

        scene,

        tick,

        command,

        metrics
      });
    }
  }

  metrics.visitedZones = Array.from(zones);

  metrics.enemyTypes = Array.from(
    enemyTypes
  ).sort();

  metrics.digest = hex(cumulativeHash);

  metrics.simulationMs = round(
    nowMs() - startTime
  );

  metrics.looped =
    director.loop === 1 &&
    director.tick === 0 &&
    director.scene.id === 'title';

  if (!Number.isFinite(metrics.minimumHealth)) {
    metrics.minimumHealth = null;
  }

  if (!Number.isFinite(metrics.towerHighestY)) {
    metrics.towerHighestY = null;
  }

  if (!Number.isFinite(metrics.bossMinimumHealth)) {
    metrics.bossMinimumHealth = null;
  }

  return metrics;
}

function checkLoopMetrics(metrics) {
  assertCondition(
    metrics.ticks === DIRECTOR_TICKS,
    `Expected 7200 ticks, simulated ${metrics.ticks}`
  );

  assertCondition(
    metrics.commands === DIRECTOR_TICKS,
    'Some ticks were not driven by the command interface'
  );

  assertCondition(
    metrics.scenes.length === SCENES.length,
    'The pilot did not visit every director scene'
  );

  assertCondition(
    metrics.visitedZones.length === 4,
    'Not all three zones and the final arena were visited'
  );

  assertCondition(
    metrics.looped,
    'Director did not restart the title after 60 seconds'
  );

  assertCondition(
    metrics.defeatTick === null,
    `Autopilot entered defeat at tick ${metrics.defeatTick}`
  );

  assertCondition(
    metrics.heroDeaths === 0,
    `Autopilot lost ${metrics.heroDeaths} suits`
  );

  assertCondition(
    metrics.heroOutsideFrames === 0,
    `Hero left the camera on ${metrics.heroOutsideFrames} ticks`
  );

  assertCondition(
    metrics.peakEnemies > 0,
    'No mechanical opponents appeared'
  );

  assertCondition(
    metrics.peakProjectiles > 0,
    'No projectiles were simulated'
  );

  assertCondition(
    metrics.enemyDestructions > 0,
    'No opponent destruction events were recorded'
  );

  assertCondition(
    metrics.explosions > 0,
    'No explosion events were recorded'
  );

  assertCondition(
    metrics.victoryTick !== null,
    'The director did not achieve a real victory'
  );

  return true;
}

function checkTraversal(metrics) {
  const scenes = metrics.sceneMetrics;

  assertCondition(
    metrics.runningTicks > CLOCK.hz * 3,
    'The autopilot did not sustain forward movement'
  );

  assertCondition(
    metrics.fireCommands > CLOCK.hz,
    'The autopilot rarely used the firing command'
  );

  assertCondition(
    metrics.airborneTicks > CLOCK.hz * 0.5,
    'No substantial jumping was observed'
  );

  assertCondition(
    scenes.plains?.maximumX >
      scenes.plains?.startX + 117,

    'Vern failed to advance across the grid plains'
  );

  assertCondition(
    (
      finite(scenes.lattice?.airborneTicks) +
      finite(scenes.flare?.airborneTicks)
    ) > CLOCK.hz * 0.31,

    'The plains eruption sequence contains no clear jump'
  );

  assertCondition(
    finite(scenes.junction?.crouchTicks) >
      CLOCK.hz * 0.13,

    'Vern did not crouch beneath the city sentries'
  );

  assertCondition(
    finite(scenes.spires?.platformTicks) >
      CLOCK.hz * 0.49,

    'Vern did not ride a moving city platform'
  );

  assertCondition(
    metrics.longestPlatformRide >
      CLOCK.hz * 0.39,

    'Moving-platform contact was unstable'
  );

  assertCondition(
    metrics.maximumTowerAscent > 71,
    'The tower ascent gained insufficient elevation'
  );

  assertCondition(
    metrics.towerLandings >= 2,
    'The stepped tower did not produce multiple landings'
  );

  const towerActivity =
    metrics.towerCollapses +
    metrics.towerCascades +
    finite(metrics.events.TOWER_SECTION_BREAK) +
    finite(metrics.events.STRUCTURE_BREAK);

  assertCondition(
    towerActivity > 0,
    'No collapsing or cascading architecture was observed'
  );

  return true;
}

function checkBoss(metrics) {
  assertCondition(
    metrics.bossSpawnTick !== null,
    'The Kiln Regent did not appear'
  );

  assertCondition(
    metrics.bossSpawnTick >=
      secondsToTicks(46) - 1,

    'The boss appeared before the observatory scene'
  );

  assertCondition(
    metrics.bossSpawnTick <
      secondsToTicks(49),

    'The boss failed to emerge during its opening scene'
  );

  assertCondition(
    metrics.bossDamage > 0 ||
    metrics.bossFirstDamageTick !== null ||
    metrics.bossComponentsBroken > 0,

    'No combat damage was applied to the boss'
  );

  assertCondition(
    metrics.bossCollapseTick !== null,
    'The boss did not enter its breakdown sequence'
  );

  assertCondition(
    metrics.bossCollapseTick >=
      metrics.bossSpawnTick,

    'The boss collapsed before it appeared'
  );

  assertCondition(
    metrics.victoryTick !== null,
    'Boss combat did not result in victory'
  );

  assertCondition(
    metrics.victoryTick >=
      secondsToTicks(49),

    'Victory was awarded before the boss fight'
  );

  assertCondition(
    metrics.victoryTick <
      DIRECTOR_TICKS - 12,

    'Victory was too late to display a victory screen'
  );

  assertCondition(
    metrics.bossCollapseTick <=
      metrics.victoryTick,

    'Victory was awarded before the breakdown began'
  );

  return true;
}

export function validateDirectorLoop(seed = GAME.seed) {
  const metrics = runLoop(seed);

  checkLoopMetrics(metrics);

  return {
    passed: true,

    ...metrics
  };
}

export function validatePilotTraversal(seed = GAME.seed) {
  const metrics = runLoop(seed, {
    stopTick: secondsToTicks(46)
  });

  checkTraversal(metrics);

  return {
    passed: true,

    seed,

    runningTicks: metrics.runningTicks,

    airborneTicks: metrics.airborneTicks,

    crouchTicks: metrics.crouchTicks,

    platformTicks: metrics.platformTicks,

    longestPlatformRide: metrics.longestPlatformRide,

    towerLandings: metrics.towerLandings,

    maximumTowerAscent: round(
      metrics.maximumTowerAscent
    ),

    sceneMetrics: metrics.sceneMetrics
  };
}

export function validateBossEncounter(seed = GAME.seed) {
  const metrics = runLoop(seed);

  checkBoss(metrics);

  return {
    passed: true,

    seed,

    spawnTick: metrics.bossSpawnTick,

    firstDamageTick: metrics.bossFirstDamageTick,

    collapseTick: metrics.bossCollapseTick,

    victoryTick: metrics.victoryTick,

    damage: metrics.bossDamage,

    brokenComponents: metrics.bossComponentsBroken,

    attackEvents: metrics.bossAttackEvents,

    minimumHealth: metrics.bossMinimumHealth
  };
}

function compareLoops(first, second) {
  assertCondition(
    first.checkpoints.length === second.checkpoints.length,
    'Deterministic runs produced different checkpoint counts'
  );

  for (let i = 0; i < first.checkpoints.length; i++) {
    const a = first.checkpoints[i];
    const b = second.checkpoints[i];

    assertCondition(
      a.tick === b.tick &&
      a.hash === b.hash,

      `Simulation diverged at tick ${a.tick}: ${a.hash} / ${b.hash}`
    );
  }

  assertCondition(
    first.digest === second.digest,
    'Deterministic simulation hashes disagree'
  );

  assertCondition(
    first.victoryTick === second.victoryTick,

    'Victory timing differs between identical seeded runs'
  );

  assertCondition(
    first.score === second.score,
    'Identical runs produced different scores'
  );

  return {
    passed: true,

    seed: first.seed,

    digest: first.digest,

    samples: first.checkpoints.length,

    ticks: first.ticks,

    score: first.score,

    victoryTick: first.victoryTick
  };
}

export function validateDeterminism(seed = GAME.seed) {
  const first = runLoop(seed);
  const second = runLoop(seed);

  return compareLoops(
    first,
    second
  );
}

export function validateViewportLayouts(
  viewports = DEFAULT_VIEWPORTS
) {
  const results = [];

  for (const viewport of viewports) {
    const width = viewport.width;
    const height = viewport.height;

    assertCondition(
      width > 0 && height > 0,
      'Viewport dimensions must be positive'
    );

    const title = getTitleLayout(viewport);

    const hud = getHudLayout(viewport);

    const controls = getControlLayout(viewport);

    const caption = getCaptionLayout(
      viewport,
      'AGAINST THE EVENING CURRENT'
    );

    const layout = getScreenLayout(
      viewport,
      'action'
    );

    checkRect(
      title.title,
      viewport,
      'title mark'
    );

    checkRect(
      title.subtitle,
      viewport,
      'title subtitle'
    );

    checkRect(
      title.signature,
      viewport,
      'hero signature'
    );

    checkRect(
      controls,
      viewport,
      'controls'
    );

    checkRect(
      hud.energy,
      viewport,
      'energy HUD'
    );

    checkRect(
      hud.score,
      viewport,
      'score HUD'
    );

    checkRect(
      hud.boss,
      viewport,
      'boss HUD'
    );

    checkRect(
      caption,
      viewport,
      'caption'
    );

    checkRect(
      layout.safeRect,
      viewport,
      'safe rectangle'
    );

    for (const group of controls.groups) {
      checkRect(
        group,
        viewport,
        `control ${group.label}`
      );
    }

    assertCondition(
      controls.groups.length === 5,
      'Title screen does not show all controls'
    );

    assertCondition(
      title.title.bottom < controls.top,
      'Title lettering overlaps the control strip'
    );

    assertCondition(
      caption.textSize > 0,
      'Caption cannot fit viewport'
    );

    const text = measureLettering(
      'CINDER MERIDIAN',
      100,
      {
        style: 'display'
      }
    );

    assertCondition(
      text.width > 0 &&
      text.height === 100,

      'Display alphabet metrics are invalid'
    );

    const fit = fitLettering(
      'CINDER MERIDIAN',
      title.title,
      {
        style: 'display'
      }
    );

    assertCondition(
      fit.width <= title.title.width + 0.01 &&
      fit.height <= title.title.height + 0.01,

      'Display lettering cannot fit the title rectangle'
    );

    const wrapped = wrapLettering(
      'MUNICIPAL PRESSURE ENGINEER',
      width * 0.57,
      Math.min(21, width * 0.039),
      {
        style: 'tech'
      }
    );

    assertCondition(
      wrapped.length > 0,
      'Technical lettering wrapping failed'
    );

    const fakeGame = {
      hero: {
        x: 1000,

        y: 0,

        vx: 0,
        vy: 0,

        grounded: true,

        groundY: 0,

        facing: 1,

        visualHeight: HERO.visualHeight ??
          HERO.height ??
          198
      },

      zoneId: ZONE_IDS.PLAINS,

      zone: {
        startX: 0,
        groundY: 0
      },

      mode: GAME.modes.DIRECTOR,

      directorActive: true,

      activeEnemies: [],

      paused: false
    };

    const camera = new Camera(
      viewport
    );

    const modes = [];

    for (const mode of [
      'title',
      'action',
      'platform',
      'tower',
      'boss',
      'victory'
    ]) {
      const composition = computeComposition(
        viewport,
        mode
      );

      checkRect(
        composition.safeRect,
        viewport,
        `${mode} composition`
      );

      fakeGame.zoneId = mode === 'boss'
        ? ZONE_IDS.ARENA
        : mode === 'tower'
          ? ZONE_IDS.TOWER
          : ZONE_IDS.PLAINS;

      fakeGame.mode = mode === 'title'
        ? GAME.modes.TITLE
        : GAME.modes.DIRECTOR;

      fakeGame.victory = mode === 'victory';

      fakeGame.boss = mode === 'boss'
        ? {
          entity: {
            x: 1391,
            y: 0,

            floorY: 0,

            width: 447,
            height: 427,

            emergenceProgress: 1,

            state: 'active'
          }
        }
        : null;

      const shot = {
        mode,

        title: mode === 'title',

        heroHeight: composition.heroHeight,

        anchorX: composition.anchorX,
        anchorY: composition.anchorY,

        horizon: composition.horizon,

        lookAhead: composition.lookAhead,

        zoom: 1
      };

      camera.cutTo(
        shot,
        fakeGame
      );

      camera.update(
        fakeGame,
        shot,
        STEP
      );

      const sample = camera.sample(0.5);

      const hero = sample.worldToScreen(
        fakeGame.hero.x,
        fakeGame.hero.y
      );

      const projectedHeight =
        fakeGame.hero.visualHeight *
        sample.scale;

      assertCondition(
        sample.scale > 0 &&
        Number.isFinite(sample.scale),

        `${mode} camera scale is invalid`
      );

      assertCondition(
        hero.x > 0 &&
        hero.x < width &&
        hero.y > 0 &&
        hero.y < height,

        `${mode} hero is outside the viewport`
      );

      assertCondition(
        hero.y - projectedHeight >= -1,

        `${mode} hero's helmet is clipped`
      );

      const world = sample.screenToWorld(
        hero.x,
        hero.y
      );

      assertCondition(
        approx(world.x, fakeGame.hero.x, 0.0001) &&
        approx(world.y, fakeGame.hero.y, 0.0001),

        `${mode} camera projection is not invertible`
      );

      const transform = getCameraTransform(
        sample,
        viewport
      );

      assertCondition(
        approx(transform.a, transform.d),

        `${mode} camera stretches its artwork`
      );

      const parallax = getParallaxTransform(
        sample,
        0.43
      );

      checkFinite(
        parallax.e,
        `${mode} parallax translation`
      );

      const projected = projectWorldPoint(
        sample,
        fakeGame.hero
      );

      assertCondition(
        approx(projected.x, hero.x, 0.0001) &&
        approx(projected.y, hero.y, 0.0001),

        `${mode} projection helpers disagree`
      );

      const fitBounds = fitWorldBounds(
        {
          left: 0,
          right: 713,

          top: -433,
          bottom: 0
        },
        viewport,
        {
          padding: Math.min(
            width,
            height
          ) * 0.071
        }
      );

      assertCondition(
        fitBounds.scale > 0 &&
        Number.isFinite(fitBounds.scale),

        'World bounds cannot be fitted'
      );

      modes.push({
        mode,

        scale: round(sample.scale),

        heroHeightFraction: round(
          projectedHeight / height
        ),

        horizonFraction: round(
          sample.horizonY / height
        )
      });
    }

    results.push({
      width,
      height,

      dpr: viewport.dpr ?? 1,

      controlRows: controls.rowCount,

      modes
    });
  }

  return {
    passed: true,

    count: results.length,

    viewports: results
  };
}

class TestEventTarget {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }

    this.listeners.get(type).add(callback);
  }

  removeEventListener(type, callback) {
    this.listeners.get(type)?.delete(callback);
  }

  dispatchEvent(event) {
    const listeners = this.listeners.get(
      event.type
    );

    if (!listeners) return true;

    for (const listener of Array.from(listeners)) {
      listener.call(this, event);
    }

    return !event.defaultPrevented;
  }

  key(code, down, options = {}) {
    const event = {
      type: down ? 'keydown' : 'keyup',

      code,
      key: options.key ?? code,

      repeat: Boolean(options.repeat),

      altKey: false,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,

      target: this,

      timeStamp: nowMs(),

      defaultPrevented: false,

      preventDefault() {
        this.defaultPrevented = true;
      },

      stopPropagation() {}
    };

    this.dispatchEvent(event);

    return event;
  }
}

function commandAxis(command) {
  return finite(
    command.moveX ??
    command.axisX ??
    command.horizontal ??
    command.x,

    Number(Boolean(command.right)) -
      Number(Boolean(command.left))
  );
}

export function validateInputTransitions() {
  const bindings = {
    ArrowLeft: 'left',
    KeyA: 'left',

    ArrowRight: 'right',
    KeyD: 'right',

    ArrowUp: 'up',
    KeyW: 'up',

    ArrowDown: 'down',
    KeyS: 'down',

    KeyZ: 'jump',
    Space: 'jump',

    KeyX: 'fire',
    KeyJ: 'fire',

    Enter: 'pause'
  };

  for (const [code, action] of Object.entries(bindings)) {
    assertCondition(
      KEY_BINDINGS[code] === action,
      `Missing keyboard binding ${code} → ${action}`
    );
  }

  const target = new TestEventTarget();

  const input = new Input(target);

  let gestures = 0;

  const unsubscribe = input.onGesture?.(
    () => {
      gestures++;
    }
  );

  input.attach();

  try {
    target.key('ArrowRight', true);

    const right = input.sample(0);

    assertCondition(
      commandAxis(right) > 0,
      'Right arrow does not move right'
    );

    target.key('ArrowRight', false);

    target.key('KeyA', true);

    const left = input.sample(1);

    assertCondition(
      commandAxis(left) < 0,
      'WASD left movement failed'
    );

    target.key('KeyA', false);

    target.key('KeyS', true);

    const crouch = input.sample(2);

    assertCondition(
      Boolean(
        crouch.crouch ||
        crouch.down ||
        crouch.crouching
      ),

      'Crouch command failed'
    );

    target.key('KeyS', false);

    target.key('Space', true);

    const jump = input.sample(3);

    assertCondition(
      Boolean(
        jump.jump ||
        jump.jumpPressed ||
        jump.jumpHeld
      ),

      'Jump command failed'
    );

    target.key('Space', false);

    target.key('KeyJ', true);

    const fire = input.sample(4);

    assertCondition(
      Boolean(
        fire.fire ||
        fire.fireHeld ||
        fire.shoot
      ),

      'Fire command failed'
    );

    const destination = createCommand();

    copyCommand(
      destination,
      fire
    );

    assertCondition(
      Boolean(
        destination.fire ||
        destination.fireHeld ||
        destination.shoot
      ),

      'Command copying lost the fire action'
    );

    clearCommand(destination);

    assertCondition(
      !destination.fire &&
      !destination.fireHeld &&
      !destination.shoot,

      'Command clearing retained the fire action'
    );

    target.key('KeyJ', false);

    target.key('Enter', true);

    assertCondition(
      input.consumePause(),
      'Enter did not produce a pause edge'
    );

    assertCondition(
      !input.consumePause(),
      'Pause edge was consumed twice'
    );

    target.key('Enter', false);

    target.key('KeyD', true);

    input.releaseAll();

    const released = input.sample(5);

    assertCondition(
      commandAxis(released) === 0,
      'Releasing keys did not clear movement'
    );

    const rig = createRig(GAME.seed);

    const director = rig.director;
    const game = rig.game;

    director.update(
      game,

      { now: 100, paused: false },

      {
        hasActivity: () => true,
        idleSeconds: () => 0
      }
    );

    assertCondition(
      !director.active &&
      !game.directorActive,

      'Gameplay input did not relinquish director control'
    );

    assertCondition(
      game.mode === GAME.modes.PLAY,
      'Taking control from the title did not start play'
    );

    director.update(
      game,

      { now: 3099, paused: false },

      {
        hasActivity: () => false,
        idleSeconds: () => 2.999
      }
    );

    assertCondition(
      !director.active,
      'Director resumed before the inactivity timeout'
    );

    director.update(
      game,

      { now: 3101, paused: false },

      {
        hasActivity: () => false,
        idleSeconds: () => 3.001
      }
    );

    assertCondition(
      director.active &&
      game.directorActive,

      'Director did not resume after three seconds'
    );

    assertCondition(
      director.sceneId === 'title',
      'The resumed trailer does not begin at the title'
    );

    return {
      passed: true,

      bindings: Object.keys(bindings).length,

      gestureCallbacks: gestures,

      takeover: true,

      inactivityReturn: true
    };
  } finally {
    if (typeof unsubscribe === 'function') {
      unsubscribe();
    }

    input.destroy();
  }
}

export function validateScoreDuration() {
  const position = musicPosition(
    0,
    DIRECTOR_SCORE
  );

  assertCondition(
    TEMPO === 168,
    `Unexpected soundtrack tempo: ${TEMPO}`
  );

  assertCondition(
    PPQ === 96,
    `Unexpected score clock: ${PPQ} PPQ`
  );

  assertCondition(
    BEATS_PER_BAR === 4,
    'The director score must be in 4/4 time'
  );

  assertCondition(
    position.barCount === 42,
    `Expected 42 score bars, got ${position.barCount}`
  );

  const duration = beatToSeconds(
    position.barCount *
      BEATS_PER_BAR,

    TEMPO
  );

  assertCondition(
    approx(duration, DIRECTOR_DURATION),
    `Score lasts ${duration} seconds, expected 60`
  );

  assertCondition(
    approx(
      secondsToBeat(duration, TEMPO),
      168
    ),

    'Beat-to-seconds conversion is inconsistent'
  );

  const last = musicPosition(
    duration - 0.0001,
    DIRECTOR_SCORE
  );

  assertCondition(
    last.bar === 41,
    'Last musical bar is not bar 42'
  );

  const loop = musicPosition(
    duration,
    DIRECTOR_SCORE
  );

  assertCondition(
    loop.bar === 0 &&
    approx(loop.seconds, 0),

    'Soundtrack does not wrap at the trailer boundary'
  );

  const bars = [];

  for (let i = 0; i < 42; i++) {
    const bar = getScoreBar(
      DIRECTOR_SCORE,
      i
    );

    assertCondition(
      bar != null,
      `Missing score bar ${i + 1}`
    );

    const time = beatToSeconds(
      i * BEATS_PER_BAR,
      TEMPO
    );

    const location = musicPosition(
      time + 0.000001,
      DIRECTOR_SCORE
    );

    assertCondition(
      location.bar === i,
      `Incorrect score lookup for bar ${i + 1}`
    );

    bars.push({
      index: i,

      time: round(time, 100000),

      end: round(
        time + position.barSeconds,
        100000
      )
    });
  }

  return {
    passed: true,

    tempo: TEMPO,

    ppq: PPQ,

    barCount: bars.length,

    beats: bars.length * BEATS_PER_BAR,

    duration,

    bars
  };
}

export function validateRenderBudgets(renderer) {
  assertCondition(
    renderer && renderer.surface,
    'A live Renderer is required for render-budget validation'
  );

  const surface = renderer.surface;

  const viewport = surface.viewport;

  const canvas = surface.context?.canvas ??
    surface.canvas;

  assertCondition(
    canvas != null,
    'The presentation surface has no canvas'
  );

  const dpr = viewport.dpr ??
    viewport.pixelRatio ??
    1;

  const expectedWidth = viewport.pixelWidth ??
    viewport.physicalWidth ??
    Math.round(viewport.width * dpr);

  const expectedHeight = viewport.pixelHeight ??
    viewport.physicalHeight ??
    Math.round(viewport.height * dpr);

  assertCondition(
    Math.abs(canvas.width - expectedWidth) <= 1 &&
    Math.abs(canvas.height - expectedHeight) <= 1,

    `Canvas resolution ${canvas.width}×${canvas.height} does not match ${expectedWidth}×${expectedHeight}`
  );

  const cssRatio = viewport.width /
    viewport.height;

  const physicalRatio = canvas.width /
    canvas.height;

  assertCondition(
    Math.abs(cssRatio - physicalRatio) <=
      Math.max(0.009, 3 / canvas.height),

    'Canvas backing store introduces aspect-ratio distortion'
  );

  const cache = renderer.cache;

  const pixels = finite(
    cache?.pixelCount ??
    cache?.totalPixels ??
    cache?.pixels ??
    renderer.stats?.cachePixels
  );

  const budget = finite(
    cache?.pixelBudget ??
    cache?.budget ??
    renderer.stats?.cachePixelBudget ??
    RENDER.cachePixelBudget,
    32000000
  );

  cache?.trim?.();

  const afterTrim = finite(
    cache?.pixelCount ??
    cache?.totalPixels ??
    cache?.pixels,
    pixels
  );

  const maximumSingleLayer = Math.max(
    canvas.width * canvas.height,

    finite(
      cache?.largestLayerPixels
    )
  );

  assertCondition(
    afterTrim <= budget + maximumSingleLayer,

    `Material cache uses ${afterTrim} pixels against budget ${budget}`
  );

  assertCondition(
    renderer.quality >= 0 &&
    renderer.quality <= 3,

    'Decorative quality tier is invalid'
  );

  const statistics = renderer.stats ?? {};

  const renderMs = finite(
    statistics.averageRenderMs
  );

  return {
    passed: true,

    width: canvas.width,
    height: canvas.height,

    dpr,

    quality: renderer.quality,

    cachePixels: afterTrim,

    cacheBudget: budget,

    cacheUtilization: round(
      afterTrim / Math.max(1, budget)
    ),

    frames: statistics.frames ?? 0,

    averageRenderMs: round(renderMs),

    targetFrameMs: round(
      1000 / CLOCK.targetFps
    ),

    withinMeasuredFrameBudget: statistics.frames > 30
      ? renderMs <= 1000 / CLOCK.targetFps
      : null,

    visibleBuildings: statistics.visibleBuildings ?? 0,

    visibleScenery: statistics.visibleScenery ?? 0,

    visibleEnemies: statistics.visibleEnemies ?? 0,

    visibleParticles: statistics.visibleParticles ?? 0
  };
}

export function createPerformanceReport(
  frameStats = createFrameStats()
) {
  const samples = Array.from(
    frameStats.samples ?? []
  ).filter(sample =>
    Number.isFinite(sample) &&
    sample > 0
  ).sort((a, b) => a - b);

  function percentile(fraction, fallback) {
    if (!samples.length) return fallback;

    const index = clamp(
      Math.ceil(samples.length * fraction) - 1,
      0,
      samples.length - 1
    );

    return samples[index];
  }

  const averageMs = finite(
    frameStats.averageMs,

    samples.length
      ? samples.reduce(
        (sum, value) => sum + value,
        0
      ) / samples.length
      : 0
  );

  const p95 = percentile(
    0.95,
    finite(frameStats.p95Ms)
  );

  const p99 = percentile(
    0.99,
    finite(frameStats.p99Ms)
  );

  const targetMs = 1000 /
    CLOCK.targetFps;

  return {
    targetFps: CLOCK.targetFps,

    frames: finite(frameStats.frames),

    sampleCount: samples.length,

    fps: round(
      finite(frameStats.fps)
    ),

    averageFps: round(
      finite(
        frameStats.averageFps,

        averageMs > 0
          ? 1000 / averageMs
          : 0
      )
    ),

    frameMs: round(
      finite(frameStats.frameMs)
    ),

    averageMs: round(averageMs),

    p95Ms: round(p95),
    p99Ms: round(p99),

    targetMs: round(targetMs),

    renderMs: round(
      finite(frameStats.renderMs)
    ),

    simulationMs: round(
      finite(frameStats.simulationMs)
    ),

    slowFrames: finite(frameStats.slowFrames),

    droppedFrames: finite(frameStats.droppedFrames),

    skippedTicks: finite(frameStats.skippedTicks),

    simulationSteps: finite(frameStats.simulationSteps),

    discontinuities: finite(frameStats.discontinuities),

    quality: finite(frameStats.quality, 3),

    measured: samples.length > 0,

    meetsTarget: samples.length >= 60
      ? (
        averageMs <= targetMs * 1.09 &&
        p95 <= targetMs * 1.39
      )
      : null
  };
}

function validateClock() {
  const clock = new GameClock();

  clock.start(0);

  let steps = 0;

  for (let i = 1; i <= 120; i++) {
    clock.advance(
      i * 1000 / 60,

      () => {
        steps++;
      }
    );

    assertCondition(
      clock.alpha >= -0.00001 &&
      clock.alpha <= 1.00001,

      'Clock interpolation lies outside the simulation interval'
    );
  }

  assertCondition(
    Math.abs(steps - 240) <= 1,

    `Two seconds at 60 FPS produced ${steps} simulation ticks`
  );

  const beforePause = steps;

  clock.pause(2000);

  clock.advance(
    2713,
    () => {
      steps++;
    }
  );

  assertCondition(
    steps === beforePause,
    'Simulation advanced during pause'
  );

  clock.resume(2713);

  clock.advance(
    2713 + 1000 / 60,
    () => {
      steps++;
    }
  );

  assertCondition(
    steps - beforePause <= 3,

    'Clock tried to simulate the paused interval'
  );

  const stats = createFrameStats();

  for (let i = 0; i <= 181; i++) {
    updateFrameStats(
      stats,
      i * 1000 / 60
    );
  }

  const report = createPerformanceReport(
    stats
  );

  assertCondition(
    report.averageFps > 59 &&
    report.averageFps < 61,

    'Synthetic 60 FPS statistics are incorrect'
  );

  return {
    passed: true,

    steps,

    frameStatistics: report
  };
}

function testResult(name, callback) {
  const start = nowMs();

  try {
    const value = callback();

    return {
      name,

      passed: true,

      durationMs: round(
        nowMs() - start
      ),

      result: value
    };
  } catch (error) {
    return {
      name,

      passed: false,

      durationMs: round(
        nowMs() - start
      ),

      error: {
        name: error.name,

        message: error.message,

        stack: error.stack ?? ''
      }
    };
  }
}

export function runValidation(options = {}) {
  const seed = options.seed ??
    GAME.seed;

  const tests = [];

  const started = nowMs();

  const run = (name, callback) => {
    const result = testResult(
      name,
      callback
    );

    tests.push(result);

    options.onResult?.(result);

    if (
      !result.passed &&
      options.failFast
    ) {
      throw new Error(
        `${name}: ${result.error.message}`
      );
    }

    return result;
  };

  run(
    'Scene boundaries',
    validateSceneBoundaries
  );

  run(
    'Fixed simulation clock',
    validateClock
  );

  run(
    'Score duration',
    validateScoreDuration
  );

  run(
    'Responsive viewport composition',

    () => validateViewportLayouts(
      options.viewports ??
      DEFAULT_VIEWPORTS
    )
  );

  if (options.input !== false) {
    run(
      'Input transitions',
      validateInputTransitions
    );
  }

  let firstLoop = null;

  if (options.simulation !== false) {
    run(
      'Director simulation',

      () => {
        firstLoop = runLoop(
          seed,

          {
            viewport: options.viewport,

            sampleInterval: options.sampleInterval,

            onTick: options.onTick
          }
        );

        checkLoopMetrics(firstLoop);

        return firstLoop;
      }
    );

    if (firstLoop) {
      run(
        'Pilot traversal',

        () => {
          checkTraversal(firstLoop);

          return {
            passed: true,

            platformTicks: firstLoop.platformTicks,

            towerLandings: firstLoop.towerLandings,

            towerAscent: round(
              firstLoop.maximumTowerAscent
            ),

            airborneTicks: firstLoop.airborneTicks
          };
        }
      );

      run(
        'Boss encounter',

        () => {
          checkBoss(firstLoop);

          return {
            passed: true,

            damage: firstLoop.bossDamage,

            collapseTick: firstLoop.bossCollapseTick,

            victoryTick: firstLoop.victoryTick
          };
        }
      );

      if (options.determinism !== false) {
        run(
          'Simulation repeatability',

          () => {
            const second = runLoop(
              seed,

              {
                viewport: options.viewport,

                sampleInterval: options.sampleInterval
              }
            );

            return compareLoops(
              firstLoop,
              second
            );
          }
        );
      }
    }
  }

  if (options.renderer) {
    run(
      'Rendering budgets',

      () => validateRenderBudgets(
        options.renderer
      )
    );
  }

  const failures = tests.filter(
    result => !result.passed
  );

  const report = {
    passed: failures.length === 0,

    seed,

    durationMs: round(
      nowMs() - started
    ),

    total: tests.length,

    successes: tests.length - failures.length,

    failures: failures.length,

    tests,

    performance: options.frameStats
      ? createPerformanceReport(
        options.frameStats
      )
      : null
  };

  if (
    options.log &&
    typeof console !== 'undefined'
  ) {
    console.groupCollapsed(
      `CINDER MERIDIAN / ${report.successes} of ${report.total} checks passed`
    );

    console.table(
      tests.map(test => ({
        test: test.name,

        passed: test.passed,

        milliseconds: test.durationMs,

        error: test.error?.message ?? ''
      }))
    );

    for (const failure of failures) {
      console.error(
        failure.name,
        failure.error
      );
    }

    console.groupEnd();
  }

  return report;
}

export const VALIDATION_VIEWPORTS = DEFAULT_VIEWPORTS;