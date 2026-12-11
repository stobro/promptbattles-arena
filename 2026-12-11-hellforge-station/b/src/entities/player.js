// ============================================================================
// src/entities/player.js
// Player entity for Hellforge Station.
// The Player object IS the physics body: it carries position (feet), velocity,
// radius, height, gravity and onGround straight into physics.moveCapsule(),
// and its damage()/addImpulse() methods are exactly what explosions and
// demons find through physics.overlapSphere(). That is how rocket jumps,
// charge impacts and splash damage all work without a special case.
//
// Orientation convention: yaw is the FACING ANGLE where the facing direction
// is (sin yaw, 0, cos yaw) — the same convention the demon rigs use for
// faceYaw — so yaw 0 looks down +Z (the corridor). The camera looks along its
// local -Z, so it sits at rotation.y = yaw + PI to match. Screen-right while
// facing (sin yaw, cos yaw) is (-cos yaw, 0, sin yaw).
//
// Movement: Quake-flavoured ground acceleration + friction, sprint, double
// jump, dash with cooldown and an ember trail, step-up stairs via the
// capsule solver, landing dip, footstep audio cadence, camera bob handled by
// the weapon view. Damage routes through armour per TUNING.player
// .armorAbsorb, drives the chromatic hit flash and the HUD damage-direction
// indicator, and death respawns at the level start.
// ============================================================================

import * as THREE from 'three';
import { TUNING } from '../data/tuning.js';
import { LEVEL } from '../data/level.js';
import { clamp, damp, rand, TAU } from '../core/loop.js';

const P = TUNING.player;

export class Player {
  constructor(ctx) {
    this.ctx = ctx;

    // -------------------------------------------------- physics body state --
    this.position = new THREE.Vector3(...LEVEL.playerStart.pos);   // feet
    this.velocity = new THREE.Vector3();
    this.radius = P.radius;
    this.height = P.height;
    this.gravity = P.gravity;
    this.stepUp = P.stepUp;
    this.onGround = false;
    this.groundTag = 'floor';
    this.landImpact = 0;
    this.blockedX = false;
    this.blockedZ = false;
    this.flying = false;
    this.dead = false;
    this.isPlayer = true;

    // -------------------------------------------------------- combat state --
    this.health = P.maxHealth;
    this.armor = 25;
    this.invuln = 0;

    // ------------------------------------------------------- move state --
    this.yaw = LEVEL.playerStart.yaw;
    this.pitch = 0;
    this.jumpsUsed = 0;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.dashDir = new THREE.Vector3();
    this._dashCarry = 0;
    this.stride = 0;
    this.landDip = 0;
    this.lookDelta = [0, 0];      // consumed this step, read by the weapon view
    this.sprinting = false;

    // Registered so explosions / melee / magnets find us through the physics
    // world's radial queries.
    ctx.physics.addBody(this);

    this._wish = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._shakePos = new THREE.Vector3();
    this._shakeRot = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
  }

  // ------------------------------------------------------------- look ----
  _applyLook(input) {
    const [dx, dy] = input.consumeLook();
    this.lookDelta[0] = dx;
    this.lookDelta[1] = dy;
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - dy, -1.45, 1.45);
  }

  // ---------------------------------------------------------- movement ---
  _wishDir(input) {
    let f = 0, s = 0;
    if (input.isDown('forward')) f += 1;
    if (input.isDown('back')) f -= 1;
    if (input.isDown('right')) s += 1;
    if (input.isDown('left')) s -= 1;
    if (f === 0 && s === 0) return null;
    // Camera-relative on the yaw plane. Facing = (sin yaw, cos yaw);
    // screen-right = (-cos yaw, sin yaw).
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    this._wish.set(sin * f - cos * s, 0, cos * f + sin * s);
    if (this._wish.lengthSq() > 1) this._wish.normalize();
    return this._wish;
  }

  _accelerate(wishDir, maxSpeed, accel, dt) {
    const v = this.velocity;
    const cur = v.x * wishDir.x + v.z * wishDir.z;
    const add = maxSpeed - cur;
    if (add <= 0) return;
    let a = accel * dt * maxSpeed;
    if (a > add) a = add;
    v.x += wishDir.x * a;
    v.z += wishDir.z * a;
  }

  _friction(dt) {
    const v = this.velocity;
    const speed = Math.hypot(v.x, v.z);
    if (speed < 0.001) { v.x = 0; v.z = 0; return; }
    const drop = Math.max(speed, 2.5) * P.frictionGround * dt;
    const k = Math.max(0, speed - drop) / speed;
    v.x *= k;
    v.z *= k;
  }

  // ------------------------------------------------------------ damage --
  /**
   * Take damage. dir: optional world direction the harm came from (for the
   * HUD indicator). Armour soaks its configured fraction first.
   */
  damage(amount, dir = null, type = 'generic') {
    if (this.dead || this.invuln > 0 || amount <= 0) return;
    const absorb = Math.min(this.armor, amount * P.armorAbsorb);
    this.armor -= absorb;
    const toHealth = amount - absorb;
    this.health -= toHealth;

    const ctx = this.ctx;
    if (ctx.audio) ctx.audio.play('hurt', { vol: 0.9 });
    if (ctx.postfx) ctx.postfx.hitFlash(0.35 + Math.min(0.5, amount / 40));
    if (ctx.hud) {
      ctx.hud.setHealth(Math.max(0, this.health));
      ctx.hud.setArmor(this.armor);
      if (dir) {
        // Damage direction relative to facing, radians clockwise from up.
        const world = Math.atan2(dir[0], dir[2]);
        ctx.hud.hitMarker(world - this.yaw);
      }
    }
    if (this.health <= 0) this._die();
  }

  _die() {
    this.dead = true;
    const ctx = this.ctx;
    if (ctx.audio) ctx.audio.play('explosion', { vol: 0.5 });
    if (ctx.emitter) ctx.emitter.emit('playerDeath');
    // Respawn at the corridor start with a mercy loadout.
    this.position.set(...LEVEL.playerStart.pos);
    this.velocity.set(0, 0, 0);
    this.yaw = LEVEL.playerStart.yaw;
    this.pitch = 0;
    this.health = P.maxHealth;
    this.armor = 25;
    this.invuln = 1.6;
    this.dead = false;
    this.jumpsUsed = 0;
    if (ctx.hud) {
      ctx.hud.setHealth(this.health);
      ctx.hud.setArmor(this.armor);
    }
  }

  heal(n) {
    this.health = Math.min(P.maxHealth, this.health + n);
    this.ctx.hud?.setHealth(this.health);
  }

  addArmor(n) {
    this.armor = Math.min(P.maxArmor, this.armor + n);
    this.ctx.hud?.setArmor(this.armor);
  }

  /** Radial impulse hook: rocket jumps, brute charge impacts, boss slams. */
  addImpulse(x, y, z) {
    this.velocity.x += x;
    this.velocity.y += y;
    this.velocity.z += z;
    this.onGround = false;   // leave the ground so air accel takes over
  }

  // -------------------------------------------------------- glory kill --
  /**
   * The staggered demon the chainsaw can execute right now: nearest living
   * enemy flagged `staggered` inside glory range and the facing cone.
   * Returns the Enemy or null.
   */
  gloryTarget() {
    const list = this.ctx.spawner?.enemies;
    if (!list) return null;
    const eye = this._tmp.set(this.position.x, this.position.y + 1, this.position.z);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let best = null;
    let bestD = Infinity;
    for (const e of list) {
      if (!e || e.dead || !e.staggered) continue;
      const dx = e.position.x - eye.x;
      const dz = e.position.z - eye.z;
      const d = Math.hypot(dx, dz);
      if (d > P.gloryKillRange || d > bestD) continue;
      const dot = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
      if (dot < Math.cos(P.gloryKillAngle)) continue;
      best = e;
      bestD = d;
    }
    return best;
  }

  // ----------------------------------------------------------- camera ----
  _applyCamera() {
    const cam = this.ctx.camera;
    if (!cam) return;
    cam.rotation.order = 'YXZ';
    cam.position.set(
      this.position.x,
      this.position.y + P.eyeHeight - this.landDip,
      this.position.z);
    // The camera looks down its local -Z; facing (sin yaw, cos yaw) needs
    // rotation.y = yaw + PI. Pitch stays direct (positive = look up).
    cam.rotation.set(this.pitch, this.yaw + Math.PI, 0);

    // Trauma shake overlays both position and rotation.
    const shake = this.ctx.explosions?.shake;
    if (shake && shake.active) {
      shake.getPos(this._shakePos);
      shake.getRot(this._shakeRot);
      cam.position.add(this._shakePos);
      cam.rotation.x += this._shakeRot.x;
      cam.rotation.y += this._shakeRot.y;
      cam.rotation.z += this._shakeRot.z;
    }
  }

  // ------------------------------------------------------------ update ---
  update(dt, input) {
    if (this.dead) return;
    const ctx = this.ctx;
    this.invuln = Math.max(0, this.invuln - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);

    this._applyLook(input);
    const wish = this._wishDir(input);
    this.sprinting = input.isDown('sprint') && wish !== null;

    // ------------------------------------------------------------ dash --
    if (input.pressed('dash') && this.dashCooldown <= 0 && this.dashTimer <= 0) {
      this.dashTimer = P.dashTime;
      this.dashCooldown = P.dashCooldown;
      if (wish) this.dashDir.copy(wish);
      else this.dashDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      if (ctx.audio) ctx.audio.play('dash', { vol: 0.8 });
    }

    if (this.dashTimer > 0) {
      // Dash: hard velocity override, gravity suspended, ember trail.
      this.dashTimer -= dt;
      this.velocity.x = this.dashDir.x * P.dashSpeed;
      this.velocity.z = this.dashDir.z * P.dashSpeed;
      this.velocity.y = Math.max(this.velocity.y, 0);
      this._dashCarry += dt * P.dashTrailRate;
      while (this._dashCarry >= 1 && ctx.particles) {
        this._dashCarry -= 1;
        ctx.particles.spawn('ember', [
          this.position.x + rand() * 0.4 - 0.2,
          this.position.y + 0.3 + rand() * 1.2,
          this.position.z + rand() * 0.4 - 0.2,
        ], { count: 1, speed: [0.2, 1.2], life: [0.4, 0.9], size: 5 });
      }
    } else {
      // -------------------------------------------------- normal control --
      const maxSpeed = P.walkSpeed * (this.sprinting ? P.sprintMult : 1);
      if (this.onGround) {
        this._friction(dt);
        if (wish) this._accelerate(wish, maxSpeed, P.accelGround, dt);
        // Bleed off any over-dash horizontal speed gently on landing.
        const sp = Math.hypot(this.velocity.x, this.velocity.z);
        if (sp > maxSpeed * 1.5) {
          const k = 1 - Math.min(1, 3.5 * dt);
          const over = sp - maxSpeed * 1.5;
          this.velocity.x -= (this.velocity.x / sp) * over * k;
          this.velocity.z -= (this.velocity.z / sp) * over * k;
        }
      } else if (wish) {
        this._accelerate(wish, maxSpeed, P.accelAir, dt);
      }
    }

    // ------------------------------------------------------- double jump --
    if (input.pressed('jump')) {
      if (this.onGround) {
        this.velocity.y = P.jumpVel;
        this.jumpsUsed = 1;
        this.onGround = false;
        if (ctx.audio) ctx.audio.play('jump', { vol: 0.6 });
      } else if (this.jumpsUsed < P.maxJumps) {
        this.velocity.y = P.doubleJumpVel;
        this.jumpsUsed++;
        if (ctx.audio) ctx.audio.play('jump', { vol: 0.7, rate: 1.25 });
        if (ctx.particles) {
          ctx.particles.spawn('ember', [this.position.x, this.position.y + 0.2, this.position.z], {
            count: 8, dir: [0, -1, 0], spread: 0.9, speed: [1.5, 3.5],
            life: [0.3, 0.7], size: 5,
          });
        }
      }
    }

    // ------------------------------------------------------ integrate ----
    ctx.physics.moveCapsule(this, dt);
    if (this.onGround) this.jumpsUsed = 0;

    // ------------------------------------------------------- footsteps ---
    const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.onGround && hSpeed > 2.2) {
      this.stride += hSpeed * dt;
      if (this.stride >= P.footstepStride) {
        this.stride = 0;
        if (ctx.audio) ctx.audio.play('footstep', { vol: 0.8 });
      }
    }

    // ------------------------------------------------------ landing dip --
    if (this.landImpact > 3) {
      if (ctx.audio) {
        ctx.audio.play('land', { vol: clamp(this.landImpact / 14, 0.3, 1) });
      }
      this.landDip = Math.min(P.landDipMax, this.landImpact * 0.022);
      if (ctx.explosions && this.landImpact > 12) {
        ctx.explosions.shake.add(0.18);
      }
    }
    this.landDip = damp(this.landDip, 0, 1 / P.landDipTime * 3.2, dt);

    this._applyCamera();
  }

  /** Camera-space forward direction (weapon fire direction). Matches the
   *  camera's view exactly: facing = (sin yaw cos pitch, sin pitch,
   *  cos yaw cos pitch). */
  get forward() {
    const cp = Math.cos(this.pitch);
    return this._fwd.set(
      Math.sin(this.yaw) * cp,
      Math.sin(this.pitch),
      Math.cos(this.yaw) * cp);
  }
}