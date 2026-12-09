/**
 * Retro 16-bit Mode-7 / Affine Transformation Renderer for the Clockwork Rotating Chamber.
 *
 * Recreates the iconic 1991 16-bit console rotating-room set-piece (inspired by
 * Super Castlevania IV's rotating rooms & Mode-7 mechanical towers):
 *   - Procedural 16-bit Pixel-Art Clockwork Orrery Surfaces:
 *       Generates offscreen pixel-art surfaces for the outer riveted stone drum,
 *       graduated bronze astrolabe degree ring, giant interlocking iron/brass
 *       planetary cogwheels, counterweight chains, and gothic Roman numerals.
 *   - Quantized 16-bit Rotational & Scaling Matrix Transform:
 *       Rotates and scales the entire Clockwork Chamber (tiles, platforms, false walls,
 *       candles, enemies, and projectiles) around the central astrolabe pivot while
 *       snapping angles and scale factors to authentic 16-bit fixed-point steps.
 *   - Upright Hunter Footing Stabilization:
 *       Applies a local counter-rotation around the Hunter's boots so Valerius keeps
 *       his upright footing on the tilting stonework while whirling the chain freely
 *       against Spectral Knights and breaking the false wall into the Secret Sanctuary.
 */

import { TILE_SIZE, SCREEN_HEIGHT } from '../data/constants.js';
import { PALETTES, hexToRgba, lerpColor } from '../data/palettes.js';
import { PixelSurface, applyOutline, ditherRect } from './pixel_surface.js';
import { PI, TWO_PI, clamp, lerp, Mat2D } from '../utils/math.js';

export class AffineChamberRenderer {
  constructor(palettes = PALETTES) {
    this.palettes = palettes;

    // 16-bit fixed-point angle quantization step (~512 steps per full circle)
    this.angleQuantStep = TWO_PI / 512;
    this.scaleQuantStep = 1 / 256;

    // Current frame affine transformation state
    this.transformActive = false;
    this.currentAngle = 0;
    this.currentScale = 1.0;
    this.currentBlend = 0;
    this.pivotWorldX = 2392;
    this.pivotWorldY = 112;
    this.pivotScreenX = 0;
    this.pivotScreenY = 0;

    // Reusable 2D affine matrices for forward & inverse world<->chamber mapping
    this.forwardMatrix = new Mat2D();
    this.inverseMatrix = new Mat2D();

    // Pre-built offscreen 16-bit pixel-art surfaces for the Clockwork Orrery
    this.surfaces = this._buildChamberSurfaces(palettes);

    // Planetary gear layout relative to the chamber pivot `(pivotX, pivotY)`
    this.planetaryGears = [
      { xOff: 0, yOff: 0, surfaceKey: 'astrolabeRing', speedMult: -1.0, alpha: 1.0 },
      { xOff: -86, yOff: -42, surfaceKey: 'gearLargeBronze', speedMult: 1.45, alpha: 0.95 },
      { xOff: 88, yOff: -38, surfaceKey: 'gearLargeIron', speedMult: -1.35, alpha: 0.95 },
      { xOff: -92, yOff: 46, surfaceKey: 'gearMedIron', speedMult: -2.1, alpha: 0.9 },
      { xOff: 94, yOff: 44, surfaceKey: 'gearMedBronze', speedMult: 2.1, alpha: 0.9 },
      { xOff: -44, yOff: -64, surfaceKey: 'gearSmallGold', speedMult: -3.2, alpha: 0.9 },
      { xOff: 46, yOff: -62, surfaceKey: 'gearSmallGold', speedMult: 3.2, alpha: 0.9 },
      { xOff: 0, yOff: 68, surfaceKey: 'gearMedBronze', speedMult: 1.8, alpha: 0.85 },
      { xOff: -144, yOff: 4, surfaceKey: 'gearLargeIron', speedMult: 1.15, alpha: 0.85 },
      { xOff: 146, yOff: 6, surfaceKey: 'gearLargeBronze', speedMult: -1.15, alpha: 0.85 }
    ];
  }

  /**
   * Quantizes an angle in radians to 16-bit fixed-point steps for authentic retro rotation.
   */
  _quantizeAngle(radians) {
    return Math.round(radians / this.angleQuantStep) * this.angleQuantStep;
  }

  /**
   * Quantizes a scale factor to 16-bit fixed-point increments.
   */
  _quantizeScale(scale) {
    return Math.round(scale / this.scaleQuantStep) * this.scaleQuantStep;
  }

  // ==========================================================================
  // 1. PROCEDURAL 16-BIT PIXEL-ART CLOCKWORK ORRERY SURFACES
  // ==========================================================================

  _buildChamberSurfaces(palettes) {
    const tilePal = palettes.TILES || PALETTES.TILES;
    const uiPal = palettes.UI || PALETTES.UI;
    const weapPal = palettes.WEAPONS || PALETTES.WEAPONS;

    const astrolabeRing = this._buildAstrolabeRingSurface(tilePal, uiPal, weapPal);
    const gearLargeBronze = this._buildGearSurface(92, 16, {
      dark: tilePal.goldTrimDark,
      mid: tilePal.goldTrimMid,
      light: tilePal.goldTrimLight,
      spec: uiPal.goldShine,
      hub: tilePal.ironGrateDark
    });
    const gearLargeIron = this._buildGearSurface(88, 14, {
      dark: tilePal.ironGrateDark,
      mid: tilePal.ironGrateMid,
      light: tilePal.ironGrateLight,
      spec: '#d0e4ff',
      hub: tilePal.goldTrimMid
    });
    const gearMedBronze = this._buildGearSurface(60, 12, {
      dark: tilePal.goldTrimDark,
      mid: tilePal.goldTrimMid,
      light: tilePal.goldTrimLight,
      spec: uiPal.goldShine,
      hub: tilePal.ironGrateMid
    });
    const gearMedIron = this._buildGearSurface(56, 10, {
      dark: tilePal.ironGrateDark,
      mid: tilePal.ironGrateMid,
      light: tilePal.ironGrateLight,
      spec: '#d0e4ff',
      hub: tilePal.goldTrimDark
    });
    const gearSmallGold = this._buildGearSurface(36, 8, {
      dark: tilePal.goldTrimDark,
      mid: uiPal.goldMid,
      light: uiPal.goldBright,
      spec: '#ffffff',
      hub: tilePal.stoneAbyss
    });
    const centerAxleMedallion = this._buildCenterAxleMedallion(tilePal, uiPal, weapPal);

    return {
      astrolabeRing,
      gearLargeBronze,
      gearLargeIron,
      gearMedBronze,
      gearMedIron,
      gearSmallGold,
      centerAxleMedallion
    };
  }

  /**
   * Builds the 184x184 Graduated Astrolabe Ring & Stone Drum for the Chamber center.
   */
  _buildAstrolabeRingSurface(tilePal, uiPal, weapPal) {
    const size = 184;
    const s = new PixelSurface(size, size);
    const cx = size >> 1;
    const cy = size >> 1;
    const outerR = 88;
    const innerR = 68;

    // 24 outer stone/bronze rack teeth
    for (let i = 0; i < 24; i++) {
      const a = (i * TWO_PI) / 24;
      const tx = Math.round(cx + Math.cos(a) * (outerR + 2));
      const ty = Math.round(cy + Math.sin(a) * (outerR + 2));
      s.fillCircle(tx, ty, 3, tilePal.goldTrimDark);
      s.setPixel(tx - 1, ty - 1, tilePal.goldTrimLight);
    }

    // Concentric riveted stone & bronze drum rings
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const dist = Math.hypot(px - cx, py - cy);
        if (dist <= outerR && dist >= innerR) {
          if (dist > outerR - 3 || dist < innerR + 3) {
            s.setPixel(px, py, tilePal.goldTrimMid);
          } else if (dist > outerR - 5) {
            s.setPixel(px, py, tilePal.goldTrimLight);
          } else {
            const checker = ((px + py) & 1) === 0;
            s.setPixel(px, py, checker ? tilePal.slateDark : tilePal.stoneDeep);
          }
        }
      }
    }

    // 12 Astrolabe Zodiac / Clockwork Division Spokes & Rivets
    for (let i = 0; i < 12; i++) {
      const a = (i * TWO_PI) / 12;
      const cos = Math.cos(a);
      const sin = Math.sin(a);

      // Spoke from hub to inner ring
      s.line(
        cx + cos * 16,
        cy + sin * 16,
        cx + cos * innerR,
        cy + sin * innerR,
        i % 3 === 0 ? tilePal.goldTrimLight : tilePal.ironGrateMid,
        i % 3 === 0 ? 3 : 2
      );

      // Cardinal astrolabe jewel rivets on the ring
      const rx = Math.round(cx + cos * ((outerR + innerR) * 0.5));
      const ry = Math.round(cy + sin * ((outerR + innerR) * 0.5));
      s.fillCircle(rx, ry, 2, i % 3 === 0 ? weapPal.enchantBright : uiPal.goldShine);
      s.setPixel(rx, ry, '#ffffff');
    }

    // Inner concentric filigree ring
    s.strokeCircle(cx, cy, 42, tilePal.goldTrimMid);
    s.strokeCircle(cx, cy, 41, tilePal.goldTrimLight);

    applyOutline(s, PALETTES.VOID_BLACK, false);
    s.flush();
    return { canvas: s.canvas, surface: s, width: size, height: size };
  }

  /**
   * Builds a procedural 16-bit pixel-art cogwheel surface of diameter `size` with `teeth` cogs.
   */
  _buildGearSurface(size, teeth, colors) {
    const s = new PixelSurface(size, size);
    const cx = size >> 1;
    const cy = size >> 1;
    const rOuter = (size >> 1) - 5;
    const rInner = Math.max(8, Math.round(rOuter * 0.62));

    // 1. Cog teeth around perimeter
    for (let i = 0; i < teeth; i++) {
      const a = (i * TWO_PI) / teeth;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const tx = Math.round(cx + cos * (rOuter + 2));
      const ty = Math.round(cy + sin * (rOuter + 2));
      s.fillCircle(tx, ty, 3, colors.mid);
      s.setPixel(tx - 1, ty - 1, colors.light);
    }

    // 2. Annular gear wheel body
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const d = Math.hypot(px - cx, py - cy);
        if (d <= rOuter && d >= rInner) {
          if (d > rOuter - 2) {
            s.setPixel(px, py, colors.light);
          } else if (d < rInner + 2) {
            s.setPixel(px, py, colors.dark);
          } else {
            s.setPixel(px, py, ((px + py) & 1) === 0 ? colors.mid : colors.dark);
          }
        }
      }
    }

    // 3. Six structural spokes & central axle hub
    const spokeCount = teeth >= 12 ? 6 : 4;
    for (let i = 0; i < spokeCount; i++) {
      const a = (i * TWO_PI) / spokeCount;
      s.line(
        cx,
        cy,
        cx + Math.cos(a) * rInner,
        cy + Math.sin(a) * rInner,
        colors.mid,
        3
      );
      s.line(
        cx,
        cy,
        cx + Math.cos(a) * rInner,
        cy + Math.sin(a) * rInner,
        colors.light,
        1
      );
    }

    s.fillCircle(cx, cy, 7, colors.dark);
    s.fillCircle(cx, cy, 5, colors.hub);
    s.strokeCircle(cx, cy, 6, colors.light);
    s.setPixel(cx - 2, cy - 2, colors.spec);

    applyOutline(s, PALETTES.VOID_BLACK, false);
    s.flush();
    return { canvas: s.canvas, surface: s, width: size, height: size };
  }

  _buildCenterAxleMedallion(tilePal, uiPal, weapPal) {
    const size = 28;
    const s = new PixelSurface(size, size);
    const cx = 14;
    const cy = 14;

    s.fillCircle(cx, cy, 11, tilePal.goldTrimDark);
    s.fillCircle(cx, cy, 9, tilePal.goldTrimMid);
    s.strokeCircle(cx, cy, 10, uiPal.goldShine);

    // 4 cardinal compass spikes
    s.hline(cx - 12, cx + 12, cy, uiPal.goldShine);
    s.vline(cx, cy - 12, cy + 12, uiPal.goldShine);

    // Glowing enchanted sapphire core
    s.fillCircle(cx, cy, 5, weapPal.enchantDark);
    s.fillCircle(cx, cy, 3, weapPal.enchantBright);
    s.setPixel(cx - 1, cy - 1, '#ffffff');

    applyOutline(s, PALETTES.VOID_BLACK, false);
    s.flush();
    return { canvas: s.canvas, surface: s, width: size, height: size };
  }

  // ==========================================================================
  // 2. CLOCKWORK ORRERY BACKDROP PASS (Pass 3A)
  // ==========================================================================

  /**
   * Renders the interlocking planetary cogwheels, counterweight chains, and
   * astrolabe degree ring behind the Rotating Chamber tiles.
   */
  renderBackdrop(ctx, camera, level, atlas, time = 0) {
    if (!ctx || !camera || !level) return;

    const cfg = level.affineConfig || {
      activeMinX: 2192,
      activeMaxX: 2592,
      pivotX: 2392,
      pivotY: 112
    };

    // Cull if the Clockwork Chamber (x: 2176..2640) is completely off-screen
    if (!camera.isVisible(cfg.activeMinX - 64, 0, cfg.activeMaxX - cfg.activeMinX + 128, SCREEN_HEIGHT, 64)) {
      return;
    }

    const affine = level.affineState || { angle: 0, scale: 1.0, time: time };
    const pivotSx = Math.round((cfg.pivotX || 2392) - camera.x);
    const pivotSy = Math.round((cfg.pivotY || 112) - camera.y);
    const baseGearAngle = affine.angle * 2.4 + time * 0.45;

    ctx.save();

    // 1. Vertical Counterweight Drive Chains on Left & Right Flanks of the Orrery
    const chainOffsets = [-156, -112, 112, 156];
    const chainPal = PALETTES.TILES;
    for (let i = 0; i < chainOffsets.length; i++) {
      const cx = pivotSx + chainOffsets[i];
      if (cx < -16 || cx > camera.viewWidth + 16) continue;

      const dir = i % 2 === 0 ? 1 : -1;
      const scrollY = ((Math.floor(time * 28 * dir) % 8) + 8) % 8;
      for (let py = -8 + scrollY; py < SCREEN_HEIGHT + 8; py += 8) {
        ctx.fillStyle = PALETTES.VOID_BLACK;
        ctx.fillRect(cx - 3, py, 6, 7);
        ctx.fillStyle = chainPal.ironGrateMid;
        ctx.fillRect(cx - 2, py + 1, 4, 5);
        ctx.fillStyle = chainPal.ironGrateLight;
        ctx.fillRect(cx - 2, py + 1, 1, 4);
      }
    }

    // 2. Interlocking Planetary Cogwheels & Astrolabe Ring
    for (let i = this.planetaryGears.length - 1; i >= 0; i--) {
      const g = this.planetaryGears[i];
      const surf = this.surfaces[g.surfaceKey];
      if (!surf || !surf.canvas) continue;

      const gx = Math.round(pivotSx + g.xOff);
      const gy = Math.round(pivotSy + g.yOff);
      const halfW = surf.width >> 1;
      const halfH = surf.height >> 1;

      if (gx + halfW < -32 || gx - halfW > camera.viewWidth + 32) continue;

      const quantRot = this._quantizeAngle(baseGearAngle * g.speedMult);

      ctx.save();
      ctx.globalAlpha = g.alpha;
      ctx.translate(gx, gy);
      ctx.rotate(quantRot);
      ctx.drawImage(surf.canvas, -halfW, -halfH);
      ctx.restore();
    }

    ctx.restore();
  }

  // ==========================================================================
  // 3. AFFINE ROOM MATRIX TRANSFORM ENTRY & EXIT (Pass 3B -> Pass 8)
  // ==========================================================================

  /**
   * Begins the 2D Canvas affine transformation (rotation + scaling around the
   * Clockwork Chamber pivot) when the Hunter is inside the Rotating Chamber.
   * Returns `true` if a transform was pushed onto `ctx`, or `false` otherwise.
   */
  beginChamberTransform(ctx, camera, level) {
    this.transformActive = false;
    if (!ctx || !camera || !level || !level.affineState) return false;

    const affine = level.affineState;
    if (!affine.active || affine.blend <= 0.005) {
      return false;
    }

    const quantAngle = this._quantizeAngle(affine.angle);
    const quantScale = this._quantizeScale(affine.scale || 1.0);

    if (Math.abs(quantAngle) < 0.001 && Math.abs(quantScale - 1.0) < 0.001) {
      return false;
    }

    this.transformActive = true;
    this.currentAngle = quantAngle;
    this.currentScale = quantScale;
    this.currentBlend = affine.blend;
    this.pivotWorldX = affine.pivotX || 2392;
    this.pivotWorldY = affine.pivotY || 112;
    this.pivotScreenX = Math.round(this.pivotWorldX - camera.x);
    this.pivotScreenY = Math.round(this.pivotWorldY - camera.y);

    // Update forward & inverse 2D affine matrices
    this.forwardMatrix
      .identity()
      .translate(this.pivotScreenX, this.pivotScreenY)
      .rotate(this.currentAngle)
      .scale(this.currentScale, this.currentScale)
      .translate(-this.pivotScreenX, -this.pivotScreenY);

    this.inverseMatrix.copy(this.forwardMatrix).invert();

    // Apply affine matrix to the 224p framebuffer context
    ctx.save();
    ctx.translate(this.pivotScreenX, this.pivotScreenY);
    ctx.rotate(this.currentAngle);
    ctx.scale(this.currentScale, this.currentScale);
    ctx.translate(-this.pivotScreenX, -this.pivotScreenY);

    return true;
  }

  /**
   * Renders the Hunter inside the affine-transformed chamber while applying a
   * local counter-rotation around Valerius's boots so he maintains upright footing
   * as the room tilts and scales beneath him.
   */
  renderHunterWithFooting(ctx, hunter, camera, atlas) {
    if (!ctx || !hunter) return;

    if (!this.transformActive || Math.abs(this.currentAngle) < 0.002) {
      hunter.render(ctx, camera, atlas);
      return;
    }

    const footScreenX = Math.round(hunter.centerX - camera.x);
    const footScreenY = Math.round(hunter.y + hunter.height - camera.y);

    ctx.save();
    // Counter-rotate around the Hunter's boots so Valerius stands upright against gravity
    ctx.translate(footScreenX, footScreenY);
    ctx.rotate(-this.currentAngle * 0.88);
    ctx.translate(-footScreenX, -footScreenY);

    hunter.render(ctx, camera, atlas);
    ctx.restore();
  }

  /**
   * Restores the 2D canvas context after all chamber tiles, props, and entities
   * have been rendered through the affine matrix.
   */
  endChamberTransform(ctx) {
    if (!this.transformActive || !ctx) return;
    ctx.restore();
    this.transformActive = false;
  }

  // ==========================================================================
  // 4. FOREGROUND ASTROLABE AXLE & DEGREE BEZEL OVERLAY (Pass 8B)
  // ==========================================================================

  /**
   * Renders the central sapphire-and-gold astrolabe hub and subtle vignette bezel
   * over the Clockwork Rotating Chamber.
   */
  renderForegroundOverlay(ctx, camera, level, atlas, time = 0) {
    if (!ctx || !camera || !level) return;

    const cfg = level.affineConfig || {
      activeMinX: 2192,
      activeMaxX: 2592,
      pivotX: 2392,
      pivotY: 112
    };

    if (!camera.isVisible(cfg.activeMinX - 32, 0, cfg.activeMaxX - cfg.activeMinX + 64, SCREEN_HEIGHT, 32)) {
      return;
    }

    const pivotSx = Math.round((cfg.pivotX || 2392) - camera.x);
    const pivotSy = Math.round((cfg.pivotY || 112) - camera.y);
    const medallion = this.surfaces.centerAxleMedallion;

    ctx.save();

    // 1. Central Enchanted Sapphire & Gold Axle Medallion at the Chamber Pivot
    if (medallion && medallion.canvas && pivotSx >= -32 && pivotSx <= camera.viewWidth + 32) {
      const rot = this._quantizeAngle(-(level.affineState ? level.affineState.angle * 3.0 : 0) + time * 1.2);
      ctx.save();
      ctx.translate(pivotSx, pivotSy);
      ctx.rotate(rot);
      ctx.drawImage(
        medallion.canvas,
        -(medallion.width >> 1),
        -(medallion.height >> 1)
      );
      ctx.restore();
    }

    // 2. Subtle Bronze Compass Degree Ticks along Top & Bottom Bezel when Affine Mode is Active
    if (level.affineState && level.affineState.active && level.affineState.blend > 0.05) {
      const blend = clamp(level.affineState.blend, 0, 1);
      const degShift = Math.round((level.affineState.angle / PI) * 180 * 2);
      const uiPal = PALETTES.UI;

      ctx.globalAlpha = blend * 0.55;
      for (let sx = 16; sx < camera.viewWidth - 16; sx += 16) {
        const tickIdx = Math.floor((sx + degShift) / 16);
        const isMajor = tickIdx % 4 === 0;
        const tickH = isMajor ? 4 : 2;
        ctx.fillStyle = isMajor ? uiPal.goldShine : uiPal.goldDark;
        ctx.fillRect(sx, 26, 1, tickH);
      }
    }

    ctx.restore();
  }
}