// Modelling toolkit for smooth shaped parts.
//
// CONVENTIONS
//   Every builder returns an indexed BufferGeometry with position, normal and uv.
//   Angles round the y axis start at +x and turn towards +z (the camera).
//   UVs run 0..1 across a part: u round it (reads left to right from outside), v upwards.
//   For big things use tileUV(geometry, u, v) or projectUV(geometry, metresPerTile).
//   place() and sculpt() change the geometry they are given and return it; clone() first
//   to reuse a part.

import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, TAU } from '../core/math.js';

const EPS = 1e-5;

const toVector = (p) => (p.isVector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2] || 0));

const signedPower = (c, e) => (Math.abs(c) < 1e-9 ? 0 : Math.sign(c) * Math.pow(Math.abs(c), e));

// ================================================================ grid builder
function assemble(positions, uvs, indices, normals = null) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  if (normals) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  else geometry.computeVertexNormals();
  return geometry;
}

function averageNormals(attribute, list) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const i of list) {
    x += attribute.getX(i);
    y += attribute.getY(i);
    z += attribute.getZ(i);
  }
  const length = Math.hypot(x, y, z) || 1;
  for (const i of list) attribute.setXYZ(i, x / length, y / length, z / length);
}

// point(i, j, out) fills a Vector3. i runs round the part, j upwards.
// closed joins the last column to the first; poles are rows that collapse into a point.
function buildGrid(cols, rows, point, { closed = false, poleStart = false, poleEnd = false, flip = false, uv = null } = {}) {
  const stride = cols + 1;
  const count = stride * (rows + 1);
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const p = new THREE.Vector3();
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++, k++) {
      point(closed && i === cols ? 0 : i, j, p);
      positions[k * 3] = p.x;
      positions[k * 3 + 1] = p.y;
      positions[k * 3 + 2] = p.z;
      uvs[k * 2] = uv ? uv(i, j, 0) : 1 - i / cols;
      uvs[k * 2 + 1] = uv ? uv(i, j, 1) : j / rows;
    }
  }
  const indices = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i;
      const b = a + stride;
      if (flip) indices.push(a, a + 1, b, a + 1, b + 1, b);
      else indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = assemble(positions, uvs, indices);
  const normal = geometry.attributes.normal;
  if (closed) {
    for (let j = 0; j <= rows; j++) averageNormals(normal, [j * stride, j * stride + cols]);
  }
  const rowOf = (j) => Array.from({ length: stride }, (_, i) => j * stride + i);
  if (poleStart) averageNormals(normal, rowOf(0));
  if (poleEnd) averageNormals(normal, rowOf(rows));
  return geometry;
}

// Join several geometries into one, whatever their index situation.
export function merge(list) {
  let vertices = 0;
  let count = 0;
  for (const g of list) {
    vertices += g.attributes.position.count;
    count += g.index ? g.index.count : g.attributes.position.count;
  }
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const index = vertices > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  let v = 0;
  let o = 0;
  for (const g of list) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const { position, normal, uv } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      const q = v + i;
      positions[q * 3] = position.getX(i);
      positions[q * 3 + 1] = position.getY(i);
      positions[q * 3 + 2] = position.getZ(i);
      normals[q * 3] = normal.getX(i);
      normals[q * 3 + 1] = normal.getY(i);
      normals[q * 3 + 2] = normal.getZ(i);
      if (uv) {
        uvs[q * 2] = uv.getX(i);
        uvs[q * 2 + 1] = uv.getY(i);
      }
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) index[o++] = g.index.getX(i) + v;
    } else {
      for (let i = 0; i < position.count; i++) index[o++] = i + v;
    }
    v += position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}

// ================================================================ loft
const RING_KEYS = ['y', 'rx', 'rz', 'ox', 'oz', 'pow'];

// Monotone cubic between rings: swells smoothly and never overshoots a measurement.
function expandRings(rings, steps) {
  const n = rings.length;
  if (n < 2 || steps <= 1) return rings.slice();
  const tangents = rings.map(() => ({}));
  for (const key of RING_KEYS) {
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push(rings[i + 1][key] - rings[i][key]);
    tangents[0][key] = d[0];
    tangents[n - 1][key] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      tangents[i][key] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
    }
  }
  const out = [];
  for (let i = 0; i < n - 1; i++) {
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const row = {};
      for (const key of RING_KEYS) {
        row[key] = (2 * t3 - 3 * t2 + 1) * rings[i][key]
          + (t3 - 2 * t2 + t) * tangents[i][key]
          + (3 * t2 - 2 * t3) * rings[i + 1][key]
          + (t3 - t2) * tangents[i + 1][key];
      }
      row.rx = Math.max(0, row.rx);
      row.rz = Math.max(0, row.rz);
      out.push(row);
    }
  }
  out.push({ ...rings[n - 1] });
  return out;
}

function ringPoint(row, angle, out) {
  const e = 2 / row.pow;
  return out.set(
    row.ox + signedPower(Math.cos(angle), e) * row.rx,
    row.y,
    row.oz + signedPower(Math.sin(angle), e) * row.rz,
  );
}

function flatCap(row, segments, up) {
  const positions = [row.ox, row.y, row.oz];
  const normals = [0, up, 0];
  const uvs = [0.5, 0.5];
  const indices = [];
  const p = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * TAU;
    ringPoint(row, a, p);
    positions.push(p.x, p.y, p.z);
    normals.push(0, up, 0);
    uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 - Math.sin(a) * 0.5);
    if (i < segments) {
      if (up > 0) indices.push(0, i + 2, i + 1);
      else indices.push(0, i + 1, i + 2);
    }
  }
  return assemble(positions, uvs, indices, normals);
}

// Skin stretched over elliptical rings.
//   rings     [{ y, rx, rz, ox, oz, pow }], either end first. pow 2 = ellipse, 4 = boxy.
//   capTop, capBottom
//             true = softly rounded, number = height of the dome, 'flat', false = open
//   steps     rows added between two rings
export function loft(rings, segments = 24, { capTop = true, capBottom = true, steps = 4 } = {}) {
  let source = rings.map((r) => ({
    y: r.y || 0,
    rx: r.rx,
    rz: r.rz ?? r.rx,
    ox: r.ox || 0,
    oz: r.oz || 0,
    pow: r.pow || 2,
  }));
  if (source[source.length - 1].y < source[0].y) source = source.reverse();

  const rows = expandRings(source, steps);
  const bottom = { ...rows[0] };
  const top = { ...rows[rows.length - 1] };
  const closes = (row) => row.rx < EPS && row.rz < EPS;
  const extra = [];
  let poleStart = closes(bottom);
  let poleEnd = closes(top);

  const dome = (row, height, up) => {
    const out = [];
    const count = 5;
    for (let k = 1; k <= count; k++) {
      const a = (k / count) * Math.PI * 0.5;
      const scale = k === count ? 0 : Math.cos(a);
      out.push({ ...row, y: row.y + up * height * Math.sin(a), rx: row.rx * scale, rz: row.rz * scale });
    }
    return out;
  };
  const heightOf = (cap, row) => (typeof cap === 'number' ? cap : Math.min(row.rx, row.rz) * 0.3);

  if (!poleStart && capBottom === 'flat') extra.push(flatCap(bottom, segments, -1));
  else if (!poleStart && capBottom !== false) {
    rows.unshift(...dome(bottom, heightOf(capBottom, bottom), -1).reverse());
    poleStart = true;
  }
  if (!poleEnd && capTop === 'flat') extra.push(flatCap(top, segments, 1));
  else if (!poleEnd && capTop !== false) {
    rows.push(...dome(top, heightOf(capTop, top), 1));
    poleEnd = true;
  }

  // v follows the surface, so textures do not stretch over bulges.
  const along = [0];
  for (let j = 1; j < rows.length; j++) {
    const a = rows[j - 1];
    const b = rows[j];
    const dr = ((b.rx - a.rx) + (b.rz - a.rz)) * 0.5;
    along.push(along[j - 1] + Math.hypot(b.y - a.y, dr, b.ox - a.ox, b.oz - a.oz));
  }
  const total = along[along.length - 1] || 1;

  const body = buildGrid(segments, rows.length - 1,
    (i, j, out) => ringPoint(rows[j], (i / segments) * TAU, out),
    { closed: true, poleStart, poleEnd, uv: (i, j, axis) => (axis ? along[j] / total : 1 - i / segments) });
  return extra.length ? merge([body, ...extra]) : body;
}

// ================================================================ superellipsoid
// e1 shapes the side view, e2 the top view: 1 = round, 0.3 = cushion, 2 = diamond.
export function superEllipsoid(rx, ry, rz, e1 = 1, e2 = 1, segments = 24) {
  const rows = Math.max(6, Math.round(segments * 0.6));
  return buildGrid(segments, rows, (i, j, out) => {
    const lat = (j / rows - 0.5) * Math.PI;
    const lon = (i / segments) * TAU;
    const c = j === 0 || j === rows ? 0 : signedPower(Math.cos(lat), e1);
    out.set(
      rx * c * signedPower(Math.cos(lon), e2),
      ry * signedPower(Math.sin(lat), e1),
      rz * c * signedPower(Math.sin(lon), e2),
    );
  }, { closed: true, poleStart: true, poleEnd: true });
}

// ================================================================ armour plate
// Samples that crowd together at both ends, where the edge rolls over.
function edgeSamples(roll, inner) {
  const stops = [0, 0.08, 0.3, 0.65, 1, 1.6, 2.3, 3.2].map((k) => k * roll);
  const last = stops[stops.length - 1];
  const out = stops.slice();
  for (let i = 1; i < inner; i++) out.push(last + (i / inner) * (1 - 2 * last));
  for (let i = stops.length - 1; i >= 0; i--) out.push(1 - stops[i]);
  return out;
}

// A curved plate cut from an ellipsoid, with real thickness and rolled edges.
//   phi0..phi1      radians round y, 0 = +x, PI / 2 = +z
//   theta0..theta1  radians down from the top, 0 = pole, PI / 2 = equator
//   bulge           extra height in the middle, lip = raised bead along the edge
//   round           0 = square corners, 1 = oval outline
export function shellPlate({
  rx = 1, ry = 1, rz = 1, phi0 = 0, phi1 = Math.PI, theta0 = Math.PI * 0.25, theta1 = Math.PI * 0.75,
  thickness = 0.02, bulge = 0, lip = 0, round = 0.35, segments = 16,
} = {}) {
  const pa = Math.min(phi0, phi1);
  const pb = Math.max(phi0, phi1);
  const ta = Math.min(theta0, theta1);
  const tb = Math.max(theta0, theta1);
  const mean = (rx + rz) / 2;
  const lengthU = Math.max(1e-3, (pb - pa) * mean * Math.max(0.2, Math.sin((ta + tb) / 2)));
  const lengthV = Math.max(1e-3, (tb - ta) * (ry + mean) * 0.5);
  const roll = Math.max(thickness * 0.7, Math.min(lengthU, lengthV) * 0.025);
  const rollU = clamp(roll / lengthU, 0.004, 0.09);
  const rollV = clamp(roll / lengthV, 0.004, 0.09);
  const us = edgeSamples(rollU, segments);
  const vs = edgeSamples(rollV, Math.max(4, Math.round(segments * clamp(lengthV / lengthU, 0.6, 1.6))));

  const distance = (t, r) => Math.min(t, 1 - t) / r;
  const profile = (d) => (d >= 1 ? 1 : Math.sqrt(Math.max(0, 1 - (1 - d) * (1 - d))));
  const bead = (d) => Math.exp(-(((d - 1.6) / 0.7) ** 2));
  const normal = new THREE.Vector3();

  const surface = (outer) => (i, j, out) => {
    const u = us[i];
    const v = vs[j];
    const s = u * 2 - 1;
    const t = v * 2 - 1;
    const s2 = s * Math.sqrt(1 - (round * t * t) / 2);
    const t2 = t * Math.sqrt(1 - (round * s * s) / 2);
    const phi = pa + ((s2 + 1) / 2) * (pb - pa);
    const theta = tb - ((t2 + 1) / 2) * (tb - ta);
    const st = Math.sin(theta);
    out.set(rx * st * Math.cos(phi), ry * Math.cos(theta), rz * st * Math.sin(phi));
    normal.set(out.x / (rx * rx), out.y / (ry * ry), out.z / (rz * rz)).normalize();
    const du = distance(u, rollU);
    const dv = distance(v, rollV);
    const edge = profile(du) * profile(dv);
    const swell = bulge * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
    let offset = -thickness / 2 + swell;
    if (outer) offset += (thickness / 2) * edge + lip * Math.max(bead(du), bead(dv)) * edge;
    else offset -= (thickness / 2) * edge;
    out.addScaledVector(normal, offset);
  };

  const cols = us.length - 1;
  const rows = vs.length - 1;
  const uv = (i, j, axis) => (axis ? vs[j] : 1 - us[i]);
  const front = buildGrid(cols, rows, surface(true), { uv });
  const back = buildGrid(cols, rows, surface(false), { uv, flip: true });

  // Both faces meet in the rim; share their normals there so the edge reads as rolled.
  const a = front.attributes.normal;
  const b = back.attributes.normal;
  const stride = cols + 1;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      if (i !== 0 && i !== cols && j !== 0 && j !== rows) continue;
      const k = j * stride + i;
      normal.set(a.getX(k) + b.getX(k), a.getY(k) + b.getY(k), a.getZ(k) + b.getZ(k));
      if (normal.lengthSq() < 1e-8) continue;
      normal.normalize();
      a.setXYZ(k, normal.x, normal.y, normal.z);
      b.setXYZ(k, normal.x, normal.y, normal.z);
    }
  }
  return merge([front, back]);
}

// ================================================================ lathe
// points  [[radius, y], ...] or Vector2, from either end. Hollow shapes go up the outside
//         and down the inside.
// smooth  true = smooth everywhere, false = every edge hard, number = edges sharper than
//         this many degrees stay hard
export function lathe(points, segments = 32, { smooth = 35 } = {}) {
  let profile = points.map((p) => (Array.isArray(p) ? { r: Math.max(0, p[0]), y: p[1] } : { r: Math.max(0, p.x), y: p.y }));
  profile = profile.filter((p, i) => i === 0 || Math.hypot(p.r - profile[i - 1].r, p.y - profile[i - 1].y) > EPS);

  // Close the outline along the axis and look at its turning direction.
  const outline = [...profile, { r: 0, y: profile[profile.length - 1].y }, { r: 0, y: profile[0].y }];
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    area += a.r * b.y - b.r * a.y;
  }
  if (area < 0) profile.reverse();

  const along = [0];
  for (let i = 1; i < profile.length; i++) {
    along.push(along[i - 1] + Math.hypot(profile[i].r - profile[i - 1].r, profile[i].y - profile[i - 1].y));
  }
  const total = along[along.length - 1] || 1;
  const limit = smooth === true ? Infinity : smooth === false ? -1 : (smooth * Math.PI) / 180;

  const runs = [];
  let start = 0;
  for (let i = 1; i < profile.length - 1; i++) {
    const a = Math.atan2(profile[i].y - profile[i - 1].y, profile[i].r - profile[i - 1].r);
    const b = Math.atan2(profile[i + 1].y - profile[i].y, profile[i + 1].r - profile[i].r);
    let turn = Math.abs(b - a);
    if (turn > Math.PI) turn = TAU - turn;
    if (turn > limit) {
      runs.push([start, i]);
      start = i;
    }
  }
  runs.push([start, profile.length - 1]);

  const parts = runs.map(([from, to]) => buildGrid(segments, to - from, (i, j, out) => {
    const p = profile[from + j];
    const a = (i / segments) * TAU;
    out.set(Math.cos(a) * p.r, p.y, Math.sin(a) * p.r);
  }, {
    closed: true,
    poleStart: profile[from].r < EPS,
    poleEnd: profile[to].r < EPS,
    uv: (i, j, axis) => (axis ? along[from + j] / total : 1 - i / segments),
  }));
  return parts.length === 1 ? parts[0] : merge(parts);
}

// ================================================================ tubes
// Straight runs with rounded corners, for pipes. Feed the result to taperTube({ linear: true }).
export function roundedPath(points, radius = 0.5, steps = 7) {
  const p = points.map(toVector);
  if (p.length < 3) return p;
  const out = [p[0].clone()];
  for (let i = 1; i < p.length - 1; i++) {
    const before = p[i - 1].clone().sub(p[i]);
    const after = p[i + 1].clone().sub(p[i]);
    const cut = Math.min(radius, before.length() * 0.48, after.length() * 0.48);
    const a = p[i].clone().addScaledVector(before.normalize(), cut);
    const b = p[i].clone().addScaledVector(after.normalize(), cut);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const q = a.clone().multiplyScalar((1 - t) * (1 - t));
      q.addScaledVector(p[i], 2 * t * (1 - t));
      q.addScaledVector(b, t * t);
      out.push(q);
    }
  }
  out.push(p[p.length - 1].clone());
  return out;
}

// points  Vector3 or [x, y, z]; radii  number, one per point, or (t) => radius
// The length along the centre line is left in geometry.userData.length.
export function taperTube(points, radii = 0.1, radialSegments = 12, { steps = 6, linear = false, caps = true } = {}) {
  const path = points.map(toVector);
  const centres = [];
  const params = [];
  if (linear || path.length < 2) {
    path.forEach((p, i) => {
      centres.push(p);
      params.push(path.length > 1 ? i / (path.length - 1) : 0);
    });
  } else {
    const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
    const count = Math.max(2, (path.length - 1) * steps);
    for (let i = 0; i <= count; i++) {
      centres.push(curve.getPoint(i / count));
      params.push(i / count);
    }
  }
  const radiusAt = (t) => {
    if (typeof radii === 'function') return radii(t);
    if (!Array.isArray(radii)) return radii;
    const x = t * (radii.length - 1);
    const i = Math.min(radii.length - 2, Math.floor(x));
    if (i < 0) return radii[0];
    const f = x - i;
    const s = linear ? f : f * f * (3 - 2 * f);
    return radii[i] + (radii[i + 1] - radii[i]) * s;
  };

  const n = centres.length;
  const tangents = centres.map((_, i) => {
    const t = centres[Math.min(n - 1, i + 1)].clone().sub(centres[Math.max(0, i - 1)]);
    return t.lengthSq() > 1e-12 ? t.normalize() : new THREE.Vector3(0, 1, 0);
  });

  // Carry one frame along the path so the tube never twists.
  const side = new THREE.Vector3();
  const seed = Math.abs(tangents[0].x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  side.copy(seed).addScaledVector(tangents[0], -seed.dot(tangents[0])).normalize();
  const rows = [];
  let length = 0;
  for (let i = 0; i < n; i++) {
    const t = tangents[i];
    side.addScaledVector(t, -side.dot(t));
    if (side.lengthSq() < 1e-8) side.set(t.y, t.z, t.x).addScaledVector(t, -(t.x * t.y + t.y * t.z + t.z * t.x));
    side.normalize();
    if (i > 0) length += centres[i].distanceTo(centres[i - 1]);
    rows.push({
      c: centres[i], a: side.clone(), b: side.clone().cross(t), r: radiusAt(params[i]), at: length,
    });
  }

  if (caps) {
    const dome = (row, direction) => {
      const out = [];
      for (let k = 1; k <= 4; k++) {
        const a = (k / 4) * Math.PI * 0.5;
        out.push({
          ...row,
          c: row.c.clone().addScaledVector(direction, row.r * 0.85 * Math.sin(a)),
          r: k === 4 ? 0 : row.r * Math.cos(a),
        });
      }
      return out;
    };
    const first = dome(rows[0], tangents[0].clone().negate()).reverse();
    const last = dome(rows[rows.length - 1], tangents[n - 1]);
    rows.unshift(...first);
    rows.push(...last);
  }

  const total = length || 1;
  const geometry = buildGrid(radialSegments, rows.length - 1, (i, j, out) => {
    const row = rows[j];
    const angle = (i / radialSegments) * TAU;
    out.copy(row.c)
      .addScaledVector(row.a, Math.cos(angle) * row.r)
      .addScaledVector(row.b, Math.sin(angle) * row.r);
  }, {
    closed: true,
    poleStart: rows[0].r < EPS,
    poleEnd: rows[rows.length - 1].r < EPS,
    uv: (i, j, axis) => (axis ? rows[j].at / total : 1 - i / radialSegments),
  });
  geometry.userData.length = length;
  return geometry;
}

// Folded rubber sleeve from y = 0 to y = length. The ends tuck inwards under the next part.
export function bellows(length, r0, r1 = r0, folds = 6, depth = 0.02, segments = 24) {
  const perFold = 8;
  const rows = [];
  const count = folds * perFold;
  for (let j = 0; j <= count; j++) {
    const t = j / count;
    const wave = Math.cos(t * folds * TAU);
    // Full outside, pinched inside, like a real fold.
    const fold = Math.sign(wave) * Math.pow(Math.abs(wave), 0.75);
    rows.push({ r: r0 + (r1 - r0) * t - depth * (0.5 + fold * 0.5), y: t * length });
  }
  rows.unshift({ r: rows[0].r * 0.72, y: -length * 0.01 });
  rows.push({ r: rows[rows.length - 1].r * 0.72, y: length * 1.01 });
  return buildGrid(segments, rows.length - 1, (i, j, out) => {
    const a = (i / segments) * TAU;
    out.set(Math.cos(a) * rows[j].r, rows[j].y, Math.sin(a) * rows[j].r);
  }, { closed: true });
}

// ================================================================ boxes and panels
const BOX_FACES = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
];

// Box with rounded edges, centred on the origin. Each face has its own 0..1 UVs.
export function bevelBox(w, h, d, r = Math.min(w, h, d) * 0.12, segments = 3) {
  const half = [w / 2, h / 2, d / 2];
  const radius = clamp(r, 1e-4, Math.min(...half));
  const samples = (size) => {
    const core = size - radius;
    const out = [];
    for (let k = 0; k <= segments; k++) out.push(-core - radius * Math.tan((Math.PI / 4) * (1 - k / segments)));
    for (let k = segments; k >= 0; k--) {
      const x = core + radius * Math.tan((Math.PI / 4) * (1 - k / segments));
      if (x - out[out.length - 1] > 1e-7) out.push(x);
    }
    return out;
  };
  const extent = (axis) => Math.abs(axis[0]) * half[0] + Math.abs(axis[1]) * half[1] + Math.abs(axis[2]) * half[2];

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (const face of BOX_FACES) {
    const hu = extent(face.u);
    const hv = extent(face.v);
    const hn = extent(face.n);
    const us = samples(hu);
    const vs = samples(hv);
    const base = positions.length / 3;
    for (const b of vs) {
      for (const a of us) {
        const ca = clamp(a, -(hu - radius), hu - radius);
        const cb = clamp(b, -(hv - radius), hv - radius);
        const da = a - ca;
        const db = b - cb;
        const inv = 1 / Math.hypot(da, db, radius);
        for (let k = 0; k < 3; k++) {
          const direction = (face.u[k] * da + face.v[k] * db + face.n[k] * radius) * inv;
          normals.push(direction);
          positions.push(face.u[k] * ca + face.v[k] * cb + face.n[k] * (hn - radius) + direction * radius);
        }
        uvs.push(a / (2 * hu) + 0.5, b / (2 * hv) + 0.5);
      }
    }
    const stride = us.length;
    for (let j = 0; j < vs.length - 1; j++) {
      for (let i = 0; i < us.length - 1; i++) {
        const a = base + j * stride + i;
        indices.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
      }
    }
  }
  return assemble(positions, uvs, indices, normals);
}

// Flat outline given thickness and a bevel, centred on z = 0. The outline keeps its size.
// shapePoints: [[x, y], ...], a THREE.Shape, or { outline, holes: [[[x, y], ...]] }
export function extrudePanel(shapePoints, depth = 0.1, bevel = 0.01) {
  let shape = shapePoints;
  if (!shape.isShape) {
    const outline = Array.isArray(shapePoints) ? shapePoints : shapePoints.outline;
    const vectors = (list) => list.map((p) => (p.isVector2 ? p : new THREE.Vector2(p[0], p[1])));
    shape = new THREE.Shape(vectors(outline));
    if (!Array.isArray(shapePoints) && shapePoints.holes) {
      for (const hole of shapePoints.holes) shape.holes.push(new THREE.Path(vectors(hole)));
    }
  }
  const b = Math.min(bevel, depth * 0.49);
  const inner = depth - b * 2;
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: inner,
    steps: 1,
    curveSegments: 14,
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelOffset: -b,
    bevelSegments: 3,
  });
  raw.translate(0, 0, -inner / 2);
  const smooth = toCreasedNormals(raw, 0.62);
  smooth.clearGroups();
  smooth.computeBoundingBox();
  const box = smooth.boundingBox;
  const size = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, EPS);
  return projectUV(merge([smooth]), size, [-box.min.x / size, -box.min.y / size]);
}

// ================================================================ UV tools
export function tileUV(geometry, u = 1, v = u) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  uv.needsUpdate = true;
  return geometry;
}

// Box projection in metres: one texture tile covers `metres` in both directions.
// Triangles choose their own side, so vertices are split only where sides meet.
export function projectUV(geometry, metres = 4, offset = [0, 0]) {
  const { position, normal } = geometry.attributes;
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const lookup = new Map();
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const k = 1 / metres;

  for (let t = 0; t < count; t += 3) {
    const ids = [0, 1, 2].map((i) => (index ? index.getX(t + i) : t + i));
    a.fromBufferAttribute(position, ids[0]);
    b.fromBufferAttribute(position, ids[1]).sub(a);
    c.fromBufferAttribute(position, ids[2]).sub(a);
    b.cross(c);
    const ax = Math.abs(b.x);
    const ay = Math.abs(b.y);
    const az = Math.abs(b.z);
    let side;
    if (ay >= ax && ay >= az) side = b.y >= 0 ? 2 : 3;
    else if (ax > az) side = b.x >= 0 ? 0 : 1;
    else side = b.z >= 0 ? 4 : 5;
    for (const id of ids) {
      const key = id * 6 + side;
      let at = lookup.get(key);
      if (at === undefined) {
        at = positions.length / 3;
        lookup.set(key, at);
        const x = position.getX(id);
        const y = position.getY(id);
        const z = position.getZ(id);
        positions.push(x, y, z);
        normals.push(normal.getX(id), normal.getY(id), normal.getZ(id));
        const u = side === 0 ? -z : side === 1 ? z : side === 5 ? -x : x;
        const v = side === 2 ? -z : side === 3 ? z : y;
        uvs.push(u * k + offset[0], v * k + offset[1]);
      }
      indices.push(at);
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

// ================================================================ sculpting
// fn(position, normal) returns a distance along the normal, a Vector3 offset, or nothing.
// Vertices that share a place move together, and hard edges stay hard.
export function sculpt(geometry, fn) {
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const position = geometry.attributes.position;
  const oldNormal = geometry.attributes.normal;
  const places = new Map();
  const n = new THREE.Vector3();

  for (let i = 0; i < position.count; i++) {
    const key = `${Math.round(position.getX(i) * 20000)}|${Math.round(position.getY(i) * 20000)}|${Math.round(position.getZ(i) * 20000)}`;
    let place = places.get(key);
    if (!place) {
      place = { members: [], sum: new THREE.Vector3(), groups: [] };
      places.set(key, place);
    }
    n.fromBufferAttribute(oldNormal, i);
    place.members.push(i);
    place.sum.add(n);
    let group = place.groups.find((g) => g.normal.dot(n) > 0.8);
    if (!group) {
      group = { normal: n.clone(), members: [] };
      place.groups.push(group);
    }
    group.members.push(i);
  }

  const p = new THREE.Vector3();
  const moved = new THREE.Vector3();
  for (const place of places.values()) {
    p.fromBufferAttribute(position, place.members[0]);
    if (place.sum.lengthSq() < 1e-10) place.sum.copy(place.groups[0].normal);
    place.sum.normalize();
    moved.copy(p);
    n.copy(place.sum);
    const offset = fn(p, n);
    if (typeof offset === 'number') moved.addScaledVector(place.sum, offset);
    else if (offset && offset.isVector3) moved.add(offset);
    for (const i of place.members) position.setXYZ(i, moved.x, moved.y, moved.z);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  const normal = geometry.attributes.normal;
  for (const place of places.values()) {
    for (const group of place.groups) {
      if (group.members.length > 1) averageNormals(normal, group.members);
    }
  }
  normal.needsUpdate = true;
  geometry.boundingBox = null;
  geometry.boundingSphere = null;
  return geometry;
}

// ================================================================ assembly
function flipWinding(geometry) {
  const index = geometry.index;
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b);
    }
    index.needsUpdate = true;
    return;
  }
  const count = geometry.attributes.position.count;
  const order = [];
  for (let i = 0; i < count; i += 3) order.push(i, i + 2, i + 1);
  geometry.setIndex(order);
}

// Move, turn and scale in place. p and r are [x, y, z], r in radians (XYZ order),
// s is a number or [x, y, z]. Negative scales mirror correctly.
export function place(geometry, { p = [0, 0, 0], r = [0, 0, 0], s = 1 } = {}) {
  const position = p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]);
  const rotation = r.isEuler ? r : new THREE.Euler(r[0], r[1], r[2]);
  const scale = typeof s === 'number'
    ? new THREE.Vector3(s, s, s)
    : s.isVector3 ? s : new THREE.Vector3(s[0], s[1], s[2]);
  const matrix = new THREE.Matrix4().compose(position, new THREE.Quaternion().setFromEuler(rotation), scale);
  geometry.applyMatrix4(matrix);
  if (matrix.determinant() < 0) flipWinding(geometry);
  return geometry;
}

// Mirrored copy, for the other arm. axis: 'x', 'y' or 'z'.
export function mirror(geometry, axis = 'z') {
  return place(geometry.clone(), { s: [axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1, axis === 'z' ? -1 : 1] });
}

export function mesh(geometry, material, { cast = true, receive = true } = {}) {
  const out = new THREE.Mesh(geometry, material);
  out.castShadow = cast;
  out.receiveShadow = receive;
  return out;
}

// One mesh per material, in a Group.
// list: [{ geometry, material, cast, receive }]; transparent and glowing parts cast nothing.
export function mergeByMaterial(list) {
  const buckets = new Map();
  for (const item of list) {
    if (!item || !item.geometry) continue;
    let bucket = buckets.get(item.material);
    if (!bucket) {
      bucket = { parts: [], cast: false, receive: false };
      buckets.set(item.material, bucket);
    }
    const solid = !item.material.transparent && !item.material.isMeshBasicMaterial;
    bucket.parts.push(item.geometry);
    bucket.cast = bucket.cast || (item.cast ?? solid);
    bucket.receive = bucket.receive || (item.receive ?? solid);
  }
  const group = new THREE.Group();
  for (const [material, bucket] of buckets) {
    const geometry = merge(bucket.parts);
    geometry.computeBoundingSphere();
    group.add(mesh(geometry, material, { cast: bucket.cast, receive: bucket.receive }));
  }
  return group;
}