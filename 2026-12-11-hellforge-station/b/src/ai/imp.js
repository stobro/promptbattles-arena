// ============================================================================
// src/ai/imp.js
// The imp: lean climbing demon with glowing eyes and a fireball arm.
// Rig: hunched hide torso, horned skull head with two flaring eyes, two
// articulated arms (shoulder pivots + claw hands) and digitigrade legs,
// bone spurs down the spine.
// AI states (behave):
//  - ground:   chase the player; throw wind-up when in sight, leap when
//              close, claw when adjacent
//  - windup:   planted, arm raised, a fireball grows in the claw hand
//              (telegraph glow), then throwFireball() releases through the
//              'enemyShoot' emitter into the shared projectile pools
//  - climb:    attaches to a climbable wall found by raycast (the corridor
//              breach, reactor walls), scuttles upward with alternating
//              reach-grab limb animation, then perches
//  - perch:    clings, sways, tracks the player, then leaps off in a
//              ballistic arc towards them
// Fireball wind-ups, throws, growls and cackles are positional so a wall of
//              climbing imps reads (and sounds) like an infestation.
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import { rand, randRange, TAU } from '../core/loop.js';
import { Enemy } from './enemybase.js';

const IMP = TUNING.enemies.imp;

export class Imp extends Enemy {
  constructor(ctx, pos) {
    // super() MUST run before any `this` access — the base constructor
    // builds the physics body state, the rig group and calls buildBody().
    // Per-instance AI state is initialised afterwards.
    super(ctx, 'imp', pos);

    this.state = 'ground';
    this.stateT = 0;
    this.throwCd = randRange(0.6, IMP.throwCooldown);
    this.meleeCd = 0;
    this.leapCd = randRange(0.5, 1.5);
    this.climbCd = randRange(1.5, 4);
    this.windT = 0;
    this.wallNormal = new THREE.Vector3();
    this.perchT = 0;
    this.climbMax = 6.5;

    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    // Occasional hiss so the horde stays audible before it's visible.
    if (rand() < 0.5 && ctx.audio) {
      ctx.audio.play('growl', {
        pos: [this.position.x, 1.4, this.position.z], vol: 0.4, rate: 1.4,
      });
    }
  }

  // ------------------------------------------------------------- rig ----
  buildBody() {
    const mats = this.ctx.mats;
    const hide = mats.get('demonHide');
    const bone = mats.get('demonBone');
    const g = this.group;

    // Hunched torso, leaning forward on the hunt.
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.62, 0.34), hide);
    this.torso.position.set(0, 1.02, 0.02);
    this.torso.rotation.x = 0.28;
    g.add(this.torso);

    // Ribcage ridges.
    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.05, 0.3), bone);
      rib.position.set(0, 1.16 - i * 0.14, 0.06);
      rib.rotation.x = 0.28;
      g.add(rib);
    }

    // Spine spurs.
    for (let i = 0; i < 4; i++) {
      const spur = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 5), bone);
      spur.position.set(0, 1.28 - i * 0.14, -0.18);
      spur.rotation.x = -0.9;
      g.add(spur);
    }

    // Head: wedge skull with horns and eyes facing +Z.
    const head = new THREE.Group();
    head.position.set(0, 1.42, 0.14);
    const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 0), hide);
    skull.scale.set(1, 0.9, 1.15);
    head.add(skull);
    const jaw = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 5), bone);
    jaw.position.set(0, -0.12, 0.1);
    jaw.rotation.x = Math.PI / 2.2;
    head.add(jaw);
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.26, 5), bone);
      horn.position.set(sx * 0.1, 0.14, -0.02);
      horn.rotation.set(-0.4, 0, sx * 0.45);
      head.add(horn);
      this._addEye(head, sx * 0.07, 0.02, 0.15, 0.045);
    }
    this.head = head;
    g.add(head);

    // Arms: shoulder pivots with forearm + claw, reaching forward.
    const mkArm = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.3, 1.24, 0.05);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.4, 0.12), hide);
      upper.position.y = -0.2;
      pivot.add(upper);
      const fore = new THREE.Group();
      fore.position.y = -0.4;
      const fMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.34, 0.1), hide);
      fMesh.position.y = -0.17;
      fore.add(fMesh);
      for (let c = 0; c < 3; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.12, 4), bone);
        claw.position.set((c - 1) * 0.045, -0.38, 0.02);
        claw.rotation.x = Math.PI;
        fore.add(claw);
      }
      pivot.add(fore);
      pivot.rotation.x = -0.5;    // arms hang reaching forward
      g.add(pivot);
      return { pivot, fore };
    };
    const armL = mkArm(-1);
    const armR = mkArm(1);
    this.limbs.armL = armL.pivot;
    this.limbs.armR = armR.pivot;
    this.foreR = armR.fore;
    this.foreL = armL.fore;

    // Fireball charge glow, hidden in the right claw until wind-up.
    this.handGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 10, 8),
      this.ctx.mats.get('fireball'));
    this.handGlow.visible = false;
    this.handGlow.position.set(0, -0.45, 0.05);
    this.foreR.add(this.handGlow);

    // Legs: hip pivots, thigh + shin, digitigrade stance.
    const mkLeg = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.16, 0.78, 0);
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.42, 0.16), hide);
      thigh.position.y = -0.21;
      pivot.add(thigh);
      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.4, 0.12), hide);
      shin.position.set(0, -0.58, 0.05);
      shin.rotation.x = 0.25;
      pivot.add(shin);
      g.add(pivot);
      return pivot;
    };
    this.limbs.legL = mkLeg(-1);
    this.limbs.legR = mkLeg(1);

    // Cast soft shadows: a climbing imp's silhouette on the wall sells it.
    g.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.eyeMat.emissiveIntensity = 3.4;
  }

  // ------------------------------------------------------------ fireball --
  throwFireball() {
    const ctx = this.ctx;
    const player = ctx.player;
    this.handGlow.visible = false;

    // Launch from the raised claw's world position.
    const from = new THREE.Vector3();
    this.foreR.getWorldPosition(from);
    const to = player
      ? this._v.set(
        player.position.x, player.position.y + 1.1, player.position.z)
      : this._v.set(this.position.x, this.position.y + 1, this.position.z + 5);
    const dir = to.clone().sub(from).normalize();
    // Small inaccuracy so a wall of imps bracketed-fireballs the player.
    dir.x += randRange(-0.03, 0.03);
    dir.y += randRange(-0.02, 0.02);
    dir.z += randRange(-0.03, 0.03);
    dir.normalize();

    if (ctx.emitter) {
      ctx.emitter.emit('enemyShoot', {
        kind: 'fireball',
        pos: [from.x, from.y, from.z],
        dir: [dir.x, dir.y, dir.z],
        speed: IMP.fireballSpeed,
        damage: IMP.fireballDamage,
      });
    }
    if (ctx.audio) {
      ctx.audio.play('fireball', {
        pos: [from.x, from.y, from.z], vol: 0.85,
      });
    }
    if (ctx.particles) {
      ctx.particles.spawn('ember', [from.x, from.y, from.z], {
        count: 6, speed: [1, 3], life: [0.2, 0.6], size: 6,
      });
    }
    this.throwCd = IMP.throwCooldown * randRange(0.85, 1.2);
  }

  // --------------------------------------------------------- wall senses --
  /** Nearest climbable wall within reach: 8 horizontal probes. */
  _findWall() {
    const ctx = this.ctx;
    const origin = this._v2.set(
      this.position.x, this.position.y + 1.0, this.position.z);
    let best = null;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const dir = this._v.set(Math.cos(a), 0, Math.sin(a));
      const hit = ctx.physics.raycast(origin, dir, 2.2);
      if (hit && hit.climbable && (!best || hit.dist < best.dist)) {
        best = hit;
      }
    }
    return best;
  }

  // ------------------------------------------------------------ AI core --
  behave(dt) {
    const ctx = this.ctx;
    const player = ctx.player;
    const d = IMP;
    this.stateT += dt;
    this.throwCd -= dt;
    this.meleeCd -= dt;
    this.leapCd -= dt;
    this.climbCd -= dt;

    if (!player || player.dead) {
      this.velocity.x = damp(this.velocity.x, 0, 4, dt);
      this.velocity.z = damp(this.velocity.z, 0, 4, dt);
      return;
    }

    const px = player.position.x - this.position.x;
    const pz = player.position.z - this.position.z;
    const dist = Math.hypot(px, pz);
    this.faceYaw = Math.atan2(px, pz);

    switch (this.state) {
      // --------------------------------------------------------- ground --
      default:
      case 'ground': {
        this.flying = false;

        // Adjacent: claw swipe.
        if (dist < d.meleeRange && this.meleeCd <= 0 && this.onGround) {
          this.meleeCd = d.meleeCooldown;
          player.damage(d.meleeDamage, [px / (dist || 1), 0, pz / (dist || 1)], 'melee');
          this.limbs.armR.rotation.x = -1.8;   // swipe pose, animate() eases back
        }

        // Fireball wind-up: needs sight and range.
        if (this.throwCd <= 0 && dist > 4.5 && dist < 30) {
          const eye = this._v.set(
            this.position.x, this.position.y + 1.4, this.position.z);
          const target = this._v2.set(
            player.position.x, player.position.y + 1.1, player.position.z);
          if (ctx.physics.sightline(eye, target)) {
            this.state = 'windup';
            this.windT = 0;
            this.velocity.x = damp(this.velocity.x, 0, 10, dt);
            this.velocity.z = damp(this.velocity.z, 0, 10, dt);
            this.handGlow.visible = true;
            this.handGlow.scale.setScalar(0.25);
            if (ctx.audio) {
              ctx.audio.play('fireball', {
                pos: [this.position.x, 1.4, this.position.z], vol: 0.35, rate: 1.7,
              });
            }
            break;
          }
        }

        // Leap attack inside its band.
        if (dist < d.leapRange && dist > 2 && this.leapCd <= 0 && this.onGround) {
          this.leapCd = 2.6;
          this.velocity.set(
            (px / (dist || 1)) * d.leapSpeed, 5.2, (pz / (dist || 1)) * d.leapSpeed);
          this.onGround = false;
          break;
        }

        // Wall climb: distant player or just sometimes, to flank vertically.
        if (this.climbCd <= 0 && this.onGround &&
            (dist > 9 || rand() < dt * 0.12)) {
          const wall = this._findWall();
          if (wall) {
            this.state = 'climb';
            this.stateT = 0;
            this.flying = true;
            this.wallNormal.copy(wall.normal);
            // Press into the wall surface.
            this.position.x = wall.point.x + wall.normal.x * (this.radius + 0.02);
            this.position.z = wall.point.z + wall.normal.z * (this.radius + 0.02);
            this.faceYaw = Math.atan2(-wall.normal.x, -wall.normal.z);
            this.climbCd = randRange(3.5, 7);
            if (ctx.audio) {
              ctx.audio.play('growl', {
                pos: [this.position.x, this.position.y + 1, this.position.z],
                vol: 0.4, rate: 1.5,
              });
            }
            break;
          }
        }

        // Chase.
        this.moveToward(player.position, d.speedGround, dt);
        break;
      }

      // --------------------------------------------------------- windup --
      case 'windup': {
        this.velocity.x = damp(this.velocity.x, 0, 10, dt);
        this.velocity.z = damp(this.velocity.z, 0, 10, dt);
        this.windT += dt;
        const k = clamp01(this.windT / d.throwWindup);
        this.handGlow.scale.setScalar(0.25 + k * 0.95);
        if (this.windT >= d.throwWindup) {
          this.state = 'ground';
          this.stateT = 0;
          this.throwFireball();
        }
        // Losing sight mid-wind cancels the throw (duck behind cover works).
        if (this.windT < d.throwWindup && rand() < dt * 0.5) {
          const eye = this._v.set(
            this.position.x, this.position.y + 1.4, this.position.z);
          const target = this._v2.set(
            player.position.x, player.position.y + 1.1, player.position.z);
          if (!ctx.physics.sightline(eye, target)) {
            this.state = 'ground';
            this.stateT = 0;
            this.handGlow.visible = false;
            this.throwCd = 0.8;
          }
        }
        break;
      }

      // ---------------------------------------------------------- climb --
      case 'climb': {
        this.flying = true;
        // Verify the wall is still under the claws.
        const origin = this._v.set(
          this.position.x, this.position.y + 1.0, this.position.z);
        const probe = this._v2.copy(this.wallNormal).multiplyScalar(-1);
        const hit = ctx.physics.raycast(origin, probe, this.radius + 0.7);
        if (!hit || !hit.climbable || this.position.y > this.climbMax) {
          // Top out: perch, or drop if the wall vanished.
          this.state = hit ? 'perch' : 'ground';
          this.perchT = randRange(1.0, 2.0);
          if (!hit) {
            this.flying = false;
            this.stateT = 0;
          }
          this.velocity.set(0, 0, 0);
          break;
        }
        this.position.x = hit.point.x + this.wallNormal.x * (this.radius + 0.02);
        this.position.z = hit.point.z + this.wallNormal.z * (this.radius + 0.02);
        // Scuttle upward with a slight sideways meander.
        const weave = Math.sin(this.stateT * 2.4) * 0.8;
        this.velocity.set(
          this.wallNormal.z * weave, IMP.speedClimb, -this.wallNormal.x * weave);
        break;
      }

      // --------------------------------------------------------- perch --
      case 'perch': {
        this.flying = true;
        this.velocity.set(0, 0, 0);
        this.perchT -= dt;
        this.faceYaw = Math.atan2(px, pz);
        // A perched imp is a tormentor: it can still throw.
        if (this.throwCd <= 0 && dist > 4 && dist < 30) {
          this.state = 'windup';
          this.windT = 0;
          this.handGlow.visible = true;
          this.handGlow.scale.setScalar(0.25);
          break;
        }
        // Drop off the wall onto the player.
        if (this.perchT <= 0) {
          this.state = 'ground';
          this.stateT = 0;
          this.flying = false;
          this.velocity.set(
            (px / (dist || 1)) * 7, 3.2, (pz / (dist || 1)) * 7);
        }
        break;
      }
    }
  }

  // -------------------------------------------------------- limb cycles --
  animate(dt, hSpeed) {
    const t = this.ctx.mats?.clock.value ?? 0;
    switch (this.state) {
      case 'climb': {
        // Alternating reach-grab: arms pump in opposition, legs tucked.
        const phase = this.walkPhase += dt * 7;
        this.limbs.armL.rotation.x = -2.4 + Math.sin(phase) * 0.9;
        this.limbs.armR.rotation.x = -2.4 + Math.sin(phase + Math.PI) * 0.9;
        this.limbs.legL.rotation.x = 0.8 + Math.sin(phase) * 0.25;
        this.limbs.legR.rotation.x = 0.8 + Math.sin(phase + Math.PI) * 0.25;
        this.group.rotation.x = 0.5;    // belly to the wall
        break;
      }
      case 'perch': {
        this.group.rotation.x = 0.45;
        const sway = Math.sin(t * 1.7 + this.walkPhase) * 0.12;
        this.limbs.armL.rotation.x = -2.1 + sway;
        this.limbs.armR.rotation.x = -2.1 - sway;
        this.limbs.legL.rotation.x = 0.9;
        this.limbs.legR.rotation.x = 0.9;
        break;
      }
      case 'windup': {
        this.group.rotation.x = 0.1;
        // Right arm cranks back overhead, claw burning.
        this.limbs.armR.rotation.x = damp(this.limbs.armR.rotation.x, -2.9, 10, dt);
        this.limbs.armL.rotation.x = damp(this.limbs.armL.rotation.x, -0.3, 8, dt);
        break;
      }
      default: {
        this.group.rotation.x = damp(this.group.rotation.x, 0.12, 6, dt);
        this.handGlow.visible = false;
        super.animate(dt, hSpeed);
        // Keep the climbing swing range from leaking into the walk cycle.
        this.limbs.armL.rotation.x = damp(
          this.limbs.armL.rotation.x, -0.5, 6, dt);
        if (this.state === 'ground' &&
            this.meleeCd < IMP.meleeCooldown - 0.3) {
          this.limbs.armR.rotation.x = damp(
            this.limbs.armR.rotation.x, -0.5, 6, dt);
        }
        // Airborne tuck during leaps.
        if (!this.onGround && !this.flying) {
          this.limbs.legL.rotation.x = damp(this.limbs.legL.rotation.x, 0.7, 8, dt);
          this.limbs.legR.rotation.x = damp(this.limbs.legR.rotation.x, 0.5, 8, dt);
        }
        break;
      }
    }
  }
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}