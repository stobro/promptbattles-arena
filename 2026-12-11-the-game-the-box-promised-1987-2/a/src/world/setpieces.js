import {
  TAU,
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  approach,
  wrap,
  hash32,
  createRng
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  ZONE_IDS,
  LANDMARKS,
  PLATFORM_PATHS,
  DESTRUCTIBLE_LAYOUTS,
  ARENA_LAYOUT,
  getZoneDefinition,
  getLandmark,
  samplePlatformPath
} from '../data/zones.js';

import {
  makeSurface,
  makeBuilding,
  setSurfacePosition,
  surfaceHeightAt
} from './terrain.js';

// Setpiece state is simulation-owned. Cached scenery supplies the original
// illustration; each moving or collapsing section has a separate transform.

const STEP = CLOCK.dt ?? 1 / 120;

function clone(value) {
  if (value === undefined || value === null) return value;

  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function list(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;

  if (value instanceof Map) {
    return Array.from(value.entries(), ([id, item]) => ({
      id,
      ...item
    }));
  }

  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([, item]) => item && typeof item === 'object')
      .map(([id, item]) => ({ id, ...item }));
  }

  return [];
}

function normalizedName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function eventName(key, fallback) {
  return EVENT_TYPES[key] ?? fallback;
}

function emit(game, type, payload = {}) {
  if (!game) return;

  if (typeof game.events?.emit === 'function') {
    game.events.emit(type, payload);
  } else if (typeof game.emit === 'function') {
    game.emit(type, payload);
  } else if (typeof game.eventQueue?.emit === 'function') {
    game.eventQueue.emit(type, payload);
  }
}

function positionOf(entity) {
  const p = entity?.transform ?? entity?.position ?? entity ?? {};

  return {
    x: p.x ?? entity?.x ?? 0,
    y: p.y ?? entity?.y ?? 0
  };
}

function pathDefinition(pathId) {
  if (!pathId) return null;

  if (typeof pathId === 'object') return pathId;

  if (Array.isArray(PLATFORM_PATHS)) {
    return PLATFORM_PATHS.find(path => path.id === pathId) ?? null;
  }

  return PLATFORM_PATHS[pathId] ??
    list(PLATFORM_PATHS).find(path => path.id === pathId) ??
    null;
}

function sampledPath(platform, time) {
  const pathId = platform.pathId ??
    (typeof platform.path === 'string' ? platform.path : null) ??
    platform.id;

  const path = platform.pathSpec ??
    pathDefinition(pathId) ??
    (typeof platform.path === 'object' ? platform.path : null);

  if (pathDefinition(pathId)) {
    const sampled = samplePlatformPath(pathId, time);

    if (sampled && Number.isFinite(sampled.x) && Number.isFinite(sampled.y)) {
      return sampled;
    }

    if (Array.isArray(sampled) && sampled.length >= 2) {
      return { x: sampled[0], y: sampled[1] };
    }
  }

  if (path) {
    const points = path.points ??
      path.nodes ??
      path.waypoints ??
      [path.from ?? path.start, path.to ?? path.end].filter(Boolean);

    if (points.length >= 2) {
      const duration = Math.max(
        0.001,
        path.period ?? path.duration ?? platform.period ?? 5.4
      );

      const looping = path.loop === true && path.pingPong !== true;

      let phase = wrap(time / duration + (path.phase ?? 0), 1);

      if (!looping) {
        phase = phase < 0.5 ? phase * 2 : (1 - phase) * 2;
      }

      const segments = looping ? points.length : points.length - 1;
      const scaled = phase * segments;
      const index = Math.min(segments - 1, Math.floor(scaled));

      const a = points[index];
      const b = points[(index + 1) % points.length];

      const raw = scaled - index;
      const t = path.linear ? raw : smootherstep(0, 1, raw);

      return {
        x: lerp(a.x ?? a[0], b.x ?? b[0], t),
        y: lerp(a.y ?? a[1], b.y ?? b[1], t),
        phase,
        segment: index
      };
    }

    const x = path.x ?? path.centerX ?? platform.baseX;
    const y = path.y ?? path.baseY ?? platform.baseY;
    const duration = Math.max(0.001, path.period ?? 5.4);

    const phase = time / duration * TAU + (path.phase ?? 0);

    return {
      x: x + Math.sin(phase) * (path.amplitudeX ?? path.travelX ?? 0),
      y: y + Math.sin(phase) * (path.amplitudeY ?? path.travelY ?? 0),
      phase: wrap(phase / TAU, 1)
    };
  }

  return {
    x: platform.baseX ?? platform.x ?? 0,
    y: platform.baseY ?? platform.y ?? 0,
    phase: 0
  };
}

export function getLiftVelocity(platform, time = 0) {
  if (!platform || platform.paused || platform.enabled === false) {
    return { x: 0, y: 0, vx: 0, vy: 0 };
  }

  const epsilon = 1 / 480;
  const speed = platform.speedMultiplier ?? 1;

  const p0 = sampledPath(platform, time - epsilon);
  const p1 = sampledPath(platform, time + epsilon);

  const vx = (p1.x - p0.x) / (epsilon * 2) * speed;
  const vy = (p1.y - p0.y) / (epsilon * 2) * speed;

  return { x: vx, y: vy, vx, vy };
}

export function getHatchSocket(building, progress = 1) {
  if (!building) return null;

  const source = building.socket ??
    building.hatchSocket ??
    building.hatch ??
    {};

  const exposure = saturate(progress);

  const width = building.width ?? 160;
  const height = building.height ?? 90;

  const x = source.worldX ??
    building.socketX ??
    (
      source.local
        ? (building.x ?? 0) + (source.x ?? 0)
        : source.x ?? (building.x ?? 0) + (source.offsetX ?? 0)
    );

  const baseY = source.worldY ??
    building.socketY ??
    (
      source.local
        ? (building.y ?? 0) + (source.y ?? 0)
        : source.y ??
          (building.y ?? 0) - height + (source.offsetY ?? 0)
    );

  const travel = source.travel ??
    building.hatchTravel ??
    Math.min(25, height * 0.16);

  const y = baseY + (1 - exposure) * travel;

  return {
    id: source.id ?? building.socketId ?? `${building.id}:socket`,
    buildingId: building.id,
    x,
    y,
    baseX: x,
    baseY,
    width: source.width ?? Math.min(width * 0.42, 91),
    height: source.height ?? 17,
    facing: source.facing ?? building.facing ?? -1,
    exposure,
    openness: exposure,
    active: exposure > 0.001,
    ready: exposure >= 0.94
  };
}

export function sampleCollapse(section = {}, age = 0) {
  const delay = section.delay ?? 0;
  const localTime = Math.max(0, age - delay);

  const duration = Math.max(0.01, section.duration ?? 1.47);
  const t = saturate(localTime / duration);

  const baseX = section.baseX ?? section.originX ?? section.x ?? 0;
  const baseY = section.baseY ?? section.originY ?? section.y ?? 0;

  const floorY = section.floorY ??
    section.groundY ??
    baseY + (section.drop ?? 100);

  const velocityX = section.velocityX ?? section.vx ?? 0;
  const velocityY = section.velocityY ?? section.vy ?? -25;

  const gravity = section.gravity ?? 790;
  const angularVelocity = section.angularVelocity ?? 0;

  const initialRotation = section.initialRotation ?? 0;

  if (age < delay) {
    return {
      x: baseX,
      y: baseY,
      rotation: initialRotation,
      opacity: 1,
      progress: 0,
      age: 0,
      started: false,
      landed: false,
      settled: false,
      visible: true,
      vx: 0,
      vy: 0
    };
  }

  const drop = Math.max(0, floorY - baseY);

  const discriminant = Math.max(
    0,
    velocityY * velocityY + 2 * gravity * drop
  );

  const hitTime = gravity > 0
    ? Math.max(0.01, (-velocityY + Math.sqrt(discriminant)) / gravity)
    : duration;

  const flightTime = Math.min(localTime, hitTime);

  const lean = smoothstep(0, 0.22, localTime);

  const landed = localTime >= hitTime;
  const afterHit = Math.max(0, localTime - hitTime);

  const bounceHeight = Math.min(
    section.bounceHeight ?? 13,
    drop * 0.17
  );

  const bounceDuration = section.bounceDuration ?? 0.29;

  const bounceT = saturate(afterHit / bounceDuration);

  const bounce = landed
    ? Math.sin(bounceT * Math.PI) * bounceHeight *
      (1 - bounceT * 0.63)
    : 0;

  const skid = landed
    ? velocityX * 0.16 * (1 - Math.exp(-afterHit * 5.7))
    : 0;

  const x = baseX + velocityX * flightTime + skid;

  const y = landed
    ? floorY - bounce
    : baseY + velocityY * flightTime +
      0.5 * gravity * flightTime * flightTime;

  const rotation = initialRotation +
    angularVelocity * flightTime * lean +
    (landed ? Math.sin(bounceT * Math.PI) * 0.061 : 0);

  const opacity = section.persistent
    ? 1
    : 1 - smoothstep(
      section.fadeStart ?? 0.72,
      1,
      t
    );

  return {
    x,
    y,
    rotation,
    opacity,
    progress: t,
    age: localTime,
    started: true,
    landed,
    settled: landed && afterHit >= bounceDuration,
    visible: opacity > 0.003,
    vx: landed ? velocityX * Math.exp(-afterHit * 5.7) : velocityX,
    vy: landed ? 0 : velocityY + gravity * flightTime
  };
}

function createPlatformState(surface, zoneId) {
  const pathId = surface.pathId ??
    (typeof surface.path === 'string' ? surface.path : surface.id);

  const path = pathDefinition(pathId) ??
    (typeof surface.path === 'object' ? surface.path : {});

  const x = surface.centerX ?? surface.x + surface.width * 0.5;
  const y = surface.top ?? surface.y;

  return {
    id: surface.id,
    platformId: surface.platformId ?? surface.id,
    surfaceId: surface.id,
    pathId,
    pathSpec: path,
    zoneId,
    kind: surface.kind ?? 'lift',
    type: surface.type ?? 'lift',
    x,
    y,
    baseX: x,
    baseY: y,
    prevX: x,
    prevY: y,
    centerX: x,
    centerY: y + surface.height * 0.5,
    left: surface.left,
    right: surface.right,
    top: surface.top,
    bottom: surface.bottom,
    width: surface.width,
    height: surface.height,
    vx: 0,
    vy: 0,
    dx: 0,
    dy: 0,
    elapsed: surface.timeOffset ?? path.timeOffset ?? 0,
    timeOffset: surface.timeOffset ?? path.timeOffset ?? 0,
    speedMultiplier: surface.speedMultiplier ?? path.speedMultiplier ?? 1,
    enabled: surface.enabled !== false,
    visible: surface.visible !== false,
    active: surface.active !== false,
    paused: surface.paused ?? false,
    triggered: !surface.requiresActivation,
    requiresActivation: Boolean(surface.requiresActivation),
    oneWay: surface.oneWay !== false,
    moving: true,
    phase: 0,
    direction: 1,
    material: surface.material ?? 'lift',
    seed: surface.seed ?? hash32(Math.floor(x) ^ 0x7a719),
    motor: 0,
    passengers: [],
    ridden: false,
    rideTime: 0,
    rideStarted: false,
    rideEnded: false,
    layer: surface.layer,
    surface
  };
}

function createHatchState(socket, building, zoneId) {
  const duration = socket.openDuration ??
    socket.duration ??
    building?.hatchDuration ??
    0.49;

  return {
    id: socket.hatchId ?? socket.id,
    socketId: socket.id,
    buildingId: socket.buildingId ?? building?.id ?? null,
    zoneId,
    kind: 'hatch',
    x: socket.x,
    y: socket.y,
    baseX: socket.baseX ?? socket.x,
    baseY: socket.baseY ?? socket.y,
    width: socket.width ?? 89,
    height: socket.height ?? 18,
    travel: socket.travel ?? 19,
    state: 'closed',
    progress: 0,
    prevProgress: 0,
    openness: 0,
    exposure: 0,
    target: 0,
    duration: Math.max(0.01, duration),
    closeDuration: Math.max(0.01, socket.closeDuration ?? duration * 0.79),
    time: 0,
    hold: 0,
    holdDuration: socket.holdDuration ?? 2.9,
    automatic: socket.automatic ?? false,
    triggerX: socket.triggerX,
    occupantId: null,
    active: true,
    enabled: true,
    visible: true,
    destroyed: false,
    seed: socket.seed ?? hash32(Math.floor(socket.x) ^ 0x8129)
  };
}

function createBuildingState(building, layout, zoneId, seed) {
  const health = layout?.health ??
    layout?.hp ??
    building.health ??
    building.hp ??
    9;

  return {
    id: building.id,
    buildingId: building.id,
    layoutId: layout?.id ?? null,
    zoneId,
    kind: building.kind,
    x: building.x,
    y: building.y,
    baseX: building.x,
    baseY: building.y,
    width: building.width,
    height: building.height,
    state: 'intact',
    age: 0,
    time: 0,
    health,
    maxHealth: health,
    hp: health,
    maxHp: health,
    damage: 0,
    damageRatio: 0,
    hitFlash: 0,
    collapseProgress: 0,
    collapseDuration: layout?.duration ??
      layout?.collapseDuration ??
      2.31,
    collapseDelay: layout?.delay ?? 0,
    destructible: Boolean(layout || building.destructible),
    destroyed: false,
    collapsing: false,
    collapsed: false,
    visible: building.visible !== false,
    active: true,
    sections: [],
    burstSchedule: [],
    surfaceIds: [
      ...(layout?.surfaceIds ?? building.surfaceIds ?? [])
    ],
    seed: building.seed ?? hash32(seed ^ Math.floor(building.x)),
    triggerX: layout?.triggerX ??
      layout?.activationX ??
      building.triggerX,
    layout: layout ? clone(layout) : null
  };
}

function createObservatoryState(terrain, zoneId) {
  const arena = ARENA_LAYOUT ?? {};

  const spec = arena.observatory ??
    arena.dome ??
    arena.building ??
    {};

  const district = terrain.getDistrict(zoneId);

  const building = district?.buildings.find(item => {
    const name = normalizedName(`${item.id} ${item.kind}`);

    return name.includes('observatory') ||
      name.includes('bossdome') ||
      name.includes('greatdome');
  });

  const groundY = arena.groundY ??
    arena.floorY ??
    building?.y ??
    district?.groundY ??
    0;

  const x = spec.x ??
    spec.centerX ??
    arena.bossX ??
    arena.boss?.x ??
    arena.centerX ??
    building?.x ??
    (
      district
        ? (district.bounds.left + district.bounds.right) * 0.5
        : 0
    );

  const y = spec.y ?? spec.baseY ?? building?.y ?? groundY;

  const width = spec.width ?? building?.width ?? 622;
  const height = spec.height ?? building?.height ?? 241;

  return {
    ...spec,
    id: building?.id ?? spec.id ?? 'observatory',
    buildingId: building?.id ?? spec.id ?? 'observatory',
    zoneId,
    kind: 'observatory',
    type: 'observatory',
    x,
    y,
    baseX: x,
    baseY: y,
    groundY,
    width,
    height,
    radius: width * 0.5,
    state: 'closed',
    age: 0,
    time: 0,
    progress: 0,
    prevProgress: 0,
    openness: 0,
    openProgress: 0,
    split: 0,
    separation: 0,
    lift: 0,
    vibration: 0,
    heat: 0,
    active: true,
    enabled: true,
    visible: true,
    opening: false,
    opened: false,
    duration: spec.openDuration ??
      arena.openDuration ??
      arena.domeOpenDuration ??
      2.16,
    maxSeparation: spec.maxSeparation ?? width * 0.36,
    seed: spec.seed ?? 0x871914,
    left: {
      side: -1,
      x,
      y,
      offsetX: 0,
      offsetY: 0,
      rotation: 0
    },
    right: {
      side: 1,
      x,
      y,
      offsetX: 0,
      offsetY: 0,
      rotation: 0
    },
    emitted: []
  };
}

function buildCollapseSections(state) {
  const layout = state.layout ?? {};

  const supplied = Array.isArray(layout.sections)
    ? layout.sections
    : [];

  const count = Math.max(
    3,
    supplied.length ||
      (
        Number.isFinite(layout.sections)
          ? layout.sections
          : layout.sectionCount ?? layout.tiers ?? 7
      )
  );

  const rng = createRng(state.seed ^ 0xca771);

  const sections = [];
  const baseHeight = state.height / count;

  for (let i = 0; i < count; i++) {
    const item = supplied[i] ?? {};
    const u = i / Math.max(1, count - 1);

    const width = item.width ??
      state.width * lerp(0.98, 0.43, u);

    const height = item.height ??
      baseHeight * rng.range(0.91, 1.11);

    const baseX = item.x ??
      state.baseX + (item.offsetX ?? 0);

    const baseY = item.y ??
      state.baseY - i * baseHeight + (item.offsetY ?? 0);

    const direction = item.direction ??
      (i % 2 === 0 ? -1 : 1);

    const delay = item.delay ??
      state.collapseDelay + i * 0.079;

    sections.push({
      ...item,
      id: item.id ?? `${state.id}:section:${i}`,
      buildingId: state.id,
      zoneId: state.zoneId,
      index: i,
      kind: item.kind ?? 'towerSection',
      baseX,
      baseY,
      originX: baseX,
      originY: baseY,
      x: baseX,
      y: baseY,
      prevX: baseX,
      prevY: baseY,
      width,
      height,
      floorY: item.floorY ??
        state.baseY - Math.min(14, i * 1.4),
      velocityX: item.velocityX ??
        direction * rng.range(21, 89) * (0.47 + u),
      velocityY: item.velocityY ?? rng.range(-89, -19),
      gravity: item.gravity ?? rng.range(653, 838),
      angularVelocity: item.angularVelocity ??
        direction * rng.range(0.19, 0.67),
      rotation: 0,
      prevRotation: 0,
      initialRotation: 0,
      delay,
      duration: item.duration ??
        Math.max(0.77, state.collapseDuration - delay),
      bounceHeight: item.bounceHeight ?? rng.range(4, 17),
      material: item.material ?? layout.material ?? 'ivory',
      seed: hash32(state.seed ^ Math.imul(i + 1, 0x4491)),
      persistent: item.persistent ?? i < 2,
      opacity: 1,
      active: true,
      visible: true,
      started: false,
      landed: false,
      impactEmitted: false,
      state: 'attached'
    });
  }

  return sections;
}

function intersectsBounds(object, bounds) {
  const left = bounds.left ?? bounds.minX ?? bounds.x ?? -Infinity;
  const top = bounds.top ?? bounds.minY ?? bounds.y ?? -Infinity;

  const right = bounds.right ?? bounds.maxX ??
    (Number.isFinite(bounds.width) ? left + bounds.width : Infinity);

  const bottom = bounds.bottom ?? bounds.maxY ??
    (Number.isFinite(bounds.height) ? top + bounds.height : Infinity);

  const width = object.width ?? object.radius * 2;
  const height = object.height ?? object.radius * 2;

  const w = finite(width, 80);
  const h = finite(height, 80);

  const x = object.x ?? 0;
  const y = object.y ?? 0;

  return x + w * 0.65 >= left &&
    x - w * 0.65 <= right &&
    y + h * 0.25 >= top &&
    y - h * 1.2 <= bottom;
}

function serializePlatform(platform) {
  const {
    surface,
    pathSpec,
    ...state
  } = platform;

  return clone(state);
}

function lookupLayout(building, district) {
  const records = district?.destructibles ?? [];

  return records.find(layout =>
    layout.id === building.id ||
    layout.buildingId === building.id ||
    layout.landmarkId === building.id ||
    layout.targetId === building.id ||
    building.destructibleId === layout.id
  ) ?? (
    typeof building.destructible === 'object'
      ? building.destructible
      : null
  );
}

export class SetpieceSystem {
  constructor(terrain, seed = GAME.seed) {
    this.terrain = terrain;
    this.seed = seed >>> 0;

    this.zoneId = null;
    this.definition = null;
    this.district = null;

    this.time = 0;
    this.zoneTime = 0;
    this.tick = 0;

    this.platforms = new Map();
    this.hatches = new Map();
    this.buildings = new Map();
    this.cascades = new Map();

    this.activations = new Map();
    this.triggered = new Set();

    this.rubble = [];
    this.sections = [];

    this.observatory = null;

    this._pending = [];
    this._surfaceDefaults = new Map();
    this._buildingDefaults = new Map();
    this._initializedZones = new Set();

    this._game = null;
  }

  initialize(zoneId = this.terrain?.currentZoneId ?? ZONE_IDS.PLAINS) {
    if (!this.terrain) {
      throw new Error('SetpieceSystem requires a Terrain instance');
    }

    if (!this.terrain._built) this.terrain.build();

    const district = this.terrain.getDistrict(zoneId);

    if (!district) {
      throw new RangeError(`Unknown setpiece zone: ${zoneId}`);
    }

    this.zoneId = district.id;
    this.definition = district.zone;
    this.district = district;
    this.zoneTime = 0;

    for (const surface of district.surfaces) {
      if (!this._surfaceDefaults.has(surface.id)) {
        this._surfaceDefaults.set(surface.id, clone(surface));
      }

      if (!surface.moving || this.platforms.has(surface.id)) continue;

      const platform = createPlatformState(surface, district.id);

      this.platforms.set(platform.id, platform);
    }

    for (const building of district.buildings) {
      if (!this._buildingDefaults.has(building.id)) {
        this._buildingDefaults.set(building.id, {
          state: building.state,
          active: building.active,
          visible: building.visible,
          opacity: building.opacity,
          x: building.x,
          y: building.y
        });
      }

      if (this.buildings.has(building.id)) continue;

      const layout = lookupLayout(building, district);

      const state = createBuildingState(
        building,
        layout,
        district.id,
        this.seed
      );

      this.buildings.set(state.id, state);
    }

    for (const socket of district.sockets) {
      const liveSocket = this.terrain.getSocket(socket.id) ?? socket;

      const building = this.terrain.getBuilding(liveSocket.buildingId);

      const state = createHatchState(liveSocket, building, district.id);

      if (!this.hatches.has(state.id)) {
        this.hatches.set(state.id, state);
      }
    }

    if (district.id === ZONE_IDS.ARENA && !this.observatory) {
      this.observatory = createObservatoryState(
        this.terrain,
        district.id
      );

      if (!this.terrain.getBuilding(this.observatory.id)) {
        const building = makeBuilding({
          ...this.observatory,
          landmark: true,
          depth: 1,
          parallax: 1,
          depthBand: 'near'
        }, this.seed);

        this.terrain.addBuilding(building);
        district.buildings.push(building);
      }
    }

    this._initializedZones.add(district.id);

    this._synchronizeArchitecture();

    return this;
  }

  _synchronizeArchitecture() {
    for (const state of this.buildings.values()) {
      const building = this.terrain.getBuilding(state.id);

      if (!building) continue;

      building.state = state.state;
      building.health = state.health;
      building.maxHealth = state.maxHealth;
      building.damage = state.damage;
      building.damageRatio = state.damageRatio;
      building.hitFlash = state.hitFlash;
      building.collapseProgress = state.collapseProgress;
      building.collapsing = state.collapsing;
      building.collapsed = state.collapsed;
      building.destroyed = state.destroyed;
      building.visible = state.visible;
      building.active = state.active;
      building.sections = state.sections;
      building.collapseSections = state.sections;
      building.setpieceState = state;

      if (state.collapsing || state.collapsed) {
        building.opacity = state.collapsed
          ? 0
          : 1 - smoothstep(0, 0.17, state.collapseProgress);
      }
    }

    for (const hatch of this.hatches.values()) {
      const socket = this.terrain.getSocket(hatch.socketId);

      if (socket) {
        socket.exposure = hatch.exposure;
        socket.openness = hatch.openness;
        socket.occupied = hatch.occupantId !== null;
        socket.occupantId = hatch.occupantId;
        socket.active = hatch.active && !hatch.destroyed;
      }

      const building = this.terrain.getBuilding(hatch.buildingId);

      if (building) {
        building.hatchProgress = hatch.openness;
        building.hatchOpen = hatch.openness;
        building.hatchState = hatch;

        if (!Array.isArray(building.liveHatches)) {
          building.liveHatches = [];
        }

        const index = building.liveHatches.findIndex(item => item.id === hatch.id);

        if (index < 0) building.liveHatches.push(hatch);
        else building.liveHatches[index] = hatch;
      }
    }

    if (this.observatory) {
      const state = this.observatory;
      const building = this.terrain.getBuilding(state.buildingId);

      if (building) {
        building.state = state.state;
        building.openness = state.openness;
        building.openProgress = state.openProgress;
        building.domeOpen = state.openness;
        building.split = state.split;
        building.separation = state.separation;
        building.leftHalf = state.left;
        building.rightHalf = state.right;
        building.observatoryState = state;
      }
    }
  }

  _resolveHatch(id) {
    if (this.hatches.has(id)) return this.hatches.get(id);

    for (const hatch of this.hatches.values()) {
      if (
        hatch.socketId === id ||
        hatch.buildingId === id
      ) return hatch;
    }

    return null;
  }

  _resolveBuilding(id) {
    if (this.buildings.has(id)) return this.buildings.get(id);

    for (const state of this.buildings.values()) {
      if (
        state.layoutId === id ||
        state.layout?.landmarkId === id ||
        state.layout?.buildingId === id
      ) return state;
    }

    return null;
  }

  _findCollapseTarget() {
    const candidates = Array.from(this.buildings.values()).filter(
      item => item.zoneId === this.zoneId && !item.destroyed
    );

    return candidates.find(item =>
      item.destructible &&
      normalizedName(`${item.id}${item.kind}`).includes('tower')
    ) ??
      candidates.find(item => item.destructible) ??
      candidates.find(item =>
        normalizedName(item.kind).includes('tower')
      ) ??
      null;
  }

  activate(id, parameters = {}) {
    if (typeof id === 'object') {
      parameters = { ...id, ...parameters };
      id = id.id ?? id.type ?? id.kind;
    }

    if (!id) return false;

    const action = parameters.action ??
      parameters.type ??
      parameters.kind ??
      id;

    const name = normalizedName(action);
    const targetId = parameters.targetId ??
      parameters.buildingId ??
      parameters.platformId ??
      parameters.socketId ??
      id;

    const activation = {
      id,
      action,
      targetId,
      parameters: { ...parameters },
      time: this.time,
      zoneId: this.zoneId,
      active: true
    };

    this.activations.set(id, activation);

    const platform = this.getPlatform(targetId);

    if (platform) {
      platform.triggered = true;

      if (name.includes('pause') || name.includes('stop')) {
        platform.paused = true;
      } else {
        platform.paused = false;
        platform.enabled = parameters.enabled ?? true;
      }

      if (Number.isFinite(parameters.time)) {
        platform.elapsed = parameters.time;
      }

      if (Number.isFinite(parameters.timeOffset)) {
        platform.elapsed = parameters.timeOffset;
      }

      if (Number.isFinite(parameters.speedMultiplier)) {
        platform.speedMultiplier = parameters.speedMultiplier;
      }

      if (parameters.reverse) {
        platform.speedMultiplier *= -1;
      }

      return true;
    }

    const hatch = this._resolveHatch(targetId);

    if (
      hatch &&
      !name.includes('collapse') &&
      !name.includes('destroy')
    ) {
      if (hatch.destroyed) return false;

      const close = parameters.open === false ||
        name.includes('close') ||
        name.includes('retract');

      hatch.target = close ? 0 : 1;
      hatch.state = close ? 'closing' : 'opening';
      hatch.time = 0;

      hatch.hold = parameters.hold ??
        parameters.duration ??
        hatch.holdDuration;

      hatch.automatic = parameters.automatic ?? hatch.automatic;

      if (parameters.occupantId !== undefined) {
        hatch.occupantId = parameters.occupantId;
      }

      return true;
    }

    if (
      name.includes('observatory') ||
      name.includes('splitdome') ||
      name.includes('opendome') ||
      name.includes('bossrise') ||
      name.includes('bossentrance')
    ) {
      return this.openObservatory(this._game);
    }

    if (
      name.includes('cascade') ||
      name.includes('chain') ||
      name.includes('stairfire')
    ) {
      return Boolean(this.startCascade(
        parameters.cascadeId ?? targetId,
        this._game,
        parameters
      ));
    }

    if (
      name.includes('collapse') ||
      name.includes('demolish') ||
      name.includes('breaktower') ||
      name.includes('falltower')
    ) {
      return this.collapseTower(targetId, this._game);
    }

    const building = this._resolveBuilding(targetId);

    if (building && building.destructible) {
      return this.collapseTower(building.id, this._game);
    }

    this._pending.push(activation);

    return true;
  }

  triggerAt(x, game = this._game) {
    if (!Number.isFinite(x)) return;

    for (const building of this.buildings.values()) {
      if (building.zoneId !== this.zoneId) continue;
      if (building.destroyed || building.collapsing) continue;
      if (!Number.isFinite(building.triggerX)) continue;

      const key = `building:${building.id}`;

      if (this.triggered.has(key) || x < building.triggerX) continue;

      this.triggered.add(key);

      if (building.layout?.cascade) {
        this.startCascade(building.id, game, building.layout);
      } else if (building.destructible) {
        this.collapseTower(building.id, game);
      }
    }

    for (const hatch of this.hatches.values()) {
      if (hatch.zoneId !== this.zoneId || hatch.destroyed) continue;
      if (!Number.isFinite(hatch.triggerX)) continue;

      const key = `hatch:${hatch.id}`;

      if (this.triggered.has(key) || x < hatch.triggerX) continue;

      this.triggered.add(key);

      this.activate(hatch.id, {
        action: 'openHatch',
        automatic: true
      });
    }

    const authored = this.definition?.triggers ??
      this.definition?.setpieces ??
      this.definition?.events ??
      [];

    const triggers = Array.isArray(authored) ? authored : list(authored);

    for (let i = 0; i < triggers.length; i++) {
      const trigger = triggers[i];

      if (!trigger || typeof trigger !== 'object') continue;

      const threshold = trigger.triggerX ??
        trigger.activationX ??
        trigger.atX ??
        trigger.x;

      if (!Number.isFinite(threshold) || x < threshold) continue;

      const id = trigger.id ?? `${this.zoneId}:trigger:${i}`;

      if (this.triggered.has(id)) continue;

      this.triggered.add(id);

      this.activate(
        trigger.targetId ??
          trigger.setpieceId ??
          id,
        trigger
      );
    }

    if (this.zoneId === ZONE_IDS.ARENA && this.observatory) {
      const triggerX = ARENA_LAYOUT.triggerX ??
        ARENA_LAYOUT.bossTriggerX ??
        ARENA_LAYOUT.activationX;

      if (
        Number.isFinite(triggerX) &&
        x >= triggerX &&
        !this.observatory.opening &&
        !this.observatory.opened
      ) {
        this.openObservatory(game);
      }
    }
  }

  movePlatforms(game, dt = STEP) {
    const hero = game?.hero ?? game?.player;

    for (const platform of this.platforms.values()) {
      const surface = platform.surface ??
        this.terrain.getSurface(platform.surfaceId);

      if (!surface) continue;

      platform.surface = surface;

      platform.prevX = platform.x;
      platform.prevY = platform.y;

      const moving = platform.enabled &&
        !platform.paused &&
        platform.active &&
        (!platform.requiresActivation || platform.triggered);

      if (moving) {
        platform.elapsed += dt * platform.speedMultiplier;
      }

      const sample = moving
        ? sampledPath(platform, platform.elapsed)
        : { x: platform.x, y: platform.y, phase: platform.phase };

      platform.x = finite(sample.x, platform.x);
      platform.y = finite(sample.y, platform.y);

      platform.centerX = platform.x;
      platform.centerY = platform.y + platform.height * 0.5;

      platform.dx = platform.x - platform.prevX;
      platform.dy = platform.y - platform.prevY;

      platform.vx = dt > 0 ? platform.dx / dt : 0;
      platform.vy = dt > 0 ? platform.dy / dt : 0;

      platform.left = platform.x - platform.width * 0.5;
      platform.right = platform.x + platform.width * 0.5;
      platform.top = platform.y;
      platform.bottom = platform.y + platform.height;

      platform.phase = sample.phase ??
        sample.progress ??
        wrap(platform.elapsed / (platform.pathSpec?.period ?? 5.4), 1);

      platform.direction = Math.sign(
        Math.abs(platform.vx) > Math.abs(platform.vy)
          ? platform.vx
          : platform.vy
      ) || platform.direction;

      const motorTarget = Math.min(
        1,
        Math.hypot(platform.vx, platform.vy) / 121
      );

      platform.motor = approach(
        platform.motor,
        motorTarget,
        dt * 4.7
      );

      setSurfacePosition(
        surface,
        platform.left,
        platform.top,
        dt
      );

      surface.active = platform.active;
      surface.enabled = platform.enabled;
      surface.visible = platform.visible;
      surface.solid = platform.enabled && platform.active;

      surface.platformId = platform.id;

      const support = hero?.supportId ??
        hero?.groundSurfaceId ??
        hero?.platformId ??
        hero?.support?.id ??
        hero?.surfaceId;

      const riding = Boolean(
        hero &&
        hero.grounded !== false &&
        (
          support === platform.id ||
          support === platform.surfaceId ||
          support === platform.pathId
        )
      );

      if (riding) {
        platform.ridden = true;
        platform.rideTime += dt;

        if (!platform.rideStarted) {
          platform.rideStarted = true;
          platform.rideEnded = false;

          emit(
            game,
            eventName('PLATFORM_RIDE', 'platformRide'),
            {
              id: platform.id,
              platformId: platform.id,
              heroId: hero.id,
              x: platform.x,
              y: platform.y,
              phase: 'start'
            }
          );
        }

        platform.passengers = [hero.id];
      } else {
        platform.passengers.length = 0;

        if (platform.rideStarted && !platform.rideEnded) {
          platform.rideEnded = true;
          platform.rideStarted = false;

          emit(
            game,
            eventName('PLATFORM_EXIT', 'platformExit'),
            {
              id: platform.id,
              platformId: platform.id,
              x: platform.x,
              y: platform.y,
              rideTime: platform.rideTime,
              phase: 'end'
            }
          );
        }
      }
    }
  }

  updateHatches(game, dt = STEP) {
    for (const hatch of this.hatches.values()) {
      if (!hatch.active || !hatch.enabled || hatch.destroyed) continue;

      hatch.prevProgress = hatch.progress;
      hatch.time += dt;

      const occupant = hatch.occupantId !== null
        ? game?.entities?.get?.(hatch.occupantId)
        : null;

      if (occupant && !occupant.removed && !occupant.destroyed) {
        const state = occupant.ai?.state ?? occupant.state;

        if (
          state === 'retract' ||
          state === 'retracting' ||
          state === 'hidden' ||
          state === 'retreat'
        ) {
          hatch.target = 0;
        } else if (state !== 'dormant') {
          hatch.target = 1;
        }
      } else if (
        hatch.occupantId !== null &&
        game?.entities?.get &&
        hatch.time > 0.12
      ) {
        hatch.occupantId = null;

        if (hatch.automatic) hatch.target = 0;
      }

      const opening = hatch.target > hatch.progress;

      const duration = opening
        ? hatch.duration
        : hatch.closeDuration;

      hatch.progress = approach(
        hatch.progress,
        hatch.target,
        dt / Math.max(0.01, duration)
      );

      hatch.openness = smootherstep(0, 1, hatch.progress);
      hatch.exposure = hatch.openness;

      if (hatch.progress > 0 && hatch.prevProgress === 0) {
        emit(
          game,
          eventName('HATCH_OPEN', 'hatchOpen'),
          {
            id: hatch.id,
            socketId: hatch.socketId,
            buildingId: hatch.buildingId,
            x: hatch.x,
            y: hatch.y,
            duration: hatch.duration
          }
        );
      }

      if (hatch.progress >= 1) {
        if (hatch.state !== 'open') {
          hatch.state = 'open';
          hatch.time = 0;
        }

        if (hatch.automatic && hatch.occupantId === null) {
          hatch.hold -= dt;

          if (hatch.hold <= 0) hatch.target = 0;
        }
      } else if (hatch.progress <= 0) {
        if (hatch.state === 'closing') {
          emit(
            game,
            eventName('HATCH_CLOSE', 'hatchClose'),
            {
              id: hatch.id,
              socketId: hatch.socketId,
              x: hatch.x,
              y: hatch.y
            }
          );
        }

        hatch.state = 'closed';
      } else {
        hatch.state = opening ? 'opening' : 'closing';
      }

      const socket = this.terrain.getSocket(hatch.socketId);

      if (socket) {
        socket.exposure = hatch.exposure;
        socket.openness = hatch.openness;
        socket.occupied = hatch.occupantId !== null;
        socket.occupantId = hatch.occupantId;
        socket.hatchState = hatch.state;
        socket.ready = hatch.openness > 0.94;
      }
    }
  }

  collapseTower(id, game = this._game) {
    let state = this._resolveBuilding(id);

    if (!state) {
      const landmark = getLandmark(id);

      if (landmark) {
        let building = this.terrain.getBuilding(landmark.id);

        if (!building) {
          building = this.terrain.addBuilding(
            makeBuilding(landmark, this.seed)
          );
        }

        state = createBuildingState(
          building,
          lookupLayout(building, this.district),
          this.zoneId,
          this.seed
        );

        this.buildings.set(state.id, state);
      }
    }

    if (!state) state = this._findCollapseTarget();

    if (!state) {
      const hero = positionOf(game?.hero ?? game?.player);

      const x = hero.x - 153;
      const ground = this.terrain.groundAt(x);

      const building = makeBuilding({
        id: id ?? `${this.zoneId}:collapse-tower`,
        kind: 'steppedTower',
        zoneId: this.zoneId,
        x,
        y: Number.isFinite(ground) ? ground : this.terrain.groundY,
        width: 207,
        height: 331,
        steps: 7,
        destructible: true,
        landmark: true,
        depth: 1,
        parallax: 1
      }, this.seed);

      this.terrain.addBuilding(building);

      state = createBuildingState(
        building,
        { duration: 2.31, sectionCount: 7 },
        this.zoneId,
        this.seed
      );

      this.buildings.set(state.id, state);
    }

    if (state.collapsing || state.collapsed || state.destroyed) {
      return false;
    }

    state.state = 'collapsing';
    state.collapsing = true;
    state.destructible = true;
    state.health = 0;
    state.hp = 0;
    state.damage = 1;
    state.damageRatio = 1;
    state.age = 0;
    state.time = 0;
    state.collapseProgress = 0;

    state.sections = buildCollapseSections(state);

    this.sections.push(...state.sections);

    const rng = createRng(state.seed ^ 0x32371);

    const burstCount = Math.max(4, Math.min(13, state.sections.length + 2));

    state.burstSchedule = [];

    for (let i = 0; i < burstCount; i++) {
      const u = i / Math.max(1, burstCount - 1);

      state.burstSchedule.push({
        id: `${state.id}:collapse-burst:${i}`,
        at: 0.045 + u * state.collapseDuration * 0.79,
        x: state.baseX + rng.range(-0.37, 0.37) * state.width,
        y: state.baseY - state.height * (0.89 - u * 0.77),
        radius: rng.range(31, 67) * (1 + u * 0.23),
        seed: hash32(state.seed ^ Math.imul(i + 1, 0x8191)),
        emitted: false
      });
    }

    for (const hatch of this.hatches.values()) {
      if (hatch.buildingId !== state.id) continue;

      hatch.destroyed = true;
      hatch.active = false;
      hatch.target = 0;
      hatch.state = 'destroyed';

      const socket = this.terrain.getSocket(hatch.socketId);

      if (socket) {
        socket.active = false;
        socket.occupied = false;
      }
    }

    emit(
      game,
      eventName('TOWER_COLLAPSE', 'towerCollapse'),
      {
        id: state.id,
        buildingId: state.id,
        x: state.x,
        y: state.y - state.height * 0.47,
        position: {
          x: state.x,
          y: state.y - state.height * 0.47
        },
        width: state.width,
        height: state.height,
        duration: state.collapseDuration,
        seed: state.seed,
        sections: state.sections.map(section => ({
          id: section.id,
          x: section.x,
          y: section.y,
          width: section.width,
          height: section.height,
          delay: section.delay
        }))
      }
    );

    this._synchronizeArchitecture();

    return true;
  }

  _emitBurst(game, burst, owner, options = {}) {
    const payload = {
      id: burst.id,
      sourceId: owner,
      sourceType: 'architecture',
      x: burst.x,
      y: burst.y,
      origin: { x: burst.x, y: burst.y },
      position: { x: burst.x, y: burst.y },
      radius: burst.radius,
      maxRadius: burst.radius,
      duration: burst.duration ?? options.duration ?? 0.95,
      lifetime: burst.lifetime ?? options.lifetime ?? 0.95,
      seed: burst.seed,
      color: '#ff822a',
      ground: options.ground ?? false,
      damaging: false,
      decorative: true,
      intensity: options.intensity ?? 1,
      layer: options.layer ?? 'back'
    };

    emit(game, eventName('EXPLOSION', 'explosion'), payload);

    return payload;
  }

  _updateCollapses(game, dt) {
    for (const state of this.buildings.values()) {
      state.hitFlash = Math.max(0, state.hitFlash - dt);

      if (!state.collapsing) continue;

      state.age += dt;
      state.time = state.age;

      state.collapseProgress = saturate(
        state.age / Math.max(0.01, state.collapseDuration)
      );

      for (const burst of state.burstSchedule) {
        if (burst.emitted || state.age < burst.at) continue;

        burst.emitted = true;

        this._emitBurst(game, burst, state.id, {
          lifetime: 0.87,
          intensity: 0.87
        });
      }

      for (const section of state.sections) {
        section.prevX = section.x;
        section.prevY = section.y;
        section.prevRotation = section.rotation;

        const sample = sampleCollapse(section, state.age);

        Object.assign(section, sample);

        section.state = sample.settled
          ? 'settled'
          : sample.landed
            ? 'impact'
            : sample.started
              ? 'falling'
              : 'attached';

        if (sample.landed && !section.impactEmitted) {
          section.impactEmitted = true;

          emit(
            game,
            eventName('STRUCTURE_IMPACT', 'structureImpact'),
            {
              id: section.id,
              buildingId: state.id,
              x: section.x,
              y: section.y,
              width: section.width,
              height: section.height,
              seed: section.seed,
              intensity: clamp(section.width / 180, 0.31, 1.2),
              material: section.material
            }
          );

          if (section.index % 2 === 0) {
            this._emitBurst(game, {
              id: `${section.id}:impact`,
              x: section.x,
              y: section.floorY,
              radius: clamp(section.width * 0.39, 29, 79),
              seed: section.seed ^ 0x619
            }, state.id, {
              ground: true,
              lifetime: 0.79
            });
          }
        }
      }

      if (state.collapseProgress >= 0.16) {
        for (const surfaceId of state.surfaceIds) {
          this.terrain.removeSurface(surfaceId);
        }

        for (const surface of this.terrain.surfaces) {
          if (
            surface.buildingId === state.id &&
            surface.destructible !== false
          ) {
            this.terrain.removeSurface(surface.id);
          }
        }
      }

      if (state.collapseProgress >= 1) {
        state.collapsing = false;
        state.collapsed = true;
        state.destroyed = true;
        state.state = 'collapsed';
        state.visible = false;

        const permanent = state.sections.filter(section =>
          section.persistent
        );

        for (const section of permanent) {
          const settled = sampleCollapse(
            section,
            state.collapseDuration + 5
          );

          Object.assign(section, settled);

          section.visible = true;
          section.state = 'rubble';

          this.rubble.push({
            ...section,
            id: `${section.id}:rubble`,
            kind: 'rubble',
            type: 'rubble',
            sourceType: 'architecture',
            persistent: true,
            opacity: 0.91
          });
        }

        for (const section of state.sections) {
          section.visible = false;
          section.active = false;
        }

        emit(
          game,
          eventName('TOWER_DESTROYED', 'towerDestroyed'),
          {
            id: state.id,
            buildingId: state.id,
            x: state.x,
            y: state.y,
            seed: state.seed
          }
        );
      }
    }

    this.sections = this.sections.filter(section =>
      section.active !== false
    );
  }

  startCascade(id, game = this._game, parameters = {}) {
    const key = id ?? `${this.zoneId}:cascade`;

    const existing = this.cascades.get(key);

    if (existing) return existing;

    const state = this._resolveBuilding(key);
    const layout = state?.layout ?? {};

    const definition = this.definition ?? {};
    const authored = parameters.points ??
      parameters.bursts ??
      layout.cascadePoints ??
      layout.bursts ??
      definition.cascade?.points ??
      definition.cascadePoints;

    const route = this.terrain.getRoute(this.zoneId);
    const hero = positionOf(game?.hero ?? game?.player);

    const surfaces = (this.district?.surfaces ?? [])
      .filter(surface =>
        !surface.moving &&
        surface.walkable &&
        (
          surface.kind === 'step' ||
          surface.kind === 'stairs' ||
          surface.stepIndex !== undefined ||
          surface.material === 'tower'
        )
      )
      .sort((a, b) => a.left - b.left);

    let points;

    if (Array.isArray(authored) && authored.length) {
      points = authored.map(point => Array.isArray(point)
        ? { x: point[0], y: point[1] }
        : { ...point });
    } else if (surfaces.length >= 3) {
      points = surfaces.map(surface => ({
        x: surface.left + Math.min(surface.width * 0.32, 66),
        y: surface.top,
        surfaceId: surface.id
      }));
    } else if (route.length >= 3) {
      points = route.map(point => ({
        x: point.x,
        y: point.y,
        surfaceId: point.surfaceId
      }));
    } else {
      const count = parameters.count ?? 9;

      points = Array.from({ length: count }, (_, index) => {
        const x = hero.x - 109 + index * 88;
        const ground = this.terrain.groundAt(x);

        return {
          x,
          y: Number.isFinite(ground)
            ? ground
            : hero.y - index * 35
        };
      });
    }

    const interval = Math.max(
      0.056,
      parameters.interval ??
      layout.interval ??
      definition.cascade?.interval ??
      0.21
    );

    const startDelay = parameters.delay ?? 0;
    const seed = hash32(this.seed ^ Math.floor(hero.x) ^ 0x91173);

    const rng = createRng(seed);

    const schedule = points.map((point, index) => ({
      ...point,
      id: point.id ?? `${key}:burst:${index}`,
      index,
      at: point.at ?? point.time ?? startDelay + index * interval,
      radius: point.radius ??
        parameters.radius ??
        rng.range(45, 83),
      seed: point.seed ?? hash32(seed ^ (index + 1) * 0x7291),
      emitted: false
    }));

    schedule.sort((a, b) => a.at - b.at);

    const cascade = {
      id: key,
      zoneId: this.zoneId,
      age: 0,
      time: 0,
      index: 0,
      state: 'active',
      active: true,
      completed: false,
      seed,
      interval,
      schedule,
      damaging: parameters.damaging ?? false,
      duration: (schedule[schedule.length - 1]?.at ?? 0) + 0.97
    };

    this.cascades.set(key, cascade);

    emit(
      game,
      eventName('CASCADE_START', 'cascadeStart'),
      {
        id: key,
        x: schedule[0]?.x ?? hero.x,
        y: schedule[0]?.y ?? hero.y,
        count: schedule.length,
        interval,
        seed
      }
    );

    return cascade;
  }

  _updateCascades(game, dt) {
    for (const cascade of this.cascades.values()) {
      if (!cascade.active || cascade.completed) continue;

      cascade.age += dt;
      cascade.time = cascade.age;

      while (cascade.index < cascade.schedule.length) {
        const burst = cascade.schedule[cascade.index];

        if (burst.at > cascade.age + 1e-8) break;

        cascade.index++;

        if (burst.emitted) continue;

        burst.emitted = true;

        if (
          cascade.damaging &&
          typeof game?.combat?.spawnHazard === 'function'
        ) {
          game.combat.spawnHazard(game, {
            id: burst.id,
            kind: 'eruption',
            type: 'eruption',
            x: burst.x,
            y: burst.y,
            radius: burst.radius,
            delay: 0,
            seed: burst.seed,
            sourceId: cascade.id,
            lifetime: 0.87
          });
        } else {
          this._emitBurst(game, burst, cascade.id, {
            ground: true,
            lifetime: 0.93,
            intensity: 0.91
          });
        }

        emit(
          game,
          eventName('CASCADE_STEP', 'cascadeStep'),
          {
            id: cascade.id,
            index: burst.index,
            x: burst.x,
            y: burst.y,
            seed: burst.seed
          }
        );
      }

      if (cascade.age >= cascade.duration) {
        cascade.active = false;
        cascade.completed = true;
        cascade.state = 'complete';

        emit(
          game,
          eventName('CASCADE_END', 'cascadeEnd'),
          { id: cascade.id, count: cascade.index }
        );
      }
    }
  }

  openObservatory(game = this._game) {
    if (!this.observatory) {
      this.observatory = createObservatoryState(
        this.terrain,
        ZONE_IDS.ARENA
      );
    }

    const dome = this.observatory;

    if (dome.opening || dome.opened) return false;

    dome.state = 'opening';
    dome.opening = true;
    dome.opened = false;
    dome.age = 0;
    dome.time = 0;
    dome.progress = 0;
    dome.prevProgress = 0;
    dome.emitted.length = 0;

    emit(
      game,
      eventName('OBSERVATORY_OPEN', 'observatoryOpen'),
      {
        id: dome.id,
        x: dome.x,
        y: dome.y,
        width: dome.width,
        height: dome.height,
        duration: dome.duration,
        seed: dome.seed
      }
    );

    this._synchronizeArchitecture();

    return true;
  }

  updateObservatory(game, dt = STEP) {
    const dome = this.observatory;

    if (!dome || !dome.active) return;

    dome.prevProgress = dome.progress;

    if (dome.opening) {
      dome.age += dt;
      dome.time = dome.age;

      dome.progress = saturate(
        dome.age / Math.max(0.01, dome.duration)
      );

      const t = dome.progress;

      dome.openness = smootherstep(0.039, 0.98, t);
      dome.openProgress = dome.openness;
      dome.split = dome.openness;

      dome.separation = dome.maxSeparation *
        smootherstep(0.091, 0.97, t);

      dome.lift = Math.sin(
        smoothstep(0, 0.71, t) * Math.PI
      ) * dome.height * 0.079;

      dome.vibration = Math.sin(dome.age * 49.7) *
        Math.sin(t * Math.PI) * 1.97;

      dome.heat = smoothstep(0, 0.41, t) *
        (1 - smoothstep(0.76, 1, t) * 0.53);

      for (const half of [dome.left, dome.right]) {
        const side = half.side;

        half.prevX = half.x;
        half.prevY = half.y;
        half.prevRotation = half.rotation;

        half.offsetX = side * dome.separation +
          dome.vibration * side;

        half.offsetY = -dome.lift +
          dome.openness * dome.height * 0.087;

        half.x = dome.x + half.offsetX;
        half.y = dome.y + half.offsetY;

        half.rotation = side * (
          dome.openness * 0.091 +
          Math.sin(t * Math.PI) * 0.039
        );
      }

      const thresholds = [0.08, 0.21, 0.36, 0.53, 0.71, 0.87];

      for (let i = 0; i < thresholds.length; i++) {
        if (t < thresholds[i] || dome.emitted.includes(i)) continue;

        dome.emitted.push(i);

        const side = i % 2 === 0 ? -1 : 1;

        const x = dome.x +
          side * dome.width * (0.079 + 0.031 * i);

        const y = dome.y - dome.height * (
          0.069 + (1 - t) * 0.47
        );

        emit(
          game,
          eventName('STRUCTURE_STEAM', 'structureSteam'),
          {
            id: `${dome.id}:vent:${i}`,
            sourceId: dome.id,
            x,
            y,
            direction: side,
            radius: 24 + i * 3,
            count: 9 + i * 2,
            seed: hash32(dome.seed ^ (i + 1) * 0x8319),
            hot: true
          }
        );
      }

      if (t >= 1) {
        dome.opening = false;
        dome.opened = true;
        dome.state = 'open';
        dome.openness = 1;
        dome.openProgress = 1;
        dome.split = 1;
        dome.vibration = 0;

        emit(
          game,
          eventName('OBSERVATORY_OPENED', 'observatoryOpened'),
          {
            id: dome.id,
            x: dome.x,
            y: dome.y,
            seed: dome.seed
          }
        );
      }
    } else if (dome.opened) {
      dome.time += dt;

      dome.heat = 0.34 +
        Math.sin(this.time * 3.4) * 0.08;
    }

    const boss = game?.boss?.entity ??
      game?.boss?.boss ??
      game?.bossEntity;

    if (boss) {
      boss.domeOpen = dome.openness;
      boss.domeProgress = dome.progress;
      boss.domeY = boss.domeY ?? dome.groundY;
    }
  }

  damageStructure(id, amount, source = null, game = this._game) {
    const building = this._resolveBuilding(id);

    if (
      !building ||
      !building.destructible ||
      building.destroyed ||
      building.collapsing
    ) return false;

    const damage = Math.max(
      0,
      typeof amount === 'object'
        ? amount.damage ?? amount.amount ?? 0
        : amount
    );

    if (!(damage > 0)) return false;

    building.health = Math.max(0, building.health - damage);
    building.hp = building.health;

    building.damageRatio = saturate(
      1 - building.health / Math.max(1, building.maxHealth)
    );

    building.damage = building.damageRatio;
    building.hitFlash = 0.13;

    if (building.health > 0) {
      building.state = 'damaged';
    }

    const position = source?.point ??
      source?.position ??
      {
        x: building.x,
        y: building.y - building.height * 0.5
      };

    emit(
      game,
      eventName('STRUCTURE_HIT', 'structureHit'),
      {
        id: building.id,
        buildingId: building.id,
        sourceId: source?.id ?? source?.sourceId,
        amount: damage,
        health: building.health,
        x: position.x,
        y: position.y,
        seed: hash32(building.seed ^ this.tick)
      }
    );

    if (building.health <= 0) {
      this.collapseTower(building.id, game);
    }

    this._synchronizeArchitecture();

    return true;
  }

  update(game, dt = STEP) {
    if (!Number.isFinite(dt) || dt <= 0) return;

    this._game = game;

    const zoneId = game?.zoneId ??
      game?.zone?.id ??
      this.terrain.currentZoneId ??
      this.zoneId ??
      ZONE_IDS.PLAINS;

    if (zoneId !== this.zoneId || !this._initializedZones.has(zoneId)) {
      this.initialize(zoneId);
    }

    this.time += dt;
    this.zoneTime += dt;
    this.tick++;

    const hero = game?.hero ?? game?.player;

    if (hero) {
      this.triggerAt(positionOf(hero).x, game);
    }

    if (this._pending.length) {
      const pending = this._pending.splice(0);

      for (const activation of pending) {
        emit(
          game,
          eventName('SETPIECE', 'setpiece'),
          {
            id: activation.id,
            action: activation.action,
            targetId: activation.targetId,
            parameters: activation.parameters,
            zoneId: activation.zoneId
          }
        );
      }
    }

    this.movePlatforms(game, dt);
    this.updateHatches(game, dt);
    this._updateCollapses(game, dt);
    this._updateCascades(game, dt);
    this.updateObservatory(game, dt);

    this._synchronizeArchitecture();
  }

  getPlatform(id) {
    if (id && typeof id === 'object') id = id.id;

    if (this.platforms.has(id)) return this.platforms.get(id);

    for (const platform of this.platforms.values()) {
      if (
        platform.pathId === id ||
        platform.surfaceId === id ||
        platform.platformId === id
      ) return platform;
    }

    return null;
  }

  getBuildingState(id) {
    if (this.observatory && (
      id === this.observatory.id ||
      id === 'observatory' ||
      id === 'arenaDome'
    )) {
      return this.observatory;
    }

    return this._resolveBuilding(id);
  }

  getHatch(id) {
    return this._resolveHatch(id);
  }

  getMovingSurfaces() {
    const result = [];

    for (const platform of this.platforms.values()) {
      if (
        !platform.active ||
        !platform.enabled ||
        !platform.surface ||
        platform.surface.active === false
      ) continue;

      result.push(platform.surface);
    }

    return result;
  }

  getVisible(bounds = {}) {
    const platforms = [];
    const hatches = [];
    const buildings = [];
    const sections = [];
    const rubble = [];

    for (const platform of this.platforms.values()) {
      if (
        platform.active &&
        platform.visible &&
        intersectsBounds(platform, bounds)
      ) {
        platforms.push(platform);
      }
    }

    for (const hatch of this.hatches.values()) {
      if (
        hatch.active &&
        hatch.visible &&
        !hatch.destroyed &&
        intersectsBounds(hatch, bounds)
      ) {
        hatches.push(hatch);
      }
    }

    for (const building of this.buildings.values()) {
      if (
        building.active &&
        building.visible &&
        intersectsBounds(building, bounds)
      ) {
        buildings.push(building);
      }
    }

    for (const section of this.sections) {
      if (
        section.active &&
        section.visible &&
        intersectsBounds(section, bounds)
      ) {
        sections.push(section);
      }
    }

    for (const piece of this.rubble) {
      if (piece.visible !== false && intersectsBounds(piece, bounds)) {
        rubble.push(piece);
      }
    }

    const observatory = this.observatory &&
      this.observatory.visible &&
      intersectsBounds(this.observatory, bounds)
      ? this.observatory
      : null;

    return {
      platforms,
      lifts: platforms,
      hatches,
      buildings,
      sections,
      collapseSections: sections,
      rubble,
      observatory,
      cascades: Array.from(this.cascades.values()).filter(c => c.active)
    };
  }

  snapshot() {
    return {
      version: 1,
      seed: this.seed,
      zoneId: this.zoneId,
      time: this.time,
      zoneTime: this.zoneTime,
      tick: this.tick,
      initializedZones: Array.from(this._initializedZones),
      platforms: Array.from(this.platforms.values(), serializePlatform),
      hatches: clone(Array.from(this.hatches.values())),
      buildings: clone(Array.from(this.buildings.values())),
      cascades: clone(Array.from(this.cascades.values())),
      activations: clone(Array.from(this.activations.entries())),
      triggered: Array.from(this.triggered),
      rubble: clone(this.rubble),
      observatory: clone(this.observatory),
      pending: clone(this._pending),
      surfaces: this.terrain.surfaces
        .filter(surface =>
          surface.moving ||
          surface.destructible ||
          surface.active === false ||
          surface.enabled === false
        )
        .map(surface => ({
          id: surface.id,
          x: surface.x,
          y: surface.y,
          prevX: surface.prevX,
          prevY: surface.prevY,
          dx: surface.dx,
          dy: surface.dy,
          vx: surface.vx,
          vy: surface.vy,
          active: surface.active,
          enabled: surface.enabled,
          solid: surface.solid,
          visible: surface.visible
        }))
    };
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
      throw new TypeError('Invalid setpiece snapshot');
    }

    this.reset();

    this.seed = snapshot.seed ?? this.seed;

    for (const zoneId of snapshot.initializedZones ?? []) {
      if (this.terrain.getDistrict(zoneId)) {
        this.initialize(zoneId);
      }
    }

    if (snapshot.zoneId && this.terrain.getDistrict(snapshot.zoneId)) {
      this.initialize(snapshot.zoneId);
    }

    this.time = snapshot.time ?? 0;
    this.zoneTime = snapshot.zoneTime ?? 0;
    this.tick = snapshot.tick ?? 0;

    for (const state of snapshot.platforms ?? []) {
      const surface = this.terrain.getSurface(state.surfaceId);

      if (!surface) continue;

      const platform = {
        ...createPlatformState(surface, state.zoneId),
        ...clone(state),
        surface,
        pathSpec: pathDefinition(state.pathId) ?? {}
      };

      this.platforms.set(platform.id, platform);

      setSurfacePosition(
        surface,
        platform.x - platform.width * 0.5,
        platform.y,
        0
      );

      surface.prevX = platform.prevX - platform.width * 0.5;
      surface.prevY = platform.prevY;
      surface.dx = platform.dx;
      surface.dy = platform.dy;
      surface.vx = platform.vx;
      surface.vy = platform.vy;
    }

    this.hatches = new Map(
      (snapshot.hatches ?? []).map(item => [item.id, clone(item)])
    );

    this.buildings = new Map(
      (snapshot.buildings ?? []).map(item => [item.id, clone(item)])
    );

    this.cascades = new Map(
      (snapshot.cascades ?? []).map(item => [item.id, clone(item)])
    );

    this.activations = new Map(clone(snapshot.activations ?? []));
    this.triggered = new Set(snapshot.triggered ?? []);

    this.rubble = clone(snapshot.rubble ?? []);
    this.observatory = clone(snapshot.observatory ?? null);
    this._pending = clone(snapshot.pending ?? []);

    this.sections = [];

    for (const building of this.buildings.values()) {
      for (const section of building.sections ?? []) {
        if (section.active !== false) this.sections.push(section);
      }
    }

    for (const state of snapshot.surfaces ?? []) {
      const surface = this.terrain.getSurface(state.id);

      if (!surface) continue;

      setSurfacePosition(surface, state.x, state.y, 0);

      Object.assign(surface, {
        prevX: state.prevX,
        prevY: state.prevY,
        prevLeft: state.prevX,
        prevTop: state.prevY,
        dx: state.dx,
        dy: state.dy,
        vx: state.vx,
        vy: state.vy,
        active: state.active,
        enabled: state.enabled,
        solid: state.solid,
        visible: state.visible
      });
    }

    this.terrain.reindexSurfaces();
    this._synchronizeArchitecture();

    return this;
  }

  reset() {
    for (const [id, defaults] of this._surfaceDefaults) {
      const surface = this.terrain.getSurface(id);

      if (surface) Object.assign(surface, clone(defaults));
    }

    for (const [id, defaults] of this._buildingDefaults) {
      const building = this.terrain.getBuilding(id);

      if (!building) continue;

      Object.assign(building, defaults);

      delete building.setpieceState;
      delete building.observatoryState;
      delete building.hatchState;
      delete building.liveHatches;
      delete building.collapseSections;
      delete building.sections;
      delete building.leftHalf;
      delete building.rightHalf;
      delete building.collapsing;
      delete building.collapsed;
      delete building.destroyed;
      delete building.damageRatio;
      delete building.hitFlash;
      delete building.collapseProgress;
      delete building.hatchProgress;
      delete building.hatchOpen;
      delete building.openness;
      delete building.split;
      delete building.separation;
    }

    for (const hatch of this.hatches.values()) {
      const socket = this.terrain.getSocket(hatch.socketId);

      if (!socket) continue;

      socket.active = true;
      socket.exposure = 0;
      socket.openness = 0;
      socket.occupied = false;
      socket.occupantId = null;
      socket.ready = false;
      socket.hatchState = 'closed';
    }

    this.platforms.clear();
    this.hatches.clear();
    this.buildings.clear();
    this.cascades.clear();
    this.activations.clear();
    this.triggered.clear();

    this.rubble.length = 0;
    this.sections.length = 0;

    this.observatory = null;
    this.zoneId = null;
    this.definition = null;
    this.district = null;

    this.time = 0;
    this.zoneTime = 0;
    this.tick = 0;

    this._pending.length = 0;
    this._surfaceDefaults.clear();
    this._buildingDefaults.clear();
    this._initializedZones.clear();

    this._game = null;

    this.terrain.reindexSurfaces();

    return this;
  }
}