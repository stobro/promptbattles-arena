import {
  TAU,
  clamp,
  saturate,
  lerp,
  smoothstep,
  hash32,
  createRng
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  PARTICLES,
  EVENT_TYPES
} from '../data/tuning.js';

const STEP = CLOCK.dt;

const BUDGETS = Object.freeze({
  sparks: PARTICLES.maxSparks ?? PARTICLES.sparkCapacity ?? 1152,
  smoke: PARTICLES.maxSmoke ?? PARTICLES.smokeCapacity ?? 287,
  debris: PARTICLES.maxDebris ?? PARTICLES.debrisCapacity ?? 359,
  dust: PARTICLES.maxDust ?? PARTICLES.dustCapacity ?? 192,
  domes: PARTICLES.maxExplosions ?? PARTICLES.domeCapacity ?? 83,
  lights: PARTICLES.maxLights ?? PARTICLES.lightCapacity ?? 137,
  shockwaves: PARTICLES.maxShockwaves ?? PARTICLES.shockwaveCapacity ?? 91,
  energy: PARTICLES.maxEnergy ?? PARTICLES.energyCapacity ?? 173
});

const QUALITY_MULTIPLIERS = Object.freeze([0.27, 0.49, 0.74, 1]);
const POOL_NAMES = Object.freeze(Object.keys(BUDGETS));

const EVENT_NAMES = new Map(
  Object.entries(EVENT_TYPES).map(([key, value]) => [value, key])
);

const PARTS = Object.freeze({
  brassback: [
    'shell', 'leg', 'leg', 'joint', 'bellows',
    'lens', 'plate', 'gear', 'foot', 'casing'
  ],
  iris: [
    'shutter', 'ring', 'lens', 'barrel',
    'casing', 'joint', 'plate', 'ring'
  ],
  pendulum: [
    'fin', 'fin', 'core', 'ring', 'lens', 'housing', 'plate'
  ],
  inductionPod: [
    'shell', 'shell', 'ring', 'joint', 'core', 'gear', 'plate'
  ],
  architecture: [
    'ceramic', 'brass', 'conduit', 'window', 'rubble', 'rib', 'slab'
  ],
  kilnRegent: [
    'mantle', 'crown', 'furnace', 'valve',
    'plate', 'ring', 'column', 'gear'
  ]
});

const SPARK_COLORS = Object.freeze([
  '#fff8bb',
  '#ffdf59',
  '#ffae32',
  '#ff7221',
  '#ffd387'
]);

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clone(value) {
  if (value == null) return value;

  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Presentation payloads may contain non-cloneable controller views.
    }
  }

  const seen = new Map();

  function copy(item) {
    if (item == null || typeof item !== 'object') return item;
    if (seen.has(item)) return seen.get(item);

    if (ArrayBuffer.isView(item)) return item.slice();

    if (item instanceof Map) {
      const result = new Map();
      seen.set(item, result);

      for (const [key, entry] of item) {
        result.set(copy(key), copy(entry));
      }

      return result;
    }

    if (item instanceof Set) {
      const result = new Set();
      seen.set(item, result);

      for (const entry of item) result.add(copy(entry));
      return result;
    }

    const result = Array.isArray(item) ? [] : {};
    seen.set(item, result);

    for (const [key, entry] of Object.entries(item)) {
      if (typeof entry !== 'function') result[key] = copy(entry);
    }

    return result;
  }

  return copy(value);
}

function eventKey(event) {
  const raw = EVENT_NAMES.get(event.type) ??
    event.type ??
    event.kind ??
    '';

  return String(raw)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toUpperCase();
}

function pointOf(source) {
  return {
    x: finite(
      source?.x ??
      source?.position?.x ??
      source?.origin?.x ??
      source?.point?.x
    ),
    y: finite(
      source?.y ??
      source?.position?.y ??
      source?.origin?.y ??
      source?.point?.y
    )
  };
}

function visibleAt(item, bounds) {
  if (!bounds) return true;

  if (item.start && item.end) {
    const margin = item.width ?? 13;

    return Math.min(item.start.x, item.end.x) <= bounds.right + margin &&
      Math.max(item.start.x, item.end.x) >= bounds.left - margin &&
      Math.min(item.start.y, item.end.y) <= bounds.bottom + margin &&
      Math.max(item.start.y, item.end.y) >= bounds.top - margin;
  }

  const radius = Math.max(
    item.maxRadius ?? 0,
    item.radius ?? 0,
    item.size ?? 0,
    item.width ?? 0,
    item.height ?? 0,
    item.length ?? 0,
    3
  );

  const margin = radius * (item.kind === 'light' ? 1 : 1.47);

  return item.x >= bounds.left - margin &&
    item.x <= bounds.right + margin &&
    item.y >= bounds.top - margin &&
    item.y <= bounds.bottom + margin;
}

function resetSlot(slot, data) {
  // Preserve the common shape of recycled particles. Deleting every
  // property on every acquisition forces most engines into dictionary mode.
  for (const key in slot) {
    if (!Object.prototype.hasOwnProperty.call(data, key)) {
      delete slot[key];
    }
  }

  return Object.assign(slot, data);
}

function makeParticleData(kind, origin, spec = {}) {
  const { x, y } = pointOf(origin);

  const lifetime = Math.max(
    STEP,
    finite(spec.lifetime ?? spec.duration ?? spec.life, 0.71)
  );

  const radius = Math.max(0, finite(spec.radius ?? spec.size, 3));
  const size = Math.max(0, finite(spec.size, radius));
  const rotation = finite(spec.rotation);
  const scale = finite(spec.scale, 1);
  const opacity = saturate(finite(spec.opacity, 1));

  const angularVelocity = finite(
    spec.angularVelocity ?? spec.spin
  );

  return {
    ...spec,

    kind,
    type: kind,
    effectType: kind,
    particleType: kind,

    x,
    y,
    prevX: x,
    prevY: y,

    originX: spec.originX ?? x,
    originY: spec.originY ?? y,

    vx: finite(spec.vx),
    vy: finite(spec.vy),

    gravity: finite(spec.gravity),
    drag: Math.max(0, finite(spec.drag)),

    rotation,
    prevRotation: rotation,

    angularVelocity,
    spin: angularVelocity,

    radius,
    maxRadius: Math.max(radius, finite(spec.maxRadius, radius)),

    size,
    initialSize: size,
    prevSize: size,

    scale,
    prevScale: scale,

    age: 0,
    prevAge: 0,

    life: lifetime,
    duration: lifetime,
    lifetime,

    progress: 0,
    t: 0,

    opacity,
    alpha: opacity,
    baseOpacity: opacity,

    intensity: finite(spec.intensity, 1),
    color: spec.color ?? '#ffae32',
    layer: spec.layer ?? 'front',

    active: true,
    visible: true,
    alive: true,

    seed: spec.seed ?? 1,
    priority: finite(spec.priority),

    bounceCount: 0,
    resting: false
  };
}

export function createParticlePool(capacity = 128) {
  const maximum = Math.max(
    1,
    Math.floor(finite(capacity, 128))
  );

  const active = [];
  const free = [];

  let allocated = 0;

  const pool = {
    capacity: maximum,
    active,
    free,

    stats: {
      spawned: 0,
      expired: 0,
      recycled: 0,
      replaced: 0,
      rejected: 0,
      peak: 0
    },

    get count() {
      return active.length;
    },

    get size() {
      return active.length;
    },

    get items() {
      return active;
    },

    get allocated() {
      return allocated;
    },

    acquire(data = {}) {
      let slot;

      if (free.length) {
        slot = free.pop();
        pool.stats.recycled++;
      } else if (allocated < maximum) {
        slot = {};
        allocated++;
      } else {
        const priority = data.priority ?? 0;

        let candidate = -1;
        let best = -Infinity;

        for (let i = 0; i < active.length; i++) {
          const item = active[i];

          if ((item.priority ?? 0) > priority) continue;

          const age = finite(item.age) /
            Math.max(STEP, finite(item.lifetime, 1));

          const score = age * 2 - (item.priority ?? 0);

          if (score > best) {
            best = score;
            candidate = i;
          }
        }

        if (candidate < 0) {
          pool.stats.rejected++;
          return null;
        }

        slot = active[candidate];

        const last = active.pop();

        if (candidate < active.length) {
          active[candidate] = last;
        }

        pool.stats.replaced++;
      }

      resetSlot(slot, data);
      active.push(slot);

      pool.stats.spawned++;
      pool.stats.peak = Math.max(pool.stats.peak, active.length);

      return slot;
    },

    releaseAt(index) {
      if (index < 0 || index >= active.length) return false;

      const slot = active[index];
      const last = active.pop();

      if (index < active.length) active[index] = last;

      slot.active = false;
      slot.visible = false;
      slot.alive = false;

      free.push(slot);
      pool.stats.expired++;

      return true;
    },

    release(slot) {
      return pool.releaseAt(active.indexOf(slot));
    },

    forEach(callback) {
      for (let i = 0; i < active.length; i++) {
        callback(active[i], i, pool);
      }
    },

    clear() {
      while (active.length) {
        const slot = active.pop();

        slot.active = false;
        slot.visible = false;
        slot.alive = false;

        free.push(slot);
      }

      for (const key of Object.keys(pool.stats)) {
        pool.stats[key] = 0;
      }

      return pool;
    },

    snapshot() {
      return {
        capacity: maximum,
        active: clone(active),
        stats: { ...pool.stats }
      };
    },

    restore(snapshot) {
      pool.clear();

      for (const item of snapshot?.active ?? []) {
        pool.acquire(clone(item));
      }

      Object.assign(pool.stats, snapshot?.stats ?? {});

      return pool;
    },

    [Symbol.iterator]() {
      return active.values();
    }
  };

  return pool;
}

export function getParticleOpacity(particle) {
  if (!particle || particle.active === false) return 0;

  const t = saturate(
    (particle.age ?? 0) /
    Math.max(STEP, particle.lifetime ?? particle.duration ?? 1)
  );

  const base = particle.baseOpacity ?? particle.opacity ?? 1;

  let envelope;

  switch (particle.kind ?? particle.type) {
    case 'spark':
    case 'ember':
      envelope = (1 - smoothstep(0.37, 1, t)) *
        (0.89 + Math.sin(
          (particle.seed & 255) + particle.age * 37
        ) * 0.11);
      break;

    case 'smoke':
      envelope = smoothstep(0, 0.17, t) *
        (1 - smoothstep(0.31, 1, t));
      break;

    case 'dust':
      envelope = smoothstep(0, 0.09, t) *
        (1 - smoothstep(0.19, 1, t));
      break;

    case 'debris':
    case 'fragment':
    case 'rubble':
      envelope = 1 - smoothstep(0.71, 1, t);
      break;

    case 'dome':
    case 'explosion':
    case 'burst':
      envelope = 1 - smoothstep(0.53, 1, t);
      break;

    case 'light':
      envelope = Math.pow(1 - t, 1.57);
      break;

    case 'shockwave':
      envelope = Math.pow(1 - t, 1.29);
      break;

    case 'warning':
      envelope = 0.51 + 0.49 * Math.abs(
        Math.sin(particle.age * 17 + t * t * 4)
      );
      break;

    case 'muzzle':
    case 'impact':
    case 'flash':
      envelope = Math.pow(1 - t, 1.91);
      break;

    default:
      envelope = 1 - smoothstep(0.49, 1, t);
  }

  return saturate(base * envelope);
}

export function sampleParticle(particle, alpha = 1) {
  if (!particle) return null;

  const t = saturate(alpha);

  const sampled = {
    ...particle,

    x: lerp(particle.prevX ?? particle.x, particle.x, t),
    y: lerp(particle.prevY ?? particle.y, particle.y, t),

    age: lerp(particle.prevAge ?? particle.age, particle.age, t),

    rotation: lerp(
      particle.prevRotation ?? particle.rotation ?? 0,
      particle.rotation ?? 0,
      t
    ),

    size: lerp(
      particle.prevSize ?? particle.size ?? 0,
      particle.size ?? 0,
      t
    ),

    scale: lerp(
      particle.prevScale ?? particle.scale ?? 1,
      particle.scale ?? 1,
      t
    ),

    interpolated: true,
    interpolationAlpha: t
  };

  if (Number.isFinite(particle.currentRadius)) {
    sampled.currentRadius = lerp(
      particle.prevRadius ?? particle.currentRadius,
      particle.currentRadius,
      t
    );
  }

  if (Number.isFinite(particle.currentHeight)) {
    sampled.currentHeight = lerp(
      particle.prevHeight ?? particle.currentHeight,
      particle.currentHeight,
      t
    );
  }

  sampled.life = Math.max(0, sampled.lifetime - sampled.age);

  sampled.progress = saturate(
    sampled.age / Math.max(STEP, sampled.lifetime)
  );

  sampled.t = sampled.progress;
  sampled.opacity = getParticleOpacity(sampled);
  sampled.alpha = sampled.opacity;

  sampled.prevX = sampled.x;
  sampled.prevY = sampled.y;
  sampled.prevAge = sampled.age;
  sampled.prevRotation = sampled.rotation;
  sampled.prevSize = sampled.size;
  sampled.prevScale = sampled.scale;

  return sampled;
}

export class ParticleSystem {
  constructor(seed = GAME.seed, budgets = {}) {
    this.seed = seed >>> 0;

    this.budgets = {
      ...BUDGETS,
      ...budgets
    };

    this.quality = 3;
    this.detail = 1;

    this.time = 0;
    this.tick = 0;

    this._serial = 0;
    this._randomSerial = 0;

    this._pools = {};

    for (const name of POOL_NAMES) {
      this._pools[name] = createParticlePool(this.budgets[name]);
    }

    this.pools = this._pools;

    for (const name of POOL_NAMES) {
      this[name] = this._pools[name].active;
    }

    this.bursts = this.domes;
    this.explosions = this.domes;

    this.stats = {
      events: 0,
      spawned: 0,
      expired: 0,
      explosions: 0,
      peak: 0,
      dropped: 0
    };
  }

  get count() {
    let count = 0;

    for (const name of POOL_NAMES) {
      count += this._pools[name].count;
    }

    return count;
  }

  _seed(salt = 0) {
    return hash32(
      this.seed ^
      Math.imul(++this._randomSerial, 0x81179) ^
      salt
    );
  }

  _count(count, minimum = 0) {
    return Math.max(
      minimum,
      Math.round(finite(count) * this.detail)
    );
  }

  _spawn(poolName, kind, origin, spec = {}) {
    const data = makeParticleData(kind, origin, spec);

    data.id = spec.particleId ?? `p:${++this._serial}`;
    data.particleId = data.id;
    data.pool = poolName;

    data.spawnTime = this.time;
    data.spawnTick = this.tick;

    const item = this._pools[poolName].acquire(data);

    if (item) this.stats.spawned++;
    else this.stats.dropped++;

    return item;
  }

  setQuality(quality = 3) {
    const value = typeof quality === 'object' && quality
      ? quality.level ?? quality.quality ?? quality.tier ?? 3
      : quality;

    this.quality = clamp(Math.round(finite(value, 3)), 0, 3);
    this.detail = QUALITY_MULTIPLIERS[this.quality];

    return this;
  }

  spawnLight(origin, color = '#ff8b32', radius = 91, duration = 0.27) {
    const spec = typeof color === 'object' && color
      ? color
      : { color, radius, duration };

    const size = Math.max(1, finite(spec.radius, radius));

    return this._spawn('lights', 'light', origin, {
      ...spec,

      radius: size,
      maxRadius: size,
      currentRadius: size * 0.73,

      color: spec.color ?? '#ff8b32',
      duration: spec.duration ?? spec.lifetime ?? duration,
      intensity: spec.intensity ?? 1,

      layer: spec.layer ?? 'light',
      priority: spec.priority ?? 1,
      seed: spec.seed ?? this._seed(0x119)
    });
  }

  spawnShockwave(origin, spec = {}) {
    const radius = Math.max(
      1,
      finite(spec.radius ?? spec.maxRadius, 117)
    );

    return this._spawn('shockwaves', 'shockwave', origin, {
      ...spec,

      radius,
      maxRadius: radius,
      currentRadius: 0,

      aspect: spec.aspect ?? 0.19,
      lineWidth: spec.lineWidth ?? Math.max(1.7, radius * 0.031),

      color: spec.color ?? '#ffd295',
      lifetime: spec.lifetime ?? spec.duration ?? 0.49,
      intensity: spec.intensity ?? 0.81,

      ground: spec.ground !== false,
      layer: spec.layer ?? 'ground',
      priority: spec.priority ?? 1,

      seed: spec.seed ?? this._seed(0x9131)
    });
  }

  spawnDome(origin, spec = {}) {
    const radius = Math.max(
      1,
      finite(spec.maxRadius ?? spec.radius ?? spec.size, 91)
    );

    const ground = spec.ground ?? spec.grounded ?? true;

    const duration = Math.max(
      STEP,
      finite(spec.duration ?? spec.lifetime, 0.97)
    );

    const seed = spec.seed ?? this._seed(0xc1de);
    const rng = createRng(seed);

    const lobeCount = clamp(
      Math.round(spec.lobeCount ?? 5 + radius / 31),
      5,
      19
    );

    const lobes = [];

    for (let i = 0; i < lobeCount; i++) {
      const u = (i + 0.5) / lobeCount;
      const x = u * 2 - 1;
      const height = Math.sqrt(Math.max(0, 1 - x * x));

      lobes.push({
        x: x * rng.range(0.61, 0.91),
        y: -height * rng.range(0.13, 0.69),
        radius: rng.range(0.13, 0.31),
        scale: rng.range(0.71, 1.19),
        phase: rng.range(0, TAU),
        speed: rng.range(3.1, 7.9),
        delay: rng.range(0, 0.147),
        heat: rng.range(0.61, 1),
        seed: hash32(seed ^ Math.imul(i + 1, 0x117))
      });
    }

    const aspect = spec.aspect ?? (ground ? 0.77 : 0.97);

    const dome = this._spawn('domes', 'dome', origin, {
      radius,
      maxRadius: radius,

      aspect,
      width: radius * 2,
      height: radius * aspect,

      currentRadius: 0,
      currentHeight: 0,

      ground,
      grounded: ground,

      groundY: spec.groundY ??
        (ground ? pointOf(origin).y : undefined),

      layer: spec.layer ?? 'back',

      lifetime: duration,
      duration,

      color: spec.color ?? '#ff8129',
      coreColor: spec.coreColor ?? '#fffbd7',

      intensity: spec.intensity ?? 1,
      opacity: spec.opacity ?? 1,

      seed,
      lobes,
      lobeCount,

      hazardId: spec.hazardId,
      sourceId: spec.sourceId ?? spec.id,

      final: Boolean(spec.final),

      priority: spec.final
        ? 12
        : spec.hazardId != null
          ? 9
          : spec.priority ?? 5
    });

    if (dome) this.stats.explosions++;

    return dome;
  }

  spawnSparks(
    origin,
    normal = { x: 0, y: -1 },
    count = 13,
    color = '#ffba43'
  ) {
    const options = typeof count === 'object' && count
      ? count
      : { count, color };

    const point = pointOf(origin);
    const seed = options.seed ?? this._seed(0x7317);
    const rng = createRng(seed);

    const total = this._count(
      options.count ?? 13,
      options.minimum ?? 1
    );

    const angle = Math.atan2(
      finite(normal?.y, -1),
      finite(normal?.x)
    );

    const spread = options.spread ?? 1.19;
    const palette = options.colors?.length
      ? options.colors
      : SPARK_COLORS;

    const result = [];

    for (let i = 0; i < total; i++) {
      const theta = angle + rng.range(-spread, spread);

      const speed = rng.range(
        options.minSpeed ?? 71,
        options.maxSpeed ?? 349
      );

      const size = rng.range(
        options.minSize ?? 0.81,
        options.maxSize ?? 2.71
      );

      const selected = options.color ??
        palette[Math.floor(rng.range(0, palette.length)) % palette.length];

      const spark = this._spawn(
        'sparks',
        options.ember ? 'ember' : 'spark',
        {
          x: point.x + rng.range(-3, 3),
          y: point.y + rng.range(-3, 3)
        },
        {
          vx: Math.cos(theta) * speed + (options.vx ?? 0),
          vy: Math.sin(theta) * speed + (options.vy ?? 0),

          gravity: options.gravity ?? rng.range(321, 671),
          drag: options.drag ?? rng.range(0.57, 1.91),

          size,
          radius: size,

          length: rng.range(5.3, 21.7),
          trailLength: rng.range(0.013, 0.049),

          rotation: theta,

          lifetime: rng.range(
            options.minLife ?? 0.17,
            options.maxLife ?? 0.67
          ),

          color: selected,
          coreColor: options.coreColor ?? '#fffadd',

          opacity: rng.range(0.73, 1),
          intensity: options.intensity ?? rng.range(0.71, 1.21),

          layer: options.layer ?? 'front',

          groundY: options.groundY,
          bounce: options.bounce ?? 0.19,

          seed: hash32(seed ^ Math.imul(i + 1, 0x317))
        }
      );

      if (spark) result.push(spark);
    }

    return result;
  }

  spawnSmoke(origin, spec = {}) {
    const point = pointOf(origin);
    const seed = spec.seed ?? this._seed(0x7719);
    const rng = createRng(seed);

    const count = this._count(spec.count ?? 1, spec.minimum ?? 1);
    const radius = Math.max(3, spec.radius ?? spec.size ?? 31);

    const result = [];

    for (let i = 0; i < count; i++) {
      const size = radius * rng.range(0.47, 1.17);

      const puff = this._spawn(
        'smoke',
        'smoke',
        {
          x: point.x + rng.range(-radius, radius) * 0.41,
          y: point.y + rng.range(-radius, radius) * 0.27
        },
        {
          vx: (spec.vx ?? 0) + rng.range(-31, 31),
          vy: (spec.vy ?? -39) + rng.range(-57, 11),

          gravity: spec.gravity ?? -13,
          drag: spec.drag ?? rng.range(0.39, 0.97),

          rotation: rng.range(-0.39, 0.39),
          angularVelocity: rng.range(-0.57, 0.57),

          radius: size,
          size,
          maxRadius: size * 2.1,

          growth: rng.range(0.79, 1.47),
          aspect: rng.range(0.71, 1.17),

          lifetime: spec.lifetime ?? spec.duration ?? rng.range(0.83, 1.97),

          color: spec.color ?? (spec.hot ? '#8c4556' : '#4d315f'),
          lightColor: spec.lightColor ?? (spec.hot ? '#ff9851' : '#aa79a9'),
          shadowColor: spec.shadowColor ?? '#201738',

          opacity: spec.opacity ?? rng.range(0.23, 0.47),
          intensity: spec.intensity ?? 1,

          hot: Boolean(spec.hot),
          steam: Boolean(spec.steam),

          layer: spec.layer ?? 'back',

          seed: hash32(seed ^ Math.imul(i + 1, 0x719))
        }
      );

      if (puff) result.push(puff);
    }

    return result;
  }

  spawnDust(origin, velocity = {}) {
    if (typeof velocity === 'number') velocity = { x: velocity };

    const point = pointOf(origin);
    const seed = velocity.seed ?? this._seed(0x1917);
    const rng = createRng(seed);

    const vx = finite(velocity.x ?? velocity.vx);
    const speed = Math.abs(vx);
    const direction = Math.sign(vx) || 1;

    const count = this._count(
      velocity.count ?? (speed > 217 ? 7 : 4),
      1
    );

    const result = [];

    for (let i = 0; i < count; i++) {
      const size = rng.range(4.7, 14.1);

      const dust = this._spawn(
        'dust',
        'dust',
        {
          x: point.x + rng.range(-13, 13),
          y: point.y - rng.range(1, 7)
        },
        {
          vx: -direction * (rng.range(13, 77) + speed * 0.11),
          vy: rng.range(-49, -7),

          gravity: -9,
          drag: rng.range(1.7, 3.1),

          radius: size,
          size,
          maxRadius: size * 2.3,

          growth: rng.range(0.77, 1.37),
          aspect: rng.range(0.29, 0.61),

          rotation: rng.range(-0.21, 0.21),
          angularVelocity: rng.range(-0.71, 0.71),

          lifetime: rng.range(0.27, 0.57),

          color: velocity.color ?? '#cc87ac',
          opacity: velocity.opacity ?? rng.range(0.17, 0.37),

          layer: velocity.layer ?? 'ground',

          seed: hash32(seed ^ Math.imul(i + 1, 0x61))
        }
      );

      if (dust) result.push(dust);
    }

    return result;
  }

  spawnDebris(origin, parts = [], impulse = {}) {
    if (typeof impulse === 'number') impulse = { strength: impulse };

    const point = pointOf(origin);
    const seed = impulse.seed ?? this._seed(0x7913);
    const rng = createRng(seed);

    const sourceType = impulse.enemyType ??
      impulse.sourceType ??
      impulse.type ??
      'brassback';

    const choices = PARTS[sourceType] ??
      (
        sourceType === 'pod' || sourceType === 'induction'
          ? PARTS.inductionPod
          : PARTS.architecture
      );

    let entries;

    if (Number.isFinite(parts)) {
      const count = this._count(parts, parts > 0 ? 3 : 0);

      entries = Array.from({ length: count }, (_, index) => ({
        piece: choices[index % choices.length],
        index
      }));
    } else if (Array.isArray(parts)) {
      entries = parts;
    } else {
      entries = parts ? [parts] : [];
    }

    const result = [];

    const strength = finite(
      impulse.strength ?? impulse.intensity,
      1
    );

    for (let i = 0; i < entries.length; i++) {
      const source = entries[i];

      const part = typeof source === 'string'
        ? { piece: source }
        : source ?? {};

      const side = part.side ?? (i % 2 === 0 ? -1 : 1);

      const piece = part.piece ??
        part.partType ??
        part.role ??
        part.kind ??
        choices[i % choices.length];

      // Nullish coalescing cannot be mixed directly with || in JavaScript.
      const authoredSize = Math.max(
        finite(part.width),
        finite(part.height)
      );

      const size = Math.max(
        2,
        part.size ?? (authoredSize || rng.range(4.7, 17.3))
      );

      const angle = rng.range(-Math.PI * 0.93, -Math.PI * 0.07);
      const speed = rng.range(93, 351) * strength;

      const vx = part.vx ??
        Math.cos(angle) * speed + finite(impulse.vx) * 0.31;

      const vy = part.vy ??
        Math.sin(angle) * speed - rng.range(31, 117);

      const fragment = this._spawn(
        'debris',
        'debris',
        {
          x: part.x ?? point.x + rng.range(-9, 9),
          y: part.y ?? point.y + rng.range(-9, 9)
        },
        {
          ...part,

          piece,
          part: piece,
          partType: piece,
          fragmentType: piece,

          enemyType: part.enemyType ?? impulse.enemyType,
          sourceType: part.sourceType ?? sourceType,
          sourceId: part.sourceId ?? impulse.sourceId,

          componentId: part.componentId ?? impulse.componentId,
          bossId: part.bossId ?? impulse.bossId,

          machineType: impulse.enemyType ?? sourceType,

          material: part.material ?? impulse.material ?? 'ivory',

          side,
          index: part.index ?? i,

          vx,
          vy,

          gravity: part.gravity ?? impulse.gravity ?? rng.range(513, 851),
          drag: part.drag ?? rng.range(0.13, 0.49),

          size,
          radius: size * 0.53,
          maxRadius: size,

          width: part.width ?? size * rng.range(0.71, 1.49),
          height: part.height ?? size * rng.range(0.53, 1.21),

          rotation: part.rotation ?? rng.range(0, TAU),

          angularVelocity: part.angularVelocity ??
            side * rng.range(2.1, 11.7),

          bounce: part.bounce ?? rng.range(0.17, 0.43),
          friction: part.friction ?? rng.range(0.49, 0.79),

          maxBounces: part.maxBounces ?? (size > 31 ? 1 : 2),

          lifetime: part.lifetime ??
            impulse.lifetime ??
            rng.range(0.87, 2.11),

          color: part.color ?? impulse.color ?? '#c7aec1',

          groundY: part.groundY ?? impulse.groundY,

          opacity: part.opacity ?? 1,
          layer: part.layer ?? impulse.layer ?? 'front',

          priority: part.componentId != null
            ? 7
            : size > 23 ? 3 : 1,

          seed: part.seed ?? hash32(seed ^ Math.imul(i + 1, 0x1331))
        }
      );

      if (fragment) result.push(fragment);
    }

    return result;
  }

  burst(origin, spec = {}) {
    const point = pointOf(origin);

    const radius = Math.max(
      1,
      finite(spec.radius ?? spec.maxRadius, 91)
    );

    const seed = spec.seed ?? this._seed(0xc177);

    const ground = spec.ground ?? spec.grounded ?? true;
    const intensity = finite(spec.intensity, 1);
    const duration = Math.max(
      STEP,
      finite(spec.duration ?? spec.lifetime, 0.97)
    );

    const dome = this.spawnDome(point, {
      ...spec,
      seed,
      radius,
      ground,
      lifetime: duration,
      duration
    });

    this.spawnLight(point, {
      radius: radius * (spec.final ? 2.39 : 1.97),
      duration: Math.min(duration, spec.final ? 1.17 : 0.57),
      color: spec.color ?? '#ff8b2d',
      intensity: intensity * (spec.final ? 1.49 : 1.11),
      priority: spec.final ? 9 : 3,
      seed: hash32(seed ^ 0x171)
    });

    this.spawnLight(
      {
        x: point.x,
        y: point.y - radius * (ground ? 0.23 : 0)
      },
      {
        radius: radius * 0.83,
        duration: duration * 0.31,
        color: '#fff0a1',
        intensity: intensity * 0.91,
        priority: 3,
        seed: hash32(seed ^ 0x172)
      }
    );

    this.spawnShockwave(point, {
      radius: radius * (ground ? 1.47 : 1.19),
      aspect: ground ? 0.19 : 0.89,
      duration: duration * 0.63,
      ground,
      layer: ground ? 'ground' : 'back',
      intensity,
      color: '#ffda8b',
      priority: spec.final ? 7 : 1,
      seed: hash32(seed ^ 0x319)
    });

    const sparkCount = Math.round(
      clamp(
        spec.sparkCount ?? radius * 0.27 + 11,
        7,
        spec.final ? 139 : 67
      )
    );

    this.spawnSparks(
      {
        x: point.x,
        y: point.y - (ground ? radius * 0.09 : 0)
      },
      { x: 0, y: -1 },
      {
        count: sparkCount,
        minimum: 5,

        minSpeed: radius * 0.71 + 51,
        maxSpeed: Math.min(751, radius * 2.73 + 139),

        spread: ground ? 1.57 : Math.PI,
        gravity: 591,

        minLife: 0.27,
        maxLife: spec.final ? 1.71 : 1.09,

        groundY: ground ? point.y : undefined,

        colors: SPARK_COLORS,
        intensity,

        seed: hash32(seed ^ 0x331)
      }
    );

    this.spawnSmoke(
      {
        x: point.x,
        y: point.y - radius * (ground ? 0.37 : 0.09)
      },
      {
        count: Math.round(clamp(radius / 21, 3, 17)),
        minimum: 2,

        radius: radius * 0.39,
        vy: -radius * 0.31,
        lifetime: duration * 1.67,

        hot: true,
        color: '#613553',
        lightColor: '#ef8551',

        opacity: spec.final ? 0.49 : 0.37,
        layer: 'back',

        seed: hash32(seed ^ 0x819)
      }
    );

    // A second, slower population stays aloft when the fire shell cools.
    if (radius >= 77 && this.quality > 0) {
      this.spawnSparks(
        {
          x: point.x,
          y: point.y - radius * 0.23
        },
        { x: 0.17, y: -1 },
        {
          count: spec.final ? 43 : Math.round(radius * 0.073),
          minimum: 2,

          ember: true,

          minSpeed: 39,
          maxSpeed: Math.min(231, radius * 1.17),

          minLife: duration * 0.71,
          maxLife: duration * 1.61,

          minSize: 0.73,
          maxSize: 1.91,

          spread: 1.31,
          gravity: -11,
          drag: 1.39,

          colors: ['#ff9c35', '#ffc64f', '#ffe397'],

          seed: hash32(seed ^ 0x45d)
        }
      );
    }

    if (spec.debrisCount > 0) {
      this.spawnDebris(point, spec.debrisCount, {
        ...spec,
        strength: intensity,
        seed: hash32(seed ^ 0x879)
      });
    }

    return dome;
  }

  _energy(origin, kind, spec = {}) {
    return this._spawn('energy', kind, origin, {
      ...spec,

      radius: spec.radius ?? 19,
      lifetime: spec.lifetime ?? spec.duration ?? 0.17,
      color: spec.color ?? '#79eaff',

      layer: spec.layer ?? 'front',
      priority: spec.priority ?? 1,

      seed: spec.seed ?? this._seed(0x139)
    });
  }

  _handleMachineBreak(event) {
    const point = pointOf(event);
    const seed = event.seed ?? this._seed(0xb197);

    const enemyType = event.enemyType ??
      event.archetypeId ??
      'brassback';

    this.spawnDebris(
      point,
      event.parts ?? event.debrisCount ?? 13,
      {
        enemyType,
        sourceId: event.enemyId ?? event.id,
        sourceType: enemyType,

        material: event.material,

        vx: event.vx ?? 0,
        vy: event.vy ?? 0,

        strength: event.flying ? 1.13 : 0.97,

        groundY: event.groundY,
        seed
      }
    );

    this.spawnSparks(
      point,
      { x: 0, y: -1 },
      {
        count: event.flying ? 17 : 23,
        spread: Math.PI,
        maxSpeed: 319,
        maxLife: 0.71,
        colors: SPARK_COLORS,
        seed: hash32(seed ^ 0x117)
      }
    );

    this._energy(point, 'flash', {
      radius: event.flying ? 47 : 59,
      color: '#fff1ae',
      lifetime: 0.113,
      layer: 'back',
      intensity: 1.31,
      seed: hash32(seed ^ 0x119)
    });
  }

  handleEvent(event, game = null) {
    if (!event) return;

    this.stats.events++;

    const data = event.payload
      ? { ...event.payload, ...event }
      : event;

    const point = pointOf(data);

    const seed = data.seed ??
      hash32(this.seed ^ (event.sequence ?? this.stats.events));

    const key = eventKey(data);

    switch (key) {
      case 'EXPLOSION':
      case 'DOME_BURST':
      case 'GROUND_EXPLOSION':
      case 'DETONATION':
        this.burst(point, { ...data, seed });
        break;

      case 'SHOT':
      case 'PROJECTILE_SPAWN':
      case 'HERO_SHOT':
      case 'ENEMY_SHOT': {
        const friendly = data.friendly ??
          (key === 'HERO_SHOT' || data.ownerType === 'hero');

        const color = data.color ??
          (friendly ? '#61dcff' : '#ff8f36');

        const direction = typeof data.direction === 'number'
          ? { x: data.direction, y: 0 }
          : data.direction ?? { x: friendly ? 1 : -1, y: 0 };

        this._energy(point, 'muzzle', {
          radius: friendly ? 23 : 19,
          direction,

          angle: data.angle ??
            Math.atan2(direction.y ?? 0, direction.x ?? 1),

          lifetime: friendly ? 0.079 : 0.103,

          friendly,
          color,
          coreColor: data.coreColor ?? '#fffbe7',

          layer: 'front',
          seed
        });

        this.spawnLight(point, {
          color,
          radius: friendly ? 73 : 61,
          duration: 0.117,
          intensity: 0.77,
          seed: hash32(seed ^ 0x11)
        });

        break;
      }

      case 'IMPACT':
      case 'PROJECTILE_IMPACT': {
        const normal = data.normal ?? { x: 0, y: -1 };
        const color = data.friendly ? '#a1edff' : '#ffb34b';

        this._energy(point, 'impact', {
          radius: data.applied ? 25 : 17,
          lifetime: 0.139,
          color,
          normal,
          intensity: data.intensity ?? 1,
          seed
        });

        this.spawnSparks(point, normal, {
          count: data.applied ? 11 : 7,
          minimum: 2,

          minSpeed: 47,
          maxSpeed: 231,

          minLife: 0.11,
          maxLife: 0.41,

          color: data.innerColor ?? color,
          seed: hash32(seed ^ 0x183)
        });

        this.spawnLight(point, {
          radius: data.applied ? 57 : 39,
          duration: 0.17,
          color,
          intensity: 0.67,
          seed: hash32(seed ^ 0x173)
        });

        break;
      }

      case 'ENEMY_DESTROYED':
      case 'MACHINE_DESTROYED':
      case 'ENEMY_DEATH':
        this._handleMachineBreak(data);
        break;

      case 'HERO_JUMP':
      case 'HERO_LAND':
      case 'LAND':
      case 'FOOTSTEP':
      case 'HERO_STEP':
      case 'MACHINE_STEP':
      case 'POD_LAUNCH': {
        const landing = key === 'HERO_LAND' || key === 'LAND';

        this.spawnDust(point, {
          x: data.vx ?? data.speed ?? data.velocity?.x ?? data.velocity ?? 0,

          count: landing ? 13 : key === 'HERO_JUMP' ? 9 : 3,
          opacity: landing ? 0.37 : 0.21,

          seed
        });

        if (landing && data.intensity > 0.71) {
          this.spawnShockwave(point, {
            radius: 73,
            aspect: 0.13,
            lifetime: 0.29,
            color: '#db9ac7',
            opacity: 0.49,
            seed: hash32(seed ^ 0x773)
          });
        }

        break;
      }

      case 'HERO_HIT': {
        const direction = finite(
          data.direction?.x ?? data.direction,
          1
        );

        this.spawnSparks(
          point,
          { x: -direction, y: -0.71 },
          {
            count: 19,
            minimum: 5,
            spread: 1.37,
            colors: ['#fffad5', '#ffcf55', '#75d8ff', '#ff7631'],
            seed
          }
        );

        this.spawnLight(point, {
          radius: 113,
          duration: 0.27,
          color: '#ff6237',
          intensity: 1.11,
          priority: 4,
          seed: hash32(seed ^ 0x81)
        });

        break;
      }

      case 'HERO_DEATH':
        this.spawnSparks(
          { x: point.x, y: point.y - 81 },
          { x: 0, y: -1 },
          {
            count: 41,
            spread: Math.PI,
            colors: ['#a7f8ff', '#1cbfff', '#ffe579', '#fff8c7'],
            minLife: 0.39,
            maxLife: 1.1,
            seed
          }
        );

        this.spawnShockwave(point, {
          radius: 141,
          lifetime: 0.67,
          color: '#68dfff',
          priority: 4,
          seed: hash32(seed ^ 0x311)
        });

        break;

      case 'HERO_RESPAWN':
      case 'PICKUP_COLLECT':
      case 'EXTRA_LIFE': {
        if (
          key === 'HERO_RESPAWN' &&
          game?.directorActive
        ) break;

        const color = data.color ?? '#71f2ff';

        this.spawnLight(point, {
          radius: 129,
          duration: 0.49,
          color,
          intensity: 1.13,
          priority: 3,
          seed
        });

        this.spawnSparks(
          point,
          { x: 0, y: -1 },
          {
            count: 23,
            spread: Math.PI,
            color,
            gravity: -73,
            minLife: 0.23,
            maxLife: 0.71,
            seed: hash32(seed ^ 0x441)
          }
        );

        break;
      }

      case 'HAZARD_WARNING':
      case 'ERUPTION_WARNING':
        this._energy(point, 'warning', {
          hazardId: data.hazardId ?? data.id,

          radius: data.radius ?? 71,
          maxRadius: data.radius ?? 71,
          aspect: 0.137,

          lifetime: data.delay ?? data.duration ?? 0.51,

          color: data.color ?? '#ff8a35',
          intensity: data.intensity ?? 1,

          layer: 'ground',
          priority: 9,
          seed
        });

        break;

      case 'HAZARD_TRIGGER': {
        const pool = this._pools.energy;

        for (let i = pool.count - 1; i >= 0; i--) {
          const item = pool.active[i];

          if (
            item.kind === 'warning' &&
            item.hazardId === (data.hazardId ?? data.id)
          ) {
            pool.releaseAt(i);
          }
        }

        break;
      }

      case 'ENEMY_TELEGRAPH':
        this.spawnLight(point, {
          radius: 57,
          duration: data.duration ?? 0.39,
          intensity: 0.43,
          color: data.color ?? '#ff7227',
          seed
        });

        break;

      case 'DRONE_DIVE':
        this._energy(point, 'exhaust', {
          radius: 27,
          duration: 0.31,
          direction: data.direction ?? -1,
          color: '#ff9f3b',
          layer: 'back',
          seed
        });

        this.spawnSmoke(point, {
          count: 3,
          radius: 13,
          lifetime: 0.31,
          hot: true,
          opacity: 0.19,
          seed: hash32(seed ^ 0x731)
        });

        break;

      case 'STRUCTURE_STEAM':
      case 'STEAM':
      case 'VENT':
      case 'HATCH_OPEN':
        this.spawnSmoke(point, {
          count: data.count ?? 9,
          radius: data.radius ?? 23,

          hot: Boolean(data.hot),
          steam: true,

          vy: -61,
          vx: finite(data.direction?.x ?? data.direction) * 37,

          color: data.hot ? '#c37669' : '#bab7d8',
          lightColor: '#ffe1bc',
          opacity: 0.31,

          layer: 'back',
          seed
        });

        break;

      case 'STRUCTURE_BREAK':
      case 'BUILDING_BREAK':
      case 'TOWER_SECTION_BREAK':
      case 'TOWER_SECTION_COLLAPSE':
      case 'RUBBLE':
      case 'DEBRIS':
        this.spawnDebris(
          point,
          data.parts ?? data.fragments ?? data.count ?? 17,
          {
            sourceId: data.sourceId ?? data.id,
            sourceType: 'architecture',
            material: data.material ?? 'ivory',
            strength: data.intensity ?? 0.83,
            groundY: data.groundY,
            seed
          }
        );

        this.spawnSmoke(point, {
          radius: data.radius ?? 47,
          count: 7,
          color: '#81708b',
          lightColor: '#f8d0ae',
          lifetime: 1.71,
          opacity: 0.37,
          layer: 'back',
          seed: hash32(seed ^ 0x17)
        });

        break;

      case 'TOWER_COLLAPSE':
      case 'COLLAPSE_START':
      case 'STRUCTURE_COLLAPSE':
        this.spawnShockwave(point, {
          radius: Math.max(117, (data.width ?? 191) * 0.93),
          lifetime: 0.91,
          color: '#ffb96f',
          priority: 5,
          seed
        });

        this.spawnSmoke(point, {
          radius: 71,
          count: 17,
          color: '#67526f',
          lightColor: '#dfae91',
          lifetime: 2.31,
          opacity: 0.39,
          layer: 'back',
          seed: hash32(seed ^ 0x178)
        });

        break;

      case 'BOSS_RISE':
      case 'BOSS_REVEAL':
      case 'OBSERVATORY_OPEN':
        for (const side of [-1, 1]) {
          const p = {
            x: point.x + side * (data.width ?? 431) * 0.31,
            y: point.y
          };

          this.spawnSmoke(p, {
            count: 13,
            radius: 57,
            vx: side * 59,
            vy: -73,
            hot: true,
            steam: true,
            opacity: 0.39,
            layer: 'back',
            seed: hash32(seed ^ Math.imul(side + 3, 0x71))
          });

          this.spawnSparks(
            p,
            { x: side * 0.31, y: -1 },
            {
              count: 23,
              maxSpeed: 391,
              spread: 0.97,
              seed: hash32(seed ^ Math.imul(side + 3, 0x91))
            }
          );
        }

        break;

      case 'BOSS_COMPONENT_BREAK':
        this.spawnDebris(
          point,
          data.parts ?? (data.fragment ? [data.fragment] : 7),
          {
            sourceType: 'kilnRegent',
            sourceId: data.bossId,
            bossId: data.bossId,
            componentId: data.componentId,
            material: 'ivory',
            strength: 1.13,
            seed
          }
        );

        this.spawnDebris(point, 13, {
          sourceType: 'kilnRegent',
          sourceId: data.bossId,
          material: 'brass',
          strength: 1.21,
          seed: hash32(seed ^ 0x891)
        });

        break;

      case 'BOSS_HEART_OPEN':
      case 'BOSS_ARMOR_BREAK':
      case 'BOSS_BEAM_IMPACT':
        this.spawnLight(point, {
          radius: data.radius ?? (key === 'BOSS_HEART_OPEN' ? 171 : 97),
          duration: key === 'BOSS_HEART_OPEN' ? 0.71 : 0.31,
          color: data.color ?? '#ff9a31',
          intensity: 1.29,
          priority: 5,
          seed
        });

        this.spawnSparks(
          point,
          { x: 0, y: -1 },
          {
            count: 27,
            spread: 1.37,
            maxSpeed: 391,
            seed: hash32(seed ^ 0x511)
          }
        );

        break;

      case 'BOSS_EXPLOSION': {
        const radius = data.radius ?? 331;

        const existing = this.domes.some(dome =>
          dome.final &&
          dome.age < 0.119 &&
          Math.abs(dome.x - point.x) < radius
        );

        if (!existing) {
          this.burst(
            {
              x: point.x,
              y: data.floorY ?? point.y
            },
            {
              final: true,
              radius,
              ground: true,
              aspect: 0.91,
              duration: 2.13,
              intensity: 1.47,
              sparkCount: 113,
              sourceType: 'kilnRegent',
              layer: 'back',
              seed
            }
          );
        }

        this.spawnLight(point, {
          radius: radius * 2.17,
          duration: 1.31,
          color: '#ffae47',
          intensity: 1.91,
          priority: 13,
          seed
        });

        this.spawnShockwave(
          { x: point.x, y: data.floorY ?? point.y },
          {
            radius: radius * 1.87,
            lifetime: 1.39,
            color: '#fff0aa',
            intensity: 1.37,
            priority: 11,
            seed: hash32(seed ^ 0xa11)
          }
        );

        break;
      }

      case 'VICTORY':
      case 'BOSS_DEFEATED': {
        const hero = game?.hero;

        if (!hero) break;

        this.spawnSparks(
          { x: hero.x, y: hero.y - 71 },
          { x: 0, y: -1 },
          {
            count: key === 'VICTORY' ? 37 : 17,
            minimum: 7,
            spread: 1.57,
            gravity: 149,
            minLife: 0.73,
            maxLife: 1.71,

            colors: ['#fff2a3', '#ffca41', '#7aeaff', '#fffad7'],
            seed
          }
        );

        break;
      }
    }
  }

  _collideDebris(particle, terrain) {
    if (
      particle.resting ||
      particle.vy <= 0 ||
      particle.age < 0.057
    ) return;

    const radius = Math.min(13, particle.size * 0.21);

    const previousBottom = particle.prevY + radius;
    const bottom = particle.y + radius;

    let floor = particle.groundY;

    if (!Number.isFinite(floor)) {
      const surface = terrain?.surfaceBelow?.(
        particle.x,
        previousBottom - 3
      );

      floor = surface?.top ?? surface?.y;

      if (!Number.isFinite(floor)) {
        const sampled = terrain?.groundAt?.(
          particle.x,
          previousBottom - 3
        );

        floor = Number.isFinite(sampled)
          ? sampled
          : sampled?.top ?? sampled?.y;
      }
    }

    if (!Number.isFinite(floor)) return;

    if (bottom < floor || previousBottom > floor + 7) return;

    particle.y = floor - radius;
    particle.bounceCount++;

    if (
      particle.bounceCount > (particle.maxBounces ?? 1) ||
      particle.vy < 79
    ) {
      particle.resting = true;
      particle.vx = 0;
      particle.vy = 0;
      particle.angularVelocity = 0;

      particle.lifetime = Math.min(
        particle.lifetime,
        particle.age + 0.47
      );

      return;
    }

    particle.vy = -particle.vy * (particle.bounce ?? 0.27);
    particle.vx *= particle.friction ?? 0.61;
    particle.angularVelocity *= 0.61;
  }

  _advanceParticle(particle, dt, terrain) {
    particle.prevX = particle.x;
    particle.prevY = particle.y;
    particle.prevAge = particle.age;
    particle.prevRotation = particle.rotation;
    particle.prevSize = particle.size;
    particle.prevScale = particle.scale;

    if (particle.currentRadius !== undefined) {
      particle.prevRadius = particle.currentRadius;
    }

    if (particle.currentHeight !== undefined) {
      particle.prevHeight = particle.currentHeight;
    }

    particle.age += dt;
    particle.life = Math.max(0, particle.lifetime - particle.age);

    if (particle.age >= particle.lifetime) return false;

    const t = saturate(particle.age / particle.lifetime);

    particle.progress = t;
    particle.t = t;

    if (!particle.resting) {
      particle.vy += particle.gravity * dt;

      if (particle.drag > 0) {
        const attenuation = Math.exp(-particle.drag * dt);

        particle.vx *= attenuation;
        particle.vy *= attenuation;
      }

      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.rotation += particle.angularVelocity * dt;
    }

    switch (particle.kind) {
      case 'spark':
      case 'ember': {
        const ember = particle.kind === 'ember';

        if (ember) {
          particle.x += Math.sin(
            particle.age * 4.7 + (particle.seed & 255)
          ) * dt * 17;
        }

        particle.rotation = Math.atan2(particle.vy, particle.vx);

        particle.length = clamp(
          Math.hypot(particle.vx, particle.vy) *
            (particle.trailLength ?? 0.031),
          ember ? 0.7 : 1.7,
          ember ? 7 : 37
        );

        particle.size = particle.initialSize * (1 - t * 0.59);

        if (
          Number.isFinite(particle.groundY) &&
          particle.y >= particle.groundY &&
          particle.prevY < particle.groundY &&
          particle.vy > 0
        ) {
          particle.y = particle.groundY;

          if (particle.bounceCount < 1) {
            particle.vy *= -(particle.bounce ?? 0.19);
            particle.vx *= 0.67;
            particle.bounceCount++;
          } else {
            return false;
          }
        }

        break;
      }

      case 'smoke':
      case 'dust':
        particle.size = particle.initialSize *
          (0.71 + (particle.growth ?? 1) * Math.sqrt(t));

        particle.radius = particle.size;

        particle.x += Math.sin(
          particle.age * 2.7 + (particle.seed & 255)
        ) * dt * (particle.kind === 'smoke' ? 7.7 : 2.7);

        break;

      case 'debris':
      case 'fragment':
      case 'rubble':
        this._collideDebris(particle, terrain);
        break;

      case 'dome':
      case 'explosion': {
        const growth = 1 - Math.pow(
          1 - smoothstep(0, 0.23, t),
          2
        );

        const cooling = smoothstep(0.51, 1, t);

        particle.currentRadius =
          particle.maxRadius * growth * (1 - cooling * 0.23);

        particle.currentHeight =
          particle.currentRadius * particle.aspect * (1 - cooling * 0.41);

        particle.heat = 1 - smoothstep(0.21, 1, t);
        particle.expansion = growth;
        particle.cooling = cooling;

        break;
      }

      case 'shockwave':
        particle.currentRadius = particle.maxRadius *
          (1 - Math.pow(1 - t, 2.31));

        particle.scale = 0.31 +
          particle.currentRadius / Math.max(1, particle.maxRadius);

        break;

      case 'light':
        particle.currentRadius = particle.maxRadius *
          (0.73 + Math.sin(t * Math.PI) * 0.27);
        break;

      case 'warning':
        particle.currentRadius = particle.maxRadius * (0.73 + 0.27 * t);

        particle.pulse = 0.5 +
          Math.sin(particle.age * 19 + t * t * 7) * 0.5;

        break;

      case 'muzzle':
      case 'impact':
      case 'flash':
        particle.scale = (0.71 + Math.sin(t * Math.PI) * 0.49) *
          (1 - 0.31 * t);
        break;
    }

    particle.opacity = getParticleOpacity(particle);
    particle.alpha = particle.opacity;

    return true;
  }

  update(dt = STEP, terrain = null) {
    if (!(dt > 0)) return;

    this.time += dt;
    this.tick++;

    let count = 0;

    for (const name of POOL_NAMES) {
      const pool = this._pools[name];

      for (let i = pool.count - 1; i >= 0; i--) {
        const particle = pool.active[i];

        if (!particle.active || !this._advanceParticle(particle, dt, terrain)) {
          pool.releaseAt(i);
          this.stats.expired++;
        }
      }

      count += pool.count;
    }

    this.stats.peak = Math.max(this.stats.peak, count);
  }

  getVisible(bounds = null, layer = null) {
    const result = [];

    const layers = Array.isArray(layer) ? new Set(layer) : null;

    const groups = {};

    for (const name of POOL_NAMES) groups[name] = [];

    const ground = [];
    const back = [];
    const front = [];

    for (const name of POOL_NAMES) {
      for (const item of this._pools[name].active) {
        if (
          !item.active ||
          item.visible === false ||
          !visibleAt(item, bounds)
        ) continue;

        if (layers) {
          if (!layers.has(item.layer)) continue;
        } else if (
          layer != null &&
          layer !== 'all' &&
          item.layer !== layer
        ) continue;

        result.push(item);
        groups[name].push(item);

        if (item.layer === 'ground') ground.push(item);
        else if (item.layer === 'back') back.push(item);
        else if (item.layer === 'front') front.push(item);
      }
    }

    const metadata = {
      ...groups,
      bursts: groups.domes,
      explosions: groups.domes,
      particles: result,
      ground,
      back,
      front
    };

    for (const [name, entries] of Object.entries(metadata)) {
      Object.defineProperty(result, name, {
        value: entries,
        configurable: true,
        enumerable: false
      });
    }

    return result;
  }

  getLights(bounds = null, alpha = 1) {
    const result = [];
    const interpolation = saturate(alpha);

    for (const light of this.lights) {
      if (!light.active || !visibleAt(light, bounds)) continue;

      const opacity = getParticleOpacity(light);

      if (opacity < 0.009) continue;

      result.push({
        ...light,

        x: lerp(light.prevX, light.x, interpolation),
        y: lerp(light.prevY, light.y, interpolation),

        radius: lerp(
          light.prevRadius ?? light.currentRadius ?? light.radius,
          light.currentRadius ?? light.radius,
          interpolation
        ),

        opacity,
        intensity: light.intensity * opacity,
        interpolated: true
      });
    }

    for (const dome of this.domes) {
      if (!visibleAt(dome, bounds)) continue;

      const heat = dome.heat ??
        1 - smoothstep(0.21, 1, dome.progress);

      if (heat < 0.019) continue;

      result.push({
        id: `${dome.id}:radiance`,

        kind: 'explosionLight',
        type: 'light',

        x: dome.x,
        y: dome.y - (dome.currentHeight ?? 0) * 0.31,

        radius: dome.maxRadius * 1.57,
        color: dome.color ?? '#ff8f31',

        intensity: dome.intensity * heat * 0.73,
        opacity: dome.opacity,

        ground: dome.ground,
        seed: dome.seed,
        interpolated: true
      });
    }

    return result;
  }

  getRenderState(bounds = null, alpha = 1) {
    const result = {};

    const all = [];
    const back = [];
    const front = [];
    const ground = [];

    for (const name of POOL_NAMES) {
      const entries = [];

      for (const item of this._pools[name].active) {
        if (
          !item.active ||
          item.visible === false ||
          !visibleAt(item, bounds)
        ) continue;

        const sampled = sampleParticle(item, alpha);

        entries.push(sampled);
        all.push(sampled);

        if (sampled.layer === 'back') back.push(sampled);
        else if (sampled.layer === 'front') front.push(sampled);
        else if (sampled.layer === 'ground') ground.push(sampled);
      }

      result[name] = entries;
    }

    result.bursts = result.domes;
    result.explosions = result.domes;

    result.particles = all;
    result.items = all;

    result.back = back;
    result.front = front;
    result.ground = ground;

    result.time = Math.max(0, this.time - (1 - saturate(alpha)) * STEP);
    result.quality = this.quality;

    return result;
  }

  snapshot() {
    const pools = {};

    for (const name of POOL_NAMES) {
      pools[name] = this._pools[name].snapshot();
    }

    return {
      version: 1,

      seed: this.seed,
      quality: this.quality,
      budgets: { ...this.budgets },

      time: this.time,
      tick: this.tick,

      serial: this._serial,
      randomSerial: this._randomSerial,

      pools,
      stats: { ...this.stats }
    };
  }

  restore(snapshot) {
    if (!snapshot?.pools) {
      throw new TypeError('Invalid particle system snapshot');
    }

    this.clear();

    this.seed = snapshot.seed ?? this.seed;
    this.setQuality(snapshot.quality ?? 3);

    this.time = snapshot.time ?? 0;
    this.tick = snapshot.tick ?? 0;

    this._serial = snapshot.serial ?? 0;
    this._randomSerial = snapshot.randomSerial ?? 0;

    for (const name of POOL_NAMES) {
      const data = snapshot.pools[name];

      if (data) this._pools[name].restore(data);
    }

    Object.assign(this.stats, snapshot.stats ?? {});

    return this;
  }

  clear() {
    for (const name of POOL_NAMES) {
      this._pools[name].clear();
    }

    this.time = 0;
    this.tick = 0;

    this._serial = 0;
    this._randomSerial = 0;

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }

    return this;
  }
}

export const PARTICLE_BUDGETS = BUDGETS;
export const PARTICLE_PARTS = PARTS;