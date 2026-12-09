/**
 * Procedural 16-bit Pixel-Art Sprite Sheet Generator for the Monster Hunter:
 * VALERIUS VANCE — Scourge of the Sanguine Order.
 *
 * Every frame is rendered onto a 64x48 PixelSurface with crisp 16-bit shading,
 * dark outlines, billowing crimson greatcloak, silver pauldrons, midnight leather
 * brigandine, cross baldric, cuffed boots, and exact gauntlet anchor coordinates
 * (`meta.handX`, `meta.handY`) for 8-directional morningstar whip attachment.
 *
 * Coordinate alignment with HUNTER_CONFIG:
 *   Hitbox is 14x34. Sprite is drawn at (hunter.x - 25, hunter.y - 10).
 *   Therefore on the 64x48 canvas:
 *     - Character center X = 32
 *     - Standing head top Y = 10
 *     - Standing boot soles Y = 44
 */

import { PixelSurface, applyOutline } from './pixel_surface.js';
import { PALETTES } from '../data/palettes.js';

export const HUNTER_ANIMS = {
  IDLE: {
    name: 'IDLE',
    frames: ['idle_0', 'idle_1', 'idle_2', 'idle_3'],
    frameDuration: 0.16,
    loop: true
  },
  WALK: {
    name: 'WALK',
    frames: ['walk_0', 'walk_1', 'walk_2', 'walk_3', 'walk_4', 'walk_5'],
    frameDuration: 0.095,
    loop: true
  },
  JUMP_RISE: {
    name: 'JUMP_RISE',
    frames: ['jump_rise_0', 'jump_rise_1'],
    frameDuration: 0.12,
    loop: false
  },
  JUMP_FALL: {
    name: 'JUMP_FALL',
    frames: ['jump_fall_0', 'jump_fall_1'],
    frameDuration: 0.12,
    loop: true
  },
  CROUCH: {
    name: 'CROUCH',
    frames: ['crouch_0', 'crouch_1'],
    frameDuration: 0.22,
    loop: true
  },
  CROUCH_ATTACK: {
    name: 'CROUCH_ATTACK',
    frames: ['crouch_atk_0', 'crouch_atk_1', 'crouch_atk_2'],
    frameDuration: 0.08,
    loop: false
  },
  STAIRS_ASCEND: {
    name: 'STAIRS_ASCEND',
    frames: ['stairs_up_0', 'stairs_up_1', 'stairs_up_2', 'stairs_up_3'],
    frameDuration: 0.1,
    loop: true
  },
  STAIRS_DESCEND: {
    name: 'STAIRS_DESCEND',
    frames: ['stairs_down_0', 'stairs_down_1', 'stairs_down_2', 'stairs_down_3'],
    frameDuration: 0.1,
    loop: true
  },
  ATTACK_RIGHT: {
    name: 'ATTACK_RIGHT',
    frames: ['atk_right_0', 'atk_right_1', 'atk_right_2'],
    frameDuration: 0.09,
    loop: false
  },
  ATTACK_UP_RIGHT: {
    name: 'ATTACK_UP_RIGHT',
    frames: ['atk_upright_0', 'atk_upright_1', 'atk_upright_2'],
    frameDuration: 0.09,
    loop: false
  },
  ATTACK_UP: {
    name: 'ATTACK_UP',
    frames: ['atk_up_0', 'atk_up_1', 'atk_up_2'],
    frameDuration: 0.09,
    loop: false
  },
  ATTACK_DOWN_RIGHT: {
    name: 'ATTACK_DOWN_RIGHT',
    frames: ['atk_downright_0', 'atk_downright_1', 'atk_downright_2'],
    frameDuration: 0.09,
    loop: false
  },
  ATTACK_DOWN: {
    name: 'ATTACK_DOWN',
    frames: ['atk_down_0', 'atk_down_1', 'atk_down_2'],
    frameDuration: 0.09,
    loop: false
  },
  BRANDISH: {
    name: 'BRANDISH',
    frames: ['brandish_0', 'brandish_1', 'brandish_2', 'brandish_3'],
    frameDuration: 0.07,
    loop: true
  },
  GRAPPLE_SWING: {
    name: 'GRAPPLE_SWING',
    frames: ['grapple_0', 'grapple_1', 'grapple_2'],
    frameDuration: 0.12,
    loop: false
  },
  THROW_SUB: {
    name: 'THROW_SUB',
    frames: ['throw_0', 'throw_1', 'throw_2'],
    frameDuration: 0.075,
    loop: false
  },
  HURT: {
    name: 'HURT',
    frames: ['hurt_0', 'hurt_1'],
    frameDuration: 0.12,
    loop: true
  },
  VICTORY: {
    name: 'VICTORY',
    frames: ['victory_0', 'victory_1', 'victory_2', 'victory_3'],
    frameDuration: 0.14,
    loop: true
  }
};

const FRAME_W = 64;
const FRAME_H = 48;

/**
 * Builds all right-facing, left-facing, and hit-flashed sprite frames for Valerius Vance.
 */
export function buildHunterSprites(palettes = PALETTES) {
  const pal = palettes.HUNTER || PALETTES.HUNTER;
  const framesRight = {};
  const framesLeft = {};
  const framesFlashRight = {};
  const framesFlashLeft = {};

  const poseConfigs = createHunterPoseTable();

  for (const [frameId, pose] of Object.entries(poseConfigs)) {
    const surfaceRight = renderHunterPose(pose, pal);
    const surfaceLeft = surfaceRight.flipHorizontal();
    const flashRight = surfaceRight.createFlashVariant(
      PALETTES.FLASH_WHITE.primary,
      PALETTES.FLASH_CRIMSON.primary,
      PALETTES.VOID_BLACK
    );
    const flashLeft = surfaceLeft.createFlashVariant(
      PALETTES.FLASH_WHITE.primary,
      PALETTES.FLASH_CRIMSON.primary,
      PALETTES.VOID_BLACK
    );

    framesRight[frameId] = {
      id: frameId,
      canvas: surfaceRight.toCanvas(),
      surface: surfaceRight,
      handX: surfaceRight.meta.handX,
      handY: surfaceRight.meta.handY
    };

    framesLeft[frameId] = {
      id: frameId,
      canvas: surfaceLeft.toCanvas(),
      surface: surfaceLeft,
      handX: surfaceLeft.meta.handX,
      handY: surfaceLeft.meta.handY
    };

    framesFlashRight[frameId] = {
      id: frameId,
      canvas: flashRight.toCanvas(),
      surface: flashRight,
      handX: flashRight.meta.handX,
      handY: flashRight.meta.handY
    };

    framesFlashLeft[frameId] = {
      id: frameId,
      canvas: flashLeft.toCanvas(),
      surface: flashLeft,
      handX: flashLeft.meta.handX,
      handY: flashLeft.meta.handY
    };
  }

  return {
    width: FRAME_W,
    height: FRAME_H,
    anims: HUNTER_ANIMS,
    right: framesRight,
    left: framesLeft,
    flashRight: framesFlashRight,
    flashLeft: framesFlashLeft,
    getFrame(frameId, facing = 1, flash = false) {
      const table = flash
        ? facing >= 0
          ? framesFlashRight
          : framesFlashLeft
        : facing >= 0
        ? framesRight
        : framesLeft;
      return table[frameId] || table.idle_0;
    }
  };
}

/**
 * Defines skeletal joint offsets, cape wave phase, leg positions, torso lean,
 * and arm/weapon gauntlet coordinates for every animation frame.
 */
function createHunterPoseTable() {
  return {
    // --- IDLE (breathing & billowing crimson greatcloak) ---
    idle_0: {
      torsoX: 32,
      torsoY: 22,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 0,
      cloakLift: 0,
      leftFoot: { x: 28, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 36, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 27, y: 27, elbowX: 27, elbowY: 23 },
      frontHand: { x: 38, y: 26, elbowX: 35, elbowY: 23, holdWhipIdle: true }
    },
    idle_1: {
      torsoX: 32,
      torsoY: 22,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 1,
      leftFoot: { x: 28, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 36, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 27, y: 27, elbowX: 27, elbowY: 23 },
      frontHand: { x: 38, y: 26, elbowX: 35, elbowY: 23, holdWhipIdle: true }
    },
    idle_2: {
      torsoX: 32,
      torsoY: 23,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 2,
      cloakLift: 2,
      leftFoot: { x: 28, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 36, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 27, y: 28, elbowX: 27, elbowY: 24 },
      frontHand: { x: 38, y: 27, elbowX: 35, elbowY: 24, holdWhipIdle: true }
    },
    idle_3: {
      torsoX: 32,
      torsoY: 22,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 3,
      cloakLift: 1,
      leftFoot: { x: 28, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 36, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 27, y: 27, elbowX: 27, elbowY: 23 },
      frontHand: { x: 38, y: 26, elbowX: 35, elbowY: 23, holdWhipIdle: true }
    },

    // --- WALK CYCLE (6 frames of deliberate gothic stride) ---
    walk_0: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 0,
      cloakLift: 2,
      leftFoot: { x: 25, y: 43, kneeX: 28, kneeY: 36 },
      rightFoot: { x: 39, y: 42, kneeX: 37, kneeY: 35 },
      backHand: { x: 38, y: 26, elbowX: 35, elbowY: 22 },
      frontHand: { x: 27, y: 27, elbowX: 29, elbowY: 23, holdWhipIdle: true }
    },
    walk_1: {
      torsoX: 33,
      torsoY: 21,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 3,
      leftFoot: { x: 28, y: 43, kneeX: 30, kneeY: 36 },
      rightFoot: { x: 37, y: 40, kneeX: 37, kneeY: 34 },
      backHand: { x: 36, y: 27, elbowX: 34, elbowY: 22 },
      frontHand: { x: 30, y: 27, elbowX: 30, elbowY: 23, holdWhipIdle: true }
    },
    walk_2: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 2,
      cloakLift: 2,
      leftFoot: { x: 32, y: 43, kneeX: 33, kneeY: 36 },
      rightFoot: { x: 34, y: 42, kneeX: 35, kneeY: 35 },
      backHand: { x: 31, y: 27, elbowX: 31, elbowY: 23 },
      frontHand: { x: 35, y: 26, elbowX: 33, elbowY: 23, holdWhipIdle: true }
    },
    walk_3: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 3,
      cloakLift: 2,
      leftFoot: { x: 39, y: 42, kneeX: 37, kneeY: 35 },
      rightFoot: { x: 25, y: 43, kneeX: 28, kneeY: 36 },
      backHand: { x: 27, y: 27, elbowX: 29, elbowY: 23 },
      frontHand: { x: 39, y: 25, elbowX: 36, elbowY: 22, holdWhipIdle: true }
    },
    walk_4: {
      torsoX: 33,
      torsoY: 21,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 0,
      cloakLift: 3,
      leftFoot: { x: 37, y: 40, kneeX: 37, kneeY: 34 },
      rightFoot: { x: 28, y: 43, kneeX: 30, kneeY: 36 },
      backHand: { x: 29, y: 27, elbowX: 30, elbowY: 23 },
      frontHand: { x: 37, y: 26, elbowX: 35, elbowY: 22, holdWhipIdle: true }
    },
    walk_5: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 2,
      leftFoot: { x: 34, y: 42, kneeX: 35, kneeY: 35 },
      rightFoot: { x: 32, y: 43, kneeX: 33, kneeY: 36 },
      backHand: { x: 34, y: 27, elbowX: 33, elbowY: 23 },
      frontHand: { x: 33, y: 27, elbowX: 32, elbowY: 23, holdWhipIdle: true }
    },

    // --- JUMP & FALL ---
    jump_rise_0: {
      torsoX: 32,
      torsoY: 19,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 1,
      cloakLift: -2,
      leftFoot: { x: 27, y: 37, kneeX: 30, kneeY: 31 },
      rightFoot: { x: 36, y: 35, kneeX: 38, kneeY: 29 },
      backHand: { x: 26, y: 21, elbowX: 28, elbowY: 19 },
      frontHand: { x: 39, y: 22, elbowX: 36, elbowY: 20, holdWhipIdle: true }
    },
    jump_rise_1: {
      torsoX: 32,
      torsoY: 18,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 2,
      cloakLift: -1,
      leftFoot: { x: 28, y: 35, kneeX: 31, kneeY: 29 },
      rightFoot: { x: 35, y: 34, kneeX: 38, kneeY: 28 },
      backHand: { x: 25, y: 20, elbowX: 28, elbowY: 18 },
      frontHand: { x: 40, y: 21, elbowX: 36, elbowY: 19, holdWhipIdle: true }
    },
    jump_fall_0: {
      torsoX: 32,
      torsoY: 20,
      headOffX: 1,
      headOffY: 1,
      cloakWave: 2,
      cloakLift: 6,
      leftFoot: { x: 28, y: 42, kneeX: 29, kneeY: 34 },
      rightFoot: { x: 37, y: 40, kneeX: 37, kneeY: 33 },
      backHand: { x: 25, y: 17, elbowX: 27, elbowY: 20 },
      frontHand: { x: 39, y: 23, elbowX: 36, elbowY: 20, holdWhipIdle: true }
    },
    jump_fall_1: {
      torsoX: 32,
      torsoY: 20,
      headOffX: 1,
      headOffY: 1,
      cloakWave: 3,
      cloakLift: 7,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 35 },
      rightFoot: { x: 36, y: 41, kneeX: 36, kneeY: 34 },
      backHand: { x: 24, y: 16, elbowX: 27, elbowY: 19 },
      frontHand: { x: 40, y: 23, elbowX: 36, elbowY: 20, holdWhipIdle: true }
    },

    // --- CROUCH & CROUCH ATTACK ---
    crouch_0: {
      torsoX: 33,
      torsoY: 30,
      crouch: true,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 0,
      cloakLift: -2,
      leftFoot: { x: 27, y: 43, kneeX: 27, kneeY: 39 },
      rightFoot: { x: 38, y: 43, kneeX: 40, kneeY: 37 },
      backHand: { x: 29, y: 35, elbowX: 29, elbowY: 31 },
      frontHand: { x: 39, y: 34, elbowX: 36, elbowY: 31, holdWhipIdle: true }
    },
    crouch_1: {
      torsoX: 33,
      torsoY: 30,
      crouch: true,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: -1,
      leftFoot: { x: 27, y: 43, kneeX: 27, kneeY: 39 },
      rightFoot: { x: 38, y: 43, kneeX: 40, kneeY: 37 },
      backHand: { x: 29, y: 35, elbowX: 29, elbowY: 31 },
      frontHand: { x: 39, y: 34, elbowX: 36, elbowY: 31, holdWhipIdle: true }
    },
    crouch_atk_0: {
      torsoX: 31,
      torsoY: 30,
      crouch: true,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 1,
      leftFoot: { x: 27, y: 43, kneeX: 27, kneeY: 39 },
      rightFoot: { x: 38, y: 43, kneeX: 40, kneeY: 37 },
      backHand: { x: 35, y: 33, elbowX: 33, elbowY: 31 },
      frontHand: { x: 23, y: 28, elbowX: 27, elbowY: 30 }
    },
    crouch_atk_1: {
      torsoX: 35,
      torsoY: 30,
      crouch: true,
      headOffX: 2,
      headOffY: 0,
      cloakWave: 2,
      cloakLift: 3,
      leftFoot: { x: 27, y: 43, kneeX: 27, kneeY: 39 },
      rightFoot: { x: 39, y: 43, kneeX: 41, kneeY: 37 },
      backHand: { x: 27, y: 33, elbowX: 30, elbowY: 31 },
      frontHand: { x: 46, y: 31, elbowX: 40, elbowY: 30 }
    },
    crouch_atk_2: {
      torsoX: 34,
      torsoY: 30,
      crouch: true,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 3,
      cloakLift: 2,
      leftFoot: { x: 27, y: 43, kneeX: 27, kneeY: 39 },
      rightFoot: { x: 39, y: 43, kneeX: 41, kneeY: 37 },
      backHand: { x: 28, y: 34, elbowX: 30, elbowY: 31 },
      frontHand: { x: 44, y: 32, elbowX: 39, elbowY: 31 }
    },

    // --- STAIRS ASCEND & DESCEND ---
    stairs_up_0: {
      torsoX: 33,
      torsoY: 21,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 1,
      cloakLift: 1,
      leftFoot: { x: 28, y: 43, kneeX: 30, kneeY: 36 },
      rightFoot: { x: 38, y: 39, kneeX: 38, kneeY: 33 },
      backHand: { x: 36, y: 25, elbowX: 34, elbowY: 22 },
      frontHand: { x: 29, y: 26, elbowX: 30, elbowY: 23, holdWhipIdle: true }
    },
    stairs_up_1: {
      torsoX: 33,
      torsoY: 20,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 2,
      cloakLift: 2,
      leftFoot: { x: 31, y: 42, kneeX: 32, kneeY: 35 },
      rightFoot: { x: 36, y: 41, kneeX: 36, kneeY: 34 },
      backHand: { x: 33, y: 25, elbowX: 32, elbowY: 22 },
      frontHand: { x: 33, y: 25, elbowX: 32, elbowY: 22, holdWhipIdle: true }
    },
    stairs_up_2: {
      torsoX: 33,
      torsoY: 21,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 3,
      cloakLift: 1,
      leftFoot: { x: 38, y: 39, kneeX: 38, kneeY: 33 },
      rightFoot: { x: 28, y: 43, kneeX: 30, kneeY: 36 },
      backHand: { x: 28, y: 26, elbowX: 30, elbowY: 23 },
      frontHand: { x: 38, y: 24, elbowX: 35, elbowY: 22, holdWhipIdle: true }
    },
    stairs_up_3: {
      torsoX: 33,
      torsoY: 20,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 0,
      cloakLift: 2,
      leftFoot: { x: 36, y: 41, kneeX: 36, kneeY: 34 },
      rightFoot: { x: 31, y: 42, kneeX: 32, kneeY: 35 },
      backHand: { x: 32, y: 25, elbowX: 31, elbowY: 22 },
      frontHand: { x: 35, y: 25, elbowX: 34, elbowY: 22, holdWhipIdle: true }
    },

    stairs_down_0: {
      torsoX: 32,
      torsoY: 22,
      headOffX: 1,
      headOffY: 1,
      cloakWave: 1,
      cloakLift: 3,
      leftFoot: { x: 28, y: 40, kneeX: 30, kneeY: 34 },
      rightFoot: { x: 38, y: 44, kneeX: 37, kneeY: 37 },
      backHand: { x: 27, y: 25, elbowX: 29, elbowY: 22 },
      frontHand: { x: 38, y: 26, elbowX: 35, elbowY: 23, holdWhipIdle: true }
    },
    stairs_down_1: {
      torsoX: 32,
      torsoY: 23,
      headOffX: 1,
      headOffY: 1,
      cloakWave: 2,
      cloakLift: 4,
      leftFoot: { x: 31, y: 42, kneeX: 32, kneeY: 35 },
      rightFoot: { x: 35, y: 43, kneeX: 35, kneeY: 36 },
      backHand: { x: 30, y: 26, elbowX: 30, elbowY: 23 },
      frontHand: { x: 36, y: 26, elbowX: 34, elbowY: 23, holdWhipIdle: true }
    },
    stairs_down_2: {
      torsoX: 32,
      torsoY: 22,
      headOffX: 1,
      headOffY: 1,
      cloakWave: 3,
      cloakLift: 3,
      leftFoot: { x: 38, y: 44, kneeX: 37, kneeY: 37 },
      rightFoot: { x: 28, y: 40, kneeX: 30, kneeY: 34 },
      backHand: { x: 35, y: 25, elbowX: 33, elbowY: 22 },
      frontHand: { x: 30, y: 26, elbowX: 30, elbowY: 23, holdWhipIdle: true }
    },
    stairs_down_3: {
      torsoX: 32,
      torsoY: 23,
      headOffX: 1,
      headOffY: 1,
      cloakWave: 0,
      cloakLift: 4,
      leftFoot: { x: 35, y: 43, kneeX: 35, kneeY: 36 },
      rightFoot: { x: 31, y: 42, kneeX: 32, kneeY: 35 },
      backHand: { x: 33, y: 26, elbowX: 32, elbowY: 23 },
      frontHand: { x: 34, y: 26, elbowX: 33, elbowY: 23, holdWhipIdle: true }
    },

    // --- 8-DIRECTIONAL WHIP ATTACKS ---
    // 1. Forward Strike (RIGHT / LEFT)
    atk_right_0: {
      torsoX: 30,
      torsoY: 22,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 2,
      leftFoot: { x: 26, y: 43, kneeX: 27, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 36, y: 25, elbowX: 34, elbowY: 22 },
      frontHand: { x: 21, y: 18, elbowX: 25, elbowY: 21 }
    },
    atk_right_1: {
      torsoX: 35,
      torsoY: 22,
      headOffX: 2,
      headOffY: 0,
      cloakWave: 2,
      cloakLift: 5,
      leftFoot: { x: 25, y: 43, kneeX: 28, kneeY: 36 },
      rightFoot: { x: 40, y: 43, kneeX: 39, kneeY: 36 },
      backHand: { x: 26, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 47, y: 21, elbowX: 41, elbowY: 21 }
    },
    atk_right_2: {
      torsoX: 34,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 3,
      cloakLift: 3,
      leftFoot: { x: 26, y: 43, kneeX: 28, kneeY: 36 },
      rightFoot: { x: 39, y: 43, kneeX: 38, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 30, elbowY: 23 },
      frontHand: { x: 45, y: 22, elbowX: 40, elbowY: 22 }
    },

    // 2. High Diagonal Strike (UP_RIGHT / UP_LEFT)
    atk_upright_0: {
      torsoX: 30,
      torsoY: 23,
      headOffX: 0,
      headOffY: -1,
      cloakWave: 1,
      cloakLift: 2,
      leftFoot: { x: 26, y: 43, kneeX: 28, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 35, y: 26, elbowX: 33, elbowY: 23 },
      frontHand: { x: 22, y: 24, elbowX: 26, elbowY: 24 }
    },
    atk_upright_1: {
      torsoX: 34,
      torsoY: 21,
      headOffX: 1,
      headOffY: -2,
      cloakWave: 2,
      cloakLift: 5,
      leftFoot: { x: 26, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 39, y: 43, kneeX: 38, kneeY: 36 },
      backHand: { x: 26, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 45, y: 11, elbowX: 39, elbowY: 16 }
    },
    atk_upright_2: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 3,
      cloakLift: 3,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 38, y: 43, kneeX: 37, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 30, elbowY: 23 },
      frontHand: { x: 43, y: 13, elbowX: 38, elbowY: 17 }
    },

    // 3. Heavenward Vertical Strike (UP)
    atk_up_0: {
      torsoX: 31,
      torsoY: 24,
      headOffX: 0,
      headOffY: -1,
      cloakWave: 1,
      cloakLift: 1,
      leftFoot: { x: 27, y: 43, kneeX: 28, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 37, kneeY: 36 },
      backHand: { x: 27, y: 27, elbowX: 29, elbowY: 24 },
      frontHand: { x: 26, y: 27, elbowX: 29, elbowY: 25 }
    },
    atk_up_1: {
      torsoX: 32,
      torsoY: 20,
      headOffX: 0,
      headOffY: -2,
      cloakWave: 2,
      cloakLift: 4,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 35 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 35 },
      backHand: { x: 26, y: 25, elbowX: 28, elbowY: 22 },
      frontHand: { x: 35, y: 6, elbowX: 35, elbowY: 14 }
    },
    atk_up_2: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 0,
      headOffY: -1,
      cloakWave: 3,
      cloakLift: 3,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 35, y: 8, elbowX: 35, elbowY: 15 }
    },

    // 4. Low Diagonal Strike (DOWN_RIGHT / DOWN_LEFT)
    atk_downright_0: {
      torsoX: 31,
      torsoY: 21,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 3,
      leftFoot: { x: 27, y: 42, kneeX: 29, kneeY: 35 },
      rightFoot: { x: 37, y: 42, kneeX: 37, kneeY: 35 },
      backHand: { x: 26, y: 24, elbowX: 28, elbowY: 21 },
      frontHand: { x: 24, y: 14, elbowX: 27, elbowY: 18 }
    },
    atk_downright_1: {
      torsoX: 35,
      torsoY: 23,
      headOffX: 2,
      headOffY: 1,
      cloakWave: 2,
      cloakLift: 6,
      leftFoot: { x: 26, y: 42, kneeX: 29, kneeY: 35 },
      rightFoot: { x: 39, y: 42, kneeX: 39, kneeY: 35 },
      backHand: { x: 25, y: 23, elbowX: 28, elbowY: 21 },
      frontHand: { x: 45, y: 31, elbowX: 39, elbowY: 26 }
    },
    atk_downright_2: {
      torsoX: 34,
      torsoY: 23,
      headOffX: 1,
      headOffY: 1,
      cloakWave: 3,
      cloakLift: 4,
      leftFoot: { x: 27, y: 42, kneeX: 29, kneeY: 35 },
      rightFoot: { x: 38, y: 42, kneeX: 38, kneeY: 35 },
      backHand: { x: 26, y: 24, elbowX: 29, elbowY: 22 },
      frontHand: { x: 43, y: 30, elbowX: 38, elbowY: 25 }
    },

    // 5. Plunging Downward Aerial Strike (DOWN)
    atk_down_0: {
      torsoX: 32,
      torsoY: 18,
      headOffX: 0,
      headOffY: 1,
      cloakWave: 1,
      cloakLift: 6,
      leftFoot: { x: 27, y: 35, kneeX: 29, kneeY: 29 },
      rightFoot: { x: 37, y: 35, kneeX: 37, kneeY: 29 },
      backHand: { x: 25, y: 18, elbowX: 28, elbowY: 18 },
      frontHand: { x: 35, y: 10, elbowX: 35, elbowY: 15 }
    },
    atk_down_1: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 0,
      headOffY: 2,
      cloakWave: 2,
      cloakLift: 8,
      leftFoot: { x: 26, y: 36, kneeX: 28, kneeY: 30 },
      rightFoot: { x: 38, y: 36, kneeX: 38, kneeY: 30 },
      backHand: { x: 24, y: 17, elbowX: 28, elbowY: 19 },
      frontHand: { x: 34, y: 33, elbowX: 34, elbowY: 26 }
    },
    atk_down_2: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 0,
      headOffY: 2,
      cloakWave: 3,
      cloakLift: 7,
      leftFoot: { x: 26, y: 37, kneeX: 28, kneeY: 31 },
      rightFoot: { x: 38, y: 37, kneeX: 38, kneeY: 31 },
      backHand: { x: 25, y: 18, elbowX: 28, elbowY: 19 },
      frontHand: { x: 34, y: 32, elbowX: 34, elbowY: 25 }
    },

    // --- FREE WHIP BRANDISH / WHIRL ---
    brandish_0: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 0,
      cloakLift: 3,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 38, y: 43, kneeX: 37, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 42, y: 20, elbowX: 37, elbowY: 21 }
    },
    brandish_1: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 4,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 38, y: 43, kneeX: 37, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 41, y: 18, elbowX: 37, elbowY: 20 }
    },
    brandish_2: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 2,
      cloakLift: 3,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 38, y: 43, kneeX: 37, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 42, y: 22, elbowX: 37, elbowY: 22 }
    },
    brandish_3: {
      torsoX: 33,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 3,
      cloakLift: 4,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 38, y: 43, kneeX: 37, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 43, y: 20, elbowX: 38, elbowY: 21 }
    },

    // --- GRAPPLE SWING ---
    grapple_0: {
      torsoX: 31,
      torsoY: 21,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 2,
      cloakLift: 5,
      leftFoot: { x: 24, y: 39, kneeX: 27, kneeY: 33 },
      rightFoot: { x: 32, y: 40, kneeX: 33, kneeY: 33 },
      backHand: { x: 26, y: 23, elbowX: 28, elbowY: 21 },
      frontHand: { x: 36, y: 8, elbowX: 35, elbowY: 14 }
    },
    grapple_1: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 1,
      cloakLift: 3,
      leftFoot: { x: 28, y: 41, kneeX: 30, kneeY: 34 },
      rightFoot: { x: 36, y: 40, kneeX: 36, kneeY: 33 },
      backHand: { x: 27, y: 23, elbowX: 29, elbowY: 21 },
      frontHand: { x: 35, y: 7, elbowX: 35, elbowY: 14 }
    },
    grapple_2: {
      torsoX: 33,
      torsoY: 21,
      headOffX: 1,
      headOffY: -1,
      cloakWave: 3,
      cloakLift: 4,
      leftFoot: { x: 33, y: 39, kneeX: 34, kneeY: 33 },
      rightFoot: { x: 41, y: 37, kneeX: 39, kneeY: 32 },
      backHand: { x: 28, y: 23, elbowX: 30, elbowY: 21 },
      frontHand: { x: 34, y: 8, elbowX: 34, elbowY: 14 }
    },

    // --- SUBWEAPON THROW ---
    throw_0: {
      torsoX: 30,
      torsoY: 22,
      headOffX: 0,
      headOffY: 0,
      cloakWave: 1,
      cloakLift: 2,
      leftFoot: { x: 27, y: 43, kneeX: 28, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 22, y: 19, elbowX: 26, elbowY: 21 },
      frontHand: { x: 36, y: 25, elbowX: 34, elbowY: 23 }
    },
    throw_1: {
      torsoX: 35,
      torsoY: 22,
      headOffX: 2,
      headOffY: 0,
      cloakWave: 2,
      cloakLift: 5,
      leftFoot: { x: 26, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 40, y: 43, kneeX: 39, kneeY: 36 },
      backHand: { x: 26, y: 26, elbowX: 29, elbowY: 23 },
      frontHand: { x: 46, y: 19, elbowX: 40, elbowY: 20 }
    },
    throw_2: {
      torsoX: 34,
      torsoY: 22,
      headOffX: 1,
      headOffY: 0,
      cloakWave: 3,
      cloakLift: 4,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 39, y: 43, kneeX: 38, kneeY: 36 },
      backHand: { x: 27, y: 26, elbowX: 30, elbowY: 23 },
      frontHand: { x: 44, y: 21, elbowX: 39, elbowY: 21 }
    },

    // --- HURT / KNOCKBACK ---
    hurt_0: {
      torsoX: 29,
      torsoY: 22,
      headOffX: -2,
      headOffY: -1,
      cloakWave: 2,
      cloakLift: 6,
      leftFoot: { x: 26, y: 40, kneeX: 28, kneeY: 34 },
      rightFoot: { x: 35, y: 38, kneeX: 34, kneeY: 32 },
      backHand: { x: 22, y: 17, elbowX: 25, elbowY: 21 },
      frontHand: { x: 39, y: 16, elbowX: 35, elbowY: 20 }
    },
    hurt_1: {
      torsoX: 28,
      torsoY: 23,
      headOffX: -2,
      headOffY: 0,
      cloakWave: 3,
      cloakLift: 7,
      leftFoot: { x: 25, y: 41, kneeX: 27, kneeY: 35 },
      rightFoot: { x: 34, y: 39, kneeX: 33, kneeY: 33 },
      backHand: { x: 21, y: 18, elbowX: 24, elbowY: 22 },
      frontHand: { x: 38, y: 17, elbowX: 34, elbowY: 21 }
    },

    // --- VICTORY POSE (Raising the Enchanted Morningstar in the Moonlight) ---
    victory_0: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 0,
      headOffY: -1,
      cloakWave: 0,
      cloakLift: 3,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 26, y: 25, elbowX: 28, elbowY: 22 },
      frontHand: { x: 37, y: 8, elbowX: 36, elbowY: 15, holdVictorySword: true }
    },
    victory_1: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 0,
      headOffY: -1,
      cloakWave: 1,
      cloakLift: 4,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 26, y: 25, elbowX: 28, elbowY: 22 },
      frontHand: { x: 37, y: 8, elbowX: 36, elbowY: 15, holdVictorySword: true }
    },
    victory_2: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 0,
      headOffY: -1,
      cloakWave: 2,
      cloakLift: 5,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 26, y: 25, elbowX: 28, elbowY: 22 },
      frontHand: { x: 37, y: 8, elbowX: 36, elbowY: 15, holdVictorySword: true }
    },
    victory_3: {
      torsoX: 32,
      torsoY: 21,
      headOffX: 0,
      headOffY: -1,
      cloakWave: 3,
      cloakLift: 4,
      leftFoot: { x: 27, y: 43, kneeX: 29, kneeY: 36 },
      rightFoot: { x: 37, y: 43, kneeX: 36, kneeY: 36 },
      backHand: { x: 26, y: 25, elbowX: 28, elbowY: 22 },
      frontHand: { x: 37, y: 8, elbowX: 36, elbowY: 15, holdVictorySword: true }
    }
  };
}

/**
 * Renders a single 64x48 right-facing Hunter frame from a pose descriptor.
 */
function renderHunterPose(pose, pal) {
  const s = new PixelSurface(FRAME_W, FRAME_H);
  const tx = pose.torsoX;
  const ty = pose.torsoY;
  const hipY = pose.crouch ? ty + 6 : ty + 8;

  // Store gauntlet coordinates for whip attachment
  s.meta.handX = pose.frontHand.x;
  s.meta.handY = pose.frontHand.y;

  // 1. Billowing Crimson Velvet Greatcloak (behind body)
  drawHunterCloak(s, tx, ty, pose.cloakWave || 0, pose.cloakLift || 0, pose.crouch, pal);

  // 2. Back Arm & Gauntlet
  drawHunterArm(s, tx - 3, ty - 2, pose.backHand, pal, true);

  // 3. Back Leg & Cuffed Vampire-Hunter Boot
  drawHunterLeg(s, tx - 2, hipY, pose.leftFoot, pal, true);

  // 4. Front Leg & Cuffed Vampire-Hunter Boot
  drawHunterLeg(s, tx + 2, hipY, pose.rightFoot, pal, false);

  // 5. Armored Brigandine Torso, Silver Cuirass, Gold Belt & Cross Baldric
  drawHunterTorso(s, tx, ty, pose.crouch, pal);

  // 6. Chiseled Head, Flowing Hair & Crimson Headband Tail
  const headX = tx + (pose.headOffX || 0);
  const headY = ty - 9 + (pose.headOffY || 0);
  drawHunterHead(s, headX, headY, pose.cloakWave || 0, pal);

  // 7. Front Arm, Silver Pauldron & Gauntlet
  drawHunterArm(s, tx + 3, ty - 2, pose.frontHand, pal, false);

  // 8. Coiled Morningstar at hip/hand when in idle/walk/jump poses
  if (pose.frontHand.holdWhipIdle) {
    drawCoiledMorningstarInHand(s, pose.frontHand.x, pose.frontHand.y, pal);
  } else if (pose.frontHand.holdVictorySword) {
    drawVictoryMorningstarAloft(s, pose.frontHand.x, pose.frontHand.y, pal);
  }

  // 9. Crisp 1-pixel 16-bit dark outline around the entire silhouette
  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function drawHunterCloak(s, tx, ty, wave, lift, isCrouch, pal) {
  const shoulderX = tx - 2;
  const shoulderY = ty - 4;
  const bottomY = isCrouch ? 43 : 42 - Math.floor(lift * 0.5);
  const waveOffA = [0, 2, 3, 1][wave & 3];
  const waveOffB = [2, 0, -2, 1][wave & 3];

  const tailX = tx - 15 - lift + waveOffB;
  const midBackX = tx - 11 - Math.floor(lift * 0.6) + waveOffA;

  // Deep shadow interior fold
  s.fillPolygon(
    [
      [shoulderX + 3, shoulderY],
      [tx + 2, ty + 6],
      [tx - 4, bottomY],
      [tailX + 4, bottomY - 1],
      [midBackX + 2, ty + 5]
    ],
    pal.cloakDeep
  );

  // Main crimson cloak body
  s.fillPolygon(
    [
      [shoulderX, shoulderY - 1],
      [shoulderX + 3, shoulderY + 2],
      [tx - 5, bottomY - 1],
      [tailX, bottomY - 2 - waveOffA],
      [midBackX, ty + 3 - lift]
    ],
    pal.cloakMid
  );

  // Dark fold grooves
  s.line(shoulderX, shoulderY + 1, tailX + 3, bottomY - 2, pal.cloakDark, 1);
  s.line(shoulderX + 1, shoulderY + 3, tx - 6, bottomY - 2, pal.cloakDark, 1);

  // Specular crimson top ridge & wind-swept edge highlight
  s.line(shoulderX - 1, shoulderY, midBackX, ty + 3 - lift, pal.cloakLight, 1);
  s.line(midBackX, ty + 3 - lift, tailX, bottomY - 2 - waveOffA, pal.cloakHighlight, 1);

  // High gothic collar behind neck
  s.fillPolygon(
    [
      [shoulderX - 2, shoulderY - 4],
      [shoulderX + 3, shoulderY - 3],
      [shoulderX + 3, shoulderY + 1],
      [shoulderX - 1, shoulderY + 1]
    ],
    pal.cloakMid
  );
  s.line(shoulderX - 2, shoulderY - 4, shoulderX + 2, shoulderY - 3, pal.cloakHighlight, 1);
}

function drawHunterLeg(s, hipX, hipY, foot, pal, isBack) {
  const thighColor = isBack ? pal.leatherDark : pal.leatherMid;
  const thighHighlight = isBack ? pal.leatherMid : pal.leatherLight;
  const bootDark = pal.bootsDark;
  const bootMid = isBack ? pal.bootsDark : pal.bootsMid;
  const bootLight = isBack ? pal.bootsMid : pal.bootsLight;

  // Thigh segment (hip -> knee)
  s.line(hipX, hipY, foot.kneeX, foot.kneeY, thighColor, 3);
  s.line(hipX + 1, hipY, foot.kneeX + 1, foot.kneeY, thighHighlight, 1);

  // Silver knee guard (poleyn)
  s.fillRect(foot.kneeX - 1, foot.kneeY - 1, 3, 2, isBack ? pal.armorMid : pal.armorLight);

  // Calf / Cuffed Boot (knee -> ankle)
  s.line(foot.kneeX, foot.kneeY + 1, foot.x, foot.y - 1, bootMid, 3);
  s.line(foot.kneeX + 1, foot.kneeY + 1, foot.x + 1, foot.y - 1, bootLight, 1);

  // Boot turnover cuff & gold buckle
  s.hline(foot.kneeX - 1, foot.kneeX + 2, foot.kneeY + 1, bootLight);
  s.setPixel(foot.kneeX + 1, foot.kneeY + 1, pal.goldLight);

  // Boot foot & heel (facing right)
  s.fillRect(foot.x - 2, foot.y - 1, 6, 2, bootDark);
  s.hline(foot.x - 1, foot.x + 3, foot.y - 1, bootMid);
  s.setPixel(foot.x + 2, foot.y - 1, bootLight);
}

function drawHunterTorso(s, tx, ty, isCrouch, pal) {
  const topY = ty - 4;
  const bottomY = isCrouch ? ty + 6 : ty + 8;
  const h = bottomY - topY;

  // Leather brigandine base
  s.fillRect(tx - 4, topY, 9, h, pal.leatherDark);
  s.fillRect(tx - 3, topY + 1, 7, h - 2, pal.leatherMid);

  // Silver cuirass chestplate
  s.fillRect(tx - 3, topY + 1, 7, 6, pal.armorDark);
  s.fillRect(tx - 2, topY + 1, 6, 5, pal.armorMid);
  s.hline(tx - 1, tx + 3, topY + 2, pal.armorLight);
  s.setPixel(tx + 2, topY + 2, pal.armorShine);

  // Diagonal Golden Cross Baldric across chest
  s.line(tx - 3, topY + 1, tx + 3, topY + 7, pal.goldMid, 1);
  s.line(tx - 2, topY + 1, tx + 3, topY + 6, pal.goldLight, 1);

  // Ornate Gold Belt & Buckle at waist
  const beltY = bottomY - 2;
  s.hline(tx - 4, tx + 4, beltY, pal.goldDark);
  s.hline(tx - 3, tx + 3, beltY, pal.goldMid);
  s.fillRect(tx + 1, beltY - 1, 2, 2, pal.goldLight);
  s.setPixel(tx + 1, beltY - 1, pal.goldShine);

  // Crimson tabard tassets hanging below belt
  s.fillRect(tx - 3, bottomY, 3, 2, pal.cloakDark);
  s.fillRect(tx + 1, bottomY, 3, 2, pal.cloakMid);
}

function drawHunterHead(s, hx, hy, wave, pal) {
  // Neck
  s.fillRect(hx - 1, hy + 3, 3, 2, pal.skinShadow);

  // Face profile (looking right)
  s.fillRect(hx - 2, hy - 3, 6, 6, pal.skinMid);
  s.fillRect(hx - 1, hy - 3, 5, 5, pal.skinLight);
  // Nose & brow highlight
  s.setPixel(hx + 4, hy - 1, pal.skinLight);
  s.setPixel(hx + 3, hy - 2, pal.skinHighlight);
  // Jawline shadow
  s.hline(hx - 1, hx + 3, hy + 2, pal.skinShadow);
  // Fierce dark eye
  s.setPixel(hx + 2, hy - 1, pal.outline);
  s.setPixel(hx + 1, hy - 1, '#ffffff');

  // Swept-back dark gothic hair
  s.fillRect(hx - 4, hy - 5, 8, 3, pal.hairDark);
  s.fillRect(hx - 3, hy - 5, 6, 2, pal.hairMid);
  s.hline(hx - 2, hx + 2, hy - 5, pal.hairLight);
  // Back hair locks
  s.fillRect(hx - 4, hy - 3, 3, 6, pal.hairDark);
  s.vline(hx - 3, hy - 3, hy + 1, pal.hairMid);

  // Crimson headband & billowing bandana tails
  s.hline(hx - 4, hx + 3, hy - 3, pal.cloakLight);
  s.setPixel(hx + 2, hy - 3, pal.cloakHighlight);
  const tailLift = (wave & 1) === 0 ? 0 : -1;
  s.line(hx - 5, hy - 3, hx - 9, hy - 2 + tailLift, pal.cloakMid, 1);
  s.line(hx - 5, hy - 4, hx - 8, hy - 4 + tailLift, pal.cloakLight, 1);
}

function drawHunterArm(s, shoulderX, shoulderY, hand, pal, isBack) {
  const upperColor = isBack ? pal.leatherDark : pal.leatherMid;
  const gauntletDark = pal.armorDark;
  const gauntletMid = isBack ? pal.armorDark : pal.armorMid;
  const gauntletLight = isBack ? pal.armorMid : pal.armorLight;

  // Upper arm (shoulder -> elbow)
  s.line(shoulderX, shoulderY, hand.elbowX, hand.elbowY, upperColor, 3);

  // Silver Pauldron on shoulder
  if (!isBack) {
    s.fillRect(shoulderX - 2, shoulderY - 2, 5, 4, pal.armorDark);
    s.fillRect(shoulderX - 1, shoulderY - 2, 4, 3, pal.armorMid);
    s.hline(shoulderX - 1, shoulderX + 2, shoulderY - 2, pal.armorLight);
    s.setPixel(shoulderX, shoulderY - 2, pal.armorShine);
    // Gold trim on pauldron rim
    s.hline(shoulderX - 2, shoulderX + 2, shoulderY + 1, pal.goldMid);
  }

  // Forearm & Silver Vambrace Gauntlet (elbow -> hand)
  s.line(hand.elbowX, hand.elbowY, hand.x, hand.y, gauntletDark, 3);
  s.line(hand.elbowX, hand.elbowY, hand.x, hand.y, gauntletMid, 1);
  s.setPixel(hand.elbowX, hand.elbowY, gauntletLight);

  // Fist / Gauntlet knuckles
  s.fillRect(hand.x - 1, hand.y - 1, 3, 3, pal.leatherDark);
  s.fillRect(hand.x - 1, hand.y - 1, 2, 2, gauntletLight);
}

function drawCoiledMorningstarInHand(s, hx, hy, pal) {
  // Ornate gold & iron handle held in front gauntlet
  s.line(hx - 2, hy, hx + 3, hy, pal.goldMid, 1);
  s.setPixel(hx - 2, hy, pal.goldShine);
  s.setPixel(hx + 3, hy, pal.armorShine);

  // Coiled chain loops hanging below hand
  s.strokeCircle(hx + 1, hy + 4, 3, pal.armorMid);
  s.setPixel(hx + 3, hy + 4, pal.armorShine);
}

function drawVictoryMorningstarAloft(s, hx, hy, pal) {
  // Handle raised toward the moon
  s.vline(hx, hy - 6, hy + 2, pal.goldLight);
  s.hline(hx - 2, hx + 2, hy - 2, pal.goldShine);
  // Spiked flail head gleaming above
  s.fillCircle(hx, hy - 7, 2, pal.armorLight);
  s.setPixel(hx, hy - 7, '#ffffff');
  s.setPixel(hx - 3, hy - 7, pal.armorShine);
  s.setPixel(hx + 3, hy - 7, pal.armorShine);
  s.setPixel(hx, hy - 10, pal.armorShine);
}