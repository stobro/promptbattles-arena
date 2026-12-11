// ============================================================================
// src/physics/physics.js
// Physics world for Hellforge Station.
//  - Static colliders are AABBs registered by the world builders (addBox).
//    Doors own their collider handles so slabs can lock/unlock dynamically.
//  - Dynamic bodies (player, demons, pickups) register via addBody so radial
//    queries (explosions) can find them. A body is a plain object:
//      { position: Vector3 (feet), velocity: Vector3, radius, height,
//        gravity?, stepUp?, onGround, groundTag, dead? }
//  - moveCapsule(body, dt): axis-separated AABB sweep of an upright capsule
//    (approximated by its bounding box) with automatic step-up for stairs,
//    landing impact reporting and ceiling clamping. Tag-aware so enemies can
//    ask what kind of surface they stand on.
//  - raycast(origin, dir, len): slab-method ray vs every enabled collider,
//    returning the nearest hit { point, normal, dist, collider, tag,
//    climbable } — used by hitscan weapons, decals, imp wall-climbing and
//    explosion floor probes.
//  - overlapSphere(pos, r): bodies within r of a point, with distances —
//    used for splash damage, magnet pickups and melee checks.
//  - sightline(a, b): boolean visibility test for enemy AI.
// ============================================================================

import * as THREE from 'three';

const EPS = 0.001;          // resting gap between capsule and surfaces
const STEP_PROBE = 0.06;    // ground snap probe distance below the feet

function toV(v, out) {
  if (v && v.isVector3) return out.copy(v);
  if (Array.isArray(v)) return out.set(v[0], v[1], v[2]);
  if (v && v.x !== undefined) return out.set(v.x, v.y, v.z);
  return out.set(0, 0, 0);
}

export class Physics {
  constructor() {
    this.colliders = [];
    this.bodies = [];
    // Reused scratch containers so the hot paths allocate nothing.
    this._hits = [];       // blocking set for the axis being resolved
    this._hits2 = [];      // clearance probe inside the step-up test
    this._ro = new THREE.Vector3();
    this._rd = new THREE.Vector3();
  }

  // ------------------------------------------------------------- registry --
  /**
   * Register a static AABB. min/max accept arrays or Vector3. Returns a
   * handle whose .remove() deletes the collider (breakaway walls, gibbed
   * cover) and .setOpen(open) toggles it (door slabs).
   * opts: { climbable (default true for 'wall' tag), door }
   */
  addBox(min, max, tag = 'wall', opts = {}) {
    const c = {
      min: toV(min, new THREE.Vector3()).clone(),
      max: toV(max, new THREE.Vector3()).clone(),
      tag,
      climbable: opts.climbable !== undefined ? opts.climbable : tag === 'wall',
      door: !!opts.door,
      enabled: true,
    };
    c.remove = () => {
      const i = this.colliders.indexOf(c);
      if (i !== -1) this.colliders.splice(i, 1);
      c.enabled = false;
    };
    c.setOpen = (open) => {
      c.enabled = !open;
    };
    this.colliders.push(c);
    return c;
  }

  /** Register a dynamic body for overlapSphere queries. */
  addBody(body) {
    if (!this.bodies.includes(body)) this.bodies.push(body);
  }

  removeBody(body) {
    const i = this.bodies.indexOf(body);
    if (i !== -1) this.bodies.splice(i, 1);
  }

  // -------------------------------------------------------- overlap probes --
  /** Enabled colliders intersecting the capsule box at (px,py,pz). */
  _overlapCapsule(px, py, pz, r, h, out) {
    out.length = 0;
    const minX = px - r, maxX = px + r;
    const minY = py, maxY = py + h;
    const minZ = pz - r, maxZ = pz + r;
    const cols = this.colliders;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (!c.enabled) continue;
      if (c.min.x < maxX && c.max.x > minX &&
          c.min.y < maxY && c.max.y > minY &&
          c.min.z < maxZ && c.max.z > minZ) {
        out.push(c);
      }
    }
    return out;
  }

  /** True when a capsule placed at (x, y, z) touches nothing. */
  capsuleFree(x, y, z, r, h) {
    return this._overlapCapsule(x, y, z, r, h, this._hits2).length === 0;
  }

  // --------------------------------------------------------- step-up test --
  /**
   * Attempt to step onto the obstacle currently blocking horizontal motion.
   * this._hits must hold the blocking colliders. Commits the lift on success.
   */
  _tryStep(body, stepUp) {
    const v = body.velocity;
    if (v.y > 3) return false;    // rising fast: no ledge grabbing mid-jump
    const p = body.position;
    // Highest reachable obstacle top under the step-up limit.
    let top = -Infinity;
    for (const c of this._hits) {
      if (c.max.y > p.y && c.max.y <= p.y + stepUp && c.max.y > top) {
        top = c.max.y;
      }
    }
    if (top === -Infinity) return false;
    // The raised position (full capsule) must be completely free.
    if (!this.capsuleFree(p.x, top + EPS, p.z, body.radius, body.height)) {
      return false;
    }
    p.y = top + EPS;
    if (v.y < 0) v.y = 0;
    return true;
  }

  // -------------------------------------------------------- capsule motion --
  /**
   * Integrate and collide one body for a fixed step. Contract:
   *  - body.gravity (m/s^2) is applied to body.velocity.y when defined and
   *    body.flying is falsy
   *  - body.onGround / groundTag / landImpact (impact speed, 0 if soft)
   *    are refreshed every step for footsteps, landing dips, jump gating
   *  - body.blockedX/Z flag wall contact for the AI (charge impacts)
   */
  moveCapsule(body, dt) {
    const p = body.position;
    const v = body.velocity;
    const r = body.radius;
    const h = body.height;
    const stepUp = body.stepUp ?? 0.55;

    if (body.gravity && !body.flying) v.y -= body.gravity * dt;

    body.landImpact = 0;
    body.blockedX = false;
    body.blockedZ = false;

    // ------------------------------------------------------------ axis X --
    const dx = v.x * dt;
    if (dx !== 0) {
      p.x += dx;
      if (this._overlapCapsule(p.x, p.y, p.z, r, h, this._hits).length) {
        if (!this._tryStep(body, stepUp)) {
          let lim = dx > 0 ? Infinity : -Infinity;
          for (const c of this._hits) {
            if (dx > 0) { if (c.min.x < lim) lim = c.min.x; }
            else { if (c.max.x > lim) lim = c.max.x; }
          }
          p.x = dx > 0 ? lim - r - EPS : lim + r + EPS;
          v.x = 0;
          body.blockedX = true;
        }
      }
    }

    // ------------------------------------------------------------ axis Z --
    const dz = v.z * dt;
    if (dz !== 0) {
      p.z += dz;
      if (this._overlapCapsule(p.x, p.y, p.z, r, h, this._hits).length) {
        if (!this._tryStep(body, stepUp)) {
          let lim = dz > 0 ? Infinity : -Infinity;
          for (const c of this._hits) {
            if (dz > 0) { if (c.min.z < lim) lim = c.min.z; }
            else { if (c.max.z > lim) lim = c.max.z; }
          }
          p.z = dz > 0 ? lim - r - EPS : lim + r + EPS;
          v.z = 0;
          body.blockedZ = true;
        }
      }
    }

    // ------------------------------------------------------------ axis Y --
    const dy = v.y * dt;
    body.onGround = false;
    p.y += dy;
    if (this._overlapCapsule(p.x, p.y, p.z, r, h, this._hits).length) {
      if (dy <= 0) {
        // Landing: settle on the highest surface under the capsule.
        let top = -Infinity;
        let topC = null;
        for (const c of this._hits) {
          if (c.max.y > top) { top = c.max.y; topC = c; }
        }
        p.y = top + EPS;
        if (v.y < -3) body.landImpact = -v.y;   // for camera dip + thud audio
        v.y = 0;
        body.onGround = true;
        body.groundTag = topC ? topC.tag : 'floor';
      } else {
        // Head clamp on the lowest ceiling face.
        let bottom = Infinity;
        for (const c of this._hits) {
          if (c.min.y < bottom) bottom = c.min.y;
        }
        p.y = bottom - h - EPS;
        if (v.y > 0) v.y = 0;
      }
    }

    // Ground snap: while falling gently, glue to surfaces within a few cm
    // so walking down shallow ramps and off step-ups never "hops".
    if (!body.onGround && v.y <= 0.01) {
      if (this._overlapCapsule(p.x, p.y - STEP_PROBE, p.z, r, h, this._hits).length) {
        let top = -Infinity;
        let topC = null;
        for (const c of this._hits) {
          if (c.max.y <= p.y + EPS && c.max.y > top) { top = c.max.y; topC = c; }
        }
        if (topC) {
          p.y = top + EPS;
          v.y = Math.min(v.y, 0);
          body.onGround = true;
          body.groundTag = topC.tag;
        }
      }
    }

    return body;
  }

  // -------------------------------------------------------------- raycast --
  /**
   * Nearest static hit along a ray. origin/dir accept Vector3 or [x,y,z];
   * dir need not be normalised. Returns null or
   * { point: Vector3, normal: Vector3, dist, collider, tag, climbable }.
   * A ray starting inside a collider reports dist 0 with the normal facing
   * back along the ray.
   */
  raycast(origin, dir, len = 100) {
    const o = toV(origin, this._ro);
    const d = toV(dir, this._rd);
    if (d.lengthSq() < 1e-12) return null;
    d.normalize();

    let bestT = len;
    let bestC = null;
    let bestAxis = -1;
    let bestSign = 1;

    const cols = this.colliders;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (!c.enabled) continue;
      let tmin = 0;
      let tmax = bestT;
      let axis = -1;
      let sign = 1;
      let ok = true;
      for (let a = 0; a < 3 && ok; a++) {
        const ov = a === 0 ? o.x : a === 1 ? o.y : o.z;
        const dv = a === 0 ? d.x : a === 1 ? d.y : d.z;
        const mn = a === 0 ? c.min.x : a === 1 ? c.min.y : c.min.z;
        const mx = a === 0 ? c.max.x : a === 1 ? c.max.y : c.max.z;
        if (Math.abs(dv) < 1e-9) {
          if (ov < mn || ov > mx) ok = false;
        } else {
          let t1 = (mn - ov) / dv;
          let t2 = (mx - ov) / dv;
          let s = -1;                    // entering through the min face
          if (t1 > t2) {
            const tt = t1; t1 = t2; t2 = tt;
            s = 1;                        // entering through the max face
          }
          if (t1 > tmin) { tmin = t1; axis = a; sign = s; }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) ok = false;
        }
      }
      if (ok && tmin <= bestT) {
        bestT = tmin;
        bestC = c;
        bestAxis = axis;
        bestSign = sign;
      }
    }

    if (!bestC) return null;

    const point = new THREE.Vector3(
      o.x + d.x * bestT, o.y + d.y * bestT, o.z + d.z * bestT);
    let normal;
    if (bestAxis === -1) {
      // Origin inside the volume: face back along the ray.
      normal = d.clone().negate();
    } else {
      normal = new THREE.Vector3();
      normal.setComponent(bestAxis, bestSign);
    }
    return {
      point,
      normal,
      dist: bestT,
      collider: bestC,
      tag: bestC.tag,
      climbable: bestC.climbable,
    };
  }

  /** Straight-line visibility between two points (enemy AI, director). */
  sightline(a, b) {
    const o = toV(a, this._ro);
    const dv = toV(b, this._rd).sub(o);
    const len = dv.length();
    if (len < 1e-4) return true;
    return this.raycast(o, dv, len) === null;
  }

  // ---------------------------------------------------------- sphere query --
  /**
   * Every registered body whose bounding sphere intersects the query sphere.
   * Returns [{ body, dist }] where dist is surface distance (0 on contact).
   * Explosion splash damage, melee reach and pickup magnets consume this.
   */
  overlapSphere(pos, r) {
    const p = toV(pos, this._ro);
    const out = [];
    const list = this.bodies;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b || b.dead) continue;
      const bp = b.position;
      if (!bp) continue;
      const cy = b.height ? bp.y + b.height * 0.5 : bp.y;
      const dx = bp.x - p.x;
      const dy = cy - p.y;
      const dz = bp.z - p.z;
      const br = b.radius ?? 0.5;
      const centreDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const dist = centreDist - br;
      if (dist <= r) out.push({ body: b, dist: Math.max(0, dist) });
    }
    return out;
  }

  /** Remove every collider and body (full teardown between sessions). */
  clear() {
    this.colliders.length = 0;
    this.bodies.length = 0;
  }
}