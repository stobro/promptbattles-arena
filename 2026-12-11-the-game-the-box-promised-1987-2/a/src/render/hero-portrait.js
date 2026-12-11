import {
  TAU,
  clamp,
  saturate,
  lerp,
  smoothstep,
  wrap,
  hash32,
  createRng
} from '../core/math.js';

import {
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
  metal,
  rim,
  glow,
  airbrush
} from './materials.js';

const PREFIX = 'vern:portrait:';

const HELMET = Object.freeze([
  '#080f38',
  '#11236a',
  '#123fa4',
  '#176cda',
  '#269cff',
  '#73d9ff',
  '#e7fcff'
]);

const HELMET_DARK = Object.freeze([
  '#080d2d',
  '#101946',
  '#152f76',
  '#1c4da5',
  '#2979c5',
  '#57b6ef',
  '#b9e6fa'
]);

const SKIN = Object.freeze([
  '#572337',
  '#8e4035',
  '#b96040',
  '#d98255',
  '#ecaa79',
  '#f6ca96',
  '#ffe0b5'
]);

const EAR = Object.freeze([
  '#622c37',
  '#9e4939',
  '#ca704e',
  '#e99768',
  '#f6b985',
  '#ffd7a6'
]);

const BRASS = Object.freeze([
  '#542834',
  '#934722',
  '#cb781b',
  '#f4ac20',
  '#ffda57',
  '#fff0a0',
  '#fffbd8'
]);

const DARK_HAIR = '#412937';
const HAIR_LIGHT = '#88634f';

function alphaColor(color, opacity) {
  if (typeof color !== 'string') return color;

  const alpha = Math.round(saturate(opacity) * 255)
    .toString(16)
    .padStart(2, '0');

  if (/^#[\da-f]{6}$/i.test(color)) return color + alpha;
  if (/^#[\da-f]{8}$/i.test(color)) return color.slice(0, 7) + alpha;

  return color;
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

function curve(ctx, description, color, width = 1) {
  stroke(ctx, bezierPath(description), color, width);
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
    [0.26, alphaColor(color, 0.79)],
    [0.57, alphaColor(color, 0.35)],
    [0.82, alphaColor(color, 0.079)],
    [1, alphaColor(color, 0)]
  ]);

  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function portraitScale(ctx) {
  const m = ctx.getTransform?.();

  const scale = m
    ? Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d))
    : 2;

  for (const bucket of [2.25, 3, 4, 5.5, 7.5, 10, 13, 17, 22]) {
    if (bucket >= scale * 1.06) return bucket;
  }

  return 22;
}

function helmetPlate(ctx, path, bounds, palette = HELMET, options = {}) {
  return shadedPlate(ctx, path, bounds, palette, {
    lightX: 0.27,
    lightY: 0.2,
    radiusX: 0.85,
    radiusY: 0.91,
    shade: 0.39,
    shadowColor: '#140d42',
    reflection: 0.37,
    reflectedColor: '#5fcfff',
    bounce: 0.17,
    bounceColor: '#ff743b',
    specular: 0.49,
    specularWidth: 0.27,
    specularHeight: 0.095,
    specularAngle: -0.49,
    rimWidth: 1.29,
    rimColor: '#ccf8ff',
    lowerRimColor: '#ae80e7',
    lowerRimOpacity: 0.46,
    outline: '#101638',
    outlineWidth: 0.93,
    ...options
  });
}

function readState(state) {
  return state?.animation ??
    state?.anim ??
    state ??
    {};
}

function stateValue(state, key, fallback = 0) {
  const anim = readState(state);
  return anim?.[key] ?? state?.[key] ?? fallback;
}

function expressionName(state) {
  const anim = readState(state);

  if (typeof anim === 'string') return anim;

  return anim?.state ??
    anim?.name ??
    state?.state ??
    'idle';
}

export function getBlinkAmount(time = 0, seed = 0) {
  const phase = (hash32(seed ^ 0x89317) & 65535) / 65535;

  const cycle = 4.73;
  const shifted = Math.max(0, time) + phase * 0.72;
  const index = Math.floor(shifted / cycle);

  const t = wrap(shifted, cycle);

  const random = (hash32(seed ^ (index * 104729) ^ 0x6a81) & 65535) /
    65535;

  const first = 1.62 + random * 1.45;

  function blink(offset, duration) {
    const u = (t - offset) / duration;

    if (u <= 0 || u >= 1) return 0;

    return u < 0.39
      ? smoothstep(0, 0.39, u)
      : 1 - smoothstep(0.43, 1, u);
  }

  const a = blink(first, 0.148);
  const b = random > 0.77
    ? blink(first + 0.246, 0.126)
    : 0;

  return Math.max(a, b);
}

export function getExpression(state = {}, time = 0) {
  const name = expressionName(state);

  const seed = state.seed ?? 0x1987;

  const cover = Boolean(
    stateValue(state, 'coverPose', false) ||
    name === 'cover' ||
    name === 'title'
  );

  const victory = Boolean(
    stateValue(state, 'victory', false) ||
    name === 'victory'
  );

  const crouching = saturate(
    stateValue(
      state,
      'crouchBlend',
      state.crouching || name === 'crouch' ? 1 : 0
    )
  );

  const recoil = saturate(
    stateValue(state, 'recoil', 0)
  );

  const aim = state.localAimAngle ??
    stateValue(state, 'aimAngle', 0);

  const hurt = saturate(Math.max(
    stateValue(state, 'hurtBlend', 0),
    stateValue(state, 'hurt', 0),
    name === 'hurt' ? 0.79 : 0
  ));

  const strain = saturate(
    stateValue(state, 'runBlend', 0) * 0.37 +
    crouching * 0.29 +
    stateValue(state, 'landing', 0) * 0.41 +
    recoil * 0.2
  );

  const blink = Math.max(
    getBlinkAmount(time, seed),
    hurt * 0.86
  );

  const worry = clamp(
    (cover ? 0.77 : 0.55) +
    crouching * 0.11 +
    recoil * 0.08 +
    hurt * 0.28 -
    (victory ? 0.31 : 0),
    0,
    1
  );

  const glance = Math.sin(time * 0.72 + 0.19) * 0.074 +
    Math.sin(time * 1.57 + 0.67) * 0.041;

  const breath = Math.sin(time * 2.08 + 0.48);

  return {
    name,
    cover,
    victory,
    blink,
    hurt,
    strain,
    worry,
    recoil,
    breath,
    gazeX: clamp(
      state.gazeX ??
      (cover || victory ? 0.26 : 0.54) + glance,
      -1,
      1
    ),
    gazeY: clamp(
      state.gazeY ??
      (cover || victory
        ? -0.035 + breath * 0.025
        : Math.sin(aim) * 0.66 + breath * 0.029),
      -0.85,
      0.72
    ),
    squint: saturate(
      recoil * 0.34 +
      strain * 0.17 +
      hurt * 0.61
    ),
    browLift: clamp(
      worry * 0.86 - hurt * 0.45 + breath * 0.043,
      -0.5,
      1
    ),
    mouthOpen: clamp(
      0.095 +
      strain * 0.41 +
      hurt * 0.63 +
      (breath + 1) * 0.023,
      0,
      1
    ),
    smile: victory ? 0.24 : -0.11 - worry * 0.08,
    time
  };
}

export function createFaceGeometry() {
  return {
    helmet: bezierPath(
      'M-21 7 C-25 -5 -22 -19 -13 -25 ' +
      'C-4 -31 9 -30 17 -23 ' +
      'C25 -16 26 -3 22 8 ' +
      'Q20 16 15 19 L-9 21 Q-18 18 -21 7 Z'
    ),

    inner: bezierPath(
      'M-13 -8 Q-6 -15 7 -14 Q17 -13 20 -6 ' +
      'L20 8 Q18 18 11 23 L-3 24 ' +
      'Q-13 19 -16 8 Z'
    ),

    neck: bezierPath(
      'M-10 12 L10 13 L12 26 Q8 32 -1 31 ' +
      'Q-12 30 -13 24 Z'
    ),

    neckSeal: bezierPath(
      'M-14 21 Q-5 28 11 23 L14 27 ' +
      'Q7 34 -5 32 Q-14 30 -16 25 Z'
    ),

    face: bezierPath(
      'M-9 -10 C-3 -15 9 -15 15 -10 ' +
      'Q19 -6 18.8 1 Q18.7 5 18 9 ' +
      'L16.9 14 C16.3 17.7 14.3 20.4 10.7 22.3 ' +
      'Q7.1 24.1 3.2 23.2 ' +
      'Q-2.5 21.9 -5.8 18.1 ' +
      'Q-9.1 14.1 -10.2 9.4 L-12 2 ' +
      'Q-13 -5 -9 -10 Z'
    ),

    ear: bezierPath(
      'M-9 2 Q-13 -1 -15 2 Q-17 6 -14 11 ' +
      'Q-12 14 -9 12 L-7 8 Z'
    ),

    sideburn: bezierPath(
      'M-11 -7 Q-8 -10 -5 -9 L-6 -3 ' +
      'Q-8 -1 -7 3 L-7.6 8 L-10.6 6 Z'
    ),

    browShadow: bezierPath(
      'M-11 -4 Q-4 -9 4 -7 Q13 -9 18 -4 ' +
      'L17.8 0.3 Q11 -1.8 6 -0.4 ' +
      'Q-1 -1.1 -10 2 Z'
    ),

    nose: bezierPath(
      'M6 -1.9 C7.3 0.7 7.1 3.9 8.8 5.7 ' +
      'Q11.8 7.2 11.4 8.9 Q10.6 10.4 7.2 10.3 ' +
      'L3.9 9.3 Q2.1 8.5 3.5 6.8 ' +
      'Q5.1 5.2 4.7 1.7 L4.9 -1.4 Z'
    ),

    noseWing: bezierPath(
      'M3.6 6.5 Q1.2 7.1 1.7 8.7 ' +
      'Q2.3 10 5.6 9.6 L7.1 8.4 Z'
    ),

    chin: bezierPath(
      'M-0.5 17 Q3.1 15.5 8 16.3 ' +
      'Q12.6 16.9 13.4 19.4 Q12.8 22.4 8.2 23 ' +
      'Q2.6 23.8 -0.5 20.8 Z'
    ),

    helmetBrow: bezierPath(
      'M-20 -4 Q-21 -14 -14 -21 ' +
      'Q-7 -27 3 -27 Q15 -27 21 -17 ' +
      'Q24 -12 23 -5 L19 -2 ' +
      'Q17 -7 11 -8.2 Q2 -10 -6 -8.1 ' +
      'Q-13 -6.8 -15 -1 Z'
    ),

    visorRim: bezierPath(
      'M-16.5 -6 Q-9.5 -12 2.3 -12 ' +
      'Q15.2 -12.1 21.6 -6.3 L22.2 -2.6 ' +
      'Q16.1 -7.7 6.5 -8.5 ' +
      'Q-5.7 -9.5 -14.4 -3.5 Z'
    ),

    centralRidge: bezierPath(
      'M-6 -27.6 Q-1 -29.4 4 -28.2 ' +
      'Q8 -23 8.3 -17 L8.7 -10.5 ' +
      'L3.5 -10.8 Q4 -21 -6 -27.6 Z'
    ),

    leftGuard: bezierPath(
      'M-19 -8 Q-13 -11 -9 -7 L-10.7 -0.4 ' +
      'Q-11.9 8 -8.7 13.9 L-6.5 17.9 ' +
      'L-10.2 20.2 Q-16 18 -20 10 ' +
      'Q-23 1 -19 -8 Z'
    ),

    rightGuard: bezierPath(
      'M18.2 -7 Q23.4 -7 23.4 -2 ' +
      'L21.4 11 Q20.2 16.1 16.1 18.5 ' +
      'L14.7 15.6 Q18.4 11 18.9 5 Z'
    ),

    cap: bezierPath(
      'M-23 -3 C-27 -0.4 -27 9 -23 13.3 ' +
      'Q-19 17.9 -13.4 14.5 ' +
      'Q-9.6 11.5 -10.5 3.7 ' +
      'Q-11.5 -3.8 -17.3 -5 Z'
    ),

    capRing: ellipsePath(-18.5, 5.6, 6.25, 8.5, -0.12),

    cheekLatch: bezierPath(
      'M-13.5 11.2 L-8 12.9 L-5.1 19.7 ' +
      'L-8.6 22.2 Q-13.6 20.8 -15.1 16.5 Z'
    ),

    rearTrim: bezierPath(
      'M-22 -6 Q-25 2 -21 11 Q-17 18 -11 20 ' +
      'L-12 22 Q-21 20 -24 12 Q-28 0 -24 -7 Z'
    )
  };
}

export class PortraitPainter {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;
    this.geometry = createFaceGeometry();

    this._prefix = PREFIX;
    this._revision = 0;
    this._quality = RENDER.defaultQuality ?? 3;
  }

  _layer(ctx, name, bounds, quality, draw) {
    const width = bounds[2];
    const height = bounds[3];

    const scale = Math.min(
      portraitScale(ctx),
      (RENDER.maxCacheDimension ?? 4096) / Math.max(width, height),
      Math.sqrt(1200000 / Math.max(1, width * height))
    );

    const key = [
      PREFIX,
      name,
      quality >= 2 ? 1 : 0,
      Math.round(scale * 100)
    ].join(':');

    const layer = this.cache.get(key, () => {
      const artwork = createLayer(width, height, scale);

      artwork.originX = -bounds[0];
      artwork.originY = -bounds[1];

      const p = artwork.context;

      p.save();
      p.translate(artwork.originX, artwork.originY);

      draw(p);

      p.restore();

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

  drawHead(ctx, head, expression = {}, light = {}) {
    if (!head) return;

    const quality = clamp(
      Math.round(light.quality ?? this._quality),
      0,
      3
    );

    const look = {
      ...getExpression({}, expression.time ?? 0),
      ...expression
    };

    const scale = head.scale ?? 1;

    ctx.save();

    ctx.translate(head.x ?? 0, head.y ?? 0);
    ctx.rotate(head.rotation ?? head.angle ?? 0);
    ctx.scale(scale, scale);

    this._layer(
      ctx,
      'rear',
      [-31, -35, 62, 73],
      quality,
      p => {
        this.drawHelmetBack(p, head, {});
        this.drawNeck(p, head, {});
      }
    );

    // Small movements inside the helmet make the eyes feel alive without
    // turning the rigid shell into a flexible cartoon head.
    ctx.save();

    ctx.translate(
      (head.turn ?? 0) * 0.58,
      (head.nod ?? 0) * 0.43
    );

    this._layer(
      ctx,
      'skin',
      [-20, -19, 45, 48],
      quality,
      p => {
        this.drawFace(p, head, {}, { quality });
      }
    );

    this.drawExpressionShadows(ctx, look);

    ctx.save();
    ctx.clip(this.geometry.face);

    this.drawEyes(ctx, look, light);
    this.drawFeatures(ctx, look, light);

    ctx.restore();

    const warmth = saturate(light.warmth ?? 0);

    if (warmth > 0.012) {
      ctx.save();

      ctx.clip(this.geometry.face);
      ctx.globalCompositeOperation = 'screen';

      wash(
        ctx,
        9 + (light.directionX ?? 0.5) * 10,
        14,
        16,
        19,
        light.color ?? '#ff8a36',
        warmth * 0.42,
        -0.19
      );

      ctx.restore();
    }

    ctx.restore();

    this._layer(
      ctx,
      'shell',
      [-32, -35, 64, 64],
      quality,
      p => {
        this.drawHelmetFront(p, head, { quality });
        this.drawEarCaps(p, head, { quality });
      }
    );

    this.drawHelmetHighlights(ctx, head, {
      ...light,
      time: look.time,
      quality
    });

    if ((light.flash ?? 0) > 0.005) {
      ctx.save();
      ctx.clip(this.geometry.helmet);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha *= saturate(light.flash) * 0.56;
      ctx.fillStyle = '#fff5d6';
      ctx.fillRect(-30, -32, 60, 60);
      ctx.restore();
    }

    ctx.restore();
  }

  drawHelmetBack(ctx, head = {}, light = {}) {
    const g = this.geometry;

    const rearPad = ellipsePath(-3.5, 0.5, 22.7, 24.5, -0.04);

    helmetPlate(ctx, rearPad, [-26.2, -24, 45.4, 49], HELMET_DARK, {
      specular: 0.24,
      shade: 0.51,
      reflection: 0.26,
      rimWidth: 1.32
    });

    helmetPlate(ctx, g.helmet, [-24, -29, 50, 51], HELMET, {
      lightX: 0.26,
      lightY: 0.19,
      radiusX: 0.84,
      radiusY: 0.93,
      specular: 0.59,
      specularWidth: 0.34,
      specularHeight: 0.1,
      specularAngle: -0.54,
      rimWidth: 1.69,
      outlineWidth: 1.15
    });

    paintPath(
      ctx,
      g.rearTrim,
      linear(ctx, -24, -7, -13, 21, [
        '#68c5f9',
        '#225498',
        '#0b1948',
        '#526fa2'
      ]),
      '#0d1638',
      0.73
    );

    const bedding = g.inner;

    paintPath(
      ctx,
      bedding,
      radial(ctx, 6, 5, 0, 3, 4, 22, [
        '#55313e',
        '#30213a',
        '#131431',
        '#070d23'
      ]),
      '#172a58',
      1.14
    );

    curve(
      ctx,
      'M-13 1 Q-13 -9 0 -11 Q15 -12 20 -5',
      '#7387a8',
      1.02
    );

    curve(
      ctx,
      'M-12 1 Q-12 -8 0 -10 Q15 -11 19 -4',
      '#27304e',
      0.84
    );

    const bottomCushion = bezierPath(
      'M-17 11 Q-12 20 6 21 Q14 20 19 12 ' +
      'L17 20 Q11 27 -2 26 Q-14 25 -18 18 Z'
    );

    paintPath(
      ctx,
      bottomCushion,
      linear(ctx, -15, 12, 18, 24, [
        '#0c1634',
        '#425779',
        '#293d63',
        '#0c112d'
      ]),
      '#0d132f',
      0.94
    );
  }

  drawNeck(ctx, head = {}, light = {}) {
    const g = this.geometry;

    const back = bezierPath(
      'M-13 12 Q-8 17 -2 17 L13 13 L14 26 ' +
      'Q0 33 -15 26 Z'
    );

    paintPath(
      ctx,
      back,
      linear(ctx, -14, 13, 14, 28, [
        '#171730',
        '#58303a',
        '#261c36'
      ]),
      '#161430',
      0.82
    );

    paintPath(
      ctx,
      g.neck,
      linear(ctx, -11, 15, 13, 26, [
        [0, '#743332'],
        [0.27, '#ba6244'],
        [0.52, '#df8d5f'],
        [0.78, '#ac5136'],
        [1, '#6c3031']
      ]),
      '#562737',
      0.73
    );

    ctx.save();
    ctx.clip(g.neck);

    wash(ctx, 3, 17, 16, 9, '#572234', 0.77);
    wash(ctx, 4, 27, 9, 5, '#f7ba76', 0.57, -0.09);

    curve(
      ctx,
      'M-7 17 Q-7 22 -2 27',
      '#913e32',
      0.87
    );

    curve(
      ctx,
      'M8 19 Q7 23 5 27',
      '#ffd39280',
      0.64
    );

    ctx.restore();

    helmetPlate(
      ctx,
      g.neckSeal,
      [-16, 21, 30, 12],
      HELMET_DARK,
      {
        specular: 0.23,
        rimWidth: 0.9,
        outlineWidth: 0.81,
        reflection: 0.23
      }
    );

    curve(
      ctx,
      'M-13 24 Q-3 30 12 25',
      '#83b9df',
      0.93
    );

    curve(
      ctx,
      'M-12 26.5 Q-2 32 11 27.3',
      '#0d1a3f',
      0.79
    );
  }

  drawFace(ctx, head = {}, expression = {}, light = {}) {
    const g = this.geometry;
    const quality = light.quality ?? 3;

    airbrush(ctx, g.ear, [-17, 0, 10, 14], EAR, {
      lightX: 0.43,
      lightY: 0.25,
      shade: 0.32,
      bounce: 0.24,
      reflection: 0.11,
      specular: 0.17
    });

    stroke(ctx, g.ear, '#692e35', 0.69);

    curve(
      ctx,
      'M-13.8 3.4 Q-12.6 1.3 -10.8 3.3 ' +
      'Q-9.8 5.5 -12.1 7.1 Q-13.1 8.7 -11.5 10.4',
      '#9d4b3e',
      0.78
    );

    curve(
      ctx,
      'M-14.1 4 Q-14.6 7.2 -12.5 10.6',
      '#f3b777',
      0.58
    );

    paintPath(
      ctx,
      g.face,
      linear(ctx, -11, -8, 18, 19, [
        [0, '#934436'],
        [0.18, '#cf7751'],
        [0.37, '#e7a06e'],
        [0.56, '#efb17c'],
        [0.79, '#c97552'],
        [1, '#7c3535']
      ]),
      '#572637',
      0.83
    );

    ctx.save();
    ctx.clip(g.face);

    wash(ctx, 2, -2, 16, 17, '#ffd29a', 0.81, -0.16);
    wash(ctx, -1.6, 7.3, 10.3, 9.1, '#ffbd84', 0.69, -0.21);
    wash(ctx, 13.3, 5.3, 6.5, 8.6, '#f6b97e', 0.62, 0.24);
    wash(ctx, 18.1, 9.2, 6.5, 16.1, '#8c3937', 0.69, 0.15);
    wash(ctx, -8.7, 14.1, 7.6, 12, '#7a3535', 0.57, -0.24);

    // The slightly slack lower cheeks distinguish the face from a
    // square-jawed, idealized action hero.
    wash(ctx, -2.9, 12.9, 6.9, 8.6, '#e99466', 0.61, -0.16);
    wash(ctx, 10.8, 14.4, 7.8, 6.2, '#f0a675', 0.53, 0.26);
    wash(ctx, 5.2, 19.6, 11.2, 6, '#eaa477', 0.77, -0.06);
    wash(ctx, 7.1, 22.7, 11.2, 3.8, '#884437', 0.39);

    const cheekPlane = bezierPath(
      'M-8 5 Q-5 10 -1 9 Q3.6 8.7 4.2 12 ' +
      'Q1 15.6 -2.8 14.7 Q-7.3 13 -8 5 Z'
    );

    paintPath(
      ctx,
      cheekPlane,
      linear(ctx, -8, 5, 1, 14, [
        '#aa564127',
        '#ffbf8048',
        '#b1695130'
      ])
    );

    wash(ctx, -1.4, 5.1, 6.4, 3.8, '#bf6256', 0.31, -0.1);
    wash(ctx, 13.8, 5.2, 4.9, 4.1, '#d66a55', 0.29, 0.08);

    const temple = bezierPath(
      'M-11 -7 Q-7 -10 -5 -7 L-5 -2 ' +
      'Q-7 3 -6 9 Q-9 8 -10 5 Z'
    );

    paintPath(
      ctx,
      temple,
      linear(ctx, -11, -6, -5, 8, [
        '#55313b92',
        '#703b3b46',
        '#ae624430'
      ])
    );

    const beard = bezierPath(
      'M-7 9 Q-3.6 12.1 -2.3 11.9 ' +
      'Q3.6 13.8 7.6 12.3 Q13 11.3 16.7 9.4 ' +
      'Q17.3 17.6 11.4 21.3 ' +
      'Q5 24.5 -1.4 20.9 Q-6.3 17.2 -7 9 Z'
    );

    paintPath(
      ctx,
      beard,
      linear(ctx, 0, 10, 0, 23, [
        [0, '#69465015'],
        [0.52, '#6b52602a'],
        [1, '#45384745']
      ])
    );

    const stubbleRng = createRng(0x8741aa);

    if (quality >= 2) {
      const count = 106;

      for (let i = 0; i < count; i++) {
        const x = stubbleRng.range(-6.5, 16.2);
        const y = stubbleRng.range(9, 23.1);

        const u = (x - 5.3) / 11.7;
        const v = (y - 15.7) / 8.1;

        if (u * u + v * v > 1.08) continue;
        if (y < 13.3 && Math.abs(x - 6) < 6.3) continue;
        if (y < 17 && Math.abs(x - 6) < 4.7) continue;

        const radius = stubbleRng.range(0.055, 0.157);

        paintPath(
          ctx,
          ellipsePath(x, y, radius, radius * 0.78),
          alphaColor('#553746', stubbleRng.range(0.13, 0.39))
        );
      }
    }

    // A long, gently broken line beneath the cheekbone, rather than an
    // opaque contour, gives the face its middle-aged planes.
    curve(
      ctx,
      'M-6 6.8 Q-4.1 10.2 -0.7 10.9',
      '#9d513d68',
      0.53
    );

    curve(
      ctx,
      'M-5.6 7.8 Q-3.7 10.4 -0.6 11.5',
      '#ffd29475',
      0.44
    );

    curve(
      ctx,
      'M13.6 8.2 Q16.1 9.4 16.2 12.8',
      '#a4574287',
      0.55
    );

    curve(
      ctx,
      'M13.6 8.9 Q15.4 10.1 15.5 12.7',
      '#ffd29b70',
      0.41
    );

    paintPath(
      ctx,
      g.browShadow,
      linear(ctx, 0, -8, 0, 1, [
        '#321e3aaf',
        '#55323b62',
        '#8c483a0c'
      ])
    );

    // Subtle forehead folds visible in the narrow opening below the rim.
    curve(
      ctx,
      'M-4.7 -5.9 Q2.7 -7.7 11.8 -5.8',
      '#8f453b70',
      0.5
    );

    curve(
      ctx,
      'M-4.4 -5.4 Q2.4 -7.1 11.5 -5.4',
      '#ffda9a79',
      0.43
    );

    curve(
      ctx,
      'M-2.3 -4.2 Q3.8 -5.7 9.5 -4.1',
      '#9d533d58',
      0.47
    );

    wash(ctx, 6.2, 18.8, 6.2, 3.7, '#ffc995', 0.53);
    wash(ctx, 7.6, 21.7, 5.3, 1.17, '#925044', 0.29);

    ctx.restore();

    paintPath(
      ctx,
      g.sideburn,
      linear(ctx, -10, -8, -6, 8, [
        '#392b39',
        '#573b3b',
        '#6b4c42',
        '#473039'
      ]),
      '#412739',
      0.47
    );

    for (let i = 0; i < 6; i++) {
      const x = -10.3 + i * 0.63;
      const y = -5.2 + (i % 3) * 0.59;

      curve(
        ctx,
        `M${x} ${y} Q${x + 0.4} ${y + 4.2} ${x - 0.19} ${y + 8.6}`,
        i % 3 === 0 ? '#b38e72' : HAIR_LIGHT,
        0.34
      );
    }

    const sheen = bezierPath(
      'M-6.1 4 Q-4.9 2.8 -2.1 3.5 Q-2.3 5.6 -5.2 5.7 Z'
    );

    paintPath(ctx, sheen, '#ffd79d44');

    curve(
      ctx,
      'M-3.2 19 Q2 23.8 7.5 23.2 Q12.3 23 15.2 18.4',
      '#633039ab',
      0.68
    );
  }

  drawEyes(ctx, expression = {}, light = {}) {
    const blink = saturate(expression.blink ?? 0);
    const squint = saturate(expression.squint ?? 0);

    const open = Math.max(
      0.019,
      (1 - blink) * (1 - squint * 0.49)
    );

    const gazeX = clamp(expression.gazeX ?? 0.36, -1, 1);
    const gazeY = clamp(expression.gazeY ?? 0, -1, 1);

    const worry = saturate(expression.worry ?? 0.63);
    const lift = expression.browLift ?? 0.54;

    const eyes = [
      {
        x: -1.53,
        y: 1.14,
        width: 6.96,
        height: 3.25,
        slant: -0.089,
        far: false
      },
      {
        x: 11.94,
        y: 0.89,
        width: 5.86,
        height: 2.93,
        slant: 0.102,
        far: true
      }
    ];

    for (const eye of eyes) {
      const w = eye.width;
      const half = w * 0.5;
      const h = eye.height;
      const upper = h * 0.59;
      const lower = h * 0.41;

      ctx.save();

      ctx.translate(eye.x, eye.y);
      ctx.rotate(eye.slant);

      wash(ctx, 0, -0.46, w * 0.9, h * 1.28, '#7d3737', 0.45);

      const lowerBag = new Path2D();

      lowerBag.moveTo(-half + 0.18, 1.05);

      lowerBag.bezierCurveTo(
        -half * 0.33,
        3.6,
        half * 0.47,
        3.63,
        half + 0.07,
        1.38
      );

      lowerBag.quadraticCurveTo(0.14, 5.41, -half + 0.18, 1.05);

      paintPath(
        ctx,
        lowerBag,
        linear(ctx, 0, 1.17, 0, 3.7, [
          '#9c564871',
          '#bf765667',
          '#ffd19717'
        ])
      );

      const bagLine = new Path2D();

      bagLine.moveTo(-half + 0.28, 1.46);

      bagLine.quadraticCurveTo(
        0.15,
        3.78 + worry * 0.27,
        half - 0.16,
        1.61
      );

      stroke(ctx, bagLine, '#954b438a', 0.5);

      ctx.save();
      ctx.translate(0, 0.48);
      stroke(ctx, bagLine, '#ffcf9691', 0.37);
      ctx.restore();

      const aperture = new Path2D();

      aperture.moveTo(-half, 0.15);

      aperture.bezierCurveTo(
        -half * 0.48,
        -upper * 1.16 * open,
        half * 0.48,
        -upper * 1.07 * open,
        half,
        0.01
      );

      aperture.bezierCurveTo(
        half * 0.51,
        lower * 1.19 * open,
        -half * 0.38,
        lower * 1.26 * open,
        -half,
        0.15
      );

      aperture.closePath();

      if (open > 0.065) {
        paintPath(
          ctx,
          aperture,
          linear(ctx, 0, -upper, 0, lower, [
            '#958d92',
            '#d2c8b3',
            '#f2e4cb',
            '#dfc4a5'
          ]),
          '#633339',
          0.37
        );

        ctx.save();
        ctx.clip(aperture);

        const ix = gazeX * (eye.far ? 0.72 : 0.96) +
          (eye.far ? 0.11 : 0.19);

        const iy = gazeY * 0.73 - 0.14;

        const radius = eye.far ? 1.38 : 1.53;

        const iris = ellipsePath(
          ix,
          iy,
          radius * 0.89,
          radius * 1.05
        );

        paintPath(
          ctx,
          iris,
          radial(
            ctx,
            ix - 0.17,
            iy - 0.21,
            0,
            ix,
            iy,
            radius * 1.08,
            [
              '#15192b',
              '#35332e',
              '#6b786c',
              '#495d60',
              '#18243d'
            ]
          ),
          '#26313b',
          0.31
        );

        const pupil = ellipsePath(ix, iy, radius * 0.51, radius * 0.67);

        paintPath(ctx, pupil, '#111523');

        const highlight = ellipsePath(ix - 0.39, iy - 0.62, 0.34, 0.27);

        paintPath(ctx, highlight, '#fff8e4');

        if ((light.quality ?? 3) >= 2) {
          paintPath(
            ctx,
            ellipsePath(ix + 0.37, iy + 0.39, 0.13, 0.1),
            '#d7eeeb'
          );
        }

        const topShade = new Path2D();

        topShade.moveTo(-half - 1, -upper * 1.7);
        topShade.lineTo(half + 1, -upper * 1.7);
        topShade.lineTo(half + 1, 0.4);

        topShade.quadraticCurveTo(
          0,
          -upper * 1.11 * open,
          -half - 1,
          0.36
        );

        topShade.closePath();

        paintPath(ctx, topShade, '#39283451');

        ctx.restore();
      }

      const upperLid = new Path2D();

      upperLid.moveTo(-half - 0.12, 0.1);

      upperLid.bezierCurveTo(
        -half * 0.46,
        -upper * 1.23 * open,
        half * 0.58,
        -upper * 1.14 * open,
        half + 0.14,
        0.06
      );

      stroke(ctx, upperLid, '#522a31', 0.72);

      const lowerLid = new Path2D();

      lowerLid.moveTo(-half + 0.1, 0.26);

      lowerLid.bezierCurveTo(
        -half * 0.4,
        lower * 1.23 * open,
        half * 0.5,
        lower * 1.19 * open,
        half - 0.12,
        0.19
      );

      stroke(ctx, lowerLid, '#91433e', 0.44);

      const crease = new Path2D();

      crease.moveTo(-half + 0.02, -0.74);

      crease.quadraticCurveTo(
        0.11,
        -upper * (1.62 + open * 0.34),
        half - 0.08,
        -0.75
      );

      stroke(ctx, crease, '#99503eaf', 0.51);

      ctx.save();
      ctx.translate(0, -0.41);
      stroke(ctx, crease, '#f8be8580', 0.36);
      ctx.restore();

      const eyebrow = new Path2D();

      const inner = eye.far ? -1 : 1;
      const outer = -inner;

      const outerX = outer * (half + 0.99);
      const innerX = inner * (half + 0.35);

      const by = -3.35 - lift * 0.32;

      const insideY = by - worry * 0.92 - lift * 0.46;
      const outsideY = by + 0.68;

      eyebrow.moveTo(outerX, outsideY);

      eyebrow.bezierCurveTo(
        outer * half * 0.64,
        by - 1.69,
        inner * half * 0.41,
        insideY - 0.94,
        innerX,
        insideY
      );

      eyebrow.quadraticCurveTo(
        innerX + inner * 0.46,
        insideY + 0.84,
        innerX - inner * 0.1,
        insideY + 1.53
      );

      eyebrow.bezierCurveTo(
        inner * half * 0.43,
        insideY + 1.11,
        outer * half * 0.53,
        by + 0.12,
        outerX,
        outsideY
      );

      eyebrow.closePath();

      paintPath(
        ctx,
        eyebrow,
        linear(ctx, 0, by - 1, 0, by + 1.5, [
          '#382335',
          '#513138',
          '#72483d'
        ]),
        '#492936',
        0.28
      );

      const hairs = 6;

      for (let i = 0; i < hairs; i++) {
        const u = (i + 0.5) / hairs;
        const x = lerp(outerX, innerX, u);

        const y = lerp(outsideY, insideY, u) -
          Math.sin(u * Math.PI) * 0.4;

        line(
          ctx,
          x,
          y + 0.39,
          x + inner * 0.69,
          y - 0.35,
          i === 1 || i === 4 ? '#ad8060' : '#875744',
          0.23
        );
      }

      const templeSide = eye.far ? 1 : -1;

      for (let i = 0; i < 2; i++) {
        const x = templeSide * (half + 0.16);

        const wrinkle = new Path2D();

        wrinkle.moveTo(x, 0.37 + i * 0.67);

        wrinkle.quadraticCurveTo(
          x + templeSide * 0.91,
          0.72 + i * 0.83,
          x + templeSide * 1.9,
          0.54 + i * 1.37
        );

        stroke(ctx, wrinkle, '#95503e93', 0.37);
      }

      ctx.restore();
    }

    const tension = saturate(0.3 + worry * 0.65);

    ctx.save();

    ctx.globalAlpha *= tension;

    curve(
      ctx,
      'M3.5 -4.5 Q4.4 -3.5 3.7 -1.7',
      '#8b4238',
      0.46
    );

    curve(
      ctx,
      'M4.2 -4.5 Q5.1 -3.4 4.4 -1.8',
      '#ffcf95',
      0.37
    );

    curve(
      ctx,
      'M6.4 -4.3 Q5.9 -3.1 6.3 -2.1',
      '#9d513d',
      0.46
    );

    ctx.restore();
  }

  drawFeatures(ctx, expression = {}, light = {}) {
    const g = this.geometry;

    const mouthOpen = saturate(expression.mouthOpen ?? 0.1);
    const smile = clamp(expression.smile ?? -0.17, -1, 1);
    const hurt = saturate(expression.hurt ?? 0);

    // A displaced violet-brown shadow establishes the nose's projection
    // before any of its edges are drawn.
    wash(ctx, 7.9, 7.9, 7.1, 4.3, '#7d3938', 0.39, 0.19);
    wash(ctx, 4.9, 4.1, 3.9, 7.1, '#c27855', 0.41, -0.06);

    paintPath(
      ctx,
      g.nose,
      linear(ctx, 3.7, 3.9, 11.3, 5.9, [
        [0, '#bd704a'],
        [0.24, '#e79865'],
        [0.47, '#f6b980'],
        [0.62, '#ffd49d'],
        [0.83, '#dc895a'],
        [1, '#aa523d']
      ])
    );

    paintPath(
      ctx,
      g.noseWing,
      radial(ctx, 3.6, 7.4, 0, 3.9, 8.2, 3.3, [
        '#efaa73',
        '#d68459',
        '#ad553e',
        '#914236'
      ])
    );

    curve(
      ctx,
      'M6.2 -0.7 Q6.5 2.9 8.6 5.4 ' +
      'Q11.7 7.2 11.4 8.5 Q11 9.8 9 10',
      '#99463b',
      0.55
    );

    curve(
      ctx,
      'M5.5 0.1 Q5.2 3.3 6.7 5.7',
      '#ffd49b',
      0.66
    );

    curve(
      ctx,
      'M3.9 6.6 Q1.6 7.3 2.1 8.7',
      '#a5503c',
      0.55
    );

    const nearNostril = bezierPath(
      'M2.8 8.8 Q3.9 8 5.2 8.6 Q5.8 9.4 4.8 9.8 ' +
      'Q3.5 9.9 2.8 8.8 Z'
    );

    paintPath(ctx, nearNostril, '#672f34');

    const farNostril = bezierPath(
      'M8.9 9.2 Q9.7 8.5 10.8 8.8 Q10.1 10.1 8.7 9.8 Z'
    );

    paintPath(ctx, farNostril, '#793438');

    curve(
      ctx,
      'M4.8 9.6 Q6.8 10.7 8.8 9.7',
      '#8e4237',
      0.57
    );

    wash(ctx, 7.5, 7.1, 2.5, 1.44, '#ffda9f', 0.56, 0.21);

    line(ctx, 7.5, 6.9, 8.5, 7.4, '#ffe1ab', 0.4);

    // The smile lines are intentionally uneven. The closer one catches
    // warm light on its inside edge and turns into the lower cheek.
    curve(
      ctx,
      'M2.9 9.3 Q-0.6 10.8 -1.4 14.7 Q-1.7 16.1 -0.9 17.1',
      '#9a493c',
      0.61
    );

    curve(
      ctx,
      'M2.3 9.9 Q-0.1 11.4 -0.7 14.7',
      '#ffd196',
      0.48
    );

    curve(
      ctx,
      'M10.6 9.3 Q13.8 10.6 14.2 14.5',
      '#9a4a3b',
      0.57
    );

    curve(
      ctx,
      'M11 9.2 Q14.6 10.7 14.7 13.7',
      '#efac7b',
      0.48
    );

    curve(ctx, 'M5.4 10.4 L5.1 12.7', '#a95544', 0.46);
    curve(ctx, 'M7.7 10.4 L8.2 12.7', '#a95140', 0.46);
    curve(ctx, 'M6.6 10.9 L6.5 12.8', '#ffd299', 0.47);

    ctx.save();

    const mouthY = 14.2 + hurt * 0.28;
    const corner = -smile * 1.56;

    ctx.translate(6.1, mouthY);
    ctx.rotate(-0.041 + hurt * 0.068);

    const width = 5.66 - hurt * 0.55;
    const opening = 0.22 + mouthOpen * 1.75;

    wash(ctx, 0.1, 0.37, 7.6, 2.6, '#8d403c', 0.28);

    const upperLip = new Path2D();

    upperLip.moveTo(-width, corner + 0.23);

    upperLip.quadraticCurveTo(
      -3.2,
      -0.41,
      -1.4,
      -0.86
    );

    upperLip.quadraticCurveTo(
      -0.5,
      -0.51,
      0.1,
      -0.66
    );

    upperLip.quadraticCurveTo(
      0.8,
      -1.01,
      2.1,
      -0.74
    );

    upperLip.quadraticCurveTo(
      4.1,
      -0.38,
      width,
      corner
    );

    upperLip.quadraticCurveTo(
      0.3,
      0.54,
      -width,
      corner + 0.23
    );

    upperLip.closePath();

    paintPath(
      ctx,
      upperLip,
      linear(ctx, 0, -0.9, 0, 0.5, [
        '#b76454',
        '#a14e47',
        '#793439'
      ])
    );

    const mouth = new Path2D();

    mouth.moveTo(-width, corner + 0.17);

    mouth.bezierCurveTo(
      -2.6,
      -0.08,
      2.1,
      -0.15,
      width,
      corner
    );

    mouth.bezierCurveTo(
      2.4,
      opening,
      -3,
      opening + 0.24,
      -width,
      corner + 0.17
    );

    mouth.closePath();

    paintPath(
      ctx,
      mouth,
      linear(ctx, 0, -0.1, 0, opening, [
        '#4d2631',
        '#622a33',
        '#9b4b44'
      ]),
      '#562732',
      0.41
    );

    if (mouthOpen > 0.47) {
      ctx.save();
      ctx.clip(mouth);

      const teeth = roundedPath(-3.7, -0.11, 7.7, 0.73, 0.23);

      paintPath(ctx, teeth, '#e0baa0');

      ctx.restore();
    }

    const lowerLip = new Path2D();

    lowerLip.moveTo(-width + 0.45, corner + 0.6);

    lowerLip.quadraticCurveTo(
      -0.31,
      opening + 0.7,
      width - 0.38,
      corner + 0.43
    );

    lowerLip.quadraticCurveTo(
      0.5,
      opening + 2.54,
      -width + 0.45,
      corner + 0.6
    );

    lowerLip.closePath();

    paintPath(
      ctx,
      lowerLip,
      linear(ctx, 0, 0.5, 0, 2.1 + opening, [
        '#b36050',
        '#df9474',
        '#a95649'
      ])
    );

    const lipGlint = new Path2D();

    lipGlint.moveTo(-2.4, opening + 0.36);

    lipGlint.quadraticCurveTo(
      0.4,
      opening + 0.98,
      2.9,
      opening + 0.42
    );

    stroke(ctx, lipGlint, '#ffd19caa', 0.4);

    for (const side of [-1, 1]) {
      const x = side * width;

      const crease = new Path2D();

      crease.moveTo(x - side * 0.05, corner + 0.18);

      crease.quadraticCurveTo(
        x + side * 0.74,
        corner + 0.41,
        x + side * 0.76,
        corner + 1.45
      );

      stroke(ctx, crease, '#884139', 0.48);
    }

    ctx.restore();

    wash(
      ctx,
      6.3,
      17.4 + mouthOpen * 0.91,
      5.5,
      1.4,
      '#753634',
      0.34
    );

    wash(ctx, 6.2, 19.7, 4.3, 2.7, '#ffd6a0', 0.47);

    curve(
      ctx,
      'M3.1 18.3 Q6.7 17.4 10.2 18.1',
      '#8c493d79',
      0.47
    );

    curve(
      ctx,
      'M4.6 20.7 Q6.6 21.1 8.4 20.8',
      '#ffdcaa91',
      0.43
    );
  }

  drawHelmetFront(ctx, head = {}, light = {}) {
    const g = this.geometry;

    helmetPlate(
      ctx,
      g.helmetBrow,
      [-21, -28, 45, 28],
      HELMET,
      {
        lightX: 0.23,
        lightY: 0.25,
        radiusX: 0.89,
        radiusY: 1.17,
        specular: 0.59,
        specularWidth: 0.32,
        specularHeight: 0.081,
        specularAngle: -0.45,
        shade: 0.31,
        rimWidth: 1.59,
        outlineWidth: 0.96,
        texture: (light.quality ?? 3) >= 2 ? 0.026 : 0
      }
    );

    ctx.save();
    ctx.clip(g.helmetBrow);

    wash(ctx, -9.4, -19.8, 13.5, 9.5, '#4db5ff', 0.44, -0.48);
    wash(ctx, 18.5, -12.3, 8.4, 14.8, '#2d8dee', 0.39, 0.17);
    wash(ctx, 2, -9.7, 18, 5, '#0c2667', 0.4);

    const reflection = bezierPath(
      'M-18 -12 C-15 -21 -9 -25 0 -26 ' +
      'C-8 -23 -12 -17 -13 -11 Z'
    );

    paintPath(
      ctx,
      reflection,
      linear(ctx, -16, -24, -11, -11, [
        '#b7eaff79',
        '#9cdcff46',
        '#70bcfa00'
      ])
    );

    ctx.restore();

    curve(
      ctx,
      'M-20 -8 Q-18 -18 -11 -23 Q-6 -27 1 -27.3',
      '#a4e8ff',
      0.94
    );

    curve(
      ctx,
      'M-19 -8 Q-16 -19 -10 -22',
      '#e2fbff',
      0.56
    );

    const channel = bezierPath(
      'M-9.5 -25.5 Q0.7 -20.3 0.3 -11.1'
    );

    stroke(ctx, channel, '#143779', 1.49);

    ctx.save();
    ctx.translate(-0.77, 0.21);
    stroke(ctx, channel, '#77c4f9', 0.68);
    ctx.restore();

    const farChannel = bezierPath(
      'M6 -27 Q13.6 -21.2 13.8 -10.3'
    );

    stroke(ctx, farChannel, '#18376d', 1.36);

    ctx.save();
    ctx.translate(-0.64, 0.14);
    stroke(ctx, farChannel, '#65b6f3', 0.61);
    ctx.restore();

    paintPath(
      ctx,
      g.centralRidge,
      linear(ctx, -6, -28, 8.7, -11, [
        [0, '#72bff4'],
        [0.26, '#d5f5ff'],
        [0.51, '#75bce7'],
        [0.76, '#367ac3'],
        [1, '#2457a0']
      ]),
      '#143977',
      0.75
    );

    curve(
      ctx,
      'M-3.9 -27.4 Q5.2 -22.3 5.4 -11.2',
      '#f0ffff',
      0.77
    );

    curve(
      ctx,
      'M0.8 -27.9 Q7 -22.1 7.4 -11.4',
      '#4b90ce',
      0.64
    );

    const crownLatch = roundedPath(2.3, -18.1, 5.3, 4.6, 1.04);

    metal(ctx, crownLatch, [2.3, -18.1, 5.3, 4.6], 'brass');

    const latchInset = roundedPath(3.16, -17.31, 3.55, 2.92, 0.6);

    paintPath(
      ctx,
      latchInset,
      linear(ctx, 3.16, -17.3, 6.7, -14.4, [
        '#234e89',
        '#17356e',
        '#112047'
      ]),
      '#ffdb76',
      0.34
    );

    line(ctx, 4.2, -16.8, 5.7, -15.1, '#9fe6ff', 0.59);

    const underRim = bezierPath(
      'M-15.8 -6.2 Q-6 -12.1 6.1 -10.2 ' +
      'Q17 -9.3 21.1 -5.7 L20.4 -1.7 ' +
      'Q14.7 -5.9 6.2 -6.7 Q-5.1 -7.3 -13.9 -2.5 Z'
    );

    paintPath(
      ctx,
      underRim,
      linear(ctx, 0, -10, 0, -1.7, [
        '#1c2040',
        '#25223a',
        '#483044',
        '#492832'
      ]),
      '#171630',
      0.81
    );

    paintPath(
      ctx,
      g.visorRim,
      linear(ctx, -16, -8, 22, -7, [
        [0, '#273e77'],
        [0.15, '#7ab2df'],
        [0.33, '#e5f9f9'],
        [0.52, '#90c7e8'],
        [0.78, '#4d86c6'],
        [1, '#183564']
      ]),
      '#10204b',
      0.81
    );

    curve(
      ctx,
      'M-15 -6.5 Q-7 -11.4 3.1 -11.2 ' +
      'Q14.9 -11.3 20.7 -5.7',
      '#edfaff',
      0.77
    );

    curve(
      ctx,
      'M-14 -4.5 Q-4.9 -9.6 5.8 -9.2 ' +
      'Q16.2 -8.5 21.3 -4',
      '#28518e',
      0.96
    );

    curve(
      ctx,
      'M-12.7 -4.5 Q-2.5 -9.1 6.2 -8.4 ' +
      'Q15.9 -7.6 19.6 -4.4',
      '#f4ce62',
      0.57
    );

    helmetPlate(
      ctx,
      g.rightGuard,
      [14.7, -7, 9, 26],
      HELMET_DARK,
      {
        lightX: 0.39,
        specular: 0.34,
        reflection: 0.47,
        rimWidth: 0.96,
        outlineWidth: 0.81
      }
    );

    curve(
      ctx,
      'M20 -4 Q21 5 18.7 12 Q18 14 16.3 16',
      '#75c7f7',
      0.72
    );

    helmetPlate(
      ctx,
      g.leftGuard,
      [-23, -11, 17, 32],
      HELMET,
      {
        lightX: 0.25,
        lightY: 0.25,
        specular: 0.42,
        specularAngle: -0.17,
        rimWidth: 1.09,
        outlineWidth: 0.86
      }
    );

    curve(
      ctx,
      'M-11.1 -5.6 Q-13.6 2.7 -10.7 10 Q-9.4 14.7 -6.9 17.3',
      '#152d62',
      1.65
    );

    curve(
      ctx,
      'M-11.8 -5.4 Q-14.2 2.6 -11.4 10 Q-10 15 -7.6 17.7',
      '#a2ddf6',
      0.67
    );
  }

  drawEarCaps(ctx, head = {}, light = {}) {
    const g = this.geometry;

    const capShadow = ellipsePath(-18.7, 6.2, 8.7, 11.4, -0.14);

    paintPath(ctx, capShadow, '#0a1136', '#223866', 0.67);

    helmetPlate(
      ctx,
      g.cap,
      [-27, -5, 17, 23],
      HELMET,
      {
        lightX: 0.27,
        lightY: 0.22,
        specular: 0.48,
        specularAngle: -0.23,
        rimWidth: 1.14,
        outlineWidth: 0.93
      }
    );

    const ring = g.capRing;

    paintPath(
      ctx,
      ring,
      linear(ctx, -24.7, -1.2, -12.3, 13.1, [
        '#6a402b',
        '#ffc544',
        '#fff1a2',
        '#cf811c',
        '#74412e'
      ]),
      '#13204b',
      0.76
    );

    rim(ctx, ring, '#fff4b6', 0.85, { x: 0.49, y: 0.59 });

    const inner = ellipsePath(-18.5, 5.6, 4.83, 6.8, -0.12);

    helmetPlate(
      ctx,
      inner,
      [-23.3, -1.2, 9.7, 13.6],
      HELMET_DARK,
      {
        specular: 0.34,
        rimWidth: 0.68,
        outlineWidth: 0.61
      }
    );

    const center = ellipsePath(-18.6, 5.6, 2.37, 3.34, -0.12);

    metal(ctx, center, [-21, 2.3, 4.8, 6.6], 'chrome');

    const screw = ellipsePath(-18.6, 5.6, 1.18, 1.59, -0.12);

    paintPath(ctx, screw, '#293b62', '#e1e8de', 0.41);

    line(ctx, -19.3, 6.2, -17.9, 5, '#9cc7df', 0.42);

    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + 0.21;

      const x = -18.5 + Math.cos(a) * 5.19;
      const y = 5.6 + Math.sin(a) * 7.23;

      paintPath(
        ctx,
        ellipsePath(x, y, 0.5, 0.65, -0.12),
        '#785031',
        '#ffec9d',
        0.23
      );
    }

    const extension = bezierPath(
      'M-23.1 11 Q-23 15 -18.4 17.6 L-12.6 18.7'
    );

    stroke(ctx, extension, '#151833', 2.19);
    stroke(ctx, extension, '#6383a4', 1.19);

    const latch = g.cheekLatch;

    metal(ctx, latch, [-15.1, 11.2, 10, 11], 'brass');

    const latchPanel = roundedPath(-12.8, 14.3, 4.5, 4.4, 0.92);

    paintPath(
      ctx,
      latchPanel,
      linear(ctx, -12.8, 14.3, -8.3, 18.7, [
        '#3d6696',
        '#122756'
      ]),
      '#ffe08b',
      0.41
    );

    line(ctx, -11.6, 15.2, -9.4, 17.6, '#bcf2ff', 0.52);

    if ((light.quality ?? 3) >= 2) {
      curve(
        ctx,
        'M-24.1 1.5 Q-22.4 -2 -19.7 -2.3',
        '#e5faff',
        0.53
      );

      curve(
        ctx,
        'M-21.5 12.5 Q-18.4 15.4 -14.9 11.7',
        '#73b7e9',
        0.58
      );
    }

    const farLatch = roundedPath(17.4, 11.4, 3.7, 5.1, 0.9);

    metal(ctx, farLatch, [17.4, 11.4, 3.7, 5.1], 'brass');
  }

  drawHelmetHighlights(ctx, head = {}, light = {}) {
    const g = this.geometry;
    const time = light.time ?? 0;
    const quality = light.quality ?? 3;

    const drift = Math.sin(time * 0.81 + 0.72) * 0.54;

    const warmth = saturate(light.warmth ?? light.heat ?? 0);
    const intensity = clamp(light.intensity ?? 1, 0.2, 1.6);

    ctx.save();
    ctx.clip(g.helmetBrow);

    ctx.globalCompositeOperation = 'screen';

    wash(
      ctx,
      -8.6 + drift,
      -21.5 + drift * 0.38,
      8.3,
      2.21,
      '#c3f1ff',
      0.28 * intensity,
      -0.53
    );

    wash(
      ctx,
      -10.7 + drift,
      -20.6,
      3.8,
      0.8,
      '#e7ffff',
      0.46 * intensity,
      -0.57
    );

    if (quality >= 2) {
      wash(
        ctx,
        15.1,
        -17.4,
        1.04,
        6.2,
        '#88ceff',
        0.24,
        -0.38
      );
    }

    if (warmth > 0.015) {
      wash(
        ctx,
        (light.directionX ?? 0.6) * 21,
        -6,
        16,
        19,
        light.color ?? '#ff973f',
        warmth * 0.48
      );
    }

    ctx.restore();

    if (warmth > 0.015) {
      ctx.save();

      ctx.globalAlpha *= warmth * 0.76;

      const direction = light.directionX ?? 0.6;

      rim(ctx, g.helmet, '#ffb962', 1.16, {
        x: -direction * 0.94,
        y: -0.71
      });

      rim(ctx, g.cap, '#ffc16c', 0.79, {
        x: -direction * 0.62,
        y: -0.51
      });

      ctx.restore();
    }

    if (quality >= 1) {
      const pulse = 0.63 + Math.sin(time * 2.5) * 0.09;

      glow(
        ctx,
        5,
        -15.9,
        2.4,
        '#6edfff',
        pulse * 0.17
      );
    }
  }

  drawExpressionShadows(ctx, expression = {}) {
    const g = this.geometry;

    const worry = saturate(expression.worry ?? 0.63);
    const strain = saturate(expression.strain ?? 0);
    const hurt = saturate(expression.hurt ?? 0);

    ctx.save();
    ctx.clip(g.face);

    wash(ctx, 4, -6, 19, 6.7, '#231933', 0.36 + worry * 0.08);

    wash(ctx, -1.6, 2.8, 5.7, 3.1, '#89433d', 0.11 + strain * 0.09);
    wash(ctx, 11.8, 2.7, 4.9, 2.9, '#91483f', 0.13 + strain * 0.07);

    if (hurt > 0.02) {
      wash(ctx, -1.3, 6.4, 9.7, 8.7, '#e7554b', hurt * 0.31);
      wash(ctx, 12.5, 5.6, 6.1, 7.6, '#ef6853', hurt * 0.23);
    }

    if (strain > 0.24) {
      const strength = smoothstep(0.24, 0.91, strain);

      const sweat = ellipsePath(-5.7, -0.86, 0.43, 0.92, -0.16);

      paintPath(
        ctx,
        sweat,
        radial(ctx, -5.83, -1.1, 0, -5.7, -0.86, 0.92, [
          alphaColor('#fffce8', strength * 0.81),
          alphaColor('#d6d5be', strength * 0.29),
          alphaColor('#845542', strength * 0.26)
        ])
      );
    }

    ctx.restore();
  }

  invalidate() {
    this.cache.invalidate(this._prefix);
    this._revision++;

    return this;
  }
}