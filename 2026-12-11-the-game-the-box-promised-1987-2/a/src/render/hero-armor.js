import {
  TAU,
  clamp,
  saturate,
  lerp
} from '../core/math.js';

import {
  HERO,
  SUIT,
  RENDER
} from '../data/tuning.js';

import {
  SurfaceCache,
  createLayer
} from './surface.js';

import {
  MATERIALS,
  linear,
  radial,
  ellipsePath,
  polygonPath,
  bezierPath,
  roundedPath,
  paintPath,
  shadedPlate,
  enamel,
  metal,
  rim,
  glow,
  softShadow,
  luminousLine,
  airbrush
} from './materials.js';

// Vern's suit is illustrated at a nominal height of 198 local units.
// All limb illustrations point down the positive Y axis. The skeleton
// supplies their joint positions and rotations, independently of the
// resolution at which an illustration is cached.

const PREFIX = 'vern:armor:';

const BLUE = Object.freeze([
  '#080e39',
  '#102266',
  '#123ea4',
  '#1768d8',
  '#269aff',
  '#73d6ff',
  '#e4fbff'
]);

const DEEP_BLUE = Object.freeze([
  '#070d2d',
  '#10194a',
  '#132c77',
  '#194caa',
  '#247bd9',
  '#61b5f0',
  '#b8e6ff'
]);

const GOLD = Object.freeze([
  '#512334',
  '#924121',
  '#d77915',
  '#f6b315',
  '#ffda32',
  '#fff180',
  '#fffbd3'
]);

const DARK_GOLD = Object.freeze([
  '#321932',
  '#6a3025',
  '#a9581a',
  '#d88714',
  '#f1b92b',
  '#ffdc66',
  '#fff1ae'
]);

const FABRIC = Object.freeze([
  '#0a1036',
  '#132357',
  '#193b83',
  '#2455a3',
  '#3778c8',
  '#67a5df',
  '#a4d4ee'
]);

const JOINT = Object.freeze([
  '#080b24',
  '#131b39',
  '#252f51',
  '#3c4b71',
  '#657ba1',
  '#99b6d0',
  '#d9eaf2'
]);

const OVERALL = Object.freeze({
  height: 198,
  torsoWidth: 66,
  shoulderRadius: 19.2,
  upperArmLength: 32,
  forearmLength: 32,
  thighLength: 48,
  shinLength: 49,
  bootLength: 40,
  bootHeight: 28,
  sidearmLength: 31
});

function alphaColor(color, opacity) {
  if (typeof color !== 'string') return color;

  const alpha = Math.round(saturate(opacity) * 255)
    .toString(16)
    .padStart(2, '0');

  if (/^#[\da-f]{6}$/i.test(color)) return color + alpha;
  if (/^#[\da-f]{8}$/i.test(color)) return color.slice(0, 7) + alpha;

  return color;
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

function curve(ctx, description, color, width = 1) {
  stroke(ctx, bezierPath(description), color, width);
}

function wash(ctx, x, y, rx, ry, color, opacity, angle = 0) {
  if (rx <= 0 || ry <= 0 || opacity <= 0) return;

  ctx.save();

  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(rx, ry);
  ctx.globalAlpha *= saturate(opacity);

  ctx.fillStyle = radial(ctx, 0, 0, 0, 0, 0, 1, [
    [0, color],
    [0.23, alphaColor(color, 0.81)],
    [0.59, alphaColor(color, 0.28)],
    [1, alphaColor(color, 0)]
  ]);

  ctx.fillRect(-1, -1, 2, 2);

  ctx.restore();
}

function isFar(side) {
  return side === 'far' ||
    side === 'back' ||
    side === 1 ||
    side?.far === true;
}

function physicalScale(ctx) {
  if (!ctx.getTransform) return 2;

  const m = ctx.getTransform();

  return Math.max(
    0.01,
    Math.hypot(m.a, m.b),
    Math.hypot(m.c, m.d)
  );
}

function artworkScale(ctx, bounds) {
  const scale = physicalScale(ctx);

  // Separate scale buckets keep camera pushes from continually rebuilding
  // the suit, while preserving extra resolution for the title portrait.
  const buckets = [1.5, 2, 2.75, 3.75, 5, 6.75, 9, 12, 16];

  let result = buckets[buckets.length - 1];

  for (const bucket of buckets) {
    if (bucket >= scale * 1.04) {
      result = bucket;
      break;
    }
  }

  const width = bounds[2];
  const height = bounds[3];

  return Math.max(0.5, Math.min(
    result,
    (RENDER.maxCacheDimension ?? 4096) / Math.max(width, height),
    Math.sqrt(850000 / Math.max(1, width * height))
  ));
}

function atJoint(ctx, joint, draw) {
  if (!joint) return;

  ctx.save();

  ctx.translate(joint.x ?? 0, joint.y ?? 0);
  ctx.rotate(joint.rotation ?? joint.angle ?? 0);

  if (joint.scaleX !== undefined || joint.scaleY !== undefined) {
    ctx.scale(joint.scaleX ?? 1, joint.scaleY ?? 1);
  }

  draw();

  ctx.restore();
}

function atSegment(ctx, segment, naturalLength, draw) {
  if (!segment) return;

  const start = segment.start ?? segment.root ?? segment.a;
  const end = segment.end ?? segment.b;

  if (!start || !end) return;

  const dx = end.x - start.x;
  const dy = end.y - start.y;

  const distance = Math.max(0.001, Math.hypot(dx, dy));
  const angle = Math.atan2(dy, dx) - Math.PI * 0.5;

  const stretch = distance / naturalLength;

  ctx.save();

  ctx.translate(start.x, start.y);
  ctx.rotate(angle);

  // A compressed leg gains a little width at the bellows rather than
  // shrinking uniformly in all directions.
  ctx.scale(
    clamp(1 + (1 - stretch) * 0.09, 0.94, 1.08),
    stretch
  );

  draw();

  ctx.restore();
}

function plate(ctx, path, bounds, palette, options = {}) {
  const golden = palette === GOLD || palette === DARK_GOLD;

  return shadedPlate(ctx, path, bounds, palette, {
    lightX: 0.28,
    lightY: 0.21,
    radiusX: 0.91,
    radiusY: 0.94,
    shade: 0.37,
    reflection: golden ? 0.19 : 0.32,
    reflectedColor: golden ? '#ffcd56' : '#41bfff',
    bounce: golden ? 0.23 : 0.17,
    bounceColor: '#ff712e',
    specular: golden ? 0.43 : 0.53,
    specularWidth: 0.25,
    specularHeight: 0.095,
    specularAngle: -0.49,
    specularColor: golden ? '#fffde3' : '#e3fbff',
    outline: golden ? '#5a3035' : '#101539',
    outlineWidth: 1.02,
    rimColor: golden ? '#fff8ae' : '#c8f7ff',
    lowerRimColor: golden ? '#ff9b28' : '#af80e8',
    lowerRimOpacity: 0.45,
    rimWidth: 1.29,
    ...options
  });
}

function rivet(ctx, x, y, radius = 1, gold = false) {
  const outer = ellipsePath(x, y, radius, radius);

  paintPath(
    ctx,
    outer,
    radial(
      ctx,
      x - radius * 0.36,
      y - radius * 0.4,
      0,
      x,
      y,
      radius,
      gold
        ? ['#fffbc3', '#ffdb6d', '#ae6525', '#4d2635']
        : ['#f4ffff', '#a3cfe7', '#505d86', '#151632']
    ),
    '#191332',
    0.33
  );

  if (radius >= 1) {
    line(
      ctx,
      x - radius * 0.44,
      y + radius * 0.14,
      x + radius * 0.44,
      y - radius * 0.14,
      gold ? '#6b3b2d' : '#354261',
      0.32
    );
  }
}

function paintBellows(ctx, x, y, width, height, count, far = false) {
  const colors = far ? DEEP_BLUE : FABRIC;

  const casing = roundedPath(
    x - width * 0.5,
    y,
    width,
    height,
    Math.min(width * 0.32, height * 0.34)
  );

  paintPath(
    ctx,
    casing,
    linear(ctx, x - width * 0.5, y, x + width * 0.5, y, [
      colors[0],
      colors[2],
      colors[4],
      colors[3],
      colors[1],
      colors[0]
    ]),
    '#101333',
    0.83
  );

  ctx.save();
  ctx.clip(casing);

  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;

    const py = y + height * t;
    const radius = width * (0.44 + Math.sin(t * Math.PI) * 0.06);

    const ridge = new Path2D();

    ridge.moveTo(x - radius, py - 0.61);
    ridge.bezierCurveTo(
      x - radius * 0.42,
      py + 1.76,
      x + radius * 0.42,
      py + 1.76,
      x + radius,
      py - 0.61
    );

    stroke(ctx, ridge, '#0b153c', 1.42);

    ctx.save();
    ctx.translate(-0.23, -0.59);

    stroke(
      ctx,
      ridge,
      linear(ctx, x - radius, py, x + radius, py, [
        colors[2],
        colors[5],
        colors[4],
        colors[2]
      ]),
      0.69
    );

    ctx.restore();
  }

  ctx.restore();

  return casing;
}

function paintPressureRing(ctx, x, y, width, height, gold = false) {
  const shape = new Path2D();

  shape.moveTo(x - width * 0.5, y);

  shape.quadraticCurveTo(
    x,
    y + height * 0.56,
    x + width * 0.5,
    y
  );

  shape.lineTo(x + width * 0.49, y + height);

  shape.quadraticCurveTo(
    x,
    y + height * 1.51,
    x - width * 0.49,
    y + height
  );

  shape.closePath();

  const finish = gold
    ? ['#4e2831', '#c77c25', '#ffec9e', '#e7a136', '#784029']
    : ['#17213d', '#87a9c5', '#e3f6f6', '#7896b4', '#1c2246'];

  paintPath(
    ctx,
    shape,
    linear(ctx, x - width * 0.5, y, x + width * 0.5, y, finish),
    '#181637',
    0.68
  );

  const ridge = new Path2D();

  ridge.moveTo(x - width * 0.47, y + 0.2);

  ridge.quadraticCurveTo(
    x,
    y + height * 0.55,
    x + width * 0.47,
    y + 0.2
  );

  stroke(ctx, ridge, gold ? '#fff9bc' : '#ebfbff', 0.58);

  return shape;
}

function paintCable(ctx, path, width, color, highlight) {
  stroke(ctx, path, '#10112f', width + 1);
  stroke(ctx, path, color, width);

  ctx.save();
  ctx.translate(-width * 0.13, -width * 0.19);
  stroke(ctx, path, highlight, width * 0.23);
  ctx.restore();
}

function paintIdentificationSeal(ctx, x, y, scale) {
  ctx.save();

  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(-0.13);

  const housing = roundedPath(-6.2, -5.4, 12.4, 10.8, 2.1);

  paintPath(
    ctx,
    housing,
    linear(ctx, 0, -5.4, 0, 5.4, [
      '#fff4ad',
      '#c08332',
      '#7b462e',
      '#ffdc76'
    ]),
    '#513031',
    0.48
  );

  const inset = roundedPath(-5.1, -4.3, 10.2, 8.6, 1.4);

  paintPath(ctx, inset, '#19366c', '#f0d07a', 0.38);

  const droplet = bezierPath(
    'M0 -3.6 C-1.2 -2.2 -2.6 -0.7 -2.6 0.7 ' +
    'C-2.6 3.7 2.6 3.7 2.6 0.7 C2.6 -0.7 1.1 -2.2 0 -3.6 Z'
  );

  paintPath(
    ctx,
    droplet,
    linear(ctx, -2, -2, 2, 2, [
      '#f8ffff',
      '#96e8fa',
      '#45a5dc'
    ])
  );

  curve(ctx, 'M-1.5 0 Q-1.2 1.6 0.1 1.9', '#ffffff', 0.45);

  for (const side of [-1, 1]) {
    line(ctx, side * 3.3, -1.7, side * 4.4, -1.7, '#ffd36b', 0.51);
    line(ctx, side * 3.6, 0.1, side * 4.4, 0.1, '#ffd36b', 0.51);
  }

  rivet(ctx, -5.3, -4.5, 0.44);
  rivet(ctx, 5.3, 4.5, 0.44);

  ctx.restore();
}

export function armorPalette(light = {}, side = 'near') {
  const far = isFar(side);

  return {
    blue: far ? DEEP_BLUE : BLUE,
    cobalt: far ? DEEP_BLUE : BLUE,
    gold: far ? DARK_GOLD : GOLD,
    yellow: far ? DARK_GOLD : GOLD,
    fabric: FABRIC,
    joint: JOINT,
    chrome: MATERIALS.chrome,
    brass: MATERIALS.brass,
    rubber: MATERIALS.rubber,
    outline: far ? '#0b102e' : '#11153b',
    rim: far ? '#7ab8ee' : '#d6f9ff',
    warmRim: light.color ?? '#ff8d32',
    intensity: clamp((light.intensity ?? 1) * (far ? 0.82 : 1), 0.2, 1.55),
    warmth: saturate(light.warmth ?? light.heat ?? 0),
    flash: saturate(light.flash ?? 0)
  };
}

export function createArmorGeometry() {
  return {
    proportions: { ...OVERALL },

    backpack: bezierPath(
      'M-22 -52 Q-30 -57 -36 -53 L-42 -45 ' +
      'Q-45 -37 -43 -22 L-39 -10 Q-37 -6 -30 -6 ' +
      'L-19 -9 L-15 -41 Z'
    ),

    backpackTank: bezierPath(
      'M-37 -46 Q-42 -43 -42 -34 L-40 -17 ' +
      'Q-39 -12 -34 -12 L-29 -14 L-30 -45 Z'
    ),

    neckRing: bezierPath(
      'M-17 -55 C-15 -63 -6 -65 6 -64 ' +
      'C17 -64 24 -59 24 -54 L20 -48 ' +
      'C9 -44 -12 -46 -17 -51 Z'
    ),

    torsoUnder: bezierPath(
      'M-25 -53 Q-13 -61 3 -60 Q20 -60 28 -50 ' +
      'Q33 -40 30 -26 L26 -8 Q20 2 7 5 ' +
      'L-14 3 Q-25 0 -29 -17 L-32 -39 Z'
    ),

    chest: bezierPath(
      'M-23 -52 C-14 -57 -8 -57 1 -55 ' +
      'C12 -57 21 -54 25 -46 ' +
      'Q30 -38 29 -27 C29 -15 25 -6 20 -3 ' +
      'Q9 2 -4 0 C-16 -1 -24 -8 -26 -18 ' +
      'Q-29 -30 -28 -41 Q-27 -48 -23 -52 Z'
    ),

    upperChest: bezierPath(
      'M-21 -49 Q-12 -55 -2 -52 ' +
      'Q11 -54 21 -48 Q26 -43 26 -35 ' +
      'C14 -31 -3 -31 -19 -35 Q-25 -41 -21 -49 Z'
    ),

    belly: bezierPath(
      'M-24 -30 Q-6 -25 12 -28 Q23 -29 28 -33 ' +
      'C31 -21 28 -11 21 -6 Q10 1 -4 -2 ' +
      'Q-19 -4 -23 -14 Q-26 -22 -24 -30 Z'
    ),

    waist: bezierPath(
      'M-24 -9 Q-5 -3 23 -9 L24 -1 ' +
      'Q24 6 16 9 Q-2 14 -20 7 Q-25 5 -25 0 Z'
    ),

    pelvis: bezierPath(
      'M-20 -2 Q-4 4 18 0 L23 9 ' +
      'Q19 17 10 21 L2 24 L-9 20 ' +
      'Q-19 16 -24 9 Z'
    ),

    shoulder: bezierPath(
      'M-17 5 C-21 -3 -17 -13 -10 -17 ' +
      'C-4 -21 7 -20 13 -14 ' +
      'C20 -8 20 3 16 10 L11 16 ' +
      'Q1 21 -10 16 Q-15 13 -17 5 Z'
    ),

    shoulderInset: bezierPath(
      'M-14 2 C-16 -7 -10 -14 -2 -15 ' +
      'Q8 -17 13 -8 Q17 1 11 9 ' +
      'Q4 16 -5 12 Q-12 10 -14 2 Z'
    ),

    upperArm: bezierPath(
      'M-10 1 Q-12 7 -10 18 L-9 26 ' +
      'Q-7 32 0 33 Q8 32 10 26 L12 10 ' +
      'Q12 2 7 -2 Q-3 -5 -10 1 Z'
    ),

    forearm: bezierPath(
      'M-10 3 Q-13 7 -12 14 L-9 26 ' +
      'Q-7 31 -2 32 L6 31 Q10 26 11 18 ' +
      'L12 8 Q11 2 7 -1 Q-2 -4 -10 3 Z'
    ),

    forearmPanel: bezierPath(
      'M-8 6 Q-5 2 0 3 L5 7 L5 23 ' +
      'Q2 27 -5 25 L-9 15 Z'
    ),

    glove: bezierPath(
      'M-8 -5 Q-5 -10 2 -9 Q8 -9 10 -4 ' +
      'L10 3 Q9 9 4 11 L-2 11 Q-8 9 -10 4 ' +
      'Q-11 -1 -8 -5 Z'
    ),

    thigh: bezierPath(
      'M-13 -3 C-20 1 -19 11 -17 22 ' +
      'L-13 39 Q-11 47 -4 49 L6 48 ' +
      'Q14 45 15 35 L18 13 Q20 3 13 -3 ' +
      'Q1 -8 -13 -3 Z'
    ),

    thighPanel: bezierPath(
      'M-11 1 Q-4 -3 6 -1 Q13 3 13 11 ' +
      'L10 31 Q8 39 1 42 Q-7 42 -10 35 ' +
      'L-14 16 Q-16 7 -11 1 Z'
    ),

    knee: bezierPath(
      'M-14 -8 Q-10 -15 0 -15 Q11 -15 15 -6 ' +
      'Q17 3 12 11 Q8 16 -2 16 ' +
      'Q-13 14 -16 6 Q-18 -1 -14 -8 Z'
    ),

    kneeInset: bezierPath(
      'M-10 -7 Q-5 -12 3 -11 Q11 -9 12 -2 ' +
      'Q14 6 7 10 Q0 14 -7 9 Q-13 5 -12 -1 Z'
    ),

    shin: bezierPath(
      'M-13 0 Q-19 4 -17 15 Q-15 25 -13 38 ' +
      'L-12 47 Q-6 52 5 51 Q12 50 14 45 ' +
      'L15 28 Q19 16 16 7 Q14 1 8 -2 ' +
      'Q-2 -5 -13 0 Z'
    ),

    shinInset: bezierPath(
      'M-8 6 C-12 14 -10 26 -8 36 L-6 43 ' +
      'Q0 47 5 43 L9 14 Q10 7 5 5 ' +
      'Q-2 2 -8 6 Z'
    ),

    boot: bezierPath(
      'M-13 -12 Q-16 -8 -15 1 L-15 9 ' +
      'Q-13 13 -8 14 L21 14 Q27 13 28 8 ' +
      'Q28 3 21 0 L13 -3 L8 -11 ' +
      'Q-2 -16 -13 -12 Z'
    ),

    sole: bezierPath(
      'M-15 7 Q-10 10 0 9 L23 8 L28 6 ' +
      'Q30 12 24 15 L-9 15 Q-16 14 -15 7 Z'
    ),

    toe: bezierPath(
      'M5 2 Q11 -3 18 -1 L24 2 Q29 4 27 8 ' +
      'Q21 11 9 9 L2 8 Z'
    ),

    pistolGrip: bezierPath(
      'M-4 -8 L6 -8 L5 -2 L2 12 Q1 15 -4 14 ' +
      'L-7 12 L-4 1 Z'
    ),

    pistolBody: bezierPath(
      'M-7 -13 L-4 -16 L12 -16 L17 -14 ' +
      'L23 -14 L25 -11 L25 -6 ' +
      'L21 -4 L6 -4 L2 -2 L-5 -3 L-8 -7 Z'
    ),

    pistolShroud: bezierPath(
      'M-6 -14 L-3 -17 L11 -17 L16 -14 ' +
      'L21 -14 L21 -10 L-6 -10 Z'
    ),

    triggerGuard: bezierPath(
      'M2 -5 L12 -5 Q13 3 8 5 L1 4 L1 2 ' +
      'L7 2 Q10 1 10 -3 L3 -3 Z'
    )
  };
}

export function getSuitBounds(pose = {}) {
  const points = [];

  function include(point, radiusX, radiusY = radiusX) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return;
    }

    points.push({
      left: point.x - radiusX,
      right: point.x + radiusX,
      top: point.y - radiusY,
      bottom: point.y + radiusY
    });
  }

  include(pose.torso ?? pose.pelvis, 44, 64);
  include(pose.head, 27, 30);

  for (const limb of [
    pose.nearArm,
    pose.farArm,
    pose.nearLeg,
    pose.farLeg,
    ...(pose.arms ?? []),
    ...(pose.legs ?? [])
  ]) {
    if (!limb) continue;

    include(limb.root, 19);
    include(limb.mid ?? limb.joint, 17);
    include(limb.end, 17);

    if (limb.boot) include(limb.boot, 30, 17);
    if (limb.foot) include(limb.foot, 29, 18);
  }

  include(pose.grip, 28, 21);
  include(pose.muzzle, 4);
  include(pose.freeHand, 12);

  if (!points.length) {
    return {
      x: -78,
      y: -202,
      left: -78,
      top: -202,
      right: 104,
      bottom: 3,
      width: 182,
      height: 205
    };
  }

  const left = Math.min(...points.map(p => p.left));
  const right = Math.max(...points.map(p => p.right));
  const top = Math.min(...points.map(p => p.top));
  const bottom = Math.max(...points.map(p => p.bottom));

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

export class ArmorPainter {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;
    this.geometry = createArmorGeometry();

    this._prefix = PREFIX;
    this._revision = 0;
    this._quality = RENDER.defaultQuality ?? 3;
  }

  _piece(ctx, name, bounds, paint, light = {}, side = 'near') {
    const far = isFar(side);
    const quality = clamp(
      Math.round(light.quality ?? this._quality),
      0,
      3
    );

    const s = artworkScale(ctx, bounds);
    const key = [
      PREFIX,
      name,
      far ? 1 : 0,
      quality >= 2 ? 1 : 0,
      Math.round(s * 100)
    ].join(':');

    const layer = this.cache.get(key, () => {
      const artwork = createLayer(bounds[2], bounds[3], s);

      artwork.originX = -bounds[0];
      artwork.originY = -bounds[1];

      const painter = artwork.context;

      painter.save();
      painter.translate(artwork.originX, artwork.originY);

      paint(
        painter,
        armorPalette({}, side),
        quality
      );

      painter.restore();

      return artwork;
    });

    ctx.drawImage(
      layer.canvas,
      -layer.originX,
      -layer.originY,
      layer.width,
      layer.height
    );
  }

  _light(ctx, path, bounds, light = {}, side = 'near') {
    const warmth = saturate(light.warmth ?? light.heat ?? 0);
    const flash = saturate(light.flash ?? 0);
    const ambient = clamp(light.ambient ?? 1, 0.15, 1.5);
    const intensity = clamp(light.intensity ?? 1, 0.2, 1.6);

    if (
      warmth < 0.012 &&
      flash < 0.005 &&
      ambient >= 0.99 &&
      intensity < 1.035
    ) return;

    const [x, y, w, h] = bounds;
    const far = isFar(side);

    const direction = clamp(
      light.directionX ?? light.x ?? 0.6,
      -1,
      1
    );

    const color = light.color ?? '#ff8d32';

    ctx.save();

    ctx.clip(path);

    if (ambient < 0.99) {
      ctx.fillStyle = alphaColor('#110e36', (1 - ambient) * 0.78);
      ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    }

    if (warmth > 0.012) {
      ctx.globalCompositeOperation = 'screen';

      wash(
        ctx,
        x + w * (0.5 + direction * 0.51),
        y + h * 0.83,
        w * 0.73,
        h * 0.9,
        color,
        warmth * (far ? 0.37 : 0.49),
        -direction * 0.26
      );

      ctx.save();
      ctx.globalAlpha *= warmth * 0.83;

      rim(
        ctx,
        path,
        '#ffd57c',
        1.15,
        {
          x: -direction * 0.95,
          y: -0.78
        }
      );

      ctx.restore();
    }

    if (intensity > 1.035) {
      ctx.globalCompositeOperation = 'screen';

      wash(
        ctx,
        x + w * 0.27,
        y + h * 0.18,
        w * 0.47,
        h * 0.36,
        '#d2f6ff',
        (intensity - 1) * 0.48,
        -0.46
      );
    }

    if (flash > 0.005) {
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = alphaColor('#fff8d6', flash * 0.78);
      ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    }

    ctx.restore();
  }

  drawBackpack(ctx, pose, light = {}) {
    const torso = pose.torso ?? pose.pelvis;
    const g = this.geometry;

    atJoint(ctx, torso, () => {
      this._piece(ctx, 'backpack', [-50, -65, 46, 67], p => {
        const strap = bezierPath(
          'M-36 -51 Q-27 -61 -19 -52 L-14 -34 ' +
          'L-17 -11 Q-22 -5 -30 -10 Z'
        );

        paintPath(p, strap, '#101631', '#607594', 0.9);

        plate(
          p,
          g.backpack,
          [-44, -55, 29, 49],
          DEEP_BLUE,
          {
            specular: 0.31,
            shade: 0.54,
            reflection: 0.23
          }
        );

        metal(
          p,
          g.backpackTank,
          [-42, -46, 13, 35],
          'darkChrome'
        );

        const upperCap = roundedPath(-42.7, -48, 13.1, 6.4, 2.1);

        metal(p, upperCap, [-42.7, -48, 13.1, 6.4], 'brass');

        const lowerCap = roundedPath(-41.5, -17.5, 13, 6, 1.8);

        metal(p, lowerCap, [-41.5, -17.5, 13, 6], 'brass');

        for (let i = 0; i < 5; i++) {
          const y = -39 + i * 4.4;

          curve(
            p,
            `M-41 ${y} Q-36 ${y + 2.1} -30 ${y + 0.2}`,
            '#151537',
            1.63
          );

          curve(
            p,
            `M-41 ${y - 0.58} Q-36 ${y + 1.4} -30 ${y - 0.38}`,
            '#8bb7db',
            0.56
          );
        }

        const hose = bezierPath(
          'M-35 -48 C-35 -59 -23 -62 -17 -55 ' +
          'C-12 -51 -14 -45 -13 -42'
        );

        paintCable(p, hose, 3.3, '#536280', '#edf2d9');

        for (let i = 0; i < 4; i++) {
          const x = -31 + i * 3;

          line(
            p,
            x,
            -58 + Math.abs(i - 1.5) * 0.52,
            x + 0.6,
            -54.8 + Math.abs(i - 1.5) * 0.58,
            '#30375b',
            0.78
          );
        }

        const clip = roundedPath(-31, -31, 8, 13, 1.8);

        metal(p, clip, [-31, -31, 8, 13], 'brass');

        const recess = roundedPath(-29.6, -29, 5.2, 8.7, 1.2);

        paintPath(p, recess, '#172045', '#edd692', 0.41);

        line(p, -28.7, -26.8, -25.3, -26.8, '#94e9ff', 0.72);
        line(p, -28.7, -24.6, -25.3, -24.6, '#94e9ff', 0.72);
      }, light);

      this._light(ctx, g.backpack, [-44, -55, 29, 49], light);
    });
  }

  drawTorso(ctx, pose, light = {}) {
    const torso = pose.torso ?? pose.pelvis;
    const g = this.geometry;

    atJoint(ctx, torso, () => {
      this._piece(ctx, 'torso', [-39, -70, 78, 84], (p, colors, quality) => {
        plate(
          p,
          g.torsoUnder,
          [-32, -60, 65, 66],
          DEEP_BLUE,
          {
            specular: 0.26,
            shade: 0.49,
            rimWidth: 1.43
          }
        );

        const sidePanel = bezierPath(
          'M-29 -42 Q-19 -36 -16 -24 L-13 -1 ' +
          'Q-24 -1 -29 -14 Q-33 -27 -29 -42 Z'
        );

        plate(p, sidePanel, [-32, -42, 19, 41], BLUE, {
          specular: 0.29,
          rimWidth: 0.91
        });

        for (let i = 0; i < 6; i++) {
          const y = -33 + i * 4.7;

          curve(
            p,
            `M-30 ${y} Q-24 ${y + 2.4} -19 ${y + 1}`,
            '#0e2155',
            1.09
          );

          curve(
            p,
            `M-30 ${y - 0.54} Q-24 ${y + 1.6} -19 ${y + 0.4}`,
            '#5eaff4',
            0.45
          );
        }

        plate(
          p,
          g.chest,
          [-28, -57, 58, 58],
          GOLD,
          {
            lightX: 0.27,
            lightY: 0.19,
            radiusX: 0.93,
            radiusY: 1.07,
            specular: 0.42,
            specularWidth: 0.29,
            specularHeight: 0.085,
            shade: 0.32,
            bounce: 0.24,
            rimWidth: 1.7,
            outlineWidth: 1.34,
            wear: quality >= 2 ? 0.35 : 0,
            seed: 0x198724,
            texture: quality >= 2 ? 0.038 : 0
          }
        );

        p.save();
        p.clip(g.chest);

        wash(p, 3, -33, 26, 26, '#ffec54', 0.48, -0.3);
        wash(p, 25, -19, 12, 31, '#b95413', 0.57, -0.04);
        wash(p, -20, -17, 12, 28, '#ffc945', 0.35, -0.23);
        wash(p, 6, -4, 22, 8, '#ff8730', 0.39, 0.06);

        const leftGlint = bezierPath(
          'M-23 -39 Q-20 -50 -9 -52 ' +
          'Q-16 -46 -17 -38 Q-18 -34 -22 -32 Z'
        );

        paintPath(
          p,
          leftGlint,
          linear(p, -22, -47, -15, -35, [
            '#fffad58e',
            '#fff8ab40',
            '#fff3a000'
          ])
        );

        p.restore();

        const upper = g.upperChest;

        p.save();
        p.globalAlpha *= 0.72;

        paintPath(
          p,
          upper,
          linear(p, -19, -51, 17, -32, [
            [0, '#fff2a34f'],
            [0.32, '#fff9bc3b'],
            [0.72, '#ffc32a1e'],
            [1, '#a84c171c']
          ])
        );

        p.restore();

        curve(
          p,
          'M-23 -34 C-10 -29 12 -29 26 -34',
          '#a85a207b',
          0.83
        );

        curve(
          p,
          'M-22 -33.2 C-9 -28.7 12 -28 25 -33.2',
          '#fff3a693',
          0.57
        );

        p.save();
        p.clip(g.belly);

        wash(p, 1.5, -21, 24, 17, '#fff27a', 0.5, -0.31);
        wash(p, 13, -9, 29, 13, '#f7900c', 0.36, -0.16);

        p.restore();

        curve(
          p,
          'M-22 -18 C-20 -9 -10 -4 3 -4 Q16 -4 22 -9',
          '#c3771c',
          0.79
        );

        curve(
          p,
          'M-21 -17 C-18 -10 -9 -5 3 -5 Q15 -5 21 -10',
          '#ffeb72',
          0.62
        );

        const sternum = bezierPath(
          'M-3 -54 Q4 -47 4 -39 L5 -31'
        );

        stroke(p, sternum, '#b76a2380', 0.69);

        p.save();
        p.translate(-0.75, 0);
        stroke(p, sternum, '#fff6ae93', 0.49);
        p.restore();

        const collarShadow = bezierPath(
          'M-19 -53 Q-8 -43 16 -46 Q23 -47 25 -53 ' +
          'L23 -48 Q14 -40 0 -42 Q-16 -43 -19 -53 Z'
        );

        paintPath(p, collarShadow, '#9b53278d');

        plate(
          p,
          g.neckRing,
          [-17, -65, 41, 20],
          DEEP_BLUE,
          {
            specular: 0.36,
            outlineWidth: 1.05,
            rimWidth: 1.06,
            reflection: 0.23
          }
        );

        const neckInner = ellipsePath(3.3, -56.2, 16.8, 6.4, 0.035);

        paintPath(
          p,
          neckInner,
          linear(p, -13, -56, 20, -56, [
            '#172133',
            '#425475',
            '#18233c',
            '#080e2d'
          ]),
          '#4e84bd',
          0.63
        );

        curve(
          p,
          'M-15 -55 Q-10 -49 4 -49 Q17 -49 22 -54',
          '#f6c842',
          2.4
        );

        curve(
          p,
          'M-15 -55.6 Q-9 -50 4 -50 Q17 -50 22 -54.6',
          '#fff6a2',
          0.76
        );

        const clasp = roundedPath(14.1, -49, 6.4, 5.4, 1.11);

        metal(p, clasp, [14.1, -49, 6.4, 5.4], 'brass');

        rivet(p, 17.3, -46.3, 0.79);

        paintIdentificationSeal(p, -9.5, -41.6, 0.86);

        const pocket = bezierPath(
          'M10 -27 L21 -29 L22 -19 Q18 -16 11 -17 Z'
        );

        paintPath(
          p,
          pocket,
          linear(p, 10, -28, 22, -17, [
            '#ffda44',
            '#f4ad1f',
            '#cd711b'
          ]),
          '#a05021',
          0.61
        );

        curve(p, 'M10 -26 Q16 -23 21 -27', '#fff08e', 0.69);
        curve(p, 'M11 -23 Q16 -21 21 -24', '#b56a26', 0.46);

        rivet(p, 16.1, -23.7, 0.75, true);

        for (const point of [
          [-20.7, -31.1],
          [24.4, -32.2],
          [-16.4, -9.1],
          [18.7, -11.2]
        ]) {
          rivet(p, point[0], point[1], 0.71, true);
        }

        if (quality >= 2) {
          curve(
            p,
            'M-19 -44 Q-16 -48 -12 -49',
            '#fffde1',
            0.76
          );

          curve(
            p,
            'M-12 -22 Q-5 -25 3 -24',
            '#fff5a17b',
            0.58
          );

          line(p, -7.2, -11.6, -4.7, -11.2, '#fff2a278', 0.38);
          line(p, 6.5, -28.3, 10.1, -28.7, '#ffef9c7a', 0.37);
        }
      }, light);

      this._light(ctx, g.chest, [-28, -57, 58, 58], light);
    });
  }

  drawWaist(ctx, pose, light = {}) {
    const pelvis = pose.pelvis ?? pose.torso;
    const g = this.geometry;

    atJoint(ctx, pelvis, () => {
      this._piece(ctx, 'waist', [-34, -17, 69, 46], p => {
        plate(
          p,
          g.pelvis,
          [-24, -2, 47, 27],
          DEEP_BLUE,
          {
            specular: 0.27,
            shade: 0.48
          }
        );

        const inset = bezierPath(
          'M-10 6 Q0 10 12 6 L11 14 L3 22 ' +
          'Q-6 19 -10 13 Z'
        );

        plate(p, inset, [-10, 6, 22, 16], GOLD, {
          specular: 0.29,
          rimWidth: 0.8,
          outlineWidth: 0.75
        });

        curve(p, 'M-7 11 Q1 15 9 11', '#b66e24', 0.71);
        curve(p, 'M-6 12 Q1 16 8 12', '#fff296', 0.51);

        paintPath(
          p,
          g.waist,
          linear(p, -25, -2, 24, -2, [
            '#121b43',
            '#214781',
            '#5189b8',
            '#254779',
            '#142c5a',
            '#101637'
          ]),
          '#0e1534',
          1.03
        );

        curve(
          p,
          'M-23 -8 Q-4 -1 22 -8',
          '#92c6df',
          1.14
        );

        curve(
          p,
          'M-23 1 Q-2 10 23 1',
          '#101b3d',
          1.77
        );

        curve(
          p,
          'M-22 1.9 Q-2 10.6 22 1.9',
          '#4b83bf',
          0.62
        );

        for (const side of [-1, 1]) {
          const x = side * 15.7;

          const loop = roundedPath(x - 2.4, -6.8, 4.8, 12, 1.1);

          metal(p, loop, [x - 2.4, -6.8, 4.8, 12], 'brass');

          line(p, x - 1.4, -3.6, x + 1.4, -3.6, '#6e3d2c', 0.58);
          rivet(p, x, 2.9, 0.74);

          const pouch = roundedPath(
            side < 0 ? -28 : 20,
            -5.8,
            8.6,
            12.4,
            2
          );

          plate(
            p,
            pouch,
            [side < 0 ? -28 : 20, -5.8, 8.6, 12.4],
            side < 0 ? DEEP_BLUE : DARK_GOLD,
            {
              rimWidth: 0.72,
              outlineWidth: 0.63,
              specular: 0.26
            }
          );

          const px = side < 0 ? -23.7 : 24.3;

          line(p, px - 3.1, -1.2, px + 3.1, -1.2, '#211737', 0.69);
          rivet(p, px, 0.4, 0.69, true);
        }

        const buckle = roundedPath(-7, -5.8, 16, 12.1, 2.5);

        metal(p, buckle, [-7, -5.8, 16, 12.1], 'brass');

        const interior = roundedPath(-4.7, -3.7, 11.4, 7.7, 1.4);

        paintPath(
          p,
          interior,
          linear(p, -4.7, -3.7, 6.7, 4, [
            '#142047',
            '#365d83',
            '#122349'
          ]),
          '#fbe29a',
          0.54
        );

        for (let i = 0; i < 3; i++) {
          const x = -2.6 + i * 3.1;

          paintPath(
            p,
            roundedPath(x, -1.7, 1.74, 3.4, 0.46),
            i === 2 ? '#ff9833' : '#b0f5ff'
          );
        }
      }, light);

      this._light(ctx, g.waist, [-25, -9, 50, 21], light);
    });
  }

  drawShoulder(ctx, joint, side = 'near', light = {}) {
    const g = this.geometry;
    const far = isFar(side);

    atJoint(ctx, joint, () => {
      this._piece(ctx, 'shoulder', [-25, -25, 51, 51], (p, colors, quality) => {
        const under = ellipsePath(0.3, 2.8, 18.8, 17.8, -0.14);

        plate(p, under, [-18.5, -15, 37.6, 35.6], DEEP_BLUE, {
          shade: 0.59,
          specular: 0.18,
          rimWidth: 1.05
        });

        plate(
          p,
          g.shoulder,
          [-19, -20, 39, 40],
          colors.blue,
          {
            lightX: 0.25,
            lightY: 0.2,
            radiusX: 0.93,
            radiusY: 0.99,
            reflection: 0.43,
            specular: 0.62,
            specularWidth: 0.31,
            specularHeight: 0.086,
            specularAngle: -0.62,
            rimWidth: 1.78,
            outlineWidth: 1.17,
            wear: quality >= 2 ? 0.29 : 0,
            seed: far ? 0x32f1 : 0xaa91
          }
        );

        p.save();
        p.clip(g.shoulder);

        wash(p, -6, -10, 15, 10, '#38a3ff', 0.37, -0.46);
        wash(p, 14, 1, 6, 17, '#78dbff', 0.34, -0.13);
        wash(p, -4, 16, 15, 7, '#ff642d', 0.18, 0.12);

        p.restore();

        curve(
          p,
          'M-15 -3 C-13 -13 -3 -18 6 -14 ' +
          'Q15 -11 16 -2',
          '#7ed8ff',
          1.53
        );

        curve(
          p,
          'M-15 -2 C-12 -12 -3 -16 6 -13 Q14 -10 15 -1',
          '#1c5eb8',
          0.81
        );

        curve(
          p,
          'M-14 -4 C-12 -11 -6 -15 0 -15',
          '#e2fbff',
          0.79
        );

        const lowerTrim = bezierPath(
          'M-17 5 C-13 12 -4 16 5 15 ' +
          'Q14 14 17 7 L16 12 Q8 21 -3 19 ' +
          'Q-14 18 -17 9 Z'
        );

        paintPath(
          p,
          lowerTrim,
          linear(p, -17, 6, 17, 17, [
            '#763921',
            '#ffbc27',
            '#fff19b',
            '#cf7a1d',
            '#69402e'
          ]),
          '#1b1b3d',
          0.74
        );

        curve(
          p,
          'M-14 9 Q0 20 14 11',
          '#fff5b5',
          0.76
        );

        if (!far) {
          const disk = ellipsePath(-4.6, 1.1, 7.6, 8.3, 0.19);

          paintPath(
            p,
            disk,
            radial(p, -7.1, -2.4, 0, -4.6, 1.1, 8.7, [
              '#69bdff',
              '#2377d5',
              '#153c93',
              '#102052'
            ]),
            '#0b2059',
            0.77
          );

          rim(p, disk, '#bceeff', 0.9, { x: 0.51, y: 0.6 });

          const core = ellipsePath(-4.8, 1.2, 3.5, 4.1, 0.14);

          metal(p, core, [-8.3, -2.9, 7, 8.2], 'brass');

          const inset = ellipsePath(-4.8, 1.2, 1.95, 2.5);

          paintPath(p, inset, '#143769', '#ffde72', 0.45);

          line(p, -5.5, -0.1, -4.1, 2.4, '#80dfff', 0.66);

          for (let i = 0; i < 4; i++) {
            const a = i / 4 * TAU + 0.3;

            rivet(
              p,
              -4.6 + Math.cos(a) * 5.7,
              1.1 + Math.sin(a) * 6.15,
              0.62
            );
          }
        } else {
          curve(p, 'M-9 -5 Q4 -9 12 -3', '#7ac6ef8a', 0.73);
          curve(p, 'M-10 1 Q3 -2 13 2', '#101e5a', 0.64);
        }

        if (quality >= 2) {
          curve(
            p,
            'M-13 -8 Q-10 -14 -4 -15.2',
            '#f3ffff',
            0.62
          );

          line(p, 6.7, -11.7, 9.4, -9.5, '#d5faff95', 0.48);
          line(p, 10.2, -8.6, 11.5, -7.1, '#b4e6ff78', 0.37);
        }
      }, light, side);

      this._light(ctx, g.shoulder, [-19, -20, 39, 40], light, side);
    });
  }

  drawUpperArm(ctx, segment, side = 'near', light = {}) {
    const g = this.geometry;

    atSegment(ctx, segment, OVERALL.upperArmLength, () => {
      this._piece(ctx, 'upper-arm', [-16, -7, 33, 46], (p, colors) => {
        plate(
          p,
          g.upperArm,
          [-12, -4, 25, 38],
          isFar(side) ? DEEP_BLUE : FABRIC,
          {
            specular: 0.23,
            rimWidth: 0.87,
            shade: 0.41
          }
        );

        paintBellows(p, 0.1, 9, 21.7, 19.8, 5, isFar(side));

        const cap = bezierPath(
          'M-11 2 Q-4 -4 7 -1 Q13 2 11 10 ' +
          'Q1 15 -11 10 Z'
        );

        plate(p, cap, [-11, -3, 23, 17], colors.blue, {
          specular: 0.34,
          rimWidth: 0.93
        });

        paintPressureRing(p, 0, 9.1, 22.1, 2.4, true);

        const elbow = ellipsePath(0, 29.1, 10.4, 8.5);

        plate(p, elbow, [-10.4, 20.6, 20.8, 17], colors.blue, {
          specular: 0.39,
          shade: 0.51,
          rimWidth: 1
        });

        curve(p, 'M-9 28 Q0 34 9 28', '#172a63', 0.84);
        curve(p, 'M-8 29 Q0 34 8 29', '#609bde', 0.53);
      }, light, side);

      this._light(ctx, g.upperArm, [-12, -4, 25, 38], light, side);
    });
  }

  drawForearm(ctx, segment, side = 'near', light = {}) {
    const g = this.geometry;

    atSegment(ctx, segment, OVERALL.forearmLength, () => {
      this._piece(ctx, 'forearm', [-17, -8, 35, 47], (p, colors, quality) => {
        const socket = ellipsePath(0, 1.5, 10.1, 8.9);

        plate(p, socket, [-10.1, -7.4, 20.2, 17.8], JOINT, {
          specular: 0.29,
          rimWidth: 0.79
        });

        paintBellows(p, -0.2, -1.2, 20.7, 12.1, 3, isFar(side));

        plate(
          p,
          g.forearm,
          [-13, -3, 26, 36],
          colors.blue,
          {
            specular: 0.46,
            specularWidth: 0.27,
            specularHeight: 0.079,
            reflection: 0.34,
            rimWidth: 1.33
          }
        );

        paintPath(
          p,
          g.forearmPanel,
          linear(p, -9, 8, 6, 21, [
            '#153e9677',
            '#58b5f537',
            '#15458c34'
          ]),
          '#112e7499',
          0.68
        );

        curve(
          p,
          'M-8 8 Q-4 4 0 5 L3 8 L3 21',
          '#77c7f6',
          0.65
        );

        for (let i = 0; i < 3; i++) {
          const y = 9.5 + i * 3.2;

          curve(
            p,
            `M-8 ${y} Q-3 ${y + 1.9} 3.1 ${y + 0.3}`,
            '#11306b',
            1.11
          );

          curve(
            p,
            `M-8 ${y - 0.52} Q-3 ${y + 1.2} 3.1 ${y - 0.2}`,
            '#87d8ff',
            0.48
          );
        }

        const brace = roundedPath(-10, 21.5, 20.5, 7.9, 2.1);

        plate(p, brace, [-10, 21.5, 20.5, 7.9], colors.gold, {
          specular: 0.31,
          rimWidth: 0.87,
          outlineWidth: 0.73
        });

        paintPressureRing(p, 0.1, 27.5, 19.7, 2.47, false);

        if (!isFar(side)) {
          const watch = roundedPath(-7.7, 19.7, 10, 7.3, 1.45);

          metal(p, watch, [-7.7, 19.7, 10, 7.3], 'chrome');

          const glass = roundedPath(-6.4, 20.8, 7.4, 5.1, 0.8);

          paintPath(
            p,
            glass,
            linear(p, -6.4, 20.8, 1, 25.9, [
              '#0f1d47',
              '#237fb6',
              '#162753'
            ]),
            '#102855',
            0.46
          );

          for (let i = 0; i < 3; i++) {
            const x = -5.5 + i * 2;

            line(p, x, 24.6, x, 22.1 + (i % 2) * 0.58, '#a9fbff', 0.73);
          }

          if (quality >= 2) {
            line(p, -5.6, 21.6, -2.3, 21.6, '#ffffffac', 0.38);
          }
        }

        rivet(p, 7.4, 24.9, 0.84);

        curve(
          p,
          'M7 6 Q10 14 7.1 19',
          '#b8e9ff98',
          0.68
        );
      }, light, side);

      this._light(ctx, g.forearm, [-13, -3, 26, 36], light, side);
    });
  }

  drawGauntlet(ctx, joint, grip = false, light = {}) {
    if (!joint) return;

    const holding = Boolean(
      grip === true ||
      grip === 'pistol' ||
      grip?.holding ||
      grip?.pistol
    );

    const side = joint.side ?? (holding ? 'far' : 'near');
    const g = this.geometry;

    atJoint(ctx, joint, () => {
      this._piece(
        ctx,
        holding ? 'pistol-glove' : 'free-glove',
        [-16, -16, 34, 33],
        (p, colors) => {
          plate(
            p,
            g.glove,
            [-11, -10, 22, 22],
            colors.blue,
            {
              shade: 0.4,
              specular: 0.32,
              rimWidth: 0.96,
              outlineWidth: 0.91
            }
          );

          const palm = bezierPath(
            'M-7 -5 Q0 -9 7 -4 L6 6 Q1 10 -5 6 ' +
            'Q-9 2 -7 -5 Z'
          );

          paintPath(
            p,
            palm,
            linear(p, -7, -5, 7, 6, [
              '#3a86cb',
              '#215aab',
              '#153572'
            ]),
            '#142959',
            0.56
          );

          if (holding) {
            const thumb = bezierPath(
              'M-8 -5 Q-7 -10 -3 -10 L3 -8 L6 -4 ' +
              'Q6 -1 3 0 L-1 -3 Q-5 -1 -8 -5 Z'
            );

            plate(p, thumb, [-8, -10, 14, 11], colors.blue, {
              specular: 0.38,
              rimWidth: 0.77,
              outlineWidth: 0.65
            });

            const index = bezierPath(
              'M-1 -4 Q3 -7 8 -6 L12 -5 ' +
              'Q14 -3 11 -1 L6 -1 L2 1 Q-2 0 -1 -4 Z'
            );

            plate(p, index, [-1, -7, 14, 8], colors.blue, {
              specular: 0.41,
              rimWidth: 0.73,
              outlineWidth: 0.56
            });

            for (let i = 0; i < 3; i++) {
              const y = 0.1 + i * 3.1;
              const x = -1.8 - i * 0.61;

              const finger = roundedPath(x, y, 10.1 - i * 0.9, 4.2, 1.8);

              plate(
                p,
                finger,
                [x, y, 10.1 - i * 0.9, 4.2],
                colors.blue,
                {
                  specular: 0.29,
                  rimWidth: 0.54,
                  outlineWidth: 0.47,
                  lowerRim: false
                }
              );

              line(
                p,
                x + 5.5,
                y + 0.9,
                x + 5.1,
                y + 3.2,
                '#102b63',
                0.52
              );
            }
          } else {
            for (let i = 0; i < 4; i++) {
              const x = -6.7 + i * 4;
              const y = 0.3 + Math.abs(i - 1.5) * 1.3;

              const finger = roundedPath(x, y, 5.2, 8.5 - i * 0.4, 2.2);

              plate(
                p,
                finger,
                [x, y, 5.2, 8.5 - i * 0.4],
                colors.blue,
                {
                  specular: 0.34,
                  rimWidth: 0.61,
                  outlineWidth: 0.52
                }
              );

              curve(
                p,
                `M${x + 0.5} ${y + 3.2} ` +
                `Q${x + 2.5} ${y + 4.5} ${x + 4.6} ${y + 3.1}`,
                '#163169',
                0.55
              );
            }

            const thumb = bezierPath(
              'M-7 -6 Q-11 -5 -11 -1 Q-11 4 -6 6 ' +
              'L0 4 Q3 2 1 -1 Q-2 -3 -4 -3 Z'
            );

            plate(p, thumb, [-11, -6, 13, 12], colors.blue, {
              specular: 0.42,
              rimWidth: 0.75,
              outlineWidth: 0.68
            });
          }

          const knuckle = bezierPath(
            'M-6 -6 Q-1 -10 5 -6 L7 -3 ' +
            'Q0 0 -6 -2 Z'
          );

          paintPath(
            p,
            knuckle,
            linear(p, -5, -7, 6, -2, [
              '#8edbff',
              '#398dd7',
              '#2460aa'
            ]),
            '#183f7b',
            0.46
          );

          for (let i = 0; i < 3; i++) {
            const x = -3.9 + i * 3.1;

            line(p, x, -6.2, x + 0.3, -3.2, '#b6e8ff', 0.55);
          }
        },
        light,
        side
      );

      this._light(ctx, g.glove, [-11, -10, 22, 22], light, side);
    });
  }

  drawThigh(ctx, segment, side = 'near', light = {}) {
    const g = this.geometry;

    atSegment(ctx, segment, OVERALL.thighLength, () => {
      this._piece(ctx, 'thigh', [-24, -12, 49, 66], (p, colors, quality) => {
        const socket = ellipsePath(0, 2, 17.1, 13.3);

        plate(p, socket, [-17.1, -11.3, 34.2, 26.6], DEEP_BLUE, {
          specular: 0.23,
          shade: 0.53,
          rimWidth: 1.1
        });

        plate(
          p,
          g.thigh,
          [-19, -6, 39, 56],
          colors.gold,
          {
            lightX: 0.28,
            lightY: 0.27,
            radiusX: 0.88,
            radiusY: 0.92,
            shade: 0.38,
            reflection: 0.27,
            specular: 0.51,
            specularWidth: 0.32,
            specularHeight: 0.085,
            specularAngle: -0.68,
            rimWidth: 1.48,
            wear: quality >= 2 ? 0.22 : 0,
            seed: isFar(side) ? 541 : 578
          }
        );

        p.save();
        p.clip(g.thigh);

        wash(p, -7, 17, 11, 25, '#fff693', 0.39, 0.11);
        wash(p, 15, 22, 8, 33, '#a74c22', 0.37, 0.13);

        const sideStripe = bezierPath(
          'M10 -3 Q18 2 17 15 L14 36 Q13 42 8 45 ' +
          'L6 40 Q11 30 10 19 L9 4 Z'
        );

        paintPath(
          p,
          sideStripe,
          linear(p, 8, 2, 16, 37, [
            '#265ca4',
            '#184990',
            '#152e68',
            '#233d7c'
          ]),
          '#7a432d',
          0.67
        );

        curve(p, 'M11 4 Q14 11 11 28', '#90d8f6', 0.64);
        curve(p, 'M9 29 Q8 37 6 40', '#729bcb', 0.59);

        p.restore();

        stroke(p, g.thighPanel, '#b9662085', 0.67);

        curve(
          p,
          'M-11 4 Q-17 13 -11 28 Q-9 36 -5 37',
          '#fff49d',
          0.81
        );

        curve(
          p,
          'M-12 34 Q-3 42 11 35',
          '#b35921',
          0.83
        );

        curve(
          p,
          'M-11 35 Q-3 43 10 36',
          '#fff1a3',
          0.63
        );

        const cuff = bezierPath(
          'M-13 37 Q-2 44 13 37 L12 43 ' +
          'Q0 50 -11 43 Z'
        );

        plate(p, cuff, [-13, 37, 26, 12], colors.blue, {
          specular: 0.27,
          rimWidth: 0.85,
          outlineWidth: 0.76
        });

        rivet(p, -8.7, 33.7, 0.74, true);
        rivet(p, 7.8, 34.8, 0.74, true);

        if (quality >= 2 && !isFar(side)) {
          const maintenance = roundedPath(-13.2, 10.5, 5.6, 11.3, 1.11);

          paintPath(
            p,
            maintenance,
            linear(p, -13.2, 10.5, -7.6, 21.8, [
              '#e38c1c',
              '#ffd555',
              '#e49b2a'
            ]),
            '#a05b20',
            0.57
          );

          line(p, -11.8, 13.6, -8.9, 13.6, '#835022', 0.68);
          line(p, -11.8, 16.1, -8.9, 16.1, '#835022', 0.68);
          line(p, -11.8, 18.6, -8.9, 18.6, '#835022', 0.68);
        }
      }, light, side);

      this._light(ctx, g.thigh, [-19, -6, 39, 56], light, side);
    });
  }

  drawKnee(ctx, joint, side = 'near', light = {}) {
    const g = this.geometry;

    atJoint(ctx, joint, () => {
      this._piece(ctx, 'knee', [-22, -21, 45, 44], (p, colors) => {
        const socket = ellipsePath(-0.5, 1.4, 17.1, 15.7);

        plate(p, socket, [-17.6, -14.3, 34.2, 31.4], JOINT, {
          specular: 0.25,
          shade: 0.52
        });

        const gasket = ellipsePath(-0.3, 0.5, 15.7, 15.4);

        metal(p, gasket, [-16, -14.9, 31.4, 30.8], 'brass');

        plate(
          p,
          g.knee,
          [-17, -15, 34, 32],
          colors.blue,
          {
            radiusX: 0.91,
            radiusY: 0.89,
            specular: 0.57,
            shade: 0.43,
            rimWidth: 1.53,
            reflection: 0.36,
            outlineWidth: 1.1
          }
        );

        paintPath(
          p,
          g.kneeInset,
          radial(p, -5, -6.4, 0, 0, 0, 14.9, [
            '#8fdfff8a',
            '#2586e144',
            '#123b8135'
          ]),
          '#143976',
          0.76
        );

        curve(
          p,
          'M-11 -3 Q-10 -10 -3 -11 Q5 -13 10 -6',
          '#b7eaff',
          0.92
        );

        curve(
          p,
          'M-11 4 Q-4 12 5 10 Q10 9 12 5',
          '#102663',
          1.11
        );

        curve(
          p,
          'M-10 5 Q-4 13 5 11 Q10 10 11 6',
          '#6eace3',
          0.63
        );

        const hinge = ellipsePath(-12.4, 1.7, 3.5, 4.7);

        metal(p, hinge, [-15.9, -3, 7, 9.4], 'brass');
        rivet(p, -12.4, 1.7, 1.62);

        curve(
          p,
          'M-4.8 -8.8 Q-1.7 -10.1 1.6 -9.2',
          '#f2ffff',
          0.66
        );

        line(p, 8.3, 3.7, 10.4, 1.8, '#75cdff', 0.53);
      }, light, side);

      this._light(ctx, g.knee, [-17, -15, 34, 32], light, side);
    });
  }

  drawShin(ctx, segment, side = 'near', light = {}) {
    const g = this.geometry;

    atSegment(ctx, segment, OVERALL.shinLength, () => {
      this._piece(ctx, 'shin', [-23, -8, 47, 66], (p, colors, quality) => {
        paintBellows(p, 0, 0, 27, 20, 5, isFar(side));

        plate(
          p,
          g.shin,
          [-18, -4, 37, 56],
          colors.blue,
          {
            lightX: 0.28,
            lightY: 0.25,
            radiusX: 0.87,
            radiusY: 1.07,
            specular: 0.5,
            specularWidth: 0.32,
            specularHeight: 0.066,
            specularAngle: -0.64,
            shade: 0.44,
            reflection: 0.39,
            rimWidth: 1.56,
            wear: quality >= 2 ? 0.31 : 0,
            seed: isFar(side) ? 191 : 923
          }
        );

        p.save();
        p.clip(g.shin);

        wash(p, -8.2, 20.4, 9, 24, '#389aff', 0.43, -0.12);
        wash(p, 14.8, 26, 5.2, 23, '#76cfff', 0.32, 0.12);
        wash(p, 0.4, 47, 17, 8, '#ff6570', 0.17, 0.03);

        p.restore();

        paintPath(
          p,
          g.shinInset,
          linear(p, -9, 10, 9, 38, [
            '#2f82d677',
            '#2274ca46',
            '#0c316f66'
          ]),
          '#102967',
          0.78
        );

        curve(
          p,
          'M-8 8 Q-12 19 -7 37 L-5 42',
          '#6fcbff',
          0.76
        );

        curve(
          p,
          'M5 7 Q9 10 7.6 18 L5 39',
          '#17336f',
          0.79
        );

        const upperRim = bezierPath(
          'M-16 7 Q0 17 16 7 L15 13 ' +
          'Q1 23 -16 13 Z'
        );

        plate(p, upperRim, [-16, 7, 32, 14], colors.blue, {
          specular: 0.3,
          rimWidth: 1.02,
          outlineWidth: 0.76
        });

        curve(p, 'M-15 11 Q0 20 15 11', '#9fe3ff', 0.83);

        const stripe = bezierPath(
          'M-14 36 Q0 43 14 36 L13 41 ' +
          'Q1 48 -13 41 Z'
        );

        paintPath(
          p,
          stripe,
          linear(p, -14, 36, 14, 42, [
            '#725035',
            '#ffc633',
            '#fff19a',
            '#d48225',
            '#75402c'
          ]),
          '#172047',
          0.67
        );

        curve(p, 'M-12 37 Q0 43 12 37', '#fff1ad', 0.61);

        for (let i = 0; i < 3; i++) {
          const y = 25.1 + i * 3.1;

          curve(
            p,
            `M-5.8 ${y} Q-0.3 ${y + 2.2} 5.9 ${y - 0.4}`,
            '#0d255b',
            0.83
          );

          curve(
            p,
            `M-5.8 ${y - 0.4} Q-0.3 ${y + 1.6} 5.9 ${y - 0.8}`,
            '#549be0',
            0.47
          );
        }

        paintPressureRing(p, 0.3, 44.2, 26.2, 3.5, false);

        rivet(p, -10.8, 19.1, 0.84);
        rivet(p, 10.6, 19.3, 0.84);
      }, light, side);

      this._light(ctx, g.shin, [-18, -4, 37, 56], light, side);
    });
  }

  drawBoot(ctx, joint, side = 'near', light = {}) {
    if (!joint) return;

    const g = this.geometry;
    const direction = joint.direction ?? joint.facing ?? 1;

    atJoint(ctx, joint, () => {
      ctx.save();
      ctx.scale(direction < 0 ? -1 : 1, 1);

      this._piece(ctx, 'boot', [-23, -21, 58, 42], (p, colors, quality) => {
        const rear = roundedPath(-16.8, -6, 12.8, 18.1, 3.4);

        plate(p, rear, [-16.8, -6, 12.8, 18.1], DEEP_BLUE, {
          specular: 0.28,
          rimWidth: 0.89
        });

        paintPath(
          p,
          g.sole,
          linear(p, 0, 7, 0, 15, [
            '#7183a0',
            '#263655',
            '#101932',
            '#080e26'
          ]),
          '#0b0d23',
          1.15
        );

        plate(
          p,
          g.boot,
          [-16, -14, 45, 29],
          colors.blue,
          {
            specular: 0.43,
            specularAngle: -0.28,
            shade: 0.45,
            reflection: 0.36,
            rimWidth: 1.36,
            outlineWidth: 1.19
          }
        );

        const tongue = bezierPath(
          'M-6 -11 Q1 -14 8 -10 L15 0 ' +
          'L11 5 L-4 3 Z'
        );

        plate(p, tongue, [-6, -14, 21, 19], DEEP_BLUE, {
          specular: 0.31,
          rimWidth: 0.69,
          outlineWidth: 0.64
        });

        for (let i = 0; i < 3; i++) {
          const x = -5.2 + i * 1.9;
          const y = -8.4 + i * 3.8;

          const strap = roundedPath(x, y, 13.9, 2.85, 0.93);

          paintPath(
            p,
            strap,
            linear(p, x, y, x + 13.9, y, [
              '#172952',
              '#648ebb',
              '#a5d8ec',
              '#416ca1',
              '#182c58'
            ]),
            '#0e1a39',
            0.63
          );

          rivet(p, x + 1.6, y + 1.35, 0.66, i === 1);
        }

        plate(
          p,
          g.toe,
          [2, -2, 26, 13],
          colors.blue,
          {
            specular: 0.53,
            specularAngle: -0.12,
            specularWidth: 0.3,
            rimWidth: 0.95,
            outlineWidth: 0.74
          }
        );

        const heelRing = ellipsePath(-9.4, -2.3, 5.1, 5.9, -0.16);

        metal(p, heelRing, [-14.5, -8.2, 10.2, 11.8], 'brass');

        const heelInset = ellipsePath(-9.4, -2.3, 3.2, 3.8);

        paintPath(
          p,
          heelInset,
          radial(p, -10.3, -3.6, 0, -9.4, -2.3, 4, [
            '#8cc8f3',
            '#305f9f',
            '#152452'
          ]),
          '#502e2e',
          0.53
        );

        rivet(p, -9.4, -2.3, 1.2);

        curve(
          p,
          'M-14 8 Q-7 11 5 10 L23 9 Q27 9 28 6',
          '#111a3d',
          2.05
        );

        curve(
          p,
          'M-13 7.6 Q-6 10 5 9.3 L22 8.4 Q26 8.3 27 6.2',
          '#95caed',
          0.67
        );

        curve(
          p,
          'M-13 12 Q-5 14 6 13 L24 12',
          '#4c5a72',
          0.72
        );

        if (quality >= 2) {
          for (let i = 0; i < 7; i++) {
            const x = -11 + i * 5.1;

            line(p, x, 11.4, x + 0.85, 14, '#060a21', 0.86);
          }

          curve(p, 'M9 2 Q15 -0.5 21 2.4', '#ceefff', 0.68);
          line(p, 18.7, 5.4, 21.7, 5.2, '#e6faff80', 0.38);
        }
      }, light, side);

      this._light(ctx, g.boot, [-16, -14, 45, 29], light, side);

      ctx.restore();
    });
  }

  drawSidearm(ctx, grip, pose = {}, light = {}) {
    if (!grip) return;

    const g = this.geometry;

    const angle = grip.aimAngle ??
      pose.aimAngle ??
      grip.rotation ??
      0;

    const recoil = saturate(pose.recoil ?? 0);
    const flash = saturate(pose.muzzleFlash ?? 0);

    ctx.save();

    ctx.translate(grip.x, grip.y);
    ctx.rotate(angle);

    this._piece(ctx, 'sidearm', [-14, -24, 47, 44], (p, colors, quality) => {
      // The service sidearm is deliberately small beside the insulated
      // glove. Its pearl-gray casing borrows the city's ceramic finish.
      paintPath(
        p,
        g.pistolGrip,
        linear(p, -7, -8, 5, 14, [
          '#536580',
          '#273750',
          '#11182f',
          '#263149'
        ]),
        '#080e28',
        0.92
      );

      const gripInset = bezierPath(
        'M-2 -2 L3 -2 L0 11 L-4 11 Z'
      );

      paintPath(p, gripInset, '#1d2946', '#647a9d', 0.53);

      for (let i = 0; i < 5; i++) {
        const y = 0.3 + 2.1 * i;

        line(p, -1.4 - i * 0.36, y, 2 - i * 0.4, y, '#43587c', 0.53);
      }

      const heel = roundedPath(-7.2, 11.8, 9.7, 3.2, 1);

      metal(p, heel, [-7.2, 11.8, 9.7, 3.2], 'darkChrome');

      paintPath(
        p,
        g.triggerGuard,
        linear(p, 2, -4, 10, 5, [
          '#9db1bf',
          '#475674',
          '#1b2747',
          '#8f9db0'
        ]),
        '#11132d',
        0.61
      );

      curve(p, 'M5 -4 Q4 -1 6 1', '#c7a363', 1.14);

      const rearHousing = roundedPath(-9.2, -14, 4.8, 9.2, 1.17);

      metal(p, rearHousing, [-9.2, -14, 4.8, 9.2], 'darkChrome');

      paintPath(
        p,
        g.pistolBody,
        linear(p, 0, -16, 0, -2, [
          [0, '#e1ebf0'],
          [0.15, '#a9b9cc'],
          [0.34, '#7088a7'],
          [0.53, '#273c62'],
          [0.67, '#19233e'],
          [0.84, '#405576'],
          [1, '#72839e']
        ]),
        '#101331',
        1.03
      );

      paintPath(
        p,
        g.pistolShroud,
        linear(p, -6, -17, 21, -10, [
          '#637d99',
          '#e8efee',
          '#c1cfd8',
          '#8394b3',
          '#414d72'
        ]),
        '#1b2247',
        0.82
      );

      curve(
        p,
        'M-5 -14.8 L-2.8 -16.3 L10.8 -16.3 L15.6 -13.3 L20 -13.3',
        '#fffde6',
        0.69
      );

      const chamber = roundedPath(2.7, -13.9, 9.8, 4.9, 0.98);

      metal(p, chamber, [2.7, -13.9, 9.8, 4.9], 'brass');

      const cell = roundedPath(4.2, -12.8, 6.8, 2.7, 0.69);

      paintPath(
        p,
        cell,
        linear(p, 4.2, -12.8, 4.2, -10.1, [
          '#1c3450',
          '#64e7ff',
          '#24729f'
        ]),
        '#12203c',
        0.41
      );

      for (let i = 0; i < 3; i++) {
        const x = -4.7 + i * 1.8;

        line(p, x, -13.4, x + 0.7, -10.3, '#26354c', 0.78);
        line(p, x + 0.51, -13.4, x + 1.1, -10.6, '#bcd5e3', 0.31);
      }

      const snub = roundedPath(20.4, -14, 5.6, 10.2, 1.18);

      metal(p, snub, [20.4, -14, 5.6, 10.2], 'darkChrome');

      const aperture = ellipsePath(25.4, -9.2, 1.32, 3.98);

      paintPath(
        p,
        aperture,
        linear(p, 24.4, -9, 26.72, -9, [
          '#131633',
          '#070c23',
          '#7594b5'
        ]),
        '#b6d7e8',
        0.53
      );

      const lens = ellipsePath(25.5, -9.2, 0.58, 2.35);

      paintPath(p, lens, '#4ccff1');

      const sight = polygonPath([
        [14.4, -14.5],
        [15.2, -18.6],
        [17.5, -18.6],
        [18.7, -14]
      ]);

      paintPath(
        p,
        sight,
        linear(p, 14.4, -18.6, 18.7, -14, [
          '#a6b6cc',
          '#263351',
          '#0c142e'
        ]),
        '#10142a',
        0.64
      );

      line(p, 15.6, -18.2, 17.3, -18.2, '#ffbf59', 0.72);

      line(p, -5.2, -7.7, 17.3, -7.7, '#172040', 1.07);
      line(p, -5.1, -7.1, 17.3, -7.1, '#8faec6', 0.53);

      rivet(p, -3.7, -5.8, 0.97);
      rivet(p, 15.8, -9.1, 0.79);

      if (quality >= 2) {
        line(p, 7.3, -16.1, 10.7, -16.1, '#ffffe8', 0.44);
        line(p, 1.2, -6.2, 8.9, -6.2, '#80a7d1', 0.37);
      }
    }, light);

    this._light(ctx, g.pistolBody, [-9, -18, 36, 17], light);

    const charge = saturate(
      0.19 + recoil * 0.51 + flash * 0.3
    );

    glow(ctx, 7.5, -11.3, 5.7, '#4eeaff', charge * 0.49);

    if (flash > 0.01) {
      glow(ctx, 25.7, -9.2, 14.2, '#ffb53b', flash * 0.69);
      glow(ctx, 26.1, -9.2, 6, '#fff1ac', flash * 0.83);

      const flare = bezierPath(
        'M25.9 -10.8 L30.6 -12.8 L30.1 -10.9 ' +
        'L38.5 -9.1 L30.1 -7.4 L31.2 -5.2 L25.9 -7.7 Z'
      );

      ctx.save();

      ctx.globalAlpha *= flash;
      ctx.globalCompositeOperation = 'lighter';

      paintPath(
        ctx,
        flare,
        linear(ctx, 25.9, -9.2, 38.5, -9.2, [
          '#fffde3',
          '#fff38c',
          '#ffae2c',
          '#ff762300'
        ])
      );

      ctx.restore();
    }

    ctx.restore();
  }

  drawSuitSeams(ctx, pose, light = {}) {
    const torso = pose.torso ?? pose.pelvis;
    if (!torso) return;

    const time = pose.time ?? 0;

    atJoint(ctx, torso, () => {
      const lead = bezierPath(
        'M-23 -45 C-27 -34 -22 -27 -19 -21 ' +
        'Q-16 -13 -20 -7'
      );

      paintCable(ctx, lead, 1.35, '#25559a', '#a3d9f5');

      const clip = roundedPath(-22.6, -25.4, 5.4, 4.1, 0.81);

      metal(ctx, clip, [-22.6, -25.4, 5.4, 4.1], 'brass');

      rivet(ctx, -20, -23.5, 0.67);

      const status = 0.53 + 0.24 * Math.sin(time * 3.18 + 0.42);

      const x = 17.4;
      const y = -39.9;

      const instrument = roundedPath(x - 4.4, y - 1.9, 8.8, 3.8, 0.8);

      paintPath(ctx, instrument, '#38263a', '#ffed8a', 0.58);

      for (let i = 0; i < 3; i++) {
        const sx = x - 2.6 + i * 2.54;

        paintPath(
          ctx,
          roundedPath(sx - 0.69, y - 0.94, 1.38, 1.88, 0.32),
          i === 2
            ? '#ffb73a'
            : alphaColor('#83fbff', status + i * 0.16)
        );
      }

      if ((light.quality ?? 3) >= 1) {
        glow(ctx, x - 1.36, y, 3.8, '#64dfff', status * 0.16);
      }

      if ((light.warmth ?? 0) > 0.04) {
        const strength = saturate(light.warmth);

        ctx.save();
        ctx.globalAlpha *= strength * 0.71;

        curve(
          ctx,
          'M21 -8 Q27 -14 28 -23',
          '#ffdc79',
          1.07
        );

        ctx.restore();
      }
    });
  }

  invalidate() {
    this.cache.invalidate(this._prefix);
    this._revision++;

    return this;
  }
}