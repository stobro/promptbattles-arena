/**
 * Procedural 16-bit Pixel-Art Sprite Sheet Generator for Undead Enemies:
 * 1. Ossuary Bladesman (Skeleton Warrior):
 *    - Walk cycle, rusted broadsword slash, femur bone throw, collapse into bones, reassemble.
 * 2. Vesper Blood-Gargoyle:
 *    - Stone perch statue, sinister awakening, wing-flap hover, talons-first swoop dive, stone shatter.
 * 3. Catacomb Weaver (Giant Corpse Spider):
 *    - Ceiling silk hang, ambush drop, 8-legged scuttle, venomous acid spit, carapace curl death.
 */

import { PixelSurface, applyOutline } from './pixel_surface.js';
import { PALETTES } from '../data/palettes.js';

export const UNDEAD_ANIMS = {
  SKELETON: {
    IDLE: { frames: ['skel_idle_0', 'skel_idle_1'], frameDuration: 0.22, loop: true },
    WALK: {
      frames: ['skel_walk_0', 'skel_walk_1', 'skel_walk_2', 'skel_walk_3'],
      frameDuration: 0.13,
      loop: true
    },
    SLASH: {
      frames: ['skel_slash_0', 'skel_slash_1', 'skel_slash_2'],
      frameDuration: 0.11,
      loop: false
    },
    THROW: {
      frames: ['skel_throw_0', 'skel_throw_1', 'skel_throw_2'],
      frameDuration: 0.12,
      loop: false
    },
    COLLAPSE: {
      frames: ['skel_collapse_0', 'skel_collapse_1', 'skel_collapse_2'],
      frameDuration: 0.11,
      loop: false
    },
    REASSEMBLE: {
      frames: ['skel_collapse_2', 'skel_collapse_1', 'skel_collapse_0'],
      frameDuration: 0.14,
      loop: false
    }
  },
  GARGOYLE: {
    PERCH: { frames: ['garg_perch_0', 'garg_perch_1'], frameDuration: 0.3, loop: true },
    FLY: {
      frames: ['garg_fly_0', 'garg_fly_1', 'garg_fly_2', 'garg_fly_3'],
      frameDuration: 0.11,
      loop: true
    },
    DIVE: { frames: ['garg_dive_0', 'garg_dive_1'], frameDuration: 0.1, loop: true },
    SHATTER: {
      frames: ['garg_shatter_0', 'garg_shatter_1'],
      frameDuration: 0.12,
      loop: false
    }
  },
  GIANT_SPIDER: {
    HANG: { frames: ['spid_hang_0', 'spid_hang_1'], frameDuration: 0.25, loop: true },
    DROP: { frames: ['spid_drop_0'], frameDuration: 0.2, loop: true },
    SCUTTLE: {
      frames: ['spid_walk_0', 'spid_walk_1', 'spid_walk_2', 'spid_walk_3'],
      frameDuration: 0.09,
      loop: true
    },
    SPIT: { frames: ['spid_spit_0', 'spid_spit_1'], frameDuration: 0.14, loop: false },
    DEATH: { frames: ['spid_dead_0', 'spid_dead_1'], frameDuration: 0.15, loop: false }
  }
};

/**
 * Builds all right-facing, left-facing, and hit-flashed sprite frames for Undead Enemies,
 * plus detached bone & stone debris particles for death animations.
 */
export function buildUndeadEnemySprites(palettes = PALETTES) {
  const pal = palettes.UNDEAD || PALETTES.UNDEAD;

  const skeleton = buildEnemySet(createSkeletonPoses(), (pose) => renderSkeletonPose(pose, pal));
  const gargoyle = buildEnemySet(createGargoylePoses(), (pose) => renderGargoylePose(pose, pal));
  const spider = buildEnemySet(createSpiderPoses(), (pose) => renderSpiderPose(pose, pal));

  // Debris pieces for skeleton collapse & gargoyle shatter
  const debris = {
    skull: buildSkullDebris(pal),
    ribcage: buildRibcageDebris(pal),
    femur: buildFemurDebris(pal),
    stoneChunk: buildStoneDebris(pal)
  };

  return {
    anims: UNDEAD_ANIMS,
    SKELETON: skeleton,
    GARGOYLE: gargoyle,
    GIANT_SPIDER: spider,
    debris
  };
}

function buildEnemySet(poseTable, renderFn) {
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

    right[frameId] = { id: frameId, canvas: surfR.toCanvas(), surface: surfR };
    left[frameId] = { id: frameId, canvas: surfL.toCanvas(), surface: surfL };
    flashRight[frameId] = { id: frameId, canvas: flR.toCanvas(), surface: flR };
    flashLeft[frameId] = { id: frameId, canvas: flL.toCanvas(), surface: flL };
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
// 1. OSSUARY BLADESMAN (SKELETON WARRIOR) - 48x44 Canvas
// ============================================================================

function createSkeletonPoses() {
  return {
    skel_idle_0: {
      pelvisX: 22,
      pelvisY: 27,
      ribOffX: 0,
      ribOffY: 0,
      jawOpen: 0,
      leftFoot: { x: 18, y: 40, kneeX: 19, kneeY: 34 },
      rightFoot: { x: 26, y: 40, kneeX: 27, kneeY: 34 },
      swordHand: { x: 30, y: 24, angle: -0.35 },
      offHand: { x: 17, y: 25 }
    },
    skel_idle_1: {
      pelvisX: 22,
      pelvisY: 28,
      ribOffX: 0,
      ribOffY: 1,
      jawOpen: 1,
      leftFoot: { x: 18, y: 40, kneeX: 19, kneeY: 34 },
      rightFoot: { x: 26, y: 40, kneeX: 27, kneeY: 34 },
      swordHand: { x: 30, y: 25, angle: -0.25 },
      offHand: { x: 17, y: 26 }
    },
    skel_walk_0: {
      pelvisX: 22,
      pelvisY: 27,
      ribOffX: 1,
      ribOffY: 0,
      jawOpen: 0,
      leftFoot: { x: 15, y: 40, kneeX: 18, kneeY: 34 },
      rightFoot: { x: 29, y: 39, kneeX: 27, kneeY: 33 },
      swordHand: { x: 29, y: 24, angle: -0.4 },
      offHand: { x: 25, y: 25 }
    },
    skel_walk_1: {
      pelvisX: 22,
      pelvisY: 26,
      ribOffX: 1,
      ribOffY: 0,
      jawOpen: 0,
      leftFoot: { x: 19, y: 40, kneeX: 21, kneeY: 34 },
      rightFoot: { x: 26, y: 38, kneeX: 26, kneeY: 32 },
      swordHand: { x: 30, y: 23, angle: -0.3 },
      offHand: { x: 21, y: 25 }
    },
    skel_walk_2: {
      pelvisX: 22,
      pelvisY: 27,
      ribOffX: 1,
      ribOffY: 0,
      jawOpen: 1,
      leftFoot: { x: 28, y: 39, kneeX: 26, kneeY: 33 },
      rightFoot: { x: 16, y: 40, kneeX: 18, kneeY: 34 },
      swordHand: { x: 32, y: 24, angle: -0.2 },
      offHand: { x: 16, y: 25 }
    },
    skel_walk_3: {
      pelvisX: 22,
      pelvisY: 26,
      ribOffX: 1,
      ribOffY: 0,
      jawOpen: 0,
      leftFoot: { x: 25, y: 38, kneeX: 25, kneeY: 32 },
      rightFoot: { x: 20, y: 40, kneeX: 21, kneeY: 34 },
      swordHand: { x: 30, y: 24, angle: -0.3 },
      offHand: { x: 19, y: 25 }
    },
    skel_slash_0: {
      pelvisX: 20,
      pelvisY: 27,
      ribOffX: -2,
      ribOffY: -1,
      jawOpen: 1,
      leftFoot: { x: 16, y: 40, kneeX: 18, kneeY: 34 },
      rightFoot: { x: 26, y: 40, kneeX: 26, kneeY: 34 },
      swordHand: { x: 19, y: 12, angle: -1.85 },
      offHand: { x: 25, y: 23 }
    },
    skel_slash_1: {
      pelvisX: 25,
      pelvisY: 27,
      ribOffX: 3,
      ribOffY: 1,
      jawOpen: 2,
      leftFoot: { x: 16, y: 40, kneeX: 19, kneeY: 34 },
      rightFoot: { x: 31, y: 40, kneeX: 30, kneeY: 34 },
      swordHand: { x: 35, y: 24, angle: 0.25, slashTrail: true },
      offHand: { x: 18, y: 25 }
    },
    skel_slash_2: {
      pelvisX: 24,
      pelvisY: 28,
      ribOffX: 2,
      ribOffY: 1,
      jawOpen: 1,
      leftFoot: { x: 17, y: 40, kneeX: 19, kneeY: 34 },
      rightFoot: { x: 30, y: 40, kneeX: 29, kneeY: 34 },
      swordHand: { x: 34, y: 28, angle: 0.55 },
      offHand: { x: 18, y: 25 }
    },
    skel_throw_0: {
      pelvisX: 20,
      pelvisY: 27,
      ribOffX: -2,
      ribOffY: 0,
      jawOpen: 1,
      leftFoot: { x: 16, y: 40, kneeX: 18, kneeY: 34 },
      rightFoot: { x: 26, y: 40, kneeX: 25, kneeY: 34 },
      swordHand: { x: 24, y: 26, angle: 0.6 },
      offHand: { x: 13, y: 14, holdBone: true }
    },
    skel_throw_1: {
      pelvisX: 24,
      pelvisY: 27,
      ribOffX: 2,
      ribOffY: 0,
      jawOpen: 2,
      leftFoot: { x: 16, y: 40, kneeX: 19, kneeY: 34 },
      rightFoot: { x: 29, y: 40, kneeX: 28, kneeY: 34 },
      swordHand: { x: 20, y: 27, angle: 0.8 },
      offHand: { x: 33, y: 17, holdBone: true }
    },
    skel_throw_2: {
      pelvisX: 23,
      pelvisY: 27,
      ribOffX: 1,
      ribOffY: 0,
      jawOpen: 1,
      leftFoot: { x: 17, y: 40, kneeX: 19, kneeY: 34 },
      rightFoot: { x: 28, y: 40, kneeX: 27, kneeY: 34 },
      swordHand: { x: 22, y: 26, angle: 0.5 },
      offHand: { x: 34, y: 20 }
    },
    skel_collapse_0: {
      collapseStage: 1
    },
    skel_collapse_1: {
      collapseStage: 2
    },
    skel_collapse_2: {
      collapseStage: 3
    }
  };
}

function renderSkeletonPose(pose, pal) {
  const s = new PixelSurface(48, 44);

  if (pose.collapseStage) {
    renderSkeletonCollapse(s, pose.collapseStage, pal);
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  const px = pose.pelvisX;
  const py = pose.pelvisY;
  const rx = px + (pose.ribOffX || 0);
  const ry = py - 8 + (pose.ribOffY || 0);

  // 1. Tattered Rust/Crimson Burial Shroud Scrap behind ribs
  s.fillPolygon(
    [
      [rx - 3, ry - 3],
      [rx + 2, ry - 2],
      [rx - 5, py + 4],
      [rx - 9, py + 2]
    ],
    pal.rustDark
  );
  s.line(rx - 3, ry - 2, rx - 8, py + 2, pal.rustMid, 1);

  // 2. Back Arm (Off-hand)
  s.line(rx - 2, ry - 2, pose.offHand.x, pose.offHand.y, pal.boneDark, 1);
  s.setPixel(pose.offHand.x, pose.offHand.y, pal.boneLight);
  if (pose.offHand.holdBone) {
    s.line(
      pose.offHand.x - 3,
      pose.offHand.y - 3,
      pose.offHand.x + 3,
      pose.offHand.y + 3,
      pal.boneHighlight,
      2
    );
  }

  // 3. Skeletal Legs (Femur + Tibia + Bony Foot)
  for (const [isBack, foot] of [
    [true, pose.leftFoot],
    [false, pose.rightFoot]
  ]) {
    const cBone = isBack ? pal.boneDark : pal.boneLight;
    const cJoint = isBack ? pal.boneMid : pal.boneHighlight;
    s.line(px + (isBack ? -2 : 2), py, foot.kneeX, foot.kneeY, cBone, 1);
    s.setPixel(foot.kneeX, foot.kneeY, cJoint);
    s.line(foot.kneeX, foot.kneeY, foot.x, foot.y, cBone, 1);
    s.hline(foot.x - 1, foot.x + 3, foot.y, cJoint);
  }

  // 4. Pelvis & Spine
  s.fillRect(px - 3, py - 1, 7, 3, pal.boneMid);
  s.hline(px - 2, px + 2, py - 1, pal.boneLight);
  s.line(px, py - 1, rx, ry + 3, pal.boneMid, 2);

  // 5. Ribcage & Rusted Pauldron
  s.fillRect(rx - 3, ry - 3, 7, 7, pal.boneShadow);
  for (let r = -2; r <= 2; r += 2) {
    s.hline(rx - 3, rx + 3, ry + r, pal.boneLight);
    s.setPixel(rx + 1, ry + r, pal.boneHighlight);
  }
  // Rusted iron shoulder guard
  s.fillRect(rx - 2, ry - 4, 5, 3, pal.rustMid);
  s.hline(rx - 1, rx + 2, ry - 4, pal.rustLight);

  // 6. Skull & Glowing Crimson Eye Socket
  const hx = rx + 1;
  const hy = ry - 9;
  s.fillRect(hx - 3, hy - 3, 7, 6, pal.boneLight);
  s.hline(hx - 2, hx + 2, hy - 3, pal.boneHighlight);
  // Jaw
  const jawY = hy + 3 + (pose.jawOpen || 0);
  s.fillRect(hx - 2, jawY, 6, 2, pal.boneMid);
  s.hline(hx - 1, hx + 3, jawY, pal.boneLight);
  // Glowing red eye
  s.fillRect(hx + 1, hy - 1, 2, 2, pal.eyeGlowDark);
  s.setPixel(hx + 2, hy - 1, pal.eyeGlowBright);

  // 7. Sword Arm & Notched Broadsword
  const shX = pose.swordHand.x;
  const shY = pose.swordHand.y;
  s.line(rx + 2, ry - 2, shX, shY, pal.boneLight, 1);
  s.setPixel(shX, shY, pal.boneHighlight);

  const bAngle = pose.swordHand.angle || 0;
  const tipX = Math.round(shX + Math.cos(bAngle) * 12);
  const tipY = Math.round(shY + Math.sin(bAngle) * 12);
  // Sword slash arc trail
  if (pose.swordHand.slashTrail) {
    s.line(shX + 4, shY - 12, tipX, tipY, pal.bladeLight, 2);
    s.line(shX + 2, shY - 14, tipX - 1, tipY - 2, '#ffffff', 1);
  }
  // Crossguard
  s.fillRect(shX - 1, shY - 2, 3, 4, pal.rustLight);
  // Broadsword blade
  s.line(shX, shY, tipX, tipY, pal.bladeMid, 2);
  s.line(shX, shY, tipX, tipY, pal.bladeLight, 1);
  s.setPixel(tipX, tipY, '#ffffff');

  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function renderSkeletonCollapse(s, stage, pal) {
  const baseY = stage === 1 ? 26 : stage === 2 ? 34 : 39;
  const spread = stage * 4;

  // Skull tumbling down
  const skullX = 24 + spread;
  const skullY = baseY - (3 - stage) * 4;
  s.fillRect(skullX - 3, skullY - 3, 6, 5, pal.boneLight);
  s.hline(skullX - 2, skullX + 2, skullY - 3, pal.boneHighlight);
  if (stage < 3) {
    s.setPixel(skullX + 1, skullY - 1, pal.eyeGlowBright);
  }

  // Ribcage & pelvis pile
  s.fillRect(20 - Math.floor(spread * 0.4), baseY, 7, 4, pal.boneMid);
  s.hline(20 - Math.floor(spread * 0.4), 26 - Math.floor(spread * 0.4), baseY, pal.boneLight);

  // Scattered femurs & rusted sword
  s.line(14 - spread * 0.5, baseY + 1, 22, baseY - 2, pal.boneHighlight, 1);
  s.line(22, baseY + 1, 34, baseY, pal.bladeMid, 2);
}

// ============================================================================
// 2. VESPER BLOOD-GARGOYLE - 52x48 Canvas
// ============================================================================

function createGargoylePoses() {
  return {
    garg_perch_0: { perch: true, breathe: 0 },
    garg_perch_1: { perch: true, breathe: 1 },
    garg_fly_0: { bodyY: 22, wingLift: -11, legTuck: 0, tailFlick: 0 },
    garg_fly_1: { bodyY: 24, wingLift: -3, legTuck: 1, tailFlick: 1 },
    garg_fly_2: { bodyY: 25, wingLift: 8, legTuck: 2, tailFlick: 2 },
    garg_fly_3: { bodyY: 23, wingLift: -2, legTuck: 1, tailFlick: 1 },
    garg_dive_0: { dive: true, flare: 0 },
    garg_dive_1: { dive: true, flare: 1 },
    garg_shatter_0: { shatter: 1 },
    garg_shatter_1: { shatter: 2 }
  };
}

function renderGargoylePose(pose, pal) {
  const s = new PixelSurface(52, 48);
  const cx = 26;

  if (pose.shatter) {
    const spread = pose.shatter * 6;
    for (const [dx, dy] of [
      [-spread, -spread],
      [spread, -spread + 2],
      [-spread + 3, spread],
      [spread - 2, spread - 1]
    ]) {
      s.fillRect(cx + dx - 3, 24 + dy - 3, 6, 5, pal.gargoyleMid);
      s.hline(cx + dx - 2, cx + dx + 2, 24 + dy - 3, pal.gargoyleLight);
    }
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  if (pose.perch) {
    const cy = 28 + (pose.breathe || 0);
    // Folded bat-wings wrapping stone body
    s.fillPolygon(
      [
        [cx - 8, cy - 10],
        [cx + 6, cy - 10],
        [cx + 9, cy + 10],
        [cx - 10, cy + 10]
      ],
      pal.gargoyleDark
    );
    s.fillPolygon(
      [
        [cx - 6, cy - 8],
        [cx + 4, cy - 8],
        [cx + 6, cy + 8],
        [cx - 7, cy + 8]
      ],
      pal.gargoyleMid
    );
    // Wing thumb claws & ribs
    s.vline(cx - 5, cy - 8, cy + 7, pal.gargoyleLight);
    s.vline(cx + 3, cy - 8, cy + 7, pal.gargoyleLight);
    // Horned head tucked forward
    drawGargoyleHead(s, cx + 2, cy - 11, pal);
    // Talons gripping pedestal
    s.fillRect(cx - 5, 39, 4, 3, pal.gargoyleLight);
    s.fillRect(cx + 2, 39, 4, 3, pal.gargoyleLight);
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  const cy = pose.dive ? 25 : pose.bodyY || 24;
  const wingLift = pose.dive ? -9 - (pose.flare || 0) * 2 : pose.wingLift || 0;

  // 1. Back Bat-Wing
  drawGargoyleWing(s, cx - 2, cy - 4, -14, wingLift - 2, pal, true);

  // 2. Barbed Spade Tail
  const tailY = cy + 8 + (pose.tailFlick || 0);
  s.line(cx - 4, cy + 4, cx - 15, tailY, pal.gargoyleMid, 2);
  s.fillPolygon(
    [
      [cx - 15, tailY],
      [cx - 19, tailY - 2],
      [cx - 18, tailY + 3]
    ],
    pal.gargoyleLight
  );

  // 3. Muscular Crimson Gargoyle Torso & Legs
  s.fillEllipse(cx, cy, 6, 7, pal.gargoyleDark);
  s.fillEllipse(cx + 1, cy - 1, 5, 6, pal.gargoyleMid);
  s.hline(cx - 2, cx + 4, cy - 3, pal.gargoyleLight);

  // Taloned Legs (extended forward during dive)
  const legOffX = pose.dive ? 7 : 3;
  const legOffY = pose.dive ? 9 : 11 - (pose.legTuck || 0);
  s.line(cx - 1, cy + 4, cx + legOffX - 2, cy + legOffY, pal.gargoyleMid, 2);
  s.line(cx + 2, cy + 4, cx + legOffX + 2, cy + legOffY, pal.gargoyleLight, 2);
  // Razor talons
  s.setPixel(cx + legOffX, cy + legOffY + 1, pal.gargoyleHorn);
  s.setPixel(cx + legOffX + 4, cy + legOffY + 1, pal.gargoyleHorn);

  // 4. Front Bat-Wing
  drawGargoyleWing(s, cx - 1, cy - 3, -18, wingLift, pal, false);

  // 5. Horned Demon Head & Glowing Eyes
  drawGargoyleHead(s, cx + 6, cy - 6, pal);

  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function drawGargoyleWing(s, sx, sy, spanX, tipLiftY, pal, isBack) {
  const tipX = sx + spanX;
  const tipY = sy + tipLiftY;
  const midX = sx + Math.round(spanX * 0.55);
  const midY = sy + Math.round(tipLiftY * 0.7) - 4;
  const membraneColor = isBack ? pal.gargoyleDeep : pal.gargoyleWing;
  const strutColor = isBack ? pal.gargoyleMid : pal.gargoyleLight;

  // Leathery wing membrane
  s.fillPolygon(
    [
      [sx, sy],
      [midX, midY],
      [tipX, tipY],
      [midX - 2, sy + 9],
      [sx - 1, sy + 6]
    ],
    membraneColor
  );

  // Wing bone struts & thumb claw
  s.line(sx, sy, midX, midY, strutColor, 2);
  s.line(midX, midY, tipX, tipY, strutColor, 1);
  s.line(midX, midY, midX - 2, sy + 9, pal.gargoyleMid, 1);
  s.setPixel(midX, midY - 1, pal.gargoyleHorn);
}

function drawGargoyleHead(s, hx, hy, pal) {
  s.fillRect(hx - 3, hy - 3, 7, 6, pal.gargoyleMid);
  s.hline(hx - 2, hx + 3, hy - 3, pal.gargoyleLight);
  // Swept-back stone horns
  s.line(hx - 1, hy - 3, hx - 6, hy - 8, pal.gargoyleHorn, 2);
  s.line(hx + 1, hy - 3, hx - 3, hy - 7, '#ffffff', 1);
  // Fanged maw & glowing crimson eye
  s.setPixel(hx + 2, hy - 1, pal.eyeGlowBright);
  s.setPixel(hx + 1, hy - 1, '#ffffff');
  s.setPixel(hx + 3, hy + 2, pal.gargoyleHorn);
}

// ============================================================================
// 3. CATACOMB WEAVER (GIANT CORPSE SPIDER) - 48x36 Canvas
// ============================================================================

function createSpiderPoses() {
  return {
    spid_hang_0: { hang: true, bob: 0 },
    spid_hang_1: { hang: true, bob: 2 },
    spid_drop_0: { bodyY: 18, legSpread: -3, mandibleOpen: 1 },
    spid_walk_0: { bodyY: 20, legPhase: 0, mandibleOpen: 0 },
    spid_walk_1: { bodyY: 19, legPhase: 1, mandibleOpen: 0 },
    spid_walk_2: { bodyY: 20, legPhase: 2, mandibleOpen: 1 },
    spid_walk_3: { bodyY: 19, legPhase: 3, mandibleOpen: 0 },
    spid_spit_0: { bodyY: 21, legPhase: 0, mandibleOpen: 2, rearUp: -2 },
    spid_spit_1: { bodyY: 20, legPhase: 1, mandibleOpen: 3, rearUp: -3, venomGlow: true },
    spid_dead_0: { dead: 1 },
    spid_dead_1: { dead: 2 }
  };
}

function renderSpiderPose(pose, pal) {
  const s = new PixelSurface(48, 36);
  const cx = 24;

  if (pose.dead) {
    const cy = 24;
    // Curled-up spider legs & overturned carapace
    s.fillEllipse(cx, cy, 9, 5, pal.spiderCarapaceDark);
    s.fillEllipse(cx, cy - 1, 7, 3, pal.spiderCarapaceMid);
    for (let i = -3; i <= 3; i += 2) {
      s.line(cx + i * 2, cy, cx + i * 3, cy - 8, pal.spiderCarapaceLight, 1);
      s.line(cx + i * 3, cy - 8, cx + i * 2, cy - 4, pal.spiderCarapaceMid, 1);
    }
    applyOutline(s, pal.outline, false);
    s.flush();
    return s;
  }

  const cy = pose.hang ? 16 + (pose.bob || 0) : pose.bodyY || 20;

  // Silk thread when hanging from crypt ceiling
  if (pose.hang) {
    s.vline(cx - 2, 0, cy - 5, pal.boneLight);
  }

  // 1. Swollen Skull-Patterned Abdomen (Left/Back)
  const abX = cx - 6;
  const abY = cy - 2 - (pose.rearUp || 0);
  s.fillEllipse(abX, abY, 8, 6, pal.spiderCarapaceDark);
  s.fillEllipse(abX + 1, abY - 1, 6, 5, pal.spiderCarapaceMid);
  s.fillEllipse(abX + 1, abY - 2, 4, 3, pal.spiderCarapaceLight);
  // Crimson hourglass/skull markings on abdomen
  s.fillRect(abX - 3, abY - 3, 5, 3, pal.spiderStripe);
  s.setPixel(abX - 2, abY - 2, pal.boneHighlight);
  s.setPixel(abX, abY - 2, pal.boneHighlight);

  // 2. Cephalothorax & Cluster of 6 Glowing Eyes (Right/Front)
  const headX = cx + 4;
  const headY = cy + (pose.rearUp || 0);
  s.fillEllipse(headX, headY, 5, 4, pal.spiderCarapaceMid);
  s.hline(headX - 3, headX + 3, headY - 2, pal.spiderCarapaceLight);

  // Glowing crimson & venom-green eyes
  s.setPixel(headX + 3, headY - 1, pal.eyeGlowBright);
  s.setPixel(headX + 4, headY, pal.eyeGlowBright);
  s.setPixel(headX + 2, headY - 2, pal.spiderVenomBright);

  // 3. Chelicerae / Venomous Mandibles
  const mOpen = pose.mandibleOpen || 0;
  s.line(headX + 4, headY + 1, headX + 8, headY + 3 + mOpen, pal.boneLight, 2);
  s.setPixel(headX + 8, headY + 3 + mOpen, pal.spiderVenomBright);
  if (pose.venomGlow) {
    s.fillCircle(headX + 9, headY + 1, 3, pal.spiderVenomMid);
    s.fillCircle(headX + 9, headY + 1, 1, pal.spiderVenomBright);
  }

  // 4. Eight Articulated Chitinous Legs
  const phase = pose.legPhase || 0;
  const legOffsets = [-6, -2, 2, 6];
  for (let i = 0; i < 4; i++) {
    const step = ((i + phase) & 1) === 0 ? -2 : 2;
    const kneeX = cx + legOffsets[i] * 1.6 + step;
    const kneeY = cy - 8 - (i % 2) * 2;
    const footX = cx + legOffsets[i] * 2.5 + step * 1.5;
    const footY = pose.hang ? cy + 8 : 32 - ((i + phase) & 1) * 2;

    // Back leg pair
    s.line(cx, cy, kneeX - 2, kneeY + 1, pal.spiderCarapaceDark, 1);
    s.line(kneeX - 2, kneeY + 1, footX - 2, footY, pal.spiderCarapaceDark, 1);

    // Front leg pair with specular chitin highlight
    s.line(cx + 1, cy, kneeX, kneeY, pal.spiderCarapaceMid, 2);
    s.line(cx + 1, cy - 1, kneeX, kneeY, pal.spiderCarapaceLight, 1);
    s.line(kneeX, kneeY, footX, footY, pal.spiderCarapaceMid, 2);
    s.setPixel(kneeX, kneeY, pal.spiderStripe);
  }

  applyOutline(s, pal.outline, false);
  s.flush();
  return s;
}

function buildSkullDebris(pal) {
  const s = new PixelSurface(10, 10);
  s.fillRect(2, 2, 6, 5, pal.boneLight);
  s.hline(3, 6, 2, pal.boneHighlight);
  s.fillRect(3, 7, 4, 2, pal.boneMid);
  s.setPixel(6, 4, pal.outline);
  applyOutline(s, pal.outline, false);
  s.flush();
  return { canvas: s.canvas, surface: s, width: 10, height: 10 };
}

function buildRibcageDebris(pal) {
  const s = new PixelSurface(10, 10);
  s.fillRect(2, 2, 6, 6, pal.boneDark);
  s.hline(2, 7, 3, pal.boneLight);
  s.hline(2, 7, 5, pal.boneLight);
  s.hline(3, 6, 7, pal.boneMid);
  applyOutline(s, pal.outline, false);
  s.flush();
  return { canvas: s.canvas, surface: s, width: 10, height: 10 };
}

function buildFemurDebris(pal) {
  const s = new PixelSurface(10, 10);
  s.line(2, 7, 7, 2, pal.boneHighlight, 2);
  s.setPixel(2, 8, pal.boneLight);
  s.setPixel(8, 2, pal.boneLight);
  applyOutline(s, pal.outline, false);
  s.flush();
  return { canvas: s.canvas, surface: s, width: 10, height: 10 };
}

function buildStoneDebris(pal) {
  const s = new PixelSurface(10, 10);
  s.fillPolygon(
    [
      [2, 3],
      [7, 2],
      [8, 7],
      [3, 8]
    ],
    pal.gargoyleMid
  );
  s.line(2, 3, 7, 2, pal.gargoyleLight, 1);
  applyOutline(s, pal.outline, false);
  s.flush();
  return { canvas: s.canvas, surface: s, width: 10, height: 10 };
}