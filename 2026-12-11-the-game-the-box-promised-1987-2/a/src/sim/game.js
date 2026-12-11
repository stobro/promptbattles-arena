import {
  clamp,
  saturate,
  hash32
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  ZONE_IDS,
  ZONES,
  LANDMARKS,
  ARENA_LAYOUT,
  ZONE_TRANSITIONS,
  getZoneDefinition,
  getZoneAt,
  getCheckpoint
} from '../data/zones.js';

import {
  DIRECTOR_ENCOUNTERS
} from '../data/waves.js';

import {
  Terrain
} from '../world/terrain.js';

import {
  SetpieceSystem
} from '../world/setpieces.js';

import {
  EntityStore,
  EventQueue,
  createHero,
  interpolateEntity,
  isAlive
} from './entities.js';

import {
  PhysicsSystem,
  getCollider
} from './physics.js';

import {
  HeroController
} from './hero.js';

import {
  EnemyDirector
} from './enemies.js';

import {
  BossController
} from './boss.js';

import {
  CombatSystem
} from './combat.js';

import {
  ParticleSystem
} from './particles.js';

const STEP = CLOCK.dt;

const ORDER = Object.freeze([
  ZONE_IDS.PLAINS,
  ZONE_IDS.CITY,
  ZONE_IDS.TOWER,
  ZONE_IDS.ARENA
]);

const MODES = GAME.modes;

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function records(source) {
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
      .filter(([, item]) => (
        item && typeof item === 'object'
      ))
      .map(([id, item]) => ({ id, ...item }));
  }

  return [];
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

function zoneIdOf(zone) {
  if (typeof zone === 'string') return zone;

  return zone?.id ??
    zone?.zoneId ??
    zone?.key ??
    null;
}

function boundsOfZone(zone) {
  const bounds = zone?.bounds ?? {};

  const left = zone?.left ??
    zone?.startX ??
    zone?.minX ??
    zone?.x ??
    bounds.left ??
    bounds.minX;

  const right = zone?.right ??
    zone?.endX ??
    zone?.maxX ??
    bounds.right ??
    bounds.maxX ??
    (
      Number.isFinite(left) &&
      Number.isFinite(zone?.width)
        ? left + zone.width
        : undefined
    );

  return {
    left,
    right,

    top: zone?.top ??
      zone?.minY ??
      bounds.top ??
      bounds.minY,

    bottom: zone?.bottom ??
      zone?.maxY ??
      bounds.bottom ??
      bounds.maxY
  };
}

function zoneDefinition(id) {
  if (!id) return null;

  if (typeof id === 'object') return id;

  const direct = Array.isArray(ZONES)
    ? ZONES.find(zone => zoneIdOf(zone) === id)
    : ZONES[id];

  return direct ??
    getZoneDefinition(id) ??
    null;
}

function checkpointList(zone) {
  if (!zone) return [];

  const source = zone.checkpoints ??
    zone.spawns ??
    zone.directorCheckpoints ??
    [];

  const result = records(source)
    .filter(item => (
      item &&
      (
        Number.isFinite(item.x) ||
        Number.isFinite(item.heroX) ||
        item.spawn ||
        item.hero
      )
    ))
    .map(item => ({
      ...item,
      zoneId: item.zoneId ?? zoneIdOf(zone)
    }));

  const single = zone.checkpoint ??
    zone.startCheckpoint ??
    zone.entryCheckpoint;

  if (
    single &&
    typeof single === 'object' &&
    !result.some(item => item.id === single.id)
  ) {
    result.push({
      ...single,
      zoneId: single.zoneId ?? zoneIdOf(zone)
    });
  }

  return result.sort((a, b) =>
    (
      a.x ??
      a.heroX ??
      a.spawn?.x ??
      0
    ) - (
      b.x ??
      b.heroX ??
      b.spawn?.x ??
      0
    )
  );
}

function lookupCheckpoint(id) {
  if (id && typeof id === 'object') {
    return id;
  }

  if (id == null) return null;

  for (const zoneId of ORDER) {
    const definition = zoneDefinition(zoneId);

    const found = checkpointList(
      definition
    ).find(item =>
      item.id === id ||
      item.checkpointId === id
    );

    if (found) return found;
  }

  try {
    return getCheckpoint(id) ?? null;
  } catch {
    return null;
  }
}

function encounterRecord(id) {
  if (id && typeof id === 'object') return id;

  if (Array.isArray(DIRECTOR_ENCOUNTERS)) {
    return DIRECTOR_ENCOUNTERS.find(
      item => item.id === id
    ) ?? null;
  }

  return DIRECTOR_ENCOUNTERS?.[id] ??
    records(DIRECTOR_ENCOUNTERS).find(
      item => item.id === id
    ) ??
    null;
}

function surfaceIntersects(surface, bounds) {
  const b = surface.bounds ?? surface;

  const left = b.left ?? b.x ?? 0;
  const right = b.right ??
    left + (b.width ?? 0);

  const top = b.top ?? b.y ?? 0;
  const bottom = b.bottom ??
    top + (b.height ?? 0);

  return left <= bounds.right &&
    right >= bounds.left &&
    top <= bounds.bottom &&
    bottom >= bounds.top;
}

function eventName(key, fallback) {
  return EVENT_TYPES[key] ?? fallback;
}

function snapshotSocketState(terrain) {
  const source = terrain.sockets ??
    terrain._sockets ??
    terrain.socketMap ??
    terrain._socketMap;

  return values(source)
    .filter(socket => socket?.id != null)
    .map(socket => ({
      id: socket.id,
      occupied: Boolean(socket.occupied),
      occupantId: socket.occupantId ?? null,
      active: socket.active !== false,

      x: socket.x,
      y: socket.y,

      baseX: socket.baseX,
      baseY: socket.baseY
    }));
}

function restoreSocketState(terrain, sockets) {
  for (const source of sockets ?? []) {
    const socket = terrain.getSocket?.(source.id);

    if (!socket || Object.isFrozen(socket)) continue;

    Object.assign(socket, source);
  }
}

function estimatedGround(terrain, x, fallback = 0) {
  const sampled = terrain.groundAt?.(x);

  if (Number.isFinite(sampled)) return sampled;

  if (Number.isFinite(sampled?.top)) {
    return sampled.top;
  }

  return fallback;
}

export function cloneSimulationState(state) {
  if (state === null || state === undefined) {
    return state;
  }

  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }

  const seen = new Map();

  function copy(value) {
    if (
      value === null ||
      typeof value !== 'object'
    ) return value;

    if (seen.has(value)) return seen.get(value);

    if (value instanceof Date) {
      return new Date(value.getTime());
    }

    if (ArrayBuffer.isView(value)) {
      return value.slice();
    }

    if (value instanceof ArrayBuffer) {
      return value.slice(0);
    }

    if (value instanceof Map) {
      const result = new Map();

      seen.set(value, result);

      for (const [key, entry] of value) {
        result.set(copy(key), copy(entry));
      }

      return result;
    }

    if (value instanceof Set) {
      const result = new Set();

      seen.set(value, result);

      for (const item of value) {
        result.add(copy(item));
      }

      return result;
    }

    const result = Array.isArray(value) ? [] : {};

    seen.set(value, result);

    for (const key of Object.keys(value)) {
      if (typeof value[key] !== 'function') {
        result[key] = copy(value[key]);
      }
    }

    return result;
  }

  return copy(state);
}

export class Game {
  constructor(options = {}) {
    this.options = {
      ...options
    };

    this.seed = (
      options.seed ?? GAME.seed
    ) >>> 0;

    this.mode = options.mode ?? MODES.PLAY;

    this.previousMode = this.mode;

    this.directorActive = Boolean(
      options.directorActive ||
      this.mode === MODES.DIRECTOR ||
      this.mode === MODES.TITLE
    );

    this.suppressAutomaticWaves =
      options.suppressAutomaticWaves ?? false;

    this.initialized = false;

    this.tick = 0;
    this.time = 0;
    this.elapsed = 0;

    this.zoneTime = 0;
    this.zoneTick = 0;
    this.zoneId = ZONE_IDS.PLAINS;
    this.zone = null;

    this.worldBounds = null;

    this.hero = null;
    this.player = null;

    this.heroController = null;
    this.playerController = null;

    this.bossEntity = null;

    this.camera = options.camera ?? null;
    this.director = null;

    this.events = new EventQueue();

    this.entities = new EntityStore(
      options.capacities ?? {}
    );

    this.terrain = null;
    this.setpieces = null;
    this.physics = null;

    this.combat = null;

    this.enemyDirector = null;
    this.enemies = null;

    this.boss = null;
    this.bossController = null;

    this.particles = null;

    this.checkpoint = null;
    this.checkpointId = null;

    this.visitedCheckpoints = new Set();
    this.visitedZones = new Set();
    this.activeEncounters = new Set();

    this.victory = false;
    this.defeat = false;
    this.paused = false;

    this.victoryTime = 0;
    this.defeatTime = 0;

    this.deathTime = 0;

    this._deathHandled = false;
    this._bossRewarded = false;

    this._processedSequence = -1;
    this._stepping = false;

    this._movingSurfaces = [];
    this._movingById = new Map();

    this._zoneCheckpoints = [];

    this._lastCommand = {};

    this._progressX = -Infinity;

    this.stats = this._createStats();

    this._constructSystems();
  }

  _createStats() {
    return {
      steps: 0,
      zoneChanges: 0,
      checkpoints: 0,
      deaths: 0,
      respawns: 0,
      victories: 0,
      encounters: 0,
      setpieces: 0,
      events: 0,
      distance: 0,
      maximumX: -Infinity,
      minimumY: Infinity,
      maximumHeight: 0
    };
  }

  _constructSystems() {
    this.terrain = new Terrain(this.seed);

    this.setpieces = new SetpieceSystem(
      this.terrain,
      hash32(this.seed ^ 0x51177)
    );

    const game = this;

    // Moving surfaces may be registered directly by Terrain or supplied
    // separately by SetpieceSystem. The physics view merges both sources.
    const terrainView = {
      get surfaces() {
        return game._allSurfaces();
      },

      querySurfaces(bounds) {
        return game.querySurfaces(bounds);
      },

      getSurface(id) {
        return game._movingById.get(id) ??
          game.terrain.getSurface?.(id);
      },

      groundAt(x, maxY) {
        return game.terrain.groundAt?.(x, maxY);
      }
    };

    this.physics = new PhysicsSystem(
      terrainView
    );

    this.enemyDirector = new EnemyDirector(
      hash32(this.seed ^ 0xe117)
    );

    this.enemies = this.enemyDirector;

    this.boss = new BossController(
      hash32(this.seed ^ 0xc011055)
    );

    this.bossController = this.boss;

    this.combat = new CombatSystem(
      this.physics
    );

    this.particles = new ParticleSystem(
      hash32(this.seed ^ 0x9a771),
      this.options.particleBudgets ?? {}
    );

    this.particles.setQuality(
      this.options.quality ?? 3
    );
  }

  get score() {
    return this.hero?.score ?? GAME.startingScore;
  }

  set score(value) {
    if (this.hero) {
      this.hero.score = Math.max(
        0,
        Math.round(finite(value))
      );
    }
  }

  get lives() {
    return this.hero?.lives ?? GAME.startingLives;
  }

  set lives(value) {
    if (this.hero) {
      this.hero.lives = clamp(
        Math.round(finite(value)),
        0,
        GAME.maxLives ?? 9
      );
    }
  }

  get health() {
    return this.hero?.health ?? 0;
  }

  get currentZone() {
    return this.zone;
  }

  get currentZoneId() {
    return this.zoneId;
  }

  get seconds() {
    return this.time;
  }

  get projectiles() {
    return this.entities.findByType('projectile');
  }

  get hazards() {
    return this.entities.findByType('hazard');
  }

  get pickups() {
    return this.entities.findByType('pickup');
  }

  get activeEnemies() {
    return this.entities.findByType('enemy');
  }

  emit(type, payload = {}) {
    return this.events.emit(type, payload);
  }

  _event(key, fallback, payload = {}) {
    return this.events.emit(
      eventName(key, fallback),
      payload
    );
  }

  _resolveZoneAt(x) {
    const zone = this.terrain.getZoneAt?.(x) ??
      getZoneAt(x);

    const id = zoneIdOf(zone);

    if (id && ORDER.includes(id)) return id;

    for (let i = ORDER.length - 1; i >= 0; i--) {
      const candidate = ORDER[i];

      const bounds = this.terrain.getBounds?.(
        candidate
      ) ?? boundsOfZone(
        zoneDefinition(candidate)
      );

      if (
        Number.isFinite(bounds?.left) &&
        x >= bounds.left
      ) return candidate;
    }

    return this.zoneId ?? ZONE_IDS.PLAINS;
  }

  _defaultCheckpoint(zoneId) {
    const zone = zoneDefinition(zoneId);

    const checkpoints = checkpointList(zone);

    const startId = zone?.startCheckpointId ??
      zone?.entryCheckpointId ??
      (
        typeof zone?.startCheckpoint === 'string'
          ? zone.startCheckpoint
          : null
      );

    const explicit = startId
      ? lookupCheckpoint(startId)
      : null;

    if (explicit) return explicit;

    const normal = checkpoints.find(checkpoint =>
      !checkpoint.directorOnly &&
      !checkpoint.cinematic &&
      !checkpoint.title
    );

    if (normal) return normal;
    if (checkpoints.length) return checkpoints[0];

    const spawn = zone?.spawn ??
      zone?.start ??
      zone?.entry ??
      {};

    const bounds = this.terrain.getBounds?.(
      zoneId
    ) ?? boundsOfZone(zone);

    const x = spawn.x ??
      zone?.spawnX ??
      zone?.heroX ??
      (
        finite(bounds?.left) +
        (zoneId === ZONE_IDS.PLAINS ? 193 : 97)
      );

    const y = spawn.y ??
      zone?.spawnY ??
      estimatedGround(
        this.terrain,
        x,
        zone?.groundY ??
        WORLD.groundY ??
        0
      );

    return {
      id: `${zoneId}:entry`,
      zoneId,
      x,
      y,
      facing: spawn.facing ?? 1,
      grounded: true
    };
  }

  _normalizeCheckpoint(checkpoint, options = {}) {
    const source = checkpoint ?? {};

    const spawn = source.spawn ??
      source.hero ??
      source;

    const requestedZone = options.zoneId ??
      source.zoneId ??
      zoneIdOf(source.zone);

    const preliminaryX = options.x ??
      spawn.x ??
      source.heroX ??
      source.x;

    const zoneId = requestedZone ??
      (
        Number.isFinite(preliminaryX)
          ? this._resolveZoneAt(preliminaryX)
          : this.zoneId
      ) ??
      ZONE_IDS.PLAINS;

    const zone = zoneDefinition(zoneId);

    const bounds = this.terrain.getBounds?.(
      zoneId
    ) ?? boundsOfZone(zone);

    const x = finite(
      preliminaryX,
      finite(bounds?.left) + 117
    );

    const y = options.y ??
      spawn.y ??
      source.heroY ??
      source.y ??
      estimatedGround(
        this.terrain,
        x,
        zone?.groundY ?? 0
      );

    return {
      ...cloneSimulationState(source),
      ...cloneSimulationState(spawn),

      id: source.id ??
        source.checkpointId ??
        `${zoneId}:at:${Math.round(x)}`,

      zoneId,

      x,
      y: finite(y),

      facing: options.facing ??
        spawn.facing ??
        source.facing ??
        1,

      vx: options.vx ??
        spawn.vx ??
        spawn.velocityX ??
        source.velocityX ??
        0,

      vy: options.vy ??
        spawn.vy ??
        spawn.velocityY ??
        source.velocityY ??
        0,

      grounded: options.grounded ??
        spawn.grounded ??
        true,

      supportId: options.supportId ??
        spawn.supportId ??
        spawn.surfaceId ??
        null,

      platformId: options.platformId ??
        spawn.platformId ??
        null
    };
  }

  _computeWorldBounds() {
    let world = null;

    try {
      world = this.terrain.getBounds?.('world');
    } catch {
      world = null;
    }

    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;

    for (const id of ORDER) {
      const definition = zoneDefinition(id);

      const authored = boundsOfZone(definition);

      const actual = this.terrain.getBounds?.(id) ??
        authored;

      const l = actual?.left ?? authored.left;
      const r = actual?.right ?? authored.right;
      const t = actual?.top ?? authored.top;
      const b = actual?.bottom ?? authored.bottom;

      if (Number.isFinite(l)) left = Math.min(left, l);
      if (Number.isFinite(r)) right = Math.max(right, r);
      if (Number.isFinite(t)) top = Math.min(top, t);
      if (Number.isFinite(b)) bottom = Math.max(bottom, b);
    }

    if (Number.isFinite(world?.left)) {
      left = Math.min(left, world.left);
    }

    if (Number.isFinite(world?.right)) {
      right = Math.max(right, world.right);
    }

    if (Number.isFinite(world?.top)) {
      top = Math.min(top, world.top);
    }

    if (Number.isFinite(world?.bottom)) {
      bottom = Math.max(bottom, world.bottom);
    }

    left = finite(left, WORLD.minX ?? 0);

    right = finite(
      right,
      WORLD.maxX ??
      WORLD.width ??
      left + 20000
    );

    top = finite(
      top,
      WORLD.minY ??
      -5000
    );

    bottom = finite(
      bottom,
      WORLD.maxY ??
      (WORLD.groundY ?? 0) + 1300
    );

    if (right <= left) right = left + 20000;
    if (bottom <= top) bottom = top + 7000;

    return {
      left,
      top,
      right,
      bottom,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top
    };
  }

  _buildTerrain() {
    this.terrain.build(ZONES);

    this.worldBounds = this._computeWorldBounds();

    this._movingSurfaces = [];
    this._movingById.clear();
  }

  _syncMovingSurfaces() {
    const source = this.setpieces.getMovingSurfaces?.() ??
      [];

    const result = [];

    this._movingById.clear();

    for (const raw of values(source)) {
      const surface = raw?.surface ?? raw;

      if (
        !surface ||
        surface.active === false ||
        surface.enabled === false ||
        surface.solid === false
      ) continue;

      if (this._movingById.has(surface.id)) {
        continue;
      }

      this._movingById.set(surface.id, surface);
      result.push(surface);
    }

    this._movingSurfaces = result;
  }

  _allSurfaces() {
    const source = this.terrain.surfaces ??
      this.terrain._surfaces ??
      this.terrain.surfaceMap ??
      [];

    const result = [];

    const seen = new Set();

    for (const surface of values(source)) {
      if (!surface) continue;

      const current = this._movingById.get(
        surface.id
      ) ?? surface;

      if (seen.has(current.id)) continue;

      seen.add(current.id);
      result.push(current);
    }

    for (const surface of this._movingSurfaces) {
      if (!seen.has(surface.id)) {
        seen.add(surface.id);
        result.push(surface);
      }
    }

    return result;
  }

  querySurfaces(bounds) {
    const source = this.terrain.querySurfaces?.(
      bounds
    ) ?? this._allSurfaces();

    const result = [];
    const seen = new Set();

    for (const raw of values(source)) {
      if (!raw) continue;

      const item = this._movingById.get(raw.id) ??
        raw;

      if (
        seen.has(item.id) ||
        item.active === false ||
        item.enabled === false ||
        !surfaceIntersects(item, bounds)
      ) continue;

      seen.add(item.id);
      result.push(item);
    }

    for (const surface of this._movingSurfaces) {
      if (
        seen.has(surface.id) ||
        !surfaceIntersects(surface, bounds)
      ) continue;

      seen.add(surface.id);
      result.push(surface);
    }

    return result;
  }

  _physicsBounds() {
    const hero = this.hero;

    let left = (hero?.x ?? 0) - 1471;
    let right = (hero?.x ?? 0) + 1931;

    let top = (hero?.y ?? 0) - 1091;
    let bottom = (hero?.y ?? 0) + 971;

    for (const entity of this.entities) {
      if (
        entity.active === false ||
        entity.pendingRemoval ||
        entity.category === 'effect'
      ) continue;

      left = Math.min(left, entity.x - 171);
      right = Math.max(right, entity.x + 171);

      top = Math.min(
        top,
        entity.y - (entity.height ?? 0) - 171
      );

      bottom = Math.max(
        bottom,
        entity.y + 171
      );
    }

    return {
      left,
      right,
      top,
      bottom,
      width: right - left,
      height: bottom - top,
      x: left,
      y: top
    };
  }

  _rebuildPhysics() {
    this._syncMovingSurfaces();

    const bounds = this._physicsBounds();

    const surfaces = this.querySurfaces(bounds);

    this.physics.rebuild(
      this.entities,
      surfaces
    );
  }

  initialize() {
    if (this.initialized) return this;

    return this.newGame(this.seed);
  }

  newGame(seed = this.seed) {
    if (this._stepping) {
      throw new Error(
        'Cannot reset the game during a simulation step'
      );
    }

    const nextSeed = seed >>> 0;

    const quality = this.particles?.quality ??
      this.options.quality ??
      3;

    this.seed = nextSeed;

    this.entities.clear();
    this.events.reset();

    this._constructSystems();

    this.particles.setQuality(quality);

    this._buildTerrain();

    this.tick = 0;
    this.time = 0;
    this.elapsed = 0;

    this.zoneTime = 0;
    this.zoneTick = 0;

    this.zone = null;
    this.zoneId = ZONE_IDS.PLAINS;

    this.victory = false;
    this.defeat = false;
    this.paused = false;

    this.victoryTime = 0;
    this.defeatTime = 0;
    this.deathTime = 0;

    this._deathHandled = false;
    this._bossRewarded = false;

    this._processedSequence = -1;

    this._progressX = -Infinity;
    this._lastCommand = {};

    this.bossEntity = null;

    this.checkpoint = null;
    this.checkpointId = null;

    this.visitedCheckpoints.clear();
    this.visitedZones.clear();
    this.activeEncounters.clear();

    this.stats = this._createStats();

    const initialZone = this.options.zoneId ??
      ZONE_IDS.PLAINS;

    const requested = this.options.checkpoint ??
      this.options.checkpointId;

    const start = this._normalizeCheckpoint(
      lookupCheckpoint(requested) ??
        this._defaultCheckpoint(initialZone),
      this.options.spawn ?? {}
    );

    this.hero = createHero({
      ...start,

      id: this.options.heroId ?? 'vern',

      x: start.x,
      y: start.y,

      health: this.options.health,
      lives: this.options.lives ??
        GAME.startingLives,

      score: this.options.score ??
        GAME.startingScore,

      seed: hash32(this.seed ^ 0x1987)
    });

    this.player = this.hero;

    if (!this.entities.add(this.hero)) {
      throw new Error(
        'Unable to allocate the player character'
      );
    }

    this.heroController = new HeroController(
      this.hero
    );

    this.playerController = this.heroController;

    this.initialized = true;

    this.enterZone(start.zoneId);

    this._setCheckpoint(start, false);

    this.terrain.ensureRange?.(
      start.x - 2100,
      start.x + 2800
    );

    this._rebuildPhysics();

    if (this.hero.grounded) {
      this.physics.resolveGround(this.hero);
    }

    this.hero.prevX = this.hero.x;
    this.hero.prevY = this.hero.y;

    this._progressX = this.hero.x;

    this.stats.maximumX = this.hero.x;
    this.stats.minimumY = this.hero.y;

    this.setMode(
      this.options.mode ??
      (
        this.directorActive
          ? MODES.DIRECTOR
          : MODES.PLAY
      )
    );

    this._event('GAME_START', 'gameStart', {
      seed: this.seed,
      zoneId: this.zoneId,
      heroId: this.hero.id,
      x: this.hero.x,
      y: this.hero.y
    });

    this._dispatchParticleEvents();

    return this;
  }

  _setCheckpoint(checkpoint, announce = true) {
    const normalized = this._normalizeCheckpoint(
      checkpoint
    );

    this.checkpoint = normalized;
    this.checkpointId = normalized.id;

    this.hero.checkpointId = normalized.id;

    const alreadyVisited = this.visitedCheckpoints.has(
      normalized.id
    );

    this.visitedCheckpoints.add(normalized.id);

    if (!announce || alreadyVisited) return normalized;

    this.stats.checkpoints++;

    if (
      GAME.checkpointHeal &&
      normalized.heal !== false &&
      !this.hero.dead
    ) {
      this.hero.health = this.hero.maxHealth;
    }

    this._event('CHECKPOINT', 'checkpoint', {
      id: normalized.id,
      checkpointId: normalized.id,

      heroId: this.hero.id,
      zoneId: normalized.zoneId,

      x: normalized.x,
      y: normalized.y,

      health: this.hero.health,

      seed: hash32(this.seed ^ this.tick)
    });

    return normalized;
  }

  _clearEncounterEntities(options = {}) {
    const preserveBoss = Boolean(options.preserveBoss);

    for (const entity of Array.from(this.entities)) {
      if (entity === this.hero) continue;

      if (
        preserveBoss &&
        entity.category === 'boss'
      ) continue;

      this.entities.remove(entity.id);
    }

    if (!this.entities.stepping) {
      this.entities.commit();
    }

    this.enemyDirector.reset();

    if (!preserveBoss) {
      this.boss.reset();
      this.bossEntity = null;
    }

    this.combat.reset();
    this.activeEncounters.clear();

    this._bossRewarded = preserveBoss &&
      this._bossRewarded;
  }

  loadCheckpoint(id, options = {}) {
    if (!this.initialized) this.initialize();

    if (this._stepping) {
      throw new Error(
        'Checkpoint restoration requires a step boundary'
      );
    }

    let source = lookupCheckpoint(id);

    if (!source && ORDER.includes(id)) {
      source = this._defaultCheckpoint(id);
    }

    if (!source && options.zoneId) {
      source = {
        ...this._defaultCheckpoint(options.zoneId),
        id: id ?? `${options.zoneId}:custom`
      };
    }

    if (!source && Number.isFinite(options.x)) {
      source = {
        id: id ?? 'custom',
        x: options.x,
        y: options.y,
        zoneId: options.zoneId ??
          this._resolveZoneAt(options.x)
      };
    }

    if (!source) {
      throw new RangeError(
        `Unknown checkpoint: ${String(id)}`
      );
    }

    const checkpoint = this._normalizeCheckpoint(
      source,
      options
    );

    const hero = this.hero;

    const progress = {
      health: hero.health,
      lives: hero.lives,
      score: hero.score,

      stats: { ...hero.stats },

      distanceTravelled: hero.distanceTravelled,
      distanceTraveled: hero.distanceTraveled
    };

    const previousMode = this.mode;

    const clearEntities = options.clearEntities ??
      options.resetEnemies ??
      true;

    if (clearEntities) {
      this._clearEncounterEntities(options);
    }

    if (options.clearParticles !== false) {
      this.particles.clear();
    }

    if (options.clearEvents !== false) {
      this.events.clear();
    }

    this.victory = false;
    this.defeat = false;

    this.victoryTime = 0;
    this.defeatTime = 0;
    this.deathTime = 0;

    this._deathHandled = false;

    if (options.resetSetpieces !== false) {
      this.setpieces.reset();
    }

    this.enterZone(
      checkpoint.zoneId,
      {
        force: options.resetSetpieces !== false ||
          clearEntities,

        announce: options.announce !== false,

        initializeSetpieces:
          options.resetSetpieces !== false,

        spawnBoss: options.spawnBoss !== false
      }
    );

    this.terrain.ensureRange?.(
      checkpoint.x - 2100,
      checkpoint.x + 2800
    );

    this._syncMovingSurfaces();

    this.heroController.setVictory(false);
    this.heroController.setCoverPose(false);

    this.heroController.respawn(
      this,
      {
        ...checkpoint,

        spawn: {
          ...checkpoint,

          x: checkpoint.x,
          y: checkpoint.y,

          vx: checkpoint.vx,
          vy: checkpoint.vy
        }
      }
    );

    if (
      options.preserveProgress !== false &&
      !options.resetProgress
    ) {
      hero.score = progress.score;
      hero.lives = progress.lives;

      hero.stats = progress.stats;

      hero.distanceTravelled =
        progress.distanceTravelled;

      hero.distanceTraveled =
        progress.distanceTraveled;
    } else {
      hero.score = options.score ??
        GAME.startingScore;

      hero.lives = options.lives ??
        GAME.startingLives;

      hero.stats = createHero().stats;
    }

    hero.health = clamp(
      options.health ??
      (
        options.preserveHealth
          ? progress.health
          : hero.maxHealth
      ),
      1,
      hero.maxHealth
    );

    hero.lives = options.lives ?? hero.lives;
    hero.score = options.score ?? hero.score;

    hero.x = checkpoint.x;
    hero.y = checkpoint.y;

    hero.prevX = hero.x;
    hero.prevY = hero.y;

    hero.vx = checkpoint.vx;
    hero.vy = checkpoint.vy;

    hero.facing = checkpoint.facing < 0 ? -1 : 1;

    hero.zoneId = checkpoint.zoneId;

    hero.grounded = checkpoint.grounded;

    hero.supportId = checkpoint.supportId;
    hero.platformId = checkpoint.platformId;

    hero.groundY = checkpoint.y;
    hero.supportY = checkpoint.y;

    hero.invulnerability =
      options.invulnerability ??
      options.invulnerableTime ??
      0;

    hero.invulnerable = hero.invulnerability;
    hero.invulnerableTime = hero.invulnerability;

    hero.chain = 0;
    hero.chainTimer = 0;

    if (checkpoint.platformId != null) {
      const platform = this.setpieces.getPlatform?.(
        checkpoint.platformId
      );

      const surface = platform?.surface ??
        this._movingById.get(
          checkpoint.platformId
        );

      if (surface) {
        hero.x = options.x ??
          surface.centerX ??
          surface.left + surface.width * 0.5;

        hero.y = surface.top ?? surface.y;

        hero.prevX = hero.x;
        hero.prevY = hero.y;

        hero.grounded = true;
        hero.supportId = surface.id;

        hero.platformId = surface.platformId ??
          checkpoint.platformId;

        hero.groundY = hero.y;
        hero.supportY = hero.y;
      }
    }

    this._setCheckpoint(checkpoint, false);

    this._progressX = hero.x;

    this._rebuildPhysics();

    if (
      hero.grounded &&
      options.resolveGround !== false
    ) {
      this.physics.resolveGround(hero);
    }

    hero.prevX = hero.x;
    hero.prevY = hero.y;

    this.heroController.reset(hero);

    if (Number.isFinite(options.zoneTime)) {
      this.zoneTime = options.zoneTime;

      this.zoneTick = Math.round(
        options.zoneTime * CLOCK.hz
      );

      this.enemyDirector.zoneTime =
        options.zoneTime;
    }

    const mode = options.mode ??
      (
        previousMode === MODES.VICTORY ||
        previousMode === MODES.DEFEAT
          ? this.directorActive
            ? MODES.DIRECTOR
            : MODES.PLAY
          : previousMode
      );

    this.setMode(mode);

    if (options.coverPose !== undefined) {
      this.heroController.setCoverPose(
        options.coverPose
      );
    }

    if (
      options.beginEmergence &&
      this.zoneId === ZONE_IDS.ARENA
    ) {
      this.boss.beginEmergence(this);
    }

    if (options.encounter) {
      this.activateEncounter(options.encounter);
    }

    if (options.encounters) {
      for (const encounter of options.encounters) {
        this.activateEncounter(encounter);
      }
    }

    this._event(
      'CHECKPOINT_LOAD',
      'checkpointLoad',
      {
        checkpointId: checkpoint.id,
        zoneId: this.zoneId,
        x: hero.x,
        y: hero.y,
        seed: this.seed
      }
    );

    this._dispatchParticleEvents();

    return hero;
  }

  enterZone(zoneId, options = {}) {
    const id = zoneIdOf(zoneId);

    if (!ORDER.includes(id)) {
      throw new RangeError(
        `Unknown zone: ${String(id)}`
      );
    }

    if (
      this.zone &&
      this.zoneId === id &&
      !options.force
    ) return this.zone;

    const previous = this.zone
      ? this.zoneId
      : null;

    this.zoneId = id;
    this.zone = zoneDefinition(id);

    this.zoneTime = 0;
    this.zoneTick = 0;

    this.terrain.loadZone(id);

    if (options.initializeSetpieces !== false) {
      this.setpieces.initialize(id);
    }

    this.enemyDirector.loadZone(id);

    this._syncMovingSurfaces();

    this._zoneCheckpoints = checkpointList(
      this.zone
    );

    if (this.hero) this.hero.zoneId = id;

    this.visitedZones.add(id);

    if (previous && previous !== id) {
      this.stats.zoneChanges++;
    }

    if (
      id === ZONE_IDS.ARENA &&
      options.spawnBoss !== false
    ) {
      this.boss.spawn(this, ARENA_LAYOUT);
    }

    if (
      previous !== id &&
      options.announce !== false
    ) {
      this._event('ZONE_ENTER', 'zoneEnter', {
        id,
        zoneId: id,
        previousZoneId: previous,

        name: this.zone?.name ??
          this.zone?.title ??
          id,

        x: this.hero?.x ?? 0,
        y: this.hero?.y ?? 0,

        seed: hash32(
          this.seed ^ ORDER.indexOf(id)
        )
      });
    }

    return this.zone;
  }

  activateEncounter(id) {
    if (!this.initialized) this.initialize();

    const record = encounterRecord(id);

    const key = record?.id ??
      (
        typeof id === 'object'
          ? id.id ?? id.waveId
          : id
      );

    if (
      this.activeEncounters.has(key) &&
      !record?.repeatable &&
      !record?.force
    ) {
      return record ??
        this.enemyDirector.activeWaves.get(key) ??
        null;
    }

    let result;

    if (record) {
      result = this.enemyDirector.activateEncounter(
        record,
        this
      );
    } else {
      result = this.enemyDirector.activateWave(
        id,
        this
      );
    }

    if (!result) return null;

    if (key != null) {
      this.activeEncounters.add(key);
    }

    this.stats.encounters++;

    if (record?.setpieces && !record.enemies &&
      !record.spawns && !record.formations &&
      !record.formation && !record.hazards) {
      for (const entry of record.setpieces) {
        if (typeof entry === 'string') {
          this.triggerSetpiece(entry);
        } else if (entry) {
          this.triggerSetpiece(
            entry.id ?? entry.targetId ?? entry.type,
            entry
          );
        }
      }
    }

    if (
      record?.boss ||
      record?.beginEmergence ||
      record?.openObservatory
    ) {
      if (!this.boss.entity) {
        this.boss.spawn(this, ARENA_LAYOUT);
      }

      this.boss.beginEmergence(this);
    }

    this._event(
      'ENCOUNTER_START',
      'encounterStart',
      {
        id: key,
        encounterId: key,
        zoneId: this.zoneId,
        x: this.hero.x,
        y: this.hero.y,
        seed: hash32(this.seed ^ this.tick)
      }
    );

    return result;
  }

  triggerSetpiece(id, parameters = {}) {
    if (!this.initialized) this.initialize();

    if (typeof id === 'object' && id) {
      parameters = id;

      id = parameters.id ??
        parameters.targetId ??
        parameters.type ??
        parameters.action;
    }

    if (id == null) return null;

    const action = String(
      parameters.action ??
      parameters.kind ??
      parameters.type ??
      id
    ).toLowerCase().replace(/[^a-z]/g, '');

    const target = parameters.targetId ??
      parameters.buildingId ??
      parameters.towerId ??
      parameters.cascadeId ??
      id;

    let result;

    if (
      action === 'collapse' ||
      action === 'collapsetower' ||
      action === 'towercollapse'
    ) {
      result = this.setpieces.collapseTower(
        target,
        this
      );
    } else if (
      action === 'cascade' ||
      action === 'startcascade' ||
      action === 'towercascade'
    ) {
      result = this.setpieces.startCascade(
        target,
        this
      );
    } else if (
      action === 'openobservatory' ||
      action === 'observatoryopen' ||
      action === 'opendome'
    ) {
      result = this.setpieces.openObservatory(
        this
      );
    } else if (
      action === 'boss' ||
      action === 'bossrise' ||
      action === 'beginemergence'
    ) {
      if (!this.boss.entity) {
        this.boss.spawn(this, ARENA_LAYOUT);
      }

      result = this.boss.beginEmergence(this);
    } else if (
      action === 'explosion' ||
      action === 'burst' ||
      action === 'domeburst'
    ) {
      result = this.combat.detonate(
        this,
        parameters.origin ??
          {
            x: parameters.x ?? this.hero.x,
            y: parameters.y ?? this.hero.y
          },
        parameters
      );
    } else if (
      action === 'hazard' ||
      action === 'eruption'
    ) {
      result = this.combat.spawnHazard(
        this,
        parameters
      );
    } else {
      result = this.setpieces.activate(
        id,
        parameters
      );
    }

    if (result !== false && result !== null) {
      this.stats.setpieces++;
    }

    return result;
  }

  _dispatchParticleEvents() {
    const events = this.events.read();

    for (const event of events) {
      if (
        event.sequence <= this._processedSequence
      ) continue;

      this._processedSequence = event.sequence;

      this.particles.handleEvent(event, this);

      this.stats.events++;
    }

    // Keep headless runs bounded even if no audio or presentation
    // consumer is attached to drain the presentation event queue.
    if (this.events.length > 4096) {
      const batch = this.events.drain();

      const retained = batch.slice(-1024);

      const snapshot = this.events.snapshot();

      snapshot.events = retained;

      this.events.restore(snapshot);
    }
  }

  flushEvents(callback) {
    this._dispatchParticleEvents();

    return this.events.drain(callback);
  }

  _advanceEffects(dt) {
    for (const entity of this.entities.findByType('effect')) {
      entity.age += dt;

      entity.stateTime = (
        entity.stateTime ?? 0
      ) + dt;

      if (entity.vx || entity.vy) {
        this.physics.integrate(entity, dt);
      }

      if (
        entity.age >= entity.lifetime ||
        entity.destroyed
      ) {
        this.entities.remove(entity.id);
      }
    }
  }

  _killFromFall() {
    const hero = this.hero;

    if (
      hero.dead ||
      hero.coverPose ||
      hero.victory
    ) return;

    hero.invulnerability = 0;

    this.heroController.takeHit(this, {
      damage: hero.health,
      sourceType: 'fall',
      sourceId: 'world:fall',
      knockback: 0,

      point: {
        x: hero.x,
        y: hero.y - hero.colliderHeight * 0.5
      }
    });
  }

  _handleDeath() {
    const hero = this.hero;

    if (!this._deathHandled) {
      this._deathHandled = true;

      this.stats.deaths++;

      this.deathTime = 0;

      hero.lives = Math.max(
        0,
        hero.lives - 1
      );

      this._event('LIFE_LOST', 'lifeLost', {
        heroId: hero.id,
        x: hero.x,
        y: hero.y,
        lives: hero.lives,
        checkpointId: this.checkpointId,
        seed: hash32(hero.seed ^ this.tick)
      });
    }

    if (hero.lives <= 0) {
      if (!this.defeat) {
        this.defeat = true;
        this.defeatTime = 0;

        this.setMode(MODES.DEFEAT);

        this._event('DEFEAT', 'defeat', {
          heroId: hero.id,
          score: hero.score,
          zoneId: this.zoneId,
          x: hero.x,
          y: hero.y,
          seed: this.seed
        });
      }

      return;
    }

    if (
      hero.respawnTimer > 0 ||
      this.deathTime < (GAME.respawnDelay ?? 1.15)
    ) return;

    const checkpoint = this.checkpoint ??
      this._defaultCheckpoint(this.zoneId);

    if (checkpoint.zoneId !== this.zoneId) {
      this.enterZone(checkpoint.zoneId);
    }

    for (const shot of this.entities.findByType('projectile')) {
      if (
        !shot.friendly &&
        Math.abs(shot.x - checkpoint.x) < 679
      ) {
        this.entities.remove(shot.id);
      }
    }

    for (const hazard of this.entities.findByType('hazard')) {
      if (Math.abs(hazard.x - checkpoint.x) < 273) {
        this.entities.remove(hazard.id);
      }
    }

    this.heroController.respawn(
      this,
      {
        ...checkpoint,
        spawn: {
          ...checkpoint,
          vx: 0,
          vy: 0
        }
      }
    );

    this._deathHandled = false;
    this.deathTime = 0;

    this.stats.respawns++;

    this._progressX = hero.x;
  }

  handleProgression() {
    const hero = this.hero;

    if (
      !hero ||
      this.victory ||
      this.defeat ||
      hero.coverPose ||
      this.mode === MODES.TITLE
    ) return;

    if (hero.dead) {
      this._handleDeath();
      return;
    }

    const bounds = this.worldBounds;

    const fallY = this.zone?.killY ??
      this.zone?.fallY ??
      WORLD.killY ??
      Math.max(
        (hero.groundY ?? hero.y) + 677,
        (bounds?.bottom ?? 0) + 79
      );

    if (
      !Number.isFinite(hero.x) ||
      !Number.isFinite(hero.y)
    ) {
      throw new Error(
        `Invalid player transform at tick ${this.tick}`
      );
    }

    if (hero.y > fallY) {
      this._killFromFall();

      if (hero.dead) this._handleDeath();

      return;
    }

    const previousX = this._progressX;

    this._progressX = hero.x;

    this.stats.maximumX = Math.max(
      this.stats.maximumX,
      hero.x
    );

    this.stats.minimumY = Math.min(
      this.stats.minimumY,
      hero.y
    );

    this.stats.distance = hero.distanceTravelled;

    this.stats.maximumHeight = Math.max(
      this.stats.maximumHeight,
      (hero.groundY ?? hero.y) - hero.y
    );

    const nextZone = this._resolveZoneAt(hero.x);

    const currentIndex = ORDER.indexOf(this.zoneId);
    const nextIndex = ORDER.indexOf(nextZone);

    if (nextIndex > currentIndex) {
      this.enterZone(nextZone);

      const entry = this._defaultCheckpoint(
        nextZone
      );

      if (
        entry &&
        entry.x <= hero.x + 149 &&
        !entry.directorOnly
      ) {
        this._setCheckpoint(entry, true);
      }
    }

    for (const checkpoint of this._zoneCheckpoints) {
      if (
        checkpoint.directorOnly ||
        checkpoint.cinematic ||
        checkpoint.manual ||
        checkpoint.title ||
        checkpoint.enabled === false ||
        this.visitedCheckpoints.has(checkpoint.id)
      ) continue;

      const x = checkpoint.triggerX ??
        checkpoint.x ??
        checkpoint.heroX ??
        checkpoint.spawn?.x;

      if (!Number.isFinite(x)) continue;

      if (
        hero.x >= x &&
        (
          previousX < x ||
          Math.abs(hero.x - x) < 29
        )
      ) {
        this._setCheckpoint(checkpoint, true);
      }
    }

    this.setpieces.triggerAt?.(
      hero.x,
      this
    );

    if (this.zoneId === ZONE_IDS.ARENA) {
      if (!this.boss.entity) {
        this.boss.spawn(this, ARENA_LAYOUT);
      }

      const boss = this.boss.entity;

      if (boss?.state === 'hidden') {
        const trigger = ARENA_LAYOUT.bossTriggerX ??
          ARENA_LAYOUT.triggerX ??
          ARENA_LAYOUT.activationX ??
          this.zone?.bossTriggerX ??
          (
            boss.x -
            (ARENA_LAYOUT.activationDistance ?? 711)
          );

        if (hero.x >= trigger) {
          this.boss.beginEmergence(this);
        }
      }

      if (boss?.defeated && !this.victory) {
        this.beginVictory();
      }
    }
  }

  beginVictory() {
    if (this.victory) return false;

    const boss = this.boss?.entity;

    if (boss && !boss.defeated) {
      return false;
    }

    this.victory = true;
    this.defeat = false;

    this.victoryTime = 0;

    this.heroController.setVictory(true);

    if (boss && !this._bossRewarded) {
      this._bossRewarded = true;

      this.combat.awardScore(
        this,
        boss.score ?? 15000,
        'boss',
        {
          x: boss.x,
          y: boss.floorY
        }
      );
    }

    this.setMode(MODES.VICTORY);

    this.stats.victories++;

    this._event('VICTORY', 'victory', {
      heroId: this.hero.id,

      bossId: boss?.id ?? null,

      x: this.hero.x,
      y: this.hero.y,

      score: this.score,
      lives: this.lives,

      time: this.time,
      tick: this.tick,

      seed: hash32(this.seed ^ 0xc1de87)
    });

    return true;
  }

  setMode(mode) {
    const next = String(mode ?? MODES.PLAY)
      .toLowerCase();

    const valid = new Set(
      Object.values(MODES)
    );

    if (!valid.has(next)) {
      throw new RangeError(
        `Unknown game mode: ${String(mode)}`
      );
    }

    if (next === MODES.PAUSE) {
      if (!this.paused) {
        this.previousMode = this.mode;
      }

      this.paused = true;
      this.mode = next;

      return this;
    }

    if (this.mode !== next) {
      this.previousMode = this.mode;
    }

    this.mode = next;
    this.paused = false;

    if (next === MODES.TITLE) {
      this.directorActive = true;

      this.heroController?.setVictory(false);
      this.heroController?.setCoverPose(true);
    } else if (next === MODES.DIRECTOR) {
      this.directorActive = true;

      if (!this.victory) {
        this.heroController?.setVictory(false);
        this.heroController?.setCoverPose(false);
      }
    } else if (next === MODES.PLAY) {
      this.directorActive = false;
      this.suppressAutomaticWaves = false;

      if (!this.victory && !this.defeat) {
        this.heroController?.setVictory(false);
        this.heroController?.setCoverPose(false);
      }
    } else if (next === MODES.VICTORY) {
      this.heroController?.setVictory(true);
    }

    return this;
  }

  step(command = {}, dt = STEP) {
    if (!this.initialized) this.initialize();

    if (
      this.paused ||
      this.mode === MODES.PAUSE ||
      !(dt > 0)
    ) return this;

    if (this._stepping) {
      throw new Error(
        'Game.step cannot be re-entered'
      );
    }

    this._stepping = true;

    this.tick++;
    this.time += dt;
    this.elapsed = this.time;

    this.zoneTick++;
    this.zoneTime += dt;

    this.stats.steps++;

    this.events.setTick(this.tick);

    this._lastCommand = {
      ...command
    };

    this.entities.beginStep();

    try {
      const hero = this.hero;

      if (hero.dead) this.deathTime += dt;
      if (this.victory) this.victoryTime += dt;
      if (this.defeat) this.defeatTime += dt;

      this.terrain.ensureRange?.(
        hero.x - 2100,
        hero.x + 2800
      );

      this.setpieces.update(this, dt);

      this._syncMovingSurfaces();

      const title = this.mode === MODES.TITLE;

      if (title || this.victory) {
        this.heroController.update(
          this,
          {},
          dt
        );
      } else if (this.defeat) {
        this.heroController.update(
          this,
          {},
          dt
        );
      } else {
        this.heroController.update(
          this,
          command,
          dt
        );

        this.enemyDirector.update(
          this,
          dt
        );

        this.boss.update(this, dt);

        this._rebuildPhysics();

        this.combat.update(
          this,
          dt
        );

        this.handleProgression();
      }

      this._advanceEffects(dt);

      this.particles.update(
        dt,
        this.terrain
      );

      this._dispatchParticleEvents();
    } finally {
      this.entities.commit();
      this._stepping = false;
    }

    return this;
  }

  getWorldBounds() {
    return this.worldBounds ??
      this._computeWorldBounds();
  }

  getPlayerState() {
    if (!this.hero) return null;

    const hero = this.hero;

    return {
      id: hero.id,
      name: hero.name,

      x: hero.x,
      y: hero.y,
      vx: hero.vx,
      vy: hero.vy,

      facing: hero.facing,

      grounded: hero.grounded,
      crouching: hero.crouching,
      jumping: hero.jumping,

      supportId: hero.supportId,
      platformId: hero.platformId,

      health: hero.health,
      maxHealth: hero.maxHealth,

      lives: hero.lives,
      score: hero.score,

      chain: hero.chain,
      chainTimer: hero.chainTimer,

      invulnerability: hero.invulnerability,

      state: hero.state,
      dead: hero.dead,

      firing: hero.firing,
      fireCooldown: hero.fireCooldown,

      aimAngle: hero.aimAngle,
      aimTargetId: hero.aimTargetId,

      zoneId: this.zoneId,
      checkpointId: this.checkpointId,

      collider: getCollider(hero),

      stats: { ...hero.stats }
    };
  }

  getRenderState(alpha = 1) {
    if (!this.initialized) this.initialize();

    const t = saturate(alpha);

    const hero = interpolateEntity(
      this.hero,
      t
    );

    const enemies = [];
    const projectiles = [];
    const hazards = [];
    const pickups = [];
    const entityEffects = [];
    const actors = [hero];

    let boss = null;

    for (const entity of this.entities) {
      if (
        entity === this.hero ||
        entity.pendingRemoval ||
        entity.removed ||
        entity.active === false
      ) continue;

      if (entity.category === 'boss') {
        boss = interpolateEntity(entity, t);
        continue;
      }

      if (entity.visible === false) continue;

      const sampled = interpolateEntity(
        entity,
        t
      );

      switch (entity.category) {
        case 'enemy':
          enemies.push(sampled);
          actors.push(sampled);
          break;

        case 'projectile':
          projectiles.push(sampled);
          break;

        case 'hazard':
          hazards.push(sampled);
          break;

        case 'pickup':
          pickups.push(sampled);
          break;

        case 'effect':
          entityEffects.push(sampled);
          break;
      }
    }

    const cameraBounds = this.camera?.getVisibleBounds?.(
      317
    ) ?? null;

    const effects = this.particles.getRenderState(
      cameraBounds,
      t
    );

    effects.entities = entityEffects;

    const time = Math.max(
      0,
      this.time - (1 - t) * STEP
    );

    return {
      tick: this.tick,
      time,
      seconds: time,
      simulationTime: this.time,

      alpha: t,
      interpolationAlpha: t,

      seed: this.seed,

      mode: this.mode,
      paused: this.paused,
      directorActive: this.directorActive,

      zoneId: this.zoneId,
      zone: this.zone,
      zoneTime: this.zoneTime,

      checkpointId: this.checkpointId,

      worldBounds: this.worldBounds,

      hero,
      player: hero,

      enemies,
      actors,
      projectiles,
      hazards,
      pickups,

      boss,
      bossEntity: boss,

      beams: boss?.beams ?? [],

      effects,
      particles: effects,

      lights: this.particles.getLights(
        cameraBounds
      ),

      movingSurfaces: this._movingSurfaces,

      terrain: this.terrain,
      setpieces: this.setpieces,

      score: hero.score,
      lives: hero.lives,
      health: hero.health,
      maxHealth: hero.maxHealth,

      victory: this.victory,
      victoryTime: this.victoryTime,

      defeat: this.defeat,
      defeatTime: this.defeatTime
    };
  }

  getStateSummary() {
    return {
      seed: this.seed,

      tick: this.tick,
      time: this.time,

      mode: this.mode,
      paused: this.paused,
      directorActive: this.directorActive,

      zoneId: this.zoneId,
      zoneTime: this.zoneTime,

      checkpointId: this.checkpointId,

      hero: this.getPlayerState(),

      score: this.score,
      lives: this.lives,

      victory: this.victory,
      defeat: this.defeat,

      entities: this.entities.size,

      enemies: this.activeEnemies.length,
      projectiles: this.projectiles.length,
      hazards: this.hazards.length,
      pickups: this.pickups.length,

      particles: this.particles.count,

      boss: this.boss.entity
        ? {
          id: this.boss.entity.id,
          state: this.boss.entity.state,
          phase: this.boss.entity.phaseIndex,
          health: this.boss.health,
          maxHealth: this.boss.maxHealth,
          coreHealth: this.boss.entity.coreHealth,
          defeated: this.boss.defeated,
          heartExposed: this.boss.entity.heartExposed
        }
        : null,

      stats: { ...this.stats },

      combat: { ...this.combat.stats },
      enemyDirector: { ...this.enemyDirector.stats },
      bossStats: { ...this.boss.stats }
    };
  }

  snapshot() {
    if (this._stepping || this.entities.stepping) {
      throw new Error(
        'Snapshots require a completed simulation step'
      );
    }

    return {
      version: 1,

      seed: this.seed,
      initialized: this.initialized,

      tick: this.tick,
      time: this.time,
      elapsed: this.elapsed,

      mode: this.mode,
      previousMode: this.previousMode,

      directorActive: this.directorActive,

      suppressAutomaticWaves:
        this.suppressAutomaticWaves,

      paused: this.paused,

      zoneId: this.zoneId,
      zoneTime: this.zoneTime,
      zoneTick: this.zoneTick,

      checkpointId: this.checkpointId,

      checkpoint: cloneSimulationState(
        this.checkpoint
      ),

      worldBounds: {
        ...this.worldBounds
      },

      heroId: this.hero?.id ?? null,

      entities: this.entities.snapshot(),
      events: this.events.snapshot(),

      heroController:
        this.heroController?.snapshot() ?? null,

      enemyDirector:
        this.enemyDirector.snapshot(),

      boss: this.boss.snapshot(),

      combat: this.combat.snapshot(),

      particles: this.particles.snapshot(),

      setpieces: cloneSimulationState(
        this.setpieces.snapshot()
      ),

      sockets: snapshotSocketState(
        this.terrain
      ),

      victory: this.victory,
      defeat: this.defeat,

      victoryTime: this.victoryTime,
      defeatTime: this.defeatTime,
      deathTime: this.deathTime,

      deathHandled: this._deathHandled,
      bossRewarded: this._bossRewarded,

      processedSequence: this._processedSequence,

      progressX: this._progressX,

      visitedCheckpoints: Array.from(
        this.visitedCheckpoints
      ),

      visitedZones: Array.from(
        this.visitedZones
      ),

      activeEncounters: Array.from(
        this.activeEncounters
      ),

      lastCommand: cloneSimulationState(
        this._lastCommand
      ),

      stats: { ...this.stats }
    };
  }

  restore(snapshot) {
    if (
      !snapshot ||
      snapshot.version !== 1 ||
      !snapshot.entities ||
      !snapshot.heroController
    ) {
      throw new TypeError(
        'Invalid game simulation snapshot'
      );
    }

    if (this._stepping) {
      throw new Error(
        'Cannot restore during a simulation step'
      );
    }

    this.seed = snapshot.seed >>> 0;

    this._constructSystems();
    this._buildTerrain();

    this.tick = snapshot.tick ?? 0;
    this.time = snapshot.time ?? this.tick * STEP;
    this.elapsed = snapshot.elapsed ?? this.time;

    this.mode = snapshot.mode ?? MODES.PLAY;
    this.previousMode = snapshot.previousMode ??
      this.mode;

    this.paused = Boolean(snapshot.paused);

    this.directorActive = Boolean(
      snapshot.directorActive
    );

    this.suppressAutomaticWaves = Boolean(
      snapshot.suppressAutomaticWaves
    );

    this.zoneId = snapshot.zoneId ??
      ZONE_IDS.PLAINS;

    this.zone = zoneDefinition(this.zoneId);

    this.zoneTime = snapshot.zoneTime ?? 0;
    this.zoneTick = snapshot.zoneTick ?? 0;

    this.terrain.loadZone(this.zoneId);

    this.setpieces.initialize(this.zoneId);

    this.entities.restore(
      snapshot.entities
    );

    this.hero = this.entities.get(
      snapshot.heroId
    ) ?? this.entities.hero;

    if (!this.hero) {
      throw new Error(
        'Snapshot contains no player character'
      );
    }

    this.player = this.hero;

    this.terrain.ensureRange?.(
      this.hero.x - 2100,
      this.hero.x + 2800
    );

    this.setpieces.restore(
      cloneSimulationState(snapshot.setpieces)
    );

    restoreSocketState(
      this.terrain,
      snapshot.sockets
    );

    this._syncMovingSurfaces();

    this.worldBounds = snapshot.worldBounds
      ? { ...snapshot.worldBounds }
      : this._computeWorldBounds();

    this._zoneCheckpoints = checkpointList(
      this.zone
    );

    this.checkpointId = snapshot.checkpointId;

    this.checkpoint = cloneSimulationState(
      snapshot.checkpoint
    );

    this.heroController = new HeroController(
      this.hero
    );

    this.playerController = this.heroController;

    this.heroController.restore(
      snapshot.heroController,
      this.hero
    );

    this.enemyDirector.restore(
      snapshot.enemyDirector
    );

    this.enemyDirector._game = this;

    this.boss.restore(snapshot.boss, this);

    this.bossEntity = this.boss.entity;

    this.combat.restore(snapshot.combat, this);

    this.particles.restore(snapshot.particles);

    this.events.restore(snapshot.events);

    this._processedSequence =
      snapshot.processedSequence ?? -1;

    this.victory = Boolean(snapshot.victory);
    this.defeat = Boolean(snapshot.defeat);

    this.victoryTime = snapshot.victoryTime ?? 0;
    this.defeatTime = snapshot.defeatTime ?? 0;
    this.deathTime = snapshot.deathTime ?? 0;

    this._deathHandled = Boolean(
      snapshot.deathHandled
    );

    this._bossRewarded = Boolean(
      snapshot.bossRewarded
    );

    this._progressX = snapshot.progressX ??
      this.hero.x;

    this.visitedCheckpoints = new Set(
      snapshot.visitedCheckpoints ?? []
    );

    this.visitedZones = new Set(
      snapshot.visitedZones ?? []
    );

    this.activeEncounters = new Set(
      snapshot.activeEncounters ?? []
    );

    this._lastCommand = cloneSimulationState(
      snapshot.lastCommand ?? {}
    );

    this.stats = {
      ...this._createStats(),
      ...snapshot.stats
    };

    this.initialized = true;

    this._rebuildPhysics();

    return this;
  }

  reset() {
    if (this._stepping) {
      throw new Error(
        'Cannot reset during a simulation step'
      );
    }

    return this.newGame(this.seed);
  }
}

export function createGame(options = {}) {
  const game = new Game(options);

  if (options.initialize !== false) {
    game.initialize();
  }

  return game;
}