// ============================================================================
// src/ai/brute.js
// The armoured brute: a walking slab of plating that hunts in straight lines
// and hits like a freight lift.
// Rig: layered plate torso (demonArmor) over raw hide, low horned helm with
// red flaring eyes, shoulder pauldrons riding the arm pivots, oversized
// forearm/fist blocks, thick column legs, spine plates.
// AI states (behave):
//  - chase:    stomp towards the player; slam when adjacent; when the player
//              is in the charge band, plant and telegraph
//  - roar:     the charge telegraph — planted, eyes flare white-hot, a
//              positional bruteRoar, arms thrown wide, then the charge snaps
//  - charge:   flat-out straight line along a captured direction. Blocking
//              walls (blockedX/Z from the capsule solver) end it in a
//              shower of sparks and a stunned stagger; catching the player
//              deals charge damage plus a heavy radial shove
//  - stunned: wall impact recovery — slumped, armoured back exposed
// Stagger (from damage in the base class) is the glory-kill window: a
// staggered brute wobbles in place with flaring eyes until the chainsaw
// takes it or the window expires. staggers can also be forced via stagger()
// (director choreography).
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import { rand, randRange, TAU, damp } from '../core/loop.js';
import { Enemy } from './enemybase.js';

const B = TUNING.enemies.brute;

export class Brute extends Enemy {
  constructor(ctx, pos) {
    super(ctx, 'brute', pos);

    this.state = 'chase';           // chase | roar | charge | stunned
    this.stateT = 0;
    this.chargeCd = randRange(2.2, 3.6);
    this.slamCd = randRange(0.9, 1.7);
    this.chargeDir = new THREE.Vector3();
    this._eyeBoost = 0;
    this._v = new THREE.Vector3();

    if (ctx.audio) {
      ctx.audio.play('growl', {
        pos: [this.position.x, this.position.y + 1.6, this.position.z],
        vol: 0.55, rate: 0.7,
      });
    }
  }

  // --------------------------------------------------------------- rig ---
  buildBody() {
    const mats = this.ctx.mats;
    // Red eyes: the brute overrides the default eye material before the
    // base _addEye() calls run below.
    this.eyeMat = mats.get('eyeGlowRed').clone();
    const hide = mats.get('demonHide');
    const plate = mats.get('demonArmor');
    const bone = mats.get('demonBone');
    const g = this.group;
    const H = this.height;          // ~2.7 m of muscle and slag-plate

    // Barrel torso with a layered chest plate and belly band.
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(H * 0.42, H * 0.36, H * 0.28), hide);
    this.torso.position.set(0, H * 0.56, 0);
    g.add(this.torso);
    const chest = new THREE.Mesh(new THREE.BoxGeometry(H * 0.46, H * 0.24, H * 0.12), plate);
    chest.position.set(0, H * 0.6, H * 0.13);
    chest.rotation.x = -0.12;
    g.add(chest);
    const belly = new THREE.Mesh(new THREE.BoxGeometry(H * 0.4, H * 0.12, H * 0.3), plate);
    belly.position.set(0, H * 0.42, 0.02);
    g.add(belly);
    // Back plate stack.
    for (let i = 0; i < 3; i++) {
      const back = new THREE.Mesh(new THREE.BoxGeometry(H * 0.34, H * 0.09, H * 0.1), plate);
      back.position.set(0, H * (0.66 - i * 0.1), -H * 0.15);
      back.rotation.x = 0.25;
      g.add(back);
    }
    // Bone studs across the shoulders.
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 2; i++) {
        const stud = new THREE.Mesh(new THREE.ConeGeometry(H * 0.028, H * 0.09, 5), bone);
        stud.position.set(sx * H * (0.14 + i * 0.07), H * 0.72, -H * 0.05);
        stud.rotation.set(-0.5, 0, sx * 0.4);
        g.add(stud);
      }
    }

    // Low-slung head: wedge helm, two forward horns, deep-set red eyes.
    const head = new THREE.Group();
    head.position.set(0, H * 0.75, H * 0.1);
    const helm = new THREE.Mesh(new THREE.DodecahedronGeometry(H * 0.09, 0), plate);
    helm.scale.set(1.15, 0.85, 1.1);
    head.add(helm);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(H * 0.12, H * 0.045, H * 0.09), hide);
    jaw.position.set(0, -H * 0.055, H * 0.045);
    head.add(jaw);
    for (const sx of [-1, 1]) {
      // Each horn: three stacked cones curling forward and out.
      let hx = sx * H * 0.07, hy = H * 0.04, hz = 0;
      let tilt = 0.55;
      for (let s = 0; s < 3; s++) {
        const seg = new THREE.Mesh(new THREE.ConeGeometry(H * 0.022 * (1 - s * 0.25), H * 0.11, 5), bone);
        seg.position.set(hx, hy, hz);
        seg.rotation.set(tilt, 0, sx * (0.5 - s * 0.18));
        head.add(seg);
        hy += Math.cos(tilt) * H * 0.09;
        hz += Math.sin(tilt) * H * 0.07;
        hx += sx * H * 0.035;
        tilt += 0.35;
      }
      this._addEye(head, sx * H * 0.045, H * 0.005, H * 0.085, H * 0.017);
    }
    this.head = head;
    g.add(head);

    // Arms: shoulder pivots carry a pauldron, a thick upper arm, and a
    // forearm block ending in a fist the size of a torso.
    const mkArm = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * H * 0.26, H * 0.68, 0);
      const pauldron = new THREE.Mesh(new THREE.BoxGeometry(H * 0.16, H * 0.12, H * 0.18), plate);
      pauldron.position.set(side * H * 0.03, H * 0.02, 0);
      pivot.add(pauldron);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(H * 0.11, H * 0.22, H * 0.12), hide);
      upper.position.y = -H * 0.13;
      pivot.add(upper);
      const fore = new THREE.Group();
      fore.position.y = -H * 0.26;
      const fMesh = new THREE.Mesh(new THREE.BoxGeometry(H * 0.13, H * 0.2, H * 0.14), hide);
      fMesh.position.y = -H * 0.1;
      fore.add(fMesh);
      const fist = new THREE.Mesh(new THREE.BoxGeometry(H * 0.15, H * 0.12, H * 0.15), plate);
      fist.position.y = -H * 0.24;
      fore.add(fist);
      // Knuckle spikes.
      for (let k = 0; k < 3; k++) {
        const knuck = new THREE.Mesh(new THREE.ConeGeometry(H * 0.016, H * 0.06, 4), bone);
        knuck.position.set((k - 1) * H * 0.045, -H * 0.24, H * 0.08);
        knuck.rotation.x = Math.PI / 2.2;
        fore.add(knuck);
      }
      pivot.add(fore);
      pivot.rotation.x = -0.35;
      g.add(pivot);
      return { pivot, fore };
    };
    const armL = mkArm(-1);
    const armR = mkArm(1);
    this.limbs.armL = armL.pivot;
    this.limbs.armR = armR.pivot;

    // Legs: hip pivots with thigh and shin columns.
    const mkLeg = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * H * 0.14, H * 0.4, 0);
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(H * 0.13, H * 0.22, H * 0.15), hide);
      thigh.position.y = -H * 0.11;
      pivot.add(thigh);
      const shin = new THREE.Mesh(new THREE.BoxGeometry(H * 0.11, H * 0.2, H * 0.12), plate);
      shin.position.set(0, -H * 0.3, H * 0.015);
      pivot.add(shin);
      g.add(pivot);
      return pivot;
    };
    this.limbs.legL = mkLeg(-1);
    this.limbs.legR = mkLeg(1);

    g.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }

  // ---------------------------------------------------- director helper ---
  /** Force the glory-kill stagger window (tour choreography calls this). */
  stagger() {
    if (this.dead) return;
    this.staggered = true;
    this.staggerT = 4.5;
    this.state = 'chase';
    this.stateT = 0;
    this.velocity.set(0, 0, 0);
    if (this.ctx.audio) {
      this.ctx.audio.play('bruteRoar', {
        pos: [this.position.x, this.position.y + 1.5, this.position.z],
        vol: 0.8, rate: 0.6,
      });
    }
  }

  // ------------------------------------------------------------ AI core --
  behave(dt) {
    const ctx = this.ctx;
    const player = ctx.player;
    this.stateT += dt;
    this.chargeCd -= dt;
    this.slamCd -= dt;
    this._eyeBoost = Math.max(0, this._eyeBoost - dt * 6);

    if (!player || player.dead) {
      this.velocity.x = damp(this.velocity.x, 0, 4, dt);
      this.velocity.z = damp(this.velocity.z, 0, 4, dt);
      return;
    }

    const px = player.position.x - this.position.x;
    const pz = player.position.z - this.position.z;
    const dist = Math.hypot(px, pz) || 0.001;
    this.faceYaw = Math.atan2(px, pz);

    switch (this.state) {
      default:
      case 'chase': {
        // Adjacent slam: overhead double-fist ground pound.
        if (dist < (B.slamRange ?? 2.6) && this.slamCd <= 0) {
          this.slamCd = B.slamCooldown ?? 1.8;
          player.damage(
            B.slamDamage ?? 18,
            [px / dist, 0, pz / dist], 'melee');
          player.addImpulse((px / dist) * 7, 4.5, (pz / dist) * 7);
          if (ctx.explosions) ctx.explosions.shake.add(0.3);
          if (ctx.audio) {
            ctx.audio.play('land', {
              pos: [this.position.x, 0.5, this.position.z], vol: 1, rate: 0.7,
            });
          }
          if (ctx.particles) {
            ctx.particles.spawn('spark',
              [player.position.x, 0.15, player.position.z], {
                count: 10, dir: [0, 1, 0], spread: 1.3, speed: [2, 6],
              });
          }
          this.limbs.armR.rotation.x = -2.6;    // pound pose, animate() eases back
          this.limbs.armL.rotation.x = -2.6;
        }

        // Charge telegraph inside its engagement band.
        if (this.chargeCd <= 0 && dist > 3.5 && dist < 26) {
          this.state = 'roar';
          this.stateT = 0;
          this._eyeBoost = 4;
          if (ctx.audio) {
            ctx.audio.play('bruteRoar', {
              pos: [this.position.x, this.position.y + 1.6, this.position.z],
              vol: 1,
            });
          }
          break;
        }

        this.moveToward(player.position, B.speedGround ?? 4.2, dt, 6);
        break;
      }

      // ----------------------------------------------------- telegraph --
      case 'roar': {
        this.velocity.x = damp(this.velocity.x, 0, 10, dt);
        this.velocity.z = damp(this.velocity.z, 0, 10, dt);
        this.faceYaw = Math.atan2(px, pz);      // keep tracking during wind-up
        if (this.stateT >= (B.chargeWindup ?? 0.9)) {
          this.state = 'charge';
          this.stateT = 0;
          // Lock the line: the charge runs straight, dodging works.
          this.chargeDir.set(px / dist, 0, pz / dist);
          if (ctx.explosions) ctx.explosions.shake.add(0.25);
        }
        break;
      }

      // ------------------------------------------------------- charge --
      case 'charge': {
        const spd = B.chargeSpeed ?? 13;
        this.velocity.x = this.chargeDir.x * spd;
        this.velocity.z = this.chargeDir.z * spd;

        // Wall impact: the solver flags the blocked axes after integrate,
        // so this reads the previous step's collision state.
        if (this.blockedX || this.blockedZ) {
          this._wallImpact();
          break;
        }
        // Caught the player.
        const reach = this.radius + player.radius + 0.55;
        if (dist < reach) {
          player.damage(B.chargeDamage ?? 26, [this.chargeDir.x, 0, this.chargeDir.z], 'melee');
          player.addImpulse(
            this.chargeDir.x * 11, 5.5, this.chargeDir.z * 11);
          if (ctx.explosions) ctx.explosions.shake.add(0.55);
          if (ctx.audio) {
            ctx.audio.play('land', { vol: 1.1, rate: 0.55 });
          }
          this.state = 'stunned';
          this.stateT = 0;
          this.stunDur = 0.9;                   // brief recovery after connecting
          break;
        }
        // Ran out of road.
        if (this.stateT > 1.8) {
          this.state = 'chase';
          this.stateT = 0;
          this.chargeCd = B.chargeCooldown ?? 5.5;
        }
        break;
      }

      // ------------------------------------------------------ stunned --
      case 'stunned': {
        this.velocity.x = damp(this.velocity.x, 0, 6, dt);
        this.velocity.z = damp(this.velocity.z, 0, 6, dt);
        if (this.stateT >= (this.stunDur ?? B.stunTime ?? 1.7)) {
          this.state = 'chase';
          this.stateT = 0;
          this.chargeCd = B.chargeCooldown ?? 5.5;
        }
        break;
      }
    }
  }

  /** Wall impact ending a charge: sparks, debris, shake, long stun. */
  _wallImpact() {
    const ctx = this.ctx;
    this.state = 'stunned';
    this.stateT = 0;
    this.stunDur = B.stunTime ?? 1.7;
    this.chargeCd = B.chargeCooldown ?? 5.5;
    this.velocity.set(0, 0, 0);
    const fx = this.position.x + this.chargeDir.x * this.radius;
    const fz = this.position.z + this.chargeDir.z * this.radius;
    const fy = this.position.y + this.height * 0.55;
    if (ctx.particles) {
      ctx.particles.spawn('spark', [fx, fy, fz], {
        count: 18, dir: [-this.chargeDir.x, 0.35, -this.chargeDir.z],
        spread: 1.1, speed: [4, 12], life: [0.2, 0.55],
      });
      ctx.particles.spawn('debris', [fx, fy, fz], {
        count: 6, dir: [-this.chargeDir.x, 0.6, -this.chargeDir.z],
        spread: 1.3, speed: [3, 8], floor: 0,
      });
      ctx.particles.spawn('smoke', [fx, fy, fz], {
        count: 4, dir: [0, 0.6, 0], spread: 1.2, speed: [0.8, 2.2], size: 18,
      });
    }
    if (ctx.explosions) ctx.explosions.shake.add(0.45);
    if (ctx.audio) {
      ctx.audio.play('explosion', {
        pos: [fx, fy, fz], vol: 0.5, rate: 1.6,
      });
      ctx.audio.play('bruteRoar', {
        pos: [fx, fy, fz], vol: 0.7, rate: 0.55,
      });
    }
    if (ctx.decals) {
      ctx.decals.add('scorch', [fx, Math.max(0.4, fy - 0.6), fz],
        [-this.chargeDir.x, 0, -this.chargeDir.z], 1.2);
    }
  }

  // ---------------------------------------------------- limb animation --
  animate(dt, hSpeed) {
    const t = this.ctx.mats?.clock.value ?? 0;

    switch (this.state) {
      case 'roar': {
        // Arms thrown wide, head tipped back, whole frame trembling.
        this.limbs.armL.rotation.x = damp(this.limbs.armL.rotation.x, -2.7, 7, dt);
        this.limbs.armR.rotation.x = damp(this.limbs.armR.rotation.x, -2.7, 7, dt);
        this.limbs.armL.rotation.z = damp(this.limbs.armL.rotation.z, 0.5, 7, dt);
        this.limbs.armR.rotation.z = damp(this.limbs.armR.rotation.z, -0.5, 7, dt);
        this.head.rotation.x = damp(this.head.rotation.x, -0.5, 7, dt);
        this.group.position.y = this.position.y + Math.sin(t * 30) * 0.02;
        break;
      }
      case 'charge': {
        // Head down, arms pumped back like a battering ram.
        this.head.rotation.x = damp(this.head.rotation.x, 0.45, 8, dt);
        this.group.rotation.x = damp(this.group.rotation.x, 0.28, 6, dt);
        const phase = this.walkPhase += dt * 15;
        this.limbs.armL.rotation.x = 0.35 + Math.sin(phase) * 0.28;
        this.limbs.armR.rotation.x = 0.35 + Math.sin(phase + Math.PI) * 0.28;
        this.limbs.legL.rotation.x = Math.sin(phase) * 0.9;
        this.limbs.legR.rotation.x = Math.sin(phase + Math.PI) * 0.9;
        break;
      }
      case 'stunned': {
        // Slumped over, arms dangling, slow pained sway.
        this.group.rotation.x = damp(this.group.rotation.x, 0.5, 5, dt);
        this.head.rotation.x = damp(this.head.rotation.x, 0.5, 5, dt);
        this.limbs.armL.rotation.x = damp(this.limbs.armL.rotation.x, 0.3, 5, dt);
        this.limbs.armR.rotation.x = damp(this.limbs.armR.rotation.x, 0.35, 5, dt);
        this.group.rotation.z = Math.sin(t * 2.2) * 0.05;
        break;
      }
      default: {
        // Heavy stomp walk: legs drive, arms sway in opposition.
        this.group.rotation.x = damp(this.group.rotation.x, 0.08, 6, dt);
        this.group.rotation.z = damp(this.group.rotation.z, 0, 6, dt);
        this.head.rotation.x = damp(this.head.rotation.x, 0, 6, dt);
        this.limbs.armL.rotation.z = damp(this.limbs.armL.rotation.z, 0, 6, dt);
        this.limbs.armR.rotation.z = damp(this.limbs.armR.rotation.z, 0, 6, dt);
        this.walkPhase += dt * (1.6 + hSpeed * 1.1);
        const s = Math.sin(this.walkPhase) * Math.min(1, hSpeed / 4) * 0.55;
        this.limbs.legL.rotation.x = s;
        this.limbs.legR.rotation.x = -s;
        // Ease slam poses back towards the carrying swing.
        this.limbs.armL.rotation.x = damp(this.limbs.armL.rotation.x, -0.35 - s * 0.35, 5, dt);
        this.limbs.armR.rotation.x = damp(this.limbs.armR.rotation.x, -0.35 + s * 0.35, 5, dt);
        break;
      }
    }

    // Eye flare rides on top of the base glow (animate() runs after
    // _syncRig, so this wins).
    this.eyeMat.emissiveIntensity += this._eyeBoost;
    if (this.staggered) this.eyeMat.emissiveIntensity += 2;
  }
}