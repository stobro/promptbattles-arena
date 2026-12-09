/**
 * Handcrafted 16-bit Gothic Level Layout Definitions for All Interconnected Zones:
 *
 *   - Zone 1: VILLAGE_OUTSKIRTS (x: 0..1088, cols: 0..68)
 *       Sub-Act 1A (0-6s): Moonlit Carpathian Outskirts & Abandoned Village Entrance
 *       Sub-Act 1B (6-18s): Abandoned Village Square & Haunted Gallows Forest
 *   - Zone 2: CASTLE_NAVE (x: 1088..2176, cols: 68..136)
 *       Act 3 (18-30s): Great Cathedral Nave, Grapple-Ring Spike Pit, Swinging Chandelier
 *       Abyss, Crumbling Stone Viaduct, and Clockwork Moving Staircase with Possessed Armour.
 *   - Zone 3: ROTATING_CHAMBER_CRYPT (x: 2176..3200, cols: 136..200)
 *       Sub-Act 4A (30-37s): Affine Rotating Clockwork Chamber & Breakable False Wall Secret Room
 *       Sub-Act 4B (37-42s): Subterranean Flooded Ossuary Crypt & Giant Ceiling Spider Ambush
 *   - Zone 4: SERAPH_SANCTUM (x: 3200..3840, cols: 200..240)
 *       Act 5 (42-60s): High Altar Sanctum of Arch-Prelate Malakor, The Sanguine Seraph,
 *       with the shattering Cathedral Stained-Glass Rose Window and elevated choir ledges.
 *
 * The entire world forms a continuous 240x14 tile (3840x224 pixel) gothic tapestry
 * with zero loading screens, seamless camera zone bounds, diagonal staircases,
 * destructible candelabras, secret rooms, and choreographed enemy placements.
 */

import { TILE_SIZE, SCREEN_HEIGHT, COLLISION_FLAGS } from '../data/constants.js';
import { TILE_TYPES } from '../render/tileset_generator.js';

export const WORLD_WIDTH_TILES = 240;
export const WORLD_HEIGHT_TILES = 14; // 14 * 16 = 224px (exact internal vertical resolution)
export const WORLD_PIXEL_WIDTH = WORLD_WIDTH_TILES * TILE_SIZE; // 3840px
export const WORLD_PIXEL_HEIGHT = SCREEN_HEIGHT; // 224px

/**
 * Helper that safely resolves a tile's numeric ID from `TILE_TYPES` by key
 * (with fallback search and numeric fallback) so tilemaps stay 100% synchronized
 * with `src/render/tileset_generator.js`.
 */
function resolveTileId(primaryKey, alternateKey = null, fallbackId = 1) {
  if (TILE_TYPES && TILE_TYPES[primaryKey] && typeof TILE_TYPES[primaryKey].id === 'number') {
    return TILE_TYPES[primaryKey].id;
  }
  if (
    alternateKey &&
    TILE_TYPES &&
    TILE_TYPES[alternateKey] &&
    typeof TILE_TYPES[alternateKey].id === 'number'
  ) {
    return TILE_TYPES[alternateKey].id;
  }
  if (TILE_TYPES) {
    for (const k of Object.keys(TILE_TYPES)) {
      if (k.includes(primaryKey) && typeof TILE_TYPES[k].id === 'number') {
        return TILE_TYPES[k].id;
      }
    }
  }
  return fallbackId;
}

/**
 * Canonical resolved tile ID palette used to paint foreground, background, and collision grids.
 */
export const T = {
  EMPTY: 0,

  // Zone 1: Abandoned Village & Haunted Gallows Forest
  VILLAGE_COBBLE_TOP: resolveTileId('VILLAGE_COBBLE_TOP', null, 1),
  VILLAGE_EARTH_DEEP: resolveTileId('VILLAGE_EARTH_DEEP', 'VILLAGE_COBBLE_TOP', 2),
  VILLAGE_TIMBER_WALL: resolveTileId('VILLAGE_TIMBER_WALL', null, 3),
  VILLAGE_ROOF_SLATE: resolveTileId('VILLAGE_SLATE_ROOF_L', 'VILLAGE_TIMBER_WALL', 4),
  FOREST_MOSS_TOP: resolveTileId('FOREST_MOSS_GROUND', 'VILLAGE_COBBLE_TOP', 7),
  FOREST_SOIL_DEEP: resolveTileId('FOREST_ROOT_EARTH', 'VILLAGE_EARTH_DEEP', 8),
  FOREST_BARK: resolveTileId('FOREST_GNARLED_BARK', 'VILLAGE_TIMBER_WALL', 9),
  GRAVE_FENCE: resolveTileId('IRON_FENCE_BG', 'VILLAGE_TIMBER_WALL', 11),

  // Zone 2: Castle Morvath Great Cathedral Nave
  CASTLE_ASHLAR_TOP: resolveTileId('CASTLE_ASHLAR_TOP', 'VILLAGE_COBBLE_TOP', 13),
  CASTLE_ASHLAR_DEEP: resolveTileId('CASTLE_ASHLAR_SOLID', 'CASTLE_ASHLAR_TOP', 14),
  CASTLE_BG_WALL: resolveTileId('CASTLE_BG_WALL', null, 16),
  CASTLE_PILLAR_SHAFT: resolveTileId('CASTLE_BG_PILLAR_SHAFT', 'CASTLE_BG_WALL', 18),
  CASTLE_PILLAR_CAP: resolveTileId('CASTLE_BG_PILLAR_CAPITAL', 'CASTLE_BG_WALL', 19),
  CASTLE_ARCH_TOP: resolveTileId('CASTLE_BG_ARCH_TOP', 'CASTLE_BG_WALL', 17),
  CASTLE_LEDGE_ONEWAY: resolveTileId('CASTLE_LEDGE_ONEWAY', null, 21),
  STAIR_UP_RIGHT: resolveTileId('STAIR_UP_RIGHT', null, 23),
  STAIR_UP_LEFT: resolveTileId('STAIR_UP_LEFT', null, 24),
  SPIKES_UP: resolveTileId('SPIKES_UP', null, 25),

  // Zone 3A: Clockwork Affine Rotating Chamber
  CHAMBER_GEAR_STONE: resolveTileId('CHAMBER_GEAR_STONE', 'CASTLE_ASHLAR_TOP', 27),
  CHAMBER_BRONZE_TRIM: resolveTileId('CHAMBER_BRONZE_PLATE', 'CASTLE_ASHLAR_SOLID', 28),
  CHAMBER_BG_WALL: resolveTileId('CHAMBER_BG_GEAR_TEETH', 'CASTLE_BG_WALL', 29),
  SECRET_WALL_BLOCK: resolveTileId('SECRET_CRACKED_WALL', 'CASTLE_ASHLAR_CRACKED', 30),

  // Zone 3B: Subterranean Flooded Crypt
  CRYPT_FLAGSTONE_TOP: resolveTileId('CRYPT_MOSS_STONE', 'CASTLE_ASHLAR_TOP', 31),
  CRYPT_SKULL_WALL: resolveTileId('CRYPT_OSSUARY_WALL', 'CASTLE_BG_WALL', 32),
  CRYPT_BRICK_DEEP: resolveTileId('CRYPT_ARCH_AQUEDUCT', 'CASTLE_ASHLAR_SOLID', 33),
  CRYPT_WATER_SURFACE: resolveTileId('WATER_SURFACE', null, 35),
  CRYPT_WATER_DEEP: resolveTileId('WATER_DEEP', null, 36),

  // Zone 4: Sanctum of the Sanguine Seraph (Boss Arena)
  SANCTUM_CARPET_TOP: resolveTileId('SANCTUM_CARPET_TOP', 'SANCTUM_MARBLE_TOP', 39),
  SANCTUM_OBSIDIAN_DEEP: resolveTileId('SANCTUM_MARBLE_SOLID', 'CASTLE_ASHLAR_SOLID', 38),
  SANCTUM_BG_WALL: resolveTileId('SANCTUM_BG_RIB_VAULT', 'CASTLE_BG_WALL', 40),
  SANCTUM_GOLD_PILLAR: resolveTileId('CASTLE_GOLD_TRIM_BLOCK', 'CASTLE_BG_PILLAR_SHAFT', 22)
};

// ============================================================================
// SECRET ROOMS & HIDDEN ALCOVES
// ============================================================================

export const SECRET_ROOMS = [
  {
    id: 'SECRET_VILLAGE_CELLAR',
    name: 'Bellringer’s Reliquary Niche',
    zoneId: 'VILLAGE_OUTSKIRTS',
    // Hidden behind a cracked cemetery retaining wall at the edge of the Haunted Forest
    wallX: 704,
    wallY: 144,
    wallWidth: 16,
    wallHeight: 32,
    bounds: {
      x: 704,
      y: 128,
      width: 64,
      height: 48,
      minX: 704,
      minY: 128,
      maxX: 768,
      maxY: 176
    },
    tileBounds: {
      colStart: 44,
      colEnd: 48,
      rowStart: 8,
      rowEnd: 11
    },
    rewards: [
      { type: 'LARGE_HEART', x: 728, y: 162 },
      { type: 'SUBWEAPON_ORB', subweaponType: 'AXE', x: 748, y: 162 }
    ],
    discoveryText: 'ANCIENT RELIQUARY FOUND!'
  },
  {
    id: 'SECRET_CHAMBER_ALCOVE',
    name: 'Horologist’s Hidden Sanctuary',
    zoneId: 'ROTATING_CHAMBER_CRYPT',
    // Featured in Director Mode Act 4 (30-42s): false wall on the east side of the Rotating Chamber
    wallX: 2560,
    wallY: 144,
    wallWidth: 16,
    wallHeight: 32,
    bounds: {
      x: 2560,
      y: 128,
      width: 80,
      height: 48,
      minX: 2560,
      minY: 128,
      maxX: 2640,
      maxY: 176
    },
    tileBounds: {
      colStart: 160,
      colEnd: 165,
      rowStart: 8,
      rowEnd: 11
    },
    rewards: [
      { type: 'WALL_MEAT', x: 2588, y: 162 },
      { type: 'GOLD_ROSARY', x: 2616, y: 160 }
    ],
    discoveryText: 'SECRET SANCTUARY REVEALED!'
  }
];

// ============================================================================
// CHECKPOINTS FOR SEAMLESS PROGRESSION & RESPAWN
// ============================================================================

export const CHECKPOINTS = [
  {
    id: 'CP_OUTSKIRTS_START',
    zoneId: 'VILLAGE_OUTSKIRTS',
    x: 64,
    y: 142,
    facing: 1,
    caption: 'Forsaken Hamlet of Morvath'
  },
  {
    id: 'CP_HAUNTED_FOREST',
    zoneId: 'VILLAGE_OUTSKIRTS',
    x: 496,
    y: 142,
    facing: 1,
    caption: 'The Weeping Gallows Wood'
  },
  {
    id: 'CP_CASTLE_NAVE',
    zoneId: 'CASTLE_NAVE',
    x: 1120,
    y: 142,
    facing: 1,
    caption: 'Great Nave of the Sanguine Order'
  },
  {
    id: 'CP_NAVE_VIADUCT',
    zoneId: 'CASTLE_NAVE',
    x: 1560,
    y: 142,
    facing: 1,
    caption: 'Viaduct of the Iron Chandeliers'
  },
  {
    id: 'CP_ROTATING_CHAMBER',
    zoneId: 'ROTATING_CHAMBER_CRYPT',
    x: 2216,
    y: 142,
    facing: 1,
    caption: 'The Astral Clockwork Chamber'
  },
  {
    id: 'CP_FLOODED_CRYPT',
    zoneId: 'ROTATING_CHAMBER_CRYPT',
    x: 2672,
    y: 142,
    facing: 1,
    caption: 'Subterranean Ossuary Aqueduct'
  },
  {
    id: 'CP_SERAPH_SANCTUM',
    zoneId: 'SERAPH_SANCTUM',
    x: 3320,
    y: 142,
    facing: 1,
    caption: 'Sanctum of the Sanguine Seraph'
  }
];

// ============================================================================
// ZONE 1: VILLAGE_OUTSKIRTS (Moonlit Outskirts, Abandoned Village & Haunted Forest)
//         World X: 0 .. 1088 (Cols 0 .. 68)
// ============================================================================

const ZONE_1_VILLAGE_OUTSKIRTS = {
  id: 'VILLAGE_OUTSKIRTS',
  aliases: ['OUTSKIRTS', 'VILLAGE', 'HAUNTED_FOREST'],
  name: 'Forsaken Hamlet & Gallows Wood',
  title: 'Forsaken Hamlet & Gallows Wood',
  shortTitle: 'HAMLET',
  subtitle: 'Act I — Beneath the Blood-Moon Storm',
  musicTrack: 'ACCURSED_HAMLET',
  weatherProfile: 'STORM_RAIN',
  parallaxKey: 'VILLAGE_OUTSKIRTS',

  // World-space boundaries (both top-level and nested `.bounds` for camera & HUD)
  minX: 0,
  minY: 0,
  maxX: 1088,
  maxY: SCREEN_HEIGHT,
  bounds: {
    minX: 0,
    minY: 0,
    maxX: 1088,
    maxY: SCREEN_HEIGHT,
    x: 0,
    y: 0,
    width: 1088,
    height: SCREEN_HEIGHT
  },
  colStart: 0,
  colEnd: 68,
  playerSpawn: { x: 64, y: 142, facing: 1 },

  // Sub-regions for dynamic captions & atmosphere shifts
  subRegions: [
    {
      id: 'MOONLIT_OUTSKIRTS',
      minX: 0,
      maxX: 464,
      bounds: { minX: 0, minY: 0, maxX: 464, maxY: SCREEN_HEIGHT },
      name: 'Abandoned Village of Morvath',
      title: 'Abandoned Village of Morvath',
      shortTitle: 'HAMLET',
      musicTrack: 'OVERTURE_ECLIPSE'
    },
    {
      id: 'HAUNTED_FOREST',
      minX: 464,
      maxX: 1088,
      bounds: { minX: 464, minY: 0, maxX: 1088, maxY: SCREEN_HEIGHT },
      name: 'The Haunted Gallows Forest',
      title: 'The Haunted Gallows Forest',
      shortTitle: 'FOREST',
      musicTrack: 'ACCURSED_HAMLET'
    }
  ],

  // Walkable one-way timber & stone ruin ledges (in tile coordinates)
  platforms: [
    // Village balcony ledges
    { colStart: 15, colEnd: 19, row: 8, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true },
    { colStart: 24, colEnd: 29, row: 7, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true },
    // Forest ruin & cemetery crypt roof ledges
    { colStart: 35, colEnd: 40, row: 8, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true },
    { colStart: 44, colEnd: 48, row: 8, tile: 'CASTLE_ASHLAR_TOP', oneWay: false }, // Roof over secret niche
    { colStart: 51, colEnd: 56, row: 7, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true },
    // Raised castle gatehouse approach
    { colStart: 61, colEnd: 68, row: 10, tile: 'CASTLE_ASHLAR_TOP', oneWay: false }
  ],

  // Diagonal gothic staircases (pixel coordinates from bottom foot to top landing)
  stairs: [
    {
      id: 'stairs_village_ruin',
      x0: 192,
      y0: 176,
      x1: 240,
      y1: 128,
      direction: 1, // Ascends right (+1)
      steps: 6
    },
    {
      id: 'stairs_forest_shrine',
      x0: 512,
      y0: 176,
      x1: 560,
      y1: 128,
      direction: 1,
      steps: 6
    },
    {
      id: 'stairs_gatehouse_steps',
      x0: 960,
      y0: 176,
      x1: 976,
      y1: 160,
      direction: 1,
      steps: 2
    }
  ],

  // Architectural & environmental pixel-art stamps
  stamps: [
    // Abandoned Village Tudor Gables, Archways & Gravestones
    { stampKey: 'GOTHIC_ARCHWAY', x: 32, y: 112, layer: 'BG' },
    { stampKey: 'TUDOR_GABLE', x: 128, y: 96, layer: 'BG' },
    { stampKey: 'TUDOR_GABLE', x: 256, y: 96, layer: 'BG' },
    { stampKey: 'GOTHIC_ARCHWAY', x: 368, y: 112, layer: 'BG' },
    { stampKey: 'GRAVESTONE_CROSS', x: 432, y: 144, layer: 'BG' },
    // Haunted Gallows Forest Gnarled Oaks, Statues & Castle Gatehouse
    { stampKey: 'DEAD_OAK_TREE', x: 480, y: 64, layer: 'BG' },
    { stampKey: 'GRAVESTONE_CROSS', x: 548, y: 144, layer: 'BG' },
    { stampKey: 'GARGOYLE_PEDESTAL', x: 616, y: 112, layer: 'BG' },
    { stampKey: 'DEAD_OAK_TREE', x: 672, y: 64, layer: 'BG' },
    { stampKey: 'GRAVESTONE_CROSS', x: 784, y: 144, layer: 'BG' },
    { stampKey: 'DEAD_OAK_TREE', x: 836, y: 64, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 924, y: 112, layer: 'BG' },
    { stampKey: 'GOTHIC_ARCHWAY', x: 1024, y: 96, layer: 'BG' }
  ],

  // Flickering Wall Sconces & Tall Candelabras with deterministic item drops
  candles: [
    { id: 'c_v1', type: 'WALL_SCONCE', x: 148, y: 136, drop: 'SMALL_HEART' },
    { id: 'c_v2', type: 'TALL_CANDELABRA', x: 228, y: 136, drop: 'LARGE_HEART' },
    { id: 'c_v3', type: 'WALL_SCONCE', x: 332, y: 136, drop: 'SMALL_HEART' },
    {
      id: 'c_v4',
      type: 'TALL_CANDELABRA',
      x: 424,
      y: 136,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'AXE'
    },
    { id: 'c_f1', type: 'WALL_SCONCE', x: 540, y: 100, drop: 'LARGE_HEART' },
    { id: 'c_f2', type: 'TALL_CANDELABRA', x: 648, y: 136, drop: 'LARGE_HEART' },
    {
      id: 'c_f3',
      type: 'WALL_SCONCE',
      x: 780,
      y: 136,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'DAGGER'
    },
    { id: 'c_f4', type: 'TALL_CANDELABRA', x: 896, y: 136, drop: 'LARGE_HEART' },
    {
      id: 'c_f5',
      type: 'TALL_CANDELABRA',
      x: 1012,
      y: 120,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'AXE'
    }
  ],

  // Interactive level gimmicks in Zone 1
  gimmicks: [
    {
      id: 'bwall_village_cellar',
      type: 'BREAKABLE_WALL',
      x: 704,
      y: 144,
      width: 16,
      height: 32,
      hp: 4,
      lootType: 'LARGE_HEART',
      secretRoomId: 'SECRET_VILLAGE_CELLAR'
    }
  ],

  // Choreographed Enemy Placements (6-18s Director Act 2 & Player Progression)
  enemies: [
    // First Skeleton patrol in the rain-soaked village square
    {
      id: 'e_v_skel_1',
      type: 'SKELETON',
      x: 384,
      y: 142,
      facing: -1,
      patrolMinX: 336,
      patrolMaxX: 448,
      canReassemble: true
    },
    // Elevated Skeleton on the village balcony (ideal for diagonal up-forward whip strike!)
    {
      id: 'e_v_skel_balcony',
      type: 'SKELETON',
      x: 416,
      y: 78,
      facing: -1,
      patrolMinX: 384,
      patrolMaxX: 456,
      throwBones: true
    },
    // Swooping Blood-Gargoyle over the village-forest border (ideal for upward whip or thrown Axe!)
    {
      id: 'e_v_garg_1',
      type: 'GARGOYLE',
      x: 492,
      y: 92,
      facing: -1,
      homeX: 492,
      homeY: 92,
      aggroRange: 170
    },
    // Forest Skeleton Warriors
    {
      id: 'e_f_skel_2',
      type: 'SKELETON',
      x: 596,
      y: 142,
      facing: -1,
      patrolMinX: 540,
      patrolMaxX: 660,
      canReassemble: true
    },
    {
      id: 'e_f_skel_ledge',
      type: 'SKELETON',
      x: 592,
      y: 94,
      facing: -1,
      patrolMinX: 560,
      patrolMaxX: 632,
      throwBones: true
    },
    // Second Blood-Gargoyle hovering over the gnarled oaks (struck by the Hunter's arcing Battle-Axe!)
    {
      id: 'e_f_garg_2',
      type: 'GARGOYLE',
      x: 748,
      y: 86,
      facing: -1,
      homeX: 748,
      homeY: 86,
      aggroRange: 185
    },
    {
      id: 'e_f_skel_3',
      type: 'SKELETON',
      x: 824,
      y: 142,
      facing: -1,
      patrolMinX: 760,
      patrolMaxX: 890,
      canReassemble: false
    },
    // Gatehouse Skeleton & Gargoyle pair guarding the Castle Portcullis
    {
      id: 'e_f_garg_3',
      type: 'GARGOYLE',
      x: 940,
      y: 84,
      facing: -1,
      homeX: 940,
      homeY: 84,
      aggroRange: 175
    },
    {
      id: 'e_f_skel_gate',
      type: 'SKELETON',
      x: 996,
      y: 126,
      facing: -1,
      patrolMinX: 976,
      patrolMaxX: 1056,
      throwBones: true
    }
  ]
};

// ============================================================================
// ZONE 2: CASTLE_NAVE (Stained-Glass Nave, Grapple Chasm, Swinging Chandeliers,
//         Crumbling Stone Bridge & Moving Staircase with Possessed Armour)
//         World X: 1088 .. 2176 (Cols 68 .. 136)
// ============================================================================

const ZONE_2_CASTLE_NAVE = {
  id: 'CASTLE_NAVE',
  aliases: ['CASTLE', 'NAVE', 'GREAT_NAVE'],
  name: 'Great Nave of Castle Morvath',
  title: 'Great Nave of Castle Morvath',
  shortTitle: 'NAVE',
  subtitle: 'Act II — Hall of Stained Glass & Iron',
  musicTrack: 'WALTZ_IRON_NAVE',
  weatherProfile: 'CATHEDRAL_SHAFTS',
  parallaxKey: 'CASTLE_NAVE',

  minX: 1088,
  minY: 0,
  maxX: 2176,
  maxY: SCREEN_HEIGHT,
  bounds: {
    minX: 1088,
    minY: 0,
    maxX: 2176,
    maxY: SCREEN_HEIGHT,
    x: 1088,
    y: 0,
    width: 1088,
    height: SCREEN_HEIGHT
  },
  colStart: 68,
  colEnd: 136,
  playerSpawn: { x: 1120, y: 142, facing: 1 },

  // Gaps / Spike Pits in the main row-11 floor (in tile column intervals):
  //   1) Cols 74..80 (x: 1184..1296): Grapple Ring Spike Pit (spikes at row 12-13)
  //   2) Cols 86..96 (x: 1376..1536): Swinging Chandelier Abyss (sunken safety floor at row 13)
  //   3) Cols 100..110 (x: 1600..1760): Crumbling Stone Bridge Chasm
  floorGaps: [
    { colStart: 74, colEnd: 81, type: 'SPIKE_PIT' },
    { colStart: 86, colEnd: 96, type: 'SUNKEN_NAVE' },
    { colStart: 100, colEnd: 110, type: 'BRIDGE_ABYSS' }
  ],

  platforms: [
    // High clerestory ledges above the nave
    { colStart: 70, colEnd: 74, row: 7, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true },
    { colStart: 81, colEnd: 86, row: 10, tile: 'CASTLE_ASHLAR_TOP', oneWay: false },
    { colStart: 96, colEnd: 100, row: 10, tile: 'CASTLE_ASHLAR_TOP', oneWay: false },
    // Upper Cathedral Gallery reached via the Moving Staircase (cols 121..133, row 8 -> y = 128)
    { colStart: 121, colEnd: 133, row: 8, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true }
  ],

  stairs: [
    // Recovery steps out of the sunken chandelier pit
    {
      id: 'stairs_nave_pit_exit',
      x0: 1504,
      y0: 208,
      x1: 1552,
      y1: 160,
      direction: 1,
      steps: 6
    },
    // Descent from the Upper Possessed Armour Gallery back to the East Nave Portal
    {
      id: 'stairs_gallery_descent',
      x0: 2080,
      y0: 128,
      x1: 2128,
      y1: 176,
      direction: 1,
      steps: 6
    }
  ],

  stamps: [
    // Alternating Ruby & Sapphire Stained-Glass Lancet Windows + Towering Knight Statues
    { stampKey: 'STAINED_GLASS_LANCET_RUBY', x: 1128, y: 32, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 1152, y: 112, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_SAPPHIRE', x: 1256, y: 32, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 1316, y: 96, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_RUBY', x: 1416, y: 32, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_SAPPHIRE', x: 1552, y: 32, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 1564, y: 96, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_RUBY', x: 1680, y: 32, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 1776, y: 112, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_SAPPHIRE', x: 1840, y: 32, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_RUBY', x: 1984, y: 32, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 2024, y: 64, layer: 'BG' },
    { stampKey: 'GOTHIC_ARCHWAY', x: 2128, y: 96, layer: 'BG' }
  ],

  candles: [
    { id: 'c_n1', type: 'TALL_CANDELABRA', x: 1144, y: 136, drop: 'LARGE_HEART' },
    { id: 'c_n2', type: 'WALL_SCONCE', x: 1328, y: 120, drop: 'SMALL_HEART' },
    {
      id: 'c_n3',
      type: 'WALL_SCONCE',
      x: 1456,
      y: 104,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'CROSS'
    },
    { id: 'c_n4', type: 'TALL_CANDELABRA', x: 1572, y: 120, drop: 'LARGE_HEART' },
    { id: 'c_n5', type: 'WALL_SCONCE', x: 1784, y: 136, drop: 'LARGE_HEART' },
    {
      id: 'c_n6',
      type: 'TALL_CANDELABRA',
      x: 1956,
      y: 88,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'HOLY_WATER'
    },
    { id: 'c_n7', type: 'WALL_SCONCE', x: 2116, y: 136, drop: 'LARGE_HEART' }
  ],

  // Choreographed 18-30s Castle Nave Set-Piece Gimmicks
  gimmicks: [
    // 1. Iron Grapple Ring over the Spike Pit (x: 1184..1296)
    {
      id: 'grapple_nave_spikes',
      type: 'GRAPPLE_RING',
      x: 1240,
      y: 102,
      ceilingY: 24,
      latchRadius: 76,
      ropeLength: 48
    },
    // 2. Ornate Rideable Swinging Chandelier over the Nave Abyss (x: 1376..1536)
    {
      id: 'chandelier_nave_main',
      type: 'SWINGING_CHANDELIER',
      pivotX: 1456,
      pivotY: 42,
      chainLength: 96,
      maxAngle: 0.42,
      speed: 1.9,
      phase: 0.2
    },
    // Secondary high decorative/rideable chandelier over the viaduct
    {
      id: 'chandelier_nave_east',
      type: 'SWINGING_CHANDELIER',
      pivotX: 1680,
      pivotY: 36,
      chainLength: 68,
      maxAngle: 0.28,
      speed: 1.6,
      phase: 1.8
    },
    // 3. Crumbling Stone Viaduct Bridge (10 segments = 160px from x: 1600 to 1760)
    {
      id: 'bridge_nave_viaduct',
      type: 'CRUMBLING_BRIDGE',
      x: 1600,
      y: 176,
      segments: 10,
      shakeDuration: 0.2,
      respawnDelay: 4.0,
      chainReaction: true
    },
    // 4. Clockwork Moving Staircase ascending to the Possessed Armour Gallery (x: 1824..1936)
    {
      id: 'mstairs_nave_clockwork',
      type: 'MOVING_STAIRCASE',
      x: 1824,
      y: 168,
      steps: 5,
      stepDx: 22,
      stepDy: -10,
      travelX: 12,
      travelY: -12,
      speed: 1.45,
      phase: 0
    },
    // 5. Chain-Driven Ceiling Spike Trap near the east nave exit
    {
      id: 'spiketrap_nave_exit',
      type: 'CEILING_SPIKE_TRAP',
      x: 2032,
      y: 40,
      floorY: 176,
      triggerRangeX: 52
    }
  ],

  enemies: [
    // Gargoyle swooping over the Chandelier Abyss
    {
      id: 'e_n_garg_1',
      type: 'GARGOYLE',
      x: 1472,
      y: 82,
      facing: -1,
      homeX: 1472,
      homeY: 82,
      aggroRange: 180
    },
    // Spectral Knight guarding the far side of the Crumbling Bridge
    {
      id: 'e_n_knight_1',
      type: 'SPECTRAL_KNIGHT',
      x: 1796,
      y: 140,
      facing: -1,
      patrolMinX: 1764,
      patrolMaxX: 1836
    },
    // Towering Possessed Armour blocking the top of the Moving Staircase (18-30s highlight!)
    {
      id: 'e_n_armour_gallery',
      type: 'POSSESSED_ARMOUR',
      x: 1988,
      y: 84, // Stands on the y=128 gallery (height 44 -> 128 - 44 = 84)
      facing: -1,
      patrolMinX: 1944,
      patrolMaxX: 2064
    },
    // Second Possessed Armour on the lower nave floor for players taking the low route
    {
      id: 'e_n_armour_lower',
      type: 'POSSESSED_ARMOUR',
      x: 1996,
      y: 132, // Stands on y=176 floor (176 - 44 = 132)
      facing: -1,
      patrolMinX: 1936,
      patrolMaxX: 2080
    }
  ]
};

// ============================================================================
// ZONE 3: ROTATING_CHAMBER_CRYPT (Affine Clockwork Chamber, Secret False Wall
//         & Subterranean Flooded Crypt with Giant Ceiling Spiders)
//         World X: 2176 .. 3200 (Cols 136 .. 200)
// ============================================================================

const ZONE_3_ROTATING_CHAMBER_CRYPT = {
  id: 'ROTATING_CHAMBER_CRYPT',
  aliases: ['ROTATING_CHAMBER', 'CRYPT', 'FLOODED_CRYPT', 'CHAMBER'],
  name: 'Astral Orrery & Flooded Ossuary',
  title: 'Astral Orrery & Flooded Ossuary',
  shortTitle: 'ORRERY',
  subtitle: 'Act III — Machinations of the Deep',
  musicTrack: 'WALTZ_IRON_NAVE',
  weatherProfile: 'CHAMBER_AND_CRYPT',
  parallaxKey: 'ROTATING_CHAMBER',

  minX: 2176,
  minY: 0,
  maxX: 3200,
  maxY: SCREEN_HEIGHT,
  bounds: {
    minX: 2176,
    minY: 0,
    maxX: 3200,
    maxY: SCREEN_HEIGHT,
    x: 2176,
    y: 0,
    width: 1024,
    height: SCREEN_HEIGHT
  },
  colStart: 136,
  colEnd: 200,
  playerSpawn: { x: 2216, y: 142, facing: 1 },

  // Retro 16-bit Affine Room Rotation Configuration for Sub-Region 3A
  affineChamber: {
    activeMinX: 2192,
    activeMaxX: 2592,
    pivotX: 2392,
    pivotY: 112,
    radius: 196,
    maxAngle: 0.26, // ~15 degrees smooth room rotation
    rotationSpeed: 0.85,
    minScale: 0.94,
    maxScale: 1.05,
    bounds: {
      minX: 2192,
      minY: 0,
      maxX: 2592,
      maxY: SCREEN_HEIGHT
    }
  },

  subRegions: [
    {
      id: 'ROTATING_CHAMBER',
      minX: 2176,
      maxX: 2640,
      bounds: { minX: 2176, minY: 0, maxX: 2640, maxY: SCREEN_HEIGHT },
      name: 'The Astral Clockwork Chamber',
      title: 'The Astral Clockwork Chamber',
      shortTitle: 'ORRERY',
      musicTrack: 'WALTZ_IRON_NAVE'
    },
    {
      id: 'FLOODED_CRYPT',
      minX: 2640,
      maxX: 3200,
      bounds: { minX: 2640, minY: 0, maxX: 3200, maxY: SCREEN_HEIGHT },
      name: 'Subterranean Flooded Crypt',
      title: 'Subterranean Flooded Crypt',
      shortTitle: 'CRYPT',
      musicTrack: 'CRYPT_REQUIEM'
    }
  ],

  // Flooded Crypt Basin: cols 170..195 (x: 2720..3120) have flowing water at row 12 (y = 192)
  // and solid submerged catacomb flagstones at row 13 (y = 208), with raised stone islands!
  cryptWaterBasin: {
    colStart: 170,
    colEnd: 195,
    waterSurfaceRow: 12, // y = 192
    submergedFloorRow: 13, // y = 208
    stoneIslands: [
      { colStart: 176, colEnd: 180, row: 11 }, // Island 1 (x: 2816..2880, y: 176)
      { colStart: 185, colEnd: 189, row: 11 } // Island 2 (x: 2960..3024, y: 176)
    ]
  },

  platforms: [
    // Symmetrical gear platforms inside the Rotating Chamber
    { colStart: 141, colEnd: 145, row: 8, tile: 'CHAMBER_BRONZE_TRIM', oneWay: true },
    { colStart: 148, colEnd: 152, row: 7, tile: 'CHAMBER_BRONZE_TRIM', oneWay: true },
    { colStart: 154, colEnd: 158, row: 8, tile: 'CHAMBER_BRONZE_TRIM', oneWay: true },
    // Solid ceiling over the Secret Sanctuary Alcove (cols 160..165, row 8)
    { colStart: 160, colEnd: 165, row: 8, tile: 'CHAMBER_GEAR_STONE', oneWay: false },
    // Crypt dry upper catwalk ledges
    { colStart: 172, colEnd: 176, row: 8, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true },
    { colStart: 188, colEnd: 193, row: 8, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true }
  ],

  stairs: [
    // Descent from the Secret Wall / Chamber into the Flooded Crypt
    {
      id: 'stairs_crypt_entry',
      x0: 2672,
      y0: 176,
      x1: 2720,
      y1: 208,
      direction: 1,
      steps: 4
    },
    // Ascent from the Flooded Crypt up to the Sanctum Portal
    {
      id: 'stairs_crypt_exit',
      x0: 3104,
      y0: 208,
      x1: 3152,
      y1: 176,
      direction: 1,
      steps: 4
    }
  ],

  stamps: [
    // Clockwork Chamber Astrolabe Gears
    { stampKey: 'CHAMBER_GEAR_LARGE', x: 2260, y: 56, layer: 'BG' },
    { stampKey: 'CHAMBER_GEAR_LARGE', x: 2392, y: 48, layer: 'BG' },
    { stampKey: 'CHAMBER_GEAR_LARGE', x: 2512, y: 64, layer: 'BG' },
    // Subterranean Flooded Crypt Aqueduct Arches & Skull Walls
    { stampKey: 'CRYPT_AQUEDUCT_ARCH', x: 2720, y: 80, layer: 'BG' },
    { stampKey: 'CRYPT_AQUEDUCT_ARCH', x: 2848, y: 80, layer: 'BG' },
    { stampKey: 'CRYPT_AQUEDUCT_ARCH', x: 2976, y: 80, layer: 'BG' },
    { stampKey: 'GOTHIC_ARCHWAY', x: 3136, y: 96, layer: 'BG' }
  ],

  candles: [
    { id: 'c_rc1', type: 'WALL_SCONCE', x: 2248, y: 136, drop: 'LARGE_HEART' },
    {
      id: 'c_rc2',
      type: 'TALL_CANDELABRA',
      x: 2392,
      y: 136,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'CROSS'
    },
    { id: 'c_rc3', type: 'WALL_SCONCE', x: 2520, y: 136, drop: 'LARGE_HEART' },
    { id: 'c_cr1', type: 'WALL_SCONCE', x: 2768, y: 144, drop: 'SMALL_HEART' },
    { id: 'c_cr2', type: 'TALL_CANDELABRA', x: 2848, y: 136, drop: 'LARGE_HEART' },
    {
      id: 'c_cr3',
      type: 'TALL_CANDELABRA',
      x: 2992,
      y: 136,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'HOLY_RELIC'
    },
    { id: 'c_cr4', type: 'WALL_SCONCE', x: 3148, y: 136, drop: 'LARGE_HEART' }
  ],

  gimmicks: [
    // Destructible False Wall in the Rotating Chamber hiding the Secret Room (30-42s highlight!)
    {
      id: 'bwall_chamber_secret',
      type: 'BREAKABLE_WALL',
      x: 2560,
      y: 144,
      width: 16,
      height: 32,
      hp: 4,
      lootType: 'WALL_MEAT',
      secretRoomId: 'SECRET_CHAMBER_ALCOVE'
    },
    // Grapple Ring in the Flooded Crypt for optional high-speed swing over the water
    {
      id: 'grapple_crypt_aqueduct',
      type: 'GRAPPLE_RING',
      x: 2912,
      y: 96,
      ceilingY: 24,
      latchRadius: 72,
      ropeLength: 46
    }
  ],

  enemies: [
    // Spectral Knights inside the Rotating Chamber (fended off with free-whirl chain shield!)
    {
      id: 'e_rc_knight_1',
      type: 'SPECTRAL_KNIGHT',
      x: 2324,
      y: 140,
      facing: -1,
      patrolMinX: 2248,
      patrolMaxX: 2388
    },
    {
      id: 'e_rc_skel_thrower',
      type: 'SKELETON',
      x: 2400,
      y: 78, // On central gear platform throwing bones (deflected by free chain whirl!)
      facing: -1,
      patrolMinX: 2372,
      patrolMaxX: 2428,
      throwBones: true
    },
    {
      id: 'e_rc_knight_2',
      type: 'SPECTRAL_KNIGHT',
      x: 2484,
      y: 140,
      facing: -1,
      patrolMinX: 2410,
      patrolMaxX: 2544
    },
    // Giant Corpse Spiders hanging from the Flooded Crypt ceiling (drop ambush in 30-42s!)
    {
      id: 'e_cr_spider_1',
      type: 'GIANT_SPIDER',
      x: 2792,
      y: 52,
      ceilingY: 32,
      floorY: 180,
      facing: -1,
      aggroRange: 135
    },
    {
      id: 'e_cr_spider_2',
      type: 'GIANT_SPIDER',
      x: 2924,
      y: 48,
      ceilingY: 32,
      floorY: 180,
      facing: -1,
      aggroRange: 145
    },
    {
      id: 'e_cr_skel_water',
      type: 'SKELETON',
      x: 2992,
      y: 142,
      facing: -1,
      patrolMinX: 2960,
      patrolMaxX: 3024,
      throwBones: true
    },
    {
      id: 'e_cr_spider_3',
      type: 'GIANT_SPIDER',
      x: 3064,
      y: 52,
      ceilingY: 32,
      floorY: 180,
      facing: -1,
      aggroRange: 135
    }
  ]
};

// ============================================================================
// ZONE 4: SERAPH_SANCTUM (High Altar Boss Arena — Arch-Prelate Malakor)
//         World X: 3200 .. 3840 (Cols 200 .. 240)
// ============================================================================

const ZONE_4_SERAPH_SANCTUM = {
  id: 'SERAPH_SANCTUM',
  aliases: ['SANCTUM', 'BOSS', 'BOSS_ARENA'],
  name: 'Sanctum of the Sanguine Seraph',
  title: 'Sanctum of the Sanguine Seraph',
  shortTitle: 'SANCTUM',
  subtitle: 'Final Act — Arch-Prelate Malakor',
  musicTrack: 'SANGUINE_SERAPH',
  weatherProfile: 'SANCTUM_ECLIPSE',
  parallaxKey: 'SERAPH_SANCTUM',

  minX: 3200,
  minY: 0,
  maxX: 3840,
  maxY: SCREEN_HEIGHT,
  bounds: {
    minX: 3200,
    minY: 0,
    maxX: 3840,
    maxY: SCREEN_HEIGHT,
    x: 3200,
    y: 0,
    width: 640,
    height: SCREEN_HEIGHT
  },
  colStart: 200,
  colEnd: 240,
  playerSpawn: { x: 3320, y: 142, facing: 1 },

  // Arena camera lock bounds once the Hunter steps past x = 3300
  bossArena: {
    triggerX: 3310,
    lockMinX: 3264,
    lockMaxX: 3776,
    minX: 3264,
    minY: 0,
    maxX: 3776,
    maxY: SCREEN_HEIGHT,
    bounds: {
      minX: 3264,
      minY: 0,
      maxX: 3776,
      maxY: SCREEN_HEIGHT,
      x: 3264,
      y: 0,
      width: 512,
      height: SCREEN_HEIGHT
    },
    centerX: 3520,
    centerY: 112,
    roseWindowX: 3520,
    roseWindowY: 78,
    bossSpawnX: 3588,
    bossSpawnY: 128,
    orbSpawnX: 3520,
    orbSpawnY: 136
  },

  platforms: [
    // Symmetrical side choir ledges for dodging Malakor's blood pillars & scythe sweeps
    { colStart: 209, colEnd: 214, row: 8, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true },
    { colStart: 226, colEnd: 231, row: 8, tile: 'CASTLE_LEDGE_ONEWAY', oneWay: true }
  ],

  stairs: [],

  stamps: [
    { stampKey: 'STAINED_GLASS_LANCET_RUBY', x: 3312, y: 32, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 3348, y: 112, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_SAPPHIRE', x: 3416, y: 32, layer: 'BG' },
    // Central Rose Window is rendered and shattered dynamically by BossMalakor / WorldLevel
    { stampKey: 'STAINED_GLASS_LANCET_SAPPHIRE', x: 3608, y: 32, layer: 'BG' },
    { stampKey: 'KNIGHT_STATUE', x: 3676, y: 112, layer: 'BG' },
    { stampKey: 'STAINED_GLASS_LANCET_RUBY', x: 3712, y: 32, layer: 'BG' }
  ],

  // Four Sanctum Candelabras providing Hearts and the Holy Relic during the boss fight
  candles: [
    {
      id: 'c_boss_1',
      type: 'TALL_CANDELABRA',
      x: 3304,
      y: 136,
      drop: 'SUBWEAPON_ORB',
      subweaponType: 'HOLY_RELIC'
    },
    { id: 'c_boss_2', type: 'TALL_CANDELABRA', x: 3368, y: 88, drop: 'LARGE_HEART' },
    { id: 'c_boss_3', type: 'TALL_CANDELABRA', x: 3672, y: 88, drop: 'LARGE_HEART' },
    { id: 'c_boss_4', type: 'TALL_CANDELABRA', x: 3736, y: 136, drop: 'LARGE_HEART' }
  ],

  gimmicks: [],

  enemies: []
};

// ============================================================================
// MASTER ZONE LAYOUTS REGISTRY & PROCEDURAL TILEMAP COMPILER
// ============================================================================

export const ZONE_ORDER = [
  ZONE_1_VILLAGE_OUTSKIRTS,
  ZONE_2_CASTLE_NAVE,
  ZONE_3_ROTATING_CHAMBER_CRYPT,
  ZONE_4_SERAPH_SANCTUM
];

/**
 * Master dictionary of all zone layouts, indexed both by canonical Zone ID
 * (`VILLAGE_OUTSKIRTS`, `CASTLE_NAVE`, `ROTATING_CHAMBER_CRYPT`, `SERAPH_SANCTUM`)
 * and by sub-zone aliases (`HAUNTED_FOREST`, `ROTATING_CHAMBER`, `FLOODED_CRYPT`, `BOSS`, etc.).
 */
export const ZONE_LAYOUTS = {
  VILLAGE_OUTSKIRTS: ZONE_1_VILLAGE_OUTSKIRTS,
  HAUNTED_FOREST: ZONE_1_VILLAGE_OUTSKIRTS,
  CASTLE_NAVE: ZONE_2_CASTLE_NAVE,
  ROTATING_CHAMBER_CRYPT: ZONE_3_ROTATING_CHAMBER_CRYPT,
  ROTATING_CHAMBER: ZONE_3_ROTATING_CHAMBER_CRYPT,
  FLOODED_CRYPT: ZONE_3_ROTATING_CHAMBER_CRYPT,
  SERAPH_SANCTUM: ZONE_4_SERAPH_SANCTUM,
  BOSS_SANCTUM: ZONE_4_SERAPH_SANCTUM,

  // Array-like iteration helper
  list: ZONE_ORDER
};

/**
 * Looks up a zone layout definition by ID or alias.
 */
export function getZoneLayoutById(zoneId) {
  if (!zoneId) return ZONE_1_VILLAGE_OUTSKIRTS;
  const key = String(zoneId).toUpperCase();
  if (ZONE_LAYOUTS[key]) return ZONE_LAYOUTS[key];
  for (let i = 0; i < ZONE_ORDER.length; i++) {
    const z = ZONE_ORDER[i];
    if (z.id === key || (z.aliases && z.aliases.includes(key))) {
      return z;
    }
  }
  return ZONE_1_VILLAGE_OUTSKIRTS;
}

/**
 * Resolves the active zone layout for a given world X coordinate.
 */
export function getZoneAtWorldX(worldX) {
  for (let i = 0; i < ZONE_ORDER.length; i++) {
    const z = ZONE_ORDER[i];
    if (worldX >= z.minX && worldX < z.maxX) {
      return z;
    }
  }
  return worldX < 0 ? ZONE_1_VILLAGE_OUTSKIRTS : ZONE_4_SERAPH_SANCTUM;
}

/**
 * Compiles the complete 240x14 (3840x224px) Foreground Tile Grid, Background Architectural
 * Tile Grid, and Collision Bitmask Grid from the handcrafted zone definitions.
 *
 * Used by `WorldLevel` in `src/world/level_builder.js`.
 */
export function buildWorldTileGrids() {
  const cols = WORLD_WIDTH_TILES;
  const rows = WORLD_HEIGHT_TILES;

  const fgGrid = Array.from({ length: rows }, () => new Uint16Array(cols));
  const bgGrid = Array.from({ length: rows }, () => new Uint16Array(cols));
  const collisionGrid = Array.from({ length: rows }, () => new Uint16Array(cols));

  const setFG = (c, r, tileId, colFlag = COLLISION_FLAGS.NONE) => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return;
    fgGrid[r][c] = tileId;
    collisionGrid[r][c] = colFlag;
  };

  const setBG = (c, r, tileId) => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return;
    bgGrid[r][c] = tileId;
  };

  // ==========================================================================
  // 1. PAINT ZONE 1: VILLAGE_OUTSKIRTS & HAUNTED GALLOWS FOREST (Cols 0..68)
  // ==========================================================================
  for (let c = 0; c < 68; c++) {
    const isForest = c >= 29;
    const topTile = isForest ? T.FOREST_MOSS_TOP : T.VILLAGE_COBBLE_TOP;
    const deepTile = isForest ? T.FOREST_SOIL_DEEP : T.VILLAGE_EARTH_DEEP;

    // Ground rows 11, 12, 13 (y = 176..224)
    setFG(c, 11, topTile, COLLISION_FLAGS.SOLID);
    setFG(c, 12, deepTile, COLLISION_FLAGS.SOLID);
    setFG(c, 13, deepTile, COLLISION_FLAGS.SOLID);

    // Tudor house walls in the village & cemetery wrought-iron fences in the forest
    if (!isForest) {
      if ((c >= 7 && c <= 12) || (c >= 16 && c <= 21)) {
        for (let r = 6; r <= 10; r++) {
          setBG(c, r, T.VILLAGE_TIMBER_WALL);
        }
        setBG(c, 5, T.VILLAGE_ROOF_SLATE);
      } else if (c % 4 === 0) {
        setBG(c, 10, T.GRAVE_FENCE);
      }
    } else {
      // Haunted Forest tree trunks & graveyard iron fencing
      if (c % 7 === 0 && c < 60) {
        for (let r = 4; r <= 10; r++) {
          setBG(c, r, T.FOREST_BARK);
        }
      } else if (c % 2 === 0 && c < 60) {
        setBG(c, 10, T.GRAVE_FENCE);
      }
    }

    // Castle Gatehouse Masonry at cols 61..67
    if (c >= 61) {
      for (let r = 2; r <= 10; r++) {
        setBG(c, r, T.CASTLE_BG_WALL);
      }
      setFG(c, 0, T.CASTLE_ASHLAR_DEEP, COLLISION_FLAGS.SOLID);
      setFG(c, 1, T.CASTLE_ARCH_TOP, COLLISION_FLAGS.SOLID);
    }
  }

  // Secret reliquary niche structure at cols 44..48, rows 8..10
  for (let c = 44; c <= 48; c++) {
    for (let r = 8; r <= 10; r++) {
      setBG(c, r, T.CASTLE_BG_WALL);
    }
  }
  setFG(48, 9, T.CASTLE_ASHLAR_DEEP, COLLISION_FLAGS.SOLID);
  setFG(48, 10, T.CASTLE_ASHLAR_DEEP, COLLISION_FLAGS.SOLID);

  // ==========================================================================
  // 2. PAINT ZONE 2: CASTLE_NAVE (Cols 68..136)
  // ==========================================================================
  for (let c = 68; c < 136; c++) {
    // Vaulted cathedral ceiling (rows 0..1)
    setFG(c, 0, T.CASTLE_ASHLAR_DEEP, COLLISION_FLAGS.SOLID);
    setFG(c, 1, T.CASTLE_ARCH_TOP, COLLISION_FLAGS.SOLID);

    // Interior cathedral ashlar background wall & fluted columns every 8 tiles
    const isPillarCol = c % 8 === 0;
    for (let r = 2; r <= 13; r++) {
      if (isPillarCol) {
        setBG(c, r, r === 2 ? T.CASTLE_PILLAR_CAP : T.CASTLE_PILLAR_SHAFT);
      } else {
        setBG(c, r, T.CASTLE_BG_WALL);
      }
    }

    // Check special floor gaps in the Great Nave:
    const inSpikePit = c >= 74 && c < 81; // x: 1184..1296 (Grapple Ring Pit)
    const inChandelierAbyss = c >= 86 && c < 96; // x: 1376..1536 (Chandelier Abyss)
    const inBridgeAbyss = c >= 100 && c < 110; // x: 1600..1760 (Crumbling Bridge)

    if (inSpikePit) {
      // Deadly iron spikes at row 12 over stone foundation at row 13
      setFG(
        c,
        12,
        T.SPIKES_UP,
        COLLISION_FLAGS.HAZARD_SPIKES
      );
      setFG(c, 13, T.CASTLE_ASHLAR_DEEP, COLLISION_FLAGS.SOLID);
    } else if (inChandelierAbyss) {
      // Sunken lower nave floor at row 13 so the player never falls to instant death
      setFG(c, 13, T.CASTLE_ASHLAR_TOP, COLLISION_FLAGS.SOLID);
    } else if (inBridgeAbyss) {
      // Crumbling Bridge spans row 11 dynamically via GimmickManager; safety floor at row 13
      setFG(c, 13, T.CASTLE_ASHLAR_TOP, COLLISION_FLAGS.SOLID);
    } else {
      // Standard solid cathedral flagstone floor (rows 11..13)
      setFG(c, 11, T.CASTLE_ASHLAR_TOP, COLLISION_FLAGS.SOLID);
      setFG(c, 12, T.CASTLE_ASHLAR_DEEP, COLLISION_FLAGS.SOLID);
      setFG(c, 13, T.CASTLE_ASHLAR_DEEP, COLLISION_FLAGS.SOLID);
    }
  }

  // ==========================================================================
  // 3. PAINT ZONE 3: ROTATING CHAMBER & FLOODED CRYPT (Cols 136..200)
  // ==========================================================================
  for (let c = 136; c < 200; c++) {
    const isCrypt = c >= 166;

    if (!isCrypt) {
      // Sub-region 3A: Clockwork Rotating Chamber (cols 136..166)
      setFG(c, 0, T.CHAMBER_BRONZE_TRIM, COLLISION_FLAGS.SOLID);
      setFG(c, 1, T.CHAMBER_GEAR_STONE, COLLISION_FLAGS.SOLID);

      for (let r = 2; r <= 10; r++) {
        setBG(c, r, T.CHAMBER_BG_WALL);
      }

      setFG(c, 11, T.CHAMBER_GEAR_STONE, COLLISION_FLAGS.SOLID);
      setFG(c, 12, T.CHAMBER_BRONZE_TRIM, COLLISION_FLAGS.SOLID);
      setFG(c, 13, T.CHAMBER_GEAR_STONE, COLLISION_FLAGS.SOLID);
    } else {
      // Sub-region 3B: Subterranean Flooded Ossuary Crypt (cols 166..200)
      setFG(c, 0, T.CRYPT_BRICK_DEEP, COLLISION_FLAGS.SOLID);
      setFG(c, 1, T.CRYPT_SKULL_WALL, COLLISION_FLAGS.SOLID);

      for (let r = 2; r <= 12; r++) {
        setBG(c, r, r % 3 === 0 ? T.CRYPT_SKULL_WALL : T.CRYPT_BRICK_DEEP);
      }

      const inWaterBasin = c >= 170 && c < 195;
      const onIsland1 = c >= 176 && c < 180;
      const onIsland2 = c >= 185 && c < 189;

      if (inWaterBasin && !onIsland1 && !onIsland2) {
        // Flowing subterranean water at row 12 (y = 192), solid submerged flagstones at row 13 (y = 208)
        setFG(c, 12, T.CRYPT_WATER_SURFACE, COLLISION_FLAGS.WATER);
        setFG(c, 13, T.CRYPT_FLAGSTONE_TOP, COLLISION_FLAGS.SOLID | COLLISION_FLAGS.WATER);
      } else {
        // Dry crypt piers & islands at row 11 (y = 176)
        setFG(c, 11, T.CRYPT_FLAGSTONE_TOP, COLLISION_FLAGS.SOLID);
        setFG(c, 12, T.CRYPT_BRICK_DEEP, COLLISION_FLAGS.SOLID);
        setFG(c, 13, T.CRYPT_BRICK_DEEP, COLLISION_FLAGS.SOLID);
      }
    }
  }

  // ==========================================================================
  // 4. PAINT ZONE 4: SERAPH_SANCTUM BOSS ARENA (Cols 200..240)
  // ==========================================================================
  for (let c = 200; c < 240; c++) {
    setFG(c, 0, T.SANCTUM_OBSIDIAN_DEEP, COLLISION_FLAGS.SOLID);
    setFG(c, 1, T.CASTLE_ARCH_TOP, COLLISION_FLAGS.SOLID);

    const isGoldPillar = c % 6 === 0;
    for (let r = 2; r <= 10; r++) {
      setBG(c, r, isGoldPillar ? T.SANCTUM_GOLD_PILLAR : T.SANCTUM_BG_WALL);
    }

    // Royal crimson carpet over obsidian marble floor (rows 11..13)
    setFG(c, 11, T.SANCTUM_CARPET_TOP, COLLISION_FLAGS.SOLID);
    setFG(c, 12, T.SANCTUM_OBSIDIAN_DEEP, COLLISION_FLAGS.SOLID);
    setFG(c, 13, T.SANCTUM_OBSIDIAN_DEEP, COLLISION_FLAGS.SOLID);

    // Solid east sanctum altar wall at cols 238..239
    if (c >= 238) {
      for (let r = 2; r <= 10; r++) {
        setFG(c, r, T.SANCTUM_OBSIDIAN_DEEP, COLLISION_FLAGS.SOLID);
      }
    }
  }

  // ==========================================================================
  // 5. STAMP ONE-WAY & SOLID PLATFORMS ACROSS ALL ZONES
  // ==========================================================================
  for (let zIdx = 0; zIdx < ZONE_ORDER.length; zIdx++) {
    const zone = ZONE_ORDER[zIdx];
    if (!Array.isArray(zone.platforms)) continue;

    for (let pIdx = 0; pIdx < zone.platforms.length; pIdx++) {
      const plat = zone.platforms[pIdx];
      const tileId = T[plat.tile] || T.CASTLE_LEDGE_ONEWAY;
      const flag = plat.oneWay !== false ? COLLISION_FLAGS.ONE_WAY : COLLISION_FLAGS.SOLID;

      for (let c = plat.colStart; c < plat.colEnd; c++) {
        setFG(c, plat.row, tileId, flag);
      }
    }
  }

  // ==========================================================================
  // 6. STAMP DIAGONAL STAIRCASE TILES FOR VISUAL & COLLISION CONTINUITY
  // ==========================================================================
  for (let zIdx = 0; zIdx < ZONE_ORDER.length; zIdx++) {
    const zone = ZONE_ORDER[zIdx];
    if (!Array.isArray(zone.stairs)) continue;

    for (let sIdx = 0; sIdx < zone.stairs.length; sIdx++) {
      const st = zone.stairs[sIdx];
      const steps = Math.max(1, Math.round(Math.abs(st.y1 - st.y0) / TILE_SIZE));
      const startCol = Math.floor(Math.min(st.x0, st.x1) / TILE_SIZE);
      const bottomRow = Math.floor(Math.max(st.y0, st.y1) / TILE_SIZE) - 1;
      const ascendsRight = st.y1 < st.y0 ? st.x1 > st.x0 : st.x0 > st.x1;

      for (let step = 0; step < steps; step++) {
        const c = startCol + step;
        const r = ascendsRight ? bottomRow - step : bottomRow - (steps - 1 - step);
        const tileId = ascendsRight ? T.STAIR_UP_RIGHT : T.STAIR_UP_LEFT;
        const flag = ascendsRight
          ? COLLISION_FLAGS.STAIR_UP_RIGHT | COLLISION_FLAGS.ONE_WAY
          : COLLISION_FLAGS.STAIR_UP_LEFT | COLLISION_FLAGS.ONE_WAY;

        if (r >= 0 && r < rows && c >= 0 && c < cols && fgGrid[r][c] === 0) {
          setFG(c, r, tileId, flag);
        }
      }
    }
  }

  return {
    widthTiles: cols,
    heightTiles: rows,
    pixelWidth: WORLD_PIXEL_WIDTH,
    pixelHeight: WORLD_PIXEL_HEIGHT,
    fgGrid,
    bgGrid,
    collisionGrid
  };
}