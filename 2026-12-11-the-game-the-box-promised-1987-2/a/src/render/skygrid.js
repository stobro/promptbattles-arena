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
  fbm,
  createRng
} from '../core/math.js';

import {
  WORLD,
  CAMERA,
  RENDER,
  PALETTES
} from '../data/tuning.js';

import {
  SurfaceCache,
  createLayer
} from './surface.js';

import {
  linear,
  radial,
  ellipsePath,
  roundedPath,
  polygonPath,
  paintPath,
  glow
} from './materials.js';

// This renderer operates in logical screen coordinates. Camera positions
// remain in world coordinates, with camera.scale in CSS pixels per unit.
//
// The lattice is projected from a horizontal plane. A depth of one is the
// playable movement lane; larger depth values approach the vanishing point.

const SKY_SEED = RENDER.decorativeSeed ^ 0x58c19e;

const SKY_ACCENTS = Object.freeze({
  plains: {
    nebula: '#782ab5',
    vapor: '#ff7455',
    silver: '#cebbff',
    scattering: '#3055d7',
    horizonLight: '#ffbe87',
    skyline: '#352264',
    skylineNear: '#493078',
    window: '#ffb85e',
    floorLight: '#702459',
    floorCool: '#34207c',
    reflection: '#e64465'
  },

  city: {
    nebula: '#643dcc',
    vapor: '#ff976c',
    silver: '#d8d8ff',
    scattering: '#2967dd',
    horizonLight: '#ffd398',
    skyline: '#343477',
    skylineNear: '#515394',
    window: '#ffe39a',
    floorLight: '#683670',
    floorCool: '#283887',
    reflection: '#f2637b'
  },

  tower: {
    nebula: '#922baf',
    vapor: '#ff6852',
    silver: '#d9b2fa',
    scattering: '#5045cb',
    horizonLight: '#ffb574',
    skyline: '#412363',
    skylineNear: '#65357b',
    window: '#ffc15b',
    floorLight: '#7e245a',
    floorCool: '#4a1a78',
    reflection: '#ff5164'
  },

  arena: {
    nebula: '#a42b86',
    vapor: '#ff542e',
    silver: '#f6bae1',
    scattering: '#5d2cb0',
    horizonLight: '#ffca78',
    skyline: '#4b1a51',
    skylineNear: '#752859',
    window: '#ffca59',
    floorLight: '#842637',
    floorCool: '#44185e',
    reflection: '#ff5b3d'
  }
});

function zoneKey(value) {
  const key = typeof value === 'string'
    ? value
    : value?.id ?? value?.palette;

  return SKY_ACCENTS[key] ? key : 'plains';
}

function getZoneId(frame) {
  return zoneKey(
    frame?.zoneId ??
    frame?.zone ??
    frame?.state?.zoneId ??
    frame?.state?.zone ??
    frame?.camera?.zoneId
  );
}

function getTime(frame) {
  return frame?.time ??
    frame?.seconds ??
    frame?.state?.time ??
    frame?.state?.seconds ??
    0;
}

function viewOf(frame) {
  return frame?.viewport ??
    frame?.surface?.viewport ??
    frame?.camera?.viewport ??
    frame?.camera ??
    frame;
}

function viewWidth(view) {
  return Math.max(
    1,
    view?.width ??
    view?.cssWidth ??
    view?.screenWidth ??
    CAMERA.referenceWidth
  );
}

function viewHeight(view) {
  return Math.max(
    1,
    view?.height ??
    view?.cssHeight ??
    view?.screenHeight ??
    CAMERA.referenceHeight
  );
}

function cameraScale(camera, viewport) {
  if (Number.isFinite(camera?.scale) && camera.scale > 0) {
    return camera.scale;
  }

  if (Number.isFinite(camera?.pixelsPerUnit)) {
    return Math.max(0.001, camera.pixelsPerUnit);
  }

  if (Number.isFinite(camera?.worldHeight)) {
    return viewHeight(viewport) / Math.max(1, camera.worldHeight);
  }

  if (Number.isFinite(camera?.zoom) && camera.zoom > 0) {
    return camera.zoom;
  }

  return viewHeight(viewport) / CAMERA.actionHeight;
}

function cameraX(camera) {
  return camera?.x ?? camera?.centerX ?? 0;
}

function cameraY(camera) {
  return camera?.y ?? camera?.centerY ?? -165;
}

function shakeX(camera) {
  return camera?.shakeX ?? camera?.offsetX ?? 0;
}

function shakeY(camera) {
  return camera?.shakeY ?? camera?.offsetY ?? 0;
}

function mixHex(a, b, amount) {
  if (
    typeof a !== 'string' ||
    typeof b !== 'string' ||
    a.length !== 7 ||
    b.length !== 7
  ) {
    return amount < 0.5 ? a : b;
  }

  const t = saturate(amount);
  const av = parseInt(a.slice(1), 16);
  const bv = parseInt(b.slice(1), 16);

  const r = Math.round(lerp(av >> 16, bv >> 16, t));
  const g = Math.round(
    lerp((av >> 8) & 255, (bv >> 8) & 255, t)
  );
  const blue = Math.round(
    lerp(av & 255, bv & 255, t)
  );

  return '#' + (
    (r << 16) |
    (g << 8) |
    blue
  ).toString(16).padStart(6, '0');
}

function withAlpha(color, alpha) {
  const a = Math.round(saturate(alpha) * 255)
    .toString(16)
    .padStart(2, '0');

  if (/^#[\da-f]{6}$/i.test(color)) return color + a;

  if (/^#[\da-f]{8}$/i.test(color)) {
    return color.slice(0, 7) + a;
  }

  if (/^#[\da-f]{3}$/i.test(color)) {
    return (
      '#' +
      color[1] + color[1] +
      color[2] + color[2] +
      color[3] + color[3] +
      a
    );
  }

  return color;
}

export function getSkyPalette(zoneId = 'plains', time = 0) {
  const id = zoneKey(zoneId);
  const base = PALETTES[id];
  const accents = SKY_ACCENTS[id];

  const tide = 0.5 + 0.5 * Math.sin(time * 0.18 + 0.7);
  const atmosphericPulse = 0.5 + 0.5 * Math.sin(
    time * 0.31 + 2.1
  );

  return {
    ...base,
    ...accents,
    id,
    zenith: mixHex(base.zenith, '#100b32', tide * 0.16),
    upper: mixHex(base.upper, accents.nebula, tide * 0.045),
    middle: mixHex(
      base.middle,
      accents.scattering,
      atmosphericPulse * 0.12
    ),
    horizon: mixHex(
      base.horizon,
      accents.vapor,
      tide * 0.095
    ),
    haze: mixHex(
      base.haze,
      accents.horizonLight,
      atmosphericPulse * 0.13
    ),
    tide,
    atmosphericPulse
  };
}

export function getHorizon(frame) {
  const viewport = viewOf(frame);
  const height = viewHeight(viewport);
  const camera = frame?.camera ?? frame;

  const explicit =
    frame?.horizonY ??
    camera?.horizonY;

  if (Number.isFinite(explicit)) {
    return clamp(
      explicit,
      height * 0.22,
      height * 0.85
    );
  }

  const value =
    frame?.horizon ??
    camera?.horizon ??
    frame?.shot?.horizon ??
    CAMERA.horizon;

  const normalized = value > 1
    ? value / height
    : value;

  return height * clamp(
    normalized,
    CAMERA.horizonMin,
    CAMERA.horizonMax
  );
}

function gridGeometry(camera, viewport, horizon) {
  const width = viewWidth(viewport);
  const height = viewHeight(viewport);
  const scale = cameraScale(camera, viewport);

  const cx = cameraX(camera);
  const cy = cameraY(camera);

  const offsetX = shakeX(camera);
  const offsetY = shakeY(camera);

  const center = width * 0.5 + offsetX;

  const vanishingX = camera?.vanishingX ??
    camera?.gridVanishingX ??
    center + width * 0.022;

  const laneY =
    camera?.gridScreenY ??
    camera?.laneScreenY;

  const worldFloor = camera?.gridY ??
    camera?.floorY ??
    camera?.groundY;

  let baseline;

  if (Number.isFinite(laneY)) {
    baseline = laneY;
  } else if (Number.isFinite(worldFloor)) {
    baseline = height * 0.5 + (worldFloor - cy) * scale + offsetY;
  } else {
    const reference = camera?.anchorY ??
      camera?.heroAnchorY ??
      CAMERA.heroAnchorY;

    baseline = reference > 1
      ? reference
      : height * reference;

    baseline += offsetY;
  }

  const available = Math.max(1, height - horizon);

  const laneDistance = clamp(
    baseline - horizon,
    available * 0.27,
    available * 0.78
  );

  return {
    width,
    height,
    scale,
    cx,
    cy,
    center,
    vanishingX,
    horizon,
    baseline: horizon + laneDistance,
    laneDistance,
    available,
    offsetX,
    offsetY,
    nearDepth: laneDistance / available,
    farDepth: WORLD.gridFarDepth
  };
}

export function projectGridPoint(camera, x, depth = 1) {
  const viewport = camera?.viewport ?? camera;
  const horizon = getHorizon({
    camera,
    viewport
  });

  const geometry = gridGeometry(
    camera,
    viewport,
    horizon
  );

  const z = Math.max(0.0001, depth);

  const laneX =
    geometry.center +
    (x - geometry.cx) * geometry.scale;

  const px =
    geometry.vanishingX +
    (laneX - geometry.vanishingX) / z;

  const py =
    geometry.horizon +
    geometry.laneDistance / z;

  return {
    x: px,
    y: py,
    depth: z,
    scale: geometry.scale / z,
    horizon: geometry.horizon,
    visible:
      px >= 0 &&
      px <= geometry.width &&
      py >= geometry.horizon &&
      py <= geometry.height
  };
}

function ellipticalFog(
  ctx,
  x,
  y,
  rx,
  ry,
  color,
  opacity,
  rotation = 0
) {
  if (opacity <= 0 || rx <= 0 || ry <= 0) return;

  ctx.save();

  ctx.translate(x, y);

  if (rotation) ctx.rotate(rotation);

  ctx.scale(rx, ry);
  ctx.globalAlpha *= saturate(opacity);

  ctx.fillStyle = radial(
    ctx,
    0,
    0,
    0,
    0,
    0,
    1,
    [
      [0, color],
      [0.19, withAlpha(color, 0.85)],
      [0.45, withAlpha(color, 0.48)],
      [0.71, withAlpha(color, 0.16)],
      [1, withAlpha(color, 0)]
    ]
  );

  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function layerScale(width, height, dpr, maxPixels) {
  const dimensionLimit = Math.min(
    RENDER.maxCacheDimension / Math.max(1, width),
    RENDER.maxCacheDimension / Math.max(1, height)
  );

  const pixelLimit = Math.sqrt(
    maxPixels / Math.max(1, width * height)
  );

  return Math.max(
    0.1,
    Math.min(dpr, dimensionLimit, pixelLimit)
  );
}

function drawTile(ctx, tile, offsetX, y, width, height) {
  if (!tile || width <= 0 || height <= 0) return;

  const tileWidth = tile.width;
  const start = -wrap(offsetX, tileWidth);

  for (
    let x = start;
    x < width + 0.5;
    x += tileWidth
  ) {
    ctx.drawImage(
      tile.canvas,
      x,
      y,
      tileWidth + 0.35 / tile.scaleX,
      height
    );
  }
}

function buildStars(seed) {
  const rng = createRng(seed);
  const stars = [];

  for (let i = 0; i < RENDER.starCount; i++) {
    const magnitude = Math.pow(rng(), 3.3);
    const warmth = rng();

    const color = warmth < 0.09
      ? '#ffdfae'
      : warmth < 0.45
        ? '#9dbdff'
        : warmth < 0.8
          ? '#d1dcff'
          : '#fffbe7';

    stars.push({
      u: rng(),
      v: Math.pow(rng(), 1.05),
      magnitude,
      radius: 0.24 + magnitude * 1.09,
      brightness: 0.27 + magnitude * 0.65,
      color,
      phase: rng.range(0, TAU),
      speed: rng.range(0.47, 2.12),
      depth: rng.range(0.006, 0.026),
      flare: magnitude > 0.89 && rng.chance(0.48)
    });
  }

  return stars;
}

function drawStarField(
  ctx,
  stars,
  width,
  horizon,
  xOffset,
  yOffset,
  time,
  quality,
  unit
) {
  const count = Math.floor(
    stars.length * [0.36, 0.56, 0.8, 1][quality]
  );

  const xPeriod = width + 20;
  const yPeriod = Math.max(1, horizon + 12);

  const originalAlpha = ctx.globalAlpha;

  ctx.save();

  for (let i = 0; i < count; i++) {
    const star = stars[i];

    const x = wrap(
      star.u * xPeriod - xOffset * star.depth,
      xPeriod
    ) - 10;

    const y = wrap(
      star.v * yPeriod - yOffset * star.depth,
      yPeriod
    ) - 6;

    const v = y / Math.max(1, horizon);

    const fade = 1 - smoothstep(0.49, 0.94, v);

    if (fade < 0.025) continue;

    const twinkle =
      0.83 +
      Math.sin(star.phase + time * star.speed) * 0.12 +
      Math.sin(star.phase * 2.7 + time * 3.56) * 0.05;

    const brightness =
      star.brightness * fade * twinkle;

    const radius = star.radius * unit;

    ctx.globalAlpha = originalAlpha * brightness;
    ctx.fillStyle = star.color;

    if (radius < 0.62) {
      ctx.fillRect(
        x - radius,
        y - radius,
        radius * 2,
        radius * 2
      );
    } else {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fill();
    }

    if (!star.flare || quality < 1) continue;

    ctx.globalAlpha = originalAlpha * brightness * 0.55;

    const length = radius * 3.5;

    ctx.fillRect(
      x - length,
      y - radius * 0.16,
      length * 2,
      radius * 0.32
    );

    ctx.fillRect(
      x - radius * 0.16,
      y - length,
      radius * 0.32,
      length * 2
    );

    if (quality >= 2) {
      glow(
        ctx,
        x,
        y,
        radius * 5.7,
        '#789eff',
        0.32
      );
    }
  }

  ctx.restore();
}

// Periodic value-noise interpolation makes the left and right ends of a
// vapor bank agree, even as the camera passes through multiple tile widths.
function periodicNoise(u, frequency, seed) {
  const p = wrap(u, 1);
  const a = noise1(p * frequency, seed);
  const b = noise1((p - 1) * frequency, seed);

  return lerp(a, b, smoothstep(0, 1, p));
}

function buildVaporTile(
  width,
  height,
  scale,
  seed,
  palette,
  quality,
  band
) {
  const layer = createLayer(width, height, scale);
  const ctx = layer.context;

  const rng = createRng(seed);

  const count = band === 0
    ? 7 + quality * 3
    : 11 + quality * 4;

  const warm = band === 1;

  for (let i = 0; i < count; i++) {
    const x = rng.range(0, width);
    const y = rng.range(height * 0.21, height * 0.83);

    const rx = rng.range(
      width * 0.055,
      width * 0.26
    );

    const ry = rng.range(
      height * 0.023,
      height * 0.18
    );

    const color = warm
      ? rng.pick([
          palette.vapor,
          palette.haze,
          palette.nebula,
          palette.horizonLight
        ])
      : rng.pick([
          palette.nebula,
          palette.scattering,
          palette.silver,
          palette.middle
        ]);

    const opacity = warm
      ? rng.range(0.055, 0.23)
      : rng.range(0.035, 0.15);

    const rotation = rng.range(-0.081, 0.046);

    for (let copy = -1; copy <= 1; copy++) {
      const px = x + copy * width;

      if (px + rx < 0 || px - rx > width) continue;

      ellipticalFog(
        ctx,
        px,
        y,
        rx,
        ry,
        color,
        opacity,
        rotation
      );
    }
  }

  const ribbons = warm
    ? 3 + quality * 2
    : 2 + quality;

  const divisions = 96 + quality * 40;

  for (let i = 0; i < ribbons; i++) {
    const seedOffset = hash32(seed + i * 113);
    const baseline = rng.range(0.23, 0.78) * height;
    const amplitude = rng.range(0.035, 0.13) * height;
    const thickness = rng.range(0.035, 0.13) * height;

    const path = new Path2D();
    const lower = [];

    for (let j = 0; j <= divisions; j++) {
      const u = j / divisions;
      const x = width * u;

      const n =
        periodicNoise(u, 4, seedOffset) * 0.58 +
        periodicNoise(u, 12, seedOffset + 23) * 0.26 +
        periodicNoise(u, 31, seedOffset + 83) * 0.12 +
        periodicNoise(u, 73, seedOffset + 441) * 0.04;

      const y = baseline + n * amplitude;

      const h = thickness * (
        0.74 +
        periodicNoise(u, 9, seedOffset + 900) * 0.41
      );

      if (j === 0) path.moveTo(x, y);
      else path.lineTo(x, y);

      lower.push([x, y + h]);
    }

    for (let j = lower.length - 1; j >= 0; j--) {
      path.lineTo(lower[j][0], lower[j][1]);
    }

    path.closePath();

    const tint = warm
      ? rng.pick([
          palette.vapor,
          palette.haze,
          palette.horizonLight
        ])
      : rng.pick([
          palette.silver,
          palette.nebula,
          palette.scattering
        ]);

    const wash = linear(
      ctx,
      0,
      baseline - amplitude,
      0,
      baseline + amplitude + thickness,
      [
        [0, withAlpha(tint, 0)],
        [0.31, withAlpha(tint, warm ? 0.085 : 0.035)],
        [0.52, withAlpha(tint, warm ? 0.17 : 0.075)],
        [0.76, withAlpha(tint, warm ? 0.067 : 0.032)],
        [1, withAlpha(tint, 0)]
      ]
    );

    paintPath(ctx, path, wash);

    if (quality >= 2 && warm) {
      ctx.save();

      ctx.strokeStyle = withAlpha(palette.horizonLight, 0.065);
      ctx.lineWidth = 0.55;
      ctx.stroke(path);

      ctx.restore();
    }
  }

  if (quality >= 1) {
    const filaments = 15 + quality * 12;

    for (let i = 0; i < filaments; i++) {
      const x = rng.range(0, width);
      const y = rng.range(height * 0.12, height * 0.87);
      const length = rng.range(width * 0.021, width * 0.16);
      const rise = rng.range(-0.034, 0.02) * height;

      const tint = warm
        ? palette.horizonLight
        : palette.silver;

      for (let copy = -1; copy <= 1; copy++) {
        const px = x + copy * width;

        if (px + length < 0 || px > width) continue;

        ctx.strokeStyle = linear(
          ctx,
          px,
          y,
          px + length,
          y + rise,
          [
            [0, withAlpha(tint, 0)],
            [0.41, withAlpha(tint, rng.range(0.035, 0.12))],
            [1, withAlpha(tint, 0)]
          ]
        );

        ctx.lineWidth = rng.range(0.28, 1.18);

        ctx.beginPath();

        ctx.moveTo(px, y);
        ctx.bezierCurveTo(
          px + length * 0.28,
          y - 1.4,
          px + length * 0.68,
          y + rise + 1.7,
          px + length,
          y + rise
        );

        ctx.stroke();
      }
    }
  }

  return layer;
}

function silhouetteDome(
  ctx,
  x,
  base,
  width,
  height,
  palette,
  rng,
  near,
  quality
) {
  const rx = width * 0.5;
  const terrace = height * rng.range(0.15, 0.28);
  const domeHeight = height - terrace;
  const equator = base - terrace;

  const silhouette = new Path2D();

  silhouette.moveTo(x - rx, base);
  silhouette.lineTo(x - rx, equator);

  silhouette.bezierCurveTo(
    x - rx * 0.96,
    equator - domeHeight * 0.58,
    x - rx * 0.57,
    equator - domeHeight,
    x,
    equator - domeHeight
  );

  silhouette.bezierCurveTo(
    x + rx * 0.62,
    equator - domeHeight,
    x + rx,
    equator - domeHeight * 0.44,
    x + rx,
    equator
  );

  silhouette.lineTo(x + rx, base);
  silhouette.closePath();

  const baseColor = near
    ? palette.skylineNear
    : palette.skyline;

  paintPath(
    ctx,
    silhouette,
    linear(
      ctx,
      x - rx,
      equator - domeHeight,
      x + rx,
      base,
      [
        [0, mixHex(baseColor, palette.silver, 0.44)],
        [0.34, mixHex(baseColor, palette.silver, 0.22)],
        [0.76, baseColor],
        [1, mixHex(baseColor, palette.zenith, 0.29)]
      ]
    ),
    withAlpha(palette.silver, near ? 0.34 : 0.21),
    0.63
  );

  const beltHeight = Math.max(1.2, terrace * 0.23);

  ctx.fillStyle = withAlpha(palette.zenith, 0.53);
  ctx.fillRect(
    x - rx * 1.045,
    equator - beltHeight * 0.4,
    width * 1.045,
    beltHeight * 1.4
  );

  ctx.fillStyle = withAlpha(palette.silver, 0.42);
  ctx.fillRect(
    x - rx * 1.04,
    equator + beltHeight,
    width * 1.04,
    Math.max(0.44, beltHeight * 0.22)
  );

  if (quality >= 1) {
    const count = Math.max(3, Math.floor(width / 6));

    for (let j = 0; j < count; j++) {
      if (!rng.chance(0.68)) continue;

      const u = (j + 0.5) / count;
      const wx = x - rx * 0.88 + width * 0.88 * u;

      ctx.fillStyle = withAlpha(
        palette.window,
        rng.range(0.31, 0.86)
      );

      ctx.fillRect(
        wx,
        equator + beltHeight * 0.11,
        Math.max(0.65, width / count * 0.31),
        Math.max(0.64, beltHeight * 0.56)
      );
    }
  }

  if (quality >= 2 && height > 17) {
    ctx.save();

    ctx.clip(silhouette);
    ctx.strokeStyle = withAlpha(palette.silver, 0.17);
    ctx.lineWidth = 0.5;

    for (let i = -2; i <= 2; i++) {
      const p = i / 3;

      ctx.beginPath();
      ctx.moveTo(x, equator - domeHeight);
      ctx.quadraticCurveTo(
        x + rx * p * 0.9,
        equator - domeHeight * 0.67,
        x + rx * p,
        equator
      );
      ctx.stroke();
    }

    ctx.restore();
  }
}

function silhouetteTower(
  ctx,
  x,
  base,
  width,
  height,
  palette,
  rng,
  near,
  quality
) {
  const levels = rng.int(3, 8);
  const color = near ? palette.skylineNear : palette.skyline;

  const antenna = rng.chance(0.73);
  const roof = base - height;

  const sectionHeight = height / levels;

  for (let level = 0; level < levels; level++) {
    const t = level / levels;

    const sectionWidth = width * (
      1 - t * rng.range(0.43, 0.66)
    );

    const left = x - sectionWidth * 0.5;
    const upper = base - (level + 1) * sectionHeight;

    const face = linear(
      ctx,
      left,
      upper,
      left + sectionWidth,
      upper,
      [
        [0, mixHex(color, palette.silver, 0.36)],
        [0.16, mixHex(color, palette.silver, 0.25)],
        [0.54, color],
        [0.86, mixHex(color, palette.zenith, 0.34)],
        [1, mixHex(color, palette.silver, 0.21)]
      ]
    );

    ctx.fillStyle = face;

    ctx.fillRect(
      left,
      upper,
      sectionWidth,
      sectionHeight + 0.6
    );

    const overhang = Math.max(0.7, sectionWidth * 0.043);

    ctx.fillStyle = withAlpha(palette.zenith, 0.65);

    ctx.fillRect(
      left - overhang,
      upper + 0.23,
      sectionWidth + overhang * 2,
      Math.max(1, sectionHeight * 0.19)
    );

    ctx.fillStyle = withAlpha(palette.silver, 0.54);

    ctx.fillRect(
      left - overhang,
      upper,
      sectionWidth + overhang * 2,
      Math.max(0.45, sectionHeight * 0.045)
    );

    if (quality >= 1 && sectionHeight > 3.6) {
      const windows = Math.max(2, Math.floor(sectionWidth / 4.6));

      for (let j = 0; j < windows; j++) {
        if (!rng.chance(near ? 0.71 : 0.53)) continue;

        const wx =
          left + (j + 0.4) * sectionWidth / windows;

        ctx.fillStyle = withAlpha(
          rng.chance(0.79)
            ? palette.window
            : palette.silver,
          rng.range(0.29, 0.81)
        );

        ctx.fillRect(
          wx,
          upper + sectionHeight * 0.39,
          Math.max(0.55, sectionWidth / windows * 0.34),
          Math.max(0.8, sectionHeight * 0.19)
        );
      }
    }
  }

  if (antenna) {
    const length = rng.range(0.08, 0.23) * height;

    ctx.strokeStyle = withAlpha(palette.silver, 0.69);
    ctx.lineWidth = near ? 0.86 : 0.57;

    ctx.beginPath();
    ctx.moveTo(x, roof);
    ctx.lineTo(x, roof - length);
    ctx.stroke();

    ctx.fillStyle = withAlpha('#ff7556', 0.94);

    ctx.beginPath();
    ctx.arc(x, roof - length, near ? 1.13 : 0.79, 0, TAU);
    ctx.fill();

    if (quality >= 2 && length > 7) {
      ctx.strokeStyle = withAlpha(palette.silver, 0.51);

      ctx.beginPath();
      ctx.moveTo(x - width * 0.22, roof);
      ctx.lineTo(x, roof - length * 0.57);
      ctx.lineTo(x + width * 0.18, roof);
      ctx.stroke();
    }
  }
}

function silhouettePipe(
  ctx,
  x,
  base,
  width,
  height,
  palette,
  rng,
  near
) {
  const color = near ? palette.skylineNear : palette.skyline;
  const radius = Math.min(width, height) * 0.17;

  const top = base - height * rng.range(0.38, 0.92);
  const left = x - width * 0.5;
  const right = x + width * 0.5;

  const pipe = new Path2D();

  pipe.moveTo(left, base);
  pipe.lineTo(left, top + radius);
  pipe.quadraticCurveTo(left, top, left + radius, top);
  pipe.lineTo(right - radius, top);
  pipe.quadraticCurveTo(right, top, right, top + radius);
  pipe.lineTo(right, base);

  ctx.save();

  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.2, width * 0.13);
  ctx.stroke(pipe);

  ctx.translate(-0.42, -0.55);

  ctx.strokeStyle = withAlpha(palette.silver, 0.37);
  ctx.lineWidth = Math.max(0.53, width * 0.023);
  ctx.stroke(pipe);

  ctx.restore();
}

function buildSkylineTile(
  width,
  height,
  scale,
  seed,
  palette,
  quality,
  near
) {
  const layer = createLayer(width, height, scale);
  const ctx = layer.context;
  const rng = createRng(seed);

  const unit = height / 115;

  const count = Math.max(
    12,
    Math.round(
      RENDER.distantBuildingCount *
      (near ? 0.59 : 0.92) *
      width / 1100 *
      (0.72 + quality * 0.095)
    )
  );

  const base = height * 0.965;
  const buildings = [];

  for (let i = 0; i < count; i++) {
    const u = (i + rng.range(-0.31, 0.31)) / count;
    const x = u * width;

    const district =
      0.5 + periodicNoise(u, 6, seed + 217) * 0.5;

    const choice = rng();

    let kind;
    let w;
    let h;

    if (choice < 0.44) {
      kind = 'dome';

      w = rng.range(31, 88) * unit;
      h = w * rng.range(0.31, 0.59);
    } else if (choice < 0.87) {
      kind = 'tower';

      w = rng.range(13, 39) * unit;

      h = rng.range(24, 75) *
        unit *
        (0.64 + district * 0.55);
    } else {
      kind = 'pipe';

      w = rng.range(25, 76) * unit;
      h = rng.range(11, 41) * unit;
    }

    h = Math.min(h, height * 0.79);

    buildings.push({
      x,
      y: base + rng.range(-1.8, 2.4) * unit,
      width: w,
      height: h,
      kind,
      seed: hash32(seed ^ (i * 1037))
    });
  }

  buildings.sort((a, b) => b.height - a.height);

  for (const building of buildings) {
    for (let copy = -1; copy <= 1; copy++) {
      const x = building.x + copy * width;

      if (
        x + building.width * 0.64 < 0 ||
        x - building.width * 0.64 > width
      ) continue;

      const local = createRng(building.seed);

      if (building.kind === 'dome') {
        silhouetteDome(
          ctx,
          x,
          building.y,
          building.width,
          building.height,
          palette,
          local,
          near,
          quality
        );
      } else if (building.kind === 'tower') {
        silhouetteTower(
          ctx,
          x,
          building.y,
          building.width,
          building.height,
          palette,
          local,
          near,
          quality
        );
      } else {
        silhouettePipe(
          ctx,
          x,
          building.y,
          building.width,
          building.height,
          palette,
          local,
          near
        );
      }
    }
  }

  ctx.fillStyle = linear(
    ctx,
    0,
    height * 0.7,
    0,
    height,
    [
      [0, withAlpha(palette.horizon, 0)],
      [0.61, withAlpha(palette.horizon, near ? 0.085 : 0.22)],
      [1, withAlpha(palette.haze, near ? 0.26 : 0.44)]
    ]
  );

  ctx.fillRect(0, height * 0.7, width, height * 0.3);

  return layer;
}

function drawAtmosphericStreak(
  ctx,
  x,
  y,
  length,
  thickness,
  angle,
  color,
  intensity
) {
  ctx.save();

  ctx.translate(x, y);
  ctx.rotate(angle);

  ctx.globalAlpha *= saturate(intensity);

  const path = new Path2D();

  path.moveTo(-length * 0.5, 0);

  path.bezierCurveTo(
    -length * 0.2,
    -thickness,
    length * 0.28,
    -thickness * 0.52,
    length * 0.5,
    0
  );

  path.bezierCurveTo(
    length * 0.19,
    thickness * 0.43,
    -length * 0.26,
    thickness,
    -length * 0.5,
    0
  );

  path.closePath();

  paintPath(
    ctx,
    path,
    linear(
      ctx,
      -length * 0.5,
      0,
      length * 0.5,
      0,
      [
        [0, withAlpha(color, 0)],
        [0.32, withAlpha(color, 0.74)],
        [0.59, color],
        [1, withAlpha(color, 0)]
      ]
    )
  );

  ctx.restore();
}

function gridRows(geometry) {
  const rows = [];

  const step =
    WORLD.gridDepthSpacing /
    (
      WORLD.gridSpacing *
      WORLD.gridPerspective *
      1.48
    );

  const near = WORLD.gridNearDepth;
  const far = WORLD.gridFarDepth;

  const minimumGap = Math.max(
    0.74,
    geometry.height * 0.0012
  );

  let previousY = Infinity;

  const rowCount = Math.min(
    120,
    Math.max(
      WORLD.gridDepthRows,
      Math.ceil((far - near) / step)
    )
  );

  for (let index = 0; index <= rowCount; index++) {
    const depth = near + index * step;

    if (depth > far) break;

    const y =
      geometry.horizon +
      geometry.laneDistance / depth;

    if (y > geometry.height + 8) continue;
    if (y < geometry.horizon + 0.5) break;

    const gap = previousY - y;

    if (gap < minimumGap) continue;

    const normalized =
      (y - geometry.horizon) / geometry.available;

    const fade = smoothstep(0.017, 0.19, normalized);

    rows.push({
      y,
      depth,
      normalized,
      fade,
      gap,
      index
    });

    previousY = y;
  }

  return rows;
}

function makeGridRays(geometry, quality) {
  const path = new Path2D();

  const spacing = WORLD.gridSpacing * geometry.scale;
  const lane = geometry.laneDistance;
  const vanish = geometry.vanishingX;

  const minimumFraction = [0.105, 0.079, 0.06, 0.047][quality];

  const upperDistance = Math.max(
    2,
    geometry.available * minimumFraction
  );

  const lowerDistance = geometry.available + 6;

  const leftAtLane =
    vanish +
    (0 - vanish) * lane / upperDistance;

  const rightAtLane =
    vanish +
    (geometry.width - vanish) * lane / upperDistance;

  const worldLeft =
    geometry.cx +
    (Math.min(leftAtLane, 0) - geometry.center) /
    geometry.scale;

  const worldRight =
    geometry.cx +
    (Math.max(rightAtLane, geometry.width) - geometry.center) /
    geometry.scale;

  const first = Math.floor(worldLeft / WORLD.gridSpacing) - 1;
  const last = Math.ceil(worldRight / WORLD.gridSpacing) + 1;

  const maxRays = [94, 145, 212, 310][quality];

  // Far outside the central cone, extremely oblique rays would approach
  // a subpixel density. Bound their extent without deleting near lines.
  const centerIndex = Math.round(
    geometry.cx / WORLD.gridSpacing
  );

  const lower = Math.max(first, centerIndex - maxRays);
  const upper = Math.min(last, centerIndex + maxRays);

  for (let i = lower; i <= upper; i++) {
    const atLane =
      geometry.center +
      (i * WORLD.gridSpacing - geometry.cx) *
      geometry.scale;

    const slope = (atLane - vanish) / lane;

    let endDistance = lowerDistance;

    if (slope > 0.0001) {
      endDistance = Math.min(
        endDistance,
        (geometry.width + 12 - vanish) / slope
      );
    } else if (slope < -0.0001) {
      endDistance = Math.min(
        endDistance,
        (-12 - vanish) / slope
      );
    }

    if (endDistance <= upperDistance) continue;

    const startX = vanish + slope * upperDistance;
    const endX = vanish + slope * endDistance;

    path.moveTo(
      startX,
      geometry.horizon + upperDistance
    );

    path.lineTo(
      endX,
      geometry.horizon + endDistance
    );
  }

  return {
    path,
    spacing,
    minimumFraction
  };
}

function verticalGridGradient(
  ctx,
  geometry,
  color,
  opacity,
  start
) {
  return linear(
    ctx,
    0,
    geometry.horizon,
    0,
    geometry.height,
    [
      [0, withAlpha(color, 0)],
      [start, withAlpha(color, 0)],
      [Math.max(start + 0.065, 0.145), withAlpha(color, opacity * 0.39)],
      [0.32, withAlpha(color, opacity * 0.69)],
      [0.62, withAlpha(color, opacity * 0.91)],
      [1, withAlpha(color, opacity)]
    ]
  );
}

function paintGridRays(ctx, geometry, rays, quality, unit) {
  const grid = PALETTES.grid;
  const baseWidth = RENDER.gridLineWidth * unit;

  ctx.save();

  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  if (quality >= 2) {
    ctx.globalCompositeOperation = 'lighter';

    ctx.lineWidth = RENDER.gridGlowWidth * unit * 1.85;

    ctx.strokeStyle = verticalGridGradient(
      ctx,
      geometry,
      grid.glow,
      0.065,
      rays.minimumFraction
    );

    ctx.stroke(rays.path);
  }

  ctx.globalCompositeOperation = 'lighter';

  ctx.lineWidth = RENDER.gridGlowWidth * unit;

  ctx.strokeStyle = verticalGridGradient(
    ctx,
    geometry,
    grid.glow,
    0.175,
    rays.minimumFraction
  );

  ctx.stroke(rays.path);

  ctx.lineWidth = baseWidth * 2.04;

  ctx.strokeStyle = verticalGridGradient(
    ctx,
    geometry,
    '#ff1025',
    0.46,
    rays.minimumFraction
  );

  ctx.stroke(rays.path);

  ctx.globalCompositeOperation = 'source-over';

  ctx.lineWidth = baseWidth;

  ctx.strokeStyle = verticalGridGradient(
    ctx,
    geometry,
    grid.line,
    0.99,
    rays.minimumFraction
  );

  ctx.stroke(rays.path);

  ctx.globalCompositeOperation = 'lighter';

  ctx.lineWidth = Math.max(0.35, baseWidth * 0.42);

  ctx.strokeStyle = verticalGridGradient(
    ctx,
    geometry,
    grid.core,
    0.64,
    Math.max(0.09, rays.minimumFraction)
  );

  ctx.stroke(rays.path);

  ctx.restore();
}

function paintGridRows(ctx, geometry, rows, quality, unit) {
  const grid = PALETTES.grid;
  const width = geometry.width;

  ctx.save();

  for (const row of rows) {
    const y = row.y;

    const weight = clamp(
      Math.sqrt(row.normalized * 1.27),
      0.18,
      1.28
    );

    const alpha = row.fade * (0.47 + weight * 0.5);

    if (alpha < 0.009) continue;

    const thickness = Math.max(
      0.38,
      RENDER.gridLineWidth * unit * weight
    );

    const maxGlow = Number.isFinite(row.gap)
      ? row.gap * 0.65
      : 24 * unit;

    const outer = Math.min(
      maxGlow,
      RENDER.gridGlowWidth * unit * weight * 1.4
    );

    if (quality >= 1 && outer > 0.75) {
      ctx.globalCompositeOperation = 'lighter';

      ctx.globalAlpha = saturate(alpha);

      ctx.fillStyle = linear(
        ctx,
        0,
        y - outer,
        0,
        y + outer,
        [
          [0, '#ff123000'],
          [0.19, '#ff12300a'],
          [0.36, '#ff122d21'],
          [0.5, '#ff182c50'],
          [0.64, '#ff122d22'],
          [0.81, '#ff12300b'],
          [1, '#ff123000']
        ]
      );

      ctx.fillRect(
        0,
        y - outer,
        width,
        outer * 2
      );
    }

    ctx.globalCompositeOperation = 'source-over';

    ctx.globalAlpha = saturate(alpha * 0.98);
    ctx.fillStyle = grid.line;

    ctx.fillRect(
      0,
      y - thickness * 0.61,
      width,
      thickness * 1.22
    );

    ctx.globalCompositeOperation = 'lighter';

    ctx.globalAlpha = saturate(alpha * 0.56);
    ctx.fillStyle = grid.core;

    const core = Math.max(0.28, thickness * 0.43);

    ctx.fillRect(
      0,
      y - core * 0.5,
      width,
      core
    );
  }

  ctx.restore();
}

function paintGridKnots(
  ctx,
  geometry,
  rows,
  time,
  quality,
  unit
) {
  if (quality < 2) return;

  let remaining = quality === 3 ? 58 : 26;

  const vanish = geometry.vanishingX;
  const spacing = WORLD.gridSpacing;

  ctx.save();

  ctx.globalCompositeOperation = 'lighter';

  for (const row of rows) {
    if (remaining <= 0) break;
    if (row.normalized < 0.18) continue;

    const depth = row.depth;

    const left =
      geometry.cx +
      (
        vanish - geometry.center -
        vanish * depth
      ) / geometry.scale;

    const right =
      geometry.cx +
      (
        vanish - geometry.center +
        (geometry.width - vanish) * depth
      ) / geometry.scale;

    const start = Math.ceil(left / spacing);
    const end = Math.floor(right / spacing);

    for (let i = start; i <= end; i++) {
      if (remaining <= 0) break;

      const laneX =
        geometry.center +
        (i * spacing - geometry.cx) * geometry.scale;

      const x =
        vanish +
        (laneX - vanish) / depth;

      const flicker =
        0.88 +
        Math.sin(i * 0.83 + row.index * 1.37 + time * 1.61) * 0.12;

      const weight =
        Math.sqrt(row.normalized) * flicker;

      const size = unit * (0.46 + weight * 1.14);

      ctx.globalAlpha = saturate(weight * 0.65);
      ctx.fillStyle = '#ff9071';

      ctx.beginPath();

      ctx.ellipse(
        x,
        row.y,
        size * 1.47,
        size * 0.74,
        0,
        0,
        TAU
      );

      ctx.fill();

      if (
        quality === 3 &&
        row.normalized > 0.38 &&
        ((i + row.index) & 3) === 0
      ) {
        glow(
          ctx,
          x,
          row.y,
          size * 5.8,
          '#ff2d35',
          0.31
        );
      }

      remaining--;
    }
  }

  ctx.restore();
}

export class SkyGridRenderer {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;

    this.viewport = null;
    this.quality = RENDER.defaultQuality;

    this.stars = buildStars(SKY_SEED);
    this._layout = null;
    this._lastGeometry = null;

    this._seed = SKY_SEED;
    this._revision = 0;
    this._prefix = 'skygrid:';
  }

  prepare(viewport, quality = RENDER.defaultQuality) {
    if (!viewport) return this;

    const width = viewWidth(viewport);
    const height = viewHeight(viewport);

    const dpr = viewport.dpr ??
      viewport.pixelRatio ??
      viewport.scale ??
      1;

    const level = clamp(
      Math.round(
        typeof quality === 'number'
          ? quality
          : quality?.level ?? RENDER.defaultQuality
      ),
      0,
      RENDER.qualityLevels - 1
    );

    const previous = this._layout;

    if (
      previous &&
      previous.width === width &&
      previous.height === height &&
      previous.dpr === dpr &&
      previous.quality === level
    ) {
      this.viewport = viewport;
      return this;
    }

    const shortSide = Math.min(width, height);

    const atmosphereUnit = clamp(
      Math.sqrt(height / CAMERA.referenceHeight),
      0.68,
      1.83
    );

    const detailUnit = clamp(
      shortSide / 740,
      0.58,
      1.72
    );

    const skylineUnit = clamp(
      height / CAMERA.referenceHeight,
      0.62,
      2.25
    );

    const vaporWidth = Math.ceil(
      clamp(Math.max(width * 0.72, height * 1.32), 640, 2100)
    );

    const highVaporHeight = Math.ceil(
      clamp(height * 0.37, 110, 690)
    );

    const lowVaporHeight = Math.ceil(
      clamp(height * 0.205, 90, 425)
    );

    const skylineWidth = Math.ceil(
      clamp(1040 * skylineUnit, 640, 2280)
    );

    const skylineHeight = Math.ceil(
      clamp(112 * skylineUnit, 64, 265)
    );

    this.viewport = viewport;
    this.quality = level;

    this._layout = {
      width,
      height,
      dpr,
      quality: level,
      atmosphereUnit,
      detailUnit,
      skylineUnit,
      vaporWidth,
      highVaporHeight,
      lowVaporHeight,
      skylineWidth,
      skylineHeight,

      highVaporScale: layerScale(
        vaporWidth,
        highVaporHeight,
        dpr,
        2150000
      ),

      lowVaporScale: layerScale(
        vaporWidth,
        lowVaporHeight,
        dpr,
        1450000
      ),

      skylineScale: layerScale(
        skylineWidth,
        skylineHeight,
        dpr,
        1400000
      ),

      key: [
        vaporWidth,
        highVaporHeight,
        lowVaporHeight,
        skylineWidth,
        skylineHeight,
        Math.round(dpr * 100),
        level
      ].join(':')
    };

    this._lastGeometry = null;
    this._revision++;

    return this;
  }

  _ensure(frame) {
    const viewport = viewOf(frame);

    const quality = frame?.quality?.level ??
      frame?.quality ??
      this.quality;

    this.prepare(viewport, quality);

    return this._layout;
  }

  _palette(frame) {
    return getSkyPalette(
      getZoneId(frame),
      getTime(frame)
    );
  }

  _geometry(frame) {
    const camera = frame?.camera ?? {};
    const viewport = viewOf(frame);
    const horizon = getHorizon(frame);

    const geometry = gridGeometry(
      camera,
      viewport,
      horizon
    );

    this._lastGeometry = geometry;

    return geometry;
  }

  _vapor(palette, band) {
    const layout = this._layout;
    const near = band === 1;

    const height = near
      ? layout.lowVaporHeight
      : layout.highVaporHeight;

    const scale = near
      ? layout.lowVaporScale
      : layout.highVaporScale;

    const key =
      `${this._prefix}vapor:${palette.id}:${band}:${layout.key}`;

    return this.cache.get(key, () => {
      const fixedPalette = getSkyPalette(palette.id, 0);

      return buildVaporTile(
        layout.vaporWidth,
        height,
        scale,
        hash32(this._seed ^ (near ? 0x19fe7 : 0x28a5b)),
        fixedPalette,
        layout.quality,
        band
      );
    });
  }

  _skyline(palette, near) {
    const layout = this._layout;

    const key =
      `${this._prefix}skyline:${palette.id}:${near ? 1 : 0}:${layout.key}`;

    return this.cache.get(key, () => {
      const fixedPalette = getSkyPalette(palette.id, 0);

      return buildSkylineTile(
        layout.skylineWidth,
        layout.skylineHeight,
        layout.skylineScale,
        hash32(this._seed ^ (near ? 0x72ef8 : 0x1a84b)),
        fixedPalette,
        layout.quality,
        near
      );
    });
  }

  drawSky(ctx, frame) {
    const layout = this._ensure(frame);
    const palette = this._palette(frame);

    const width = layout.width;
    const height = layout.height;
    const horizon = getHorizon(frame);

    const camera = frame?.camera ?? {};
    const time = getTime(frame);

    const scale = cameraScale(camera, this.viewport);

    const cx = cameraX(camera);
    const cy = cameraY(camera);

    const xOffset = cx * scale;
    const yOffset = cy * scale;

    ctx.save();

    ctx.globalCompositeOperation = 'source-over';

    const sky = linear(
      ctx,
      0,
      0,
      0,
      horizon + height * 0.09,
      [
        [0, palette.zenith],
        [0.16, palette.upper],
        [0.39, mixHex(palette.upper, palette.middle, 0.63)],
        [0.61, palette.middle],
        [0.76, mixHex(palette.middle, palette.horizon, 0.53)],
        [0.866, palette.horizon],
        [0.932, palette.haze],
        [1, palette.horizonLight]
      ]
    );

    ctx.fillStyle = sky;

    // The opaque pass also covers the future floor, preventing a single
    // transparent or unpainted frame during resizing and camera cuts.
    ctx.fillRect(0, 0, width, height);

    const drift =
      Math.sin(time * 0.043 + cx * 0.000028) * 0.027;

    const bloomX =
      width * (0.64 + drift) -
      Math.sin(cx * 0.00047) * width * 0.075;

    ellipticalFog(
      ctx,
      bloomX,
      horizon * 0.61,
      Math.max(width * 0.64, height * 0.52),
      horizon * 0.87,
      palette.scattering,
      0.32
    );

    ellipticalFog(
      ctx,
      width * 0.15,
      horizon * 0.77,
      Math.max(width * 0.46, height * 0.46),
      horizon * 0.63,
      palette.nebula,
      0.31,
      -0.19
    );

    ellipticalFog(
      ctx,
      width * 0.97,
      horizon * 0.29,
      width * 0.54,
      horizon * 0.71,
      '#201361',
      0.27,
      0.2
    );

    if (layout.quality >= 1) {
      ellipticalFog(
        ctx,
        width * 0.44,
        -horizon * 0.32,
        width * 0.78,
        horizon * 0.72,
        '#020621',
        0.4
      );
    }

    drawStarField(
      ctx,
      this.stars,
      width,
      horizon,
      xOffset,
      yOffset,
      time,
      layout.quality,
      layout.atmosphereUnit
    );

    ctx.restore();
  }

  drawAtmosphere(ctx, frame) {
    const layout = this._ensure(frame);
    const palette = this._palette(frame);

    const width = layout.width;
    const height = layout.height;

    const horizon = getHorizon(frame);
    const time = getTime(frame);
    const camera = frame?.camera ?? {};

    const scale = cameraScale(camera, this.viewport);
    const cx = cameraX(camera);
    const cy = cameraY(camera);

    const high = this._vapor(palette, 0);
    const low = this._vapor(palette, 1);

    const highOffset =
      cx * scale * 0.032 -
      time * 2.2;

    const lowOffset =
      cx * scale * 0.071 -
      time * 5.45;

    const rise = clamp(
      (-cy - 160) * scale * 0.022,
      -height * 0.02,
      height * 0.045
    );

    ctx.save();

    ctx.beginPath();
    ctx.rect(0, 0, width, horizon + height * 0.068);
    ctx.clip();

    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 0.82;

    drawTile(
      ctx,
      high,
      highOffset,
      horizon - high.height * 1.21 + rise,
      width,
      high.height
    );

    ctx.globalAlpha = 0.86;

    drawTile(
      ctx,
      low,
      lowOffset,
      horizon - low.height * 0.83 + rise * 0.56,
      width,
      low.height
    );

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    const glowX =
      width * 0.67 +
      Math.sin(cx * 0.00058) * width * 0.16;

    ellipticalFog(
      ctx,
      glowX,
      horizon * 0.995,
      Math.max(width * 0.42, height * 0.39),
      height * 0.185,
      palette.horizonLight,
      0.43
    );

    ellipticalFog(
      ctx,
      width * 0.18,
      horizon * 0.974,
      width * 0.42,
      height * 0.125,
      palette.vapor,
      0.31
    );

    if (layout.quality > 0) {
      const count = Math.min(
        RENDER.cloudBands,
        3 + layout.quality * 3
      );

      for (let i = 0; i < count; i++) {
        const seed = hash32(this._seed + i * 295);
        const u = (seed & 65535) / 65535;
        const v = ((seed >>> 16) & 65535) / 65535;

        const extent = width + height * 0.6;

        const x =
          wrap(
            u * extent -
            cx * scale * (0.036 + 0.006 * i) +
            time * (1.85 + i * 0.39),
            extent
          ) -
          height * 0.3;

        const y =
          horizon * (0.43 + v * 0.46) +
          Math.sin(time * 0.11 + i) * height * 0.0025;

        drawAtmosphericStreak(
          ctx,
          x,
          y,
          height * (0.13 + u * 0.39),
          layout.atmosphereUnit * (0.58 + v * 1.16),
          -0.052 + v * 0.039,
          v > 0.6 ? palette.haze : palette.silver,
          0.045 + u * 0.076
        );
      }
    }

    ctx.fillStyle = linear(
      ctx,
      0,
      horizon - height * 0.083,
      0,
      horizon + height * 0.025,
      [
        [0, withAlpha(palette.haze, 0)],
        [0.49, withAlpha(palette.haze, 0.13)],
        [0.78, withAlpha(palette.horizonLight, 0.23)],
        [1, withAlpha(palette.haze, 0.04)]
      ]
    );

    ctx.fillRect(
      0,
      horizon - height * 0.083,
      width,
      height * 0.108
    );

    ctx.restore();
  }

  drawHorizon(ctx, frame) {
    const layout = this._ensure(frame);
    const palette = this._palette(frame);

    const width = layout.width;
    const height = layout.height;
    const horizon = getHorizon(frame);

    const camera = frame?.camera ?? {};
    const time = getTime(frame);

    const scale = cameraScale(camera, this.viewport);
    const cx = cameraX(camera);

    const near = this._skyline(palette, true);
    const far = this._skyline(palette, false);

    const cameraRise = clamp(
      (-cameraY(camera) - 160) * scale * 0.007,
      -height * 0.012,
      height * 0.018
    );

    const farHeight = far.height * 0.71;
    const nearHeight = near.height;

    const farBase =
      horizon -
      height * 0.012 +
      cameraRise;

    const nearBase =
      horizon +
      height * 0.009 +
      cameraRise * 0.58;

    ctx.save();

    ctx.beginPath();
    ctx.rect(0, 0, width, horizon + height * 0.041);
    ctx.clip();

    ctx.globalAlpha = 0.54;

    drawTile(
      ctx,
      far,
      cx * scale * 0.083,
      farBase - farHeight,
      width,
      farHeight
    );

    ctx.globalAlpha = 1;

    ctx.fillStyle = linear(
      ctx,
      0,
      farBase - farHeight * 0.68,
      0,
      farBase,
      [
        [0, withAlpha(palette.horizon, 0)],
        [0.65, withAlpha(palette.haze, 0.1)],
        [1, withAlpha(palette.haze, 0.36)]
      ]
    );

    ctx.fillRect(
      0,
      farBase - farHeight * 0.68,
      width,
      farHeight * 0.69
    );

    ctx.globalAlpha = 0.79;

    drawTile(
      ctx,
      near,
      cx * scale * 0.145 + near.width * 0.31,
      nearBase - nearHeight,
      width,
      nearHeight
    );

    ctx.globalAlpha = 1;

    const hazeHeight = height * 0.084;

    ctx.fillStyle = linear(
      ctx,
      0,
      horizon - hazeHeight,
      0,
      horizon + hazeHeight * 0.21,
      [
        [0, withAlpha(palette.horizon, 0)],
        [0.42, withAlpha(palette.horizon, 0.12)],
        [0.77, withAlpha(palette.haze, 0.31)],
        [0.93, withAlpha(palette.horizonLight, 0.39)],
        [1, withAlpha(palette.horizon, 0.2)]
      ]
    );

    ctx.fillRect(
      0,
      horizon - hazeHeight,
      width,
      hazeHeight * 1.22
    );

    if (layout.quality >= 1) {
      const count = Math.ceil(width / 115) + 3;
      const interval = width / Math.max(1, count - 2);

      for (let i = -1; i < count; i++) {
        const seed = hash32(i + 917);

        const x =
          i * interval +
          ((seed & 255) / 255) * interval * 0.7;

        const y =
          horizon -
          (1 + ((seed >>> 8) & 7)) *
          layout.atmosphereUnit;

        const blink =
          0.5 +
          Math.sin(
            time * (1.2 + (seed & 7) * 0.31) +
            (seed & 511)
          ) * 0.5;

        ctx.globalAlpha = 0.22 + blink * 0.35;

        ctx.fillStyle = i % 3 === 0
          ? '#83ecff'
          : '#ffce6c';

        ctx.fillRect(
          x,
          y,
          1.15 * layout.atmosphereUnit,
          0.8 * layout.atmosphereUnit
        );
      }
    }

    ctx.restore();
  }

  drawFloor(ctx, frame) {
    const layout = this._ensure(frame);
    const geometry = this._geometry(frame);
    const palette = this._palette(frame);

    const width = layout.width;
    const height = layout.height;
    const horizon = geometry.horizon;
    const span = geometry.available;

    const time = getTime(frame);

    ctx.save();

    ctx.beginPath();
    ctx.rect(0, horizon - 0.5, width, span + 1);
    ctx.clip();

    ctx.fillStyle = linear(
      ctx,
      0,
      horizon,
      0,
      height,
      [
        [0, mixHex(palette.horizon, palette.haze, 0.36)],
        [0.029, mixHex(palette.horizon, palette.floor, 0.29)],
        [0.085, mixHex(palette.floorLight, palette.floor, 0.22)],
        [0.22, mixHex(palette.floorCool, palette.floor, 0.36)],
        [0.49, palette.floor],
        [0.77, mixHex(palette.floor, '#170b3a', 0.33)],
        [1, mixHex(palette.floor, '#0e0b2d', 0.53)]
      ]
    );

    ctx.fillRect(0, horizon - 0.5, width, span + 1);

    const glowX =
      width * 0.66 -
      Math.sin(geometry.cx * 0.00029) * width * 0.115;

    ellipticalFog(
      ctx,
      glowX,
      horizon + span * 0.22,
      width * 0.39,
      span * 0.91,
      palette.floorLight,
      0.27,
      -0.08
    );

    ellipticalFog(
      ctx,
      width * 0.18,
      horizon + span * 0.55,
      width * 0.46,
      span * 0.77,
      palette.floorCool,
      0.31,
      0.11
    );

    ellipticalFog(
      ctx,
      width * 0.85,
      height + span * 0.17,
      width * 0.49,
      span * 0.76,
      '#65206d',
      0.2
    );

    // Long, diluted reflections identify the floor as a polished plane
    // rather than a flat red pattern laid over the background.
    if (layout.quality >= 1) {
      const count = 7 + layout.quality * 4;
      const period = width * 1.32;

      ctx.save();

      ctx.globalCompositeOperation = 'screen';

      for (let i = 0; i < count; i++) {
        const seed = hash32(this._seed + i * 317);
        const u = (seed & 65535) / 65535;
        const v = ((seed >>> 16) & 65535) / 65535;

        const x =
          wrap(
            u * period -
            geometry.cx * geometry.scale * 0.14,
            period
          ) -
          width * 0.16;

        const length = span * (0.12 + v * 0.52);

        const tint = i % 4 === 0
          ? '#6b8aff'
          : i % 3 === 0
            ? '#ffa15d'
            : palette.reflection;

        const tipY = horizon + length;
        const perspective = (x - geometry.vanishingX) * 0.17;

        const radius = layout.detailUnit * (3 + v * 11);

        const reflection = new Path2D();

        reflection.moveTo(x - radius * 0.3, horizon);
        reflection.lineTo(x + radius * 0.3, horizon);

        reflection.bezierCurveTo(
          x + radius * 0.49,
          horizon + length * 0.2,
          x + perspective + radius * 1.4,
          tipY - length * 0.22,
          x + perspective + radius * 1.8,
          tipY
        );

        reflection.lineTo(
          x + perspective - radius * 1.8,
          tipY
        );

        reflection.bezierCurveTo(
          x + perspective - radius * 1.1,
          tipY - length * 0.21,
          x - radius * 0.53,
          horizon + length * 0.27,
          x - radius * 0.3,
          horizon
        );

        reflection.closePath();

        const shimmer =
          0.77 + Math.sin(time * 0.51 + i * 4.23) * 0.23;

        paintPath(
          ctx,
          reflection,
          linear(
            ctx,
            0,
            horizon,
            0,
            tipY,
            [
              [0, withAlpha(tint, 0.14 * shimmer)],
              [0.27, withAlpha(tint, 0.075 * shimmer)],
              [0.63, withAlpha(tint, 0.021 * shimmer)],
              [1, withAlpha(tint, 0)]
            ]
          )
        );
      }

      ctx.restore();
    }

    ctx.fillStyle = linear(
      ctx,
      0,
      horizon,
      0,
      horizon + span * 0.16,
      [
        [0, withAlpha('#ffb087', 0.46)],
        [0.071, withAlpha('#ff6651', 0.18)],
        [0.41, withAlpha('#ff3750', 0.075)],
        [1, withAlpha('#ff2549', 0)]
      ]
    );

    ctx.fillRect(0, horizon, width, span * 0.16);

    ctx.restore();
  }

  drawGrid(ctx, frame) {
    const layout = this._ensure(frame);
    const geometry = this._geometry(frame);
    const quality = layout.quality;

    const unit = clamp(
      Math.pow(layout.height / 650, 0.69),
      0.67,
      2.05
    );

    const rays = makeGridRays(geometry, quality);
    const rows = gridRows(geometry);

    ctx.save();

    ctx.beginPath();

    ctx.rect(
      0,
      geometry.horizon,
      geometry.width,
      geometry.available + 1
    );

    ctx.clip();

    paintGridRays(
      ctx,
      geometry,
      rays,
      quality,
      unit
    );

    paintGridRows(
      ctx,
      geometry,
      rows,
      quality,
      unit
    );

    paintGridKnots(
      ctx,
      geometry,
      rows,
      getTime(frame),
      quality,
      unit
    );

    // Closely packed near-horizon rows fade into a single red electrical
    // ribbon instead of aliasing into an unstable high-frequency pattern.
    const horizonBand = Math.max(
      3,
      geometry.available * 0.065
    );

    ctx.globalCompositeOperation = 'lighter';

    ctx.fillStyle = linear(
      ctx,
      0,
      geometry.horizon,
      0,
      geometry.horizon + horizonBand,
      [
        [0, '#ff5b4c60'],
        [0.12, '#ff2a3c47'],
        [0.49, '#ff153525'],
        [1, '#ff123000']
      ]
    );

    ctx.fillRect(
      0,
      geometry.horizon,
      geometry.width,
      horizonBand
    );

    ctx.globalAlpha = 0.72;
    ctx.fillStyle = '#ff6752';

    ctx.fillRect(
      0,
      geometry.horizon,
      geometry.width,
      Math.max(0.55, unit * 0.67)
    );

    ctx.restore();
  }

  drawReflections(ctx, frame, lights = []) {
    if (!lights || !lights.length) return;

    const layout = this._ensure(frame);
    const geometry = this._geometry(frame);
    const camera = frame?.camera ?? {};

    const width = layout.width;
    const height = layout.height;
    const horizon = geometry.horizon;
    const time = getTime(frame);

    const quality = layout.quality;

    const limit = Math.min(
      lights.length,
      [5, 9, 15, 24][quality]
    );

    ctx.save();

    ctx.beginPath();
    ctx.rect(0, horizon, width, height - horizon);
    ctx.clip();

    ctx.globalCompositeOperation = 'lighter';

    const originalAlpha = ctx.globalAlpha;

    for (let i = 0; i < limit; i++) {
      const light = lights[i];

      if (!light || light.active === false) continue;
      if (light.reflect === false) continue;

      const position = light.position ?? light.origin ?? light;

      if (
        !Number.isFinite(position.x) ||
        !Number.isFinite(position.y)
      ) continue;

      const depth = Math.max(0.15, light.depth ?? 1);

      const screenSpace =
        light.screenSpace === true ||
        light.space === 'screen';

      let x;
      let sourceY;
      let laneY;
      let radius;

      if (screenSpace) {
        x = position.x;
        sourceY = position.y;
        laneY = light.groundScreenY ?? geometry.baseline;
        radius = light.radius ?? light.size ?? 40;
      } else {
        const laneX =
          geometry.center +
          (position.x - geometry.cx) * geometry.scale;

        x =
          geometry.vanishingX +
          (laneX - geometry.vanishingX) / depth;

        sourceY =
          height * 0.5 +
          (position.y - cameraY(camera)) *
          geometry.scale / depth +
          geometry.offsetY;

        laneY =
          horizon +
          geometry.laneDistance / depth;

        const ground = light.groundY ?? light.floorY;

        if (Number.isFinite(ground)) {
          laneY =
            height * 0.5 +
            (ground - cameraY(camera)) *
            geometry.scale +
            geometry.offsetY;
        }

        radius =
          (light.radius ?? light.size ?? 40) *
          geometry.scale / depth;
      }

      const intensity = clamp(
        light.intensity ??
        light.brightness ??
        light.opacity ??
        1,
        0,
        2.5
      );

      if (intensity <= 0.005 || radius < 1.2) continue;

      radius = Math.min(
        Math.max(radius, 2),
        height * 0.92
      );

      if (
        x + radius * 1.4 < 0 ||
        x - radius * 1.4 > width
      ) continue;

      const base = clamp(
        Math.max(horizon + 1, laneY),
        horizon + 1,
        height + radius * 0.25
      );

      if (base > height + radius * 0.2) continue;

      const elevation = Math.max(0, base - sourceY);

      const falloff =
        1 / (1 + elevation / Math.max(25, radius * 2.15));

      const strength =
        RENDER.reflectionOpacity *
        intensity *
        falloff;

      const color =
        light.color ??
        light.glow ??
        '#ff8a25';

      const rx = radius * 0.91;
      const ry = radius * 0.25;

      ctx.globalAlpha = originalAlpha;

      ellipticalFog(
        ctx,
        x,
        base + ry * 0.12,
        rx,
        ry,
        color,
        saturate(strength * 1.36)
      );

      const reflectionLength = Math.min(
        height - base + radius * 0.18,
        radius * 1.55 + elevation * 0.35
      );

      if (reflectionLength <= 1) continue;

      const reflectedX =
        x +
        (x - geometry.vanishingX) *
        reflectionLength /
        Math.max(100, geometry.available) *
        0.19;

      const tipY = base + reflectionLength;

      const reflected = new Path2D();

      reflected.moveTo(x - radius * 0.38, base);

      reflected.bezierCurveTo(
        x - radius * 0.29,
        base + reflectionLength * 0.35,
        reflectedX - radius * 0.47,
        tipY - reflectionLength * 0.21,
        reflectedX - radius * 0.59,
        tipY
      );

      reflected.lineTo(
        reflectedX + radius * 0.59,
        tipY
      );

      reflected.bezierCurveTo(
        reflectedX + radius * 0.47,
        tipY - reflectionLength * 0.21,
        x + radius * 0.29,
        base + reflectionLength * 0.35,
        x + radius * 0.38,
        base
      );

      reflected.closePath();

      ctx.globalAlpha = originalAlpha * saturate(strength);

      paintPath(
        ctx,
        reflected,
        linear(
          ctx,
          0,
          base,
          0,
          tipY,
          [
            [0, withAlpha(color, 0.72)],
            [0.19, withAlpha(color, 0.46)],
            [0.43, withAlpha(color, 0.19)],
            [0.78, withAlpha(color, 0.042)],
            [1, withAlpha(color, 0)]
          ]
        )
      );

      if (quality < 1) continue;

      const streakCount = 3 + quality * 3;

      const seed = Number.isFinite(light.seed)
        ? light.seed
        : Math.floor(position.x * 5 + position.y * 7);

      for (let j = 0; j < streakCount; j++) {
        const u = (j + 0.5) / streakCount;

        const ripple = noise2(
          j * 0.59,
          time * 2.35,
          seed
        );

        const sx =
          lerp(x, reflectedX, u) +
          ripple * radius * 0.17;

        const sy = base + reflectionLength * u;

        if (sy >= height) break;

        const streakWidth =
          radius *
          (0.25 + (1 - u) * 0.51) *
          (0.71 + ripple * 0.27);

        const opacity =
          strength *
          (1 - u) *
          (0.47 + ripple * 0.26);

        ctx.globalAlpha =
          originalAlpha * saturate(opacity);

        ctx.fillStyle = linear(
          ctx,
          sx - streakWidth,
          sy,
          sx + streakWidth,
          sy,
          [
            [0, withAlpha(color, 0)],
            [0.37, withAlpha(color, 0.73)],
            [0.5, color],
            [0.63, withAlpha(color, 0.73)],
            [1, withAlpha(color, 0)]
          ]
        );

        ctx.fillRect(
          sx - streakWidth,
          sy,
          streakWidth * 2,
          Math.max(
            0.46,
            layout.detailUnit * (0.65 + Math.abs(ripple))
          )
        );
      }
    }

    ctx.restore();
  }

  invalidate() {
    this.cache.invalidate(this._prefix);

    this._layout = null;
    this._lastGeometry = null;
    this._revision++;

    return this;
  }
}