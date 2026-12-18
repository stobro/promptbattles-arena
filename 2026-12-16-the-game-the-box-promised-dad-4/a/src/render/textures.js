// HOME BY SIX — canvas-drawn texture library. No image files: everything is painted here, once.
//
// Conventions:
//   * Colour maps are sRGB, data maps (normals, noise, the particle atlas) are linear.
//   * Tiling maps wrap seamlessly. Geometry sets the density with scaleUV() (see geo.js).
//   * 'steel', 'concrete', 'domeTile', 'rubber' and 'towerWall' are near-neutral and are tinted by
//     the material colour; the armour, bark, wood, livery and paper maps carry their own colour.
//   * 'skinFace' / 'skinN' are equirectangular head maps for the round primitives of geo.js
//     (u = 0.5 faces +Z, u = 0.75 is +X, v = 1 is the crown). Feature positions: FACE_UV.
//   * 'eye' is an iris disc centred in the square (radius EYE_UV.irisRadius of the width).
//   * 'frond' is alpha-tested: the stem runs from the bottom (v = 0) to the tip (v = 1).
//   * 'windows' is the emissive companion of 'towerWall' (same 8 x 4 window layout).

import * as THREE from 'three';
import { RNG, TAU, lerp, smoothstep, lerpHex, hexToCss } from '../core/engine.js';
import { PALETTE } from '../data/config.js';
import { HERO, VILLAIN } from '../data/story.js';
import { PARTICLE_ATLAS } from './shaders.js';

export const FACE_UV = {
  centerU: 0.5,
  eyeU: 0.056,        // half the distance between the eyes
  eyeV: 0.54,
  browV: 0.6,
  noseV: 0.44,
  mouthV: 0.345,
  mouthHalfU: 0.05,
  chinV: 0.2,
  jawU: 0.22,
  earU: 0.25,
  hairlineV: 0.765
};

export const EYE_UV = { irisRadius: 0.4, pupilRadius: 0.145 };

const FONT_DISPLAY = '"Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif';
const FONT_TEXT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const FONT_KID = '"Comic Sans MS", "Chalkboard SE", "Marker Felt", "Segoe Print", cursive';

const _tex = Object.create(null);
const _tiles = new Map();
let _maxAniso = 4;
let _ready = false;
let _warned = false;

// ------------------------------------------------------------------ canvas helpers
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toCss(c) {
  return typeof c === 'number' ? hexToCss(c) : c;
}

function rgba(hex, a) {
  return 'rgba(' + ((hex >> 16) & 255) + ',' + ((hex >> 8) & 255) + ',' + (hex & 255) + ',' + a + ')';
}

function finishTexture(canvas, opts = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  const rep = opts.repeat === undefined ? true : opts.repeat;
  if (rep) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (typeof rep === 'number') t.repeat.set(rep, rep);
    else if (Array.isArray(rep)) t.repeat.set(rep[0], rep[1]);
  } else {
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  }
  t.anisotropy = Math.max(1, Math.min(opts.aniso || _maxAniso, _maxAniso));
  t.generateMipmaps = opts.mips !== false;
  t.minFilter = opts.mips === false ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  if (opts.name) t.name = opts.name;
  t.needsUpdate = true;
  return t;
}

// draw(ctx, w, h) paints the canvas. Options: srgb (default true), repeat (true | false | n | [x, y]),
// aniso, mips.
export function makeCanvasTexture(w, h, draw, opts = {}) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (draw) draw(ctx, w, h);
  return finishTexture(c, opts);
}

// Converts a greyscale height canvas (white = high) to a tangent-space normal map. Edges wrap.
export function heightToNormal(canvas, strength = 2, opts = {}) {
  const w = canvas.width;
  const h = canvas.height;
  const src = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const d = img.data;
  const k = strength / 255;
  for (let y = 0; y < h; y++) {
    const yu = ((y - 1 + h) % h) * w;
    const yd = ((y + 1) % h) * w;
    const yc = y * w;
    for (let x = 0; x < w; x++) {
      const xl = (x - 1 + w) % w;
      const xr = (x + 1) % w;
      const dx = (src[(yc + xr) * 4] - src[(yc + xl) * 4]) * k;
      const dy = (src[(yd + x) * 4] - src[(yu + x) * 4]) * k;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (yc + x) * 4;
      d[i] = (-dx * inv * 0.5 + 0.5) * 255;
      d[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      d[i + 2] = (inv * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return finishTexture(out, Object.assign({ srgb: false, repeat: true }, opts));
}

// A sign, label or screen. Options: w, h, bg (css | hex | null for transparent), fg, font (family),
// rot (radians), border (px), borderColor, sub (second line), subColor, weight, italic, pad (0..0.4).
export function labelTexture(text, opts = {}) {
  const {
    w = 512, h = 128, bg = '#ffffff', fg = '#16171c', font = FONT_DISPLAY, rot = 0,
    border = 0, borderColor = null, sub = null, subColor = null, weight = '900', italic = false, pad = 0.08
  } = opts;
  return makeCanvasTexture(w, h, (ctx) => {
    if (bg !== null && bg !== undefined && bg !== 'transparent') {
      ctx.fillStyle = toCss(bg);
      ctx.fillRect(0, 0, w, h);
    }
    if (border > 0) {
      ctx.strokeStyle = toCss(borderColor !== null ? borderColor : fg);
      ctx.lineWidth = border;
      ctx.strokeRect(border * 1.5, border * 1.5, w - border * 3, h - border * 3);
    }
    const sideways = Math.abs(Math.sin(rot)) > 0.7;
    const boxW = (sideways ? h : w) * (1 - pad * 2) - border * 4;
    const boxH = (sideways ? w : h) * (1 - pad * 2) - border * 4;
    const lines = String(text).split('\n');
    const mainH = sub ? boxH * 0.7 : boxH;
    const style = (italic ? 'italic ' : '') + weight + ' ';
    let px = Math.max(6, Math.floor(mainH / lines.length / 1.1));
    ctx.font = style + px + 'px ' + font;
    let widest = 1;
    for (let i = 0; i < lines.length; i++) widest = Math.max(widest, ctx.measureText(lines[i]).width);
    if (widest > boxW) px = Math.max(6, Math.floor(px * boxW / widest));
    ctx.save();
    ctx.translate(w / 2, h / 2);
    if (rot) ctx.rotate(rot);
    ctx.font = style + px + 'px ' + font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = toCss(fg);
    const lh = px * 1.08;
    const top = -(sub ? boxH * 0.15 : 0) - (lines.length - 1) * lh * 0.5;
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 0, top + i * lh + px * 0.04);
    if (sub) {
      let sp = Math.max(6, Math.floor(boxH * 0.2));
      ctx.font = '700 ' + sp + 'px ' + FONT_TEXT;
      const sw = ctx.measureText(sub).width;
      if (sw > boxW) {
        sp = Math.max(6, Math.floor(sp * boxW / sw));
        ctx.font = '700 ' + sp + 'px ' + FONT_TEXT;
      }
      ctx.fillStyle = toCss(subColor !== null ? subColor : fg);
      ctx.fillText(sub, 0, boxH * 0.36);
    }
    ctx.restore();
  }, { repeat: false, srgb: true });
}

// A small canvas of white noise, cached.
function noiseTile(size, seed) {
  const key = size + ':' + seed;
  let c = _tiles.get(key);
  if (c) return c;
  c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rng = new RNG(seed * 7919 + size);
  for (let i = 0; i < size * size; i++) {
    const v = (rng.next() * 255) | 0;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  _tiles.set(key, c);
  return c;
}

// Tileable value noise: the tile repeated repsX x repsY times across the canvas, smoothed.
function noiseLayer(ctx, w, h, repsX, repsY, alpha, mode = 'source-over', seed = 1, size = 64) {
  const tile = noiseTile(size, seed);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = mode;
  ctx.imageSmoothingEnabled = true;
  ctx.scale(w / (size * repsX), h / (size * repsY));
  ctx.fillStyle = ctx.createPattern(tile, 'repeat');
  ctx.fillRect(0, 0, size * repsX, size * repsY);
  ctx.restore();
}

// Calls fn(px, py) for every wrapped copy of (x, y) whose radius r touches the canvas.
function tiled(w, h, x, y, r, fn) {
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const px = x + ox * w;
      const py = y + oy * h;
      if (px < -r || px > w + r || py < -r || py > h + r) continue;
      fn(px, py);
    }
  }
}

function blob(ctx, x, y, r, inner, outer, mid) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, inner);
  if (mid) g.addColorStop(mid[0], mid[1]);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function eblob(ctx, x, y, rx, ry, inner, outer, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.scale(1, ry / rx);
  blob(ctx, 0, 0, rx, inner, outer);
  ctx.restore();
}

function polyPath(ctx, pts, s = 1) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i) ctx.lineTo(pts[i][0] * s, pts[i][1] * s);
    else ctx.moveTo(pts[i][0] * s, pts[i][1] * s);
  }
  ctx.closePath();
}

function text(ctx, str, x, y, px, color, o = {}) {
  ctx.font = (o.italic ? 'italic ' : '') + (o.weight || '900') + ' ' + px + 'px ' + (o.family || FONT_DISPLAY);
  ctx.textAlign = o.align || 'center';
  ctx.textBaseline = o.base || 'middle';
  ctx.fillStyle = color;
  if (o.maxW) {
    const m = ctx.measureText(str).width;
    if (m > o.maxW) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(o.maxW / m, 1);
      ctx.fillText(str, 0, 0);
      ctx.restore();
      return;
    }
  }
  ctx.fillText(str, x, y);
}

// Text along a circle, centred on angle `mid` (0 = top, clockwise).
function arcText(ctx, str, cx, cy, r, mid, px, color) {
  ctx.save();
  ctx.font = '900 ' + px + 'px ' + FONT_DISPLAY;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let a = mid - ctx.measureText(str).width / r / 2;
  for (const chr of str) {
    const cw = ctx.measureText(chr).width;
    a += cw / r / 2;
    ctx.save();
    ctx.translate(cx + Math.sin(a) * r, cy - Math.cos(a) * r);
    ctx.rotate(a);
    ctx.fillText(chr, 0, 0);
    ctx.restore();
    a += cw / r / 2;
  }
  ctx.restore();
}

// Seams at the given x and y positions (0 wraps round), a dark groove with a light lip.
function seamLines(ctx, w, h, xs, ys, dark, light, lw = 2) {
  ctx.lineWidth = lw;
  for (let pass = 0; pass < 2; pass++) {
    ctx.strokeStyle = pass ? light : dark;
    const o = pass ? lw : 0;
    ctx.beginPath();
    for (const x of xs) {
      for (const xx of [x, x + w]) {
        ctx.moveTo(xx + o, 0);
        ctx.lineTo(xx + o, h);
      }
    }
    for (const y of ys) {
      for (const yy of [y, y + h]) {
        ctx.moveTo(0, yy + o);
        ctx.lineTo(w, yy + o);
      }
    }
    ctx.stroke();
  }
}

function scratches(ctx, w, h, rng, count, style, maxLen = 60) {
  ctx.strokeStyle = style;
  for (let i = 0; i < count; i++) {
    const x = rng.range(0, w);
    const y = rng.range(0, h);
    const a = rng.range(0, TAU);
    const len = rng.range(6, maxLen);
    ctx.lineWidth = rng.range(0.5, 1.4);
    tiled(w, h, x, y, len, (px, py) => {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len);
      ctx.stroke();
    });
  }
}

// The Halcyon Reclamation mark: a palm rising out of a setting sun, in a ring.
export function drawHalcyonLogo(ctx, cx, cy, r, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = r * 0.11;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.93, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, r * 0.52, r * 0.46, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = r * 0.1;
  ctx.beginPath();
  ctx.moveTo(-r * 0.04, r * 0.1);
  ctx.quadraticCurveTo(r * 0.1, -r * 0.15, 0, -r * 0.36);
  ctx.stroke();
  ctx.lineWidth = r * 0.085;
  const fr = [[-0.62, -0.2, -0.36, -0.62], [-0.42, -0.6, -0.2, -0.72], [0.46, -0.62, 0.22, -0.74], [0.64, -0.18, 0.4, -0.62], [0.02, -0.74, 0.0, -0.6]];
  for (const f of fr) {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.36);
    ctx.quadraticCurveTo(f[2] * r, f[3] * r, f[0] * r, f[1] * r);
    ctx.stroke();
  }
  ctx.restore();
}

// ------------------------------------------------------------------ armour paint
function makeArmorMarks(size, seed) {
  const rng = new RNG(seed);
  const chips = [];
  const scuffs = [];
  for (let i = 0; i < 54; i++) {
    const r = rng.chance(0.14) ? rng.range(9, 17) : rng.range(2, 7);
    const n = rng.int(6, 9);
    const pts = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + rng.range(-0.25, 0.25);
      const rr = r * rng.range(0.5, 1);
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    chips.push({ x: rng.range(0, size), y: rng.range(0, size), r, pts });
  }
  for (let i = 0; i < 34; i++) {
    const len = rng.range(18, 95);
    const lines = [];
    const n = rng.int(3, 9);
    for (let k = 0; k < n; k++) {
      lines.push({ off: rng.range(-7, 7), sh: rng.range(-10, 10), len: len * rng.range(0.4, 1), w: rng.range(0.6, 1.5) });
    }
    scuffs.push({ x: rng.range(0, size), y: rng.range(0, size), ang: rng.range(-0.5, 0.5) + (rng.chance(0.3) ? Math.PI / 2 : 0), len, lines });
  }
  return { chips, scuffs };
}

function drawChips(ctx, size, marks, layers) {
  for (const c of marks.chips) {
    tiled(size, size, c.x, c.y, c.r * 1.5, (px, py) => {
      ctx.save();
      ctx.translate(px, py);
      for (const [s, style] of layers) {
        polyPath(ctx, c.pts, s);
        ctx.fillStyle = style;
        ctx.fill();
      }
      ctx.restore();
    });
  }
}

function drawScuffs(ctx, size, marks, style) {
  ctx.strokeStyle = style;
  ctx.lineCap = 'round';
  for (const s of marks.scuffs) {
    tiled(size, size, s.x, s.y, s.len, (px, py) => {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(s.ang);
      for (const l of s.lines) {
        ctx.lineWidth = l.w;
        ctx.beginPath();
        ctx.moveTo(l.sh - l.len / 2, l.off);
        ctx.lineTo(l.sh + l.len / 2, l.off);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}

function buildArmor() {
  const S = 512;
  const marks = makeArmorMarks(S, 77);
  const paint = (base, primer, seed) => (ctx, w, h) => {
    const rng = new RNG(seed);
    ctx.fillStyle = hexToCss(base);
    ctx.fillRect(0, 0, w, h);
    noiseLayer(ctx, w, h, 1, 1, 0.3, 'overlay', seed);
    noiseLayer(ctx, w, h, 4, 4, 0.16, 'overlay', seed + 1);
    noiseLayer(ctx, w, h, 8, 8, 0.1, 'overlay', seed + 2);
    for (let i = 0; i < 9; i++) {                       // sun-faded patches
      const x = rng.range(0, w), y = rng.range(0, h), r = rng.range(40, 110);
      tiled(w, h, x, y, r, (px, py) => blob(ctx, px, py, r, rgba(0xffffff, 0.1), rgba(0xffffff, 0)));
    }
    for (let i = 0; i < 22; i++) {                      // grime running down
      const x = rng.range(0, w), y = rng.range(0, h), len = rng.range(50, 190), wd = rng.range(4, 14);
      tiled(w, h, x, y, len, (px, py) => {
        const g = ctx.createLinearGradient(0, py, 0, py + len);
        g.addColorStop(0, rgba(0x0a0c18, 0.2));
        g.addColorStop(1, rgba(0x0a0c18, 0));
        ctx.fillStyle = g;
        ctx.fillRect(px - wd / 2, py, wd, len);
      });
    }
    drawScuffs(ctx, S, marks, rgba(lerpHex(base, 0xffffff, 0.55), 0.5));
    drawChips(ctx, S, marks, [
      [1.35, rgba(lerpHex(base, 0x000000, 0.45), 0.55)],
      [1.12, primer],
      [0.8, '#8d93a0'],
      [0.4, '#b9bec8']
    ]);
    noiseLayer(ctx, w, h, 2, 2, 0.12, 'multiply', seed + 5);
  };
  _tex.armorBlue = makeCanvasTexture(S, S, paint(PALETTE.armorBlue, '#aab2c8', 101), { name: 'armorBlue' });
  _tex.armorYellow = makeCanvasTexture(S, S, paint(PALETTE.armorYellow, '#d8cfb4', 131), { name: 'armorYellow' });

  const hc = makeCanvas(S, S);
  const hx = hc.getContext('2d');
  hx.fillStyle = '#808080';
  hx.fillRect(0, 0, S, S);
  noiseLayer(hx, S, S, 8, 8, 0.1, 'source-over', 90);     // orange peel
  noiseLayer(hx, S, S, 2, 2, 0.12, 'source-over', 91);    // shallow dents
  drawScuffs(hx, S, marks, 'rgba(0,0,0,0.35)');
  drawChips(hx, S, marks, [[1.12, '#5c5c5c'], [0.8, '#484848']]);
  _tex.armorN = heightToNormal(hc, 1.6, { name: 'armorN' });
}

// The stencilled badge decal (transparent): municipal seal and Walt's number.
function buildBadge() {
  _tex.badge = makeCanvasTexture(512, 256, (ctx, w, h) => {
    const navy = hexToCss(PALETTE.armorBlueDark);
    const cx = 118, cy = 128;
    ctx.strokeStyle = navy;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, 98, 0, TAU);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 62, 0, TAU);
    ctx.stroke();
    arcText(ctx, HERO.employer.toUpperCase(), cx, cy, 80, 0, 17, navy);
    arcText(ctx, '· YARD 6 ·', cx, cy, 80, Math.PI, 15, navy);
    // seal: a dome on a stepped base, under a palm
    ctx.fillStyle = navy;
    ctx.beginPath();
    ctx.arc(cx - 8, cy + 22, 30, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 46, cy + 22, 76, 7);
    ctx.fillRect(cx - 52, cy + 32, 88, 7);
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + 34, cy + 22);
    ctx.quadraticCurveTo(cx + 42, cy - 8, cx + 34, cy - 30);
    ctx.stroke();
    for (const f of [[-22, 2], [-12, -16], [14, -14], [22, 6]]) {
      ctx.beginPath();
      ctx.moveTo(cx + 34, cy - 30);
      ctx.quadraticCurveTo(cx + 34 + f[0] * 0.6, cy - 30 + f[1] - 8, cx + 34 + f[0], cy - 30 + f[1]);
      ctx.stroke();
    }
    // stencil text with bridges
    text(ctx, HERO.badge, 366, 100, 60, navy, { maxW: 262 });
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    for (let x = 242; x < 500; x += 21) ctx.fillRect(x, 62, 3, 76);
    ctx.globalCompositeOperation = 'source-over';
    text(ctx, 'HAZARD ABATEMENT', 366, 158, 23, navy, { maxW: 262 });
    text(ctx, 'TECHNICIAN II', 366, 190, 20, navy, { maxW: 262 });
    ctx.fillStyle = navy;
    ctx.fillRect(236, 208, 262, 5);
    // seventeen years of wear
    const rng = new RNG(17);
    ctx.globalCompositeOperation = 'destination-out';
    scratches(ctx, w, h, rng, 60, 'rgba(0,0,0,0.8)', 70);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = 'rgba(0,0,0,' + rng.range(0.3, 0.9) + ')';
      ctx.fillRect(rng.range(0, w), rng.range(0, h), rng.range(1, 4), rng.range(1, 4));
    }
    ctx.globalCompositeOperation = 'source-over';
  }, { repeat: false, name: 'badge' });
}

// ------------------------------------------------------------------ steel, concrete, tiles
function buildSteel() {
  const S = 512;
  const half = S / 2;
  const rivets = [];
  for (let k = 16; k < S; k += 32) {
    for (const s of [0, half]) {
      rivets.push([s + 10, k], [s - 10 + S, k], [k, s + 10], [k, s - 10 + S]);
    }
  }
  _tex.steel = makeCanvasTexture(S, S, (ctx, w, h) => {
    const rng = new RNG(202);
    ctx.fillStyle = '#c4c9d2';
    ctx.fillRect(0, 0, w, h);
    noiseLayer(ctx, w, h, 1, 32, 0.45, 'overlay', 21, 16);   // long brushed streaks
    noiseLayer(ctx, w, h, 1, 8, 0.3, 'overlay', 22);
    noiseLayer(ctx, w, h, 2, 2, 0.2, 'overlay', 23);
    for (let i = 0; i < 12; i++) {                           // rust and oil near the seams
      const x = rng.pick([0, half]) + rng.range(-20, 20), y = rng.range(0, h), r = rng.range(18, 60);
      const c = rng.chance(0.5) ? 0x8a4a1c : 0x2a2a38;
      tiled(w, h, x, y, r, (px, py) => blob(ctx, px, py, r, rgba(c, 0.16), rgba(c, 0)));
    }
    seamLines(ctx, w, h, [0, half], [0, half], 'rgba(30,34,48,0.8)', 'rgba(255,255,255,0.35)', 2);
    for (const [x, y] of rivets) {
      tiled(w, h, x, y, 6, (px, py) => {
        blob(ctx, px + 1.2, py + 1.6, 5.5, 'rgba(20,22,34,0.55)', 'rgba(20,22,34,0)');
        blob(ctx, px - 0.8, py - 0.8, 3.6, '#f2f4f8', '#8e95a4');
      });
    }
    scratches(ctx, w, h, rng, 90, 'rgba(255,255,255,0.3)', 80);
    scratches(ctx, w, h, rng, 40, 'rgba(20,24,36,0.25)', 50);
  }, { name: 'steel' });

  const hc = makeCanvas(S, S);
  const hx = hc.getContext('2d');
  hx.fillStyle = '#808080';
  hx.fillRect(0, 0, S, S);
  noiseLayer(hx, S, S, 1, 32, 0.12, 'source-over', 21, 16);
  noiseLayer(hx, S, S, 2, 2, 0.1, 'source-over', 24);
  seamLines(hx, S, S, [0, half], [0, half], 'rgba(0,0,0,0.85)', 'rgba(255,255,255,0.25)', 3);
  for (const [x, y] of rivets) {
    tiled(S, S, x, y, 6, (px, py) => blob(hx, px, py, 5, 'rgba(255,255,255,0.95)', 'rgba(255,255,255,0)'));
  }
  _tex.steelN = heightToNormal(hc, 1.8, { name: 'steelN' });
}

function buildConcrete() {
  const S = 512;
  const rng0 = new RNG(303);
  const cracks = [];
  for (let i = 0; i < 6; i++) {
    const pts = [];
    let x = rng0.range(0, S), y = rng0.range(0, S), a = rng0.range(0, TAU);
    for (let k = 0; k < rng0.int(8, 18); k++) {
      pts.push([x, y]);
      a += rng0.range(-0.7, 0.7);
      x += Math.cos(a) * rng0.range(6, 16);
      y += Math.sin(a) * rng0.range(6, 16);
    }
    cracks.push(pts);
  }
  const pits = [];
  for (let i = 0; i < 420; i++) pits.push([rng0.range(0, S), rng0.range(0, S), rng0.range(0.6, 2.2)]);
  const drawCracks = (ctx, style, lw) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    for (const pts of cracks) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          ctx.beginPath();
          for (let k = 0; k < pts.length; k++) {
            if (k) ctx.lineTo(pts[k][0] + ox * S, pts[k][1] + oy * S);
            else ctx.moveTo(pts[k][0] + ox * S, pts[k][1] + oy * S);
          }
          ctx.stroke();
        }
      }
    }
  };
  _tex.concrete = makeCanvasTexture(S, S, (ctx, w, h) => {
    const rng = new RNG(304);
    ctx.fillStyle = '#d6d2da';
    ctx.fillRect(0, 0, w, h);
    noiseLayer(ctx, w, h, 1, 1, 0.3, 'overlay', 41);
    noiseLayer(ctx, w, h, 2, 2, 0.22, 'overlay', 42);
    noiseLayer(ctx, w, h, 4, 4, 0.16, 'overlay', 43);
    noiseLayer(ctx, w, h, 8, 8, 0.16, 'overlay', 44);
    for (let i = 0; i < 16; i++) {                           // water stains below the joint
      const x = rng.range(0, w), len = rng.range(60, 230), wd = rng.range(6, 24);
      tiled(w, h, x, 0, len, (px, py) => {
        const g = ctx.createLinearGradient(0, py, 0, py + len);
        g.addColorStop(0, 'rgba(70,58,84,0.2)');
        g.addColorStop(1, 'rgba(70,58,84,0)');
        ctx.fillStyle = g;
        ctx.fillRect(px - wd / 2, py, wd, len);
      });
    }
    for (const [x, y, r] of pits) {
      ctx.fillStyle = r > 1.6 ? 'rgba(40,36,50,0.4)' : 'rgba(250,250,255,0.35)';
      ctx.fillRect(x, y, r, r);
    }
    drawCracks(ctx, 'rgba(50,44,60,0.5)', 1.1);
    seamLines(ctx, w, h, [0, w / 2], [0], 'rgba(56,50,68,0.75)', 'rgba(255,255,255,0.3)', 3);
  }, { name: 'concrete' });

  const hc = makeCanvas(S, S);
  const hx = hc.getContext('2d');
  hx.fillStyle = '#808080';
  hx.fillRect(0, 0, S, S);
  noiseLayer(hx, S, S, 8, 8, 0.2, 'source-over', 44);
  noiseLayer(hx, S, S, 2, 2, 0.14, 'source-over', 42);
  hx.fillStyle = 'rgba(0,0,0,0.6)';
  for (const [x, y, r] of pits) hx.fillRect(x, y, r + 0.5, r + 0.5);
  drawCracks(hx, 'rgba(0,0,0,0.7)', 1.6);
  seamLines(hx, S, S, [0, S / 2], [0], 'rgba(0,0,0,0.9)', 'rgba(255,255,255,0.2)', 4);
  _tex.concreteN = heightToNormal(hc, 1.7, { name: 'concreteN' });
}

function buildDomeTile() {
  _tex.domeTile = makeCanvasTexture(512, 512, (ctx, w, h) => {
    const rng = new RNG(505);
    const n = 8, ts = w / n;
    ctx.fillStyle = '#8f889c';
    ctx.fillRect(0, 0, w, h);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const l = 234 + rng.range(-10, 10);
        const col = 'rgb(' + Math.round(l + rng.range(-3, 6)) + ',' + Math.round(l) + ',' + Math.round(l + rng.range(-5, 9)) + ')';
        const y = r * ts + 1.5;
        for (const x of [c * ts + (r % 2 ? ts / 2 : 0) + 1.5, c * ts + (r % 2 ? ts / 2 : 0) + 1.5 - w]) {
          if (x > w || x + ts < 0) continue;
          ctx.fillStyle = col;
          ctx.fillRect(x, y, ts - 3, ts - 3);
          const g = ctx.createLinearGradient(x, y, x + ts, y + ts);
          g.addColorStop(0, 'rgba(255,255,255,0.3)');
          g.addColorStop(0.5, 'rgba(255,255,255,0)');
          g.addColorStop(1, 'rgba(60,40,90,0.12)');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, ts - 3, ts - 3);
        }
      }
    }
    scratches(ctx, w, h, rng, 50, 'rgba(90,80,110,0.22)', 40);    // crazing in the glaze
    noiseLayer(ctx, w, h, 4, 4, 0.1, 'overlay', 51);
    noiseLayer(ctx, w, h, 1, 1, 0.12, 'overlay', 52);
  }, { name: 'domeTile' });
}

function buildRubber() {
  _tex.rubber = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const rng = new RNG(606);
    ctx.fillStyle = '#b6b6bb';
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 2;
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.4)';
      ctx.beginPath();
      for (let k = -w; k <= w * 2; k += 16) {
        ctx.moveTo(k + pass, 0);
        ctx.lineTo(k + pass + h, h);
        ctx.moveTo(k + pass, h);
        ctx.lineTo(k + pass + h, 0);
      }
      ctx.stroke();
    }
    noiseLayer(ctx, w, h, 4, 4, 0.3, 'overlay', 61);
    noiseLayer(ctx, w, h, 1, 1, 0.25, 'overlay', 62);
    for (let i = 0; i < 12; i++) {                           // dusty scuffs
      const x = rng.range(0, w), y = rng.range(0, h), r = rng.range(12, 40);
      tiled(w, h, x, y, r, (px, py) => blob(ctx, px, py, r, 'rgba(255,250,240,0.2)', 'rgba(255,250,240,0)'));
    }
  }, { name: 'rubber' });
}

// Lit office windows: 'towerWall' (colour) and 'windows' (emissive) share one layout.
function buildTower() {
  const W = 512, H = 512, cols = 8, rows = 4, cw = W / cols, ch = H / rows;
  const rng = new RNG(4242);
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let lit = null;
      if (rng.chance(0.52)) {
        const p = rng.next();
        lit = p < 0.6 ? '#ffd98a' : p < 0.75 ? '#fff1c8' : p < 0.9 ? '#9fe8ff' : '#ff9ad0';
      }
      cells.push({ x: c * cw + 14, y: r * ch + 34, w: cw - 28, h: ch - 58, lit, blinds: rng.chance(0.3), level: rng.range(0.2, 0.8) });
    }
  }
  _tex.towerWall = makeCanvasTexture(W, H, (ctx) => {
    ctx.fillStyle = '#e9e4f2';
    ctx.fillRect(0, 0, W, H);
    noiseLayer(ctx, W, H, 1, 1, 0.22, 'overlay', 71);
    noiseLayer(ctx, W, H, 4, 4, 0.14, 'overlay', 72);
    noiseLayer(ctx, W, H, 8, 8, 0.08, 'overlay', 73);
    ctx.fillStyle = 'rgba(60,40,110,0.16)';
    for (let c = 0; c < cols; c++) ctx.fillRect(c * cw - 1, 0, 2, H);
    for (let r = 0; r < rows; r++) {                          // floor ledges
      const y = r * ch;
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(0, y + 4, W, 5);
      ctx.fillStyle = 'rgba(50,34,96,0.5)';
      ctx.fillRect(0, y + 9, W, 6);
      ctx.fillStyle = 'rgba(50,34,96,0.14)';
      ctx.fillRect(0, y + 15, W, 8);
    }
    for (const k of cells) {
      ctx.fillStyle = 'rgba(40,28,80,0.5)';
      ctx.fillRect(k.x - 4, k.y - 4, k.w + 8, k.h + 8);
      ctx.fillStyle = '#26263e';
      ctx.fillRect(k.x, k.y, k.w, k.h);
      const g = ctx.createLinearGradient(k.x, k.y, k.x + k.w, k.y + k.h);
      g.addColorStop(0, 'rgba(160,190,255,0.35)');
      g.addColorStop(0.5, 'rgba(160,190,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(k.x, k.y, k.w, k.h);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(k.x - 6, k.y + k.h + 4, k.w + 12, 4);      // sill
      const dg = ctx.createLinearGradient(0, k.y + k.h + 8, 0, k.y + k.h + 26);
      dg.addColorStop(0, 'rgba(50,36,90,0.22)');
      dg.addColorStop(1, 'rgba(50,36,90,0)');
      ctx.fillStyle = dg;
      ctx.fillRect(k.x, k.y + k.h + 8, k.w, 18);
    }
  }, { name: 'towerWall' });
  _tex.windows = makeCanvasTexture(W, H, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    for (const k of cells) {
      if (!k.lit) continue;
      const g = ctx.createLinearGradient(0, k.y, 0, k.y + k.h);
      g.addColorStop(0, k.lit);
      g.addColorStop(1, 'rgba(0,0,0,0.25)');
      ctx.fillStyle = k.lit;
      ctx.fillRect(k.x, k.y, k.w, k.h);
      ctx.fillStyle = g;
      ctx.globalAlpha = 0.6;
      ctx.fillRect(k.x, k.y, k.w, k.h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(k.x + k.w / 2 - 1.5, k.y, 3, k.h);         // mullions
      ctx.fillRect(k.x, k.y + k.h * 0.42, k.w, 3);
      if (k.blinds) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        for (let y = k.y; y < k.y + k.h * k.level; y += 5) ctx.fillRect(k.x, y, k.w, 3);
      }
    }
  }, { name: 'windows' });
}

// ------------------------------------------------------------------ Walt's face
function beardDensity(u, v) {
  const du = Math.abs(u - 0.5);
  if (du > 0.27 || v < 0.1 || v > 0.6) return 0;
  const top = du < 0.2 ? lerp(0.415, 0.47, du / 0.2) : lerp(0.47, 0.58, (du - 0.2) / 0.06);
  let d = smoothstep(0.1, 0.2, v) * (1 - smoothstep(top - 0.02, top + 0.012, v));
  d *= 1 - smoothstep(0.235, 0.268, du);
  d *= lerp(0.55, 1, smoothstep(0.14, 0.24, v));
  const lip = (1 - smoothstep(0.035, 0.055, du)) * (1 - smoothstep(0.012, 0.024, Math.abs(v - FACE_UV.mouthV)));
  return d * (1 - lip * 0.85);
}

// The hairline at |u - 0.5| = du: receding at the temples, down behind the ears to the nape.
function hairLine(du) {
  if (du < 0.15) return FACE_UV.hairlineV + 0.05 * Math.exp(-Math.pow((du - 0.095) / 0.04, 2));
  if (du < 0.25) return lerp(0.775, 0.56, smoothstep(0.15, 0.25, du));
  return lerp(0.56, 0.33, smoothstep(0.25, 0.32, du));
}

function faceLines(ctx, W, H) {
  const F = FACE_UV;
  const X = (u) => u * W;
  const Y = (v) => (1 - v) * H;
  ctx.beginPath();
  [0.652, 0.684, 0.714].forEach((v0, i) => {                  // forehead
    const half = 0.105 - i * 0.012;
    for (let k = 0; k <= 14; k++) {
      const t = k / 14;
      const u = 0.5 - half + t * half * 2;
      const v = v0 + Math.sin(t * Math.PI) * 0.006 + Math.sin(t * 9 + i * 2) * 0.0022;
      if (k === 0) ctx.moveTo(X(u), Y(v));
      else ctx.lineTo(X(u), Y(v));
    }
  });
  for (const s of [-1, 1]) {
    ctx.moveTo(X(0.5 + s * 0.011), Y(F.browV - 0.004));       // frown
    ctx.quadraticCurveTo(X(0.5 + s * 0.014), Y(F.browV + 0.02), X(0.5 + s * 0.01), Y(F.browV + 0.038));
    const cu = 0.5 + s * (F.eyeU + 0.04);                     // crow's feet
    for (let k = -1; k <= 1; k++) {
      ctx.moveTo(X(cu), Y(F.eyeV + k * 0.004));
      ctx.lineTo(X(cu + s * 0.02), Y(F.eyeV + k * 0.016 - 0.004));
    }
    const eu = 0.5 + s * F.eyeU;                              // crease under the bag
    ctx.moveTo(X(eu - 0.03), Y(F.eyeV - 0.03));
    ctx.quadraticCurveTo(X(eu), Y(F.eyeV - 0.066), X(eu + 0.032), Y(F.eyeV - 0.034));
    ctx.moveTo(X(0.5 + s * 0.03), Y(F.noseV - 0.004));        // nasolabial fold
    ctx.quadraticCurveTo(X(0.5 + s * 0.062), Y(0.4), X(0.5 + s * 0.066), Y(F.mouthV - 0.018));
  }
  ctx.moveTo(X(0.474), Y(0.298));
  ctx.quadraticCurveTo(X(0.5), Y(0.306), X(0.526), Y(0.298));
  ctx.stroke();
}

function buildSkin() {
  const F = FACE_UV;
  const W = 2048, H = 1024;
  const col = makeCanvas(W, H);
  const ctx = col.getContext('2d');
  const X = (u) => u * W;
  const Y = (v) => (1 - v) * H;
  const rng = new RNG(4471);
  const red = 0xc8584a;

  ctx.fillStyle = hexToCss(PALETTE.skin);
  ctx.fillRect(0, 0, W, H);
  noiseLayer(ctx, W, H, 4, 2, 0.14, 'overlay', 31);
  noiseLayer(ctx, W, H, 16, 8, 0.1, 'overlay', 32);
  for (const s of [-1, 1]) {
    const ex = X(0.5 + s * F.eyeU);
    eblob(ctx, X(0.5 + s * 0.115), Y(0.455), W * 0.05, H * 0.075, rgba(red, 0.2), rgba(red, 0));
    eblob(ctx, X(0.5 + s * F.earU), Y(0.5), W * 0.03, H * 0.09, rgba(red, 0.25), rgba(red, 0));
    eblob(ctx, ex, Y(F.eyeV), W * 0.034, H * 0.055, rgba(0x6a3a34, 0.34), rgba(0x6a3a34, 0));
    eblob(ctx, ex + s * W * 0.002, Y(F.eyeV - 0.04), W * 0.027, H * 0.03, rgba(0x5a3a52, 0.44), rgba(0x5a3a52, 0));
    eblob(ctx, ex, Y(F.eyeV - 0.066), W * 0.022, H * 0.012, rgba(0xf4d0b0, 0.22), rgba(0xf4d0b0, 0));
  }
  eblob(ctx, X(0.5), Y(F.noseV + 0.01), W * 0.02, H * 0.05, rgba(red, 0.24), rgba(red, 0));
  const jg = ctx.createLinearGradient(0, Y(0.26), 0, Y(0.06));
  jg.addColorStop(0, rgba(0x7a4a3a, 0));
  jg.addColorStop(1, rgba(0x7a4a3a, 0.4));
  ctx.fillStyle = jg;
  ctx.fillRect(0, Y(0.26), W, Y(0.06) - Y(0.26));

  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(0x6e4030, 0.38);
  ctx.lineWidth = 3;
  faceLines(ctx, W, H);

  // five o'clock shadow, at about five o'clock
  for (let py = Y(0.6); py < Y(0.1); py += 22) {
    for (let px = X(0.22); px < X(0.78); px += 22) {
      const d = beardDensity(px / W, 1 - py / H);
      if (d > 0.02) blob(ctx, px, py, 34, rgba(0x4a4a5a, 0.085 * d), rgba(0x4a4a5a, 0));
    }
  }
  const dark = new Path2D();
  const grey = new Path2D();
  for (let i = 0; i < 15000; i++) {
    const u = rng.range(0.22, 0.78);
    const v = rng.range(0.1, 0.6);
    if (rng.next() > beardDensity(u, v)) continue;
    const st = 1 / Math.max(0.45, Math.sin((1 - v) * Math.PI));
    const len = rng.range(4, 8);
    const ang = Math.PI / 2 + (u - 0.5) * 2.2 + rng.range(-0.5, 0.5);
    const p = rng.chance(0.28) ? grey : dark;
    p.moveTo(X(u), Y(v));
    p.lineTo(X(u) + Math.cos(ang) * len * st, Y(v) + Math.sin(ang) * len);
  }
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = rgba(PALETTE.stubble, 0.6);
  ctx.stroke(dark);
  ctx.strokeStyle = rgba(PALETTE.hairGrey, 0.55);
  ctx.stroke(grey);

  // hair: receding in front, grey at the temples, thinning on top
  ctx.fillStyle = hexToCss(PALETTE.hair);
  for (let px = 0; px < W; px += 4) ctx.fillRect(px, 0, 4, Y(hairLine(Math.abs((px + 2) / W - 0.5))));
  eblob(ctx, X(0.5), Y(0.83), W * 0.07, H * 0.07, rgba(PALETTE.skin, 0.5), rgba(PALETTE.skin, 0));
  const sd = new Path2D();
  const sl = new Path2D();
  const sg = new Path2D();
  for (let i = 0; i < 9000; i++) {
    const u = rng.next();
    const du = Math.abs(u - 0.5);
    const line = hairLine(du);
    const v = rng.chance(0.4) ? line + rng.range(-0.012, 0.03) : rng.range(line, 1);
    if (v > 0.98) continue;
    const len = rng.range(10, 26);
    const ang = Math.PI / 2 + rng.range(-0.35, 0.35) + (du > 0.2 ? 0 : (u - 0.5) * 3);
    const temple = du > 0.14 && du < 0.34;
    const p = rng.chance(temple ? 0.55 : 0.22) ? sg : rng.chance(0.5) ? sd : sl;
    p.moveTo(X(u), Y(v));
    p.lineTo(X(u) + Math.cos(ang) * len, Y(v) + Math.sin(ang) * len);
  }
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = rgba(0x2e2722, 0.7);
  ctx.stroke(sd);
  ctx.strokeStyle = rgba(0x6a5a4c, 0.5);
  ctx.stroke(sl);
  ctx.strokeStyle = rgba(PALETTE.hairGrey, 0.6);
  ctx.stroke(sg);
  noiseLayer(ctx, W, H, 32, 16, 0.07, 'overlay', 33);         // pores
  _tex.skinFace = finishTexture(col, { name: 'skinFace' });

  // height
  const HW = 1024, HH = 512;
  const hc = makeCanvas(HW, HH);
  const hx = hc.getContext('2d');
  const r2 = new RNG(4472);
  hx.fillStyle = '#808080';
  hx.fillRect(0, 0, HW, HH);
  noiseLayer(hx, HW, HH, 16, 8, 0.2, 'source-over', 41);
  noiseLayer(hx, HW, HH, 4, 2, 0.12, 'source-over', 42);
  for (const s of [-1, 1]) {
    eblob(hx, (0.5 + s * F.eyeU) * HW, (1 - F.eyeV + 0.045) * HH, HW * 0.024, HH * 0.026, 'rgba(255,255,255,0.3)', 'rgba(255,255,255,0)');
  }
  hx.lineCap = 'round';
  hx.strokeStyle = 'rgba(0,0,0,0.5)';
  hx.lineWidth = 2.2;
  faceLines(hx, HW, HH);
  hx.fillStyle = 'rgba(255,255,255,0.4)';
  for (let i = 0; i < 8000; i++) {
    const u = r2.range(0.22, 0.78), v = r2.range(0.1, 0.6);
    if (r2.next() < beardDensity(u, v)) hx.fillRect(u * HW, (1 - v) * HH, 1.5, 1.5);
  }
  const hl = new Path2D();
  const hd = new Path2D();
  for (let i = 0; i < 3200; i++) {
    const u = r2.next();
    const v = r2.range(hairLine(Math.abs(u - 0.5)), 0.98);
    const p = r2.chance(0.5) ? hl : hd;
    p.moveTo(u * HW, (1 - v) * HH);
    p.lineTo(u * HW + r2.range(-3, 3), (1 - v) * HH + r2.range(6, 14));
  }
  hx.lineWidth = 1.2;
  hx.strokeStyle = 'rgba(255,255,255,0.28)';
  hx.stroke(hl);
  hx.strokeStyle = 'rgba(0,0,0,0.28)';
  hx.stroke(hd);
  _tex.skinN = heightToNormal(hc, 1.5, { name: 'skinN' });
}

function buildEye() {
  _tex.eye = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const rng = new RNG(808);
    const cx = w / 2, cy = h / 2;
    const R = w * EYE_UV.irisRadius;
    ctx.fillStyle = '#efe8e0';
    ctx.fillRect(0, 0, w, h);
    blob(ctx, cx, cy, w * 0.72, 'rgba(240,200,190,0)', 'rgba(214,150,140,0.55)', [0.6, 'rgba(240,200,190,0)']);
    ctx.strokeStyle = 'rgba(190,60,60,0.4)';                   // a long day
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 16; i++) {
      const a = rng.range(0, TAU);
      let r = w * 0.7;
      let x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      ctx.beginPath();
      ctx.moveTo(x, y);
      while (r > R + 6) {
        r -= rng.range(4, 9);
        const aa = a + rng.range(-0.12, 0.12);
        x = cx + Math.cos(aa) * r;
        y = cy + Math.sin(aa) * r;
        ctx.lineTo(x, y);
        if (rng.chance(0.12)) break;
      }
      ctx.stroke();
    }
    const base = PALETTE.eyeIris;
    blob(ctx, cx, cy, R, hexToCss(lerpHex(base, 0xffffff, 0.3)), hexToCss(lerpHex(base, 0x000000, 0.4)), [0.55, hexToCss(base)]);
    for (let i = 0; i < 150; i++) {
      const a = (i / 150) * TAU + rng.range(-0.02, 0.02);
      ctx.strokeStyle = i % 2 ? 'rgba(255,255,255,0.22)' : 'rgba(20,30,40,0.25)';
      ctx.lineWidth = rng.range(0.6, 1.6);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R * 0.34, cy + Math.sin(a) * R * 0.34);
      ctx.lineTo(cx + Math.cos(a) * R * rng.range(0.7, 0.98), cy + Math.sin(a) * R * rng.range(0.7, 0.98));
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(190,150,90,0.3)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.5, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(24,32,42,0.85)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, R - 3, 0, TAU);
    ctx.stroke();
    blob(ctx, cx, cy, w * EYE_UV.pupilRadius * 1.12, '#050506', 'rgba(5,5,6,0)', [0.86, '#050506']);
  }, { repeat: false, name: 'eye' });
}

// ------------------------------------------------------------------ palms
function buildBark() {
  _tex.bark = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const rng = new RNG(909);
    const base = PALETTE.palmTrunk;
    const bands = 8, bh = h / bands;
    for (let i = 0; i < bands; i++) {
      const y0 = i * bh;
      const g = ctx.createLinearGradient(0, y0, 0, y0 + bh);
      g.addColorStop(0, hexToCss(lerpHex(base, 0xffe0a0, 0.3)));
      g.addColorStop(0.55, hexToCss(base));
      g.addColorStop(1, hexToCss(lerpHex(base, 0x2a1408, 0.55)));
      ctx.fillStyle = g;
      ctx.fillRect(0, y0, w, bh);
      for (let k = 0; k < 46; k++) {
        ctx.strokeStyle = rng.chance(0.5) ? 'rgba(60,30,10,0.25)' : 'rgba(255,225,170,0.2)';
        ctx.lineWidth = rng.range(0.6, 1.6);
        const x = rng.range(0, w);
        ctx.beginPath();
        ctx.moveTo(x, y0 + rng.range(2, 8));
        ctx.lineTo(x + rng.range(-2, 2), y0 + bh - rng.range(1, 6));
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(48,22,8,0.6)';                     // frayed edge of the band above
      for (let x = 0; x < w; x += 16) {
        const d = rng.range(4, 11);
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x + 16, y0);
        ctx.lineTo(x + 8 + rng.range(-3, 3), y0 + d);
        ctx.closePath();
        ctx.fill();
      }
    }
    noiseLayer(ctx, w, h, 2, 2, 0.2, 'overlay', 91);
    noiseLayer(ctx, w, h, 4, 4, 0.12, 'overlay', 92);
  }, { name: 'bark' });
}

function buildFrond() {
  _tex.frond = makeCanvasTexture(256, 512, (ctx, w, h) => {
    const cx = w / 2;
    const n = 24;
    const light = PALETTE.palmGreen, dark = PALETTE.palmGreenDark;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const y = lerp(h - 44, 34, t);
      const len = 135 * Math.pow(Math.sin(Math.PI * (0.12 + 0.8 * t)), 0.7);
      const a = lerp(0.35, 1.05, t);
      const wd = lerp(11, 6, t);
      for (const s of [-1, 1]) {
        const tx = cx + s * len * Math.cos(a);
        const ty = y - len * Math.sin(a) + len * 0.16;
        const mx = (cx + tx) / 2, my = (y + ty) / 2 - len * 0.1;
        ctx.fillStyle = hexToCss(lerpHex(dark, light, ((i + (s > 0 ? 1 : 0)) % 3) / 2));
        ctx.beginPath();
        ctx.moveTo(cx, y + wd);
        ctx.quadraticCurveTo(mx, my + wd, tx, ty);
        ctx.quadraticCurveTo(mx, my - wd, cx, y - wd);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = rgba(0xe8fff0, 0.35);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.quadraticCurveTo(mx, my, tx, ty);
        ctx.stroke();
      }
    }
    ctx.fillStyle = hexToCss(light);                           // tip leaflet
    ctx.beginPath();
    ctx.moveTo(cx - 7, 40);
    ctx.quadraticCurveTo(cx, 16, cx, 4);
    ctx.quadraticCurveTo(cx, 16, cx + 7, 40);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = hexToCss(lerpHex(dark, 0x6a5a20, 0.4));    // the rib
    ctx.beginPath();
    ctx.moveTo(cx - 6, h);
    ctx.lineTo(cx - 1.5, 24);
    ctx.lineTo(cx + 1.5, 24);
    ctx.lineTo(cx + 6, h);
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'source-atop';
    noiseLayer(ctx, w, h, 2, 4, 0.22, 'overlay', 95);
    ctx.globalCompositeOperation = 'source-over';
  }, { repeat: false, name: 'frond' });
}

// ------------------------------------------------------------------ hazard stripes, Halcyon livery, paper
function buildHazard() {
  _tex.hazard = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const rng = new RNG(111);
    ctx.fillStyle = hexToCss(PALETTE.armorYellow);
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1b1b20';
    for (let k = -5; k < 8; k++) {
      const x = k * 64;
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + 32, h);
      ctx.lineTo(x + 32 + h, 0);
      ctx.lineTo(x + h, 0);
      ctx.closePath();
      ctx.fill();
    }
    noiseLayer(ctx, w, h, 1, 1, 0.25, 'overlay', 112);
    noiseLayer(ctx, w, h, 4, 4, 0.18, 'overlay', 113);
    scratches(ctx, w, h, rng, 70, 'rgba(210,214,222,0.45)', 50);
    for (let i = 0; i < 40; i++) {
      const x = rng.range(0, w), y = rng.range(0, h), r = rng.range(1.5, 5);
      tiled(w, h, x, y, r, (px, py) => blob(ctx, px, py, r, 'rgba(150,154,164,0.9)', 'rgba(150,154,164,0)', [0.7, 'rgba(150,154,164,0.9)']));
    }
  }, { name: 'hazard' });
}

function buildHalcyon() {
  _tex.halcyon = makeCanvasTexture(512, 512, (ctx, w, h) => {
    const rng = new RNG(222);
    const purple = hexToCss(PALETTE.halcyonPurple);
    const redc = hexToCss(PALETTE.halcyonRed);
    ctx.fillStyle = hexToCss(PALETTE.halcyonWhite);
    ctx.fillRect(0, 0, w, h);
    noiseLayer(ctx, w, h, 1, 1, 0.14, 'overlay', 223);
    noiseLayer(ctx, w, h, 4, 4, 0.08, 'overlay', 224);
    ctx.fillStyle = purple;
    ctx.fillRect(0, 330, w, 70);
    ctx.fillStyle = redc;
    ctx.fillRect(0, 320, w, 5);
    for (let k = -1; k < 17; k++) {                            // warning chevrons along the skirt
      const x = k * 32;
      ctx.beginPath();
      ctx.moveTo(x, 500);
      ctx.lineTo(x + 16, 500);
      ctx.lineTo(x + 46, 470);
      ctx.lineTo(x + 30, 470);
      ctx.closePath();
      ctx.fill();
    }
    drawHalcyonLogo(ctx, 128, 132, 60, purple);
    text(ctx, 'HALCYON', 128, 228, 34, purple, { maxW: 210 });
    text(ctx, 'RECLAMATION', 128, 258, 15, purple, { maxW: 210, family: FONT_TEXT, weight: '700' });
    text(ctx, VILLAIN.slogan, 256, 365, 19, '#ffffff', { maxW: 470, italic: true });
    ctx.fillStyle = '#2a2638';                                 // intake slats
    for (let i = 0; i < 5; i++) ctx.fillRect(300, 60 + i * 15, 170, 7);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < 5; i++) ctx.fillRect(300, 67 + i * 15, 170, 1.5);
    ctx.fillStyle = redc;                                      // warning triangle
    ctx.beginPath();
    ctx.moveTo(322, 232);
    ctx.lineTo(346, 190);
    ctx.lineTo(370, 232);
    ctx.closePath();
    ctx.fill();
    text(ctx, '!', 346, 216, 26, '#ffffff');
    text(ctx, 'PROPERTY OF HALCYON', 384, 198, 11, '#6a6480', { align: 'left', family: FONT_TEXT, weight: '700' });
    text(ctx, 'DO NOT OBSTRUCT', 384, 214, 11, '#6a6480', { align: 'left', family: FONT_TEXT, weight: '700' });
    text(ctx, 'UNIT ' + rng.int(100, 999) + '-R', 384, 230, 11, '#6a6480', { align: 'left', family: FONT_TEXT, weight: '700' });
    seamLines(ctx, w, h, [0, 256], [0, 300], 'rgba(60,50,90,0.6)', 'rgba(255,255,255,0.6)', 2);
    for (let i = 0; i < 18; i++) {                             // exhaust grime under the band
      const x = rng.range(0, w), len = rng.range(30, 90), wd = rng.range(5, 16);
      const g = ctx.createLinearGradient(0, 400, 0, 400 + len);
      g.addColorStop(0, 'rgba(40,30,60,0.22)');
      g.addColorStop(1, 'rgba(40,30,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - wd / 2, 400, wd, len);
    }
    scratches(ctx, w, h, rng, 60, 'rgba(90,84,110,0.3)', 50);
  }, { name: 'halcyon' });
}

function buildHalcyonLogo() {
  _tex.halcyonLogo = makeCanvasTexture(256, 256, (ctx, w) => {
    drawHalcyonLogo(ctx, w / 2, 104, 84, '#ffffff');
    text(ctx, 'HALCYON', w / 2, 222, 40, '#ffffff', { maxW: 236 });
  }, { repeat: false, name: 'halcyonLogo' });
}

function buildPaperNotice() {
  _tex.paperNotice = makeCanvasTexture(256, 320, (ctx, w, h) => {
    const rng = new RNG(333);
    const redc = hexToCss(PALETTE.halcyonRed);
    const purple = hexToCss(PALETTE.halcyonPurple);
    ctx.fillStyle = hexToCss(PALETTE.paper);
    ctx.fillRect(0, 0, w, h);
    noiseLayer(ctx, w, h, 2, 2, 0.1, 'overlay', 334);
    ctx.fillStyle = redc;
    ctx.fillRect(14, 14, w - 28, 46);
    text(ctx, VILLAIN.notices[0], w / 2, 39, 27, '#ffffff', { maxW: w - 48 });
    drawHalcyonLogo(ctx, 36, 88, 15, purple);
    text(ctx, VILLAIN.company.toUpperCase(), 60, 89, 12, purple, { align: 'left', maxW: 180 });
    ctx.fillStyle = 'rgba(60,56,70,0.5)';
    for (let i = 0; i < 8; i++) ctx.fillRect(20, 116 + i * 13, rng.range(120, 214), 5);
    text(ctx, 'AMOUNT DUE:', 20, 234, 13, '#2a2630', { align: 'left' });
    text(ctx, 'EVERYTHING', 130, 234, 15, redc, { align: 'left' });
    ctx.fillStyle = '#2a2630';
    ctx.fillRect(20, 288, 150, 1.5);
    text(ctx, 'SIGN HERE  ✗', 20, 300, 10, '#2a2630', { align: 'left', family: FONT_TEXT, weight: '700' });
    ctx.save();                                                // the stamp
    ctx.translate(176, 262);
    ctx.rotate(-0.26);
    ctx.globalAlpha = 0.78;
    ctx.strokeStyle = redc;
    ctx.lineWidth = 4;
    ctx.strokeRect(-62, -20, 124, 40);
    text(ctx, VILLAIN.notices[1], 0, 1, 24, redc, { maxW: 110 });
    ctx.restore();
  }, { repeat: false, name: 'paperNotice' });
}

// ------------------------------------------------------------------ home
function buildWood() {
  _tex.wood = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const rng = new RNG(444);
    const planks = 4, ph = h / planks;
    for (let p = 0; p < planks; p++) {
      const y0 = p * ph;
      const base = lerpHex(0xb9814a, 0x8a5a30, rng.next());
      ctx.fillStyle = hexToCss(base);
      ctx.fillRect(0, y0, w, ph);
      for (let k = 0; k < 28; k++) {
        const yy = y0 + rng.range(2, ph - 2);
        const f = rng.int(1, 3) * TAU / w, phs = rng.range(0, TAU), amp = rng.range(0.5, 3);
        ctx.strokeStyle = rng.chance(0.6) ? rgba(0x4a2a10, rng.range(0.12, 0.3)) : rgba(0xffd8a0, 0.16);
        ctx.lineWidth = rng.range(0.6, 1.8);
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const y = yy + Math.sin(x * f + phs) * amp;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      if (rng.chance(0.6)) {                                    // a knot
        const kx = rng.range(30, w - 30), ky = y0 + ph / 2 + rng.range(-10, 10);
        for (let r = 9; r > 1; r -= 2.5) {
          ctx.strokeStyle = rgba(0x3a2008, 0.35);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(kx, ky, r * 1.7, r, 0, 0, TAU);
          ctx.stroke();
        }
      }
      const jx = rng.range(0, w);
      ctx.fillStyle = 'rgba(30,16,6,0.6)';
      ctx.fillRect(jx, y0, 2, ph);
      ctx.fillRect(0, y0, w, 2);
      ctx.fillStyle = 'rgba(255,230,190,0.25)';
      ctx.fillRect(0, y0 + 2, w, 1.5);
    }
    noiseLayer(ctx, w, h, 1, 4, 0.2, 'overlay', 445);
    noiseLayer(ctx, w, h, 4, 4, 0.1, 'overlay', 446);
  }, { name: 'wood' });
}

function buildWallpaper() {
  _tex.wallpaper = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ead9a6';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(214,176,104,0.38)';
    for (let x = 9; x < w; x += 32) ctx.fillRect(x, 0, 14, h);
    const flower = (x, y) => {
      ctx.fillStyle = 'rgba(201,120,58,0.75)';
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU;
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * 8, y + Math.sin(a) * 8, 6.5, 3.6, a, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = '#7a5a2a';
      ctx.beginPath();
      ctx.arc(x, y, 3.6, 0, TAU);
      ctx.fill();
    };
    const diamond = (x, y) => {
      ctx.strokeStyle = 'rgba(138,143,74,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x + 7, y);
      ctx.lineTo(x, y + 10);
      ctx.lineTo(x - 7, y);
      ctx.closePath();
      ctx.stroke();
    };
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        flower(32 + i * 64, 32 + j * 64);
        for (const dx of [0, w]) for (const dy of [0, h]) diamond(i * 64 + dx, j * 64 + dy);
      }
    }
    noiseLayer(ctx, w, h, 1, 1, 0.16, 'overlay', 551);
    noiseLayer(ctx, w, h, 4, 4, 0.08, 'overlay', 552);
  }, { name: 'wallpaper' });
}

function buildKidDrawing() {
  _tex.kidDrawing = makeCanvasTexture(512, 384, (ctx, w, h) => {
    const rng = new RNG(99);
    const BLUE = 0x2a4fd0, YEL = 0xf2b21a, SKIN = 0xe8a880, REDC = 0xe23a3a, GRN = 0x3aa84a;
    const BRN = 0x8a5a30, PINK = 0xff6ab0, ORG = 0xff8a1a, PUR = 0x8a4ad0;
    ctx.fillStyle = '#fdfaf0';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,0.045)';                        // it lived folded in a pocket
    ctx.fillRect(w / 2 - 1, 0, 2, h);
    ctx.fillRect(0, h / 2 - 1, w, 2);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const line = (pts, color, width = 5) => {
      for (let p = 0; p < 3; p++) {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const x = pts[i][0] + rng.range(-1.6, 1.6), y = pts[i][1] + rng.range(-1.6, 1.6);
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.strokeStyle = rgba(color, 0.5);
        ctx.lineWidth = width * rng.range(0.7, 1.1);
        ctx.stroke();
      }
    };
    const circle = (cx, cy, r, color, width = 5) => {
      const pts = [];
      for (let k = 0; k <= 18; k++) {
        const a = (k / 18) * TAU * 1.05;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      line(pts, color, width);
    };
    const scribble = (x0, y0, x1, y1, color, width = 6, step = 7) => {
      const pts = [];
      for (let y = y0; y <= y1; y += step) pts.push([x0, y], [x1, y + step * 0.5]);
      line(pts, color, width);
    };
    scribble(8, 334, 504, 352, GRN, 7, 6);                      // grass
    circle(446, 60, 30, YEL, 7);                                // sun
    scribble(424, 40, 468, 80, YEL, 7, 6);
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * TAU;
      line([[446 + Math.cos(a) * 40, 60 + Math.sin(a) * 40], [446 + Math.cos(a) * 58, 60 + Math.sin(a) * 58]], ORG, 5);
    }
    // dad
    scribble(170, 138, 210, 170, SKIN, 6, 5);
    circle(190, 148, 36, BLUE, 8);
    line([[158, 132], [176, 116], [204, 116], [222, 132]], BLUE, 9);
    line([[180, 146], [181, 148]], 0x222222, 5);
    line([[200, 146], [201, 148]], 0x222222, 5);
    line([[176, 158], [184, 168], [196, 168], [204, 158]], REDC, 4);
    scribble(162, 190, 218, 268, YEL, 8, 7);
    line([[162, 196], [140, 214], [120, 232]], BLUE, 8);
    line([[218, 196], [242, 216], [262, 236]], BLUE, 8);
    line([[176, 270], [168, 300], [164, 332]], BLUE, 8);
    line([[204, 270], [212, 300], [216, 332]], BLUE, 8);
    line([[150, 334], [170, 334]], BLUE, 9);
    line([[210, 334], [232, 334]], BLUE, 9);
    // kid
    circle(300, 230, 18, ORG, 5);
    line([[294, 228], [295, 229]], 0x222222, 4);
    line([[306, 228], [307, 229]], 0x222222, 4);
    line([[292, 236], [300, 242], [308, 236]], REDC, 3.5);
    line([[282, 220], [270, 236], [274, 250]], BRN, 5);
    line([[318, 220], [330, 236], [326, 250]], BRN, 5);
    line([[300, 250], [278, 306], [322, 306], [300, 250]], PINK, 6);
    scribble(286, 276, 314, 302, PINK, 5, 6);
    line([[290, 262], [262, 238]], ORG, 5);
    line([[310, 262], [334, 280]], ORG, 5);
    line([[292, 308], [290, 332]], ORG, 5);
    line([[308, 308], [310, 332]], ORG, 5);
    // a heart, and a proposal
    line([[232, 176], [222, 164], [232, 156], [240, 166], [248, 156], [258, 164], [240, 184], [232, 176]], REDC, 5);
    line([[372, 318], [392, 308], [430, 306], [452, 314], [432, 324], [392, 326], [372, 318]], BRN, 6);
    circle(462, 308, 9, BRN, 5);
    line([[458, 298], [456, 292]], BRN, 4);
    line([[466, 298], [468, 292]], BRN, 4);
    line([[372, 318], [352, 306], [346, 296]], BRN, 5);
    line([[396, 326], [394, 336]], BRN, 4);
    line([[430, 324], [432, 336]], BRN, 4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 22px ' + FONT_KID;
    for (let p = 0; p < 2; p++) {
      ctx.fillStyle = rgba(BRN, 0.6);
      ctx.fillText('FERET?', 420 + rng.range(-1, 1), 276 + rng.range(-1, 1));
    }
    const word = 'BEST DAD';
    const cols = [REDC, ORG, BLUE, GRN, PUR, REDC, BLUE, PINK];
    let x = 52;
    for (let i = 0; i < word.length; i++) {
      const chr = word[i];
      if (chr === ' ') {
        x += 26;
        continue;
      }
      ctx.save();
      ctx.translate(x, 56 + rng.range(-6, 6));
      ctx.rotate(rng.range(-0.14, 0.14));
      ctx.font = '700 ' + Math.round(rng.range(54, 64)) + 'px ' + FONT_KID;
      for (let p = 0; p < 2; p++) {
        ctx.fillStyle = rgba(cols[i % cols.length], 0.62);
        ctx.fillText(chr, rng.range(-1.5, 1.5), rng.range(-1.5, 1.5));
      }
      ctx.restore();
      x += 44;
    }
    noiseLayer(ctx, w, h, 8, 6, 0.2, 'soft-light', 5);          // waxy grain
  }, { repeat: false, name: 'kidDrawing' });
}

// ------------------------------------------------------------------ particle atlas and noise
function buildParticleAtlas() {
  const S = 128;
  const cols = PARTICLE_ATLAS.cols, rows = PARTICLE_ATLAS.rows;
  const F = PARTICLE_ATLAS.frames;
  const A = (a) => 'rgba(255,255,255,' + a + ')';
  _tex.particleAtlas = makeCanvasTexture(S * cols, S * rows, (ctx) => {
    const cell = (index, draw) => {
      const c = index % cols, r = Math.floor(index / cols);
      ctx.save();
      ctx.beginPath();
      ctx.rect(c * S, r * S, S, S);
      ctx.clip();
      ctx.translate(c * S + S / 2, r * S + S / 2);
      draw(S / 2 - 6);
      ctx.restore();
    };
    const smoke = (R, seed, n, spread) => {
      const rng = new RNG(seed);
      for (let i = 0; i < n; i++) {
        const a = rng.range(0, TAU), d = rng.range(0, R * spread);
        const x = Math.cos(a) * d, y = Math.sin(a) * d * 0.9;
        const rr = Math.min(R * rng.range(0.3, 0.52), R - Math.hypot(x, y));
        if (rr > 3) blob(ctx, x, y, rr, A(0.42), A(0));
      }
      ctx.globalCompositeOperation = 'source-atop';              // shade the underside for volume
      const g = ctx.createLinearGradient(0, -R, 0, R);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(96,96,112,0.5)');
      ctx.fillStyle = g;
      ctx.fillRect(-R, -R, R * 2, R * 2);
      ctx.globalCompositeOperation = 'source-over';
    };
    cell(F.soft, (R) => blob(ctx, 0, 0, R, A(1), A(0), [0.45, A(0.42)]));
    cell(F.smokeA, (R) => smoke(R, 11, 16, 0.62));
    cell(F.smokeB, (R) => smoke(R, 12, 20, 0.7));
    cell(F.smokeC, (R) => smoke(R, 13, 12, 0.55));
    cell(F.spark, (R) => {
      ctx.save();
      ctx.scale(1, 0.16);
      blob(ctx, 0, 0, R, A(1), A(0), [0.3, A(0.8)]);
      ctx.restore();
      blob(ctx, R * 0.2, 0, R * 0.16, A(1), A(0));
    });
    cell(F.flare, (R) => {
      blob(ctx, 0, 0, R * 0.6, A(0.8), A(0), [0.3, A(0.35)]);
      for (const rot of [0, Math.PI / 2]) {
        ctx.save();
        ctx.rotate(rot);
        ctx.scale(1, 0.07);
        blob(ctx, 0, 0, R, A(1), A(0));
        ctx.restore();
      }
    });
    cell(F.ring, (R) => {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      g.addColorStop(0, A(0));
      g.addColorStop(0.62, A(0.05));
      g.addColorStop(0.84, A(1));
      g.addColorStop(1, A(0));
      ctx.fillStyle = g;
      ctx.fillRect(-R, -R, R * 2, R * 2);
    });
    cell(F.dust, (R) => {
      const rng = new RNG(14);
      blob(ctx, 0, 0, R, A(0.5), A(0), [0.5, A(0.25)]);
      for (let i = 0; i < 70; i++) {
        const a = rng.range(0, TAU), d = rng.range(0, R * 0.8);
        ctx.fillStyle = A(rng.range(0.2, 0.6) * (1 - d / R));
        ctx.fillRect(Math.cos(a) * d, Math.sin(a) * d, rng.range(1, 3), rng.range(1, 3));
      }
    });
    cell(F.paper, (R) => {
      ctx.rotate(0.22);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-R * 0.56, -R * 0.74, R * 1.12, R * 1.48);
      ctx.fillStyle = '#e04a5a';
      ctx.fillRect(-R * 0.46, -R * 0.64, R * 0.92, R * 0.2);
      ctx.fillStyle = '#9a98a4';
      for (let i = 0; i < 6; i++) ctx.fillRect(-R * 0.46, -R * 0.32 + i * R * 0.17, R * (0.9 - (i % 3) * 0.18), R * 0.07);
    });
    cell(F.leaf, (R) => {
      const g = ctx.createLinearGradient(0, -R * 0.4, 0, R * 0.4);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(1, '#bdbdbd');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-R * 0.92, 0);
      ctx.quadraticCurveTo(0, -R * 0.44, R * 0.92, 0);
      ctx.quadraticCurveTo(0, R * 0.44, -R * 0.92, 0);
      ctx.fill();
      ctx.strokeStyle = '#8c8c8c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-R * 0.9, 0);
      ctx.lineTo(R * 0.9, 0);
      ctx.stroke();
    });
    cell(F.casing, (R) => {
      const g = ctx.createLinearGradient(0, -R * 0.24, 0, R * 0.24);
      g.addColorStop(0, '#b0b0b0');
      g.addColorStop(0.3, '#ffffff');
      g.addColorStop(0.7, '#9a9a9a');
      g.addColorStop(1, '#d8d8d8');
      ctx.fillStyle = g;
      ctx.fillRect(-R * 0.62, -R * 0.24, R * 1.24, R * 0.48);
      ctx.fillStyle = '#8a8a8a';
      ctx.fillRect(-R * 0.62, -R * 0.28, R * 0.12, R * 0.56);
      ctx.fillStyle = '#4a4a4a';
      ctx.beginPath();
      ctx.ellipse(R * 0.62, 0, R * 0.07, R * 0.22, 0, 0, TAU);
      ctx.fill();
    });
    cell(F.shard, (R) => {
      const pts = [[-0.8, -0.2], [-0.1, -0.85], [0.75, -0.35], [0.5, 0.7], [-0.45, 0.6]];
      polyPath(ctx, pts, R);
      ctx.fillStyle = '#e4e4e4';
      ctx.fill();
      polyPath(ctx, [pts[0], pts[1], [0.05, 0.05]], R);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      polyPath(ctx, [pts[3], pts[4], [0.05, 0.05]], R);
      ctx.fillStyle = '#9c9c9c';
      ctx.fill();
    });
    cell(F.steam, (R) => {
      const rng = new RNG(15);
      for (let i = 0; i < 8; i++) {
        const y = lerp(R * 0.62, -R * 0.62, i / 7);
        blob(ctx, Math.sin(i * 1.3) * R * 0.22, y, R * rng.range(0.26, 0.38), A(0.3), A(0));
      }
    });
    cell(F.ember, (R) => {
      blob(ctx, 0, 0, R * 0.9, A(0.35), A(0));
      blob(ctx, 0, 0, R * 0.34, A(1), A(0), [0.5, A(0.9)]);
    });
    cell(F.muzzle, (R) => {
      const rng = new RNG(16);
      const n = 11;
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      g.addColorStop(0, A(1));
      g.addColorStop(0.5, A(0.85));
      g.addColorStop(1, A(0));
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const fwd = Math.max(0, Math.cos(a));
        const len = R * (0.3 + 0.7 * fwd * fwd * rng.range(0.75, 1) + rng.range(0, 0.12));
        const a2 = a + TAU / n / 2;
        if (i === 0) ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len);
        else ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        ctx.lineTo(Math.cos(a2) * R * 0.16, Math.sin(a2) * R * 0.16);
      }
      ctx.closePath();
      ctx.fill();
      blob(ctx, 0, 0, R * 0.34, A(1), A(0));
    });
    cell(F.bokeh, (R) => {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      g.addColorStop(0, A(0.5));
      g.addColorStop(0.8, A(0.62));
      g.addColorStop(0.92, A(1));
      g.addColorStop(1, A(0));
      ctx.fillStyle = g;
      ctx.fillRect(-R, -R, R * 2, R * 2);
    });
  }, { srgb: false, repeat: false, name: 'particleAtlas' });
}

// R: cloudy noise, G: fine grain, B: a second cloudy noise. Tileable, linear.
function buildNoise() {
  const S = 256;
  const channel = (seed, fine) => {
    const c = makeCanvas(S, S);
    const x = c.getContext('2d');
    x.fillStyle = '#808080';
    x.fillRect(0, 0, S, S);
    if (fine) {
      noiseLayer(x, S, S, 4, 4, 1, 'source-over', seed);
    } else {
      noiseLayer(x, S, S, 1, 1, 1, 'source-over', seed);
      noiseLayer(x, S, S, 2, 2, 0.5, 'source-over', seed + 1);
      noiseLayer(x, S, S, 4, 4, 0.25, 'source-over', seed + 2);
    }
    return c;
  };
  _tex.noise = makeCanvasTexture(S, S, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, S, S);
    const tmp = makeCanvas(S, S);
    const tx = tmp.getContext('2d');
    const parts = [[channel(1001, false), '#ff0000'], [channel(1002, true), '#00ff00'], [channel(1003, false), '#0000ff']];
    for (const [c, mask] of parts) {
      tx.globalCompositeOperation = 'source-over';
      tx.drawImage(c, 0, 0);
      tx.globalCompositeOperation = 'multiply';
      tx.fillStyle = mask;
      tx.fillRect(0, 0, S, S);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(tmp, 0, 0);
    }
    ctx.globalCompositeOperation = 'source-over';
  }, { srgb: false, name: 'noise' });
}

// ------------------------------------------------------------------ registry
const BUILDERS = {
  noise: buildNoise,
  particleAtlas: buildParticleAtlas,
  armorBlue: buildArmor, armorYellow: buildArmor, armorN: buildArmor,
  badge: buildBadge,
  steel: buildSteel, steelN: buildSteel,
  concrete: buildConcrete, concreteN: buildConcrete,
  domeTile: buildDomeTile,
  rubber: buildRubber,
  towerWall: buildTower, windows: buildTower,
  skinFace: buildSkin, skinN: buildSkin,
  eye: buildEye,
  bark: buildBark,
  frond: buildFrond,
  hazard: buildHazard,
  halcyon: buildHalcyon,
  halcyonLogo: buildHalcyonLogo,
  paperNotice: buildPaperNotice,
  wood: buildWood,
  wallpaper: buildWallpaper,
  kidDrawing: buildKidDrawing
};

export const TEXTURE_NAMES = Object.keys(BUILDERS);

function ensure(name) {
  if (_tex[name]) return _tex[name];
  const b = BUILDERS[name];
  if (!b) return null;
  try {
    b();
  } catch (err) {
    console.error('[textures] could not paint "' + name + '":', err);
  }
  return _tex[name] || null;
}

// Paints every texture. Safe to call more than once.
export function initTextures(maxAniso) {
  if (maxAniso > 0) _maxAniso = Math.max(1, Math.min(8, Math.floor(maxAniso)));
  if (_ready) return;
  _ready = true;
  for (let i = 0; i < TEXTURE_NAMES.length; i++) ensure(TEXTURE_NAMES[i]);
}

// Returns a texture by name (painting it on first use if initTextures has not run yet).
export function tex(name) {
  const t = _tex[name] || ensure(name);
  if (t) return t;
  if (!_warned) {
    _warned = true;
    console.warn('[textures] unknown texture "' + name + '"');
  }
  if (!_tex.__fallback) {
    _tex.__fallback = makeCanvasTexture(8, 8, (ctx) => {
      ctx.fillStyle = '#c8c8cc';
      ctx.fillRect(0, 0, 8, 8);
    });
  }
  return _tex.__fallback;
}