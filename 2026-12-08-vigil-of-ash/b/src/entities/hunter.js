/**
 * The Monster Hunter Player Entity:
 * VALERIUS VANCE — Scourge of the Sanguine Order.
 *
 * Implements the full suite of 1991 16-bit gothic action-platformer mechanics:
 *   - Deliberate, weighty movement with responsive jump buffering, variable jump height,
 *     coyote time, crouching, and one-way ledge drop-through.
 *   - Diagonal Gothic Staircase climbing with full combat access.
 *   - Eight-Directional Enchanted Morningstar Whip ("Vesper's Judgment"):
 *       Forward, Up-Forward, Straight Up, Up-Back, Back, Down-Back, Straight Down, Down-Forward.
 *   - Held-Button Free Chain Brandish / Whirl (Defensive Manoeuvre):
 *       Multi-node Verlet/pendulum chain physics with 360-degree whirling & directional
 *       flail whipping that deflects enemy projectiles and damages nearby foes.
 *   - Weapon-Based Grapple Ring Latch & Pendulum Chasm Swinging (Up + X).
 *   - Secondary Sub-Weapons & Relics (Silver Dagger, Executioner Battle-Axe,
 *       Sanctified Brimstone Holy Water, Grand Astral Crucifix, and Tear of the Solar Seraph).
 */

import {
  HUNTER_CONFIG,
  WHIP_DIRS,
  SUBWEAPONS,
  SUBWEAPON_ORDER,
  GRAVITY
} from '../data/constants.js';
import { PALETTES } from '../data/palettes.js';
import { HUNTER_ANIMS } from '../render/sprites_hunter.js';
import { renderChainWhip } from '../render/sprites_weapons.js';
import { ACTIONS } from '../systems/input.js';
import { PI, TWO_PI, clamp, lerp } from '../utils/math.js';

export class Hunter {
  constructor(x = 64, y = 142) {
    this.name = HUNTER_CONFIG.name || 'Valerius Vance';
    this.active = true;

    this.standingWidth = HUNTER_CONFIG.width || 14;
    this.standingHeight = HUNTER_CONFIG.height || 34;
    this.crouchHeight = HUNTER_CONFIG.crouchHeight || 22;

    this.width = this.standingWidth;
    this.height = this.standingHeight;
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.centerX = x + this.width * 0.5;
    this.centerY = y + this.height * 0.5;

    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.grounded = true;
    this.crouching = false;
    this.inWater = false;
    this.onStairs = false;
    this.activeStair = null;
    this.stairT = 0;
    this.ridingPlatform = null;
    this.dropThroughTimer = 0;
    this.coyoteTimer = 0;

    // Health, Hearts, Sub-Weapons & Score
    this.maxHp = HUNTER_CONFIG.maxHp || 16;
    this.hp = this.maxHp;
    this.maxHearts = HUNTER_CONFIG.maxHearts || 99;
    this.hearts = HUNTER_CONFIG.startingHearts || 25;
    this.score = 0;

    this.unlockedSubweapons = [...SUBWEAPON_ORDER];
    this.currentSubweapon = 'AXE';
    this.subweaponCooldown = 0;
    this.throwAnimTimer = 0;

    // Grapple Ring Swing State
    this.isGrappling = false;
    this.activeGrappleRing = null;
    this.grappleCooldown = 0;

    // Damage, Invulnerability, Death & Victory States
    this.hurtTimer = 0;
    this.invulnTimer = 0;
    this.dead = false;
    this.deathTimer = 0;
    this.victory = false;
    this.directorImmortal = false;

    // Animation State
    this.animName = 'IDLE';
    this.animTimer = 0;
    this.stepSfxTimer = 0;

    // 8-Directional Morningstar Whip & Free-Whirl Chain Physics State
    this.whipState = this._createWhipState();
  }

  _createWhipState() {
    const numNodes = HUNTER_CONFIG.whipChainSegments || 9;
    const nodes = [];
    for (let i = 0; i < numNodes; i++) {
      nodes.push({ x: this.centerX, y: this.centerY, prevX: this.centerX, prevY: this.centerY });
    }
    return {
      active: false,
      mode: 'NONE', // 'NONE', 'STRIKE', 'BRANDISH', 'GRAPPLE'
      phase: 'NONE', // 'NONE', 'WINDUP', 'ACTIVE', 'RECOVERY', 'BRANDISH'
      dir: 'RIGHT',
      relativePose: 'FORWARD',
      dx: 1,
      dy: 0,
      angle: 0,
      timer: 0,
      progress: 0,
      reach: HUNTER_CONFIG.whipReach || 54,
      damage: HUNTER_CONFIG.whipDamage || 4,
      tipDamage: HUNTER_CONFIG.whipTipDamage || 6,
      handX: this.centerX,
      handY: this.centerY,
      tipX: this.centerX,
      tipY: this.centerY,
      prevTipX: this.centerX,
      prevTipY: this.centerY,
      brandishAngle: 0,
      spinVel: HUNTER_CONFIG.brandishSpinSpeed || 14.5,
      nodes,
      trail: [],
      grappling: false,
      brandishing: false,
      grappleX: 0,
      grappleY: 0,
      hitRegistry: new Map()
    };
  }

  setPosition(x, y, facing = 1) {
    this.crouching = false;
    this.width = this.standingWidth;
    this.height = this.standingHeight;
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.vx = 0;
    this.vy = 0;
    this.facing = facing >= 0 ? 1 : -1;
    this.onStairs = false;
    this.activeStair = null;
    this.isGrappling = false;
    if (this.activeGrappleRing) {
      this.activeGrappleRing.latched = false;
      this.activeGrappleRing = null;
    }
    this._cancelWhip();
    this._syncCenters();
  }

  respawn(x, y, facing = 1) {
    this.dead = false;
    this.victory = false;
    this.hp = this.maxHp;
    this.hearts = Math.max(15, this.hearts);
    this.hurtTimer = 0;
    this.invulnTimer = 1.2;
    this.setPosition(x, y, facing);
  }

  _syncCenters() {
    this.centerX = this.x + this.width * 0.5;
    this.centerY = this.y + this.height * 0.5;
  }

  addScore(points = 100) {
    this.score += Math.max(0, Math.round(points));
  }

  addHearts(count = 1) {
    this.hearts = clamp(this.hearts + count, 0, this.maxHearts);
  }

  heal(amount = 4) {
    this.hp = clamp(this.hp + amount, 0, this.maxHp);
  }

  unlockAndEquipSubweapon(subKey) {
    if (!SUBWEAPONS[subKey]) return;
    if (!this.unlockedSubweapons.includes(subKey)) {
      this.unlockedSubweapons.push(subKey);
    }
    this.currentSubweapon = subKey;
  }

  cycleSubweapon(audio = null) {
    const idx = SUBWEAPON_ORDER.indexOf(this.currentSubweapon);
    const nextIdx = (idx + 1) % SUBWEAPON_ORDER.length;
    this.currentSubweapon = SUBWEAPON_ORDER[nextIdx];
    if (audio) audio.playSfx('PICKUP_HEART', this.centerX);
  }

  // ==========================================================================
  // MAIN PER-FRAME HUNTER UPDATE
  // ==========================================================================

  update(dt = 1 / 60, context = {}) {
    const { input, level, physics, projectiles, particles, atmosphere, camera, audio } = context;
    const clampedDt = clamp(dt, 0.001, 0.05);

    this.animTimer += clampedDt;
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - clampedDt);
    if (this.subweaponCooldown > 0)
      this.subweaponCooldown = Math.max(0, this.subweaponCooldown - clampedDt);
    if (this.grappleCooldown > 0)
      this.grappleCooldown = Math.max(0, this.grappleCooldown - clampedDt);
    if (this.dropThroughTimer > 0)
      this.dropThroughTimer = Math.max(0, this.dropThroughTimer - clampedDt);
    if (this.throwAnimTimer > 0)
      this.throwAnimTimer = Math.max(0, this.throwAnimTimer - clampedDt);

    // 1. Victory Pose in Moonlight
    if (this.victory) {
      this._cancelWhip();
      this.vx = 0;
      if (physics && level) {
        physics.stepEntity(this, clampedDt, level, { isHunter: true, particles, audio, camera });
      }
      this._setAnim('VICTORY');
      return;
    }

    // 2. Fallen / Death State
    if (this.dead) {
      this._cancelWhip();
      this.deathTimer = Math.max(0, this.deathTimer - clampedDt);
      this.vx *= 0.88;
      if (physics && level) {
        physics.stepEntity(this, clampedDt, level, { isHunter: true });
      }
      this._setAnim('HURT');
      return;
    }

    // 3. Hurt Knockback Recovery
    if (this.hurtTimer > 0) {
      this.hurtTimer = Math.max(0, this.hurtTimer - clampedDt);
      if (physics && level) {
        physics.stepEntity(this, clampedDt, level, { isHunter: true });
      }
      this._setAnim('HURT');
      return;
    }

    // 4. Switch Sub-Weapon (V)
    if (input && input.isPressed(ACTIONS.SWITCH_SUB)) {
      this.cycleSubweapon(audio);
    }

    // 5. Check Grapple Ring Latch & Pendulum Swing (Up + X)
    if (this.isGrappling && this.activeGrappleRing) {
      this._updateGrappleSwing(clampedDt, input, level, audio, particles);
      return;
    } else if (
      this.grappleCooldown <= 0 &&
      input &&
      input.isGrappleCommand(true) &&
      level &&
      level.gimmicks
    ) {
      const ring = level.gimmicks.findNearestGrappleRing(this.centerX, this.centerY, 14);
      if (ring) {
        this._beginGrappleLatch(ring, audio, particles);
        return;
      }
    }

    // 6. Update Active Whip Strike / Free Chain Brandish
    this._updateWhipAndSubweapons(clampedDt, input, projectiles, particles, atmosphere, camera, audio);

    // 7. Diagonal Gothic Staircase Climbing & Mounting
    if (this.onStairs && this.activeStair && physics && level) {
      let stairIntent = 0;
      if (input) {
        if (input.axisY < 0) stairIntent = 1;
        else if (input.axisY > 0) stairIntent = -1;
        else if (input.axisX !== 0) {
          stairIntent = input.axisX === this.activeStair.ascendDirX ? 1 : -1;
        }
      }
      if (!this.whipState.active || this.whipState.mode === 'BRANDISH') {
        physics.updateEntityOnStairs(this, clampedDt, level, stairIntent);
      } else {
        physics.updateEntityOnStairs(this, clampedDt, level, 0);
      }
      this._updateAnimationState(clampedDt, audio);
      this._updateWhipNodes(clampedDt);
      return;
    } else if (
      this.grounded &&
      !this.whipState.active &&
      input &&
      input.axisY !== 0 &&
      physics &&
      level
    ) {
      if (physics.tryMountStairs(this, level, input.axisY)) {
        this._updateAnimationState(clampedDt, audio);
        this._updateWhipNodes(clampedDt);
        return;
      }
    }

    // 8. Standard Platforming Movement, Crouching & Jumping
    this._updatePlatformingMovement(clampedDt, input, level, physics, particles, audio, camera);

    // 9. Check Environmental Spike Hazards
    if (physics && level) {
      const hazard = physics.checkHazards(this, level);
      if (hazard) {
        this.takeDamage(hazard.damage, hazard.x, audio, particles, camera);
      }
    }

    // 10. Sync Animation & Chain Whip Nodes
    this._updateAnimationState(clampedDt, audio);
    this._updateWhipNodes(clampedDt);
  }

  // ==========================================================================
  // GRAPPLE SWING MECHANICS
  // ==========================================================================

  _beginGrappleLatch(ring, audio, particles) {
    this._StandUpIfCrouching();
    this.isGrappling = true;
    this.activeGrappleRing = ring;
    this.grounded = false;
    this.onStairs = false;
    ring.beginSwing(this.centerX, this.centerY, this.vx, this.vy);

    this.whipState.active = true;
    this.whipState.mode = 'GRAPPLE';
    this.whipState.grappling = true;
    this.whipState.grappleX = ring.x;
    this.whipState.grappleY = ring.y;

    if (audio) audio.playSfx('GRAPPLE_LATCH', ring.x);
    if (particles) particles.spawnDeflectSpark(ring.x, ring.y, 0, 1);
  }

  _updateGrappleSwing(dt, input, level, audio, particles) {
    const ring = this.activeGrappleRing;
    const axisX = input ? input.axisX : 0;
    if (axisX !== 0) this.facing = axisX > 0 ? 1 : -1;

    const swingPos = ring.stepSwing(dt, axisX);
    this.prevX = this.x;
    this.prevY = this.y;
    this.x = swingPos.x - this.width * 0.5;
    this.y = swingPos.y - this.height * 0.45;
    this.vx = swingPos.vx;
    this.vy = swingPos.vy;
    this._syncCenters();

    this.whipState.active = true;
    this.whipState.mode = 'GRAPPLE';
    this.whipState.grappling = true;
    this.whipState.handX = this.centerX + this.facing * 4;
    this.whipState.handY = this.y + 4;
    this.whipState.grappleX = ring.x;
    this.whipState.grappleY = ring.y;

    this._setAnim('GRAPPLE_SWING');

    // Release grapple on Jump press
    if (input && input.consumeJumpBuffer()) {
      const launch = ring.endSwing(this.facing);
      this.vx = launch.vx;
      this.vy = launch.vy;
      this.isGrappling = false;
      this.activeGrappleRing = null;
      this.grappleCooldown = 0.28;
      this._cancelWhip();
      if (audio) audio.playSfx('HUNTER_JUMP', this.centerX);
    }
  }

  // ==========================================================================
  // 8-DIRECTIONAL MORNINGSTAR WHIP, FREE BRANDISH & SUB-WEAPONS
  // ==========================================================================

  _updateWhipAndSubweapons(dt, input, projectiles, particles, atmosphere, camera, audio) {
    const ws = this.whipState;

    // A. Secondary Sub-Weapon Throw (C / L)
    if (
      !ws.active &&
      this.subweaponCooldown <= 0 &&
      input &&
      input.consumeSubweaponBuffer() &&
      projectiles
    ) {
      const subDef = SUBWEAPONS[this.currentSubweapon] || SUBWEAPONS.AXE;
      if (this.hearts >= subDef.cost) {
        this.hearts -= subDef.cost;
        this.subweaponCooldown = subDef.cooldown || 0.32;
        this.throwAnimTimer = 0.22;

        if (this.currentSubweapon === 'HOLY_RELIC') {
          projectiles.triggerHolyRelicBlast(this.centerX, this.centerY, {
            audio,
            particles,
            atmosphere,
            camera
          });
        } else {
          projectiles.spawnSubweapon(
            this.currentSubweapon,
            this.centerX + this.facing * 10,
            this.y + 12,
            this.facing,
            audio
          );
        }
        return;
      }
    }

    // B. Start a New 8-Directional Morningstar Strike
    if (!ws.active && input && input.consumeAttackBuffer()) {
      const aim = input.resolveWhipAim(this.facing, this.grounded);
      this.facing = aim.facing;

      ws.active = true;
      ws.mode = 'STRIKE';
      ws.phase = 'WINDUP';
      ws.dir = aim.dirKey;
      ws.relativePose = aim.relativePose;
      ws.dx = aim.dx;
      ws.dy = aim.dy;
      ws.angle = aim.angle;
      ws.timer = 0;
      ws.progress = 0;
      ws.brandishing = false;
      ws.grappling = false;
      ws.hitRegistry.clear();

      if (audio) audio.playSfx('WHIP_SWING', this.centerX);
      return;
    }

    if (!ws.active) return;

    // C. Advance Active Whip Strike or Held-Button Free Chain Brandish
    ws.timer += dt;

    if (ws.mode === 'STRIKE') {
      const windupDur = HUNTER_CONFIG.whipWindupTime || 0.08;
      const activeDur = HUNTER_CONFIG.whipActiveTime || 0.15;
      const recovDur = HUNTER_CONFIG.whipRecoveryTime || 0.08;

      if (ws.phase === 'WINDUP') {
        ws.progress = clamp(ws.timer / windupDur, 0, 1);
        if (ws.timer >= windupDur) {
          ws.phase = 'ACTIVE';
          ws.timer = 0;
          ws.progress = 0;
        }
      } else if (ws.phase === 'ACTIVE') {
        ws.progress = clamp(ws.timer / activeDur, 0, 1);
        if (ws.timer >= activeDur) {
          // If player continues holding Attack, transition seamlessly into Free Chain Whirl!
          if (input && input.isDown(ACTIONS.ATTACK) && input.getHoldTime(ACTIONS.ATTACK) >= 0.2) {
            ws.mode = 'BRANDISH';
            ws.phase = 'BRANDISH';
            ws.brandishing = true;
            ws.brandishAngle = ws.angle;
            ws.timer = 0;
            ws.trail.length = 0;
          } else {
            ws.phase = 'RECOVERY';
            ws.timer = 0;
            ws.progress = 0;
          }
        }
      } else if (ws.phase === 'RECOVERY') {
        ws.progress = clamp(ws.timer / recovDur, 0, 1);
        if (ws.timer >= recovDur) {
          this._cancelWhip();
        }
      }
    } else if (ws.mode === 'BRANDISH') {
      // Free-Whirl Chain Shield while Attack is held
      if (!input || !input.isDown(ACTIONS.ATTACK)) {
        this._cancelWhip();
        return;
      }

      if (input.axisX !== 0) {
        this.facing = input.axisX > 0 ? 1 : -1;
      }

      const spinDir = this.facing >= 0 ? 1 : -1;
      ws.spinVel = spinDir * (HUNTER_CONFIG.brandishSpinSpeed || 14.5);
      ws.brandishAngle = (ws.brandishAngle + ws.spinVel * dt) % TWO_PI;
      ws.dx = Math.cos(ws.brandishAngle);
      ws.dy = Math.sin(ws.brandishAngle);

      if (Math.floor((ws.timer - dt) * 7) !== Math.floor(ws.timer * 7) && audio) {
        audio.playSfx('BRANDISH_SPIN', this.centerX);
      }
    }
  }

  _cancelWhip() {
    const ws = this.whipState;
    ws.active = false;
    ws.mode = 'NONE';
    ws.phase = 'NONE';
    ws.grappling = false;
    ws.brandishing = false;
    ws.trail.length = 0;
    ws.hitRegistry.clear();
  }

  _updateWhipNodes(dt) {
    const ws = this.whipState;
    const dirInfo = WHIP_DIRS[ws.dir] || WHIP_DIRS.RIGHT;

    ws.handX = this.centerX + (ws.active ? dirInfo.handOffsetX : this.facing * 8);
    ws.handY =
      this.y +
      this.height +
      (this.crouching ? -14 : ws.active ? dirInfo.handOffsetY : -14);

    ws.prevTipX = ws.tipX;
    ws.prevTipY = ws.tipY;

    if (!ws.active) {
      ws.tipX = ws.handX;
      ws.tipY = ws.handY;
      for (let i = 0; i < ws.nodes.length; i++) {
        ws.nodes[i].x = ws.handX;
        ws.nodes[i].y = ws.handY;
      }
      return;
    }

    const numNodes = ws.nodes.length;
    const maxReach = ws.reach || 54;

    if (ws.mode === 'BRANDISH') {
      const bReach = maxReach * 0.85;
      for (let i = 0; i < numNodes; i++) {
        const t = (i + 1) / numNodes;
        const lag = ws.brandishAngle - (1 - t) * 0.55 * Math.sign(ws.spinVel || 1);
        const r = t * bReach;
        ws.nodes[i].prevX = ws.nodes[i].x;
        ws.nodes[i].prevY = ws.nodes[i].y;
        ws.nodes[i].x = ws.handX + Math.cos(lag) * r;
        ws.nodes[i].y = ws.handY + Math.sin(lag) * r;
      }
      const tip = ws.nodes[numNodes - 1];
      ws.tipX = tip.x;
      ws.tipY = tip.y;

      ws.trail.push({ x: ws.tipX, y: ws.tipY });
      if (ws.trail.length > 7) ws.trail.shift();
      return;
    }

    // 8-Directional Strike Node Interpolation
    let ext = 1.0;
    if (ws.phase === 'WINDUP') {
      ext = -0.22;
    } else if (ws.phase === 'ACTIVE') {
      ext = clamp(ws.progress * 1.45, 0.3, 1.0);
    } else if (ws.phase === 'RECOVERY') {
      ext = clamp(1.0 - ws.progress * 0.65, 0.35, 1.0);
    }

    const reach = maxReach * ext;
    ws.tipX = ws.handX + ws.dx * reach;
    ws.tipY = ws.handY + ws.dy * reach;

    const perpX = -ws.dy;
    const perpY = ws.dx;
    const waveAmp = ws.phase === 'ACTIVE' ? (1 - Math.abs(ext)) * 8 : 0;

    for (let i = 0; i < numNodes; i++) {
      const t = (i + 1) / numNodes;
      const wave = Math.sin(t * PI * 2 + ws.progress * PI * 3) * waveAmp * Math.sin(t * PI);
      ws.nodes[i].prevX = ws.nodes[i].x;
      ws.nodes[i].prevY = ws.nodes[i].y;
      ws.nodes[i].x = lerp(ws.handX, ws.tipX, t) + perpX * wave;
      ws.nodes[i].y = lerp(ws.handY, ws.tipY, t) + perpY * wave;
    }
  }

  // ==========================================================================
  // PLATFORMING MOVEMENT, CROUCHING & JUMPING
  // ==========================================================================

  _updatePlatformingMovement(dt, input, level, physics, particles, audio, camera) {
    if (this.grounded) {
      this.coyoteTimer = HUNTER_CONFIG.coyoteTime || 0.085;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    const axisX = input ? input.axisX : 0;
    const downHeld = input ? input.isDown(ACTIONS.DOWN) : false;

    // 1. One-Way Ledge Drop-Through (Down + Jump)
    if (
      this.grounded &&
      downHeld &&
      input &&
      input.isPressed(ACTIONS.JUMP) &&
      level &&
      (level.isOneWayAtPixel(this.centerX, this.y + this.height + 2) ||
        (this.ridingPlatform && this.ridingPlatform.oneWay))
    ) {
      input.consumeJumpBuffer();
      this.dropThroughTimer = 0.22;
      this.grounded = false;
      this.ridingPlatform = null;
      this.y += 2;
      this.vy = 45;
      this._StandUpIfCrouching();
    }

    // 2. Crouch vs. Stand State
    if (this.grounded && downHeld && (!this.whipState.active || this.crouching)) {
      if (!this.crouching) {
        this.y += this.standingHeight - this.crouchHeight;
        this.height = this.crouchHeight;
        this.crouching = true;
      }
    } else if (this.crouching && (!downHeld || !this.grounded)) {
      this._StandUpIfCrouching();
    }

    // 3. Horizontal Velocity
    const lockGroundedStrike =
      this.grounded && this.whipState.active && this.whipState.mode === 'STRIKE';

    if (this.crouching || lockGroundedStrike) {
      const friction = HUNTER_CONFIG.crouchSlideFriction || 460;
      if (Math.abs(this.vx) <= friction * dt) {
        this.vx = 0;
      } else {
        this.vx -= Math.sign(this.vx) * friction * dt;
      }
      if (axisX !== 0 && !this.whipState.active) {
        this.facing = axisX > 0 ? 1 : -1;
      }
    } else {
      const walkSpeed =
        (HUNTER_CONFIG.walkSpeed || 88) *
        (this.whipState.mode === 'BRANDISH' ? 0.68 : 1.0);
      this.vx = axisX * walkSpeed;
      if (axisX !== 0 && !this.whipState.active) {
        this.facing = axisX > 0 ? 1 : -1;
      }
    }

    // 4. Jump Execution & Variable Jump Release Damping
    if (
      (this.grounded || this.coyoteTimer > 0) &&
      !lockGroundedStrike &&
      input &&
      input.consumeJumpBuffer()
    ) {
      this._StandUpIfCrouching();
      this.vy = HUNTER_CONFIG.jumpVelocity || -242;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.ridingPlatform = null;
      if (audio) audio.playSfx('HUNTER_JUMP', this.centerX);
    } else if (
      !this.grounded &&
      this.vy < -60 &&
      input &&
      input.isReleased(ACTIONS.JUMP)
    ) {
      this.vy *= HUNTER_CONFIG.jumpReleaseDamping || 0.55;
    }

    // 5. Step Physics & World Collision
    if (physics && level) {
      physics.stepEntity(this, dt, level, {
        isHunter: true,
        dropThrough: this.dropThroughTimer > 0,
        particles,
        audio,
        camera
      });
    }
  }

  _StandUpIfCrouching() {
    if (!this.crouching) return;
    this.y -= this.standingHeight - this.crouchHeight;
    this.height = this.standingHeight;
    this.crouching = false;
  }

  // ==========================================================================
  // DAMAGE & ANIMATION RESOLUTION
  // ==========================================================================

  takeDamage(amount = 3, sourceX = this.centerX, audio = null, particles = null, camera = null) {
    if (this.dead || this.victory || this.invulnTimer > 0) return false;

    if (this.directorImmortal) {
      this.hp = Math.max(8, this.hp - 1);
      this.invulnTimer = 0.55;
      if (particles) particles.spawnBloodBurst(this.centerX, this.centerY, 0, -1, 5);
      return true;
    }

    this.hp = Math.max(0, this.hp - amount);
    this.invulnTimer = HUNTER_CONFIG.hurtInvulnTime || 1.05;
    this.hurtTimer = 0.28;
    this.onStairs = false;
    this.activeStair = null;
    this.isGrappling = false;
    if (this.activeGrappleRing) {
      this.activeGrappleRing.latched = false;
      this.activeGrappleRing = null;
    }
    this._StandUpIfCrouching();
    this._cancelWhip();

    const pushDir = this.centerX >= sourceX ? 1 : -1;
    this.vx = pushDir * (HUNTER_CONFIG.hurtKnockbackX || 85);
    this.vy = HUNTER_CONFIG.hurtKnockbackY || -155;
    this.grounded = false;

    if (audio) audio.playSfx('HUNTER_HURT', this.centerX);
    if (particles) particles.spawnBloodBurst(this.centerX, this.centerY, pushDir, -1, 8);
    if (camera) camera.addShake(3.2, 0.2);

    if (this.hp <= 0) {
      this.dead = true;
      this.deathTimer = 1.8;
    }
    return true;
  }

  _setAnim(name) {
    if (this.animName !== name) {
      this.animName = name;
      this.animTimer = 0;
    }
  }

  _updateAnimationState(dt, audio = null) {
    if (this.whipState.active) {
      if (this.whipState.mode === 'BRANDISH') {
        this._setAnim('BRANDISH');
        return;
      }
      if (this.crouching) {
        this._setAnim('CROUCH_ATTACK');
        return;
      }
      const pose = this.whipState.relativePose || 'FORWARD';
      if (pose === 'UP') this._setAnim('ATTACK_UP');
      else if (pose === 'UP_FORWARD') this._setAnim('ATTACK_UP_RIGHT');
      else if (pose === 'DOWN') this._setAnim('ATTACK_DOWN');
      else if (pose === 'DOWN_FORWARD') this._setAnim('ATTACK_DOWN_RIGHT');
      else this._setAnim('ATTACK_RIGHT');
      return;
    }

    if (this.throwAnimTimer > 0) {
      this._setAnim('THROW_SUB');
      return;
    }

    if (this.onStairs) {
      this._setAnim(this.vy <= 0 ? 'STAIRS_ASCEND' : 'STAIRS_DESCEND');
      return;
    }

    if (!this.grounded) {
      this._setAnim(this.vy < 0 ? 'JUMP_RISE' : 'JUMP_FALL');
      return;
    }

    if (this.crouching) {
      this._setAnim('CROUCH');
      return;
    }

    if (Math.abs(this.vx) > 6) {
      this._setAnim('WALK');
      this.stepSfxTimer -= dt;
      if (this.stepSfxTimer <= 0) {
        this.stepSfxTimer = 0.28;
        if (audio) audio.playSfx('HUNTER_STEP', this.centerX);
      }
    } else {
      this._setAnim('IDLE');
      this.stepSfxTimer = 0.08;
    }
  }

  // ==========================================================================
  // RENDERING
  // ==========================================================================

  render(ctx, camera, atlas) {
    if (!ctx || !camera || !atlas) return;

    // Invulnerability flicker
    if (this.invulnTimer > 0 && !this.hurtTimer && (Math.floor(this.invulnTimer * 24) & 1) === 1) {
      renderChainWhip(ctx, this, this.whipState, camera);
      return;
    }

    const isFlash = this.hurtTimer > 0.14;
    const frame = atlas.getHunterFrame(this.animName, this.facing, isFlash, this.animTimer);

    const drawX = Math.round(this.x + (HUNTER_CONFIG.spriteOffsetX || -25) - camera.x);
    const drawY = Math.round(
      this.y +
        (this.crouching
          ? (HUNTER_CONFIG.spriteOffsetY || -10) - (this.standingHeight - this.crouchHeight)
          : HUNTER_CONFIG.spriteOffsetY || -10) -
        camera.y
    );

    if (frame && frame.canvas) {
      ctx.drawImage(frame.canvas, drawX, drawY);
    }

    // Render Enchanted Morningstar Chain Whip
    renderChainWhip(ctx, this, this.whipState, camera);
  }
}