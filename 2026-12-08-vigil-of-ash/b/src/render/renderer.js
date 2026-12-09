/**
 * Master 16-bit Pixel-Art Game Renderer (`GameRenderer`).
 *
 * Technical & Visual Architecture:
 *   - Fixed 224-pixel internal vertical resolution (`SCREEN_HEIGHT = 224`) with dynamic
 *     internal width matching any browser window shape (landscape, ultrawide, square, or portrait)
 *     edge-to-edge with zero black bars and zero aspect-ratio stretching.
 *   - Renders all scene layers onto an offscreen integer-pixel framebuffer (`this.bufferCanvas`)
 *     with `imageSmoothingEnabled = false` and blits to the full-window display canvas with
 *     crisp nearest-neighbour pixel scaling.
 *   - Multi-Pass 16-bit Compositor:
 *       1. Sky Dithered Gradient, Lightning Flash & Moon (Silver Moon / Blood-Eclipse Moon)
 *       2. Multi-Layer Parallax Backdrops (Carpathian Crags, Towering Castle Morvath Silhouette,
 *          Haunted Dead-Wood Forest, Grand Cathedral Nave, Clockwork Orrery Hall, Flooded Crypt)
 *       3. Background Weather & Forked Sky Lightning Bolts
 *       4. Retro 16-bit Affine Rotating Chamber Backdrop & Room Matrix Transform
 *       5. World Background Masonry Tiles, Lancet Windows & Knight Statues
 *       6. Flickering Wall Sconces, Tall Cathedral Candelabras & Interactive Level Gimmicks
 *       7. World Foreground Tiles, Diagonal Gothic Staircases & Secret Room Masks
 *       8. Real-Time Rippling Subterranean Crypt Water Reflections
 *       9. Pickups, Undead/Castle Enemies, Towering Boss Malakor, Hunter Valerius Vance,
 *          8-Directional Morningstar Chain Whip, Sub-Weapons & Pooled Particles
 *      10. Foreground Atmospheric Lighting, Stained-Glass Light Shafts, Candle Glow Halos,
 *          Rolling Ground Fog & Driving Rain
 *      11. Ornate 16-bit Winged Title Crest (during 0-6s Intro) & Gothic HUD / Captions.
 */

import {
  SCREEN_HEIGHT,
  MIN_SCREEN_WIDTH,
  MAX_SCREEN_WIDTH,
  DEFAULT_ASPECT_WIDTH
} from '../data/constants.js';
import { PALETTES, hexToRgba } from '../data/palettes.js';
import { createCanvas } from './pixel_surface.js';
import { renderTitleLogo } from './parallax_generator.js';
import { AffineChamberRenderer } from './affine_chamber.js';
import { clamp, lerp, TWO_PI } from '../utils/math.js';

export class GameRenderer {
  /**
   * @param {HTMLCanvasElement} displayCanvas - Full-window browser canvas element
   * @param {SpriteAtlas} atlas - Procedural 16-bit pixel-art sprite & tileset atlas
   */
  constructor(displayCanvas, atlas = null) {
    this.displayCanvas = displayCanvas;
    this.displayCtx = displayCanvas
      ? displayCanvas.getContext('2d', { alpha: false })
      : null;

    this.atlas = atlas;
    this.height = SCREEN_HEIGHT; // Fixed 224p internal vertical resolution
    this.width = DEFAULT_ASPECT_WIDTH; // Adapts dynamically to window aspect ratio
    this.scale = 1;

    // Low-resolution 224p internal pixel framebuffer
    this.bufferCanvas = createCanvas(this.width, this.height);
    this.ctx = this.bufferCanvas.getContext('2d', { alpha: false });
    if (this.ctx) {
      this.ctx.imageSmoothingEnabled = false;
    }

    // Offscreen scratch canvas for real-time scanline-rippled crypt water reflections
    this.reflectionCanvas = createCanvas(this.width, 40);
    this.reflectionCtx = this.reflectionCanvas.getContext('2d');
    if (this.reflectionCtx) {
      this.reflectionCtx.imageSmoothingEnabled = false;
    }

    // Retro 16-bit Mode-7 / Affine Rotating Chamber Renderer
    this.affineRenderer = new AffineChamberRenderer(PALETTES);

    this.time = 0;

    // Perform initial resize to match window immediately
    this.handleResize();
  }

  /**
   * Adapts the display canvas and the 224p internal pixel framebuffer to the exact
   * browser window aspect ratio so the game fills the whole window edge-to-edge
   * with crisp nearest-neighbour pixels, no black bars, and no stretching.
   *
   * @param {Camera} [camera] - Optional active camera to synchronize viewport width
   */
  handleResize(camera = null) {
    const winW = Math.max(1, window.innerWidth || 800);
    const winH = Math.max(1, window.innerHeight || 450);
    const aspect = winW / winH;

    // Compute exact internal pixel width for 224px height at the window's aspect ratio
    const newInternalWidth = Math.max(128, Math.round(SCREEN_HEIGHT * aspect));

    if (
      this.displayCanvas &&
      (this.displayCanvas.width !== winW || this.displayCanvas.height !== winH)
    ) {
      this.displayCanvas.width = winW;
      this.displayCanvas.height = winH;
    }

    if (this.displayCtx) {
      this.displayCtx.imageSmoothingEnabled = false;
    }

    if (this.width !== newInternalWidth || this.bufferCanvas.width !== newInternalWidth) {
      this.width = newInternalWidth;
      this.bufferCanvas.width = this.width;
      this.bufferCanvas.height = this.height;
      if (this.ctx) {
        this.ctx.imageSmoothingEnabled = false;
      }

      this.reflectionCanvas.width = this.width;
      this.reflectionCanvas.height = 40;
      if (this.reflectionCtx) {
        this.reflectionCtx.imageSmoothingEnabled = false;
      }
    }

    this.scale = winH / this.height;

    if (camera) {
      this._syncCameraViewport(camera);
    }

    return {
      width: this.width,
      height: this.height,
      scale: this.scale
    };
  }

  _syncCameraViewport(camera) {
    if (!camera) return;
    if (typeof camera.resize === 'function') {
      camera.resize(this.width, this.height);
    }
    // Ensure camera viewport width matches the exact dynamic framebuffer width
    camera.viewWidth = this.width;
    camera.viewHeight = this.height;
    camera.width = this.width;
    camera.height = this.height;
    camera.aspect = this.width / this.height;
  }

  // ==========================================================================
  // MASTER FRAME COMPOSITOR
  // ==========================================================================

  /**
   * Renders the complete 16-bit gothic frame onto the 224p internal framebuffer
   * and blits it edge-to-edge onto the browser window canvas.
   *
   * @param {object} state
   * @param {number} [state.time] - Elapsed game time in seconds
   * @param {Camera} state.camera - Active 2D camera
   * @param {WorldLevel} state.level - Active interconnected world level
   * @param {Hunter} state.hunter - Monster hunter Valerius Vance
   * @param {EnemyManager} state.enemies - Active undead & castle enemies
   * @param {BossMalakor} state.boss - Stage boss Arch-Prelate Malakor
   * @param {ProjectileManager} state.projectiles - Sub-weapons & enemy projectiles
   * @param {PickupManager} state.pickups - Hearts, orbs, wall meat & relics
   * @param {ParticleSystem} state.particles - Pooled 16-bit particles
   * @param {AtmosphereSystem} state.atmosphere - Weather, lightning, fog & candle glow
   * @param {HudAndMenus} [state.hud] - 16-bit Gothic HUD, captions & menus
   * @param {boolean} [state.showTitleLogo] - Whether to composite the ornate Title Crest (0-6s)
   * @param {number} [state.titleLogoAlpha] - Opacity of the Title Crest [0..1]
   */
  render(state = {}) {
    const {
      time = this.time,
      camera,
      level,
      hunter,
      enemies,
      boss,
      projectiles,
      pickups,
      particles,
      atmosphere,
      hud,
      showTitleLogo = false,
      titleLogoAlpha = 1.0
    } = state;

    this.time = time;

    // Keep internal framebuffer & camera synchronized with window size every frame
    this.handleResize(camera);

    const ctx = this.ctx;
    if (!ctx || !camera) return;

    ctx.imageSmoothingEnabled = false;

    // Clear 224p framebuffer
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(0, 0, this.width, this.height);

    // Apply Camera Impact Zoom (if active during Holy Relic burst or Boss final blow)
    const camZoom = camera.zoom && camera.zoom > 1.001 ? camera.zoom : 1.0;
    if (camZoom !== 1.0) {
      ctx.save();
      const halfW = Math.round(this.width * 0.5);
      const halfH = Math.round(this.height * 0.5);
      ctx.translate(halfW, halfH);
      ctx.scale(camZoom, camZoom);
      ctx.translate(-halfW, -halfH);
    }

    // ------------------------------------------------------------------------
    // PASS 1: SKY GRADIENT, MOON & MULTI-LAYER PARALLAX BACKDROPS
    // ------------------------------------------------------------------------
    this._renderParallaxPass(ctx, camera, level, atmosphere, time);

    // ------------------------------------------------------------------------
    // PASS 2: BACKGROUND WEATHER, FORKED SKY LIGHTNING & STAINED-GLASS SHAFTS
    // ------------------------------------------------------------------------
    this._renderBackgroundAtmospherePass(ctx, camera, level, atmosphere, time);

    // ------------------------------------------------------------------------
    // PASS 3: AFFINE ROTATING CHAMBER BACKDROP & ROOM TRANSFORM ENTRY
    // ------------------------------------------------------------------------
    this.affineRenderer.renderBackdrop(ctx, camera, level, this.atlas, time);
    const inAffineTransform = this.affineRenderer.beginChamberTransform(ctx, camera, level);

    // ------------------------------------------------------------------------
    // PASS 4: WORLD BACKGROUND MASONRY TILES, LANCET WINDOWS & STATUES
    // ------------------------------------------------------------------------
    if (level) {
      level.renderBackgroundTilesAndStamps(ctx, camera, this.atlas, time);
    }

    // ------------------------------------------------------------------------
    // PASS 5: CANDELABRAS, SCONCES & INTERACTIVE LEVEL GIMMICKS
    // ------------------------------------------------------------------------
    if (level) {
      level.renderCandles(ctx, camera, this.atlas, time);
      if (level.gimmicks) {
        level.gimmicks.render(ctx, camera, this.atlas, time);
      }
    }

    // ------------------------------------------------------------------------
    // PASS 6: WORLD FOREGROUND TILES, DIAGONAL STAIRS & SECRET ROOM MASKS
    // ------------------------------------------------------------------------
    if (level) {
      level.renderForegroundTiles(ctx, camera, this.atlas, time);
    }

    // ------------------------------------------------------------------------
    // PASS 7: COLLECTIBLE PICKUPS, ENEMIES, BOSS, HUNTER, WHIP & PROJECTILES
    // ------------------------------------------------------------------------
    if (pickups) {
      pickups.render(ctx, camera, this.atlas, time);
    }
    if (enemies) {
      enemies.render(ctx, camera, this.atlas, time);
    }
    if (boss) {
      boss.render(ctx, camera, this.atlas, time);
    }
    if (hunter) {
      if (inAffineTransform) {
        this.affineRenderer.renderHunterWithFooting(ctx, hunter, camera, this.atlas);
      } else {
        hunter.render(ctx, camera, this.atlas);
      }
    }
    if (projectiles) {
      projectiles.render(ctx, camera, this.atlas, time);
    }
    if (particles) {
      particles.render(ctx, camera, this.atlas);
    }

    // ------------------------------------------------------------------------
    // PASS 8: AFFINE ROTATING CHAMBER FOREGROUND OVERLAY & TRANSFORM EXIT
    // ------------------------------------------------------------------------
    if (inAffineTransform) {
      this.affineRenderer.endChamberTransform(ctx);
    }
    this.affineRenderer.renderForegroundOverlay(ctx, camera, level, this.atlas, time);

    // ------------------------------------------------------------------------
    // PASS 9: SUBTERRANEAN FLOODED CRYPT RIPPLING WATER REFLECTIONS
    // ------------------------------------------------------------------------
    this._renderCryptWaterReflectionPass(ctx, camera, level, time);

    // ------------------------------------------------------------------------
    // PASS 10: FOREGROUND CANDLE GLOW HALOS, ROLLING FOG & DRIVING RAIN
    // ------------------------------------------------------------------------
    this._renderForegroundAtmospherePass(
      ctx,
      camera,
      level,
      hunter,
      boss,
      projectiles,
      atmosphere,
      time
    );

    if (camZoom !== 1.0) {
      ctx.restore();
    }

    // ------------------------------------------------------------------------
    // PASS 11: TITLE LOGO CREST (0-6s INTRO) & 16-BIT GOTHIC HUD / CAPTIONS
    // ------------------------------------------------------------------------
    if (showTitleLogo && titleLogoAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = clamp(titleLogoAlpha, 0, 1);
      renderTitleLogo(ctx, this.width, this.height, time, this.atlas);
      ctx.restore();
    }

    if (hud && typeof hud.render === 'function') {
      hud.render(ctx, state);
    }

    // ------------------------------------------------------------------------
    // PASS 12: CRISP NEAREST-NEIGHBOUR BLIT TO FULL-WINDOW DISPLAY CANVAS
    // ------------------------------------------------------------------------
    if (this.displayCtx && this.displayCanvas) {
      this.displayCtx.imageSmoothingEnabled = false;
      this.displayCtx.drawImage(
        this.bufferCanvas,
        0,
        0,
        this.width,
        this.height,
        0,
        0,
        this.displayCanvas.width,
        this.displayCanvas.height
      );
    }
  }

  // ==========================================================================
  // PASS 1: MULTI-LAYER PARALLAX BACKDROP COMPOSITOR
  // ==========================================================================

  _renderParallaxPass(ctx, camera, level, atmosphere, time) {
    const parallax = this.atlas && this.atlas.parallax ? this.atlas.parallax : null;
    const camX = camera.x;
    const camY = camera.y || 0;
    const viewW = this.width;
    const viewH = this.height;
    const lightningFlash = atmosphere ? clamp(atmosphere.lightningFlash || 0, 0, 1) : 0;

    // Delegate to the master 11-layer parallax compositor if available
    if (parallax && typeof parallax.renderZoneBackdrop === 'function') {
      const zoneId =
        level && level.currentZone && level.currentZone.id
          ? level.currentZone.id
          : camera.activeZoneId || null;
      parallax.renderZoneBackdrop(
        ctx,
        zoneId,
        camX,
        camY,
        viewW,
        viewH,
        time,
        lightningFlash
      );
      return;
    }

    // Procedural fallback sky gradient
    ctx.fillStyle = PALETTES.PARALLAX.skyTop;
    ctx.fillRect(0, 0, viewW, 64);
    ctx.fillStyle = PALETTES.PARALLAX.skyMid;
    ctx.fillRect(0, 64, viewW, 80);
    ctx.fillStyle = PALETTES.PARALLAX.skyHorizon;
    ctx.fillRect(0, 144, viewW, 80);
  }

  // ==========================================================================
  // PASS 2 & PASS 10: ATMOSPHERIC LIGHTING, WEATHER, SHAFTS & GLOW HALOS
  // ==========================================================================

  _renderBackgroundAtmospherePass(ctx, camera, level, atmosphere, time) {
    if (!atmosphere) return;

    if (typeof atmosphere.renderBackgroundEffects === 'function') {
      atmosphere.renderBackgroundEffects(ctx, camera, level);
    } else if (typeof atmosphere.renderBackground === 'function') {
      atmosphere.renderBackground(ctx, camera, level);
    } else if (typeof atmosphere.renderLightningBolts === 'function') {
      atmosphere.renderLightningBolts(ctx, camera);
    }
  }

  _renderForegroundAtmospherePass(
    ctx,
    camera,
    level,
    hunter,
    boss,
    projectiles,
    atmosphere,
    time
  ) {
    if (!atmosphere) return;

    if (typeof atmosphere.renderForegroundEffects === 'function') {
      atmosphere.renderForegroundEffects(ctx, camera, level, hunter, boss, projectiles);
    } else if (typeof atmosphere.renderForeground === 'function') {
      atmosphere.renderForeground(ctx, camera, level, hunter, boss, projectiles);
    } else if (typeof atmosphere.render === 'function') {
      atmosphere.render(ctx, camera, level, hunter, boss, projectiles);
    }
  }

  // ==========================================================================
  // PASS 9: SUBTERRANEAN FLOODED CRYPT RIPPLING WATER REFLECTIONS
  // ==========================================================================

  /**
   * Renders a real-time 16-bit scanline-rippled reflection & translucent water tint
   * across the Flooded Crypt basin (world X: 2720..3120, water surface Y = 192).
   */
  _renderCryptWaterReflectionPass(ctx, camera, level, time) {
    if (!ctx || !camera || !level) return;

    const waterMinX = 2720;
    const waterMaxX = 3120;
    const waterSurfaceY = 192;
    const waterHeight = SCREEN_HEIGHT - waterSurfaceY; // 32px

    const screenLeft = Math.max(0, Math.round(waterMinX - camera.x));
    const screenRight = Math.min(this.width, Math.round(waterMaxX - camera.x));
    const spanW = screenRight - screenLeft;
    if (spanW <= 2) return;

    const surfaceScreenY = Math.round(waterSurfaceY - camera.y);
    if (surfaceScreenY >= this.height || surfaceScreenY + waterHeight <= 0) return;

    // 1. Copy the 32px band immediately above the water surface into `this.reflectionCanvas`
    //    flipped vertically, then draw each 1px scanline with a 16-bit sine-wave ripple!
    const rCtx = this.reflectionCtx;
    if (rCtx) {
      rCtx.clearRect(0, 0, spanW, waterHeight);
      rCtx.save();
      rCtx.translate(0, waterHeight);
      rCtx.scale(1, -1);
      rCtx.drawImage(
        this.bufferCanvas,
        screenLeft,
        Math.max(0, surfaceScreenY - waterHeight),
        spanW,
        waterHeight,
        0,
        0,
        spanW,
        waterHeight
      );
      rCtx.restore();

      ctx.save();
      ctx.globalAlpha = 0.28;
      for (let row = 0; row < waterHeight; row++) {
        const destY = surfaceScreenY + row;
        if (destY < 0 || destY >= this.height) continue;

        const rippleOffset = Math.round(Math.sin(time * 5.5 + row * 0.45) * 2.0);
        ctx.drawImage(
          this.reflectionCanvas,
          0,
          row,
          spanW,
          1,
          screenLeft + rippleOffset,
          destY,
          spanW,
          1
        );
      }
      ctx.restore();
    }

    // 2. Shimmering Specular Water Surface Crest Highlights
    const paraPal = PALETTES.PARALLAX;
    ctx.save();
    for (let x = screenLeft; x < screenRight; x += 4) {
      const worldX = x + camera.x;
      // Skip dry stone islands (x: 2816..2880 and 2960..3024)
      if ((worldX >= 2816 && worldX < 2880) || (worldX >= 2960 && worldX < 3024)) {
        continue;
      }

      const wave = Math.sin(worldX * 0.12 - time * 6.0);
      if (wave > 0.35) {
        ctx.fillStyle = wave > 0.75 ? paraPal.cryptWaterFoam : paraPal.cryptWaterSurface;
        ctx.fillRect(x, surfaceScreenY, 3, 1);
      }
    }
    ctx.restore();
  }
}