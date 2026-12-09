/**
 * Interactive 16-bit Gothic Level Gimmicks & Environmental Mechanics:
 *   1. GrappleRing:
 *      Iron ceiling rings with pendulum physics allowing the Hunter to latch on with
 *      the Enchanted Morningstar (Up + X) and swing across spike-filled chasms.
 *   2. SwingingChandelier:
 *      Ornate wrought-iron cathedral chandeliers suspended by long chains that swing
 *      as rideable moving platforms with carry velocity and flickering candle halos.
 *   3. CrumblingBridge:
 *      Multi-segment ancient stone viaducts/bridges whose blocks crack, jitter, and
 *      plummet into the abyss behind the Hunter's boots before regenerating.
 *   4. MovingStaircase:
 *      Clockwork mechanical ascending/descending stone staircases and moving treads
 *      that carry entities diagonally between cathedral galleries.
 *   5. BreakableWall:
 *      Cracked false ashlar masonry walls hiding secret alcoves, Wall Meat, Hearts,
 *      and Holy Relics; shatters into stone rubble when whipped.
 *   6. CeilingSpikeTrap:
 *      Chain-driven iron spike racks that tremor when approached, slam down onto the
 *      cathedral flagstones, and winch back up to the vault ceiling.
 *   7. GimmickManager:
 *      Unified controller that updates, queries collisions/platforms/hitboxes, resets,
 *      and renders all level gimmicks in 16-bit pixel art.
 */

import { GRAVITY, TILE_SIZE, COLLISION_FLAGS } from '../data/constants.js';
import { PALETTES, hexToRgba } from '../data/palettes.js';
import { PROP_DEFS } from '../render/sprites_props.js';
import {
  PI,
  TWO_PI,
  HALF_PI,
  clamp,
  lerp,
  smoothstep,
  aabbOverlap,
  segmentIntersectsAABB
} from '../utils/math.js';

// ============================================================================
// 1. GRAPPLE RING (Pendulum Whip-Latch & Chasm Swing)
// ============================================================================

export class GrappleRing {
  /**
   * @param {object} config
   * @param {number} config.x - World X coordinate of the iron ring center
   * @param {number} config.y - World Y coordinate of the iron ring center
   * @param {number} [config.ceilingY] - Optional Y coordinate where the mounting chain meets the ceiling
   * @param {number} [config.latchRadius=68] - Maximum distance from which the Hunter can latch on
   * @param {number} [config.ropeLength=46] - Default pendulum chain length while swinging
   * @param {string} [config.id] - Optional unique identifier
   */
  constructor(config = {}) {
    this.id = config.id || `grapple_${Math.round(config.x || 0)}_${Math.round(config.y || 0)}`;
    this.type = 'GRAPPLE_RING';
    this.x = config.x || 0;
    this.y = config.y || 0;
    this.ceilingY = config.ceilingY !== undefined ? config.ceilingY : Math.max(0, this.y - 24);

    this.width = PROP_DEFS.GRAPPLE_RING.width;
    this.height = PROP_DEFS.GRAPPLE_RING.height;
    this.latchRadius = config.latchRadius || PROP_DEFS.GRAPPLE_RING.latchRadius || 68;
    this.ropeLength = config.ropeLength || 46;
    this.minRopeLength = 28;
    this.maxRopeLength = 64;

    // Visual & interaction state
    this.active = true;
    this.highlighted = false; // True when Hunter is in range to grapple
    this.latched = false; // True while Hunter is actively hanging/swinging
    this.pulseTimer = 0;
    this.ringSwayAngle = 0;
    this.ringSwayVel = 0;

    // Pendulum state used when driving or assisting a latched entity
    this.swingAngle = 0; // 0 = straight down, + = right, - = left
    this.swingAngularVel = 0;
    this.swingGravity = 16.5; // Angular acceleration constant (g / L scaled for snappy 16-bit feel)
    this.swingDamping = 0.995;
    this.maxSwingAngle = 1.18; // ~67 degrees
  }

  reset() {
    this.highlighted = false;
    this.latched = false;
    this.ringSwayAngle = 0;
    this.ringSwayVel = 0;
    this.swingAngle = 0;
    this.swingAngularVel = 0;
  }

  /**
   * Returns true if a point `(px, py)` (such as the Hunter's center or whip tip)
   * can latch onto this grapple ring.
   */
  canLatch(px, py, extraRadius = 0) {
    if (!this.active) return false;
    const dx = this.x - px;
    const dy = this.y - py;
    // Ring must generally be above or slightly level with the Hunter
    if (dy > 24) return false;
    const dist = Math.hypot(dx, dy);
    return dist <= this.latchRadius + extraRadius;
  }

  /**
   * Initializes pendulum swing physics from the Hunter's entry position and velocity.
   */
  beginSwing(hunterX, hunterY, hunterVx = 0, hunterVy = 0) {
    this.latched = true;
    const dx = hunterX - this.x;
    const dy = Math.max(12, hunterY - this.y);
    const dist = clamp(Math.hypot(dx, dy), this.minRopeLength, this.maxRopeLength);
    this.ropeLength = lerp(this.ropeLength, dist, 0.5);

    this.swingAngle = clamp(Math.atan2(dx, dy), -this.maxSwingAngle, this.maxSwingAngle);

    // Convert linear tangential velocity into initial angular velocity
    const tangentVx = Math.cos(this.swingAngle) * hunterVx + Math.sin(this.swingAngle) * hunterVy;
    this.swingAngularVel = clamp(tangentVx / Math.max(24, this.ropeLength), -5.2, 5.2);

    // Ensure a minimum forward swing momentum if latching from a near-standstill
    if (Math.abs(this.swingAngularVel) < 1.6) {
      const pumpDir = hunterVx >= 0 ? 1 : -1;
      this.swingAngularVel = pumpDir * 2.6;
    }

    this.ringSwayVel = this.swingAngularVel * 0.35;
  }

  /**
   * Advances pendulum physics while latched, including directional player pumping (`inputAxisX`).
   * Returns `{ x, y, vx, vy, angle, angularVel }` for the hanging Hunter.
   */
  stepSwing(dt, inputAxisX = 0) {
    const clampedDt = clamp(dt, 0.001, 0.05);

    // Restoring gravity torque + player directional pumping
    const gravityAcc = -this.swingGravity * Math.sin(this.swingAngle);
    const pumpAcc = inputAxisX * 5.8 * Math.cos(this.swingAngle);

    this.swingAngularVel += (gravityAcc + pumpAcc) * clampedDt;
    this.swingAngularVel *= Math.pow(this.swingDamping, clampedDt * 60);
    this.swingAngularVel = clamp(this.swingAngularVel, -6.2, 6.2);

    this.swingAngle += this.swingAngularVel * clampedDt;
    if (this.swingAngle > this.maxSwingAngle) {
      this.swingAngle = this.maxSwingAngle;
      if (this.swingAngularVel > 0) this.swingAngularVel *= -0.35;
    } else if (this.swingAngle < -this.maxSwingAngle) {
      this.swingAngle = -this.maxSwingAngle;
      if (this.swingAngularVel < 0) this.swingAngularVel *= -0.35;
    }

    const sinA = Math.sin(this.swingAngle);
    const cosA = Math.cos(this.swingAngle);
    const bobX = this.x + sinA * this.ropeLength;
    const bobY = this.y + cosA * this.ropeLength;

    const tangentialSpeed = this.swingAngularVel * this.ropeLength;
    const vx = cosA * tangentialSpeed;
    const vy = -sinA * tangentialSpeed;

    return {
      x: bobX,
      y: bobY,
      vx,
      vy,
      angle: this.swingAngle,
      angularVel: this.swingAngularVel
    };
  }

  /**
   * Releases the Hunter from the ring and returns launch velocities `{ vx, vy }`.
   */
  endSwing(facing = 1) {
    this.latched = false;
    this.ringSwayVel = this.swingAngularVel * 0.45;

    const cosA = Math.cos(this.swingAngle);
    const sinA = Math.sin(this.swingAngle);
    const tangentialSpeed = this.swingAngularVel * this.ropeLength;

    let launchVx = cosA * tangentialSpeed * 1.28;
    if (Math.abs(launchVx) < 95) {
      launchVx = (facing >= 0 ? 1 : -1) * 125;
    } else {
      launchVx = clamp(launchVx, -195, 195);
    }

    const launchVy = clamp(-215 - Math.abs(sinA) * 35, -255, -175);
    return { vx: launchVx, vy: launchVy };
  }

  update(dt, hunter = null) {
    this.pulseTimer += dt;

    if (hunter && hunter.active !== false) {
      const hx = hunter.centerX !== undefined ? hunter.centerX : hunter.x + 7;
      const hy = hunter.centerY !== undefined ? hunter.centerY : hunter.y + 17;
      this.highlighted = this.latched || this.canLatch(hx, hy, 8);
    } else {
      this.highlighted = this.latched;
    }

    // Idle ring sway damping when unlatched
    if (!this.latched) {
      const spring = -28 * this.ringSwayAngle;
      this.ringSwayVel += spring * dt;
      this.ringSwayVel *= Math.pow(0.92, dt * 60);
      this.ringSwayAngle += this.ringSwayVel * dt;
    } else {
      this.ringSwayAngle = clamp(this.swingAngle * 0.25, -0.35, 0.35);
    }
  }

  render(ctx, camera, atlas, time = 0) {
    if (!this.active || !camera.isVisible(this.x - 16, this.ceilingY, 32, this.y - this.ceilingY + 32)) {
      return;
    }

    const sx = Math.round(this.x - camera.x);
    const sy = Math.round(this.y - camera.y);
    const ceilSy = Math.round(this.ceilingY - camera.y);

    ctx.save();

    // Draw ceiling mounting chain links from ceilingY down to the ring bracket
    const chainSpr = atlas ? atlas.getPropFrame('CHANDELIER_CHAIN', time) : null;
    for (let cy = ceilSy; cy < sy - 10; cy += 6) {
      if (chainSpr && chainSpr.canvas) {
        ctx.drawImage(chainSpr.canvas, sx - 3, cy);
      } else {
        ctx.fillStyle = PALETTES.TILES.ironGrateLight;
        ctx.fillRect(sx - 1, cy, 3, 5);
      }
    }

    // Draw the iron grapple ring sprite (idle or highlighted active variant)
    const ringSpr = atlas
      ? atlas.getPropFrame('GRAPPLE_RING', time, this.highlighted ? 1 : 0)
      : null;

    if (ringSpr && ringSpr.canvas) {
      ctx.drawImage(
        ringSpr.canvas,
        Math.round(sx - ringSpr.width * 0.5),
        Math.round(sy - ringSpr.height + 6)
      );
    } else {
      ctx.strokeStyle = this.highlighted
        ? PALETTES.WEAPONS.enchantBright
        : PALETTES.TILES.ironGrateLight;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, TWO_PI);
      ctx.stroke();
    }

    // Subtle targeting reticle pulse when Hunter is within grapple range
    if (this.highlighted && !this.latched) {
      const pulse = 8 + Math.sin(this.pulseTimer * 10) * 2;
      ctx.strokeStyle = hexToRgba(PALETTES.WEAPONS.enchantBright, 0.65);
      ctx.lineWidth = 1;
      ctx.strokeRect(
        Math.round(sx - pulse),
        Math.round(sy - pulse),
        Math.round(pulse * 2),
        Math.round(pulse * 2)
      );
    }

    ctx.restore();
  }
}

// ============================================================================
// 2. SWINGING CHANDELIER (Rideable Pendulum Cathedral Platform)
// ============================================================================

export class SwingingChandelier {
  /**
   * @param {object} config
   * @param {number} config.pivotX - World X of ceiling suspension point
   * @param {number} config.pivotY - World Y of ceiling suspension point
   * @param {number} [config.chainLength=74] - Suspension chain length in pixels
   * @param {number} [config.maxAngle=0.46] - Peak swing angle in radians (~26 degrees)
   * @param {number} [config.speed=1.85] - Swing angular frequency (rad/s)
   * @param {number} [config.phase=0] - Initial oscillation phase offset
   */
  constructor(config = {}) {
    this.id =
      config.id ||
      `chandelier_${Math.round(config.pivotX || 0)}_${Math.round(config.pivotY || 0)}`;
    this.type = 'SWINGING_CHANDELIER';

    this.pivotX = config.pivotX !== undefined ? config.pivotX : config.x || 0;
    this.pivotY = config.pivotY !== undefined ? config.pivotY : (config.y || 80) - 72;
    this.chainLength = config.chainLength || 72;
    this.maxAngle = config.maxAngle !== undefined ? config.maxAngle : 0.46;
    this.speed = config.speed || 1.85;
    this.phase = config.phase || 0;
    this.time = 0;

    this.spriteWidth = PROP_DEFS.SWINGING_CHANDELIER.width; // 64
    this.spriteHeight = PROP_DEFS.SWINGING_CHANDELIER.height; // 40
    this.platformWidth = config.platformWidth || PROP_DEFS.SWINGING_CHANDELIER.platformWidth || 52;
    this.platformHeight = 8;

    // Current world position of the chandelier's walkable iron tier center
    this.angle = 0;
    this.x = this.pivotX;
    this.y = this.pivotY + this.chainLength;
    this.prevX = this.x;
    this.prevY = this.y;
    this.vx = 0;
    this.vy = 0;
    this.dx = 0;
    this.dy = 0;

    // Landing weight dip offset when Hunter lands on the chandelier
    this.weightDipY = 0;
    this.weightDipVel = 0;
    this.riderPresent = false;

    this._computePosition(0);
    this.prevX = this.x;
    this.prevY = this.y;
  }

  reset() {
    this.time = 0;
    this.weightDipY = 0;
    this.weightDipVel = 0;
    this.riderPresent = false;
    this._computePosition(0);
    this.prevX = this.x;
    this.prevY = this.y;
    this.vx = 0;
    this.vy = 0;
    this.dx = 0;
    this.dy = 0;
  }

  _computePosition(t) {
    this.angle = Math.sin(t * this.speed + this.phase) * this.maxAngle;
    const effLength = this.chainLength + this.weightDipY;
    this.x = this.pivotX + Math.sin(this.angle) * effLength;
    this.y = this.pivotY + Math.cos(this.angle) * effLength;
  }

  /**
   * Triggers a subtle vertical chain dip when the Hunter lands on the chandelier.
   */
  onEntityLand(impactVy = 120, audio = null) {
    this.weightDipVel = clamp(impactVy * 0.18, 12, 34);
    if (audio && typeof audio.playSfx === 'function') {
      audio.playSfx('GRAPPLE_SWING', this.x);
    }
  }

  update(dt) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.prevX = this.x;
    this.prevY = this.y;

    this.time += clampedDt;

    // Spring-damper for landing weight dip
    const springForce = -48 * this.weightDipY - 8.5 * this.weightDipVel;
    this.weightDipVel += springForce * clampedDt;
    this.weightDipY = clamp(this.weightDipY + this.weightDipVel * clampedDt, -3, 6);

    this._computePosition(this.time);

    this.dx = this.x - this.prevX;
    this.dy = this.y - this.prevY;
    this.vx = this.dx / clampedDt;
    this.vy = this.dy / clampedDt;
  }

  /**
   * Returns the one-way walkable platform surface descriptor for `PhysicsSystem`.
   */
  getPlatformBounds() {
    const halfW = this.platformWidth * 0.5;
    return {
      id: this.id,
      type: this.type,
      oneWay: true,
      left: this.x - halfW,
      right: this.x + halfW,
      top: this.y - 2,
      bottom: this.y + this.platformHeight,
      prevTop: this.prevY - 2,
      vx: this.vx,
      vy: this.vy,
      dx: this.dx,
      dy: this.dy,
      owner: this
    };
  }

  render(ctx, camera, atlas, time = 0) {
    const minY = Math.min(this.pivotY, this.y - 32);
    const maxY = Math.max(this.pivotY, this.y + 24);
    if (!camera.isVisible(this.x - 40, minY, 80, maxY - minY + 32)) {
      return;
    }

    const pivotSx = Math.round(this.pivotX - camera.x);
    const pivotSy = Math.round(this.pivotY - camera.y);
    const sx = Math.round(this.x - camera.x);
    const sy = Math.round(this.y - camera.y);

    ctx.save();

    // 1. Render taut iron suspension chain from ceiling pivot to chandelier crown
    const crownX = sx;
    const crownY = sy - 20;
    const dist = Math.hypot(crownX - pivotSx, crownY - pivotSy);
    const steps = Math.max(2, Math.floor(dist / 6));
    const chainSpr = atlas ? atlas.getPropFrame('CHANDELIER_CHAIN', time) : null;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const lx = Math.round(lerp(pivotSx, crownX, t));
      const ly = Math.round(lerp(pivotSy, crownY, t));
      if (chainSpr && chainSpr.canvas) {
        ctx.drawImage(chainSpr.canvas, lx - 3, ly - 3);
      } else {
        ctx.fillStyle = PALETTES.TILES.ironGrateLight;
        ctx.fillRect(lx - 1, ly - 2, 3, 4);
      }
    }

    // 2. Render ornate 64x40 wrought-iron chandelier with 5 flickering candles
    const chandSpr = atlas ? atlas.getPropFrame('SWINGING_CHANDELIER', time) : null;
    if (chandSpr && chandSpr.canvas) {
      // In sprites_props.js, platformOffsetY is 22 from top of 64x40 sprite
      ctx.drawImage(
        chandSpr.canvas,
        Math.round(sx - chandSpr.width * 0.5),
        Math.round(sy - PROP_DEFS.SWINGING_CHANDELIER.platformOffsetY)
      );
    } else {
      const halfW = Math.round(this.platformWidth * 0.5);
      ctx.fillStyle = PALETTES.PROPS.brassMid;
      ctx.fillRect(sx - halfW, sy - 2, this.platformWidth, 5);
    }

    ctx.restore();
  }
}

// ============================================================================
// 3. CRUMBLING BRIDGE (Multi-Segment Collapsing Gothic Viaduct)
// ============================================================================

export class CrumblingBridge {
  /**
   * @param {object} config
   * @param {number} config.x - Left world X coordinate of the bridge span
   * @param {number} config.y - Top walkable surface Y coordinate of the bridge
   * @param {number} [config.segments=8] - Number of 16px-wide stone segments
   * @param {number} [config.shakeDuration=0.22] - Seconds a block quivers before dropping
   * @param {number} [config.respawnDelay=4.2] - Seconds before a fallen block regenerates
   * @param {boolean} [config.chainReaction=true] - Whether stepping on a block also triggers adjacent trailing blocks
   */
  constructor(config = {}) {
    this.id = config.id || `bridge_${Math.round(config.x || 0)}_${Math.round(config.y || 0)}`;
    this.type = 'CRUMBLING_BRIDGE';

    this.x = config.x || 0;
    this.y = config.y || 0;
    this.segmentWidth = PROP_DEFS.CRUMBLING_BRIDGE_SEGMENT.width || 16;
    this.segmentHeight = PROP_DEFS.CRUMBLING_BRIDGE_SEGMENT.height || 24;
    this.segmentCount = Math.max(1, config.segments || Math.floor((config.width || 128) / 16));
    this.width = this.segmentCount * this.segmentWidth;
    this.height = this.segmentHeight;

    this.shakeDuration = config.shakeDuration !== undefined ? config.shakeDuration : 0.22;
    this.respawnDelay = config.respawnDelay !== undefined ? config.respawnDelay : 4.2;
    this.chainReaction = config.chainReaction !== undefined ? config.chainReaction : true;

    this.segments = [];
    for (let i = 0; i < this.segmentCount; i++) {
      this.segments.push({
        index: i,
        x: this.x + i * this.segmentWidth,
        baseY: this.y,
        y: this.y,
        vy: 0,
        width: this.segmentWidth,
        height: this.segmentHeight,
        // 0 = intact, 1 = shaking/cracked, 2 = falling, 3 = gone (waiting to respawn)
        state: 0,
        timer: 0,
        jitterX: 0,
        jitterY: 0,
        alpha: 1.0
      });
    }
  }

  reset() {
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      seg.y = seg.baseY;
      seg.vy = 0;
      seg.state = 0;
      seg.timer = 0;
      seg.jitterX = 0;
      seg.jitterY = 0;
      seg.alpha = 1.0;
    }
  }

  /**
   * Triggers a specific segment index to begin cracking and crumbling.
   */
  triggerSegment(index, delayOffset = 0, particles = null, audio = null) {
    if (index < 0 || index >= this.segments.length) return;
    const seg = this.segments[index];
    if (seg.state !== 0) return;

    seg.state = 1; // Shaking & cracked
    seg.timer = this.shakeDuration + delayOffset;

    if (particles) {
      particles.spawnDustPuff(seg.x + 8, seg.baseY + 4, 2);
    }
    if (audio && delayOffset <= 0.02) {
      audio.playSfx('BRIDGE_CRUMBLE', seg.x + 8);
    }
  }

  /**
   * Checks if an entity (such as the Hunter) is standing on or crossing the bridge
   * and triggers the segments underneath (and behind) them.
   */
  checkEntityStep(entity, particles = null, audio = null, camera = null) {
    if (!entity || entity.vy < -10) return;

    const ex0 = entity.x;
    const ex1 = entity.x + (entity.width || 14);
    const footY = entity.y + (entity.height || 34);

    // Must be at bridge deck level
    if (Math.abs(footY - this.y) > 9) return;
    if (ex1 < this.x || ex0 > this.x + this.width) return;

    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      if (seg.state !== 0) continue;

      if (ex1 >= seg.x + 1 && ex0 <= seg.x + seg.width - 1) {
        this.triggerSegment(i, 0, particles, audio);
        if (camera) {
          camera.addShake(1.2, 0.12);
        }
        // Trigger trailing segment behind the Hunter for cinematic crumbling pursuit
        if (this.chainReaction && i > 0 && entity.vx > 15) {
          this.triggerSegment(i - 1, 0.04, particles, null);
        }
      }
    }
  }

  update(dt, hunter = null, particles = null, audio = null, camera = null) {
    const clampedDt = clamp(dt, 0.001, 0.05);

    if (hunter && hunter.active !== false) {
      this.checkEntityStep(hunter, particles, audio, camera);
    }

    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];

      if (seg.state === 1) {
        // State 1: Cracking & shaking in place (still supports the Hunter's footing!)
        seg.timer -= clampedDt;
        seg.jitterX = ((Math.floor(seg.timer * 60) & 1) * 2 - 1) * 1;
        seg.jitterY = (Math.floor(seg.timer * 45) & 1);

        if (seg.timer <= 0) {
          seg.state = 2; // Plummet into abyss
          seg.vy = 25;
          seg.jitterX = 0;
          seg.jitterY = 0;
          if (particles) {
            particles.spawnBridgeCrumble(seg.x + 8, seg.baseY + 8);
          }
          if (audio) {
            audio.playSfx('BRIDGE_CRUMBLE', seg.x + 8);
          }
        }
      } else if (seg.state === 2) {
        // State 2: Falling under gravity
        seg.vy = Math.min(300, seg.vy + GRAVITY * 0.95 * clampedDt);
        seg.y += seg.vy * clampedDt;
        seg.alpha = clamp(1 - (seg.y - seg.baseY) / 96, 0, 1);

        if (seg.y > seg.baseY + 96) {
          seg.state = 3; // Waiting to regenerate
          seg.timer = this.respawnDelay;
          seg.alpha = 0;
        }
      } else if (seg.state === 3) {
        // State 3: Respawn cooldown so the bridge is ready again if revisited
        seg.timer -= clampedDt;
        if (seg.timer <= 0) {
          seg.state = 0;
          seg.y = seg.baseY;
          seg.vy = 0;
          seg.alpha = 1.0;
          if (particles) {
            particles.spawnDustPuff(seg.x + 8, seg.baseY + 4, 2);
          }
        }
      }
    }
  }

  /**
   * Appends all currently walkable segments (states 0 and 1) into `outList`
   * for `PhysicsSystem` collision resolution.
   */
  collectSolidPlatforms(outList) {
    // Merge contiguous walkable segments into single spans for smooth running
    let spanStart = null;
    for (let i = 0; i <= this.segments.length; i++) {
      const seg = i < this.segments.length ? this.segments[i] : null;
      const walkable = seg && (seg.state === 0 || seg.state === 1);

      if (walkable && !spanStart) {
        spanStart = seg;
      } else if (!walkable && spanStart) {
        const prevSeg = this.segments[i - 1];
        outList.push({
          id: `${this.id}_${spanStart.index}_${prevSeg.index}`,
          type: this.type,
          oneWay: true,
          left: spanStart.x,
          right: prevSeg.x + prevSeg.width,
          top: this.y,
          bottom: this.y + 8,
          prevTop: this.y,
          vx: 0,
          vy: 0,
          dx: 0,
          dy: 0,
          owner: this
        });
        spanStart = null;
      }
    }
  }

  render(ctx, camera, atlas, time = 0) {
    if (!camera.isVisible(this.x, this.y - 8, this.width, this.height + 104)) {
      return;
    }

    ctx.save();
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      if (seg.state === 3 || seg.alpha <= 0.02) continue;

      const sx = Math.round(seg.x + seg.jitterX - camera.x);
      const sy = Math.round(seg.y + seg.jitterY - camera.y);

      ctx.globalAlpha = seg.alpha;
      const spriteState = seg.state === 0 ? 0 : seg.state === 1 ? 1 : 2;
      const spr = atlas ? atlas.getPropFrame('CRUMBLING_BRIDGE', time, spriteState) : null;

      if (spr && spr.canvas) {
        ctx.drawImage(spr.canvas, sx, sy);
      } else {
        ctx.fillStyle = PALETTES.TILES.stoneMid;
        ctx.fillRect(sx, sy, seg.width, seg.height);
      }
    }
    ctx.restore();
  }
}

// ============================================================================
// 4. MOVING STAIRCASE (Clockwork Ascending / Reciprocating Cathedral Stairs)
// ============================================================================

export class MovingStaircase {
  /**
   * Creates a mechanical moving staircase assembly in the Castle Nave.
   * Consists of multiple stone stair treads that move in unison along a diagonal
   * or vertical/horizontal gothic track, carrying the Hunter smoothly while fighting.
   *
   * @param {object} config
   * @param {number} config.x - Base world X (bottom-left of staircase)
   * @param {number} config.y - Base world Y (bottom-left of staircase)
   * @param {number} [config.steps=5] - Number of 32x16 stone treads in the flight
   * @param {number} [config.stepDx=16] - Horizontal offset per step (+16 = ascends right, -16 = ascends left)
   * @param {number} [config.stepDy=-12] - Vertical offset per step
   * @param {number} [config.travelX=0] - Reciprocating horizontal travel amplitude of the whole flight
   * @param {number} [config.travelY=-28] - Reciprocating vertical travel amplitude of the whole flight
   * @param {number} [config.speed=1.35] - Oscillation speed (rad/s)
   */
  constructor(config = {}) {
    this.id = config.id || `mstairs_${Math.round(config.x || 0)}_${Math.round(config.y || 0)}`;
    this.type = 'MOVING_STAIRCASE';

    this.baseX = config.x || 0;
    this.baseY = config.y || 0;
    this.stepCount = Math.max(2, config.steps || 5);
    this.stepDx = config.stepDx !== undefined ? config.stepDx : 18;
    this.stepDy = config.stepDy !== undefined ? config.stepDy : -11;
    this.treadWidth = config.treadWidth || PROP_DEFS.MOVING_STAIR_TREAD.width || 32;
    this.treadHeight = PROP_DEFS.MOVING_STAIR_TREAD.height || 16;

    this.travelX = config.travelX !== undefined ? config.travelX : 16;
    this.travelY = config.travelY !== undefined ? config.travelY : -22;
    this.speed = config.speed || 1.35;
    this.phase = config.phase || 0;
    this.time = 0;

    // Current offset & velocity of the moving staircase assembly
    this.offsetX = 0;
    this.offsetY = 0;
    this.prevOffsetX = 0;
    this.prevOffsetY = 0;
    this.dx = 0;
    this.dy = 0;
    this.vx = 0;
    this.vy = 0;

    this.treads = [];
    for (let i = 0; i < this.stepCount; i++) {
      this.treads.push({
        index: i,
        localX: i * this.stepDx,
        localY: i * this.stepDy,
        x: this.baseX + i * this.stepDx,
        y: this.baseY + i * this.stepDy,
        prevY: this.baseY + i * this.stepDy
      });
    }

    this._syncTreads(0);
  }

  reset() {
    this.time = 0;
    this._syncTreads(0);
    this.prevOffsetX = this.offsetX;
    this.prevOffsetY = this.offsetY;
    this.dx = 0;
    this.dy = 0;
    this.vx = 0;
    this.vy = 0;
  }

  _syncTreads(t) {
    const wave = (Math.sin(t * this.speed + this.phase) + 1) * 0.5; // Smooth 0..1 cycle
    const eased = smoothstep(0, 1, wave);
    this.offsetX = this.travelX * eased;
    this.offsetY = this.travelY * eased;

    for (let i = 0; i < this.treads.length; i++) {
      const tr = this.treads[i];
      tr.prevY = tr.y;
      tr.x = this.baseX + tr.localX + this.offsetX;
      tr.y = this.baseY + tr.localY + this.offsetY;
    }
  }

  update(dt) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.prevOffsetX = this.offsetX;
    this.prevOffsetY = this.offsetY;

    this.time += clampedDt;
    this._syncTreads(this.time);

    this.dx = this.offsetX - this.prevOffsetX;
    this.dy = this.offsetY - this.prevOffsetY;
    this.vx = this.dx / clampedDt;
    this.vy = this.dy / clampedDt;
  }

  /**
   * Appends each tread as a rideable one-way platform into `outList` so the Hunter
   * and enemies (such as the Possessed Armour) can walk/climb and be carried smoothly.
   */
  collectSolidPlatforms(outList) {
    for (let i = 0; i < this.treads.length; i++) {
      const tr = this.treads[i];
      outList.push({
        id: `${this.id}_tread_${i}`,
        type: this.type,
        oneWay: true,
        left: tr.x,
        right: tr.x + this.treadWidth,
        top: tr.y,
        bottom: tr.y + 8,
        prevTop: tr.prevY,
        vx: this.vx,
        vy: this.vy,
        dx: this.dx,
        dy: this.dy,
        owner: this
      });
    }
  }

  render(ctx, camera, atlas, time = 0) {
    const first = this.treads[0];
    const last = this.treads[this.treads.length - 1];
    const minX = Math.min(first.x, last.x) - 16;
    const maxX = Math.max(first.x, last.x) + this.treadWidth + 16;
    const minY = Math.min(first.y, last.y) - 16;
    const maxY = Math.max(first.y, last.y) + 32;

    if (!camera.isVisible(minX, minY, maxX - minX, maxY - minY)) {
      return;
    }

    ctx.save();

    // 1. Draw diagonal iron rack-and-pinion guide rail behind the treads
    const x0 = Math.round(first.x + this.treadWidth * 0.5 - camera.x);
    const y0 = Math.round(first.y + 10 - camera.y);
    const x1 = Math.round(last.x + this.treadWidth * 0.5 - camera.x);
    const y1 = Math.round(last.y + 10 - camera.y);

    ctx.strokeStyle = PALETTES.TILES.ironGrateDark;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    ctx.strokeStyle = PALETTES.TILES.goldTrimDark;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, y0 - 1);
    ctx.lineTo(x1, y1 - 1);
    ctx.stroke();

    // 2. Draw each 32x16 stone & bronze stair tread
    const treadSpr = atlas ? atlas.getPropFrame('MOVING_STAIR_TREAD', time) : null;
    for (let i = 0; i < this.treads.length; i++) {
      const tr = this.treads[i];
      const sx = Math.round(tr.x - camera.x);
      const sy = Math.round(tr.y - camera.y);

      if (treadSpr && treadSpr.canvas) {
        ctx.drawImage(treadSpr.canvas, sx, sy);
      } else {
        ctx.fillStyle = PALETTES.TILES.stoneLight;
        ctx.fillRect(sx, sy, this.treadWidth, this.treadHeight);
      }
    }

    ctx.restore();
  }
}

// ============================================================================
// 5. BREAKABLE WALL (Destructible False Masonry Hiding Secret Rooms & Loot)
// ============================================================================

export class BreakableWall {
  /**
   * @param {object} config
   * @param {number} config.x - World X (left edge, aligned to 16px tile grid)
   * @param {number} config.y - World Y (top edge, aligned to 16px tile grid)
   * @param {number} [config.width=16] - Width in pixels (multiple of 16)
   * @param {number} [config.height=32] - Height in pixels (multiple of 16)
   * @param {number} [config.hp=4] - Hits/damage required to break open
   * @param {string} [config.lootType='WALL_MEAT'] - Pickup spawned on destruction ('WALL_MEAT', 'LARGE_HEART', 'GOLD_ROSARY', 'SUBWEAPON_ORB')
   * @param {string} [config.subweaponType='HOLY_WATER'] - Subweapon type if lootType is SUBWEAPON_ORB
   * @param {string} [config.secretRoomId] - Optional ID of secret room revealed when broken
   */
  constructor(config = {}) {
    this.id = config.id || `bwall_${Math.round(config.x || 0)}_${Math.round(config.y || 0)}`;
    this.type = 'BREAKABLE_WALL';

    this.x = config.x || 0;
    this.y = config.y || 0;
    this.width = config.width || 16;
    this.height = config.height || 32;
    this.centerX = this.x + this.width * 0.5;
    this.centerY = this.y + this.height * 0.5;

    this.maxHp = config.hp || 4;
    this.hp = this.maxHp;
    this.broken = false;
    this.secretRevealed = false;
    this.secretRoomId = config.secretRoomId || null;

    this.lootType = config.lootType !== undefined ? config.lootType : 'WALL_MEAT';
    this.subweaponType = config.subweaponType || 'HOLY_WATER';

    this.hitFlashTimer = 0;
    this.invulnTimer = 0;
    this.shakeOffset = 0;
  }

  reset() {
    this.hp = this.maxHp;
    this.broken = false;
    this.secretRevealed = false;
    this.hitFlashTimer = 0;
    this.invulnTimer = 0;
    this.shakeOffset = 0;
  }

  getBounds() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height
    };
  }

  /**
   * Applies weapon damage to the false wall. When HP reaches 0, shatters into stone
   * rubble, reveals any linked secret room, and drops its hidden gothic relic/meat.
   */
  takeDamage(amount = 4, particles = null, audio = null, pickups = null, camera = null, level = null) {
    if (this.broken || this.invulnTimer > 0) return false;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.12;
    this.invulnTimer = 0.14;

    if (this.hp > 0) {
      // Cracked but not yet broken
      if (particles) {
        particles.spawnStoneRubble(this.centerX, this.centerY, this.width, this.height, 5);
      }
      if (audio) {
        audio.playSfx('WHIP_HIT', this.centerX);
      }
      if (camera) {
        camera.addShake(2.0, 0.14);
      }
      return true;
    }

    // Wall shattered completely!
    this.broken = true;
    this.secretRevealed = true;

    if (particles) {
      particles.spawnStoneRubble(this.centerX, this.centerY, this.width, this.height, 14);
      particles.spawnFloatingText(this.centerX, this.y - 4, 'SECRET!', PALETTES.UI.goldShine);
    }
    if (audio) {
      audio.playSfx('WALL_BREAK', this.centerX);
    }
    if (camera) {
      camera.addShake(4.2, 0.26);
    }

    // Clear underlying solid secret-wall tiles in the level if present
    if (level && typeof level.clearSecretWallRegion === 'function') {
      level.clearSecretWallRegion(this.x, this.y, this.width, this.height, this.secretRoomId);
    }

    // Spawn hidden wall meat / relic / heart pickup
    if (pickups && this.lootType) {
      if (typeof pickups.spawn === 'function') {
        pickups.spawn({
          type: this.lootType,
          subweaponType: this.subweaponType,
          x: this.centerX,
          y: this.y + this.height - 12,
          vy: -110
        });
      }
    }

    return true;
  }

  update(dt) {
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      this.shakeOffset = (Math.floor(this.hitFlashTimer * 60) & 1) ? 1 : -1;
    } else {
      this.shakeOffset = 0;
    }
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    }
  }

  render(ctx, camera, atlas, time = 0) {
    if (this.broken || !camera.isVisible(this.x, this.y, this.width, this.height)) {
      return;
    }

    const damaged = this.hp < this.maxHp ? 1 : 0;
    const blockSpr = atlas ? atlas.getPropFrame('BREAKABLE_BLOCK', time, damaged) : null;

    ctx.save();
    for (let py = 0; py < this.height; py += 16) {
      for (let px = 0; px < this.width; px += 16) {
        const sx = Math.round(this.x + px + this.shakeOffset - camera.x);
        const sy = Math.round(this.y + py - camera.y);

        if (blockSpr && blockSpr.canvas) {
          ctx.drawImage(blockSpr.canvas, sx, sy);
        } else {
          ctx.fillStyle = PALETTES.TILES.stoneDark;
          ctx.fillRect(sx, sy, 16, 16);
        }

        if (this.hitFlashTimer > 0) {
          ctx.fillStyle = hexToRgba('#ffffff', 0.65);
          ctx.fillRect(sx, sy, 16, 16);
        }
      }
    }
    ctx.restore();
  }
}

// ============================================================================
// 6. CEILING SPIKE TRAP (Chain-Driven Dropping Iron Spike Rack)
// ============================================================================

export class CeilingSpikeTrap {
  /**
   * @param {object} config
   * @param {number} config.x - World X (left edge of 32x16 spike rack)
   * @param {number} config.y - Resting ceiling World Y
   * @param {number} [config.floorY=176] - Target floor World Y where the spikes slam down
   * @param {number} [config.triggerRangeX=56] - Horizontal proximity that triggers the trap
   */
  constructor(config = {}) {
    this.id = config.id || `spiketrap_${Math.round(config.x || 0)}_${Math.round(config.y || 0)}`;
    this.type = 'CEILING_SPIKE_TRAP';

    this.x = config.x || 0;
    this.homeY = config.y || 48;
    this.y = this.homeY;
    this.floorY = config.floorY || this.homeY + 96;
    this.width = 32;
    this.height = 16;

    this.triggerRangeX = config.triggerRangeX || 56;
    // States: 'IDLE', 'WARN', 'DROP', 'SLAMMED', 'RETRACT'
    this.state = 'IDLE';
    this.timer = 0;
    this.vy = 0;
    this.damage = 4;
  }

  reset() {
    this.y = this.homeY;
    this.state = 'IDLE';
    this.timer = 0;
    this.vy = 0;
  }

  getHazardBounds() {
    return {
      x: this.x + 2,
      y: this.y + 2,
      width: this.width - 4,
      height: this.height - 2,
      damage: this.damage
    };
  }

  update(dt, hunter = null, particles = null, audio = null, camera = null) {
    const clampedDt = clamp(dt, 0.001, 0.05);

    if (this.state === 'IDLE') {
      if (hunter && hunter.active !== false) {
        const hx = hunter.centerX !== undefined ? hunter.centerX : hunter.x + 7;
        const hy = hunter.centerY !== undefined ? hunter.centerY : hunter.y + 17;
        const centerTrapX = this.x + this.width * 0.5;
        if (Math.abs(hx - centerTrapX) <= this.triggerRangeX && hy >= this.homeY) {
          this.state = 'WARN';
          this.timer = 0.34;
          if (audio) audio.playSfx('GRAPPLE_SWING', centerTrapX);
        }
      }
    } else if (this.state === 'WARN') {
      this.timer -= clampedDt;
      if (this.timer <= 0) {
        this.state = 'DROP';
        this.vy = 40;
      }
    } else if (this.state === 'DROP') {
      this.vy = Math.min(340, this.vy + GRAVITY * 1.25 * clampedDt);
      this.y += this.vy * clampedDt;

      if (this.y + this.height >= this.floorY) {
        this.y = this.floorY - this.height;
        this.vy = 0;
        this.state = 'SLAMMED';
        this.timer = 0.65;
        if (particles) {
          particles.spawnDustPuff(this.x + 16, this.floorY, 5);
        }
        if (audio) {
          audio.playSfx('ARMOUR_STEP', this.x + 16);
        }
        if (camera) {
          camera.addShake(2.5, 0.18);
        }
      }
    } else if (this.state === 'SLAMMED') {
      this.timer -= clampedDt;
      if (this.timer <= 0) {
        this.state = 'RETRACT';
      }
    } else if (this.state === 'RETRACT') {
      this.y -= 52 * clampedDt;
      if (this.y <= this.homeY) {
        this.y = this.homeY;
        this.state = 'IDLE';
      }
    }
  }

  render(ctx, camera, atlas, time = 0) {
    if (!camera.isVisible(this.x, this.homeY, this.width, this.floorY - this.homeY + 16)) {
      return;
    }

    const jitterX = this.state === 'WARN' ? ((Math.floor(time * 60) & 1) * 2 - 1) : 0;
    const sx = Math.round(this.x + jitterX - camera.x);
    const sy = Math.round(this.y - camera.y);
    const homeSy = Math.round(this.homeY - camera.y);

    ctx.save();

    // Draw dual suspension chains from ceiling to spike bar
    const chainSpr = atlas ? atlas.getPropFrame('CHANDELIER_CHAIN', time) : null;
    for (let cy = homeSy; cy < sy; cy += 6) {
      if (chainSpr && chainSpr.canvas) {
        ctx.drawImage(chainSpr.canvas, sx + 5, cy);
        ctx.drawImage(chainSpr.canvas, sx + 21, cy);
      } else {
        ctx.fillStyle = PALETTES.TILES.ironGrateMid;
        ctx.fillRect(sx + 7, cy, 2, 5);
        ctx.fillRect(sx + 23, cy, 2, 5);
      }
    }

    const trapSpr = atlas ? atlas.getPropFrame('SPIKE_TRAP', time) : null;
    if (trapSpr && trapSpr.canvas) {
      ctx.drawImage(trapSpr.canvas, sx, sy);
    } else {
      ctx.fillStyle = PALETTES.TILES.ironGrateDark;
      ctx.fillRect(sx, sy, this.width, this.height);
    }

    ctx.restore();
  }
}

// ============================================================================
// 7. GIMMICK MANAGER (Master Registry, Physics & Combat Query Interface)
// ============================================================================

export class GimmickManager {
  constructor() {
    this.grappleRings = [];
    this.chandeliers = [];
    this.crumblingBridges = [];
    this.movingStaircases = [];
    this.breakableWalls = [];
    this.spikeTraps = [];

    // Cached per-frame list of dynamic walkable platforms (chandeliers, bridges, moving stairs)
    this.activePlatforms = [];
  }

  /**
   * Clears all gimmicks (called before building/loading a level).
   */
  clear() {
    this.grappleRings.length = 0;
    this.chandeliers.length = 0;
    this.crumblingBridges.length = 0;
    this.movingStaircases.length = 0;
    this.breakableWalls.length = 0;
    this.spikeTraps.length = 0;
    this.activePlatforms.length = 0;
  }

  /**
   * Resets all existing gimmicks to their initial unbroken/intact state.
   */
  reset() {
    for (let i = 0; i < this.grappleRings.length; i++) this.grappleRings[i].reset();
    for (let i = 0; i < this.chandeliers.length; i++) this.chandeliers[i].reset();
    for (let i = 0; i < this.crumblingBridges.length; i++) this.crumblingBridges[i].reset();
    for (let i = 0; i < this.movingStaircases.length; i++) this.movingStaircases[i].reset();
    for (let i = 0; i < this.breakableWalls.length; i++) this.breakableWalls[i].reset();
    for (let i = 0; i < this.spikeTraps.length; i++) this.spikeTraps[i].reset();
    this._rebuildPlatformCache();
  }

  // --- Registration Builders ---

  addGrappleRing(cfg) {
    const ring = cfg instanceof GrappleRing ? cfg : new GrappleRing(cfg);
    this.grappleRings.push(ring);
    return ring;
  }

  addChandelier(cfg) {
    const ch = cfg instanceof SwingingChandelier ? cfg : new SwingingChandelier(cfg);
    this.chandeliers.push(ch);
    return ch;
  }

  addCrumblingBridge(cfg) {
    const br = cfg instanceof CrumblingBridge ? cfg : new CrumblingBridge(cfg);
    this.crumblingBridges.push(br);
    return br;
  }

  addMovingStaircase(cfg) {
    const st = cfg instanceof MovingStaircase ? cfg : new MovingStaircase(cfg);
    this.movingStaircases.push(st);
    return st;
  }

  addBreakableWall(cfg) {
    const bw = cfg instanceof BreakableWall ? cfg : new BreakableWall(cfg);
    this.breakableWalls.push(bw);
    return bw;
  }

  addSpikeTrap(cfg) {
    const tr = cfg instanceof CeilingSpikeTrap ? cfg : new CeilingSpikeTrap(cfg);
    this.spikeTraps.push(tr);
    return tr;
  }

  /**
   * Populates gimmicks from a zone definition array or object dictionary.
   */
  loadFromZoneData(gimmickDefs = []) {
    if (!gimmickDefs) return;

    if (Array.isArray(gimmickDefs)) {
      for (let i = 0; i < gimmickDefs.length; i++) {
        const def = gimmickDefs[i];
        if (!def || !def.type) continue;
        switch (def.type) {
          case 'GRAPPLE_RING':
            this.addGrappleRing(def);
            break;
          case 'SWINGING_CHANDELIER':
            this.addChandelier(def);
            break;
          case 'CRUMBLING_BRIDGE':
            this.addCrumblingBridge(def);
            break;
          case 'MOVING_STAIRCASE':
            this.addMovingStaircase(def);
            break;
          case 'BREAKABLE_WALL':
            this.addBreakableWall(def);
            break;
          case 'CEILING_SPIKE_TRAP':
          case 'SPIKE_TRAP':
            this.addSpikeTrap(def);
            break;
          default:
            break;
        }
      }
      this._rebuildPlatformCache();
      return;
    }

    if (Array.isArray(gimmickDefs.grappleRings)) {
      gimmickDefs.grappleRings.forEach((d) => this.addGrappleRing(d));
    }
    if (Array.isArray(gimmickDefs.chandeliers)) {
      gimmickDefs.chandeliers.forEach((d) => this.addChandelier(d));
    }
    if (Array.isArray(gimmickDefs.crumblingBridges)) {
      gimmickDefs.crumblingBridges.forEach((d) => this.addCrumblingBridge(d));
    }
    if (Array.isArray(gimmickDefs.movingStaircases)) {
      gimmickDefs.movingStaircases.forEach((d) => this.addMovingStaircase(d));
    }
    if (Array.isArray(gimmickDefs.breakableWalls)) {
      gimmickDefs.breakableWalls.forEach((d) => this.addBreakableWall(d));
    }
    if (Array.isArray(gimmickDefs.spikeTraps)) {
      gimmickDefs.spikeTraps.forEach((d) => this.addSpikeTrap(d));
    }
    this._rebuildPlatformCache();
  }

  // --- Queries for Hunter, PhysicsSystem & CombatSystem ---

  /**
   * Finds the closest GrappleRing within latch range of `(x, y)`.
   */
  findNearestGrappleRing(x, y, extraRadius = 0) {
    let best = null;
    let bestDist = Infinity;

    for (let i = 0; i < this.grappleRings.length; i++) {
      const ring = this.grappleRings[i];
      if (!ring.canLatch(x, y, extraRadius)) continue;
      const d = Math.hypot(ring.x - x, ring.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = ring;
      }
    }
    return best;
  }

  /**
   * Returns all active one-way moving/crumbling platforms for `PhysicsSystem`.
   */
  getWalkablePlatforms() {
    return this.activePlatforms;
  }

  /**
   * Returns all unbroken BreakableWall instances (used as solid blockers by `PhysicsSystem`
   * and as destructible targets by `CombatSystem`).
   */
  getSolidBreakableWalls() {
    return this.breakableWalls.filter((w) => !w.broken);
  }

  /**
   * Checks if a world-space AABB overlaps any unbroken `BreakableWall`.
   */
  findOverlappingBreakableWall(x, y, width, height) {
    for (let i = 0; i < this.breakableWalls.length; i++) {
      const w = this.breakableWalls[i];
      if (w.broken) continue;
      if (aabbOverlap(x, y, width, height, w.x, w.y, w.width, w.height)) {
        return w;
      }
    }
    return null;
  }

  /**
   * Tests a weapon line segment `(x1, y1) -> (x2, y2)` or AABB against all unbroken
   * `BreakableWall` instances and applies damage if hit.
   */
  checkWeaponHitWalls(
    x1,
    y1,
    x2,
    y2,
    damage = 4,
    particles = null,
    audio = null,
    pickups = null,
    camera = null,
    level = null
  ) {
    let hitAny = false;
    for (let i = 0; i < this.breakableWalls.length; i++) {
      const w = this.breakableWalls[i];
      if (w.broken) continue;
      if (segmentIntersectsAABB(x1, y1, x2, y2, w.x - 2, w.y - 2, w.width + 4, w.height + 4)) {
        if (w.takeDamage(damage, particles, audio, pickups, camera, level)) {
          hitAny = true;
        }
      }
    }
    return hitAny;
  }

  /**
   * Checks if an entity's hurtbox `(x, y, w, h)` intersects any active CeilingSpikeTrap.
   */
  checkSpikeTrapHazard(x, y, width, height) {
    for (let i = 0; i < this.spikeTraps.length; i++) {
      const tr = this.spikeTraps[i];
      if (tr.state === 'IDLE') continue;
      const hb = tr.getHazardBounds();
      if (aabbOverlap(x, y, width, height, hb.x, hb.y, hb.width, hb.height)) {
        return hb;
      }
    }
    return null;
  }

  _rebuildPlatformCache() {
    this.activePlatforms.length = 0;

    for (let i = 0; i < this.chandeliers.length; i++) {
      this.activePlatforms.push(this.chandeliers[i].getPlatformBounds());
    }
    for (let i = 0; i < this.crumblingBridges.length; i++) {
      this.crumblingBridges[i].collectSolidPlatforms(this.activePlatforms);
    }
    for (let i = 0; i < this.movingStaircases.length; i++) {
      this.movingStaircases[i].collectSolidPlatforms(this.activePlatforms);
    }
  }

  // --- Per-Frame Update & Rendering ---

  update(dt = 1 / 60, hunter = null, particles = null, audio = null, camera = null) {
    for (let i = 0; i < this.grappleRings.length; i++) {
      this.grappleRings[i].update(dt, hunter);
    }
    for (let i = 0; i < this.chandeliers.length; i++) {
      this.chandeliers[i].update(dt);
    }
    for (let i = 0; i < this.crumblingBridges.length; i++) {
      this.crumblingBridges[i].update(dt, hunter, particles, audio, camera);
    }
    for (let i = 0; i < this.movingStaircases.length; i++) {
      this.movingStaircases[i].update(dt);
    }
    for (let i = 0; i < this.breakableWalls.length; i++) {
      this.breakableWalls[i].update(dt);
    }
    for (let i = 0; i < this.spikeTraps.length; i++) {
      this.spikeTraps[i].update(dt, hunter, particles, audio, camera);
    }

    this._rebuildPlatformCache();
  }

  render(ctx, camera, atlas, time = 0) {
    if (!ctx || !camera) return;

    for (let i = 0; i < this.movingStaircases.length; i++) {
      this.movingStaircases[i].render(ctx, camera, atlas, time);
    }
    for (let i = 0; i < this.crumblingBridges.length; i++) {
      this.crumblingBridges[i].render(ctx, camera, atlas, time);
    }
    for (let i = 0; i < this.chandeliers.length; i++) {
      this.chandeliers[i].render(ctx, camera, atlas, time);
    }
    for (let i = 0; i < this.grappleRings.length; i++) {
      this.grappleRings[i].render(ctx, camera, atlas, time);
    }
    for (let i = 0; i < this.breakableWalls.length; i++) {
      this.breakableWalls[i].render(ctx, camera, atlas, time);
    }
    for (let i = 0; i < this.spikeTraps.length; i++) {
      this.spikeTraps[i].render(ctx, camera, atlas, time);
    }
  }
}