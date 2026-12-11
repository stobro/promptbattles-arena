// ============================================================================
// src/ai/enemybase.js
// Enemy base class. Every demon in Hellforge Station extends this:
//  - the enemy IS the physics body (like the player): position (feet),
//    velocity, radius, height, gravity feed physics.moveCapsule(), and its
//    damage()/addImpulse() methods are exactly what explosions, splash and
//    melee find through physics.overlapSphere()
//  - subclasses implement buildBody() (geometry rig with limb pivots + eyes),
//    behave(dt) (AI state machine setting velocity/actions) and optionally
//    animate(dt) (limb cycles); the base drives timers, stagger, hit reacts,
//    facing, corpse fall and cleanup
//  - damage(): armour-front hook, blood mist (per-demon blood colour),
//    knockback scaled by mass, stagger window (glory-kill state), death with
//    overkill gibs, blood decals, drop table and kill credit through the
//    emitter + HUD
//  - corpse choreography: the rig crumples over, rests, sinks, then flags
//    `removed` so the spawner can splice it out
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import { clamp, damp, rand, randRange, TAU } from '../core/loop.js';

// bloodColor key (tuning) -> COLORS entry.
const BLOOD_KEY = {
  imp: 'bloodImp',
  brute: 'bloodBrute',
  warden: 'bloodWarden',
  ember: 'ember',
};

function lerpAngle(a, b, t) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * t;
}

export class Enemy {
  /**
   * ctx: shared game context. def: enemy type name ('imp' etc.) or a stat
   * object; a name resolves through TUNING.enemies. pos: optional spawn
   * position (feet).
   */
  constructor(ctx, def, pos = null) {
    this.ctx = ctx;
    if (typeof def === 'string') {
      this.type = def;
      this.def = TUNING.enemies[def];
    } else {
      this.type = def.type ?? 'demon';
      this.def = def;
    }
    const d = this.def;

    // -------------------------------------------------- physics body state --
    this.position = new THREE.Vector3(
      pos ? (pos.x ?? pos[0] ?? 0) : 0,
      pos ? (pos.y ?? pos[1] ?? 0) : 0,
      pos ? (pos.z ?? pos[2] ?? 0) : 0);
    this.velocity = new THREE.Vector3();
    this.radius = d.radius;
    this.height = d.height;
    this.gravity = TUNING.player.gravity;
    this.stepUp = 0.55;
    this.flying = false;
    this.onGround = false;
    this.groundTag = 'floor';
    this.landImpact = 0;
    this.blockedX = false;
    this.blockedZ = false;
    this.mass = d.goreScale ?? 1;      // knockback divider
    this.isPlayer = false;

    // ------------------------------------------------------ combat state --
    this.health = d.health;
    this.dead = false;
    this.removed = false;
    this.staggered = false;
    this.staggerT = 0;
    this.gloryLocked = false;          // frozen mid-execution
    this._dmgAccum = 0;
    this._dmgWindowT = 0;
    this.hitReact = 0;                 // squash timer on hit

    // ------------------------------------------------------------ rig --
    this.group = new THREE.Group();
    this.group.name = 'enemy_' + this.type;
    this.group.position.copy(this.position);
    this.limbs = {};                   // armL/armR/legL/legR pivots
    this.eyes = [];
    this.eyeMat = ctx.mats.get('eyeGlow').clone();
    this.walkPhase = rand() * TAU;
    this.faceYaw = rand() * TAU;

    // Death / corpse state.
    this.corpseT = 0;
    this._gibbed = false;

    // Subclass geometry.
    this.buildBody();
    ctx.scene.add(this.group);

    // Registered for radial queries (explosions, chainsaw reach, magnets).
    ctx.physics.addBody(this);
  }

  // ------------------------------------------------------- subclass hooks --
  /** Build the geometry rig into this.group. Implemented by subclasses. */
  buildBody() {}

  /** AI: set velocity / trigger actions. Implemented by subclasses. */
  behave(dt) {}

  /** Limb animation. Default: ground walk cycle on whatever limbs exist. */
  animate(dt, hSpeed) {
    this.walkPhase += dt * (2.2 + hSpeed * 1.35);
    const s = Math.sin(this.walkPhase) * clamp(hSpeed / 5, 0, 1) * 0.65;
    if (this.limbs.legL) this.limbs.legL.rotation.x = s;
    if (this.limbs.legR) this.limbs.legR.rotation.x = -s;
    if (this.limbs.armL) this.limbs.armL.rotation.x = -s * 0.8;
    if (this.limbs.armR) this.limbs.armR.rotation.x = s * 0.8;
  }

  // -------------------------------------------------------------- helpers --
  /** World-space body centre (for weapons, chainsaw, gore bursts). */
  center(out = new THREE.Vector3()) {
    return out.set(
      this.position.x, this.position.y + this.height * 0.5, this.position.z);
  }

  _bloodRGB() {
    const key = BLOOD_KEY[this.def.bloodColor] ?? 'bloodImp';
    const c = new THREE.Color(COLORS[key] ?? COLORS.bloodImp);
    return [c.r, c.g, c.b];
  }

  /** Add a glowing eye sphere to the rig. */
  _addEye(parent, x, y, z, r = 0.05) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), this.eyeMat);
    eye.position.set(x, y, z);
    parent.add(eye);
    this.eyes.push(eye);
    return eye;
  }

  /** Steer horizontal velocity toward a world point at a speed. */
  moveToward(target, speed, dt, rate = 8) {
    const dx = target.x - this.position.x;
    const dz = target.z - this.position.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) {
      this.velocity.x = damp(this.velocity.x, 0, rate, dt);
      this.velocity.z = damp(this.velocity.z, 0, rate, dt);
      return;
    }
    this.velocity.x = damp(this.velocity.x, (dx / len) * speed, rate, dt);
    this.velocity.z = damp(this.velocity.z, (dz / len) * speed, rate, dt);
  }

  /** Radial impulse hook (explosions, shotgun blasts, boss slams). */
  addImpulse(x, y, z) {
    const k = 1 / this.mass;
    this.velocity.x += x * k;
    this.velocity.y += y * k;
    this.velocity.z += z * k;
    this.onGround = false;
  }

  // ------------------------------------------------------------- damage --
  /**
   * Take damage. dir: world direction the harm travelled (knockback + the
   * brute's frontal-armour test). type: 'hitscan' | 'plasma' | 'explosion' |
   * 'melee' | 'glory'.
   */
  damage(amount, dir = null, type = 'generic') {
    if (this.dead || amount <= 0) return;

    let dmg = amount;
    // Frontal plating soak (brutes) against direct fire.
    if (this.def.armourFrontReduction && type === 'hitscan' && dir) {
      const fx = Math.sin(this.group.rotation.y);
      const fz = Math.cos(this.group.rotation.y);
      const len = Math.hypot(dir[0], dir[2]) || 1;
      const frontal = (dir[0] / len) * -fx + (dir[2] / len) * -fz;
      if (frontal > 0.35) dmg *= 1 - this.def.armourFrontReduction;
    }

    this.health -= dmg;
    this.hitReact = 0.14;

    // Knockback scaled by damage and mass.
    if (dir && !this.flying) {
      const kb = Math.min(6, dmg * 0.08) / this.mass;
      this.velocity.x += dir[0] * kb;
      this.velocity.z += dir[2] * kb;
      this.velocity.y += Math.max(0, dir[1]) * kb * 0.3;
    }

    // Blood mist; heavier hits throw more.
    const ctx = this.ctx;
    if (ctx.particles) {
      this.center(this._tmpV ??= new THREE.Vector3());
      ctx.particles.spawn('blood',
        [this._tmpV.x, this._tmpV.y, this._tmpV.z], {
          count: Math.round(3 + dmg * 0.12),
          dir: dir ? [-dir[0], 0.4, -dir[2]] : null,
          spread: dir ? 1.2 : Math.PI,
          speed: [1.5, 5.5],
          color: this._bloodRGB(),
        });
    }
    // Occasional floor splat behind the hits.
    if (ctx.decals && rand() < 0.18) {
      ctx.decals.add('bloodsplat',
        [this.position.x + randRange(-0.6, 0.6), 0.05,
         this.position.z + randRange(-0.6, 0.6)],
        [0, 1, 0], randRange(0.6, 1.1));
    }

    // Stagger window: enough damage quickly puts the demon into glory range.
    if (this.def.staggerThreshold) {
      this._dmgAccum += dmg;
      this._dmgWindowT = 1.2;
      if (!this.staggered && this._dmgAccum >= this.def.staggerThreshold) {
        this.staggered = true;
        this.staggerT = 2.6;
        this._dmgAccum = 0;
        if (ctx.audio) {
          ctx.audio.play('growl', {
            pos: [this.position.x, this.position.y + 1, this.position.z],
            vol: 0.7, rate: 0.75,
          });
        }
      }
    }

    if (this.health <= 0) {
      this.die(-this.health > 30);
    }
  }

  // -------------------------------------------------------------- death --
  die(gib = false) {
    if (this.dead) return;
    this.dead = true;
    this.staggered = false;
    this.gloryLocked = false;
    const ctx = this.ctx;

    ctx.physics.removeBody(this);

    // Gore: blood storm + physical chunks; a gibbed corpse disappears
    // entirely, otherwise the rig crumples and fades.
    const c = this.center(new THREE.Vector3());
    const scale = this.def.goreScale ?? 1;
    if (ctx.particles) {
      ctx.particles.spawn('blood', [c.x, c.y, c.z], {
        count: Math.round(14 * scale),
        speed: [2.5 * scale, 9 * scale],
        life: [0.4, 1.2],
        color: this._bloodRGB(),
      });
      if (gib) {
        ctx.particles.spawn('blood', [c.x, c.y, c.z], {
          count: Math.round(20 * scale), speed: [4, 13], life: [0.5, 1.4],
          color: this._bloodRGB(),
        });
        ctx.particles.spawn('debris', [c.x, c.y, c.z], {
          count: Math.round(6 * scale), dir: [0, 1, 0], spread: 1.5,
          speed: [4, 10], floor: 0,
        });
      }
    }
    if (ctx.decals) {
      ctx.decals.add('bloodsplat',
        [this.position.x, 0.05, this.position.z], [0, 1, 0],
        1.2 * scale);
    }
    if (gib) {
      this._gibbed = true;
      this.group.visible = false;
      this.removed = true;               // nothing left to animate
      this._cleanup();
      return;
    }

    // Audible death: a pitch-dropped growl.
    if (ctx.audio) {
      ctx.audio.play('growl', {
        pos: [this.position.x, c.y, this.position.z], vol: 0.9, rate: 0.6,
      });
    }
    this.corpseT = 0;

    // Drop table.
    if (ctx.pickups && this.def.dropChance && rand() < this.def.dropChance) {
      const roll = rand();
      const type = roll < 0.4 ? 'healthSmall'
        : roll < 0.7 ? 'ammoShells'
        : roll < 0.88 ? 'ammoCells' : 'armorShard';
      ctx.pickups.spawn(type,
        [this.position.x, 0.8, this.position.z], {
          dynamic: true, vel: [randRange(-2, 2), 4.5, randRange(-2, 2)],
        });
    }
    this._cleanup();
  }

  /** Common bookkeeping the moment a demon stops being a threat. */
  _cleanup() {
    const ctx = this.ctx;
    if (ctx.hud) ctx.hud.addKill();
    if (ctx.emitter) ctx.emitter.emit('enemyDied', this);
  }

  // ------------------------------------------------------------- update --
  update(dt) {
    if (this.removed) return;
    const ctx = this.ctx;

    // ------------------------------------------------------ corpse anim --
    if (this.dead) {
      this.corpseT += dt;
      if (this.corpseT < 0.45) {
        // Crumple: pitch over and settle.
        const k = this.corpseT / 0.45;
        this.group.rotation.x = -1.5 * k * k;
      } else if (this.corpseT > 4.5) {
        // Sink away, then release.
        this.group.position.y -= dt * 0.5;
        if (this.corpseT > 7) {
          ctx.scene.remove(this.group);
          this.removed = true;
        }
      }
      return;
    }

    // ------------------------------------------------------ status clocks --
    this.hitReact = Math.max(0, this.hitReact - dt);
    this._dmgWindowT -= dt;
    if (this._dmgWindowT <= 0) this._dmgAccum = Math.max(0, this._dmgAccum - dt * 30);
    if (this.staggered && !this.gloryLocked) {
      this.staggerT -= dt;
      if (this.staggerT <= 0) this.staggered = false;
    }

    // Frozen mid-execution: hold absolutely still for the saw.
    if (this.gloryLocked) {
      this.velocity.set(0, 0, 0);
      this._syncRig(dt, 0);
      return;
    }

    // -------------------------------------------------------------- AI --
    if (!this.staggered) {
      this.behave(dt);
    } else {
      // Staggered demons stumble: bleed off speed, wobble in place.
      this.velocity.x = damp(this.velocity.x, 0, 5, dt);
      this.velocity.z = damp(this.velocity.z, 0, 5, dt);
      this.group.rotation.z = Math.sin(ctx.loop?.elapsed ?? performance.now() * 0.001
        * 9) * 0.12;
    }

    // ------------------------------------------------------- integrate --
    if (!this.flying) {
      ctx.physics.moveCapsule(this, dt);
    } else {
      this.position.addScaledVector(this.velocity, dt);
      this.onGround = false;
    }

    const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this._syncRig(dt, hSpeed);
    this.animate(dt, hSpeed);
  }

  /** Rig follows the physics body; facing eases toward faceYaw. */
  _syncRig(dt, hSpeed) {
    this.group.position.copy(this.position);
    this.faceYaw = this.faceYaw ?? this.group.rotation.y;
    this.group.rotation.y = lerpAngle(
      this.group.rotation.y, this.faceYaw, 1 - Math.exp(-10 * dt));

    // Hit react: a fast squash-and-stretch pop.
    if (this.hitReact > 0) {
      const k = this.hitReact / 0.14;
      this.group.scale.set(1 + 0.12 * k, 1 - 0.1 * k, 1 + 0.12 * k);
    } else if (this.group.scale.x !== 1) {
      this.group.scale.x = damp(this.group.scale.x, 1, 14, dt);
      this.group.scale.y = damp(this.group.scale.y, 1, 14, dt);
      this.group.scale.z = damp(this.group.scale.z, 1, 14, dt);
    }
    if (!this.staggered && this.group.rotation.z !== 0) {
      this.group.rotation.z = damp(this.group.rotation.z, 0, 8, dt);
    }

    // Eye glow breathes; stagger flares it hard so glory targets telegraph.
    let glow = 3.2 + 0.8 * Math.sin((this.ctx.mats?.clock.value ?? 0) * 5 + this.walkPhase);
    if (this.staggered) glow = 6 + 2 * Math.sin((this.ctx.mats?.clock.value ?? 0) * 20);
    this.eyeMat.emissiveIntensity = glow;
  }

  /** Remove the rig immediately (arena sweeps, tour resets). */
  destroy() {
    this.dead = true;
    this.removed = true;
    this.ctx.physics.removeBody(this);
    this.ctx.scene.remove(this.group);
  }
}