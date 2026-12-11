import * as THREE from 'three';
import { EVENTS } from '../core/events.js';
import { EFFECT_TUNING } from '../data/tuning.js';
import { RNG, clamp, hashNoise } from '../core/math.js';

const _position = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();

function vector(value, target, fallback = null) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') return target.set(value.x || 0, value.y || 0, value.z || 0);
  return fallback ? target.copy(fallback) : target.set(0, 0, 0);
}

/**
 * Presentation-only combat coordinator. Gameplay systems remain authoritative
 * for damage; this class turns their events into light, particles, decals,
 * sound cues and camera response.
 */
export class EffectsSystem {
  constructor(scene, events, particles, decals, lighting, post) {
    this.scene = scene;
    this.events = events;
    this.particles = particles;
    this.decals = decals;
    this.lighting = lighting;
    this.post = post;
    this.rng = new RNG(0xeffec75);
    this.time = 0;
    this.trauma = 0;
    this.shakeAmount = 0;
    this.shakeDuration = 0;
    this.shakeRemaining = 0;
    this.hitAmount = 0;
    this.smokeColumns = [];
    this.bursts = new Set();
    this.appliedPosition = new THREE.Vector3();
    this.appliedRotation = new THREE.Euler();
    this.shakenCamera = null;
    this.slowMotion = { active: false, scale: 1, duration: 0, remaining: 0 };
    this.onSlowMotion = null;
    this.subscriptions = [];

    const on = (type, listener) => {
      if (!events?.on) return;
      this.subscriptions.push(events.on(type, listener));
    };

    on(EVENTS.EXPLOSION, payload => {
      if (payload.effectsHandled || payload.visuals === false) return;
      this.explosion(payload.position, payload.radius ?? 5, payload.power ?? 1, payload);
    });
    on(EVENTS.WALL_BURST, payload => {
      if (!payload.effectsHandled) this.wallBurst(payload);
    });
    on(EVENTS.SHAKE, payload => this.shake(payload.amount ?? 0.2, payload.duration ?? 0.25));
    on(EVENTS.DAMAGE_FLASH, payload => this.damageFlash(payload.amount ?? 0.35));
    on(EVENTS.PARTICLE, payload => {
      const options = { ...(payload.options || {}) };
      for (const key of ['count', 'power', 'velocity', 'direction', 'spread', 'life', 'size', 'color', 'roomId', 'positionJitter']) {
        if (payload[key] !== undefined) options[key] = payload[key];
      }
      this.particles?.emit(payload.particleType || payload.type || 'sparks', payload.position, options);
    });
    on(EVENTS.DECAL, payload => {
      this.decals?.add(
        payload.decalType || payload.kind || payload.type || 'bullet',
        payload.position,
        payload.normal,
        payload.size,
        payload.rotation,
        payload.roomId
      );
    });
    on(EVENTS.GLORY_KILL, payload => {
      this.gore(payload.position, payload.normal || [0, 1, 0], payload.amount ?? 2.2);
      this.shake(0.55, 0.38);
    });
    on(EVENTS.ENEMY_KILLED, payload => {
      if (payload.gore === false || !payload.position) return;
      const amount = payload.goreAmount ?? payload.gore ?? 1;
      if (typeof amount !== 'number') return;
      this.gore(payload.position, payload.normal || [0, 1, 0], amount);

      // A short, readable impact package accompanies every visible death:
      // blood volume, hot fragments, a coloured light and a fresh scorch/blood
      // decal. These use the existing pools, so repeated arena kills stay cheap.
      this.particles?.burst(
        'sparks',
        payload.position,
        payload.normal || [0, 1, 0],
        Math.floor(8 + amount * 7),
        0.55 + amount * 0.12
      );
      this.lighting?.requestFlash(
        payload.position,
        payload.enemyType === 'brute' ? 0xff8a32 : 0xff3b18,
        14 + amount * 9,
        6 + amount * 1.5,
        0.15
      );
    });
    on(EVENTS.SLOW_MOTION, payload => {
      this.requestSlowMotion(payload.scale ?? 0.25, payload.duration ?? 1);
    });
  }

  explosion(position, radius = 5, power = 1, style = 'rocket') {
    vector(position, _position);
    const data = typeof style === 'object' && style !== null ? style : { style };
    const styleName = typeof data.style === 'string' ? data.style : 'rocket';
    const strength = Math.max(0.05, power);
    const blastRadius = Math.max(0.5, radius);
    const hasNormal = Boolean(data.normal);
    vector(data.normal || [0, 1, 0], _normal);
    if (_normal.lengthSq() < 0.001) _normal.set(0, 1, 0);
    else _normal.normalize();

    this.particles?.burst(
      'fireball',
      _position,
      _normal,
      Math.floor(EFFECT_TUNING.explosion.fireballs * clamp(strength, 0.45, 2.8)),
      0.65 * strength
    );
    this.particles?.burst(
      'sparks',
      _position,
      _normal,
      Math.floor(EFFECT_TUNING.explosion.sparks * clamp(strength, 0.4, 2.5)),
      1.1 * strength
    );
    this.particles?.emit('smoke', _position, {
      count: Math.floor(7 * clamp(strength, 0.5, 2.4)),
      direction: _normal,
      spread: 0.8,
      speed: [1, 4.5 * strength],
      positionJitter: Math.min(1.2, blastRadius * 0.1),
      size: clamp(blastRadius * 0.075, 0.22, 1.1)
    });
    this.particles?.burst(
      'debris',
      _position,
      _normal,
      Math.floor(EFFECT_TUNING.explosion.debris * clamp(strength, 0.35, 2.2)),
      0.8 * strength
    );

    if (styleName === 'plasma') {
      this.particles?.emit('plasmaTrail', _position, {
        count: Math.floor(14 * strength),
        speed: [2, 8],
        size: 0.13,
        life: [0.25, 0.65]
      });
    } else if (styleName === 'lava' || styleName === 'warden') {
      this.particles?.burst('lavaSplash', _position, [0, 1, 0], Math.floor(28 * strength), 1.3);
    }

    this.lighting?.requestFlash(
      _position,
      data.color ?? (styleName === 'plasma' ? 0x39cfff : styleName === 'warden' ? 0xffd27a : 0xff5a18),
      EFFECT_TUNING.explosion.lightIntensity * strength,
      Math.max(7, blastRadius * 2.25),
      EFFECT_TUNING.explosion.lightDuration * clamp(strength, 0.75, 1.8)
    );

    if (hasNormal || _position.y < 0.5 || data.groundDecal) {
      this.decals?.add('scorch', _position, _normal, blastRadius * (styleName === 'warden' ? 0.65 : 0.36), undefined, data.roomId);
    }

    this.shake(EFFECT_TUNING.explosion.shake * clamp(strength, 0.2, 2.2), 0.28 + strength * 0.12);
    this.post?.setHit(EFFECT_TUNING.explosion.hitFlash * clamp(strength * 0.3, 0.08, 0.65));
    this.events?.emit(EVENTS.SOUND, {
      name: styleName === 'warden' ? 'wardenExplosion' : styleName === 'plasma' ? 'plasmaImpact' : 'explosion',
      position: _position.toArray(),
      power: strength,
      radius: blastRadius
    });

    if (strength > 1.2 || styleName === 'warden') {
      this.smokeColumns.push({
        position: _position.clone(),
        remaining: Math.min(2.5, 0.5 + strength * 0.55),
        timer: 0,
        power: strength,
        roomId: data.roomId
      });
      if (this.smokeColumns.length > 20) this.smokeColumns.shift();
    }
  }

  gore(position, normal = [0, 1, 0], amount = 1) {
    vector(position, _position);
    vector(normal, _normal);
    if (_normal.lengthSq() < 0.001) _normal.set(0, 1, 0);
    else _normal.normalize();
    const scale = clamp(amount, 0.2, 5);

    this.particles?.burst('bloodMist', _position, _normal, Math.floor(EFFECT_TUNING.gore.mist * scale * 1.2), 0.8 + scale * 0.22);
    this.particles?.burst('gore', _position, _normal, Math.floor(EFFECT_TUNING.gore.droplets * scale), 0.85 + scale * 0.25);

    for (let i = 0; i < Math.floor(EFFECT_TUNING.gore.chunks * scale); i++) {
      _offset.set(
        this.rng.range(-1, 1),
        this.rng.range(0.1, 1.2),
        this.rng.range(-1, 1)
      ).normalize().multiplyScalar(this.rng.range(2.5, 7.5) * Math.sqrt(scale));
      _offset.addScaledVector(_normal, this.rng.range(1, 4));
      this.particles?.createParticle?.('debris', _position, {
        velocity: _offset,
        color: [0.24, 0.003, 0.009],
        size: this.rng.range(0.075, 0.22) * Math.sqrt(scale),
        life: this.rng.range(1.3, 3.8)
      });
    }

    if (amount >= 0.5) {
      this.decals?.add('blood', _position, _normal, EFFECT_TUNING.gore.decalSize * Math.sqrt(scale));
    }
    this.events?.emit(EVENTS.SOUND, {
      name: amount > 1.5 ? 'goreHeavy' : 'gore',
      position: _position.toArray(),
      amount
    });
  }

  wallBurst(cue) {
    vector(cue.position, _position);
    vector(cue.normal || [-1, 0, 0], _normal);
    if (_normal.lengthSq() < 0.001) _normal.set(-1, 0, 0);
    else _normal.normalize();
    const power = cue.power ?? 1;
    const key = cue.id || `${_position.x.toFixed(1)}:${_position.y.toFixed(1)}:${_position.z.toFixed(1)}`;
    if (this.bursts.has(key)) return;
    this.bursts.add(key);

    this.particles?.burst('debris', _position, _normal, Math.floor(48 * power), 1.2 * power);
    this.particles?.burst('sparks', _position, _normal, Math.floor(42 * power), 0.85);
    this.particles?.emit('dust', _position, {
      count: Math.floor(24 * power),
      direction: _normal,
      spread: 0.64,
      speed: [2, 8],
      positionJitter: 0.75,
      size: 0.65,
      roomId: cue.roomId
    });
    this.particles?.emit('fireball', _position, {
      count: 9,
      direction: _normal,
      spread: 0.7,
      speed: [1, 4],
      size: 0.5
    });
    this.decals?.add('scorch', _position, _normal, 2.8 * power, undefined, cue.roomId);
    this.lighting?.requestFlash(_position, 0xff6428, 58 * power, 17, 0.65);
    this.shake(0.92 * power, 0.8);
    this.post?.setHit(0.24);
    this.events?.emit(EVENTS.SOUND, {
      name: 'wallBurst',
      position: _position.toArray(),
      power
    });
    this.smokeColumns.push({
      position: _position.clone(),
      normal: _normal.clone(),
      remaining: 2.2,
      timer: 0,
      power,
      roomId: cue.roomId
    });
  }

  shake(amount, duration = 0.3) {
    const value = clamp(amount, 0, EFFECT_TUNING.camera.maxShake);
    this.shakeAmount = Math.max(this.shakeAmount, value);
    this.trauma = Math.max(this.trauma, clamp(value, 0, 1));
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeRemaining = Math.max(this.shakeRemaining, duration);
    this.post?.setTrauma(this.trauma);
  }

  damageFlash(amount) {
    this.hitAmount = Math.max(this.hitAmount, clamp(amount, 0, 1.5));
    this.post?.setHit(amount);
  }

  requestSlowMotion(scale, duration) {
    this.slowMotion.active = true;
    this.slowMotion.scale = clamp(scale, 0.05, 1);
    this.slowMotion.duration = duration;
    this.slowMotion.remaining = Math.max(this.slowMotion.remaining, duration);
    this.post?.setSlowMotion(1);
    try {
      this.onSlowMotion?.(this.slowMotion.scale, duration);
    } catch (error) {
      console.error('Slow-motion callback failed', error);
    }
  }

  restoreCamera(camera = this.shakenCamera) {
    if (!camera || this.shakenCamera !== camera) return;
    camera.position.sub(this.appliedPosition);
    camera.rotation.x -= this.appliedRotation.x;
    camera.rotation.y -= this.appliedRotation.y;
    camera.rotation.z -= this.appliedRotation.z;
    camera.updateMatrixWorld();
    this.appliedPosition.set(0, 0, 0);
    this.appliedRotation.set(0, 0, 0);
  }

  applyCamera(camera, dt) {
    if (!camera) return;

    // Game restores the previous rendered shake before recomputing the base
    // camera. Never subtract that shake from a newly computed director/player
    // pose here; doing so caused positional drift and unexpected wall framing.
    this.shakenCamera = camera;
    this.appliedPosition.set(0, 0, 0);
    this.appliedRotation.set(0, 0, 0);

    if (this.shakeRemaining <= 0 || this.shakeAmount <= 0.0001) {
      camera.updateMatrixWorld();
      return;
    }

    const life = clamp(this.shakeRemaining / Math.max(this.shakeDuration, 0.001), 0, 1);
    const strength = this.shakeAmount * life * life;
    const time = this.time;
    const frequency = EFFECT_TUNING.camera.shakeFrequency;
    const noiseX = hashNoise(Math.floor(time * frequency), 3, 7);
    const noiseY = hashNoise(Math.floor(time * frequency), 11, 17);
    const noiseZ = hashNoise(Math.floor(time * frequency), 23, 29);
    const smoothX = Math.sin(time * frequency * 0.73) * 0.55 + noiseX * 0.45;
    const smoothY = Math.sin(time * frequency * 0.91 + 2) * 0.55 + noiseY * 0.45;
    const smoothZ = Math.sin(time * frequency * 0.57 + 4) * 0.55 + noiseZ * 0.45;

    camera.updateMatrixWorld();
    const elements = camera.matrixWorld.elements;
    _right.set(elements[0], elements[1], elements[2]).normalize();
    _up.set(elements[4], elements[5], elements[6]).normalize();
    const translation = EFFECT_TUNING.camera.positionalShake * strength;
    this.appliedPosition
      .addScaledVector(_right, smoothX * translation)
      .addScaledVector(_up, smoothY * translation)
      .addScaledVector(_right, smoothZ * translation * 0.35);

    const rotation = EFFECT_TUNING.camera.rotationalShake * strength;
    this.appliedRotation.set(
      smoothY * rotation,
      smoothX * rotation,
      smoothZ * rotation * 1.4,
      'XYZ'
    );

    camera.position.add(this.appliedPosition);
    camera.rotation.x += this.appliedRotation.x;
    camera.rotation.y += this.appliedRotation.y;
    camera.rotation.z += this.appliedRotation.z;
    camera.updateMatrixWorld();
  }

  update(dt, time) {
    this.time = time;
    this.shakeRemaining = Math.max(0, this.shakeRemaining - dt);
    if (this.shakeRemaining <= 0) {
      this.shakeAmount = 0;
      this.shakeDuration = 0;
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.65);
    this.hitAmount = Math.max(0, this.hitAmount - dt * 4);
    this.post?.setTrauma(this.trauma);

    if (this.slowMotion.active) {
      this.slowMotion.remaining -= dt;
      if (this.slowMotion.remaining <= 0) {
        this.slowMotion.active = false;
        this.slowMotion.scale = 1;
        this.slowMotion.remaining = 0;
        this.post?.setSlowMotion(0);
      }
    }

    for (let i = this.smokeColumns.length - 1; i >= 0; i--) {
      const column = this.smokeColumns[i];
      column.remaining -= dt;
      column.timer -= dt;
      if (column.remaining <= 0) {
        this.smokeColumns.splice(i, 1);
        continue;
      }
      if (column.timer <= 0) {
        column.timer = 0.07;
        this.particles?.emit('smoke', column.position, {
          count: 1,
          direction: column.normal || [0, 1, 0],
          spread: 0.7,
          speed: [0.7, 2.4],
          positionJitter: 0.4 * column.power,
          size: 0.4 * column.power,
          roomId: column.roomId
        });
        if (this.rng.chance(0.4)) {
          this.particles?.emit('embers', column.position, {
            count: 1,
            speed: [0.6, 2.2],
            roomId: column.roomId
          });
        }
      }
    }
  }

  reset() {
    this.restoreCamera();
    this.shakenCamera = null;
    this.appliedPosition.set(0, 0, 0);
    this.appliedRotation.set(0, 0, 0);
    this.trauma = 0;
    this.shakeAmount = 0;
    this.shakeDuration = 0;
    this.shakeRemaining = 0;
    this.hitAmount = 0;
    this.smokeColumns.length = 0;
    this.bursts.clear();
    this.slowMotion.active = false;
    this.slowMotion.scale = 1;
    this.slowMotion.remaining = 0;
    this.post?.setTrauma(0);
    this.post?.setHit(0);
    this.post?.setSlowMotion(0);
    this.post?.setExitFade?.(0);
  }

  dispose() {
    for (const unsubscribe of this.subscriptions) unsubscribe?.();
    this.subscriptions.length = 0;
    this.smokeColumns.length = 0;
    this.bursts.clear();
  }
}