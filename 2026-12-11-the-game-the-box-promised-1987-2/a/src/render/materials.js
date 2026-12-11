import {
  TAU,
  clamp,
  saturate,
  lerp,
  createRng,
  hash32
} from '../core/math.js';

import {
  PALETTES,
  RENDER
} from '../data/tuning.js';

import { createLayer } from './surface.js';

// Palette entries run from occlusion through local color to reflected
// highlights. Chrome deliberately reverses direction at the horizon.

function palette(colors) {
  return Object.freeze(colors.slice());
}

export const MATERIALS = Object.freeze({
  cobalt: PALETTES.cobalt,
  blue: PALETTES.cobalt,
  cobaltDark: PALETTES.cobaltDark,
  gold: PALETTES.gold,
  yellow: PALETTES.gold,
  skin: PALETTES.skin,
  ivory: PALETTES.ivory,
  ceramic: PALETTES.ivory,
  lavender: PALETTES.lavender,
  brass: PALETTES.brass,
  chrome: PALETTES.chrome,
  violet: PALETTES.violet,
  fire: PALETTES.fire,
  palm: PALETTES.palm,

  midnight: palette([
    '#040820',
    '#0b1234',
    '#141f4d',
    '#283868',
    '#495c92',
    '#819bd0',
    '#d4eaff'
  ]),

  indigo: palette([
    '#090727',
    '#171448',
    '#30236f',
    '#4d3c9b',
    '#7964c6',
    '#af99ec',
    '#e7deff'
  ]),

  rubber: palette([
    '#07091d',
    '#10152e',
    '#202949',
    '#344263',
    '#4d6282',
    '#7489a6'
  ]),

  darkChrome: palette([
    '#050a21',
    '#1b2546',
    '#4f6180',
    '#a0c1d7',
    '#d3ecf3',
    '#51688b',
    '#17213d'
  ]),

  silver: palette([
    '#1c1d40',
    '#545676',
    '#9a9eb5',
    '#edf2eb',
    '#ffffff',
    '#a4b5ca',
    '#4a5271'
  ]),

  copper: palette([
    '#37142b',
    '#6b2a32',
    '#a34930',
    '#d57238',
    '#f6ab61',
    '#ffdb9b',
    '#fff1d2'
  ]),

  bronze: palette([
    '#2c182c',
    '#583025',
    '#90522b',
    '#bc7e37',
    '#e7b55b',
    '#ffe09b',
    '#fff5d1'
  ]),

  heated: palette([
    '#44112c',
    '#852035',
    '#c32b19',
    '#ef5011',
    '#ff9820',
    '#ffdb58',
    '#fff8ce'
  ]),

  glass: palette([
    '#050e32',
    '#0c2152',
    '#0f5391',
    '#137eb7',
    '#4acfe2',
    '#a7f1f6',
    '#f1ffff'
  ]),

  amberGlass: palette([
    '#34162a',
    '#6f2619',
    '#a64a0c',
    '#e38710',
    '#ffc12e',
    '#fff099',
    '#fffdd8'
  ]),

  optic: palette([
    '#45133b',
    '#751444',
    '#bd164c',
    '#f93154',
    '#ff7855',
    '#ffd38b',
    '#fffde0'
  ]),

  pressureFabric: palette([
    '#0a1235',
    '#12275a',
    '#1b4179',
    '#2865a1',
    '#468bc4',
    '#7cbde5'
  ]),

  plum: palette([
    '#160d2d',
    '#371638',
    '#5d2251',
    '#933d78',
    '#c66ba0',
    '#eca1c7',
    '#ffe1e6'
  ]),

  stone: palette([
    '#302445',
    '#5d486c',
    '#8a7793',
    '#b4a5b8',
    '#d5c9cc',
    '#eee3d8',
    '#fff8df'
  ]),

  graphite: palette([
    '#07091c',
    '#18192d',
    '#292c43',
    '#434b67',
    '#6c7890',
    '#a0adbf'
  ]),

  trunk: palette([
    '#24122e',
    '#492333',
    '#754134',
    '#a05e36',
    '#c88a4d',
    '#eabc73'
  ]),

  fireWhite: palette([
    '#af2439',
    '#ee400d',
    '#ff820c',
    '#ffbf24',
    '#ffe76a',
    '#fff5b1',
    '#ffffff'
  ])
});

const transparentCache = new Map();
const grainPatterns = new WeakMap();

let grainLayer = null;

function transparentColor(color) {
  if (typeof color !== 'string') return 'rgba(0,0,0,0)';

  const cached = transparentCache.get(color);
  if (cached) return cached;

  let result = 'rgba(0,0,0,0)';

  if (/^#[\da-f]{3}$/i.test(color)) {
    result =
      '#' +
      color[1] + color[1] +
      color[2] + color[2] +
      color[3] + color[3] +
      '00';
  } else if (/^#[\da-f]{6}$/i.test(color)) {
    result = color + '00';
  } else if (/^#[\da-f]{8}$/i.test(color)) {
    result = color.slice(0, 7) + '00';
  } else {
    const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i
      .exec(color);

    if (rgb) {
      result = `rgba(${rgb[1]},${rgb[2]},${rgb[3]},0)`;
    }
  }

  if (transparentCache.size > 512) transparentCache.clear();
  transparentCache.set(color, result);

  return result;
}

function resolvePalette(material, fallback = MATERIALS.cobalt) {
  if (Array.isArray(material)) {
    return material.length ? material : fallback;
  }

  if (typeof material === 'string') {
    if (Array.isArray(MATERIALS[material])) {
      return MATERIALS[material];
    }

    if (Array.isArray(PALETTES[material])) {
      return PALETTES[material];
    }

    return [
      '#13112e',
      material,
      material,
      '#fff9db'
    ];
  }

  if (material?.colors) return resolvePalette(material.colors, fallback);
  if (material?.palette) return resolvePalette(material.palette, fallback);

  return fallback;
}

function boundsOf(bounds) {
  let x;
  let y;
  let width;
  let height;

  if (Array.isArray(bounds)) {
    [x, y, width, height] = bounds;
  } else {
    x = bounds?.x ?? bounds?.left ?? 0;
    y = bounds?.y ?? bounds?.top ?? 0;

    width = bounds?.width ??
      bounds?.w ??
      ((bounds?.right ?? x + 1) - x);

    height = bounds?.height ??
      bounds?.h ??
      ((bounds?.bottom ?? y + 1) - y);
  }

  if (width < 0) {
    x += width;
    width = -width;
  }

  if (height < 0) {
    y += height;
    height = -height;
  }

  width = Math.max(0.001, width);
  height = Math.max(0.001, height);

  return {
    x,
    y,
    width,
    height,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
    cx: x + width * 0.5,
    cy: y + height * 0.5
  };
}

function addStops(gradient, stops) {
  if (!stops) {
    gradient.addColorStop(0, '#000000');
    gradient.addColorStop(1, '#ffffff');
    return gradient;
  }

  if (typeof stops === 'string') {
    gradient.addColorStop(0, stops);
    gradient.addColorStop(1, stops);
    return gradient;
  }

  if (!Array.isArray(stops)) {
    for (const [offset, color] of Object.entries(stops)) {
      const position = Number(offset);

      if (Number.isFinite(position)) {
        gradient.addColorStop(saturate(position), color);
      }
    }

    return gradient;
  }

  const count = stops.length;

  if (!count) {
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    return gradient;
  }

  for (let i = 0; i < count; i++) {
    const stop = stops[i];

    let offset;
    let color;

    if (Array.isArray(stop)) {
      offset = stop[0];
      color = stop[1];
    } else if (stop && typeof stop === 'object') {
      offset = stop.offset ?? stop.at ?? stop.t ?? i / Math.max(1, count - 1);
      color = stop.color ?? stop.value;
    } else {
      offset = i / Math.max(1, count - 1);
      color = stop;
    }

    if (color === undefined || color === null) continue;
    if (!Number.isFinite(offset)) continue;

    gradient.addColorStop(saturate(offset), color);
  }

  return gradient;
}

export function linear(ctx, x0, y0, x1, y1, stops) {
  if (x0 === x1 && y0 === y1) x1 += 0.001;

  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);

  return addStops(gradient, stops);
}

export function radial(ctx, x0, y0, r0, x1, y1, r1, stops) {
  r0 = Math.max(0, r0);
  r1 = Math.max(0.0001, r1);

  if (x0 === x1 && y0 === y1 && r0 === r1) {
    r1 += 0.001;
  }

  const gradient = ctx.createRadialGradient(
    x0,
    y0,
    r0,
    x1,
    y1,
    r1
  );

  return addStops(gradient, stops);
}

export function ellipsePath(x, y, rx, ry = rx, rotation = 0) {
  const path = new Path2D();

  path.ellipse(
    x,
    y,
    Math.max(0, Math.abs(rx)),
    Math.max(0, Math.abs(ry)),
    rotation,
    0,
    TAU
  );

  path.closePath();

  return path;
}

export function polygonPath(points) {
  const path = new Path2D();

  if (!points?.length) return path;

  if (typeof points[0] === 'number') {
    if (points.length < 2) return path;

    path.moveTo(points[0], points[1]);

    for (let i = 2; i + 1 < points.length; i += 2) {
      path.lineTo(points[i], points[i + 1]);
    }
  } else {
    const first = points[0];

    path.moveTo(first.x ?? first[0], first.y ?? first[1]);

    for (let i = 1; i < points.length; i++) {
      const point = points[i];

      path.lineTo(point.x ?? point[0], point.y ?? point[1]);
    }
  }

  path.closePath();

  return path;
}

// Commands accept SVG path strings, or arrays such as:
// [['M', 0, 0], ['C', 3, 4, 8, 9, 10, 10], ['Z']].
// Relative commands use the corresponding lower-case letter.
export function bezierPath(commands) {
  if (typeof commands === 'string') return new Path2D(commands);

  if (
    typeof Path2D !== 'undefined' &&
    commands instanceof Path2D
  ) {
    return new Path2D(commands);
  }

  const path = new Path2D();

  if (!commands?.length) return path;

  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;

  for (const command of commands) {
    if (!command) continue;

    let op;
    let args;

    if (Array.isArray(command)) {
      op = command[0];
      args = command.slice(1);
    } else {
      op = command.op ?? command.type ?? command.command;
      args = command.args ?? command.values ?? [];

      if (!args.length && command.x !== undefined) {
        if (op === 'C' || op === 'c') {
          args = [
            command.x1,
            command.y1,
            command.x2,
            command.y2,
            command.x,
            command.y
          ];
        } else if (op === 'Q' || op === 'q') {
          args = [
            command.x1 ?? command.cx,
            command.y1 ?? command.cy,
            command.x,
            command.y
          ];
        } else {
          args = [command.x, command.y];
        }
      }
    }

    if (typeof op !== 'string') continue;

    const relative = op === op.toLowerCase();
    const name = op.toUpperCase();

    const ox = relative ? x : 0;
    const oy = relative ? y : 0;

    switch (name) {
      case 'M':
      case 'MOVETO':
        x = args[0] + ox;
        y = args[1] + oy;

        path.moveTo(x, y);

        startX = x;
        startY = y;
        break;

      case 'L':
      case 'LINETO':
        x = args[0] + ox;
        y = args[1] + oy;
        path.lineTo(x, y);
        break;

      case 'H':
        x = args[0] + ox;
        path.lineTo(x, y);
        break;

      case 'V':
        y = args[0] + oy;
        path.lineTo(x, y);
        break;

      case 'C':
      case 'BEZIER':
      case 'BEZIERCURVETO':
        path.bezierCurveTo(
          args[0] + ox,
          args[1] + oy,
          args[2] + ox,
          args[3] + oy,
          args[4] + ox,
          args[5] + oy
        );

        x = args[4] + ox;
        y = args[5] + oy;
        break;

      case 'Q':
      case 'QUADRATIC':
      case 'QUADRATICCURVETO':
        path.quadraticCurveTo(
          args[0] + ox,
          args[1] + oy,
          args[2] + ox,
          args[3] + oy
        );

        x = args[2] + ox;
        y = args[3] + oy;
        break;

      case 'A':
      case 'ARC': {
        const cx = args[0] + ox;
        const cy = args[1] + oy;
        const radius = Math.abs(args[2]);
        const end = args[4];

        path.arc(
          cx,
          cy,
          radius,
          args[3],
          end,
          Boolean(args[5])
        );

        x = cx + Math.cos(end) * radius;
        y = cy + Math.sin(end) * radius;
        break;
      }

      case 'AT':
      case 'ARCTO':
        path.arcTo(
          args[0] + ox,
          args[1] + oy,
          args[2] + ox,
          args[3] + oy,
          Math.max(0, args[4])
        );

        x = args[2] + ox;
        y = args[3] + oy;
        break;

      case 'E':
      case 'ELLIPSE': {
        const cx = args[0] + ox;
        const cy = args[1] + oy;
        const rx = Math.abs(args[2]);
        const ry = Math.abs(args[3]);
        const rotation = args[4] ?? 0;
        const start = args[5] ?? 0;
        const end = args[6] ?? TAU;

        path.ellipse(
          cx,
          cy,
          rx,
          ry,
          rotation,
          start,
          end,
          Boolean(args[7])
        );

        const ex = rx * Math.cos(end);
        const ey = ry * Math.sin(end);

        x = cx + ex * Math.cos(rotation) - ey * Math.sin(rotation);
        y = cy + ex * Math.sin(rotation) + ey * Math.cos(rotation);
        break;
      }

      case 'R':
      case 'RECT':
        path.rect(
          args[0] + ox,
          args[1] + oy,
          args[2],
          args[3]
        );
        break;

      case 'Z':
      case 'CLOSE':
      case 'CLOSEPATH':
        path.closePath();
        x = startX;
        y = startY;
        break;
    }
  }

  return path;
}

export function roundedPath(x, y, width, height, radius = 0) {
  const path = new Path2D();

  if (width < 0) {
    x += width;
    width = -width;
  }

  if (height < 0) {
    y += height;
    height = -height;
  }

  const limit = Math.min(width, height) * 0.5;

  let tl;
  let tr;
  let br;
  let bl;

  if (Array.isArray(radius)) {
    tl = radius[0] ?? 0;
    tr = radius[1] ?? tl;
    br = radius[2] ?? tl;
    bl = radius[3] ?? tr;
  } else if (radius && typeof radius === 'object') {
    tl = radius.tl ?? radius.topLeft ?? 0;
    tr = radius.tr ?? radius.topRight ?? tl;
    br = radius.br ?? radius.bottomRight ?? tl;
    bl = radius.bl ?? radius.bottomLeft ?? tr;
  } else {
    tl = tr = br = bl = radius;
  }

  tl = clamp(tl, 0, limit);
  tr = clamp(tr, 0, limit);
  br = clamp(br, 0, limit);
  bl = clamp(bl, 0, limit);

  path.moveTo(x + tl, y);
  path.lineTo(x + width - tr, y);

  if (tr > 0) {
    path.quadraticCurveTo(x + width, y, x + width, y + tr);
  }

  path.lineTo(x + width, y + height - br);

  if (br > 0) {
    path.quadraticCurveTo(
      x + width,
      y + height,
      x + width - br,
      y + height
    );
  }

  path.lineTo(x + bl, y + height);

  if (bl > 0) {
    path.quadraticCurveTo(x, y + height, x, y + height - bl);
  }

  path.lineTo(x, y + tl);

  if (tl > 0) {
    path.quadraticCurveTo(x, y, x + tl, y);
  }

  path.closePath();

  return path;
}

export function paintPath(
  ctx,
  path,
  fill,
  stroke = null,
  width = 1
) {
  if (!path) return path;

  if (fill !== null && fill !== undefined && fill !== false) {
    ctx.fillStyle = fill;
    ctx.fill(path);
  }

  if (
    stroke !== null &&
    stroke !== undefined &&
    stroke !== false &&
    width > 0
  ) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke(path);
  }

  return path;
}

function ellipseWash(
  ctx,
  x,
  y,
  rx,
  ry,
  stops,
  rotation = 0,
  opacity = 1
) {
  if (opacity <= 0 || rx <= 0 || ry <= 0) return;

  ctx.save();

  ctx.globalAlpha *= saturate(opacity);
  ctx.translate(x, y);

  if (rotation) ctx.rotate(rotation);

  ctx.scale(rx, ry);

  ctx.fillStyle = radial(
    ctx,
    0,
    0,
    0,
    0,
    0,
    1,
    stops
  );

  ctx.fillRect(-1, -1, 2, 2);

  ctx.restore();
}

function colorAt(colors, t) {
  const index = Math.round(
    saturate(t) * (colors.length - 1)
  );

  return colors[index];
}

function buildGrainLayer() {
  if (grainLayer) return grainLayer;

  const size = RENDER.textureTileSize;
  const layer = createLayer(size, size, 1);
  const ctx = layer.context;

  const image = ctx.createImageData(size, size);
  const pixels = image.data;

  const rng = createRng(RENDER.decorativeSeed ^ 0x71fe93);

  for (let i = 0; i < pixels.length; i += 4) {
    const grain = (rng() + rng() + rng() - 1.5) * 0.66;
    const warm = rng() - 0.5;

    const value = Math.round(
      clamp(128 + grain * 149, 0, 255)
    );

    pixels[i] = clamp(value + warm * 14, 0, 255);
    pixels[i + 1] = value;
    pixels[i + 2] = clamp(value - warm * 18, 0, 255);
    pixels[i + 3] = 255;
  }

  ctx.putImageData(image, 0, 0);

  grainLayer = layer;

  return layer;
}

function paintGrain(ctx, bounds, opacity, seed = 0) {
  if (opacity <= 0 || !ctx.createPattern) return;

  let pattern = grainPatterns.get(ctx);

  if (!pattern) {
    pattern = ctx.createPattern(
      buildGrainLayer().canvas,
      'repeat'
    );

    if (!pattern) return;

    grainPatterns.set(ctx, pattern);
  }

  const offsetX = hash32(seed) & 255;
  const offsetY = hash32(seed ^ 0x85e92) & 255;

  ctx.save();

  ctx.globalAlpha *= saturate(opacity);
  ctx.globalCompositeOperation = 'soft-light';

  ctx.translate(-offsetX, -offsetY);

  ctx.fillStyle = pattern;
  ctx.fillRect(
    bounds.x + offsetX - 1,
    bounds.y + offsetY - 1,
    bounds.width + 2,
    bounds.height + 2
  );

  ctx.restore();
}

// Clipping before translating the stroke leaves light only on the edges
// facing the chosen direction. No canvas-wide shadow blur is required.
export function rim(
  ctx,
  path,
  color = '#e7f7ff',
  width = 1,
  offset = 0
) {
  if (!path || width <= 0 || !color) return path;

  let dx = 0;
  let dy = 0;

  if (typeof offset === 'number') {
    dx = offset * 0.68;
    dy = offset;
  } else if (Array.isArray(offset)) {
    dx = offset[0] ?? 0;
    dy = offset[1] ?? 0;
  } else if (offset) {
    dx = offset.x ?? offset.dx ?? 0;
    dy = offset.y ?? offset.dy ?? 0;
  }

  ctx.save();

  ctx.clip(path);

  if (dx || dy) ctx.translate(dx, dy);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke(path);

  ctx.restore();

  return path;
}

export function glow(
  ctx,
  x,
  y,
  radius,
  color = '#ff9b36',
  intensity = 1
) {
  if (
    radius <= 0 ||
    intensity <= 0 ||
    !Number.isFinite(radius) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) return;

  const transparent = transparentColor(color);

  ctx.save();

  ctx.globalCompositeOperation = 'lighter';

  const opacity = saturate(intensity);
  const extra = Math.max(0, intensity - 1);

  ctx.globalAlpha *= opacity;

  ctx.fillStyle = radial(
    ctx,
    x,
    y,
    0,
    x,
    y,
    radius,
    [
      [0, color],
      [0.12, color],
      [1, transparent]
    ]
  );

  ctx.fillRect(
    x - radius,
    y - radius,
    radius * 2,
    radius * 2
  );

  if (extra > 0) {
    const inner = radius * 0.48;

    ctx.globalAlpha *= saturate(extra);

    ctx.fillStyle = radial(
      ctx,
      x,
      y,
      0,
      x,
      y,
      inner,
      [
        [0, '#fff9d7'],
        [0.22, color],
        [1, transparent]
      ]
    );

    ctx.fillRect(
      x - inner,
      y - inner,
      inner * 2,
      inner * 2
    );
  }

  ctx.restore();
}

export function softShadow(
  ctx,
  x,
  y,
  rx,
  ry,
  opacity = 0.5
) {
  if (rx <= 0 || ry <= 0 || opacity <= 0) return;

  ellipseWash(
    ctx,
    x,
    y,
    rx,
    ry,
    [
      [0, 'rgba(5,4,30,0.98)'],
      [0.27, 'rgba(10,5,34,0.83)'],
      [0.58, 'rgba(17,8,48,0.49)'],
      [0.82, 'rgba(26,11,58,0.14)'],
      [1, 'rgba(31,13,66,0)']
    ],
    0,
    opacity
  );
}

function openPath(points) {
  if (
    typeof Path2D !== 'undefined' &&
    points instanceof Path2D
  ) {
    return points;
  }

  const path = new Path2D();

  if (!points?.length) return path;

  if (typeof points[0] === 'number') {
    path.moveTo(points[0], points[1]);

    for (let i = 2; i + 1 < points.length; i += 2) {
      path.lineTo(points[i], points[i + 1]);
    }
  } else if (
    Array.isArray(points[0]) &&
    typeof points[0][0] === 'string'
  ) {
    return bezierPath(points);
  } else {
    const first = points[0];

    path.moveTo(first.x ?? first[0], first.y ?? first[1]);

    for (let i = 1; i < points.length; i++) {
      const point = points[i];

      path.lineTo(point.x ?? point[0], point.y ?? point[1]);
    }
  }

  return path;
}

export function luminousLine(
  ctx,
  points,
  color = '#ff6531',
  width = 1,
  intensity = 1
) {
  if (!points || width <= 0 || intensity <= 0) return;

  const path = openPath(points);

  ctx.save();

  const alpha = ctx.globalAlpha;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = color;

  const strength = clamp(intensity, 0, 3);

  ctx.globalAlpha = alpha * saturate(0.075 * strength);
  ctx.lineWidth = width * 7.4;
  ctx.stroke(path);

  ctx.globalAlpha = alpha * saturate(0.16 * strength);
  ctx.lineWidth = width * 3.4;
  ctx.stroke(path);

  ctx.globalAlpha = alpha * saturate(0.8 * strength);
  ctx.lineWidth = width * 1.15;
  ctx.stroke(path);

  ctx.globalAlpha = alpha * saturate(0.67 * strength);
  ctx.strokeStyle = '#fff9de';
  ctx.lineWidth = Math.max(0.24, width * 0.34);
  ctx.stroke(path);

  ctx.restore();

  return path;
}

// A clipped series of elliptical washes reproduces the soft modelling
// of sprayed pigment. The ellipse axes are independent of the plate's
// outline, so the same method works on elbows, cheeks and broad domes.
export function airbrush(
  ctx,
  path,
  bounds,
  colors,
  options = {}
) {
  if (!path) return path;

  const b = boundsOf(bounds);
  const palette = resolvePalette(colors);

  const opacity = options.opacity ?? 1;
  if (opacity <= 0) return path;

  const lightX = options.lightX ?? options.x ?? 0.32;
  const lightY = options.lightY ?? options.y ?? 0.21;

  const lx = b.x + b.width * lightX;
  const ly = b.y + b.height * lightY;

  const rx = b.width * (options.radiusX ?? options.rx ?? 0.79);
  const ry = b.height * (options.radiusY ?? options.ry ?? 0.83);

  const shadeColor = options.shadowColor ?? '#190d3d';
  const bounceColor = options.bounceColor ?? '#ff6534';
  const reflected = options.reflectedColor ?? '#599dff';

  const dark = colorAt(palette, 0);
  const lower = colorAt(palette, 0.24);
  const middle = colorAt(palette, 0.5);
  const light = colorAt(palette, 0.76);
  const white = colorAt(palette, 1);

  ctx.save();

  ctx.globalAlpha *= saturate(opacity);

  const base = options.base ?? linear(
    ctx,
    b.left,
    b.top,
    b.right,
    b.bottom,
    [
      [0, lower],
      [0.31, middle],
      [0.66, lower],
      [1, dark]
    ]
  );

  if (options.fill !== false) {
    paintPath(ctx, path, base);
  }

  ctx.clip(path);

  ellipseWash(
    ctx,
    lx,
    ly,
    rx,
    ry,
    [
      [0, options.highlight ?? white],
      [0.19, light],
      [0.46, middle],
      [0.76, lower],
      [1, transparentColor(lower)]
    ],
    options.rotation ?? -0.12,
    options.modeling ?? 0.96
  );

  const shade = options.shade ?? 0.44;

  if (shade > 0) {
    ellipseWash(
      ctx,
      b.x + b.width * 0.92,
      b.y + b.height * 0.95,
      b.width * 0.83,
      b.height * 0.74,
      [
        [0, shadeColor],
        [0.34, shadeColor],
        [1, transparentColor(shadeColor)]
      ],
      0.18,
      shade
    );
  }

  const reflection = options.reflection ?? 0.21;

  if (reflection > 0) {
    ellipseWash(
      ctx,
      b.x + b.width * 0.98,
      b.y + b.height * 0.48,
      b.width * 0.23,
      b.height * 0.79,
      [
        [0, reflected],
        [0.28, reflected],
        [1, transparentColor(reflected)]
      ],
      options.reflectionAngle ?? -0.09,
      reflection
    );
  }

  const bounce = options.bounce ?? 0.16;

  if (bounce > 0) {
    ellipseWash(
      ctx,
      b.x + b.width * 0.38,
      b.y + b.height * 1.02,
      b.width * 0.78,
      b.height * 0.29,
      [
        [0, bounceColor],
        [0.27, bounceColor],
        [1, transparentColor(bounceColor)]
      ],
      -0.08,
      bounce
    );
  }

  const specular = options.specular ?? 0;

  if (specular > 0) {
    const specularColor = options.specularColor ?? '#fffbe6';

    ellipseWash(
      ctx,
      b.x + b.width * (options.specularX ?? lightX - 0.035),
      b.y + b.height * (options.specularY ?? lightY - 0.03),
      b.width * (options.specularWidth ?? 0.24),
      b.height * (options.specularHeight ?? 0.105),
      [
        [0, specularColor],
        [0.22, specularColor],
        [1, transparentColor(specularColor)]
      ],
      options.specularAngle ?? -0.52,
      specular
    );
  }

  if (options.texture) {
    paintGrain(
      ctx,
      b,
      options.texture === true
        ? RENDER.filmGrainOpacity * 2
        : options.texture,
      options.seed ?? 0
    );
  }

  ctx.restore();

  return path;
}

function paintWear(ctx, path, bounds, colors, options) {
  const amount = options.wear ?? 0;
  if (amount <= 0) return;

  const rng = createRng(
    hash32(
      (options.seed ?? 19) ^
      Math.floor(bounds.width * 73) ^
      Math.floor(bounds.height * 311)
    )
  );

  const count = Math.min(
    55,
    Math.floor(
      (bounds.width + bounds.height) * amount * 0.16
    )
  );

  if (count <= 0) return;

  ctx.save();
  ctx.clip(path);

  const alpha = ctx.globalAlpha;

  for (let i = 0; i < count; i++) {
    const u = rng();
    const topEdge = rng.chance(0.65);

    const x = bounds.x + bounds.width * u;
    const y = bounds.y + bounds.height *
      (topEdge ? rng.range(0, 0.23) : rng.range(0.79, 1));

    const length = rng.range(0.32, 2.3);
    const tilt = rng.range(-0.48, 0.48);

    ctx.globalAlpha = alpha * rng.range(0.12, 0.49);
    ctx.lineWidth = rng.range(0.18, 0.63);

    ctx.strokeStyle = rng.chance(0.64)
      ? colors[colors.length - 1]
      : colors[0];

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + length, y + tilt);
    ctx.stroke();
  }

  ctx.restore();
}

function resolveLight(light) {
  if (typeof light === 'number') {
    return {
      intensity: saturate(light),
      warmth: 0,
      ambient: 1,
      flash: 0
    };
  }

  return {
    intensity: light?.intensity ?? light?.brightness ?? 1,
    warmth: light?.warmth ?? light?.heat ?? light?.orange ?? 0,
    ambient: light?.ambient ?? 1,
    flash: light?.flash ?? 0,
    color: light?.color ?? '#ff973d',
    rimColor: light?.rimColor ?? '#d5f6ff',
    directionX: light?.directionX ?? light?.x ?? -0.55,
    directionY: light?.directionY ?? light?.y ?? -0.84
  };
}

export function shadedPlate(
  ctx,
  path,
  bounds,
  material = MATERIALS.cobalt,
  options = {}
) {
  if (!path) return path;

  const b = boundsOf(bounds);
  const colors = resolvePalette(material);
  const light = resolveLight(options.light);

  const size = Math.min(b.width, b.height);

  const outlineWidth = options.outlineWidth ??
    options.strokeWidth ??
    clamp(size * 0.031, 0.48, 2.25);

  const rimWidth = options.rimWidth ??
    clamp(size * 0.046, 0.48, 2.8);

  const outline = options.outline ??
    options.stroke ??
    colors[0];

  const ambient = clamp(light.ambient, 0, 1.5);

  ctx.save();

  ctx.globalAlpha *= saturate(options.opacity ?? 1);

  if (options.shadow) {
    const shadow = options.shadow;

    ctx.save();

    ctx.translate(
      shadow.x ?? shadow.dx ?? size * 0.055,
      shadow.y ?? shadow.dy ?? size * 0.075
    );

    ctx.globalAlpha *= typeof shadow === 'number'
      ? saturate(shadow)
      : saturate(shadow.opacity ?? 0.41);

    paintPath(
      ctx,
      path,
      shadow.color ?? '#130c32'
    );

    ctx.restore();
  }

  if (outline && outlineWidth > 0) {
    paintPath(
      ctx,
      path,
      outline,
      outline,
      outlineWidth * 1.45
    );
  }

  airbrush(
    ctx,
    path,
    b,
    colors,
    {
      lightX: options.lightX ?? 0.31,
      lightY: options.lightY ?? 0.23,
      radiusX: options.radiusX ?? 0.79,
      radiusY: options.radiusY ?? 0.87,
      rotation: options.rotation ?? -0.16,
      base: options.base,
      modeling: clamp(
        (options.modeling ?? 0.96) * light.intensity,
        0.08,
        1
      ),
      shade: options.shade ?? 0.42,
      shadowColor: options.shadowColor ?? '#1b103f',
      reflection: options.reflection ?? 0.29,
      reflectedColor: options.reflectedColor ??
        options.reflectionColor ??
        '#65bcff',
      reflectionAngle: options.reflectionAngle,
      bounce: options.bounce ??
        clamp(0.13 + light.warmth * 0.4, 0, 0.75),
      bounceColor: options.bounceColor ?? light.color ?? '#ff7431',
      specular: options.specular ?? 0.39,
      specularColor: options.specularColor ?? '#fffce7',
      specularX: options.specularX,
      specularY: options.specularY,
      specularWidth: options.specularWidth,
      specularHeight: options.specularHeight,
      specularAngle: options.specularAngle,
      texture: options.texture,
      seed: options.seed
    }
  );

  if (ambient < 1) {
    ctx.save();
    ctx.globalAlpha *= 1 - ambient;
    paintPath(ctx, path, '#100e36');
    ctx.restore();
  }

  if (options.wear) {
    paintWear(ctx, path, b, colors, options);
  }

  if (options.rim !== false && rimWidth > 0) {
    ctx.save();

    ctx.globalAlpha *= saturate(
      (options.rimOpacity ?? 0.76) *
      clamp(light.intensity, 0.3, 1.25)
    );

    const rimColor = typeof options.rim === 'string'
      ? options.rim
      : options.rimColor ??
        light.rimColor ??
        colors[colors.length - 1];

    rim(
      ctx,
      path,
      rimColor,
      rimWidth,
      options.rimOffset ?? {
        x: rimWidth * 0.56,
        y: rimWidth * 0.67
      }
    );

    ctx.restore();
  }

  if (options.lowerRim !== false && rimWidth > 0) {
    ctx.save();

    ctx.globalAlpha *= saturate(
      (options.lowerRimOpacity ?? 0.46) +
      light.warmth * 0.25
    );

    rim(
      ctx,
      path,
      options.lowerRimColor ?? '#ff9852',
      rimWidth * 0.67,
      {
        x: -rimWidth * 0.32,
        y: -rimWidth * 0.58
      }
    );

    ctx.restore();
  }

  const flash = Math.max(
    light.flash,
    options.flash ?? 0
  );

  if (flash > 0) {
    ctx.save();

    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha *= saturate(flash);

    paintPath(
      ctx,
      path,
      options.flashColor ?? '#fff9d8'
    );

    ctx.restore();
  }

  ctx.restore();

  return path;
}

export function enamel(
  ctx,
  path,
  bounds,
  paletteValue = MATERIALS.cobalt,
  light = {}
) {
  const colors = resolvePalette(paletteValue);
  const b = boundsOf(bounds);
  const illumination = resolveLight(light);

  const golden =
    colors === MATERIALS.gold ||
    colors === MATERIALS.brass ||
    colors === MATERIALS.bronze ||
    paletteValue === 'gold' ||
    paletteValue === 'yellow';

  const specular = clamp(
    0.36 + illumination.intensity * 0.22,
    0.15,
    0.78
  );

  shadedPlate(
    ctx,
    path,
    b,
    colors,
    {
      light,
      lightX: 0.29,
      lightY: 0.235,
      radiusX: 0.83,
      radiusY: 0.91,
      shade: 0.42,
      specular,
      specularWidth: 0.29,
      specularHeight: 0.095,
      specularAngle: -0.46,
      specularColor: golden ? '#fffdda' : '#e1faff',
      reflectedColor: golden ? '#ffca5c' : '#68cfff',
      reflection: golden ? 0.23 : 0.33,
      rimColor: golden ? '#fff8a5' : '#c8f3ff',
      lowerRimColor: golden ? '#ff8d21' : '#ea69a6',
      lowerRimOpacity: 0.34,
      outlineWidth: clamp(
        Math.min(b.width, b.height) * 0.036,
        0.58,
        2.2
      )
    }
  );

  const narrow = Math.min(b.width, b.height);

  if (narrow > 7) {
    ctx.save();
    ctx.clip(path);

    ctx.globalCompositeOperation = 'screen';

    const glint = golden ? '#fffabd' : '#b7edff';

    ellipseWash(
      ctx,
      b.x + b.width * 0.225,
      b.y + b.height * 0.17,
      b.width * 0.145,
      b.height * 0.029,
      [
        [0, glint],
        [0.32, glint],
        [1, transparentColor(glint)]
      ],
      -0.48,
      0.47 * illumination.intensity
    );

    ctx.restore();
  }

  return path;
}

export function metal(
  ctx,
  path,
  bounds,
  hue = 'chrome'
) {
  if (!path) return path;

  const b = boundsOf(bounds);
  const colors = resolvePalette(hue, MATERIALS.chrome);

  const options =
    hue &&
    typeof hue === 'object' &&
    !Array.isArray(hue)
      ? hue
      : {};

  const dark = colorAt(colors, 0);
  const shadow = colorAt(colors, 0.18);
  const middle = colorAt(colors, 0.42);
  const bright = colorAt(colors, 0.64);

  const isChrome =
    colors === MATERIALS.chrome ||
    colors === MATERIALS.darkChrome ||
    colors === MATERIALS.silver;

  const white = isChrome
    ? colorAt(colors, 0.67)
    : colorAt(colors, 1);

  const reflected = isChrome
    ? colorAt(colors, 0.84)
    : colorAt(colors, 0.62);

  const angle = options.angle ?? -0.13;

  const dx = Math.sin(angle) * b.height;
  const dy = Math.cos(angle) * b.height;

  const finish = linear(
    ctx,
    b.cx - dx * 0.5,
    b.cy - dy * 0.5,
    b.cx + dx * 0.5,
    b.cy + dy * 0.5,
    [
      [0, shadow],
      [0.075, middle],
      [0.21, bright],
      [0.315, white],
      [0.37, bright],
      [0.475, middle],
      [0.495, shadow],
      [0.53, dark],
      [0.65, shadow],
      [0.81, reflected],
      [0.93, middle],
      [1, dark]
    ]
  );

  const size = Math.min(b.width, b.height);
  const edge = clamp(size * 0.055, 0.38, 1.8);

  ctx.save();

  paintPath(
    ctx,
    path,
    finish,
    options.outline ?? dark,
    options.outlineWidth ?? edge
  );

  ctx.save();
  ctx.clip(path);

  ctx.fillStyle = linear(
    ctx,
    b.left,
    b.cy,
    b.right,
    b.cy,
    [
      [0, 'rgba(10,8,38,0.61)'],
      [0.13, 'rgba(24,21,54,0.12)'],
      [0.27, 'rgba(255,251,220,0.21)'],
      [0.46, 'rgba(232,243,255,0.03)'],
      [0.77, 'rgba(20,18,52,0.21)'],
      [0.94, 'rgba(33,18,53,0.59)'],
      [1, 'rgba(120,165,237,0.18)']
    ]
  );

  ctx.fillRect(
    b.x - 1,
    b.y - 1,
    b.width + 2,
    b.height + 2
  );

  if (options.bounce !== false) {
    ellipseWash(
      ctx,
      b.cx,
      b.bottom,
      b.width * 0.78,
      b.height * 0.23,
      [
        [0, '#ff944d'],
        [1, '#ff944d00']
      ],
      0,
      options.bounce ?? 0.23
    );
  }

  ctx.restore();

  ctx.globalAlpha *= 0.81;

  rim(
    ctx,
    path,
    options.rimColor ?? '#fffbe1',
    edge * 1.2,
    { x: edge * 0.45, y: edge * 0.68 }
  );

  ctx.restore();

  return path;
}