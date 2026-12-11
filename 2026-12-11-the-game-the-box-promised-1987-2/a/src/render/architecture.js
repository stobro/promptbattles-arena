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
  LAYERS,
  RENDER,
  PALETTES
} from '../data/tuning.js';

import {
  DESTRUCTIBLE_LAYOUTS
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

// Architecture is drawn in world coordinates. The compositor supplies a
// context transformed by the camera. Building anchors are base centers;
// cached illustrations use the same anchors in local coordinates.

const PREFIX = 'architecture:';

const DISTRICT_COLORS = Object.freeze({
  plains: {
    lit: '#fff6d9',
    face: '#e5dede',
    shade: '#998eb8',
    shadow: '#504477',
    recess: '#261d4a',
    edge: '#fff9df',
    reflected: '#908cff',
    signal: '#ffad37',
    accent: '#28c8ed',
    ceramic: '#d7d3e3'
  },
  city: {
    lit: '#fffbe9',
    face: '#eee7dc',
    shade: '#a39dbd',
    shadow: '#625583',
    recess: '#281e50',
    edge: '#ffffed',
    reflected: '#85c0f3',
    signal: '#ffc33b',
    accent: '#55e4fa',
    ceramic: '#e6dfda'
  },
  tower: {
    lit: '#fff3db',
    face: '#ddcfe0',
    shade: '#a18cbd',
    shadow: '#64407f',
    recess: '#2d194b',
    edge: '#fff4d2',
    reflected: '#b984ff',
    signal: '#ff9d27',
    accent: '#df9fff',
    ceramic: '#d4c5df'
  },
  arena: {
    lit: '#fff5d3',
    face: '#e4d3d0',
    shade: '#a480a3',
    shadow: '#633866',
    recess: '#2b153e',
    edge: '#fff5cf',
    reflected: '#dc79db',
    signal: '#ff8f20',
    accent: '#ffe592',
    ceramic: '#ded2cb'
  }
});

function timeOf(frame) {
  return frame?.time ?? frame?.state?.time ?? frame?.seconds ?? 0;
}

function qualityOf(frame) {
  const value = frame?.quality?.level ??
    frame?.quality ??
    RENDER.defaultQuality;

  return clamp(Math.round(value), 0, 3);
}

function scaleOf(frame) {
  const camera = frame?.camera ?? {};
  const viewport = frame?.viewport ?? camera.viewport ?? {};

  return Math.max(
    0.01,
    (camera.scale ?? camera.pixelsPerUnit ?? 1) *
    (viewport.dpr ?? viewport.pixelRatio ?? 1)
  );
}

function kindOf(building) {
  return building?.kind ?? building?.type ?? 'dome';
}

function zoneOf(building, frame) {
  const id = building?.zoneId ??
    building?.style?.zoneId ??
    building?.style ??
    frame?.zoneId ??
    frame?.zone?.id ??
    'plains';

  return DISTRICT_COLORS[id] ? id : 'plains';
}

function seedOf(spec) {
  if (Number.isFinite(spec?.seed)) return spec.seed >>> 0;

  const id = String(spec?.id ?? '');
  let seed = 0x7615a9;

  for (let i = 0; i < id.length; i++) {
    seed = hash32(seed ^ id.charCodeAt(i));
  }

  return seed;
}

function alphaColor(color, opacity) {
  if (typeof color !== 'string') return color;

  const alpha = Math.round(saturate(opacity) * 255)
    .toString(16)
    .padStart(2, '0');

  if (/^#[\da-f]{6}$/i.test(color)) return color + alpha;
  if (/^#[\da-f]{8}$/i.test(color)) return color.slice(0, 7) + alpha;

  return color;
}

function mixColor(a, b, amount) {
  const t = saturate(amount);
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

function wash(ctx, x, y, rx, ry, color, opacity, angle = 0) {
  if (rx <= 0 || ry <= 0 || opacity <= 0) return;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(rx, ry);
  ctx.globalAlpha *= saturate(opacity);

  ctx.fillStyle = radial(ctx, 0, 0, 0, 0, 0, 1, [
    [0, color],
    [0.32, alphaColor(color, 0.72)],
    [0.73, alphaColor(color, 0.21)],
    [1, alphaColor(color, 0)]
  ]);

  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function getState(frame, building) {
  if (building?.state && typeof building.state === 'object') {
    return building.state;
  }

  const system = frame?.setpieces ??
    frame?.game?.setpieces ??
    frame?.state?.setpieces;

  if (!system) return null;

  const id = building?.destructibleId ?? building?.id;

  if (typeof system.getBuildingState === 'function') {
    return system.getBuildingState(id) ??
      system.getBuildingState(building.id) ??
      null;
  }

  const states = system.buildings ??
    system.buildingStates ??
    system.states ??
    system;

  if (states instanceof Map) {
    return states.get(id) ?? states.get(building.id) ?? null;
  }

  return states?.[id] ?? states?.[building.id] ?? null;
}

function getHatchState(frame, hatchId, building) {
  if (building?.hatchState) return building.hatchState;

  const system = frame?.setpieces ??
    frame?.game?.setpieces ??
    frame?.state?.setpieces;

  if (!system) return null;

  const hatches = system.hatches ?? system.hatchStates;

  if (hatches instanceof Map) return hatches.get(hatchId) ?? null;
  if (hatches?.[hatchId]) return hatches[hatchId];

  if (typeof system.getBuildingState === 'function') {
    return system.getBuildingState(hatchId) ??
      system.getBuildingState(building.id)?.hatch ??
      null;
  }

  return null;
}

// Interactive geometry remains in the collision plane. Distant structures
// are projected toward the horizon without changing their authored anchors.
export function architectureBase(building, frame = {}) {
  const camera = frame.camera ?? {};
  const viewport = frame.viewport ?? camera.viewport ?? {};
  const depth = building.interactive
    ? 1
    : clamp(building.depth ?? 1, 0.04, 1.4);

  const x = building.x ?? 0;
  const y = building.y ?? 0;

  if (depth === 1 || building.projected) {
    return { x, y, depth, scale: 1 };
  }

  const cx = camera.x ?? camera.centerX ?? 0;
  const cy = camera.y ?? camera.centerY ?? -165;
  const scale = camera.scale ?? 1;
  const screenHeight = viewport.height ??
    camera.screenHeight ??
    600;

  const horizon = camera.horizonY ??
    frame.horizonY ??
    screenHeight * (camera.horizon ?? 0.575);

  const horizonWorld =
    cy + (horizon - screenHeight * 0.5) / Math.max(0.001, scale);

  const projection = Math.pow(depth, 0.82);
  const altitude = Math.max(0, -(camera.groundY ?? camera.floorY ?? 0));

  const groundReference = Math.min(
    y,
    -altitude * (1 - depth) * 0.68
  );

  return {
    x: cx + (x - cx) * projection,
    y: lerp(horizonWorld, groundReference, projection),
    depth,
    scale: 0.47 + projection * 0.53
  };
}

export function createBuildingStyle(seed = 0, zoneId = 'plains') {
  const zone = DISTRICT_COLORS[zoneId] ? zoneId : 'plains';
  const colors = DISTRICT_COLORS[zone];
  const rng = createRng(seed ^ 0x87c1f);

  const warmth = rng.range(0, 0.19);
  const coolness = rng.range(0, 0.15);

  return {
    ...colors,
    zoneId: zone,
    seed,
    lit: mixColor(colors.lit, '#ffdf9e', warmth),
    face: mixColor(colors.face, '#f1dec6', warmth),
    shade: mixColor(colors.shade, '#777bd1', coolness),
    shadow: mixColor(colors.shadow, '#352257', coolness),
    ceramic: mixColor(colors.ceramic, '#fff3dd', warmth),
    brass: '#d99b43',
    brassDark: '#714326',
    brassLight: '#ffe6a1',
    glass: '#3e244d',
    gasket: '#2c244b',
    exhaust: '#171631',
    lamp: rng.pick(['#ff9b24', '#ffb93b', '#ffe75d']),
    lightDirection: rng.range(-0.48, -0.24),
    weathering: rng.range(0.09, 0.36),
    windowDensity: rng.range(0.68, 0.97),
    ribWidth: rng.range(0.75, 1.32),
    reflectionStrength: rng.range(0.13, 0.28),
    panelVariation: rng.range(0.04, 0.13),
    stripeIndex: rng.int(0, 3),
    towerVariant: rng.int(0, 2),
    antennaVariant: rng.int(0, 3),
    ceramicPalette: [
      colors.recess,
      colors.shadow,
      colors.shade,
      colors.ceramic,
      colors.face,
      colors.lit,
      colors.edge
    ]
  };
}

function styleFor(building, frame) {
  const seed = seedOf(building);
  const style = createBuildingStyle(seed, zoneOf(building, frame));

  if (building.style && typeof building.style === 'object') {
    return { ...style, ...building.style };
  }

  return style;
}

export function architectureBounds(building, frame = null) {
  const base = frame
    ? architectureBase(building, frame)
    : {
        x: building.x ?? 0,
        y: building.y ?? 0,
        scale: 1
      };

  const width = Math.max(1, building.width ?? 240) * base.scale;
  const height = Math.max(1, building.height ?? 140) * base.scale;
  const kind = kindOf(building);

  const horizontal = kind === 'observatory'
    ? width * 0.47
    : kind === 'pipes'
      ? width * 0.12
      : width * 0.11;

  const headroom = building.antenna
    ? height * 0.12
    : height * 0.055;

  const bottomRoom = Math.max(9, height * 0.09);

  const left = base.x - width * 0.5 - horizontal;
  const right = base.x + width * 0.5 + horizontal;
  const top = base.y - height - headroom;
  const bottom = base.y + bottomRoom;

  return {
    x: left,
    y: top,
    left,
    right,
    top,
    bottom,
    width: right - left,
    height: bottom - top
  };
}

export const architectureB = architectureBounds;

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

function cacheScale(width, height, requested) {
  const step = RENDER.cacheScaleStep;
  const preferred = clamp(
    Math.ceil(requested / step) * step,
    RENDER.minimumCacheScale,
    RENDER.maximumCacheScale
  );

  const pixels = Math.max(1, width * height);

  return Math.max(
    0.08,
    Math.min(
      preferred,
      RENDER.maxCacheDimension / Math.max(1, width),
      RENDER.maxCacheDimension / Math.max(1, height),
      Math.sqrt(RENDER.maxBuildingCachePixels / pixels)
    )
  );
}

function localLayer(width, height, padding, scale) {
  const w = width + padding * 2;
  const h = height + padding * 2;
  const layer = createLayer(w, h, cacheScale(w, h, scale));

  layer.originX = width * 0.5 + padding;
  layer.originY = height + padding;

  layer.context.translate(layer.originX, layer.originY);

  return layer;
}

function drawLayer(ctx, layer) {
  if (!layer?.canvas) return;

  ctx.drawImage(
    layer.canvas,
    -layer.originX,
    -layer.originY,
    layer.width,
    layer.height
  );
}

function curvedBandPath(cx, y, rx, ry, height, taper = 0) {
  const path = new Path2D();

  path.moveTo(cx - rx, y);

  path.bezierCurveTo(
    cx - rx * 0.55,
    y + ry * 1.33,
    cx + rx * 0.55,
    y + ry * 1.33,
    cx + rx,
    y
  );

  path.lineTo(cx + rx - taper, y + height);

  path.bezierCurveTo(
    cx + rx * 0.55,
    y + height + ry * 1.33,
    cx - rx * 0.55,
    y + height + ry * 1.33,
    cx - rx + taper,
    y + height
  );

  path.closePath();

  return path;
}

function bandCurve(cx, y, rx, ry) {
  const path = new Path2D();

  path.moveTo(cx - rx, y);
  path.bezierCurveTo(
    cx - rx * 0.55,
    y + ry * 1.33,
    cx + rx * 0.55,
    y + ry * 1.33,
    cx + rx,
    y
  );

  return path;
}

function bandY(y, ry, u) {
  return y + ry * Math.max(0, 1 - u * u);
}

function drawCeramicBand(
  ctx,
  cx,
  y,
  rx,
  ry,
  height,
  style,
  options = {}
) {
  if (rx <= 0 || height <= 0) return;

  const path = curvedBandPath(
    cx,
    y,
    rx,
    ry,
    height,
    options.taper ?? 0
  );

  const dark = options.dark ?? style.shadow;
  const face = options.face ?? style.face;
  const shade = options.shade ?? style.shade;
  const lit = options.lit ?? style.lit;

  const finish = linear(ctx, cx - rx, y, cx + rx, y, [
    [0, dark],
    [0.045, shade],
    [0.14, face],
    [0.25, lit],
    [0.42, face],
    [0.65, shade],
    [0.84, dark],
    [0.952, shade],
    [1, style.reflected]
  ]);

  paintPath(
    ctx,
    path,
    finish,
    options.outline ?? style.recess,
    options.edgeWidth ?? 0.9
  );

  ctx.save();
  ctx.clip(path);

  ctx.fillStyle = linear(ctx, 0, y, 0, y + height + ry, [
    [0, alphaColor('#ffffff', 0.29)],
    [0.21, '#ffffff00'],
    [0.7, '#24143c00'],
    [1, '#29153f8c']
  ]);

  ctx.fillRect(
    cx - rx - 1,
    y - 1,
    rx * 2 + 2,
    height + ry + 2
  );

  ctx.restore();

  stroke(
    ctx,
    bandCurve(cx, y + 0.27, rx, ry),
    alphaColor(style.edge, 0.93),
    options.highlightWidth ?? 1.15
  );

  stroke(
    ctx,
    bandCurve(cx, y + height - 0.3, rx, ry),
    alphaColor(style.recess, 0.77),
    options.shadowWidth ?? 1.05
  );

  if (options.lowerHighlight !== false) {
    stroke(
      ctx,
      bandCurve(cx, y + height - 1.25, rx * 0.994, ry),
      alphaColor(style.reflected, 0.5),
      0.47
    );
  }

  return path;
}

function drawWindowBand(
  ctx,
  cx,
  y,
  rx,
  ry,
  height,
  count,
  style,
  rng,
  quality
) {
  if (height < 1.6 || rx < 4) return;

  const band = curvedBandPath(cx, y, rx, ry, height);

  paintPath(
    ctx,
    band,
    linear(ctx, cx - rx, y, cx + rx, y, [
      [0, style.recess],
      [0.18, '#66413f'],
      [0.39, '#3e2848'],
      [0.65, '#221a3c'],
      [0.91, '#40213a'],
      [1, style.shadow]
    ]),
    style.recess,
    0.83
  );

  ctx.save();
  ctx.clip(band);

  const n = Math.max(3, Math.floor(count));
  const spacing = Math.PI / (n + 1);

  for (let i = 0; i < n; i++) {
    const a = -Math.PI * 0.5 + (i + 1) * spacing;
    const u = Math.sin(a);
    const perspective = Math.max(0.12, Math.cos(a));

    const wx = cx + rx * u;
    const wy = bandY(y, ry, u);

    const w = Math.max(
      0.65,
      spacing * rx * perspective * rng.range(0.54, 0.76)
    );

    const h = height * rng.range(0.54, 0.8);
    const on = rng.chance(style.windowDensity);

    const color = on
      ? rng.pick([
          '#ffb321',
          '#ffc842',
          '#ffda66',
          '#ed8b23',
          '#ffcc43'
        ])
      : '#57405b';

    const top = wy + (height - h) * 0.45;

    const pane = roundedPath(
      wx - w * 0.5,
      top,
      w,
      h,
      Math.min(1.3, h * 0.14)
    );

    paintPath(
      ctx,
      pane,
      linear(ctx, wx, top, wx, top + h, [
        [0, on ? '#854319' : '#2a203e'],
        [0.22, color],
        [0.83, on ? '#ffd764' : '#6a566d'],
        [1, on ? '#ffe6a1' : '#49374f']
      ]),
      '#2b1737',
      0.45
    );

    if (quality >= 2 && w > 7) {
      line(
        ctx,
        wx - w * 0.34,
        top + h * 0.15,
        wx + w * 0.33,
        top + h * 0.15,
        on ? '#fff5b2b8' : '#9889b979',
        0.48
      );

      if (w > 13) {
        line(
          ctx,
          wx + w * 0.09,
          top,
          wx + w * 0.09,
          top + h,
          '#4b2c36',
          0.63
        );
      }
    }
  }

  ctx.restore();

  stroke(ctx, bandCurve(cx, y, rx, ry), style.recess, 1.25);

  stroke(
    ctx,
    bandCurve(cx, y + height, rx, ry),
    alphaColor(style.brassLight, 0.83),
    0.77
  );
}

function makeDomeShell(rx, top, equator, lip) {
  const h = equator - top;
  const shell = new Path2D();

  shell.moveTo(-rx, equator);

  shell.bezierCurveTo(
    -rx * 0.993,
    equator - h * 0.566,
    -rx * 0.56,
    top,
    0,
    top
  );

  shell.bezierCurveTo(
    rx * 0.56,
    top,
    rx * 0.993,
    equator - h * 0.566,
    rx,
    equator
  );

  shell.bezierCurveTo(
    rx * 0.55,
    equator + lip * 1.33,
    -rx * 0.55,
    equator + lip * 1.33,
    -rx,
    equator
  );

  shell.closePath();

  return shell;
}

export function buildDomePaths(spec = {}) {
  const width = Math.max(12, spec.width ?? 300);
  const height = Math.max(8, spec.height ?? width * 0.48);

  const terraces = clamp(
    Math.round(spec.terraces ?? 3),
    1,
    7
  );

  const rx = width * (spec.split ? 0.481 : 0.466);
  const top = -height;
  const terraceHeight = height * clamp(
    spec.terraceRatio ?? (0.165 + terraces * 0.031),
    0.15,
    0.43
  );

  const equator = -terraceHeight;
  const domeHeight = equator - top;
  const lip = Math.min(height * 0.041, width * 0.022);
  const shell = makeDomeShell(rx, top, equator, lip);

  const ribCount = clamp(
    Math.floor(spec.ribs ?? 10),
    3,
    30
  );

  const ribs = [];

  for (let i = 1; i < ribCount; i++) {
    const a = -Math.PI * 0.5 + Math.PI * i / ribCount;
    const u = Math.sin(a);
    const x = rx * u;
    const y = bandY(equator, lip, u);

    const rib = new Path2D();

    rib.moveTo(0, top + 0.22);

    rib.bezierCurveTo(
      x * 0.5,
      top + domeHeight * 0.058,
      x * 0.993,
      equator - domeHeight * 0.54,
      x,
      y
    );

    ribs.push({
      path: rib,
      x,
      y,
      u,
      facing: Math.cos(a)
    });
  }

  const seams = [];

  for (const t of [0.26, 0.5, 0.735, 0.89]) {
    const y = top + domeHeight * t;
    const r = rx * Math.sqrt(1 - (1 - t) * (1 - t));
    const depth = lip * (0.44 + t * 0.56);

    seams.push({
      path: bandCurve(0, y, r, depth),
      y,
      rx: r,
      ry: depth
    });
  }

  const bands = [];
  const unit = terraceHeight / terraces;

  for (let i = 0; i < terraces; i++) {
    const t = i / Math.max(1, terraces - 1);

    bands.push({
      index: i,
      x: 0,
      y: equator + i * unit,
      rx: lerp(rx * 1.005, width * 0.498, t),
      ry: lip * lerp(1.06, 1.27, t),
      height: unit
    });
  }

  return {
    width,
    height,
    top,
    rx,
    equator,
    domeHeight,
    terraceHeight,
    terraces,
    lip,
    shell,
    ribs,
    seams,
    bands,
    bounds: {
      x: -rx,
      y: top,
      width: rx * 2,
      height: domeHeight + lip
    }
  };
}

function paintDomeShell(ctx, spec, paths, style, quality) {
  const {
    rx,
    top,
    shell,
    domeHeight,
    equator,
    lip
  } = paths;

  const rng = createRng(seedOf(spec) ^ 0x34dcf);

  const enamel = linear(
    ctx,
    -rx,
    top,
    rx,
    equator + lip,
    [
      [0, style.face],
      [0.13, style.lit],
      [0.31, style.face],
      [0.49, style.ceramic],
      [0.7, style.shade],
      [0.91, style.shadow],
      [1, style.reflected]
    ]
  );

  paintPath(ctx, shell, enamel, style.recess, 1.42);

  ctx.save();
  ctx.clip(shell);

  wash(
    ctx,
    -rx * 0.38,
    top + domeHeight * 0.23,
    rx * 0.87,
    domeHeight * 0.8,
    style.edge,
    0.78,
    -0.31
  );

  wash(
    ctx,
    rx * 0.74,
    equator - domeHeight * 0.13,
    rx * 0.78,
    domeHeight * 0.89,
    style.shadow,
    0.58,
    0.26
  );

  wash(
    ctx,
    rx * 0.98,
    equator - domeHeight * 0.3,
    rx * 0.22,
    domeHeight * 0.76,
    style.reflected,
    0.49,
    0.07
  );

  wash(
    ctx,
    -rx * 0.27,
    equator + lip,
    rx * 0.8,
    domeHeight * 0.21,
    '#ffbc68',
    0.32
  );

  const gloss = new Path2D();

  gloss.moveTo(-rx * 0.92, equator - domeHeight * 0.22);

  gloss.bezierCurveTo(
    -rx * 0.76,
    top + domeHeight * 0.2,
    -rx * 0.38,
    top + domeHeight * 0.074,
    rx * 0.13,
    top + domeHeight * 0.035
  );

  gloss.bezierCurveTo(
    -rx * 0.27,
    top + domeHeight * 0.046,
    -rx * 0.65,
    top + domeHeight * 0.36,
    -rx * 0.92,
    equator - domeHeight * 0.22
  );

  paintPath(
    ctx,
    gloss,
    linear(ctx, -rx, equator, 0, top, [
      [0, '#fff5ca00'],
      [0.39, '#fffff14a'],
      [0.73, '#fffce578'],
      [1, '#fffce500']
    ])
  );

  for (let i = 0; i < paths.ribs.length; i++) {
    const rib = paths.ribs[i];

    if (quality === 0 && i % 2) continue;

    const width = clamp(
      paths.width * 0.0042 * style.ribWidth,
      0.54,
      3.8
    );

    ctx.save();

    ctx.globalAlpha *= 0.36 + rib.facing * 0.35;

    ctx.translate(width * 0.74, width * 0.45);

    stroke(
      ctx,
      rib.path,
      alphaColor(style.shadow, 0.67),
      width * 1.83
    );

    ctx.restore();

    stroke(
      ctx,
      rib.path,
      alphaColor(style.shade, 0.73),
      width
    );

    ctx.save();
    ctx.translate(-width * 0.47, -width * 0.3);

    stroke(
      ctx,
      rib.path,
      alphaColor(style.edge, 0.78),
      width * 0.52
    );

    ctx.restore();
  }

  for (let i = 0; i < paths.seams.length; i++) {
    if (quality < 2 && i % 2 === 0) continue;

    const seam = paths.seams[i];

    stroke(
      ctx,
      seam.path,
      alphaColor(style.shadow, 0.37),
      0.58
    );

    ctx.save();
    ctx.translate(0, 0.72);

    stroke(
      ctx,
      seam.path,
      alphaColor(style.edge, 0.46),
      0.48
    );

    ctx.restore();
  }

  if (quality >= 2) {
    const count = Math.floor(
      clamp(rx * 0.15, 8, 40)
    );

    for (let i = 0; i < count; i++) {
      const u = rng.range(-0.9, 0.9);
      const x = u * rx;
      const cap = Math.sqrt(Math.max(0, 1 - u * u));

      const y =
        equator -
        domeHeight * cap * rng.range(0.07, 0.89);

      const length = rng.range(1.1, 5.6);

      line(
        ctx,
        x,
        y,
        x + length,
        y + rng.range(-0.6, 0.6),
        rng.chance(0.63)
          ? alphaColor(style.edge, 0.32)
          : alphaColor(style.shadow, 0.21),
        rng.range(0.21, 0.63)
      );
    }
  }

  if (quality >= 2 && spec.split) {
    const centerSeam = new Path2D();

    centerSeam.moveTo(0, top);
    centerSeam.lineTo(0, equator + lip);

    stroke(ctx, centerSeam, style.recess, 4.4);
    stroke(ctx, centerSeam, style.brass, 2.25);
    stroke(ctx, centerSeam, style.edge, 0.64);

    for (let i = 0; i < 7; i++) {
      const y = top + domeHeight * (0.12 + i * 0.123);

      metal(
        ctx,
        roundedPath(-7.5, y, 15, 4, 1.2),
        [-7.5, y, 15, 4],
        'brass'
      );
    }
  }

  ctx.restore();

  rim(
    ctx,
    shell,
    alphaColor(style.edge, 0.95),
    clamp(rx * 0.013, 1.05, 4.2),
    { x: 1.3, y: 1.62 }
  );

  rim(
    ctx,
    shell,
    alphaColor(style.reflected, 0.67),
    1.55,
    { x: -1.6, y: -0.2 }
  );
}

function paintDomeTerraces(ctx, spec, paths, style, quality) {
  const rng = createRng(seedOf(spec) ^ 0xac164);

  for (const band of paths.bands) {
    const {
      x,
      y,
      rx,
      ry,
      height,
      index
    } = band;

    const windowed = index === 0 ||
      (index === 2 && paths.terraces >= 4);

    const lipHeight = Math.max(1.2, height * 0.19);

    drawCeramicBand(
      ctx,
      x,
      y,
      rx,
      ry,
      height * 0.99,
      style,
      {
        taper: -0.4,
        edgeWidth: 0.75
      }
    );

    if (windowed) {
      drawWindowBand(
        ctx,
        x,
        y + height * 0.16,
        rx * 0.984,
        ry,
        height * 0.52,
        spec.windows ?? Math.round(rx / 9.7),
        style,
        rng,
        quality
      );
    } else {
      const count = clamp(Math.round(rx / 10), 6, 34);

      for (let i = 0; i < count; i++) {
        const angle =
          -Math.PI * 0.5 +
          Math.PI * (i + 0.5) / count;

        const u = Math.sin(angle);
        const perspective = Math.cos(angle);

        const sx = x + rx * u;
        const sy = bandY(y, ry, u);

        line(
          ctx,
          sx,
          sy + 1.2,
          sx,
          sy + height - 1.6,
          alphaColor(style.shadow, 0.44),
          0.66
        );

        if (quality >= 2) {
          line(
            ctx,
            sx - 0.75,
            sy + 1.4,
            sx - 0.75,
            sy + height - 2,
            alphaColor(style.edge, 0.59),
            0.45
          );

          if (i % 3 === 1 && perspective > 0.28) {
            const w = Math.max(1.8, rx * 0.033 * perspective);

            paintPath(
              ctx,
              roundedPath(
                sx - w * 0.5,
                sy + height * 0.28,
                w,
                height * 0.34,
                0.72
              ),
              style.shadow,
              style.edge,
              0.37
            );
          }
        }
      }
    }

    drawCeramicBand(
      ctx,
      x,
      y + height - lipHeight,
      rx * 1.022,
      ry * 1.015,
      lipHeight,
      style,
      {
        edgeWidth: 0.67,
        highlightWidth: 0.86,
        shadowWidth: 0.73
      }
    );
  }

  if (paths.width > 110) {
    const rx = paths.rx;
    const supportCount = clamp(
      Math.floor(paths.width / 76),
      2,
      10
    );

    const y = paths.equator + paths.terraceHeight * 0.45;

    for (let i = 0; i < supportCount; i++) {
      const u = (i + 0.5) / supportCount * 2 - 1;

      if (Math.abs(u) < 0.16) continue;

      const x = u * rx;
      const w = clamp(paths.width * 0.027, 3.2, 13);
      const h = Math.max(4, -y * 0.89);

      const buttress = polygonPath([
        [x - w * 0.34, y],
        [x + w * 0.34, y],
        [x + w * 0.66, y + h],
        [x - w * 0.78, y + h]
      ]);

      paintPath(
        ctx,
        buttress,
        linear(ctx, x - w, y, x + w, y, [
          style.shadow,
          style.face,
          style.lit,
          style.shade,
          style.shadow
        ]),
        style.shadow,
        0.62
      );
    }
  }
}

function paintDome(ctx, spec, style, quality) {
  const paths = buildDomePaths(spec);

  softShadow(
    ctx,
    0,
    -0.7,
    paths.width * 0.55,
    Math.max(3, paths.height * 0.064),
    0.54
  );

  paintDomeShell(ctx, spec, paths, style, quality);
  paintDomeTerraces(ctx, spec, paths, style, quality);

  if (!spec.hatchId && !spec.split && paths.width > 165) {
    const capWidth = paths.width * 0.11;
    const capHeight = clamp(paths.height * 0.038, 2.2, 10);

    drawCeramicBand(
      ctx,
      0,
      paths.top + 0.45,
      capWidth * 0.5,
      capHeight * 0.23,
      capHeight,
      style,
      { edgeWidth: 0.62 }
    );

    if (spec.antenna) {
      paintAntenna(
        ctx,
        0,
        paths.top + 0.8,
        Math.min(27, paths.height * 0.14),
        style,
        quality
      );
    }
  }

  if (quality >= 2 && paths.width > 170) {
    const rx = paths.rx;
    const band = paths.bands[paths.bands.length - 1];
    const y = band.y + band.height * 0.5;

    for (const sign of [-1, 1]) {
      const x = sign * rx * 0.78;

      paintServiceBox(
        ctx,
        x,
        y + 1,
        clamp(rx * 0.083, 7, 19),
        clamp(band.height * 0.85, 5, 15),
        style,
        quality
      );
    }
  }

  return paths;
}

function paintAntenna(ctx, x, y, height, style, quality) {
  if (height <= 1) return;

  const w = clamp(height * 0.065, 0.65, 3.5);
  const mastTop = y - height;

  const mast = polygonPath([
    [x - w * 1.6, y],
    [x - w * 0.23, mastTop],
    [x + w * 0.24, mastTop],
    [x + w * 1.45, y]
  ]);

  paintPath(
    ctx,
    mast,
    linear(ctx, x - w, y, x + w, y, [
      style.shadow,
      style.edge,
      style.face,
      style.shadow
    ]),
    style.recess,
    0.55
  );

  const braces = quality >= 2 ? 4 : 2;

  for (let i = 0; i < braces; i++) {
    const t = (i + 1) / (braces + 1);
    const py = y - height * t;
    const half = height * (0.14 - t * 0.065);

    line(ctx, x - half, py, x + half, py, style.shadow, 1.45);
    line(ctx, x - half, py - 0.4, x + half, py - 0.4, style.edge, 0.54);

    if (quality >= 2 && i % 2 === 0) {
      line(
        ctx,
        x - half,
        py,
        x,
        py - height * 0.11,
        style.shade,
        0.58
      );

      line(
        ctx,
        x + half,
        py,
        x,
        py - height * 0.11,
        style.shade,
        0.58
      );
    }
  }

  const beaconSize = clamp(height * 0.055, 0.85, 2.4);

  paintPath(
    ctx,
    ellipsePath(x, mastTop, beaconSize, beaconSize * 1.15),
    '#ff5638',
    '#fff2a6',
    0.48
  );
}

function paintServiceBox(ctx, x, y, width, height, style, quality) {
  const left = x - width * 0.5;
  const top = y - height;

  const casing = roundedPath(
    left,
    top,
    width,
    height,
    Math.min(2, width * 0.1)
  );

  paintPath(
    ctx,
    casing,
    linear(ctx, left, top, left + width, y, [
      style.lit,
      style.face,
      style.shade,
      style.shadow
    ]),
    style.recess,
    0.75
  );

  const inset = roundedPath(
    left + width * 0.16,
    top + height * 0.19,
    width * 0.68,
    height * 0.59,
    0.65
  );

  paintPath(ctx, inset, style.recess, style.edge, 0.43);

  const vents = quality >= 2 ? 4 : 2;

  for (let i = 0; i < vents; i++) {
    const sy = top + height * (0.27 + 0.42 * i / Math.max(1, vents - 1));

    line(
      ctx,
      left + width * 0.22,
      sy,
      left + width * 0.77,
      sy,
      style.shade,
      0.55
    );
  }
}

function sectionShape(x, y, width, height, bevel, projection) {
  const left = x - width * 0.5;
  const right = x + width * 0.5;
  const bottom = y + height;

  const face = new Path2D();

  face.moveTo(left + bevel, y);
  face.lineTo(right - bevel, y);
  face.quadraticCurveTo(right, y, right, y + bevel);
  face.lineTo(right, bottom - bevel * 0.6);
  face.quadraticCurveTo(right, bottom, right - bevel, bottom);
  face.lineTo(left + bevel, bottom);
  face.quadraticCurveTo(left, bottom, left, bottom - bevel * 0.6);
  face.lineTo(left, y + bevel);
  face.quadraticCurveTo(left, y, left + bevel, y);
  face.closePath();

  const roof = polygonPath([
    [left + bevel * 0.6, y],
    [left + projection, y - projection * 0.62],
    [right - projection * 0.72, y - projection * 0.62],
    [right - bevel * 0.4, y]
  ]);

  const rightFace = polygonPath([
    [right - width * 0.19, y],
    [right, y + bevel * 0.5],
    [right, bottom - bevel * 0.5],
    [right - width * 0.19, bottom]
  ]);

  return {
    face,
    roof,
    rightFace,
    left,
    right,
    top: y,
    bottom,
    x,
    y,
    width,
    height,
    projection,
    bevel
  };
}

export function buildTowerPaths(spec = {}) {
  const width = Math.max(12, spec.width ?? 220);
  const height = Math.max(16, spec.height ?? 360);

  const count = clamp(
    Math.floor(spec.sections ?? 7),
    1,
    24
  );

  const rng = createRng(seedOf(spec) ^ 0x84ca9);
  const antennaHeight = spec.antenna ? height * 0.129 : 0;
  const bodyHeight = height - antennaHeight;
  const sections = [];

  const collapse = spec.destructibleId === 'junction-stack'
    ? DESTRUCTIBLE_LAYOUTS['junction-stack']
    : null;

  if (collapse) {
    for (let i = 0; i < collapse.sections.length; i++) {
      const section = collapse.sections[i];
      const w = section.width;
      const h = section.height;

      sections.push({
        ...sectionShape(
          0,
          section.y,
          w,
          h,
          Math.min(5.5, h * 0.13),
          Math.min(w * 0.053, 10)
        ),
        id: section.id,
        index: i,
        seed: hash32(seedOf(spec) ^ (i * 494)),
        delay: section.delay,
        antenna: section.id === 'antenna',
        windowRows: h > 68 ? 2 : 1,
        trim: i % 2 === 0 ? 'brass' : 'ivory',
        variant: i % 3
      });
    }

    return {
      width,
      height,
      count: sections.length,
      sections,
      antennaHeight: 96,
      top: -height,
      bottom: 0,
      bodyHeight: height - 96,
      asymmetric: false
    };
  }

  if (spec.stairs || spec.asymmetric) {
    const n = spec.stepCount ?? 9;
    const stepWidth = spec.stepWidth ?? 244;
    const firstX = spec.firstStepX ?? 9000;
    const start = firstX - (spec.x ?? firstX + width * 0.5);

    for (let i = 0; i < n; i++) {
      const w = stepWidth + 1.1;
      const x = start + stepWidth * (i + 0.5);
      const top = -76 * (i + 1) - (spec.y ?? 0) - 23;
      const h = Math.max(120, -top + 12);

      sections.push({
        ...sectionShape(x, top, w, h, 4, 9),
        id: `spine-bay-${i + 1}`,
        index: i,
        seed: hash32(seedOf(spec) ^ (i * 3793)),
        variant: i % 3,
        windowRows: Math.max(1, Math.floor(h / 80)),
        trim: i % 3 === 2 ? 'brass' : 'ivory',
        stair: true
      });
    }

    return {
      width,
      height,
      count: sections.length,
      sections,
      top: -height,
      bottom: 0,
      bodyHeight,
      antennaHeight: 0,
      asymmetric: true
    };
  }

  const weights = [];
  let total = 0;

  for (let i = 0; i < count; i++) {
    const weight = rng.range(0.86, 1.15) *
      (i === count - 1 ? 1.18 : 1);

    weights.push(weight);
    total += weight;
  }

  let y = -bodyHeight;
  const taper = rng.range(0.56, 0.74);
  const variant = rng.int(0, 2);

  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const h = bodyHeight * weights[i] / total;

    const w = width * (
      1 - taper * Math.pow(1 - t, 1.08)
    );

    const x = variant === 2
      ? (1 - t) * width * 0.055
      : 0;

    const bevel = clamp(
      Math.min(w * 0.055, h * 0.12),
      0.85,
      6.5
    );

    const projection = clamp(
      Math.min(w * 0.072, h * 0.2),
      1,
      12
    );

    sections.push({
      ...sectionShape(x, y, w, h + 0.65, bevel, projection),
      id: `tier-${i}`,
      index: i,
      seed: hash32(seedOf(spec) ^ (i * 7321)),
      trim: (i + variant) % 3 === 0 ? 'brass' : 'ivory',
      windowRows: h > 65 && rng.chance(0.53) ? 2 : 1,
      variant: (i + variant) % 3
    });

    y += h;
  }

  return {
    width,
    height,
    count,
    sections,
    antennaHeight,
    bodyHeight,
    top: -height,
    bottom: 0,
    asymmetric: false
  };
}

function paintTowerWindows(ctx, section, style, quality, rng) {
  const {
    left,
    top,
    width,
    height
  } = section;

  const rows = section.windowRows ?? 1;
  const margin = width * 0.083;
  const usableWidth = width - margin * 2;
  const rowHeight = clamp(
    height * (rows > 1 ? 0.128 : 0.21),
    2.3,
    13
  );

  const count = clamp(
    Math.round(usableWidth / (quality >= 2 ? 10.5 : 15)),
    3,
    36
  );

  for (let row = 0; row < rows; row++) {
    const y = top + height * (
      rows === 1 ? 0.285 : 0.22 + row * 0.305
    );

    const x = left + margin;

    const recess = roundedPath(
      x,
      y,
      usableWidth,
      rowHeight + 1.4,
      Math.min(2, rowHeight * 0.27)
    );

    paintPath(
      ctx,
      recess,
      linear(ctx, 0, y, 0, y + rowHeight + 1.4, [
        '#1c1738',
        '#45304f',
        '#332441',
        '#201736'
      ]),
      style.shadow,
      0.78
    );

    line(
      ctx,
      x + 1,
      y + rowHeight + 1.8,
      x + usableWidth - 1,
      y + rowHeight + 1.8,
      style.edge,
      0.7
    );

    const spacing = usableWidth / count;

    for (let i = 0; i < count; i++) {
      const lit = rng.chance(style.windowDensity);
      const w = spacing * rng.range(0.55, 0.79);

      const wx = x + (i + 0.5) * spacing - w * 0.5;
      const wy = y + rowHeight * 0.17;
      const h = rowHeight * 0.72;

      const pane = roundedPath(
        wx,
        wy,
        w,
        h,
        Math.min(w, h) * 0.12
      );

      const hot = rng.chance(0.18);

      paintPath(
        ctx,
        pane,
        linear(ctx, 0, wy, 0, wy + h, lit
          ? [
              hot ? '#ffa625' : '#b75f17',
              hot ? '#fff6af' : '#ffc125',
              hot ? '#ffd55d' : '#ff9a17'
            ]
          : ['#271b3e', '#5a4665', '#423455']
        )
      );

      if (quality >= 2 && w > 4.5 && h > 3) {
        line(
          ctx,
          wx + 0.5,
          wy + 0.6,
          wx + w - 0.5,
          wy + 0.6,
          lit ? '#fff5b495' : '#9c9cba62',
          0.49
        );
      }

      if (quality >= 3 && lit && hot) {
        glow(ctx, wx + w * 0.5, wy + h * 0.5, w * 1.14, '#ff9925', 0.12);
      }
    }
  }
}

function paintTowerSection(ctx, section, style, quality = 3) {
  const s = section.face
    ? section
    : {
        ...sectionShape(
          section.x ?? 0,
          section.y ?? 0,
          section.width,
          section.height,
          Math.min(5.5, section.height * 0.12),
          Math.min(9, section.width * 0.06)
        ),
        ...section
      };

  const {
    left,
    right,
    top,
    bottom,
    width,
    height,
    x,
    face,
    roof,
    rightFace
  } = s;

  const rng = createRng(s.seed ?? style.seed);

  if (s.antenna) {
    paintAntenna(ctx, x, bottom, height * 0.96, style, quality);

    const mountHeight = height * 0.22;

    drawCeramicBand(
      ctx,
      x,
      bottom - mountHeight,
      width * 0.45,
      width * 0.036,
      mountHeight,
      style
    );

    return;
  }

  const wall = linear(ctx, left, top, right, top, [
    [0, style.shadow],
    [0.045, style.shade],
    [0.13, style.face],
    [0.25, style.lit],
    [0.42, style.face],
    [0.61, style.ceramic],
    [0.78, style.shade],
    [0.8, style.shadow],
    [0.94, mixColor(style.shadow, style.recess, 0.17)],
    [1, style.reflected]
  ]);

  paintPath(
    ctx,
    roof,
    linear(ctx, left, top, right, top, [
      style.shade,
      style.lit,
      style.face,
      style.shade
    ]),
    style.shadow,
    0.8
  );

  paintPath(ctx, face, wall, style.recess, 1.05);

  ctx.save();
  ctx.clip(face);

  ctx.fillStyle = linear(ctx, 0, top, 0, bottom, [
    [0, '#27113f78'],
    [0.093, '#34204e35'],
    [0.24, '#ffffff00'],
    [0.73, '#f6d59e08'],
    [0.95, '#39245453'],
    [1, '#24143b85']
  ]);

  ctx.fillRect(left, top, width, height);

  paintPath(
    ctx,
    rightFace,
    linear(ctx, right - width * 0.2, top, right, top, [
      alphaColor(style.shadow, 0.3),
      alphaColor(style.recess, 0.33),
      alphaColor(style.reflected, 0.23)
    ])
  );

  const panelCount = clamp(
    Math.floor(width / 22),
    2,
    18
  );

  for (let i = 1; i < panelCount; i++) {
    const px = left + width * i / panelCount;

    line(
      ctx,
      px,
      top + 1,
      px,
      bottom - 1,
      alphaColor(style.shadow, 0.29),
      0.62
    );

    if (quality >= 2) {
      line(
        ctx,
        px + 0.72,
        top + 1,
        px + 0.72,
        bottom - 1,
        alphaColor(style.edge, 0.39),
        0.48
      );
    }
  }

  wash(
    ctx,
    x - width * 0.22,
    top + height * 0.46,
    width * 0.56,
    height * 0.91,
    style.lit,
    0.19,
    -0.18
  );

  ctx.restore();

  if (height > 9 && width > 19) {
    paintTowerWindows(ctx, s, style, quality, rng);
  }

  const stripe = clamp(height * 0.069, 1.1, 4.8);
  const overhang = clamp(width * 0.035, 1.25, 8);

  const topRim = roundedPath(
    left - overhang,
    top - stripe * 0.25,
    width + overhang * 2,
    stripe * 1.35,
    stripe * 0.32
  );

  paintPath(
    ctx,
    topRim,
    linear(ctx, 0, top - stripe * 0.25, 0, top + stripe * 1.1, [
      style.edge,
      style.face,
      style.shade,
      style.shadow
    ]),
    style.shadow,
    0.68
  );

  line(
    ctx,
    left - overhang * 0.68,
    top + 0.12,
    right + overhang * 0.68,
    top + 0.12,
    style.edge,
    0.85
  );

  const lowerHeight = clamp(height * 0.146, 2.3, 9);
  const lowerY = bottom - lowerHeight;

  const lowerBand = roundedPath(
    left - overhang * 0.43,
    lowerY,
    width + overhang * 0.86,
    lowerHeight,
    Math.min(2, lowerHeight * 0.18)
  );

  const brass = s.trim === 'brass';

  paintPath(
    ctx,
    lowerBand,
    linear(ctx, 0, lowerY, 0, bottom, brass
      ? [
          style.brassLight,
          style.brass,
          style.brassDark,
          '#452c41',
          style.brass
        ]
      : [
          style.edge,
          style.face,
          style.shade,
          style.shadow,
          style.ceramic
        ]
    ),
    style.recess,
    0.7
  );

  line(
    ctx,
    left,
    lowerY + lowerHeight * 0.22,
    right,
    lowerY + lowerHeight * 0.22,
    brass ? style.brassLight : style.edge,
    0.66
  );

  if (height > 23 && width > 40) {
    for (const side of [-1, 1]) {
      const sx = x + side * width * 0.441;
      const supportWidth = clamp(width * 0.034, 2.3, 7);
      const supportHeight = height * 0.7;
      const sy = top + height * 0.135;

      const support = roundedPath(
        sx - supportWidth * 0.5,
        sy,
        supportWidth,
        supportHeight,
        supportWidth * 0.22
      );

      paintPath(
        ctx,
        support,
        linear(
          ctx,
          sx - supportWidth * 0.5,
          sy,
          sx + supportWidth * 0.5,
          sy,
          [
            style.shadow,
            style.face,
            style.edge,
            style.shade,
            style.shadow
          ]
        ),
        style.shadow,
        0.55
      );

      if (quality >= 2) {
        for (const t of [0.14, 0.77]) {
          const py = sy + supportHeight * t;

          line(
            ctx,
            sx - supportWidth * 0.57,
            py,
            sx + supportWidth * 0.57,
            py,
            style.recess,
            0.67
          );

          line(
            ctx,
            sx - supportWidth * 0.57,
            py + 0.78,
            sx + supportWidth * 0.57,
            py + 0.78,
            style.edge,
            0.48
          );
        }
      }
    }
  }

  if (quality >= 2 && height > 35 && width > 85) {
    const count = clamp(Math.floor(width / 57), 1, 5);

    for (let i = 0; i < count; i++) {
      const px = left + width * (0.21 + 0.58 * (i + 0.5) / count);
      const py = bottom - lowerHeight - height * 0.083;

      paintServiceBox(
        ctx,
        px,
        py,
        clamp(width * 0.052, 5.5, 14),
        clamp(height * 0.16, 4, 11),
        style,
        quality
      );
    }
  }

  if (quality >= 2 && width > 32) {
    const rivets = clamp(Math.floor(width / 14), 3, 19);

    for (let i = 0; i < rivets; i++) {
      const px = left + (i + 0.5) * width / rivets;
      const py = lowerY + lowerHeight * 0.66;

      paintPath(
        ctx,
        ellipsePath(px, py, 0.62, 0.56),
        style.shadow
      );

      paintPath(
        ctx,
        ellipsePath(px - 0.15, py - 0.23, 0.31, 0.24),
        style.edge
      );
    }
  }
}

function paintSpineBay(ctx, section, style, quality) {
  const rng = createRng(section.seed);
  const w = section.width;
  const h = section.height;

  const left = -w * 0.5;
  const right = w * 0.5;
  const top = -h;

  const wall = roundedPath(left, top, w, h, [5, 5, 0, 0]);

  paintPath(
    ctx,
    wall,
    linear(ctx, left, top, right, top, [
      '#392151',
      '#604081',
      '#9076ac',
      '#b9a2c6',
      '#785599',
      '#472860',
      '#2e1e4e'
    ]),
    style.recess,
    1
  );

  ctx.save();
  ctx.clip(wall);

  ctx.fillStyle = linear(ctx, 0, top, 0, 0, [
    [0, '#eab8ff45'],
    [0.15, '#a887da13'],
    [0.49, '#2e13414d'],
    [1, '#130f32d9']
  ]);

  ctx.fillRect(left, top, w, h);

  const serviceWidth = w * 0.39;
  const serviceLeft = -serviceWidth * 0.5;

  const shaft = roundedPath(
    serviceLeft,
    top + 26,
    serviceWidth,
    Math.max(1, h - 38),
    7
  );

  paintPath(
    ctx,
    shaft,
    linear(ctx, serviceLeft, 0, serviceLeft + serviceWidth, 0, [
      '#211433',
      '#39204f',
      '#19132f',
      '#43265d',
      '#24143e'
    ]),
    '#c0a1d7',
    0.95
  );

  for (let i = 0; i < 3; i++) {
    const x = serviceLeft + serviceWidth * (i + 1) / 4;
    const pipeWidth = w * (i === 1 ? 0.047 : 0.029);

    paintVerticalPipe(
      ctx,
      x,
      top + 29,
      h - 35,
      pipeWidth,
      style,
      i === 1 ? 'brass' : 'violet'
    );
  }

  const floors = Math.max(1, Math.floor(h / 74));

  for (let i = 0; i < floors; i++) {
    const py = top + 35 + i * 74;

    if (py > -5) break;

    const ledge = roundedPath(
      left + 3,
      py,
      w - 6,
      7,
      1.4
    );

    paintPath(
      ctx,
      ledge,
      linear(ctx, 0, py, 0, py + 7, [
        '#dfcce1',
        '#9984bd',
        '#493261',
        '#301b4b'
      ]),
      '#211338',
      0.78
    );

    for (const side of [-1, 1]) {
      const sx = side * w * 0.339;
      const panelWidth = w * 0.19;

      if (py + 36 < 0) {
        const panel = roundedPath(
          sx - panelWidth * 0.5,
          py + 12,
          panelWidth,
          26,
          2.5
        );

        paintPath(
          ctx,
          panel,
          linear(ctx, sx - panelWidth * 0.5, 0, sx + panelWidth * 0.5, 0, [
            '#281744',
            '#563667',
            '#30214e'
          ]),
          '#b798c9',
          0.8
        );

        const n = quality >= 2 ? 6 : 3;

        for (let k = 0; k < n; k++) {
          const vy = py + 15 + k * 19 / n;

          line(
            ctx,
            sx - panelWidth * 0.37,
            vy,
            sx + panelWidth * 0.37,
            vy,
            rng.chance(0.24) ? '#e2a355' : '#8a709c',
            1.04
          );
        }
      }

      if (quality >= 1) {
        const brace = new Path2D();

        brace.moveTo(side * w * 0.23, py + 8);
        brace.lineTo(side * w * 0.47, py + 56);

        stroke(ctx, brace, '#26153d', 6.8);
        stroke(ctx, brace, '#8462a0', 4.6);

        ctx.save();
        ctx.translate(-0.8, -0.7);
        stroke(ctx, brace, '#cfb3dd', 1.02);
        ctx.restore();
      }
    }
  }

  ctx.restore();

  const topCap = roundedPath(
    left - 1,
    top,
    w + 2,
    19,
    [4, 4, 1, 1]
  );

  paintPath(
    ctx,
    topCap,
    linear(ctx, 0, top, 0, top + 19, [
      style.edge,
      style.face,
      style.shade,
      style.shadow,
      style.recess,
      style.shade
    ]),
    style.recess,
    0.9
  );

  line(
    ctx,
    left + 2,
    top + 2,
    right - 2,
    top + 2,
    '#fff4d2',
    1.25
  );

  line(
    ctx,
    left + 4,
    top + 12.5,
    right - 4,
    top + 12.5,
    section.trim === 'brass' ? '#ffc75c' : '#d7adf5',
    1.08
  );

  for (let i = 0; i < 11; i++) {
    const px = left + w * (i + 0.5) / 11;

    paintPath(
      ctx,
      roundedPath(px - 3.5, top + 5.5, 7, 3.3, 0.7),
      i % 3 === 0 ? '#ffb42e' : '#51446d',
      '#2e1c46',
      0.5
    );
  }

  for (const side of [-1, 1]) {
    const x = side * w * 0.475;

    paintVerticalPipe(
      ctx,
      x,
      top + 19,
      Math.max(1, h - 19),
      8.5,
      style,
      'ceramic'
    );
  }
}

function paintVerticalPipe(ctx, x, y, height, width, style, finish) {
  if (height <= 0 || width <= 0) return;

  const left = x - width * 0.5;

  const palette = finish === 'brass'
    ? ['#43243a', '#b66929', '#ffd16a', '#ffc047', '#754427', '#37213b']
    : finish === 'violet'
      ? ['#251636', '#684681', '#c3a4d9', '#9c71b6', '#4b306a', '#241639']
      : [style.shadow, style.shade, style.lit, style.face, style.shade, style.shadow];

  paintPath(
    ctx,
    roundedPath(left, y, width, height, width * 0.22),
    linear(ctx, left, y, left + width, y, palette),
    style.recess,
    0.67
  );

  const interval = clamp(width * 4.2, 23, 65);

  for (let py = y + 12; py < y + height - 2; py += interval) {
    const collarHeight = clamp(width * 0.39, 1.4, 4.5);

    paintPath(
      ctx,
      roundedPath(
        left - width * 0.13,
        py,
        width * 1.26,
        collarHeight,
        0.6
      ),
      linear(ctx, 0, py, 0, py + collarHeight, [
        style.edge,
        style.shade,
        style.shadow
      ]),
      style.recess,
      0.55
    );
  }
}

function paintTower(ctx, spec, style, quality) {
  const paths = buildTowerPaths(spec);

  if (paths.asymmetric) {
    for (const section of paths.sections) {
      ctx.save();

      ctx.translate(
        section.x,
        section.y + section.height
      );

      paintSpineBay(ctx, section, style, quality);
      ctx.restore();
    }

    return paths;
  }

  softShadow(
    ctx,
    0,
    0,
    paths.width * 0.58,
    clamp(paths.width * 0.05, 3, 18),
    0.53
  );

  for (let i = paths.sections.length - 1; i >= 0; i--) {
    paintTowerSection(ctx, paths.sections[i], style, quality);
  }

  if (
    paths.antennaHeight > 0 &&
    spec.destructibleId !== 'junction-stack'
  ) {
    const topSection = paths.sections[0];

    paintAntenna(
      ctx,
      topSection.x,
      topSection.y,
      paths.antennaHeight,
      style,
      quality
    );

    if (paths.width > 110 && quality >= 1) {
      for (const side of [-1, 1]) {
        paintAntenna(
          ctx,
          topSection.x + side * topSection.width * 0.31,
          topSection.y + 1,
          paths.antennaHeight * (side === 1 ? 0.48 : 0.7),
          style,
          quality
        );
      }
    }
  }

  return paths;
}

function pipePath(points) {
  if (points instanceof Path2D) return points;

  const path = new Path2D();

  if (!points?.length) return path;

  const coords = points.map(point => ({
    x: point.x ?? point[0],
    y: point.y ?? point[1]
  }));

  path.moveTo(coords[0].x, coords[0].y);

  for (let i = 1; i < coords.length - 1; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const c = coords[i + 1];

    const radius = Math.min(
      18,
      Math.hypot(b.x - a.x, b.y - a.y) * 0.4,
      Math.hypot(c.x - b.x, c.y - b.y) * 0.4
    );

    path.arcTo(b.x, b.y, c.x, c.y, radius);
  }

  if (coords.length > 1) {
    const end = coords[coords.length - 1];
    path.lineTo(end.x, end.y);
  }

  return path;
}

function paintConduit(ctx, path, width, style, finish = 'ceramic') {
  const brass = finish === 'brass';
  const dark = finish === 'dark';

  const outer = brass
    ? '#49263a'
    : dark ? '#18142d' : style.recess;

  const base = brass
    ? '#92502a'
    : dark ? '#343154' : style.shadow;

  const middle = brass
    ? '#d28e39'
    : dark ? '#69658c' : style.shade;

  const lit = brass
    ? '#ffda86'
    : dark ? '#9da4c2' : style.face;

  const peak = brass
    ? '#fff0bc'
    : dark ? '#d1d6ec' : style.edge;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  stroke(ctx, path, outer, width + 2.3);
  stroke(ctx, path, base, width);

  ctx.translate(-width * 0.057, -width * 0.078);
  stroke(ctx, path, middle, width * 0.82);

  ctx.translate(-width * 0.049, -width * 0.073);
  stroke(ctx, path, lit, width * 0.49);

  ctx.translate(-width * 0.036, -width * 0.069);
  stroke(ctx, path, peak, Math.max(0.38, width * 0.103));

  ctx.restore();
}

function paintPipeCollar(ctx, x, y, width, angle, style) {
  ctx.save();

  ctx.translate(x, y);
  ctx.rotate(angle);

  const w = width * 0.64;
  const h = width * 1.29;

  const path = roundedPath(-w * 0.5, -h * 0.5, w, h, 1);

  paintPath(
    ctx,
    path,
    linear(ctx, 0, -h * 0.5, 0, h * 0.5, [
      style.shadow,
      style.face,
      style.edge,
      style.shade,
      style.shadow
    ]),
    style.recess,
    0.68
  );

  line(
    ctx,
    -w * 0.18,
    -h * 0.44,
    -w * 0.18,
    h * 0.4,
    '#fff6d8a0',
    0.55
  );

  ctx.restore();
}

function paintPipeNetwork(ctx, spec, style, quality) {
  const rng = createRng(seedOf(spec) ^ 0x3302e);
  const w = Math.max(20, spec.width ?? 300);
  const h = Math.max(15, spec.height ?? 100);

  const count = clamp(
    Math.floor(
      typeof spec.pipes === 'number' ? spec.pipes : 5
    ),
    1,
    16
  );

  const spacing = h / (count + 1);
  const left = -w * 0.5;
  const right = w * 0.5;

  const supportCount = clamp(
    Math.floor(w / 135),
    2,
    14
  );

  for (let i = 0; i < supportCount; i++) {
    const x =
      left + w * (i + 0.45) / supportCount;

    const width = clamp(w * 0.023, 6, 19);

    paintVerticalPipe(
      ctx,
      x,
      -h * 0.91,
      h * 0.93,
      width,
      style,
      'violet'
    );

    const brace = new Path2D();

    brace.moveTo(x, -h * 0.56);
    brace.lineTo(x + width * 2.1, -h * 0.84);

    stroke(ctx, brace, style.recess, width * 0.66);
    stroke(ctx, brace, style.shade, width * 0.48);
  }

  for (let i = 0; i < count; i++) {
    const y = -h + spacing * (i + 1);

    const width = clamp(
      spacing * rng.range(0.38, 0.76),
      2.2,
      19
    );

    const bend = rng.range(w * 0.09, w * 0.33);
    const drop = rng.range(0.3, 0.86) * spacing;

    const x0 = left + rng.range(0, w * 0.085);
    const x1 = right - rng.range(0, w * 0.066);

    const points = [
      [x0, y + drop + spacing * 0.54],
      [x0, y],
      [left + bend, y],
      [left + bend, y - drop],
      [right - bend * 0.64, y - drop],
      [right - bend * 0.64, y],
      [x1, y],
      [x1, Math.min(0, y + spacing * 1.5)]
    ];

    const path = pipePath(points);

    paintConduit(
      ctx,
      path,
      width,
      style,
      i % 4 === 1 ? 'brass' : i % 4 === 3 ? 'dark' : 'ceramic'
    );

    if (quality >= 1) {
      const collars = clamp(Math.floor(w / 83), 2, 16);

      for (let j = 0; j < collars; j++) {
        const t = (j + 0.5) / collars;
        const x = lerp(x0, x1, t);

        const cy =
          x > left + bend &&
          x < right - bend * 0.64
            ? y - drop
            : y;

        paintPipeCollar(ctx, x, cy, width, 0, style);
      }
    }
  }

  if (quality >= 2) {
    for (let i = 0; i < supportCount; i++) {
      const x = left + w * (i + 0.45) / supportCount;

      paintServiceBox(
        ctx,
        x,
        -h * 0.045,
        clamp(w * 0.038, 9, 25),
        clamp(h * 0.15, 7, 24),
        style,
        quality
      );
    }
  }
}

function paintBridge(ctx, spec, style, quality) {
  const w = Math.max(20, spec.width ?? 340);
  const h = Math.max(10, spec.height ?? 62);
  const count = clamp(spec.arches ?? 4, 1, 16);

  const left = -w * 0.5;
  const right = w * 0.5;
  const top = -h;
  const deck = h * 0.3;
  const pitch = w / count;

  const body = new Path2D();

  body.moveTo(left, top + deck);
  body.lineTo(right, top + deck);
  body.lineTo(right, 0);

  for (let i = count - 1; i >= 0; i--) {
    const x = left + i * pitch;
    const pier = clamp(pitch * 0.095, 3, 12);

    body.lineTo(x + pitch - pier, 0);

    body.bezierCurveTo(
      x + pitch - pier,
      top + deck * 1.22,
      x + pier,
      top + deck * 1.22,
      x + pier,
      0
    );

    body.lineTo(x, 0);
  }

  body.closePath();

  ctx.save();
  ctx.translate(1.4, 3.7);

  paintPath(
    ctx,
    body,
    style.recess,
    style.shadow,
    1.2
  );

  ctx.restore();

  paintPath(
    ctx,
    body,
    linear(ctx, 0, top + deck, 0, 0, [
      style.face,
      style.shade,
      style.shadow,
      style.recess
    ]),
    style.recess,
    0.9
  );

  for (let i = 0; i < count; i++) {
    const x = left + i * pitch;
    const pier = clamp(pitch * 0.095, 3, 12);

    const arch = new Path2D();

    arch.moveTo(x + pier, 0);
    arch.bezierCurveTo(
      x + pier,
      top + deck * 1.22,
      x + pitch - pier,
      top + deck * 1.22,
      x + pitch - pier,
      0
    );

    stroke(ctx, arch, style.edge, 1.16);

    if (quality >= 2) {
      const brace = new Path2D();

      brace.moveTo(x + pitch * 0.15, top + deck * 1.04);
      brace.lineTo(x + pitch * 0.5, top + h * 0.58);
      brace.lineTo(x + pitch * 0.85, top + deck * 1.04);

      stroke(ctx, brace, style.recess, 3.2);
      stroke(ctx, brace, style.shade, 1.95);
    }
  }

  const mainDeck = roundedPath(left, top, w, deck, 2.1);

  paintPath(
    ctx,
    mainDeck,
    linear(ctx, 0, top, 0, top + deck, [
      [0, style.edge],
      [0.14, style.face],
      [0.4, style.shade],
      [0.48, style.shadow],
      [0.6, style.recess],
      [0.84, style.shadow],
      [1, style.shade]
    ]),
    style.recess,
    0.85
  );

  const railY = top + deck * 0.62;

  line(ctx, left + 1, railY, right - 1, railY, '#241739', 2.4);
  line(ctx, left + 1, railY, right - 1, railY, style.signal, 0.86);

  const panels = clamp(Math.floor(w / 16), 4, 64);

  for (let i = 0; i < panels; i++) {
    const x = left + w * (i + 0.5) / panels;

    line(
      ctx,
      x,
      top + 1,
      x,
      top + deck * 0.42,
      style.shadow,
      0.74
    );

    if (i % 4 === 0) {
      paintPath(
        ctx,
        roundedPath(x - 2.2, railY - 1.7, 4.4, 3.4, 0.7),
        style.brassLight,
        style.recess,
        0.52
      );
    }
  }

  if (quality >= 1) {
    const overhead = new Path2D();

    overhead.moveTo(left + 3, top - 2.4);
    overhead.lineTo(right - 3, top - 2.4);

    paintConduit(ctx, overhead, 3.5, style, 'brass');

    for (let i = 0; i <= count; i++) {
      const x = left + i * pitch;

      paintPipeCollar(ctx, x, top - 2.4, 3.5, 0, style);
    }
  }
}

function paintRelay(ctx, spec, style, quality) {
  const w = Math.max(14, spec.width ?? 70);
  const h = Math.max(20, spec.height ?? 100);

  const baseHeight = h * 0.16;

  softShadow(ctx, 0, 0, w * 0.73, h * 0.067, 0.67);

  drawCeramicBand(
    ctx,
    0,
    -baseHeight,
    w * 0.49,
    h * 0.032,
    baseHeight * 0.86,
    style
  );

  const body = roundedPath(
    -w * 0.35,
    -h * 0.81,
    w * 0.7,
    h * 0.69,
    w * 0.12
  );

  shadedPlate(
    ctx,
    body,
    [-w * 0.35, -h * 0.81, w * 0.7, h * 0.69],
    style.ceramicPalette,
    {
      outline: style.recess,
      reflection: 0.21,
      reflectedColor: style.reflected,
      rimColor: style.edge,
      specular: 0.27,
      texture: quality >= 3 ? 0.035 : 0,
      wear: 0.21,
      seed: seedOf(spec)
    }
  );

  const isCondenser = kindOf(spec) === 'condenser';

  for (const side of [-1, 1]) {
    const x = side * w * 0.385;

    paintVerticalPipe(
      ctx,
      x,
      -h * 0.72,
      h * 0.58,
      w * 0.098,
      style,
      isCondenser ? 'ceramic' : 'brass'
    );
  }

  const vent = roundedPath(
    -w * 0.235,
    -h * 0.65,
    w * 0.47,
    h * 0.32,
    2.3
  );

  paintPath(ctx, vent, style.recess, style.edge, 0.9);

  for (let i = 0; i < 7; i++) {
    const y = -h * 0.62 + h * 0.04 * i;

    line(
      ctx,
      -w * 0.195,
      y,
      w * 0.195,
      y,
      i === 2 || i === 5 ? style.signal : style.shade,
      1.36
    );
  }

  drawCeramicBand(
    ctx,
    0,
    -h * 0.842,
    w * 0.43,
    h * 0.028,
    h * 0.104,
    style
  );

  const dome = makeDomeShell(
    w * 0.34,
    -h,
    -h * 0.84,
    h * 0.018
  );

  airbrush(
    ctx,
    dome,
    [-w * 0.34, -h, w * 0.68, h * 0.19],
    isCondenser ? MATERIALS.glass : MATERIALS.amberGlass,
    {
      specular: 0.54,
      bounce: 0.32,
      reflectedColor: '#ffd68c'
    }
  );

  stroke(ctx, dome, style.recess, 0.82);

  if (quality >= 2) {
    const badge = roundedPath(
      -w * 0.14,
      -h * 0.272,
      w * 0.28,
      h * 0.064,
      1
    );

    paintPath(ctx, badge, '#f7bb43', '#44233b', 0.7);

    for (let i = -1; i <= 1; i++) {
      line(
        ctx,
        i * w * 0.068 - 1.5,
        -h * 0.262,
        i * w * 0.068 + 0.8,
        -h * 0.218,
        '#4d2640',
        1.1
      );
    }
  }
}

function collapsePart(section, age, index, layout) {
  const t = Math.max(0, age - (section.delay ?? index * layout.sectionDelay));
  const rng = createRng(hash32(0x10ca4 ^ index));

  const direction = layout.direction ?? -1;
  const speed = rng.range(43, 106);
  const twist = rng.range(0.31, 0.96);
  const weight = 1 - index / Math.max(1, layout.sections.length);

  const drop = Math.max(
    0,
    -section.y - section.height + rng.range(2, 16)
  );

  const fall = Math.min(
    drop,
    t * t * (293 + weight * 132)
  );

  const impact = drop > 0
    ? Math.sqrt(drop / (293 + weight * 132))
    : 0;

  const bounceTime = Math.max(0, t - impact);

  const bounce = t > impact
    ? Math.sin(Math.min(Math.PI, bounceTime * 11)) *
      Math.exp(-bounceTime * 5.1) *
      Math.min(19, drop * 0.12)
    : 0;

  return {
    dx: direction * speed * Math.min(t, 1.34) *
      (0.32 + weight * 0.83),
    dy: fall - bounce,
    rotation: direction * twist *
      Math.min(t, 1.15) * (0.3 + weight),
    opacity: 1 - smoothstep(
      layout.duration * 0.76,
      layout.duration + 0.26,
      age
    ),
    active: t > 0
  };
}

function collapseAge(state) {
  return Math.max(
    0,
    state?.collapseAge ??
    state?.age ??
    state?.elapsed ??
    state?.time ??
    0
  );
}

function isCollapsed(state) {
  return Boolean(
    state?.collapsed ||
    state?.destroyed ||
    state?.status === 'collapsed' ||
    state?.state === 'collapsed' ||
    state?.status === 'destroyed'
  );
}

function isCollapsing(state) {
  return Boolean(
    state?.collapsing ||
    state?.status === 'collapsing' ||
    state?.state === 'collapsing' ||
    state?.collapseAge !== undefined
  );
}

function getObservatoryOpenness(state, observatory, frame) {
  const system = frame?.setpieces ?? frame?.game?.setpieces;
  const global = system?.observatory ??
    frame?.state?.observatory;

  const value = state?.openness ??
    state?.openProgress ??
    state?.progress ??
    observatory?.openness ??
    global?.openness ??
    global?.progress ??
    (state?.open || state?.opened ? 1 : 0);

  return saturate(value);
}

export class ArchitectureRenderer {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;

    this._prefix = PREFIX;
    this._quality = RENDER.defaultQuality;
    this._revision = 0;
    this._towerGeometry = new Map();
    this._styles = new Map();
  }

  _style(building, frame) {
    const key = `${seedOf(building)}:${zoneOf(building, frame)}`;

    if (building.style && typeof building.style === 'object') {
      return styleFor(building, frame);
    }

    let style = this._styles.get(key);

    if (!style) {
      style = styleFor(building, frame);

      if (this._styles.size > 512) this._styles.clear();
      this._styles.set(key, style);
    }

    return style;
  }

  _geometry(building) {
    const key = [
      building.id,
      seedOf(building),
      building.width,
      building.height,
      building.sections,
      building.stairs,
      building.x,
      building.y
    ].join(':');

    let paths = this._towerGeometry.get(key);

    if (!paths) {
      paths = buildTowerPaths(building);

      if (this._towerGeometry.size > 192) {
        this._towerGeometry.clear();
      }

      this._towerGeometry.set(key, paths);
    }

    return paths;
  }

  prepareBuilding(
    building,
    scale = 1,
    quality = RENDER.defaultQuality
  ) {
    if (!building) return null;

    const type = kindOf(building);
    const w = Math.max(12, building.width ?? 240);
    const h = Math.max(8, building.height ?? 140);
    const level = clamp(
      Math.round(typeof quality === 'number' ? quality : quality?.level ?? 3),
      0,
      3
    );

    const padding = Math.ceil(
      Math.max(
        7,
        Math.min(36, w * 0.085),
        building.antenna ? h * 0.034 : 0
      )
    );

    const effectiveScale = cacheScale(
      w + padding * 2,
      h + padding * 2,
      scale
    );

    const key = [
      PREFIX,
      type,
      building.id ?? '',
      seedOf(building),
      zoneOf(building),
      w,
      h,
      building.terraces ?? '',
      building.sections ?? '',
      building.ribs ?? '',
      building.windows ?? '',
      building.arches ?? '',
      building.pipes ?? '',
      building.antenna ? 1 : 0,
      building.hatchId ? 1 : 0,
      building.split ? 1 : 0,
      building.stairs ? 1 : 0,
      level,
      Math.round(effectiveScale * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = localLayer(w, h, padding, effectiveScale);
      const ctx = layer.context;
      const style = this._style(building);

      ctx.save();

      switch (type) {
        case 'observatory':
        case 'dome':
        case 'hemisphere':
        case 'cistern':
          paintDome(ctx, building, style, level);
          break;

        case 'steppedTower':
        case 'tower':
        case 'spire':
          paintTower(ctx, building, style, level);
          break;

        case 'bridge':
        case 'viaduct':
          paintBridge(ctx, building, style, level);
          break;

        case 'pipes':
        case 'pipeNetwork':
        case 'conduits':
          paintPipeNetwork(ctx, building, style, level);
          break;

        case 'relay':
        case 'condenser':
        case 'vent':
          paintRelay(ctx, building, style, level);
          break;

        default:
          if (h > w * 0.83) {
            paintTower(ctx, building, style, level);
          } else {
            paintDome(ctx, building, style, level);
          }
          break;
      }

      ctx.restore();

      layer.kind = type;
      layer.buildingId = building.id;
      layer.quality = level;
      layer.paintScale = effectiveScale;

      return layer;
    });
  }

  drawDistrict(ctx, frame, district, layer) {
    if (!district) return;

    const buildings = Array.isArray(district)
      ? district
      : district.buildings ??
        district.landmarks ??
        district.items ??
        [];

    const selected = [];

    for (const building of buildings) {
      if (!building || building.visible === false) continue;

      if (
        layer !== undefined &&
        layer !== null &&
        (building.layer ?? LAYERS.MIDDLE) !== layer
      ) continue;

      const bounds = architectureBounds(building, frame);

      if (!visible(frame, bounds)) continue;

      selected.push(building);
    }

    selected.sort((a, b) =>
      (a.layer ?? LAYERS.MIDDLE) - (b.layer ?? LAYERS.MIDDLE) ||
      (a.depth ?? 1) - (b.depth ?? 1) ||
      (a.y ?? 0) - (b.y ?? 0) ||
      (a.x ?? 0) - (b.x ?? 0)
    );

    for (const building of selected) {
      this.drawBuilding(ctx, frame, building);
    }
  }

  drawBuilding(ctx, frame, building) {
    if (!building || building.visible === false) return;

    const type = kindOf(building);
    const state = getState(frame, building);

    if (
      isCollapsed(state) &&
      type !== 'steppedTower' &&
      type !== 'observatory'
    ) {
      this.drawRubble(ctx, frame, {
        ...building,
        ...state,
        width: building.width,
        height: building.height,
        seed: seedOf(building)
      });

      return;
    }

    switch (type) {
      case 'dome':
      case 'hemisphere':
      case 'cistern':
        this.drawDome(ctx, frame, building);
        return;

      case 'observatory':
        this.drawObservatory(ctx, frame, building);
        return;

      case 'tower':
      case 'spire':
      case 'steppedTower':
        this.drawSteppedTower(ctx, frame, building);
        return;

      case 'bridge':
      case 'viaduct':
        this.drawBridge(ctx, building, frame);
        return;

      default:
        this._drawStatic(ctx, frame, building);
        break;
    }
  }

  _withPlacement(ctx, frame, building, draw) {
    const base = architectureBase(building, frame);

    ctx.save();

    ctx.translate(base.x, base.y);
    ctx.scale(base.scale, base.scale);

    const depth = base.depth;

    if (!building.interactive && depth < 1) {
      ctx.globalAlpha *= lerp(0.49, 1, smoothstep(0.09, 0.93, depth));
    }

    if (Number.isFinite(building.opacity)) {
      ctx.globalAlpha *= saturate(building.opacity);
    }

    try {
      draw(base);
    } finally {
      ctx.restore();
    }
  }

  _drawStatic(ctx, frame, building) {
    const quality = qualityOf(frame);
    const style = this._style(building, frame);

    this._withPlacement(ctx, frame, building, base => {
      const layer = this.prepareBuilding(
        building,
        scaleOf(frame) * base.scale,
        quality
      );

      drawLayer(ctx, layer);

      const type = kindOf(building);

      if (type === 'relay' || type === 'condenser') {
        const t = timeOf(frame);
        const h = building.height ?? 100;
        const w = building.width ?? 70;
        const state = getState(frame, building);

        const signal = type === 'condenser'
          ? style.accent
          : style.signal;

        glow(
          ctx,
          0,
          -h * 0.91,
          w * 0.36,
          signal,
          0.22 + 0.08 * Math.sin(t * 4.3 + seedOf(building))
        );

        if (state?.hitFlash > 0 || state?.flash > 0) {
          glow(
            ctx,
            0,
            -h * 0.56,
            h * 0.67,
            '#fff4b6',
            saturate((state.hitFlash ?? state.flash) * 8) * 0.48
          );
        }
      }

      if (
        (type === 'pipes' || type === 'pipeNetwork') &&
        quality > 0
      ) {
        const w = building.width ?? 300;
        const h = building.height ?? 100;
        const t = timeOf(frame);
        const count = clamp(Math.floor(w / 155), 2, 9);

        for (let i = 0; i < count; i++) {
          const x = -w * 0.5 + w * (i + 0.45) / count;
          const y = -h * 0.12;
          const a = 0.5 + Math.sin(t * 1.8 + i * 2.3) * 0.5;

          glow(ctx, x, y, 5.5, style.signal, 0.15 + a * 0.19);
        }
      }
    });
  }

  drawDome(ctx, frame, dome) {
    const style = this._style(dome, frame);
    const quality = qualityOf(frame);
    const paths = buildDomePaths(dome);
    const time = timeOf(frame);

    this._withPlacement(ctx, frame, dome, base => {
      const layer = this.prepareBuilding(
        dome,
        scaleOf(frame) * base.scale,
        quality
      );

      drawLayer(ctx, layer);

      if (dome.hatchId) {
        const hatchState = getHatchState(frame, dome.hatchId, dome);

        const openness = saturate(
          hatchState?.openness ??
          hatchState?.progress ??
          hatchState?.openAmount ??
          dome.openness ??
          0
        );

        const hatchWidth = clamp(
          dome.width * 0.32,
          49,
          106
        );

        const hatchY = paths.top + Math.max(5, dome.height * 0.075);

        this.drawHatch(ctx, {
          id: dome.hatchId,
          x: 0,
          y: hatchY,
          width: hatchWidth,
          height: clamp(dome.height * 0.16, 10, 23),
          style,
          seed: seedOf(dome),
          time,
          active: hatchState?.active ?? openness > 0,
          quality
        }, openness);
      }

      if (quality >= 1 && paths.width > 140) {
        const x = paths.rx * 0.78;
        const y = paths.equator + paths.lip * 0.4;

        for (const side of [-1, 1]) {
          const phase = time * 2.14 + seedOf(dome) * 0.002 + side;
          const blink = smoothstep(0.14, 0.87, Math.sin(phase));

          const sx = x * side;

          paintPath(
            ctx,
            ellipsePath(sx, y, 1.4, 1.05),
            '#ffb12f',
            '#fff2a1',
            0.42
          );

          if (blink > 0.02) {
            glow(
              ctx,
              sx,
              y,
              8.5,
              style.signal,
              blink * 0.33
            );
          }
        }
      }

      if (quality >= 2 && !dome.hatchId && !dome.split) {
        const u = 0.5 + 0.5 * Math.sin(
          time * 0.22 + seedOf(dome) * 0.007
        );

        ctx.save();
        ctx.clip(paths.shell);

        wash(
          ctx,
          -paths.rx * (0.61 - u * 0.17),
          paths.top + paths.domeHeight * 0.24,
          paths.rx * 0.26,
          paths.domeHeight * 0.057,
          '#fffbe3',
          0.115,
          -0.51
        );

        ctx.restore();
      }
    });
  }

  _spineBayLayer(section, style, quality, scale) {
    const w = section.width;
    const h = section.height;
    const padding = 8;
    const s = cacheScale(w + 16, h + 16, scale);

    const key = [
      PREFIX,
      'spine',
      section.id,
      section.seed,
      w,
      h,
      style.zoneId,
      quality,
      Math.round(s * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = localLayer(w, h, padding, s);

      paintSpineBay(
        layer.context,
        section,
        style,
        quality
      );

      return layer;
    });
  }

  _sectionLayer(section, style, quality, scale) {
    const padding = 12;
    const w = section.width;
    const h = section.height;

    const s = cacheScale(w + padding * 2, h + padding * 2, scale);

    const key = [
      PREFIX,
      'section',
      section.id,
      section.seed,
      style.zoneId,
      w,
      h,
      quality,
      Math.round(s * 1000)
    ].join(':');

    return this.cache.get(key, () => {
      const layer = localLayer(w, h, padding, s);
      const ctx = layer.context;

      ctx.save();
      ctx.translate(-section.x, -section.y - section.height);

      paintTowerSection(ctx, section, style, quality);

      ctx.restore();

      return layer;
    });
  }

  drawSteppedTower(ctx, frame, tower) {
    const style = this._style(tower, frame);
    const state = getState(frame, tower);
    const quality = qualityOf(frame);
    const paths = this._geometry(tower);

    const collapsed = isCollapsed(state);
    const collapsing = isCollapsing(state);

    if (collapsed) {
      this.drawRubble(ctx, frame, {
        ...tower,
        ...state,
        x: tower.x,
        y: tower.y,
        width: tower.width,
        height: tower.height,
        seed: seedOf(tower)
      });

      return;
    }

    this._withPlacement(ctx, frame, tower, base => {
      const scale = scaleOf(frame) * base.scale;

      if (paths.asymmetric) {
        for (const section of paths.sections) {
          const bounds = {
            left: base.x + section.left * base.scale,
            right: base.x + section.right * base.scale,
            top: base.y + section.top * base.scale,
            bottom: base.y + section.bottom * base.scale
          };

          if (!visible(frame, bounds)) continue;

          const layer = this._spineBayLayer(
            section,
            style,
            quality,
            scale
          );

          ctx.save();

          ctx.translate(
            section.x,
            section.y + section.height
          );

          drawLayer(ctx, layer);
          ctx.restore();

          const time = timeOf(frame);
          const running = 0.5 + 0.5 * Math.sin(
            time * 4.5 - section.index * 0.74
          );

          const y = section.y + 11.5;

          if (quality >= 1) {
            luminousLine(
              ctx,
              [
                [section.left + 10, y],
                [section.right - 10, y]
              ],
              section.trim === 'brass' ? '#ffae35' : '#c571ff',
              0.72,
              0.29 + running * 0.29
            );
          }
        }

        return;
      }

      if (
        collapsing &&
        tower.destructibleId === 'junction-stack'
      ) {
        const layout = DESTRUCTIBLE_LAYOUTS['junction-stack'];
        const age = collapseAge(state);

        softShadow(
          ctx,
          -Math.min(80, age * 56),
          0,
          tower.width * 0.71,
          19,
          0.62
        );

        if (age > 0.6) {
          this._paintRubbleLocal(
            ctx,
            tower,
            style,
            quality,
            smoothstep(0.6, 1.85, age)
          );
        }

        for (let i = paths.sections.length - 1; i >= 0; i--) {
          const section = paths.sections[i];

          const external = Array.isArray(state?.sections)
            ? state.sections.find(item => item.id === section.id) ??
              state.sections[i]
            : state?.sections?.[section.id];

          const sample = collapsePart(section, age, i, layout);

          const dx = external?.dx ??
            external?.offsetX ??
            sample.dx;

          const dy = external?.dy ??
            external?.offsetY ??
            sample.dy;

          const rotation = external?.rotation ??
            external?.angle ??
            sample.rotation;

          const opacity = external?.opacity ?? sample.opacity;

          if (opacity <= 0.001 || external?.visible === false) continue;

          const layer = this._sectionLayer(
            section,
            style,
            quality,
            scale
          );

          ctx.save();

          ctx.globalAlpha *= saturate(opacity);

          ctx.translate(
            section.x + dx,
            section.y + section.height * 0.5 + dy
          );

          ctx.rotate(rotation);
          ctx.translate(0, section.height * 0.5);

          drawLayer(ctx, layer);

          if (sample.active && age < 1.72) {
            const heat = 1 - smoothstep(0.64, 1.72, age);

            glow(
              ctx,
              -section.width * 0.26,
              -section.height * 0.23,
              section.width * 0.43,
              '#ff6620',
              heat * 0.24
            );
          }

          ctx.restore();
        }

        return;
      }

      const layer = this.prepareBuilding(tower, scale, quality);
      drawLayer(ctx, layer);

      const time = timeOf(frame);

      if (tower.antenna && paths.antennaHeight > 0) {
        const top = paths.sections[0];
        const y = tower.destructibleId === 'junction-stack'
          ? -tower.height + 3.6
          : top.y - paths.antennaHeight;

        const period = 1.67;
        const phase =
          time / period +
          (seedOf(tower) & 255) / 255;

        const pulse = Math.pow(
          Math.max(0, Math.cos(phase * TAU)),
          12
        );

        glow(
          ctx,
          top.x,
          y,
          7.5 + pulse * 4,
          '#ff4936',
          0.26 + pulse * 0.62
        );

        paintPath(
          ctx,
          ellipsePath(top.x, y, 1.1, 1.1),
          pulse > 0.4 ? '#fff9c3' : '#ff643f'
        );
      }

      if (quality >= 2 && paths.sections.length > 2) {
        for (let i = 1; i < paths.sections.length; i += 2) {
          const section = paths.sections[i];

          const lightX = section.right - section.width * 0.08;
          const lightY = section.y + section.height * 0.12;

          const signal = 0.5 + 0.5 * Math.sin(
            time * 2.8 + i * 1.71 + seedOf(tower)
          );

          glow(
            ctx,
            lightX,
            lightY,
            4.8,
            style.signal,
            0.13 + signal * 0.18
          );
        }
      }
    });
  }

  drawTowerSection(ctx, section, style) {
    if (!section) return;

    const finish = style?.face
      ? style
      : createBuildingStyle(
          section.seed ?? 0,
          style?.zoneId ?? 'city'
        );

    paintTowerSection(
      ctx,
      section,
      finish,
      section.quality ?? this._quality
    );
  }

  drawObservatory(ctx, frame, observatory) {
    const state = getState(frame, observatory);

    const openness = getObservatoryOpenness(
      state,
      observatory,
      frame
    );

    const style = this._style(observatory, frame);
    const quality = qualityOf(frame);
    const layout = DESTRUCTIBLE_LAYOUTS['observatory-shell'];
    const time = timeOf(frame);

    this._withPlacement(ctx, frame, observatory, base => {
      const scale = scaleOf(frame) * base.scale;

      const layer = this.prepareBuilding(
        {
          ...observatory,
          split: true
        },
        scale,
        quality
      );

      const w = observatory.width ?? layout.width;
      const h = observatory.height ?? layout.height;
      const eased = smoothstep(0, 1, openness);

      if (openness <= 0.001) {
        drawLayer(ctx, layer);
      } else {
        this.drawInterior(
          ctx,
          {
            ...observatory,
            x: 0,
            y: 0,
            local: true,
            style,
            time,
            quality
          },
          openness
        );

        const displacement = layout.separation * eased;
        const tilt = layout.rotation * eased;
        const drop = h * 0.18 * eased;

        for (const side of [-1, 1]) {
          ctx.save();

          const hingeX = side * w * 0.478;
          const hingeY = -h * 0.065;

          ctx.translate(
            hingeX + side * displacement,
            hingeY + drop
          );

          ctx.rotate(side * tilt);
          ctx.translate(-hingeX, -hingeY);

          ctx.beginPath();

          if (side < 0) {
            ctx.rect(
              -layer.originX - 2,
              -layer.originY - 2,
              layer.originX + 2.2,
              layer.height + 4
            );
          } else {
            ctx.rect(
              -0.2,
              -layer.originY - 2,
              layer.width - layer.originX + 2.2,
              layer.height + 4
            );
          }

          ctx.clip();
          drawLayer(ctx, layer);

          const cut = new Path2D();

          cut.moveTo(side * 1.6, -h + 2);
          cut.lineTo(side * 1.6, -h * 0.03);

          stroke(ctx, cut, style.recess, 6.3);
          stroke(ctx, cut, style.brass, 3.2);
          stroke(ctx, cut, '#fff9bf', 0.97);

          if (quality >= 1) {
            for (let j = 0; j < 12; j++) {
              const y = -h * (0.07 + j * 0.077);
              const px = side * 3.5;

              line(
                ctx,
                px,
                y,
                px + side * 6.2,
                y + 3.1,
                j % 3 === 0 ? '#ffca4c' : style.shadow,
                1.73
              );
            }
          }

          ctx.restore();

          if (openness < 0.95) {
            glow(
              ctx,
              side * displacement * 0.88,
              -h * 0.13,
              h * 0.32,
              '#ff8724',
              Math.sin(openness * Math.PI) * 0.48
            );
          }
        }
      }

      const railY = -h * 0.045;

      const rail = curvedBandPath(
        0,
        railY,
        w * 0.51,
        h * 0.045,
        h * 0.055
      );

      paintPath(
        ctx,
        rail,
        linear(ctx, -w * 0.5, railY, w * 0.5, railY, [
          style.shadow,
          style.face,
          style.brassLight,
          style.shade,
          style.shadow,
          style.recess
        ]),
        style.recess,
        1.2
      );

      stroke(
        ctx,
        bandCurve(0, railY, w * 0.51, h * 0.045),
        style.edge,
        1.1
      );

      const lampCount = quality >= 2 ? 27 : 15;

      for (let i = 0; i < lampCount; i++) {
        const u = -0.94 + 1.88 * i / Math.max(1, lampCount - 1);

        const x = u * w * 0.51;
        const y = bandY(railY, h * 0.045, u) + h * 0.021;

        const signal =
          Math.pow(
            Math.max(0, Math.cos(time * 5 - i * 0.72)),
            3
          );

        paintPath(
          ctx,
          roundedPath(x - 2.2, y - 0.95, 4.4, 1.9, 0.63),
          signal > 0.53 ? '#fff8be' : '#ff8e25',
          '#47213b',
          0.38
        );

        if (signal > 0.5 && quality >= 1) {
          glow(ctx, x, y, 6.2, '#ff8722', signal * 0.43);
        }
      }
    });
  }

  drawHatch(ctx, hatch, openness = 0) {
    if (!hatch) return;

    const p = saturate(openness);

    const x = hatch.x ?? 0;
    const y = hatch.y ?? 0;

    const w = Math.max(8, hatch.width ?? 74);
    const h = Math.max(4, hatch.height ?? 15);

    const rx = w * 0.5;
    const ry = h * 0.5;

    const style = hatch.style?.face
      ? hatch.style
      : createBuildingStyle(hatch.seed ?? 0, hatch.zoneId ?? 'city');

    ctx.save();
    ctx.translate(x, y);

    const shadow = ellipsePath(0, 1.4, rx * 1.11, ry * 1.2);

    paintPath(
      ctx,
      shadow,
      '#21163bb5',
      style.shadow,
      1.05
    );

    const flange = ellipsePath(0, 0, rx * 1.09, ry * 1.16);

    paintPath(
      ctx,
      flange,
      linear(ctx, -rx, -ry, rx, ry, [
        style.shadow,
        style.edge,
        style.face,
        style.shade,
        style.shadow,
        style.reflected
      ]),
      style.recess,
      0.87
    );

    const inside = ellipsePath(0, 0, rx * 0.94, ry * 0.88);

    paintPath(
      ctx,
      inside,
      radial(
        ctx,
        0,
        0,
        0,
        0,
        0,
        rx,
        [
          [0, '#0b0925'],
          [0.54, '#221336'],
          [0.86, '#5e3656'],
          [1, '#ad6a4d']
        ]
      ),
      style.recess,
      1.15
    );

    ctx.save();
    ctx.clip(inside);

    if (p > 0.01) {
      wash(
        ctx,
        0,
        ry * 0.68,
        rx * 0.86,
        ry,
        '#ff6731',
        0.48 * p
      );

      const opening = rx * 0.95 * p;

      for (let i = -4; i <= 4; i++) {
        const px = i * rx * 0.18;

        if (Math.abs(px) > opening) continue;

        line(
          ctx,
          px,
          -ry * 0.61,
          px,
          ry * 0.86,
          '#78608a',
          0.65
        );
      }
    }

    for (const side of [-1, 1]) {
      const shift = side * rx * p;
      const left = side < 0 ? -rx + shift : shift;

      const panel = roundedPath(
        left,
        -ry,
        rx,
        ry * 2,
        1
      );

      paintPath(
        ctx,
        panel,
        linear(ctx, 0, -ry, 0, ry, [
          style.edge,
          style.face,
          style.shade,
          style.shadow
        ]),
        style.recess,
        0.7
      );

      for (let i = 1; i < 5; i++) {
        const px = left + rx * i / 5;

        line(
          ctx,
          px,
          -ry,
          px + 1.5,
          ry,
          style.shadow,
          0.55
        );

        line(
          ctx,
          px - 0.5,
          -ry,
          px + 1,
          ry,
          style.edge,
          0.39
        );
      }

      const edge = side < 0 ? left + rx : left;

      line(ctx, edge, -ry, edge, ry, style.brassDark, 2);
      line(ctx, edge - side * 0.4, -ry, edge - side * 0.4, ry, style.brassLight, 0.65);
    }

    ctx.restore();

    for (const side of [-1, 1]) {
      const sx = side * rx * 0.95;

      const hinge = roundedPath(
        sx - w * 0.054,
        -ry * 0.82,
        w * 0.108,
        ry * 1.64,
        1.1
      );

      metal(
        ctx,
        hinge,
        [sx - w * 0.054, -ry * 0.82, w * 0.108, ry * 1.64],
        'brass'
      );

      const blink = 0.5 + 0.5 * Math.sin(
        (hatch.time ?? 0) * 6.2 + side
      );

      const signal = p > 0.1 ? '#ff6631' : '#55dce9';

      paintPath(
        ctx,
        ellipsePath(sx, -ry * 0.18, 1.23, 1.04),
        signal,
        '#fff7ce',
        0.42
      );

      if (hatch.active || p > 0.03) {
        glow(
          ctx,
          sx,
          -ry * 0.18,
          5.4,
          signal,
          0.24 + blink * 0.49
        );
      }
    }

    ctx.restore();
  }

  drawPipeNetwork(ctx, network, time = 0) {
    if (!network) return;

    const style = network.style?.face
      ? network.style
      : this._style(network);

    const quality = network.quality ?? this._quality;

    const entries = Array.isArray(network)
      ? network
      : Array.isArray(network.pipes)
        ? network.pipes
        : network.points || network.path
          ? [network]
          : null;

    ctx.save();

    if (entries) {
      if (network.local) {
        ctx.translate(network.x ?? 0, network.y ?? 0);
      }

      for (const entry of entries) {
        const path = entry.path instanceof Path2D
          ? entry.path
          : pipePath(entry.points ?? entry.path ?? []);

        const width = entry.width ?? entry.radius * 2;

        paintConduit(
          ctx,
          path,
          Number.isFinite(width) ? width : 8,
          style,
          entry.finish ?? entry.material ?? 'ceramic'
        );

        for (const collar of entry.collars ?? []) {
          paintPipeCollar(
            ctx,
            collar.x,
            collar.y,
            collar.width ?? entry.width ?? 8,
            collar.angle ?? 0,
            style
          );
        }

        if (entry.signal) {
          const position = entry.signal;

          const pulse = 0.5 + 0.5 * Math.sin(
            time * (position.rate ?? 2.3) +
            (position.phase ?? 0)
          );

          glow(
            ctx,
            position.x,
            position.y,
            position.radius ?? 8,
            position.color ?? style.signal,
            0.15 + pulse * 0.4
          );
        }
      }
    } else {
      ctx.translate(network.x ?? 0, network.y ?? 0);

      paintPipeNetwork(ctx, network, style, quality);
    }

    ctx.restore();
  }

  drawBridge(ctx, bridge, frame = {}) {
    const quality = qualityOf(frame);
    const style = this._style(bridge, frame);

    this._withPlacement(ctx, frame, bridge, base => {
      const layer = this.prepareBuilding(
        bridge,
        scaleOf(frame) * base.scale,
        quality
      );

      drawLayer(ctx, layer);

      if (quality < 1) return;

      const w = bridge.width ?? 340;
      const h = bridge.height ?? 62;
      const t = timeOf(frame);
      const count = clamp(Math.round(w / 50), 3, 22);

      for (let i = 0; i < count; i++) {
        const x = -w * 0.5 + w * (i + 0.5) / count;
        const y = -h * 0.814;

        const flash = Math.max(
          0,
          Math.sin(t * 3.8 - i * 0.94)
        );

        if (flash < 0.35) continue;

        glow(ctx, x, y, 5.6, style.signal, flash * 0.24);

        paintPath(
          ctx,
          roundedPath(x - 1.55, y - 0.53, 3.1, 1.06, 0.3),
          '#fff4b7'
        );
      }
    });
  }

  drawInterior(ctx, building, exposure = 1) {
    const p = saturate(exposure);

    if (!building || p <= 0) return;

    const style = building.style?.face
      ? building.style
      : this._style(building);

    const w = building.width ?? 300;
    const h = building.height ?? 150;
    const time = building.time ?? 0;
    const quality = building.quality ?? this._quality;

    const rx = w * 0.464;
    const ry = h * 0.14;
    const floor = -h * 0.073;

    ctx.save();

    if (!building.local) {
      ctx.translate(building.x ?? 0, building.y ?? 0);
    }

    ctx.globalAlpha *= smoothstep(0, 0.18, p);

    const openingWidth = rx * clamp(p * 1.6, 0.06, 1.04);

    const cavity = ellipsePath(
      0,
      floor,
      openingWidth,
      ry * 1.03
    );

    paintPath(
      ctx,
      cavity,
      radial(ctx, 0, floor, 0, 0, floor, openingWidth, [
        [0, '#080820'],
        [0.58, '#130c28'],
        [0.83, '#392040'],
        [0.97, '#75304a'],
        [1, '#e16935']
      ]),
      style.recess,
      2.6
    );

    ctx.save();
    ctx.clip(cavity);

    wash(
      ctx,
      0,
      floor + ry * 0.45,
      openingWidth,
      ry * 0.86,
      '#ff5c17',
      0.62
    );

    const n = quality >= 2 ? 18 : 10;

    for (let i = 0; i < n; i++) {
      const x = -openingWidth + openingWidth * 2 * (i + 0.5) / n;
      const u = x / Math.max(0.001, openingWidth);
      const length = ry * Math.sqrt(Math.max(0, 1 - u * u));

      line(
        ctx,
        x,
        floor - length,
        x + 2,
        floor + length,
        '#6b4966',
        2.6
      );

      line(
        ctx,
        x - 0.62,
        floor - length,
        x + 1.4,
        floor + length,
        '#c7a1a2',
        0.73
      );
    }

    ctx.restore();

    const rings = quality >= 2 ? 4 : 2;

    for (let i = 0; i < rings; i++) {
      const k = 1 - i * 0.094;

      const ring = ellipsePath(
        0,
        floor - 2.2 - i * 2.8,
        openingWidth * k,
        ry * k
      );

      stroke(ctx, ring, style.recess, 4.2);
      stroke(ctx, ring, i % 2 ? style.brass : style.shade, 2.6);

      ctx.save();
      ctx.translate(-0.43, -0.7);

      stroke(
        ctx,
        ring,
        i % 2 ? style.brassLight : style.edge,
        0.8
      );

      ctx.restore();
    }

    const lamps = quality >= 2 ? 22 : 12;

    for (let i = 0; i < lamps; i++) {
      const a = i / lamps * TAU;
      const x = Math.cos(a) * openingWidth * 0.94;
      const y = floor - 3 + Math.sin(a) * ry * 0.94;

      const pulse = 0.5 + 0.5 * Math.sin(
        time * 5.2 - a * 4
      );

      paintPath(
        ctx,
        ellipsePath(x, y, 1.9, 1.35),
        pulse > 0.62 ? '#fff4b0' : '#ff7b23',
        '#491c32',
        0.48
      );

      if (pulse > 0.6 && quality >= 1) {
        glow(
          ctx,
          x,
          y,
          9,
          '#ff6a18',
          pulse * 0.48
        );
      }
    }

    ctx.restore();
  }

  _paintRubbleLocal(ctx, rubble, style, quality, opacity = 1) {
    const width = Math.max(18, rubble.width ?? 100);

    const height = Math.min(
      width * 0.36,
      Math.max(12, (rubble.height ?? 100) * 0.25)
    );

    const rng = createRng(seedOf(rubble) ^ 0xe9138);
    const count = clamp(
      Math.floor(width / 8) + 5,
      7,
      quality >= 2 ? 50 : 26
    );

    ctx.save();
    ctx.globalAlpha *= saturate(opacity);

    softShadow(ctx, -width * 0.04, 0, width * 0.73, height * 0.31, 0.69);

    const chunks = [];

    for (let i = 0; i < count; i++) {
      const u = rng.range(-1, 1);

      const extent = 1 - Math.pow(Math.abs(u), 1.32);
      const w = rng.range(0.04, 0.21) * width;
      const h = rng.range(0.15, 0.69) * height;

      chunks.push({
        x: u * width * 0.57 - width * 0.04,
        y: -extent * height * rng.range(0.05, 0.61),
        width: w,
        height: h,
        angle: rng.range(-0.89, 0.89),
        variation: rng(),
        finish: rng.int(0, 3)
      });
    }

    chunks.sort((a, b) => a.y - b.y);

    for (const chunk of chunks) {
      const w = chunk.width;
      const h = chunk.height;

      ctx.save();
      ctx.translate(chunk.x, chunk.y);
      ctx.rotate(chunk.angle);

      const shape = polygonPath([
        [-w * 0.5, -h * 0.43],
        [-w * 0.13, -h * 0.55],
        [w * 0.38, -h * 0.4],
        [w * 0.5, h * 0.12],
        [w * 0.21, h * 0.42],
        [-w * 0.38, h * 0.31]
      ]);

      const colors = chunk.finish === 0
        ? ['#edb55e', '#a06331', '#513041']
        : chunk.finish === 1
          ? ['#a78cae', '#5a426e', '#2e1b43']
          : [style.face, style.shade, style.shadow];

      paintPath(
        ctx,
        shape,
        linear(ctx, -w * 0.3, -h * 0.5, w * 0.3, h * 0.5, colors),
        style.recess,
        0.8
      );

      line(
        ctx,
        -w * 0.38,
        -h * 0.415,
        w * 0.27,
        -h * 0.401,
        style.edge,
        0.64
      );

      if (quality >= 2 && chunk.variation > 0.37) {
        line(
          ctx,
          -w * 0.25,
          h * 0.05,
          w * 0.36,
          h * 0.08,
          style.recess,
          1.12
        );
      }

      ctx.restore();
    }

    ctx.restore();
  }

  drawRubble(ctx, frame, rubble) {
    if (!rubble) return;

    const style = this._style(rubble, frame);
    const quality = qualityOf(frame);

    this._withPlacement(ctx, frame, rubble, () => {
      this._paintRubbleLocal(ctx, rubble, style, quality);

      const heat = saturate(
        rubble.heat ??
        1 - smoothstep(1.6, 7, rubble.age ?? 6)
      );

      if (heat <= 0.01) return;

      const t = timeOf(frame);
      const w = rubble.width ?? 100;

      const rng = createRng(seedOf(rubble) ^ 0xfa34);

      const points = quality >= 2 ? 7 : 3;

      for (let i = 0; i < points; i++) {
        const x = rng.range(-w * 0.41, w * 0.41);
        const y = -rng.range(2, w * 0.12);

        const flicker = 0.68 + 0.32 * Math.sin(
          t * rng.range(4, 11) + i * 1.9
        );

        glow(
          ctx,
          x,
          y,
          rng.range(5, 14),
          '#ff5e14',
          heat * flicker * 0.76
        );

        line(
          ctx,
          x - 1.3,
          y,
          x + 1.6,
          y - 0.9,
          alphaColor('#ffe775', heat * flicker),
          0.87
        );
      }
    });
  }

  invalidate() {
    this.cache.invalidate(this._prefix);
    this._towerGeometry.clear();
    this._styles.clear();
    this._revision++;

    return this;
  }
}