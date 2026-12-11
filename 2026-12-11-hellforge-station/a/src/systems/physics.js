import * as THREE from 'three';
import { PLAYER_TUNING } from '../data/tuning.js';
import { clamp } from '../core/math.js';

const COLLISION_EPSILON = 0.0008;
const _delta = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _point = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _centre = new THREE.Vector3();
const _impulse = new THREE.Vector3();
const _min = new THREE.Vector3();
const _max = new THREE.Vector3();

let nextBoxId = 1;
let nextBodyId = 1;

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') {
    return target.set(value.x || 0, value.y || 0, value.z || 0);
  }
  return target.set(0, 0, 0);
}

function copyBox(box) {
  if (box?.isBox3) return box.clone();
  const source = box?.box || box;
  return new THREE.Box3(vector(source.min), vector(source.max));
}

function maskMatches(handle, mask) {
  if (mask === undefined || mask === null || mask === 0xffffffff) return true;
  const layer = handle.meta.layer ?? handle.layer ?? 1;
  if (typeof mask === 'function') return Boolean(mask(handle));
  if (Array.isArray(mask)) return mask.includes(layer) || mask.includes(handle.meta.material);
  return (layer & mask) !== 0;
}

function bodyBounds(body, position, min, max) {
  const radius = body.radius;
  min.set(position.x - radius, position.y, position.z - radius);
  max.set(position.x + radius, position.y + body.height, position.z + radius);
}

function boxesOverlap(min, max, box) {
  return (
    min.x < box.max.x - COLLISION_EPSILON &&
    max.x > box.min.x + COLLISION_EPSILON &&
    min.y < box.max.y - COLLISION_EPSILON &&
    max.y > box.min.y + COLLISION_EPSILON &&
    min.z < box.max.z - COLLISION_EPSILON &&
    max.z > box.min.z + COLLISION_EPSILON
  );
}

function rayAABB(origin, direction, maxDistance, box, expand = 0) {
  let near = 0;
  let far = maxDistance;
  let nearAxis = -1;
  let nearSign = 0;
  let inside = true;

  for (let axis = 0; axis < 3; axis++) {
    const component = axis === 0 ? 'x' : axis === 1 ? 'y' : 'z';
    const o = origin[component];
    const d = direction[component];
    const min = box.min[component] - expand;
    const max = box.max[component] + expand;

    if (o < min || o > max) inside = false;

    if (Math.abs(d) < 1e-10) {
      if (o < min || o > max) return null;
      continue;
    }

    let t1 = (min - o) / d;
    let t2 = (max - o) / d;
    let sign = -1;
    if (t1 > t2) {
      const temporary = t1;
      t1 = t2;
      t2 = temporary;
      sign = 1;
    }

    if (t1 > near) {
      near = t1;
      nearAxis = axis;
      nearSign = sign;
    }
    far = Math.min(far, t2);
    if (near > far) return null;
  }

  if (far < 0 || near > maxDistance) return null;
  if (inside && nearAxis < 0) return null;
  if (near < 0) return null;

  const normal = new THREE.Vector3();
  if (nearAxis >= 0) {
    normal.setComponent(nearAxis, nearSign);
  } else {
    let largest = 0;
    const inverse = direction.clone().multiplyScalar(-1);
    for (let axis = 0; axis < 3; axis++) {
      const value = Math.abs(inverse.getComponent(axis));
      if (value > largest) {
        largest = value;
        normal.set(0, 0, 0);
        normal.setComponent(axis, Math.sign(inverse.getComponent(axis)) || 1);
      }
    }
  }

  return { distance: near, normal };
}

export function makePlayerBody(position) {
  const p = vector(position);
  return {
    id: `body_${nextBodyId++}`,
    type: 'capsule',
    position: p,
    previousPosition: p.clone(),
    renderPosition: p.clone(),
    velocity: new THREE.Vector3(),
    radius: PLAYER_TUNING.radius,
    height: PLAYER_TUNING.height,
    stepHeight: PLAYER_TUNING.stepHeight,
    maxSlope: PLAYER_TUNING.maxSlope,
    mass: 1,
    grounded: false,
    wasGrounded: false,
    groundNormal: new THREE.Vector3(0, 1, 0),
    groundHandle: null,
    groundVelocity: new THREE.Vector3(),
    collisions: [],
    collisionCount: 0,
    allowStep: true,
    groundSnap: 0.09,
    explosionScale: 1,
    active: true,
    inLava: null
  };
}

export function makeProjectileBody(position, radius = 0.12) {
  const p = vector(position);
  return {
    id: `body_${nextBodyId++}`,
    type: 'sphere',
    position: p,
    previousPosition: p.clone(),
    renderPosition: p.clone(),
    velocity: new THREE.Vector3(),
    radius,
    height: radius * 2,
    mass: Math.max(0.05, radius),
    grounded: false,
    collision: null,
    collisions: [],
    active: true,
    explosionScale: 0,
    mask: 0xffffffff
  };
}

export class PhysicsWorld {
  constructor(level) {
    this.level = level?.data || level?.level || level || {};
    this.boxes = [];
    this.boxById = new Map();
    this.bodies = new Set();
    this.lavaVolumes = this.level.lava || this.level.lavaVolumes || [];
    this.gravity = vector(this.level.gravity || [0, -PLAYER_TUNING.gravity, 0]);
    this.killY = this.level.killY ?? -12;
    this.time = 0;
    this.raycastResult = null;
  }

  addBox(box, meta = {}) {
    const bounds = copyBox(box);
    if (bounds.isEmpty()) throw new Error('Cannot add an empty physics box');
    const id = meta.id || `collision_${nextBoxId++}`;
    const handle = {
      id,
      box: bounds,
      min: bounds.min,
      max: bounds.max,
      meta: {
        solid: true,
        layer: 1,
        ...meta
      },
      enabled: meta.enabled !== false,
      dynamic: Boolean(meta.dynamic),
      initialBox: bounds.clone(),
      initialEnabled: meta.initiallyEnabled ?? meta.enabled !== false,
      velocity: vector(meta.velocity)
    };
    this.boxes.push(handle);
    this.boxById.set(id, handle);
    return handle;
  }

  updateBox(handle, min, max) {
    if (!handle) return null;
    if (min?.isBox3) {
      handle.box.copy(min);
    } else if (max !== undefined) {
      handle.box.min.copy(vector(min));
      handle.box.max.copy(vector(max));
    } else if (min?.min && min?.max) {
      handle.box.min.copy(vector(min.min));
      handle.box.max.copy(vector(min.max));
    } else {
      handle.box.copy(vector(min));
    }
    handle.boxByIdNeedsUpdate = false;
    return handle;
  }

  translateBox(handle, offset) {
    if (!handle) return;
    handle.box.translate(vector(offset, _delta));
  }

  setBoxEnabled(handle, enabled) {
    if (handle) handle.enabled = Boolean(enabled);
  }

  removeBox(handleOrId) {
    const handle = typeof handleOrId === 'string'
      ? this.boxById.get(handleOrId)
      : handleOrId?.handle || handleOrId;
    if (!handle) return false;
    const index = this.boxes.indexOf(handle);
    if (index >= 0) this.boxes.splice(index, 1);
    this.boxById.delete(handle.id);
    return index >= 0;
  }

  getBox(id) {
    return this.boxById.get(id) || null;
  }

  registerBody(body) {
    if (body) this.bodies.add(body);
    return body;
  }

  unregisterBody(body) {
    this.bodies.delete(body);
  }

  queryCapsule(position, radius, height, mask = 0xffffffff, ignore = null) {
    _min.set(position.x - radius, position.y, position.z - radius);
    _max.set(position.x + radius, position.y + height, position.z + radius);
    const hits = [];
    for (const handle of this.boxes) {
      if (!handle.enabled || handle === ignore || handle.meta.solid === false) continue;
      if (!maskMatches(handle, mask)) continue;
      if (boxesOverlap(_min, _max, handle.box)) hits.push(handle);
    }
    return hits;
  }

  pushCollision(body, handle, normal) {
    if (!body.collisions) body.collisions = [];
    if (body.collisions.length < 24) {
      body.collisions.push({
        handle,
        id: handle.id,
        meta: handle.meta,
        normal: normal.clone()
      });
    }
    body.collisionCount++;
  }

  canOccupy(body, position, ignore = null) {
    bodyBounds(body, position, _min, _max);
    for (const handle of this.boxes) {
      if (!handle.enabled || handle === ignore || handle.meta.solid === false) continue;
      if (!maskMatches(handle, body.mask)) continue;
      if (boxesOverlap(_min, _max, handle.box)) return false;
    }
    return true;
  }

  moveCapsuleAxis(body, axis, amount) {
    if (Math.abs(amount) < 1e-10) return;
    body.position[axis] += amount;

    for (let iteration = 0; iteration < 4; iteration++) {
      bodyBounds(body, body.position, _min, _max);
      const collisions = [];
      for (const handle of this.boxes) {
        if (!handle.enabled || handle.meta.solid === false || !maskMatches(handle, body.mask)) continue;
        if (boxesOverlap(_min, _max, handle.box)) collisions.push(handle);
      }
      if (!collisions.length) return;

      if ((axis === 'x' || axis === 'z') && body.allowStep !== false) {
        let stepHandle = null;
        let stepHeight = Infinity;
        const mayStep = body.wasGrounded || body.grounded || body.position.y - body.previousPosition.y < 0.02;
        if (mayStep && body.velocity.y <= 4) {
          for (const handle of collisions) {
            const rise = handle.box.max.y - body.position.y;
            if (
              rise > 0.005 &&
              rise <= (body.stepHeight ?? PLAYER_TUNING.stepHeight) + COLLISION_EPSILON &&
              rise < stepHeight
            ) {
              stepHeight = rise;
              stepHandle = handle;
            }
          }
        }

        if (stepHandle) {
          const stepped = body.position.clone();
          stepped.y = stepHandle.box.max.y + COLLISION_EPSILON * 2;
          if (this.canOccupy(body, stepped)) {
            body.position.copy(stepped);
            body.grounded = true;
            body.groundHandle = stepHandle;
            body.groundNormal.set(0, 1, 0);
            this.pushCollision(body, stepHandle, body.groundNormal);
            continue;
          }
        }
      }

      let resolved = false;
      if (axis === 'y') {
        if (amount < 0) {
          let highest = -Infinity;
          let ground = null;
          for (const handle of collisions) {
            if (handle.box.max.y > highest) {
              highest = handle.box.max.y;
              ground = handle;
            }
          }
          body.position.y = highest + COLLISION_EPSILON;
          body.velocity.y = Math.max(0, body.velocity.y);
          body.grounded = true;
          body.groundHandle = ground;
          body.groundNormal.set(0, 1, 0);
          this.pushCollision(body, ground, body.groundNormal);
          resolved = true;
        } else {
          let lowest = Infinity;
          let ceiling = null;
          for (const handle of collisions) {
            if (handle.box.min.y < lowest) {
              lowest = handle.box.min.y;
              ceiling = handle;
            }
          }
          body.position.y = lowest - body.height - COLLISION_EPSILON;
          body.velocity.y = Math.min(0, body.velocity.y);
          _normal.set(0, -1, 0);
          this.pushCollision(body, ceiling, _normal);
          resolved = true;
        }
      } else {
        const sign = Math.sign(amount);
        let boundary = sign > 0 ? Infinity : -Infinity;
        let hit = collisions[0];

        for (const handle of collisions) {
          const candidate = sign > 0
            ? handle.box.min[axis] - body.radius
            : handle.box.max[axis] + body.radius;
          if ((sign > 0 && candidate < boundary) || (sign < 0 && candidate > boundary)) {
            boundary = candidate;
            hit = handle;
          }
        }

        body.position[axis] = boundary - sign * COLLISION_EPSILON;
        body.velocity[axis] = 0;
        _normal.set(0, 0, 0);
        _normal[axis] = -sign;
        this.pushCollision(body, hit, _normal);
        resolved = true;
      }

      if (!resolved) return;
    }
  }

  moveCapsule(body, delta, dt = 1 / 60) {
    if (!body || body.active === false) return body;
    this.registerBody(body);
    vector(delta, _delta);
    body.previousPosition.copy(body.position);
    body.wasGrounded = body.grounded;
    body.grounded = false;
    body.groundHandle = null;
    body.collisions = [];
    body.collisionCount = 0;

    const distance = _delta.length();
    const maxStep = Math.max(0.09, body.radius * 0.42);
    const steps = clamp(Math.ceil(distance / maxStep), 1, 64);
    _delta.multiplyScalar(1 / steps);

    for (let step = 0; step < steps; step++) {
      this.moveCapsuleAxis(body, 'x', _delta.x);
      this.moveCapsuleAxis(body, 'z', _delta.z);
      this.moveCapsuleAxis(body, 'y', _delta.y);
    }

    if (!body.grounded && body.velocity.y <= 0.1) {
      let highest = -Infinity;
      let ground = null;
      const snap = body.groundSnap ?? 0.09;
      const radius = body.radius * 0.93;

      for (const handle of this.boxes) {
        if (!handle.enabled || handle.meta.solid === false || !maskMatches(handle, body.mask)) continue;
        const box = handle.box;
        if (
          body.position.x + radius <= box.min.x ||
          body.position.x - radius >= box.max.x ||
          body.position.z + radius <= box.min.z ||
          body.position.z - radius >= box.max.z
        ) continue;

        const difference = body.position.y - box.max.y;
        if (difference >= -0.025 && difference <= snap && box.max.y > highest) {
          highest = box.max.y;
          ground = handle;
        }
      }

      if (ground) {
        body.position.y = highest + COLLISION_EPSILON;
        body.grounded = true;
        body.groundHandle = ground;
        body.groundNormal.set(0, 1, 0);
        if (body.velocity.y < 0) body.velocity.y = 0;
      }
    }

    if (body.groundHandle?.dynamic) {
      body.groundVelocity.copy(body.groundHandle.velocity || _origin.set(0, 0, 0));
    } else {
      body.groundVelocity.set(0, 0, 0);
    }

    body.inLava = this.isInLava(body.position);
    body.justLanded = !body.wasGrounded && body.grounded;
    body.justLeftGround = body.wasGrounded && !body.grounded;
    body.lastDelta = _delta.clone().multiplyScalar(steps);
    body.lastDt = dt;
    return body;
  }

  moveSphere(body, delta, dt = 1 / 60) {
    if (!body || body.active === false) return null;
    this.registerBody(body);
    vector(delta, _delta);
    body.previousPosition.copy(body.position);
    body.collision = null;
    body.collisions = [];

    const distance = _delta.length();
    if (distance < 1e-10) return null;
    _direction.copy(_delta).multiplyScalar(1 / distance);

    let nearest = null;
    let nearestHandle = null;

    for (const handle of this.boxes) {
      if (!handle.enabled || handle.meta.solid === false || !maskMatches(handle, body.mask)) continue;
      const result = rayAABB(body.position, _direction, distance, handle.box, body.radius);
      if (result && (!nearest || result.distance < nearest.distance)) {
        nearest = result;
        nearestHandle = handle;
      }
    }

    if (!nearest) {
      body.position.addScaledVector(_direction, distance);
      return null;
    }

    const travel = Math.max(0, nearest.distance - COLLISION_EPSILON * 2);
    body.position.addScaledVector(_direction, travel);
    const centreContact = body.position.clone().addScaledVector(_direction, nearest.distance - travel);
    const surfacePoint = centreContact.clone().addScaledVector(nearest.normal, -body.radius);
    const hit = {
      id: nearestHandle.id,
      handle: nearestHandle,
      box: nearestHandle.box,
      meta: nearestHandle.meta,
      point: surfacePoint,
      centre: centreContact,
      normal: nearest.normal.clone(),
      distance: nearest.distance,
      body,
      dt
    };
    body.collision = hit;
    body.collisions.push(hit);
    return hit;
  }

  raycast(origin, direction, maxDistance = 250, mask = 0xffffffff) {
    vector(origin, _origin);
    vector(direction, _direction);
    if (_direction.lengthSq() < 1e-12) return null;
    _direction.normalize();
    maxDistance = Math.min(1000, Math.max(0, maxDistance));

    let nearest = null;
    let nearestHandle = null;

    for (const handle of this.boxes) {
      if (!handle.enabled || handle.meta.solid === false || handle.meta.raycast === false) continue;
      if (!maskMatches(handle, mask)) continue;
      const result = rayAABB(_origin, _direction, maxDistance, handle.box);
      if (result && (!nearest || result.distance < nearest.distance)) {
        nearest = result;
        nearestHandle = handle;
      }
    }

    if (!nearest) return null;
    _point.copy(_origin).addScaledVector(_direction, nearest.distance);
    _normal.copy(nearest.normal);
    this.raycastResult = {
      point: _point.clone(),
      normal: _normal.clone(),
      distance: nearest.distance,
      id: nearestHandle.id,
      handle: nearestHandle,
      box: nearestHandle.box,
      meta: nearestHandle.meta,
      material: nearestHandle.meta.material,
      roomId: nearestHandle.meta.roomId
    };
    return this.raycastResult;
  }

  applyExplosion(position, radius, force) {
    vector(position, _origin);
    const affected = [];

    for (const body of this.bodies) {
      if (!body || body.active === false || body.explosionScale === 0) continue;
      _centre.copy(body.position);
      if (body.type === 'capsule') _centre.y += body.height * 0.48;
      const distance = _centre.distanceTo(_origin);
      if (distance > radius) continue;

      const falloff = Math.pow(clamp(1 - distance / Math.max(radius, 0.001), 0, 1), 0.65);
      _impulse.subVectors(_centre, _origin);
      if (_impulse.lengthSq() < 0.001) _impulse.set(0, 1, 0);
      else _impulse.normalize();
      _impulse.y += 0.22;
      _impulse.normalize();
      _impulse.multiplyScalar(
        force * falloff * (body.explosionScale ?? 1) / Math.max(0.1, body.mass || 1)
      );

      body.velocity.add(_impulse);
      body.grounded = false;
      if (typeof body.onExplosion === 'function') body.onExplosion(_impulse, _origin, radius);
      affected.push({
        body,
        impulse: _impulse.clone(),
        distance,
        falloff
      });
    }

    return affected;
  }

  isInLava(position) {
    const p = position?.isVector3 ? position : vector(position, _point);
    for (const lava of this.lavaVolumes) {
      if (
        p.x >= lava.min[0] &&
        p.x <= lava.max[0] &&
        p.z >= lava.min[2] &&
        p.z <= lava.max[2] &&
        p.y <= lava.surfaceY + 0.34 &&
        p.y >= lava.min[1] - 0.6
      ) {
        return lava;
      }
    }
    return null;
  }

  overlapsSphere(position, radius, mask = 0xffffffff) {
    vector(position, _origin);
    for (const handle of this.boxes) {
      if (!handle.enabled || handle.meta.solid === false || !maskMatches(handle, mask)) continue;
      const box = handle.box;
      const x = clamp(_origin.x, box.min.x, box.max.x);
      const y = clamp(_origin.y, box.min.y, box.max.y);
      const z = clamp(_origin.z, box.min.z, box.max.z);
      const distanceSquared =
        (_origin.x - x) ** 2 +
        (_origin.y - y) ** 2 +
        (_origin.z - z) ** 2;
      if (distanceSquared < radius * radius) return handle;
    }
    return null;
  }

  reset() {
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const handle = this.boxes[i];
      if (handle.meta.transient) {
        this.removeBox(handle);
        continue;
      }
      handle.box.copy(handle.initialBox);
      handle.enabled = handle.initialEnabled;
      handle.velocity.set(0, 0, 0);
    }

    for (const body of this.bodies) {
      body.velocity?.set(0, 0, 0);
      body.collision = null;
      body.collisions = [];
      body.grounded = false;
      body.groundHandle = null;
    }
    this.raycastResult = null;
    this.time = 0;
  }

  clear() {
    this.boxes.length = 0;
    this.boxById.clear();
    this.bodies.clear();
    this.raycastResult = null;
  }
}