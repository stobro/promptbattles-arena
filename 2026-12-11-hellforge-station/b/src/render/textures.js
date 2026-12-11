// ============================================================================
// src/render/textures.js
// Procedural PBR texture sets, painted at load time into canvases with seeded
// deterministic randomness. Every set returns { map, normalMap, roughnessMap,
// aoMap } derived from one per-pixel "surface shader" that outputs colour,
// height and roughness per texel:
//   shader(u, v, x, y) -> { c: [r,g,b] (0..1), h (0..1), r (0..1) }
// Normal maps come from central differences on the height field, AO from a
// blurred height field, so albedo / relief / sheen always agree.
//
// All noise is lattice value noise with the lattice WRAPPED at the texture
// period, so every map tiles seamlessly under RepeatWrapping.
// ============================================================================

import * as THREE from 'three';

// ------------------------------------------------------------------ noise --
// Deterministic integer hash -> [0,1).
function hash2i(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Tileable value noise. u,v in [0,1); fu/fv = integer lattice periods.
function tileNoise(u, v, fu, fv, seed) {
  const x = u * fu, y = v * fv;
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wx0 = ((xi % fu) + fu) % fu, wx1 = (wx0 + 1) % fu;
  const wy0 = ((yi % fv) + fv) % fv, wy1 = (wy0 + 1) % fv;
  const a = hash2i(wx0, wy0, seed);
  const b = hash2i(wx1, wy0, seed);
  const c = hash2i(wx0, wy1, seed);
  const d = hash2i(wx1, wy1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

// Tileable fbm: integer frequencies double each octave so wrapping survives.
function fbmT(u, v, fu, fv, seed, oct = 4) {
  let sum = 0, amp = 0.5, norm = 0;
  let fU = fu, fV = fv;
  for (let o = 0; o < oct; o++) {
    sum += amp * tileNoise(u, v, fU, fV, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    fU *= 2; fV *= 2;
  }
  return sum / norm;
}

// Tileable ridged noise: sharp creases at lattice ridges (cracks/veins).
function ridgedT(u, v, fu, fv, seed, oct = 3) {
  let sum = 0, amp = 0.55, norm = 0;
  let fU = fu, fV = fv;
  for (let o = 0; o < oct; o++) {
    const n = 1 - Math.abs(tileNoise(u, v, fU, fV, seed + o * 57) * 2 - 1);
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    fU *= 2; fV *= 2;
  }
  return sum / norm;
}

// ---------------------------------------------------------------- helpers --
/** Canvas -> THREE texture. srgb=true marks albedo maps. */
export function canvasToTexture(canvas, srgb = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;              // raised to device max by MaterialLib
  t.needsUpdate = true;
  return t;
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

/**
 * Runs a per-texel surface shader over a size x size tile and returns raw
 * Float32 fields plus the albedo canvas.
 */
function bake(size, shader) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const s = shader(u, v, x, y);
      const i = y * size + x;
      const o = i * 4;
      px[o]     = Math.max(0, Math.min(255, s.c[0] * 255));
      px[o + 1] = Math.max(0, Math.min(255, s.c[1] * 255));
      px[o + 2] = Math.max(0, Math.min(255, s.c[2] * 255));
      px[o + 3] = 255;
      height[i] = Math.max(0, Math.min(1, s.h));
      rough[i]  = Math.max(0, Math.min(1, s.r));
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, height, rough };
}

/** Height field -> tangent-space normal map canvas (wrapped sampling). */
function normalCanvas(height, size, strength) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size, yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size, xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      let nx = -dx, ny = -dy, nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv; ny *= inv; nz *= inv;
      const o = (y * size + x) * 4;
      px[o]     = (nx * 0.5 + 0.5) * 255;
      px[o + 1] = (ny * 0.5 + 0.5) * 255;
      px[o + 2] = (nz * 0.5 + 0.5) * 255;
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Blurred inverted height -> soft AO map. */
function aoCanvas(height, size) {
  // Two cheap box blur passes on a wrapped field.
  const blur = (src) => {
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size, yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size, xp = (x + 1) % size;
        out[y * size + x] =
          (src[y * size + x] * 4 +
           src[y * size + xm] + src[y * size + xp] +
           src[ym * size + x] + src[yp * size + x]) / 8;
      }
    }
    return out;
  };
  const b = blur(blur(height));
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;
  for (let i = 0; i < size * size; i++) {
    // Recessed areas (low blurred height) darken; raised areas stay 1.
    const ao = 0.45 + 0.55 * b[i];
    const o = i * 4;
    const val = ao * 255;
    px[o] = val; px[o + 1] = val; px[o + 2] = val; px[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function roughCanvas(rough, size) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;
  for (let i = 0; i < size * size; i++) {
    const val = rough[i] * 255;
    const o = i * 4;
    px[o] = val; px[o + 1] = val; px[o + 2] = val; px[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Bake + derive the full texture set. */
function finishSet(size, shader, normalStrength = 2.2) {
  const { canvas, height, rough } = bake(size, shader);
  return {
    map:          canvasToTexture(canvas, true),
    normalMap:    canvasToTexture(normalCanvas(height, size, normalStrength)),
    roughnessMap: canvasToTexture(roughCanvas(rough, size)),
    aoMap:        canvasToTexture(aoCanvas(height, size)),
  };
}

// ============================================================================
// SCRATCHED METAL — brushed steel plating with rivet grid and wear scratches.
// Used for floors, machinery shells, gun receivers (dark tint in materials).
// ============================================================================
export function makeMetal(size = 256) {
  // Rivet grid: 4 x 4 cells, rivet at each cell centre.
  const cell = size / 4;
  return finishSet(size, (u, v, x, y) => {
    // Long horizontal brushed streaks (anisotropic lattice).
    const streak = tileNoise(u, v, 4, 72, 11);
    // Broad tonal patching and grime.
    const patch = fbmT(u, v, 3, 3, 23, 4);
    const grime = fbmT(u, v, 7, 7, 71, 3);

    // Two families of scratches: thin bright scuffs in the coating.
    const sA = tileNoise(u, v, 3, 90, 37);
    const sB = tileNoise(u, v, 64, 5, 53);
    let scratch = 0;
    if (sA > 0.765) scratch = Math.min(1, (sA - 0.765) * 22);
    if (sB > 0.775) scratch = Math.max(scratch, Math.min(1, (sB - 0.775) * 20));

    // Rivet: distance to the current cell centre.
    const cx = (Math.floor(x / cell) + 0.5) * cell;
    const cy = (Math.floor(y / cell) + 0.5) * cell;
    const d = Math.hypot(x - cx, y - cy);
    const rivet = d < size * 0.016 ? 1 : 0;
    const rivetRing = d < size * 0.02 && d >= size * 0.016 ? 1 : 0;

    // Slight panel edge groove at cell borders.
    const ex = Math.min(x % cell, cell - (x % cell));
    const ey = Math.min(y % cell, cell - (y % cell));
    const seam = (ex < 1.5 || ey < 1.5) ? 1 : 0;

    let base = 0.5 + (streak - 0.5) * 0.16 + (patch - 0.5) * 0.22 - grime * 0.06;
    base += scratch * 0.16 + rivet * 0.14;
    base -= seam * 0.12 + rivetRing * 0.06;

    // Cold bluish steel tint.
    const c = [base * 0.94, base * 0.97, base * 1.04];

    let h = 0.5 + (patch - 0.5) * 0.24 + (streak - 0.5) * 0.1;
    h += rivet * 0.45 - rivetRing * 0.12 - seam * 0.3 - scratch * 0.14;
    h += (tileNoise(u, v, 26, 26, 91) - 0.5) * 0.08;

    // Coating roughness varies; scratches cut through to shiny bare steel.
    let r = 0.42 + (patch - 0.5) * 0.3 + grime * 0.18 - scratch * 0.26;
    r += rivet * -0.1 + seam * 0.2;
    return { c, h, r };
  }, 2.4);
}

// ============================================================================
// FLOOR GRATING — dark steel walkway grid: square holes, cross bars and
// raised diamond tread bumps. Holes read near-black with deep AO.
// ============================================================================
export function makeGrating(size = 256) {
  const period = size / 8; // 8 x 8 holes per tile
  return finishSet(size, (u, v, x, y) => {
    const lx = x % period, ly = y % period;
    const frame = size / 512 * 10 + 2;          // bar width in px (~7)
    const onBar = lx < frame || lx > period - frame ||
                  ly < frame || ly > period - frame;

    const grime = fbmT(u, v, 5, 5, 17, 3);
    const streak = tileNoise(u, v, 6, 40, 29);

    let c, h, r;
    if (onBar) {
      // Diamond tread bumps alternating on the bar tops.
      const bx = (x + (Math.floor(y / period) % 2) * period * 0.5) % (period * 1);
      const tread = (lx > period * 0.3 && lx < period * 0.44 &&
                     ly > period * 0.3 && ly < period * 0.44) ? 1 : 0;
      let base = 0.34 + (streak - 0.5) * 0.1 - grime * 0.08 + tread * 0.1;
      c = [base * 0.95, base, base * 1.05];
      h = 0.62 + tread * 0.2 + (tileNoise(u, v, 30, 30, 41) - 0.5) * 0.06;
      r = 0.5 + grime * 0.2 - tread * 0.1;
    } else {
      // The hole: a dark void with faint rust-coloured depth.
      c = [0.028, 0.026, 0.024];
      h = 0.04;
      r = 0.92;
    }
    return { c, h, r };
  }, 2.8);
}

// ============================================================================
// PANEL CONCRETE — cast plating with pour-mottle, stains and recessed seam
// grooves every half tile. The station's clean-corporate wall material.
// ============================================================================
export function makeConcrete(size = 256) {
  const half = size / 2;
  return finishSet(size, (u, v, x, y) => {
    const mottle = fbmT(u, v, 4, 4, 61, 5);
    const fine = fbmT(u, v, 16, 16, 83, 3);
    const stain = fbmT(u, v, 3, 3, 97, 4);

    // Recessed panel seams.
    const ex = Math.min(x % half, half - (x % half));
    const ey = Math.min(y % half, half - (y % half));
    const seamW = 2;
    const seam = (ex < seamW || ey < seamW) ? 1 : (ex < seamW * 2.4 || ey < seamW * 2.4 ? 0.5 : 0);

    let base = 0.5 + (mottle - 0.5) * 0.2 + (fine - 0.5) * 0.08;
    base -= Math.max(0, stain - 0.55) * 0.5;         // dark streak stains
    base -= seam * 0.18;
    // Faint warm speckle aggregate in the pour.
    const speck = tileNoise(u, v, 48, 48, 7) > 0.88 ? 0.06 : 0;

    const c = [base + speck, base * 0.99 + speck * 0.8, base * 0.95];

    let h = 0.55 + (mottle - 0.5) * 0.3 + (fine - 0.5) * 0.12 - seam * 0.35;
    h -= Math.max(0, stain - 0.6) * 0.15;

    let r = 0.72 + (fine - 0.5) * 0.18 + Math.max(0, stain - 0.55) * 0.25;
    r += seam * 0.1;
    return { c, h, r };
  }, 2.0);
}

// ============================================================================
// CRACKED BASALT — volcanic rock torn from the moon's crust: vesicle pocks,
// ridged cooling cracks, faint oxidised warmth in the crevices.
// ============================================================================
export function makeBasalt(size = 256) {
  return finishSet(size, (u, v, x, y) => {
    const rock = fbmT(u, v, 5, 5, 131, 5);
    const grit = fbmT(u, v, 20, 20, 149, 3);
    const crackF = ridgedT(u, v, 6, 6, 163, 3);
    const crack2 = ridgedT(u, v, 12, 12, 173, 2);

    // Two crack scales; the big ones carve, the small ones scratch.
    let crack = 0;
    if (crackF > 0.78) crack = Math.min(1, (crackF - 0.78) * 9);
    let scratch = 0;
    if (crack2 > 0.84) scratch = Math.min(1, (crack2 - 0.84) * 8);

    // Vesicle pocks.
    const pock = tileNoise(u, v, 26, 26, 191) > 0.86 ? 1 : 0;

    let base = 0.16 + rock * 0.16 + (grit - 0.5) * 0.05;
    base -= crack * 0.1 + scratch * 0.05 + pock * 0.05;

    // Oxidised warmth gathers inside the fissures.
    const warm = crack * 0.12;
    const c = [base + warm * 1.2, base + warm * 0.35, base + warm * 0.2];

    let h = 0.45 + rock * 0.4 + (grit - 0.5) * 0.16;
    h -= crack * 0.35 + scratch * 0.18 + pock * 0.22;

    let r = 0.82 + (grit - 0.5) * 0.12 + crack * 0.1 - pock * 0.08;
    return { c, h, r };
  }, 2.6);
}

// ============================================================================
// FLESH — the breach growth: wet red tissue in fat lumps, threaded with
// bright vein filaments. The albedo doubles as the material's emissiveMap so
// MaterialLib can pulse the veins with hell-light.
// ============================================================================
export function makeFlesh(size = 256) {
  return finishSet(size, (u, v, x, y) => {
    const lump = fbmT(u, v, 4, 4, 211, 4);
    const fine = fbmT(u, v, 14, 14, 223, 3);
    const veinF = ridgedT(u, v, 7, 7, 239, 3);
    const vein2 = ridgedT(u, v, 15, 15, 251, 2);

    let vein = 0;
    if (veinF > 0.8) vein = Math.min(1, (veinF - 0.8) * 12);
    if (vein2 > 0.86) vein = Math.max(vein, Math.min(1, (vein2 - 0.86) * 9));

    // Lumpy base colour from dark clot to inflamed red.
    let r = 0.24 + lump * 0.34 + (fine - 0.5) * 0.06;
    let g = 0.05 + lump * 0.1;
    let b = 0.06 + lump * 0.08;
    // Veins: bright oxygenated crimson, slightly emissive-looking.
    r = r * (1 - vein) + vein * 0.95;
    g = g * (1 - vein) + vein * 0.2;
    b = b * (1 - vein) + vein * 0.18;

    let h = 0.3 + lump * 0.6 + vein * 0.08 + (fine - 0.5) * 0.06;

    // Wet tissue: low roughness on the taut lumps, waxier in the hollows.
    let ro = 0.28 + (1 - lump) * 0.22 - vein * 0.06 + (fine - 0.5) * 0.06;
    return { c: [r, g, b], h, r: ro };
  }, 2.6);
}

// ============================================================================
// BONE — spires and demon armour trim: aged ivory with longitudinal stress
// cracks and porous pitting. Slightly warm so hell-light stains it.
// ============================================================================
export function makeBone(size = 256) {
  return finishSet(size, (u, v, x, y) => {
    const mottle = fbmT(u, v, 5, 5, 277, 4);
    const pores = tileNoise(u, v, 34, 34, 283);
    // Long vertical stress cracks.
    const crackF = tileNoise(u, v, 46, 4, 293);
    let crack = crackF > 0.78 ? Math.min(1, (crackF - 0.78) * 14) : 0;

    const pore = pores > 0.9 ? 1 : 0;

    let base = 0.62 + (mottle - 0.5) * 0.2;
    base -= crack * 0.24 + pore * 0.2;

    const c = [base * 1.0, base * 0.93, base * 0.76];

    let h = 0.55 + (mottle - 0.5) * 0.3 - crack * 0.3 - pore * 0.28;

    let r = 0.5 + (mottle - 0.5) * 0.2 + pore * 0.25 + crack * 0.2;
    return { c, h, r };
  }, 2.2);
}