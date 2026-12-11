import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { WEAPON_TUNING, ENEMY_TUNING, PLAYER_TUNING } from '../data/tuning.js';
import { makeProjectileBody } from '../systems/physics.js';
import { clamp } from '../core/math.js';

const _position = new THREE.Vector3();
const _previous = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _centre = new THREE.Vector3();
const _point = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _impulse = new THREE.Vector3();
const _velocity = new THREE.Vector3();
const FORWARD = new THREE.Vector3(0, 0, 1);

export const PROJECTILE_TYPES = Object.freeze({
  plasma: {
    damage: WEAPON_TUNING.plasma.damage,
    speed: WEAPON_TUNING.plasma.projectileSpeed,
    radius: WEAPON_TUNING.plasma.projectileRadius,
    life: WEAPON_TUNING.plasma.projectileLife,
    gravity: 0,
    splashDamage: 8,
    splashRadius: WEAPON_TUNING.plasma.splashRadius,
    knockback: WEAPON_TUNING.plasma.knockback,
    color: 0x38cfff,
    lightColor: 0x27bfff,
    decal: 'plasma',
    style: 'plasma',
    trail: 'plasmaTrail',
    trailInterval: 0.024,
    friendly: true
  },
  rocket: {
    damage: WEAPON_TUNING.rocket.damage,
    speed: WEAPON_TUNING.rocket.projectileSpeed,
    radius: WEAPON_TUNING.rocket.projectileRadius,
    life: WEAPON_TUNING.rocket.projectileLife,
    gravity: 0,
    splashDamage: WEAPON_TUNING.rocket.splashDamage,
    splashRadius: WEAPON_TUNING.rocket.splashRadius,
    knockback: WEAPON_TUNING.rocket.knockback,
    selfDamageScale: WEAPON_TUNING.rocket.selfDamageScale,
    color: 0xff6a24,
    lightColor: 0xff5a18,
    decal: 'scorch',
    style: 'rocket',
    trail: 'rocketTrail',
    trailInterval: 0.026,
    friendly: true,
    explosion: true
  },
  fireball: {
    damage: ENEMY_TUNING.imp.fireballDamage,
    speed: ENEMY_TUNING.imp.fireballSpeed,
    radius: ENEMY_TUNING.imp.fireballRadius,
    life: 4.8,
    gravity: 0.65,
    splashDamage: 8,
    splashRadius: 1.45,
    knockback: 2.8,
    color: 0xff5418,
    lightColor: 0xff4710,
    decal: 'scorch',
    style: 'fireball',
    trail: 'embers',
    trailInterval: 0.045,
    friendly: false,
    explosion: true
  },
  skullFire: {
    damage: ENEMY_TUNING.skull.fireDamage,
    speed: 18,
    radius: 0.19,
    life: 4,
    gravity: 0,
    splashDamage: 5,
    splashRadius: 0.9,
    knockback: 1.5,
    color: 0xff9a2e,
    lightColor: 0xff641c,
    decal: 'scorch',
    style: 'fireball',
    trail: 'embers',
    trailInterval: 0.04,
    friendly: false,
    explosion: true
  },
  wardenFireball: {
    damage: ENEMY_TUNING.warden.fireDamage,
    speed: ENEMY_TUNING.warden.fireballSpeed,
    radius: 0.43,
    life: 6,
    gravity: 0.35,
    splashDamage: 20,
    splashRadius: 3.4,
    knockback: 7,
    color: 0xff2608,
    lightColor: 0xff2808,
    decal: 'scorch',
    style: 'warden',
    trail: 'fireball',
    trailInterval: 0.04,
    friendly: false,
    explosion: true
  },
  wardenWave: {
    damage: 34,
    speed: 23,
    radius: 0.65,
    life: 4.5,
    gravity: 0,
    splashDamage: 15,
    splashRadius: 2.4,
    knockback: 10,
    color: 0xffb136,
    lightColor: 0xff6b18,
    decal: 'scorch',
    style: 'warden',
    trail: 'fireball',
    trailInterval: 0.035,
    friendly: false,
    explosion: true
  }
});

const TYPE_ALIASES = Object.freeze({
  plasmaBolt: 'plasma',
  impFireball: 'fireball',
  imp: 'fireball',
  skull: 'skullFire',
  warden: 'wardenFireball',
  bossFireball: 'wardenFireball',
  rocketLauncher: 'rocket'
});

let projectileSequence = 1;

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') return target.set(value.x || 0, value.y || 0, value.z || 0);
  return target.set(0, 0, 0);
}

function entityPosition(entity, target) {
  if (!entity) return null;
  const source = entity.body?.position || entity.position || entity.rig?.group?.position ||
    entity.group?.position || entity.object?.position || entity.rig?.root?.position;
  if (!source) return null;
  vector(source, target);
  const height = entity.height || entity.body?.height || entity.tuning?.height || 0;
  if (entity.type === 'warden' || entity.kind === 'warden' || entity.isWarden) target.y += Math.max(3.8, height * 0.5);
  else if (entity.flying || entity.type === 'skull' || entity.kind === 'skull') target.y += 0.2;
  else target.y += height > 0 ? height * 0.48 : 0.9;
  return target;
}

function segmentSphereHit(origin, delta, centre, radius) {
  _direction.copy(delta);
  const length = _direction.length();
  if (length < 1e-8) return null;
  _direction.multiplyScalar(1 / length);
  _point.subVectors(centre, origin);
  const projection = clamp(_point.dot(_direction), 0, length);
  _normal.copy(origin).addScaledVector(_direction, projection);
  const distanceSquared = _normal.distanceToSquared(centre);
  if (distanceSquared > radius * radius) return null;

  let distance = projection;
  if (distanceSquared < radius * radius - 1e-8) {
    const offset = Math.sqrt(Math.max(0, radius * radius - distanceSquared));
    distance = Math.max(0, projection - offset);
  }
  const point = origin.clone().addScaledVector(_direction, distance);
  const normal = point.clone().sub(centre);
  if (normal.lengthSq() < 1e-8) normal.copy(_direction).multiplyScalar(-1);
  else normal.normalize();
  return { distance, point, normal };
}

export class ProjectileSystem {
  constructor(scene, physics, events, materials) {
    this.scene = scene;
    this.physics = physics;
    this.events = events;
    this.materials = materials;
    this.group = new THREE.Group();
    this.group.name = 'hellforge_projectiles';
    scene.add(this.group);
    this.active = [];
    this.byId = new Map();
    this.pools = new Map();
    this.templates = new Map();
    this.lighting = null;
    this.player = null;
    this.enemies = null;
    this.warden = null;
    this.time = 0;
  }

  setLighting(lighting) {
    this.lighting = lighting;
    return this;
  }

  setCombatTargets(player, enemies, warden = null) {
    this.player = player;
    this.enemies = enemies;
    this.warden = warden;
    return this;
  }

  material(name) {
    return this.materials?.get?.(name) || this.materials?.[name] || this.materials?.get?.('metal');
  }

  buildTemplate(type) {
    if (this.templates.has(type)) return this.templates.get(type);
    const definition = PROJECTILE_TYPES[type];
    const group = new THREE.Group();
    group.name = `projectile_${type}`;
    const add = (geometry, material, position = null, rotation = null) => {
      const mesh = new THREE.Mesh(geometry, material);
      if (position) mesh.position.fromArray(position);
      if (rotation) mesh.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);
      return mesh;
    };

    if (type === 'rocket') {
      add(new THREE.CylinderGeometry(0.085, 0.085, 0.62, 12), this.material('blackMetal'), [0, 0, 0], [Math.PI / 2, 0, 0]);
      add(new THREE.ConeGeometry(0.09, 0.24, 12), this.material('hotMetal'), [0, 0, 0.42], [Math.PI / 2, 0, 0]);
      add(new THREE.CylinderGeometry(0.1, 0.1, 0.08, 12), this.material('brass'), [0, 0, -0.28], [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI * 0.5;
        const fin = add(new THREE.BoxGeometry(0.025, 0.22, 0.25), this.material('metal'), [Math.cos(angle) * 0.09, Math.sin(angle) * 0.09, -0.26]);
        fin.rotation.z = angle;
      }
      add(new THREE.SphereGeometry(0.085, 10, 7), this.material('emissiveOrange'), [0, 0, -0.36]);
      const exhaust = add(new THREE.ConeGeometry(0.11, 0.42, 10, 1, true), this.material('emissiveOrange'), [0, 0, -0.56], [-Math.PI / 2, 0, 0]);
      exhaust.material = this.material('emissiveOrange');
    } else if (type === 'plasma') {
      add(new THREE.SphereGeometry(0.115, 12, 8), this.material('emissiveWhite'));
      add(new THREE.SphereGeometry(0.18, 12, 8), this.material('plasmaCell'));
      add(new THREE.TorusGeometry(0.19, 0.025, 6, 18), this.material('emissiveCyan'), null, [Math.PI / 2, 0, 0]);
      add(new THREE.TorusGeometry(0.15, 0.018, 6, 16), this.material('emissiveCyan'), null, [0, Math.PI / 2, 0]);
    } else {
      const warden = type === 'wardenFireball' || type === 'wardenWave';
      const skull = type === 'skullFire';
      const radius = warden ? 0.43 : skull ? 0.2 : 0.27;
      add(new THREE.IcosahedronGeometry(radius, 1), this.material(warden ? 'emissiveRed' : 'emissiveOrange'));
      add(new THREE.SphereGeometry(radius * 0.53, 12, 8), this.material('emissiveWhite'));
      const ringCount = warden ? 3 : 2;
      for (let i = 0; i < ringCount; i++) {
        add(
          new THREE.TorusGeometry(radius * (1.18 + i * 0.13), radius * 0.09, 6, 18),
          this.material(warden && i === 1 ? 'emissiveWhite' : 'emissiveOrange'),
          null,
          [i * 0.85, i * 1.15, i * 0.35]
        );
      }
      if (warden) {
        for (let i = 0; i < 6; i++) {
          const angle = i * Math.PI / 3;
          const spike = add(new THREE.ConeGeometry(0.075, 0.38, 7), this.material('hotMetal'), [Math.cos(angle) * 0.48, Math.sin(angle) * 0.48, 0]);
          spike.rotation.z = angle - Math.PI / 2;
        }
      }
    }

    this.templates.set(type, group);
    return group;
  }

  acquireObject(type) {
    const pool = this.pools.get(type);
    const object = pool?.pop() || this.buildTemplate(type).clone(true);
    object.visible = true;
    object.scale.setScalar(1);
    object.quaternion.identity();
    this.group.add(object);
    return object;
  }

  spawn(type, owner, position, velocity, options = {}) {
    const canonical = PROJECTILE_TYPES[type] ? type : TYPE_ALIASES[type] || 'plasma';
    const definition = PROJECTILE_TYPES[canonical];
    const body = makeProjectileBody(position, options.radius ?? definition.radius);
    vector(velocity, body.velocity);
    if (body.velocity.lengthSq() < 1e-8) body.velocity.set(0, 0, -definition.speed);
    if (options.speed || (!velocity && definition.speed)) {
      body.velocity.normalize().multiplyScalar(options.speed || definition.speed);
    }
    body.mask = options.mask ?? 0xffffffff;

    const friendly = options.friendly ?? definition.friendly ??
      (owner === 'player' || owner?.team === 'player' || owner === this.player);
    const object = this.acquireObject(canonical);
    const id = options.id || `projectile_${projectileSequence++}`;
    const projectile = {
      id,
      type: canonical,
      definition,
      owner,
      ownerId: owner?.id || (typeof owner === 'string' ? owner : null),
      friendly,
      body,
      object,
      position: body.position,
      velocity: body.velocity,
      damage: options.damage ?? definition.damage,
      splashDamage: options.splashDamage ?? definition.splashDamage,
      splashRadius: options.splashRadius ?? definition.splashRadius,
      knockback: options.knockback ?? definition.knockback,
      selfDamageScale: options.selfDamageScale ?? definition.selfDamageScale ?? 1,
      life: options.life ?? definition.life,
      age: 0,
      gravity: options.gravity ?? definition.gravity,
      trailTimer: 0,
      active: true,
      bounces: options.bounces || 0,
      options
    };
    body.projectile = projectile;
    object.position.copy(body.position);
    this.active.push(projectile);
    this.byId.set(id, projectile);

    this.lighting?.attachProjectile?.(id, object, definition.lightColor);
    this.events?.emit(EVENTS.PROJECTILE_SPAWN, {
      id,
      projectile,
      object,
      type: canonical,
      owner,
      ownerId: projectile.ownerId,
      friendly,
      position: body.position.toArray(),
      velocity: body.velocity.toArray(),
      color: definition.lightColor
    });
    return projectile;
  }

  getEnemyList() {
    if (!this.enemies) return [];
    if (Array.isArray(this.enemies)) return this.enemies;
    return this.enemies.list?.() || this.enemies.entities || [];
  }

  findEntityHit(projectile, delta) {
    let best = null;
    const origin = projectile.body.position;

    const consider = (target, kind, radius, centre) => {
      if (!target || !centre) return;
      const hit = segmentSphereHit(origin, delta, centre, radius + projectile.body.radius);
      if (hit && (!best || hit.distance < best.distance)) {
        best = { ...hit, target, kind };
      }
    };

    if (projectile.friendly) {
      for (const enemy of this.getEnemyList()) {
        if (!enemy || enemy.active === false || enemy.alive === false || enemy.dead || enemy.health <= 0) continue;
        if (enemy === projectile.owner || enemy.id === projectile.ownerId) continue;
        const centre = entityPosition(enemy, new THREE.Vector3());
        const radius = enemy.radius || enemy.tuning?.radius ||
          (enemy.type === 'brute' ? 1.15 : enemy.type === 'skull' ? 0.62 : 0.67);
        consider(enemy, 'enemy', radius, centre);
      }
      const warden = this.warden;
      if (warden && warden.alive !== false && warden.health > 0 && warden !== projectile.owner) {
        const centre = entityPosition(warden, new THREE.Vector3());
        consider(warden, 'warden', warden.radius || ENEMY_TUNING.warden.radius * 1.15, centre);
      }
    } else if (this.player && this.player.health > 0 && !this.player.dead) {
      const centre = entityPosition(this.player, new THREE.Vector3());
      consider(this.player, 'player', PLAYER_TUNING.radius * 1.35, centre);
    }
    return best;
  }

  damageEnemy(enemy, amount, hit) {
    if (!enemy || amount <= 0) return 0;
    if (enemy.isWarden || enemy.type === 'warden' || enemy.kind === 'warden' || enemy === this.warden) {
      return enemy.damage?.(amount, hit) ?? 0;
    }
    if (this.enemies?.damageEnemy && enemy.id !== undefined) {
      return this.enemies.damageEnemy(enemy.id, amount, hit);
    }
    return enemy.damage?.(amount, hit) ?? 0;
  }

  damagePlayer(amount, hit, selfDamage = false) {
    if (!this.player?.damage || amount <= 0) return 0;
    return this.player.damage(amount, {
      ...hit,
      selfDamage,
      source: hit.projectile?.owner,
      damageType: hit.projectile?.type
    });
  }

  applyDirectHit(projectile, directHit, point, normal) {
    if (!directHit) return;
    const hit = {
      point: point.clone(),
      normal: normal.clone(),
      direction: projectile.velocity.clone().normalize(),
      velocity: projectile.velocity.clone(),
      projectile,
      source: projectile.owner,
      weapon: projectile.type,
      knockback: projectile.knockback
    };
    if (directHit.kind === 'player') {
      this.damagePlayer(projectile.damage, hit);
    } else {
      this.damageEnemy(directHit.target, projectile.damage, hit);
    }
  }

  applySplash(projectile, point, directHit) {
    const radius = projectile.splashRadius;
    if (radius <= 0 || projectile.splashDamage <= 0) return;

    if (projectile.friendly) {
      for (const enemy of this.getEnemyList()) {
        if (!enemy || enemy.active === false || enemy.alive === false || enemy.dead || enemy.health <= 0) continue;
        if (projectile.type === 'plasma' && directHit?.target === enemy) continue;
        const centre = entityPosition(enemy, _centre);
        if (!centre) continue;
        const distance = centre.distanceTo(point);
        if (distance > radius) continue;
        const falloff = Math.pow(clamp(1 - distance / radius, 0, 1), 0.62);
        const amount = projectile.splashDamage * (0.22 + falloff * 0.78);
        _normal.subVectors(centre, point);
        if (_normal.lengthSq() < 0.001) _normal.set(0, 1, 0);
        else _normal.normalize();
        this.damageEnemy(enemy, amount, {
          point: point.clone(),
          normal: _normal.clone(),
          direction: _normal.clone(),
          projectile,
          source: projectile.owner,
          weapon: projectile.type,
          splash: true,
          falloff,
          knockback: projectile.knockback * falloff
        });
      }
      const warden = this.warden;
      if (warden && warden.alive !== false && warden.health > 0 && directHit?.target !== warden) {
        const centre = entityPosition(warden, _centre);
        const distance = centre ? centre.distanceTo(point) : Infinity;
        if (distance <= radius) {
          const falloff = Math.pow(clamp(1 - distance / radius, 0, 1), 0.62);
          this.damageEnemy(warden, projectile.splashDamage * falloff, {
            point: point.clone(),
            normal: new THREE.Vector3(0, 1, 0),
            projectile,
            source: projectile.owner,
            weapon: projectile.type,
            splash: true,
            falloff
          });
        }
      }

      if (this.player && this.player.health > 0) {
        const centre = entityPosition(this.player, _centre);
        const distance = centre ? centre.distanceTo(point) : Infinity;
        if (distance <= radius) {
          const falloff = Math.pow(clamp(1 - distance / radius, 0, 1), 0.55);
          _normal.subVectors(centre, point);
          if (_normal.lengthSq() < 0.001) _normal.set(0, 1, 0);
          else _normal.normalize();
          const amount = projectile.splashDamage * falloff * projectile.selfDamageScale;
          this.damagePlayer(amount, {
            point: point.clone(),
            normal: _normal.clone(),
            direction: _normal.clone(),
            projectile,
            splash: true,
            falloff
          }, true);
        }
      }
    } else if (this.player && this.player.health > 0 && directHit?.kind !== 'player') {
      const centre = entityPosition(this.player, _centre);
      const distance = centre ? centre.distanceTo(point) : Infinity;
      if (distance <= radius) {
        const falloff = Math.pow(clamp(1 - distance / radius, 0, 1), 0.65);
        _normal.subVectors(centre, point);
        if (_normal.lengthSq() < 0.001) _normal.set(0, 1, 0);
        else _normal.normalize();
        this.damagePlayer(projectile.splashDamage * falloff, {
          point: point.clone(),
          normal: _normal.clone(),
          direction: _normal.clone(),
          projectile,
          splash: true,
          falloff
        });
      }
    }

    if (projectile.knockback > 0 && radius >= 1) {
      this.physics?.applyExplosion?.(point, radius * 1.2, projectile.knockback);
    }
  }

  explode(projectile, point, normal, directHit = null) {
    if (!projectile?.active) return;
    const impactPoint = point?.isVector3 ? point.clone() : vector(point);
    const impactNormal = normal?.isVector3 ? normal.clone() : vector(normal || [0, 1, 0]);
    if (impactNormal.lengthSq() < 0.001) impactNormal.set(0, 1, 0);
    else impactNormal.normalize();

    this.applyDirectHit(projectile, directHit, impactPoint, impactNormal);
    this.applySplash(projectile, impactPoint, directHit);

    const definition = projectile.definition;
    const large = projectile.type === 'rocket' || projectile.type === 'wardenFireball' || projectile.type === 'wardenWave';
    const power = projectile.options.explosionPower ??
      (projectile.type === 'rocket' ? 1 : projectile.type === 'plasma' ? 0.24 : large ? 1.2 : 0.48);

    this.events?.emit(EVENTS.PROJECTILE_IMPACT, {
      id: projectile.id,
      projectile,
      type: projectile.type,
      owner: projectile.owner,
      position: impactPoint.toArray(),
      normal: impactNormal.toArray(),
      target: directHit?.target || null,
      targetKind: directHit?.kind || 'static'
    });
    this.events?.emit(EVENTS.DECAL, {
      type: definition.decal,
      position: impactPoint.toArray(),
      normal: impactNormal.toArray(),
      size: projectile.type === 'rocket' ? projectile.splashRadius * 0.38 : undefined
    });
    this.events?.emit(EVENTS.EXPLOSION, {
      position: impactPoint.toArray(),
      normal: impactNormal.toArray(),
      radius: Math.max(0.5, projectile.splashRadius),
      power,
      style: definition.style,
      color: definition.lightColor,
      projectile,
      physicsHandled: true,
      damageHandled: true,
      groundDecal: false
    });

    this.destroy(projectile);
  }

  impactStatic(projectile, hit) {
    const point = hit?.point || projectile.body.position;
    const normal = hit?.normal || _normal.copy(projectile.velocity).normalize().multiplyScalar(-1);
    if (projectile.bounces > 0) {
      projectile.bounces--;
      const velocity = projectile.velocity;
      velocity.reflect(normal).multiplyScalar(0.68);
      projectile.body.position.addScaledVector(normal, projectile.body.radius * 0.25 + 0.01);
      return;
    }
    this.explode(projectile, point, normal);
  }

  emitTrail(projectile, dt) {
    const definition = projectile.definition;
    if (!definition.trail) return;
    projectile.trailTimer -= dt;
    if (projectile.trailTimer > 0) return;
    projectile.trailTimer = definition.trailInterval;
    _velocity.copy(projectile.velocity).multiplyScalar(-0.035);
    this.events?.emit(EVENTS.PARTICLE, {
      type: definition.trail,
      position: projectile.body.position.toArray(),
      velocity: _velocity.toArray(),
      count: projectile.type === 'rocket' ? 2 : 1,
      power: projectile.type === 'wardenFireball' ? 1.3 : 0.5,
      positionJitter: projectile.body.radius * 0.35
    });
    if (projectile.type === 'rocket') {
      this.events?.emit(EVENTS.PARTICLE, {
        type: 'embers',
        position: projectile.body.position.toArray(),
        count: 1,
        power: 0.25
      });
    }
  }

  orientProjectile(projectile, dt) {
    projectile.object.position.copy(projectile.body.position);
    if (projectile.velocity.lengthSq() > 0.0001) {
      _direction.copy(projectile.velocity).normalize();
      projectile.object.quaternion.setFromUnitVectors(FORWARD, _direction);
    }
    if (projectile.type !== 'rocket') {
      projectile.object.rotateZ(dt * (projectile.type === 'plasma' ? 14 : 5));
      const pulse = 1 + Math.sin(this.time * 24 + projectile.age * 7) * 0.08;
      projectile.object.scale.setScalar(pulse);
    }
  }

  update(dt) {
    this.time += dt;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const projectile = this.active[i];
      if (!projectile.active) continue;
      projectile.age += dt;
      if (projectile.age >= projectile.life) {
        this.explode(projectile, projectile.body.position, [0, 1, 0]);
        continue;
      }

      _previous.copy(projectile.body.position);
      projectile.velocity.y -= projectile.gravity * dt;
      _delta.copy(projectile.velocity).multiplyScalar(dt);
      const entityHit = this.findEntityHit(projectile, _delta);
      const staticHit = this.physics?.moveSphere?.(projectile.body, _delta, dt) || null;

      if (entityHit && (!staticHit || entityHit.distance <= staticHit.distance + 0.025)) {
        projectile.body.position.copy(_previous).addScaledVector(
          _delta.clone().normalize(),
          Math.max(0, entityHit.distance - projectile.body.radius * 0.2)
        );
        this.explode(projectile, entityHit.point, entityHit.normal, entityHit);
        continue;
      }
      if (staticHit) {
        this.impactStatic(projectile, staticHit);
        if (!projectile.active) continue;
      }

      const lava = this.physics?.isInLava?.(projectile.body.position);
      if (lava && projectile.type !== 'fireball' && projectile.type !== 'wardenFireball') {
        this.events?.emit(EVENTS.LAVA_SPLASH, {
          position: projectile.body.position.toArray(),
          lava,
          projectile
        });
        this.explode(projectile, projectile.body.position, [0, 1, 0]);
        continue;
      }
      if (projectile.body.position.y < (this.physics?.killY ?? -12)) {
        this.destroy(projectile);
        continue;
      }

      this.emitTrail(projectile, dt);
      this.orientProjectile(projectile, dt);
    }
  }

  destroy(projectile) {
    if (!projectile?.active) return;
    projectile.active = false;
    projectile.body.active = false;
    this.lighting?.detachProjectile?.(projectile.id);
    this.byId.delete(projectile.id);
    const index = this.active.indexOf(projectile);
    if (index >= 0) this.active.splice(index, 1);
    projectile.object.removeFromParent();
    projectile.object.visible = false;
    if (!this.pools.has(projectile.type)) this.pools.set(projectile.type, []);
    const pool = this.pools.get(projectile.type);
    if (pool.length < 32) pool.push(projectile.object);
  }

  activeCount(type) {
    if (!type) return this.active.length;
    const canonical = PROJECTILE_TYPES[type] ? type : TYPE_ALIASES[type] || type;
    let count = 0;
    for (const projectile of this.active) if (projectile.type === canonical) count++;
    return count;
  }

  clear() {
    for (let i = this.active.length - 1; i >= 0; i--) this.destroy(this.active[i]);
    this.active.length = 0;
    this.byId.clear();
  }

  reset() {
    this.clear();
    this.time = 0;
  }

  dispose() {
    this.clear();
    const geometries = new Set();
    for (const template of this.templates.values()) {
      template.traverse(object => {
        if (object.isMesh) geometries.add(object.geometry);
      });
    }
    for (const pool of this.pools.values()) {
      for (const object of pool) {
        object.traverse(child => {
          if (child.isMesh) geometries.add(child.geometry);
        });
      }
    }
    for (const geometry of geometries) geometry.dispose();
    this.templates.clear();
    this.pools.clear();
    this.group.removeFromParent();
  }
}