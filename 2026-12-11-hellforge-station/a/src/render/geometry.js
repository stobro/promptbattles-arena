import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG, clamp, hashNoise } from '../core/math.js';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _euler = new THREE.Euler();

function vectorFrom(value, target) {
  if (value?.isVector3) return target.copy(value);
  return target.set(value?.[0] || 0, value?.[1] || 0, value?.[2] || 0);
}

/** A dimensionally accurate rounded/beveled hard-surface primitive. */
export function beveledBox(w, h, d, bevel = 0.06, segments = 2) {
  const radius = clamp(Math.min(bevel, w * 0.49, h * 0.49, d * 0.49), 0.001, 1);
  const geometry = new RoundedBoxGeometry(w, h, d, Math.max(1, segments | 0), radius);
  geometry.computeVertexNormals();
  return geometry;
}

/** Cylinder whose end caps lie exactly on a and b. */
export function pipeBetween(a, b, radius = 0.1, segments = 12) {
  vectorFrom(a, _a);
  vectorFrom(b, _b);
  _direction.subVectors(_b, _a);
  const length = Math.max(0.0001, _direction.length());
  _direction.multiplyScalar(1 / length);
  _mid.addVectors(_a, _b).multiplyScalar(0.5);

  const geometry = new THREE.CylinderGeometry(radius, radius, length, segments, 1, false);
  _quaternion.setFromUnitVectors(_up, _direction);
  _matrix.compose(_mid, _quaternion, _scale.set(1, 1, 1));
  geometry.applyMatrix4(_matrix);
  return geometry;
}

/** Open industrial grating in the XY plane, including frame and cross braces. */
export function gratingGeometry(w = 4, h = 4, spacing = 0.35) {
  const pieces = [];
  const frame = Math.min(0.13, w * 0.04, h * 0.04);
  const thickness = 0.065;
  const barWidth = Math.min(0.052, spacing * 0.19);

  const addBox = (x, y, z, sx, sy, sz) => {
    const geometry = new THREE.BoxGeometry(sx, sy, sz);
    geometry.translate(x, y, z);
    pieces.push(geometry);
  };

  addBox(-w * 0.5 + frame * 0.5, 0, 0, frame, h, thickness * 1.8);
  addBox(w * 0.5 - frame * 0.5, 0, 0, frame, h, thickness * 1.8);
  addBox(0, -h * 0.5 + frame * 0.5, 0, w, frame, thickness * 1.8);
  addBox(0, h * 0.5 - frame * 0.5, 0, w, frame, thickness * 1.8);

  const columns = Math.max(1, Math.floor((w - frame * 2) / spacing));
  const rows = Math.max(1, Math.floor((h - frame * 2) / spacing));
  for (let i = 1; i <= columns; i++) {
    const x = -w * 0.5 + frame + (i / (columns + 1)) * (w - frame * 2);
    addBox(x, 0, 0, barWidth, h - frame * 2, thickness);
  }
  for (let i = 1; i <= rows; i++) {
    const y = -h * 0.5 + frame + (i / (rows + 1)) * (h - frame * 2);
    addBox(0, y, -thickness * 0.25, w - frame * 2, barWidth * 0.78, thickness * 0.72);
  }

  const result = mergeGeometries(pieces, false);
  for (const geometry of pieces) geometry.dispose();
  result.computeBoundingSphere();
  return result;
}

/** Interlocked hanging chain, descending from the local origin. */
export function chainGeometry(length = 5, links = 18) {
  const count = Math.max(2, links | 0);
  const step = length / count;
  const radius = step * 0.39;
  const tube = Math.max(0.012, radius * 0.19);
  const pieces = [];

  for (let i = 0; i < count; i++) {
    const link = new THREE.TorusGeometry(radius, tube, 5, 10);
    link.scale(0.82, 1.34, 1);
    link.rotateY(i % 2 ? Math.PI * 0.5 : 0);
    link.rotateZ(i % 2 ? 0.05 : -0.05);
    link.translate(0, -i * step - step * 0.5, 0);
    pieces.push(link);
  }

  const result = mergeGeometries(pieces, false);
  for (const geometry of pieces) geometry.dispose();
  return result;
}

/** Bent, irregular tapered bone with a pointed tip and faceted growth rings. */
export function boneSpireGeometry(height = 3, seed = 1) {
  const rng = new RNG(seed);
  const rings = 12;
  const sides = 9;
  const positions = [];
  const uvs = [];
  const indices = [];
  const bendX = rng.range(-0.18, 0.18) * height;
  const bendZ = rng.range(-0.18, 0.18) * height;
  const phase = rng.range(0, Math.PI * 2);
  const baseRadius = height * rng.range(0.075, 0.115);

  for (let ring = 0; ring <= rings; ring++) {
    const t = ring / rings;
    const y = t * height;
    const taper = Math.pow(1 - t, 0.72);
    const ringNoise = 1 + Math.sin(t * 22 + phase) * 0.09;
    const radius = Math.max(0.006, baseRadius * taper * ringNoise);
    const centerX = bendX * t * t + Math.sin(t * 5 + phase) * height * 0.025 * t;
    const centerZ = bendZ * t * t + Math.cos(t * 4 + phase) * height * 0.02 * t;

    for (let side = 0; side <= sides; side++) {
      const u = side / sides;
      const angle = u * Math.PI * 2;
      const ridge = 1 + 0.16 * Math.sin(angle * 3 + phase + t * 7) + hashNoise(side, ring, seed) * 0.055;
      positions.push(
        centerX + Math.cos(angle) * radius * ridge,
        y,
        centerZ + Math.sin(angle) * radius * ridge
      );
      uvs.push(u, t * 2.5);
    }
  }

  for (let ring = 0; ring < rings; ring++) {
    for (let side = 0; side < sides; side++) {
      const a = ring * (sides + 1) + side;
      const b = a + sides + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Asymmetric displaced flesh mass, suitable for pulsing shader deformation. */
export function fleshGeometry(radius = 1, seed = 1) {
  const rng = new RNG(seed);
  const geometry = new THREE.SphereGeometry(radius, 24, 16);
  const position = geometry.attributes.position;
  const phaseA = rng.range(0, 20);
  const phaseB = rng.range(0, 20);
  const stretch = new THREE.Vector3(rng.range(0.82, 1.28), rng.range(0.72, 1.3), rng.range(0.82, 1.25));

  for (let i = 0; i < position.count; i++) {
    _position.fromBufferAttribute(position, i);
    const n = _position.clone().normalize();
    const lump =
      Math.sin(n.x * 7 + phaseA) * Math.sin(n.y * 8 + phaseB) * 0.1 +
      Math.sin(n.z * 11 + n.x * 5 + phaseB) * 0.065 +
      hashNoise(n.x * 9 + seed, n.y * 9, n.z * 9) * 0.045;
    _position.multiply(stretch).multiplyScalar(1 + lump);
    position.setXYZ(i, _position.x, _position.y, _position.z);
  }

  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Capsule limb with its joint pivot at the origin and its length down -Y. */
export function limbGeometry(length = 1, radius = 0.15) {
  const cylinderLength = Math.max(0.001, length - radius * 2);
  const geometry = new THREE.CapsuleGeometry(radius, cylinderLength, 4, 9);
  geometry.translate(0, -length * 0.5, 0);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const t = clamp(-y / Math.max(length, 0.001), 0, 1);
    const muscle = 1 + Math.sin(t * Math.PI) * 0.12;
    position.setX(i, position.getX(i) * muscle);
    position.setZ(i, position.getZ(i) * muscle);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Batches geometries or {geometry, position, rotation, scale, matrix} entries.
 * Source geometry remains owned by the caller; incompatible extra attributes
 * are deliberately removed so primitives can be mixed freely.
 */
export function mergeStatic(entries) {
  const prepared = [];

  for (const entry of entries || []) {
    if (!entry) continue;
    const source = entry.isBufferGeometry ? entry : entry.geometry;
    if (!source?.isBufferGeometry) continue;

    let geometry = source.clone();
    if (!entry.isBufferGeometry) {
      if (entry.matrix?.isMatrix4) {
        geometry.applyMatrix4(entry.matrix);
      } else {
        vectorFrom(entry.position || [0, 0, 0], _position);
        const rotation = entry.rotation || [0, 0, 0];
        _euler.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0, rotation[3] || 'XYZ');
        _quaternion.setFromEuler(_euler);
        if (typeof entry.scale === 'number') _scale.setScalar(entry.scale);
        else vectorFrom(entry.scale || [1, 1, 1], _scale);
        _matrix.compose(_position, _quaternion, _scale);
        geometry.applyMatrix4(_matrix);
      }
    }

    if (geometry.index) {
      const indexed = geometry;
      geometry = indexed.toNonIndexed();
      indexed.dispose();
    }
    for (const name of Object.keys(geometry.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geometry.deleteAttribute(name);
    }
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    if (!geometry.attributes.uv) {
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2));
    }
    geometry.clearGroups();
    prepared.push(geometry);
  }

  if (!prepared.length) return new THREE.BufferGeometry();
  const merged = mergeGeometries(prepared, false);
  for (const geometry of prepared) geometry.dispose();
  if (!merged) throw new Error('Unable to merge static geometry entries');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export function setShadowRecursive(object, cast = true, receive = true) {
  object.traverse(child => {
    if (child.isMesh || child.isInstancedMesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
  return object;
}