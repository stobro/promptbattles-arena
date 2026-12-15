import * as THREE from 'three';

import {
  TAU, clamp, saturate, lerp, smooth, smoother,
  damp, pulse, createRandom, hash32, noise1
} from '../core/math.js';

import {
  GAME, FLIGHT, NOTES, POOLS, COLORS
} from '../data/game.js';

import {
  ENTITY_KIND, EVENT
} from '../sim/entities.js';

const V3 = THREE.Vector3;
const C = THREE.Color;
const Q = THREE.Quaternion;

const DEFAULT_SEED = 0xe7711904;
const EPSILON = 0.00001;

export const EXPLOSION_STYLES = Object.freeze({
  enemy: {
    color: 0xffbb52,
    core: 0xfff2be,
    end: 0xff3711,
    radius: 0.79,
    sparks: 29,
    embers: 17,
    fire: 11,
    smoke: 5,
    debris: 6,
    plates: 1,
    shock: 1.21,
    duration: 0.53,
    impulse: 0.119
  },

  heavy: {
    color: 0xff9e39,
    core: 0xffffdf,
    end: 0xff2911,
    radius: 1.19,
    sparks: 53,
    embers: 31,
    fire: 19,
    smoke: 9,
    debris: 11,
    plates: 3,
    shock: 1.91,
    duration: 0.71,
    impulse: 0.23
  },

  carrier: {
    color: 0xff8349,
    core: 0xffebc1,
    end: 0xff2617,
    radius: 1.03,
    sparks: 43,
    embers: 29,
    fire: 17,
    smoke: 8,
    debris: 9,
    plates: 3,
    shock: 1.71,
    duration: 0.61,
    impulse: 0.19
  },

  chain: {
    color: 0xffc861,
    core: 0xfff7d9,
    end: 0xff5121,
    radius: 0.87,
    sparks: 23,
    embers: 13,
    fire: 9,
    smoke: 4,
    debris: 5,
    plates: 1,
    shock: 1.39,
    duration: 0.49,
    impulse: 0.079
  },

  mine: {
    color: 0xff6737,
    core: 0xffd993,
    end: 0xff2953,
    radius: 0.63,
    sparks: 23,
    embers: 11,
    fire: 7,
    smoke: 3,
    debris: 4,
    plates: 0,
    shock: 1.03,
    duration: 0.43,
    impulse: 0.091
  },

  collision: {
    color: 0xffad4f,
    core: 0xffe4af,
    end: 0xff3711,
    radius: 0.73,
    sparks: 31,
    embers: 17,
    fire: 9,
    smoke: 4,
    debris: 7,
    plates: 1,
    shock: 1.19,
    duration: 0.47,
    impulse: 0.21
  },

  spool: {
    color: 0xff9d47,
    core: 0xfff8d7,
    end: 0xff3619,
    radius: 1.37,
    sparks: 71,
    embers: 43,
    fire: 23,
    smoke: 13,
    debris: 17,
    plates: 7,
    shock: 2.37,
    duration: 0.83,
    impulse: 0.37
  },

  boss: {
    color: 0xffb43f,
    core: 0xfffbe3,
    end: 0xff3211,
    radius: 2.49,
    sparks: 131,
    embers: 79,
    fire: 37,
    smoke: 19,
    debris: 31,
    plates: 13,
    shock: 5.31,
    duration: 1.31,
    impulse: 0.73
  },

  solar: {
    color: 0xffdb73,
    core: 0xffffef,
    end: 0xff7b21,
    radius: 1.81,
    sparks: 87,
    embers: 51,
    fire: 27,
    smoke: 7,
    debris: 7,
    plates: 3,
    shock: 3.91,
    duration: 0.97,
    impulse: 0.43
  },

  ice: {
    color: 0x8beaff,
    core: 0xe7ffff,
    end: 0x447aff,
    radius: 1.07,
    sparks: 37,
    embers: 21,
    fire: 9,
    smoke: 9,
    debris: 13,
    plates: 1,
    shock: 1.93,
    duration: 0.63,
    impulse: 0.17
  }
});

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

  if (value?.position && !Number.isFinite(value.x)) {
    return point(value.position, out);
  }

  return out.set(
    value?.x ?? 0,
    value?.y ?? 0,
    value?.z ?? 0
  );
}

function readPoint(source, names, fallback, out) {
  for (const name of names) {
    const value = source?.[name];

    if (value == null) continue;

    if (typeof value === 'function') {
      const result = value(out);

      if (result) return point(result, out);
      continue;
    }

    return point(value, out);
  }

  return point(fallback, out);
}

function readColor(value, out) {
  if (value?.isColor) return out.copy(value);

  if (Array.isArray(value)) {
    return out.setRGB(
      value[0] ?? 1, value[1] ?? 1, value[2] ?? 1
    );
  }

  return out.set(value ?? 0xffffff);
}

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function dynamicAttribute(geometry, name, size, count) {
  const attribute = new THREE.InstancedBufferAttribute(
    new Float32Array(count * size), size
  );

  attribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(name, attribute);

  return attribute;
}

function quadGeometry() {
  const geometry = new THREE.InstancedBufferGeometry();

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

  geometry.instanceCount = 0;

  return geometry;
}

function additiveMaterial(name, vertexShader, fragmentShader, uniforms = {}) {
  const material = new THREE.ShaderMaterial({
    name,
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false
  });

  material.forceSinglePass = true;

  return material;
}

function upload(attributes, count) {
  if (!count) return;

  for (const attribute of attributes) {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count * attribute.itemSize);
    attribute.needsUpdate = true;
  }
}

const BOLT_VERTEX = `
  attribute vec3 iHead;
  attribute vec3 iTail;
  attribute vec3 iColor;
  attribute vec4 iData;

  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vData;
  varying float vLength;

  void main() {
    vec3 a = (modelViewMatrix * vec4(iTail, 1.0)).xyz;
    vec3 b = (modelViewMatrix * vec4(iHead, 1.0)).xyz;

    vec2 delta = b.xy - a.xy;
    float lengthXY = length(delta);

    vec2 direction = lengthXY > 0.0001
      ? delta / lengthXY
      : vec2(1.0, 0.0);

    vec2 side = vec2(-direction.y, direction.x);

    float width = max(0.001, iData.x);

    vec3 center = mix(a, b, uv.x);

    center.xy += side * position.y * width * 3.7;
    center.xy += direction * (uv.x - 0.5) * width * 3.71;

    gl_Position = projectionMatrix * vec4(center, 1.0);

    vUv = uv;
    vColor = iColor;
    vData = iData;
    vLength = max(0.01, lengthXY / width);
  }
`;

const BOLT_FRAGMENT = `
  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vData;
  varying float vLength;

  void main() {
    float x = vUv.x;
    float y = (vUv.y - 0.5) * 2.0;

    float friendly = 1.0 - step(0.5, vData.z);
    float harmony = step(1.5, vData.z);

    float oscillation =
      sin(x * 27.0 - uTime * 31.0 + vData.w) *
      (1.0 - x) * 0.13 * friendly;

    float displacement = y - oscillation;

    float longitudinal = smoothstep(0.0, 0.39, x) *
      (1.0 - smoothstep(0.81, 0.997, x));

    float core = exp(-displacement * displacement * 111.0);
    float sheath = exp(-displacement * displacement * 13.7);
    float haze = exp(-displacement * displacement * 3.31);

    float headX = (x - 0.81) * min(vLength, 29.0) * 0.27;

    float head = exp(-(headX * headX + y * y) * 13.7);

    float filament = exp(
      -abs(abs(displacement) - 0.17 -
        sin(x * 31.0 + uTime * 27.0) * 0.039) * 39.0
    ) * friendly;

    float tail = longitudinal * (
      core * 2.49 +
      sheath * 0.79 +
      haze * 0.17 +
      filament * 0.39
    );

    float energy = tail + head * 2.43;

    vec3 hot = mix(
      vColor,
      vec3(1.0, 0.973, 0.89),
      clamp(core * 0.71 + head * 0.69, 0.0, 1.0)
    );

    hot = mix(hot, vec3(0.61, 0.91, 1.0), harmony * 0.17);

    float edge = 1.0 - smoothstep(0.79, 1.0, abs(y));

    float opacity = edge * (
      1.0 - smoothstep(0.91, 1.0, x)
    );

    if (energy * opacity < 0.003) discard;

    gl_FragColor = vec4(
      hot * energy * vData.y,
      opacity
    );
  }
`;

export function createBoltPool(materials, capacity = 768) {
  capacity = Math.max(8, Math.floor(capacity));

  const geometry = quadGeometry();

  geometry.name = 'Effects • tuned note filaments';

  const heads = dynamicAttribute(geometry, 'iHead', 3, capacity);
  const tails = dynamicAttribute(geometry, 'iTail', 3, capacity);
  const colors = dynamicAttribute(geometry, 'iColor', 3, capacity);
  const data = dynamicAttribute(geometry, 'iData', 4, capacity);

  const attributes = [heads, tails, colors, data];

  const material = additiveMaterial(
    'Effects • resonant note bolts',
    BOLT_VERTEX,
    BOLT_FRAGMENT,
    { uTime: { value: 0 } }
  );

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = 'Effects • notes and collection discharges';
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;

  const head = new V3();
  const tail = new V3();
  const velocity = new V3();
  const tint = new C();

  let count = 0;
  let rejected = 0;
  let quality = 2;

  function begin(time = 0) {
    count = 0;
    material.uniforms.uTime.value = time;
  }

  function add(source, options = {}) {
    if (count >= capacity) {
      rejected++;
      return false;
    }

    const friendly = options.friendly ??
      (source.kind === ENTITY_KIND.FRIENDLY ||
        source.type === 'note' ||
        source.type === 'harmony');

    point(options.head ?? source, head);

    velocity.set(
      source.vx ?? 0,
      source.vy ?? 0,
      source.vz ?? 0
    );

    const speed = Math.max(0.001, velocity.length());

    const distance = options.length ?? (
      friendly
        ? clamp(speed * 0.053, 0.29, 1.17)
        : clamp(speed * 0.061, 0.091, 0.53)
    );

    if (options.tail) {
      point(options.tail, tail);
    } else {
      const visibleLength = Math.min(
        distance,
        Math.max(0.043, (source.age ?? 1) * speed)
      );

      tail.copy(head).addScaledVector(
        velocity, -visibleLength / speed
      );
    }

    const color = options.color ?? source.color ??
      (friendly ? 0xffdc73 : 0xff5737);

    readColor(color, tint);

    const width = options.width ?? (
      friendly
        ? source.harmony ? 0.031 : 0.043
        : Math.max(0.037, (source.radius ?? 0.073) * 0.83)
    );

    const intensity = options.intensity ?? (
      friendly
        ? source.harmony ? 1.31 : 1.91
        : source.type === 'solar' ? 1.91 : 1.53
    );

    const type = source.harmony ? 2 : friendly ? 0 : 1;
    const phase = (source.id ?? count) * 1.731;

    heads.setXYZ(count, head.x, head.y, head.z);
    tails.setXYZ(count, tail.x, tail.y, tail.z);
    colors.setXYZ(count, tint.r, tint.g, tint.b);

    data.setXYZW(
      count,
      width * (quality === 0 ? 1.13 : 1),
      intensity,
      type,
      phase
    );

    count++;

    return true;
  }

  function end() {
    geometry.instanceCount = count;
    mesh.visible = count > 0;

    upload(attributes, count);
  }

  function update(frame, snapshot) {
    begin(frame.simulationTime ?? frame.time ?? 0);

    for (const shot of snapshot.friendly ?? []) {
      add(shot, { friendly: true });
    }

    for (const shot of snapshot.hostile ?? []) {
      add(shot, { friendly: false });
    }

    end();
  }

  function reset() {
    count = 0;
    geometry.instanceCount = 0;
    mesh.visible = false;
  }

  function dispose() {
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  }

  return {
    root: mesh,
    mesh,
    geometry,
    material,
    begin,
    add,
    write: add,
    end,
    update,
    reset,
    dispose,

    setQuality(level) {
      quality = clamp(
        Math.round(typeof level === 'number' ? level : level?.level ?? 2),
        0, 2
      );
    },

    get count() { return count; },
    get capacity() { return capacity; },
    get rejected() { return rejected; }
  };
}

const SHOCK_VERTEX = `
  attribute vec3 iCenter;
  attribute vec3 iColor;
  attribute vec4 iTiming;
  attribute vec4 iShape;
  attribute vec4 iExtra;

  uniform float uTime;

  varying vec2 vLocal;
  varying vec3 vColor;
  varying vec4 vShape;
  varying vec4 vExtra;
  varying float vAge;

  void main() {
    float t = (uTime - iTiming.x) /
      max(0.001, iTiming.y);

    if (t < 0.0 || t >= 1.0 || iTiming.z <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);

      vLocal = vec2(0.0);
      vColor = vec3(0.0);
      vShape = vec4(0.0);
      vExtra = vec4(0.0);
      vAge = 1.0;

      return;
    }

    float progress = 1.0 - pow(
      max(0.0, 1.0 - t),
      max(0.17, iShape.w)
    );

    float radius = mix(iTiming.w, iTiming.z, progress);

    vec4 center = modelViewMatrix * vec4(iCenter, 1.0);

    vec2 p = position.xy;

    float cs = cos(iExtra.x);
    float sn = sin(iExtra.x);

    vec2 scaled = p * vec2(1.0, iShape.z);

    vec2 rotated = vec2(
      scaled.x * cs - scaled.y * sn,
      scaled.x * sn + scaled.y * cs
    );

    center.xy += rotated * radius * 1.17;

    gl_Position = projectionMatrix * center;

    vLocal = p * 1.17;
    vColor = iColor;
    vShape = iShape;
    vExtra = iExtra;
    vAge = t;
  }
`;

const SHOCK_FRAGMENT = `
  uniform float uTime;

  varying vec2 vLocal;
  varying vec3 vColor;
  varying vec4 vShape;
  varying vec4 vExtra;
  varying float vAge;

  void main() {
    float radius = length(vLocal);
    float angle = atan(vLocal.y, vLocal.x);

    float distortion = (
      sin(angle * 13.0 + uTime * 1.71) * 0.49 +
      sin(angle * 29.0 - uTime * 2.73) * 0.31 +
      sin(angle * 47.0 + uTime * 3.71) * 0.19
    ) * vExtra.y;

    float distanceToRing = abs(
      radius - 0.917 - distortion * (1.0 - vAge)
    );

    float thickness = max(0.001, vShape.x);

    float core = exp(-distanceToRing / thickness * 2.31);
    float glow = exp(-distanceToRing / thickness * 0.41);
    float soft = exp(-distanceToRing / thickness * 0.119);

    float second = exp(
      -abs(radius - 0.79 - distortion * 0.53) /
      thickness * 1.31
    );

    float spokes = pow(
      max(0.0, cos(angle * 31.0 + uTime * 0.73)),
      19.0
    );

    float inside = (1.0 - smoothstep(0.0, 0.91, radius)) *
      vExtra.z;

    float fade = 1.0 - smoothstep(0.13, 1.0, vAge);

    float attack = smoothstep(0.0, 0.037, vAge);

    float light = (
      core * 1.73 +
      glow * 0.61 +
      soft * 0.071 +
      second * vExtra.w +
      spokes * glow * 0.31 +
      inside
    ) * vShape.y;

    float edge = 1.0 - smoothstep(0.99, 1.17, radius);

    if (light * fade * edge < 0.003) discard;

    vec3 tint = mix(
      vColor, vec3(1.0, 0.973, 0.91),
      core * 0.53
    );

    gl_FragColor = vec4(
      tint * light,
      fade * attack * edge
    );
  }
`;

export function createShockwavePool(capacity = 96) {
  capacity = Math.max(4, Math.floor(capacity));

  const geometry = quadGeometry();

  const centers = dynamicAttribute(geometry, 'iCenter', 3, capacity);
  const colors = dynamicAttribute(geometry, 'iColor', 3, capacity);
  const timing = dynamicAttribute(geometry, 'iTiming', 4, capacity);
  const shape = dynamicAttribute(geometry, 'iShape', 4, capacity);
  const extra = dynamicAttribute(geometry, 'iExtra', 4, capacity);

  const attributes = [centers, colors, timing, shape, extra];

  const material = additiveMaterial(
    'Effects • expanding shock fronts',
    SHOCK_VERTEX,
    SHOCK_FRAGMENT,
    { uTime: { value: 0 } }
  );

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = 'Effects • atmospheric shock fronts';
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;

  const expiration = new Float32Array(capacity);
  const position = new V3();
  const tint = new C();

  let time = 0;
  let cursor = 0;
  let used = 0;
  let dirty = false;

  function emit(origin, options = {}) {
    point(origin, position);

    let index = cursor;

    for (let i = 0; i < capacity; i++) {
      if (expiration[index] <= time) break;
      index = (index + 1) % capacity;
    }

    cursor = (index + 1) % capacity;

    const birth = options.birth ?? time + (options.delay ?? 0);
    const life = Math.max(0.03, options.duration ?? options.life ?? 0.61);
    const radius = options.radius ?? options.maxRadius ?? 1.31;

    readColor(options.color ?? 0xffc66a, tint);

    centers.setXYZ(
      index,
      position.x,
      position.y,
      position.z + (options.zOffset ?? 0.017)
    );

    colors.setXYZ(index, tint.r, tint.g, tint.b);

    timing.setXYZW(
      index,
      birth,
      life,
      radius,
      options.startRadius ?? options.initialRadius ?? 0.039
    );

    shape.setXYZW(
      index,
      options.thickness ?? 0.023,
      options.intensity ?? options.strength ?? 1.61,
      options.aspect ?? options.flatten ?? 1,
      options.ease ?? 2.17
    );

    extra.setXYZW(
      index,
      options.rotation ?? 0,
      options.distortion ?? 0.017,
      options.fill ?? 0.037,
      options.secondary ?? 0.29
    );

    expiration[index] = birth + life;

    used = Math.max(used, index + 1);
    dirty = true;

    return index;
  }

  function update(frame) {
    time = typeof frame === 'number'
      ? frame : frame.simulationTime ?? frame.time ?? time;

    material.uniforms.uTime.value = time;

    while (used > 0 && expiration[used - 1] <= time) used--;

    mesh.visible = used > 0;
    geometry.instanceCount = used;

    if (dirty) {
      upload(attributes, used);
      dirty = false;
    }
  }

  function reset() {
    cursor = 0;
    used = 0;
    time = 0;
    dirty = true;

    expiration.fill(0);
    timing.array.fill(0);

    geometry.instanceCount = 0;
    mesh.visible = false;
  }

  function dispose() {
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  }

  return {
    root: mesh,
    mesh,
    geometry,
    material,
    emit,
    play: emit,
    update,
    reset,
    dispose,

    get count() { return used; },
    get capacity() { return capacity; }
  };
}

const RIBBON_VERTEX = `
  attribute vec3 aPrevious;
  attribute vec3 aNext;
  attribute float aSide;
  attribute float aAlong;

  uniform float uWidth;
  uniform float uTaper;

  varying vec2 vRibbon;

  void main() {
    vec4 p = modelViewMatrix * vec4(position, 1.0);

    vec3 before = (
      modelViewMatrix * vec4(aPrevious, 1.0)
    ).xyz;

    vec3 after = (
      modelViewMatrix * vec4(aNext, 1.0)
    ).xyz;

    vec2 tangent = after.xy - before.xy;

    float lengthXY = length(tangent);

    tangent = lengthXY > 0.00001
      ? tangent / lengthXY : vec2(1.0, 0.0);

    vec2 normal = vec2(-tangent.y, tangent.x);

    float taper = mix(
      1.0,
      0.13 + 0.87 * sin(aAlong * 3.14159265),
      uTaper
    );

    p.xy += normal * aSide * uWidth * taper;

    vRibbon = vec2(aAlong, aSide);

    gl_Position = projectionMatrix * p;
  }
`;

const RIBBON_FRAGMENT = `
  uniform float uTime;
  uniform vec3 uColor;
  uniform vec3 uCore;
  uniform float uOpacity;
  uniform float uIntensity;
  uniform float uFrequency;
  uniform float uSpeed;
  uniform float uPhase;
  uniform float uSegmented;

  varying vec2 vRibbon;

  void main() {
    float along = vRibbon.x;
    float side = vRibbon.y;

    float carrier = along * uFrequency -
      uTime * uSpeed + uPhase;

    float wave = sin(carrier) * 0.073 +
      sin(carrier * 1.91 + uPhase) * 0.023;

    float d = abs(side - wave);

    float core = exp(-d * 23.0);
    float sheath = exp(-d * 6.1);
    float glow = exp(-d * 2.7);

    float braidA = exp(
      -abs(side - sin(carrier * 0.71) * 0.29) * 23.0
    );

    float braidB = exp(
      -abs(side + sin(carrier * 0.71) * 0.29) * 23.0
    );

    float packet = pow(
      max(0.0, cos(carrier * 0.23)), 13.0
    );

    float segment = mix(
      1.0,
      0.23 + 0.77 * smoothstep(
        -0.31, 0.13, sin(carrier * 1.31)
      ),
      uSegmented
    );

    float edge = 1.0 - smoothstep(0.63, 1.0, abs(side));

    float energy = (
      sheath * 0.93 +
      glow * 0.27 +
      (braidA + braidB) * 0.39 +
      packet * glow * 0.63
    ) * segment;

    vec3 color = uColor * energy +
      uCore * core * (1.37 + packet);

    float endpoint =
      smoothstep(0.0, 0.013, along) *
      (1.0 - smoothstep(0.987, 1.0, along));

    gl_FragColor = vec4(
      color * uIntensity,
      uOpacity * edge * endpoint
    );
  }
`;

function samplePolyline(points, t, out, a, b) {
  if (!points.length) return out.set(0, 0, 0);
  if (points.length === 1) return point(points[0], out);

  const position = saturate(t) * (points.length - 1);
  const i = Math.floor(position);
  const j = Math.min(points.length - 1, i + 1);

  point(points[i], a);
  point(points[j], b);

  return out.lerpVectors(a, b, position - i);
}

export function buildEnergyRibbon(options = {}) {
  const segments = Math.max(
    3, Math.floor(options.segments ?? 43)
  );

  const vertices = (segments + 1) * 2;

  const positions = new Float32Array(vertices * 3);
  const previous = new Float32Array(vertices * 3);
  const next = new Float32Array(vertices * 3);
  const sides = new Float32Array(vertices);
  const along = new Float32Array(vertices);

  const indices = [];

  for (let i = 0; i <= segments; i++) {
    const k = i * 2;

    sides[k] = -1;
    sides[k + 1] = 1;

    along[k] = along[k + 1] = i / segments;

    if (i < segments) {
      indices.push(
        k, k + 1, k + 2,
        k + 1, k + 3, k + 2
      );
    }
  }

  const geometry = new THREE.BufferGeometry();

  geometry.name = 'Effects • parallel optical cable';

  const positionAttr = new THREE.BufferAttribute(positions, 3);
  const previousAttr = new THREE.BufferAttribute(previous, 3);
  const nextAttr = new THREE.BufferAttribute(next, 3);

  positionAttr.setUsage(THREE.DynamicDrawUsage);
  previousAttr.setUsage(THREE.DynamicDrawUsage);
  nextAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aPrevious', previousAttr);
  geometry.setAttribute('aNext', nextAttr);
  geometry.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));

  geometry.setIndex(indices);

  const uniforms = {
    uTime: { value: 0 },
    uWidth: { value: options.width ?? 0.047 },
    uColor: { value: new C(options.color ?? 0x77caff) },
    uCore: { value: new C(options.core ?? 0xd7f6ff) },
    uOpacity: { value: options.opacity ?? 1 },
    uIntensity: { value: options.intensity ?? 1.71 },
    uFrequency: { value: options.frequency ?? 57 },
    uSpeed: { value: options.speed ?? 11.7 },
    uPhase: { value: options.phase ?? 0 },
    uSegmented: { value: options.segmented ?? 0 },
    uTaper: { value: options.taper ?? 0 }
  };

  const material = additiveMaterial(
    'Effects • braided energy ribbon',
    RIBBON_VERTEX,
    RIBBON_FRAGMENT,
    uniforms
  );

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = options.name ?? 'Effects • luminous recovery cable';
  mesh.frustumCulled = false;
  mesh.renderOrder = options.renderOrder ?? 16;
  mesh.visible = false;

  const samples = Array.from(
    { length: segments + 1 }, () => new V3()
  );

  const start = new V3();
  const end = new V3();
  const a = new V3();
  const b = new V3();

  let currentPath = null;
  let currentStyle = { ...options };
  let time = 0;

  function configure(style = {}) {
    currentStyle = { ...currentStyle, ...style };

    if (style.color != null) {
      readColor(style.color, uniforms.uColor.value);
    }

    if (style.core != null) {
      readColor(style.core, uniforms.uCore.value);
    }

    const keys = {
      width: 'uWidth',
      opacity: 'uOpacity',
      intensity: 'uIntensity',
      frequency: 'uFrequency',
      speed: 'uSpeed',
      phase: 'uPhase',
      segmented: 'uSegmented',
      taper: 'uTaper'
    };

    for (const [key, uniform] of Object.entries(keys)) {
      if (Number.isFinite(style[key])) {
        uniforms[uniform].value = style[key];
      }
    }
  }

  function setPath(path, style) {
    currentPath = path;

    if (style) configure(style);

    mesh.visible = Boolean(path);

    return api;
  }

  function update(frame = 0, path = currentPath, style) {
    if (style) configure(style);

    time = typeof frame === 'number'
      ? frame
      : frame.simulationTime ?? frame.time ?? time;

    uniforms.uTime.value = time;

    if (!path) {
      mesh.visible = false;
      return;
    }

    currentPath = path;

    const list = Array.isArray(path) ? path : path.points;
    const sampler = typeof path === 'function' ? path :
      typeof path.getPoint === 'function'
        ? (t, out) => path.getPoint(t, out) : null;

    if (!list && !sampler) {
      point(path.start ?? path.a ?? path.from, start);
      point(path.end ?? path.b ?? path.to, end);
    }

    const sag = currentStyle.sag ?? path.sag ?? 0;
    const wobble = currentStyle.wobble ?? 0.013;
    const phase = uniforms.uPhase.value;

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const p = samples[i];

      if (sampler) {
        const result = sampler(t, p);
        if (result && result !== p) point(result, p);
      } else if (list) {
        samplePolyline(list, t, p, a, b);
      } else {
        p.lerpVectors(start, end, t);
      }

      const amplitude = Math.sin(t * Math.PI);

      p.y -= sag * amplitude;

      p.y += Math.sin(
        t * 17.3 - time * 7.31 + phase
      ) * wobble * amplitude;

      p.z += Math.cos(
        t * 23.7 - time * 5.17 + phase
      ) * wobble * 0.73 * amplitude;
    }

    for (let i = 0; i <= segments; i++) {
      const p = samples[i];
      const before = samples[Math.max(0, i - 1)];
      const after = samples[Math.min(segments, i + 1)];

      const k = i * 2;

      positionAttr.setXYZ(k, p.x, p.y, p.z);
      positionAttr.setXYZ(k + 1, p.x, p.y, p.z);

      previousAttr.setXYZ(k, before.x, before.y, before.z);
      previousAttr.setXYZ(k + 1, before.x, before.y, before.z);

      nextAttr.setXYZ(k, after.x, after.y, after.z);
      nextAttr.setXYZ(k + 1, after.x, after.y, after.z);
    }

    positionAttr.needsUpdate = true;
    previousAttr.needsUpdate = true;
    nextAttr.needsUpdate = true;

    mesh.visible = uniforms.uOpacity.value > 0.001;
  }

  function dispose() {
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
  }

  const api = {
    root: mesh,
    mesh,
    geometry,
    material,
    uniforms,
    samples,
    configure,
    setPath,
    update,
    dispose,

    hide() { mesh.visible = false; },
    get path() { return currentPath; }
  };

  if (options.path) {
    setPath(options.path);
    update(0);
  }

  return api;
}

export function createBossDestructionSequence(seed = DEFAULT_SEED) {
  const rng = createRandom(seed);

  const cues = [];

  function add(time, type, options = {}) {
    cues.push({
      time,
      type,
      order: cues.length,
      ...options
    });
  }

  add(0, 'flash', {
    color: 0xffefd1,
    size: 1.37,
    intensity: 5.1
  });

  add(0.027, 'shock', {
    radius: 2.31,
    duration: 0.71,
    color: 0xffcb67,
    aspect: 0.31,
    rotation: 0.091
  });

  const ribs = [1, 8, 4, 11, 6, 2, 9, 7, 0, 5, 10, 3];

  for (let i = 0; i < ribs.length; i++) {
    const index = ribs[i];
    const angle = index / 12 * TAU + Math.PI / 12;
    const radius = rng.range(2.19, 2.79);

    add(0.047 + i * 0.061 + rng.range(0, 0.023), 'explosion', {
      part: `rib${index}`,
      style: i % 3 === 0 ? 'heavy' : 'chain',
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: rng.range(-0.31, 0.31),
      strength: rng.range(0.61, 1.09)
    });
  }

  for (let i = 0; i < 6; i++) {
    const angle = rng.angle();
    const radius = 2.51 - i * 0.31;

    add(0.153 + i * 0.131, 'fracture', {
      part: `ring${5 - i}`,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: 0.13,
      count: 9 + i * 2,
      color: i % 2 ? 0xffb756 : 0x91cfff
    });
  }

  add(0.39, 'shock', {
    radius: 3.97,
    duration: 1.13,
    color: 0x77ceff,
    aspect: 0.19,
    rotation: -0.17,
    intensity: 1.73
  });

  add(0.69, 'explosion', {
    style: 'solar',
    x: 0.13,
    y: -0.09,
    z: 0.39,
    strength: 1.13
  });

  add(0.849, 'flash', {
    color: 0xfff4ce,
    size: 2.37,
    intensity: 5.71
  });

  add(0.937, 'shock', {
    radius: 7.91,
    duration: 1.69,
    color: 0xffdf8b,
    aspect: 0.89,
    thickness: 0.017,
    intensity: 2.31
  });

  add(1.039, 'shock', {
    radius: 8.73,
    duration: 1.83,
    color: 0xffa13f,
    aspect: 0.231,
    rotation: 0.139,
    intensity: 2.73
  });

  add(1.13, 'fracture', {
    x: 0,
    y: 0,
    z: 0.31,
    count: 41,
    color: 0xffcf85
  });

  for (let i = 0; i < 11; i++) {
    const a = rng.angle();
    const radius = rng.range(1.39, 3.37);

    add(1.13 + i * 0.083 + rng.range(0, 0.047), 'aftershock', {
      x: Math.cos(a) * radius,
      y: Math.sin(a) * radius,
      z: rng.range(-0.73, 0.73),
      strength: rng.range(0.31, 0.71)
    });
  }

  add(1.71, 'shock', {
    radius: 6.31,
    duration: 1.31,
    color: 0xffcc73,
    aspect: 0.73,
    intensity: 0.91,
    thickness: 0.011
  });

  cues.sort((a, b) => a.time - b.time || a.order - b.order);

  let cursor = 0;
  let elapsed = 0;

  function reset() {
    cursor = 0;
    elapsed = 0;
  }

  function update(time, visitor) {
    if (time < elapsed - 0.001) reset();

    elapsed = time;

    while (cursor < cues.length &&
      cues[cursor].time <= time + EPSILON) {
      visitor?.(cues[cursor], cursor);
      cursor++;
    }

    return cursor >= cues.length;
  }

  return {
    seed,
    cues,
    events: cues,
    duration: 3.07,
    reset,
    update,

    get cursor() { return cursor; },
    get elapsed() { return elapsed; },
    get finished() { return cursor >= cues.length; }
  };
}

function createTransientLights(root, capacity) {
  const records = [];

  for (let i = 0; i < capacity; i++) {
    const light = new THREE.PointLight(
      0xffcb7b, 0, 3.71, 2
    );

    light.name = `Effects • transient light ${i + 1}`;
    light.castShadow = false;
    light.visible = true;

    root.add(light);

    records.push({
      light,
      birth: -100,
      life: 0,
      strength: 0,
      priority: 0
    });
  }

  function emit(position, color, strength, life, distance, time) {
    let best = null;
    let lowest = Infinity;

    for (const record of records) {
      const age = Math.max(0, time - record.birth);

      const remaining = record.life > 0
        ? saturate(1 - age / record.life)
        : 0;

      const value = record.priority * remaining;

      if (value < lowest) {
        lowest = value;
        best = record;
      }
    }

    if (!best || lowest > strength * 1.71) return;

    point(position, best.light.position);

    readColor(color, best.light.color);

    best.light.distance = distance;
    best.light.intensity = strength;

    best.birth = time;
    best.life = life;
    best.strength = strength;
    best.priority = strength;
  }

  function update(time) {
    for (const record of records) {
      const elapsed = time - record.birth;

      if (elapsed < 0 || elapsed >= record.life) {
        record.light.intensity = 0;
        continue;
      }

      const normalized = elapsed / Math.max(0.001, record.life);

      record.light.intensity = record.strength *
        Math.exp(-normalized * 4.31) *
        (0.91 + Math.cos(normalized * 17.1) * 0.09);
    }
  }

  function reset() {
    for (const record of records) {
      record.birth = -100;
      record.life = 0;
      record.strength = 0;
      record.priority = 0;
      record.light.intensity = 0;
    }
  }

  function dispose() {
    for (const record of records) {
      record.light.removeFromParent();
      record.light.dispose?.();
    }

    records.length = 0;
  }

  return { records, emit, update, reset, dispose };
}

function makeQueue() {
  const records = [];

  let sequence = 0;

  function add(time, type, position, options = {}) {
    const record = {
      time,
      type,
      position: point(position),
      options: { ...options },
      sequence: ++sequence
    };

    let i = records.length;

    while (i > 0 && records[i - 1].time > time) i--;

    records.splice(i, 0, record);

    return record;
  }

  function drain(time, visitor) {
    let count = 0;

    while (count < records.length &&
      records[count].time <= time + EPSILON) {
      visitor(records[count]);
      count++;
    }

    if (count) records.splice(0, count);
  }

  function reset() {
    records.length = 0;
    sequence = 0;
  }

  return {
    add, drain, reset,
    get length() { return records.length; }
  };
}

function cableStyle(name) {
  switch (name) {
    case 'fetch':
      return {
        color: 0xffb645,
        core: 0xfff2b7,
        width: 0.057,
        intensity: 2.19,
        opacity: 0.93,
        frequency: 71,
        speed: 17.3,
        sag: 0.173,
        wobble: 0.029,
        segmented: 0.19,
        taper: 0
      };

    case 'hook':
      return {
        color: 0xff963c,
        core: 0xffe4a3,
        width: 0.071,
        intensity: 1.73,
        opacity: 0.97,
        frequency: 103,
        speed: 9.71,
        sag: 0.13,
        wobble: 0.013,
        segmented: 0.61,
        taper: 0
      };

    case 'aim':
      return {
        color: 0xff492f,
        core: 0xffab79,
        width: 0.019,
        intensity: 1.17,
        opacity: 0.63,
        frequency: 97,
        speed: 7.13,
        sag: 0,
        wobble: 0.003,
        segmented: 0.93,
        taper: 0.17
      };

    case 'shield':
      return {
        color: 0x53b7ff,
        core: 0xb4f3ff,
        width: 0.039,
        intensity: 1.59,
        opacity: 0.87,
        frequency: 81,
        speed: 5.91,
        sag: 0,
        wobble: 0.003,
        segmented: 0.53,
        taper: 0.31
      };

    default:
      return {
        color: 0xc073ff,
        core: 0xf2cbff,
        width: 0.043,
        intensity: 1.73,
        opacity: 0.93,
        frequency: 49,
        speed: 13.1,
        sag: 0.031,
        wobble: 0.017,
        segmented: 0.19,
        taper: 0
      };
  }
}

export function createEffects(
  scene,
  materials,
  particles,
  options = {}
) {
  if (!particles?.emit || !particles?.burst) {
    throw new TypeError('createEffects requires a particle engine.');
  }

  const root = new THREE.Group();

  root.name = 'Nine More Minutes • cinematic event effects';
  scene?.add(root);

  const seed = options.seed ?? DEFAULT_SEED;

  let rng = createRandom(seed);

  const bolts = createBoltPool(
    materials, options.boltCapacity ?? 896
  );

  const shocks = createShockwavePool(
    options.shockCapacity ?? 128
  );

  root.add(bolts.root, shocks.root);

  const lights = createTransientLights(
    root,
    clamp(Math.floor(options.lightCount ?? 3), 1, 5)
  );

  const queue = makeQueue();

  const cableRecords = new Map();
  const cableFree = [];

  const trailIds = new Set();
  const currentTrailIds = new Set();

  const bossSequences = [];

  const impulse = {
    amount: 0,
    strength: 0,
    flash: 0,
    direction: new V3(),
    x: 0,
    y: 0,
    z: 0
  };

  const consumedImpulse = {
    amount: 0,
    strength: 0,
    flash: 0,
    direction: new V3(),
    x: 0,
    y: 0,
    z: 0
  };

  const muzzle = new V3();
  const hero = new V3();
  const dog = new V3();
  const hook = new V3();
  const boss = new V3();

  const temp = new V3();
  const tempB = new V3();
  const tempC = new V3();
  const origin = new V3();
  const velocity = new V3();
  const direction = new V3();

  const mapped = new V3();
  const mappedEnd = new V3();

  let time = 0;
  let previousTime = 0;
  let presentationTime = 0;

  let frameIndex = 0;
  let detail = 2;
  let disposed = false;

  let frameSnapshot = null;
  let frameAnchors = null;
  let activeFrame = null;

  let lastEpoch = -1;

  let streakBudget = 0;
  let dustBudget = 0;
  let exhaustBudget = 0;
  let specialBudget = 0;
  let dogBudget = 0;

  let latestShot = -100;
  let latestString = 0;
  let latestShotColor = 0xffdd83;

  let lastBossFlash = -100;
  let lastHeroHit = -100;
  let lastChainTime = -100;
  let chainIndex = 0;

  const mapper = options.mapPosition ??
    options.mapFlightPosition;

  function map(position, out = new V3()) {
    if (typeof mapper === 'function') {
      const result = mapper(position, out);

      if (result && result !== out) point(result, out);

      return out;
    }

    const flightFrame = frameAnchors?.flightFrame ??
      activeFrame?.flightFrame;

    if (flightFrame?.matrix?.isMatrix4) {
      return point(position, out).applyMatrix4(flightFrame.matrix);
    }

    if (flightFrame?.origin && flightFrame?.right && flightFrame?.up) {
      const x = position?.x ?? 0;
      const y = position?.y ?? 0;
      const z = position?.z ?? 0;

      const scale = flightFrame.scale ?? 1;

      point(flightFrame.origin, out);

      out.addScaledVector(flightFrame.right, x * scale);
      out.addScaledVector(flightFrame.up, y * scale);

      const depth = flightFrame.normal ?? flightFrame.depth;

      if (depth?.isVector3) out.addScaledVector(depth, z * scale);

      return out;
    }

    return point(position, out);
  }

  function eventPosition(event, context, out) {
    if (event.worldPosition) return point(event.worldPosition, out);

    if (typeof context?.mapPosition === 'function') {
      const result = context.mapPosition(event, out);

      if (result && result !== out) point(result, out);

      return out;
    }

    return map(event.position ?? event, out);
  }

  function addImpulse(amount, position, flash = 0) {
    if (!(amount > 0) && !(flash > 0)) return;

    const amountValue = Math.max(0, amount);

    impulse.amount = Math.min(
      1.31,
      Math.sqrt(impulse.amount ** 2 + amountValue ** 2)
    );

    impulse.strength = impulse.amount;
    impulse.flash = Math.max(impulse.flash, flash);

    if (position) {
      direction.subVectors(hero, position);

      if (direction.lengthSq() < EPSILON) {
        direction.set(-0.39, 0.27, 0.081);
      }

      direction.normalize();

      impulse.direction.addScaledVector(direction, amountValue);

      if (impulse.direction.lengthSq() > 1) {
        impulse.direction.normalize();
      }

      impulse.x = impulse.direction.x;
      impulse.y = impulse.direction.y;
      impulse.z = impulse.direction.z;
    }
  }

  function getCameraImpulse() {
    consumedImpulse.amount = impulse.amount;
    consumedImpulse.strength = impulse.strength;
    consumedImpulse.flash = impulse.flash;

    consumedImpulse.direction.copy(impulse.direction);

    consumedImpulse.x = impulse.x;
    consumedImpulse.y = impulse.y;
    consumedImpulse.z = impulse.z;

    impulse.amount = 0;
    impulse.strength = 0;
    impulse.flash = 0;

    impulse.direction.set(0, 0, 0);
    impulse.x = impulse.y = impulse.z = 0;

    return consumedImpulse;
  }

  function playShockwave(position, options = {}) {
    if (disposed) return null;

    return shocks.emit(position, {
      birth: time + (options.delay ?? 0),
      ...options
    });
  }

  function flare(position, color, size, intensity, life = 0.21) {
    particles.emit('halo', {
      position,
      color,
      endColor: color,
      size,
      life,
      intensity,
      velocity: [0, 0, 0],
      growth: 0.37,
      variation: false,
      birth: time
    });

    particles.emit('flare', {
      position,
      color,
      endColor: color,
      size: size * 1.43,
      life: life * 0.93,
      intensity: intensity * 0.71,
      velocity: [0, 0, 0],
      growth: 0.19,
      variation: false,
      birth: time
    });
  }

  function playExplosion(
    position,
    style = 'enemy',
    strength = 1,
    overrides = {}
  ) {
    if (disposed) return;

    if (typeof style === 'object') {
      overrides = style;
      strength = overrides.strength ?? strength;
      style = overrides.style ?? 'enemy';
    }

    const data = EXPLOSION_STYLES[style] ??
      EXPLOSION_STYLES.enemy;

    const p = point(position);

    const power = clamp(strength, 0.17, 4.7);

    const scale = style === 'boss'
      ? clamp(Math.sqrt(power) * 0.71, 0.81, 1.53)
      : clamp(Math.sqrt(power), 0.43, 1.91);

    const localSeed = overrides.seed ?? hash32(
      seed ^ Math.imul(frameIndex + 1, 731) ^
      Math.floor(p.x * 1973) ^ Math.floor(p.y * 7907)
    );

    const stream = createRandom(localSeed);

    const radius = data.radius * scale;

    const color = overrides.color ?? data.color;
    const core = overrides.core ?? data.core;

    const intensity = overrides.intensity ?? 1;

    const inherited = overrides.velocity ??
      (Number.isFinite(overrides.vx)
        ? [overrides.vx, overrides.vy ?? 0, overrides.vz ?? 0]
        : null);

    const quantity = clamp(
      Math.sqrt(power), 0.53, style === 'boss' ? 1.47 : 1.29
    );

    flare(p, core, radius * 0.69, 3.91 * intensity, 0.19);

    particles.burst('spark', p, data.sparks * quantity, {
      rng: stream,
      color: core,
      endColor: data.end,
      speedScale: scale,
      sizeScale: scale * 0.91,
      spread: radius * 0.071,
      intensity: 4.71 * intensity,
      depthSpread: 0.73,
      inherit: inherited,
      inheritance: 0.17,
      radial: true,
      jitter: 0.19
    });

    particles.burst('ember', p, data.embers * quantity, {
      rng: stream,
      color,
      endColor: data.end,
      sizeScale: scale,
      speedScale: scale * 1.13,
      spread: radius * 0.19,
      delaySpread: 0.13,
      inherit: inherited,
      inheritance: 0.13
    });

    particles.burst('fire', p, data.fire * quantity, {
      rng: stream,
      color,
      endColor: data.end,
      sizeScale: scale * 0.93,
      speedScale: scale,
      spread: radius * 0.21,
      delaySpread: 0.117,
      intensity: 2.31 * intensity,
      depthSpread: 0.57
    });

    particles.burst('smoke', p, data.smoke * quantity, {
      rng: stream,
      color: style === 'ice' ? 0x81b9e3 : 0x8c6969,
      endColor: style === 'ice' ? 0x426199 : 0x3c3959,
      sizeScale: scale,
      speedScale: scale * 0.81,
      spread: radius * 0.19,
      delay: 0.091,
      delaySpread: 0.21,
      intensity: 0.39
    });

    if (detail > 0 || power > 0.93) {
      particles.burst(
        style === 'ice' ? 'shard' : 'debris',
        p, data.debris * quantity, {
          rng: stream,
          sizeScale: scale,
          speedScale: scale,
          color: style === 'ice' ? 0x9adfff : 0xb59063,
          inherit: inherited,
          inheritance: 0.31
        }
      );

      if (data.plates > 0) {
        particles.burst('plate', p, data.plates * quantity, {
          rng: stream,
          sizeScale: scale,
          speedScale: scale,
          delaySpread: 0.13,
          color: overrides.plateColor ?? 0x9d9eb3
        });
      }
    }

    playShockwave(p, {
      radius: data.shock * scale,
      duration: data.duration,
      color,
      thickness: style === 'boss' ? 0.019 : 0.027,
      intensity: style === 'boss' ? 2.71 : 1.47,
      fill: 0.037,
      distortion: 0.023,
      secondary: 0.31
    });

    if (style !== 'chain' && detail > 0) {
      playShockwave(p, {
        radius: data.shock * scale * 1.19,
        duration: data.duration * 1.13,
        delay: 0.039,
        color: core,
        aspect: stream.range(0.17, 0.39),
        rotation: stream.range(-0.43, 0.43),
        thickness: 0.017,
        intensity: 0.91,
        secondary: 0.13,
        distortion: 0.009
      });
    }

    if (style === 'heavy' || style === 'carrier' ||
      style === 'spool') {
      for (let i = 0; i < 3; i++) {
        const angle = stream.angle();

        const secondary = p.clone().add(
          new V3(
            Math.cos(angle) * radius * 0.39,
            Math.sin(angle) * radius * 0.39,
            stream.range(-0.13, 0.13)
          )
        );

        queue.add(
          time + 0.09 + i * 0.093,
          'secondary',
          secondary,
          {
            color,
            core,
            radius: radius * 0.43,
            seed: hash32(localSeed ^ (i + 1))
          }
        );
      }
    }

    lights.emit(
      p,
      color,
      Math.min(13.7, 1.71 * scale * power),
      0.31 + scale * 0.11,
      2.71 + radius * 1.31,
      time
    );

    const distance = p.distanceTo(hero);

    addImpulse(
      data.impulse * scale *
        lerp(1.13, 0.43, smooth(0.1, 8.7, distance)),
      p,
      Math.min(0.53, power * 0.057)
    );
  }

  function getRibbon() {
    const existing = cableFree.pop();

    if (existing) return existing;

    const ribbon = buildEnergyRibbon({
      segments: detail === 2 ? 41 : 29
    });

    root.add(ribbon.root);

    return ribbon;
  }

  function setCable(id, path, style = {}) {
    if (disposed || id == null) return null;

    if (!path) {
      const record = cableRecords.get(id);

      if (record) {
        record.ribbon.hide();
        cableRecords.delete(id);
        cableFree.push(record.ribbon);
      }

      return null;
    }

    const provided = typeof style === 'string'
      ? { name: style } : style;

    const name = provided.name ?? provided.type ?? 'suture';

    let record = cableRecords.get(id);

    if (!record) {
      const limit = options.maxRibbons ?? 96;

      if (cableRecords.size >= limit) return null;

      record = {
        id,
        name,
        ribbon: getRibbon(),
        frame: frameIndex,
        persistent: false,
        expires: Infinity,
        path: null,
        style: null,
        start: new V3(),
        end: new V3()
      };

      cableRecords.set(id, record);
    }

    record.name = name;
    record.frame = frameIndex;
    record.path = path;
    record.persistent = Boolean(provided.persistent);

    record.expires = Number.isFinite(provided.duration)
      ? time + provided.duration : Infinity;

    record.style = {
      ...cableStyle(name),
      phase: hash32(String(id)) / 4294967296 * TAU,
      ...provided
    };

    record.ribbon.setPath(path, record.style);
    record.ribbon.update(time);

    return record.ribbon;
  }

  function removeCable(id) {
    setCable(id, null);
  }

  function secondaryBurst(record) {
    const p = record.position;
    const data = record.options;

    flare(
      p, data.core ?? 0xffe1a1,
      data.radius ?? 0.43, 2.31, 0.19
    );

    particles.burst('fire', p, 5, {
      seed: data.seed,
      color: data.color ?? 0xff953f,
      endColor: 0xff3217,
      sizeScale: (data.radius ?? 0.43) * 1.31,
      speedScale: 0.73
    });

    particles.burst('spark', p, 11, {
      seed: hash32((data.seed ?? seed) ^ 731),
      color: data.core ?? 0xffe4ad,
      speedScale: 0.79
    });
  }

  function processQueue(record) {
    const data = record.options;

    switch (record.type) {
      case 'secondary':
        secondaryBurst(record);
        break;

      case 'chain':
        playExplosion(
          record.position,
          data.style ?? 'chain',
          data.strength ?? 1,
          data
        );
        break;

      case 'shock':
        playShockwave(record.position, data);
        break;

      case 'flare':
        flare(
          record.position,
          data.color,
          data.size,
          data.intensity,
          data.life
        );
        break;

      case 'spark':
        particles.burst('spark', record.position,
          data.count ?? 13, data
        );
        break;
    }
  }

  function beginBossDestruction(position, event, context) {
    const sequence = createBossDestructionSequence(
      event.seed ?? hash32(seed ^ 0xdea41904)
    );

    const record = {
      sequence,
      origin: point(position),
      birth: time,
      sources: new Map()
    };

    const rig = context?.bossRig ??
      context?.deedholder ??
      context?.bossView;

    if (rig?.getDebrisSources) {
      for (const source of rig.getDebrisSources()) {
        if (source.position && !record.sources.has(source.id)) {
          record.sources.set(source.id, point(source.position));
        }
      }
    }

    bossSequences.push(record);
  }

  function updateBossSequences() {
    for (let i = bossSequences.length - 1; i >= 0; i--) {
      const record = bossSequences[i];

      const elapsed = Math.max(0, time - record.birth);

      record.sequence.update(elapsed, cue => {
        const source = cue.part
          ? record.sources.get(cue.part)
          : null;

        if (source) {
          temp.copy(source);
        } else {
          temp.copy(record.origin);

          temp.x += cue.x ?? 0;
          temp.y += cue.y ?? 0;
          temp.z += cue.z ?? 0;
        }

        switch (cue.type) {
          case 'flash':
            flare(
              temp, cue.color,
              cue.size, cue.intensity, 0.29
            );

            lights.emit(
              temp, cue.color, 13.7, 0.43, 8.7, time
            );

            addImpulse(0.39, temp, 0.31);
            break;

          case 'shock':
            playShockwave(temp, cue);
            break;

          case 'explosion':
            playExplosion(
              temp, cue.style, cue.strength, {
                seed: hash32(record.sequence.seed ^ cue.order)
              }
            );
            break;

          case 'fracture':
            particles.burst('plate', temp, cue.count, {
              color: cue.color,
              speedScale: 1.13,
              sizeScale: 1.37,
              delaySpread: 0.11
            });

            particles.burst('spark', temp, cue.count * 3, {
              color: cue.color,
              speedScale: 1.31,
              sizeScale: 1.13
            });
            break;

          case 'aftershock':
            particles.burst('ember', temp, 15, {
              sizeScale: cue.strength,
              speedScale: 1.31
            });

            particles.burst('fire', temp, 4, {
              sizeScale: cue.strength,
              intensity: 1.91
            });

            break;
        }
      });

      if (elapsed > record.sequence.duration) {
        bossSequences.splice(i, 1);
      }
    }
  }

  function musicalImpact(position, event) {
    const color = event.color ?? 0xffd77b;

    const size = event.style === 'boss'
      ? 0.21 : event.style === 'cancel' ? 0.097 : 0.147;

    flare(position, color, size, 2.31, 0.117);

    velocity.set(
      -(event.vx ?? 1),
      -(event.vy ?? 0),
      0.19
    );

    if (velocity.lengthSq() > EPSILON) velocity.normalize();

    particles.burst('spark', position,
      event.style === 'cancel' ? 3 : 8, {
        color,
        endColor: 0xff8437,
        direction: velocity,
        directionality: 0.43,
        speedScale: 0.57,
        sizeScale: 0.73,
        lifeScale: 0.63
      }
    );

    if (event.style !== 'cancel') {
      playShockwave(position, {
        radius: size * 1.79,
        duration: 0.19,
        thickness: 0.047,
        intensity: 1.37,
        color,
        secondary: 0
      });
    }
  }

  function shieldHit(position, event) {
    const color = event.blocked
      ? 0xff9851 : 0x6edfff;

    particles.burst('electric', position, 9, {
      color,
      speedScale: 0.71,
      sizeScale: 0.81
    });

    playShockwave(position, {
      color,
      radius: event.blocked ? 0.49 : 0.37,
      duration: 0.29,
      aspect: 0.81,
      thickness: 0.039,
      intensity: 1.91,
      secondary: 0.49
    });

    flare(position, color, 0.17, 2.17, 0.137);
  }

  function handleEvent(event, context = {}) {
    if (disposed || !event) return;

    if (event.type === EVENT.RESET) {
      reset(event.seed ?? seed);

      if (context.snapshot?.epoch != null) {
        lastEpoch = context.snapshot.epoch;
      } else if (context.epoch != null) {
        lastEpoch = context.epoch;
      } else if (event.epoch != null) {
        lastEpoch = event.epoch;
      }

      return;
    }

    if (context.anchors) frameAnchors = context.anchors;

    if (Number.isFinite(event.simulationTime)) {
      time = Math.max(time, event.simulationTime);
    }

    eventPosition(event, context, origin);

    switch (event.type) {
      case EVENT.SHOT: {
        latestShot = time;
        latestString = event.string ?? 0;
        latestShotColor = event.color ?? 0xffdc79;

        if (!event.harmony) {
          const source = context.muzzle ??
            context.anchors?.muzzle ??
            frameAnchors?.muzzle;

          if (source) point(source, origin);

          flare(
            origin,
            latestShotColor,
            0.151,
            3.17,
            0.089
          );

          particles.burst('gold', origin, 5, {
            color: latestShotColor,
            direction: [1, 0.19, 0.13],
            directionality: 0.63,
            speedScale: 0.73,
            sizeScale: 0.73,
            lifeScale: 0.57
          });

          if (detail >= 1) {
            lights.emit(
              origin, latestShotColor,
              0.47, 0.103, 1.31, time
            );
          }
        }

        break;
      }

      case EVENT.IMPACT:
        musicalImpact(origin, event);
        break;

      case EVENT.ENEMY_HIT:
        if ((event.hp ?? 0) > 0) {
          particles.burst('spark', origin, 4, {
            sizeScale: 0.67,
            speedScale: 0.53,
            lifeScale: 0.51
          });
        }
        break;

      case EVENT.EXPLOSION: {
        const style = event.style ?? 'enemy';
        const strength = event.strength ?? 1;

        if (style === 'chain' && event.sourceKind === ENTITY_KIND.DOG) {
          if (time - lastChainTime > 0.13) chainIndex = 0;

          lastChainTime = time;

          const delay = Math.min(0.43, chainIndex++ * 0.047);

          queue.add(time + delay, 'chain', origin, {
            ...event,
            style,
            strength
          });
        } else {
          playExplosion(origin, style, strength, event);
        }

        break;
      }

      case EVENT.SHIELD_HIT:
        shieldHit(origin, event);
        break;

      case EVENT.SHIELD_BREAK:
        particles.burst('electric', origin, 27, {
          color: 0xb7f8ff,
          endColor: 0x516cff,
          radial: true,
          speedScale: 1.13
        });

        particles.burst('crystal', origin, 15, {
          color: 0x91ddff,
          sizeScale: 0.91
        });

        playShockwave(origin, {
          color: 0x89eaff,
          radius: (event.radius ?? 0.51) * 2.39,
          duration: 0.43,
          intensity: 2.31,
          distortion: 0.057
        });

        addImpulse(0.11, origin, 0.039);
        break;

      case EVENT.HERO_HIT:
        lastHeroHit = time;

        particles.burst('spark', origin, 23, {
          direction: [-1, 0.43, 0.31],
          directionality: 0.37,
          speedScale: 0.93
        });

        particles.burst('wood', origin, 5, {
          speedScale: 0.69,
          sizeScale: 0.71
        });

        playShockwave(origin, {
          color: 0xff6b43,
          radius: 1.13,
          duration: 0.39,
          intensity: 1.29,
          aspect: 0.73
        });

        addImpulse(0.53, origin, 0.19);
        break;

      case EVENT.HERO_HEAL:
        particles.burst('gold', origin, 21, {
          color: 0xffefa9,
          endColor: 0x79ffce,
          direction: [0.13, 1, 0.13],
          directionality: 0.59,
          speedScale: 0.69
        });
        break;

      case EVENT.GRAZE:
        particles.burst('streak', origin, 4, {
          color: 0xc6f6ff,
          direction: [-1, 0.071, 0.13],
          directionality: 0.93,
          speedScale: 0.43,
          lifeScale: 0.47
        });

        addImpulse(0.057, origin);
        break;

      case EVENT.PICKUP: {
        const color = event.pickupType === 'tea'
          ? 0x7affb7
          : event.pickupType === 'capo'
            ? 0xffe673 : 0xff904f;

        particles.burst('gold', origin, 23, {
          color,
          endColor: 0xffedb1,
          speedScale: 0.97,
          sizeScale: 1.13
        });

        playShockwave(origin, {
          color,
          radius: 0.91,
          duration: 0.47,
          intensity: 1.73,
          thickness: 0.023,
          secondary: 0.53
        });

        flare(origin, color, 0.31, 2.13);

        break;
      }

      case EVENT.HOOK_ATTACH:
        particles.burst('wood', origin, 11, {
          direction: [-1, 0.53, 0.21],
          directionality: 0.47
        });

        particles.burst('spark', origin, 29, {
          direction: [-0.71, 0.51, 0.31],
          directionality: 0.41
        });

        playShockwave(origin, {
          color: 0xffc069,
          radius: 0.73,
          duration: 0.37,
          aspect: 0.53,
          intensity: 1.31
        });

        addImpulse(0.41, origin, 0.071);
        break;

      case EVENT.HOOK_RELEASE:
        removeCable('recovery:main');

        particles.burst('electric', origin, 17, {
          color: 0xffd677,
          direction: [1, 0.19, 0.31],
          directionality: 0.57
        });

        addImpulse(0.17, origin);
        break;

      case EVENT.LAUNCH:
      case EVENT.BOOST:
        particles.burst('streak', origin, 53, {
          direction: [-1, 0, 0],
          directionality: 0.93,
          speedScale: 1.31,
          spread: 1.19,
          delaySpread: 0.19
        });

        particles.burst('gold', origin, 29, {
          direction: [-1, 0.13, 0.17],
          directionality: 0.71,
          speedScale: 1.37
        });

        playShockwave(origin, {
          color: 0xffca71,
          radius: 3.31,
          duration: 0.67,
          aspect: 0.49,
          rotation: -0.17,
          intensity: 1.73
        });

        addImpulse(
          event.type === EVENT.BOOST ? 0.43 : 0.27,
          origin, 0.13
        );
        break;

      case EVENT.TETHER_BREAK:
        removeCable(`suture:${event.id}`);

        particles.burst('electric', origin, 19, {
          color: 0xe1a9ff,
          endColor: 0x685cff,
          sizeScale: 1.17
        });

        if (Number.isFinite(event.ax)) {
          const a = map({
            x: event.ax, y: event.ay, z: 0.13
          }, temp);

          const b = map({
            x: event.bx, y: event.by, z: 0.13
          }, tempB);

          for (let i = 0; i < 9; i++) {
            tempC.lerpVectors(a, b, i / 8);

            particles.emit('electric', {
              position: tempC,
              color: 0xdf9dff,
              size: rng.range(0.039, 0.097),
              life: rng.range(0.17, 0.43)
            });
          }
        }

        break;

      case EVENT.FETCH_START:
        particles.burst('gold', origin, 21, {
          color: 0xffda85,
          direction: [-1, 0.43, 0.19],
          directionality: 0.43,
          speedScale: 1.31
        });

        addImpulse(0.119, origin);
        break;

      case EVENT.FETCH_HIT:
        particles.burst('electric', origin, 23, {
          color: 0xffe19d,
          endColor: 0x937aff,
          radial: true
        });

        playShockwave(origin, {
          color: 0xffd47b,
          radius: 1.71,
          duration: 0.53,
          intensity: 2.13,
          thickness: 0.031
        });

        addImpulse(0.19, origin, 0.063);
        break;

      case EVENT.FETCH_END:
        removeCable('clementine:fetch');

        particles.burst('gold', origin, 13, {
          color: 0xffdc91,
          speedScale: 0.57
        });
        break;

      case EVENT.DOG_BARK:
        playShockwave(origin, {
          color: 0xffe3a7,
          radius: 0.67 * (event.strength ?? 1),
          duration: 0.31,
          intensity: 0.91,
          thickness: 0.031,
          aspect: 0.79,
          secondary: 0.57
        });
        break;

      case EVENT.SPECIAL_START:
        flare(origin, 0xffe7a1, 0.47, 3.71, 0.29);

        particles.burst('gold', origin, 43, {
          color: 0xffeda7,
          endColor: 0xff8a43,
          speedScale: 0.71,
          sizeScale: 1.37,
          lifeScale: 1.13
        });

        lights.emit(origin, 0xffcd73, 3.91, 0.47, 3.7, time);
        break;

      case EVENT.SPECIAL_PULSE: {
        const power = event.strength ?? 1;
        const radius = event.radius ?? 13.7;

        playShockwave(origin, {
          radius,
          duration: 0.89,
          color: 0xffdc7f,
          intensity: 2.71 * power,
          thickness: 0.013,
          distortion: 0.019,
          secondary: 0.73,
          fill: 0.031,
          ease: 2.17
        });

        playShockwave(origin, {
          radius: radius * 0.91,
          duration: 0.93,
          delay: 0.039,
          color: 0x8ceaff,
          intensity: 1.91 * power,
          thickness: 0.011,
          aspect: 0.87,
          rotation: -0.079,
          secondary: 0.17
        });

        particles.burst('gold', origin, 113 * power, {
          color: 0xfff1b7,
          endColor: 0xff963b,
          speed: [3.7, 13.7],
          life: [0.49, 1.31],
          radial: true,
          depthSpread: 0.27,
          sizeScale: 1.39,
          drag: 0.61
        });

        flare(origin, 0xfff6d7, 0.91, 4.13, 0.27);

        addImpulse(0.51 * power, origin, 0.19 * power);
        break;
      }

      case EVENT.BOSS_CHARGE:
        flare(origin, 0xffab59, 0.29, 2.31, 0.29);
        break;

      case EVENT.BOSS_FIRE:
        particles.burst('spark', origin, 23, {
          color: 0xffe091,
          direction: [-1, 0, 0.17],
          directionality: 0.69,
          speedScale: 0.83
        });

        flare(origin, 0xffba61, 0.43, 3.31, 0.17);

        playShockwave(origin, {
          radius: 0.87,
          duration: 0.37,
          color: 0xff8341,
          intensity: 1.31
        });
        break;

      case EVENT.BOSS_HIT:
        lastBossFlash = time;

        particles.burst('spark', origin, 9, {
          color: 0xffe4a1,
          direction: [-1, 0.13, 0.43],
          directionality: 0.49,
          speedScale: 0.83
        });
        break;

      case EVENT.BOSS_PART_DESTROYED:
        if (event.part !== 'core') {
          particles.burst('plate', origin, 13, {
            sizeScale: 1.49,
            speedScale: 1.27,
            color: 0xd3ad77
          });
        }

        addImpulse(0.31, origin, 0.117);
        break;

      case EVENT.BOSS_DESTROYED:
        beginBossDestruction(origin, event, context);

        addImpulse(0.71, origin, 0.39);
        break;

      case EVENT.SUN_RELEASE:
        flare(origin, 0xfff1b3, 1.31, 4.71, 0.39);

        playShockwave(origin, {
          radius: 5.71,
          duration: 1.49,
          color: 0xffe18d,
          intensity: 1.91,
          thickness: 0.013,
          aspect: 0.71,
          rotation: 0.091
        });

        particles.burst('gold', origin, 73, {
          sizeScale: 1.31,
          speedScale: 1.73,
          lifeScale: 1.91,
          radial: true
        });
        break;

      case EVENT.CROSSING:
        particles.burst('streak', hero, 47, {
          color: event.to === 2 ? 0x9beaff : 0xffb67f,
          direction: [-1, 0.031, 0],
          directionality: 0.97,
          speedScale: 1.71,
          spread: 2.13
        });
        break;

      case EVENT.EPILOGUE:
        for (const [id] of cableRecords) removeCable(id);

        particles.burst('plate', [1.37, 0.13, -3.71], 17, {
          size: [0.071, 0.23],
          speed: [0.19, 0.93],
          life: [2.71, 4.71],
          direction: [-1, 0.17, -0.13],
          directionality: 0.53,
          spread: 1.91,
          spin: [-1.71, 1.71],
          color: 0xb7a58d
        });
        break;
    }
  }

  function updateAnchors(snapshot, anchors) {
    const h = snapshot.hero ?? {};
    const d = snapshot.dog ?? {};
    const b = snapshot.boss ?? {};

    map(h, temp);

    readPoint(anchors, [
      'heroCenter', 'heroFocus', 'hero', 'player'
    ], temp, hero);

    map({
      x: h.muzzleX ?? h.x + 0.59,
      y: h.muzzleY ?? h.y + 0.31,
      z: 0.19
    }, temp);

    readPoint(anchors, [
      'muzzle', 'banjoMuzzle', 'instrument'
    ], temp, muzzle);

    map(d, temp);

    readPoint(anchors, [
      'dogMouth', 'mouth', 'mouthAnchor',
      'dogFocus', 'dog'
    ], temp, dog);

    map(b, temp);

    readPoint(anchors, [
      'bossFocus', 'bossCenter', 'boss'
    ], temp, boss);

    temp.copy(hero).add(tempB.set(1.19, -0.23, -0.43));

    readPoint(anchors, [
      'hook', 'recoveryHook', 'hookFocus'
    ], temp, hook);
  }

  function updateShots(snapshot) {
    bolts.begin(time);

    currentTrailIds.clear();

    for (const shot of snapshot.friendly ?? []) {
      if (shot.delay > 0 || shot.visible === false) continue;

      map(shot, mapped);

      const age = shot.age ?? 1;

      const tailLength = Math.min(
        1.13,
        Math.max(0.039, age * (shot.speed ?? 17.3))
      );

      const speed = Math.max(
        0.01, Math.hypot(shot.vx, shot.vy)
      );

      map({
        x: shot.x - shot.vx / speed * tailLength,
        y: shot.y - shot.vy / speed * tailLength,
        z: shot.z ?? 0.18
      }, mappedEnd);

      if (age < 0.071) {
        mappedEnd.lerp(
          muzzle,
          1 - smooth(0.013, 0.071, age)
        );
      }

      bolts.add(shot, {
        head: mapped,
        tail: mappedEnd,
        friendly: true
      });

      if (detail > 0 || !shot.harmony) {
        const id = `note:${shot.id}`;

        currentTrailIds.add(id);

        particles.trail(id, mapped, {
          type: 'note',
          color: shot.color ?? 0xffd97b,
          spacing: shot.harmony ? 0.157 : 0.117,
          sizeScale: shot.harmony ? 0.73 : 1,
          speedScale: 0.43
        });
      }
    }

    for (const shot of snapshot.hostile ?? []) {
      if (shot.delay > 0 || shot.visible === false) continue;

      map(shot, mapped);

      const speed = Math.max(
        0.01, Math.hypot(shot.vx, shot.vy)
      );

      const tailLength = Math.min(
        0.49, speed * 0.069,
        Math.max(0.037, (shot.age ?? 1) * speed)
      );

      map({
        x: shot.x - shot.vx / speed * tailLength,
        y: shot.y - shot.vy / speed * tailLength,
        z: shot.z ?? 0
      }, mappedEnd);

      bolts.add(shot, {
        head: mapped,
        tail: mappedEnd,
        friendly: false
      });

      if (detail === 2 && shot.type === 'solar' &&
        (shot.id & 1) === 0) {
        const id = `solar:${shot.id}`;

        currentTrailIds.add(id);

        particles.trail(id, mapped, {
          type: 'ember',
          color: shot.color,
          spacing: 0.17,
          lifeScale: 0.27,
          sizeScale: 0.63,
          speedScale: 0.13
        });
      }
    }

    for (const id of trailIds) {
      if (!currentTrailIds.has(id)) {
        particles.endTrail(id);
      }
    }

    trailIds.clear();

    for (const id of currentTrailIds) trailIds.add(id);

    bolts.end();
  }

  function updateCables(snapshot) {
    for (const tether of snapshot.tethers ?? []) {
      if (tether.broken || tether.visible === false) continue;

      const a = map({
        x: tether.ax,
        y: tether.ay,
        z: 0.117
      });

      const b = map({
        x: tether.bx,
        y: tether.by,
        z: 0.117
      });

      const charge = saturate(tether.charge ?? 1);

      setCable(`suture:${tether.id}`, {
        start: a,
        end: b
      }, {
        name: 'suture',
        width: 0.023 + charge * 0.041,
        opacity: 0.31 + charge * 0.67,
        intensity: 1.13 + charge * 1.37,
        segmented: 1 - charge * 0.87,
        wobble: 0.009 + charge * 0.017
      });
    }

    const h = snapshot.hero ?? {};
    const d = snapshot.dog ?? {};

    if (d.fetching) {
      const home = map({
        x: d.homeX ?? h.x + 0.69,
        y: d.homeY ?? h.y - 0.43,
        z: d.homeZ ?? 0.14
      });

      const progress = d.fetchProgress ?? 0;

      setCable('clementine:fetch', {
        start: home,
        end: dog
      }, {
        name: 'fetch',
        sag: 0.119 + Math.sin(progress * Math.PI) * 0.13,
        width: 0.043 + Math.sin(progress * Math.PI) * 0.027,
        wobble: d.returning ? 0.037 : 0.019,
        speed: d.returning ? -19.3 : 19.3
      });

      if (d.carrying && d.returning) {
        const debrisEnd = dog.clone().add(
          new V3(0.31, -0.13, -0.37)
        );

        setCable('clementine:prize', {
          start: dog,
          end: debrisEnd
        }, {
          name: 'hook',
          width: 0.029,
          sag: 0.091,
          intensity: 1.31
        });
      }
    }

    const hookState = snapshot.hookState ?? snapshot.hook;

    if (!snapshot.hookReleased &&
      ['approach', 'latched', 'taut', 'towing'].includes(hookState)) {
      const tug = readPoint(
        frameAnchors,
        ['tug', 'tugHook', 'recoveryTug', 'netOrigin'],
        [hero.x + 7.9, hero.y + 2.19, hero.z - 2.31],
        temp
      ).clone();

      const tension = hookState === 'taut' || hookState === 'towing';

      setCable('recovery:main', {
        start: hook,
        end: tug
      }, {
        name: 'hook',
        width: tension ? 0.071 : 0.053,
        sag: tension ? 0.031 : 0.39,
        intensity: tension ? 2.31 : 1.43,
        opacity: hookState === 'approach'
          ? smooth(0, 0.31, snapshot.hookProgress ?? 0)
          : 1
      });

      if (hookState === 'approach' || hookState === 'latched') {
        const netProgress = snapshot.hookProgress ?? 0;

        for (let i = -2; i <= 2; i++) {
          if (i === 0) continue;

          const end = hook.clone();

          end.x += 0.53 + Math.abs(i) * 0.23;
          end.y += i * (0.73 + netProgress * 0.17);
          end.z -= Math.abs(i) * 0.49;

          setCable(`recovery:net:${i}`, {
            start: tug,
            end
          }, {
            name: 'hook',
            width: 0.019,
            intensity: 0.93,
            opacity: 0.37 * (
              hookState === 'approach'
                ? smooth(0, 0.31, netProgress)
                : 1 - smooth(0.43, 1, netProgress)
            ),
            sag: 0.11,
            segmented: 0.71
          });
        }
      }
    }

    let telegraphs = 0;

    const maximum = [3, 7, 13][detail];

    for (const enemy of snapshot.enemies ?? []) {
      if (enemy.shieldActive && detail > 0) {
        const r = enemy.shieldRadius ?? 0.49;
        const angle = enemy.shieldAngle ?? Math.PI;
        const half = enemy.shieldHalfAngle ?? 1.08;

        const path = [];

        for (let i = 0; i <= 12; i++) {
          const a = angle - half + i / 12 * half * 2;

          path.push(map({
            x: enemy.x + Math.cos(a) * r,
            y: enemy.y + Math.sin(a) * r,
            z: (enemy.z ?? 0) + 0.091
          }));
        }

        setCable(`shield:${enemy.id}`, path, {
          name: 'shield',
          intensity: 0.79 + (enemy.shieldFlash ?? 0) * 1.31,
          opacity: 0.57,
          width: 0.027,
          segmented: 0.71
        });
      }

      if ((enemy.telegraph ?? 0) < 0.23 ||
        telegraphs >= maximum) continue;

      const charge = saturate(enemy.telegraph);

      const distance = Math.min(
        4.91,
        Math.hypot(hero.x - enemy.x, hero.y - enemy.y)
      );

      const a = map({
        x: enemy.x - 0.13,
        y: enemy.y,
        z: (enemy.z ?? 0) + 0.13
      });

      const b = map({
        x: enemy.x + (enemy.aimX ?? -1) * distance,
        y: enemy.y + (enemy.aimY ?? 0) * distance,
        z: (enemy.z ?? 0) + 0.13
      });

      if (enemy.type !== 'bell' && enemy.type !== 'crown') {
        setCable(`aim:${enemy.id}`, {
          start: a,
          end: b
        }, {
          name: 'aim',
          color: enemy.type === 'suture' ? 0xd589ff : 0xff5941,
          opacity: charge * 0.39,
          width: 0.009 + charge * 0.013
        });
      }

      telegraphs++;
    }

    const b = snapshot.boss;

    if (b?.active && !b.destroyed &&
      (b.attackCharge ?? 0) > 0.09) {
      const part = b.parts?.find(item =>
        item.id === b.attackPart
      ) ?? b.core ?? b;

      const start = map(part);

      const endpoint = map({
        x: part.x + (b.aimX ?? -1) * 7.31,
        y: part.y + (b.aimY ?? 0) * 7.31,
        z: part.z ?? 0
      });

      setCable('boss:aim', {
        start, end: endpoint
      }, {
        name: 'aim',
        color: 0xff973f,
        core: 0xffdf83,
        width: 0.019 + b.attackCharge * 0.031,
        opacity: b.attackCharge * 0.73,
        frequency: 111,
        speed: 13.7
      });
    }

    for (const [id, record] of cableRecords) {
      if (record.expires <= time ||
        (!record.persistent && record.frame !== frameIndex)) {
        removeCable(id);
      } else if (record.persistent) {
        record.ribbon.update(time);
      }
    }
  }

  function updateAmbient(frame, snapshot, dt) {
    if (dt <= 0) return;

    const flight = clamp(
      snapshot.flight ?? snapshot.speedNormalized ?? 0,
      0, 2
    );

    const stage = snapshot.stage ?? 1;

    const colors = stage === 1
      ? [0xffd38d, 0x9ad6ff, 0xffb67d]
      : stage === 2
        ? [0xb6f5ff, 0x71caff, 0xd1c5ff]
        : [0xff9457, 0x9eacff, 0xffdb93];

    const density = [0.43, 0.73, 1][detail];

    if (flight > 0.13) {
      streakBudget += dt *
        (19 + flight * flight * 63) * density;

      let count = 0;

      while (streakBudget >= 1 && count++ < 19) {
        streakBudget--;

        const side = rng() < 0.5 ? -1 : 1;

        const close = rng() < 0.23;

        temp.set(
          rng.range(3.9, 9.73),
          side * rng.range(close ? 1.83 : 0.43, 5.39),
          close ? rng.range(-0.31, 1.79) : rng.range(-7.3, -1.31)
        );

        // Keep the optical center clear of the face and instrument.
        if (Math.abs(temp.y - hero.y) < 0.71 && temp.z > -1) {
          temp.y += side * 1.17;
        }

        particles.emit('streak', {
          position: temp,
          color: colors[Math.floor(rng() * colors.length)],
          velocity: [
            -rng.range(13.7, 31.7) * flight,
            rng.range(-0.67, 0.67),
            rng.range(-0.43, 0.43)
          ],
          size: close
            ? rng.range(0.009, 0.017)
            : rng.range(0.007, 0.013),
          stretch: rng.range(0.031, 0.079),
          life: rng.range(0.31, 0.67),
          intensity: close ? 1.43 : 0.93
        });
      }

      streakBudget = Math.min(streakBudget, 3);

      exhaustBudget += dt * 37 * flight * density;

      while (exhaustBudget >= 1) {
        exhaustBudget--;

        temp.copy(hero);

        temp.x -= rng.range(0.43, 0.79);
        temp.y -= rng.range(0.57, 0.89);
        temp.z += rng.range(-0.13, 0.19);

        particles.emit(rng() < 0.61 ? 'gold' : 'ion', {
          position: temp,
          velocity: [
            -rng.range(2.13, 5.71) * flight,
            rng.signed() * 0.43,
            rng.signed() * 0.43
          ],
          size: rng.range(0.017, 0.053),
          life: rng.range(0.17, 0.49),
          intensity: 1.71
        });
      }
    }

    dustBudget += dt *
      (snapshot.portrait ? 9.71 : 13.7) * density;

    while (dustBudget >= 1) {
      dustBudget--;

      temp.set(
        rng.range(-5.7, 7.3),
        rng.range(-3.9, 4.7),
        rng.range(-5.71, 0.39)
      );

      particles.emit('dust', {
        position: temp,
        color: colors[Math.floor(rng() * colors.length)],
        velocity: [
          -rng.range(0.13, 0.71) * (1 + flight),
          rng.signed() * 0.13,
          rng.signed() * 0.11
        ],
        intensity: 0.61,
        size: rng.range(0.011, 0.031)
      });
    }
  }

  function updateDog(snapshot, dt) {
    const d = snapshot.dog;

    if (!d?.fetching || dt <= 0) {
      dogBudget = 0;
      particles.endTrail('clementine:gold');
      return;
    }

    particles.trail('clementine:gold', dog, {
      type: 'gold',
      color: 0xffd485,
      endColor: 0xff822f,
      spacing: 0.079,
      sizeScale: 0.71,
      lifeScale: 0.61,
      speedScale: 0.47
    });

    dogBudget += dt *
      (detail === 2 ? 39 : 21);

    while (dogBudget >= 1) {
      dogBudget--;

      temp.copy(dog);

      temp.y -= rng.range(0.13, 0.31);
      temp.z += rng.range(-0.079, 0.079);

      particles.emit('electric', {
        position: temp,
        color: d.returning ? 0xffd981 : 0x9ceaff,
        endColor: d.returning ? 0xff7143 : 0x7e73ff,
        velocity: [
          -(d.vx ?? 0) * 0.23 + rng.signed() * 0.71,
          rng.range(-1.17, 0.39),
          rng.signed() * 0.71
        ],
        size: rng.range(0.017, 0.047),
        life: rng.range(0.13, 0.31)
      });
    }
  }

  function updateSpecial(snapshot, dt) {
    const special = snapshot.special;

    if (!special?.active || dt <= 0) {
      specialBudget = 0;
      return;
    }

    const progress = saturate(special.progress ?? 0);

    const center = map(special, temp);

    const intensity = special.strength ?? 1;
    const radius = special.radius ?? 0;

    specialBudget += dt *
      (detail === 2 ? 171 : 93) *
      (1 - smooth(0.71, 1, progress));

    let count = 0;

    while (specialBudget >= 1 && count++ < 23) {
      specialBudget--;

      const angle = rng.angle();

      const r = special.released
        ? radius * rng.range(0.89, 1.013)
        : rng.range(0.19, 0.67) *
          (1 - progress * 0.53);

      tempB.copy(center);

      tempB.x += Math.cos(angle) * r;
      tempB.y += Math.sin(angle) * r;
      tempB.z += rng.signed() * 0.19;

      if (special.released) {
        velocity.set(
          Math.cos(angle) * rng.range(0.19, 1.37),
          Math.sin(angle) * rng.range(0.19, 1.37),
          rng.signed() * 0.71
        );
      } else {
        velocity.set(
          -Math.cos(angle) * 2.13,
          -Math.sin(angle) * 2.13,
          rng.signed() * 0.37
        );
      }

      particles.emit('gold', {
        position: tempB,
        velocity,
        color: rng() < 0.31 ? 0xb9f4ff : 0xffe4a3,
        endColor: 0xff8c31,
        size: rng.range(0.027, 0.079),
        life: rng.range(0.23, 0.71),
        intensity: 1.71 + intensity * 1.73
      });
    }

    specialBudget = Math.min(specialBudget, 5);
  }

  function updateChargeIndicators(snapshot, dt) {
    if (dt <= 0) return;

    for (const enemy of snapshot.enemies ?? []) {
      const charge = enemy.telegraph ?? 0;

      if (charge < 0.21) continue;

      if (rng() > dt * (13 + charge * 21)) continue;

      map(enemy, temp);

      temp.x -= 0.13;
      temp.z += 0.19;

      particles.emit('halo', {
        position: temp,
        color: enemy.type === 'ledger'
          ? 0x69d7ff
          : enemy.type === 'suture'
            ? 0xd17aff : 0xff6537,
        size: 0.071 + charge * 0.13,
        life: 0.113,
        intensity: 1.13 + charge * 1.53,
        growth: -0.31,
        velocity: [0, 0, 0]
      });
    }

    for (const mine of snapshot.hazards ?? []) {
      if (!mine.armed || rng() > dt * 13.1) continue;

      map(mine, temp);

      particles.emit('halo', {
        position: temp,
        color: 0xff592d,
        size: 0.071 + (mine.charge ?? 0) * 0.17,
        intensity: 1.13 + (mine.charge ?? 0) * 2.19,
        life: 0.13,
        velocity: [0, 0, 0]
      });
    }

    const b = snapshot.boss;

    if (b?.active && !b.destroyed && b.attackCharge > 0.17) {
      const part = b.parts?.find(
        item => item.id === b.attackPart
      ) ?? b;

      map(part, temp);

      if (rng() < dt * 49.7) {
        const a = rng.angle();
        const r = rng.range(0.19, 0.49);

        tempB.copy(temp);

        tempB.x += Math.cos(a) * r;
        tempB.y += Math.sin(a) * r;
        tempB.z += 0.13;

        particles.emit('electric', {
          position: tempB,
          velocity: [
            -Math.cos(a) * 1.73,
            -Math.sin(a) * 1.73,
            0
          ],
          color: 0xffcb6f,
          endColor: 0xff4923,
          size: rng.range(0.031, 0.079),
          life: 0.21,
          intensity: 2.71
        });
      }
    }
  }

  function update(frame = {}, snapshot = {}, anchors = {}) {
    if (disposed) return;

    const epoch = snapshot.epoch ?? lastEpoch;

    if (lastEpoch !== -1 && epoch !== lastEpoch) {
      reset(snapshot.seed ?? seed);
    }

    lastEpoch = epoch;

    activeFrame = frame;
    frameSnapshot = snapshot;
    frameAnchors = anchors;

    const nextTime = number(
      frame.simulationTime,
      snapshot.simulationTime,
      snapshot.time,
      time
    );

    if (nextTime < previousTime - 0.071) {
      reset(snapshot.seed ?? seed);
      lastEpoch = epoch;
    }

    const paused = Boolean(frame.paused ?? snapshot.paused);

    const dt = paused ? 0 : clamp(
      number(
        frame.simulationDelta,
        frame.delta,
        frame.dt,
        nextTime - previousTime
      ),
      0, 0.17
    );

    previousTime = nextTime;
    time = Math.max(0, nextTime);

    presentationTime = number(
      frame.presentationTime,
      snapshot.presentationTime,
      presentationTime
    );

    frameIndex++;

    updateAnchors(snapshot, anchors);

    updateShots(snapshot);
    updateCables(snapshot);

    queue.drain(time, processQueue);

    updateBossSequences();

    updateAmbient(frame, snapshot, dt);
    updateDog(snapshot, dt);
    updateSpecial(snapshot, dt);
    updateChargeIndicators(snapshot, dt);

    shocks.update(time);
    lights.update(time);

    if (options.updateParticles !== false) {
      particles.update({
        ...frame,
        simulationTime: time,
        simulationDelta: dt,
        paused
      }, frame.camera ?? options.camera);
    }

    root.visible = true;

    return {
      muzzleFlash: Math.exp(-Math.max(0, time - latestShot) * 27),
      heroFlash: Math.exp(-Math.max(0, time - lastHeroHit) * 9.1),
      bossFlash: Math.exp(-Math.max(0, time - lastBossFlash) * 17.3),
      latestString,
      latestShotColor,
      shockwaves: shocks.count,
      bolts: bolts.count,
      cables: cableRecords.size
    };
  }

  function setQuality(value) {
    detail = clamp(
      Math.round(
        typeof value === 'number' ? value : value?.level ?? 2
      ),
      0, 2
    );

    bolts.setQuality(detail);
    particles.setQuality?.(detail);

    return detail;
  }

  function reset(nextSeed = seed) {
    time = 0;
    previousTime = 0;
    presentationTime = 0;
    frameIndex = 0;

    rng = createRandom(nextSeed);

    streakBudget = 0;
    dustBudget = 0;
    exhaustBudget = 0;
    specialBudget = 0;
    dogBudget = 0;

    latestShot = -100;
    latestString = 0;
    latestShotColor = 0xffdd83;

    lastBossFlash = -100;
    lastHeroHit = -100;
    lastChainTime = -100;
    chainIndex = 0;

    bossSequences.length = 0;

    queue.reset();
    bolts.reset();
    shocks.reset();
    lights.reset();

    for (const record of cableRecords.values()) {
      record.ribbon.hide();
      cableFree.push(record.ribbon);
    }

    cableRecords.clear();

    for (const id of trailIds) particles.endTrail(id);

    trailIds.clear();
    currentTrailIds.clear();

    impulse.amount = 0;
    impulse.strength = 0;
    impulse.flash = 0;

    impulse.direction.set(0, 0, 0);

    impulse.x = impulse.y = impulse.z = 0;

    frameSnapshot = null;
    frameAnchors = null;
    activeFrame = null;

    particles.reset?.(nextSeed);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    queue.reset();

    bossSequences.length = 0;

    for (const record of cableRecords.values()) {
      record.ribbon.dispose();
    }

    for (const ribbon of cableFree) ribbon.dispose();

    cableRecords.clear();
    cableFree.length = 0;

    trailIds.clear();
    currentTrailIds.clear();

    bolts.dispose();
    shocks.dispose();
    lights.dispose();

    if (options.ownsParticles) particles.dispose();

    root.removeFromParent();
  }

  setQuality(options.quality ?? options.detail ?? 2);
  reset(seed);

  return {
    root,
    bolts,
    shocks,
    lights,

    handleEvent,
    update,
    playExplosion,
    playShockwave,
    setCable,
    removeCable,
    getCameraImpulse,
    setQuality,
    reset,
    dispose,

    get time() { return time; },
    get presentationTime() { return presentationTime; },
    get detail() { return detail; },

    getMetrics() {
      return {
        bolts: bolts.count,
        shockwaves: shocks.count,
        cables: cableRecords.size,
        pooledRibbons: cableFree.length,
        bossSequences: bossSequences.length,
        scheduledEvents: queue.length,
        particles: particles.getMetrics?.()
      };
    }
  };
}