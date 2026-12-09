/**
 * High-Performance Pooled 16-bit Particle & Debris System.
 *
 * Zero-allocation runtime pool managing all combat, destruction, environmental,
 * and supernatural visual effects:
 *   - Bone fragments, skulls, and femurs when Skeleton Warriors collapse
 *   - Stone rubble & masonry chunks for Gargoyles, Crumbling Bridges & Secret Walls
 *   - Multi-colored Stained-Glass Rose Window shards for Boss Malakor's entrance
 *   - Crimson blood droplets, directional hit-sparks, and whip star-flashes
 *   - Metallic ricochet sparks when deflecting projectiles or striking shields
 *   - Flickering candle flames, snuffed smoke puffs, and rising embers
 *   - Crypt water splashes, rain ground splashes, and venomous acid droplets
 *   - Possessed Armour plate explosions (helmets, pauldrons, shields, halberds)
 *   - Spectral ectoplasm wisps and 16-bit multi-column pixel-fire boss explosions
 *   - Crisp 16-bit floating combat/pickup text popups.
 */

import { GRAVITY, COLLISION_FLAGS } from '../data/constants.js';
import { PALETTES } from '../data/palettes.js';
import { drawText } from '../data/bitmap_font.js';
import { SeededRandom, clamp, lerp, TWO_PI } from '../utils/math.js';

export const PARTICLE_TYPES = {
  PIXEL: 'PIXEL',
  SPARK: 'SPARK',
  HIT_FLASH: 'HIT_FLASH',
  BLOOD: 'BLOOD',
  BONE: 'BONE',
  STONE: 'STONE',
  GLASS_SHARD: 'GLASS_SHARD',
  ARMOUR_PIECE: 'ARMOUR_PIECE',
  EMBER: 'EMBER',
  FLAME_PILLAR: 'FLAME_PILLAR',
  SOUL_WISP: 'SOUL_WISP',
  DUST: 'DUST',
  RAIN_SPLASH: 'RAIN_SPLASH',
  WATER_DROP: 'WATER_DROP',
  HOLY_CROSS: 'HOLY_CROSS',
  RING_WAVE: 'RING_WAVE',
  TEXT_POPUP: 'TEXT_POPUP'
};

export class ParticleSystem {
  constructor(maxParticles = 700) {
    this.maxParticles = maxParticles;
    this.rng = new SeededRandom(0x1991c0de);

    // Pre-allocated particle object pool
    this.pool = new Array(this.maxParticles);
    for (let i = 0; i < this.maxParticles; i++) {
      this.pool[i] = this._createEmptyParticle();
    }

    // Active indices list for fast iteration
    this.activeCount = 0;
    this._cursor = 0;
  }

  _createEmptyParticle() {
    return {
      active: false,
      type: PARTICLE_TYPES.PIXEL,
      layer: 'FG', // 'BG' or 'FG'
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      vx: 0,
      vy: 0,
      ax: 0,
      ay: 0,
      gravityScale: 0,
      drag: 0,
      bounce: 0,
      collideWorld: false,
      age: 0,
      life: 0.5,
      size: 2,
      endSize: 1,
      color: '#ffffff',
      secondaryColor: null,
      outlineColor: PALETTES.VOID_BLACK,
      alpha: 1,
      fadeOut: true,
      rotation: 0,
      vRot: 0,
      swayAmp: 0,
      swayFreq: 0,
      swayPhase: 0,
      spriteKey: null,
      variant: 0,
      isHoly: false,
      text: ''
    };
  }

  /**
   * Resets all active particles in the pool.
   */
  clear() {
    for (let i = 0; i < this.maxParticles; i++) {
      this.pool[i].active = false;
    }
    this.activeCount = 0;
    this._cursor = 0;
  }

  reset() {
    this.clear();
  }

  /**
   * Acquires a free particle slot from the ring buffer pool (or overwrites the oldest
   * non-essential particle if full).
   */
  _acquire() {
    const max = this.maxParticles;
    for (let i = 0; i < max; i++) {
      const idx = (this._cursor + i) % max;
      const p = this.pool[idx];
      if (!p.active) {
        this._cursor = (idx + 1) % max;
        this.activeCount++;
        return p;
      }
    }

    // Pool full: recycle slot at cursor
    const p = this.pool[this._cursor];
    this._cursor = (this._cursor + 1) % max;
    return p;
  }

  /**
   * Spawns a single customized particle into the pool.
   */
  spawn(cfg = {}) {
    const p = this._acquire();
    p.active = true;
    p.type = cfg.type || PARTICLE_TYPES.PIXEL;
    p.layer = cfg.layer || 'FG';
    p.x = cfg.x || 0;
    p.y = cfg.y || 0;
    p.prevX = p.x;
    p.prevY = p.y;
    p.vx = cfg.vx || 0;
    p.vy = cfg.vy || 0;
    p.ax = cfg.ax || 0;
    p.ay = cfg.ay || 0;
    p.gravityScale = cfg.gravityScale !== undefined ? cfg.gravityScale : 0;
    p.drag = cfg.drag !== undefined ? cfg.drag : 0;
    p.bounce = cfg.bounce !== undefined ? cfg.bounce : 0;
    p.collideWorld = Boolean(cfg.collideWorld);
    p.age = 0;
    p.life = Math.max(0.04, cfg.life || 0.45);
    p.size = cfg.size !== undefined ? cfg.size : 2;
    p.endSize = cfg.endSize !== undefined ? cfg.endSize : p.size;
    p.color = cfg.color || '#ffffff';
    p.secondaryColor = cfg.secondaryColor || null;
    p.outlineColor = cfg.outlineColor !== undefined ? cfg.outlineColor : PALETTES.VOID_BLACK;
    p.alpha = cfg.alpha !== undefined ? cfg.alpha : 1.0;
    p.fadeOut = cfg.fadeOut !== undefined ? cfg.fadeOut : true;
    p.rotation = cfg.rotation || 0;
    p.vRot = cfg.vRot || 0;
    p.swayAmp = cfg.swayAmp || 0;
    p.swayFreq = cfg.swayFreq || 0;
    p.swayPhase = cfg.swayPhase || 0;
    p.spriteKey = cfg.spriteKey || null;
    p.variant = cfg.variant || 0;
    p.isHoly = Boolean(cfg.isHoly);
    p.text = cfg.text || '';
    return p;
  }

  emit(cfg) {
    return this.spawn(cfg);
  }

  // ==========================================================================
  // 1. WEAPON & COMBAT IMPACT EMITTERS
  // ==========================================================================

  /**
   * Spawns a 16-bit star-flash and enchanted cyan/gold sparks when the Morningstar
   * whip strikes an enemy, boss, or destructible object.
   */
  spawnWhipSpark(x, y, dirX = 1, dirY = 0, isTip = true) {
    const weapPal = PALETTES.WEAPONS;

    // Central animated 4-point star flash
    this.spawn({
      type: PARTICLE_TYPES.HIT_FLASH,
      x,
      y,
      vx: 0,
      vy: 0,
      life: isTip ? 0.18 : 0.14,
      size: isTip ? 14 : 10,
      color: '#ffffff',
      secondaryColor: isTip ? weapPal.enchantBright : weapPal.crossGoldLight,
      fadeOut: false
    });

    // Radiating star-sparks & enchanted motes
    const count = isTip ? 10 : 6;
    const baseAngle = Math.atan2(dirY, dirX);
    for (let i = 0; i < count; i++) {
      const a = baseAngle + this.rng.range(-1.35, 1.35);
      const spd = this.rng.range(45, isTip ? 165 : 115);
      const isCyan = (i & 1) === 0;
      this.spawn({
        type: PARTICLE_TYPES.SPARK,
        x: x + this.rng.range(-3, 3),
        y: y + this.rng.range(-3, 3),
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 15,
        gravityScale: 0.25,
        drag: 2.5,
        life: this.rng.range(0.16, 0.34),
        size: this.rng.int(2, 4),
        color: isCyan ? weapPal.enchantBright : weapPal.crossGoldShine,
        secondaryColor: '#ffffff',
        variant: i % 3
      });
    }
  }

  spawnHitSpark(x, y, dirX = 1, dirY = 0) {
    this.spawnWhipSpark(x, y, dirX, dirY, true);
  }

  /**
   * Spawns a metallic ricochet spark burst when deflecting an enemy projectile
   * with the whirling chain or striking a Spectral Knight's shield.
   */
  spawnDeflectSpark(x, y, dirX = -1, dirY = -0.5) {
    const weapPal = PALETTES.WEAPONS;

    // Expanding shockwave ring
    this.spawn({
      type: PARTICLE_TYPES.RING_WAVE,
      x,
      y,
      life: 0.2,
      size: 4,
      endSize: 18,
      color: weapPal.crossGoldShine,
      secondaryColor: weapPal.enchantBright
    });

    this.spawn({
      type: PARTICLE_TYPES.HIT_FLASH,
      x,
      y,
      life: 0.14,
      size: 12,
      color: '#ffffff',
      secondaryColor: weapPal.crossGoldLight
    });

    const baseAngle = Math.atan2(dirY, dirX);
    for (let i = 0; i < 9; i++) {
      const a = baseAngle + this.rng.range(-1.1, 1.1);
      const spd = this.rng.range(60, 170);
      this.spawn({
        type: PARTICLE_TYPES.SPARK,
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        gravityScale: 0.45,
        life: this.rng.range(0.15, 0.3),
        size: 3,
        color: i % 2 === 0 ? weapPal.crossGoldShine : '#ffffff',
        variant: i % 3
      });
    }
  }

  /**
   * Spawns a directional arc of 16-bit crimson blood droplets on flesh/vampiric hits.
   */
  spawnBloodBurst(x, y, dirX = 0, dirY = -1, count = 10) {
    const propPal = PALETTES.PROPS;
    const bossPal = PALETTES.BOSS_MALAKOR;

    for (let i = 0; i < count; i++) {
      const spreadX = dirX * this.rng.range(35, 95) + this.rng.range(-65, 65);
      const spreadY = dirY * this.rng.range(30, 80) + this.rng.range(-95, -20);
      const variant = i % 3;
      this.spawn({
        type: PARTICLE_TYPES.BLOOD,
        x: x + this.rng.range(-4, 4),
        y: y + this.rng.range(-6, 6),
        vx: spreadX,
        vy: spreadY,
        gravityScale: 0.85,
        bounce: 0.2,
        collideWorld: true,
        life: this.rng.range(0.32, 0.65),
        size: variant === 0 ? 3 : 2,
        color: variant === 0 ? propPal.heartBright : bossPal.crimsonMid,
        secondaryColor: propPal.heartDeep,
        variant
      });
    }
  }

  spawnBloodSparks(x, y, count = 8, dirX = 0) {
    this.spawnBloodBurst(x, y, dirX, -1, count);
  }

  // ==========================================================================
  // 2. ENEMY & PROP DESTRUCTION EMITTERS
  // ==========================================================================

  /**
   * Launches tumbling skulls, ribs, and femurs when a Skeleton Warrior collapses
   * or is shattered by the morningstar whip.
   */
  spawnBoneBurst(x, y, count = 9, velocityScale = 1.0) {
    const undeadPal = PALETTES.UNDEAD;
    const boneKeys = ['skull', 'femur', 'rib', 'femur', 'rib'];

    // Initial bone-dust flash
    this.spawnDustPuff(x, y, 5);

    for (let i = 0; i < count; i++) {
      const spriteKey = i === 0 ? 'skull' : boneKeys[i % boneKeys.length];
      const vx = this.rng.range(-105, 105) * velocityScale;
      const vy = this.rng.range(-195, -75) * velocityScale;

      this.spawn({
        type: PARTICLE_TYPES.BONE,
        x: x + this.rng.range(-6, 6),
        y: y + this.rng.range(-10, 8),
        vx,
        vy,
        gravityScale: 0.95,
        bounce: 0.42,
        collideWorld: true,
        life: this.rng.range(0.55, 0.95),
        size: spriteKey === 'skull' ? 6 : 5,
        rotation: this.rng.range(0, TWO_PI),
        vRot: this.rng.range(-14, 14),
        color: undeadPal.boneLight,
        secondaryColor: undeadPal.boneDark,
        spriteKey
      });
    }
  }

  spawnSkeletonCollapse(x, y) {
    this.spawnBoneBurst(x, y, 9, 1.0);
  }

  /**
   * Launches jagged ashlar stone chunks and mortar dust for shattering Gargoyles,
   * Crumbling Bridge segments, and Breakable False Walls.
   */
  spawnStoneRubble(x, y, width = 16, height = 16, count = 10) {
    const tilePal = PALETTES.TILES;
    this.spawnDustPuff(x, y, 6);

    for (let i = 0; i < count; i++) {
      const px = x + this.rng.range(-width * 0.5, width * 0.5);
      const py = y + this.rng.range(-height * 0.5, height * 0.5);
      const vx = this.rng.range(-115, 115);
      const vy = this.rng.range(-180, -45);

      this.spawn({
        type: PARTICLE_TYPES.STONE,
        x: px,
        y: py,
        vx,
        vy,
        gravityScale: 1.0,
        bounce: 0.35,
        collideWorld: true,
        life: this.rng.range(0.5, 0.95),
        size: this.rng.int(3, 6),
        rotation: this.rng.range(0, TWO_PI),
        vRot: this.rng.range(-10, 10),
        color: i % 2 === 0 ? tilePal.stoneLight : tilePal.stoneMid,
        secondaryColor: tilePal.stoneDeep,
        spriteKey: 'stoneChunk'
      });
    }
  }

  spawnGargoyleShatter(x, y) {
    this.spawnStoneRubble(x, y, 24, 28, 12);
    this.spawnBloodBurst(x, y, 0, -1, 8);
    this.spawnPixelFireBurst(x, y, false, 4);
  }

  spawnBridgeCrumble(x, y) {
    this.spawnStoneRubble(x, y, 16, 16, 7);
  }

  /**
   * Launches heavy gothic armour plates (helmet, pauldrons, shield, breastplate, halberd)
   * and 16-bit pixel-fire bursts when a Towering Possessed Armour is defeated.
   */
  spawnArmourExplosion(x, y) {
    const castlePal = PALETTES.CASTLE_FOES;
    const pieces = [
      'helmet',
      'pauldron',
      'pauldron',
      'breastplate',
      'shield',
      'swordBlade',
      'greave',
      'greave'
    ];

    this.spawnPixelFireBurst(x, y, false, 8);
    this.spawnWhipSpark(x, y, 0, -1, true);

    for (let i = 0; i < pieces.length; i++) {
      const angle = -Math.PI * 0.5 + this.rng.range(-1.15, 1.15);
      const speed = this.rng.range(85, 210);
      this.spawn({
        type: PARTICLE_TYPES.ARMOUR_PIECE,
        x: x + this.rng.range(-10, 10),
        y: y + this.rng.range(-16, 10),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        gravityScale: 0.95,
        bounce: 0.4,
        collideWorld: true,
        life: this.rng.range(0.65, 1.15),
        size: 7,
        rotation: this.rng.range(0, TWO_PI),
        vRot: this.rng.range(-12, 12),
        color: castlePal.armorSteelLight,
        secondaryColor: castlePal.armorSteelDark,
        spriteKey: pieces[i]
      });
    }

    // Ectoplasmic soul wisps escaping the hollow armour
    this.spawnSoulWisps(x, y, 8);
  }

  /**
   * Spawns rising spectral cyan soul wisps when a Spectral Knight dissipates.
   */
  spawnSoulWisps(x, y, count = 8) {
    const castlePal = PALETTES.CASTLE_FOES;

    for (let i = 0; i < count; i++) {
      this.spawn({
        type: PARTICLE_TYPES.SOUL_WISP,
        x: x + this.rng.range(-12, 12),
        y: y + this.rng.range(-16, 12),
        vx: this.rng.range(-25, 25),
        vy: this.rng.range(-75, -30),
        gravityScale: -0.1,
        life: this.rng.range(0.45, 0.85),
        size: this.rng.int(3, 5),
        swayAmp: this.rng.range(12, 28),
        swayFreq: this.rng.range(6, 11),
        swayPhase: this.rng.range(0, TWO_PI),
        color: castlePal.wraithGlow,
        secondaryColor: castlePal.wraithMid,
        variant: i & 1
      });
    }
  }

  spawnSpectralDissipate(x, y, width = 20, height = 36) {
    this.spawnSoulWisps(x, y, 10);
    this.spawnPixelFireBurst(x, y, true, 5);
  }

  /**
   * Spawns spider chitin legs and venomous emerald acid droplets on Giant Spider defeat.
   */
  spawnSpiderDeath(x, y) {
    const undeadPal = PALETTES.UNDEAD;

    for (let i = 0; i < 8; i++) {
      this.spawn({
        type: PARTICLE_TYPES.BONE,
        x: x + this.rng.range(-10, 10),
        y: y + this.rng.range(-6, 6),
        vx: this.rng.range(-110, 110),
        vy: this.rng.range(-165, -55),
        gravityScale: 0.9,
        bounce: 0.35,
        collideWorld: true,
        life: this.rng.range(0.5, 0.85),
        size: 5,
        rotation: this.rng.range(0, TWO_PI),
        vRot: this.rng.range(-14, 14),
        color: undeadPal.spiderCarapaceLight,
        secondaryColor: undeadPal.spiderCarapaceDark,
        spriteKey: 'spiderLeg'
      });
    }

    // Venomous green acid burst
    for (let i = 0; i < 12; i++) {
      this.spawn({
        type: PARTICLE_TYPES.WATER_DROP,
        x: x + this.rng.range(-8, 8),
        y: y + this.rng.range(-6, 6),
        vx: this.rng.range(-85, 85),
        vy: this.rng.range(-135, -35),
        gravityScale: 0.85,
        collideWorld: true,
        life: this.rng.range(0.35, 0.65),
        size: 3,
        color: undeadPal.spiderAcidBright,
        secondaryColor: undeadPal.spiderAcidMid
      });
    }
  }

  /**
   * Spawns flickering embers, wax droplets, and a snuffed smoke puff when a Wall Sconce
   * or Tall Cathedral Candelabra is whipped.
   */
  spawnCandleBreak(x, y, isTall = false) {
    const propPal = PALETTES.PROPS;
    const count = isTall ? 14 : 9;

    // Central white/gold flame snuff flash
    this.spawn({
      type: PARTICLE_TYPES.HIT_FLASH,
      x,
      y: y - 4,
      life: 0.14,
      size: isTall ? 14 : 10,
      color: propPal.flameInner,
      secondaryColor: propPal.flameOuter
    });

    // Rising golden-orange embers
    for (let i = 0; i < count; i++) {
      this.spawn({
        type: PARTICLE_TYPES.EMBER,
        x: x + this.rng.range(-6, 6),
        y: y + this.rng.range(-8, 4),
        vx: this.rng.range(-45, 45),
        vy: this.rng.range(-95, -25),
        gravityScale: -0.15,
        drag: 1.5,
        life: this.rng.range(0.32, 0.68),
        size: this.rng.int(2, 3),
        swayAmp: this.rng.range(8, 20),
        swayFreq: this.rng.range(7, 13),
        swayPhase: this.rng.range(0, TWO_PI),
        color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? propPal.flameMid : propPal.flameOuter,
        variant: i % 3
      });
    }

    // Small smoke/dust puffs
    this.spawnDustPuff(x, y - 4, isTall ? 5 : 3);
  }

  // ==========================================================================
  // 3. CINEMATIC STAINED-GLASS SHATTER, WATER, RAIN & BOSS PIXEL-FIRE
  // ==========================================================================

  /**
   * Explosively shatters a Gothic Stained-Glass Window into dozens of spinning,
   * jewel-toned glass shards (Ruby, Sapphire, Amber, Amethyst, Emerald) that
   * glint in the moonlight and bounce across the cathedral floor.
   */
  spawnStainedGlassShatter(x, y, width = 72, height = 96, dirX = -1, count = 42) {
    const glassPal = PALETTES.STAINED_GLASS;
    const shardColors = [
      [glassPal.rubyBright, glassPal.rubyGlow],
      [glassPal.sapphireBright, glassPal.sapphireGlow],
      [glassPal.amberBright, glassPal.amberGlow],
      [glassPal.amethystBright, glassPal.amethystGlow],
      [glassPal.emeraldBright, glassPal.emeraldGlow]
    ];

    // Blinding flash at window center
    this.spawn({
      type: PARTICLE_TYPES.RING_WAVE,
      x,
      y,
      life: 0.35,
      size: 8,
      endSize: 64,
      color: '#ffffff',
      secondaryColor: glassPal.amberGlow
    });

    for (let i = 0; i < count; i++) {
      const px = x + this.rng.range(-width * 0.45, width * 0.45);
      const py = y + this.rng.range(-height * 0.45, height * 0.45);
      const biasX = dirX * this.rng.range(35, 145) + this.rng.range(-75, 75);
      const vy = this.rng.range(-175, 25);
      const variant = i % shardColors.length;
      const [cMain, cGlow] = shardColors[variant];

      this.spawn({
        type: PARTICLE_TYPES.GLASS_SHARD,
        x: px,
        y: py,
        vx: biasX,
        vy,
        gravityScale: 0.78,
        bounce: 0.48,
        collideWorld: true,
        life: this.rng.range(0.85, 1.65),
        size: this.rng.int(4, 8),
        rotation: this.rng.range(0, TWO_PI),
        vRot: this.rng.range(-15, 15),
        color: cMain,
        secondaryColor: cGlow,
        outlineColor: glassPal.leadLine,
        variant
      });
    }

    // Lead-frame dust & sparkling glass motes
    this.spawnDustPuff(x, y, 8);
  }

  /**
   * Spawns a 16-bit water splash arc when the Hunter or an enemy enters/leaves
   * the flowing subterranean water in the Flooded Crypt.
   */
  spawnWaterSplash(x, y, intensity = 1.0) {
    const paraPal = PALETTES.PARALLAX;
    const count = Math.round(10 * clamp(intensity, 0.5, 2.0));

    for (let i = 0; i < count; i++) {
      const vx = this.rng.range(-75, 75) * intensity;
      const vy = this.rng.range(-155, -55) * intensity;
      this.spawn({
        type: PARTICLE_TYPES.WATER_DROP,
        x: x + this.rng.range(-6, 6),
        y: y + this.rng.range(-2, 2),
        vx,
        vy,
        gravityScale: 0.85,
        life: this.rng.range(0.28, 0.55),
        size: i % 3 === 0 ? 3 : 2,
        color: i % 2 === 0 ? paraPal.cryptWaterFoam : paraPal.cryptWaterSurface,
        secondaryColor: paraPal.cryptWaterMid
      });
    }
  }

  /**
   * Spawns a crisp 3-frame rain ground splash at `(x, y)`.
   */
  spawnRainSplash(x, y) {
    const paraPal = PALETTES.PARALLAX;
    this.spawn({
      type: PARTICLE_TYPES.RAIN_SPLASH,
      x,
      y,
      vx: 0,
      vy: 0,
      life: 0.16,
      size: 6,
      color: paraPal.cryptWaterFoam,
      fadeOut: false
    });
  }

  /**
   * Spawns a puff of cathedral stone dust (e.g. on heavy landings, step slides, or wall hits).
   */
  spawnDustPuff(x, y, count = 4) {
    const tilePal = PALETTES.TILES;
    for (let i = 0; i < count; i++) {
      this.spawn({
        type: PARTICLE_TYPES.DUST,
        x: x + this.rng.range(-6, 6),
        y: y + this.rng.range(-3, 3),
        vx: this.rng.range(-32, 32),
        vy: this.rng.range(-36, -8),
        gravityScale: -0.05,
        drag: 3.0,
        life: this.rng.range(0.22, 0.42),
        size: this.rng.int(3, 5),
        endSize: 1,
        color: i % 2 === 0 ? tilePal.stoneLight : tilePal.stoneMid,
        secondaryColor: tilePal.stoneDark
      });
    }
  }

  spawnLandingDust(x, y) {
    this.spawnDustPuff(x, y, 5);
  }

  /**
   * Spawns roaring 16-bit pixel-fire columns (either crimson/gold boss fire or
   * cyan/white sanctified holy water flames).
   */
  spawnPixelFireBurst(x, y, isHoly = false, count = 5) {
    const weapPal = PALETTES.WEAPONS;

    for (let i = 0; i < count; i++) {
      const ox = (i - (count - 1) * 0.5) * 7 + this.rng.range(-3, 3);
      const oy = this.rng.range(-6, 6);
      this.spawn({
        type: PARTICLE_TYPES.FLAME_PILLAR,
        x: x + ox,
        y: y + oy,
        vx: this.rng.range(-14, 14),
        vy: this.rng.range(-65, -25),
        life: this.rng.range(0.32, 0.58),
        size: 16,
        isHoly,
        color: isHoly ? weapPal.holyBlueBright : weapPal.flameOrange,
        secondaryColor: isHoly ? '#ffffff' : weapPal.flameYellow,
        fadeOut: true
      });
    }

    // Companion rising embers
    for (let i = 0; i < count * 2; i++) {
      this.spawn({
        type: PARTICLE_TYPES.EMBER,
        x: x + this.rng.range(-14, 14),
        y: y + this.rng.range(-10, 6),
        vx: this.rng.range(-50, 50),
        vy: this.rng.range(-120, -40),
        gravityScale: -0.1,
        life: this.rng.range(0.3, 0.65),
        size: 2,
        swayAmp: 12,
        swayFreq: 9,
        swayPhase: this.rng.range(0, TWO_PI),
        color: isHoly ? weapPal.enchantBright : weapPal.flameYellow,
        variant: i % 3
      });
    }
  }

  /**
   * Spawns a massive 1991-style boss immolation wave of pixel-fire columns and shockwaves.
   */
  spawnBossExplosion(x, y, radius = 42, count = 10) {
    const weapPal = PALETTES.WEAPONS;

    this.spawn({
      type: PARTICLE_TYPES.RING_WAVE,
      x,
      y,
      life: 0.3,
      size: 6,
      endSize: radius * 1.4,
      color: weapPal.flameWhite,
      secondaryColor: weapPal.flameOrange
    });

    for (let i = 0; i < count; i++) {
      const angle = this.rng.range(0, TWO_PI);
      const dist = this.rng.range(0, radius);
      const px = x + Math.cos(angle) * dist;
      const py = y + Math.sin(angle) * dist * 0.85;
      this.spawn({
        type: PARTICLE_TYPES.FLAME_PILLAR,
        x: px,
        y: py,
        vx: Math.cos(angle) * 18,
        vy: this.rng.range(-55, -18),
        life: this.rng.range(0.35, 0.68),
        size: 16,
        isHoly: false,
        color: weapPal.flameOrange,
        secondaryColor: weapPal.flameYellow
      });
    }

    this.spawnBloodBurst(x, y, 0, -1, 10);
  }

  /**
   * Spawns radiant golden/cyan crosses across the viewport when the Hunter unleashes
   * the Tear of the Solar Seraph (Holy Relic).
   */
  spawnHolyRelicBurst(centerX, centerY, viewWidth = 398, viewHeight = 224) {
    const weapPal = PALETTES.WEAPONS;

    // Expanding celestial shockwave rings
    this.spawn({
      type: PARTICLE_TYPES.RING_WAVE,
      x: centerX,
      y: centerY,
      life: 0.45,
      size: 8,
      endSize: 150,
      color: '#ffffff',
      secondaryColor: weapPal.crossGoldShine
    });

    for (let i = 0; i < 28; i++) {
      const px = centerX + this.rng.range(-viewWidth * 0.48, viewWidth * 0.48);
      const py = centerY + this.rng.range(-viewHeight * 0.45, viewHeight * 0.45);
      this.spawn({
        type: PARTICLE_TYPES.HOLY_CROSS,
        x: px,
        y: py,
        vx: this.rng.range(-15, 15),
        vy: this.rng.range(-75, -30),
        life: this.rng.range(0.45, 0.9),
        size: this.rng.int(4, 7),
        color: i % 2 === 0 ? '#ffffff' : weapPal.crossGoldShine,
        secondaryColor: weapPal.enchantBright
      });
    }
  }

  /**
   * Spawns a crisp 16-bit floating pixel text or damage/bonus popup.
   */
  spawnFloatingText(x, y, text, color = PALETTES.UI.goldShine) {
    this.spawn({
      type: PARTICLE_TYPES.TEXT_POPUP,
      x,
      y,
      vx: 0,
      vy: -28,
      drag: 1.8,
      life: 0.75,
      color,
      text: String(text)
    });
  }

  // ==========================================================================
  // 4. SIMULATION UPDATE (60Hz Fixed Timestep)
  // ==========================================================================

  /**
   * Advances all active particles in the pool.
   *
   * @param {number} dt - Frame timestep in seconds
   * @param {object} level - Optional `WorldLevel` instance for floor/water collision
   */
  update(dt = 1 / 60, level = null) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    let alive = 0;

    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      p.age += clampedDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      alive++;
      p.prevX = p.x;
      p.prevY = p.y;

      // Apply gravity & linear acceleration
      if (p.gravityScale !== 0) {
        p.vy += GRAVITY * p.gravityScale * clampedDt;
      }
      p.vx += p.ax * clampedDt;
      p.vy += p.ay * clampedDt;

      // Apply air drag
      if (p.drag > 0) {
        const damp = Math.max(0, 1 - p.drag * clampedDt);
        p.vx *= damp;
        p.vy *= damp;
      }

      // Sinusoidal horizontal sway for embers and soul wisps
      let swayOffsetX = 0;
      if (p.swayAmp > 0) {
        swayOffsetX =
          Math.cos(p.age * p.swayFreq + p.swayPhase) * p.swayAmp * clampedDt;
      }

      p.x += p.vx * clampedDt + swayOffsetX;
      p.y += p.vy * clampedDt;
      p.rotation += p.vRot * clampedDt;

      // Optional terrain bounce for bones, stone rubble, glass shards, and armour pieces
      if (p.collideWorld && p.vy > 0 && level) {
        const hitSolid =
          typeof level.isSolidAtPixel === 'function'
            ? level.isSolidAtPixel(p.x, p.y)
            : typeof level.getCollisionAtPixel === 'function'
            ? (level.getCollisionAtPixel(p.x, p.y) &
                (COLLISION_FLAGS.SOLID | COLLISION_FLAGS.ONE_WAY)) !==
              0
            : false;

        if (hitSolid) {
          p.y = p.prevY;
          if (p.bounce > 0 && Math.abs(p.vy) > 28) {
            p.vy = -p.vy * p.bounce;
            p.vx *= 0.72;
            p.vRot *= 0.7;
          } else {
            p.vy = 0;
            p.vx *= 0.5;
            p.vRot = 0;
          }
        }
      }
    }

    this.activeCount = alive;
  }

  // ==========================================================================
  // 5. 16-BIT PIXEL-PERFECT PARTICLE RENDERER
  // ==========================================================================

  /**
   * Renders all active particles visible in the camera viewport.
   *
   * @param {CanvasRenderingContext2D} ctx - Target 2D framebuffer context
   * @param {Camera} camera - Active `Camera` instance
   * @param {SpriteAtlas} atlas - Optional `SpriteAtlas` for sprite-backed debris/flames
   * @param {string} layerFilter - 'ALL', 'BG', or 'FG'
   */
  render(ctx, camera, atlas = null, layerFilter = 'ALL') {
    if (!ctx || this.activeCount === 0) return;

    const camX = camera ? camera.x : 0;
    const camY = camera ? camera.y : 0;
    const viewW = camera ? camera.viewWidth : 400;
    const viewH = camera ? camera.viewHeight : 224;

    ctx.save();

    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      if (layerFilter !== 'ALL' && p.layer !== layerFilter) continue;

      const sx = Math.round(p.x - camX);
      const sy = Math.round(p.y - camY);

      // Viewport culling with margin
      if (sx < -32 || sx > viewW + 32 || sy < -32 || sy > viewH + 32) {
        continue;
      }

      const t = clamp(p.age / p.life, 0, 1);
      const alpha = p.fadeOut ? clamp(p.alpha * (1 - t * t), 0, 1) : p.alpha;
      if (alpha <= 0.02) continue;

      ctx.globalAlpha = alpha;

      switch (p.type) {
        case PARTICLE_TYPES.HIT_FLASH:
          this._renderHitFlash(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.SPARK:
          this._renderSpark(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.BLOOD:
        case PARTICLE_TYPES.WATER_DROP:
          this._renderDroplet(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.BONE:
        case PARTICLE_TYPES.STONE:
        case PARTICLE_TYPES.ARMOUR_PIECE:
          this._renderDebrisPiece(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.GLASS_SHARD:
          this._renderGlassShard(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.FLAME_PILLAR:
          this._renderFlamePillar(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.EMBER:
          this._renderEmber(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.SOUL_WISP:
          this._renderSoulWisp(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.DUST:
          this._renderDust(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.RAIN_SPLASH:
          this._renderRainSplash(ctx, p, sx, sy, t, atlas);
          break;

        case PARTICLE_TYPES.HOLY_CROSS:
          this._renderHolyCross(ctx, p, sx, sy, t);
          break;

        case PARTICLE_TYPES.RING_WAVE:
          this._renderRingWave(ctx, p, sx, sy, t);
          break;

        case PARTICLE_TYPES.TEXT_POPUP:
          drawText(ctx, p.text, sx, sy, {
            font: 'small',
            align: 'center',
            color: p.color,
            shadow: PALETTES.VOID_BLACK
          });
          break;

        default: {
          const sz = Math.max(1, Math.round(lerp(p.size, p.endSize, t)));
          ctx.fillStyle = p.color;
          ctx.fillRect(sx - (sz >> 1), sy - (sz >> 1), sz, sz);
          break;
        }
      }
    }

    ctx.restore();
  }

  _renderHitFlash(ctx, p, sx, sy, t, atlas) {
    if (atlas && atlas.particles && atlas.particles.hitSparks) {
      const frames = atlas.particles.hitSparks;
      const idx = Math.min(frames.length - 1, Math.floor(t * frames.length));
      const spr = frames[idx];
      if (spr && spr.canvas) {
        ctx.drawImage(
          spr.canvas,
          Math.round(sx - spr.width * 0.5),
          Math.round(sy - spr.height * 0.5)
        );
        return;
      }
    }

    const r = Math.max(2, Math.round(p.size * (1 - t * 0.5)));
    ctx.fillStyle = p.secondaryColor || p.color;
    ctx.fillRect(sx - r, sy - 1, r * 2 + 1, 3);
    ctx.fillRect(sx - 1, sy - r, 3, r * 2 + 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - 2, sy - 2, 5, 5);
  }

  _renderSpark(ctx, p, sx, sy, t, atlas) {
    if (atlas && atlas.particles && atlas.particles.starSparks) {
      const sparks = atlas.particles.starSparks;
      const idx = Math.min(sparks.length - 1, Math.floor(t * sparks.length));
      const spr = sparks[idx];
      if (spr && spr.canvas) {
        ctx.drawImage(spr.canvas, sx - 5, sy - 5);
        return;
      }
    }

    const r = Math.max(1, Math.round(p.size * (1 - t * 0.5)));
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - r, sy, r * 2 + 1, 1);
    ctx.fillRect(sx, sy - r, 1, r * 2 + 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx, sy, 1, 1);
  }

  _renderDroplet(ctx, p, sx, sy, t, atlas) {
    if (p.type === PARTICLE_TYPES.BLOOD && atlas && atlas.particles && atlas.particles.bloodDrops) {
      const drops = atlas.particles.bloodDrops;
      const spr = drops[p.variant % drops.length];
      if (spr && spr.canvas) {
        ctx.drawImage(spr.canvas, sx - 3, sy - 3);
        return;
      }
    }

    const sz = Math.max(1, p.size);
    if (p.outlineColor) {
      ctx.fillStyle = p.outlineColor;
      ctx.fillRect(sx - 1, sy - 1, sz + 2, sz + 2);
    }
    ctx.fillStyle = p.color;
    ctx.fillRect(sx, sy, sz, sz);
  }

  _renderDebrisPiece(ctx, p, sx, sy, t, atlas) {
    const debrisSet = atlas && atlas.debris ? atlas.debris : null;
    const spr = debrisSet && p.spriteKey ? debrisSet[p.spriteKey] : null;

    if (spr && spr.canvas) {
      ctx.save();
      ctx.translate(sx, sy);
      // Quantize rotation to 8 crisp 16-bit angles (45-degree steps) for authentic retro feel
      const quantAngle = Math.round(p.rotation / (Math.PI * 0.25)) * (Math.PI * 0.25);
      ctx.rotate(quantAngle);
      ctx.drawImage(
        spr.canvas,
        Math.round(-spr.width * 0.5),
        Math.round(-spr.height * 0.5)
      );
      ctx.restore();
      return;
    }

    // Crisp pixel-art fallback chunk
    const sz = Math.max(2, p.size);
    const half = sz >> 1;
    ctx.fillStyle = p.outlineColor || PALETTES.VOID_BLACK;
    ctx.fillRect(sx - half - 1, sy - half - 1, sz + 2, sz + 2);
    ctx.fillStyle = p.secondaryColor || p.color;
    ctx.fillRect(sx - half, sy - half, sz, sz);
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - half, sy - half, sz - 1, Math.max(1, sz - 2));
  }

  _renderGlassShard(ctx, p, sx, sy, t, atlas) {
    if (atlas && atlas.particles && atlas.particles.glassShards) {
      const shards = atlas.particles.glassShards;
      const spr = shards[p.variant % shards.length];
      if (spr && spr.canvas) {
        ctx.save();
        ctx.translate(sx, sy);
        const quantAngle = Math.round(p.rotation / (Math.PI * 0.25)) * (Math.PI * 0.25);
        ctx.rotate(quantAngle);
        ctx.drawImage(spr.canvas, -6, -6);
        ctx.restore();
        return;
      }
    }

    const sz = p.size;
    ctx.fillStyle = p.outlineColor;
    ctx.fillRect(sx - 3, sy - 3, sz + 2, sz + 2);
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - 2, sy - 2, sz, sz);
    if (((Math.floor(p.age * 20) + p.variant) & 3) === 0) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx - 1, sy - 1, 2, 2);
    }
  }

  _renderFlamePillar(ctx, p, sx, sy, t, atlas) {
    if (atlas && atlas.weapons) {
      const frames = p.isHoly
        ? atlas.weapons.holyFlameFrames
        : atlas.weapons.crimsonFlameFrames;
      if (frames && frames.length > 0) {
        const idx = Math.floor(p.age * 16) % frames.length;
        const spr = frames[idx];
        if (spr && spr.canvas) {
          ctx.drawImage(
            spr.canvas,
            Math.round(sx - spr.width * 0.5),
            Math.round(sy - spr.height * 0.5)
          );
          return;
        }
      }
    }

    const h = Math.max(4, Math.round(16 * (1 - t * 0.5)));
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - 3, sy - h, 6, h);
    ctx.fillStyle = p.secondaryColor || '#ffffff';
    ctx.fillRect(sx - 1, sy - h + 2, 2, h - 2);
  }

  _renderEmber(ctx, p, sx, sy, t, atlas) {
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(sx - 1, sy - 1, p.size + 2, p.size + 2);
    ctx.fillStyle = (Math.floor(p.age * 24) & 1) === 0 ? p.color : '#ffffff';
    ctx.fillRect(sx, sy, p.size, p.size);
  }

  _renderSoulWisp(ctx, p, sx, sy, t, atlas) {
    if (atlas && atlas.particles && atlas.particles.soulWisps) {
      const wisps = atlas.particles.soulWisps;
      const spr = wisps[Math.floor(p.age * 12) & 1];
      if (spr && spr.canvas) {
        ctx.drawImage(spr.canvas, sx - 4, sy - 5);
        return;
      }
    }

    ctx.fillStyle = p.secondaryColor || p.color;
    ctx.fillRect(sx - 2, sy - 2, 5, 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - 1, sy - 1, 3, 3);
  }

  _renderDust(ctx, p, sx, sy, t, atlas) {
    if (atlas && atlas.particles && atlas.particles.dustPuffs) {
      const puffs = atlas.particles.dustPuffs;
      const idx = Math.min(puffs.length - 1, Math.floor(t * puffs.length));
      const spr = puffs[idx];
      if (spr && spr.canvas) {
        ctx.drawImage(spr.canvas, sx - 4, sy - 4);
        return;
      }
    }

    const r = Math.max(1, Math.round(lerp(p.size, p.endSize, t)));
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
  }

  _renderRainSplash(ctx, p, sx, sy, t, atlas) {
    if (atlas && atlas.particles && atlas.particles.rainSplashes) {
      const splashes = atlas.particles.rainSplashes;
      const idx = Math.min(splashes.length - 1, Math.floor(t * splashes.length));
      const spr = splashes[idx];
      if (spr && spr.canvas) {
        ctx.drawImage(spr.canvas, sx - 4, sy - 5);
        return;
      }
    }

    ctx.fillStyle = p.color;
    ctx.fillRect(sx - 2, sy - 2, 1, 2);
    ctx.fillRect(sx + 2, sy - 2, 1, 2);
  }

  _renderHolyCross(ctx, p, sx, sy, t) {
    const r = Math.max(2, Math.round(p.size * (1 - t * 0.35)));
    ctx.fillStyle = p.secondaryColor || '#80d0ff';
    ctx.fillRect(sx - r - 1, sy - 1, r * 2 + 3, 3);
    ctx.fillRect(sx - 1, sy - r - 1, 3, r * 2 + 3);
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - r, sy, r * 2 + 1, 1);
    ctx.fillRect(sx, sy - r, 1, r * 2 + 1);
  }

  _renderRingWave(ctx, p, sx, sy, t) {
    const radius = Math.max(2, Math.round(lerp(p.size, p.endSize, t)));
    ctx.strokeStyle = (Math.floor(p.age * 30) & 1) === 0 ? p.color : p.secondaryColor || p.color;
    ctx.lineWidth = t < 0.5 ? 2 : 1;
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, TWO_PI);
    ctx.stroke();
  }
}