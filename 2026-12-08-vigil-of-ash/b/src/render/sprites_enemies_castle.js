/**
 * Procedural 16-bit Pixel-Art Sprite Sheet Generator for Castle Enemies:
 * 1. Wraith Cavalier of Morvath (Spectral Knight):
 *    - Ethereal hover & glide, tattered twilight cloak, heraldic heater shield guard,
 *      spiralled astral lance windup, high-speed spectral lunge, phase-shift, and ectoplasmic dissipation.
 * 2. Colossal Dread-Cuirass (Towering Possessed Armour):
 *    - Heavy ground-shaking march, crimson horsehair plume, spiked gothic pauldrons,
 *      overhead halberd windup, devastating 180-degree crescent cleave, shield stomp,
 *      and multi-piece armour explosion.
 * 3. Ossuary Bone Pillar & Haunted Cathedral Chandelier:
 *    - Stacked dragon/demon skull turrets and spectral-flame wrought-iron chandeliers.
 */

import { PixelSurface, applyOutline, ditherRect } from './pixel_surface.js';
import { PALETTES, lerpColor } from '../data/palettes.js';

export const CASTLE_ENEMY_ANIMS = {
  SPECTRAL_KNIGHT: {
    IDLE: {
      frames: ['sknight_idle_0', 'sknight_idle_1', 'sknight_idle_2', 'sknight_idle_3'],
      frameDuration: 0.16,
      loop: true
    },
    WALK: {
      frames: ['sknight_walk_0', 'sknight_walk_1', 'sknight_walk_2', 'sknight_walk_3'],
      frameDuration: 0.13,
      loop: true
    },
    SHIELD_GUARD: {
      frames: ['sknight_guard_0', 'sknight_guard_1'],
      frameDuration: 0.18,
      loop: true
    },
    LANCE_WINDUP: {
      frames: ['sknight_windup_0', 'sknight_windup_1'],
      frameDuration: 0.14,
      loop: false
    },
    LANCE_LUNGE: {
      frames: ['sknight_lunge_0', 'sknight_lunge_1', 'sknight_lunge_2'],
      frameDuration: 0.09,
      loop: false
    },
    PHASE_SHIFT: {
      frames: ['sknight_phase_0', 'sknight_phase_1'],
      frameDuration: 0.12,
      loop: true
    },
    DEATH: {
      frames: ['sknight_death_0', 'sknight_death_1', 'sknight_death_2'],
      frameDuration: 0.12,
      loop: false
    }
  },

  POSSESSED_ARMOUR: {
    IDLE: {
      frames: ['armour_idle_0', 'armour_idle_1'],
      frameDuration: 0.25,
      loop: true
    },
    MARCH: {
      frames: ['armour_march_0', 'armour_march_1', 'armour_march_2', 'armour_march_3'],
      frameDuration: 0.18,
      loop: true
    },
    CLEAVE_WINDUP: {
      frames: ['armour_windup_0', 'armour_windup_1'],
      frameDuration: 0.16,
      loop: false
    },
    CLEAVE_STRIKE: {
      frames: ['armour_cleave_0', 'armour_cleave_1', 'armour_cleave_2'],
      frameDuration: 0.1,
      loop: false
    },
    GUARD_STOMP: {
      frames: ['armour_stomp_0', 'armour_stomp_1'],
      frameDuration: 0.15,
      loop: false
    },
    EXPLODE: {
      frames: ['armour_explode_0', 'armour_explode_1', 'armour_explode_2'],
      frameDuration: 0.12,
      loop: false
    }
  },

  BONE_PILLAR: {
    IDLE: {
      frames: ['bpillar_idle_0', 'bpillar_idle_1'],
      frameDuration: 0.3,
      loop: true
    },
    CHARGE: {
      frames: ['bpillar_charge_0', 'bpillar_charge_1'],
      frameDuration: 0.12,
      loop: true
    },
    FIRE: {
      frames: ['bpillar_fire_0', 'bpillar_fire_1'],
      frameDuration: 0.14,
      loop: false
    }
  },

  HAUNTED_CHANDELIER: {
    IDLE: {
      frames: ['hchand_0', 'hchand_1', 'hchand_2'],
      frameDuration: 0.14,
      loop: true
    }
  }
};

/**
 * Builds all right-facing, left-facing, and hit-flashed sprite sheets for Castle Enemies,
 * plus detached armour debris pieces for death explosions.
 */
export function buildCastleEnemySprites(palettes = PALETTES) {
  const castlePal = palettes.CASTLE_FOES || PALETTES.CASTLE_FOES;
  const undeadPal = palettes.UNDEAD || PALETTES.UNDEAD;
  const weaponPal = palettes.WEAPONS || PALETTES.WEAPONS;

  const spectralKnight = buildCastleSet(
    createSpectralKnightPoses(),
    (pose) => renderSpectralKnightPose(pose, castlePal, weaponPal)
  );

  const possessedArmour = buildCastleSet(
    createPossessedArmourPoses(),
    (pose) => renderPossessedArmourPose(pose, castlePal, weaponPal)
  );

  const bonePillar = buildCastleSet(
    createBonePillarPoses(),
    (pose) => renderBonePillarPose(pose, undeadPal, weaponPal)
  );

  const hauntedChandelier = buildCastleSet(
    createHauntedChandelierPoses(),
    (pose) => renderHauntedChandelierPose(pose, castlePal, weaponPal)
  );

  const debris = {
    helmet: buildHelmDebris(castlePal),
    pauldron: buildPauldronDebris(castlePal),
    cuirass: buildCuirassDebris(castlePal),
    greave: buildGreaveDebris(castlePal),
    halberdBlade: buildHalberdDebris(castlePal, weaponPal),
    shieldShard: buildShieldDebris(castlePal),
    wraithSkull: buildWraithWispDebris(castlePal)
  };

  return {
    anims: CASTLE_ENEMY_ANIMS,
    SPECTRAL_KNIGHT: spectralKnight,
    POSSESSED_ARMOUR: possessedArmour,
    BONE_PILLAR: bonePillar,
    HAUNTED_CHANDELIER: hauntedChandelier,
    debris
  };
}

function buildCastleSet(poseTable, renderFn) {
  const right = {};
  const left = {};
  const flashRight = {};
  const flashLeft = {};

  for (const [frameId, pose] of Object.entries(poseTable)) {
    const surfR = renderFn(pose);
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

    right[frameId] = {
      id: frameId,
      canvas: surfR.toCanvas(),
      surface: surfR,
      width: surfR.width,
      height: surfR.height
    };
    left[frameId] = {
      id: frameId,
      canvas: surfL.toCanvas(),
      surface: surfL,
      width: surfL.width,
      height: surfL.height
    };
    flashRight[frameId] = {
      id: frameId,
      canvas: flR.toCanvas(),
      surface: flR,
      width: flR.width,
      height: flR.height
    };
    flashLeft[frameId] = {
      id: frameId,
      canvas: flL.toCanvas(),
      surface: flL,
      width: flL.width,
      height: flL.height
    };
  }

  return {
    right,
    left,
    flashRight,
    flashLeft,
    getFrame(frameId, facing = -1, flash = false) {
      const table = flash
        ? facing >= 0
          ? flashRight
          : flashLeft
        : facing >= 0
        ? right
        : left;
      const fallbackKey = Object.keys(right)[0];
      return table[frameId] || table[fallbackKey];
    }
  };
}

// ============================================================================
// 1. WRAITH CAVALIER OF MORVATH (SPECTRAL KNIGHT) - 64x52 Canvas
// ============================================================================

function createSpectralKnightPoses() {
  return {
    // --- IDLE (Hovering spectral stance with undulating cloak & wisp tail) ---
    sknight_idle_0: {
      torsoX: 26,
      torsoY: 22,
      hoverY: 0,
      capeWave: 0,
      shieldX: 31,
      shieldY: 24,
      shieldRaise: 0,
      lanceX: 25,
      lanceY: 24,
      lanceAngle: -0.18,
      lanceThrust: 0,
      legStride: 0
    },
    sknight_idle_1: {
      torsoX: 26,
      torsoY: 21,
      hoverY: -1,
      capeWave: 1,
      shieldX: 31,
      shieldY: 23,
      shieldRaise: 0,
      lanceX: 25,
      lanceY: 23,
      lanceAngle: -0.15,
      lanceThrust: 0,
      legStride: 0
    },
    sknight_idle_2: {
      torsoX: 26,
      torsoY: 22,
      hoverY: 0,
      capeWave: 2,
      shieldX: 31,
      shieldY: 24,
      shieldRaise: 0,
      lanceX: 25,
      lanceY: 24,
      lanceAngle: -0.12,
      lanceThrust: 0,
      legStride: 0
    },
    sknight_idle_3: {
      torsoX: 26,
      torsoY: 23,
      hoverY: 1,
      capeWave: 3,
      shieldX: 31,
      shieldY: 25,
      shieldRaise: 0,
      lanceX: 25,
      lanceY: 25,
      lanceAngle: -0.16,
      lanceThrust: 0,
      legStride: 0
    },

    // --- WALK / ADVANCE (Armoured stride with leveled lance) ---
    sknight_walk_0: {
      torsoX: 27,
      torsoY: 22,
      hoverY: 0,
      capeWave: 0,
      shieldX: 32,
      shieldY: 23,
      shieldRaise: 0,
      lanceX: 26,
      lanceY: 24,
      lanceAngle: -0.08,
      lanceThrust: 1,
      legStride: -4
    },
    sknight_walk_1: {
      torsoX: 27,
      torsoY: 21,
      hoverY: -1,
      capeWave: 1,
      shieldX: 32,
      shieldY: 22,
      shieldRaise: 0,
      lanceX: 26,
      lanceY: 23,
      lanceAngle: -0.05,
      lanceThrust: 2,
      legStride: -1
    },
    sknight_walk_2: {
      torsoX: 27,
      torsoY: 22,
      hoverY: 0,
      capeWave: 2,
      shieldX: 32,
      shieldY: 23,
      shieldRaise: 0,
      lanceX: 26,
      lanceY: 24,
      lanceAngle: -0.08,
      lanceThrust: 1,
      legStride: 4
    },
    sknight_walk_3: {
      torsoX: 27,
      torsoY: 21,
      hoverY: -1,
      capeWave: 3,
      shieldX: 32,
      shieldY: 22,
      shieldRaise: 0,
      lanceX: 26,
      lanceY: 23,
      lanceAngle: -0.1,
      lanceThrust: 0,
      legStride: 1
    },

    // --- SHIELD GUARD (Raises Gothic Heater Shield to deflect frontal strikes) ---
    sknight_guard_0: {
      torsoX: 25,
      torsoY: 22,
      hoverY: 0,
      capeWave: 1,
      shieldX: 34,
      shieldY: 19,
      shieldRaise: 1,
      shieldGlow: false,
      lanceX: 21,
      lanceY: 22,
      lanceAngle: -0.65,
      lanceThrust: -2,
      legStride: -3
    },
    sknight_guard_1: {
      torsoX: 25,
      torsoY: 22,
      hoverY: 0,
      capeWave: 2,
      shieldX: 35,
      shieldY: 19,
      shieldRaise: 1,
      shieldGlow: true,
      lanceX: 21,
      lanceY: 22,
      lanceAngle: -0.62,
      lanceThrust: -2,
      legStride: -3
    },

    // --- LANCE WINDUP (Draws spiralled astral lance back, tip gleaming) ---
    sknight_windup_0: {
      torsoX: 23,
      torsoY: 22,
      hoverY: 0,
      capeWave: 1,
      shieldX: 28,
      shieldY: 23,
      shieldRaise: 0,
      lanceX: 18,
      lanceY: 23,
      lanceAngle: 0.04,
      lanceThrust: -5,
      lanceCharge: 1,
      legStride: -4
    },
    sknight_windup_1: {
      torsoX: 21,
      torsoY: 22,
      hoverY: -1,
      capeWave: 2,
      shieldX: 27,
      shieldY: 23,
      shieldRaise: 0,
      lanceX: 16,
      lanceY: 23,
      lanceAngle: 0.0,
      lanceThrust: -7,
      lanceCharge: 2,
      legStride: -5
    },

    // --- LANCE LUNGE (High-speed spectral thrust with ectoplasmic slipstream) ---
    sknight_lunge_0: {
      torsoX: 31,
      torsoY: 23,
      hoverY: 1,
      capeWave: 2,
      capeBillow: 5,
      shieldX: 29,
      shieldY: 24,
      shieldRaise: 0,
      lanceX: 34,
      lanceY: 23,
      lanceAngle: 0.0,
      lanceThrust: 6,
      lungeStreak: true,
      legStride: 6
    },
    sknight_lunge_1: {
      torsoX: 33,
      torsoY: 23,
      hoverY: 1,
      capeWave: 3,
      capeBillow: 7,
      shieldX: 30,
      shieldY: 24,
      shieldRaise: 0,
      lanceX: 36,
      lanceY: 23,
      lanceAngle: 0.0,
      lanceThrust: 8,
      lungeStreak: true,
      legStride: 7
    },
    sknight_lunge_2: {
      torsoX: 30,
      torsoY: 23,
      hoverY: 0,
      capeWave: 1,
      capeBillow: 3,
      shieldX: 30,
      shieldY: 24,
      shieldRaise: 0,
      lanceX: 31,
      lanceY: 23,
      lanceAngle: 0.02,
      lanceThrust: 3,
      lungeStreak: false,
      legStride: 4
    },

    // --- PHASE SHIFT (Ghostly translucent flicker in Rotating Chamber) ---
    sknight_phase_0: {
      torsoX: 26,
      torsoY: 20,
      hoverY: -2,
      capeWave: 2,
      capeBillow: 4,
      shieldX: 31,
      shieldY: 22,
      shieldRaise: 0,
      lanceX: 25,
      lanceY: 22,
      lanceAngle: -0.25,
      lanceThrust: 0,
      phasing: 1,
      legStride: 0
    },
    sknight_phase_1: {
      torsoX: 26,
      torsoY: 19,
      hoverY: -3,
      capeWave: 3,
      capeBillow: 5,
      shieldX: 31,
      shieldY: 21,
      shieldRaise: 0,
      lanceX: 25,
      lanceY: 21,
      lanceAngle: -0.2,
      lanceThrust: 0,
      phasing: 2,
      legStride: 0
    },

    // --- DEATH (Armour unravels into swirling cyan ectoplasm) ---
    sknight_death_0: { deathStage: 1 },
    sknight_death_1: { deathStage: 2 },
    sknight_death_2: { deathStage: 3 }
  };
}

function renderSpectralKnightPose(pose, pal, weaponPal) {
  const s = new PixelSurface(64, 52);

  if (pose.deathStage) {
    renderSpectralKnightDeath(s, pose.deathStage, pal);
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  const tx = pose.torsoX;
  const ty = pose.torsoY + (pose.hoverY || 0);
  const billow = pose.capeBillow || 0;
  const wave = pose.capeWave || 0;

  // 1. Tattered Twilight Wraith Cloak & Ectoplasmic Tail Wisps
  const capeBottomY = 44;
  const tailX = tx - 14 - billow - (wave % 2) * 2;
  const midBackX = tx - 10 - Math.floor(billow * 0.6);

  s.fillPolygon(
    [
      [tx - 3, ty - 5],
      [tx + 3, ty - 4],
      [tx - 2, capeBottomY],
      [tailX, capeBottomY - 2 - (wave & 1)],
      [midBackX, ty + 5]
    ],
    pal.wraithCapeDark
  );
  s.fillPolygon(
    [
      [tx - 3, ty - 4],
      [tx + 1, ty - 2],
      [tx - 5, capeBottomY - 2],
      [tailX + 2, capeBottomY - 4],
      [midBackX + 1, ty + 4]
    ],
    pal.wraithCapeMid
  );
  s.line(tx - 3, ty - 4, midBackX, ty + 4, pal.wraithCapeLight, 1);
  s.line(midBackX, ty + 4, tailX, capeBottomY - 2 - (wave & 1), pal.wraithLight, 1);

  // Ectoplasmic ghost wisps beneath cloak hem
  for (let i = 0; i < 3; i++) {
    const wx = tx - 7 + i * 4 + ((wave + i) % 2);
    const wy = 42 + ((wave + i) % 3);
    s.line(wx, wy - 3, wx - 2, wy + 2, pal.wraithMid, 2);
    s.setPixel(wx, wy - 1, pal.wraithGlow);
  }

  // 2. Greaves & Spectral Sabatons (or Phasing Trail)
  const stride = pose.legStride || 0;
  if (!pose.phasing) {
    // Back leg
    const bFootX = tx - 3 - Math.round(stride * 0.7);
    s.line(tx - 2, ty + 9, bFootX, 46, pal.wraithDeep, 3);
    s.line(tx - 2, ty + 9, bFootX, 46, pal.wraithDark, 1);
    s.fillRect(bFootX - 1, 45, 5, 2, pal.wraithMid);

    // Front leg
    const fFootX = tx + 3 + stride;
    s.line(tx + 2, ty + 9, fFootX, 46, pal.wraithDark, 3);
    s.line(tx + 2, ty + 9, fFootX, 46, pal.wraithMid, 1);
    s.vline(fFootX, 39, 45, pal.wraithLight);
    // Pointed gothic sabaton
    s.fillRect(fFootX - 1, 45, 6, 2, pal.wraithLight);
    s.setPixel(fFootX + 4, 46, pal.wraithGlow);
  } else {
    // Dissolving spectral vortex legs during phase shift
    ditherRect(s, tx - 6, ty + 10, 12, 16, pal.wraithMid, null, 'CHECKER');
    ditherRect(s, tx - 4, ty + 12, 8, 12, pal.wraithGlow, null, 'SPARSE_25');
  }

  // 3. Fluted Gothic Cuirass & Fauld Tassets
  s.fillRect(tx - 5, ty - 4, 10, 13, pal.wraithDeep);
  s.fillRect(tx - 4, ty - 3, 8, 11, pal.wraithDark);
  // Ribbed breastplate highlights
  s.hline(tx - 3, tx + 3, ty - 2, pal.wraithMid);
  s.hline(tx - 3, tx + 3, ty + 1, pal.wraithMid);
  s.vline(tx + 1, ty - 3, ty + 5, pal.wraithLight);
  s.setPixel(tx + 1, ty - 1, pal.wraithGlow);

  // Tarnished gold waist belt & tasset plates
  s.hline(tx - 4, tx + 4, ty + 6, pal.dreadTrimMid);
  s.setPixel(tx + 1, ty + 6, pal.dreadTrimLight);
  s.fillRect(tx - 4, ty + 7, 4, 4, pal.wraithMid);
  s.fillRect(tx + 1, ty + 7, 4, 4, pal.wraithLight);

  // 4. Winged Barbute Helmet & Glowing Spectral Visor
  const hx = tx + 1;
  const hy = ty - 10;
  s.fillRect(hx - 4, hy - 4, 8, 8, pal.wraithDark);
  s.fillRect(hx - 3, hy - 3, 7, 6, pal.wraithMid);
  s.hline(hx - 2, hx + 3, hy - 3, pal.wraithLight);
  // T-shaped visor slit burning with cyan spectral fire
  s.hline(hx - 1, hx + 3, hy - 1, pal.wraithGlow);
  s.setPixel(hx + 2, hy - 1, '#ffffff');
  s.vline(hx + 2, hy - 1, hy + 2, pal.wraithGlow);

  // Swept-back Valkyrie/Bat-wing helmet crests
  s.fillPolygon(
    [
      [hx - 1, hy - 3],
      [hx - 8, hy - 9],
      [hx - 6, hy - 3]
    ],
    pal.dreadTrimMid
  );
  s.line(hx - 1, hy - 3, hx - 8, hy - 9, pal.dreadTrimLight, 1);
  s.setPixel(hx - 8, hy - 9, '#ffffff');

  // 5. Heraldic Gothic Heater Shield (Left Arm)
  const sx = pose.shieldX;
  const sy = pose.shieldY;
  const shTop = sy - 7;
  const shBot = sy + 8;

  // Shield body
  s.fillPolygon(
    [
      [sx - 4, shTop],
      [sx + 4, shTop],
      [sx + 4, sy + 2],
      [sx, shBot],
      [sx - 4, sy + 2]
    ],
    pal.wraithDark
  );
  s.fillPolygon(
    [
      [sx - 3, shTop + 1],
      [sx + 3, shTop + 1],
      [sx + 3, sy + 2],
      [sx, shBot - 1],
      [sx - 3, sy + 2]
    ],
    pal.wraithCapeMid
  );
  // Bevelled silver/cyan shield rim
  s.hline(sx - 4, sx + 4, shTop, pal.wraithLight);
  s.line(sx + 4, shTop, sx + 4, sy + 2, pal.wraithGlow, 1);
  s.line(sx + 4, sy + 2, sx, shBot, pal.wraithLight, 1);
  // Golden Cross Emblem on shield face
  s.vline(sx, shTop + 2, shBot - 3, pal.dreadTrimLight);
  s.hline(sx - 2, sx + 2, sy - 2, pal.dreadTrimLight);
  if (pose.shieldGlow) {
    s.strokeRect(sx - 5, shTop - 1, 10, 16, pal.wraithGlow);
    s.setPixel(sx, sy - 2, '#ffffff');
  }

  // 6. Spiralled Astral Jousting Lance & Vamplate (Right Arm)
  const lx = pose.lanceX + (pose.lanceThrust || 0);
  const ly = pose.lanceY;
  const angle = pose.lanceAngle || 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  // Pauldron & Gauntlet gripping lance
  s.fillCircle(tx - 2, ty - 2, 3, pal.wraithMid);
  s.setPixel(tx - 2, ty - 3, pal.wraithGlow);
  s.line(tx - 2, ty - 1, lx, ly, pal.wraithLight, 2);

  // Lance butt & conical vamplate handguard
  const buttX = Math.round(lx - cos * 8);
  const buttY = Math.round(ly - sin * 8);
  const tipX = Math.round(lx + cos * 25);
  const tipY = Math.round(ly + sin * 25);

  s.line(buttX, buttY, lx, ly, pal.wraithDark, 2);

  // Conical jousting vamplate in front of gauntlet
  const vampX = Math.round(lx + cos * 3);
  const vampY = Math.round(ly + sin * 3);
  s.fillPolygon(
    [
      [lx, ly - 4],
      [vampX + 3, vampY],
      [lx, ly + 4]
    ],
    pal.wraithLight
  );
  s.line(lx, ly - 4, vampX + 3, vampY, pal.wraithGlow, 1);

  // Tapering spiralled lance shaft
  s.line(vampX, vampY, tipX, tipY, pal.wraithMid, 3);
  s.line(vampX, vampY, tipX, tipY, pal.wraithLight, 2);
  s.line(vampX, vampY - 1, tipX, tipY, pal.wraithGlow, 1);

  // Spiral flute bands along the lance
  for (let d = 6; d <= 20; d += 4) {
    const bx = Math.round(lx + cos * d);
    const by = Math.round(ly + sin * d);
    s.line(bx - 1, by - 2, bx + 1, by + 2, pal.wraithDeep, 1);
    s.setPixel(bx, by - 1, '#ffffff');
  }
  s.setPixel(tipX, tipY, '#ffffff');

  // Charge spark on windup
  if (pose.lanceCharge) {
    const r = pose.lanceCharge + 1;
    s.strokeCircle(tipX, tipY, r + 1, pal.wraithGlow);
    s.fillCircle(tipX, tipY, r, '#ffffff');
  }

  // High-speed ectoplasmic lunge streak
  if (pose.lungeStreak) {
    s.hline(tx - 16, tipX - 4, tipY - 3, pal.wraithLight);
    s.hline(tx - 12, tipX, tipY, '#ffffff');
    s.hline(tx - 18, tipX - 6, tipY + 3, pal.wraithGlow);
  }

  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function renderSpectralKnightDeath(s, stage, pal) {
  const cx = 30;
  const cy = 26;
  const spread = stage * 5;

  // Swirling ectoplasmic vortex
  s.strokeCircle(cx, cy, 12 - stage * 2, pal.wraithMid);
  s.strokeCircle(cx, cy - 2, 8 - stage, pal.wraithGlow);

  // Floating helmet & shield fragments separating
  if (stage <= 2) {
    s.fillRect(cx - 3, cy - 10 - spread, 6, 5, pal.wraithLight);
    s.hline(cx - 2, cx + 2, cy - 8 - spread, pal.wraithGlow);
    s.fillRect(cx + 4 + spread, cy - 2, 5, 8, pal.wraithCapeMid);
    s.line(cx - 8 - spread, cy + 4, cx + 8 + spread, cy - 4, pal.wraithGlow, 1);
  }

  // Rising soul sparks
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + stage * 0.8;
    const px = Math.round(cx + Math.cos(a) * (4 + spread));
    const py = Math.round(cy + Math.sin(a) * (4 + spread) - stage * 3);
    s.fillRect(px, py, 2, 2, i % 2 === 0 ? '#ffffff' : pal.wraithGlow);
  }
}

// ============================================================================
// 2. COLOSSAL DREAD-CUIRASS (TOWERING POSSESSED ARMOUR) - 72x64 Canvas
// ============================================================================

function createPossessedArmourPoses() {
  return {
    // --- IDLE (Breathing juggernaut, grounded halberd) ---
    armour_idle_0: {
      torsoX: 32,
      torsoY: 28,
      plumeWave: 0,
      leftFoot: { x: 24, y: 58, kneeX: 25, kneeY: 47 },
      rightFoot: { x: 40, y: 58, kneeX: 41, kneeY: 47 },
      halberdMode: 'GROUNDED',
      halberdOffY: 0,
      shieldOffX: 0,
      shieldOffY: 0
    },
    armour_idle_1: {
      torsoX: 32,
      torsoY: 29,
      plumeWave: 1,
      leftFoot: { x: 24, y: 58, kneeX: 25, kneeY: 47 },
      rightFoot: { x: 40, y: 58, kneeX: 41, kneeY: 47 },
      halberdMode: 'GROUNDED',
      halberdOffY: 1,
      shieldOffX: 0,
      shieldOffY: 1
    },

    // --- MARCH (Heavy, deliberate iron-booted stride) ---
    armour_march_0: {
      torsoX: 33,
      torsoY: 28,
      plumeWave: 0,
      leftFoot: { x: 20, y: 58, kneeX: 23, kneeY: 47 },
      rightFoot: { x: 44, y: 55, kneeX: 43, kneeY: 44 },
      halberdMode: 'CARRY',
      halberdAngle: -0.55,
      shieldOffX: 1,
      shieldOffY: 0
    },
    armour_march_1: {
      torsoX: 33,
      torsoY: 27,
      plumeWave: 1,
      leftFoot: { x: 25, y: 58, kneeX: 27, kneeY: 47 },
      rightFoot: { x: 41, y: 57, kneeX: 41, kneeY: 46 },
      halberdMode: 'CARRY',
      halberdAngle: -0.48,
      shieldOffX: 1,
      shieldOffY: -1
    },
    armour_march_2: {
      torsoX: 33,
      torsoY: 28,
      plumeWave: 2,
      leftFoot: { x: 43, y: 55, kneeX: 42, kneeY: 44 },
      rightFoot: { x: 21, y: 58, kneeX: 24, kneeY: 47 },
      halberdMode: 'CARRY',
      halberdAngle: -0.62,
      shieldOffX: 0,
      shieldOffY: 0
    },
    armour_march_3: {
      torsoX: 33,
      torsoY: 27,
      plumeWave: 3,
      leftFoot: { x: 39, y: 57, kneeX: 39, kneeY: 46 },
      rightFoot: { x: 26, y: 58, kneeX: 28, kneeY: 47 },
      halberdMode: 'CARRY',
      halberdAngle: -0.52,
      shieldOffX: 0,
      shieldOffY: -1
    },

    // --- CLEAVE WINDUP (Hoists giant crescent halberd high behind shoulders) ---
    armour_windup_0: {
      torsoX: 30,
      torsoY: 27,
      plumeWave: 1,
      leftFoot: { x: 22, y: 58, kneeX: 24, kneeY: 47 },
      rightFoot: { x: 41, y: 58, kneeX: 41, kneeY: 47 },
      halberdMode: 'OVERHEAD_1',
      eyeFlare: true,
      shieldOffX: -2,
      shieldOffY: -1
    },
    armour_windup_1: {
      torsoX: 28,
      torsoY: 26,
      plumeWave: 2,
      leftFoot: { x: 21, y: 58, kneeX: 23, kneeY: 47 },
      rightFoot: { x: 42, y: 57, kneeX: 42, kneeY: 46 },
      halberdMode: 'OVERHEAD_2',
      eyeFlare: true,
      shieldOffX: -3,
      shieldOffY: -2
    },

    // --- CLEAVE STRIKE (Devastating downward crescent halberd smash) ---
    armour_cleave_0: {
      torsoX: 36,
      torsoY: 29,
      plumeWave: 3,
      leftFoot: { x: 21, y: 58, kneeX: 25, kneeY: 47 },
      rightFoot: { x: 46, y: 58, kneeX: 45, kneeY: 47 },
      halberdMode: 'CLEAVE_ARC',
      cleaveArc: true,
      eyeFlare: true,
      shieldOffX: -4,
      shieldOffY: 1
    },
    armour_cleave_1: {
      torsoX: 37,
      torsoY: 30,
      plumeWave: 2,
      leftFoot: { x: 21, y: 58, kneeX: 25, kneeY: 47 },
      rightFoot: { x: 47, y: 58, kneeX: 46, kneeY: 47 },
      halberdMode: 'CLEAVE_SLAM',
      cleaveImpact: true,
      shieldOffX: -4,
      shieldOffY: 2
    },
    armour_cleave_2: {
      torsoX: 35,
      torsoY: 29,
      plumeWave: 1,
      leftFoot: { x: 22, y: 58, kneeX: 25, kneeY: 47 },
      rightFoot: { x: 44, y: 58, kneeX: 43, kneeY: 47 },
      halberdMode: 'CLEAVE_RECOVER',
      shieldOffX: -2,
      shieldOffY: 1
    },

    // --- GUARD STOMP (Heavy tower-shield brace on stairs) ---
    armour_stomp_0: {
      torsoX: 31,
      torsoY: 29,
      plumeWave: 1,
      leftFoot: { x: 22, y: 58, kneeX: 24, kneeY: 47 },
      rightFoot: { x: 43, y: 54, kneeX: 43, kneeY: 43 },
      halberdMode: 'GROUNDED',
      shieldOffX: 4,
      shieldOffY: -2
    },
    armour_stomp_1: {
      torsoX: 33,
      torsoY: 30,
      plumeWave: 2,
      leftFoot: { x: 22, y: 58, kneeX: 24, kneeY: 47 },
      rightFoot: { x: 45, y: 58, kneeX: 44, kneeY: 47 },
      halberdMode: 'GROUNDED',
      shieldOffX: 5,
      shieldOffY: 0
    },

    // --- EXPLODE (Possessed soul core ruptures, blowing plate armour apart) ---
    armour_explode_0: { explodeStage: 1 },
    armour_explode_1: { explodeStage: 2 },
    armour_explode_2: { explodeStage: 3 }
  };
}

function renderPossessedArmourPose(pose, pal, weaponPal) {
  const s = new PixelSurface(72, 64);

  if (pose.explodeStage) {
    renderPossessedArmourExplosion(s, pose.explodeStage, pal, weaponPal);
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  const tx = pose.torsoX;
  const ty = pose.torsoY;

  // 1. Flowing Crimson Horsehair Plume behind Great-Helm
  const pw = pose.plumeWave || 0;
  const hx = tx + 1;
  const hy = ty - 14;
  s.fillPolygon(
    [
      [hx - 2, hy - 6],
      [hx - 14 - pw, hy - 3 + (pw & 1)],
      [hx - 17 - pw, hy + 6],
      [hx - 7, hy + 4]
    ],
    pal.dreadPlumeDark
  );
  s.fillPolygon(
    [
      [hx - 2, hy - 6],
      [hx - 12 - pw, hy - 4],
      [hx - 14 - pw, hy + 3],
      [hx - 6, hy + 1]
    ],
    pal.dreadPlumeMid
  );
  s.line(hx - 2, hy - 6, hx - 13 - pw, hy - 3, pal.dreadPlumeLight, 1);

  // 2. Colossal Armored Legs, Poleyn Knee-Spikes & Sabatons
  for (const [isBack, foot] of [
    [true, pose.leftFoot],
    [false, pose.rightFoot]
  ]) {
    const hipX = tx + (isBack ? -5 : 5);
    const hipY = ty + 11;
    const cDark = isBack ? pal.dreadArmorDeep : pal.dreadArmorDark;
    const cMid = isBack ? pal.dreadArmorDark : pal.dreadArmorMid;
    const cLight = isBack ? pal.dreadArmorMid : pal.dreadArmorLight;

    // Cuisse (thigh plate)
    s.line(hipX, hipY, foot.kneeX, foot.kneeY, cDark, 6);
    s.line(hipX + 1, hipY, foot.kneeX + 1, foot.kneeY, cMid, 3);
    s.line(hipX + 2, hipY, foot.kneeX + 2, foot.kneeY, cLight, 1);

    // Winged Poleyn (knee guard with gold rivet)
    s.fillRect(foot.kneeX - 3, foot.kneeY - 2, 7, 5, cMid);
    s.hline(foot.kneeX - 2, foot.kneeX + 3, foot.kneeY - 2, cLight);
    s.setPixel(foot.kneeX + 3, foot.kneeY - 1, pal.dreadTrimLight);

    // Schynbald / Greave (shin plate)
    s.line(foot.kneeX, foot.kneeY + 2, foot.x, foot.y - 2, cDark, 6);
    s.line(foot.kneeX + 1, foot.kneeY + 2, foot.x + 1, foot.y - 2, cMid, 3);
    s.vline(foot.x + 2, foot.kneeY + 3, foot.y - 2, cLight);

    // Heavy clawed Sabaton (armoured boot)
    s.fillRect(foot.x - 4, foot.y - 3, 10, 4, cDark);
    s.fillRect(foot.x - 3, foot.y - 2, 9, 2, cMid);
    s.hline(foot.x - 2, foot.x + 5, foot.y - 2, cLight);
    s.setPixel(foot.x + 5, foot.y - 1, pal.dreadTrimLight);
  }

  // 3. Barrel-Chested Gothic Plate Cuirass, Gold Filigree & Fauld Tassets
  s.fillPolygon(
    [
      [tx - 10, ty - 9],
      [tx + 10, ty - 9],
      [tx + 8, ty + 7],
      [tx - 8, ty + 7]
    ],
    pal.dreadArmorDark
  );
  s.fillPolygon(
    [
      [tx - 8, ty - 8],
      [tx + 9, ty - 8],
      [tx + 7, ty + 6],
      [tx - 6, ty + 6]
    ],
    pal.dreadArmorMid
  );

  // Central breastplate ridge & specular steel ribs
  s.vline(tx + 2, ty - 8, ty + 5, pal.dreadArmorHighlight);
  s.line(tx - 6, ty - 4, tx + 2, ty - 1, pal.dreadArmorLight, 1);
  s.line(tx + 8, ty - 4, tx + 2, ty - 1, pal.dreadArmorLight, 1);
  s.line(tx - 5, ty + 1, tx + 2, ty + 3, pal.dreadArmorLight, 1);
  s.line(tx + 7, ty + 1, tx + 2, ty + 3, pal.dreadArmorLight, 1);

  // Tarnished Gold Gothic Collar & Chest Crucifix Trim
  s.hline(tx - 7, tx + 7, ty - 8, pal.dreadTrimMid);
  s.hline(tx - 5, tx + 6, ty - 7, pal.dreadTrimLight);
  s.vline(tx + 2, ty - 7, ty + 2, pal.dreadTrimMid);

  // Layered Fauld & Tasset Skirt Plates
  for (let row = 0; row < 3; row++) {
    const ry = ty + 6 + row * 2;
    const halfW = 8 - row;
    s.hline(tx - halfW, tx + halfW, ry, pal.dreadArmorDark);
    s.hline(tx - halfW + 1, tx + halfW - 1, ry + 1, pal.dreadArmorLight);
    s.setPixel(tx - 3, ry + 1, pal.dreadTrimLight);
    s.setPixel(tx + 4, ry + 1, pal.dreadTrimLight);
  }

  // Crimson velvet tabard strip hanging between tassets
  s.fillRect(tx - 2, ty + 8, 5, 7, pal.dreadPlumeDark);
  s.vline(tx, ty + 8, ty + 14, pal.dreadPlumeMid);
  s.hline(tx - 2, tx + 2, ty + 14, pal.dreadTrimLight);

  // 4. Massive Spiked Pauldrons (Left & Right Shoulder Plates)
  for (const side of [-1, 1]) {
    const px = tx + side * 10;
    const py = ty - 6;
    s.fillEllipse(px, py, 5, 5, pal.dreadArmorDark);
    s.fillEllipse(px + (side > 0 ? 1 : 0), py - 1, 4, 4, pal.dreadArmorMid);
    s.hline(px - 3, px + 3, py - 3, pal.dreadArmorLight);
    s.hline(px - 4, px + 4, py + 3, pal.dreadTrimMid);
    // Shoulder spikes
    s.line(px, py - 4, px + side * 3, py - 9, pal.dreadArmorHighlight, 2);
    s.setPixel(px + side * 3, py - 9, '#ffffff');
    s.line(px + side * 3, py - 1, px + side * 7, py - 3, pal.dreadArmorLight, 2);
  }

  // 5. Horned Great-Helm & Burning Crimson Visor
  s.fillRect(hx - 5, hy - 5, 10, 10, pal.dreadArmorDark);
  s.fillRect(hx - 4, hy - 4, 9, 8, pal.dreadArmorMid);
  s.hline(hx - 3, hx + 3, hy - 4, pal.dreadArmorLight);
  // Gold crown trim & faceplate cross
  s.hline(hx - 4, hx + 4, hy - 3, pal.dreadTrimLight);
  s.vline(hx + 2, hy - 3, hy + 4, pal.dreadTrimMid);
  // Menacing crimson eye slit
  s.hline(hx - 2, hx + 4, hy, pal.dreadPlumeMid);
  s.hline(hx, hx + 3, hy, pal.dreadPlumeLight);
  if (pose.eyeFlare) {
    s.setPixel(hx + 2, hy, '#ffffff');
    s.hline(hx - 1, hx + 5, hy - 1, pal.dreadPlumeLight);
  }
  // Curved Bull/Demon Horns on Great-Helm
  s.line(hx - 3, hy - 3, hx - 9, hy - 9, pal.dreadTrimMid, 2);
  s.line(hx - 9, hy - 9, hx - 6, hy - 12, pal.dreadTrimLight, 1);
  s.line(hx + 3, hy - 3, hx + 9, hy - 9, pal.dreadTrimMid, 2);
  s.line(hx + 9, hy - 9, hx + 11, hy - 12, '#ffffff', 1);

  // 6. Heavy Gothic Pavise / Tower Shield on Off-Arm
  const shX = tx + 10 + (pose.shieldOffX || 0);
  const shY = ty + 2 + (pose.shieldOffY || 0);
  s.fillRect(shX - 4, shY - 10, 8, 20, pal.dreadArmorDeep);
  s.fillRect(shX - 3, shY - 9, 6, 18, pal.dreadArmorMid);
  s.strokeRect(shX - 4, shY - 10, 8, 20, pal.dreadTrimMid);
  s.vline(shX + 3, shY - 9, shY + 8, pal.dreadTrimLight);
  // Spiked lion/skull boss in center of tower shield
  s.fillCircle(shX, shY, 2, pal.dreadTrimLight);
  s.setPixel(shX + 1, shY - 1, '#ffffff');

  // 7. Giant Crescent Executioner Halberd / Poleaxe
  renderPossessedHalberd(s, tx, ty, pose, pal, weaponPal);

  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function renderPossessedHalberd(s, tx, ty, pose, pal, weaponPal) {
  const mode = pose.halberdMode || 'GROUNDED';

  if (mode === 'GROUNDED') {
    const hx = tx + 15;
    const hy = ty + (pose.halberdOffY || 0);
    // Gauntlet holding shaft
    s.line(tx + 8, ty - 2, hx, hy, pal.dreadArmorLight, 3);
    // Vertical iron-shod polearm shaft from y=6 down to y=58
    s.vline(hx, 6, 58, weaponPal.woodDark);
    s.vline(hx + 1, 6, 58, weaponPal.woodLight);
    s.fillRect(hx - 1, 56, 3, 3, pal.dreadTrimLight);
    // Top spear spike
    s.fillPolygon(
      [
        [hx - 2, 12],
        [hx + 1, 2],
        [hx + 3, 12]
      ],
      weaponPal.axeBladeEdge
    );
    // Giant crescent halberd axe-head facing right
    drawHalberdBladeAt(s, hx + 1, 16, 1, 0, pal, weaponPal);
    return;
  }

  let shaftX0 = tx - 8;
  let shaftY0 = ty + 6;
  let shaftX1 = tx + 22;
  let shaftY1 = ty - 14;
  let dirX = 0.82;
  let dirY = -0.57;

  if (mode === 'CARRY') {
    const a = pose.halberdAngle || -0.55;
    dirX = Math.cos(a);
    dirY = Math.sin(a);
    shaftX0 = Math.round(tx - dirX * 14);
    shaftY0 = Math.round(ty + 2 - dirY * 14);
    shaftX1 = Math.round(tx + dirX * 26);
    shaftY1 = Math.round(ty + 2 + dirY * 26);
  } else if (mode === 'OVERHEAD_1') {
    dirX = -0.45;
    dirY = -0.89;
    shaftX0 = tx + 8;
    shaftY0 = ty + 2;
    shaftX1 = tx - 10;
    shaftY1 = 4;
  } else if (mode === 'OVERHEAD_2') {
    dirX = -0.78;
    dirY = -0.62;
    shaftX0 = tx + 6;
    shaftY0 = ty - 2;
    shaftX1 = 6;
    shaftY1 = 5;
  } else if (mode === 'CLEAVE_ARC') {
    dirX = 0.96;
    dirY = 0.28;
    shaftX0 = tx - 6;
    shaftY0 = ty - 4;
    shaftX1 = 66;
    shaftY1 = ty + 8;
  } else if (mode === 'CLEAVE_SLAM') {
    dirX = 0.92;
    dirY = 0.39;
    shaftX0 = tx - 4;
    shaftY0 = ty + 2;
    shaftX1 = 65;
    shaftY1 = 55;
  } else if (mode === 'CLEAVE_RECOVER') {
    dirX = 0.95;
    dirY = 0.31;
    shaftX0 = tx - 4;
    shaftY0 = ty;
    shaftX1 = 62;
    shaftY1 = 46;
  }

  // Draw sweeping 180-degree metallic cleave arc trail
  if (pose.cleaveArc) {
    for (let r = 24; r <= 32; r += 2) {
      for (let a = -1.3; a <= 0.45; a += 0.08) {
        const ax = Math.round(tx + 4 + Math.cos(a) * r);
        const ay = Math.round(ty - 2 + Math.sin(a) * r);
        s.setPixel(ax, ay, r >= 30 ? '#ffffff' : weaponPal.enchantBright);
      }
    }
  }

  // Ground impact shockwave sparks on slam
  if (pose.cleaveImpact) {
    s.fillCircle(60, 56, 4, weaponPal.flameYellow);
    s.fillCircle(60, 56, 2, '#ffffff');
    s.line(54, 57, 48, 50, weaponPal.flameOrange, 1);
    s.line(62, 57, 69, 49, weaponPal.flameYellow, 1);
  }

  // Gauntlet arm reaching to shaft
  const midX = Math.round((shaftX0 + shaftX1) * 0.45);
  const midY = Math.round((shaftY0 + shaftY1) * 0.45);
  s.line(tx - 6, ty - 4, midX, midY, pal.dreadArmorMid, 3);
  s.setPixel(midX, midY, pal.dreadTrimLight);

  // Halberd pole shaft
  s.line(shaftX0, shaftY0, shaftX1, shaftY1, weaponPal.woodDark, 3);
  s.line(shaftX0, shaftY0, shaftX1, shaftY1, weaponPal.woodLight, 1);

  // Crescent Halberd Head near tip
  const headX = Math.round(shaftX1 - dirX * 5);
  const headY = Math.round(shaftY1 - dirY * 5);
  drawHalberdBladeAt(s, headX, headY, -dirY, dirX, pal, weaponPal);

  // Spear tip
  s.line(headX, headY, shaftX1 + dirX * 3, shaftY1 + dirY * 3, weaponPal.axeBladeEdge, 2);
  s.setPixel(Math.round(shaftX1 + dirX * 3), Math.round(shaftY1 + dirY * 3), '#ffffff');
}

function drawHalberdBladeAt(s, hx, hy, perpX, perpY, pal, weaponPal) {
  const ax = -perpY;
  const ay = perpX;

  // Main crescent battle-blade
  const p1 = [hx - ax * 4 + perpX * 2, hy - ay * 4 + perpY * 2];
  const p2 = [hx + ax * 6 + perpX * 10, hy + ay * 6 + perpY * 10];
  const p3 = [hx + ax * 1 + perpX * 12, hy + ay * 1 + perpY * 12];
  const p4 = [hx - ax * 6 + perpX * 9, hy - ay * 6 + perpY * 9];

  s.fillPolygon([p1, p2, p3, p4], weaponPal.axeBladeMid);
  s.line(p2[0], p2[1], p3[0], p3[1], weaponPal.axeBladeEdge, 2);
  s.line(p3[0], p3[1], p4[0], p4[1], weaponPal.axeBladeEdge, 2);
  s.setPixel(Math.round(p3[0]), Math.round(p3[1]), '#ffffff');

  // Back armour-piercing fluke spike
  const b1 = [hx + ax * 2 - perpX * 2, hy + ay * 2 - perpY * 2];
  const b2 = [hx - ax * 1 - perpX * 7, hy - ay * 1 - perpY * 7];
  const b3 = [hx - ax * 3 - perpX * 2, hy - ay * 3 - perpY * 2];
  s.fillPolygon([b1, b2, b3], weaponPal.axeBladeMid);
  s.setPixel(Math.round(b2[0]), Math.round(b2[1]), weaponPal.axeBladeEdge);

  // Gold socket collar
  s.fillCircle(hx, hy, 2, pal.dreadTrimLight);
}

function renderPossessedArmourExplosion(s, stage, pal, weaponPal) {
  const cx = 36;
  const cy = 32;
  const spread = stage * 7;

  // Possessed crimson/gold soul core bursting inside the hollow armour
  s.fillCircle(cx, cy, 11 - stage * 2, weaponPal.flameRed);
  s.fillCircle(cx, cy, 7 - stage, weaponPal.flameOrange);
  s.fillCircle(cx, cy, 4, '#ffffff');

  // Flying Great-Helm (up-left)
  const hx = cx - 4 - Math.round(spread * 0.6);
  const hy = cy - 12 - spread;
  s.fillRect(hx - 4, hy - 4, 8, 7, pal.dreadArmorMid);
  s.hline(hx - 3, hx + 3, hy - 3, pal.dreadTrimLight);
  s.line(hx + 2, hy - 3, hx + 7, hy - 8, pal.dreadTrimLight, 2);

  // Flying Left & Right Spiked Pauldrons
  s.fillCircle(cx - 10 - spread, cy - 4, 4, pal.dreadArmorLight);
  s.fillCircle(cx + 10 + spread, cy - 6, 4, pal.dreadArmorLight);

  // Shattered Cuirass & Greaves (downward)
  s.fillRect(cx - 6 - Math.round(spread * 0.4), cy + 4 + Math.round(spread * 0.5), 7, 6, pal.dreadArmorDark);
  s.fillRect(cx + 4 + Math.round(spread * 0.5), cy + 6 + Math.round(spread * 0.6), 6, 5, pal.dreadArmorMid);
}

// ============================================================================
// 3. OSSUARY BONE PILLAR & HAUNTED CHANDELIER
// ============================================================================

function createBonePillarPoses() {
  return {
    bpillar_idle_0: { jawOpen: 0, eyeGlow: 0 },
    bpillar_idle_1: { jawOpen: 0, eyeGlow: 1 },
    bpillar_charge_0: { jawOpen: 1, eyeGlow: 2 },
    bpillar_charge_1: { jawOpen: 2, eyeGlow: 3 },
    bpillar_fire_0: { jawOpen: 3, eyeGlow: 3, muzzleFlash: true },
    bpillar_fire_1: { jawOpen: 1, eyeGlow: 2, muzzleFlash: false }
  };
}

function renderBonePillarPose(pose, undeadPal, weaponPal) {
  const s = new PixelSurface(36, 48);
  const cx = 18;

  // Stone & bone base pedestal
  s.fillRect(6, 42, 24, 5, undeadPal.boneShadow);
  s.hline(7, 28, 42, undeadPal.boneMid);

  // Stack of 2 giant horned dragon/demon skulls
  for (let idx = 0; idx < 2; idx++) {
    const sy = idx === 0 ? 13 : 31;
    const jaw = idx === 1 ? pose.jawOpen || 0 : Math.max(0, (pose.jawOpen || 0) - 1);

    // Cranium dome
    s.fillEllipse(cx, sy - 2, 10, 7, undeadPal.boneDark);
    s.fillEllipse(cx + 1, sy - 3, 8, 5, undeadPal.boneMid);
    s.fillEllipse(cx + 2, sy - 4, 6, 3, undeadPal.boneLight);
    s.hline(cx - 2, cx + 5, sy - 6, undeadPal.boneHighlight);

    // Swept-back ossuary horns
    s.line(cx - 4, sy - 5, cx - 12, sy - 10, undeadPal.boneMid, 2);
    s.line(cx - 4, sy - 6, cx - 12, sy - 10, undeadPal.boneHighlight, 1);

    // Snout & fangs
    s.fillRect(cx - 6, sy + 1, 15, 4, undeadPal.boneLight);
    for (let tx = cx - 3; tx <= cx + 7; tx += 3) {
      s.setPixel(tx, sy + 5, undeadPal.boneHighlight);
    }

    // Lower jaw
    s.fillRect(cx - 5, sy + 5 + jaw, 13, 3, undeadPal.boneMid);
    s.hline(cx - 4, cx + 6, sy + 5 + jaw, undeadPal.boneLight);

    // Eye socket (dark or blazing with hellfire)
    s.fillRect(cx + 2, sy - 2, 4, 3, undeadPal.outline);
    if (pose.eyeGlow >= 1) {
      s.fillRect(cx + 3, sy - 2, 2, 2, undeadPal.eyeGlowDark);
    }
    if (pose.eyeGlow >= 2) {
      s.fillRect(cx + 3, sy - 2, 3, 2, undeadPal.eyeGlowBright);
      s.setPixel(cx + 4, sy - 2, weaponPal.flameYellow);
    }
    if (pose.eyeGlow >= 3) {
      s.setPixel(cx + 4, sy - 2, '#ffffff');
    }

    // Fireball muzzle flash inside open jaws
    if (pose.muzzleFlash && idx === 1) {
      s.fillCircle(cx + 9, sy + 4, 4, weaponPal.flameOrange);
      s.fillCircle(cx + 9, sy + 4, 2, '#ffffff');
    }
  }

  applyOutline(s, undeadPal.outline, false);
  s.flush();
  return s;
}

function createHauntedChandelierPoses() {
  return {
    hchand_0: { flamePhase: 0 },
    hchand_1: { flamePhase: 1 },
    hchand_2: { flamePhase: 2 }
  };
}

function renderHauntedChandelierPose(pose, castlePal, weaponPal) {
  const s = new PixelSurface(48, 36);
  const cx = 24;
  const fp = pose.flamePhase || 0;

  // Suspension chain & wrought-iron hub
  s.vline(cx, 0, 18, castlePal.dreadTrimMid);
  s.vline(cx - 1, 0, 18, castlePal.dreadArmorDark);

  // Diagonal wrought-iron support struts
  s.line(cx, 6, 8, 22, castlePal.dreadArmorMid, 1);
  s.line(cx, 6, 40, 22, castlePal.dreadArmorMid, 1);

  // Ornate tiered iron & gold chandelier ring
  s.fillRect(6, 21, 36, 5, castlePal.dreadArmorDark);
  s.hline(7, 40, 22, castlePal.dreadTrimMid);
  s.hline(9, 38, 23, castlePal.dreadTrimLight);

  // Possessed grinning iron gargoyle boss in center
  s.fillCircle(cx, 23, 5, castlePal.dreadArmorMid);
  s.fillCircle(cx, 22, 4, castlePal.dreadTrimMid);
  s.setPixel(cx - 2, 22, weaponPal.enchantBright);
  s.setPixel(cx + 2, 22, weaponPal.enchantBright);
  // Bottom iron spike finial
  s.fillPolygon(
    [
      [cx - 3, 26],
      [cx + 3, 26],
      [cx, 33]
    ],
    castlePal.dreadTrimLight
  );

  // 5 flickering spectral candles along the chandelier rim
  const candleXs = [8, 16, 24, 32, 40];
  for (let i = 0; i < candleXs.length; i++) {
    const kx = candleXs[i];
    // Candle sconce dish & wax pillar
    s.hline(kx - 2, kx + 2, 20, castlePal.dreadTrimLight);
    s.fillRect(kx - 1, 15, 3, 5, '#d8ccb8');
    s.vline(kx, 15, 19, '#ffffff');

    // Spectral blue-cyan flame dancing above each candle
    const sway = ((i + fp) % 3) - 1;
    const fh = 5 + ((i + fp) & 1);
    s.fillEllipse(kx + sway, 13, 2, Math.floor(fh * 0.5), weaponPal.holyBlueMid);
    s.vline(kx + sway, 14 - fh, 14, weaponPal.enchantBright);
    s.setPixel(kx, 14, '#ffffff');
  }

  applyOutline(s, castlePal.outline, false);
  s.flush();
  return s;
}

// ============================================================================
// 4. DETACHED ARMOUR & WRAITH DEBRIS PIECES (For Death Sequences)
// ============================================================================

function wrapDebris(surface) {
  applyOutline(surface, PALETTES.CASTLE_FOES.outline, false);
  surface.flush();
  return {
    canvas: surface.canvas,
    surface,
    width: surface.width,
    height: surface.height
  };
}

function buildHelmDebris(pal) {
  const s = new PixelSurface(14, 14);
  s.fillRect(4, 5, 6, 6, pal.dreadArmorMid);
  s.hline(4, 9, 5, pal.dreadArmorLight);
  s.hline(5, 9, 7, pal.dreadTrimLight);
  // Horn & plume
  s.line(8, 5, 12, 2, pal.dreadTrimLight, 2);
  s.line(4, 5, 1, 8, pal.dreadPlumeMid, 2);
  return wrapDebris(s);
}

function buildPauldronDebris(pal) {
  const s = new PixelSurface(12, 12);
  s.fillEllipse(6, 7, 4, 3, pal.dreadArmorMid);
  s.hline(3, 9, 5, pal.dreadArmorLight);
  s.hline(2, 10, 9, pal.dreadTrimMid);
  s.line(6, 4, 8, 1, pal.dreadArmorHighlight, 2);
  return wrapDebris(s);
}

function buildCuirassDebris(pal) {
  const s = new PixelSurface(14, 14);
  s.fillPolygon(
    [
      [3, 3],
      [11, 3],
      [9, 11],
      [5, 11]
    ],
    pal.dreadArmorMid
  );
  s.vline(7, 3, 10, pal.dreadArmorHighlight);
  s.hline(3, 11, 3, pal.dreadTrimLight);
  return wrapDebris(s);
}

function buildGreaveDebris(pal) {
  const s = new PixelSurface(10, 12);
  s.fillRect(3, 2, 4, 7, pal.dreadArmorMid);
  s.vline(5, 2, 8, pal.dreadArmorLight);
  s.fillRect(2, 8, 6, 2, pal.dreadTrimMid);
  return wrapDebris(s);
}

function buildHalberdDebris(pal, weaponPal) {
  const s = new PixelSurface(16, 16);
  s.line(2, 13, 13, 2, weaponPal.woodLight, 2);
  s.fillPolygon(
    [
      [7, 4],
      [13, 2],
      [14, 9],
      [9, 10]
    ],
    weaponPal.axeBladeMid
  );
  s.line(13, 2, 14, 9, '#ffffff', 1);
  return wrapDebris(s);
}

function buildShieldDebris(pal) {
  const s = new PixelSurface(12, 14);
  s.fillPolygon(
    [
      [3, 2],
      [9, 2],
      [9, 8],
      [6, 12],
      [3, 8]
    ],
    pal.wraithCapeMid
  );
  s.hline(3, 9, 2, pal.wraithLight);
  s.vline(6, 3, 10, pal.dreadTrimLight);
  s.hline(4, 8, 6, pal.dreadTrimLight);
  return wrapDebris(s);
}

function buildWraithWispDebris(pal) {
  const s = new PixelSurface(12, 12);
  s.fillCircle(6, 6, 4, pal.wraithMid);
  s.fillCircle(6, 6, 2, pal.wraithGlow);
  s.setPixel(6, 6, '#ffffff');
  return wrapDebris(s);
}