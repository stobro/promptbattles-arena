// Canvas-drawn PBR texture sets.
//
// Each surface is a recipe: features are painted as a grey height field and a mask on
// canvases, then a per-pixel pass mixes them with tileable noise and writes colour,
// height and surface values. Normals come from the final height at float precision.
//
// get(name)      { map, normalMap, roughnessMap, emissiveMap? }
//                roughnessMap is packed: R = occlusion, G = roughness, B = metalness, so
//                the same texture can serve as aoMap and metalnessMap (set metalness to 1).
// get('name@3')  the same surface repeated 3 times; 'name@3,1' for separate axes.
// sprite(name)   soft effect textures and decals with alpha. Atlases carry
//                userData { cols, rows }.
// label(text)    printed signs, badges, displays.

import * as THREE from 'three';
import { clamp, lerp, smoothstep, Rng, TAU } from '../core/math.js';

const SIZE = 512;           // must be a power of two

// ================================================================ canvas helpers
function makeCanvas(w, h = w) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function context(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true });
}

const grey = (v) => {
  const c = Math.round(clamp(v, 0, 1) * 255);
  return `rgb(${c},${c},${c})`;
};

const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

function paint(size, background, draw, rng) {
  const canvas = makeCanvas(size);
  const g = context(canvas);
  g.fillStyle = background;
  g.fillRect(0, 0, size, size);
  draw(g, size, rng);
  return g.getImageData(0, 0, size, size).data;
}

// Draw something of radius r at (x, y), repeated across the borders so it tiles.
// `draw` must not consume random numbers.
function tiled(g, s, x, y, r, draw) {
  for (let ox = -s; ox <= s; ox += s) {
    if (x + ox + r < 0 || x + ox - r > s) continue;
    for (let oy = -s; oy <= s; oy += s) {
      if (y + oy + r < 0 || y + oy - r > s) continue;
      g.save();
      g.translate(x + ox, y + oy);
      draw(g);
      g.restore();
    }
  }
}

function blob(g, s, x, y, r, value, alpha) {
  tiled(g, s, x, y, r, (c) => {
    const v = Math.round(clamp(value, 0, 1) * 255);
    const grad = c.createRadialGradient(0, 0, 0, 0, 0, r);
    grad.addColorStop(0, `rgba(${v},${v},${v},${alpha})`);
    grad.addColorStop(0.55, `rgba(${v},${v},${v},${alpha * 0.55})`);
    grad.addColorStop(1, `rgba(${v},${v},${v},0)`);
    c.fillStyle = grad;
    c.fillRect(-r, -r, r * 2, r * 2);
  });
}

function flake(g, s, rng, x, y, r, style) {
  const count = rng.int(6, 10);
  const points = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU;
    const d = r * rng.range(0.45, 1);
    points.push([Math.cos(a) * d * 1.25, Math.sin(a) * d]);
  }
  tiled(g, s, x, y, r * 1.4, (c) => {
    c.fillStyle = style;
    c.beginPath();
    points.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
    c.closePath();
    c.fill();
  });
}

function scratch(g, s, rng, x, y, length, width, style, angle = rng.range(0, TAU)) {
  const dx = Math.cos(angle) * length;
  const dy = Math.sin(angle) * length;
  const bend = rng.range(-0.12, 0.12) * length;
  tiled(g, s, x, y, length + 2, (c) => {
    c.strokeStyle = style;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(dx * 0.5 - dy * 0.1 + bend, dy * 0.5 + dx * 0.1, dx, dy);
    c.stroke();
  });
}

function roundRect(g, x, y, w, h, r) {
  const q = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + q, y);
  g.lineTo(x + w - q, y);
  g.quadraticCurveTo(x + w, y, x + w, y + q);
  g.lineTo(x + w, y + h - q);
  g.quadraticCurveTo(x + w, y + h, x + w - q, y + h);
  g.lineTo(x + q, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - q);
  g.lineTo(x, y + q);
  g.quadraticCurveTo(x, y, x + q, y);
  g.closePath();
}

// ================================================================ tileable noise
const fieldCache = new Map();

// Layered value noise that repeats at the border, normalised to 0..1.
// Different periods on x and y give brushed or streaked fields.
function tileField(size, px, py, octaves, seed) {
  const key = `${size}/${px}/${py}/${octaves}/${seed}`;
  const cached = fieldCache.get(key);
  if (cached) return cached;

  const out = new Float32Array(size * size);
  const rng = new Rng(seed);
  const x0 = new Uint16Array(size);
  const x1 = new Uint16Array(size);
  const fx = new Float32Array(size);
  let amplitude = 1;

  for (let o = 0; o < octaves; o++) {
    const nx = Math.min(px * 2 ** o, size);
    const ny = Math.min(py * 2 ** o, size);
    const lattice = new Float32Array(nx * ny);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
    for (let x = 0; x < size; x++) {
      const u = (x * nx) / size;
      const i = Math.floor(u);
      const f = u - i;
      x0[x] = i % nx;
      x1[x] = (i + 1) % nx;
      fx[x] = f * f * (3 - 2 * f);
    }
    let k = 0;
    for (let y = 0; y < size; y++) {
      const v = (y * ny) / size;
      const j = Math.floor(v);
      const f = v - j;
      const fy = f * f * (3 - 2 * f);
      const rowA = (j % ny) * nx;
      const rowB = ((j + 1) % ny) * nx;
      for (let x = 0; x < size; x++) {
        const a = lattice[rowA + x0[x]];
        const b = lattice[rowA + x1[x]];
        const c = lattice[rowB + x0[x]];
        const d = lattice[rowB + x1[x]];
        const top = a + (b - a) * fx[x];
        const bottom = c + (d - c) * fx[x];
        out[k++] += (top + (bottom - top) * fy) * amplitude;
      }
    }
    amplitude *= 0.5;
  }

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < out.length; i++) {
    if (out[i] < min) min = out[i];
    if (out[i] > max) max = out[i];
  }
  const scale = 1 / Math.max(1e-6, max - min);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) * scale;

  fieldCache.set(key, out);
  return out;
}

// ================================================================ normals
function encodeNormals(height, w, h, strength) {
  const canvas = makeCanvas(w, h);
  const g = context(canvas);
  const image = g.createImageData(w, h);
  const d = image.data;
  const k = (strength * w) / 64;
  let o = 0;
  for (let y = 0; y < h; y++) {
    const up = ((y + h - 1) % h) * w;
    const down = ((y + 1) % h) * w;
    const here = y * w;
    for (let x = 0; x < w; x++) {
      const left = x === 0 ? w - 1 : x - 1;
      const right = x === w - 1 ? 0 : x + 1;
      const nx = (height[here + left] - height[here + right]) * k;
      const ny = (height[down + x] - height[up + x]) * k;
      const inv = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      d[o] = nx * inv + 127.5;
      d[o + 1] = ny * inv + 127.5;
      d[o + 2] = inv + 127.5;
      d[o + 3] = 255;
      o += 4;
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

// Public version for any grey canvas. A light blur hides the 8-bit steps.
export function heightToNormal(canvas, strength = 1) {
  const w = canvas.width;
  const h = canvas.height;
  const copy = makeCanvas(w, h);
  const g = context(copy);
  g.drawImage(canvas, 0, 0);
  const src = g.getImageData(0, 0, w, h).data;
  const field = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = ((y + h - 1) % h) * w;
    const down = ((y + 1) % h) * w;
    const here = y * w;
    for (let x = 0; x < w; x++) {
      const left = (x + w - 1) % w;
      const right = (x + 1) % w;
      field[here + x] = (src[(here + x) * 4] * 4
        + (src[(here + left) * 4] + src[(here + right) * 4] + src[(up + x) * 4] + src[(down + x) * 4]) * 2
        + src[(up + left) * 4] + src[(up + right) * 4] + src[(down + left) * 4] + src[(down + right) * 4]) / (16 * 255);
    }
  }
  return encodeNormals(field, w, h, strength);
}

// ================================================================ surface builder
// Recipe fields
//   base      starting colour, 0..255 sRGB
//   rough     starting roughness, metal starting metalness
//   strength  normal strength, ao depth of the occlusion in recesses
//   fields    up to three noise fields [periodX, periodY, octaves, seed] -> p.n0 p.n1 p.n2
//   height    paints the grey height field (0.5 = level)
//   mask      paints a black and white mask -> p.m
//   color     paints a colour canvas that replaces base
//   emissive  paints light on black
//   pixel     final say on every pixel; p.edge > 0 on raised edges, < 0 in recesses
function buildSurface(recipe, seed) {
  const s = recipe.size || SIZE;
  const wrap = s - 1;
  const total = s * s;
  const rng = new Rng(seed);

  const heightData = recipe.height ? paint(s, '#808080', recipe.height, rng) : null;
  const maskData = recipe.mask ? paint(s, '#000', recipe.mask, rng) : null;
  const colorData = recipe.color ? paint(s, rgb(recipe.base), recipe.color, rng) : null;

  const raw = new Float32Array(total);
  for (let i = 0; i < total; i++) raw[i] = heightData ? heightData[i * 4] / 255 : 0.5;

  const fields = (recipe.fields || []).map((f) => tileField(s, f[0], f[1], f[2], f[3]));
  const [f0, f1, f2] = fields;

  const colorCanvas = makeCanvas(s);
  const colorContext = context(colorCanvas);
  const colorImage = colorContext.createImageData(s, s);
  const colorOut = colorImage.data;
  const ormCanvas = makeCanvas(s);
  const ormContext = context(ormCanvas);
  const ormImage = ormContext.createImageData(s, s);
  const ormOut = ormImage.data;
  const height = new Float32Array(total);

  const base = recipe.base;
  const rough = recipe.rough ?? 0.6;
  const metal = recipe.metal ?? 0;
  const ao = recipe.ao ?? 2.4;
  const reach = recipe.edgeReach || 3;
  const pixel = recipe.pixel;
  const p = { x: 0, y: 0, h: 0, edge: 0, m: 0, n0: 0, n1: 0, n2: 0, r: 0, g: 0, b: 0, rough: 0, metal: 0 };

  let i = 0;
  for (let y = 0; y < s; y++) {
    const up = ((y - reach) & wrap) * s;
    const down = ((y + reach) & wrap) * s;
    const here = y * s;
    for (let x = 0; x < s; x++, i++) {
      const q = i * 4;
      const h = raw[i];
      p.x = x / s;
      p.y = y / s;
      p.h = h;
      p.edge = heightData
        ? h - (raw[here + ((x - reach) & wrap)] + raw[here + ((x + reach) & wrap)] + raw[up + x] + raw[down + x]) * 0.25
        : 0;
      p.m = maskData ? maskData[q] / 255 : 0;
      p.n0 = f0 ? f0[i] : 0;
      p.n1 = f1 ? f1[i] : 0;
      p.n2 = f2 ? f2[i] : 0;
      p.r = colorData ? colorData[q] : base[0];
      p.g = colorData ? colorData[q + 1] : base[1];
      p.b = colorData ? colorData[q + 2] : base[2];
      p.rough = rough;
      p.metal = metal;
      if (pixel) pixel(p);
      height[i] = p.h;
      colorOut[q] = p.r;
      colorOut[q + 1] = p.g;
      colorOut[q + 2] = p.b;
      colorOut[q + 3] = 255;
      ormOut[q] = clamp(1 + Math.min(0, p.edge) * ao, 0.3, 1) * 255;
      ormOut[q + 1] = clamp(p.rough, 0.03, 1) * 255;
      ormOut[q + 2] = clamp(p.metal, 0, 1) * 255;
      ormOut[q + 3] = 255;
    }
  }
  colorContext.putImageData(colorImage, 0, 0);
  ormContext.putImageData(ormImage, 0, 0);

  let emissive = null;
  if (recipe.emissive) {
    emissive = makeCanvas(s);
    const g = context(emissive);
    g.fillStyle = '#000';
    g.fillRect(0, 0, s, s);
    recipe.emissive(g, s);
  }

  return {
    color: colorCanvas,
    normal: encodeNormals(height, s, s, recipe.strength ?? 1),
    orm: ormCanvas,
    emissive,
  };
}

// Mix the pixel towards a colour.
function tint(p, c, t) {
  if (t <= 0) return;
  const k = t > 1 ? 1 : t;
  p.r += (c[0] - p.r) * k;
  p.g += (c[1] - p.g) * k;
  p.b += (c[2] - p.b) * k;
}

function shade(p, f) {
  p.r *= f;
  p.g *= f;
  p.b *= f;
}

// ================================================================ shared layouts
// Rows of panels with varying widths; a seam always runs along the border, so it tiles.
function panelLayout(s, seed, rows, columns) {
  const rng = new Rng(seed);
  const out = [];
  const h = s / rows;
  for (let r = 0; r < rows; r++) {
    const count = Math.max(1, rng.int(columns - 1, columns + 1));
    const weights = Array.from({ length: count }, () => rng.range(0.7, 1.5));
    const sum = weights.reduce((a, b) => a + b, 0);
    let x = 0;
    for (let c = 0; c < count; c++) {
      const w = (weights[c] / sum) * s;
      out.push({ x, y: r * h, w, h, tone: rng.next(), detail: rng.next() });
      x += w;
    }
  }
  return out;
}

function brickLayout(s, rows, columns, seed) {
  const rng = new Rng(seed);
  const out = [];
  const w = s / columns;
  const h = s / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const x = c * w + (r % 2 ? w / 2 : 0);
      const item = { x, y: r * h, w, h, tone: rng.next(), detail: rng.next() };
      out.push(item);
      if (x + w > s + 0.5) out.push({ ...item, x: x - s });
    }
  }
  return out;
}

function raisePanels(g, s, panels, { gap = 2, low = 0.28, high = 0.56, vary = 0.05, radius = 3 }) {
  g.fillStyle = grey(low);
  g.fillRect(0, 0, s, s);
  for (const p of panels) {
    const v = high + (p.tone - 0.5) * vary;
    roundRect(g, p.x + gap, p.y + gap, p.w - gap * 2, p.h - gap * 2, radius);
    g.fillStyle = grey(v - 0.06);
    g.fill();
    roundRect(g, p.x + gap + 1.5, p.y + gap + 1.5, p.w - gap * 2 - 3, p.h - gap * 2 - 3, radius);
    g.fillStyle = grey(v);
    g.fill();
  }
}

function rivet(g, x, y, r) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r * 1.5);
  grad.addColorStop(0, grey(0.82));
  grad.addColorStop(0.55, grey(0.7));
  grad.addColorStop(0.72, grey(0.36));
  grad.addColorStop(1, 'rgba(128,128,128,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r * 1.5, 0, TAU);
  g.fill();
}

const WINDOW_SEED = 771;
function windowLayout(s, columns = 6, rows = 8) {
  const rng = new Rng(WINDOW_SEED);
  const out = [];
  const w = s / columns;
  const h = s / rows;
  const lights = [[255, 206, 128], [255, 178, 92], [255, 226, 170], [150, 214, 255], [255, 150, 110]];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      out.push({
        x: c * w + w * 0.2, y: r * h + h * 0.2, w: w * 0.6, h: h * 0.56,
        lit: rng.next() < 0.46, color: rng.pick(lights), power: rng.range(0.55, 1),
        blind: rng.next() < 0.35 ? rng.range(0.2, 0.6) : 0, person: rng.next() < 0.16, shift: rng.range(0.25, 0.75),
      });
    }
  }
  return out;
}

// ================================================================ recipe factories
// Painted metal that has been to work: dents, chips down to primer and bare steel.
function painted({ base, deep, chips = 1, seams = false, gloss = 0.34, primer = [196, 190, 182], bare = [156, 160, 168] }) {
  return {
    base,
    rough: gloss,
    strength: 1,
    fields: [[3, 3, 5, 11], [26, 26, 4, 12], [64, 3, 3, 13]],
    height(g, s, rng) {
      if (seams) {
        const panels = panelLayout(s, 91, 3, 3);
        raisePanels(g, s, panels, { gap: 2.5, low: 0.22, high: 0.5, vary: 0.05, radius: 7 });
        for (const p of panels) {
          for (const [cx, cy] of [[p.x + 14, p.y + 14], [p.x + p.w - 14, p.y + 14], [p.x + 14, p.y + p.h - 14], [p.x + p.w - 14, p.y + p.h - 14]]) {
            rivet(g, cx, cy, 4.5);
          }
        }
      }
      for (let i = 0; i < 16; i++) {
        blob(g, s, rng.range(0, s), rng.range(0, s), rng.range(16, 62), rng.next() < 0.75 ? 0.3 : 0.68, rng.range(0.14, 0.4));
      }
    },
    mask(g, s, rng) {
      const clusters = Math.round(13 * chips);
      for (let i = 0; i < clusters; i++) {
        const cx = rng.range(0, s);
        const cy = rng.range(0, s);
        const count = rng.int(2, 7);
        for (let k = 0; k < count; k++) {
          const px = (cx + rng.range(-24, 24) + s) % s;
          const py = (cy + rng.range(-18, 18) + s) % s;
          flake(g, s, rng, px, py, rng.range(1.5, 7.5), rgb([255, 255, 255], rng.range(0.75, 1)));
        }
      }
      for (let i = 0; i < 46 * chips; i++) {
        scratch(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(10, 74), rng.range(0.5, 1.4), rgb([255, 255, 255], rng.range(0.28, 0.72)));
      }
    },
    pixel(p) {
      const wear = p.m * 0.92 + Math.max(0, p.edge) * 2.6 * chips + (p.n1 - 0.5) * 0.34;
      const steel = smoothstep(0.56, 0.68, wear);
      const under = smoothstep(0.38, 0.48, wear) * (1 - steel);
      const grime = smoothstep(0.52, 0.95, p.n0) * 0.4 + Math.max(0, -p.edge) * 3.2 + smoothstep(0.62, 1, p.n2) * 0.16;
      shade(p, 0.95 + p.n1 * 0.09);
      tint(p, deep, grime);
      tint(p, primer, under * 0.8);
      tint(p, bare, steel);
      p.rough = gloss + p.n0 * 0.16 + grime * 0.35 + under * 0.3;
      p.rough = lerp(p.rough, 0.36 + p.n1 * 0.2, steel);
      p.metal = steel * 0.9;
      p.h += (p.n1 - 0.5) * 0.012 - steel * 0.045 - under * 0.018;
    },
  };
}

function brushed({ base, rough, vertical = false, grime = 0.2, scratches = 40 }) {
  return {
    base,
    rough,
    metal: 1,
    strength: 0.7,
    fields: [vertical ? [150, 2, 2, 21] : [2, 150, 2, 21], [4, 4, 5, 22], [40, 40, 3, 23]],
    mask(g, s, rng) {
      for (let i = 0; i < scratches; i++) {
        scratch(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(14, 110), rng.range(0.5, 1.2), rgb([255, 255, 255], rng.range(0.2, 0.7)));
      }
    },
    pixel(p) {
      const line = p.n0 - 0.5;
      const dirt = smoothstep(0.5, 0.95, p.n1) * grime;
      shade(p, 1 + line * 0.16 + p.m * 0.12);
      tint(p, [52, 44, 58], dirt);
      p.rough = rough + line * 0.18 + dirt * 0.8 + (p.n2 - 0.5) * 0.06;
      p.metal = 1 - dirt * 0.7;
      p.h += line * 0.03 - p.m * 0.03;
    },
  };
}

// City plaster with panel lines, rain streaks and the odd repair.
function cityPlaster({ base, streak, seed }) {
  return {
    base,
    rough: 0.74,
    strength: 0.85,
    fields: [[4, 4, 5, 31], [90, 90, 2, 32], [56, 2, 3, 33]],
    height(g, s) {
      const panels = panelLayout(s, seed, 4, 3);
      raisePanels(g, s, panels, { gap: 2, low: 0.24, high: 0.54, vary: 0.07, radius: 4 });
      for (const p of panels) {
        if (p.detail > 0.72) {
          // ventilation slots
          const n = 4;
          for (let i = 0; i < n; i++) {
            g.fillStyle = grey(0.26);
            roundRect(g, p.x + p.w * 0.28, p.y + p.h * (0.3 + i * 0.11), p.w * 0.44, p.h * 0.05, 3);
            g.fill();
          }
        } else if (p.detail < 0.24) {
          // service hatch
          roundRect(g, p.x + p.w * 0.3, p.y + p.h * 0.24, p.w * 0.4, p.h * 0.5, 6);
          g.fillStyle = grey(0.36);
          g.fill();
          roundRect(g, p.x + p.w * 0.3 + 3, p.y + p.h * 0.24 + 3, p.w * 0.4 - 6, p.h * 0.5 - 6, 5);
          g.fillStyle = grey(0.6);
          g.fill();
          rivet(g, p.x + p.w * 0.36, p.y + p.h * 0.49, 3.5);
        }
      }
    },
    color(g, s) {
      for (const p of panelLayout(s, seed, 4, 3)) {
        const k = 0.94 + p.tone * 0.1;
        g.fillStyle = rgb([Math.min(255, base[0] * k), Math.min(255, base[1] * k), Math.min(255, base[2] * (k + 0.015))]);
        g.fillRect(p.x, p.y, p.w + 1, p.h + 1);
      }
    },
    pixel(p) {
      const rain = smoothstep(0.55, 0.98, p.n2) * 0.34;
      const dirt = smoothstep(0.5, 1, p.n0) * 0.24 + Math.max(0, -p.edge) * 2.6;
      shade(p, 0.96 + p.n1 * 0.06 + Math.max(0, p.edge) * 0.5);
      tint(p, streak, clamp(rain + dirt, 0, 0.75));
      p.rough = 0.66 + p.n0 * 0.16 + rain * 0.3;
      p.h += (p.n1 - 0.5) * 0.025 + (p.n0 - 0.5) * 0.03;
    },
  };
}

function skinRecipe(stubble) {
  return {
    base: [212, 157, 124],
    rough: 0.52,
    strength: 0.8,
    fields: [[4, 4, 4, 41], [72, 72, 3, 42], [14, 14, 4, 43]],
    height(g, s, rng) {
      for (let i = 0; i < 2600; i++) {
        blob(g, s, rng.range(0, s), rng.range(0, s), rng.range(1.4, 2.8), 0.28, rng.range(0.2, 0.6));
      }
      for (let i = 0; i < 70; i++) {
        scratch(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(8, 30), 1, 'rgba(90,90,90,0.28)');
      }
    },
    mask(g, s, rng) {
      if (!stubble) return;
      // Short hairs, mostly downwards. Roughly one in five has gone grey.
      for (let i = 0; i < 5200; i++) {
        const tone = rng.next() < 0.2 ? 120 : 255;
        scratch(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(2.4, 5.5), rng.range(0.8, 1.35),
          rgb([tone, tone, tone], rng.range(0.6, 1)), Math.PI / 2 + rng.range(-0.65, 0.65));
      }
    },
    pixel(p) {
      shade(p, 0.95 + p.n1 * 0.08);
      tint(p, [196, 98, 82], smoothstep(0.5, 0.95, p.n0) * 0.3);
      tint(p, [226, 180, 142], smoothstep(0.5, 0.05, p.n0) * 0.24);
      tint(p, [150, 92, 70], Math.max(0, -p.edge) * 1.6);
      p.rough = 0.46 + p.n2 * 0.14 + Math.max(0, -p.edge) * 0.8;
      p.h += (p.n2 - 0.5) * 0.05 + (p.n1 - 0.5) * 0.02;
      if (stubble) {
        tint(p, [132, 112, 108], 0.2);
        const grey01 = smoothstep(0.25, 0.42, p.m) * (1 - smoothstep(0.5, 0.65, p.m));
        tint(p, [160, 152, 148], grey01 * 0.6);
        tint(p, [58, 46, 44], smoothstep(0.5, 0.75, p.m) * 0.82);
        p.rough += p.m * 0.16;
        p.h += p.m * 0.07;
      }
    },
  };
}

// ================================================================ the surfaces
const RECIPES = {
  // ---- Len's work clothes
  armorYellow: painted({ base: [244, 180, 28], deep: [146, 84, 16] }),
  armorBlue: painted({ base: [44, 92, 214], deep: [18, 36, 104] }),
  armorNeutral: painted({ base: [236, 236, 238], deep: [126, 118, 130] }),
  helmetBlue: painted({ base: [34, 78, 204], deep: [14, 30, 98], chips: 0.6, gloss: 0.22 }),
  vanPaint: painted({ base: [246, 190, 38], deep: [140, 92, 36], chips: 1.5, gloss: 0.3 }),

  // ---- lender's machines
  machineMustard: painted({ base: [222, 152, 30], deep: [104, 58, 22], chips: 0.8, seams: true, gloss: 0.3 }),
  machineViolet: painted({ base: [112, 66, 176], deep: [42, 22, 84], chips: 0.8, seams: true, gloss: 0.3 }),

  sleeve: {
    base: [70, 124, 226],
    rough: 0.82,
    strength: 1.1,
    fields: [[5, 5, 4, 51], [128, 128, 2, 52], [3, 22, 3, 53]],
    pixel(p) {
      const wave = Math.sin((p.y * 14 + (p.n2 - 0.5) * 0.22) * TAU);
      const rib = Math.sign(wave) * Math.pow(Math.abs(wave), 0.7) * 0.5 + 0.5;
      const weave = Math.sin(p.x * TAU * 128) * Math.sin(p.y * TAU * 128);
      shade(p, 0.62 + rib * 0.42 + weave * 0.035 + (p.n1 - 0.5) * 0.08);
      tint(p, [26, 44, 108], (1 - rib) * 0.42);
      tint(p, [150, 182, 238], smoothstep(0.62, 0.95, p.n0) * rib * 0.3);
      p.rough = 0.74 + (1 - rib) * 0.14 + p.n0 * 0.08;
      p.h = 0.22 + rib * 0.5 + weave * 0.018 + (p.n1 - 0.5) * 0.03;
      p.edge = (rib - 0.6) * 0.3;
    },
  },

  cloth: {
    base: [210, 212, 222],
    rough: 0.88,
    strength: 0.8,
    fields: [[4, 4, 5, 54], [128, 128, 2, 55]],
    pixel(p) {
      const twill = Math.sin((p.x + p.y) * TAU * 64) * 0.5 + 0.5;
      shade(p, 0.8 + twill * 0.14 + p.n0 * 0.12);
      p.h = 0.4 + twill * 0.07 + p.n0 * 0.28 + p.n1 * 0.03;
      p.rough = 0.84 + p.n1 * 0.1;
    },
  },

  leather: {
    base: [74, 64, 72],
    rough: 0.56,
    strength: 1,
    fields: [[4, 4, 5, 61], [30, 30, 4, 62], [70, 70, 2, 63]],
    mask(g, s, rng) {
      for (let i = 0; i < 90; i++) {
        scratch(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(8, 56), rng.range(0.6, 2.2), rgb([255, 255, 255], rng.range(0.2, 0.75)));
      }
      for (let i = 0; i < 18; i++) blob(g, s, rng.range(0, s), rng.range(0, s), rng.range(10, 40), 1, rng.range(0.15, 0.4));
    },
    pixel(p) {
      const crease = 1 - Math.abs(p.n1 - 0.5) * 2;
      const crack = smoothstep(0.86, 0.98, crease);
      const worn = p.m * (0.5 + p.n2 * 0.5);
      shade(p, 0.84 + p.n0 * 0.3 - crack * 0.3);
      tint(p, [156, 130, 112], worn * 0.55);
      tint(p, [136, 112, 92], smoothstep(0.62, 1, p.n0) * 0.28);
      p.rough = 0.46 + worn * 0.34 + crack * 0.2 + p.n2 * 0.08;
      p.h = 0.5 + (p.n2 - 0.5) * 0.08 - crack * 0.13 - p.m * 0.03 + p.n0 * 0.12;
      p.edge = -crack * 0.1;
    },
  },

  rubber: {
    base: [42, 44, 56],
    rough: 0.78,
    strength: 0.7,
    fields: [[5, 5, 4, 64], [120, 120, 2, 65]],
    pixel(p) {
      shade(p, 0.85 + p.n0 * 0.35);
      tint(p, [118, 108, 112], smoothstep(0.6, 1, p.n0) * 0.2);
      p.h = 0.5 + (p.n1 - 0.5) * 0.1;
      p.rough = 0.7 + p.n0 * 0.2;
    },
  },

  skin: skinRecipe(false),
  skinStubble: skinRecipe(true),

  hair: {
    base: [62, 50, 46],
    rough: 0.5,
    strength: 1.1,
    fields: [[120, 2, 2, 44], [10, 3, 3, 45]],
    pixel(p) {
      const strand = p.n0;
      shade(p, 0.55 + strand * 0.8);
      tint(p, [158, 152, 150], smoothstep(0.62, 0.8, strand) * smoothstep(0.35, 0.8, p.n1) * 0.65);
      p.h = 0.2 + strand * 0.5 + p.n1 * 0.2;
      p.rough = 0.42 + (1 - strand) * 0.25;
      p.edge = (strand - 0.6) * 0.2;
    },
  },

  // ---- metals
  steelBrushed: brushed({ base: [178, 184, 196], rough: 0.36 }),
  steelDark: brushed({ base: [84, 86, 104], rough: 0.44, grime: 0.35 }),
  chrome: brushed({ base: [226, 230, 238], rough: 0.12, grime: 0.06, scratches: 16 }),
  brass: brushed({ base: [226, 172, 76], rough: 0.28, grime: 0.24 }),
  pipe: {
    base: [112, 82, 172],
    rough: 0.42,
    strength: 0.9,
    fields: [[4, 4, 5, 71], [34, 34, 4, 72], [60, 2, 3, 73]],
    height(g, s) {
      // UV runs along the pipe in v: a flange with bolts once per tile
      g.fillStyle = grey(0.72);
      g.fillRect(0, s * 0.46, s, s * 0.08);
      g.fillStyle = grey(0.3);
      g.fillRect(0, s * 0.497, s, 3);
      for (let i = 0; i < 10; i++) rivet(g, (i + 0.5) * (s / 10), s * 0.478, 5);
    },
    pixel(p) {
      const rust = smoothstep(0.6, 0.78, p.n0 * 0.75 + p.n1 * 0.3 + Math.max(0, -p.edge) * 1.4);
      const drip = smoothstep(0.64, 1, p.n2) * 0.4;
      shade(p, 0.88 + p.n1 * 0.2 + Math.max(0, p.edge));
      tint(p, [48, 30, 86], drip);
      tint(p, [156, 78, 40], rust * 0.85);
      p.rough = 0.34 + p.n0 * 0.16 + rust * 0.42;
      p.metal = 0.45 * (1 - rust);
      p.h += (p.n1 - 0.5) * 0.02 + rust * (p.n1 - 0.3) * 0.12;
    },
  },
  rust: {
    base: [142, 74, 42],
    rough: 0.86,
    strength: 1.1,
    fields: [[5, 5, 5, 74], [44, 44, 3, 75]],
    pixel(p) {
      tint(p, [82, 42, 38], smoothstep(0.45, 0.8, p.n0) * 0.8);
      tint(p, [212, 124, 56], smoothstep(0.55, 0.9, p.n1) * 0.5);
      p.h = 0.4 + p.n0 * 0.25 + p.n1 * 0.12;
      p.rough = 0.78 + p.n1 * 0.18;
      p.metal = 0.15;
    },
  },

  // ---- the city
  plaster: cityPlaster({ base: [234, 224, 234], streak: [146, 116, 172], seed: 301 }),
  plasterViolet: cityPlaster({ base: [176, 142, 212], streak: [78, 48, 130], seed: 302 }),
  plasterGold: cityPlaster({ base: [236, 176, 70], streak: [148, 82, 36], seed: 303 }),

  domeRib: {
    base: [238, 228, 236],
    rough: 0.5,
    strength: 1,
    fields: [[4, 4, 5, 34], [80, 80, 2, 35], [64, 2, 3, 36]],
    height(g, s) {
      // Ring seams; the ribs are computed at float precision below.
      for (let i = 0; i < 4; i++) {
        g.fillStyle = grey(0.3);
        g.fillRect(0, (i + 0.5) * (s / 4) - 2, s, 4);
        g.fillStyle = grey(0.58);
        g.fillRect(0, (i + 0.5) * (s / 4) + 2, s, 2);
      }
    },
    pixel(p) {
      const t = (p.x * 8) % 1;
      const d = Math.abs(t - 0.5) * 2;
      const rib = smoothstep(0.8, 0.94, d);
      const groove = smoothstep(0.7, 0.78, d) * (1 - smoothstep(0.8, 0.86, d));
      const rain = smoothstep(0.55, 1, p.n2) * 0.3;
      shade(p, 0.95 + p.n1 * 0.06 + rib * 0.04);
      tint(p, [134, 100, 170], clamp(rain + groove * 0.45 + smoothstep(0.55, 1, p.n0) * 0.2 + Math.max(0, -p.edge) * 2, 0, 0.8));
      p.rough = 0.44 + p.n0 * 0.16 + rain * 0.3;
      p.h += rib * 0.22 - groove * 0.08 + (p.n1 - 0.5) * 0.02;
      p.edge = Math.min(p.edge, -groove * 0.12);
    },
  },

  windows: {
    base: [206, 184, 222],
    rough: 0.68,
    strength: 0.9,
    fields: [[4, 4, 5, 37], [90, 90, 2, 38], [56, 2, 3, 39]],
    height(g, s) {
      g.fillStyle = grey(0.5);
      g.fillRect(0, 0, s, s);
      const floorHeight = s / 8;
      for (let i = 0; i < 8; i++) {
        g.fillStyle = grey(0.68);
        g.fillRect(0, i * floorHeight, s, 6);
        g.fillStyle = grey(0.34);
        g.fillRect(0, i * floorHeight + 6, s, 3);
      }
      for (const w of windowLayout(s)) {
        roundRect(g, w.x - 5, w.y - 5, w.w + 10, w.h + 10, 7);
        g.fillStyle = grey(0.7);
        g.fill();
        roundRect(g, w.x, w.y, w.w, w.h, 5);
        g.fillStyle = grey(0.3);
        g.fill();
      }
    },
    mask(g, s) {
      g.fillStyle = '#fff';
      for (const w of windowLayout(s)) {
        roundRect(g, w.x, w.y, w.w, w.h, 5);
        g.fill();
      }
    },
    pixel(p) {
      if (p.m > 0.5) {
        const sky = 1 - ((p.y * 8) % 1);
        p.r = 34 + sky * 52;
        p.g = 48 + sky * 74;
        p.b = 104 + sky * 92;
        p.rough = 0.1 + p.n0 * 0.08;
        p.metal = 0.2;
        return;
      }
      const rain = smoothstep(0.55, 1, p.n2) * 0.36;
      shade(p, 0.94 + p.n1 * 0.08 + Math.max(0, p.edge) * 0.4);
      tint(p, [90, 62, 140], clamp(rain + Math.max(0, -p.edge) * 2 + smoothstep(0.5, 1, p.n0) * 0.2, 0, 0.8));
      p.rough = 0.62 + p.n0 * 0.18;
      p.h += (p.n1 - 0.5) * 0.02;
    },
    emissive(g, s) {
      for (const w of windowLayout(s)) {
        if (!w.lit) continue;
        g.save();
        roundRect(g, w.x + 1, w.y + 1, w.w - 2, w.h - 2, 4);
        g.clip();
        const grad = g.createLinearGradient(0, w.y, 0, w.y + w.h);
        grad.addColorStop(0, rgb(w.color, w.power));
        grad.addColorStop(1, rgb([w.color[0] * 0.75, w.color[1] * 0.55, w.color[2] * 0.45], w.power));
        g.fillStyle = grad;
        g.fillRect(w.x, w.y, w.w, w.h);
        if (w.blind) {
          g.fillStyle = 'rgba(40,18,30,0.62)';
          for (let y = 0; y < w.h * w.blind; y += 5) g.fillRect(w.x, w.y + y, w.w, 3);
        }
        if (w.person) {
          const px = w.x + w.w * w.shift;
          g.fillStyle = 'rgba(26,10,28,0.9)';
          g.beginPath();
          g.arc(px, w.y + w.h * 0.5, w.h * 0.13, 0, TAU);
          g.fill();
          g.beginPath();
          g.ellipse(px, w.y + w.h * 0.98, w.h * 0.25, w.h * 0.37, 0, 0, TAU);
          g.fill();
        }
        g.fillStyle = 'rgba(20,8,24,0.85)';
        g.fillRect(w.x + w.w / 2 - 1.5, w.y, 3, w.h);
        g.restore();
      }
    },
  },

  concrete: {
    base: [158, 146, 168],
    rough: 0.86,
    strength: 0.95,
    fields: [[4, 4, 5, 81], [70, 70, 3, 82], [48, 2, 3, 83]],
    height(g, s, rng) {
      g.fillStyle = grey(0.36);
      g.fillRect(0, 0, s, 3);
      g.fillRect(0, 0, 3, s);
      for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        blob(g, s, x * s, y * s, 11, 0.12, 0.95);
      }
      for (let i = 0; i < 130; i++) blob(g, s, rng.range(0, s), rng.range(0, s), rng.range(1.5, 5), 0.2, rng.range(0.4, 0.9));
      let x = rng.range(0.2, 0.8) * s;
      let y = 0;
      g.strokeStyle = grey(0.2);
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(x, y);
      while (y < s * 0.62) {
        x += rng.range(-18, 18);
        y += rng.range(8, 22);
        g.lineTo(x, y);
      }
      g.stroke();
    },
    pixel(p) {
      const wet = smoothstep(0.6, 1, p.n2) * 0.5;
      shade(p, 0.84 + p.n0 * 0.22 + p.n1 * 0.1 + Math.max(0, p.edge) * 0.3);
      tint(p, [74, 58, 104], clamp(wet * 0.7 + Math.max(0, -p.edge) * 2, 0, 0.8));
      p.rough = 0.88 - wet * 0.5 + (p.n1 - 0.5) * 0.1;
      p.h += (p.n1 - 0.5) * 0.06 + (p.n0 - 0.5) * 0.06;
    },
  },

  pavement: {
    base: [206, 190, 204],
    rough: 0.76,
    strength: 0.9,
    fields: [[4, 4, 5, 84], [80, 80, 3, 85], [12, 12, 4, 86]],
    height(g, s, rng) {
      raisePanels(g, s, brickLayout(s, 4, 2, 401), { gap: 2.5, low: 0.18, high: 0.55, vary: 0.1, radius: 6 });
      for (let i = 0; i < 26; i++) blob(g, s, rng.range(0, s), rng.range(0, s), rng.range(3, 9), 0.25, rng.range(0.3, 0.7));
    },
    color(g, s) {
      for (const p of brickLayout(s, 4, 2, 401)) {
        const warm = p.detail > 0.7;
        const k = 0.9 + p.tone * 0.16;
        g.fillStyle = warm ? rgb([226 * k, 186 * k, 148 * k]) : rgb([206 * k, 190 * k, 208 * k]);
        g.fillRect(p.x, p.y, p.w + 1, p.h + 1);
      }
    },
    pixel(p) {
      const puddle = smoothstep(0.66, 0.82, p.n0) * smoothstep(0.3, 0.6, p.h + 0.2);
      shade(p, 0.9 + p.n1 * 0.12 + Math.max(0, p.edge) * 0.4);
      tint(p, [84, 60, 116], clamp(Math.max(0, -p.edge) * 2.6 + smoothstep(0.5, 1, p.n2) * 0.24 + puddle * 0.24, 0, 0.85));
      p.rough = 0.74 - puddle * 0.44 + (p.n1 - 0.5) * 0.1;
      p.h += (p.n1 - 0.5) * 0.045 * (1 - puddle);
    },
  },

  citadelFloor: {
    base: [122, 96, 160],
    rough: 0.46,
    strength: 0.9,
    fields: [[4, 4, 5, 87], [80, 80, 2, 88], [14, 14, 4, 89]],
    height(g, s, rng) {
      raisePanels(g, s, panelLayout(s, 402, 2, 2), { gap: 4, low: 0.18, high: 0.54, vary: 0.04, radius: 10 });
      for (const p of panelLayout(s, 402, 2, 2)) {
        for (const [x, y] of [[p.x + 20, p.y + 20], [p.x + p.w - 20, p.y + 20], [p.x + 20, p.y + p.h - 20], [p.x + p.w - 20, p.y + p.h - 20]]) rivet(g, x, y, 6);
      }
      for (let i = 0; i < 30; i++) scratch(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(20, 90), 1.4, 'rgba(70,70,70,0.5)');
    },
    pixel(p) {
      shade(p, 0.86 + p.n0 * 0.2 + p.n1 * 0.07 + Math.max(0, p.edge) * 1.1);
      tint(p, [38, 22, 72], clamp(Math.max(0, -p.edge) * 2.6 + smoothstep(0.55, 1, p.n2) * 0.3, 0, 0.85));
      p.rough = 0.36 + p.n0 * 0.24;
      p.metal = 0.35;
    },
  },

  catwalk: {
    base: [142, 136, 168],
    rough: 0.42,
    metal: 0.85,
    strength: 1,
    fields: [[4, 4, 5, 91], [60, 60, 3, 92]],
    height(g, s) {
      // Chequer plate: lozenges turning left and right.
      const n = 12;
      const c = s / n;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          g.save();
          g.translate((x + 0.5) * c, (y + 0.5) * c);
          g.rotate((x + y) % 2 ? Math.PI / 4 : -Math.PI / 4);
          g.fillStyle = grey(0.62);
          g.beginPath();
          g.ellipse(0, 0, c * 0.44, c * 0.14, 0, 0, TAU);
          g.fill();
          g.fillStyle = grey(0.78);
          g.beginPath();
          g.ellipse(0, 0, c * 0.37, c * 0.085, 0, 0, TAU);
          g.fill();
          g.restore();
        }
      }
    },
    pixel(p) {
      const rust = smoothstep(0.62, 0.82, p.n0 * 0.8 + p.n1 * 0.25) * (1 - smoothstep(0.55, 0.7, p.h));
      shade(p, 0.78 + p.n0 * 0.16 + Math.max(0, p.edge) * 1.5);
      tint(p, [130, 66, 44], rust * 0.75);
      tint(p, [44, 30, 72], Math.max(0, -p.edge) * 1.8);
      p.rough = 0.4 + rust * 0.42 + p.n1 * 0.1 - Math.max(0, p.edge) * 0.6;
      p.metal = 0.85 - rust * 0.7;
    },
  },

  tiles: {
    base: [74, 176, 178],
    rough: 0.2,
    strength: 0.9,
    fields: [[4, 4, 5, 93], [60, 60, 3, 94], [50, 2, 3, 95]],
    height(g, s) {
      raisePanels(g, s, brickLayout(s, 8, 8, 403), { gap: 2, low: 0.2, high: 0.58, vary: 0.05, radius: 5 });
    },
    color(g, s) {
      for (const p of brickLayout(s, 8, 8, 403)) {
        const k = 0.82 + p.tone * 0.3;
        g.fillStyle = p.detail > 0.93 ? rgb([226, 178, 70]) : rgb([72 * k, 172 * k, 184 * k]);
        g.fillRect(p.x, p.y, p.w + 1, p.h + 1);
      }
    },
    pixel(p) {
      const grout = smoothstep(0.42, 0.3, p.h);
      const slime = smoothstep(0.58, 1, p.n2) * 0.46;
      shade(p, 0.92 + p.n0 * 0.14);
      tint(p, [42, 52, 92], grout * 0.75);
      tint(p, [38, 92, 84], slime);
      p.rough = 0.14 + grout * 0.6 + slime * 0.3 + p.n1 * 0.05;
      p.h += (p.n0 - 0.5) * 0.04;
    },
  },

  gridFloor: {
    base: [30, 22, 72],
    rough: 0.26,
    strength: 0.8,
    fields: [[4, 4, 5, 96], [70, 70, 2, 97]],
    height(g, s) {
      g.fillStyle = grey(0.55);
      g.fillRect(0, 0, s, s);
      const c = s / 2;
      g.fillStyle = grey(0.3);
      for (let i = 0; i <= 2; i++) {
        g.fillRect(i * c - 5, 0, 10, s);
        g.fillRect(0, i * c - 5, s, 10);
      }
    },
    pixel(p) {
      shade(p, 0.8 + p.n0 * 0.5);
      p.rough = 0.18 + p.n0 * 0.24;
      p.metal = 0.4;
      p.h += (p.n1 - 0.5) * 0.014;
    },
    emissive(g, s) {
      const c = s / 2;
      g.globalCompositeOperation = 'lighter';
      const bar = (at, vertical, color) => {
        for (const [width, alpha] of [[34, 0.1], [18, 0.2], [8, 0.8]]) {
          g.fillStyle = rgb(color, alpha);
          if (vertical) g.fillRect(at - width / 2, 0, width, s);
          else g.fillRect(0, at - width / 2, s, width);
        }
        g.fillStyle = rgb([color[0] * 0.5 + 127, color[1] * 0.5 + 127, color[2] * 0.5 + 127], 0.8);
        if (vertical) g.fillRect(at - 1.5, 0, 3, s);
        else g.fillRect(0, at - 1.5, s, 3);
      };
      for (let i = 0; i <= 2; i++) {
        bar(i * c, true, [24, 112, 255]);
        bar(i * c, false, [255, 30, 44]);
      }
      g.globalCompositeOperation = 'source-over';
    },
  },

  hazard: {
    base: [246, 190, 30],
    rough: 0.46,
    strength: 0.7,
    fields: [[4, 4, 5, 98], [34, 34, 4, 99]],
    color(g, s) {
      const period = s / 2;
      g.fillStyle = 'rgb(34,30,52)';
      for (let k = -3; k < 4; k++) {
        const x = k * period;
        g.beginPath();
        g.moveTo(x, s);
        g.lineTo(x + period / 2, s);
        g.lineTo(x + period / 2 + s, 0);
        g.lineTo(x + s, 0);
        g.closePath();
        g.fill();
      }
    },
    mask(g, s, rng) {
      for (let i = 0; i < 70; i++) flake(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(2, 11), rgb([255, 255, 255], rng.range(0.6, 1)));
      for (let i = 0; i < 50; i++) scratch(g, s, rng, rng.range(0, s), rng.range(0, s), rng.range(12, 80), 1.2, 'rgba(255,255,255,0.6)');
    },
    pixel(p) {
      const bare = smoothstep(0.5, 0.64, p.m * 0.85 + (p.n1 - 0.5) * 0.5);
      shade(p, 0.88 + p.n0 * 0.16);
      tint(p, [122, 92, 80], smoothstep(0.6, 1, p.n0) * 0.3);
      tint(p, [142, 144, 154], bare);
      p.rough = 0.42 + p.n0 * 0.2;
      p.metal = bare * 0.85;
      p.h -= bare * 0.05;
    },
  },

  // ---- things that grow, and things at home
  palmBark: {
    base: [204, 124, 60],
    rough: 0.88,
    strength: 1.2,
    fields: [[8, 4, 4, 101], [100, 10, 3, 102]],
    pixel(p) {
      const t = (p.y * 8 + (p.n0 - 0.5) * 0.55 + 8) % 1;
      const scar = smoothstep(0, 0.12, t) * (1 - t * 0.6);
      shade(p, 0.5 + scar * 0.6 + (p.n1 - 0.5) * 0.3);
      tint(p, [92, 42, 64], (1 - smoothstep(0, 0.16, t)) * 0.7);
      tint(p, [242, 182, 104], smoothstep(0.62, 0.95, scar) * p.n1 * 0.4);
      p.h = 0.2 + scar * 0.42 + p.n1 * 0.16;
      p.rough = 0.8 + p.n1 * 0.15;
      p.edge = -(1 - smoothstep(0, 0.14, t)) * 0.14;
    },
  },

  palmLeaf: {
    base: [96, 176, 138],
    rough: 0.44,
    strength: 0.9,
    fields: [[4, 4, 4, 103], [60, 60, 2, 104]],
    pixel(p) {
      // v runs along the leaf, the midrib sits at u = 0.5
      const side = Math.abs(p.x - 0.5) * 2;
      const vein = Math.sin((p.y * 22 - side * 2.6) * TAU) * 0.5 + 0.5;
      const rib = smoothstep(0.12, 0.02, side);
      shade(p, 0.72 + vein * 0.22 + p.n0 * 0.2);
      tint(p, [34, 92, 92], smoothstep(0.35, 1, side) * 0.42);
      tint(p, [214, 226, 168], rib * 0.7);
      tint(p, [206, 168, 78], smoothstep(0.7, 1, p.n0) * 0.4);
      p.h = 0.35 + vein * 0.12 + rib * 0.3 + (p.n1 - 0.5) * 0.03;
      p.rough = 0.38 + p.n0 * 0.2;
    },
  },

  wood: {
    base: [150, 88, 58],
    rough: 0.56,
    strength: 0.8,
    fields: [[26, 2, 4, 105], [6, 3, 4, 106], [130, 4, 2, 107]],
    height(g, s) {
      g.fillStyle = grey(0.2);
      for (let i = 0; i < 4; i++) g.fillRect(i * (s / 4), 0, 4, s);
    },
    pixel(p) {
      const grain = Math.sin((p.n0 * 5 + p.n1 * 3) * TAU) * 0.5 + 0.5;
      shade(p, 0.74 + grain * 0.22 + p.n2 * 0.16);
      tint(p, [58, 28, 30], Math.max(0, -p.edge) * 2.4);
      p.rough = 0.48 + grain * 0.16;
      p.h += grain * 0.05 + p.n2 * 0.04;
    },
  },

  brick: {
    base: [176, 92, 76],
    rough: 0.86,
    strength: 1,
    fields: [[5, 5, 5, 108], [70, 70, 3, 109]],
    height(g, s) {
      raisePanels(g, s, brickLayout(s, 12, 5, 404), { gap: 2.5, low: 0.26, high: 0.6, vary: 0.14, radius: 3 });
    },
    color(g, s) {
      g.fillStyle = 'rgb(196,178,172)';
      g.fillRect(0, 0, s, s);
      for (const p of brickLayout(s, 12, 5, 404)) {
        const k = 0.78 + p.tone * 0.4;
        g.fillStyle = rgb([178 * k, (84 + p.detail * 24) * k, (66 + p.detail * 22) * k]);
        g.fillRect(p.x + 2.5, p.y + 2.5, p.w - 5, p.h - 5);
      }
    },
    pixel(p) {
      shade(p, 0.82 + p.n1 * 0.24 + p.n0 * 0.08);
      tint(p, [64, 36, 72], Math.max(0, -p.edge) * 1.6 + smoothstep(0.6, 1, p.n0) * 0.2);
      p.h += (p.n1 - 0.5) * 0.12;
    },
  },

  paper: {
    base: [246, 240, 222],
    rough: 0.9,
    strength: 0.5,
    fields: [[4, 4, 4, 110], [120, 120, 2, 111]],
    pixel(p) {
      shade(p, 0.95 + p.n1 * 0.05);
      tint(p, [222, 200, 158], smoothstep(0.55, 1, p.n0) * 0.3);
      p.h = 0.5 + p.n0 * 0.12 + p.n1 * 0.03;
    },
  },

  foil: {
    base: [222, 226, 234],
    rough: 0.2,
    metal: 1,
    strength: 1.5,
    fields: [[9, 9, 3, 112], [28, 28, 3, 113]],
    pixel(p) {
      const fold = Math.abs(p.n0 - 0.5) * 2;
      const small = Math.abs(p.n1 - 0.5) * 2;
      shade(p, 0.82 + fold * 0.2);
      p.h = 0.3 + fold * 0.4 + small * 0.14;
      p.rough = 0.16 + small * 0.16;
    },
  },

  water: {
    base: [34, 164, 166],
    rough: 0.06,
    strength: 0.7,
    fields: [[6, 6, 3, 114], [13, 13, 3, 115]],
    pixel(p) {
      const ripple = 1 - Math.abs(p.n0 - 0.5) * 2;
      const fine = 1 - Math.abs(p.n1 - 0.5) * 2;
      p.h = ripple * ripple * 0.34 + fine * 0.14;
      shade(p, 0.78 + ripple * 0.3);
      tint(p, [196, 248, 236], smoothstep(0.9, 1, ripple * 0.7 + fine * 0.35) * 0.6);
    },
  },
};

export const TEXTURE_NAMES = Object.keys(RECIPES);

// ================================================================ sprites
function radialSprite(size, stops) {
  const canvas = makeCanvas(size);
  const g = context(canvas);
  const c = size / 2;
  const grad = g.createRadialGradient(c, c, 0, c, c, c);
  for (const [at, style] of stops) grad.addColorStop(at, style);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return canvas;
}

// Cloudy puffs with a light side (up and left) baked into the colour.
function puffSheet(cell, cols, rows, { seed, light, dark, density = 1, wispy = 0 }) {
  const canvas = makeCanvas(cell * cols, cell * rows);
  const g = context(canvas);
  const image = g.createImageData(canvas.width, canvas.height);
  const d = image.data;
  const big = tileField(SIZE, 6, 6, 5, seed);
  const fine = tileField(SIZE, 18, 18, 4, seed + 1);
  const mask = SIZE - 1;
  const step = 256 / cell;
  const rng = new Rng(seed);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const ox = rng.int(0, mask);
      const oy = rng.int(0, mask);
      for (let y = 0; y < cell; y++) {
        for (let x = 0; x < cell; x++) {
          const u = ((x + 0.5) / cell) * 2 - 1;
          const v = ((y + 0.5) / cell) * 2 - 1;
          const sx = (x * step) | 0;
          const sy = (y * step) | 0;
          const at = ((sy + oy) & mask) * SIZE + ((sx + ox) & mask);
          const lit = ((sy + oy - 13) & mask) * SIZE + ((sx + ox - 9) & mask);
          const n = big[at] * 0.7 + fine[at] * 0.3;
          const nl = big[lit] * 0.7 + fine[lit] * 0.3;
          const radius = Math.sqrt(u * u + v * v);
          const body = smoothstep(0.96, 0.2, radius + (0.5 - n) * 0.85);
          const edge = smoothstep(1, 0.8, radius);
          const alpha = clamp(body * edge * density * lerp(1, smoothstep(0.3, 0.75, n), wispy), 0, 1);
          const glow = clamp(0.5 + (n - nl) * 2.6 - v * 0.3 - u * 0.12, 0, 1);
          const q = ((row * cell + y) * canvas.width + col * cell + x) * 4;
          d[q] = lerp(dark[0], light[0], glow);
          d[q + 1] = lerp(dark[1], light[1], glow);
          d[q + 2] = lerp(dark[2], light[2], glow);
          d[q + 3] = alpha * 255;
        }
      }
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

// A fire ball that opens, boils and burns out over cols * rows frames.
function flameSheet(cell, cols, rows) {
  const canvas = makeCanvas(cell * cols, cell * rows);
  const g = context(canvas);
  const image = g.createImageData(canvas.width, canvas.height);
  const d = image.data;
  const big = tileField(SIZE, 7, 7, 4, 501);
  const fine = tileField(SIZE, 20, 20, 4, 502);
  const mask = SIZE - 1;
  const step = 256 / cell;
  const frames = cols * rows;
  for (let f = 0; f < frames; f++) {
    const t = frames > 1 ? f / (frames - 1) : 0.28;
    const col = f % cols;
    const row = Math.floor(f / cols);
    const radius = lerp(0.52, 0.98, Math.sqrt(t));
    const burn = smoothstep(0.3, 1, t) * 0.8;
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const u = ((x + 0.5) / cell) * 2 - 1;
        const v = ((y + 0.5) / cell) * 2 - 1;
        const sx = (x * step) | 0;
        const sy = (y * step) | 0;
        const a = big[((sy + f * 9) & mask) * SIZE + ((sx + 40) & mask)];
        const b = fine[((sy + f * 17 + 90) & mask) * SIZE + ((sx + f * 3) & mask)];
        const n = a * 0.62 + b * 0.38;
        const r = Math.sqrt(u * u + v * v) / radius;
        const border = smoothstep(1, 0.86, Math.sqrt(u * u + v * v));
        const body = clamp(1.25 - r * 1.1 + (n - 0.5) * 1.2 - burn, 0, 1);
        const heat = clamp(body * (1.25 - t * 0.6), 0, 1);
        const q = ((row * cell + y) * canvas.width + col * cell + x) * 4;
        d[q] = clamp(heat * 2.3 + 0.28, 0, 1) * 255;
        d[q + 1] = clamp(Math.pow(heat, 1.25) * 1.12 + 0.04, 0, 1) * 255;
        d[q + 2] = clamp(Math.pow(heat, 3.2) * 0.86 + 0.02, 0, 1) * 255;
        d[q + 3] = smoothstep(0.04, 0.36, body) * border * 255;
      }
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

function streakSprite() {
  const w = 128;
  const h = 32;
  const canvas = makeCanvas(w, h);
  const g = context(canvas);
  const image = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const v = Math.abs((y + 0.5) / h - 0.5) * 2;
      // Head at the right end, tail fading to the left.
      const along = Math.pow(u, 1.8) * smoothstep(1, 0.93, u);
      const across = Math.exp(-v * v * lerp(28, 7, u));
      const a = along * across;
      const q = (y * w + x) * 4;
      image.data[q] = 255;
      image.data[q + 1] = 200 + a * 55;
      image.data[q + 2] = 130 + a * 125;
      image.data[q + 3] = a * smoothstep(1, 0.75, v) * 255;
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

function fitText(g, text, font, maxSize, maxWidth, maxHeight, lineHeight = 1.08) {
  const lines = String(text).split('\n');
  let size = maxSize;
  for (let i = 0; i < 3; i++) {
    g.font = font(size);
    const widest = Math.max(1, ...lines.map((l) => g.measureText(l).width));
    size = Math.min(size, size * (maxWidth / widest), maxHeight / (lines.length * lineHeight));
  }
  g.font = font(size);
  return { lines, size, step: size * lineHeight };
}

const PRINT_FONT = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
const printFont = (weight) => (size) => `${weight} ${size}px ${PRINT_FONT}`;

const SPRITES = {
  glow: () => radialSprite(128, [[0, 'rgba(255,255,255,1)'], [0.12, 'rgba(255,255,255,0.78)'], [0.32, 'rgba(255,255,255,0.28)'], [0.62, 'rgba(255,255,255,0.07)'], [1, 'rgba(255,255,255,0)']]),
  ember: () => radialSprite(64, [[0, 'rgba(255,250,220,1)'], [0.22, 'rgba(255,206,110,0.95)'], [0.5, 'rgba(255,120,30,0.4)'], [1, 'rgba(255,60,10,0)']]),
  shadow: () => radialSprite(128, [[0, 'rgba(20,8,40,0.8)'], [0.45, 'rgba(20,8,40,0.45)'], [1, 'rgba(20,8,40,0)']]),
  ring: () => radialSprite(256, [[0, 'rgba(255,255,255,0)'], [0.62, 'rgba(255,255,255,0)'], [0.8, 'rgba(255,255,255,0.26)'], [0.9, 'rgba(255,255,255,1)'], [0.95, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]),
  spark: streakSprite,

  smoke: () => puffSheet(256, 1, 1, { seed: 510, light: [236, 222, 232], dark: [86, 70, 104], density: 1 }),
  smokeAtlas: () => puffSheet(256, 2, 2, { seed: 520, light: [236, 222, 232], dark: [86, 70, 104], density: 1 }),
  dust: () => puffSheet(128, 1, 1, { seed: 530, light: [255, 236, 206], dark: [176, 140, 146], density: 0.72, wispy: 0.4 }),
  steam: () => puffSheet(128, 1, 1, { seed: 540, light: [255, 255, 255], dark: [186, 206, 230], density: 0.7, wispy: 0.6 }),

  flame: () => flameSheet(256, 1, 1),
  flameAtlas: () => flameSheet(128, 4, 4),

  flare() {
    const s = 256;
    const canvas = radialSprite(s, [[0, 'rgba(255,255,255,1)'], [0.08, 'rgba(255,250,230,0.7)'], [0.3, 'rgba(255,220,170,0.14)'], [1, 'rgba(255,200,140,0)']]);
    const g = context(canvas);
    g.globalCompositeOperation = 'lighter';
    for (const [angle, length, width, alpha] of [[0, 1, 5, 0.9], [Math.PI / 2, 0.62, 4, 0.7], [Math.PI / 4, 0.34, 3, 0.4], [-Math.PI / 4, 0.34, 3, 0.4]]) {
      g.save();
      g.translate(s / 2, s / 2);
      g.rotate(angle);
      const reach = (s / 2) * length;
      const grad = g.createLinearGradient(-reach, 0, reach, 0);
      grad.addColorStop(0, 'rgba(255,230,190,0)');
      grad.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
      grad.addColorStop(1, 'rgba(255,230,190,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(-reach, 0);
      g.quadraticCurveTo(0, -width, reach, 0);
      g.quadraticCurveTo(0, width, -reach, 0);
      g.fill();
      g.restore();
    }
    return canvas;
  },

  muzzle() {
    const s = 256;
    const canvas = makeCanvas(s);
    const g = context(canvas);
    const rng = new Rng(601);
    g.translate(s / 2, s / 2);
    g.globalCompositeOperation = 'lighter';
    for (const [scale, style] of [[1, 'rgba(255,110,20,0.5)'], [0.76, 'rgba(255,190,60,0.75)'], [0.48, 'rgba(255,250,220,1)']]) {
      const spikes = 9;
      g.fillStyle = style;
      g.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const a = (i / (spikes * 2)) * TAU;
        const r = (i % 2 ? rng.range(0.16, 0.26) : rng.range(0.6, 0.96)) * (s / 2) * scale;
        if (i) g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
    }
    return canvas;
  },

  scorch() {
    const s = 256;
    const canvas = makeCanvas(s);
    const g = context(canvas);
    const image = g.createImageData(s, s);
    const noise = tileField(SIZE, 8, 8, 5, 505);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const u = ((x + 0.5) / s) * 2 - 1;
        const v = ((y + 0.5) / s) * 2 - 1;
        const r = Math.sqrt(u * u + v * v);
        const n = noise[y * SIZE + x];
        const a = smoothstep(0.95, 0.25, r + (0.5 - n) * 0.8) * smoothstep(1, 0.8, r);
        const q = (y * s + x) * 4;
        image.data[q] = 26 + n * 22;
        image.data[q + 1] = 14 + n * 14;
        image.data[q + 2] = 30 + n * 18;
        image.data[q + 3] = a * 225;
      }
    }
    g.putImageData(image, 0, 0);
    return canvas;
  },

  droplet() {
    const s = 64;
    const canvas = makeCanvas(s);
    const g = context(canvas);
    const grad = g.createRadialGradient(s * 0.42, s * 0.54, 1, s / 2, s * 0.6, s * 0.34);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(160,240,236,0.8)');
    grad.addColorStop(1, 'rgba(60,180,190,0.35)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(s / 2, s * 0.06);
    g.bezierCurveTo(s * 0.62, s * 0.36, s * 0.8, s * 0.48, s * 0.8, s * 0.64);
    g.arc(s / 2, s * 0.64, s * 0.3, 0, Math.PI);
    g.bezierCurveTo(s * 0.2, s * 0.48, s * 0.38, s * 0.36, s / 2, s * 0.06);
    g.fill();
    return canvas;
  },

  // A repossession notice, as found fluttering all over town.
  paper() {
    const w = 192;
    const h = 256;
    const canvas = makeCanvas(w, h);
    const g = context(canvas);
    const rng = new Rng(602);
    g.fillStyle = '#f7f1df';
    g.fillRect(2, 2, w - 4, h - 4);
    g.strokeStyle = 'rgba(120,100,120,0.5)';
    g.strokeRect(2.5, 2.5, w - 5, h - 5);
    g.fillStyle = '#5c2f96';
    g.fillRect(14, 14, w - 28, 26);
    g.fillStyle = '#f7f1df';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = printFont(800)(16);
    g.fillText('REPOSSESSION', w / 2, 28);
    g.fillStyle = 'rgba(60,48,80,0.62)';
    for (let y = 54; y < h - 52; y += 11) g.fillRect(16, y, (w - 32) * rng.range(0.62, 1), 4);
    g.save();
    g.translate(w * 0.6, h * 0.72);
    g.rotate(-0.28);
    g.strokeStyle = 'rgba(209,31,45,0.9)';
    g.lineWidth = 5;
    g.strokeRect(-58, -20, 116, 40);
    g.fillStyle = 'rgba(209,31,45,0.9)';
    g.font = printFont(900)(29);
    g.fillText('OVERDUE', 0, 1);
    g.restore();
    return canvas;
  },

  priceTag() {
    const w = 256;
    const h = 128;
    const canvas = makeCanvas(w, h);
    const g = context(canvas);
    g.beginPath();
    g.moveTo(44, 8);
    g.lineTo(w - 10, 8);
    g.lineTo(w - 10, h - 8);
    g.lineTo(44, h - 8);
    g.lineTo(8, h / 2);
    g.closePath();
    g.fillStyle = '#ffd23c';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = '#b3261e';
    g.stroke();
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(42, h / 2, 10, 0, TAU);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#b3261e';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = printFont(900)(56);
    g.fillText('3.50', 152, h / 2 - 6);
    g.font = printFont(700)(18);
    g.fillText('AS SEEN', 152, h - 27);
    return canvas;
  },

  stamp() {
    const w = 512;
    const h = 192;
    const canvas = makeCanvas(w, h);
    const g = context(canvas);
    const rng = new Rng(603);
    g.strokeStyle = '#d11f2d';
    g.fillStyle = '#d11f2d';
    g.lineWidth = 13;
    roundRect(g, 14, 14, w - 28, h - 28, 16);
    g.stroke();
    g.lineWidth = 4;
    roundRect(g, 30, 30, w - 60, h - 60, 9);
    g.stroke();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fitText(g, 'REPOSSESSED', printFont(900), 100, w - 90, h - 70);
    g.fillText('REPOSSESSED', w / 2, h / 2 + 4);
    // Uneven ink
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(0,0,0,${rng.range(0.2, 0.9)})`;
      g.beginPath();
      g.arc(rng.range(0, w), rng.range(0, h), rng.range(0.5, 2.6), 0, TAU);
      g.fill();
    }
    return canvas;
  },

  // Grey-blue, slightly bloodshot nights, still paying attention.
  iris() {
    const s = 256;
    const canvas = makeCanvas(s);
    const g = context(canvas);
    const rng = new Rng(604);
    const c = s / 2;
    const r = s * 0.47;
    const grad = g.createRadialGradient(c, c, r * 0.2, c, c, r);
    grad.addColorStop(0, '#b08a52');
    grad.addColorStop(0.34, '#7f9aa6');
    grad.addColorStop(0.72, '#4f7796');
    grad.addColorStop(0.9, '#27415e');
    grad.addColorStop(1, '#131c30');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(c, c, r, 0, TAU);
    g.fill();
    for (let i = 0; i < 260; i++) {
      const a = rng.range(0, TAU);
      const from = r * rng.range(0.34, 0.5);
      const to = r * rng.range(0.6, 0.9);
      g.strokeStyle = rng.next() < 0.6 ? `rgba(206,226,234,${rng.range(0.08, 0.36)})` : `rgba(18,34,56,${rng.range(0.1, 0.36)})`;
      g.lineWidth = rng.range(0.6, 1.9);
      g.beginPath();
      g.moveTo(c + Math.cos(a) * from, c + Math.sin(a) * from);
      const b = a + rng.range(-0.08, 0.08);
      g.lineTo(c + Math.cos(b) * to, c + Math.sin(b) * to);
      g.stroke();
    }
    const pupil = g.createRadialGradient(c, c, 0, c, c, r * 0.42);
    pupil.addColorStop(0, 'rgba(6,6,14,1)');
    pupil.addColorStop(0.84, 'rgba(6,6,14,1)');
    pupil.addColorStop(1, 'rgba(6,6,14,0)');
    g.fillStyle = pupil;
    g.beginPath();
    g.arc(c, c, r * 0.42, 0, TAU);
    g.fill();
    return canvas;
  },

  // One palm frond for distant trees, stem at the left edge.
  frond() {
    const w = 512;
    const h = 256;
    const canvas = makeCanvas(w, h);
    const g = context(canvas);
    const rng = new Rng(605);
    const spine = (t) => [w * (0.02 + t * 0.94), h * (0.42 - Math.sin(t * Math.PI * 0.62) * 0.26 + t * t * 0.4)];
    for (let i = 0; i < 64; i++) {
      const t = 0.07 + (i / 64) * 0.9;
      const [x, y] = spine(t);
      const length = h * 0.5 * Math.sin(Math.PI * (0.16 + t * 0.8)) * rng.range(0.8, 1);
      for (const side of [-1, 1]) {
        const a = side * 1.02 + t * 0.62;
        const tx = x + Math.cos(a) * length;
        const ty = y + Math.sin(a) * length;
        const k = rng.range(0.75, 1.15);
        g.fillStyle = side < 0 ? rgb([138 * k, 208 * k, 166 * k]) : rgb([62 * k, 138 * k, 118 * k]);
        g.beginPath();
        g.moveTo(x - 5, y);
        g.quadraticCurveTo((x + tx) / 2 - 5, (y + ty) / 2 - 3, tx, ty);
        g.quadraticCurveTo((x + tx) / 2 + 6, (y + ty) / 2 + 3, x + 5, y);
        g.fill();
      }
    }
    g.strokeStyle = '#d8dca0';
    g.lineCap = 'round';
    for (let i = 0; i < 40; i++) {
      const [x0, y0] = spine(i / 40);
      const [x1, y1] = spine((i + 1) / 40);
      g.lineWidth = lerp(8, 1.5, i / 40);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    }
    return canvas;
  },
};

const ATLAS_LAYOUT = { smokeAtlas: { cols: 2, rows: 2 }, flameAtlas: { cols: 4, rows: 4 } };

export const SPRITE_NAMES = Object.keys(SPRITES);

// ================================================================ library
function seedFrom(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Accepts '800 Arial', 'italic 700 48px Georgia', or just a family.
function parseFont(font) {
  const match = /^\s*(italic\s+)?(\d{3}|bold|normal)?\s*(?:(\d+(?:\.\d+)?)px\s+)?(.*)$/.exec(font || '');
  const style = match && match[1] ? 'italic ' : '';
  const weight = (match && match[2]) || '800';
  const family = (match && match[4] && match[4].trim()) || PRINT_FONT;
  return {
    max: match && match[3] ? Number(match[3]) : Infinity,
    css: (size) => `${style}${weight} ${size}px ${family}`,
  };
}

export class TextureLibrary {
  constructor(renderer) {
    const limit = renderer && renderer.capabilities ? renderer.capabilities.getMaxAnisotropy() : 1;
    this.anisotropy = Math.min(8, limit);
    this._sets = new Map();
    this._sprites = new Map();
    this._labels = new Map();
  }

  get(name) {
    const cached = this._sets.get(name);
    if (cached) return cached;

    const at = name.indexOf('@');
    if (at > 0) {
      const set = this._repeat(this.get(name.slice(0, at)), name.slice(at + 1));
      this._sets.set(name, set);
      return set;
    }

    const recipe = RECIPES[name];
    if (!recipe) {
      console.warn(`TextureLibrary: no surface called "${name}", using concrete`);
      const fallback = this.get('concrete');
      this._sets.set(name, fallback);
      return fallback;
    }

    const built = buildSurface(recipe, seedFrom(name));
    const set = {
      map: this._surface(built.color, true, `${name}.map`),
      normalMap: this._surface(built.normal, false, `${name}.normal`),
      roughnessMap: this._surface(built.orm, false, `${name}.orm`),
    };
    if (built.emissive) set.emissiveMap = this._surface(built.emissive, true, `${name}.emissive`);
    this._sets.set(name, set);
    return set;
  }

  has(name) {
    return Object.prototype.hasOwnProperty.call(RECIPES, name.split('@')[0]);
  }

  // Build surfaces ahead of time, one per task, so the picture keeps moving meanwhile.
  async prewarm(names) {
    for (const name of names) {
      if (this._sets.has(name)) continue;
      this.get(name);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  sprite(name) {
    const cached = this._sprites.get(name);
    if (cached) return cached;
    let draw = SPRITES[name];
    if (!draw) {
      console.warn(`TextureLibrary: no sprite called "${name}", using glow`);
      draw = SPRITES.glow;
    }
    const texture = new THREE.CanvasTexture(draw());
    texture.name = `sprite.${name}`;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = Math.min(4, this.anisotropy);
    texture.userData = { ...(ATLAS_LAYOUT[name] || { cols: 1, rows: 1 }) };
    this._sprites.set(name, texture);
    return texture;
  }

  // Printed text. w and h are pixels; lines break at \n; the size fits itself.
  //   bg      background colour, or null for a transparent stencil
  //   border  colour, or true for the text colour
  //   wear    0..1, how long it has been outdoors
  label(text, { w = 512, h = 256, bg = '#ffc62e', fg = '#141b3c', font = '', border = null, wear = 0.35, align = 'center', radius = 0.08 } = {}) {
    const key = JSON.stringify([text, w, h, bg, fg, font, border, wear, align, radius]);
    const cached = this._labels.get(key);
    if (cached) return cached;

    const canvas = makeCanvas(w, h);
    const g = context(canvas);
    const unit = Math.min(w, h);
    const rng = new Rng(seedFrom(key));

    if (bg) {
      roundRect(g, 0, 0, w, h, unit * radius);
      g.fillStyle = bg;
      g.fill();
    }
    let pad = unit * 0.09;
    if (border) {
      const line = unit * 0.035;
      g.lineWidth = line;
      g.strokeStyle = border === true ? fg : border;
      roundRect(g, line * 1.4, line * 1.4, w - line * 2.8, h - line * 2.8, unit * radius * 0.7);
      g.stroke();
      pad = unit * 0.14;
    }

    const parsed = parseFont(font);
    const fitted = fitText(g, text, parsed.css, Math.min(parsed.max, h), w - pad * 2, h - pad * 2);
    g.fillStyle = fg;
    g.textBaseline = 'middle';
    g.textAlign = align;
    const tx = align === 'left' ? pad : align === 'right' ? w - pad : w / 2;
    const top = h / 2 - ((fitted.lines.length - 1) * fitted.step) / 2 + fitted.size * 0.04;
    fitted.lines.forEach((l, i) => g.fillText(l, tx, top + i * fitted.step));

    if (wear > 0) {
      // A stencil loses paint; a sign collects scuffs.
      g.globalCompositeOperation = bg ? 'source-atop' : 'destination-out';
      const marks = Math.round(60 * wear);
      for (let i = 0; i < marks; i++) {
        const a = rng.range(0.08, 0.42) * (bg ? 0.7 : 1.6);
        const style = bg
          ? (rng.next() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(48,26,56,${a})`)
          : `rgba(0,0,0,${Math.min(1, a)})`;
        const x = rng.range(0, w);
        const y = rng.range(0, h);
        if (rng.next() < 0.5) {
          const angle = rng.range(-0.6, 0.6);
          const length = rng.range(0.04, 0.28) * w;
          g.strokeStyle = style;
          g.lineWidth = rng.range(0.5, 1.8);
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
          g.stroke();
        } else {
          g.fillStyle = style;
          g.beginPath();
          g.ellipse(x, y, rng.range(1, unit * 0.025), rng.range(1, unit * 0.014), rng.range(0, 3), 0, TAU);
          g.fill();
        }
      }
      g.globalCompositeOperation = 'source-over';
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.name = `label.${String(text).slice(0, 24)}`;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    this._labels.set(key, texture);
    return texture;
  }

  dispose() {
    for (const set of this._sets.values()) {
      for (const texture of Object.values(set)) texture.dispose();
    }
    for (const texture of this._sprites.values()) texture.dispose();
    for (const texture of this._labels.values()) texture.dispose();
    this._sets.clear();
    this._sprites.clear();
    this._labels.clear();
  }

  _surface(canvas, srgb, name) {
    const texture = new THREE.CanvasTexture(canvas);
    texture.name = name;
    texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = this.anisotropy;
    return texture;
  }

  // Clones share the image, so a different repeat costs no extra texture memory.
  _repeat(set, spec) {
    const parts = spec.split(',').map(Number);
    const rx = parts[0] > 0 ? parts[0] : 1;
    const ry = parts[1] > 0 ? parts[1] : rx;
    const out = {};
    for (const [slot, texture] of Object.entries(set)) {
      const clone = texture.clone();
      clone.repeat.set(rx, ry);
      clone.needsUpdate = true;
      out[slot] = clone;
    }
    return out;
  }
}