/**
 * Procedural 16-bit Pixel-Art Tileset & Architectural Stamp Generator.
 *
 * Constructs all 16x16 terrain/background tiles (including 4-frame animated flowing
 * crypt water and shimmering cathedral elements) plus large 32x32 to 48x64 handcrafted
 * gothic architectural stamps:
 *   - Moonlit cobblestones, Tudor timber facades, and pitched slate roofs
 *   - Haunted forest moss, gnarled dead-oak bark, roots, and wrought-iron grave fences
 *   - Cathedral ashlar masonry, fluted pillars, Corinthian capitals, and diagonal stairs
 *   - Stained-glass lancet windows (Ruby Seraph & Sapphire Eclipse), towering knight statues
 *   - Clockwork bronze/stone machinery blocks & astrolabe gears for the Rotating Chamber
 *   - Subterranean skull-packed ossuary walls, brick aqueducts, and animated water
 *   - Sanctum obsidian-and-gold marble with royal crimson altar carpets.
 */

import {
  PixelSurface,
  applyOutline,
  ditherRect,
  ditherGradientRect,
  drawAshlarStoneBlock,
  drawGothicArch,
  drawWoodGrainRect
} from './pixel_surface.js';
import { PALETTES, lerpColor } from '../data/palettes.js';
import { TILE_SIZE, COLLISION_FLAGS } from '../data/constants.js';
import { PI, TWO_PI, hash2D } from '../utils/math.js';

/**
 * Master dictionary of 16x16 tile definitions.
 * Indexed both by symbolic key (`TILE_TYPES.CASTLE_ASHLAR_TOP`) and numeric `id` (0..40).
 */
export const TILE_TYPES = {
  EMPTY: {
    id: 0,
    key: 'EMPTY',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: false
  },

  // --- Zone 1: Abandoned Village & Haunted Gallows Forest ---
  VILLAGE_COBBLE_TOP: {
    id: 1,
    key: 'VILLAGE_COBBLE_TOP',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  VILLAGE_EARTH_DEEP: {
    id: 2,
    key: 'VILLAGE_EARTH_DEEP',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  VILLAGE_TIMBER_WALL: {
    id: 3,
    key: 'VILLAGE_TIMBER_WALL',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  VILLAGE_SLATE_ROOF_L: {
    id: 4,
    key: 'VILLAGE_SLATE_ROOF_L',
    collision: COLLISION_FLAGS.ONE_WAY,
    solid: false,
    oneWay: true,
    bg: false
  },
  VILLAGE_SLATE_ROOF_R: {
    id: 5,
    key: 'VILLAGE_SLATE_ROOF_R',
    collision: COLLISION_FLAGS.ONE_WAY,
    solid: false,
    oneWay: true,
    bg: false
  },
  VILLAGE_BRICK_CHIMNEY: {
    id: 6,
    key: 'VILLAGE_BRICK_CHIMNEY',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  FOREST_MOSS_GROUND: {
    id: 7,
    key: 'FOREST_MOSS_GROUND',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  FOREST_ROOT_EARTH: {
    id: 8,
    key: 'FOREST_ROOT_EARTH',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  FOREST_GNARLED_BARK: {
    id: 9,
    key: 'FOREST_GNARLED_BARK',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  FOREST_BRANCH_PLATFORM: {
    id: 10,
    key: 'FOREST_BRANCH_PLATFORM',
    collision: COLLISION_FLAGS.ONE_WAY,
    solid: false,
    oneWay: true,
    bg: false
  },
  IRON_FENCE_BG: {
    id: 11,
    key: 'IRON_FENCE_BG',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  GRAVESTONE_BG: {
    id: 12,
    key: 'GRAVESTONE_BG',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },

  // --- Zone 2: Grand Nave of Castle Morvath ---
  CASTLE_ASHLAR_TOP: {
    id: 13,
    key: 'CASTLE_ASHLAR_TOP',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  CASTLE_ASHLAR_SOLID: {
    id: 14,
    key: 'CASTLE_ASHLAR_SOLID',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  CASTLE_ASHLAR_CRACKED: {
    id: 15,
    key: 'CASTLE_ASHLAR_CRACKED',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  CASTLE_BG_WALL: {
    id: 16,
    key: 'CASTLE_BG_WALL',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  CASTLE_BG_ARCH_TOP: {
    id: 17,
    key: 'CASTLE_BG_ARCH_TOP',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  CASTLE_BG_PILLAR_SHAFT: {
    id: 18,
    key: 'CASTLE_BG_PILLAR_SHAFT',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  CASTLE_BG_PILLAR_CAPITAL: {
    id: 19,
    key: 'CASTLE_BG_PILLAR_CAPITAL',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  CASTLE_BG_PILLAR_BASE: {
    id: 20,
    key: 'CASTLE_BG_PILLAR_BASE',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  CASTLE_LEDGE_ONEWAY: {
    id: 21,
    key: 'CASTLE_LEDGE_ONEWAY',
    collision: COLLISION_FLAGS.ONE_WAY,
    solid: false,
    oneWay: true,
    bg: false
  },
  CASTLE_GOLD_TRIM_BLOCK: {
    id: 22,
    key: 'CASTLE_GOLD_TRIM_BLOCK',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  STAIR_UP_RIGHT: {
    id: 23,
    key: 'STAIR_UP_RIGHT',
    collision: COLLISION_FLAGS.STAIR_UP_RIGHT,
    solid: false,
    stair: 'UP_RIGHT',
    bg: false
  },
  STAIR_UP_LEFT: {
    id: 24,
    key: 'STAIR_UP_LEFT',
    collision: COLLISION_FLAGS.STAIR_UP_LEFT,
    solid: false,
    stair: 'UP_LEFT',
    bg: false
  },
  SPIKES_UP: {
    id: 25,
    key: 'SPIKES_UP',
    collision: COLLISION_FLAGS.HAZARD_SPIKES,
    solid: false,
    hazard: true,
    bg: false
  },
  SPIKES_DOWN: {
    id: 26,
    key: 'SPIKES_DOWN',
    collision: COLLISION_FLAGS.HAZARD_SPIKES,
    solid: false,
    hazard: true,
    bg: false
  },

  // --- Zone 3: Clockwork Rotating Chamber & Flooded Crypt ---
  CHAMBER_GEAR_STONE: {
    id: 27,
    key: 'CHAMBER_GEAR_STONE',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  CHAMBER_BRONZE_PLATE: {
    id: 28,
    key: 'CHAMBER_BRONZE_PLATE',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  CHAMBER_BG_GEAR_TEETH: {
    id: 29,
    key: 'CHAMBER_BG_GEAR_TEETH',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  SECRET_CRACKED_WALL: {
    id: 30,
    key: 'SECRET_CRACKED_WALL',
    collision: COLLISION_FLAGS.SOLID | COLLISION_FLAGS.SECRET_WALL,
    solid: true,
    secret: true,
    bg: false
  },
  CRYPT_MOSS_STONE: {
    id: 31,
    key: 'CRYPT_MOSS_STONE',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  CRYPT_OSSUARY_WALL: {
    id: 32,
    key: 'CRYPT_OSSUARY_WALL',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  CRYPT_ARCH_AQUEDUCT: {
    id: 33,
    key: 'CRYPT_ARCH_AQUEDUCT',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  },
  CRYPT_GRATE_PLATFORM: {
    id: 34,
    key: 'CRYPT_GRATE_PLATFORM',
    collision: COLLISION_FLAGS.ONE_WAY,
    solid: false,
    oneWay: true,
    bg: false
  },
  WATER_SURFACE: {
    id: 35,
    key: 'WATER_SURFACE',
    collision: COLLISION_FLAGS.WATER,
    solid: false,
    water: true,
    animated: true,
    bg: false
  },
  WATER_DEEP: {
    id: 36,
    key: 'WATER_DEEP',
    collision: COLLISION_FLAGS.WATER,
    solid: false,
    water: true,
    animated: true,
    bg: false
  },

  // --- Zone 4: Sanctum of the Sanguine Seraph ---
  SANCTUM_MARBLE_TOP: {
    id: 37,
    key: 'SANCTUM_MARBLE_TOP',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  SANCTUM_MARBLE_SOLID: {
    id: 38,
    key: 'SANCTUM_MARBLE_SOLID',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  SANCTUM_CARPET_TOP: {
    id: 39,
    key: 'SANCTUM_CARPET_TOP',
    collision: COLLISION_FLAGS.SOLID,
    solid: true,
    bg: false
  },
  SANCTUM_BG_RIB_VAULT: {
    id: 40,
    key: 'SANCTUM_BG_RIB_VAULT',
    collision: COLLISION_FLAGS.NONE,
    solid: false,
    bg: true
  }
};

// Populate numeric ID lookup on TILE_TYPES as well
export const TILE_BY_ID = {};
for (const def of Object.values(TILE_TYPES)) {
  if (def && typeof def.id === 'number') {
    TILE_BY_ID[def.id] = def;
  }
}

/**
 * Generates all 16x16 tiles, animated water/shimmer tile frames, and large
 * gothic architectural set-piece stamps.
 */
export function buildTilesets(palettes = PALETTES) {
  const tilePal = palettes.TILES || PALETTES.TILES;
  const glassPal = palettes.STAINED_GLASS || PALETTES.STAINED_GLASS;
  const undeadPal = palettes.UNDEAD || PALETTES.UNDEAD;
  const paraPal = palettes.PARALLAX || PALETTES.PARALLAX;
  const bossPal = palettes.BOSS_MALAKOR || PALETTES.BOSS_MALAKOR;

  const byId = {};
  const byKey = {};

  const registerTile = (def, surfaceOrFrames) => {
    let entry;
    if (Array.isArray(surfaceOrFrames)) {
      const frames = surfaceOrFrames.map((s) => {
        s.flush();
        return { canvas: s.canvas, surface: s, width: s.width, height: s.height };
      });
      entry = {
        ...def,
        animated: true,
        frames,
        canvas: frames[0].canvas,
        surface: frames[0].surface,
        width: TILE_SIZE,
        height: TILE_SIZE
      };
    } else {
      surfaceOrFrames.flush();
      entry = {
        ...def,
        animated: false,
        frames: null,
        canvas: surfaceOrFrames.canvas,
        surface: surfaceOrFrames,
        width: TILE_SIZE,
        height: TILE_SIZE
      };
    }
    byId[def.id] = entry;
    byKey[def.key] = entry;
  };

  // 0. EMPTY
  registerTile(TILE_TYPES.EMPTY, new PixelSurface(TILE_SIZE, TILE_SIZE));

  // 1-12: Village & Haunted Forest Tiles
  registerTile(TILE_TYPES.VILLAGE_COBBLE_TOP, buildVillageCobbleTop(tilePal));
  registerTile(TILE_TYPES.VILLAGE_EARTH_DEEP, buildVillageEarthDeep(tilePal));
  registerTile(TILE_TYPES.VILLAGE_TIMBER_WALL, buildVillageTimberWall(tilePal));
  registerTile(TILE_TYPES.VILLAGE_SLATE_ROOF_L, buildSlateRoofTile(tilePal, false));
  registerTile(TILE_TYPES.VILLAGE_SLATE_ROOF_R, buildSlateRoofTile(tilePal, true));
  registerTile(TILE_TYPES.VILLAGE_BRICK_CHIMNEY, buildBrickMasonryTile(tilePal));
  registerTile(TILE_TYPES.FOREST_MOSS_GROUND, buildForestMossGround(tilePal));
  registerTile(TILE_TYPES.FOREST_ROOT_EARTH, buildForestRootEarth(tilePal));
  registerTile(TILE_TYPES.FOREST_GNARLED_BARK, buildForestGnarledBark(tilePal));
  registerTile(TILE_TYPES.FOREST_BRANCH_PLATFORM, buildForestBranchPlatform(tilePal));
  registerTile(TILE_TYPES.IRON_FENCE_BG, buildIronFenceTile(tilePal));
  registerTile(TILE_TYPES.GRAVESTONE_BG, buildGravestoneTile(tilePal));

  // 13-26: Castle Nave Tiles
  registerTile(TILE_TYPES.CASTLE_ASHLAR_TOP, buildCastleAshlarTop(tilePal));
  registerTile(TILE_TYPES.CASTLE_ASHLAR_SOLID, buildCastleAshlarSolid(tilePal, false));
  registerTile(TILE_TYPES.CASTLE_ASHLAR_CRACKED, buildCastleAshlarSolid(tilePal, true));
  registerTile(TILE_TYPES.CASTLE_BG_WALL, buildCastleBgWall(tilePal));
  registerTile(TILE_TYPES.CASTLE_BG_ARCH_TOP, buildCastleBgArchTop(tilePal));
  registerTile(TILE_TYPES.CASTLE_BG_PILLAR_SHAFT, buildCastlePillarShaft(tilePal));
  registerTile(TILE_TYPES.CASTLE_BG_PILLAR_CAPITAL, buildCastlePillarCapital(tilePal));
  registerTile(TILE_TYPES.CASTLE_BG_PILLAR_BASE, buildCastlePillarBase(tilePal));
  registerTile(TILE_TYPES.CASTLE_LEDGE_ONEWAY, buildCastleLedgeOneway(tilePal));
  registerTile(TILE_TYPES.CASTLE_GOLD_TRIM_BLOCK, buildCastleGoldTrimBlock(tilePal));
  registerTile(TILE_TYPES.STAIR_UP_RIGHT, buildDiagonalStairTile(tilePal, false));
  registerTile(TILE_TYPES.STAIR_UP_LEFT, buildDiagonalStairTile(tilePal, true));
  registerTile(TILE_TYPES.SPIKES_UP, buildSpikesTile(tilePal, false));
  registerTile(TILE_TYPES.SPIKES_DOWN, buildSpikesTile(tilePal, true));

  // 27-36: Rotating Chamber & Sunken Crypt Tiles
  registerTile(TILE_TYPES.CHAMBER_GEAR_STONE, buildChamberGearStone(tilePal));
  registerTile(TILE_TYPES.CHAMBER_BRONZE_PLATE, buildChamberBronzePlate(tilePal));
  registerTile(TILE_TYPES.CHAMBER_BG_GEAR_TEETH, buildChamberBgGearTeeth(tilePal));
  registerTile(TILE_TYPES.SECRET_CRACKED_WALL, buildSecretCrackedWall(tilePal));
  registerTile(TILE_TYPES.CRYPT_MOSS_STONE, buildCryptMossStone(tilePal));
  registerTile(TILE_TYPES.CRYPT_OSSUARY_WALL, buildCryptOssuaryWall(tilePal, undeadPal));
  registerTile(TILE_TYPES.CRYPT_ARCH_AQUEDUCT, buildCryptArchAqueduct(tilePal));
  registerTile(TILE_TYPES.CRYPT_GRATE_PLATFORM, buildCryptGratePlatform(tilePal));

  // Animated 4-frame Flowing Crypt Water
  const waterSurfaceFrames = [];
  const waterDeepFrames = [];
  for (let f = 0; f < 4; f++) {
    waterSurfaceFrames.push(buildWaterSurfaceFrame(paraPal, f));
    waterDeepFrames.push(buildWaterDeepFrame(paraPal, f));
  }
  registerTile(TILE_TYPES.WATER_SURFACE, waterSurfaceFrames);
  registerTile(TILE_TYPES.WATER_DEEP, waterDeepFrames);

  // 37-40: Sanctum of the Sanguine Seraph Tiles
  registerTile(TILE_TYPES.SANCTUM_MARBLE_TOP, buildSanctumMarbleTop(tilePal, bossPal));
  registerTile(TILE_TYPES.SANCTUM_MARBLE_SOLID, buildSanctumMarbleSolid(tilePal, bossPal));
  registerTile(TILE_TYPES.SANCTUM_CARPET_TOP, buildSanctumCarpetTop(tilePal, bossPal));
  registerTile(TILE_TYPES.SANCTUM_BG_RIB_VAULT, buildSanctumBgRibVault(tilePal, bossPal));

  // Large Handcrafted Gothic Architectural Stamps (32x32 to 48x64)
  const stamps = {
    STAINED_GLASS_LANCET_RUBY: buildStainedGlassLancetStamp(glassPal, tilePal, 'RUBY'),
    STAINED_GLASS_LANCET_SAPPHIRE: buildStainedGlassLancetStamp(glassPal, tilePal, 'SAPPHIRE'),
    STAINED_GLASS_LANCET_EMERALD: buildStainedGlassLancetStamp(glassPal, tilePal, 'EMERALD'),
    TOWERING_KNIGHT_STATUE: buildToweringKnightStatueStamp(tilePal),
    GARGOYLE_PEDESTAL_STATUE: buildGargoylePedestalStatueStamp(tilePal, undeadPal),
    GNARLED_GALLOWS_TREE: buildGnarledGallowsTreeStamp(tilePal),
    VILLAGE_GABLE_HOUSE: buildVillageGableHouseStamp(tilePal, glassPal),
    GRAVEYARD_MAUSOLEUM_ARCH: buildMausoleumArchStamp(tilePal, undeadPal),
    CLOCKWORK_ASTROLABE_GEAR: buildClockworkAstrolabeStamp(tilePal),
    CRYPT_SKULL_ALCOVE: buildCryptSkullAlcoveStamp(tilePal, undeadPal, paraPal),
    SANCTUM_ALTAR_THRONE: buildSanctumAltarThroneStamp(tilePal, bossPal)
  };

  return {
    tileSize: TILE_SIZE,
    types: TILE_TYPES,
    byId,
    byKey,
    stamps,
    getTile(idOrKey, time = 0) {
      const entry = typeof idOrKey === 'number' ? byId[idOrKey] : byKey[idOrKey];
      if (!entry || entry.id === 0) return null;
      if (entry.animated && entry.frames && entry.frames.length > 0) {
        const frameIdx = Math.floor(time * 7) % entry.frames.length;
        return entry.frames[(frameIdx + entry.frames.length) % entry.frames.length];
      }
      return entry;
    },
    getTileDef(idOrKey) {
      return (typeof idOrKey === 'number' ? byId[idOrKey] : byKey[idOrKey]) || TILE_TYPES.EMPTY;
    },
    getStamp(key) {
      return stamps[key] || null;
    }
  };
}

function wrapStamp(id, surface) {
  surface.flush();
  return {
    id,
    canvas: surface.canvas,
    surface,
    width: surface.width,
    height: surface.height
  };
}

// ============================================================================
// ZONE 1 TILES: ABANDONED VILLAGE & HAUNTED GALLOWS FOREST
// ============================================================================

function buildVillageCobbleTop(tilePal) {
  const s = new PixelSurface(16, 16);
  s.fillRect(0, 0, 16, 16, tilePal.stoneAbyss);

  // Top row of rounded moonlit cobblestones
  const stones = [
    { x: 0, y: 1, w: 7, h: 6 },
    { x: 8, y: 1, w: 8, h: 6 },
    { x: 3, y: 8, w: 8, h: 7 },
    { x: 0, y: 8, w: 2, h: 7 },
    { x: 12, y: 8, w: 4, h: 7 }
  ];

  for (const st of stones) {
    s.fillRect(st.x, st.y, st.w, st.h, tilePal.stoneDark);
    s.hline(st.x + 1, st.x + st.w - 2, st.y, tilePal.stoneLight);
    s.hline(st.x + 1, st.x + st.w - 2, st.y + 1, tilePal.stoneMid);
    s.hline(st.x, st.x + st.w - 1, st.y + st.h - 1, tilePal.stoneDeep);
  }

  // Wet rain sheen specular pixels on top edge
  s.hline(1, 5, 0, tilePal.stoneHighlight);
  s.hline(9, 14, 0, tilePal.stoneHighlight);

  // Overgrown moss tufts between cobbles
  s.setPixel(7, 1, tilePal.mossMid);
  s.setPixel(7, 2, tilePal.mossLight);
  s.setPixel(2, 7, tilePal.mossMid);
  s.setPixel(11, 7, tilePal.mossDark);

  return s;
}

function buildVillageEarthDeep(tilePal) {
  const s = new PixelSurface(16, 16);
  s.fillRect(0, 0, 16, 16, tilePal.woodDeep);

  for (let py = 0; py < 16; py++) {
    for (let px = 0; px < 16; px++) {
      const n = hash2D(px, py, 211);
      if (n > 0.72) s.setPixel(px, py, tilePal.stoneDeep);
      else if (n > 0.45) s.setPixel(px, py, tilePal.woodDark);
      else if (n < 0.12) s.setPixel(px, py, tilePal.stoneAbyss);
    }
  }

  // Embedded fieldstone nodules
  s.fillCircle(4, 5, 2, tilePal.stoneDark);
  s.setPixel(4, 4, tilePal.stoneMid);
  s.fillCircle(12, 11, 3, tilePal.stoneDeep);
  s.hline(11, 13, 10, tilePal.stoneDark);

  return s;
}

function buildVillageTimberWall(tilePal) {
  const s = new PixelSurface(16, 16);
  // Weathered wattle-and-daub plaster infill
  s.fillRect(0, 0, 16, 16, tilePal.stoneDeep);
  ditherRect(s, 2, 2, 12, 12, tilePal.stoneDeep, tilePal.stoneDark, 'BAYER_25');

  // Heavy oak timber framing posts (left, top, and diagonal brace)
  drawWoodGrainRect(s, 0, 0, 4, 16, true, 301);
  drawWoodGrainRect(s, 4, 0, 12, 4, false, 302);
  s.line(4, 15, 15, 4, tilePal.woodDark, 3);
  s.line(4, 14, 14, 4, tilePal.woodMid, 1);

  return s;
}

function buildSlateRoofTile(tilePal, flipRight) {
  const s = new PixelSurface(16, 16);
  // Overlapping courses of midnight-blue slate shingles
  for (let row = 0; row < 4; row++) {
    const y0 = row * 4;
    const offset = (row & 1) * 4;
    s.fillRect(0, y0, 16, 4, tilePal.slateDeep);
    s.hline(0, 15, y0, tilePal.slateMid);
    s.hline(0, 15, y0 + 1, tilePal.slateDark);
    for (let x = offset; x < 16; x += 8) {
      s.vline(x, y0, y0 + 3, tilePal.stoneAbyss);
      s.setPixel(Math.min(15, x + 1), y0, tilePal.slateLight);
    }
  }

  // Top highlight along the walkable eave
  s.hline(0, 15, 0, tilePal.slateLight);
  if (flipRight) {
    return s.flipHorizontal();
  }
  return s;
}

function buildBrickMasonryTile(tilePal) {
  const s = new PixelSurface(16, 16);
  s.fillRect(0, 0, 16, 16, tilePal.stoneAbyss);

  for (let row = 0; row < 4; row++) {
    const y = row * 4;
    const shift = (row & 1) * 4;
    for (let col = -1; col < 3; col++) {
      const bx = col * 8 + shift;
      s.fillRect(bx + 1, y + 1, 7, 3, tilePal.brickMid);
      s.hline(bx + 1, bx + 7, y + 1, tilePal.brickLight);
      s.hline(bx + 1, bx + 7, y + 3, tilePal.brickDark);
    }
  }
  return s;
}

function buildForestMossGround(tilePal) {
  const s = new PixelSurface(16, 16);
  // Earth base
  s.fillRect(0, 4, 16, 12, tilePal.woodDeep);
  for (let py = 5; py < 16; py++) {
    for (let px = 0; px < 16; px++) {
      const n = hash2D(px, py, 419);
      if (n > 0.65) s.setPixel(px, py, tilePal.woodDark);
      else if (n < 0.2) s.setPixel(px, py, tilePal.stoneAbyss);
    }
  }

  // Lush dark emerald/midnight moss carpet draping over the top
  s.fillRect(0, 0, 16, 4, tilePal.mossDark);
  s.hline(0, 15, 0, tilePal.mossLight);
  s.hline(0, 15, 1, tilePal.mossMid);

  // Hanging moss tendrils & grass blades
  const tendrils = [2, 3, 1, 4, 2, 1, 3, 2, 4, 2, 1, 3, 2, 4, 1, 2];
  for (let x = 0; x < 16; x++) {
    const len = tendrils[x];
    s.vline(x, 2, 2 + len, tilePal.mossMid);
    s.setPixel(x, 3 + len, tilePal.mossDeep);
    if (x % 3 === 0) {
      s.setPixel(x, 0, '#6ca478');
    }
  }

  return s;
}

function buildForestRootEarth(tilePal) {
  const s = buildVillageEarthDeep(tilePal);
  // Gnarled roots snaking diagonally through the soil
  s.line(0, 2, 15, 11, tilePal.woodDark, 2);
  s.line(0, 1, 15, 10, tilePal.woodMid, 1);
  s.line(12, 0, 3, 15, tilePal.woodDark, 2);
  s.line(11, 0, 2, 15, tilePal.woodLight, 1);
  return s;
}

function buildForestGnarledBark(tilePal) {
  const s = new PixelSurface(16, 16);
  drawWoodGrainRect(s, 0, 0, 16, 16, true, 512);
  // Deep vertical bark crevices & mossy lichen patches
  s.vline(5, 0, 15, tilePal.woodDeep);
  s.vline(11, 0, 15, tilePal.woodDeep);
  s.fillRect(2, 6, 2, 4, tilePal.mossDark);
  s.setPixel(2, 6, tilePal.mossMid);
  return s;
}

function buildForestBranchPlatform(tilePal) {
  const s = new PixelSurface(16, 16);
  // Twisted horizontal deadwood limb (top 7 pixels solid visual)
  s.fillRect(0, 1, 16, 6, tilePal.woodDark);
  s.hline(0, 15, 1, tilePal.woodHighlight);
  s.hline(0, 15, 2, tilePal.woodLight);
  s.hline(0, 15, 3, tilePal.woodMid);
  s.hline(0, 15, 6, tilePal.woodDeep);

  // Moss & jagged bark knots
  s.hline(3, 7, 0, tilePal.mossMid);
  s.hline(11, 14, 0, tilePal.mossLight);
  s.line(5, 7, 8, 10, tilePal.woodDark, 1);
  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return s;
}

function buildIronFenceTile(tilePal) {
  const s = new PixelSurface(16, 16);
  // Horizontal wrought-iron rails
  s.hline(0, 15, 4, tilePal.ironGrateDark);
  s.hline(0, 15, 5, tilePal.ironGrateMid);
  s.hline(0, 15, 13, tilePal.ironGrateDark);
  s.hline(0, 15, 14, tilePal.ironGrateMid);

  // Vertical fleur-de-lis spear bars
  for (const bx of [3, 11]) {
    s.vline(bx, 2, 15, tilePal.ironGrateDark);
    s.vline(bx + 1, 2, 15, tilePal.ironGrateLight);
    // Spearhead finial
    s.fillPolygon(
      [
        [bx - 1, 3],
        [bx + 2, 3],
        [bx, 0]
      ],
      tilePal.ironGrateLight
    );
    s.setPixel(bx, 0, '#ffffff');
  }
  return s;
}

function buildGravestoneTile(tilePal) {
  const s = new PixelSurface(16, 16);
  // Rounded gothic headstone
  s.fillCircle(8, 6, 5, tilePal.stoneDark);
  s.fillRect(3, 6, 11, 10, tilePal.stoneDark);
  s.fillCircle(8, 6, 4, tilePal.stoneMid);
  s.fillRect(4, 6, 9, 9, tilePal.stoneMid);
  s.hline(5, 10, 2, tilePal.stoneLight);

  // Carved cross on headstone
  s.vline(8, 4, 11, tilePal.stoneAbyss);
  s.hline(6, 10, 6, tilePal.stoneAbyss);

  // Moss at base
  s.hline(2, 13, 15, tilePal.mossMid);
  s.hline(3, 12, 14, tilePal.mossDark);
  applyOutline(s, tilePal.stoneAbyss, false);
  return s;
}

// ============================================================================
// ZONE 2 TILES: GRAND NAVE OF CASTLE MORVATH
// ============================================================================

function buildCastleAshlarTop(tilePal) {
  const s = new PixelSurface(16, 16);
  // Top flagstone cornice slab (y = 0..4)
  drawAshlarStoneBlock(
    s,
    0,
    0,
    16,
    5,
    {
      mortar: tilePal.stoneAbyss,
      shadow: tilePal.stoneDeep,
      base: tilePal.stoneMid,
      mid: tilePal.stoneLight,
      light: tilePal.stoneHighlight,
      highlight: '#b0acd0'
    },
    101
  );

  // Two lower ashlar blocks (y = 5..15)
  drawAshlarStoneBlock(s, 0, 5, 8, 11, {}, 102);
  drawAshlarStoneBlock(s, 8, 5, 8, 11, {}, 103);
  return s;
}

function buildCastleAshlarSolid(tilePal, cracked) {
  const s = new PixelSurface(16, 16);
  // Two courses of offset cathedral ashlar masonry
  drawAshlarStoneBlock(s, 0, 0, 10, 8, {}, 201);
  drawAshlarStoneBlock(s, 10, 0, 6, 8, {}, 202);
  drawAshlarStoneBlock(s, 0, 8, 5, 8, {}, 203);
  drawAshlarStoneBlock(s, 5, 8, 11, 8, {}, 204);

  if (cracked) {
    s.line(3, 1, 7, 7, tilePal.stoneAbyss, 1);
    s.line(7, 7, 11, 13, tilePal.stoneAbyss, 1);
    s.line(7, 7, 4, 11, tilePal.stoneAbyss, 1);
    s.setPixel(8, 7, tilePal.stoneHighlight);
  }
  return s;
}

function buildCastleBgWall(tilePal) {
  const s = new PixelSurface(16, 16);
  const darkColors = {
    mortar: PALETTES.VOID_BLACK,
    shadow: tilePal.stoneAbyss,
    base: tilePal.stoneDeep,
    mid: tilePal.stoneDark,
    light: tilePal.stoneMid,
    highlight: tilePal.stoneLight
  };
  drawAshlarStoneBlock(s, 0, 0, 8, 8, darkColors, 601);
  drawAshlarStoneBlock(s, 8, 0, 8, 8, darkColors, 602);
  drawAshlarStoneBlock(s, 0, 8, 12, 8, darkColors, 603);
  drawAshlarStoneBlock(s, 12, 8, 4, 8, darkColors, 604);
  return s;
}

function buildCastleBgArchTop(tilePal) {
  const s = buildCastleBgWall(tilePal);
  drawGothicArch(s, 8, 1, 6, 15, {
    frameDark: tilePal.stoneAbyss,
    frameMid: tilePal.stoneDark,
    frameLight: tilePal.stoneMid,
    interior: PALETTES.VOID_BLACK
  });
  // Delicate gothic trefoil cusp inside arch apex
  s.setPixel(8, 3, tilePal.stoneMid);
  s.setPixel(5, 7, tilePal.stoneMid);
  s.setPixel(11, 7, tilePal.stoneMid);
  return s;
}

function buildCastlePillarShaft(tilePal) {
  const s = new PixelSurface(16, 16);
  // Recessed wall behind column
  s.fillRect(0, 0, 16, 16, tilePal.stoneAbyss);
  // Fluted cylindrical gothic column shaft (x = 2..13)
  s.fillRect(2, 0, 12, 16, tilePal.stoneDeep);
  s.fillRect(3, 0, 10, 16, tilePal.stoneDark);
  // Vertical flutes with specular stone ridges
  s.vline(4, 0, 15, tilePal.stoneMid);
  s.vline(6, 0, 15, tilePal.stoneLight);
  s.vline(7, 0, 15, tilePal.stoneHighlight);
  s.vline(9, 0, 15, tilePal.stoneMid);
  s.vline(11, 0, 15, tilePal.stoneDeep);
  // Horizontal drum mortar seam
  s.hline(2, 13, 8, tilePal.stoneAbyss);
  s.hline(3, 11, 9, tilePal.stoneLight);
  return s;
}

function buildCastlePillarCapital(tilePal) {
  const s = buildCastlePillarShaft(tilePal);
  // Stepped abacus slab at top
  s.fillRect(0, 0, 16, 4, tilePal.stoneDark);
  s.hline(0, 15, 0, tilePal.stoneHighlight);
  s.hline(1, 14, 1, tilePal.stoneLight);
  s.hline(0, 15, 3, tilePal.stoneAbyss);

  // Carved acanthus leaf volutes & gold necking ring
  s.fillPolygon(
    [
      [1, 4],
      [14, 4],
      [12, 11],
      [3, 11]
    ],
    tilePal.stoneMid
  );
  s.line(2, 5, 5, 10, tilePal.stoneHighlight, 1);
  s.line(13, 5, 10, 10, tilePal.stoneLight, 1);
  s.hline(2, 13, 12, tilePal.goldTrimLight);
  s.hline(2, 13, 13, tilePal.goldTrimDark);
  return s;
}

function buildCastlePillarBase(tilePal) {
  const s = buildCastlePillarShaft(tilePal);
  // Gold torus ring & stepped octagonal plinth base
  s.hline(2, 13, 7, tilePal.goldTrimLight);
  s.hline(2, 13, 8, tilePal.goldTrimDark);
  s.fillRect(1, 9, 14, 3, tilePal.stoneMid);
  s.hline(1, 14, 9, tilePal.stoneHighlight);
  s.fillRect(0, 12, 16, 4, tilePal.stoneDark);
  s.hline(0, 15, 12, tilePal.stoneLight);
  s.hline(0, 15, 15, tilePal.stoneAbyss);
  return s;
}

function buildCastleLedgeOneway(tilePal) {
  const s = new PixelSurface(16, 16);
  // Carved gothic corbel ledge (top 8 pixels)
  drawAshlarStoneBlock(
    s,
    0,
    0,
    16,
    6,
    {
      mortar: tilePal.stoneAbyss,
      shadow: tilePal.stoneDeep,
      base: tilePal.stoneMid,
      mid: tilePal.stoneLight,
      light: tilePal.stoneHighlight,
      highlight: '#ffffff'
    },
    701
  );
  // Decorative gilded molding & corbel brackets underneath
  s.hline(1, 14, 6, tilePal.goldTrimMid);
  s.fillPolygon(
    [
      [2, 7],
      [6, 7],
      [4, 12]
    ],
    tilePal.stoneDark
  );
  s.fillPolygon(
    [
      [10, 7],
      [14, 7],
      [12, 12]
    ],
    tilePal.stoneDark
  );
  return s;
}

function buildCastleGoldTrimBlock(tilePal) {
  const s = buildCastleAshlarSolid(tilePal, false);
  // Ornate gilded frieze band across top & bottom
  s.fillRect(0, 0, 16, 3, tilePal.goldTrimDark);
  s.hline(0, 15, 0, tilePal.goldTrimLight);
  s.hline(0, 15, 1, tilePal.goldTrimMid);
  for (let x = 2; x < 16; x += 4) {
    s.setPixel(x, 1, '#fff0a0');
  }
  return s;
}

function buildDiagonalStairTile(tilePal, ascendLeft) {
  const s = new PixelSurface(16, 16);
  // 4 carved stone steps rising 4px each across the 16x16 tile
  for (let step = 0; step < 4; step++) {
    const sx = step * 4;
    const sy = 12 - step * 4;
    // Step tread
    s.fillRect(sx, sy, 16 - sx, 4, tilePal.stoneMid);
    s.hline(sx, sx + 4, sy, tilePal.stoneHighlight);
    s.hline(sx, sx + 4, sy + 1, tilePal.stoneLight);
    // Support masonry below tread
    if (sy + 4 < 16) {
      s.fillRect(sx, sy + 4, 4, 16 - (sy + 4), tilePal.stoneDark);
      s.vline(sx, sy, 15, tilePal.stoneAbyss);
    }
  }
  if (ascendLeft) {
    return s.flipHorizontal();
  }
  return s;
}

function buildSpikesTile(tilePal, pointDown) {
  const s = new PixelSurface(16, 16);
  // Base iron bar
  s.fillRect(0, 13, 16, 3, tilePal.ironGrateDark);
  s.hline(0, 15, 13, tilePal.ironGrateLight);

  // Two razor-sharp iron spikes per 16x16 tile
  for (const cx of [4, 12]) {
    s.fillPolygon(
      [
        [cx - 3, 13],
        [cx + 3, 13],
        [cx, 1]
      ],
      tilePal.spikeShadow
    );
    s.fillPolygon(
      [
        [cx - 1, 13],
        [cx + 2, 13],
        [cx, 1]
      ],
      tilePal.spikeMid
    );
    s.line(cx, 1, cx + 1, 12, tilePal.spikeTip, 1);
    s.setPixel(cx, 1, '#ffffff');
    s.fillRect(cx - 1, 3, 2, 2, tilePal.bloodStain);
  }
  applyOutline(s, tilePal.stoneAbyss, false);
  if (pointDown) {
    return s.flipVertical();
  }
  return s;
}

// ============================================================================
// ZONE 3 TILES: CLOCKWORK ROTATING CHAMBER & FLOODED CRYPT
// ============================================================================

function buildChamberGearStone(tilePal) {
  const s = new PixelSurface(16, 16);
  drawAshlarStoneBlock(
    s,
    0,
    0,
    16,
    16,
    {
      mortar: tilePal.stoneAbyss,
      shadow: tilePal.slateDeep,
      base: tilePal.slateDark,
      mid: tilePal.slateMid,
      light: tilePal.slateLight,
      highlight: '#b0d0f0'
    },
    808
  );

  // Inset bronze astrolabe ring & cardinal rivets
  s.strokeCircle(8, 8, 5, tilePal.goldTrimDark);
  s.strokeCircle(8, 8, 4, tilePal.goldTrimLight);
  s.fillCircle(8, 8, 2, tilePal.ironGrateMid);
  s.setPixel(8, 8, '#fff0a0');
  for (const [rx, ry] of [
    [2, 2],
    [13, 2],
    [2, 13],
    [13, 13]
  ]) {
    s.setPixel(rx, ry, tilePal.goldTrimLight);
  }
  return s;
}

function buildChamberBronzePlate(tilePal) {
  const s = new PixelSurface(16, 16);
  s.fillRect(0, 0, 16, 16, tilePal.goldTrimDark);
  s.fillRect(1, 1, 14, 14, tilePal.goldTrimMid);
  s.hline(1, 14, 1, tilePal.goldTrimLight);
  s.vline(1, 1, 14, tilePal.goldTrimLight);
  s.strokeRect(0, 0, 16, 16, tilePal.stoneAbyss);

  // Diagonal iron reinforcement cross-brace & rivets
  s.line(2, 2, 13, 13, tilePal.goldTrimDark, 2);
  s.line(2, 13, 13, 2, tilePal.goldTrimDark, 2);
  s.fillCircle(8, 8, 2, tilePal.goldTrimLight);
  s.setPixel(8, 8, '#ffffff');
  return s;
}

function buildChamberBgGearTeeth(tilePal) {
  const s = buildCastleBgWall(tilePal);
  // Horizontal toothed rack & cogwheel recess in background
  s.fillRect(0, 5, 16, 6, tilePal.stoneAbyss);
  for (let x = 1; x < 16; x += 4) {
    s.fillRect(x, 6, 2, 4, tilePal.goldTrimDark);
    s.setPixel(x, 6, tilePal.goldTrimMid);
  }
  s.hline(0, 15, 4, tilePal.ironGrateMid);
  s.hline(0, 15, 11, tilePal.ironGrateDark);
  return s;
}

function buildSecretCrackedWall(tilePal) {
  const s = buildCastleAshlarSolid(tilePal, true);
  // Distinct mortar gaps & ancient chisel marks hinting at a false wall
  s.line(1, 4, 14, 9, tilePal.stoneAbyss, 2);
  s.line(9, 1, 5, 14, tilePal.stoneAbyss, 1);
  s.setPixel(8, 7, tilePal.goldTrimLight);
  return s;
}

function buildCryptMossStone(tilePal) {
  const s = buildCastleAshlarSolid(tilePal, false);
  // Damp catacomb moss & lichen creeping over the mortar joints
  ditherRect(s, 0, 0, 16, 5, tilePal.mossDark, null, 'BAYER_50');
  s.hline(0, 15, 0, tilePal.mossMid);
  s.hline(2, 7, 1, tilePal.mossLight);
  s.fillRect(4, 8, 5, 2, tilePal.mossDark);
  s.setPixel(5, 8, tilePal.mossMid);
  return s;
}

function buildCryptOssuaryWall(tilePal, undeadPal) {
  const s = new PixelSurface(16, 16);
  s.fillRect(0, 0, 16, 16, tilePal.stoneAbyss);

  // Two rows of tightly packed ancient skulls & femurs in the catacomb niche
  for (const [sx, sy] of [
    [4, 4],
    [12, 4],
    [8, 11],
    [1, 11],
    [15, 11]
  ]) {
    s.fillCircle(sx, sy, 3, undeadPal.boneDark);
    s.fillCircle(sx, sy - 1, 2, undeadPal.boneMid);
    s.setPixel(sx, sy - 2, undeadPal.boneLight);
    // Eye sockets
    s.setPixel(sx - 1, sy, tilePal.stoneAbyss);
    s.setPixel(sx + 1, sy, tilePal.stoneAbyss);
  }
  // Stacked femur ends between courses
  s.hline(0, 15, 7, undeadPal.boneShadow);
  s.hline(0, 15, 15, tilePal.stoneDeep);
  return s;
}

function buildCryptArchAqueduct(tilePal) {
  const s = buildBrickMasonryTile(tilePal);
  drawGothicArch(s, 8, 2, 5, 14, {
    frameDark: tilePal.brickDeep,
    frameMid: tilePal.brickMid,
    frameLight: tilePal.brickLight,
    interior: tilePal.stoneAbyss
  });
  // Iron grating bars inside aqueduct arch
  s.vline(6, 5, 15, tilePal.ironGrateDark);
  s.vline(10, 5, 15, tilePal.ironGrateDark);
  s.hline(4, 12, 10, tilePal.ironGrateDark);
  return s;
}

function buildCryptGratePlatform(tilePal) {
  const s = new PixelSurface(16, 16);
  // Walkable iron catwalk grating (top 6 pixels)
  s.fillRect(0, 0, 16, 6, tilePal.ironGrateDark);
  s.hline(0, 15, 0, tilePal.ironGrateLight);
  s.hline(0, 15, 1, tilePal.ironGrateMid);
  s.hline(0, 15, 5, tilePal.stoneAbyss);

  // Open diamond lattice holes in catwalk side girder
  for (let x = 2; x < 15; x += 4) {
    s.clearPixel(x, 3);
    s.setPixel(x + 1, 2, '#90a8c8');
  }
  return s;
}

function buildWaterSurfaceFrame(paraPal, frame) {
  const s = new PixelSurface(16, 16);
  // Deep water body below surface line
  s.fillRect(0, 3, 16, 13, paraPal.cryptWaterDeep);
  ditherRect(s, 0, 3, 16, 6, paraPal.cryptWaterMid, paraPal.cryptWaterDeep, 'BAYER_50');

  // Animated sinusoidal wave crest & shimmering moonlit foam
  const phase = (frame * TWO_PI) / 4;
  for (let x = 0; x < 16; x++) {
    const waveY = Math.round(2 + Math.sin((x / 16) * TWO_PI + phase) * 1.2);
    s.vline(x, waveY, 15, paraPal.cryptWaterMid);
    s.vline(x, waveY + 4, 15, paraPal.cryptWaterDeep);
    s.setPixel(x, waveY, paraPal.cryptWaterFoam);
    s.setPixel(x, waveY + 1, paraPal.cryptWaterSurface);
    if ((x + frame * 3) % 5 === 0) {
      s.setPixel(x, waveY, '#ffffff');
    }
  }

  // Subsurface caustic ripple lines
  const rippleX = (frame * 4) % 16;
  s.hline(rippleX, Math.min(15, rippleX + 5), 7, paraPal.cryptWaterSurface);
  s.hline((rippleX + 8) % 16, Math.min(15, ((rippleX + 8) % 16) + 4), 12, paraPal.cryptWaterSurface);
  return s;
}

function buildWaterDeepFrame(paraPal, frame) {
  const s = new PixelSurface(16, 16);
  s.fillRect(0, 0, 16, 16, paraPal.cryptWaterDeep);
  const shift = frame * 4;
  for (let py = 0; py < 16; py += 4) {
    const rx = (py * 3 + shift) % 16;
    s.hline(rx, Math.min(15, rx + 5), py + 1, paraPal.cryptWaterMid);
    s.setPixel((rx + 2) % 16, py + 1, paraPal.cryptWaterSurface);
  }
  return s;
}

// ============================================================================
// ZONE 4 TILES: SANCTUM OF THE SANGUINE SERAPH
// ============================================================================

function buildSanctumMarbleTop(tilePal, bossPal) {
  const s = buildSanctumMarbleSolid(tilePal, bossPal);
  // Polished gold & obsidian altar floor cornice
  s.fillRect(0, 0, 16, 4, bossPal.goldDark);
  s.hline(0, 15, 0, bossPal.goldSpecular);
  s.hline(0, 15, 1, bossPal.goldLight);
  s.hline(0, 15, 2, bossPal.goldMid);
  s.hline(0, 15, 4, PALETTES.VOID_BLACK);
  return s;
}

function buildSanctumMarbleSolid(tilePal, bossPal) {
  const s = new PixelSurface(16, 16);
  drawAshlarStoneBlock(
    s,
    0,
    0,
    16,
    16,
    {
      mortar: PALETTES.VOID_BLACK,
      shadow: bossPal.robeDeep,
      base: bossPal.robeDark,
      mid: bossPal.robeMid,
      light: bossPal.robeLight,
      highlight: bossPal.robeHighlight
    },
    909
  );
  // Crimson blood-marble veins running diagonally through the obsidian stone
  s.line(2, 13, 13, 3, bossPal.crimsonDark, 1);
  s.line(7, 8, 12, 12, bossPal.crimsonMid, 1);
  return s;
}

function buildSanctumCarpetTop(tilePal, bossPal) {
  const s = buildSanctumMarbleTop(tilePal, bossPal);
  // Royal crimson velvet altar runner with gold fringe on top of the marble
  s.fillRect(0, 0, 16, 3, bossPal.crimsonMid);
  s.hline(0, 15, 0, bossPal.crimsonBright);
  s.hline(0, 15, 3, bossPal.goldLight);
  for (let x = 1; x < 16; x += 3) {
    s.setPixel(x, 4, bossPal.goldSpecular);
  }
  return s;
}

function buildSanctumBgRibVault(tilePal, bossPal) {
  const s = new PixelSurface(16, 16);
  s.fillRect(0, 0, 16, 16, bossPal.robeDeep);
  // Diagonal gothic vaulting ribs meeting at a gilded boss
  s.line(0, 0, 15, 15, bossPal.robeMid, 3);
  s.line(0, 15, 15, 0, bossPal.robeMid, 3);
  s.line(0, 0, 15, 15, bossPal.goldDark, 1);
  s.line(0, 15, 15, 0, bossPal.goldDark, 1);
  s.fillCircle(8, 8, 3, bossPal.goldMid);
  s.fillCircle(8, 8, 2, bossPal.crimsonBright);
  s.setPixel(8, 8, bossPal.goldSpecular);
  return s;
}

// ============================================================================
// HANDCRAFTED GOTHIC ARCHITECTURAL STAMPS (32x32 to 48x64)
// ============================================================================

function buildStainedGlassLancetStamp(glassPal, tilePal, theme = 'RUBY') {
  const s = new PixelSurface(32, 64);
  const cx = 16;

  const cDark =
    theme === 'RUBY'
      ? glassPal.rubyDark
      : theme === 'SAPPHIRE'
      ? glassPal.sapphireDark
      : glassPal.emeraldDark;
  const cMid =
    theme === 'RUBY'
      ? glassPal.rubyMid
      : theme === 'SAPPHIRE'
      ? glassPal.sapphireMid
      : glassPal.emeraldMid;
  const cBright =
    theme === 'RUBY'
      ? glassPal.rubyBright
      : theme === 'SAPPHIRE'
      ? glassPal.sapphireBright
      : glassPal.emeraldBright;
  const cGlow =
    theme === 'RUBY'
      ? glassPal.rubyGlow
      : theme === 'SAPPHIRE'
      ? glassPal.sapphireGlow
      : glassPal.emeraldGlow;

  // Pointed Gothic Lancet Arch Stone Moulding & Stained-Glass Interior
  for (let py = 2; py < 62; py++) {
    let halfW = 13;
    if (py < 24) {
      const t = (py - 2) / 22;
      halfW = Math.round(13 * Math.pow(t, 0.72));
    }
    const lx = cx - halfW;
    const rx = cx + halfW;

    // Stone arch frame
    s.setPixel(lx - 2, py, tilePal.stoneAbyss);
    s.setPixel(lx - 1, py, tilePal.stoneLight);
    s.setPixel(rx + 1, py, tilePal.stoneMid);
    s.setPixel(rx + 2, py, tilePal.stoneAbyss);

    // Lead cames & jewel-toned glass fill
    if (rx >= lx) {
      s.hline(lx, rx, py, cDark);
      if (rx - lx >= 4) {
        s.hline(lx + 2, rx - 2, py, cMid);
      }
    }
  }

  // Diamond Lead Lattice & Glowing Jewel Panes
  for (let py = 22; py < 58; py += 8) {
    s.hline(4, 28, py, glassPal.leadLine);
    for (let px = 6; px < 26; px += 6) {
      s.fillRect(px, py + 2, 4, 5, (px + py) % 12 === 0 ? cBright : glassPal.amberMid);
      s.setPixel(px + 1, py + 3, cGlow);
    }
  }

  // Central Mullion & Rose Tracery Medallion at Lancet Apex
  s.vline(cx, 20, 60, glassPal.leadLine);
  s.fillCircle(cx, 17, 7, glassPal.leadLine);
  s.fillCircle(cx, 17, 5, glassPal.amberBright);
  s.fillCircle(cx, 17, 3, cGlow);
  s.setPixel(cx, 17, '#ffffff');

  // Window sill at bottom
  drawAshlarStoneBlock(s, 1, 59, 30, 5, {}, 951);
  return wrapStamp(`STAINED_GLASS_${theme}`, s);
}

function buildToweringKnightStatueStamp(tilePal) {
  const s = new PixelSurface(32, 64);
  const cx = 16;

  // Stepped Stone Plinth Pedestal (y = 48..63)
  drawAshlarStoneBlock(s, 2, 52, 28, 12, {}, 960);
  drawAshlarStoneBlock(s, 4, 47, 24, 6, {}, 961);

  // Carved Stone Guardian Knight (y = 6..47)
  // Flowing stone cloak
  s.fillPolygon(
    [
      [cx - 8, 16],
      [cx + 8, 16],
      [cx + 10, 46],
      [cx - 10, 46]
    ],
    tilePal.stoneDeep
  );
  // Armoured legs & greaves
  s.fillRect(cx - 5, 32, 4, 15, tilePal.stoneMid);
  s.fillRect(cx + 2, 32, 4, 15, tilePal.stoneMid);
  s.vline(cx - 4, 32, 46, tilePal.stoneLight);
  s.vline(cx + 3, 32, 46, tilePal.stoneHighlight);

  // Gothic breastplate & pauldrons
  s.fillRect(cx - 7, 16, 15, 16, tilePal.stoneMid);
  s.fillRect(cx - 5, 17, 11, 13, tilePal.stoneLight);
  s.fillCircle(cx - 8, 18, 3, tilePal.stoneLight);
  s.fillCircle(cx + 8, 18, 3, tilePal.stoneHighlight);

  // Barbute stone helmet bowed in solemn vigil
  s.fillRect(cx - 4, 7, 9, 9, tilePal.stoneMid);
  s.fillRect(cx - 3, 7, 7, 7, tilePal.stoneLight);
  s.hline(cx - 2, cx + 3, 7, tilePal.stoneHighlight);
  // T-visor shadow
  s.hline(cx - 2, cx + 2, 11, tilePal.stoneAbyss);
  s.vline(cx, 11, 14, tilePal.stoneAbyss);

  // Hands clasped over a planted Stone Greatsword
  s.fillRect(cx - 3, 21, 7, 4, tilePal.stoneHighlight);
  s.hline(cx - 6, cx + 6, 25, tilePal.stoneLight);
  s.vline(cx, 25, 46, tilePal.stoneHighlight);
  s.vline(cx - 1, 25, 46, tilePal.stoneMid);

  applyOutline(s, tilePal.stoneAbyss, false);
  return wrapStamp('TOWERING_KNIGHT_STATUE', s);
}

function buildGargoylePedestalStatueStamp(tilePal, undeadPal) {
  const s = new PixelSurface(32, 48);
  const cx = 16;

  // Fluted stone pedestal (y = 28..47)
  drawAshlarStoneBlock(s, 4, 28, 24, 20, {}, 970);
  s.vline(10, 31, 44, tilePal.stoneAbyss);
  s.vline(16, 31, 44, tilePal.stoneAbyss);
  s.vline(22, 31, 44, tilePal.stoneAbyss);

  // Crouching stone gargoyle with folded bat-wings (y = 4..28)
  s.fillPolygon(
    [
      [cx - 9, 12],
      [cx - 13, 4],
      [cx - 3, 10],
      [cx - 5, 27]
    ],
    tilePal.stoneDark
  );
  s.fillPolygon(
    [
      [cx + 9, 12],
      [cx + 13, 4],
      [cx + 3, 10],
      [cx + 5, 27]
    ],
    tilePal.stoneMid
  );
  s.line(cx + 3, 10, cx + 13, 4, tilePal.stoneHighlight, 1);

  // Gargoyle torso, talons & horned head
  s.fillEllipse(cx, 20, 6, 7, tilePal.stoneMid);
  s.fillRect(cx - 3, 9, 7, 6, tilePal.stoneLight);
  s.line(cx - 2, 9, cx - 6, 4, tilePal.stoneHighlight, 1);
  s.line(cx + 2, 9, cx + 6, 4, tilePal.stoneHighlight, 1);
  s.setPixel(cx - 1, 11, undeadPal.eyeGlowDark);
  s.setPixel(cx + 2, 11, undeadPal.eyeGlowDark);

  applyOutline(s, tilePal.stoneAbyss, false);
  return wrapStamp('GARGOYLE_PEDESTAL_STATUE', s);
}

function buildGnarledGallowsTreeStamp(tilePal) {
  const s = new PixelSurface(48, 64);
  const cx = 24;

  // Twisted roots & trunk
  s.fillPolygon(
    [
      [cx - 6, 22],
      [cx + 6, 22],
      [cx + 14, 62],
      [cx - 16, 62]
    ],
    tilePal.woodDark
  );
  s.fillPolygon(
    [
      [cx - 4, 22],
      [cx + 4, 22],
      [cx + 9, 62],
      [cx - 8, 62]
    ],
    tilePal.woodMid
  );
  // Hollow face-like knothole in trunk
  s.fillEllipse(cx, 38, 4, 6, tilePal.stoneAbyss);
  s.vline(cx + 4, 24, 58, tilePal.woodLight);

  // Reaching skeletal branches
  s.line(cx - 3, 24, 4, 8, tilePal.woodDark, 4);
  s.line(cx - 3, 23, 4, 7, tilePal.woodLight, 1);
  s.line(12, 14, 18, 4, tilePal.woodMid, 2);

  s.line(cx + 3, 24, 44, 10, tilePal.woodDark, 4);
  s.line(cx + 3, 23, 44, 9, tilePal.woodLight, 1);
  s.line(34, 16, 29, 5, tilePal.woodMid, 2);

  // Hanging iron lantern/chain on right bough
  s.vline(38, 14, 24, tilePal.ironGrateLight);
  s.fillRect(36, 24, 5, 6, tilePal.goldTrimMid);
  s.setPixel(38, 26, '#fff8c8');

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapStamp('GNARLED_GALLOWS_TREE', s);
}

function buildVillageGableHouseStamp(tilePal, glassPal) {
  const s = new PixelSurface(48, 64);
  const cx = 24;

  // Timber-framed house body (y = 24..63)
  s.fillRect(4, 24, 40, 40, tilePal.stoneDeep);
  drawWoodGrainRect(s, 4, 24, 4, 40, true, 710);
  drawWoodGrainRect(s, 40, 24, 4, 40, true, 711);
  drawWoodGrainRect(s, 4, 42, 40, 4, false, 712);

  // Steep Gothic Gable Roof (y = 2..26)
  s.fillPolygon(
    [
      [cx, 2],
      [46, 26],
      [2, 26]
    ],
    tilePal.slateDark
  );
  s.line(cx, 2, 2, 26, tilePal.woodLight, 3);
  s.line(cx, 2, 46, 26, tilePal.woodLight, 3);
  s.vline(cx, 2, 26, tilePal.woodMid);

  // Warm amber candlelit diamond-pane window in upper story
  s.fillRect(cx - 6, 28, 12, 12, glassPal.leadLine);
  s.fillRect(cx - 5, 29, 10, 10, glassPal.amberMid);
  s.fillRect(cx - 3, 31, 6, 6, glassPal.amberGlow);
  s.vline(cx, 28, 39, glassPal.leadLine);
  s.hline(cx - 6, cx + 5, 34, glassPal.leadLine);

  // Arched oak doorway at ground level
  drawGothicArch(s, cx, 47, 7, 17, {
    frameDark: tilePal.stoneAbyss,
    frameMid: tilePal.stoneMid,
    frameLight: tilePal.stoneLight,
    interior: tilePal.woodDeep
  });

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapStamp('VILLAGE_GABLE_HOUSE', s);
}

function buildMausoleumArchStamp(tilePal, undeadPal) {
  const s = new PixelSurface(32, 48);
  const cx = 16;

  drawAshlarStoneBlock(s, 2, 8, 28, 40, {}, 820);
  // Pediment roof
  s.fillPolygon(
    [
      [cx, 1],
      [31, 9],
      [1, 9]
    ],
    tilePal.stoneMid
  );
  s.line(cx, 1, 1, 9, tilePal.stoneHighlight, 1);

  drawGothicArch(s, cx, 16, 9, 32, {
    frameDark: tilePal.stoneAbyss,
    frameMid: tilePal.stoneMid,
    frameLight: tilePal.stoneHighlight,
    interior: PALETTES.VOID_BLACK
  });

  // Iron portcullis bars inside mausoleum
  for (let x = 9; x <= 23; x += 4) {
    s.vline(x, 20, 47, tilePal.ironGrateMid);
  }
  s.hline(7, 25, 28, tilePal.ironGrateLight);
  s.hline(7, 25, 38, tilePal.ironGrateMid);

  // Carved skull keystone at arch apex
  s.fillCircle(cx, 14, 3, undeadPal.boneLight);
  s.setPixel(cx - 1, 14, tilePal.stoneAbyss);
  s.setPixel(cx + 1, 14, tilePal.stoneAbyss);

  return wrapStamp('GRAVEYARD_MAUSOLEUM_ARCH', s);
}

function buildClockworkAstrolabeStamp(tilePal) {
  const s = new PixelSurface(48, 48);
  const cx = 24;
  const cy = 24;

  // 12 outer cogwheel teeth
  for (let i = 0; i < 12; i++) {
    const a = (i * TWO_PI) / 12;
    const tx = Math.round(cx + Math.cos(a) * 20);
    const ty = Math.round(cy + Math.sin(a) * 20);
    s.fillCircle(tx, ty, 3, tilePal.goldTrimMid);
    s.setPixel(tx - 1, ty - 1, tilePal.goldTrimLight);
  }

  // Concentric brass & iron gear rings
  s.strokeCircle(cx, cy, 18, tilePal.goldTrimDark);
  s.strokeCircle(cx, cy, 17, tilePal.goldTrimLight);
  s.strokeCircle(cx, cy, 16, tilePal.goldTrimMid);
  s.strokeCircle(cx, cy, 10, tilePal.ironGrateLight);

  // 6 spokes
  for (let i = 0; i < 6; i++) {
    const a = (i * TWO_PI) / 6;
    s.line(
      cx,
      cy,
      cx + Math.cos(a) * 16,
      cy + Math.sin(a) * 16,
      tilePal.goldTrimMid,
      2
    );
  }

  // Central hub
  s.fillCircle(cx, cy, 5, tilePal.ironGrateDark);
  s.fillCircle(cx, cy, 3, tilePal.goldTrimLight);
  s.setPixel(cx - 1, cy - 1, '#ffffff');

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapStamp('CLOCKWORK_ASTROLABE_GEAR', s);
}

function buildCryptSkullAlcoveStamp(tilePal, undeadPal, paraPal) {
  const s = new PixelSurface(32, 32);
  drawAshlarStoneBlock(s, 0, 0, 32, 32, {}, 880);
  drawGothicArch(s, 16, 4, 11, 26, {
    frameDark: tilePal.stoneAbyss,
    frameMid: tilePal.stoneDark,
    frameLight: tilePal.stoneMid,
    interior: tilePal.stoneAbyss
  });

  // Pyramid of ancient skulls inside the alcove
  const coords = [
    [10, 26],
    [16, 26],
    [22, 26],
    [13, 21],
    [19, 21],
    [16, 16]
  ];
  for (const [kx, ky] of coords) {
    s.fillCircle(kx, ky, 3, undeadPal.boneMid);
    s.setPixel(kx, ky - 1, undeadPal.boneHighlight);
    s.setPixel(kx - 1, ky, tilePal.stoneAbyss);
    s.setPixel(kx + 1, ky, tilePal.stoneAbyss);
  }
  // Trickling water drip at bottom
  s.vline(16, 28, 31, paraPal.cryptWaterFoam);
  return wrapStamp('CRYPT_SKULL_ALCOVE', s);
}

function buildSanctumAltarThroneStamp(tilePal, bossPal) {
  const s = new PixelSurface(48, 48);
  const cx = 24;

  // Stepped obsidian & gold sacrificial dais
  s.fillRect(2, 38, 44, 10, bossPal.robeDeep);
  s.hline(2, 45, 38, bossPal.goldLight);
  s.fillRect(8, 26, 32, 12, bossPal.crimsonDark);
  s.strokeRect(8, 26, 32, 12, bossPal.goldMid);
  s.hline(8, 39, 26, bossPal.goldSpecular);

  // Carved Golden Seraph Wings flanking the altar chalice
  for (const side of [-1, 1]) {
    s.fillPolygon(
      [
        [cx + side * 4, 24],
        [cx + side * 20, 8],
        [cx + side * 18, 22],
        [cx + side * 8, 26]
      ],
      bossPal.goldMid
    );
    s.line(cx + side * 4, 23, cx + side * 20, 8, bossPal.goldLight, 1);
  }

  // Sanguine Blood Chalice on altar center
  s.fillRect(cx - 3, 16, 7, 10, bossPal.goldLight);
  s.fillCircle(cx, 14, 4, bossPal.crimsonBright);
  s.setPixel(cx, 13, '#ffffff');

  applyOutline(s, bossPal.outline, false);
  return wrapStamp('SANCTUM_ALTAR_THRONE', s);
}