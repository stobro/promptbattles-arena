import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, createRandom, hash32
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, lathe, shell,
  sculpt, ellipticalRing, colorVertices, mergeStatic
} from '../render/forms.js';

import { GAME } from '../data/game.js';
import { STAGES, LANDMARKS, getStage } from '../data/route.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const M4 = THREE.Matrix4;
const C = THREE.Color;

const DEFAULT_SEED = 0x481fa712;

// The logical flight plane is XY. The corridor behind the characters is
// negative Z; sectors move toward negative X as the porch flies downrange.
const BANDS = [
  {
    name: 'distant',
    depth: [-111, -53],
    speed: 0.19,
    span: 2.85,
    vertical: 30,
    count: 13,
    scale: [1.4, 5.4]
  },
  {
    name: 'middle',
    depth: [-48, -17],
    speed: 0.47,
    span: 1.65,
    vertical: 15,
    count: 10,
    scale: [0.56, 2.65]
  },
  {
    name: 'near',
    depth: [-15, -3.5],
    speed: 0.84,
    span: 1,
    vertical: 7.8,
    count: 7,
    scale: [0.15, 1.19]
  },
  {
    name: 'flyby',
    depth: [-2.8, 1.2],
    speed: 1.04,
    span: 1,
    vertical: 5.8,
    count: 3,
    scale: [0.12, 0.68]
  }
];

const STAGE_RECIPES = {
  1: {
    rock: 0.52,
    crystal: 0.24,
    wreck: 0.095,
    wheel: 0.085,
    refinery: 0.06
  },
  2: {
    ice: 0.41,
    crystal: 0.32,
    arch: 0.105,
    wreck: 0.12,
    wheel: 0.045
  },
  3: {
    slag: 0.24,
    wreck: 0.17,
    gate: 0.17,
    refinery: 0.25,
    vane: 0.17
  }
};

function stageId(value) {
  if (value && typeof value === 'object') {
    value = value.id ?? value.stage;
  }

  if (typeof value === 'string') {
    const match = STAGES.find(s =>
      s.key === value || s.name === value || String(s.id) === value
    );

    if (match) return match.id;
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

function place(parent, geometry, material, position, rotation, name) {
  const object = attach(parent, mesh(geometry, material), position, rotation);

  if (name) object.name = name;

  object.castShadow = false;
  object.receiveShadow = false;

  return object;
}

function tube(parent, material, path, radius, options = {}) {
  return place(parent, sweep(path, radius, {
    sides: 8,
    segments: Math.max(5, path.length * 3),
    ...options
  }), material, null, null, options.name);
}

function ring(parent, material, radius, thickness, position, options = {}) {
  return place(
    parent,
    ellipticalRing(radius, radius, thickness, {
      segments: 56,
      sides: 8,
      ...options
    }),
    material,
    position,
    options.rotation,
    options.name
  );
}

function turned(parent, material, profile, position, options = {}) {
  return place(
    parent,
    lathe(profile, {
      axis: 'z',
      segments: 32,
      ...options
    }),
    material,
    position,
    options.rotation,
    options.name
  );
}

function materialOwnedBy(root, material) {
  root.userData.ownedMaterials ??= [];
  root.userData.ownedMaterials.push(material);
  return material;
}

function luminous(root, color, intensity = 1) {
  const material = new THREE.MeshBasicMaterial({
    color: new C(color).multiplyScalar(intensity),
    fog: true,
    toneMapped: false
  });

  return materialOwnedBy(root, material);
}

function finishPrototype(root, name) {
  root.name = name;
  root.updateMatrixWorld(true);

  root.traverse(object => {
    if (!object.isMesh) return;

    object.castShadow = false;
    object.receiveShadow = false;
    object.frustumCulled = true;
  });

  return root;
}

function disposePrototype(root, geometries, owned) {
  if (!root) return;

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);

    const list = object.userData?.ownedMaterials;

    if (list) {
      for (const material of list) owned.add(material);
    }
  });

  root.removeFromParent();
}

// Bake static assemblies in prototype-local coordinates. Components marked
// as rotors remain independent and can be animated by the instance writer.
function bakeAssembly(root) {
  const batches = new Map();
  const remove = [];
  const sourceGeometries = new Set();

  root.updateMatrixWorld(true);

  const inverse = new M4().copy(root.matrixWorld).invert();
  const transform = new M4();

  function visit(object) {
    if (object !== root && object.userData.rotor) return;

    if (object.isMesh && !Array.isArray(object.material)) {
      const original = object.geometry;
      let geometry = original.index
        ? original.toNonIndexed()
        : original.clone();

      transform.multiplyMatrices(inverse, object.matrixWorld);
      geometry.applyMatrix4(transform);

      for (const key of Object.keys(geometry.attributes)) {
        if (!['position', 'normal', 'uv', 'color'].includes(key)) {
          geometry.deleteAttribute(key);
        }
      }

      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();

      if (!geometry.getAttribute('uv')) {
        geometry.setAttribute(
          'uv',
          new THREE.BufferAttribute(
            new Float32Array(geometry.attributes.position.count * 2),
            2
          )
        );
      }

      if (object.material.vertexColors && !geometry.getAttribute('color')) {
        const colors = new Float32Array(
          geometry.attributes.position.count * 3
        ).fill(1);

        geometry.setAttribute(
          'color', new THREE.BufferAttribute(colors, 3)
        );
      }

      if (!object.material.vertexColors) geometry.deleteAttribute('color');

      let batch = batches.get(object.material);

      if (!batch) {
        batch = [];
        batches.set(object.material, batch);
      }

      batch.push(geometry);
      remove.push(object);
      sourceGeometries.add(original);
    }

    for (const child of object.children) visit(child);
  }

  visit(root);

  for (const object of remove) object.removeFromParent();

  for (const [material, list] of batches) {
    const geometry = mergeGeometries(list, false);

    if (!geometry) {
      for (const g of list) {
        place(root, g, material);
      }

      continue;
    }

    geometry.computeBoundingSphere();
    geometry.name = `${root.name} • baked surface`;

    place(root, geometry, material);

    for (const g of list) g.dispose();
  }

  for (const geometry of sourceGeometries) geometry.dispose();

  root.updateMatrixWorld(true);
  return root;
}

function irregularRockGeometry(rng, detail = 3) {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const positions = geometry.getAttribute('position');

  const colors = new Float32Array(positions.count * 3);
  const p = new V3();
  const n = new V3();

  const stretch = new V3(
    rng.range(0.81, 1.25),
    rng.range(0.72, 1.13),
    rng.range(0.75, 1.17)
  );

  const phase = rng.angle();
  const faults = [];

  for (let i = 0; i < 5; i++) {
    faults.push({
      normal: new V3(
        rng.signed(), rng.signed(), rng.signed()
      ).normalize(),
      offset: rng.range(-0.46, 0.46),
      amount: rng.range(0.028, 0.109)
    });
  }

  for (let i = 0; i < positions.count; i++) {
    p.fromBufferAttribute(positions, i);
    n.copy(p).normalize();

    const broad =
      Math.sin(n.x * 3.7 + n.z * 2.3 + phase) * 0.123 +
      Math.cos(n.y * 4.1 - n.x * 2.7 + phase * 0.7) * 0.095;

    const chips =
      Math.sin(n.z * 9.1 + n.y * 5.4 + phase) * 0.044 +
      Math.sin(n.x * 13.3 - n.z * 8.8) * 0.028 +
      Math.cos(n.y * 18.2 + phase * 2.1) * 0.021;

    let radius = 1 + broad + chips;
    let seam = 0;

    for (const fault of faults) {
      const distance = n.dot(fault.normal) - fault.offset;
      const edge = Math.exp(-Math.abs(distance) * 32);

      radius -= edge * fault.amount;
      seam = Math.max(seam, edge);
    }

    p.copy(n).multiplyScalar(radius).multiply(stretch);

    p.x += p.y * p.z * 0.073;
    p.y += p.x * p.x * 0.037;

    positions.setXYZ(i, p.x, p.y, p.z);

    const strata = 0.5 + 0.5 * Math.sin(
      p.y * 17.1 + p.x * 4.8 + Math.cos(p.z * 6.7) + phase
    );

    const light = 0.69 + strata * 0.25 +
      chips * 1.55 - seam * 0.23;

    colors[i * 3] = light * (1.03 + seam * 0.21);
    colors[i * 3 + 1] = light * (0.96 + strata * 0.05);
    colors[i * 3 + 2] = light * (0.91 + (1 - strata) * 0.11);
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  // Preserve the chipped faces while softening the broad silhouette.
  const normals = geometry.getAttribute('normal');

  for (let i = 0; i < normals.count; i++) {
    n.fromBufferAttribute(normals, i);
    p.fromBufferAttribute(positions, i);

    p.x /= stretch.x * stretch.x;
    p.y /= stretch.y * stretch.y;
    p.z /= stretch.z * stretch.z;

    n.lerp(p.normalize(), 0.48).normalize();
    normals.setXYZ(i, n.x, n.y, n.z);
  }

  positions.needsUpdate = true;
  normals.needsUpdate = true;
  geometry.computeBoundingSphere();

  geometry.name = 'Honeyglass • fractured mineral body';

  return geometry;
}

function crystalGeometry(rng, height, radius) {
  const facets = 6 + Math.floor(rng() * 3);
  const positions = [];
  const colors = [];
  const uvs = [];

  const angle = rng.angle();
  const phase = rng.angle();

  const rows = [
    [-0.15, 0.47, 0],
    [0, 0.91, 0],
    [0.12, 1, 0.04],
    [0.67, 0.89, 0.07],
    [0.82, 0.79, 0.085],
    [1, 0.045, 0.15]
  ];

  const levels = rows.map(([y, r, shift], j) =>
    Array.from({ length: facets }, (_, i) => {
      const a = angle + i / facets * TAU;
      const width = radius * r *
        (0.93 + Math.sin(a * 3 + phase) * 0.073);

      return new V3(
        Math.cos(a) * width + shift * radius,
        y * height +
          (j === rows.length - 2
            ? Math.sin(a + phase) * height * 0.047
            : 0),
        Math.sin(a) * width - shift * radius * 0.61
      );
    })
  );

  function vertex(p, u, v, brightness) {
    positions.push(p.x, p.y, p.z);
    uvs.push(u, v);

    const k = brightness * (0.65 + v * 0.39);

    colors.push(k * 0.86, k * 0.97, k * 1.13);
  }

  for (let j = 0; j < levels.length - 1; j++) {
    for (let i = 0; i < facets; i++) {
      const next = (i + 1) % facets;
      const a = levels[j][i];
      const b = levels[j][next];
      const c = levels[j + 1][i];
      const d = levels[j + 1][next];

      const light = rng.range(0.77, 1.22);
      const u0 = i / facets;
      const u1 = (i + 1) / facets;
      const v0 = j / (levels.length - 1);
      const v1 = (j + 1) / (levels.length - 1);

      vertex(a, u0, v0, light);
      vertex(c, u0, v1, light);
      vertex(b, u1, v0, light);

      vertex(b, u1, v0, light);
      vertex(c, u0, v1, light);
      vertex(d, u1, v1, light);
    }
  }

  const geometry = new THREE.BufferGeometry();

  geometry.setAttribute(
    'position', new THREE.Float32BufferAttribute(positions, 3)
  );

  geometry.setAttribute(
    'color', new THREE.Float32BufferAttribute(colors, 3)
  );

  geometry.setAttribute(
    'uv', new THREE.Float32BufferAttribute(uvs, 2)
  );

  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.name = 'Crystal • asymmetrical hexagonal cleavage';

  return geometry;
}

function mineralMaterial(root, kind) {
  const presets = {
    rock: {
      color: 0xa9714c, metalness: 0.21, roughness: 0.79,
      emissive: 0x3b190d, emissiveIntensity: 0.18
    },
    ice: {
      color: 0x76b8dc, metalness: 0.14, roughness: 0.29,
      emissive: 0x17436f, emissiveIntensity: 0.33
    },
    slag: {
      color: 0x734852, metalness: 0.61, roughness: 0.63,
      emissive: 0x520f0a, emissiveIntensity: 0.29
    },
    amber: {
      color: 0xffb44e, metalness: 0.26, roughness: 0.21,
      emissive: 0xf16812, emissiveIntensity: 0.28
    },
    frost: {
      color: 0x8ae8ff, metalness: 0.17, roughness: 0.16,
      emissive: 0x258bce, emissiveIntensity: 0.29
    }
  };

  const material = new THREE.MeshPhysicalMaterial({
    ...presets[kind],
    vertexColors: true,
    clearcoat: kind === 'rock' || kind === 'slag' ? 0.09 : 0.66,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.26,
    side: THREE.DoubleSide
  });

  material.name = `Route • ${kind} mineral`;
  return materialOwnedBy(root, material);
}

function makeCrystalCluster(materials, seed, frozen = false) {
  const rng = createRandom(seed);
  const root = group(frozen ? 'Ice • frozen bouquet' : 'Honeyglass • bouquet');
  const material = mineralMaterial(root, frozen ? 'frost' : 'amber');

  const count = 6 + Math.floor(rng() * 4);

  for (let i = 0; i < count; i++) {
    const a = i / count * TAU + rng.signed() * 0.19;
    const spread = i === 0 ? 0 : rng.range(0.15, 0.58);
    const height = i === 0 ? 1.56 : rng.range(0.48, 1.27);

    const geometry = crystalGeometry(
      rng.fork(`spike:${i}`),
      height,
      rng.range(0.078, 0.221)
    );

    const object = place(root, geometry, material, [
      Math.cos(a) * spread * 0.49,
      rng.range(-0.29, -0.11),
      Math.sin(a) * spread * 0.49
    ]);

    object.rotation.set(
      Math.sin(a) * spread,
      rng.angle(),
      -Math.cos(a) * spread,
      'YXZ'
    );
  }

  bakeAssembly(root);
  return finishPrototype(root, root.name);
}

function makeRock(materials, rng, kind, index) {
  const root = group(`Route • ${kind} ${index}`);
  const material = mineralMaterial(root, kind);

  const geometry = irregularRockGeometry(
    rng.fork('silhouette'), index % 3 === 0 ? 4 : 3
  );

  place(root, geometry, material);

  const crystalBearing = kind !== 'slag' && index % 2 === 0;

  if (crystalBearing) {
    const crystal = mineralMaterial(root, kind === 'ice' ? 'frost' : 'amber');

    const count = 3 + Math.floor(rng() * 4);
    const a = rng.angle();

    for (let i = 0; i < count; i++) {
      const angle = a + rng.signed() * 0.54;
      const radius = rng.range(0.76, 0.97);

      const object = place(
        root,
        crystalGeometry(
          rng.fork(`growth:${i}`),
          rng.range(0.25, 0.74),
          rng.range(0.053, 0.156)
        ),
        crystal,
        [
          Math.cos(angle) * radius,
          rng.range(-0.15, 0.33),
          Math.sin(angle) * radius
        ]
      );

      const axis = new V3(
        Math.cos(angle), rng.range(0.2, 0.8), Math.sin(angle)
      ).normalize();

      object.quaternion.setFromUnitVectors(new V3(0, 1, 0), axis);
    }
  }

  if (kind === 'slag') {
    const hot = luminous(root, 0xff4a13, 1.64);

    for (let i = 0; i < 3; i++) {
      const a = rng.angle();
      const path = [];

      for (let j = 0; j < 7; j++) {
        const t = j / 6;
        const angle = a + t * 1.33 + rng.signed() * 0.07;

        path.push([
          Math.cos(angle) * 0.93,
          (t - 0.5) * 0.81 + rng.signed() * 0.07,
          Math.sin(angle) * 0.93
        ]);
      }

      tube(root, hot, path,
        t => 0.001 + Math.sin(t * Math.PI) * 0.012, {
          segments: 14,
          sides: 5,
          name: 'Slag • cooling fracture'
        }
      );
    }
  }

  bakeAssembly(root);
  return finishPrototype(root, root.name);
}

export function buildAsteroidVariants(materials, seed = DEFAULT_SEED) {
  const rng = createRandom(seed);
  const all = [];

  const families = {
    rock: [],
    ice: [],
    slag: [],
    crystal: [],
    frost: []
  };

  for (const kind of ['rock', 'ice', 'slag']) {
    for (let i = 0; i < 4; i++) {
      const object = makeRock(
        materials, rng.fork(`${kind}:${i}`), kind, i
      );

      families[kind].push(object);
      all.push(object);
    }
  }

  for (const frozen of [false, true]) {
    for (let i = 0; i < 3; i++) {
      const object = makeCrystalCluster(
        materials,
        rng.fork(`crystal:${frozen}:${i}`).seed,
        frozen
      );

      families[frozen ? 'frost' : 'crystal'].push(object);
      all.push(object);
    }
  }

  Object.assign(all, families);
  all.asteroid = families.rock;
  return all;
}

export function buildIceArch(materials, seed = 0x1ce72) {
  const rng = createRandom(seed);
  const root = group('Cathedral • the glass nave');
  const ice = mineralMaterial(root, 'frost');
  const deep = mineralMaterial(root, 'ice');

  const light = luminous(root, 0x78eaff, 1.74);

  for (const side of [-1, 1]) {
    const path = [
      [side * 3.34, -5.9, -0.38],
      [side * 3.19, -4.3, -0.21],
      [side * 3.07, -2.2, -0.09],
      [side * 3.01, 0.11, 0],
      [side * 2.86, 1.81, 0.13],
      [side * 2.39, 3.26, 0.19],
      [side * 1.41, 4.42, 0.14],
      [side * 0.57, 5.09, 0.04],
      [0, 5.58, 0]
    ];

    const arch = sweep(path, [
      [0.71, 0.82], [0.64, 0.69], [0.52, 0.62],
      [0.48, 0.56], [0.44, 0.49], [0.39, 0.48],
      [0.32, 0.41], [0.265, 0.34], [0.22, 0.29]
    ], {
      normal: [0, 0, 1],
      sides: 12,
      segments: 55,
      power: 0.65,
      name: 'Ice • load-bearing arch'
    });

    colorVertices(arch, (p, n, uv, index, color) => {
      const k = 0.78 + Math.sin(p.y * 2.9 + p.z * 6) * 0.12;
      return color.setRGB(k * 0.82, k, k * 1.15);
    });

    place(root, arch, deep);

    for (let j = 0; j < 3; j++) {
      const offset = (j - 1) * 0.242;

      const rib = path.map(p => [
        p[0] + side * offset,
        p[1] + offset * 0.14,
        p[2] + 0.37 + Math.sin(p[1] * 1.1 + j) * 0.061
      ]);

      const geometry = sweep(rib, t =>
        0.046 + (1 - t) * 0.071, {
          sides: 7,
          segments: 40,
          name: 'Ice • fluted flying buttress'
        }
      );

      colorVertices(geometry, (p, n, uv, i, color) =>
        color.setRGB(0.91, 1.05, 1.13)
      );

      place(root, geometry, ice);
    }

    const inner = path.map(p => [
      p[0] - side * 0.32,
      p[1] - 0.11,
      p[2] + 0.34
    ]);

    tube(root, light, inner, 0.018, {
      segments: 43,
      sides: 6,
      name: 'Cathedral • blue caustic'
    });

    for (let i = 0; i < 17; i++) {
      const y = rng.range(-4.9, 3.41);
      const x = side * (3.15 - smooth(1, 4.8, y) * 1.43);

      const object = place(
        root,
        crystalGeometry(
          rng.fork(`buttress:${side}:${i}`),
          rng.range(0.45, 2.13),
          rng.range(0.069, 0.273)
        ),
        i % 3 ? ice : deep,
        [x, y, rng.range(-0.47, 0.41)]
      );

      object.rotation.z = -side * rng.range(0.14, 0.83);
      object.rotation.x = rng.signed() * 0.29;
    }
  }

  for (let i = 0; i < 13; i++) {
    const x = rng.range(-2.14, 2.14);
    const y = 5.17 - Math.abs(x) * 0.67;

    const iceSpike = place(
      root,
      crystalGeometry(
        rng.fork(`pendant:${i}`),
        rng.range(0.26, 1.39),
        rng.range(0.043, 0.14)
      ),
      ice,
      [x, y, rng.range(-0.36, 0.31)]
    );

    iceSpike.rotation.z = Math.PI + rng.signed() * 0.13;
  }

  const crown = ring(root, light, 0.53, 0.023, [0, 4.29, 0.31], {
    segments: 40,
    sides: 6,
    name: 'Cathedral • suspended halo'
  });

  crown.scale.y = 1.34;

  bakeAssembly(root);

  root.userData.extent = 6.5;
  root.userData.target = [0, 4.28, 0.29];

  return finishPrototype(root, root.name);
}

function makeRotor(parent, name, speed, axis = 'z') {
  const rotor = group(name, parent);

  rotor.userData.rotor = {
    speed,
    axis,
    phase: 0
  };

  return rotor;
}

function radialPanel(parent, material, a, r0, r1, w0, w1, z, depth) {
  const shape = [
    [r0, -w0],
    [r0 + (r1 - r0) * 0.14, -w0 * 1.17],
    [r1 - 0.13, -w1],
    [r1, -w1 * 0.71],
    [r1, w1 * 0.62],
    [r1 - 0.17, w1],
    [r0 + 0.2, w0],
    [r0, w0 * 0.72]
  ];

  const object = place(
    parent,
    shell(shape, depth, {
      rounded: 0.035,
      bevel: Math.min(0.018, depth * 0.21),
      bevelSegments: 2,
      name: 'Collector • chamfered radial plate'
    }),
    material,
    [0, 0, z]
  );

  object.rotation.z = a;
  return object;
}

export function buildCollectorGate(materials, seed = 0xdee701) {
  const rng = createRandom(seed);
  const root = group('Exchange • collector aperture');

  const steel = materials.get('steel');
  const dark = materials.get('gunmetal');
  const brass = materials.get('brass');
  const enamel = materials.get('enamel');

  const heat = luminous(root, 0xff481e, 2.87);
  const gold = luminous(root, 0xffb35e, 1.85);

  const rotor = makeRotor(
    root, 'Exchange • articulated collector shutters',
    rng.range(0.059, 0.119)
  );

  for (const [radius, width, z, material] of [
    [4.14, 0.23, -0.19, dark],
    [4.49, 0.17, 0.02, steel],
    [4.81, 0.24, -0.21, dark],
    [5.06, 0.11, 0.04, brass],
    [5.33, 0.056, -0.08, steel],
    [4.05, 0.043, 0.13, heat],
    [4.64, 0.024, 0.17, gold]
  ]) {
    ring(root, material, radius, width, [0, 0, z], {
      segments: 96,
      sides: 10
    });
  }

  for (let i = 0; i < 24; i++) {
    const a = i / 24 * TAU;
    const cs = Math.cos(a);
    const sn = Math.sin(a);

    radialPanel(
      root, i % 3 ? steel : enamel,
      a, 4.23, 5.26, 0.125, 0.22, 0.121, 0.241
    );

    radialPanel(
      rotor, i % 2 ? brass : dark,
      a + 0.063, 3.32, 4.49, 0.148, 0.296,
      -0.15 + (i % 2) * 0.036, 0.097
    );

    const rail = [
      [cs * 4.82, sn * 4.82, 0.27],
      [cs * 5.22, sn * 5.22, 0.31],
      [cs * 5.5, sn * 5.5, 0.23]
    ];

    tube(root, brass, rail, [0.032, 0.045, 0.017], {
      sides: 6, segments: 6
    });

    if (i % 2 === 0) {
      tube(rotor, heat, [
        [cs * 3.39, sn * 3.39, -0.087],
        [cs * 3.71, sn * 3.71, -0.071],
        [cs * 4.13, sn * 4.13, -0.086]
      ], 0.027, { sides: 6, segments: 5 });
    }
  }

  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU + 0.14;
    const support = group('Collector • transfer tower', root);
    support.rotation.z = a;

    radialPanel(
      support, dark, 0, 4.75, 7.04, 0.31, 0.49, -0.25, 0.62
    );

    radialPanel(
      support, steel, 0, 5.02, 6.93, 0.23, 0.39, 0.11, 0.153
    );

    for (const y of [-0.21, 0.21]) {
      tube(support, heat, [
        [5.18, y * 0.74, 0.208],
        [5.88, y, 0.209],
        [6.71, y * 1.13, 0.209]
      ], 0.027, { sides: 6, segments: 7 });
    }

    turned(support, brass, [
      [0, -0.46], [0.31, -0.46],
      [0.37, -0.37], [0.37, 0.25],
      [0.33, 0.36], [0.23, 0.39], [0, 0.39]
    ], [6.47, 0, 0], { segments: 24 });

    ring(support, heat, 0.24, 0.037, [6.47, 0, 0.4], {
      segments: 24, sides: 6
    });
  }

  bakeAssembly(rotor);
  bakeAssembly(root);

  root.userData.extent = 7.2;
  root.userData.target = [0, 3.56, 0];

  return finishPrototype(root, root.name);
}

function buildMiningWheel(materials, seed) {
  const rng = createRandom(seed);
  const root = group('Honeyglass • abandoned prospecting wheel');

  const dark = materials.get('gunmetal');
  const steel = materials.get('steel');
  const brass = materials.get('brass');
  const copper = materials.get('copper');
  const lamps = luminous(root, 0xffa451, 1.97);

  const rotor = makeRotor(
    root, 'Prospector • bucket wheel', rng.range(-0.17, -0.07)
  );

  for (const [r, thickness, z, material] of [
    [2.16, 0.078, -0.11, steel],
    [2.16, 0.078, 0.11, steel],
    [2.42, 0.097, 0, dark],
    [1.84, 0.038, 0, brass],
    [0.53, 0.121, 0, dark],
    [0.61, 0.033, 0.18, copper]
  ]) {
    ring(rotor, material, r, thickness, [0, 0, z], {
      segments: 64, sides: 8
    });
  }

  for (let i = 0; i < 18; i++) {
    const a = i / 18 * TAU;
    const cs = Math.cos(a);
    const sn = Math.sin(a);

    tube(rotor, i % 2 ? steel : brass, [
      [cs * 0.49, sn * 0.49, -0.13],
      [cs * 1.37, sn * 1.37, 0],
      [cs * 2.25, sn * 2.25, 0.11]
    ], [0.045, 0.063, 0.045], {
      sides: 7, segments: 7
    });

    if (i !== 6 && i !== 7 && i !== 13) {
      radialPanel(
        rotor, i % 3 ? copper : dark,
        a + 0.052, 2.21, 2.73, 0.148, 0.23, 0, 0.29
      );
    }

    if (i % 3 === 0) {
      tube(rotor, lamps, [
        [cs * 2.36, sn * 2.36, 0.17],
        [cs * 2.63, sn * 2.63, 0.17]
      ], 0.029, { sides: 6, segments: 2 });
    }
  }

  turned(root, dark, [
    [0, -0.71], [0.36, -0.71], [0.42, -0.58],
    [0.44, -0.25], [0.41, 0.22],
    [0.34, 0.31], [0, 0.31]
  ], [0, 0, 0]);

  for (const side of [-1, 1]) {
    tube(root, steel, [
      [0, 0, -0.51],
      [side * 0.37, -0.31, -0.65],
      [side * 1.51, -1.76, -0.81],
      [side * 1.86, -2.6, -0.91]
    ], [0.12, 0.135, 0.095, 0.061], {
      segments: 15, sides: 9
    });

    tube(root, brass, [
      [side * 0.11, -0.15, -0.6],
      [side * 1.6, -1.57, -0.82],
      [side * 2.54, -2.24, -0.69]
    ], 0.027, { segments: 8, sides: 6 });
  }

  bakeAssembly(rotor);
  bakeAssembly(root);

  root.userData.extent = 3.3;
  root.userData.target = [0, 0, 0.31];

  return finishPrototype(root, root.name);
}

function buildRefinery(materials, seed, industrial = false) {
  const rng = createRandom(seed);
  const root = group(
    industrial ? 'Exchange • furnace stack' : 'Honeyglass • refinery tower'
  );

  const dark = materials.get('gunmetal');
  const steel = materials.get('steel');
  const brass = materials.get('brass');
  const copper = materials.get('copper');

  const heat = luminous(
    root, industrial ? 0xff3c19 : 0xffb649, industrial ? 3.2 : 1.87
  );

  const cold = luminous(root, 0x76dfff, 1.59);

  const body = loft([
    [-2.91, 0.34, 0.39, 0, 0],
    [-2.61, 0.61, 0.62, 0, 0],
    [-2.33, 0.68, 0.68, 0, 0],
    [-1.75, 0.61, 0.62, 0, 0],
    [-1.41, 0.45, 0.48, 0, 0],
    [-0.71, 0.41, 0.43, 0, 0],
    [0.28, 0.46, 0.48, 0, 0],
    [0.63, 0.68, 0.68, 0, 0],
    [0.89, 0.71, 0.71, 0, 0],
    [1.13, 0.48, 0.51, 0, 0],
    [1.84, 0.43, 0.45, 0, 0],
    [2.07, 0.29, 0.32, 0, 0],
    [2.42, 0.17, 0.19, 0, 0]
  ], {
    radialSegments: 20,
    subdivisions: 2,
    power: 0.66,
    name: 'Refinery • pressure vessel'
  });

  place(root, body, dark);

  for (const [r, y, m] of [
    [0.65, -2.48, copper],
    [0.66, -2.04, steel],
    [0.54, -1.54, brass],
    [0.46, -0.44, steel],
    [0.73, 0.71, brass],
    [0.71, 0.92, steel],
    [0.48, 1.51, copper],
    [0.34, 2.04, steel]
  ]) {
    ring(root, m, r, 0.053, [0, y, 0], {
      plane: 'xz', segments: 34, sides: 7
    });
  }

  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU;
    const cs = Math.cos(a);
    const sn = Math.sin(a);

    const r = rng.range(0.47, 0.58);
    const upper = rng.range(0.96, 1.89);

    tube(root, i % 3 ? steel : brass, [
      [cs * 0.57, -2.3, sn * 0.57],
      [cs * 0.75, -1.96, sn * 0.75],
      [cs * r, -1.08, sn * r],
      [cs * r, 0.29, sn * r],
      [cs * 0.7, 0.66, sn * 0.7],
      [cs * 0.47, upper, sn * 0.47]
    ], [0.054, 0.059, 0.043, 0.043, 0.051, 0.031], {
      sides: 7, segments: 18
    });

    if (i % 2 === 0) {
      tube(root, heat, [
        [cs * 0.481, -1.08, sn * 0.481],
        [cs * 0.481, -0.16, sn * 0.481],
        [cs * 0.497, 0.39, sn * 0.497]
      ], 0.022, { sides: 5, segments: 6 });
    }
  }

  for (const side of [-1, 1]) {
    const out = side * rng.range(1.21, 1.87);
    const y = side < 0 ? 0.65 : -1.69;

    tube(root, steel, [
      [0, y, -0.1],
      [out * 0.74, y, -0.1],
      [out, y + 0.18, -0.12]
    ], [0.12, 0.14, 0.09], {
      sides: 9, segments: 8
    });

    tube(root, brass, [
      [0, y - 0.69, 0],
      [out * 0.86, y, 0]
    ], 0.054, { sides: 7, segments: 3 });

    const tank = loft([
      [-0.88, 0.09, 0.09],
      [-0.79, 0.21, 0.21],
      [-0.57, 0.26, 0.26],
      [0.48, 0.26, 0.26],
      [0.68, 0.19, 0.19],
      [0.79, 0.09, 0.09]
    ], {
      radialSegments: 17,
      subdivisions: 2,
      name: 'Refinery • catch tank'
    });

    place(root, tank, copper, [out, y, -0.12]);

    ring(root, cold, 0.254, 0.023, [out, y + 0.31, -0.12], {
      plane: 'xz', sides: 6, segments: 24
    });
  }

  for (let i = 0; i < 5; i++) {
    const x = rng.range(-0.25, 0.25);
    const z = rng.range(-0.21, 0.21);
    const height = rng.range(2.61, 3.61);

    tube(root, steel, [
      [x, 1.87, z],
      [x, 2.43, z],
      [x + rng.signed() * 0.08, height, z]
    ], [0.048, 0.032, 0.012], {
      sides: 6, segments: 7
    });

    tube(root, heat, [
      [x, height - 0.11, z],
      [x, height, z]
    ], 0.026, { sides: 6, segments: 2 });
  }

  bakeAssembly(root);
  root.userData.extent = 3.9;
  root.userData.target = [0, 0.73, 0.65];

  return finishPrototype(root, root.name);
}

function buildVane(materials, seed) {
  const rng = createRandom(seed);
  const root = group('Exchange • heliostat');

  const dark = materials.get('gunmetal');
  const brass = materials.get('brass');
  const steel = materials.get('steel');
  const enamel = materials.get('enamel');
  const light = luminous(root, 0xff653a, 2.34);

  const rotor = makeRotor(
    root, 'Exchange • solar mirror bank',
    rng.range(0.16, 0.33), 'y'
  );

  for (const side of [-1, 1]) {
    tube(root, dark, [
      [side * 0.19, -3.41, 0],
      [side * 0.19, -1.19, 0],
      [side * 0.19, 1.17, 0],
      [side * 0.19, 3.41, 0]
    ], [0.093, 0.112, 0.112, 0.093], {
      sides: 9, segments: 12
    });

    for (let i = 0; i < 7; i++) {
      const y = -2.48 + i * 0.81;

      const outline = [
        [0.21, -0.29], [1.76, -0.34],
        [2.26, -0.19], [2.46, 0.11],
        [2.13, 0.31], [0.31, 0.34]
      ].map(([x, yy]) => [x * side, yy]);

      const panel = place(rotor, shell(outline, 0.083, {
        rounded: 0.047,
        bevel: 0.016,
        bevelSegments: 2
      }), i % 3 ? steel : enamel, [0, y, 0]);

      panel.rotation.x = 0.19 + i * 0.033;

      tube(rotor, brass, [
        [side * 0.19, y - 0.29, 0.051],
        [side * 1.71, y - 0.32, 0.051],
        [side * 2.27, y - 0.16, 0.051]
      ], 0.028, { sides: 6, segments: 6 });
    }

    tube(root, light, [
      [side * 0.21, -3.31, 0.11],
      [side * 0.21, 3.31, 0.11]
    ], 0.021, { sides: 6, segments: 3 });
  }

  bakeAssembly(rotor);
  bakeAssembly(root);

  root.userData.extent = 4.3;
  return finishPrototype(root, root.name);
}

function makeWreck(materials, rng, index) {
  const root = group(`Route • wreck ${index + 1}`);
  const dark = materials.get('gunmetal');
  const steel = materials.get('steel');
  const enamel = materials.get('enamel');
  const brass = materials.get('brass');
  const copper = materials.get('copper');

  const lamp = luminous(
    root, index === 1 ? 0x70e5ff : 0xff8c3d, 1.47
  );

  const length = rng.range(1.64, 2.41);
  const radius = rng.range(0.29, 0.52);

  const hull = loft([
    [-length, 0.021, 0.026],
    [-length * 0.91, radius * 0.35, radius * 0.32],
    [-length * 0.71, radius * 0.71, radius * 0.72],
    [-length * 0.44, radius, radius * 0.93],
    [-length * 0.19, radius * 1.08, radius],
    [0, radius * 0.99, radius * 0.93],
    [length * 0.17, radius * 0.9, radius * 0.91],
    [length * 0.21, radius * 0.82, radius * 0.86]
  ], {
    radialSegments: 28,
    subdivisions: 2,
    caps: false,
    power: 0.72,
    name: 'Wreck • torn pressure hull',
    deform(p, u, v) {
      if (v > 0.76) {
        p.y += Math.sin(u * TAU * 7 + index) *
          smooth(0.76, 1, v) * 0.18;
      }
    }
  });

  hull.rotateZ(-Math.PI / 2);
  place(root, hull, index % 2 ? steel : enamel);

  for (const x of [-0.93, -0.54, -0.17, 0.13]) {
    const r = radius * (x < -0.7 ? 0.89 : 1.03);

    ring(root, dark, r, 0.036, [x, 0, 0], {
      plane: 'yz', segments: 28, sides: 7
    });
  }

  const gap = rng.range(0.32, 0.83);

  const tail = group('Wreck • separated engine room', root);
  tail.position.set(gap, -0.13, -0.06);
  tail.rotation.set(
    rng.signed() * 0.19,
    rng.signed() * 0.31,
    rng.signed() * 0.35
  );

  turned(tail, dark, [
    [0, 0.12], [radius * 0.81, 0.12],
    [radius * 0.95, 0.18], [radius, 0.49],
    [radius * 0.91, 0.79], [radius * 0.74, 0.91],
    [radius * 0.43, 1.12], [0, 1.12]
  ], [0, 0, 0], {
    axis: 'x',
    segments: 26,
    name: 'Wreck • engine block'
  });

  for (const side of [-1, 1]) {
    const wing = [
      [-0.41, side * 0.16],
      [-0.11, side * 0.58],
      [0.71, side * 1.21],
      [0.95, side * 1.14],
      [0.76, side * 0.61],
      [0.19, side * 0.19]
    ];

    const object = place(root, shell(wing, 0.083, {
      bevel: 0.013,
      rounded: 0.031,
      bevelSegments: 2,
      name: 'Wreck • fractured stabilizer'
    }), side < 0 ? dark : steel, [-0.23, 0, -0.081]);

    object.rotation.x = side * rng.range(0.12, 0.69);

    tube(tail, brass, [
      [0.23, side * 0.21, 0.16],
      [0.56, side * 0.31, 0.19],
      [0.99, side * 0.21, 0.11]
    ], 0.036, { sides: 7, segments: 7 });
  }

  for (let i = 0; i < 11; i++) {
    const a = rng.angle();
    const r = rng.range(0.15, radius);

    const y = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const end = rng.range(0.36, gap + 0.28);

    tube(root, i % 2 ? copper : steel, [
      [0.09, y, z],
      [0.27, y * 1.07, z],
      [end * 0.81, y + rng.signed() * 0.13, z + rng.signed() * 0.09],
      [end, y + rng.signed() * 0.21, z + rng.signed() * 0.17]
    ], [0.024, 0.024, 0.016, 0.009], {
      segments: 10,
      sides: 6,
      name: 'Wreck • exposed conduit'
    });
  }

  for (let i = 0; i < 9; i++) {
    const x = -1.13 + i * 0.111;
    const y = radius * 0.47;
    const z = radius * 0.81;

    if (i === 4 || i === 7) continue;

    tube(root, lamp, [
      [x, y, z], [x + 0.056, y, z + 0.001]
    ], 0.014, { sides: 6, segments: 2 });
  }

  if (index === 1) {
    const frost = mineralMaterial(root, 'frost');

    for (let i = 0; i < 19; i++) {
      const x = rng.range(-1.31, 0.96);

      const shard = place(root, crystalGeometry(
        rng.fork(`frost:${i}`),
        rng.range(0.14, 0.81),
        rng.range(0.031, 0.128)
      ), frost, [x, rng.range(-0.18, 0.32), rng.range(-0.21, 0.21)]);

      shard.rotation.z = rng.range(-0.88, 0.47);
      shard.rotation.x = rng.signed() * 0.61;
    }
  }

  bakeAssembly(root);

  root.userData.extent = 2.8;
  root.userData.target = [0.23, 0.04, 0.09];

  return finishPrototype(root, root.name);
}

export function buildWreckVariants(materials, seed = 0x1a7e51) {
  const rng = createRandom(seed);

  const variants = Array.from({ length: 3 }, (_, index) =>
    makeWreck(materials, rng.fork(`wreck:${index}`), index)
  );

  variants.derelict = variants[0];
  variants.frozen = variants[1];
  variants.freighter = variants[2];

  return variants;
}

function chooseKind(rng, id, band) {
  const recipe = STAGE_RECIPES[id];
  const roll = rng();
  let total = 0;
  let selected = 'rock';

  for (const [kind, weight] of Object.entries(recipe)) {
    total += weight;

    if (roll <= total) {
      selected = kind;
      break;
    }
  }

  if (band >= 2 && ['arch', 'gate', 'refinery', 'wheel', 'vane'].includes(selected)) {
    selected = id === 1 ? 'rock' : id === 2 ? 'ice' : 'slag';
  }

  if (band === 3 && selected === 'wreck') {
    selected = id === 2 ? 'crystal' : id === 3 ? 'slag' : 'rock';
  }

  return selected;
}

function familyFor(assets, kind, id) {
  if (!assets) return null;

  if (kind === 'crystal' && id === 2) {
    return assets.frost ?? assets.asteroids?.frost;
  }

  const family = assets[kind] ?? assets.asteroids?.[kind];

  if (!family) return null;
  return Array.isArray(family) ? family : [family];
}

function landmarkList(id) {
  if (!LANDMARKS) return [];

  if (Array.isArray(LANDMARKS)) {
    if (Array.isArray(LANDMARKS[id - 1])) return LANDMARKS[id - 1];

    return LANDMARKS.filter(item =>
      item && stageId(item.stage ?? item.stageId ?? id) === id
    );
  }

  const stage = getStage(id);

  const value = LANDMARKS[id] ??
    LANDMARKS[stage.key] ??
    LANDMARKS[stage.name];

  return Array.isArray(value) ? value : [];
}

function landmarkKind(value, id) {
  const key = String(
    value?.kind ?? value?.type ?? value?.asset ?? value?.key ?? ''
  ).toLowerCase();

  if (key.includes('arch') || key.includes('cathedral')) return 'arch';
  if (key.includes('wheel') || key.includes('mine')) return 'wheel';
  if (key.includes('wreck') || key.includes('ship')) return 'wreck';
  if (key.includes('vane') || key.includes('mirror')) return 'vane';
  if (key.includes('rig') || key.includes('tower') ||
    key.includes('refiner')) return 'refinery';
  if (key.includes('gate') || key.includes('collector')) return 'gate';
  if (key.includes('crystal')) return 'crystal';

  return id === 1 ? 'wheel' : id === 2 ? 'arch' : 'gate';
}

// A sector consists exclusively of deterministic placement records. These
// records are cheap to recycle and do not own any GPU resources.
export function createSector(stage, index, seed = DEFAULT_SEED, assets = {}) {
  const id = stageId(stage);
  const data = getStage(id);

  const baseSeed = hash32(
    seed ^ data.seed ^ Math.imul(index | 0, 0x9e3779b9)
  );

  const length = data.sectorLength ?? 29;
  const layers = [];
  const instances = [];
  const landmarks = [];

  for (let bandIndex = 0; bandIndex < BANDS.length; bandIndex++) {
    const band = BANDS[bandIndex];
    const rng = createRandom(hash32(
      baseSeed ^ Math.imul(bandIndex + 1, 0x846ca68b)
    ));

    const layer = [];
    const span = length * band.span;
    const count = Math.max(1, Math.round(
      band.count * (data.density ?? 1) * rng.range(0.82, 1.18)
    ));

    for (let i = 0; i < count; i++) {
      let kind = chooseKind(rng, id, bandIndex);

      const architectural = [
        'arch', 'gate', 'wheel', 'refinery', 'vane'
      ].includes(kind);

      if (architectural && layer.some(item => item.architectural)) {
        kind = id === 1 ? 'rock' : id === 2 ? 'ice' : 'slag';
      }

      const family = familyFor(assets, kind, id);
      const variant = family?.length
        ? Math.floor(rng() * family.length)
        : Math.floor(rng() * 3);

      const large = ['arch', 'gate', 'wheel', 'refinery', 'vane'].includes(kind);
      const sign = rng() < 0.5 ? -1 : 1;

      let scale = rng.range(...band.scale);
      let y = rng.signed() * band.vertical;

      if (large) {
        scale *= kind === 'arch' || kind === 'gate' ? 0.79 : 0.94;
        y *= 0.71;
      }

      if (bandIndex === 2) {
        const safe = 2.45 + scale * (kind === 'wreck' ? 2.15 : 1.17);
        y = sign * rng.range(safe, Math.max(safe + 0.1, band.vertical));
      }

      if (bandIndex === 3) {
        const safe = 3.31 + scale * 1.42;
        y = sign * rng.range(safe, Math.max(safe + 0.1, band.vertical));
      }

      const p = {
        id: `${id}:${index}:${bandIndex}:${i}`,
        index,
        band: bandIndex,
        kind,
        variant,
        prototype: family?.[variant] ?? null,
        x: (i + rng.range(0.1, 0.9)) / count * span,
        y,
        z: rng.range(...band.depth),
        scale,
        scaleY: large ? 1 : rng.range(0.82, 1.19),
        scaleZ: large ? 1 : rng.range(0.81, 1.16),

        rx: large ? rng.signed() * 0.26 : rng.angle(),
        ry: large ? rng.range(-0.73, 0.73) : rng.angle(),
        rz: large ? rng.signed() * 0.34 : rng.angle(),

        spinX: large ? 0 : rng.signed() * 0.19,
        spinY: large ? rng.signed() * 0.015 : rng.signed() * 0.21,
        spinZ: large ? 0 : rng.signed() * 0.31,

        bob: rng.range(0.018, 0.21),
        phase: rng.angle(),
        architectural: large,
        landmark: large && bandIndex < 2,
        tint: rng.range(0.76, 1.12),
        visible: true
      };

      layer.push(p);
      instances.push(p);
      if (p.landmark) landmarks.push(p);
    }

    layers.push(layer);
  }

  return {
    id: `${id}:${index}`,
    stage: id,
    index,
    seed: baseSeed,
    length,
    layers,
    instances,
    landmarks,
    start: index * length,
    end: (index + 1) * length
  };
}

function makeAssetLibrary(materials, seed) {
  const rng = createRandom(seed);

  const asteroids = buildAsteroidVariants(
    materials, rng.fork('minerals').seed
  );

  const wreck = buildWreckVariants(
    materials, rng.fork('wreckage').seed
  );

  const wheel = buildMiningWheel(
    materials, rng.fork('prospector').seed
  );

  const arch = buildIceArch(
    materials, rng.fork('cathedral').seed
  );

  const gate = buildCollectorGate(
    materials, rng.fork('exchange').seed
  );

  const refinery = buildRefinery(
    materials, rng.fork('refinery').seed, false
  );

  const furnace = buildRefinery(
    materials, rng.fork('furnace').seed, true
  );

  const vane = buildVane(materials, rng.fork('mirror').seed);

  const all = [
    ...asteroids,
    ...wreck,
    wheel,
    arch,
    gate,
    refinery,
    furnace,
    vane
  ];

  return {
    asteroids,
    rock: asteroids.rock,
    ice: asteroids.ice,
    slag: asteroids.slag,
    crystal: asteroids.crystal,
    frost: asteroids.frost,
    wreck,
    wheel: [wheel],
    arch: [arch],
    gate: [gate],
    refinery: [refinery, furnace],
    vane: [vane],
    all
  };
}

function makeInstanceBatches(root, assets) {
  const prototypes = new Map();
  const batches = [];

  for (const prototype of assets.all) {
    const parts = [];

    prototype.updateMatrixWorld(true);

    const inverse = new M4().copy(prototype.matrixWorld).invert();

    prototype.traverse(object => {
      if (!object.isMesh || !object.geometry) return;

      let rotor = null;
      let node = object;

      while (node && node !== prototype) {
        if (node.userData.rotor) {
          rotor = node;
          break;
        }

        node = node.parent;
      }

      const base = new M4().multiplyMatrices(
        inverse, object.matrixWorld
      );

      const capacity = prototype.userData.extent ? 28 : 112;

      const instances = new THREE.InstancedMesh(
        object.geometry, object.material, capacity
      );

      instances.name = `${prototype.name} • streamed instances`;
      instances.count = 0;
      instances.visible = false;
      instances.castShadow = false;
      instances.receiveShadow = false;
      instances.frustumCulled = false;

      instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(instances);

      const part = {
        instances,
        capacity,
        base,
        rotor: rotor?.userData.rotor ?? null,
        count: 0
      };

      batches.push(part);
      parts.push(part);
    });

    prototypes.set(prototype, parts);
  }

  const rotate = new M4();
  const local = new M4();
  const world = new M4();
  const tint = new C();

  function begin() {
    for (const batch of batches) batch.count = 0;
  }

  function write(prototype, matrix, time, phase, brightness) {
    const parts = prototypes.get(prototype);
    if (!parts) return;

    for (const part of parts) {
      if (part.count >= part.capacity) continue;

      if (part.rotor) {
        const rotor = part.rotor;
        const angle = time * rotor.speed + phase + rotor.phase;

        if (rotor.axis === 'x') rotate.makeRotationX(angle);
        else if (rotor.axis === 'y') rotate.makeRotationY(angle);
        else rotate.makeRotationZ(angle);

        local.multiplyMatrices(rotate, part.base);
        world.multiplyMatrices(matrix, local);
      } else {
        world.multiplyMatrices(matrix, part.base);
      }

      const index = part.count++;

      part.instances.setMatrixAt(index, world);
      tint.setRGB(brightness, brightness, brightness);
      part.instances.setColorAt(index, tint);
    }
  }

  function end() {
    for (const part of batches) {
      const object = part.instances;

      object.count = part.count;
      object.visible = part.count > 0;

      if (!part.count) continue;

      object.instanceMatrix.needsUpdate = true;

      if (object.instanceColor) {
        object.instanceColor.needsUpdate = true;
      }
    }
  }

  function dispose() {
    for (const part of batches) {
      part.instances.removeFromParent();
      part.instances.dispose();
    }

    prototypes.clear();
    batches.length = 0;
  }

  return { begin, write, end, dispose, batches, prototypes };
}

const MOTE_VERTEX = `
  attribute float moteSeed;
  attribute float moteSize;
  attribute vec3 moteTint;

  uniform float uTravel;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uStrength;

  varying vec3 vColor;
  varying float vOpacity;
  varying float vStretch;

  void main() {
    vec3 p = position;

    float rate = 0.41 + moteSeed * 0.57;
    p.x = mod(p.x - uTravel * rate + 40.0, 80.0) - 40.0;

    p.y += sin(uTime * 0.43 + moteSeed * 47.0) * 0.11;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float depth = max(0.1, -mv.z);

    float nearFade = smoothstep(1.6, 4.2, depth);
    float edge = 1.0 - smoothstep(31.0, 40.0, abs(p.x));

    vColor = moteTint * (0.71 + moteSeed * 0.72);
    vOpacity = edge * nearFade * uStrength;
    vStretch = uSpeed;

    gl_PointSize = clamp(
      moteSize * 16.0 / depth * (1.0 + uSpeed * 2.8),
      0.8, 18.0
    );

    gl_Position = projectionMatrix * mv;
  }
`;

const MOTE_FRAGMENT = `
  varying vec3 vColor;
  varying float vOpacity;
  varying float vStretch;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;

    p.y *= 1.0 + vStretch * 3.6;

    float r = dot(p, p);
    if (r >= 1.0) discard;

    float core = exp(-r * 5.1);
    float halo = exp(-r * 1.9) * 0.19;

    gl_FragColor = vec4(
      vColor * (core + halo) * vOpacity,
      1.0
    );
  }
`;

function makeMotes(seed, count = 1870) {
  const rng = createRandom(seed);
  const geometry = new THREE.BufferGeometry();

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);

  const palette = [
    new C(0xffc67b),
    new C(0x9ddfff),
    new C(0xffe7cb),
    new C(0x9c9fff)
  ];

  for (let i = 0; i < count; i++) {
    const c = rng.pick(palette);
    const z = -Math.pow(rng(), 1.41) * 42 - 1.9;

    positions[i * 3] = rng.range(-40, 40);
    positions[i * 3 + 1] = rng.range(-17, 17);
    positions[i * 3 + 2] = z;

    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;

    sizes[i] = rng.range(0.61, 2.33);
    phases[i] = rng();
  }

  geometry.setAttribute(
    'position', new THREE.BufferAttribute(positions, 3)
  );

  geometry.setAttribute(
    'moteTint', new THREE.BufferAttribute(colors, 3)
  );

  geometry.setAttribute(
    'moteSize', new THREE.BufferAttribute(sizes, 1)
  );

  geometry.setAttribute(
    'moteSeed', new THREE.BufferAttribute(phases, 1)
  );

  const material = new THREE.ShaderMaterial({
    name: 'Route • high-velocity mineral dust',
    uniforms: {
      uTravel: { value: 0 },
      uTime: { value: 0 },
      uSpeed: { value: 0 },
      uStrength: { value: 0.31 }
    },
    vertexShader: MOTE_VERTEX,
    fragmentShader: MOTE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false
  });

  const object = new THREE.Points(geometry, material);
  object.name = 'Route • interleaved dust sheets';
  object.frustumCulled = false;
  object.renderOrder = -7;

  return object;
}

function makeAuthoredLandmarks(id, assets, seed) {
  const rng = createRandom(hash32(seed ^ Math.imul(id, 0x65ab711)));
  const authored = landmarkList(id);

  const fallback = id === 1
    ? [
        { progress: 0.11, kind: 'wheel', y: 4.7, z: -20, scale: 2.1 },
        { progress: 0.39, kind: 'refinery', y: -3.2, z: -19, scale: 1.7 },
        { progress: 0.68, kind: 'wreck', y: 4.3, z: -15, scale: 1.9 },
        { progress: 0.88, kind: 'wheel', y: -4.5, z: -22, scale: 2.5 }
      ]
    : id === 2
      ? [
          { progress: 0.08, kind: 'arch', y: 0.1, z: -24, scale: 2.2 },
          { progress: 0.29, kind: 'wreck', y: -3.8, z: -14, scale: 2.2 },
          { progress: 0.51, kind: 'arch', y: -0.8, z: -19, scale: 1.8 },
          { progress: 0.77, kind: 'arch', y: 0.3, z: -29, scale: 2.81 },
          { progress: 0.93, kind: 'wreck', y: 3.6, z: -13, scale: 1.8 }
        ]
      : [
          { progress: 0.08, kind: 'gate', y: 0, z: -30, scale: 2.2 },
          { progress: 0.26, kind: 'vane', y: 3.5, z: -16, scale: 2 },
          { progress: 0.48, kind: 'refinery', y: -5.7, z: -16, scale: 2.3 },
          { progress: 0.72, kind: 'gate', y: 1.1, z: -24, scale: 2.1 },
          { progress: 0.91, kind: 'vane', y: -2.9, z: -18, scale: 1.8 }
        ];

  const source = authored.length ? authored : fallback;
  const data = getStage(id);

  return source.map((item, i) => {
    const kind = landmarkKind(item, id);
    const family = familyFor(assets, kind, id);

    const explicit = item.progress ?? item.at ?? item.t ??
      item.time ?? item.start ?? (i + 0.5) / source.length;

    let progress = Number.isFinite(explicit)
      ? explicit : (i + 0.5) / source.length;

    if (progress > 1) {
      progress /= data.directorDuration ?? data.duration ?? 14;
    }

    let variant = Math.floor(rng() * (family?.length ?? 1));

    if (kind === 'wreck' && id === 2) variant = 1;
    if (kind === 'refinery') variant = id === 3 ? 1 : 0;

    return {
      id: item.id ?? `${id}:landmark:${i}`,
      kind,
      stage: id,
      progress: saturate(progress),
      prototype: family?.[variant] ?? family?.[0],
      offset: item.x ?? item.position?.[0] ?? 0,
      y: item.y ?? item.position?.[1] ?? rng.signed() * 3.9,
      z: item.z ?? item.position?.[2] ?? rng.range(-31, -16),
      scale: typeof item.scale === 'number'
        ? item.scale : rng.range(1.49, 2.47),
      rx: item.rx ?? rng.signed() * 0.14,
      ry: item.ry ?? rng.signed() * 0.41,
      rz: item.rz ?? item.tilt ?? rng.signed() * 0.27,
      phase: rng.angle(),
      position: new V3(),
      target: new V3(),
      matrix: new M4(),
      visible: false,
      authored: true
    };
  });
}

export function createRoute(scene, materials, options = {}) {
  if (!scene?.isObject3D) {
    throw new TypeError('createRoute requires a Three.js scene.');
  }

  if (!materials?.get) {
    throw new TypeError('createRoute requires the material library.');
  }

  let seed = options.seed ?? GAME.seed ?? DEFAULT_SEED;
  let stage = stageId(options.stage ?? 1);
  let data = getStage(stage);
  let quality = qualityLevel(options.quality);

  let progress = 0;
  let time = 0;
  let travel = 0;
  let speed = 0;
  let disposed = false;
  let initialized = false;
  let lastInputDistance = null;

  const root = group('Nine More Minutes • streaming flight corridor', scene);
  const structures = group('Route • recycled sector population', root);

  const assets = options.assets ?? makeAssetLibrary(materials, seed);
  const batches = makeInstanceBatches(structures, assets);

  const motes = makeMotes(
    hash32(seed ^ 0x65711),
    options.moteCount ?? 1870
  );

  root.add(motes);

  const cache = new Map();
  const needed = new Set();
  const targets = [];

  const authored = new Map();

  for (const s of STAGES) {
    authored.set(s.id, makeAuthoredLandmarks(s.id, assets, seed));
  }

  const position = new V3();
  const scale = new V3();
  const rotation = new THREE.Euler();
  const quaternion = new Q();
  const matrix = new M4();
  const targetPoint = new V3();

  const lastOrigin = new V3();

  const epilogueRng = createRandom(hash32(seed ^ 0x992201));

  const epilogue = Array.from({ length: 15 }, (_, i) => ({
    prototype: i < 4
      ? assets.wreck[i % assets.wreck.length]
      : assets.slag[i % assets.slag.length],
    x: epilogueRng.range(-12, 14),
    y: epilogueRng.range(-5.8, 6.7),
    z: epilogueRng.range(-25, -7),
    scale: i < 4 ? epilogueRng.range(0.49, 1.17) :
      epilogueRng.range(0.08, 0.39),
    phase: epilogueRng.angle(),
    spin: epilogueRng.signed() * 0.53
  }));

  function getSector(index) {
    const key = `${stage}:${index}`;
    needed.add(key);

    let sector = cache.get(key);

    if (!sector) {
      sector = createSector(stage, index, seed, assets);
      cache.set(key, sector);
    }

    return sector;
  }

  function setStage(value, nextProgress = 0) {
    const id = stageId(value);

    if (id !== stage) {
      stage = id;
      data = getStage(stage);

      cache.clear();
      needed.clear();
      targets.length = 0;

      travel = 0;
      lastInputDistance = null;
    }

    const amount = typeof nextProgress === 'number'
      ? nextProgress
      : nextProgress?.progress ?? nextProgress?.stageProgress ?? progress;

    progress = saturate(Number.isFinite(amount) ? amount : 0);
  }

  function setQuality(value) {
    quality = qualityLevel(value);

    const fraction = [0.37, 0.69, 1][quality];

    motes.geometry.setDrawRange(
      0,
      Math.floor(motes.geometry.attributes.position.count * fraction)
    );
  }

  function reset(nextSeed = seed) {
    if (disposed) return;

    seed = nextSeed ?? DEFAULT_SEED;
    cache.clear();
    needed.clear();
    targets.length = 0;

    time = 0;
    travel = 0;
    progress = 0;
    speed = 0;
    lastInputDistance = null;
    initialized = false;

    for (const s of STAGES) {
      authored.set(s.id, makeAuthoredLandmarks(s.id, assets, seed));
    }

    root.position.set(0, 0, 0);
    lastOrigin.set(0, 0, 0);

    batches.begin();
    batches.end();

    motes.material.uniforms.uTravel.value = 0;
  }

  function emitPlacement(item, x, appearance, boss) {
    if (!item.prototype) return;

    const large = item.architectural;

    const y = item.y +
      Math.sin(time * 0.39 + item.phase) * item.bob;

    const z = item.z;

    if (item.band === 3 && Math.abs(y) < 3.19) return;
    if (boss && item.band === 3) return;

    const fadeRange = item.band === 0 ? 92 :
      item.band === 1 ? 64 :
        item.band === 2 ? 39 : 27;

    const fade = 1 - smooth(fadeRange * 0.76, fadeRange, Math.abs(x));

    if (fade <= 0.001) return;

    const k = item.scale * (0.28 + fade * 0.72);

    position.set(x, y, z);

    rotation.set(
      item.rx + time * item.spinX,
      item.ry + time * item.spinY,
      item.rz + time * item.spinZ,
      'YXZ'
    );

    quaternion.setFromEuler(rotation);

    scale.set(
      k,
      k * item.scaleY,
      k * item.scaleZ
    );

    matrix.compose(position, quaternion, scale);

    let prototype = item.prototype;

    if (item.kind === 'refinery') {
      prototype = assets.refinery[stage === 3 ? 1 : 0];
    }

    const brightness = item.tint * appearance *
      (large ? 0.94 : 1) *
      (boss ? item.band < 2 ? 0.67 : 0.76 : 1);

    batches.write(
      prototype, matrix, time, item.phase, brightness
    );

    if (item.landmark && Math.abs(x) < 28) {
      const local = prototype.userData.target ?? [0, 0, 0];

      targetPoint.fromArray(local).applyMatrix4(matrix);

      targets.push({
        id: item.id,
        type: item.kind,
        kind: item.kind,
        stage,
        position: position.clone().add(root.position),
        target: targetPoint.clone().add(root.position),
        scale: k,
        band: item.band,
        authored: false
      });
    }
  }

  function renderSectors(appearance, boss) {
    const length = data.sectorLength ?? 29;

    for (let bandIndex = 0; bandIndex < BANDS.length; bandIndex++) {
      const band = BANDS[bandIndex];

      if (quality === 0 && bandIndex === 3) continue;

      const span = length * band.span;
      const distance = travel * band.speed;

      const center = Math.floor(distance / span);

      const range = bandIndex === 0 ? 2 :
        bandIndex === 1 ? 2 : 1;

      for (let i = center - range; i <= center + range; i++) {
        const sector = getSector(i);
        const origin = i * span - distance;
        const layer = sector.layers[bandIndex];

        const fraction = [0.44, 0.72, 1][quality];
        const count = Math.ceil(layer.length * fraction);

        for (let j = 0; j < count; j++) {
          const item = layer[j];
          const x = origin + item.x;

          emitPlacement(item, x, appearance, boss);
        }
      }
    }
  }

  function renderAuthored(appearance, boss) {
    const list = authored.get(stage);
    if (!list) return;

    const length = Math.max(
      182,
      (data.speed ?? 79) * (data.directorDuration ?? 14) * 0.39
    );

    for (const item of list) {
      const x = (item.progress - progress) * length + item.offset;
      const fade = 1 - smooth(41, 67, Math.abs(x));

      item.visible = fade > 0.001 && Boolean(item.prototype);

      if (!item.visible) continue;

      const k = item.scale * (0.41 + 0.59 * fade);

      item.position.set(
        x,
        item.y + Math.sin(time * 0.29 + item.phase) * 0.23,
        Math.min(-6, item.z)
      );

      rotation.set(
        item.rx,
        item.ry + Math.sin(time * 0.17 + item.phase) * 0.036,
        item.rz,
        'YXZ'
      );

      quaternion.setFromEuler(rotation);
      scale.setScalar(k);

      item.matrix.compose(item.position, quaternion, scale);

      batches.write(
        item.prototype, item.matrix, time, item.phase,
        appearance * (boss ? 0.61 : 1.04)
      );

      item.target.fromArray(
        item.prototype.userData.target ?? [0, 0, 0]
      ).applyMatrix4(item.matrix);

      targets.push({
        id: item.id,
        type: item.kind,
        kind: item.kind,
        stage,
        position: item.position.clone().add(root.position),
        target: item.target.clone().add(root.position),
        scale: k,
        band: 1,
        authored: true
      });
    }
  }

  function renderEpilogue() {
    for (const item of epilogue) {
      position.set(
        item.x + Math.sin(time * 0.23 + item.phase) * 0.7,
        item.y + Math.cos(time * 0.21 + item.phase) * 0.52,
        item.z
      );

      rotation.set(
        item.phase + time * item.spin * 0.35,
        item.phase * 0.6 + time * item.spin * 0.23,
        item.phase * 1.7 + time * item.spin,
        'YXZ'
      );

      quaternion.setFromEuler(rotation);
      scale.setScalar(item.scale);
      matrix.compose(position, quaternion, scale);

      batches.write(item.prototype, matrix, time, item.phase, 0.84);
    }
  }

  function update(frame = {}, cameraState = {}) {
    if (disposed) return;

    const presentation = frame.presentation ?? frame;
    const requested = frame.stage?.id ?? frame.stage ??
      presentation.stage?.id ?? presentation.stage;

    const nextProgress = frame.stageProgress ??
      presentation.stageProgress ?? frame.environment?.progress;

    if (requested != null) {
      setStage(
        requested,
        nextProgress ?? (stageId(requested) === stage ? progress : 0)
      );
    } else if (Number.isFinite(nextProgress)) {
      progress = saturate(nextProgress);
    }

    const dt = clamp(
      frame.simulationDelta ?? frame.delta ?? frame.dt ??
      frame.frameDelta ?? 1 / 60,
      0, 0.15
    );

    const nextTime = frame.simulationTime ?? frame.time ?? time + dt;

    if (nextTime < time - 0.001) reset(seed);

    time = nextTime;

    const flight = clamp(
      frame.speedNormalized ?? frame.flight ??
      presentation.flight ?? 0,
      0, 2
    );

    const desiredSpeed = (data.speed ?? 79) * flight;

    speed = !initialized || frame.cut
      ? desiredSpeed
      : damp(speed, desiredSpeed, 8.5, dt);

    const inputDistance = frame.travelDistance ??
      frame.routeDistance ?? frame.distance;

    if (Number.isFinite(inputDistance)) {
      if (lastInputDistance != null) {
        const delta = inputDistance - lastInputDistance;

        if (delta >= 0 && delta < 250) travel += delta;
        else if (delta < 0) travel = Math.max(0, inputDistance);
      } else {
        travel = Math.max(0, inputDistance);
      }

      lastInputDistance = inputDistance;
    } else if (!frame.paused) {
      travel += dt * (speed + 0.23);
    }

    const phase = presentation.phase ?? presentation.cue?.phase;
    const epilogueMode = phase === 'epilogue' ||
      presentation.epilogue || presentation.cue?.id === 'epilogue';

    const portrait = Boolean(
      presentation.portrait ||
      presentation.title ||
      presentation.cue?.portrait ||
      phase === 'title'
    );

    const boss = Boolean(
      presentation.boss || presentation.cue?.boss ||
      phase === 'boss'
    );

    const origin = cameraState.flightOrigin ??
      cameraState.worldOrigin ?? frame.flightOrigin;

    if (origin?.isVector3) lastOrigin.copy(origin);
    else if (Array.isArray(origin)) lastOrigin.fromArray(origin);
    else if (origin) {
      lastOrigin.set(origin.x ?? 0, origin.y ?? 0, origin.z ?? 0);
    }

    root.position.copy(lastOrigin);

    needed.clear();
    targets.length = 0;
    batches.begin();

    if (epilogueMode) {
      renderEpilogue();
    } else if (portrait && flight < 0.14) {
      const savedTravel = travel;

      // A few distant pieces give the still portrait scale without putting
      // moving silhouettes between the audience and the performer.
      const sector = getSector(0);

      for (const item of sector.layers[0]) {
        if (item.architectural) continue;

        emitPlacement(
          item,
          item.x - (data.sectorLength ?? 29) * 1.43 -
            Math.sin(time * 0.07) * 0.81,
          0.74,
          false
        );
      }

      travel = savedTravel;
    } else {
      const appearance = lerp(0.76, 1, smooth(0.08, 0.71, flight));

      renderSectors(appearance, boss);
      renderAuthored(appearance, boss);
    }

    batches.end();

    for (const key of cache.keys()) {
      if (!needed.has(key)) cache.delete(key);
    }

    const u = motes.material.uniforms;

    u.uTime.value = time;
    u.uTravel.value = travel;
    u.uSpeed.value = flight;
    u.uStrength.value = portrait
      ? 0.14 : boss ? 0.32 : 0.41 + flight * 0.17;

    motes.visible = quality > 0 || flight > 0.19;

    targets.sort((a, b) =>
      Number(b.authored) - Number(a.authored) ||
      Math.abs(a.position.x - lastOrigin.x) -
      Math.abs(b.position.x - lastOrigin.x)
    );

    initialized = true;
  }

  function getLandmarkTargets() {
    return targets;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    batches.dispose();

    motes.geometry.dispose();
    motes.material.dispose();

    if (!options.assets) {
      const geometries = new Set();
      const owned = new Set();

      for (const prototype of assets.all) {
        disposePrototype(prototype, geometries, owned);
      }

      for (const geometry of geometries) geometry.dispose();
      for (const material of owned) material.dispose();
    }

    cache.clear();
    authored.clear();
    targets.length = 0;

    root.removeFromParent();
    root.clear();
  }

  setQuality(options.quality ?? 2);
  reset(seed);

  return {
    root,
    structures,
    assets,
    motes,
    reset,
    setStage,
    update,
    getLandmarkTargets,
    setQuality,
    dispose,

    get stage() { return stage; },
    get progress() { return progress; },
    get travel() { return travel; },
    get distance() { return travel; },
    get speed() { return speed; },
    get quality() { return quality; },
    get sectorCount() { return cache.size; },

    getMetrics() {
      let draws = 0;
      let instances = 0;

      for (const batch of batches.batches) {
        if (batch.count > 0) {
          draws++;
          instances += batch.count;
        }
      }

      return {
        stage,
        quality,
        travel,
        speed,
        sectors: cache.size,
        landmarks: targets.length,
        draws,
        instances
      };
    }
  };
}