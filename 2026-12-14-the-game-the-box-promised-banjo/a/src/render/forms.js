import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  TAU, clamp, saturate, lerp, smooth, noise2, createRandom
} from '../core/math.js';

const V3 = THREE.Vector3;
const V2 = THREE.Vector2;
const EPS = 1e-8;
const AXIS_X = new V3(1, 0, 0);
const AXIS_Y = new V3(0, 1, 0);
const AXIS_Z = new V3(0, 0, 1);

function vector3(value, fallback = 0) {
  if (value?.isVector3) return value.clone();
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return new V3(value[0] ?? fallback, value[1] ?? fallback, value[2] ?? fallback);
  }
  if (typeof value === 'number') return new V3(value, value, value);
  return new V3(value?.x ?? fallback, value?.y ?? fallback, value?.z ?? fallback);
}

function setVector(out, value) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    out.set(value[0] ?? 0, value[1] ?? 0, value[2] ?? 0);
  } else if (typeof value === 'number') {
    out.setScalar(value);
  } else if (value) {
    out.set(value.x ?? 0, value.y ?? 0, value.z ?? 0);
  }
  return out;
}

function applyDeformation(fn, p, u, v, extra) {
  if (!fn) return p;
  const result = fn(p, u, v, extra);
  if (result && result !== p) setVector(p, result);
  return p;
}

function positiveSegments(n, minimum = 3) {
  return Math.max(minimum, Math.floor(n));
}

function signedPow(x, power) {
  return Math.sign(x) * Math.pow(Math.abs(x), power);
}

function addQuad(indices, a, b, c, d, flip = false) {
  if (flip) {
    indices.push(a, c, b, b, c, d);
  } else {
    indices.push(a, b, c, b, d, c);
  }
}

function finishGeometry(positions, uvs, indices, name = '') {
  const geometry = new THREE.BufferGeometry();
  geometry.name = name;

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (uvs) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (indices) geometry.setIndex(indices);

  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function averageNormals(geometry, a, b) {
  const normals = geometry.getAttribute('normal');
  let x = normals.getX(a) + normals.getX(b);
  let y = normals.getY(a) + normals.getY(b);
  let z = normals.getZ(a) + normals.getZ(b);
  const length = Math.hypot(x, y, z);
  if (length < EPS) return;

  x /= length;
  y /= length;
  z /= length;
  normals.setXYZ(a, x, y, z);
  normals.setXYZ(b, x, y, z);
}

function smoothRows(geometry, rows, columns, closedRows = false) {
  for (let i = 0; i < rows; i++) {
    const start = i * columns;
    averageNormals(geometry, start, start + columns - 1);
  }
  if (closedRows) {
    for (let i = 0; i < columns; i++) {
      averageNormals(geometry, i, (rows - 1) * columns + i);
    }
  }
  geometry.getAttribute('normal').needsUpdate = true;
  return geometry;
}

function averagePole(geometry, start, count, fallback) {
  const normal = geometry.getAttribute('normal');
  const sum = new V3();
  const temp = new V3();

  for (let i = 0; i < count; i++) {
    temp.fromBufferAttribute(normal, start + i);
    sum.add(temp);
  }
  if (sum.lengthSq() < EPS) sum.copy(fallback);
  sum.normalize();

  for (let i = 0; i < count; i++) {
    normal.setXYZ(start + i, sum.x, sum.y, sum.z);
  }
}

function sampleProperty(value, t, index, count, fallback = 1) {
  if (typeof value === 'function') return value(t, index, count);
  if (typeof value === 'number') return value;
  if (!value?.length) return fallback;

  const s = saturate(t) * (value.length - 1);
  const a = Math.floor(s);
  const b = Math.min(a + 1, value.length - 1);
  return lerp(value[a], value[b], s - a);
}

function sampleRadius(radii, t, index, count) {
  if (typeof radii === 'function') {
    return radii(t, index, count);
  }
  if (typeof radii === 'number') return radii;
  if (!radii?.length) return 0.01;

  const s = saturate(t) * (radii.length - 1);
  const i = Math.floor(s);
  const j = Math.min(i + 1, radii.length - 1);
  const f = s - i;
  const a = radii[i];
  const b = radii[j];

  if (typeof a === 'number') return lerp(a, b, f);

  return [
    lerp(a.x ?? a[0], b.x ?? b[0], f),
    lerp(a.y ?? a[1], b.y ?? b[1], f)
  ];
}

function cleanPoints(points, closed = false) {
  const result = [];
  for (const source of points) {
    const p = vector3(source);
    if (!result.length ||
      result[result.length - 1].distanceToSquared(p) > EPS * EPS) {
      result.push(p);
    }
  }

  if (closed && result.length > 2 &&
    result[0].distanceToSquared(result[result.length - 1]) < EPS * EPS) {
    result.pop();
  }

  if (result.length < (closed ? 3 : 2)) {
    throw new RangeError('A curve requires distinct control points.');
  }
  return result;
}

function samplePath(points, options = {}) {
  const closed = Boolean(options.closed);
  const controls = cleanPoints(points, closed);
  const segments = positiveSegments(
    options.segments ??
      (controls.length - (closed ? 0 : 1)) * (options.subdivisions ?? 4),
    closed ? 3 : 1
  );

  let samples;

  if (options.linear || controls.length === 2) {
    const lengths = [0];
    const path = closed ? [...controls, controls[0]] : controls;

    for (let i = 1; i < path.length; i++) {
      lengths.push(lengths[i - 1] + path[i].distanceTo(path[i - 1]));
    }

    const total = lengths[lengths.length - 1];
    samples = [];
    let k = 0;

    for (let i = 0; i <= segments; i++) {
      const distance = total * i / segments;
      while (k < path.length - 2 && lengths[k + 1] < distance) k++;
      const t = (distance - lengths[k]) /
        Math.max(EPS, lengths[k + 1] - lengths[k]);
      samples.push(path[k].clone().lerp(path[k + 1], t));
    }
  } else {
    const curve = new THREE.CatmullRomCurve3(
      controls,
      closed,
      options.curveType ?? 'centripetal',
      options.tension ?? 0.5
    );
    curve.arcLengthDivisions = Math.max(64, segments * 3);

    samples = options.spaced === false
      ? curve.getPoints(segments)
      : curve.getSpacedPoints(segments);
  }

  if (closed) samples[samples.length - 1].copy(samples[0]);
  return samples;
}

export function group(name = '', parent = null) {
  const object = new THREE.Group();
  object.name = name;
  if (parent) parent.add(object);
  return object;
}

export function attach(parent, object, position, rotation) {
  if (!object) throw new TypeError('attach requires an Object3D.');

  if (position != null) setVector(object.position, position);

  if (rotation != null) {
    if (rotation.isQuaternion) {
      object.quaternion.copy(rotation);
    } else if (rotation.isEuler) {
      object.rotation.copy(rotation);
    } else if (Array.isArray(rotation) || ArrayBuffer.isView(rotation)) {
      object.rotation.set(
        rotation[0] ?? 0, rotation[1] ?? 0, rotation[2] ?? 0,
        rotation[3] ?? object.rotation.order
      );
    } else {
      object.rotation.set(
        rotation.x ?? 0, rotation.y ?? 0, rotation.z ?? 0,
        rotation.order ?? object.rotation.order
      );
    }
  }

  if (parent) parent.add(object);
  return object;
}

export function mesh(geometry, material, parent = null) {
  const object = new THREE.Mesh(geometry, material);
  const base = Array.isArray(material) ? material[0] : material;
  const transparent = Boolean(base?.transparent && (base.opacity ?? 1) < 0.8);

  object.castShadow = !transparent && !base?.isMeshBasicMaterial;
  object.receiveShadow = !transparent;
  if (geometry.name) object.name = geometry.name;
  if (parent) parent.add(object);
  return object;
}

// A loft is built upward along Y. Each section is either
// [y, radiusX, radiusZ, centerX, centerZ, twist] or
// { y, rx, rz, x, z, twist, power, front, back, left, right }.
// Power < 1 gives rounded rectangular sections; > 1 gives pinched sections.
function readSection(s) {
  const rx = s.rx ?? s.radiusX ?? s.radius ?? s[1] ?? 0;
  const rz = s.rz ?? s.radiusZ ?? s.depth ?? s[2] ?? rx;

  return {
    y: s.y ?? s[0] ?? 0,
    rx,
    rz,
    x: s.x ?? s.cx ?? s[3] ?? 0,
    z: s.z ?? s.cz ?? s[4] ?? 0,
    twist: s.twist ?? s[5] ?? 0,
    power: s.power ?? s[6] ?? 1,
    front: s.front ?? 1,
    back: s.back ?? 1,
    left: s.left ?? 1,
    right: s.right ?? 1,
    tiltX: s.tiltX ?? 0,
    tiltZ: s.tiltZ ?? 0
  };
}

const SECTION_KEYS = [
  'y', 'rx', 'rz', 'x', 'z', 'twist', 'power',
  'front', 'back', 'left', 'right', 'tiltX', 'tiltZ'
];

function interpolateSection(sections, i, t, mode) {
  const a = sections[i];
  const b = sections[Math.min(i + 1, sections.length - 1)];
  if (t === 0) return a;
  const result = {};

  const p = sections[Math.max(0, i - 1)];
  const q = sections[Math.min(sections.length - 1, i + 2)];

  for (const key of SECTION_KEYS) {
    const av = a[key];
    const bv = b[key];

    if (mode === 'linear' || key === 'y') {
      result[key] = lerp(av, bv, t);
    } else {
      const v0 = (bv - p[key]) * 0.5;
      const v1 = (q[key] - av) * 0.5;
      const t2 = t * t;
      const t3 = t2 * t;

      result[key] =
        (2 * t3 - 3 * t2 + 1) * av +
        (t3 - 2 * t2 + t) * v0 +
        (-2 * t3 + 3 * t2) * bv +
        (t3 - t2) * v1;
    }
  }

  result.rx = Math.max(0, result.rx);
  result.rz = Math.max(0, result.rz);
  return result;
}

function addFlatCap(positions, uvs, indices, rowStart, radial, flip) {
  const center = new V3();

  for (let j = 0; j < radial; j++) {
    const k = (rowStart + j) * 3;
    center.x += positions[k];
    center.y += positions[k + 1];
    center.z += positions[k + 2];
  }

  center.multiplyScalar(1 / radial);

  const centerIndex = positions.length / 3;
  positions.push(center.x, center.y, center.z);
  uvs.push(0.5, 0.5);

  const rim = centerIndex + 1;
  for (let j = 0; j < radial; j++) {
    const k = (rowStart + j) * 3;
    positions.push(positions[k], positions[k + 1], positions[k + 2]);
    const a = j / radial * TAU;
    uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
  }

  for (let j = 0; j < radial; j++) {
    const a = rim + j;
    const b = rim + (j + 1) % radial;
    if (flip) indices.push(centerIndex, b, a);
    else indices.push(centerIndex, a, b);
  }
}

export function loft(sections, options = {}) {
  if (!sections || sections.length < 2) {
    throw new RangeError('A loft requires at least two sections.');
  }

  const profile = sections.map(readSection);
  const radial = positiveSegments(
    options.radialSegments ?? options.sides ?? options.segments ?? 28
  );
  const subdivisions = positiveSegments(options.subdivisions ?? 2, 1);
  const intervals = (profile.length - 1) * subdivisions;
  const columns = radial + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const uvScale = options.uvScale ?? [1, 1];
  const uvOffset = options.uvOffset ?? [0, 0];
  const angleStart = options.angleStart ?? 0;
  const angleLength = options.angleLength ?? TAU;
  const full = Math.abs(Math.abs(angleLength) - TAU) < 1e-5;
  const reverse = profile[profile.length - 1].y < profile[0].y;
  const flip = Boolean(options.flip) !== (reverse !== (angleLength < 0));
  const p = new V3();

  for (let i = 0; i <= intervals; i++) {
    const sectionIndex = Math.min(
      profile.length - 2, Math.floor(i / subdivisions)
    );
    const f = i / subdivisions - sectionIndex;
    const s = interpolateSection(profile, sectionIndex, f, options.interpolation);
    const v = i / intervals;
    const ct = Math.cos(s.twist);
    const st = Math.sin(s.twist);
    const power = Math.max(0.08, options.power ?? s.power);

    for (let j = 0; j <= radial; j++) {
      const u = j / radial;
      const angle = angleStart + angleLength * u;
      const cs = Math.cos(angle);
      const sn = Math.sin(angle);
      const dx = s.rx * signedPow(cs, power) * (cs < 0 ? s.left : s.right);
      const dz = s.rz * signedPow(sn, power) * (sn < 0 ? s.back : s.front);

      p.set(
        s.x + dx * ct - dz * st,
        s.y + dx * s.tiltZ + dz * s.tiltX,
        s.z + dx * st + dz * ct
      );

      applyDeformation(options.deform, p, u, v, s);
      positions.push(p.x, p.y, p.z);
      uvs.push(
        u * uvScale[0] + uvOffset[0],
        v * uvScale[1] + uvOffset[1]
      );

      if (i < intervals && j < radial) {
        const a = i * columns + j;
        addQuad(indices, a, a + 1, a + columns, a + columns + 1, !flip);
      }
    }
  }

  const caps = options.caps ?? options.cap ?? true;
  const first = profile[0];
  const last = profile[profile.length - 1];

  if (full && caps && options.capStart !== false && first.rx * first.rz > EPS) {
    addFlatCap(positions, uvs, indices, 0, radial, flip);
  }
  if (full && caps && options.capEnd !== false && last.rx * last.rz > EPS) {
    addFlatCap(positions, uvs, indices, intervals * columns, radial, !flip);
  }

  const geometry = finishGeometry(positions, uvs, indices, options.name ?? 'Loft');

  if (full) smoothRows(geometry, intervals + 1, columns);

  if (first.rx < EPS && first.rz < EPS) {
    averagePole(geometry, 0, columns, new V3(0, flip ? 1 : -1, 0));
  }
  if (last.rx < EPS && last.rz < EPS) {
    averagePole(
      geometry, intervals * columns, columns, new V3(0, flip ? -1 : 1, 0)
    );
  }

  geometry.userData.rows = intervals + 1;
  geometry.userData.columns = columns;
  return geometry;
}

// Parallel transport minimizes twist through inflections and nearly straight
// segments. A closed path distributes its residual twist around the loop.
export function makeCurveFrames(points, options = {}) {
  if (!points || points.length < 2) {
    throw new RangeError('Curve frames require at least two samples.');
  }

  const path = points.map(p => vector3(p));
  const n = path.length;
  const closed = options.closed ??
    (n > 3 && path[0].distanceToSquared(path[n - 1]) < 1e-12);

  const tangents = [];
  const normals = [];
  const binormals = [];
  const lengths = new Float32Array(n);
  const axis = new V3();
  const rotation = new THREE.Quaternion();

  for (let i = 0; i < n; i++) {
    const before = i === 0 ? (closed ? n - 2 : 0) : i - 1;
    const after = i === n - 1 ? (closed ? 1 : n - 1) : i + 1;
    const tangent = new V3().subVectors(path[after], path[before]);

    if (tangent.lengthSq() < EPS * EPS) {
      if (i) tangent.copy(tangents[i - 1]);
      else tangent.copy(AXIS_Y);
    }

    tangents.push(tangent.normalize());
    if (i > 0) lengths[i] = lengths[i - 1] + path[i].distanceTo(path[i - 1]);
  }

  const t0 = tangents[0];
  let normal = options.normal ? vector3(options.normal) : null;

  if (!normal || Math.abs(normal.clone().normalize().dot(t0)) > 0.995) {
    const dx = Math.abs(t0.x);
    const dy = Math.abs(t0.y);
    const dz = Math.abs(t0.z);
    normal = (dx <= dy && dx <= dz ? AXIS_X : dy <= dz ? AXIS_Y : AXIS_Z).clone();
  }

  normal.addScaledVector(t0, -normal.dot(t0)).normalize();
  if (normal.lengthSq() < EPS) normal.copy(AXIS_X);

  normals.push(normal);
  binormals.push(new V3().crossVectors(t0, normal).normalize());

  for (let i = 1; i < n; i++) {
    const prev = tangents[i - 1];
    const tangent = tangents[i];
    const next = normals[i - 1].clone();

    axis.crossVectors(prev, tangent);
    const axisLength = axis.length();
    const dot = clamp(prev.dot(tangent), -1, 1);

    if (axisLength > EPS) {
      axis.multiplyScalar(1 / axisLength);
      rotation.setFromAxisAngle(axis, Math.atan2(axisLength, dot));
      next.applyQuaternion(rotation);
    } else if (dot < 0) {
      next.negate();
    }

    next.addScaledVector(tangent, -next.dot(tangent)).normalize();
    normals.push(next);
    binormals.push(new V3().crossVectors(tangent, next).normalize());
  }

  const totalLength = lengths[n - 1] || 1;

  if (closed) {
    axis.crossVectors(normals[n - 1], normals[0]);
    const delta = Math.atan2(
      tangents[0].dot(axis),
      clamp(normals[n - 1].dot(normals[0]), -1, 1)
    );

    for (let i = 1; i < n; i++) {
      normals[i].applyAxisAngle(tangents[i], delta * lengths[i] / totalLength);
      binormals[i].crossVectors(tangents[i], normals[i]).normalize();
    }

    normals[n - 1].copy(normals[0]);
    binormals[n - 1].copy(binormals[0]);
    tangents[n - 1].copy(tangents[0]);
  }

  return {
    points: path,
    tangents,
    normals,
    binormals,
    lengths,
    length: totalLength,
    closed
  };
}

// Sweeps can be circular, elliptical, twisted, tapered, hollow or fluted.
// radii may be a number, an array of numbers, an array of [rx,ry] pairs,
// or a function of normalized arc distance.
export function sweep(points, radii = 0.01, options = {}) {
  const path = samplePath(points, options);
  const closed = Boolean(options.closed);
  const frames = makeCurveFrames(path, {
    closed,
    normal: options.normal
  });

  const radial = positiveSegments(
    options.radialSegments ?? options.sides ?? 12
  );
  const columns = radial + 1;
  const rows = path.length;
  const positions = [];
  const uvs = [];
  const indices = [];
  const uvScale = options.uvScale ?? [1, 1];
  const uvOffset = options.uvOffset ?? [0, 0];
  const p = new V3();
  const radiusRows = [];
  const hollow = options.innerRadius != null || options.thickness != null;
  const flip = Boolean(options.flip);
  const angleStart = options.angleStart ?? 0;
  const angleLength = options.angleLength ?? TAU;
  const full = Math.abs(Math.abs(angleLength) - TAU) < 1e-5;

  for (let i = 0; i < rows; i++) {
    const t = frames.lengths[i] / frames.length;
    const value = sampleRadius(radii, t, i, rows);
    const rx = typeof value === 'number' ? value : value.x ?? value[0];
    const ry = typeof value === 'number' ? value : value.y ?? value[1];

    radiusRows.push([
      Math.max(0, rx),
      Math.max(0, ry * (options.aspect ?? 1))
    ]);
  }

  function surface(inner) {
    const offset = positions.length / 3;

    for (let i = 0; i < rows; i++) {
      const t = frames.lengths[i] / frames.length;
      let [rx, ry] = radiusRows[i];

      if (inner) {
        if (options.innerRadius != null) {
          const innerValue = sampleRadius(options.innerRadius, t, i, rows);
          if (typeof innerValue === 'number') {
            const aspect = ry / Math.max(EPS, rx);
            rx = Math.min(rx, Math.max(0, innerValue));
            ry = Math.min(ry, rx * aspect);
          } else {
            rx = clamp(innerValue.x ?? innerValue[0], 0, rx);
            ry = clamp(innerValue.y ?? innerValue[1], 0, ry);
          }
        } else {
          const wall = sampleProperty(options.thickness, t, i, rows, 0.01);
          rx = Math.max(0, rx - wall);
          ry = Math.max(0, ry - wall);
        }
      }

      const twist = typeof options.twist === 'function'
        ? options.twist(t, i)
        : (options.twist ?? 0) * t;
      const ct = Math.cos(twist);
      const st = Math.sin(twist);

      for (let j = 0; j <= radial; j++) {
        const u = j / radial;
        const angle = angleStart + angleLength * u;
        const power = options.power ?? 1;
        const x = rx * signedPow(Math.cos(angle), power);
        const y = ry * signedPow(Math.sin(angle), power);
        const dx = x * ct - y * st;
        const dy = x * st + y * ct;

        p.copy(path[i])
          .addScaledVector(frames.normals[i], dx)
          .addScaledVector(frames.binormals[i], dy);

        applyDeformation(options.deform, p, u, t, {
          index: i,
          center: path[i],
          tangent: frames.tangents[i],
          normal: frames.normals[i],
          binormal: frames.binormals[i],
          inner
        });

        positions.push(p.x, p.y, p.z);
        uvs.push(
          u * uvScale[0] + uvOffset[0],
          t * uvScale[1] + uvOffset[1]
        );

        if (i < rows - 1 && j < radial) {
          const a = offset + i * columns + j;
          addQuad(
            indices, a, a + 1, a + columns, a + columns + 1,
            flip !== (inner !== (angleLength < 0))
          );
        }
      }
    }
    return offset;
  }

  const outerOffset = surface(false);
  const innerOffset = hollow ? surface(true) : -1;

  const caps = options.caps ?? options.cap ?? true;

  if (!closed && full && caps) {
    if (hollow) {
      // Duplicate rim vertices so the cut faces have crisp specular edges.
      for (const end of [0, rows - 1]) {
        if (end === 0 && options.capStart === false) continue;
        if (end > 0 && options.capEnd === false) continue;

        const start = positions.length / 3;
        for (let j = 0; j <= radial; j++) {
          for (const base of [outerOffset, innerOffset]) {
            const k = (base + end * columns + j) * 3;
            positions.push(positions[k], positions[k + 1], positions[k + 2]);
            uvs.push(j / radial, base === outerOffset ? 0 : 1);
          }
        }

        for (let j = 0; j < radial; j++) {
          const a = start + j * 2;
          addQuad(indices, a, a + 1, a + 2, a + 3, flip !== (end > 0));
        }
      }
    } else {
      if (options.capStart !== false &&
        radiusRows[0][0] * radiusRows[0][1] > EPS) {
        addFlatCap(positions, uvs, indices, 0, radial, !flip);
      }
      const last = radiusRows[rows - 1];
      if (options.capEnd !== false && last[0] * last[1] > EPS) {
        addFlatCap(
          positions, uvs, indices, (rows - 1) * columns, radial, flip
        );
      }
    }
  }

  const geometry = finishGeometry(
    positions, uvs, indices, options.name ?? 'Swept section'
  );

  if (full) smoothRows(geometry, rows, columns, closed);

  if (hollow && full) {
    for (let i = 0; i < rows; i++) {
      const base = innerOffset + i * columns;
      averageNormals(geometry, base, base + radial);
    }
    if (closed) {
      for (let j = 0; j <= radial; j++) {
        averageNormals(
          geometry, innerOffset + j,
          innerOffset + (rows - 1) * columns + j
        );
      }
    }
  }

  if (!closed && !hollow) {
    if (radiusRows[0][0] < EPS && radiusRows[0][1] < EPS) {
      averagePole(geometry, 0, columns, frames.tangents[0].clone().negate());
    }
    if (radiusRows[rows - 1][0] < EPS && radiusRows[rows - 1][1] < EPS) {
      averagePole(
        geometry, (rows - 1) * columns, columns, frames.tangents[rows - 1]
      );
    }
  }

  geometry.userData.rows = rows;
  geometry.userData.columns = columns;
  geometry.userData.length = frames.length;
  return geometry;
}

// Flat or folded strip with parallel-transported width. Widths are full
// widths. An optional thickness produces a closed leather/cloth cross-section.
export function ribbon(points, widths, options = {}) {
  const path = samplePath(points, options);
  const frames = makeCurveFrames(path, {
    closed: Boolean(options.closed),
    normal: options.normal ?? options.widthAxis
  });

  const rows = path.length;
  const segments = positiveSegments(options.widthSegments ?? 4, 1);
  const columns = segments + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const thickness = Math.max(0, options.thickness ?? 0);
  const faces = thickness > 0 ? 2 : 1;
  const widthAxis = new V3();
  const faceAxis = new V3();
  const p = new V3();
  const uvScale = options.uvScale ?? [1, 1];

  for (let face = 0; face < faces; face++) {
    const base = positions.length / 3;

    for (let i = 0; i < rows; i++) {
      const t = frames.lengths[i] / frames.length;
      const width = sampleProperty(widths, t, i, rows, 0.05);
      const twist = typeof options.twist === 'function'
        ? options.twist(t, i)
        : (options.twist ?? 0) * t;

      widthAxis.copy(frames.normals[i])
        .applyAxisAngle(frames.tangents[i], twist);
      faceAxis.crossVectors(frames.tangents[i], widthAxis).normalize();

      if (options.fixedNormal) {
        faceAxis.copy(vector3(options.fixedNormal)).normalize();
        widthAxis.crossVectors(faceAxis, frames.tangents[i]);
        if (widthAxis.lengthSq() < EPS) widthAxis.copy(frames.normals[i]);
        widthAxis.normalize();
        faceAxis.crossVectors(frames.tangents[i], widthAxis).normalize();
      }

      for (let j = 0; j <= segments; j++) {
        const u = j / segments;
        const across = u * 2 - 1;
        const fold = typeof options.fold === 'function'
          ? options.fold(u, t)
          : (options.fold ?? 0) * (1 - across * across);

        const camber = fold + (face === 0 ? 0.5 : -0.5) * thickness;

        p.copy(path[i])
          .addScaledVector(widthAxis, across * width * 0.5)
          .addScaledVector(faceAxis, camber);

        applyDeformation(options.deform, p, u, t, {
          side: face,
          center: path[i],
          normal: faceAxis,
          tangent: frames.tangents[i]
        });

        positions.push(p.x, p.y, p.z);
        uvs.push(u * uvScale[0], t * uvScale[1]);

        if (i < rows - 1 && j < segments) {
          const a = base + i * columns + j;
          const flip = (face === 0) !== Boolean(options.flip);
          addQuad(indices, a, a + 1, a + columns, a + columns + 1, flip);
        }
      }
    }
  }

  if (faces === 2) {
    const back = rows * columns;
    const flip = Boolean(options.flip);

    for (let i = 0; i < rows - 1; i++) {
      const a = i * columns;
      const b = a + segments;
      addQuad(indices, a, a + columns, a + back, a + columns + back, !flip);
      addQuad(indices, b, b + columns, b + back, b + columns + back, flip);
    }

    if (!options.closed && options.caps !== false) {
      for (let j = 0; j < segments; j++) {
        const a = j;
        const b = (rows - 1) * columns + j;
        addQuad(indices, a, a + 1, a + back, a + 1 + back, flip);
        addQuad(indices, b, b + 1, b + back, b + 1 + back, !flip);
      }
    }
  }

  const geometry = finishGeometry(
    positions, uvs, indices, options.name ?? 'Folded ribbon'
  );

  if (options.closed) {
    for (let face = 0; face < faces; face++) {
      const base = face * rows * columns;
      for (let j = 0; j < columns; j++) {
        averageNormals(geometry, base + j, base + (rows - 1) * columns + j);
      }
    }
  }

  geometry.userData.rows = rows;
  geometry.userData.columns = columns;
  return geometry;
}

// Revolved profile about +Y. Points are [radius,y] from bottom to top.
// A closed profile supports hollow ferrules, collars and turned metal rims.
export function lathe(profile, options = {}) {
  if (!profile || profile.length < 2) {
    throw new RangeError('A lathe requires at least two profile points.');
  }

  const points = profile.map(p => new V2(
    Math.max(0, p.radius ?? p.r ?? p.x ?? p[0]),
    p.y ?? p[1]
  ));

  if (options.closed && !points[0].equals(points[points.length - 1])) {
    points.push(points[0].clone());
  }

  let samples = points;
  const subdivisions = positiveSegments(options.subdivisions ?? 1, 1);

  if (subdivisions > 1) {
    samples = [];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[Math.max(0, i - 1)];
      const b = points[i];
      const c = points[i + 1];
      const d = points[Math.min(points.length - 1, i + 2)];

      for (let j = 0; j < subdivisions; j++) {
        const t = j / subdivisions;
        const r = THREE.Interpolations.CatmullRom(t, a.x, b.x, c.x, d.x);
        const y = THREE.Interpolations.CatmullRom(t, a.y, b.y, c.y, d.y);
        samples.push(new V2(Math.max(0, r), y));
      }
    }
    samples.push(points[points.length - 1]);
  }

  const radial = positiveSegments(options.segments ?? options.radialSegments ?? 48);
  const start = options.angleStart ?? 0;
  const length = options.angleLength ?? TAU;

  const geometry = new THREE.LatheGeometry(samples, radial, start, length);
  geometry.name = options.name ?? 'Turned profile';

  if (options.deform) {
    const pos = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const p = new V3();

    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      applyDeformation(options.deform, p, uv.getX(i), uv.getY(i), i);
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    geometry.computeVertexNormals();
  }

  if (options.closed) {
    const stride = samples.length;
    for (let i = 0; i <= radial; i++) {
      const a = i * stride;
      averageNormals(geometry, a, a + stride - 1);
    }
  }

  if (Math.abs(length - TAU) < 1e-5) {
    const stride = samples.length;
    for (let i = 0; i < stride; i++) {
      averageNormals(geometry, i, radial * stride + i);
    }
  }

  if (options.axis === 'z') geometry.rotateX(Math.PI / 2);
  if (options.axis === 'x') geometry.rotateZ(-Math.PI / 2);

  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// A planar outline in XY is extruded symmetrically around Z = 0.
// Pass a THREE.Shape for Bézier outlines or outlines containing holes.
export function shell(outline, depth = 0.04, bevel = 0.008) {
  const options = typeof bevel === 'object' ? bevel : { bevel };
  const amount = Math.max(EPS, Math.abs(depth));
  const size = Math.max(0, options.bevel ?? options.bevelSize ?? 0.008);
  const bevelThickness = Math.min(
    amount * 0.49, options.bevelThickness ?? size
  );

  let shape;
  if (outline?.isShape || outline instanceof THREE.Shape) {
    shape = outline;
  } else {
    if (!outline || outline.length < 3) {
      throw new RangeError('A shell requires a closed planar outline.');
    }

    shape = new THREE.Shape();
    const pts = outline.map(p => new V2(p.x ?? p[0], p.y ?? p[1]));

    if (options.rounded) {
      const radius = typeof options.rounded === 'number'
        ? options.rounded : 0.2;

      const n = pts.length;
      const before = [];
      const after = [];

      for (let i = 0; i < n; i++) {
        const point = pts[i];
        const prev = pts[(i + n - 1) % n];
        const next = pts[(i + 1) % n];

        const a = Math.min(0.49, radius / Math.max(EPS, point.distanceTo(prev)));
        const b = Math.min(0.49, radius / Math.max(EPS, point.distanceTo(next)));

        before.push(point.clone().lerp(prev, a));
        after.push(point.clone().lerp(next, b));
      }

      shape.moveTo(after[n - 1].x, after[n - 1].y);
      for (let i = 0; i < n; i++) {
        shape.lineTo(before[i].x, before[i].y);
        shape.quadraticCurveTo(pts[i].x, pts[i].y, after[i].x, after[i].y);
      }
    } else {
      shape.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, pts[i].y);
    }

    shape.closePath();

    if (options.holes) {
      for (const hole of options.holes) {
        const path = new THREE.Path();
        hole.forEach((p, i) => {
          const x = p.x ?? p[0];
          const y = p.y ?? p[1];
          if (!i) path.moveTo(x, y);
          else path.lineTo(x, y);
        });
        path.closePath();
        shape.holes.push(path);
      }
    }
  }

  const enabled = size > 0 && bevelThickness > 0;
  const bodyDepth = Math.max(EPS, amount - (enabled ? bevelThickness * 2 : 0));

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: bodyDepth,
    steps: options.steps ?? 1,
    curveSegments: options.curveSegments ?? 12,
    bevelEnabled: enabled,
    bevelThickness,
    bevelSize: size,
    bevelOffset: options.bevelOffset ?? 0,
    bevelSegments: options.bevelSegments ?? 3,
    ...(options.UVGenerator ? { UVGenerator: options.UVGenerator } : {})
  });

  geometry.translate(0, 0, -bodyDepth * 0.5);
  geometry.name = options.name ?? 'Beveled shell';
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// Sculpted superellipsoid with deterministic multi-scale surface variation.
// `deform(p,u,v,direction)` is evaluated before the final translation.
// Radius and scale are semiaxes, not full diameters.
export function sculpt(options = {}) {
  const width = positiveSegments(
    options.widthSegments ?? options.segments ?? 32, 8
  );
  const height = positiveSegments(
    options.heightSegments ?? Math.ceil(width * 0.65), 5
  );
  const radii = vector3(options.radii ?? options.radius ?? options.scale ?? 1, 1);
  const center = vector3(options.center ?? [0, 0, 0]);
  const power = options.power ?? 1;
  const verticalPower = options.verticalPower ?? power;
  const horizontalPower = options.horizontalPower ?? power;
  const roughness = options.roughness ?? options.irregularity ?? 0;
  const frequency = options.frequency ?? 2.3;
  const seed = options.seed ?? 0x435a3c;
  const rng = createRandom(seed);
  const phases = [rng.range(-12, 12), rng.range(-12, 12), rng.range(-12, 12)];

  const positions = [];
  const uvs = [];
  const indices = [];
  const direction = new V3();
  const p = new V3();

  for (let i = 0; i <= height; i++) {
    const v = i / height;
    const latitude = (v - 0.5) * Math.PI;
    const y = Math.sin(latitude);
    const ring = Math.cos(latitude);
    const ringShape = signedPow(ring, verticalPower);
    const yShape = signedPow(y, verticalPower);

    for (let j = 0; j <= width; j++) {
      const u = j / width;
      const longitude = u * TAU;
      const cs = Math.cos(longitude);
      const sn = Math.sin(longitude);

      direction.set(cs * ring, y, sn * ring);

      let displacement = 1;
      if (roughness !== 0) {
        const x = direction.x * frequency + phases[0];
        const yy = direction.y * frequency + phases[1];
        const z = direction.z * frequency + phases[2];

        const broad =
          noise2(x + z * 0.37, yy, seed) * 0.5 +
          noise2(yy + x * 0.42, z, seed ^ 0x91e10da5) * 0.3 +
          noise2(z + yy * 0.35, x, seed ^ 0x173b024a) * 0.2;

        const detail = noise2(
          x * 2.8 - yy * 0.7, z * 2.8 + yy * 0.56, seed ^ 0x569fb
        );

        displacement = Math.max(0.1, 1 + roughness * (broad + detail * 0.23));
      }

      p.set(
        radii.x * ringShape * signedPow(cs, horizontalPower),
        radii.y * yShape,
        radii.z * ringShape * signedPow(sn, horizontalPower)
      ).multiplyScalar(displacement);

      if (options.taper) {
        const k = 1 + options.taper * y;
        p.x *= k;
        p.z *= k;
      }

      if (options.bend) {
        p.x += (options.bend.x ?? options.bend[0] ?? 0) * y * y;
        p.z += (options.bend.z ?? options.bend[1] ?? 0) * y * y;
      }

      applyDeformation(options.deform, p, u, v, direction);
      p.add(center);

      positions.push(p.x, p.y, p.z);
      uvs.push(u, v);

      if (i < height && j < width) {
        const a = i * (width + 1) + j;
        const b = a + 1;
        const c = a + width + 1;
        const d = c + 1;

        if (i > 0) indices.push(a, c, b);
        if (i < height - 1) indices.push(b, c, d);
      }
    }
  }

  const geometry = finishGeometry(
    positions, uvs, indices, options.name ?? 'Sculpted form'
  );
  smoothRows(geometry, height + 1, width + 1);
  averagePole(geometry, 0, width + 1, new V3(0, -1, 0));
  averagePole(
    geometry, height * (width + 1), width + 1, new V3(0, 1, 0)
  );

  geometry.userData.rows = height + 1;
  geometry.userData.columns = width + 1;
  return geometry;
}

// A true swept ellipse rather than a scaled torus: tube thickness remains
// constant around the curve, even for very eccentric instrument fittings.
export function ellipticalRing(rx, ry, thickness, options = {}) {
  const segments = positiveSegments(options.segments ?? 64, 8);
  const angleStart = options.angleStart ?? 0;
  const angleLength = options.angleLength ?? TAU;
  const closed = options.closed ?? Math.abs(Math.abs(angleLength) - TAU) < 1e-5;
  const plane = options.plane ?? 'xy';
  const samples = [];

  const controls = Math.max(12, Math.ceil(segments / 2));

  for (let i = 0; i <= controls; i++) {
    if (closed && i === controls) break;

    const t = i / controls;
    const a = angleStart + t * angleLength;
    const x = Math.cos(a) * rx;
    const y = Math.sin(a) * ry;
    const offset = typeof options.offset === 'function' ? options.offset(t, a) : 0;

    let p;
    if (plane === 'xz') p = new V3(x, offset, y);
    else if (plane === 'yz') p = new V3(offset, x, y);
    else p = new V3(x, y, offset);

    if (options.pathDeform) {
      applyDeformation(options.pathDeform, p, t, a, i);
    }
    samples.push(p);
  }

  return sweep(samples, thickness, {
    ...options,
    name: options.name ?? 'Elliptical ring',
    segments,
    closed,
    angleStart: 0,
    angleLength: TAU,
    caps: !closed && (options.caps ?? true),
    radialSegments: options.radialSegments ?? options.sides ?? 10,
    normal: options.normal ??
      (plane === 'xz' ? [0, 1, 0] : plane === 'yz' ? [1, 0, 0] : [0, 0, 1])
  });
}

export function seam(points, radius, material, parent = null) {
  const options = typeof radius === 'object' &&
    !Array.isArray(radius) && typeof radius !== 'function'
    ? radius : { radius };

  const actualRadius = options.radius ?? 0.002;
  const path = samplePath(points, {
    segments: options.segments ?? Math.max(6, points.length * 3),
    closed: options.closed ?? false,
    linear: options.linear ?? false
  });

  if (options.stitchLength != null) {
    const holder = group(options.name ?? 'Stitched seam', parent);
    const curve = new THREE.CatmullRomCurve3(path, Boolean(options.closed));
    const length = curve.getLength();
    const stitchLength = Math.max(EPS, options.stitchLength);
    const gap = options.gap ?? stitchLength * 0.55;
    const spacing = Math.max(EPS, stitchLength + gap);
    const count = Math.max(1, Math.floor(length / spacing));
    const geometries = [];

    for (let i = 0; i < count; i++) {
      const a = i / count;
      const b = Math.min(1, a + stitchLength / Math.max(length, EPS));
      const start = curve.getPointAt(a);
      const mid = curve.getPointAt((a + b) * 0.5);
      const end = curve.getPointAt(b);

      if (options.lift) {
        mid.addScaledVector(vector3(options.normal ?? [0, 0, 1]), options.lift);
      }

      geometries.push(sweep([start, mid, end], actualRadius, {
        segments: 4,
        radialSegments: options.radialSegments ?? 5,
        caps: true
      }));
    }

    if (geometries.length) {
      const merged = mergeGeometries(geometries, false);
      if (merged) {
        const stitches = mesh(merged, material, holder);
        stitches.castShadow = false;
        stitches.name = 'Individual stitches';
      }
      for (const geometry of geometries) geometry.dispose();
    }
    return holder;
  }

  const geometry = sweep(path, actualRadius, {
    radialSegments: options.radialSegments ?? 6,
    segments: options.segments ?? Math.max(6, points.length * 3),
    closed: options.closed ?? false,
    caps: options.caps ?? true,
    name: options.name ?? 'Raised seam'
  });

  const object = mesh(geometry, material, parent);
  object.castShadow = options.castShadow ?? false;
  return object;
}

// fn(position, normal, uv, index, color) may mutate the supplied THREE.Color
// or return a Color, hexadecimal integer, CSS color or linear RGB triplet.
// Temporary vectors are reused and must not be retained by the callback.
export function colorVertices(geometry, fn) {
  const positions = geometry.getAttribute('position');
  if (!positions) return geometry;

  const normals = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const existing = geometry.getAttribute('color');
  const values = new Float32Array(positions.count * 3);
  const p = new V3();
  const n = new V3();
  const tex = new V2();
  const c = new THREE.Color();

  for (let i = 0; i < positions.count; i++) {
    p.fromBufferAttribute(positions, i);
    if (normals) n.fromBufferAttribute(normals, i);
    else n.set(0, 1, 0);
    if (uv) tex.fromBufferAttribute(uv, i);
    else tex.set(0, 0);

    if (existing) c.fromBufferAttribute(existing, i);
    else c.setRGB(1, 1, 1);

    const result = fn(p, n, tex, i, c);

    if (result != null && result !== c) {
      if (result.isColor) c.copy(result);
      else if (Array.isArray(result) || ArrayBuffer.isView(result)) {
        c.setRGB(result[0], result[1], result[2]);
      } else if (typeof result === 'object' && result.r != null) {
        c.setRGB(result.r, result.g, result.b);
      } else {
        c.set(result);
      }
    }

    c.toArray(values, i * 3);
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(values, 3));
  return geometry;
}

function fixMirroredWinding(geometry) {
  if (geometry.index) {
    const index = geometry.index;
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b);
    }
    index.needsUpdate = true;
  } else {
    for (const attribute of Object.values(geometry.attributes)) {
      const size = attribute.itemSize;
      const array = attribute.array;
      for (let i = 0; i < attribute.count; i += 3) {
        for (let j = 0; j < size; j++) {
          const a = (i + 1) * size + j;
          const b = (i + 2) * size + j;
          const temp = array[a];
          array[a] = array[b];
          array[b] = temp;
        }
      }
      attribute.needsUpdate = true;
    }
  }

  const tangent = geometry.getAttribute('tangent');
  if (tangent?.itemSize === 4) {
    for (let i = 0; i < tangent.count; i++) {
      tangent.setW(i, -tangent.getW(i));
    }
  }
}

function attributeSignature(geometry) {
  return Object.keys(geometry.attributes).sort().map(key => {
    const a = geometry.attributes[key];
    return `${key}:${a.itemSize}:${a.normalized ? 1 : 0}:${a.array.constructor.name}`;
  }).join('|');
}

function dynamicBranch(object, root) {
  for (let current = object; current && current !== root; current = current.parent) {
    if (current.userData.dynamic ||
      current.userData.keepSeparate ||
      current.userData.animated ||
      current.isBone ||
      current.isSkinnedMesh ||
      current.isInstancedMesh ||
      !current.visible) {
      return true;
    }
  }
  return false;
}

// Batches compatible descendants into root-local meshes without moving the
// root or flattening animated branches. Mark a rig node userData.dynamic=true
// before merging. Original shared geometry is never disposed by default.
export function mergeStatic(root, options = {}) {
  if (!root?.isObject3D) throw new TypeError('mergeStatic requires an Object3D.');

  const buckets = new Map();
  const inverse = new THREE.Matrix4();
  const matrix = new THREE.Matrix4();
  const remove = [];
  const generated = [];
  const originalGeometries = new Set();

  root.updateWorldMatrix(true, true);
  inverse.copy(root.matrixWorld).invert();

  root.traverse(object => {
    if (object === root || !object.isMesh || !object.geometry || !object.material) {
      return;
    }

    if (dynamicBranch(object, root) ||
      object.children.length ||
      object.isSkinnedMesh ||
      object.isInstancedMesh ||
      Array.isArray(object.material) ||
      object.geometry.morphAttributes.position?.length) {
      return;
    }

    if (options.filter && !options.filter(object)) return;
    if (object.material.transparent && !options.includeTransparent) return;

    const source = object.geometry;
    const pos = source.getAttribute('position');
    if (!pos || pos.count === 0) return;

    const maxCount = source.index?.count ?? pos.count;
    if (source.drawRange.start !== 0 ||
      (Number.isFinite(source.drawRange.count) &&
        source.drawRange.count < maxCount)) {
      return;
    }

    const signature = attributeSignature(source);
    const key = [
      object.material.uuid,
      signature,
      object.castShadow ? 1 : 0,
      object.receiveShadow ? 1 : 0,
      object.renderOrder,
      object.layers.mask,
      object.frustumCulled ? 1 : 0
    ].join('/');

    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(object);
  });

  const minimum = Math.max(2, options.minimum ?? 2);

  for (const objects of buckets.values()) {
    if (objects.length < minimum) continue;

    const geometries = [];
    const indexed = objects.every(object => object.geometry.index != null);

    for (const object of objects) {
      const source = object.geometry;
      const geometry = !indexed && source.index
        ? source.toNonIndexed()
        : source.clone();

      matrix.multiplyMatrices(inverse, object.matrixWorld);
      geometry.applyMatrix4(matrix);
      if (matrix.determinant() < 0) fixMirroredWinding(geometry);

      geometry.clearGroups();
      geometries.push(geometry);
    }

    let combined = null;
    try {
      combined = mergeGeometries(geometries, false);
    } finally {
      for (const geometry of geometries) geometry.dispose();
    }

    if (!combined) continue;

    combined.computeBoundingBox();
    combined.computeBoundingSphere();

    const first = objects[0];
    const batch = new THREE.Mesh(combined, first.material);
    batch.name = `${options.name ?? root.name ?? 'Static'} • ${first.material.name || 'batch'}`;
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.renderOrder = first.renderOrder;
    batch.frustumCulled = first.frustumCulled;
    batch.layers.mask = first.layers.mask;
    batch.userData.mergedCount = objects.length;

    if (options.keepNames) batch.userData.sources = objects.map(o => o.name);

    generated.push(batch);

    for (const object of objects) {
      remove.push(object);
      originalGeometries.add(object.geometry);
    }
  }

  for (const object of remove) object.removeFromParent();
  for (const batch of generated) root.add(batch);

  if (options.disposeOriginals) {
    // Only appropriate for geometry owned exclusively by this asset.
    root.traverse(object => {
      if (object.geometry) originalGeometries.delete(object.geometry);
    });
    for (const geometry of originalGeometries) geometry.dispose();
  }

  if (options.pruneEmpty) {
    const candidates = [];
    root.traverse(object => {
      if (object !== root && object.isGroup &&
        !dynamicBranch(object, root) &&
        !object.userData.anchor) {
        candidates.push(object);
      }
    });

    for (let i = candidates.length - 1; i >= 0; i--) {
      if (!candidates[i].children.length) candidates[i].removeFromParent();
    }
  }

  root.userData.batchCount = generated.length;
  root.userData.mergedMeshes = remove.length;
  root.updateMatrixWorld(true);
  return root;
}

// Produces independently editable UVs without mutating a shared prototype.
// transform may be a Matrix3, a function (uv,index,position), or
// {scale:[u,v], offset:[u,v], rotation, center:[u,v], flipU, flipV}.
export function cloneGeometryWithUVs(geometry, transform = {}) {
  const clone = geometry.clone();
  const position = clone.getAttribute('position');
  if (!position) return clone;

  let uv = clone.getAttribute('uv');

  if (!uv) {
    clone.computeBoundingBox();
    const box = clone.boundingBox;
    const size = box.getSize(new V3());
    const array = new Float32Array(position.count * 2);

    for (let i = 0; i < position.count; i++) {
      array[i * 2] = (position.getX(i) - box.min.x) / Math.max(EPS, size.x);
      array[i * 2 + 1] = (position.getY(i) - box.min.y) / Math.max(EPS, size.y);
    }

    uv = new THREE.BufferAttribute(array, 2);
    clone.setAttribute('uv', uv);
  }

  const p = new V3();
  const tex = new V2();
  const scale = transform.scale ?? transform.repeat ?? [1, 1];
  const offset = transform.offset ?? [0, 0];
  const center = transform.center ?? [0.5, 0.5];
  const rotation = transform.rotation ?? 0;
  const cs = Math.cos(rotation);
  const sn = Math.sin(rotation);
  const sx = typeof scale === 'number' ? scale : scale.x ?? scale[0] ?? 1;
  const sy = typeof scale === 'number' ? scale : scale.y ?? scale[1] ?? 1;
  const ox = offset.x ?? offset[0] ?? 0;
  const oy = offset.y ?? offset[1] ?? 0;
  const cx = center.x ?? center[0] ?? 0.5;
  const cy = center.y ?? center[1] ?? 0.5;

  for (let i = 0; i < uv.count; i++) {
    tex.fromBufferAttribute(uv, i);

    if (typeof transform === 'function') {
      p.fromBufferAttribute(position, i);
      const result = transform(tex, i, p);

      if (result && result !== tex) {
        tex.set(result.x ?? result[0], result.y ?? result[1]);
      }
    } else if (transform.isMatrix3) {
      tex.applyMatrix3(transform);
    } else {
      if (transform.flipU) tex.x = 1 - tex.x;
      if (transform.flipV) tex.y = 1 - tex.y;

      const x = tex.x - cx;
      const y = tex.y - cy;

      tex.set(
        (x * cs - y * sn + cx) * sx + ox,
        (x * sn + y * cs + cy) * sy + oy
      );
    }

    uv.setXY(i, tex.x, tex.y);
  }

  uv.needsUpdate = true;
  return clone;
}