/**
 * 16-bit Gothic Horror Hitbox/Hurtbox Combat & Collision Resolver.
 *
 * Responsibilities:
 *   - Multi-Node Enchanted Morningstar Chain Whip Detection:
 *       Evaluates all 9 chain segments + spiked flail head in both 8-directional
 *       `STRIKE` mode and held-button 360-degree `BRANDISH` (free-whirl) mode.
 *   - Defensive Projectile Deflection:
 *       Allows both directional whip strikes and free chain whirling to knock down
 *       Skeleton femur bones, Gargoyle blood-fireballs, Spider venom, Spectral waves,
 *       and Boss Malakor's Sanguine Eclipse Orbs & Meteors.
 *   - Destructible Gothic Environment Interaction:
 *       Breaks flickering Wall Sconces, Tall Cathedral Candelabras (spawning Hearts &
 *       Sub-Weapon Orbs), and Cracked False Masonry Walls (revealing Secret Rooms & Wall Meat).
 *   - Enemy & Boss Weak-Point Resolution:
 *       Applies tip sweet-spot bonus damage, Spectral Knight shield parries, directional
 *       knockback, hit-stop freeze frames, Boss Malakor Heart-Core critical hits, and
 *       dramatic slow-motion + zoom on the final boss killing blow.
 */

import { HUNTER_CONFIG } from '../data/constants.js';
import { BOSS_HAZARD_TYPES } from '../entities/boss_malakor.js';
import {
  clamp,
  aabbOverlap,
  segmentIntersectsAABB
} from '../utils/math.js';

export class CombatSystem {
  constructor() {
    // Brief freeze-frame hit-stop for weighty 16-bit impact feel
    this.hitStopTimer = 0;

    // Dramatic slow-motion timer (used on the final strike against Arch-Prelate Malakor)
    this.slowMoTimer = 0;
    this.slowMoScale = 0.25;

    // Effective simulation time scale queried by the main loop
    this.timeScale = 1.0;
  }

  reset() {
    this.hitStopTimer = 0;
    this.slowMoTimer = 0;
    this.timeScale = 1.0;
  }

  /**
   * Triggers a crisp 16-bit impact hit-stop freeze (typically 2 to 4 frames).
   */
  triggerHitStop(duration = 0.04) {
    this.hitStopTimer = Math.max(this.hitStopTimer, clamp(duration, 0, 0.12));
  }

  /**
   * Triggers dramatic slow-motion (e.g. final blow on Boss Arch-Prelate Malakor).
   */
  triggerSlowMo(duration = 0.65, scale = 0.24) {
    this.slowMoTimer = Math.max(this.slowMoTimer, duration);
    this.slowMoScale = clamp(scale, 0.1, 1.0);
  }

  /**
   * Updates hit-stop and slow-motion timers and returns the scaled `dt` for world simulation.
   */
  updateTimers(rawDt = 1 / 60) {
    const dt = clamp(rawDt, 0.001, 0.05);

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      this.timeScale = 0;
      return 0;
    }

    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      this.timeScale = this.slowMoScale;
      return dt * this.slowMoScale;
    }

    this.timeScale = 1.0;
    return dt;
  }

  // ==========================================================================
  // MAIN PER-FRAME COMBAT RESOLUTION
  // ==========================================================================

  /**
   * Resolves all weapon, projectile, candle, secret wall, enemy, and boss collisions.
   *
   * @param {object} context
   * @param {Hunter} context.hunter
   * @param {EnemyManager} context.enemies
   * @param {BossMalakor} context.boss
   * @param {ProjectileManager} context.projectiles
   * @param {PickupManager} context.pickups
   * @param {WorldLevel} context.level
   * @param {ParticleSystem} context.particles
   * @param {AudioEngine} context.audio
   * @param {AtmosphereSystem} context.atmosphere
   * @param {Camera} context.camera
   * @param {number} [context.time=0]
   */
  resolve(context = {}) {
    const {
      hunter,
      enemies,
      boss,
      projectiles,
      pickups,
      level,
      particles,
      audio,
      atmosphere,
      camera,
      time = 0
    } = context;

    if (!hunter || !hunter.active) return;

    // 1. Resolve Hunter's Enchanted Morningstar Whip & Free-Whirl Chain
    if (hunter.whipState && hunter.whipState.active) {
      this._resolveHunterWhip(
        hunter,
        enemies,
        boss,
        projectiles,
        pickups,
        level,
        particles,
        audio,
        atmosphere,
        camera,
        time
      );
    }

    // 2. Resolve Player Secondary Sub-Weapon Projectiles
    if (projectiles) {
      this._resolvePlayerProjectiles(
        hunter,
        enemies,
        boss,
        projectiles,
        pickups,
        level,
        particles,
        audio,
        atmosphere,
        camera
      );
    }

    // 3. Resolve Enemy & Boss Attacks, Contact & Projectiles against the Hunter
    if (!hunter.dead && !hunter.victory) {
      this._resolveThreatsAgainstHunter(
        hunter,
        enemies,
        boss,
        projectiles,
        particles,
        audio,
        camera
      );
    }
  }

  // ==========================================================================
  // 1. HUNTER MORNINGSTAR WHIP & FREE-WHIRL RESOLVER
  // ==========================================================================

  _resolveHunterWhip(
    hunter,
    enemies,
    boss,
    projectiles,
    pickups,
    level,
    particles,
    audio,
    atmosphere,
    camera,
    time
  ) {
    const ws = hunter.whipState;

    // Only deal damage during the active strike window OR while free-whirling (`BRANDISH`)
    const isStrikeActive = ws.mode === 'STRIKE' && ws.phase === 'ACTIVE';
    const isBrandishing = ws.mode === 'BRANDISH';
    if (!isStrikeActive && !isBrandishing) return;

    const nodes = ws.nodes || [];
    const nodeCount = nodes.length;
    if (nodeCount === 0) return;

    // Build segment list from Valerius's gauntlet (`handX, handY`) through all 9 chain nodes
    const segments = [];
    for (let i = 0; i < nodeCount; i++) {
      const x1 = i === 0 ? ws.handX : nodes[i - 1].x;
      const y1 = i === 0 ? ws.handY : nodes[i - 1].y;
      const x2 = nodes[i].x;
      const y2 = nodes[i].y;
      const isTip = i >= nodeCount - 2;
      segments.push({ x1, y1, x2, y2, isTip });
    }

    // Also include swept tip segment (`prevTip -> tip`) so fast 60FPS whips never tunnel
    segments.push({
      x1: ws.prevTipX,
      y1: ws.prevTipY,
      x2: ws.tipX,
      y2: ws.tipY,
      isTip: true
    });

    // A. Deflect Enemy Projectiles & Boss Deflectable Orbs/Meteors
    this._deflectProjectilesWithSegments(segments, hunter, projectiles, boss, particles, audio);

    // B. Break Flickering Wall Sconces, Tall Candelabras & Cracked False Walls
    if (level) {
      for (let s = 0; s < segments.length; s++) {
        const seg = segments[s];
        level.checkWeaponHitCandles(seg.x1, seg.y1, seg.x2, seg.y2, particles, audio, pickups);

        if (level.gimmicks) {
          const wallKey = `wall_${Math.round(seg.x2 / 16)}`;
          if (this._canWhipHitTarget(ws, wallKey, isBrandishing, time)) {
            const hitWall = level.gimmicks.checkWeaponHitWalls(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              isBrandishing ? 2 : ws.tipDamage,
              particles,
              audio,
              pickups,
              camera,
              level
            );
            if (hitWall) {
              ws.hitRegistry.set(wallKey, time);
              this.triggerHitStop(0.03);
            }
          }
        }
      }
    }

    // C. Strike Active Undead & Castle Enemies
    if (enemies) {
      const activeEnemies = enemies.getActiveEnemies();
      for (let eIdx = 0; eIdx < activeEnemies.length; eIdx++) {
        const enemy = activeEnemies[eIdx];
        if (!this._canWhipHitTarget(ws, enemy.id, isBrandishing, time)) continue;

        const hurtbox = enemy.getHurtbox();
        if (!hurtbox) continue;

        let hitDetected = false;
        let hitByTip = false;
        let hitX = enemy.centerX;
        let hitY = enemy.centerY;

        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s];
          if (
            segmentIntersectsAABB(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              hurtbox.x - 4,
              hurtbox.y - 4,
              hurtbox.width + 8,
              hurtbox.height + 8
            )
          ) {
            hitDetected = true;
            if (seg.isTip) hitByTip = true;
            hitX = clamp(seg.x2, hurtbox.x, hurtbox.x + hurtbox.width);
            hitY = clamp(seg.y2, hurtbox.y, hurtbox.y + hurtbox.height);
            if (hitByTip) break;
          }
        }

        if (hitDetected) {
          ws.hitRegistry.set(enemy.id, time);

          const baseDmg = isBrandishing
            ? HUNTER_CONFIG.brandishDamage || 2
            : hitByTip
            ? ws.tipDamage || 6
            : ws.damage || 4;

          const didHit = enemy.takeDamage(baseDmg, hunter.centerX, {
            particles,
            audio,
            hunter,
            pickups,
            camera
          });

          if (didHit) {
            if (particles) {
              particles.spawnWhipSpark(hitX, hitY, ws.dx, ws.dy, hitByTip);
            }
            if (!isBrandishing) {
              this.triggerHitStop(hitByTip ? 0.035 : 0.02);
            }
          }
        }
      }
    }

    // D. Strike Stage Boss: Arch-Prelate Malakor
    if (boss && boss.isVulnerable()) {
      if (this._canWhipHitTarget(ws, boss.id, isBrandishing, time)) {
        const weakBox = boss.getWeakPointBox();
        const bodyBox = boss.getHurtbox();

        let hitWeakPoint = false;
        let hitBody = false;
        let hitX = boss.centerX;
        let hitY = boss.centerY;

        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s];
          if (
            weakBox &&
            segmentIntersectsAABB(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              weakBox.x - 4,
              weakBox.y - 4,
              weakBox.width + 8,
              weakBox.height + 8
            )
          ) {
            hitWeakPoint = true;
            hitX = seg.x2;
            hitY = seg.y2;
            break;
          }
          if (
            bodyBox &&
            segmentIntersectsAABB(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              bodyBox.x - 3,
              bodyBox.y - 3,
              bodyBox.width + 6,
              bodyBox.height + 6
            )
          ) {
            hitBody = true;
            hitX = seg.x2;
            hitY = seg.y2;
          }
        }

        if (hitWeakPoint || hitBody) {
          ws.hitRegistry.set(boss.id, time);

          const dmg = isBrandishing
            ? HUNTER_CONFIG.brandishDamage || 2
            : ws.tipDamage || 6;

          const wasAlive = !boss.dying && !boss.dead;
          const didHit = boss.takeDamage(dmg, hunter.centerX, {
            particles,
            audio,
            camera,
            atmosphere,
            hunter,
            isCritical: hitWeakPoint
          });

          if (didHit) {
            if (particles) {
              particles.spawnWhipSpark(hitX, hitY, ws.dx, ws.dy, hitWeakPoint);
            }
            // If this strike defeated Arch-Prelate Malakor, trigger cinematic slow-mo & zoom!
            if (wasAlive && (boss.dying || boss.dead)) {
              this.triggerSlowMo(0.75, 0.22);
              if (camera && typeof camera.triggerImpactZoom === 'function') {
                camera.triggerImpactZoom(0.11, 0.7);
              }
            } else if (!isBrandishing) {
              this.triggerHitStop(hitWeakPoint ? 0.04 : 0.025);
            }
          }
        }
      }
    }
  }

  _canWhipHitTarget(whipState, targetId, isBrandishing, currentTime) {
    const lastHitTime = whipState.hitRegistry.get(targetId);
    if (lastHitTime === undefined) return true;
    if (!isBrandishing) return false; // Single strike hits each target once per swing
    const cooldown = HUNTER_CONFIG.brandishHitCooldown || 0.14;
    return currentTime - lastHitTime >= cooldown;
  }

  _deflectProjectilesWithSegments(segments, hunter, projectiles, boss, particles, audio) {
    // 1. Standard Enemy Projectiles (Femur Bones, Fireballs, Venom, Spectral Waves)
    if (projectiles) {
      const enemyProjs = projectiles.getEnemyProjectiles();
      for (let i = 0; i < enemyProjs.length; i++) {
        const p = enemyProjs[i];
        if (!p.active || !p.deflectable) continue;

        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s];
          if (
            segmentIntersectsAABB(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              p.x - 4,
              p.y - 4,
              p.width + 8,
              p.height + 8
            )
          ) {
            projectiles.deflectProjectile(p, hunter.facing, -0.45, particles, audio);
            break;
          }
        }
      }
    }

    // 2. Boss Malakor's Deflectable Eclipse Orbs & Seraph Meteors
    if (boss && Array.isArray(boss.hazards)) {
      for (let i = 0; i < boss.hazards.length; i++) {
        const h = boss.hazards[i];
        if (!h.active || !h.deflectable) continue;

        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s];
          if (
            segmentIntersectsAABB(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              h.x - 4,
              h.y - 4,
              h.width + 8,
              h.height + 8
            )
          ) {
            h.active = false;
            if (particles) {
              particles.spawnDeflectSpark(h.centerX, h.centerY, hunter.facing, -0.5);
            }
            if (audio) {
              audio.playSfx('DEFLECT', h.centerX);
            }
            break;
          }
        }
      }
    }
  }

  // ==========================================================================
  // 2. PLAYER SUB-WEAPON PROJECTILES RESOLVER
  // ==========================================================================

  _resolvePlayerProjectiles(
    hunter,
    enemies,
    boss,
    projectiles,
    pickups,
    level,
    particles,
    audio,
    atmosphere,
    camera
  ) {
    const playerProjs = projectiles.getPlayerProjectiles();
    if (playerProjs.length === 0) return;

    for (let pIdx = 0; pIdx < playerProjs.length; pIdx++) {
      const proj = playerProjs[pIdx];
      if (!proj.active) continue;

      // A. Break Candelabras with Sub-Weapons (except full-screen Holy Relic burst)
      if (level && proj.type !== 'HOLY_RELIC_BURST') {
        level.checkWeaponHitCandles(
          proj.prevX + proj.width * 0.5,
          proj.prevY + proj.height * 0.5,
          proj.centerX,
          proj.centerY,
          particles,
          audio,
          pickups
        );
      }

      // B. Hit Active Enemies
      if (enemies) {
        const activeEnemies = enemies.getActiveEnemies();
        for (let eIdx = 0; eIdx < activeEnemies.length; eIdx++) {
          const enemy = activeEnemies[eIdx];
          if (!projectiles.canHitTarget(proj, enemy.id)) continue;

          const hurtbox = enemy.getHurtbox();
          if (
            hurtbox &&
            aabbOverlap(
              proj.x,
              proj.y,
              proj.width,
              proj.height,
              hurtbox.x,
              hurtbox.y,
              hurtbox.width,
              hurtbox.height
            )
          ) {
            const didHit = enemy.takeDamage(proj.damage, proj.centerX, {
              particles,
              audio,
              hunter,
              pickups,
              camera
            });
            if (didHit) {
              projectiles.registerHit(proj, enemy.id, particles);
              if (!proj.active) break;
            }
          }
        }
      }

      if (!proj.active) continue;

      // C. Hit Boss Arch-Prelate Malakor
      if (boss && boss.isVulnerable() && projectiles.canHitTarget(proj, boss.id)) {
        const weakBox = boss.getWeakPointBox();
        const bodyBox = boss.getHurtbox();

        const hitWeak =
          weakBox &&
          aabbOverlap(
            proj.x,
            proj.y,
            proj.width,
            proj.height,
            weakBox.x,
            weakBox.y,
            weakBox.width,
            weakBox.height
          );
        const hitBody =
          !hitWeak &&
          bodyBox &&
          aabbOverlap(
            proj.x,
            proj.y,
            proj.width,
            proj.height,
            bodyBox.x,
            bodyBox.y,
            bodyBox.width,
            bodyBox.height
          );

        if (hitWeak || hitBody) {
          const wasAlive = !boss.dying && !boss.dead;
          const didHit = boss.takeDamage(proj.damage, hunter.centerX, {
            particles,
            audio,
            camera,
            atmosphere,
            hunter,
            isCritical: hitWeak
          });

          if (didHit) {
            projectiles.registerHit(proj, boss.id, particles);
            if (wasAlive && (boss.dying || boss.dead)) {
              this.triggerSlowMo(0.75, 0.22);
              if (camera && typeof camera.triggerImpactZoom === 'function') {
                camera.triggerImpactZoom(0.11, 0.7);
              }
            }
          }
        }
      }
    }
  }

  // ==========================================================================
  // 3. ENEMY & BOSS THREATS AGAINST THE HUNTER
  // ==========================================================================

  _resolveThreatsAgainstHunter(
    hunter,
    enemies,
    boss,
    projectiles,
    particles,
    audio,
    camera
  ) {
    if (hunter.invulnTimer > 0) return;

    const hx = hunter.x + 2;
    const hy = hunter.y + 2;
    const hw = Math.max(4, hunter.width - 4);
    const hh = Math.max(8, hunter.height - 4);

    // 1. Enemy Projectiles
    if (projectiles) {
      const enemyProjs = projectiles.getEnemyProjectiles();
      for (let i = 0; i < enemyProjs.length; i++) {
        const p = enemyProjs[i];
        if (!p.active) continue;

        if (aabbOverlap(hx, hy, hw, hh, p.x, p.y, p.width, p.height)) {
          p.active = false;
          if (hunter.takeDamage(p.damage || 3, p.centerX, audio, particles, camera)) {
            this.triggerHitStop(0.04);
            return;
          }
        }
      }
    }

    // 2. Active Enemies (Melee Weapon Hitboxes & Body Contact)
    if (enemies) {
      const activeEnemies = enemies.getActiveEnemies();
      for (let i = 0; i < activeEnemies.length; i++) {
        const e = activeEnemies[i];

        // Check extended melee attack box (Sword Slash, Astral Lance Lunge, Halberd Cleave)
        const atkBox = e.getAttackHitbox();
        if (atkBox && aabbOverlap(hx, hy, hw, hh, atkBox.x, atkBox.y, atkBox.width, atkBox.height)) {
          if (hunter.takeDamage(atkBox.damage || 4, e.centerX, audio, particles, camera)) {
            this.triggerHitStop(0.04);
            return;
          }
        }

        // Check body contact box
        const contactBox = e.getContactHitbox();
        if (
          contactBox &&
          aabbOverlap(hx, hy, hw, hh, contactBox.x, contactBox.y, contactBox.width, contactBox.height)
        ) {
          if (hunter.takeDamage(contactBox.damage || 3, e.centerX, audio, particles, camera)) {
            this.triggerHitStop(0.035);
            return;
          }
        }
      }
    }

    // 3. Boss Arch-Prelate Malakor (Scythe/Dive Melee, Erupting Pillars, Orbs & Contact)
    if (boss && boss.active && !boss.dead && !boss.dying) {
      // A. Boss Scythe Sweep / Seraph Dive Melee Box
      const bossAtk = boss.getAttackHitbox();
      if (
        bossAtk &&
        aabbOverlap(hx, hy, hw, hh, bossAtk.x, bossAtk.y, bossAtk.width, bossAtk.height)
      ) {
        if (hunter.takeDamage(bossAtk.damage || 5, boss.centerX, audio, particles, camera)) {
          this.triggerHitStop(0.045);
          return;
        }
      }

      // B. Boss Supernatural Hazards (Erupting Blood Pillars, Eclipse Orbs, Seraph Meteors)
      for (let i = 0; i < boss.hazards.length; i++) {
        const h = boss.hazards[i];
        if (!h.active) continue;
        if (h.type === BOSS_HAZARD_TYPES.BLOOD_PILLAR && !h.erupting) continue;

        if (aabbOverlap(hx, hy, hw, hh, h.x, h.y, h.width, h.height)) {
          if (h.type !== BOSS_HAZARD_TYPES.BLOOD_PILLAR) {
            h.active = false;
          }
          if (hunter.takeDamage(h.damage || 4, h.centerX, audio, particles, camera)) {
            this.triggerHitStop(0.04);
            return;
          }
        }
      }

      // C. Boss Body Contact
      const bossContact = boss.getContactHitbox();
      if (
        bossContact &&
        aabbOverlap(
          hx,
          hy,
          hw,
          hh,
          bossContact.x,
          bossContact.y,
          bossContact.width,
          bossContact.height
        )
      ) {
        if (hunter.takeDamage(bossContact.damage || 4, boss.centerX, audio, particles, camera)) {
          this.triggerHitStop(0.04);
          return;
        }
      }
    }
  }
}