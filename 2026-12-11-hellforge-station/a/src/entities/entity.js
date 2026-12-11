import * as THREE from 'three';

let nextEntityId = 1;

function copyVector(value, target) {
  if (!value) return target;
  if (value.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  return target.set(value.x || 0, value.y || 0, value.z || 0);
}

export class Entity {
  constructor(kind = 'entity') {
    this.kind = kind;
    this.type = kind;
    this.id = `${kind}_${nextEntityId++}`;
    this.active = false;
    this.dead = false;
    this.remove = false;
    this.age = 0;
    this.health = 100;
    this.maxHealth = 100;
    this.armour = 0;
    this.maxArmour = 0;
    this.position = new THREE.Vector3();
    this.previousPosition = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.rotation = new THREE.Euler();
    this.scale = new THREE.Vector3(1, 1, 1);
    this.object = null;
    this.body = null;
    this.data = {};
    this.lastDamage = null;
    this.damageCount = 0;
    this.invulnerable = false;
    this.invulnerabilityRemaining = 0;
    this.onDamage = null;
    this.onDeath = null;
    this.onUpdate = null;
    this.onDeactivate = null;
  }

  activate(data = {}) {
    const reserved = new Set([
      'position', 'previousPosition', 'velocity', 'rotation', 'scale',
      'onDamage', 'onDeath', 'onUpdate', 'onDeactivate'
    ]);
    for (const [key, value] of Object.entries(data)) {
      if (!reserved.has(key)) this[key] = value;
    }

    if (data.id) this.id = data.id;
    this.kind = data.kind || this.kind;
    this.type = data.type || this.type || this.kind;
    this.active = data.active !== false;
    this.dead = false;
    this.remove = false;
    this.age = 0;
    this.maxHealth = data.maxHealth ?? data.health ?? this.maxHealth ?? 100;
    this.health = data.health ?? this.maxHealth;
    this.maxArmour = data.maxArmour ?? data.armour ?? this.maxArmour ?? 0;
    this.armour = data.armour ?? this.maxArmour;
    this.invulnerable = Boolean(data.invulnerable);
    this.invulnerabilityRemaining = 0;
    this.damageCount = 0;
    this.lastDamage = null;
    this.data = data;

    copyVector(data.position, this.position);
    copyVector(data.previousPosition || data.position, this.previousPosition);
    copyVector(data.velocity, this.velocity);
    if (data.rotation?.isEuler) this.rotation.copy(data.rotation);
    else if (Array.isArray(data.rotation)) {
      this.rotation.set(data.rotation[0] || 0, data.rotation[1] || 0, data.rotation[2] || 0);
    }
    if (typeof data.scale === 'number') this.scale.setScalar(data.scale);
    else copyVector(data.scale, this.scale.set(1, 1, 1));

    if (data.onDamage) this.onDamage = data.onDamage;
    if (data.onDeath) this.onDeath = data.onDeath;
    if (data.onUpdate) this.onUpdate = data.onUpdate;
    if (data.onDeactivate) this.onDeactivate = data.onDeactivate;
    return this;
  }

  deactivate() {
    if (!this.active && this.dead) return this;
    this.active = false;
    try {
      this.onDeactivate?.(this);
    } catch (error) {
      console.error(`Entity deactivation callback failed for ${this.id}`, error);
    }
    return this;
  }

  damage(amount, info = {}) {
    if (!this.active || this.dead || this.remove) return 0;
    if ((this.invulnerable && !info.ignoreInvulnerability) ||
        (this.invulnerabilityRemaining > 0 && !info.ignoreInvulnerability)) return 0;

    let incoming = Math.max(0, Number(amount) || 0);
    if (incoming <= 0) return 0;
    incoming *= info.multiplier ?? 1;
    const before = this.health;
    let absorbed = 0;

    if (this.armour > 0 && !info.bypassArmour) {
      const absorption = clamp01(info.armourAbsorption ?? 0.55);
      absorbed = Math.min(this.armour, incoming * absorption);
      this.armour -= absorbed;
      incoming -= absorbed;
    }

    const dealt = Math.min(this.health, incoming);
    this.health = Math.max(0, this.health - incoming);
    this.damageCount++;
    this.lastDamage = {
      amount: dealt,
      incoming: amount,
      absorbed,
      info,
      time: this.age,
      healthBefore: before,
      healthAfter: this.health
    };
    if (info.invulnerability) this.invulnerabilityRemaining = info.invulnerability;

    try {
      this.onDamage?.(this.lastDamage, this);
    } catch (error) {
      console.error(`Entity damage callback failed for ${this.id}`, error);
    }

    if (this.health <= 0) {
      this.dead = true;
      try {
        this.onDeath?.(this.lastDamage, this);
      } catch (error) {
        console.error(`Entity death callback failed for ${this.id}`, error);
      }
    }
    return dealt;
  }

  heal(amount) {
    if (this.dead) return 0;
    const previous = this.health;
    this.health = Math.min(this.maxHealth, this.health + Math.max(0, amount));
    return this.health - previous;
  }

  update(dt, ...args) {
    if (!this.active) return;
    this.age += dt;
    this.invulnerabilityRemaining = Math.max(0, this.invulnerabilityRemaining - dt);
    this.previousPosition.copy(this.position);
    this.onUpdate?.(dt, this, ...args);
  }

  dispose() {
    this.deactivate();
    this.object?.removeFromParent?.();
    this.object = null;
    this.body = null;
    this.onDamage = null;
    this.onDeath = null;
    this.onUpdate = null;
    this.onDeactivate = null;
  }
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

export class EntityManager {
  constructor() {
    this.entities = [];
    this.entitiesById = new Map();
    this.pendingRemoval = new Set();
  }

  add(entity) {
    if (!entity) return null;
    const existing = this.entitiesById.get(entity.id);
    if (existing && existing !== entity) {
      throw new Error(`Duplicate entity id: ${entity.id}`);
    }
    if (!existing) {
      this.entities.push(entity);
      this.entitiesById.set(entity.id, entity);
    }
    entity.manager = this;
    return entity;
  }

  remove(entityOrId) {
    const entity = typeof entityOrId === 'string' || typeof entityOrId === 'number'
      ? this.entitiesById.get(entityOrId)
      : entityOrId;
    if (!entity) return false;
    const index = this.entities.indexOf(entity);
    if (index >= 0) this.entities.splice(index, 1);
    this.entitiesById.delete(entity.id);
    this.pendingRemoval.delete(entity);
    if (entity.manager === this) entity.manager = null;
    return index >= 0;
  }

  get(id) {
    return this.entitiesById.get(id) || null;
  }

  query(kind) {
    if (typeof kind === 'function') return this.entities.filter(kind);
    if (kind === undefined || kind === null) return this.entities.slice();
    return this.entities.filter(entity => entity.kind === kind || entity.type === kind);
  }

  update(dt, ...args) {
    const snapshot = this.entities.slice();
    for (const entity of snapshot) {
      if (entity.manager !== this && !this.entitiesById.has(entity.id)) continue;
      entity.update(dt, ...args);
      if (entity.remove) this.pendingRemoval.add(entity);
    }
    for (const entity of this.pendingRemoval) this.remove(entity);
    this.pendingRemoval.clear();
  }

  clear() {
    for (const entity of this.entities) {
      entity.deactivate();
      if (entity.manager === this) entity.manager = null;
    }
    this.entities.length = 0;
    this.entitiesById.clear();
    this.pendingRemoval.clear();
  }

  dispose() {
    for (const entity of this.entities) entity.dispose();
    this.clear();
  }
}