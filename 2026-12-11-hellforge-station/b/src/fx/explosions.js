// ============================================================================
// src/fx/explosions.js
// Explosion orchestration. One boom() call drives every layer of the effect
// through the shared ctx:
//  - expanding fireball mesh with a noise-driven burn shader that fades out
//  - pooled PointLight flash (created ONCE at startup, always present in the
//    scene and faded through intensity only — toggling light visibility
//    changes the scene's light count and forces every shader to recompile,
//    which stalled the tour; only the first slot casts shadows so a barrage
//    never stacks shadow maps past the budget)
//  - shockwave ring sweeping outward along the ground
//  - particle bursts: sparks, embers, smoke and tumbling debris
//  - a scorch decal projected on the floor beneath the blast
//  - positional explosion audio, a BRIEF chromatic hit flash (proximity-scaled
//    and clamped — stacked blasts must never white the frame out) and camera
//    shake
//  - radial damage through ctx.physics.overlapSphere(): anything with a
//    .damage() method takes falloff-scaled damage, and bodies exposing
//    .addImpulse() (the player) are thrown — that impulse is the rocket jump.
// Camera-proximity guard: a blast detonating right at the lens (fire skulls
// dive the player anchor, which during the tour sits under the camera) would
// fill the whole frame with its fireball sphere and bleach everything via
// its flash — so near-camera booms skip the fireball/ring meshes, cut the
// light energy and skip the post flash. The damage, particles, audio and
// shake all still land, so the hit reads as a hard beat, not a white-out.
// opts.lowFlash skips the post flash entirely (director-staged blasts).
// Shake is exported for the camera systems: trauma-based, decays smoothly,
// and converts trauma into position + rotation offsets.
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import { clamp, damp, rand, randRange, TAU } from '../core/loop.js';

// --------------------------------------------------------- fireball shader
// Expanding sphere whose surface burns with 3D-ish noise: white-hot at birth,
// rolling orange flame mid-life, thinning smoke veil as it fades.
const FIREBALL_VERT = /* glsl */`
varying vec3 vLocal;
void main() {
  vLocal = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

const FIREBALL_FRAG = /* glsl */`
precision highp float;
uniform float uAge;      // 0..1 across the lifetime
uniform float uSeed;
varying vec3 vLocal;
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = hash13(i);
  float b = hash13(i + vec3(1,0,0));
  float c = hash13(i + vec3(0,1,0));
  float d = hash13(i + vec3(1,1,0));
  float e = hash13(i + vec3(0,0,1));
  float g = hash13(i + vec3(1,0,1));
  float h = hash13(i + vec3(0,1,1));
  float k = hash13(i + vec3(1,1,1));
  return mix(
    mix(mix(a,b,u.x), mix(c,d,u.x), u.y),
    mix(mix(e,g,u.x), mix(h,k,u.x), u.y), u.z);
}
void main() {
  // Flame texture scrolling over the sphere surface.
  vec3 p = vLocal * (3.2 + uSeed) + vec3(0.0, -uAge * 4.5, uAge * 2.0);
  float n = vnoise(p) * 0.6 + vnoise(p * 2.3 + 7.7) * 0.4;
  float heat = (1.0 - uAge) * (0.55 + n * 0.8);
  // Heat gradient: white core -> orange -> dark smoke.
  vec3 cCore = vec3(1.0, 0.94, 0.7) * 3.4;
  vec3 cHot  = vec3(1.0, 0.45, 0.08) * 1.9;
  vec3 cCool = vec3(0.1, 0.07, 0.06);
  vec3 color = mix(cCool, cHot, smoothstep(0.12, 0.55, heat));
  color = mix(color, cCore, smoothstep(0.62, 0.95, heat));
  // Fresnel-ish edge thinning so the fireball reads as a volume.
  float facing = clamp(dot(normalize(vLocal), vec3(0.0, 0.0, 1.0)), 0.0, 1.0);
  float alpha = clamp(heat * (0.35 + 0.65 * facing), 0.0, 1.0);
  alpha *= smoothstep(1.0, 0.82, uAge);   // final dissolve
  gl_FragColor = vec4(color, alpha);
}`;

// ------------------------------------------------------------------ Shake --
/**
 * Trauma-based camera shake. add(0..1+) bumps trauma; update() decays it
 * exponentially. Offsets combine slow positional sway with fast rotational
 * jitter, scaled by trauma^2 so small hits stay subtle.
 */
export class Shake {
  constructor() {
    this.trauma = 0;
    this.time = 0;
    this.decay = TUNING.fx.shakeDecay;
    this.max = TUNING.fx.shakeMax;
    this._pos = new THREE.Vector3();
    this._rot = new THREE.Vector3();
  }

  /** Register shake, 0..1 typical (explosions, slams, wall impacts). */
  add(amount) {
    this.trauma = clamp(this.trauma + amount, 0, this.max);
  }

  update(dt) {
    this.time += dt;
    this.trauma = damp(this.trauma, 0, this.decay, dt);
    if (this.trauma < 0.0005) this.trauma = 0;
  }

  /** Current positional offset (metres). Writes into a Vector3. */
  getPos(out) {
    const t = this.time;
    const s = this.trauma * this.trauma * 0.34;
    out.set(
      Math.sin(t * 37.1) * s + Math.sin(t * 13.7) * s * 0.6,
      Math.sin(t * 41.3 + 2.1) * s + Math.sin(t * 17.3) * s * 0.5,
      Math.sin(t * 29.7 + 4.2) * s * 0.5,
    );
    return out;
  }

  /** Current rotational offset (radians, pitch/yaw/roll). */
  getRot(out) {
    const t = this.time;
    const s = this.trauma * this.trauma * 0.045;
    out.set(
      Math.sin(t * 45.7) * s,
      Math.sin(t * 39.2 + 1.3) * s,
      Math.sin(t * 51.9 + 3.7) * s * 1.3,
    );
    return out;
  }

  /** True while any shake is live (camera systems can skip work otherwise). */
  get active() {
    return this.trauma > 0;
  }
}

// -------------------------------------------------------------- Explosions --
export class Explosions {
  constructor(ctx) {
    this.ctx = ctx;
    this.shake = new Shake();

    // ------------------------------------------------------- fireballs ----
    const FIREBALLS = 10;
    this.fireballs = [];
    const fbGeo = new THREE.SphereGeometry(1, 24, 18);
    for (let i = 0; i < FIREBALLS; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uAge: { value: 1 }, uSeed: { value: rand() * 10 } },
        vertexShader: FIREBALL_VERT,
        fragmentShader: FIREBALL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(fbGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 7;
      ctx.scene.add(mesh);
      this.fireballs.push({
        mesh, mat, active: false, age: 0, dur: 0.55, radius: 1,
      });
    }

    // ----------------------------------------------------- shock rings ----
    const RINGS = 10;
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.72, 1.0, 40);
    for (let i = 0; i < RINGS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(COLORS.explosion),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 6;
      ctx.scene.add(mesh);
      this.rings.push({ mesh, mat, active: false, age: 0, dur: 0.5, radius: 1 });
    }

    // -------------------------------------------------- flash lights ----
    // Created ONCE and ALWAYS in the scene at intensity 0: a light joining
    // or leaving the scene changes the light count and recompiles every
    // shader in the game (one of the director-mode stalls). Only the first
    // slot casts shadows so stacked blasts can never multiply shadow maps.
    const LIGHTS = TUNING.fx.maxExplosionLights;
    this.lights = [];
    for (let i = 0; i < LIGHTS; i++) {
      const light = new THREE.PointLight(COLORS.explosion, 0, 32, 2);
      light.castShadow = i < 1;
      if (light.castShadow) {
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.bias = -0.004;
      }
      light.visible = true;
      ctx.scene.add(light);
      this.lights.push({ light, active: false, age: 0, base: 0 });
    }

    // Damage falloff vectors reused per boom.
    this._v = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
  }

  // ----------------------------------------------------------- allocation
  _fireball() {
    for (const f of this.fireballs) if (!f.active) return f;
    return this.fireballs[0]; // steal the oldest-ish
  }

  _ring() {
    for (const r of this.rings) if (!r.active) return r;
    return this.rings[0];
  }

  _light() {
    for (const l of this.lights) if (!l.active) return l;
    return this.lights[0];
  }

  // ---------------------------------------------------------------- boom --
  /**
   * Detonate. pos: Vector3|[3]. radius: visual + damage radius (default from
   * TUNING). dmg: centre damage before distance falloff. opts: { floorY,
   * knockback, noShake, lowFlash }.
   */
  boom(pos, radius = TUNING.fx.explosionRadiusDefault, dmg = 60, opts = {}) {
    const ctx = this.ctx;
    const p = pos.isVector3
      ? pos.clone()
      : new THREE.Vector3(pos[0], pos[1], pos[2]);

    // Camera proximity, computed up front: a blast at the lens skips the
    // frame-filling fireball/ring meshes and throttles its flash.
    let camDist = Infinity;
    if (ctx.camera) {
      this._camPos.setFromMatrixPosition(ctx.camera.matrixWorld);
      camDist = this._camPos.distanceTo(p);
    }
    const tooClose = camDist < radius * 1.35 + 1.2;

    // Ground reference: explicit, or a downward physics probe, or the blast
    // height itself as last resort.
    let floorY = opts.floorY;
    if (floorY === undefined && ctx.physics && ctx.physics.raycast) {
      const hit = ctx.physics.raycast(
        new THREE.Vector3(p.x, p.y, p.z),
        this._v.set(0, -1, 0), radius + 4);
      if (hit && hit.point) {
        floorY = hit.point.y !== undefined ? hit.point.y : hit.point[1];
      }
    }
    if (floorY === undefined) floorY = Math.max(0, p.y - 1);

    // ---------------------------------------------------------- fireball --
    // Skipped when the blast sits at the lens: its sphere would fill the
    // whole frame and bleach the shot white.
    if (!tooClose) {
      const fb = this._fireball();
      fb.active = true;
      fb.age = 0;
      fb.dur = 0.5 + radius * 0.04;
      fb.radius = radius * 0.62;
      fb.mesh.position.copy(p);
      fb.mesh.scale.setScalar(0.3);
      fb.mesh.visible = true;
      fb.mat.uniforms.uAge.value = 0;
      fb.mat.uniforms.uSeed.value = rand() * 10;
    }

    // -------------------------------------------------------- shock ring --
    if (!tooClose) {
      const ring = this._ring();
      ring.active = true;
      ring.age = 0;
      ring.dur = 0.42 + radius * 0.03;
      ring.radius = radius * 1.7;
      ring.mesh.position.set(p.x, floorY + 0.06, p.z);
      ring.mesh.scale.setScalar(0.4);
      ring.mat.opacity = 0.85;
      ring.mesh.visible = true;
    }

    // ------------------------------------------------------- light flash --
    const li = this._light();
    li.active = true;
    li.age = 0;
    // Energy is capped per TUNING; a lens-adjacent blast throttles further
    // so the room lights up without clipping to white.
    li.base = TUNING.fx.explosionLightIntensity *
      (0.7 + radius * 0.1) * (tooClose ? 0.35 : 1);
    li.light.position.copy(p).add(this._v.set(0, radius * 0.35, 0));
    li.light.intensity = li.base;
    li.light.distance = 14 + radius * 5;

    // -------------------------------------------------------- particles --
    if (ctx.particles) {
      // White-hot spark fan.
      ctx.particles.spawn('spark', p, {
        count: Math.round(26 + radius * 6),
        speed: [7, 18 + radius * 2],
        size: 8,
        life: [0.25, 0.6],
      });
      // Lingering embers riding the updraft.
      ctx.particles.spawn('ember', p, {
        count: Math.round(12 + radius * 3),
        dir: [0, 1, 0], spread: 1.4,
        speed: [1.5, 4.5],
        life: [1.2, 2.6],
        floor: floorY,
      });
      // Rolling smoke columns.
      ctx.particles.spawn('smoke', p, {
        count: Math.round(6 + radius * 2),
        dir: [0, 1, 0], spread: 1.2,
        speed: [1.2, 3.4],
        size: 26, life: [1.1, 2.2],
      });
      // Ground-hugging dust skirt.
      ctx.particles.spawn('smoke', [p.x, floorY + 0.3, p.z], {
        count: 8,
        dir: [0, 0.25, 0], spread: Math.PI * 0.48,
        speed: [3, 7],
        size: 30, life: [0.7, 1.4],
        color: [0.22, 0.17, 0.13],
      });
      // Tumbling debris chunks.
      ctx.particles.spawn('debris', p, {
        count: Math.round(5 + radius * 2),
        dir: [0, 1, 0], spread: 1.5,
        speed: [4, 10],
        floor: floorY,
      });
    }

    // ---------------------------------------------------------- scorch --
    if (ctx.decals) {
      ctx.decals.add('scorch', [p.x, floorY, p.z], [0, 1, 0],
        1.1 + radius * 0.55);
    }

    // ------------------------------------------------- camera feedback --
    // Proximity scales the shake; the chromatic flash is small, capped in
    // postfx, and skipped entirely for lens-adjacent blasts.
    const cam = ctx.camera;
    if (cam) {
      const prox = clamp(1 - camDist / (radius * 6 + 8), 0, 1);
      if (!opts.noShake) {
        this.shake.add(0.32 + prox * 0.85);
      }
      if (ctx.postfx && !opts.lowFlash && !tooClose) {
        ctx.postfx.hitFlash(0.08 + prox * 0.28);
      }
    }

    // ------------------------------------------------------------ audio --
    if (ctx.audio) {
      ctx.audio.play('explosion', { pos: [p.x, p.y, p.z], vol: 1 });
    }

    if (ctx.emitter) ctx.emitter.emit('explosion', p, radius, dmg);

    // ---------------------------------------------------- radial damage --
    if (ctx.physics && ctx.physics.overlapSphere) {
      const hits = ctx.physics.overlapSphere(p, radius);
      const list = Array.isArray(hits) ? hits : [];
      for (const entry of list) {
        const body = entry && entry.body !== undefined ? entry.body : entry;
        if (!body) continue;
        const bodyPos = body.position
          ? body.position
          : (body.pos ? body.pos : null);
        if (!bodyPos) continue;
        // Distance falloff: full damage at the centre, 25% at the rim.
        let dist = entry.dist;
        if (dist === undefined) {
          dist = Math.hypot(
            bodyPos.x - p.x, bodyPos.y - p.y, bodyPos.z - p.z);
        }
        const falloff = clamp(1 - (dist / radius) * 0.75, 0.25, 1);
        this._dir.set(
          bodyPos.x - p.x, bodyPos.y - p.y + 0.4, bodyPos.z - p.z);
        const dLen = this._dir.length();
        if (dLen > 0.0001) this._dir.multiplyScalar(1 / dLen);

        if (typeof body.damage === 'function' && !body.isPlayer) {
          body.damage(dmg * falloff, [this._dir.x, this._dir.y, this._dir.z], 'explosion');
        }
        // Radial impulse: the player's rocket jump and demon knockback both
        // ride addImpulse when the body exposes it.
        if (typeof body.addImpulse === 'function') {
          const kb = (opts.knockback ?? 14) * falloff;
          body.addImpulse(
            this._dir.x * kb, this._dir.y * kb + kb * 0.35, this._dir.z * kb);
        }
        if (body.isPlayer && typeof body.damage === 'function') {
          // Self-damage scaled down: rocket jumps hurt, never lethal-spammy.
          body.damage(dmg * falloff * 0.45,
            [this._dir.x, this._dir.y, this._dir.z], 'explosion');
        }
      }
    }
  }

  // --------------------------------------------------------------- update --
  update(dt) {
    this.shake.update(dt);

    // Fireballs swell with an ease-out, then dissolve in the shader.
    for (const f of this.fireballs) {
      if (!f.active) continue;
      f.age += dt;
      const t = f.age / f.dur;
      if (t >= 1) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      f.mat.uniforms.uAge.value = t;
      const scale = 0.3 + (f.radius - 0.3) * (1 - Math.pow(1 - Math.min(t * 1.4, 1), 3));
      f.mesh.scale.setScalar(scale);
    }

    // Shock rings expand linearly and thin to nothing.
    for (const r of this.rings) {
      if (!r.active) continue;
      r.age += dt;
      const t = r.age / r.dur;
      if (t >= 1) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const eased = 1 - Math.pow(1 - t, 2.2);
      r.mesh.scale.setScalar(0.4 + (r.radius - 0.4) * eased);
      r.mat.opacity = 0.85 * (1 - t) * (1 - t);
    }

    // Light flashes decay exponentially per TUNING. The pooled lights stay
    // in the scene permanently (intensity 0 when idle) so the light count —
    // and therefore every compiled shader — never changes.
    for (const l of this.lights) {
      if (!l.active) continue;
      l.age += dt;
      const k = Math.exp(-TUNING.fx.explosionLightDecay * l.age);
      l.light.intensity = l.base * k;
      if (l.light.intensity < 0.4) {
        l.active = false;
        l.light.intensity = 0;
      }
    }
  }

  /** Kill every active effect instantly (tour loop reset). */
  clear() {
    for (const f of this.fireballs) { f.active = false; f.mesh.visible = false; }
    for (const r of this.rings) { r.active = false; r.mesh.visible = false; }
    for (const l of this.lights) {
      l.active = false;
      l.light.intensity = 0;
    }
    this.shake.trauma = 0;
  }
}