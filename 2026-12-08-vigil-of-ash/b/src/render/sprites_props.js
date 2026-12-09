/**
 * Procedural 16-bit Pixel-Art Sprite Generator for Interactive Gothic Props,
 * Level Gimmicks, Destructible Objects, and Pickups:
 *   - Flickering Wall Sconces & Tall 3-Branched Cathedral Candelabras
 *   - Iron Grapple Rings (Idle & Highlighted Active states)
 *   - Ornate Rideable Swinging Cathedral Chandeliers (with suspension chain)
 *   - Crumbling Stone Bridge Segments (Intact, Cracked, and Falling Rubble)
 *   - Mechanical Moving Staircase Treads & Breakable False Wall Blocks
 *   - Pickups: Small Swaying Heart, Large Ruby Heart, Wall Meat (Roast Pork),
 *     Gold Rosary Relic, Sub-Weapon Glass Orbs, and the Stage-Clear Boss Orb.
 */

import { PixelSurface, applyOutline, drawAshlarStoneBlock } from './pixel_surface.js';
import { PALETTES } from '../data/palettes.js';
import { SUBWEAPON_ORDER } from '../data/constants.js';
import { TWO_PI } from '../utils/math.js';

export const PROP_DEFS = {
  WALL_SCONCE: {
    id: 'WALL_SCONCE',
    width: 16,
    height: 24,
    frameCount: 4,
    frameDuration: 0.11,
    lightRadius: 44
  },
  TALL_CANDELABRA: {
    id: 'TALL_CANDELABRA',
    width: 24,
    height: 40,
    frameCount: 4,
    frameDuration: 0.1,
    lightRadius: 58
  },
  GRAPPLE_RING: {
    id: 'GRAPPLE_RING',
    width: 20,
    height: 28,
    latchRadius: 64
  },
  SWINGING_CHANDELIER: {
    id: 'SWINGING_CHANDELIER',
    width: 64,
    height: 40,
    platformWidth: 52,
    platformOffsetY: 22,
    frameCount: 4,
    frameDuration: 0.12
  },
  CRUMBLING_BRIDGE_SEGMENT: {
    id: 'CRUMBLING_BRIDGE_SEGMENT',
    width: 16,
    height: 24
  },
  MOVING_STAIR_TREAD: {
    id: 'MOVING_STAIR_TREAD',
    width: 32,
    height: 16
  },
  BREAKABLE_WALL_BLOCK: {
    id: 'BREAKABLE_WALL_BLOCK',
    width: 16,
    height: 16
  },
  CEILING_SPIKE_TRAP: {
    id: 'CEILING_SPIKE_TRAP',
    width: 32,
    height: 24
  }
};

/**
 * Generates all interactive prop, level gimmick, and pickup sprites.
 */
export function buildPropSprites(palettes = PALETTES) {
  const propPal = palettes.PROPS || PALETTES.PROPS;
  const tilePal = palettes.TILES || PALETTES.TILES;
  const weapPal = palettes.WEAPONS || PALETTES.WEAPONS;
  const uiPal = palettes.UI || PALETTES.UI;

  // 1. Wall Sconce (4 flickering frames)
  const wallSconceFrames = [];
  for (let i = 0; i < 4; i++) {
    wallSconceFrames.push(buildWallSconceFrame(propPal, i));
  }

  // 2. Tall Cathedral Floor Candelabra (4 flickering frames)
  const candelabraFrames = [];
  for (let i = 0; i < 4; i++) {
    candelabraFrames.push(buildTallCandelabraFrame(propPal, i));
  }

  // 3. Iron Grapple Ring (Idle, Highlighted when in whip range, and Chain Segment)
  const grappleRing = {
    idle: buildGrappleRingSprite(tilePal, propPal, false),
    active: buildGrappleRingSprite(tilePal, propPal, true)
  };

  // 4. Rideable Swinging Cathedral Chandelier (4 flickering candle frames + heavy chain link)
  const swingingChandelierFrames = [];
  for (let i = 0; i < 4; i++) {
    swingingChandelierFrames.push(buildSwingingChandelierFrame(propPal, tilePal, i));
  }
  const chandelierChainLink = buildChandelierChainSprite(tilePal, propPal);

  // 5. Crumbling Stone Bridge Segments (Intact, Cracked, Shaking/Broken)
  const crumblingBridge = {
    intact: buildBridgeSegmentSprite(tilePal, 0),
    cracked: buildBridgeSegmentSprite(tilePal, 1),
    breaking: buildBridgeSegmentSprite(tilePal, 2)
  };

  // 6. Mechanical Moving Staircase Platform Tread
  const movingStairTread = buildMovingStairTreadSprite(tilePal, propPal);

  // 7. Breakable False Wall Stone Blocks (Secret Room entrance)
  const breakableBlock = {
    intact: buildBreakableBlockSprite(tilePal, 0),
    damaged: buildBreakableBlockSprite(tilePal, 1),
    rubble: buildBreakableBlockRubble(tilePal)
  };

  // 8. Deadly Iron Spike Trap
  const spikeTrap = buildSpikeTrapSprite(tilePal);

  // 9. Pickups (Small Heart, Large Heart, Wall Meat, Gold Rosary, Sub-weapon Orbs, Boss Orb)
  const pickups = {
    SMALL_HEART: [
      buildSmallHeartSprite(propPal, 0),
      buildSmallHeartSprite(propPal, 1)
    ],
    LARGE_HEART: [
      buildLargeHeartSprite(propPal, 0),
      buildLargeHeartSprite(propPal, 1)
    ],
    WALL_MEAT: buildWallMeatSprite(propPal),
    GOLD_ROSARY: [
      buildGoldRosarySprite(propPal, uiPal, 0),
      buildGoldRosarySprite(propPal, uiPal, 1)
    ],
    SUBWEAPON_ORBS: buildSubweaponOrbSprites(propPal, weapPal),
    BOSS_ORB: [
      buildBossRelicOrbSprite(propPal, weapPal, 0),
      buildBossRelicOrbSprite(propPal, weapPal, 1),
      buildBossRelicOrbSprite(propPal, weapPal, 2),
      buildBossRelicOrbSprite(propPal, weapPal, 3)
    ]
  };

  return {
    defs: PROP_DEFS,
    wallSconceFrames,
    candelabraFrames,
    grappleRing,
    swingingChandelierFrames,
    chandelierChainLink,
    crumblingBridge,
    movingStairTread,
    breakableBlock,
    spikeTrap,
    pickups
  };
}

function wrapPropSurface(surface) {
  surface.flush();
  return {
    canvas: surface.canvas,
    surface,
    width: surface.width,
    height: surface.height
  };
}

// ============================================================================
// 1. WALL SCONCES & TALL CHURCH CANDELABRAS
// ============================================================================

function drawCandleFlame(s, cx, bottomY, phase, propPal, tall = false) {
  const sway = [0, 1, 0, -1][phase & 3];
  const stretch = (phase & 1) + (tall ? 1 : 0);
  const h = 6 + stretch;

  // Outer amber/crimson glow teardrop
  s.fillEllipse(cx + sway, bottomY - Math.floor(h * 0.5), 3, Math.floor(h * 0.6), propPal.flameOuter);
  // Mid golden flame
  s.fillEllipse(cx + sway, bottomY - Math.floor(h * 0.45), 2, Math.floor(h * 0.45), propPal.flameMid);
  // White-hot wick core
  s.vline(cx, bottomY - Math.floor(h * 0.6), bottomY - 1, propPal.flameInner);
  s.setPixel(cx, bottomY - 2, '#ffffff');
}

function buildWallSconceFrame(propPal, phase) {
  const s = new PixelSurface(16, 24);
  const cx = 8;

  // Wrought-iron & tarnished bronze wall bracket
  s.fillRect(cx - 2, 15, 5, 7, propPal.sconceBronzeDark);
  s.vline(cx, 15, 21, propPal.sconceBronzeLight);
  // Drip dish
  s.hline(cx - 4, cx + 4, 14, propPal.sconceBronzeMid);
  s.hline(cx - 3, cx + 3, 13, propPal.sconceBronzeLight);

  // Melted wax pillar with wax drips
  s.fillRect(cx - 2, 8, 5, 5, propPal.candleWaxDark);
  s.fillRect(cx - 1, 8, 3, 5, propPal.candleWaxLight);
  s.setPixel(cx - 2, 11, propPal.candleWaxLight);

  // Flickering flame
  drawCandleFlame(s, cx, 8, phase, propPal, false);

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildTallCandelabraFrame(propPal, phase) {
  const s = new PixelSurface(24, 40);
  const cx = 12;

  // Tripod gothic bronze base
  s.fillPolygon(
    [
      [cx - 2, 28],
      [cx + 2, 28],
      [cx + 8, 38],
      [cx - 8, 38]
    ],
    propPal.sconceBronzeDark
  );
  s.line(cx, 28, cx - 7, 38, propPal.sconceBronzeLight, 1);
  s.line(cx, 28, cx + 7, 38, propPal.sconceBronzeMid, 1);
  s.hline(cx - 8, cx + 8, 38, propPal.sconceBronzeLight);

  // Fluted central bronze column with knops
  s.fillRect(cx - 1, 13, 3, 25, propPal.sconceBronzeMid);
  s.vline(cx, 13, 37, propPal.sconceBronzeLight);
  s.hline(cx - 3, cx + 3, 22, propPal.sconceBronzeLight);
  s.hline(cx - 2, cx + 2, 29, propPal.sconceBronzeLight);

  // Curved S-scroll branches holding left & right candles
  s.line(cx, 18, 4, 13, propPal.sconceBronzeMid, 2);
  s.line(cx, 17, 4, 12, propPal.sconceBronzeLight, 1);
  s.line(cx, 18, 20, 13, propPal.sconceBronzeMid, 2);
  s.line(cx, 17, 20, 12, propPal.sconceBronzeLight, 1);

  // Three candles (left, center-tall, right)
  const branches = [
    { x: 4, y: 12, pOff: 1 },
    { x: 12, y: 10, pOff: 0 },
    { x: 20, y: 12, pOff: 2 }
  ];

  for (const b of branches) {
    s.hline(b.x - 2, b.x + 2, b.y, propPal.sconceBronzeLight);
    s.fillRect(b.x - 1, b.y - 4, 3, 4, propPal.candleWaxLight);
    drawCandleFlame(s, b.x, b.y - 4, (phase + b.pOff) & 3, propPal, b.x === 12);
  }

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

// ============================================================================
// 2. GRAPPLE RINGS, SWINGING CHANDELIERS & LEVEL GIMMICKS
// ============================================================================

function buildGrappleRingSprite(tilePal, propPal, isActive) {
  const s = new PixelSurface(20, 28);
  const cx = 10;

  // Ceiling stone/iron lion-head mount bracket
  s.fillRect(cx - 5, 0, 11, 6, tilePal.ironGrateDark);
  s.fillRect(cx - 4, 1, 9, 4, tilePal.ironGrateMid);
  s.hline(cx - 3, cx + 3, 1, tilePal.ironGrateLight);

  // Short suspension shackle
  s.fillRect(cx - 2, 6, 5, 5, tilePal.ironGrateMid);
  s.vline(cx, 6, 10, tilePal.ironGrateLight);

  // Heavy forged iron grapple ring
  const ringCy = 17;
  const ringR = 6;
  const cDark = isActive ? propPal.sconceBronzeMid : tilePal.ironGrateDark;
  const cMid = isActive ? propPal.sconceBronzeLight : tilePal.ironGrateMid;
  const cBright = isActive ? propPal.flameInner : tilePal.ironGrateLight;

  s.strokeCircle(cx, ringCy, ringR + 1, cDark);
  s.strokeCircle(cx, ringCy, ringR, cMid);
  s.strokeCircle(cx, ringCy, ringR - 1, cBright);

  if (isActive) {
    // Guiding glint when Hunter is within grapple range
    s.setPixel(cx - ringR, ringCy, '#ffffff');
    s.setPixel(cx + ringR, ringCy, '#ffffff');
    s.setPixel(cx, ringCy + ringR, '#ffffff');
  }

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildSwingingChandelierFrame(propPal, tilePal, phase) {
  const s = new PixelSurface(64, 40);
  const cx = 32;

  // Central wrought-iron hub & diagonal chains to the wide rim
  s.vline(cx, 0, 22, propPal.sconceBronzeLight);
  s.vline(cx - 1, 0, 22, propPal.sconceBronzeDark);
  s.line(cx, 3, 8, 22, tilePal.ironGrateMid, 1);
  s.line(cx, 3, 56, 22, tilePal.ironGrateMid, 1);
  s.line(cx, 10, 18, 22, propPal.sconceBronzeMid, 1);
  s.line(cx, 10, 46, 22, propPal.sconceBronzeMid, 1);

  // Rideable Ornate Tiered Iron & Gold Chandelier Platform (y = 22..29)
  s.fillRect(6, 22, 52, 6, tilePal.ironGrateDark);
  s.fillRect(7, 23, 50, 4, propPal.sconceBronzeDark);
  s.hline(6, 57, 22, propPal.sconceBronzeLight);
  s.hline(8, 55, 24, propPal.flameMid);

  // Gothic arches & filigree underbelly
  s.fillPolygon(
    [
      [18, 28],
      [46, 28],
      [cx + 4, 34],
      [cx - 4, 34]
    ],
    propPal.sconceBronzeMid
  );
  s.fillPolygon(
    [
      [cx - 3, 34],
      [cx + 3, 34],
      [cx, 39]
    ],
    propPal.sconceBronzeLight
  );

  // 6 candles spaced across the chandelier deck
  const candleXs = [8, 17, 26, 38, 47, 56];
  for (let i = 0; i < candleXs.length; i++) {
    const kx = candleXs[i];
    s.hline(kx - 2, kx + 2, 21, propPal.sconceBronzeLight);
    s.fillRect(kx - 1, 16, 3, 5, propPal.candleWaxLight);
    drawCandleFlame(s, kx, 16, (phase + i) & 3, propPal, false);
  }

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildChandelierChainSprite(tilePal, propPal) {
  const s = new PixelSurface(8, 8);
  s.fillRect(2, 0, 4, 8, tilePal.ironGrateDark);
  s.strokeRect(2, 1, 4, 6, propPal.sconceBronzeMid);
  s.vline(2, 1, 6, propPal.sconceBronzeLight);
  s.clearPixel(3, 3);
  s.clearPixel(4, 4);
  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildBridgeSegmentSprite(tilePal, damageState) {
  const s = new PixelSurface(16, 24);

  // Top ashlar road slab
  drawAshlarStoneBlock(
    s,
    0,
    0,
    16,
    14,
    {
      mortar: tilePal.stoneAbyss,
      shadow: tilePal.stoneDeep,
      base: tilePal.stoneDark,
      mid: tilePal.stoneMid,
      light: tilePal.stoneLight,
      highlight: tilePal.stoneHighlight
    },
    303 + damageState * 19
  );

  // Gothic corbel arch support underneath
  s.fillPolygon(
    [
      [2, 14],
      [14, 14],
      [11, 22],
      [5, 22]
    ],
    tilePal.stoneDeep
  );
  s.hline(3, 12, 15, tilePal.stoneMid);

  if (damageState >= 1) {
    // Deep jagged fracture lines across the stone block
    s.line(4, 0, 9, 7, tilePal.stoneAbyss, 1);
    s.line(9, 7, 6, 13, tilePal.stoneAbyss, 1);
    s.line(9, 7, 13, 12, tilePal.stoneAbyss, 1);
  }
  if (damageState >= 2) {
    // Missing corners as the segment separates and falls
    s.clearPixel(0, 0);
    s.clearPixel(1, 0);
    s.clearPixel(15, 0);
    s.line(2, 0, 12, 13, tilePal.stoneAbyss, 2);
  }

  return wrapPropSurface(s);
}

function buildMovingStairTreadSprite(tilePal, propPal) {
  const s = new PixelSurface(32, 16);

  // Bevelled stone step tread on top
  drawAshlarStoneBlock(
    s,
    0,
    0,
    32,
    9,
    {
      mortar: tilePal.stoneAbyss,
      shadow: tilePal.stoneDeep,
      base: tilePal.stoneMid,
      mid: tilePal.stoneLight,
      light: tilePal.stoneHighlight,
      highlight: '#b8b4d8'
    },
    509
  );

  // Bronze & iron clockwork gear carriage underneath
  s.fillRect(3, 9, 26, 6, tilePal.ironGrateDark);
  s.hline(4, 27, 10, propPal.sconceBronzeMid);
  s.fillCircle(9, 12, 2, propPal.sconceBronzeLight);
  s.fillCircle(23, 12, 2, propPal.sconceBronzeLight);

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildBreakableBlockSprite(tilePal, damaged) {
  const s = new PixelSurface(16, 16);
  drawAshlarStoneBlock(
    s,
    0,
    0,
    16,
    16,
    {
      mortar: tilePal.stoneAbyss,
      shadow: tilePal.stoneDeep,
      base: tilePal.stoneDark,
      mid: tilePal.stoneMid,
      light: tilePal.stoneLight,
      highlight: tilePal.stoneHighlight
    },
    777
  );

  // Subtle telltale mortar cracks so observant players & the Director spot the secret wall
  s.line(3, 2, 8, 8, tilePal.stoneAbyss, 1);
  s.line(8, 8, 13, 6, tilePal.stoneAbyss, 1);
  if (damaged) {
    s.line(8, 8, 5, 14, tilePal.stoneAbyss, 2);
    s.line(8, 8, 14, 13, tilePal.stoneAbyss, 2);
    s.fillRect(6, 6, 3, 3, tilePal.stoneAbyss);
  }

  return wrapPropSurface(s);
}

function buildBreakableBlockRubble(tilePal) {
  const s = new PixelSurface(10, 10);
  s.fillPolygon(
    [
      [2, 3],
      [8, 2],
      [9, 7],
      [3, 8]
    ],
    tilePal.stoneMid
  );
  s.line(2, 3, 8, 2, tilePal.stoneHighlight, 1);
  applyOutline(s, tilePal.stoneAbyss, false);
  return wrapPropSurface(s);
}

function buildSpikeTrapSprite(tilePal) {
  const s = new PixelSurface(32, 24);
  // Iron base bar
  s.fillRect(0, 18, 32, 6, tilePal.ironGrateDark);
  s.hline(1, 30, 19, tilePal.ironGrateLight);

  // 4 razor-sharp gothic iron spikes
  for (let i = 0; i < 4; i++) {
    const sx = 4 + i * 8;
    s.fillPolygon(
      [
        [sx - 3, 18],
        [sx + 3, 18],
        [sx, 2]
      ],
      tilePal.spikeShadow
    );
    s.fillPolygon(
      [
        [sx - 1, 18],
        [sx + 2, 18],
        [sx, 2]
      ],
      tilePal.spikeMid
    );
    s.line(sx, 2, sx + 1, 17, tilePal.spikeTip, 1);
    s.setPixel(sx, 2, '#ffffff');
    // Dried bloodstain on spike tip
    if (i % 2 === 0) {
      s.fillRect(sx - 1, 4, 2, 3, tilePal.bloodStain);
    }
  }

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

// ============================================================================
// 3. PICKUPS (HEARTS, WALL MEAT, ROSARY, SUBWEAPON ORBS & BOSS ORB)
// ============================================================================

function buildSmallHeartSprite(propPal, phase) {
  const s = new PixelSurface(12, 12);
  const ox = phase === 0 ? 0 : 1;

  // Classic 16-bit swaying small heart
  s.fillCircle(4 + ox, 5, 2, propPal.heartMid);
  s.fillCircle(7 + ox, 5, 2, propPal.heartBright);
  s.fillPolygon(
    [
      [2 + ox, 6],
      [9 + ox, 6],
      [5 + ox, 10]
    ],
    propPal.heartMid
  );
  s.setPixel(4 + ox, 4, propPal.heartShine);
  s.setPixel(7 + ox, 4, '#ffffff');

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildLargeHeartSprite(propPal, phase) {
  const s = new PixelSurface(16, 16);
  // Faceted ruby large heart (worth 5 hearts)
  s.fillCircle(5, 6, 3, propPal.heartDark);
  s.fillCircle(10, 6, 3, propPal.heartMid);
  s.fillPolygon(
    [
      [2, 7],
      [13, 7],
      [8, 14]
    ],
    propPal.heartDark
  );
  s.fillPolygon(
    [
      [4, 6],
      [12, 6],
      [8, 13]
    ],
    propPal.heartBright
  );
  // Specular glint
  s.fillRect(4, 4, 2, 2, propPal.heartShine);
  s.setPixel(5, 4, '#ffffff');
  if (phase === 1) {
    s.setPixel(10, 5, '#ffffff');
  }

  // Golden filigree rim at base tip
  s.setPixel(8, 14, propPal.flameMid);

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildWallMeatSprite(propPal) {
  const s = new PixelSurface(20, 16);

  // Silver/porcelain serving platter
  s.fillEllipse(10, 13, 8, 2, '#90a8c0');
  s.hline(4, 16, 12, '#ffffff');

  //Bone protruding left & right
  s.fillRect(2, 7, 4, 2, propPal.meatBone);
  s.fillCircle(2, 7, 1, '#ffffff');
  s.fillCircle(2, 9, 1, propPal.meatBone);

  // Glazed roast haunch of meat
  s.fillEllipse(11, 8, 6, 4, propPal.meatDark);
  s.fillEllipse(11, 7, 5, 3, propPal.meatMid);
  s.fillEllipse(11, 6, 3, 2, propPal.meatLight);
  s.hline(9, 12, 5, '#ffd8b0');

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildGoldRosarySprite(propPal, uiPal, phase) {
  const s = new PixelSurface(16, 18);
  // Beaded golden chain loop
  s.strokeCircle(8, 6, 4, uiPal.goldMid);
  s.setPixel(5, 4, uiPal.goldShine);
  // Ornate sanctuary cross
  s.fillRect(7, 8, 3, 8, uiPal.goldBright);
  s.fillRect(4, 10, 9, 3, uiPal.goldBright);
  s.setPixel(8, 11, phase === 0 ? '#ffffff' : propPal.heartBright);

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}

function buildSubweaponOrbSprites(propPal, weapPal) {
  const orbs = {};
  for (const subType of SUBWEAPON_ORDER) {
    const s = new PixelSurface(18, 18);
    const cx = 9;
    const cy = 9;

    // Outer enchanted crystal sphere
    s.fillCircle(cx, cy, 7, weapPal.enchantDark);
    s.fillCircle(cx, cy, 6, weapPal.holyBlueDark);

    // Miniaturized subweapon silhouette inside orb
    if (subType === 'DAGGER') {
      s.line(5, 12, 13, 4, '#ffffff', 2);
      s.line(6, 9, 9, 12, weapPal.crossGoldLight, 1);
    } else if (subType === 'AXE') {
      s.line(5, 13, 12, 5, weapPal.woodLight, 2);
      s.fillPolygon(
        [
          [7, 5],
          [12, 4],
          [13, 9],
          [9, 10]
        ],
        weapPal.axeBladeEdge
      );
    } else if (subType === 'HOLY_WATER') {
      s.fillCircle(cx, 11, 3, weapPal.holyBlueLight);
      s.fillRect(cx - 1, 6, 3, 2, weapPal.crossGoldLight);
    } else if (subType === 'CROSS') {
      s.fillRect(cx - 1, 4, 3, 10, weapPal.crossGoldLight);
      s.fillRect(4, cy - 1, 10, 3, weapPal.crossGoldLight);
    } else {
      // HOLY_RELIC
      s.fillCircle(cx, cy, 3, weapPal.crossGoldLight);
      s.fillCircle(cx, cy - 2, 2, '#ffffff');
    }

    // Specular crystal rim highlight
    s.strokeCircle(cx, cy, 7, propPal.orbGlass);
    s.setPixel(cx - 3, cy - 4, '#ffffff');
    s.setPixel(cx - 4, cy - 3, '#ffffff');

    applyOutline(s, PALETTES.OUTLINE_DARK, false);
    orbs[subType] = wrapPropSurface(s);
  }
  return orbs;
}

function buildBossRelicOrbSprite(propPal, weapPal, phase) {
  const s = new PixelSurface(24, 24);
  const cx = 12;
  const cy = 12;

  // Radiant Stage-Clear Sanguine Relic Sphere
  s.fillCircle(cx, cy, 9, propPal.heartDeep);
  s.fillCircle(cx, cy, 8, propPal.heartMid);
  s.fillCircle(cx - 1, cy - 1, 6, propPal.heartBright);
  s.fillCircle(cx - 2, cy - 2, 3, propPal.flameMid);
  s.fillCircle(cx - 2, cy - 2, 1, '#ffffff');

  // Rotating golden astral ring
  const a = (phase * TWO_PI) / 4;
  const rx = Math.round(cx + Math.cos(a) * 8);
  const ry = Math.round(cy + Math.sin(a) * 8);
  s.strokeCircle(cx, cy, 9, weapPal.crossGoldLight);
  s.fillRect(rx - 1, ry - 1, 3, 3, '#ffffff');

  applyOutline(s, PALETTES.OUTLINE_DARK, false);
  return wrapPropSurface(s);
}