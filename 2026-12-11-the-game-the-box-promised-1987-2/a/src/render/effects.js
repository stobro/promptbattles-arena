import {
  TAU,
  HALF_PI,
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  wrap,
  hash32,
  createRng
} from '../core/math.js';

import {
  RENDER,
  PARTICLES,
  PROJECTILES
} from '../data/tuning.js';

import {
  SurfaceCache,
  createLayer
} from './surface.js';

import {
  linear,
  radial,
  ellipsePath,
  polygonPath,
  bezierPath,
  roundedPath,
  paintPath,
  glow,
  softShadow
} from './materials.js';

const PREFIX = 'effects:';

const FIRE = Object.freeze({
  white: '#fffce0',
  core: '#fff5a2',
  yellow: '#ffdc48',
  gold: '#ffac21',
  orange: '#ff6817',
  red: '#ea321d',
  ember: '#a52031',
  smoke: '#39203f',
  shadow: '#160f30'
});

const HOT_STOPS = Object.freeze([
  [0, '#fffde3'],
  [0.13, '#fff7a3'],
  [0.31, '#ffdd45'],
  [0.54, '#ffa220'],
  [0.72, '#ff6816'],
  [0.88, '#e83718'],
  [1, '#9c193100']
]);

const KIND_ALIASES = Object.freeze({
  explosion: 'dome',
  domeBurst: 'dome',
  groundBurst: 'dome',
  detonation: 'dome',
  fireball: 'dome',
  eruption: 'dome',
  shock: 'shockwave',
  wave: 'shockwave',
  pressureRing: 'shockwave',
  spark: 'spark',
  ember: 'ember',
  cinder: 'ember',
  chip: 'chip',
  fragment: 'debris',
  rubble: 'debris',
  machinePart: 'debris',
  bossFragment: 'debris',
  light: 'light',
  flash: 'flash',
  impact: 'impact',
  arc: 'energy',
  electricity: 'energy',
  electricArc: 'energy',
  exhaust: 'exhaust',
  dust: 'dust',
  smoke: 'smoke',
  vapor: 'smoke',
  warning: 'warning',
  telegraph: 'warning'
});

function alphaColor(color, opacity) {
  if (typeof color !== 'string') return color;

  const a = Math.round(saturate(opacity) * 255)
    .toString(16)
    .padStart(2, '0');

  if (/^#[\da-f]{6}$/i.test(color)) return color + a;
  if (/^#[\da-f]{8}$/i.test(color)) return color.slice(0, 7) + a;

  return color;
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function timeOf(frame) {
  return frame?.time ??
    frame?.state?.time ??
    frame?.seconds ??
    0;
}

function qualityOf(frame) {
  return clamp(
    Math.round(
      frame?.quality?.level ??
      frame?.quality ??
      RENDER.defaultQuality ??
      3
    ),
    0,
    3
  );
}

function kindOf(effect) {
  const kind = effect?.effectType ??
    effect?.particleType ??
    effect?.type ??
    effect?.kind ??
    'spark';

  if (kind === 'particle' || kind === 'effect') {
    return KIND_ALIASES[effect.kind] ?? effect.kind ?? 'spark';
  }

  return KIND_ALIASES[kind] ?? kind;
}

function ageOf(effect, time = 0, alpha = 1) {
  const current = effect?.age ??
    effect?.elapsed ??
    (
      Number.isFinite(effect?.startTime)
        ? time - effect.startTime
        : 0
    );

  const previous = effect?.prevAge ?? current;

  return Math.max(0, lerp(previous, current, saturate(alpha)));
}

function lifetimeOf(effect, fallback = 1) {
  return Math.max(
    0.0001,
    effect?.lifetime ??
    effect?.duration ??
    effect?.maxLife ??
    effect?.life ??
    fallback
  );
}

function positionOf(effect, alpha = 1) {
  const p = effect?.transform ??
    effect?.position ??
    effect?.origin ??
    effect ??
    {};

  const x = p.x ?? effect?.x ?? 0;
  const y = p.y ?? effect?.y ?? 0;

  return {
    x: lerp(
      p.prevX ?? p.previousX ?? effect?.prevX ?? x,
      x,
      alpha
    ),
    y: lerp(
      p.prevY ?? p.previousY ?? effect?.prevY ?? y,
      y,
      alpha
    )
  };
}

function velocityOf(effect) {
  return {
    x: effect?.vx ??
      effect?.velocity?.x ??
      effect?.transform?.vx ??
      0,
    y: effect?.vy ??
      effect?.velocity?.y ??
      effect?.transform?.vy ??
      0
  };
}

function active(effect) {
  return Boolean(
    effect &&
    effect.active !== false &&
    effect.visible !== false &&
    !effect.removed &&
    !effect.expired &&
    !(effect.delay > 0)
  );
}

function listOf(source) {
  if (!source) return [];

  if (Array.isArray(source)) return source;

  if (source instanceof Map || source instanceof Set) {
    return Array.from(source.values());
  }

  if (Array.isArray(source.items)) return source.items;
  if (Array.isArray(source.active)) return source.active;
  if (Array.isArray(source.effects)) return source.effects;

  const result = [];
  const seen = new Set();

  for (const key of [
    'ground',
    'back',
    'front',
    'particles',
    'bursts',
    'domes',
    'waves',
    'shockwaves',
    'smoke',
    'sparks',
    'debris',
    'energy',
    'lights',
    'dust',
    'flashes'
  ]) {
    const group = source[key];

    if (!Array.isArray(group)) continue;

    for (const item of group) {
      if (!seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }

  return result;
}

function stroke(ctx, path, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

function line(ctx, x0, y0, x1, y1, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function wash(ctx, x, y, rx, ry, color, opacity, rotation = 0) {
  if (!(rx > 0 && ry > 0 && opacity > 0)) return;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(rx, ry);
  ctx.globalAlpha *= saturate(opacity);

  ctx.fillStyle = radial(ctx, 0, 0, 0, 0, 0, 1, [
    [0, color],
    [0.19, alphaColor(color, 0.86)],
    [0.44, alphaColor(color, 0.48)],
    [0.71, alphaColor(color, 0.14)],
    [1, alphaColor(color, 0)]
  ]);

  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function drawArc(ctx, x, y, rx, ry, a, b, color, width) {
  if (!(rx > 0 && ry > 0)) return;

  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, a, b);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function hemisphere(rx, ry) {
  const p = new Path2D();

  p.moveTo(-rx, 0);
  p.ellipse(0, 0, rx, ry, 0, Math.PI, TAU);
  p.lineTo(rx, 0);

  p.bezierCurveTo(
    rx * 0.61,
    ry * 0.055,
    -rx * 0.61,
    ry * 0.055,
    -rx,
    0
  );

  p.closePath();

  return p;
}

function physicalScale(ctx) {
  const m = ctx.getTransform?.();

  return m
    ? Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d))
    : 2;
}

function seedFraction(seed, index) {
  return (hash32(seed ^ Math.imul(index + 1, 0x45d9f3b)) >>> 0) /
    4294967296;
}

export function effectOpacity(effect, age = ageOf(effect)) {
  if (!active(effect)) return 0;

  const lifetime = lifetimeOf(effect);
  const t = saturate(age / lifetime);
  const base = saturate(effect.opacity ?? effect.alpha ?? 1);

  const fadeIn = Math.max(0, effect.fadeIn ?? 0);
  const fadeOut = Math.max(0, effect.fadeOut ?? 0);

  if (fadeIn > 0 || fadeOut > 0) {
    const a = fadeIn > 0 ? smoothstep(0, fadeIn, age) : 1;
    const b = fadeOut > 0
      ? 1 - smoothstep(lifetime - fadeOut, lifetime, age)
      : 1;

    return base * a * b;
  }

  switch (kindOf(effect)) {
    case 'dome':
      return base *
        smoothstep(0, 0.045, t) *
        (1 - smoothstep(0.49, 1, t));

    case 'smoke':
      return base *
        smoothstep(0, 0.15, t) *
        (1 - smoothstep(0.43, 1, t));

    case 'shockwave':
      return base * Math.pow(1 - t, 1.47);

    case 'debris':
      return base * (1 - smoothstep(0.71, 1, t));

    case 'light':
    case 'flash':
    case 'impact':
      return base * Math.pow(1 - t, 1.84);

    case 'dust':
      return base *
        smoothstep(0, 0.07, t) *
        (1 - smoothstep(0.22, 1, t));

    case 'warning':
      return base * (1 - smoothstep(0.92, 1, t));

    default:
      return base * (1 - smoothstep(0.38, 1, t));
  }
}

export function sampleBurstShape(burst = {}, age = 0) {
  const lifetime = lifetimeOf(burst, 1.12);
  const t = saturate(age / lifetime);

  const radius = Math.max(
    0.1,
    burst.maxRadius ??
    burst.radius ??
    burst.size ??
    PARTICLES.domeRadius ??
    96
  );

  const growth = 1 - Math.pow(1 - saturate(t / 0.38), 3.1);
  const pressure = smoothstep(0.04, 0.26, t);
  const decay = smoothstep(0.51, 1, t);

  const oscillation =
    Math.sin(t * 21.4 + (burst.seed ?? 0) * 0.013) *
    0.023 * (1 - t);

  const rx = radius *
    (0.095 + growth * 0.905) *
    (1 + decay * 0.13 + oscillation);

  const aspect = burst.aspect ??
    burst.heightRatio ??
    0.73;

  const ry = radius * aspect *
    (0.06 + growth * 0.94) *
    (1 - decay * 0.46 - oscillation);

  const opacity = effectOpacity(
    { ...burst, type: 'dome', lifetime },
    age
  );

  const heat = saturate(
    (1 - smoothstep(0.19, 0.94, t)) *
    (0.82 + Math.sin(t * 17.7) * 0.08)
  );

  const flash = 1 - smoothstep(0.015, 0.25, t);

  return {
    age,
    t,
    progress: t,
    lifetime,
    radius,
    rx,
    ry,
    width: rx * 2,
    height: ry,
    growth,
    pressure,
    decay,
    opacity,
    heat,
    flash,
    coreRadius: rx * (0.71 - decay * 0.28),
    rimWidth: clamp(radius * 0.024, 1.1, 5.2),
    shockRadius: radius * (0.16 + smootherstep(0, 0.79, t) * 1.37),
    lift: radius * decay * 0.061
  };
}

export function effectBounds(effect = {}, alpha = 1) {
  const position = positionOf(effect, alpha);
  const kind = kindOf(effect);

  const radius = Math.max(
    1,
    effect.maxRadius ??
    effect.radius ??
    effect.size ??
    Math.max(effect.width ?? 0, effect.height ?? 0) * 0.5
  );

  let left = position.x - radius;
  let right = position.x + radius;
  let top = position.y - radius;
  let bottom = position.y + radius;

  if (kind === 'dome') {
    left = position.x - radius * 1.69;
    right = position.x + radius * 1.69;
    top = position.y - radius * 1.56;
    bottom = position.y + radius * 0.54;
  } else if (kind === 'shockwave') {
    left = position.x - radius * 1.72;
    right = position.x + radius * 1.72;
    top = position.y - radius * 0.46;
    bottom = position.y + radius * 0.46;
  } else if (kind === 'light' || kind === 'smoke') {
    left = position.x - radius * 2.2;
    right = position.x + radius * 2.2;
    top = position.y - radius * 2.2;
    bottom = position.y + radius * 2.2;
  } else if (kind === 'energy') {
    const end = effect.end ?? effect.to ?? position;

    left = Math.min(position.x, end.x) - radius;
    right = Math.max(position.x, end.x) + radius;
    top = Math.min(position.y, end.y) - radius;
    bottom = Math.max(position.y, end.y) + radius;
  } else if (kind === 'spark' || kind === 'ember') {
    const v = velocityOf(effect);

    left = Math.min(left, position.x - v.x * 0.055);
    right = Math.max(right, position.x - v.x * 0.055);
    top = Math.min(top, position.y - v.y * 0.055);
    bottom = Math.max(bottom, position.y - v.y * 0.055);
  }

  return {
    x: left,
    y: top,
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top
  };
}

export const getEffectBounds = effectBounds;
export const getEffectOpacity = effectOpacity;

export function effectLight(effect = {}, time = 0, alpha = 1) {
  const position = positionOf(effect, alpha);
  const age = ageOf(effect, time, alpha);
  const kind = kindOf(effect);

  const shape = kind === 'dome'
    ? sampleBurstShape(effect, age)
    : null;

  const radius = shape
    ? shape.rx * 1.78
    : effect.lightRadius ?? effect.radius ?? effect.size ?? 42;

  const intensity = shape
    ? shape.opacity * (0.67 + shape.heat * 0.49 + shape.flash * 0.37)
    : effectOpacity(effect, age) * (effect.intensity ?? 1);

  return {
    id: effect.id,
    x: position.x,
    y: position.y - (shape ? shape.ry * 0.31 : 0),
    radius,
    intensity,
    color: effect.lightColor ?? effect.color ??
      (kind === 'energy' ? '#68dfff' : '#ff822a'),
    warm: effect.warm ?? kind !== 'energy',
    kind: kind === 'energy' ? 'electric' : 'fire',
    source: effect
  };
}

export const getEffectLight = effectLight;

function paintSmokeSprite(ctx, variant, quality) {
  const rng = createRng(0x713982 ^ variant * 0x3119);

  const palettes = [
    ['#201632', '#453052', '#81536b', '#ce8063'],
    ['#201931', '#433257', '#735475', '#b67a83'],
    ['#28162e', '#663348', '#a34840', '#ed8040'],
    ['#29203e', '#64516f', '#a47d91', '#e9aa89']
  ];

  const colors = palettes[variant % palettes.length];

  wash(ctx, 0, 0, 43, 39, colors[1], 0.62);
  wash(ctx, -3, 3, 37, 34, colors[0], 0.71);

  const count = quality >= 2 ? 12 : 7;

  for (let i = 0; i < count; i++) {
    const a = i / count * TAU;
    const d = rng.range(12, 23);
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;
    const size = rng.range(12, 22);

    const puff = ellipsePath(
      x,
      y,
      size,
      size * rng.range(0.78, 1.18),
      rng.range(-0.7, 0.7)
    );

    const g = radial(
      ctx,
      x - size * 0.19,
      y - size * 0.21,
      0,
      x,
      y,
      size * 1.15,
      [
        [0, alphaColor(colors[2], 0.55)],
        [0.36, alphaColor(colors[1], 0.58)],
        [0.69, alphaColor(colors[0], 0.32)],
        [1, alphaColor(colors[0], 0)]
      ]
    );

    paintPath(ctx, puff, g);

    wash(
      ctx,
      x - size * 0.24,
      y + size * 0.31,
      size * 0.92,
      size * 0.51,
      colors[3],
      0.19,
      a * 0.26
    );
  }

  wash(ctx, 0, 12, 32, 18, colors[3], 0.19);
  wash(ctx, -3, -8, 33, 26, colors[1], 0.31);
}

function paintFlameSprite(ctx, variant) {
  const rng = createRng(0x93a121 ^ variant * 0x1117);

  const radius = 42;
  const body = ellipsePath(0, 0, radius, radius);

  paintPath(
    ctx,
    body,
    radial(ctx, -5, 7, 0, 0, 0, radius, [
      [0, '#fffbd4'],
      [0.2, '#ffec74'],
      [0.39, '#ffbd32'],
      [0.62, '#ff7b19'],
      [0.8, '#ec3e17d9'],
      [0.94, '#bc211f58'],
      [1, '#a3132c00']
    ])
  );

  for (let i = 0; i < 7; i++) {
    const a = i / 7 * TAU;
    const d = rng.range(14, 29);

    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;

    wash(
      ctx,
      x,
      y,
      rng.range(10, 18),
      rng.range(8, 16),
      i % 2 ? '#ffce3b' : '#fa4b19',
      rng.range(0.19, 0.52),
      a
    );
  }

  drawArc(
    ctx,
    -3,
    -1,
    30,
    32,
    Math.PI * 1.07,
    Math.PI * 1.68,
    '#ffe16b70',
    1.74
  );

  wash(ctx, -8, 7, 26, 20, '#fff5a2', 0.48);
}

function paintScorchSprite(ctx, variant) {
  const rng = createRng(variant ^ 0x7151);

  wash(ctx, 0, 0, 47, 32, '#140b24', 0.79);
  wash(ctx, 0, 0, 34, 22, '#451631', 0.61);

  for (let i = 0; i < 15; i++) {
    const a = i / 15 * TAU;
    const d = rng.range(15, 38);
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d * 0.66;

    wash(ctx, x, y, 9, 4, '#311326', 0.38, a);
  }

  drawArc(ctx, 0, 0, 33, 22, 0.21, 2.26, '#d947284e', 1.2);
  drawArc(ctx, 0, 0, 34, 23, 3.83, 5.97, '#ff71323e', 0.87);
}

function projectileSpec(projectile) {
  const type = projectile.projectileType ??
    projectile.shotType ??
    projectile.kind ??
    projectile.specId;

  return projectile.spec ??
    PROJECTILES[type] ??
    {};
}

function projectileIsFriendly(projectile) {
  const owner = projectile.ownerType ??
    projectile.owner?.type ??
    projectile.team ??
    projectile.faction;

  return projectile.friendly === true ||
    projectile.heroShot === true ||
    owner === 'hero' ||
    owner === 'player' ||
    owner === 'friendly' ||
    projectile.projectileType === 'hero';
}

function drawDebrisFallback(ctx, particle) {
  const width = particle.width ?? particle.size ?? 9;
  const height = particle.height ?? particle.size ?? 7;

  const w = width * 0.5;
  const h = height * 0.5;

  const shard = polygonPath([
    [-w, -h * 0.24],
    [-w * 0.6, -h],
    [w * 0.37, -h * 0.91],
    [w, -h * 0.29],
    [w * 0.73, h * 0.83],
    [-w * 0.29, h],
    [-w * 0.87, h * 0.46]
  ]);

  const color = particle.color ?? '#a38ca4';

  paintPath(
    ctx,
    shard,
    linear(ctx, -w, -h, w, h, [
      '#fff1c8',
      color,
      '#5c4566',
      '#281b3c'
    ]),
    '#1c1332',
    Math.max(0.42, width * 0.045)
  );

  line(
    ctx,
    -w * 0.67,
    -h * 0.71,
    w * 0.36,
    -h * 0.75,
    '#fff6d7',
    Math.max(0.34, width * 0.039)
  );

  if (width > 10) {
    line(ctx, -w * 0.73, 0, w * 0.46, h * 0.34, '#392541', 0.81);
  }
}

export class EffectsRenderer {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;

    this._prefix = PREFIX;
    this._quality = RENDER.defaultQuality ?? 3;
    this._viewport = null;
    this._spriteScale = 2;
    this._revision = 0;

    this._lobes = new Map();
    this._sparkScratch = [];
    this._debrisScratch = [];
  }

  prepare(quality = 3, viewport = {}) {
    this._quality = clamp(
      Math.round(quality?.level ?? quality ?? 3),
      0,
      3
    );

    this._viewport = viewport;

    const dpr = viewport.dpr ??
      viewport.pixelRatio ??
      1;

    this._spriteScale = clamp(
      Math.ceil(dpr * (this._quality >= 2 ? 1.7 : 1.1)),
      1,
      5
    );

    return this;
  }

  _sprite(ctx, name, variant, diameter, draw, quality = this._quality) {
    const demand = diameter * physicalScale(ctx) / 100;

    const scale = Math.min(
      6,
      Math.max(
        this._spriteScale,
        demand <= 1.5 ? 1.5 :
          demand <= 2.5 ? 2.5 :
            demand <= 4 ? 4 : 6
      )
    );

    const key = [
      PREFIX,
      name,
      variant,
      quality >= 2 ? 1 : 0,
      scale
    ].join(':');

    const surface = this.cache.get(key, () => {
      const layer = createLayer(100, 100, scale);
      const p = layer.context;

      p.save();
      p.translate(50, 50);
      draw(p, variant, quality);
      p.restore();

      return layer;
    });

    ctx.drawImage(
      surface.canvas,
      -diameter * 0.5,
      -diameter * 0.5,
      diameter,
      diameter
    );
  }

  _lobeLayout(seed, quality) {
    const variant = seed & 31;
    const count = quality >= 3 ? 24 : quality >= 2 ? 18 : 11;
    const key = `${variant}:${count}`;

    if (this._lobes.has(key)) return this._lobes.get(key);

    const rng = createRng(variant ^ 0x937a61);
    const lobes = [];

    for (let i = 0; i < count; i++) {
      const row = i < count * 0.39 ? 0 : i < count * 0.75 ? 1 : 2;

      const angle = rng.range(0.11, Math.PI - 0.11);

      const distance = row === 0
        ? rng.range(0.69, 0.93)
        : row === 1
          ? rng.range(0.33, 0.73)
          : rng.range(0.09, 0.42);

      lobes.push({
        row,
        x: Math.cos(angle) * distance,
        y: -Math.sin(angle) * distance,
        radius: rng.range(0.13, 0.29) * (row === 2 ? 1.23 : 1),
        aspect: rng.range(0.69, 1.18),
        speed: rng.range(0.66, 1.53),
        phase: rng.range(0, TAU),
        tilt: rng.range(-0.51, 0.51),
        variant: Math.floor(rng.range(0, 4))
      });
    }

    this._lobes.set(key, lobes);

    if (this._lobes.size > 96) {
      this._lobes.delete(this._lobes.keys().next().value);
    }

    return lobes;
  }

  drawGroundEffects(ctx, frame = {}, effects = []) {
    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);
    const quality = qualityOf(frame);

    this._quality = quality;

    for (const effect of listOf(effects)) {
      if (!active(effect)) continue;

      const kind = kindOf(effect);

      if (kind === 'shockwave') {
        this.drawShockwave(ctx, effect, frame);
        continue;
      }

      if (kind === 'warning') {
        this._drawWarning(ctx, effect, frame);
        continue;
      }

      const age = ageOf(effect, time, alpha);
      const p = positionOf(effect, alpha);

      if (kind === 'scorch') {
        const radius = effect.radius ?? 62;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(1, effect.aspect ?? 0.29);
        ctx.globalAlpha *= effectOpacity(effect, age);

        this._sprite(
          ctx,
          'scorch',
          (effect.seed ?? 0) & 3,
          radius * 2.3,
          paintScorchSprite,
          quality
        );

        ctx.restore();

        continue;
      }

      if (kind !== 'dome') continue;

      const shape = sampleBurstShape(effect, age);

      if (shape.opacity < 0.003) continue;

      const x = p.x;
      const y = effect.groundY ?? p.y;

      const rx = shape.rx;
      const ry = shape.ry;
      const amount = shape.opacity;

      ctx.save();
      ctx.translate(x, y);

      softShadow(ctx, 0, 4, rx * 1.11, rx * 0.16, amount * 0.59);

      ctx.globalCompositeOperation = 'lighter';

      wash(ctx, 0, 3, rx * 1.61, ry * 0.61, FIRE.red, amount * 0.46);
      wash(ctx, 0, 3, rx * 1.24, ry * 0.29, FIRE.orange, amount * 0.72);
      wash(ctx, 0, 0, rx * 1.08, ry * 0.12, FIRE.yellow, amount * 0.68);

      if (quality >= 1) {
        const reflectedHeight = ry * 0.57;

        ctx.save();

        ctx.beginPath();
        ctx.rect(-rx * 1.47, 0, rx * 2.94, reflectedHeight + 4);
        ctx.clip();

        const reflection = new Path2D();

        reflection.moveTo(-rx, 0);

        reflection.bezierCurveTo(
          -rx * 0.94,
          reflectedHeight * 0.68,
          -rx * 0.3,
          reflectedHeight,
          0,
          reflectedHeight
        );

        reflection.bezierCurveTo(
          rx * 0.3,
          reflectedHeight,
          rx * 0.94,
          reflectedHeight * 0.68,
          rx,
          0
        );

        reflection.closePath();

        ctx.globalAlpha *= amount * 0.4;

        paintPath(
          ctx,
          reflection,
          linear(ctx, 0, 0, 0, reflectedHeight, [
            [0, '#ffcb59b5'],
            [0.21, '#ff772e90'],
            [0.53, '#d92c4845'],
            [1, '#b22b6300']
          ])
        );

        const count = quality >= 2 ? 12 : 6;

        for (let i = 0; i < count; i++) {
          const t = (i + 0.4) / count;
          const py = reflectedHeight * t;
          const width = rx * Math.sqrt(Math.max(0, 1 - t * t));

          const offset = Math.sin(time * 7 + i * 2.1) *
            0.024 * rx;

          line(
            ctx,
            -width * 0.7 + offset,
            py,
            width * 0.7 + offset,
            py,
            alphaColor(
              i % 3 === 0 ? FIRE.yellow : FIRE.orange,
              (1 - t) * 0.79
            ),
            0.73 + (1 - t) * 1.34
          );
        }

        ctx.restore();
      }

      ctx.restore();
    }
  }

  drawBackEffects(ctx, frame = {}, effects = []) {
    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);

    this._quality = qualityOf(frame);

    const list = listOf(effects);

    for (const effect of list) {
      if (!active(effect)) continue;

      const kind = kindOf(effect);

      if (
        (kind === 'smoke' || kind === 'dust') &&
        effect.layer !== 'front' &&
        effect.foreground !== true
      ) {
        this.drawSmoke(ctx, effect, frame);
      }
    }

    for (const effect of list) {
      if (!active(effect)) continue;

      const kind = kindOf(effect);

      if (
        kind === 'dome' &&
        effect.layer !== 'front' &&
        effect.foreground !== true
      ) {
        const p = positionOf(effect, alpha);

        this.drawDomeBurst(
          ctx,
          {
            ...effect,
            x: p.x,
            y: p.y,
            position: p,
            transform: null,
            age: ageOf(effect, time, alpha)
          },
          time,
          {
            quality: this._quality,
            warmth: frame.light?.warmth ?? 0
          }
        );
      } else if (
        (kind === 'energy' || kind === 'exhaust') &&
        (effect.layer === 'back' || effect.background)
      ) {
        this.drawEnergy(ctx, effect, frame);
      }
    }
  }

  drawDomeBurst(ctx, burst = {}, time = 0, light = {}) {
    if (!active(burst)) return null;

    const age = ageOf(burst, time);
    const shape = sampleBurstShape(burst, age);

    if (shape.opacity <= 0.002) return shape;

    const quality = light.quality ?? this._quality;
    const p = positionOf(burst, 1);

    const rx = shape.rx;
    const ry = shape.ry;
    const t = shape.t;

    ctx.save();

    ctx.translate(p.x, p.y - shape.lift);
    ctx.globalAlpha *= shape.opacity;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const shell = hemisphere(rx, ry);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    wash(ctx, 0, -ry * 0.27, rx * 1.49, ry * 1.33, FIRE.red, 0.49);
    wash(ctx, 0, -ry * 0.29, rx * 1.2, ry * 1.02, FIRE.orange, 0.42);

    if (shape.flash > 0.005) {
      wash(
        ctx,
        0,
        -ry * 0.18,
        rx * 1.83,
        ry * 1.67,
        FIRE.yellow,
        shape.flash * 0.52
      );
    }

    ctx.restore();

    const base = radial(ctx, -rx * 0.11, -ry * 0.13, 0, 0, 0, rx, [
      [0, '#fffbd4'],
      [0.19, '#ffe674'],
      [0.41, '#ffad27'],
      [0.64, '#ff7218'],
      [0.79, '#f44313'],
      [0.92, '#c82024'],
      [1, '#8a1833']
    ]);

    paintPath(ctx, shell, base, '#f64a18', shape.rimWidth * 1.8);

    ctx.save();
    ctx.clip(shell);

    const vertical = linear(ctx, 0, -ry, 0, 0, [
      [0, '#ffb12dae'],
      [0.18, '#ff691421'],
      [0.61, '#ff961619'],
      [0.86, '#ffca477b'],
      [1, '#fff3a6ca']
    ]);

    ctx.fillStyle = vertical;
    ctx.fillRect(-rx, -ry, rx * 2, ry * 1.08);

    this.drawFireLobes(
      ctx,
      {
        ...burst,
        _shape: shape,
        _quality: quality
      },
      age
    );

    const inner = hemisphere(
      rx * (0.78 - shape.decay * 0.13),
      ry * (0.72 - shape.decay * 0.19)
    );

    const innerRadius = Math.max(1, shape.coreRadius);

    ctx.save();

    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha *= 0.31 + shape.heat * 0.36;

    paintPath(
      ctx,
      inner,
      radial(ctx, -rx * 0.17, -ry * 0.11, 0, 0, 0, innerRadius, HOT_STOPS)
    );

    wash(ctx, -rx * 0.06, -ry * 0.12, rx * 0.85, ry * 0.41, FIRE.yellow, 0.68);
    wash(ctx, 0, -ry * 0.04, rx * 0.73, ry * 0.19, FIRE.white, 0.74);

    ctx.restore();

    if (quality >= 2) {
      const seed = burst.seed ?? 1;
      const count = quality >= 3 ? 31 : 19;

      for (let i = 0; i < count; i++) {
        const h = seedFraction(seed, i);
        const u = wrap(h + t * (0.77 + h * 0.71), 1);

        const x = (seedFraction(seed ^ 0x241, i) * 2 - 1) *
          rx * (0.95 - u * 0.24);

        const ceiling = Math.sqrt(
          Math.max(0, 1 - x * x / Math.max(0.01, rx * rx))
        );

        const y = -u * ry * ceiling;

        const length = (1 - u) * ry * (0.057 + h * 0.17);

        const tongue = new Path2D();

        tongue.moveTo(x, y);

        tongue.quadraticCurveTo(
          x + Math.sin(h * TAU + t * 13) * rx * 0.043,
          y - length * 0.53,
          x + Math.sin(h * TAU + t * 17) * rx * 0.024,
          y - length
        );

        stroke(
          ctx,
          tongue,
          alphaColor(i % 3 ? FIRE.yellow : FIRE.white, (1 - u) * 0.53),
          Math.max(0.42, shape.radius * (0.003 + h * 0.009))
        );
      }
    }

    if (shape.decay > 0.02) {
      const count = quality >= 2 ? 8 : 4;

      for (let i = 0; i < count; i++) {
        const h = seedFraction(burst.seed ?? 1, i + 37);
        const x = (h * 2 - 1) * rx * 0.89;

        const y = -ry * (
          0.14 + seedFraction(burst.seed ?? 1, i + 71) * 0.82
        );

        wash(
          ctx,
          x,
          y,
          rx * (0.11 + h * 0.17),
          ry * (0.12 + h * 0.21),
          i % 2 ? '#711633' : '#ad241f',
          shape.decay * 0.67,
          h * 1.2
        );
      }
    }

    ctx.restore();

    const rimWidth = shape.rimWidth;

    drawArc(
      ctx,
      0,
      0,
      rx,
      ry,
      Math.PI,
      TAU,
      alphaColor('#ff8e20', 0.97 - shape.decay * 0.21),
      rimWidth * 2.1
    );

    drawArc(
      ctx,
      0,
      0,
      rx * 0.993,
      ry * 0.992,
      Math.PI * 1.027,
      Math.PI * 1.966,
      '#ffdb57',
      rimWidth * 0.93
    );

    drawArc(
      ctx,
      0,
      0,
      rx * 0.979,
      ry * 0.978,
      Math.PI * 1.14,
      Math.PI * 1.62,
      '#fff9b4',
      rimWidth * 0.57
    );

    drawArc(
      ctx,
      0,
      0,
      rx * 0.922,
      ry * 0.924,
      Math.PI * 1.42,
      Math.PI * 1.88,
      '#ffbc3fba',
      rimWidth * 0.51
    );

    if (quality >= 2) {
      drawArc(
        ctx,
        0,
        0,
        rx * 1.037,
        ry * 1.042,
        Math.PI * 1.06,
        Math.PI * 1.82,
        alphaColor('#ff732f', shape.heat * 0.59),
        rimWidth * 0.53
      );
    }

    const baseLine = new Path2D();

    baseLine.moveTo(-rx * 0.99, 0);

    baseLine.bezierCurveTo(
      -rx * 0.31,
      ry * 0.042,
      rx * 0.31,
      ry * 0.042,
      rx * 0.99,
      0
    );

    stroke(ctx, baseLine, '#ea471c', rimWidth * 3.8);
    stroke(ctx, baseLine, '#ffbc31', rimWidth * 2.1);
    stroke(ctx, baseLine, '#fff8ae', rimWidth * 0.79);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    wash(ctx, 0, 0, rx * 1.17, ry * 0.083, FIRE.yellow, 0.77);
    wash(ctx, 0, -ry * 0.016, rx * 0.83, ry * 0.039, FIRE.white, 0.71);

    ctx.restore();

    if (quality >= 1) {
      this._drawBurstCinders(ctx, burst, shape, quality);
    }

    ctx.restore();

    return shape;
  }

  drawFireLobes(ctx, burst, age = 0) {
    const shape = burst._shape ?? sampleBurstShape(burst, age);
    const quality = burst._quality ?? this._quality;

    const seed = burst.seed ?? 0x1987;
    const lobes = this._lobeLayout(seed, quality);

    for (const lobe of lobes) {
      const phase = lobe.phase + age * lobe.speed * 6.7;

      const expansion = 0.89 + Math.sin(phase) * 0.14;
      const radius = shape.radius * lobe.radius *
        shape.growth * expansion;

      if (radius < 0.3) continue;

      const x = lobe.x * shape.rx +
        Math.sin(phase * 0.73) * radius * 0.19;

      const y = lobe.y * shape.ry -
        Math.cos(phase) * radius * 0.13 -
        shape.decay * radius * 0.31;

      ctx.save();

      ctx.translate(x, y);
      ctx.rotate(lobe.tilt + Math.sin(phase) * 0.13);
      ctx.scale(1, lobe.aspect);

      ctx.globalAlpha *= (
        lobe.row === 0 ? 0.83 :
          lobe.row === 1 ? 0.77 : 0.63
      ) * (1 - shape.decay * 0.38);

      this._sprite(
        ctx,
        'fire-lobe',
        lobe.variant,
        radius * 2.57,
        paintFlameSprite,
        quality
      );

      if (quality >= 2 && lobe.row !== 0) {
        wash(
          ctx,
          -radius * 0.2,
          radius * 0.1,
          radius * 0.68,
          radius * 0.41,
          FIRE.white,
          0.27 * shape.heat,
          -0.3
        );
      }

      ctx.restore();
    }
  }

  _drawBurstCinders(ctx, burst, shape, quality) {
    const seed = burst.seed ?? 1;
    const count = quality >= 3 ? 25 : quality >= 2 ? 16 : 8;

    for (let i = 0; i < count; i++) {
      const h = seedFraction(seed, i + 3);
      const delay = seedFraction(seed, i + 913) * 0.27;
      const t = saturate((shape.t - delay) / (0.51 + h * 0.29));

      if (t <= 0 || t >= 1) continue;

      const side = i % 2 ? 1 : -1;

      const angle = lerp(
        0.19,
        1.48,
        seedFraction(seed ^ 0x9f7, i)
      );

      const speed = shape.radius * (0.49 + h * 0.89);

      const dx = side * Math.cos(angle) * speed;
      const dy = -Math.sin(angle) * speed;

      const x = dx * t;
      const y = -shape.ry * 0.39 + dy * t +
        shape.radius * 0.54 * t * t;

      const length = 0.033 + h * 0.044;
      const opacity = (1 - t) * Math.sin(Math.min(1, t * 4) * HALF_PI);

      line(
        ctx,
        x - dx * length,
        y - (dy + shape.radius * 1.08 * t) * length,
        x,
        y,
        alphaColor(i % 2 ? FIRE.yellow : FIRE.white, opacity),
        0.47 + h * 1.44
      );

      if (quality >= 2 && i % 3 === 0) {
        glow(ctx, x, y, 3.6 + h * 4.1, FIRE.orange, opacity * 0.61);
      }
    }
  }

  drawShockwave(ctx, wave, frame = {}) {
    if (!active(wave)) return;

    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);

    const p = positionOf(wave, alpha);
    const age = ageOf(wave, time, alpha);
    const t = saturate(age / lifetimeOf(wave, 0.64));

    const opacity = effectOpacity(wave, age);

    if (opacity <= 0.004) return;

    const maximum = wave.maxRadius ?? wave.radius ?? wave.size ?? 125;

    const radius = wave.currentRadius ?? lerp(
      wave.startRadius ?? maximum * 0.15,
      maximum,
      1 - Math.pow(1 - t, 2.31)
    );

    const aspect = wave.aspect ??
      (wave.ground === false ? 1 : 0.19);

    const width = Math.max(0.46, (wave.width ?? 3.8) * (1 - t * 0.73));
    const color = wave.color ?? '#ff8b32';

    ctx.save();

    ctx.translate(p.x, p.y);
    ctx.globalAlpha *= opacity;
    ctx.globalCompositeOperation = 'lighter';

    drawArc(ctx, 0, 0, radius, radius * aspect, 0, TAU, alphaColor(color, 0.28), width * 4.1);
    drawArc(ctx, 0, 0, radius, radius * aspect, 0, TAU, color, width * 1.37);
    drawArc(ctx, 0, 0, radius, radius * aspect, 0, Math.PI, '#fff2a7', width * 0.61);

    if (qualityOf(frame) >= 2) {
      drawArc(
        ctx,
        0,
        0,
        radius * 0.91,
        radius * aspect * 0.91,
        0.18,
        Math.PI - 0.16,
        alphaColor('#ffb54c', 0.57),
        width * 0.49
      );

      for (let i = 0; i < 6; i++) {
        const a = i / 6 * TAU + (wave.seed ?? 0) * 0.011;

        drawArc(
          ctx,
          0,
          0,
          radius * 1.044,
          radius * aspect * 1.044,
          a,
          a + 0.29,
          alphaColor('#ffd677', 0.47),
          width * 0.56
        );
      }
    }

    ctx.restore();
  }

  _drawWarning(ctx, effect, frame) {
    const alpha = saturate(frame.alpha ?? 1);
    const p = positionOf(effect, alpha);
    const time = timeOf(frame);

    const age = ageOf(effect, time, alpha);
    const t = saturate(age / lifetimeOf(effect, 0.67));

    const radius = effect.radius ?? 49;

    const pulse = 0.5 + 0.5 * Math.sin(time * 20.1);
    const r = radius * (1.23 - 0.23 * t);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha *= effectOpacity(effect, age);

    ctx.globalCompositeOperation = 'lighter';

    wash(ctx, 0, 0, radius, radius * 0.19, '#ff3929', 0.24 + pulse * 0.27);

    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU + time * 0.81;

      drawArc(
        ctx,
        0,
        0,
        r,
        r * 0.25,
        a,
        a + 0.49,
        alphaColor('#ff9a35', 0.64 + pulse * 0.33),
        1.47 + t * 0.79
      );
    }

    for (const side of [-1, 1]) {
      const x = side * radius * (0.62 - t * 0.32);

      const marker = polygonPath([
        [x - side * 7, -7],
        [x, -2],
        [x - side * 7, 3]
      ]);

      paintPath(ctx, marker, '#ffcd62');
    }

    ctx.restore();
  }

  drawSmoke(ctx, particle, frame = {}) {
    if (!active(particle)) return;

    const time = timeOf(frame);
    const alpha = saturate(frame.alpha ?? 1);

    const age = ageOf(particle, time, alpha);
    const lifetime = lifetimeOf(particle, 1.37);
    const t = saturate(age / lifetime);
    const opacity = effectOpacity(particle, age);

    if (opacity <= 0.008) return;

    const p = positionOf(particle, alpha);
    const seed = particle.seed ?? 1;
    const dust = kindOf(particle) === 'dust';

    const size = particle.radius ?? particle.size ?? 17;

    const radius = particle.currentRadius ??
      lerp(
        particle.startRadius ?? size * 0.58,
        particle.endRadius ?? size * (dust ? 1.61 : 1.93),
        smootherstep(0, 1, t)
      );

    const angle = lerp(
      particle.prevRotation ?? particle.rotation ?? 0,
      particle.rotation ?? 0,
      alpha
    );

    const variant = particle.variant ??
      (dust ? 3 : particle.hot ? 2 : seed & 1);

    ctx.save();

    ctx.translate(p.x, p.y);
    ctx.rotate(angle);

    const aspect = particle.aspect ?? (dust ? 0.42 : 1.09);

    ctx.scale(1, aspect);
    ctx.globalAlpha *= opacity * (dust ? 0.61 : 0.83);

    this._sprite(
      ctx,
      'smoke',
      variant & 3,
      radius * 2.48,
      paintSmokeSprite,
      qualityOf(frame)
    );

    if (particle.hot && t < 0.59) {
      ctx.globalCompositeOperation = 'screen';

      wash(
        ctx,
        0,
        radius * 0.31,
        radius * 0.88,
        radius * 0.58,
        particle.color ?? '#ff7431',
        (1 - t / 0.59) * 0.49
      );
    }

    ctx.restore();
  }

  drawSparks(ctx, particles = [], frame = {}) {
    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);
    const quality = qualityOf(frame);

    ctx.save();

    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'lighter';

    for (const particle of listOf(particles)) {
      if (!active(particle)) continue;

      const age = ageOf(particle, time, alpha);
      const life = lifetimeOf(particle, 0.53);
      const t = saturate(age / life);
      const opacity = effectOpacity(particle, age);

      if (opacity <= 0.009) continue;

      const p = positionOf(particle, alpha);
      const v = velocityOf(particle);
      const speed = Math.hypot(v.x, v.y);

      const kind = kindOf(particle);
      const ember = kind === 'ember';

      const color = particle.color ??
        (ember ? '#ff7c2b' : '#ffbb37');

      const width = Math.max(
        0.36,
        (particle.width ?? particle.size ?? 1.7) *
          (1 - t * 0.39)
      );

      const duration = particle.trailTime ??
        (ember ? 0.018 : 0.042);

      const length = Math.min(
        particle.maxTrail ?? 38,
        Math.max(width, speed * duration)
      );

      const nx = speed > 0.01 ? v.x / speed : 0;
      const ny = speed > 0.01 ? v.y / speed : -1;

      const x0 = p.x - nx * length;
      const y0 = p.y - ny * length;

      const baseAlpha = ctx.globalAlpha;

      ctx.globalAlpha = baseAlpha * opacity;

      if (quality >= 1 && width >= 0.7) {
        line(
          ctx,
          x0,
          y0,
          p.x,
          p.y,
          alphaColor(color, 0.26),
          width * 2.7
        );
      }

      line(
        ctx,
        x0,
        y0,
        p.x,
        p.y,
        color,
        width
      );

      if (quality >= 2 || !ember) {
        line(
          ctx,
          lerp(x0, p.x, 0.48),
          lerp(y0, p.y, 0.48),
          p.x,
          p.y,
          particle.coreColor ?? '#fff4bd',
          width * 0.47
        );
      }

      if (
        quality >= 2 &&
        width > 1.13 &&
        ((particle.seed ?? 0) & 3) === 0
      ) {
        wash(ctx, p.x, p.y, width * 4.1, width * 4.1, color, 0.49);
      }

      ctx.globalAlpha = baseAlpha;
    }

    ctx.restore();
  }

  drawDebris(ctx, particles = [], frame = {}, painters = {}) {
    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);

    const machinePainter = painters.machines ??
      painters.machine ??
      frame.machineRenderer;

    const bossPainter = painters.colossus ??
      painters.boss ??
      frame.colossusRenderer;

    const architecture = painters.architecture ??
      frame.architectureRenderer;

    for (const particle of listOf(particles)) {
      if (!active(particle)) continue;

      const age = ageOf(particle, time, alpha);
      const opacity = effectOpacity(particle, age);

      if (opacity <= 0.005) continue;

      const p = positionOf(particle, alpha);

      const rotation = lerp(
        particle.prevRotation ?? particle.rotation ?? 0,
        particle.rotation ?? particle.angle ?? 0,
        alpha
      );

      const part = typeof particle.part === 'object'
        ? {
          ...particle,
          ...particle.part,
          age,
          worldSpace: false,
          applyTransform: false
        }
        : {
          ...particle,
          age,
          worldSpace: false,
          applyTransform: false
        };

      const source = part.sourceType ??
        part.machineType ??
        particle.sourceType;

      const isBoss = source === 'kilnRegent' ||
        source === 'boss' ||
        particle.type === 'bossFragment' ||
        particle.fragmentType === 'bossFragment';

      const tumble = particle.tumble ??
        Math.abs(Math.cos(
          (particle.tumblePhase ?? 0) +
          age * (particle.tumbleSpeed ?? 3.7)
        ));

      part.tumble = Math.max(0.17, tumble);

      const light = {
        quality: qualityOf(frame),
        color: particle.lightColor ?? '#ff8a35',
        warmth: saturate(
          (particle.heat ?? 0.64) *
          (1 - age / Math.max(0.01, lifetimeOf(particle)))
        )
      };

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(rotation);
      ctx.globalAlpha *= opacity;

      if (isBoss && bossPainter?.drawFragment) {
        bossPainter.drawFragment(ctx, part, light);
      } else if (
        (source === 'architecture' || part.architecture) &&
        architecture?.drawRubble
      ) {
        architecture.drawRubble(ctx, frame, {
          ...part,
          x: 0,
          y: 0,
          prevX: 0,
          prevY: 0,
          rotation: 0
        });
      } else if (
        machinePainter?.drawDebrisPart &&
        (part.machineType || part.sourceType || part.piece)
      ) {
        machinePainter.drawDebrisPart(ctx, part, light);
      } else {
        ctx.scale(part.tumble, 1);
        drawDebrisFallback(ctx, part);
      }

      if (light.warmth > 0.12 && part.glow) {
        glow(
          ctx,
          0,
          0,
          (part.radius ?? part.size ?? 10) * 1.73,
          light.color,
          light.warmth * 0.53
        );
      }

      ctx.restore();
    }
  }

  drawProjectiles(ctx, frame = {}, projectiles = []) {
    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);
    const quality = qualityOf(frame);

    for (const projectile of listOf(projectiles)) {
      if (!active(projectile)) continue;

      const spec = projectileSpec(projectile);
      const p = positionOf(projectile, alpha);
      const v = velocityOf(projectile);

      const friendly = projectileIsFriendly(projectile);

      const speed = Math.hypot(v.x, v.y);

      const angle = speed > 0.01
        ? Math.atan2(v.y, v.x)
        : projectile.angle ?? 0;

      const radius = Math.max(
        1.2,
        projectile.visualRadius ??
        spec.visualRadius ??
        projectile.radius ??
        spec.radius ??
        (friendly ? 4.1 : 5.7)
      );

      const age = ageOf(projectile, time, alpha);

      const trail = Math.min(
        projectile.trailLength ??
          spec.trailLength ??
          (friendly ? 47 : 34),
        Math.max(radius * 1.5, speed * Math.min(0.061, age + 0.007))
      );

      const color = projectile.color ??
        spec.color ??
        (friendly ? '#55deff' : '#ff5b32');

      const inner = projectile.innerColor ??
        spec.innerColor ??
        (friendly ? '#b8f8ff' : '#ffca48');

      const core = projectile.coreColor ??
        spec.coreColor ??
        '#fffde4';

      const pulse = 0.93 +
        Math.sin(age * 43.1 + (projectile.seed ?? 0)) * 0.07;

      ctx.save();

      ctx.translate(p.x, p.y);
      ctx.rotate(angle);

      ctx.globalAlpha *= saturate(projectile.opacity ?? 1);
      ctx.globalCompositeOperation = 'lighter';

      const outerWidth = radius * 1.19;

      const trailPath = new Path2D();

      trailPath.moveTo(-trail, 0);

      trailPath.quadraticCurveTo(
        -trail * 0.21,
        -outerWidth * 0.84,
        0,
        -outerWidth
      );

      trailPath.quadraticCurveTo(
        radius * 1.59,
        0,
        0,
        outerWidth
      );

      trailPath.quadraticCurveTo(
        -trail * 0.21,
        outerWidth * 0.84,
        -trail,
        0
      );

      trailPath.closePath();

      paintPath(
        ctx,
        trailPath,
        linear(ctx, -trail, 0, radius * 1.3, 0, [
          [0, alphaColor(color, 0)],
          [0.23, alphaColor(color, 0.15)],
          [0.63, alphaColor(color, 0.69)],
          [0.88, inner],
          [1, core]
        ])
      );

      if (quality >= 1) {
        wash(
          ctx,
          -trail * 0.21,
          0,
          trail * 0.81,
          radius * 2.29,
          color,
          0.47
        );

        wash(
          ctx,
          0,
          0,
          radius * 3.5,
          radius * 3.5,
          color,
          0.62
        );
      }

      line(
        ctx,
        -trail * 0.69,
        0,
        radius * 0.74,
        0,
        alphaColor(inner, 0.93),
        radius * 0.86
      );

      line(
        ctx,
        -trail * 0.38,
        0,
        radius * 0.78,
        0,
        core,
        radius * 0.39
      );

      paintPath(
        ctx,
        ellipsePath(0, 0, radius * 1.35 * pulse, radius * pulse),
        radial(ctx, -radius * 0.23, 0, 0, 0, 0, radius * 1.37, [
          '#ffffff',
          core,
          inner,
          alphaColor(color, 0.31)
        ])
      );

      if (!friendly) {
        const ringRadius = radius * (1.64 + pulse * 0.25);

        drawArc(
          ctx,
          0,
          0,
          ringRadius,
          ringRadius,
          age * 5.4,
          age * 5.4 + 4.61,
          alphaColor(inner, 0.68),
          Math.max(0.53, radius * 0.16)
        );

        if (quality >= 2) {
          drawArc(
            ctx,
            0,
            0,
            ringRadius * 1.26,
            ringRadius * 1.26,
            -age * 7.1,
            -age * 7.1 + 2.03,
            alphaColor(color, 0.61),
            radius * 0.14
          );
        }
      }

      ctx.restore();
    }
  }

  drawEnergy(ctx, effect, frame = {}) {
    if (!active(effect)) return;

    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);
    const age = ageOf(effect, time, alpha);

    const opacity = effectOpacity(effect, age);

    if (opacity <= 0.004) return;

    const kind = kindOf(effect);
    const p = positionOf(effect, alpha);

    const color = effect.color ??
      (kind === 'impact' ? '#ffb135' : '#5bdfff');

    const radius = effect.radius ?? effect.size ?? 17;
    const t = saturate(age / lifetimeOf(effect, 0.25));

    ctx.save();
    ctx.globalAlpha *= opacity;
    ctx.globalCompositeOperation = 'lighter';

    if (kind === 'impact' || kind === 'flash') {
      const strength = 1 - t;

      ctx.translate(p.x, p.y);

      wash(ctx, 0, 0, radius * 1.61, radius * 1.61, color, 0.82);
      wash(ctx, 0, 0, radius * 0.74, radius * 0.74, '#fff6b8', 0.91);

      const count = qualityOf(frame) >= 2 ? 10 : 6;

      for (let i = 0; i < count; i++) {
        const h = seedFraction(effect.seed ?? 1, i);
        const a = i / count * TAU + h * 0.31;
        const d = radius * (0.57 + h * 0.81) * (0.43 + t);

        line(
          ctx,
          Math.cos(a) * d * 0.19,
          Math.sin(a) * d * 0.19,
          Math.cos(a) * d,
          Math.sin(a) * d,
          i % 2 ? '#fff7cd' : color,
          0.53 + strength * 1.43
        );
      }

      drawArc(
        ctx,
        0,
        0,
        radius * (0.32 + t),
        radius * (0.32 + t),
        0,
        TAU,
        alphaColor('#fff7cc', strength),
        1.6 * strength + 0.27
      );
    } else if (kind === 'exhaust') {
      const rotation = effect.rotation ?? effect.angle ?? HALF_PI;

      ctx.translate(p.x, p.y);
      ctx.rotate(rotation);

      const length = effect.length ?? radius * 3.6;

      const plume = bezierPath(
        `M0 ${-radius * 0.61} ` +
        `Q${length * 0.57} ${-radius * 0.77} ${length} 0 ` +
        `Q${length * 0.56} ${radius * 0.66} 0 ${radius * 0.61} Z`
      );

      paintPath(
        ctx,
        plume,
        linear(ctx, 0, 0, length, 0, [
          '#fffde1',
          color,
          alphaColor(color, 0.41),
          alphaColor(color, 0)
        ])
      );

      wash(ctx, 0, 0, radius * 1.5, radius * 1.5, color, 0.73);
    } else {
      const from = effect.start ?? effect.from ?? p;
      const to = effect.end ?? effect.to ?? {
        x: effect.endX ?? p.x + radius * 3,
        y: effect.endY ?? p.y
      };

      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const length = Math.hypot(dx, dy);

      if (length > 0.001) {
        const nx = -dy / length;
        const ny = dx / length;

        const quality = qualityOf(frame);

        const count = clamp(
          Math.ceil(length / (quality >= 2 ? 11 : 19)),
          3,
          42
        );

        const phase = Math.floor(time * 27);
        const rng = createRng(hash32((effect.seed ?? 1) ^ phase));

        const path = new Path2D();

        path.moveTo(from.x, from.y);

        for (let i = 1; i < count; i++) {
          const u = i / count;

          const displacement = rng.range(-1, 1) *
            Math.sin(u * Math.PI) *
            (effect.amplitude ?? 8);

          path.lineTo(
            lerp(from.x, to.x, u) + nx * displacement,
            lerp(from.y, to.y, u) + ny * displacement
          );
        }

        path.lineTo(to.x, to.y);

        const width = effect.width ?? 1.7;

        stroke(ctx, path, alphaColor(color, 0.21), width * 5.1);
        stroke(ctx, path, alphaColor(color, 0.61), width * 2.3);
        stroke(ctx, path, color, width);
        stroke(ctx, path, '#ffffff', width * 0.43);

        wash(ctx, from.x, from.y, radius, radius, color, 0.61);
        wash(ctx, to.x, to.y, radius, radius, color, 0.71);
      }
    }

    ctx.restore();
  }

  drawFrontEffects(ctx, frame = {}, effects = []) {
    const alpha = saturate(frame.alpha ?? 1);
    const time = timeOf(frame);

    this._quality = qualityOf(frame);
    this._sparkScratch.length = 0;
    this._debrisScratch.length = 0;

    for (const effect of listOf(effects)) {
      if (!active(effect)) continue;

      const kind = kindOf(effect);
      const front = effect.layer === 'front' || effect.foreground === true;

      switch (kind) {
        case 'spark':
        case 'ember':
          this._sparkScratch.push(effect);
          break;

        case 'chip':
        case 'debris':
          this._debrisScratch.push(effect);
          break;

        case 'smoke':
        case 'dust':
          if (front) this.drawSmoke(ctx, effect, frame);
          break;

        case 'dome':
          if (front) {
            const p = positionOf(effect, alpha);

            this.drawDomeBurst(
              ctx,
              {
                ...effect,
                x: p.x,
                y: p.y,
                transform: null,
                position: p,
                age: ageOf(effect, time, alpha)
              },
              time,
              { quality: this._quality }
            );
          }
          break;

        case 'energy':
        case 'exhaust':
        case 'impact':
        case 'flash':
          if (effect.layer !== 'back' && !effect.background) {
            this.drawEnergy(ctx, effect, frame);
          }
          break;
      }
    }

    if (
      this._debrisScratch.length &&
      !frame.debrisDrawnSeparately
    ) {
      this.drawDebris(
        ctx,
        this._debrisScratch,
        frame,
        frame.painters ?? {}
      );
    }

    if (this._sparkScratch.length) {
      this.drawSparks(ctx, this._sparkScratch, frame);
    }
  }

  drawLightPass(ctx, frame = {}, lights = []) {
    const quality = qualityOf(frame);

    if (quality < 1) return;

    const budget = quality >= 3 ? 30 : quality >= 2 ? 18 : 10;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    let drawn = 0;

    for (const source of listOf(lights)) {
      if (!active(source)) continue;
      if (source.screenSpace || source.space === 'screen') continue;

      const p = positionOf(source, frame.alpha ?? 1);

      const radius = Math.max(1, source.radius ?? source.size ?? 48);

      const intensity = clamp(
        source.intensity ?? source.brightness ?? source.opacity ?? 1,
        0,
        2.5
      );

      if (intensity < 0.015) continue;

      const color = source.color ?? '#ff8c37';

      wash(
        ctx,
        p.x,
        p.y,
        radius,
        radius * (source.aspect ?? 0.91),
        color,
        intensity * (source.haloStrength ?? 0.14)
      );

      if (quality >= 2 && source.hot !== false) {
        wash(
          ctx,
          p.x,
          p.y,
          radius * 0.41,
          radius * 0.36,
          color,
          intensity * 0.11
        );
      }

      drawn++;

      if (drawn >= budget) break;
    }

    ctx.restore();
  }

  drawScreenAccents(ctx, frame = {}) {
    const viewport = frame.viewport ?? {};
    const width = viewport.width ?? ctx.canvas.width;
    const height = viewport.height ?? ctx.canvas.height;

    const time = timeOf(frame);
    const quality = qualityOf(frame);

    const accents = frame.accents ??
      frame.screenEffects ??
      frame.state?.screenEffects ??
      {};

    const flash = saturate(
      accents.flash ??
      frame.screenFlash ??
      0
    );

    const hurt = saturate(
      accents.hurt ??
      frame.damageVignette ??
      0
    );

    const heat = saturate(
      accents.heat ??
      frame.heat ??
      0
    );

    ctx.save();

    if (flash > 0.005) {
      ctx.globalCompositeOperation = 'screen';

      ctx.fillStyle = alphaColor(
        accents.flashColor ?? '#ffe4a5',
        flash * 0.29
      );

      ctx.fillRect(0, 0, width, height);
    }

    if (hurt > 0.005) {
      const radius = Math.hypot(width, height) * 0.57;

      ctx.globalCompositeOperation = 'source-over';

      ctx.fillStyle = radial(
        ctx,
        width * 0.5,
        height * 0.49,
        0,
        width * 0.5,
        height * 0.49,
        radius,
        [
          [0, '#d9323500'],
          [0.49, '#d9323500'],
          [0.76, alphaColor('#da3240', hurt * 0.18)],
          [1, alphaColor('#ff5c32', hurt * 0.47)]
        ]
      );

      ctx.fillRect(0, 0, width, height);
    }

    if (quality >= 2 && heat > 0.017) {
      ctx.globalCompositeOperation = 'lighter';

      const count = quality >= 3 ? 8 : 4;

      for (let i = 0; i < count; i++) {
        const t = wrap(time * 0.18 + i / count, 1);

        const x = width * (
          0.51 + Math.sin(i * 2.1 + t * 4) * 0.38
        );

        const y = height * (0.95 - t * 0.36);

        wash(
          ctx,
          x,
          y,
          width * 0.087,
          height * 0.009,
          '#ff9752',
          heat * Math.sin(t * Math.PI) * 0.037,
          Math.sin(t * TAU) * 0.1
        );
      }
    }

    ctx.restore();
  }

  invalidate() {
    this.cache.invalidate(this._prefix);
    this._lobes.clear();

    this._sparkScratch.length = 0;
    this._debrisScratch.length = 0;
    this._revision++;

    return this;
  }
}