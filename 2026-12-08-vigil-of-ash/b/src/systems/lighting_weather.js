/**
 * 16-bit Gothic Horror Atmospheric Lighting & Weather System.
 *
 * Crafts an interactive gothic horror painting across every zone while ensuring the
 * Hunter, enemies, and action remain 100% readable at all times:
 *   - Diagonal driving rain in 2 parallax depth layers with ground/roof splash spawns
 *   - Procedural multi-branch forked lightning bolts across the night sky with
 *     realistic double-strike illumination flashes and thunderclaps
 *   - Rolling multi-layer ground fog & graveyard mist banks
 *   - Volumetric stained-glass cathedral light shafts (Ruby, Sapphire, Amber, Emerald)
 *     slanting from high lancet clerestory windows with illuminated floating dust motes
 *   - Warm flickering candle, candelabra, chandelier, and enchanted weapon glow halos
 *   - Flowing subterranean crypt water surface shimmer and weeping aqueduct drips.
 */

import { SCREEN_HEIGHT, TILE_SIZE, COLLISION_FLAGS } from '../data/constants.js';
import { PALETTES, hexToRgba } from '../data/palettes.js';
import { SeededRandom, clamp, lerp, TWO_PI, hash2D } from '../utils/math.js';

export class AtmosphereSystem {
  constructor() {
    this.rng = new SeededRandom(0x1991f0ec);
    this.time = 0;
    this.activeZoneId = 'VILLAGE_OUTSKIRTS';

    // 1. Diagonal Driving Rain Pool (2 parallax depth layers)
    this.maxRainDrops = 95;
    this.rainDrops = [];
    this.rainIntensity = 1.0; // 1.0 in Village/Forest, 0 inside Castle/Crypt
    this.targetRainIntensity = 1.0;
    this._initRainPool();

    // 2. Forked Lightning Bolts & Full-Scene Illumination Flash
    this.lightningFlash = 0; // Normalized [0..1] sky/scene flash
    this.lightningTimer = 1.4; // Next ambient lightning strike countdown
    this.lightningBolts = []; // Active jagged sky bolt polylines
    this.holyRelicFlash = 0; // Radiant celestial flash when Holy Relic is triggered

    // 3. Rolling Multi-Layer Ground Fog & Graveyard Mist
    this.fogLayers = [
      { speed: 14, yOffset: 172, height: 22, alpha: 0.22, scale: 48, color: '#24203c' },
      { speed: -9, yOffset: 184, height: 28, alpha: 0.28, scale: 64, color: '#18142b' },
      { speed: 21, yOffset: 196, height: 28, alpha: 0.34, scale: 40, color: '#100c1e' }
    ];

    // 4. Floating Cathedral Dust Motes / Sanctum Eclipse Embers
    this.maxMotes = 42;
    this.motes = [];
    this._initAtmosphericMotes();

    // 5. Subterranean Crypt Water Drips (falling from ceiling aqueducts into water)
    this.maxCryptDrips = 14;
    this.cryptDrips = [];
    this._initCryptDrips();
  }

  _initRainPool() {
    this.rainDrops = [];
    for (let i = 0; i < this.maxRainDrops; i++) {
      const isNear = i % 3 !== 0;
      this.rainDrops.push({
        x: this.rng.range(0, 440),
        y: this.rng.range(-224, 224),
        vx: isNear ? -95 : -68,
        vy: isNear ? 310 : 230,
        length: isNear ? this.rng.int(9, 14) : this.rng.int(6, 9),
        near: isNear
      });
    }
  }

  _initAtmosphericMotes() {
    this.motes = [];
    for (let i = 0; i < this.maxMotes; i++) {
      this.motes.push({
        x: this.rng.range(0, 420),
        y: this.rng.range(16, 208),
        vx: this.rng.range(-8, 12),
        vy: this.rng.range(-14, 8),
        phase: this.rng.range(0, TWO_PI),
        size: (i & 3) === 0 ? 2 : 1,
        colorIndex: i % 4
      });
    }
  }

  _initCryptDrips() {
    this.cryptDrips = [];
    for (let i = 0; i < this.maxCryptDrips; i++) {
      this.cryptDrips.push({
        worldX: 2680 + i * 38 + this.rng.range(-8, 8),
        y: this.rng.range(28, 190),
        vy: this.rng.range(80, 145),
        startY: 32
      });
    }
  }

  /**
   * Resets weather timers for a fresh run or showcase loop restart.
   */
  reset() {
    this.time = 0;
    this.lightningFlash = 0;
    this.holyRelicFlash = 0;
    this.lightningTimer = 1.1;
    this.lightningBolts.length = 0;
  }

  /**
   * Triggers a dramatic forked lightning bolt in the sky at `worldX` with
   * full-scene illumination, optional thunderclap audio, and subtle camera shake.
   */
  triggerLightning(
    worldX = 240,
    intensity = 0.95,
    audio = null,
    camera = null,
    playThunder = true
  ) {
    this.lightningFlash = Math.max(this.lightningFlash, clamp(intensity, 0.3, 1.0));

    // Construct a jagged main lightning trunk + 3 forked side branches
    const startX = worldX + this.rng.range(-40, 40);
    const startY = 0;
    const endY = this.rng.range(115, 165);
    const segments = [];

    let cx = startX;
    let cy = startY;
    const steps = 10;
    const stepY = (endY - startY) / steps;

    for (let i = 0; i < steps; i++) {
      const nx = cx + this.rng.range(-14, 14);
      const ny = cy + stepY;
      segments.push({ x1: cx, y1: cy, x2: nx, y2: ny, main: true });

      // Spawn a secondary fork branch with 45% probability
      if (i >= 2 && i <= 7 && this.rng.chance(0.48)) {
        let bx = nx;
        let by = ny;
        const branchDir = this.rng.sign();
        const branchSteps = this.rng.int(3, 5);
        for (let b = 0; b < branchSteps; b++) {
          const bnx = bx + branchDir * this.rng.range(6, 15);
          const bny = by + this.rng.range(8, 16);
          segments.push({ x1: bx, y1: by, x2: bnx, y2: bny, main: false });
          bx = bnx;
          by = bny;
        }
      }

      cx = nx;
      cy = ny;
    }

    this.lightningBolts.push({
      worldX: startX,
      age: 0,
      life: 0.34,
      segments
    });

    if (playThunder && audio && typeof audio.playSfx === 'function') {
      audio.playSfx('THUNDER');
    }
    if (camera && typeof camera.addShake === 'function') {
      camera.addShake(2.2 * intensity, 0.24);
    }
  }

  /**
   * Triggers a radiant full-screen Holy Relic illumination flash.
   */
  triggerHolyRelicFlash(intensity = 1.0) {
    this.holyRelicFlash = clamp(intensity, 0.2, 1.0);
  }

  // ==========================================================================
  // 1. MAIN PER-FRAME ATMOSPHERE UPDATE
  // ==========================================================================

  /**
   * Updates weather, rain drops, lightning bolts, fog drift, and crypt water drips.
   *
   * @param {number} dt - Frame delta time in seconds
   * @param {Camera} camera - Active camera
   * @param {WorldLevel} level - Active world level (for surface collision & zone detection)
   * @param {ParticleSystem} particles - Particle system for spawning rain/water splashes
   * @param {AudioEngine} audio - Audio engine for thunderclaps
   */
  update(dt = 1 / 60, camera = null, level = null, particles = null, audio = null) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.time += clampedDt;

    const camX = camera ? camera.x : 0;
    const camY = camera ? camera.y : 0;
    const viewW = camera ? camera.viewWidth : 398;
    const viewH = camera ? camera.viewHeight : SCREEN_HEIGHT;

    // Resolve active zone weather profile
    let zoneId = (camera && camera.activeZoneId) || this.activeZoneId;
    if (level && typeof level.getZoneAt === 'function') {
      const z = level.getZoneAt(camX + viewW * 0.5);
      if (z && z.id) zoneId = z.id;
    } else {
      const centerX = camX + viewW * 0.5;
      if (centerX < 1088) zoneId = 'VILLAGE_OUTSKIRTS';
      else if (centerX < 2176) zoneId = 'CASTLE_NAVE';
      else if (centerX < 3200) zoneId = 'ROTATING_CHAMBER_CRYPT';
      else zoneId = 'SERAPH_SANCTUM';
    }
    this.activeZoneId = zoneId;

    // Outdoor storm rain is active in Zone 1 (Abandoned Village & Haunted Forest)
    this.targetRainIntensity = zoneId === 'VILLAGE_OUTSKIRTS' ? 1.0 : 0.0;
    this.rainIntensity = lerp(this.rainIntensity, this.targetRainIntensity, clampedDt * 3.5);

    // 1. Update Forked Lightning Flash & Ambient Storm Strikes
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - clampedDt * 2.6);
    }
    if (this.holyRelicFlash > 0) {
      this.holyRelicFlash = Math.max(0, this.holyRelicFlash - clampedDt * 2.0);
    }

    for (let i = this.lightningBolts.length - 1; i >= 0; i--) {
      const b = this.lightningBolts[i];
      b.age += clampedDt;
      if (b.age >= b.life) {
        this.lightningBolts.splice(i, 1);
      }
    }

    if (zoneId === 'VILLAGE_OUTSKIRTS' || zoneId === 'SERAPH_SANCTUM') {
      this.lightningTimer -= clampedDt;
      if (this.lightningTimer <= 0) {
        const boltX = camX + viewW * this.rng.range(0.25, 0.82);
        this.triggerLightning(boltX, zoneId === 'VILLAGE_OUTSKIRTS' ? 0.85 : 0.65, audio, camera, true);
        this.lightningTimer = this.rng.range(4.2, 7.8);
      }
    }

    // 2. Update Driving Rain Drops & Spawn Ground Splashes
    if (this.rainIntensity > 0.02) {
      for (let i = 0; i < this.rainDrops.length; i++) {
        const r = this.rainDrops[i];
        r.x += r.vx * clampedDt;
        r.y += r.vy * clampedDt;

        const worldX = camX + r.x;
        const worldY = camY + r.y;

        // Check if raindrop hit solid ground/roof or bottom of screen
        let hitGround = r.y >= viewH - 28;
        if (!hitGround && r.near && r.y > 96 && level) {
          if (typeof level.isSolidAtPixel === 'function') {
            hitGround = level.isSolidAtPixel(worldX, worldY);
          } else if (typeof level.getCollisionAtPixel === 'function') {
            hitGround =
              (level.getCollisionAtPixel(worldX, worldY) &
                (COLLISION_FLAGS.SOLID | COLLISION_FLAGS.ONE_WAY)) !==
              0;
          }
        }

        if (hitGround || r.y > viewH + 16 || r.x < -24) {
          if (
            hitGround &&
            r.near &&
            particles &&
            this.rng.chance(0.28 * this.rainIntensity)
          ) {
            particles.spawnRainSplash(worldX, worldY);
          }
          r.x = this.rng.range(0, viewW + 80);
          r.y = this.rng.range(-48, -6);
        }
      }
    }

    // 3. Update Floating Cathedral Dust Motes / Sanctum Eclipse Embers
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.x += (m.vx + Math.sin(this.time * 2.2 + m.phase) * 6) * clampedDt;
      m.y += (m.vy + Math.cos(this.time * 1.7 + m.phase) * 4) * clampedDt;

      if (m.x < 0) m.x += viewW;
      else if (m.x > viewW) m.x -= viewW;
      if (m.y < 8) m.y = viewH - 16;
      else if (m.y > viewH - 8) m.y = 12;
    }

    // 4. Update Subterranean Crypt Water Drips
    if (zoneId === 'ROTATING_CHAMBER_CRYPT' && camX > 2560) {
      const waterSurfaceY = 196;
      for (let i = 0; i < this.cryptDrips.length; i++) {
        const d = this.cryptDrips[i];
        d.y += d.vy * clampedDt;
        if (d.y >= waterSurfaceY) {
          if (
            particles &&
            d.worldX >= camX - 16 &&
            d.worldX <= camX + viewW + 16 &&
            this.rng.chance(0.45)
          ) {
            particles.spawnRainSplash(d.worldX, waterSurfaceY);
          }
          d.y = d.startY + this.rng.range(0, 18);
        }
      }
    }
  }

  // ==========================================================================
  // 2. BACKGROUND & MIDGROUND ATMOSPHERIC RENDERING
  //    (Forked Lightning Bolts & Cathedral Stained-Glass Light Shafts)
  // ==========================================================================

  /**
   * Renders sky forked lightning bolts and cathedral stained-glass light shafts
   * behind the foreground tilemap & entities.
   */
  renderBackgroundEffects(ctx, camera) {
    if (!ctx || !camera) return;

    const camX = camera.x;
    const camY = camera.y;
    const viewW = camera.viewWidth;
    const viewH = camera.viewHeight;

    ctx.save();

    // 1. Render Active Forked Lightning Bolts in the Sky
    for (let i = 0; i < this.lightningBolts.length; i++) {
      const bolt = this.lightningBolts[i];
      const t = bolt.age / bolt.life;
      // Double-pulse flicker characteristic of real 16-bit lightning
      const flicker = t < 0.25 || (t > 0.4 && t < 0.65) ? 1.0 : 0.45 * (1 - t);
      if (flicker <= 0.05) continue;

      ctx.globalAlpha = clamp(flicker, 0, 1);
      for (let s = 0; s < bolt.segments.length; s++) {
        const seg = bolt.segments[s];
        const sx1 = Math.round(seg.x1 - camX * 0.25);
        const sy1 = Math.round(seg.y1 - camY * 0.15);
        const sx2 = Math.round(seg.x2 - camX * 0.25);
        const sy2 = Math.round(seg.y2 - camY * 0.15);

        if (seg.main) {
          // Outer violet/cyan electric glow
          ctx.strokeStyle = PALETTES.PARALLAX.lightningGlow;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(sx1, sy1);
          ctx.lineTo(sx2, sy2);
          ctx.stroke();

          // Pure white core bolt
          ctx.strokeStyle = PALETTES.PARALLAX.lightningBolt;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx1, sy1);
          ctx.lineTo(sx2, sy2);
          ctx.stroke();
        } else {
          ctx.strokeStyle = PALETTES.PARALLAX.lightningGlow;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx1, sy1);
          ctx.lineTo(sx2, sy2);
          ctx.stroke();
        }
      }
    }

    // 2. Render Volumetric Stained-Glass Light Shafts in Castle Nave & Seraph Sanctum
    if (this.activeZoneId === 'CASTLE_NAVE' || this.activeZoneId === 'SERAPH_SANCTUM') {
      this._renderStainedGlassLightShafts(ctx, camX, camY, viewW, viewH);
    }

    ctx.restore();
  }

  _renderStainedGlassLightShafts(ctx, camX, camY, viewW, viewH) {
    const glassPal = PALETTES.STAINED_GLASS;
    const isSanctum = this.activeZoneId === 'SERAPH_SANCTUM';
    const spacing = 128;
    const firstBay = Math.floor((camX * 0.5 - 64) / spacing) * spacing;

    const colors = isSanctum
      ? [glassPal.rubyGlow, glassPal.amberGlow, glassPal.rubyBright]
      : [glassPal.rubyGlow, glassPal.sapphireGlow, glassPal.amberGlow, glassPal.emeraldGlow];

    for (let wx = firstBay; wx < camX * 0.5 + viewW + 128; wx += spacing) {
      const bayIdx = Math.abs(Math.floor(wx / spacing));
      const sxTop = Math.round(wx - camX * 0.5);
      const sxBot = sxTop - 44; // Diagonal moonlight shaft angle
      const shaftW = 26;

      if (sxTop + shaftW < -40 || sxBot > viewW + 40) continue;

      const col = colors[bayIdx % colors.length];
      const pulse = 0.11 + Math.sin(this.time * 1.8 + bayIdx) * 0.025;

      // Outer wide jewel-toned shaft
      ctx.fillStyle = hexToRgba(col, pulse);
      ctx.beginPath();
      ctx.moveTo(sxTop, 18);
      ctx.lineTo(sxTop + shaftW, 18);
      ctx.lineTo(sxBot + shaftW + 14, viewH);
      ctx.lineTo(sxBot - 6, viewH);
      ctx.closePath();
      ctx.fill();

      // Inner bright core beam
      ctx.fillStyle = hexToRgba('#ffffff', pulse * 0.65);
      ctx.beginPath();
      ctx.moveTo(sxTop + 7, 18);
      ctx.lineTo(sxTop + shaftW - 7, 18);
      ctx.lineTo(sxBot + shaftW, viewH);
      ctx.lineTo(sxBot + 6, viewH);
      ctx.closePath();
      ctx.fill();
    }
  }

  // ==========================================================================
  // 3. FOREGROUND WEATHER, FOG, CANDLE HALOS & CRYPT WATER REFLECTIONS
  // ==========================================================================

  /**
   * Renders foreground atmospheric layers over the world & entities:
   *   - Warm candle, candelabra, chandelier, and morningstar glow halos
   *   - Flowing crypt water surface reflections & weeping aqueduct drips
   *   - Rolling multi-layer gothic ground fog
   *   - Diagonal driving rain streaks
   *   - Floating illuminated cathedral dust motes / sanctum embers
   *   - Holy Relic & Lightning full-scene illumination flashes.
   */
  renderForegroundEffects(ctx, camera, level = null, hunter = null, boss = null) {
    if (!ctx || !camera) return;

    const camX = camera.x;
    const camY = camera.y;
    const viewW = camera.viewWidth;
    const viewH = camera.viewHeight;

    ctx.save();

    // 1. Flickering Candle, Candelabra, Chandelier, Hunter & Boss Glow Halos
    this._renderAtmosphericGlowHalos(ctx, camX, camY, viewW, viewH, level, hunter, boss);

    // 2. Subterranean Crypt Water Drips & Shimmering Reflections
    if (this.activeZoneId === 'ROTATING_CHAMBER_CRYPT' && camX > 2560) {
      this._renderCryptWaterAtmosphere(ctx, camX, camY, viewW, viewH);
    }

    // 3. Rolling Multi-Layer Gothic Ground Fog
    this._renderRollingFog(ctx, camX, camY, viewW, viewH);

    // 4. Diagonal Driving Rain (Far & Near Parallax Layers)
    if (this.rainIntensity > 0.02) {
      this._renderDrivingRain(ctx, viewW, viewH);
    }

    // 5. Floating Cathedral Dust Motes / Sanctum Blood-Eclipse Embers
    this._renderAtmosphericMotes(ctx, viewW, viewH);

    // 6. Full-Screen Lightning Strike or Holy Relic Flash
    if (this.lightningFlash > 0.02) {
      ctx.fillStyle = hexToRgba('#dceeff', clamp(this.lightningFlash * 0.38, 0, 0.5));
      ctx.fillRect(0, 0, viewW, viewH);
    }
    if (this.holyRelicFlash > 0.02) {
      ctx.fillStyle = hexToRgba('#fff8d8', clamp(this.holyRelicFlash * 0.65, 0, 0.75));
      ctx.fillRect(0, 0, viewW, viewH);
    }

    ctx.restore();
  }

  /**
   * Renders warm 16-bit concentric glow halos around candles, chandeliers, the Hunter's
   * enchanted morningstar whip, and Boss Malakor without ever darkening the scene.
   */
  _renderAtmosphericGlowHalos(ctx, camX, camY, viewW, viewH, level, hunter, boss) {
    const propPal = PALETTES.PROPS;
    const weapPal = PALETTES.WEAPONS;
    const bossPal = PALETTES.BOSS_MALAKOR;

    // A. Candle & Candelabra Props from Level
    const candles =
      level && Array.isArray(level.candles)
        ? level.candles
        : level && Array.isArray(level.props)
        ? level.props
        : null;

    if (candles) {
      for (let i = 0; i < candles.length; i++) {
        const c = candles[i];
        if (c.broken || c.destroyed || c.active === false) continue;

        const cx = Math.round((c.centerX !== undefined ? c.centerX : c.x + 8) - camX);
        const cy = Math.round((c.centerY !== undefined ? c.centerY : c.y + 6) - camY);
        if (cx < -48 || cx > viewW + 48 || cy < -48 || cy > viewH + 48) continue;

        const isTall = c.type === 'TALL_CANDELABRA' || c.height > 28;
        const flicker = Math.sin(this.time * 14 + i * 2.1) * 2.5;
        const radius = (isTall ? 34 : 24) + flicker;

        this._drawConcentricGlow(
          ctx,
          cx,
          cy,
          radius,
          propPal.flameOuter,
          propPal.flameMid,
          0.16
        );
      }
    }

    // B. Swinging Cathedral Chandeliers from Level Gimmicks
    if (level && level.gimmicks && Array.isArray(level.gimmicks.chandeliers)) {
      const chandeliers = level.gimmicks.chandeliers;
      for (let i = 0; i < chandeliers.length; i++) {
        const ch = chandeliers[i];
        const cx = Math.round(ch.x - camX);
        const cy = Math.round(ch.y - camY);
        if (cx < -64 || cx > viewW + 64) continue;
        this._drawConcentricGlow(
          ctx,
          cx,
          cy + 8,
          44 + Math.sin(this.time * 11 + i) * 3,
          propPal.flameOuter,
          propPal.flameMid,
          0.18
        );
      }
    }

    // C. Hunter's Subtle Readability Halo & Enchanted Morningstar Glow
    if (hunter && hunter.active !== false) {
      const hx = Math.round((hunter.centerX !== undefined ? hunter.centerX : hunter.x + 7) - camX);
      const hy = Math.round((hunter.centerY !== undefined ? hunter.centerY : hunter.y + 17) - camY);

      this._drawConcentricGlow(ctx, hx, hy, 36, '#6080b8', '#a0c8ff', 0.09);

      // If striking or whirling the Enchanted Morningstar, illuminate the flail tip!
      if (hunter.whipState && hunter.whipState.active && hunter.whipState.tipX !== undefined) {
        const tx = Math.round(hunter.whipState.tipX - camX);
        const ty = Math.round(hunter.whipState.tipY - camY);
        this._drawConcentricGlow(
          ctx,
          tx,
          ty,
          28,
          weapPal.enchantMid,
          weapPal.enchantBright,
          0.22
        );
      }
    }

    // D. Boss Arch-Prelate Malakor Sanguine Aura
    if (boss && boss.active && !boss.dead) {
      const bx = Math.round((boss.centerX !== undefined ? boss.centerX : boss.x) - camX);
      const by = Math.round((boss.centerY !== undefined ? boss.centerY : boss.y) - camY);
      const r = (boss.phase === 2 ? 64 : 46) + Math.sin(this.time * 9) * 4;
      this._drawConcentricGlow(
        ctx,
        bx,
        by,
        r,
        bossPal.crimsonMid,
        bossPal.crimsonBright,
        0.18
      );
    }
  }

  _drawConcentricGlow(ctx, x, y, radius, outerColor, innerColor, baseAlpha = 0.16) {
    if (radius <= 2) return;
    ctx.fillStyle = hexToRgba(outerColor, baseAlpha * 0.55);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TWO_PI);
    ctx.fill();

    ctx.fillStyle = hexToRgba(innerColor, baseAlpha);
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.55, 0, TWO_PI);
    ctx.fill();
  }

  /**
   * Renders rolling multi-layer gothic ground mist across the lower screen.
   */
  _renderRollingFog(ctx, camX, camY, viewW, viewH) {
    // Reduce fog density inside the rotating clockwork chamber so geometry is razor-sharp
    const zoneMult =
      this.activeZoneId === 'VILLAGE_OUTSKIRTS'
        ? 1.0
        : this.activeZoneId === 'ROTATING_CHAMBER_CRYPT' && camX < 2600
        ? 0.35
        : 0.65;

    for (let l = 0; l < this.fogLayers.length; l++) {
      const layer = this.fogLayers[l];
      const baseY = Math.round(layer.yOffset - camY * 0.4);
      if (baseY > viewH + 16 || baseY + layer.height < 0) continue;

      const scroll = camX * (0.45 + l * 0.2) + this.time * layer.speed;
      ctx.fillStyle = hexToRgba(layer.color, layer.alpha * zoneMult);

      // Draw billowing 16-bit stepped mist columns (8px wide steps for crisp pixel aesthetic)
      const stepW = 8;
      for (let sx = 0; sx < viewW; sx += stepW) {
        const wave =
          Math.sin((sx + scroll) / layer.scale) * 5 +
          Math.cos((sx * 1.7 - scroll * 0.6) / layer.scale) * 3;
        const topY = Math.round(baseY + wave);
        ctx.fillRect(sx, topY, stepW, layer.height);
      }
    }
  }

  /**
   * Renders diagonal driving rain streaks in 2 parallax depth layers.
   */
  _renderDrivingRain(ctx, viewW, viewH) {
    const alphaScale = clamp(this.rainIntensity, 0, 1);

    for (let i = 0; i < this.rainDrops.length; i++) {
      const r = this.rainDrops[i];
      if (r.x < -16 || r.x > viewW + 16 || r.y < -16 || r.y > viewH + 16) continue;

      const x0 = Math.round(r.x);
      const y0 = Math.round(r.y);
      const dx = Math.round((r.vx / r.vy) * r.length);
      const x1 = x0 + dx;
      const y1 = y0 + r.length;

      ctx.strokeStyle = r.near
        ? hexToRgba('#b8d8ff', 0.58 * alphaScale)
        : hexToRgba('#6884b0', 0.34 * alphaScale);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  /**
   * Renders weeping aqueduct water drips and shimmering surface reflections in the Flooded Crypt.
   */
  _renderCryptWaterAtmosphere(ctx, camX, camY, viewW, viewH) {
    const paraPal = PALETTES.PARALLAX;

    // 1. Falling water droplets from ceiling aqueduct arches
    ctx.fillStyle = paraPal.cryptWaterFoam;
    for (let i = 0; i < this.cryptDrips.length; i++) {
      const d = this.cryptDrips[i];
      const sx = Math.round(d.worldX - camX);
      const sy = Math.round(d.y - camY);
      if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) {
        ctx.fillRect(sx, sy, 1, 3);
      }
    }

    // 2. Shimmering horizontal caustic reflection bars along the crypt water surface (y ~ 194..220)
    const waterTopY = Math.round(194 - camY);
    if (waterTopY < viewH) {
      ctx.fillStyle = hexToRgba(paraPal.cryptWaterFoam, 0.35);
      for (let row = 0; row < 5; row++) {
        const ry = waterTopY + row * 5;
        if (ry < 0 || ry >= viewH) continue;
        const shift = Math.floor(this.time * (18 - row * 3) + row * 19);
        for (let sx = 0; sx < viewW; sx += 24) {
          const barX = (sx + ((shift + row * 7) % 24)) % viewW;
          const barW = 6 - row;
          ctx.fillRect(barX, ry, Math.max(2, barW), 1);
        }
      }
    }
  }

  /**
   * Renders floating dust motes (in the Cathedral/Chamber) or rising crimson eclipse embers
   * (in the Sanctum of the Sanguine Seraph).
   */
  _renderAtmosphericMotes(ctx, viewW, viewH) {
    const isSanctum = this.activeZoneId === 'SERAPH_SANCTUM';
    const glassPal = PALETTES.STAINED_GLASS;
    const bossPal = PALETTES.BOSS_MALAKOR;

    const moteColors = isSanctum
      ? [bossPal.crimsonBright, bossPal.goldLight, '#ffffff', bossPal.astralCyan]
      : [glassPal.amberGlow, glassPal.sapphireGlow, glassPal.rubyGlow, '#d0d8f0'];

    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      const sx = Math.round(m.x);
      const sy = Math.round(m.y);
      if (sx < 0 || sx >= viewW || sy < 0 || sy >= viewH) continue;

      const twinkle = 0.35 + Math.sin(this.time * 4 + m.phase) * 0.25;
      ctx.fillStyle = hexToRgba(moteColors[m.colorIndex], twinkle);
      ctx.fillRect(sx, sy, m.size, m.size);
    }
  }
}