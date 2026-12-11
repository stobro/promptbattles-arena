import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { ENEMY_TUNING, PLAYER_TUNING } from '../data/tuning.js';
import { clamp, damp, smoothstep, RNG, TAU } from '../core/math.js';

const _target = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _velocity = new THREE.Vector3();
const _point = new THREE.Vector3();

const DEFAULTS = Object.freeze({
  health: 7200,
  height: 10.5,
  radius: 2.8,
  speed: 3.2,
  riseDuration: 3.1,
  attackCooldown: 2.2,
  fireballSpeed: 19,
  fireDamage: 32,
  slamDamage: 68,
  slamRange: 10.5,
  sweepDamage: 34,
  summonCooldown: 12,
  deathDuration: 3.15,
  buriedFraction: 0.38
});

function stat(names, fallback) {
  const tuning = ENEMY_TUNING.warden || {};
  for (const name of names) if (Number.isFinite(tuning[name])) return tuning[name];
  return fallback;
}

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') {
    return target.set(value.x || 0, value.y || 0, value.z || 0);
  }
  return target.set(0, 0, 0);
}

function playerPosition(player, target) {
  if (!player) return target.set(0, 0, -75);
  vector(player.body?.position || player.position, target);
  return target;
}

function angleDelta(a, b) {
  let delta = (b - a) % TAU;
  if (delta > Math.PI) delta -= TAU;
  if (delta < -Math.PI) delta += TAU;
  return delta;
}

export class Warden {
  constructor(factory, scene, projectiles, events) {
    this.factory = factory;
    this.scene = scene;
    this.projectiles = projectiles;
    this.events = events;

    this.id = 'hellforge_warden';
    this.kind = 'warden';
    this.type = 'warden';
    this.isWarden = true;
    this.name = 'THE HELLFORGE WARDEN';

    this.maxHealth = stat(['health', 'maxHealth'], DEFAULTS.health);
    this.health = this.maxHealth;
    this.height = stat(['height'], DEFAULTS.height);
    this.radius = stat(['radius'], DEFAULTS.radius);
    this.phase = 0;
    this.alive = false;
    this.active = false;
    this.dead = false;
    this.state = 'dormant';

    this.rig = null;
    this.group = null;
    this.object = null;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.body = {
      position: this.position,
      velocity: this.velocity,
      height: this.height,
      radius: this.radius,
      active: false
    };

    this.baseY = 0;
    this.yaw = 0;
    this.time = 0;
    this.stateTime = 0;
    this.attack = null;
    this.attackCooldown = 0;
    this.summonCooldown = 0;
    this.coreExposure = 0;
    this.hitFlash = 0;
    this.invulnerable = true;
    this.spawnOptions = {};
    this.arena = null;
    this.onSummon = null;

    this.deathTime = 0;
    this.deathDuration = stat(['deathDuration'], DEFAULTS.deathDuration);
    this.deathReported = false;
    this.deathExplosionIndex = 0;
    this.lastDamage = null;
    this.lastAttacker = null;
    this.rng = new RNG(0x0a4de1);
  }

  centre(out = new THREE.Vector3()) {
    out.copy(this.position);
    out.y += this.height * 0.54;
    return out;
  }

  spawn(position, options = {}) {
    this.disposeRig();
    const buriedFraction = clamp(options.buriedFraction ?? DEFAULTS.buriedFraction, 0, 0.9);
    this.spawnOptions = { ...options, buriedFraction };
    this.rig = this.factory.createWarden();
    this.group = this.rig.group;
    this.object = this.group;
    this.scene.add(this.group);

    this.maxHealth = options.maxHealth ?? options.health ?? stat(['health', 'maxHealth'], DEFAULTS.health);
    this.health = this.maxHealth;
    this.height = options.height ?? stat(['height'], DEFAULTS.height);
    this.radius = options.radius ?? stat(['radius'], DEFAULTS.radius);
    this.body.height = this.height;
    this.body.radius = this.radius;
    this.body.active = true;

    vector(position, this.position);
    this.baseY = options.baseY ?? this.position.y;
    this.position.y = this.baseY - this.height * buriedFraction;
    this.basePosition = this.position.clone();
    this.basePosition.y = this.baseY;
    this.velocity.set(0, 0, 0);
    this.yaw = options.yaw ?? 0;
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
    this.group.visible = true;
    this.group.userData.warden = this;

    this.phase = 0;
    this.alive = true;
    this.active = true;
    this.dead = false;
    this.invulnerable = options.risingInvulnerability !== false;
    this.state = 'rising';
    this.stateTime = 0;
    this.attack = null;
    this.attackCooldown = 1.4;
    this.summonCooldown = 6;
    this.coreExposure = 0;
    this.hitFlash = 0;
    this.deathTime = 0;
    this.deathReported = false;
    this.deathExplosionIndex = 0;
    this.lastDamage = null;
    this.lastAttacker = null;
    this.factory.setDamageState(this.rig, 1);

    this.events?.emit(EVENTS.BOSS_SPAWN, {
      id: this.id,
      warden: this,
      boss: this,
      position: this.basePosition.toArray(),
      maxHealth: this.maxHealth,
      riseDuration: options.riseDuration ?? stat(['riseDuration'], DEFAULTS.riseDuration)
    });
    this.events?.emit(EVENTS.SHAKE, { amount: 0.72, duration: 1.5 });
    this.events?.emit(EVENTS.MUSIC_INTENSITY, { value: 1 });
    return this;
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.stateTime = 0;
  }

  setPhase(phase) {
    if (phase <= this.phase || this.dead) return;
    this.phase = phase;
    this.coreExposure = Math.max(this.coreExposure, phase === 1 ? 1.2 : 2.2);
    this.attackCooldown = Math.min(this.attackCooldown, 0.55);
    this.events?.emit(EVENTS.BOSS_PHASE, {
      id: this.id,
      warden: this,
      boss: this,
      phase,
      health: this.health,
      maxHealth: this.maxHealth,
      position: this.centre(new THREE.Vector3()).toArray()
    });
    this.events?.emit(EVENTS.EXPLOSION, {
      position: this.centre(new THREE.Vector3()).toArray(),
      normal: [0, 1, 0],
      radius: 5 + phase,
      power: 0.8 + phase * 0.25,
      style: 'warden',
      physicsHandled: true,
      damageHandled: true
    });
    this.events?.emit(EVENTS.SHAKE, { amount: 0.58, duration: 0.55 });
    if (this.rig) this.factory.dismember(this.rig, this.centre(_point), 0.8 + phase * 0.35);
  }

  startAttack(type, player) {
    if (this.dead || this.state === 'dying') return false;
    const durations = { slam: 1.55, sweep: 1.75, volley: 1.6, summon: 2.05 };
    this.attack = {
      type,
      time: 0,
      duration: durations[type] || 1.5,
      fired: false,
      shots: 0,
      target: playerPosition(player, new THREE.Vector3())
    };
    this.setState(type);
    this.events?.emit(EVENTS.ENEMY_ATTACK, {
      id: this.id,
      enemy: this,
      enemyType: 'warden',
      attack: type,
      position: this.centre(new THREE.Vector3()).toArray(),
      target: player
    });
    if (type === 'slam') {
      this.events?.emit(EVENTS.SOUND, {
        name: 'bruteRoar',
        position: this.centre(new THREE.Vector3()).toArray(),
        pitch: 0.48,
        power: 1.6
      });
    } else if (type === 'sweep') {
      this.events?.emit(EVENTS.SOUND, {
        name: 'wardenSweep',
        position: this.centre(new THREE.Vector3()).toArray()
      });
    }
    return true;
  }

  chooseAttack(player) {
    const target = playerPosition(player, _target);
    const distance = this.position.distanceTo(target);
    let type;
    if (this.phase >= 2 && this.summonCooldown <= 0) type = 'summon';
    else if (distance < DEFAULTS.slamRange * 0.9) type = 'slam';
    else {
      const roll = this.rng.next();
      type = roll < 0.38 ? 'sweep' : roll < 0.82 ? 'volley' : 'slam';
    }
    this.startAttack(type, player);
  }

  performSlam(player) {
    playerPosition(player, _target);
    _direction.subVectors(_target, this.position);
    _direction.y = 0;
    if (_direction.lengthSq() < 0.01) _direction.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    else _direction.normalize();

    _point.copy(this.position).addScaledVector(_direction, this.radius * 1.15);
    _point.y = this.baseY + 0.15;
    const radius = stat(['slamRadius', 'slamRange'], DEFAULTS.slamRange);
    this.events?.emit(EVENTS.EXPLOSION, {
      position: _point.toArray(),
      normal: [0, 1, 0],
      radius,
      power: 2.25,
      style: 'warden',
      groundDecal: true,
      physicsHandled: false,
      damageHandled: true
    });
    this.events?.emit(EVENTS.SOUND, { name: 'wardenSlam', position: _point.toArray(), power: 1.4 });
    this.events?.emit(EVENTS.SHAKE, { amount: 0.95, duration: 0.75 });

    const distance = player ? playerPosition(player, _target).distanceTo(_point) : Infinity;
    if (player && distance < radius) {
      const falloff = Math.pow(clamp(1 - distance / radius, 0, 1), 0.55);
      player.damage?.(stat(['slamDamage'], DEFAULTS.slamDamage) * (0.3 + falloff * 0.7), {
        source: this,
        sourcePosition: _point.toArray(),
        point: _point.toArray(),
        direction: _direction.toArray(),
        damageType: 'wardenSlam'
      });
      player.addImpulse?.([
        _direction.x * (7 + falloff * 8),
        7 + falloff * 8,
        _direction.z * (7 + falloff * 8)
      ]);
    }

    for (let i = -2; i <= 2; i++) {
      const angle = this.yaw + i * 0.18;
      _velocity.set(Math.sin(angle), 0.025, Math.cos(angle)).normalize().multiplyScalar(22);
      _origin.copy(_point);
      _origin.y += 0.65;
      this.projectiles?.spawn('wardenWave', this, _origin, _velocity, {
        friendly: false,
        damage: stat(['sweepDamage'], DEFAULTS.sweepDamage)
      });
    }
    this.coreExposure = Math.max(this.coreExposure, 2.5);
  }

  performSweep(player) {
    this.centre(_origin);
    _origin.y -= this.height * 0.15;
    playerPosition(player, _target);
    _target.y += PLAYER_TUNING.eyeHeight * 0.65;
    _direction.subVectors(_target, _origin).normalize();
    const baseYaw = Math.atan2(_direction.x, _direction.z);
    const count = this.phase >= 2 ? 11 : 7;

    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) * 0.5) * 0.115;
      const angle = baseYaw + offset;
      const pitch = clamp(_direction.y + Math.sin(i * 1.7) * 0.035, -0.35, 0.35);
      _velocity.set(
        Math.sin(angle) * Math.cos(pitch),
        Math.sin(pitch),
        Math.cos(angle) * Math.cos(pitch)
      ).multiplyScalar(23 + this.phase * 1.5);
      this.projectiles?.spawn('wardenWave', this, _origin, _velocity, {
        friendly: false,
        damage: stat(['sweepDamage'], DEFAULTS.sweepDamage)
      });
    }
    this.coreExposure = Math.max(this.coreExposure, 1.25);
  }

  performVolleyShot(player) {
    this.centre(_origin);
    playerPosition(player, _target);
    _target.y += PLAYER_TUNING.eyeHeight * 0.65;
    const speed = stat(['fireballSpeed'], DEFAULTS.fireballSpeed);
    const distance = _origin.distanceTo(_target);
    if (player?.body?.velocity) {
      _target.addScaledVector(player.body.velocity, clamp(distance / speed * 0.55, 0, 0.8));
    }
    _direction.subVectors(_target, _origin).normalize();
    _direction.x += this.rng.range(-0.055, 0.055);
    _direction.y += this.rng.range(-0.025, 0.04);
    _direction.z += this.rng.range(-0.055, 0.055);
    _direction.normalize();
    _origin.addScaledVector(_direction, this.radius * 0.7);
    _velocity.copy(_direction).multiplyScalar(speed);
    this.projectiles?.spawn('wardenFireball', this, _origin, _velocity, {
      friendly: false,
      damage: stat(['fireDamage'], DEFAULTS.fireDamage)
    });
  }

  performSummon(player, arena) {
    this.summonCooldown = stat(['summonCooldown'], DEFAULTS.summonCooldown) * (this.phase >= 3 ? 0.75 : 1);
    const types = this.phase >= 3 ? ['imp', 'skull', 'skull', 'imp', 'brute'] : ['imp', 'skull', 'imp'];
    const payload = {
      boss: this,
      warden: this,
      position: this.position.toArray(),
      count: types.length,
      types
    };

    let summoned = false;
    const enemies = arena?.enemies || arena?.enemySystem;
    if (enemies?.spawn) {
      for (let i = 0; i < types.length; i++) {
        const angle = (i / types.length) * TAU + this.rng.range(-0.3, 0.3);
        const distance = this.radius + 4 + this.rng.range(0, 3);
        const position = [
          this.position.x + Math.cos(angle) * distance,
          this.baseY + (types[i] === 'skull' ? 3.5 : 0.05),
          this.position.z + Math.sin(angle) * distance
        ];
        enemies.spawn(types[i], position, {
          roomId: arena?.id || arena?.roomId || 'breach',
          announce: i === 0
        });
      }
      summoned = true;
    } else if (typeof arena?.summon === 'function') {
      arena.summon(payload);
      summoned = true;
    } else if (typeof this.onSummon === 'function') {
      this.onSummon(payload);
      summoned = true;
    }

    this.events?.emit(EVENTS.PARTICLE, {
      type: 'fireball',
      position: this.centre(new THREE.Vector3()).toArray(),
      count: 24,
      power: 1.25
    });
    if (summoned) {
      this.events?.emit(EVENTS.ARENA_WAVE, {
        id: 'warden_summon',
        arenaId: arena?.id || 'breach',
        announcement: 'THE WARDEN CALLS ITS LEGION',
        summoned: true,
        count: types.length
      });
    }
  }

  updateAttack(dt, player, arena) {
    const attack = this.attack;
    if (!attack) return;
    attack.time += dt;
    const progress = clamp(attack.time / attack.duration, 0, 1);

    if (attack.type === 'slam' && !attack.fired && progress >= 0.56) {
      attack.fired = true;
      this.performSlam(player);
    } else if (attack.type === 'sweep' && !attack.fired && progress >= 0.47) {
      attack.fired = true;
      this.performSweep(player);
    } else if (attack.type === 'volley') {
      const shotTimes = this.phase >= 2 ? [0.34, 0.46, 0.58, 0.7, 0.8] : [0.38, 0.55, 0.72];
      while (attack.shots < shotTimes.length && progress >= shotTimes[attack.shots]) {
        this.performVolleyShot(player);
        attack.shots++;
      }
      if (attack.shots >= shotTimes.length) attack.fired = true;
    } else if (attack.type === 'summon' && !attack.fired && progress >= 0.58) {
      attack.fired = true;
      this.performSummon(player, arena);
    }

    if (progress >= 1) {
      const recovery = this.phase >= 3 ? 0.68 : this.phase >= 2 ? 0.88 : 1;
      this.attackCooldown = stat(['attackCooldown'], DEFAULTS.attackCooldown) * recovery * this.rng.range(0.82, 1.18);
      this.attack = null;
      this.setState('combat');
    }
  }

  updateMovement(dt, player, arena) {
    playerPosition(player, _target);
    _direction.subVectors(_target, this.position);
    const desiredYaw = Math.atan2(_direction.x, _direction.z);
    this.yaw += angleDelta(this.yaw, desiredYaw) * (1 - Math.exp(-3.5 * dt));

    const distance = Math.hypot(_direction.x, _direction.z);
    const centre = arena?.center || arena?.centre || [0, this.baseY, -86];
    vector(centre, _origin);
    let desiredX = 0;
    let desiredZ = 0;
    const speed = stat(['speed'], DEFAULTS.speed) * (this.phase >= 3 ? 1.25 : 1);

    if (!this.attack && distance > 11) {
      _direction.y = 0;
      _direction.normalize();
      desiredX = _direction.x * speed;
      desiredZ = _direction.z * speed;
    } else if (!this.attack && distance < 6.5) {
      _direction.y = 0;
      _direction.normalize();
      desiredX = -_direction.x * speed * 0.45;
      desiredZ = -_direction.z * speed * 0.45;
    }

    const centreDistance = Math.hypot(this.position.x - _origin.x, this.position.z - _origin.z);
    if (centreDistance > 18) {
      desiredX += (_origin.x - this.position.x) * 0.35;
      desiredZ += (_origin.z - this.position.z) * 0.35;
    }

    this.velocity.x = damp(this.velocity.x, desiredX, 2.4, dt);
    this.velocity.z = damp(this.velocity.z, desiredZ, 2.4, dt);
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.position.y = damp(this.position.y, this.baseY, 8, dt);

    const bounds = arena?.bounds || arena?.roomBounds;
    if (bounds?.min && bounds?.max) {
      this.position.x = clamp(this.position.x, bounds.min[0] + this.radius, bounds.max[0] - this.radius);
      this.position.z = clamp(this.position.z, bounds.min[2] + this.radius, bounds.max[2] - this.radius);
    }
  }

  updateDeath(dt) {
    this.deathTime += dt;
    const progress = clamp(this.deathTime / this.deathDuration, 0, 1);
    const explosionTimes = [0.08, 0.48, 0.92, 1.38, 1.92, 2.38];

    while (
      this.deathExplosionIndex < explosionTimes.length &&
      this.deathTime >= explosionTimes[this.deathExplosionIndex]
    ) {
      const index = this.deathExplosionIndex++;
      this.centre(_point);
      _point.x += this.rng.range(-this.radius, this.radius);
      _point.y += this.rng.range(-this.height * 0.3, this.height * 0.35);
      _point.z += this.rng.range(-this.radius, this.radius);
      this.events?.emit(EVENTS.EXPLOSION, {
        position: _point.toArray(),
        normal: [0, 1, 0],
        radius: 6 + index * 1.1,
        power: 1.25 + index * 0.32,
        style: 'warden',
        physicsHandled: true,
        damageHandled: true
      });
    }

    if (this.rig) {
      this.factory.pose(this.rig, {
        state: 'dead',
        dead: true,
        deathProgress: smoothstep(0.08, 0.95, progress),
        deathSide: 1,
        speed: 0,
        attackPhase: 0
      }, this.time, dt);
      this.rig.group.position.copy(this.position);
      this.rig.group.position.y -= smoothstep(0.55, 1, progress) * 1.4;
      this.rig.group.rotation.y = this.yaw;
    }

    if (this.deathTime >= this.deathDuration && !this.deathReported) {
      this.deathReported = true;
      this.state = 'dead';
      this.active = false;
      this.body.active = false;
      this.events?.emit(EVENTS.BOSS_DEATH, {
        id: this.id,
        warden: this,
        boss: this,
        enemyType: 'warden',
        type: 'warden',
        position: this.centre(new THREE.Vector3()).toArray(),
        source: this.lastAttacker,
        duration: this.deathTime
      });
      this.events?.emit(EVENTS.MUSIC_INTENSITY, { value: 0.32 });
    }
  }

  syncRig(dt) {
    if (!this.rig) return;
    const attackProgress = this.attack ? clamp(this.attack.time / this.attack.duration, 0, 1) : 0;
    const riseDuration = this.spawnOptions.riseDuration ?? stat(['riseDuration'], DEFAULTS.riseDuration);
    const spawnProgress = this.state === 'rising'
      ? clamp(this.stateTime / Math.max(0.01, riseDuration), 0, 1)
      : 1;

    this.rig.group.position.copy(this.position);
    this.rig.group.rotation.y = this.yaw;
    this.factory.pose(this.rig, {
      state: this.attack ? 'attack' : this.state,
      speed: Math.hypot(this.velocity.x, this.velocity.z),
      runSpeed: stat(['speed'], DEFAULTS.speed),
      attackPhase: attackProgress,
      charge: this.state === 'slam' && attackProgress < 0.56 ? 0.65 : 0,
      spawnProgress,
      dead: false,
      deathProgress: 0,
      lookPitch: -0.08
    }, this.time, dt);

    if (this.rig.parts.core) {
      const exposed = this.coreExposure > 0 ? 1 : 0;
      const pulse = 1 + Math.sin(this.time * 9) * 0.08 + exposed * 0.24;
      this.rig.parts.core.scale.set(pulse, pulse * 1.18, pulse * 0.58);
      this.rig.palette.core.emissiveIntensity = 5 + exposed * 5 + this.hitFlash * 4;
    }
  }

  update(dt, player, arena = null) {
    this.time += dt;
    this.arena = arena || this.arena;
    this.hitFlash = Math.max(0, this.hitFlash - dt * 5);

    if (!this.rig) return;
    if (this.state === 'dying' || this.state === 'dead') {
      if (this.state === 'dying') this.updateDeath(dt);
      return;
    }
    if (!this.alive) return;

    this.stateTime += dt;
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.summonCooldown = Math.max(0, this.summonCooldown - dt);
    this.coreExposure = Math.max(0, this.coreExposure - dt);

    if (this.state === 'rising') {
      const duration = this.spawnOptions.riseDuration ?? stat(['riseDuration'], DEFAULTS.riseDuration);
      const buriedFraction = clamp(this.spawnOptions.buriedFraction ?? DEFAULTS.buriedFraction, 0, 0.9);
      const progress = clamp(this.stateTime / Math.max(0.01, duration), 0, 1);
      const eased = smoothstep(0, 1, progress);
      this.position.y = this.baseY - this.height * buriedFraction * (1 - eased);
      if (progress >= 1) {
        this.position.y = this.baseY;
        this.invulnerable = false;
        this.setPhase(1);
        this.setState('combat');
      }
    } else {
      this.updateMovement(dt, player, arena);
      if (this.attack) this.updateAttack(dt, player, arena);
      else if (this.attackCooldown <= 0 && player && !player.dead) this.chooseAttack(player);
    }

    this.syncRig(dt);
  }

  damage(amount, hit = {}) {
    if (!this.alive || this.dead || this.state === 'dying' || amount <= 0) return 0;
    if (this.invulnerable && !hit.ignoreInvulnerability && !hit.glory) return 0;

    const rocket = hit.weapon === 'rocket' || hit.projectile?.type === 'rocket';
    const exposed = this.coreExposure > 0 || hit.core || hit.headshot;
    let multiplier = hit.multiplier ?? 1;
    if (rocket) {
      multiplier *= stat(['rocketVulnerability'], 1.18);
      this.coreExposure = Math.max(this.coreExposure, 1.4);
    }
    if (exposed) multiplier *= stat(['exposedDamageMultiplier'], 1.45);
    if (this.phase >= 3) multiplier *= 1.08;

    const dealt = Math.min(this.health, Math.max(0, amount * multiplier));
    this.health = Math.max(0, this.health - dealt);
    this.hitFlash = 1;
    this.lastAttacker = hit.source || this.lastAttacker;
    this.lastDamage = {
      amount: dealt,
      hit,
      health: this.health,
      phase: this.phase,
      time: this.time
    };
    this.factory.setDamageState(this.rig, this.health / Math.max(1, this.maxHealth));

    this.events?.emit(EVENTS.BOSS_DAMAGE, {
      id: this.id,
      warden: this,
      boss: this,
      amount: dealt,
      health: this.health,
      maxHealth: this.maxHealth,
      phase: this.phase,
      exposed,
      position: hit.point?.toArray?.() || hit.point || this.centre(new THREE.Vector3()).toArray(),
      source: hit.source || null,
      weapon: hit.weapon || null
    });

    const ratio = this.health / this.maxHealth;
    const thresholds = ENEMY_TUNING.warden.phaseThresholds || [0.68, 0.34];
    if (ratio <= thresholds[1]) this.setPhase(3);
    else if (ratio <= thresholds[0]) this.setPhase(2);

    if (this.health <= 0) this.beginDeath(hit);
    return dealt;
  }

  beginDeath(hit = {}) {
    if (this.dead || this.state === 'dying') return false;
    this.health = 0;
    this.alive = false;
    this.active = true;
    this.dead = true;
    this.invulnerable = true;
    this.attack = null;
    this.velocity.set(0, 0, 0);
    this.state = 'dying';
    this.stateTime = 0;
    this.deathTime = 0;
    this.deathReported = false;
    this.deathExplosionIndex = 0;
    this.lastAttacker = hit.source || this.lastAttacker;
    this.factory.setDamageState(this.rig, 0);

    this.events?.emit(EVENTS.SOUND, {
      name: 'bossDeath',
      position: this.centre(new THREE.Vector3()).toArray(),
      power: 1.5
    });
    this.events?.emit(EVENTS.EXPLOSION, {
      position: this.centre(new THREE.Vector3()).toArray(),
      normal: [0, 1, 0],
      radius: 13,
      power: 3.2,
      style: 'warden',
      physicsHandled: true,
      damageHandled: true
    });
    this.events?.emit(EVENTS.SLOW_MOTION, {
      scale: hit.slowMotionScale ?? 0.22,
      duration: hit.slowMotionDuration ?? 2.35
    });
    this.events?.emit(EVENTS.SHAKE, { amount: 1, duration: 1.8 });
    return true;
  }

  reset() {
    this.disposeRig();
    this.health = this.maxHealth;
    this.phase = 0;
    this.alive = false;
    this.active = false;
    this.dead = false;
    this.state = 'dormant';
    this.stateTime = 0;
    this.attack = null;
    this.attackCooldown = 0;
    this.summonCooldown = 0;
    this.coreExposure = 0;
    this.deathTime = 0;
    this.deathReported = false;
    this.deathExplosionIndex = 0;
    this.position.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.body.active = false;
    this.arena = null;
    this.lastDamage = null;
    this.lastAttacker = null;
  }

  disposeRig() {
    if (this.rig) {
      this.factory.disposeRig(this.rig);
      this.rig = null;
    }
    this.group = null;
    this.object = null;
  }

  dispose() {
    this.reset();
  }
}