// HOME BY SIX — geometry kit, so that nothing is a plain box or ball.
//
// Conventions:
//   * Round primitives made here (lathe, ellipsoid, sphereCap, cylinder, domeShell, ribbedCylinder,
//     taperedLimb) put the UV seam at the back: u = 0.5 faces +Z, u = 0.75 is +X, u = 0.25 is -X.
//   * lathe profiles are [[radius, y], ...]; either direction works (faces always point outwards).
//   * taperedLimb hangs from its joint: origin at the proximal end, the limb runs to y = -len.
//   * domeShell sits on y = 0. ribbedCylinder, capsule and roundedBox are centred.
//   * armorPlate faces +Z; its edges sweep back by curveX / curveY metres.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

function setVec(out, v) {
  if (v === undefined || v === null) return out;
  if (typeof v === 'number') return out.setScalar(v);
  if (Array.isArray(v)) return out.set(v[0] || 0, v[1] || 0, v[2] || 0);
  return out.copy(v);
}

function toV3(p) {
  return Array.isArray(p) ? new THREE.Vector3(p[0] || 0, p[1] || 0, p[2] || 0) : p.clone();
}

const cl = (v, a, b) => (v < a ? a : v > b ? b : v);

// ------------------------------------------------------------------ boxes and plates
export function roundedBox(w, h, d, r, seg = 3) {
  const rr = Math.max(0, Math.min(r, w * 0.5, h * 0.5, d * 0.5));
  if (rr < 1e-5) return new THREE.BoxGeometry(w, h, d);
  const n = Math.max(1, seg | 0) * 2 + 1;
  const g = new THREE.BoxGeometry(1, 1, 1, n, n, n);
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  const half = 0.5 / n;
  const bx = w / 2 - rr, by = h / 2 - rr, bz = d / 2 - rr;
  const perFace = (n + 1) * (n + 1);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const sx = Math.sign(x), sy = Math.sign(y), sz = Math.sign(z);
    let nx = x - sx * half, ny = y - sy * half, nz = z - sz * half;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const px = bx * sx + nx * rr, py = by * sy + ny * rr, pz = bz * sz + nz * rr;
    pos.setXYZ(i, px, py, pz);
    nor.setXYZ(i, nx, ny, nz);
    let u, v;
    switch (Math.floor(i / perFace)) {
      case 0: u = 0.5 - pz / d; v = 0.5 + py / h; break;
      case 1: u = 0.5 + pz / d; v = 0.5 + py / h; break;
      case 2: u = 0.5 + px / w; v = 0.5 - pz / d; break;
      case 3: u = 0.5 + px / w; v = 0.5 + pz / d; break;
      case 4: u = 0.5 + px / w; v = 0.5 + py / h; break;
      default: u = 0.5 - px / w; v = 0.5 + py / h;
    }
    uv.setXY(i, u, v);
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export function armorPlate(w, h, thick, curveX = 0, curveY = 0, bevel = 0.01) {
  const g = new THREE.BoxGeometry(w, h, thick, 10, 8, 2);
  const pos = g.attributes.position, nor = g.attributes.normal;
  const b = Math.max(0.0005, Math.min(bevel, thick * 0.49, w * 0.2, h * 0.2));
  const bx = w / 2 - b, by = h / 2 - b, bz = thick / 2 - b;
  const ka = (curveX * 4) / (w * w), kb = (curveY * 4) / (h * h);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const qx = cl(x, -bx, bx), qy = cl(y, -by, by), qz = cl(z, -bz, bz);
    const ox = x - qx, oy = y - qy, oz = z - qz;
    const l = Math.hypot(ox, oy, oz);
    let nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
    if (l > 1e-7) {
      nx = ox / l;
      ny = oy / l;
      nz = oz / l;
      x = qx + nx * b;
      y = qy + ny * b;
      z = qz + nz * b;
    }
    z -= ka * x * x + kb * y * y;
    nx += 2 * ka * x * nz;
    ny += 2 * kb * y * nz;
    const nl = Math.hypot(nx, ny, nz) || 1;
    pos.setXYZ(i, x, y, z);
    nor.setXYZ(i, nx / nl, ny / nl, nz / nl);
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ------------------------------------------------------------------ round things
export function lathe(points, seg = 24) {
  let pts = points.map((p) => (Array.isArray(p) ? [Math.max(0, p[0]), p[1]] : [Math.max(0, p.x), p.y]));
  // orientation: close the profile against the axis; counter-clockwise means outward faces
  const poly = pts.concat([[0, pts[pts.length - 1][1]], [0, pts[0][1]]]);
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  if (area < 0) pts = pts.reverse();
  const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), seg, Math.PI, Math.PI * 2);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export function capsule(r, len, seg = 12) {
  return new THREE.CapsuleGeometry(r, len, Math.max(3, seg >> 1), Math.max(6, seg));
}

export function ellipsoid(rx, ry = rx, rz = rx, seg = 20) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, Math.round(seg * 0.7)));
  g.rotateY(-Math.PI / 2);
  g.scale(rx, ry, rz);
  return g;
}

// A cap of a sphere around +Y, `angle` radians down from the pole.
export function sphereCap(r, angle = Math.PI / 2, seg = 18) {
  const g = new THREE.SphereGeometry(r, seg, Math.max(3, seg >> 1), 0, Math.PI * 2, 0, angle);
  g.rotateY(-Math.PI / 2);
  return g;
}

export function cylinder(rTop, rBottom, h, seg = 16, open = false) {
  return new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, open, Math.PI, Math.PI * 2);
}

// A torus arc in the XY plane, starting on +X.
export function torusArc(R, r, arc = Math.PI * 2, seg = 24, radial = 10) {
  return new THREE.TorusGeometry(R, r, radial, seg, arc);
}

// A limb with rounded ends. r0 at the joint (y = 0), r1 at the far end (y = -len);
// bulge swells the upper third by that fraction (a calf, a forearm).
export function taperedLimb(r0, r1, len, bulge = 0, seg = 14) {
  const pts = [];
  const cap = 5, body = 10;
  for (let i = 0; i <= cap; i++) {
    const a = -Math.PI / 2 + (i / cap) * (Math.PI / 2);
    pts.push([r1 * Math.cos(a), -len + r1 * Math.sin(a)]);
  }
  for (let i = 1; i < body; i++) {
    const t = i / body;
    const s = 1 - t;
    const r = (r1 + (r0 - r1) * t) * (1 + bulge * Math.sin(Math.PI * Math.pow(s, 0.75)));
    pts.push([r, -len + len * t]);
  }
  for (let i = 0; i <= cap; i++) {
    const a = (i / cap) * (Math.PI / 2);
    pts.push([r0 * Math.cos(a), r0 * Math.sin(a)]);
  }
  return lathe(pts, seg);
}

// The domes of the painting. heightScale 1 = hemisphere; rim = height of the base ring (0 = none).
export function domeShell(r, heightScale = 1, seg = 32, rim = 0) {
  const pts = [];
  if (rim > 0) {
    const rw = rim * 0.6;
    pts.push([r + rw, 0], [r + rw, rim * 0.7], [r + rw * 0.3, rim]);
  }
  const steps = Math.max(6, seg >> 1);
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push([r * Math.cos(a), rim + r * heightScale * Math.sin(a)]);
  }
  pts[pts.length - 1][0] = 0;
  return lathe(pts, seg);
}

// A closed cylinder with `ribs` rounded rings along its height.
export function ribbedCylinder(r, h, ribs = 4, ribDepth = 0.02, seg = 18) {
  const pts = [[0, -h / 2], [r * 0.92, -h / 2]];
  const steps = Math.max(1, ribs) * 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push([r + ribDepth * 0.5 * (1 - Math.cos(Math.PI * 2 * ribs * t)), -h / 2 + h * t]);
  }
  pts.push([r * 0.92, h / 2], [0, h / 2]);
  return lathe(pts, seg);
}

// ------------------------------------------------------------------ paths and outlines
function roundedPolyline(pts, radius) {
  const path = new THREE.CurvePath();
  let prev = pts[0].clone();
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const dIn = p.distanceTo(pts[i - 1]), dOut = p.distanceTo(pts[i + 1]);
    const r = Math.min(radius, dIn * 0.45, dOut * 0.45);
    const a = p.clone().lerp(pts[i - 1], r / dIn);
    const b = p.clone().lerp(pts[i + 1], r / dOut);
    if (prev.distanceTo(a) > 1e-5) path.add(new THREE.LineCurve3(prev, a));
    path.add(new THREE.QuadraticBezierCurve3(a, p.clone(), b));
    prev = b;
  }
  path.add(new THREE.LineCurve3(prev, pts[pts.length - 1].clone()));
  return path;
}

// A tube through points (Vector3 or [x, y, z]). seg = 0 chooses a sensible count.
// elbow > 0 keeps the runs straight and rounds the corners with that radius (pipework);
// elbow = 0 gives a smooth spline (hoses, cables, palm trunks).
export function tubePath(points, r, seg = 0, closed = false, elbow = 0) {
  const pts = [];
  for (let i = 0; i < points.length; i++) {
    const p = toV3(points[i]);
    if (!pts.length || pts[pts.length - 1].distanceTo(p) > 1e-5) pts.push(p);
  }
  if (pts.length < 2) pts.push(pts[0].clone().add(new THREE.Vector3(0, 0.01, 0)));
  let curve;
  if (elbow > 0 && pts.length > 2 && !closed) curve = roundedPolyline(pts, elbow);
  else if (pts.length === 2) curve = new THREE.LineCurve3(pts[0], pts[1]);
  else curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal');
  let n = seg;
  if (!(n > 0)) {
    if (pts.length === 2) n = 2;
    else n = cl(Math.ceil(curve.getLength() / Math.max(elbow > 0 ? elbow * 0.35 : r * 1.5, 0.1)), 8, 360);
  }
  const g = new THREE.TubeGeometry(curve, n, r, 10, closed);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// A flat outline [[x, y], ...] in the XY plane, extruded along Z and centred on z = 0.
export function extrudeShape(pts2D, depth, bevel = 0) {
  const shape = new THREE.Shape();
  for (let i = 0; i < pts2D.length; i++) {
    const p = pts2D[i];
    const x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y;
    if (i) shape.lineTo(x, y);
    else shape.moveTo(x, y);
  }
  shape.closePath();
  const bv = Math.max(0, Math.min(bevel, depth * 0.45));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.0001, depth - bv * 2),
    bevelEnabled: bv > 0,
    bevelThickness: bv,
    bevelSize: bv,
    bevelOffset: -bv,
    bevelSegments: 2,
    steps: 1,
    curveSegments: 8
  });
  g.translate(0, 0, -depth / 2 + bv);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ------------------------------------------------------------------ editing
// Multiplies (and offsets) the UVs: use it to set the density of tiling textures.
export function scaleUV(geo, su = 1, sv = su, ou = 0, ov = 0) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su + ou, uv.getY(i) * sv + ov);
  uv.needsUpdate = true;
  return geo;
}

// Box-projects UVs in object-space metres, so big blocks keep a real-world texel density.
export function worldUV(geo, metresPerTile = 2) {
  const pos = geo.attributes.position;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const nor = geo.attributes.normal;
  let uv = geo.attributes.uv;
  if (!uv) {
    uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    geo.setAttribute('uv', uv);
  }
  const k = 1 / metresPerTile;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (ax >= ay && ax >= az) uv.setXY(i, -z * k, y * k);
    else if (ay >= az) uv.setXY(i, x * k, -z * k);
    else uv.setXY(i, x * k, y * k);
  }
  uv.needsUpdate = true;
  return geo;
}

// Smooth normals that ignore UV seams and poles (vertices at the same place share a normal).
export function smoothNormals(geo, tol = 1e-4) {
  const pos = geo.attributes.position;
  const idx = geo.index;
  const count = pos.count;
  const acc = new Float32Array(count * 3);
  const remap = new Uint32Array(count);
  const map = new Map();
  const inv = 1 / tol;
  for (let i = 0; i < count; i++) {
    const key = Math.round(pos.getX(i) * inv) + '_' + Math.round(pos.getY(i) * inv) + '_' + Math.round(pos.getZ(i) * inv);
    let j = map.get(key);
    if (j === undefined) {
      j = i;
      map.set(key, i);
    }
    remap[i] = j;
  }
  const tris = (idx ? idx.count : count) / 3;
  for (let t = 0; t < tris; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    _a.fromBufferAttribute(pos, i0);
    _b.fromBufferAttribute(pos, i1);
    _c.fromBufferAttribute(pos, i2);
    _b.sub(_a);
    _c.sub(_a);
    _v.crossVectors(_b, _c);                               // area-weighted face normal
    for (const i of [i0, i1, i2]) {
      const j = remap[i] * 3;
      acc[j] += _v.x;
      acc[j + 1] += _v.y;
      acc[j + 2] += _v.z;
    }
  }
  let nor = geo.attributes.normal;
  if (!nor) {
    nor = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    geo.setAttribute('normal', nor);
  }
  for (let i = 0; i < count; i++) {
    const j = remap[i] * 3;
    const l = Math.hypot(acc[j], acc[j + 1], acc[j + 2]);
    if (l > 1e-12) nor.setXYZ(i, acc[j] / l, acc[j + 1] / l, acc[j + 2] / l);
    else nor.setXYZ(i, 0, 1, 0);
  }
  nor.needsUpdate = true;
  return geo;
}

// Sculpts a geometry: fn(v, index) edits each vertex position in place.
export function deform(geo, fn, smooth = true) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i);
    fn(_v, i);
    pos.setXYZ(i, _v.x, _v.y, _v.z);
  }
  pos.needsUpdate = true;
  if (smooth) smoothNormals(geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// A transformed copy: placed(geo, { pos: [x, y, z], rot: [x, y, z], scale: n | [x, y, z] }).
export function placed(geo, t = {}) {
  const g = geo.clone();
  setVec(_p.set(0, 0, 0), t.pos);
  _s.set(1, 1, 1);
  if (t.scale !== undefined) setVec(_s, t.scale);
  const r = t.rot;
  if (r && r.isEuler) _e.copy(r);
  else _e.set(r ? r[0] || 0 : 0, r ? r[1] || 0 : 0, r ? r[2] || 0 : 0);
  _q.setFromEuler(_e);
  g.applyMatrix4(_m.compose(_p, _q, _s));
  return g;
}

// Merges geometries into one draw call (position, normal and uv only).
export function mergeGeos(geos) {
  const list = [];
  for (let i = 0; i < geos.length; i++) {
    let g = geos[i];
    if (!g || !g.attributes || !g.attributes.position) continue;
    g = g.index ? g.toNonIndexed() : g.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    g.morphAttributes = {};
    list.push(g);
  }
  if (!list.length) return new THREE.BufferGeometry();
  if (list.length === 1) return list[0];
  const merged = mergeGeometries(list, false);
  if (!merged) return list[0];
  for (let i = 0; i < list.length; i++) list[i].dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

// ------------------------------------------------------------------ scene helpers
export function mesh(geo, mat, opts = {}) {
  const m = new THREE.Mesh(geo, mat);
  const { pos, rot, scale, cast = true, receive = true, name } = opts;
  if (pos) setVec(m.position, pos);
  if (rot) {
    if (rot.isEuler) m.rotation.copy(rot);
    else m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  }
  if (scale !== undefined) setVec(m.scale, scale);
  m.castShadow = cast;
  m.receiveShadow = receive;
  if (name) m.name = name;
  return m;
}

export function pivot(name, pos) {
  const g = new THREE.Group();
  if (name) g.name = name;
  if (pos) setVec(g.position, pos);
  return g;
}

export function setShadows(root, cast = true, receive = true) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return root;
}

// Frees the geometries under root (library materials and textures are shared and stay).
export function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
  });
  if (root.parent) root.parent.remove(root);
}