/**
 * 16-bit Gothic Sub-Weapon Projectiles, Enemy Projectiles & Collectible Pickups.
 *
 * ProjectileManager:
 *   - Hunter Sub-Weapons:
 *       1. DAGGER ("Silver Throwing Blade"): high-velocity horizontal silver blade
 *       2. AXE ("Executioner Battle-Axe"): high parabolic arc, pierces aerial foes
 *       3. HOLY_WATER ("Sanctified Brimstone"): shatters on ground into creeping pixel-fire pillars
 *       4. CROSS ("Grand Astral Crucifix"): spinning boomerang crucifix returning to the Hunter
 *       5. HOLY_RELIC ("Tear of the Solar Seraph"): full-screen celestial shockwave & cross burst
 *   - Enemy Projectiles:
 *       Spinning Skeleton Femurs, Gargoyle Blood-Fireballs, Spider Venom Globs,
 *       and Spectral Knight Astral Waves (all deflectable by the Hunter's whip & free-whirl).
 *
 * PickupManager:
 *   - Breakable Candle, Secret Wall & Boss Drops:
 *       Small Swaying Hearts (+1), Large Ruby Hearts (+5), Sub-Weapon Glass Orbs,
 *       Cathedral Wall Meat (+8 HP), Gold Rosary Relics, and the Stage-Clear Boss Soul Orb.
 */

import {
  GRAVITY,
  SCREEN_HEIGHT,
  COLLISION_FLAGS,
  SUBWEAPONS,
  SUBWEAPON_ORDER
} from '../data/constants.js';
import { PALETTES, hexToRgba } from '../data/palettes.js';
import { PROP_DEFS } from '../render/sprites_props.js';
import {
  PI,
  TWO_PI,
  clamp,
  lerp,
  aabbOverlap,
  segmentIntersectsAABB
} from '../utils/math.js';

export const PROJECTILE_TYPES = {
  // Player Sub-Weapon Projectiles
  DAGGER: 'DAGGER',
  AXE: 'AXE',
  HOLY_WATER_VIAL: 'HOLY_WATER_VIAL',
  HOLY_FLAME: 'HOLY_FLAME',
  CROSS: 'CROSS',
  HOLY_RELIC_BURST: 'HOLY_RELIC_BURST',

  // Enemy Projectiles
  ENEMY_BONE: 'ENEMY_BONE',
  ENEMY_FIREBALL: 'ENEMY_FIREBALL',
  ENEMY_VENOM: 'ENEMY_VENOM',
  ENEMY_SPECTRAL_WAVE: 'ENEMY_SPECTRAL_WAVE'
};

export const PICKUP_TYPES = {
  SMALL_HEART: 'SMALL_HEART',
  LARGE_HEART: 'LARGE_HEART',
  SUBWEAPON_ORB: 'SUBWEAPON_ORB',
  WALL_MEAT: 'WALL_MEAT',
  GOLD_ROSARY: 'GOLD_ROSARY',
  BOSS_ORB: 'BOSS_ORB'
};

// ============================================================================
// 1. PROJECTILE MANAGER (Sub-Weapons & Enemy Projectiles)
// ============================================================================

export class ProjectileManager {
  constructor(maxProjectiles = 64) {
    this.maxProjectiles = maxProjectiles;
    this.projectiles = [];
    this.time = 0;
  }

  clear() {
    this.projectiles.length = 0;
  }

  reset() {
    this.clear();
    this.time = 0;
  }

  /**
   * Returns all active player sub-weapon projectiles.
   */
  getPlayerProjectiles() {
    return this.projectiles.filter((p) => p.active && p.isPlayer);
  }

  /**
   * Returns all active enemy projectiles.
   */
  getEnemyProjectiles() {
    return this.projectiles.filter((p) => p.active && !p.isPlayer);
  }

  /**
   * Spawns a generic projectile into the active list.
   */
  spawn(config = {}) {
    if (this.projectiles.length >= this.maxProjectiles) {
      // Remove oldest inactive or oldest projectile
      const inactiveIdx = this.projectiles.findIndex((p) => !p.active);
      if (inactiveIdx >= 0) {
        this.projectiles.splice(inactiveIdx, 1);
      } else {
        this.projectiles.shift();
      }
    }

    const w = config.width || 12;
    const h = config.height || 12;
    const x = (config.x || 0) - w * 0.5;
    const y = (config.y || 0) - h * 0.5;

    const proj = {
      id: config.id || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      active: true,
      type: config.type || PROJECTILE_TYPES.DAGGER,
      isPlayer: config.isPlayer !== undefined ? Boolean(config.isPlayer) : true,
      x,
      y,
      prevX: x,
      prevY: y,
      centerX: x + w * 0.5,
      centerY: y + h * 0.5,
      width: w,
      height: h,
      vx: config.vx || 0,
      vy: config.vy || 0,
      ax: config.ax || 0,
      ay: config.ay || 0,
      gravityScale: config.gravityScale !== undefined ? config.gravityScale : 0,
      facing: config.facing || (config.vx >= 0 ? 1 : -1),
      rotation: config.rotation || 0,
      vRot: config.vRot || 0,
      age: 0,
      life: config.life || 2.5,
      damage: config.damage !== undefined ? config.damage : 4,
      piercing: Boolean(config.piercing),
      hitCooldown: config.hitCooldown || 0.22,
      hitTargets: new Map(), // targetId -> lastHitAge
      deflectable: config.deflectable !== undefined ? Boolean(config.deflectable) : false,
      deflected: false,
      collideWorld: config.collideWorld !== undefined ? Boolean(config.collideWorld) : false,
      // Boomerang Cross state
      originX: config.originX !== undefined ? config.originX : x,
      returning: false,
      turnTimer: config.turnTimer || 0.52,
      maxSpeed: config.maxSpeed || 200,
      // Holy Flame spreading state
      spreadGeneration: config.spreadGeneration || 0,
      spreadDir: config.spreadDir || 1,
      spreadTimer: config.spreadTimer || 0.12,
      hasSpread: false,
      // Visual trail
      trail: []
    };

    this.projectiles.push(proj);
    return proj;
  }

  // ==========================================================================
  // PLAYER SUB-WEAPON SPAWNERS
  // ==========================================================================

  /**
   * Spawns the Hunter's currently equipped secondary sub-weapon.
   *
   * @param {string} subweaponKey - 'DAGGER' | 'AXE' | 'HOLY_WATER' | 'CROSS' | 'HOLY_RELIC'
   * @param {number} x - Spawn world X (hand position)
   * @param {number} y - Spawn world Y (hand position)
   * @param {number} facing - +1 (right) or -1 (left)
   * @param {object} context - `{ audio, particles, atmosphere, camera }`
   */
  spawnSubweapon(subweaponKey, x, y, facing = 1, context = {}) {
    const dir = facing >= 0 ? 1 : -1;
    const key = String(subweaponKey || 'AXE').toUpperCase();
    const { audio, particles, atmosphere, camera } = context;

    switch (key) {
      case 'DAGGER': {
        if (audio) audio.playSfx('SUB_DAGGER', x);
        return this.spawn({
          type: PROJECTILE_TYPES.DAGGER,
          isPlayer: true,
          x: x + dir * 10,
          y: y - 2,
          width: 16,
          height: 7,
          vx: dir * 285,
          vy: 0,
          facing: dir,
          damage: (SUBWEAPONS && SUBWEAPONS.DAGGER && SUBWEAPONS.DAGGER.damage) || 4,
          piercing: false,
          life: 1.4
        });
      }

      case 'AXE': {
        if (audio) audio.playSfx('SUB_AXE', x);
        return this.spawn({
          type: PROJECTILE_TYPES.AXE,
          isPlayer: true,
          x: x + dir * 8,
          y: y - 8,
          width: 20,
          height: 20,
          vx: dir * 124,
          vy: -272,
          gravityScale: 0.94,
          facing: dir,
          vRot: dir * 16,
          damage: (SUBWEAPONS && SUBWEAPONS.AXE && SUBWEAPONS.AXE.damage) || 7,
          piercing: true,
          hitCooldown: 0.24,
          life: 2.2
        });
      }

      case 'HOLY_WATER': {
        if (audio) audio.playSfx('SUB_DAGGER', x);
        return this.spawn({
          type: PROJECTILE_TYPES.HOLY_WATER_VIAL,
          isPlayer: true,
          x: x + dir * 8,
          y: y - 4,
          width: 12,
          height: 14,
          vx: dir * 128,
          vy: -115,
          gravityScale: 0.92,
          facing: dir,
          vRot: dir * 10,
          damage: 3,
          piercing: false,
          collideWorld: true,
          life: 2.0
        });
      }

      case 'CROSS': {
        if (audio) audio.playSfx('SUB_CROSS', x);
        return this.spawn({
          type: PROJECTILE_TYPES.CROSS,
          isPlayer: true,
          x: x + dir * 10,
          y: y - 2,
          originX: x,
          width: 22,
          height: 22,
          vx: dir * 195,
          vy: 0,
          facing: dir,
          vRot: dir * 18,
          damage: (SUBWEAPONS && SUBWEAPONS.CROSS && SUBWEAPONS.CROSS.damage) || 6,
          piercing: true,
          hitCooldown: 0.22,
          turnTimer: 0.54,
          maxSpeed: 205,
          life: 3.2
        });
      }

      case 'HOLY_RELIC': {
        return this.triggerHolyRelicBlast(x, y, context);
      }

      default:
        return this.spawnSubweapon('AXE', x, y, dir, context);
    }
  }

  /**
   * Unleashes the Tear of the Solar Seraph (Holy Relic):
   * Full-screen radiant flash, celestial choir blast, enemy projectile purge,
   * and heavy holy damage across the entire camera viewport.
   */
  triggerHolyRelicBlast(x, y, context = {}) {
    const { audio, particles, atmosphere, camera } = context;

    if (audio) audio.playSfx('HOLY_RELIC', x);
    if (atmosphere && typeof atmosphere.triggerHolyRelicFlash === 'function') {
      atmosphere.triggerHolyRelicFlash(1.0);
    }
    if (camera) {
      camera.addShake(4.8, 0.42);
      if (typeof camera.triggerImpactZoom === 'function') {
        camera.triggerImpactZoom(0.08, 0.35);
      }
    }

    const viewW = camera ? camera.viewWidth : 398;
    const viewH = camera ? camera.viewHeight : SCREEN_HEIGHT;
    const centerX = camera ? camera.centerX : x;
    const centerY = camera ? camera.centerY : y;

    if (particles) {
      particles.spawnHolyRelicBurst(centerX, centerY, viewW, viewH);
    }

    // Vaporize all active enemy projectiles on screen
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.active && !p.isPlayer) {
        p.active = false;
        if (particles) {
          particles.spawnDeflectSpark(p.centerX, p.centerY, 0, -1);
        }
      }
    }

    return this.spawn({
      type: PROJECTILE_TYPES.HOLY_RELIC_BURST,
      isPlayer: true,
      x: centerX,
      y: centerY,
      width: viewW + 64,
      height: viewH + 32,
      vx: 0,
      vy: 0,
      damage: (SUBWEAPONS && SUBWEAPONS.HOLY_RELIC && SUBWEAPONS.HOLY_RELIC.damage) || 14,
      piercing: true,
      hitCooldown: 0.6,
      life: 0.75
    });
  }

  /**
   * Shatters a Sanctified Brimstone vial at `(x, floorY)` into a spreading carpet of
   * blue/cyan pixel-fire pillars.
   */
  _shatterHolyWaterVial(vial, floorY, particles = null, audio = null) {
    vial.active = false;
    if (audio) {
      audio.playSfx('SUB_HOLY_WATER', vial.centerX);
    }
    if (particles) {
      particles.spawnPixelFireBurst(vial.centerX, floorY - 6, true, 5);
    }

    // Spawn initial central holy flame pillar + propagating wave in facing direction
    this.spawnHolyFlamePillar(vial.centerX, floorY, vial.facing, 3);
  }

  spawnHolyFlamePillar(x, floorY, spreadDir = 1, generationsRemaining = 2) {
    const w = 14;
    const h = 24;
    const proj = this.spawn({
      type: PROJECTILE_TYPES.HOLY_FLAME,
      isPlayer: true,
      x,
      y: floorY - h * 0.5,
      width: w,
      height: h,
      vx: 0,
      vy: 0,
      facing: spreadDir,
      damage: (SUBWEAPONS && SUBWEAPONS.HOLY_WATER && SUBWEAPONS.HOLY_WATER.damage) || 3,
      piercing: true,
      hitCooldown: 0.18,
      life: 1.35,
      spreadGeneration: generationsRemaining,
      spreadDir,
      spreadTimer: 0.09
    });
    proj.y = floorY - h;
    proj.centerY = proj.y + h * 0.5;
    return proj;
  }

  // ==========================================================================
  // ENEMY PROJECTILE SPAWNERS
  // ==========================================================================

  /**
   * Spawns a spinning femur bone thrown by a Skeleton Warrior.
   */
  spawnEnemyBone(x, y, targetX, targetY, audio = null) {
    const dx = targetX - x;
    const dir = dx >= 0 ? 1 : -1;
    const dist = clamp(Math.abs(dx), 48, 190);
    const vx = dir * clamp(dist * 0.85, 72, 138);
    const vy = -188;

    if (audio) audio.playSfx('BONE_THROW', x);

    return this.spawn({
      type: PROJECTILE_TYPES.ENEMY_BONE,
      isPlayer: false,
      x,
      y,
      width: 12,
      height: 12,
      vx,
      vy,
      gravityScale: 0.78,
      facing: dir,
      vRot: dir * 15,
      damage: 3,
      deflectable: true,
      life: 2.4
    });
  }

  /**
   * Spawns a crimson blood-fireball from a Gargoyle or Bone Pillar.
   */
  spawnEnemyFireball(x, y, vx, vy = 0, damage = 4) {
    return this.spawn({
      type: PROJECTILE_TYPES.ENEMY_FIREBALL,
      isPlayer: false,
      x,
      y,
      width: 10,
      height: 10,
      vx,
      vy,
      facing: vx >= 0 ? 1 : -1,
      damage,
      deflectable: true,
      life: 2.5
    });
  }

  /**
   * Spawns a venomous acid glob spit by a Giant Corpse Spider.
   */
  spawnEnemyVenom(x, y, targetX, targetY, audio = null) {
    const dx = targetX - x;
    const dy = targetY - y;
    const dist = Math.max(24, Math.hypot(dx, dy));
    const speed = 148;
    const vx = (dx / dist) * speed;
    const vy = (dy / dist) * speed - 55;

    if (audio) audio.playSfx('SPIDER_SPIT', x);

    return this.spawn({
      type: PROJECTILE_TYPES.ENEMY_VENOM,
      isPlayer: false,
      x,
      y,
      width: 10,
      height: 10,
      vx,
      vy,
      gravityScale: 0.45,
      facing: vx >= 0 ? 1 : -1,
      damage: 4,
      deflectable: true,
      collideWorld: true,
      life: 2.2
    });
  }

  /**
   * Spawns an astral lance shockwave from a Spectral Knight.
   */
  spawnSpectralWave(x, y, facing = -1) {
    const dir = facing >= 0 ? 1 : -1;
    return this.spawn({
      type: PROJECTILE_TYPES.ENEMY_SPECTRAL_WAVE,
      isPlayer: false,
      x,
      y,
      width: 14,
      height: 20,
      vx: dir * 165,
      vy: 0,
      facing: dir,
      damage: 4,
      deflectable: true,
      life: 1.6
    });
  }

  // ==========================================================================
  // DEFLECTION & TARGET HIT TRACKING
  // ==========================================================================

  /**
   * Deflects an enemy projectile when struck by the Hunter's Morningstar whip
   * or held-button free chain whirl.
   */
  deflectProjectile(proj, dirX = 1, dirY = -0.4, particles = null, audio = null) {
    if (!proj || !proj.active || !proj.deflectable) return false;

    if (particles) {
      particles.spawnDeflectSpark(proj.centerX, proj.centerY, dirX, dirY);
      if (proj.type === PROJECTILE_TYPES.ENEMY_BONE) {
        particles.spawnBoneBurst(proj.centerX, proj.centerY, 3, 0.7);
      }
    }
    if (audio) {
      audio.playSfx('DEFLECT', proj.centerX);
    }

    // Reverse projectile into a deflected player-owned projectile that arcs away
    proj.isPlayer = true;
    proj.deflected = true;
    proj.deflectable = false;
    proj.damage = 4;
    const spd = Math.max(150, Math.hypot(proj.vx, proj.vy) * 1.25);
    const norm = Math.hypot(dirX, dirY) || 1;
    proj.vx = (dirX / norm) * spd;
    proj.vy = (dirY / norm) * spd - 45;
    proj.gravityScale = 0.65;
    proj.life = Math.min(proj.life, proj.age + 0.65);
    return true;
  }

  /**
   * Returns true if `proj` can currently deal damage to `targetId` (respecting piercing cooldowns).
   */
  canHitTarget(proj, targetId) {
    if (!proj || !proj.active) return false;
    const lastHit = proj.hitTargets.get(targetId);
    if (lastHit === undefined) return true;
    return proj.age - lastHit >= proj.hitCooldown;
  }

  /**
   * Records a hit on `targetId` and deactivates non-piercing projectiles.
   */
  registerHit(proj, targetId, particles = null) {
    if (!proj) return;
    proj.hitTargets.set(targetId, proj.age);

    if (particles && proj.type !== PROJECTILE_TYPES.HOLY_RELIC_BURST) {
      particles.spawnWhipSpark(proj.centerX, proj.centerY, proj.facing, 0, false);
    }

    if (!proj.piercing) {
      proj.active = false;
    }
  }

  // ==========================================================================
  // PER-FRAME SIMULATION UPDATE
  // ==========================================================================

  /**
   * Updates all active projectiles.
   */
  update(
    dt = 1 / 60,
    level = null,
    hunter = null,
    particles = null,
    audio = null,
    camera = null
  ) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.time += clampedDt;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p.active) {
        this.projectiles.splice(i, 1);
        continue;
      }

      p.age += clampedDt;
      if (p.age >= p.life) {
        p.active = false;
        this.projectiles.splice(i, 1);
        continue;
      }

      p.prevX = p.x;
      p.prevY = p.y;

      // 1. Boomerang Grand Sacred Cross turnaround logic
      if (p.type === PROJECTILE_TYPES.CROSS) {
        if (!p.returning && p.age >= p.turnTimer) {
          p.returning = true;
          p.hitTargets.clear(); // Can strike enemies again on the return pass!
          if (audio) audio.playSfx('SUB_CROSS', p.centerX);
        }
        if (p.returning) {
          const targetDir =
            hunter && hunter.active !== false
              ? hunter.centerX < p.centerX
                ? -1
                : 1
              : -p.facing;
          p.vx = clamp(p.vx + targetDir * 520 * clampedDt, -p.maxSpeed, p.maxSpeed);
          if ( hunter && hunter.active !== false) {
            const dy = hunter.centerY - p.centerY;
            p.vy = clamp(dy * 3.2, -90, 90);

            // Catch returning cross
            if (
              p.age > p.turnTimer + 0.15 &&
              aabbOverlap(p.x, p.y, p.width, p.height, hunter.x, hunter.y, hunter.width, hunter.height)
            ) {
              p.active = false;
              if (typeof hunter.addHearts === 'function') hunter.addHearts(1);
              if (audio) audio.playSfx('PICKUP_HEART', p.centerX);
              this.projectiles.splice(i, 1);
              continue;
            }
          }
        }
      }

      // 2. Sanctified Brimstone (Holy Flame) floor propagation
      if (p.type === PROJECTILE_TYPES.HOLY_FLAME) {
        if (!p.hasSpread && p.spreadGeneration > 0 && p.age >= p.spreadTimer) {
          p.hasSpread = true;
          const nextX = p.centerX + p.spreadDir * 14;
          const floorY = level ? level.getGroundY(nextX, p.y - 8, p.y + p.height + 16) : p.y + p.height;
          this.spawnHolyFlamePillar(nextX, floorY, p.spreadDir, p.spreadGeneration - 1);
        }
      }

      // 3. Apply Gravity & Linear Motion
      if (p.gravityScale !== 0) {
        p.vy += GRAVITY * p.gravityScale * clampedDt;
      }
      p.vx += p.ax * clampedDt;
      p.vy += p.ay * clampedDt;

      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
      p.centerX = p.x + p.width * 0.5;
      p.centerY = p.y + p.height * 0.5;
      p.rotation += p.vRot * clampedDt;

      // Record motion trail for Axe, Cross & Dagger
      if (
        p.type === PROJECTILE_TYPES.AXE ||
        p.type === PROJECTILE_TYPES.CROSS ||
        p.type === PROJECTILE_TYPES.DAGGER
      ) {
        p.trail.unshift({ x: p.centerX, y: p.centerY, rot: p.rotation });
        if (p.trail.length > 4) p.trail.pop();
      }

      // 4. World Terrain Collision for Holy Water Vials & Spider Venom
      if (p.collideWorld && level) {
        const bottomY = p.y + p.height;
        const hitSolid = level.isSolidAtPixel(p.centerX, bottomY);
        const hitOneWay = p.vy > 0 && level.isOneWayAtPixel(p.centerX, bottomY);

        if (hitSolid || hitOneWay) {
          const snappedFloorY = Math.floor(bottomY / 16) * 16;
          if (p.type === PROJECTILE_TYPES.HOLY_WATER_VIAL) {
            this._shatterHolyWaterVial(p, snappedFloorY, particles, audio);
            this.projectiles.splice(i, 1);
            continue;
          } else if (p.type === PROJECTILE_TYPES.ENEMY_VENOM) {
            p.active = false;
            if (particles) {
              particles.spawnWaterSplash(p.centerX, snappedFloorY, 0.6);
            }
            this.projectiles.splice(i, 1);
            continue;
          }
        }
      }

      // 5. Offscreen Culling (with generous margin for boomerang Cross)
      if (camera && p.type !== PROJECTILE_TYPES.HOLY_RELIC_BURST) {
        const margin = p.type === PROJECTILE_TYPES.CROSS ? 140 : 80;
        if (!camera.isVisible(p.x, p.y, p.width, p.height, margin)) {
          p.active = false;
          this.projectiles.splice(i, 1);
        }
      }
    }
  }

  // ==========================================================================
  // 16-BIT PIXEL ART PROJECTILE RENDERER
  // ==========================================================================

  render(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || this.projectiles.length === 0) return;

    const camX = camera.x;
    const camY = camera.y;
    const weapPal = PALETTES.WEAPONS;

    ctx.save();

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;

      const sx = Math.round(p.centerX - camX);
      const sy = Math.round(p.centerY - camY);

      // Render motion afterimages for Axe, Cross, and Dagger
      if (p.trail && p.trail.length > 1) {
        for (let tIdx = p.trail.length - 1; tIdx >= 1; tIdx--) {
          const tr = p.trail[tIdx];
          const tx = Math.round(tr.x - camX);
          const ty = Math.round(tr.y - camY);
          ctx.fillStyle = hexToRgba(weapPal.enchantBright, 0.22 * (1 - tIdx / p.trail.length));
          ctx.fillRect(tx - 3, ty - 3, 6, 6);
        }
      }

      switch (p.type) {
        case PROJECTILE_TYPES.DAGGER:
          this._renderDagger(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.AXE:
          this._renderAxe(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.HOLY_WATER_VIAL:
          this._renderHolyWaterVial(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.HOLY_FLAME:
          this._renderHolyFlame(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.CROSS:
          this._renderSacredCross(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.HOLY_RELIC_BURST:
          this._renderHolyRelicWave(ctx, p, camera);
          break;

        case PROJECTILE_TYPES.ENEMY_BONE:
          this._renderEnemyBone(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.ENEMY_FIREBALL:
          this._renderEnemyFireball(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.ENEMY_VENOM:
          this._renderEnemyVenom(ctx, p, sx, sy, atlas);
          break;

        case PROJECTILE_TYPES.ENEMY_SPECTRAL_WAVE:
          this._renderSpectralWave(ctx, p, sx, sy);
          break;

        default:
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(sx - 3, sy - 3, 6, 6);
          break;
      }
    }

    ctx.restore();
  }

  _renderDagger(ctx, p, sx, sy, atlas) {
    const weapSet = atlas && atlas.weapons ? atlas.weapons : null;
    const spr =
      weapSet && weapSet.dagger
        ? p.facing < 0 && weapSet.dagger.flipped
          ? weapSet.dagger.flipped
          : weapSet.dagger.surface || weapSet.dagger
        : null;

    if (spr && spr.canvas) {
      ctx.save();
      ctx.translate(sx, sy);
      if (p.facing < 0 && (!weapSet.dagger || !weapSet.dagger.flipped)) {
        ctx.scale(-1, 1);
      }
      ctx.drawImage(
        spr.canvas,
        Math.round(-spr.width * 0.5),
        Math.round(-spr.height * 0.5)
      );
      ctx.restore();
      return;
    }

    const dir = p.facing >= 0 ? 1 : -1;
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(sx - 8, sy - 3, 16, 6);
    ctx.fillStyle = PALETTES.WEAPONS.crossGoldLight;
    ctx.fillRect(sx - dir * 5, sy - 2, 4, 4);
    ctx.fillStyle = PALETTES.WEAPONS.ironSpecular;
    ctx.fillRect(sx - dir * 2, sy - 1, dir * 9, 2);
  }

  _renderAxe(ctx, p, sx, sy, atlas) {
    const weapSet = atlas && atlas.weapons ? atlas.weapons : null;
    const frames = weapSet && weapSet.axeFrames ? weapSet.axeFrames : null;

    if (frames && frames.length > 0) {
      const idx = Math.abs(Math.floor(p.age * 20)) % frames.length;
      const frameObj = frames[idx];
      const spr = frameObj && frameObj.surface ? frameObj.surface : frameObj;
      if (spr && spr.canvas) {
        ctx.drawImage(
          spr.canvas,
          Math.round(sx - spr.width * 0.5),
          Math.round(sy - spr.height * 0.5)
        );
        return;
      }
    }

    ctx.save();
    ctx.translate(sx, sy);
    const quantRot = Math.round(p.rotation / (PI * 0.25)) * (PI * 0.25);
    ctx.rotate(quantRot);
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(-9, -9, 18, 18);
    ctx.fillStyle = PALETTES.WEAPONS.axeWoodLight;
    ctx.fillRect(-2, -8, 4, 16);
    ctx.fillStyle = PALETTES.WEAPONS.ironLight;
    ctx.fillRect(-8, -6, 16, 8);
    ctx.fillStyle = PALETTES.WEAPONS.ironSpecular;
    ctx.fillRect(-8, -6, 16, 2);
    ctx.restore();
  }

  _renderHolyWaterVial(ctx, p, sx, sy, atlas) {
    const weapSet = atlas && atlas.weapons ? atlas.weapons : null;
    const vialObj = weapSet && weapSet.holyWaterVial ? weapSet.holyWaterVial : null;
    const spr = vialObj && vialObj.surface ? vialObj.surface : vialObj;

    if (spr && spr.canvas) {
      ctx.drawImage(
        spr.canvas,
        Math.round(sx - spr.width * 0.5),
        Math.round(sy - spr.height * 0.5)
      );
      return;
    }

    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(sx - 4, sy - 5, 8, 10);
    ctx.fillStyle = PALETTES.WEAPONS.holyBlueBright;
    ctx.fillRect(sx - 3, sy - 3, 6, 7);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - 1, sy - 4, 2, 2);
  }

  _renderHolyFlame(ctx, p, sx, sy, atlas) {
    const weapSet = atlas && atlas.weapons ? atlas.weapons : null;
    const frames = weapSet && weapSet.holyFlameFrames ? weapSet.holyFlameFrames : null;

    if (frames && frames.length > 0) {
      const idx = Math.floor(p.age * 18) % frames.length;
      const frameObj = frames[idx];
      const spr = frameObj && frameObj.surface ? frameObj.surface : frameObj;
      if (spr && spr.canvas) {
        ctx.drawImage(
          spr.canvas,
          Math.round(sx - spr.width * 0.5),
          Math.round(sy + p.height * 0.5 - spr.height)
        );
        return;
      }
    }

    const flickerH = 18 + (Math.floor(p.age * 24) % 5);
    const botY = sy + Math.round(p.height * 0.5);
    ctx.fillStyle = PALETTES.WEAPONS.holyBlueMid;
    ctx.fillRect(sx - 5, botY - flickerH, 10, flickerH);
    ctx.fillStyle = PALETTES.WEAPONS.holyBlueBright;
    ctx.fillRect(sx - 3, botY - flickerH + 3, 6, flickerH - 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - 1, botY - flickerH + 6, 2, flickerH - 6);
  }

  _renderSacredCross(ctx, p, sx, sy, atlas) {
    const weapSet = atlas && atlas.weapons ? atlas.weapons : null;
    const frames = weapSet && weapSet.sacredCrossFrames ? weapSet.sacredCrossFrames : null;

    if (frames && frames.length > 0) {
      const idx = Math.floor(p.age * 22) % frames.length;
      const frameObj = frames[idx];
      const spr = frameObj && frameObj.surface ? frameObj.surface : frameObj;
      if (spr && spr.canvas) {
        ctx.drawImage(
          spr.canvas,
          Math.round(sx - spr.width * 0.5),
          Math.round(sy - spr.height * 0.5)
        );
        return;
      }
    }

    ctx.save();
    ctx.translate(sx, sy);
    const quantRot = Math.round(p.rotation / (PI * 0.25)) * (PI * 0.25);
    ctx.rotate(quantRot);
    ctx.fillStyle = PALETTES.WEAPONS.enchantBright;
    ctx.fillRect(-10, -3, 20, 6);
    ctx.fillRect(-3, -10, 6, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-8, -1, 16, 2);
    ctx.fillRect(-1, -8, 2, 16);
    ctx.restore();
  }

  _renderHolyRelicWave(ctx, p, camera) {
    const t = clamp(p.age / p.life, 0, 1);
    const cx = Math.round(p.centerX - camera.x);
    const cy = Math.round(p.centerY - camera.y);
    const r = Math.round(t * 220);

    ctx.save();
    ctx.strokeStyle = hexToRgba(PALETTES.WEAPONS.crossGoldShine, 1 - t);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TWO_PI);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(PALETTES.WEAPONS.enchantBright, (1 - t) * 0.8);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.68, 0, TWO_PI);
    ctx.stroke();
    ctx.restore();
  }

  _renderEnemyBone(ctx, p, sx, sy, atlas) {
    const weapSet = atlas && atlas.weapons ? atlas.weapons : null;
    const boneFrames =
      weapSet && weapSet.enemyProjectiles && weapSet.enemyProjectiles.boneFrames
        ? weapSet.enemyProjectiles.boneFrames
        : null;

    if (boneFrames && boneFrames.length > 0) {
      const idx = Math.floor(p.age * 16) % boneFrames.length;
      const frameObj = boneFrames[idx];
      const spr = frameObj && frameObj.surface ? frameObj.surface : frameObj;
      if (spr && spr.canvas) {
        ctx.drawImage(
          spr.canvas,
          Math.round(sx - spr.width * 0.5),
          Math.round(sy - spr.height * 0.5)
        );
        return;
      }
    }

    ctx.save();
    ctx.translate(sx, sy);
    const quantRot = Math.round(p.rotation / (PI * 0.25)) * (PI * 0.25);
    ctx.rotate(quantRot);
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(-6, -3, 12, 6);
    ctx.fillStyle = PALETTES.UNDEAD.boneLight;
    ctx.fillRect(-5, -1, 10, 2);
    ctx.fillRect(-6, -2, 3, 4);
    ctx.fillRect(3, -2, 3, 4);
    ctx.restore();
  }

  _renderEnemyFireball(ctx, p, sx, sy, atlas) {
    const pulse = (Math.floor(p.age * 24) & 1) === 0;
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(sx - 5, sy - 5, 10, 10);
    ctx.fillStyle = pulse ? PALETTES.BOSS_MALAKOR.crimsonBright : PALETTES.WEAPONS.flameOrange;
    ctx.fillRect(sx - 4, sy - 4, 8, 8);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - 2, sy - 2, 4, 4);
  }

  _renderEnemyVenom(ctx, p, sx, sy, atlas) {
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(sx - 4, sy - 4, 8, 8);
    ctx.fillStyle = PALETTES.UNDEAD.spiderAcidBright;
    ctx.fillRect(sx - 3, sy - 3, 6, 6);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - 1, sy - 2, 2, 2);
  }

  _renderSpectralWave(ctx, p, sx, sy) {
    const dir = p.facing >= 0 ? 1 : -1;
    ctx.fillStyle = PALETTES.CASTLE_FOES.wraithDark;
    ctx.fillRect(sx - 4, sy - 9, 8, 18);
    ctx.fillStyle = PALETTES.CASTLE_FOES.wraithGlow;
    ctx.fillRect(sx + dir * 1 - 2, sy - 7, 5, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx + dir * 2 - 1, sy - 4, 2, 8);
  }
}

// ============================================================================
// 2. PICKUP MANAGER (Hearts, Sub-Weapon Orbs, Wall Meat & Relics)
// ============================================================================

export class PickupManager {
  constructor(maxPickups = 36) {
    this.maxPickups = maxPickups;
    this.pickups = [];
    this.time = 0;
  }

  clear() {
    this.pickups.length = 0;
  }

  reset() {
    this.clear();
    this.time = 0;
  }

  /**
   * Spawns a collectible item pickup in the world.
   *
   * @param {object} config
   * @param {string} config.type - 'SMALL_HEART' | 'LARGE_HEART' | 'SUBWEAPON_ORB' | 'WALL_MEAT' | 'GOLD_ROSARY' | 'BOSS_ORB'
   * @param {number} config.x - World center X
   * @param {number} config.y - World center Y
   * @param {string} [config.subweaponType='AXE'] - Sub-weapon key if type === 'SUBWEAPON_ORB'
   */
  spawn(config = {}) {
    if (this.pickups.length >= this.maxPickups) {
      this.pickups.shift();
    }

    const type = String(config.type || PICKUP_TYPES.SMALL_HEART).toUpperCase();
    const isSmallHeart = type === PICKUP_TYPES.SMALL_HEART;
    const isBossOrb = type === PICKUP_TYPES.BOSS_ORB;

    const w = isBossOrb ? 20 : isSmallHeart ? 10 : 14;
    const h = isBossOrb ? 20 : isSmallHeart ? 10 : 14;
    const x = (config.x || 0) - w * 0.5;
    const y = (config.y || 0) - h * 0.5;

    const item = {
      id: config.id || `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      active: true,
      type,
      subweaponType: config.subweaponType || 'AXE',
      x,
      y,
      baseX: x,
      width: w,
      height: h,
      centerX: x + w * 0.5,
      centerY: y + h * 0.5,
      vx: config.vx || 0,
      vy: config.vy !== undefined ? config.vy : isSmallHeart ? -35 : -105,
      grounded: false,
      age: 0,
      life: isBossOrb ? 999 : config.life || 11.0,
      swayPhase: Math.random() * TWO_PI
    };

    this.pickups.push(item);
    return item;
  }

  /**
   * Spawns the configured item drop from a broken Wall Sconce or Tall Candelabra.
   */
  spawnFromCandle(candle) {
    if (!candle) return null;
    return this.spawn({
      type: candle.drop || PICKUP_TYPES.SMALL_HEART,
      subweaponType: candle.subweaponType || 'AXE',
      x: candle.centerX !== undefined ? candle.centerX : candle.x + 8,
      y: candle.centerY !== undefined ? candle.centerY : candle.y + 8,
      vy: candle.drop === PICKUP_TYPES.SMALL_HEART ? -30 : -95
    });
  }

  /**
   * Spawns the radiant Sanguine Seraph Boss Orb when Arch-Prelate Malakor is defeated.
   */
  spawnBossOrb(x, y) {
    return this.spawn({
      type: PICKUP_TYPES.BOSS_ORB,
      x,
      y,
      vy: -65,
      life: 999
    });
  }

  /**
   * Updates pickup falling physics, small-heart leaf-sway, ground resting,
   * and collection by the Hunter.
   */
  update(
    dt = 1 / 60,
    level = null,
    hunter = null,
    particles = null,
    audio = null,
    projectiles = null,
    atmosphere = null,
    camera = null
  ) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.time += clampedDt;

    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const it = this.pickups[i];
      if (!it.active) {
        this.pickups.splice(i, 1);
        continue;
      }

      it.age += clampedDt;
      if (it.age >= it.life) {
        it.active = false;
        this.pickups.splice(i, 1);
        continue;
      }

      if (!it.grounded) {
        if (it.type === PICKUP_TYPES.SMALL_HEART) {
          // Classic 16-bit feather-like horizontal sine sway while floating down
          it.vy = Math.min(34, it.vy + 140 * clampedDt);
          it.y += it.vy * clampedDt;
          it.x = it.baseX + Math.sin(it.age * 6.5 + it.swayPhase) * 11;
        } else if (it.type === PICKUP_TYPES.BOSS_ORB) {
          // Boss Orb floats gently down to altar height and hovers
          it.vy = Math.min(48, it.vy + 120 * clampedDt);
          it.y += it.vy * clampedDt;
          const targetHoverY = 140;
          if (it.y >= targetHoverY && it.vy > 0) {
            it.y = targetHoverY;
            it.grounded = true;
            it.vy = 0;
          }
        } else {
          // Heavy ruby hearts, subweapon orbs, and wall meat fall with gravity
          it.vy = Math.min(240, it.vy + GRAVITY * 0.78 * clampedDt);
          it.x += it.vx * clampedDt;
          it.y += it.vy * clampedDt;
        }

        // Check ground landing
        if (level && it.vy >= 0 && it.type !== PICKUP_TYPES.BOSS_ORB) {
          const footX = it.x + it.width * 0.5;
          const footY = it.y + it.height;
          if (level.isSolidAtPixel(footX, footY) || level.isOneWayAtPixel(footX, footY)) {
            const tileTop = Math.floor(footY / 16) * 16;
            it.y = tileTop - it.height;
            it.vy = 0;
            it.vx = 0;
            it.grounded = true;
          }
        }
      } else if (it.type === PICKUP_TYPES.BOSS_ORB) {
        // Gentle levitation bob for the Boss Orb; magnetic pull toward Hunter after 0.6s
        it.y = 140 + Math.sin(it.age * 4.5) * 4;
        if (hunter && hunter.active !== false && it.age > 0.6) {
          const dx = hunter.centerX - it.centerX;
          const dy = hunter.centerY - it.centerY;
          const dist = Math.hypot(dx, dy);
          if (dist < 140 && dist > 1) {
            it.x += (dx / dist) * 110 * clampedDt;
            it.y += (dy / dist) * 110 * clampedDt;
          }
        }
      }

      it.centerX = it.x + it.width * 0.5;
      it.centerY = it.y + it.height * 0.5;

      // Check collection by the Hunter
      if (
        hunter &&
        hunter.active !== false &&
        aabbOverlap(
          it.x - 4,
          it.y - 4,
          it.width + 8,
          it.height + 8,
          hunter.x,
          hunter.y,
          hunter.width,
          hunter.height
        )
      ) {
        this._collectItem(it, hunter, particles, audio, projectiles, atmosphere, camera);
        it.active = false;
        this.pickups.splice(i, 1);
      }
    }
  }

  _collectItem(item, hunter, particles, audio, projectiles, atmosphere, camera) {
    switch (item.type) {
      case PICKUP_TYPES.SMALL_HEART:
        if (typeof hunter.addHearts === 'function') hunter.addHearts(1);
        if (typeof hunter.addScore === 'function') hunter.addScore(100);
        if (audio) audio.playSfx('PICKUP_HEART', item.centerX);
        if (particles) {
          particles.spawnFloatingText(item.centerX, item.y - 2, '+1', PALETTES.PROPS.heartBright);
        }
        break;

      case PICKUP_TYPES.LARGE_HEART:
        if (typeof hunter.addHearts === 'function') hunter.addHearts(5);
        if (typeof hunter.addScore === 'function') hunter.addScore(250);
        if (audio) audio.playSfx('PICKUP_LARGE_HEART', item.centerX);
        if (particles) {
          particles.spawnFloatingText(item.centerX, item.y - 2, '+5 HEARTS', PALETTES.PROPS.heartBright);
        }
        break;

      case PICKUP_TYPES.SUBWEAPON_ORB: {
        const subKey = item.subweaponType || 'AXE';
        if (typeof hunter.unlockAndEquipSubweapon === 'function') {
          hunter.unlockAndEquipSubweapon(subKey);
        } else {
          hunter.currentSubweapon = subKey;
        }
        if (typeof hunter.addHearts === 'function') hunter.addHearts(4);
        if (typeof hunter.addScore === 'function') hunter.addScore(400);
        if (audio) audio.playSfx('PICKUP_SUBWEAPON', item.centerX);
        if (particles) {
          particles.spawnFloatingText(item.centerX, item.y - 2, subKey, PALETTES.WEAPONS.enchantBright);
        }
        break;
      }

      case PICKUP_TYPES.WALL_MEAT:
        if (typeof hunter.heal === 'function') hunter.heal(8);
        if (typeof hunter.addScore === 'function') hunter.addScore(600);
        if (audio) audio.playSfx('PICKUP_MEAT', item.centerX);
        if (particles) {
          particles.spawnFloatingText(item.centerX, item.y - 4, 'MEAT +8 HP', PALETTES.UI.goldShine);
        }
        break;

      case PICKUP_TYPES.GOLD_ROSARY:
        if (typeof hunter.addScore === 'function') hunter.addScore(1000);
        if (typeof hunter.unlockAndEquipSubweapon === 'function') {
          hunter.unlockAndEquipSubweapon('HOLY_RELIC');
        }
        if (projectiles) {
          projectiles.triggerHolyRelicBlast(item.centerX, item.centerY, {
            audio,
            particles,
            atmosphere,
            camera
          });
        }
        if (particles) {
          particles.spawnFloatingText(item.centerX, item.y - 4, 'HOLY ROSARY!', PALETTES.UI.goldShine);
        }
        break;

      case PICKUP_TYPES.BOSS_ORB:
        if (typeof hunter.heal === 'function') hunter.heal(99);
        if (typeof hunter.addScore === 'function') hunter.addScore(5000);
        hunter.collectedBossOrb = true;
        if (audio) audio.playSfx('PICKUP_ORB', item.centerX);
        if (particles) {
          particles.spawnHolyRelicBurst(item.centerX, item.centerY, 320, 200);
          particles.spawnFloatingText(item.centerX, item.y - 6, 'STAGE CLEAR!', PALETTES.UI.goldShine);
        }
        break;

      default:
        break;
    }
  }

  render(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || this.pickups.length === 0) return;

    const camX = camera.x;
    const camY = camera.y;

    ctx.save();

    for (let i = 0; i < this.pickups.length; i++) {
      const it = this.pickups[i];
      if (!it.active) continue;
      if (!camera.isVisible(it.x, it.y, it.width, it.height, 24)) continue;

      // Blink rapidly during final 2 seconds before despawning
      if (it.life < 100 && it.life - it.age < 2.0) {
        if ((Math.floor(it.age * 20) & 1) === 1) continue;
      }

      const sx = Math.round(it.centerX - camX);
      const sy = Math.round(it.centerY - camY);

      const spr = atlas ? atlas.getPickupSprite(it.type, it.subweaponType, time + it.age) : null;
      if (spr && spr.canvas) {
        ctx.drawImage(
          spr.canvas,
          Math.round(sx - spr.width * 0.5),
          Math.round(sy - spr.height * 0.5)
        );
      } else {
        // Crisp 16-bit fallback icon
        ctx.fillStyle = PALETTES.VOID_BLACK;
        ctx.fillRect(sx - 5, sy - 5, 10, 10);
        ctx.fillStyle =
          it.type === PICKUP_TYPES.SUBWEAPON_ORB
            ? PALETTES.WEAPONS.enchantBright
            : PALETTES.PROPS.heartBright;
        ctx.fillRect(sx - 4, sy - 4, 8, 8);
      }
    }

    ctx.restore();
  }
}