/**
 * Offscreen canvas pixel buffer manipulation utilities:
 * Exact integer Bresenham line/circle/polygon rasterizers, ordered Bayer dithering,
 * procedural ashlar stone/brick/wood texturing, bevelled gothic arches,
 * pixel-perfect outline generation, and sprite horizontal/vertical/flash transforms.
 */

import { PALETTES, hexToRgb, lerpColor } from '../data/palettes.js';
import { clamp, hash2D } from '../utils/math.js';

/**
 * 4x4 Ordered Bayer Dithering Matrix (normalized 0..15).
 */
export const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5]
];

export const DITHER_PATTERNS = {
  CHECKER: (x, y) => ((x + y) & 1) === 0,
  SPARSE_25: (x, y) => (x & 1) === 0 && (y & 1) === 0,
  DENSE_75: (x, y) => !((x & 1) === 0 && (y & 1) === 0),
  VERTICAL_STRIPE: (x) => (x & 1) === 0,
  HORIZONTAL_STRIPE: (_, y) => (y & 1) === 0,
  DIAGONAL_BRICK: (x, y) => ((x + y * 2) & 3) === 0,
  BAYER_25: (x, y) => BAYER_4X4[y & 3][x & 3] < 4,
  BAYER_50: (x, y) => BAYER_4X4[y & 3][x & 3] < 8,
  BAYER_75: (x, y) => BAYER_4X4[y & 3][x & 3] < 12
};

/**
 * Creates an offscreen HTMLCanvasElement configured for crisp nearest-neighbour pixel art.
 */
export function createCanvas(w, h) {
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
  }
  return canvas;
}

/**
 * Software pixel buffer backed by an ImageData array and an offscreen Canvas.
 * Guarantees 100% crisp, un-antialiased 16-bit pixel plotting.
 */
export class PixelSurface {
  constructor(width, height) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.canvas = createCanvas(this.width, this.height);
    this.ctx = this.canvas.getContext('2d');
    this.imageData = this.ctx.createImageData(this.width, this.height);
    this.data = this.imageData.data;
    this.dirty = true;
    this.anchorX = Math.floor(this.width * 0.5);
    this.anchorY = this.height;
    this.meta = {};
  }

  clear(hexColor = null, alpha = 255) {
    if (!hexColor) {
      this.data.fill(0);
    } else {
      const { r, g, b } = hexToRgb(hexColor);
      const len = this.data.length;
      for (let i = 0; i < len; i += 4) {
        this.data[i] = r;
        this.data[i + 1] = g;
        this.data[i + 2] = b;
        this.data[i + 3] = alpha;
      }
    }
    this.dirty = true;
    return this;
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  setPixel(x, y, hexColor, alpha = 255) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height || !hexColor) {
      return this;
    }
    const { r, g, b } = hexToRgb(hexColor);
    const idx = (iy * this.width + ix) * 4;
    if (alpha >= 255) {
      this.data[idx] = r;
      this.data[idx + 1] = g;
      this.data[idx + 2] = b;
      this.data[idx + 3] = 255;
    } else if (alpha > 0) {
      const srcA = alpha / 255;
      const dstA = this.data[idx + 3] / 255;
      const outA = srcA + dstA * (1 - srcA);
      if (outA > 0) {
        this.data[idx] = Math.round((r * srcA + this.data[idx] * dstA * (1 - srcA)) / outA);
        this.data[idx + 1] = Math.round((g * srcA + this.data[idx + 1] * dstA * (1 - srcA)) / outA);
        this.data[idx + 2] = Math.round((b * srcA + this.data[idx + 2] * dstA * (1 - srcA)) / outA);
        this.data[idx + 3] = Math.round(outA * 255);
      }
    }
    this.dirty = true;
    return this;
  }

  clearPixel(x, y) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return this;
    const idx = (iy * this.width + ix) * 4;
    this.data[idx] = 0;
    this.data[idx + 1] = 0;
    this.data[idx + 2] = 0;
    this.data[idx + 3] = 0;
    this.dirty = true;
    return this;
  }

  getPixelAlpha(x, y) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return 0;
    return this.data[(iy * this.width + ix) * 4 + 3];
  }

  isOpaque(x, y) {
    return this.getPixelAlpha(x, y) > 16;
  }

  fillRect(x, y, w, h, hexColor, alpha = 255) {
    if (!hexColor || w <= 0 || h <= 0) return this;
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));

    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixel(px, py, hexColor, alpha);
      }
    }
    return this;
  }

  strokeRect(x, y, w, h, hexColor, alpha = 255) {
    if (!hexColor || w <= 0 || h <= 0) return this;
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = Math.round(x + w - 1);
    const y1 = Math.round(y + h - 1);
    this.hline(x0, x1, y0, hexColor, alpha);
    this.hline(x0, x1, y1, hexColor, alpha);
    this.vline(x0, y0, y1, hexColor, alpha);
    this.vline(x1, y0, y1, hexColor, alpha);
    return this;
  }

  hline(x1, x2, y, hexColor, alpha = 255) {
    const iy = Math.round(y);
    if (iy < 0 || iy >= this.height || !hexColor) return this;
    const startX = Math.max(0, Math.min(Math.round(x1), Math.round(x2)));
    const endX = Math.min(this.width - 1, Math.max(Math.round(x1), Math.round(x2)));
    for (let px = startX; px <= endX; px++) {
      this.setPixel(px, iy, hexColor, alpha);
    }
    return this;
  }

  vline(x, y1, y2, hexColor, alpha = 255) {
    const ix = Math.round(x);
    if (ix < 0 || ix >= this.width || !hexColor) return this;
    const startY = Math.max(0, Math.min(Math.round(y1), Math.round(y2)));
    const endY = Math.min(this.height - 1, Math.max(Math.round(y1), Math.round(y2)));
    for (let py = startY; py <= endY; py++) {
      this.setPixel(ix, py, hexColor, alpha);
    }
    return this;
  }

  /**
   * Bresenham integer line rasterizer with optional thickness.
   */
  line(x0, y0, x1, y1, hexColor, thickness = 1, alpha = 255) {
    if (!hexColor) return this;
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);

    const dx = Math.abs(ix1 - ix0);
    const dy = -Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;

    const r = Math.max(0, Math.floor((thickness - 1) * 0.5));

    while (true) {
      if (thickness <= 1) {
        this.setPixel(ix0, iy0, hexColor, alpha);
      } else if (thickness === 2) {
        this.fillRect(ix0, iy0, 2, 2, hexColor, alpha);
      } else {
        this.fillCircle(ix0, iy0, r, hexColor, alpha);
      }

      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
    }
    return this;
  }

  /**
   * Filled integer circle rasterizer.
   */
  fillCircle(cx, cy, radius, hexColor, alpha = 255) {
    if (!hexColor || radius < 0) return this;
    const icx = Math.round(cx);
    const icy = Math.round(cy);
    const r = Math.round(radius);
    if (r === 0) {
      return this.setPixel(icx, icy, hexColor, alpha);
    }
    const rSq = r * r + r * 0.4;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= rSq) {
          this.setPixel(icx + dx, icy + dy, hexColor, alpha);
        }
      }
    }
    return this;
  }

  /**
   * Stroked integer circle rasterizer.
   */
  strokeCircle(cx, cy, radius, hexColor, alpha = 255) {
    if (!hexColor || radius < 0) return this;
    const icx = Math.round(cx);
    const icy = Math.round(cy);
    let x = Math.round(radius);
    let y = 0;
    let err = 1 - x;

    while (x >= y) {
      this.setPixel(icx + x, icy + y, hexColor, alpha);
      this.setPixel(icx + y, icy + x, hexColor, alpha);
      this.setPixel(icx - y, icy + x, hexColor, alpha);
      this.setPixel(icx - x, icy + y, hexColor, alpha);
      this.setPixel(icx - x, icy - y, hexColor, alpha);
      this.setPixel(icx - y, icy - x, hexColor, alpha);
      this.setPixel(icx + y, icy - x, hexColor, alpha);
      this.setPixel(icx + x, icy - y, hexColor, alpha);
      y++;
      if (err < 0) {
        err += 2 * y + 1;
      } else {
        x--;
        err += 2 * (y - x) + 1;
      }
    }
    return this;
  }

  /**
   * Filled ellipse rasterizer.
   */
  fillEllipse(cx, cy, rx, ry, hexColor, alpha = 255) {
    if (!hexColor || rx <= 0 || ry <= 0) return this;
    const icx = Math.round(cx);
    const icy = Math.round(cy);
    const irx = Math.round(rx);
    const iry = Math.round(ry);
    const rxSq = irx * irx;
    const rySq = iry * iry;
    const limit = rxSq * rySq + Math.max(rxSq, rySq) * 0.35;

    for (let dy = -iry; dy <= iry; dy++) {
      for (let dx = -irx; dx <= irx; dx++) {
        if (dx * dx * rySq + dy * dy * rxSq <= limit) {
          this.setPixel(icx + dx, icy + dy, hexColor, alpha);
        }
      }
    }
    return this;
  }

  /**
   * Scanline polygon fill rasterizer (points = [{x, y}, ...] or [[x, y], ...]).
   */
  fillPolygon(points, hexColor, alpha = 255) {
    if (!hexColor || !points || points.length < 3) return this;
    const verts = points.map((p) =>
      Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y }
    );

    let minY = this.height;
    let maxY = 0;
    for (let i = 0; i < verts.length; i++) {
      if (verts[i].y < minY) minY = verts[i].y;
      if (verts[i].y > maxY) maxY = verts[i].y;
    }
    const startY = Math.max(0, Math.floor(minY));
    const endY = Math.min(this.height - 1, Math.ceil(maxY));

    const nodes = [];
    for (let py = startY; py <= endY; py++) {
      nodes.length = 0;
      const sampleY = py + 0.5;
      let j = verts.length - 1;
      for (let i = 0; i < verts.length; i++) {
        const vi = verts[i];
        const vj = verts[j];
        if ((vi.y < sampleY && vj.y >= sampleY) || (vj.y < sampleY && vi.y >= sampleY)) {
          const ix = vi.x + ((sampleY - vi.y) / (vj.y - vi.y)) * (vj.x - vi.x);
          nodes.push(ix);
        }
        j = i;
      }
      nodes.sort((a, b) => a - b);
      for (let i = 0; i < nodes.length - 1; i += 2) {
        const xStart = Math.max(0, Math.round(nodes[i]));
        const xEnd = Math.min(this.width - 1, Math.round(nodes[i + 1]));
        for (let px = xStart; px <= xEnd; px++) {
          this.setPixel(px, py, hexColor, alpha);
        }
      }
    }
    return this;
  }

  /**
   * Plots an ASCII/character matrix onto this surface using a character->color map.
   */
  drawMatrix(matrix, colorMap, offsetX = 0, offsetY = 0, scale = 1) {
    if (!matrix || !colorMap) return this;
    const ox = Math.round(offsetX);
    const oy = Math.round(offsetY);
    const s = Math.max(1, Math.round(scale));

    for (let r = 0; r < matrix.length; r++) {
      const row = matrix[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch === ' ' || ch === '.' || ch === null || ch === undefined) continue;
        const color = colorMap[ch];
        if (!color) continue;
        if (s === 1) {
          this.setPixel(ox + c, oy + r, color);
        } else {
          this.fillRect(ox + c * s, oy + r * s, s, s, color);
        }
      }
    }
    return this;
  }

  /**
   * Copies another PixelSurface onto this surface at (destX, destY).
   */
  blit(sourceSurface, destX = 0, destY = 0, flipX = false, flipY = false) {
    if (!sourceSurface) return this;
    const ox = Math.round(destX);
    const oy = Math.round(destY);
    const sw = sourceSurface.width;
    const sh = sourceSurface.height;
    const srcData = sourceSurface.data;

    for (let sy = 0; sy < sh; sy++) {
      const ty = oy + (flipY ? sh - 1 - sy : sy);
      if (ty < 0 || ty >= this.height) continue;
      for (let sx = 0; sx < sw; sx++) {
        const tx = ox + (flipX ? sw - 1 - sx : sx);
        if (tx < 0 || tx >= this.width) continue;
        const sIdx = (sy * sw + sx) * 4;
        const a = srcData[sIdx + 3];
        if (a === 0) continue;
        const dIdx = (ty * this.width + tx) * 4;
        if (a === 255) {
          this.data[dIdx] = srcData[sIdx];
          this.data[dIdx + 1] = srcData[sIdx + 1];
          this.data[dIdx + 2] = srcData[sIdx + 2];
          this.data[dIdx + 3] = 255;
        } else {
          const hex = `#${srcData[sIdx].toString(16).padStart(2, '0')}${srcData[sIdx + 1]
            .toString(16)
            .padStart(2, '0')}${srcData[sIdx + 2].toString(16).padStart(2, '0')}`;
          this.setPixel(tx, ty, hex, a);
        }
      }
    }
    this.dirty = true;
    return this;
  }

  /**
   * Flushes any pending pixel buffer modifications to the underlying HTMLCanvasElement
   * and returns the canvas for fast `ctx.drawImage()` rendering.
   */
  flush() {
    if (this.dirty) {
      this.ctx.putImageData(this.imageData, 0, 0);
      this.dirty = false;
    }
    return this.canvas;
  }

  /**
   * Alias for `flush()` to synchronize the ImageData buffer to the underlying canvas.
   */
  sync() {
    return this.flush();
  }

  toCanvas() {
    return this.flush();
  }

  clone() {
    const copy = new PixelSurface(this.width, this.height);
    copy.data.set(this.data);
    copy.anchorX = this.anchorX;
    copy.anchorY = this.anchorY;
    copy.meta = { ...this.meta };
    copy.dirty = true;
    return copy;
  }

  /**
   * Returns a new horizontally mirrored PixelSurface.
   */
  flipHorizontal() {
    const flipped = new PixelSurface(this.width, this.height);
    flipped.anchorX = this.width - this.anchorX;
    flipped.anchorY = this.anchorY;
    flipped.meta = { ...this.meta };
    if (typeof flipped.meta.handX === 'number') {
      flipped.meta.handX = this.width - 1 - flipped.meta.handX;
    }
    flipped.blit(this, 0, 0, true, false);
    flipped.flush();
    return flipped;
  }

  /**
   * Returns a new vertically mirrored PixelSurface.
   */
  flipVertical() {
    const flipped = new PixelSurface(this.width, this.height);
    flipped.anchorX = this.anchorX;
    flipped.anchorY = this.height - this.anchorY;
    flipped.meta = { ...this.meta };
    flipped.blit(this, 0, 0, false, true);
    flipped.flush();
    return flipped;
  }

  /**
   * Creates a 16-bit hit-flash variant (white/crimson/holy silhouette preserving dark outlines).
   */
  createFlashVariant(primaryHex = '#ffffff', secondaryHex = '#a8d8ff', outlineHex = '#201030') {
    const flash = new PixelSurface(this.width, this.height);
    flash.anchorX = this.anchorX;
    flash.anchorY = this.anchorY;
    flash.meta = { ...this.meta };

    const cPrimary = hexToRgb(primaryHex);
    const cSecondary = hexToRgb(secondaryHex);
    const cOutline = hexToRgb(outlineHex);

    const len = this.data.length;
    for (let i = 0; i < len; i += 4) {
      const a = this.data[i + 3];
      if (a === 0) continue;
      const lum = this.data[i] * 0.299 + this.data[i + 1] * 0.587 + this.data[i + 2] * 0.114;
      let target = cPrimary;
      if (lum < 32) {
        target = cOutline;
      } else if (lum < 110) {
        target = cSecondary;
      }
      flash.data[i] = target.r;
      flash.data[i + 1] = target.g;
      flash.data[i + 2] = target.b;
      flash.data[i + 3] = a;
    }
    flash.flush();
    return flash;
  }
}

/**
 * Draws a 2D pixel matrix directly onto a CanvasRenderingContext2D.
 */
export function drawPixelMatrix(ctx, matrix, palette, x = 0, y = 0, scale = 1) {
  if (!ctx || !matrix || !palette) return;
  const ox = Math.round(x);
  const oy = Math.round(y);
  const s = Math.max(1, Math.round(scale));

  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const key = row[c];
      if (key === ' ' || key === '.' || key === 0 || key === null || key === undefined) continue;
      const color = palette[key];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(ox + c * s, oy + r * s, s, s);
    }
  }
}

/**
 * Applies a crisp 1-pixel 4-neighbour (or 8-neighbour) dark outline around all opaque pixels
 * on a PixelSurface.
 */
export function applyOutline(surface, color = PALETTES.OUTLINE_DARK, eightWay = false) {
  if (!surface || !color) return surface;
  const w = surface.width;
  const h = surface.height;
  const src = new Uint8ClampedArray(surface.data);
  const { r, g, b } = hexToRgb(color);

  const isOpaqueAt = (px, py) => {
    if (px < 0 || px >= w || py < 0 || py >= h) return false;
    return src[(py * w + px) * 4 + 3] > 20;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (src[idx + 3] > 20) continue;

      let neighborOpaque =
        isOpaqueAt(x - 1, y) ||
        isOpaqueAt(x + 1, y) ||
        isOpaqueAt(x, y - 1) ||
        isOpaqueAt(x, y + 1);

      if (!neighborOpaque && eightWay) {
        neighborOpaque =
          isOpaqueAt(x - 1, y - 1) ||
          isOpaqueAt(x + 1, y - 1) ||
          isOpaqueAt(x - 1, y + 1) ||
          isOpaqueAt(x + 1, y + 1);
      }

      if (neighborOpaque) {
        surface.data[idx] = r;
        surface.data[idx + 1] = g;
        surface.data[idx + 2] = b;
        surface.data[idx + 3] = 255;
      }
    }
  }
  surface.dirty = true;
  return surface;
}

/**
 * Fills a rectangle on a PixelSurface using a 16-bit dithering pattern between c1 and c2.
 * `pattern` can be a key in DITHER_PATTERNS, a float ratio (0..1) using 4x4 Bayer dithering,
 * or a predicate function `(x, y) => boolean`.
 */
export function ditherRect(surface, x, y, w, h, c1, c2, pattern = 'CHECKER') {
  if (!surface || w <= 0 || h <= 0) return surface;
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(surface.width, Math.round(x + w));
  const y1 = Math.min(surface.height, Math.round(y + h));

  let fn = DITHER_PATTERNS.CHECKER;
  if (typeof pattern === 'function') {
    fn = pattern;
  } else if (typeof pattern === 'number') {
    const threshold = clamp(pattern, 0, 1) * 16;
    fn = (px, py) => BAYER_4X4[py & 3][px & 3] < threshold;
  } else if (typeof pattern === 'string' && DITHER_PATTERNS[pattern]) {
    fn = DITHER_PATTERNS[pattern];
  }

  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const useSecond = fn(px, py);
      const col = useSecond ? c2 : c1;
      if (col) {
        surface.setPixel(px, py, col);
      }
    }
  }
  return surface;
}

/**
 * Fills a vertical gradient rectangle on a PixelSurface using ordered 4x4 Bayer dithering
 * across an array of color stops (`rampColors`).
 */
export function ditherGradientRect(surface, x, y, w, h, rampColors) {
  if (!surface || !rampColors || rampColors.length === 0) return surface;
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(surface.width, Math.round(x + w));
  const y1 = Math.min(surface.height, Math.round(y + h));
  const maxIdx = rampColors.length - 1;

  for (let py = y0; py < y1; py++) {
    const normY = h > 1 ? (py - y) / (h - 1) : 0;
    const scaled = clamp(normY, 0, 1) * maxIdx;
    const idxA = Math.min(maxIdx, Math.floor(scaled));
    const idxB = Math.min(maxIdx, idxA + 1);
    const frac = scaled - idxA;
    const threshold = frac * 16;

    for (let px = x0; px < x1; px++) {
      const bayer = BAYER_4X4[py & 3][px & 3];
      const col = bayer < threshold ? rampColors[idxB] : rampColors[idxA];
      surface.setPixel(px, py, col);
    }
  }
  return surface;
}

/**
 * Procedural helper: draws a bevelled 16-bit gothic ashlar stone block with mortar grooves,
 * specular top/left bevels, umbral bottom/right edges, and weathered surface pits.
 */
export function drawAshlarStoneBlock(surface, x, y, w, h, colors, seed = 101) {
  const cMortar = colors.mortar || PALETTES.TILES.stoneAbyss;
  const cShadow = colors.shadow || PALETTES.TILES.stoneDeep;
  const cBase = colors.base || PALETTES.TILES.stoneDark;
  const cMid = colors.mid || PALETTES.TILES.stoneMid;
  const cLight = colors.light || PALETTES.TILES.stoneLight;
  const cHighlight = colors.highlight || PALETTES.TILES.stoneHighlight;

  // Base fill
  surface.fillRect(x, y, w, h, cBase);

  // Subtle dithered midtone texture
  for (let py = y + 1; py < y + h - 1; py++) {
    for (let px = x + 1; px < x + w - 1; px++) {
      const n = hash2D(px, py, seed);
      if (n > 0.68) {
        surface.setPixel(px, py, cMid);
      } else if (n < 0.16) {
        surface.setPixel(px, py, cShadow);
      }
    }
  }

  // Top & left chiseled bevel
  surface.hline(x + 1, x + w - 2, y + 1, cLight);
  surface.vline(x + 1, y + 1, y + h - 2, cMid);
  surface.setPixel(x + 1, y + 1, cHighlight);

  // Bottom & right shadow bevel
  surface.hline(x + 1, x + w - 2, y + h - 2, cShadow);
  surface.vline(x + w - 2, y + 1, y + h - 2, cShadow);

  // Outer mortar joint
  surface.strokeRect(x, y, w, h, cMortar);

  // Rounded corner mortar nicks
  surface.setPixel(x + 1, y + 1, cMid);
  surface.setPixel(x + w - 2, y + 1, cShadow);
  surface.setPixel(x + 1, y + h - 2, cShadow);

  return surface;
}

/**
 * Procedural helper: draws a pointed gothic lancet arch window or doorway onto a PixelSurface.
 */
export function drawGothicArch(surface, cx, topY, halfWidth, height, colors) {
  const cFrameDark = colors.frameDark || PALETTES.TILES.stoneDeep;
  const cFrameMid = colors.frameMid || PALETTES.TILES.stoneMid;
  const cFrameLight = colors.frameLight || PALETTES.TILES.stoneLight;
  const cInterior = colors.interior || PALETTES.VOID_BLACK;

  const springY = topY + Math.floor(height * 0.42);
  const bottomY = topY + height - 1;

  for (let py = topY; py <= bottomY; py++) {
    let curHalfW = halfWidth;
    if (py < springY) {
      const t = (py - topY) / Math.max(1, springY - topY);
      curHalfW = Math.round(halfWidth * Math.pow(t, 0.72));
    }
    const leftX = cx - curHalfW;
    const rightX = cx + curHalfW;

    // Arch stone voussoir ring
    surface.setPixel(leftX - 2, py, cFrameDark);
    surface.setPixel(leftX - 1, py, cFrameLight);
    surface.setPixel(rightX + 1, py, cFrameMid);
    surface.setPixel(rightX + 2, py, cFrameDark);

    // Interior fill
    if (rightX >= leftX) {
      surface.hline(leftX, rightX, py, cInterior);
    }
  }
  return surface;
}

/**
 * Procedural helper: draws weathered medieval timber planks with woodgrain striations.
 */
export function drawWoodGrainRect(surface, x, y, w, h, vertical = false, seed = 404) {
  const cDeep = PALETTES.TILES.woodDeep;
  const cDark = PALETTES.TILES.woodDark;
  const cMid = PALETTES.TILES.woodMid;
  const cLight = PALETTES.TILES.woodLight;

  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      const coordA = vertical ? px : py;
      const grain = Math.sin(coordA * 0.85 + hash2D(coordA, seed, 17) * 3.0);
      const knot = hash2D(px, py, seed);
      let col = cMid;
      if (grain < -0.45) col = cDark;
      else if (grain > 0.55) col = cLight;
      if (knot < 0.08) col = cDeep;
      surface.setPixel(px, py, col);
    }
  }

  // Plank seam border
  surface.strokeRect(x, y, w, h, cDeep);
  if (vertical) {
    surface.vline(x + 1, y + 1, y + h - 2, cLight);
  } else {
    surface.hline(x + 1, x + w - 2, y + 1, cLight);
  }
  return surface;
}