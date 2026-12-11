// ============================================================================
// src/ai/warden.js
// The Warden of the Forge: the breach chamber boss.
//  - giant horned rig (hide, basalt-crusted plates, a breathing wardenCore
//    chest weak point behind guard ribs, stacked-cone horns, massive limbs)
//  - rise(): climbs out of the rise pit below the torn-open floor — damage
//    is heavily reduced while emerging; the HUD boss bar appears when it
//    plants its feet and the music jumps to boss intensity
//  - phases come from the boss table in data/waves.js (health-fraction
//    bands): rise -> wrath (denser volleys) -> summons (calls imps, double
//    ground slams). Each shift triggers a roar and a tempo push.
//  - attacks, sequenced through this.attack = { kind, t }:
//      volley:  fan of fireballs through the shared 'enemyShoot' emitter
//      slam:    wind-up, then a radial ground blast via Explosions.boom()
//               (self-shielded), optionally chained twice
//      summon:  imps pour in around the boss through the spawner
//  - die() is a staged fall: a long collapse forwards, a mega explosion
//    with slow motion, secondary detonations, the 'bossDead' emitter event
//    (which unlocks the EXIT door), health bursting out, then the corpse
//    sinks into the floor and releases.
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import { WAVES } from '../data/waves.js';
import { LEVEL } from '../data/level.js';
import { clamp, damp, lerp, rand, randRange, TAU, smoothstep } from '../core/loop.js';
import { Enemy } from './enemybase.js';

const W = TUNING.enemies.warden;

export class Warden extends Enemy {
  constructor(ctx) {
    const pit = LEVEL.breach.risePit;
    super(ctx, 'warden', [pit.center[0], -pit.depth + 0.6, pit.center[2]]);

    this.state = 'dormant';         // dormant | rising | combat
    this.flying = true;             // manual position control until planted
    this.startY = -pit.depth + 0.6;
    this.riseT = 0;
    this.riseDur = W.riseTime ?? 3.4;

    this.maxHealth = this.health;
    this.mass = Math.max(this.mass, 10);    // barely shoved by splash
    this.volleyCd = 2.4;
    this.slamCd = 5;
    this.summonCd = 6;
    this.attack = null;             // { kind: 'volley'|'slam'|'summon', t }
    this._slamFollow = -1;          // chained second slam timer
    this._slamImmune = false;
    this._lastPhase = null;

    // Staged death state.
    this.deathT = 0;
    this.deathExploded = false;
    this.deathBooms = 0;
    this.boomT = 0;
    this.slowmoT = 0;
    this.onDeath = null;            // director hook, called once

    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
  }

  // --------------------------------------------------------------- rig ---
  buildBody() {
    const mats = this.ctx.mats;
    const hide = mats.get('wardenHide');
    const plate = mats.get('demonArmor');
    const bone = mats.get('demonBone');
    const g = this.group;
    const u = this.height / 5;       // proportion unit for a ~5 m colossus

    // Torso mass with a basalt crust mantle.
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(1.7 * u, 2.0 * u, 1.1 * u), hide);
    this.torso.position.y = 3.05 * u;
    g.add(this.torso);
    const mantle = new THREE.Mesh(new THREE.BoxGeometry(1.95 * u, 0.6 * u, 1.25 * u), plate);
    mantle.position.y = 3.9 * u;
    g.add(mantle);
    const belly = new THREE.Mesh(new THREE.BoxGeometry(1.5 * u, 0.7 * u, 1.0 * u), plate);
    belly.position.y = 2.3 * u;
    g.add(belly);

    // Chest core: the exposed weak point behind guard ribs.
    const coreMat = mats.get('wardenCore');
    this.core = new THREE.Mesh(new THREE.SphereGeometry(0.34 * u, 14, 12), coreMat);
    this.core.position.set(0, 3.1 * u, 0.56 * u);
    g.add(this.core);
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 2; i++) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.1 * u, 0.85 * u, 0.12 * u), bone);
        rib.position.set(sx * (0.22 + i * 0.24) * u, 3.1 * u, 0.62 * u);
        rib.rotation.z = sx * 0.18;
        g.add(rib);
      }
    }
    const coreHousing = new THREE.Mesh(
      new THREE.TorusGeometry(0.42 * u, 0.09 * u, 8, 20), plate);
    coreHousing.position.copy(this.core.position);
    g.add(coreHousing);

    // Head: wedge skull, two colossal stacked-cone horns, ember eyes.
    const head = new THREE.Group();
    head.position.set(0, 4.35 * u, 0.15 * u);
    const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.34 * u, 0), hide);
    skull.scale.set(1.1, 0.9, 1.2);
    head.add(skull);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.4 * u, 0.14 * u, 0.34 * u), bone);
    jaw.position.set(0, -0.22 * u, 0.16 * u);
    head.add(jaw);
    for (const sx of [-1, 1]) {
      this._addEye(head, sx * 0.15 * u, 0.02 * u, 0.3 * u, 0.055 * u);
      // Horn: four tapering cone segments curling out and up.
      let hx = sx * 0.24 * u, hy = 0.2 * u, hz = 0;
      let tilt = 0.4, yawTilt = sx * 0.9;
      for (let s = 0; s < 4; s++) {
        const seg = new THREE.Mesh(
          new THREE.ConeGeometry(0.11 * u * (1 - s * 0.2), 0.5 * u * (1 - s * 0.12), 6),
          bone);
        seg.position.set(hx, hy, hz);
        seg.rotation.set(tilt, 0, yawTilt);
        head.add(seg);
        hy += Math.cos(tilt) * Math.cos(yawTilt) * 0.38 * u;
        hz += Math.sin(tilt) * 0.3 * u;
        hx += sx * Math.abs(Math.sin(yawTilt)) * 0.34 * u;
        tilt += 0.28;
        yawTilt *= 0.7;
      }
    }
    this.head = head;
    g.add(head);

    // Arms: shoulder pivots, pauldron shards, huge forearms and fists.
    const mkArm = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 1.05 * u, 3.7 * u, 0);
      const pauldron = new THREE.Mesh(new THREE.ConeGeometry(0.34 * u, 0.7 * u, 5), plate);
      pauldron.position.set(side * 0.1 * u, 0.28 * u, 0);
      pauldron.rotation.z = side * 0.5;
      pivot.add(pauldron);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.36 * u, 0.9 * u, 0.4 * u), hide);
      upper.position.y = -0.55 * u;
      pivot.add(upper);
      const fore = new THREE.Group();
      fore.position.y = -1.0 * u;
      const fMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42 * u, 0.85 * u, 0.44 * u), hide);
      fMesh.position.y = -0.42 * u;
      fore.add(fMesh);
      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.5 * u, 0.42 * u, 0.5 * u), plate);
      fist.position.y = -0.98 * u;
      fore.add(fist);
      for (let k = 0; k < 3; k++) {
        const knuck = new THREE.Mesh(new THREE.ConeGeometry(0.05 * u, 0.2 * u, 4), bone);
        knuck.position.set((k - 1) * 0.14 * u, -0.98 * u, 0.26 * u);
        knuck.rotation.x = Math.PI / 2.2;
        fore.add(knuck);
      }
      pivot.add(fore);
      pivot.rotation.x = -0.25;
      g.add(pivot);
      return pivot;
    };
    this.limbs.armL = mkArm(-1);
    this.limbs.armR = mkArm(1);

    // Legs: column thighs into broad shin blocks.
    const mkLeg = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.55 * u, 1.9 * u, 0);
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.44 * u, 1.0 * u, 0.5 * u), hide);
      thigh.position.y = -0.55 * u;
      pivot.add(thigh);
      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.38 * u, 0.9 * u, 0.42 * u), plate);
      shin.position.set(0, -1.55 * u, 0.05 * u);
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

  // ------------------------------------------------------------- phases --
  /** Current phase record from data/waves.js based on the health fraction. */
  get phase() {
    const frac = this.health / this.maxHealth;
    let cur = WAVES.boss[0];
    for (const p of WAVES.boss) {
      if (frac <= p.startsAt) cur = p;    // last band whose gate we've passed
    }
    return cur;
  }

  /** Begin the emergence (spawner or director trigger). */
  rise() {
    if (this.state !== 'dormant') return;
    this.state = 'rising';
    this.riseT = 0;
    const ctx = this.ctx;
    if (ctx.audio) {
      ctx.audio.play('wardenRoar', {
        pos: [this.position.x, 1, this.position.z], vol: 1.2,
      });
    }
    if (ctx.hud) ctx.hud.caption('WARDEN OF THE FORGE', 3);
  }

  // ------------------------------------------------------------- update --
  update(dt) {
    if (this.removed) return;
    if (this.dead) {
      this._updateDeath(dt);
      return;
    }
    if (this.state === 'dormant') return;         // waiting in the pit
    if (this.state === 'rising') {
      this._updateRise(dt);
      return;
    }

    // Phase shift hooks (roar + music tempo push).
    const ph = this.phase;
    if (ph !== this._lastPhase) {
      const first = this._lastPhase === null;
      this._lastPhase = ph;
      if (!first) this._onPhaseShift(ph);
    }

    super.update(dt);
  }

  _updateRise(dt) {
    const ctx = this.ctx;
    this.riseT += dt;
    const k = smoothstep(clamp(this.riseT / this.riseDur, 0, 1));
    this.position.y = lerp(this.startY, 0, k);
    this.group.position.copy(this.position);
    this.group.rotation.y = this.faceYaw;

    // Continuous quake + embers vomiting out of the pit.
    if (ctx.explosions) ctx.explosions.shake.add(Math.min(0.4, dt * 1.1));
    if (ctx.particles && rand() < dt * 22) {
      ctx.particles.spawn('ember',
        [this.position.x + randRange(-2, 2), 0.2,
         this.position.z + randRange(-2, 2)], {
          count: 2, dir: [0, 1, 0], spread: 0.7, speed: [2, 6],
          life: [0.5, 1.4], size: 7,
        });
    }

    if (this.riseT >= this.riseDur) {
      this.state = 'combat';
      this.flying = false;               // hand over to the capsule solver
      this.position.y = 0.001;
      if (ctx.explosions) ctx.explosions.shake.add(0.9);
      if (ctx.hud) ctx.hud.bossBar(true, 1);
      if (ctx.audio) {
        ctx.audio.play('wardenRoar', {
          pos: [this.position.x, 3, this.position.z], vol: 1.3, rate: 1.1,
        });
      }
      if (ctx.music) {
        ctx.music.setIntensity(4);
        ctx.music.setTempo(142);
      }
    }
  }

  _onPhaseShift(ph) {
    const ctx = this.ctx;
    if (ctx.audio) {
      ctx.audio.play('wardenRoar', {
        pos: [this.position.x, 3, this.position.z], vol: 1.1, rate: 1.25,
      });
    }
    if (ctx.explosions) ctx.explosions.shake.add(0.5);
    if (ctx.music) {
      ctx.music.setIntensity(4);
      ctx.music.setTempo(142 + (3 - Math.round(ph.startsAt * 10)) * 4);
    }
  }

  // --------------------------------------------------------------- AI ---
  behave(dt) {
    const ctx = this.ctx;
    const player = ctx.player;
    if (!player || player.dead) {
      this.velocity.x = damp(this.velocity.x, 0, 4, dt);
      this.velocity.z = damp(this.velocity.z, 0, 4, dt);
      return;
    }

    const px = player.position.x - this.position.x;
    const pz = player.position.z - this.position.z;
    const dist = Math.hypot(px, pz) || 0.001;
    this.faceYaw = Math.atan2(px, pz);

    this.volleyCd -= dt;
    this.slamCd -= dt;
    this.summonCd -= dt;

    // Chained second slam (phase 3).
    if (this._slamFollow > 0) {
      this._slamFollow -= dt;
      if (this._slamFollow <= 0) this._doSlam();
    }

    // ------------------------------------------------- attack sequencing --
    if (this.attack) {
      this.velocity.x = damp(this.velocity.x, 0, 8, dt);
      this.velocity.z = damp(this.velocity.z, 0, 8, dt);
      this.attack.t += dt;
      const ph = this.phase;
      switch (this.attack.kind) {
        case 'volley':
          if (this.attack.t >= 0.7) {
            this._fireVolley(ph);
            this.attack = null;
            this.volleyCd = ph.volleyCooldown;
          }
          break;
        case 'slam':
          if (this.attack.t >= 0.55) {
            this._doSlam();
            this.attack = null;
            this.slamCd = ph.slamCooldown;
            if (ph.slamDouble) this._slamFollow = 0.7;
          }
          break;
        case 'summon':
          if (this.attack.t >= 0.9) {
            this._doSummon(ph);
            this.attack = null;
            this.summonCd = ph.summonCooldown;
          }
          break;
      }
      return;
    }

    // ------------------------------------------------------ pick attack --
    const ph = this.phase;
    if (this.slamCd <= 0 && dist < (W.slamRange ?? 7.5)) {
      this.attack = { kind: 'slam', t: 0 };
      return;
    }
    if (ph.summonCooldown !== Infinity && this.summonCd <= 0) {
      this.attack = { kind: 'summon', t: 0 };
      if (ctx.audio) {
        ctx.audio.play('wardenRoar', {
          pos: [this.position.x, 3, this.position.z], vol: 1, rate: 0.85,
        });
      }
      return;
    }
    if (this.volleyCd <= 0 && dist > 5 && dist < 45) {
      const eye = this._v.set(this.position.x, this.position.y + 3.4, this.position.z);
      const target = this._v2.set(
        player.position.x, player.position.y + 1.1, player.position.z);
      if (ctx.physics.sightline(eye, target)) {
        this.attack = { kind: 'volley', t: 0 };
        return;
      }
    }

    // Otherwise: grind towards the player, heavy and inevitable.
    this.moveToward(player.position, ph.moveSpeed, dt, 3.2);
  }

  // ------------------------------------------------------------ attacks --
  /** Fan of fireballs from the raised fists through the shared emitter. */
  _fireVolley(ph) {
    const ctx = this.ctx;
    const player = ctx.player;
    if (!player) return;
    const n = ph.volleyCount ?? 5;
    this.limbs.armR.getWorldPosition(this._v);
    this._v.y += 0.5;
    const to = this._v2.set(
      player.position.x, player.position.y + 1.1, player.position.z);
    const base = to.clone().sub(this._v).normalize();
    for (let i = 0; i < n; i++) {
      // Fan the shots across a horizontal arc so dodging means moving.
      const spread = (i - (n - 1) / 2) * 0.09;
      const cos = Math.cos(spread), sin = Math.sin(spread);
      const dx = base.x * cos - base.z * sin;
      const dz = base.x * sin + base.z * cos;
      ctx.emitter?.emit('enemyShoot', {
        kind: 'fireball',
        pos: [this._v.x, this._v.y, this._v.z],
        dir: [dx, base.y + randRange(-0.015, 0.015), dz],
        speed: W.volleySpeed ?? 13,
        damage: W.volleyDamage ?? 16,
      });
    }
    if (ctx.audio) {
      ctx.audio.play('fireball', {
        pos: [this._v.x, this._v.y, this._v.z], vol: 1.1, rate: 0.7,
      });
    }
  }

  /** Ground slam: radial blast in front, self-shielded from its own boom. */
  _doSlam() {
    const ctx = this.ctx;
    const fx = this.position.x + Math.sin(this.faceYaw) * 2.4;
    const fz = this.position.z + Math.cos(this.faceYaw) * 2.4;
    this._slamImmune = true;
    if (ctx.explosions) {
      ctx.explosions.boom([fx, 0.6, fz],
        W.slamRadius ?? 5, W.slamDamage ?? 28,
        { knockback: 17, floorY: 0 });
      ctx.explosions.shake.add(0.6);
    } else if (ctx.audio) {
      ctx.audio.play('explosion', { pos: [fx, 0.6, fz], vol: 1 });
    }
    this._slamImmune = false;
    if (ctx.audio) {
      ctx.audio.play('land', { pos: [fx, 0.4, fz], vol: 1.2, rate: 0.5 });
    }
    // Fist crater marks around the impact.
    if (ctx.decals) {
      ctx.decals.add('scorch', [fx, 0.05, fz], [0, 1, 0], 2.4);
    }
  }

  /** Summon imps in a ring around the boss. */
  _doSummon(ph) {
    const ctx = this.ctx;
    const n = ph.summonCount ?? 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand() * 0.8;
      const px = this.position.x + Math.cos(a) * 5;
      const pz = this.position.z + Math.sin(a) * 5;
      ctx.spawner?.spawnEnemy(ph.summonType ?? 'imp', [px, 0.5, pz]);
    }
    if (ctx.particles) {
      this.center(this._v);
      ctx.particles.spawn('ember', [this._v.x, 0.6, this._v.z], {
        count: 18, dir: [0, 1, 0], spread: 1.5, speed: [2, 6],
        life: [0.4, 1.2], size: 8,
      });
    }
  }

  // ------------------------------------------------------------- damage --
  damage(amount, dir, type) {
    if (this.dead || this._slamImmune || this.state === 'dormant') return;
    // Emerging: nearly invulnerable until it plants its feet.
    const scale = this.state === 'rising' ? 0.15 : 1;
    super.damage(amount * scale, dir, type);
    if (!this.dead) {
      this.ctx.hud?.bossBar(true, clamp(this.health / this.maxHealth, 0, 1));
    }
  }

  // --------------------------------------------------------------- death --
  die() {
    if (this.dead) return;
    this.dead = true;
    this.staggered = false;
    this.gloryLocked = false;
    this.attack = null;
    const ctx = this.ctx;
    ctx.physics.removeBody(this);

    this.deathT = 0;
    this.deathExploded = false;
    this.deathBooms = 3;
    this.boomT = 0;
    if (ctx.audio) {
      ctx.audio.play('wardenRoar', {
        pos: [this.position.x, 3, this.position.z], vol: 1.4, rate: 0.45,
      });
      ctx.audio.play('slowIn', { vol: 0.9 });
    }
    if (ctx.hud) ctx.hud.bossBar(false, 0);
  }

  _updateDeath(dt) {
    const ctx = this.ctx;
    this.deathT += dt;
    const t = this.deathT;

    // Collapse: a slow topple forwards.
    this.group.rotation.x = damp(this.group.rotation.x, -1.35, 1.5, dt);
    this.group.position.copy(this.position);

    // The mega explosion, one beat into the fall.
    if (!this.deathExploded && t >= 1.1) {
      this.deathExploded = true;
      const c = this.center(this._v);
      c.y = Math.max(1.2, c.y - 1.5);
      if (ctx.explosions) {
        ctx.explosions.boom([c.x, c.y, c.z], 9, 0, { knockback: 22, floorY: 0 });
      } else if (ctx.audio) {
        ctx.audio.play('explosion', { pos: [c.x, c.y, c.z], vol: 1.4, rate: 0.7 });
      }
      // Slow-motion bloom, restored shortly after.
      ctx.loop?.setTimescaleTarget(0.25, 3.5);
      this.slowmoT = 1.4;
      // Health shower so the fight's reward lands in the arena.
      ctx.pickups?.burst([c.x, 1, c.z],
        ['healthLarge', 'healthSmall', 'healthSmall', 'ammoRockets', 'armorShard']);
      // Door-opening trigger + bookkeeping.
      if (ctx.hud) ctx.hud.addKill();
      if (ctx.emitter) ctx.emitter.emit('enemyDied', this);
      if (ctx.emitter) ctx.emitter.emit('bossDead');
      if (ctx.music) {
        ctx.music.setTempo(128);
        ctx.music.setIntensity(2);
      }
      if (typeof this.onDeath === 'function') this.onDeath();
    }

    // Secondary detonations rolling across the corpse.
    if (this.deathExploded && this.deathBooms > 0) {
      this.boomT -= dt;
      if (this.boomT <= 0) {
        this.boomT = 0.22;
        this.deathBooms--;
        const c = this.center(this._v);
        ctx.explosions?.boom(
          [c.x + randRange(-2, 2), Math.max(0.8, c.y - 1) + randRange(0, 1.5),
           c.z + randRange(-2, 2)],
          2.6, 0, { knockback: 4 });
      }
    }

    // Hand time back to the living.
    if (this.slowmoT > 0) {
      this.slowmoT -= dt;
      if (this.slowmoT <= 0) {
        ctx.loop?.setTimescaleTarget(1, 4);
        ctx.audio?.play('slowOut', { vol: 0.7 });
      }
    }

    // Sink into the floor, then release the rig.
    if (t > 3.4) {
      this.group.position.y -= dt * 1.6;
      if (t > 5.2) {
        ctx.scene.remove(this.group);
        this.removed = true;
      }
    }
  }

  // ---------------------------------------------------- limb animation --
  animate(dt, hSpeed) {
    const t = this.ctx.mats?.clock.value ?? 0;
    const kind = this.attack?.kind ?? null;

    if (kind === 'volley') {
      // Both fists rise and spread wide while the core flares.
      this.limbs.armL.rotation.x = damp(this.limbs.armL.rotation.x, -2.9, 5, dt);
      this.limbs.armR.rotation.x = damp(this.limbs.armR.rotation.x, -2.9, 5, dt);
      this.limbs.armL.rotation.z = damp(this.limbs.armL.rotation.z, 0.4, 5, dt);
      this.limbs.armR.rotation.z = damp(this.limbs.armR.rotation.z, -0.4, 5, dt);
    } else if (kind === 'slam') {
      const k = clamp(this.attack.t / 0.55, 0, 1);
      // Overhead raise, then the drop is instant (the boom sells it).
      this.limbs.armL.rotation.x = -0.25 - k * 2.85;
      this.limbs.armR.rotation.x = -0.25 - k * 2.85;
    } else if (kind === 'summon') {
      this.limbs.armL.rotation.x = damp(this.limbs.armL.rotation.x, -1.6, 5, dt);
      this.limbs.armR.rotation.x = damp(this.limbs.armR.rotation.x, -1.6, 5, dt);
      this.limbs.armL.rotation.z = damp(this.limbs.armL.rotation.z, 0.9, 5, dt);
      this.limbs.armR.rotation.z = damp(this.limbs.armR.rotation.z, -0.9, 5, dt);
      this.head.rotation.x = damp(this.head.rotation.x, -0.5, 5, dt);
    } else {
      // Ground carry: legs grind, fists hang, core breathes.
      this.limbs.armL.rotation.z = damp(this.limbs.armL.rotation.z, 0, 5, dt);
      this.limbs.armR.rotation.z = damp(this.limbs.armR.rotation.z, 0, 5, dt);
      this.head.rotation.x = damp(this.head.rotation.x, 0, 5, dt);
      this.walkPhase += dt * (1.1 + hSpeed * 0.9);
      const s = Math.sin(this.walkPhase) * Math.min(1, hSpeed / 3) * 0.5;
      this.limbs.legL.rotation.x = s;
      this.limbs.legR.rotation.x = -s;
      this.limbs.armL.rotation.x = damp(
        this.limbs.armL.rotation.x, -0.25 - s * 0.3, 4, dt);
      this.limbs.armR.rotation.x = damp(
        this.limbs.armR.rotation.x, -0.25 + s * 0.3, 4, dt);
      this.torso.position.y = 3.05 * (this.height / 5) + Math.sin(t * 1.2) * 0.05;
    }
  }
}