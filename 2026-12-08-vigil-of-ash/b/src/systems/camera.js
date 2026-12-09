/**
 * 2D Cinematic Gothic Platformer Camera System.
 *
 * Features:
 *   - Dynamic Aspect-Ratio Viewport (fixed 224px vertical resolution, adaptive width
 *     matching any browser window shape edge-to-edge without black bars or stretching).
 *   - Smooth Look-Ahead Framing with directional lead, stair/platform vertical smoothing,
 *     and instant action framing so the Hunter and combat are always clearly in view.
 *   - Seamless Zone Boundary Clamping with smooth interpolation when crossing between
 *     interconnected level zones (Village -> Forest -> Nave -> Rotating Chamber -> Crypt -> Sanctum).
 *   - Multi-Frequency Trauma Screen Shake (for lightning thunderclaps, crumbling bridges,
 *     Possessed Armour halberd slams, and the Stained-Glass Boss Intro shatter).
 *   - Dramatic Cinematic Focus & Zoom (for Boss entrances, Holy Relic bursts, and the
 *     slow-motion final blow on Arch-Prelate Malakor).
 *   - Retro 16-bit Affine Room Rotation Locking (locks onto the Clockwork Chamber pivot
 *     while the room rotates and scales around the Hunter).
 */

import {
  SCREEN_HEIGHT,
  DEFAULT_ASPECT_WIDTH,
  MIN_SCREEN_WIDTH,
  MAX_SCREEN_WIDTH
} from '../data/constants.js';
import { clamp, lerp, smoothstep, Mat2D } from '../utils/math.js';

export class Camera {
  constructor(viewWidth = DEFAULT_ASPECT_WIDTH, viewHeight = SCREEN_HEIGHT) {
    this.viewHeight = viewHeight || SCREEN_HEIGHT;
    this.viewWidth = clamp(
      Math.round(viewWidth || DEFAULT_ASPECT_WIDTH),
      MIN_SCREEN_WIDTH,
      MAX_SCREEN_WIDTH
    );
    // Aliases for convenience across renderers
    this.width = this.viewWidth;
    this.height = this.viewHeight;
    this.aspect = this.viewWidth / this.viewHeight;

    // Top-left camera coordinates in world space (pixel-snapped & subpixel raw)
    this.x = 0;
    this.y = 0;
    this.rawX = 0;
    this.rawY = 0;

    // Center of the viewport in world space
    this.centerX = this.viewWidth * 0.5;
    this.centerY = this.viewHeight * 0.5;

    // Look-ahead tracking state
    this.lookAheadX = 0;
    this.lookAheadY = 0;
    this.targetLookAheadX = 22;
    this.lookAheadDistanceX = 24;
    this.verticalOffset = -14; // Keeps the Hunter slightly below screen center to showcase gothic vaults
    this.followLerpX = 8.5;
    this.followLerpY = 6.5;

    // Active Zone World Bounds
    this.bounds = {
      minX: 0,
      minY: 0,
      maxX: 4096,
      maxY: SCREEN_HEIGHT
    };
    // Interpolated bounds for seamless zone-to-zone transitions without camera snaps
    this._smoothBounds = {
      minX: 0,
      minY: 0,
      maxX: 4096,
      maxY: SCREEN_HEIGHT
    };
    this.activeZoneId = 'VILLAGE_OUTSKIRTS';

    // Screen Shake state
    this.shakeIntensity = 0;
    this.shakeDuration = 0;
    this.shakeTimer = 0;
    this.shakeFrequency = 38;
    this.shakeOffsetX = 0;
    this.shakeOffsetY = 0;
    this._shakePhase = 0;

    // Dramatic Zoom & Cinematic Override Focus
    this.zoom = 1.0;
    this.targetZoom = 1.0;
    this.zoomSpeed = 5.0;
    this.cinematicActive = false;
    this.cinematicX = 0;
    this.cinematicY = 0;
    this.cinematicTimer = 0;
    this.cinematicBlend = 0;

    // Impact Zoom pulse (e.g. final boss blow or Holy Relic flash)
    this._impactZoomBonus = 0;
    this._impactZoomTimer = 0;

    // Retro 16-bit Affine Room Rotation state (Zone 3 Clockwork Chamber)
    this.affineActive = false;
    this.rotation = 0; // Radians
    this.targetRotation = 0;
    this.rotationScale = 1.0;
    this.pivotX = 0;
    this.pivotY = 0;
    this.affineMatrix = new Mat2D();
    this.inverseAffineMatrix = new Mat2D();
  }

  /**
   * Adapts the camera's internal viewport width to match any window aspect ratio
   * while maintaining a crisp 224p vertical pixel resolution.
   */
  resize(viewWidth, viewHeight = SCREEN_HEIGHT) {
    this.viewHeight = viewHeight || SCREEN_HEIGHT;
    this.viewWidth = Math.max(160, Math.round(viewWidth));
    this.width = this.viewWidth;
    this.height = this.viewHeight;
    this.aspect = this.viewWidth / this.viewHeight;

    this._clampToBounds(true);
    this._updateCenters();
  }

  /**
   * Sets the world-space clamping boundaries for the current zone.
   * Supports either `(zoneObject, smoothOrInstant)` OR `(minX, minY, maxX, maxY, smoothOrInstant)`.
   */
  setBounds(minXOrZone, minY = 0, maxX = 4096, maxY = SCREEN_HEIGHT, smoothOrInstant = false) {
    let instant = false;

    if (minXOrZone && typeof minXOrZone === 'object') {
      const z = minXOrZone.bounds ? minXOrZone.bounds : minXOrZone;
      const zx0 = z.minX !== undefined ? z.minX : z.x || 0;
      const zy0 = z.minY !== undefined ? z.minY : z.y || 0;
      const zx1 = z.maxX !== undefined ? z.maxX : zx0 + (z.width || 1024);
      const zy1 = z.maxY !== undefined ? z.maxY : zy0 + (z.height || SCREEN_HEIGHT);
      if (minXOrZone.id) this.activeZoneId = minXOrZone.id;
      this.bounds.minX = zx0;
      this.bounds.minY = zy0;
      this.bounds.maxX = Math.max(zx0 + this.viewWidth, zx1);
      this.bounds.maxY = Math.max(zy0 + this.viewHeight, zy1);
      instant = !Boolean(minY);
    } else {
      this.bounds.minX = minXOrZone;
      this.bounds.minY = minY;
      this.bounds.maxX = Math.max(minXOrZone + this.viewWidth, maxX);
      this.bounds.maxY = Math.max(minY + this.viewHeight, maxY);
      // Note: callers pass `smooth = false` when they want an instant snap, or `smooth = true` for smooth interpolation
      instant = !Boolean(smoothOrInstant);
    }

    if (instant) {
      this._smoothBounds.minX = this.bounds.minX;
      this._smoothBounds.minY = this.bounds.minY;
      this._smoothBounds.maxX = this.bounds.maxX;
      this._smoothBounds.maxY = this.bounds.maxY;
      this._clampToBounds(true);
      this._updateCenters();
    }
  }

  /**
   * Alias for `setBounds(...)` supporting both `(zone, smooth)` and `(minX, minY, maxX, maxY, smooth)`.
   */
  setZoneBounds(minXOrZone, minY = 0, maxX = 4096, maxY = SCREEN_HEIGHT, smoothOrInstant = false) {
    this.setBounds(minXOrZone, minY, maxX, maxY, smoothOrInstant);
  }

  /**
   * Immediately snaps the camera so that `(worldX, worldY)` is centered in the viewport
   * (clamped to current zone boundaries).
   */
  snapTo(worldX, worldY, facing = 1) {
    this.lookAheadX = (facing >= 0 ? 1 : -1) * this.lookAheadDistanceX;
    this.lookAheadY = 0;

    this._smoothBounds.minX = this.bounds.minX;
    this._smoothBounds.minY = this.bounds.minY;
    this._smoothBounds.maxX = this.bounds.maxX;
    this._smoothBounds.maxY = this.bounds.maxY;

    const desiredX = worldX + this.lookAheadX - this.viewWidth * 0.5;
    const desiredY = worldY + this.verticalOffset - this.viewHeight * 0.5;

    this.rawX = desiredX;
    this.rawY = desiredY;
    this._clampToBounds(true);
    this._updateCenters();
  }

  /**
   * Snaps the camera immediately onto a target entity (such as `hunter`) and optionally
   * updates zone boundaries from `level`.
   */
  snapToTarget(target, level = null) {
    if (!target) return;
    const tx =
      target.centerX !== undefined
        ? target.centerX
        : (target.x || 0) + (target.width ? target.width * 0.5 : 0);
    const ty =
      target.centerY !== undefined
        ? target.centerY
        : (target.y || 0) + (target.height ? target.height * 0.5 : 0);

    if (level && typeof level.getZoneAt === 'function') {
      const zone = level.getZoneAt(tx);
      if (zone) {
        this.activeZoneId = zone.id || this.activeZoneId;
        this.setBounds(zone.minX, zone.minY, zone.maxX, zone.maxY, false);
      }
    }

    this.snapTo(tx, ty, target.facing !== undefined ? target.facing : 1);
  }

  /**
   * Triggers a trauma-based screen shake effect.
   */
  addShake(intensity = 4, duration = 0.28, frequency = 40) {
    if (intensity >= this.shakeIntensity || this.shakeTimer <= 0) {
      this.shakeIntensity = clamp(intensity, 0.5, 14);
      this.shakeFrequency = frequency;
    } else {
      this.shakeIntensity = clamp(this.shakeIntensity + intensity * 0.4, 0.5, 14);
    }
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  shake(intensity = 4, duration = 0.28, frequency = 40) {
    this.addShake(intensity, duration, frequency);
  }

  /**
   * Focuses the camera on a specific world point with an optional dramatic zoom.
   */
  setCinematicFocus(worldX, worldY, zoom = 1.0, duration = 0) {
    this.cinematicActive = true;
    this.cinematicX = worldX;
    this.cinematicY = worldY;
    this.targetZoom = clamp(zoom, 0.75, 1.65);
    this.cinematicTimer = duration;
  }

  clearCinematicFocus() {
    this.cinematicActive = false;
    this.cinematicTimer = 0;
    this.targetZoom = 1.0;
  }

  /**
   * Triggers a brief dramatic zoom pulse (e.g. on the final boss strike or Holy Relic flash).
   */
  triggerImpactZoom(bonusZoom = 0.14, duration = 0.35) {
    this._impactZoomBonus = clamp(bonusZoom, -0.25, 0.45);
    this._impactZoomTimer = duration;
  }

  // ==========================================================================
  // AFFINE ROTATING CHAMBER CONTROLS (Zone 3 Clockwork Chamber)
  // ==========================================================================

  setAffineState(pivotX, pivotY, angle = 0, scale = 1.0) {
    this.affineActive = true;
    this.pivotX = pivotX;
    this.pivotY = pivotY;
    this.rotation = angle;
    this.targetRotation = angle;
    this.rotationScale = clamp(scale, 0.65, 1.45);
    this._rebuildAffineMatrices();
  }

  clearAffineState() {
    this.affineActive = false;
    this.rotation = 0;
    this.targetRotation = 0;
    this.rotationScale = 1.0;
    this.affineMatrix.identity();
    this.inverseAffineMatrix.identity();
  }

  _rebuildAffineMatrices() {
    const screenPivotX = this.pivotX - this.x;
    const screenPivotY = this.pivotY - this.y;

    this.affineMatrix
      .identity()
      .translate(screenPivotX, screenPivotY)
      .rotate(this.rotation)
      .scale(this.rotationScale, this.rotationScale)
      .translate(-screenPivotX, -screenPivotY);

    this.inverseAffineMatrix.copy(this.affineMatrix).invert();
  }

  // ==========================================================================
  // MAIN PER-FRAME CAMERA UPDATE
  // ==========================================================================

  /**
   * Updates camera tracking, look-ahead, zone boundary interpolation, screen shake,
   * zoom, and affine matrices.
   *
   * @param {number} dt - Frame delta time in seconds
   * @param {object} target - Primary follow target (`hunter`)
   * @param {object} levelOrSecondary - Either `WorldLevel` or a secondary target (`boss`)
   * @param {object} [optionalBoss] - Optional `BossMalakor` when `level` is passed as 3rd arg
   */
  update(dt = 1 / 60, target = null, levelOrSecondary = null, optionalBoss = null) {
    const clampedDt = clamp(dt, 0.001, 0.05);

    // Distinguish whether 3rd argument is WorldLevel or a secondary entity (Boss)
    let level = null;
    let secondaryTarget = optionalBoss;
    if (levelOrSecondary) {
      if (levelOrSecondary.fgGrid || levelOrSecondary.widthTiles) {
        level = levelOrSecondary;
      } else {
        secondaryTarget = levelOrSecondary;
      }
    }

    // SyncactiveZoneId from level if available
    if (level && level.currentZone && level.currentZone.id) {
      this.activeZoneId = level.currentZone.id;
    }

    // 1. Smoothly interpolate zone clamping bounds
    const boundStep = clamp(clampedDt * 9.0, 0, 1);
    this._smoothBounds.minX = lerp(this._smoothBounds.minX, this.bounds.minX, boundStep);
    this._smoothBounds.minY = lerp(this._smoothBounds.minY, this.bounds.minY, boundStep);
    this._smoothBounds.maxX = lerp(this._smoothBounds.maxX, this.bounds.maxX, boundStep);
    this._smoothBounds.maxY = lerp(this._smoothBounds.maxY, this.bounds.maxY, boundStep);

    // 2. Update Cinematic Focus blend
    if (this.cinematicActive) {
      if (this.cinematicTimer > 0) {
        this.cinematicTimer -= clampedDt;
        if (this.cinematicTimer <= 0) {
          this.clearCinematicFocus();
        }
      }
      this.cinematicBlend = clamp(this.cinematicBlend + clampedDt * 4.5, 0, 1);
    } else {
      this.cinematicBlend = clamp(this.cinematicBlend - clampedDt * 4.5, 0, 1);
    }

    // 3. Compute Target Tracking Coordinates
    let focusX = this.rawX + this.viewWidth * 0.5;
    let focusY = this.rawY + this.viewHeight * 0.5;

    if (target) {
      const tx =
        target.centerX !== undefined
          ? target.centerX
          : target.x + (target.width ? target.width * 0.5 : 0);
      const ty =
        target.centerY !== undefined
          ? target.centerY
          : target.y + (target.height ? target.height * 0.5 : 0);

      const facing = target.facing !== undefined ? (target.facing >= 0 ? 1 : -1) : 1;
      const movingHoriz = target.vx !== undefined && Math.abs(target.vx) > 8;
      const desiredLeadX =
        facing * (movingHoriz ? this.lookAheadDistanceX : this.lookAheadDistanceX * 0.65);
      this.lookAheadX = lerp(this.lookAheadX, desiredLeadX, clamp(clampedDt * 5.5, 0, 1));

      let desiredLeadY = this.verticalOffset;
      if (target.isGrappling) {
        desiredLeadY = -6;
      } else if (target.vy && target.vy > 140) {
        desiredLeadY = 12;
      }
      this.lookAheadY = lerp(this.lookAheadY, desiredLeadY, clamp(clampedDt * 5.0, 0, 1));

      focusX = tx + this.lookAheadX;
      focusY = ty + this.lookAheadY;

      // Frame both the Hunter and the Towering Boss together when in the Sanctum
      if (secondaryTarget && secondaryTarget.active && !secondaryTarget.dead) {
        const sx =
          secondaryTarget.centerX !== undefined
            ? secondaryTarget.centerX
            : secondaryTarget.x || focusX;
        const sy =
          secondaryTarget.centerY !== undefined
            ? secondaryTarget.centerY
            : secondaryTarget.y || focusY;

        const dist = Math.hypot(sx - tx, sy - ty);
        if (dist < this.viewWidth * 1.1) {
          focusX = lerp(focusX, (tx + sx) * 0.5, 0.38);
          focusY = lerp(focusY, (ty + sy) * 0.5 - 8, 0.35);
        }
      }
    }

    // Bias camera gently toward the Clockwork Rotating Chamber center when inside it
    if (level && level.affineState && level.affineState.active && level.affineState.blend > 0.05) {
      const b = level.affineState.blend * 0.32;
      focusX = lerp(focusX, level.affineState.pivotX, b);
      focusY = lerp(focusY, level.affineState.pivotY, b);
    } else if (this.affineActive) {
      focusX = lerp(focusX, this.pivotX, 0.45);
      focusY = lerp(focusY, this.pivotY, 0.55);
    }

    // Blend with Cinematic Override if active
    if (this.cinematicBlend > 0.001) {
      const s = smoothstep(0, 1, this.cinematicBlend);
      focusX = lerp(focusX, this.cinematicX, s);
      focusY = lerp(focusY, this.cinematicY, s);
    }

    // 4. Smoothly move camera top-left toward `(focusX - viewWidth/2, focusY - viewHeight/2)`
    const desiredLeft = focusX - this.viewWidth * 0.5;
    const desiredTop = focusY - this.viewHeight * 0.5;

    this.rawX = lerp(this.rawX, desiredLeft, clamp(clampedDt * this.followLerpX, 0, 1));
    this.rawY = lerp(this.rawY, desiredTop, clamp(clampedDt * this.followLerpY, 0, 1));

    this._clampToBounds(false);

    // 5. Update Zoom & Impact Zoom Pulse
    if (this._impactZoomTimer > 0) {
      this._impactZoomTimer = Math.max(0, this._impactZoomTimer - clampedDt);
      if (this._impactZoomTimer <= 0) {
        this._impactZoomBonus = 0;
      }
    }
    const effectiveTargetZoom = clamp(this.targetZoom + this._impactZoomBonus, 0.75, 1.75);
    this.zoom = lerp(this.zoom, effectiveTargetZoom, clamp(clampedDt * this.zoomSpeed, 0, 1));

    // 6. Update Screen Shake
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - clampedDt);
      this._shakePhase += clampedDt * this.shakeFrequency * Math.PI * 2;
      const decay =
        this.shakeDuration > 0 ? clamp(this.shakeTimer / this.shakeDuration, 0, 1) : 0;
      const amp = this.shakeIntensity * decay * decay;

      this.shakeOffsetX = Math.round(
        (Math.sin(this._shakePhase) * 0.7 + Math.cos(this._shakePhase * 2.3) * 0.3) * amp
      );
      this.shakeOffsetY = Math.round(
        (Math.cos(this._shakePhase * 1.3) * 0.7 + Math.sin(this._shakePhase * 1.9) * 0.3) * amp
      );

      if (this.shakeTimer <= 0) {
        this.shakeIntensity = 0;
        this.shakeOffsetX = 0;
        this.shakeOffsetY = 0;
      }
    } else {
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }

    this.x = Math.round(this.rawX) + this.shakeOffsetX;
    this.y = Math.round(this.rawY) + this.shakeOffsetY;

    this._updateCenters();

    if (this.affineActive) {
      this._rebuildAffineMatrices();
    }
  }

  _clampToBounds(snapBounds = false) {
    const b = snapBounds ? this.bounds : this._smoothBounds;
    const maxLeft = Math.max(b.minX, b.maxX - this.viewWidth);
    const maxTop = Math.max(b.minY, b.maxY - this.viewHeight);

    this.rawX = clamp(this.rawX, b.minX, maxLeft);
    this.rawY = clamp(this.rawY, b.minY, maxTop);
    this.x = Math.round(this.rawX);
    this.y = Math.round(this.rawY);
  }

  _updateCenters() {
    this.centerX = this.x + this.viewWidth * 0.5;
    this.centerY = this.y + this.viewHeight * 0.5;
  }

  // ==========================================================================
  // COORDINATE TRANSFORMS & VISIBILITY CULLING
  // ==========================================================================

  worldToScreen(wx, wy) {
    const sx = wx - this.x;
    const sy = wy - this.y;
    if (this.affineActive) {
      return this.affineMatrix.transformPoint(sx, sy);
    }
    return { x: sx, y: sy };
  }

  screenToWorld(sx, sy) {
    if (this.affineActive) {
      const pt = this.inverseAffineMatrix.transformPoint(sx, sy);
      return { x: pt.x + this.x, y: pt.y + this.y };
    }
    return { x: sx + this.x, y: sy + this.y };
  }

  isVisible(x, y, w = 16, h = 16, margin = 48) {
    const pad = this.affineActive ? Math.max(margin, 96) : margin;
    return (
      x + w >= this.x - pad &&
      x <= this.x + this.viewWidth + pad &&
      y + h >= this.y - pad &&
      y <= this.y + this.viewHeight + pad
    );
  }

  applyTransform(ctx, includeWorldTranslation = false) {
    if (!ctx) return;
    ctx.save();

    if (Math.abs(this.zoom - 1.0) > 0.002) {
      const halfW = this.viewWidth * 0.5;
      const halfH = this.viewHeight * 0.5;
      ctx.translate(halfW, halfH);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-halfW, -halfH);
    }

    if (includeWorldTranslation) {
      ctx.translate(-this.x, -this.y);
    }
  }

  restoreTransform(ctx) {
    if (!ctx) return;
    ctx.restore();
  }
}