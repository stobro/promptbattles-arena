import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { WEAPON_TUNING, ENEMY_TUNING, PLAYER_TUNING } from '../data/tuning.js';
import { RNG, clamp, damp, TAU } from '../core/math.js';

const _origin = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _target = new THREE.Vector3();
const _centre = new THREE.Vector3();
const _point = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _velocity = new THREE.Vector3();
const FORWARD = new THREE.Vector3(0, 0, -1);

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') return target.set(value.x || 0, value.y || 0, value.z || 0);
  return target.set(0, 0, 0);
}

function entityType(entity) {
  return entity?.type || entity?.kind || entity?.enemyType || 'imp';
}

function entityPosition(entity, target) {
  const source = entity?.body?.position || entity?.position || entity?.rig?.group?.position ||
    entity?.group?.position || entity?.object?.position || entity?.rig?.root?.position;
  if (!source) return null;
  vector(source, target);
  const type = entityType(entity);
  const height = entity?.height || entity?.body?.height || entity?.tuning?.height || ENEMY_TUNING[type]?.height || 1.8;
  if (type === 'warden' || entity?.isWarden) target.y += Math.max(3.8, height * 0.52);
  else if (type === 'skull' || entity?.flying) target.y += 0.05;
  else target.y += height * 0.48;
  return target;
}

function raySphere(origin, direction, centre, radius, maxDistance) {
  _point.subVectors(centre, origin);
  const projection = _point.dot(direction);
  if (projection < 0 || projection > maxDistance + radius) return null;
  const distanceSquared = _point.lengthSq() - projection * projection;
  const radiusSquared = radius * radius;
  if (distanceSquared > radiusSquared) return null;
  const offset = Math.sqrt(Math.max(0, radiusSquared - distanceSquared));
  const distance = Math.max(0, projection - offset);
  if (distance > maxDistance) return null;
  const point = origin.clone().addScaledVector(direction, distance);
  const normal = point.clone().sub(centre);
  if (normal.lengthSq() < 1e-8) normal.copy(direction).multiplyScalar(-1);
  else normal.normalize();
  return { distance, point, normal };
}

export class WeaponSystem {
  constructor(player, rig, projectiles, physics, events, pickups) {
    this.player = player;
    this.rig = rig;
    this.camera = rig?.camera || null;
    this.projectiles = projectiles;
    this.physics = physics;
    this.events = events;
    this.pickups = pickups;
    this.enemies = null;
    this.warden = null;
    this.rng = new RNG(0x51075);
    this.currentName = 'shotgun';
    this.current = WEAPON_TUNING.shotgun;
    this.time = 0;
    this.cooldown = 0;
    this.equipRemaining = 0;
    this.reloadRemaining = 0;
    this.reloading = false;
    this.pumpRemaining = 0;
    this.pumpDuration = 0;
    this.heat = 0;
    this.overheatRemaining = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilRoll = 0;
    this.fireHeld = false;
    this.glory = null;
    this.chainsawSoundTimer = 0;
    this.emptyTimer = 0;
    this.lastShotAt = -100;
    this.magazines = {};
    this.shotCounter = 0;
    this.reset();
  }

  setCombatTargets(enemies, warden = null) {
    this.enemies = enemies;
    this.warden = warden;
    return this;
  }

  reset() {
    this.currentName = 'shotgun';
    this.current = WEAPON_TUNING.shotgun;
    this.cooldown = 0;
    this.equipRemaining = 0;
    this.reloadRemaining = 0;
    this.reloading = false;
    this.pumpRemaining = 0;
    this.heat = 0;
    this.overheatRemaining = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilRoll = 0;
    this.fireHeld = false;
    this.glory = null;
    this.chainsawSoundTimer = 0;
    this.magazines = {
      shotgun: WEAPON_TUNING.shotgun.magSize,
      plasma: WEAPON_TUNING.plasma.magSize,
      rocket: WEAPON_TUNING.rocket.magSize
    };
    this.rig?.select('shotgun', true);
    this.rig?.setState({
      firing: false,
      reloading: false,
      reloadProgress: 0,
      pump: 0,
      heat: 0,
      glory: false,
      equip: 1
    });
  }

  select(name) {
    const tuning = WEAPON_TUNING[name];
    if (!tuning) return false;
    if (this.glory) return false;
    if (name === this.currentName && this.equipRemaining <= 0) return true;
    this.reloading = false;
    this.reloadRemaining = 0;
    this.fireHeld = false;
    this.currentName = name;
    this.current = tuning;
    this.equipRemaining = tuning.equipTime || 0.3;
    this.cooldown = Math.max(this.cooldown, Math.min(0.16, this.equipRemaining));
    this.rig?.select(name);
    this.rig?.setState({ reloading: false, reloadProgress: 0, pump: 0, heat: this.heat, glory: false });
    this.events?.emit(EVENTS.WEAPON_SWITCH, {
      weapon: name,
      name: tuning.name,
      slot: tuning.slot,
      position: this.player?.body?.position?.toArray?.() || null
    });
    return true;
  }

  cycle(direction) {
    const order = WEAPON_TUNING.order;
    const index = order.indexOf(this.currentName);
    const next = (index + Math.sign(direction) + order.length) % order.length;
    return this.select(order[next]);
  }

  getEyeOrigin(out = _origin) {
    if (this.player?.getEyePosition) return this.player.getEyePosition(out);
    if (this.camera) return this.camera.getWorldPosition(out);
    vector(this.player?.body?.position, out);
    out.y += PLAYER_TUNING.eyeHeight;
    return out;
  }

  getAimDirection(out = _direction, target = null) {
    if (target) {
      if (target.isVector3 || Array.isArray(target)) vector(target, _target);
      else if (!entityPosition(target, _target)) _target.set(0, 0, 0);
      this.getEyeOrigin(_origin);
      out.subVectors(_target, _origin);
      if (out.lengthSq() > 1e-8) return out.normalize();
    }
    if (this.player?.getAimDirection) return this.player.getAimDirection(out);
    if (this.camera) return this.camera.getWorldDirection(out);
    return out.copy(FORWARD);
  }

  applySpread(direction, amount) {
    if (amount <= 0) return direction;
    if (this.camera) {
      _right.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
      _up.setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
    } else {
      _right.crossVectors(direction, _up.set(0, 1, 0)).normalize();
      if (_right.lengthSq() < 0.01) _right.set(1, 0, 0);
      _up.crossVectors(_right, direction).normalize();
    }
    const angle = this.rng.range(0, TAU);
    const radius = Math.sqrt(this.rng.next()) * amount;
    direction
      .addScaledVector(_right, Math.cos(angle) * radius)
      .addScaledVector(_up, Math.sin(angle) * radius)
      .normalize();
    return direction;
  }

  getEnemyList() {
    if (!this.enemies) return [];
    if (Array.isArray(this.enemies)) return this.enemies;
    return this.enemies.list?.() || this.enemies.entities || [];
  }

  validEnemy(enemy) {
    return Boolean(enemy && enemy.active !== false && enemy.alive !== false && !enemy.dead && enemy.health > 0);
  }

  nearestEntityHit(origin, direction, maxDistance) {
    let nearest = null;
    const consider = (enemy, warden = false) => {
      if (!this.validEnemy(enemy) && !(warden && enemy?.alive && enemy.health > 0)) return;
      const centre = entityPosition(enemy, new THREE.Vector3());
      if (!centre) return;
      const type = warden ? 'warden' : entityType(enemy);
      const radius = enemy.radius || enemy.tuning?.radius ||
        (type === 'warden' ? 3 : type === 'brute' ? 1.18 : type === 'skull' ? 0.68 : 0.7);
      const hit = raySphere(origin, direction, centre, radius, maxDistance);
      if (hit && (!nearest || hit.distance < nearest.distance)) {
        nearest = { ...hit, enemy, warden, centre, radius, type };
      }
    };

    for (const enemy of this.getEnemyList()) consider(enemy, false);
    if (this.warden) consider(this.warden, true);
    return nearest;
  }

  damageEnemy(enemy, amount, hit, warden = false) {
    if (!enemy || amount <= 0) return 0;
    if (warden || enemy.isWarden || entityType(enemy) === 'warden' || enemy === this.warden) {
      return enemy.damage?.(amount, hit) ?? 0;
    }
    if (this.enemies?.damageEnemy && enemy.id !== undefined) {
      return this.enemies.damageEnemy(enemy.id, amount, hit);
    }
    return enemy.damage?.(amount, hit) ?? 0;
  }

  performHitscan(origin, direction, range, damage, options = {}) {
    const staticHit = this.physics?.raycast?.(origin, direction, range, options.mask ?? 0xffffffff) || null;
    const staticDistance = staticHit?.distance ?? range;
    const entityHit = this.nearestEntityHit(origin, direction, staticDistance);
    let result;

    if (entityHit) {
      const height = entityHit.enemy.height || entityHit.enemy.tuning?.height || ENEMY_TUNING[entityHit.type]?.height || 1.8;
      const sourceY = entityHit.enemy.body?.position?.y ?? entityHit.enemy.position?.y ?? entityHit.centre.y - height * 0.5;
      const headshot = entityHit.type !== 'warden' && entityHit.type !== 'skull' &&
        entityHit.point.y > sourceY + height * 0.72;
      const dealt = this.damageEnemy(entityHit.enemy, damage * (headshot ? WEAPON_TUNING.shotgun.headshotMultiplier : 1), {
        point: entityHit.point.clone(),
        normal: entityHit.normal.clone(),
        direction: direction.clone(),
        source: this.player,
        weapon: this.currentName,
        headshot,
        knockback: options.knockback || 0,
        hitscan: true
      }, entityHit.warden);
      result = {
        kind: entityHit.warden ? 'warden' : 'enemy',
        target: entityHit.enemy,
        point: entityHit.point,
        normal: entityHit.normal,
        distance: entityHit.distance,
        amount: dealt,
        headshot
      };
      this.events?.emit(EVENTS.WEAPON_HIT, {
        weapon: this.currentName,
        target: entityHit.enemy,
        targetKind: result.kind,
        amount: dealt,
        point: entityHit.point.toArray(),
        normal: entityHit.normal.toArray(),
        headshot
      });
      this.events?.emit(EVENTS.HIT_MARKER, {
        kind: entityHit.enemy.health <= 0 ? 'kill' : headshot ? 'critical' : 'hit',
        weapon: this.currentName,
        target: entityHit.enemy
      });
      this.events?.emit(EVENTS.PARTICLE, {
        type: entityHit.type === 'brute' && entityHit.enemy.armour > 0 ? 'sparks' : 'bloodMist',
        position: entityHit.point.toArray(),
        direction: entityHit.normal.toArray(),
        count: entityHit.type === 'brute' ? 3 : 2,
        power: 0.3
      });
    } else if (staticHit) {
      result = { kind: 'static', ...staticHit };
      this.events?.emit(EVENTS.DECAL, {
        type: options.decal || this.current.decal || 'bullet',
        position: staticHit.point.toArray(),
        normal: staticHit.normal.toArray(),
        size: options.decalSize,
        roomId: staticHit.roomId
      });
      this.events?.emit(EVENTS.PARTICLE, {
        type: 'sparks',
        position: staticHit.point.toArray(),
        direction: staticHit.normal.toArray(),
        count: options.pellets ? 1 : 3,
        power: 0.32
      });
    } else {
      result = {
        kind: 'miss',
        point: origin.clone().addScaledVector(direction, range),
        normal: direction.clone().multiplyScalar(-1),
        distance: range
      };
    }

    this.events?.emit(EVENTS.HITSCAN, {
      weapon: this.currentName,
      origin: origin.toArray(),
      direction: direction.toArray(),
      end: result.point.toArray(),
      hit: result
    });
    return result;
  }

  emitMuzzleEvents(position, direction) {
    const tuning = this.current;
    this.events?.emit(EVENTS.WEAPON_FIRE, {
      weapon: this.currentName,
      name: tuning.name,
      position: position.toArray(),
      direction: direction.toArray(),
      ammoType: tuning.ammoType,
      magazine: this.magazines[this.currentName] ?? null,
      heat: this.heat
    });
    this.events?.emit(EVENTS.PARTICLE, {
      type: this.currentName === 'plasma' ? 'plasmaTrail' : 'sparks',
      position: position.toArray(),
      direction: direction.toArray(),
      velocity: direction.clone().multiplyScalar(this.currentName === 'rocket' ? 3 : 1.5).toArray(),
      count: this.currentName === 'shotgun' ? 8 : this.currentName === 'rocket' ? 12 : 2,
      power: this.currentName === 'plasma' ? 0.22 : 0.55
    });
  }

  consumeRound() {
    const magazine = this.magazines[this.currentName] || 0;
    if (magazine < (this.current.ammoPerShot || 1)) return false;
    this.magazines[this.currentName] = magazine - (this.current.ammoPerShot || 1);
    return true;
  }

  fireShotgun(origin, baseDirection) {
    const tuning = WEAPON_TUNING.shotgun;
    if (!this.consumeRound()) return false;
    const moving = Math.min(1, (this.player?.speed || 0) / PLAYER_TUNING.sprintSpeed);
    for (let i = 0; i < tuning.pellets; i++) {
      _direction.copy(baseDirection);
      this.applySpread(_direction, tuning.spread + tuning.movingSpread * moving);
      this.performHitscan(origin, _direction, tuning.range, tuning.damage, {
        knockback: tuning.knockback / tuning.pellets,
        decal: tuning.decal,
        decalSize: 0.065 + this.rng.next() * 0.055,
        pellets: true
      });
    }
    this.cooldown = tuning.fireInterval;
    this.pumpRemaining = tuning.pumpTime;
    this.pumpDuration = tuning.pumpTime;
    this.rig?.kick(tuning.recoil);
    this.rig?.setState({ firing: true, pump: 0 });
    this.recoilPitch += tuning.recoilPitch;
    this.recoilYaw += this.rng.range(-0.008, 0.008);
    this.recoilRoll += this.rng.range(-0.012, 0.012);
    this.emitMuzzleEvents(_muzzle, baseDirection);
    this.events?.emit(EVENTS.SHELL, {
      weapon: 'shotgun',
      position: _muzzle.toArray(),
      velocity: [this.rng.range(1.4, 3), this.rng.range(2, 3.7), this.rng.range(-1, 1)]
    });
    this.events?.emit(EVENTS.SHAKE, { amount: 0.2, duration: 0.16 });
    return true;
  }

  fireProjectile(origin, baseDirection) {
    const tuning = this.current;
    if (!this.consumeRound()) return false;
    _direction.copy(baseDirection);
    this.applySpread(_direction, tuning.spread || 0);
    this.rig?.getMuzzleWorld(_muzzle, _velocity);
    const speed = tuning.projectileSpeed;
    _velocity.copy(_direction).multiplyScalar(speed);
    this.projectiles?.spawn(this.currentName, this.player, _muzzle, _velocity, {
      friendly: true,
      damage: tuning.damage,
      splashDamage: tuning.splashDamage ?? (this.currentName === 'plasma' ? 8 : 0),
      splashRadius: tuning.splashRadius,
      knockback: tuning.knockback,
      speed,
      life: tuning.projectileLife,
      explosionPower: this.currentName === 'rocket' ? 1 : 0.24
    });

    this.cooldown = tuning.fireInterval;
    this.rig?.kick(tuning.recoil);
    this.rig?.setState({ firing: true });
    this.recoilPitch += tuning.recoilPitch;
    this.recoilYaw += this.rng.range(-0.003, 0.003) * (this.currentName === 'rocket' ? 2 : 1);
    this.emitMuzzleEvents(_muzzle, _direction);
    if (this.currentName === 'rocket') {
      this.pumpRemaining = 0.42;
      this.pumpDuration = 0.42;
      this.events?.emit(EVENTS.SHAKE, { amount: 0.3, duration: 0.22 });
    }
    return true;
  }

  fire(held, pressed, options = {}) {
    this.fireHeld = Boolean(held);
    if (options.weapon && options.weapon !== this.currentName) this.select(options.weapon);
    if (this.player?.dead || this.player?.health <= 0 || this.glory) return false;
    if (this.currentName === 'chainsaw') {
      if ((pressed || held) && this.tryGloryKill(options.target || null)) return true;
      return this.fireChainsaw(held, pressed, options.target || null);
    }
    if (!this.current.automatic && !pressed && !options.force) return false;
    if (!held && !pressed && !options.force) return false;
    return this.discharge(options.target || options.position || null, options);
  }

  fireAt(position, options = {}) {
    if (options.weapon && options.weapon !== this.currentName) this.select(options.weapon);
    return this.discharge(position, { ...options, force: true });
  }

  discharge(target = null) {
    if (this.currentName === 'chainsaw') return this.fireChainsaw(true, true, target);
    if (this.player?.dead || this.glory || this.cooldown > 0 || this.equipRemaining > 0 || this.overheatRemaining > 0) return false;
    if (this.reloading) {
      if (this.currentName === 'shotgun' && this.magazines.shotgun > 0) this.cancelReload();
      else return false;
    }
    if ((this.magazines[this.currentName] || 0) < (this.current.ammoPerShot || 1)) {
      this.handleEmpty();
      return false;
    }

    const origin = this.getEyeOrigin(new THREE.Vector3());
    const direction = this.getAimDirection(new THREE.Vector3(), target);
    this.rig?.getMuzzleWorld(_muzzle, _velocity);
    this.lastShotAt = this.time;
    this.shotCounter++;

    let fired = false;
    if (this.currentName === 'shotgun') fired = this.fireShotgun(origin, direction);
    else fired = this.fireProjectile(origin, direction);

    if (fired && this.currentName === 'plasma') {
      this.heat = clamp(this.heat + this.current.heatPerShot, 0, 1);
      if (this.heat >= 0.995) {
        this.overheatRemaining = this.current.overheatPause;
        this.events?.emit(EVENTS.SOUND, { name: 'empty', position: _muzzle.toArray(), pitch: 0.55 });
      }
    }
    if (fired && this.magazines[this.currentName] <= 0 && this.currentName !== 'shotgun') {
      this.reloadRemaining = -1;
    }
    return fired;
  }

  handleEmpty() {
    if (this.emptyTimer <= 0) {
      this.events?.emit(EVENTS.WEAPON_EMPTY, {
        weapon: this.currentName,
        position: this.player?.body?.position?.toArray?.() || null
      });
      this.emptyTimer = 0.25;
    }
    this.reload();
  }

  reload() {
    if (this.currentName === 'chainsaw' || this.glory || this.reloading || this.equipRemaining > 0) return false;
    const tuning = this.current;
    const magazine = this.magazines[this.currentName] || 0;
    const reserve = this.player?.ammo?.[tuning.ammoType] || 0;
    if (magazine >= tuning.magSize || reserve <= 0) return false;
    this.reloading = true;
    this.reloadRemaining = tuning.reloadTime;
    this.rig?.setState({ reloading: true, reloadProgress: 0, firing: false });
    this.events?.emit(EVENTS.WEAPON_RELOAD, {
      weapon: this.currentName,
      position: this.player?.body?.position?.toArray?.() || null,
      duration: tuning.reloadTime
    });
    return true;
  }

  cancelReload() {
    this.reloading = false;
    this.reloadRemaining = 0;
    this.rig?.setState({ reloading: false, reloadProgress: 0 });
  }

  finishReloadRound() {
    const tuning = this.current;
    const ammoType = tuning.ammoType;
    const reserve = this.player?.ammo?.[ammoType] || 0;
    const needed = tuning.magSize - (this.magazines[this.currentName] || 0);
    if (needed <= 0 || reserve <= 0) {
      this.cancelReload();
      return;
    }

    if (this.currentName === 'shotgun') {
      this.magazines.shotgun++;
      this.player.ammo[ammoType]--;
      if (this.magazines.shotgun >= tuning.magSize || this.player.ammo[ammoType] <= 0) {
        this.cancelReload();
      } else {
        this.reloadRemaining = tuning.reloadTime * 0.72;
        this.events?.emit(EVENTS.SOUND, {
          name: 'reload',
          position: this.player.body.position.toArray(),
          pitch: 0.9 + this.magazines.shotgun * 0.035
        });
      }
    } else {
      const amount = Math.min(needed, reserve);
      this.magazines[this.currentName] += amount;
      this.player.ammo[ammoType] -= amount;
      this.cancelReload();
    }
  }

  nearestChainsawTarget(range, requireGlory = false) {
    const origin = this.player?.body?.position || this.getEyeOrigin(_origin);
    if (requireGlory && this.enemies?.nearestGloryTarget) {
      const target = this.enemies.nearestGloryTarget(origin, WEAPON_TUNING.chainsaw.gloryRange);
      if (target) return target;
    }
    const direction = this.getAimDirection(new THREE.Vector3());
    let best = null;
    let bestDistance = range;
    for (const enemy of this.getEnemyList()) {
      if (!this.validEnemy(enemy)) continue;
      const centre = entityPosition(enemy, _centre);
      if (!centre) continue;
      const distance = centre.distanceTo(origin);
      if (distance > bestDistance + (enemy.radius || 0.6)) continue;
      _normal.subVectors(centre, this.getEyeOrigin(_origin)).normalize();
      if (_normal.dot(direction) < WEAPON_TUNING.chainsaw.arc && distance > 1.25) continue;
      const ratio = enemy.health / Math.max(1, enemy.maxHealth || enemy.tuning?.health || 100);
      if (requireGlory && ratio > (enemy.tuning?.gloryHealthRatio || ENEMY_TUNING[entityType(enemy)]?.gloryHealthRatio || 0.3) &&
          !enemy.staggered && !(enemy.staggerRemaining > 0)) continue;
      best = enemy;
      bestDistance = distance;
    }
    return best;
  }

  altFire() {
    if (this.currentName !== 'chainsaw') this.select('chainsaw');
    return this.tryGloryKill();
  }

  tryGloryKill(target = null) {
    if (this.glory || this.cooldown > 0.15) return false;
    const enemy = target && this.validEnemy(target) ? target : this.nearestChainsawTarget(WEAPON_TUNING.chainsaw.gloryRange, true);
    if (!enemy) return false;
    const tuning = WEAPON_TUNING.chainsaw;
    const position = entityPosition(enemy, new THREE.Vector3());
    if (!position) return false;
    const playerPosition = this.player.body.position;
    if (position.distanceTo(playerPosition) > tuning.gloryRange + (enemy.radius || 0.8) + 0.8) return false;

    const direction = position.clone().sub(playerPosition);
    direction.y = 0;
    if (direction.lengthSq() > 0.01) {
      direction.normalize();
      this.player.addImpulse?.(direction.multiplyScalar(tuning.lungeSpeed * 0.36));
    }
    this.player.invulnerabilityRemaining = Math.max(this.player.invulnerabilityRemaining || 0, tuning.gloryDuration + 0.15);
    this.glory = {
      target: enemy,
      remaining: tuning.gloryDuration,
      duration: tuning.gloryDuration,
      position: position.clone()
    };
    this.cooldown = tuning.gloryDuration;
    this.rig?.setState({ glory: true, firing: true, reloading: false });
    const dealt = this.damageEnemy(enemy, Math.max(tuning.damage, enemy.health + enemy.armour + 1000), {
      point: position.clone(),
      normal: new THREE.Vector3(0, 1, 0),
      direction: direction.clone(),
      source: this.player,
      weapon: 'chainsaw',
      glory: true,
      bypassArmour: true,
      ignoreInvulnerability: true,
      knockback: 0
    });
    this.pickups?.sprayHealth(position, tuning.gloryHealthDrops);
    this.events?.emit(EVENTS.GLORY_KILL, {
      target: enemy,
      enemy,
      enemyType: entityType(enemy),
      amount: dealt,
      position: position.toArray(),
      normal: [0, 1, 0],
      goreAmount: enemy.tuning?.gore || ENEMY_TUNING[entityType(enemy)]?.gore || 1.5,
      healthDrops: tuning.gloryHealthDrops
    });
    this.events?.emit(EVENTS.SOUND, { name: 'gloryKill', position: position.toArray() });
    this.events?.emit(EVENTS.SLOW_MOTION, { scale: 0.52, duration: 0.34 });
    this.events?.emit(EVENTS.SHAKE, { amount: 0.62, duration: 0.45 });
    return true;
  }

  fireChainsaw(held, pressed, target = null) {
    if (!held && !pressed) return false;
    if (this.cooldown > 0 || this.equipRemaining > 0 || this.player?.dead) return false;
    const enemy = target && this.validEnemy(target) ? target : this.nearestChainsawTarget(WEAPON_TUNING.chainsaw.range, false);
    const tuning = WEAPON_TUNING.chainsaw;
    this.cooldown = tuning.fireInterval;
    this.rig?.setState({ firing: true });
    this.rig?.kick(tuning.recoil);
    this.recoilRoll += this.rng.range(-0.004, 0.004);

    if (enemy) {
      const position = entityPosition(enemy, new THREE.Vector3());
      const dealt = this.damageEnemy(enemy, tuning.damagePerSecond * tuning.fireInterval, {
        point: position.clone(),
        normal: new THREE.Vector3(0, 0, 1),
        direction: this.getAimDirection(new THREE.Vector3()),
        source: this.player,
        weapon: 'chainsaw',
        knockback: 0.4
      });
      this.events?.emit(EVENTS.WEAPON_HIT, {
        weapon: 'chainsaw', target: enemy, amount: dealt, position: position.toArray()
      });
      this.events?.emit(EVENTS.HIT_MARKER, { kind: enemy.health <= 0 ? 'kill' : 'hit', weapon: 'chainsaw' });
      this.events?.emit(EVENTS.PARTICLE, {
        type: 'bloodMist', position: position.toArray(), count: 5, power: 0.45
      });
    }

    if (this.chainsawSoundTimer <= 0) {
      this.emitMuzzleEvents(this.getEyeOrigin(_origin), this.getAimDirection(_direction));
      this.chainsawSoundTimer = 0.22;
    }
    return true;
  }

  update(dt) {
    this.time += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.equipRemaining = Math.max(0, this.equipRemaining - dt);
    this.emptyTimer = Math.max(0, this.emptyTimer - dt);
    this.overheatRemaining = Math.max(0, this.overheatRemaining - dt);
    this.chainsawSoundTimer = Math.max(0, this.chainsawSoundTimer - dt);
    this.recoilPitch = damp(this.recoilPitch, 0, 11, dt);
    this.recoilYaw = damp(this.recoilYaw, 0, 13, dt);
    this.recoilRoll = damp(this.recoilRoll, 0, 14, dt);

    if (this.glory) {
      this.glory.remaining -= dt;
      this.rig?.setState({ glory: true, firing: true });
      if (this.glory.remaining <= 0) {
        this.glory = null;
        this.rig?.setState({ glory: false, firing: false });
      }
    }

    if (this.currentName === 'plasma') {
      const cooling = this.overheatRemaining > 0 ? this.current.coolRate * 2.4 : this.current.coolRate;
      if (this.time - this.lastShotAt > 0.12) this.heat = Math.max(0, this.heat - cooling * dt);
    }

    if (this.pumpRemaining > 0) {
      this.pumpRemaining = Math.max(0, this.pumpRemaining - dt);
      const progress = 1 - this.pumpRemaining / Math.max(0.001, this.pumpDuration);
      this.rig?.setState({ pump: progress });
    } else {
      this.rig?.setState({ pump: 0 });
    }

    if (this.reloadRemaining === -1 && this.cooldown <= 0) this.reload();
    if (this.reloading) {
      this.reloadRemaining -= dt;
      const duration = this.currentName === 'shotgun' ? this.current.reloadTime * 0.72 : this.current.reloadTime;
      const progress = 1 - clamp(this.reloadRemaining / Math.max(0.001, duration), 0, 1);
      this.rig?.setState({ reloading: true, reloadProgress: progress });
      if (this.reloadRemaining <= 0) this.finishReloadRound();
    }

    const firingVisual = this.time - this.lastShotAt < (this.currentName === 'plasma' ? 0.09 : 0.16) ||
      (this.currentName === 'chainsaw' && this.fireHeld);
    this.rig?.setState({
      firing: firingVisual,
      heat: this.heat,
      reloading: this.reloading,
      glory: Boolean(this.glory)
    });
  }

  applyRecoil(camera) {
    if (!camera) return;
    camera.rotation.x += this.recoilPitch;
    camera.rotation.y += this.recoilYaw;
    camera.rotation.z += this.recoilRoll;
    camera.updateMatrixWorld();
  }

  getHudState() {
    const tuning = this.current;
    return {
      weapon: this.currentName,
      name: tuning.name,
      slot: tuning.slot,
      ammoType: tuning.ammoType,
      ammo: tuning.ammoType ? this.player?.ammo?.[tuning.ammoType] || 0 : null,
      reserve: tuning.ammoType ? this.player?.ammo?.[tuning.ammoType] || 0 : null,
      magazine: this.magazines[this.currentName] ?? null,
      magSize: tuning.magSize ?? null,
      reloading: this.reloading,
      reloadProgress: this.reloading ? this.rig?.state?.reloadProgress || 0 : 0,
      heat: this.heat,
      overheated: this.overheatRemaining > 0,
      glory: Boolean(this.glory),
      cooldown: this.cooldown,
      weapons: WEAPON_TUNING.order.map(name => ({
        name,
        label: WEAPON_TUNING[name].name,
        slot: WEAPON_TUNING[name].slot,
        selected: name === this.currentName,
        magazine: this.magazines[name] ?? null,
        reserve: WEAPON_TUNING[name].ammoType ? this.player?.ammo?.[WEAPON_TUNING[name].ammoType] || 0 : null
      }))
    };
  }
}