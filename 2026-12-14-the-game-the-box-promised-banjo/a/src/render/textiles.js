import * as THREE from 'three';
import { TAU, clamp, createRandom, hash32, lerp } from '../core/math.js';

const DEFAULT_SIZE = 512;

function canvasFor(width, height) {
  let canvas;

  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
  } else if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(width, height);
  } else {
    throw new Error('Canvas texture generation requires a canvas implementation.');
  }

  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function contextFor(canvas) {
  const ctx = canvas.getContext('2d', {
    alpha: true,
    willReadFrequently: true
  });

  if (!ctx) throw new Error('Could not create a 2D texture context.');
  return ctx;
}

function fill(ctx, size, color) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
}

function path(ctx, points, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);

  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i][0], points[i][1]);
  }

  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

// Repeat features only where they cross a tile boundary. This avoids a
// visible seam without drawing nine copies of every fiber in the material.
function wrapped(ctx, size, x, y, radius, draw) {
  const minX = x < radius ? 0 : 0;
  const maxX = x < radius ? 1 : 0;
  const left = x > size - radius ? -1 : minX;
  const bottom = y > size - radius ? -1 : 0;
  const top = y < radius ? 1 : 0;

  for (let oy = bottom; oy <= top; oy++) {
    for (let ox = left; ox <= maxX; ox++) {
      draw(x + ox * size, y + oy * size);
    }
  }
}

function mottle(ctx, size, rng, count, colors, minRadius, maxRadius) {
  ctx.save();

  for (let i = 0; i < count; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const radius = rng.range(minRadius, maxRadius) * size;
    const color = rng.pick(colors);

    wrapped(ctx, size, x, y, radius, (px, py) => {
      const gradient = ctx.createRadialGradient(px, py, 0, px, py, radius);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.fillStyle = gradient;
      ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
    });
  }

  ctx.restore();
}

function grain(ctx, size, rng, strength, chroma = 0.13) {
  const image = ctx.getImageData(0, 0, size, size);
  const data = image.data;
  let state = rng.int(1, 0x7fffffff);

  function random() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  }

  for (let i = 0; i < data.length; i += 4) {
    const n = (random() + random() + random() - 1.5) * strength;
    const c = (random() - 0.5) * strength * chroma;

    data[i] += n + c;
    data[i + 1] += n;
    data[i + 2] += n - c;
  }

  ctx.putImageData(image, 0, 0);
}

function fibers(ctx, size, rng, count, options = {}) {
  const scale = size / 512;
  const length = options.length ?? [2, 8];
  const width = options.width ?? [0.3, 0.85];
  const angle = options.angle ?? Math.PI / 2;
  const spread = options.spread ?? 0.28;
  const colors = options.colors ?? [
    'rgba(255,246,224,0.16)',
    'rgba(26,18,12,0.12)'
  ];

  ctx.save();
  ctx.lineCap = 'round';

  for (let i = 0; i < count; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const a = angle + rng.signed() * spread;
    const l = rng.range(length[0], length[1]) * scale;
    const dx = Math.cos(a) * l;
    const dy = Math.sin(a) * l;
    const bend = rng.signed() * l * (options.bend ?? 0.13);

    ctx.strokeStyle = rng.pick(colors);
    ctx.lineWidth = Math.max(0.35, rng.range(width[0], width[1]) * scale);

    wrapped(ctx, size, x, y, l * 1.5, (px, py) => {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(
        px + dx * 0.5 - Math.sin(a) * bend,
        py + dy * 0.5 + Math.cos(a) * bend,
        px + dx,
        py + dy
      );
      ctx.stroke();
    });
  }

  ctx.restore();
}

function weave(ctx, size, rng, threads, options = {}) {
  const pitch = size / threads;
  const dark = options.dark ?? 'rgba(17,14,16,0.12)';
  const light = options.light ?? 'rgba(255,241,213,0.16)';

  ctx.save();

  for (let direction = 0; direction < 2; direction++) {
    ctx.save();

    if (direction) {
      ctx.translate(size, 0);
      ctx.rotate(Math.PI / 2);
    }

    for (let i = 0; i < threads; i++) {
      const x = i * pitch;
      const jitter = rng.signed() * pitch * 0.055;

      ctx.fillStyle = dark;
      ctx.fillRect(x, 0, pitch * 0.25, size);

      ctx.fillStyle = light;
      ctx.fillRect(x + pitch * 0.36 + jitter, 0, pitch * 0.23, size);
    }

    ctx.restore();
  }

  ctx.restore();
}

function abrasion(ctx, size, rng, count, color) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;

  for (let i = 0; i < count; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const l = rng.range(0.005, 0.075) * size;
    const a = rng.range(-0.24, 0.24);
    const dx = Math.cos(a) * l;
    const dy = Math.sin(a) * l;

    ctx.lineWidth = rng.range(0.3, 1.45) * size / 512;

    wrapped(ctx, size, x, y, l, (px, py) => {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + dx, py + dy);
      ctx.stroke();
    });
  }

  ctx.restore();
}

export function paintDenim(ctx, size, rng) {
  fill(ctx, size, '#37658c');

  mottle(ctx, size, rng, 42, [
    'rgba(147,192,211,0.27)',
    'rgba(29,59,98,0.32)',
    'rgba(123,167,192,0.21)'
  ], 0.025, 0.19);

  const threads = 144;
  const pitch = size / threads;

  ctx.save();

  // The diagonal warp passes over two pale weft threads and under one.
  for (let i = -threads; i < threads * 2; i++) {
    const x = i * pitch;
    const strength = rng.range(0.12, 0.28);

    path(ctx, [
      [x, size],
      [x + size, 0]
    ], `rgba(16,39,72,${strength})`, pitch * 0.66);

    path(ctx, [
      [x + pitch * 0.51, size],
      [x + size + pitch * 0.51, 0]
    ], 'rgba(172,201,215,0.22)', pitch * 0.27);
  }

  for (let y = 0; y < threads; y++) {
    ctx.fillStyle = 'rgba(202,219,217,0.23)';

    for (let x = y % 3; x < threads; x += 3) {
      ctx.fillRect(
        x * pitch,
        y * pitch,
        pitch * 0.74,
        pitch * 0.36
      );
    }
  }

  ctx.restore();

  fibers(ctx, size, rng, 1450, {
    angle: -Math.PI / 4,
    spread: 0.19,
    length: [1.5, 6.8],
    colors: [
      'rgba(228,229,211,0.31)',
      'rgba(160,183,195,0.25)',
      'rgba(8,32,58,0.22)'
    ]
  });

  abrasion(ctx, size, rng, 62, 'rgba(218,222,208,0.23)');
  grain(ctx, size, rng, 12);
}

export function paintFlannel(ctx, size, rng) {
  fill(ctx, size, '#ca4130');

  const period = size / 4;

  function stripes() {
    for (let i = 0; i < 4; i++) {
      const x = i * period;

      ctx.fillStyle = 'rgba(49,20,33,0.56)';
      ctx.fillRect(x, 0, period * 0.44, size);

      ctx.fillStyle = 'rgba(36,23,35,0.42)';
      ctx.fillRect(x + period * 0.06, 0, period * 0.24, size);

      ctx.fillStyle = 'rgba(251,115,72,0.22)';
      ctx.fillRect(x + period * 0.49, 0, period * 0.39, size);

      ctx.fillStyle = 'rgba(248,209,153,0.76)';
      ctx.fillRect(x + period * 0.685, 0, period * 0.026, size);

      ctx.fillStyle = 'rgba(255,225,182,0.51)';
      ctx.fillRect(x + period * 0.738, 0, period * 0.011, size);

      ctx.fillStyle = 'rgba(30,26,36,0.78)';
      ctx.fillRect(x + period * 0.922, 0, period * 0.025, size);

      ctx.fillStyle = 'rgba(233,169,126,0.28)';
      ctx.fillRect(x + period * 0.172, 0, period * 0.018, size);
    }
  }

  ctx.save();
  stripes();
  ctx.translate(size, 0);
  ctx.rotate(Math.PI / 2);
  stripes();
  ctx.restore();

  mottle(ctx, size, rng, 22, [
    'rgba(255,181,115,0.09)',
    'rgba(78,28,28,0.09)'
  ], 0.04, 0.14);

  weave(ctx, size, rng, 160, {
    dark: 'rgba(44,18,23,0.16)',
    light: 'rgba(249,207,177,0.13)'
  });

  fibers(ctx, size, rng, 1700, {
    angle: Math.PI / 4,
    spread: 1.5,
    length: [1, 4.4],
    colors: [
      'rgba(250,221,186,0.19)',
      'rgba(40,14,20,0.18)'
    ]
  });

  grain(ctx, size, rng, 10);
}

function quiltPatch(ctx, x, y, side, base, accent, pattern, rng) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.rect(0, 0, side, side);
  ctx.clip();

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, side, side);
  ctx.fillStyle = accent;
  ctx.strokeStyle = accent;

  const p = side / 6;

  if (pattern === 0) {
    ctx.globalAlpha = 0.65;

    for (let i = -6; i < 12; i++) {
      path(ctx, [
        [i * p, 0],
        [(i + 6) * p, side]
      ], accent, p * 0.29);
    }
  } else if (pattern === 1) {
    ctx.globalAlpha = 0.55;

    for (let j = 0; j < 5; j++) {
      for (let i = 0; i < 5; i++) {
        const px = (i + 0.5) * side / 5;
        const py = (j + 0.5) * side / 5;
        ctx.beginPath();
        ctx.arc(px, py, side * 0.03, 0, TAU);
        ctx.fill();
      }
    }
  } else if (pattern === 2) {
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    ctx.moveTo(side * 0.5, 0);
    ctx.lineTo(side, side * 0.5);
    ctx.lineTo(side * 0.5, side);
    ctx.lineTo(0, side * 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = base;
    ctx.translate(side * 0.5, side * 0.5);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-side * 0.18, -side * 0.18, side * 0.36, side * 0.36);
  } else if (pattern === 3) {
    ctx.globalAlpha = 0.47;

    for (let i = 0; i < 6; i++) {
      ctx.fillRect(i * p, 0, p * 0.21, side);
      ctx.fillRect(0, i * p, side, p * 0.21);
    }
  } else if (pattern === 4) {
    ctx.globalAlpha = 0.73;
    ctx.translate(side / 2, side / 2);
    ctx.rotate(rng.pick([0, Math.PI / 4]));

    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      const r = (i % 2 ? 0.18 : 0.47) * side;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (!i) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.globalAlpha = 0.67;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(side, 0);
    ctx.lineTo(0, side);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = 0.4;
    path(ctx, [[0, side], [side, 0]], '#fff2ce', side * 0.035);
  }

  ctx.restore();

  ctx.save();
  ctx.translate(x, y);

  const shade = ctx.createRadialGradient(
    side * 0.43, side * 0.4, 0,
    side * 0.5, side * 0.5, side * 0.73
  );

  shade.addColorStop(0, 'rgba(255,238,188,0.16)');
  shade.addColorStop(0.64, 'rgba(255,225,180,0)');
  shade.addColorStop(1, 'rgba(36,20,26,0.34)');

  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, side, side);

  ctx.strokeStyle = 'rgba(29,20,25,0.43)';
  ctx.lineWidth = side * 0.026;
  ctx.strokeRect(0, 0, side, side);

  ctx.lineWidth = Math.max(0.8, side * 0.011);
  ctx.strokeStyle = 'rgba(255,234,195,0.82)';
  ctx.setLineDash([side * 0.052, side * 0.035]);
  ctx.strokeRect(side * 0.052, side * 0.052, side * 0.896, side * 0.896);

  ctx.restore();
}

export function paintQuilt(ctx, size, rng) {
  const palette = [
    '#a43d31', '#d7994c', '#284c65', '#e0c89a',
    '#6c3537', '#51817c', '#b65d40', '#d7d0ad',
    '#3f617f', '#8e3437', '#dec38a', '#536447'
  ];

  const count = 6;
  const side = size / count;

  fill(ctx, size, '#b68258');

  let previous = -1;

  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      let index = rng.int(palette.length);
      if (index === previous) index = (index + 3) % palette.length;

      const contrast = rng.pick(['#f4d7a3', '#723637', '#294b62', '#e2b978']);

      quiltPatch(
        ctx,
        x * side,
        y * side,
        side + 0.25,
        palette[index],
        contrast,
        rng.int(0, 5),
        rng
      );

      previous = index;
    }
  }

  weave(ctx, size, rng, 192, {
    dark: 'rgba(37,24,22,0.09)',
    light: 'rgba(247,231,198,0.11)'
  });

  grain(ctx, size, rng, 11);
}

export function paintFelt(ctx, size, rng) {
  fill(ctx, size, '#916248');

  mottle(ctx, size, rng, 110, [
    'rgba(66,37,29,0.24)',
    'rgba(192,148,112,0.22)',
    'rgba(125,82,60,0.22)'
  ], 0.009, 0.115);

  fibers(ctx, size, rng, 6600, {
    angle: 0,
    spread: Math.PI,
    length: [0.7, 4.6],
    width: [0.3, 0.95],
    bend: 0.23,
    colors: [
      'rgba(238,198,154,0.26)',
      'rgba(71,44,34,0.29)',
      'rgba(109,67,49,0.26)',
      'rgba(204,157,115,0.22)'
    ]
  });

  grain(ctx, size, rng, 17, 0.23);
}

export function paintFur(ctx, size, rng, options = {}) {
  const light = options.light ?? false;

  fill(ctx, size, light ? '#e7e1d5' : '#e3c09a');

  mottle(ctx, size, rng, 51, light ? [
    'rgba(255,253,241,0.25)',
    'rgba(146,145,147,0.12)'
  ] : [
    'rgba(255,236,203,0.25)',
    'rgba(111,67,43,0.18)'
  ], 0.02, 0.12);

  fibers(ctx, size, rng, 5100, {
    angle: Math.PI / 2,
    spread: light ? 0.12 : 0.23,
    length: light ? [6, 29] : [3, 15],
    width: [0.34, 1.13],
    bend: 0.065,
    colors: light ? [
      'rgba(255,255,250,0.44)',
      'rgba(165,163,159,0.23)',
      'rgba(220,216,208,0.27)'
    ] : [
      'rgba(255,238,212,0.31)',
      'rgba(119,77,47,0.23)',
      'rgba(194,147,108,0.24)'
    ]
  });

  grain(ctx, size, rng, light ? 6 : 11);
}

export function paintWood(ctx, size, rng, options = {}) {
  const pine = options.pine ?? false;
  const base = pine ? '#b28255' : '#8a4c2b';

  fill(ctx, size, base);

  const phase1 = rng.angle();
  const phase2 = rng.angle();
  const knots = [];

  for (let i = 0; i < 5; i++) {
    knots.push({
      x: rng.range(0.06, 0.94),
      y: rng.range(0.08, 0.92),
      r: rng.range(0.026, 0.07),
      sign: rng.sign()
    });
  }

  const image = ctx.getImageData(0, 0, size, size);
  const data = image.data;

  // UV V runs along the wood. Periodic distortion gives a continuous grain
  // even on a turned spindle that repeats several times around its section.
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const broad = Math.sin(v * TAU + phase1) * 0.014 +
      Math.sin(v * TAU * 3 + phase2) * 0.0048;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      let displacement = broad;
      let knotColor = 0;

      for (const knot of knots) {
        let dx = u - knot.x;
        let dy = v - knot.y;
        dx -= Math.round(dx);
        dy -= Math.round(dy);

        const d2 = (dx * dx + dy * dy * 0.27) / (knot.r * knot.r);

        if (d2 < 12) {
          displacement += dx * Math.exp(-d2 * 0.5) * 0.67 * knot.sign;
          knotColor -= 37 * Math.exp(-d2 * 6);
          knotColor += Math.sin(d2 * 8) * 9 * Math.exp(-d2);
        }
      }

      const grainU = u + displacement;
      const grainA = Math.sin(grainU * TAU * 29 + Math.sin(v * TAU) * 0.42);
      const grainB = Math.sin(grainU * TAU * 87 + grainA * 0.6);
      const broadTone = Math.sin(grainU * TAU * 5 + phase2);
      const vessel = Math.pow(Math.max(0, grainA), 9);

      const shade = broadTone * 7 + grainA * 5 + grainB * 3 -
        vessel * 15 + knotColor;

      const i = (y * size + x) * 4;
      data[i] += shade;
      data[i + 1] += shade * 0.8;
      data[i + 2] += shade * 0.54;
    }
  }

  ctx.putImageData(image, 0, 0);

  fibers(ctx, size, rng, 850, {
    angle: Math.PI / 2,
    spread: 0.039,
    length: [4, 42],
    width: [0.35, 1.1],
    bend: 0.014,
    colors: [
      'rgba(65,32,17,0.24)',
      'rgba(225,157,99,0.23)'
    ]
  });

  if (options.painted) {
    mottle(ctx, size, rng, 158, [
      'rgba(99,146,137,0.44)',
      'rgba(119,157,146,0.51)',
      'rgba(191,188,151,0.34)'
    ], 0.014, 0.13);

    abrasion(ctx, size, rng, 123, 'rgba(242,212,163,0.28)');
  }

  grain(ctx, size, rng, 7);
}

function paintSkin(ctx, size, rng) {
  fill(ctx, size, '#fff0e6');

  mottle(ctx, size, rng, 84, [
    'rgba(213,132,101,0.09)',
    'rgba(209,103,72,0.07)',
    'rgba(255,243,213,0.16)'
  ], 0.012, 0.094);

  for (let i = 0; i < 290; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = rng.range(0.32, 1.55) * size / 512;

    ctx.fillStyle = rng.pick([
      'rgba(131,66,43,0.15)',
      'rgba(153,77,45,0.12)',
      'rgba(166,81,45,0.17)'
    ]);

    wrapped(ctx, size, x, y, r, (px, py) => {
      ctx.beginPath();
      ctx.ellipse(px, py, r, r * 0.78, 0.3, 0, TAU);
      ctx.fill();
    });
  }

  grain(ctx, size, rng, 6, 0.22);
}

function paintLeather(ctx, size, rng) {
  fill(ctx, size, '#966545');

  mottle(ctx, size, rng, 95, [
    'rgba(47,25,17,0.3)',
    'rgba(196,144,96,0.26)',
    'rgba(121,73,44,0.25)'
  ], 0.009, 0.14);

  ctx.save();
  ctx.lineCap = 'round';

  for (let i = 0; i < 260; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const l = rng.range(0.008, 0.09) * size;
    const a = rng.angle();
    const bend = rng.signed() * l * 0.27;

    wrapped(ctx, size, x, y, l * 1.4, (px, py) => {
      const dx = Math.cos(a) * l;
      const dy = Math.sin(a) * l;

      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(
        px + dx * 0.5 + bend,
        py + dy * 0.5 - bend,
        px + dx,
        py + dy
      );

      ctx.lineWidth = Math.max(0.5, size / 512 * 1.4);
      ctx.strokeStyle = 'rgba(42,25,17,0.22)';
      ctx.stroke();

      ctx.save();
      ctx.translate(0, size / 512 * 0.65);
      ctx.lineWidth *= 0.57;
      ctx.strokeStyle = 'rgba(242,190,128,0.19)';
      ctx.stroke();
      ctx.restore();
    });
  }

  ctx.restore();

  abrasion(ctx, size, rng, 48, 'rgba(241,197,145,0.24)');
  grain(ctx, size, rng, 17);
}

function paintVellum(ctx, size, rng) {
  fill(ctx, size, '#f3dfb9');

  mottle(ctx, size, rng, 89, [
    'rgba(171,124,79,0.1)',
    'rgba(255,253,230,0.26)',
    'rgba(211,177,136,0.14)'
  ], 0.018, 0.13);

  fibers(ctx, size, rng, 1100, {
    angle: 0,
    spread: Math.PI,
    length: [1, 10],
    width: [0.3, 0.75],
    colors: [
      'rgba(131,95,62,0.09)',
      'rgba(255,255,236,0.26)'
    ]
  });

  grain(ctx, size, rng, 8);
}

function paintMetal(ctx, size, rng, brass = false) {
  fill(ctx, size, brass ? '#dfb36b' : '#c9cdd0');

  mottle(ctx, size, rng, brass ? 86 : 62, brass ? [
    'rgba(91,63,36,0.16)',
    'rgba(56,104,83,0.13)',
    'rgba(255,222,136,0.15)'
  ] : [
    'rgba(88,91,103,0.13)',
    'rgba(245,250,255,0.14)'
  ], 0.007, 0.09);

  fibers(ctx, size, rng, 1450, {
    angle: 0,
    spread: 0.075,
    length: [3, 59],
    width: [0.25, 0.75],
    bend: 0.01,
    colors: [
      'rgba(255,255,240,0.18)',
      'rgba(45,44,42,0.13)'
    ]
  });

  if (brass) {
    const p = size / 8;

    ctx.save();
    for (let i = 0; i < 8; i++) {
      const x = p * i;

      ctx.strokeStyle = 'rgba(94,60,26,0.22)';
      ctx.lineWidth = size / 512 * 1.4;

      ctx.beginPath();
      ctx.moveTo(x, size * 0.48);
      ctx.lineTo(x + p * 0.5, size * 0.43);
      ctx.lineTo(x + p, size * 0.48);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x, size * 0.52);
      ctx.lineTo(x + p * 0.5, size * 0.57);
      ctx.lineTo(x + p, size * 0.52);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    for (let i = 0; i < 155; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const r = rng.range(0.002, 0.012) * size;

      wrapped(ctx, size, x, y, r, (px, py) => {
        const g = ctx.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, 'rgba(35,38,42,0.09)');
        g.addColorStop(0.7, 'rgba(255,255,255,0.08)');
        g.addColorStop(1, 'rgba(255,255,255,0)');

        ctx.fillStyle = g;
        ctx.fillRect(px - r, py - r, r * 2, r * 2);
      });
    }
  }

  grain(ctx, size, rng, 7);
}

function paintEye(ctx, size, rng, dog = false) {
  const c = size * 0.5;
  const r = size * (dog ? 0.197 : 0.128);

  fill(ctx, size, dog ? '#d8b9a0' : '#f6e5d3');

  const sclera = ctx.createRadialGradient(c, c, r, c, c, size * 0.52);
  sclera.addColorStop(0, dog ? '#dbbca2' : '#fff5e6');
  sclera.addColorStop(0.55, dog ? '#ba947d' : '#ead6c6');
  sclera.addColorStop(1, dog ? '#754e43' : '#c99889');

  ctx.fillStyle = sclera;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 27; i++) {
    const a = rng.angle();
    const rr = rng.range(1.65, 2.9) * r;
    const end = rng.range(1.25, 1.65) * r;

    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * rr, c + Math.sin(a) * rr);
    ctx.quadraticCurveTo(
      c + Math.cos(a + 0.13) * rr * 0.68,
      c + Math.sin(a + 0.13) * rr * 0.68,
      c + Math.cos(a - 0.09) * end,
      c + Math.sin(a - 0.09) * end
    );

    ctx.strokeStyle = 'rgba(154,75,62,0.12)';
    ctx.lineWidth = size / 512 * 0.8;
    ctx.stroke();
  }

  const iris = ctx.createRadialGradient(c, c, 0, c, c, r);
  iris.addColorStop(0, '#151313');
  iris.addColorStop(0.28, dog ? '#6f3e20' : '#875428');
  iris.addColorStop(0.48, dog ? '#955323' : '#bd8d46');
  iris.addColorStop(0.71, dog ? '#6d381e' : '#85804e');
  iris.addColorStop(0.91, dog ? '#472517' : '#4c553a');
  iris.addColorStop(1, dog ? '#261918' : '#343a30');

  ctx.fillStyle = iris;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, TAU);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, r * 0.98, 0, TAU);
  ctx.clip();

  for (let i = 0; i < 470; i++) {
    const a = rng.angle();
    const a2 = a + rng.signed() * 0.06;
    const rr = rng.range(0.28, 0.73) * r;
    const outer = rng.range(0.76, 1.03) * r;

    path(ctx, [
      [c + Math.cos(a) * rr, c + Math.sin(a) * rr],
      [c + Math.cos(a2) * outer, c + Math.sin(a2) * outer]
    ], rng.pick([
      'rgba(255,207,108,0.27)',
      'rgba(255,232,156,0.27)',
      'rgba(37,30,21,0.45)',
      'rgba(74,66,39,0.48)'
    ]), rng.range(0.35, 1.2) * size / 512);
  }

  const pupilRadius = r * (dog ? 0.64 : 0.405);

  ctx.fillStyle = '#111317';
  ctx.beginPath();
  ctx.arc(c, c, pupilRadius, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = 'rgba(29,25,20,0.85)';
  ctx.lineWidth = r * 0.044;
  ctx.beginPath();
  ctx.arc(c, c, pupilRadius, 0, TAU);
  ctx.stroke();

  ctx.restore();
}

function paintEnamel(ctx, size, rng) {
  fill(ctx, size, '#e7e3d7');

  mottle(ctx, size, rng, 33, [
    'rgba(255,255,247,0.14)',
    'rgba(142,148,154,0.12)'
  ], 0.015, 0.12);

  abrasion(ctx, size, rng, 45, 'rgba(83,88,92,0.21)');
  grain(ctx, size, rng, 5);
}

const PAINTERS = Object.freeze({
  denim: paintDenim,
  flannel: paintFlannel,
  quilt: paintQuilt,
  felt: paintFelt,
  skin: paintSkin,
  leather: paintLeather,
  vellum: paintVellum,
  fur: paintFur,
  beard: (ctx, n, rng) => paintFur(ctx, n, rng, { light: true }),
  walnut: paintWood,
  wood: paintWood,
  pine: (ctx, n, rng) => paintWood(ctx, n, rng, { pine: true }),
  paintedPine: (ctx, n, rng) => paintWood(ctx, n, rng, {
    pine: true, painted: true
  }),
  brass: (ctx, n, rng) => paintMetal(ctx, n, rng, true),
  steel: (ctx, n, rng) => paintMetal(ctx, n, rng, false),
  enamel: paintEnamel,
  hazel: (ctx, n, rng) => paintEye(ctx, n, rng, false),
  dogEye: (ctx, n, rng) => paintEye(ctx, n, rng, true)
});

const ALIASES = Object.freeze({
  check: 'flannel',
  plaid: 'flannel',
  shirt: 'flannel',
  overalls: 'denim',
  patchwork: 'quilt',
  hat: 'felt',
  hair: 'beard',
  hound: 'fur',
  dog: 'fur',
  drum: 'vellum',
  drumHead: 'vellum',
  nickel: 'steel',
  iron: 'steel',
  oak: 'walnut',
  porch: 'paintedPine',
  boot: 'leather',
  iris: 'hazel',
  eye: 'hazel'
});

function canonical(name) {
  return ALIASES[name] ?? name;
}

function configureTexture(texture, color = true) {
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// Height is stored in red and roughness in green. Three's bump and
// roughness chunks read these channels independently, so a surface needs
// just one auxiliary texture allocation and one set of mipmaps.
export function makeHeightTexture(canvas, strength = 1) {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = contextFor(canvas);
  const source = ctx.getImageData(0, 0, width, height).data;
  const luminance = new Float32Array(width * height);
  const pixels = new Uint8Array(width * height * 4);

  for (let i = 0; i < luminance.length; i++) {
    const j = i * 4;
    luminance[i] = source[j] * 0.2126 +
      source[j + 1] * 0.7152 +
      source[j + 2] * 0.0722;
  }

  const amount = typeof strength === 'object'
    ? strength.strength ?? 1 : strength;

  const roughness = typeof strength === 'object'
    ? strength.roughness ?? 0.91 : 0.91;

  const variation = typeof strength === 'object'
    ? strength.variation ?? 0.17 : 0.17;

  for (let y = 0; y < height; y++) {
    const prev = ((y + height - 1) % height) * width;
    const next = ((y + 1) % height) * width;

    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const l = luminance[i];
      const left = y * width + (x + width - 1) % width;
      const right = y * width + (x + 1) % width;

      const local = (
        luminance[left] + luminance[right] +
        luminance[prev + x] + luminance[next + x]
      ) * 0.25;

      const detail = l - local;
      const h = clamp(127.5 + detail * 2.15 * amount +
        (l - 128) * 0.18 * amount, 0, 255);

      const r = clamp(roughness -
        detail / 110 * variation +
        (128 - l) / 255 * variation * 0.3, 0.18, 1);

      const j = i * 4;
      pixels[j] = Math.round(h);
      pixels[j + 1] = Math.round(r * 255);
      pixels[j + 2] = Math.round(h);
      pixels[j + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(
    pixels, width, height, THREE.RGBAFormat, THREE.UnsignedByteType
  );

  // Match the orientation of CanvasTexture, including its flipped upload.
  texture.flipY = true;
  texture.name = 'Surface height + roughness';
  return configureTexture(texture, false);
}

const HEIGHT_SETTINGS = Object.freeze({
  skin: { strength: 0.42, roughness: 0.94, variation: 0.11 },
  denim: { strength: 1.35, roughness: 0.94, variation: 0.12 },
  flannel: { strength: 0.92, roughness: 0.94, variation: 0.13 },
  felt: { strength: 1.1, roughness: 0.97, variation: 0.11 },
  quilt: { strength: 0.83, roughness: 0.94, variation: 0.13 },
  beard: { strength: 0.82, roughness: 0.92, variation: 0.18 },
  fur: { strength: 1.1, roughness: 0.92, variation: 0.17 },
  walnut: { strength: 0.94, roughness: 0.89, variation: 0.22 },
  pine: { strength: 1.28, roughness: 0.93, variation: 0.23 },
  paintedPine: { strength: 1.34, roughness: 0.93, variation: 0.23 },
  leather: { strength: 1.42, roughness: 0.91, variation: 0.25 },
  brass: { strength: 0.72, roughness: 0.82, variation: 0.36 },
  steel: { strength: 0.65, roughness: 0.85, variation: 0.34 },
  vellum: { strength: 0.72, roughness: 0.94, variation: 0.13 },
  enamel: { strength: 0.54, roughness: 0.91, variation: 0.17 }
});

export function createTextureStudio(seed = 0x54e78a10) {
  const options = typeof seed === 'object' ? seed : { seed };
  const initial = options.seed ?? 0x54e78a10;
  const rng = createRandom(initial);

  const baseSize = clamp(
    Math.round(options.size ?? options.textureSize ?? DEFAULT_SIZE),
    128, 2048
  );

  const canvases = new Map();
  const textures = new Map();
  const surfaces = new Map();
  const variants = new Map();
  const owned = new Set();

  let disposed = false;

  function makeCanvas(width, height = width, paint) {
    if (typeof height === 'function') {
      paint = height;
      height = width;
    }

    const canvas = canvasFor(width, height);
    const ctx = contextFor(canvas);

    if (paint) paint(ctx, width, height);
    return canvas;
  }

  function resolution(name, requested) {
    if (requested != null) return clamp(Math.round(requested), 32, 2048);

    if (name === 'hazel' || name === 'dogEye') return 256;
    if (name === 'skin' || name === 'beard') return Math.min(baseSize, 512);
    if (name === 'quilt') return Math.min(1024, Math.max(512, baseSize));
    if (name === 'steel' || name === 'enamel') return Math.min(baseSize, 384);

    return baseSize;
  }

  function ensureCanvas(name, requested) {
    const keyName = canonical(name);
    const painter = PAINTERS[keyName];

    if (!painter) throw new RangeError(`Unknown procedural texture: ${name}`);

    const size = resolution(keyName, requested);
    const key = `${keyName}:${size}`;

    if (!canvases.has(key)) {
      const canvas = makeCanvas(size, size);
      const ctx = contextFor(canvas);
      const stream = rng.fork(hash32(keyName));

      ctx.save();
      painter(ctx, size, stream);
      ctx.restore();

      canvases.set(key, canvas);
    }

    return { name: keyName, key, canvas: canvases.get(key) };
  }

  function get(name, options = {}) {
    if (disposed) throw new Error('Texture studio has been disposed.');

    const item = ensureCanvas(name, options.size);

    if (!textures.has(item.key)) {
      const texture = configureTexture(new THREE.CanvasTexture(item.canvas));
      texture.name = `Textile • ${item.name}`;

      if (item.name === 'hazel' || item.name === 'dogEye') {
        texture.wrapS = THREE.ClampToEdgeWrapping;
        texture.wrapT = THREE.ClampToEdgeWrapping;
        texture.anisotropy = 2;
      }

      textures.set(item.key, texture);
      owned.add(texture);
    }

    const base = textures.get(item.key);

    if (options.repeat == null &&
      options.offset == null &&
      options.rotation == null &&
      options.anisotropy == null &&
      !options.clone) {
      return base;
    }

    const repeat = options.repeat ?? [1, 1];
    const offset = options.offset ?? [0, 0];

    const rx = typeof repeat === 'number' ? repeat : repeat.x ?? repeat[0] ?? 1;
    const ry = typeof repeat === 'number' ? repeat : repeat.y ?? repeat[1] ?? 1;
    const ox = offset.x ?? offset[0] ?? 0;
    const oy = offset.y ?? offset[1] ?? 0;

    const key = [
      item.key, rx, ry, ox, oy,
      options.rotation ?? 0,
      options.anisotropy ?? base.anisotropy
    ].join(':');

    if (!options.clone && variants.has(key)) return variants.get(key);

    const texture = base.clone();
    texture.repeat.set(rx, ry);
    texture.offset.set(ox, oy);
    texture.center.set(0.5, 0.5);
    texture.rotation = options.rotation ?? 0;
    texture.anisotropy = options.anisotropy ?? base.anisotropy;
    texture.needsUpdate = true;

    owned.add(texture);
    if (!options.clone) variants.set(key, texture);
    return texture;
  }

  function getSurface(name) {
    if (disposed) throw new Error('Texture studio has been disposed.');

    const item = ensureCanvas(name);

    if (!surfaces.has(item.key)) {
      const settings = HEIGHT_SETTINGS[item.name] ?? {
        strength: 0.8, roughness: 0.92, variation: 0.15
      };

      const texture = makeHeightTexture(item.canvas, settings);
      texture.name = `Microstructure • ${item.name}`;

      surfaces.set(item.key, texture);
      owned.add(texture);
    }

    return surfaces.get(item.key);
  }

  function getBump(name) {
    return getSurface(name);
  }

  function getRoughness(name) {
    return getSurface(name);
  }

  function warmup(names = Object.keys(PAINTERS)) {
    const list = typeof names === 'string' ? [names] : names;

    for (const name of list) {
      get(name);
      const key = canonical(name);

      if (HEIGHT_SETTINGS[key]) getSurface(key);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const texture of owned) texture.dispose();

    for (const canvas of canvases.values()) {
      canvas.width = 1;
      canvas.height = 1;
    }

    owned.clear();
    canvases.clear();
    textures.clear();
    variants.clear();
    surfaces.clear();
  }

  return {
    get,
    getBump,
    getRoughness,
    makeCanvas,
    warmup,
    dispose,
    has: name => Boolean(PAINTERS[canonical(name)]),
    get size() { return baseSize; },
    get count() { return owned.size; }
  };
}