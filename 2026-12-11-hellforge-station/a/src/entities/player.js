import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { PLAYER_TUNING } from '../data/tuning.js';
import { makePlayerBody } from '../systems/physics.js';
import { clamp, damp, lerp } from '../core/math.js';

const _wish = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _impulse = new THREE.Vector3();
const _eye = new THREE.Vector3();

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') return target.set(value.x || 0, value.y || 0, value.z || 0);
  return target.set(0, 0, 0);
}

export class Player {
  constructor(physics, events) {
    this.physics = physics;
    this.events = events;
    this.body = makePlayerBody([0, 0.08, 0]);
    this.physics?.registerBody?.(this.body);
    this.position = this.body.position;
    this.velocity = this.body.velocity;
    this.maxHealth = PLAYER_TUNING.maxHealth;
    this.maxArmour = PLAYER_TUNING.maxArmour;
    this.maxAmmo = { ...PLAYER_TUNING.maxAmmo };
    this.health = PLAYER_TUNING.startingHealth;
    this.armour = PLAYER_TUNING.startingArmour;
    this.ammo = { ...PLAYER_TUNING.startingAmmo };
    this.dead = false;
    this.hasSpawned = false;
    this.yaw = 0;
    this.pitch = 0;
    this.speed = 0;
    this.horizontalSpeed = 0;
    this.grounded = false;
    this.airJumpsUsed = 0;
    this.coyoteRemaining = 0;
    this.jumpBufferRemaining = 0;
    this.dashRemaining = 0;
    this.dashCooldownRemaining = 0;
    this.dashDirection = new THREE.Vector3(0, 0, -1);
    this.invulnerabilityRemaining = 0;
    this.lavaDamageRemaining = 0;
    this.jumpLatch = false;
    this.dashLatch = false;
    this.bobPhase = 0;
    this.bobWeight = 0;
    this.landKick = 0;
    this.damageKick = 0;
    this.damageRoll = 0;
    this.currentFOV = PLAYER_TUNING.baseFOV;
    this.targetFOV = PLAYER_TUNING.baseFOV;
    this.sprinting = false;
    this.dashing = false;
    this.lastFallSpeed = 0;
    this.lastGrounded = false;
    this.distanceTravelled = 0;
    this.roomId = 'corridor';
    this.controlEnabled = true;
    this.movementEnabled = true;
    this.godMode = false;

    // Director mode is non-lethal, not invulnerable. Fireballs, charges, lava
    // and scripted hits now produce real armour loss, health loss, pickups,
    // directional HUD feedback and chromatic hit flashes without ending a tour.
    this.cinematicMode = false;
    this.lastInput = null;
    this.camera = null;
  }

  spawn(position, yaw = this.yaw) {
    vector(position, this.body.position);
    this.body.previousPosition.copy(this.body.position);
    this.body.renderPosition.copy(this.body.position);
    this.body.velocity.set(0, 0, 0);
    this.body.grounded = false;
    this.body.wasGrounded = false;
    this.body.groundHandle = null;
    this.body.collisions = [];
    this.body.active = true;
    this.yaw = Number.isFinite(yaw) ? yaw : 0;
    this.pitch = 0;
    this.airJumpsUsed = 0;
    this.coyoteRemaining = 0;
    this.jumpBufferRemaining = 0;
    this.dashRemaining = 0;
    this.dashCooldownRemaining = 0;
    this.dashing = false;
    this.speed = 0;
    this.horizontalSpeed = 0;
    this.landKick = 0;
    this.hasSpawned = true;
    return this;
  }

  teleport(position, yaw = this.yaw) {
    return this.spawn(position, yaw);
  }

  getForward(out = _forward) {
    const cosPitch = Math.cos(this.pitch);
    return out.set(
      Math.sin(this.yaw) * cosPitch,
      Math.sin(this.pitch),
      Math.cos(this.yaw) * cosPitch
    ).normalize();
  }

  getAimDirection(out = _forward) {
    return this.getForward(out);
  }

  getEyePosition(out = _eye) {
    out.copy(this.body.position);
    out.y += PLAYER_TUNING.eyeHeight;
    return out;
  }

  performJump(doubleJump = false) {
    if (this.dead) return false;
    if (doubleJump) {
      this.body.velocity.y = PLAYER_TUNING.doubleJumpSpeed;
      this.airJumpsUsed++;
    } else {
      this.body.velocity.y = PLAYER_TUNING.jumpSpeed;
      this.airJumpsUsed = 0;
    }
    this.body.grounded = false;
    this.body.groundHandle = null;
    this.coyoteRemaining = 0;
    this.jumpBufferRemaining = 0;
    this.events?.emit(EVENTS.PLAYER_JUMP, {
      double: doubleJump,
      position: this.body.position.toArray(),
      velocity: this.body.velocity.toArray()
    });
    this.events?.emit(EVENTS.PARTICLE, {
      type: doubleJump ? 'sparks' : 'dust',
      position: [this.body.position.x, this.body.position.y + 0.08, this.body.position.z],
      count: doubleJump ? 12 : 5,
      power: doubleJump ? 0.45 : 0.2
    });
    return true;
  }

  requestJump() {
    if (this.body.grounded || this.coyoteRemaining > 0) return this.performJump(false);
    if (this.airJumpsUsed < 1) return this.performJump(true);
    this.jumpBufferRemaining = PLAYER_TUNING.jumpBuffer;
    return false;
  }

  performDash(direction) {
    if (this.dashCooldownRemaining > 0 || this.dead) return false;
    this.dashDirection.copy(direction);
    this.dashDirection.y = 0;
    if (this.dashDirection.lengthSq() < 0.001) {
      this.dashDirection.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    } else {
      this.dashDirection.normalize();
    }
    this.dashRemaining = PLAYER_TUNING.dashDuration;
    this.dashCooldownRemaining = PLAYER_TUNING.dashCooldown;
    this.dashing = true;
    this.body.velocity.x = this.dashDirection.x * PLAYER_TUNING.dashSpeed;
    this.body.velocity.z = this.dashDirection.z * PLAYER_TUNING.dashSpeed;
    this.body.velocity.y = Math.max(0, this.body.velocity.y * PLAYER_TUNING.dashVerticalScale);
    this.invulnerabilityRemaining = Math.max(
      this.invulnerabilityRemaining,
      PLAYER_TUNING.dashDuration * 0.65
    );
    this.events?.emit(EVENTS.PLAYER_DASH, {
      position: this.body.position.toArray(),
      direction: this.dashDirection.toArray(),
      speed: PLAYER_TUNING.dashSpeed
    });
    this.events?.emit(EVENTS.PARTICLE, {
      type: 'smoke',
      position: [this.body.position.x, this.body.position.y + 0.35, this.body.position.z],
      direction: this.dashDirection.clone().multiplyScalar(-1).toArray(),
      count: 4,
      power: 0.3
    });
    return true;
  }

  applyInput(input, dt, camera) {
    if (!input || this.dead) return;
    this.lastInput = input;
    this.camera = camera || this.camera;

    if (Number.isFinite(input.yaw)) this.yaw = input.yaw;
    if (Number.isFinite(input.pitch)) this.pitch = clamp(input.pitch, -1.48, 1.48);
    if (input.lookX || input.lookY) {
      this.yaw -= (input.lookX || 0) * PLAYER_TUNING.mouseSensitivity;
      this.pitch = clamp(
        this.pitch - (input.lookY || 0) * PLAYER_TUNING.mouseSensitivity,
        -1.48,
        1.48
      );
    }

    const jumpEdge = Boolean(input.jumpPressed) && !this.jumpLatch;
    const dashEdge = Boolean(input.dashPressed) && !this.dashLatch;
    this.jumpLatch = Boolean(input.jumpPressed || input.jump);
    this.dashLatch = Boolean(input.dashPressed || input.dash);
    if (jumpEdge) this.requestJump();

    _wish.set(0, 0, 0);
    if (input.moveVector || input.worldMove || input.direction) {
      vector(input.moveVector || input.worldMove || input.direction, _wish);
      _wish.y = 0;
      if (_wish.lengthSq() > 1) _wish.normalize();
    } else {
      const moveX = clamp(input.moveX ?? (Number(input.right) - Number(input.left)), -1, 1);
      const moveY = clamp(input.moveY ?? (Number(input.forward) - Number(input.backward)), -1, 1);
      _forward.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      _right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
      _wish.addScaledVector(_forward, moveY).addScaledVector(_right, moveX);
      if (_wish.lengthSq() > 1) _wish.normalize();
      if (moveY < 0) _wish.multiplyScalar(PLAYER_TUNING.backwardSpeedScale);
    }

    if (dashEdge) {
      if (input.dashDirection) vector(input.dashDirection, _impulse);
      else _impulse.copy(_wish);
      this.performDash(_impulse);
    }

    this.sprinting = Boolean(input.sprint) && _wish.lengthSq() > 0.05;
    const maxSpeed = this.sprinting ? PLAYER_TUNING.sprintSpeed : PLAYER_TUNING.moveSpeed;
    const acceleration = this.body.grounded
      ? PLAYER_TUNING.groundAcceleration
      : PLAYER_TUNING.airAcceleration;

    if (this.dashRemaining <= 0 && this.movementEnabled && this.controlEnabled) {
      const desiredX = _wish.x * maxSpeed;
      const desiredZ = _wish.z * maxSpeed;
      if (_wish.lengthSq() > 0.001) {
        this.body.velocity.x = damp(
          this.body.velocity.x,
          desiredX,
          acceleration / Math.max(1, maxSpeed),
          dt
        );
        this.body.velocity.z = damp(
          this.body.velocity.z,
          desiredZ,
          acceleration / Math.max(1, maxSpeed),
          dt
        );
      } else {
        const friction = this.body.grounded
          ? PLAYER_TUNING.groundFriction
          : PLAYER_TUNING.airFriction;
        this.body.velocity.x = damp(this.body.velocity.x, 0, friction, dt);
        this.body.velocity.z = damp(this.body.velocity.z, 0, friction, dt);
      }
    }

    if (input.scriptedVelocity) {
      vector(input.scriptedVelocity, _impulse);
      this.body.velocity.x = _impulse.x;
      this.body.velocity.z = _impulse.z;
      if (Number.isFinite(_impulse.y)) this.body.velocity.y = _impulse.y;
    }

    this.targetFOV = this.dashRemaining > 0
      ? PLAYER_TUNING.sprintFOV + PLAYER_TUNING.dashFOV
      : this.sprinting
        ? PLAYER_TUNING.sprintFOV
        : PLAYER_TUNING.baseFOV;
    if (camera) this.updateCamera(camera, dt, 1);
  }

  addImpulse(velocity) {
    vector(velocity, _impulse);
    this.body.velocity.add(_impulse);
    if (Math.abs(_impulse.y) > 0.01) {
      this.body.grounded = false;
      this.body.groundHandle = null;
      this.coyoteRemaining = 0;
    }
    return this;
  }

  damage(amount, info = {}) {
    if (this.dead || this.godMode || amount <= 0) return 0;
    if (this.invulnerabilityRemaining > 0 && !info.ignoreInvulnerability) return 0;

    let incoming = Math.max(0, amount);
    if (info.selfDamage) {
      incoming *= PLAYER_TUNING.rocketJumpSelfDamageScale /
        Math.max(0.001, WEAPON_SELF_SCALE(info));
    }

    let absorbed = 0;
    if (this.armour > 0 && !info.bypassArmour) {
      absorbed = Math.min(this.armour, incoming * PLAYER_TUNING.armourAbsorption);
      this.armour -= absorbed;
      incoming -= absorbed;
    }

    const dealt = Math.min(this.health, incoming);
    this.health = Math.max(this.cinematicMode ? 1 : 0, this.health - incoming);
    this.invulnerabilityRemaining = Math.max(
      this.invulnerabilityRemaining,
      info.invulnerability ?? PLAYER_TUNING.damageInvulnerability
    );
    this.damageKick = Math.min(1, this.damageKick + dealt * 0.018 + 0.15);
    this.damageRoll = clamp(
      this.damageRoll + (info.direction?.x || this.randomSign()) * 0.08,
      -0.25,
      0.25
    );

    const sourcePosition = info.sourcePosition || info.point ||
      info.source?.body?.position || info.source?.position;
    this.events?.emit(EVENTS.PLAYER_DAMAGE, {
      amount: dealt + absorbed,
      healthDamage: dealt,
      absorbed,
      health: this.health,
      armour: this.armour,
      position: this.body.position.toArray(),
      sourcePosition: sourcePosition
        ? vector(sourcePosition, new THREE.Vector3()).toArray()
        : null,
      direction: info.direction || null,
      damageType: info.damageType || info.weapon || null,
      selfDamage: Boolean(info.selfDamage)
    });
    this.events?.emit(EVENTS.DAMAGE_FLASH, {
      amount: clamp(0.2 + dealt / 55, 0.2, 1)
    });
    this.events?.emit(EVENTS.SHAKE, {
      amount: clamp(0.12 + dealt / 90, 0.12, 0.65),
      duration: 0.25
    });

    if (this.health <= 0 && !this.cinematicMode) this.die(info);
    return dealt + absorbed;
  }

  randomSign() {
    return Math.sin(this.body.position.x * 91.7 + this.body.position.z * 37.1) >= 0 ? 1 : -1;
  }

  die(info = {}) {
    if (this.dead || this.cinematicMode) return;
    this.dead = true;
    this.health = 0;
    this.dashRemaining = 0;
    this.dashing = false;
    this.body.velocity.set(0, 0, 0);
    this.events?.emit(EVENTS.PLAYER_DEATH, {
      position: this.body.position.toArray(),
      source: info.source || null,
      damageType: info.damageType || null
    });
  }

  heal(amount) {
    if (this.dead || amount <= 0) return 0;
    const previous = this.health;
    this.health = Math.min(this.maxHealth, this.health + amount);
    const accepted = this.health - previous;
    if (accepted > 0) {
      this.events?.emit(EVENTS.PLAYER_HEAL, {
        amount: accepted,
        health: this.health,
        position: this.body.position.toArray()
      });
    }
    return accepted;
  }

  addArmour(amount) {
    if (this.dead || amount <= 0) return 0;
    const previous = this.armour;
    this.armour = Math.min(this.maxArmour, this.armour + amount);
    const accepted = this.armour - previous;
    if (accepted > 0) {
      this.events?.emit(EVENTS.PLAYER_ARMOUR, {
        amount: accepted,
        armour: this.armour,
        position: this.body.position.toArray()
      });
    }
    return accepted;
  }

  addAmmo(type, amount) {
    if (!Object.hasOwn(this.ammo, type) || amount <= 0) return 0;
    const previous = this.ammo[type];
    this.ammo[type] = Math.min(this.maxAmmo[type], previous + amount);
    return this.ammo[type] - previous;
  }

  updateLava(dt) {
    const lava = this.physics?.isInLava?.(this.body.position);
    this.lavaDamageRemaining = Math.max(0, this.lavaDamageRemaining - dt);
    if (!lava || this.dead) return;
    if (this.lavaDamageRemaining <= 0) {
      this.lavaDamageRemaining = PLAYER_TUNING.lavaInvulnerability;
      const damage = (lava.damage || PLAYER_TUNING.lavaDamagePerSecond) *
        PLAYER_TUNING.lavaInvulnerability;
      this.damage(damage, {
        damageType: 'lava',
        sourcePosition: [this.body.position.x, lava.surfaceY, this.body.position.z]
      });
      this.events?.emit(EVENTS.LAVA_SPLASH, {
        position: [this.body.position.x, lava.surfaceY, this.body.position.z],
        lava,
        player: this
      });
      this.events?.emit(EVENTS.PARTICLE, {
        type: 'lavaSplash',
        position: [this.body.position.x, lava.surfaceY + 0.05, this.body.position.z],
        count: 9,
        power: 0.65
      });
    }
  }

  update(dt) {
    this.invulnerabilityRemaining = Math.max(0, this.invulnerabilityRemaining - dt);
    this.dashCooldownRemaining = Math.max(0, this.dashCooldownRemaining - dt);
    this.jumpBufferRemaining = Math.max(0, this.jumpBufferRemaining - dt);
    this.damageKick = damp(this.damageKick, 0, 7, dt);
    this.damageRoll = damp(this.damageRoll, 0, 8, dt);
    this.landKick = damp(this.landKick, 0, 11, dt);

    if (this.dead) {
      this.speed = 0;
      this.horizontalSpeed = 0;
      return;
    }

    this.lastGrounded = this.body.grounded;
    if (this.body.grounded) {
      this.coyoteRemaining = PLAYER_TUNING.coyoteTime;
      this.airJumpsUsed = 0;
      if (this.jumpBufferRemaining > 0) this.requestJump();
    } else {
      this.coyoteRemaining = Math.max(0, this.coyoteRemaining - dt);
    }

    if (this.dashRemaining > 0) {
      this.dashRemaining = Math.max(0, this.dashRemaining - dt);
      this.dashing = this.dashRemaining > 0;
      this.body.velocity.x = this.dashDirection.x * PLAYER_TUNING.dashSpeed;
      this.body.velocity.z = this.dashDirection.z * PLAYER_TUNING.dashSpeed;
      this.body.velocity.y -= PLAYER_TUNING.gravity * 0.12 * dt;
    } else {
      this.dashing = false;
      this.body.velocity.y = Math.max(
        -PLAYER_TUNING.maxFallSpeed,
        this.body.velocity.y - PLAYER_TUNING.gravity * dt
      );
    }

    this.lastFallSpeed = Math.max(0, -this.body.velocity.y);
    _delta.copy(this.body.velocity).multiplyScalar(dt);
    const beforeX = this.body.position.x;
    const beforeZ = this.body.position.z;
    this.physics?.moveCapsule?.(this.body, _delta, dt);
    this.distanceTravelled += Math.hypot(
      this.body.position.x - beforeX,
      this.body.position.z - beforeZ
    );
    this.grounded = this.body.grounded;
    this.horizontalSpeed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    this.speed = this.body.velocity.length();

    if (this.body.justLanded) {
      const impactSpeed = this.lastFallSpeed;
      this.airJumpsUsed = 0;
      this.coyoteRemaining = PLAYER_TUNING.coyoteTime;
      this.landKick = clamp(impactSpeed / 22, 0.08, 0.75);
      this.events?.emit(EVENTS.PLAYER_LAND, {
        position: this.body.position.toArray(),
        speed: impactSpeed
      });
      if (impactSpeed > 7) {
        this.events?.emit(EVENTS.PARTICLE, {
          type: 'dust',
          position: [this.body.position.x, this.body.position.y + 0.06, this.body.position.z],
          count: Math.floor(clamp(impactSpeed * 0.45, 3, 12)),
          power: clamp(impactSpeed / 25, 0.2, 0.7)
        });
      }
      if (impactSpeed > PLAYER_TUNING.fallDamageThreshold) {
        this.damage(
          (impactSpeed - PLAYER_TUNING.fallDamageThreshold) * PLAYER_TUNING.fallDamageScale,
          { damageType: 'fall', ignoreInvulnerability: true }
        );
      }
    }

    this.updateLava(dt);
    if (this.body.position.y < (this.physics?.killY ?? -12)) {
      this.damage(this.maxHealth + this.maxArmour + 1000, {
        damageType: 'void',
        bypassArmour: true,
        ignoreInvulnerability: true
      });
      if (this.cinematicMode) {
        this.body.position.set(0, 0.1, -45);
        this.body.previousPosition.copy(this.body.position);
        this.body.velocity.set(0, 0, 0);
      }
    }

    const movementRatio = clamp(this.horizontalSpeed / PLAYER_TUNING.sprintSpeed, 0, 1);
    if (this.grounded) {
      this.bobPhase += dt * lerp(4, PLAYER_TUNING.bobFrequency, movementRatio);
    }
    this.bobWeight = damp(this.bobWeight, this.grounded ? movementRatio : 0, 10, dt);
  }

  updateCamera(camera, dt, alpha = 1) {
    if (!camera) return;
    this.camera = camera;
    const position = this.body.renderPosition || this.body.position;
    if (this.body.previousPosition && alpha < 1) {
      position.lerpVectors(this.body.previousPosition, this.body.position, clamp(alpha, 0, 1));
    } else {
      position.copy(this.body.position);
    }

    const bobX = Math.sin(this.bobPhase) * PLAYER_TUNING.bobAmount * this.bobWeight;
    const bobY = Math.abs(Math.cos(this.bobPhase)) * PLAYER_TUNING.bobAmount *
      this.bobWeight * 0.72;
    const deathDrop = this.dead ? 0.85 : 0;
    camera.position.copy(position);
    camera.position.y += PLAYER_TUNING.eyeHeight + bobY - this.landKick * 0.18 - deathDrop;
    _right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    camera.position.addScaledVector(_right, bobX * 0.35);

    camera.rotation.order = 'YXZ';
    camera.rotation.set(
      this.pitch - this.landKick * 0.035 + (this.dead ? -0.35 : 0),
      this.yaw + Math.PI,
      bobX * 0.15 + this.damageRoll + (this.dead ? 0.42 : 0),
      'YXZ'
    );

    this.currentFOV = damp(this.currentFOV, this.targetFOV, 9, dt);
    if (Math.abs(camera.fov - this.currentFOV) > 0.005) {
      camera.fov = this.currentFOV;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  reset(position = [0, 0.08, 0], yaw = 0) {
    this.health = PLAYER_TUNING.startingHealth;
    this.armour = PLAYER_TUNING.startingArmour;
    this.ammo = { ...PLAYER_TUNING.startingAmmo };
    this.dead = false;
    this.cinematicMode = false;
    this.invulnerabilityRemaining = 0;
    this.lavaDamageRemaining = 0;
    this.airJumpsUsed = 0;
    this.coyoteRemaining = 0;
    this.jumpBufferRemaining = 0;
    this.dashRemaining = 0;
    this.dashCooldownRemaining = 0;
    this.jumpLatch = false;
    this.dashLatch = false;
    this.bobPhase = 0;
    this.bobWeight = 0;
    this.landKick = 0;
    this.damageKick = 0;
    this.damageRoll = 0;
    this.currentFOV = PLAYER_TUNING.baseFOV;
    this.targetFOV = PLAYER_TUNING.baseFOV;
    this.distanceTravelled = 0;
    this.spawn(position, yaw);
  }

  dispose() {
    this.physics?.unregisterBody?.(this.body);
    this.body.active = false;
  }
}

function WEAPON_SELF_SCALE(info) {
  return info.projectile?.selfDamageScale || info.selfDamageScale ||
    PLAYER_TUNING.rocketJumpSelfDamageScale;
}