/**
 * Towering Stage Boss Encounter:
 * ARCH-PRELATE MALAKOR — THE SANGUINE SERAPH OF MORVATH.
 *
 * Designed as a multi-phase 16-bit supernatural centerpiece (occupying a large
 * portion of the 224p viewport with articulated pixel-art wings, robes, scythe,
 * and exposed ribcage heart core):
 *
 *   - CINEMATIC ENTRANCE ('INTRO'):
 *       Malakor hovers in dark liturgical prayer before the great Cathedral Rose Window.
 *       Lightning flashes, the stained-glass rose window shatters into jewel-toned shards,
 *       the cathedral trembles, and his gothic nameplate unfurls across the screen.
 *   - PHASE 1: THE ARMOURED ARCH-PRELATE (HP 100% -> 50%):
 *       1. 'P1_SCYTHE_SWEEP': Glides low across the altar carpet and cleaves his Great
 *          Sanguine Scythe in a wide crimson crescent.
 *       2. 'P1_BLOOD_PILLARS': Raises his crosier-scythe to summon telegraph runes along
 *          the obsidian floor that erupt into towering pillars of coagulated blood-fire.
 *       3. 'P1_ECLIPSE_ORBS': Fires a fanned triad of homing/arcing Blood-Eclipse Orbs.
 *       4. 'P1_TELEPORT': Dissolves into a column of crimson eclipse mist and reappears
 *          on the opposite side of the Sanctum.
 *   - TRANSFORMATION ('TRANSFORM'):
 *       At 50% HP, Malakor ascends to the center of the shattered Rose Window. Thunder
 *       and sanguine lightning tear open his vestments as six giant crimson-feathered
 *       seraph wings unfurl and his ribcage splits to expose the pulsing Sanguine Heart Core.
 *   - PHASE 2: THE SANGUINE SERAPH (HP 50% -> 0%):
 *       1. 'P2_METEOR_SWARM': Beats his six seraph wings, raining diagonal Astral Blood
 *          Meteors across the cathedral floor.
 *       2. 'P2_SERAPH_DIVE': Swoops across the sanctum in a high-speed talon & wing dive.
 *       3. 'P2_SPIRAL_NOVA': Opens his ribcage core to unleash a rotating ring of
 *          Sanguine Eclipse Orbs (deflectable by the Hunter's morningstar & free-whirl).
 *   - DEATH SEQUENCE ('DYING' -> 'DEAD'):
 *       Time briefly slows on the final blow; Malakor convulsions in multi-column 16-bit
 *       pixel fire, feathers and bone fragments scatter across the moonlight, and the
 *       radiant Stage-Clear Soul Orb descends to the altar.
 */

import { BOSS_STATS, SCREEN_HEIGHT } from '../data/constants.js';
import { PALETTES, hexToRgba, lerpColor } from '../data/palettes.js';
import { BOSS_ANIMS } from '../render/sprites_boss.js';
import {
  PI,
  TWO_PI,
  clamp,
  lerp,
  smoothstep,
  aabbOverlap,
  segmentIntersectsAABB
} from '../utils/math.js';

export const BOSS_STATES = {
  DORMANT: 'DORMANT',
  INTRO_PRAY: 'INTRO_PRAY',
  INTRO_SHATTER: 'INTRO_SHATTER',
  INTRO_ROAR: 'INTRO_ROAR',
  P1_HOVER: 'P1_HOVER',
  P1_TELEPORT_OUT: 'P1_TELEPORT_OUT',
  P1_TELEPORT_IN: 'P1_TELEPORT_IN',
  P1_SCYTHE_WINDUP: 'P1_SCYTHE_WINDUP',
  P1_SCYTHE_SWEEP: 'P1_SCYTHE_SWEEP',
  P1_PILLAR_CAST: 'P1_PILLAR_CAST',
  P1_ORB_CAST: 'P1_ORB_CAST',
  TRANSFORM_ASCEND: 'TRANSFORM_ASCEND',
  TRANSFORM_BURST: 'TRANSFORM_BURST',
  P2_HOVER: 'P2_HOVER',
  P2_METEOR_CHANT: 'P2_METEOR_CHANT',
  P2_SERAPH_DIVE: 'P2_SERAPH_DIVE',
  P2_SPIRAL_NOVA: 'P2_SPIRAL_NOVA',
  DYING: 'DYING',
  DEAD: 'DEAD'
};

export const BOSS_HAZARD_TYPES = {
  ECLIPSE_ORB: 'ECLIPSE_ORB',
  BLOOD_PILLAR: 'BLOOD_PILLAR',
  SERAPH_METEOR: 'SERAPH_METEOR',
  SCYTHE_WAVE: 'SCYTHE_WAVE'
};

export class BossMalakor {
  constructor(config = {}) {
    const stats = BOSS_STATS || {};

    this.id = 'BOSS_MALAKOR';
    this.name = stats.name || 'ARCH-PRELATE MALAKOR';
    this.subtitle = stats.subtitle || 'The Sanguine Seraph of Morvath';

    // Arena Anchor Coordinates (synchronized with Zone 4: SERAPH_SANCTUM)
    this.arenaCenterX = config.centerX || 3520;
    this.arenaCenterY = config.centerY || 112;
    this.arenaMinX = config.lockMinX || 3280;
    this.arenaMaxX = config.lockMaxX || 3760;
    this.floorY = config.floorY || 176;
    this.roseWindowX = config.roseWindowX || 3520;
    this.roseWindowY = config.roseWindowY || 78;

    this.spawnX = config.x || 3588;
    this.spawnY = config.y || 118;

    // Dimensions (grows larger in Phase 2 when six seraph wings unfurl)
    this.p1Width = stats.phase1Width || 34;
    this.p1Height = stats.phase1Height || 64;
    this.p2Width = stats.phase2Width || 54;
    this.p2Height = stats.phase2Height || 78;

    this.width = this.p1Width;
    this.height = this.p1Height;
    this.x = this.spawnX - this.width * 0.5;
    this.y = this.spawnY - this.height * 0.5;
    this.centerX = this.spawnX;
    this.centerY = this.spawnY;

    this.vx = 0;
    this.vy = 0;
    this.facing = -1; // -1 = facing left toward entering Hunter, +1 = right

    // Vitality & Phases
    this.maxHp = stats.maxHp || 64;
    this.hp = this.maxHp;
    this.phase2Threshold = Math.round(this.maxHp * 0.5); // 32 HP
    this.phase = 1; // 1 = Prelate, 2 = Sanguine Seraph
    this.contactDamage = stats.contactDamage || 4;
    this.scytheDamage = stats.scytheDamage || 5;
    this.pillarDamage = stats.pillarDamage || 5;
    this.meteorDamage = stats.meteorDamage || 4;
    this.scoreValue = stats.score || 10000;

    // Lifecycle & State Machine
    this.active = false; // Becomes true when encounter starts
    this.encounterStarted = false;
    this.introCompleted = false;
    this.dead = false;
    this.dying = false;
    this.orbSpawned = false;

    this.state = BOSS_STATES.DORMANT;
    this.stateTimer = 0;
    this.stateDuration = 0;
    this.attackCycleIndex = 0;
    this.time = 0;

    // Visual & Combat Feedback
    this.invulnTimer = 0;
    this.hitFlashTimer = 0;
    this.alpha = 1.0;
    this.scale = 1.0;
    this.wingFlapPhase = 0;
    this.corePulsePhase = 0;
    this.bannerAlpha = 0;
    this.bannerTimer = 0;

    // Active melee hitbox (Great Sanguine Scythe / Seraph Dive Talons)
    this.activeMeleeBox = null;

    // Active boss hazards & projectiles (Blood Pillars, Eclipse Orbs, Seraph Meteors)
    this.hazards = [];

    // Afterimage trail for high-speed scythe glides & seraph dives
    this.afterimages = [];

    // Animation state
    this.animName = 'INTRO_PRAY';
    this.animTimer = 0;
    this.animFrameIndex = 0;
    this.currentFrameKey = 'p1_pray_0';
  }

  /**
   * Resets Arch-Prelate Malakor to his dormant pre-encounter state.
   */
  reset(level = null) {
    if (level && level.bossArena) {
      const ba = level.bossArena;
      this.arenaCenterX = ba.centerX || 3520;
      this.arenaCenterY = ba.centerY || 112;
      this.arenaMinX = (ba.lockMinX || 3264) + 24;
      this.arenaMaxX = (ba.lockMaxX || 3776) - 24;
      this.roseWindowX = ba.roseWindowX || 3520;
      this.roseWindowY = ba.roseWindowY || 78;
      this.spawnX = ba.bossSpawnX || 3588;
      this.spawnY = ba.bossSpawnY || 118;
    }

    this.phase = 1;
    this.width = this.p1Width;
    this.height = this.p1Height;
    this.centerX = this.spawnX;
    this.centerY = this.spawnY;
    this.x = this.centerX - this.width * 0.5;
    this.y = this.centerY - this.height * 0.5;
    this.vx = 0;
    this.vy = 0;
    this.facing = -1;

    this.hp = this.maxHp;
    this.active = false;
    this.encounterStarted = false;
    this.introCompleted = false;
    this.dead = false;
    this.dying = false;
    this.orbSpawned = false;

    this.state = BOSS_STATES.DORMANT;
    this.stateTimer = 0;
    this.attackCycleIndex = 0;
    this.time = 0;

    this.invulnTimer = 0;
    this.hitFlashTimer = 0;
    this.alpha = 1.0;
    this.scale = 1.0;
    this.bannerAlpha = 0;
    this.bannerTimer = 0;

    this.activeMeleeBox = null;
    this.hazards.length = 0;
    this.afterimages.length = 0;
    this._setAnim('INTRO_PRAY', true);
  }

  _syncBoxFromCenter() {
    this.x = this.centerX - this.width * 0.5;
    this.y = this.centerY - this.height * 0.5;
  }

  // ==========================================================================
  // 1. ENCOUNTER START, PHASE TRANSFORMATION & DIRECTOR TRIGGERS
  // ==========================================================================

  /**
   * Begins the Boss Encounter with the Stained-Glass Rose Window cinematic entrance.
   */
  startEncounter(level = null, audio = null, camera = null, particles = null) {
    if (this.encounterStarted) return;

    this.encounterStarted = true;
    this.active = true;
    this.dead = false;
    this.dying = false;
    this.phase = 1;
    this.hp = this.maxHp;

    // Position Malakor in front of the Rose Window for his liturgical awakening
    this.centerX = this.roseWindowX + 36;
    this.centerY = this.roseWindowY + 26;
    this.facing = -1;
    this._syncBoxFromCenter();

    this.state = BOSS_STATES.INTRO_PRAY;
    this.stateTimer = 0;
    this.stateDuration = 0.85;
    this.bannerTimer = 4.2;
    this.bannerAlpha = 1.0;
    this._setAnim('INTRO_PRAY', true);

    if (level && level.bossArena) {
      level.bossArena.locked = true;
    }
    if (camera) {
      camera.setZoneBounds(
        level && level.bossArena ? level.bossArena.lockMinX : 3264,
        0,
        level && level.bossArena ? level.bossArena.lockMaxX : 3776,
        SCREEN_HEIGHT,
        false
      );
    }
    if (audio && typeof audio.playMusic === 'function') {
      audio.playMusic('SANGUINE_SERAPH');
    }
    if (particles) {
      particles.spawnSoulWisps(this.centerX, this.centerY, 8);
    }
  }

  /**
   * Triggers the Phase 2 transformation into the Six-Winged Sanguine Seraph.
   */
  startPhase2Transformation(particles = null, audio = null, camera = null, atmosphere = null) {
    if (this.phase === 2 && this.state !== BOSS_STATES.P1_HOVER) return;

    this.phase = 2;
    this.width = this.p2Width;
    this.height = this.p2Height;
    this.activeMeleeBox = null;
    this.hazards.length = 0; // Clear old phase 1 hazards cleanly
    this.alpha = 1.0;

    this.state = BOSS_STATES.TRANSFORM_ASCEND;
    this.stateTimer = 0;
    this.stateDuration = 0.65;
    this.attackCycleIndex = 0;
    this._setAnim('TRANSFORM', true);

    if (audio) {
      audio.playSfx('BOSS_TRANSFORM', this.centerX);
    }
    if (camera) {
      camera.addShake(4.5, 0.45);
    }
    if (atmosphere && typeof atmosphere.triggerLightning === 'function') {
      atmosphere.triggerLightning(this.centerX, 1.0, audio, camera, true);
    }
    if (particles) {
      particles.spawnPixelFireBurst(this.centerX, this.centerY, false, 10);
      particles.spawnSoulWisps(this.centerX, this.centerY, 10);
    }
  }

  /**
   * Initiates the multi-column pixel-fire boss death sequence.
   */
  startDeathSequence(particles = null, audio = null, camera = null, atmosphere = null) {
    if (this.dying || this.dead) return;

    this.hp = 0;
    this.dying = true;
    this.activeMeleeBox = null;
    this.hazards.length = 0;
    this.afterimages.length = 0;
    this.alpha = 1.0;

    this.state = BOSS_STATES.DYING;
    this.stateTimer = 0;
    this.stateDuration = 2.5;
    this._setAnim('DEATH', true);

    if (audio) {
      audio.playSfx('BOSS_DEATH', this.centerX);
    }
    if (camera) {
      camera.addShake(7.5, 0.85);
    }
    if (atmosphere && typeof atmosphere.triggerLightning === 'function') {
      atmosphere.triggerLightning(this.centerX, 1.0, audio, camera, false);
    }
    if (particles) {
      particles.spawnBossPixelFireExplosion(
        this.centerX,
        this.centerY,
        this.width + 24,
        this.height + 16,
        1.0
      );
    }
  }

  // ==========================================================================
  // 2. HURTBOXES, WEAK-POINT HEART CORE & DAMAGE HANDLING
  // ==========================================================================

  /**
   * Returns true when Malakor can be struck by player weapons.
   */
  isVulnerable() {
    if (!this.active || this.dead || this.dying) return false;
    if (
      this.state === BOSS_STATES.DORMANT ||
      this.state === BOSS_STATES.INTRO_PRAY ||
      this.state === BOSS_STATES.INTRO_SHATTER ||
      this.state === BOSS_STATES.P1_TELEPORT_OUT ||
      this.state === BOSS_STATES.TRANSFORM_ASCEND ||
      this.state === BOSS_STATES.TRANSFORM_BURST
    ) {
      return false;
    }
    return this.alpha > 0.35;
  }

  /**
   * Main body hurtbox.
   */
  getHurtbox() {
    if (!this.isVulnerable()) return null;
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height
    };
  }

  /**
   * Exposed Sanguine Heart Core weak-point box (head/chest in Phase 1, pulsing ribcage core in Phase 2).
   * Striking this box deals 1.5x critical damage!
   */
  getWeakPointBox() {
    if (!this.isVulnerable()) return null;
    if (this.phase === 2) {
      return {
        x: this.centerX - 11,
        y: this.centerY - 12,
        width: 22,
        height: 22
      };
    }
    return {
      x: this.centerX - 9,
      y: this.y + 8,
      width: 18,
      height: 20
    };
  }

  /**
   * Returns Malakor's body contact hitbox.
   */
  getContactHitbox() {
    if (!this.isVulnerable()) return null;
    return {
      x: this.x + 4,
      y: this.y + 6,
      width: this.width - 8,
      height: this.height - 10,
      damage: this.contactDamage
    };
  }

  /**
   * Returns Malakor's active scythe or dive melee hitbox (if currently sweeping/diving).
   */
  getAttackHitbox() {
    if (!this.active || this.dead || this.dying) return null;
    return this.activeMeleeBox;
  }

  /**
   * Applies damage to Arch-Prelate Malakor, handling Phase 1 -> Phase 2 transition
   * and the final killing blow.
   */
  takeDamage(amount = 4, sourceX = this.centerX, context = {}) {
    if (!this.isVulnerable() || this.invulnTimer > 0) return false;

    const {
      particles,
      audio,
      camera,
      atmosphere,
      hunter,
      isCritical = false
    } = context;

    const finalDamage = isCritical ? Math.ceil(amount * 1.35) : amount;
    const prevHp = this.hp;
    this.hp = Math.max(0, this.hp - finalDamage);

    this.hitFlashTimer = 0.14;
    this.invulnTimer = 0.11;

    const pushDir = this.centerX >= sourceX ? 1 : -1;
    if (particles) {
      particles.spawnBloodBurst(
        this.centerX,
        this.centerY - 6,
        pushDir,
        -0.6,
        isCritical ? 9 : 5
      );
      if (isCritical) {
        particles.spawnWhipSpark(this.centerX, this.centerY - 6, pushDir, -0.5, true);
      }
    }
    if (audio) {
      audio.playSfx(this.phase === 1 ? 'WHIP_HIT_ARMOUR' : 'WHIP_HIT', this.centerX);
    }

    // Check Phase 1 -> Phase 2 transition at 50% HP
    if (this.phase === 1 && prevHp > this.phase2Threshold && this.hp <= this.phase2Threshold) {
      this.hp = this.phase2Threshold;
      this.startPhase2Transformation(particles, audio, camera, atmosphere);
      return true;
    }

    // Check Final Blow (0 HP)
    if (this.hp <= 0) {
      if (hunter && typeof hunter.addScore === 'function') {
        hunter.addScore(this.scoreValue);
      }
      this.startDeathSequence(particles, audio, camera, atmosphere);
      return true;
    }

    return true;
  }

  // ==========================================================================
  // 3. BOSS PROJECTILES & SUPERNATURAL HAZARDS
  // ==========================================================================

  /**
   * Spawns a homing or directional Blood-Eclipse Orb.
   */
  spawnEclipseOrb(x, y, vx, vy, deflectable = true) {
    this.hazards.push({
      id: `b_orb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: BOSS_HAZARD_TYPES.ECLIPSE_ORB,
      active: true,
      x: x - 7,
      y: y - 7,
      centerX: x,
      centerY: y,
      width: 14,
      height: 14,
      vx,
      vy,
      age: 0,
      life: 3.0,
      damage: 4,
      deflectable,
      deflected: false,
      isPlayer: false
    });
  }

  /**
   * Spawns a telegraphed floor rune at `(centerX, floorY)` that erupts into a
   * towering Sanguine Blood Pillar after `warnDuration` seconds.
   */
  spawnBloodPillar(centerX, warnDuration = 0.52) {
    const w = 22;
    const maxH = 124;
    this.hazards.push({
      id: `b_pillar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: BOSS_HAZARD_TYPES.BLOOD_PILLAR,
      active: true,
      centerX,
      floorY: this.floorY,
      x: centerX - w * 0.5,
      y: this.floorY - 4,
      width: w,
      height: 4,
      maxHeight: maxH,
      warnDuration,
      eruptDuration: 0.56,
      age: 0,
      life: warnDuration + 0.56,
      erupting: false,
      eruptSoundPlayed: false,
      damage: this.pillarDamage,
      deflectable: false
    });
  }

  /**
   * Spawns a diagonal Astral Seraph Meteor from the vaulted ceiling in Phase 2.
   */
  spawnSeraphMeteor(startX, startY, vx, vy) {
    this.hazards.push({
      id: `b_meteor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: BOSS_HAZARD_TYPES.SERAPH_METEOR,
      active: true,
      x: startX - 8,
      y: startY - 8,
      centerX: startX,
      centerY: startY,
      width: 16,
      height: 16,
      vx,
      vy,
      age: 0,
      life: 2.2,
      damage: this.meteorDamage,
      deflectable: true,
      deflected: false,
      isPlayer: false
    });
  }

  /**
   * Updates all active boss hazards (orbs, erupting blood pillars, and meteors).
   */
  _updateHazards(dt, level, particles, audio, camera) {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      if (!h.active) {
        this.hazards.splice(i, 1);
        continue;
      }

      h.age += dt;
      if (h.age >= h.life) {
        h.active = false;
        this.hazards.splice(i, 1);
        continue;
      }

      if (h.type === BOSS_HAZARD_TYPES.BLOOD_PILLAR) {
        if (h.age < h.warnDuration) {
          h.erupting = false;
          h.height = 4;
          h.y = h.floorY - 4;
        } else {
          h.erupting = true;
          const eruptT = (h.age - h.warnDuration) / h.eruptDuration;
          const envelope = eruptT < 0.2 ? eruptT / 0.2 : eruptT > 0.75 ? (1 - eruptT) / 0.25 : 1.0;
          h.height = Math.max(8, Math.round(h.maxHeight * clamp(envelope, 0, 1)));
          h.y = h.floorY - h.height;
          h.centerY = h.y + h.height * 0.5;

          if (!h.eruptSoundPlayed) {
            h.eruptSoundPlayed = true;
            if (audio) audio.playSfx('BLOOD_PILLAR', h.centerX);
            if (camera) camera.addShake(2.2, 0.16);
            if (particles) {
              particles.spawnPixelFireBurst(h.centerX, h.floorY - 12, false, 5);
            }
          }
        }
      } else {
        // Moving orbs & meteors
        h.x += h.vx * dt;
        h.y += h.vy * dt;
        h.centerX = h.x + h.width * 0.5;
        h.centerY = h.y + h.height * 0.5;

        // Impact on sanctum floor for Seraph Meteors
        if (h.type === BOSS_HAZARD_TYPES.SERAPH_METEOR && h.centerY >= this.floorY - 4) {
          h.active = false;
          if (particles) {
            particles.spawnPixelFireBurst(h.centerX, this.floorY - 6, false, 4);
            particles.spawnStoneRubble(h.centerX, this.floorY - 4, 12, 8, 4);
          }
          if (audio) audio.playSfx('HOLY_FLAME', h.centerX);
          this.hazards.splice(i, 1);
          continue;
        }
      }
    }
  }

  // ==========================================================================
  // 4. MAIN PER-FRAME BOSS AI & CINEMATIC UPDATE
  // ==========================================================================

  /**
   * Advances Arch-Prelate Malakor's state machine, animations, hazards, and death sequence.
   */
  update(
    dt = 1 / 60,
    hunter = null,
    level = null,
    particles = null,
    audio = null,
    camera = null,
    pickups = null,
    atmosphere = null
  ) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.time += clampedDt;
    this.wingFlapPhase += clampedDt * (this.phase === 2 ? 7.5 : 4.2);
    this.corePulsePhase += clampedDt * 6.0;

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - clampedDt);
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - clampedDt);
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - clampedDt);
      this.bannerAlpha = this.bannerTimer < 0.6 ? this.bannerTimer / 0.6 : 1.0;
    } else {
      this.bannerAlpha = 0;
    }

    // Decay afterimages
    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      this.afterimages[i].alpha -= clampedDt * 3.2;
      if (this.afterimages[i].alpha <= 0) {
        this.afterimages.splice(i, 1);
      }
    }

    // 1. Check Automatic Encounter Trigger when Hunter steps into the Sanctum
    if (!this.encounterStarted) {
      const triggerX =
        level && level.bossArena && level.bossArena.triggerX
          ? level.bossArena.triggerX
          : 3310;
      if (hunter && hunter.active !== false && hunter.centerX >= triggerX) {
        this.startEncounter(level, audio, camera, particles);
      } else {
        return;
      }
    }

    if (!this.active) return;

    this.activeMeleeBox = null;
    this._updateHazards(clampedDt, level, particles, audio, camera);

    const hx = hunter ? hunter.centerX : this.arenaCenterX - 80;
    const hy = hunter ? hunter.centerY : this.floorY - 17;

    // 2. Execute Active Boss State
    this.stateTimer += clampedDt;

    switch (this.state) {
      // ----------------------------------------------------------------------
      // CINEMATIC ENTRANCE STATES
      // ----------------------------------------------------------------------
      case BOSS_STATES.INTRO_PRAY: {
        this.centerY = this.roseWindowY + 26 + Math.sin(this.time * 4) * 3;
        this._syncBoxFromCenter();

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.INTRO_SHATTER;
          this.stateTimer = 0;
          this.stateDuration = 0.75;

          // Shatter the Cathedral Stained-Glass Rose Window!
          if (level && typeof level.shatterRoseWindow === 'function') {
            level.shatterRoseWindow(particles, audio, camera);
          }
          if (atmosphere && typeof atmosphere.triggerLightning === 'function') {
            atmosphere.triggerLightning(this.roseWindowX, 1.0, audio, camera, false);
          }
        }
        break;
      }

      case BOSS_STATES.INTRO_SHATTER: {
        // Descend from the shattered window frame toward the high altar
        const t = clamp(this.stateTimer / this.stateDuration, 0, 1);
        this.centerY = lerp(this.roseWindowY + 26, 118, smoothstep(0, 1, t));
        this._syncBoxFromCenter();

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.INTRO_ROAR;
          this.stateTimer = 0;
          this.stateDuration = 0.65;
          this._setAnim('PHASE1_CAST', true);
          if (audio) audio.playSfx('BOSS_ROAR', this.centerX);
          if (camera) camera.addShake(3.8, 0.35);
        }
        break;
      }

      case BOSS_STATES.INTRO_ROAR: {
        if (this.stateTimer >= this.stateDuration) {
          this.introCompleted = true;
          this.state = BOSS_STATES.P1_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.75;
          this._setAnim('PHASE1_IDLE', true);
        }
        break;
      }

      // ----------------------------------------------------------------------
      // PHASE 1: ARMOURED ARCH-PRELATE STATES
      // ----------------------------------------------------------------------
      case BOSS_STATES.P1_HOVER: {
        this.facing = hx >= this.centerX ? 1 : -1;
        const targetY = 116 + Math.sin(this.time * 3.2) * 8;
        this.centerY = lerp(this.centerY, targetY, clampedDt * 5);
        this.centerX = clamp(
          this.centerX + Math.cos(this.time * 1.8) * 18 * clampedDt,
          this.arenaMinX + 36,
          this.arenaMaxX - 36
        );
        this._syncBoxFromCenter();

        if (this.stateTimer >= this.stateDuration) {
          this._selectNextPhase1Attack(hx, hy, audio, particles);
        }
        break;
      }

      case BOSS_STATES.P1_SCYTHE_WINDUP: {
        this.facing = hx >= this.centerX ? 1 : -1;
        // Back up slightly & dip down to scythe sweep altitude
        this.centerX = clamp(
          this.centerX - this.facing * 32 * clampedDt,
          this.arenaMinX + 32,
          this.arenaMaxX - 32
        );
        this.centerY = lerp(this.centerY, this.floorY - 34, clampedDt * 7);
        this._syncBoxFromCenter();

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P1_SCYTHE_SWEEP;
          this.stateTimer = 0;
          this.stateDuration = 0.62;
          this.sweepDir = this.facing;
          this._setAnim('PHASE1_SCYTHE_SWEEP', true);
          if (audio) audio.playSfx('ARMOUR_CLEAVE', this.centerX);
        }
        break;
      }

      case BOSS_STATES.P1_SCYTHE_SWEEP: {
        // High-speed crimson scythe glide across the Sanctum
        const speed = 250;
        this.centerX = clamp(
          this.centerX + this.sweepDir * speed * clampedDt,
          this.arenaMinX + 36,
          this.arenaMaxX - 36
        );
        this.centerY = lerp(this.centerY, this.floorY - 32, clampedDt * 10);
        this._syncBoxFromCenter();

        // Spawn crimson afterimage every 3 frames
        if ((Math.floor(this.stateTimer * 60) & 3) === 0) {
          this._pushAfterimage();
        }

        // Wide Great Sanguine Scythe hitbox
        this.activeMeleeBox = {
          x: this.sweepDir > 0 ? this.centerX - 8 : this.centerX - 48,
          y: this.centerY - 18,
          width: 56,
          height: 44,
          damage: this.scytheDamage
        };

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P1_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.72;
          this._setAnim('PHASE1_IDLE', true);
        }
        break;
      }

      case BOSS_STATES.P1_PILLAR_CAST: {
        this.facing = hx >= this.centerX ? 1 : -1;
        this.centerY = lerp(this.centerY, 96, clampedDt * 5);
        this._syncBoxFromCenter();

        // Spawn 4 telegraphed Sanguine Blood Pillars across the sanctum floor at t = 0.22s
        if (!this._pillarsSpawnedInState && this.stateTimer >= 0.22) {
          this._pillarsSpawnedInState = true;
          const basePositions = [
            clamp(hx, this.arenaMinX + 40, this.arenaMaxX - 40),
            this.arenaCenterX - 110,
            this.arenaCenterX,
            this.arenaCenterX + 110
          ];
          for (let i = 0; i < basePositions.length; i++) {
            this.spawnBloodPillar(basePositions[i], 0.46 + i * 0.08);
          }
        }

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P1_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.85;
          this._setAnim('PHASE1_IDLE', true);
        }
        break;
      }

      case BOSS_STATES.P1_ORB_CAST: {
        this.facing = hx >= this.centerX ? 1 : -1;
        this.centerY = lerp(this.centerY, 108, clampedDt * 5);
        this._syncBoxFromCenter();

        if (!this._orbsSpawnedInState && this.stateTimer >= 0.24) {
          this._orbsSpawnedInState = true;
          const baseAngle = Math.atan2(hy - this.centerY, hx - this.centerX);
          const spreadAngles = [-0.28, 0, 0.28];
          const orbSpeed = 148;

          for (let i = 0; i < spreadAngles.length; i++) {
            const ang = baseAngle + spreadAngles[i];
            this.spawnEclipseOrb(
              this.centerX + this.facing * 14,
              this.centerY - 6,
              Math.cos(ang) * orbSpeed,
              Math.sin(ang) * orbSpeed,
              true
            );
          }
          if (audio) audio.playSfx('BOSS_TELEPORT', this.centerX);
        }

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P1_TELEPORT_OUT;
          this.stateTimer = 0;
          this.stateDuration = 0.28;
          this._setAnim('PHASE1_TELEPORT', true);
          if (audio) audio.playSfx('BOSS_TELEPORT', this.centerX);
        }
        break;
      }

      case BOSS_STATES.P1_TELEPORT_OUT: {
        this.alpha = clamp(1.0 - this.stateTimer / this.stateDuration, 0, 1);
        if (this.stateTimer >= this.stateDuration) {
          // Reappear on the opposite side of the arena from the Hunter
          const onLeft = hx > this.arenaCenterX;
          this.centerX = onLeft ? this.arenaCenterX - 116 : this.arenaCenterX + 116;
          this.centerY = 112;
          this.facing = hx >= this.centerX ? 1 : -1;
          this._syncBoxFromCenter();

          this.state = BOSS_STATES.P1_TELEPORT_IN;
          this.stateTimer = 0;
          this.stateDuration = 0.28;
          if (particles) particles.spawnSoulWisps(this.centerX, this.centerY, 5);
        }
        break;
      }

      case BOSS_STATES.P1_TELEPORT_IN: {
        this.alpha = clamp(this.stateTimer / this.stateDuration, 0, 1);
        if (this.stateTimer >= this.stateDuration) {
          this.alpha = 1.0;
          this.state = BOSS_STATES.P1_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.65;
          this._setAnim('PHASE1_IDLE', true);
        }
        break;
      }

      // ----------------------------------------------------------------------
      // PHASE 1 -> PHASE 2 TRANSFORMATION STATES
      // ----------------------------------------------------------------------
      case BOSS_STATES.TRANSFORM_ASCEND: {
        // Ascend to the center of the shattered Rose Window
        this.centerX = lerp(this.centerX, this.roseWindowX, clampedDt * 5.5);
        this.centerY = lerp(this.centerY, this.roseWindowY + 18, clampedDt * 5.5);
        this._syncBoxFromCenter();

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.TRANSFORM_BURST;
          this.stateTimer = 0;
          this.stateDuration = 0.75;
          this._setAnim('PHASE2_IDLE', true);

          if (audio) audio.playSfx('BOSS_ROAR', this.centerX);
          if (camera) {
            camera.addShake(6.2, 0.5);
            if (typeof camera.triggerImpactZoom === 'function') {
              camera.triggerImpactZoom(0.08, 0.45);
            }
          }
          if (particles) {
            particles.spawnBossPixelFireExplosion(this.centerX, this.centerY, 80, 80, 0.65);
          }
        }
        break;
      }

      case BOSS_STATES.TRANSFORM_BURST: {
        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P2_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.65;
          this._setAnim('PHASE2_IDLE', true);
        }
        break;
      }

      // ----------------------------------------------------------------------
      // PHASE 2: SIX-WINGED SANGUINE SERAPH STATES
      // ----------------------------------------------------------------------
      case BOSS_STATES.P2_HOVER: {
        this.facing = hx >= this.centerX ? 1 : -1;
        // Majestic figure-eight hover across the Sanctum
        const targetX = this.arenaCenterX + Math.sin(this.time * 1.9) * 115;
        const targetY = 94 + Math.sin(this.time * 3.8) * 14;
        this.centerX = lerp(this.centerX, targetX, clampedDt * 3.2);
        this.centerY = lerp(this.centerY, targetY, clampedDt * 4.0);
        this._syncBoxFromCenter();

        if (this.stateTimer >= this.stateDuration) {
          this._selectNextPhase2Attack(hx, hy, audio, particles);
        }
        break;
      }

      case BOSS_STATES.P2_METEOR_CHANT: {
        // Hover high before the shattered Rose Window and rain Astral Blood Meteors
        this.centerX = lerp(this.centerX, this.arenaCenterX, clampedDt * 4);
        this.centerY = lerp(this.centerY, 76, clampedDt * 4);
        this._syncBoxFromCenter();

        this._meteorSpawnTimer -= clampedDt;
        if (this._meteorSpawnTimer <= 0 && this._meteorsRemaining > 0) {
          this._meteorSpawnTimer = 0.16;
          this._meteorsRemaining--;

          const spawnX =
            this.arenaMinX + 20 + ((this._meteorsRemaining * 67) % (this.arenaMaxX - this.arenaMinX - 40));
          const vx = hx >= spawnX ? 42 : -42;
          this.spawnSeraphMeteor(spawnX, 20, vx, 178);
          if (audio) audio.playSfx('HOLY_FLAME', spawnX);
        }

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P2_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.7;
          this._setAnim('PHASE2_IDLE', true);
        }
        break;
      }

      case BOSS_STATES.P2_SERAPH_DIVE: {
        const t = clamp(this.stateTimer / this.stateDuration, 0, 1);
        this.centerX = lerp(this.diveStartX, this.diveEndX, t);
        // Parabolic swoop down to floor level at t = 0.5, then ascending back to vault
        this.centerY = lerp(84, this.floorY - 36, Math.sin(t * PI));
        this._syncBoxFromCenter();

        if ((Math.floor(this.stateTimer * 60) & 2) === 0) {
          this._pushAfterimage();
        }

        this.activeMeleeBox = {
          x: this.centerX - 28,
          y: this.centerY - 22,
          width: 56,
          height: 48,
          damage: this.scytheDamage
        };

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P2_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.72;
          this._setAnim('PHASE2_IDLE', true);
        }
        break;
      }

      case BOSS_STATES.P2_SPIRAL_NOVA: {
        this.centerY = lerp(this.centerY, 92, clampedDt * 4);
        this._syncBoxFromCenter();

        if (!this._novaFiredInState && this.stateTimer >= 0.25) {
          this._novaFiredInState = true;
          const count = 6;
          const speed = 132;
          for (let i = 0; i < count; i++) {
            const ang = (i / count) * TWO_PI + this.time;
            this.spawnEclipseOrb(
              this.centerX,
              this.centerY,
              Math.cos(ang) * speed,
              Math.sin(ang) * speed,
              true
            );
          }
          // Also summon 2 flanking blood pillars to challenge positioning!
          this.spawnBloodPillar(hx - 54, 0.5);
          this.spawnBloodPillar(hx + 54, 0.5);
          if (audio) audio.playSfx('BOSS_ROAR', this.centerX);
        }

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.P2_HOVER;
          this.stateTimer = 0;
          this.stateDuration = 0.8;
          this._setAnim('PHASE2_IDLE', true);
        }
        break;
      }

      // ----------------------------------------------------------------------
      // MULTI-COLUMN PIXEL FIRE DEATH SEQUENCE
      // ----------------------------------------------------------------------
      case BOSS_STATES.DYING: {
        // Convulse and sink slowly while erupting in 16-bit pixel-fire columns
        this.centerY += 10 * clampedDt;
        this._syncBoxFromCenter();

        if ((Math.floor(this.stateTimer * 60) % 5) === 0 && particles) {
          const rx = this.centerX + (Math.random() - 0.5) * (this.width + 24);
          const ry = this.centerY + (Math.random() - 0.5) * (this.height + 16);
          particles.spawnPixelFireBurst(rx, ry, (Math.floor(this.stateTimer * 20) & 1) === 0, 5);
          particles.spawnBoneBurst(rx, ry, 2, 0.8);
        }

        if ((Math.floor(this.stateTimer * 60) % 16) === 0 && audio) {
          audio.playSfx('HOLY_FLAME', this.centerX);
        }

        this.alpha = clamp(1.0 - Math.max(0, this.stateTimer - 1.6) / 0.9, 0, 1);

        if (this.stateTimer >= this.stateDuration) {
          this.state = BOSS_STATES.DEAD;
          this.dead = true;
          this.dying = false;
          this.active = false;

          // Final grand burst & spawn the Stage-Clear Boss Soul Orb!
          if (particles) {
            particles.spawnBossPixelFireExplosion(this.centerX, this.centerY, 96, 96, 1.2);
          }
          if (!this.orbSpawned && pickups && typeof pickups.spawnBossOrb === 'function') {
            this.orbSpawned = true;
            pickups.spawnBossOrb(this.arenaCenterX, 118);
          }
        }
        break;
      }

      default:
        break;
    }

    this._updateAnim(clampedDt);
  }

  _selectNextPhase1Attack(hx, hy, audio, particles) {
    const choice = this.attackCycleIndex % 3;
    this.attackCycleIndex++;

    if (choice === 0) {
      // Attack 1: Great Sanguine Scythe Sweep
      this.state = BOSS_STATES.P1_SCYTHE_WINDUP;
      this.stateTimer = 0;
      this.stateDuration = 0.36;
      this._setAnim('PHASE1_SCYTHE_WINDUP', true);
    } else if (choice === 1) {
      // Attack 2: Erupting Sanguine Blood Pillars
      this.state = BOSS_STATES.P1_PILLAR_CAST;
      this.stateTimer = 0;
      this.stateDuration = 0.95;
      this._pillarsSpawnedInState = false;
      this._setAnim('PHASE1_CAST', true);
      if (particles) particles.spawnSoulWisps(this.centerX, this.centerY, 4);
    } else {
      // Attack 3: Fanned Blood-Eclipse Orbs + Teleport
      this.state = BOSS_STATES.P1_ORB_CAST;
      this.stateTimer = 0;
      this.stateDuration = 0.65;
      this._orbsSpawnedInState = false;
      this._setAnim('PHASE1_CAST', true);
    }
  }

  _selectNextPhase2Attack(hx, hy, audio, particles) {
    const choice = this.attackCycleIndex % 3;
    this.attackCycleIndex++;

    if (choice === 0) {
      // Phase 2 Attack 1: Astral Seraph Meteor Swarm
      this.state = BOSS_STATES.P2_METEOR_CHANT;
      this.stateTimer = 0;
      this.stateDuration = 1.15;
      this._meteorSpawnTimer = 0.1;
      this._meteorsRemaining = 6;
      this._setAnim('PHASE2_METEOR_CHANT', true);
      if (audio) audio.playSfx('BOSS_ROAR', this.centerX);
    } else if (choice === 1) {
      // Phase 2 Attack 2: High-Speed Winged Seraph Swoop Dive
      this.state = BOSS_STATES.P2_SERAPH_DIVE;
      this.stateTimer = 0;
      this.stateDuration = 0.82;
      const startLeft = this.centerX < this.arenaCenterX;
      this.diveStartX = this.centerX;
      this.diveEndX = startLeft ? this.arenaMaxX - 48 : this.arenaMinX + 48;
      this.facing = this.diveEndX > this.diveStartX ? 1 : -1;
      this._setAnim('PHASE2_DIVE', true);
      if (audio) audio.playSfx('GARGOYLE_FLAP', this.centerX);
    } else {
      // Phase 2 Attack 3: Ribcage Core Spiral Nova + Flanking Pillars
      this.state = BOSS_STATES.P2_SPIRAL_NOVA;
      this.stateTimer = 0;
      this.stateDuration = 0.88;
      this._novaFiredInState = false;
      this._setAnim('PHASE2_METEOR_CHANT', true);
    }
  }

  _pushAfterimage() {
    this.afterimages.unshift({
      x: this.centerX,
      y: this.centerY,
      facing: this.facing,
      frameKey: this.currentFrameKey,
      phase: this.phase,
      alpha: 0.45
    });
    if (this.afterimages.length > 4) {
      this.afterimages.pop();
    }
  }

  _setAnim(animKey, forceRestart = false) {
    const def = BOSS_ANIMS && BOSS_ANIMS[animKey] ? BOSS_ANIMS[animKey] : null;
    if (!def) return;
    if (this.animName !== animKey || forceRestart) {
      this.animName = animKey;
      this.animTimer = 0;
      this.animFrameIndex = 0;
      if (def.frames && def.frames.length > 0) {
        this.currentFrameKey = def.frames[0];
      }
    }
  }

  _updateAnim(dt) {
    const def = BOSS_ANIMS && BOSS_ANIMS[this.animName] ? BOSS_ANIMS[this.animName] : null;
    if (!def || !Array.isArray(def.frames) || def.frames.length === 0) return;

    this.animTimer += dt;
    const dur = def.frameDuration || 0.15;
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

  // ==========================================================================
  // 5. 16-BIT MULTI-PART BOSS & HAZARD RENDERER
  // ==========================================================================

  /**
   * Renders Arch-Prelate Malakor, his articulated seraph wings, pulsing ribcage core,
   * crimson afterimages, and active supernatural hazards.
   */
  render(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || (!this.active && !this.dying)) return;

    // 1. Render Background Erupting Blood Pillars & Floor Warning Runes
    this._renderHazards(ctx, camera, atlas, time, true);

    // 2. Render Crimson Motion Afterimages
    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const img = this.afterimages[i];
      ctx.save();
      ctx.globalAlpha = clamp(img.alpha, 0, 0.5);
      this._renderBossBodySprite(
        ctx,
        camera,
        atlas,
        img.x,
        img.y,
        img.facing,
        img.frameKey,
        'crimson'
      );
      ctx.restore();
    }

    // 3. Render Main Boss Body, Articulated Seraph Wings & Pulsing Ribcage Core
    if (this.alpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = clamp(this.alpha, 0, 1);

      const jitterX =
        this.dying || this.state === BOSS_STATES.TRANSFORM_BURST
          ? ((Math.floor(this.time * 60) & 1) * 2 - 1) * 2
          : 0;
      const drawCenterX = this.centerX + jitterX;
      const drawCenterY = this.centerY;

      // Floating Sanguine Eclipse Halo behind Malakor
      this._renderEclipseHalo(ctx, camera, drawCenterX, drawCenterY);

      // Phase 2 Articulated Six Seraph Wings (if multi-part wing sprites are available)
      if (this.phase === 2 && atlas && atlas.boss && atlas.boss.wings) {
        this._renderArticulatedSeraphWings(ctx, camera, atlas, drawCenterX, drawCenterY);
      }

      // Main Prelate / Seraph Composite Sprite
      const flashType = this.hitFlashTimer > 0 ? 'white' : null;
      this._renderBossBodySprite(
        ctx,
        camera,
        atlas,
        drawCenterX,
        drawCenterY,
        this.facing,
        this.currentFrameKey,
        flashType
      );

      // Phase 2 Pulsing Sanguine Heart Core highlight inside the split ribcage
      if (this.phase === 2 && !this.dying) {
        this._renderRibcageHeartCore(ctx, camera, drawCenterX, drawCenterY);
      }

      ctx.restore();
    }

    // 4. Render Foreground Orbs & Seraph Meteors
    this._renderHazards(ctx, camera, atlas, time, false);
  }

  _renderEclipseHalo(ctx, camera, worldX, worldY) {
    const sx = Math.round(worldX - camera.x);
    const sy = Math.round(worldY - (this.phase === 2 ? 22 : 18) - camera.y);
    const radius = (this.phase === 2 ? 28 : 18) + Math.sin(this.corePulsePhase) * 2;
    const bossPal = PALETTES.BOSS_MALAKOR;

    ctx.save();
    ctx.strokeStyle = hexToRgba(bossPal.crimsonBright, 0.55);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, TWO_PI);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(bossPal.goldLight, 0.75);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(sx, sy, radius - 3, 0, TWO_PI);
    ctx.stroke();
    ctx.restore();
  }

  _renderArticulatedSeraphWings(ctx, camera, atlas, worldX, worldY) {
    const wings = atlas.boss.wings;
    if (!wings) return;

    const sx = Math.round(worldX - camera.x);
    const sy = Math.round(worldY - 8 - camera.y);

    const pairs = [
      { key: 'upper', yOff: -16, xOff: 12, phaseOff: 0, amp: 0.24 },
      { key: 'mid', yOff: -4, xOff: 14, phaseOff: 0.7, amp: 0.2 },
      { key: 'lower', yOff: 10, xOff: 10, phaseOff: 1.4, amp: 0.18 }
    ];

    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      const wingEntry = wings[p.key];
      const spr = wingEntry && wingEntry.surface ? wingEntry.surface : wingEntry;
      if (!spr || !spr.canvas) continue;

      const flapAngle = Math.sin(this.wingFlapPhase + p.phaseOff) * p.amp;

      // Right wing
      ctx.save();
      ctx.translate(sx + p.xOff, sy + p.yOff);
      ctx.rotate(flapAngle);
      ctx.drawImage(spr.canvas, 0, Math.round(-spr.height * 0.5));
      ctx.restore();

      // Left wing (mirrored)
      ctx.save();
      ctx.translate(sx - p.xOff, sy + p.yOff);
      ctx.scale(-1, 1);
      ctx.rotate(flapAngle);
      ctx.drawImage(spr.canvas, 0, Math.round(-spr.height * 0.5));
      ctx.restore();
    }
  }

  _renderBossBodySprite(ctx, camera, atlas, worldX, worldY, facing, frameKey, flashType) {
    let spr = null;
    if (atlas) {
      if (typeof atlas.getBossFrame === 'function') {
        const res = atlas.getBossFrame(frameKey, facing, flashType);
        spr = res && res.surface ? res.surface : res;
      } else if (atlas.boss && atlas.boss.frames && atlas.boss.frames[frameKey]) {
        const entry = atlas.boss.frames[frameKey];
        if (flashType && entry.flash) {
          spr = entry.flash.surface ? entry.flash.surface : entry.flash;
        } else if (facing > 0 && entry.flipped) {
          spr = entry.flipped.surface ? entry.flipped.surface : entry.flipped;
        } else {
          spr = entry.surface ? entry.surface : entry;
        }
      }
    }

    const sx = Math.round(worldX - camera.x);
    const sy = Math.round(worldY - camera.y);

    if (spr && spr.canvas) {
      ctx.drawImage(
        spr.canvas,
        Math.round(sx - spr.width * 0.5),
        Math.round(sy - spr.height * 0.5)
      );
      return;
    }

    // Crisp 16-bit fallback silhouette if frame key is missing
    const bossPal = PALETTES.BOSS_MALAKOR;
    const hw = Math.round(this.width * 0.5);
    const hh = Math.round(this.height * 0.5);
    ctx.fillStyle = flashType === 'white' ? '#ffffff' : bossPal.vestmentMid;
    ctx.fillRect(sx - hw, sy - hh, this.width, this.height);
    ctx.fillStyle = bossPal.goldLight;
    ctx.fillRect(sx - 6, sy - hh - 8, 12, 10);
  }

  _renderRibcageHeartCore(ctx, camera, worldX, worldY) {
    const sx = Math.round(worldX - camera.x);
    const sy = Math.round(worldY - 2 - camera.y);
    const pulse = (Math.sin(this.corePulsePhase * 2) + 1) * 0.5;
    const bossPal = PALETTES.BOSS_MALAKOR;

    ctx.fillStyle = this.hitFlashTimer > 0 ? '#ffffff' : bossPal.crimsonBright;
    ctx.fillRect(sx - 4, sy - 4, 8, 8);
    if (pulse > 0.45) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx - 2, sy - 2, 4, 4);
    }
  }

  _renderHazards(ctx, camera, atlas, time, backgroundPass = false) {
    const bossPal = PALETTES.BOSS_MALAKOR;

    for (let i = 0; i < this.hazards.length; i++) {
      const h = this.hazards[i];
      if (!h.active) continue;

      const isPillar = h.type === BOSS_HAZARD_TYPES.BLOOD_PILLAR;
      if (backgroundPass !== isPillar) continue;

      if (isPillar) {
        const sx = Math.round(h.centerX - camera.x);
        const floorSy = Math.round(h.floorY - camera.y);

        if (!h.erupting) {
          // Glowing crimson floor telegraph rune before eruption
          const blink = (Math.floor(h.age * 30) & 1) === 0;
          ctx.fillStyle = blink ? bossPal.crimsonBright : bossPal.goldLight;
          ctx.fillRect(sx - 12, floorSy - 3, 24, 3);
          ctx.fillStyle = hexToRgba(bossPal.crimsonGlow, 0.35);
          ctx.fillRect(sx - 9, floorSy - 96, 18, 96);
        } else {
          // Towering Erupting Sanguine Blood Pillar
          const topSy = Math.round(h.y - camera.y);
          const w = h.width;
          const halfW = Math.round(w * 0.5);

          ctx.fillStyle = PALETTES.VOID_BLACK;
          ctx.fillRect(sx - halfW - 1, topSy, w + 2, h.height);
          ctx.fillStyle = bossPal.crimsonDark;
          ctx.fillRect(sx - halfW, topSy, w, h.height);
          ctx.fillStyle = bossPal.crimsonBright;
          ctx.fillRect(sx - halfW + 3, topSy, w - 6, h.height);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(sx - 2, topSy, 4, h.height);
        }
      } else if (h.type === BOSS_HAZARD_TYPES.ECLIPSE_ORB) {
        const sx = Math.round(h.centerX - camera.x);
        const sy = Math.round(h.centerY - camera.y);
        const orbSpr =
          atlas && atlas.boss && atlas.boss.projectiles && atlas.boss.projectiles.bloodOrb
            ? atlas.boss.projectiles.bloodOrb.surface || atlas.boss.projectiles.bloodOrb
            : null;

        if (orbSpr && orbSpr.canvas) {
          ctx.drawImage(
            orbSpr.canvas,
            Math.round(sx - orbSpr.width * 0.5),
            Math.round(sy - orbSpr.height * 0.5)
          );
        } else {
          ctx.fillStyle = PALETTES.VOID_BLACK;
          ctx.fillRect(sx - 6, sy - 6, 12, 12);
          ctx.fillStyle = bossPal.crimsonBright;
          ctx.fillRect(sx - 5, sy - 5, 10, 10);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(sx - 2, sy - 2, 4, 4);
        }
      } else if (h.type === BOSS_HAZARD_TYPES.SERAPH_METEOR) {
        const sx = Math.round(h.centerX - camera.x);
        const sy = Math.round(h.centerY - camera.y);
        const metSpr =
          atlas && atlas.boss && atlas.boss.projectiles && atlas.boss.projectiles.meteor
            ? atlas.boss.projectiles.meteor.surface || atlas.boss.projectiles.meteor
            : null;

        if (metSpr && metSpr.canvas) {
          ctx.drawImage(
            metSpr.canvas,
            Math.round(sx - metSpr.width * 0.5),
            Math.round(sy - metSpr.height * 0.5)
          );
        } else {
          ctx.fillStyle = bossPal.crimsonGlow;
          ctx.fillRect(sx - 6, sy - 10, 12, 16);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(sx - 3, sy - 4, 6, 6);
        }
      }
    }
  }
}