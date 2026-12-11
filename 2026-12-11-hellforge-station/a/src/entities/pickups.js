import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { PICKUP_TUNING, PLAYER_TUNING } from '../data/tuning.js';
import { beveledBox, pipeBetween } from '../render/geometry.js';
import { RNG, clamp, TAU } from '../core/math.js';

const _playerPosition = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _velocity = new THREE.Vector3();

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') return target.set(value.x || 0, value.y || 0, value.z || 0);
  return target.set(0, 0, 0);
}

export const PICKUP_TYPES = Object.freeze(Object.fromEntries(
  Object.entries(PICKUP_TUNING.types).map(([name, definition]) => [
    name,
    Object.freeze({
      ...definition,
      id: name,
      category: name.startsWith('health') ? 'health' : name.startsWith('armour') ? 'armour' : 'ammo'
    })
  ])
));

let pickupSequence = 1;

export class PickupSystem {
  constructor(scene, materials, events) {
    this.scene = scene;
    this.materials = materials;
    this.events = events;
    this.group = new THREE.Group();
    this.group.name = 'hellforge_pickups';
    scene.add(this.group);
    this.records = [];
    this.byId = new Map();
    this.templates = new Map();
    this.rng = new RNG(0x91cc09);
    this.time = 0;
  }

  material(name) {
    return this.materials?.get?.(name) || this.materials?.[name] || this.materials?.get?.('metal');
  }

  makeTemplate(type) {
    if (this.templates.has(type)) return this.templates.get(type);
    const definition = PICKUP_TYPES[type];
    const group = new THREE.Group();
    group.name = `pickup_${type}`;

    const add = (geometry, material, position = null, rotation = null) => {
      const mesh = new THREE.Mesh(geometry, material);
      if (position) mesh.position.fromArray(position);
      if (rotation) mesh.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };

    if (definition.category === 'health') {
      const large = type === 'healthLarge';
      add(new THREE.CylinderGeometry(0.43, 0.43, 0.17, 20), this.material('blackMetal'), [0, 0, 0], [Math.PI / 2, 0, 0]);
      add(new THREE.TorusGeometry(0.4, 0.035, 7, 28), this.material('emissiveGreen'), [0, 0, 0.11]);
      add(beveledBox(large ? 0.19 : 0.15, large ? 0.65 : 0.52, 0.14, 0.025), this.material('emissiveGreen'), [0, 0, 0.14]);
      add(beveledBox(large ? 0.65 : 0.52, large ? 0.19 : 0.15, 0.14, 0.025), this.material('emissiveGreen'), [0, 0, 0.14]);
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI * 0.5;
        add(new THREE.SphereGeometry(0.045, 8, 6), this.material('lightWhite'), [Math.cos(angle) * 0.32, Math.sin(angle) * 0.32, 0.13]);
      }
    } else if (definition.category === 'armour') {
      const large = type === 'armourLarge';
      const shell = add(new THREE.OctahedronGeometry(large ? 0.5 : 0.4, 1), this.material('armour'));
      shell.scale.set(0.88, 1.15, 0.45);
      const core = add(new THREE.OctahedronGeometry(large ? 0.35 : 0.28, 0), this.material('eyeBlue'), [0, 0, 0.15]);
      core.scale.set(0.75, 1, 0.3);
      add(new THREE.TorusGeometry(large ? 0.55 : 0.45, 0.025, 6, 28), this.material('emissiveCyan'), [0, 0, 0], [Math.PI / 2, 0, 0]);
      for (const side of [-1, 1]) {
        add(beveledBox(0.12, 0.55, 0.15, 0.025), this.material('metal'), [side * 0.38, 0, 0], [0, 0, side * -0.28]);
      }
    } else if (type === 'shells') {
      add(beveledBox(0.7, 0.35, 0.45, 0.06), this.material('paintedMetal'), [0, -0.08, 0]);
      for (let i = 0; i < 4; i++) {
        add(new THREE.CylinderGeometry(0.065, 0.065, 0.42, 10), this.material('brass'), [-0.24 + i * 0.16, 0.19, 0], [Math.PI / 2, 0, 0]);
        add(new THREE.CylinderGeometry(0.067, 0.067, 0.16, 10), this.material('emissiveRed'), [-0.24 + i * 0.16, 0.19, -0.17], [Math.PI / 2, 0, 0]);
      }
    } else if (type === 'plasma') {
      add(beveledBox(0.56, 0.75, 0.4, 0.07), this.material('blackMetal'));
      add(new THREE.CylinderGeometry(0.15, 0.15, 0.61, 16), this.material('plasmaCell'), [0, 0, 0.23]);
      for (const y of [-0.31, 0.31]) {
        add(beveledBox(0.65, 0.09, 0.49, 0.025), this.material('metal'), [0, y, 0]);
      }
      for (const x of [-0.23, 0.23]) {
        add(pipeBetween([x, -0.25, 0.26], [x, 0.25, 0.26], 0.025, 7), this.material('emissiveCyan'));
      }
    } else if (type === 'rockets') {
      add(beveledBox(0.76, 0.24, 0.48, 0.05), this.material('blackMetal'), [0, -0.25, 0]);
      for (let i = 0; i < 3; i++) {
        const x = -0.23 + i * 0.23;
        add(new THREE.CylinderGeometry(0.07, 0.07, 0.54, 10), this.material('hotMetal'), [x, 0.06, 0]);
        add(new THREE.ConeGeometry(0.075, 0.2, 10), this.material('emissiveOrange'), [x, 0.43, 0]);
        add(beveledBox(0.18, 0.12, 0.025, 0.01), this.material('metal'), [x, -0.13, 0]);
      }
    }

    const baseRing = add(
      new THREE.TorusGeometry(0.54, 0.018, 5, 32),
      this.material(definition.category === 'health' ? 'emissiveGreen' : definition.category === 'armour' ? 'emissiveCyan' : 'emissiveOrange'),
      [0, -0.5, 0],
      [Math.PI / 2, 0, 0]
    );
    baseRing.castShadow = false;
    group.userData.baseRing = baseRing;
    this.templates.set(type, group);
    return group;
  }

  spawn(type, position, amount, options = {}) {
    const definition = PICKUP_TYPES[type];
    if (!definition) throw new Error(`Unknown pickup type: ${type}`);
    const id = options.id || `pickup_${pickupSequence++}`;
    const existing = this.byId.get(id);
    if (existing) this.remove(existing);

    const object = this.makeTemplate(type).clone(true);
    object.visible = true;
    object.traverse(child => {
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = true;
      }
    });
    const p = vector(position);
    object.position.copy(p);
    this.group.add(object);

    const record = {
      id,
      type,
      definition,
      category: definition.category,
      amount: amount ?? definition.amount,
      object,
      position: p.clone(),
      basePosition: p.clone(),
      velocity: vector(options.velocity),
      active: true,
      collected: false,
      respawn: options.respawn ?? (definition.respawn && !options.glory),
      respawnDelay: options.respawnDelay ?? PICKUP_TUNING.respawnDelay,
      respawnRemaining: 0,
      age: 0,
      lifetime: options.lifetime ?? (options.glory ? PICKUP_TUNING.gloryLifetime : Infinity),
      glory: Boolean(options.glory),
      ballistic: Boolean(options.ballistic || options.glory || options.velocity),
      floorY: options.floorY ?? 0.16,
      floorBounces: 0,
      phase: options.phase ?? this.rng.range(0, TAU),
      spinSpeed: options.spinSpeed ?? this.rng.range(0.75, 1.35),
      attractionRange: options.attractionRange ?? (options.glory ? 9 : PICKUP_TUNING.attractionRange),
      roomId: options.roomId || null,
      initial: options.initial !== false && !options.glory,
      spawnScale: 0.05
    };
    object.scale.setScalar(record.spawnScale);
    this.records.push(record);
    this.byId.set(id, record);

    this.events?.emit(EVENTS.PICKUP_SPAWN, {
      id,
      pickup: record,
      type,
      category: record.category,
      amount: record.amount,
      position: p.toArray(),
      glory: record.glory,
      respawn: false
    });
    return record;
  }

  sprayHealth(position, count = 7) {
    const drops = [];
    const origin = vector(position);
    for (let i = 0; i < count; i++) {
      const angle = (i / Math.max(1, count)) * TAU + this.rng.range(-0.35, 0.35);
      const speed = this.rng.range(2.4, 5.8);
      const velocity = new THREE.Vector3(
        Math.cos(angle) * speed,
        this.rng.range(4.5, 8.5),
        Math.sin(angle) * speed
      );
      const dropPosition = origin.clone().add(new THREE.Vector3(
        this.rng.range(-0.25, 0.25),
        this.rng.range(0, 0.5),
        this.rng.range(-0.25, 0.25)
      ));
      drops.push(this.spawn('health', dropPosition, PICKUP_TUNING.gloryHealthPerDrop || 12, {
        glory: true,
        ballistic: true,
        velocity,
        initial: false,
        respawn: false,
        lifetime: PICKUP_TUNING.gloryLifetime,
        floorY: Math.max(0.16, origin.y - 1.6)
      }));
    }
    return drops;
  }

  playerPosition(player) {
    if (!player) return null;
    const bodyPosition = player.body?.position || player.position;
    if (!bodyPosition) return null;
    vector(bodyPosition, _playerPosition);
    if (player.body?.height) _playerPosition.y += player.body.height * 0.48;
    else _playerPosition.y += 0.8;
    return _playerPosition;
  }

  needsPickup(record, player) {
    if (!player || player.health <= 0 || player.dead) return false;
    if (record.category === 'health') return player.health < (player.maxHealth ?? PLAYER_TUNING.maxHealth);
    if (record.category === 'armour') return player.armour < (player.maxArmour ?? PLAYER_TUNING.maxArmour);
    if (record.category === 'ammo') {
      const ammoType = record.definition.ammoType;
      return (player.ammo?.[ammoType] ?? 0) < (player.maxAmmo?.[ammoType] ?? PLAYER_TUNING.maxAmmo[ammoType]);
    }
    return true;
  }

  collect(record, player) {
    let accepted = 0;
    if (record.category === 'health') {
      const before = player.health;
      player.heal?.(record.amount);
      accepted = player.health - before;
      if (!player.heal) {
        player.health = Math.min(player.maxHealth ?? PLAYER_TUNING.maxHealth, player.health + record.amount);
        accepted = player.health - before;
      }
    } else if (record.category === 'armour') {
      const before = player.armour;
      player.addArmour?.(record.amount);
      accepted = player.armour - before;
      if (!player.addArmour) {
        player.armour = Math.min(player.maxArmour ?? PLAYER_TUNING.maxArmour, player.armour + record.amount);
        accepted = player.armour - before;
      }
    } else if (record.category === 'ammo') {
      const ammoType = record.definition.ammoType;
      const before = player.ammo?.[ammoType] ?? 0;
      player.addAmmo?.(ammoType, record.amount);
      accepted = (player.ammo?.[ammoType] ?? before + record.amount) - before;
      if (!player.addAmmo && player.ammo) {
        const maximum = player.maxAmmo?.[ammoType] ?? PLAYER_TUNING.maxAmmo[ammoType];
        player.ammo[ammoType] = Math.min(maximum, before + record.amount);
        accepted = player.ammo[ammoType] - before;
      }
    }

    if (accepted <= 0 && !record.glory) return false;
    record.active = false;
    record.collected = true;
    record.object.visible = false;
    record.respawnRemaining = record.respawn ? record.respawnDelay : 0;

    this.events?.emit(EVENTS.PICKUP_COLLECT, {
      id: record.id,
      pickup: record,
      type: record.type,
      category: record.category,
      ammoType: record.definition.ammoType,
      amount: Math.max(record.amount, accepted),
      accepted,
      position: record.position.toArray(),
      player,
      glory: record.glory
    });
    this.events?.emit(EVENTS.PARTICLE, {
      type: record.category === 'health' ? 'embers' : 'sparks',
      position: record.position.toArray(),
      count: record.glory ? 5 : 12,
      power: 0.35,
      color: record.definition.color
    });
    return true;
  }

  updateRecord(record, dt, player, playerPosition) {
    record.age += dt;
    if (record.active && record.age >= record.lifetime) {
      record.active = false;
      record.object.visible = false;
      record.respawn = false;
      return;
    }

    if (!record.active) {
      if (record.respawn) {
        record.respawnRemaining -= dt;
        if (record.respawnRemaining <= 0) {
          record.active = true;
          record.collected = false;
          record.age = 0;
          record.position.copy(record.basePosition);
          record.velocity.set(0, 0, 0);
          record.object.position.copy(record.position);
          record.object.visible = true;
          record.spawnScale = 0.05;
          this.events?.emit(EVENTS.PICKUP_SPAWN, {
            id: record.id,
            pickup: record,
            type: record.type,
            category: record.category,
            amount: record.amount,
            position: record.position.toArray(),
            respawn: true
          });
        }
      }
      return;
    }

    record.spawnScale += (1 - record.spawnScale) * (1 - Math.exp(-12 * dt));
    const scale = record.spawnScale * (record.glory ? 0.72 : 1);
    record.object.scale.setScalar(scale);

    if (record.ballistic) {
      record.velocity.y -= 19 * dt;
      record.position.addScaledVector(record.velocity, dt);
      if (record.position.y < record.floorY) {
        record.position.y = record.floorY;
        if (Math.abs(record.velocity.y) > 0.7 && record.floorBounces < 5) {
          record.velocity.y *= -0.42;
          record.velocity.x *= 0.72;
          record.velocity.z *= 0.72;
          record.floorBounces++;
        } else {
          record.velocity.y = 0;
          record.velocity.x *= Math.exp(-7 * dt);
          record.velocity.z *= Math.exp(-7 * dt);
        }
      }
    }

    if (playerPosition && record.age > (record.glory ? 0.28 : 0.05) && this.needsPickup(record, player)) {
      _direction.subVectors(playerPosition, record.position);
      const distance = _direction.length();
      if (distance < record.attractionRange) {
        const attraction = record.glory ? 24 : PICKUP_TUNING.attractionSpeed;
        const strength = attraction * (1.25 - clamp(distance / record.attractionRange, 0, 0.95));
        if (distance > 0.001) {
          _direction.multiplyScalar(1 / distance);
          record.velocity.addScaledVector(_direction, strength * dt);
          record.position.addScaledVector(_direction, strength * dt * (record.glory ? 1.25 : 0.65));
        }
      }
      if (distance <= (record.glory ? 1.25 : PICKUP_TUNING.collectRange)) {
        this.collect(record, player);
        return;
      }
    }

    const bob = record.ballistic && record.position.y <= record.floorY + 0.02
      ? 0
      : Math.sin(this.time * 2.8 + record.phase) * (record.glory ? 0.035 : 0.1);
    record.object.position.copy(record.position);
    record.object.position.y += bob + (record.glory ? 0 : 0.08);
    record.object.rotation.y += dt * record.spinSpeed;
    record.object.rotation.z = Math.sin(this.time * 1.4 + record.phase) * 0.08;
  }

  update(dt, player) {
    this.time += dt;
    const playerPosition = this.playerPosition(player);
    for (let i = this.records.length - 1; i >= 0; i--) {
      const record = this.records[i];
      this.updateRecord(record, dt, player, playerPosition);
      if (!record.active && !record.respawn && record.collected) {
        record.expiration = (record.expiration || 0) + dt;
        if (record.expiration > 1.5) this.remove(record);
      }
    }
  }

  remove(recordOrId) {
    const record = typeof recordOrId === 'string' ? this.byId.get(recordOrId) : recordOrId;
    if (!record) return false;
    record.object.removeFromParent();
    this.byId.delete(record.id);
    const index = this.records.indexOf(record);
    if (index >= 0) this.records.splice(index, 1);
    return index >= 0;
  }

  reset() {
    for (let i = this.records.length - 1; i >= 0; i--) {
      const record = this.records[i];
      if (!record.initial) {
        this.remove(record);
        continue;
      }
      record.active = true;
      record.collected = false;
      record.age = 0;
      record.expiration = 0;
      record.respawnRemaining = 0;
      record.position.copy(record.basePosition);
      record.velocity.set(0, 0, 0);
      record.object.position.copy(record.position);
      record.object.visible = true;
      record.spawnScale = 1;
      record.object.scale.setScalar(1);
    }
  }

  clear() {
    for (const record of this.records) record.object.removeFromParent();
    this.records.length = 0;
    this.byId.clear();
  }

  dispose() {
    this.clear();
    const geometries = new Set();
    for (const template of this.templates.values()) {
      template.traverse(object => {
        if (object.isMesh) geometries.add(object.geometry);
      });
    }
    for (const geometry of geometries) geometry.dispose();
    this.templates.clear();
    this.group.removeFromParent();
  }
}