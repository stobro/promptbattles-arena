/**
 * 16-bit Gothic Horror Enemy Entities, AI Controllers & Enemy Manager.
 *
 * Implements the five core supernatural enemy archetypes across Castle Morvath:
 *   1. SkeletonEnemy ('SKELETON' — Ossuary Bladesman):
 *      - Tactically spaces itself from the Hunter, lunges with a rusted broadsword,
 *        throws arcing femur bones, and collapses into a bone pile that can reassemble.
 *   2. GargoyleEnemy ('GARGOYLE' — Vesper Blood-Gargoyle):
 *      - Perches motionless as a gothic stone statue until approached, awakens with
 *        flapping leathery wings, hovers in a figure-eight pattern, and executes
 *        high-speed parabolic talons-first swoop dives.
 *   3. SpectralKnightEnemy ('SPECTRAL_KNIGHT' — Wraith Cavalier of Morvath):
 *      - Patrols cathedral halls in ethereal plate, raises a heraldic heater shield
 *        to guard against frontal attacks, phases briefly in spectral mist, and
 *        unleashes high-speed astral lance lunges.
 *   4. PossessedArmourEnemy ('POSSESSED_ARMOUR' — Colossal Dread-Cuirass):
 *      - Towering animated suit of gothic plate armour that marches with ground-shaking
 *        iron footsteps and cleaves a massive crimson-plumed halberd in a 180-degree arc.
 *   5. GiantSpiderEnemy ('GIANT_SPIDER' — Catacomb Weaver):
 *      - Hangs from subterranean crypt ceilings on a taut silk thread, drops in a
 *        sudden ambush when the Hunter passes underneath, scuttles across water and
 *        stone on eight articulated legs, and spits globules of venomous acid.
 */

import { ENEMY_STATS, GRAVITY, SCREEN_HEIGHT } from '../data/constants.js';
import { PALETTES, hexToRgba } from '../data/palettes.js';
import { UNDEAD_ANIMS } from '../render/sprites_enemies_undead.js';
import { CASTLE_ENEMY_ANIMS } from '../render/sprites_enemies_castle.js';
import { PI, TWO_PI, clamp, lerp, aabbOverlap } from '../utils/math.js';

const ALL_ENEMY_ANIMS = {
  ...UNDEAD_ANIMS,
  ...CASTLE_ENEMY_ANIMS
};

/**
 * Default stat fallback table in case a key in `ENEMY_STATS` is omitted.
 */
const DEFAULT_STATS = {
  SKELETON: {
    width: 14,
    height: 32,
    spriteWidth: 48,
    spriteHeight: 48,
    hp: 6,
    damage: 3,
    score: 200,
    speed: 48
  },
  GARGOYLE: {
    width: 20,
    height: 26,
    spriteWidth: 48,
    spriteHeight: 48,
    hp: 8,
    damage: 4,
    score: 350,
    speed: 78
  },
  SPECTRAL_KNIGHT: {
    width: 18,
    height: 36,
    spriteWidth: 56,
    spriteHeight: 52,
    hp: 12,
    damage: 4,
    score: 500,
    speed: 52
  },
  POSSESSED_ARMOUR: {
    width: 24,
    height: 44,
    spriteWidth: 64,
    spriteHeight: 60,
    hp: 18,
    damage: 5,
    score: 800,
    speed: 32
  },
  GIANT_SPIDER: {
    width: 26,
    height: 20,
    spriteWidth: 56,
    spriteHeight: 40,
    hp: 10,
    damage: 4,
    score: 450,
    speed: 66
  }
};

function getEnemyStatConfig(type) {
  const base = DEFAULT_STATS[type] || DEFAULT_STATS.SKELETON;
  const fromConst = ENEMY_STATS && ENEMY_STATS[type] ? ENEMY_STATS[type] : {};
  return { ...base, ...fromConst };
}

/**
 * Safely resolves an enemy sprite frame from `SpriteAtlas` regardless of whether
 * `atlas.getEnemyFrame` or direct dictionary lookup is used.
 */
function resolveAtlasEnemyFrame(atlas, enemyType, frameKey, facing = -1, flashType = null) {
  if (!atlas) return null;

  if (typeof atlas.getEnemyFrame === 'function') {
    const spr = atlas.getEnemyFrame(enemyType, frameKey, facing, flashType);
    if (spr) return spr.surface ? spr.surface : spr;
  }

  const group = atlas.enemies && atlas.enemies[enemyType] ? atlas.enemies[enemyType] : null;
  if (!group) return null;

  const entry =
    (group.frames && group.frames[frameKey]) ||
    group[frameKey] ||
    (group.frames ? Object.values(group.frames)[0] : null);

  if (!entry) return null;

  if (flashType && entry.flash) {
    return entry.flash.surface ? entry.flash.surface : entry.flash;
  }
  // Note: procedural enemy sprites are authored facing LEFT (-1) by default
  if (facing > 0 && entry.flipped) {
    return entry.flipped.surface ? entry.flipped.surface : entry.flipped;
  }
  return entry.surface ? entry.surface : entry;
}

// ============================================================================
// BASE ENEMY CLASS
// ============================================================================

class BaseEnemy {
  constructor(type, config = {}) {
    this.type = type;
    this.stats = getEnemyStatConfig(type);
    this.spawnConfig = { ...config };

    this.id =
      config.id || `${type.toLowerCase()}_${Math.round(config.x || 0)}_${Math.round(config.y || 0)}`;
    this.zoneId = config.zoneId || 'VILLAGE_OUTSKIRTS';

    this.width = config.width || this.stats.width;
    this.height = config.height || this.stats.height;
    this.spriteWidth = this.stats.spriteWidth || 48;
    this.spriteHeight = this.stats.spriteHeight || 48;

    this.spawnX = config.x || 0;
    this.spawnY = config.y || 0;
    this.spawnFacing = config.facing !== undefined ? (config.facing >= 0 ? 1 : -1) : -1;

    this.x = this.spawnX;
    this.y = this.spawnY;
    this.prevX = this.x;
    this.prevY = this.y;
    this.centerX = this.x + this.width * 0.5;
    this.centerY = this.y + this.height * 0.5;

    this.vx = 0;
    this.vy = 0;
    this.facing = this.spawnFacing;
    this.grounded = false;
    this.inWater = false;
    this.noGravity = false;
    this.gravityScale = 1.0;

    // Vitality & Combat
    this.maxHp = config.hp || this.stats.hp || 8;
    this.hp = this.maxHp;
    this.contactDamage = config.damage || this.stats.damage || 3;
    this.attackDamage = this.contactDamage + 1;
    this.scoreValue = config.score || this.stats.score || 250;

    this.active = true;
    this.dead = false;
    this.dying = false;
    this.deathTimer = 0;
    this.invulnTimer = 0;
    this.hitFlashTimer = 0;
    this.hitStunTimer = 0;
    this.knockbackVx = 0;
    this.knockbackResistance = 0.25;

    // Patrol & Aggro
    this.patrolMinX =
      config.patrolMinX !== undefined ? config.patrolMinX : this.spawnX - 64;
    this.patrolMaxX =
      config.patrolMaxX !== undefined ? config.patrolMaxX : this.spawnX + 64;
    this.aggroRange = config.aggroRange || 175;

    // Active melee weapon hitbox (e.g. sword slash, lance lunge, halberd cleave)
    this.activeAttackBox = null;

    // Animation state
    this.animTable = ALL_ENEMY_ANIMS[this.type] || {};
    this.animName = 'IDLE';
    this.animTimer = 0;
    this.animFrameIndex = 0;
    this.currentFrameKey = '';
    this._initDefaultFrame();
  }

  _initDefaultFrame() {
    const firstAnim = Object.values(this.animTable)[0];
    if (firstAnim && Array.isArray(firstAnim.frames) && firstAnim.frames.length > 0) {
      this.currentFrameKey = firstAnim.frames[0];
    }
  }

  reset() {
    this.x = this.spawnX;
    this.y = this.spawnY;
    this.prevX = this.x;
    this.prevY = this.y;
    this.vx = 0;
    this.vy = 0;
    this.facing = this.spawnFacing;
    this.grounded = false;
    this.hp = this.maxHp;
    this.active = true;
    this.dead = false;
    this.dying = false;
    this.deathTimer = 0;
    this.invulnTimer = 0;
    this.hitFlashTimer = 0;
    this.hitStunTimer = 0;
    this.knockbackVx = 0;
    this.activeAttackBox = null;
    this._syncCenters();
  }

  _syncCenters() {
    this.centerX = this.x + this.width * 0.5;
    this.centerY = this.y + this.height * 0.5;
  }

  /**
   * Returns the enemy's body hurtbox for weapon collision tests.
   */
  getHurtbox() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height
    };
  }

  /**
   * Returns the enemy's body contact hitbox (or null if collapsed/intangible).
   */
  getContactHitbox() {
    if (!this.active || this.dead || this.dying) return null;
    return {
      x: this.x + 1,
      y: this.y + 1,
      width: this.width - 2,
      height: this.height - 2,
      damage: this.contactDamage
    };
  }

  /**
   * Returns any extended weapon attack hitbox (sword slash, lance lunge, halberd cleave).
   */
  getAttackHitbox() {
    if (!this.active || this.dead || this.dying) return null;
    return this.activeAttackBox;
  }

  /**
   * Override in shielded enemies (e.g. `SpectralKnightEnemy`) to block/parry frontal hits.
   */
  isBlockingHit(hitX, hitY, sourceX) {
    return false;
  }

  /**
   * Applies damage, hit-flash, knockback, and death sequence to the enemy.
   */
  takeDamage(amount = 4, sourceX = this.centerX, context = {}) {
    if (!this.active || this.dead || this.dying || this.invulnTimer > 0) {
      return false;
    }

    const { particles, audio, hunter, pickups, camera } = context;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.14;
    this.invulnTimer = 0.1;

    const pushDir = this.centerX >= sourceX ? 1 : -1;
    const kbStrength = (1 - this.knockbackResistance) * 78;
    this.knockbackVx = pushDir * kbStrength;
    this.hitStunTimer = Math.min(0.16, (1 - this.knockbackResistance) * 0.16);

    if (this.hp > 0) {
      this.onDamaged(amount, pushDir, context);
      return true;
    }

    // Enemy defeated
    this.onDeath(pushDir, { particles, audio, hunter, pickups, camera });
    return true;
  }

  onDamaged(amount, pushDir, context = {}) {
    const { audio, particles } = context;
    if (audio) audio.playSfx('WHIP_HIT', this.centerX);
    if (particles) {
      particles.spawnBloodBurst(this.centerX, this.centerY, pushDir, -1, 5);
    }
  }

  onDeath(pushDir, context = {}) {
    const { particles, audio, hunter, pickups } = context;
    this.dying = true;
    this.dead = true;
    this.active = false;
    this.activeAttackBox = null;

    if (hunter && typeof hunter.addScore === 'function') {
      hunter.addScore(this.scoreValue);
    }
    if (particles) {
      particles.spawnPixelFireBurst(this.centerX, this.centerY, false, 4);
      particles.spawnFloatingText(
        this.centerX,
        this.y - 4,
        `${this.scoreValue}`,
        PALETTES.UI.goldLight
      );
    }
    if (audio) {
      audio.playSfx('WHIP_HIT', this.centerX);
    }

    // Occasional heart drop from defeated monsters
    if (pickups && typeof pickups.spawn === 'function' && Math.random() < 0.25) {
      pickups.spawn({
        type: 'SMALL_HEART',
        x: this.centerX,
        y: this.centerY,
        vy: -55
      });
    }
  }

  setAnim(animKey, forceRestart = false) {
    if (!this.animTable[animKey]) return;
    if (this.animName !== animKey || forceRestart) {
      this.animName = animKey;
      this.animTimer = 0;
      this.animFrameIndex = 0;
      const def = this.animTable[animKey];
      if (def && def.frames && def.frames.length > 0) {
        this.currentFrameKey = def.frames[0];
      }
    }
  }

  updateAnim(dt) {
    const def = this.animTable[this.animName];
    if (!def || !Array.isArray(def.frames) || def.frames.length === 0) return;

    this.animTimer += dt;
    const dur = def.frameDuration || 0.14;
    if (this.animTimer >= dur) {
      this.animTimer -= dur;
      if (def.loop) {
        this.animFrameIndex = (this.animFrameIndex + 1) % def.frames.length;
      } else {
        this.animFrameIndex = Math.min(def.frames.length - 1, this.animFrameIndex + 1);
      }
    }
    this.currentFrameKey = def.frames[this.animFrameIndex] || def.frames[0];
  }

  updateBaseTimers(dt) {
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    if (this.hitStunTimer > 0) this.hitStunTimer = Math.max(0, this.hitStunTimer - dt);

    if (Math.abs(this.knockbackVx) > 1) {
      this.knockbackVx *= Math.pow(0.82, dt * 60);
      if (Math.abs(this.knockbackVx) < 2) this.knockbackVx = 0;
    }
  }

  render(ctx, camera, atlas, time = 0) {
    if (!this.active || !camera.isVisible(this.x - 24, this.y - 24, this.width + 48, this.height + 48)) {
      return;
    }

    const flashType = this.hitFlashTimer > 0 ? 'white' : null;
    const spr = resolveAtlasEnemyFrame(
      atlas,
      this.type,
      this.currentFrameKey,
      this.facing,
      flashType
    );

    const drawX = Math.round(this.centerX - (spr ? spr.width : this.spriteWidth) * 0.5 - camera.x);
    const drawY = Math.round(this.y + this.height - (spr ? spr.height : this.spriteHeight) + 4 - camera.y);

    if (spr && spr.canvas) {
      ctx.save();
      // Flip horizontally if facing right (+1) and sprite wasn't already pre-flipped
      const needsManualFlip =
        this.facing > 0 &&
        atlas &&
        atlas.enemies &&
        atlas.enemies[this.type] &&
        !atlas.enemies[this.type][this.currentFrameKey]?.flipped;

      if (needsManualFlip) {
        const cx = Math.round(this.centerX - camera.x);
        ctx.translate(cx, drawY);
        ctx.scale(-1, 1);
        ctx.drawImage(spr.canvas, Math.round(-spr.width * 0.5), 0);
      } else {
        ctx.drawImage(spr.canvas, drawX, drawY);
      }
      ctx.restore();
    } else {
      this._renderFallback(ctx, camera);
    }
  }

  _renderFallback(ctx, camera) {
    const sx = Math.round(this.x - camera.x);
    const sy = Math.round(this.y - camera.y);
    ctx.fillStyle = this.hitFlashTimer > 0 ? '#ffffff' : PALETTES.UNDEAD.boneLight;
    ctx.fillRect(sx, sy, this.width, this.height);
  }
}

// ============================================================================
// 1. SKELETON WARRIOR (Ossuary Bladesman)
// ============================================================================

export class SkeletonEnemy extends BaseEnemy {
  constructor(config = {}) {
    super('SKELETON', config);
    this.canReassemble = config.canReassemble !== undefined ? Boolean(config.canReassemble) : true;
    this.throwBones = config.throwBones !== undefined ? Boolean(config.throwBones) : true;
    this.hasReassembledOnce = false;
    this.knockbackResistance = 0.15;

    // States: 'PATROL' | 'SLASH' | 'THROW' | 'COLLAPSED' | 'REASSEMBLE'
    this.state = 'PATROL';
    this.stateTimer = 0;
    this.attackCooldown = 0.8 + Math.random() * 0.6;
    this.patrolDir = this.facing;
    this.spacingPreference = 56;
    this.hasSpawnedProjectileInState = false;
    this.setAnim('WALK');
  }

  reset() {
    super.reset();
    this.hasReassembledOnce = false;
    this.state = 'PATROL';
    this.stateTimer = 0;
    this.attackCooldown = 0.7;
    this.patrolDir = this.spawnFacing;
    this.setAnim('WALK', true);
  }

  getContactHitbox() {
    // While collapsed as a pile of bones on the floor, does not deal contact damage
    if (this.state === 'COLLAPSED' || this.state === 'REASSEMBLE') {
      return null;
    }
    return super.getContactHitbox();
  }

  takeDamage(amount = 4, sourceX = this.centerX, context = {}) {
    // If struck while collapsed on the ground, shatter permanently right away!
    if (this.state === 'COLLAPSED' || this.state === 'REASSEMBLE') {
      this.hasReassembledOnce = true;
      this.hp = 0;
      this.onDeath(this.centerX >= sourceX ? 1 : -1, context);
      return true;
    }
    return super.takeDamage(amount, sourceX, context);
  }

  onDamaged(amount, pushDir, context = {}) {
    const { audio, particles } = context;
    if (audio) audio.playSfx('WHIP_HIT', this.centerX);
    if (particles) {
      particles.spawnBoneBurst(this.centerX, this.centerY, 3, 0.65);
    }
  }

  onDeath(pushDir, context = {}) {
    const { particles, audio, hunter, pickups } = context;

    // First time reaching 0 HP: collapse into a trembling pile of bones if `canReassemble` is enabled
    if (this.canReassemble && !this.hasReassembledOnce) {
      this.hasReassembledOnce = true;
      this.state = 'COLLAPSED';
      this.stateTimer = 1.45;
      this.hp = Math.max(2, Math.round(this.maxHp * 0.5));
      this.vx = 0;
      this.activeAttackBox = null;
      this.invulnTimer = 0.22;
      this.setAnim('COLLAPSE', true);

      if (particles) {
        particles.spawnBoneBurst(this.centerX, this.centerY, 5, 0.75);
      }
      if (audio) {
        audio.playSfx('BONE_SHATTER', this.centerX);
      }
      return;
    }

    // Final destruction: explode into skull, ribs, and femur debris!
    this.dying = true;
    this.dead = true;
    this.active = false;
    this.activeAttackBox = null;

    if (hunter && typeof hunter.addScore === 'function') {
      hunter.addScore(this.scoreValue);
    }
    if (particles) {
      particles.spawnSkeletonCollapse(this.centerX, this.centerY);
      particles.spawnWhipSpark(this.centerX, this.centerY, pushDir, -0.5, true);
    }
    if (audio) {
      audio.playSfx('BONE_SHATTER', this.centerX);
    }
    if (pickups && typeof pickups.spawn === 'function' && Math.random() < 0.35) {
      pickups.spawn({
        type: 'SMALL_HEART',
        x: this.centerX,
        y: this.centerY,
        vy: -60
      });
    }
  }

  update(dt, hunter, level, physics, projectiles, particles, audio) {
    if (!this.active || this.dead) return;

    this.updateBaseTimers(dt);
    this.activeAttackBox = null;

    const hx = hunter ? hunter.centerX : this.centerX - 100;
    const hy = hunter ? hunter.centerY : this.centerY;
    const dx = hx - this.centerX;
    const dy = hy - this.centerY;
    const absDx = Math.abs(dx);

    // 1. Collapsed Bone Pile State
    if (this.state === 'COLLAPSED') {
      this.vx = 0;
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'REASSEMBLE';
        this.stateTimer = 0.42;
        this.setAnim('REASSEMBLE', true);
        if (particles) particles.spawnDustPuff(this.centerX, this.y + this.height, 3);
      }
      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 2. Reassembling State
    if (this.state === 'REASSEMBLE') {
      this.vx = 0;
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'PATROL';
        this.attackCooldown = 0.45;
        this.setAnim('WALK', true);
      }
      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 3. Rusted Broadsword Lunge Slash State
    if (this.state === 'SLASH') {
      this.stateTimer += dt;
      if (this.stateTimer < 0.14) {
        this.vx = -this.facing * 14; // Brief coil back
      } else if (this.stateTimer < 0.28) {
        this.vx = this.facing * 68; // Forward sword lunge
        this.activeAttackBox = {
          x: this.facing > 0 ? this.centerX : this.centerX - 24,
          y: this.y + 4,
          width: 24,
          height: 20,
          damage: this.attackDamage
        };
      } else if (this.stateTimer < 0.4) {
        this.vx = 0;
      } else {
        this.state = 'PATROL';
        this.attackCooldown = 0.85;
        this.setAnim('WALK', true);
      }

      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 4. Arcing Femur Bone Throw State
    if (this.state === 'THROW') {
      this.vx = 0;
      this.stateTimer += dt;

      if (!this.hasSpawnedProjectileInState && this.stateTimer >= 0.18) {
        this.hasSpawnedProjectileInState = true;
        if (projectiles) {
          projectiles.spawnEnemyBone(
            this.centerX + this.facing * 6,
            this.y + 8,
            hx,
            hy,
            audio
          );
        }
      }

      if (this.stateTimer >= 0.38) {
        this.state = 'PATROL';
        this.attackCooldown = 1.25;
        this.setAnim('WALK', true);
      }

      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 5. Patrol & Tactical Spacing State
    if (this.attackCooldown > 0) {
      this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    }

    const walkSpeed = this.stats.speed || 46;

    if (hunter && absDx < this.aggroRange && Math.abs(dy) < 96) {
      this.facing = dx >= 0 ? 1 : -1;

      // Trigger broadsword slash if Hunter is within melee reach
      if (absDx <= 38 && Math.abs(dy) < 28 && this.attackCooldown <= 0) {
        this.state = 'SLASH';
        this.stateTimer = 0;
        this.setAnim('SLASH', true);
        if (audio) audio.playSfx('WHIP_SWING', this.centerX);
      }
      // Trigger femur bone throw at medium/balcony range
      else if (this.throwBones && absDx > 44 && absDx < 165 && this.attackCooldown <= 0) {
        this.state = 'THROW';
        this.stateTimer = 0;
        this.hasSpawnedProjectileInState = false;
        this.setAnim('THROW', true);
      } else {
        // Classic 16-bit Castlevania skeleton spacing jitter around preferred distance
        if (absDx > this.spacingPreference + 14) {
          this.vx = this.facing * walkSpeed;
        } else if (absDx < this.spacingPreference - 12 && this.x > this.patrolMinX + 8 && this.x < this.patrolMaxX - 8) {
          this.vx = -this.facing * (walkSpeed * 0.78);
        } else {
          this.vx = this.patrolDir * (walkSpeed * 0.65);
        }
      }
    } else {
      // Standard patrol between bounds
      this.vx = this.patrolDir * walkSpeed;
      this.facing = this.patrolDir;
    }

    // Enforce patrol bounds and ledge safety
    if (this.x <= this.patrolMinX) {
      this.x = this.patrolMinX;
      this.patrolDir = 1;
      this.vx = Math.abs(this.vx);
    } else if (this.x + this.width >= this.patrolMaxX) {
      this.x = this.patrolMaxX - this.width;
      this.patrolDir = -1;
      this.vx = -Math.abs(this.vx);
    }

    if (this.hitStunTimer > 0) {
      this.vx = this.knockbackVx;
    }

    if (physics && level) {
      physics.stepEntity(this, dt, level);
      if (this.collideLeft) this.patrolDir = 1;
      if (this.collideRight) this.patrolDir = -1;
    }

    this.setAnim(Math.abs(this.vx) > 4 ? 'WALK' : 'IDLE');
    this.updateAnim(dt);
  }
}

// ============================================================================
// 2. BLOOD GARGOYLE (Vesper Blood-Gargoyle)
// ============================================================================

export class GargoyleEnemy extends BaseEnemy {
  constructor(config = {}) {
    super('GARGOYLE', config);
    this.noGravity = true;
    this.gravityScale = 0;
    this.homeX = config.homeX !== undefined ? config.homeX : this.spawnX;
    this.homeY = config.homeY !== undefined ? config.homeY : this.spawnY;
    this.aggroRange = config.aggroRange || 180;
    this.knockbackResistance = 0.35;

    // States: 'PERCH' | 'HOVER' | 'DIVE_WINDUP' | 'SWOOP_DIVE' | 'ASCEND'
    this.state = 'PERCH';
    this.stateTimer = 0;
    this.hoverPhase = Math.random() * TWO_PI;
    this.diveCooldown = 1.1;
    this.diveStartX = this.x;
    this.diveStartY = this.y;
    this.diveTargetX = this.x;
    this.diveTargetY = this.y;
    this.diveDir = -1;
    this.flapSfxTimer = 0;

    this.setAnim('PERCH');
  }

  reset() {
    super.reset();
    this.x = this.homeX;
    this.y = this.homeY;
    this.state = 'PERCH';
    this.stateTimer = 0;
    this.diveCooldown = 1.0;
    this._syncCenters();
    this.setAnim('PERCH', true);
  }

  onDamaged(amount, pushDir, context = {}) {
    const { audio, particles } = context;
    if (this.state === 'PERCH') {
      this.state = 'HOVER';
      this.setAnim('FLY', true);
    }
    if (audio) audio.playSfx('WHIP_HIT', this.centerX);
    if (particles) {
      particles.spawnStoneRubble(this.centerX, this.centerY, 12, 12, 4);
      particles.spawnBloodBurst(this.centerX, this.centerY, pushDir, -1, 4);
    }
  }

  onDeath(pushDir, context = {}) {
    const { particles, audio, hunter, pickups } = context;
    this.dying = true;
    this.dead = true;
    this.active = false;

    if (hunter && typeof hunter.addScore === 'function') {
      hunter.addScore(this.scoreValue);
    }
    if (particles) {
      particles.spawnGargoyleShatter(this.centerX, this.centerY);
    }
    if (audio) {
      audio.playSfx('GARGOYLE_DIE', this.centerX);
    }
    if (pickups && typeof pickups.spawn === 'function' && Math.random() < 0.4) {
      pickups.spawn({
        type: 'LARGE_HEART',
        x: this.centerX,
        y: this.centerY,
        vy: -70
      });
    }
  }

  update(dt, hunter, level, physics, projectiles, particles, audio) {
    if (!this.active || this.dead) return;

    this.updateBaseTimers(dt);
    this.prevX = this.x;
    this.prevY = this.y;

    const hx = hunter ? hunter.centerX : this.centerX - 120;
    const hy = hunter ? hunter.centerY : this.centerY + 40;
    const dx = hx - this.centerX;
    const absDx = Math.abs(dx);

    // 1. Stone Statue Perch State
    if (this.state === 'PERCH') {
      this.vx = 0;
      this.vy = 0;
      if (hunter && absDx <= this.aggroRange) {
        this.state = 'HOVER';
        this.stateTimer = 0;
        this.facing = dx >= 0 ? 1 : -1;
        this.setAnim('FLY', true);
        if (particles) {
          particles.spawnStoneRubble(this.centerX, this.centerY, 16, 16, 5);
        }
        if (audio) {
          audio.playSfx('GARGOYLE_FLAP', this.centerX);
        }
      }
      this._syncCenters();
      this.updateAnim(dt);
      return;
    }

    // Wing flap ambient audio
    this.flapSfxTimer -= dt;
    if (this.flapSfxTimer <= 0 && this.state !== 'SWOOP_DIVE') {
      this.flapSfxTimer = 0.55;
      if (audio && absDx < 220) {
        audio.playSfx('GARGOYLE_FLAP', this.centerX);
      }
    }

    // 2. Figure-Eight Hover State
    if (this.state === 'HOVER') {
      this.hoverPhase += dt * 3.2;
      this.facing = dx >= 0 ? 1 : -1;

      // Track toward an offset hover point ~56px ahead of the Hunter at altitude `homeY`
      const desiredX = clamp(
        hx - this.facing * 52 + Math.cos(this.hoverPhase) * 28,
        this.homeX - 140,
        this.homeX + 140
      );
      const desiredY = clamp(
        this.homeY + Math.sin(this.hoverPhase * 2) * 14,
        28,
        118
      );

      this.vx = clamp((desiredX - this.centerX) * 2.8, -85, 85);
      this.vy = clamp((desiredY - this.centerY) * 3.2, -65, 65);

      this.x += (this.vx + this.knockbackVx * 0.4) * dt;
      this.y += this.vy * dt;

      this.diveCooldown -= dt;
      if (this.diveCooldown <= 0 && absDx < 145) {
        this.state = 'DIVE_WINDUP';
        this.stateTimer = 0.28;
        this.diveDir = dx >= 0 ? 1 : -1;
        this.facing = this.diveDir;
      }
    }
    // 3. Dive Windup (Rises slightly before swooping)
    else if (this.state === 'DIVE_WINDUP') {
      this.stateTimer -= dt;
      this.vx = -this.diveDir * 22;
      this.vy = -48;
      this.x += this.vx * dt;
      this.y = Math.max(24, this.y + this.vy * dt);

      if (this.stateTimer <= 0) {
        this.state = 'SWOOP_DIVE';
        this.stateTimer = 0;
        this.diveStartX = this.x;
        this.diveStartY = this.y;
        this.diveTargetX = clamp(hx + this.diveDir * 68, this.homeX - 165, this.homeX + 165);
        this.diveTargetY = clamp(hy - 8, 92, 152);
        this.setAnim('DIVE', true);
        if (audio) audio.playSfx('GARGOYLE_FLAP', this.centerX);
      }
    }
    // 4. High-Speed Parabolic Swoop Dive
    else if (this.state === 'SWOOP_DIVE') {
      const diveDuration = 0.72;
      this.stateTimer += dt;
      const t = clamp(this.stateTimer / diveDuration, 0, 1);

      // Horizontal sweep from start through Hunter to opposite side
      this.x = lerp(this.diveStartX, this.diveTargetX, t);
      // Parabolic swoop down to `diveTargetY` at t=0.5, then curving back upward
      const arc = Math.sin(t * PI);
      this.y = lerp(this.diveStartY, this.diveTargetY, arc);

      if (t >= 1.0) {
        this.state = 'ASCEND';
        this.stateTimer = 0.45;
        this.setAnim('FLY', true);
      }
    }
    // 5. Ascend Back to Hover Altitude
    else if (this.state === 'ASCEND') {
      this.stateTimer -= dt;
      this.facing = dx >= 0 ? 1 : -1;
      this.vy = -65;
      this.vx = this.facing * 35;
      this.x += this.vx * dt;
      this.y = Math.max(this.homeY, this.y + this.vy * dt);

      if (this.stateTimer <= 0 || this.y <= this.homeY + 4) {
        this.state = 'HOVER';
        this.diveCooldown = 1.35;
        this.setAnim('FLY', true);
      }
    }

    this._syncCenters();
    this.updateAnim(dt);
  }
}

// ============================================================================
// 3. SPECTRAL KNIGHT (Wraith Cavalier of Morvath)
// ============================================================================

export class SpectralKnightEnemy extends BaseEnemy {
  constructor(config = {}) {
    super('SPECTRAL_KNIGHT', config);
    this.knockbackResistance = 0.55;

    // States: 'PATROL' | 'SHIELD_GUARD' | 'LANCE_WINDUP' | 'LANCE_LUNGE' | 'PHASE_SHIFT'
    this.state = 'PATROL';
    this.stateTimer = 0;
    this.actionCooldown = 0.9;
    this.patrolDir = this.facing;
    this.alpha = 1.0;

    this.setAnim('WALK');
  }

  reset() {
    super.reset();
    this.state = 'PATROL';
    this.stateTimer = 0;
    this.actionCooldown = 0.85;
    this.alpha = 1.0;
    this.setAnim('WALK', true);
  }

  /**
   * Blocks frontal sub-weapon or off-center hits while in `SHIELD_GUARD`,
   * emitting a metallic parry clang and ricochet sparks.
   */
  isBlockingHit(hitX, hitY, sourceX) {
    if (this.state !== 'SHIELD_GUARD') return false;
    const hitFromFront = (sourceX - this.centerX) * this.facing > 0;
    return hitFromFront;
  }

  takeDamage(amount = 4, sourceX = this.centerX, context = {}) {
    if (!this.active || this.dead || this.dying || this.invulnTimer > 0) {
      return false;
    }

    // If guarding with his heraldic heater shield and struck from the front,
    // halves incoming morningstar damage and triggers a shield parry spark!
    const hitFromFront = (sourceX - this.centerX) * this.facing > 0;
    if (this.state === 'SHIELD_GUARD' && hitFromFront) {
      const reduced = Math.max(2, Math.floor(amount * 0.5));
      if (context.particles) {
        context.particles.spawnDeflectSpark(
          this.centerX + this.facing * 8,
          this.centerY - 2,
          this.facing,
          -0.4
        );
      }
      if (context.audio) {
        context.audio.playSfx('KNIGHT_SHIELD', this.centerX);
      }
      return super.takeDamage(reduced, sourceX, context);
    }

    return super.takeDamage(amount, sourceX, context);
  }

  onDamaged(amount, pushDir, context = {}) {
    const { audio, particles } = context;
    if (audio) audio.playSfx('WHIP_HIT_ARMOUR', this.centerX);
    if (particles) {
      particles.spawnSoulWisps(this.centerX, this.centerY, 3);
    }
  }

  onDeath(pushDir, context = {}) {
    const { particles, audio, hunter, pickups } = context;
    this.dying = true;
    this.dead = true;
    this.active = false;
    this.activeAttackBox = null;

    if (hunter && typeof hunter.addScore === 'function') {
      hunter.addScore(this.scoreValue);
    }
    if (particles) {
      particles.spawnSpectralDissipate(this.centerX, this.centerY, this.width, this.height);
    }
    if (audio) {
      audio.playSfx('WHIP_HIT_ARMOUR', this.centerX);
    }
    if (pickups && typeof pickups.spawn === 'function' && Math.random() < 0.45) {
      pickups.spawn({
        type: 'LARGE_HEART',
        x: this.centerX,
        y: this.centerY,
        vy: -75
      });
    }
  }

  update(dt, hunter, level, physics, projectiles, particles, audio) {
    if (!this.active || this.dead) return;

    this.updateBaseTimers(dt);
    this.activeAttackBox = null;
    this.alpha = 1.0;

    const hx = hunter ? hunter.centerX : this.centerX - 100;
    const hy = hunter ? hunter.centerY : this.centerY;
    const dx = hx - this.centerX;
    const dy = hy - this.centerY;
    const absDx = Math.abs(dx);

    // 1. Shield Guard State
    if (this.state === 'SHIELD_GUARD') {
      this.vx = 0;
      this.facing = dx >= 0 ? 1 : -1;
      this.stateTimer -= dt;

      if (this.stateTimer <= 0) {
        // Counter-attack immediately with an astral lance windup!
        this.state = 'LANCE_WINDUP';
        this.stateTimer = 0.28;
        this.setAnim('LANCE_WINDUP', true);
      }

      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 2. Astral Lance Windup State
    if (this.state === 'LANCE_WINDUP') {
      this.vx = -this.facing * 12;
      this.stateTimer -= dt;

      if (this.stateTimer <= 0) {
        this.state = 'LANCE_LUNGE';
        this.stateTimer = 0.34;
        this.setAnim('LANCE_LUNGE', true);
        if (audio) audio.playSfx('KNIGHT_LUNGE', this.centerX);
        if (particles) particles.spawnSoulWisps(this.centerX, this.centerY, 3);
      }

      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 3. High-Speed Astral Lance Lunge State
    if (this.state === 'LANCE_LUNGE') {
      this.stateTimer -= dt;
      this.vx = this.facing * 138;

      // Clamp lunge to patrol/platform boundaries so he doesn't charge off a cliff
      if (this.x <= this.patrolMinX && this.vx < 0) this.vx = 0;
      if (this.x + this.width >= this.patrolMaxX && this.vx > 0) this.vx = 0;

      this.activeAttackBox = {
        x: this.facing > 0 ? this.centerX : this.centerX - 30,
        y: this.y + 8,
        width: 30,
        height: 16,
        damage: this.attackDamage
      };

      if (this.stateTimer <= 0) {
        this.state = 'PATROL';
        this.actionCooldown = 1.05;
        this.vx = 0;
        this.setAnim('WALK', true);
      }

      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 4. Spectral Phase-Shift Glide
    if (this.state === 'PHASE_SHIFT') {
      this.stateTimer -= dt;
      this.alpha = 0.55 + Math.sin(this.stateTimer * 30) * 0.25;
      this.vx = this.facing * 76;

      if (this.stateTimer <= 0) {
        this.state = 'PATROL';
        this.actionCooldown = 0.85;
        this.alpha = 1.0;
        this.setAnim('WALK', true);
      }

      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 5. Patrol & Tactical Engagement State
    if (this.actionCooldown > 0) {
      this.actionCooldown = Math.max(0, this.actionCooldown - dt);
    }

    const walkSpeed = this.stats.speed || 50;

    if (hunter && absDx < this.aggroRange && Math.abs(dy) < 56) {
      this.facing = dx >= 0 ? 1 : -1;

      // If Hunter is winding up a whip attack or within medium range, raise shield or lunge
      if (
        this.actionCooldown <= 0 &&
        hunter.whipState &&
        hunter.whipState.active &&
        absDx < 96
      ) {
        this.state = 'SHIELD_GUARD';
        this.stateTimer = 0.42;
        this.setAnim('SHIELD_GUARD', true);
      } else if (this.actionCooldown <= 0 && absDx < 92) {
        this.state = 'LANCE_WINDUP';
        this.stateTimer = 0.28;
        this.setAnim('LANCE_WINDUP', true);
      } else {
        this.vx = this.facing * walkSpeed;
      }
    } else {
      this.vx = this.patrolDir * walkSpeed;
      this.facing = this.patrolDir;
    }

    if (this.x <= this.patrolMinX) {
      this.x = this.patrolMinX;
      this.patrolDir = 1;
      this.vx = Math.abs(this.vx);
    } else if (this.x + this.width >= this.patrolMaxX) {
      this.x = this.patrolMaxX - this.width;
      this.patrolDir = -1;
      this.vx = -Math.abs(this.vx);
    }

    if (this.hitStunTimer > 0) {
      this.vx = this.knockbackVx;
    }

    if (physics && level) {
      physics.stepEntity(this, dt, level);
    }

    this.setAnim(Math.abs(this.vx) > 4 ? 'WALK' : 'IDLE');
    this.updateAnim(dt);
  }

  render(ctx, camera, atlas, time = 0) {
    if (!this.active) return;
    ctx.save();
    if (this.alpha < 0.99) {
      ctx.globalAlpha = this.alpha;
    }
    super.render(ctx, camera, atlas, time);
    ctx.restore();
  }
}

// ============================================================================
// 4. TOWERING POSSESSED ARMOUR (Colossal Dread-Cuirass)
// ============================================================================

export class PossessedArmourEnemy extends BaseEnemy {
  constructor(config = {}) {
    super('POSSESSED_ARMOUR', config);
    this.knockbackResistance = 0.82; // Heavy gothic plate barely budges when whipped!

    // States: 'MARCH' | 'CLEAVE_WINDUP' | 'CLEAVE_SWING' | 'CLEAVE_RECOVER'
    this.state = 'MARCH';
    this.stateTimer = 0;
    this.cleaveCooldown = 1.0;
    this.patrolDir = this.facing;
    this.stepTimer = 0.35;

    this.setAnim('MARCH');
  }

  reset() {
    super.reset();
    this.state = 'MARCH';
    this.stateTimer = 0;
    this.cleaveCooldown = 0.9;
    this.setAnim('MARCH', true);
  }

  onDamaged(amount, pushDir, context = {}) {
    const { audio, particles } = context;
    if (audio) audio.playSfx('WHIP_HIT_ARMOUR', this.centerX);
    if (particles) {
      particles.spawnDeflectSpark(this.centerX, this.centerY - 6, pushDir, -0.3);
    }
  }

  onDeath(pushDir, context = {}) {
    const { particles, audio, hunter, pickups, camera } = context;
    this.dying = true;
    this.dead = true;
    this.active = false;
    this.activeAttackBox = null;

    if (hunter && typeof hunter.addScore === 'function') {
      hunter.addScore(this.scoreValue);
    }
    if (particles) {
      particles.spawnArmourExplosion(this.centerX, this.centerY);
    }
    if (audio) {
      audio.playSfx('ARMOUR_EXPLODE', this.centerX);
    }
    if (camera) {
      camera.addShake(3.8, 0.28);
    }
    if (pickups && typeof pickups.spawn === 'function') {
      pickups.spawn({
        type: 'LARGE_HEART',
        x: this.centerX,
        y: this.centerY,
        vy: -85
      });
    }
  }

  update(dt, hunter, level, physics, projectiles, particles, audio, camera) {
    if (!this.active || this.dead) return;

    this.updateBaseTimers(dt);
    this.activeAttackBox = null;

    const hx = hunter ? hunter.centerX : this.centerX - 100;
    const hy = hunter ? hunter.centerY : this.centerY;
    const dx = hx - this.centerX;
    const dy = hy - this.centerY;
    const absDx = Math.abs(dx);

    // 1. Giant Halberd Overhead Windup
    if (this.state === 'CLEAVE_WINDUP') {
      this.vx = 0;
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'CLEAVE_SWING';
        this.stateTimer = 0.24;
        this.setAnim('CLEAVE_SWING', true);
        if (audio) audio.playSfx('ARMOUR_CLEAVE', this.centerX);
      }
      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 2. Giant Halberd 180-Degree Crescent Cleave
    if (this.state === 'CLEAVE_SWING') {
      this.vx = this.facing * 24;
      this.stateTimer -= dt;

      this.activeAttackBox = {
        x: this.facing > 0 ? this.centerX - 4 : this.centerX - 38,
        y: this.y - 6,
        width: 42,
        height: this.height + 6,
        damage: this.attackDamage + 1
      };

      if (this.stateTimer <= 0) {
        this.state = 'CLEAVE_RECOVER';
        this.stateTimer = 0.42;
        if (particles) {
          particles.spawnDustPuff(
            this.centerX + this.facing * 26,
            this.y + this.height,
            5
          );
        }
        if (camera && absDx < 180) {
          camera.addShake(2.4, 0.16);
        }
      }

      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 3. Halberd Cleave Recovery
    if (this.state === 'CLEAVE_RECOVER') {
      this.vx = 0;
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'MARCH';
        this.cleaveCooldown = 1.15;
        this.setAnim('MARCH', true);
      }
      if (physics && level) physics.stepEntity(this, dt, level);
      this.updateAnim(dt);
      return;
    }

    // 4. Heavy Ground-Shaking March State
    if (this.cleaveCooldown > 0) {
      this.cleaveCooldown = Math.max(0, this.cleaveCooldown - dt);
    }

    const marchSpeed = this.stats.speed || 32;

    if (hunter && absDx < this.aggroRange && Math.abs(dy) < 68) {
      this.facing = dx >= 0 ? 1 : -1;

      if (absDx <= 58 && this.cleaveCooldown <= 0) {
        this.state = 'CLEAVE_WINDUP';
        this.stateTimer = 0.38;
        this.setAnim('CLEAVE_WINDUP', true);
      } else {
        this.vx = this.facing * marchSpeed;
      }
    } else {
      this.vx = this.patrolDir * marchSpeed;
      this.facing = this.patrolDir;
    }

    if (this.x <= this.patrolMinX) {
      this.x = this.patrolMinX;
      this.patrolDir = 1;
      this.vx = Math.abs(this.vx);
    } else if (this.x + this.width >= this.patrolMaxX) {
      this.x = this.patrolMaxX - this.width;
      this.patrolDir = -1;
      this.vx = -Math.abs(this.vx);
    }

    // Heavy iron footstep audio & subtle tremor
    if (Math.abs(this.vx) > 4 && this.grounded) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.stepTimer = 0.48;
        if (audio && absDx < 200) {
          audio.playSfx('ARMOUR_STEP', this.centerX);
        }
        if (camera && absDx < 140) {
          camera.addShake(0.8, 0.08);
        }
      }
    }

    if (physics && level) {
      physics.stepEntity(this, dt, level);
    }

    this.setAnim(Math.abs(this.vx) > 2 ? 'MARCH' : 'IDLE');
    this.updateAnim(dt);
  }
}

// ============================================================================
// 5. GIANT CORPSE SPIDER (Catacomb Weaver)
// ============================================================================

export class GiantSpiderEnemy extends BaseEnemy {
  constructor(config = {}) {
    super('GIANT_SPIDER', config);
    this.ceilingY = config.ceilingY !== undefined ? config.ceilingY : 32;
    this.floorY = config.floorY !== undefined ? config.floorY : 180;
    this.aggroRange = config.aggroRange || 140;
    this.knockbackResistance = 0.3;

    // States: 'CEILING_HANG' | 'AMBUSH_DROP' | 'SCUTTLE' | 'SPIT_VENOM' | 'CLIMB_THREAD'
    this.state = 'CEILING_HANG';
    this.noGravity = true;
    this.stateTimer = 0;
    this.spitCooldown = 1.2;
    this.bobPhase = Math.random() * TWO_PI;
    this.silkAttached = true;

    this.setAnim('HANG');
  }

  reset() {
    super.reset();
    this.x = this.spawnX;
    this.y = this.spawnY;
    this.state = 'CEILING_HANG';
    this.noGravity = true;
    this.silkAttached = true;
    this.stateTimer = 0;
    this.spitCooldown = 1.1;
    this._syncCenters();
    this.setAnim('HANG', true);
  }

  onDamaged(amount, pushDir, context = {}) {
    const { audio, particles } = context;
    if (this.state === 'CEILING_HANG') {
      // Knocked loose from ceiling hang into immediate ambush drop!
      this.state = 'AMBUSH_DROP';
      this.noGravity = false;
      this.vy = 60;
      this.setAnim('DROP', true);
    }
    if (audio) audio.playSfx('WHIP_HIT', this.centerX);
    if (particles) {
      particles.spawnWaterSplash(this.centerX, this.centerY, 0.6);
    }
  }

  onDeath(pushDir, context = {}) {
    const { particles, audio, hunter, pickups } = context;
    this.dying = true;
    this.dead = true;
    this.active = false;

    if (hunter && typeof hunter.addScore === 'function') {
      hunter.addScore(this.scoreValue);
    }
    if (particles) {
      particles.spawnSpiderDeath(this.centerX, this.centerY);
    }
    if (audio) {
      audio.playSfx('WHIP_HIT', this.centerX);
    }
    if (pickups && typeof pickups.spawn === 'function' && Math.random() < 0.4) {
      pickups.spawn({
        type: 'LARGE_HEART',
        x: this.centerX,
        y: this.centerY,
        vy: -65
      });
    }
  }

  update(dt, hunter, level, physics, projectiles, particles, audio) {
    if (!this.active || this.dead) return;

    this.updateBaseTimers(dt);

    const hx = hunter ? hunter.centerX : this.centerX - 100;
    const hy = hunter ? hunter.centerY : this.centerY + 60;
    const dx = hx - this.centerX;
    const absDx = Math.abs(dx);

    // 1. Ceiling Silk Hang State (Waiting to ambush the Hunter)
    if (this.state === 'CEILING_HANG') {
      this.noGravity = true;
      this.silkAttached = true;
      this.bobPhase += dt * 3.0;
      this.vx = 0;
      this.vy = 0;
      this.y = this.spawnY + Math.sin(this.bobPhase) * 4;
      this.facing = dx >= 0 ? 1 : -1;

      if (hunter && absDx <= this.aggroRange) {
        this.state = 'AMBUSH_DROP';
        this.noGravity = false;
        this.vy = 95;
        this.setAnim('DROP', true);
        if (audio) audio.playSfx('SPIDER_DROP', this.centerX);
      }

      this._syncCenters();
      this.updateAnim(dt);
      return;
    }

    // 2. Rapid Ceiling Ambush Drop along Silk Thread
    if (this.state === 'AMBUSH_DROP') {
      this.noGravity = false;
      this.silkAttached = true;
      this.vx = 0;

      if (physics && level) {
        physics.stepEntity(this, dt, level, { particles, audio });
      } else {
        this.vy += GRAVITY * dt;
        this.y += this.vy * dt;
      }

      if (this.grounded || this.y + this.height >= this.floorY) {
        this.grounded = true;
        this.silkAttached = false;
        this.state = 'SCUTTLE';
        this.stateTimer = 2.6;
        this.spitCooldown = 0.75;
        this.setAnim('SCUTTLE', true);
        if (particles) {
          particles.spawnWaterSplash(this.centerX, this.y + this.height, 0.9);
        }
      }

      this.updateAnim(dt);
      return;
    }

    // 3. Venomous Acid Spit State
    if (this.state === 'SPIT_VENOM') {
      this.vx = 0;
      this.stateTimer -= dt;

      if (!this.hasSpawnedProjectileInState && this.stateTimer <= 0.18) {
        this.hasSpawnedProjectileInState = true;
        if (projectiles) {
          projectiles.spawnEnemyVenom(
            this.centerX + this.facing * 10,
            this.centerY - 2,
            hx,
            hy,
            audio
          );
        }
      }

      if (this.stateTimer <= 0) {
        this.state = 'SCUTTLE';
        this.spitCooldown = 1.55;
        this.setAnim('SCUTTLE', true);
      }

      if (physics && level) physics.stepEntity(this, dt, level, { particles, audio });
      this.updateAnim(dt);
      return;
    }

    // 4. 8-Legged Scuttle & Hop State on the Crypt Floor/Water
    this.silkAttached = false;
    this.noGravity = false;
    this.facing = dx >= 0 ? 1 : -1;

    if (this.spitCooldown > 0) {
      this.spitCooldown = Math.max(0, this.spitCooldown - dt);
    }

    const scuttleSpeed = this.stats.speed || 64;

    if (absDx > 52 && absDx < 175 && this.spitCooldown <= 0) {
      this.state = 'SPIT_VENOM';
      this.stateTimer = 0.34;
      this.hasSpawnedProjectileInState = false;
      this.setAnim('SPIT', true);
    } else {
      // Scuttle toward Hunter, keeping within crypt basin bounds
      if (absDx > 22) {
        this.vx = this.facing * scuttleSpeed;
      } else {
        this.vx = -this.facing * (scuttleSpeed * 0.5);
      }

      // Occasional predatory hop
      if (this.grounded && Math.abs(dx) < 90 && Math.random() < dt * 1.4) {
        this.vy = -145;
        this.grounded = false;
      }
    }

    if (this.hitStunTimer > 0) {
      this.vx = this.knockbackVx;
    }

    if (physics && level) {
      physics.stepEntity(this, dt, level, { particles, audio });
    }

    this.setAnim('SCUTTLE');
    this.updateAnim(dt);
  }

  render(ctx, camera, atlas, time = 0) {
    if (!this.active) return;

    // Draw taut gossamer silk thread from crypt vault ceiling when hanging or dropping
    if (this.silkAttached && camera.isVisible(this.centerX - 8, this.ceilingY, 16, this.y - this.ceilingY + 16)) {
      const sx = Math.round(this.centerX - camera.x);
      const topSy = Math.round(this.ceilingY - camera.y);
      const botSy = Math.round(this.y + 4 - camera.y);

      ctx.save();
      ctx.fillStyle = PALETTES.UNDEAD.spiderSilk;
      ctx.fillRect(sx, topSy, 1, Math.max(1, botSy - topSy));
      ctx.restore();
    }

    super.render(ctx, camera, atlas, time);
  }
}

// ============================================================================
// ENEMY MANAGER (Spawning, Lifecycle, Queries & Batch Rendering)
// ============================================================================

export class EnemyManager {
  constructor() {
    this.enemies = [];
    this.time = 0;
  }

  clear() {
    this.enemies.length = 0;
  }

  /**
   * Instantiates all enemies defined in `level.enemySpawns`.
   */
  spawnFromLevel(level) {
    this.clear();
    if (!level || !Array.isArray(level.enemySpawns)) return;

    for (let i = 0; i < level.enemySpawns.length; i++) {
      this.spawnEnemy(level.enemySpawns[i]);
    }
  }

  /**
   * Factory method that constructs and registers an enemy instance from a config object.
   */
  spawnEnemy(config = {}) {
    const type = String(config.type || 'SKELETON').toUpperCase();
    let enemy = null;

    switch (type) {
      case 'SKELETON':
        enemy = new SkeletonEnemy(config);
        break;
      case 'GARGOYLE':
        enemy = new GargoyleEnemy(config);
        break;
      case 'SPECTRAL_KNIGHT':
        enemy = new SpectralKnightEnemy(config);
        break;
      case 'POSSESSED_ARMOUR':
        enemy = new PossessedArmourEnemy(config);
        break;
      case 'GIANT_SPIDER':
        enemy = new GiantSpiderEnemy(config);
        break;
      default:
        enemy = new SkeletonEnemy(config);
        break;
    }

    this.enemies.push(enemy);
    return enemy;
  }

  /**
   * Resets all enemies to their initial spawn positions and full health
   * (or rebuilds from `level` if the list is empty).
   */
  reset(level = null) {
    this.time = 0;
    if (this.enemies.length === 0 && level) {
      this.spawnFromLevel(level);
      return;
    }
    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].reset();
    }
  }

  /**
   * Resets only the enemies belonging to a specific zone ID (used by Director Mode
   * when cutting cleanly to a showcase act so every choreographed enemy is ready).
   */
  resetZoneEnemies(zoneId) {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!zoneId || e.zoneId === zoneId) {
        e.reset();
      }
    }
  }

  /**
   * Returns all currently active enemies.
   */
  getActiveEnemies() {
    return this.enemies.filter((e) => e.active && !e.dead);
  }

  /**
   * Finds the closest active enemy to `(x, y)` within `maxRange`.
   */
  findNearestEnemy(x, y, maxRange = 220) {
    let best = null;
    let bestDist = maxRange;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.dead) continue;
      // Ignore collapsed bone piles unless very close
      if (e.state === 'COLLAPSED' && Math.abs(e.centerX - x) > 28) continue;

      const d = Math.hypot(e.centerX - x, e.centerY - y);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  /**
   * Updates all active enemies within or near the camera viewport.
   */
  update(
    dt = 1 / 60,
    hunter = null,
    level = null,
    physics = null,
    projectiles = null,
    particles = null,
    audio = null,
    camera = null
  ) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.time += clampedDt;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.dead) continue;

      // Only simulate enemies within a generous 280px margin of the active camera viewport
      if (camera && !camera.isVisible(e.x, e.y, e.width, e.height, 280)) {
        continue;
      }

      e.update(clampedDt, hunter, level, physics, projectiles, particles, audio, camera);
    }
  }

  /**
   * Renders all active enemies visible in the camera viewport.
   */
  render(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera) return;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.dead) continue;
      e.render(ctx, camera, atlas, time);
    }
  }
}