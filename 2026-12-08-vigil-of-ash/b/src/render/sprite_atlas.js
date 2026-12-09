/**
 * Central Procedural 16-bit Pixel-Art Sprite Atlas & Frame Registry.
 *
 * On boot, invokes all procedural pixel-art generators:
 *   - Hunter Valerius Vance (all 8-directional whip poses, walk, jump, crouch, stairs, grapple)
 *   - Enchanted Morningstar Chain Whip, Sub-weapons, Pixel Fire, and Relics
 *   - Undead Enemies (Ossuary Skeletons, Vesper Blood-Gargoyles, Catacomb Giant Spiders)
 *   - Castle Enemies (Spectral Knights, Towering Possessed Armour, Bone Pillars, Chandeliers)
 *   - Stage Boss: Arch-Prelate Malakor, The Sanguine Seraph (Phase 1, Phase 2, Wings, Rose Window)
 *   - Interactive Gothic Props, Level Gimmicks, Candles, and Pickups
 *   - 16x16 Gothic Tilesets, Animated Water, and Large Architectural Set-Piece Stamps
 *   - Multi-Layer Parallax Backdrops and the Winged Gothic Title Crest
 *   - Pooled Particle Sprites (Sparks, Blood Drops, Bone Shards, Rain Splashes, Embers, Wisps)
 *
 * Caches pre-flipped and hit-flashed (white, crimson, and holy-relic) variants for 60 FPS rendering.
 */

import { PALETTES } from '../data/palettes.js';
import { PixelSurface } from './pixel_surface.js';
import { buildHunterSprites, HUNTER_ANIMS } from './sprites_hunter.js';
import { buildWeaponSprites, renderChainWhip } from './sprites_weapons.js';
import { buildUndeadEnemySprites, UNDEAD_ANIMS } from './sprites_enemies_undead.js';
import { buildCastleEnemySprites, CASTLE_ENEMY_ANIMS } from './sprites_enemies_castle.js';
import { buildBossSprites, BOSS_ANIMS } from './sprites_boss.js';
import { buildPropSprites } from './sprites_props.js';
import { buildTilesets } from './tileset_generator.js';
import { buildParallaxLayers, renderTitleLogo } from './parallax_generator.js';

const STAMP_ALIASES = {
  GOTHIC_ARCHWAY: 'GRAVEYARD_MAUSOLEUM_ARCH',
  TUDOR_GABLE: 'VILLAGE_GABLE_HOUSE',
  GRAVESTONE_CROSS: 'GRAVEYARD_MAUSOLEUM_ARCH',
  DEAD_OAK_TREE: 'GNARLED_GALLOWS_TREE',
  GARGOYLE_PEDESTAL: 'GARGOYLE_PEDESTAL_STATUE',
  KNIGHT_STATUE: 'TOWERING_KNIGHT_STATUE',
  CHAMBER_GEAR_LARGE: 'CLOCKWORK_ASTROLABE_GEAR',
  CRYPT_AQUEDUCT_ARCH: 'CRYPT_SKULL_ALCOVE'
};

export class SpriteAtlas {
  constructor(palettes = PALETTES) {
    this.palettes = palettes;

    // 1. Build Hunter Sprites
    this.hunter = buildHunterSprites(palettes);

    // 2. Build Weapons, Subweapons, HUD Icons & Projectiles
    this.weapons = buildWeaponSprites(palettes);

    // 3. Build Undead & Castle Enemy Sprites
    this.undead = buildUndeadEnemySprites(palettes);
    this.castleEnemies = buildCastleEnemySprites(palettes);

    // Unified enemy lookup table by enemy type key
    this.enemies = {
      SKELETON: this.undead.SKELETON,
      GARGOYLE: this.undead.GARGOYLE,
      GIANT_SPIDER: this.undead.GIANT_SPIDER,
      SPECTRAL_KNIGHT: this.castleEnemies.SPECTRAL_KNIGHT,
      POSSESSED_ARMOUR: this.castleEnemies.POSSESSED_ARMOUR,
      BONE_PILLAR: this.castleEnemies.BONE_PILLAR,
      HAUNTED_CHANDELIER: this.castleEnemies.HAUNTED_CHANDELIER
    };

    // Unified enemy animation table
    this.enemyAnims = {
      ...UNDEAD_ANIMS,
      ...CASTLE_ENEMY_ANIMS
    };

    // Unified debris sprites for enemy/object destruction
    this.debris = {
      ...this.undead.debris,
      ...this.castleEnemies.debris,
      rib: this.undead.debris.ribcage,
      breastplate: this.castleEnemies.debris.cuirass,
      shield: this.castleEnemies.debris.shieldShard,
      swordBlade: this.castleEnemies.debris.halberdBlade,
      spiderLeg: this.undead.debris.femur
    };

    // 4. Build Towering Boss Sprites (Arch-Prelate Malakor)
    this.boss = buildBossSprites(palettes);
    if (this.boss && this.boss.stainedGlassWindow && !this.boss.roseWindow) {
      this.boss.roseWindow = {
        intact: this.boss.stainedGlassWindow,
        shattered: buildShatteredRoseWindowFrame(this.boss.stainedGlassWindow, palettes)
      };
    }

    // 5. Build Interactive Props, Level Gimmicks & Pickups
    this.props = buildPropSprites(palettes);

    // 6. Build 16x16 Tilesets, Animated Water & Architectural Stamps
    this.tilesets = buildTilesets(palettes);

    // 7. Build Multi-Layer Parallax Backdrops & Title Crest
    this.parallax = buildParallaxLayers(palettes);
    this.titleCrest = this.parallax.titleCrest;

    // 8. Build Particle Sprites (Sparks, Blood, Embers, Rain Splash, Water Drops, Soul Wisps)
    this.particles = buildParticleSprites(palettes);

    // Custom dynamic flash cache for arbitrary surfaces
    this._customFlashCache = new WeakMap();
  }

  /**
   * Retrieves a Hunter sprite frame for the given frameId (or animation state + timer),
   * facing direction (+1 right, -1 left), and hit-flash state.
   */
  getHunterFrame(frameIdOrAnim, facing = 1, flash = false, animTime = 0) {
    let frameId = frameIdOrAnim;
    if (HUNTER_ANIMS[frameIdOrAnim]) {
      const anim = HUNTER_ANIMS[frameIdOrAnim];
      const count = anim.frames.length;
      const idx = anim.loop
        ? Math.floor(animTime / anim.frameDuration) % count
        : Math.min(count - 1, Math.floor(animTime / anim.frameDuration));
      frameId = anim.frames[Math.max(0, idx)];
    }
    return this.hunter.getFrame(frameId, facing, flash);
  }

  getHunterSprite(frameIdOrAnim, facing = 1, flash = false, animTime = 0) {
    return this.getHunterFrame(frameIdOrAnim, facing, flash, animTime);
  }

  /**
   * Retrieves an Enemy sprite frame by enemyType ('SKELETON', 'GARGOYLE', 'GIANT_SPIDER',
   * 'SPECTRAL_KNIGHT', 'POSSESSED_ARMOUR', 'BONE_PILLAR', 'HAUNTED_CHANDELIER'),
   * frameId or animName, facing direction (+1 right, -1 left), and hit-flash state.
   */
  getEnemyFrame(enemyType, frameIdOrAnim, facing = -1, flash = false, animTime = 0) {
    const enemySet = this.enemies[enemyType] || this.enemies.SKELETON;
    const typeAnims = this.enemyAnims[enemyType];

    let frameId = frameIdOrAnim;
    if (typeAnims && typeAnims[frameIdOrAnim]) {
      const anim = typeAnims[frameIdOrAnim];
      const count = anim.frames.length;
      const idx = anim.loop
        ? Math.floor(animTime / anim.frameDuration) % count
        : Math.min(count - 1, Math.floor(animTime / anim.frameDuration));
      frameId = anim.frames[Math.max(0, idx)];
    }
    return enemySet.getFrame(frameId, facing, flash);
  }

  getEnemySprite(enemyType, frameIdOrAnim, facing = -1, flash = false, animTime = 0) {
    return this.getEnemyFrame(enemyType, frameIdOrAnim, facing, flash, animTime);
  }

  /**
   * Retrieves a Boss sprite frame for Arch-Prelate Malakor by frameId or BOSS_ANIMS key.
   */
  getBossFrame(frameIdOrAnim, facing = -1, flash = false, holyFlash = false, animTime = 0) {
    let frameId = frameIdOrAnim;
    if (BOSS_ANIMS[frameIdOrAnim]) {
      const anim = BOSS_ANIMS[frameIdOrAnim];
      const count = anim.frames.length;
      const idx = anim.loop
        ? Math.floor(animTime / anim.frameDuration) % count
        : Math.min(count - 1, Math.floor(animTime / anim.frameDuration));
      frameId = anim.frames[Math.max(0, idx)];
    }
    return this.boss.getFrame(frameId, facing, flash, holyFlash);
  }

  getBossSprite(frameIdOrAnim, facing = -1, flash = false, holyFlash = false, animTime = 0) {
    return this.getBossFrame(frameIdOrAnim, facing, flash, holyFlash, animTime);
  }

  /**
   * Retrieves a Sub-Weapon or Enemy Projectile sprite frame.
   */
  getProjectileFrame(projType, facing = 1, time = 0) {
    const w = this.weapons;
    switch (projType) {
      case 'DAGGER':
        return facing >= 0 ? w.dagger.right : w.dagger.left;
      case 'AXE': {
        const idx = Math.floor(time * 20) % w.axeFrames.length;
        return w.axeFrames[(idx + w.axeFrames.length) % w.axeFrames.length];
      }
      case 'HOLY_WATER':
      case 'HOLY_WATER_VIAL':
      case 'VIAL': {
        const idx = Math.floor(time * 12) % w.vialFrames.length;
        return w.vialFrames[(idx + w.vialFrames.length) % w.vialFrames.length];
      }
      case 'HOLY_FLAME': {
        const idx = Math.floor(time * 16) % w.holyFlameFrames.length;
        return w.holyFlameFrames[(idx + w.holyFlameFrames.length) % w.holyFlameFrames.length];
      }
      case 'CRIMSON_FLAME': {
        const idx = Math.floor(time * 16) % w.crimsonFlameFrames.length;
        return w.crimsonFlameFrames[(idx + w.crimsonFlameFrames.length) % w.crimsonFlameFrames.length];
      }
      case 'CROSS': {
        const idx = Math.floor(time * 22) % w.crossFrames.length;
        return w.crossFrames[(idx + w.crossFrames.length) % w.crossFrames.length];
      }
      case 'HOLY_RELIC':
      case 'HOLY_RELIC_BURST': {
        const idx = Math.floor(time * 10) % w.relicFrames.length;
        return w.relicFrames[(idx + w.relicFrames.length) % w.relicFrames.length];
      }
      case 'BONE':
      case 'ENEMY_BONE': {
        const frames = w.enemyProjectiles.boneFrames;
        const idx = Math.floor(time * 16) % frames.length;
        return frames[(idx + frames.length) % frames.length];
      }
      case 'FIREBALL':
      case 'ENEMY_FIREBALL': {
        const frames = w.enemyProjectiles.fireballFrames;
        const idx = Math.floor(time * 14) % frames.length;
        return frames[(idx + frames.length) % frames.length];
      }
      case 'SPIDER_ACID':
      case 'ENEMY_VENOM': {
        const frames = w.enemyProjectiles.acidFrames;
        const idx = Math.floor(time * 14) % frames.length;
        return frames[(idx + frames.length) % frames.length];
      }
      case 'BLOOD_ORB': {
        const frames = this.boss.projectiles.bloodOrbFrames;
        const idx = Math.floor(time * 12) % frames.length;
        return frames[(idx + frames.length) % frames.length];
      }
      case 'BLOOD_PILLAR': {
        const frames = this.boss.projectiles.bloodPillarFrames;
        const idx = Math.floor(time * 16) % frames.length;
        return frames[(idx + frames.length) % frames.length];
      }
      case 'SERAPH_METEOR': {
        const frames = this.boss.projectiles.meteorFrames;
        const idx = Math.floor(time * 16) % frames.length;
        return frames[(idx + frames.length) % frames.length];
      }
      case 'SCYTHE_WAVE':
      case 'ENEMY_SPECTRAL_WAVE': {
        const frames = this.boss.projectiles.scytheWaveFrames;
        const idx = Math.floor(time * 14) % frames.length;
        return frames[(idx + frames.length) % frames.length];
      }
      default:
        return w.dagger.right;
    }
  }

  /**
   * Alias for `getProjectileFrame` used by `ProjectileManager`.
   */
  getProjectileSprite(projType, facing = 1, time = 0) {
    return this.getProjectileFrame(projType, facing, time);
  }

  /**
   * Retrieves a Pickup sprite frame ('SMALL_HEART', 'LARGE_HEART', 'WALL_MEAT',
   * 'GOLD_ROSARY', 'SUBWEAPON_ORB', 'BOSS_ORB').
   */
  getPickupFrame(pickupType, subweaponType = 'AXE', time = 0) {
    const p = this.props.pickups;
    if (pickupType === 'SMALL_HEART') {
      return p.SMALL_HEART[Math.floor(time * 6) & 1];
    }
    if (pickupType === 'LARGE_HEART') {
      return p.LARGE_HEART[Math.floor(time * 5) & 1];
    }
    if (pickupType === 'WALL_MEAT') {
      return p.WALL_MEAT;
    }
    if (pickupType === 'GOLD_ROSARY') {
      return p.GOLD_ROSARY[Math.floor(time * 6) & 1];
    }
    if (pickupType === 'SUBWEAPON_ORB') {
      const subKey = typeof subweaponType === 'string' ? subweaponType : 'AXE';
      return p.SUBWEAPON_ORBS[subKey] || p.SUBWEAPON_ORBS.AXE;
    }
    if (pickupType === 'BOSS_ORB' || pickupType === 'STAGE_CLEAR_ORB') {
      return p.BOSS_ORB[Math.floor(time * 10) & 3];
    }
    return p.LARGE_HEART[0];
  }

  /**
   * Alias for `getPickupFrame` used by `PickupManager.render`.
   * Supports both `(pickupType, subweaponType, time)` and `(pickupType, time, subweaponType)`.
   */
  getPickupSprite(pickupType, arg2 = 'AXE', arg3 = 0) {
    if (typeof arg2 === 'number' && (typeof arg3 === 'string' || arg3 === undefined)) {
      return this.getPickupFrame(pickupType, arg3 || 'AXE', arg2);
    }
    return this.getPickupFrame(pickupType, arg2 || 'AXE', typeof arg3 === 'number' ? arg3 : 0);
  }

  /**
   * Retrieves an interactive Prop or Level Gimmick sprite frame.
   */
  getPropFrame(propType, time = 0, state = 0) {
    const pr = this.props;
    switch (propType) {
      case 'WALL_SCONCE':
        return pr.wallSconceFrames[Math.floor(time * 9) & 3];
      case 'TALL_CANDELABRA':
        return pr.candelabraFrames[Math.floor(time * 10) & 3];
      case 'GRAPPLE_RING':
        return state ? pr.grappleRing.active : pr.grappleRing.idle;
      case 'SWINGING_CHANDELIER':
        return pr.swingingChandelierFrames[Math.floor(time * 8) & 3];
      case 'CHANDELIER_CHAIN':
        return pr.chandelierChainLink;
      case 'CRUMBLING_BRIDGE':
        if (state >= 2) return pr.crumblingBridge.breaking;
        if (state === 1) return pr.crumblingBridge.cracked;
        return pr.crumblingBridge.intact;
      case 'MOVING_STAIR_TREAD':
        return pr.movingStairTread;
      case 'BREAKABLE_BLOCK':
        return state ? pr.breakableBlock.damaged : pr.breakableBlock.intact;
      case 'SPIKE_TRAP':
        return pr.spikeTrap;
      default:
        return pr.wallSconceFrames[0];
    }
  }

  getPropSprite(propType, time = 0, state = 0) {
    return this.getPropFrame(propType, time, state);
  }

  /**
   * Retrieves a 16x16 terrain/background tile sprite by numeric ID or symbolic key.
   */
  getTile(idOrKey, time = 0) {
    return this.tilesets.getTile(idOrKey, time);
  }

  /**
   * Alias for `getTile` used by `WorldLevel` tilemap renderers.
   */
  getTileSurface(idOrKey, time = 0) {
    return this.tilesets.getTile(idOrKey, time);
  }

  /**
   * Retrieves a large Gothic Architectural Stamp by key (supporting canonical and zone alias keys).
   */
  getStamp(stampKey) {
    const resolvedKey = STAMP_ALIASES[stampKey] || stampKey;
    return this.tilesets.getStamp(resolvedKey) || this.tilesets.getStamp(stampKey);
  }

  /**
   * Retrieves a HUD Sub-Weapon Icon (16x16) by subweapon ID.
   */
  getSubweaponIcon(subweaponId) {
    return this.weapons.icons[subweaponId] || this.weapons.icons.AXE;
  }

  /**
   * Renders the Hunter's Enchanted Morningstar Whip in any mode.
   */
  renderWhip(ctx, hunter, whipState, camera) {
    renderChainWhip(ctx, hunter, whipState, camera);
  }

  /**
   * Renders the Title Screen Gothic Logo Crest.
   */
  renderTitle(ctx, width, height, time) {
    renderTitleLogo(ctx, width, height, time, this);
  }
}

/**
 * Factory function that constructs and returns the master SpriteAtlas instance.
 */
export function createSpriteAtlas(palettes = PALETTES) {
  return new SpriteAtlas(palettes);
}

/**
 * Builds the shattered Cathedral Rose Window frame (hollowed central rose revealing the Blood-Eclipse Moon).
 */
function buildShatteredRoseWindowFrame(intactWindow, palettes) {
  const s = intactWindow.surface.clone();
  const glassPal = palettes.STAINED_GLASS || PALETTES.STAINED_GLASS;
  const cx = 48;
  const roseY = 46;

  // Clear the central rose glass so the Blood-Eclipse Moon shines through the jagged lead frame
  for (let py = 0; py < s.height; py++) {
    for (let px = 0; px < s.width; px++) {
      const dist = Math.hypot(px - cx, py - roseY);
      if (dist < 26) {
        s.clearPixel(px, py);
      } else if (dist < 29 && ((px + py) & 1) === 0) {
        s.setPixel(px, py, glassPal.rubyBright);
      }
    }
  }
  s.flush();
  return {
    id: 'boss_stained_glass_shattered',
    canvas: s.canvas,
    surface: s,
    width: s.width,
    height: s.height
  };
}

// ============================================================================
// PARTICLE SPRITE BUILDERS (Sparks, Blood, Dust, Rain Splashes, Wisps)
// ============================================================================

function buildParticleSprites(palettes) {
  const weapPal = palettes.WEAPONS || PALETTES.WEAPONS;
  const propPal = palettes.PROPS || PALETTES.PROPS;
  const paraPal = palettes.PARALLAX || PALETTES.PARALLAX;
  const castlePal = palettes.CASTLE_FOES || PALETTES.CASTLE_FOES;

  const wrap = (s) => {
    s.flush();
    return { canvas: s.canvas, surface: s, width: s.width, height: s.height };
  };

  // 1. Star Impact Sparks (3 sizes)
  const starSparks = [0, 1, 2].map((i) => {
    const s = new PixelSurface(10, 10);
    const r = 4 - i;
    s.hline(5 - r, 5 + r, 5, '#ffffff');
    s.vline(5, 5 - r, 5 + r, '#ffffff');
    if (r >= 3) {
      s.fillRect(4, 4, 3, 3, weapPal.enchantBright);
      s.setPixel(5, 5, '#ffffff');
    }
    return wrap(s);
  });

  // 2. Crimson Blood Droplets (3 sizes)
  const bloodDrops = [0, 1, 2].map((i) => {
    const s = new PixelSurface(6, 6);
    const r = Math.max(1, 2 - Math.floor(i * 0.5));
    s.fillCircle(3, 3, r, propPal.heartDark);
    s.setPixel(3, 3, propPal.heartBright);
    if (i === 0) s.setPixel(2, 2, propPal.heartShine);
    return wrap(s);
  });

  // 3. Rain Ground Splash (3 frames)
  const rainSplashes = [0, 1, 2].map((f) => {
    const s = new PixelSurface(8, 6);
    if (f === 0) {
      s.setPixel(3, 4, paraPal.cryptWaterFoam);
      s.setPixel(4, 4, '#ffffff');
    } else if (f === 1) {
      s.line(3, 4, 1, 2, paraPal.cryptWaterFoam, 1);
      s.line(4, 4, 6, 2, paraPal.cryptWaterFoam, 1);
    } else {
      s.setPixel(0, 3, paraPal.cryptWaterSurface);
      s.setPixel(7, 3, paraPal.cryptWaterSurface);
    }
    return wrap(s);
  });

  // 4. Rising Flame Embers (3 colors)
  const embers = [weapPal.flameWhite, weapPal.flameYellow, weapPal.flameOrange].map((col) => {
    const s = new PixelSurface(4, 4);
    s.fillRect(1, 1, 2, 2, col);
    return wrap(s);
  });

  // 5. Spectral Cyan Soul Wisps (2 frames)
  const soulWisps = [0, 1].map((f) => {
    const s = new PixelSurface(8, 10);
    s.fillCircle(4, 6, 3, castlePal.wraithMid);
    s.fillCircle(4, 6, 2, castlePal.wraithGlow);
    s.vline(4 + (f ? 1 : -1), 1, 5, castlePal.wraithGlow);
    s.setPixel(4, 6, '#ffffff');
    return wrap(s);
  });

  // 6. Stone Dust Puffs (3 dissipating frames)
  const dustPuffs = [3, 2, 1].map((r) => {
    const s = new PixelSurface(8, 8);
    s.fillCircle(4, 4, r, palettes.TILES.stoneMid);
    s.setPixel(3, 3, palettes.TILES.stoneLight);
    return wrap(s);
  });

  return {
    starSparks,
    bloodDrops,
    rainSplashes,
    embers,
    soulWisps,
    dustPuffs,
    hitSparks: buildWeaponSprites(palettes).hitSparks,
    glassShards: buildBossSprites(palettes).glassShards
  };
}