/**
 * Procedural 16-bit Pixel-Art Sprite Sheet Generator for the Stage Boss:
 * ARCH-PRELATE MALAKOR — THE SANGUINE SERAPH OF MORVATH.
 *
 * Generates both full composite animation frames and articulated multi-part sprites:
 *   - Phase 1 (Armoured Prelate Form, 88x96 canvas):
 *       Towering high-cathedral mitre, gold-embroidered violet chasuble robes,
 *       floating eclipse blood-halo, and the Great Sanguine Scythe.
 *   - Phase 2 (The Sanguine Seraph Form, 128x112 canvas):
 *       Six articulated crimson-feathered seraph wings (Upper, Mid, Lower pairs),
 *       split cathedral ribcage exposing the pulsing Sanguine Heart Core,
 *       horned seraphic skull-crown, and trailing astral vestments.
 *   - Boss Projectiles & Cinematic Props:
 *       Cathedral Stained-Glass Rose Window (intact & shattering shards),
 *       Blood-Eclipse Orbs, Erupting Sanguine Pillars, and Astral Seraph Meteors.
 */

import { PixelSurface, applyOutline, ditherRect } from './pixel_surface.js';
import { PALETTES, lerpColor } from '../data/palettes.js';
import { PI, TWO_PI } from '../utils/math.js';

export const BOSS_ANIMS = {
  INTRO_PRAY: {
    name: 'INTRO_PRAY',
    frames: ['p1_pray_0', 'p1_pray_1'],
    frameDuration: 0.24,
    loop: true
  },
  PHASE1_IDLE: {
    name: 'PHASE1_IDLE',
    frames: ['p1_idle_0', 'p1_idle_1', 'p1_idle_2', 'p1_idle_3'],
    frameDuration: 0.16,
    loop: true
  },
  PHASE1_CAST: {
    name: 'PHASE1_CAST',
    frames: ['p1_cast_0', 'p1_cast_1', 'p1_cast_2'],
    frameDuration: 0.14,
    loop: false
  },
  PHASE1_SCYTHE_WINDUP: {
    name: 'PHASE1_SCYTHE_WINDUP',
    frames: ['p1_scythe_wind_0', 'p1_scythe_wind_1'],
    frameDuration: 0.15,
    loop: false
  },
  PHASE1_SCYTHE_SWEEP: {
    name: 'PHASE1_SCYTHE_SWEEP',
    frames: ['p1_scythe_sweep_0', 'p1_scythe_sweep_1', 'p1_scythe_sweep_2'],
    frameDuration: 0.1,
    loop: false
  },
  PHASE1_TELEPORT: {
    name: 'PHASE1_TELEPORT',
    frames: ['p1_tele_0', 'p1_tele_1', 'p1_tele_2'],
    frameDuration: 0.09,
    loop: false
  },
  TRANSFORM: {
    name: 'TRANSFORM',
    frames: ['trans_0', 'trans_1', 'trans_2', 'trans_3'],
    frameDuration: 0.18,
    loop: false
  },
  PHASE2_IDLE: {
    name: 'PHASE2_IDLE',
    frames: ['p2_idle_0', 'p2_idle_1', 'p2_idle_2', 'p2_idle_3'],
    frameDuration: 0.13,
    loop: true
  },
  PHASE2_CAST: {
    name: 'PHASE2_CAST',
    frames: ['p2_cast_0', 'p2_cast_1', 'p2_cast_2'],
    frameDuration: 0.14,
    loop: false
  },
  PHASE2_DIVE: {
    name: 'PHASE2_DIVE',
    frames: ['p2_dive_0', 'p2_dive_1'],
    frameDuration: 0.11,
    loop: true
  },
  PHASE2_METEOR: {
    name: 'PHASE2_METEOR',
    frames: ['p2_meteor_0', 'p2_meteor_1', 'p2_meteor_2'],
    frameDuration: 0.12,
    loop: true
  },
  DEATH: {
    name: 'DEATH',
    frames: ['p2_death_0', 'p2_death_1', 'p2_death_2', 'p2_death_3'],
    frameDuration: 0.18,
    loop: true
  }
};

const P1_W = 88;
const P1_H = 96;
const P2_W = 128;
const P2_H = 112;

/**
 * Builds the complete sprite set for Arch-Prelate Malakor (Phase 1, Phase 2,
 * articulated Seraph wings, projectiles, blood pillars, and stained-glass intro).
 */
export function buildBossSprites(palettes = PALETTES) {
  const pal = palettes.BOSS_MALAKOR || PALETTES.BOSS_MALAKOR;
  const glassPal = palettes.STAINED_GLASS || PALETTES.STAINED_GLASS;
  const weaponPal = palettes.WEAPONS || PALETTES.WEAPONS;

  const right = {};
  const left = {};
  const flashRight = {};
  const flashLeft = {};
  const holyFlashRight = {};
  const holyFlashLeft = {};

  // 1. Build Phase 1 & Transformation Frames
  const p1Poses = createPhase1PoseTable();
  for (const [frameId, pose] of Object.entries(p1Poses)) {
    const surfR = renderPhase1Pose(pose, pal, weaponPal);
    registerBossFrame(
      frameId,
      surfR,
      right,
      left,
      flashRight,
      flashLeft,
      holyFlashRight,
      holyFlashLeft
    );
  }

  // 2. Build Articulated Seraph Wing Sprites (for multi-part rendering & composite P2 frames)
  const wingSprites = buildArticulatedWingSet(pal);
  const coreSprites = buildSeraphCoreSet(pal);

  // 3. Build Phase 2 Composite Frames (128x112 Towering Six-Winged Seraph)
  const p2Poses = createPhase2PoseTable();
  for (const [frameId, pose] of Object.entries(p2Poses)) {
    const surfR = renderPhase2Pose(pose, pal, weaponPal, wingSprites, coreSprites);
    registerBossFrame(
      frameId,
      surfR,
      right,
      left,
      flashRight,
      flashLeft,
      holyFlashRight,
      holyFlashLeft
    );
  }

  // 4. Build Boss Projectiles & Hazards
  const bloodOrbFrames = [];
  for (let i = 0; i < 4; i++) {
    bloodOrbFrames.push(buildBloodOrbSprite(pal, i));
  }

  const bloodPillarFrames = [];
  for (let i = 0; i < 5; i++) {
    bloodPillarFrames.push(buildBloodPillarSprite(pal, weaponPal, i));
  }

  const meteorFrames = [];
  for (let i = 0; i < 4; i++) {
    meteorFrames.push(buildSeraphMeteorSprite(pal, weaponPal, i));
  }

  const scytheWaveFrames = [];
  for (let i = 0; i < 3; i++) {
    scytheWaveFrames.push(buildScytheWaveSprite(pal, i));
  }

  // 5. Build Stained-Glass Rose Window & Shattering Shards for Cinematic Entrance
  const stainedGlassWindow = buildBossStainedGlassWindow(glassPal, pal);
  const glassShards = buildStainedGlassShards(glassPal);

  return {
    anims: BOSS_ANIMS,
    right,
    left,
    flashRight,
    flashLeft,
    holyFlashRight,
    holyFlashLeft,
    wings: wingSprites,
    cores: coreSprites,
    projectiles: {
      bloodOrbFrames,
      bloodPillarFrames,
      meteorFrames,
      scytheWaveFrames
    },
    stainedGlassWindow,
    glassShards,
    getFrame(frameId, facing = -1, flash = false, holyFlash = false) {
      let table;
      if (holyFlash) {
        table = facing >= 0 ? holyFlashRight : holyFlashLeft;
      } else if (flash) {
        table = facing >= 0 ? flashRight : flashLeft;
      } else {
        table = facing >= 0 ? right : left;
      }
      return table[frameId] || table.p1_idle_0;
    }
  };
}

function registerBossFrame(
  frameId,
  surfR,
  right,
  left,
  flashRight,
  flashLeft,
  holyFlashRight,
  holyFlashLeft
) {
  const surfL = surfR.flipHorizontal();
  const flR = surfR.createFlashVariant(
    PALETTES.FLASH_WHITE.primary,
    PALETTES.FLASH_CRIMSON.primary,
    PALETTES.VOID_BLACK
  );
  const flL = surfL.createFlashVariant(
    PALETTES.FLASH_WHITE.primary,
    PALETTES.FLASH_CRIMSON.primary,
    PALETTES.VOID_BLACK
  );
  const hlR = surfR.createFlashVariant(
    PALETTES.FLASH_HOLY.primary,
    PALETTES.FLASH_HOLY.secondary,
    PALETTES.FLASH_HOLY.outline
  );
  const hlL = surfL.createFlashVariant(
    PALETTES.FLASH_HOLY.primary,
    PALETTES.FLASH_HOLY.secondary,
    PALETTES.FLASH_HOLY.outline
  );

  right[frameId] = wrapBossSurface(frameId, surfR);
  left[frameId] = wrapBossSurface(frameId, surfL);
  flashRight[frameId] = wrapBossSurface(frameId, flR);
  flashLeft[frameId] = wrapBossSurface(frameId, flL);
  holyFlashRight[frameId] = wrapBossSurface(frameId, hlR);
  holyFlashLeft[frameId] = wrapBossSurface(frameId, hlL);
}

function wrapBossSurface(id, surface) {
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
// PHASE 1: ARCH-PRELATE MALAKOR (ARMOURED PRELATE FORM - 88x96)
// ============================================================================

function createPhase1PoseTable() {
  return {
    // --- INTRO PRAYER (Floating before the stained glass, hands clasped in dark liturgy) ---
    p1_pray_0: {
      cx: 44,
      cy: 48,
      hoverY: 0,
      robeWave: 0,
      haloPhase: 0,
      armMode: 'PRAY',
      scytheMode: 'BACK_FLOAT'
    },
    p1_pray_1: {
      cx: 44,
      cy: 47,
      hoverY: -2,
      robeWave: 1,
      haloPhase: 1,
      armMode: 'PRAY',
      scytheMode: 'BACK_FLOAT'
    },

    // --- PHASE 1 IDLE (Hovering above the altar, gripping the Great Sanguine Scythe) ---
    p1_idle_0: {
      cx: 42,
      cy: 48,
      hoverY: 0,
      robeWave: 0,
      haloPhase: 0,
      armMode: 'HOLD_SCYTHE',
      scytheMode: 'READY',
      scytheOffY: 0
    },
    p1_idle_1: {
      cx: 42,
      cy: 46,
      hoverY: -2,
      robeWave: 1,
      haloPhase: 1,
      armMode: 'HOLD_SCYTHE',
      scytheMode: 'READY',
      scytheOffY: -1
    },
    p1_idle_2: {
      cx: 42,
      cy: 45,
      hoverY: -3,
      robeWave: 2,
      haloPhase: 2,
      armMode: 'HOLD_SCYTHE',
      scytheMode: 'READY',
      scytheOffY: -2
    },
    p1_idle_3: {
      cx: 42,
      cy: 47,
      hoverY: -1,
      robeWave: 3,
      haloPhase: 3,
      armMode: 'HOLD_SCYTHE',
      scytheMode: 'READY',
      scytheOffY: -1
    },

    // --- PHASE 1 CAST (Raises golden chalice-gauntlet to summon Blood Pillars / Orbs) ---
    p1_cast_0: {
      cx: 42,
      cy: 46,
      hoverY: -2,
      robeWave: 1,
      haloPhase: 1,
      armMode: 'CAST_RAISE',
      castOrb: 1,
      scytheMode: 'BACK_FLOAT'
    },
    p1_cast_1: {
      cx: 42,
      cy: 44,
      hoverY: -4,
      robeWave: 2,
      haloPhase: 2,
      armMode: 'CAST_HIGH',
      castOrb: 2,
      scytheMode: 'BACK_FLOAT'
    },
    p1_cast_2: {
      cx: 43,
      cy: 45,
      hoverY: -3,
      robeWave: 3,
      haloPhase: 3,
      armMode: 'CAST_THRUST',
      castOrb: 3,
      scytheMode: 'BACK_FLOAT'
    },

    // --- PHASE 1 SCYTHE WINDUP & SWEEP ---
    p1_scythe_wind_0: {
      cx: 38,
      cy: 46,
      hoverY: -2,
      robeWave: 1,
      haloPhase: 1,
      armMode: 'WINDUP',
      scytheMode: 'WINDUP_1'
    },
    p1_scythe_wind_1: {
      cx: 35,
      cy: 44,
      hoverY: -4,
      robeWave: 2,
      haloPhase: 2,
      armMode: 'WINDUP',
      scytheMode: 'WINDUP_2'
    },
    p1_scythe_sweep_0: {
      cx: 46,
      cy: 48,
      hoverY: 0,
      robeWave: 2,
      haloPhase: 2,
      armMode: 'SWEEP',
      scytheMode: 'SWEEP_ARC',
      sweepArc: true
    },
    p1_scythe_sweep_1: {
      cx: 48,
      cy: 49,
      hoverY: 1,
      robeWave: 3,
      haloPhase: 3,
      armMode: 'SWEEP',
      scytheMode: 'SWEEP_FOLLOW',
      sweepArc: true
    },
    p1_scythe_sweep_2: {
      cx: 45,
      cy: 48,
      hoverY: 0,
      robeWave: 1,
      haloPhase: 1,
      armMode: 'HOLD_SCYTHE',
      scytheMode: 'READY'
    },

    // --- PHASE 1 TELEPORT (Collapses into a vertical pillar of crimson eclipse energy) ---
    p1_tele_0: { teleportStage: 1 },
    p1_tele_1: { teleportStage: 2 },
    p1_tele_2: { teleportStage: 3 },

    // --- PHASE TRANSFORMATION (Prelate vestments rupture as six crimson Seraph wings erupt) ---
    trans_0: { transformStage: 1 },
    trans_1: { transformStage: 2 },
    trans_2: { transformStage: 3 },
    trans_3: { transformStage: 4 }
  };
}

function renderPhase1Pose(pose, pal, weaponPal) {
  const s = new PixelSurface(P1_W, P1_H);

  if (pose.teleportStage) {
    renderPrelateTeleport(s, pose.teleportStage, pal);
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  if (pose.transformStage) {
    renderPrelateTransformation(s, pose.transformStage, pal, weaponPal);
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  const cx = pose.cx;
  const cy = pose.cy + (pose.hoverY || 0);
  const wave = pose.robeWave || 0;

  // 1. Floating Sanguine Eclipse Halo behind head & shoulders
  const haloY = cy - 22;
  drawSanguineHalo(s, cx, haloY, 18, pose.haloPhase || 0, pal);

  // 2. Scythe floating behind back (when praying or casting)
  if (pose.scytheMode === 'BACK_FLOAT') {
    drawGreatSanguineScythe(s, cx - 6, cy - 6, -0.75, false, pal, weaponPal);
  }

  // 3. Billowing Violet & Crimson Liturgical Great-Cloak
  const hemY = cy + 38;
  const waveShift = [0, 3, 5, 2][wave & 3];
  s.fillPolygon(
    [
      [cx - 13, cy - 14],
      [cx + 13, cy - 14],
      [cx + 18 + waveShift, hemY - 2],
      [cx - 22 - waveShift, hemY]
    ],
    pal.robeDeep
  );
  s.fillPolygon(
    [
      [cx - 11, cy - 13],
      [cx + 11, cy - 13],
      [cx + 14 + waveShift, hemY - 4],
      [cx - 17 - waveShift, hemY - 2]
    ],
    pal.robeDark
  );

  // Tattered shadows & ectoplasmic blood-mist along bottom hem
  for (let i = -3; i <= 3; i++) {
    const hx = cx + i * 5 + ((wave + i) & 1) * 2;
    const hy = hemY - Math.abs(i) + ((wave + i) % 3);
    s.fillPolygon(
      [
        [hx - 3, hemY - 6],
        [hx + 3, hemY - 6],
        [hx, hy + 4]
      ],
      i % 2 === 0 ? pal.robeMid : pal.crimsonDark
    );
  }

  // 4. Ornate Chasuble Vestments, Gold Stole & Ribbed Cathedral Breastplate
  s.fillPolygon(
    [
      [cx - 9, cy - 12],
      [cx + 9, cy - 12],
      [cx + 11, cy + 32],
      [cx - 11, cy + 32]
    ],
    pal.robeMid
  );
  // Illuminated front fold
  s.fillPolygon(
    [
      [cx - 4, cy - 11],
      [cx + 7, cy - 11],
      [cx + 8, cy + 30],
      [cx - 2, cy + 30]
    ],
    pal.robeLight
  );

  // Golden Liturgical Orphrey (Central Cross-Stole running down the vestments)
  s.fillRect(cx - 2, cy - 12, 6, 44, pal.goldDark);
  s.fillRect(cx - 1, cy - 12, 4, 44, pal.goldMid);
  s.vline(cx + 1, cy - 12, cy + 31, pal.goldLight);
  // Crimson blood-runes along the golden stole
  for (let ry = cy - 6; ry <= cy + 26; ry += 6) {
    s.fillRect(cx - 1, ry, 3, 2, pal.crimsonBright);
    s.setPixel(cx, ry, pal.goldSpecular);
  }

  // Golden Ribcage Cuirass over chest
  for (let r = -10; r <= 2; r += 4) {
    const halfW = 9 - Math.floor(Math.abs(r + 4) * 0.3);
    s.hline(cx - halfW, cx + halfW, cy + r, pal.goldMid);
    s.hline(cx - halfW + 2, cx + halfW - 1, cy + r - 1, pal.goldLight);
  }
  // Sanguine Heart Jewel in center of chest
  s.fillCircle(cx + 1, cy - 4, 3, pal.crimsonMid);
  s.fillCircle(cx + 1, cy - 4, 2, pal.crimsonBright);
  s.setPixel(cx + 1, cy - 5, '#ffffff');

  // 5. Towering Winged Cathedral Pauldrons (Shoulders)
  for (const side of [-1, 1]) {
    const px = cx + side * 13;
    const py = cy - 11;
    s.fillPolygon(
      [
        [px - side * 4, py - 4],
        [px + side * 6, py - 9],
        [px + side * 7, py + 4],
        [px - side * 3, py + 5]
      ],
      pal.goldDark
    );
    s.fillPolygon(
      [
        [px - side * 3, py - 3],
        [px + side * 5, py - 7],
        [px + side * 5, py + 3],
        [px - side * 2, py + 3]
      ],
      pal.goldMid
    );
    s.line(px - side * 3, py - 3, px + side * 5, py - 7, pal.goldLight, 1);
    s.setPixel(px + side * 5, py - 7, pal.goldSpecular);
    // Crimson jewel inset in pauldron
    s.fillRect(px, py - 2, 2, 3, pal.crimsonBright);
  }

  // 6. High Gothic Mitre Crown & Pale Ascetic Vampire Visage
  const hx = cx + 1;
  const hy = cy - 21;

  // Face in sinister shadow beneath mitre
  s.fillRect(hx - 4, hy - 2, 8, 7, pal.boneRibDark);
  s.fillRect(hx - 3, hy - 2, 7, 6, pal.boneRibMid);
  s.hline(hx - 2, hx + 3, hy + 3, pal.robeDeep);
  // Blazing crimson eyes
  s.fillRect(hx - 2, hy, 2, 2, pal.crimsonBright);
  s.fillRect(hx + 2, hy, 2, 2, pal.crimsonBright);
  s.setPixel(hx + 2, hy, '#ffffff');

  // Towering Cloven Cathedral Mitre (Bishop's Crown)
  s.fillPolygon(
    [
      [hx - 6, hy - 2],
      [hx - 8, hy - 14],
      [hx, hy - 23],
      [hx + 8, hy - 14],
      [hx + 6, hy - 2]
    ],
    pal.crimsonDark
  );
  s.fillPolygon(
    [
      [hx - 4, hy - 3],
      [hx - 6, hy - 13],
      [hx + 1, hy - 21],
      [hx + 6, hy - 13],
      [hx + 5, hy - 3]
    ],
    pal.crimsonMid
  );
  // Gold trim & inverted gothic cross on mitre
  s.hline(hx - 6, hx + 6, hy - 3, pal.goldLight);
  s.vline(hx + 1, hy - 20, hy - 4, pal.goldLight);
  s.hline(hx - 3, hx + 4, hy - 12, pal.goldLight);
  s.setPixel(hx + 1, hy - 22, pal.goldSpecular);
  s.setPixel(hx + 1, hy - 12, '#ffffff');

  // 7. Prelate Arms & Great Sanguine Scythe
  renderPhase1ArmsAndScythe(s, cx, cy, pose, pal, weaponPal);

  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function drawSanguineHalo(s, cx, cy, radius, phase, pal) {
  s.strokeCircle(cx, cy, radius, pal.crimsonDark);
  s.strokeCircle(cx, cy, radius - 1, pal.goldMid);
  s.strokeCircle(cx, cy, radius - 2, pal.crimsonBright);

  // 8 radiating gothic sun-spikes around the halo
  for (let i = 0; i < 8; i++) {
    const a = (i * TWO_PI) / 8 + phase * 0.12;
    const x0 = Math.round(cx + Math.cos(a) * radius);
    const y0 = Math.round(cy + Math.sin(a) * radius);
    const x1 = Math.round(cx + Math.cos(a) * (radius + 4));
    const y1 = Math.round(cy + Math.sin(a) * (radius + 4));
    s.line(x0, y0, x1, y1, i % 2 === 0 ? pal.goldLight : pal.crimsonBright, 1);
  }
}

function renderPhase1ArmsAndScythe(s, cx, cy, pose, pal, weaponPal) {
  const armMode = pose.armMode || 'HOLD_SCYTHE';

  if (armMode === 'PRAY') {
    // Sleeves & golden gauntlets clasped before chest
    s.line(cx - 10, cy - 8, cx - 2, cy - 1, pal.robeLight, 4);
    s.line(cx + 10, cy - 8, cx + 4, cy - 1, pal.robeLight, 4);
    s.fillRect(cx - 2, cy - 4, 6, 5, pal.goldLight);
    s.setPixel(cx + 1, cy - 3, pal.goldSpecular);
    return;
  }

  if (armMode.startsWith('CAST')) {
    const lift = armMode === 'CAST_HIGH' ? -14 : armMode === 'CAST_THRUST' ? -6 : -10;
    const reachX = armMode === 'CAST_THRUST' ? cx + 22 : cx + 16;
    const handY = cy + lift;

    s.line(cx + 9, cy - 8, reachX, handY, pal.robeLight, 4);
    s.fillCircle(reachX, handY, 3, pal.goldLight);

    // Gathering Sanguine Spell Orb above outstretched gauntlet
    const orbR = (pose.castOrb || 1) * 3;
    const orbY = handY - 6;
    s.fillCircle(reachX + 2, orbY, orbR + 2, pal.crimsonDark);
    s.fillCircle(reachX + 2, orbY, orbR, pal.crimsonBright);
    s.fillCircle(reachX + 2, orbY, Math.max(1, orbR - 2), pal.crimsonCore);
    s.setPixel(reachX + 2, orbY, '#ffffff');
    return;
  }

  // Scythe combat modes
  const sMode = pose.scytheMode || 'READY';
  const offY = pose.scytheOffY || 0;

  if (sMode === 'READY') {
    s.line(cx - 8, cy - 6, cx - 2, cy + 2 + offY, pal.goldMid, 3);
    s.line(cx + 9, cy - 6, cx + 14, cy - 2 + offY, pal.goldLight, 3);
    drawGreatSanguineScythe(s, cx + 6, cy + offY, 0.35, false, pal, weaponPal);
  } else if (sMode === 'WINDUP_1') {
    s.line(cx + 6, cy - 8, cx - 8, cy - 14, pal.goldLight, 3);
    drawGreatSanguineScythe(s, cx - 8, cy - 12, -0.85, false, pal, weaponPal);
  } else if (sMode === 'WINDUP_2') {
    s.line(cx + 4, cy - 8, cx - 14, cy - 18, pal.goldLight, 3);
    drawGreatSanguineScythe(s, cx - 14, cy - 16, -1.25, false, pal, weaponPal);
  } else if (sMode === 'SWEEP_ARC') {
    s.line(cx + 8, cy - 6, cx + 22, cy + 2, pal.goldLight, 3);
    drawGreatSanguineScythe(s, cx + 18, cy + 2, 1.15, true, pal, weaponPal);
  } else if (sMode === 'SWEEP_FOLLOW') {
    s.line(cx + 8, cy - 4, cx + 20, cy + 8, pal.goldLight, 3);
    drawGreatSanguineScythe(s, cx + 16, cy + 8, 1.55, true, pal, weaponPal);
  }
}

function drawGreatSanguineScythe(s, pivotX, pivotY, angle, drawSweepTrail, pal, weaponPal) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const px = -sin;
  const py = cos;

  // Long ornate bone-and-gold polearm snath (shaft)
  const x0 = Math.round(pivotX - cos * 26);
  const y0 = Math.round(pivotY - sin * 26);
  const x1 = Math.round(pivotX + cos * 28);
  const y1 = Math.round(pivotY + sin * 28);

  if (drawSweepTrail) {
    // Huge crimson-gold crescent slash trail across the canvas
    for (let r = 26; r <= 38; r += 2) {
      for (let a = -0.9; a <= 1.2; a += 0.06) {
        const tx = Math.round(pivotX + Math.cos(a) * r);
        const ty = Math.round(pivotY + Math.sin(a) * r);
        s.setPixel(tx, ty, r >= 34 ? '#ffffff' : r >= 30 ? pal.crimsonCore : pal.crimsonBright);
      }
    }
  }

  s.line(x0, y0, x1, y1, pal.goldDark, 3);
  s.line(x0, y0, x1, y1, pal.goldLight, 1);
  s.fillCircle(x0, y0, 2, pal.crimsonBright);

  // Curved Sanguine Reaper Blade extending perpendicular from shaft top (x1, y1)
  const bTipX = Math.round(x1 + px * 26 - cos * 8);
  const bTipY = Math.round(y1 + py * 26 - sin * 8);
  const bMidX = Math.round(x1 + px * 14 + cos * 4);
  const bMidY = Math.round(y1 + py * 14 + sin * 4);
  const bInnerX = Math.round(x1 + px * 11 - cos * 4);
  const bInnerY = Math.round(y1 + py * 11 - sin * 4);

  s.fillPolygon(
    [
      [x1, y1],
      [bMidX, bMidY],
      [bTipX, bTipY],
      [bInnerX, bInnerY]
    ],
    pal.crimsonMid
  );
  // Razor edge gleam
  s.line(x1, y1, bMidX, bMidY, pal.crimsonBright, 2);
  s.line(bMidX, bMidY, bTipX, bTipY, pal.crimsonCore, 2);
  s.line(bInnerX, bInnerY, bTipX, bTipY, '#ffffff', 1);

  // Golden seraph skull socket at scythe head
  s.fillCircle(x1, y1, 3, pal.goldLight);
  s.setPixel(x1, y1, pal.goldSpecular);
}

function renderPrelateTeleport(s, stage, pal) {
  const cx = 44;
  const halfW = stage === 1 ? 10 : stage === 2 ? 5 : 2;

  // Vertical eclipse blood-beam column
  s.fillRect(cx - halfW, 6, halfW * 2, 84, pal.crimsonDark);
  s.fillRect(cx - Math.max(1, halfW - 2), 6, Math.max(2, (halfW - 2) * 2), 84, pal.crimsonBright);
  s.vline(cx, 4, 88, '#ffffff');
  if (halfW >= 4) {
    s.vline(cx - 1, 6, 86, pal.crimsonCore);
    s.vline(cx + 1, 6, 86, pal.crimsonCore);
  }
}

function renderPrelateTransformation(s, stage, pal, weaponPal) {
  const cx = 44;
  const cy = 48;

  // Expanding crimson-astral shockwave rings
  const ringR = stage * 9;
  s.strokeCircle(cx, cy - 4, ringR, pal.crimsonBright);
  s.strokeCircle(cx, cy - 4, Math.max(2, ringR - 3), pal.goldLight);
  if (stage >= 3) {
    s.strokeCircle(cx, cy - 4, ringR + 5, pal.astralCyan);
  }

  // Emerging Seraph Wing silhouettes behind body
  if (stage >= 2) {
    const span = (stage - 1) * 12;
    for (const side of [-1, 1]) {
      s.fillPolygon(
        [
          [cx, cy - 10],
          [cx + side * (14 + span), cy - 28 - stage * 3],
          [cx + side * (16 + span), cy - 6],
          [cx + side * 6, cy + 4]
        ],
        pal.seraphWingMid
      );
      s.line(
        cx,
        cy - 10,
        cx + side * (14 + span),
        cy - 28 - stage * 3,
        pal.seraphFeatherTip,
        2
      );
    }
  }

  // Prelate body convulsing with blinding light bursting from chest core
  s.fillPolygon(
    [
      [cx - 10, cy - 16],
      [cx + 10, cy - 16],
      [cx + 14, cy + 32],
      [cx - 14, cy + 32]
    ],
    pal.robeDark
  );
  s.fillCircle(cx, cy - 6, 5 + stage * 2, pal.crimsonBright);
  s.fillCircle(cx, cy - 6, 2 + stage, '#ffffff');
}

// ============================================================================
// PHASE 2: THE SANGUINE SERAPH (TOWERING SIX-WINGED FORM - 128x112)
// ============================================================================

function buildArticulatedWingSet(pal) {
  const spans = [
    { id: 'UP_HIGH', tipX: 54, tipY: -32, midX: 30, midY: -26, spreadY: 18 },
    { id: 'UP_MID', tipX: 56, tipY: -16, midX: 32, midY: -16, spreadY: 20 },
    { id: 'LEVEL', tipX: 58, tipY: 0, midX: 32, midY: -6, spreadY: 22 },
    { id: 'DOWN_LOW', tipX: 50, tipY: 22, midX: 28, midY: 8, spreadY: 20 },
    { id: 'FOLD_DIVE', tipX: 34, tipY: -36, midX: 20, midY: -22, spreadY: 16 }
  ];

  const wings = {};
  for (const cfg of spans) {
    const surfR = new PixelSurface(64, 72);
    const ox = 4;
    const oy = 40;

    // Wing membrane & layered crimson feathers
    surfR.fillPolygon(
      [
        [ox, oy],
        [ox + cfg.midX, oy + cfg.midY],
        [ox + cfg.tipX, oy + cfg.tipY],
        [ox + Math.round(cfg.tipX * 0.72), oy + cfg.tipY + cfg.spreadY],
        [ox + Math.round(cfg.midX * 0.65), oy + cfg.midY + cfg.spreadY + 4],
        [ox, oy + 10]
      ],
      pal.seraphWingDeep
    );

    // Mid-layer covert feathers
    surfR.fillPolygon(
      [
        [ox, oy],
        [ox + cfg.midX, oy + cfg.midY],
        [ox + cfg.tipX - 4, oy + cfg.tipY + 2],
        [ox + Math.round(cfg.midX * 0.8), oy + cfg.midY + Math.round(cfg.spreadY * 0.65)],
        [ox, oy + 6]
      ],
      pal.seraphWingMid
    );

    // Primary flight feather blades
    const numPrimaries = 7;
    for (let i = 0; i < numPrimaries; i++) {
      const t = i / (numPrimaries - 1);
      const bx = Math.round(ox + cfg.midX * (0.35 + t * 0.65));
      const by = Math.round(oy + cfg.midY * (0.35 + t * 0.65));
      const fx = Math.round(
        ox + cfg.midX * 0.55 + t * (cfg.tipX - cfg.midX * 0.55)
      );
      const fy = Math.round(
        oy + cfg.midY + cfg.spreadY * (1 - t * 0.35) + t * (cfg.tipY - cfg.midY)
      );
      surfR.line(bx, by, fx, fy, pal.seraphWingLight, 2);
      surfR.setPixel(fx, fy, pal.seraphFeatherTip);
    }

    // Golden carpal arch & bone leading edge
    surfR.line(ox, oy, ox + cfg.midX, oy + cfg.midY, pal.goldMid, 3);
    surfR.line(ox, oy - 1, ox + cfg.midX, oy + cfg.midY - 1, pal.goldLight, 1);
    surfR.line(ox + cfg.midX, oy + cfg.midY, ox + cfg.tipX, oy + cfg.tipY, pal.goldLight, 2);
    surfR.fillCircle(ox + cfg.midX, oy + cfg.midY, 2, pal.goldSpecular);

    applyOutline(surfR, pal.outline, false);
    const surfL = surfR.flipHorizontal();
    wings[cfg.id] = {
      right: wrapBossSurface(`wing_${cfg.id}_R`, surfR),
      left: wrapBossSurface(`wing_${cfg.id}_L`, surfL)
    };
  }
  return wings;
}

function buildSeraphCoreSet(pal) {
  const cores = [];
  for (let i = 0; i < 4; i++) {
    const s = new PixelSurface(28, 32);
    const cx = 14;
    const cy = 16;
    const pulse = [0, 1, 2, 1][i];

    // Dark void cavity inside ribcage
    s.fillEllipse(cx, cy, 9, 11, pal.voidCore);

    // Pulsing Sanguine Seraph Heart Core
    s.fillCircle(cx, cy - 1, 5 + pulse, pal.crimsonDark);
    s.fillCircle(cx, cy - 1, 4 + pulse, pal.crimsonBright);
    s.fillCircle(cx, cy - 1, 2 + Math.floor(pulse * 0.5), pal.crimsonCore);
    s.fillCircle(cx, cy - 2, 1, '#ffffff');

    // Articulated ivory cathedral ribs curving around the heart core
    for (let r = -7; r <= 7; r += 4) {
      const span = 9 - Math.floor(Math.abs(r) * 0.35);
      // Left rib
      s.line(cx - span, cy + r, cx - 3, cy + r + 1, pal.boneRibMid, 2);
      s.setPixel(cx - 3, cy + r + 1, pal.boneRibLight);
      // Right rib
      s.line(cx + span, cy + r, cx + 3, cy + r + 1, pal.boneRibMid, 2);
      s.setPixel(cx + 3, cy + r + 1, pal.boneRibLight);
    }

    applyOutline(s, pal.outline, false);
    cores.push(wrapBossSurface(`core_${i}`, s));
  }
  return cores;
}

function createPhase2PoseTable() {
  return {
    // --- PHASE 2 IDLE (Majestic 6-wing beat cycle) ---
    p2_idle_0: {
      hoverY: 0,
      upperWing: 'UP_HIGH',
      midWing: 'UP_MID',
      lowerWing: 'LEVEL',
      coreFrame: 0,
      armPose: 'OPEN',
      haloPhase: 0
    },
    p2_idle_1: {
      hoverY: -3,
      upperWing: 'UP_MID',
      midWing: 'LEVEL',
      lowerWing: 'DOWN_LOW',
      coreFrame: 1,
      armPose: 'OPEN',
      haloPhase: 1
    },
    p2_idle_2: {
      hoverY: -5,
      upperWing: 'LEVEL',
      midWing: 'DOWN_LOW',
      lowerWing: 'DOWN_LOW',
      coreFrame: 2,
      armPose: 'OPEN',
      haloPhase: 2
    },
    p2_idle_3: {
      hoverY: -2,
      upperWing: 'UP_MID',
      midWing: 'UP_HIGH',
      lowerWing: 'LEVEL',
      coreFrame: 3,
      armPose: 'OPEN',
      haloPhase: 3
    },

    // --- PHASE 2 CAST (Wings flare wide while heart core & hands unleash blood-orb salvos) ---
    p2_cast_0: {
      hoverY: -2,
      upperWing: 'UP_HIGH',
      midWing: 'UP_MID',
      lowerWing: 'DOWN_LOW',
      coreFrame: 1,
      armPose: 'CAST_CHARGE',
      haloPhase: 1
    },
    p2_cast_1: {
      hoverY: -4,
      upperWing: 'UP_HIGH',
      midWing: 'UP_HIGH',
      lowerWing: 'LEVEL',
      coreFrame: 2,
      armPose: 'CAST_BURST',
      haloPhase: 2,
      astralFlare: true
    },
    p2_cast_2: {
      hoverY: -3,
      upperWing: 'UP_MID',
      midWing: 'LEVEL',
      lowerWing: 'DOWN_LOW',
      coreFrame: 3,
      armPose: 'CAST_BURST',
      haloPhase: 3
    },

    // --- PHASE 2 SWOOP DIVE (Predatory seraphic dive across the sanctum) ---
    p2_dive_0: {
      hoverY: 2,
      upperWing: 'FOLD_DIVE',
      midWing: 'UP_HIGH',
      lowerWing: 'UP_MID',
      coreFrame: 2,
      armPose: 'CLAW_DIVE',
      haloPhase: 1
    },
    p2_dive_1: {
      hoverY: 4,
      upperWing: 'FOLD_DIVE',
      midWing: 'UP_MID',
      lowerWing: 'LEVEL',
      coreFrame: 3,
      armPose: 'CLAW_DIVE',
      haloPhase: 2
    },

    // --- PHASE 2 METEOR SWARM (Ascends to altar apex, calling down the Blood Eclipse) ---
    p2_meteor_0: {
      hoverY: -6,
      upperWing: 'UP_HIGH',
      midWing: 'UP_HIGH',
      lowerWing: 'UP_MID',
      coreFrame: 2,
      armPose: 'HEAVEN_CALL',
      haloPhase: 1,
      astralFlare: true
    },
    p2_meteor_1: {
      hoverY: -7,
      upperWing: 'UP_HIGH',
      midWing: 'UP_MID',
      lowerWing: 'LEVEL',
      coreFrame: 3,
      armPose: 'HEAVEN_CALL',
      haloPhase: 2,
      astralFlare: true
    },
    p2_meteor_2: {
      hoverY: -6,
      upperWing: 'UP_MID',
      midWing: 'UP_HIGH',
      lowerWing: 'UP_MID',
      coreFrame: 2,
      armPose: 'HEAVEN_CALL',
      haloPhase: 3,
      astralFlare: true
    },

    // --- DEATH SEQUENCE (Pixel-fire immolation & shattering seraphic form) ---
    p2_death_0: { deathStage: 1 },
    p2_death_1: { deathStage: 2 },
    p2_death_2: { deathStage: 3 },
    p2_death_3: { deathStage: 4 }
  };
}

function renderPhase2Pose(pose, pal, weaponPal, wingSprites, coreSprites) {
  const s = new PixelSurface(P2_W, P2_H);
  const cx = 64;
  const cy = 54 + (pose.hoverY || 0);

  if (pose.deathStage) {
    renderSeraphDeath(s, cx, cy, pose.deathStage, pal, weaponPal, wingSprites);
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  // 1. Grand Double Sanguine Eclipse Halo behind the Seraph
  drawSanguineHalo(s, cx, cy - 26, 24, pose.haloPhase || 0, pal);
  if (pose.astralFlare) {
    s.strokeCircle(cx, cy - 26, 27, pal.astralCyan);
  }

  // 2. Six Articulated Seraph Wings (Lower, Mid, Upper pairs)
  const lowerW = wingSprites[pose.lowerWing || 'DOWN_LOW'];
  const midW = wingSprites[pose.midWing || 'LEVEL'];
  const upperW = wingSprites[pose.upperWing || 'UP_HIGH'];

  // Lower wing pair
  s.blit(lowerW.left.surface, cx - 64, cy - 28);
  s.blit(lowerW.right.surface, cx, cy - 28);
  // Mid wing pair
  s.blit(midW.left.surface, cx - 66, cy - 38);
  s.blit(midW.right.surface, cx + 2, cy - 38);
  // Upper wing pair
  s.blit(upperW.left.surface, cx - 62, cy - 48);
  s.blit(upperW.right.surface, cx - 2, cy - 48);

  // 3. Trailing Sanguine & Gold Tattered Seraphic Tail-Robes (Lower Body)
  s.fillPolygon(
    [
      [cx - 10, cy + 8],
      [cx + 10, cy + 8],
      [cx + 16, cy + 44],
      [cx, cy + 52],
      [cx - 16, cy + 44]
    ],
    pal.robeDeep
  );
  s.fillPolygon(
    [
      [cx - 7, cy + 8],
      [cx + 7, cy + 8],
      [cx + 10, cy + 40],
      [cx, cy + 48],
      [cx - 10, cy + 40]
    ],
    pal.crimsonDark
  );
  // Golden Spine & Pelvis Tail Finials
  for (let vy = cy + 10; vy <= cy + 42; vy += 5) {
    const w = Math.max(1, 5 - Math.floor((vy - cy - 10) / 8));
    s.hline(cx - w, cx + w, vy, pal.goldMid);
    s.setPixel(cx, vy, pal.goldLight);
  }

  // 4. Split Cathedral Ribcage & Pulsing Sanguine Heart Core (Torso Center)
  const core = coreSprites[pose.coreFrame || 0];
  s.blit(core.surface, cx - 14, cy - 16);

  // Golden Seraphic Breastplate Flanks & Collar framing the ribcage
  for (const side of [-1, 1]) {
    s.fillPolygon(
      [
        [cx + side * 6, cy - 18],
        [cx + side * 16, cy - 16],
        [cx + side * 13, cy + 10],
        [cx + side * 7, cy + 12]
      ],
      pal.goldMid
    );
    s.vline(cx + side * 10, cy - 16, cy + 8, pal.goldLight);
    s.setPixel(cx + side * 11, cy - 14, pal.goldSpecular);
  }

  // 5. Horned Seraphic Skull-Crown Head
  const hx = cx;
  const hy = cy - 26;
  s.fillRect(hx - 5, hy - 5, 11, 10, pal.boneRibMid);
  s.fillRect(hx - 4, hy - 4, 9, 8, pal.boneRibLight);
  // Four Sweeping Golden Seraph Horns
  for (const side of [-1, 1]) {
    // Upper grand horn
    s.line(hx + side * 4, hy - 4, hx + side * 14, hy - 15, pal.goldMid, 3);
    s.line(hx + side * 4, hy - 5, hx + side * 14, hy - 15, pal.goldLight, 1);
    s.setPixel(hx + side * 14, hy - 15, pal.goldSpecular);
    // Lower cheek horn
    s.line(hx + side * 5, hy, hx + side * 12, hy - 4, pal.goldLight, 2);
  }
  // Crown of Blood-Rubies & Three Blazing Eyes (Two sockets + Third Astral Eye)
  s.hline(hx - 5, hx + 5, hy - 4, pal.goldLight);
  s.fillRect(hx - 3, hy - 1, 2, 2, pal.crimsonBright);
  s.fillRect(hx + 2, hy - 1, 2, 2, pal.crimsonBright);
  s.setPixel(hx - 3, hy - 1, '#ffffff');
  s.setPixel(hx + 2, hy - 1, '#ffffff');
  // Third eye on forehead
  s.fillRect(hx - 1, hy - 4, 3, 2, pal.astralCyan);
  s.setPixel(hx, hy - 4, '#ffffff');

  // 6. Articulated Golden Seraphic Arms & Claws
  for (const side of [-1, 1]) {
    const sx = cx + side * 14;
    const sy = cy - 12;
    let hxArm = cx + side * 28;
    let hyArm = cy - 2;

    if (pose.armPose === 'CAST_CHARGE') {
      hxArm = cx + side * 18;
      hyArm = cy - 6;
    } else if (pose.armPose === 'CAST_BURST') {
      hxArm = cx + side * 34;
      hyArm = cy - 8;
    } else if (pose.armPose === 'CLAW_DIVE') {
      hxArm = cx + side * 24;
      hyArm = cy + 12;
    } else if (pose.armPose === 'HEAVEN_CALL') {
      hxArm = cx + side * 24;
      hyArm = cy - 30;
    }

    s.line(sx, sy, hxArm, hyArm, pal.goldDark, 4);
    s.line(sx, sy, hxArm, hyArm, pal.goldLight, 2);
    s.fillCircle(hxArm, hyArm, 3, pal.goldSpecular);

    // Energy spheres in claws during cast/meteor call
    if (pose.armPose === 'CAST_BURST' || pose.armPose === 'HEAVEN_CALL') {
      s.fillCircle(hxArm, hyArm - 3, 4, pal.crimsonBright);
      s.fillCircle(hxArm, hyArm - 3, 2, '#ffffff');
    }
  }

  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function renderSeraphDeath(s, cx, cy, stage, pal, weaponPal, wingSprites) {
  // Crumbling wings & torso engulfed in roaring 16-bit pixel-fire columns
  const wing = wingSprites.DOWN_LOW;
  const drop = stage * 4;
  s.blit(wing.left.surface, cx - 60, cy - 24 + drop);
  s.blit(wing.right.surface, cx - 4, cy - 24 + drop);

  // Dissolving dithered silhouette
  ditherRect(s, cx - 18, cy - 24 + drop, 36, 54, pal.crimsonDark, pal.goldMid, 'CHECKER');

  // Multi-column 16-bit pixel-fire bursts (classic 1991 boss death pillar array)
  const cols = [-28, -14, 0, 14, 28];
  for (let i = 0; i < cols.length; i++) {
    const fx = cx + cols[i];
    const fy = cy + 18 - ((stage + i) % 3) * 8;
    const h = 28 + ((stage + i) & 1) * 10;

    s.fillEllipse(fx, fy - Math.floor(h * 0.5), 7, Math.floor(h * 0.55), weaponPal.flameRed);
    s.fillEllipse(fx, fy - Math.floor(h * 0.45), 5, Math.floor(h * 0.45), weaponPal.flameOrange);
    s.fillEllipse(fx, fy - Math.floor(h * 0.4), 3, Math.floor(h * 0.35), weaponPal.flameYellow);
    s.vline(fx, fy - Math.floor(h * 0.65), fy - 4, '#ffffff');
  }
}

// ============================================================================
// BOSS PROJECTILES & STAINED-GLASS CATHEDRAL ROSE WINDOW
// ============================================================================

function buildBloodOrbSprite(pal, frame) {
  const s = new PixelSurface(20, 20);
  const cx = 10;
  const cy = 10;
  const r = 6 + (frame & 1);

  s.fillCircle(cx, cy, r + 1, pal.crimsonDark);
  s.fillCircle(cx, cy, r, pal.crimsonMid);
  s.fillCircle(cx - 1, cy - 1, r - 2, pal.crimsonBright);
  s.fillCircle(cx - 1, cy - 1, 2, pal.crimsonCore);
  s.setPixel(cx - 2, cy - 2, '#ffffff');

  // Orbiting astral mote
  const a = (frame * TWO_PI) / 4;
  const mx = Math.round(cx + Math.cos(a) * (r + 1));
  const my = Math.round(cy + Math.sin(a) * (r + 1));
  s.fillRect(mx - 1, my - 1, 2, 2, pal.astralCyan);

  applyOutline(s, pal.outline, false);
  return wrapBossSurface(`blood_orb_${frame}`, s);
}

function buildBloodPillarSprite(pal, weaponPal, frame) {
  const s = new PixelSurface(28, 96);
  const cx = 14;

  for (let py = 6; py < 94; py++) {
    const t = (94 - py) / 88;
    const wave = Math.sin(t * 7 + frame * 1.3) * 3;
    const rowCx = Math.round(cx + wave);
    const halfW = Math.max(2, Math.round((1 - t * 0.45) * 9));

    s.hline(rowCx - halfW, rowCx + halfW, py, pal.crimsonDark);
    s.hline(rowCx - halfW + 2, rowCx + halfW - 2, py, pal.crimsonBright);
    if (halfW >= 5) {
      s.hline(rowCx - halfW + 4, rowCx + halfW - 4, py, weaponPal.flameOrange);
    }
    if (halfW >= 6) {
      s.hline(rowCx - 1, rowCx + 1, py, '#ffffff');
    }
  }

  applyOutline(s, pal.outline, false);
  return wrapBossSurface(`blood_pillar_${frame}`, s);
}

function buildSeraphMeteorSprite(pal, weaponPal, frame) {
  const s = new PixelSurface(24, 32);
  // Diagonal falling astral-crimson comet
  s.line(4, 4, 17, 23, pal.crimsonDark, 8);
  s.line(6, 6, 17, 23, pal.crimsonBright, 5);
  s.line(9, 10, 17, 23, weaponPal.flameYellow, 3);
  s.fillCircle(17, 23, 5, pal.crimsonBright);
  s.fillCircle(17, 23, 3, pal.astralCyan);
  s.fillCircle(18, 24, 2, '#ffffff');

  applyOutline(s, pal.outline, false);
  return wrapBossSurface(`meteor_${frame}`, s);
}

function buildScytheWaveSprite(pal, frame) {
  const s = new PixelSurface(28, 36);
  for (let py = 4; py < 32; py++) {
    const norm = (py - 18) / 14;
    const curveX = Math.round(18 - norm * norm * 10);
    s.hline(curveX - 4, curveX + 3, py, pal.crimsonMid);
    s.hline(curveX - 1, curveX + 2, py, pal.crimsonBright);
    s.setPixel(curveX + 2, py, pal.crimsonCore);
    s.setPixel(curveX + 3, py, '#ffffff');
  }
  applyOutline(s, pal.outline, false);
  return wrapBossSurface(`scythe_wave_${frame}`, s);
}

function buildBossStainedGlassWindow(glassPal, bossPal) {
  const s = new PixelSurface(96, 128);
  const cx = 48;
  const roseY = 46;

  // Pointed Gothic Lancet Arch Frame
  for (let py = 6; py < 124; py++) {
    let halfW = 42;
    if (py < 52) {
      const t = (py - 6) / 46;
      halfW = Math.round(42 * Math.pow(t, 0.72));
    }
    s.hline(cx - halfW - 3, cx + halfW + 3, py, glassPal.leadLine);
    s.hline(cx - halfW, cx + halfW, py, glassPal.sapphireDark);
  }

  // Stained-Glass Mosaic Panels (Sapphire, Amethyst & Ruby Diamonds)
  for (let py = 52; py < 120; py += 12) {
    for (let px = 12; px < 84; px += 12) {
      const c =
        ((px + py) / 12) % 3 === 0
          ? glassPal.rubyMid
          : ((px + py) / 12) % 3 === 1
          ? glassPal.amethystMid
          : glassPal.sapphireMid;
      s.fillRect(px + 1, py + 1, 10, 10, c);
      s.setPixel(px + 3, py + 3, glassPal.amberBright);
    }
  }

  // Central Stained-Glass Seraphic Rose Window
  s.fillCircle(cx, roseY, 32, glassPal.leadLine);
  s.fillCircle(cx, roseY, 29, glassPal.rubyDark);
  for (let i = 0; i < 12; i++) {
    const a = (i * TWO_PI) / 12;
    const px = Math.round(cx + Math.cos(a) * 20);
    const py = Math.round(roseY + Math.sin(a) * 20);
    s.fillCircle(px, py, 6, i % 2 === 0 ? glassPal.rubyBright : glassPal.amberBright);
    s.line(cx, roseY, px, py, glassPal.leadLine, 2);
  }
  s.fillCircle(cx, roseY, 10, glassPal.amberGlow);
  s.fillCircle(cx, roseY, 6, bossPal.crimsonBright);
  s.strokeCircle(cx, roseY, 30, glassPal.leadHighlight);

  s.flush();
  return wrapBossSurface('boss_stained_glass', s);
}

function buildStainedGlassShards(glassPal) {
  const colors = [
    [glassPal.rubyBright, glassPal.rubyGlow],
    [glassPal.sapphireBright, glassPal.sapphireGlow],
    [glassPal.amberBright, glassPal.amberGlow],
    [glassPal.amethystBright, glassPal.amethystGlow],
    [glassPal.emeraldBright, glassPal.emeraldGlow]
  ];

  return colors.map(([cMid, cGlow], idx) => {
    const s = new PixelSurface(12, 12);
    s.fillPolygon(
      [
        [2, 3],
        [10, 2],
        [9, 10],
        [3, 8]
      ],
      cMid
    );
    s.line(2, 3, 10, 2, cGlow, 1);
    s.setPixel(5, 4, '#ffffff');
    applyOutline(s, glassPal.leadLine, false);
    return wrapBossSurface(`glass_shard_${idx}`, s);
  });
}