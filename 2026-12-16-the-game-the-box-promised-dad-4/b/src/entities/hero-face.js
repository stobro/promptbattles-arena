// Len's head.
//
// The head is one dense surface: rings from the neck to the crown, then sculpted feature by
// feature, with the colour of every crease, bag and red nose painted into the vertices.
// Expressions are morph targets. Stubble and eyebrows carry the same targets, so everything
// on the face moves together. Eyeballs and eyelids are separate and really turn.
//
// CONVENTIONS
//   The group sits on the head joint: origin at the base of the skull, +x forwards, +y up,
//   +z his right. Chin at y = -0.06, eyes at 0.066, crown at 0.195, helmet top at 0.23.
//
// setExpression(name, seconds)  seconds = time to blend. Asking for the same one again is free.
// lookAt(position)              world position, or null to let the eyes wander by themselves.
// say(amount)                   0..1, call it per syllable or per frame; the mouth closes alone.
// setHelmet(on)                 also brings the helmet back if a scene has put it elsewhere.
//                               face.helmet.clone() makes one to stand next to him.
//
// surfaceGrid, makeTrack, distribute and Wardrobe are shared with hero-model.js.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng, TAU, clamp, lerp, smoothstep, damp } from '../core/math.js';
import { lathe, superEllipsoid, place, tileUV, mergeByMaterial } from '../render/geometry.js';

// ================================================================ modelling helpers
// count + 1 values between from and to, closer together where density(x) is high.
export function distribute(count, from, to, density) {
  const samples = 1200;
  const step = (to - from) / samples;
  const sums = new Float64Array(samples + 1);
  for (let i = 0; i < samples; i++) sums[i + 1] = sums[i] + density(from + (i + 0.5) * step);
  const total = sums[samples];
  const out = new Float64Array(count + 1);
  let k = 0;
  for (let j = 0; j <= count; j++) {
    const wanted = (total * j) / count;
    while (k < samples - 1 && sums[k + 1] < wanted) k++;
    const span = sums[k + 1] - sums[k] || 1;
    out[j] = from + (k + clamp((wanted - sums[k]) / span, 0, 1)) * step;
  }
  out[0] = from;
  out[count] = to;
  return out;
}

// Smooth curve through rows of numbers that never overshoots them.
// The result is called with t = 0 .. rows.length - 1 and fills `out`.
export function makeTrack(rows) {
  const last = rows.length - 1;
  const width = rows[0].length;
  const slopes = rows.map((row, i) => row.map((value, c) => {
    const before = i > 0 ? value - rows[i - 1][c] : null;
    const after = i < last ? rows[i + 1][c] - value : null;
    if (before === null) return after;
    if (after === null) return before;
    return before * after > 0 ? (2 * before * after) / (before + after) : 0;
  }));
  return (t, out) => {
    const i = clamp(Math.floor(t), 0, last - 1);
    const f = clamp(t - i, 0, 1);
    const f2 = f * f;
    const f3 = f2 * f;
    const h00 = 2 * f3 - 3 * f2 + 1;
    const h10 = f3 - 2 * f2 + f;
    const h01 = 3 * f2 - 2 * f3;
    const h11 = f3 - f2;
    for (let c = 0; c < width; c++) {
      out[c] = rows[i][c] * h00 + slopes[i][c] * h10 + rows[i + 1][c] * h01 + slopes[i + 1][c] * h11;
    }
    return out;
  };
}

// Vertices in the same place share a normal, whatever seam lies between them.
function weldMap(positions) {
  const count = positions.length / 3;
  const weld = new Uint32Array(count);
  const seen = new Map();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(positions[i * 3] * 2e5)}/${Math.round(positions[i * 3 + 1] * 2e5)}/${Math.round(positions[i * 3 + 2] * 2e5)}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, i);
      weld[i] = i;
    } else {
      weld[i] = first;
    }
  }
  return weld;
}

function computeNormals(positions, index, weld) {
  const sums = new Float32Array(positions.length);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const w = weld[index[i + k]] * 3;
      sums[w] += nx;
      sums[w + 1] += ny;
      sums[w + 2] += nz;
    }
  }
  const out = new Float32Array(positions.length);
  for (let i = 0; i < weld.length; i++) {
    const w = weld[i] * 3;
    const length = Math.hypot(sums[w], sums[w + 1], sums[w + 2]);
    if (length > 0) {
      out[i * 3] = sums[w] / length;
      out[i * 3 + 1] = sums[w + 1] / length;
      out[i * 3 + 2] = sums[w + 2] / length;
    } else {
      out[i * 3 + 1] = 1;
    }
  }
  return out;
}

// point(u, v, out, i, j) fills a Vector3. Faces look outwards when u runs round the part from
// +x towards +z and v runs upwards; flip turns them over.
// us and vs replace the even spacing, uv(u, v, i, j) the default texture coordinates.
export function surfaceGrid(cols, rows, point, { flip = false, uv = null, us = null, vs = null } = {}) {
  const stride = cols + 1;
  const positions = new Float32Array(stride * (rows + 1) * 3);
  const uvs = new Float32Array(stride * (rows + 1) * 2);
  const index = [];
  const p = new THREE.Vector3();
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    const v = vs ? vs[j] : j / rows;
    for (let i = 0; i <= cols; i++, k++) {
      const u = us ? us[i] : i / cols;
      point(u, v, p, i, j);
      positions[k * 3] = p.x;
      positions[k * 3 + 1] = p.y;
      positions[k * 3 + 2] = p.z;
      const t = uv ? uv(u, v, i, j) : null;
      uvs[k * 2] = t ? t[0] : 1 - u;
      uvs[k * 2 + 1] = t ? t[1] : v;
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      if (flip) index.push(a, b, c, b, d, c);
      else index.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(computeNormals(positions, index, weldMap(positions)), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

// Private copies of shared materials, so that only Len lights up when Len is hit.
export class Wardrobe {
  constructor(mats) {
    this.mats = mats;
    this._own = new Map();
    this._glowColor = new THREE.Color();
    this._glow = 0;
  }

  // key separates variants of the same material, tweak(material) runs once.
  get(name, key = name, tweak = null) {
    const cached = this._own.get(key);
    if (cached) return cached.material;
    return this._keep(key, this.mats.instance(name), tweak);
  }

  decal(texture, options) {
    const key = `decal/${texture.uuid}`;
    const cached = this._own.get(key);
    if (cached) return cached.material;
    return this._keep(key, this.mats.instance(this.mats.decal(texture, options)), null);
  }

  _keep(key, material, tweak) {
    if (tweak) tweak(material);
    const uniforms = material.userData.uniforms || null;
    this._own.set(key, { material, uniforms, rim: uniforms && uniforms.uRim ? uniforms.uRim.value : 0 });
    return material;
  }

  setFlash(amount) {
    const value = clamp(amount, 0, 1);
    for (const { uniforms } of this._own.values()) {
      if (uniforms && uniforms.uFlash) uniforms.uFlash.value = value;
    }
  }

  setGlow(amount, color = '#ff9a3c') {
    if (amount <= 0 && this._glow <= 0) return;
    this._glow = Math.max(0, amount);
    this._glowColor.set(color).multiplyScalar(this._glow * 0.3);
    for (const { material, uniforms, rim } of this._own.values()) {
      if (material.emissive && !material.emissiveMap) material.emissive.copy(this._glowColor);
      if (uniforms && uniforms.uRim) uniforms.uRim.value = rim * (1 + this._glow * 1.6);
    }
  }

  dispose() {
    for (const { material } of this._own.values()) material.dispose();
    this._own.clear();
  }
}

// ================================================================ measurements
const EYE = { x: 0.0715, y: 0.066, z: 0.0325, r: 0.0165, lid: 0.0178 };
const MOUTH_Y = -0.012;
const JAW_ANGLE = 0.3;
const JAW_PIVOT = { x: 0, y: 0.02 };
const SKIN_TILE = 0.12;           // metres of skin per texture tile

const HEAD_COLS = 148;
const HEAD_ROWS = 136;

// y at the front, how much higher the ring is at the back, front x, back x, half width,
// x of the widest point, fullness of the front (1 = ellipse, smaller = squarer)
const HEAD_RINGS = [
  [-0.135, 0, 0.042, -0.078, 0.062, -0.015, 1],
  [-0.105, 0.012, 0.044, -0.074, 0.060, -0.014, 1],
  [-0.078, 0.030, 0.062, -0.074, 0.064, -0.012, 0.95],
  [-0.066, 0.036, 0.084, -0.076, 0.069, -0.010, 0.9],
  [-0.054, 0.034, 0.0965, -0.080, 0.074, -0.008, 0.85],
  [-0.036, 0.024, 0.098, -0.086, 0.078, -0.006, 0.85],
  [-0.014, 0.012, 0.098, -0.093, 0.080, -0.004, 0.85],
  [0.012, 0.004, 0.099, -0.100, 0.082, -0.002, 0.85],
  [0.040, 0, 0.0985, -0.106, 0.084, 0, 0.85],
  [0.066, 0, 0.097, -0.110, 0.084, 0, 0.85],
  [0.092, 0, 0.101, -0.112, 0.083, -0.002, 0.85],
  [0.120, 0, 0.099, -0.112, 0.083, -0.004, 0.9],
  [0.148, 0, 0.088, -0.106, 0.078, -0.008, 0.95],
  [0.172, 0, 0.066, -0.088, 0.064, -0.012, 1],
  [0.188, 0, 0.034, -0.056, 0.040, -0.014, 1],
  [0.195, 0, -0.014, -0.014, 0, -0.014, 1],
];

const headTrack = makeTrack(HEAD_RINGS);
const headRow = new Array(7);

function headPoint(t, a, out) {
  const [y, tilt, front, back, w, c, e] = headTrack(t, headRow);
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  if (ca >= 0) {
    out.x = c + (front - c) * Math.pow(ca, e);
    out.z = w * Math.sign(sa) * Math.pow(Math.abs(sa), e);
  } else {
    out.x = c + (c - back) * ca;
    out.z = w * sa;
  }
  out.y = y + tilt * (1 - ca) * 0.5;
  return out;
}

// ================================================================ the sculpting
const bump = (v, centre, r) => {
  const d = (v - centre) / r;
  return Math.exp(-d * d);
};

const spot = (y, z, cy, cz, ry, rz) => {
  const a = (y - cy) / ry;
  const b = (z - cz) / rz;
  return Math.exp(-a * a - b * b);
};

// Twenty years of weather, shifts and worrying. Paths are [y, |z|].
const CREASES = [
  { path: [[0.026, 0.0185], [0.012, 0.027], [-0.006, 0.0335], [-0.022, 0.0355]], width: 0.0034, depth: 0.0034 },
  { path: [[0.058, 0.017], [0.047, 0.023], [0.0405, 0.034], [0.045, 0.047]], width: 0.0025, depth: 0.002 },
  { path: [[-0.021, 0.0305], [-0.037, 0.0325]], width: 0.003, depth: 0.0019 },
  { path: [[0.068, 0.0535], [0.075, 0.063]], width: 0.0017, depth: 0.001 },
  { path: [[0.063, 0.054], [0.062, 0.065]], width: 0.0017, depth: 0.001 },
  { path: [[0.058, 0.053], [0.050, 0.062]], width: 0.0017, depth: 0.001 },
  { path: [[0.082, 0.0065], [0.101, 0.0078]], width: 0.0023, depth: 0.002 },
  { path: [[0.1115, 0], [0.1140, 0.020], [0.1110, 0.043]], width: 0.0021, depth: 0.0015 },
  { path: [[0.1215, 0], [0.1240, 0.022], [0.1215, 0.045]], width: 0.0021, depth: 0.0015 },
  { path: [[0.1320, 0], [0.1335, 0.018], [0.1320, 0.036]], width: 0.002, depth: 0.0011 },
  { path: [[-0.0305, 0], [-0.0300, 0.012], [-0.0260, 0.021]], width: 0.0042, depth: 0.0026 },
];

function pathDistance(y, z, path) {
  let best = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const [ay, az] = path[i];
    const [by, bz] = path[i + 1];
    const dy = by - ay;
    const dz = bz - az;
    const t = clamp(((y - ay) * dy + (z - az) * dz) / (dy * dy + dz * dz), 0, 1);
    best = Math.min(best, Math.hypot(y - ay - dy * t, z - az - dz * t));
  }
  return best;
}

const browHeight = (az) => 0.0895 + 0.0038 * Math.sin(clamp((az - 0.008) / 0.045, 0, 1) * Math.PI);

function stain(color, r, g, b, k) {
  color.r *= 1 + (r - 1) * k;
  color.g *= 1 + (g - 1) * k;
  color.b *= 1 + (b - 1) * k;
}

// Moves a point of the plain head to where it is on Len and mixes its colour.
// Returns how much of it belongs to the lips or to the inside of the mouth.
function sculptHead(p, color) {
  const { x, y, z } = p;
  const az = Math.abs(z);
  const front = smoothstep(-0.005, 0.045, x);
  color.setRGB(1, 1, 1);
  stain(color, 0.94, 0.87, 0.85, smoothstep(-0.055, -0.085, y));
  if (front <= 0) return 0;

  const length = Math.hypot(x + 0.02, z) || 1;
  const nx = (x + 0.02) / length;
  const nz = z / length;
  let ahead = 0;                  // straight forwards
  let out = 0;                    // away from the middle of the head
  let up = 0;

  // Eye sockets under a heavy brow
  const socket = spot(y, az, EYE.y, EYE.z, 0.0135, 0.02);
  ahead -= 0.016 * socket;
  stain(color, 0.8, 0.62, 0.63, socket * 0.65);
  const browBand = bump(y, browHeight(az), 0.0085) * smoothstep(0, 0.014, az) * smoothstep(0.062, 0.044, az);
  ahead += 0.0065 * browBand + 0.003 * spot(y, z, 0.092, 0, 0.01, 0.012);
  const browHair = bump(y, browHeight(az), 0.0042) * smoothstep(0.006, 0.013, az) * smoothstep(0.056, 0.044, az);
  stain(color, 0.4, 0.31, 0.29, browHair * 0.62);

  // A broad nose that has met a door once
  const along = clamp((0.088 - y) / 0.064, 0, 1);
  const rise = (0.005 + 0.025 * Math.pow(along, 1.35)) * smoothstep(0.104, 0.084, y) * smoothstep(0.0115, 0.0225, y);
  const noseWidth = lerp(0.0085, 0.0145, Math.pow(along, 1.5));
  const noseShape = Math.exp(-Math.pow(Math.abs(z - 0.0012 * Math.sin(along * Math.PI)) / noseWidth, 2.3));
  ahead += (rise + 0.002 * bump(y, 0.06, 0.009)) * noseShape;
  up -= 0.0045 * spot(y, z, 0.022, 0, 0.008, 0.012);
  ahead += 0.0095 * spot(y, az, 0.0205, 0.0155, 0.0065, 0.0058);
  const nostril = spot(y, az, 0.0142, 0.0078, 0.0028, 0.0042);
  ahead -= 0.004 * nostril;
  stain(color, 1.02, 0.7, 0.66, spot(y, z, 0.026, 0, 0.014, 0.017) * 0.75);
  stain(color, 0.16, 0.07, 0.06, nostril * 0.95);

  // Cheekbones, cheeks, jowls
  out += 0.0035 * spot(y, az, 0.044, 0.056, 0.012, 0.016);
  out -= 0.0022 * spot(y, az, -0.002, 0.056, 0.014, 0.014);
  out += 0.0036 * spot(y, az, 0.018, 0.04, 0.016, 0.016);
  const jowl = spot(y, az, -0.036, 0.056, 0.015, 0.018);
  out += 0.0052 * jowl;
  up -= 0.005 * jowl;
  stain(color, 1.02, 0.79, 0.75, spot(y, az, 0.028, 0.046, 0.016, 0.018) * 0.55);

  // Bags that no weekend has ever reached
  ahead += 0.0036 * spot(y, az, 0.0495, 0.0335, 0.0048, 0.0135);
  stain(color, 0.7, 0.52, 0.64, spot(y, az, 0.0475, 0.0335, 0.0072, 0.0165) * 0.85);

  for (const crease of CREASES) {
    const d = pathDistance(y, az, crease.path);
    if (d > crease.width * 3) continue;
    const k = bump(d, 0, crease.width);
    out -= crease.depth * k;
    stain(color, 0.64, 0.47, 0.43, k * clamp(crease.depth / 0.004, 0.25, 0.6));
  }

  // Chin, and the one below it
  ahead += 0.006 * spot(y, z, -0.047, 0, 0.012, 0.018);
  ahead -= 0.0012 * spot(y, z, -0.046, 0, 0.008, 0.003);
  out += 0.003 * spot(y, az, -0.076, 0, 0.008, 0.04);

  // Mouth. The inside is a narrow fold between the lips that opens with them.
  ahead += 0.004 * spot(y, z, -0.01, 0, 0.02, 0.028);
  ahead -= 0.0012 * spot(y, z, 0.003, 0, 0.005, 0.0028);
  const yl = y - MOUTH_Y;
  const full = Math.sqrt(Math.max(0, 1 - (az / 0.0265) ** 2));
  ahead += full * (0.0036 * bump(yl, 0.0038, 0.0032) + 0.0048 * bump(yl, -0.0048, 0.004));
  const pocket = bump(yl, 0, 0.0011) * smoothstep(0.0275, 0.0225, az);
  ahead -= 0.015 * pocket;
  up -= yl * 0.55 * bump(yl, 0, 0.003) * full;
  up -= 0.0032 * Math.min(1, (az / 0.026) ** 2) * bump(yl, 0, 0.014) * smoothstep(0.05, 0.026, az);
  up += 0.0007 * clamp(z / 0.026, -1, 1) * bump(yl, 0, 0.012);
  const lip = full * smoothstep(-0.0098, -0.0078, yl) * smoothstep(0.0078, 0.006, yl);
  stain(color, 0.93, 0.6, 0.57, lip * 0.75);
  stain(color, 0.13, 0.035, 0.035, smoothstep(0.25, 0.75, pocket));

  // Something from the van he has not noticed
  stain(color, 0.5, 0.46, 0.49, spot(y, z, 0.006, 0.057, 0.008, 0.013) * 0.38);
  stain(color, 0.55, 0.5, 0.52, spot(y, z, 0.116, -0.034, 0.005, 0.014) * 0.3);

  p.x = x + (ahead + out * nx) * front;
  p.y = y + up * front;
  p.z = z + out * nz * front;
  return Math.max(lip, pocket);
}

// Where he would shave if there were time. Coordinates of the plain head.
function beardAt(x, y, az) {
  const top = 0.012 - 0.012 * smoothstep(0.015, 0.036, az) + 0.045 * smoothstep(0.045, 0.08, az);
  return smoothstep(top + 0.008, top - 0.006, y) * smoothstep(-0.108, -0.078, y) * smoothstep(-0.02, 0.018, x);
}

// Hairline: [angle from the front, y]. It has been higher every year.
const HAIRLINE = [
  [0, 0.147], [0.25, 0.15], [0.5, 0.16], [0.8, 0.14], [1, 0.108], [1.15, 0.07],
  [1.25, 0.028], [1.5, 0.022], [1.7, 0.045], [1.95, 0.02], [2.4, -0.02], [3.2, -0.035],
];

function hairCover(x, y, z) {
  const angle = Math.atan2(Math.abs(z), x + 0.01);
  let line = HAIRLINE[HAIRLINE.length - 1][1];
  for (let i = 0; i < HAIRLINE.length - 1; i++) {
    const [a0, y0] = HAIRLINE[i];
    const [a1, y1] = HAIRLINE[i + 1];
    if (angle <= a1) {
      line = lerp(y0, y1, smoothstep(a0, a1, angle));
      break;
    }
  }
  return smoothstep(line - 0.004, line + 0.012, y);
}

// ================================================================ expressions
// Each function gets b (point on the plain head, for the weights), p (the real point) and
// adds to d.
const MORPHS = {
  jaw(b, p, d) {
    const az = Math.abs(b.z);
    const width = lerp(0.0011, 0.022, smoothstep(0.019, 0.044, az));
    const w = smoothstep(width, -width, b.y - MOUTH_Y) * smoothstep(-0.125, -0.075, b.y) * smoothstep(-0.02, 0.05, b.x);
    const dx = p.x - JAW_PIVOT.x;
    const dy = p.y - JAW_PIVOT.y;
    const c = Math.cos(JAW_ANGLE);
    const s = Math.sin(JAW_ANGLE);
    d.x += (dx * c + dy * s - dx) * w;
    d.y += (dy * c - dx * s - dy) * w;
    d.z -= p.z * 0.12 * spot(b.y, az, MOUTH_Y, 0.025, 0.014, 0.014);
  },
  smile(b, p, d) {
    const az = Math.abs(b.z);
    const s = Math.sign(b.z);
    const corner = spot(b.y, az, MOUTH_Y, 0.027, 0.013, 0.013);
    const cheek = spot(b.y, az, 0.024, 0.043, 0.014, 0.016);
    d.x += 0.003 * cheek - 0.0035 * corner;
    d.y += 0.0064 * corner + 0.0035 * cheek;
    d.z += s * (0.0055 * corner + 0.0015 * cheek);
  },
  frown(b, p, d) {
    const az = Math.abs(b.z);
    const corner = spot(b.y, az, MOUTH_Y, 0.027, 0.012, 0.012);
    d.y += 0.0024 * spot(b.y, b.z, -0.036, 0, 0.011, 0.02) - 0.0046 * corner;
    d.z += Math.sign(b.z) * 0.001 * corner;
    d.x += 0.001 * spot(b.y, b.z, -0.02, 0, 0.006, 0.016);
  },
  wide(b, p, d) {
    const az = Math.abs(b.z);
    const yl = b.y - MOUTH_Y;
    const upper = smoothstep(-0.0009, 0.0009, yl);
    const k = Math.exp(-Math.pow(az / 0.021, 4)) * bump(yl, 0, 0.011);
    d.y += k * (0.0042 * upper - 0.0046 * (1 - upper));
    const corner = spot(b.y, az, MOUTH_Y, 0.027, 0.013, 0.013);
    d.z += Math.sign(b.z) * 0.006 * corner;
    d.x -= 0.002 * corner;
    d.x += 0.002 * spot(b.y, az, 0.02, 0.042, 0.012, 0.012);
    d.y += 0.002 * spot(b.y, az, 0.02, 0.016, 0.008, 0.008);
  },
  browUp(b, p, d) {
    const az = Math.abs(b.z);
    d.y += 0.0066 * spot(b.y, az, 0.094, 0.011, 0.014, 0.014);
    d.y -= 0.0018 * spot(b.y, az, 0.09, 0.046, 0.01, 0.012);
    d.y += 0.002 * spot(b.y, b.z, 0.118, 0, 0.01, 0.03);
  },
  browDown(b, p, d) {
    const az = Math.abs(b.z);
    const w = bump(b.y, 0.092, 0.0115) * smoothstep(0.062, 0.045, az);
    d.x += 0.0012 * w;
    d.y -= 0.0055 * w;
    d.z -= Math.sign(b.z) * 0.0022 * w * smoothstep(0.002, 0.02, az);
  },
  cheek(b, p, d) {
    const w = spot(b.y, Math.abs(b.z), 0.046, 0.037, 0.01, 0.018);
    d.x += 0.002 * w;
    d.y += 0.005 * w;
  },
  browRight(b, p, d) {
    const w = bump(b.y, 0.093, 0.012) * smoothstep(0.002, 0.02, b.z) * smoothstep(0.064, 0.05, b.z);
    d.y += 0.0066 * w;
  },
};
const MORPH_NAMES = Object.keys(MORPHS);

// open: 0 shut .. 1 wide; lower: angle of the lower lid in radians; the rest are morphs 0..1
const NEUTRAL = { open: 0.62, lower: -0.38, jaw: 0, smile: 0, frown: 0, wide: 0, browUp: 0, browDown: 0, cheek: 0, browRight: 0 };
const EXPRESSIONS = {
  tired: { open: 0.59, lower: -0.37, frown: 0.35, browUp: 0.35 },
  worried: { open: 0.75, lower: -0.42, frown: 0.5, browUp: 1, jaw: 0.04 },
  squint: { open: 0.42, lower: -0.22, frown: 0.2, browDown: 0.8, cheek: 0.7, wide: 0.12 },
  effort: { open: 0.38, lower: -0.2, browDown: 1, cheek: 0.8, wide: 0.9 },
  pain: { open: 0.05, lower: -0.15, browUp: 0.6, browDown: 0.5, cheek: 1, wide: 1, jaw: 0.22 },
  relief: { open: 0.3, lower: -0.34, browUp: 0.6, smile: 0.25, jaw: 0.2 },
  softSmile: { open: 0.56, lower: -0.28, browUp: 0.3, smile: 0.85, cheek: 0.45 },
  listening: { open: 0.69, lower: -0.38, browUp: 0.3, browRight: 1, frown: 0.15 },
};
const EXPRESSION_KEYS = Object.keys(NEUTRAL);

export const EXPRESSION_NAMES = Object.keys(EXPRESSIONS);

// base = positions on the plain head, or null if the part was modelled on the finished face.
function addMorphs(geometry, base, withNormals) {
  const positions = geometry.attributes.position.array;
  const weights = base || positions;
  const count = positions.length / 3;
  const index = geometry.index.array;
  const weld = withNormals ? weldMap(positions) : null;
  const normals = geometry.attributes.normal.array;
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();
  const d = new THREE.Vector3();
  const positionTargets = [];
  const normalTargets = [];
  for (const name of MORPH_NAMES) {
    const delta = new Float32Array(positions.length);
    const moved = withNormals ? new Float32Array(positions.length) : null;
    for (let i = 0; i < count; i++) {
      const k = i * 3;
      b.set(weights[k], weights[k + 1], weights[k + 2]);
      p.set(positions[k], positions[k + 1], positions[k + 2]);
      d.set(0, 0, 0);
      if (b.x > 0) {
        MORPHS[name](b, p, d);
        d.multiplyScalar(smoothstep(0, 0.04, b.x));
      }
      delta[k] = d.x;
      delta[k + 1] = d.y;
      delta[k + 2] = d.z;
      if (moved) {
        moved[k] = p.x + d.x;
        moved[k + 1] = p.y + d.y;
        moved[k + 2] = p.z + d.z;
      }
    }
    const target = new THREE.BufferAttribute(delta, 3);
    target.name = name;
    positionTargets.push(target);
    if (moved) {
      const bent = computeNormals(moved, index, weld);
      for (let i = 0; i < bent.length; i++) bent[i] -= normals[i];
      normalTargets.push(new THREE.BufferAttribute(bent, 3));
    }
  }
  geometry.morphAttributes.position = positionTargets;
  if (withNormals) geometry.morphAttributes.normal = normalTargets;
  geometry.morphTargetsRelative = true;
  return geometry;
}

// ================================================================ small parts
function paintVertices(geometry, pick) {
  const positions = geometry.attributes.position;
  const colors = new Float32Array(positions.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < positions.count; i++) {
    color.setRGB(1, 1, 1);
    pick(color, positions.getX(i), positions.getY(i), positions.getZ(i), i);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

// Single hairs: three-sided, bent once, pointed. list: { root, tip, bend, r, tone }
function strandGeometry(list) {
  const positions = [];
  const uvs = [];
  const colors = [];
  const index = [];
  const axis = new THREE.Vector3();
  const s1 = new THREE.Vector3();
  const s2 = new THREE.Vector3();
  const mid = new THREE.Vector3();
  for (const hair of list) {
    const start = positions.length / 3;
    axis.copy(hair.tip).sub(hair.root).normalize();
    s1.set(Math.abs(axis.x) > 0.8 ? 0 : 1, Math.abs(axis.x) > 0.8 ? 1 : 0, 0).cross(axis).normalize();
    s2.copy(axis).cross(s1);
    mid.copy(hair.root).add(hair.tip).multiplyScalar(0.5).add(hair.bend);
    for (const [centre, r, v] of [[hair.root, hair.r, 0], [mid, hair.r * 0.8, 0.5]]) {
      for (let k = 0; k < 3; k++) {
        const c = Math.cos((k / 3) * TAU) * r;
        const s = Math.sin((k / 3) * TAU) * r;
        positions.push(centre.x + s1.x * c + s2.x * s, centre.y + s1.y * c + s2.y * s, centre.z + s1.z * c + s2.z * s);
        uvs.push(k / 3, v);
        colors.push(hair.tone, hair.tone, hair.tone * 1.04);
      }
    }
    positions.push(hair.tip.x, hair.tip.y, hair.tip.z);
    uvs.push(0.5, 1);
    colors.push(hair.tone, hair.tone, hair.tone * 1.04);
    for (let k = 0; k < 3; k++) {
      const n = (k + 1) % 3;
      index.push(start + k, start + n, start + 3 + k, start + n, start + 3 + n, start + 3 + k);
      index.push(start + 3 + k, start + 3 + n, start + 6);
    }
  }
  const array = new Float32Array(positions);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(array, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(computeNormals(array, index, weldMap(array)), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  return geometry;
}

// An eyelid is a slice of a slightly larger ball. Its edge lies at angle 0 and it turns
// round the z axis; direction 1 = upper lid, -1 = lower lid.
function lidGeometry(direction) {
  const span = direction > 0 ? 1.95 : 1.7;
  const rows = [0, 0.012, 0.03, 0.055, 0.09, 0.14, 0.2, 0.26, 0.32, 0.38, 0.46, 0.56, 0.7, 0.9, 1.2, 1.55, span];
  const geometry = surfaceGrid(26, rows.length - 1, (u, v, p) => {
    const beta = lerp(-1.5, 1.5, u);
    const rolled = Math.sqrt(1 - (1 - clamp(v / 0.09, 0, 1)) ** 2);
    let r = lerp(EYE.r + 0.0002, EYE.lid, rolled);
    if (direction > 0) r += 0.0011 * bump(v, 0.58, 0.2) - 0.0008 * bump(v, 0.31, 0.06);
    else r += 0.0007 * bump(v, 0.3, 0.14);
    const angle = v * direction;
    p.set(r * Math.cos(beta) * Math.cos(angle), r * Math.cos(beta) * Math.sin(angle), r * Math.sin(beta));
  }, { vs: rows, flip: direction < 0, uv: (u, v) => [u * 0.4, v * 0.14] });
  return paintVertices(geometry, (color, x, y, z, i) => {
    const v = rows[Math.floor(i / 27)];
    stain(color, 0.86, 0.66, direction > 0 ? 0.66 : 0.72, 0.8);
    stain(color, 0.34, 0.2, 0.19, smoothstep(0.1, 0.02, v) * (direction > 0 ? 1 : 0.6));
    if (direction > 0) stain(color, 0.66, 0.48, 0.48, bump(v, 0.31, 0.06) * 0.8);
  });
}

function irisGeometry() {
  const r = EYE.r * 1.012;
  const reach = 0.43;
  const size = Math.sin(reach) * r * 2;
  return surfaceGrid(28, 6, (u, v, p) => {
    const turn = u * TAU;
    const open = v * reach;
    // The cornea stands out a little
    const lift = r + 0.0007 * (1 - v * v);
    p.set(Math.cos(open) * lift, Math.sin(open) * Math.sin(turn) * r, Math.sin(open) * Math.cos(turn) * r);
  }, {
    flip: true,
    uv: (u, v) => {
      const d = (Math.sin(v * reach) * r) / size;
      return [0.5 - Math.cos(u * TAU) * d, 0.5 + Math.sin(u * TAU) * d];
    },
  });
}

// Modelled for his right side, good side towards +z.
function earGeometry() {
  const outline = (a) => {
    const s = Math.sin(a);
    return [0.0185 * (1 + 0.16 * s) * (1 - 0.18 * smoothstep(-0.4, -1, s)), 0.032];
  };
  const geometry = surfaceGrid(40, 20, (u, v, p) => {
    const a = u * TAU;
    const [w, h] = outline(a);
    const k = v * 1.5;
    const reach = k <= 1 ? k : 1 - (k - 1) * 1.2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    let z;
    if (k <= 1) {
      const rim = smoothstep(0.9, -0.2, c) + smoothstep(0.2, 0.9, s);
      z = 0.0058 * bump(k, 0.88, 0.1) * clamp(rim, 0.25, 1);
      z += 0.0038 * bump(k, 0.56, 0.12) * smoothstep(0.5, -0.4, c);
      z -= 0.0062 * spot(s * k, c * k, -0.06, 0.14, 0.34, 0.34);
      z += 0.0042 * spot(s * k, c * k, -0.1, 0.68, 0.17, 0.15);
      z += 0.002 * spot(s * k, c * k, -0.85, 0.05, 0.22, 0.3);
    } else {
      z = 0.0035 - (k - 1) * 0.026;
    }
    p.set(c * w * reach, s * h * reach, z);
  }, { uv: (u, v) => [0.3 + Math.cos(u * TAU) * v * 0.16, 0.4 + Math.sin(u * TAU) * v * 0.3] });
  return paintVertices(geometry, (color, x, y, z) => {
    const k = Math.hypot(x / 0.0185, y / 0.032);
    stain(color, 1.02, 0.75, 0.71, smoothstep(0.55, 1, k) * 0.8);
    stain(color, 0.56, 0.38, 0.36, smoothstep(0, -0.005, z) * smoothstep(0.7, 0.2, k));
  });
}

// ================================================================ helmet
const SHELL = { x: -0.008, y: 0.072, rx: 0.131, ry: 0.144, rz: 0.113 };

function shellPoint(a, phi, grow, out) {
  const c = Math.cos(phi);
  const k = phi < 0 ? Math.pow(c, 0.35) : c;
  out.set(
    SHELL.x + (SHELL.rx + grow) * k * Math.cos(a),
    SHELL.y + (SHELL.ry + grow) * Math.sin(phi),
    (SHELL.rz + grow) * k * Math.sin(a),
  );
  return out;
}

// The edge runs over the brows, down in front of the ears and round the neck.
function shellEdge(a) {
  const turn = Math.abs(a);
  const brow = 0.25 - 0.05 * bump(turn, 0, 0.16);
  const side = lerp(-0.62, -0.78, smoothstep(1.3, 3, turn));
  return lerp(brow, side, smoothstep(0.82, 1.28, turn));
}

function helmetShell(cols, rows, grow, flip) {
  const us = distribute(cols, -Math.PI, Math.PI, (a) => 1 + 3.2 * bump(Math.abs(a), 1.05, 0.26));
  return surfaceGrid(cols, rows, (a, v, p) => {
    const phi = lerp(shellEdge(a), Math.PI / 2, v);
    shellPoint(a, phi, grow, p);
  }, { us, flip, uv: (a, v) => [-a / TAU * 3, lerp(shellEdge(a), Math.PI / 2, v) * 0.8] });
}

function helmetCrest() {
  const normal = new THREE.Vector3();
  return surfaceGrid(18, 60, (u, v, p) => {
    const turn = lerp(0.15, 2.8, v);
    const half = lerp(0.027, 0.014, smoothstep(0.3, 2.6, turn))
      * Math.sqrt(smoothstep(0.13, 0.62, turn) + 0.01) * Math.sqrt(smoothstep(2.82, 2.4, turn) + 0.01);
    const s = u * 2 - 1;
    const z = s * half;
    const k = Math.sqrt(1 - (z / SHELL.rz) ** 2);
    p.set(SHELL.x + SHELL.rx * Math.cos(turn) * k, SHELL.y + SHELL.ry * Math.sin(turn) * k, z);
    normal.set((Math.cos(turn) * k) / SHELL.rx, (Math.sin(turn) * k) / SHELL.ry, z / (SHELL.rz * SHELL.rz)).normalize();
    const ends = smoothstep(0.15, 0.34, turn) * smoothstep(2.8, 2.55, turn);
    const height = (0.0075 + 0.005 * bump(turn, 0.75, 0.5)) * ends;
    p.addScaledVector(normal, -0.0015 + (height + 0.0015) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(s), 3.2))));
  }, { uv: (u, v) => [u * 0.16, v * 1.1] });
}

function shellPatch(a0, a1, phi0, phi1, grow) {
  return surfaceGrid(10, 6, (u, v, p) => shellPoint(lerp(a0, a1, u), lerp(phi0, phi1, v), grow, p));
}

function buildHelmet(wardrobe, textures) {
  const blue = wardrobe.get('helmetBlue');
  const yellow = wardrobe.get('helmetYellow');
  const lining = wardrobe.get('leather', 'helmetLining');
  const steel = wardrobe.get('steel', 'helmetSteel');
  const parts = [];
  const add = (material, geometry) => parts.push({ geometry, material });

  add(blue, helmetShell(150, 34, 0, false));
  add(lining, helmetShell(90, 16, -0.0085, true));
  add(yellow, helmetCrest());

  // Rolled rim, and the padding that leaves a line on his forehead by nine o'clock
  const edge = distribute(130, -Math.PI, Math.PI, (a) => 1 + 3.2 * bump(Math.abs(a), 1.05, 0.26));
  const loop = (grow, raise) => {
    const points = [];
    for (let i = 0; i < 130; i++) points.push(shellPoint(edge[i], shellEdge(edge[i]) + raise, grow, new THREE.Vector3()));
    return new THREE.CatmullRomCurve3(points, true);
  };
  add(blue, tileUV(new THREE.TubeGeometry(loop(-0.0022, 0), 240, 0.0054, 10, true), 6, 0.1));
  add(lining, tileUV(new THREE.TubeGeometry(loop(-0.0115, 0.03), 200, 0.0068, 8, true), 8, 0.2));

  for (const side of [-1, 1]) {
    const at = { p: [-0.004, 0.038, side * 0.109], r: [side * Math.PI / 2, 0, 0] };
    add(blue, place(tileUV(lathe([
      [0.034, -0.014], [0.0385, -0.004], [0.0395, 0.004], [0.0375, 0.0105], [0.033, 0.0145], [0.0295, 0.0125], [0.028, 0.0085], [0, 0.0085],
    ], 40, { smooth: 40 }), 1, 0.3), at));
    add(yellow, place(tileUV(lathe([
      [0.0215, 0.006], [0.0225, 0.011], [0.021, 0.0155], [0.016, 0.018], [0.0085, 0.0185], [0.0075, 0.0165], [0, 0.0165],
    ], 32, { smooth: 40 }), 0.6, 0.2), { ...at }));
    add(steel, place(lathe([[0.006, 0.015], [0.006, 0.0185], [0.004, 0.02], [0, 0.0202]], 6), { ...at }));
    for (let i = 0; i < 3; i++) {
      const a = 0.5 + (i / 3) * TAU;
      add(steel, place(superEllipsoid(0.0024, 0.0024, 0.0016, 1, 1, 8), {
        p: [-0.004 + Math.cos(a) * 0.0345, 0.038 + Math.sin(a) * 0.0345, side * 0.1225],
      }));
    }
  }

  // Municipal radio, left side
  add(steel, place(lathe([[0.003, 0], [0.003, 0.016], [0.0015, 0.02], [0.0011, 0.066], [0.0024, 0.068], [0.0024, 0.073], [0, 0.074]], 10), {
    p: [-0.03, 0.062, -0.115], r: [-0.12, 0, 0.28],
  }));

  // The sticker is against regulations. Nobody at the depot has mentioned it.
  const sticker = textures.label('DAD', {
    w: 256, h: 128, bg: '#fff6df', fg: '#d11f2d', font: '900 "Comic Sans MS", "Chalkboard SE", cursive', border: '#2f62d9', wear: 0.35, radius: 0.2,
  });
  parts.push({ geometry: shellPatch(1.78, 2.16, 0.34, 0.5, 0.0007), material: wardrobe.decal(sticker), cast: false, receive: true });

  const group = new THREE.Group();
  group.name = 'helmet';
  group.add(mergeByMaterial(parts));
  return group;
}

// ================================================================ face
export class HeroFace {
  constructor(mats, textures, wardrobe = null) {
    this.mats = mats;
    this.textures = textures || mats.textures;
    this.wardrobe = wardrobe || new Wardrobe(mats);
    this.group = new THREE.Group();
    this.group.name = 'face';

    this._influences = new Array(MORPH_NAMES.length).fill(0);
    this._rng = new Rng(4014);
    this._clock = 0;

    this._skin = this.wardrobe.get('skin', 'facePaint', (m) => { m.vertexColors = true; });
    this._hair = this.wardrobe.get('hair', 'faceHair', (m) => { m.vertexColors = true; });

    this._buildHead();
    this._buildEyes();
    this._buildTeeth();
    this._buildEars();
    this.helmet = buildHelmet(this.wardrobe, this.textures);
    this.group.add(this.helmet);

    this.expression = 'tired';
    this._now = { ...NEUTRAL, ...EXPRESSIONS.tired };
    this._from = { ...this._now };
    this._to = { ...this._now };
    this._blend = 1;
    this._seconds = 0.25;

    this._speech = 0;
    this._mouth = 0;
    this._blinkAt = -1;
    this._blinkHold = 0.04;
    this._nextBlink = 1.4;
    this._watching = false;
    this._target = new THREE.Vector3();
    this._local = new THREE.Vector3();
    this._gaze = { yaw: 0, pitch: 0, wishYaw: 0, wishPitch: 0, wait: 0.8 };

    this.setHelmet(true);
    this.update(0, 0);
  }

  // ---------------------------------------------------------------- building
  _morphing(geometry, material, { cast = true, receive = true } = {}) {
    const part = new THREE.Mesh(geometry, material);
    part.morphTargetInfluences = this._influences;
    part.castShadow = cast;
    part.receiveShadow = receive;
    this.group.add(part);
    return part;
  }

  _buildHead() {
    const stride = HEAD_COLS + 1;
    const count = stride * (HEAD_ROWS + 1);
    const base = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const beard = new Float32Array(count * 4);
    const cover = new Float32Array(count);
    const last = HEAD_RINGS.length - 1;
    const color = new THREE.Color();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();

    const pace = (t) => {
      headPoint(Math.max(0, t - 0.01), 0, a);
      headPoint(Math.min(last, t + 0.01), 0, b);
      const y = (a.y + b.y) / 2;
      const detail = 1 + 1.6 * smoothstep(-0.07, -0.05, y) * smoothstep(0.112, 0.098, y) + 5 * bump(y, MOUTH_Y, 0.0035);
      return a.distanceTo(b) * detail + 1e-6;
    };
    const vs = distribute(HEAD_ROWS, 0, last, pace);
    const us = distribute(HEAD_COLS, -Math.PI, Math.PI, (angle) => 1 + 2.2 * bump(angle, 0, 0.75));

    // Texture runs at an even pace over the front profile
    const lengths = [0];
    for (let j = 1; j <= HEAD_ROWS; j++) {
      headPoint(vs[j - 1], 0, a);
      headPoint(vs[j], 0, b);
      lengths.push(lengths[j - 1] + a.distanceTo(b));
    }

    const head = surfaceGrid(HEAD_COLS, HEAD_ROWS, (angle, t, p, i, j) => {
      const k = j * stride + i;
      headPoint(t, angle, p);
      base[k * 3] = p.x;
      base[k * 3 + 1] = p.y;
      base[k * 3 + 2] = p.z;
      cover[k] = hairCover(p.x, p.y, p.z);
      const shave = beardAt(p.x, p.y, Math.abs(p.z));
      const patch = 0.88 + 0.12 * Math.sin(p.y * 260 + p.z * 190) * Math.sin(p.z * 330);
      const mouth = sculptHead(p, color);
      stain(color, 0.6, 0.52, 0.5, cover[k] * 0.8);
      colors[k * 3] = color.r;
      colors[k * 3 + 1] = color.g;
      colors[k * 3 + 2] = color.b;
      beard[k * 4] = color.r;
      beard[k * 4 + 1] = color.g;
      beard[k * 4 + 2] = color.b;
      beard[k * 4 + 3] = shave * patch * 0.92 * (1 - clamp(mouth * 1.15, 0, 1));
    }, { us, vs, uv: (angle, t, i, j) => [(-angle / TAU) * 5, lengths[j] / SKIN_TILE] });
    head.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    addMorphs(head, base, true);
    this.head = this._morphing(head, this._skin);
    this.head.name = 'head';

    // Stubble: the same surface again, transparent where he has no beard
    const stubble = new THREE.BufferGeometry();
    stubble.setAttribute('position', head.attributes.position);
    stubble.setAttribute('normal', head.attributes.normal);
    stubble.setAttribute('uv', head.attributes.uv);
    stubble.setAttribute('color', new THREE.BufferAttribute(beard, 4));
    const all = head.index.array;
    const shaven = [];
    for (let i = 0; i < all.length; i += 3) {
      if (Math.max(beard[all[i] * 4 + 3], beard[all[i + 1] * 4 + 3], beard[all[i + 2] * 4 + 3]) > 0.015) {
        shaven.push(all[i], all[i + 1], all[i + 2]);
      }
    }
    stubble.setIndex(shaven);
    stubble.morphAttributes.position = head.morphAttributes.position;
    stubble.morphAttributes.normal = head.morphAttributes.normal;
    stubble.morphTargetsRelative = true;
    const stubbleMaterial = this.wardrobe.get('skinStubble', 'faceStubble', (m) => {
      m.vertexColors = true;
      m.transparent = true;
      m.depthWrite = false;
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -1;
    });
    this._morphing(stubble, stubbleMaterial, { cast: false });

    this._buildHair(head, base, cover);
    this._buildBrows(head);
  }

  // Short, flat, and shaped like the inside of a helmet.
  _buildHair(head, base, cover) {
    const positions = head.attributes.position.array;
    const normals = head.attributes.normal.array;
    const count = cover.length;
    const moved = new Float32Array(positions.length);
    const colors = new Float32Array(positions.length);
    const uvs = new Float32Array(count * 2);
    const source = head.attributes.uv.array;
    for (let i = 0; i < count; i++) {
      const k = i * 3;
      const x = base[k];
      const y = base[k + 1];
      const z = base[k + 2];
      const angle = Math.atan2(Math.abs(z), x + 0.01);
      const clump = Math.sin(angle * 46 + y * 40) * 0.5 + Math.sin(angle * 83 + Math.sign(z) * 2 - y * 70) * 0.5;
      const body = lerp(0.0078, 0.0052, smoothstep(0.14, 0.18, y)) + clump * 0.0011 - 0.0026 * bump(y, 0.112, 0.008);
      const thick = -0.0022 + cover[i] * (body + 0.0022);
      moved[k] = positions[k] + normals[k] * thick;
      moved[k + 1] = positions[k + 1] + normals[k + 1] * thick;
      moved[k + 2] = positions[k + 2] + normals[k + 2] * thick;
      const silver = bump(angle, 1.22, 0.42) * smoothstep(0.135, 0.085, y);
      const tone = 0.92 + clump * 0.12 + silver * 1.25;
      colors[k] = tone;
      colors[k + 1] = tone;
      colors[k + 2] = tone * (1 + silver * 0.06);
      uvs[i * 2] = source[i * 2] * 0.8;
      uvs[i * 2 + 1] = source[i * 2 + 1] * 0.5;
    }
    const index = [];
    const all = head.index.array;
    for (let i = 0; i < all.length; i += 3) {
      if (Math.max(cover[all[i]], cover[all[i + 1]], cover[all[i + 2]]) > 0.03) index.push(all[i], all[i + 1], all[i + 2]);
    }
    const hair = new THREE.BufferGeometry();
    hair.setAttribute('position', new THREE.BufferAttribute(moved, 3));
    hair.setAttribute('normal', new THREE.BufferAttribute(computeNormals(moved, index, weldMap(moved)), 3));
    hair.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    hair.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    hair.setIndex(index);
    const shell = new THREE.Mesh(hair, this._hair);
    shell.castShadow = true;
    shell.receiveShadow = true;
    this.group.add(shell);

    // The few that stand up again once the helmet is off
    const rng = new Rng(77);
    const list = [];
    for (let guard = 0; guard < 6000 && list.length < 120; guard++) {
      const i = rng.int(0, count - 1);
      if (cover[i] < 0.9) continue;
      const k = i * 3;
      const tuft = base[k] < -0.045 && base[k + 1] > 0.125 && Math.abs(base[k + 2]) < 0.04;
      if (!tuft && rng.next() < 0.45) continue;
      const root = new THREE.Vector3(moved[k], moved[k + 1], moved[k + 2]);
      const normal = new THREE.Vector3(normals[k], normals[k + 1], normals[k + 2]);
      const lie = new THREE.Vector3(rng.range(-1, 0.2), rng.range(-0.5, 0.3), rng.range(-0.7, 0.7)).normalize();
      const length = tuft ? rng.range(0.02, 0.034) : rng.range(0.012, 0.024);
      const direction = lie.multiplyScalar(tuft ? 0.5 : 1).addScaledVector(normal, tuft ? 1 : 0.22).normalize();
      root.addScaledVector(normal, -0.001);
      list.push({
        root,
        tip: root.clone().addScaledVector(direction, length),
        bend: normal.clone().multiplyScalar(length * 0.16),
        r: rng.range(0.0005, 0.001),
        tone: rng.next() < 0.25 ? 2 : rng.range(0.8, 1.2),
      });
    }
    this._loose = new THREE.Mesh(strandGeometry(list), this._hair);
    this._loose.castShadow = false;
    this.group.add(this._loose);
  }

  _buildBrows(head) {
    const positions = head.attributes.position.array;
    const normals = head.attributes.normal.array;
    const near = [];
    for (let k = 0; k < positions.length; k += 3) {
      if (positions[k] > 0.04 && positions[k + 1] > 0.072 && positions[k + 1] < 0.112 && Math.abs(positions[k + 2]) < 0.066) near.push(k);
    }
    const surface = (y, z, out) => {
      let best = near[0];
      let nearest = Infinity;
      for (const k of near) {
        const d = (positions[k + 1] - y) ** 2 + (positions[k + 2] - z) ** 2;
        if (d < nearest) {
          nearest = d;
          best = k;
        }
      }
      const slope = (normals[best + 1] * (y - positions[best + 1]) + normals[best + 2] * (z - positions[best + 2])) / Math.max(0.3, normals[best]);
      return out.set(positions[best] - slope, y, z);
    };

    const rng = new Rng(1978);
    const list = [];
    for (const side of [-1, 1]) {
      for (let i = 0; i < 125; i++) {
        const s = rng.next();
        const az = lerp(0.0095, 0.05, s);
        const y = browHeight(az) + rng.range(-1, 1) * lerp(0.0042, 0.0018, s) - (side > 0 ? 0.0006 : 0);
        const root = surface(y, side * az, new THREE.Vector3());
        root.x -= 0.0006;
        const length = rng.range(0.006, 0.0105) * lerp(1, 0.8, s);
        const lift = lerp(0.9, -0.3, Math.pow(s, 0.7)) + rng.range(-0.3, 0.3);
        const tip = surface(clamp(y + lift * length * 0.7, 0.074, 0.11), side * (az + length * lerp(0.45, 0.9, s)), new THREE.Vector3());
        tip.x += rng.range(0.0012, 0.0034);
        list.push({
          root, tip,
          bend: new THREE.Vector3(0.0012, 0.0004, 0),
          r: rng.range(0.00045, 0.0008),
          tone: rng.next() < 0.16 ? 1.9 : rng.range(0.6, 1),
        });
      }
    }
    const brows = addMorphs(strandGeometry(list), null, false);
    this._morphing(brows, this._hair, { cast: false });
  }

  _buildEyes() {
    const white = this.wardrobe.get('eyeWhite', 'faceEye', (m) => { m.color.set('#eadcd2'); });
    const iris = this.wardrobe.get('iris', 'faceIris');
    const glint = this.mats.neon('#ffffff', 1.5);
    const ball = new THREE.SphereGeometry(EYE.r, 32, 24);
    const cap = irisGeometry();
    const dot = superEllipsoid(0.0006, 0.0012, 0.0012, 1, 1, 8);
    const upper = lidGeometry(1);
    const lower = lidGeometry(-1);

    this._eyes = [];
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(EYE.x, EYE.y, side * EYE.z);

      const pivot = new THREE.Group();
      const globe = new THREE.Mesh(ball, white);
      globe.receiveShadow = true;
      const colour = new THREE.Mesh(cap, iris);
      colour.renderOrder = 1;
      pivot.add(globe, colour);

      // Light of the job in his eyes. It stays put when the eye turns, as light does.
      const spark = new THREE.Mesh(dot, glint);
      const gy = 0.0026;
      const gz = 0.0034;
      spark.position.set(Math.sqrt((EYE.r * 1.045) ** 2 - gy * gy - gz * gz), gy, gz);

      // The outer corners hang a little
      const lids = new THREE.Group();
      lids.rotation.set(side * 0.13, -side * 0.12, 0);
      const top = new THREE.Mesh(upper, this._skin);
      const bottom = new THREE.Mesh(lower, this._skin);
      for (const lid of [top, bottom]) {
        lid.receiveShadow = true;
        lids.add(lid);
      }

      eye.add(pivot, spark, lids);
      this.group.add(eye);
      this._eyes.push({ side, pivot, top, bottom });
    }
  }

  _buildTeeth() {
    const enamel = this.wardrobe.get('eyeWhite', 'faceTeeth', (m) => {
      m.color.set('#d8c8a8');
      m.roughness = 0.3;
    });
    const row = (y0, y1) => surfaceGrid(72, 5, (u, v, p) => {
      const a = lerp(-0.95, 0.95, u);
      const tooth = Math.abs(Math.sin(u * Math.PI * 9));
      const r = 0.0262 + 0.0009 * Math.pow(tooth, 0.4) - 0.0012 * (2 * v - 1) ** 4;
      p.set(0.062 + Math.cos(a) * r, lerp(y0, y1, v), Math.sin(a) * r * 0.92);
    });
    this._teeth = new THREE.Group();
    const top = new THREE.Mesh(row(MOUTH_Y - 0.0012, MOUTH_Y + 0.0085), enamel);
    this._jaw = new THREE.Group();
    this._jaw.position.set(JAW_PIVOT.x, JAW_PIVOT.y, 0);
    const low = new THREE.Mesh(row(MOUTH_Y - 0.0095, MOUTH_Y - 0.0016), enamel);
    low.position.set(-JAW_PIVOT.x - 0.0012, -JAW_PIVOT.y, 0);
    this._jaw.add(low);
    top.receiveShadow = true;
    low.receiveShadow = true;
    this._teeth.add(top, this._jaw);
    this.group.add(this._teeth);
  }

  _buildEars() {
    const right = earGeometry();
    place(right, { r: [0, 0.28, -0.12] });
    const left = right.clone();
    // Mirror the points and turn the faces back
    for (const name of ['position', 'normal']) {
      const attribute = left.attributes[name];
      for (let i = 0; i < attribute.count; i++) attribute.setZ(i, -attribute.getZ(i));
    }
    const index = left.index.array;
    for (let i = 0; i < index.length; i += 3) {
      const swap = index[i + 1];
      index[i + 1] = index[i + 2];
      index[i + 2] = swap;
    }
    right.translate(-0.006, 0.042, 0.0865);
    left.translate(-0.006, 0.042, -0.0865);
    this._ears = new THREE.Mesh(mergeGeometries([right, left]), this._skin);
    this._ears.castShadow = true;
    this._ears.receiveShadow = true;
    this.group.add(this._ears);
  }

  // ---------------------------------------------------------------- asking something of him
  setHelmet(on) {
    const helmet = this.helmet;
    if (on) {
      if (helmet.parent !== this.group) this.group.add(helmet);
      helmet.position.set(0, 0, 0);
      helmet.quaternion.identity();
      helmet.scale.set(1, 1, 1);
      helmet.visible = true;
    } else if (helmet.parent === this.group) {
      helmet.visible = false;
    }
    this.wearsHelmet = !!on;
    this._ears.visible = !on;
    this._loose.visible = !on;
  }

  setExpression(name, seconds = 0.25) {
    const wanted = EXPRESSIONS[name];
    if (!wanted) {
      console.warn(`HeroFace: no expression called "${name}"`);
      return;
    }
    if (name === this.expression) return;
    this.expression = name;
    Object.assign(this._from, this._now);
    Object.assign(this._to, NEUTRAL, wanted);
    this._seconds = Math.max(0.001, seconds);
    this._blend = 0;
  }

  lookAt(worldPosition) {
    this._watching = !!worldPosition;
    if (worldPosition) this._target.copy(worldPosition);
  }

  say(amount) {
    this._speech = Math.max(this._speech, clamp(amount, 0, 1));
  }

  blink(hold = 0.04) {
    if (this._blinkAt >= 0) return;
    this._blinkAt = 0;
    this._blinkHold = hold;
  }

  setFlash(amount) {
    this.wardrobe.setFlash(amount);
  }

  setGlow(amount, color) {
    this.wardrobe.setGlow(amount, color);
  }

  // ---------------------------------------------------------------- life
  update(dt, time) {
    this._clock += dt;
    const now = this._now;

    if (this._blend < 1) {
      this._blend = Math.min(1, this._blend + dt / this._seconds);
      const k = this._blend * this._blend * (3 - 2 * this._blend);
      for (const key of EXPRESSION_KEYS) now[key] = lerp(this._from[key], this._to[key], k);
    }

    this._mouth = damp(this._mouth, this._speech, 26, dt);
    this._speech = damp(this._speech, 0, 8, dt);
    const jaw = clamp(now.jaw + this._mouth * 0.42, 0, 1);
    const wide = clamp(now.wide + this._mouth * 0.16, 0, 1);

    const shut = this._advanceBlink(dt);
    this._advanceGaze(dt);

    const idle = Math.sin(this._clock * 0.7) * 0.05;
    const weights = {
      jaw, wide,
      smile: now.smile, frown: now.frown,
      browUp: Math.max(0, now.browUp + idle + this._mouth * 0.12),
      browDown: Math.min(1, now.browDown + shut * 0.12),
      cheek: Math.min(1, now.cheek + shut * 0.15),
      browRight: now.browRight,
    };
    MORPH_NAMES.forEach((name, i) => { this._influences[i] = weights[name]; });

    this._jaw.rotation.z = -JAW_ANGLE * jaw;
    this._teeth.visible = jaw > 0.05 || wide > 0.1;

    // Lids follow the eye up and down
    const { yaw, pitch } = this._gaze;
    const low = now.lower + pitch * 0.25;
    const open = clamp(now.open * (1 - shut), 0, 1);
    const high = lerp(low - 0.02, 0.62 + pitch * 0.5, open);
    for (const eye of this._eyes) {
      eye.pivot.rotation.set(0, yaw - eye.side * 0.015, pitch);
      eye.top.rotation.z = high;
      eye.bottom.rotation.z = low;
    }
  }

  // 0 = open as far as the expression allows, 1 = shut
  _advanceBlink(dt) {
    if (this._blinkAt < 0) {
      this._nextBlink -= dt;
      if (this._nextBlink > 0) return 0;
      // Every now and then one of them is nearly a nap.
      const long = this._rng.next() < 0.14;
      this.blink(long ? 0.26 : 0.035);
      this._nextBlink = this._rng.next() < 0.16 ? 0.28 : this._rng.range(1.7, 4.4);
    }
    this._blinkAt += dt;
    const closing = 0.065;
    const opening = 0.14;
    const t = this._blinkAt;
    if (t < closing) return smoothstep(0, closing, t);
    if (t < closing + this._blinkHold) return 1;
    const k = (t - closing - this._blinkHold) / opening;
    if (k >= 1) {
      this._blinkAt = -1;
      return 0;
    }
    return 1 - smoothstep(0, 1, k);
  }

  _advanceGaze(dt) {
    const gaze = this._gaze;
    if (this._watching) {
      const local = this._local.copy(this._target);
      this.group.worldToLocal(local);
      const x = Math.max(0.03, local.x - EYE.x);
      const y = local.y - EYE.y;
      gaze.wishYaw = clamp(-Math.atan2(local.z, x), -0.46, 0.46);
      gaze.wishPitch = clamp(Math.atan2(y, Math.hypot(x, local.z)), -0.32, 0.28);
    } else {
      gaze.wait -= dt;
      if (gaze.wait <= 0) {
        const rng = this._rng;
        gaze.wait = rng.range(0.7, 2.6);
        const back = rng.next() < 0.5;
        gaze.wishYaw = back ? rng.range(-0.04, 0.04) : rng.range(-0.28, 0.28);
        gaze.wishPitch = back ? rng.range(-0.04, 0.02) : rng.range(-0.16, 0.08);
      }
    }
    gaze.yaw = damp(gaze.yaw, gaze.wishYaw, 30, dt);
    gaze.pitch = damp(gaze.pitch, gaze.wishPitch, 30, dt);
  }
}