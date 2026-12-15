import * as THREE from 'three';

import {
  TAU, clamp, saturate, lerp, smooth,
  createRandom, hash32, noise2
} from '../core/math.js';

import { GAME, POOLS } from '../data/game.js';

const V3 = THREE.Vector3;
const C = THREE.Color;
const Q = THREE.Quaternion;
const M4 = THREE.Matrix4;

const DEFAULT_SEED = 0xa9170419;
const ATLAS_COLUMNS = 4;
const ATLAS_ROWS = 2;

export const PARTICLE_STYLES = Object.freeze({
  spark: {
    sprite: 1,
    color: 0xffd47e,
    endColor: 0xff4c16,
    life: [0.19, 0.67],
    size: [0.013, 0.039],
    speed: [1.79, 8.31],
    drag: 2.17,
    stretch: 0.037,
    growth: -0.71,
    intensity: 4.73,
    turbulence: 0.013,
    spin: 0,
    additive: true
  },

  ember: {
    sprite: 0,
    color: 0xffbc62,
    endColor: 0xff3a0d,
    life: [0.43, 1.47],
    size: [0.019, 0.063],
    speed: [0.49, 3.91],
    drag: 1.71,
    stretch: 0.013,
    growth: -0.59,
    intensity: 2.91,
    turbulence: 0.069,
    spin: 1.17,
    additive: true
  },

  fire: {
    sprite: 2,
    color: 0xffd67d,
    endColor: 0xff3511,
    life: [0.21, 0.69],
    size: [0.19, 0.53],
    speed: [0.27, 2.43],
    drag: 3.17,
    stretch: 0,
    growth: 0.87,
    intensity: 2.67,
    turbulence: 0.091,
    spin: 3.71,
    additive: true
  },

  smoke: {
    sprite: 3,
    color: 0x786675,
    endColor: 0x343451,
    life: [0.61, 1.91],
    size: [0.23, 0.61],
    speed: [0.31, 1.73],
    drag: 1.81,
    stretch: 0,
    growth: 1.71,
    intensity: 0.43,
    turbulence: 0.117,
    spin: 1.71,
    additive: false
  },

  cotton: {
    sprite: 6,
    color: 0xffddaf,
    endColor: 0x806979,
    life: [0.47, 1.13],
    size: [0.19, 0.43],
    speed: [0.47, 2.31],
    drag: 2.17,
    stretch: 0,
    growth: 1.17,
    intensity: 0.49,
    turbulence: 0.071,
    spin: 1.91,
    additive: false
  },

  dust: {
    sprite: 0,
    color: 0xe1eaff,
    endColor: 0x888ec9,
    life: [1.53, 3.71],
    size: [0.009, 0.029],
    speed: [0.07, 0.31],
    drag: 0.17,
    stretch: 0,
    growth: 0.17,
    intensity: 0.79,
    turbulence: 0.111,
    spin: 0.71,
    additive: true
  },

  gold: {
    sprite: 4,
    color: 0xffefb7,
    endColor: 0xff9f29,
    life: [0.23, 0.89],
    size: [0.027, 0.071],
    speed: [0.39, 2.11],
    drag: 1.31,
    stretch: 0,
    growth: -0.49,
    intensity: 3.19,
    turbulence: 0.057,
    spin: 4.73,
    additive: true
  },

  note: {
    sprite: 4,
    color: 0xffe6a2,
    endColor: 0xff8131,
    life: [0.097, 0.317],
    size: [0.017, 0.043],
    speed: [0.09, 0.73],
    drag: 1.13,
    stretch: 0.013,
    growth: -0.71,
    intensity: 3.31,
    turbulence: 0.023,
    spin: 3.13,
    additive: true
  },

  ion: {
    sprite: 0,
    color: 0xb9f5ff,
    endColor: 0x3982ff,
    life: [0.117, 0.41],
    size: [0.029, 0.091],
    speed: [0.17, 1.37],
    drag: 1.71,
    stretch: 0.029,
    growth: -0.49,
    intensity: 2.61,
    turbulence: 0.029,
    spin: 1.13,
    additive: true
  },

  crystal: {
    sprite: 5,
    color: 0xe7fbff,
    endColor: 0x65aaff,
    life: [0.37, 1.31],
    size: [0.033, 0.097],
    speed: [1.13, 5.17],
    drag: 0.73,
    stretch: 0.009,
    growth: -0.23,
    intensity: 2.73,
    turbulence: 0.013,
    spin: 8.31,
    additive: true
  },

  streak: {
    sprite: 1,
    color: 0xcceaff,
    endColor: 0x6d9eff,
    life: [0.19, 0.53],
    size: [0.007, 0.023],
    speed: [11.31, 29.71],
    drag: 0,
    stretch: 0.061,
    growth: -0.13,
    intensity: 1.71,
    turbulence: 0,
    spin: 0,
    additive: true
  },

  electric: {
    sprite: 4,
    color: 0xb4faff,
    endColor: 0x697aff,
    life: [0.11, 0.37],
    size: [0.031, 0.101],
    speed: [0.73, 3.91],
    drag: 1.31,
    stretch: 0.021,
    growth: -0.71,
    intensity: 4.31,
    turbulence: 0.037,
    spin: 7.3,
    additive: true
  },

  halo: {
    sprite: 0,
    color: 0xffe09a,
    endColor: 0xff7037,
    life: [0.09, 0.27],
    size: [0.17, 0.47],
    speed: [0, 0],
    drag: 0,
    stretch: 0,
    growth: 0.61,
    intensity: 3.31,
    turbulence: 0,
    spin: 0,
    additive: true
  },

  flare: {
    sprite: 7,
    color: 0xffefcf,
    endColor: 0xff9437,
    life: [0.13, 0.37],
    size: [0.31, 0.73],
    speed: [0, 0],
    drag: 0,
    stretch: 0,
    growth: 0.39,
    intensity: 4.17,
    turbulence: 0,
    spin: 0.17,
    additive: true
  },

  wood: {
    geometry: true,
    kind: 'wood',
    color: 0xb46a36,
    life: [0.71, 1.73],
    size: [0.031, 0.117],
    speed: [1.17, 5.71],
    drag: 0.69,
    spin: 9.1
  },

  debris: {
    geometry: true,
    kind: 'metal',
    color: 0xc09767,
    life: [0.83, 2.11],
    size: [0.039, 0.147],
    speed: [1.31, 6.13],
    drag: 0.53,
    spin: 11.7
  },

  plate: {
    geometry: true,
    kind: 'plate',
    color: 0xa7b6cd,
    life: [1.37, 3.11],
    size: [0.113, 0.291],
    speed: [1.13, 4.73],
    drag: 0.39,
    spin: 5.17
  },

  shard: {
    geometry: true,
    kind: 'crystal',
    color: 0x9feaff,
    life: [0.71, 2.13],
    size: [0.041, 0.171],
    speed: [1.37, 5.91],
    drag: 0.43,
    spin: 8.71
  }
});

const ALIASES = {
  sparks: 'spark',
  embers: 'ember',
  explosion: 'fire',
  flame: 'fire',
  cloud: 'smoke',
  vapor: 'cotton',
  musical: 'gold',
  music: 'gold',
  glitter: 'gold',
  trail: 'note',
  bolt: 'note',
  blue: 'ion',
  exhaust: 'ion',
  ice: 'crystal',
  speed: 'streak',
  speedLine: 'streak',
  lightning: 'electric',
  glow: 'halo',
  flash: 'flare',
  metal: 'debris',
  splinter: 'debris',
  armor: 'plate',
  fragment: 'debris'
};

function styleName(type) {
  return PARTICLE_STYLES[type]
    ? type : ALIASES[type] ?? 'spark';
}

function point(value, out = new V3()) {
  if (value?.isVector3) return out.copy(value);

  if (value?.isObject3D) {
    return value.getWorldPosition(out);
  }

  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return out.set(
      value[0] ?? 0,
      value[1] ?? 0,
      value[2] ?? 0
    );
  }

  return out.set(
    value?.x ?? 0,
    value?.y ?? 0,
    value?.z ?? 0
  );
}

function range(value, rng, fallback = 0) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return rng.range(value[0] ?? 0, value[1] ?? value[0] ?? 0);
  }

  return Number.isFinite(value) ? value : fallback;
}

function colorValue(color, out) {
  if (color?.isColor) return out.copy(color);

  if (Array.isArray(color)) {
    return out.setRGB(
      color[0] ?? 1,
      color[1] ?? 1,
      color[2] ?? 1
    );
  }

  return out.set(color ?? 0xffffff);
}

function atlasNoise(x, y, seed) {
  return saturate(
    0.53 +
      noise2(x * 3.17, y * 3.17, seed) * 0.31 +
      noise2(x * 7.31, y * 7.31, seed + 73) * 0.21 +
      noise2(x * 15.17, y * 15.17, seed + 137) * 0.093
  );
}

// Packed, mipmapped sprite atlas. The first row contains radial light,
// hot streak, turbulent fire and smoke. The second contains a four-point
// glint, fractured crystal, dense vapor and anamorphic diffraction.
export function makeParticleAtlas(seed = DEFAULT_SEED) {
  const tile = 96;
  const width = tile * ATLAS_COLUMNS;
  const height = tile * ATLAS_ROWS;

  const pixels = new Uint8Array(width * height * 4);

  for (let index = 0; index < 8; index++) {
    const ox = index % ATLAS_COLUMNS * tile;
    const oy = Math.floor(index / ATLAS_COLUMNS) * tile;

    for (let y = 0; y < tile; y++) {
      for (let x = 0; x < tile; x++) {
        const u = (x + 0.5) / tile * 2 - 1;
        const v = (y + 0.5) / tile * 2 - 1;

        const r = Math.hypot(u, v);
        const r2 = u * u + v * v;

        const edge = 1 - smooth(0.83, 0.99,
          Math.max(Math.abs(u), Math.abs(v))
        );

        let density = 0;
        let heat = 1;

        switch (index) {
          case 0:
            density =
              Math.exp(-r2 * 5.73) * 0.79 +
              Math.exp(-r2 * 29.1) * 0.21;
            break;

          case 1:
            density = Math.exp(-v * v * 9.31) *
              (1 - smooth(0.29, 0.97, Math.abs(u))) *
              (0.71 + (u + 1) * 0.145);
            break;

          case 2: {
            const n = atlasNoise(u, v, seed + 191);

            const shape = r + (n - 0.51) * 0.41;

            density = (1 - smooth(0.13, 0.91, shape)) *
              (0.51 + n * 0.67);

            heat = 0.63 + n * 0.53;
            break;
          }

          case 3: {
            const n = atlasNoise(
              u + 1.71, v - 0.39, seed + 317
            );

            const shape = r + (n - 0.53) * 0.39;

            density = (1 - smooth(0.11, 0.93, shape)) *
              (0.37 + n * 0.83);

            heat = 0.59 + n * 0.61;
            break;
          }

          case 4: {
            const vertical =
              Math.exp(-Math.abs(u) * 43) *
              Math.exp(-Math.abs(v) * 3.71);

            const horizontal =
              Math.exp(-Math.abs(v) * 43) *
              Math.exp(-Math.abs(u) * 3.71);

            density = Math.exp(-r2 * 23.1) +
              vertical * 0.83 + horizontal * 0.83;
            break;
          }

          case 5: {
            const diamond = Math.abs(u) * 1.53 + Math.abs(v);

            density = 1 - smooth(0.61, 0.79, diamond);

            heat = u + v > 0 ? 1 : 0.63;
            break;
          }

          case 6: {
            const n = atlasNoise(u, v, seed + 571);

            const a = Math.atan2(v, u);
            const shape = r +
              Math.cos(a * 7.1) * 0.041 +
              Math.sin(a * 5.1) * 0.057 +
              (n - 0.5) * 0.29;

            density = (1 - smooth(0.33, 0.91, shape)) *
              (0.61 + n * 0.41);

            heat = 0.71 + n * 0.41;
            break;
          }

          case 7:
            density =
              Math.exp(-r2 * 13.71) +
              Math.exp(-Math.abs(v) * 61) *
                Math.exp(-Math.abs(u) * 2.73) * 0.91 +
              Math.exp(-Math.abs(u) * 91) *
                Math.exp(-Math.abs(v) * 5.17) * 0.37;
            break;
        }

        density = saturate(density * edge);

        const offset = ((oy + y) * width + ox + x) * 4;

        pixels[offset] = Math.round(saturate(heat) * 255);
        pixels[offset + 1] = Math.round(saturate(heat * 0.97) * 255);
        pixels[offset + 2] = Math.round(saturate(heat * 0.93) * 255);
        pixels[offset + 3] = Math.round(density * 255);
      }
    }
  }

  const texture = new THREE.DataTexture(
    pixels, width, height, THREE.RGBAFormat,
    THREE.UnsignedByteType
  );

  texture.name = 'Nine More Minutes • particle atlas';
  texture.colorSpace = THREE.NoColorSpace;

  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;

  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  return texture;
}

function attribute(geometry, name, capacity, size) {
  const data = new Float32Array(capacity * size);

  const result = new THREE.InstancedBufferAttribute(data, size);

  result.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute(name, result);

  return result;
}

export function createParticleGeometry(capacity = 4096) {
  capacity = Math.max(1, Math.floor(capacity));

  const geometry = new THREE.InstancedBufferGeometry();

  geometry.name = 'Nine More Minutes • ballistic billboard instances';

  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, -1, 0,
     1, -1, 0,
     1,  1, 0,
    -1,  1, 0
  ], 3));

  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([
    0, 0, 1, 0, 1, 1, 0, 1
  ], 2));

  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  attribute(geometry, 'iOrigin', capacity, 3);
  attribute(geometry, 'iVelocity', capacity, 3);
  attribute(geometry, 'iTint', capacity, 3);
  attribute(geometry, 'iEndTint', capacity, 3);

  // birth, lifetime, initial size, growth
  attribute(geometry, 'iLife', capacity, 4);

  // drag, stretch, spin, initial angle
  attribute(geometry, 'iMotion', capacity, 4);

  // sprite index, brightness, turbulence, random phase
  attribute(geometry, 'iStyle', capacity, 4);

  geometry.instanceCount = 0;
  geometry.userData.capacity = capacity;

  return geometry;
}

const PARTICLE_VERTEX = `
  attribute vec3 iOrigin;
  attribute vec3 iVelocity;
  attribute vec3 iTint;
  attribute vec3 iEndTint;
  attribute vec4 iLife;
  attribute vec4 iMotion;
  attribute vec4 iStyle;

  uniform float uTime;
  uniform float uScale;
  uniform float uOpacity;
  uniform float uSoft;

  varying vec2 vAtlasUv;
  varying vec3 vTint;
  varying float vAlpha;

  void main() {
    float elapsed = uTime - iLife.x;
    float life = max(0.001, iLife.y);

    if (elapsed < 0.0 || elapsed >= life || iLife.z <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAtlasUv = vec2(0.0);
      vTint = vec3(0.0);
      vAlpha = 0.0;
      return;
    }

    float age = clamp(elapsed / life, 0.0, 1.0);
    float drag = max(0.0, iMotion.x);
    float decay = exp(-drag * elapsed);

    float travel = drag > 0.0001
      ? (1.0 - decay) / drag : elapsed;

    vec3 center = iOrigin + iVelocity * travel;

    float phase = iStyle.w;

    vec3 turbulence = vec3(
      sin(elapsed * 6.3 + phase),
      sin(elapsed * 8.1 + phase * 1.73),
      cos(elapsed * 5.1 + phase * 2.13)
    );

    center += turbulence * iStyle.z * sin(age * 3.14159265);

    vec4 viewCenter = modelViewMatrix * vec4(center, 1.0);

    float size = max(
      0.00001,
      iLife.z * (1.0 + iLife.w * age) * uScale
    );

    float angle = iMotion.w + elapsed * iMotion.z;

    vec2 axis = vec2(cos(angle), sin(angle));

    vec3 velocity = mat3(modelViewMatrix) * iVelocity * decay;

    float stretch = length(velocity.xy) * iMotion.y;

    if (stretch > 0.0001) {
      axis = normalize(velocity.xy + vec2(0.000001));
    }

    vec2 perpendicular = vec2(-axis.y, axis.x);

    vec2 offset = axis * position.x * (size + stretch * 0.5) +
      perpendicular * position.y * size;

    if (stretch > 0.0001) {
      offset -= axis * stretch * 0.39;
    }

    viewCenter.xy += offset;

    gl_Position = projectionMatrix * viewCenter;

    float sprite = floor(iStyle.x + 0.5);

    vec2 tile = vec2(mod(sprite, 4.0), floor(sprite / 4.0));

    vec2 localUv = mix(vec2(0.012), vec2(0.988), uv);

    vAtlasUv = (tile + localUv) / vec2(4.0, 2.0);

    float attack = mix(
      smoothstep(0.0, 0.037, age),
      smoothstep(0.0, 0.19, age),
      uSoft
    );

    float fade = 1.0 - smoothstep(
      mix(0.17, 0.31, uSoft), 1.0, age
    );

    vTint = mix(iTint, iEndTint, smoothstep(0.03, 0.91, age));

    vAlpha = attack * fade * uOpacity;

    if (uSoft > 0.5) {
      vAlpha *= iStyle.y;
    } else {
      vTint *= iStyle.y;
      vAlpha *= 1.0 - age * 0.31;
    }
  }
`;

const PARTICLE_FRAGMENT = `
  uniform sampler2D uAtlas;
  uniform float uSoft;

  varying vec2 vAtlasUv;
  varying vec3 vTint;
  varying float vAlpha;

  void main() {
    vec4 sampleValue = texture2D(uAtlas, vAtlasUv);

    float alpha = sampleValue.a * vAlpha;

    if (alpha < 0.003) discard;

    vec3 color = vTint * sampleValue.rgb;

    if (uSoft > 0.5) {
      color *= 0.79 + sampleValue.r * 0.31;
    }

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

export function createParticleMaterial(style = {}, atlas = null) {
  const record = typeof style === 'string'
    ? PARTICLE_STYLES[styleName(style)] : style;

  const soft = record?.additive === false;
  const ownedAtlas = !atlas;

  atlas ??= makeParticleAtlas();

  const material = new THREE.ShaderMaterial({
    name: soft
      ? 'Nine More Minutes • suspended vapor'
      : 'Nine More Minutes • incandescent particles',

    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 1 },
      uOpacity: { value: 1 },
      uSoft: { value: soft ? 1 : 0 },
      uAtlas: { value: atlas }
    },

    vertexShader: PARTICLE_VERTEX,
    fragmentShader: PARTICLE_FRAGMENT,

    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,

    side: THREE.DoubleSide,

    blending: soft
      ? THREE.NormalBlending : THREE.AdditiveBlending
  });

  material.forceSinglePass = true;

  if (ownedAtlas) {
    material.addEventListener('dispose', () => atlas.dispose());
  }

  return material;
}

function createBillboardPool(root, atlas, capacity, soft) {
  const geometry = createParticleGeometry(capacity);
  const material = createParticleMaterial({ additive: !soft }, atlas);

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = soft
    ? 'Effects • vapor volume'
    : 'Effects • sparks, stars and incandescent spray';

  mesh.frustumCulled = false;
  mesh.renderOrder = soft ? 12 : 17;

  root.add(mesh);

  const attributes = [
    geometry.attributes.iOrigin,
    geometry.attributes.iVelocity,
    geometry.attributes.iTint,
    geometry.attributes.iEndTint,
    geometry.attributes.iLife,
    geometry.attributes.iMotion,
    geometry.attributes.iStyle
  ];

  const endTimes = new Float32Array(capacity);

  let cursor = 0;
  let used = 0;
  let dirtyMin = capacity;
  let dirtyMax = -1;
  let highWater = 0;
  let emitted = 0;
  let overwrites = 0;

  function write(
    position, velocity, tint, endTint,
    birth, life, size, growth,
    drag, stretch, spin, angle,
    sprite, intensity, turbulence, phase,
    now
  ) {
    let index = cursor;

    for (let i = 0; i < 13; i++) {
      if (endTimes[index] <= now) break;
      index = (index + 1) % capacity;
    }

    if (endTimes[index] > now) overwrites++;

    cursor = (index + 1) % capacity;

    attributes[0].setXYZ(index, position.x, position.y, position.z);
    attributes[1].setXYZ(index, velocity.x, velocity.y, velocity.z);
    attributes[2].setXYZ(index, tint.r, tint.g, tint.b);
    attributes[3].setXYZ(index, endTint.r, endTint.g, endTint.b);

    attributes[4].setXYZW(index, birth, life, size, growth);
    attributes[5].setXYZW(index, drag, stretch, spin, angle);
    attributes[6].setXYZW(index, sprite, intensity, turbulence, phase);

    endTimes[index] = birth + life;

    dirtyMin = Math.min(dirtyMin, index);
    dirtyMax = Math.max(dirtyMax, index);

    used = Math.max(used, index + 1);
    highWater = Math.max(highWater, used);
    emitted++;

    return index;
  }

  function update(time) {
    material.uniforms.uTime.value = time;

    while (used > 0 && endTimes[used - 1] <= time) used--;

    geometry.instanceCount = used;
    mesh.visible = used > 0;

    if (dirtyMax < dirtyMin) return;

    const count = dirtyMax - dirtyMin + 1;

    for (const attr of attributes) {
      attr.clearUpdateRanges();

      attr.addUpdateRange(
        dirtyMin * attr.itemSize,
        count * attr.itemSize
      );

      attr.needsUpdate = true;
    }

    dirtyMin = capacity;
    dirtyMax = -1;
  }

  function reset() {
    cursor = 0;
    used = 0;

    dirtyMin = 0;
    dirtyMax = capacity - 1;

    endTimes.fill(0);

    geometry.attributes.iLife.array.fill(0);
    geometry.instanceCount = 0;

    mesh.visible = false;

    material.uniforms.uTime.value = 0;
  }

  function dispose() {
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  }

  return {
    mesh, geometry, material,
    write, update, reset, dispose,

    get capacity() { return capacity; },
    get used() { return used; },
    get highWater() { return highWater; },
    get emitted() { return emitted; },
    get overwrites() { return overwrites; }
  };
}

function makeFragmentGeometry(kind, seed) {
  const rng = createRandom(seed);

  const outline = [];
  const sides = kind === 'wood' ? 6 :
    kind === 'plate' ? 8 :
      kind === 'crystal' ? 5 : 7;

  const elongation = kind === 'wood' ? 2.17 :
    kind === 'plate' ? 1.37 : 1.13;

  const depth = kind === 'plate' ? 0.13 :
    kind === 'wood' ? 0.17 :
      kind === 'crystal' ? 0.61 : 0.33;

  for (let i = 0; i < sides; i++) {
    const angle = i / sides * TAU +
      rng.range(-0.17, 0.17);

    const r = rng.range(0.61, 1.19);

    outline.push([
      Math.cos(angle) * r * elongation,
      Math.sin(angle) * r * (kind === 'wood' ? 0.39 : 0.81)
    ]);
  }

  const positions = [];
  const colors = [];

  function triangle(a, b, c, brightness) {
    positions.push(...a, ...b, ...c);

    for (let i = 0; i < 3; i++) {
      const value = brightness * rng.range(0.91, 1.09);

      colors.push(
        value,
        value * (kind === 'wood' ? 0.89 : 0.97),
        value * (kind === 'wood' ? 0.71 : 1)
      );
    }
  }

  const tip = [0.11, -0.071, depth * 1.3];
  const bottom = [-0.09, 0.039, -depth];

  for (let i = 0; i < sides; i++) {
    const p = outline[i];
    const q = outline[(i + 1) % sides];

    const a = [p[0], p[1], depth * 0.51];
    const b = [q[0], q[1], depth * 0.51];

    const c = [p[0] * 0.91, p[1] * 0.91, -depth * 0.53];
    const d = [q[0] * 0.91, q[1] * 0.91, -depth * 0.53];

    triangle(tip, a, b, rng.range(0.81, 1.13));
    triangle(bottom, d, c, rng.range(0.39, 0.81));
    triangle(a, c, b, rng.range(0.49, 0.93));
    triangle(b, c, d, rng.range(0.47, 0.91));
  }

  const geometry = new THREE.BufferGeometry();

  geometry.name = `Effects • torn ${kind} fragment`;

  geometry.setAttribute(
    'position', new THREE.Float32BufferAttribute(positions, 3)
  );

  geometry.setAttribute(
    'color', new THREE.Float32BufferAttribute(colors, 3)
  );

  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  return geometry;
}

export function createDebrisPool(materials, capacity = 384) {
  const root = new THREE.Group();

  root.name = 'Effects • detached physical fragments';

  const types = ['metal', 'wood', 'plate', 'crystal'];
  const batches = new Map();

  const work = new THREE.Object3D();
  const rotation = new Q();
  const tint = new C();

  const nominal = Math.max(12, Math.floor(capacity));

  const shares = {
    metal: 0.47,
    wood: 0.13,
    plate: 0.23,
    crystal: 0.17
  };

  let time = 0;
  let disposed = false;

  for (const kind of types) {
    const count = Math.max(3, Math.floor(nominal * shares[kind]));

    const geometry = makeFragmentGeometry(
      kind, hash32(`${kind}:1904`)
    );

    const material = new THREE.MeshStandardMaterial({
      name: `Effects • ${kind} fracture material`,
      color: 0xffffff,
      vertexColors: true,
      side: THREE.DoubleSide,

      metalness: kind === 'wood' ? 0.01 :
        kind === 'crystal' ? 0.23 : 0.73,

      roughness: kind === 'wood' ? 0.87 :
        kind === 'crystal' ? 0.19 : 0.39,

      emissive: kind === 'crystal' ? 0x123452 : 0x130905,
      emissiveIntensity: kind === 'crystal' ? 0.71 : 0.23,

      envMapIntensity: kind === 'wood' ? 0.37 : 1.13
    });

    const mesh = new THREE.InstancedMesh(
      geometry, material, count
    );

    mesh.name = `Effects • ${kind} debris`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.count = 0;

    root.add(mesh);

    const records = Array.from({ length: count }, () => ({
      active: false,
      position: new V3(),
      velocity: new V3(),
      axis: new V3(0, 1, 0),
      rotation: new Q(),
      color: new C(),
      birth: 0,
      life: 1,
      drag: 0,
      spin: 0,
      size: 0,
      scaleY: 1,
      scaleZ: 1
    }));

    batches.set(kind, {
      kind, mesh, geometry, material,
      records, cursor: 0, count
    });
  }

  function emit(spec = {}) {
    if (disposed) return null;

    const batch = batches.get(spec.kind) ?? batches.get('metal');

    let index = batch.cursor;

    for (let i = 0; i < batch.count; i++) {
      const candidate = batch.records[index];

      if (!candidate.active ||
        candidate.birth + candidate.life <= time) break;

      index = (index + 1) % batch.count;
    }

    batch.cursor = (index + 1) % batch.count;

    const record = batch.records[index];

    record.active = true;

    point(spec.position ?? spec, record.position);
    point(spec.velocity, record.velocity);

    point(spec.axis ?? [0.71, 0.43, 0.31], record.axis);

    if (record.axis.lengthSq() < 0.00001) {
      record.axis.set(0, 1, 0);
    }

    record.axis.normalize();

    record.rotation.setFromAxisAngle(
      record.axis, spec.angle ?? 0
    );

    colorValue(spec.color ?? 0xb79967, record.color);

    record.birth = spec.birth ?? time;
    record.life = Math.max(0.01, spec.life ?? 1.53);
    record.size = Math.max(0.001, spec.size ?? 0.071);
    record.spin = spec.spin ?? 5.91;
    record.drag = Math.max(0, spec.drag ?? 0.61);
    record.scaleY = spec.scaleY ?? 1;
    record.scaleZ = spec.scaleZ ?? 1;

    return record;
  }

  function update(frame = {}) {
    time = typeof frame === 'number'
      ? frame
      : frame.simulationTime ?? frame.time ??
        time + (frame.dt ?? frame.delta ?? 0);

    for (const batch of batches.values()) {
      let count = 0;

      for (const record of batch.records) {
        if (!record.active) continue;

        const elapsed = time - record.birth;
        if (elapsed < 0) continue;

        if (elapsed >= record.life) {
          record.active = false;
          continue;
        }

        const age = elapsed / record.life;

        const travel = record.drag > 0.0001
          ? (1 - Math.exp(-record.drag * elapsed)) / record.drag
          : elapsed;

        work.position.copy(record.position)
          .addScaledVector(record.velocity, travel);

        rotation.setFromAxisAngle(
          record.axis, record.spin * elapsed
        );

        work.quaternion.copy(record.rotation).multiply(rotation);

        const size = record.size *
          (1 - smooth(0.67, 1, age) * 0.997);

        work.scale.set(
          size,
          size * record.scaleY,
          size * record.scaleZ
        );

        work.updateMatrix();

        batch.mesh.setMatrixAt(count, work.matrix);

        tint.copy(record.color);

        const heat = Math.exp(-elapsed * 6.7);

        tint.r += heat * 0.79;
        tint.g += heat * 0.19;
        tint.b += heat * 0.037;

        batch.mesh.setColorAt(count, tint);

        count++;
      }

      batch.mesh.count = count;
      batch.mesh.visible = count > 0;

      if (count > 0) {
        batch.mesh.instanceMatrix.needsUpdate = true;
        batch.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  function reset() {
    time = 0;

    for (const batch of batches.values()) {
      batch.cursor = 0;
      batch.mesh.count = 0;
      batch.mesh.visible = false;

      for (const record of batch.records) record.active = false;
    }
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    for (const batch of batches.values()) {
      batch.mesh.dispose();
      batch.geometry.dispose();
      batch.material.dispose();
    }

    batches.clear();
    root.removeFromParent();
  }

  return {
    root, batches, emit, update, reset, dispose,

    get count() {
      let result = 0;

      for (const batch of batches.values()) {
        result += batch.mesh.count;
      }

      return result;
    }
  };
}

export function createParticleEngine(
  scene,
  renderer,
  options = {}
) {
  const root = new THREE.Group();

  root.name = 'Nine More Minutes • physical effects';

  scene?.add(root);

  const seed = options.seed ?? DEFAULT_SEED;

  let rng = createRandom(seed);

  const atlas = makeParticleAtlas(seed);

  const additiveCapacity = Math.max(
    256,
    Math.floor(options.capacity ?? options.particleCapacity ??
      (typeof POOLS.particles === 'number' ? POOLS.particles : 8192))
  );

  const smokeCapacity = Math.max(
    128, Math.floor(options.smokeCapacity ?? 1024)
  );

  const additive = createBillboardPool(
    root, atlas, additiveCapacity, false
  );

  const smoke = createBillboardPool(
    root, atlas, smokeCapacity, true
  );

  const debris = createDebrisPool(
    options.materials, options.debrisCapacity ?? 424
  );

  root.add(debris.root);

  const trails = new Map();

  const position = new V3();
  const velocity = new V3();
  const direction = new V3();
  const axis = new V3();
  const base = new V3();
  const trailPoint = new V3();

  const tint = new C();
  const endTint = new C();

  let time = 0;
  let previousTime = 0;
  let detail = 2;
  let density = 1;
  let disposed = false;
  let frameIndex = 0;
  let emitted = 0;

  function setQuality(value) {
    const level = typeof value === 'number'
      ? value : value?.level ?? 2;

    detail = clamp(Math.round(level), 0, 2);

    density = [0.47, 0.73, 1][detail];

    additive.material.uniforms.uScale.value =
      detail === 0 ? 1.13 : detail === 1 ? 1.057 : 1;

    smoke.material.uniforms.uOpacity.value =
      detail === 0 ? 0.89 : 1;

    return detail;
  }

  function emit(type, spec = {}) {
    if (disposed) return null;

    if (typeof type === 'object') {
      spec = type;
      type = spec.type ?? spec.style ?? 'spark';
    }

    const name = styleName(type);
    const style = PARTICLE_STYLES[name];

    const stream = spec.rng ?? rng;

    point(spec.position ?? spec.origin ?? spec, position);

    const spread = spec.spread ?? spec.positionSpread ?? 0;

    if (spread > 0) {
      position.x += stream.signed() * spread;
      position.y += stream.signed() * spread;
      position.z += stream.signed() * spread * 0.67;
    }

    if (spec.velocity) {
      point(spec.velocity, velocity);
    } else if (
      Number.isFinite(spec.vx) ||
      Number.isFinite(spec.vy) ||
      Number.isFinite(spec.vz)
    ) {
      velocity.set(
        spec.vx ?? 0, spec.vy ?? 0, spec.vz ?? 0
      );
    } else {
      const angle = spec.angleDirection ?? stream.angle();
      const depth = stream.signed() *
        (spec.depthSpread ?? 0.71);

      direction.set(
        Math.cos(angle),
        Math.sin(angle),
        depth
      ).normalize();

      if (spec.direction) {
        point(spec.direction, axis);

        if (axis.lengthSq() > 0.00001) {
          axis.normalize();

          direction.lerp(
            axis, clamp(spec.directionality ?? 0.71, 0, 1)
          ).normalize();
        }
      }

      const speed = range(
        spec.speed ?? style.speed, stream, 1
      ) * (spec.speedScale ?? 1);

      velocity.copy(direction).multiplyScalar(speed);
    }

    if (spec.inherit) {
      point(spec.inherit, axis);

      velocity.addScaledVector(
        axis, spec.inheritance ?? 0.37
      );
    }

    const life = Math.max(
      0.017,
      range(spec.life ?? spec.lifetime ?? style.life, stream, 0.53) *
        (spec.lifeScale ?? 1)
    );

    const size = Math.max(
      0.0003,
      range(spec.size ?? style.size, stream, 0.031) *
        (spec.sizeScale ?? spec.scale ?? 1)
    );

    const drag = Math.max(
      0, range(spec.drag ?? style.drag, stream, 0)
    );

    const spin = spec.spin != null
      ? range(spec.spin, stream, 0)
      : stream.signed() * (style.spin ?? 0);

    const angle = spec.rotation ?? stream.angle();

    const birth = spec.birth ?? (
      time + Math.max(0, spec.delay ?? 0)
    );

    colorValue(spec.color ?? style.color, tint);

    if (spec.variation !== false) {
      tint.multiplyScalar(
        stream.range(0.87, 1.13)
      );
    }

    emitted++;

    if (style.geometry || spec.geometry === true) {
      axis.set(
        stream.signed(), stream.signed(), stream.signed()
      );

      return debris.emit({
        kind: spec.kind ?? style.kind ?? 'metal',
        position,
        velocity,
        axis,
        angle,
        birth,
        life,
        size,
        spin,
        drag,
        color: tint,
        scaleY: spec.scaleY ?? stream.range(0.57, 1.13),
        scaleZ: spec.scaleZ ?? stream.range(0.63, 1.17)
      });
    }

    colorValue(
      spec.endColor ?? style.endColor ??
      spec.color ?? style.color,
      endTint
    );

    const pool = (spec.additive ?? style.additive) === false
      ? smoke : additive;

    const intensity = range(
      spec.intensity ?? style.intensity, stream, 1
    ) * (spec.strength ?? 1);

    return pool.write(
      position,
      velocity,
      tint,
      endTint,
      birth,
      life,
      size,
      spec.growth ?? style.growth ?? 0,
      drag,
      spec.stretch ?? style.stretch ?? 0,
      spin,
      angle,
      spec.sprite ?? style.sprite ?? 0,
      intensity,
      spec.turbulence ?? style.turbulence ?? 0,
      stream.angle(),
      time
    );
  }

  function burst(type, origin, count = 1, options = {}) {
    if (disposed || count <= 0) return 0;

    point(origin, base);

    const amount = options.fixedCount
      ? Math.floor(count)
      : Math.max(1, Math.round(count * density));

    const stream = options.rng ??
      (options.seed != null
        ? createRandom(options.seed) : rng);

    const spec = {
      ...options,
      rng: stream,
      position: base
    };

    const delay = options.delay ?? 0;
    const delaySpread = options.delaySpread ?? 0;

    for (let i = 0; i < amount; i++) {
      spec.delay = delay +
        (delaySpread > 0 ? stream() * delaySpread : 0);

      if (options.radial) {
        spec.angleDirection = i / amount * TAU +
          stream.signed() * (options.jitter ?? 0.11);
      }

      emit(type, spec);
    }

    return amount;
  }

  function trail(id, currentPosition, style = 'note') {
    if (disposed || id == null) return;

    const spec = typeof style === 'string'
      ? { type: style } : style ?? {};

    const type = spec.type ?? spec.style ?? 'note';

    let record = trails.get(id);

    if (!record) {
      record = {
        id,
        previous: new V3(),
        lastTime: time,
        lastFrame: frameIndex,
        remainder: 0
      };

      point(currentPosition, record.previous);
      trails.set(id, record);

      return;
    }

    point(currentPosition, trailPoint);

    const distance = trailPoint.distanceTo(record.previous);

    const spacing = Math.max(
      0.013, (spec.spacing ?? 0.093) / density
    );

    if (distance > (spec.teleportDistance ?? 4.17)) {
      record.previous.copy(trailPoint);
      record.remainder = 0;
      record.lastTime = time;
      record.lastFrame = frameIndex;

      return;
    }

    if (distance > 0.0001) {
      let next = spacing - record.remainder;
      let emittedCount = 0;

      const source = {
        ...spec,
        position: new V3()
      };

      while (next <= distance && emittedCount < 17) {
        source.position.lerpVectors(
          record.previous, trailPoint,
          saturate(next / distance)
        );

        emit(type, source);

        next += spacing;
        emittedCount++;
      }

      record.remainder =
        (record.remainder + distance) % spacing;
    }

    record.previous.copy(trailPoint);
    record.lastTime = time;
    record.lastFrame = frameIndex;
  }

  function endTrail(id) {
    return trails.delete(id);
  }

  function update(frame = {}, camera) {
    if (disposed) return;

    const paused = Boolean(frame.paused);

    const dt = paused ? 0 : clamp(
      frame.simulationDelta ??
      frame.delta ?? frame.dt ??
      frame.frameDelta ?? 0,
      0, 0.17
    );

    const next = frame.simulationTime ??
      frame.time ?? time + dt;

    if (next < time - 0.031) reset();

    previousTime = time;
    time = Math.max(0, next);

    frameIndex++;

    additive.update(time);
    smoke.update(time);
    debris.update(time);

    for (const [id, record] of trails) {
      if (time - record.lastTime > 0.73 ||
        frameIndex - record.lastFrame > 97) {
        trails.delete(id);
      }
    }

    if (camera?.isCamera) {
      root.userData.camera = camera.uuid;
    }

    root.visible = true;
  }

  function reset(nextSeed = seed) {
    time = 0;
    previousTime = 0;
    frameIndex = 0;
    emitted = 0;

    rng = createRandom(nextSeed);

    additive.reset();
    smoke.reset();
    debris.reset();

    trails.clear();
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    trails.clear();

    additive.dispose();
    smoke.dispose();
    debris.dispose();
    atlas.dispose();

    root.removeFromParent();
  }

  setQuality(options.quality ?? options.detail ?? 2);

  return {
    root,
    atlas,
    additive,
    smoke,
    debris,

    emit,
    burst,
    trail,
    endTrail,
    update,
    setQuality,
    reset,
    dispose,

    get time() { return time; },
    get previousTime() { return previousTime; },
    get detail() { return detail; },
    get density() { return density; },

    getMetrics() {
      return {
        emitted,
        additive: additive.used,
        smoke: smoke.used,
        fragments: debris.count,
        trails: trails.size,
        capacity: additive.capacity + smoke.capacity,
        overwrites: additive.overwrites + smoke.overwrites
      };
    }
  };
}