import {
  clamp,
  lerp,
  smoothstep,
  hash32,
  hash2,
  createRng
} from '../core/math.js';

import {
  GAME,
  WORLD,
  LAYERS,
  RENDER
} from '../data/tuning.js';

import {
  ZONE_IDS,
  ZONES,
  LANDMARKS,
  PLATFORM_PATHS,
  DESTRUCTIBLE_LAYOUTS,
  ARENA_LAYOUT,
  ZONE_TRANSITIONS,
  getZoneDefinition,
  getZoneAt as authoredZoneAt,
  getLandmark,
  getCheckpoint,
  samplePlatformPath
} from '../data/zones.js';

// World geometry uses increasing X to the right and increasing Y down.
// Surface coordinates are top-left anchors. Buildings, vegetation and
// decorative objects use base-center anchors.

const CHUNK_WIDTH = Math.max(
  256,
  WORLD.chunkWidth ?? WORLD.chunkSize ?? 640
);

const DEFAULT_GROUND = WORLD.groundY ??
  WORLD.floorY ??
  WORLD.baseY ??
  0;

const ORDER = Object.freeze([
  ZONE_IDS.PLAINS,
  ZONE_IDS.CITY,
  ZONE_IDS.TOWER,
  ZONE_IDS.ARENA
]);

const DEPTH = Object.freeze({
  distant: 0.27,
  far: 0.43,
  middle: 0.67,
  near: 0.88,
  world: 1,
  foreground: 1.09
});

const LAYER = Object.freeze({
  distant: LAYERS.DISTANT ??
    LAYERS.DISTANT_CITY ??
    LAYERS.SKYLINE ??
    'distant',

  far: LAYERS.FAR ??
    LAYERS.FAR_CITY ??
    LAYERS.BACKGROUND ??
    'far',

  middle: LAYERS.MIDDLE ??
    LAYERS.MID ??
    LAYERS.MID_CITY ??
    LAYERS.MIDGROUND ??
    'middle',

  near: LAYERS.NEAR ??
    LAYERS.NEAR_CITY ??
    LAYERS.SCENERY ??
    'near',

  world: LAYERS.WORLD ??
    LAYERS.GAMEPLAY ??
    LAYERS.TERRAIN ??
    'world',

  foreground: LAYERS.FOREGROUND ??
    LAYERS.FRONT ??
    'foreground'
});

const ZONE_DEFAULTS = Object.freeze({
  plains: {
    start: 0,
    end: 4400,
    ground: DEFAULT_GROUND,
    density: 0.45,
    name: 'TANGERINE EXPANSE'
  },
  city: {
    start: 4400,
    end: 8200,
    ground: DEFAULT_GROUND,
    density: 1,
    name: 'IVORY JUNCTION'
  },
  tower: {
    start: 8200,
    end: 10900,
    ground: DEFAULT_GROUND,
    density: 0.81,
    name: 'AMETHYST STAIR'
  },
  arena: {
    start: 10900,
    end: 12700,
    ground: DEFAULT_GROUND,
    density: 0.38,
    name: 'MERIDIAN OBSERVATORY'
  }
});

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function numberFrom(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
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

function flattenRecords(value, output = [], inheritedZone = null) {
  if (!value) return output;

  if (Array.isArray(value)) {
    for (const item of value) {
      flattenRecords(item, output, inheritedZone);
    }

    return output;
  }

  if (typeof value !== 'object') return output;

  const record = value;

  if (
    Number.isFinite(record.x) ||
    Number.isFinite(record.left) ||
    Number.isFinite(record.startX) ||
    Number.isFinite(record.centerX) ||
    record.kind ||
    record.type ||
    record.pathId ||
    record.buildingId ||
    record.landmarkId
  ) {
    output.push(
      inheritedZone && !record.zoneId
        ? { ...record, zoneId: inheritedZone }
        : record
    );

    return output;
  }

  for (const [key, child] of Object.entries(record)) {
    if (!child || typeof child !== 'object') continue;

    const zoneId = ORDER.includes(key) ? key : inheritedZone;

    if (Array.isArray(child)) {
      flattenRecords(child, output, zoneId);
    } else {
      flattenRecords({ id: key, ...child }, output, zoneId);
    }
  }

  return output;
}

function uniqueById(records) {
  const result = [];
  const seen = new Set();

  for (const record of records) {
    if (!record) continue;

    const id = record.id;

    if (id !== undefined && id !== null) {
      if (seen.has(id)) continue;
      seen.add(id);
    }

    result.push(record);
  }

  return result;
}

function boundsOf(bounds = {}) {
  const left = bounds.left ?? bounds.minX ?? bounds.x ?? -Infinity;

  const top = bounds.top ?? bounds.minY ?? bounds.y ?? -Infinity;

  const right = bounds.right ?? bounds.maxX ??
    (Number.isFinite(bounds.width) && Number.isFinite(left)
      ? left + bounds.width
      : Infinity);

  const bottom = bounds.bottom ?? bounds.maxY ??
    (Number.isFinite(bounds.height) && Number.isFinite(top)
      ? top + bounds.height
      : Infinity);

  return {
    left: Math.min(left, right),
    right: Math.max(left, right),
    top: Math.min(top, bottom),
    bottom: Math.max(top, bottom)
  };
}

function overlaps(a, b) {
  return a.right >= b.left &&
    a.left <= b.right &&
    a.bottom >= b.top &&
    a.top <= b.bottom;
}

function objectBounds(object) {
  if (object.bounds && Number.isFinite(object.bounds.left)) {
    return object.bounds;
  }

  const w = object.width ?? object.radius * 2;
  const h = object.height ?? object.radius * 2;

  const width = finite(w, 60);
  const height = finite(h, 80);

  const x = object.x ?? 0;
  const y = object.y ?? 0;

  const center = object.anchor === 'center';
  const leftAnchor = object.anchor === 'left';

  const margin = object.cullMargin ??
    (object.kind === 'palm' ? height * 0.29 : 12);

  return {
    left: x - (leftAnchor ? 0 : width * 0.5) - margin,
    right: x + (leftAnchor ? width : width * 0.5) + margin,
    top: y - (center ? height * 0.5 : height) - margin,
    bottom: y + (center ? height * 0.5 : 0) + margin
  };
}

function zoneIdOf(zone) {
  if (typeof zone === 'string') return zone;

  return zone?.id ??
    zone?.zoneId ??
    zone?.key ??
    ZONE_IDS.PLAINS;
}

function normalizeZone(zone, index = 0) {
  if (typeof zone === 'string') {
    zone = getZoneDefinition(zone) ?? { id: zone };
  }

  const id = zoneIdOf(zone);
  const defaults = ZONE_DEFAULTS[id] ?? ZONE_DEFAULTS.plains;

  const bounds = zone?.bounds ?? {};
  const range = zone?.range ?? {};

  const start = numberFrom(
    zone?.startX,
    zone?.start,
    zone?.left,
    zone?.minX,
    bounds.left,
    bounds.minX,
    bounds.x,
    range.start,
    range[0],
    zone?.x,
    defaults.start
  );

  const end = numberFrom(
    zone?.endX,
    zone?.end,
    zone?.right,
    zone?.maxX,
    bounds.right,
    bounds.maxX,
    range.end,
    range[1],
    Number.isFinite(zone?.width) ? start + zone.width : undefined,
    Number.isFinite(zone?.length) ? start + zone.length : undefined,
    defaults.end
  );

  const ground = numberFrom(
    zone?.groundY,
    zone?.floorY,
    zone?.baseY,
    zone?.terrain?.groundY,
    zone?.ground?.y,
    zone?.ground,
    zone?.checkpoint?.y,
    defaults.ground
  );

  return {
    ...zone,
    id,
    zoneId: id,
    index: zone?.index ?? index,
    name: zone?.name ?? defaults.name,
    startX: Math.min(start, end),
    endX: Math.max(start, end),
    left: Math.min(start, end),
    right: Math.max(start, end),
    width: Math.abs(end - start),
    groundY: ground,
    density: zone?.density ?? defaults.density,
    bounds: {
      ...bounds,
      left: Math.min(start, end),
      right: Math.max(start, end),
      top: numberFrom(bounds.top, bounds.minY, ground - 1800),
      bottom: numberFrom(bounds.bottom, bounds.maxY, ground + 800)
    }
  };
}

function resolveLayer(layer) {
  if (layer === undefined || layer === null) return null;

  if (typeof layer !== 'string') return layer;

  const lower = layer.toLowerCase();

  return LAYERS[layer] ??
    LAYERS[layer.toUpperCase()] ??
    LAYER[lower] ??
    layer;
}

function layerMatches(object, requested) {
  if (requested === undefined || requested === null) return true;

  if (Array.isArray(requested)) {
    return requested.some(value => layerMatches(object, value));
  }

  const target = resolveLayer(requested);
  const actual = resolveLayer(object.layer);

  if (actual === target) return true;

  if (object.depthBand && resolveLayer(object.depthBand) === target) {
    return true;
  }

  return false;
}

function zoneMatches(record, zone) {
  const declared = record.zoneId ??
    (typeof record.zone === 'string' ? record.zone : record.zone?.id);

  if (declared !== undefined && declared !== null) {
    return declared === zone.id;
  }

  const x = record.x ??
    record.centerX ??
    record.left ??
    record.startX;

  return Number.isFinite(x) &&
    x >= zone.startX &&
    x < zone.endX;
}

function collectZoneRecords(zone, fields) {
  const records = [];

  for (const field of fields) {
    const value = zone[field] ?? zone.terrain?.[field];

    if (!value) continue;

    const items = Array.isArray(value)
      ? value
      : list(value);

    for (const item of items) {
      if (!item) continue;

      if (typeof item === 'string') {
        const landmark = getLandmark(item);

        if (landmark) records.push(landmark);
      } else if (typeof item === 'object') {
        records.push(item);
      }
    }
  }

  return uniqueById(records);
}

function makeBounds(x, y, width, height) {
  return {
    x,
    y,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
    width,
    height
  };
}

export function makeSurface(spec = {}) {
  const width = Math.max(
    0.01,
    numberFrom(
      spec.width,
      spec.w,
      Number.isFinite(spec.right) && Number.isFinite(spec.left)
        ? spec.right - spec.left
        : undefined,
      Number.isFinite(spec.endX) && Number.isFinite(spec.startX)
        ? spec.endX - spec.startX
        : undefined,
      120
    )
  );

  const height = Math.max(0.01, numberFrom(spec.height, spec.h, 32));

  const centerAnchor = spec.anchor === 'center' ||
    spec.centerAnchored === true ||
    (
      !Number.isFinite(spec.left) &&
      Number.isFinite(spec.centerX)
    );

  const anchorX = numberFrom(
    spec.left,
    spec.startX,
    spec.centerX,
    spec.x,
    0
  );

  const x = Number.isFinite(spec.left)
    ? spec.left
    : anchorX - (centerAnchor ? width * 0.5 : 0);

  const y = numberFrom(spec.top, spec.y, spec.startY, DEFAULT_GROUND);

  const slope = spec.slope ??
    (
      Number.isFinite(spec.endY)
        ? (spec.endY - y) / width
        : 0
    );

  const moving = Boolean(
    spec.moving ||
    spec.pathId ||
    spec.path ||
    spec.kind === 'lift'
  );

  const kind = spec.kind ?? spec.type ??
    (moving ? 'platform' : 'ground');

  const id = spec.id ??
    `surface:${Math.round(x)}:${Math.round(y)}:${Math.round(width)}`;

  const result = {
    ...spec,
    ...makeBounds(x, y, width, height),
    id,
    kind,
    type: spec.type ?? kind,
    zoneId: spec.zoneId ?? spec.zone,
    material: spec.material ??
      (kind === 'ground' ? 'grid' : 'ceramic'),
    anchor: 'left',
    solid: spec.solid !== false,
    oneWay: spec.oneWay ??
      (kind === 'platform' || kind === 'lift' || kind === 'ledge'),
    moving,
    enabled: spec.enabled !== false,
    active: spec.active !== false,
    visible: spec.visible !== false,
    walkable: spec.walkable !== false,
    destructible: Boolean(spec.destructible),
    hazard: spec.hazard ?? false,
    slope: finite(slope),
    endY: y + finite(slope) * width,
    centerX: x + width * 0.5,
    centerY: y + height * 0.5,
    prevX: spec.prevX ?? x,
    prevY: spec.prevY ?? y,
    prevLeft: spec.prevLeft ?? x,
    prevTop: spec.prevTop ?? y,
    dx: spec.dx ?? 0,
    dy: spec.dy ?? 0,
    vx: spec.vx ?? 0,
    vy: spec.vy ?? 0
  };

  result.bounds = {
    left: result.left,
    right: result.right,
    top: Math.min(result.top, result.endY),
    bottom: Math.max(result.bottom, result.endY + height)
  };

  return result;
}

export function setSurfacePosition(surface, left, top, dt = 0) {
  if (!surface) return null;

  const oldX = surface.x;
  const oldY = surface.y;

  surface.prevX = oldX;
  surface.prevY = oldY;
  surface.prevLeft = surface.left;
  surface.prevTop = surface.top;

  surface.x = left;
  surface.y = top;

  surface.left = left;
  surface.top = top;
  surface.right = left + surface.width;
  surface.bottom = top + surface.height;

  surface.centerX = left + surface.width * 0.5;
  surface.centerY = top + surface.height * 0.5;

  surface.endY = top + surface.slope * surface.width;

  surface.dx = left - oldX;
  surface.dy = top - oldY;

  surface.vx = dt > 0 ? surface.dx / dt : 0;
  surface.vy = dt > 0 ? surface.dy / dt : 0;

  surface.bounds = {
    left: surface.left,
    right: surface.right,
    top: Math.min(surface.top, surface.endY),
    bottom: Math.max(surface.bottom, surface.endY + surface.height)
  };

  return surface;
}

export function surfaceHeightAt(surface, x) {
  if (!surface) return Infinity;

  const left = surface.left ?? surface.x;
  const right = surface.right ?? left + surface.width;

  return (surface.top ?? surface.y) +
    (surface.slope ?? 0) * (clamp(x, left, right) - left);
}

export function makeScenery(spec = {}, seed = 1) {
  const x = spec.x ?? spec.centerX ?? 0;
  const y = spec.y ?? spec.baseY ?? DEFAULT_GROUND;

  const kind = spec.kind ?? spec.type ?? 'vent';

  const localSeed = spec.seed ??
    hash2(Math.floor(x), Math.floor(y), seed);

  const rng = createRng(localSeed);

  const defaults = {
    palm: [157, 235],
    pylon: [43, 118],
    vent: [52, 24],
    flower: [43, 39],
    mechanicalFlower: [43, 39],
    cable: [137, 23],
    cables: [137, 23],
    pipe: [155, 46],
    platform: [174, 26],
    lift: [173, 27],
    transit: [89, 31],
    lamp: [24, 74],
    bollard: [21, 33]
  };

  const dimensions = defaults[kind] ?? [48, 60];

  const height = spec.height ?? spec.h ?? dimensions[1];
  const width = spec.width ?? spec.w ??
    (kind === 'palm' ? height * 0.72 : dimensions[0]);

  const band = spec.depthBand ??
    (kind === 'palm' ? 'near' : 'middle');

  const result = {
    ...spec,
    id: spec.id ?? `${kind}:${localSeed >>> 0}`,
    kind,
    type: spec.type ?? kind,
    x,
    y,
    baseX: spec.baseX ?? x,
    baseY: spec.baseY ?? y,
    width,
    height,
    seed: localSeed,
    anchor: spec.anchor ?? 'base',
    layer: resolveLayer(spec.layer ?? LAYER[band]),
    depthBand: band,
    depth: spec.depth ?? spec.parallax ?? DEPTH[band] ?? 1,
    parallax: spec.parallax ?? spec.depth ?? DEPTH[band] ?? 1,
    lean: spec.lean ?? rng.range(-0.13, 0.13),
    phase: spec.phase ?? rng.range(0, Math.PI * 2),
    variant: spec.variant ?? Math.floor(rng.range(0, 4)),
    scale: spec.scale ?? 1,
    opacity: spec.opacity ?? 1,
    active: spec.active !== false,
    visible: spec.visible !== false,
    decorative: spec.decorative !== false,
    solid: spec.solid ?? false
  };

  result.bounds = objectBounds(result);

  return result;
}

export function makeBuilding(spec = {}, seed = 1) {
  const kind = spec.kind ?? spec.type ?? 'dome';
  const x = spec.x ?? spec.centerX ?? 0;
  const y = spec.y ?? spec.baseY ?? DEFAULT_GROUND;

  const width = spec.width ?? spec.w ??
    (kind === 'dome' ? 244 : 171);

  const height = spec.height ?? spec.h ??
    (kind === 'dome' ? width * 0.52 : width * 1.53);

  const band = spec.depthBand ?? 'middle';

  const localSeed = spec.seed ??
    hash2(Math.round(x), Math.round(y), seed ^ 0xa117);

  const building = {
    ...spec,
    id: spec.id ?? `${kind}:${localSeed >>> 0}`,
    kind,
    type: spec.type ?? kind,
    x,
    y,
    baseX: spec.baseX ?? x,
    baseY: spec.baseY ?? y,
    centerX: x,
    width,
    height,
    radius: spec.radius ?? width * 0.5,
    seed: localSeed,
    layer: resolveLayer(spec.layer ?? LAYER[band]),
    depthBand: band,
    depth: spec.depth ?? spec.parallax ?? DEPTH[band] ?? 1,
    parallax: spec.parallax ?? spec.depth ?? DEPTH[band] ?? 1,
    anchor: 'base',
    active: spec.active !== false,
    visible: spec.visible !== false,
    opacity: spec.opacity ?? 1,
    destructible: Boolean(spec.destructible),
    steps: spec.steps ?? spec.tiers ?? 5,
    tiers: spec.tiers ?? spec.steps ?? 5,
    state: spec.state ?? 'intact'
  };

  building.bounds = objectBounds(building);

  return building;
}

function getAuthoredSurfaces(zone) {
  const authored = collectZoneRecords(zone, [
    'surfaces',
    'groundSurfaces',
    'terrainSurfaces',
    'floors',
    'ledges',
    'steps',
    'platforms',
    'groundSegments',
    'segments'
  ]);

  if (Array.isArray(zone.ground)) {
    authored.push(...zone.ground);
  }

  if (Array.isArray(zone.terrain)) {
    authored.push(...zone.terrain);
  }

  return uniqueById(authored).map((item, index) => {
    const pathId = item.pathId ??
      (typeof item.path === 'string' ? item.path : undefined);

    const moving = Boolean(item.moving || pathId);

    return makeSurface({
      zoneId: zone.id,
      id: item.id ?? `${zone.id}:surface:${index}`,
      ...item,
      moving,
      pathId
    });
  });
}

function hasContinuousGround(surfaces) {
  return surfaces.some(surface =>
    !surface.moving &&
    !surface.oneWay &&
    surface.walkable !== false &&
    (
      surface.kind === 'ground' ||
      surface.kind === 'floor' ||
      surface.kind === 'step' ||
      surface.kind === 'stairs' ||
      surface.material === 'grid'
    )
  );
}

function fallbackSurfaces(zone) {
  const surfaces = [];

  if (zone.id === ZONE_IDS.TOWER) {
    const count = 10;
    const width = zone.width / count;
    const rise = 51;

    for (let i = 0; i < count; i++) {
      const x = zone.startX + width * i;
      const y = zone.groundY - i * rise;

      surfaces.push(makeSurface({
        id: `${zone.id}:step:${i}`,
        zoneId: zone.id,
        x,
        y,
        width: width + 0.1,
        height: 74 + i * rise,
        kind: 'step',
        material: 'tower',
        stepIndex: i,
        oneWay: false,
        solid: true
      }));
    }
  } else {
    surfaces.push(makeSurface({
      id: `${zone.id}:ground`,
      zoneId: zone.id,
      x: zone.startX,
      y: zone.groundY,
      width: zone.width,
      height: 96,
      kind: 'ground',
      material: 'grid',
      solid: true,
      oneWay: false
    }));
  }

  return surfaces;
}

function makeRoute(zone, surfaces) {
  const authored = zone.route ??
    zone.navigation ??
    zone.safeRoute ??
    zone.routePoints ??
    zone.waypoints;

  const points = Array.isArray(authored)
    ? authored
    : authored?.points ?? authored?.nodes ?? [];

  if (points.length) {
    return points.map((entry, index) => {
      const point = Array.isArray(entry)
        ? { x: entry[0], y: entry[1] }
        : entry;

      return {
        ...point,
        id: point.id ?? `${zone.id}:route:${index}`,
        zoneId: zone.id,
        index,
        x: point.x ?? zone.startX,
        y: point.y ?? zone.groundY,
        action: point.action ?? point.kind ?? 'run',
        direction: point.direction ?? 1
      };
    }).sort((a, b) => a.x - b.x);
  }

  const route = [];

  const walkable = surfaces
    .filter(s => s.walkable && s.enabled && !s.hazard)
    .sort((a, b) => a.left - b.left || a.top - b.top);

  for (let i = 0; i < walkable.length; i++) {
    const surface = walkable[i];
    const previous = walkable[i - 1];

    const rise = previous ? previous.top - surface.top : 0;
    const gap = previous ? surface.left - previous.right : 0;

    route.push({
      id: `${zone.id}:route:${i}`,
      zoneId: zone.id,
      index: i,
      x: surface.left + Math.min(surface.width * 0.27, 57),
      y: surface.top,
      left: surface.left,
      right: surface.right,
      surfaceId: surface.id,
      platformId: surface.moving ? surface.id : null,
      action: surface.moving
        ? 'ride'
        : rise > 26 || gap > 32
          ? 'jump'
          : 'run',
      rise,
      gap,
      direction: 1
    });
  }

  return route;
}

function makeSocket(spec, zone, index) {
  const building = spec.buildingId ??
    spec.landmarkId ??
    spec.parentId ??
    spec.ownerId;

  const x = spec.x ?? spec.centerX ?? 0;
  const y = spec.y ?? spec.top ?? zone.groundY;

  return {
    ...spec,
    id: spec.id ?? `${zone.id}:socket:${index}`,
    zoneId: spec.zoneId ?? zone.id,
    buildingId: building,
    x,
    y,
    baseX: spec.baseX ?? x,
    baseY: spec.baseY ?? y,
    kind: spec.kind ?? spec.type ?? 'sentry',
    facing: spec.facing ?? -1,
    active: spec.active !== false,
    occupied: spec.occupied ?? false,
    occupantId: spec.occupantId ?? null,
    exposure: spec.exposure ?? 0
  };
}

function authoredBuildings(zone, seed) {
  const records = collectZoneRecords(zone, [
    'landmarks',
    'buildings',
    'architecture',
    'structures',
    'domes',
    'towers'
  ]);

  const landmarks = flattenRecords(LANDMARKS);

  for (const landmark of landmarks) {
    if (zoneMatches(landmark, zone)) {
      records.push(landmark);
    }
  }

  if (zone.id === ZONE_IDS.ARENA) {
    const observatory = ARENA_LAYOUT.observatory ??
      ARENA_LAYOUT.dome ??
      ARENA_LAYOUT.building;

    if (observatory && typeof observatory === 'object') {
      records.push({
        id: 'observatory',
        kind: 'observatory',
        zoneId: zone.id,
        ...observatory
      });
    }
  }

  return uniqueById(records).map((record, index) => {
    const kind = record.kind ?? record.type ?? 'dome';

    return makeBuilding({
      id: record.id ?? `${zone.id}:landmark:${index}`,
      zoneId: zone.id,
      depthBand: 'near',
      depth: 1,
      parallax: 1,
      landmark: true,
      ...record,
      kind
    }, seed);
  });
}

function authoredSockets(zone, buildings) {
  const records = collectZoneRecords(zone, [
    'sockets',
    'spawnSockets',
    'enemySockets',
    'turretSockets',
    'hatches'
  ]);

  for (const building of buildings) {
    const entries = building.sockets ??
      building.hatches ??
      building.spawnSockets ??
      [];

    const sockets = Array.isArray(entries) ? entries : list(entries);

    for (const source of sockets) {
      if (typeof source !== 'object') continue;

      const local = source.local ??
        source.relative ??
        source.space === 'local';

      const x = local
        ? building.x + (source.x ?? source.offsetX ?? 0)
        : source.x ?? building.x + (source.offsetX ?? 0);

      const y = local
        ? building.y + (source.y ?? source.offsetY ?? 0)
        : source.y ?? building.y - building.height + (source.offsetY ?? 0);

      records.push({
        ...source,
        buildingId: building.id,
        x,
        y
      });
    }

    if (building.socket || building.hatch || building.socketId) {
      const source = typeof building.socket === 'object'
        ? building.socket
        : typeof building.hatch === 'object'
          ? building.hatch
          : {};

      records.push({
        id: building.socketId ??
          source.id ??
          `${building.id}:socket`,
        buildingId: building.id,
        x: source.x ?? building.x,
        y: source.y ?? building.y - building.height,
        ...source
      });
    }
  }

  return uniqueById(records).map(
    (record, index) => makeSocket(record, zone, index)
  );
}

function authoredPlatforms(zone, existing) {
  const records = [];

  const ids = new Set(
    existing.map(surface => surface.pathId ?? surface.id)
  );

  const paths = list(PLATFORM_PATHS);

  const requested = zone.platformPaths ??
    zone.movingPlatforms ??
    zone.lifts ??
    [];

  for (const entry of requested) {
    const pathId = typeof entry === 'string'
      ? entry
      : entry.pathId ?? entry.id;

    const path = paths.find(item => item.id === pathId);

    if (path || typeof entry === 'object') {
      records.push({
        ...path,
        ...(typeof entry === 'object' ? entry : {}),
        pathId
      });
    }
  }

  for (const path of paths) {
    const first = path.points?.[0] ??
      path.nodes?.[0] ??
      path.from ??
      path.start ??
      {};

    const record = {
      ...path,
      x: path.x ?? first.x ?? first[0],
      y: path.y ?? first.y ?? first[1]
    };

    if (zoneMatches(record, zone)) records.push(record);
  }

  const platforms = [];

  for (const path of uniqueById(records)) {
    const pathId = path.pathId ?? path.id;

    if (ids.has(pathId)) continue;

    const initial = samplePlatformPath(pathId, 0) ?? {};

    const width = path.width ?? path.platformWidth ?? 177;
    const height = path.height ?? path.platformHeight ?? 26;

    const x = initial.x ?? path.x ?? path.startX;
    const y = initial.y ?? path.y ?? path.startY;

    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    const platform = makeSurface({
      ...path,
      id: path.surfaceId ?? path.platformId ?? path.id,
      pathId,
      zoneId: zone.id,
      x,
      y,
      left: x - width * 0.5,
      top: y,
      width,
      height,
      moving: true,
      kind: path.kind ?? 'lift',
      material: path.material ?? 'lift',
      oneWay: path.oneWay ?? true,
      solid: true
    });

    ids.add(pathId);
    platforms.push(platform);
  }

  return platforms;
}

export function buildDistrict(zone, seed = GAME.seed) {
  const definition = normalizeZone(zone);

  const zoneSeed = hash32(seed ^
    Math.imul(definition.index + 1, 0x871391));

  const buildings = authoredBuildings(definition, zoneSeed);
  const sockets = authoredSockets(definition, buildings);

  const scenery = collectZoneRecords(definition, [
    'scenery',
    'props',
    'palms',
    'vegetation',
    'decorations',
    'pylons',
    'cables'
  ]).map((record, index) => makeScenery({
    zoneId: definition.id,
    id: record.id ?? `${definition.id}:scenery:${index}`,
    ...record
  }, zoneSeed));

  const authored = getAuthoredSurfaces(definition);

  const surfaces = hasContinuousGround(authored)
    ? authored
    : [...fallbackSurfaces(definition), ...authored];

  surfaces.push(...authoredPlatforms(definition, surfaces));

  const uniqueSurfaces = uniqueById(surfaces);

  const destructibles = uniqueById([
    ...collectZoneRecords(definition, [
      'destructibles',
      'destructibleLayouts',
      'breakables'
    ]),
    ...flattenRecords(DESTRUCTIBLE_LAYOUTS).filter(record =>
      zoneMatches(record, definition) ||
      buildings.some(building =>
        building.id === record.id ||
        building.id === record.landmarkId ||
        building.id === record.buildingId
      )
    )
  ]);

  const hazards = collectZoneRecords(definition, [
    'hazards',
    'hazardIntervals',
    'eruptions'
  ]).map((hazard, index) => ({
    id: hazard.id ?? `${definition.id}:hazard:${index}`,
    zoneId: definition.id,
    ...hazard
  }));

  const checkpoints = collectZoneRecords(definition, [
    'checkpoints',
    'spawns'
  ]);

  const safeLandings = uniqueSurfaces
    .filter(s => s.walkable && !s.hazard && s.width >= 58)
    .map(s => ({
      id: `${s.id}:landing`,
      surfaceId: s.id,
      x: s.centerX,
      y: s.top,
      left: s.left + Math.min(29, s.width * 0.22),
      right: s.right - Math.min(29, s.width * 0.22),
      moving: s.moving,
      zoneId: definition.id
    }));

  return {
    id: definition.id,
    zoneId: definition.id,
    zone: definition,
    definition,
    name: definition.name,
    seed: zoneSeed,
    bounds: { ...definition.bounds },
    groundY: definition.groundY,
    buildings,
    landmarks: buildings,
    scenery,
    objects: scenery,
    surfaces: uniqueSurfaces,
    platforms: uniqueSurfaces.filter(s => s.moving),
    staticSurfaces: uniqueSurfaces.filter(s => !s.moving),
    sockets,
    hazards,
    destructibles,
    checkpoints,
    safeLandings,
    route: makeRoute(definition, uniqueSurfaces),
    chunks: new Map()
  };
}

function generatedBuilding(zone, index, band, i, rng, seed) {
  const depth = DEPTH[band];
  const zoneId = zone.id;

  const x = index * CHUNK_WIDTH +
    (i + rng.range(0.09, 0.91)) *
    (CHUNK_WIDTH / (band === 'far' ? 4 : 3));

  const ground = zone.groundY;

  const tower = zoneId === ZONE_IDS.TOWER ||
    rng.range(0, 1) < (zoneId === ZONE_IDS.CITY ? 0.47 : 0.28);

  const kind = tower
    ? 'steppedTower'
    : 'dome';

  const width = rng.range(
    tower ? 93 : 137,
    tower ? 201 : 287
  );

  const height = tower
    ? rng.range(123, zoneId === ZONE_IDS.TOWER ? 387 : 294)
    : width * rng.range(0.38, 0.69);

  const size = band === 'far' ? 0.74 : 1;

  const scaledHeight = height * size;
  const scaledWidth = width * size;

  return makeBuilding({
    id: `${zoneId}:chunk:${index}:${band}:building:${i}`,
    zoneId,
    kind,
    x,
    y: ground - (
      band === 'far'
        ? rng.range(67, 128)
        : rng.range(23, 73)
    ),
    width: scaledWidth,
    height: scaledHeight,
    depthBand: band,
    layer: LAYER[band],
    depth,
    parallax: depth,
    seed: hash32(seed ^ Math.imul(i + 9, 0x761)),
    steps: Math.floor(rng.range(3, 8)),
    windows: Math.floor(rng.range(5, 14)),
    ribs: Math.floor(rng.range(6, 15)),
    antenna: tower && rng.range(0, 1) > 0.24,
    turret: tower && rng.range(0, 1) > 0.69,
    variant: Math.floor(rng.range(0, 5)),
    decorative: true,
    opacity: band === 'far' ? 0.72 : 0.93
  }, seed);
}

export function generateChunk(zone, chunkIndex, seed = GAME.seed) {
  const definition = normalizeZone(zone);

  const zoneIndex = Math.max(0, ORDER.indexOf(definition.id));

  const chunkSeed = hash2(
    chunkIndex,
    zoneIndex,
    seed ^ (RENDER.decorativeSeed ?? 0x58a19)
  );

  const rng = createRng(chunkSeed);

  const left = chunkIndex * CHUNK_WIDTH;
  const right = left + CHUNK_WIDTH;

  const buildings = [];
  const scenery = [];

  const zoneId = definition.id;
  const ground = definition.groundY;

  const isPlains = zoneId === ZONE_IDS.PLAINS;
  const isCity = zoneId === ZONE_IDS.CITY;
  const isTower = zoneId === ZONE_IDS.TOWER;
  const isArena = zoneId === ZONE_IDS.ARENA;

  const farCount = isArena ? 2 : isPlains ? 3 : 4;
  const middleCount = isPlains ? 1 : isArena ? 1 : 3;

  for (let i = 0; i < farCount; i++) {
    buildings.push(generatedBuilding(
      definition,
      chunkIndex,
      'far',
      i,
      rng,
      chunkSeed ^ 0xb229
    ));
  }

  for (let i = 0; i < middleCount; i++) {
    const building = generatedBuilding(
      definition,
      chunkIndex,
      'middle',
      i,
      rng,
      chunkSeed ^ 0xa318
    );

    if (isPlains) {
      building.x = left + rng.range(90, CHUNK_WIDTH - 90);
      building.baseX = building.x;
      building.centerX = building.x;
      building.bounds = objectBounds({ ...building, bounds: null });
    }

    buildings.push(building);
  }

  const palmCount = isPlains
    ? 2 + Math.floor(rng.range(0, 2))
    : isCity
      ? (rng.range(0, 1) > 0.37 ? 1 : 0)
      : isTower
        ? (rng.range(0, 1) > 0.83 ? 1 : 0)
        : 0;

  for (let i = 0; i < palmCount; i++) {
    const spacing = CHUNK_WIDTH / palmCount;

    const x = left + spacing * (i + rng.range(0.21, 0.79));
    const distant = i === 0 && palmCount > 1;

    const height = rng.range(
      distant ? 147 : 208,
      distant ? 214 : 317
    );

    scenery.push(makeScenery({
      id: `${zoneId}:chunk:${chunkIndex}:palm:${i}`,
      zoneId,
      kind: 'palm',
      x,
      y: ground - (distant ? rng.range(31, 56) : rng.range(5, 21)),
      width: height * rng.range(0.65, 0.92),
      height,
      lean: rng.range(-0.19, 0.19),
      depthBand: distant ? 'middle' : 'near',
      layer: distant ? LAYER.middle : LAYER.near,
      depth: distant ? 0.72 : 0.93,
      seed: hash32(chunkSeed ^ (i + 1) * 0x7921),
      frondCount: Math.floor(rng.range(9, 15)),
      trunkWidth: height * rng.range(0.041, 0.063),
      opacity: distant ? 0.87 : 1,
      decorative: true
    }, chunkSeed));
  }

  const propCount = isCity ? 5 : isTower ? 4 : 3;

  for (let i = 0; i < propCount; i++) {
    const x = left +
      (i + rng.range(0.11, 0.89)) / propCount * CHUNK_WIDTH;

    const choice = rng.range(0, 1);

    const kind = choice < 0.26
      ? 'vent'
      : choice < 0.51
        ? 'pylon'
        : choice < 0.75
          ? 'mechanicalFlower'
          : 'bollard';

    const foreground = kind !== 'pylon' &&
      rng.range(0, 1) > 0.84;

    scenery.push(makeScenery({
      id: `${zoneId}:chunk:${chunkIndex}:prop:${i}`,
      zoneId,
      kind,
      x,
      y: ground + (
        foreground
          ? rng.range(57, 106)
          : -rng.range(5, 28)
      ),
      depthBand: foreground ? 'foreground' : 'near',
      layer: foreground ? LAYER.foreground : LAYER.near,
      depth: foreground ? 1.08 : 0.91,
      foreground,
      seed: hash32(chunkSeed ^ (i + 1) * 0x3111),
      decorative: true
    }, chunkSeed));
  }

  if (isCity || isTower) {
    const start = left + rng.range(16, 96);
    const width = rng.range(178, 355);
    const y = ground - rng.range(71, 157);

    scenery.push(makeScenery({
      id: `${zoneId}:chunk:${chunkIndex}:cables`,
      zoneId,
      kind: 'cables',
      x: start,
      y,
      width,
      height: rng.range(28, 59),
      x1: start,
      y1: y,
      x2: start + width,
      y2: y + rng.range(-31, 28),
      sag: rng.range(17, 41),
      anchor: 'left',
      layer: LAYER.middle,
      depthBand: 'middle',
      seed: chunkSeed ^ 0x713a
    }, chunkSeed));
  }

  if (rng.range(0, 1) > 0.43) {
    const width = rng.range(99, 241);
    const x = left + rng.range(0, CHUNK_WIDTH - width);

    scenery.push(makeScenery({
      id: `${zoneId}:chunk:${chunkIndex}:conduit`,
      zoneId,
      kind: 'pipe',
      x,
      y: ground - rng.range(9, 39),
      width,
      height: rng.range(21, 55),
      anchor: 'left',
      layer: LAYER.middle,
      depthBand: 'middle',
      seed: chunkSeed ^ 0x501a
    }, chunkSeed));
  }

  return {
    id: `${zoneId}:${chunkIndex}`,
    zoneId,
    index: chunkIndex,
    seed: chunkSeed,
    left,
    right,
    top: ground - 961,
    bottom: ground + 279,
    bounds: {
      left,
      right,
      top: ground - 961,
      bottom: ground + 279
    },
    buildings,
    scenery,
    objects: scenery,
    surfaces: [],
    sockets: [],
    decorative: true
  };
}

export function getTerrainHeight(terrain, x, maxY = -Infinity) {
  if (!terrain) return DEFAULT_GROUND;

  if (typeof terrain.groundAt === 'function') {
    return terrain.groundAt(x, maxY);
  }

  const surfaces = Array.isArray(terrain)
    ? terrain
    : terrain.surfaces ?? [];

  let best = Infinity;

  for (const surface of surfaces) {
    if (
      !surface ||
      surface.active === false ||
      surface.enabled === false ||
      surface.walkable === false
    ) continue;

    const left = surface.left ?? surface.x;
    const right = surface.right ?? left + surface.width;

    if (x < left || x > right) continue;

    const y = surfaceHeightAt(surface, x);

    if (y >= maxY - 0.001 && y < best) best = y;
  }

  return Number.isFinite(best)
    ? best
    : terrain.groundY ?? DEFAULT_GROUND;
}

export class Terrain {
  constructor(seed = GAME.seed) {
    this.seed = seed >>> 0;
    this.chunkWidth = CHUNK_WIDTH;

    this.zones = [];
    this.districts = new Map();
    this.chunks = new Map();

    this.surfaces = [];
    this.staticSurfaces = [];
    this.movingSurfaces = [];

    this.buildings = [];
    this.scenery = [];
    this.sockets = [];
    this.hazards = [];

    this.surfaceById = new Map();
    this.buildingById = new Map();
    this.socketById = new Map();
    this.sceneryById = new Map();

    this.surfaceBuckets = new Map();
    this.dynamicSurfaceIds = new Set();

    this.currentZoneId = null;
    this.currentZone = null;
    this.currentDistrict = null;

    this.zoneId = null;
    this.groundY = DEFAULT_GROUND;
    this.bounds = null;

    this._zoneSource = null;
    this._built = false;
    this._range = { left: 0, right: 0 };
    this._queryStamp = 0;

    this._maxChunks = WORLD.maxTerrainChunks ??
      WORLD.maxChunks ??
      56;
  }

  build(zoneDefinitions = ZONES) {
    this._zoneSource = zoneDefinitions;

    this.districts.clear();
    this.chunks.clear();

    this.surfaceById.clear();
    this.buildingById.clear();
    this.socketById.clear();
    this.sceneryById.clear();

    this.surfaceBuckets.clear();
    this.dynamicSurfaceIds.clear();

    this.surfaces.length = 0;
    this.staticSurfaces.length = 0;
    this.movingSurfaces.length = 0;

    this.buildings.length = 0;
    this.scenery.length = 0;
    this.sockets.length = 0;
    this.hazards.length = 0;

    let definitions = list(zoneDefinitions);

    if (!definitions.length) {
      definitions = ORDER.map(id => getZoneDefinition(id)).filter(Boolean);
    }

    this.zones = definitions
      .map((definition, index) => normalizeZone(definition, index))
      .sort((a, b) => a.startX - b.startX);

    for (let i = 0; i < this.zones.length; i++) {
      const zone = this.zones[i];

      zone.index = i;

      const district = buildDistrict(zone, this.seed);

      this.districts.set(zone.id, district);

      for (const surface of district.surfaces) {
        this.addSurface(surface);
      }

      for (const building of district.buildings) {
        this.addBuilding(building);
      }

      for (const prop of district.scenery) {
        this.addScenery(prop);
      }

      for (const socket of district.sockets) {
        this.addSocket(socket);
      }

      this.hazards.push(...district.hazards);
    }

    this.staticSurfaces.sort((a, b) =>
      a.left - b.left || a.top - b.top
    );

    this.surfaces.sort((a, b) =>
      a.left - b.left || a.top - b.top
    );

    this._built = true;

    const first = this.zones[0];

    if (first) {
      this.loadZone(first.id);
    }

    return this;
  }

  _ensureBuilt() {
    if (!this._built) this.build(this._zoneSource ?? ZONES);
  }

  addSurface(spec) {
    if (!spec) return null;

    const surface = Number.isFinite(spec.left) &&
      Number.isFinite(spec.top) &&
      Number.isFinite(spec.centerX) &&
      spec.bounds
      ? spec
      : makeSurface(spec);

    const previous = this.surfaceById.get(surface.id);

    if (previous) return previous;

    this.surfaceById.set(surface.id, surface);
    this.surfaces.push(surface);

    if (surface.moving) {
      this.dynamicSurfaceIds.add(surface.id);
      this.movingSurfaces.push(surface);
    } else {
      this.staticSurfaces.push(surface);
      this._indexSurface(surface);
    }

    return surface;
  }

  _indexSurface(surface) {
    const start = Math.floor(surface.left / this.chunkWidth);
    const end = Math.floor(surface.right / this.chunkWidth);

    for (let i = start; i <= end; i++) {
      let bucket = this.surfaceBuckets.get(i);

      if (!bucket) {
        bucket = [];
        this.surfaceBuckets.set(i, bucket);
      }

      bucket.push(surface);
    }
  }

  reindexSurfaces() {
    this.surfaceBuckets.clear();

    for (const surface of this.staticSurfaces) {
      this._indexSurface(surface);
    }

    return this;
  }

  removeSurface(id) {
    const surface = this.surfaceById.get(id);

    if (!surface) return false;

    surface.active = false;
    surface.enabled = false;
    surface.solid = false;

    return true;
  }

  addBuilding(spec) {
    if (!spec) return null;

    const building = spec.bounds
      ? spec
      : makeBuilding(spec, this.seed);

    if (this.buildingById.has(building.id)) {
      return this.buildingById.get(building.id);
    }

    this.buildingById.set(building.id, building);
    this.buildings.push(building);

    return building;
  }

  addScenery(spec) {
    if (!spec) return null;

    const prop = spec.bounds ? spec : makeScenery(spec, this.seed);

    if (this.sceneryById.has(prop.id)) {
      return this.sceneryById.get(prop.id);
    }

    this.sceneryById.set(prop.id, prop);
    this.scenery.push(prop);

    return prop;
  }

  addSocket(spec) {
    if (!spec) return null;

    const zone = this.zones.find(z => z.id === spec.zoneId) ??
      this.zones[0] ??
      normalizeZone({ id: ZONE_IDS.PLAINS });

    const socket = makeSocket(spec, zone, this.sockets.length);

    if (this.socketById.has(socket.id)) {
      return this.socketById.get(socket.id);
    }

    this.socketById.set(socket.id, socket);
    this.sockets.push(socket);

    return socket;
  }

  loadZone(zoneId) {
    this._ensureBuilt();

    const id = zoneIdOf(zoneId);
    const district = this.districts.get(id);

    if (!district) {
      throw new RangeError(`Unknown terrain zone: ${id}`);
    }

    this.currentZoneId = id;
    this.zoneId = id;
    this.currentZone = district.zone;
    this.currentDistrict = district;

    this.groundY = district.groundY;
    this.bounds = { ...district.bounds };

    this.ensureRange(
      district.zone.startX - this.chunkWidth,
      district.zone.startX + this.chunkWidth * 3
    );

    return district;
  }

  ensureRange(left, right) {
    this._ensureBuilt();

    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      return this.chunks;
    }

    if (left > right) [left, right] = [right, left];

    this._range.left = left;
    this._range.right = right;

    const margin = this.chunkWidth * 1.3;

    const first = Math.floor((left - margin) / this.chunkWidth);
    const last = Math.floor((right + margin) / this.chunkWidth);

    for (let index = first; index <= last; index++) {
      const center = (index + 0.5) * this.chunkWidth;
      const zone = this.getZoneAt(center);

      if (!zone) continue;

      const key = `${zone.id}:${index}`;

      if (this.chunks.has(key)) {
        const existing = this.chunks.get(key);
        existing.lastUsed = ++this._queryStamp;
        continue;
      }

      const chunk = generateChunk(zone, index, this.seed);

      chunk.lastUsed = ++this._queryStamp;

      const district = this.districts.get(zone.id);

      if (district) {
        const authoredPalms = district.scenery.filter(
          item => item.kind === 'palm'
        );

        chunk.scenery = chunk.scenery.filter(item => {
          if (item.kind !== 'palm') return true;

          return !authoredPalms.some(
            palm => Math.abs(palm.x - item.x) < 91
          );
        });

        chunk.objects = chunk.scenery;

        chunk.buildings = chunk.buildings.filter(building => {
          if (building.depthBand === 'far') return true;

          return !district.buildings.some(landmark => {
            if (landmark.decorative && !landmark.landmark) return false;

            return Math.abs(landmark.x - building.x) <
              (landmark.width + building.width) * 0.28;
          });
        });

        district.chunks.set(index, chunk);
      }

      this.chunks.set(key, chunk);
    }

    if (this.chunks.size > this._maxChunks) {
      const candidates = [];

      for (const [key, chunk] of this.chunks) {
        if (
          chunk.index >= first - 1 &&
          chunk.index <= last + 1
        ) continue;

        candidates.push([key, chunk]);
      }

      candidates.sort((a, b) => a[1].lastUsed - b[1].lastUsed);

      for (const [key, chunk] of candidates) {
        if (this.chunks.size <= this._maxChunks) break;

        this.chunks.delete(key);
        this.districts.get(chunk.zoneId)?.chunks.delete(chunk.index);
      }
    }

    return this.chunks;
  }

  querySurfaces(bounds = {}) {
    this._ensureBuilt();

    const area = boundsOf(bounds);
    const result = [];

    const includeInactive = bounds.includeInactive === true;
    const includeNonSolid = bounds.includeNonSolid === true;
    const excludeMoving = bounds.includeMoving === false;

    const seen = new Set();

    const consider = surface => {
      if (!surface || seen.has(surface.id)) return;

      seen.add(surface.id);

      if (
        !includeInactive &&
        (surface.active === false || surface.enabled === false)
      ) return;

      if (!includeNonSolid && surface.solid === false) return;
      if (excludeMoving && surface.moving) return;

      if (bounds.zoneId && surface.zoneId !== bounds.zoneId) return;

      const box = surface.bounds ?? surface;

      if (overlaps(box, area)) result.push(surface);
    };

    if (Number.isFinite(area.left) && Number.isFinite(area.right)) {
      const first = Math.floor(area.left / this.chunkWidth);
      const last = Math.floor(area.right / this.chunkWidth);

      if (last - first < 512) {
        for (let i = first; i <= last; i++) {
          const bucket = this.surfaceBuckets.get(i);

          if (bucket) {
            for (const surface of bucket) consider(surface);
          }
        }
      } else {
        for (const surface of this.staticSurfaces) consider(surface);
      }
    } else {
      for (const surface of this.staticSurfaces) consider(surface);
    }

    if (!excludeMoving) {
      for (const surface of this.movingSurfaces) consider(surface);
    }

    result.sort((a, b) =>
      a.top - b.top ||
      a.left - b.left ||
      String(a.id).localeCompare(String(b.id))
    );

    return result;
  }

  _queryDecorations(bounds, layer, collection) {
    this._ensureBuilt();

    const area = boundsOf(bounds);

    if (Number.isFinite(area.left) && Number.isFinite(area.right)) {
      this.ensureRange(area.left, area.right);
    }

    const result = [];
    const seen = new Set();

    const consider = object => {
      if (
        !object ||
        object.active === false ||
        object.visible === false ||
        object.removed ||
        seen.has(object.id)
      ) return;

      if (!layerMatches(object, layer)) return;
      if (bounds.zoneId && object.zoneId !== bounds.zoneId) return;

      const box = object.dynamicBounds ??
        object.bounds ??
        objectBounds(object);

      if (!overlaps(box, area)) return;

      seen.add(object.id);
      result.push(object);
    };

    const authored = collection === 'buildings'
      ? this.buildings
      : this.scenery;

    for (const object of authored) consider(object);

    for (const chunk of this.chunks.values()) {
      if (
        chunk.right < area.left - 560 ||
        chunk.left > area.right + 560
      ) continue;

      for (const object of chunk[collection]) consider(object);
    }

    result.sort((a, b) =>
      (a.depth ?? 1) - (b.depth ?? 1) ||
      (a.zIndex ?? 0) - (b.zIndex ?? 0) ||
      a.y - b.y ||
      a.x - b.x
    );

    return result;
  }

  queryScenery(bounds = {}, layer = null) {
    return this._queryDecorations(bounds, layer, 'scenery');
  }

  queryBuildings(bounds = {}, layer = null) {
    return this._queryDecorations(bounds, layer, 'buildings');
  }

  surfaceBelow(x, maxY = -Infinity, options = {}) {
    this._ensureBuilt();

    const tolerance = options.tolerance ?? 0.001;

    const surfaces = this.querySurfaces({
      left: x - tolerance,
      right: x + tolerance,
      top: -Infinity,
      bottom: Infinity,
      includeMoving: options.includeMoving !== false
    });

    let best = null;
    let bestY = Infinity;

    for (const surface of surfaces) {
      if (surface.walkable === false) continue;
      if (surface.hazard && options.safeOnly) continue;
      if (surface.oneWay && options.includeOneWay === false) continue;

      if (
        x < surface.left - tolerance ||
        x > surface.right + tolerance
      ) continue;

      const y = surfaceHeightAt(surface, x);

      if (y < maxY - tolerance) continue;

      if (
        y < bestY - tolerance ||
        (
          Math.abs(y - bestY) <= tolerance &&
          surface.moving &&
          !best?.moving
        )
      ) {
        best = surface;
        bestY = y;
      }
    }

    return best;
  }

  groundAt(x, maxY = -Infinity) {
    const surface = this.surfaceBelow(x, maxY);

    if (surface) return surfaceHeightAt(surface, x);

    const zone = this.getZoneAt(x);

    if (!zone) return this.groundY;

    const inBounds = x >= zone.startX && x <= zone.endX;

    if (!inBounds) return zone.groundY;

    const district = this.districts.get(zone.id);

    if (!district?.surfaces.length) return zone.groundY;

    return Infinity;
  }

  nextLanding(x, direction = 1, reach = 360) {
    this._ensureBuilt();

    const sign = direction < 0 ? -1 : 1;

    const distance = Math.max(1, Math.abs(reach));
    const target = x + sign * distance;

    const surfaces = this.querySurfaces({
      left: Math.min(x, target),
      right: Math.max(x, target)
    });

    const candidates = [];

    for (const surface of surfaces) {
      if (
        surface.walkable === false ||
        surface.hazard ||
        surface.width < 32
      ) continue;

      const ahead = sign > 0
        ? surface.right > x + 1
        : surface.left < x - 1;

      if (!ahead) continue;

      const margin = Math.min(31, surface.width * 0.24);

      const entry = sign > 0
        ? surface.left + margin
        : surface.right - margin;

      let landingX = entry;

      if ((entry - x) * sign < 0) {
        landingX = clamp(
          x + sign * Math.min(distance, 83),
          surface.left + margin,
          surface.right - margin
        );
      }

      const travel = (landingX - x) * sign;

      if (travel < 0 || travel > distance) continue;

      const current = x >= surface.left && x <= surface.right;
      const y = surfaceHeightAt(surface, landingX);

      candidates.push({
        id: surface.id,
        surfaceId: surface.id,
        surface,
        x: landingX,
        y,
        left: surface.left,
        right: surface.right,
        width: surface.width,
        top: y,
        distance: travel,
        direction: sign,
        moving: surface.moving,
        oneWay: surface.oneWay,
        current,
        safe: true
      });
    }

    candidates.sort((a, b) =>
      Number(a.current) - Number(b.current) ||
      a.distance - b.distance ||
      a.y - b.y
    );

    return candidates[0] ?? null;
  }

  getSurface(id) {
    this._ensureBuilt();

    if (typeof id === 'object') id = id?.id;

    return this.surfaceById.get(id) ??
      this.movingSurfaces.find(s =>
        s.pathId === id || s.platformId === id
      ) ??
      null;
  }

  getSocket(id) {
    this._ensureBuilt();

    if (typeof id === 'object') id = id?.id;

    return this.socketById.get(id) ??
      this.sockets.find(s =>
        s.buildingId === id ||
        s.hatchId === id ||
        s.landmarkId === id
      ) ??
      null;
  }

  getBuilding(id) {
    this._ensureBuilt();

    if (typeof id === 'object') id = id?.id;

    const direct = this.buildingById.get(id);

    if (direct) return direct;

    for (const chunk of this.chunks.values()) {
      const building = chunk.buildings.find(item => item.id === id);

      if (building) return building;
    }

    return null;
  }

  getDistrict(zoneId = this.currentZoneId) {
    this._ensureBuilt();

    return this.districts.get(zoneIdOf(zoneId)) ?? null;
  }

  getRoute(zoneId = this.currentZoneId) {
    return this.getDistrict(zoneId)?.route ?? [];
  }

  getBounds(zoneId = this.currentZoneId) {
    this._ensureBuilt();

    if (zoneId === 'world' || zoneId === 'all') {
      const first = this.zones[0];
      const last = this.zones[this.zones.length - 1];

      if (!first || !last) return makeBounds(0, 0, 0, 0);

      const left = first.startX;
      const right = last.endX;

      const top = Math.min(...this.zones.map(z => z.bounds.top));
      const bottom = Math.max(...this.zones.map(z => z.bounds.bottom));

      return makeBounds(left, top, right - left, bottom - top);
    }

    const district = this.getDistrict(zoneId);

    if (!district) return null;

    const b = district.bounds;

    return makeBounds(
      b.left,
      b.top,
      b.right - b.left,
      b.bottom - b.top
    );
  }

  getZoneAt(x) {
    this._ensureBuilt();

    if (!this.zones.length) return null;

    const authored = authoredZoneAt(x);
    const id = typeof authored === 'string'
      ? authored
      : authored?.id ?? authored?.zoneId;

    const matching = this.zones.find(zone =>
      zone.id === id &&
      x >= zone.startX &&
      x < zone.endX
    );

    if (matching) return matching;

    for (const zone of this.zones) {
      if (x >= zone.startX && x < zone.endX) return zone;
    }

    if (x < this.zones[0].startX) return this.zones[0];

    return this.zones[this.zones.length - 1];
  }

  reset() {
    const zoneId = this.currentZoneId;

    this._queryStamp = 0;
    this._built = false;

    this.build(this._zoneSource ?? ZONES);

    if (zoneId && this.districts.has(zoneId)) {
      this.loadZone(zoneId);
    }

    return this;
  }
}