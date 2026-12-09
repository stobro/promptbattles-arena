/**
 * World Level Builder & Live Gothic Environment Controller.
 *
 * Constructs and manages the interconnected 16-bit world from `zones_data.js`:
 *   - Compiles the 240x14 (3840x224px) Foreground, Background, and Collision tilemaps.
 *   - Instantiates all interactive level gimmicks (`GimmickManager`: Grapple Rings,
 *     Swinging Chandeliers, Crumbling Bridges, Moving Staircases, Breakable False Walls,
 *     and Ceiling Spike Traps).
 *   - Builds diagonal Gothic Staircase splines for smooth 16-bit stair climbing.
 *   - Manages flickering Wall Sconces and Tall Cathedral Candelabras with item drops.
 *   - Tracks Secret Room masonry masks that fade away when false walls are shattered.
 *   - Manages the Affine Rotating Chamber state (Zone 3A) and the Shattering Cathedral
 *     Stained-Glass Rose Window in the Sanctum of the Sanguine Seraph (Zone 4).
 */

import { TILE_SIZE, SCREEN_HEIGHT, COLLISION_FLAGS } from '../data/constants.js';
import { PALETTES, hexToRgba } from '../data/palettes.js';
import { PROP_DEFS } from '../render/sprites_props.js';
import { GimmickManager } from './gimmicks.js';
import {
  WORLD_WIDTH_TILES,
  WORLD_HEIGHT_TILES,
  WORLD_PIXEL_WIDTH,
  WORLD_PIXEL_HEIGHT,
  SECRET_ROOMS,
  CHECKPOINTS,
  ZONE_ORDER,
  ZONE_LAYOUTS,
  getZoneLayoutById,
  getZoneAtWorldX,
  buildWorldTileGrids
} from './zones_data.js';
import { clamp, lerp, aabbOverlap, segmentIntersectsAABB } from '../utils/math.js';

export class WorldLevel {
  constructor() {
    this.tileSize = TILE_SIZE;
    this.widthTiles = WORLD_WIDTH_TILES;
    this.heightTiles = WORLD_HEIGHT_TILES;
    this.pixelWidth = WORLD_PIXEL_WIDTH;
    this.pixelHeight = WORLD_PIXEL_HEIGHT;
    // Standard aliases
    this.width = this.pixelWidth;
    this.height = this.pixelHeight;
    this.minX = 0;
    this.minY = 0;
    this.maxX = this.pixelWidth;
    this.maxY = this.pixelHeight;
    this.bounds = {
      minX: 0,
      minY: 0,
      maxX: this.pixelWidth,
      maxY: this.pixelHeight,
      x: 0,
      y: 0,
      width: this.pixelWidth,
      height: this.pixelHeight
    };

    // Tile & Collision Grids
    this.fgGrid = [];
    this.bgGrid = [];
    this.collisionGrid = [];

    // Zones & Progression
    this.zones = ZONE_ORDER;
    this.zoneLayouts = ZONE_LAYOUTS;
    this.currentZone = ZONE_ORDER[0];
    this.currentSubRegion = null;
    this.time = 0;

    // Interactive Level Gimmicks
    this.gimmicks = new GimmickManager();

    // Diagonal Gothic Staircases
    this.stairs = [];

    // Architectural & Environmental Background/Foreground Stamps
    this.stamps = [];

    // Destructible Wall Sconces & Tall Cathedral Candelabras
    this.candles = [];
    this.props = this.candles; // Alias used by lighting_weather.js

    // Secret Rooms & False Wall Masks
    this.secretRooms = [];

    // Checkpoints
    this.checkpoints = [];
    this.activeCheckpointId = 'CP_OUTSKIRTS_START';

    // Master Enemy Spawn Definitions across all zones
    this.enemySpawns = [];

    // Zone 3A: Retro 16-bit Affine Rotating Chamber State
    const chamberZone = getZoneLayoutById('ROTATING_CHAMBER_CRYPT');
    this.affineConfig = chamberZone.affineChamber || {
      activeMinX: 2192,
      activeMaxX: 2592,
      pivotX: 2392,
      pivotY: 112,
      radius: 196,
      maxAngle: 0.26,
      rotationSpeed: 0.85,
      minScale: 0.94,
      maxScale: 1.05,
      bounds: {
        minX: 2192,
        minY: 0,
        maxX: 2592,
        maxY: SCREEN_HEIGHT
      }
    };
    this.affineState = {
      active: false,
      angle: 0,
      angularVelocity: 0,
      scale: 1.0,
      pivotX: this.affineConfig.pivotX,
      pivotY: this.affineConfig.pivotY,
      blend: 0,
      time: 0
    };

    // Zone 4: Sanctum Boss Arena & Cathedral Rose Window State
    const sanctumZone = getZoneLayoutById('SERAPH_SANCTUM');
    this.bossArena = {
      ...(sanctumZone.bossArena || {
        triggerX: 3310,
        lockMinX: 3264,
        lockMaxX: 3776,
        minX: 3264,
        minY: 0,
        maxX: 3776,
        maxY: SCREEN_HEIGHT,
        bounds: {
          minX: 3264,
          minY: 0,
          maxX: 3776,
          maxY: SCREEN_HEIGHT
        },
        centerX: 3520,
        centerY: 112,
        roseWindowX: 3520,
        roseWindowY: 78,
        bossSpawnX: 3588,
        bossSpawnY: 128,
        orbSpawnX: 3520,
        orbSpawnY: 136
      }),
      locked: false,
      roseWindowIntact: true,
      roseWindowShatterTimer: 0
    };

    this.build();
  }

  /**
   * Compiles the entire world from `zones_data.js` definitions.
   */
  build() {
    const grids = buildWorldTileGrids();
    this.widthTiles = grids.widthTiles;
    this.heightTiles = grids.heightTiles;
    this.pixelWidth = grids.pixelWidth;
    this.pixelHeight = grids.pixelHeight;
    this.width = this.pixelWidth;
    this.height = this.pixelHeight;
    this.fgGrid = grids.fgGrid;
    this.bgGrid = grids.bgGrid;
    this.collisionGrid = grids.collisionGrid;

    this._buildStairs();
    this._buildStamps();
    this._buildCandles();
    this._buildGimmicks();
    this._buildSecretRooms();
    this._buildCheckpoints();
    this._buildEnemySpawns();
  }

  /**
   * Resets all dynamic level elements (candles, bridges, breakable walls, secret rooms,
   * rose window, affine chamber rotation, and tile modifications) to their initial state.
   */
  reset() {
    this.time = 0;
    const grids = buildWorldTileGrids();
    this.fgGrid = grids.fgGrid;
    this.bgGrid = grids.bgGrid;
    this.collisionGrid = grids.collisionGrid;

    this.gimmicks.reset();

    for (let i = 0; i < this.candles.length; i++) {
      const c = this.candles[i];
      c.broken = false;
      c.destroyed = false;
      c.active = true;
      c.respawnTimer = 0;
    }

    for (let i = 0; i < this.secretRooms.length; i++) {
      const sr = this.secretRooms[i];
      sr.revealed = false;
      sr.revealAlpha = 1.0;
      sr.rewardsSpawned = false;
    }

    for (let i = 0; i < this.checkpoints.length; i++) {
      this.checkpoints[i].reached = i === 0;
    }
    this.activeCheckpointId = this.checkpoints.length > 0 ? this.checkpoints[0].id : null;

    this.affineState.active = false;
    this.affineState.angle = 0;
    this.affineState.angularVelocity = 0;
    this.affineState.scale = 1.0;
    this.affineState.blend = 0;
    this.affineState.time = 0;

    this.bossArena.locked = false;
    this.bossArena.roseWindowIntact = true;
    this.bossArena.roseWindowShatterTimer = 0;
  }

  // ==========================================================================
  // 1. INTERNAL LEVEL ELEMENT COMPILERS
  // ==========================================================================

  _buildStairs() {
    this.stairs = [];
    for (let z = 0; z < this.zones.length; z++) {
      const zone = this.zones[z];
      if (!Array.isArray(zone.stairs)) continue;

      for (let i = 0; i < zone.stairs.length; i++) {
        const s = zone.stairs[i];
        // Normalize endpoints so `bottom` is always the lower (larger Y) landing
        // and `top` is always the upper (smaller Y) landing.
        const p0IsBottom = s.y0 >= s.y1;
        const bottomX = p0IsBottom ? s.x0 : s.x1;
        const bottomY = p0IsBottom ? s.y0 : s.y1;
        const topX = p0IsBottom ? s.x1 : s.x0;
        const topY = p0IsBottom ? s.y1 : s.y0;

        const dx = topX - bottomX;
        const dy = topY - bottomY; // Negative (upward)
        const length = Math.hypot(dx, dy) || 1;
        const ascendDirX = dx >= 0 ? 1 : -1;

        this.stairs.push({
          id: s.id || `stair_${z}_${i}`,
          zoneId: zone.id,
          bottomX,
          bottomY,
          topX,
          topY,
          minX: Math.min(bottomX, topX),
          maxX: Math.max(bottomX, topX),
          minY: Math.min(bottomY, topY),
          maxY: Math.max(bottomY, topY),
          dx,
          dy,
          length,
          unitX: dx / length,
          unitY: dy / length,
          ascendDirX,
          steps: s.steps || Math.max(2, Math.round(Math.abs(dy) / 8))
        });
      }
    }
  }

  _buildStamps() {
    this.stamps = [];
    for (let z = 0; z < this.zones.length; z++) {
      const zone = this.zones[z];
      if (!Array.isArray(zone.stamps)) continue;
      for (let i = 0; i < zone.stamps.length; i++) {
        const st = zone.stamps[i];
        this.stamps.push({
          id: `${zone.id}_stamp_${i}`,
          zoneId: zone.id,
          stampKey: st.stampKey,
          x: st.x,
          y: st.y,
          layer: st.layer || 'BG'
        });
      }
    }
  }

  _buildCandles() {
    this.candles = [];
    for (let z = 0; z < this.zones.length; z++) {
      const zone = this.zones[z];
      if (!Array.isArray(zone.candles)) continue;

      for (let i = 0; i < zone.candles.length; i++) {
        const c = zone.candles[i];
        const isTall = c.type === 'TALL_CANDELABRA';
        const def = isTall ? PROP_DEFS.TALL_CANDELABRA : PROP_DEFS.WALL_SCONCE;
        const w = def ? def.width : isTall ? 24 : 16;
        const h = def ? def.height : isTall ? 40 : 24;

        this.candles.push({
          id: c.id || `candle_${z}_${i}`,
          zoneId: zone.id,
          type: isTall ? 'TALL_CANDELABRA' : 'WALL_SCONCE',
          x: c.x - w * 0.5,
          y: c.y,
          width: w,
          height: h,
          centerX: c.x,
          centerY: c.y + h * 0.35,
          drop: c.drop || 'SMALL_HEART',
          subweaponType: c.subweaponType || 'AXE',
          broken: false,
          destroyed: false,
          active: true,
          respawnTimer: 0,
          animOffset: (z * 7 + i * 3) * 0.19
        });
      }
    }
    this.props = this.candles;
  }

  _buildGimmicks() {
    this.gimmicks.clear();
    for (let z = 0; z < this.zones.length; z++) {
      const zone = this.zones[z];
      if (Array.isArray(zone.gimmicks)) {
        this.gimmicks.loadFromZoneData(zone.gimmicks);
      }
    }
  }

  _buildSecretRooms() {
    this.secretRooms = SECRET_ROOMS.map((sr) => ({
      ...sr,
      revealed: false,
      revealAlpha: 1.0,
      rewardsSpawned: false
    }));
  }

  _buildCheckpoints() {
    this.checkpoints = CHECKPOINTS.map((cp, idx) => ({
      ...cp,
      reached: idx === 0
    }));
    this.activeCheckpointId = this.checkpoints.length > 0 ? this.checkpoints[0].id : null;
  }

  _buildEnemySpawns() {
    this.enemySpawns = [];
    for (let z = 0; z < this.zones.length; z++) {
      const zone = this.zones[z];
      if (!Array.isArray(zone.enemies)) continue;
      for (let i = 0; i < zone.enemies.length; i++) {
        this.enemySpawns.push({
          ...zone.enemies[i],
          zoneId: zone.id
        });
      }
    }
  }

  // ==========================================================================
  // 2. TILE, COLLISION & SURFACE QUERIES
  // ==========================================================================

  /**
   * Converts world pixel coordinates `(wx, wy)` to integer tile indices `{ col, row }`.
   */
  worldToTile(wx, wy) {
    return {
      col: Math.floor(wx / this.tileSize),
      row: Math.floor(wy / this.tileSize)
    };
  }

  getFgTile(col, row) {
    if (col < 0 || col >= this.widthTiles || row < 0 || row >= this.heightTiles) {
      return 0;
    }
    return this.fgGrid[row][col];
  }

  getBgTile(col, row) {
    if (col < 0 || col >= this.widthTiles || row < 0 || row >= this.heightTiles) {
      return 0;
    }
    return this.bgGrid[row][col];
  }

  getCollisionTile(col, row) {
    if (col < 0 || col >= this.widthTiles) {
      return COLLISION_FLAGS.SOLID; // World left/right borders are solid
    }
    if (row < 0) {
      return COLLISION_FLAGS.NONE;
    }
    if (row >= this.heightTiles) {
      return COLLISION_FLAGS.SOLID; // Safety floor at bottom of 224p world
    }
    return this.collisionGrid[row][col];
  }

  /**
   * Returns the `COLLISION_FLAGS` bitmask at world pixel `(wx, wy)`.
   */
  getCollisionAtPixel(wx, wy) {
    const col = Math.floor(wx / this.tileSize);
    const row = Math.floor(wy / this.tileSize);
    return this.getCollisionTile(col, row);
  }

  /**
   * Returns true if world pixel `(wx, wy)` is inside a solid tile or an unbroken BreakableWall.
   */
  isSolidAtPixel(wx, wy) {
    const flags = this.getCollisionAtPixel(wx, wy);
    if ((flags & COLLISION_FLAGS.SOLID) !== 0) return true;

    const walls = this.gimmicks.breakableWalls;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (!w.broken && wx >= w.x && wx < w.x + w.width && wy >= w.y && wy < w.y + w.height) {
        return true;
      }
    }
    return false;
  }

  /**
   * Returns true if world pixel `(wx, wy)` is inside a one-way platform tile.
   */
  isOneWayAtPixel(wx, wy) {
    const flags = this.getCollisionAtPixel(wx, wy);
    return (flags & COLLISION_FLAGS.ONE_WAY) !== 0;
  }

  /**
   * Returns true if world pixel `(wx, wy)` is submerged in the Flooded Crypt water.
   */
  isWaterAtPixel(wx, wy) {
    const flags = this.getCollisionAtPixel(wx, wy);
    return (flags & COLLISION_FLAGS.WATER) !== 0;
  }

  /**
   * Returns true if world pixel `(wx, wy)` touches floor spikes.
   */
  isSpikeHazardAtPixel(wx, wy) {
    const flags = this.getCollisionAtPixel(wx, wy);
    return (flags & COLLISION_FLAGS.HAZARD_SPIKES) !== 0;
  }

  /**
   * Scans downward from `(wx, startY)` to find the Y coordinate of the first walkable
   * ground, one-way ledge, or active gimmick platform.
   */
  getGroundY(wx, startY = 80, maxSearchY = 220) {
    const col = Math.floor(wx / this.tileSize);
    const startRow = Math.max(0, Math.floor(startY / this.tileSize));
    const endRow = Math.min(this.heightTiles - 1, Math.floor(maxSearchY / this.tileSize));

    let bestY = this.pixelHeight - 16;

    // 1. Check static tile grid
    for (let r = startRow; r <= endRow; r++) {
      const flags = this.getCollisionTile(col, r);
      if ((flags & (COLLISION_FLAGS.SOLID | COLLISION_FLAGS.ONE_WAY)) !== 0) {
        bestY = r * this.tileSize;
        break;
      }
    }

    // 2. Check dynamic walkable gimmick platforms (chandeliers, bridges, moving stairs)
    const platforms = this.gimmicks.getWalkablePlatforms();
    for (let i = 0; i < platforms.length; i++) {
      const p = platforms[i];
      if (wx >= p.left && wx <= p.right && p.top >= startY - 8 && p.top < bestY) {
        bestY = p.top;
      }
    }

    return bestY;
  }

  // ==========================================================================
  // 3. ZONE, STAIRCASE, CANDLE & SECRET ROOM MANAGEMENT
  // ==========================================================================

  /**
   * Returns the zone definition containing `worldX`.
   */
  getZoneAt(worldX) {
    return getZoneAtWorldX(worldX);
  }

  /**
   * Returns the active sub-region metadata (if any) at `worldX` inside `zone`.
   */
  getSubRegionAt(worldX, zone = null) {
    const z = zone || this.getZoneAt(worldX);
    if (!z || !Array.isArray(z.subRegions)) return null;
    for (let i = 0; i < z.subRegions.length; i++) {
      const sub = z.subRegions[i];
      if (worldX >= sub.minX && worldX < sub.maxX) {
        return sub;
      }
    }
    return null;
  }

  /**
   * Finds a diagonal staircase whose bottom or top mount point is near `(footX, footY)`.
   *
   * @param {number} footX - Entity horizontal center X
   * @param {number} footY - Entity bottom foot Y
   * @param {number} inputAxisY - -1 if pressing Up, +1 if pressing Down
   */
  findStairMount(footX, footY, inputAxisY = 0) {
    if (inputAxisY === 0) return null;

    let bestStair = null;
    let bestDist = Infinity;

    for (let i = 0; i < this.stairs.length; i++) {
      const st = this.stairs[i];

      if (inputAxisY < 0) {
        // Pressing UP: mount near bottom landing OR mid-stair span
        const dBotX = Math.abs(footX - st.bottomX);
        const dBotY = Math.abs(footY - st.bottomY);
        if (dBotX <= 18 && dBotY <= 14) {
          const d = dBotX + dBotY;
          if (d < bestDist) {
            bestDist = d;
            bestStair = { stair: st, t: 0.05 };
          }
        } else if (footX >= st.minX - 6 && footX <= st.maxX + 6) {
          const t = clamp((footX - st.bottomX) / (st.dx || 1), 0, 1);
          const stairY = lerp(st.bottomY, st.topY, t);
          if (Math.abs(footY - stairY) <= 14 && t < 0.95) {
            const d = Math.abs(footY - stairY);
            if (d < bestDist) {
              bestDist = d;
              bestStair = { stair: st, t };
            }
          }
        }
      } else if (inputAxisY > 0) {
        // Pressing DOWN: mount near top landing
        const dTopX = Math.abs(footX - st.topX);
        const dTopY = Math.abs(footY - st.topY);
        if (dTopX <= 18 && dTopY <= 14) {
          const d = dTopX + dTopY;
          if (d < bestDist) {
            bestDist = d;
            bestStair = { stair: st, t: 0.95 };
          }
        }
      }
    }

    return bestStair;
  }

  /**
   * Evaluates world foot coordinates `{ x, y }` along a staircase at normalized progress `t` [0..1]
   * (`t = 0` is bottom landing, `t = 1` is top landing).
   */
  getStairPositionAtT(stair, t) {
    const clampedT = clamp(t, 0, 1);
    return {
      x: lerp(stair.bottomX, stair.topX, clampedT),
      y: lerp(stair.bottomY, stair.topY, clampedT)
    };
  }

  /**
   * Tests a weapon segment `(x1, y1) -> (x2, y2)` or AABB against all active candles
   * and candelabras. Breaks hit candles and spawns their pickup drops!
   */
  checkWeaponHitCandles(x1, y1, x2, y2, particles = null, audio = null, pickups = null) {
    let brokenCount = 0;

    for (let i = 0; i < this.candles.length; i++) {
      const c = this.candles[i];
      if (c.broken || !c.active) continue;

      if (segmentIntersectsAABB(x1, y1, x2, y2, c.x - 2, c.y - 2, c.width + 4, c.height + 4)) {
        this.damageCandle(c, particles, audio, pickups);
        brokenCount++;
      }
    }

    return brokenCount;
  }

  /**
   * Snuffs/breaks a single candle or candelabra and spawns its item drop.
   */
  damageCandle(candle, particles = null, audio = null, pickups = null) {
    if (!candle || candle.broken) return false;

    candle.broken = true;
    candle.destroyed = true;
    candle.active = false;
    candle.respawnTimer = 18.0; // Respawns after 18s so player never runs out of hearts

    const isTall = candle.type === 'TALL_CANDELABRA';
    if (particles) {
      particles.spawnCandleBreak(candle.centerX, candle.centerY, isTall);
    }
    if (audio) {
      audio.playSfx('CANDLE_BREAK', candle.centerX);
    }
    if (pickups && typeof pickups.spawnFromCandle === 'function') {
      pickups.spawnFromCandle(candle);
    } else if (pickups && typeof pickups.spawn === 'function') {
      pickups.spawn({
        type: candle.drop || 'SMALL_HEART',
        subweaponType: candle.subweaponType || 'AXE',
        x: candle.centerX,
        y: candle.centerY,
        vy: -95
      });
    }

    return true;
  }

  /**
   * Called by `BreakableWall` when shattered to clear any underlying solid secret-wall
   * tiles and reveal the linked Secret Room.
   */
  clearSecretWallRegion(x, y, width, height, secretRoomId = null, pickups = null) {
    const c0 = Math.floor(x / this.tileSize);
    const c1 = Math.floor((x + width - 1) / this.tileSize);
    const r0 = Math.floor(y / this.tileSize);
    const r1 = Math.floor((y + height - 1) / this.tileSize);

    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (r >= 0 && r < this.heightTiles && c >= 0 && c < this.widthTiles) {
          this.fgGrid[r][c] = 0;
          this.collisionGrid[r][c] = COLLISION_FLAGS.NONE;
        }
      }
    }

    if (secretRoomId) {
      for (let i = 0; i < this.secretRooms.length; i++) {
        const sr = this.secretRooms[i];
        if (sr.id === secretRoomId) {
          sr.revealed = true;
          if (!sr.rewardsSpawned && pickups && Array.isArray(sr.rewards)) {
            sr.rewardsSpawned = true;
            for (let rIdx = 0; rIdx < sr.rewards.length; rIdx++) {
              const rw = sr.rewards[rIdx];
              if (typeof pickups.spawn === 'function') {
                pickups.spawn({
                  type: rw.type,
                  subweaponType: rw.subweaponType,
                  x: rw.x,
                  y: rw.y,
                  vy: -80
                });
              }
            }
          }
        }
      }
    }
  }

  /**
   * Shatters the giant Cathedral Stained-Glass Rose Window during Boss Malakor's entrance.
   */
  shatterRoseWindow(particles = null, audio = null, camera = null) {
    if (!this.bossArena.roseWindowIntact) return;
    this.bossArena.roseWindowIntact = false;
    this.bossArena.roseWindowShatterTimer = 1.0;

    if (particles) {
      particles.spawnStainedGlassShatter(
        this.bossArena.roseWindowX,
        this.bossArena.roseWindowY,
        88,
        88,
        -1,
        48
      );
    }
    if (audio) {
      audio.playSfx('GLASS_SHATTER', this.bossArena.roseWindowX);
    }
    if (camera) {
      camera.addShake(7.5, 0.55);
    }
  }

  /**
   * Returns true if world coordinate `(wx, wy)` is inside the active Affine Rotating Chamber.
   */
  isInsideAffineChamber(wx, wy = 112) {
    const cfg = this.affineConfig;
    return wx >= cfg.activeMinX && wx <= cfg.activeMaxX;
  }

  // ==========================================================================
  // 4. PER-FRAME WORLD, GIMMICK & AFFINE CHAMBER UPDATE
  // ==========================================================================

  /**
   * Updates active zone tracking, checkpoints, gimmicks, candle respawns,
   * secret room mask fades, and the Affine Rotating Chamber transformation.
   */
  update(
    dt = 1 / 60,
    hunter = null,
    particles = null,
    audio = null,
    camera = null,
    pickups = null
  ) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.time += clampedDt;

    // 1. Update Active Zone, Sub-Region & Checkpoints based on Hunter position
    if (hunter && hunter.active !== false) {
      const hx = hunter.centerX !== undefined ? hunter.centerX : hunter.x + 7;
      const hy = hunter.centerY !== undefined ? hunter.centerY : hunter.y + 17;

      const newZone = this.getZoneAt(hx);
      if (newZone && newZone.id !== this.currentZone.id) {
        this.currentZone = newZone;
      }
      this.currentSubRegion = this.getSubRegionAt(hx, this.currentZone);

      // Checkpoints activation
      for (let i = 0; i < this.checkpoints.length; i++) {
        const cp = this.checkpoints[i];
        if (!cp.reached && hx >= cp.x - 16) {
          cp.reached = true;
          this.activeCheckpointId = cp.id;
        }
      }

      // Reveal secret room if Hunter steps inside its bounds
      for (let i = 0; i < this.secretRooms.length; i++) {
        const sr = this.secretRooms[i];
        if (
          !sr.revealed &&
          aabbOverlap(
            hunter.x,
            hunter.y,
            hunter.width || 14,
            hunter.height || 34,
            sr.bounds.x,
            sr.bounds.y,
            sr.bounds.width,
            sr.bounds.height
          )
        ) {
          sr.revealed = true;
        }
        if (sr.revealed && !sr.rewardsSpawned && pickups && Array.isArray(sr.rewards)) {
          sr.rewardsSpawned = true;
          for (let rIdx = 0; rIdx < sr.rewards.length; rIdx++) {
            const rw = sr.rewards[rIdx];
            if (typeof pickups.spawn === 'function') {
              pickups.spawn({
                type: rw.type,
                subweaponType: rw.subweaponType,
                x: rw.x,
                y: rw.y,
                vy: -90
              });
            }
          }
        }
      }

      // 2. Update Zone 3A Affine Rotating Chamber state
      const inChamber = this.isInsideAffineChamber(hx, hy);
      if (inChamber) {
        this.affineState.active = true;
        this.affineState.blend = clamp(this.affineState.blend + clampedDt * 2.2, 0, 1);
        this.affineState.time += clampedDt;

        const prevAngle = this.affineState.angle;
        const rawAngle =
          Math.sin(this.affineState.time * this.affineConfig.rotationSpeed) *
          this.affineConfig.maxAngle *
          this.affineState.blend;
        this.affineState.angle = rawAngle;
        this.affineState.angularVelocity = (rawAngle - prevAngle) / clampedDt;

        const scaleWave = (Math.cos(this.affineState.time * 0.7) + 1) * 0.5;
        this.affineState.scale = lerp(
          1.0,
          lerp(this.affineConfig.minScale, this.affineConfig.maxScale, scaleWave),
          this.affineState.blend
        );
      } else {
        this.affineState.blend = clamp(this.affineState.blend - clampedDt * 3.0, 0, 1);
        if (this.affineState.blend <= 0.001) {
          this.affineState.active = false;
          this.affineState.angle = 0;
          this.affineState.angularVelocity = 0;
          this.affineState.scale = 1.0;
        } else {
          this.affineState.angle *= 0.9;
          this.affineState.scale = lerp(1.0, this.affineState.scale, this.affineState.blend);
        }
      }
    }

    // 3. Update Secret Room Mask Fades
    for (let i = 0; i < this.secretRooms.length; i++) {
      const sr = this.secretRooms[i];
      if (sr.revealed && sr.revealAlpha > 0) {
        sr.revealAlpha = Math.max(0, sr.revealAlpha - clampedDt * 2.8);
      }
    }

    // 4. Update Candle Respawn Timers
    for (let i = 0; i < this.candles.length; i++) {
      const c = this.candles[i];
      if (c.broken && c.respawnTimer > 0) {
        c.respawnTimer -= clampedDt;
        if (c.respawnTimer <= 0) {
          c.broken = false;
          c.destroyed = false;
          c.active = true;
        }
      }
    }

    // 5. Update Interactive Level Gimmicks
    this.gimmicks.update(clampedDt, hunter, particles, audio, camera);
  }

  getActiveCheckpoint() {
    for (let i = this.checkpoints.length - 1; i >= 0; i--) {
      if (this.checkpoints[i].id === this.activeCheckpointId) {
        return this.checkpoints[i];
      }
    }
    return this.checkpoints[0];
  }

  // ==========================================================================
  // 5. 16-BIT PIXEL TILEMAP, STAMP, CANDLE & SECRET MASK RENDERERS
  // ==========================================================================

  /**
   * Renders background masonry tiles, architectural stamps, and the Sanctum Rose Window.
   */
  renderBackgroundTilesAndStamps(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || !atlas) return;

    const camX = camera.x;
    const camY = camera.y;
    const viewW = camera.viewWidth;

    const colStart = Math.max(0, Math.floor((camX - 32) / this.tileSize));
    const colEnd = Math.min(
      this.widthTiles - 1,
      Math.ceil((camX + viewW + 32) / this.tileSize)
    );

    // 1. Background 16x16 Architectural Tiles
    for (let r = 0; r < this.heightTiles; r++) {
      const sy = r * this.tileSize - camY;
      for (let c = colStart; c <= colEnd; c++) {
        const tileId = this.bgGrid[r][c];
        if (tileId === 0) continue;

        const spr = atlas.getTileSurface(tileId, time);
        if (spr && spr.canvas) {
          ctx.drawImage(spr.canvas, c * this.tileSize - camX, sy);
        }
      }
    }

    // 2. Handcrafted Multi-Tile Gothic Architectural Stamps (Lancet Windows, Statues, Trees, Gears)
    for (let i = 0; i < this.stamps.length; i++) {
      const st = this.stamps[i];
      if (st.layer !== 'BG') continue;

      const spr = atlas.getStamp(st.stampKey);
      if (!spr || !spr.canvas) continue;

      if (!camera.isVisible(st.x, st.y, spr.width, spr.height, 48)) continue;
      ctx.drawImage(spr.canvas, Math.round(st.x - camX), Math.round(st.y - camY));
    }

    // 3. Sanctum Cathedral Stained-Glass Rose Window (Intact vs. Shattered Frame)
    this.renderRoseWindow(ctx, camera, atlas, time);
  }

  /**
   * Renders the giant Cathedral Stained-Glass Rose Window in Zone 4 (Sanctum of the Seraph).
   */
  renderRoseWindow(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || !atlas || !atlas.boss) return;

    const rx = this.bossArena.roseWindowX;
    const ry = this.bossArena.roseWindowY;
    if (!camera.isVisible(rx - 56, ry - 56, 112, 112, 48)) return;

    const sx = Math.round(rx - camera.x);
    const sy = Math.round(ry - camera.y);

    const winSpr = this.bossArena.roseWindowIntact
      ? atlas.boss.roseWindow && atlas.boss.roseWindow.intact
      : atlas.boss.roseWindow && atlas.boss.roseWindow.shattered;

    if (winSpr && winSpr.canvas) {
      ctx.drawImage(
        winSpr.canvas,
        Math.round(sx - winSpr.width * 0.5),
        Math.round(sy - winSpr.height * 0.5)
      );
    }
  }

  /**
   * Renders foreground solid/one-way tiles, diagonal stairs, animated crypt water,
   * and destructible secret room overlays.
   */
  renderForegroundTiles(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || !atlas) return;

    const camX = camera.x;
    const camY = camera.y;
    const viewW = camera.viewWidth;

    const colStart = Math.max(0, Math.floor((camX - 32) / this.tileSize));
    const colEnd = Math.min(
      this.widthTiles - 1,
      Math.ceil((camX + viewW + 32) / this.tileSize)
    );

    // 1. Foreground 16x16 Tiles (including animated water surface)
    for (let r = 0; r < this.heightTiles; r++) {
      const sy = r * this.tileSize - camY;
      for (let c = colStart; c <= colEnd; c++) {
        const tileId = this.fgGrid[r][c];
        if (tileId === 0) continue;

        const spr = atlas.getTileSurface(tileId, time);
        if (spr && spr.canvas) {
          ctx.drawImage(spr.canvas, c * this.tileSize - camX, sy);
        }
      }
    }

    // 2. Render Crisp Stepped Diagonal Gothic Staircases
    this._renderDiagonalStaircases(ctx, camera);

    // 3. Render Secret Room False-Masonry Masks (fade out smoothly when revealed)
    this.renderSecretRoomMasks(ctx, camera, atlas, time);
  }

  _renderDiagonalStaircases(ctx, camera) {
    const tilePal = PALETTES.TILES;
    const camX = camera.x;
    const camY = camera.y;

    for (let i = 0; i < this.stairs.length; i++) {
      const st = this.stairs[i];
      if (!camera.isVisible(st.minX - 16, st.minY - 16, st.maxX - st.minX + 32, st.maxY - st.minY + 32)) {
        continue;
      }

      const steps = st.steps;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const wx = lerp(st.bottomX, st.topX, t);
        const wy = lerp(st.bottomY, st.topY, t);
        const sx = Math.round(wx - camX) - 6;
        const sy = Math.round(wy - camY);

        // Chiseled 16-bit stone stair tread with dark shadow underside and specular bevel
        ctx.fillStyle = PALETTES.VOID_BLACK;
        ctx.fillRect(sx - 1, sy, 14, 6);
        ctx.fillStyle = tilePal.stoneDark;
        ctx.fillRect(sx, sy + 2, 12, 3);
        ctx.fillStyle = tilePal.stoneLight;
        ctx.fillRect(sx, sy, 12, 2);
        ctx.fillStyle = tilePal.stoneSpecular;
        ctx.fillRect(sx + 1, sy, 10, 1);
      }
    }
  }

  /**
   * Renders flickering Wall Sconces and Tall Cathedral Candelabras.
   */
  renderCandles(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || !atlas) return;

    const camX = camera.x;
    const camY = camera.y;

    for (let i = 0; i < this.candles.length; i++) {
      const c = this.candles[i];
      if (c.broken || !c.active) continue;
      if (!camera.isVisible(c.x, c.y, c.width, c.height, 24)) continue;

      const spr = atlas.getPropFrame(c.type, time + c.animOffset);
      const sx = Math.round(c.x - camX);
      const sy = Math.round(c.y - camY);

      if (spr && spr.canvas) {
        ctx.drawImage(spr.canvas, sx, sy);
      } else {
        ctx.fillStyle = PALETTES.PROPS.flameMid;
        ctx.fillRect(sx + 4, sy + 2, 4, 6);
      }
    }
  }

  /**
   * Renders secret room cover masks that dissolve when the Hunter breaks the false wall.
   */
  renderSecretRoomMasks(ctx, camera, atlas, time = this.time) {
    if (!ctx || !camera || !atlas) return;

    const camX = camera.x;
    const camY = camera.y;

    ctx.save();
    for (let i = 0; i < this.secretRooms.length; i++) {
      const sr = this.secretRooms[i];
      if (sr.revealAlpha <= 0.02) continue;

      const b = sr.bounds;
      if (!camera.isVisible(b.x, b.y, b.width, b.height, 16)) continue;

      ctx.globalAlpha = clamp(sr.revealAlpha, 0, 1);
      const blockSpr = atlas.getPropFrame('BREAKABLE_BLOCK', time, 0);

      for (let py = b.y; py < b.y + b.height; py += 16) {
        for (let px = b.x; px < b.x + b.width; px += 16) {
          const sx = Math.round(px - camX);
          const sy = Math.round(py - camY);
          if (blockSpr && blockSpr.canvas) {
            ctx.drawImage(blockSpr.canvas, sx, sy);
          } else {
            ctx.fillStyle = PALETTES.TILES.stoneMid;
            ctx.fillRect(sx, sy, 16, 16);
          }
        }
      }
    }
    ctx.restore();
  }
}