// ============================================================================
// src/entities/weapons.js
// Weapon logic and projectile system.
//  - WeaponSystem: ammo pools + per-weapon magazines, fire cadence, reload
//    transfers (with the view-model animation), weapon switching, and fire
//    resolution:
//      * shotgun: hitscan pellet fan with range falloff, wall sparks + bullet
//        hole decals, enemy knockback and blood
//      * plasma rifle: pooled glowing bolts with light + particle trail
//      * rocket launcher: pooled rockets with smoke trail, direct damage and
//        splash through Explosions.boom() — whose radial addImpulse on the
//        player IS the rocket jump
//      * chainsaw: held saw ticks shred nearby demons; pressing fire with a
//        staggered demon in reach triggers tryGloryKill() — a short execution
//        sequence with gore, slow-motion hint and a burst of health pickups
//  - Enemy projectiles (imp fireballs, warden volleys) arrive through the
//        'enemyShoot' emitter event and fly through the same pools
//  - During the director tour the weapons draw from an endless magazine: the
//    HUD ammo readout stays honest instead of grinding down to 0 while the
//    tour fires for a minute straight
// Hit resolution talks to Enemy.damage(amount, dir, type) and Enemy.addImpulse,
// so gibs, staggers, knockback and kill credit all live in the enemy classes.
// ============================================================================

import * as THREE from 'three';
import { WEAPONS, AMMO_MAX, AMMO_START, WEAPON_ORDER } from '../data/weapons.js';
import { TUNING, COLORS } from '../data/tuning.js';
import { clamp, rand, randRange, TAU, damp } from '../core/loop.js';

// Magazine sizes (reload moves rounds from the carried reserve into these).
const MAG_SIZE = { shotgun: 8, plasma: 50, rocket: 4, chainsaw: Infinity };

// ---------------------------------------------------------------------------
class ProjectilePool {
  constructor(ctx, count, buildMesh, lightColor, lightIntensity, lightDist) {
    this.ctx = ctx;
    this.items = [];
    for (let i = 0; i < count; i++) {
      const group = buildMesh();
      group.visible = false;
      ctx.scene.add(group);
      const light = new THREE.PointLight(lightColor, 0, lightDist, 2);
      light.castShadow = false;
      ctx.scene.add(light);
      this.items.push({
        group, light, active: false,
        vel: new THREE.Vector3(), life: 0, spec: null, trailAcc: 0,
      });
    }
  }
  _get() {
    for (const it of this.items) if (!it.active) return it;
    return this.items[0];
  }
  fire(pos, dir, spec) {
    const it = this._get();
    it.active = true;
    it.group.visible = true;
    it.group.position.copy(pos);
    it.vel.copy(dir).multiplyScalar(spec.speed);
    it.life = spec.life;
    it.spec = spec;
    it.trailAcc = 0;
    it.light.intensity = spec.lightIntensity;
    it.light.position.copy(pos);
    if (spec.orient) {
      // Rockets fly nose-first along their velocity.
      it.group.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, 1), dir.clone().normalize());
    }
    return it;
  }
  kill(it) {
    it.active = false;
    it.group.visible = false;
    it.light.intensity = 0;
  }
}

// ----------------------------------------------------------- projectile rigs
function buildPlasmaMesh() {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 10, 8),
    new THREE.MeshBasicMaterial({
      color: COLORS.plasmaBolt, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 8, 6),
    new THREE.MeshBasicMaterial({ color: COLORS.plasmaCore, fog: false }));
  g.add(shell, core);
  return g;
}

function buildRocketMesh(ctx) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 0.34, 8),
    ctx.mats.get('gunmetal'));
  body.rotation.x = Math.PI / 2;
  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.055, 0.14, 8),
    ctx.mats.get('gunaccent'));
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 0.24;
  const exhaust = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 8, 6),
    new THREE.MeshBasicMaterial({
      color: COLORS.explosion, blending: THREE.AdditiveBlending,
      transparent: true, opacity: 0.9, depthWrite: false, fog: false,
    }));
  exhaust.position.z = -0.2;
  g.add(body, nose, exhaust);
  return g;
}

function buildFireballMesh(ctx) {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 10, 8), ctx.mats.get('fireball'));
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 8, 6),
    new THREE.MeshBasicMaterial({
      color: COLORS.fireball, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
  g.add(ball, halo);
  return g;
}

// -------------------------------------------------------------- ray vs demons
/** Nearest demon hit along a ray segment. Demons are tested as spheres. */
function enemyRayHit(ctx, origin, dir, maxLen) {
  const list = ctx.spawner?.enemies;
  if (!list) return null;
  let best = null;
  const oc = new THREE.Vector3();
  for (const e of list) {
    if (!e || e.dead) continue;
    const c = e.center(oc);
    const hitR = Math.max(e.radius * 1.15, e.height * 0.42);
    // Ray-sphere intersection.
    const ox = origin.x - c.x, oy = origin.y - c.y, oz = origin.z - c.z;
    const b = ox * dir.x + oy * dir.y + oz * dir.z;
    const cc = ox * ox + oy * oy + oz * oz - hitR * hitR;
    const disc = b * b - cc;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t > maxLen) continue;
    if (!best || t < best.t) best = { enemy: e, t };
  }
  if (!best) return null;
  best.point = origin.clone().addScaledVector(dir, best.t);
  return best;
}

// ============================================================== WeaponSystem
export class WeaponSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.ammo = { ...AMMO_START };
    this.mag = {
      shotgun: MAG_SIZE.shotgun,
      plasma: MAG_SIZE.plasma,
      rocket: MAG_SIZE.rocket,
      chainsaw: Infinity,
    };
    this.current = 'shotgun';
    this.cool = 0;
    this.reloadT = -1;
    this.reloadDur = 1;
    this.gloryT = -1;
    this.gloryDur = WEAPONS.chainsaw.gloryKillTime;
    this.gloryTarget = null;
    this._sawLoop = null;
    this._gloryKilled = false;

    // -------------------------------------------------- projectile pools --
    this.plasmaPool = new ProjectilePool(
      ctx, 8, buildPlasmaMesh, COLORS.plasmaBolt,
      WEAPONS.plasma.projectile.lightIntensity, 9);
    this.rocketPool = new ProjectilePool(
      ctx, 5, () => buildRocketMesh(ctx), COLORS.rocketTrail,
      WEAPONS.rocket.projectile.lightIntensity, 12);
    this.fireballPool = new ProjectilePool(
      ctx, 6, () => buildFireballMesh(ctx), COLORS.fireball, 10, 11);

    // Enemy shots arrive through the shared emitter.
    if (ctx.emitter) {
      ctx.emitter.on('enemyShoot', (shot) => this._onEnemyShoot(shot));
    }

    // Scratch
    this._o = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._tmp = new THREE.Vector3();

    this._pushHud();
  }

  // ------------------------------------------------------------ helpers --
  _pushHud() {
    if (!this.ctx.hud) return;
    const w = WEAPONS[this.current];
    if (!w.ammoType) {
      this.ctx.hud.setAmmo(-1, 0);
      return;
    }
    this.ctx.hud.setAmmo(Math.floor(this.mag[this.current]), this.ammo[w.ammoType]);
  }

  addAmmo(ammoType, n) {
    if (!(ammoType in this.ammo)) return;
    this.ammo[ammoType] = Math.min(AMMO_MAX[ammoType], this.ammo[ammoType] + n);
    this._pushHud();
  }

  getAmmo(ammoType) {
    return this.ammo[ammoType] ?? 0;
  }

  /** Point a camera-relative random direction inside a cone. */
  _coneDir(base, spreadRad, out) {
    // Build the camera basis around the shot direction.
    this._right.set(base.z, 0, -base.x);
    if (this._right.lengthSq() < 1e-6) this._right.set(1, 0, 0);
    this._right.normalize();
    this._up.copy(this._right).cross(base).normalize();
    const a = rand() * TAU;
    const r = Math.sqrt(rand()) * Math.tan(spreadRad);
    out.copy(base)
      .addScaledVector(this._right, Math.cos(a) * r)
      .addScaledVector(this._up, Math.sin(a) * r)
      .normalize();
    return out;
  }

  _muzzleWorld(out) {
    const cam = this.ctx.camera;
    return out.setFromMatrixPosition(cam.matrixWorld);
  }

  // ------------------------------------------------------------- select --
  select(id, silent = false) {
    if (!WEAPONS[id] || id === this.current) return;
    this.current = id;
    this.reloadT = -1;
    this.cool = Math.max(this.cool, 0.18);
    this._stopSawLoop();
    this.ctx.weaponView?.setWeapon(id, silent);
    this._pushHud();
  }

  cycle(dir) {
    const idx = WEAPON_ORDER.indexOf(this.current);
    this.select(WEAPON_ORDER[(idx + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length]);
  }

  // -------------------------------------------------------- reload flow --
  _startReload() {
    const w = WEAPONS[this.current];
    if (!w.ammoType || this.reloadT >= 0) return;
    const reserve = this.ammo[w.ammoType];
    const space = MAG_SIZE[this.current] - this.mag[this.current];
    if (reserve <= 0 || space <= 0) return;
    this.reloadT = 0;
    this.reloadDur = w.reloadTime;
    this.ctx.weaponView?.reload();
  }

  _updateReload(dt) {
    if (this.reloadT < 0) return;
    this.reloadT += dt;
    if (this.reloadT >= this.reloadDur) {
      this.reloadT = -1;
      const w = WEAPONS[this.current];
      if (!w.ammoType) return;
      const space = MAG_SIZE[this.current] - this.mag[this.current];
      const take = Math.min(space, this.ammo[w.ammoType]);
      this.mag[this.current] += take;
      this.ammo[w.ammoType] -= take;
      this._pushHud();
    }
  }

  // ---------------------------------------------------------- fire core --
  /** Public shot (director scripts call this). opts: { ignoreCooldown }. */
  fire(id, opts = {}) {
    if (id !== this.current) this.select(id, true);
    return this._attemptFire(!!opts.ignoreCooldown);
  }

  _attemptFire(ignoreCooldown = false) {
    const ctx = this.ctx;
    const id = this.current;
    const w = WEAPONS[id];
    if (this.reloadT >= 0 || this.gloryT >= 0) return false;
    if (this.cool > 0 && !ignoreCooldown) return false;
    if (id === 'chainsaw') return false;   // the saw ticks via _sawTick()

    // The director tour fires scripted, continuous shots for a full minute:
    // it draws from an endless magazine so the HUD never grinds to 0.
    const tour = !!ctx.director?.active;
    if (!tour) {
      if (this.mag[id] < w.ammoPerShot) {
        if (ctx.audio) ctx.audio.play('dryfire', { vol: 0.8 });
        this.cool = 0.25;
        this._startReload();
        return false;
      }
      this.mag[id] -= w.ammoPerShot;
      this._pushHud();
    } else {
      // Keep the readout honest: never below one round in the tube.
      this.mag[id] = Math.max(this.mag[id], w.ammoPerShot);
    }
    this.cool = w.fireInterval;

    ctx.weaponView?.fireKick();
    if (ctx.audio) ctx.audio.play(w.sound, { vol: 1 });
    if (ctx.explosions) ctx.explosions.shake.add(w.shake);

    // Ejected casing (physical brass, bounces on the floor).
    if (ctx.particles && (id === 'shotgun' || id === 'plasma')) {
      const m = this._muzzleWorld(this._o);
      this._right.set(Math.cos(ctx.player.yaw), 0, -Math.sin(ctx.player.yaw));
      ctx.particles.spawn('casing',
        [m.x + this._right.x * 0.3, m.y - 0.2, m.z + this._right.z * 0.3], {
          dir: [this._right.x * 0.8, 1.1, this._right.z * 0.8],
          spread: 0.7, speed: [2.2, 3.6], floor: 0,
        });
    }

    if (w.hitscan) this._fireHitscan(w);
    else this._fireProjectile(w);
    return true;
  }

  // ------------------------------------------------------------ shotgun --
  _fireHitscan(w) {
    const ctx = this.ctx;
    const origin = this._muzzleWorld(new THREE.Vector3());
    const base = ctx.player.forward.clone().normalize();
    const dir = new THREE.Vector3();

    for (let p = 0; p < w.pellets; p++) {
      this._coneDir(base, w.spreadRadians, dir);
      // Static world hit.
      const wallHit = ctx.physics.raycast(origin, dir, w.range);
      const wallDist = wallHit ? wallHit.dist : w.range;
      // Demon hit.
      const eHit = enemyRayHit(ctx, origin, dir, Math.min(w.range, wallDist));

      if (eHit) {
        const e = eHit.enemy;
        const dist = eHit.t;
        const fall = 1 - clamp(
          (dist - w.falloffStart) / (w.range - w.falloffStart), 0, 1) *
          (1 - w.falloffMin);
        e.damage(w.damagePerPellet * fall, [dir.x, dir.y, dir.z], 'hitscan');
        if (!e.dead && typeof e.addImpulse === 'function') {
          const kb = w.knockback * fall * 0.28;
          e.addImpulse(dir.x * kb, dir.y * kb * 0.4 + kb * 0.2, dir.z * kb);
        }
        if (ctx.hud) ctx.hud.hitMarker(0);
        if (ctx.audio) ctx.audio.play('hitmark', { vol: 0.6 });
      } else if (wallHit) {
        const pt = wallHit.point;
        if (ctx.particles) {
          ctx.particles.spawn('spark', pt, {
            count: 4, dir: [wallHit.normal.x, wallHit.normal.y, wallHit.normal.z],
            spread: 0.8, speed: [3, 9], life: [0.15, 0.4],
          });
        }
        if (ctx.decals && p % 3 === 0) {
          ctx.decals.add('bullethole', pt, wallHit.normal);
        }
      }
    }
  }

  // -------------------------------------------------------- projectiles --
  _fireProjectile(w) {
    const ctx = this.ctx;
    const spec = w.projectile;
    const origin = this._muzzleWorld(new THREE.Vector3());
    const base = ctx.player.forward.clone().normalize();
    const dir = this._coneDir(base, w.spreadRadians, new THREE.Vector3());
    origin.addScaledVector(base, 0.6);

    const pool = w.id === 'plasma' ? this.plasmaPool : this.rocketPool;
    pool.fire(origin, dir, { ...spec, orient: w.id === 'rocket', kind: w.id });

    if (w.backBlast && ctx.player) {
      // Backwards pressure shove on the shooter.
      ctx.player.addImpulse(-base.x * w.backBlast * 6, 0.6, -base.z * w.backBlast * 6);
    }
  }

  _onEnemyShoot(shot) {
    if (!shot || shot.kind !== 'fireball') return;
    const dir = new THREE.Vector3(...shot.dir).normalize();
    this.fireballPool.fire(
      new THREE.Vector3(...shot.pos), dir, {
        speed: shot.speed ?? TUNING.enemies.imp.fireballSpeed,
        damage: shot.damage ?? TUNING.enemies.imp.fireballDamage,
        life: 4, lightIntensity: 10, kind: 'fireball', orient: false,
      });
  }

  _updateProjectiles(dt) {
    const ctx = this.ctx;
    for (const pool of [this.plasmaPool, this.rocketPool, this.fireballPool]) {
      for (const it of pool.items) {
        if (!it.active) continue;
        it.life -= dt;
        if (it.life <= 0) {
          if (it.spec.kind === 'rocket') this._rocketBoom(it.group.position, null);
          pool.kill(it);
          continue;
        }
        const from = this._o.copy(it.group.position);
        const step = this._d.copy(it.vel).multiplyScalar(dt);
        const stepLen = step.length();
        // Static world collision along this frame's segment.
        const wallHit = ctx.physics.raycast(from, step, stepLen);
        let hitEnemy = null;
        // Demon collision (plasma + rockets). Fireballs only hurt the player.
        if (it.spec.kind !== 'fireball' && ctx.spawner) {
          for (const e of ctx.spawner.enemies) {
            if (!e || e.dead) continue;
            const c = e.center(this._tmp);
            const hitR = Math.max(e.radius * 1.15, e.height * 0.42);
            if (from.distanceToSquared(c) < (hitR + 0.25) * (hitR + 0.25)) {
              hitEnemy = e;
              break;
            }
          }
        }
        // Player collision (enemy fireballs).
        let hitPlayer = false;
        if (it.spec.kind === 'fireball' && ctx.player && !ctx.player.dead) {
          const pc = this._tmp.set(
            ctx.player.position.x,
            ctx.player.position.y + ctx.player.height * 0.5,
            ctx.player.position.z);
          if (from.distanceToSquared(pc) < 0.8 * 0.8) hitPlayer = true;
        }

        if (hitEnemy || hitPlayer || wallHit) {
          const at = hitPlayer ? from.clone()
            : hitEnemy ? hitEnemy.center(new THREE.Vector3())
            : wallHit.point.clone();
          this._impact(it, at, hitEnemy, hitPlayer, wallHit);
          pool.kill(it);
          continue;
        }

        // Fly + trail.
        it.group.position.add(step);
        it.light.position.copy(it.group.position);
        this._trail(it, dt);
      }
    }
  }

  _trail(it, dt) {
    const ctx = this.ctx;
    if (!ctx.particles) return;
    const spec = it.spec;
    it.trailAcc += dt * (spec.trailRate ?? 40);
    const p = it.group.position;
    while (it.trailAcc >= 1) {
      it.trailAcc -= 1;
      if (spec.kind === 'plasma') {
        ctx.particles.spawn('plasmaTrail', [p.x, p.y, p.z], {
          count: 1, speed: [0.1, 0.6], life: [0.1, 0.25], size: 8,
        });
      } else if (spec.kind === 'rocket') {
        ctx.particles.spawn('smoke', [p.x, p.y, p.z], {
          count: 1, speed: [0.2, 0.9], size: 10, life: [0.5, 1.1],
          alpha: 0.24, color: [0.32, 0.33, 0.36],
        });
        ctx.particles.spawn('ember', [p.x, p.y, p.z], {
          count: 1, speed: [0.2, 1.2], life: [0.3, 0.8], size: 5,
        });
      } else {
        ctx.particles.spawn('ember', [p.x, p.y, p.z], {
          count: 1, speed: [0.2, 1.4], life: [0.2, 0.6], size: 6,
        });
      }
    }
  }

  _impact(it, at, enemy, player, wallHit) {
    const ctx = this.ctx;
    const spec = it.spec;
    const dirN = it.vel.clone().normalize();

    if (spec.kind === 'plasma') {
      if (enemy) {
        enemy.damage(spec.damage, [dirN.x, dirN.y, dirN.z], 'plasma');
        if (!enemy.dead && typeof enemy.addImpulse === 'function') {
          enemy.addImpulse(dirN.x * spec.knockback * 0.5, 0.3, dirN.z * spec.knockback * 0.5);
        }
        if (ctx.hud) ctx.hud.hitMarker(0);
      }
      if (ctx.audio) ctx.audio.play('plasmaHit', { pos: [at.x, at.y, at.z], vol: 0.8 });
      if (ctx.particles) {
        ctx.particles.spawn('plasmaTrail', [at.x, at.y, at.z], {
          count: 8, speed: [1, 4], life: [0.12, 0.3], size: 9,
        });
      }
      if (wallHit && ctx.decals) {
        ctx.decals.add('bullethole', at, wallHit.normal, 0.18);
      }
      return;
    }

    if (spec.kind === 'rocket') {
      if (enemy) {
        // Direct hit bonus on top of the splash.
        enemy.damage(spec.damage, [dirN.x, dirN.y, dirN.z], 'explosion');
      }
      this._rocketBoom(at, wallHit);
      return;
    }

    // Fireball: small searing burst, hurts the player.
    if (player && ctx.player) {
      ctx.player.damage(spec.damage, [dirN.x, dirN.z * 0 + dirN.z], 'fire');
      if (ctx.player && ctx.player.position) {
        const px = ctx.player.position.x - at.x;
        const pz = ctx.player.position.z - at.z;
        ctx.player.addImpulse(px * 1.2, 2.2, pz * 1.2);
      }
    }
    if (ctx.particles) {
      ctx.particles.spawn('spark', [at.x, at.y, at.z], {
        count: 10, speed: [3, 8], life: [0.2, 0.5],
      });
      ctx.particles.spawn('ember', [at.x, at.y, at.z], {
        count: 8, dir: [0, 1, 0], spread: 1.3, speed: [1, 3.5], life: [0.4, 1.1],
      });
      ctx.particles.spawn('smoke', [at.x, at.y, at.z], { count: 3, size: 14 });
    }
    if (ctx.audio) {
      ctx.audio.play('explosion', { pos: [at.x, at.y, at.z], vol: 0.35, rate: 1.6 });
    }
    if (wallHit && ctx.decals) {
      ctx.decals.add('scorch', at, wallHit.normal, 1.1);
    }
  }

  _rocketBoom(pos, wallHit) {
    const ctx = this.ctx;
    const spec = WEAPONS.rocket.projectile;
    ctx.explosions?.boom(pos, spec.splashRadius, spec.splash, {
      knockback: spec.knockback,
      floorY: undefined,
    });
    if (!ctx.explosions && ctx.audio) {
      ctx.audio.play('explosion', { pos: [pos.x, pos.y, pos.z], vol: 1 });
    }
  }

  // ----------------------------------------------------------- chainsaw --
  _sawTick(dt, input) {
    const ctx = this.ctx;
    const held = input ? input.isDown('fire') : false;
    ctx.weaponView?.setSawHeld(held);

    // Engine loop audio.
    if (held && !this._sawLoop && ctx.audio) {
      this._sawLoop = ctx.audio.play('chainsaw', { vol: 0.8 });
    } else if (!held && this._sawLoop) {
      this._stopSawLoop();
    }
    if (!held) return;

    if (this.cool > 0) return;
    this.cool = WEAPONS.chainsaw.fireInterval;

    // Shred the nearest demon inside melee reach and the facing cone.
    const w = WEAPONS.chainsaw;
    const p = ctx.player;
    const fwd = p.forward.clone().normalize();
    const eye = this._tmp.set(
      p.position.x, p.position.y + 1.2, p.position.z);
    let victim = null;
    let bestD = w.range;
    for (const e of ctx.spawner?.enemies ?? []) {
      if (!e || e.dead) continue;
      const c = e.center(this._o);
      const d = eye.distanceTo(c) - e.radius;
      if (d > bestD || d > w.range) continue;
      const dx = c.x - eye.x, dz = c.z - eye.z;
      const len = Math.hypot(dx, dz) || 1;
      if ((dx / len) * fwd.x + (dz / len) * fwd.z < 0.35) continue;
      victim = e;
      bestD = d;
    }
    if (!victim) return;
    victim.damage(w.damagePerTick, [fwd.x, 0.4, fwd.z], 'melee');
    if (ctx.particles) {
      victim.center(this._o);
      ctx.particles.spawn('blood', [this._o.x, this._o.y, this._o.z], {
        count: 4, dir: [-fwd.x, 0.5, -fwd.z], spread: 1.1, speed: [2, 6],
      });
    }
  }

  _stopSawLoop() {
    if (this._sawLoop) {
      try { this._sawLoop.stop(); } catch (e) { /* already gone */ }
      this._sawLoop = null;
    }
  }

  // --------------------------------------------------------- glory kill --
  /**
   * Execution sequence on a staggered demon: brief slow-motion, gore spray,
   * the target dies violently at the mid-point and health pickups burst out.
   */
  tryGloryKill(target) {
    if (this.gloryT >= 0 || !target || target.dead) return false;
    this.select('chainsaw', true);
    this.gloryT = 0;
    this.gloryTarget = target;
    this._gloryKilled = false;
    target.gloryLocked = true;
    if (this.ctx.player) {
      this.ctx.player.invuln = Math.max(
        this.ctx.player.invuln, this.gloryDur + TUNING.player.invulnAfterGlory);
    }
    if (this.ctx.audio) this.ctx.audio.play('gloryKill', { vol: 1 });
    if (this.ctx.loop) this.ctx.loop.setTimescaleTarget(0.55, 9);
    this.ctx.weaponView?.fireKick();
    return true;
  }

  _updateGlory(dt) {
    if (this.gloryT < 0) return;
    const ctx = this.ctx;
    this.gloryT += dt;
    const t = this.gloryT / this.gloryDur;

    const target = this.gloryTarget;
    if (target && !target.removed) {
      const c = target.center(this._o);
      // Continuous gore spray while the saw digs in.
      if (ctx.particles && t < 0.8) {
        ctx.particles.spawn('blood', [c.x, c.y, c.z], {
          count: 2, speed: [2, 8], life: [0.3, 0.9],
        });
      }
      // Lunge the player towards the victim for the finisher framing.
      if (ctx.player && t < 0.5) {
        const px = c.x - ctx.player.position.x;
        const pz = c.z - ctx.player.position.z;
        const len = Math.hypot(px, pz) || 1;
        ctx.player.velocity.x = (px / len) * 4;
        ctx.player.velocity.z = (pz / len) * 4;
      }
      // The kill lands mid-sequence.
      if (!this._gloryKilled && t >= 0.45) {
        this._gloryKilled = true;
        if (ctx.audio) ctx.audio.play('gloryKill', { vol: 0.9, rate: 0.8 });
        target.gloryLocked = false;
        target.staggered = false;
        target.damage(WEAPONS.chainsaw.gloryKillDamage,
          [0, -1, 0], 'glory');
        if (ctx.particles) {
          ctx.particles.spawn('blood', [c.x, c.y, c.z], {
            count: 26, speed: [3, 11], life: [0.4, 1.2],
          });
          ctx.particles.spawn('debris', [c.x, c.y, c.z], {
            count: 7, dir: [0, 1, 0], spread: 1.4, speed: [4, 9], floor: 0,
          });
        }
        if (ctx.decals) {
          ctx.decals.add('bloodsplat',
            [target.position.x, 0.05, target.position.z], [0, 1, 0], 1.8);
        }
        // Health burst: the reward that keeps the loop aggressive.
        const n = WEAPONS.chainsaw.gloryHealthDrop;
        const types = [];
        for (let i = 0; i < n; i++) types.push('healthSmall');
        ctx.pickups?.burst([c.x, c.y, c.z], types);
      }
    }

    if (t >= 1) {
      this.gloryT = -1;
      this.gloryTarget = null;
      if (ctx.loop) ctx.loop.setTimescaleTarget(1, 5);
    }
  }

  // ------------------------------------------------------------- update --
  update(dt, input) {
    this.cool = Math.max(0, this.cool - dt);
    this._updateReload(dt);
    this._updateGlory(dt);
    this._updateProjectiles(dt);

    const ctx = this.ctx;
    const player = ctx.player;
    if (!player || player.dead || this.gloryT >= 0) {
      if (this.gloryT < 0) this._stopSawLoop();
      return;
    }

    // ------------------------------------------------------- switching --
    if (input) {
      if (input.pressed('weapon1')) this.select('shotgun');
      if (input.pressed('weapon2')) this.select('plasma');
      if (input.pressed('weapon3')) this.select('rocket');
      if (input.pressed('weapon4')) this.select('chainsaw');
      const wheel = input.consumeWheel();
      if (wheel !== 0) this.cycle(wheel > 0 ? 1 : -1);
      if (input.pressed('reload')) this._startReload();
    }

    // ------------------------------------------------------ trigger ----
    if (input && input.isDown('fire')) {
      if (this.current === 'chainsaw') {
        // Glory execution takes priority over raw sawing.
        if (input.pressed('fire')) {
          const tgt = player.gloryTarget();
          if (tgt) {
            this.tryGloryKill(tgt);
          } else {
            this._sawTick(dt, input);
          }
        } else {
          this._sawTick(dt, input);
        }
      } else if (WEAPONS[this.current].fireInterval < 0.2) {
        // Automatic: plasma rifle.
        this._attemptFire();
      } else if (input.pressed('fire')) {
        // Semi-auto: shotgun, rocket launcher.
        this._attemptFire();
      }
    } else if (this._sawLoop) {
      this._stopSawLoop();
      ctx.weaponView?.setSawHeld(false);
    }
  }

  /** Reset ammo and state (tour loop restart / new session). */
  reset() {
    this.ammo = { ...AMMO_START };
    this.mag = {
      shotgun: MAG_SIZE.shotgun, plasma: MAG_SIZE.plasma,
      rocket: MAG_SIZE.rocket, chainsaw: Infinity,
    };
    this.cool = 0;
    this.reloadT = -1;
    this.gloryT = -1;
    this.gloryTarget = null;
    for (const pool of [this.plasmaPool, this.rocketPool, this.fireballPool]) {
      for (const it of pool.items) pool.kill(it);
    }
    this._stopSawLoop();
    this._pushHud();
  }
}