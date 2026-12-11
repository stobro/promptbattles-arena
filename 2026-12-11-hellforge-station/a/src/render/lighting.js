import * as THREE from 'three';
import { RENDER_TUNING, EFFECT_TUNING } from '../data/tuning.js';
import { clamp, hashNoise } from '../core/math.js';

const _position = new THREE.Vector3();
const _cameraPosition = new THREE.Vector3();
const _color = new THREE.Color();

function copyPosition(value, target) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  return target.set(0, 0, 0);
}

/** Permanent station lights plus a bounded pool of transient combat lights. */
export class LightingRig {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'hellforge_lighting';
    scene.add(this.group);

    this.permanent = [];
    this.byId = new Map();
    this.keysByRoom = new Map();
    this.flashes = [];
    this.projectiles = new Map();
    this.pool = [];
    this.flickers = new Map();
    this.activeArena = 'corridor';
    this.level = null;
    this.time = 0;

    this.hemisphere = new THREE.HemisphereLight(0x8a9eb5, 0x240905, 0.72);
    this.hemisphere.name = 'station_ambient_fill';
    this.group.add(this.hemisphere);

    this.infernalFill = new THREE.DirectionalLight(0xff6b35, 0.55);
    this.infernalFill.name = 'breach_sky_direction';
    this.infernalFill.position.set(-35, 55, -105);
    this.infernalFill.target.position.set(0, 0, -88);
    this.group.add(this.infernalFill, this.infernalFill.target);

    const poolSize = EFFECT_TUNING.maxDynamicLights || RENDER_TUNING.maxDynamicLights || 20;
    for (let i = 0; i < poolSize; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 10, 2);
      light.name = `transient_light_${i}`;
      light.visible = false;
      light.castShadow = false;
      this.group.add(light);
      this.pool.push({ light, token: null });
    }

    this.exitLight = new THREE.PointLight(0xfff1cf, 0, 52, 1.65);
    this.exitLight.name = 'next_level_blinding_light';
    this.exitLight.position.set(0, 4.5, -106.5);
    this.exitLight.visible = false;
    this.group.add(this.exitLight);
    this.exitTarget = 0;
    this.exitIntensity = 1;
  }

  build(level) {
    this.level = level;
    for (const record of this.permanent) {
      record.light.removeFromParent();
      record.light.shadow?.dispose();
    }
    this.permanent.length = 0;
    this.byId.clear();
    this.keysByRoom.clear();

    const definitions = level?.lights || level?.data?.lights || [];
    definitions.forEach((spec, index) => {
      const color = new THREE.Color(spec.color ?? 0xffffff);
      const intensity = (spec.intensity ?? 1) * 9;
      const light = new THREE.PointLight(
        color,
        intensity,
        spec.distance ?? 18,
        spec.kind === 'lava' ? 1.72 : 2
      );
      light.name = spec.id || `station_light_${index}`;
      copyPosition(spec.position, light.position);
      light.castShadow = Boolean(spec.shadow);
      light.shadow.mapSize.set(RENDER_TUNING.shadowMapSize, RENDER_TUNING.shadowMapSize);
      light.shadow.camera.near = 0.18;
      light.shadow.camera.far = Math.max(8, spec.distance ?? RENDER_TUNING.shadowCameraSize);
      light.shadow.bias = RENDER_TUNING.shadowBias;
      light.shadow.normalBias = RENDER_TUNING.shadowNormalBias;
      light.shadow.radius = 2;

      const record = {
        spec,
        light,
        index,
        baseColor: color.clone(),
        baseIntensity: intensity,
        currentIntensity: intensity,
        phase: hashNoise(index, 17, 3) * 20,
        roomId: spec.roomId || 'corridor'
      };
      this.group.add(light);
      this.permanent.push(record);
      this.byId.set(light.name, record);
      if (spec.shadow) {
        if (!this.keysByRoom.has(record.roomId)) this.keysByRoom.set(record.roomId, []);
        this.keysByRoom.get(record.roomId).push(record);
      }
    });

    this.setArena(this.activeArena);
    return this;
  }

  requestFlash(position, color = 0xff7a32, intensity = 20, radius = 12, duration = 0.12) {
    const flash = {
      position: copyPosition(position, new THREE.Vector3()),
      color: new THREE.Color(color),
      intensity: clamp(intensity, 0, 180),
      radius: Math.max(0.1, radius),
      duration: Math.max(0.016, duration),
      age: 0,
      priority: intensity * Math.max(0.05, duration),
      projectile: false
    };
    this.flashes.push(flash);
    if (this.flashes.length > 72) {
      let weakest = 0;
      for (let i = 1; i < this.flashes.length; i++) {
        if (this.flashes[i].priority < this.flashes[weakest].priority) weakest = i;
      }
      this.flashes.splice(weakest, 1);
    }
    return flash;
  }

  attachProjectile(id, object, color = 0x55ccff) {
    this.projectiles.set(id, {
      id,
      object,
      color: new THREE.Color(color),
      position: new THREE.Vector3(),
      radius: RENDER_TUNING.projectileLightDistance,
      intensity: 3.2,
      priority: 90,
      projectile: true
    });
  }

  detachProjectile(id) {
    this.projectiles.delete(id);
  }

  setFlicker(roomId, strength = 1, duration = 1) {
    this.flickers.set(roomId, {
      strength: Math.max(this.flickers.get(roomId)?.strength || 0, strength),
      remaining: Math.max(this.flickers.get(roomId)?.remaining || 0, duration),
      duration: Math.max(0.01, duration)
    });
  }

  setExitLight(active, intensity = 1, position = null) {
    this.exitTarget = active ? intensity : 0;
    this.exitIntensity = intensity;
    if (position) copyPosition(position, this.exitLight.position);
  }

  setArena(id) {
    this.activeArena = id || 'corridor';
    for (const record of this.permanent) {
      if (!record.spec.shadow) continue;
      record.light.castShadow = record.roomId === this.activeArena;
    }
    this.infernalFill.intensity = this.activeArena === 'breach' ? 1.35 : 0.34;
    this.hemisphere.intensity = this.activeArena === 'corridor' ? 0.82 : 0.62;
  }

  update(dt, time, camera) {
    this.time = time;
    if (camera) camera.getWorldPosition(_cameraPosition);
    else _cameraPosition.set(0, 0, 0);

    for (const [roomId, flicker] of this.flickers) {
      flicker.remaining -= dt;
      if (flicker.remaining <= 0) this.flickers.delete(roomId);
    }

    for (const record of this.permanent) {
      const { spec, light } = record;
      const kind = spec.kind || 'fixture';
      let multiplier = 1;
      const slowPulse = Math.sin(time * 2.1 + record.phase);

      if (kind === 'lava') {
        multiplier = 0.84 + slowPulse * 0.09 + Math.sin(time * 7.3 + record.phase) * 0.045;
      } else if (kind === 'reactor' || kind === 'machinery') {
        const amount = spec.pulse ?? 0.25;
        multiplier = 1 - amount * 0.5 + slowPulse * amount * 0.5;
      } else if (kind === 'emergency') {
        multiplier = 0.72 + Math.pow(0.5 + 0.5 * Math.sin(time * 4.4 + record.phase), 3) * 0.48;
      } else if (kind === 'sky') {
        multiplier = 0.92 + Math.sin(time * 0.73) * 0.08;
      }

      let flickerAmount = spec.flicker ?? (kind === 'fixture' ? RENDER_TUNING.corridorFlicker * 0.08 : 0);
      const forced = this.flickers.get(record.roomId);
      if (forced) flickerAmount += forced.strength;
      if (flickerAmount > 0) {
        const frame = Math.floor(time * 27 + record.index * 11);
        const noise = hashNoise(frame, record.index, 9);
        const dropout = noise > 0.72 - flickerAmount * 0.4 ? 0.08 : 1;
        multiplier *= (1 + noise * flickerAmount * 0.24) * dropout;
      }

      const roomScale = record.roomId === this.activeArena
        ? 1
        : this.activeArena === 'corridor' && record.roomId === 'reactor'
          ? 0.6
          : 0.42;
      const target = record.baseIntensity * multiplier * roomScale;
      record.currentIntensity += (target - record.currentIntensity) * (1 - Math.exp(-18 * dt));
      light.intensity = record.currentIntensity;
      if (kind === 'lava') {
        light.color.copy(record.baseColor).offsetHSL(0, 0, Math.sin(time * 3 + record.phase) * 0.025);
      }
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const flash = this.flashes[i];
      flash.age += dt;
      if (flash.age >= flash.duration) this.flashes.splice(i, 1);
    }

    const candidates = [];
    for (const flash of this.flashes) {
      const life = 1 - flash.age / flash.duration;
      flash.score = flash.priority * (0.3 + life) /
        (1 + flash.position.distanceToSquared(_cameraPosition) * 0.0015);
      candidates.push(flash);
    }
    for (const projectile of this.projectiles.values()) {
      if (!projectile.object) continue;
      if (projectile.object.isObject3D) projectile.object.getWorldPosition(projectile.position);
      else copyPosition(projectile.object.position || projectile.object, projectile.position);
      projectile.score = projectile.priority /
        (1 + projectile.position.distanceToSquared(_cameraPosition) * 0.0005);
      candidates.push(projectile);
    }
    candidates.sort((a, b) => b.score - a.score);

    for (let i = 0; i < this.pool.length; i++) {
      const slot = this.pool[i];
      const source = candidates[i];
      if (!source) {
        slot.light.visible = false;
        slot.light.intensity = 0;
        slot.token = null;
        continue;
      }

      const light = slot.light;
      light.visible = true;
      light.position.copy(source.position);
      light.color.copy(source.color);
      light.distance = source.radius;
      if (source.projectile) {
        light.intensity = source.intensity * 2.4 * (0.9 + Math.sin(time * 29 + i) * 0.1);
      } else {
        const t = clamp(source.age / source.duration, 0, 1);
        const envelope = Math.pow(1 - t, 1.65) * (0.82 + Math.sin(t * 31) * 0.18);
        light.intensity = source.intensity * 2.4 * Math.max(0, envelope);
      }
      slot.token = source;
    }

    const exitTargetIntensity = this.exitTarget * 145;
    this.exitLight.intensity += (exitTargetIntensity - this.exitLight.intensity) *
      (1 - Math.exp(-7 * dt));
    this.exitLight.visible = this.exitLight.intensity > 0.01;
    if (this.exitLight.visible) {
      this.exitLight.intensity *= 0.97 + Math.sin(time * 19) * 0.03;
      _color.setHSL(0.105, 0.36, 0.88);
      this.exitLight.color.lerp(_color, 0.08);
    }
  }
}