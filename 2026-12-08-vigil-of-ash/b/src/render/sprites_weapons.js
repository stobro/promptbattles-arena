/**
 * Procedural 16-bit Pixel-Art Sprite Generator & Renderer for Weapons:
 * - Enchanted Morningstar ("Vesper's Judgment"): chain links, ornate handle, spiked flail head,
 *   8-directional crescent slash arcs, motion afterimages, and grapple iron claw.
 * - Sub-Weapons: Silver Throwing Blades, Spinning Executioner Battle-Axes,
 *   Vials of Sanctified Brimstone + multi-frame pixel fire pillars,
 *   Grand Astral Crucifix boomerangs, and the Tear of the Solar Seraph Holy Relic.
 * - Enemy Projectiles: Spinning femurs, gargoyle blood-fireballs, and spider venom globs.
 */

import { PixelSurface, applyOutline } from './pixel_surface.js';
import { PALETTES, hexToRgba, lerpColor } from '../data/palettes.js';
import { WHIP_DIRS, HUNTER_CONFIG } from '../data/constants.js';
import { PI, TWO_PI, clamp, lerp, evalQuadraticBezier, Vec2 } from '../utils/math.js';

let cachedWeaponSprites = null;

/**
 * Builds all weapon, sub-weapon, HUD icon, and projectile sprites.
 */
export function buildWeaponSprites(palettes = PALETTES) {
  const pal = palettes.WEAPONS || PALETTES.WEAPONS;
  const undeadPal = palettes.UNDEAD || PALETTES.UNDEAD;

  // 1. Morningstar Chain Links (Horizontal, Vertical, Diagonal, Enchanted Pulse)
  const chainLinks = {
    h: buildChainLinkSprite(pal, 'H', false),
    v: buildChainLinkSprite(pal, 'V', false),
    d1: buildChainLinkSprite(pal, 'D1', false),
    d2: buildChainLinkSprite(pal, 'D2', false),
    enchantH: buildChainLinkSprite(pal, 'H', true),
    enchantV: buildChainLinkSprite(pal, 'V', true),
    handle: buildWhipHandleSprite(pal)
  };

  // 2. Spiked Morningstar Flail Head (4 rotation phases + white/cyan flash variant)
  const flailHeads = [];
  for (let i = 0; i < 4; i++) {
    flailHeads.push(buildFlailHeadSprite(pal, i, false));
  }
  const flailHeadEnchanted = buildFlailHeadSprite(pal, 0, true);
  const flailHeadFlash = flailHeadEnchanted.surface.createFlashVariant(
    '#ffffff',
    pal.enchantBright,
    pal.enchantDark
  );

  // 3. Grapple Claw (Open & Latched onto Ring)
  const grappleClaw = {
    open: buildGrappleClawSprite(pal, false),
    latched: buildGrappleClawSprite(pal, true)
  };

  // 4. 8-Directional Crescent Slash Arcs & Impact Sparks
  const slashArcs = {};
  for (const dirKey of Object.keys(WHIP_DIRS)) {
    slashArcs[dirKey] = buildSlashArcSprite(pal, WHIP_DIRS[dirKey].angle);
  }
  const hitSparks = [
    buildHitSparkSprite(pal, 0),
    buildHitSparkSprite(pal, 1),
    buildHitSparkSprite(pal, 2),
    buildHitSparkSprite(pal, 3)
  ];

  // 5. Sub-weapon: Silver Throwing Blade (Dagger)
  const daggerRight = buildDaggerSprite(pal);
  const daggerLeftSurface = daggerRight.surface.flipHorizontal();
  const daggerLeft = {
    canvas: daggerLeftSurface.toCanvas(),
    surface: daggerLeftSurface,
    width: daggerLeftSurface.width,
    height: daggerLeftSurface.height
  };

  // 6. Sub-weapon: Enchanted Executioner Axe (8 spinning frames)
  const axeFrames = [];
  for (let i = 0; i < 8; i++) {
    axeFrames.push(buildAxeSprite(pal, (i * TWO_PI) / 8));
  }

  // 7. Sub-weapon: Vial of Sanctified Brimstone & 6-frame Pixel Fire Pillar
  const vialFrames = [];
  for (let i = 0; i < 4; i++) {
    vialFrames.push(buildHolyVialSprite(pal, (i * TWO_PI) / 4));
  }
  const holyFlameFrames = [];
  const crimsonFlameFrames = [];
  for (let i = 0; i < 6; i++) {
    holyFlameFrames.push(buildPixelFireSprite(pal, i, true));
    crimsonFlameFrames.push(buildPixelFireSprite(pal, i, false));
  }

  // 8. Sub-weapon: Grand Astral Crucifix (6 spinning frames)
  const crossFrames = [];
  for (let i = 0; i < 6; i++) {
    crossFrames.push(buildSacredCrossSprite(pal, i));
  }

  // 9. Sub-weapon: Tear of the Solar Seraph (Holy Relic 4 frames)
  const relicFrames = [];
  for (let i = 0; i < 4; i++) {
    relicFrames.push(buildHolyRelicSprite(pal, i));
  }

  // 10. HUD Sub-weapon Icons (16x16)
  const icons = {
    DAGGER: buildSubweaponIcon(pal, 'DAGGER'),
    AXE: buildSubweaponIcon(pal, 'AXE'),
    HOLY_WATER: buildSubweaponIcon(pal, 'HOLY_WATER'),
    CROSS: buildSubweaponIcon(pal, 'CROSS'),
    HOLY_RELIC: buildSubweaponIcon(pal, 'HOLY_RELIC')
  };

  // 11. Enemy Projectiles (Thrown Bone, Gargoyle Blood-Fireball, Spider Venom Glob)
  const boneFrames = [];
  for (let i = 0; i < 4; i++) {
    boneFrames.push(buildBoneProjectileSprite(undeadPal, (i * TWO_PI) / 4));
  }
  const fireballFrames = [];
  for (let i = 0; i < 4; i++) {
    fireballFrames.push(buildBloodFireballSprite(pal, i));
  }
  const acidFrames = [];
  for (let i = 0; i < 4; i++) {
    acidFrames.push(buildSpiderAcidSprite(undeadPal, i));
  }

  cachedWeaponSprites = {
    chainLinks,
    flailHeads,
    flailHeadEnchanted,
    flailHeadFlash: {
      canvas: flailHeadFlash.toCanvas(),
      surface: flailHeadFlash,
      width: flailHeadFlash.width,
      height: flailHeadFlash.height
    },
    grappleClaw,
    slashArcs,
    hitSparks,
    dagger: { right: daggerRight, left: daggerLeft },
    axeFrames,
    vialFrames,
    holyFlameFrames,
    crimsonFlameFrames,
    crossFrames,
    relicFrames,
    icons,
    enemyProjectiles: {
      boneFrames,
      fireballFrames,
      acidFrames
    }
  };

  return cachedWeaponSprites;
}

function wrapSurface(surface) {
  surface.flush();
  return {
    canvas: surface.canvas,
    surface,
    width: surface.width,
    height: surface.height
  };
}

function buildChainLinkSprite(pal, orientation, enchanted) {
  const s = new PixelSurface(8, 8);
  const cDark = enchanted ? pal.enchantDark : pal.ironDark;
  const cMid = enchanted ? pal.enchantMid : pal.ironMid;
  const cLight = enchanted ? pal.enchantBright : pal.ironLight;
  const cSpec = enchanted ? pal.enchantCore : pal.ironSpecular;

  if (orientation === 'H') {
    s.fillRect(1, 2, 6, 4, cDark);
    s.strokeRect(1, 2, 6, 4, cMid);
    s.hline(2, 5, 2, cLight);
    s.clearPixel(3, 3);
    s.clearPixel(4, 3);
    s.setPixel(2, 2, cSpec);
  } else if (orientation === 'V') {
    s.fillRect(2, 1, 4, 6, cDark);
    s.strokeRect(2, 1, 4, 6, cMid);
    s.vline(2, 2, 5, cLight);
    s.clearPixel(3, 3);
    s.clearPixel(3, 4);
    s.setPixel(2, 2, cSpec);
  } else if (orientation === 'D1') {
    s.line(1, 6, 6, 1, cDark, 3);
    s.line(1, 6, 6, 1, cMid, 2);
    s.line(1, 5, 5, 1, cLight, 1);
    s.setPixel(4, 2, cSpec);
  } else {
    s.line(1, 1, 6, 6, cDark, 3);
    s.line(1, 1, 6, 6, cMid, 2);
    s.line(2, 1, 6, 5, cLight, 1);
    s.setPixel(3, 2, cSpec);
  }

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildWhipHandleSprite(pal) {
  const s = new PixelSurface(12, 12);
  // Pommel & leather grip
  s.fillRect(2, 5, 7, 3, pal.woodDark);
  s.hline(3, 8, 5, pal.woodLight);
  // Gold crossguard & pommel cap
  s.fillRect(1, 5, 2, 3, pal.crossGoldMid);
  s.setPixel(1, 5, pal.crossGoldLight);
  s.fillRect(8, 3, 2, 7, pal.crossGoldMid);
  s.vline(8, 3, 8, pal.crossGoldLight);
  // Swivel ring at tip
  s.strokeRect(10, 5, 2, 3, pal.ironLight);
  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildFlailHeadSprite(pal, phase, enchanted) {
  const s = new PixelSurface(18, 18);
  const cx = 9;
  const cy = 9;

  const cCoreDark = enchanted ? pal.enchantDark : pal.ironDark;
  const cCoreMid = enchanted ? pal.enchantMid : pal.ironMid;
  const cCoreLight = enchanted ? pal.enchantBright : pal.ironLight;
  const cSpec = enchanted ? pal.enchantCore : pal.ironSpecular;

  // 8 directional spikes rotating by phase
  const baseAngle = (phase * PI) / 8;
  for (let i = 0; i < 8; i++) {
    const a = baseAngle + (i * TWO_PI) / 8;
    const x0 = cx + Math.cos(a) * 3;
    const y0 = cy + Math.sin(a) * 3;
    const x1 = cx + Math.cos(a) * 7.8;
    const y1 = cy + Math.sin(a) * 7.8;
    s.line(x0, y0, x1, y1, cCoreMid, 2);
    s.line(x0, y0, x1, y1, cCoreLight, 1);
    s.setPixel(Math.round(x1), Math.round(y1), cSpec);
  }

  // Heavy iron morningstar sphere
  s.fillCircle(cx, cy, 4, cCoreDark);
  s.fillCircle(cx - 1, cy - 1, 3, cCoreMid);
  s.fillCircle(cx - 1, cy - 1, 2, cCoreLight);
  s.setPixel(cx - 2, cy - 2, cSpec);
  s.setPixel(cx - 1, cy - 2, '#ffffff');

  // Enchanted rim halo
  if (enchanted) {
    s.strokeCircle(cx, cy, 5, pal.enchantBright);
  }

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildGrappleClawSprite(pal, latched) {
  const s = new PixelSurface(16, 16);
  const cx = 8;
  const cy = 8;

  // Central shackle
  s.fillRect(cx - 2, cy - 2, 5, 5, pal.ironMid);
  s.setPixel(cx - 1, cy - 1, pal.ironSpecular);

  // Three curved iron talons
  const spread = latched ? 3 : 5;
  // Left talon
  s.line(cx - 2, cy, cx - spread, cy - 4, pal.ironLight, 2);
  s.line(cx - spread, cy - 4, cx - 2, cy - 6, pal.ironSpecular, 1);
  // Right talon
  s.line(cx + 2, cy, cx + spread, cy - 4, pal.ironLight, 2);
  s.line(cx + spread, cy - 4, cx + 2, cy - 6, pal.ironSpecular, 1);
  // Center spike
  s.vline(cx, cy - 6, cy - 2, pal.ironSpecular);

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildSlashArcSprite(pal, angle) {
  const s = new PixelSurface(36, 36);
  const cx = 18;
  const cy = 18;
  const radius = 13;

  // Draw crescent energy arc spanning -55 deg to +55 deg around strike direction
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = angle + (t - 0.5) * 1.65;
    const thickness = Math.sin(t * PI) * 3.2;
    const ox = cx + Math.cos(a) * radius;
    const oy = cy + Math.sin(a) * radius;
    const ix = cx + Math.cos(a) * (radius - thickness);
    const iy = cy + Math.sin(a) * (radius - thickness);

    s.line(ix, iy, ox, oy, pal.enchantMid, 2);
    s.setPixel(Math.round(ox), Math.round(oy), pal.enchantCore);
    if (t > 0.25 && t < 0.75) {
      s.setPixel(
        Math.round(cx + Math.cos(a) * (radius - 1)),
        Math.round(cy + Math.sin(a) * (radius - 1)),
        pal.enchantBright
      );
    }
  }

  return wrapSurface(s);
}

function buildHitSparkSprite(pal, frame) {
  const s = new PixelSurface(20, 20);
  const cx = 10;
  const cy = 10;
  const reach = [4, 9, 7, 3][frame & 3];
  const diagReach = [2, 6, 5, 2][frame & 3];

  // Diagonal rays
  s.line(cx - diagReach, cy - diagReach, cx + diagReach, cy + diagReach, pal.enchantBright, 1);
  s.line(cx - diagReach, cy + diagReach, cx + diagReach, cy - diagReach, pal.enchantBright, 1);

  // Cardinal rays
  s.hline(cx - reach, cx + reach, cy, '#ffffff');
  s.vline(cx, cy - reach, cy + reach, '#ffffff');

  // Core diamond
  if (frame < 3) {
    s.fillCircle(cx, cy, 3 - Math.floor(frame * 0.7), pal.flameYellow);
    s.fillCircle(cx, cy, 1, '#ffffff');
  }

  return wrapSurface(s);
}

function buildDaggerSprite(pal) {
  const s = new PixelSurface(16, 9);
  // Leather grip & gold pommel
  s.setPixel(1, 4, pal.crossGoldLight);
  s.fillRect(2, 4, 3, 2, pal.woodMid);
  // Ornate gold crossguard
  s.vline(5, 2, 6, pal.crossGoldMid);
  s.setPixel(5, 2, pal.crossGoldLight);
  s.setPixel(5, 4, pal.crossGoldLight);
  // Double-edged silver blade with fuller groove
  s.fillPolygon(
    [
      [6, 3],
      [14, 4],
      [6, 5]
    ],
    pal.ironLight
  );
  s.hline(6, 13, 3, pal.ironSpecular);
  s.hline(6, 11, 4, pal.enchantMid);
  s.setPixel(14, 4, '#ffffff');

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildAxeSprite(pal, angle) {
  const s = new PixelSurface(24, 24);
  const cx = 12;
  const cy = 12;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const px = -sin;
  const py = cos;

  // Oak haft from -8 to +8 along axis
  const hx0 = cx - cos * 8;
  const hy0 = cy - sin * 8;
  const hx1 = cx + cos * 8;
  const hy1 = cy + sin * 8;
  s.line(hx0, hy0, hx1, hy1, pal.woodMid, 2);
  s.line(hx0, hy0, hx1, hy1, pal.woodLight, 1);
  s.setPixel(Math.round(hx0), Math.round(hy0), pal.crossGoldLight);

  // Double crescent executioner blades centered near +2 along haft
  const bx = cx + cos * 2;
  const by = cy + sin * 2;

  for (const side of [-1, 1]) {
    const p1 = [bx - cos * 2 + px * side * 2, by - sin * 2 + py * side * 2];
    const p2 = [bx + cos * 5 + px * side * 7, by + sin * 5 + py * side * 7];
    const p3 = [bx + cos * 1 + px * side * 8, by + sin * 1 + py * side * 8];
    const p4 = [bx - cos * 5 + px * side * 6, by - sin * 5 + py * side * 6];

    s.fillPolygon([p1, p2, p3, p4], pal.axeBladeMid);
    // Razor edge gleam
    s.line(p2[0], p2[1], p3[0], p3[1], pal.axeBladeEdge, 2);
    s.line(p3[0], p3[1], p4[0], p4[1], pal.axeBladeEdge, 2);
    s.setPixel(Math.round(p3[0]), Math.round(p3[1]), '#ffffff');
  }

  // Gold collar at blade junction + spike tip
  s.fillCircle(bx, by, 2, pal.crossGoldMid);
  s.setPixel(Math.round(bx), Math.round(by), pal.crossGoldLight);
  s.line(bx + cos * 2, by + sin * 2, bx + cos * 9, by + sin * 9, pal.axeBladeEdge, 1);

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildHolyVialSprite(pal, angle) {
  const s = new PixelSurface(14, 14);
  const cx = 7;
  const cy = 7;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  // Spherical glass flask
  s.fillCircle(cx, cy, 4, pal.holyBlueDark);
  s.fillCircle(cx, cy + 1, 3, pal.holyBlueMid);
  s.fillCircle(cx, cy + 1, 2, pal.holyBlueLight);
  s.setPixel(cx, cy + 1, pal.holyFlameCore);

  // Specular glass highlight
  s.setPixel(cx - 2, cy - 2, '#ffffff');
  s.setPixel(cx - 1, cy - 2, pal.enchantBright);

  // Neck & Golden Cross Stopper rotated by angle
  const nx = Math.round(cx + cos * 4);
  const ny = Math.round(cy + sin * 4);
  const tx = Math.round(cx + cos * 6);
  const ty = Math.round(cy + sin * 6);
  s.line(cx + cos * 2, cy + sin * 2, nx, ny, pal.ironLight, 2);
  s.line(nx, ny, tx, ty, pal.crossGoldLight, 2);

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

/**
 * Generates a 16x24 frame of roaring 16-bit pixel fire (either Sanctified Blue/Gold or Boss Crimson/Orange).
 */
function buildPixelFireSprite(pal, frame, isHoly) {
  const s = new PixelSurface(16, 24);
  const cx = 8;
  const bottomY = 22;

  const cOuter = isHoly ? pal.holyBlueDark : pal.flameDeep;
  const cMid = isHoly ? pal.holyBlueMid : pal.flameRed;
  const cBright = isHoly ? pal.holyBlueLight : pal.flameOrange;
  const cInner = isHoly ? pal.flameYellow : pal.flameYellow;
  const cCore = '#ffffff';

  const sway = Math.sin((frame / 6) * TWO_PI) * 2.0;
  const heightMod = (frame % 2) * 2;

  for (let py = 3 + heightMod; py <= bottomY; py++) {
    const t = (bottomY - py) / 19; // 0 at base, 1 at top tip
    const wave = Math.sin(t * 5.2 + frame * 1.1) * (t * 2.4);
    const rowCx = cx + wave + sway * t;
    const halfW = Math.max(1, Math.round(Math.sin(Math.pow(1 - t, 0.65) * PI * 0.85) * 6.5));

    s.hline(rowCx - halfW, rowCx + halfW, py, cOuter);
    if (halfW >= 2) {
      s.hline(rowCx - halfW + 1, rowCx + halfW - 1, py, cMid);
    }
    if (halfW >= 3 && t < 0.82) {
      s.hline(rowCx - halfW + 2, rowCx + halfW - 2, py, cBright);
    }
    if (halfW >= 4 && t < 0.58) {
      s.hline(rowCx - halfW + 3, rowCx + halfW - 3, py, cInner);
    }
    if (halfW >= 5 && t < 0.32) {
      s.hline(rowCx - 1, rowCx + 1, py, cCore);
    }
  }

  // Detached rising embers
  const ember1Y = 2 + ((frame * 3) % 6);
  const ember2Y = 4 + ((frame * 2 + 3) % 6);
  s.setPixel(cx - 3 + (frame % 3), ember1Y, cBright);
  s.setPixel(cx + 2 - (frame % 2), ember2Y, cInner);

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildSacredCrossSprite(pal, frame) {
  const s = new PixelSurface(24, 24);
  const cx = 12;
  const cy = 12;
  const angle = (frame * TWO_PI) / 12; // 30-degree steps (symmetric every 90 deg)

  // Outer radiant aura ring
  s.strokeCircle(cx, cy, 9, pal.enchantMid);
  if (frame % 2 === 0) {
    s.strokeCircle(cx, cy, 10, pal.enchantDark);
  }

  // Four arms of the Grand Astral Crucifix
  for (let i = 0; i < 4; i++) {
    const a = angle + i * (PI * 0.5);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const px = -sin;
    const py = cos;

    const tipX = cx + cos * 9;
    const tipY = cy + sin * 9;
    const flareX = cx + cos * 6.5;
    const flareY = cy + sin * 6.5;

    // Gold arm shaft
    s.line(cx, cy, tipX, tipY, pal.crossGoldDark, 4);
    s.line(cx, cy, tipX, tipY, pal.crossGoldMid, 2);
    s.line(cx, cy, tipX, tipY, pal.crossGoldLight, 1);

    // Trifoliate gothic cross flares near tip
    s.line(
      flareX - px * 3,
      flareY - py * 3,
      flareX + px * 3,
      flareY + py * 3,
      pal.crossGoldLight,
      2
    );
    s.setPixel(Math.round(tipX), Math.round(tipY), '#ffffff');
  }

  // Sapphire jewel in center intersection
  s.fillCircle(cx, cy, 3, pal.crossGoldDark);
  s.fillCircle(cx, cy, 2, pal.crossJewel);
  s.setPixel(cx - 1, cy - 1, '#ffffff');

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildHolyRelicSprite(pal, frame) {
  const s = new PixelSurface(24, 24);
  const cx = 12;
  const cy = 12;
  const wingLift = [0, -1, -2, -1][frame & 3];

  // Golden seraph wings flanking the relic
  for (const side of [-1, 1]) {
    s.fillPolygon(
      [
        [cx + side * 3, cy],
        [cx + side * 10, cy - 5 + wingLift],
        [cx + side * 9, cy + 2 + wingLift],
        [cx + side * 4, cy + 4]
      ],
      pal.crossGoldMid
    );
    s.line(
      cx + side * 3,
      cy - 1,
      cx + side * 10,
      cy - 5 + wingLift,
      pal.crossGoldLight,
      1
    );
  }

  // Ornate Chalice / Reliquary Vessel
  s.fillRect(cx - 3, cy - 5, 7, 7, pal.crossGoldDark);
  s.fillRect(cx - 2, cy - 5, 5, 6, pal.crossGoldMid);
  s.vline(cx - 1, cy - 5, cy, pal.crossGoldLight);
  // Stem & Base
  s.vline(cx, cy + 2, cy + 7, pal.crossGoldLight);
  s.hline(cx - 4, cx + 4, cy + 7, pal.crossGoldMid);
  s.hline(cx - 3, cx + 3, cy + 6, pal.crossGoldLight);

  // Floating Solar Tear Jewel above chalice
  s.fillCircle(cx, cy - 7, 3, pal.enchantBright);
  s.fillCircle(cx, cy - 7, 2, '#ffffff');

  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildSubweaponIcon(pal, type) {
  const s = new PixelSurface(16, 16);
  if (type === 'DAGGER') {
    s.line(3, 12, 13, 2, pal.ironLight, 2);
    s.line(3, 11, 12, 2, '#ffffff', 1);
    s.line(4, 8, 8, 12, pal.crossGoldLight, 2);
    s.line(2, 13, 5, 10, pal.woodLight, 2);
  } else if (type === 'AXE') {
    s.line(3, 13, 13, 3, pal.woodLight, 2);
    s.fillPolygon(
      [
        [6, 4],
        [12, 2],
        [14, 7],
        [9, 9]
      ],
      pal.axeBladeMid
    );
    s.line(12, 2, 14, 7, '#ffffff', 1);
  } else if (type === 'HOLY_WATER') {
    s.fillCircle(8, 10, 4, pal.holyBlueMid);
    s.fillCircle(8, 11, 2, pal.holyBlueLight);
    s.setPixel(6, 9, '#ffffff');
    s.fillRect(7, 4, 3, 3, pal.crossGoldLight);
    s.hline(6, 10, 4, pal.crossGoldLight);
  } else if (type === 'CROSS') {
    s.fillRect(7, 2, 3, 12, pal.crossGoldLight);
    s.fillRect(2, 7, 12, 3, pal.crossGoldLight);
    s.fillRect(7, 7, 3, 3, pal.crossJewel);
    s.setPixel(8, 8, '#ffffff');
  } else if (type === 'HOLY_RELIC') {
    s.fillPolygon(
      [
        [2, 6],
        [8, 9],
        [14, 6],
        [11, 12],
        [5, 12]
      ],
      pal.crossGoldLight
    );
    s.fillCircle(8, 5, 3, pal.enchantBright);
    s.fillCircle(8, 5, 1, '#ffffff');
  }
  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildBoneProjectileSprite(undeadPal, angle) {
  const s = new PixelSurface(16, 16);
  const cx = 8;
  const cy = 8;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const px = -sin;
  const py = cos;

  const x0 = cx - cos * 5;
  const y0 = cy - sin * 5;
  const x1 = cx + cos * 5;
  const y1 = cy + sin * 5;

  // Bone shaft
  s.line(x0, y0, x1, y1, undeadPal.boneMid, 3);
  s.line(x0, y0, x1, y1, undeadPal.boneHighlight, 1);

  // Knobby condyle ends
  s.fillCircle(x0 + px * 1.4, y0 + py * 1.4, 2, undeadPal.boneLight);
  s.fillCircle(x0 - px * 1.4, y0 - py * 1.4, 2, undeadPal.boneMid);
  s.fillCircle(x1 + px * 1.4, y1 + py * 1.4, 2, undeadPal.boneLight);
  s.fillCircle(x1 - px * 1.4, y1 - py * 1.4, 2, undeadPal.boneMid);

  applyOutline(s, undeadPal.outline, false);
  return wrapSurface(s);
}

function buildBloodFireballSprite(pal, frame) {
  const s = new PixelSurface(14, 14);
  const cx = 7;
  const cy = 7;
  const r = 4 + (frame % 2);
  s.fillCircle(cx, cy, r, pal.flameDeep);
  s.fillCircle(cx, cy, r - 1, pal.flameRed);
  s.fillCircle(cx - 1, cy - 1, 2, pal.flameOrange);
  s.setPixel(cx - 1, cy - 1, pal.flameWhite);
  applyOutline(s, pal.outline, false);
  return wrapSurface(s);
}

function buildSpiderAcidSprite(undeadPal, frame) {
  const s = new PixelSurface(12, 12);
  const cx = 6;
  const cy = 6;
  const stretch = frame % 2 === 0 ? 1 : 0;
  s.fillEllipse(cx, cy, 4 - stretch, 3 + stretch, undeadPal.spiderVenomDark);
  s.fillEllipse(cx, cy, 3 - stretch, 2 + stretch, undeadPal.spiderVenomMid);
  s.setPixel(cx - 1, cy - 1, undeadPal.spiderVenomBright);
  s.setPixel(cx, cy - 1, '#ffffff');
  applyOutline(s, undeadPal.outline, false);
  return wrapSurface(s);
}

// Pre-allocated vectors for zero-GC chain whip rendering
const _handVec = new Vec2();
const _tipVec = new Vec2();
const _ctrlVec = new Vec2();
const _ptVec = new Vec2();

/**
 * Renders the Hunter's Enchanted Morningstar Chain Whip in all combat & traversal modes:
 *   1. Windup (coiled behind shoulder with gathering spark)
 *   2. 8-Directional Strike (multi-link chain wave + crescent slash arc + spiked flail head)
 *   3. Free Brandish / Whirl (360-degree physics chain shield deflecting projectiles)
 *   4. Grapple Swing (taut iron chain to overhead grapple ring with latched claw)
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} hunter
 * @param {object} whipState
 * @param {object} camera
 */
export function renderChainWhip(ctx, hunter, whipState, camera) {
  if (!ctx || !hunter) return;
  const state = whipState || hunter.whipState || hunter.whip;
  if (!state || (!state.active && !state.grappling && !state.brandishing && state.phase === 'NONE')) {
    return;
  }

  const sprites = cachedWeaponSprites || buildWeaponSprites(PALETTES);
  const camX = camera && !camera.contextTranslated ? Math.round(camera.x || 0) : 0;
  const camY = camera && !camera.contextTranslated ? Math.round(camera.y || 0) : 0;

  // Determine gauntlet world coordinates
  const facing = hunter.facing || 1;
  const dirKey = state.dir || state.direction || (facing >= 0 ? 'RIGHT' : 'LEFT');
  const dirInfo = WHIP_DIRS[dirKey] || WHIP_DIRS.RIGHT;

  const handWorldX =
    state.handX !== undefined
      ? state.handX
      : (hunter.x || 0) + (hunter.width || HUNTER_CONFIG.width) * 0.5 + dirInfo.handOffsetX;
  const handWorldY =
    state.handY !== undefined
      ? state.handY
      : (hunter.y || 0) + (hunter.height || HUNTER_CONFIG.height) + dirInfo.handOffsetY;

  const hx = Math.round(handWorldX - camX);
  const hy = Math.round(handWorldY - camY);

  // --- MODE A: GRAPPLE SWING ---
  if (state.grappling || state.mode === 'GRAPPLE' || hunter.state === 'GRAPPLE') {
    const gxWorld =
      state.grappleX !== undefined
        ? state.grappleX
        : hunter.grappleTarget
        ? hunter.grappleTarget.x
        : handWorldX;
    const gyWorld =
      state.grappleY !== undefined
        ? state.grappleY
        : hunter.grappleTarget
        ? hunter.grappleTarget.y
        : handWorldY - 48;

    const gx = Math.round(gxWorld - camX);
    const gy = Math.round(gyWorld - camY);

    const numLinks = 10;
    for (let i = 1; i < numLinks; i++) {
      const t = i / numLinks;
      const lx = Math.round(lerp(hx, gx, t));
      const ly = Math.round(lerp(hy, gy, t));
      const linkSprite = i % 2 === 0 ? sprites.chainLinks.v : sprites.chainLinks.h;
      ctx.drawImage(linkSprite.canvas, lx - 4, ly - 4);
    }

    // Draw latched iron claw at the grapple ring
    const claw = sprites.grappleClaw.latched;
    ctx.drawImage(claw.canvas, gx - 8, gy - 8);
    return;
  }

  // --- MODE B: FREE BRANDISH / WHIRL ---
  if (state.brandishing || state.mode === 'BRANDISH' || state.phase === 'BRANDISH') {
    const nodes = state.nodes || state.segments;
    if (nodes && nodes.length > 1) {
      // Draw glowing motion trail behind the whirling morningstar tip
      if (state.trail && state.trail.length > 1) {
        ctx.save();
        for (let i = 0; i < state.trail.length - 1; i++) {
          const p0 = state.trail[i];
          const p1 = state.trail[i + 1];
          const alpha = ((i + 1) / state.trail.length) * 0.45;
          ctx.strokeStyle = hexToRgba(PALETTES.WEAPONS.enchantBright, alpha);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(Math.round(p0.x - camX), Math.round(p0.y - camY));
          ctx.lineTo(Math.round(p1.x - camX), Math.round(p1.y - camY));
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw chain links along physics nodes
      for (let i = 0; i < nodes.length - 1; i++) {
        const n = nodes[i];
        const nx = Math.round(n.x - camX);
        const ny = Math.round(n.y - camY);
        const link =
          i % 3 === 0
            ? sprites.chainLinks.enchantH
            : i % 2 === 0
            ? sprites.chainLinks.h
            : sprites.chainLinks.v;
        ctx.drawImage(link.canvas, nx - 4, ny - 4);
      }

      // Draw spiked flail head at final node
      const tipNode = nodes[nodes.length - 1];
      const tx = Math.round(tipNode.x - camX);
      const ty = Math.round(tipNode.y - camY);
      const rotIdx = Math.floor((state.timer || 0) * 24) & 3;
      const flail = sprites.flailHeads[rotIdx];
      ctx.drawImage(flail.canvas, tx - 9, ty - 9);
      return;
    }

    // Fallback procedural circular/pendulum brandish if nodes array not populated
    const bAngle = state.brandishAngle !== undefined ? state.brandishAngle : (state.timer || 0) * 14;
    const reach = HUNTER_CONFIG.whipReach * 0.82;
    const numLinks = HUNTER_CONFIG.whipChainSegments;
    for (let i = 1; i <= numLinks; i++) {
      const t = i / numLinks;
      const lagAngle = bAngle - (1 - t) * 0.65 * Math.sign(state.spinVel || 1);
      const r = t * reach;
      const lx = Math.round(hx + Math.cos(lagAngle) * r);
      const ly = Math.round(hy + Math.sin(lagAngle) * r);
      if (i < numLinks) {
        const link = i % 2 === 0 ? sprites.chainLinks.enchantH : sprites.chainLinks.v;
        ctx.drawImage(link.canvas, lx - 4, ly - 4);
      } else {
        const flail = sprites.flailHeadEnchanted;
        ctx.drawImage(flail.canvas, lx - 9, ly - 9);
      }
    }
    return;
  }

  // --- MODE C: 8-DIRECTIONAL STRIKE (WINDUP -> ACTIVE -> RECOVERY) ---
  const phase = state.phase || 'ACTIVE';
  const progress = clamp(state.progress !== undefined ? state.progress : 0.5, 0, 1);

  if (phase === 'WINDUP') {
    // Coiled morningstar behind shoulder with gathering astral spark
    const backX = hx - facing * 13;
    const backY = hy - 5 + Math.round(Math.sin(progress * PI) * 4);
    const midX = Math.round((hx + backX) * 0.5);
    const midY = Math.max(hy, backY) + 6;

    for (let i = 1; i <= 5; i++) {
      const t = i / 5;
      evalQuadraticBezier(hx, hy, midX, midY, backX, backY, t, _ptVec);
      const link = i % 2 === 0 ? sprites.chainLinks.h : sprites.chainLinks.v;
      ctx.drawImage(link.canvas, Math.round(_ptVec.x) - 4, Math.round(_ptVec.y) - 4);
    }

    const flail = sprites.flailHeads[0];
    ctx.drawImage(flail.canvas, backX - 9, backY - 9);
    if (progress > 0.45) {
      const spark = sprites.hitSparks[0];
      ctx.drawImage(spark.canvas, backX - 10, backY - 10);
    }
    return;
  }

  // ACTIVE or RECOVERY strike along 8-direction vector
  const maxReach = state.reach || HUNTER_CONFIG.whipReach;
  let extRatio = 1.0;
  let waveAmp = 0;

  if (phase === 'ACTIVE') {
    // Fast snap out to full extension
    extRatio = clamp(progress * 1.45, 0.25, 1.0);
    waveAmp = (1 - extRatio) * 9.0;
  } else if (phase === 'RECOVERY') {
    extRatio = clamp(1.0 - progress * 0.65, 0.35, 1.0);
    waveAmp = progress * 5.0;
  }

  const reach = maxReach * extRatio;
  const tipX =
    state.tipX !== undefined ? Math.round(state.tipX - camX) : Math.round(hx + dirInfo.dx * reach);
  const tipY =
    state.tipY !== undefined ? Math.round(state.tipY - camY) : Math.round(hy + dirInfo.dy * reach);

  const perpX = -dirInfo.dy;
  const perpY = dirInfo.dx;

  // Draw crescent slash arc at peak extension
  if (phase === 'ACTIVE' && extRatio >= 0.85) {
    const arcSprite = sprites.slashArcs[dirKey];
    if (arcSprite) {
      ctx.drawImage(arcSprite.canvas, tipX - 18, tipY - 18);
    }
  }

  // Draw ornate handle at hunter's gauntlet
  ctx.drawImage(sprites.chainLinks.handle.canvas, hx - 6, hy - 6);

  // Draw multi-segment chain links from gauntlet to morningstar tip
  const numSegments = HUNTER_CONFIG.whipChainSegments;
  const isDiagonal = Math.abs(dirInfo.dx) > 0.1 && Math.abs(dirInfo.dy) > 0.1;
  const isVertical = Math.abs(dirInfo.dx) < 0.1;

  for (let i = 1; i < numSegments; i++) {
    const t = i / numSegments;
    const wave = Math.sin(t * PI * 2.0 + progress * PI * 3.0) * waveAmp * Math.sin(t * PI);
    const lx = Math.round(lerp(hx, tipX, t) + perpX * wave);
    const ly = Math.round(lerp(hy, tipY, t) + perpY * wave);

    let linkSprite;
    if (phase === 'ACTIVE' && extRatio > 0.9 && i % 2 === 0) {
      linkSprite = isVertical ? sprites.chainLinks.enchantV : sprites.chainLinks.enchantH;
    } else if (isDiagonal) {
      linkSprite = dirInfo.dx * dirInfo.dy > 0 ? sprites.chainLinks.d2 : sprites.chainLinks.d1;
    } else if (isVertical) {
      linkSprite = i % 2 === 0 ? sprites.chainLinks.v : sprites.chainLinks.h;
    } else {
      linkSprite = i % 2 === 0 ? sprites.chainLinks.h : sprites.chainLinks.v;
    }

    ctx.drawImage(linkSprite.canvas, lx - 4, ly - 4);
  }

  // Draw spiked morningstar flail head at tip (flashing cyan/white at peak snap)
  const isPeakSnap = phase === 'ACTIVE' && progress >= 0.55 && progress <= 0.88;
  const flailSprite = isPeakSnap
    ? sprites.flailHeadFlash
    : phase === 'ACTIVE'
    ? sprites.flailHeadEnchanted
    : sprites.flailHeads[Math.floor(progress * 4) & 3];

  ctx.drawImage(flailSprite.canvas, tipX - 9, tipY - 9);
}