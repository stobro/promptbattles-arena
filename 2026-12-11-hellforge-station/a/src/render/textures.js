import * as THREE from 'three';
import { RNG, clamp, saturate } from '../core/math.js';

function createCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function periodicNoise(x, y, cells, seed) {
  const gx = x * cells;
  const gy = y * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = fade(gx - ix);
  const fy = fade(gy - iy);
  const wrap = value => ((value % cells) + cells) % cells;
  const x0 = wrap(ix);
  const x1 = wrap(ix + 1);
  const y0 = wrap(iy);
  const y1 = wrap(iy + 1);
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

function fbm(x, y, seed, octaves = 5, baseCells = 4) {
  let value = 0;
  let amplitude = 0.55;
  let normalizer = 0;
  let cells = baseCells;
  for (let octave = 0; octave < octaves; octave++) {
    value += periodicNoise(x, y, cells, seed + octave * 1013) * amplitude;
    normalizer += amplitude;
    amplitude *= 0.5;
    cells *= 2;
  }
  return value / normalizer;
}

function ridged(x, y, seed, octaves = 4, baseCells = 5) {
  let value = 0;
  let amplitude = 0.58;
  let normalizer = 0;
  let cells = baseCells;
  for (let octave = 0; octave < octaves; octave++) {
    const n = Math.abs(periodicNoise(x, y, cells, seed + octave * 733) * 2 - 1);
    value += (1 - n) * amplitude;
    normalizer += amplitude;
    amplitude *= 0.52;
    cells *= 2;
  }
  return value / normalizer;
}

function writePixel(data, index, r, g, b, a = 255) {
  data[index] = clamp(Math.round(r), 0, 255);
  data[index + 1] = clamp(Math.round(g), 0, 255);
  data[index + 2] = clamp(Math.round(b), 0, 255);
  data[index + 3] = a;
}

function channel(size, initial = 0) {
  const canvas = createCanvas(size);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const image = context.createImageData(size, size);
  if (initial) {
    for (let i = 0; i < image.data.length; i += 4) writePixel(image.data, i, initial, initial, initial);
  }
  return { canvas, context, image };
}

function finishChannel(target) {
  target.context.putImageData(target.image, 0, 0);
  return target.canvas;
}

/** Seamless grayscale fractal noise, useful for shaders and additional detail. */
export function makeNoiseCanvas(size = 256, seed = 1) {
  size = Math.max(16, size | 0);
  const numericSeed = typeof seed === 'string' ? new RNG(seed).seed : seed | 0;
  const target = channel(size);
  const data = target.image.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = fbm(x / size, y / size, numericSeed, 6, 4) * 255;
      writePixel(data, (y * size + x) * 4, value, value, value);
    }
  }
  return finishChannel(target);
}

/** Wrapped Sobel-style tangent-space normal derivation from a height canvas. */
export function deriveNormalMap(canvas, strength = 2) {
  const size = canvas.width;
  const source = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, size, size).data;
  const output = createCanvas(size);
  const context = output.getContext('2d');
  const image = context.createImageData(size, size);
  const sample = (x, y) => {
    const sx = ((x % size) + size) % size;
    const sy = ((y % size) + size) % size;
    return source[(sy * size + sx) * 4] / 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx =
        (sample(x + 1, y - 1) + 2 * sample(x + 1, y) + sample(x + 1, y + 1)) -
        (sample(x - 1, y - 1) + 2 * sample(x - 1, y) + sample(x - 1, y + 1));
      const dy =
        (sample(x - 1, y + 1) + 2 * sample(x, y + 1) + sample(x + 1, y + 1)) -
        (sample(x - 1, y - 1) + 2 * sample(x, y - 1) + sample(x + 1, y - 1));
      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1;
      const invLength = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLength;
      ny *= invLength;
      nz *= invLength;
      const index = (y * size + x) * 4;
      writePixel(image.data, index, (nx * 0.5 + 0.5) * 255, (ny * 0.5 + 0.5) * 255, (nz * 0.5 + 0.5) * 255);
    }
  }
  context.putImageData(image, 0, 0);
  return output;
}

function randomWalk(context, rng, size, segments, width, style) {
  context.strokeStyle = style;
  context.lineWidth = width;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  let x = rng.range(0, size);
  let y = rng.range(0, size);
  context.moveTo(x, y);
  let angle = rng.range(0, Math.PI * 2);
  for (let i = 0; i < segments; i++) {
    angle += rng.range(-0.75, 0.75);
    const length = rng.range(size * 0.015, size * 0.075);
    x += Math.cos(angle) * length;
    y += Math.sin(angle) * length;
    context.lineTo(x, y);
  }
  context.stroke();
}

function drawSurfaceDetails(kind, canvases, rng, size) {
  const { albedo, height, roughness, emissive } = canvases;
  const a = albedo.context;
  const h = height.context;
  const r = roughness.context;
  const e = emissive.context;

  if (kind === 'metal' || kind === 'paintedMetal' || kind === 'hotMetal' || kind === 'grating') {
    for (let i = 0; i < size * 0.7; i++) {
      const x = rng.range(0, size);
      const y = rng.range(0, size);
      const length = rng.range(2, size * 0.18);
      const bright = rng.chance(0.42);
      a.strokeStyle = bright ? `rgba(210,220,225,${rng.range(0.08, 0.3)})` : `rgba(5,8,10,${rng.range(0.08, 0.32)})`;
      a.lineWidth = rng.range(0.35, 1.2);
      a.beginPath();
      a.moveTo(x, y);
      a.lineTo(x + length, y + rng.range(-2, 2));
      a.stroke();
      h.strokeStyle = bright ? 'rgba(25,25,25,.45)' : 'rgba(225,225,225,.35)';
      h.lineWidth = a.lineWidth;
      h.beginPath();
      h.moveTo(x, y);
      h.lineTo(x + length, y);
      h.stroke();
    }

    const panelCount = kind === 'grating' ? 8 : 4;
    a.strokeStyle = 'rgba(4,8,10,.52)';
    h.strokeStyle = 'rgba(15,15,15,.8)';
    a.lineWidth = 2;
    h.lineWidth = 3;
    for (let i = 0; i <= panelCount; i++) {
      const p = Math.round((i / panelCount) * size);
      a.beginPath(); a.moveTo(p, 0); a.lineTo(p, size); a.stroke();
      h.beginPath(); h.moveTo(p, 0); h.lineTo(p, size); h.stroke();
    }

    if (kind === 'paintedMetal') {
      for (let i = 0; i < 20; i++) {
        const x = rng.range(0, size);
        const y = rng.range(0, size);
        const radius = rng.range(1, size * 0.025);
        a.fillStyle = `rgba(35,38,39,${rng.range(0.25, 0.8)})`;
        a.beginPath();
        a.ellipse(x, y, radius * rng.range(0.4, 1.8), radius, rng.range(0, Math.PI), 0, Math.PI * 2);
        a.fill();
        r.fillStyle = 'rgba(235,235,235,.35)';
        r.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }
    }

    if (kind === 'hotMetal') {
      e.lineCap = 'round';
      for (let i = 0; i < 9; i++) {
        randomWalk(e, rng, size, 8, rng.range(1, 3), `rgba(255,${rng.int(45, 115)},5,${rng.range(0.25, 0.65)})`);
      }
    }
  }

  if (kind === 'concrete' || kind === 'basalt' || kind === 'scorched') {
    const crackCount = kind === 'basalt' ? 20 : 10;
    for (let i = 0; i < crackCount; i++) {
      const width = rng.range(0.7, kind === 'basalt' ? 3.4 : 1.7);
      randomWalk(a, rng, size, rng.int(4, 10), width + 1, 'rgba(2,2,3,.75)');
      randomWalk(h, rng, size, rng.int(4, 10), width + 1.5, 'rgba(0,0,0,.85)');
      if (kind === 'basalt' && i % 3 === 0) {
        randomWalk(e, rng, size, 7, width * 0.6, 'rgba(255,65,4,.34)');
      }
    }
  }

  if (kind === 'flesh') {
    for (let i = 0; i < 25; i++) {
      const x = rng.range(0, size);
      const y = rng.range(0, size);
      const length = rng.range(size * 0.08, size * 0.4);
      a.strokeStyle = `rgba(${rng.int(85, 150)},8,15,${rng.range(0.25, 0.6)})`;
      a.lineWidth = rng.range(0.8, 2.5);
      a.beginPath();
      a.moveTo(x, y);
      a.bezierCurveTo(x + length * 0.2, y - length * 0.2, x + length * 0.7, y + length * 0.3, x + length, y);
      a.stroke();
      e.strokeStyle = 'rgba(110,0,5,.15)';
      e.lineWidth = a.lineWidth * 0.5;
      e.stroke();
    }
  }

  if (kind === 'bone') {
    for (let i = 0; i < 45; i++) {
      const y = rng.range(0, size);
      a.strokeStyle = `rgba(70,46,30,${rng.range(0.05, 0.2)})`;
      a.lineWidth = rng.range(0.4, 1.4);
      a.beginPath();
      a.moveTo(0, y);
      a.bezierCurveTo(size * 0.3, y + rng.range(-8, 8), size * 0.7, y + rng.range(-8, 8), size, y);
      a.stroke();
    }
  }
}

function surfaceSample(kind, x, y, rngValues) {
  const broad = fbm(x, y, rngValues.seed, 5, 4);
  const fine = fbm(x, y, rngValues.seed + 97, 4, 18);
  const ridge = ridged(x, y, rngValues.seed + 211, 4, 6);
  const grain = hash2(Math.floor(x * 1024), Math.floor(y * 1024), rngValues.seed + 31);
  let color = [0.3, 0.3, 0.3];
  let height = broad;
  let roughness = 0.7;
  let metalness = 0;
  let ao = 1;
  let emission = [0, 0, 0];

  switch (kind) {
    case 'paintedMetal': {
      const wear = saturate((ridge - 0.69) * 4.5 + (grain - 0.94) * 4);
      const base = [0.12 + broad * 0.08, 0.2 + broad * 0.09, 0.24 + broad * 0.1];
      const exposed = [0.31 + fine * 0.17, 0.33 + fine * 0.17, 0.34 + fine * 0.16];
      color = base.map((v, i) => v * (1 - wear) + exposed[i] * wear);
      height = 0.48 + broad * 0.14 + fine * 0.07 - wear * 0.13;
      roughness = 0.34 + fine * 0.25 + wear * 0.22;
      metalness = 0.64 + wear * 0.3;
      ao = 0.82 + broad * 0.18;
      break;
    }
    case 'hotMetal':
    case 'metal':
    case 'grating': {
      const brushed = periodicNoise(x, y * 0.08, 32, rngValues.seed + 17);
      const tone = 0.22 + broad * 0.18 + fine * 0.07 + brushed * 0.045;
      color = kind === 'hotMetal'
        ? [tone * 1.12, tone * 0.88, tone * 0.72]
        : [tone * 0.88, tone * 0.98, tone * 1.06];
      height = 0.42 + broad * 0.16 + brushed * 0.12 + grain * 0.025;
      roughness = 0.25 + fine * 0.35 + (kind === 'grating' ? 0.12 : 0);
      metalness = kind === 'grating' ? 0.88 : 0.94;
      ao = 0.75 + broad * 0.25;
      if (kind === 'hotMetal') {
        const heat = Math.pow(saturate((ridge - 0.64) * 3), 2);
        emission = [heat * 1.1, heat * 0.12, heat * 0.005];
      }
      break;
    }
    case 'concrete': {
      const pores = grain > 0.965 ? 0.25 : 0;
      const tone = 0.25 + broad * 0.25 + fine * 0.09 - pores;
      color = [tone * 1.02, tone, tone * 0.95];
      height = 0.35 + broad * 0.3 + fine * 0.14 - pores * 0.5;
      roughness = 0.73 + fine * 0.23;
      ao = 0.7 + broad * 0.3 - pores * 0.4;
      break;
    }
    case 'basalt': {
      const crack = Math.pow(saturate((ridge - 0.67) * 3.8), 2.2);
      const tone = 0.055 + broad * 0.09 + fine * 0.04;
      color = [tone * 1.08, tone * 0.91, tone * 0.88];
      height = 0.25 + broad * 0.42 + fine * 0.13 - crack * 0.28;
      roughness = 0.67 + fine * 0.29;
      ao = 0.62 + broad * 0.38 - crack * 0.25;
      emission = [crack * 0.6, crack * 0.055, 0];
      break;
    }
    case 'scorched': {
      const soot = saturate(broad * 1.35 - 0.2);
      const tone = 0.025 + fine * 0.09 + (1 - soot) * 0.08;
      color = [tone * 1.08, tone * 0.92, tone * 0.84];
      height = 0.25 + broad * 0.28 + fine * 0.22;
      roughness = 0.82 + fine * 0.17;
      metalness = 0.16;
      ao = 0.6 + broad * 0.35;
      break;
    }
    case 'flesh': {
      const veins = Math.pow(saturate((ridge - 0.59) * 3), 2);
      color = [
        0.19 + broad * 0.29 + veins * 0.16,
        0.018 + fine * 0.055,
        0.025 + fine * 0.045
      ];
      height = 0.32 + broad * 0.4 + Math.sin((x + broad * 0.08) * 85) * 0.04 - veins * 0.1;
      roughness = 0.38 + fine * 0.31;
      ao = 0.65 + broad * 0.35;
      emission = [veins * 0.16, veins * 0.002, 0];
      break;
    }
    case 'bone': {
      const marrow = Math.pow(saturate((ridge - 0.68) * 3), 2);
      const tone = 0.42 + broad * 0.35 + fine * 0.12;
      color = [tone * 1.05, tone * 0.94, tone * 0.75];
      height = 0.4 + broad * 0.25 + Math.sin(y * 110 + broad * 4) * 0.055;
      roughness = 0.48 + fine * 0.35;
      ao = 0.72 + broad * 0.28 - marrow * 0.25;
      break;
    }
    case 'lava': {
      const flow = fbm(x + broad * 0.08, y, rngValues.seed + 71, 5, 5);
      const crust = saturate((ridge - 0.54) * 2.6);
      const hot = Math.pow(1 - crust, 1.5);
      color = [0.055 + hot * 0.7, 0.025 + hot * 0.12, 0.018 + hot * 0.01];
      height = 0.25 + crust * 0.55 + fine * 0.1;
      roughness = 0.34 + crust * 0.53;
      metalness = 0.08;
      ao = 0.7 + flow * 0.3;
      emission = [hot * 1.7 + 0.15, hot * hot * 0.55, hot * hot * hot * 0.08];
      break;
    }
    default: {
      const tone = 0.2 + broad * 0.4;
      color = [tone, tone, tone];
      roughness = 0.6;
    }
  }

  return { color, height, roughness, metalness, ao, emission };
}

/** Generates a complete coordinated PBR set from one seamless height field. */
export function makeTextureSet(kind = 'metal', seed = 1, size = 256) {
  size = clamp(size | 0, 32, 1024);
  const rng = new RNG(seed);
  const numericSeed = rng.seed | 0;
  const albedo = channel(size);
  const height = channel(size);
  const roughness = channel(size);
  const metalness = channel(size);
  const ao = channel(size);
  const emissive = channel(size);
  const channels = [albedo, height, roughness, metalness, ao, emissive];
  const values = { seed: numericSeed };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4;
      const sample = surfaceSample(kind, x / size, y / size, values);
      writePixel(albedo.image.data, index, ...sample.color.map(value => Math.pow(saturate(value), 1 / 2.2) * 255));
      const h = sample.height * 255;
      writePixel(height.image.data, index, h, h, h);
      const rough = sample.roughness * 255;
      writePixel(roughness.image.data, index, rough, rough, rough);
      const metal = sample.metalness * 255;
      writePixel(metalness.image.data, index, metal, metal, metal);
      const occlusion = saturate(sample.ao) * 255;
      writePixel(ao.image.data, index, occlusion, occlusion, occlusion);
      writePixel(emissive.image.data, index, ...sample.emission.map(value => saturate(value) * 255));
    }
  }

  const canvases = {
    albedo: finishChannel(albedo),
    height: finishChannel(height),
    roughness: finishChannel(roughness),
    metalness: finishChannel(metalness),
    ao: finishChannel(ao),
    emissive: finishChannel(emissive)
  };
  const drawingContexts = {
    albedo,
    height,
    roughness,
    emissive
  };
  drawSurfaceDetails(kind, drawingContexts, rng, size);
  const normal = deriveNormalMap(canvases.height, kind === 'concrete' || kind === 'basalt' ? 3.2 : 2.1);
  canvases.normal = normal;

  return {
    kind,
    seed: numericSeed,
    size,
    canvases,
    albedo: canvases.albedo,
    normal,
    roughness: canvases.roughness,
    metalness: canvases.metalness,
    ao: canvases.ao,
    emissive: canvases.emissive
  };
}

function canvasTexture(canvas, color, anisotropy) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function instantiateSet(raw, anisotropy) {
  const set = {
    kind: raw.kind,
    seed: raw.seed,
    map: canvasTexture(raw.canvases.albedo, true, anisotropy),
    normalMap: canvasTexture(raw.canvases.normal, false, anisotropy),
    roughnessMap: canvasTexture(raw.canvases.roughness, false, anisotropy),
    metalnessMap: canvasTexture(raw.canvases.metalness, false, anisotropy),
    aoMap: canvasTexture(raw.canvases.ao, false, anisotropy),
    emissiveMap: canvasTexture(raw.canvases.emissive, true, anisotropy),
    heightCanvas: raw.canvases.height
  };
  set.normalScale = new THREE.Vector2(1, 1);
  return set;
}

export function createTextureLibrary(renderer) {
  const anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4);
  const library = {
    renderer,
    anisotropy,
    sets: new Map(),
    textures: new Set(),
    get(kind = 'metal') {
      return this.sets.get(kind) || this.sets.get('metal');
    },
    make(kind, seed = 1, size = 256) {
      const set = instantiateSet(makeTextureSet(kind, seed, size), anisotropy);
      this.sets.set(kind, set);
      for (const value of Object.values(set)) if (value?.isTexture) this.textures.add(value);
      this[kind] = set;
      return set;
    }
  };

  const definitions = [
    ['metal', 1103, 256],
    ['paintedMetal', 2207, 256],
    ['grating', 3301, 256],
    ['concrete', 4409, 256],
    ['basalt', 5519, 384],
    ['flesh', 6619, 256],
    ['scorched', 7723, 256],
    ['bone', 8839, 256],
    ['lava', 9949, 384],
    ['hotMetal', 10103, 256]
  ];
  for (const [kind, seed, size] of definitions) library.make(kind, seed, size);
  library.scratchedMetal = library.metal;
  return library;
}

export function disposeTextureLibrary(library) {
  if (!library) return;
  const textures = library.textures || new Set();
  for (const texture of textures) texture.dispose();
  textures.clear();
  library.sets?.clear();
}