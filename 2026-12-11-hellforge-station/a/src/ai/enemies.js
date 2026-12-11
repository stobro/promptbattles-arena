import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { ENEMY_TUNING, PLAYER_TUNING } from '../data/tuning.js';
import { makePlayerBody, makeProjectileBody } from '../systems/physics.js';
import { RNG, clamp, damp, TAU } from '../core/math.js';

const _player = new THREE.Vector3();
const _target = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _velocity = new THREE.Vector3();
const _delta = new THREE.Vector3();

const FALLBACK = {
  imp: {
    health: 105, armour: 0, speed: 6.1, height: 1.95, radius: 0.55, mass: 0.72,
    attackRange: 23, attackCooldown: 1.55, meleeRange: 1.65, meleeDamage: 17,
    fireballSpeed: 17, fireballDamage: 22, climbSpeed: 4.5,
    staggerThreshold: 38, gloryHealthRatio: 0.32, gore: 1
  },
  brute: {
    health: 680, armour: 240, speed: 4.25, height: 3.25, radius: 1.05, mass: 3.8,
    attackRange: 2.65, attackCooldown: 1.25, meleeRange: 2.65, meleeDamage: 42,
    chargeSpeed: 18, chargeDamage: 58, chargeCooldown: 4.5, chargeMinRange: 5,
    chargeMaxRange: 24, staggerThreshold: 105, gloryHealthRatio: 0.24, gore: 2.3
  },
  skull: {
    health: 85, armour: 0, speed: 7.4, height: 1.15, radius: 0.62, mass: 0.55,
    attackRange: 18, attackCooldown: 1.8, meleeRange: 1.25, meleeDamage: 24,
    lungeSpeed: 15, fireDamage: 18, hoverHeight: 3.3,
    staggerThreshold: 32, gloryHealthRatio: 0.4, gore: 0.75
  }
};

let enemySequence = 1;

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (value?.vector) return vector(value.vector, target);
  if (value?.position) return vector(value.position, target);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') return target.set(value.x || 0, value.y || 0, value.z || 0);
  return target.set(0, 0, 0);
}

function stat(tuning, names, fallback) {
  for (const name of names) if (Number.isFinite(tuning?.[name])) return tuning[name];
  return fallback;
}

function angleDelta(a, b) {
  let delta = (b - a) % TAU;
  if (delta > Math.PI) delta -= TAU;
  if (delta < -Math.PI) delta += TAU;
  return delta;
}

function playerCentre(player, target = _player) {
  if (!player) return target.set(0, 1.5, 0);
  if (player.getEyePosition) return player.getEyePosition(target);
  vector(player.body?.position || player.position, target);
  target.y += player.body?.height ? player.body.height * 0.55 : PLAYER_TUNING.eyeHeight;
  return target;
}

function enemyCentre(enemy, target = _origin) {
  target.copy(enemy.body.position);
  if (enemy.type === 'skull') return target;
  target.y += enemy.height * 0.58;
  return target;
}

export class EnemySystem {
  constructor(scene, factory, navigation, physics, projectiles, events) {
    this.scene = scene;
    this.factory = factory;
    this.navigation = navigation;
    this.physics = physics;
    this.projectiles = projectiles;
    this.events = events;
    this.group = new THREE.Group();
    this.group.name = 'hellforge_demons';
    scene.add(this.group);
    this.enemies = [];
    this.byId = new Map();
    this.rng = new RNG(0xde4017);
    this.time = 0;
    this.player = null;
    this.killCount = 0;
    this.disposed = false;
  }

  tuningFor(type) {
    return { ...FALLBACK[type], ...(ENEMY_TUNING[type] || {}) };
  }

  spawn(type, position, options = {}) {
    const canonical = type === 'lostSoul' ? 'skull' : type === 'armouredBrute' ? 'brute' : type;
    if (!FALLBACK[canonical]) throw new Error(`Unknown demon type: ${type}`);
    const tuning = this.tuningFor(canonical);
    const rig = this.factory.create(canonical);
    const spawnPosition = vector(position, new THREE.Vector3());
    const id = options.id || `demon_${canonical}_${enemySequence++}`;
    const flying = canonical === 'skull';
    const body = flying
      ? makeProjectileBody(spawnPosition, options.radius ?? tuning.radius)
      : makePlayerBody(spawnPosition);

    body.radius = options.radius ?? tuning.radius;
    body.height = options.height ?? tuning.height;
    body.mass = tuning.mass;
    body.stepHeight = canonical === 'brute' ? 0.68 : 0.5;
    body.groundSnap = 0.12;
    body.explosionScale = canonical === 'brute' ? 0.42 : canonical === 'skull' ? 0.8 : 0.9;
    body.active = true;
    this.physics?.registerBody?.(body);

    const maxHealth = options.health ?? options.maxHealth ?? tuning.health * (options.healthScale || 1);
    const maxArmour = options.armour ?? tuning.armour * (options.armourScale || 1);
    const enemy = {
      id,
      kind: 'enemy',
      type: canonical,
      enemyType: canonical,
      name: options.name || canonical,
      active: true,
      alive: true,
      dead: false,
      remove: false,
      rig,
      object: rig.group,
      group: rig.group,
      body,
      position: body.position,
      velocity: body.velocity,
      tuning,
      radius: body.radius,
      height: body.height,
      health: maxHealth,
      maxHealth,
      armour: maxArmour,
      maxArmour,
      speed: options.speed ?? tuning.speed,
      damageScale: options.damageScale ?? 1,
      roomId: options.roomId || this.navigation?.world?.getRoomAt?.(spawnPosition)?.id || null,
      spawnPosition: spawnPosition.clone(),
      spawnOptions: options,
      state: options.state || 'spawn',
      previousState: 'spawn',
      stateTime: 0,
      age: 0,
      spawnDuration: options.spawnDuration ?? (canonical === 'brute' ? 0.72 : 0.46),
      attackCooldown: this.rng.range(0.35, 1.05),
      chargeCooldown: this.rng.range(0.7, 2),
      lavaCooldown: 0,
      attackPhase: 0,
      attackTimer: 0,
      chargeTimer: 0,
      chargeDirection: new THREE.Vector3(0, 0, 1),
      chargeHit: false,
      lungeTimer: 0,
      staggered: false,
      staggerRemaining: 0,
      staggerThreshold: tuning.staggerThreshold,
      gloryHealthRatio: tuning.gloryHealthRatio,
      climbing: Boolean(options.climbing),
      climbRoute: null,
      climbIndex: 0,
      climbComplete: !options.climbing,
      flying,
      hoverHeight: options.hoverHeight ?? tuning.hoverHeight,
      orbitWeight: options.orbitWeight ?? 0.55,
      orbitSign: options.orbitSign || this.rng.sign(),
      yaw: options.yaw ?? this.rng.range(-Math.PI, Math.PI),
      desiredYaw: options.yaw ?? 0,
      moveSpeed: 0,
      horizontalSpeed: 0,
      desiredVelocity: new THREE.Vector3(),
      neighbors: this.enemies,
      noAttack: Boolean(options.noAttack || options.passive),
      noMovement: Boolean(options.noMovement),
      invulnerable: Boolean(options.invulnerable),
      deathTime: 0,
      deathProgress: 0,
      deathSide: this.rng.sign(),
      hitFlash: 0,
      lastDamage: null,
      lastAttacker: null,
      killReported: false,
      corpseLifetime: options.corpseLifetime ?? 7,
      custom: options.custom || null,
      tag: options.tag || null
    };

    body.enemy = enemy;
    body.onExplosion = (impulse, origin) => {
      if (!enemy.alive) return;
      enemy.lastExplosion = { impulse: impulse.clone(), origin: origin.clone(), time: this.time };
      if (impulse.length() > tuning.staggerThreshold * 0.06) {
        this.stagger(enemy, clamp(impulse.length() * 0.025, 0.12, 0.65));
      }
    };

    rig.group.position.copy(spawnPosition);
    rig.group.rotation.y = enemy.yaw;
    rig.group.visible = true;
    rig.group.userData.enemy = enemy;
    this.group.add(rig.group);
    this.enemies.push(enemy);
    this.byId.set(id, enemy);

    if (enemy.climbing) {
      enemy.climbRoute = options.climbRoute || this.navigation?.findClimbRoute?.(enemy, options.target || spawnPosition) || [];
      if (!enemy.climbRoute.length) {
        const landing = spawnPosition.clone();
        landing.y = options.groundY ?? 0.03;
        landing.x += Math.sin(enemy.yaw) * 1.6;
        landing.z += Math.cos(enemy.yaw) * 1.6;
        enemy.climbRoute = [
          { id: `${id}_wall`, vector: spawnPosition.clone(), type: 'climb' },
          { id: `${id}_landing`, vector: landing, type: 'landing' }
        ];
      }
      enemy.state = 'climb';
    }

    this.events?.emit(EVENTS.ENEMY_SPAWN, {
      id, enemy, type: canonical, enemyType: canonical,
      roomId: enemy.roomId, position: spawnPosition.toArray(), options
    });
    this.events?.emit(EVENTS.PARTICLE, {
      type: canonical === 'skull' ? 'fireball' : 'embers',
      position: [spawnPosition.x, spawnPosition.y + enemy.height * 0.45, spawnPosition.z],
      count: canonical === 'brute' ? 18 : 9,
      power: canonical === 'brute' ? 0.85 : 0.45,
      roomId: enemy.roomId
    });
    this.events?.emit(EVENTS.SOUND, {
      name: canonical === 'brute' ? 'bruteRoar' : canonical === 'skull' ? 'skullLunge' : 'impRoar',
      position: spawnPosition.toArray(),
      volume: options.announce === false ? 0 : undefined
    });
    return enemy;
  }

  get(id) {
    return this.byId.get(id) || null;
  }

  list() {
    return this.enemies;
  }

  aliveCount(roomId = null) {
    let count = 0;
    for (const enemy of this.enemies) {
      if (!enemy.alive || enemy.dead) continue;
      if (roomId && enemy.roomId !== roomId) continue;
      count++;
    }
    return count;
  }

  setState(enemy, state) {
    if (enemy.state === state) return;
    enemy.previousState = enemy.state;
    enemy.state = state;
    enemy.stateTime = 0;
    if (state !== 'attack') enemy.attackPhase = 0;
  }

  stagger(enemyOrId, duration = 0.45) {
    const enemy = typeof enemyOrId === 'string' ? this.get(enemyOrId) : enemyOrId;
    if (!enemy?.alive) return false;
    enemy.staggered = true;
    enemy.staggerRemaining = Math.max(enemy.staggerRemaining, duration);
    this.setState(enemy, 'stagger');
    this.events?.emit(EVENTS.ENEMY_STAGGER, {
      id: enemy.id, enemy, enemyType: enemy.type, duration,
      position: enemy.body.position.toArray()
    });
    return true;
  }

  faceTarget(enemy, target, dt, rate = 10) {
    _direction.subVectors(target, enemy.body.position);
    enemy.desiredYaw = Math.atan2(_direction.x, _direction.z);
    enemy.yaw += angleDelta(enemy.yaw, enemy.desiredYaw) * (1 - Math.exp(-rate * dt));
  }

  canAttack(enemy, player) {
    return !enemy.noAttack && player && !player.dead && player.health > 0 && enemy.attackCooldown <= 0;
  }

  hasLineOfSight(enemy, target) {
    enemyCentre(enemy, _origin);
    return this.navigation?.hasLineOfSight?.(_origin, target) ?? true;
  }

  launchFireball(enemy, player, type = 'fireball') {
    const target = playerCentre(player, _target);
    enemyCentre(enemy, _origin);
    _direction.subVectors(target, _origin);
    const distance = _direction.length();
    if (distance < 0.01) _direction.set(0, 0, 1);
    else _direction.multiplyScalar(1 / distance);

    const speed = type === 'skullFire' ? 18 : stat(enemy.tuning, ['fireballSpeed', 'projectileSpeed'], 17);
    if (player.body?.velocity && distance > 4) {
      _target.copy(target).addScaledVector(player.body.velocity, clamp(distance / speed * 0.32, 0, 0.42));
      _direction.subVectors(_target, _origin).normalize();
    }
    _origin.addScaledVector(_direction, enemy.radius + 0.35);
    _velocity.copy(_direction).multiplyScalar(speed);
    const projectile = this.projectiles?.spawn(type, enemy, _origin, _velocity, {
      friendly: false,
      damage: type === 'skullFire'
        ? stat(enemy.tuning, ['fireDamage'], 18) * enemy.damageScale
        : stat(enemy.tuning, ['fireballDamage'], 22) * enemy.damageScale
    });
    enemy.attackCooldown = stat(enemy.tuning, ['attackCooldown'], enemy.type === 'skull' ? 1.8 : 1.55) * this.rng.range(0.84, 1.18);
    enemy.attackTimer = 0.48;
    enemy.attackPhase = 0;
    this.setState(enemy, 'attack');
    this.events?.emit(EVENTS.ENEMY_ATTACK, {
      id: enemy.id, enemy, enemyType: enemy.type, attack: 'fireball',
      projectile, position: _origin.toArray(), target: player
    });
    return projectile;
  }

  melee(enemy, player, damage, range, attack = 'melee') {
    const target = playerCentre(player, _target);
    enemyCentre(enemy, _origin);
    const distance = _origin.distanceTo(target);
    if (distance > range + PLAYER_TUNING.radius + 0.55) return false;
    player.damage?.(damage * enemy.damageScale, {
      source: enemy,
      sourcePosition: enemy.body.position.toArray(),
      point: target.toArray(),
      direction: _direction.subVectors(target, _origin).normalize().toArray(),
      damageType: attack
    });
    enemy.attackCooldown = stat(enemy.tuning, ['attackCooldown'], 1.3);
    enemy.attackTimer = 0.48;
    enemy.attackPhase = 0;
    this.setState(enemy, 'attack');
    this.events?.emit(EVENTS.ENEMY_ATTACK, {
      id: enemy.id, enemy, enemyType: enemy.type, attack,
      damage, position: enemy.body.position.toArray(), target: player
    });
    this.events?.emit(EVENTS.SHAKE, {
      amount: enemy.type === 'brute' ? 0.45 : 0.18,
      duration: 0.25
    });
    return true;
  }

  updateClimbing(enemy, dt, player) {
    const route = enemy.climbRoute;
    if (!route?.length || enemy.climbIndex >= route.length) {
      enemy.climbing = false;
      enemy.climbComplete = true;
      enemy.body.active = true;
      this.setState(enemy, 'seek');
      return;
    }

    const waypoint = route[enemy.climbIndex];
    vector(waypoint.vector || waypoint.position, _target);
    _direction.subVectors(_target, enemy.body.position);
    const distance = _direction.length();
    const speed = stat(enemy.tuning, ['climbSpeed'], 4.5);
    if (distance < 0.16) {
      enemy.body.position.copy(_target);
      enemy.climbIndex++;
      if (enemy.climbIndex >= route.length) {
        enemy.climbing = false;
        enemy.climbComplete = true;
        this.setState(enemy, 'seek');
      }
      return;
    }

    _direction.multiplyScalar(1 / distance);
    enemy.body.position.addScaledVector(_direction, Math.min(distance, speed * dt));
    enemy.body.velocity.copy(_direction).multiplyScalar(speed);
    enemy.moveSpeed = speed;
    enemy.horizontalSpeed = speed;
    this.faceTarget(enemy, playerCentre(player, _player), dt, 7);
    if (this.canAttack(enemy, player) && enemy.climbIndex > 0 && this.hasLineOfSight(enemy, _player)) {
      this.launchFireball(enemy, player);
      enemy.state = 'climb';
    }
  }

  updateGroundMovement(enemy, target, dt, speedScale = 1) {
    if (enemy.noMovement) {
      enemy.body.velocity.x = damp(enemy.body.velocity.x, 0, 8, dt);
      enemy.body.velocity.z = damp(enemy.body.velocity.z, 0, 8, dt);
    } else {
      enemy.speed = (enemy.spawnOptions.speed ?? enemy.tuning.speed) * speedScale;
      const desired = this.navigation?.steer(enemy, target, dt) ||
        _direction.subVectors(target, enemy.body.position).setY(0).normalize().multiplyScalar(enemy.speed);
      enemy.desiredVelocity.copy(desired);
      const acceleration = enemy.type === 'brute' ? 7.5 : 11;
      enemy.body.velocity.x = damp(enemy.body.velocity.x, desired.x, acceleration, dt);
      enemy.body.velocity.z = damp(enemy.body.velocity.z, desired.z, acceleration, dt);
    }

    enemy.body.velocity.y = Math.max(-42, enemy.body.velocity.y - PLAYER_TUNING.gravity * dt);
    _delta.copy(enemy.body.velocity).multiplyScalar(dt);
    this.physics?.moveCapsule(enemy.body, _delta, dt);
    enemy.horizontalSpeed = Math.hypot(enemy.body.velocity.x, enemy.body.velocity.z);
    enemy.moveSpeed = enemy.horizontalSpeed;
  }

  updateImp(enemy, dt, player) {
    const target = playerCentre(player, _target);
    if (enemy.climbing) {
      this.updateClimbing(enemy, dt, player);
      return;
    }

    this.faceTarget(enemy, target, dt);
    const distance = enemy.body.position.distanceTo(target);
    const lineOfSight = this.hasLineOfSight(enemy, target);

    if (this.canAttack(enemy, player) && distance < stat(enemy.tuning, ['meleeRange'], 1.65) + 0.8) {
      this.melee(enemy, player, stat(enemy.tuning, ['meleeDamage'], 17), stat(enemy.tuning, ['meleeRange'], 1.65), 'claw');
    } else if (this.canAttack(enemy, player) && distance < stat(enemy.tuning, ['attackRange'], 23) && lineOfSight) {
      this.launchFireball(enemy, player, 'fireball');
    }

    this.updateGroundMovement(enemy, target, dt, enemy.state === 'attack' && enemy.attackTimer > 0 ? 0.25 : distance < 5 ? 0.65 : 1);
  }

  beginCharge(enemy, player) {
    const target = playerCentre(player, _target);
    enemy.chargeDirection.subVectors(target, enemy.body.position);
    enemy.chargeDirection.y = 0;
    if (enemy.chargeDirection.lengthSq() < 0.01) enemy.chargeDirection.set(0, 0, 1);
    enemy.chargeDirection.normalize();
    enemy.chargeTimer = 0.62;
    enemy.chargeHit = false;
    enemy.chargeCooldown = stat(enemy.tuning, ['chargeCooldown'], 4.5) * this.rng.range(0.9, 1.2);
    this.setState(enemy, 'chargeWindup');
    this.events?.emit(EVENTS.ENEMY_ATTACK, {
      id: enemy.id, enemy, enemyType: 'brute', attack: 'charge',
      position: enemy.body.position.toArray()
    });
  }

  updateBrute(enemy, dt, player) {
    const target = playerCentre(player, _target);
    const distance = enemy.body.position.distanceTo(target);

    if (enemy.state === 'chargeWindup') {
      this.faceTarget(enemy, target, dt, 5);
      enemy.body.velocity.x = damp(enemy.body.velocity.x, 0, 12, dt);
      enemy.body.velocity.z = damp(enemy.body.velocity.z, 0, 12, dt);
      enemy.chargeTimer -= dt;
      enemy.moveSpeed = 0;
      if (enemy.chargeTimer <= 0) {
        enemy.chargeTimer = 1.3;
        this.setState(enemy, 'charge');
      }
      this.applyGroundPhysics(enemy, dt);
      return;
    }

    if (enemy.state === 'charge') {
      const chargeSpeed = stat(enemy.tuning, ['chargeSpeed'], 18);
      enemy.chargeTimer -= dt;
      enemy.body.velocity.x = enemy.chargeDirection.x * chargeSpeed;
      enemy.body.velocity.z = enemy.chargeDirection.z * chargeSpeed;
      enemy.desiredYaw = Math.atan2(enemy.chargeDirection.x, enemy.chargeDirection.z);
      enemy.yaw += angleDelta(enemy.yaw, enemy.desiredYaw) * (1 - Math.exp(-18 * dt));
      this.applyGroundPhysics(enemy, dt);
      enemy.moveSpeed = chargeSpeed;
      enemy.horizontalSpeed = chargeSpeed;

      const newDistance = enemy.body.position.distanceTo(target);
      if (!enemy.chargeHit && newDistance < enemy.radius + PLAYER_TUNING.radius + 1.05) {
        enemy.chargeHit = true;
        player.damage?.(stat(enemy.tuning, ['chargeDamage'], 58) * enemy.damageScale, {
          source: enemy,
          sourcePosition: enemy.body.position.toArray(),
          direction: enemy.chargeDirection.toArray(),
          damageType: 'charge'
        });
        player.addImpulse?.([
          enemy.chargeDirection.x * 9, 5.5, enemy.chargeDirection.z * 9
        ]);
        enemy.chargeTimer = 0;
      }
      if (enemy.body.collisionCount > 0 || enemy.chargeTimer <= 0) {
        this.events?.emit(EVENTS.SHAKE, { amount: 0.38, duration: 0.32 });
        this.events?.emit(EVENTS.PARTICLE, {
          type: 'dust', position: enemy.body.position.toArray(), count: 12, power: 0.8
        });
        this.stagger(enemy, enemy.chargeHit ? 0.35 : 0.72);
        this.setState(enemy, 'seek');
      }
      return;
    }

    this.faceTarget(enemy, target, dt, 7);
    if (
      this.canAttack(enemy, player) &&
      enemy.chargeCooldown <= 0 &&
      distance > stat(enemy.tuning, ['chargeMinRange'], 5) &&
      distance < stat(enemy.tuning, ['chargeMaxRange'], 24) &&
      this.hasLineOfSight(enemy, target)
    ) {
      this.beginCharge(enemy, player);
      return;
    }
    if (this.canAttack(enemy, player) && distance < stat(enemy.tuning, ['meleeRange'], 2.65) + 0.9) {
      this.melee(enemy, player, stat(enemy.tuning, ['meleeDamage'], 42), stat(enemy.tuning, ['meleeRange'], 2.65), 'bruteSmash');
    }
    this.updateGroundMovement(enemy, target, dt, enemy.state === 'attack' ? 0.2 : 1);
  }

  applyGroundPhysics(enemy, dt) {
    enemy.body.velocity.y = Math.max(-42, enemy.body.velocity.y - PLAYER_TUNING.gravity * dt);
    _delta.copy(enemy.body.velocity).multiplyScalar(dt);
    this.physics?.moveCapsule(enemy.body, _delta, dt);
    enemy.horizontalSpeed = Math.hypot(enemy.body.velocity.x, enemy.body.velocity.z);
  }

  beginSkullLunge(enemy, player) {
    playerCentre(player, _target);
    enemyCentre(enemy, _origin);
    enemy.chargeDirection.subVectors(_target, _origin).normalize();
    enemy.lungeTimer = 0.68;
    enemy.chargeHit = false;
    enemy.attackCooldown = stat(enemy.tuning, ['attackCooldown'], 1.8) * 1.4;
    this.setState(enemy, 'lunge');
    this.events?.emit(EVENTS.ENEMY_ATTACK, {
      id: enemy.id, enemy, enemyType: 'skull', attack: 'lunge',
      position: enemy.body.position.toArray()
    });
  }

  updateSkull(enemy, dt, player) {
    const target = playerCentre(player, _target);
    this.faceTarget(enemy, target, dt, 12);
    const distance = enemy.body.position.distanceTo(target);

    if (enemy.state === 'lunge') {
      enemy.lungeTimer -= dt;
      const speed = stat(enemy.tuning, ['lungeSpeed'], 15);
      enemy.body.velocity.copy(enemy.chargeDirection).multiplyScalar(speed);
      _delta.copy(enemy.body.velocity).multiplyScalar(dt);
      const hit = this.physics?.moveSphere(enemy.body, _delta, dt);
      if (hit) {
        enemy.body.velocity.reflect(hit.normal).multiplyScalar(0.5);
        enemy.lungeTimer = 0;
      }
      if (!enemy.chargeHit && enemy.body.position.distanceTo(target) < enemy.radius + 0.85) {
        enemy.chargeHit = true;
        player.damage?.(stat(enemy.tuning, ['meleeDamage'], 24) * enemy.damageScale, {
          source: enemy,
          sourcePosition: enemy.body.position.toArray(),
          direction: enemy.chargeDirection.toArray(),
          damageType: 'skullLunge'
        });
        enemy.lungeTimer = 0;
      }
      if (enemy.lungeTimer <= 0) this.setState(enemy, 'seek');
      enemy.moveSpeed = speed;
      return;
    }

    if (this.canAttack(enemy, player)) {
      if (distance < 10 && distance > 1.8 && this.hasLineOfSight(enemy, target)) {
        this.beginSkullLunge(enemy, player);
        return;
      }
      if (distance < stat(enemy.tuning, ['attackRange'], 18) && this.hasLineOfSight(enemy, target)) {
        this.launchFireball(enemy, player, 'skullFire');
      }
    }

    enemy.hoverHeight = enemy.spawnOptions.hoverHeight ?? stat(enemy.tuning, ['hoverHeight'], 3.3);
    enemy.orbitWeight = distance < 4 ? 1.15 : 0.55;
    enemy.speed = stat(enemy.tuning, ['speed'], 7.4);
    const desired = this.navigation?.steer(enemy, target, dt) ||
      _direction.subVectors(target, enemy.body.position).normalize().multiplyScalar(enemy.speed);
    desired.y += Math.sin(this.time * 2.1 + enemy.age) * 0.75;
    enemy.desiredVelocity.copy(desired);
    enemy.body.velocity.x = damp(enemy.body.velocity.x, desired.x, 5.5, dt);
    enemy.body.velocity.y = damp(enemy.body.velocity.y, desired.y, 5, dt);
    enemy.body.velocity.z = damp(enemy.body.velocity.z, desired.z, 5.5, dt);
    _delta.copy(enemy.body.velocity).multiplyScalar(dt);
    const collision = this.physics?.moveSphere(enemy.body, _delta, dt);
    if (collision) enemy.body.velocity.reflect(collision.normal).multiplyScalar(0.6);
    enemy.moveSpeed = enemy.body.velocity.length();
  }

  updateLava(enemy, dt) {
    enemy.lavaCooldown = Math.max(0, enemy.lavaCooldown - dt);
    if (enemy.flying || enemy.climbing || !enemy.alive) return;
    const lava = this.physics?.isInLava?.(enemy.body.position);
    if (lava && enemy.lavaCooldown <= 0) {
      enemy.lavaCooldown = 0.3;
      this.damageEnemy(enemy.id, (lava.damage || 38) * 0.3, {
        point: enemy.body.position.clone(),
        normal: new THREE.Vector3(0, 1, 0),
        damageType: 'lava',
        ignoreInvulnerability: true,
        bypassArmour: true
      });
      this.events?.emit(EVENTS.LAVA_SPLASH, {
        position: [enemy.body.position.x, lava.surfaceY, enemy.body.position.z],
        lava,
        enemy
      });
    }
  }

  updateDeath(enemy, dt) {
    enemy.deathTime += dt;
    enemy.deathProgress = clamp(enemy.deathTime / (enemy.type === 'brute' ? 0.85 : 0.58), 0, 1);
    enemy.moveSpeed = 0;

    if (enemy.type === 'skull') {
      enemy.body.velocity.y -= 17 * dt;
      enemy.body.position.addScaledVector(enemy.body.velocity, dt);
      if (enemy.body.position.y < 0.55) {
        enemy.body.position.y = 0.55;
        enemy.body.velocity.multiplyScalar(0.4);
        enemy.body.velocity.y = Math.abs(enemy.body.velocity.y) * 0.25;
      }
    } else if (enemy.deathTime < 0.5) {
      enemy.body.position.addScaledVector(enemy.body.velocity, dt);
      enemy.body.velocity.multiplyScalar(Math.exp(-5 * dt));
    }

    if (enemy.deathTime > enemy.corpseLifetime - 1) {
      const fade = clamp(enemy.corpseLifetime - enemy.deathTime, 0, 1);
      enemy.rig.motion.scale.multiplyScalar(0.995);
      enemy.rig.group.position.y -= dt * (1 - fade) * 0.35;
    }
    if (enemy.deathTime >= enemy.corpseLifetime) this.remove(enemy);
  }

  syncRig(enemy, dt) {
    enemy.rig.group.position.copy(enemy.body.position);
    enemy.rig.group.rotation.y = enemy.yaw;
    const spawnProgress = enemy.state === 'spawn'
      ? clamp(enemy.stateTime / Math.max(0.01, enemy.spawnDuration), 0, 1)
      : 1;
    const attackPhase = enemy.attackTimer > 0 ? clamp(1 - enemy.attackTimer / 0.48, 0, 1) : 0;
    enemy.attackPhase = attackPhase;

    this.factory.pose(enemy.rig, {
      state: enemy.state,
      speed: enemy.moveSpeed,
      runSpeed: enemy.type === 'brute' && enemy.state === 'charge'
        ? stat(enemy.tuning, ['chargeSpeed'], 18)
        : enemy.tuning.speed,
      attackPhase,
      charge: enemy.state === 'charge' || enemy.state === 'chargeWindup' || enemy.state === 'lunge' ? 1 : 0,
      climbing: enemy.climbing,
      stagger: enemy.state === 'stagger' ? 1 : 0,
      dead: enemy.dead,
      deathProgress: enemy.deathProgress,
      deathSide: enemy.deathSide,
      spawnProgress,
      lookPitch: clamp((_player.y - enemy.body.position.y - enemy.height * 0.7) * 0.07, -0.35, 0.35)
    }, this.time, dt);
  }

  update(dt, player) {
    this.time += dt;
    this.player = player || this.player;
    playerCentre(this.player, _player);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      enemy.age += dt;
      enemy.stateTime += dt;
      enemy.attackCooldown = Math.max(0, enemy.attackCooldown - dt);
      enemy.chargeCooldown = Math.max(0, enemy.chargeCooldown - dt);
      enemy.attackTimer = Math.max(0, enemy.attackTimer - dt);
      enemy.hitFlash = Math.max(0, enemy.hitFlash - dt * 6);

      if (enemy.dead) {
        this.updateDeath(enemy, dt);
        if (enemy.remove) continue;
        this.syncRig(enemy, dt);
        continue;
      }
      if (!enemy.active) continue;

      if (enemy.staggerRemaining > 0) {
        enemy.staggerRemaining = Math.max(0, enemy.staggerRemaining - dt);
        if (enemy.staggerRemaining <= 0) {
          enemy.staggered = false;
          this.setState(enemy, 'seek');
        }
      }

      if (enemy.state === 'spawn') {
        enemy.moveSpeed = 0;
        if (!enemy.flying) this.applyGroundPhysics(enemy, dt);
        if (enemy.stateTime >= enemy.spawnDuration) {
          this.setState(enemy, enemy.climbing ? 'climb' : 'seek');
        }
      } else if (enemy.staggerRemaining > 0 || enemy.state === 'stagger') {
        enemy.moveSpeed = 0;
        if (enemy.flying) {
          enemy.body.velocity.multiplyScalar(Math.exp(-4 * dt));
          enemy.body.position.addScaledVector(enemy.body.velocity, dt);
        } else {
          enemy.body.velocity.x = damp(enemy.body.velocity.x, 0, 5, dt);
          enemy.body.velocity.z = damp(enemy.body.velocity.z, 0, 5, dt);
          this.applyGroundPhysics(enemy, dt);
        }
      } else if (this.player && !this.player.dead) {
        if (enemy.type === 'brute') this.updateBrute(enemy, dt, this.player);
        else if (enemy.type === 'skull') this.updateSkull(enemy, dt, this.player);
        else this.updateImp(enemy, dt, this.player);
      } else {
        enemy.moveSpeed = 0;
        if (!enemy.flying) this.applyGroundPhysics(enemy, dt);
      }

      if (enemy.body.position.y < (this.physics?.killY ?? -12)) {
        this.damageEnemy(enemy.id, enemy.maxHealth + enemy.maxArmour + 1000, {
          point: enemy.body.position.clone(),
          normal: new THREE.Vector3(0, 1, 0),
          bypassArmour: true,
          ignoreInvulnerability: true,
          damageType: 'void'
        });
      }
      this.updateLava(enemy, dt);
      this.syncRig(enemy, dt);
    }
  }

  damageEnemy(id, amount, hit = {}) {
    const enemy = typeof id === 'string' ? this.get(id) : id;
    if (!enemy || !enemy.alive || enemy.dead || amount <= 0) return 0;
    if (enemy.invulnerable && !hit.ignoreInvulnerability && !hit.glory) return 0;

    let incoming = Math.max(0, amount);
    let absorbed = 0;
    if (enemy.armour > 0 && !hit.bypassArmour && !hit.glory) {
      const absorption = enemy.tuning.armourAbsorption ?? 0.68;
      absorbed = Math.min(enemy.armour, incoming * absorption);
      enemy.armour -= absorbed;
      incoming -= absorbed;
      if (absorbed > 0) {
        this.events?.emit(EVENTS.PARTICLE, {
          type: 'sparks',
          position: hit.point?.toArray?.() || hit.point || enemy.body.position.toArray(),
          direction: hit.normal?.toArray?.() || hit.normal || [0, 1, 0],
          count: clamp(Math.ceil(absorbed * 0.08), 2, 9),
          power: 0.45
        });
      }
    }

    const dealt = Math.min(enemy.health, incoming);
    enemy.health = Math.max(0, enemy.health - incoming);
    enemy.lastDamage = {
      amount: dealt, absorbed, hit, health: enemy.health, armour: enemy.armour, time: this.time
    };
    enemy.lastAttacker = hit.source || null;
    enemy.hitFlash = 1;
    this.factory.setDamageState(enemy.rig, enemy.health / Math.max(1, enemy.maxHealth));

    if (hit.knockback) {
      if (hit.direction) vector(hit.direction, _direction);
      else if (hit.normal) vector(hit.normal, _direction);
      else _direction.set(0, 1, 0);
      if (_direction.lengthSq() > 0.001) {
        _direction.normalize();
        const scale = enemy.type === 'brute' ? 0.12 : 1 / Math.max(0.3, enemy.body.mass);
        enemy.body.velocity.addScaledVector(_direction, hit.knockback * scale);
        if (hit.knockback > 5 && enemy.type !== 'brute') enemy.body.velocity.y += hit.knockback * 0.18;
      }
    }

    this.events?.emit(EVENTS.ENEMY_DAMAGE, {
      id: enemy.id,
      enemy,
      type: enemy.type,
      enemyType: enemy.type,
      amount: dealt + absorbed,
      healthDamage: dealt,
      absorbed,
      health: enemy.health,
      maxHealth: enemy.maxHealth,
      armour: enemy.armour,
      position: hit.point?.toArray?.() || hit.point || enemy.body.position.toArray(),
      normal: hit.normal?.toArray?.() || hit.normal || [0, 1, 0],
      source: hit.source || null,
      weapon: hit.weapon || hit.damageType || null,
      headshot: Boolean(hit.headshot),
      glory: Boolean(hit.glory)
    });

    if (enemy.health <= 0) {
      this.kill(enemy, hit);
      return dealt + absorbed;
    }

    const healthRatio = enemy.health / enemy.maxHealth;
    const staggerDamage = dealt + absorbed * 0.35;
    if (
      hit.stagger ||
      hit.glory ||
      staggerDamage >= enemy.staggerThreshold ||
      (healthRatio <= enemy.gloryHealthRatio && staggerDamage > enemy.maxHealth * 0.035)
    ) {
      this.stagger(enemy, hit.glory ? 1 : clamp(0.25 + staggerDamage / enemy.staggerThreshold * 0.22, 0.3, 0.8));
    }
    return dealt + absorbed;
  }

  kill(enemyOrId, hit = {}) {
    const enemy = typeof enemyOrId === 'string' ? this.get(enemyOrId) : enemyOrId;
    if (!enemy || !enemy.alive || enemy.killReported) return false;
    enemy.health = 0;
    enemy.alive = false;
    enemy.dead = true;
    enemy.active = true;
    enemy.killReported = true;
    enemy.deathTime = 0;
    enemy.deathProgress = 0;
    enemy.staggered = false;
    enemy.staggerRemaining = 0;
    enemy.climbing = false;
    enemy.state = 'dead';
    enemy.body.active = false;
    enemy.body.collisions = [];
    if (hit.direction) vector(hit.direction, _direction).normalize();
    else _direction.set(this.rng.range(-1, 1), 0.4, this.rng.range(-1, 1)).normalize();
    const force = hit.knockback || (hit.glory ? 0 : 3);
    enemy.body.velocity.addScaledVector(_direction, force);
    if (enemy.type === 'skull') enemy.body.velocity.y += 2;
    enemy.deathSide = this.rng.sign();

    const power = hit.glory ? 2.5 : clamp((hit.amount || force || 20) / 65, 0.5, 2);
    if (hit.gore !== false) this.factory.dismember(enemy.rig, hit.point, power);
    this.factory.setDamageState(enemy.rig, 0);
    this.killCount++;

    const record = {
      id: enemy.id,
      enemy,
      target: enemy,
      type: enemy.type,
      enemyType: enemy.type,
      roomId: enemy.roomId,
      position: enemyCentre(enemy, new THREE.Vector3()).toArray(),
      normal: hit.normal?.toArray?.() || hit.normal || [0, 1, 0],
      source: hit.source || enemy.lastAttacker || null,
      weapon: hit.weapon || hit.damageType || null,
      glory: Boolean(hit.glory),
      headshot: Boolean(hit.headshot),
      goreAmount: hit.goreAmount ?? enemy.tuning.gore ?? 1,
      gore: hit.gore === false ? false : hit.goreAmount ?? enemy.tuning.gore ?? 1,
      killCount: this.killCount
    };
    this.events?.emit(EVENTS.ENEMY_KILLED, record);
    return record;
  }

  nearestGloryTarget(position, range = 3.2) {
    vector(position, _origin);
    let best = null;
    let bestScore = Infinity;
    for (const enemy of this.enemies) {
      if (!enemy.alive || enemy.dead) continue;
      enemyCentre(enemy, _target);
      const distance = _target.distanceTo(_origin);
      if (distance > range + enemy.radius) continue;
      const ratio = enemy.health / Math.max(1, enemy.maxHealth);
      if (!enemy.staggered && enemy.staggerRemaining <= 0 && ratio > enemy.gloryHealthRatio) continue;
      const score = distance + ratio * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  remove(enemyOrId) {
    const enemy = typeof enemyOrId === 'string' ? this.get(enemyOrId) : enemyOrId;
    if (!enemy) return false;
    enemy.active = false;
    enemy.alive = false;
    enemy.dead = true;
    enemy.remove = true;
    enemy.body.active = false;
    this.physics?.unregisterBody?.(enemy.body);
    this.factory.disposeRig(enemy.rig);
    this.byId.delete(enemy.id);
    const index = this.enemies.indexOf(enemy);
    if (index >= 0) this.enemies.splice(index, 1);
    return index >= 0;
  }

  clear() {
    for (let i = this.enemies.length - 1; i >= 0; i--) this.remove(this.enemies[i]);
    this.enemies.length = 0;
    this.byId.clear();
  }

  reset() {
    this.clear();
    this.time = 0;
    this.killCount = 0;
    this.player = null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.group.removeFromParent();
  }
}