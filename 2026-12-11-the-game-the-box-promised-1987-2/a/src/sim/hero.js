import {
  TAU,
  clamp,
  saturate,
  lerp,
  smoothstep,
  approach,
  damp,
  wrap,
  lerpAngle,
  hash32
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  WORLD,
  HERO,
  SUIT,
  PROJECTILES,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  createHero,
  isAlive
} from './entities.js';

import {
  getCollider,
  PHYSICS_CONSTANTS
} from './physics.js';

const P = PHYSICS_CONSTANTS;
const STEP = CLOCK.dt;

const SHOT = PROJECTILES.hero ??
  PROJECTILES.player ??
  PROJECTILES.pistol ??
  PROJECTILES.heroShot ??
  {};

const TUNING = Object.freeze({
  speed: P.runSpeed,
  crouchSpeed: P.crouchSpeed,
  acceleration: P.acceleration,
  airAcceleration: P.airAcceleration,
  deceleration: P.deceleration,

  turnAcceleration: HERO.turnAcceleration ??
    P.acceleration * 1.42,

  airDeceleration: HERO.airDeceleration ??
    P.airAcceleration * 0.57,

  jumpSpeed: P.jumpSpeed,

  jumpBuffer: HERO.jumpBuffer ??
    HERO.jumpBufferTime ??
    0.127,

  coyoteTime: HERO.coyoteTime ??
    HERO.coyoteDuration ??
    0.105,

  jumpCut: P.jumpCut,

  maxJumpHold: HERO.maxJumpHold ??
    HERO.jumpHoldDuration ??
    0.19,

  landingDuration: HERO.landingDuration ??
    HERO.landingRecovery ??
    0.139,

  fireInterval: HERO.fireInterval ??
    HERO.shotInterval ??
    HERO.fireCooldown ??
    SHOT.fireInterval ??
    SHOT.cooldown ??
    (
      HERO.fireRate > 0
        ? 1 / HERO.fireRate
        : 0.1167
    ),

  recoilDuration: HERO.recoilDuration ?? 0.126,
  muzzleDuration: HERO.muzzleFlashDuration ?? 0.063,

  invulnerability: HERO.invulnerabilityDuration ??
    HERO.invulnerability ??
    HERO.invulnerableTime ??
    1.22,

  hitDuration: HERO.hurtDuration ??
    HERO.hitDuration ??
    0.29,

  stunDuration: HERO.stunDuration ??
    HERO.hitStun ??
    0.093,

  stride: HERO.strideLength ??
    HERO.runStride ??
    151,

  crouchStride: HERO.crouchStride ??
    104,

  aimRange: HERO.aimRange ??
    HERO.autoAimRange ??
    1040,

  aimUp: HERO.maxAimUp ??
    Math.PI * 0.445,

  aimDown: HERO.maxAimDown ??
    Math.PI * 0.285,

  aimRate: HERO.aimRate ?? 24,

  crouchRate: HERO.crouchRate ?? 14.7,

  platformInheritance: HERO.platformInheritance ??
    0.45,

  minFallSpeed: HERO.minimumLandingSpeed ??
    95
});

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function eventName(key, fallback) {
  return EVENT_TYPES[key] ?? fallback;
}

function emit(game, key, fallback, payload) {
  const type = eventName(key, fallback);

  if (game?.events?.emit) {
    return game.events.emit(type, payload);
  }

  return game?.emit?.(type, payload);
}

function moveAxis(command = {}) {
  const explicit = command.moveX ??
    command.axisX ??
    command.horizontal ??
    command.move?.x ??
    (
      typeof command.move === 'number'
        ? command.move
        : undefined
    ) ??
    command.x;

  return clamp(
    finite(
      explicit,
      Number(Boolean(command.right)) -
        Number(Boolean(command.left))
    ),
    -1,
    1
  );
}

function crouchHeld(command = {}) {
  return Boolean(
    command.crouch ||
    command.crouching ||
    command.down ||
    command.moveY > 0.5 ||
    command.axisY > 0.5
  );
}

function upHeld(command = {}) {
  return Boolean(
    command.up ||
    command.aimUp ||
    command.moveY < -0.5 ||
    command.axisY < -0.5
  );
}

function jumpHeld(command = {}) {
  return Boolean(
    command.jumpHeld ??
    command.holdJump ??
    command.jump ??
    command.jumpPressed ??
    false
  );
}

function fireHeld(command = {}) {
  return Boolean(
    command.fire ||
    command.fireHeld ||
    command.firePressed ||
    command.shoot ||
    command.shooting
  );
}

function heroScale(hero) {
  return hero.visualScale ??
    (hero.visualHeight ?? 198) / 198;
}

function localAngle(worldAngle, facing) {
  const x = Math.cos(worldAngle) * facing;
  const y = Math.sin(worldAngle);

  return Math.atan2(y, x);
}

function worldAngle(local, facing) {
  return Math.atan2(
    Math.sin(local),
    Math.cos(local) * facing
  );
}

function shoulderPoint(hero) {
  const scale = heroScale(hero);

  const crouch = saturate(
    hero.animation?.crouchBlend ??
    hero.crouchBlend ??
    Number(Boolean(hero.crouching))
  );

  const landing = hero.animation?.landing ?? 0;
  const run = hero.animation?.runBlend ?? 0;

  const phase = hero.runPhase ??
    hero.animation?.runPhase ??
    0;

  const bob = Math.sin(phase * 2 - 0.34) *
    run * 2.4;

  const height = lerp(
    HERO.muzzleHeight ??
      SUIT.muzzleHeight ??
      132,
    HERO.crouchMuzzleHeight ??
      93,
    crouch
  );

  return {
    x: hero.x + hero.facing *
      (27 + crouch * 6) * scale,

    y: hero.y -
      (height - landing * 9 - bob) * scale
  };
}

function targetPoint(target) {
  if (target.aimPoint) {
    return {
      x: target.aimPoint.x,
      y: target.aimPoint.y
    };
  }

  if (
    Number.isFinite(target.aimX) &&
    Number.isFinite(target.aimY)
  ) {
    return {
      x: target.aimX,
      y: target.aimY
    };
  }

  if (target.category === 'bossComponent') {
    return {
      x: target.worldX ?? target.x,
      y: target.worldY ?? target.y
    };
  }

  const offset = target.aimOffset ??
    target.spec?.aimOffset;

  if (offset) {
    const exposure = target.sentry
      ? clamp(target.exposure ?? 1, 0.15, 1)
      : 1;

    return {
      x: target.x +
        (offset.x ?? 0) * (target.facing ?? 1),

      y: target.y +
        (offset.y ?? 0) * exposure
    };
  }

  const bounds = getCollider(target);

  return {
    x: bounds.centerX,
    y: bounds.centerY
  };
}

function enemyList(enemies) {
  if (!enemies) return [];
  if (Array.isArray(enemies)) return enemies;

  if (enemies instanceof Map || enemies instanceof Set) {
    return Array.from(enemies.values());
  }

  if (typeof enemies.findByType === 'function') {
    return enemies.findByType('enemy');
  }

  if (Array.isArray(enemies.targets)) return enemies.targets;
  if (Array.isArray(enemies.enemies)) return enemies.enemies;

  return [];
}

function visibleBounds(camera) {
  if (!camera) return null;

  if (typeof camera.getVisibleBounds === 'function') {
    return camera.getVisibleBounds(64);
  }

  const bounds = camera.visibleBounds ??
    camera.bounds;

  if (
    bounds &&
    Number.isFinite(bounds.left) &&
    Number.isFinite(bounds.right)
  ) return bounds;

  const width = camera.worldWidth ??
    (
      camera.viewport?.width && camera.scale
        ? camera.viewport.width / camera.scale
        : null
    );

  const height = camera.worldHeight ??
    (
      camera.viewport?.height && camera.scale
        ? camera.viewport.height / camera.scale
        : null
    );

  if (
    width &&
    height &&
    Number.isFinite(camera.x) &&
    Number.isFinite(camera.y)
  ) {
    return {
      left: camera.x - width * 0.5 - 64,
      right: camera.x + width * 0.5 + 64,
      top: camera.y - height * 0.5 - 64,
      bottom: camera.y + height * 0.5 + 64
    };
  }

  return null;
}

function leadPoint(origin, target, projectileSpeed) {
  const point = targetPoint(target);

  const vx = target.vx ?? 0;
  const vy = target.vy ?? 0;

  const dx = point.x - origin.x;
  const dy = point.y - origin.y;

  const a = vx * vx + vy * vy -
    projectileSpeed * projectileSpeed;

  const b = 2 * (dx * vx + dy * vy);
  const c = dx * dx + dy * dy;

  let time = Math.sqrt(c) / projectileSpeed;

  if (Math.abs(a) > 0.00001) {
    const discriminant = b * b - 4 * a * c;

    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);

      const t0 = (-b - root) / (2 * a);
      const t1 = (-b + root) / (2 * a);

      if (t0 > 0 && t1 > 0) {
        time = Math.min(t0, t1);
      } else if (t0 > 0) {
        time = t0;
      } else if (t1 > 0) {
        time = t1;
      }
    }
  }

  time = clamp(time, 0, 0.61);

  const factor = target.flying
    ? 0.79
    : target.category === 'bossComponent'
      ? 0.43
      : 0.93;

  return {
    x: point.x + vx * time * factor,
    y: point.y + vy * time * factor,
    time
  };
}

function getGameTargets(game) {
  const enemies = game?.entities?.findByType?.('enemy') ??
    game?.enemies?.getActiveThreats?.(game) ??
    (
      Array.isArray(game?.enemies)
        ? game.enemies
        : []
    );

  const targets = enemies.slice();

  const bossTargets = game?.boss?.getTargets?.() ??
    game?.bossController?.getTargets?.() ??
    game?.bossEntity?.collisionTargets ??
    [];

  for (const target of bossTargets) {
    if (target && target.vulnerable !== false) {
      targets.push(target);
    }
  }

  return targets;
}

export function getHeroCollider(hero, crouching = hero?.crouching) {
  if (!hero) return null;

  const width = hero.standingWidth ??
    hero.colliderWidth ??
    HERO.colliderWidth ??
    67;

  const height = crouching
    ? hero.crouchHeight ??
      hero.crouchedHeight ??
      HERO.crouchHeight ??
      133
    : hero.standingHeight ??
      HERO.colliderHeight ??
      178;

  const offsetX = hero.collider?.offsetX ??
    HERO.colliderOffsetX ??
    0;

  const offsetY = hero.collider?.offsetY ??
    HERO.colliderOffsetY ??
    0;

  const left = hero.x + offsetX - width * 0.5;
  const bottom = hero.y + offsetY;
  const top = bottom - height;

  return {
    x: left,
    y: top,
    left,
    right: left + width,
    top,
    bottom,
    width,
    height,
    centerX: left + width * 0.5,
    centerY: top + height * 0.5,
    offsetX,
    offsetY,
    anchor: 'feet',
    shape: 'aabb'
  };
}

export function getHeroAimDirection(hero) {
  const angle = hero?.aimAngle ??
    (hero?.facing < 0 ? Math.PI : 0);

  return {
    x: Math.cos(angle),
    y: Math.sin(angle)
  };
}

export function getHeroMuzzle(hero) {
  if (!hero) return { x: 0, y: 0 };

  const shoulder = shoulderPoint(hero);
  const direction = getHeroAimDirection(hero);

  const scale = heroScale(hero);

  const crouch = saturate(
    hero.animation?.crouchBlend ??
    hero.crouchBlend ??
    0
  );

  const reach = (
    (HERO.muzzleReach ?? 67) -
    crouch * 4 -
    (hero.recoil ?? 0) * 4.7
  ) * scale;

  return {
    x: shoulder.x + direction.x * reach,
    y: shoulder.y + direction.y * reach,
    angle: hero.aimAngle,
    direction,
    shoulder
  };
}

export function chooseAimTarget(
  hero,
  enemies,
  command = {},
  camera = null
) {
  if (!hero) return null;

  const origin = shoulderPoint(hero);

  const firingUp = upHeld(command);

  const explicitId = command.targetId ??
    command.aimTargetId ??
    command.target?.id;

  const bounds = visibleBounds(camera);

  const facing = hero.facing < 0 ? -1 : 1;

  const range = command.aimRange ??
    TUNING.aimRange;

  let best = null;
  let bestScore = -Infinity;

  for (const enemy of enemyList(enemies)) {
    if (
      !enemy ||
      enemy === hero ||
      !isAlive(enemy) ||
      enemy.collidable === false ||
      enemy.visible === false ||
      enemy.hidden ||
      enemy.vulnerable === false ||
      enemy.spawnDelay > 0 ||
      enemy.exposure < 0.2
    ) continue;

    if (
      enemy.category &&
      enemy.category !== 'enemy' &&
      enemy.category !== 'bossComponent' &&
      enemy.category !== 'boss'
    ) continue;

    const point = targetPoint(enemy);

    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y)
    ) continue;

    const dx = point.x - origin.x;
    const dy = point.y - origin.y;

    const ahead = dx * facing;

    const distance = Math.hypot(dx, dy);

    const forced = explicitId !== undefined &&
      explicitId !== null &&
      (
        enemy.id === explicitId ||
        enemy.componentId === explicitId ||
        enemy.spawnId === explicitId
      );

    if (ahead < -13 && !forced) continue;
    if (distance > range && !forced) continue;

    if (
      bounds &&
      !forced &&
      (
        point.x < bounds.left - 48 ||
        point.x > bounds.right + 48 ||
        point.y < (bounds.top ?? -Infinity) - 72 ||
        point.y > (bounds.bottom ?? Infinity) + 48
      )
    ) continue;

    const angle = Math.atan2(
      dy,
      Math.max(1, ahead)
    );

    const boss = enemy.category === 'bossComponent';

    if (!forced) {
      if (angle < -TUNING.aimUp - 0.05) continue;

      if (
        angle > TUNING.aimDown &&
        distance > 129
      ) continue;
    }

    const preferredAngle = firingUp
      ? -0.79
      : hero.crouching
        ? -0.11
        : 0;

    const alignment = Math.abs(angle - preferredAngle);

    let score = 2.75 -
      distance / Math.max(1, range) * 1.83 -
      alignment * 1.29;

    if (enemy.id === hero.aimTargetId) {
      score += 0.32;
    }

    if (enemy.flying && dy < -31) score += 0.23;

    if (enemy.sentry) score += 0.24;

    if (enemy.charging || enemy.telegraph > 0.45) {
      score += 0.49;
    }

    if (enemy.state === 'dive') score += 0.64;

    if (distance < 175) score += 0.48;

    if (boss) {
      score += 0.51;
      score += enemy.priority ?? 0;

      if (enemy.isHeart || enemy.isCore) {
        score += 2.74;
      }
    }

    if (firingUp && dy < -24) score += 0.7;
    if (firingUp && dy > 25) score -= 1.2;

    if (forced) score += 1000;

    if (score > bestScore) {
      bestScore = score;
      best = enemy;
    }
  }

  return best;
}

export function getAnimationState(hero) {
  if (!hero) return 'idle';

  if (hero.dead || hero.health <= 0) return 'dead';
  if (hero.victory) return 'victory';
  if (hero.coverPose) return 'cover';
  if (hero.hurtTimer > 0.12) return 'hurt';

  if (!hero.grounded) {
    return hero.vy < -27 ? 'jump' : 'fall';
  }

  if (hero.landingTimer > 0.062) return 'land';

  if (hero.crouching) {
    return Math.abs(hero.vx) > 14
      ? 'crouchWalk'
      : 'crouch';
  }

  if (Math.abs(hero.vx) > 17) return 'run';

  if (hero.firing || hero.shotAge < 0.09) {
    return 'shoot';
  }

  return 'idle';
}

export class HeroController {
  constructor(hero = createHero()) {
    this.hero = hero;

    this._lastJump = false;
    this._lastFire = false;
    this._lastCrouch = false;

    this._jumpConsumed = false;
    this._previousSupport = null;

    this._lastX = hero.x;
    this._lastY = hero.y;

    this._target = null;

    this._cover = Boolean(hero.coverPose);
    this._victory = Boolean(hero.victory);

    this._stepCount = 0;
    this._footPhase = 0;
    this._lastFoot = -1;
  }

  reset(hero = this.hero) {
    this.hero = hero;

    this._lastJump = false;
    this._lastFire = false;
    this._lastCrouch = false;

    this._jumpConsumed = false;

    this._previousSupport = hero.supportId;
    this._lastX = hero.x;
    this._lastY = hero.y;

    this._target = null;

    this._cover = Boolean(hero.coverPose);
    this._victory = Boolean(hero.victory);

    this._stepCount = 0;
    this._footPhase = hero.runPhase ?? 0;
    this._lastFoot = -1;

    return this;
  }

  _updateTimers(dt) {
    const hero = this.hero;

    hero.age += dt;

    hero.fireCooldown = Math.max(
      0,
      (hero.fireCooldown ?? 0) - dt
    );

    hero.shotCooldown = hero.fireCooldown;

    hero.shotAge = (hero.shotAge ?? 10) + dt;
    hero.timeSinceShot = hero.shotAge;

    hero.recoilTimer = Math.max(
      0,
      (hero.recoilTimer ?? 0) - dt
    );

    hero.recoil = Math.pow(
      saturate(
        hero.recoilTimer /
        Math.max(STEP, TUNING.recoilDuration)
      ),
      1.53
    );

    hero.muzzleFlash = saturate(
      1 - hero.shotAge /
        Math.max(STEP, TUNING.muzzleDuration)
    );

    hero.landingTimer = Math.max(
      0,
      (hero.landingTimer ?? 0) - dt
    );

    hero.invulnerability = Math.max(
      0,
      (hero.invulnerability ?? 0) - dt
    );

    hero.invulnerable = hero.invulnerability;
    hero.invulnerableTime = hero.invulnerability;

    hero.hurtTimer = Math.max(
      0,
      (hero.hurtTimer ?? 0) - dt
    );

    hero.hitTimer = hero.hurtTimer;

    hero.stunTimer = Math.max(
      0,
      (hero.stunTimer ?? 0) - dt
    );

    hero.hitFlash = Math.max(
      0,
      (hero.hitFlash ?? 0) - dt
    );

    hero.damageFlash = hero.hitFlash;

    hero.dropThroughTimer = Math.max(
      0,
      (hero.dropThroughTimer ?? 0) - dt
    );

    hero.chainTimer = Math.max(
      0,
      (hero.chainTimer ?? 0) - dt
    );

    if (hero.chainTimer <= 0) hero.chain = 0;

    hero.footstepTimer = Math.max(
      0,
      (hero.footstepTimer ?? 0) - dt
    );

    hero.knockbackX = approach(
      hero.knockbackX ?? 0,
      0,
      dt * 1060
    );

    hero.firing = false;
    hero.shooting = false;
    hero.justJumped = false;
    hero.justFired = false;
  }

  update(game, command = {}, dt = STEP) {
    const hero = this.hero;

    if (!hero || !(dt > 0)) return hero;

    this._stepCount++;

    this._lastX = hero.x;
    this._lastY = hero.y;

    this._previousSupport = hero.supportId;

    this._updateTimers(dt);

    if (hero.dead || hero.respawning) {
      hero.respawnTimer = Math.max(
        0,
        (hero.respawnTimer ?? 0) - dt
      );

      hero.vx = approach(hero.vx, 0, 1030 * dt);

      if (!hero.grounded && game?.physics) {
        game.physics.moveCharacter(hero, null, dt);
      }

      this.updateAnimation(game, dt);

      this._lastJump = jumpHeld(command);
      this._lastFire = fireHeld(command);

      return hero;
    }

    if (
      this._cover ||
      this._victory ||
      hero.coverPose ||
      hero.victory
    ) {
      hero.vx = 0;
      hero.vy = 0;

      hero.crouching = false;
      hero.wantsCrouch = false;

      hero.crouchBlend = damp(
        hero.crouchBlend ?? 0,
        0,
        17,
        dt
      );

      hero.firing = false;
      hero.shooting = false;

      hero.coverPose = true;
      hero.victory = this._victory || hero.victory;

      hero.localAimAngle = damp(
        hero.localAimAngle ?? 0,
        -0.32,
        12,
        dt
      );

      hero.aimAngle = worldAngle(
        hero.localAimAngle,
        hero.facing
      );

      hero.aimDirection = getHeroAimDirection(hero);
      hero.muzzle = getHeroMuzzle(hero);

      hero.movementX = 0;
      hero.moveDirection = 0;

      this.updateAnimation(game, dt);

      return hero;
    }

    this.updateMovement(game, command, dt);
    this.updateJump(game, command, dt);

    if (game?.physics) {
      game.physics.moveCharacter(hero, null, dt);
    } else {
      hero.x += hero.vx * dt;

      if (!hero.grounded) {
        hero.vy = Math.min(
          P.terminalVelocity,
          hero.vy + P.gravity * dt
        );

        hero.y += hero.vy * dt;
      }
    }

    this._constrainWorld(game);

    if (hero.justLanded) {
      this._land(game);

      if (
        hero.jumpBufferTimer > 0 &&
        hero.stunTimer <= 0 &&
        !hero.standingBlocked
      ) {
        this._beginJump(game);
      }
    }

    if (
      hero.platformId != null &&
      this._previousSupport !== hero.supportId
    ) {
      hero.stats.platformsRidden++;
    }

    this.updateAim(game, command, dt);
    this.updateFiring(game, command, dt);
    this.updateAnimation(game, dt);

    this._lastJump = jumpHeld(command);
    this._lastFire = fireHeld(command);
    this._lastCrouch = crouchHeld(command);

    hero.controllerMemory = {
      jumpHeld: this._lastJump,
      fireHeld: this._lastFire,
      crouchHeld: this._lastCrouch,
      jumpConsumed: this._jumpConsumed,
      footPhase: this._footPhase,
      lastFoot: this._lastFoot
    };

    return hero;
  }

  _constrainWorld(game) {
    const hero = this.hero;

    const bounds = game?.worldBounds ??
      game?.terrain?.getBounds?.('world');

    if (!bounds) return;

    const margin = Math.min(
      hero.colliderWidth * 0.42,
      29
    );

    if (
      Number.isFinite(bounds.left) &&
      hero.x < bounds.left + margin
    ) {
      hero.x = bounds.left + margin;
      hero.vx = Math.max(0, hero.vx);
    }

    if (
      Number.isFinite(bounds.right) &&
      hero.x > bounds.right - margin
    ) {
      hero.x = bounds.right - margin;
      hero.vx = Math.min(0, hero.vx);
    }

    const arena = game?.boss?.arena ??
      game?.bossController?.arena;

    if (
      arena &&
      (
        game.boss?.entity?.state === 'active' ||
        game.boss?.entity?.state === 'emerging'
      )
    ) {
      const left = arena.combatLeft ??
        arena.minPlayerX ??
        arena.playerBounds?.left;

      const right = arena.combatRight ??
        arena.maxPlayerX ??
        arena.playerBounds?.right;

      if (Number.isFinite(left) && hero.x < left) {
        hero.x = left;
        hero.vx = Math.max(0, hero.vx);
      }

      if (Number.isFinite(right) && hero.x > right) {
        hero.x = right;
        hero.vx = Math.min(0, hero.vx);
      }
    }
  }

  updateMovement(game, command = {}, dt = STEP) {
    const hero = this.hero;

    let axis = moveAxis(command);

    const stunned = hero.stunTimer > 0;

    if (stunned) axis = 0;

    const requested = crouchHeld(command);

    hero.wantsCrouch = requested;

    let crouching = requested &&
      (hero.grounded || hero.crouching);

    hero.standingBlocked = false;

    if (!crouching && hero.crouching) {
      const standingBounds = getHeroCollider(hero, false);

      const clear = game?.physics?.testClearance?.(
        standingBounds,
        {
          ignoreSurfaceId: hero.supportId
        }
      ) ?? true;

      if (!clear) {
        crouching = true;
        hero.standingBlocked = true;
      }
    }

    hero.crouching = crouching;

    hero.crouchBlend = damp(
      hero.crouchBlend ?? 0,
      crouching ? 1 : 0,
      TUNING.crouchRate,
      dt
    );

    const collider = getHeroCollider(hero, crouching);

    hero.collider.width = collider.width;
    hero.collider.height = collider.height;
    hero.collider.anchor = 'feet';

    hero.colliderWidth = collider.width;
    hero.colliderHeight = collider.height;
    hero.height = collider.height;

    hero.movementX = axis;
    hero.moveDirection = Math.sign(axis);

    const faceCommand = command.facing ??
      command.faceDirection;

    if (Number.isFinite(faceCommand) && faceCommand !== 0) {
      hero.facing = Math.sign(faceCommand);
    } else if (Math.abs(axis) > 0.08 && !command.lockFacing) {
      hero.facing = Math.sign(axis);
    }

    const targetSpeed = crouching
      ? TUNING.crouchSpeed
      : TUNING.speed;

    let target = targetSpeed * axis;

    const recovery = saturate(
      hero.landingTimer /
      Math.max(STEP, TUNING.landingDuration)
    );

    if (hero.grounded && recovery > 0) {
      target *= 1 - recovery * 0.12;
    }

    let acceleration;

    if (!hero.grounded) {
      acceleration = Math.abs(axis) > 0.01
        ? TUNING.airAcceleration
        : TUNING.airDeceleration;
    } else if (Math.abs(axis) < 0.01) {
      acceleration = TUNING.deceleration;
    } else if (hero.vx * target < 0) {
      acceleration = TUNING.turnAcceleration;
    } else {
      acceleration = TUNING.acceleration;
    }

    if (crouching) acceleration *= 0.83;

    if (stunned) {
      hero.vx = approach(
        hero.vx,
        hero.knockbackX ?? 0,
        dt * 2900
      );
    } else {
      hero.vx = approach(
        hero.vx,
        target + (hero.knockbackX ?? 0),
        acceleration * dt
      );
    }

    if (Math.abs(hero.vx) < 0.05) hero.vx = 0;

    return hero;
  }

  _beginJump(game) {
    const hero = this.hero;

    const platform = game?.terrain?.getSurface?.(
      hero.supportId
    );

    const platformVX = platform?.moving
      ? platform.vx ?? 0
      : 0;

    const platformVY = platform?.moving
      ? platform.vy ?? 0
      : 0;

    hero.vy = -TUNING.jumpSpeed +
      Math.min(0, platformVY) *
      TUNING.platformInheritance;

    hero.vx += clamp(
      platformVX * TUNING.platformInheritance,
      -117,
      117
    );

    hero.grounded = false;
    hero.jumping = true;
    hero.justJumped = true;

    hero.supportId = null;
    hero.platformId = null;
    hero.supportY = Infinity;

    hero.jumpHeld = true;
    hero.jumpReleased = false;
    hero.jumpHoldTime = 0;

    hero.jumpBuffer = 0;
    hero.jumpBufferTimer = 0;

    hero.coyoteTime = 0;
    hero.coyoteTimer = 0;

    hero.airTime = 0;
    hero.landingTimer = 0;

    hero.jumpCount++;
    hero.stats.jumps++;

    this._jumpConsumed = true;

    if (!hero.standingBlocked) {
      hero.crouching = false;

      hero.collider.height = hero.standingHeight;
      hero.colliderHeight = hero.standingHeight;
      hero.height = hero.standingHeight;
    }

    emit(game, 'HERO_JUMP', 'heroJump', {
      id: hero.id,
      heroId: hero.id,
      x: hero.x,
      y: hero.y,
      vx: hero.vx,
      vy: hero.vy,
      facing: hero.facing,
      seed: hash32(hero.seed ^ hero.jumpCount),
      intensity: 0.87
    });
  }

  updateJump(game, command = {}, dt = STEP) {
    const hero = this.hero;

    const held = jumpHeld(command);

    const explicitEdge = command.jumpPressed ??
      command.pressJump ??
      command.jumpEdge;

    const pressed = explicitEdge !== undefined
      ? Boolean(explicitEdge)
      : held && !this._lastJump;

    const released = Boolean(
      command.jumpReleased ||
      command.releaseJump ||
      (!held && this._lastJump)
    );

    if (!held) this._jumpConsumed = false;

    if (hero.grounded) {
      hero.coyoteTimer = TUNING.coyoteTime;
    } else {
      hero.coyoteTimer = Math.max(
        0,
        (hero.coyoteTimer ?? 0) - dt
      );
    }

    hero.coyoteTime = hero.coyoteTimer;

    hero.jumpBufferTimer = Math.max(
      0,
      (hero.jumpBufferTimer ?? 0) - dt
    );

    if (
      pressed &&
      (!this._jumpConsumed || explicitEdge === true)
    ) {
      hero.jumpBufferTimer = TUNING.jumpBuffer;
    }

    if (
      command.jumpBuffered &&
      !this._jumpConsumed &&
      !hero.jumping
    ) {
      hero.jumpBufferTimer = Math.max(
        hero.jumpBufferTimer,
        Math.min(
          TUNING.jumpBuffer,
          command.jumpBufferTime ?? TUNING.jumpBuffer
        )
      );
    }

    hero.jumpBuffer = hero.jumpBufferTimer;

    if (
      hero.jumpBufferTimer > 0 &&
      (hero.grounded || hero.coyoteTimer > 0) &&
      hero.stunTimer <= 0 &&
      !hero.standingBlocked
    ) {
      this._beginJump(game);
    }

    if (hero.jumping && !hero.grounded) {
      hero.jumpHoldTime += dt;

      if (
        released &&
        !hero.jumpReleased &&
        hero.vy < -35
      ) {
        hero.vy *= TUNING.jumpCut;
        hero.jumpReleased = true;
      }

      if (hero.vy >= 0) {
        hero.jumping = false;
      }
    }

    hero.jumpHeld = held;

    hero.gravityScale = HERO.gravityScale ?? 1;

    if (
      hero.vy > 0 &&
      HERO.fallGravityMultiplier !== undefined
    ) {
      hero.gravityScale *= HERO.fallGravityMultiplier;
    }

    return hero;
  }

  _land(game) {
    const hero = this.hero;

    hero.jumping = false;
    hero.jumpReleased = true;

    const speed = hero.landingSpeed ?? 0;

    const strength = saturate(
      (speed - 65) /
      Math.max(1, TUNING.jumpSpeed * 1.1)
    );

    hero.landingTimer = TUNING.landingDuration *
      (0.53 + strength * 0.47);

    hero.landingStrength = strength;

    if (speed < TUNING.minFallSpeed) return;

    emit(game, 'HERO_LAND', 'heroLand', {
      id: hero.id,
      heroId: hero.id,
      x: hero.x,
      y: hero.y,
      vx: hero.vx,
      velocity: speed,
      speed,
      intensity: 0.37 + strength * 0.83,
      supportId: hero.supportId,
      platformId: hero.platformId,
      seed: hash32(hero.seed ^ this._stepCount ^ 0x491)
    });
  }

  updateAim(game, command = {}, dt = STEP) {
    const hero = this.hero;

    const targets = getGameTargets(game);

    const camera = game?.camera ??
      game?.viewCamera ??
      null;

    const target = chooseAimTarget(
      hero,
      targets,
      command,
      camera
    );

    this._target = target;

    const facing = hero.facing < 0 ? -1 : 1;
    const origin = shoulderPoint(hero);

    let desired = upHeld(command)
      ? -Math.PI * 0.25
      : hero.crouching
        ? -0.025
        : -0.019;

    let aimPoint = null;

    const explicitAngle = command.aimAngle;

    const explicitPoint = command.aimPoint ??
      command.targetPoint ??
      (
        Number.isFinite(command.aimX) &&
        Number.isFinite(command.aimY) &&
        command.aimSpace === 'world'
          ? { x: command.aimX, y: command.aimY }
          : null
      );

    if (Number.isFinite(explicitAngle)) {
      desired = command.aimSpace === 'local'
        ? explicitAngle
        : localAngle(explicitAngle, facing);
    } else if (explicitPoint) {
      aimPoint = explicitPoint;
    } else if (
      command.aimDirection &&
      Number.isFinite(command.aimDirection.x) &&
      Number.isFinite(command.aimDirection.y)
    ) {
      desired = Math.atan2(
        command.aimDirection.y,
        command.aimDirection.x * facing
      );
    } else if (target) {
      aimPoint = leadPoint(
        origin,
        target,
        SHOT.speed ?? 1110
      );
    }

    if (aimPoint) {
      const dx = (aimPoint.x - origin.x) * facing;
      const dy = aimPoint.y - origin.y;

      desired = Math.atan2(dy, Math.max(8, dx));

      hero.aimPoint = {
        x: aimPoint.x,
        y: aimPoint.y
      };
    } else {
      hero.aimPoint = null;
    }

    desired = clamp(
      desired,
      -TUNING.aimUp,
      TUNING.aimDown
    );

    const prior = finite(hero.localAimAngle);

    const rate = target && fireHeld(command)
      ? TUNING.aimRate * 1.95
      : TUNING.aimRate;

    const amount = 1 - Math.exp(-rate * dt);

    let angle = lerpAngle(prior, desired, amount);

    if (
      target &&
      fireHeld(command) &&
      hero.fireCooldown <= STEP &&
      Math.abs(desired - angle) < 0.46
    ) {
      angle = lerp(angle, desired, 0.87);
    }

    hero.localAimAngle = clamp(
      angle,
      -TUNING.aimUp,
      TUNING.aimDown
    );

    hero.aimAngle = worldAngle(
      hero.localAimAngle,
      facing
    );

    hero.aimSpace = 'world';

    hero.aimDirection = getHeroAimDirection(hero);

    hero.aimTargetId = target?.id ?? null;

    hero.aimTarget = target
      ? {
        id: target.id,
        componentId: target.componentId ?? null,
        category: target.category,
        x: hero.aimPoint?.x ?? target.x,
        y: hero.aimPoint?.y ?? target.y
      }
      : null;

    hero.muzzle = getHeroMuzzle(hero);

    return target;
  }

  updateFiring(game, command = {}, dt = STEP) {
    const hero = this.hero;

    const held = fireHeld(command);

    hero.fireHeld = held;

    if (
      !held ||
      hero.fireCooldown > 0.000001 ||
      hero.stunTimer > 0 ||
      hero.dead ||
      hero.coverPose ||
      hero.victory
    ) return null;

    const muzzle = getHeroMuzzle(hero);
    const direction = getHeroAimDirection(hero);

    let origin = {
      x: muzzle.x,
      y: muzzle.y
    };

    const target = this._target;

    if (target) {
      const point = targetPoint(target);

      const shoulder = muzzle.shoulder;

      const along = (point.x - shoulder.x) * direction.x +
        (point.y - shoulder.y) * direction.y;

      const reach = Math.hypot(
        muzzle.x - shoulder.x,
        muzzle.y - shoulder.y
      );

      if (along > 0 && along < reach + 9) {
        const distance = Math.max(2, along - 18);

        origin = {
          x: shoulder.x + direction.x * distance,
          y: shoulder.y + direction.y * distance
        };
      }
    }

    const seed = hash32(
      hero.seed ^
      Math.imul(hero.stats.shotsFired + 1, 0x71319)
    );

    const spec = {
      ...SHOT,
      projectileType: 'hero',
      kind: 'hero',
      ownerId: hero.id,
      ownerType: 'hero',
      sourceId: hero.id,
      sourceType: 'hero',
      team: 'hero',
      friendly: true,
      heroShot: true,
      targetId: target?.id ?? null,
      componentId: target?.componentId ?? null,
      zoneId: game?.zoneId ?? hero.zoneId,
      seed,
      damage: SHOT.damage ?? HERO.shotDamage ?? 1,
      speed: SHOT.speed ?? 1110,
      radius: SHOT.radius ?? 4.7,
      lifetime: SHOT.lifetime ?? SHOT.life ?? 1.33,
      ignoreOneWay: true,
      spawnTick: game?.tick ?? this._stepCount,
      muzzle: {
        x: muzzle.x,
        y: muzzle.y
      }
    };

    let projectile;

    if (game?.combat?.spawnShot) {
      projectile = game.combat.spawnShot(
        game,
        hero,
        origin,
        direction,
        spec
      );
    } else {
      projectile = game?.entities?.spawnProjectile?.({
        ...spec,
        owner: hero,
        origin,
        direction
      });

      if (projectile) {
        emit(game, 'SHOT', 'shot', {
          id: projectile.id,
          projectileId: projectile.id,
          ownerId: hero.id,
          ownerType: 'hero',
          projectileType: 'hero',
          x: muzzle.x,
          y: muzzle.y,
          direction,
          seed,
          friendly: true
        });
      }
    }

    if (projectile === null || projectile === false) {
      return null;
    }

    hero.firing = true;
    hero.shooting = true;
    hero.justFired = true;

    hero.fireCooldown = Math.max(
      STEP,
      TUNING.fireInterval
    );

    hero.shotCooldown = hero.fireCooldown;

    hero.shotAge = 0;
    hero.timeSinceShot = 0;

    hero.recoilTimer = TUNING.recoilDuration;
    hero.recoil = 1;
    hero.muzzleFlash = 1;

    hero.lastShotTick = game?.tick ?? this._stepCount;

    hero.stats.shotsFired++;

    hero.muzzle = muzzle;

    return projectile ?? true;
  }

  updateAnimation(game, dt = STEP) {
    const hero = this.hero;
    const anim = hero.animation;

    const distanceX = hero.x - this._lastX -
      (hero.platformDeltaX ?? 0);

    const travelled = Math.abs(distanceX);

    if (travelled < 100) {
      hero.distanceTravelled += travelled;
      hero.distanceTraveled = hero.distanceTravelled;
    }

    const running = hero.grounded &&
      !hero.coverPose &&
      !hero.victory &&
      !hero.dead;

    const stride = lerp(
      TUNING.stride,
      TUNING.crouchStride,
      hero.crouchBlend
    );

    const speed = Math.abs(hero.vx);

    const runAmount = running
      ? smoothstep(4, hero.crouching ? 97 : 201, speed)
      : 0;

    hero.prevRunPhase = hero.runPhase;

    if (running && travelled > 0.0001 && travelled < 100) {
      hero.runDistance += travelled;

      const increment = travelled /
        Math.max(1, stride) * TAU;

      const previous = this._footPhase;

      this._footPhase += increment;

      hero.runPhase = wrap(
        this._footPhase,
        TAU
      );

      const oldFoot = Math.floor(
        (previous + 0.31) / Math.PI
      );

      const newFoot = Math.floor(
        (this._footPhase + 0.31) / Math.PI
      );

      if (
        oldFoot !== newFoot &&
        hero.footstepTimer <= 0 &&
        runAmount > 0.28 &&
        !hero.justLanded
      ) {
        const side = newFoot & 1 ? 1 : -1;

        hero.footstepIndex++;
        hero.footstepTimer = hero.crouching
          ? 0.145
          : 0.087;

        this._lastFoot = side;

        emit(game, 'FOOTSTEP', 'footstep', {
          id: hero.id,
          heroId: hero.id,
          ownerType: 'hero',
          x: hero.x + side * 19 * hero.facing,
          y: hero.y,
          vx: hero.vx,
          speed,
          side,
          crouching: hero.crouching,
          intensity: 0.33 + runAmount * 0.51,
          supportId: hero.supportId,
          seed: hash32(
            hero.seed ^ hero.footstepIndex ^ 0x1f13
          )
        });
      }
    } else if (!running) {
      hero.runPhase = wrap(
        hero.runPhase + dt * 1.37,
        TAU
      );

      this._footPhase = hero.runPhase;
    }

    const state = getAnimationState(hero);

    if (state !== hero.state) {
      anim.previousState = hero.state;
      hero.state = state;
      hero.stateTime = 0;
    } else {
      hero.stateTime += dt;
    }

    hero.animationState = state;

    anim.state = state;
    anim.stateTime = hero.stateTime;
    anim.time = hero.age;

    anim.runPhase = hero.runPhase;
    anim.stridePhase = hero.runPhase;
    anim.phase = hero.runPhase;
    anim.phaseUnits = 'radians';

    anim.runBlend = damp(
      anim.runBlend ?? 0,
      runAmount,
      running ? 15.3 : 8.7,
      dt
    );

    anim.crouchBlend = hero.crouchBlend;

    anim.airBlend = damp(
      anim.airBlend ?? 0,
      hero.grounded ? 0 : 1,
      19.4,
      dt
    );

    anim.jumpBlend = anim.airBlend;

    const landingT = saturate(
      hero.landingTimer /
      Math.max(STEP, TUNING.landingDuration)
    );

    anim.landing = landingT *
      (0.52 + (hero.landingStrength ?? 0) * 0.48);

    anim.landBlend = anim.landing;
    anim.landingTimer = hero.landingTimer;

    anim.hurtBlend = saturate(
      hero.hurtTimer /
      Math.max(STEP, TUNING.hitDuration)
    );

    anim.hurt = anim.hurtBlend;
    anim.aimAngle = hero.aimAngle;
    anim.localAimAngle = hero.localAimAngle;
    anim.aimSpace = 'world';

    anim.recoil = hero.recoil;
    anim.muzzleFlash = hero.muzzleFlash;

    anim.firing = hero.firing ||
      hero.shotAge < 0.085;

    anim.shooting = anim.firing;
    anim.fireHeld = hero.fireHeld ?? false;

    anim.coverPose = hero.coverPose;
    anim.victory = hero.victory;
    anim.grounded = hero.grounded;
    anim.crouching = hero.crouching;
    anim.jumping = hero.jumping;

    anim.distance = hero.runDistance;
    anim.speed = speed;
    anim.vx = hero.vx;
    anim.vy = hero.vy;
    anim.airTime = hero.airTime;
    anim.shotAge = hero.shotAge;
    anim.facing = hero.facing;

    anim.breath = Math.sin(hero.age * 2.71) * 0.5 + 0.5;

    anim.jumpProgress = saturate(
      (hero.vy + TUNING.jumpSpeed) /
      (TUNING.jumpSpeed * 2)
    );

    anim.invulnerability = hero.invulnerability;
    anim.hitFlash = hero.hitFlash;

    hero.runBlend = anim.runBlend;
    hero.airBlend = anim.airBlend;
    hero.landBlend = anim.landBlend;
    hero.hurtBlend = anim.hurtBlend;

    return anim;
  }

  takeHit(game, hit = {}) {
    const hero = this.hero;

    if (
      hero.dead ||
      hero.respawning ||
      hero.victory ||
      hero.coverPose ||
      hero.health <= 0 ||
      hero.invulnerability > 0 ||
      hit.damage === 0
    ) return false;

    const damage = Math.max(
      0,
      hit.damage ??
      hit.amount ??
      hit.source?.damage ??
      1
    );

    if (damage <= 0) return false;

    const previousHealth = hero.health;

    hero.health = Math.max(
      0,
      hero.health - damage
    );

    const actualDamage = previousHealth - hero.health;

    hero.stats.damageTaken += actualDamage;

    hero.invulnerability = TUNING.invulnerability;
    hero.invulnerable = hero.invulnerability;
    hero.invulnerableTime = hero.invulnerability;

    hero.hurtTimer = TUNING.hitDuration;
    hero.hitTimer = hero.hurtTimer;
    hero.stunTimer = TUNING.stunDuration;

    hero.hitFlash = 0.117;
    hero.damageFlash = hero.hitFlash;

    hero.chain = 0;
    hero.chainTimer = 0;

    const sourceX = hit.source?.x ??
      hit.origin?.x ??
      hit.point?.x ??
      hero.x + hero.facing * 90;

    const direction = Math.sign(
      hit.direction?.x ??
      hit.vx ??
      hero.x - sourceX
    ) || -hero.facing;

    const knockback = hit.knockback ??
      HERO.hitKnockback ??
      147;

    hero.knockbackX = direction *
      Math.max(0, knockback);

    hero.vx = hero.knockbackX;

    const lift = hit.knockbackY ??
      hit.lift ??
      HERO.hitLift ??
      0;

    if (lift > 0) {
      hero.vy = -Math.abs(lift);
      hero.grounded = false;
      hero.supportId = null;
      hero.platformId = null;
    }

    hero.lastHit = {
      sourceId: hit.sourceId ?? hit.source?.id ?? null,
      tick: game?.tick ?? this._stepCount,
      damage: actualDamage,
      direction
    };

    emit(game, 'HERO_HIT', 'heroHit', {
      id: hero.id,
      heroId: hero.id,
      sourceId: hero.lastHit.sourceId,
      x: hit.point?.x ?? hero.x,
      y: hit.point?.y ??
        hero.y - hero.colliderHeight * 0.54,
      damage: actualDamage,
      health: hero.health,
      maxHealth: hero.maxHealth,
      direction,
      intensity: clamp(actualDamage * 0.71, 0.43, 1.4),
      seed: hash32(hero.seed ^ this._stepCount ^ 0x8107)
    });

    if (hero.health <= 0) {
      hero.dead = true;
      hero.alive = false;
      hero.collidable = false;
      hero.respawning = false;
      hero.respawnTimer = GAME.respawnDelay ?? 1.15;

      hero.state = 'dead';
      hero.animationState = 'dead';
      hero.animation.state = 'dead';

      hero.firing = false;
      hero.fireHeld = false;

      emit(game, 'HERO_DEATH', 'heroDeath', {
        id: hero.id,
        heroId: hero.id,
        x: hero.x,
        y: hero.y,
        lives: hero.lives,
        sourceId: hero.lastHit.sourceId,
        seed: hash32(hero.seed ^ this._stepCount ^ 0xe117)
      });
    }

    return true;
  }

  respawn(game, checkpoint = {}) {
    const hero = this.hero;

    const source = checkpoint?.spawn ??
      checkpoint?.hero ??
      checkpoint ??
      {};

    const x = source.x ??
      source.heroX ??
      hero.x;

    let y = source.y ??
      source.heroY;

    if (!Number.isFinite(y)) {
      const ground = game?.terrain?.groundAt?.(x);

      y = Number.isFinite(ground)
        ? ground
        : hero.groundY ?? 0;
    }

    const identity = {
      id: hero.id,
      generation: hero.generation,
      creationTick: hero.creationTick,
      seed: hero.seed
    };

    const progress = {
      score: hero.score,
      lives: hero.lives,
      stats: { ...hero.stats },
      distanceTravelled: hero.distanceTravelled,
      distanceTraveled: hero.distanceTraveled
    };

    const fresh = createHero({
      ...source,
      x,
      y,
      id: hero.id,
      health: hero.maxHealth,
      lives: hero.lives,
      score: hero.score,
      seed: hero.seed,
      zoneId: source.zoneId ??
        checkpoint.zoneId ??
        game?.zoneId ??
        hero.zoneId,

      checkpointId: checkpoint.id ??
        hero.checkpointId,

      facing: source.facing ?? 1,
      grounded: source.grounded ?? true
    });

    for (const key of Object.keys(hero)) {
      if (!(key in fresh)) delete hero[key];
    }

    Object.assign(hero, fresh, identity, progress);

    hero.prevX = hero.x;
    hero.prevY = hero.y;

    hero.invulnerability = HERO.respawnInvulnerability ??
      1.67;

    hero.invulnerable = hero.invulnerability;
    hero.invulnerableTime = hero.invulnerability;

    hero.active = true;
    hero.enabled = true;
    hero.visible = true;
    hero.alive = true;
    hero.collidable = true;
    hero.dead = false;
    hero.respawning = false;

    if (hero.grounded && game?.physics) {
      game.physics.resolveGround(hero);
    }

    this.reset(hero);

    emit(game, 'HERO_RESPAWN', 'heroRespawn', {
      id: hero.id,
      heroId: hero.id,
      x: hero.x,
      y: hero.y,
      checkpointId: hero.checkpointId,
      health: hero.health,
      lives: hero.lives,
      seed: hero.seed
    });

    return hero;
  }

  setCoverPose(enabled) {
    const hero = this.hero;

    this._cover = Boolean(enabled);

    hero.coverPose = this._cover || this._victory;

    if (this._cover) {
      hero.vx = 0;
      hero.vy = 0;
      hero.firing = false;
      hero.shooting = false;

      hero.localAimAngle = -0.32;
      hero.aimAngle = worldAngle(-0.32, hero.facing);

      hero.aimDirection = getHeroAimDirection(hero);
      hero.muzzle = getHeroMuzzle(hero);

      hero.state = this._victory ? 'victory' : 'cover';

      hero.animation.state = hero.state;
      hero.animation.coverPose = true;

      hero.animation.runBlend = 0;
      hero.animation.airBlend = 0;
      hero.animation.crouchBlend = 0;

      hero.crouchBlend = 0;
    } else if (!this._victory) {
      hero.state = 'idle';
      hero.animation.state = 'idle';
      hero.animation.coverPose = false;
    }

    return this;
  }

  setVictory(enabled) {
    this._victory = Boolean(enabled);

    const hero = this.hero;

    hero.victory = this._victory;
    hero.animation.victory = this._victory;

    if (this._victory) {
      this.setCoverPose(true);

      hero.state = 'victory';
      hero.animation.state = 'victory';

      hero.facing = 1;
      hero.invulnerability = Math.max(
        hero.invulnerability,
        GAME.victoryDelay ?? 2.1
      );
    } else {
      this.setCoverPose(false);
    }

    return this;
  }

  snapshot() {
    return {
      lastJump: this._lastJump,
      lastFire: this._lastFire,
      lastCrouch: this._lastCrouch,
      jumpConsumed: this._jumpConsumed,
      previousSupport: this._previousSupport,
      lastX: this._lastX,
      lastY: this._lastY,
      cover: this._cover,
      victory: this._victory,
      stepCount: this._stepCount,
      footPhase: this._footPhase,
      lastFoot: this._lastFoot
    };
  }

  restore(snapshot = {}, hero = this.hero) {
    this.reset(hero);

    this._lastJump = snapshot.lastJump ?? false;
    this._lastFire = snapshot.lastFire ?? false;
    this._lastCrouch = snapshot.lastCrouch ?? false;
    this._jumpConsumed = snapshot.jumpConsumed ?? false;

    this._previousSupport = snapshot.previousSupport ??
      hero.supportId;

    this._lastX = snapshot.lastX ?? hero.x;
    this._lastY = snapshot.lastY ?? hero.y;

    this._cover = snapshot.cover ?? hero.coverPose;
    this._victory = snapshot.victory ?? hero.victory;

    this._stepCount = snapshot.stepCount ?? 0;
    this._footPhase = snapshot.footPhase ?? hero.runPhase;
    this._lastFoot = snapshot.lastFoot ?? -1;

    return this;
  }
}

export const HERO_CONTROLLER_TUNING = TUNING;