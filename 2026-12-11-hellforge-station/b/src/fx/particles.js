// ============================================================================
// src/fx/particles.js
// Heavy particle system. Three storage strategies, chosen per particle type:
//  - GPU point sprites in two pools: ADDITIVE (sparks, embers, plasma trails)
//    and ALPHA-BLENDED (smoke, blood mist). Custom shader with per-particle
//    size + RGBA so brightness, growth and fade are all per-particle. Point
//    sizes follow true perspective (aSize scales with 1/distance) and are
//    CLAMPED per pool in the shader: without the distance-proportional
//    scaling every particle pinned to the pixel cap and drifted embers
//    rendered as giant soft bokeh discs across the frame; with it, near
//    sparks stay readable glints and distant embers shrink to cinders.
//  - InstancedMesh pool for shell casings (brass cylinders with real bounce,
//    spin and a short metallic ring when they settle).
//  - InstancedMesh pool for debris chunks (angular rock/metal shards that
//    tumble, bounce and rest).
// Per-type velocity / gravity / drag / colour / size curves live in TYPES.
// EVERY burst count is hard-capped (40): no caller — however extreme its
// damage math — can flood a pool in a single frame.
// All randomness uses the shared helpers from core/loop.js.
// clear() fully wipes every pool INCLUDING the instanced matrices, so a tour
// loop reset never leaves casings or debris frozen mid-air.
// ============================================================================

import * as THREE from 'three';
import { rand, randRange, TAU, randomDir, clamp } from '../core/loop.js';
import { TUNING, COLORS } from '../data/tuning.js';

// Hard cap on particles emitted per spawn() burst.
const MAX_BURST = 40;

// ----------------------------------------------------------- sprite texture
/** Radial soft disc used by every point-sprite particle. */
function makeSpriteTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.28)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

// --------------------------------------------------------- point pool shader
// Point size is perspective-correct (aSize * uScale / view distance) with a
// per-pool pixel cap uCap and a minimum perspective distance: near sparks
// stay small glints, far embers shrink away — never uniform bokeh discs.
const POINT_VERT = /* glsl */`
attribute float aSize;
attribute vec4 aColor;
uniform float uScale;
uniform float uCap;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(aSize * uScale / max(0.8, -mv.z), uCap);
  gl_Position = projectionMatrix * mv;
}`;

const POINT_FRAG = /* glsl */`
uniform sampler2D uMap;
varying vec4 vColor;
void main() {
  float a = texture2D(uMap, gl_PointCoord).a;
  if (a * vColor.a < 0.012) discard;
  gl_FragColor = vec4(vColor.rgb * a, vColor.a * a);
}`;

/**
 * One pool of up to `count` point-sprite particles sharing a single draw
 * call. CPU integrates; GPU just draws. Dead particles get aSize = 0.
 * cap: maximum on-screen point size in pixels for this pool.
 */
class PointPool {
  constructor(scene, count, additive, spriteTex, cap) {
    this.count = count;
    this.cursor = 0;

    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.col = new Float32Array(count * 4);
    this.size = new Float32Array(count);
    this.sizeVel = new Float32Array(count);   // px/s growth (smoke swells)
    this.life = new Float32Array(count);
    this.maxLife = new Float32Array(count);
    this.grav = new Float32Array(count);
    this.drag = new Float32Array(count);
    this.baseA = new Float32Array(count);

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

    this.uniforms = {
      uMap: { value: spriteTex },
      uScale: { value: 16 },
      uCap: { value: cap },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    scene.add(this.points);
    this.geo = g;
    this._dir = [0, 0, 0];
  }

  /** Find a slot: prefer a dead particle at/after the cursor, else steal. */
  _slot() {
    for (let n = 0; n < this.count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.count;
      if (this.life[i] <= 0) return i;
    }
    return this.cursor; // pool exhausted: recycle oldest-ish
  }

  /**
   * Emit one particle. props:
   * { vel:[3], color: THREE.Color|[r,g,b], alpha, size, sizeVel, life,
   *   gravity, drag }
   */
  emit(x, y, z, props) {
    const i = this._slot();
    const i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    const v = props.vel;
    this.vel[i3] = v[0]; this.vel[i3 + 1] = v[1]; this.vel[i3 + 2] = v[2];
    const c = props.color;
    if (c && c.r !== undefined) {
      this.col[i4] = c.r; this.col[i4 + 1] = c.g; this.col[i4 + 2] = c.b;
    } else {
      this.col[i4] = c[0]; this.col[i4 + 1] = c[1]; this.col[i4 + 2] = c[2];
    }
    const a = props.alpha ?? 1;
    this.col[i4 + 3] = a;
    this.baseA[i] = a;
    this.size[i] = props.size ?? 6;
    this.sizeVel[i] = props.sizeVel ?? 0;
    this.life[i] = props.life ?? 1;
    this.maxLife[i] = this.life[i];
    this.grav[i] = props.gravity ?? 0;
    this.drag[i] = props.drag ?? 0;
    return i;
  }

  update(dt) {
    // Perspective scale for point sizes: a particle of size s reads as
    // roughly s pixels at ~10 m and grows/shrinks with 1/distance from
    // there. (The old 0.62 factor made virtually every particle slam into
    // the pixel cap, rendering embers as huge washed bokeh discs.)
    const dpr = window.devicePixelRatio || 1;
    this.uniforms.uScale.value = window.innerHeight * dpr * 0.0072;

    const { pos, vel, col, size, sizeVel, life, maxLife, grav, drag, baseA } = this;
    for (let i = 0; i < this.count; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) {
        size[i] = 0;
        col[i * 4 + 3] = 0;
        continue;
      }
      const i3 = i * 3;
      // Integrate.
      vel[i3 + 1] -= grav[i] * dt;
      const dampF = Math.max(0, 1 - drag[i] * dt);
      vel[i3] *= dampF; vel[i3 + 1] *= dampF; vel[i3 + 2] *= dampF;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      // Swell / shrink and fade over remaining life.
      size[i] = Math.max(0.5, size[i] + sizeVel[i] * dt);
      const f = life[i] / maxLife[i];
      // Ease-out alpha: bright birth, soft tail.
      col[i * 4 + 3] = baseA[i] * Math.min(1, f * 2.4) * f;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
  }
}

// ------------------------------------------------------ instanced mesh pools
/**
 * Tumbling solid bits (casings, debris). CPU-simulated gravity, floor bounce
 * with restitution and angular velocity; matrices written per frame.
 */
class InstancedPool {
  constructor(scene, geometry, material, count) {
    this.count = count;
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);

    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.rot = new Float32Array(count * 3);      // euler spin angles
    this.spin = new Float32Array(count * 3);     // rad/s
    this.life = new Float32Array(count);
    this.floor = new Float32Array(count);
    this.rest = new Float32Array(count);
    this.scale = new Float32Array(count);
    this.cursor = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this.onBounce = null;      // callback(x, y, z, speed) per first bounce
    this.bounced = new Uint8Array(count);
    // Hide everything initially.
    this._s.set(0, 0, 0);
    this._m.compose(this._v, this._q, this._s);
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, this._m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  _slot() {
    for (let n = 0; n < this.count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.count;
      if (this.life[i] <= 0) return i;
    }
    return this.cursor;
  }

  emit(x, y, z, props) {
    const i = this._slot();
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    const v = props.vel;
    this.vel[i3] = v[0]; this.vel[i3 + 1] = v[1]; this.vel[i3 + 2] = v[2];
    this.rot[i3] = rand() * TAU; this.rot[i3 + 1] = rand() * TAU;
    this.rot[i3 + 2] = rand() * TAU;
    const s = props.spin ?? 14;
    this.spin[i3] = randRange(-s, s);
    this.spin[i3 + 1] = randRange(-s, s);
    this.spin[i3 + 2] = randRange(-s, s);
    this.life[i] = props.life ?? 3;
    this.floor[i] = props.floor ?? 0;
    this.rest[i] = props.restitution ?? TUNING.fx.casingBounce;
    this.scale[i] = props.scale ?? 1;
    this.bounced[i] = 0;
    return i;
  }

  update(dt) {
    const g = TUNING.fx.gibGravity;
    const { pos, vel, rot, spin, life, floor, rest, scale, bounced } = this;
    let dirty = false;
    for (let i = 0; i < this.count; i++) {
      if (life[i] <= 0) continue;
      dirty = true;
      life[i] -= dt;
      const i3 = i * 3;
      if (life[i] <= 0) {
        this._s.set(0, 0, 0);
        this._m.compose(this._v, this._q, this._s);
        this.mesh.setMatrixAt(i, this._m);
        continue;
      }
      vel[i3 + 1] -= g * dt;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      rot[i3] += spin[i3] * dt;
      rot[i3 + 1] += spin[i3 + 1] * dt;
      rot[i3 + 2] += spin[i3 + 2] * dt;
      // Floor bounce with restitution + friction.
      if (pos[i3 + 1] < floor[i] + 0.03 && vel[i3 + 1] < 0) {
        const speed = Math.abs(vel[i3 + 1]);
        pos[i3 + 1] = floor[i] + 0.03;
        vel[i3 + 1] = speed * rest[i];
        vel[i3] *= 0.6; vel[i3 + 2] *= 0.6;
        spin[i3] *= 0.5; spin[i3 + 1] *= 0.5; spin[i3 + 2] *= 0.5;
        if (!bounced[i]) {
          bounced[i] = 1;
          if (this.onBounce && speed > 1.2) {
            this.onBounce(pos[i3], pos[i3 + 1], pos[i3 + 2], speed, i);
          }
        }
      }
      // Shrink out over the last 0.5 s.
      let sc = scale[i];
      if (life[i] < 0.5) sc *= Math.max(0, life[i] / 0.5);
      this._e.set(rot[i3], rot[i3 + 1], rot[i3 + 2]);
      this._q.setFromEuler(this._e);
      this._v.set(pos[i3], pos[i3 + 1], pos[i3 + 2]);
      this._s.set(sc, sc, sc);
      this._m.compose(this._v, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Hide every instance immediately (full wipes). */
  hideAll() {
    this.life.fill(0);
    this._s.set(0, 0, 0);
    this._v.set(0, 0, 0);
    this._m.compose(this._v, this._q, this._s);
    for (let i = 0; i < this.count; i++) this.mesh.setMatrixAt(i, this._m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// -------------------------------------------------------------- type curves
// Base emission parameters per type; spawn() merges opts over these.
const TYPES = {
  spark: {
    pool: 'add',
    color: [1.6, 0.9, 0.35],       // HDR-ish additive brightness
    alpha: 1, size: 6, sizeVel: -3,
    life: [0.25, 0.7], gravity: 12, drag: 1.6,
    speed: [6, 15],
  },
  ember: {
    pool: 'add',
    color: [1.5, 0.55, 0.12],
    alpha: 0.7, size: 3, sizeVel: -0.4,
    life: [0.9, 2.0], gravity: -0.7, drag: 0.8,   // embers rise and drift
    speed: [0.4, 2.2],
  },
  smoke: {
    pool: 'alpha',
    color: [0.16, 0.14, 0.13],
    alpha: 0.34, size: 22, sizeVel: 26,          // puffs swell as they age
    life: [0.9, 1.9], gravity: -1.6, drag: 1.2,
    speed: [0.6, 2.4],
  },
  blood: {
    pool: 'alpha',
    color: [0.55, 0.05, 0.03],    // bright arterial red so gore reads
    alpha: 0.72, size: 13, sizeVel: 9,
    life: [0.45, 1.1], gravity: 9, drag: 2.4,
    speed: [2, 8],
  },
  plasmaTrail: {
    pool: 'add',
    color: [0.45, 1.7, 0.75],
    alpha: 0.9, size: 8, sizeVel: -14,
    life: [0.14, 0.3], gravity: 0, drag: 3.5,
    speed: [0.1, 0.8],
  },
};

// -------------------------------------------------------------- particles --
export class Particles {
  constructor(scene) {
    this.spriteTex = makeSpriteTexture();
    // Pixel caps per pool: additive glints stay small and crisp; alpha puffs
    // (smoke, blood mist) may grow larger since they are soft-edged.
    this.add = new PointPool(scene, 2048, true, this.spriteTex, 30);
    this.alpha = new PointPool(scene, 1024, false, this.spriteTex, 90);

    // ---------------------------------------------------- shell casings ----
    const casingGeo = new THREE.CylinderGeometry(0.016, 0.019, 0.058, 6);
    const casingMat = new THREE.MeshStandardMaterial({
      color: 0xc79145, metalness: 0.9, roughness: 0.32,
      emissive: 0x2a1a06, emissiveIntensity: 0.4,
    });
    this.casings = new InstancedPool(scene, casingGeo, casingMat, 48);

    // -------------------------------------------------------- debris ------
    const debrisGeo = new THREE.BoxGeometry(0.09, 0.07, 0.11);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x4a4440, metalness: 0.35, roughness: 0.85,
    });
    this.debris = new InstancedPool(scene, debrisGeo, debrisMat, 72);

    // Ambient ember accumulator (emberAmbientRate near the camera).
    this._emberCarry = 0;
    this._tmpColor = new THREE.Color();
    this._dir = [0, 0, 0];
    this._vel = [0, 0, 0];
  }

  // ------------------------------------------------------------ dispatch --
  /**
   * Spawn particles of `type` at world pos [x,y,z] (or THREE.Vector3).
   * opts (all optional, defaults per type):
   *  count      number of particles (hard-capped at MAX_BURST)
   *  dir        [3] base direction (unit-ish); spread randomises around it
   *  spread     radians of cone spread around dir (default pi = sphere)
   *  speed      [min,max] speed range
   *  speedBoost flat addition to speed
   *  color      override [r,g,b]
   *  size       base size override
   *  life       [min,max] life override
   *  floor      floor y for bouncing types
   *  gravity    gravity override
   */
  spawn(type, pos, opts = {}) {
    const x = pos.x !== undefined ? pos.x : pos[0];
    const y = pos.y !== undefined ? pos.y : pos[1];
    const z = pos.z !== undefined ? pos.z : pos[2];

    switch (type) {
      case 'spark': return this._pointBurst(this.add, TYPES.spark, x, y, z, opts);
      case 'ember': return this._pointBurst(this.add, TYPES.ember, x, y, z, opts);
      case 'smoke': return this._pointBurst(this.alpha, TYPES.smoke, x, y, z, opts);
      case 'blood': return this._pointBurst(this.alpha, TYPES.blood, x, y, z, opts);
      case 'plasmaTrail': return this._pointBurst(this.add, TYPES.plasmaTrail, x, y, z, opts);
      case 'casing': {
        const count = Math.min(MAX_BURST, opts.count ?? 1);
        const dir = opts.dir ?? [0, 1, 0];
        for (let n = 0; n < count; n++) {
          this._scatterVel(dir, opts.spread ?? 1.1, opts.speed ?? [2.4, 4.2], 0);
          // Casings pop up and to the side of the shooter.
          this.casings.emit(
            x + randRange(-0.05, 0.05), y, z + randRange(-0.05, 0.05),
            {
              vel: [this._vel[0], this._vel[1], this._vel[2]],
              spin: 26, life: randRange(2.8, 4.4),
              floor: opts.floor ?? 0,
              restitution: TUNING.fx.casingBounce,
              scale: randRange(0.85, 1.15),
            });
        }
        return;
      }
      case 'debris': {
        const count = Math.min(MAX_BURST, opts.count ?? 8);
        const dir = opts.dir ?? [0, 1, 0];
        for (let n = 0; n < count; n++) {
          this._scatterVel(dir, opts.spread ?? Math.PI, opts.speed ?? [3, 9], 0);
          this.debris.emit(x, y, z, {
            vel: [this._vel[0], this._vel[1], this._vel[2]],
            spin: 16,
            life: randRange(2.2, 4.0),
            floor: opts.floor ?? 0,
            restitution: 0.3,
            scale: randRange(0.6, 1.6),
          });
        }
        return;
      }
      default:
        console.warn('[Particles] unknown type "' + type + '"');
    }
  }

  // -------------------------------------------------------- point bursts --
  _pointBurst(pool, def, x, y, z, opts) {
    // Hard cap: no single burst may ask the pool for more than MAX_BURST
    // particles, whatever the caller's damage math produced.
    const count = Math.min(MAX_BURST, opts.count ?? 6);
    const spread = opts.spread ?? Math.PI;
    const speed = opts.speed ?? def.speed;
    const dir = opts.dir ?? null;
    const lifeRange = opts.life ?? def.life;
    const colorArr = opts.color ?? def.color;

    for (let n = 0; n < count; n++) {
      if (dir) {
        this._scatterVel(dir, spread, speed, opts.speedBoost ?? 0);
      } else {
        // Uniform random direction when no base dir is given.
        randomDir(this._dir);
        const sp = randRange(speed[0], speed[1]) + (opts.speedBoost ?? 0);
        this._vel[0] = this._dir[0] * sp;
        this._vel[1] = this._dir[1] * sp;
        this._vel[2] = this._dir[2] * sp;
      }
      const c = colorArr;
      const vary = 0.85 + rand() * 0.3;
      const props = {
        vel: [this._vel[0], this._vel[1], this._vel[2]],
        color: [c[0] * vary, c[1] * vary, c[2] * vary],
        alpha: (opts.alpha ?? def.alpha) * randRange(0.7, 1),
        size: (opts.size ?? def.size) * randRange(0.7, 1.35),
        sizeVel: def.sizeVel,
        life: randRange(lifeRange[0], lifeRange[1]),
        gravity: opts.gravity ?? def.gravity,
        drag: def.drag,
      };
      pool.emit(
        x + randRange(-0.03, 0.03),
        y + randRange(-0.03, 0.03),
        z + randRange(-0.03, 0.03),
        props);
    }
  }

  /** Randomise this._vel around a base direction inside a spread cone. */
  _scatterVel(dir, spread, speedRange, boost) {
    const d = this._dir;
    // Normalise the base dir.
    let len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    d[0] = dir[0] / len; d[1] = dir[1] / len; d[2] = dir[2] / len;
    // Random point on a sphere, biased towards the base dir by spread.
    randomDir(this._vel);
    // Cone blend: interpolate between random sphere and base dir.
    const k = clamp(1 - spread / Math.PI, 0, 1);   // 0 = full sphere, 1 = laser
    let vx = this._vel[0] * (1 - k) + d[0] * k;
    let vy = this._vel[1] * (1 - k) + d[1] * k;
    let vz = this._vel[2] * (1 - k) + d[2] * k;
    len = Math.hypot(vx, vy, vz) || 1;
    const sp = randRange(speedRange[0], speedRange[1]) + boost;
    this._vel[0] = (vx / len) * sp;
    this._vel[1] = (vy / len) * sp;
    this._vel[2] = (vz / len) * sp;
  }

  // ------------------------------------------------------- ambient embers --
  /**
   * Keep a cloud of drifting embers alive around a point (the camera).
   * Emits at TUNING.fx.emberAmbientRate per second inside a box around it,
   * always at least MIN_EMBER_DIST metres clear of the lens, with small dim
   * sprites so the drifting cloud reads as distant cinders — never as
   * screen-filling bokeh discs in the player's face.
   */
  ambientEmbers(center, dt, rate = TUNING.fx.emberAmbientRate) {
    const MIN_EMBER_DIST = 4.5;
    this._emberCarry += dt * rate;
    while (this._emberCarry >= 1) {
      this._emberCarry -= 1;
      let ox = randRange(-12, 12);
      let oz = randRange(-12, 12);
      const d2 = ox * ox + oz * oz;
      if (d2 < MIN_EMBER_DIST * MIN_EMBER_DIST) {
        const inv = MIN_EMBER_DIST / Math.sqrt(d2 || 1);
        ox *= inv;
        oz *= inv;
      }
      const x = center.x + ox;
      const y = center.y + randRange(-2.5, 4.5);
      const z = center.z + oz;
      this.spawn('ember', [x, y, z], {
        count: 1,
        speed: [0.1, 0.9],
        life: [1.6, 3.0],
        size: randRange(2, 4),
        alpha: randRange(0.3, 0.65),
      });
    }
  }

  // --------------------------------------------------------------- update --
  update(dt) {
    this.add.update(dt);
    this.alpha.update(dt);
    this.casings.update(dt);
    this.debris.update(dt);
  }

  /** Clear everything (tour loop reset) — including instanced matrices. */
  clear() {
    this.add.life.fill(0);
    this.add.size.fill(0);
    this.add.col.fill(0);
    this.alpha.life.fill(0);
    this.alpha.size.fill(0);
    this.alpha.col.fill(0);
    this.casings.hideAll();
    this.debris.hideAll();
    this._emberCarry = 0;
  }
}