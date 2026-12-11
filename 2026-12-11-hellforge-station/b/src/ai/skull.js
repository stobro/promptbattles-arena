// ============================================================================
// src/ai/skull.js
// The fire skull: a burning bone face that drifts over the lava channels in
// chattering packs and detonates itself against the player.
// Rig: squashed skull sphere with a hinged jaw, deep ember eyes, and a crown
// of additive flame tongues that flicker individually. The flame material is
// SHARED by every skull (built once, warmed during load) so a swarm spawning
// mid-fight never constructs or compiles a new material.
// AI states (behave):
//  - hover:  sinuous orbit around the player (a drifting orbit angle with a
//            vertical bob), wall-avoid via a forward raycast, ember trail;
//            inside the trigger band the fuse ignites
//  - fuse:   0.65 s of warning — flames flare white, eyes overbright, a
//            positional cackle — drifting in slowly so the tell reads
//  - dive:   a ballistic lunge at the player's chest; contact (or a 2.2 s
//            overrun) detonates a real explosion through Explosions.boom()
//            and the skull dies in the blast. Shooting it mid-air kills it
//            cleanly with a small ember burst instead — the skill incentive.
// Flying body: gravity off, integrated positionally by the base class; its
// ember 'blood' colour makes every hit and death read as sparks, not gore.
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import { rand, randRange, TAU, damp, clamp } from '../core/loop.js';
import { Enemy } from './enemybase.js';

const SK = TUNING.enemies.skull;

// Shared flame-crown material: one instance for every skull that ever
// spawns, so no material (and no shader program) is created during play.
let SHARED_FLAME_MAT = null;
function sharedFlameMat() {
  if (!SHARED_FLAME_MAT) {
    SHARED_FLAME_MAT = new THREE.MeshBasicMaterial({
      color: COLORS.fireball,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
  }
  return SHARED_FLAME_MAT;
}

export class FireSkull extends Enemy {
  constructor(ctx, pos) {
    super(ctx, 'skull', pos);

    // Flying body: no gravity, no capsule sweeps.
    this.flying = true;
    this.gravity = 0;
    this.onGround = false;

    this.state = 'hover';           // hover | fuse | dive
    this.stateT = 0;
    this.fuseCd = randRange(1.4, 3.2);
    this.diveT = 0;
    this.orbitAngle = rand() * TAU;
    this.orbitDir = rand() < 0.5 ? -1 : 1;
    this.trailAcc = 0;
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();

    if (ctx.audio) {
      ctx.audio.play('skullCackle', {
        pos: [this.position.x, this.position.y + 0.4, this.position.z],
        vol: 0.5, rate: randRange(0.9, 1.2),
      });
    }
  }

  // --------------------------------------------------------------- rig ---
  buildBody() {
    const mats = this.ctx.mats;
    const bone = mats.get('skullBone');
    const g = this.group;

    // Squashed cranium with a brow ridge.
    this.cranium = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), bone);
    this.cranium.scale.set(1.05, 0.92, 1.15);
    this.cranium.position.y = 0.22;
    g.add(this.cranium);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.08), bone);
    brow.position.set(0, 0.3, 0.14);
    g.add(brow);

    // Hinged jaw, chattering in animate().
    this.jaw = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.09, 0.16), bone);
    this.jaw.position.set(0, 0.09, 0.1);
    g.add(this.jaw);

    // Ember eyes deep in the sockets.
    for (const sx of [-1, 1]) {
      const socket = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), mats.get('basalt'));
      socket.position.set(sx * 0.085, 0.24, 0.13);
      g.add(socket);
      this._addEye(g, sx * 0.085, 0.24, 0.155, 0.032);
    }

    // Flame crown: additive tongues at seeded offsets around the cranium,
    // all drawn with the one shared flame material.
    this.flames = [];
    this.flameMat = sharedFlameMat();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + rand() * 0.6;
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.2, 5), this.flameMat);
      flame.position.set(Math.cos(a) * 0.11, 0.34, Math.sin(a) * 0.11);
      flame.rotation.set(Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4);
      g.add(flame);
      this.flames.push({ mesh: flame, baseY: flame.position.y, phase: rand() * TAU });
    }

    g.traverse((o) => {
      if (o.isMesh && o.material !== this.flameMat) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }

  // ------------------------------------------------------------ AI core --
  behave(dt) {
    const ctx = this.ctx;
    const player = ctx.player;
    this.stateT += dt;

    if (!player || player.dead) {
      // Playerless drift: slow rise and idle churn.
      this.velocity.x = damp(this.velocity.x, 0, 2, dt);
      this.velocity.z = damp(this.velocity.z, 0, 2, dt);
      this.velocity.y = damp(this.velocity.y, Math.sin(this.stateT * 1.4) * 0.5, 2, dt);
      return;
    }

    const pc = this._v2.set(
      player.position.x,
      player.position.y + player.height * 0.55,
      player.position.z);
    const dx = pc.x - this.position.x;
    const dy = pc.y - this.position.y;
    const dz = pc.z - this.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
    this.faceYaw = Math.atan2(dx, dz);

    switch (this.state) {
      default:
      case 'hover': {
        this.fuseCd -= dt;

        // Orbit target: circle the player with a weaving altitude.
        this.orbitAngle += dt * 0.85 * this.orbitDir;
        const orbitR = 5.5 + Math.sin(this.stateT * 0.6) * 1.5;
        const tx = player.position.x + Math.cos(this.orbitAngle) * orbitR;
        const tz = player.position.z + Math.sin(this.orbitAngle) * orbitR;
        const ty = player.position.y + 2.1 +
          Math.sin(this.stateT * 1.6 + this.orbitAngle) * 0.55;
        const mdx = tx - this.position.x;
        const mdy = ty - this.position.y;
        const mdz = tz - this.position.z;
        const mlen = Math.hypot(mdx, mdy, mdz) || 0.001;
        const spd = SK.speedGround ?? 6.5;
        let vx = (mdx / mlen) * spd;
        let vy = (mdy / mlen) * spd;
        let vz = (mdz / mlen) * spd;

        // Wall avoidance: probe ahead along the intended velocity and add
        // the surface normal so packs swirl around pillars, not into them.
        const probe = this._v.set(vx, vy, vz).normalize();
        const hit = ctx.physics.raycast(
          this._v2.set(this.position.x, this.position.y, this.position.z),
          probe, 1.8);
        if (hit) {
          vx += hit.normal.x * spd * 1.5;
          vz += hit.normal.z * spd * 1.5;
        }
        this.velocity.x = damp(this.velocity.x, vx, 3.2, dt);
        this.velocity.y = damp(this.velocity.y, vy, 3.2, dt);
        this.velocity.z = damp(this.velocity.z, vz, 3.2, dt);

        // Ignite inside the trigger band.
        if (this.fuseCd <= 0 && dist < (SK.diveTrigger ?? 8) && dist > 1.5) {
          this.state = 'fuse';
          this.stateT = 0;
          this._eyeBoost = 5;
          if (ctx.audio) {
            ctx.audio.play('skullCackle', {
              pos: [this.position.x, this.position.y + 0.4, this.position.z],
              vol: 0.8, rate: 0.8,
            });
          }
        }
        break;
      }

      // --------------------------------------------------------- fuse --
      case 'fuse': {
        // Creep in while the tell burns.
        this.velocity.x = damp(this.velocity.x, (dx / dist) * 2.2, 4, dt);
        this.velocity.y = damp(this.velocity.y, (dy / dist) * 1.4, 4, dt);
        this.velocity.z = damp(this.velocity.z, (dz / dist) * 2.2, 4, dt);
        if (this.stateT >= (SK.fuseTime ?? 0.65)) {
          this.state = 'dive';
          this.stateT = 0;
          this.diveT = 0;
          const spd = SK.diveSpeed ?? 12.5;
          this.velocity.set((dx / dist) * spd, (dy / dist) * spd, (dz / dist) * spd);
          if (ctx.audio) {
            ctx.audio.play('fireball', {
              pos: [this.position.x, this.position.y, this.position.z],
              vol: 0.6, rate: 1.5,
            });
          }
        }
        break;
      }

      // --------------------------------------------------------- dive --
      case 'dive': {
        this.diveT += dt;
        // Contact: detonate.
        if (dist < 1.15) {
          this._detonate();
          return;
        }
        // Overrun: blow up where it ends up rather than flying to the moon.
        if (this.diveT > 2.2) {
          this._detonate();
          return;
        }
        break;
      }
    }
  }

  /** Self-detonation: a real explosion with radial damage, then death. */
  _detonate() {
    if (this.dead) return;
    const ctx = this.ctx;
    const c = this.center(this._v);
    if (ctx.explosions) {
      // The skull is inside its own blast: shield it so the boom's radial
      // damage doesn't double-kill it before die() runs.
      this._detonating = true;
      ctx.explosions.boom([c.x, c.y, c.z],
        SK.detonateRadius ?? 2.4, SK.detonateDamage ?? 20,
        { knockback: 11, floorY: undefined });
      this._detonating = false;
    } else if (ctx.audio) {
      ctx.audio.play('explosion', { pos: [c.x, c.y, c.z], vol: 0.8 });
    }
    this.die(true);
  }

  /** Shield against its own blast (boom hits every body in radius). */
  damage(amount, dir, type) {
    if (this._detonating) return;
    super.damage(amount, dir, type);
  }

  // ------------------------------------------------------- presentation --
  animate(dt, hSpeed) {
    const t = this.ctx.mats?.clock.value ?? 0;

    // Flame tongues flicker individually; fuse/dive flares them all.
    const flare = this.state === 'fuse'
      ? 1 + (this.stateT / (SK.fuseTime ?? 0.65)) * 1.6
      : this.state === 'dive' ? 1.8 : 1;
    for (const f of this.flames) {
      const w = Math.sin(t * 14 + f.phase) * 0.35 + 0.65;
      f.mesh.scale.set(w * flare, (0.8 + w * 0.5) * flare, w * flare);
      f.mesh.position.y = f.baseY + Math.sin(t * 9 + f.phase) * 0.02;
    }
    // The flame material is shared across the swarm: the fuse strobe and the
    // settling back to rest are both safe to write from every skull (they
    // converge on the same values), and nothing here allocates.
    if (this.state === 'fuse') {
      this.flameMat.opacity = 0.55 + 0.4 * Math.sin(t * 40);
    } else {
      this.flameMat.opacity = damp(this.flameMat.opacity, 0.75, 6, dt);
    }

    // Jaw chatter, faster as it closes in.
    const chatter = this.state === 'hover' ? 6 : 22;
    this.jaw.rotation.x = Math.abs(Math.sin(t * chatter)) * 0.35;

    // Banking roll from lateral velocity so the flight path reads sinuous.
    this.group.rotation.z = damp(
      this.group.rotation.z,
      clamp(-this.velocity.x * 0.04, -0.5, 0.5) *
        Math.cos(this.group.rotation.y), 4, dt);

    // Eye flare (applied after the base _syncRig glow).
    if (this.state === 'fuse') {
      this.eyeMat.emissiveIntensity = 8 + 4 * Math.sin(t * 36);
    } else if (this.state === 'dive') {
      this.eyeMat.emissiveIntensity = 10;
    }

    // Ember trail: the wake that makes the swarm visible across the foundry.
    if (this.ctx.particles) {
      this.trailAcc += dt * (this.state === 'dive' ? 55 : 22);
      while (this.trailAcc >= 1) {
        this.trailAcc -= 1;
        this.ctx.particles.spawn('ember',
          [this.position.x + randRange(-0.1, 0.1),
           this.position.y + 0.25,
           this.position.z + randRange(-0.1, 0.1)], {
            count: 1, speed: [0.2, 1.1], life: [0.25, 0.7],
            size: randRange(3, 6), alpha: 0.8,
          });
      }
    }
  }
}