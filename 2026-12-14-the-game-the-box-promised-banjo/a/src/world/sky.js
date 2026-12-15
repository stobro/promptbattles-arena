import * as THREE from 'three';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, createRandom, hash32
} from '../core/math.js';

import { STAGES, getStage } from '../data/route.js';

// The sky is evaluated in world directions, not screen coordinates.
// Its origin follows the camera, so translation never introduces a false
// parallax between the stars and the distant planets. Nearby sector geometry
// is responsible for the much faster motion of the flight corridor.

const V3 = THREE.Vector3;
const C = THREE.Color;

const DEFAULT_SEED = 0x5ca71904;
const SKY_DISTANCE = 1360;
const PLANET_DISTANCE = 539;
const STAR_DISTANCE = 1220;

function direction(value, fallback = [0, 0, -1]) {
  if (value?.isVector3) return value.clone().normalize();

  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return new V3(
      value[0] ?? 0,
      value[1] ?? 0,
      value[2] ?? -1
    ).normalize();
  }

  if (value && typeof value === 'object') {
    return new V3(
      value.x ?? 0, value.y ?? 0, value.z ?? -1
    ).normalize();
  }

  return new V3().fromArray(fallback).normalize();
}

function color(value, fallback = 0xffffff) {
  if (value?.isColor) return value.clone();
  if (Array.isArray(value)) return new C().fromArray(value);
  return new C(value ?? fallback);
}

function copyColor(out, value, fallback) {
  if (value?.isColor) return out.copy(value);
  if (Array.isArray(value)) return out.fromArray(value);
  return out.set(value ?? fallback);
}

function stageNumber(value) {
  if (typeof value === 'object' && value) value = value.id ?? value.stage;

  if (typeof value === 'string') {
    const found = STAGES.find(stage =>
      stage.key === value || stage.name === value ||
      String(stage.id) === value
    );

    if (found) return found.id;
  }

  return clamp(Math.round(Number(value) || 1), 1, STAGES.length);
}

function qualityLevel(value) {
  if (typeof value === 'string') {
    return value === 'low' ? 0 : value === 'medium' ? 1 : 2;
  }

  return clamp(
    Math.round(typeof value === 'number' ? value : value?.level ?? 2),
    0, 2
  );
}

function noiseHash(x, y, seed) {
  let h = Math.imul(x, 0x1f123bb5) ^
    Math.imul(y, 0x5f356495) ^ seed;

  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileLayer(size, cells, seed) {
  const lattice = new Float32Array(cells * cells);
  const result = new Float32Array(size * size);

  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      lattice[y * cells + x] = noiseHash(x, y, seed);
    }
  }

  const indices = new Uint16Array(size);
  const nextIndices = new Uint16Array(size);
  const weights = new Float32Array(size);

  for (let i = 0; i < size; i++) {
    const p = i / size * cells;
    const a = Math.floor(p);
    const f = p - a;

    indices[i] = a;
    nextIndices[i] = (a + 1) % cells;
    weights[i] = f * f * (3 - 2 * f);
  }

  for (let y = 0; y < size; y++) {
    const rowA = indices[y] * cells;
    const rowB = nextIndices[y] * cells;
    const wy = weights[y];

    for (let x = 0; x < size; x++) {
      const a = indices[x];
      const b = nextIndices[x];
      const wx = weights[x];

      const upper = lerp(lattice[rowA + a], lattice[rowA + b], wx);
      const lower = lerp(lattice[rowB + a], lattice[rowB + b], wx);

      result[y * size + x] = lerp(upper, lower, wy);
    }
  }

  return result;
}

// Four independent, seamlessly repeating density fields. Red and green
// contain multi-octave turbulence, blue is a sharper ridged field, and
// alpha supplies fine grain. The atlas is shared by all celestial shaders.
export function generateNoiseAtlas(seed = DEFAULT_SEED) {
  const options = typeof seed === 'object' ? seed : { seed };
  const initial = options.seed ?? DEFAULT_SEED;

  const requested = clamp(
    Math.round(options.size ?? 256), 64, 1024
  );

  const size = 2 ** Math.round(Math.log2(requested));
  const count = size * size;
  const data = new Uint8Array(count * 4);

  const channels = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count)
  ];

  const layers = [
    [4, 0.39],
    [8, 0.26],
    [16, 0.17],
    [32, 0.103],
    [64, 0.052],
    [128, 0.025]
  ];

  for (let channel = 0; channel < 3; channel++) {
    let total = 0;

    for (let octave = 0; octave < layers.length; octave++) {
      const [baseCells, weight] = layers[octave];
      const cells = Math.min(
        size,
        baseCells * (channel === 1 ? 2 : 1)
      );

      const values = tileLayer(
        size,
        cells,
        hash32(initial ^ Math.imul(channel + 1, 0x1983719) ^
          Math.imul(octave + 1, 0x9e3779b9))
      );

      for (let i = 0; i < count; i++) {
        const value = channel === 2
          ? 1 - Math.abs(values[i] * 2 - 1)
          : values[i];

        channels[channel][i] += value * weight;
      }

      total += weight;
    }

    for (let i = 0; i < count; i++) channels[channel][i] /= total;
  }

  const rng = createRandom(hash32(initial ^ 0x66da114));

  for (let i = 0; i < count; i++) {
    const k = i * 4;

    data[k] = Math.round(saturate((channels[0][i] - 0.5) * 1.19 + 0.5) * 255);
    data[k + 1] = Math.round(saturate((channels[1][i] - 0.5) * 1.25 + 0.5) * 255);
    data[k + 2] = Math.round(saturate(channels[2][i]) * 255);
    data[k + 3] = Math.floor(rng() * 256);
  }

  const texture = new THREE.DataTexture(
    data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType
  );

  texture.name = 'Celestial density and turbulence atlas';
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;

  return texture;
}

const SKY_VERTEX = `
  varying vec3 vDirection;

  void main() {
    vDirection = position;
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = clip.xyww;
  }
`;

const NOISE_GLSL = `
  uniform sampler2D uNoise;

  vec4 field(vec2 p) {
    return texture2D(uNoise, p);
  }

  float mappedNoise(vec3 p) {
    vec2 uv = vec2(
      p.x * 0.313 + p.z * 0.271,
      p.y * 0.337 - p.z * 0.193
    );

    vec2 second = vec2(
      p.z * 0.329 - p.y * 0.173,
      p.x * 0.273 + p.y * 0.218
    );

    return field(uv).r * 0.61 + field(second).g * 0.39;
  }

  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  mat2 rotate2(float a) {
    float s = sin(a);
    float c = cos(a);
    return mat2(c, -s, s, c);
  }
`;

const NEBULA_FRAGMENT = `
  varying vec3 vDirection;

  uniform vec3 uSky;
  uniform vec3 uHorizon;
  uniform vec3 uCloudA;
  uniform vec3 uCloudB;
  uniform vec3 uDust;
  uniform vec3 uSunColor;
  uniform vec3 uSunDirection;
  uniform vec3 uLaneNormal;
  uniform vec3 uLaneAxis;
  uniform vec3 uOrigin;
  uniform vec3 uGalaxyA;
  uniform vec3 uGalaxyB;

  uniform float uTime;
  uniform float uScale;
  uniform float uBrightness;
  uniform float uSunStrength;
  uniform float uCinematic;
  uniform float uQuality;
  uniform float uSeed;
  uniform float uStage;

  ${NOISE_GLSL}

  float turbulence(vec3 p) {
    float a = mappedNoise(p);
    vec3 q = vec3(
      0.81 * p.x + 0.57 * p.z,
      0.93 * p.y - 0.31 * p.x,
      -0.57 * p.x + 0.81 * p.z
    );

    float b = mappedNoise(q * 2.09 + vec3(1.7, 0.8, -0.3));

    float result = a * 0.64 + b * 0.36;

    if (uQuality > 0.5) {
      float c = mappedNoise(p * 4.13 + vec3(-0.9, 0.3, 2.7));
      result = result * 0.84 + c * 0.16;
    }

    return result;
  }

  vec3 distantGalaxy(
    vec3 ray,
    vec3 axis,
    float radius,
    float tilt,
    vec3 tint
  ) {
    float facing = dot(ray, axis);
    if (facing < 0.965) return vec3(0.0);

    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), axis));
    vec3 up = normalize(cross(axis, right));

    vec2 p = vec2(dot(ray, right), dot(ray, up)) / radius;
    p = rotate2(tilt) * p;
    p.y *= 2.85;

    float r = length(p);
    float a = atan(p.y, p.x);
    float spiral = sin(a * 2.0 + log(0.018 + r) * 6.4);
    float arms = pow(max(0.0, spiral * 0.5 + 0.5), 3.0);

    float dust = field(p * 0.31 + vec2(0.13, 0.78)).g;
    float disk = exp(-r * 2.9) * (0.37 + arms * dust * 1.24);
    float core = exp(-r * r * 68.0);

    return tint * disk * 0.82 + vec3(1.0, 0.83, 0.64) * core * 0.67;
  }

  void main() {
    vec3 ray = normalize(vDirection);

    float latitude = dot(ray, uLaneNormal);
    float longitude = dot(ray, uLaneAxis);
    float horizon = 0.5 + 0.5 * ray.y;

    vec3 base = mix(uSky * 0.78, uHorizon * 0.43,
      pow(1.0 - abs(horizon * 2.0 - 1.0), 2.0));

    base += uCloudB * (0.022 + 0.035 * max(ray.y, 0.0));

    vec3 p = ray * uScale + uOrigin;
    p.xy += vec2(uTime * 0.00073, uTime * 0.00041);

    float n0 = mappedNoise(p * 0.72);
    float n1 = mappedNoise(p.yzx * 1.42 + vec3(0.7, 0.2, 0.9));
    float n2 = mappedNoise(p.zxy * 1.13 + vec3(0.3, -0.47, 1.5));

    vec3 warp = vec3(n0, n1, n2) - 0.5;
    vec3 q = p + warp * 0.56;

    float large = turbulence(q * 1.13);
    float fine = turbulence(q * 2.67 + warp * 0.63);

    float ridge = field(vec2(
      q.x * 0.51 - q.z * 0.24,
      q.y * 0.47 + q.z * 0.36
    ) + warp.xy * 0.34).b;

    float offset = latitude + (n0 - 0.5) * 0.39 +
      (n1 - 0.5) * 0.18 +
      sin(longitude * 5.3 + uSeed) * 0.029;

    float band = exp(-offset * offset * 9.6);
    float broadBand = exp(-offset * offset * 2.9);

    float cloud = smoothstep(0.26, 0.72,
      large * 0.65 + fine * 0.35);

    float filaments = pow(
      max(0.0, 1.0 - abs(large - 0.53) * 4.3),
      3.6
    );

    float brightEdge = smoothstep(
      0.44, 0.83,
      fine * 0.59 + ridge * 0.41
    );

    float lane = smoothstep(
      0.39, 0.73,
      n1 * 0.52 + n2 * 0.26 + ridge * 0.22
    );

    vec3 tint = mix(uCloudA, uCloudB,
      smoothstep(0.26, 0.74, n0 * 0.66 + n2 * 0.34));

    vec3 nebula = tint * (
      0.095 + broadBand * cloud * 0.54 +
      band * cloud * 0.79
    );

    vec3 hotCloud = mix(uCloudA, uDust, 0.47);

    nebula += hotCloud * (
      filaments * brightEdge * band * 0.49 +
      brightEdge * brightEdge * broadBand * 0.32
    );

    nebula += uCloudB * (
      ridge * ridge * 0.18 +
      pow(max(fine, 0.0), 4.0) * 0.7
    );

    float dustLane = exp(-pow(
      abs(offset + (fine - 0.5) * 0.115) * 24.0, 1.45
    ));

    float dark = dustLane * (0.21 + lane * 0.59);
    nebula *= 1.0 - dark;

    float brightLane = exp(-pow(
      abs(offset - 0.044 + (fine - 0.5) * 0.092) * 27.0, 1.4
    ));

    nebula += uDust * brightLane * (
      0.035 + ridge * 0.11
    );

    vec3 result = base + nebula;

    float sunDot = clamp(dot(ray, uSunDirection), -1.0, 1.0);
    float sunDistance = sqrt(max(0.0, 2.0 - 2.0 * sunDot));

    float halo = exp(-sunDistance * 4.8) * 0.31 +
      exp(-sunDistance * 15.7) * 0.49;

    vec3 sunRight = normalize(cross(
      vec3(0.0, 1.0, 0.0), uSunDirection
    ));

    vec3 sunUp = normalize(cross(uSunDirection, sunRight));

    vec2 sunP = vec2(dot(ray, sunRight), dot(ray, sunUp));
    float sunAngle = atan(sunP.y, sunP.x);

    float shafts = field(vec2(
      cos(sunAngle) * 0.44 + 0.5,
      sin(sunAngle) * 0.44 + 0.5
    ) + vec2(uSeed, 0.137)).r;

    shafts = pow(smoothstep(0.25, 0.8, shafts), 2.1);

    float beam = shafts *
      exp(-sunDistance * 4.1) *
      smoothstep(0.005, 0.13, sunDistance);

    result += uSunColor * (
      halo + beam * (0.15 + 0.24 * lane)
    ) * uSunStrength;

    if (uQuality > 0.5) {
      result += distantGalaxy(
        ray, uGalaxyA, 0.064, 0.54,
        mix(uCloudB, vec3(0.73, 0.8, 1.0), 0.35)
      );

      result += distantGalaxy(
        ray, uGalaxyB, 0.034, -0.73,
        mix(uDust, vec3(0.89, 0.9, 1.0), 0.39)
      );
    }

    if (uQuality > 1.5) {
      float high = mappedNoise(q * 7.4);
      float wisps = smoothstep(0.48, 0.74, high);
      result += tint * wisps * brightEdge * band * 0.11;
    }

    float redStage = smoothstep(2.2, 2.9, uStage);

    result += vec3(0.11, 0.017, 0.006) *
      redStage * pow(max(0.0, 1.0 - abs(latitude)), 4.0);

    float grain = hash21(gl_FragCoord.xy + uSeed * 193.7) - 0.5;

    result += grain * 0.0014;
    result *= uBrightness * (1.0 + uCinematic * 0.035);

    gl_FragColor = vec4(max(result, vec3(0.0007)), 1.0);
  }
`;

export function buildNebulaMaterial(options = {}) {
  const stage = getStage(stageNumber(options.stage ?? 1));
  const palette = options.palette ?? stage.palette;

  const ownsNoise = !options.noise && !options.atlas;
  const noise = options.noise ?? options.atlas ??
    generateNoiseAtlas(options.seed ?? DEFAULT_SEED);

  const material = new THREE.ShaderMaterial({
    name: 'Nine More Minutes • turbulent stellar nursery',
    uniforms: {
      uNoise: { value: noise },
      uSky: { value: color(palette.sky, 0x151c40) },
      uHorizon: { value: color(palette.horizon, 0x57316b) },
      uCloudA: { value: color(palette.nebula, 0xa84978) },
      uCloudB: { value: color(palette.nebula2, 0x3957aa) },
      uDust: { value: color(palette.dust, 0xffc174) },
      uSunColor: { value: color(palette.sun, 0xffce81) },

      uSunDirection: {
        value: direction(stage.sunDirection, [-0.53, 0.39, -0.75])
      },

      uLaneNormal: { value: direction([0.27, 0.94, 0.19]) },
      uLaneAxis: { value: direction([0.9, -0.21, -0.35]) },
      uOrigin: { value: new V3(0.73, -0.39, 1.17) },

      uGalaxyA: { value: direction([-0.43, 0.24, -0.88]) },
      uGalaxyB: { value: direction([0.59, -0.27, -0.76]) },

      uTime: { value: 0 },
      uScale: { value: stage.nebulaScale ?? 1.65 },
      uBrightness: { value: options.brightness ?? 0.87 },
      uSunStrength: { value: 1 },
      uCinematic: { value: 0 },
      uQuality: { value: qualityLevel(options.quality) },
      uSeed: { value: ((options.seed ?? DEFAULT_SEED) >>> 0) / 4294967296 },
      uStage: { value: stage.id }
    },

    vertexShader: SKY_VERTEX,
    fragmentShader: NEBULA_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    fog: false,
    transparent: false,
    blending: THREE.NoBlending,
    toneMapped: false
  });

  if (ownsNoise) {
    material.addEventListener('dispose', () => noise.dispose());
  }

  return material;
}

const STAR_VERTEX = `
  attribute float starSize;
  attribute float phase;
  attribute float magnitude;
  attribute vec3 starTint;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uIntensity;
  uniform float uSpeed;
  uniform float uFovScale;

  varying vec3 vColor;
  varying float vMagnitude;
  varying float vBright;

  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vec4 clip = projectionMatrix * view;

    float flicker =
      0.93 +
      0.052 * sin(uTime * (1.13 + magnitude * 0.37) + phase) +
      0.018 * sin(uTime * 3.4 + phase * 1.73);

    float bright = smoothstep(1.1, 3.9, magnitude);

    vColor = starTint * magnitude * flicker * uIntensity;
    vMagnitude = magnitude;
    vBright = bright;

    float diameter = starSize * uPixelRatio *
      clamp(uFovScale, 0.72, 1.65);

    gl_PointSize = clamp(
      diameter * (1.0 + bright * 1.72 + uSpeed * 0.025),
      0.85, 19.0
    );

    gl_Position = clip;
  }
`;

const STAR_FRAGMENT = `
  varying vec3 vColor;
  varying float vMagnitude;
  varying float vBright;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float rr = dot(p, p);

    if (rr > 1.0) discard;

    float pointCore = exp(-rr * mix(3.2, 17.0, vBright));
    float aura = exp(-rr * 4.6) * vBright * 0.27;

    float crossA = exp(-abs(p.x) * 33.0 - abs(p.y) * 3.6);
    float crossB = exp(-abs(p.y) * 34.0 - abs(p.x) * 4.7);

    float sparkle = (crossA + crossB) * vBright * 0.38;
    float energy = (pointCore + aura + sparkle) *
      (1.0 - smoothstep(0.72, 1.0, rr));

    gl_FragColor = vec4(vColor * energy, 1.0);
  }
`;

function randomDirection(rng, out) {
  const z = rng.signed();
  const a = rng.angle();
  const r = Math.sqrt(Math.max(0, 1 - z * z));

  return out.set(
    r * Math.cos(a), z, r * Math.sin(a)
  );
}

// Geometry contains complete per-star optical properties. Every prefix
// contains both bright navigational stars and dim clustered dust so reducing
// the draw range does not remove the visual hierarchy.
export function generateStarfield(seed = DEFAULT_SEED, count = 12500) {
  const options = typeof seed === 'object'
    ? seed : { seed, count };

  const rng = createRandom(options.seed ?? DEFAULT_SEED);

  const total = Math.max(
    1, Math.floor(options.count ?? count ?? 12500)
  );

  const radius = options.radius ?? STAR_DISTANCE;

  const positions = new Float32Array(total * 3);
  const tints = new Float32Array(total * 3);
  const sizes = new Float32Array(total);
  const magnitudes = new Float32Array(total);
  const phases = new Float32Array(total);

  const palette = [
    new C(0xaacbff),
    new C(0xd3e7ff),
    new C(0xfff4dc),
    new C(0xffd0a2),
    new C(0x95e5ff),
    new C(0xe4d2ff),
    new C(0xffa88f)
  ];

  const clusters = [];

  for (let i = 0; i < 29; i++) {
    const center = randomDirection(rng, new V3());

    if (i < 14) {
      center.z = -Math.abs(center.z) - 0.41;
      center.normalize();
    }

    const basisA = new V3().crossVectors(
      center,
      Math.abs(center.y) > 0.92
        ? new V3(1, 0, 0)
        : new V3(0, 1, 0)
    ).normalize();

    const basisB = new V3().crossVectors(center, basisA).normalize();

    clusters.push({
      center,
      basisA,
      basisB,
      width: rng.range(0.019, 0.144),
      aspect: rng.range(0.28, 0.9)
    });
  }

  const laneNormal = direction([0.27, 0.94, 0.19]);
  const d = new V3();
  const tint = new C();

  for (let i = 0; i < total; i++) {
    const mode = rng();
    let clustered = false;

    if (mode < 0.27) {
      const cluster = rng.pick(clusters);
      const angle = rng.angle();
      const r = cluster.width *
        Math.sqrt(-2 * Math.log(Math.max(0.00001, rng()))) * 0.73;

      d.copy(cluster.center)
        .addScaledVector(cluster.basisA, Math.cos(angle) * r)
        .addScaledVector(cluster.basisB, Math.sin(angle) * r * cluster.aspect)
        .normalize();

      clustered = true;
    } else if (mode < 0.55) {
      randomDirection(rng, d);
      d.addScaledVector(laneNormal, -d.dot(laneNormal) * rng.range(0.67, 0.96));

      if (d.lengthSq() < 0.0001) d.set(0.5, 0.1, -0.8);
      d.normalize();
    } else {
      randomDirection(rng, d);
    }

    const variation = rng.range(0.968, 1.026);
    d.multiplyScalar(radius * variation);
    d.toArray(positions, i * 3);

    const rare = Math.pow(rng(), 13);
    const bright = Math.pow(rng(), 4.5);

    magnitudes[i] =
      (0.25 + bright * 1.14 + rare * 4.55) *
      (clustered ? 0.79 : 1);

    sizes[i] = 0.88 + Math.pow(rng(), 2.3) * 1.32 +
      rare * 1.32 + bright * 0.4;

    phases[i] = rng.angle();

    tint.copy(rng.pick(palette));
    tint.lerp(new C(0xffffff), rng.range(0.04, 0.39));

    tints[i * 3] = tint.r;
    tints[i * 3 + 1] = tint.g;
    tints[i * 3 + 2] = tint.b;
  }

  const geometry = new THREE.BufferGeometry();

  geometry.setAttribute(
    'position', new THREE.BufferAttribute(positions, 3)
  );

  geometry.setAttribute(
    'starTint', new THREE.BufferAttribute(tints, 3)
  );

  geometry.setAttribute(
    'starSize', new THREE.BufferAttribute(sizes, 1)
  );

  geometry.setAttribute(
    'magnitude', new THREE.BufferAttribute(magnitudes, 1)
  );

  geometry.setAttribute(
    'phase', new THREE.BufferAttribute(phases, 1)
  );

  geometry.boundingSphere = new THREE.Sphere(new V3(), radius * 1.04);
  geometry.name = 'Meridian sky • clustered stars';
  geometry.userData.starCount = total;

  return geometry;
}

function starMaterial() {
  return new THREE.ShaderMaterial({
    name: 'Meridian sky • diffraction stars',
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uIntensity: { value: 1 },
      uSpeed: { value: 0 },
      uFovScale: { value: 1 }
    },
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: false
  });
}

const PLANET_VERTEX = `
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalWorld;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vLocal = position;
    vWorld = world.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);

    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const PLANET_FRAGMENT = `
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalWorld;

  uniform vec3 uColor0;
  uniform vec3 uColor1;
  uniform vec3 uColor2;
  uniform vec3 uColor3;
  uniform vec3 uAtmosphere;
  uniform vec3 uLightDirection;
  uniform vec3 uRingNormal;
  uniform vec3 uPlanetCenter;

  uniform float uTime;
  uniform float uKind;
  uniform float uSeed;
  uniform float uQuality;
  uniform float uRadius;
  uniform float uRingInner;
  uniform float uRingOuter;
  uniform float uRingOpacity;
  uniform float uBrightness;
  uniform float uEclipse;

  ${NOISE_GLSL}

  vec3 palette(float f) {
    float k = clamp(f, 0.0, 1.0);

    vec3 lower = mix(uColor0, uColor1, smoothstep(0.0, 0.39, k));
    vec3 middle = mix(lower, uColor2, smoothstep(0.28, 0.74, k));

    return mix(middle, uColor3, smoothstep(0.67, 1.0, k));
  }

  float field3(vec3 p) {
    return mappedNoise(p + vec3(uSeed * 0.37, uSeed, 0.17));
  }

  vec3 gasSurface(vec3 p) {
    float latitude = asin(clamp(p.y, -1.0, 1.0));
    float flow = uTime * 0.0017;

    vec3 q = p;
    q.xz = rotate2(flow + sin(latitude * 8.7) * 0.11) * q.xz;

    float distortion = field3(q * 2.32);
    float swirls = field3(q * 5.74 + distortion * 0.64);

    float l = latitude +
      (distortion - 0.5) * 0.084 +
      (swirls - 0.5) * 0.026;

    float broad = 0.5 + 0.5 * sin(l * 15.1 + sin(l * 7.9) * 1.6);
    float medium = 0.5 + 0.5 * sin(l * 43.3 + distortion * 3.6);
    float fine = 0.5 + 0.5 * sin(l * 147.0 + swirls * 5.1);

    float storms = smoothstep(0.48, 0.79,
      field3(q * 7.9 + swirls * 0.27));

    float bands =
      0.19 + broad * 0.31 +
      medium * 0.17 + fine * 0.055 +
      distortion * 0.19 + storms * 0.14;

    vec3 base = palette(bands);

    vec3 stormAxis = normalize(vec3(-0.32, -0.19, 0.93));
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), stormAxis));
    vec3 up = normalize(cross(stormAxis, right));

    vec2 ellipse = vec2(dot(q, right), dot(q, up)) /
      vec2(0.205, 0.078);

    float stormR = length(ellipse);
    float stormA = atan(ellipse.y, ellipse.x);

    float mask = (1.0 - smoothstep(0.75, 1.36, stormR)) *
      smoothstep(0.7, 0.91, dot(q, stormAxis));

    float vortex = sin(stormR * 18.0 - stormA * 2.0 +
      distortion * 6.7 + uTime * 0.043);

    vec3 storm = mix(
      uColor0, uColor3,
      0.44 + vortex * 0.18 + storms * 0.14
    );

    base = mix(base, storm, mask * 0.69);

    if (uQuality > 1.5) {
      float wisps = field3(q * 17.2 + distortion);
      base *= 0.93 + wisps * 0.14;
    }

    return base;
  }

  vec3 iceSurface(vec3 p) {
    float continents = field3(p * 1.75);
    float glaciers = field3(p * 4.8 + continents * 0.6);
    float detail = field3(p * 12.63 + glaciers * 0.74);

    float ice = smoothstep(0.31, 0.69,
      continents * 0.51 + glaciers * 0.34 + detail * 0.15);

    vec3 ground = palette(0.14 + ice * 0.67 + detail * 0.16);

    float fracture = 1.0 - smoothstep(
      0.005, 0.029, abs(glaciers - 0.48 + (detail - 0.5) * 0.12)
    );

    float polar = smoothstep(0.49, 0.94,
      abs(p.y) + (continents - 0.5) * 0.23);

    ground = mix(ground, uColor3, polar * 0.67);
    ground *= 1.0 - fracture * 0.31;

    float cloud = smoothstep(0.55, 0.73,
      field3(p * 3.9 + vec3(uTime * 0.002, 0.0, 0.0)));

    return mix(ground, uColor3, cloud * 0.36);
  }

  vec3 exchangeSurface(vec3 p) {
    float longitude = atan(p.z, p.x);
    float latitude = asin(clamp(p.y, -1.0, 1.0));

    vec2 plates = vec2(
      longitude / 6.28318530718 * 79.0,
      latitude / 3.14159265359 * 43.0
    );

    plates.x += floor(plates.y) * 0.37;

    vec2 cell = floor(plates);
    vec2 f = fract(plates);

    float separation = min(
      min(f.x, 1.0 - f.x),
      min(f.y, 1.0 - f.y)
    );

    float panel = smoothstep(0.004, 0.031, separation);
    float randomPanel = hash21(cell + uSeed * 27.1);
    float density = field3(p * 2.18);

    float latitudeLine = abs(sin(latitude * 13.0));
    float collectors = 1.0 - smoothstep(0.011, 0.027, latitudeLine);
    float lamps = step(0.78, randomPanel) *
      (1.0 - smoothstep(0.014, 0.057, abs(f.y - 0.5)));

    vec3 base = mix(uColor0, uColor1,
      (0.11 + randomPanel * 0.35) * panel);

    base *= 0.51 + density * 0.67;
    base += uColor2 * collectors * (0.21 + density * 0.46);
    base += uColor3 * lamps * 0.46;

    return base;
  }

  float ringShadow(vec3 n) {
    float denominator = dot(uLightDirection, uRingNormal);

    if (abs(denominator) < 0.009 || uRingOpacity < 0.001) return 0.0;

    float t = -dot(n, uRingNormal) / denominator;

    if (t <= 0.0) return 0.0;

    vec3 hit = n + uLightDirection * t;
    float r = length(hit);

    float mask = smoothstep(uRingInner, uRingInner + 0.024, r) *
      (1.0 - smoothstep(uRingOuter - 0.034, uRingOuter, r));

    float bands = field(vec2(r * 3.12, 0.198)).r;
    float gap = 1.0 - smoothstep(0.01, 0.026,
      abs(r - mix(uRingInner, uRingOuter, 0.65)));

    return mask * (0.36 + bands * 0.52) *
      (1.0 - gap * 0.86) * uRingOpacity;
  }

  void main() {
    vec3 p = normalize(vLocal);
    vec3 n = normalize(vNormalWorld);
    vec3 view = normalize(cameraPosition - vWorld);

    vec3 surface;

    if (uKind < 0.5) {
      surface = gasSurface(p);
    } else if (uKind < 1.5) {
      surface = iceSurface(p);
    } else {
      surface = exchangeSurface(p);
    }

    float facing = clamp(dot(n, view), 0.0, 1.0);
    float ndl = dot(n, uLightDirection);

    float diffuse = smoothstep(-0.21, 0.69, ndl);
    float terminator = exp(-abs(ndl) * 13.2);
    float shadow = ringShadow(n);

    vec3 ambient = vec3(0.087, 0.11, 0.18);
    vec3 radiance = surface * (
      ambient + (0.17 + 0.97 * diffuse) *
      (1.0 - shadow * 0.7)
    );

    float rim = pow(1.0 - facing, 3.1);
    float thinRim = pow(1.0 - facing, 9.4);

    radiance += uAtmosphere *
      (rim * 0.48 + thinRim * 0.71) *
      (0.34 + diffuse * 0.66);

    radiance += uColor2 * terminator * 0.047;

    if (uKind > 0.5 && uKind < 1.5) {
      vec3 halfVector = normalize(view + uLightDirection);
      float sparkle = pow(max(0.0, dot(n, halfVector)), 49.0);

      radiance += uColor3 * sparkle * 0.43 * diffuse;
    }

    if (uKind > 1.5) {
      radiance += surface * 0.18;
      radiance *= 1.0 - 0.47 * uEclipse;
      radiance += uAtmosphere * thinRim * (0.59 + uEclipse);
    }

    gl_FragColor = vec4(radiance * uBrightness, 1.0);
  }
`;

function planetKind(source, stage = 1) {
  const kind = source?.kind ?? source?.type ?? source;

  if (typeof kind === 'number') return clamp(kind, 0, 2);
  if (kind === 'gas' || kind === 'giant') return 0;
  if (kind === 'ice' || kind === 'icy' || kind === 'frozen') return 1;
  if (kind === 'industrial' || kind === 'exchange' ||
    kind === 'eclipse' || kind === 'machine') return 2;

  return stage - 1;
}

function planetColors(source, stage) {
  const fallbacks = [
    [0x762e42, 0xd87049, 0xffbe67, 0xffe6ac],
    [0x132d62, 0x2d779d, 0x7acfe2, 0xe3faff],
    [0x251126, 0x692636, 0xe05132, 0xffb851]
  ];

  const values = source?.colors ?? fallbacks[stage - 1];

  return Array.from({ length: 4 }, (_, i) =>
    color(values[i], fallbacks[stage - 1][i])
  );
}

function ringBounds(source) {
  const rings = source?.rings;

  if (Array.isArray(rings)) {
    return [
      Math.max(1.03, rings[0] ?? 1.2),
      Math.max(1.1, rings[1] ?? 2.1)
    ];
  }

  return [
    Math.max(1.03, rings?.inner ?? 1.19),
    Math.max(1.1, rings?.outer ?? 2.18)
  ];
}

export function buildPlanetMaterial(options = {}) {
  const id = stageNumber(options.stage ?? 1);
  const stage = getStage(id);
  const planet = options.planet ?? stage.planet ?? {};
  const colors = planetColors(planet, id);

  const rings = ringBounds(planet);
  const ownsNoise = !options.noise && !options.atlas;
  const noise = options.noise ?? options.atlas ??
    generateNoiseAtlas(options.seed ?? DEFAULT_SEED);

  const material = new THREE.ShaderMaterial({
    name: `Celestial body • ${planet.name ?? stage.name}`,
    uniforms: {
      uNoise: { value: noise },
      uColor0: { value: colors[0] },
      uColor1: { value: colors[1] },
      uColor2: { value: colors[2] },
      uColor3: { value: colors[3] },
      uAtmosphere: {
        value: color(
          options.atmosphere ?? stage.palette?.rim,
          id === 1 ? 0xffab56 : 0x72dbff
        )
      },
      uLightDirection: {
        value: direction(options.lightDirection ?? stage.sunDirection)
      },
      uRingNormal: { value: direction([0.14, 0.93, 0.34]) },
      uPlanetCenter: { value: new V3() },
      uRadius: { value: options.radius ?? 1 },
      uRingInner: { value: rings[0] },
      uRingOuter: { value: rings[1] },
      uRingOpacity: { value: 0.73 },
      uKind: { value: planetKind(planet, id) },
      uTime: { value: 0 },
      uQuality: { value: qualityLevel(options.quality) },
      uSeed: {
        value: ((options.seed ?? stage.seed ?? DEFAULT_SEED) >>> 0) / 4294967296
      },
      uBrightness: { value: options.brightness ?? 1 },
      uEclipse: { value: id === 3 ? 1 : 0 }
    },
    vertexShader: PLANET_VERTEX,
    fragmentShader: PLANET_FRAGMENT,
    depthWrite: true,
    depthTest: true,
    side: THREE.FrontSide,
    fog: false,
    toneMapped: false
  });

  if (ownsNoise) {
    material.addEventListener('dispose', () => noise.dispose());
  }

  return material;
}

const RING_VERTEX = `
  varying vec3 vWorld;
  varying vec2 vPlane;

  void main() {
    vPlane = position.xy;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const RING_FRAGMENT = `
  varying vec3 vWorld;
  varying vec2 vPlane;

  uniform vec3 uLightDirection;
  uniform vec3 uPlanetCenter;
  uniform vec3 uTintA;
  uniform vec3 uTintB;
  uniform vec3 uTintC;
  uniform vec3 uRingNormal;

  uniform float uRadius;
  uniform float uInner;
  uniform float uOuter;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;
  uniform float uKind;

  ${NOISE_GLSL}

  float gap(float radius, float at, float width) {
    float distance = abs(radius - at);

    return smoothstep(
      width,
      width + max(0.001, fwidth(radius) * 1.1),
      distance
    );
  }

  void main() {
    float radius = length(vPlane);
    float normalizedRadius = (radius - uInner) / max(0.001, uOuter - uInner);

    if (normalizedRadius < 0.0 || normalizedRadius > 1.0) discard;

    float angle = atan(vPlane.y, vPlane.x);

    float wide = field(vec2(
      radius * 1.87 + uSeed * 0.7,
      0.392
    )).r;

    float narrow = field(vec2(
      radius * 7.29 + uSeed * 1.8,
      0.766
    )).g;

    float fine = field(vec2(
      radius * 17.7,
      0.117 + uSeed
    )).a;

    float frequency = min(870.0, 1.5 / max(0.0001, fwidth(radius)));

    float grooves =
      0.5 + 0.5 * sin(radius * frequency +
        wide * 5.2 + narrow * 2.1);

    float density = 0.25 + 0.48 * wide + 0.19 * narrow +
      0.055 * fine + 0.062 * grooves;

    float gaps =
      gap(normalizedRadius, 0.185, 0.012) *
      gap(normalizedRadius, 0.414, 0.006) *
      gap(normalizedRadius, 0.648, 0.027) *
      gap(normalizedRadius, 0.736, 0.005) *
      gap(normalizedRadius, 0.873, 0.009);

    float outerBand = smoothstep(0.6, 0.74, normalizedRadius);
    float edge =
      smoothstep(0.0, 0.017, normalizedRadius) *
      (1.0 - smoothstep(0.966, 1.0, normalizedRadius));

    float angularVariation = field(vec2(
      cos(angle + uTime * 0.0011),
      sin(angle + uTime * 0.0011)
    ) * 0.44 + radius * 0.17).r;

    vec3 tint = mix(uTintA, uTintB,
      clamp(wide * 0.76 + outerBand * 0.28, 0.0, 1.0));

    tint = mix(tint, uTintC,
      smoothstep(0.46, 0.82, narrow) * 0.45);

    vec3 centerToFragment = vWorld - uPlanetCenter;
    float along = dot(centerToFragment, uLightDirection);
    vec3 perpendicular = centerToFragment - uLightDirection * along;

    float distanceToShadow = length(perpendicular) / max(uRadius, 0.001);

    float shadow = (1.0 - smoothstep(0.942, 1.075, distanceToShadow)) *
      (1.0 - smoothstep(-0.1, 0.01, along / max(uRadius, 0.001)));

    vec3 view = normalize(cameraPosition - vWorld);
    float forwardScatter = pow(max(0.0, dot(-view, uLightDirection)), 4.0);

    float light = 0.59 + 0.35 *
      abs(dot(uRingNormal, uLightDirection)) +
      forwardScatter * 0.41;

    vec3 radiance = tint * (
      0.61 + density * 0.76 + angularVariation * 0.13
    ) * light * (1.0 - shadow * 0.77);

    float alpha = density * edge * gaps * uOpacity;
    alpha *= 0.83 + angularVariation * 0.24;

    if (uKind > 1.5) {
      float segment = fract(angle / 6.28318530718 * 74.0);
      float cut = smoothstep(0.0, 0.04, segment) *
        (1.0 - smoothstep(0.93, 1.0, segment));

      alpha *= 0.49 + cut * 0.51;

      float machinery = step(0.73,
        hash21(vec2(floor(angle * 29.0), floor(radius * 19.0))));

      radiance += uTintC * machinery * 0.17;
    }

    if (alpha < 0.003) discard;

    gl_FragColor = vec4(radiance, clamp(alpha, 0.0, 0.94));
  }
`;

export function buildRingMaterial(options = {}) {
  const id = stageNumber(options.stage ?? 1);
  const stage = getStage(id);
  const planet = options.planet ?? stage.planet ?? {};
  const colors = planetColors(planet, id);
  const rings = ringBounds(planet);

  const ownsNoise = !options.noise && !options.atlas;
  const noise = options.noise ?? options.atlas ??
    generateNoiseAtlas(options.seed ?? DEFAULT_SEED);

  const material = new THREE.ShaderMaterial({
    name: `Orbital rings • ${planet.name ?? stage.name}`,
    uniforms: {
      uNoise: { value: noise },

      uLightDirection: {
        value: direction(options.lightDirection ?? stage.sunDirection)
      },

      uPlanetCenter: { value: new V3() },
      uRingNormal: { value: direction([0.14, 0.93, 0.34]) },
      uRadius: { value: options.radius ?? 1 },

      uTintA: { value: colors[1].clone().multiplyScalar(0.77) },
      uTintB: { value: colors[2].clone() },
      uTintC: { value: colors[3].clone() },

      uInner: { value: options.inner ?? rings[0] },
      uOuter: { value: options.outer ?? rings[1] },

      uTime: { value: 0 },
      uOpacity: { value: options.opacity ?? 0.76 },
      uSeed: {
        value: ((options.seed ?? stage.seed ?? DEFAULT_SEED) >>> 0) / 4294967296
      },
      uKind: { value: planetKind(planet, id) }
    },
    vertexShader: RING_VERTEX,
    fragmentShader: RING_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: false,
    toneMapped: false
  });

  material.forceSinglePass = true;

  if (ownsNoise) {
    material.addEventListener('dispose', () => noise.dispose());
  }

  return material;
}

const ATMOSPHERE_VERTEX = `
  varying vec3 vNormalWorld;
  varying vec3 vWorld;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const ATMOSPHERE_FRAGMENT = `
  varying vec3 vNormalWorld;
  varying vec3 vWorld;

  uniform vec3 uTint;
  uniform vec3 uWarm;
  uniform vec3 uLightDirection;
  uniform vec3 uCenter;
  uniform float uRadius;
  uniform float uIntensity;
  uniform float uEclipse;

  void main() {
    vec3 ray = normalize(vWorld - cameraPosition);
    vec3 toCenter = uCenter - cameraPosition;

    float closest = dot(ray, toCenter);
    float distance = length(toCenter - ray * closest);
    float h = distance / max(0.001, uRadius);

    vec3 n = normalize(vNormalWorld);

    float sun = smoothstep(-0.54, 0.69, dot(n, uLightDirection));
    float outer = max(0.0, h - 1.0);

    float glow = exp(-outer * 68.0) * 0.48 +
      exp(-outer * 24.0) * 0.19;

    float edge = 1.0 - smoothstep(1.041, 1.083, h);

    vec3 tint = mix(uTint, uWarm, sun * 0.59);
    float lit = 0.39 + sun * 0.61;

    vec3 result = tint * glow * edge * lit *
      uIntensity * (1.0 + uEclipse * 0.61);

    gl_FragColor = vec4(result, 1.0);
  }
`;

function atmosphereMaterial(stage) {
  return new THREE.ShaderMaterial({
    name: 'Planet • atmospheric scattering',
    uniforms: {
      uTint: { value: color(stage.palette?.rim, 0x8bdfff) },
      uWarm: { value: color(stage.palette?.sun, 0xffce79) },
      uLightDirection: { value: direction(stage.sunDirection) },
      uCenter: { value: new V3() },
      uRadius: { value: 1 },
      uIntensity: { value: 1 },
      uEclipse: { value: stage.id === 3 ? 1 : 0 }
    },
    vertexShader: ATMOSPHERE_VERTEX,
    fragmentShader: ATMOSPHERE_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false
  });
}

const SUN_VERTEX = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SUN_FRAGMENT = `
  varying vec2 vUv;

  uniform sampler2D uNoise;
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uStrength;
  uniform float uCore;
  uniform float uEclipse;
  uniform float uAspect;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);

    if (r >= 1.0) discard;

    float a = atan(p.y, p.x);

    vec2 direction = vec2(cos(a), sin(a));

    float turbulence = texture2D(
      uNoise, direction * 0.31 + vec2(
        0.49 + uTime * 0.006,
        0.39 - uTime * 0.003
      )
    ).g;

    float fine = texture2D(
      uNoise, direction * 0.99 +
        vec2(r * 0.81 - uTime * 0.013, 0.73)
    ).b;

    float radius = uCore * (
      0.99 + 0.035 * sin(a * 13.0 + uTime * 1.4) +
      turbulence * 0.045
    );

    float disc = 1.0 - smoothstep(radius - 0.007, radius + 0.004, r);

    float corona = exp(-max(0.0, r - radius) *
      (13.0 - turbulence * 5.0));

    float plumes = pow(
      clamp(turbulence * 0.79 + fine * 0.44, 0.0, 1.0), 3.1
    );

    float outer = exp(-r * 4.8) *
      (0.14 + plumes * 0.58);

    float spikes =
      pow(max(0.0, cos(a * 6.0 + 0.23)), 45.0) *
      exp(-r * 6.8) * 0.26;

    float horizontal = exp(-abs(p.y) * 115.0) *
      exp(-abs(p.x) * 4.8) * 0.23;

    float core = disc * (1.0 - uEclipse);
    float rim = exp(-abs(r - radius) * 82.0);

    vec3 result =
      vec3(1.0, 0.87, 0.62) * core * 4.85 +
      uColor * (
        corona * (0.51 + plumes * 1.51) *
          (1.0 - disc * uEclipse) +
        outer + spikes + horizontal +
        rim * (1.12 + uEclipse * 1.59)
      );

    result *= 1.0 - smoothstep(0.72, 1.0, r);

    gl_FragColor = vec4(result * uStrength, 1.0);
  }
`;

function makeSun(noise, stage) {
  const geometry = new THREE.PlaneGeometry(2, 2);

  const material = new THREE.ShaderMaterial({
    name: 'The local sun • turbulent corona',
    uniforms: {
      uNoise: { value: noise },
      uColor: { value: color(stage.palette.sun, 0xffc96f) },
      uTime: { value: 0 },
      uStrength: { value: 1.1 },
      uCore: { value: 0.113 },
      uEclipse: { value: 0 },
      uAspect: { value: 1 }
    },
    vertexShader: SUN_VERTEX,
    fragmentShader: SUN_FRAGMENT,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false
  });

  const sun = new THREE.Mesh(geometry, material);
  sun.name = 'The sun • nine minutes before sunset';
  sun.frustumCulled = false;
  sun.renderOrder = -74;
  return sun;
}

function makePlanet(stage, noise, sphere, options) {
  const planet = stage.planet ?? {};
  const bounds = ringBounds(planet);

  const root = new THREE.Group();
  root.name = planet.name ?? `Stage ${stage.id} • planet`;

  const material = buildPlanetMaterial({
    stage: stage.id,
    planet,
    noise,
    quality: options.quality,
    seed: stage.seed
  });

  const surface = new THREE.Mesh(sphere, material);
  surface.name = `${root.name} • cloud deck`;
  surface.frustumCulled = false;
  surface.renderOrder = -85;
  root.add(surface);

  const atmosphere = new THREE.Mesh(
    sphere, atmosphereMaterial(stage)
  );

  atmosphere.name = `${root.name} • atmosphere`;
  atmosphere.scale.setScalar(1.084);
  atmosphere.frustumCulled = false;
  atmosphere.renderOrder = -73;
  root.add(atmosphere);

  const ringMaterial = buildRingMaterial({
    stage: stage.id,
    planet,
    noise,
    seed: stage.seed
  });

  const ringGeometry = new THREE.RingGeometry(
    bounds[0],
    Math.max(bounds[0] + 0.05, bounds[1]),
    160,
    4
  );

  const rings = new THREE.Mesh(ringGeometry, ringMaterial);
  rings.name = `${root.name} • orbital rings`;
  rings.frustumCulled = false;
  rings.renderOrder = -71;
  root.add(rings);

  const tilt = planet.tilt ?? -0.27;
  const inclination = planet.ringTilt ?? 0.22;

  const normal = new V3(
    -Math.sin(tilt) * Math.cos(inclination),
    Math.cos(tilt) * Math.cos(inclination),
    Math.sin(inclination)
  ).normalize();

  const quaternion = new THREE.Quaternion().setFromUnitVectors(
    new V3(0, 0, 1),
    normal
  );

  rings.quaternion.copy(quaternion);

  const axis = new V3(0, 1, 0);

  const axialRotation = new THREE.Quaternion().setFromUnitVectors(
    axis, normal
  );

  const spin = new THREE.Quaternion();

  const baseDirection = direction(
    planet.direction,
    stage.id === 1
      ? [0.38, 0.12, -0.91]
      : stage.id === 2
        ? [-0.32, 0.17, -0.93]
        : [0.26, -0.02, -0.96]
  );

  const angularRadius = clamp(planet.radius ?? 0.42, 0.08, 0.78);
  const distance = options.planetDistance ?? PLANET_DISTANCE;
  const radius = distance * Math.sin(angularRadius);

  const center = new V3();

  function update(frame, cameraPosition, sky, visibility) {
    const time = frame.simulationTime ?? frame.time ?? 0;
    const progress = sky.progress;
    const portrait = sky.portrait;

    root.visible = visibility > 0.001;

    if (!root.visible) return;

    const dir = sky.planetDirection;
    const drift = (progress - 0.5) * (stage.id === 3 ? 0.041 : 0.087);

    dir.copy(baseDirection);
    dir.x += drift * (stage.id === 2 ? -1 : 1);
    dir.y += Math.sin(progress * Math.PI + stage.id) * 0.022;

    // Keep the portrait's central silhouette quiet while the planet fills
    // the upper-right background behind the rocker and the waiting tug.
    if (portrait && stage.id === 1) {
      dir.x -= 0.035;
      dir.y += 0.061;
    }

    dir.normalize();

    const scale = Math.max(0.0001,
      visibility >= 0.999 ? 1 : smoother(0, 1, visibility)
    );

    const effectiveRadius = radius * scale;

    root.position.copy(dir).multiplyScalar(distance);
    root.scale.setScalar(effectiveRadius);

    center.copy(root.position).add(cameraPosition);

    const rotation = time * (stage.id === 3 ? 0.014 : 0.0067) +
      (stage.seed >>> 0) * 0.0000001;

    spin.setFromAxisAngle(axis, rotation);
    surface.quaternion.copy(axialRotation).multiply(spin);

    const p = material.uniforms;
    p.uTime.value = time;
    p.uLightDirection.value.copy(sky.lightDirection);
    p.uRadius.value = effectiveRadius;
    p.uPlanetCenter.value.copy(center);
    p.uRingNormal.value.copy(normal);
    p.uQuality.value = sky.quality;
    p.uBrightness.value = stage.id === 3 ? 0.83 : 1.02;
    p.uEclipse.value = stage.id === 3 ? 1 : 0;

    const opacity = planet.rings === false ? 0 :
      stage.id === 2 ? 0.83 : stage.id === 3 ? 0.51 : 0.68;

    p.uRingOpacity.value = opacity;

    const r = ringMaterial.uniforms;
    r.uTime.value = time;
    r.uLightDirection.value.copy(sky.lightDirection);
    r.uPlanetCenter.value.copy(center);
    r.uRingNormal.value.copy(normal);
    r.uRadius.value = effectiveRadius;
    r.uOpacity.value = opacity;

    rings.visible = opacity > 0 && visibility > 0.04;

    const a = atmosphere.material.uniforms;

    a.uCenter.value.copy(center);
    a.uRadius.value = effectiveRadius;
    a.uLightDirection.value.copy(sky.lightDirection);
    a.uIntensity.value = visibility * (stage.id === 2 ? 1.17 : 1);
    a.uEclipse.value = stage.id === 3 ? 1 : 0;

    atmosphere.visible = visibility > 0.04;
  }

  function dispose() {
    material.dispose();
    ringMaterial.dispose();
    ringGeometry.dispose();
    atmosphere.material.dispose();
    root.removeFromParent();
  }

  return {
    root, surface, mesh: surface, atmosphere,
    rings, material, ringMaterial,
    id: stage.id,
    center,
    direction: baseDirection,
    normal,
    radius,
    distance,
    update,
    dispose
  };
}

const DUST_VERTEX = `
  attribute float seed;
  attribute float size;
  attribute vec3 tint;

  uniform float uTime;
  uniform float uTravel;
  uniform float uSpeed;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vOpacity;
  varying float vSpeed;

  void main() {
    vec3 p = position;

    p.x = mod(p.x - uTravel * (0.12 + seed * 0.28) + 98.0, 196.0) - 98.0;
    p.y += sin(uTime * 0.21 + seed * 19.0) * 0.21;

    vec4 view = modelViewMatrix * vec4(p, 1.0);
    vec4 clip = projectionMatrix * view;

    float depth = max(0.1, -view.z);
    float visibility = smoothstep(9.0, 23.0, depth) *
      (1.0 - smoothstep(128.0, 176.0, depth));

    vOpacity = visibility * (0.27 + seed * 0.63);
    vColor = tint * (0.59 + seed * 0.74);
    vSpeed = uSpeed;

    gl_PointSize = clamp(
      size * uPixelRatio * 45.0 / depth * (1.0 + uSpeed * 0.31),
      0.8, 6.2
    );

    gl_Position = clip;
  }
`;

const DUST_FRAGMENT = `
  varying vec3 vColor;
  varying float vOpacity;
  varying float vSpeed;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    p.y *= 1.0 + vSpeed * 0.61;

    float d = dot(p, p);
    if (d > 1.0) discard;

    float alpha = exp(-d * 3.3) * (1.0 - smoothstep(0.6, 1.0, d));

    gl_FragColor = vec4(vColor * alpha * vOpacity, 1.0);
  }
`;

function buildDust(seed, count) {
  const rng = createRandom(seed);
  const geometry = new THREE.BufferGeometry();

  const p = new Float32Array(count * 3);
  const tint = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);

  const palette = [
    new C(0xffcf83),
    new C(0xffeac9),
    new C(0x7dc8ff),
    new C(0xa5a2ed)
  ];

  for (let i = 0; i < count; i++) {
    const x = rng.range(-98, 98);
    const y = rng.range(-48, 48);
    const z = rng.range(-147, -12);

    p[i * 3] = x;
    p[i * 3 + 1] = y;
    p[i * 3 + 2] = z;

    const c = rng.pick(palette);

    tint[i * 3] = c.r;
    tint[i * 3 + 1] = c.g;
    tint[i * 3 + 2] = c.b;

    sizes[i] = rng.range(0.87, 2.63);
    phases[i] = rng();
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(p, 3));
  geometry.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('seed', new THREE.BufferAttribute(phases, 1));

  const material = new THREE.ShaderMaterial({
    name: 'Interstellar dust • deep flight layers',
    uniforms: {
      uTime: { value: 0 },
      uTravel: { value: 0 },
      uSpeed: { value: 0 },
      uPixelRatio: { value: 1 }
    },
    vertexShader: DUST_VERTEX,
    fragmentShader: DUST_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: false
  });

  const dust = new THREE.Points(geometry, material);
  dust.name = 'Meridian sky • drifting interstellar dust';
  dust.renderOrder = -60;
  dust.frustumCulled = false;

  return dust;
}

const STAGE_SKIES = [
  {
    lane: [0.29, 0.937, 0.194],
    axis: [0.92, -0.23, -0.31],
    origin: [0.73, -0.39, 1.17],
    galaxyA: [-0.45, 0.21, -0.87],
    galaxyB: [0.57, -0.24, -0.78],
    brightness: 0.89,
    sunStrength: 1.02
  },
  {
    lane: [-0.57, 0.79, 0.17],
    axis: [0.78, 0.51, -0.37],
    origin: [-0.39, 1.16, -0.63],
    galaxyA: [0.31, 0.25, -0.917],
    galaxyB: [-0.48, -0.24, -0.84],
    brightness: 0.97,
    sunStrength: 0.77
  },
  {
    lane: [0.13, 0.976, -0.144],
    axis: [0.91, -0.18, -0.39],
    origin: [1.63, 0.77, -1.22],
    galaxyA: [-0.5, 0.17, -0.84],
    galaxyB: [0.59, 0.35, -0.73],
    brightness: 0.87,
    sunStrength: 1.14
  }
];

function readFlight(frame, presentation) {
  const value = frame.speedNormalized ?? frame.flight ??
    presentation.flight ?? 0;

  return clamp(
    typeof value === 'number' ? value : value?.strength ?? 0,
    0, 2
  );
}

function readDPR(renderer, options) {
  if (options.quality?.effectiveDPR != null) {
    return options.quality.effectiveDPR;
  }

  const canvas = renderer?.domElement;

  if (canvas?.clientHeight > 0 && canvas.height > 0) {
    return clamp(canvas.height / canvas.clientHeight, 0.45, 2.5);
  }

  return renderer?.getPixelRatio?.() ?? 1;
}

export function createSky(scene, renderer, options = {}) {
  if (!scene?.isObject3D) {
    throw new TypeError('createSky requires a Three.js scene.');
  }

  const seed = options.seed ?? DEFAULT_SEED;
  const rng = createRandom(seed);

  let quality = qualityLevel(options.quality);
  let currentStage = stageNumber(options.stage ?? 1);
  let previousStage = currentStage;
  let activeStage = getStage(currentStage);

  let transitionDuration = 0;
  let transitionTime = 0;
  let transitionProgress = 1;
  let lastTime = 0;
  let travel = 0;
  let disposed = false;

  const root = new THREE.Group();
  root.name = 'Nine More Minutes • celestial vault';
  root.matrixAutoUpdate = true;

  scene.add(root);

  const noise = options.noise ?? generateNoiseAtlas({
    seed: rng.fork('density').seed,
    size: options.noiseSize ?? 256
  });

  const nebulaMaterial = buildNebulaMaterial({
    stage: currentStage,
    noise,
    seed: rng.fork('nebula').seed,
    quality
  });

  const domeGeometry = new THREE.SphereGeometry(
    options.skyDistance ?? SKY_DISTANCE, 42, 26
  );

  const dome = new THREE.Mesh(domeGeometry, nebulaMaterial);
  dome.name = 'Sky vault • stars between the clouds';
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  dome.castShadow = false;
  dome.receiveShadow = false;
  root.add(dome);

  const maxStars = Math.max(
    1000, options.starCount ?? 14500
  );

  const starsGeometry = generateStarfield({
    seed: rng.fork('stars').seed,
    count: maxStars,
    radius: options.starDistance ?? STAR_DISTANCE
  });

  const stars = new THREE.Points(starsGeometry, starMaterial());
  stars.name = 'Sky vault • navigation stars';
  stars.frustumCulled = false;
  stars.renderOrder = -90;
  root.add(stars);

  const starVeilGeometry = generateStarfield({
    seed: rng.fork('faint stars').seed,
    count: Math.floor(maxStars * 0.54),
    radius: STAR_DISTANCE * 0.86
  });

  const starVeil = new THREE.Points(starVeilGeometry, starMaterial());
  starVeil.name = 'Sky vault • distant stellar dust';
  starVeil.frustumCulled = false;
  starVeil.rotation.set(0.23, -0.34, 0.57);
  starVeil.renderOrder = -89;
  root.add(starVeil);

  const planetSphere = new THREE.SphereGeometry(
    1,
    quality === 0 ? 64 : 96,
    quality === 0 ? 40 : 64
  );

  const planets = STAGES.map(stage => {
    const body = makePlanet(stage, noise, planetSphere, options);
    body.root.visible = stage.id === currentStage;
    root.add(body.root);
    return body;
  });

  const sun = makeSun(noise, activeStage);
  root.add(sun);

  const dustCount = Math.max(100, options.dustCount ?? 1950);
  const dust = buildDust(rng.fork('dust').seed, dustCount);
  root.add(dust);

  const cameraPosition = new V3();
  const cameraRotation = new THREE.Quaternion();
  const lightDirection = new V3();
  const targetSunDirection = new V3();
  const currentSunDirection = direction(activeStage.sunDirection);

  const tmpA = new V3();
  const tmpB = new V3();
  const tmpColor = new C();
  const tmpPreviousColor = new C();

  const skyState = {
    quality,
    progress: 0,
    portrait: true,
    planetDirection: new V3(),
    lightDirection
  };

  const uniforms = nebulaMaterial.uniforms;

  const startPalette = {
    sky: new C(),
    horizon: new C(),
    nebula: new C(),
    nebula2: new C(),
    dust: new C(),
    sun: new C()
  };

  const previousConfiguration = {
    lane: new V3(),
    axis: new V3(),
    origin: new V3(),
    sun: new V3(),
    galaxyA: new V3(),
    galaxyB: new V3(),
    scale: 1.6,
    brightness: 1,
    sunStrength: 1
  };

  function saveAppearance() {
    startPalette.sky.copy(uniforms.uSky.value);
    startPalette.horizon.copy(uniforms.uHorizon.value);
    startPalette.nebula.copy(uniforms.uCloudA.value);
    startPalette.nebula2.copy(uniforms.uCloudB.value);
    startPalette.dust.copy(uniforms.uDust.value);
    startPalette.sun.copy(uniforms.uSunColor.value);

    previousConfiguration.lane.copy(uniforms.uLaneNormal.value);
    previousConfiguration.axis.copy(uniforms.uLaneAxis.value);
    previousConfiguration.origin.copy(uniforms.uOrigin.value);
    previousConfiguration.sun.copy(currentSunDirection);
    previousConfiguration.galaxyA.copy(uniforms.uGalaxyA.value);
    previousConfiguration.galaxyB.copy(uniforms.uGalaxyB.value);
    previousConfiguration.scale = uniforms.uScale.value;
    previousConfiguration.brightness = uniforms.uBrightness.value;
    previousConfiguration.sunStrength = uniforms.uSunStrength.value;
  }

  function setStage(id, transition = 0) {
    const next = stageNumber(id);

    const duration = typeof transition === 'number'
      ? transition
      : transition === true
        ? 0.72
        : transition?.duration ?? transition?.seconds ?? 0;

    if (next === currentStage) {
      if (transition?.immediate || transition?.reset) {
        transitionDuration = 0;
        transitionTime = 0;
        transitionProgress = 1;
        previousStage = next;
      }

      return;
    }

    saveAppearance();

    previousStage = currentStage;
    currentStage = next;
    activeStage = getStage(next);

    transitionDuration = clamp(duration, 0, 5);
    transitionTime = 0;
    transitionProgress = transitionDuration > 0 ? 0 : 1;

    if (transitionDuration === 0) {
      previousStage = currentStage;
      currentSunDirection.copy(direction(activeStage.sunDirection));
    }

    for (const planet of planets) {
      planet.root.visible =
        planet.id === currentStage ||
        (transitionDuration > 0 && planet.id === previousStage);
    }
  }

  function setQuality(value) {
    quality = qualityLevel(value);
    skyState.quality = quality;
    uniforms.uQuality.value = quality;

    const fraction = [0.43, 0.72, 1][quality];

    starsGeometry.setDrawRange(0, Math.floor(maxStars * fraction));

    starVeilGeometry.setDrawRange(
      0, Math.floor(starVeilGeometry.attributes.position.count * fraction)
    );

    starVeil.visible = quality > 0;
    dust.geometry.setDrawRange(0, Math.floor(dustCount * fraction));

    for (const planet of planets) {
      planet.material.uniforms.uQuality.value = quality;
    }
  }

  function paletteValue(out, name, environment, blend) {
    const p = environment?.palette ?? environment;
    const from = startPalette[name];

    let value = p?.[name];

    if (value == null) value = activeStage.palette?.[name];

    copyColor(tmpColor, value, 0x5265a8);

    if (blend < 1) {
      out.copy(from).lerp(tmpColor, blend);
    } else {
      out.copy(tmpColor);
    }
  }

  function interpolateDirection(out, from, to, blend, normalize = true) {
    tmpA.fromArray(to);

    out.copy(from).lerp(tmpA, blend);

    if (normalize) out.normalize();
  }

  function updateAppearance(environment, presentation, frame, dt) {
    const config = STAGE_SKIES[currentStage - 1] ?? STAGE_SKIES[0];
    const blend = smoother(0, 1, transitionProgress);

    paletteValue(uniforms.uSky.value, 'sky', environment, blend);
    paletteValue(uniforms.uHorizon.value, 'horizon', environment, blend);
    paletteValue(uniforms.uCloudA.value, 'nebula', environment, blend);
    paletteValue(uniforms.uCloudB.value, 'nebula2', environment, blend);
    paletteValue(uniforms.uDust.value, 'dust', environment, blend);
    paletteValue(uniforms.uSunColor.value, 'sun', environment, blend);

    interpolateDirection(
      uniforms.uLaneNormal.value,
      previousConfiguration.lane,
      config.lane,
      blend
    );

    interpolateDirection(
      uniforms.uLaneAxis.value,
      previousConfiguration.axis,
      config.axis,
      blend
    );

    interpolateDirection(
      uniforms.uOrigin.value,
      previousConfiguration.origin,
      config.origin,
      blend,
      false
    );

    interpolateDirection(
      uniforms.uGalaxyA.value,
      previousConfiguration.galaxyA,
      config.galaxyA,
      blend
    );

    interpolateDirection(
      uniforms.uGalaxyB.value,
      previousConfiguration.galaxyB,
      config.galaxyB,
      blend
    );

    const sourceDirection = environment?.sunDirection ??
      activeStage.sunDirection ?? [-0.53, 0.39, -0.75];

    if (sourceDirection?.isVector3) {
      targetSunDirection.copy(sourceDirection);
    } else if (Array.isArray(sourceDirection)) {
      targetSunDirection.fromArray(sourceDirection);
    } else {
      targetSunDirection.set(
        sourceDirection.x ?? -0.53,
        sourceDirection.y ?? 0.39,
        sourceDirection.z ?? -0.75
      );
    }

    targetSunDirection.normalize();

    if (blend < 1) {
      currentSunDirection.copy(previousConfiguration.sun)
        .lerp(targetSunDirection, blend).normalize();
    } else {
      currentSunDirection.copy(targetSunDirection);
    }

    if (presentation.portrait && currentStage === 1) {
      currentSunDirection.x += 0.026;
      currentSunDirection.y -= 0.014;
      currentSunDirection.normalize();
    }

    uniforms.uSunDirection.value.copy(currentSunDirection);
    lightDirection.copy(currentSunDirection);

    // Retain a readable terminator and an illuminated atmospheric edge
    // even when the dramatic sun direction places the giant in eclipse.
    const planet = planets[currentStage - 1];

    if (planet && currentStage !== 3) {
      tmpB.copy(planet.direction).multiplyScalar(-1);

      if (lightDirection.dot(tmpB) < -0.18) {
        lightDirection.addScaledVector(tmpB, 0.32).normalize();
      }
    }

    uniforms.uScale.value = lerp(
      previousConfiguration.scale,
      environment?.nebulaScale ?? activeStage.nebulaScale ?? 1.63,
      blend
    );

    uniforms.uBrightness.value = lerp(
      previousConfiguration.brightness,
      config.brightness * (options.brightness ?? 1),
      blend
    );

    uniforms.uSunStrength.value = lerp(
      previousConfiguration.sunStrength,
      config.sunStrength,
      blend
    );

    uniforms.uStage.value = lerp(previousStage, currentStage, blend);
    uniforms.uCinematic.value = presentation.portrait ? 1 : 0;
    uniforms.uTime.value = frame.simulationTime ?? frame.time ?? lastTime;
  }

  function updateStars(frame, camera, environment, flight) {
    const dpr = readDPR(renderer, options);
    const time = frame.simulationTime ?? frame.time ?? lastTime;
    const intensity = environment?.starIntensity ??
      activeStage.starIntensity ?? 1;

    const fov = camera.fov ?? 36;
    const fovScale = Math.sqrt(36 / Math.max(10, fov));

    const a = stars.material.uniforms;
    a.uTime.value = time;
    a.uPixelRatio.value = dpr;
    a.uIntensity.value = intensity * 1.14;
    a.uSpeed.value = flight;
    a.uFovScale.value = fovScale;

    const b = starVeil.material.uniforms;
    b.uTime.value = time + 13.7;
    b.uPixelRatio.value = dpr * 0.81;
    b.uIntensity.value = intensity * 0.51;
    b.uSpeed.value = flight;
    b.uFovScale.value = fovScale;

    const d = dust.material.uniforms;
    d.uTime.value = time;
    d.uPixelRatio.value = dpr;
    d.uTravel.value = travel;
    d.uSpeed.value = flight;
  }

  function updateSun(frame, presentation, camera) {
    const stage = currentStage;
    const time = frame.simulationTime ?? frame.time ?? lastTime;
    const cue = presentation.cue ?? {};

    const distance = 897;
    const radius = stage === 3 ? 116 : 156;

    sun.position.copy(currentSunDirection).multiplyScalar(distance);
    sun.quaternion.copy(cameraRotation);
    sun.scale.set(radius, radius, 1);

    const u = sun.material.uniforms;

    u.uTime.value = time;
    u.uColor.value.copy(uniforms.uSunColor.value);
    u.uAspect.value = camera.aspect ?? 1;

    const confiscated = presentation.sunCaptured ??
      presentation.confiscated ??
      (stage === 3 || cue.boss);

    u.uCore.value = stage === 2 ? 0.087 : stage === 3 ? 0.102 : 0.113;

    u.uStrength.value = stage === 3
      ? 0.73
      : presentation.portrait ? 1.04 : 1.21;

    u.uEclipse.value = confiscated
      ? stage === 3 ? 0.91 : 0.54
      : 0;

    if (presentation.sunReleased || presentation.victory) {
      u.uEclipse.value = 0;
      u.uStrength.value = 1.55;
    }
  }

  function update(frame = {}, camera, environment = {}) {
    if (disposed || !camera) return;

    const presentation = frame.presentation ?? frame;
    const state = environment ?? {};

    const requestedStage = state.stage?.id ?? state.stage ??
      state.id ?? presentation.stage?.id ?? presentation.stage;

    if (requestedStage != null &&
      stageNumber(requestedStage) !== currentStage) {
      setStage(
        requestedStage,
        frame.cut || presentation.cut ? 0 :
          state.transitionDuration ?? 0.65
      );
    }

    const dt = clamp(
      frame.simulationDelta ?? frame.delta ?? frame.dt ??
      frame.frameDelta ?? 1 / 60,
      0, 0.15
    );

    const realDt = clamp(
      frame.frameDelta ?? frame.delta ?? frame.dt ?? dt,
      0, 0.25
    );

    const time = frame.simulationTime ?? frame.time ?? lastTime + dt;

    if (time + 0.001 < lastTime) {
      travel = 0;
      transitionTime = 0;
      transitionProgress = 1;
      previousStage = currentStage;
    }

    lastTime = time;

    if (transitionProgress < 1 && !frame.paused) {
      transitionTime += realDt;
      transitionProgress = saturate(
        transitionTime / Math.max(0.0001, transitionDuration)
      );
    }

    const flight = readFlight(frame, presentation);

    skyState.progress = saturate(
      state.progress ?? state.stageProgress ??
      presentation.stageProgress ?? 0
    );

    skyState.portrait = Boolean(
      presentation.portrait ||
      presentation.title ||
      presentation.phase === 'title' ||
      presentation.phase === 'epilogue' ||
      presentation.cue?.portrait
    );

    camera.getWorldPosition(cameraPosition);
    camera.getWorldQuaternion(cameraRotation);

    root.position.copy(cameraPosition);

    const desiredTravel = frame.travelDistance ??
      frame.distance ?? state.travelDistance;

    if (Number.isFinite(desiredTravel)) {
      travel = desiredTravel;
    } else if (!frame.paused) {
      travel += dt * (0.34 + flight * 66);
    }

    updateAppearance(state, presentation, frame, dt);
    updateStars(frame, camera, state, flight);
    updateSun(frame, presentation, camera);

    const blend = smoother(0, 1, transitionProgress);

    for (const planet of planets) {
      let visibility = 0;

      if (planet.id === currentStage) {
        visibility = previousStage === currentStage
          ? 1
          : smooth(0.13, 1, blend);
      } else if (planet.id === previousStage && transitionProgress < 1) {
        visibility = 1 - smooth(0, 0.84, blend);
      }

      planet.update(frame, cameraPosition, skyState, visibility);
    }

    if (transitionProgress >= 1) previousStage = currentStage;

    root.updateMatrixWorld(true);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const planet of planets) planet.dispose();

    planetSphere.dispose();
    domeGeometry.dispose();
    nebulaMaterial.dispose();

    starsGeometry.dispose();
    stars.material.dispose();

    starVeilGeometry.dispose();
    starVeil.material.dispose();

    sun.geometry.dispose();
    sun.material.dispose();

    dust.geometry.dispose();
    dust.material.dispose();

    if (!options.noise) noise.dispose();

    root.removeFromParent();
    root.clear();
  }

  saveAppearance();
  setQuality(quality);

  return {
    root,
    sun,
    planets,
    dome,
    stars,
    starVeil,
    dust,
    noise,
    nebulaMaterial,
    setStage,
    update,
    setQuality,
    dispose,

    getSunDirection(out = new V3()) {
      return out.copy(currentSunDirection);
    },

    getSunPosition(out = new V3()) {
      return sun.getWorldPosition(out);
    },

    getPlanetCenter(id = currentStage, out = new V3()) {
      return out.copy(planets[stageNumber(id) - 1].center);
    },

    get stage() { return currentStage; },
    get activePlanet() { return planets[currentStage - 1]; },
    get transition() { return transitionProgress; },
    get quality() { return quality; }
  };
}