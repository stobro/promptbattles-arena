/**
 * Procedural 16-bit Multi-Layer Parallax Background & Title Crest Generator.
 *
 * Constructs seamless horizontal parallax layers and focal gothic landmarks for all zones:
 *   - Sky Dithering Gradients (Stormy Midnight Sky, Cathedral Vault Darkness,
 *     Subterranean Abyss, and Blood-Eclipse Sky)
 *   - Celestial Bodies: Giant Craters-Detailed Silver Moon & Sanguine Blood-Eclipse Moon
 *   - Distant Jagged Carpathian Crags & Mist-Shrouded Mountain Ranges
 *   - Towering Silhouette of Castle Morvath (flying buttresses, spires, viaducts, lit windows)
 *   - Haunted Dead-Wood Forest Silhouettes (layered twisted oaks & rolling fog banks)
 *   - Grand Cathedral Nave Interior (ribbed vaults, triforium galleries, giant rose windows)
 *   - Clockwork Astral Orrery Hall (interlocking bronze/iron cogwheels & chains)
 *   - Subterranean Flooded Catacombs (tiered Romanesque/Gothic aqueducts & weeping arches)
 *   - High Altar of the Seraph (obsidian colonnades & eclipse stained glass)
 *   - Ornate 16-bit Gothic Title Crest ("CASTLE MORVATH: VESPER OF THE SANGUINE ECLIPSE")
 *     positioned cleanly below the top HUD bar so both the HUD and the Hunter's march are 100% clear.
 */

import {
  PixelSurface,
  applyOutline,
  ditherRect,
  ditherGradientRect,
  drawGothicArch,
  BAYER_4X4
} from './pixel_surface.js';
import { PALETTES, hexToRgba } from '../data/palettes.js';
import { drawText } from '../data/bitmap_font.js';
import { SCREEN_HEIGHT } from '../data/constants.js';
import { PI, TWO_PI, clamp, hash2D } from '../utils/math.js';

/**
 * Builds all offscreen parallax layer surfaces and the ornate Title Logo Crest.
 */
export function buildParallaxLayers(palettes = PALETTES) {
  const paraPal = palettes.PARALLAX || PALETTES.PARALLAX;
  const tilePal = palettes.TILES || PALETTES.TILES;
  const glassPal = palettes.STAINED_GLASS || PALETTES.STAINED_GLASS;
  const bossPal = palettes.BOSS_MALAKOR || PALETTES.BOSS_MALAKOR;
  const uiPal = palettes.UI || PALETTES.UI;

  // 1. Sky Vertical Dithered Strips (32x224, stretched/tiled across any viewport width)
  const skies = {
    STORM_NIGHT: buildSkyGradientStrip([
      paraPal.skyTop,
      paraPal.skyUpper,
      paraPal.skyMid,
      paraPal.skyLower,
      paraPal.skyHorizon,
      paraPal.mountainFar
    ]),
    CATHEDRAL_DARK: buildSkyGradientStrip([
      PALETTES.VOID_BLACK,
      paraPal.skyTop,
      paraPal.skyUpper,
      tilePal.stoneDeep,
      tilePal.stoneAbyss
    ]),
    CRYPT_ABYSS: buildSkyGradientStrip([
      PALETTES.VOID_BLACK,
      '#060912',
      paraPal.cryptWaterDeep,
      '#0b1420',
      paraPal.cryptWaterDeep
    ]),
    BLOOD_ECLIPSE: buildSkyGradientStrip([
      PALETTES.VOID_BLACK,
      '#1a0512',
      '#34091e',
      paraPal.eclipseHorizon,
      bossPal.crimsonDeep,
      '#1c0612'
    ])
  };

  // 2. Celestial Bodies: Giant Silver Moon (76x76) & Blood-Eclipse Seraph Moon (84x84)
  const silverMoon = buildGiantSilverMoon(paraPal);
  const bloodMoon = buildGiantBloodMoon(paraPal, bossPal);

  // 3. Storm Cloud Bands (256x56 seamless horizontal tile)
  const stormCloudsFar = buildStormCloudsLayer(paraPal, false);
  const stormCloudsNear = buildStormCloudsLayer(paraPal, true);
  const eclipseClouds = buildEclipseCloudsLayer(paraPal, bossPal);

  // 4. Enormous Silhouette of Castle Morvath on its Crag (192x168 landmark)
  const castleMorvathSilhouette = buildCastleMorvathSilhouette(paraPal, glassPal);

  // 5. Distant Jagged Mountains & Crags (256x128 seamless horizontal tile)
  const mountainsFar = buildMountainsLayer(paraPal, true);
  const mountainsNear = buildMountainsLayer(paraPal, false);

  // 6. Haunted Dead Forest Silhouettes (256x112 seamless horizontal tiles)
  const forestFar = buildDeadForestLayer(paraPal, tilePal, true);
  const forestNear = buildDeadForestLayer(paraPal, tilePal, false);

  // 7. Grand Cathedral Nave Parallax Layers (Zone 2)
  const cathedralFarVaults = buildCathedralFarVaultsLayer(tilePal, glassPal);
  const cathedralNearButtresses = buildCathedralNearButtressesLayer(tilePal, glassPal);

  // 8. Clockwork Orrery & Rotating Chamber Backdrop Layers (Zone 3A)
  const clockworkFarGears = buildClockworkGearsLayer(tilePal, true);
  const clockworkNearGears = buildClockworkGearsLayer(tilePal, false);

  // 9. Subterranean Flooded Crypt Aqueduct Layers (Zone 3B)
  const cryptFarAqueduct = buildCryptAqueductLayer(tilePal, paraPal, true);
  const cryptNearArches = buildCryptAqueductLayer(tilePal, paraPal, false);

  // 10. Sanctum of the Sanguine Seraph Colonnade Layer (Zone 4)
  const sanctumColonnade = buildSanctumColonnadeLayer(tilePal, bossPal, glassPal);

  // 11. Ornate 16-bit Gothic Title Crest Emblem (236x50)
  const titleCrest = buildTitleCrestEmblem(uiPal, bossPal, tilePal);

  const layers = {
    skies,
    silverMoon,
    bloodMoon,
    stormCloudsFar,
    stormCloudsNear,
    eclipseClouds,
    castleMorvathSilhouette,
    mountainsFar,
    mountainsNear,
    forestFar,
    forestNear,
    cathedralFarVaults,
    cathedralNearButtresses,
    clockworkFarGears,
    clockworkNearGears,
    cryptFarAqueduct,
    cryptNearArches,
    sanctumColonnade,
    titleCrest
  };

  return {
    ...layers,
    renderZoneBackdrop(
      ctx,
      zoneId,
      cameraX,
      cameraY,
      viewWidth,
      viewHeight = SCREEN_HEIGHT,
      time = 0,
      lightningFlash = 0
    ) {
      renderParallaxScene(
        ctx,
        layers,
        zoneId,
        cameraX,
        cameraY,
        viewWidth,
        viewHeight,
        time,
        lightningFlash
      );
    }
  };
}

function wrapLayer(id, surface) {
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
// 1. SKY GRADIENTS, GIANT MOON & STORM CLOUDS
// ============================================================================

function buildSkyGradientStrip(rampColors) {
  const s = new PixelSurface(32, SCREEN_HEIGHT);
  ditherGradientRect(s, 0, 0, 32, SCREEN_HEIGHT, rampColors);

  for (let i = 0; i < 18; i++) {
    const sx = Math.floor(hash2D(i, 11, 901) * 31);
    const sy = Math.floor(hash2D(i, 23, 901) * 72);
    const bright = i % 3 === 0 ? '#ffffff' : '#9894b8';
    s.setPixel(sx, sy, bright);
  }
  return wrapLayer('sky_strip', s);
}

function buildGiantSilverMoon(paraPal) {
  const s = new PixelSurface(76, 76);
  const cx = 38;
  const cy = 38;
  const r = 30;

  for (let py = 0; py < 76; py++) {
    for (let px = 0; px < 76; px++) {
      const dist = Math.hypot(px - cx, py - cy);
      if (dist > r && dist <= r + 6) {
        const bayer = BAYER_4X4[py & 3][px & 3];
        const ratio = 1 - (dist - r) / 6;
        if (bayer < ratio * 10) {
          s.setPixel(px, py, paraPal.cloudRim);
        }
      }
    }
  }

  s.fillCircle(cx, cy, r, paraPal.moonShadow);
  s.fillCircle(cx - 1, cy - 1, r - 1, paraPal.moonMid);
  s.fillCircle(cx - 3, cy - 3, r - 4, paraPal.moonBright);
  s.fillCircle(cx - 7, cy - 7, r - 11, paraPal.moonCore);

  const mares = [
    { x: cx + 8, y: cy - 6, rx: 9, ry: 7 },
    { x: cx + 4, y: cy + 8, rx: 11, ry: 6 },
    { x: cx - 8, y: cy + 12, rx: 7, ry: 5 },
    { x: cx + 14, y: cy + 3, rx: 6, ry: 8 }
  ];
  for (const m of mares) {
    for (let dy = -m.ry; dy <= m.ry; dy++) {
      for (let dx = -m.rx; dx <= m.rx; dx++) {
        if ((dx * dx) / (m.rx * m.rx) + (dy * dy) / (m.ry * m.ry) <= 1) {
          const px = m.x + dx;
          const py = m.y + dy;
          if (Math.hypot(px - cx, py - cy) < r - 1) {
            const bayer = BAYER_4X4[py & 3][px & 3];
            s.setPixel(px, py, bayer < 8 ? paraPal.moonCrater : paraPal.moonMid);
          }
        }
      }
    }
  }

  const craters = [
    { x: cx - 4, y: cy + 4, r: 4 },
    { x: cx + 11, y: cy - 12, r: 3 },
    { x: cx + 12, y: cy + 14, r: 4 },
    { x: cx - 14, y: cy + 6, r: 3 }
  ];
  for (const c of craters) {
    s.strokeCircle(c.x, c.y, c.r, paraPal.moonShadow);
    s.fillCircle(c.x, c.y, c.r - 1, paraPal.moonCrater);
    s.setPixel(c.x - c.r + 1, c.y - 1, paraPal.moonCore);
  }

  return wrapLayer('silver_moon', s);
}

function buildGiantBloodMoon(paraPal, bossPal) {
  const s = new PixelSurface(84, 84);
  const cx = 42;
  const cy = 42;
  const r = 33;

  for (let i = 0; i < 16; i++) {
    const a = (i * TWO_PI) / 16;
    const len = i % 2 === 0 ? r + 8 : r + 5;
    s.line(
      cx + Math.cos(a) * (r - 2),
      cy + Math.sin(a) * (r - 2),
      cx + Math.cos(a) * len,
      cy + Math.sin(a) * len,
      i % 2 === 0 ? paraPal.bloodMoonBright : paraPal.bloodMoonMid,
      2
    );
  }

  s.fillCircle(cx, cy, r, paraPal.bloodMoonDeep);
  s.fillCircle(cx - 1, cy - 1, r - 2, paraPal.bloodMoonMid);
  s.fillCircle(cx - 3, cy - 3, r - 6, paraPal.bloodMoonBright);
  s.fillCircle(cx - 6, cy - 6, r - 14, paraPal.bloodMoonCore);

  s.fillCircle(cx + 6, cy + 5, r - 7, bossPal.crimsonDeep);
  s.fillCircle(cx + 8, cy + 7, r - 11, '#12030a');

  s.strokeCircle(cx, cy, r - 1, paraPal.bloodMoonBright);
  s.strokeCircle(cx - 1, cy - 1, r - 2, paraPal.bloodMoonCore);

  return wrapLayer('blood_moon', s);
}

function buildStormCloudsLayer(paraPal, isNear) {
  const w = 256;
  const h = 56;
  const s = new PixelSurface(w, h);

  const cTop = isNear ? paraPal.cloudRim : paraPal.cloudMid;
  const cMid = isNear ? paraPal.cloudMid : paraPal.cloudDark;
  const cBot = isNear ? paraPal.cloudDark : paraPal.cloudDeep;

  for (let x = 0; x < w; x++) {
    const a1 = (x / w) * TWO_PI;
    const a2 = (x / w) * TWO_PI * 3 + (isNear ? 1.2 : 0.4);
    const a3 = (x / w) * TWO_PI * 7 + (isNear ? 2.5 : 1.1);

    const topY = Math.round(
      14 + Math.sin(a1) * 5 + Math.cos(a2) * 4 + Math.sin(a3) * 2
    );
    const botY = Math.round(
      42 + Math.cos(a1 * 2) * 5 + Math.sin(a2) * 3
    );

    if (botY > topY) {
      s.vline(x, topY, topY + 2, cTop);
      s.vline(x, topY + 3, Math.min(h - 1, topY + 10), cMid);
      s.vline(x, Math.min(h - 1, topY + 11), Math.min(h - 1, botY), cBot);

      if ((x & 1) === 0 && topY + 3 < h) {
        s.setPixel(x, topY + 3, cTop);
      }
      if ((x & 1) === 1 && topY + 11 < h) {
        s.setPixel(x, topY + 11, cMid);
      }
    }
  }

  return wrapLayer(isNear ? 'storm_clouds_near' : 'storm_clouds_far', s);
}

function buildEclipseCloudsLayer(paraPal, bossPal) {
  const w = 256;
  const h = 56;
  const s = new PixelSurface(w, h);

  for (let x = 0; x < w; x++) {
    const a1 = (x / w) * TWO_PI * 2;
    const a2 = (x / w) * TWO_PI * 5 + 0.8;
    const topY = Math.round(12 + Math.sin(a1) * 5 + Math.cos(a2) * 3);
    const botY = Math.round(44 + Math.sin(a2) * 4);

    s.vline(x, topY, topY + 2, bossPal.crimsonBright);
    s.vline(x, topY + 3, topY + 10, bossPal.crimsonMid);
    s.vline(x, topY + 11, botY, bossPal.crimsonDeep);
  }
  return wrapLayer('eclipse_clouds', s);
}

// ============================================================================
// 2. ENORMOUS SILHOUETTE OF CASTLE MORVATH ON ITS JAGGED CRAG
// ============================================================================

function buildCastleMorvathSilhouette(paraPal, glassPal) {
  const w = 192;
  const h = 168;
  const s = new PixelSurface(w, h);
  const cx = 104;

  s.fillPolygon(
    [
      [cx - 56, 167],
      [cx - 42, 118],
      [cx - 28, 92],
      [cx + 32, 92],
      [cx + 48, 122],
      [cx + 68, 167]
    ],
    paraPal.castleSilhouette
  );
  s.line(cx - 56, 167, cx - 42, 118, paraPal.castleEdge, 2);
  s.line(cx - 42, 118, cx - 28, 92, paraPal.mountainHighlight, 2);
  s.line(cx - 24, 102, cx - 34, 152, paraPal.castleEdge, 1);
  s.line(cx + 8, 98, cx + 22, 160, paraPal.castleEdge, 1);

  s.fillRect(4, 114, 66, 38, paraPal.castleSilhouette);
  s.hline(4, 69, 114, paraPal.mountainHighlight);
  for (let bx = 6; bx < 68; bx += 6) {
    s.fillRect(bx, 111, 3, 3, paraPal.castleSilhouette);
    s.setPixel(bx, 111, paraPal.mountainHighlight);
  }
  for (let ax = 12; ax <= 56; ax += 14) {
    for (let py = 122; py < 152; py++) {
      const archW = py < 130 ? Math.max(1, Math.floor((py - 121) * 0.6)) : 4;
      for (let dx = -archW; dx <= archW; dx++) {
        s.clearPixel(ax + dx, py);
      }
      s.setPixel(ax - archW - 1, py, paraPal.castleEdge);
    }
  }

  s.fillRect(cx - 32, 68, 66, 28, paraPal.castleSilhouette);
  s.vline(cx - 32, 68, 94, paraPal.mountainHighlight);
  for (let bx = cx - 32; bx < cx + 34; bx += 5) {
    s.fillRect(bx, 65, 3, 3, paraPal.castleSilhouette);
    s.setPixel(bx, 65, paraPal.castleEdge);
  }

  s.fillRect(cx - 20, 42, 42, 30, paraPal.castleSilhouette);
  s.fillPolygon(
    [
      [cx + 1, 26],
      [cx + 24, 42],
      [cx - 22, 42]
    ],
    paraPal.castleSilhouette
  );
  s.line(cx + 1, 26, cx - 22, 42, paraPal.mountainHighlight, 1);

  for (const side of [-1, 1]) {
    for (let tier = 0; tier < 3; tier++) {
      const by = 46 + tier * 7;
      const innerX = cx + side * 20;
      const outerX = cx + side * 30;
      s.line(innerX, by, outerX, by + 5, paraPal.castleSilhouette, 2);
      if (side < 0) {
        s.line(innerX, by - 1, outerX, by + 4, paraPal.mountainHighlight, 1);
      }
    }
    const pierX = cx + side * 30;
    s.fillRect(pierX - 2, 40, 4, 30, paraPal.castleSilhouette);
    s.fillPolygon(
      [
        [pierX - 3, 40],
        [pierX + 3, 40],
        [pierX, 31]
      ],
      paraPal.castleSilhouette
    );
    s.setPixel(pierX, 31, paraPal.mountainHighlight);
  }

  const towers = [
    { tx: cx - 24, topY: 22, w: 10, spireH: 14 },
    { tx: cx + 24, topY: 24, w: 10, spireH: 14 },
    { tx: cx - 10, topY: 16, w: 8, spireH: 12 },
    { tx: cx + 12, topY: 18, w: 8, spireH: 12 },
    { tx: cx + 1, topY: 14, w: 14, spireH: 13 }
  ];

  for (const t of towers) {
    const leftX = t.tx - Math.floor(t.w * 0.5);
    const rightX = leftX + t.w;
    s.fillRect(leftX, t.topY, t.w, 72 - t.topY, paraPal.castleSilhouette);
    s.vline(leftX, t.topY, 70, paraPal.mountainHighlight);
    s.vline(leftX + 1, t.topY, 70, paraPal.castleEdge);

    s.fillRect(leftX - 2, t.topY, t.w + 4, 3, paraPal.castleSilhouette);
    s.hline(leftX - 2, rightX + 1, t.topY, paraPal.mountainHighlight);

    const apexY = t.topY - t.spireH;
    s.fillPolygon(
      [
        [t.tx, apexY],
        [rightX + 2, t.topY],
        [leftX - 2, t.topY]
      ],
      paraPal.castleSilhouette
    );
    s.line(t.tx, apexY, leftX - 2, t.topY, paraPal.moonShadow, 1);
    s.line(t.tx, apexY, leftX, t.topY, paraPal.mountainHighlight, 1);

    s.vline(t.tx, apexY - 4, apexY, paraPal.moonMid);
    s.hline(t.tx - 2, t.tx + 2, apexY - 2, paraPal.moonMid);
  }

  const windows = [
    { x: cx + 1, y: 21, w: 3, h: 6, crimson: true },
    { x: cx + 1, y: 34, w: 4, h: 7, crimson: true },
    { x: cx - 24, y: 30, w: 2, h: 5, crimson: false },
    { x: cx + 24, y: 32, w: 2, h: 5, crimson: false },
    { x: cx - 12, y: 50, w: 3, h: 7, crimson: false },
    { x: cx + 12, y: 50, w: 3, h: 7, crimson: false },
    { x: cx - 20, y: 74, w: 2, h: 5, crimson: false },
    { x: cx + 18, y: 74, w: 2, h: 5, crimson: false }
  ];

  for (const win of windows) {
    const cMain = win.crimson ? paraPal.castleWindowCrimson : paraPal.castleWindowLit;
    const cCore = win.crimson ? glassPal.rubyGlow : glassPal.amberGlow;
    s.fillRect(win.x - 1, win.y, win.w, win.h, cMain);
    s.vline(win.x, win.y + 1, win.y + win.h - 2, cCore);
    s.setPixel(win.x, win.y + 1, '#ffffff');
  }

  s.fillCircle(cx + 1, 52, 5, glassPal.rubyDark);
  s.fillCircle(cx + 1, 52, 3, glassPal.rubyBright);
  s.setPixel(cx + 1, 52, glassPal.amberGlow);

  return wrapLayer('castle_morvath_silhouette', s);
}

// ============================================================================
// 3. MOUNTAINS & HAUNTED DEAD FOREST PARALLAX STRIPS (256px Seamless)
// ============================================================================

function buildMountainsLayer(paraPal, isFar) {
  const w = 256;
  const h = 128;
  const s = new PixelSurface(w, h);

  const cBody = isFar ? paraPal.mountainFar : paraPal.mountainMid;
  const cShadow = isFar ? paraPal.skyTop : paraPal.mountainFar;
  const cRim = isFar ? paraPal.mountainMid : paraPal.mountainHighlight;
  const cSnow = isFar ? paraPal.mountainHighlight : paraPal.cloudRim;

  const peaks = isFar
    ? [
        { x: 0, y: 42 },
        { x: 32, y: 14 },
        { x: 68, y: 50 },
        { x: 108, y: 20 },
        { x: 148, y: 56 },
        { x: 196, y: 10 },
        { x: 232, y: 46 },
        { x: 256, y: 42 }
      ]
    : [
        { x: 0, y: 52 },
        { x: 44, y: 22 },
        { x: 86, y: 60 },
        { x: 132, y: 18 },
        { x: 176, y: 58 },
        { x: 218, y: 26 },
        { x: 256, y: 52 }
      ];

  for (let i = 0; i < peaks.length - 1; i++) {
    const p0 = peaks[i];
    const p1 = peaks[i + 1];
    const span = p1.x - p0.x;

    for (let x = p0.x; x < p1.x; x++) {
      const t = (x - p0.x) / span;
      const cragNoise = Math.sin(t * PI * 4) * 2.2;
      const ridgeY = Math.round(p0.y + (p1.y - p0.y) * t + cragNoise);

      s.vline(x, ridgeY, h - 1, cBody);

      if (p1.y < p0.y) {
        s.setPixel(x, ridgeY, cSnow);
        s.vline(x, ridgeY + 1, Math.min(h - 1, ridgeY + 5), cRim);
      } else {
        s.setPixel(x, ridgeY, cRim);
        s.vline(x, ridgeY + 1, h - 1, cShadow);
      }
    }

    if (p0.y < p1.y) {
      s.line(p0.x, p0.y, p0.x + 14, h - 1, cRim, 1);
    }
  }

  return wrapLayer(isFar ? 'mountains_far' : 'mountains_near', s);
}

function buildDeadForestLayer(paraPal, tilePal, isFar) {
  const w = 256;
  const h = 112;
  const s = new PixelSurface(w, h);

  const cTrunk = isFar ? paraPal.forestFar : paraPal.forestMid;
  const cHighlight = isFar ? paraPal.forestNear : tilePal.stoneDark;
  const groundH = isFar ? 24 : 18;

  for (let x = 0; x < w; x++) {
    const hillY = Math.round(h - groundH + Math.sin((x / w) * TWO_PI * 2) * 4);
    s.vline(x, hillY, h - 1, cTrunk);
    s.setPixel(x, hillY, cHighlight);
  }

  const treeCount = isFar ? 14 : 9;
  const spacing = w / treeCount;

  for (let i = 0; i < treeCount; i++) {
    const tx = Math.round(i * spacing + spacing * 0.5);
    const trunkW = isFar ? 3 : 6;
    const topY = isFar ? 28 + ((i * 7) % 18) : 14 + ((i * 11) % 20);
    const baseY = h - groundH + 4;

    s.fillPolygon(
      [
        [tx - Math.floor(trunkW * 0.5), topY + 14],
        [tx + Math.ceil(trunkW * 0.5), topY + 14],
        [tx + trunkW + 2, baseY],
        [tx - trunkW - 2, baseY]
      ],
      cTrunk
    );
    s.vline(tx - Math.floor(trunkW * 0.5), topY + 14, baseY - 2, cHighlight);

    for (const dir of [-1, 1]) {
      const bx1 = tx + dir * (isFar ? 9 : 15);
      const by1 = topY + 4;
      s.line(tx, topY + 18, bx1, by1, cTrunk, isFar ? 2 : 3);
      if (dir < 0) {
        s.line(tx, topY + 17, bx1, by1 - 1, cHighlight, 1);
      }
      s.line(
        Math.round((tx + bx1) * 0.5),
        Math.round((topY + 18 + by1) * 0.5),
        bx1 - dir * 3,
        topY - 2,
        cTrunk,
        1
      );
    }
  }

  ditherRect(s, 0, h - 14, w, 14, paraPal.mountainNear, null, 'BAYER_25');

  return wrapLayer(isFar ? 'forest_far' : 'forest_near', s);
}

// ============================================================================
// 4. INTERIOR PARALLAX LAYERS (CATHEDRAL NAVE, CLOCKWORK HALL, CRYPT, SANCTUM)
// ============================================================================

function buildCathedralFarVaultsLayer(tilePal, glassPal) {
  const w = 256;
  const h = SCREEN_HEIGHT;
  const s = new PixelSurface(w, h);

  s.fillRect(0, 0, w, h, tilePal.stoneAbyss);

  for (let bayX = 0; bayX < w; bayX += 64) {
    const cx = bayX + 32;

    s.line(bayX, 44, cx, 6, tilePal.stoneDeep, 3);
    s.line(bayX + 63, 44, cx, 6, tilePal.stoneDeep, 3);
    s.line(bayX, 44, cx, 6, tilePal.stoneDark, 1);
    s.line(bayX + 63, 44, cx, 6, tilePal.stoneDark, 1);
    s.fillCircle(cx, 6, 3, tilePal.goldTrimDark);

    const isRuby = (bayX / 64) % 2 === 0;
    const cGlassDark = isRuby ? glassPal.rubyDark : glassPal.sapphireDark;
    const cGlassMid = isRuby ? glassPal.rubyMid : glassPal.sapphireMid;
    const cGlassBright = isRuby ? glassPal.rubyBright : glassPal.sapphireBright;
    const cGlassGlow = isRuby ? glassPal.rubyGlow : glassPal.sapphireGlow;

    drawGothicArch(s, cx, 24, 16, 94, {
      frameDark: PALETTES.VOID_BLACK,
      frameMid: tilePal.stoneDeep,
      frameLight: tilePal.stoneDark,
      interior: cGlassDark
    });

    for (let py = 46; py < 114; py += 10) {
      s.hline(cx - 14, cx + 14, py, glassPal.leadLine);
      for (let px = cx - 12; px <= cx + 10; px += 6) {
        s.fillRect(px, py + 2, 4, 6, (px + py) % 12 === 0 ? cGlassBright : cGlassMid);
        s.setPixel(px + 1, py + 3, cGlassGlow);
      }
    }
    s.vline(cx, 38, 116, glassPal.leadLine);
    s.fillCircle(cx, 38, 7, glassPal.leadLine);
    s.fillCircle(cx, 38, 5, glassPal.amberBright);
    s.fillCircle(cx, 38, 2, cGlassGlow);

    s.hline(bayX, bayX + 63, 119, tilePal.stoneMid);
    s.hline(bayX, bayX + 63, 152, tilePal.stoneMid);
    for (let tx = bayX + 10; tx <= bayX + 54; tx += 14) {
      drawGothicArch(s, tx, 124, 5, 26, {
        frameDark: PALETTES.VOID_BLACK,
        frameMid: tilePal.stoneDeep,
        frameLight: tilePal.stoneDark,
        interior: PALETTES.VOID_BLACK
      });
    }

    s.fillRect(bayX - 3, 0, 6, h, tilePal.stoneDeep);
    s.vline(bayX - 1, 0, h - 1, tilePal.stoneDark);
    s.vline(bayX, 0, h - 1, tilePal.stoneMid);
  }

  return wrapLayer('cathedral_far_vaults', s);
}

function buildCathedralNearButtressesLayer(tilePal, glassPal) {
  const w = 256;
  const h = SCREEN_HEIGHT;
  const s = new PixelSurface(w, h);

  for (let bx = 0; bx < w; bx += 128) {
    s.fillRect(bx, 0, 20, h, tilePal.stoneDeep);
    s.fillRect(bx + 2, 0, 16, h, tilePal.stoneDark);
    s.vline(bx + 5, 0, h - 1, tilePal.stoneMid);
    s.vline(bx + 8, 0, h - 1, tilePal.stoneLight);
    s.vline(bx + 14, 0, h - 1, tilePal.stoneAbyss);

    for (let dx = 20; dx < 128; dx++) {
      const norm = Math.abs(dx - 74) / 54;
      const archBottomY = Math.round(8 + Math.pow(norm, 2.2) * 34);
      s.vline(bx + dx, 0, archBottomY, tilePal.stoneDeep);
      s.setPixel(bx + dx, archBottomY, tilePal.stoneMid);
      s.setPixel(bx + dx, archBottomY - 1, tilePal.goldTrimDark);
    }
  }

  return wrapLayer('cathedral_near_buttresses', s);
}

function buildClockworkGearsLayer(tilePal, isFar) {
  const w = 256;
  const h = SCREEN_HEIGHT;
  const s = new PixelSurface(w, h);

  if (isFar) {
    s.fillRect(0, 0, w, h, tilePal.stoneAbyss);
    for (let cx = 24; cx < w; cx += 64) {
      for (let py = 0; py < h; py += 6) {
        s.strokeRect(cx - 2, py, 5, 5, tilePal.ironGrateDark);
        s.setPixel(cx - 1, py + 1, tilePal.ironGrateMid);
      }
    }
  }

  const gears = isFar
    ? [
        { cx: 48, cy: 64, r: 36, teeth: 16 },
        { cx: 128, cy: 132, r: 44, teeth: 20 },
        { cx: 208, cy: 58, r: 32, teeth: 14 }
      ]
    : [
        { cx: 64, cy: 168, r: 38, teeth: 16 },
        { cx: 192, cy: 156, r: 42, teeth: 18 }
      ];

  const cDark = isFar ? tilePal.ironGrateDark : tilePal.goldTrimDark;
  const cMid = isFar ? tilePal.ironGrateMid : tilePal.goldTrimMid;
  const cLight = isFar ? tilePal.ironGrateLight : tilePal.goldTrimLight;

  for (const g of gears) {
    for (let i = 0; i < g.teeth; i++) {
      const a = (i * TWO_PI) / g.teeth;
      const tx = Math.round(g.cx + Math.cos(a) * (g.r + 3));
      const ty = Math.round(g.cy + Math.sin(a) * (g.r + 3));
      s.fillCircle(tx, ty, 3, cMid);
      s.setPixel(tx - 1, ty - 1, cLight);
    }
    for (let dr = -4; dr <= 0; dr++) {
      s.strokeCircle(g.cx, g.cy, g.r + dr, dr === -2 ? cLight : cDark);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i * TWO_PI) / 6;
      s.line(
        g.cx,
        g.cy,
        g.cx + Math.cos(a) * (g.r - 4),
        g.cy + Math.sin(a) * (g.r - 4),
        cMid,
        3
      );
    }
    s.fillCircle(g.cx, g.cy, 7, cDark);
    s.fillCircle(g.cx, g.cy, 4, cLight);
  }

  return wrapLayer(isFar ? 'clockwork_far_gears' : 'clockwork_near_gears', s);
}

function buildCryptAqueductLayer(tilePal, paraPal, isFar) {
  const w = 256;
  const h = SCREEN_HEIGHT;
  const s = new PixelSurface(w, h);

  if (isFar) {
    s.fillRect(0, 0, w, h, tilePal.stoneAbyss);
    for (let ax = 0; ax < w; ax += 32) {
      s.fillRect(ax, 36, 32, 80, tilePal.brickDeep);
      drawGothicArch(s, ax + 16, 46, 10, 70, {
        frameDark: PALETTES.VOID_BLACK,
        frameMid: tilePal.brickDark,
        frameLight: tilePal.brickMid,
        interior: PALETTES.VOID_BLACK
      });
      if ((ax / 32) % 2 === 0) {
        s.vline(ax + 15, 104, h - 1, paraPal.cryptWaterMid);
        s.vline(ax + 16, 104, h - 1, paraPal.cryptWaterSurface);
      }
    }
    s.hline(0, w - 1, 35, tilePal.stoneMid);
  } else {
    for (let px = 0; px < w; px += 96) {
      s.fillRect(px, 0, 16, h, tilePal.stoneDeep);
      s.vline(px + 3, 0, h - 1, tilePal.stoneDark);
      s.vline(px + 6, 0, h - 1, tilePal.mossDark);
      for (let vx = px + 18; vx < px + 90; vx += 14) {
        const vLen = 10 + ((vx * 7) % 18);
        s.vline(vx, 0, vLen, tilePal.mossDark);
        s.setPixel(vx, vLen, tilePal.mossMid);
      }
    }
  }

  return wrapLayer(isFar ? 'crypt_far_aqueduct' : 'crypt_near_arches', s);
}

function buildSanctumColonnadeLayer(tilePal, bossPal, glassPal) {
  const w = 256;
  const h = SCREEN_HEIGHT;
  const s = new PixelSurface(w, h);

  for (let bx = 0; bx < w; bx += 64) {
    for (let dx = 0; dx < 64; dx++) {
      const distFromCenter = Math.abs(dx - 32);
      const archY = Math.round(18 + Math.pow(distFromCenter / 24, 1.8) * 52);
      s.vline(bx + dx, 0, Math.min(76, archY), bossPal.robeDeep);
      if (archY <= 76) {
        s.setPixel(bx + dx, archY, bossPal.goldMid);
        s.setPixel(bx + dx, archY - 1, bossPal.goldLight);
      }
    }

    s.fillCircle(bx, 22, 5, bossPal.goldDark);
    s.fillCircle(bx, 22, 3, glassPal.rubyBright);

    for (let colX = -5; colX <= 5; colX++) {
      const tx = (bx + colX + w) % w;
      const colColor =
        colX === -2
          ? bossPal.goldLight
          : colX === 0
          ? bossPal.robeMid
          : colX === 3
          ? bossPal.goldDark
          : bossPal.robeDeep;
      s.vline(tx, 36, h - 1, colColor);
    }
  }

  return wrapLayer('sanctum_colonnade', s);
}

// ============================================================================
// 5. ORNATE 16-BIT GOTHIC TITLE CREST EMBLEM
// ============================================================================

function buildTitleCrestEmblem(uiPal, bossPal, tilePal) {
  const w = 228;
  const h = 48;
  const s = new PixelSurface(w, h);
  const cx = Math.floor(w * 0.5);
  const cy = 24;

  // 1. Outstretched Demon/Bat Wings flanking the Crest
  for (const side of [-1, 1]) {
    s.fillPolygon(
      [
        [cx + side * 74, cy - 10],
        [cx + side * 98, cy - 18],
        [cx + side * 112, cy - 6],
        [cx + side * 98, cy + 12],
        [cx + side * 74, cy + 10]
      ],
      bossPal.crimsonDeep
    );
    s.fillPolygon(
      [
        [cx + side * 76, cy - 8],
        [cx + side * 96, cy - 15],
        [cx + side * 106, cy - 5],
        [cx + side * 94, cy + 8],
        [cx + side * 76, cy + 6]
      ],
      bossPal.crimsonDark
    );

    // Golden wing bone struts & claws
    s.line(cx + side * 74, cy - 9, cx + side * 98, cy - 18, uiPal.goldBright, 2);
    s.line(cx + side * 98, cy - 18, cx + side * 112, cy - 6, uiPal.goldShine, 2);
    s.setPixel(cx + side * 98, cy - 20, '#ffffff');
  }

  // 2. Crowned Sanguine Ruby Medallion at Top & Bottom Finials (outside the text field)
  s.fillCircle(cx, 5, 5, uiPal.goldDark);
  s.fillCircle(cx, 5, 3, bossPal.crimsonBright);
  s.setPixel(cx - 1, 4, '#ffffff');

  // 3. Ornate Velvet & Gold Gothic Escutcheon Plate (Clean dark interior for 100% text legibility)
  s.fillPolygon(
    [
      [cx - 84, cy - 15],
      [cx + 84, cy - 15],
      [cx + 92, cy],
      [cx + 84, cy + 18],
      [cx - 84, cy + 18],
      [cx - 92, cy]
    ],
    PALETTES.VOID_BLACK
  );
  s.fillPolygon(
    [
      [cx - 81, cy - 13],
      [cx + 81, cy - 13],
      [cx + 88, cy],
      [cx + 81, cy + 16],
      [cx - 81, cy + 16],
      [cx - 88, cy]
    ],
    '#0e071a'
  );

  // Double Bevelled Gold Filigree Frame
  s.hline(cx - 82, cx + 82, cy - 14, uiPal.goldShine);
  s.hline(cx - 80, cx + 80, cy - 13, uiPal.goldMid);
  s.hline(cx - 80, cx + 80, cy + 16, uiPal.goldBright);
  s.hline(cx - 78, cx + 78, cy + 17, uiPal.goldDark);

  applyOutline(s, PALETTES.VOID_BLACK, false);
  return wrapLayer('title_crest', s);
}

/**
 * Renders the 16-bit Gothic Title Screen Logo Crest ("CASTLE MORVATH").
 *
 * Positioned at `crestY = 26` (directly below the `y = 0..24` Top HUD bar) so it
 * NEVER overlaps the Top HUD, and delegates the Controls Legend panel to `HudAndMenus`
 * so the controls are never drawn twice.
 */
export function renderTitleLogo(ctx, width, height, time = 0, sprites = null) {
  if (!ctx) return;

  const cx = Math.round(width * 0.5);
  const crestY = 26;

  ctx.save();

  // 1. Draw the Winged Gothic Escutcheon Crest
  let crestCanvas = null;
  if (sprites) {
    if (sprites.titleCrest && sprites.titleCrest.canvas) {
      crestCanvas = sprites.titleCrest.canvas;
    } else if (
      sprites.parallax &&
      sprites.parallax.titleCrest &&
      sprites.parallax.titleCrest.canvas
    ) {
      crestCanvas = sprites.parallax.titleCrest.canvas;
    }
  }

  if (crestCanvas) {
    ctx.drawImage(crestCanvas, Math.round(cx - crestCanvas.width * 0.5), crestY);
  }

  // 2. Chiseled 16-Bit Gothic Metallic Title ("CASTLE MORVATH")
  const shimmer = Math.sin(time * 4.5) * 0.5 + 0.5;
  const topGold = shimmer > 0.75 ? '#ffffff' : PALETTES.UI.goldShine;

  drawText(ctx, 'CASTLE MORVATH', cx, crestY + 14, {
    font: 'GOTHIC',
    align: 'center',
    spacing: 1,
    topColor: topGold,
    bottomColor: PALETTES.UI.goldMid,
    outlineColor: PALETTES.VOID_BLACK
  });

  // 3. Subtitle ("VESPER OF THE BLOOD ECLIPSE")
  drawText(ctx, 'VESPER OF THE BLOOD ECLIPSE', cx, crestY + 30, {
    font: 'TINY',
    align: 'center',
    spacing: 1,
    topColor: '#ff7088',
    bottomColor: PALETTES.UI.textSilver,
    shadowColor: PALETTES.VOID_BLACK
  });

  ctx.restore();
}

// ============================================================================
// 6. MULTI-LAYER PARALLAX COMPOSITOR
// ============================================================================

function drawTiledHorizontalLayer(ctx, layer, scrollX, y, viewWidth) {
  if (!layer || !layer.canvas) return;
  const lw = layer.width;
  const offset = ((Math.floor(scrollX) % lw) + lw) % lw;
  let drawX = -offset;
  const iy = Math.round(y);

  while (drawX < viewWidth) {
    ctx.drawImage(layer.canvas, drawX, iy);
    drawX += lw;
  }
}

function renderParallaxScene(
  ctx,
  layers,
  zoneId,
  cameraX,
  cameraY,
  viewWidth,
  viewHeight,
  time,
  lightningFlash
) {
  let theme = zoneId || 'VILLAGE_OUTSKIRTS';
  if (!zoneId) {
    if (cameraX >= 3200) theme = 'SERAPH_SANCTUM';
    else if (cameraX >= 2176) theme = 'ROTATING_CHAMBER_CRYPT';
    else if (cameraX >= 1088) theme = 'CASTLE_NAVE';
    else theme = 'VILLAGE_OUTSKIRTS';
  }

  if (theme === 'VILLAGE_OUTSKIRTS') {
    ctx.drawImage(
      layers.skies.STORM_NIGHT.canvas,
      0,
      0,
      layers.skies.STORM_NIGHT.width,
      layers.skies.STORM_NIGHT.height,
      0,
      0,
      viewWidth,
      viewHeight
    );

    const moonX = Math.round(viewWidth * 0.72 - cameraX * 0.03);
    const moonY = 18;
    ctx.drawImage(layers.silverMoon.canvas, moonX, moonY);

    drawTiledHorizontalLayer(
      ctx,
      layers.stormCloudsFar,
      cameraX * 0.06 + time * 4,
      14,
      viewWidth
    );
    drawTiledHorizontalLayer(
      ctx,
      layers.stormCloudsNear,
      cameraX * 0.12 + time * 9,
      26,
      viewWidth
    );

    drawTiledHorizontalLayer(ctx, layers.mountainsFar, cameraX * 0.14, 72, viewWidth);

    const castleX = Math.round(viewWidth * 0.56 - cameraX * 0.18 + 24);
    const castleY = 26;
    ctx.drawImage(layers.castleMorvathSilhouette.canvas, castleX, castleY);

    drawTiledHorizontalLayer(ctx, layers.mountainsNear, cameraX * 0.26, 94, viewWidth);
    drawTiledHorizontalLayer(ctx, layers.forestFar, cameraX * 0.38, 104, viewWidth);
    drawTiledHorizontalLayer(ctx, layers.forestNear, cameraX * 0.52, 114, viewWidth);
  } else if (theme === 'CASTLE_NAVE') {
    ctx.drawImage(
      layers.skies.CATHEDRAL_DARK.canvas,
      0,
      0,
      layers.skies.CATHEDRAL_DARK.width,
      layers.skies.CATHEDRAL_DARK.height,
      0,
      0,
      viewWidth,
      viewHeight
    );

    drawTiledHorizontalLayer(
      ctx,
      layers.stormCloudsNear,
      cameraX * 0.08 + time * 6,
      20,
      viewWidth
    );

    drawTiledHorizontalLayer(ctx, layers.cathedralFarVaults, cameraX * 0.28, 0, viewWidth);
    drawTiledHorizontalLayer(ctx, layers.cathedralNearButtresses, cameraX * 0.5, 0, viewWidth);
  } else if (theme === 'ROTATING_CHAMBER_CRYPT') {
    const isCryptSubzone = cameraX > 2640 || cameraY > 24;

    if (!isCryptSubzone) {
      ctx.drawImage(
        layers.skies.CATHEDRAL_DARK.canvas,
        0,
        0,
        layers.skies.CATHEDRAL_DARK.width,
        layers.skies.CATHEDRAL_DARK.height,
        0,
        0,
        viewWidth,
        viewHeight
      );
      drawTiledHorizontalLayer(ctx, layers.clockworkFarGears, cameraX * 0.22, 0, viewWidth);
      drawTiledHorizontalLayer(ctx, layers.clockworkNearGears, cameraX * 0.42, 0, viewWidth);
    } else {
      ctx.drawImage(
        layers.skies.CRYPT_ABYSS.canvas,
        0,
        0,
        layers.skies.CRYPT_ABYSS.width,
        layers.skies.CRYPT_ABYSS.height,
        0,
        0,
        viewWidth,
        viewHeight
      );
      drawTiledHorizontalLayer(ctx, layers.cryptFarAqueduct, cameraX * 0.24, 0, viewWidth);
      drawTiledHorizontalLayer(ctx, layers.cryptNearArches, cameraX * 0.46, 0, viewWidth);
    }
  } else {
    ctx.drawImage(
      layers.skies.BLOOD_ECLIPSE.canvas,
      0,
      0,
      layers.skies.BLOOD_ECLIPSE.width,
      layers.skies.BLOOD_ECLIPSE.height,
      0,
      0,
      viewWidth,
      viewHeight
    );

    const bMoonX = Math.round(viewWidth * 0.5 - 42 - (cameraX - 3320) * 0.05);
    ctx.drawImage(layers.bloodMoon.canvas, bMoonX, 12);

    drawTiledHorizontalLayer(
      ctx,
      layers.eclipseClouds,
      cameraX * 0.1 + time * 12,
      18,
      viewWidth
    );

    drawTiledHorizontalLayer(ctx, layers.sanctumColonnade, cameraX * 0.32, 0, viewWidth);
  }

  if (lightningFlash > 0.01) {
    ctx.fillStyle = hexToRgba('#e8f4ff', clamp(lightningFlash * 0.55, 0, 0.7));
    ctx.fillRect(0, 0, viewWidth, viewHeight);
  }
}