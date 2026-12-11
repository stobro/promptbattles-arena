import * as THREE from 'three';
import { EFFECT_TUNING, RENDER_TUNING } from '../data/tuning.js';
import { RNG, clamp, lerp, TAU } from '../core/math.js';

const _position = new THREE.Vector3();
const _velocity = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _quaternion = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();

export const PARTICLE_PRESETS = Object.freeze({
  sparks: {
    count: 12, life: [0.25, 0.85], size: [0.025, 0.065], speed: [4, 15],
    color: [5.5, 1.65, 0.25], endColor: [1.3, 0.08, 0.005], gravity: 15,
    drag: 1.1, blend: 'additive', shape: 1, stretch: 5.5, bounce: 0.28
  },
  smoke: {
    count: 5, life: [1.4, 2.8], size: [0.35, 0.8], endSize: 3.2,
    speed: [0.3, 1.4], color: [0.12, 0.105, 0.1], endColor: [0.025, 0.022, 0.025],
    alpha: 0.55, gravity: -0.35, drag: 0.7, blend: 'alpha', shape: 0
  },
  steam: {
    count: 3, life: [1.1, 2.1], size: [0.18, 0.42], endSize: 2.2,
    speed: [1.2, 3], color: [0.48, 0.57, 0.62], endColor: [0.18, 0.22, 0.25],
    alpha: 0.32, gravity: -0.8, drag: 1.1, blend: 'alpha', shape: 0
  },
  embers: {
    count: 4, life: [2.2, 5.5], size: [0.018, 0.055], speed: [0.3, 1.5],
    color: [3.5, 0.62, 0.055], endColor: [0.65, 0.025, 0.001], gravity: -0.45,
    drag: 0.2, blend: 'additive', shape: 2
  },
  bloodMist: {
    count: 12, life: [0.45, 1.15], size: [0.12, 0.36], endSize: 1.8,
    speed: [1, 5], color: [0.29, 0.002, 0.008], endColor: [0.075, 0, 0.002],
    alpha: 0.62, gravity: 2.5, drag: 2.2, blend: 'alpha', shape: 3
  },
  gore: {
    count: 14, life: [0.8, 2.2], size: [0.035, 0.12], speed: [3, 10],
    color: [0.34, 0.003, 0.012], endColor: [0.09, 0, 0.003], gravity: 19,
    drag: 0.45, blend: 'alpha', shape: 3, bounce: 0.18
  },
  debris: {
    count: 10, life: [1.6, 4], size: [0.05, 0.22], speed: [3, 12],
    color: [0.13, 0.105, 0.09], gravity: 23, drag: 0.3, solid: 'debris', bounce: 0.34
  },
  lavaSplash: {
    count: 12, life: [0.5, 1.35], size: [0.035, 0.12], speed: [3, 10],
    color: [6, 1.1, 0.035], endColor: [1.5, 0.06, 0.001], gravity: 17,
    drag: 0.45, blend: 'additive', shape: 2, stretch: 2.5, bounce: 0.1
  },
  fireball: {
    count: 8, life: [0.3, 0.72], size: [0.25, 0.65], endSize: 2.1,
    speed: [0.5, 4], color: [5.5, 1.15, 0.045], endColor: [1.1, 0.035, 0.001],
    alpha: 0.82, gravity: -1.8, drag: 2.4, blend: 'additive', shape: 4
  },
  plasmaTrail: {
    count: 1, life: [0.12, 0.3], size: [0.07, 0.15], speed: [0.1, 0.7],
    color: [0.25, 3.8, 6], endColor: [0.02, 0.35, 1.2], gravity: 0,
    drag: 4, blend: 'additive', shape: 2
  },
  rocketTrail: {
    count: 2, life: [0.45, 0.9], size: [0.12, 0.26], endSize: 2.8,
    speed: [0.2, 1], color: [0.25, 0.21, 0.18], endColor: [0.035, 0.03, 0.03],
    alpha: 0.55, gravity: -0.6, drag: 1.4, blend: 'alpha', shape: 0
  },
  dust: {
    count: 8, life: [1, 2.5], size: [0.25, 0.65], endSize: 2.5,
    speed: [0.8, 3], color: [0.24, 0.19, 0.15], endColor: [0.06, 0.045, 0.04],
    alpha: 0.5, gravity: 1.2, drag: 1.3, blend: 'alpha', shape: 0
  },
  shell: {
    count: 1, life: [5, 7], size: [1, 1], speed: [0, 0],
    color: [0.65, 0.38, 0.09], gravity: 18, drag: 0.15, solid: 'shell', bounce: 0.42
  }
});

const ALIASES = Object.freeze({
  spark: 'sparks',
  ember: 'embers',
  blood: 'bloodMist',
  bloodmist: 'bloodMist',
  goreDroplets: 'gore',
  goreChunk: 'debris',
  lava: 'lavaSplash',
  fire: 'fireball',
  explosionFire: 'fireball',
  plasma: 'plasmaTrail',
  rocketSmoke: 'rocketTrail',
  shells: 'shell'
});

function vector(value, target, fallbackY = 0) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] ?? fallbackY, value[2] || 0);
  }
  if (value && typeof value === 'object') {
    return target.set(value.x || 0, value.y ?? fallbackY, value.z || 0);
  }
  return target.set(0, fallbackY, 0);
}

function colorComponents(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return [value[0] ?? fallback[0], value[1] ?? fallback[1], value[2] ?? fallback[2]];
  }
  _color.set(value);
  return [_color.r, _color.g, _color.b];
}

function presetFor(type) {
  const name = PARTICLE_PRESETS[type] ? type : ALIASES[type] || 'sparks';
  return { name, preset: PARTICLE_PRESETS[name] };
}

const particleVertexShader = /* glsl */`
  attribute vec3 aOffset;
  attribute vec2 aScale;
  attribute vec3 aColor;
  attribute vec4 aData;
  uniform vec3 uCameraRight;
  uniform vec3 uCameraUp;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vData;
  varying float vFogDepth;

  void main() {
    vUv = uv;
    vColor = aColor;
    vData = aData;
    float c = cos(aData.y);
    float s = sin(aData.y);
    vec2 corner = mat2(c, -s, s, c) * position.xy;
    vec3 world = aOffset
      + uCameraRight * corner.x * aScale.x
      + uCameraUp * corner.y * aScale.y;
    vec4 viewPosition = viewMatrix * vec4(world, 1.0);
    vFogDepth = -viewPosition.z;
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const particleFragmentShader = /* glsl */`
  uniform float uTime;
  uniform float uFogDensity;
  uniform vec3 uFogColor;
  uniform float uAdditive;
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vData;
  varying float vFogDepth;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float radius = length(p);
    float angle = atan(p.y, p.x);
    float seed = vData.w;
    float shape = vData.z;
    float alpha = 0.0;
    float luminance = 1.0;

    if (shape < 0.5) {
      float turbulence = hash21(floor((p + seed) * 7.0) + seed) * 0.2;
      turbulence += sin(angle * 5.0 + seed * 17.0 + radius * 9.0) * 0.08;
      alpha = smoothstep(1.0, 0.12, radius + turbulence);
      alpha *= 0.72 + hash21(vUv * 12.0 + seed) * 0.28;
    } else if (shape < 1.5) {
      float line = smoothstep(1.0, 0.0, abs(p.x) * 2.5 + abs(p.y) * 0.22);
      alpha = line * smoothstep(1.0, 0.25, abs(p.y));
      luminance = 1.0 + pow(line, 5.0) * 2.5;
    } else if (shape < 2.5) {
      alpha = smoothstep(1.0, 0.05, radius);
      luminance = 1.0 + pow(max(0.0, 1.0 - radius), 5.0) * 3.0;
    } else if (shape < 3.5) {
      float ragged = sin(angle * 7.0 + seed * 20.0) * 0.12
        + sin(angle * 13.0 - seed * 8.0) * 0.06;
      alpha = smoothstep(0.95 + ragged, 0.15, radius);
      alpha *= 0.75 + hash21(vUv * 19.0 + seed) * 0.25;
    } else {
      float swirl = sin(angle * 6.0 - uTime * 11.0 + radius * 15.0 + seed * 9.0);
      float edge = 0.88 + swirl * 0.13;
      alpha = smoothstep(edge, 0.05, radius);
      luminance = 1.15 + pow(max(0.0, 1.0 - radius), 3.0) * 2.4 + swirl * 0.15;
    }

    alpha *= vData.x;
    if (alpha < 0.004) discard;
    float fogFactor = exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    vec3 color = vColor * luminance;
    if (uAdditive > 0.5) {
      color *= fogFactor;
    } else {
      color = mix(uFogColor, color, fogFactor);
    }
    gl_FragColor = vec4(color, alpha);
  }
`;

class BillboardPool {
  constructor(scene, capacity, additive) {
    this.capacity = capacity;
    this.additive = additive;
    const base = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(base.index);
    geometry.setAttribute('position', base.attributes.position);
    geometry.setAttribute('uv', base.attributes.uv);

    this.offset = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.scale = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    this.color = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    for (const attribute of [this.offset, this.scale, this.color, this.data]) {
      attribute.setUsage(THREE.DynamicDrawUsage);
    }
    geometry.setAttribute('aOffset', this.offset);
    geometry.setAttribute('aScale', this.scale);
    geometry.setAttribute('aColor', this.color);
    geometry.setAttribute('aData', this.data);
    geometry.instanceCount = 0;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCameraRight: { value: new THREE.Vector3(1, 0, 0) },
        uCameraUp: { value: new THREE.Vector3(0, 1, 0) },
        uFogDensity: { value: RENDER_TUNING.fogDensity },
        uFogColor: { value: new THREE.Color(RENDER_TUNING.fogColor) },
        uAdditive: { value: additive ? 1 : 0 }
      },
      vertexShader: particleVertexShader,
      fragmentShader: particleFragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 5 : 3;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);
    base.dispose();
  }

  updateCamera(camera) {
    const e = camera.matrixWorld.elements;
    this.material.uniforms.uCameraRight.value.set(e[0], e[1], e[2]).normalize();
    this.material.uniforms.uCameraUp.value.set(e[4], e[5], e[6]).normalize();
  }

  write(index, particle, time) {
    const t = particle.ambient ? (Math.sin(time * 2 + particle.seed * 20) * 0.5 + 0.5) : clamp(particle.age / particle.life, 0, 1);
    const fade = particle.ambient ? 0.45 + Math.sin(time * 3.1 + particle.seed * 40) * 0.25 : Math.pow(1 - t, particle.fadePower);
    const size = lerp(particle.size, particle.endSize, t);
    const offsetIndex = index * 3;
    const scaleIndex = index * 2;
    const dataIndex = index * 4;

    this.offset.array[offsetIndex] = particle.position.x;
    this.offset.array[offsetIndex + 1] = particle.position.y;
    this.offset.array[offsetIndex + 2] = particle.position.z;
    const stretch = 1 + particle.stretch * clamp(particle.velocity.length() / 14, 0, 1);
    this.scale.array[scaleIndex] = size * (particle.shape === 1 ? 0.42 : 1);
    this.scale.array[scaleIndex + 1] = size * stretch;
    this.color.array[offsetIndex] = lerp(particle.color[0], particle.endColor[0], t);
    this.color.array[offsetIndex + 1] = lerp(particle.color[1], particle.endColor[1], t);
    this.color.array[offsetIndex + 2] = lerp(particle.color[2], particle.endColor[2], t);
    this.data.array[dataIndex] = particle.alpha * fade;
    this.data.array[dataIndex + 1] = particle.rotation;
    this.data.array[dataIndex + 2] = particle.shape;
    this.data.array[dataIndex + 3] = particle.seed;
  }

  commit(count, time) {
    this.mesh.geometry.instanceCount = Math.min(count, this.capacity);
    this.material.uniforms.uTime.value = time;
    for (const attribute of [this.offset, this.scale, this.color, this.data]) {
      attribute.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

function makeSolidPool(scene, geometry, material, capacity) {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

export class ParticleSystem {
  constructor(scene, camera, materials) {
    this.scene = scene;
    this.camera = camera;
    this.materials = materials;
    this.rng = new RNG(0xe8be125);
    this.maxParticles = EFFECT_TUNING.maxParticles;
    this.particles = [];
    this.emitters = [];
    this.emitterAccumulator = new Map();
    this.ambientCount = EFFECT_TUNING.emberCount;
    this.ambientInitialized = false;
    this.time = 0;

    this.additivePool = new BillboardPool(scene, Math.floor(this.maxParticles * 0.7), true);
    this.alphaPool = new BillboardPool(scene, Math.floor(this.maxParticles * 0.45), false);

    const debrisMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.12
    });
    const shellMaterial = materials?.brass?.clone() || new THREE.MeshStandardMaterial({
      color: 0xb78335,
      roughness: 0.32,
      metalness: 0.95
    });
    shellMaterial.color.set(0xffffff);

    this.debrisMesh = makeSolidPool(scene, new THREE.DodecahedronGeometry(0.1, 0), debrisMaterial, 512);
    this.shellMesh = makeSolidPool(scene, new THREE.CylinderGeometry(0.026, 0.026, 0.115, 8), shellMaterial, 192);
    this.reset();
  }

  setEmitters(emitters) {
    this.emitters = emitters || [];
    this.emitterAccumulator.clear();
  }

  createParticle(type, position, options = {}, burstNormal = null, burstPower = null) {
    const { name, preset } = presetFor(type);
    const rng = this.rng;
    const p = {
      type: name,
      position: vector(position, new THREE.Vector3()),
      velocity: new THREE.Vector3(),
      age: 0,
      life: rng.range(preset.life[0], preset.life[1]),
      size: options.size ?? rng.range(preset.size[0], preset.size[1]),
      endSize: options.endSize ?? (preset.endSize ? preset.endSize * rng.range(0.75, 1.25) : rng.range(preset.size[0], preset.size[1])),
      color: colorComponents(options.color, preset.color),
      endColor: colorComponents(options.endColor, preset.endColor || preset.color),
      alpha: options.alpha ?? preset.alpha ?? 1,
      gravity: options.gravity ?? preset.gravity ?? 0,
      drag: options.drag ?? preset.drag ?? 0,
      shape: options.shape ?? preset.shape ?? 0,
      blend: options.blend || preset.blend || 'alpha',
      solid: options.solid || preset.solid || null,
      bounce: options.bounce ?? preset.bounce ?? 0,
      fadePower: options.fadePower ?? (preset.shape === 0 ? 1.25 : 0.72),
      rotation: rng.range(0, TAU),
      spin: options.spin ?? rng.range(-5, 5),
      stretch: options.stretch ?? preset.stretch ?? 0,
      seed: rng.next(),
      ambient: false,
      rotation3: new THREE.Vector3(rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU)),
      angularVelocity: new THREE.Vector3(rng.range(-9, 9), rng.range(-9, 9), rng.range(-9, 9))
    };

    p.endSize = options.endSize ?? (preset.endSize ? p.size * preset.endSize : p.size * rng.range(0.7, 1.3));
    p.position.x += rng.range(-1, 1) * (options.positionJitter || 0);
    p.position.y += rng.range(-1, 1) * (options.positionJitter || 0);
    p.position.z += rng.range(-1, 1) * (options.positionJitter || 0);

    if (options.velocity !== undefined) {
      p.velocity.copy(vector(options.velocity, _velocity));
    } else {
      if (burstNormal) _normal.copy(burstNormal);
      else if (options.direction) vector(options.direction, _normal).normalize();
      else _normal.set(0, 1, 0);

      const z = rng.range(-1, 1);
      const angle = rng.range(0, TAU);
      const radial = Math.sqrt(Math.max(0, 1 - z * z));
      _direction.set(Math.cos(angle) * radial, z, Math.sin(angle) * radial);
      const spread = options.spread ?? (burstNormal ? 0.75 : 1);
      _direction.lerp(_normal, 1 - spread).normalize();
      if (_direction.lengthSq() < 0.01) _direction.set(0, 1, 0);

      const speeds = options.speed || preset.speed;
      const speed = Array.isArray(speeds) ? rng.range(speeds[0], speeds[1]) : speeds;
      p.velocity.copy(_direction).multiplyScalar((speed ?? 1) * (burstPower ?? options.power ?? 1));
      if (preset.blend === 'alpha' && (name === 'smoke' || name === 'steam' || name === 'rocketTrail')) {
        p.velocity.y += 0.65;
      }
    }

    if (options.life !== undefined) p.life = Array.isArray(options.life) ? rng.range(options.life[0], options.life[1]) : options.life;
    if (options.roomId) p.roomId = options.roomId;
    this.pushParticle(p);
    return p;
  }

  pushParticle(particle) {
    if (this.particles.length >= this.maxParticles) {
      let oldest = 0;
      let oldestRatio = -1;
      const samples = Math.min(32, this.particles.length);
      for (let i = 0; i < samples; i++) {
        const index = this.rng.int(0, this.particles.length - 1);
        const candidate = this.particles[index];
        if (candidate.ambient) continue;
        const ratio = candidate.age / candidate.life;
        if (ratio > oldestRatio) {
          oldestRatio = ratio;
          oldest = index;
        }
      }
      this.particles[oldest] = this.particles[this.particles.length - 1];
      this.particles.pop();
    }
    this.particles.push(particle);
  }

  emit(type, position, options = {}) {
    const { preset } = presetFor(type);
    const count = Math.max(1, Math.floor(options.count ?? preset.count ?? 1));
    for (let i = 0; i < count; i++) this.createParticle(type, position, options);
    return count;
  }

  burst(type, position, normal = [0, 1, 0], count = null, power = 1) {
    const { preset } = presetFor(type);
    vector(normal || [0, 1, 0], _normal);
    if (_normal.lengthSq() < 0.001) _normal.set(0, 1, 0);
    else _normal.normalize();
    const total = Math.max(1, Math.floor(count ?? preset.count ?? 1));
    for (let i = 0; i < total; i++) {
      this.createParticle(type, position, { power }, _normal, power);
    }
    return total;
  }

  spawnShell(position, velocity) {
    const shellVelocity = velocity || [
      this.rng.range(1.8, 3.8),
      this.rng.range(2.2, 4.5),
      this.rng.range(-1.2, 1.2)
    ];
    return this.createParticle('shell', position, {
      velocity: shellVelocity,
      life: EFFECT_TUNING.shellLifetime,
      spin: this.rng.range(-16, 16)
    });
  }

  spawnAmbient() {
    for (let i = 0; i < this.ambientCount; i++) {
      const p = this.createParticle('embers', [0, 0, 0], {
        count: 1,
        life: 1000,
        size: this.rng.range(0.015, 0.045),
        speed: [0.15, 0.65],
        direction: [0, 1, 0]
      });
      p.ambient = true;
      p.position.set(this.rng.range(-32, 32), this.rng.range(-3, 22), this.rng.range(-32, 32));
    }
  }

  resetAmbientAround(camera) {
    const centre = camera?.position || _position.set(0, 1.6, 30);
    for (const p of this.particles) {
      if (!p.ambient) continue;
      p.position.set(
        centre.x + this.rng.range(-30, 30),
        Math.max(0.2, centre.y + this.rng.range(-4, 18)),
        centre.z + this.rng.range(-30, 30)
      );
    }
    this.ambientInitialized = true;
  }

  updateAmbient(p, dt, time, camera) {
    p.position.y += (0.32 + p.seed * 0.55) * dt;
    p.position.x += Math.sin(time * 0.42 + p.seed * 31) * dt * 0.3;
    p.position.z += Math.cos(time * 0.37 + p.seed * 19) * dt * 0.22;
    p.rotation += p.spin * dt * 0.15;
    p.age = 0;

    const centre = camera.position;
    const range = 32;
    if (p.position.x < centre.x - range) p.position.x += range * 2;
    if (p.position.x > centre.x + range) p.position.x -= range * 2;
    if (p.position.z < centre.z - range) p.position.z += range * 2;
    if (p.position.z > centre.z + range) p.position.z -= range * 2;
    if (p.position.y > centre.y + 20) p.position.y = Math.max(0.15, centre.y - 5);
    if (p.position.y < -2) p.position.y = centre.y + 16;
  }

  updateEmitters(dt, camera) {
    for (let i = 0; i < this.emitters.length; i++) {
      const emitter = this.emitters[i];
      if (emitter.enabled === false || !emitter.position) continue;
      if (camera.position.distanceToSquared(emitter.position) > 75 * 75) continue;
      const key = emitter.id || i;
      let accumulator = (this.emitterAccumulator.get(key) || 0) + dt * (emitter.rate || 1);
      while (accumulator >= 1) {
        accumulator -= 1;
        this.emit(emitter.type || 'steam', emitter.position, {
          direction: emitter.direction || [0, 1, 0],
          spread: 0.35,
          count: 1,
          roomId: emitter.roomId,
          positionJitter: 0.08
        });
      }
      this.emitterAccumulator.set(key, accumulator);
    }
  }

  update(dt, time, camera = this.camera) {
    this.time = time;
    this.camera = camera;
    if (!this.ambientInitialized) this.resetAmbientAround(camera);
    this.updateEmitters(dt, camera);

    let debrisCount = 0;
    let shellCount = 0;
    let additiveCount = 0;
    let alphaCount = 0;

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (p.ambient) {
        this.updateAmbient(p, dt, time, camera);
      } else {
        p.age += dt;
        if (p.age >= p.life) {
          this.particles[i] = this.particles[this.particles.length - 1];
          this.particles.pop();
          continue;
        }

        const damping = Math.exp(-p.drag * dt);
        p.velocity.multiplyScalar(damping);
        p.velocity.y -= p.gravity * dt;
        p.position.addScaledVector(p.velocity, dt);
        p.rotation += p.spin * dt;
        p.rotation3.addScaledVector(p.angularVelocity, dt);

        if (p.solid && p.position.y < 0.055 && p.velocity.y < 0) {
          p.position.y = 0.055;
          p.velocity.y *= -p.bounce;
          p.velocity.x *= 0.72;
          p.velocity.z *= 0.72;
          p.angularVelocity.multiplyScalar(0.72);
          if (Math.abs(p.velocity.y) < 0.3) p.velocity.y = 0;
        }
      }

      if (p.solid === 'debris') {
        if (debrisCount >= this.debrisMesh.instanceMatrix.count) continue;
        _euler.set(p.rotation3.x, p.rotation3.y, p.rotation3.z);
        _quaternion.setFromEuler(_euler);
        _scale.setScalar(p.size);
        if (p.type === 'gore') _scale.set(p.size * 1.5, p.size * 0.65, p.size);
        _matrix.compose(p.position, _quaternion, _scale);
        this.debrisMesh.setMatrixAt(debrisCount, _matrix);
        _color.setRGB(p.color[0], p.color[1], p.color[2]);
        this.debrisMesh.setColorAt(debrisCount, _color);
        debrisCount++;
      } else if (p.solid === 'shell') {
        if (shellCount >= this.shellMesh.instanceMatrix.count) continue;
        _euler.set(p.rotation3.x, p.rotation3.y, p.rotation3.z);
        _quaternion.setFromEuler(_euler);
        _scale.set(1, 1, 1);
        _matrix.compose(p.position, _quaternion, _scale);
        this.shellMesh.setMatrixAt(shellCount, _matrix);
        _color.setRGB(p.color[0], p.color[1], p.color[2]);
        this.shellMesh.setColorAt(shellCount, _color);
        shellCount++;
      } else if (p.blend === 'additive') {
        if (additiveCount < this.additivePool.capacity) {
          this.additivePool.write(additiveCount++, p, time);
        }
      } else if (alphaCount < this.alphaPool.capacity) {
        this.alphaPool.write(alphaCount++, p, time);
      }
    }

    this.debrisMesh.count = debrisCount;
    this.shellMesh.count = shellCount;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.shellMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    if (this.shellMesh.instanceColor) this.shellMesh.instanceColor.needsUpdate = true;

    this.additivePool.updateCamera(camera);
    this.alphaPool.updateCamera(camera);
    this.additivePool.commit(additiveCount, time);
    this.alphaPool.commit(alphaCount, time);
  }

  reset() {
    this.particles.length = 0;
    this.emitterAccumulator.clear();
    this.ambientInitialized = false;
    this.additivePool.mesh.geometry.instanceCount = 0;
    this.alphaPool.mesh.geometry.instanceCount = 0;
    this.debrisMesh.count = 0;
    this.shellMesh.count = 0;
    this.spawnAmbient();
  }

  dispose() {
    this.additivePool.dispose();
    this.alphaPool.dispose();
    for (const mesh of [this.debrisMesh, this.shellMesh]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.particles.length = 0;
    this.emitters.length = 0;
  }
}