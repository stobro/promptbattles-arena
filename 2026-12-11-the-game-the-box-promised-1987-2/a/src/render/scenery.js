import {
  TAU,
  clamp,
  saturate,
  lerp,
  smoothstep,
  wrap,
  hash32,
  noise1,
  noise2,
  createRng
} from '../core/math.js';

import {
  LAYERS,
  RENDER,
  PALETTES
} from '../data/tuning.js';

import {
  PLATFORM_PATHS
} from '../data/zones.js';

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
  metal,
  rim,
  glow,
  softShadow,
  luminousLine,
  airbrush
} from './materials.js';

import {
  architectureBase
} from './architecture.js';

const PREFIX = 'scenery:';

const PALM_PALETTES = Object.freeze([
  {
    dark: '#092536',
    lower: '#0d4548',
    middle: '#187357',
    light: '#42a960',
    edge: '#b8db68',
    spine: '#c0c667',
    back: '#0e3e46',
    gold: '#f0ce68'
  },
  {
    dark: '#081f34',
    lower: '#0e3d45',
    middle: '#10614f',
    light: '#278c66',
    edge: '#8ed176',
    spine: '#d6d277',
    back: '#10344a',
    gold: '#f7d984'
  },
  {
    dark: '#102637',
    lower: '#184543',
    middle: '#247650',
    light: '#54a756',
    edge: '#d3dc69',
    spine: '#f0d581',
    back: '#17394b',
    gold: '#ffdb76'
  },
  {
    dark: '#071e34',
    lower: '#0d3746',
    middle: '#165752',
    light: '#268c70',
    edge: '#83d699',
    spine: '#bfdb7c',
    back: '#0b3045',
    gold: '#e4d87d'
  }
]);

const PLATFORM_FINISHES = Object.freeze({
  ivory: {
    dark: '#251b43',
    recess: '#36294d',
    shadow: '#60557e',
    shade: '#a39abc',
    face: '#dedbe1',
    lit: '#fff4d9',
    edge: '#fffce2',
    stripe: '#ffb625',
    lamp: '#5cf4ff',
    exhaust: '#46cfff'
  },
  brass: {
    dark: '#241638',
    recess: '#44253c',
    shadow: '#69402e',
    shade: '#b87535',
    face: '#e5a842',
    lit: '#ffdd79',
    edge: '#fff6c4',
    stripe: '#ffcf3e',
    lamp: '#75f6ff',
    exhaust: '#5da6ff'
  },
  amethyst: {
    dark: '#211238',
    recess: '#371747',
    shadow: '#54306d',
    shade: '#8661a2',
    face: '#b59bc8',
    lit: '#e7d5e6',
    edge: '#fff3d2',
    stripe: '#ffc144',
    lamp: '#f89cff',
    exhaust: '#bf6bff'
  },
  grid: {
    dark: '#17112e',
    recess: '#2b1741',
    shadow: '#573361',
    shade: '#88538b',
    face: '#c58eb1',
    lit: '#f1c7cc',
    edge: '#fff1c7',
    stripe: '#ff7043',
    lamp: '#ff5b58',
    exhaust: '#ff6d44'
  }
});

function timeOf(frame) {
  return frame?.time ?? frame?.state?.time ?? frame?.seconds ?? 0;
}

function qualityOf(frame) {
  return clamp(
    Math.round(
      frame?.quality?.level ??
      frame?.quality ??
      RENDER.defaultQuality
    ),
    0,
    3
  );
}

function scaleOf(frame) {
  const camera = frame?.camera ?? {};
  const viewport = frame?.viewport ?? camera.viewport ?? {};

  return Math.max(
    0.01,
    (camera.scale ?? 1) *
    (viewport.dpr ?? viewport.pixelRatio ?? 1)
  );
}

function kindOf(object) {
  return object?.kind ?? object?.type ?? 'vent';
}

function seedOf(object) {
  if (Number.isFinite(object?.seed)) return object.seed >>> 0;

  const text = String(object?.id ?? '');
  let seed = 0xb451c;

  for (let i = 0; i < text.length; i++) {
    seed = hash32(seed ^ text.charCodeAt(i));
  }

  return seed;
}

function alphaColor(color, opacity) {
  if (typeof color !== 'string') return color;

  const a = Math.round(saturate(opacity) * 255)
    .toString(16)
    .padStart(2, '0');

  if (/^#[\da-f]{6}$/i.test(color)) return color + a;
  if (/^#[\da-f]{8}$/i.test(color)) return color.slice(0, 7) + a;

  return color;
}

function mixColor(a, b, t) {
  t = saturate(t);

  const av = parseInt(a.slice(1), 16);
  const bv = parseInt(b.slice(1), 16);

  const r = Math.round(lerp(av >> 16, bv >> 16, t));
  const g = Math.round(
    lerp((av >> 8) & 255, (bv >> 8) & 255, t)
  );

  const blue = Math.round(lerp(av & 255, bv & 255, t));

  return '#' + ((r << 16) | (g << 8) | blue)
    .toString(16)
    .padStart(6, '0');
}

function line(ctx, x0, y0, x1, y1, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function stroke(ctx, path, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

function wash(ctx, x, y, rx, ry, color, opacity, rotation = 0) {
  if (rx <= 0 || ry <= 0 || opacity <= 0) return;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(rx, ry);
  ctx.globalAlpha *= saturate(opacity);

  ctx.fillStyle = radial(ctx, 0, 0, 0, 0, 0, 1, [
    [0, color],
    [0.24, alphaColor(color, 0.81)],
    [0.58, alphaColor(color, 0.34)],
    [0.83, alphaColor(color, 0.083)],
    [1, alphaColor(color, 0)]
  ]);

  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function quantizedScale(width, height, scale, budget = 650000) {
  const s = clamp(
    Math.ceil(scale / RENDER.cacheScaleStep) *
      RENDER.cacheScaleStep,
    RENDER.minimumCacheScale,
    RENDER.maximumCacheScale
  );

  return Math.max(
    0.08,
    Math.min(
      s,
      Math.sqrt(budget / Math.max(1, width * height)),
      RENDER.maxCacheDimension / Math.max(1, width),
      RENDER.maxCacheDimension / Math.max(1, height)
    )
  );
}

function makeArtwork(bounds, requestedScale, budget = 650000) {
  const padding = 2.5;

  const width = Math.max(1, bounds.right - bounds.left + 2 * padding);
  const height = Math.max(1, bounds.bottom - bounds.top + 2 * padding);

  const scale = quantizedScale(
    width,
    height,
    requestedScale,
    budget
  );

  const layer = createLayer(width, height, scale);

  layer.originX = -bounds.left + padding;
  layer.originY = -bounds.top + padding;

  layer.context.translate(layer.originX, layer.originY);

  return layer;
}

function paintArtwork(ctx, layer) {
  if (!layer?.canvas) return;

  ctx.drawImage(
    layer.canvas,
    -layer.originX,
    -layer.originY,
    layer.width,
    layer.height
  );
}

function visible(frame, bounds) {
  const view = frame?.bounds ??
    frame?.visibleBounds ??
    frame?.camera?.bounds;

  if (!view) return true;

  return !(
    bounds.right < (view.left ?? -Infinity) ||
    bounds.left > (view.right ?? Infinity) ||
    bounds.bottom < (view.top ?? -Infinity) ||
    bounds.top > (view.bottom ?? Infinity)
  );
}

function platformPosition(platform, frame) {
  const alpha = saturate(frame?.alpha ?? 1);

  const width = Math.max(
    1,
    platform.width ??
    ((platform.right ?? 0) - (platform.left ?? 0)) ??
    120
  );

  const type = kindOf(platform);

  const moving = Boolean(
    platform.moving ||
    platform.pathId ||
    platform.platformId ||
    PLATFORM_PATHS[platform.id] ||
    type === 'ferry' ||
    type === 'lift' ||
    type === 'platform'
  );

  const anchor = platform.anchor ??
    (moving ? 'center' : 'left');

  const transform = platform.transform ?? platform;

  const currentX = transform.x ??
    platform.x ??
    platform.left ??
    0;

  const currentY = transform.y ??
    platform.y ??
    platform.top ??
    0;

  const previousX = transform.prevX ??
    transform.previousX ??
    transform.previous?.x ??
    platform.prevX ??
    currentX;

  const previousY = transform.prevY ??
    transform.previousY ??
    transform.previous?.y ??
    platform.prevY ??
    currentY;

  let centerX = lerp(previousX, currentX, alpha);
  let top = lerp(previousY, currentY, alpha);

  if (anchor === 'left') {
    centerX += width * 0.5;
  }

  if (!moving && Number.isFinite(platform.left)) {
    centerX = platform.left + width * 0.5;
  }

  if (!moving && Number.isFinite(platform.top)) {
    top = platform.top;
  }

  return {
    x: centerX,
    y: top,
    width,
    height: Math.max(1, platform.height ?? 24),
    left: centerX - width * 0.5,
    right: centerX + width * 0.5,
    top,
    bottom: top + (platform.height ?? 24),
    moving
  };
}

export function sceneryBounds(object, frame = null) {
  if (!object) {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0
    };
  }

  const type = kindOf(object);

  const base = frame && !object.moving
    ? architectureBase(object, frame)
    : {
        x: object.x ?? 0,
        y: object.y ?? 0,
        scale: 1
      };

  let left;
  let right;
  let top;
  let bottom;

  if (type === 'palm' || type === 'tree') {
    const h = Math.max(1, object.height ?? 280) * base.scale;
    const shift = h * (object.lean ?? 0);
    const crownX = base.x + shift;

    left = Math.min(base.x - h * 0.11, crownX - h * 0.54);
    right = Math.max(base.x + h * 0.11, crownX + h * 0.54);
    top = base.y - h * 1.31;
    bottom = base.y + h * 0.05;
  } else if (
    type === 'platform' ||
    type === 'lift' ||
    type === 'ferry' ||
    type === 'step' ||
    type === 'ledge' ||
    type === 'dock' ||
    type === 'summit'
  ) {
    const p = platformPosition(object, frame);

    left = p.left - 13;
    right = p.right + 13;
    top = p.top - 12;
    bottom = p.top +
      Math.max(p.height, object.facadeHeight ?? 0) +
      (p.moving ? 46 : 9);
  } else if (
    type === 'cables' ||
    type === 'cable'
  ) {
    const start = object.start ?? object.a ?? object;
    const end = object.end ?? object.b ?? object;

    const x1 = start.x ?? object.x1 ?? 0;
    const x2 = end.x ?? object.x2 ?? 0;
    const y1 = start.y ?? object.y1 ?? 0;
    const y2 = end.y ?? object.y2 ?? 0;

    left = Math.min(x1, x2) - 4;
    right = Math.max(x1, x2) + 4;
    top = Math.min(y1, y2) - 8;
    bottom = Math.max(y1, y2) + Math.abs(object.sag ?? 36) + 12;
  } else {
    const w = Math.max(6, object.width ?? 48) * base.scale;
    const h = Math.max(6, object.height ?? 57) * base.scale;

    left = base.x - w * 0.72;
    right = base.x + w * 0.72;
    top = base.y - h * 1.13;
    bottom = base.y + h * 0.15;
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

// Wind is continuous in space as well as time. Nearby palms share gusts,
// while the high-frequency term gives individual fronds their own flutter.
export function sampleWind(x, time, seed = 0) {
  const phase = (hash32(seed) & 65535) / 65535 * TAU;

  const broad =
    Math.sin(time * 0.91 - x * 0.0027) * 0.41 +
    Math.sin(time * 0.43 + x * 0.00108 + 1.74) * 0.24;

  const gust =
    noise2(x * 0.0021, time * 0.29, 0x43ce1) * 0.47 +
    noise1(time * 0.74 + x * 0.0015, 0x1309a) * 0.21;

  const local =
    Math.sin(time * 2.12 + phase) * 0.1 +
    Math.sin(time * 3.49 + phase * 1.71) * 0.045;

  return clamp(broad + gust + local, -1.25, 1.25);
}

function trunkPoint(t, height, lean, curve) {
  const x = height * (
    lean * (0.16 * t + 0.84 * t * t) +
    curve * Math.sin(t * Math.PI) * (0.63 + t * 0.37)
  );

  const y = -height * t;

  const dx = height * (
    lean * (0.16 + 1.68 * t) +
    curve * (
      Math.cos(t * Math.PI) * Math.PI * (0.63 + t * 0.37) +
      Math.sin(t * Math.PI) * 0.37
    )
  );

  const dy = -height;
  const magnitude = Math.max(0.001, Math.hypot(dx, dy));

  return {
    x,
    y,
    nx: -dy / magnitude,
    ny: dx / magnitude,
    angle: Math.atan2(dy, dx)
  };
}

function trunkRadius(t, height, seed) {
  const root = 1 + 0.52 * Math.pow(1 - t, 13);
  const crown = 1 + 0.4 * Math.pow(t, 12);

  const irregular = 1 + noise1(
    t * 11.4,
    seed
  ) * 0.062;

  return height *
    lerp(0.024, 0.0122, t) *
    root *
    crown *
    irregular;
}

function cubicPoint(a, b, c, d, t) {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;

  return {
    x: a.x * uu * u +
      3 * b.x * uu * t +
      3 * c.x * u * tt +
      d.x * tt * t,

    y: a.y * uu * u +
      3 * b.y * uu * t +
      3 * c.y * u * tt +
      d.y * tt * t
  };
}

function cubicTangent(a, b, c, d, t) {
  const u = 1 - t;

  const x =
    3 * u * u * (b.x - a.x) +
    6 * u * t * (c.x - b.x) +
    3 * t * t * (d.x - c.x);

  const y =
    3 * u * u * (b.y - a.y) +
    6 * u * t * (c.y - b.y) +
    3 * t * t * (d.y - c.y);

  const magnitude = Math.max(0.001, Math.hypot(x, y));

  return {
    x: x / magnitude,
    y: y / magnitude
  };
}

function frondPoint(frond, t) {
  return cubicPoint(
    frond.start,
    frond.controlA,
    frond.controlB,
    frond.end,
    t
  );
}

function frondTangent(frond, t) {
  return cubicTangent(
    frond.start,
    frond.controlA,
    frond.controlB,
    frond.end,
    t
  );
}

function makeFrond(seed, height, spec, index) {
  const rng = createRng(seed);

  const span = height * spec.span;
  const rise = height * spec.rise;
  const drop = height * spec.drop;
  const direction = spec.side;

  const length = Math.hypot(span, drop) + rise * 0.47;

  const start = { x: 0, y: 0 };

  const controlA = {
    x: direction * span * rng.range(0.16, 0.35),
    y: -rise * rng.range(0.81, 1.17)
  };

  const controlB = {
    x: direction * span * rng.range(0.68, 0.89),
    y: -rise * rng.range(0.68, 1.1) + drop * 0.17
  };

  const end = {
    x: direction * span,
    y: drop
  };

  const width = height * spec.width;

  const frond = {
    seed,
    index,
    start,
    controlA,
    controlB,
    end,
    side: direction,
    span,
    rise,
    drop,
    length,
    width,
    height,
    z: spec.z,
    shade: spec.shade,
    rotation: rng.range(-0.056, 0.056),
    phase: rng.range(0, TAU),
    frequency: rng.range(0.83, 1.47),
    flexibility: rng.range(0.69, 1.31),
    paletteIndex: spec.palette ?? rng.int(0, PALM_PALETTES.length - 1),
    leaves: []
  };

  const pairs = clamp(
    Math.floor(length / 4.8),
    12,
    34
  );

  let minX = Math.min(0, end.x);
  let maxX = Math.max(0, end.x);
  let minY = Math.min(0, end.y);
  let maxY = Math.max(0, end.y);

  for (let i = 0; i < pairs; i++) {
    for (const side of [-1, 1]) {
      const t = clamp(
        (i + 1.12 + rng.range(-0.23, 0.17) +
          (side === 1 ? 0.24 : 0)) /
        (pairs + 1.1),
        0.045,
        0.993
      );

      const p = frondPoint(frond, t);
      const tangent = frondTangent(frond, t);

      const normal = {
        x: -tangent.y * direction,
        y: tangent.x * direction
      };

      const envelope = Math.pow(
        Math.max(0.001, Math.sin(Math.PI * Math.pow(t, 0.86))),
        0.63
      );

      const sweep = length *
        rng.range(0.055, 0.115) *
        (0.94 + t * 0.46);

      const reach = width *
        envelope *
        rng.range(0.72, 1.16) *
        (side === 1 ? 1.13 : 0.76);

      const droop = height *
        rng.range(0.01, 0.033) *
        envelope *
        (side === 1 ? 1.2 : 0.45);

      const tip = {
        x: p.x + tangent.x * sweep + normal.x * reach * side,
        y: p.y + tangent.y * sweep + normal.y * reach * side + droop
      };

      const tipDeltaX = tip.x - p.x;
      const tipDeltaY = tip.y - p.y;

      const bladeLength = Math.max(
        0.1,
        Math.hypot(tipDeltaX, tipDeltaY)
      );

      const bladeWidth = clamp(
        length / pairs *
        rng.range(0.43, 0.8) *
        (0.69 + envelope * 0.42),
        0.48,
        height * 0.018
      );

      const bladeNormal = {
        x: -tipDeltaY / bladeLength,
        y: tipDeltaX / bladeLength
      };

      const mid = {
        x: lerp(p.x, tip.x, 0.53) + normal.x * side * reach * 0.09,
        y: lerp(p.y, tip.y, 0.53) - droop * 0.55
      };

      const root = {
        x: p.x - tangent.x * bladeWidth * 0.44,
        y: p.y - tangent.y * bladeWidth * 0.44
      };

      const leaf = {
        t,
        side,
        root,
        mid,
        tip,
        normal: bladeNormal,
        width: bladeWidth,
        length: bladeLength,
        variation: rng.range(-0.17, 0.17),
        shine: rng.range(0.38, 1),
        split: rng.chance(0.13),
        phase: rng.range(0, TAU)
      };

      frond.leaves.push(leaf);

      minX = Math.min(minX, p.x, tip.x, mid.x - bladeWidth);
      maxX = Math.max(maxX, p.x, tip.x, mid.x + bladeWidth);
      minY = Math.min(minY, p.y, tip.y, mid.y - bladeWidth);
      maxY = Math.max(maxY, p.y, tip.y, mid.y + bladeWidth);
    }
  }

  for (let i = 0; i <= 16; i++) {
    const p = frondPoint(frond, i / 16);

    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }

  frond.bounds = {
    left: minX - 3.5,
    top: minY - 3.5,
    right: maxX + 3.5,
    bottom: maxY + 3.5
  };

  return frond;
}

export function makePalmGeometry(seed = 1, height = 300) {
  height = Math.max(24, height);

  const rng = createRng(seed ^ 0x314e6);

  const lean = rng.range(-0.18, 0.19);
  const curve = rng.range(-0.042, 0.042);

  const segmentCount = clamp(
    Math.round(height / rng.range(8.6, 11.4)),
    9,
    49
  );

  const segments = [];

  for (let i = 0; i < segmentCount; i++) {
    const t0 = i / segmentCount;
    const t1 = (i + 1) / segmentCount;

    segments.push({
      index: i,
      t0,
      t1,
      widthScale: rng.range(0.93, 1.09),
      lip: rng.range(0.09, 0.23),
      notch: rng.range(-0.36, 0.36),
      shade: rng.range(-0.13, 0.13),
      scar: rng.chance(0.43),
      scarSide: rng.sign(),
      seed: hash32(seed ^ (i * 173))
    });
  }

  const layout = [
    { side: -1, span: 0.27, rise: 0.17, drop: -0.08, width: 0.038, z: -5, shade: 0.65 },
    { side: 1, span: 0.24, rise: 0.21, drop: -0.1, width: 0.041, z: -5, shade: 0.69 },
    { side: -1, span: 0.39, rise: 0.073, drop: 0.096, width: 0.051, z: -4, shade: 0.72 },
    { side: 1, span: 0.36, rise: 0.083, drop: 0.085, width: 0.051, z: -4, shade: 0.76 },
    { side: -1, span: 0.16, rise: 0.235, drop: -0.174, width: 0.033, z: -3, shade: 0.87 },
    { side: 1, span: 0.085, rise: 0.25, drop: -0.176, width: 0.03, z: -3, shade: 0.89 },
    { side: -1, span: 0.42, rise: 0.14, drop: 0.032, width: 0.052, z: -2, shade: 0.95 },
    { side: 1, span: 0.425, rise: 0.145, drop: 0.024, width: 0.052, z: -2, shade: 1 },
    { side: -1, span: 0.32, rise: 0.052, drop: 0.197, width: 0.052, z: 0, shade: 0.78 },
    { side: 1, span: 0.315, rise: 0.041, drop: 0.221, width: 0.048, z: 0, shade: 0.81 },
    { side: -1, span: 0.303, rise: 0.18, drop: -0.051, width: 0.049, z: 1, shade: 1.04 },
    { side: 1, span: 0.291, rise: 0.19, drop: -0.058, width: 0.049, z: 1, shade: 1.07 },
    { side: -1, span: 0.16, rise: 0.012, drop: 0.29, width: 0.04, z: 2, shade: 0.86 },
    { side: 1, span: 0.19, rise: 0.028, drop: 0.267, width: 0.043, z: 2, shade: 0.91 }
  ];

  const fronds = layout.map((entry, index) => {
    const spec = {
      ...entry,
      span: entry.span * rng.range(0.85, 1.11),
      rise: entry.rise * rng.range(0.84, 1.18),
      drop: entry.drop * rng.range(0.82, 1.14),
      width: entry.width * rng.range(0.84, 1.12),
      palette: rng.int(0, PALM_PALETTES.length - 1)
    };

    return makeFrond(
      hash32(seed ^ (index + 1) * 0x312f),
      height,
      spec,
      index
    );
  });

  const fruit = [];

  for (let i = 0; i < rng.int(5, 8); i++) {
    const angle = rng.range(0, TAU);
    const distance = height * rng.range(0.008, 0.035);

    fruit.push({
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance * 0.56 + height * 0.021,
      rx: height * rng.range(0.011, 0.018),
      ry: height * rng.range(0.014, 0.024),
      angle: rng.range(-0.48, 0.48),
      color: rng.pick(['#bb7331', '#8e6030', '#a28d37', '#ce8d36'])
    });
  }

  return {
    seed,
    height,
    lean,
    curve,
    segmentCount,
    segments,
    fronds,
    fruit,
    rootRadius: trunkRadius(0, height, seed),
    crownRadius: height * 0.033,
    top: trunkPoint(1, height, lean, curve),
    windPhase: rng.range(0, TAU),
    windScale: rng.range(0.84, 1.18)
  };
}

function trunkEdge(point, radius, side) {
  return {
    x: point.x + point.nx * radius * side,
    y: point.y + point.ny * radius * side
  };
}

function paintTrunk(ctx, geometry, lean, quality) {
  const h = geometry.height;
  const curve = geometry.curve;
  const seed = geometry.seed;

  const leftEdge = [];
  const rightEdge = [];

  const n = geometry.segmentCount;

  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const point = trunkPoint(t, h, lean, curve);
    const radius = trunkRadius(t, h, seed);

    leftEdge.push(trunkEdge(point, radius, -1));
    rightEdge.push(trunkEdge(point, radius, 1));
  }

  const hull = polygonPath([
    ...leftEdge,
    ...rightEdge.slice().reverse()
  ]);

  paintPath(
    ctx,
    hull,
    linear(ctx, -h * 0.038, 0, h * 0.035, -h, [
      '#3f1c30',
      '#815035',
      '#9c683b',
      '#6a3c33',
      '#392136'
    ]),
    '#25142c',
    clamp(h * 0.0049, 0.68, 1.65)
  );

  for (let i = 0; i < n; i++) {
    const segment = geometry.segments[i];
    const t0 = segment.t0;
    const t1 = segment.t1;

    const a = trunkPoint(t0, h, lean, curve);
    const b = trunkPoint(t1, h, lean, curve);

    const r0 = trunkRadius(t0, h, seed) * segment.widthScale;
    const r1 = trunkRadius(t1, h, seed);

    const bottomLeft = trunkEdge(a, r0, -1);
    const bottomRight = trunkEdge(a, r0, 1);
    const topLeft = trunkEdge(b, r1, -1);
    const topRight = trunkEdge(b, r1, 1);

    const unit = h / n;
    const notch = segment.notch * r1;

    const bark = new Path2D();

    bark.moveTo(bottomLeft.x, bottomLeft.y);

    bark.quadraticCurveTo(
      a.x - r0 * 1.08,
      a.y - unit * 0.52,
      topLeft.x,
      topLeft.y
    );

    bark.quadraticCurveTo(
      b.x + notch,
      b.y + unit * segment.lip,
      topRight.x,
      topRight.y
    );

    bark.quadraticCurveTo(
      a.x + r0 * 1.05,
      a.y - unit * 0.45,
      bottomRight.x,
      bottomRight.y
    );

    bark.quadraticCurveTo(
      a.x - notch * 0.56,
      a.y + unit * segment.lip,
      bottomLeft.x,
      bottomLeft.y
    );

    bark.closePath();

    const warmth = saturate(
      0.35 + segment.shade + t0 * 0.17
    );

    const face = mixColor('#895033', '#d69950', warmth);

    const gradient = linear(
      ctx,
      lerp(topLeft.x, bottomLeft.x, 0.5),
      lerp(topLeft.y, bottomLeft.y, 0.5),
      lerp(topRight.x, bottomRight.x, 0.5),
      lerp(topRight.y, bottomRight.y, 0.5),
      [
        [0, '#3c1b2d'],
        [0.085, '#814631'],
        [0.24, '#daa25f'],
        [0.38, face],
        [0.61, '#885035'],
        [0.82, '#522936'],
        [0.97, '#331b31'],
        [1, '#755169']
      ]
    );

    paintPath(ctx, bark, gradient, '#3e2030', 0.56);

    const ring = new Path2D();

    ring.moveTo(topLeft.x, topLeft.y);
    ring.quadraticCurveTo(
      b.x + notch,
      b.y + unit * segment.lip,
      topRight.x,
      topRight.y
    );

    stroke(ctx, ring, '#35172c', clamp(unit * 0.122, 0.65, 1.55));

    ctx.save();
    ctx.translate(0, 0.68);

    stroke(
      ctx,
      ring,
      alphaColor('#edbd76', 0.79),
      clamp(unit * 0.066, 0.43, 0.96)
    );

    ctx.restore();

    if (quality >= 1) {
      const scarX = b.x + notch * 0.6;

      line(
        ctx,
        topLeft.x + r1 * 0.23,
        topLeft.y + unit * 0.16,
        scarX,
        b.y + unit * 0.53,
        '#5a2b2bb8',
        0.71
      );

      line(
        ctx,
        scarX,
        b.y + unit * 0.53,
        topRight.x - r1 * 0.21,
        topRight.y + unit * 0.19,
        '#edb4689a',
        0.55
      );

      if (segment.scar && quality >= 2) {
        const side = segment.scarSide;

        const p = trunkPoint(
          lerp(t0, t1, 0.42),
          h,
          lean,
          curve
        );

        const sx = p.x + side * r0 * 0.21;
        const sy = p.y;

        const scar = polygonPath([
          [sx - r0 * 0.28, sy - unit * 0.13],
          [sx + r0 * 0.13, sy - unit * 0.23],
          [sx + r0 * 0.27, sy + unit * 0.05],
          [sx, sy + unit * 0.18]
        ]);

        paintPath(
          ctx,
          scar,
          '#54283ab7',
          '#e2a35c80',
          0.39
        );
      }
    }

    if (quality >= 3 && i % 3 !== 1) {
      line(
        ctx,
        topLeft.x + r1 * 0.32,
        topLeft.y + unit * 0.16,
        bottomLeft.x + r0 * 0.31,
        bottomLeft.y - unit * 0.13,
        '#fed4838a',
        0.51
      );
    }
  }

  const root = geometry.rootRadius;

  for (let i = -3; i <= 3; i++) {
    const x = root * i * 0.43;
    const offset = Math.abs(i) * 0.08;

    const rootShape = new Path2D();

    rootShape.moveTo(x * 0.32, -root * 2.3);

    rootShape.quadraticCurveTo(
      x * 0.59,
      -root * 0.64,
      x * 1.45,
      root * 0.19
    );

    rootShape.lineTo(x * 1.54 + root * 0.45, root * 0.1);

    rootShape.quadraticCurveTo(
      x * 0.65 + root * 0.29,
      -root * 0.94,
      x * 0.32 + root * 0.15,
      -root * (2.25 - offset)
    );

    rootShape.closePath();

    paintPath(
      ctx,
      rootShape,
      linear(ctx, x, -root * 2.2, x, 0, [
        '#945630',
        '#60312e',
        '#391b30'
      ]),
      '#361a2c',
      0.55
    );
  }

  const top = trunkPoint(1, h, lean, curve);

  const crownStem = ellipsePath(
    top.x,
    top.y + h * 0.018,
    h * 0.024,
    h * 0.05,
    lean * 0.58
  );

  airbrush(
    ctx,
    crownStem,
    [
      top.x - h * 0.024,
      top.y - h * 0.032,
      h * 0.048,
      h * 0.1
    ],
    ['#26233a', '#3e4930', '#6c7135', '#9e9c43', '#dbcd73'],
    {
      reflection: 0.09,
      bounce: 0.14,
      shade: 0.37
    }
  );

  stroke(ctx, crownStem, '#382037', 0.68);
}

function makeLeafPath(leaf, bend = 0) {
  const { root, mid, tip, normal, width } = leaf;

  const tx = tip.x + bend * leaf.t;
  const ty = tip.y + bend * 0.27;

  const path = new Path2D();

  path.moveTo(root.x, root.y);

  path.quadraticCurveTo(
    mid.x + normal.x * width * 0.91,
    mid.y + normal.y * width * 0.91,
    tx,
    ty
  );

  path.quadraticCurveTo(
    mid.x - normal.x * width * 0.59,
    mid.y - normal.y * width * 0.59,
    root.x,
    root.y
  );

  path.closePath();

  return path;
}

function paintFrond(ctx, frond, quality, light = {}) {
  const colors = PALM_PALETTES[
    frond.paletteIndex % PALM_PALETTES.length
  ];

  const shade = clamp(
    frond.shade * (light.intensity ?? 1),
    0.35,
    1.35
  );

  const warm = clamp(light.warmth ?? 0, 0, 1);

  const dark = mixColor(colors.dark, '#1a1032', 0.21);
  const middle = mixColor(
    colors.middle,
    colors.light,
    saturate((shade - 0.55) * 1.07)
  );

  const edge = mixColor(
    colors.edge,
    colors.gold,
    warm * 0.76
  );

  const spineWidth = clamp(
    frond.height * 0.0064,
    0.65,
    2.61
  );

  const spine = new Path2D();

  spine.moveTo(frond.start.x, frond.start.y);
  spine.bezierCurveTo(
    frond.controlA.x,
    frond.controlA.y,
    frond.controlB.x,
    frond.controlB.y,
    frond.end.x,
    frond.end.y
  );

  const body = new Path2D();

  const upper = [];
  const lower = [];

  for (let i = 0; i <= 19; i++) {
    const t = i / 19;
    const point = frondPoint(frond, t);
    const tangent = frondTangent(frond, t);

    const nx = -tangent.y * frond.side;
    const ny = tangent.x * frond.side;

    const width = frond.width *
      Math.pow(Math.max(0, Math.sin(t * Math.PI)), 0.72);

    upper.push({
      x: point.x - nx * width * 0.4,
      y: point.y - ny * width * 0.4
    });

    lower.push({
      x: point.x + nx * width * 0.62,
      y: point.y + ny * width * 0.62
    });
  }

  body.moveTo(upper[0].x, upper[0].y);

  for (let i = 1; i < upper.length; i++) {
    body.lineTo(upper[i].x, upper[i].y);
  }

  for (let i = lower.length - 1; i >= 0; i--) {
    body.lineTo(lower[i].x, lower[i].y);
  }

  body.closePath();

  const rootColor = mixColor(colors.lower, dark, 0.35);

  paintPath(
    ctx,
    body,
    linear(
      ctx,
      0,
      0,
      frond.end.x,
      frond.end.y,
      [
        [0, rootColor],
        [0.37, middle],
        [0.72, colors.lower],
        [1, dark]
      ]
    )
  );

  const leaves = frond.leaves;

  for (let pass = 0; pass < 2; pass++) {
    const side = pass === 0 ? 1 : -1;

    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i];

      if (leaf.side !== side) continue;

      if (
        quality === 0 &&
        i % 4 >= 2 &&
        leaf.t > 0.15
      ) continue;

      const shape = makeLeafPath(leaf);
      const { root, tip, mid, normal, width } = leaf;

      const intensity = saturate(
        (side === -1 ? 0.7 : 0.4) +
        leaf.variation +
        (shade - 0.8) * 0.56
      );

      const pigment = mixColor(
        colors.lower,
        colors.light,
        intensity
      );

      const tipColor = mixColor(
        colors.middle,
        edge,
        saturate(leaf.shine * 0.57 + intensity * 0.29)
      );

      const finish = quality >= 1
        ? linear(
            ctx,
            root.x,
            root.y,
            tip.x,
            tip.y,
            [
              [0, side === 1 ? colors.dark : colors.lower],
              [0.24, pigment],
              [0.65, mixColor(pigment, tipColor, 0.34)],
              [0.92, tipColor],
              [1, colors.spine]
            ]
          )
        : pigment;

      paintPath(
        ctx,
        shape,
        finish,
        alphaColor(dark, 0.65),
        quality >= 2 ? 0.36 : 0.44
      );

      if (
        quality >= 2 &&
        leaf.width > 0.73 &&
        leaf.t < 0.96
      ) {
        const glint = new Path2D();

        glint.moveTo(
          root.x + normal.x * width * 0.12,
          root.y + normal.y * width * 0.12
        );

        glint.quadraticCurveTo(
          mid.x + normal.x * width * 0.69,
          mid.y + normal.y * width * 0.69,
          tip.x,
          tip.y
        );

        stroke(
          ctx,
          glint,
          alphaColor(
            edge,
            (side === -1 ? 0.59 : 0.36) * leaf.shine
          ),
          clamp(width * 0.16, 0.22, 0.64)
        );

        if (quality >= 3 && width > 1.24) {
          const vein = new Path2D();

          vein.moveTo(root.x, root.y);
          vein.quadraticCurveTo(
            mid.x,
            mid.y,
            lerp(mid.x, tip.x, 0.87),
            lerp(mid.y, tip.y, 0.87)
          );

          stroke(
            ctx,
            vein,
            alphaColor(colors.spine, 0.34),
            0.31
          );
        }
      }

      if (quality >= 2 && leaf.split && leaf.t > 0.38) {
        const split = new Path2D();

        split.moveTo(tip.x, tip.y);
        split.quadraticCurveTo(
          lerp(mid.x, tip.x, 0.66) - normal.x * width * 0.11,
          lerp(mid.y, tip.y, 0.66) - normal.y * width * 0.11,
          mid.x,
          mid.y
        );

        stroke(ctx, split, alphaColor(dark, 0.57), 0.34);
      }
    }
  }

  stroke(ctx, spine, '#112e36', spineWidth * 1.79);

  stroke(
    ctx,
    spine,
    linear(
      ctx,
      0,
      0,
      frond.end.x,
      frond.end.y,
      [
        [0, '#6e763c'],
        [0.28, colors.spine],
        [0.77, mixColor(colors.spine, edge, 0.5)],
        [1, colors.light]
      ]
    ),
    spineWidth
  );

  if (quality >= 1) {
    ctx.save();
    ctx.translate(-0.29, -0.43);

    stroke(
      ctx,
      spine,
      alphaColor(colors.gold, 0.69),
      Math.max(0.26, spineWidth * 0.31)
    );

    ctx.restore();
  }

  if (shade < 0.93) {
    ctx.save();
    ctx.globalAlpha *= (0.93 - shade) * 0.48;
    paintPath(ctx, body, '#111735');
    ctx.restore();
  }
}

function paintPalmFruit(ctx, geometry, quality) {
  for (const fruit of geometry.fruit) {
    const path = ellipsePath(
      fruit.x,
      fruit.y,
      fruit.rx,
      fruit.ry,
      fruit.angle
    );

    const finish = radial(
      ctx,
      fruit.x - fruit.rx * 0.38,
      fruit.y - fruit.ry * 0.45,
      0,
      fruit.x,
      fruit.y,
      fruit.ry * 1.1,
      [
        [0, '#f3cf70'],
        [0.35, fruit.color],
        [0.76, '#75412c'],
        [1, '#342032']
      ]
    );

    paintPath(ctx, path, finish, '#271930', 0.68);

    if (quality >= 2) {
      rim(
        ctx,
        path,
        '#e5b857',
        0.75,
        { x: 0.4, y: 0.54 }
      );
    }
  }
}

function platformStyle(platform) {
  const material =
    platform.material ??
    PLATFORM_PATHS[platform.pathId ?? platform.id]?.material ??
    'ivory';

  return PLATFORM_FINISHES[material] ?? PLATFORM_FINISHES.ivory;
}

function paintHazardStripe(ctx, bounds, style, pitch = 12) {
  const x = bounds.x;
  const y = bounds.y;
  const w = bounds.width;
  const h = bounds.height;

  if (w <= 0 || h <= 0) return;

  const lane = roundedPath(x, y, w, h, Math.min(1.2, h * 0.2));

  paintPath(ctx, lane, style.dark, style.shadow, 0.61);

  ctx.save();
  ctx.clip(lane);

  for (let sx = x - h - pitch; sx < x + w + pitch; sx += pitch) {
    const stripe = polygonPath([
      [sx, y + h],
      [sx + pitch * 0.48, y + h],
      [sx + pitch * 0.48 + h * 0.71, y],
      [sx + h * 0.71, y]
    ]);

    paintPath(
      ctx,
      stripe,
      linear(ctx, 0, y, 0, y + h, [
        '#ffeda1',
        style.stripe,
        '#c57620'
      ])
    );
  }

  ctx.restore();

  line(ctx, x, y, x + w, y, style.edge, 0.48);
  line(ctx, x, y + h, x + w, y + h, style.dark, 0.69);
}

function paintBolt(ctx, x, y, radius, style) {
  const bolt = ellipsePath(x, y, radius, radius);

  paintPath(
    ctx,
    bolt,
    radial(
      ctx,
      x - radius * 0.3,
      y - radius * 0.4,
      0,
      x,
      y,
      radius,
      [
        style.edge,
        style.face,
        style.shade,
        style.shadow
      ]
    ),
    style.dark,
    0.46
  );

  if (radius > 1.1) {
    line(
      ctx,
      x - radius * 0.48,
      y + radius * 0.09,
      x + radius * 0.43,
      y - radius * 0.15,
      style.shadow,
      0.54
    );
  }
}

function paintDeck(ctx, spec, width, height, quality, moving) {
  const style = platformStyle(spec);

  const w = width;
  const h = height;

  const left = -w * 0.5;
  const right = w * 0.5;
  const bevel = clamp(h * 0.18, 1.8, 7.2);

  if (moving) {
    const carrier = polygonPath([
      [left + w * 0.1, h * 0.63],
      [right - w * 0.1, h * 0.63],
      [right - w * 0.17, h * 1.19],
      [right - w * 0.31, h * 1.34],
      [left + w * 0.31, h * 1.34],
      [left + w * 0.17, h * 1.19]
    ]);

    paintPath(
      ctx,
      carrier,
      linear(ctx, 0, h * 0.58, 0, h * 1.34, [
        style.shadow,
        style.recess,
        '#181830',
        style.shadow
      ]),
      style.dark,
      1.1
    );

    for (const side of [-1, 1]) {
      const cx = side * w * 0.29;
      const engineWidth = clamp(w * 0.17, 16, 40);
      const engineHeight = h * 0.76;

      const mount = roundedPath(
        cx - engineWidth * 0.5,
        h * 0.75,
        engineWidth,
        engineHeight,
        engineHeight * 0.26
      );

      paintPath(
        ctx,
        mount,
        linear(
          ctx,
          cx - engineWidth * 0.5,
          0,
          cx + engineWidth * 0.5,
          0,
          [
            style.dark,
            style.shade,
            style.lit,
            style.face,
            style.shadow,
            style.dark
          ]
        ),
        style.dark,
        0.86
      );

      const nozzle = roundedPath(
        cx - engineWidth * 0.38,
        h * 1.31,
        engineWidth * 0.76,
        h * 0.29,
        1.6
      );

      metal(
        ctx,
        nozzle,
        [
          cx - engineWidth * 0.38,
          h * 1.31,
          engineWidth * 0.76,
          h * 0.29
        ],
        'darkChrome'
      );

      line(
        ctx,
        cx - engineWidth * 0.27,
        h * 1.55,
        cx + engineWidth * 0.27,
        h * 1.55,
        style.lamp,
        1.17
      );

      if (quality >= 2) {
        for (let i = -2; i <= 2; i++) {
          const x = cx + i * engineWidth * 0.13;

          line(
            ctx,
            x,
            h * 0.93,
            x,
            h * 1.24,
            style.dark,
            0.77
          );
        }
      }
    }
  }

  const body = new Path2D();

  body.moveTo(left + bevel, 0);
  body.lineTo(right - bevel, 0);
  body.lineTo(right, bevel);
  body.lineTo(right - bevel * 0.33, h * 0.73);
  body.lineTo(right - bevel * 1.8, h);
  body.lineTo(left + bevel * 1.8, h);
  body.lineTo(left + bevel * 0.33, h * 0.73);
  body.lineTo(left, bevel);
  body.closePath();

  paintPath(
    ctx,
    body,
    linear(ctx, 0, 0, 0, h, [
      [0, style.edge],
      [0.07, style.lit],
      [0.21, style.face],
      [0.36, style.shade],
      [0.62, style.shadow],
      [0.83, style.recess],
      [1, style.dark]
    ]),
    style.dark,
    1.1
  );

  const topPlate = roundedPath(
    left + 1,
    0,
    w - 2,
    h * 0.23,
    Math.min(2.5, h * 0.08)
  );

  paintPath(
    ctx,
    topPlate,
    linear(ctx, left, 0, right, 0, [
      style.shade,
      style.face,
      style.edge,
      style.lit,
      style.face,
      style.shade
    ]),
    style.shadow,
    0.57
  );

  line(
    ctx,
    left + 3,
    0.24,
    right - 3,
    0.24,
    style.edge,
    1.32
  );

  const lipY = h * 0.24;

  line(
    ctx,
    left + 2,
    lipY,
    right - 2,
    lipY,
    style.dark,
    1.1
  );

  line(
    ctx,
    left + 2,
    lipY + 0.92,
    right - 2,
    lipY + 0.92,
    style.lit,
    0.58
  );

  const panels = clamp(
    Math.floor(w / 28),
    2,
    16
  );

  const margin = clamp(w * 0.068, 6, 14);
  const panelW = (w - margin * 2) / panels;

  for (let i = 0; i < panels; i++) {
    const x = left + margin + panelW * i;
    const y = h * 0.365;

    const inset = roundedPath(
      x + 1.1,
      y,
      Math.max(1, panelW - 2.2),
      h * 0.383,
      1.3
    );

    paintPath(
      ctx,
      inset,
      linear(ctx, 0, y, 0, y + h * 0.383, [
        style.recess,
        style.dark,
        style.shadow
      ]),
      style.shade,
      0.64
    );

    if (i % 3 === 1 || panels <= 3) {
      paintHazardStripe(
        ctx,
        {
          x: x + 2.3,
          y: y + 1.1,
          width: Math.max(1, panelW - 4.6),
          height: Math.max(1.4, h * 0.29)
        },
        style,
        8.2
      );
    } else {
      const ribs = quality >= 2 ? 5 : 3;

      for (let j = 0; j < ribs; j++) {
        const sx =
          x + 3.2 +
          (panelW - 6.4) * (j + 0.5) / ribs;

        line(
          ctx,
          sx,
          y + 1.55,
          sx,
          y + h * 0.31,
          i % 2 === 0 ? style.shade : style.face,
          0.89
        );

        if (quality >= 2) {
          line(
            ctx,
            sx + 0.7,
            y + 1.55,
            sx + 0.7,
            y + h * 0.31,
            style.dark,
            0.51
          );
        }
      }
    }
  }

  const rail = roundedPath(
    left + 6,
    h * 0.8,
    w - 12,
    h * 0.084,
    0.85
  );

  paintPath(
    ctx,
    rail,
    linear(ctx, 0, h * 0.8, 0, h * 0.884, [
      style.shade,
      style.face,
      style.recess
    ]),
    style.dark,
    0.46
  );

  for (const side of [-1, 1]) {
    const x = side * (w * 0.5 - margin * 0.48);

    const cap = roundedPath(
      x - margin * 0.35,
      h * 0.19,
      margin * 0.7,
      h * 0.54,
      1.5
    );

    paintPath(
      ctx,
      cap,
      linear(ctx, x - margin * 0.35, 0, x + margin * 0.35, 0, [
        style.shadow,
        style.lit,
        style.face,
        style.shadow
      ]),
      style.dark,
      0.54
    );

    paintBolt(ctx, x, h * 0.32, 1.12, style);
    paintBolt(ctx, x, h * 0.61, 1.12, style);
  }

  if (quality >= 2) {
    for (let i = 1; i < panels; i++) {
      const x = left + margin + panelW * i;

      line(ctx, x, 0.7, x, h * 0.226, style.shadow, 0.63);
      line(ctx, x + 0.7, 0.7, x + 0.7, h * 0.226, style.edge, 0.43);
    }
  }
}

function paintFacade(ctx, spec, width, height, quality) {
  const style = platformStyle(spec);

  const w = width;
  const h = height;
  const left = -w * 0.5;
  const right = w * 0.5;

  const deckHeight = clamp(
    spec.deckHeight ?? Math.min(spec.height ?? 28, 26),
    9,
    30
  );

  const top = deckHeight * 0.64;

  if (h <= top) {
    paintDeck(ctx, spec, w, Math.max(5, h), quality, false);
    return;
  }

  const body = roundedPath(
    left + 1,
    top,
    w - 2,
    h - top,
    [0, 0, 2.5, 2.5]
  );

  paintPath(
    ctx,
    body,
    linear(ctx, left, top, right, top, [
      [0, style.dark],
      [0.04, style.shadow],
      [0.13, style.shade],
      [0.28, style.face],
      [0.44, style.shade],
      [0.79, style.shadow],
      [0.95, style.recess],
      [1, style.dark]
    ]),
    style.dark,
    1
  );

  ctx.save();
  ctx.clip(body);

  const sections = clamp(Math.floor(w / 44), 2, 15);
  const pitch = w / sections;
  const serviceHeight = Math.max(5, h - top - 16);

  for (let i = 0; i < sections; i++) {
    const x = left + pitch * i;
    const insetWidth = pitch * 0.68;
    const insetLeft = x + pitch * 0.16;
    const insetY = top + 9;

    const bay = roundedPath(
      insetLeft,
      insetY,
      insetWidth,
      serviceHeight,
      Math.min(4, insetWidth * 0.13)
    );

    paintPath(
      ctx,
      bay,
      linear(
        ctx,
        insetLeft,
        insetY,
        insetLeft + insetWidth,
        insetY,
        [
          style.dark,
          style.recess,
          style.shadow,
          style.recess,
          style.dark
        ]
      ),
      style.shade,
      0.83
    );

    const ventCount = clamp(
      Math.floor(serviceHeight / 8.5),
      2,
      quality >= 2 ? 25 : 13
    );

    for (let j = 0; j < ventCount; j++) {
      const y = insetY + 4 +
        (serviceHeight - 8) * (j + 0.5) / ventCount;

      line(
        ctx,
        insetLeft + 2.5,
        y,
        insetLeft + insetWidth - 2.5,
        y,
        j % 5 === 1 ? style.shade : style.shadow,
        1.2
      );

      if (quality >= 2) {
        line(
          ctx,
          insetLeft + 2.5,
          y + 1.1,
          insetLeft + insetWidth - 2.5,
          y + 1.1,
          style.dark,
          0.78
        );
      }
    }

    const columnW = clamp(pitch * 0.115, 2.2, 7);

    const column = roundedPath(
      x - columnW * 0.5,
      top,
      columnW,
      h - top + 3,
      0.8
    );

    paintPath(
      ctx,
      column,
      linear(
        ctx,
        x - columnW * 0.5,
        0,
        x + columnW * 0.5,
        0,
        [
          style.recess,
          style.shade,
          style.lit,
          style.shade,
          style.shadow
        ]
      ),
      style.dark,
      0.56
    );

    if (i % 2 === 0 && serviceHeight > 22) {
      const panelY = insetY + serviceHeight * 0.19;

      const panel = roundedPath(
        insetLeft + insetWidth * 0.12,
        panelY,
        insetWidth * 0.76,
        8.3,
        1.6
      );

      paintPath(
        ctx,
        panel,
        style.dark,
        style.shade,
        0.63
      );

      for (let k = 0; k < 3; k++) {
        const px = insetLeft + insetWidth * (0.27 + k * 0.22);

        paintPath(
          ctx,
          ellipsePath(px, panelY + 4.1, 1.04, 1.04),
          k === 0 ? style.lamp : k === 1 ? style.stripe : style.shadow
        );
      }
    }
  }

  const bandInterval = 52;

  for (let y = top + 37; y < h; y += bandInterval) {
    const band = roundedPath(left, y, w, 5.8, 0.6);

    paintPath(
      ctx,
      band,
      linear(ctx, 0, y, 0, y + 5.8, [
        style.lit,
        style.shade,
        style.shadow,
        style.dark
      ]),
      style.dark,
      0.53
    );

    if (quality >= 2) {
      for (let i = 0; i < sections; i++) {
        const x = left + pitch * (i + 0.5);

        paintBolt(ctx, x, y + 2.7, 0.85, style);
      }
    }
  }

  ctx.fillStyle = linear(ctx, 0, top, 0, h, [
    [0, '#160c3348'],
    [0.18, '#33174b0d'],
    [0.63, '#140e2f42'],
    [1, '#0c0928aa']
  ]);

  ctx.fillRect(left, top, w, h - top);
  ctx.restore();

  paintDeck(ctx, spec, w, deckHeight, quality, false);

  const sideWidth = clamp(w * 0.034, 3.8, 9);

  for (const side of [-1, 1]) {
    const x = side * (w * 0.5 - sideWidth * 0.52);

    const cover = roundedPath(
      x - sideWidth * 0.5,
      deckHeight * 0.68,
      sideWidth,
      h - deckHeight * 0.68,
      1.4
    );

    paintPath(
      ctx,
      cover,
      linear(
        ctx,
        x - sideWidth * 0.5,
        0,
        x + sideWidth * 0.5,
        0,
        [
          style.dark,
          style.face,
          style.shade,
          style.shadow
        ]
      ),
      style.dark,
      0.67
    );

    if (spec.lightStrip || spec.kind === 'step') {
      line(
        ctx,
        x - side * 0.4,
        deckHeight + 2,
        x - side * 0.4,
        h - 4,
        alphaColor(style.lamp, 0.68),
        0.78
      );
    }
  }
}

function paintThruster(ctx, x, y, width, time, style, intensity, seed) {
  if (intensity <= 0.001) return;

  const pulse = 0.81 +
    Math.sin(time * 23.4 + seed) * 0.11 +
    Math.sin(time * 39.2 + seed * 0.73) * 0.08;

  const length = width * (0.77 + intensity * 0.84) * pulse;
  const half = width * 0.5;

  ctx.save();
  ctx.translate(x, y);

  const plume = new Path2D();

  plume.moveTo(-half, 0);

  plume.bezierCurveTo(
    -half * 1.04,
    length * 0.32,
    -half * 0.36,
    length * 0.66,
    0,
    length
  );

  plume.bezierCurveTo(
    half * 0.41,
    length * 0.64,
    half,
    length * 0.23,
    half,
    0
  );

  plume.closePath();

  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= saturate(0.42 + intensity * 0.42);

  paintPath(
    ctx,
    plume,
    linear(ctx, 0, 0, 0, length, [
      [0, '#f2ffffeb'],
      [0.16, alphaColor(style.lamp, 0.89)],
      [0.52, alphaColor(style.exhaust, 0.45)],
      [1, alphaColor(style.exhaust, 0)]
    ])
  );

  wash(
    ctx,
    0,
    length * 0.14,
    width * 1.27,
    length * 0.85,
    style.exhaust,
    0.33 * intensity
  );

  ctx.restore();
}

function paintPylon(ctx, spec, quality) {
  const seed = seedOf(spec);
  const rng = createRng(seed);
  const h = Math.max(15, spec.height ?? 142);
  const w = Math.max(6, spec.width ?? h * 0.16);

  const style = platformStyle(spec);

  const footingHeight = h * 0.105;
  const mastWidth = w * 0.39;

  const mast = polygonPath([
    [-w * 0.43, -footingHeight],
    [-mastWidth * 0.46, -h * 0.82],
    [-mastWidth * 0.31, -h * 0.96],
    [mastWidth * 0.35, -h * 0.96],
    [mastWidth * 0.55, -h * 0.82],
    [w * 0.45, -footingHeight]
  ]);

  paintPath(
    ctx,
    mast,
    linear(ctx, -w * 0.44, 0, w * 0.44, 0, [
      style.dark,
      style.shadow,
      style.face,
      style.lit,
      style.shade,
      style.shadow,
      style.dark
    ]),
    style.dark,
    0.89
  );

  const recess = roundedPath(
    -mastWidth * 0.24,
    -h * 0.79,
    mastWidth * 0.48,
    h * 0.55,
    1.1
  );

  paintPath(ctx, recess, style.recess, style.face, 0.49);

  const rails = quality >= 2 ? 9 : 5;

  for (let i = 0; i < rails; i++) {
    const t = i / Math.max(1, rails - 1);
    const y = -h * (0.28 + 0.47 * t);
    const radius = lerp(w * 0.36, w * 0.22, t);

    const collar = roundedPath(
      -radius,
      y,
      radius * 2,
      clamp(h * 0.023, 1.3, 4.2),
      0.65
    );

    paintPath(
      ctx,
      collar,
      linear(ctx, -radius, y, radius, y, [
        style.shadow,
        style.face,
        style.lit,
        style.shade,
        style.shadow
      ]),
      style.dark,
      0.46
    );
  }

  const armY = -h * 0.835;

  const arm = roundedPath(
    -w * 0.71,
    armY,
    w * 1.42,
    h * 0.043,
    1.55
  );

  metal(
    ctx,
    arm,
    [-w * 0.71, armY, w * 1.42, h * 0.043],
    'brass'
  );

  for (const sign of [-1, 1]) {
    const x = sign * w * 0.57;

    const insulator = roundedPath(
      x - w * 0.12,
      armY - h * 0.053,
      w * 0.24,
      h * 0.062,
      1.2
    );

    paintPath(
      ctx,
      insulator,
      linear(
        ctx,
        x - w * 0.12,
        0,
        x + w * 0.12,
        0,
        [
          '#35244a',
          '#c0b3dc',
          '#fff3d9',
          '#67568d'
        ]
      ),
      style.dark,
      0.52
    );

    for (let i = 0; i < 3; i++) {
      const y = armY - h * (0.011 + i * 0.014);

      line(
        ctx,
        x - w * 0.14,
        y,
        x + w * 0.14,
        y,
        style.shadow,
        0.62
      );
    }

    const brace = new Path2D();

    brace.moveTo(x, armY + h * 0.042);
    brace.lineTo(sign * mastWidth * 0.37, armY + h * 0.16);

    stroke(ctx, brace, style.dark, 2.8);
    stroke(ctx, brace, style.shade, 1.6);
  }

  const lampRadius = clamp(w * 0.19, 2.2, 6.5);

  const dome = ellipsePath(
    0,
    -h * 0.945,
    lampRadius,
    lampRadius * 1.32
  );

  paintPath(
    ctx,
    dome,
    radial(
      ctx,
      -lampRadius * 0.35,
      -h * 0.945 - lampRadius * 0.43,
      0,
      0,
      -h * 0.945,
      lampRadius * 1.32,
      [
        '#fffbc1',
        '#ffb22a',
        '#e45817',
        '#8c2637'
      ]
    ),
    style.dark,
    0.86
  );

  const foot = roundedPath(
    -w * 0.61,
    -footingHeight,
    w * 1.22,
    footingHeight,
    2.1
  );

  paintPath(
    ctx,
    foot,
    linear(ctx, 0, -footingHeight, 0, 0, [
      style.edge,
      style.face,
      style.shade,
      style.shadow,
      style.dark
    ]),
    style.dark,
    0.95
  );

  if (quality >= 1) {
    paintHazardStripe(
      ctx,
      {
        x: -w * 0.48,
        y: -footingHeight * 0.68,
        width: w * 0.96,
        height: footingHeight * 0.39
      },
      style,
      6.2
    );
  }

  if (quality >= 2 && rng.chance(0.72)) {
    line(ctx, 0, -h, 0, -h * 0.966, style.edge, 0.59);
  }
}

function paintVent(ctx, spec, quality) {
  const style = platformStyle(spec);
  const width = Math.max(10, spec.width ?? 56);
  const height = Math.max(6, spec.height ?? 21);

  const rx = width * 0.5;
  const ry = clamp(width * 0.115, 2, height * 0.32);

  const casing = roundedPath(
    -rx,
    -height * 0.75,
    width,
    height * 0.75,
    [3, 3, 1.6, 1.6]
  );

  paintPath(
    ctx,
    casing,
    linear(ctx, -rx, 0, rx, 0, [
      style.shadow,
      style.face,
      style.lit,
      style.shade,
      style.shadow,
      style.dark
    ]),
    style.dark,
    0.85
  );

  const top = ellipsePath(0, -height * 0.75, rx, ry);

  paintPath(
    ctx,
    top,
    linear(ctx, -rx, -height, rx, -height * 0.5, [
      style.shadow,
      style.edge,
      style.face,
      style.shade,
      style.shadow
    ]),
    style.dark,
    0.87
  );

  const opening = ellipsePath(
    0,
    -height * 0.75,
    rx * 0.81,
    ry * 0.72
  );

  paintPath(ctx, opening, '#15112f', style.shadow, 0.77);

  ctx.save();
  ctx.clip(opening);

  const blades = quality >= 2 ? 10 : 6;

  for (let i = 0; i < blades; i++) {
    const x = -rx * 0.8 + rx * 1.6 * (i + 0.5) / blades;

    line(
      ctx,
      x - 1.5,
      -height * 0.75 - ry,
      x + 1.5,
      -height * 0.75 + ry,
      i % 3 === 0 ? style.shade : style.shadow,
      Math.max(0.78, width * 0.018)
    );
  }

  ctx.restore();

  const slitWidth = width * 0.75;
  const slit = roundedPath(
    -slitWidth * 0.5,
    -height * 0.35,
    slitWidth,
    Math.max(1.3, height * 0.14),
    0.81
  );

  paintPath(
    ctx,
    slit,
    '#291539',
    style.shade,
    0.58
  );

  if (quality >= 1) {
    line(
      ctx,
      -slitWidth * 0.43,
      -height * 0.28,
      slitWidth * 0.43,
      -height * 0.28,
      '#fb8337',
      0.79
    );
  }
}

function paintMechanicalFlower(ctx, spec, quality) {
  const h = Math.max(12, spec.height ?? 43);
  const w = Math.max(9, spec.width ?? 31);
  const rng = createRng(seedOf(spec));

  const stem = new Path2D();

  stem.moveTo(0, 0);

  stem.bezierCurveTo(
    -w * 0.16,
    -h * 0.31,
    w * 0.15,
    -h * 0.47,
    0,
    -h * 0.79
  );

  stroke(ctx, stem, '#251934', 3.8);
  stroke(ctx, stem, '#80774a', 2.5);
  stroke(ctx, stem, '#cfbd6a', 0.72);

  const originY = -h * 0.77;
  const count = quality >= 2 ? 9 : 6;

  for (let i = 0; i < count; i++) {
    const angle = i / count * TAU + rng.range(-0.12, 0.12);

    ctx.save();

    ctx.translate(0, originY);
    ctx.rotate(angle);

    const length = w * rng.range(0.29, 0.47);
    const width = w * rng.range(0.055, 0.11);

    const petal = new Path2D();

    petal.moveTo(0, 0);

    petal.bezierCurveTo(
      -width,
      -length * 0.14,
      -width * 1.2,
      -length * 0.76,
      0,
      -length
    );

    petal.bezierCurveTo(
      width * 1.1,
      -length * 0.64,
      width,
      -length * 0.17,
      0,
      0
    );

    const colors = i % 2 === 0
      ? ['#4b315e', '#9864a4', '#e1a1cd', '#ffd29b']
      : ['#2d3849', '#487c66', '#a7c16a', '#f2d27a'];

    paintPath(
      ctx,
      petal,
      linear(ctx, 0, 0, 0, -length, colors),
      '#291833',
      0.58
    );

    line(
      ctx,
      0,
      -length * 0.13,
      0,
      -length * 0.78,
      '#fff3a783',
      0.45
    );

    ctx.restore();
  }

  const core = ellipsePath(0, originY, w * 0.118, w * 0.108);

  paintPath(
    ctx,
    core,
    radial(ctx, -1, originY - 1, 0, 0, originY, w * 0.12, [
      '#fff7b9',
      '#ffb92f',
      '#ad4d1c',
      '#522337'
    ]),
    '#281634',
    0.73
  );
}

function paintCableSocket(ctx, x, y, radius) {
  const socket = ellipsePath(x, y, radius, radius);

  paintPath(
    ctx,
    socket,
    radial(
      ctx,
      x - radius * 0.37,
      y - radius * 0.41,
      0,
      x,
      y,
      radius,
      [
        '#fff4c6',
        '#d7b56f',
        '#896447',
        '#352442'
      ]
    ),
    '#231530',
    0.58
  );
}

function paintTransit(ctx, spec, quality) {
  const w = spec.width;
  const h = spec.height;

  const hull = new Path2D();

  hull.moveTo(-w * 0.51, h * 0.06);
  hull.lineTo(-w * 0.39, -h * 0.37);

  hull.quadraticCurveTo(
    -w * 0.17,
    -h * 0.53,
    w * 0.17,
    -h * 0.42
  );

  hull.lineTo(w * 0.36, -h * 0.29);

  hull.quadraticCurveTo(
    w * 0.59,
    -h * 0.07,
    w * 0.46,
    h * 0.15
  );

  hull.lineTo(w * 0.25, h * 0.37);
  hull.lineTo(-w * 0.29, h * 0.39);
  hull.closePath();

  paintPath(
    ctx,
    hull,
    linear(ctx, 0, -h * 0.47, 0, h * 0.43, [
      '#fff7db',
      '#d4cde1',
      '#9689bd',
      '#50416e',
      '#302451'
    ]),
    '#332454',
    0.65
  );

  const glass = roundedPath(
    -w * 0.27,
    -h * 0.31,
    w * 0.55,
    h * 0.29,
    h * 0.09
  );

  paintPath(
    ctx,
    glass,
    linear(ctx, 0, -h * 0.31, 0, -h * 0.02, [
      '#392453',
      '#985046',
      '#ffb34d'
    ]),
    '#44305a',
    0.39
  );

  const panes = quality >= 2 ? 6 : 3;

  for (let i = 1; i < panes; i++) {
    const x = -w * 0.27 + w * 0.55 * i / panes;

    line(
      ctx,
      x,
      -h * 0.31,
      x,
      -h * 0.02,
      '#574169',
      0.49
    );
  }

  line(
    ctx,
    -w * 0.29,
    h * 0.17,
    w * 0.34,
    h * 0.17,
    '#fff4b5',
    0.62
  );

  paintPath(
    ctx,
    ellipsePath(w * 0.43, h * 0.03, 1.25, 0.76),
    '#fff5b5'
  );

  paintPath(
    ctx,
    ellipsePath(-w * 0.43, h * 0.09, 1.25, 0.76),
    spec.signal
  );
}

export class SceneryRenderer {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;

    this._prefix = PREFIX;
    this._revision = 0;
    this._palms = new Map();
    this._transit = [];
    this._quality = RENDER.defaultQuality;

    const rng = createRng(RENDER.decorativeSeed ^ 0xa1428);

    for (let i = 0; i < 9; i++) {
      this._transit.push({
        id: `transit-${i}`,
        seed: hash32(0xc9f2 ^ (i * 433)),
        u: rng(),
        v: rng.range(0.48, 0.92),
        speed: rng.range(12, 37),
        direction: rng.sign(),
        depth: rng.range(0.084, 0.26),
        width: rng.range(19, 52),
        height: rng.range(5.4, 11.2),
        phase: rng.range(0, TAU),
        signal: rng.pick(['#ff7142', '#ffcb56', '#74e9ff'])
      });
    }
  }

  _geometry(palm) {
    if (palm.geometry?.fronds) return palm.geometry;

    const seed = seedOf(palm);
    const height = Math.max(24, palm.height ?? 300);
    const key = `${seed}:${height}`;

    let geometry = this._palms.get(key);

    if (!geometry) {
      geometry = makePalmGeometry(seed, height);

      if (this._palms.size >= 144) {
        const oldest = this._palms.keys().next().value;
        this._palms.delete(oldest);
      }

      this._palms.set(key, geometry);
    }

    return geometry;
  }

  _trunkLayer(geometry, lean, scale, quality) {
    const h = geometry.height;
    const extent = h * (
      Math.abs(lean) +
      Math.abs(geometry.curve) +
      0.108
    );

    const bounds = {
      left: Math.min(-h * 0.092, h * lean - extent * 0.49),
      right: Math.max(h * 0.092, h * lean + extent * 0.49),
      top: -h * 1.047,
      bottom: h * 0.029
    };

    const s = quantizedScale(
      bounds.right - bounds.left + 5,
      bounds.bottom - bounds.top + 5,
      scale,
      330000
    );

    const key = [
      PREFIX,
      'trunk',
      geometry.seed,
      geometry.height,
      Math.round(lean * 10000),
      quality,
      Math.round(s * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = makeArtwork(bounds, s, 330000);

      paintTrunk(
        layer.context,
        geometry,
        lean,
        quality
      );

      return layer;
    });
  }

  _frondLayer(frond, scale, quality) {
    const b = frond.bounds;

    const s = quantizedScale(
      b.right - b.left + 5,
      b.bottom - b.top + 5,
      scale,
      115000
    );

    const key = [
      PREFIX,
      'frond',
      frond.seed,
      frond.height,
      frond.index,
      quality,
      Math.round(s * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = makeArtwork(b, s, 115000);

      paintFrond(
        layer.context,
        frond,
        quality,
        { intensity: 1, warmth: 0 }
      );

      return layer;
    });
  }

  _fruitLayer(geometry, scale, quality) {
    const r = geometry.height * 0.083;
    const s = quantizedScale(r * 2, r * 2, scale, 58000);

    const key = [
      PREFIX,
      'crown',
      geometry.seed,
      geometry.height,
      quality,
      Math.round(s * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = makeArtwork(
        {
          left: -r,
          right: r,
          top: -r,
          bottom: r
        },
        s,
        58000
      );

      paintPalmFruit(layer.context, geometry, quality);

      return layer;
    });
  }

  drawLayer(ctx, frame, objects, layer) {
    if (!objects) return;

    const list = Array.isArray(objects)
      ? objects
      : objects.objects ??
        objects.scenery ??
        objects.items ??
        [];

    this._quality = qualityOf(frame);

    const drawables = [];

    for (const object of list) {
      if (!object || object.visible === false) continue;
      if (object.destroyed || object.removed) continue;

      if (
        layer !== undefined &&
        layer !== null &&
        (object.layer ?? LAYERS.REAR_SCENERY) !== layer
      ) continue;

      if (!visible(frame, sceneryBounds(object, frame))) continue;

      drawables.push(object);
    }

    drawables.sort((a, b) =>
      (a.layer ?? LAYERS.REAR_SCENERY) -
        (b.layer ?? LAYERS.REAR_SCENERY) ||
      (a.depth ?? 1) - (b.depth ?? 1) ||
      (a.y ?? 0) - (b.y ?? 0) ||
      (a.x ?? 0) - (b.x ?? 0)
    );

    for (const object of drawables) {
      switch (kindOf(object)) {
        case 'palm':
        case 'tree':
          this.drawPalm(ctx, object, frame);
          break;

        case 'platform':
        case 'ferry':
        case 'step':
        case 'ledge':
        case 'dock':
        case 'summit':
          this.drawPlatform(ctx, object, frame);
          break;

        case 'lift':
          this.drawLift(ctx, object, frame);
          break;

        case 'pylon':
        case 'mast':
        case 'utility':
          this.drawPylon(ctx, object, frame);
          break;

        case 'cable':
        case 'cables':
        case 'wire':
          this.drawCables(ctx, object, frame);
          break;

        case 'ground':
        case 'service':
        case 'arena':
          if (object.material !== 'grid') {
            this.drawPlatform(ctx, object, frame);
          }
          break;

        default:
          this.drawGroundProp(ctx, object, frame);
          break;
      }
    }
  }

  drawPalm(ctx, palm, frame = {}) {
    if (!palm || palm.visible === false) return;

    const geometry = this._geometry(palm);
    const base = architectureBase(palm, frame);

    const quality = qualityOf(frame);
    const time = timeOf(frame);
    const scale = scaleOf(frame) * base.scale;

    const lean = palm.lean ?? geometry.lean;
    const height = geometry.height;

    const weather = frame?.zone?.scenery?.wind ??
      frame?.state?.zone?.scenery?.wind ??
      1;

    const wind = (
      palm.wind ??
      sampleWind(palm.x ?? 0, time, geometry.seed)
    ) * geometry.windScale * weather;

    const gust = noise2(
      (palm.x ?? 0) * 0.003,
      time * 0.76,
      geometry.seed
    );

    const crownShift = height * (
      wind * 0.024 +
      gust * 0.0043
    );

    const trunk = this._trunkLayer(
      geometry,
      lean,
      scale,
      quality
    );

    const top = trunkPoint(1, height, lean, geometry.curve);

    const crownX = top.x + crownShift;
    const crownY = top.y + Math.abs(crownShift) * 0.035;

    const depth = base.depth;

    ctx.save();

    ctx.translate(base.x, base.y);
    ctx.scale(base.scale, base.scale);

    ctx.globalAlpha *= saturate(palm.opacity ?? 1);

    if (depth < 0.9) {
      ctx.globalAlpha *= lerp(0.46, 1, smoothstep(0.12, 0.9, depth));
    }

    if (!palm.foreground && depth > 0.78) {
      softShadow(
        ctx,
        height * 0.036,
        1.1,
        height * 0.144,
        height * 0.022,
        0.47
      );

      softShadow(
        ctx,
        height * 0.17,
        height * 0.015,
        height * 0.26,
        height * 0.022,
        0.18
      );
    }

    ctx.save();

    ctx.transform(
      1,
      0,
      -crownShift / height,
      1 - Math.abs(crownShift) * 0.035 / height,
      0,
      0
    );

    paintArtwork(ctx, trunk);
    ctx.restore();

    ctx.save();

    ctx.translate(crownX, crownY);

    const light = {
      quality,
      scale,
      time,
      warmth: frame.light?.warmth ?? 0,
      intensity: frame.light?.intensity ?? 1
    };

    const drawLeaf = frond => {
      const flutter =
        Math.sin(time * 2.31 * frond.frequency + frond.phase) * 0.28 +
        Math.sin(time * 3.83 + frond.phase * 1.77) * 0.11;

      const bend =
        (
          wind * 0.73 +
          gust * 0.27 +
          flutter
        ) * frond.flexibility;

      this.drawFrond(ctx, frond, bend, light);
    };

    for (const frond of geometry.fronds) {
      if (frond.z >= 0) continue;
      if (quality === 0 && frond.z === -5) continue;

      drawLeaf(frond);
    }

    const crownRadius = geometry.crownRadius;

    const crown = ellipsePath(
      0,
      0,
      crownRadius,
      crownRadius * 0.84
    );

    paintPath(
      ctx,
      crown,
      radial(
        ctx,
        -crownRadius * 0.35,
        -crownRadius * 0.42,
        0,
        0,
        0,
        crownRadius,
        [
          '#dde176',
          '#7d9a42',
          '#395c3d',
          '#153535'
        ]
      ),
      '#172939',
      0.75
    );

    for (const frond of geometry.fronds) {
      if (frond.z < 0 || frond.z >= 2) continue;
      drawLeaf(frond);
    }

    paintArtwork(
      ctx,
      this._fruitLayer(geometry, scale, quality)
    );

    for (const frond of geometry.fronds) {
      if (frond.z < 2) continue;
      drawLeaf(frond);
    }

    if (quality >= 2) {
      const reflection = 0.12 + 0.04 * Math.sin(
        time * 0.8 + geometry.windPhase
      );

      wash(
        ctx,
        -height * 0.013,
        -height * 0.006,
        height * 0.062,
        height * 0.035,
        '#e4df7a',
        reflection
      );
    }

    ctx.restore();
    ctx.restore();
  }

  drawFrond(ctx, frond, bend = 0, light = {}) {
    if (!frond) return;

    const quality = clamp(
      Math.round(light.quality ?? this._quality),
      0,
      3
    );

    const scale = light.scale ?? 1;
    const time = light.time ?? 0;

    const layer = this._frondLayer(
      frond,
      scale,
      quality
    );

    const angle =
      frond.rotation +
      bend * 0.047 +
      Math.sin(time * 1.62 + frond.phase) * 0.012;

    const drift = clamp(bend, -1.8, 1.8);

    const verticalShear =
      drift * frond.side * 0.033;

    const horizontalShear =
      -drift * 0.037;

    const stretch =
      1 + Math.sin(time * 2.13 + frond.phase) *
        0.008 * frond.flexibility;

    ctx.save();

    ctx.rotate(angle);

    ctx.transform(
      stretch,
      verticalShear,
      horizontalShear,
      1 - Math.abs(drift) * 0.012,
      0,
      0
    );

    paintArtwork(ctx, layer);

    const warmth = saturate(light.warmth ?? 0);

    if (warmth > 0.16 && quality >= 2) {
      const spine = new Path2D();

      spine.moveTo(0, 0);

      spine.bezierCurveTo(
        frond.controlA.x,
        frond.controlA.y,
        frond.controlB.x,
        frond.controlB.y,
        frond.end.x,
        frond.end.y
      );

      ctx.globalCompositeOperation = 'screen';

      stroke(
        ctx,
        spine,
        alphaColor('#ffc250', warmth * 0.59),
        clamp(frond.height * 0.0022, 0.38, 1.07)
      );
    }

    ctx.restore();
  }

  _deckLayer(spec, width, height, moving, quality, scale) {
    const facade =
      !moving &&
      (
        spec.kind === 'step' ||
        spec.kind === 'summit' ||
        spec.kind === 'dock' ||
        spec.facadeHeight ||
        height > 45
      );

    const actualHeight = facade
      ? Math.max(height, spec.facadeHeight ?? height)
      : height;

    const bottom = moving
      ? actualHeight * 1.65 + 3
      : actualHeight + 3;

    const bounds = {
      left: -width * 0.5 - 3,
      top: -3,
      right: width * 0.5 + 3,
      bottom
    };

    const s = quantizedScale(
      width + 11,
      bottom + 8,
      scale,
      860000
    );

    const key = [
      PREFIX,
      'platform',
      spec.material ?? 'ivory',
      spec.kind,
      spec.trim ?? '',
      spec.deckHeight ?? '',
      spec.lightStrip ? 1 : 0,
      width,
      height,
      actualHeight,
      moving ? 1 : 0,
      quality,
      Math.round(s * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = makeArtwork(bounds, s, 860000);

      if (facade) {
        paintFacade(
          layer.context,
          spec,
          width,
          actualHeight,
          quality
        );
      } else {
        paintDeck(
          layer.context,
          spec,
          width,
          height,
          quality,
          moving
        );
      }

      return layer;
    });
  }

  drawPlatform(ctx, platform, frame = {}) {
    if (
      !platform ||
      platform.visible === false ||
      platform.destroyed
    ) return;

    const kind = kindOf(platform);

    if (
      platform.material === 'grid' &&
      (
        kind === 'ground' ||
        kind === 'service' ||
        kind === 'arena'
      )
    ) return;

    const p = platformPosition(platform, frame);

    if (p.width <= 0 || p.height <= 0) return;

    const style = platformStyle(platform);
    const time = timeOf(frame);
    const quality = qualityOf(frame);
    const scale = scaleOf(frame);

    const width = p.width;
    const height = p.moving
      ? clamp(p.height, 12, 49)
      : p.height;

    const deck = this._deckLayer(
      platform,
      width,
      height,
      p.moving,
      quality,
      scale
    );

    const velocityX = platform.vx ??
      platform.velocity?.x ??
      0;

    const velocityY = platform.vy ??
      platform.velocity?.y ??
      0;

    const speed = Math.hypot(velocityX, velocityY);
    const thrust = saturate(speed / 230);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha *= saturate(platform.opacity ?? 1);

    if (p.moving) {
      const idle = 0.27 + 0.073 * Math.sin(
        time * 5.7 + seedOf(platform)
      );

      const power = clamp(idle + thrust * 0.68, 0.12, 1);

      for (const side of [-1, 1]) {
        const x = side * width * 0.29;
        const y = height * 1.56;
        const engineWidth = clamp(width * 0.11, 12, 25);

        paintThruster(
          ctx,
          x,
          y,
          engineWidth,
          time,
          style,
          power,
          seedOf(platform) * 0.001 + side
        );

        if (quality >= 1) {
          glow(
            ctx,
            x,
            y + 1,
            engineWidth * 1.16,
            style.exhaust,
            0.2 + power * 0.32
          );
        }
      }
    }

    paintArtwork(ctx, deck);

    const deckHeight = p.moving
      ? height
      : clamp(
          platform.deckHeight ?? Math.min(platform.height ?? 28, 26),
          9,
          30
        );

    const lampY = deckHeight * 0.8;
    const n = clamp(
      Math.floor(width / 24),
      3,
      18
    );

    for (let i = 0; i < n; i++) {
      const x = -width * 0.5 + width * (i + 0.5) / n;

      const phase = time * (p.moving ? 5.7 : 2.1) -
        i * (p.moving ? 0.77 : 0.48) +
        (platform.index ?? 0) * 0.53;

      const pulse = 0.5 + 0.5 * Math.sin(phase);
      const active = p.moving || platform.lightStrip;

      if (!active && i % 3 !== 0) continue;

      const strength = active
        ? 0.48 + pulse * 0.46
        : 0.42;

      paintPath(
        ctx,
        roundedPath(
          x - 1.5,
          lampY - 0.56,
          3,
          1.12,
          0.42
        ),
        alphaColor(style.lamp, strength)
      );

      if (
        quality >= 2 &&
        strength > 0.68 &&
        i % 2 === 0
      ) {
        glow(
          ctx,
          x,
          lampY,
          5.3,
          style.lamp,
          strength * 0.23
        );
      }
    }

    if (platform.lightStrip || p.moving) {
      const intensity = p.moving
        ? 0.32 + 0.2 * thrust
        : 0.27;

      luminousLine(
        ctx,
        [
          [-width * 0.5 + 5, 0.83],
          [width * 0.5 - 5, 0.83]
        ],
        platform.trim === 'gold' ? '#ffc55a' : style.lamp,
        0.75,
        intensity
      );
    }

    if (p.moving && quality >= 2) {
      const position = wrap(
        time * 0.49 + seedOf(platform) * 0.0001,
        1
      );

      const scanX = lerp(
        -width * 0.48,
        width * 0.48,
        position
      );

      wash(
        ctx,
        scanX,
        1.23,
        15,
        1.9,
        '#fffbea',
        0.49
      );
    }

    ctx.restore();
  }

  drawLift(ctx, lift, frame = {}) {
    if (!lift || lift.visible === false || lift.destroyed) return;

    const pathId = lift.pathId ?? lift.platformId ?? lift.id;

    const path = PLATFORM_PATHS[pathId];
    const p = platformPosition(lift, frame);
    const style = platformStyle(lift);
    const quality = qualityOf(frame);
    const time = timeOf(frame);

    const keys = path?.keys ?? lift.keys ?? [];

    let top = lift.railTop ?? Infinity;
    let bottom = lift.railBottom ?? -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;

    for (const key of keys) {
      top = Math.min(top, key.y);
      bottom = Math.max(bottom, key.y);
      minX = Math.min(minX, key.x);
      maxX = Math.max(maxX, key.x);
    }

    if (!Number.isFinite(top)) top = p.y - 125;
    if (!Number.isFinite(bottom)) bottom = p.y + 125;
    if (!Number.isFinite(minX)) minX = p.x;
    if (!Number.isFinite(maxX)) maxX = p.x;

    const vertical = maxX - minX < 2;
    const railSpacing = p.width * 0.352;

    if (vertical) {
      const y0 = top - 20;
      const y1 = bottom + 43;
      const railHeight = y1 - y0;

      ctx.save();

      for (const side of [-1, 1]) {
        const x = minX + side * railSpacing;
        const railWidth = clamp(p.width * 0.046, 4.5, 10);

        const rail = roundedPath(
          x - railWidth * 0.5,
          y0,
          railWidth,
          railHeight,
          railWidth * 0.21
        );

        paintPath(
          ctx,
          rail,
          linear(
            ctx,
            x - railWidth * 0.5,
            0,
            x + railWidth * 0.5,
            0,
            [
              style.dark,
              style.shadow,
              style.face,
              style.edge,
              style.shade,
              style.shadow
            ]
          ),
          style.dark,
          0.94
        );

        const groove = roundedPath(
          x - railWidth * 0.14,
          y0 + 2,
          railWidth * 0.28,
          railHeight - 4,
          0.8
        );

        paintPath(ctx, groove, style.recess);

        const tickSpacing = quality >= 2 ? 14 : 23;

        for (let y = y0 + 5; y < y1 - 3; y += tickSpacing) {
          line(
            ctx,
            x - railWidth * 0.44,
            y,
            x + railWidth * 0.44,
            y,
            style.shadow,
            0.92
          );

          line(
            ctx,
            x - railWidth * 0.4,
            y + 1,
            x + railWidth * 0.4,
            y + 1,
            style.lit,
            0.6
          );
        }

        for (const y of [y0, y1 - 10]) {
          const stopper = roundedPath(
            x - railWidth * 0.95,
            y,
            railWidth * 1.9,
            10,
            1.7
          );

          metal(
            ctx,
            stopper,
            [x - railWidth * 0.95, y, railWidth * 1.9, 10],
            'brass'
          );
        }

        const slide = roundedPath(
          x - railWidth * 1.12,
          p.y - 5,
          railWidth * 2.24,
          p.height + 10,
          2.1
        );

        paintPath(
          ctx,
          slide,
          linear(ctx, x - railWidth, p.y, x + railWidth, p.y, [
            style.shadow,
            style.face,
            style.lit,
            style.shade,
            style.recess
          ]),
          style.dark,
          0.94
        );

        const indicatorY = p.y - 3.3;

        glow(
          ctx,
          x,
          indicatorY,
          6.6,
          style.lamp,
          0.19 + 0.09 * Math.sin(time * 4.66 + side)
        );

        paintPath(
          ctx,
          roundedPath(x - 2, indicatorY - 0.8, 4, 1.6, 0.55),
          style.lamp
        );
      }

      const crossbeam = roundedPath(
        minX - railSpacing - 5,
        y0 - 3,
        railSpacing * 2 + 10,
        7,
        1.7
      );

      paintPath(
        ctx,
        crossbeam,
        linear(ctx, 0, y0 - 3, 0, y0 + 4, [
          style.lit,
          style.face,
          style.shade,
          style.shadow
        ]),
        style.dark,
        0.82
      );

      paintHazardStripe(
        ctx,
        {
          x: minX - railSpacing * 0.51,
          y: y0 - 1.7,
          width: railSpacing * 1.02,
          height: 4.1
        },
        style,
        8.4
      );

      ctx.restore();
    } else if (keys.length >= 2) {
      const start = keys[0];
      const end = keys.reduce((best, key) => {
        const distance = Math.hypot(key.x - start.x, key.y - start.y);

        return distance > Math.hypot(best.x - start.x, best.y - start.y)
          ? key
          : best;
      }, start);

      ctx.save();

      for (const offset of [12, 19]) {
        const cable = new Path2D();

        cable.moveTo(start.x, start.y + offset);
        cable.lineTo(end.x, end.y + offset);

        stroke(ctx, cable, style.dark, 3.7);
        stroke(ctx, cable, style.shade, 2.12);

        ctx.save();
        ctx.translate(0, -0.51);
        stroke(ctx, cable, style.lit, 0.55);
        ctx.restore();
      }

      for (const point of [start, end]) {
        const wheel = ellipsePath(point.x, point.y + 15, 9.5, 9.5);

        metal(
          ctx,
          wheel,
          [point.x - 9.5, point.y + 5.5, 19, 19],
          'brass'
        );

        paintBolt(ctx, point.x, point.y + 15, 2.5, style);
      }

      ctx.restore();
    }

    this.drawPlatform(
      ctx,
      {
        ...lift,
        anchor: lift.anchor ?? 'center',
        moving: true,
        kind: 'lift'
      },
      frame
    );
  }

  _propLayer(prop, quality, scale) {
    const kind = kindOf(prop);
    const w = Math.max(8, prop.width ?? 48);
    const h = Math.max(8, prop.height ?? 42);

    const bounds = {
      left: -w * 0.8 - 4,
      right: w * 0.8 + 4,
      top: -h * 1.17 - 4,
      bottom: h * 0.1 + 4
    };

    const s = quantizedScale(
      bounds.right - bounds.left + 5,
      bounds.bottom - bounds.top + 5,
      scale,
      170000
    );

    const key = [
      PREFIX,
      'prop',
      kind,
      seedOf(prop),
      w,
      h,
      prop.material ?? '',
      quality,
      Math.round(s * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = makeArtwork(bounds, s, 170000);
      const ctx = layer.context;

      if (kind === 'pylon' || kind === 'mast' || kind === 'utility') {
        paintPylon(ctx, { ...prop, width: w, height: h }, quality);
      } else if (
        kind === 'flower' ||
        kind === 'mechanicalFlower' ||
        kind === 'flora'
      ) {
        paintMechanicalFlower(ctx, { ...prop, width: w, height: h }, quality);
      } else if (
        kind === 'bollard' ||
        kind === 'beacon' ||
        kind === 'signal'
      ) {
        const style = platformStyle(prop);

        const body = roundedPath(
          -w * 0.32,
          -h * 0.85,
          w * 0.64,
          h * 0.85,
          w * 0.09
        );

        paintPath(
          ctx,
          body,
          linear(ctx, -w * 0.32, 0, w * 0.32, 0, [
            style.shadow,
            style.face,
            style.lit,
            style.shade,
            style.dark
          ]),
          style.dark,
          0.83
        );

        const cap = ellipsePath(
          0,
          -h * 0.84,
          w * 0.39,
          h * 0.15
        );

        paintPath(
          ctx,
          cap,
          radial(ctx, -w * 0.11, -h * 0.9, 0, 0, -h * 0.84, w * 0.37, [
            '#fff6b3',
            '#ffb229',
            '#df5325',
            '#673047'
          ]),
          style.dark,
          0.74
        );

        paintHazardStripe(
          ctx,
          {
            x: -w * 0.31,
            y: -h * 0.51,
            width: w * 0.62,
            height: h * 0.19
          },
          style,
          6.5
        );

        const foot = roundedPath(
          -w * 0.48,
          -h * 0.13,
          w * 0.96,
          h * 0.13,
          1.2
        );

        metal(
          ctx,
          foot,
          [-w * 0.48, -h * 0.13, w * 0.96, h * 0.13],
          'darkChrome'
        );
      } else {
        paintVent(
          ctx,
          { ...prop, width: w, height: h },
          quality
        );
      }

      return layer;
    });
  }

  drawGroundProp(ctx, prop, frame = {}) {
    if (!prop || prop.visible === false || prop.destroyed) return;

    const type = kindOf(prop);
    const base = architectureBase(prop, frame);

    const quality = qualityOf(frame);
    const scale = scaleOf(frame) * base.scale;
    const time = timeOf(frame);

    const w = prop.width ?? 48;
    const h = prop.height ?? 42;
    const seed = seedOf(prop);

    const artwork = this._propLayer(prop, quality, scale);

    ctx.save();

    ctx.translate(base.x, base.y);
    ctx.scale(base.scale, base.scale);
    ctx.globalAlpha *= saturate(prop.opacity ?? 1);

    if (base.depth > 0.77) {
      softShadow(
        ctx,
        w * 0.08,
        0.6,
        w * 0.69,
        Math.max(2.1, h * 0.11),
        0.46
      );
    }

    if (
      type === 'flower' ||
      type === 'mechanicalFlower' ||
      type === 'flora'
    ) {
      const wind = sampleWind(prop.x ?? 0, time, seed);

      ctx.rotate(wind * 0.073);
    }

    paintArtwork(ctx, artwork);

    const phase = time * 2.64 + (seed & 255) * 0.073;

    if (
      type === 'beacon' ||
      type === 'signal' ||
      type === 'bollard'
    ) {
      const flash = Math.pow(
        Math.max(0, Math.cos(phase)),
        5
      );

      glow(
        ctx,
        0,
        -h * 0.84,
        w * 0.69,
        prop.color ?? '#ff912d',
        0.15 + flash * 0.75
      );

      paintPath(
        ctx,
        ellipsePath(0, -h * 0.88, w * 0.1, h * 0.042),
        flash > 0.5 ? '#fffde6' : '#ffcf5a'
      );
    } else if (
      type === 'vent' ||
      type === 'groundVent' ||
      type === 'grate' ||
      type === 'steam'
    ) {
      const heat = saturate(
        prop.heat ??
        0.31 + Math.sin(phase) * 0.16
      );

      glow(
        ctx,
        0,
        -h * 0.65,
        w * 0.52,
        '#ff6228',
        heat * 0.32
      );

      if (quality >= 1 && prop.steam !== false) {
        const count = quality + 2;

        for (let i = 0; i < count; i++) {
          const t = wrap(
            time * (0.39 + i * 0.027) +
            i / count +
            (seed & 127) / 127,
            1
          );

          const x =
            Math.sin(t * 3.7 + phase * 0.32 + i) *
            w * 0.09 +
            t * w * 0.23;

          const y =
            -h * 0.79 -
            t * (h * 0.87 + 16);

          const radius = w * (0.042 + t * 0.19);
          const opacity = Math.sin(t * Math.PI) * 0.11;

          wash(
            ctx,
            x,
            y,
            radius,
            radius * 1.41,
            '#d5c0ed',
            opacity,
            -0.21
          );
        }
      }
    } else if (
      type === 'flower' ||
      type === 'mechanicalFlower'
    ) {
      glow(
        ctx,
        0,
        -h * 0.77,
        w * 0.26,
        '#ffb74f',
        0.13 + Math.sin(phase) * 0.055
      );
    }

    ctx.restore();
  }

  drawPylon(ctx, pylon, frame = {}) {
    if (!pylon || pylon.visible === false || pylon.destroyed) return;

    const base = architectureBase(pylon, frame);

    const quality = qualityOf(frame);
    const time = timeOf(frame);
    const h = pylon.height ?? 142;
    const w = pylon.width ?? h * 0.16;

    const spec = {
      ...pylon,
      width: w,
      height: h,
      kind: 'pylon'
    };

    const layer = this._propLayer(
      spec,
      quality,
      scaleOf(frame) * base.scale
    );

    ctx.save();

    ctx.translate(base.x, base.y);
    ctx.scale(base.scale, base.scale);

    ctx.globalAlpha *= saturate(pylon.opacity ?? 1);

    if (base.depth > 0.8) {
      softShadow(ctx, w * 0.18, 0, w * 1.15, w * 0.19, 0.43);
    }

    paintArtwork(ctx, layer);

    const phase = time * 3.07 + seedOf(pylon) * 0.00031;
    const blink = Math.pow(Math.max(0, Math.sin(phase)), 7);

    const lampY = -h * 0.945;
    const signal = pylon.signalColor ?? '#ff8132';

    glow(
      ctx,
      0,
      lampY,
      clamp(w * 0.65, 5.5, 18),
      signal,
      0.17 + blink * 0.76
    );

    if (quality >= 2 && blink > 0.35) {
      const size = clamp(w * 0.57, 3, 9);

      ctx.globalCompositeOperation = 'lighter';

      line(
        ctx,
        -size,
        lampY,
        size,
        lampY,
        alphaColor('#ffdb78', blink * 0.76),
        0.53
      );

      line(
        ctx,
        0,
        lampY - size * 0.52,
        0,
        lampY + size * 0.52,
        alphaColor('#fff8bc', blink * 0.72),
        0.49
      );
    }

    if (quality >= 1 && pylon.powered !== false) {
      const scan = wrap(time * 0.42 + seedOf(pylon) * 0.0004, 1);

      const y = -h * (0.28 + scan * 0.46);

      glow(
        ctx,
        0,
        y,
        clamp(w * 0.25, 2, 6),
        '#70eaff',
        0.2 * Math.sin(scan * Math.PI)
      );

      line(
        ctx,
        -w * 0.05,
        y,
        w * 0.05,
        y,
        '#93edff',
        0.77
      );
    }

    ctx.restore();
  }

  drawCables(ctx, cables, frame = {}) {
    if (!cables) return;

    const list = Array.isArray(cables)
      ? cables
      : cables.cables ??
        cables.lines ??
        [cables];

    const quality = qualityOf(frame);
    const time = timeOf(frame);

    ctx.save();

    for (const cable of list) {
      if (!cable || cable.visible === false || cable.broken) continue;

      const start = cable.start ?? cable.a ??
        { x: cable.x1 ?? cable.x ?? 0, y: cable.y1 ?? cable.y ?? 0 };

      const end = cable.end ?? cable.b ??
        { x: cable.x2 ?? 0, y: cable.y2 ?? 0 };

      const depth = cable.depth ?? cables.depth ?? 1;

      const a = architectureBase(
        {
          x: start.x,
          y: start.y,
          depth,
          interactive: cable.interactive
        },
        frame
      );

      const b = architectureBase(
        {
          x: end.x,
          y: end.y,
          depth,
          interactive: cable.interactive
        },
        frame
      );

      const dx = b.x - a.x;
      const dy = b.y - a.y;

      const length = Math.hypot(dx, dy);

      if (length < 0.5) continue;

      const seed = seedOf(cable);
      const wind = sampleWind((a.x + b.x) * 0.5, time, seed);

      const sag = (cable.sag ?? Math.min(56, length * 0.13)) *
        a.scale;

      const sway = cable.rigid ? 0 : wind * Math.min(4.8, length * 0.018);
      const count = clamp(Math.round(cable.count ?? 2), 1, 6);

      for (let k = 0; k < count; k++) {
        const spacing = (cable.spacing ?? 3.5) * k;
        const width = Math.max(0.48, (cable.width ?? 1.65) * a.scale);

        const controlA = {
          x: a.x + dx * 0.31 + sway,
          y: a.y + dy * 0.31 + sag * 1.33 + spacing + sway * 0.29
        };

        const controlB = {
          x: a.x + dx * 0.68 + sway * 0.67,
          y: a.y + dy * 0.68 + sag * 1.33 + spacing - sway * 0.2
        };

        const begin = { x: a.x, y: a.y + spacing };
        const finish = { x: b.x, y: b.y + spacing };

        const path = new Path2D();

        path.moveTo(begin.x, begin.y);

        path.bezierCurveTo(
          controlA.x,
          controlA.y,
          controlB.x,
          controlB.y,
          finish.x,
          finish.y
        );

        stroke(ctx, path, cable.outline ?? '#160f2c', width + 0.86);
        stroke(ctx, path, cable.color ?? '#59416a', width);

        if (quality >= 1) {
          ctx.save();
          ctx.translate(-0.2, -0.43);

          stroke(
            ctx,
            path,
            cable.highlight ?? '#b8a4c5',
            Math.max(0.23, width * 0.28)
          );

          ctx.restore();
        }

        if (cable.powered && quality >= 1) {
          const phase = wrap(
            time * (cable.speed ?? 0.31) +
            k * 0.19 +
            seed * 0.00003,
            1
          );

          const point = cubicPoint(
            begin,
            controlA,
            controlB,
            finish,
            phase
          );

          glow(
            ctx,
            point.x,
            point.y,
            5.8,
            cable.signalColor ?? '#72e7ff',
            0.47
          );

          const before = cubicPoint(
            begin,
            controlA,
            controlB,
            finish,
            Math.max(0, phase - 0.023)
          );

          line(
            ctx,
            before.x,
            before.y,
            point.x,
            point.y,
            '#c8faff',
            0.82
          );
        }

        if (quality >= 2 && length > 90 && k === 0) {
          const n = clamp(Math.floor(length / 65), 1, 12);

          for (let i = 0; i < n; i++) {
            const t = (i + 0.5) / n;

            const point = cubicPoint(
              begin,
              controlA,
              controlB,
              finish,
              t
            );

            const tangent = cubicTangent(
              begin,
              controlA,
              controlB,
              finish,
              t
            );

            const nx = -tangent.y;
            const ny = tangent.x;

            line(
              ctx,
              point.x - nx * 1.7,
              point.y - ny * 1.7,
              point.x + nx * 1.7,
              point.y + ny * 1.7,
              '#d2ae74',
              1.12
            );
          }
        }
      }

      if (cable.sockets !== false) {
        const radius = clamp((cable.width ?? 1.65) * 1.7, 1, 4.4);

        paintCableSocket(ctx, a.x, a.y, radius);
        paintCableSocket(ctx, b.x, b.y, radius);
      }
    }

    ctx.restore();
  }

  // Transit is the one scenery pass expressed in logical screen pixels.
  // It is drawn between the distant skyline and the nearer architecture.
  drawDistantTransit(ctx, frame = {}) {
    const viewport = frame.viewport ??
      frame.camera?.viewport ??
      {};

    const camera = frame.camera ?? {};

    const width = viewport.width ?? 800;
    const height = viewport.height ?? 600;

    const horizon = frame.horizonY ??
      camera.horizonY ??
      height * (camera.horizon ?? 0.575);

    const quality = qualityOf(frame);

    const time = timeOf(frame);

    const density = frame.zone?.scenery?.transitDensity ??
      frame.state?.zone?.scenery?.transitDensity ??
      0.51;

    const count = clamp(
      Math.round((2 + quality * 1.8) * density),
      1,
      this._transit.length
    );

    const unit = clamp(height / 680, 0.66, 2.1);
    const dpr = viewport.dpr ?? 1;

    ctx.save();

    ctx.beginPath();
    ctx.rect(0, 0, width, Math.max(1, horizon + 2));
    ctx.clip();

    for (let i = 0; i < count; i++) {
      const vehicle = this._transit[i];

      const w = vehicle.width * unit;
      const h = vehicle.height * unit;

      const travel = width + w * 4;

      const cx = camera.x ?? 0;
      const scale = camera.scale ?? 1;

      const x = wrap(
        vehicle.u * travel +
        time * vehicle.speed * unit * vehicle.direction -
        cx * scale * vehicle.depth,
        travel
      ) - w * 2;

      const y =
        horizon * vehicle.v +
        Math.sin(time * 0.69 + vehicle.phase) * unit * 2.4;

      if (x < -w * 1.9 || x > width + w * 1.9) continue;

      const s = quantizedScale(
        w + 10,
        h + 10,
        dpr,
        48000
      );

      const key = [
        PREFIX,
        'transit',
        vehicle.seed,
        Math.round(w * 10),
        Math.round(h * 10),
        quality,
        Math.round(s * 1000)
      ].join(':');

      const layer = this.cache.get(key, () => {
        const artwork = makeArtwork(
          {
            left: -w * 0.59,
            right: w * 0.59,
            top: -h * 0.63,
            bottom: h * 0.58
          },
          s,
          48000
        );

        paintTransit(
          artwork.context,
          {
            ...vehicle,
            width: w,
            height: h
          },
          quality
        );

        return artwork;
      });

      const bank = Math.sin(time * 0.43 + vehicle.phase) * 0.026;

      ctx.save();

      ctx.translate(x, y);
      ctx.rotate(bank);
      ctx.scale(vehicle.direction, 1);

      ctx.globalAlpha *= clamp(
        0.36 + vehicle.depth * 1.42,
        0.32,
        0.8
      );

      const trailLength = w * (
        0.63 + 0.13 * Math.sin(time * 3.3 + vehicle.phase)
      );

      const trail = new Path2D();

      trail.moveTo(-w * 0.42, h * 0.12);
      trail.lineTo(-w * 0.42 - trailLength, h * 0.18);

      stroke(
        ctx,
        trail,
        linear(
          ctx,
          -w * 0.42 - trailLength,
          0,
          -w * 0.42,
          0,
          [
            [0, '#a0e9ff00'],
            [0.52, '#95cbff42'],
            [1, '#a5edffb9']
          ]
        ),
        clamp(unit * 1.1, 0.55, 2.4)
      );

      paintArtwork(ctx, layer);

      if (quality >= 1) {
        const blink = Math.pow(
          Math.max(0, Math.sin(time * 4.4 + vehicle.phase)),
          5
        );

        glow(
          ctx,
          -w * 0.43,
          h * 0.09,
          4.8 * unit,
          vehicle.signal,
          0.16 + blink * 0.33
        );

        glow(
          ctx,
          w * 0.43,
          h * 0.03,
          3.7 * unit,
          '#ffe8a2',
          0.22
        );
      }

      ctx.restore();
    }

    ctx.restore();
  }

  drawForeground(ctx, frame, objects) {
    if (!objects) return;

    const list = Array.isArray(objects)
      ? objects
      : objects.objects ??
        objects.scenery ??
        objects.items ??
        [];

    const camera = frame?.camera ?? {};

    const viewport = frame?.viewport ??
      camera.viewport ??
      {};

    const width = viewport.width ?? 800;
    const height = viewport.height ?? 600;

    const scale = camera.scale ?? 1;
    const cx = camera.x ?? 0;
    const cy = camera.y ?? -165;

    const hero = frame?.hero ??
      frame?.state?.hero ??
      frame?.game?.hero;

    const heroX = hero?.x ??
      hero?.transform?.x ??
      cx;

    const heroY = hero?.y ??
      hero?.transform?.y ??
      cy + 150;

    const heroScreenX =
      width * 0.5 + (heroX - cx) * scale;

    const heroScreenY =
      height * 0.5 + (heroY - cy) * scale;

    for (const object of list) {
      if (!object || object.visible === false) continue;

      if (
        !object.foreground &&
        object.layer !== LAYERS.FOREGROUND
      ) continue;

      const bounds = sceneryBounds(object, frame);

      if (!visible(frame, bounds)) continue;

      const left = width * 0.5 + (bounds.left - cx) * scale;
      const right = width * 0.5 + (bounds.right - cx) * scale;

      const top = height * 0.5 + (bounds.top - cy) * scale;
      const bottom = height * 0.5 + (bounds.bottom - cy) * scale;

      const crossesHero =
        right > heroScreenX - 76 * scale &&
        left < heroScreenX + 111 * scale &&
        bottom > heroScreenY - 205 * scale &&
        top < heroScreenY + 12 * scale;

      const screenCenter = (left + right) * 0.5;

      const edgeDistance = Math.min(
        Math.abs(screenCenter),
        Math.abs(width - screenCenter)
      );

      const edgeFade = 1 - smoothstep(
        width * 0.08,
        width * 0.41,
        edgeDistance
      );

      const opacity = saturate(
        (object.opacity ?? 1) *
        (crossesHero ? 0.12 : 1) *
        (0.43 + edgeFade * 0.57)
      );

      if (opacity <= 0.012) continue;

      const foreground = {
        ...object,
        foreground: true,
        opacity
      };

      ctx.save();

      switch (kindOf(foreground)) {
        case 'palm':
        case 'tree':
          this.drawPalm(ctx, foreground, frame);
          break;

        case 'pylon':
        case 'mast':
        case 'utility':
          this.drawPylon(ctx, foreground, frame);
          break;

        case 'cables':
        case 'cable':
        case 'wire':
          ctx.globalAlpha *= opacity;
          this.drawCables(ctx, foreground, frame);
          break;

        case 'platform':
        case 'lift':
        case 'ferry':
          this.drawPlatform(ctx, foreground, frame);
          break;

        default:
          this.drawGroundProp(ctx, foreground, frame);
          break;
      }

      ctx.restore();
    }
  }

  invalidate() {
    this.cache.invalidate(this._prefix);
    this._palms.clear();
    this._revision++;

    return this;
  }
}