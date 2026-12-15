import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, dampAngle, pulse, createRandom, hash32
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, lathe,
  shell, sculpt, ellipticalRing, mergeStatic
} from '../render/forms.js';

import { BOSS } from '../data/game.js';
import { BOSS_PHASES } from '../data/route.js';

// The Deedholder is an orbital machine, not a conventional ship.
// Its local XY plane faces the portrait camera. Positive Z is the near
// surface of the machinery. Its center is the confiscated stellar body.
//
// Numbered census rings progress outward from the receiver iris.
// The simulation and this rig share the upper/lower/core socket convention.

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const M4 = THREE.Matrix4;
const C = THREE.Color;

const DEFAULT_SEED = 0xdeed1904;

const RING_SPECS = [
  {
    radius: 0.947, width: 0.076, depth: 0.104,
    z: 0.311, count: 24, speed: 0.337,
    tilt: 0.053, phase: 0.13, color: 0xffc366
  },
  {
    radius: 1.183, width: 0.093, depth: 0.138,
    z: 0.192, count: 30, speed: -0.219,
    tilt: 0.102, phase: 0.71, color: 0xff7242
  },
  {
    radius: 1.451, width: 0.111, depth: 0.17,
    z: 0.041, count: 36, speed: 0.137,
    tilt: 0.068, phase: 1.13, color: 0xffbf60
  },
  {
    radius: 1.774, width: 0.14, depth: 0.198,
    z: -0.094, count: 42, speed: -0.101,
    tilt: 0.126, phase: 1.94, color: 0xff5136
  },
  {
    radius: 2.139, width: 0.162, depth: 0.247,
    z: -0.227, count: 48, speed: 0.072,
    tilt: 0.084, phase: 2.51, color: 0xffb451
  },
  {
    radius: 2.534, width: 0.181, depth: 0.281,
    z: -0.411, count: 60, speed: -0.047,
    tilt: 0.154, phase: 2.97, color: 0xff673d
  }
];

const SOCKET_DEFAULTS = {
  upper: [-0.964, 1.354, 0.445],
  lower: [-0.964, -1.354, 0.445],
  core: [0, 0, 0.503]
};

function place(parent, geometry, material, position, rotation, name) {
  const object = attach(parent, mesh(geometry, material), position, rotation);

  if (name) object.name = name;

  object.castShadow = false;
  object.receiveShadow = false;

  return object;
}

function anchor(parent, name, position) {
  const root = group(name, parent);

  root.position.fromArray(position);
  root.userData.anchor = true;

  return root;
}

function moving(parent, name, position = [0, 0, 0]) {
  const root = group(name, parent);

  root.position.fromArray(position);
  root.userData.dynamic = true;

  return root;
}

function tube(parent, material, points, radius, options = {}) {
  return place(parent, sweep(points, radius, {
    sides: 8,
    segments: Math.max(5, (points.length - 1) * 3),
    ...options
  }), material, null, null, options.name);
}

function ring(parent, material, radius, thickness, z, options = {}) {
  return place(
    parent,
    ellipticalRing(radius, radius, thickness, {
      segments: options.segments ?? 84,
      sides: options.sides ?? 8,
      ...options
    }),
    material,
    [
      options.x ?? 0,
      options.y ?? 0,
      z
    ],
    options.rotation,
    options.name
  );
}

function turn(parent, material, profile, position, options = {}) {
  return place(parent, lathe(profile, {
    axis: options.axis ?? 'z',
    segments: options.segments ?? 60,
    ...options
  }), material, position, options.rotation, options.name);
}

function plate(parent, material, outline, depth, position, options = {}) {
  return place(parent, shell(outline, depth, {
    bevel: options.bevel ?? Math.min(0.013, depth * 0.19),
    bevelSegments: 2,
    rounded: options.rounded ?? 0.018,
    ...options
  }), material, position, options.rotation, options.name);
}

function oval(parent, material, radii, position, options = {}) {
  return place(parent, sculpt({
    radius: radii,
    widthSegments: options.segments ?? 20,
    heightSegments: options.heightSegments ?? 13,
    ...options
  }), material, position, options.rotation, options.name);
}

function own(root, material) {
  root._ownedMaterials ??= new Set();
  root._ownedMaterials.add(material);
  return material;
}

function glow(root, color, amount = 1) {
  return own(root, new THREE.MeshBasicMaterial({
    name: 'Deedholder • furnace light',
    color: new C(color).multiplyScalar(amount),
    fog: false,
    toneMapped: false
  }));
}

function getPalette(root, materials) {
  return {
    dark: materials.get('gunmetal'),
    steel: materials.get('steel'),
    nickel: materials.get('nickel'),
    brass: materials.get('brass'),
    gold: materials.get('gold'),
    copper: materials.get('copper'),

    shell: own(root, materials.variant('enamel', {
      label: 'Deedholder • old ivory ceramic',
      color: 0xc9b69e,
      metalness: 0.41,
      roughness: 0.36,
      rim: 0.13
    })),

    black: own(root, materials.variant('gunmetal', {
      label: 'Deedholder • blue-black manganese armor',
      color: 0x263149,
      metalness: 0.74,
      roughness: 0.43,
      rim: 0.17
    })),

    red: own(root, materials.variant('enamel', {
      label: 'Deedholder • vermilion collection varnish',
      color: 0x913839,
      roughness: 0.32,
      metalness: 0.49,
      rim: 0.13
    })),

    heat: glow(root, 0xff501e, 3.1),
    hot: glow(root, 0xffbb53, 4.3),
    white: glow(root, 0xffefd2, 4.9),
    cold: glow(root, 0x66caff, 2.4)
  };
}

function disposeTree(root) {
  const geometries = new Set();
  const materials = new Set();

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);

    if (object._ownedMaterials) {
      for (const material of object._ownedMaterials) {
        materials.add(material);
      }
    }

    if (object.isInstancedMesh) object.dispose();
  });

  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();

  root.removeFromParent();
}

// A mechanical assembly is baked by material once. Thereafter one matrix
// moves the entire physical component, including its trim and light strips.
function bake(root) {
  const groups = new Map();
  const remove = [];
  const sources = new Set();

  root.updateMatrixWorld(true);

  const inverse = new M4().copy(root.matrixWorld).invert();
  const transform = new M4();

  function visit(node) {
    if (node !== root && node.userData.dynamic) return;

    if (node.isMesh && !node.isInstancedMesh &&
      !Array.isArray(node.material)) {
      const source = node.geometry;
      const geometry = source.index
        ? source.toNonIndexed() : source.clone();

      transform.multiplyMatrices(inverse, node.matrixWorld);
      geometry.applyMatrix4(transform);

      for (const key of Object.keys(geometry.attributes)) {
        if (!['position', 'normal', 'uv'].includes(key)) {
          geometry.deleteAttribute(key);
        }
      }

      if (!geometry.attributes.normal) geometry.computeVertexNormals();

      if (!geometry.attributes.uv) {
        geometry.setAttribute(
          'uv',
          new THREE.BufferAttribute(
            new Float32Array(geometry.attributes.position.count * 2), 2
          )
        );
      }

      let list = groups.get(node.material);

      if (!list) {
        list = [];
        groups.set(node.material, list);
      }

      list.push(geometry);
      remove.push(node);
      sources.add(source);
    }

    for (const child of node.children) visit(child);
  }

  visit(root);

  for (const object of remove) object.removeFromParent();

  for (const [material, list] of groups) {
    const geometry = mergeGeometries(list, false);

    if (geometry) {
      geometry.name = `${root.name} • joined metalwork`;
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();

      place(root, geometry, material);

      for (const g of list) g.dispose();
    } else {
      for (const g of list) place(root, g, material);
    }
  }

  for (const geometry of sources) geometry.dispose();

  return root;
}

function radialOutline(inner, outer, halfAngle, options = {}) {
  const steps = options.steps ?? 5;
  const points = [];

  const shoulder = options.shoulder ?? 0;
  const sweepAngle = options.sweep ?? 0;

  for (let i = 0; i <= steps; i++) {
    const s = i / steps * 2 - 1;
    const a = s * halfAngle;
    const r = inner + shoulder * (1 - s * s);

    points.push([
      Math.cos(a) * r,
      Math.sin(a) * r
    ]);
  }

  for (let i = steps; i >= 0; i--) {
    const s = i / steps * 2 - 1;
    const a = s * halfAngle + sweepAngle;
    const r = outer -
      Math.pow(Math.abs(s), 5) * (options.corner ?? 0.017);

    points.push([
      Math.cos(a) * r,
      Math.sin(a) * r
    ]);
  }

  return points;
}

function panelGeometry(inner, outer, halfAngle, depth, options = {}) {
  return shell(radialOutline(inner, outer, halfAngle, options), depth, {
    bevel: options.bevel ?? Math.min(0.009, depth * 0.2),
    rounded: options.rounded ?? 0.009,
    bevelSegments: options.bevelSegments ?? 2,
    name: options.name ?? 'Deedholder • curved panel'
  });
}

function instances(parent, geometry, material, count, configure, name) {
  const object = new THREE.InstancedMesh(geometry, material, count);
  const transform = new THREE.Object3D();

  object.name = name;
  object.castShadow = false;
  object.receiveShadow = false;

  const tint = new C();

  for (let i = 0; i < count; i++) {
    transform.position.set(0, 0, 0);
    transform.rotation.set(0, 0, 0);
    transform.scale.set(1, 1, 1);

    const color = configure(transform, i, count);

    transform.updateMatrix();
    object.setMatrixAt(i, transform.matrix);

    if (color != null) {
      if (typeof color === 'number' && color <= 2) {
        tint.setRGB(color, color, color);
      } else {
        tint.set(color);
      }

      object.setColorAt(i, tint);
    }
  }

  object.instanceMatrix.needsUpdate = true;
  if (object.instanceColor) object.instanceColor.needsUpdate = true;

  object.computeBoundingSphere();

  parent.add(object);
  return object;
}

function normalizePartName(value) {
  const id = value?.id ?? value?.key ?? value?.name ?? value;

  if (typeof id === 'number') {
    return id === 0 ? 'upper' : id === 1 ? 'lower' :
      id === 2 ? 'core' : `ring${id - 3}`;
  }

  const key = String(id ?? 'core').toLowerCase()
    .replace(/[\s_-]/g, '');

  if ([
    'upper', 'top', 'upperdrive', 'drivetop', 'driveupper',
    'spooltop', 'upperspool', 'spoolupper', 'upperreceiver',
    'drivea', 'spoola', 'north', 'left', 'leftdrive', 'drive0'
  ].includes(key)) return 'upper';

  if ([
    'lower', 'bottom', 'lowerdrive', 'drivebottom', 'drivelower',
    'spoolbottom', 'lowerspool', 'spoollower', 'lowerreceiver',
    'driveb', 'spoolb', 'south', 'right', 'rightdrive', 'drive1'
  ].includes(key)) return 'lower';

  if ([
    'core', 'sun', 'center', 'centre', 'iris', 'heart',
    'receiver', 'reactor', 'main', 'central', 'body'
  ].includes(key)) return 'core';

  const ringNumber = key.match(/^(?:ring|census)(\d+)$/);
  if (ringNumber) return `ring${Number(ringNumber[1])}`;

  const ribNumber = key.match(/^(?:rib|dock|pylon)(\d+)$/);
  if (ribNumber) return `rib${Number(ribNumber[1])}`;

  return key;
}

function readPartTable(source) {
  if (!source) return [];

  if (Array.isArray(source)) return source;

  if (source instanceof Map) {
    return Array.from(source, ([id, part]) => ({
      id,
      ...(typeof part === 'object' ? part : { hp: part })
    }));
  }

  if (typeof source === 'object') {
    return Object.entries(source).map(([id, part]) => ({
      id,
      ...(typeof part === 'object' ? part : { hp: part })
    }));
  }

  return [];
}

function socketPosition(id) {
  const defaults = SOCKET_DEFAULTS[id] ?? SOCKET_DEFAULTS.core;
  const table = readPartTable(
    BOSS?.parts ?? BOSS?.components ?? BOSS?.hitRegions
  );

  const record = table.find(item =>
    normalizePartName(item.id ?? item.key ?? item.type) === id
  );

  const offset = record?.offset ?? record?.position ?? record?.localPosition;

  const x = record?.offsetX ?? record?.ox ??
    offset?.x ?? offset?.[0] ?? record?.x;

  const y = record?.offsetY ?? record?.oy ??
    offset?.y ?? offset?.[1] ?? record?.y;

  const z = record?.offsetZ ?? record?.oz ??
    offset?.z ?? offset?.[2];

  return new V3(
    Number.isFinite(x) ? x : defaults[0],
    Number.isFinite(y) ? y : defaults[1],
    Number.isFinite(z) ? z : defaults[2]
  );
}

function partHealth(record, fallback = 1) {
  if (!record) return fallback;

  if (record.destroyed || record.detached ||
    record.dead || record.active === false && record.hp === 0) {
    return 0;
  }

  if (Number.isFinite(record.healthNormalized)) {
    return saturate(record.healthNormalized);
  }

  const hp = record.hp ?? record.health ?? record.integrity;
  const maximum = record.maxHp ?? record.maxHP ??
    record.maxHealth ?? record.maxIntegrity;

  if (!Number.isFinite(hp)) return fallback;

  if (Number.isFinite(maximum) && maximum > 0) {
    return saturate(hp / maximum);
  }

  return hp <= 0 ? 0 : hp <= 1 ? hp : fallback;
}

export function buildCensusRing(index, materials) {
  if (index?.get && !materials?.get) {
    const swapped = materials;
    materials = index;
    index = swapped;
  }

  index = clamp(Math.floor(index ?? 0), 0, RING_SPECS.length - 1);

  const spec = RING_SPECS[index];
  const root = moving(null, `Deedholder • census ring ${index + 1}`);
  const bearing = moving(root, `Census ${index + 1} • bearing`);
  const framework = group(`Census ${index + 1} • forged race`, bearing);

  const rng = createRandom(hash32(DEFAULT_SEED ^ (index + 1) * 731));
  const dark = materials.get('gunmetal');
  const steel = materials.get('steel');
  const brass = materials.get('brass');
  const gold = materials.get('gold');
  const copper = materials.get('copper');

  const lamp = glow(root, spec.color, 2.48);
  const window = glow(root, index % 2 ? 0xffcf83 : 0x8edfff, 1.91);

  const r = spec.radius;
  const w = spec.width;
  const d = spec.depth;

  const band = turn(framework, index % 2 ? dark : brass, [
    [r - w, -d * 0.47],
    [r - w * 0.9, -d * 0.62],
    [r + w * 0.74, -d * 0.62],
    [r + w, -d * 0.41],
    [r + w, d * 0.31],
    [r + w * 0.87, d * 0.54],
    [r + w * 0.61, d * 0.6],
    [r - w * 0.71, d * 0.6],
    [r - w * 0.96, d * 0.43],
    [r - w, d * 0.19],
    [r - w, -d * 0.47]
  ], [0, 0, 0], {
    segments: 100 + index * 8,
    name: 'Census ring • forged annular race'
  });

  for (const [offset, thickness, z, material] of [
    [-0.93, 0.109, 0.57, gold],
    [-0.7, 0.068, 0.62, lamp],
    [0.74, 0.091, 0.58, brass],
    [0.94, 0.129, 0.37, steel],
    [0.88, 0.076, -0.47, copper]
  ]) {
    ring(framework, material, r + w * offset,
      w * thickness, d * z, {
        segments: 112,
        sides: 7,
        name: 'Census • rolled edge and illuminated seam'
      }
    );
  }

  const count = spec.count;
  const angle = TAU / count;

  const segment = panelGeometry(
    r - w * 0.63,
    r + w * 0.61,
    angle * 0.447,
    d * 0.32,
    {
      steps: 4,
      bevel: 0.0049,
      rounded: 0.006,
      corner: 0.009,
      name: 'Census • individually milled serial plate'
    }
  );

  const plates = instances(bearing, segment,
    index % 2 ? brass : steel,
    count, (object, i) => {
      object.rotation.z = i * angle;
      object.position.z = d * 0.67;
      return rng.range(0.72, 1.13);
    },
    'Census • numbered ceramic plates'
  );

  const tooth = panelGeometry(
    r + w * 0.89,
    r + w * 1.29,
    angle * 0.176,
    d * 0.58,
    {
      steps: 2,
      bevel: 0.003,
      rounded: 0.004,
      corner: 0.003,
      name: 'Census • exposed ring gear tooth'
    }
  );

  const gear = instances(bearing, tooth, dark, count * 2,
    (object, i) => {
      object.rotation.z = i / (count * 2) * TAU;
      object.position.z = -d * 0.23;
      return i % 5 === 0 ? 1.16 : 0.83;
    },
    'Census • continuous gear teeth'
  );

  const windowShape = panelGeometry(
    r - w * 0.27,
    r + w * 0.1,
    angle * 0.147,
    0.009,
    {
      steps: 2,
      bevel: 0.0011,
      rounded: 0.0012,
      corner: 0.001,
      name: 'Census • clerestory window'
    }
  );

  const windows = instances(bearing, windowShape, window, count,
    (object, i) => {
      object.rotation.z = i * angle + angle * 0.12;
      object.position.z = d * 0.842;
      return i % 7 === 0 ? 0.24 : rng.range(0.67, 1.31);
    },
    'Census • luminous observation galleries'
  );

  const rivetGeometry = sculpt({
    radius: [w * 0.068, w * 0.068, w * 0.049],
    widthSegments: 9,
    heightSegments: 6,
    power: 0.72,
    name: 'Census • individual brass fastener'
  });

  const rivets = instances(bearing, rivetGeometry, gold, count * 2,
    (object, i) => {
      const a = Math.floor(i / 2) * angle + (i % 2 ? -1 : 1) * angle * 0.32;

      object.position.set(
        Math.cos(a) * (r + w * 0.37),
        Math.sin(a) * (r + w * 0.37),
        d * 0.85
      );

      return rng.range(0.79, 1.19);
    },
    'Census • paired brass fasteners'
  );

  const regalia = group('Census • interval marks', bearing);

  const ticks = 6 + index * 2;

  for (let i = 0; i < ticks; i++) {
    const a = i / ticks * TAU + spec.phase;
    const cs = Math.cos(a);
    const sn = Math.sin(a);

    const r0 = r - w * 0.54;
    const r1 = r + w * 0.44;

    tube(regalia, i % 3 ? gold : lamp, [
      [cs * r0, sn * r0, d * 0.864],
      [cs * r1, sn * r1, d * 0.864]
    ], w * 0.038, {
      segments: 2, sides: 5,
      name: 'Census • registration tick'
    });
  }

  bake(framework);
  bake(regalia);

  root.position.z = spec.z;
  root.rotation.set(spec.tilt, -spec.tilt * 0.53, 0, 'YXZ');
  bearing.rotation.z = spec.phase;

  const socket = anchor(bearing, 'Census • service lock', [
    -r, 0, d * 0.81
  ]);

  const rest = {
    position: root.position.clone(),
    quaternion: root.quaternion.clone(),
    scale: root.scale.clone()
  };

  let detached = false;

  function update(time, state = {}) {
    if (detached) return;

    const aggression = saturate(state.aggression ?? 0);
    const failure = saturate(state.failure ?? 0);
    const charge = saturate(state.charge ?? 0);
    const spin = state.spin ?? time;

    bearing.rotation.z = spec.phase +
      spin * spec.speed * (1 + aggression * 0.41) +
      failure * Math.sin(time * 5.9 + index) * 0.067;

    root.rotation.set(
      spec.tilt + Math.sin(time * 0.21 + index) * 0.025 +
        failure * Math.sin(time * 13.3 + index) * 0.026,
      -spec.tilt * 0.53 +
        Math.cos(time * 0.17 + spec.phase) * 0.031,
      Math.sin(time * 0.11 + index) * 0.018,
      'YXZ'
    );

    root.position.z = spec.z +
      charge * 0.023 * (1 + index * 0.13) +
      failure * Math.sin(time * 11.7 + index) * 0.031;

    const flicker = failure > 0
      ? 1 - failure * Math.max(0, Math.sin(time * 39 + spec.phase)) * 0.81
      : 1;

    lamp.color.set(spec.color).multiplyScalar(
      (2.27 + charge * 1.77) * flicker
    );

    window.color.set(index % 2 ? 0xffcf83 : 0x8edfff)
      .multiplyScalar((1.63 + aggression * 0.47) * flicker);
  }

  function setDetail(level) {
    rivets.visible = level >= 2;
    gear.visible = level >= 1;
    regalia.visible = level >= 1;
  }

  function reset() {
    detached = false;
    root.visible = true;

    root.position.copy(rest.position);
    root.quaternion.copy(rest.quaternion);
    root.scale.copy(rest.scale);

    bearing.rotation.set(0, 0, spec.phase);

    lamp.color.set(spec.color).multiplyScalar(2.48);
    window.color.set(index % 2 ? 0xffcf83 : 0x8edfff).multiplyScalar(1.91);
  }

  return {
    id: `ring${index}`,
    index,
    spec,
    root,
    bearing,
    framework,
    band,
    plates,
    gear,
    windows,
    rivets,
    regalia,
    socket,
    lamp,
    rest,
    update,
    setDetail,
    reset,

    detach() { detached = true; },
    get detached() { return detached; },
    dispose() { disposeTree(root); }
  };
}

const SUN_VERTEX = `
  varying vec3 vLocal;
  varying vec3 vNormal;
  varying vec3 vWorld;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);

    vLocal = position;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vWorld = world.xyz;

    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const SUN_FRAGMENT = `
  varying vec3 vLocal;
  varying vec3 vNormal;
  varying vec3 vWorld;

  uniform float uTime;
  uniform float uCharge;
  uniform float uRelease;
  uniform float uFailure;
  uniform float uQuality;

  vec3 hash3(vec3 p) {
    p = vec3(
      dot(p, vec3(127.1, 311.7, 74.7)),
      dot(p, vec3(269.5, 183.3, 246.1)),
      dot(p, vec3(113.5, 271.9, 124.6))
    );

    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    return mix(
      mix(
        mix(
          dot(hash3(i + vec3(0,0,0)), f - vec3(0,0,0)),
          dot(hash3(i + vec3(1,0,0)), f - vec3(1,0,0)), u.x
        ),
        mix(
          dot(hash3(i + vec3(0,1,0)), f - vec3(0,1,0)),
          dot(hash3(i + vec3(1,1,0)), f - vec3(1,1,0)), u.x
        ), u.y
      ),
      mix(
        mix(
          dot(hash3(i + vec3(0,0,1)), f - vec3(0,0,1)),
          dot(hash3(i + vec3(1,0,1)), f - vec3(1,0,1)), u.x
        ),
        mix(
          dot(hash3(i + vec3(0,1,1)), f - vec3(0,1,1)),
          dot(hash3(i + vec3(1,1,1)), f - vec3(1,1,1)), u.x
        ), u.y
      ), u.z
    );
  }

  float convection(vec3 p) {
    float a = noise3(p);
    float b = noise3(p * 2.07 + vec3(4.1, 1.7, 2.6));
    float c = noise3(p * 4.31 + vec3(-2.1, 3.8, -0.7));

    float f = a * 0.54 + b * 0.29 + c * 0.17;

    if (uQuality > 0.5) {
      f += noise3(p * 8.17) * 0.076;
    }

    return f;
  }

  void main() {
    vec3 p = normalize(vLocal);
    vec3 n = normalize(vNormal);
    vec3 view = normalize(cameraPosition - vWorld);

    float t = uTime * 0.19;

    vec3 q = p * 3.1;
    q.x += sin(p.y * 5.0 + t) * 0.17;
    q.z += t * 0.63;

    float flow = convection(q);
    float cells = convection(q * 2.76 + flow * 1.7 + t * 0.39);

    float ridges = 1.0 - smoothstep(
      0.009, 0.136,
      abs(cells + flow * 0.41)
    );

    float light = clamp(
      0.57 + flow * 1.44 + cells * 0.77, 0.0, 1.0
    );

    vec3 low = vec3(1.47, 0.153, 0.023);
    vec3 middle = vec3(2.48, 0.73, 0.109);
    vec3 high = vec3(3.35, 2.07, 0.74);

    vec3 surface = mix(low, middle, smoothstep(0.0, 0.61, light));
    surface = mix(surface, high, smoothstep(0.52, 1.0, light));

    surface += vec3(0.73, 0.39, 0.127) * ridges;
    surface += vec3(0.17, 0.16, 0.09) * uCharge;

    float facing = clamp(dot(n, view), 0.0, 1.0);
    float rim = pow(1.0 - facing, 3.2);

    surface *= 0.81 + facing * 0.19;
    surface += vec3(2.1, 1.27, 0.49) * rim;

    surface *= 1.0 + uRelease * 0.49 +
      uFailure * (0.13 + sin(uTime * 23.0) * 0.08);

    gl_FragColor = vec4(surface, 1.0);
  }
`;

const CORONA_VERTEX = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix *
      vec4(position, 1.0);
  }
`;

const CORONA_FRAGMENT = `
  varying vec2 vUv;

  uniform float uTime;
  uniform float uRelease;
  uniform float uCharge;
  uniform float uFailure;
  uniform float uStrength;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);

    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)),
          hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);

    if (r >= 1.0) discard;

    float a = atan(p.y, p.x);
    vec2 d = vec2(cos(a), sin(a));

    float t = uTime;
    float f = noise(d * 5.7 + vec2(t * 0.17, -t * 0.09));
    float g = noise(d * 15.3 - vec2(r * 4.7 + t * 0.28));
    float h = noise(d * 31.1 + vec2(t * 0.39, r * 7.9));

    float radius = 0.347 +
      sin(a * 11.0 + t * 0.71) * 0.003 +
      (f - 0.5) * 0.009;

    float height = max(0.0, r - radius);

    float plume = pow(
      clamp(f * 0.57 + g * 0.31 + h * 0.17, 0.0, 1.0),
      3.1
    );

    float inner = exp(-height * 31.0);
    float outer = exp(-height * (8.5 - plume * 4.8));
    float stream = pow(max(0.0, cos(a * 34.0 + f * 11.0)), 13.0);

    float edge = smoothstep(radius - 0.019, radius + 0.004, r);
    float fade = 1.0 - smoothstep(0.77, 1.0, r);

    float radiance = inner * 1.18 +
      outer * (0.21 + plume * 1.57) +
      stream * outer * 0.31;

    radiance *= edge * fade;

    vec3 color = mix(
      vec3(1.0, 0.176, 0.038),
      vec3(1.0, 0.77, 0.32),
      inner
    );

    float surge = 1.0 + uCharge * 0.37 +
      uRelease * 0.91 + uFailure * 0.41;

    gl_FragColor = vec4(
      color * radiance * uStrength * surge,
      1.0
    );
  }
`;

function buildStolenSun() {
  const root = moving(null, 'Deedholder • the confiscated sun');

  const material = own(root, new THREE.ShaderMaterial({
    name: 'Nine More Minutes • stellar convection',
    uniforms: {
      uTime: { value: 0 },
      uCharge: { value: 0 },
      uRelease: { value: 0 },
      uFailure: { value: 0 },
      uQuality: { value: 2 }
    },
    vertexShader: SUN_VERTEX,
    fragmentShader: SUN_FRAGMENT,
    toneMapped: false,
    fog: false
  }));

  const surface = place(
    root,
    new THREE.SphereGeometry(0.617, 64, 42),
    material,
    [0, 0, 0],
    null,
    'The local sun • granulation and prominences'
  );

  const coronaMaterial = own(root, new THREE.ShaderMaterial({
    name: 'Deedholder • captive stellar corona',
    uniforms: {
      uTime: { value: 0 },
      uRelease: { value: 0 },
      uCharge: { value: 0 },
      uFailure: { value: 0 },
      uStrength: { value: 1.43 }
    },
    vertexShader: CORONA_VERTEX,
    fragmentShader: CORONA_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false
  }));

  coronaMaterial.forceSinglePass = true;

  const corona = place(
    root,
    new THREE.PlaneGeometry(3.55, 3.55),
    coronaMaterial,
    [0, 0, 0.013],
    null,
    'The local sun • turbulent corona'
  );

  corona.renderOrder = 3;

  const focus = anchor(root, 'The local sun • stellar center', [0, 0, 0]);

  function update(time, state) {
    const release = saturate(state.release ?? 0);
    const charge = saturate(state.charge ?? 0);
    const failure = saturate(state.failure ?? 0);

    for (const shader of [material, coronaMaterial]) {
      const u = shader.uniforms;

      u.uTime.value = time;
      u.uRelease.value = release;
      u.uCharge.value = charge;
      u.uFailure.value = failure;
    }

    coronaMaterial.uniforms.uStrength.value =
      1.19 + failure * 0.43 + release * 0.39;

    surface.rotation.y = time * 0.068;
    surface.rotation.z = time * 0.027;

    const breathing = Math.sin(time * 2.39) * 0.006;

    surface.scale.setScalar(
      1 + breathing + charge * 0.027 + release * 0.18
    );

    corona.scale.setScalar(
      1 + breathing + charge * 0.031 + release * 0.19
    );
  }

  function reset() {
    root.visible = true;
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    root.scale.setScalar(1);

    surface.scale.setScalar(1);
    corona.scale.setScalar(1);

    update(0, {});
  }

  return {
    root, surface, mesh: surface, corona,
    material, coronaMaterial, focus,
    update, reset,

    setDetail(level) {
      material.uniforms.uQuality.value = level;
    },

    dispose() { disposeTree(root); }
  };
}

function irisBladeGeometry(index) {
  const sweep = 0.371;
  const half = Math.PI / 12 * 0.89;

  const shape = radialOutline(
    0.383, 0.896, half, {
      steps: 7,
      shoulder: 0.019,
      corner: 0.037,
      sweep
    }
  );

  return shell(shape, 0.053, {
    bevel: 0.007,
    rounded: 0.012,
    bevelSegments: 3,
    name: `Receiver iris • blade ${index + 1}`
  });
}

export function buildReceiverIris(materials) {
  const root = moving(null, 'Deedholder • receiver iris');

  const p = getPalette(root, materials);
  const housing = group('Receiver • annular shield housing', root);
  const blades = [];

  turn(housing, p.black, [
    [0.669, -0.103],
    [0.704, -0.131],
    [0.859, -0.133],
    [0.891, -0.107],
    [0.911, -0.031],
    [0.901, 0.041],
    [0.872, 0.073],
    [0.821, 0.086],
    [0.722, 0.078],
    [0.686, 0.054],
    [0.669, 0.021],
    [0.669, -0.103]
  ], [0, 0, 0], {
    segments: 96,
    name: 'Receiver • deep bearing'
  });

  for (const [r, width, z, material] of [
    [0.699, 0.019, 0.071, p.heat],
    [0.726, 0.009, 0.089, p.gold],
    [0.831, 0.021, 0.081, p.brass],
    [0.873, 0.018, 0.049, p.steel],
    [0.65, 0.014, -0.084, p.hot]
  ]) {
    ring(housing, material, r, width, z, {
      segments: 92, sides: 8
    });
  }

  bake(housing);

  const bladeRoot = moving(root, 'Receiver • retracting blades');

  // Each blade pivots about an offset bearing. Shared geometry avoids
  // twelve independent copies of the machined surface.
  const bladeGeo = irisBladeGeometry(0);

  const bladeMaterial = p.shell;
  const trimGeometry = panelGeometry(
    0.522, 0.816, Math.PI / 12 * 0.17, 0.012, {
      steps: 5,
      sweep: 0.207,
      bevel: 0.0021,
      rounded: 0.0036,
      corner: 0.004,
      name: 'Receiver • inset blade runner'
    }
  );

  for (let i = 0; i < 12; i++) {
    const angle = i / 12 * TAU;

    const mount = moving(bladeRoot, `Receiver • blade bearing ${i + 1}`);
    mount.rotation.z = angle;

    const pivot = moving(
      mount,
      `Receiver • sliding blade ${i + 1}`,
      [0.804, 0, i % 2 ? 0.031 : -0.027]
    );

    const blade = place(
      pivot, bladeGeo, i % 3 === 0 ? p.red : bladeMaterial,
      [-0.804, 0, 0]
    );

    const trim = place(
      pivot, trimGeometry, i % 2 ? p.brass : p.black,
      [-0.804, 0, 0.034]
    );

    const light = tube(pivot, p.heat, [
      [-0.377, -0.029, 0.033],
      [-0.292, 0.003, 0.033],
      [-0.17, 0.076, 0.033]
    ], [0.003, 0.006, 0.002], {
      segments: 10, sides: 5,
      name: 'Receiver • blade position light'
    });

    blades.push({
      index: i,
      mount,
      pivot,
      blade,
      trim,
      light,
      angle,
      phase: i * 1.791
    });
  }

  const keeper = moving(root, 'Receiver • traveling lock teeth');
  const lockGeometry = panelGeometry(
    0.701, 0.887, 0.044, 0.041, {
      steps: 3,
      bevel: 0.004,
      rounded: 0.006,
      name: 'Receiver • keeper'
    }
  );

  const locks = instances(keeper, lockGeometry, p.brass, 24,
    (object, i) => {
      object.rotation.z = i / 24 * TAU;
      object.position.z = 0.131;
      return i % 3 === 0 ? 1.17 : 0.84;
    },
    'Receiver • independent keeper teeth'
  );

  const focus = anchor(root, 'Receiver • aperture', [0, 0, 0.155]);

  let open = 0.51;
  let disabled = false;

  function update(time, state = {}, dt = 1 / 60) {
    if (disabled) return;

    const charge = saturate(state.charge ?? 0);
    const failure = saturate(state.failure ?? 0);

    const target = saturate(
      state.open ?? state.irisOpen ??
      (state.vulnerable ? 0.98 : 0.44 + charge * 0.19)
    );

    open = state.snap || dt === 0
      ? target : damp(open, target, 7.9, dt);

    keeper.rotation.z = time * 0.163 + open * 0.37;

    bladeRoot.rotation.z =
      Math.sin(time * 0.31) * 0.049 -
      open * 0.24 +
      charge * 0.13;

    for (const blade of blades) {
      const wobble = Math.sin(time * 1.83 + blade.phase) * 0.012;
      const damage = Math.sin(time * 13 + blade.phase) * failure;

      blade.pivot.rotation.z =
        -0.073 - open * 1.021 + wobble + damage * 0.083;

      blade.pivot.position.x =
        0.804 + open * 0.042 + damage * 0.014;

      blade.pivot.position.z =
        (blade.index % 2 ? 0.031 : -0.027) +
        open * 0.021 + damage * 0.018;
    }

    p.heat.color.set(0xff501e).multiplyScalar(
      2.71 + charge * 2.34 + failure * 1.33
    );
  }

  function reset() {
    disabled = false;
    open = 0.51;
    root.visible = true;
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    root.scale.setScalar(1);
    update(0, { open, snap: true }, 0);
  }

  function setDetail(level) {
    locks.visible = level > 0;

    for (const blade of blades) {
      blade.trim.visible = level > 0;
    }
  }

  return {
    root,
    housing,
    blades,
    bladeRoot,
    keeper,
    locks,
    focus,
    socket: focus,
    update,
    reset,
    setDetail,

    get open() { return open; },
    get disabled() { return disabled; },

    detach() { disabled = true; },
    dispose() { disposeTree(root); }
  };
}

export function buildRecoverySpool(side, materials) {
  if (side?.get && !materials?.get) {
    const swapped = materials;
    materials = side;
    side = swapped;
  }

  const upper = side === 'upper' || side === 'top' ||
    side === 1 || side === true;

  const sign = upper ? 1 : -1;
  const id = upper ? 'upper' : 'lower';

  const root = moving(null, `Deedholder • ${id} recovery spool`);
  const p = getPalette(root, materials);

  const housing = group('Spool • ceramic bearing housing', root);
  const rotor = moving(root, 'Spool • winding drum');
  const mechanism = group('Spool • cable and spokes', rotor);

  const guard = moving(root, 'Spool • armored shutter');

  turn(housing, p.black, [
    [0, -0.331],
    [0.192, -0.331],
    [0.279, -0.293],
    [0.337, -0.211],
    [0.361, -0.101],
    [0.361, 0.071],
    [0.334, 0.149],
    [0.302, 0.18],
    [0.269, 0.176],
    [0.243, 0.143],
    [0.239, 0.029],
    [0, 0.029]
  ], [0, 0, 0], {
    segments: 54,
    name: 'Spool • deep recovery bearing'
  });

  for (const [r, w, z, material] of [
    [0.352, 0.022, -0.143, p.brass],
    [0.361, 0.019, 0.003, p.steel],
    [0.331, 0.028, 0.134, p.brass],
    [0.299, 0.012, 0.178, p.heat],
    [0.263, 0.014, 0.152, p.gold]
  ]) {
    ring(housing, material, r, w, z, {
      segments: 56,
      sides: 8
    });
  }

  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    const shape = panelGeometry(
      0.319, 0.443, 0.217, 0.149, {
        steps: 5,
        bevel: 0.011,
        rounded: 0.014,
        corner: 0.023
      }
    );

    const segment = place(housing, shape,
      i % 3 ? p.shell : p.red, [0, 0, -0.006]
    );

    segment.rotation.z = a;

    const cs = Math.cos(a);
    const sn = Math.sin(a);

    tube(housing, p.brass, [
      [cs * 0.353, sn * 0.353, 0.083],
      [cs * 0.404, sn * 0.404, 0.083],
      [cs * 0.431, sn * 0.431, 0.066]
    ], 0.0081, {
      segments: 7, sides: 6,
      name: 'Spool • reinforcing strip'
    });

    if (i % 2 === 0) {
      tube(housing, p.hot, [
        [cs * 0.369, sn * 0.369, 0.092],
        [cs * 0.406, sn * 0.406, 0.092]
      ], 0.006, { segments: 3, sides: 5 });
    }
  }

  turn(mechanism, p.copper, [
    [0, 0.017],
    [0.164, 0.017],
    [0.211, 0.043],
    [0.238, 0.071],
    [0.238, 0.129],
    [0.209, 0.164],
    [0.121, 0.182],
    [0, 0.182]
  ], [0, 0, 0], {
    segments: 46,
    name: 'Spool • braided recovery cable'
  });

  for (let i = 0; i < 6; i++) {
    ring(mechanism, i % 2 ? p.brass : p.copper,
      0.148 + i * 0.0161, 0.0069,
      0.18 - i * 0.007, {
        segments: 43, sides: 6,
        name: 'Spool • concentric cable winding'
      }
    );
  }

  for (let i = 0; i < 7; i++) {
    const a = i / 7 * TAU;
    const cs = Math.cos(a);
    const sn = Math.sin(a);

    tube(mechanism, p.black, [
      [cs * 0.081, sn * 0.081, 0.204],
      [cs * 0.153, sn * 0.153, 0.203],
      [cs * 0.227, sn * 0.227, 0.171]
    ], [0.018, 0.021, 0.013], {
      segments: 9, sides: 7
    });

    tube(mechanism, p.gold, [
      [cs * 0.094, sn * 0.094, 0.222],
      [cs * 0.204, sn * 0.204, 0.194]
    ], 0.0047, { segments: 3, sides: 5 });
  }

  turn(mechanism, p.black, [
    [0, 0.143],
    [0.073, 0.143],
    [0.097, 0.178],
    [0.093, 0.227],
    [0.077, 0.247],
    [0, 0.247]
  ], [0, 0, 0], {
    segments: 31,
    name: 'Spool • drive cap'
  });

  ring(mechanism, p.hot, 0.071, 0.009, 0.249, {
    segments: 31, sides: 6
  });

  const lensMaterial = own(root, new THREE.MeshPhysicalMaterial({
    name: 'Deedholder • spool status lens',
    color: 0x9c3726,
    emissive: 0xff5525,
    emissiveIntensity: 1.76,
    metalness: 0.41,
    roughness: 0.19,
    clearcoat: 1,
    clearcoatRoughness: 0.06
  }));

  const lens = oval(root, lensMaterial,
    [0.057, 0.057, 0.033],
    [0, 0, 0.253], {
      segments: 22,
      heightSegments: 14,
      name: 'Spool • exposed regulator'
    }
  );

  const shieldPlate = panelGeometry(
    0.223, 0.383, Math.PI * 0.31, 0.061, {
      steps: 11,
      sweep: 0.16,
      corner: 0.021,
      bevel: 0.008,
      rounded: 0.013,
      name: 'Spool • retractable armored cover'
    }
  );

  const cover = place(guard, shieldPlate, p.shell, [0, 0, 0.221]);
  cover.rotation.z = Math.PI;

  const arc = ring(guard, p.brass, 0.351, 0.008, 0.259, {
    angleStart: Math.PI - 0.81,
    angleLength: 1.62,
    closed: false,
    segments: 27, sides: 6
  });

  const socket = anchor(root, `Deedholder • ${id} drive socket`, [
    0, 0, 0.252
  ]);

  const attack = anchor(root, `Deedholder • ${id} cable outlet`, [
    -0.311, sign * 0.043, 0.173
  ]);

  const debris = [];

  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU;

    debris.push(anchor(root, `Spool • fracture ${i + 1}`, [
      Math.cos(a) * 0.31,
      Math.sin(a) * 0.31,
      0.111
    ]));
  }

  bake(housing);
  bake(mechanism);

  const rest = {
    position: socketPosition(id),
    quaternion: new Q(),
    scale: new V3(1, 1, 1)
  };

  root.position.copy(rest.position);

  let health = 1;
  let detached = false;
  let open = 0;
  let flash = 0;
  let previousHealth = 1;

  function update(time, state = {}, dt = 1 / 60) {
    if (detached) return;

    const h = saturate(state.health ?? health);
    const charge = saturate(state.charge ?? 0);

    if (h < previousHealth - 0.001) flash = 1;

    previousHealth = h;
    health = h;

    flash = Math.max(
      flash * Math.exp(-dt * 13),
      saturate(state.hitFlash ?? 0)
    );

    const target = saturate(
      state.open ?? state.vulnerable ?? 1
    );

    open = state.snap || dt === 0
      ? target : damp(open, target, 8.7, dt);

    const damage = 1 - health;

    rotor.rotation.z = sign * (
      (state.spin ?? time) * (1.21 + charge * 0.83) +
      Math.sin(time * 1.7) * 0.094
    );

    rotor.rotation.x = Math.sin(time * 4.8 + sign) * damage * 0.083;

    guard.rotation.z = sign * (
      0.16 + open * 1.73 + Math.sin(time * 0.91) * 0.033
    );

    guard.position.z = open * 0.021;
    guard.visible = health > 0.01;

    const flicker = damage * Math.max(
      0, Math.sin(time * 32.7 + sign)
    );

    lensMaterial.emissiveIntensity =
      1.31 + charge * 2.24 + flash * 5.1 -
      flicker * 0.88;

    lensMaterial.emissive.set(
      health < 0.28 ? 0xff2913 : 0xff7c31
    );

    p.heat.color.set(0xff501e).multiplyScalar(
      2.21 + charge * 1.6 + flash * 3.5
    );

    lens.scale.setScalar(
      1 + charge * 0.29 + flash * 0.14
    );
  }

  function reset() {
    health = 1;
    previousHealth = 1;
    detached = false;
    open = 0;
    flash = 0;

    root.visible = true;
    root.position.copy(rest.position);
    root.quaternion.copy(rest.quaternion);
    root.scale.copy(rest.scale);

    rotor.rotation.set(0, 0, 0);
    guard.rotation.set(0, 0, 0);
    guard.position.set(0, 0, 0);

    update(0, { health: 1, snap: true, open: 1 }, 0);
  }

  reset();

  return {
    id, side: sign,
    root, housing, rotor, mechanism,
    guard, cover, arc, lens, lensMaterial,
    socket, attack, debris, rest,
    update, reset,

    detach() { detached = true; },

    setDetail(level) {
      arc.visible = level >= 1;
    },

    get detached() { return detached; },
    get health() { return health; },
    get open() { return open; },

    dispose() { disposeTree(root); }
  };
}

function buildRib(index, materials, palette, rng) {
  const root = moving(null, `Deedholder • armored rib ${index + 1}`);

  const body = group('Dockyard • structural rib', root);
  const fittings = group('Dockyard • truss and galleries', root);

  const structural = index % 3 === 0;
  const length = structural ? 3.31 : rng.range(2.73, 3.09);

  const outline = [
    [1.16, -0.061],
    [1.29, -0.104],
    [1.63, -0.132],
    [1.96, -0.118],
    [2.19, -0.139],
    [2.47, -0.191],
    [length - 0.21, -0.176],
    [length, -0.093],
    [length + 0.039, 0],
    [length, 0.093],
    [length - 0.21, 0.176],
    [2.47, 0.191],
    [2.19, 0.139],
    [1.96, 0.118],
    [1.63, 0.132],
    [1.29, 0.104],
    [1.16, 0.061]
  ];

  plate(body, palette.black, outline, 0.183, [0, 0, -0.056], {
    bevel: 0.017,
    rounded: 0.027,
    name: 'Deedholder • long armored rib'
  });

  const cap = [
    [1.39, -0.053],
    [1.71, -0.079],
    [2.19, -0.067],
    [2.52, -0.126],
    [length - 0.19, -0.119],
    [length - 0.037, -0.047],
    [length - 0.039, 0.047],
    [length - 0.19, 0.119],
    [2.52, 0.126],
    [2.19, 0.067],
    [1.71, 0.079],
    [1.39, 0.053]
  ];

  plate(body, structural ? palette.shell : palette.steel,
    cap, 0.081, [0, 0, 0.064], {
      bevel: 0.009,
      rounded: 0.013,
      name: 'Dockyard • raised armor cap'
    }
  );

  for (const side of [-1, 1]) {
    tube(fittings, palette.brass, [
      [1.23, side * 0.079, 0.027],
      [1.67, side * 0.111, 0.042],
      [2.17, side * 0.109, 0.039],
      [2.54, side * 0.166, 0.051],
      [length - 0.18, side * 0.149, 0.05],
      [length - 0.041, side * 0.071, 0.039]
    ], [0.013, 0.021, 0.017, 0.023, 0.017, 0.009], {
      segments: 23,
      sides: 7,
      name: 'Dockyard • brass conduit'
    });

    if (structural) {
      tube(fittings, palette.steel, [
        [1.83, side * 0.11, -0.061],
        [2.16, side * 0.231, -0.151],
        [2.66, side * 0.314, -0.103],
        [3.08, side * 0.263, -0.068]
      ], [0.023, 0.03, 0.023, 0.011], {
        segments: 16, sides: 7
      });
    }
  }

  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const x = lerp(1.51, length - 0.214, t);
    const width = 0.061 + t * 0.049;

    tube(fittings, i % 3 ? palette.black : palette.heat, [
      [x, -width, 0.109],
      [x + 0.019, 0, 0.119],
      [x, width, 0.109]
    ], 0.0067, {
      sides: 5, segments: 6,
      name: 'Dockyard • cooling louver'
    });
  }

  const dock = group('Dockyard • radial transfer lock', body);
  dock.position.set(length - 0.273, 0, 0.079);

  turn(dock, palette.black, [
    [0, -0.041], [0.091, -0.041],
    [0.113, -0.021], [0.116, 0.053],
    [0.101, 0.079], [0.081, 0.09],
    [0, 0.09]
  ], [0, 0, 0], { segments: 24 });

  ring(dock, palette.brass, 0.097, 0.009, 0.084, {
    segments: 30, sides: 6
  });

  ring(dock, palette.hot, 0.061, 0.006, 0.093, {
    segments: 24, sides: 5
  });

  if (structural) {
    for (let j = 0; j < 3; j++) {
      const y = (j - 1) * 0.079;
      const x = length - 0.57 + j * 0.069;

      const tower = loft([
        [-0.041, 0.039, 0.043],
        [0.009, 0.061, 0.067],
        [0.117, 0.053, 0.057],
        [0.199, 0.039, 0.043],
        [0.231, 0.023, 0.027],
        [0.277, 0.019, 0.019]
      ], {
        radialSegments: 14,
        subdivisions: 2,
        power: 0.6,
        name: 'Dockyard • service spire'
      });

      tower.rotateX(Math.PI / 2);

      place(body, tower, palette.steel, [x, y, 0.087]);

      tube(fittings, palette.cold, [
        [x, y, 0.351], [x, y, 0.389]
      ], 0.0071, { sides: 5, segments: 2 });
    }
  }

  bake(body);
  bake(fittings);

  const socket = anchor(root, 'Dockyard • transfer port', [
    length - 0.273, 0, 0.168
  ]);

  const attack = anchor(root, 'Dockyard • outer release aperture', [
    length - 0.054, 0, 0.074
  ]);

  const angle = index / 12 * TAU + Math.PI / 12;

  root.rotation.z = angle;
  root.position.z = -0.493 + Math.sin(index * 2.1) * 0.053;

  const rest = {
    position: root.position.clone(),
    quaternion: root.quaternion.clone(),
    scale: root.scale.clone()
  };

  return {
    id: `rib${index}`,
    index,
    root,
    body,
    fittings,
    socket,
    attack,
    length,
    angle,
    rest,
    detached: false,

    update(time, state) {
      if (this.detached) return;

      const failure = state.failure ?? 0;
      const charge = state.charge ?? 0;

      root.position.z = rest.position.z +
        Math.sin(time * 0.66 + index) * 0.012 +
        failure * Math.sin(time * 17.1 + index) * 0.051 +
        (structural ? charge * 0.071 : 0);

      root.rotation.z = angle +
        Math.sin(time * 0.19 + index) * 0.004;
    },

    detach() { this.detached = true; },

    setDetail(level) { fittings.visible = level >= 1; },

    reset() {
      this.detached = false;
      root.visible = true;
      root.position.copy(rest.position);
      root.quaternion.copy(rest.quaternion);
      root.scale.copy(rest.scale);
    }
  };
}

function buildMirrorBank(parent, palette) {
  const root = moving(parent, 'Deedholder • perimeter heliostats');
  const banks = [];

  const shape = [
    [-0.091, -0.178],
    [0.073, -0.19],
    [0.147, -0.102],
    [0.148, 0.09],
    [0.079, 0.181],
    [-0.091, 0.163],
    [-0.119, 0.079],
    [-0.119, -0.071]
  ];

  const mirrorGeometry = shell(shape, 0.034, {
    bevel: 0.0049,
    bevelSegments: 2,
    rounded: 0.012,
    name: 'Deedholder • retractable mirror'
  });

  const mountGeometry = shell([
    [-0.113, -0.027], [0.113, -0.027],
    [0.14, 0], [0.113, 0.027], [-0.113, 0.027]
  ], 0.041, {
    bevel: 0.006, rounded: 0.009
  });

  const count = 36;

  const mirrors = new THREE.InstancedMesh(
    mirrorGeometry, palette.nickel, count
  );

  const mounts = new THREE.InstancedMesh(
    mountGeometry, palette.black, count
  );

  mirrors.name = 'Deedholder • thirty-six tilting mirrors';
  mounts.name = 'Deedholder • heliostat mountings';

  mirrors.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mounts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  mirrors.frustumCulled = false;
  mounts.frustumCulled = false;

  root.add(mirrors, mounts);

  const work = new THREE.Object3D();
  const color = new C();

  for (let i = 0; i < count; i++) {
    const angle = i / count * TAU + Math.PI / 36;

    banks.push({
      angle,
      phase: i * 1.731,
      radius: 2.87 + (i % 3 === 0 ? 0.071 : 0),
      direction: i % 2 ? -1 : 1
    });

    const value = 0.64 + (i % 5) * 0.086;
    color.setRGB(value, value * 0.91, value * 0.84);
    mirrors.setColorAt(i, color);
  }

  mirrors.instanceColor.needsUpdate = true;

  const zAxis = new V3(0, 0, 1);
  const yAxis = new V3(0, 1, 0);
  const qA = new Q();
  const qB = new Q();

  function update(time, state) {
    const charge = saturate(state.charge ?? 0);
    const failure = saturate(state.failure ?? 0);
    const retract = saturate(state.retract ?? failure);

    for (let i = 0; i < count; i++) {
      const bank = banks[i];
      const a = bank.angle;

      const r = bank.radius - retract * 0.19;
      const z = -0.571 +
        Math.sin(time * 0.43 + bank.phase) * 0.027 +
        charge * 0.081;

      const tilt = bank.direction * (
        0.24 + Math.sin(time * 0.43 + bank.phase) * 0.18 +
        charge * 0.71 + retract * 0.59
      );

      work.position.set(Math.cos(a) * r, Math.sin(a) * r, z);

      qA.setFromAxisAngle(zAxis, a);
      qB.setFromAxisAngle(yAxis, tilt);

      work.quaternion.multiplyQuaternions(qA, qB);

      work.scale.set(
        1,
        1 - retract * 0.34,
        1
      );

      work.updateMatrix();
      mirrors.setMatrixAt(i, work.matrix);

      work.position.z -= 0.078;
      work.quaternion.copy(qA);
      work.scale.setScalar(1);
      work.updateMatrix();

      mounts.setMatrixAt(i, work.matrix);
    }

    mirrors.instanceMatrix.needsUpdate = true;
    mounts.instanceMatrix.needsUpdate = true;
  }

  return {
    root, mirrors, mounts, banks, update,
    setDetail(level) { mounts.visible = level >= 1; }
  };
}

function buildRearHull(parent, palette) {
  const root = group('Deedholder • engine-side annular city', parent);

  turn(root, palette.black, [
    [0.718, -0.997],
    [0.87, -1.087],
    [1.319, -1.161],
    [1.832, -1.119],
    [2.129, -1.013],
    [2.364, -0.847],
    [2.517, -0.669],
    [2.547, -0.493],
    [2.489, -0.361],
    [2.318, -0.247],
    [1.971, -0.114],
    [1.42, -0.059],
    [1.01, -0.043],
    [0.811, -0.15],
    [0.718, -0.307],
    [0.718, -0.997]
  ], [0, 0, 0], {
    segments: 112,
    name: 'Deedholder • hollow mechanical eclipse'
  });

  for (const [r, w, z, material] of [
    [0.813, 0.069, -0.331, palette.brass],
    [1.014, 0.031, -0.151, palette.heat],
    [1.389, 0.051, -0.183, palette.steel],
    [1.718, 0.067, -0.289, palette.brass],
    [2.017, 0.043, -0.347, palette.heat],
    [2.357, 0.081, -0.561, palette.steel],
    [2.519, 0.048, -0.694, palette.red],
    [2.379, 0.03, -0.897, palette.hot],
    [1.893, 0.053, -1.051, palette.brass]
  ]) {
    ring(root, material, r, w, z, {
      segments: 108,
      sides: 8
    });
  }

  bake(root);

  const block = panelGeometry(
    1.73, 2.21, 0.071, 0.171, {
      sweep: 0.049,
      corner: 0.019,
      steps: 4,
      bevel: 0.009,
      rounded: 0.013
    }
  );

  instances(root, block, palette.steel, 36,
    (object, i) => {
      object.rotation.z = i / 36 * TAU;
      object.position.z = -0.253 + (i % 3) * 0.009;

      return 0.69 + (i % 7) * 0.061;
    },
    'Deedholder • pressure districts'
  );

  const light = panelGeometry(
    1.81, 2.112, 0.011, 0.014, {
      sweep: 0.039,
      steps: 3,
      corner: 0.001,
      bevel: 0.002
    }
  );

  instances(root, light, palette.hot, 72,
    (object, i) => {
      object.rotation.z = i / 72 * TAU;
      object.position.z = -0.151;

      return i % 11 === 0 ? 0.13 : 0.47 + (i % 5) * 0.13;
    },
    'Deedholder • furnace apertures'
  );

  return root;
}

function buildSpoolBraces(parent, palette, position, side) {
  const root = group('Deedholder • recovery spool mounting', parent);

  const x = position.x;
  const y = position.y;
  const z = position.z;

  for (const offset of [-1, 1]) {
    const dx = offset * 0.193;

    tube(root, palette.black, [
      [x * 0.63 + dx, y * 0.61, -0.13],
      [x * 0.79 + dx, y * 0.78, 0.043],
      [x + dx, y - side * 0.087, z - 0.089]
    ], [0.083, 0.097, 0.111], {
      segments: 15,
      sides: 11,
      name: 'Spool mount • load-bearing yoke'
    });

    tube(root, palette.brass, [
      [x * 0.61 + dx, y * 0.61, -0.041],
      [x * 0.811 + dx, y * 0.811, 0.133],
      [x + dx, y - side * 0.081, z - 0.021]
    ], [0.019, 0.023, 0.019], {
      segments: 14, sides: 7
    });
  }

  const outline = [
    [-0.31, -0.169],
    [-0.171, -0.29],
    [0.116, -0.291],
    [0.291, -0.131],
    [0.291, 0.132],
    [0.116, 0.291],
    [-0.171, 0.291],
    [-0.31, 0.16]
  ];

  plate(root, palette.steel, outline, 0.121,
    [x, y, z - 0.29], {
      bevel: 0.015,
      rounded: 0.021,
      name: 'Spool mount • octagonal backing plate'
    }
  );

  bake(root);
  return root;
}

// Breakup trajectories are functions of elapsed simulation time rather than
// frame count. A detached component can therefore be replayed through the
// director's slow motion without accumulating camera-dependent drift.
export function sampleBreakupPose(part = {}, elapsed = 0) {
  const id = String(part.id ?? part.name ?? 'core');
  const seed = part.seed ?? hash32(id);
  const rng = createRandom(seed);

  const category = part.kind ??
    (id.startsWith('ring') ? 'ring' :
      id.startsWith('rib') ? 'rib' :
        id === 'core' ? 'core' : 'drive');

  const delay = Math.max(0, part.delay ?? 0);
  const t = Math.max(0, elapsed - delay);
  const duration = Math.max(0.1, part.duration ?? (
    category === 'ring' ? 2.67 : category === 'rib' ? 2.2 : 1.91
  ));

  const progress = saturate(t / duration);

  let angle = part.angle;

  if (!Number.isFinite(angle)) {
    if (id === 'upper') angle = 2.13;
    else if (id === 'lower') angle = -2.16;
    else angle = rng.angle();
  }

  const speed = part.speed ?? (
    category === 'ring' ? rng.range(0.61, 1.17) :
      category === 'rib' ? rng.range(1.27, 2.63) :
        rng.range(1.54, 2.87)
  );

  const direction = part.direction?.isVector3
    ? part.direction.clone()
    : Array.isArray(part.direction)
      ? new V3().fromArray(part.direction)
      : new V3(
          Math.cos(angle),
          Math.sin(angle),
          rng.range(-0.77, 0.87)
        );

  direction.normalize();

  const position = new V3().copy(direction)
    .multiplyScalar(speed * t * (1 + 0.14 * t));

  position.z += Math.sin(Math.min(Math.PI, t * 2.1)) *
    (category === 'ring' ? 0.21 : 0.13);

  const spin = category === 'ring' ? 0.63 : 1.51;

  const rotation = new THREE.Euler(
    rng.signed() * spin * t,
    rng.signed() * spin * t,
    rng.signed() * spin * 1.61 * t,
    'YXZ'
  );

  const quaternion = new Q().setFromEuler(rotation);

  const scale = 1 - smoother(0.76, 1, progress) * 0.997;
  const heat = Math.exp(-t * 2.7);

  return {
    id,
    elapsed: t,
    progress,
    position,
    offset: position,
    rotation,
    quaternion,
    scale,
    opacity: 1 - smooth(0.63, 1, progress),
    heat,
    visible: elapsed >= 0 && progress < 1,
    finished: progress >= 1
  };
}

function makeFragmentRecord(component, id, kind, time, seed, options = {}) {
  const root = component.root;

  let angle = options.angle;

  if (!Number.isFinite(angle)) {
    if (kind === 'rib') angle = component.angle;
    else if (id === 'upper') angle = 2.13;
    else if (id === 'lower') angle = -2.13;
    else angle = hash32(`${id}:angle`) / 4294967296 * TAU;
  }

  return {
    id,
    kind,
    component,
    node: root,
    start: time,
    seed: hash32(seed ^ hash32(id)),
    angle,
    delay: options.delay ?? 0,
    duration: options.duration,
    speed: options.speed,
    direction: options.direction,
    position: root.position.clone(),
    quaternion: root.quaternion.clone(),
    scale: root.scale.clone(),
    finished: false
  };
}

function findBossPhase(value) {
  if (typeof value === 'object' && value) return value;

  if (Array.isArray(BOSS_PHASES)) {
    return BOSS_PHASES.find(phase =>
      phase.id === value || phase.key === value ||
      phase.name === value || phase.phase === value
    ) ?? (typeof value === 'number'
      ? BOSS_PHASES[value] ?? BOSS_PHASES[value - 1] : null);
  }

  if (BOSS_PHASES && typeof BOSS_PHASES === 'object') {
    return BOSS_PHASES[value] ?? null;
  }

  return null;
}

function numberOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

export function buildDeedholder(materials, options = {}) {
  if (!materials?.get) {
    throw new TypeError('buildDeedholder requires the material library.');
  }

  const seed = options.seed ?? DEFAULT_SEED;
  const rng = createRandom(seed);

  const root = moving(null, 'The Deedholder • Meridian collection vessel');
  const hull = moving(root, 'Deedholder • orbital superstructure');

  const palette = getPalette(root, materials);

  const rearHull = buildRearHull(hull, palette);

  const rearCity = moving(
    hull, 'Deedholder • radial dockyards'
  );

  const ribs = Array.from({ length: 12 }, (_, index) => {
    const rib = buildRib(
      index, materials, palette, rng.fork(`dock:${index}`)
    );

    rearCity.add(rib.root);
    return rib;
  });

  const mirrors = buildMirrorBank(hull, palette);

  const rings = RING_SPECS.map((spec, index) => {
    const ring = buildCensusRing(index, materials);
    hull.add(ring.root);
    return ring;
  });

  const core = buildReceiverIris(materials);
  hull.add(core.root);
  core.root.position.z = 0.421;

  const sun = buildStolenSun();
  hull.add(sun.root);
  sun.root.position.z = 0.043;

  const upper = buildRecoverySpool(1, materials);
  const lower = buildRecoverySpool(-1, materials);

  const drives = [upper, lower];

  drives.upper = upper;
  drives.lower = lower;
  drives.top = upper;
  drives.bottom = lower;
  drives.left = upper;
  drives.right = lower;

  const braces = [];

  for (const drive of drives) {
    hull.add(drive.root);

    braces.push(buildSpoolBraces(
      hull, palette, drive.rest.position, drive.side
    ));
  }

  const coreSocketPosition = socketPosition('core');

  const coreSocket = anchor(hull, 'Deedholder • core damage socket',
    coreSocketPosition.toArray()
  );

  const coreAttack = anchor(hull, 'Deedholder • solar discharge', [
    -0.57, 0, 0.519
  ]);

  const focus = anchor(hull, 'Deedholder • composition center', [
    0, 0, 0.068
  ]);

  const crest = anchor(hull, 'Deedholder • upper silhouette', [
    0, 3.21, -0.311
  ]);

  const keel = anchor(hull, 'Deedholder • lower silhouette', [
    0, -3.21, -0.311
  ]);

  const leading = anchor(hull, 'Deedholder • leading edge', [
    -3.27, 0, -0.224
  ]);

  const sockets = {
    upper: upper.socket,
    lower: lower.socket,
    top: upper.socket,
    bottom: lower.socket,
    upperDrive: upper.socket,
    lowerDrive: lower.socket,
    driveUpper: upper.socket,
    driveLower: lower.socket,
    core: coreSocket,
    iris: coreSocket,
    sun: sun.focus
  };

  const attackSockets = {
    upper: upper.attack,
    lower: lower.attack,
    core: coreAttack
  };

  const components = new Map();

  for (const drive of drives) {
    components.set(drive.id, drive);
  }

  components.set('core', core);

  for (const ring of rings) {
    components.set(ring.id, ring);
    sockets[ring.id] = ring.socket;
    attackSockets[ring.id] = ring.socket;
  }

  for (const rib of ribs) {
    components.set(rib.id, rib);
    sockets[rib.id] = rib.socket;
    attackSockets[rib.id] = rib.attack;
  }

  const anchors = {
    root,
    hull,
    center: focus,
    focus,
    boss: focus,
    bossFocus: focus,
    core: coreSocket,
    sun: sun.focus,
    upper: upper.socket,
    lower: lower.socket,
    crest,
    keel,
    leading,
    attack: coreAttack
  };

  const fragments = new Map();
  const detached = new Set();
  const debrisSources = [];

  let time = 0;
  let age = 0;
  let spin = 0;
  let charge = 0;
  let health = 1;
  let failure = 0;
  let release = 0;

  let destructionStart = -1;
  let destructionElapsed = 0;

  let initialized = false;
  let disposed = false;
  let detail = 2;
  let currentPhase = null;

  const animation = {
    aggression: 0,
    failure: 0,
    charge: 0,
    release: 0,
    spin: 0,
    snap: true,
    retract: 0
  };

  const fragmentOffset = new V3();
  const sourcePosition = new V3();
  const sourceDirection = new V3();

  const originalCorePosition = core.root.position.clone();
  const originalSunPosition = sun.root.position.clone();

  const breakupSchedule = [
    ['rib1', 0.039],
    ['rib8', 0.081],
    ['rib4', 0.121],
    ['ring5', 0.166],
    ['rib11', 0.209],
    ['rib6', 0.253],
    ['ring4', 0.297],
    ['upper', 0.329],
    ['rib2', 0.363],
    ['rib9', 0.399],
    ['lower', 0.432],
    ['ring3', 0.473],
    ['rib7', 0.501],
    ['rib0', 0.534],
    ['rib5', 0.566],
    ['ring2', 0.609],
    ['rib10', 0.661],
    ['rib3', 0.704],
    ['ring1', 0.751],
    ['ring0', 0.832],
    ['core', 0.943]
  ];

  function resolveSocket(id, attack = false) {
    const key = normalizePartName(id);

    if (attack) {
      return attackSockets[key] ?? sockets[key] ?? coreAttack;
    }

    return sockets[key] ?? coreSocket;
  }

  function getPartPosition(id, out = new V3()) {
    if (id?.isVector3) {
      out = id;
      id = 'core';
    }

    return resolveSocket(id).getWorldPosition(out);
  }

  function getAttackOrigin(id, out = new V3()) {
    if (id?.isVector3) {
      out = id;
      id = 'core';
    }

    return resolveSocket(id, true).getWorldPosition(out);
  }

  function detachPart(id, options = {}) {
    const key = normalizePartName(id);

    if (detached.has(key)) {
      return fragments.get(key) ?? null;
    }

    const component = components.get(key);

    if (!component || disposed) return null;

    const kind = key.startsWith('ring') ? 'ring' :
      key.startsWith('rib') ? 'rib' :
        key === 'core' ? 'core' : 'drive';

    const record = makeFragmentRecord(
      component, key, kind,
      options.time ?? time,
      seed,
      options
    );

    component.detach?.();

    detached.add(key);
    fragments.set(key, record);

    if (key === 'upper') braces[0].visible = false;
    if (key === 'lower') braces[1].visible = false;

    return record;
  }

  function updateFragments() {
    for (const record of fragments.values()) {
      if (record.finished) continue;

      const elapsed = Math.max(0, time - record.start);
      const pose = sampleBreakupPose(record, elapsed);

      const node = record.node;

      if (pose.finished) {
        node.visible = false;
        record.finished = true;
        continue;
      }

      node.visible = true;

      fragmentOffset.copy(pose.position);

      node.position.copy(record.position).add(fragmentOffset);
      node.quaternion.copy(record.quaternion).multiply(pose.quaternion);

      node.scale.copy(record.scale).multiplyScalar(pose.scale);
    }
  }

  function startDestruction(elapsed = 0) {
    if (destructionStart >= 0) return;

    destructionStart = time - Math.max(0, elapsed);
    destructionElapsed = Math.max(0, elapsed);
  }

  function updateDestruction(forceElapsed) {
    if (Number.isFinite(forceElapsed)) {
      if (destructionStart < 0) startDestruction(forceElapsed);

      destructionElapsed = Math.max(0, forceElapsed);
      destructionStart = time - destructionElapsed;
    } else {
      destructionElapsed = Math.max(0, time - destructionStart);
    }

    const t = destructionElapsed;

    for (const [id, offset] of breakupSchedule) {
      if (t < offset || detached.has(id)) continue;

      detachPart(id, {
        time: destructionStart + offset,
        duration: id.startsWith('ring') ? 2.17 :
          id.startsWith('rib') ? 1.91 : 1.64
      });
    }

    failure = Math.max(failure, smooth(0, 0.69, t));
    release = Math.max(release, smoother(0.53, 1.54, t));

    const rearScale = 1 - smoother(0.63, 1.93, t) * 0.997;

    rearHull.scale.setScalar(rearScale);
    rearHull.visible = t < 1.93;

    mirrors.root.scale.setScalar(
      1 - smoother(0.41, 1.69, t) * 0.997
    );

    mirrors.root.visible = t < 1.69;

    const released = smoother(0.81, 2.51, t);

    sun.root.position.copy(originalSunPosition);

    sun.root.position.x -= released * 0.54;
    sun.root.position.y += released * 1.41;
    sun.root.position.z += released * 1.08;

    sun.root.scale.setScalar(
      1 + pulse(t, 1.09, 0.57) * 0.37 + released * 0.18
    );

    sun.root.visible = t < 3.63;

    if (t > 2.59) {
      sun.root.scale.multiplyScalar(
        1 - smoother(2.59, 3.63, t) * 0.999
      );
    }
  }

  function getDebrisSources() {
    debrisSources.length = 0;

    root.updateWorldMatrix(true, true);

    function addSource(id, node, kind, radius, index = 0) {
      if (!node) return;

      node.getWorldPosition(sourcePosition);

      focus.getWorldPosition(sourceDirection);

      sourceDirection.subVectors(sourcePosition, sourceDirection);

      if (sourceDirection.lengthSq() < 0.0001) {
        sourceDirection.set(-0.33, 0.19, 0.77);
      }

      sourceDirection.normalize();

      debrisSources.push({
        id,
        part: id,
        index,
        kind,
        node,
        position: sourcePosition.clone(),
        direction: sourceDirection.clone(),
        radius,
        detached: detached.has(id),
        visible: node.visible
      });
    }

    for (const drive of drives) {
      addSource(drive.id, drive.socket, 'drive', 0.39);

      for (let i = 0; i < drive.debris.length; i++) {
        addSource(
          drive.id, drive.debris[i], 'driveFragment', 0.11, i
        );
      }
    }

    for (const ring of rings) {
      addSource(ring.id, ring.socket, 'ring', ring.spec.width * 1.61);
    }

    for (const rib of ribs) {
      addSource(rib.id, rib.socket, 'dock', 0.211, rib.index);
    }

    addSource('core', coreSocket, 'core', 0.71);
    addSource('sun', sun.focus, 'sun', 0.617);

    return debrisSources;
  }

  function setDetail(value) {
    detail = clamp(
      Math.round(typeof value === 'number'
        ? value : value?.level ?? 2),
      0, 2
    );

    for (const ring of rings) ring.setDetail(detail);
    for (const rib of ribs) rib.setDetail(detail);
    for (const drive of drives) drive.setDetail(detail);

    mirrors.setDetail(detail);
    core.setDetail(detail);
    sun.setDetail(detail);
  }

  function readParts(boss) {
    const table = readPartTable(
      boss.parts ?? boss.components ?? boss.drives
    );

    const result = {
      upper: null,
      lower: null,
      core: null
    };

    for (let i = 0; i < table.length; i++) {
      const item = table[i];
      if (!item) continue;

      let key = normalizePartName(
        item.id ?? item.key ?? item.type ?? i
      );

      if (!components.has(key) && i < 3) {
        key = ['upper', 'lower', 'core'][i];
      }

      result[key] = item;
    }

    result.upper ??= boss.upperDrive ?? boss.upper ?? null;
    result.lower ??= boss.lowerDrive ?? boss.lower ?? null;
    result.core ??= boss.core ?? null;

    return result;
  }

  function update(boss = {}, frame = {}) {
    if (disposed) return;

    const dt = clamp(
      frame.simulationDelta ?? frame.delta ??
      frame.dt ?? frame.frameDelta ?? 1 / 60,
      0, 0.15
    );

    const nextTime = frame.simulationTime ??
      frame.time ?? boss.time ?? time + dt;

    if (nextTime < time - 0.001) reset();

    time = nextTime;

    age = numberOr(
      boss.age ?? boss.elapsed ?? boss.encounterTime,
      age + dt
    );

    const snap = !initialized || frame.snap || boss.snap || dt === 0;

    const phaseValue = boss.phase ?? boss.phaseIndex ?? boss.state ?? 0;
    const phaseConfig = findBossPhase(phaseValue) ?? {};

    currentPhase = phaseValue;

    const phaseName = String(
      phaseConfig.key ?? phaseConfig.name ??
      phaseConfig.id ?? phaseValue
    ).toLowerCase();

    const parts = readParts(boss);

    const upperHealth = partHealth(parts.upper, upper.health);
    const lowerHealth = partHealth(parts.lower, lower.health);

    const coreHealth = partHealth(parts.core, 1);

    const hp = boss.hp ?? boss.health;
    const maximum = boss.maxHp ?? boss.maxHP ?? boss.maxHealth;

    health = Number.isFinite(boss.healthNormalized)
      ? saturate(boss.healthNormalized)
      : Number.isFinite(hp) && Number.isFinite(maximum) && maximum > 0
        ? saturate(hp / maximum)
        : saturate(
            (upperHealth + lowerHealth + coreHealth * 2) * 0.25
          );

    const destroyed = Boolean(
      boss.destroyed ||
      boss.dead ||
      boss.defeated ||
      boss.breakingApart ||
      boss.exploding ||
      phaseName.includes('collapse') ||
      phaseName.includes('destroy') ||
      phaseName.includes('breakup') ||
      phaseName.includes('defeat') ||
      (Number.isFinite(hp) && hp <= 0 && boss.active !== false)
    );

    if (destroyed && destructionStart < 0) {
      startDestruction(
        boss.deathTimeElapsed ?? boss.destructionElapsed ??
        boss.breakupTime ?? 0
      );
    }

    const active = boss.visible ??
      boss.active ?? boss.present ?? true;

    root.visible = Boolean(active || destructionStart >= 0);

    if (!root.visible) {
      initialized = true;
      return;
    }

    const desiredCharge = saturate(
      boss.chargeNormalized ??
      boss.telegraph ??
      boss.windupProgress ??
      boss.attackCharge ??
      (typeof boss.charge === 'number' ? boss.charge : 0)
    );

    charge = snap ? desiredCharge :
      damp(charge, desiredCharge, desiredCharge > charge ? 9.7 : 16.2, dt);

    const upperBroken = upperHealth <= 0 ||
      parts.upper?.destroyed || parts.upper?.detached;

    const lowerBroken = lowerHealth <= 0 ||
      parts.lower?.destroyed || parts.lower?.detached;

    if (upperBroken && !detached.has('upper')) detachPart('upper');
    if (lowerBroken && !detached.has('lower')) detachPart('lower');

    const brokenCount = Number(detached.has('upper')) +
      Number(detached.has('lower'));

    let aggression = saturate(
      boss.aggression ??
      (typeof phaseValue === 'number'
        ? phaseValue * 0.27
        : brokenCount * 0.31 + (1 - health) * 0.41)
    );

    if (phaseName.includes('overload') ||
      phaseName.includes('exposed') ||
      phaseName.includes('final')) {
      aggression = Math.max(aggression, 0.87);
    }

    const desiredFailure = clamp(
      Math.max(
        boss.failure ?? 0,
        brokenCount * 0.17 + (1 - health) * 0.31
      ),
      0, 1
    );

    failure = snap
      ? desiredFailure
      : damp(failure, desiredFailure, 5.7, dt);

    if (snap) spin = age;
    else if (!frame.paused) spin += dt;

    const approach = saturate(
      boss.approachProgress ?? boss.entryProgress ??
      boss.reveal ?? 1
    );

    const emerging = 1 - smoother(0, 1, approach);

    const idlePitch = Math.sin(time * 0.37 + 0.7) * 0.027;
    const idleYaw = Math.sin(time * 0.29) * 0.033;

    hull.rotation.set(
      idlePitch + emerging * 0.19,
      -0.117 + idleYaw + emerging * 0.27,
      Math.sin(time * 0.19) * 0.017 -
        emerging * 0.081,
      'YXZ'
    );

    hull.position.set(
      emerging * 0.31,
      -emerging * 0.79 + Math.sin(time * 0.41) * 0.026,
      -emerging * 1.74
    );

    const visualScale = boss.visualScale ??
      boss.modelScale ?? options.scale ?? 1;

    hull.scale.setScalar(
      visualScale * lerp(0.69, 1, smoother(0, 1, approach))
    );

    if (destructionStart >= 0) {
      updateDestruction(
        boss.destructionElapsed ??
        boss.breakupElapsed ??
        boss.deathTimeElapsed
      );

      const shock = pulse(destructionElapsed, 0.69, 0.71);

      hull.rotation.x += Math.sin(time * 21) * shock * 0.037;
      hull.rotation.y += Math.sin(time * 19.7) * shock * 0.043;
    } else {
      release = saturate(boss.sunReleased ?? 0);

      sun.root.position.copy(originalSunPosition);
      sun.root.scale.setScalar(1);
      sun.root.visible = boss.sunVisible !== false;
    }

    animation.aggression = aggression;
    animation.failure = failure;
    animation.charge = charge;
    animation.release = release;
    animation.spin = spin;
    animation.snap = snap;
    animation.retract = destructionStart >= 0
      ? smooth(0.1, 0.81, destructionElapsed)
      : charge * 0.26;

    rearCity.rotation.z =
      Math.sin(time * 0.089) * 0.041 -
      spin * 0.009;

    for (const ring of rings) ring.update(time, animation);
    for (const rib of ribs) rib.update(time, animation);

    mirrors.update(time, animation);

    const exposed = boss.coreExposed ??
      boss.vulnerable ??
      parts.core?.vulnerable ??
      (brokenCount >= 2 || phaseName.includes('core'));

    const irisOpen = saturate(
      boss.irisOpen ??
      (exposed ? 0.97 : 0.41 + charge * 0.17 +
        Math.sin(time * 0.71) * 0.049)
    );

    core.update(time, {
      ...animation,
      open: destructionStart >= 0
        ? Math.max(irisOpen, smooth(0, 0.73, destructionElapsed))
        : irisOpen,
      vulnerable: exposed
    }, dt);

    for (const drive of drives) {
      const record = parts[drive.id];
      const h = drive.id === 'upper' ? upperHealth : lowerHealth;

      drive.update(time, {
        health: h,
        charge: record?.charge ?? charge,
        hitFlash: record?.hitFlash ?? record?.flash ?? 0,
        open: record?.vulnerable === false ? 0.21 : 1,
        spin,
        snap
      }, dt);
    }

    sun.update(time, animation);

    const flicker = failure *
      Math.max(0, Math.sin(time * 31.1 + 1.72));

    palette.heat.color.set(0xff501e).multiplyScalar(
      2.73 + charge * 1.93 - flicker * 1.41
    );

    palette.hot.color.set(0xffbb53).multiplyScalar(
      3.63 + charge * 1.97 - flicker * 1.71
    );

    palette.cold.color.set(0x66caff).multiplyScalar(
      2.24 - failure * 1.54
    );

    updateFragments();

    root.updateMatrixWorld(true);
    initialized = true;
  }

  function reset() {
    if (disposed) return;

    fragments.clear();
    detached.clear();
    debrisSources.length = 0;

    time = 0;
    age = 0;
    spin = 0;
    charge = 0;
    health = 1;
    failure = 0;
    release = 0;
    destructionStart = -1;
    destructionElapsed = 0;
    initialized = false;
    currentPhase = null;

    root.visible = false;

    hull.position.set(0, 0, 0);
    hull.rotation.set(0, -0.117, 0);
    hull.scale.setScalar(options.scale ?? 1);

    rearHull.visible = true;
    rearHull.scale.setScalar(1);
    rearCity.rotation.set(0, 0, 0);

    mirrors.root.visible = true;
    mirrors.root.scale.setScalar(1);

    for (const rib of ribs) rib.reset();
    for (const ring of rings) ring.reset();
    for (const drive of drives) drive.reset();

    for (const brace of braces) brace.visible = true;

    core.reset();
    core.root.position.copy(originalCorePosition);

    sun.reset();
    sun.root.position.copy(originalSunPosition);

    palette.heat.color.set(0xff501e).multiplyScalar(3.1);
    palette.hot.color.set(0xffbb53).multiplyScalar(4.3);
    palette.cold.color.set(0x66caff).multiplyScalar(2.4);

    animation.aggression = 0;
    animation.charge = 0;
    animation.failure = 0;
    animation.release = 0;
    animation.spin = 0;
    animation.retract = 0;
    animation.snap = true;

    mirrors.update(0, animation);

    root.updateMatrixWorld(true);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    fragments.clear();
    detached.clear();
    debrisSources.length = 0;
    components.clear();

    disposeTree(root);
  }

  setDetail(options.detail ?? options.quality?.level ?? 2);
  reset();

  return {
    root,
    hull,
    rearHull,
    rearCity,
    rings,
    drives,
    upper,
    lower,
    core,
    sun,
    mirrors,
    ribs,
    sockets,
    attackSockets,
    anchors,
    components,
    fragments,

    update,
    getPartPosition,
    getAttackOrigin,
    detachPart,
    getDebrisSources,
    startDestruction,
    setDetail,
    reset,
    dispose,

    getFocusPoint(out = new V3()) {
      return focus.getWorldPosition(out);
    },

    getSunPoint(out = new V3()) {
      return sun.focus.getWorldPosition(out);
    },

    getPart(id) {
      return components.get(normalizePartName(id)) ?? null;
    },

    isDetached(id) {
      return detached.has(normalizePartName(id));
    },

    get time() { return time; },
    get age() { return age; },
    get phase() { return currentPhase; },
    get health() { return health; },
    get charge() { return charge; },
    get failure() { return failure; },
    get release() { return release; },
    get detail() { return detail; },
    get destroying() { return destructionStart >= 0; },
    get destructionElapsed() { return destructionElapsed; },
    get radius() { return 3.35 * (options.scale ?? 1); },
    get width() { return 6.7 * (options.scale ?? 1); },
    get height() { return 6.7 * (options.scale ?? 1); }
  };
}