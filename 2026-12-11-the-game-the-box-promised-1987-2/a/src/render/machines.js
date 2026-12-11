import {
  TAU,
  HALF_PI,
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  wrap,
  lerpAngle,
  hash32,
  createRng
} from '../core/math.js';

import {
  ENEMIES,
  RENDER
} from '../data/tuning.js';

import {
  ENEMY_ARCHETYPES
} from '../data/waves.js';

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
  shadedPlate,
  metal,
  rim,
  glow,
  softShadow,
  luminousLine,
  airbrush
} from './materials.js';

// Mechanical illustrations are authored facing right. Walking machines,
// sentries and pods use ground anchors. Pendulums use center anchors.

const PREFIX = 'machines:';

export const MACHINE_FINISHES = Object.freeze({
  ivory: Object.freeze([
    '#29203f',
    '#504269',
    '#84749d',
    '#b8acc3',
    '#e2d9d9',
    '#fff0d5',
    '#fffde9'
  ]),

  brass: Object.freeze([
    '#32182e',
    '#692d26',
    '#a75120',
    '#d88625',
    '#f8b940',
    '#ffdf82',
    '#fff9c7'
  ]),

  bronze: Object.freeze([
    '#25132a',
    '#492134',
    '#763934',
    '#a05a36',
    '#cd8548',
    '#ecb56c',
    '#ffe2a3'
  ]),

  violet: Object.freeze([
    '#0c0b28',
    '#211543',
    '#422267',
    '#694397',
    '#9564c2',
    '#c79ae5',
    '#f5dbff'
  ]),

  steel: Object.freeze([
    '#090d25',
    '#172040',
    '#2c3a5e',
    '#4d6083',
    '#788eac',
    '#b0c7d9',
    '#edf9ff'
  ]),

  teal: Object.freeze([
    '#092039',
    '#103b55',
    '#17647e',
    '#278eaa',
    '#53bbce',
    '#9ce8ec',
    '#e8ffff'
  ]),

  rose: Object.freeze([
    '#331432',
    '#682244',
    '#a63754',
    '#dc5b58',
    '#ff885a',
    '#ffbe81',
    '#fff0c3'
  ]),

  midnight: Object.freeze([
    '#05091d',
    '#10132e',
    '#1a2141',
    '#28365a',
    '#425681',
    '#7188b1',
    '#bdcce3'
  ])
});

const F = MACHINE_FINISHES;

const DESIGNS = Object.freeze({
  brassback: {
    width: 104,
    height: 117,
    centerY: -58.5,
    lensX: 25,
    lensY: -79,
    lensRadius: 13,
    anchor: 'feet'
  },

  iris: {
    width: 91,
    height: 104,
    centerY: -52,
    lensX: 8,
    lensY: -66,
    lensRadius: 15,
    anchor: 'socket'
  },

  pendulum: {
    width: 120,
    height: 78,
    centerY: 0,
    lensX: 7,
    lensY: 1,
    lensRadius: 12,
    anchor: 'center'
  },

  inductionPod: {
    width: 72,
    height: 72,
    centerY: -36,
    lensX: 1,
    lensY: -36,
    lensRadius: 9,
    anchor: 'feet'
  }
});

const ALIASES = Object.freeze({
  walker: 'brassback',
  brassback: 'brassback',
  brassBack: 'brassback',
  iris: 'iris',
  sentry: 'iris',
  turret: 'iris',
  pendulum: 'pendulum',
  drone: 'pendulum',
  flyer: 'pendulum',
  inductionPod: 'inductionPod',
  inductionpod: 'inductionPod',
  induction: 'inductionPod',
  pod: 'inductionPod',
  roller: 'inductionPod',
  rollingPod: 'inductionPod'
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

function colorMix(a, b, amount) {
  const t = saturate(amount);
  const av = parseInt(a.slice(1, 7), 16);
  const bv = parseInt(b.slice(1, 7), 16);

  const r = Math.round(lerp(av >> 16, bv >> 16, t));
  const g = Math.round(lerp((av >> 8) & 255, (bv >> 8) & 255, t));
  const blue = Math.round(lerp(av & 255, bv & 255, t));

  return '#' + ((r << 16) | (g << 8) | blue)
    .toString(16)
    .padStart(6, '0');
}

function pathOf(path) {
  return typeof path === 'string' ? bezierPath(path) : path;
}

function stroke(ctx, path, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(pathOf(path));
}

function line(ctx, x0, y0, x1, y1, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function fill(ctx, path, color, outline, width = 1) {
  paintPath(ctx, pathOf(path), color, outline, width);
}

function wash(ctx, x, y, rx, ry, color, amount, angle = 0) {
  if (rx <= 0 || ry <= 0 || amount <= 0) return;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(rx, ry);
  ctx.globalAlpha *= saturate(amount);

  ctx.fillStyle = radial(ctx, 0, 0, 0, 0, 0, 1, [
    [0, color],
    [0.23, alphaColor(color, 0.81)],
    [0.56, alphaColor(color, 0.34)],
    [0.82, alphaColor(color, 0.075)],
    [1, alphaColor(color, 0)]
  ]);

  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function finishOf(style) {
  if (Array.isArray(style)) return style;

  if (typeof style === 'string') {
    return F[style] ?? F.steel;
  }

  return style?.palette ??
    style?.colors ??
    F[style?.material] ??
    F.steel;
}

function plate(ctx, path, bounds, style = 'ivory', options = {}) {
  const palette = finishOf(style);
  const shape = pathOf(path);
  const warm = palette === F.brass ||
    palette === F.bronze ||
    palette === F.rose;

  shadedPlate(ctx, shape, bounds, palette, {
    lightX: 0.28,
    lightY: 0.2,
    radiusX: 0.89,
    radiusY: 0.98,
    shade: 0.41,
    reflection: 0.31,
    reflectedColor: warm ? '#ffc864' : '#8dcfff',
    bounce: 0.21,
    bounceColor: '#ff762b',
    specular: 0.42,
    specularWidth: 0.31,
    specularHeight: 0.095,
    specularAngle: -0.43,
    specularColor: warm ? '#fff6b3' : '#f5faff',
    outline: '#120e2b',
    outlineWidth: 1.04,
    rimColor: warm ? '#fff4b2' : '#e8f5ff',
    rimWidth: 1.16,
    lowerRimColor: '#ba87d9',
    lowerRimOpacity: 0.38,
    ...options
  });

  return shape;
}

function metalBand(ctx, shape, bounds, style = 'steel', vertical = false) {
  const c = finishOf(style);
  const [x, y, w, h] = bounds;

  fill(
    ctx,
    shape,
    linear(
      ctx,
      x,
      y,
      vertical ? x : x + w,
      vertical ? y + h : y,
      [
        [0, c[0]],
        [0.085, c[2]],
        [0.21, c[5]],
        [0.32, c[6]],
        [0.43, c[4]],
        [0.55, c[2]],
        [0.67, c[1]],
        [0.79, c[3]],
        [0.91, c[4]],
        [1, c[1]]
      ]
    ),
    '#100d29',
    0.81
  );
}

function stud(ctx, x, y, r = 1.5, style = 'steel') {
  const c = finishOf(style);

  fill(
    ctx,
    ellipsePath(x, y, r, r),
    radial(ctx, x - r * 0.37, y - r * 0.42, 0, x, y, r, [
      c[6],
      c[5],
      c[3],
      c[1],
      c[0]
    ]),
    '#0d1029',
    Math.max(0.24, r * 0.27)
  );

  if (r > 1) {
    line(
      ctx,
      x - r * 0.48,
      y + r * 0.23,
      x + r * 0.46,
      y - r * 0.24,
      c[1],
      Math.max(0.31, r * 0.27)
    );
  }
}

function pipe(ctx, shape, width, style = 'steel', highlight = true) {
  const path = pathOf(shape);
  const c = finishOf(style);

  stroke(ctx, path, '#0b0c25', width + 1.5);
  stroke(ctx, path, c[1], width);

  ctx.save();
  ctx.translate(-width * 0.075, -width * 0.11);

  stroke(ctx, path, c[3], width * 0.72);
  stroke(ctx, path, c[4], width * 0.43);

  if (highlight) {
    ctx.translate(-width * 0.025, -width * 0.103);
    stroke(ctx, path, c[6], Math.max(0.37, width * 0.115));
  }

  ctx.restore();
}

function bellows(ctx, x, y, width, height, count, style = 'violet') {
  const c = finishOf(style);
  const left = x - width * 0.5;
  const right = x + width * 0.5;

  const body = roundedPath(
    left,
    y,
    width,
    Math.max(0.1, height),
    Math.min(width * 0.26, height * 0.22)
  );

  fill(
    ctx,
    body,
    linear(ctx, left, y, right, y, [
      c[0],
      c[2],
      c[4],
      c[3],
      c[1],
      c[0]
    ]),
    '#0d0b26',
    0.88
  );

  ctx.save();
  ctx.clip(body);

  const pitch = height / Math.max(1, count);

  for (let i = 0; i < count; i++) {
    const py = y + pitch * (i + 0.49);

    const ridge = new Path2D();
    ridge.moveTo(left - 1, py - pitch * 0.15);
    ridge.quadraticCurveTo(
      x,
      py + pitch * 0.59,
      right + 1,
      py - pitch * 0.15
    );

    stroke(ctx, ridge, c[0], Math.max(0.61, pitch * 0.54));

    ctx.save();
    ctx.translate(0, -pitch * 0.21);

    stroke(
      ctx,
      ridge,
      linear(ctx, left, 0, right, 0, [c[2], c[5], c[3], c[1]]),
      Math.max(0.38, pitch * 0.24)
    );

    ctx.restore();
  }

  ctx.restore();
}

function vent(ctx, x, y, w, h, count, style = 'steel') {
  const c = finishOf(style);

  const opening = roundedPath(x, y, w, h, Math.min(w, h) * 0.17);

  fill(
    ctx,
    opening,
    linear(ctx, x, y, x, y + h, [
      '#100d29',
      c[1],
      '#090b23'
    ]),
    c[4],
    0.73
  );

  ctx.save();
  ctx.clip(opening);

  for (let i = 0; i < count; i++) {
    const py = y + h * (i + 0.5) / count;

    line(ctx, x + 0.6, py, x + w - 0.6, py, c[0], 1.58);
    line(ctx, x + 0.6, py - 0.45, x + w - 0.6, py - 0.45, c[4], 0.65);
  }

  ctx.restore();
}

function physicalScale(ctx) {
  const m = ctx.getTransform?.();

  if (!m) return 2;

  return Math.max(
    0.01,
    Math.hypot(m.a, m.b),
    Math.hypot(m.c, m.d)
  );
}

function cacheScale(ctx, bounds, budget = 530000) {
  const required = physicalScale(ctx) * 1.055;
  const buckets = [1, 1.5, 2, 2.75, 3.75, 5, 6.75, 9, 12, 16];

  let size = buckets[buckets.length - 1];

  for (const bucket of buckets) {
    if (bucket >= required) {
      size = bucket;
      break;
    }
  }

  return Math.max(0.25, Math.min(
    size,
    Math.sqrt(budget / Math.max(1, bounds[2] * bounds[3])),
    (RENDER.maxCacheDimension ?? 4096) /
      Math.max(bounds[2], bounds[3])
  ));
}

function artwork(cache, ctx, prefix, name, bounds, quality, draw, budget) {
  const scale = cacheScale(ctx, bounds, budget);

  const key = [
    prefix,
    name,
    quality >= 2 ? 1 : 0,
    Math.round(scale * 100)
  ].join(':');

  const layer = cache.get(key, () => {
    const surface = createLayer(bounds[2], bounds[3], scale);
    const p = surface.context;

    surface.originX = -bounds[0];
    surface.originY = -bounds[1];

    p.save();
    p.translate(surface.originX, surface.originY);
    p.lineJoin = 'round';
    p.lineCap = 'round';

    draw(p, quality >= 2 ? 3 : 1);

    p.restore();

    return surface;
  });

  ctx.drawImage(
    layer.canvas,
    -layer.originX,
    -layer.originY,
    layer.width,
    layer.height
  );

  return layer;
}

function localLight(ctx, shape, bounds, light = {}) {
  const warmth = saturate(light.warmth ?? 0);
  const flash = saturate(light.flash ?? 0);
  const ambient = clamp(light.ambient ?? 1, 0.2, 1.3);

  if (warmth < 0.015 && flash < 0.005 && ambient > 0.985) return;

  const [x, y, w, h] = bounds;

  ctx.save();
  ctx.clip(pathOf(shape));

  if (ambient < 0.985) {
    ctx.fillStyle = alphaColor('#160e37', (1 - ambient) * 0.76);
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  }

  ctx.globalCompositeOperation = 'screen';

  if (warmth > 0.015) {
    const direction = clamp(light.directionX ?? 0.5, -1, 1);

    wash(
      ctx,
      x + w * (0.5 + direction * 0.47),
      y + h * 0.87,
      w * 0.77,
      h * 0.78,
      light.color ?? '#ff8d35',
      warmth * 0.58,
      -direction * 0.23
    );
  }

  if (flash > 0.005) {
    ctx.fillStyle = alphaColor('#fff3c4', flash * 0.91);
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  }

  ctx.restore();
}

function arc(ctx, x, y, radius, a, b, color, width) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.01, radius), a, b);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function transformSegment(ctx, a, b, length, draw) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.max(0.01, Math.hypot(dx, dy));

  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.rotate(Math.atan2(dy, dx) - HALF_PI);
  ctx.scale(1, d / length);

  draw();

  ctx.restore();
}

// Shared by the Kiln Regent painter. The same metalworking vocabulary
// appears throughout the city's machinery without sharing illustrations.
export const MACHINE_ART = Object.freeze({
  alphaColor,
  colorMix,
  stroke,
  line,
  fill,
  wash,
  plate,
  metalBand,
  stud,
  pipe,
  bellows,
  vent,
  arc,
  artwork,
  localLight,
  physicalScale,
  transformSegment
});

export function drawMechanicalJoint(
  ctx,
  x,
  y,
  radius,
  style = 'brass',
  light = {}
) {
  if (!(radius > 0)) return;

  const c = finishOf(style);
  const r = radius;
  const quality = light.quality ?? 3;

  ctx.save();
  ctx.translate(x, y);

  if (style?.rotation) ctx.rotate(style.rotation);

  const outer = ellipsePath(0, 0, r, r);

  fill(
    ctx,
    outer,
    radial(ctx, -r * 0.34, -r * 0.42, 0, 0, 0, r, [
      [0, c[5]],
      [0.25, c[4]],
      [0.56, c[2]],
      [0.71, c[1]],
      [0.83, c[3]],
      [0.93, c[5]],
      [1, c[1]]
    ]),
    '#0e0d28',
    Math.max(0.52, r * 0.093)
  );

  const inset = ellipsePath(0, 0, r * 0.72, r * 0.72);

  fill(
    ctx,
    inset,
    radial(ctx, -r * 0.19, -r * 0.28, 0, 0, 0, r * 0.75, [
      '#627399',
      '#27365a',
      '#121b3a',
      '#080c24'
    ]),
    c[5],
    Math.max(0.31, r * 0.054)
  );

  const hub = ellipsePath(0, 0, r * 0.47, r * 0.47);

  metalBand(ctx, hub, [-r * 0.47, -r * 0.47, r * 0.94, r * 0.94], c);

  stud(ctx, 0, 0, r * 0.24, 'steel');

  arc(ctx, 0, 0, r * 0.89, -2.86, -1.06, c[6], r * 0.075);

  if (r >= 5.5 && quality >= 1) {
    const count = r > 14 ? 8 : 4;

    for (let i = 0; i < count; i++) {
      const a = i / count * TAU + 0.36;

      stud(
        ctx,
        Math.cos(a) * r * 0.82,
        Math.sin(a) * r * 0.82,
        Math.max(0.42, r * 0.067),
        'steel'
      );
    }
  }

  if ((light.warmth ?? 0) > 0.04) {
    arc(
      ctx,
      0,
      0,
      r * 0.94,
      0.42,
      2.51,
      alphaColor('#ffb158', light.warmth * 0.71),
      r * 0.084
    );
  }

  ctx.restore();
}

export function drawOpticalLens(
  ctx,
  x,
  y,
  radius,
  color = '#ff762b',
  intensity = 1,
  options = {}
) {
  if (!(radius > 0)) return;

  const r = radius;
  const power = clamp(intensity, 0, 2.3);
  const open = clamp(options.open ?? 1, 0.035, 1);
  const quality = options.quality ?? 3;
  const phase = options.phase ?? 0;

  const cool = /^#[0-9a-f]{6}$/i.test(color) &&
    parseInt(color.slice(5, 7), 16) >
    parseInt(color.slice(1, 3), 16);

  const dark = cool ? '#142e68' : '#641332';
  const hot = cool ? '#adfbff' : '#fff39a';

  ctx.save();
  ctx.translate(x, y);

  if (options.rotation) ctx.rotate(options.rotation);

  ctx.scale(options.scaleX ?? 1, options.scaleY ?? 1);

  const housing = ellipsePath(0, 0, r * 1.21, r * 1.21);

  fill(
    ctx,
    housing,
    linear(ctx, -r, -r, r, r, [
      '#262344',
      '#aab5c7',
      '#e3e7db',
      '#55486b',
      '#211934',
      '#705870'
    ]),
    '#0a0c24',
    Math.max(0.6, r * 0.097)
  );

  fill(
    ctx,
    ellipsePath(0, 0, r * 1.065, r * 1.065),
    '#080b23',
    '#292245',
    r * 0.067
  );

  arc(ctx, 0, 0, r * 1.14, -2.86, -0.61, '#fff8cf', r * 0.065);

  const glass = ellipsePath(0, 0, r, r);

  fill(
    ctx,
    glass,
    radial(
      ctx,
      -r * 0.2,
      -r * 0.25,
      0,
      0,
      0,
      r,
      [
        [0, hot],
        [0.18, color],
        [0.49, dark],
        [0.78, '#210e32'],
        [0.93, color],
        [1, '#1a102e']
      ]
    ),
    '#120e2a',
    r * 0.05
  );

  ctx.save();
  ctx.clip(glass);

  ctx.globalAlpha *= saturate(0.16 + power * 0.84);

  const ix = clamp(options.gazeX ?? 0, -1, 1) * r * 0.22;
  const iy = clamp(options.gazeY ?? 0, -1, 1) * r * 0.22;

  ctx.translate(ix, iy);
  ctx.scale(1, open);

  const iris = ellipsePath(0, 0, r * 0.8, r * 0.8);

  fill(
    ctx,
    iris,
    radial(ctx, -r * 0.09, -r * 0.13, 0, 0, 0, r * 0.81, [
      [0, '#fffde9'],
      [0.19, hot],
      [0.43, color],
      [0.71, dark],
      [0.88, color],
      [1, dark]
    ])
  );

  if (quality >= 2 && r >= 7) {
    for (let i = 0; i < 20; i++) {
      const angle = i / 20 * TAU + phase;
      const reach = r * (0.58 + (i % 3) * 0.06);

      line(
        ctx,
        Math.cos(angle) * r * 0.34,
        Math.sin(angle) * r * 0.34,
        Math.cos(angle + 0.11) * reach,
        Math.sin(angle + 0.11) * reach,
        alphaColor(i % 2 === 0 ? hot : dark, 0.47),
        Math.max(0.23, r * 0.035)
      );
    }
  }

  const core = ellipsePath(
    0,
    0,
    r * (options.slit ? 0.17 : 0.41),
    r * (options.slit ? 0.58 : 0.41)
  );

  fill(
    ctx,
    core,
    radial(ctx, -r * 0.07, -r * 0.12, 0, 0, 0, r * 0.57, [
      '#ffffff',
      '#ffffde',
      hot,
      color
    ])
  );

  ctx.restore();

  if (power < 0.85) {
    ctx.save();
    ctx.globalAlpha *= (0.85 - power) * 0.94;
    fill(ctx, glass, '#0e1230');
    ctx.restore();
  }

  if (quality >= 1) {
    const glint = new Path2D();

    glint.moveTo(-r * 0.74, -r * 0.24);

    glint.quadraticCurveTo(
      -r * 0.59,
      -r * 0.86,
      r * 0.1,
      -r * 0.79
    );

    glint.quadraticCurveTo(
      -r * 0.1,
      -r * 0.57,
      -r * 0.74,
      -r * 0.24
    );

    fill(ctx, glint, '#fffde99f');

    fill(
      ctx,
      ellipsePath(-r * 0.38, -r * 0.46, r * 0.12, r * 0.079, -0.41),
      '#ffffff'
    );
  }

  if (power > 0.15) {
    glow(ctx, 0, 0, r * 1.66, color, power * 0.34);

    if (power > 0.94) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      wash(ctx, 0, 0, r * 2.24, r * 0.18, color, (power - 0.87) * 0.54);

      ctx.restore();
    }
  }

  ctx.restore();
}

function machineType(enemy) {
  if (typeof enemy === 'string') {
    return ALIASES[enemy] ??
      ALIASES[enemy.toLowerCase()] ??
      'brassback';
  }

  const candidates = [
    enemy?.enemyType,
    enemy?.archetypeId,
    enemy?.spec?.id,
    enemy?.archetype?.id,
    enemy?.archetype,
    enemy?.kind,
    enemy?.type,
    enemy?.family
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;

    const key = ALIASES[candidate] ?? ALIASES[candidate.toLowerCase()];

    if (key) return key;
  }

  return 'brassback';
}

function specFor(enemy, type) {
  const spec = enemy?.spec ??
    (typeof enemy?.archetype === 'object' ? enemy.archetype : null);

  return spec ??
    ENEMY_ARCHETYPES[type] ??
    ENEMY_ARCHETYPES[type === 'inductionPod' ? 'pod' : type] ??
    ENEMIES[type] ??
    {};
}

function seedFor(enemy) {
  if (Number.isFinite(enemy?.seed)) return enemy.seed >>> 0;

  const text = String(enemy?.id ?? 'machine');
  let seed = 0x381913;

  for (let i = 0; i < text.length; i++) {
    seed = hash32(seed ^ text.charCodeAt(i));
  }

  return seed;
}

function animationState(enemy) {
  const state = enemy?.ai?.state ??
    enemy?.state ??
    enemy?.animation?.state ??
    enemy?.behavior ??
    'active';

  return typeof state === 'string'
    ? state
    : state?.name ?? 'active';
}

function stateProgress(enemy, duration = 1) {
  if (Number.isFinite(enemy?.stateProgress)) {
    return saturate(enemy.stateProgress);
  }

  const length = Math.max(
    0.001,
    enemy?.stateDuration ??
    enemy?.ai?.stateDuration ??
    duration
  );

  const elapsed = enemy?.stateTime ??
    enemy?.ai?.stateTime ??
    enemy?.stateAge;

  if (Number.isFinite(elapsed)) return saturate(elapsed / length);

  const timer = enemy?.stateTimer ?? enemy?.ai?.timer;

  if (Number.isFinite(timer)) return saturate(1 - timer / length);

  return saturate((enemy?.age ?? length) / length);
}

function positionOf(enemy, alpha) {
  const t = enemy?.transform ?? enemy?.position ?? enemy ?? {};
  const x = t.x ?? enemy?.x ?? 0;
  const y = t.y ?? enemy?.y ?? 0;

  return {
    x: lerp(t.prevX ?? t.previousX ?? t.previous?.x ?? enemy?.prevX ?? x, x, alpha),
    y: lerp(t.prevY ?? t.previousY ?? t.previous?.y ?? enemy?.prevY ?? y, y, alpha)
  };
}

function stateAngle(enemy, facing) {
  const local = enemy?.localAimAngle ?? enemy?.animation?.localAimAngle;

  if (Number.isFinite(local)) return clamp(local, -1.4, 1.4);

  const aim = enemy?.aimDirection ?? enemy?.aim?.direction;

  if (Number.isFinite(aim?.x) && Number.isFinite(aim?.y)) {
    return clamp(Math.atan2(aim.y, Math.abs(aim.x)), -1.4, 1.4);
  }

  const angle = enemy?.aimAngle ?? enemy?.ai?.aimAngle ?? 0;

  if (facing < 0 && Math.abs(angle) > HALF_PI) {
    return Math.atan2(Math.sin(angle), -Math.cos(angle));
  }

  return clamp(angle, -1.4, 1.4);
}

function legPose(phase, far, speed, bob) {
  const cycle = wrap(phase / TAU + (far ? 0.5 : 0), 1);

  const plant = 0.59;

  let footX;
  let lift;
  let footAngle;

  if (cycle < plant) {
    const u = cycle / plant;

    footX = lerp(16, -16, u);
    lift = 0;
    footAngle = smoothstep(0.78, 1, u) * 0.13;
  } else {
    const u = (cycle - plant) / (1 - plant);

    footX = lerp(-16, 16, smootherstep(0, 1, u));
    lift = Math.sin(u * Math.PI) * 13.4;
    footAngle = Math.sin(u * TAU) * 0.26;
  }

  const side = far ? 1 : -1;

  const hip = {
    x: side * 13.5,
    y: -52 + bob
  };

  const foot = {
    x: side * 15.3 + footX * speed,
    y: -6 - lift * speed,
    angle: footAngle * speed
  };

  const knee = {
    x: lerp(hip.x, foot.x, 0.51) - 11.8 +
      Math.sin(phase + (far ? Math.PI : 0)) * speed * 3.8,
    y: lerp(hip.y, foot.y, 0.51) - lift * 0.12
  };

  return { hip, knee, foot, far };
}

export function machinePose(enemy = {}, time = 0, alpha = 1) {
  alpha = saturate(alpha);

  const type = machineType(enemy);
  const spec = specFor(enemy, type);
  const design = DESIGNS[type];
  const seed = seedFor(enemy);

  const position = positionOf(enemy, alpha);

  const state = animationState(enemy);
  const anim = enemy.animation ?? enemy.anim ?? {};

  const facingValue = enemy.facing ?? enemy.direction ?? -1;
  const facing = facingValue === 'left' || facingValue < 0 ? -1 : 1;

  const vx = enemy.vx ?? enemy.velocity?.x ?? enemy.transform?.vx ?? 0;
  const vy = enemy.vy ?? enemy.velocity?.y ?? enemy.transform?.vy ?? 0;

  const phaseOffset = (seed & 65535) / 65535 * TAU;
  const age = enemy.age ?? anim.age ?? time;

  const moving = Math.abs(vx);
  const stride = Math.max(1, spec.stride ?? 76);

  const phase = anim.walkPhase ??
    anim.phase ??
    enemy.walkPhase ??
    enemy.stridePhase ??
    ((enemy.distanceTravelled ?? enemy.distanceTraveled ??
      age * Math.max(21, moving)) / stride * TAU + phaseOffset);

  const speed = smoothstep(3, 62, moving);

  const emerging = [
    'spawn',
    'emerge',
    'emerging',
    'rising',
    'activate',
    'opening'
  ].includes(state);

  const retracting = [
    'retreat',
    'retract',
    'retracting',
    'closing'
  ].includes(state);

  const hidden = [
    'hidden',
    'dormant',
    'buried',
    'closed'
  ].includes(state);

  const emergenceProgress = stateProgress(
    enemy,
    spec.emergence ?? 0.54
  );

  const explicitExposure = enemy.exposure ??
    enemy.emergenceProgress ??
    anim.exposure ??
    enemy.hatchProgress;

  const exposure = saturate(
    Number.isFinite(explicitExposure)
      ? explicitExposure
      : hidden
        ? 0
        : emerging
          ? smootherstep(0, 1, emergenceProgress)
          : retracting
            ? 1 - smootherstep(0, 1, emergenceProgress)
            : 1
  );

  const charging = [
    'windup',
    'telegraph',
    'charge',
    'charging',
    'aim',
    'aiming',
    'prepareDive'
  ].includes(state);

  const telegraph = saturate(
    enemy.telegraphProgress ??
    anim.telegraph ??
    (Number.isFinite(enemy.telegraph) ? enemy.telegraph : undefined) ??
    (charging ? stateProgress(enemy, spec.telegraph ?? 0.47) : 0)
  );

  const recoil = saturate(
    anim.recoil ??
    enemy.recoil ??
    (enemy.shotAge !== undefined
      ? 1 - smoothstep(0, 0.15, enemy.shotAge)
      : 0)
  );

  const flashTimer = enemy.hitFlash ??
    enemy.damageFlash ??
    anim.hitFlash ??
    0;

  const flash = saturate(
    flashTimer > 0 && flashTimer <= 0.18
      ? flashTimer / 0.13
      : flashTimer
  );

  const hp = enemy.health ?? enemy.hp;
  const maximum = enemy.maxHealth ?? enemy.maxHp ?? spec.health ?? spec.hp;

  const damage = saturate(
    enemy.damageRatio ??
    (Number.isFinite(hp) && maximum > 0 ? 1 - hp / maximum : 0)
  );

  const stagger = saturate(
    enemy.staggerBlend ??
    (enemy.staggerTimer ?? 0) / Math.max(0.01, spec.stagger ?? 0.15)
  );

  const bob =
    Math.sin(phase * 2 - 0.34) * 2.32 * speed +
    Math.sin(time * 2.57 + phaseOffset) * (1 - speed) * 0.68;

  const height = enemy.visualHeight ??
    spec.visualHeight ??
    spec.height ??
    design.height;

  const width = enemy.visualWidth ??
    spec.visualWidth ??
    spec.width ??
    design.width;

  const sx = finite(enemy.visualScaleX, width / design.width);
  const sy = finite(enemy.visualScaleY, height / design.height);

  const scale = finite(enemy.visualScale, 1);

  const anchor = enemy.anchor ?? spec.anchor ?? design.anchor;

  let anchorY = 0;

  if (anchor === 'center' && design.anchor !== 'center') {
    anchorY = -design.centerY;
  } else if (
    (anchor === 'feet' || anchor === 'ground') &&
    design.anchor === 'center'
  ) {
    anchorY = -design.height * 0.5;
  }

  const aimAngle = stateAngle(enemy, facing);

  const bank = clamp(
    anim.bank ??
    enemy.bank ??
    (type === 'pendulum'
      ? vy * 0.00124 + Math.sin(time * 3.21 + phaseOffset) * 0.052
      : 0),
    -0.79,
    0.79
  );

  const spin = anim.spin ??
    enemy.spin ??
    enemy.rotation ??
    age * (type === 'inductionPod'
      ? (vx * facing) / 32
      : 2.18) + phaseOffset;

  const unfold = saturate(
    anim.unfold ??
    enemy.unfold ??
    enemy.unfoldProgress ??
    (state === 'unfold' || state === 'unfolding'
      ? stateProgress(enemy, 0.38)
      : state === 'open' || charging
        ? 1
        : 0)
  );

  const pulse = 0.5 + 0.5 * Math.sin(
    time * (charging ? 17.8 : 4.21) + phaseOffset
  );

  const lensIntensity = clamp(
    (0.68 + pulse * 0.18 + telegraph * 0.91 + recoil * 0.42) *
      (0.12 + exposure * 0.88),
    0,
    2.1
  );

  return {
    type,
    spec,
    design,
    seed,
    position,
    x: position.x,
    y: position.y,
    time,
    age,
    alpha,
    state,
    facing,
    vx,
    vy,
    phase,
    phaseOffset,
    speed,
    sx: Math.max(0.01, sx * scale),
    sy: Math.max(0.01, sy * scale),
    width: width * scale,
    height: height * scale,
    anchor,
    anchorY,
    exposure,
    emerging,
    retracting,
    hidden,
    charging,
    telegraph,
    recoil,
    flash,
    damage,
    stagger,
    bob,
    aimAngle,
    bank,
    spin,
    unfold,
    pulse,
    lensIntensity,
    lensColor: enemy.lensColor ?? spec.lensColor ??
      (type === 'pendulum' ? '#4eeaff' : '#ff7527'),
    opacity: saturate(enemy.opacity ?? 1),
    nearLeg: legPose(phase, false, speed, bob),
    farLeg: legPose(phase, true, speed, bob),
    groundY: enemy.groundY ?? enemy.supportY ?? position.y,
    wingFlex: Math.sin(time * 5.8 + phaseOffset) * 0.074,
    pendulumAngle: Math.sin(time * 3.46 + phaseOffset) * 0.19 -
      clamp(vx * 0.00085, -0.28, 0.28)
  };
}

export function getMachineBounds(enemy, alpha = 1) {
  const pose = enemy?.design && enemy?.position
    ? enemy
    : machinePose(enemy, enemy?.age ?? 0, alpha);

  const design = pose.design;
  const centerY = pose.y +
    (design.centerY + pose.anchorY) * pose.sy;

  let rx = design.width * pose.sx * 0.57;
  let ry = design.height * pose.sy * 0.55;

  if (pose.type === 'pendulum') {
    const c = Math.abs(Math.cos(pose.bank));
    const s = Math.abs(Math.sin(pose.bank));

    const a = rx * c + ry * s;
    const b = ry * c + rx * s;

    rx = a;
    ry = b;
  }

  const padding = 7 + pose.telegraph * 12;

  rx += padding;
  ry += padding;

  return {
    x: pose.x - rx,
    y: centerY - ry,
    left: pose.x - rx,
    right: pose.x + rx,
    top: centerY - ry,
    bottom: centerY + ry,
    width: rx * 2,
    height: ry * 2,
    centerX: pose.x,
    centerY
  };
}

const PIECE_LAYOUTS = Object.freeze({
  brassback: [
    ['backShell', -21, -92, 33, 25, 'brass'],
    ['brow', 15, -101, 31, 13, 'ivory'],
    ['jaw', 24, -63, 26, 13, 'brass'],
    ['lens', 25, -79, 20, 20, 'rose'],
    ['tank', -32, -71, 12, 27, 'steel'],
    ['gear', -18, -65, 16, 16, 'brass'],
    ['hip', 1, -51, 23, 11, 'violet'],
    ['strut', -15, -33, 11, 25, 'brass'],
    ['strut', 14, -32, 10, 24, 'brass'],
    ['knee', -19, -27, 13, 13, 'steel'],
    ['foot', -18, -7, 22, 10, 'brass'],
    ['foot', 18, -7, 22, 10, 'brass'],
    ['spring', 1, -59, 13, 18, 'violet']
  ],

  iris: [
    ['petal', -24, -77, 22, 31, 'ivory'],
    ['petal', 22, -78, 22, 31, 'ivory'],
    ['petal', 0, -92, 28, 17, 'brass'],
    ['lens', 8, -66, 23, 23, 'rose'],
    ['ring', -3, -65, 28, 28, 'brass'],
    ['strut', 28, -61, 23, 10, 'steel'],
    ['spring', 0, -37, 18, 26, 'violet'],
    ['collar', 0, -22, 34, 9, 'ivory'],
    ['gear', -19, -35, 13, 13, 'brass'],
    ['chip', 16, -15, 11, 8, 'steel']
  ],

  pendulum: [
    ['wing', -35, -5, 43, 20, 'ivory'],
    ['wing', 35, -5, 43, 20, 'ivory'],
    ['fin', -43, -19, 29, 12, 'teal'],
    ['fin', 43, -19, 29, 12, 'teal'],
    ['lens', 7, 1, 18, 18, 'teal'],
    ['ring', 0, 0, 27, 27, 'brass'],
    ['gear', -9, 11, 15, 15, 'violet'],
    ['weight', 0, 29, 16, 17, 'brass'],
    ['strut', 0, 19, 6, 21, 'steel']
  ],

  inductionPod: [
    ['petal', -19, -47, 21, 25, 'ivory'],
    ['petal', 19, -47, 21, 25, 'ivory'],
    ['petal', -17, -21, 21, 23, 'violet'],
    ['petal', 17, -21, 21, 23, 'violet'],
    ['ring', 0, -36, 31, 31, 'brass'],
    ['lens', 0, -36, 16, 16, 'teal'],
    ['gear', 5, -21, 13, 13, 'brass'],
    ['spring', -8, -39, 11, 18, 'steel']
  ]
});

export function getMachinePieces(type, seed = 1) {
  const key = machineType(type);
  const layout = PIECE_LAYOUTS[key];
  const rng = createRng(seed ^ 0x3ab191);

  return layout.map((entry, index) => {
    const [kind, x, y, width, height, material] = entry;
    const mass = Math.max(0.22, width * height / 430);

    return {
      id: `${key}-${kind}-${index}`,
      kind,
      part: kind,
      piece: kind,
      type: 'machinePart',
      machineType: key,
      sourceType: key,
      index,
      x,
      y,
      offsetX: x,
      offsetY: y,
      offset: { x, y },
      width,
      height,
      radius: Math.max(width, height) * 0.47,
      material,
      palette: material,
      color: F[material][4],
      seed: hash32(seed ^ (index + 1) * 0x1491),
      mass,
      rotation: rng.range(-0.4, 0.4),
      angularVelocity: rng.range(-8.8, 8.8),
      impulseX: x * 2.6 + rng.range(-52, 52),
      impulseY: rng.range(-245, -76) / Math.sqrt(mass + 0.25),
      lifetime: rng.range(0.81, 1.8),
      bounce: rng.range(0.18, 0.46),
      glow: kind === 'lens'
    };
  });
}

function machineLight(enemy, pose, frame) {
  const base = frame?.machineLight ?? frame?.light ?? {};
  const lights = frame?.lights ?? frame?.visible?.lights ?? [];

  let warmth = saturate(base.warmth ?? 0.11);
  let directionX = base.directionX ?? 0.48;
  let color = base.color ?? '#ff8c36';
  let strongest = 0;

  const y = pose.y +
    (pose.design.centerY + pose.anchorY) * pose.sy;

  for (const source of lights) {
    if (!source || source.active === false || source.screenSpace) continue;

    const p = source.position ?? source.origin ?? source;

    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;

    const dx = p.x - pose.x;
    const dy = p.y - y;

    const distance = Math.hypot(dx, dy);
    const radius = Math.max(1, source.radius ?? 60);
    const reach = radius * 2.2 + 32;

    if (distance > reach) continue;

    const strength = (1 - smoothstep(0, reach, distance)) *
      (source.intensity ?? 1);

    if (source.warm !== false) warmth += strength * 0.49;

    if (strength > strongest) {
      strongest = strength;
      directionX = dx / Math.max(distance, 1);
      color = source.color ?? color;
    }
  }

  return {
    ...base,
    warmth: saturate(warmth),
    color,
    directionX: directionX * pose.facing,
    ambient: base.ambient ?? 1,
    flash: pose.flash,
    quality: clamp(
      Math.round(frame?.quality?.level ?? frame?.quality ??
        RENDER.defaultQuality ?? 3),
      0,
      3
    )
  };
}

function walkerHull() {
  return bezierPath(
    'M-43 -75 C-47 -91 -40 -108 -26 -114 ' +
    'C-11 -121 8 -116 20 -108 ' +
    'Q35 -105 40 -94 L46 -80 L42 -65 ' +
    'Q35 -54 18 -51 L-8 -50 ' +
    'Q-30 -51 -39 -65 Z'
  );
}

function paintWalkerBody(ctx, quality) {
  pipe(
    ctx,
    'M-32 -68 C-49 -68 -51 -91 -39 -97 ' +
      'Q-28 -103 -23 -97',
    5.2,
    'steel'
  );

  const tank = roundedPath(-45, -91, 13.8, 32, 5.1);

  metalBand(ctx, tank, [-45, -91, 13.8, 32], 'steel');

  for (const y of [-89, -65]) {
    metalBand(
      ctx,
      roundedPath(-46.2, y, 16.1, 5.3, 1.5),
      [-46.2, y, 16.1, 5.3],
      'brass'
    );
  }

  const chassis = bezierPath(
    'M-32 -72 L31 -72 L29 -51 L20 -44 ' +
    'Q0 -39 -25 -47 L-36 -57 Z'
  );

  plate(ctx, chassis, [-36, -72, 68, 34], 'midnight', {
    specular: 0.25
  });

  bellows(ctx, 0, -66, 48, 21, 6);

  const lowerRail = bezierPath(
    'M-28 -56 Q0 -49 29 -56 L26 -48 ' +
    'Q-1 -41 -26 -48 Z'
  );

  metalBand(ctx, lowerRail, [-28, -56, 57, 16], 'bronze');

  const hull = walkerHull();

  plate(ctx, hull, [-45, -118, 92, 69], 'brass', {
    lightX: 0.31,
    lightY: 0.16,
    radiusX: 0.9,
    radiusY: 1.13,
    specular: 0.57,
    specularWidth: 0.3,
    specularAngle: -0.39,
    rimWidth: 1.76,
    wear: quality >= 2 ? 0.47 : 0,
    texture: quality >= 2 ? 0.047 : 0,
    seed: 0x3a171
  });

  ctx.save();
  ctx.clip(hull);

  wash(ctx, -14, -105, 31, 15, '#ffe792', 0.44, -0.36);
  wash(ctx, -1, -57, 51, 14, '#d94e20', 0.43);
  wash(ctx, 37, -89, 14, 35, '#7e2f30', 0.44, -0.23);

  const stripe = bezierPath(
    'M-41 -103 Q-5 -115 19 -104 ' +
    'L23 -98 Q-8 -107 -43 -94 Z'
  );

  fill(
    ctx,
    stripe,
    linear(ctx, -43, -102, 21, -99, [
      '#251c46',
      '#634579',
      '#36264f',
      '#211735'
    ]),
    '#613424',
    0.72
  );

  for (let i = 0; i < 5; i++) {
    const x = -32 + i * 8.5;
    const y = -99.7 - Math.sin(i / 5 * Math.PI) * 3.5;

    line(ctx, x, y, x + 2.5, y - 4.2, '#f0b138', 1.45);
  }

  ctx.restore();

  stroke(
    ctx,
    'M-39 -91 C-33 -111 -14 -117 5 -111',
    '#fff3ac',
    1.16
  );

  stroke(
    ctx,
    'M-38 -88 Q-32 -76 -32 -65 Q-25 -56 -12 -55',
    '#79362c',
    1.11
  );

  stroke(
    ctx,
    'M-36.8 -88 Q-30.9 -76 -30.8 -65 Q-24 -57 -12 -56',
    '#f3ba56',
    0.66
  );

  const sidePlate = bezierPath(
    'M-32 -88 Q-30 -98 -17 -99 L-4 -97 ' +
    'Q3 -87 2 -76 L-4 -60 L-20 -60 ' +
    'Q-31 -69 -32 -88 Z'
  );

  plate(ctx, sidePlate, [-32, -99, 35, 40], 'bronze', {
    specular: 0.38,
    rimWidth: 0.89
  });

  vent(ctx, -27, -92, 21, 13, 4, 'brass');

  drawMechanicalJoint(ctx, -15.4, -69, 9.9, 'brass', { quality });

  const cheek = bezierPath(
    'M-2 -91 L9 -103 Q31 -105 40 -91 ' +
    'L43 -76 Q39 -61 24 -56 ' +
    'L8 -59 Q-2 -66 -4 -80 Z'
  );

  plate(ctx, cheek, [-4, -105, 48, 50], 'ivory', {
    specular: 0.49,
    rimWidth: 1.4
  });

  const recess = bezierPath(
    'M7 -90 Q17 -100 30 -96 L40 -90 ' +
    'Q46 -77 37 -67 Q25 -57 12 -65 ' +
    'Q2 -74 7 -90 Z'
  );

  fill(
    ctx,
    recess,
    radial(ctx, 21, -84, 0, 22, -80, 22, [
      '#7a4851',
      '#352243',
      '#100e29'
    ]),
    '#21112c',
    1.16
  );

  const jaw = bezierPath(
    'M4 -66 Q14 -61 25 -62 Q35 -64 41 -70 ' +
    'L43 -62 L34 -55 L14 -53 L5 -57 Z'
  );

  plate(ctx, jaw, [4, -70, 39, 18], 'brass', {
    specular: 0.35,
    rimWidth: 0.91
  });

  for (let i = 0; i < 5; i++) {
    const x = 11 + i * 5;

    line(ctx, x, -59.9, x + 1.3, -55.4, '#4a2331', 1.53);
    line(ctx, x + 0.7, -60.2, x + 2, -56.4, '#ffe692', 0.57);
  }

  const brow = bezierPath(
    'M-3 -97 Q2 -109 17 -109 ' +
    'Q36 -107 43 -94 L42 -88 ' +
    'Q25 -99 8 -91 L2 -86 L-5 -89 Z'
  );

  plate(ctx, brow, [-5, -110, 49, 25], 'ivory', {
    radiusY: 1.4,
    specular: 0.42,
    outlineWidth: 1.11,
    rimWidth: 1.43
  });

  stroke(
    ctx,
    'M0 -98 Q10 -109 23 -105 Q34 -103 39 -96',
    '#fff9df',
    0.94
  );

  stroke(ctx, 'M2 -92 Q17 -103 39 -92', '#82678e', 0.76);

  const collar = roundedPath(36, -86, 13, 15, 3.1);

  metalBand(ctx, collar, [36, -86, 13, 15], 'steel');

  fill(
    ctx,
    ellipsePath(48.1, -78.6, 2.9, 6.4),
    '#11132c',
    '#b7afbb',
    0.71
  );

  for (const [x, y] of [
    [-34, -82],
    [-23, -107],
    [-11, -108],
    [-5, -94],
    [5, -99],
    [33, -96],
    [8, -61],
    [34, -60]
  ]) {
    stud(ctx, x, y, 1.25, 'steel');
  }

  if (quality >= 2) {
    stroke(ctx, 'M-37 -81 Q-40 -84 -37 -90', '#ffeb9e', 0.69);
    stroke(ctx, 'M-25 -101 L-23 -103 L-18 -104', '#fff1a8', 0.54);

    for (let i = 0; i < 4; i++) {
      line(
        ctx,
        -3.1 + i * 1.7,
        -80 + i * 2.3,
        -2.8 + i * 1.7,
        -77 + i * 2.3,
        '#6c433c',
        0.51
      );
    }
  }
}

function paintWalkerUpper(ctx, far) {
  const shape = bezierPath(
    'M-8 0 Q-12 4 -10 14 L-5 25 ' +
    'Q0 29 6 24 L10 12 Q12 4 7 -1 Z'
  );

  plate(ctx, shape, [-11, -2, 22, 31], far ? 'bronze' : 'brass', {
    specular: 0.38,
    rimWidth: 1.04
  });

  const inset = roundedPath(-5.7, 4, 11.4, 14.9, 3);

  metalBand(ctx, inset, [-5.7, 4, 11.4, 14.9], 'steel');

  bellows(ctx, 0, 6.1, 7.6, 10.6, 4);

  line(ctx, -7.6, 4.3, -5.8, 18.5, '#ffdf77', 0.71);

  stud(ctx, -5.3, 2.5, 1.14);
  stud(ctx, 4.1, 21.1, 1.1);
}

function paintWalkerLower(ctx, far) {
  pipe(ctx, 'M-4 2 L-4 20', 4.2, 'steel');
  pipe(ctx, 'M5 1 L4 20', 4.3, 'brass');

  const shin = bezierPath(
    'M-8 4 L5 4 Q9 4 8 10 L6 21 ' +
    'Q0 26 -7 22 L-10 13 Z'
  );

  plate(ctx, shin, [-10, 4, 19, 22], far ? 'steel' : 'ivory', {
    specular: 0.34,
    rimWidth: 0.9
  });

  vent(ctx, -6, 8.3, 10.5, 8.3, 3);

  metalBand(
    ctx,
    roundedPath(-8, 18.8, 15.8, 4.8, 1.7),
    [-8, 18.8, 15.8, 4.8],
    'brass'
  );
}

function paintWalkerFoot(ctx, far) {
  const foot = bezierPath(
    'M-10 -4 Q-8 -9 -1 -8 L10 -6 ' +
    'L16 -2 L18 3 L14 6 L-11 6 Q-15 3 -10 -4 Z'
  );

  plate(ctx, foot, [-14, -9, 33, 16], far ? 'bronze' : 'brass', {
    specular: 0.37,
    rimWidth: 0.91
  });

  const tread = bezierPath(
    'M-12 1 Q0 4 17 1 L17 5 L13 7 L-10 7 Z'
  );

  fill(
    ctx,
    tread,
    linear(ctx, 0, 1, 0, 7, [
      '#65728b',
      '#24324e',
      '#0d1025'
    ]),
    '#0c0c22',
    0.61
  );

  for (let i = 0; i < 5; i++) {
    const x = -8 + i * 5.3;
    line(ctx, x, 3, x - 0.7, 6.2, '#080d23', 0.83);
  }

  stud(ctx, -4.9, -2.3, 1.7);
}

function paintSentryBase(ctx, quality) {
  const underside = ellipsePath(0, -3.2, 45.5, 8.9);

  fill(
    ctx,
    underside,
    linear(ctx, -44, 0, 44, 0, [
      '#1b1836',
      '#6d6590',
      '#b6a9c0',
      '#4b416d',
      '#18152f'
    ]),
    '#100e29',
    1
  );

  const housing = bezierPath(
    'M-43 -11 Q-40 -20 -29 -20 L29 -20 ' +
    'Q42 -19 44 -10 L44 -5 ' +
    'Q32 1 0 1 Q-31 0 -43 -5 Z'
  );

  plate(ctx, housing, [-44, -20, 89, 22], 'ivory', {
    specular: 0.33,
    rimWidth: 1.2
  });

  const opening = ellipsePath(0, -14.1, 35.6, 6.1);

  fill(
    ctx,
    opening,
    linear(ctx, 0, -20, 0, -8, [
      '#141329',
      '#322346',
      '#696084'
    ]),
    '#211839',
    0.92
  );

  const rail = bezierPath(
    'M-41 -8 Q-1 0 42 -8 L40 -4 Q0 5 -40 -4 Z'
  );

  metalBand(ctx, rail, [-41, -8, 83, 13], 'brass');

  for (let i = 0; i < 7; i++) {
    const x = -33 + i * 11;
    const y = -6.5 + (1 - Math.abs(x) / 33) * 2.7;

    stud(ctx, x, y, 1.04);

    if (quality >= 2 && i < 6) {
      line(ctx, x + 3, y - 1.5, x + 6, y - 1.3, '#482a36', 0.8);
    }
  }
}

function paintSentryHead(ctx, quality) {
  const housing = bezierPath(
    'M-34 4 Q-39 -10 -28 -23 Q-15 -34 4 -32 ' +
    'Q26 -30 33 -16 Q40 0 31 15 ' +
    'Q22 29 4 30 Q-20 31 -31 17 Z'
  );

  plate(ctx, housing, [-37, -33, 75, 65], 'violet', {
    specular: 0.5,
    radiusX: 0.9,
    rimWidth: 1.39
  });

  const rear = bezierPath(
    'M-29 -18 Q-20 -32 -3 -33 ' +
    'L-6 -19 Q-20 -8 -17 14 ' +
    'L-25 21 Q-38 11 -35 -5 Z'
  );

  plate(ctx, rear, [-36, -33, 34, 56], 'ivory', {
    specular: 0.44,
    rimWidth: 1.11
  });

  vent(ctx, -30.5, -12.7, 10.2, 19, 5);

  const goldRing = ellipsePath(7, 0, 26.3, 25.9);

  metalBand(ctx, goldRing, [-19.3, -25.9, 52.6, 51.8], 'brass');

  fill(
    ctx,
    ellipsePath(7, 0, 22.4, 22.4),
    radial(ctx, 1, -7, 0, 7, 0, 23, [
      '#67415e',
      '#2b2146',
      '#110f2c'
    ]),
    '#5b3236',
    1.18
  );

  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU;

    stud(
      ctx,
      7 + Math.cos(a) * 24.2,
      Math.sin(a) * 23.7,
      quality >= 2 ? 1.16 : 0.93
    );
  }

  for (const side of [-1, 1]) {
    const x = side * 27;

    drawMechanicalJoint(ctx, x, 12.8, 6.3, 'brass', { quality });
  }

  const underside = bezierPath(
    'M-25 17 Q0 31 27 17 L23 25 ' +
    'Q3 37 -21 26 Z'
  );

  plate(ctx, underside, [-25, 17, 52, 19], 'ivory', {
    specular: 0.29,
    rimWidth: 0.91
  });

  stroke(ctx, 'M-17 24 Q1 32 21 24', '#92739a', 0.87);
  stroke(ctx, 'M-17 25 Q1 33 21 25', '#fff1d8', 0.59);
}

function paintSentryPetal(ctx, index) {
  const petal = bezierPath(
    'M-4 -13 Q-15 -19 -12 -29 ' +
    'Q-8 -39 3 -37 L10 -33 Q15 -26 12 -21 ' +
    'L5 -14 Q0 -17 -4 -13 Z'
  );

  plate(ctx, petal, [-14, -38, 29, 26], index % 3 === 1 ? 'brass' : 'ivory', {
    specular: 0.47,
    rimWidth: 1.02
  });

  stroke(ctx, 'M-8 -27 Q-5 -34 3 -34 L8 -30', '#fff7de', 0.82);
  stroke(ctx, 'M-9 -23 Q-1 -27 9 -22', '#6c537c', 0.76);

  metalBand(
    ctx,
    roundedPath(-5.4, -27.8, 10.8, 4.4, 1.41),
    [-5.4, -27.8, 10.8, 4.4],
    'bronze'
  );

  stud(ctx, -2.8, -25.6, 0.79);
  stud(ctx, 2.8, -25.6, 0.79);
}

function paintDroneWing(ctx, far, quality) {
  const fin = bezierPath(
    'M8 -5 Q21 -20 38 -24 L57 -31 ' +
    'L54 -19 Q49 -11 37 -6 L21 1 Z'
  );

  plate(ctx, fin, [8, -31, 50, 33], 'teal', {
    specular: 0.52,
    specularAngle: -0.28,
    rimWidth: 1.23
  });

  const wing = bezierPath(
    'M10 -8 Q23 -13 40 -12 L58 -17 ' +
    'Q61 -14 58 -8 Q53 3 42 8 ' +
    'L22 16 L10 12 L4 5 Z'
  );

  plate(ctx, wing, [4, -18, 57, 36], far ? 'steel' : 'ivory', {
    lightX: 0.25,
    specular: 0.45,
    rimWidth: 1.33,
    specularAngle: -0.18
  });

  const leadingEdge = bezierPath(
    'M13 -9 Q30 -15 44 -14 L58 -18 ' +
    'L57 -13 Q37 -7 17 -4 Z'
  );

  metalBand(ctx, leadingEdge, [13, -18, 45, 14], 'brass');

  stroke(ctx, 'M19 -6 Q39 -9 55 -13', '#fff4bf', 0.8);

  const backPanel = bezierPath(
    'M22 2 L49 -7 Q45 2 37 6 L22 12 Z'
  );

  fill(
    ctx,
    backPanel,
    linear(ctx, 22, 3, 49, 3, [
      '#463365',
      '#1c1b40',
      '#153a5c'
    ]),
    '#8b739d',
    0.71
  );

  for (let i = 0; i < 5; i++) {
    const x = 24 + i * 4;

    line(
      ctx,
      x,
      3 - i * 1.06,
      x + 1.7,
      9.2 - i * 1.28,
      i % 2 ? '#68d9eb' : '#b9b3c4',
      0.91
    );
  }

  if (quality >= 2) {
    stroke(ctx, 'M28 -17 Q39 -20 51 -25', '#a4f1ff', 0.83);
    stroke(ctx, 'M30 -15 L34 -14 L46 -18', '#18476b', 0.74);

    for (const [x, y] of [[19, -2], [44, -9], [34, 6], [53, -11]]) {
      stud(ctx, x, y, 0.86);
    }
  }

  const engine = roundedPath(37, 2.3, 15.7, 8.1, 3.2);

  metalBand(ctx, engine, [37, 2.3, 15.7, 8.1], 'steel');

  fill(
    ctx,
    ellipsePath(43.7, 9.5, 5.7, 1.85),
    '#214869',
    '#b5e9fd',
    0.57
  );
}

function paintDroneBody(ctx, quality) {
  const body = bezierPath(
    'M-24 4 Q-29 -9 -18 -21 Q-9 -29 6 -25 ' +
    'Q22 -23 27 -7 L28 4 Q23 19 9 23 ' +
    'L-6 23 Q-20 20 -24 4 Z'
  );

  plate(ctx, body, [-27, -27, 56, 51], 'violet', {
    specular: 0.51,
    rimWidth: 1.46
  });

  const shell = bezierPath(
    'M-25 -2 Q-27 -17 -13 -25 ' +
    'Q-1 -32 14 -24 L24 -15 L21 -9 ' +
    'Q5 -18 -9 -10 L-17 1 Z'
  );

  plate(ctx, shell, [-27, -29, 52, 31], 'ivory', {
    specular: 0.55,
    rimWidth: 1.26
  });

  const ring = ellipsePath(3, 1, 20.7, 20.1);

  metalBand(ctx, ring, [-17.7, -19.1, 41.4, 40.2], 'bronze');

  fill(
    ctx,
    ellipsePath(3, 1, 17.4, 16.7),
    radial(ctx, -3, -4, 0, 3, 1, 18, [
      '#432c58',
      '#211738',
      '#0a0e27'
    ]),
    '#e2be75',
    0.82
  );

  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU + 0.17;

    stud(
      ctx,
      3 + Math.cos(a) * 19,
      1 + Math.sin(a) * 18.4,
      1,
      'brass'
    );
  }

  drawMechanicalJoint(ctx, -19, 1.5, 5.9, 'steel', { quality });

  const cheek = bezierPath(
    'M-17 10 Q-3 22 15 14 L18 20 ' +
    'Q6 30 -8 25 L-19 18 Z'
  );

  plate(ctx, cheek, [-19, 10, 37, 20], 'ivory', {
    specular: 0.31,
    rimWidth: 0.93
  });

  stroke(ctx, 'M-11 18 Q1 24 12 19', '#786492', 0.72);

  if (quality >= 2) {
    stroke(ctx, 'M-21 -13 Q-14 -25 1 -25', '#fffde1', 0.94);
    stroke(ctx, 'M-16 -12 L-11 -17 L-5 -19', '#947b9b', 0.64);
  }
}

function paintPodShell(ctx, index, quality) {
  const shell = bezierPath(
    'M-18 -20 Q-14 -34 0 -35.5 ' +
    'Q15 -35 20 -23 L16 -14 ' +
    'Q1 -19 -15 -13 Z'
  );

  plate(ctx, shell, [-19, -36, 40, 24], index % 2 ? 'violet' : 'ivory', {
    specular: 0.52,
    specularAngle: -0.31,
    rimWidth: 1.33
  });

  const stripe = bezierPath(
    'M-15 -23 Q0 -32 16 -23 L14 -19 ' +
    'Q0 -25 -14 -19 Z'
  );

  metalBand(ctx, stripe, [-15, -32, 31, 14], 'brass');

  stroke(ctx, 'M-12 -28 Q0 -35 13 -27', '#fff5de', 0.77);

  if (quality >= 2) {
    for (let i = 0; i < 3; i++) {
      const x = -5 + i * 5;
      const y = -30.3 + Math.abs(i - 1) * 0.9;

      line(ctx, x, y, x + 0.9, y + 4.1, '#594469', 0.83);
    }
  }

  stud(ctx, -12.4, -20, 1.12);
  stud(ctx, 12.6, -21, 1.12);
}

function drawDebrisGeometry(ctx, part, quality) {
  const kind = part.part ?? part.piece ?? part.kind ?? 'chip';
  const style = part.material ?? part.palette ?? 'steel';

  const w = 24;
  const h = 22;

  if (kind === 'lens') {
    drawOpticalLens(ctx, 0, 0, 8, part.color ?? '#ff782b', 0.64, {
      quality
    });

    return;
  }

  if (kind === 'gear' || kind === 'ring' || kind === 'knee') {
    if (kind === 'gear') {
      for (let i = 0; i < 10; i++) {
        ctx.save();
        ctx.rotate(i / 10 * TAU);

        const tooth = roundedPath(-2.1, -11, 4.2, 5.7, 0.6);

        metalBand(ctx, tooth, [-2.1, -11, 4.2, 5.7], style);

        ctx.restore();
      }
    }

    drawMechanicalJoint(ctx, 0, 0, 9.2, style, { quality });

    return;
  }

  if (kind === 'spring') {
    bellows(ctx, 0, -10, 15, 20, 6, style);

    metalBand(ctx, roundedPath(-9, -11, 18, 4, 1), [-9, -11, 18, 4], 'brass');
    metalBand(ctx, roundedPath(-9, 7, 18, 4, 1), [-9, 7, 18, 4], 'brass');

    return;
  }

  if (kind === 'strut' || kind === 'tank') {
    metalBand(
      ctx,
      roundedPath(-6.8, -10.8, 13.6, 21.6, 3.7),
      [-6.8, -10.8, 13.6, 21.6],
      style
    );

    for (const y of [-8, 5]) {
      metalBand(
        ctx,
        roundedPath(-8.3, y, 16.6, 3.9, 1.6),
        [-8.3, y, 16.6, 3.9],
        'steel'
      );
    }

    return;
  }

  const rng = createRng(part.seed ?? 1);

  const points = [
    [-w * 0.48, -h * 0.22],
    [-w * rng.range(0.21, 0.39), -h * 0.48],
    [w * rng.range(0.09, 0.4), -h * 0.47],
    [w * 0.49, -h * 0.13],
    [w * rng.range(0.21, 0.43), h * 0.39],
    [w * 0.09, h * 0.49],
    [-w * 0.35, h * 0.33]
  ];

  const shard = polygonPath(points);

  plate(ctx, shard, [-12, -11, 24, 22], style, {
    specular: 0.49,
    rimWidth: 1.05
  });

  stroke(ctx, 'M-8 -4 Q-1 -9 7 -6', '#fff4cd', 0.9);
  stroke(ctx, 'M-9 2 L-3 4 L4 2 L9 3', '#35213d', 0.84);

  stud(ctx, -4.1, -1.1, 1.4, 'steel');

  if (['wing', 'fin', 'petal', 'backShell'].includes(kind)) {
    line(ctx, -4, 6, 6, 3, '#fbb853', 1.23);
  }
}

export class MachineRenderer {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;
    this._prefix = PREFIX;
    this._quality = RENDER.defaultQuality ?? 3;
    this._revision = 0;
  }

  _piece(ctx, name, bounds, light, draw, budget = 530000) {
    return artwork(
      this.cache,
      ctx,
      PREFIX,
      name,
      bounds,
      light.quality ?? this._quality,
      draw,
      budget
    );
  }

  drawEnemy(ctx, frame = {}, enemy) {
    if (
      !enemy ||
      enemy.visible === false ||
      enemy.removed ||
      enemy.destroyed ||
      enemy.active === false
    ) return null;

    const time = frame.time ?? frame.state?.time ?? frame.seconds ?? 0;
    const pose = machinePose(enemy, time, frame.alpha ?? 1);
    const light = machineLight(enemy, pose, frame);

    this._quality = light.quality;

    if (
      pose.hidden &&
      pose.exposure <= 0.001 &&
      pose.type !== 'iris'
    ) return pose;

    ctx.save();

    ctx.translate(pose.x, pose.y);
    ctx.scale(pose.facing * pose.sx, pose.sy);
    ctx.translate(0, pose.anchorY);

    ctx.globalAlpha *= pose.opacity;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (pose.stagger > 0) {
      ctx.translate(
        -pose.stagger * 3.4,
        Math.sin(pose.age * 71) * pose.stagger * 1.3
      );

      ctx.rotate(-pose.stagger * 0.061);
    }

    if (pose.type !== 'iris' && pose.exposure < 0.999) {
      if (pose.type === 'pendulum') {
        const emergenceScale = lerp(0.65, 1, pose.exposure);

        ctx.scale(emergenceScale, emergenceScale);
        ctx.globalAlpha *= pose.exposure;
      } else {
        ctx.beginPath();
        ctx.rect(-130, -210, 260, 211);
        ctx.clip();

        ctx.translate(0, (1 - pose.exposure) * pose.design.height);
      }
    }

    switch (pose.type) {
      case 'iris':
        this.drawIris(ctx, enemy, pose, light);
        break;

      case 'pendulum':
        this.drawPendulum(ctx, enemy, pose, light);
        break;

      case 'inductionPod':
        this.drawInductionPod(ctx, enemy, pose, light);
        break;

      default:
        this.drawBrassback(ctx, enemy, pose, light);
        break;
    }

    ctx.restore();

    return pose;
  }

  _walkerLeg(ctx, leg, light) {
    const far = leg.far;

    ctx.save();

    if (far) ctx.globalAlpha *= 0.91;

    const suffix = far ? ':far' : ':near';

    ctx.save();
    ctx.translate(leg.foot.x, leg.foot.y);
    ctx.rotate(leg.foot.angle);

    this._piece(
      ctx,
      'walker-foot' + suffix,
      [-17, -13, 40, 24],
      light,
      p => paintWalkerFoot(p, far)
    );

    ctx.restore();

    transformSegment(ctx, leg.knee, leg.foot, 24, () => {
      this._piece(
        ctx,
        'walker-shin' + suffix,
        [-15, -4, 31, 34],
        light,
        p => paintWalkerLower(p, far)
      );
    });

    transformSegment(ctx, leg.hip, leg.knee, 25, () => {
      this._piece(
        ctx,
        'walker-thigh' + suffix,
        [-15, -6, 31, 39],
        light,
        p => paintWalkerUpper(p, far)
      );
    });

    drawMechanicalJoint(
      ctx,
      leg.knee.x,
      leg.knee.y,
      far ? 7 : 8.2,
      far ? 'bronze' : 'brass',
      light
    );

    drawMechanicalJoint(
      ctx,
      leg.hip.x,
      leg.hip.y,
      8.7,
      'steel',
      light
    );

    ctx.restore();
  }

  drawBrassback(ctx, enemy, pose = machinePose(enemy), light = {}) {
    this._walkerLeg(ctx, pose.farLeg, light);

    ctx.save();

    ctx.translate(-pose.recoil * 3.4, pose.bob);

    const pitch = Math.sin(pose.phase) * pose.speed * 0.038 -
      pose.recoil * 0.052;

    ctx.translate(0, -60);
    ctx.rotate(pitch);
    ctx.translate(0, 60);

    this._piece(
      ctx,
      'brassback-hull',
      [-57, -125, 114, 91],
      light,
      paintWalkerBody
    );

    const hull = walkerHull();

    localLight(ctx, hull, [-46, -118, 94, 71], light);

    if (pose.damage > 0.13) {
      this.drawDamageOverlay(ctx, hull, pose.damage, pose.seed);
    }

    const angle = pose.aimAngle;

    drawOpticalLens(
      ctx,
      25,
      -79,
      12.7,
      pose.lensColor,
      pose.lensIntensity,
      {
        quality: light.quality,
        scaleX: 0.94,
        open: 1 - pose.recoil * 0.46,
        phase: pose.time * 0.61,
        gazeX: 0.58 + Math.cos(angle) * 0.16,
        gazeY: Math.sin(angle) * 0.86
      }
    );

    const signal = 0.38 + pose.pulse * 0.47;

    fill(
      ctx,
      roundedPath(-34.6, -77.6, 3.2, 7.3, 1),
      alphaColor('#ffdb54', signal)
    );

    if (pose.telegraph > 0.02 || pose.recoil > 0.02) {
      const energy = pose.telegraph + pose.recoil * 0.73;

      glow(ctx, 47.9, -78.7, 12.4, '#ff792c', energy * 0.71);

      fill(
        ctx,
        ellipsePath(48.1, -78.6, 1.9, 4.3),
        alphaColor('#fff6a1', energy)
      );

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      wash(ctx, 48, -78.6, 16, 2.1, '#ffad44', energy * 0.57);

      ctx.restore();
    }

    ctx.restore();

    this._walkerLeg(ctx, pose.nearLeg, light);
  }

  drawIris(ctx, enemy, pose = machinePose(enemy), light = {}) {
    const exposure = pose.exposure;
    const opening = smootherstep(0, 0.76, exposure);
    const quality = light.quality ?? 3;

    this._piece(
      ctx,
      'iris-base',
      [-51, -25, 102, 37],
      light,
      paintSentryBase
    );

    ctx.save();

    ctx.beginPath();
    ctx.rect(-65, -150, 130, 139);
    ctx.clip();

    if (exposure > 0.002) {
      const y = lerp(22, -66, exposure) +
        Math.sin(pose.time * 2.83 + pose.phaseOffset) * 0.69 * exposure;

      const neckTop = y + 9;
      const neckBottom = -10;

      if (neckTop < neckBottom) {
        const neckHeight = neckBottom - neckTop;

        bellows(ctx, 0, neckTop, 29, neckHeight, 7, 'violet');

        for (const side of [-1, 1]) {
          const x = side * 17.8;

          const rod = roundedPath(
            x - 2.8,
            neckTop,
            5.6,
            neckHeight + 3,
            1.9
          );

          metalBand(ctx, rod, [x - 2.8, neckTop, 5.6, neckHeight + 3]);

          const collarY = neckTop + neckHeight * 0.53;

          metalBand(
            ctx,
            roundedPath(x - 4.2, collarY, 8.4, 6.1, 1.4),
            [x - 4.2, collarY, 8.4, 6.1],
            'brass'
          );
        }

        const rings = 3;

        for (let i = 0; i < rings; i++) {
          const ry = neckTop + neckHeight * (i + 0.7) / rings;
          const radius = 20 + i * 2.4;

          const shell = roundedPath(-radius, ry - 3.4, radius * 2, 6.8, 2);

          metalBand(
            ctx,
            shell,
            [-radius, ry - 3.4, radius * 2, 6.8],
            i === 1 ? 'brass' : 'steel'
          );
        }
      }

      ctx.save();

      ctx.translate(-pose.recoil * 2.2, y + pose.recoil * 1.7);

      const scan = Math.sin(pose.time * 1.67 + pose.phaseOffset) *
        (1 - pose.telegraph) * 0.13;

      ctx.rotate(pose.aimAngle * 0.19 + scan);

      for (let i = 0; i < 6; i++) {
        const a = i / 6 * TAU + pose.time * 0.11;

        ctx.save();
        ctx.rotate(a);

        const distance = 2.8 + opening * 2.3 +
          pose.telegraph * 2.1;

        ctx.translate(0, -distance);
        ctx.rotate((1 - opening) * 0.39);

        this._piece(
          ctx,
          `iris-petal-${i % 3}`,
          [-19, -43, 39, 36],
          light,
          p => paintSentryPetal(p, i)
        );

        ctx.restore();
      }

      this._piece(
        ctx,
        'iris-head',
        [-44, -39, 88, 81],
        light,
        paintSentryHead
      );

      const hull = ellipsePath(0, 0, 35, 31);

      localLight(ctx, hull, [-35, -31, 70, 62], light);

      if (pose.damage > 0.12) {
        this.drawDamageOverlay(ctx, hull, pose.damage, pose.seed);
      }

      const shutter = clamp(
        opening * (0.86 + pose.telegraph * 0.14) -
          pose.recoil * 0.67,
        0,
        1
      );

      drawOpticalLens(
        ctx,
        7,
        0,
        15.7,
        pose.lensColor,
        pose.lensIntensity,
        {
          quality,
          phase: -pose.time * 0.64,
          open: shutter,
          gazeX: 0.67,
          gazeY: Math.sin(pose.aimAngle) * 0.81
        }
      );

      const glass = ellipsePath(7, 0, 18.2, 18.2);

      ctx.save();
      ctx.clip(glass);

      for (let i = 0; i < 8; i++) {
        ctx.save();

        ctx.translate(7, 0);
        ctx.rotate(i / 8 * TAU + shutter * 0.45);

        const inner = 3 + shutter * 13;

        const blade = polygonPath([
          [-7.7, -22],
          [11.1, -23],
          [14.8, -inner - 3],
          [4.1, -inner],
          [-7.1, -inner - 4.5]
        ]);

        fill(
          ctx,
          blade,
          linear(ctx, -7, -22, 8, -inner, [
            '#423750',
            '#c4becb',
            '#887da1',
            '#342849'
          ]),
          '#1c1835',
          0.62
        );

        ctx.restore();
      }

      ctx.restore();

      if (pose.telegraph > 0.01) {
        const power = pose.telegraph;

        for (let i = 0; i < 3; i++) {
          const a = pose.time * 3.7 + i / 3 * TAU;

          arc(
            ctx,
            7,
            0,
            20.5,
            a,
            a + 0.47,
            alphaColor('#ffdf6b', power),
            1.23
          );
        }

        glow(ctx, 7, 0, 33, '#ff7128', power * 0.47);
      }

      ctx.restore();
    }

    ctx.restore();

    for (const side of [-1, 1]) {
      ctx.save();

      ctx.translate(side * (10.5 + opening * 24.5), -12.5);
      ctx.scale(side, 1);

      const shutter = bezierPath(
        'M-11 -4 L6 -7 Q17 -5 19 -1 ' +
        'L17 4 L-4 5 L-11 2 Z'
      );

      plate(ctx, shutter, [-11, -7, 31, 13], 'ivory', {
        specular: 0.32,
        rimWidth: 0.83,
        outlineWidth: 0.79
      });

      line(ctx, -7, -1.5, 12, -2.6, '#8b7698', 0.75);
      line(ctx, -7, -0.8, 12, -1.9, '#fff5d9', 0.51);

      stud(ctx, 12.5, 0.6, 1.1, 'brass');

      ctx.restore();
    }

    const front = bezierPath(
      'M-42 -9 Q0 -1 42 -9 L42 -4 ' +
      'Q0 5 -42 -4 Z'
    );

    metalBand(ctx, front, [-42, -9, 84, 15], 'brass');

    for (let i = 0; i < 5; i++) {
      const x = -24 + i * 12;
      const s = Math.sin(pose.time * 4 + i * 1.21);

      fill(
        ctx,
        roundedPath(x - 2.2, -5.8, 4.4, 1.6, 0.5),
        alphaColor('#ffd765', 0.45 + s * 0.28)
      );
    }
  }

  drawPendulum(ctx, enemy, pose = machinePose(enemy), light = {}) {
    const quality = light.quality ?? 3;

    ctx.save();
    ctx.rotate(pose.bank);

    for (const side of [-1, 1]) {
      ctx.save();

      ctx.scale(side, 1);
      ctx.rotate(pose.wingFlex * side - pose.telegraph * 0.14);

      this._piece(
        ctx,
        `pendulum-wing-${side}`,
        [-2, -38, 70, 60],
        light,
        (p, q) => paintDroneWing(p, side === -1, q)
      );

      const power = 0.56 + pose.pulse * 0.19 +
        saturate(Math.abs(pose.vy) / 390) * 0.39;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      wash(ctx, 44.1, 10.7, 10.8, 5.3, '#50e7ff', power * 0.7);

      const plume = bezierPath(
        'M37.5 9 Q41 18 46 22 Q49 16 49.3 9 Z'
      );

      fill(
        ctx,
        plume,
        linear(ctx, 0, 9, 0, 22, [
          '#eaffff',
          '#5aeeff9c',
          '#3b8cff00'
        ])
      );

      ctx.restore();

      ctx.restore();
    }

    ctx.save();

    ctx.translate(-1.8, 10.4);
    ctx.rotate(pose.pendulumAngle);

    pipe(ctx, 'M0 0 Q-2 8 0 19', 4.5, 'steel');

    const lowerWeight = bezierPath(
      'M-7 13 Q0 9 7 13 L10 20 ' +
      'Q9 28 1 30 Q-8 29 -10 21 Z'
    );

    plate(ctx, lowerWeight, [-10, 10, 20, 21], 'brass', {
      specular: 0.48,
      rimWidth: 0.96
    });

    drawMechanicalJoint(ctx, 0, 20.8, 5.3, 'violet', light);

    fill(
      ctx,
      ellipsePath(0, 20.8, 2.8, 2.5),
      '#69ecff'
    );

    glow(ctx, 0, 20.8, 9.5, '#4bcfff', 0.42 + pose.pulse * 0.22);

    ctx.restore();

    ctx.translate(-pose.recoil * 2, 0);

    this._piece(
      ctx,
      'pendulum-body',
      [-34, -36, 69, 72],
      light,
      paintDroneBody
    );

    const shell = ellipsePath(0, 0, 26, 25);

    localLight(ctx, shell, [-26, -25, 52, 50], light);

    if (pose.damage > 0.12) {
      this.drawDamageOverlay(ctx, shell, pose.damage, pose.seed);
    }

    for (let i = 0; i < 5; i++) {
      const a = pose.time * 2.47 + i / 5 * TAU;

      arc(
        ctx,
        3,
        1,
        15.1,
        a,
        a + 0.59,
        alphaColor('#71edff', 0.59 + pose.pulse * 0.31),
        1.18
      );
    }

    drawOpticalLens(
      ctx,
      4,
      1,
      11.8,
      pose.telegraph > 0.6 ? '#ff7740' : pose.lensColor,
      pose.lensIntensity,
      {
        quality,
        phase: pose.time * 1.53,
        gazeX: 0.62,
        gazeY: Math.sin(pose.aimAngle),
        slit: true
      }
    );

    if (pose.telegraph > 0.02) {
      const strength = pose.telegraph;

      glow(ctx, 4, 1, 31, '#ff7830', strength * 0.57);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      wash(ctx, 4, 1, 32, 1.76, '#ffbd58', strength * 0.67);

      ctx.restore();
    }

    ctx.restore();
  }

  drawInductionPod(ctx, enemy, pose = machinePose(enemy), light = {}) {
    const quality = light.quality ?? 3;
    const unfold = pose.unfold;

    ctx.save();
    ctx.translate(0, -36 - unfold * 3.2);

    const sphere = ellipsePath(0, 0, 32.8, 32.8);

    plate(ctx, sphere, [-33, -33, 66, 66], 'midnight', {
      specular: 0.38,
      rimWidth: 1.43
    });

    ctx.save();
    ctx.rotate(pose.spin);

    for (let i = 0; i < 4; i++) {
      ctx.save();

      ctx.rotate(i * HALF_PI);
      ctx.translate(0, -unfold * 5.1);
      ctx.rotate(unfold * 0.19);

      this._piece(
        ctx,
        `pod-shell-${i % 2}`,
        [-25, -42, 51, 35],
        light,
        (p, q) => paintPodShell(p, i, q)
      );

      ctx.restore();
    }

    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU + 0.39;

      arc(ctx, 0, 0, 28.7, a, a + 0.23, '#ffda60', 0.93);
    }

    ctx.restore();

    localLight(ctx, sphere, [-33, -33, 66, 66], light);

    if (pose.damage > 0.13) {
      this.drawDamageOverlay(ctx, sphere, pose.damage, pose.seed);
    }

    const ring = ellipsePath(0, 0, 19.7, 19.7);

    metalBand(ctx, ring, [-19.7, -19.7, 39.4, 39.4], 'brass');

    fill(
      ctx,
      ellipsePath(0, 0, 16.5, 16.5),
      radial(ctx, -4, -5, 0, 0, 0, 17, [
        '#674173',
        '#292049',
        '#10102b'
      ]),
      '#20142f',
      0.88
    );

    const electric = pose.telegraph > 0.4
      ? '#ff9539'
      : '#65efff';

    for (let i = 0; i < 6; i++) {
      const a = -pose.time * 2.8 + i / 6 * TAU;

      arc(ctx, 0, 0, 14.5, a, a + 0.61, electric, 1.52);

      if (quality >= 2) {
        arc(ctx, 0, 0, 13.1, a, a + 0.61, '#e4ffff', 0.46);
      }
    }

    drawOpticalLens(ctx, 0, 0, 9.4, electric, pose.lensIntensity, {
      quality,
      phase: pose.time * 0.9,
      gazeX: 0.44,
      gazeY: -0.27
    });

    if (unfold > 0.04 || pose.telegraph > 0.04) {
      const amount = Math.max(unfold, pose.telegraph);

      glow(ctx, 0, 0, 41, electric, amount * 0.49);

      if (quality >= 1) {
        for (let i = 0; i < 4; i++) {
          const a = i * HALF_PI + pose.time * 0.76;
          const radius = 24 + amount * 15;

          const spark = new Path2D();

          for (let j = 0; j <= 5; j++) {
            const t = j / 5;
            const dist = lerp(14, radius, t);

            const angle = a + Math.sin(
              j * 3.19 + pose.time * 28.3
            ) * 0.106;

            const x = dist * Math.cos(angle);
            const y = dist * Math.sin(angle);

            if (j === 0) spark.moveTo(x, y);
            else spark.lineTo(x, y);
          }

          stroke(ctx, spark, alphaColor(electric, amount), 1.43);
          stroke(ctx, spark, alphaColor('#f0ffff', amount), 0.53);
        }
      }
    }

    ctx.restore();
  }

  drawMachineShadow(ctx, frame = {}, enemy) {
    if (
      !enemy ||
      enemy.removed ||
      enemy.destroyed ||
      enemy.visible === false
    ) return;

    const pose = machinePose(
      enemy,
      frame.time ?? frame.state?.time ?? 0,
      frame.alpha ?? 1
    );

    if (pose.exposure <= 0.001 && pose.type !== 'iris') return;

    let ground = enemy.groundY ?? enemy.supportY;

    if (!Number.isFinite(ground)) {
      const terrain = frame.terrain ?? frame.game?.terrain;

      if (pose.type === 'pendulum' && terrain?.groundAt) {
        const result = terrain.groundAt(pose.x, pose.y);

        ground = typeof result === 'number'
          ? result
          : result?.top ?? result?.y;
      }
    }

    if (!Number.isFinite(ground)) {
      ground = pose.type === 'pendulum'
        ? frame.camera?.groundY
        : pose.y;
    }

    if (!Number.isFinite(ground)) return;

    const elevation = Math.max(0, ground - pose.y);
    const strength = 1 / (1 + elevation * 0.0076);

    const width = pose.width * (
      pose.type === 'iris' ? 0.6 :
      pose.type === 'pendulum' ? 0.41 : 0.53
    );

    ctx.save();

    ctx.globalAlpha *= pose.opacity *
      (pose.type === 'iris' ? 1 : pose.exposure);

    softShadow(
      ctx,
      pose.x + 3,
      ground + 1.1,
      width,
      Math.max(3.2, width * 0.15),
      0.53 * strength
    );

    if (pose.type === 'brassback' && elevation < 18) {
      for (const leg of [pose.nearLeg, pose.farLeg]) {
        const x = pose.x + pose.facing * leg.foot.x * pose.sx;
        const contact = 1 - smoothstep(0, 15, -leg.foot.y - 6);

        softShadow(ctx, x, ground + 0.8, 15 * pose.sx, 3.1, contact * 0.64);
      }
    }

    ctx.restore();
  }

  drawMachineReflection(ctx, frame = {}, enemy) {
    if (
      !enemy ||
      enemy.removed ||
      enemy.destroyed ||
      enemy.visible === false
    ) return;

    const quality = frame.quality?.level ?? frame.quality ?? 3;

    if (quality < 1) return;

    const pose = machinePose(
      enemy,
      frame.time ?? frame.state?.time ?? 0,
      frame.alpha ?? 1
    );

    if (pose.exposure < 0.05) return;

    const ground = enemy.groundY ??
      enemy.supportY ??
      (pose.type === 'pendulum' ? frame.camera?.groundY : pose.y);

    if (!Number.isFinite(ground)) return;

    const height = Math.max(0, ground - pose.y);

    if (height > 230) return;

    const opacity = (1 - smoothstep(0, 230, height)) *
      (RENDER.reflectionOpacity ?? 0.27) *
      pose.opacity * pose.exposure;

    const palette = pose.type === 'pendulum'
      ? F.teal
      : pose.type === 'iris'
        ? F.ivory
        : F.brass;

    const w = pose.width * 0.41;
    const h = pose.height * 0.34;

    ctx.save();
    ctx.translate(pose.x, ground + 1.1);
    ctx.globalAlpha *= opacity;

    ctx.beginPath();
    ctx.rect(-w * 1.7, 0, w * 3.4, h * 1.6);
    ctx.clip();

    wash(ctx, 0, 3, w * 1.2, h * 0.83, palette[3], 0.63);
    wash(ctx, 0, h * 0.59, w * 0.8, h * 0.64, palette[4], 0.28);

    const lensX = pose.design.lensX * pose.sx * pose.facing;

    ctx.globalCompositeOperation = 'lighter';

    wash(
      ctx,
      lensX,
      h * 0.31,
      w * 0.47,
      h * 0.61,
      pose.lensColor,
      pose.lensIntensity * 0.57
    );

    if (quality >= 2) {
      for (let i = 0; i < 6; i++) {
        const y = 2.8 + i * h * 0.15;
        const x = Math.sin(i * 2.1 + pose.time * 2.7) * 3;
        const width = w * (0.46 + Math.sin(i * 0.83) * 0.24);

        line(
          ctx,
          x - width,
          y,
          x + width,
          y,
          alphaColor(i % 3 === 0 ? pose.lensColor : palette[5], 0.43),
          0.71
        );
      }
    }

    ctx.restore();
  }

  drawDebrisPart(ctx, part, light = {}) {
    if (!part) return;

    const kind = part.part ?? part.piece ?? part.kind ?? 'chip';
    const material = part.material ?? part.palette ?? 'steel';

    const width = Math.max(1, part.width ?? part.size ?? 15);
    const height = Math.max(1, part.height ?? part.size ?? 14);

    const seed = part.seed ?? 1;

    ctx.save();

    if (part.worldSpace || part.applyTransform) {
      ctx.translate(part.x ?? 0, part.y ?? 0);
      ctx.rotate(part.rotation ?? part.angle ?? 0);
    }

    const tumble = part.tumble ?? part.flip ?? 1;

    ctx.scale(
      width / 24 * Math.max(0.14, Math.abs(tumble)),
      height / 22
    );

    this._piece(
      ctx,
      `debris:${kind}:${material}:${seed & 7}`,
      [-16, -16, 32, 32],
      light,
      (p, quality) => drawDebrisGeometry(p, {
        ...part,
        seed: seed & 7,
        part: kind
      }, quality),
      90000
    );

    if ((light.warmth ?? 0) > 0.13) {
      wash(ctx, 0, 5, 11, 6, light.color ?? '#ff8e35', light.warmth * 0.27);
    }

    ctx.restore();
  }

  drawDamageOverlay(ctx, shape, damage, seed = 1) {
    const amount = saturate(damage);

    if (amount <= 0.04 || !shape) return;

    const path = pathOf(shape.path ?? shape);
    const bounds = shape.bounds ?? [-53, -119, 106, 157];

    const rng = createRng(hash32(seed ^ 0x5bad32));
    const marks = Math.floor(6 + amount * 24);

    ctx.save();
    ctx.clip(path);

    for (let i = 0; i < marks; i++) {
      const x = rng.range(bounds[0], bounds[0] + bounds[2]);
      const y = rng.range(bounds[1], bounds[1] + bounds[3]);

      const size = rng.range(1.6, 6.7);
      const angle = rng.range(-Math.PI, Math.PI);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      wash(ctx, 0, 0, size * 1.4, size, '#25122e', amount * 0.74);

      const gouge = new Path2D();

      gouge.moveTo(-size, 0);
      gouge.lineTo(-size * 0.18, -size * 0.17);
      gouge.lineTo(size * 0.13, size * 0.23);
      gouge.lineTo(size, -size * 0.22);

      stroke(ctx, gouge, alphaColor('#180e26', amount * 0.93), 1.18);

      ctx.translate(0, 0.63);

      stroke(ctx, gouge, alphaColor('#ffe1a1', amount * 0.63), 0.51);

      if (i % 4 === 0 && amount > 0.48) {
        fill(
          ctx,
          ellipsePath(0, 0, size * 0.22, size * 0.13),
          '#ff9a34'
        );
      }

      ctx.restore();
    }

    ctx.restore();
  }

  invalidate() {
    this.cache.invalidate(this._prefix);
    this._revision++;

    return this;
  }
}