import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  hash32
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  RENDER,
  LAYERS
} from '../data/tuning.js';

import {
  ZONE_IDS
} from '../data/zones.js';

import {
  SurfaceCache,
  getRenderQuality
} from './surface.js';

import {
  SkyGridRenderer,
  getHorizon
} from './skygrid.js';

import {
  ArchitectureRenderer
} from './architecture.js';

import {
  SceneryRenderer
} from './scenery.js';

import {
  HeroRenderer
} from './hero.js';

import {
  MachineRenderer
} from './machines.js';

import {
  ColossusRenderer
} from './colossus.js';

import {
  EffectsRenderer
} from './effects.js';

import {
  ScreenRenderer
} from '../ui/screens.js';

import {
  getCameraTransform,
  getParallaxTransform
} from '../director/camera.js';

const DEFAULT_BUDGET = RENDER.cachePixelBudget ??
  RENDER.surfaceCachePixels ??
  RENDER.maxCachePixels ??
  32000000;

const MARGIN = 173;

const DEPTHS = Object.freeze({
  distant: 0.27,
  far: 0.43,
  middle: 0.67,
  near: 0.88,
  world: 1,
  foreground: 1.09
});

const DEPTH_VALUES = Object.freeze(Object.values(DEPTHS));

const LAYER_NAMES = new Map(
  Object.entries(LAYERS).map(([key, value]) => [
    value,
    key.toLowerCase()
  ])
);

const LAYER_CANDIDATES = Object.freeze(
  Array.from(new Set([
    ...Object.values(LAYERS),
    ...Object.keys(DEPTHS)
  ])).filter(value =>
    typeof value === 'string' ||
    typeof value === 'number'
  )
);

const DETAIL = Object.freeze([0.37, 0.59, 0.81, 1]);
const LIGHT_LIMIT = Object.freeze([7, 11, 17, 27]);

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function nowMs() {
  return typeof performance !== 'undefined'
    ? performance.now()
    : Date.now();
}

function list(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;

  if (value instanceof Map || value instanceof Set) {
    return Array.from(value.values());
  }

  if (typeof value[Symbol.iterator] === 'function') {
    return Array.from(value);
  }

  if (typeof value === 'object') {
    return Object.values(value).filter(
      item => item && typeof item === 'object'
    );
  }

  return [];
}

function normalizeLayer(value) {
  const raw = LAYER_NAMES.get(value) ?? value ?? 'world';

  const key = String(raw)
    .toLowerCase()
    .replace(/[^a-z]/g, '');

  if (
    key.includes('foreground') ||
    key === 'front' ||
    key === 'overlay'
  ) return 'foreground';

  if (
    key.includes('distant') ||
    key.includes('horizon') ||
    key === 'skyline'
  ) return 'distant';

  if (key.includes('far')) return 'far';

  if (
    key.includes('middle') ||
    key.includes('mid') ||
    key === 'background' ||
    key === 'back'
  ) return 'middle';

  if (key.includes('near')) return 'near';

  return 'world';
}

function depthOf(object) {
  const explicit = object?.parallax ??
    object?.parallaxFactor ??
    object?.depth;

  if (
    Number.isFinite(explicit) &&
    explicit > 0 &&
    explicit <= 1.5
  ) return explicit;

  return DEPTHS[
    normalizeLayer(object?.layer ?? object?.depthLayer)
  ] ?? 1;
}

function layerOrder(object) {
  const explicit = object?.renderOrder ??
    object?.zIndex ??
    object?.z;

  return Number.isFinite(explicit)
    ? explicit
    : depthOf(object) * 100;
}

function objectId(object) {
  return object?.id ??
    object?.buildingId ??
    object?.landmarkId ??
    object?.surfaceId ??
    null;
}

function uniqueObjects(items) {
  const result = [];

  const identifiers = new Set();
  const references = new Set();

  for (const item of items) {
    if (
      !item ||
      typeof item !== 'object' ||
      item.visible === false ||
      item.hidden ||
      item.active === false ||
      item.removed
    ) continue;

    const id = objectId(item);

    if (id != null) {
      if (identifiers.has(id)) continue;
      identifiers.add(id);
    } else {
      if (references.has(item)) continue;
      references.add(item);
    }

    result.push(item);
  }

  return result;
}

function isVisibleEntity(entity, bounds, margin = 0) {
  if (
    !entity ||
    entity.active === false ||
    entity.visible === false ||
    entity.hidden ||
    entity.pendingRemoval ||
    entity.removed
  ) return false;

  const x = finite(entity.x ?? entity.position?.x);
  const y = finite(entity.y ?? entity.position?.y);

  const width = finite(
    entity.visualWidth ?? entity.width ?? entity.colliderWidth,
    91
  );

  const height = finite(
    entity.visualHeight ?? entity.height ?? entity.colliderHeight,
    117
  );

  return x + width + margin >= bounds.left &&
    x - width - margin <= bounds.right &&
    y + height + margin >= bounds.top &&
    y - height - margin <= bounds.bottom;
}

function expandBounds(bounds, margin) {
  const left = bounds.left - margin;
  const top = bounds.top - margin;
  const right = bounds.right + margin;
  const bottom = bounds.bottom + margin;

  return {
    x: left,
    y: top,

    left,
    top,
    right,
    bottom,

    width: right - left,
    height: bottom - top,

    centerX: (left + right) * 0.5,
    centerY: (top + bottom) * 0.5
  };
}

function transformedBounds(transform, viewport, margin = 0) {
  const scale = Math.max(0.0001, transform.scale);

  return expandBounds({
    left: -transform.e / scale,
    top: -transform.f / scale,
    right: (viewport.width - transform.e) / scale,
    bottom: (viewport.height - transform.f) / scale
  }, margin);
}

function interpolation(entity, alpha) {
  if (!entity) return null;

  if (entity.interpolated || entity.renderInterpolated) {
    return entity;
  }

  const x = finite(entity.x ?? entity.position?.x);
  const y = finite(entity.y ?? entity.position?.y);

  const previousX = finite(
    entity.prevX ?? entity.previousX ?? entity.previous?.x,
    x
  );

  const previousY = finite(
    entity.prevY ?? entity.previousY ?? entity.previous?.y,
    y
  );

  return {
    ...entity,

    x: lerp(previousX, x, alpha),
    y: lerp(previousY, y, alpha),

    prevX: previousX,
    prevY: previousY,

    interpolated: true
  };
}

function groupByLayer(items, kind) {
  const groups = new Map();

  for (const object of items) {
    const layer = object.layer ??
      object.depthLayer ??
      LAYERS.WORLD ??
      'world';

    const depth = depthOf(object);
    const key = `${String(layer)}:${depth}`;

    let group = groups.get(key);

    if (!group) {
      group = {
        kind,
        layer,
        depth,
        name: normalizeLayer(layer),
        objects: []
      };

      groups.set(key, group);
    }

    group.objects.push(object);
  }

  return Array.from(groups.values()).sort(
    (a, b) => a.depth - b.depth
  );
}

function collectTerrainItems(terrain, method, bounds, fallback) {
  if (!terrain || typeof terrain[method] !== 'function') {
    return uniqueObjects(list(fallback));
  }

  const result = list(terrain[method](bounds));

  if (result.length) return uniqueObjects(result);

  const collected = [];

  for (const layer of LAYER_CANDIDATES) {
    collected.push(...list(terrain[method](bounds, layer)));
  }

  return uniqueObjects(
    collected.length ? collected : list(fallback)
  );
}

function normalizeEffects(source) {
  const result = {
    domes: [],
    sparks: [],
    smoke: [],
    debris: [],
    dust: [],
    shockwaves: [],
    energy: [],
    lights: [],

    particles: [],
    back: [],
    front: [],
    ground: []
  };

  if (source?.domes || source?.bursts || source?.explosions) {
    Object.assign(result, source);

    result.domes = list(
      source.domes ?? source.bursts ?? source.explosions
    );

    result.debris = list(source.debris ?? source.fragments);
    result.shockwaves = list(source.shockwaves ?? source.shockWaves);
  } else if (source) {
    const entries = list(
      source.particles ?? source.items ?? source
    );

    result.particles = entries;

    for (const particle of entries) {
      const kind = String(
        particle.kind ??
        particle.effectType ??
        particle.particleType ??
        particle.type ??
        ''
      ).toLowerCase();

      if (/dome|burst|explosion/.test(kind)) {
        result.domes.push(particle);
      } else if (/spark|ember/.test(kind)) {
        result.sparks.push(particle);
      } else if (kind.includes('smoke')) {
        result.smoke.push(particle);
      } else if (/debris|fragment|rubble/.test(kind)) {
        result.debris.push(particle);
      } else if (kind.includes('dust')) {
        result.dust.push(particle);
      } else if (/shock|wave/.test(kind)) {
        result.shockwaves.push(particle);
      } else if (kind.includes('light')) {
        result.lights.push(particle);
      } else {
        result.energy.push(particle);
      }

      if (particle.layer === 'back') result.back.push(particle);
      else if (particle.layer === 'ground') result.ground.push(particle);
      else result.front.push(particle);
    }
  }

  result.bursts = result.domes;
  result.explosions = result.domes;
  result.items = result.particles;

  return result;
}

function mergeBuilding(game, building) {
  const id = objectId(building);

  if (id == null) return building;

  const state = game.setpieces?.getBuildingState?.(id);

  if (!state) return building;

  return {
    ...building,
    ...state,

    id: building.id ?? state.id,

    type: state.type ?? building.type,
    kind: state.kind ?? building.kind,

    x: finite(state.x, building.x),
    y: finite(state.y, building.y),

    width: finite(state.width, building.width),
    height: finite(state.height, building.height),

    layer: building.layer ?? state.layer,
    seed: building.seed ?? state.seed,
    style: building.style ?? state.style,

    state,
    buildingState: state,
    original: building
  };
}

function getBossVisual(game, state) {
  const controller = game.bossController ?? game.boss;

  const entity = controller?.entity ??
    game.bossEntity ??
    state.boss?.entity ??
    state.boss;

  if (!entity) return null;

  const visual = controller?.getVisualState?.();

  if (!visual || visual === entity) return entity;

  const data = visual.entity ?? visual.boss ?? visual;

  return {
    ...entity,
    ...data,

    x: finite(data.x, entity.x),
    y: finite(data.y, entity.y),

    components: data.components ?? visual.components ?? entity.components,
    beams: data.beams ?? visual.beams ?? entity.beams,

    visualState: visual,
    entity
  };
}

export function sortRenderItems(items) {
  return items.sort((a, b) => {
    const depth = layerOrder(a) - layerOrder(b);

    if (Math.abs(depth) > 0.0001) return depth;

    const ay = finite(a.sortY ?? a.baseY ?? a.y);
    const by = finite(b.sortY ?? b.baseY ?? b.y);

    if (ay !== by) return ay - by;

    const dx = finite(a.x) - finite(b.x);

    if (dx !== 0) return dx;

    const first = String(objectId(a) ?? '');
    const second = String(objectId(b) ?? '');

    return first < second ? -1 : first > second ? 1 : 0;
  });
}

export function calculateSceneLighting(frame, position) {
  const point = position ?? frame.hero ?? { x: 0, y: 0 };

  const x = finite(point.x);
  const y = finite(point.y) -
    finite(point.visualHeight ?? point.height) * 0.49;

  let warm = 0;
  let cool = 0;
  let amount = 0;
  let directionX = 0;
  let directionY = 0;

  let strongest = null;
  let strongestWeight = 0;

  for (const light of frame.lights ?? []) {
    const radius = Math.max(
      1,
      finite(light.radius ?? light.range, 117)
    );

    const dx = finite(light.x) - x;
    const dy = finite(light.y) - y;

    const distance = Math.hypot(dx, dy);

    if (distance >= radius * 1.57) continue;

    const weight = (
      1 - smoothstep(0, radius * 1.57, distance)
    ) * finite(
      light.intensity ?? light.strength ?? light.opacity,
      1
    );

    const color = String(light.color ?? '').toLowerCase();

    const blue = light.cool ||
      color.includes('cyan') ||
      color.includes('blue') ||
      /^#[0-7][0-9a-f][89a-f][0-9a-f][c-f][0-9a-f]/.test(color);

    if (blue) cool += weight;
    else warm += weight;

    amount += weight;

    const reciprocal = 1 / Math.max(1, distance);

    directionX += dx * reciprocal * weight;
    directionY += dy * reciprocal * weight;

    if (weight > strongestWeight) {
      strongest = light;
      strongestWeight = weight;
    }
  }

  const total = Math.max(0.0001, amount);
  const warmth = saturate(warm * 0.73);
  const blue = saturate(cool * 0.79);

  const direction = {
    x: clamp(directionX / total, -1, 1),
    y: clamp(directionY / total, -1, 1)
  };

  return {
    warm: warmth,
    cool: blue,
    warmth,

    fire: warmth,
    firelight: warmth,
    blue,

    intensity: saturate(amount * 0.71),
    strength: saturate(amount * 0.71),

    ambient: 1,
    rim: 0.73 + blue * 0.27,
    exposure: 1 + warmth * 0.13,

    direction,
    directionX: direction.x,
    directionY: direction.y,
    x: direction.x,
    y: direction.y,

    color: strongest?.color ?? '#ff9a43',
    strongest,

    quality: frame.quality,
    scale: frame.camera.scale,
    time: frame.time
  };
}

export function createFrameContext(
  surface,
  camera,
  state = {},
  shot = {},
  alpha = 1
) {
  const viewport = surface.viewport;

  const view = typeof camera.sample === 'function'
    ? camera.sample(alpha)
    : camera;

  const transform = view.transform ?? getCameraTransform(view, viewport);

  const width = viewport.width;
  const height = viewport.height;

  const scale = Math.max(0.0001, finite(view.scale, 1));

  const dpr = finite(
    viewport.dpr ?? viewport.pixelRatio ?? surface.dpr,
    1
  );

  const bounds = view.bounds ??
    transformedBounds(transform, viewport);

  const time = finite(
    state.renderTime ?? state.time ?? state.seconds,
    finite(state.tick) * CLOCK.dt
  );

  const transforms = new Map([[1, transform]]);

  function transformFor(depth = 1) {
    let current = transforms.get(depth);

    if (!current) {
      current = getParallaxTransform(view, depth);
      transforms.set(depth, current);
    }

    return current;
  }

  const horizon = finite(
    view.horizonY ?? view.horizon,
    height * 0.559
  );

  const groundY = finite(
    view.groundY ?? state.groundY,
    WORLD.groundY ?? 0
  );

  const frame = {
    ctx: surface.context,
    context: surface.context,

    surface,
    viewport,

    width,
    height,
    w: width,
    h: height,

    screenWidth: width,
    screenHeight: height,

    dpr,
    pixelRatio: dpr,

    physicalWidth: viewport.pixelWidth ??
      viewport.physicalWidth ??
      Math.round(width * dpr),

    physicalHeight: viewport.pixelHeight ??
      viewport.physicalHeight ??
      Math.round(height * dpr),

    aspect: width / Math.max(1, height),
    portrait: height > width,

    state,
    shot,

    alpha: saturate(alpha),

    time,
    seconds: time,
    simulationTime: finite(state.simulationTime ?? state.time, time),

    tick: state.tick ?? view.tick ?? 0,

    camera: view,
    view,

    transform,
    transforms,
    transformFor,

    scale,
    zoom: scale,
    renderScale: scale * dpr,

    bounds,
    visibleBounds: bounds,
    expandedBounds: expandBounds(bounds, MARGIN),

    horizon,
    horizonY: horizon,
    horizonRatio: finite(view.horizonRatio, 0.559),

    groundY,

    screenGroundY: finite(
      view.screenGroundY,
      groundY * scale + transform.f
    ),

    worldWidth: width / scale,
    worldHeight: height / scale,

    left: bounds.left,
    right: bounds.right,
    top: bounds.top,
    bottom: bounds.bottom,

    zoneId: state.zoneId ??
      shot.zoneId ??
      view.zoneId ??
      ZONE_IDS.PLAINS,

    zone: state.zone,
    mode: state.mode ?? shot.mode ?? 'action',

    quality: 3,
    detail: 1,

    hero: null,
    boss: null,

    enemies: [],
    projectiles: [],
    hazards: [],
    pickups: [],

    surfaces: [],
    platforms: [],
    buildings: [],
    scenery: [],

    lights: [],
    effects: normalizeEffects(null),

    worldToScreen(x, y, depth = 1) {
      if (typeof x === 'object') {
        depth = x.depth ?? depth;
        y = x.y;
        x = x.x;
      }

      const tr = transformFor(depth);

      return {
        x: x * tr.scale + tr.e,
        y: y * tr.scale + tr.f
      };
    },

    screenToWorld(x, y) {
      if (typeof x === 'object') {
        y = x.y;
        x = x.x;
      }

      return {
        x: (x - transform.e) / transform.scale,
        y: (y - transform.f) / transform.scale
      };
    },

    getLight: position => calculateSceneLighting(frame, position),
    lightingAt: position => calculateSceneLighting(frame, position)
  };

  return frame;
}

export class Renderer {
  constructor(surface) {
    if (!surface) throw new TypeError('Renderer requires a Surface');

    this.surface = surface;
    this.viewport = surface.viewport;

    this.cache = new SurfaceCache(DEFAULT_BUDGET);

    this.sky = new SkyGridRenderer(this.cache);
    this.architecture = new ArchitectureRenderer(this.cache);
    this.scenery = new SceneryRenderer(this.cache);
    this.hero = new HeroRenderer(this.cache);
    this.machines = new MachineRenderer(this.cache);
    this.colossus = new ColossusRenderer(this.cache);
    this.effects = new EffectsRenderer(this.cache);
    this.screens = new ScreenRenderer(this.cache);

    this.painters = {
      sky: this.sky,
      architecture: this.architecture,
      scenery: this.scenery,
      hero: this.hero,
      machine: this.machines,
      machines: this.machines,
      boss: this.colossus,
      colossus: this.colossus,
      effects: this.effects,
      screens: this.screens
    };

    this.game = null;
    this.quality = 3;

    this.initialized = false;
    this.destroyed = false;

    this.frame = null;

    this._lastWidth = 0;
    this._lastHeight = 0;
    this._lastDpr = 0;

    this._lastZone = null;

    this._qualityCandidate = 3;
    this._qualityCount = 0;

    this._preparedScene = null;
    this._lastPreparation = -Infinity;
    this._frameCounter = 0;

    this._vignette = null;

    this.stats = {
      frames: 0,

      renderMs: 0,
      averageRenderMs: 0,
      peakRenderMs: 0,

      backgroundMs: 0,
      worldMs: 0,
      actorsMs: 0,
      foregroundMs: 0,
      interfaceMs: 0,

      visibleBuildings: 0,
      visibleScenery: 0,
      visibleEnemies: 0,
      visibleProjectiles: 0,
      visibleParticles: 0,
      visibleLights: 0,

      quality: this.quality,

      cachePixelBudget: DEFAULT_BUDGET,
      cachePixels: 0,

      invalidations: 0,
      resizes: 0
    };
  }

  initialize(game) {
    if (this.destroyed) {
      throw new Error('Renderer has been destroyed');
    }

    this.game = game;
    this.resize(this.surface.viewport);
    this.initialized = true;

    return this;
  }

  resize(viewport = this.surface.viewport) {
    this.viewport = viewport;

    const width = viewport.width;
    const height = viewport.height;
    const dpr = viewport.dpr ?? viewport.pixelRatio ?? 1;

    if (
      width === this._lastWidth &&
      height === this._lastHeight &&
      Math.abs(dpr - this._lastDpr) < 0.001
    ) return this;

    const oldPixels = this._lastWidth * this._lastHeight *
      this._lastDpr * this._lastDpr;

    const newPixels = width * height * dpr * dpr;

    const changedDpr = Math.abs(this._lastDpr - dpr) > 0.071;

    const changedResolution = oldPixels > 0 &&
      (newPixels / oldPixels > 1.73 || newPixels / oldPixels < 0.57);

    if (
      this._lastWidth > 0 &&
      (changedDpr || changedResolution)
    ) {
      this.invalidateCaches();
    }

    this._lastWidth = width;
    this._lastHeight = height;
    this._lastDpr = dpr;

    this._vignette = null;

    this.sky.prepare(viewport, this.quality);
    this.effects.prepare(this.quality, viewport);
    this.screens.resize(viewport);

    this.stats.resizes++;

    return this;
  }

  setQuality(quality) {
    const value = clamp(
      Math.round(
        finite(quality?.level ?? quality?.quality ?? quality, 3)
      ),
      0,
      3
    );

    if (value === this.quality) return false;

    this.quality = value;
    this.stats.quality = value;

    this.sky.prepare(this.viewport, value);
    this.effects.prepare(value, this.viewport);

    const particles = this.game?.particles ?? this.game?.particleSystem;

    particles?.setQuality?.(value);

    this.cache.trim();

    return true;
  }

  _adjustQuality(frameStats) {
    if (
      !frameStats ||
      this._frameCounter < 31 ||
      this._frameCounter % 17 !== 0
    ) return;

    const requested = getRenderQuality(frameStats, this.viewport);

    let target = clamp(
      Math.round(
        finite(requested?.quality ?? requested?.level ?? requested, this.quality)
      ),
      0,
      3
    );

    const average = this.stats.averageRenderMs;

    if (average > 21) {
      target = Math.min(target, Math.max(0, this.quality - 1));
    } else if (average > 14.7 && target > this.quality) {
      target = this.quality;
    }

    if (target !== this._qualityCandidate) {
      this._qualityCandidate = target;
      this._qualityCount = 1;
    } else {
      this._qualityCount++;
    }

    const required = target < this.quality ? 2 : 7;

    if (
      target !== this.quality &&
      this._qualityCount >= required
    ) {
      this.setQuality(
        this.quality + Math.sign(target - this.quality)
      );

      this._qualityCount = 0;
    }
  }

  buildFrame(game, camera, director, alpha = 1) {
    const t = saturate(alpha);

    const state = game.getRenderState?.(t) ?? {};

    const shot = director?.getShot?.(t) ?? camera.shot ?? {};

    const frame = createFrameContext(
      this.surface,
      camera,
      state,
      shot,
      t
    );

    frame.renderer = this;
    frame.cache = this.cache;
    frame.game = game;
    frame.director = director;

    frame.terrain = game.terrain;
    frame.setpieces = game.setpieces;

    frame.quality = this.quality;
    frame.qualityLevel = this.quality;
    frame.detail = DETAIL[this.quality];

    frame.frameIndex = this._frameCounter;

    frame.zoneId = game.zoneId ?? frame.zoneId;
    frame.zone = game.zone ?? state.zone;
    frame.mode = game.mode ?? frame.mode;

    frame.title = Boolean(
      shot.title || frame.mode === GAME.modes.TITLE
    );

    frame.victory = Boolean(game.victory);

    frame.directorActive = Boolean(
      director?.active ?? game.directorActive
    );

    frame.directorTime = shot.directorTime ?? director?.seconds ?? 0;
    frame.sceneTime = shot.localTime ?? shot.time ?? 0;

    // Character painters own skeletal interpolation. Render-state effects
    // have already been interpolated by ParticleSystem exactly once.
    frame.time = frame.directorActive
      ? finite(shot.directorTime, state.time ?? game.time)
      : finite(state.renderTime ?? state.time, game.time);

    frame.seconds = frame.time;
    frame.simulationTime = finite(game.time, frame.simulationTime);
    frame.tick = game.tick ?? frame.tick;

    frame.hero = game.hero ?? state.hero;
    frame.player = frame.hero;

    frame.heroPosition = state.hero ??
      interpolation(frame.hero, t);

    frame.boss = getBossVisual(game, state);
    frame.bossController = game.bossController ?? game.boss;

    frame.horizonY = finite(getHorizon(frame), frame.horizonY);
    frame.horizon = frame.horizonY;

    this.collectVisible(frame, game);
    this.collectLights(frame, game);

    frame.light = calculateSceneLighting(frame, frame.heroPosition);
    frame.lighting = frame.light;
    frame.heroLight = frame.light;

    return frame;
  }

  collectVisible(frame, game) {
    const { state, terrain, expandedBounds: bounds } = frame;

    const allBounds = {
      left: bounds.left,
      top: bounds.top,
      right: bounds.right,
      bottom: bounds.bottom
    };

    const laneBounds = new Map();

    const boundsForDepth = depth => {
      let band = laneBounds.get(depth);

      if (!band) {
        band = transformedBounds(
          frame.transformFor(depth),
          frame.viewport,
          157
        );

        laneBounds.set(depth, band);
      }

      return band;
    };

    for (const depth of DEPTH_VALUES) {
      const band = boundsForDepth(depth);

      allBounds.left = Math.min(allBounds.left, band.left);
      allBounds.right = Math.max(allBounds.right, band.right);
      allBounds.top = Math.min(allBounds.top, band.top);
      allBounds.bottom = Math.max(allBounds.bottom, band.bottom);
    }

    frame.laneBounds = laneBounds;
    frame.boundsForDepth = boundsForDepth;

    const districtBounds = expandBounds(allBounds, 97);
    frame.districtBounds = districtBounds;

    terrain?.ensureRange?.(
      districtBounds.left,
      districtBounds.right
    );

    const buildings = collectTerrainItems(
      terrain,
      'queryBuildings',
      districtBounds,
      state.buildings
    );

    const scenery = collectTerrainItems(
      terrain,
      'queryScenery',
      districtBounds,
      state.scenery
    );

    const visibleBuildings = [];

    for (const building of buildings) {
      const object = mergeBuilding(game, building);

      const band = boundsForDepth(depthOf(object));

      const width = finite(object.width ?? object.w, 213);
      const height = finite(object.height ?? object.h, 217);

      const x = finite(object.x ?? object.centerX);
      const y = finite(object.y ?? object.baseY, frame.groundY);

      if (
        x + width < band.left ||
        x - width > band.right ||
        y + height * 0.49 < band.top ||
        y - height * 1.79 > band.bottom
      ) continue;

      if (
        object.destroyed &&
        !object.collapsing &&
        !object.sections &&
        !object.rubble
      ) continue;

      visibleBuildings.push(object);
    }

    const visibleScenery = [];

    for (const object of scenery) {
      const band = boundsForDepth(depthOf(object));

      const x = finite(object.x ?? object.centerX);

      const extent = Math.max(
        137,
        finite(object.width, 0),
        finite(object.height, 0)
      );

      if (
        x + extent < band.left ||
        x - extent > band.right
      ) continue;

      visibleScenery.push(object);
    }

    frame.buildings = sortRenderItems(visibleBuildings);
    frame.scenery = sortRenderItems(visibleScenery);

    frame.buildingGroups = groupByLayer(frame.buildings, 'building');
    frame.sceneryGroups = groupByLayer(frame.scenery, 'scenery');

    // Buildings and vegetation share one depth order. A distant palm
    // must never be painted on top of an adjacent occupied dome.
    frame.districtGroups = [
      ...frame.buildingGroups,
      ...frame.sceneryGroups
    ].sort((a, b) =>
      a.depth - b.depth ||
      Number(a.kind === 'scenery') - Number(b.kind === 'scenery')
    );

    frame.surfaces = uniqueObjects(
      list(
        game.querySurfaces?.(bounds) ??
        terrain?.querySurfaces?.(bounds) ??
        state.surfaces
      )
    );

    const platforms = list(
      game.setpieces?.getMovingSurfaces?.() ??
      state.movingSurfaces ??
      state.platforms
    );

    frame.platforms = uniqueObjects(
      platforms.map(platform => {
        if (platform.surface) return platform;

        return game.setpieces?.getPlatform?.(
          platform.platformId ?? platform.pathId ?? platform.id
        ) ?? platform;
      })
    ).filter(platform => {
      const surface = platform.surface ?? platform;

      const left = finite(surface.left ?? surface.x);
      const right = finite(surface.right, left + finite(surface.width));
      const top = finite(surface.top ?? surface.y);

      return right >= bounds.left &&
        left <= bounds.right &&
        top >= bounds.top - 139 &&
        top <= bounds.bottom + 139;
    });

    const visibleSetpieces = game.setpieces?.getVisible?.(bounds);

    frame.setpieceState = visibleSetpieces ?? state.setpieces ?? {};

    frame.rubble = uniqueObjects(
      list(visibleSetpieces?.rubble ?? state.rubble)
    );

    frame.hatches = list(
      visibleSetpieces?.hatches ?? state.hatches
    );

    frame.observatory = visibleSetpieces?.observatory ??
      state.observatory ??
      game.setpieces?.observatory ??
      null;

    frame.enemies = list(
      game.activeEnemies ?? state.enemies
    ).filter(enemy =>
      !enemy.dead &&
      !enemy.destroyed &&
      isVisibleEntity(enemy, bounds, 37)
    );

    frame.enemies.sort((a, b) =>
      finite(a.y) - finite(b.y) ||
      finite(a.x) - finite(b.x)
    );

    frame.projectiles = list(
      game.projectiles ?? state.projectiles
    ).filter(projectile =>
      isVisibleEntity(projectile, bounds, 57)
    );

    frame.hazards = list(game.hazards ?? state.hazards)
      .filter(hazard =>
        isVisibleEntity(hazard, bounds, finite(hazard.radius, 117))
      );

    frame.pickups = list(game.pickups ?? state.pickups)
      .filter(pickup => isVisibleEntity(pickup, bounds, 39));

    frame.effects = normalizeEffects(
      state.effects ??
      state.particles ??
      game.particles?.getVisible?.(bounds)
    );

    frame.particles = frame.effects;

    const fx = frame.effects;

    this.stats.visibleBuildings = frame.buildings.length;
    this.stats.visibleScenery = frame.scenery.length;
    this.stats.visibleEnemies = frame.enemies.length;
    this.stats.visibleProjectiles = frame.projectiles.length;

    this.stats.visibleParticles =
      fx.sparks.length +
      fx.smoke.length +
      fx.debris.length +
      fx.dust.length +
      fx.domes.length +
      fx.shockwaves.length +
      fx.energy.length;

    frame.visible = {
      buildings: frame.buildings,
      scenery: frame.scenery,
      surfaces: frame.surfaces,
      platforms: frame.platforms,
      enemies: frame.enemies,
      projectiles: frame.projectiles,
      hazards: frame.hazards,
      pickups: frame.pickups,
      particles: frame.effects,
      boss: frame.boss
    };

    return frame.visible;
  }

  collectLights(frame, game) {
    const system = game.particles ?? game.particleSystem;

    const source = frame.state.lights ??
      system?.getLights?.(frame.expandedBounds, frame.alpha) ??
      frame.effects.lights ??
      [];

    const lights = [];

    for (const light of list(source)) {
      if (
        !light ||
        light.active === false ||
        finite(light.radius, 1) <= 0
      ) continue;

      const point = interpolation(light, frame.alpha);

      const intensity = finite(
        light.intensity ?? light.strength ?? light.opacity,
        1
      );

      if (intensity <= 0.007) continue;

      lights.push({
        ...point,
        intensity
      });
    }

    for (const shot of frame.projectiles) {
      if (!shot.glow && !shot.luminous && !shot.bossProjectile) {
        continue;
      }

      const point = interpolation(shot, frame.alpha);

      lights.push({
        x: point.x,
        y: point.y,
        radius: finite(shot.lightRadius, 43),
        intensity: 0.31,
        color: shot.color ?? (shot.friendly ? '#7bdcff' : '#ff8c37')
      });
    }

    const boss = frame.boss;

    if (
      boss &&
      !boss.defeated &&
      !boss.dying &&
      boss.active !== false
    ) {
      const heart = boss.heart ??
        boss.components?.heart ??
        boss.components?.get?.('heart');

      if (boss.heartExposed || heart?.exposed) {
        lights.push({
          x: finite(heart?.x, boss.x),
          y: finite(
            heart?.y,
            finite(boss.floorY ?? boss.groundY ?? boss.y) - 171
          ),

          radius: 251,
          color: '#ff822f',

          intensity: 0.63 + Math.sin(frame.time * 11.7) * 0.19
        });
      }
    }

    lights.sort((a, b) =>
      finite(b.radius) * finite(b.intensity, 1) -
      finite(a.radius) * finite(a.intensity, 1)
    );

    frame.lights = lights.slice(0, LIGHT_LIMIT[this.quality]);

    this.stats.visibleLights = frame.lights.length;

    return frame.lights;
  }

  _world(frame, draw, depth = 1) {
    const ctx = frame.ctx;
    const tr = frame.transformFor(depth);

    ctx.save();

    try {
      tr.apply(ctx);
      draw(ctx, tr);
    } finally {
      ctx.restore();
    }
  }

  _withLayer(frame, group, draw) {
    const { depth, layer } = group;
    const transform = frame.transformFor(depth);
    const bounds = frame.boundsForDepth(depth);

    const layerFrame = {
      ...frame,

      layer,
      depth,
      parallax: depth,
      transform,

      bounds,
      visibleBounds: bounds,

      left: bounds.left,
      right: bounds.right,
      top: bounds.top,
      bottom: bounds.bottom
    };

    this._world(frame, ctx => draw(ctx, layerFrame), depth);
  }

  _drawDistrict(frame, foreground) {
    for (const group of frame.districtGroups) {
      if ((group.name === 'foreground') !== foreground) continue;

      this._withLayer(frame, group, (ctx, localFrame) => {
        if (group.kind === 'scenery') {
          if (foreground) {
            this.scenery.drawForeground(
              ctx,
              localFrame,
              group.objects
            );
          } else {
            this.scenery.drawLayer(
              ctx,
              localFrame,
              group.objects,
              group.layer
            );
          }

          return;
        }

        for (const building of group.objects) {
          const kind = String(
            building.kind ?? building.type ?? ''
          ).toLowerCase();

          if (kind.includes('observatory') && frame.observatory) {
            if (!frame.observatoryDrawn) {
              this.architecture.drawObservatory(
                ctx,
                localFrame,
                { ...building, ...frame.observatory }
              );

              frame.observatoryDrawn = true;
            }
          } else {
            this.architecture.drawBuilding(
              ctx,
              localFrame,
              building
            );
          }
        }
      });
    }
  }

  _drawFireReflections(frame) {
    if (this.quality < 1 || !frame.effects.domes.length) return;

    const ctx = frame.ctx;
    const horizon = frame.horizonY;

    ctx.save();

    ctx.beginPath();
    ctx.rect(0, horizon, frame.width, frame.height - horizon);
    ctx.clip();

    ctx.globalCompositeOperation = 'screen';

    for (const dome of frame.effects.domes) {
      if (dome.ground === false || dome.opacity < 0.03) continue;

      const point = frame.worldToScreen(dome.x, dome.y);
      const radius = finite(
        dome.currentRadius,
        dome.radius
      ) * frame.scale;

      if (radius < 2) continue;

      const y = Math.max(horizon, point.y);

      const height = Math.min(
        frame.height * 0.31,
        radius * 0.79
      );

      const x = point.x;

      ctx.save();

      ctx.translate(x, y);
      ctx.scale(radius * 0.91, Math.max(1, height));

      const glow = ctx.createRadialGradient(
        0, 0, 0,
        0, 0, 1
      );

      glow.addColorStop(0, '#ffbb58a9');
      glow.addColorStop(0.27, '#ff86274d');
      glow.addColorStop(0.69, '#f0472819');
      glow.addColorStop(1, '#e82a2900');

      ctx.globalAlpha *= saturate(
        dome.opacity * 0.61 * (dome.intensity ?? 1)
      );

      ctx.fillStyle = glow;
      ctx.fillRect(-1, 0, 2, 1);

      ctx.restore();

      if (this.quality < 2) continue;

      const seed = dome.seed ?? 1;

      for (let i = 0; i < 9; i++) {
        const h = hash32(seed ^ Math.imul(i + 1, 0x719));
        const u = (i + 1) / 10;

        const offset = ((h & 255) / 255 - 0.5) * radius * 0.31;

        const halfWidth = radius *
          (0.09 + ((h >>> 8) & 255) / 255 * 0.23) *
          (1 - u * 0.61);

        const rowY = y + height * u * u;

        ctx.globalAlpha = saturate(
          dome.opacity * (1 - u) * 0.37
        );

        ctx.fillStyle = i % 3 === 0
          ? '#ffe17b'
          : '#ff8b39';

        ctx.fillRect(
          x + offset - halfWidth,
          rowY,
          halfWidth * 2,
          Math.max(0.7, frame.scale * 0.83)
        );
      }
    }

    ctx.restore();
  }

  drawBackground(frame) {
    const ctx = frame.ctx;

    this.sky.drawSky(ctx, frame);
    this.sky.drawAtmosphere(ctx, frame);
    this.sky.drawHorizon(ctx, frame);
    this.sky.drawFloor(ctx, frame);

    this.sky.drawReflections(ctx, frame, frame.lights);

    this._drawFireReflections(frame);

    // Paint the lattice after the reflected fire so the red lines retain
    // their sharp cores even during the opening cover-sized detonation.
    this.sky.drawGrid(ctx, frame);

    if (this.quality > 0) {
      this._world(frame, world => {
        this.scenery.drawDistantTransit(world, frame);
      }, 0.43);
    }

    this._drawDistrict(frame, false);

    if (
      frame.observatory &&
      !frame.observatoryDrawn &&
      frame.zoneId === ZONE_IDS.ARENA
    ) {
      this._world(frame, world => {
        this.architecture.drawObservatory(
          world,
          frame,
          frame.observatory
        );
      });

      frame.observatoryDrawn = true;
    }
  }

  _drawPlayableSurface(ctx, frame, surface) {
    if (
      !surface ||
      surface.moving ||
      surface.visible === false
    ) return;

    const kind = String(
      surface.kind ?? surface.type ?? ''
    ).toLowerCase();

    const material = String(surface.material ?? '').toLowerCase();

    if (
      kind === 'ground' ||
      kind === 'floor' ||
      material === 'grid' ||
      kind.includes('hazard')
    ) return;

    const x = finite(surface.left ?? surface.x);
    const y = finite(surface.top ?? surface.y);

    const width = Math.max(
      0,
      finite(surface.width, finite(surface.right) - x)
    );

    if (width <= 0) return;

    if (/platform|bridge|lift/.test(kind)) {
      this.scenery.drawPlatform(
        ctx,
        {
          ...surface,
          x: x + width * 0.5,
          centerX: x + width * 0.5,
          y,
          width,
          surface
        },
        frame
      );

      return;
    }

    if (
      !/step|ledge|terrace|stair/.test(kind) &&
      frame.zoneId !== ZONE_IDS.TOWER
    ) return;

    const thickness = clamp(finite(surface.height, 31), 13, 71);
    const lip = Math.min(13, thickness * 0.39);

    const wall = ctx.createLinearGradient(0, y, 0, y + thickness);

    wall.addColorStop(0, '#f2e8e5');
    wall.addColorStop(0.09, '#b5aad4');
    wall.addColorStop(0.17, '#6c579d');
    wall.addColorStop(0.27, '#453678');
    wall.addColorStop(0.83, '#2c235d');
    wall.addColorStop(1, '#171845');

    ctx.save();

    ctx.beginPath();

    ctx.moveTo(x, y);
    ctx.lineTo(x + width, y);
    ctx.lineTo(x + width, y + thickness - lip);
    ctx.lineTo(x + width - lip, y + thickness);
    ctx.lineTo(x + lip, y + thickness);
    ctx.lineTo(x, y + thickness - lip);

    ctx.closePath();

    ctx.fillStyle = wall;
    ctx.fill();

    ctx.strokeStyle = '#17113d';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.fillStyle = '#fff5db';
    ctx.fillRect(x + 1, y, Math.max(0, width - 2), 1.7);

    ctx.fillStyle = '#b57dba';
    ctx.fillRect(x + 3, y + thickness * 0.33, Math.max(0, width - 6), 1.3);

    const pitch = 47;

    const first = Math.max(
      0,
      Math.floor((frame.expandedBounds.left - x - 13) / pitch)
    );

    const last = Math.min(
      Math.ceil((width - 26) / pitch),
      Math.ceil((frame.expandedBounds.right - x) / pitch)
    );

    for (let i = first; i < last; i++) {
      const offset = 13 + i * pitch;

      ctx.fillStyle = '#211b4f';
      ctx.fillRect(
        x + offset,
        y + thickness * 0.39,
        3.7,
        thickness * 0.43
      );

      ctx.fillStyle = '#ad99c1';
      ctx.fillRect(
        x + offset + 3.7,
        y + thickness * 0.39,
        1.1,
        thickness * 0.43
      );

      if ((i & 1) === 0) {
        const lightWidth = Math.max(0, Math.min(9, width - offset - 9));

        ctx.fillStyle = '#fead44';
        ctx.fillRect(
          x + offset + 7.1,
          y + thickness * 0.57,
          lightWidth,
          2.7
        );

        ctx.fillStyle = '#fff2c2';
        ctx.fillRect(
          x + offset + 7.1,
          y + thickness * 0.57,
          lightWidth,
          0.73
        );
      }
    }

    ctx.restore();
  }

  _drawHazardWarnings(ctx, frame) {
    for (const hazard of frame.hazards) {
      const delay = finite(
        hazard.delay ?? hazard.telegraph ?? hazard.warningDuration
      );

      const age = finite(hazard.age ?? hazard.elapsed);

      const remaining = finite(
        hazard.delayRemaining,
        delay - age
      );

      if (
        remaining <= 0 ||
        hazard.triggered ||
        hazard.detonated ||
        hazard.warning === false
      ) continue;

      const point = interpolation(hazard, frame.alpha);

      const radius = Math.max(
        9,
        finite(hazard.radius ?? hazard.maxRadius, 57)
      );

      const strength = 1 - saturate(
        remaining / Math.max(0.01, delay)
      );

      const pulse = 0.69 + Math.sin(frame.time * 31) * 0.27;

      ctx.save();

      ctx.translate(point.x, point.y);

      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= pulse * (0.47 + strength * 0.47);

      const halo = ctx.createRadialGradient(
        0, 0, 0,
        0, 0, radius
      );

      halo.addColorStop(0, '#ffae447f');
      halo.addColorStop(0.57, '#ff732833');
      halo.addColorStop(1, '#ff5f2200');

      ctx.save();
      ctx.scale(1, 0.29);

      ctx.fillStyle = halo;
      ctx.fillRect(-radius, -radius, radius * 2, radius * 2);

      ctx.restore();

      ctx.beginPath();

      ctx.ellipse(
        0,
        0,
        radius * (0.71 + strength * 0.29),
        radius * 0.173,
        0,
        0,
        Math.PI * 2
      );

      ctx.strokeStyle = '#ffbb48';
      ctx.lineWidth = 1.9;

      ctx.setLineDash([7, 5]);
      ctx.lineDashOffset = -frame.time * 39;

      ctx.stroke();

      ctx.setLineDash([]);

      for (const side of [-1, 1]) {
        const x = side * radius * 0.71;
        const h = 5 + strength * 11;

        ctx.beginPath();
        ctx.moveTo(x - 3, -3);
        ctx.lineTo(x, -h);
        ctx.lineTo(x + 3, -3);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  drawWorld(frame) {
    this._world(frame, ctx => {
      for (const surface of frame.surfaces) {
        this._drawPlayableSurface(ctx, frame, surface);
      }

      for (const platform of frame.platforms) {
        const surface = platform.surface ?? platform;

        const type = String(
          platform.kind ?? platform.type ?? surface.kind ?? ''
        ).toLowerCase();

        if (type.includes('lift')) {
          this.scenery.drawLift(ctx, platform, frame);
        } else {
          this.scenery.drawPlatform(ctx, platform, frame);
        }
      }

      for (const rubble of frame.rubble) {
        this.architecture.drawRubble(ctx, frame, rubble);
      }

      this._drawHazardWarnings(ctx, frame);

      this.effects.drawGroundEffects(ctx, frame, frame.effects);

      if (
        frame.boss &&
        !frame.boss.defeated &&
        !frame.boss.hidden &&
        frame.boss.state !== 'hidden' &&
        frame.boss.active !== false
      ) {
        this.colossus.drawRearAssembly(ctx, frame, frame.boss);
      }

      this.effects.drawBackEffects(ctx, frame, frame.effects);
    });
  }

  drawBoss(frame) {
    const boss = frame.boss;

    if (
      !boss ||
      boss.hidden ||
      boss.active === false ||
      boss.state === 'hidden' ||
      (boss.defeated && !boss.dying && !boss.collapsing)
    ) return;

    this._world(frame, ctx => {
      this.colossus.drawBody(ctx, frame, boss);
      this.colossus.drawFrontOcclusion(ctx, frame, boss);

      const beams = list(
        boss.beams ?? boss.activeBeams ?? boss.visualState?.beams
      );

      for (const beam of beams) {
        if (
          beam.visible === false ||
          (
            beam.active === false &&
            !beam.telegraph &&
            !beam.warning
          )
        ) continue;

        this.colossus.drawEnergySweep(ctx, beam, frame);
      }
    });
  }

  _drawPickup(ctx, frame, pickup) {
    const point = interpolation(pickup, frame.alpha);

    const phase = frame.time * 3.71 + finite(pickup.seed) % 31;

    const x = point.x;
    const y = point.y - 13 + Math.sin(phase) * 3.7;

    const type = String(
      pickup.pickupType ?? pickup.kind ?? 'energy'
    ).toLowerCase();

    const energy = /energy|health|repair/.test(type);

    const color = energy ? '#69f3ff' : '#ffcd4c';
    const radius = 13;

    ctx.save();
    ctx.translate(x, y);

    ctx.save();

    ctx.globalCompositeOperation = 'lighter';

    const halo = ctx.createRadialGradient(
      0, 0, 0,
      0, 0, 31
    );

    halo.addColorStop(0, color);
    halo.addColorStop(0.31, energy ? '#4edffc69' : '#ffb74369');
    halo.addColorStop(1, energy ? '#4edffc00' : '#ffb74300');

    ctx.globalAlpha *= 0.53;
    ctx.fillStyle = halo;
    ctx.fillRect(-31, -31, 62, 62);

    ctx.restore();

    ctx.rotate(Math.sin(phase * 0.79) * 0.139);

    const enamel = ctx.createRadialGradient(
      -4, -6, 1,
      0, 0, radius * 1.17
    );

    enamel.addColorStop(0, '#fffce7');
    enamel.addColorStop(0.27, color);
    enamel.addColorStop(0.71, energy ? '#1688d3' : '#d46d15');
    enamel.addColorStop(1, '#28245b');

    ctx.beginPath();

    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4 + Math.PI / 8;

      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius;

      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }

    ctx.closePath();

    ctx.fillStyle = enamel;
    ctx.fill();

    ctx.strokeStyle = '#fff2c4';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.fillStyle = '#16214a';

    if (energy) {
      ctx.fillRect(-2.1, -7.1, 4.2, 14.2);
      ctx.fillRect(-7.1, -2.1, 14.2, 4.2);
    } else {
      ctx.beginPath();
      ctx.moveTo(1, -8);
      ctx.lineTo(-5, 1);
      ctx.lineTo(-1, 1);
      ctx.lineTo(-3, 8);
      ctx.lineTo(6, -2);
      ctx.lineTo(1, -2);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  _drawHeroSeparation(ctx, frame) {
    const hero = frame.heroPosition;

    if (
      !hero ||
      hero.hidden ||
      hero.visible === false ||
      hero.dead
    ) return;

    const height = finite(
      hero.visualHeight ?? hero.renderHeight ?? hero.height,
      198
    ) * finite(hero.visualScale, 1);

    const crouch = hero.crouching ? 0.79 : 1;

    const cx = hero.x;
    const cy = hero.y - height * crouch * 0.53;

    ctx.save();

    ctx.translate(cx, cy);
    ctx.scale(height * 0.47, height * crouch * 0.69);

    const shade = ctx.createRadialGradient(
      0, 0, 0,
      0, 0, 1
    );

    shade.addColorStop(0, '#100b30a3');
    shade.addColorStop(0.49, '#100b3049');
    shade.addColorStop(0.77, '#100b3019');
    shade.addColorStop(1, '#100b3000');

    ctx.globalAlpha *= frame.title ? 0.71 : 0.53;
    ctx.fillStyle = shade;
    ctx.fillRect(-1, -1, 2, 2);

    ctx.restore();
  }

  drawActors(frame) {
    this.drawBoss(frame);

    this._world(frame, ctx => {
      const hero = frame.hero;

      if (this.quality >= 2) {
        for (const enemy of frame.enemies) {
          this.machines.drawMachineReflection(ctx, frame, enemy);
        }

        if (hero && !hero.hidden) {
          this.hero.drawReflection(ctx, frame, hero);
        }
      }

      for (const enemy of frame.enemies) {
        this.machines.drawMachineShadow(ctx, frame, enemy);
      }

      if (hero && !hero.hidden) {
        this.hero.drawShadow(ctx, frame, hero);
      }

      for (const pickup of frame.pickups) {
        this._drawPickup(ctx, frame, pickup);
      }

      for (const enemy of frame.enemies) {
        this.machines.drawEnemy(ctx, frame, enemy);
      }

      if (
        hero &&
        !hero.hidden &&
        hero.visible !== false &&
        !hero.pendingRemoval
      ) {
        if (this.quality > 0) {
          this._drawHeroSeparation(ctx, frame);
        }

        this.hero.draw(ctx, frame, hero);
      }

      this.effects.drawProjectiles(ctx, frame, frame.projectiles);
    });
  }

  drawForeground(frame) {
    this._drawDistrict(frame, true);

    this._world(frame, ctx => {
      const effects = frame.effects;

      if (effects.debris.length) {
        this.effects.drawDebris(
          ctx,
          effects.debris,
          frame,
          this.painters
        );
      }

      this.effects.drawFrontEffects(ctx, frame, effects);

      if (this.quality > 0 && frame.lights.length) {
        this.effects.drawLightPass(ctx, frame, frame.lights);
      }
    });
  }

  drawFinishing(frame) {
    const ctx = frame.ctx;
    const w = frame.width;
    const h = frame.height;

    ctx.save();

    ctx.globalCompositeOperation = 'source-over';

    if (!this._vignette) {
      const vignette = ctx.createRadialGradient(
        w * 0.49,
        h * 0.47,
        Math.min(w, h) * 0.379,

        w * 0.49,
        h * 0.47,
        Math.hypot(w, h) * 0.59
      );

      vignette.addColorStop(0, '#11072c00');
      vignette.addColorStop(0.61, '#11072c00');
      vignette.addColorStop(0.89, '#10062619');
      vignette.addColorStop(1, '#09051e39');

      this._vignette = vignette;
    }

    ctx.fillStyle = this._vignette;
    ctx.fillRect(0, 0, w, h);

    ctx.restore();

    this.effects.drawScreenAccents(ctx, frame);
  }

  drawInterface(frame, game, director) {
    const ctx = frame.ctx;

    ctx.save();

    try {
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([]);

      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;

      if ('filter' in ctx) ctx.filter = 'none';

      this.screens.draw(ctx, frame, game, director);
    } finally {
      ctx.restore();
    }
  }

  prepareUpcomingScene(game, director) {
    if (
      !director?.active ||
      !this.frame ||
      this.quality < 2
    ) return false;

    const shot = this.frame.shot;

    const remaining = finite(shot.duration, Infinity) -
      finite(shot.localTime);

    const preparationId = `${director.loop}:${shot.sceneId}`;

    if (
      remaining > 1.17 ||
      remaining < 0.071 ||
      this._preparedScene === preparationId
    ) return false;

    const now = nowMs();

    if (now - this._lastPreparation < 137) return false;

    const camera = this.frame.camera;

    const left = camera.right + camera.worldWidth * 0.039;
    const right = left + camera.worldWidth * 0.79;

    game.terrain?.ensureRange?.(left, right);

    const bounds = {
      left,
      right,

      top: camera.top - 317,
      bottom: camera.bottom + 139,

      x: left,
      y: camera.top - 317,

      width: right - left,
      height: camera.worldHeight + 456
    };

    const candidates = list(
      game.terrain?.queryBuildings?.(bounds)
    );

    const next = candidates.find(building =>
      building &&
      !building.dynamic &&
      !building.destroyed &&
      building.active !== false
    );

    if (next) {
      this.architecture.prepareBuilding(
        next,
        this.frame.renderScale,
        this.quality
      );
    }

    this._preparedScene = preparationId;
    this._lastPreparation = now;

    return Boolean(next);
  }

  render(game, camera, director = null, alpha = 1, frameStats = null) {
    if (this.destroyed) return null;

    if (!this.initialized) this.initialize(game);

    this.game = game;

    const start = nowMs();

    this.surface.beginFrame();

    let frame = null;

    try {
      const viewport = this.surface.viewport;
      const dpr = viewport.dpr ?? viewport.pixelRatio ?? 1;

      if (
        viewport.width !== this._lastWidth ||
        viewport.height !== this._lastHeight ||
        Math.abs(dpr - this._lastDpr) > 0.001
      ) {
        this.resize(viewport);
        camera.resize?.(viewport);
      }

      this._frameCounter++;
      this._adjustQuality(frameStats);

      if (
        game.particles &&
        game.particles.quality !== this.quality
      ) {
        game.particles.setQuality?.(this.quality);
      }

      frame = this.buildFrame(
        game,
        camera,
        director,
        saturate(alpha)
      );

      this.frame = frame;

      const ctx = frame.ctx;

      ctx.save();

      try {
        let previous = nowMs();

        this.drawBackground(frame);

        let current = nowMs();

        this.stats.backgroundMs = current - previous;
        previous = current;

        this.drawWorld(frame);

        current = nowMs();
        this.stats.worldMs = current - previous;
        previous = current;

        this.drawActors(frame);

        current = nowMs();
        this.stats.actorsMs = current - previous;
        previous = current;

        this.drawForeground(frame);
        this.drawFinishing(frame);

        current = nowMs();
        this.stats.foregroundMs = current - previous;
        previous = current;

        this.drawInterface(frame, game, director);

        current = nowMs();
        this.stats.interfaceMs = current - previous;

        if (
          current - start < 10.7 &&
          this._frameCounter % 11 === 0
        ) {
          this.prepareUpcomingScene(game, director);
        }
      } finally {
        ctx.restore();
      }
    } finally {
      this.surface.endFrame();
    }

    if (this._frameCounter % 31 === 0) {
      this.cache.trim();
    }

    const elapsed = nowMs() - start;

    this.stats.frames++;
    this.stats.renderMs = elapsed;

    this.stats.averageRenderMs += (
      elapsed - this.stats.averageRenderMs
    ) * (this.stats.frames === 1 ? 1 : 0.071);

    this.stats.peakRenderMs = Math.max(
      this.stats.peakRenderMs,
      elapsed
    );

    this.stats.cachePixels = finite(
      this.cache.pixelCount ??
      this.cache.pixels ??
      this.cache.totalPixels ??
      this.cache.stats?.pixels
    );

    if (frameStats) {
      frameStats.renderMs = elapsed;
      frameStats.quality = this.quality;
    }

    this._lastZone = game.zoneId;

    return frame;
  }

  invalidateCaches() {
    this.sky.invalidate();
    this.architecture.invalidate();
    this.scenery.invalidate();
    this.hero.invalidate();
    this.machines.invalidate();
    this.colossus.invalidate();
    this.effects.invalidate();

    this.cache.clear();

    this._vignette = null;
    this._preparedScene = null;

    this.stats.invalidations++;

    return this;
  }

  destroy() {
    if (this.destroyed) return;

    this.invalidateCaches();

    this.frame = null;
    this.game = null;

    this.initialized = false;
    this.destroyed = true;
  }
}