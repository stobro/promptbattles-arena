/**
 * 16-bit Gothic Platformer Physics & Collision Solver.
 *
 * Handles deterministic 60Hz movement and collision resolution for the Hunter,
 * Undead/Castle Enemies, and Item Pickups:
 *   - Solid ashlar tiles, world/arena boundaries, and unbroken Breakable False Walls
 *   - One-way gothic ledges and drop-through mechanics
 *   - Diagonal Gothic Staircase mounting, climbing, descending, and dismounting
 *   - Rideable Moving Platforms (`SwingingChandelier`, `CrumblingBridge`, `MovingStaircase`)
 *     with exact carry displacement (`dx, dy`) and landing weight response
 *   - Subterranean Flooded Crypt water buoyancy, splash triggers, and drag
 *   - Retro 16-bit Affine Rotating Chamber footing stabilization & slope drift
 *   - Spike pit & Ceiling Spike Trap hazard detection.
 */

import {
  GRAVITY,
  TERMINAL_VELOCITY,
  WATER_GRAVITY_MULT,
  TILE_SIZE,
  SCREEN_HEIGHT,
  COLLISION_FLAGS,
  HUNTER_CONFIG
} from '../data/constants.js';
import { clamp, lerp, aabbOverlap } from '../utils/math.js';

const EPSILON = 0.001;
const ONE_WAY_SNAP_TOLERANCE = 7;
const STEP_UP_HEIGHT = 6; // Allows smooth traversal over minor 16-bit step lips

export class PhysicsSystem {
  constructor() {
    this.gravity = GRAVITY;
    this.terminalVelocity = TERMINAL_VELOCITY;
    this.waterGravityMult = WATER_GRAVITY_MULT;
  }

  // ==========================================================================
  // 1. DIAGONAL GOTHIC STAIRCASE SOLVER
  // ==========================================================================

  /**
   * Attempts to mount an entity (the Hunter) onto a nearby diagonal staircase
   * when pressing Up or Down.
   */
  tryMountStairs(entity, level, inputAxisY = 0) {
    if (!entity || !level || inputAxisY === 0 || entity.onStairs) return false;

    const footX = entity.x + entity.width * 0.5;
    const footY = entity.y + entity.height;

    const match = level.findStairMount(footX, footY, inputAxisY);
    if (!match || !match.stair) return false;

    entity.onStairs = true;
    entity.activeStair = match.stair;
    entity.stairT = match.t;
    entity.vx = 0;
    entity.vy = 0;
    entity.grounded = true;
    entity.crouching = false;

    const pos = level.getStairPositionAtT(match.stair, match.t);
    entity.x = pos.x - entity.width * 0.5;
    entity.y = pos.y - entity.height;
    this._syncEntityCenters(entity);
    return true;
  }

  /**
   * Advances an entity along its active diagonal staircase spline.
   * Automatically dismounts onto the top or bottom landing when reaching either end.
   */
  updateEntityOnStairs(entity, dt, level, moveIntent = 0) {
    if (!entity || !entity.onStairs || !entity.activeStair || !level) {
      if (entity) entity.onStairs = false;
      return;
    }

    const stair = entity.activeStair;
    const speed = entity.stairSpeed || HUNTER_CONFIG.stairSpeed || 54;

    entity.prevX = entity.x;
    entity.prevY = entity.y;

    // `moveIntent`: +1 = ascend toward top landing (`t -> 1`), -1 = descend toward bottom (`t -> 0`)
    if (Math.abs(moveIntent) > 0.01) {
      const deltaT = ((moveIntent * speed) / Math.max(16, stair.length)) * dt;
      entity.stairT += deltaT;
      entity.facing = moveIntent > 0 ? stair.ascendDirX : -stair.ascendDirX;
    }

    // Check top or bottom landing dismount
    if (entity.stairT >= 1.0) {
      const topPos = level.getStairPositionAtT(stair, 1.0);
      entity.x = topPos.x - entity.width * 0.5 + stair.ascendDirX * 3;
      entity.y = topPos.y - entity.height;
      entity.onStairs = false;
      entity.activeStair = null;
      entity.grounded = true;
      entity.vx = 0;
      entity.vy = 0;
      this._syncEntityCenters(entity);
      return;
    }

    if (entity.stairT <= 0.0) {
      const botPos = level.getStairPositionAtT(stair, 0.0);
      entity.x = botPos.x - entity.width * 0.5 - stair.ascendDirX * 3;
      entity.y = botPos.y - entity.height;
      entity.onStairs = false;
      entity.activeStair = null;
      entity.grounded = true;
      entity.vx = 0;
      entity.vy = 0;
      this._syncEntityCenters(entity);
      return;
    }

    const pos = level.getStairPositionAtT(stair, entity.stairT);
    entity.x = pos.x - entity.width * 0.5;
    entity.y = pos.y - entity.height;
    entity.vx = (entity.x - entity.prevX) / Math.max(0.001, dt);
    entity.vy = (entity.y - entity.prevY) / Math.max(0.001, dt);
    entity.grounded = true;
    this._syncEntityCenters(entity);
  }

  // ==========================================================================
  // 2. MAIN ENTITY PHYSICS & COLLISION STEP
  // ==========================================================================

  /**
   * Advances an entity's position, gravity, water buoyancy, platform riding,
   * and world/gimmick collisions for one fixed 60Hz frame.
   *
   * @param {object} entity - Entity with `{ x, y, vx, vy, width, height, grounded, ... }`
   * @param {number} dt - Frame delta time in seconds
   * @param {WorldLevel} level - Active `WorldLevel` instance
   * @param {object} options - `{ applyGravity, ignoreOneWay, dropThrough, isHunter, particles, audio, camera }`
   */
  stepEntity(entity, dt = 1 / 60, level = null, options = {}) {
    if (!entity || !level) return;
    const clampedDt = clamp(dt, 0.001, 0.05);

    // If entity is climbing stairs or swinging on a grapple ring, specialized solvers handle position
    if (entity.onStairs && entity.activeStair) {
      return;
    }
    if (entity.isGrappling) {
      this._syncEntityCenters(entity);
      return;
    }

    entity.prevX = entity.x;
    entity.prevY = entity.y;
    const prevBottom = entity.y + entity.height;
    const wasGrounded = Boolean(entity.grounded);
    const wasInWater = Boolean(entity.inWater);

    entity.collideLeft = false;
    entity.collideRight = false;
    entity.collideCeiling = false;
    entity.justLanded = false;

    // 1. Apply Rideable Platform Carry Displacement (`SwingingChandelier`, `MovingStaircase`, etc.)
    if (wasGrounded && entity.ridingPlatform) {
      const plat = entity.ridingPlatform;
      if (plat.dx) entity.x += plat.dx;
      if (plat.dy) entity.y += plat.dy;
      entity.platformVx = plat.vx || 0;
      entity.platformVy = plat.vy || 0;
    } else {
      entity.platformVx = 0;
      entity.platformVy = 0;
    }

    // 2. Apply Affine Rotating Chamber Footing Stabilization (Zone 3A)
    if (
      options.isHunter &&
      level.affineState &&
      level.affineState.active &&
      wasGrounded
    ) {
      // Gentle physical slope push from the rotating chamber's tilt while keeping firm footing
      const slopePush = Math.sin(level.affineState.angle) * 28;
      entity.x += slopePush * clampedDt;
    }

    // 3. Check Subterranean Flooded Crypt Water Submersion
    const footCenterX = entity.x + entity.width * 0.5;
    const footSampleY = entity.y + entity.height - 4;
    const nowInWater = level.isWaterAtPixel(footCenterX, footSampleY);
    entity.inWater = nowInWater;
    entity.justEnteredWater = !wasInWater && nowInWater;
    entity.justExitedWater = wasInWater && !nowInWater;

    if ((entity.justEnteredWater || entity.justExitedWater) && options.particles) {
      options.particles.spawnWaterSplash(
        footCenterX,
        entity.y + entity.height - 2,
        entity.justEnteredWater ? 1.0 : 0.7
      );
      if (options.audio && entity.justEnteredWater) {
        options.audio.playSfx('WATER_SPLASH', footCenterX);
      }
    }

    // 4. Apply Gravity & Terminal Velocity
    const applyGravity = options.applyGravity !== undefined ? options.applyGravity : !entity.noGravity;
    if (applyGravity) {
      const gravScale =
        (entity.gravityScale !== undefined ? entity.gravityScale : 1.0) *
        (nowInWater ? this.waterGravityMult : 1.0);
      entity.vy += this.gravity * gravScale * clampedDt;

      const maxFall = nowInWater ? this.terminalVelocity * 0.68 : this.terminalVelocity;
      if (entity.vy > maxFall) {
        entity.vy = maxFall;
      }
    }

    // 5. Horizontal Integration & Solid Wall / Arena Lock Resolution
    const waterHorizScale = nowInWater ? 0.84 : 1.0;
    const deltaX = entity.vx * waterHorizScale * clampedDt;
    entity.x += deltaX;
    this._resolveHorizontalCollisions(entity, level, wasGrounded);

    // Clamp to Boss Arena Lock Bounds if Boss Fight is active
    if (options.isHunter && level.bossArena && level.bossArena.locked) {
      if (entity.x < level.bossArena.lockMinX) {
        entity.x = level.bossArena.lockMinX;
        entity.vx = Math.max(0, entity.vx);
        entity.collideLeft = true;
      } else if (entity.x + entity.width > level.bossArena.lockMaxX) {
        entity.x = level.bossArena.lockMaxX - entity.width;
        entity.vx = Math.min(0, entity.vx);
        entity.collideRight = true;
      }
    }

    // Clamp to global world X bounds
    if (entity.x < 4) {
      entity.x = 4;
      entity.vx = Math.max(0, entity.vx);
      entity.collideLeft = true;
    } else if (entity.x + entity.width > level.pixelWidth - 4) {
      entity.x = level.pixelWidth - 4 - entity.width;
      entity.vx = Math.min(0, entity.vx);
      entity.collideRight = true;
    }

    // 6. Vertical Integration & Floor / One-Way / Rideable Platform Resolution
    const impactVy = entity.vy;
    const deltaY = entity.vy * clampedDt;
    entity.y += deltaY;
    entity.grounded = false;
    entity.ridingPlatform = null;

    const ignoreOneWay =
      Boolean(options.ignoreOneWay) ||
      Boolean(options.dropThrough) ||
      (entity.dropThroughTimer !== undefined && entity.dropThroughTimer > 0);

    this._resolveVerticalCollisions(entity, level, prevBottom, ignoreOneWay, impactVy, options);

    // 7. Detect Landing Event & Trigger Dust/Audio
    if (!wasGrounded && entity.grounded) {
      entity.justLanded = true;
      entity.lastImpactVy = impactVy;

      if (options.isHunter && impactVy > 95) {
        if (options.particles && !entity.inWater) {
          options.particles.spawnLandingDust(entity.x + entity.width * 0.5, entity.y + entity.height);
        }
        if (options.audio && !entity.inWater) {
          options.audio.playSfx('HUNTER_LAND', entity.x + entity.width * 0.5);
        }
      }
    }

    // 8. Safety Recovery if an entity ever slips below the bottom of the 224p screen
    if (entity.y + entity.height > SCREEN_HEIGHT - 2) {
      entity.y = SCREEN_HEIGHT - 16 - entity.height;
      entity.vy = 0;
      entity.grounded = true;
    }

    this._syncEntityCenters(entity);
  }

  /**
   * Alias for `stepEntity` so callers using `physics.updateEntity(...)` work seamlessly.
   */
  updateEntity(entity, dt, level, options = {}) {
    this.stepEntity(entity, dt, level, options);
  }

  // ==========================================================================
  // 3. HORIZONTAL & VERTICAL COLLISION SOLVERS
  // ==========================================================================

  _resolveHorizontalCollisions(entity, level, wasGrounded = false) {
    const tileSize = level.tileSize;
    const topRow = Math.max(0, Math.floor((entity.y + 2) / tileSize));
    const botRow = Math.min(
      level.heightTiles - 1,
      Math.floor((entity.y + entity.height - 2) / tileSize)
    );

    // A. Moving Right
    if (entity.x > entity.prevX) {
      const rightCol = Math.floor((entity.x + entity.width - EPSILON) / tileSize);
      for (let r = topRow; r <= botRow; r++) {
        const flags = level.getCollisionTile(rightCol, r);
        if ((flags & COLLISION_FLAGS.SOLID) !== 0) {
          const tileTop = r * tileSize;
          // Auto step-up over a low 16-bit curb/step if only the bottom row is blocked
          if (
            wasGrounded &&
            r === botRow &&
            entity.y + entity.height - tileTop <= STEP_UP_HEIGHT &&
            !this._isBoxBlockedBySolid(entity.x, tileTop - entity.height, entity.width, entity.height, level)
          ) {
            entity.y = tileTop - entity.height;
            break;
          }
          entity.x = rightCol * tileSize - entity.width;
          entity.vx = 0;
          entity.collideRight = true;
          break;
        }
      }
    }
    // B. Moving Left
    else if (entity.x < entity.prevX) {
      const leftCol = Math.floor(entity.x / tileSize);
      for (let r = topRow; r <= botRow; r++) {
        const flags = level.getCollisionTile(leftCol, r);
        if ((flags & COLLISION_FLAGS.SOLID) !== 0) {
          const tileTop = r * tileSize;
          if (
            wasGrounded &&
            r === botRow &&
            entity.y + entity.height - tileTop <= STEP_UP_HEIGHT &&
            !this._isBoxBlockedBySolid(entity.x, tileTop - entity.height, entity.width, entity.height, level)
          ) {
            entity.y = tileTop - entity.height;
            break;
          }
          entity.x = (leftCol + 1) * tileSize;
          entity.vx = 0;
          entity.collideLeft = true;
          break;
        }
      }
    }

    // C. Solid Unbroken Breakable Walls (`GimmickManager`)
    const wall = level.gimmicks.findOverlappingBreakableWall(
      entity.x,
      entity.y + 1,
      entity.width,
      entity.height - 2
    );
    if (wall) {
      if (entity.x + entity.width * 0.5 < wall.centerX) {
        entity.x = wall.x - entity.width;
        entity.vx = Math.min(0, entity.vx);
        entity.collideRight = true;
      } else {
        entity.x = wall.x + wall.width;
        entity.vx = Math.max(0, entity.vx);
        entity.collideLeft = true;
      }
    }
  }

  _resolveVerticalCollisions(entity, level, prevBottom, ignoreOneWay, impactVy, options = {}) {
    const tileSize = level.tileSize;
    const leftCol = Math.max(0, Math.floor((entity.x + 1) / tileSize));
    const rightCol = Math.min(
      level.widthTiles - 1,
      Math.floor((entity.x + entity.width - 1 - EPSILON) / tileSize)
    );

    // A. Moving Upward (Ceiling Check)
    if (entity.vy < 0) {
      const topRow = Math.floor(entity.y / tileSize);
      if (topRow >= 0 && topRow < level.heightTiles) {
        for (let c = leftCol; c <= rightCol; c++) {
          const flags = level.getCollisionTile(c, topRow);
          if ((flags & COLLISION_FLAGS.SOLID) !== 0) {
            entity.y = (topRow + 1) * tileSize;
            entity.vy = 0;
            entity.collideCeiling = true;
            break;
          }
        }
      }
      return;
    }

    // B. Moving Downward or Standing (Floor, One-Way Ledge & Rideable Platform Check)
    const currBottom = entity.y + entity.height;
    let bestFloorY = Infinity;
    let landedPlatform = null;

    // 1. Static Solid & One-Way Tiles
    const startRow = Math.max(0, Math.floor((prevBottom - 2) / tileSize));
    const endRow = Math.min(level.heightTiles - 1, Math.floor((currBottom + 2) / tileSize));

    for (let r = startRow; r <= endRow; r++) {
      const tileTop = r * tileSize;
      for (let c = leftCol; c <= rightCol; c++) {
        const flags = level.getCollisionTile(c, r);
        if ((flags & COLLISION_FLAGS.SOLID) !== 0) {
          if (prevBottom <= tileTop + 10 && currBottom >= tileTop && tileTop < bestFloorY) {
            bestFloorY = tileTop;
          }
        } else if (!ignoreOneWay && (flags & COLLISION_FLAGS.ONE_WAY) !== 0) {
          if (
            prevBottom <= tileTop + ONE_WAY_SNAP_TOLERANCE &&
            currBottom >= tileTop &&
            tileTop < bestFloorY
          ) {
            bestFloorY = tileTop;
          }
        }
      }
    }

    // 2. Dynamic Walkable Gimmick Platforms (`SwingingChandelier`, `CrumblingBridge`, `MovingStaircase`)
    if (!ignoreOneWay && level.gimmicks) {
      const platforms = level.gimmicks.getWalkablePlatforms();
      const ex0 = entity.x + 1;
      const ex1 = entity.x + entity.width - 1;

      for (let i = 0; i < platforms.length; i++) {
        const p = platforms[i];
        if (ex1 < p.left || ex0 > p.right) continue;

        const prevPlatTop = p.prevTop !== undefined ? p.prevTop : p.top;
        if (
          prevBottom <= prevPlatTop + ONE_WAY_SNAP_TOLERANCE + Math.abs(p.dy || 0) &&
          currBottom >= p.top - 3 &&
          p.top < bestFloorY
        ) {
          bestFloorY = p.top;
          landedPlatform = p;
        }
      }
    }

    // 3. Snap to the highest valid supporting surface
    if (bestFloorY < Infinity) {
      const wasRiding = entity.ridingPlatform;
      entity.y = bestFloorY - entity.height;
      entity.vy = 0;
      entity.grounded = true;
      entity.ridingPlatform = landedPlatform;

      // Notify Swinging Chandelier when an entity lands on it for realistic chain dip
      if (
        landedPlatform &&
        !wasRiding &&
        landedPlatform.owner &&
        typeof landedPlatform.owner.onEntityLand === 'function' &&
        impactVy > 40
      ) {
        landedPlatform.owner.onEntityLand(impactVy, options.audio || null);
      }
    }
  }

  _isBoxBlockedBySolid(x, y, width, height, level) {
    const tileSize = level.tileSize;
    const c0 = Math.max(0, Math.floor((x + 1) / tileSize));
    const c1 = Math.min(level.widthTiles - 1, Math.floor((x + width - 1) / tileSize));
    const r0 = Math.max(0, Math.floor((y + 1) / tileSize));
    const r1 = Math.min(level.heightTiles - 1, Math.floor((y + height - 1) / tileSize));

    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if ((level.getCollisionTile(c, r) & COLLISION_FLAGS.SOLID) !== 0) {
          return true;
        }
      }
    }
    return false;
  }

  _syncEntityCenters(entity) {
    entity.centerX = entity.x + (entity.width || 0) * 0.5;
    entity.centerY = entity.y + (entity.height || 0) * 0.5;
  }

  // ==========================================================================
  // 4. ENVIRONMENTAL HAZARD QUERIES (SPIKE PITS & CEILING SPIKE TRAPS)
  // ==========================================================================

  /**
   * Checks if `entity` is touching floor spikes or an active `CeilingSpikeTrap`.
   * Returns `{ type, damage, x, y }` if hit, or `null` otherwise.
   */
  checkHazards(entity, level) {
    if (!entity || !level) return null;

    // 1. Check Floor Spike Tiles (e.g. Zone 2 Grapple-Ring Spike Pit)
    const cx = entity.x + entity.width * 0.5;
    const footY = entity.y + entity.height - 2;
    if (level.isSpikeHazardAtPixel(cx, footY)) {
      return {
        type: 'FLOOR_SPIKES',
        damage: 4,
        x: cx,
        y: footY
      };
    }

    // 2. Check Chain-Driven Ceiling Spike Traps (`GimmickManager`)
    if (level.gimmicks) {
      const trapHit = level.gimmicks.checkSpikeTrapHazard(
        entity.x,
        entity.y,
        entity.width,
        entity.height
      );
      if (trapHit) {
        return {
          type: 'CEILING_SPIKE_TRAP',
          damage: trapHit.damage || 4,
          x: trapHit.x + trapHit.width * 0.5,
          y: trapHit.y + trapHit.height
        };
      }
    }

    return null;
  }
}