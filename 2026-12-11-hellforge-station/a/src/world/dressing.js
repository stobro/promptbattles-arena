import * as THREE from 'three';
import {
  beveledBox,
  pipeBetween,
  gratingGeometry,
  chainGeometry,
  boneSpireGeometry,
  fleshGeometry,
  mergeStatic,
  setShadowRecursive
} from '../render/geometry.js';
import { RNG, clamp } from '../core/math.js';

const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _quaternion = new THREE.Quaternion();
const _matrix = new THREE.Matrix4();

function material(materials, name) {
  return materials?.get?.(name) || materials?.[name] || materials?.get?.('metal');
}

function transformMesh(mesh, position, rotation, scale) {
  if (position) mesh.position.fromArray(position);
  if (rotation) mesh.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
  if (typeof scale === 'number') mesh.scale.setScalar(scale);
  else if (scale) mesh.scale.fromArray(scale);
  return mesh;
}

function mesh(geometry, mat, position, rotation, scale) {
  const object = new THREE.Mesh(geometry, mat);
  transformMesh(object, position, rotation, scale);
  object.castShadow = true;
  object.receiveShadow = true;
  return object;
}

class StaticBatch {
  constructor(group, materials) {
    this.group = group;
    this.materials = materials;
    this.entries = new Map();
  }

  add(materialName, geometry, position = null, rotation = null, scale = null) {
    if (!this.entries.has(materialName)) this.entries.set(materialName, []);
    this.entries.get(materialName).push({ geometry, position, rotation, scale });
  }

  flush() {
    for (const [name, entries] of this.entries) {
      if (!entries.length) continue;
      const combined = mergeStatic(entries);
      const object = mesh(combined, material(this.materials, name));
      object.name = `dressed_${name}`;
      this.group.add(object);
      for (const entry of entries) entry.geometry.dispose();
    }
    this.entries.clear();
  }
}

function cylinder(radiusTop, radiusBottom, height, segments = 16) {
  return new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, false);
}

function torus(radius, tube, radial = 8, tubular = 32) {
  return new THREE.TorusGeometry(radius, tube, radial, tubular);
}

function addRing(group, materials, radius, tube, y, materialName = 'metal', rotation = null) {
  const ring = mesh(torus(radius, tube), material(materials, materialName), [0, y, 0], rotation || [Math.PI / 2, 0, 0]);
  group.add(ring);
  return ring;
}

function createConsole(materials, seed = 1) {
  const rng = new RNG(seed);
  const group = new THREE.Group();
  group.name = 'control_console';
  const batch = new StaticBatch(group, materials);

  batch.add('paintedMetal', beveledBox(2.5, 0.32, 1.25, 0.09), [0, 0.2, 0]);
  batch.add('blackMetal', beveledBox(2.15, 0.95, 0.85, 0.08), [0, 0.76, 0.08], [-0.15, 0, 0]);
  batch.add('metal', beveledBox(2.65, 0.12, 1.05, 0.035), [0, 1.2, -0.05], [-0.15, 0, 0]);
  batch.add('blackMetal', beveledBox(2.1, 0.82, 0.08, 0.025), [0, 1.48, -0.42], [-0.28, 0, 0]);
  batch.add('emissiveCyan', beveledBox(1.88, 0.61, 0.025, 0.008), [0, 1.48, -0.475], [-0.28, 0, 0]);

  for (let i = 0; i < 9; i++) {
    batch.add(
      i % 4 === 0 ? 'emissiveOrange' : 'emissiveCyan',
      beveledBox(rng.range(0.06, 0.16), 0.035, 0.035, 0.005),
      [-0.82 + (i % 5) * 0.4, 1.22 + Math.floor(i / 5) * 0.12, -0.57]
    );
  }
  for (const x of [-0.91, 0.91]) {
    for (const y of [0.42, 0.97]) {
      batch.add('brass', cylinder(0.04, 0.04, 0.025, 8), [x, y, -0.39], [Math.PI / 2, 0, 0]);
    }
  }
  batch.add('rubber', pipeBetween([-1.05, 0.15, 0.4], [-1.2, 0.05, 1.4], 0.055, 8));
  batch.flush();
  return group;
}

export function createReactor(materials) {
  const group = new THREE.Group();
  group.name = 'reactor_core_assembly';
  const batch = new StaticBatch(group, materials);

  batch.add('concrete', cylinder(3.35, 3.65, 0.65, 32), [0, 0.32, 0]);
  batch.add('blackMetal', cylinder(3.05, 3.25, 0.45, 32), [0, 0.82, 0]);
  batch.add('hotMetal', cylinder(2.75, 2.9, 0.28, 32), [0, 1.15, 0]);
  batch.add('metal', cylinder(2.55, 2.55, 0.22, 32), [0, 8.15, 0]);
  batch.add('blackMetal', cylinder(2.85, 2.55, 0.52, 32), [0, 8.5, 0]);

  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    batch.add('armour', beveledBox(0.38, 6.9, 0.52, 0.055), [x * 2.48, 4.65, z * 2.48], [0, -angle, 0]);
    batch.add('brass', cylinder(0.095, 0.095, 0.22, 8), [x * 2.78, 1.05, z * 2.78]);
    if (i % 2 === 0) {
      batch.add('metal', pipeBetween([x * 2.75, 1.1, z * 2.75], [x * 3.15, 3.3, z * 3.15], 0.13, 10));
      batch.add('metal', pipeBetween([x * 3.15, 3.3, z * 3.15], [x * 2.7, 7.7, z * 2.7], 0.13, 10));
    }
  }

  for (let y = 1.65; y < 7.8; y += 0.68) {
    batch.add('blackMetal', torus(2.05, 0.055, 6, 32), [0, y, 0], [Math.PI / 2, 0, 0]);
  }
  batch.flush();

  const core = mesh(cylinder(1.28, 1.28, 6.7, 32), material(materials, 'reactorCore'), [0, 4.55, 0]);
  core.castShadow = false;
  group.add(core);
  const glass = mesh(cylinder(1.62, 1.62, 6.75, 32), material(materials, 'glass'), [0, 4.55, 0]);
  glass.castShadow = false;
  group.add(glass);

  const rotor = new THREE.Group();
  rotor.position.y = 4.55;
  const rings = [];
  for (let i = 0; i < 3; i++) {
    const ring = mesh(torus(2.15 + i * 0.12, 0.11, 8, 40), material(materials, i === 1 ? 'emissiveCyan' : 'hotMetal'));
    ring.rotation.set(i === 0 ? Math.PI / 2 : 0.35 + i, i * 0.8, i === 2 ? Math.PI / 2 : 0);
    rotor.add(ring);
    rings.push(ring);
  }
  group.add(rotor);

  const crown = new THREE.Group();
  crown.position.y = 8.78;
  for (let i = 0; i < 6; i++) {
    const vane = mesh(beveledBox(0.25, 0.12, 2.1, 0.03), material(materials, 'metal'), [0, 0, -1.1]);
    vane.rotation.y = (i / 6) * Math.PI * 2;
    crown.add(vane);
  }
  group.add(crown);

  group.userData.update = (dt, time) => {
    rotor.rotation.y = time * 0.34;
    rings[0].rotation.z = time * 0.42;
    rings[1].rotation.y = time * -0.51;
    rings[2].rotation.x = time * 0.37;
    crown.rotation.y = time * 1.8;
    const pulse = 1 + Math.sin(time * 3.4) * 0.025;
    core.scale.set(pulse, 1, pulse);
  };
  return group;
}

export function createFoundryPump(materials) {
  const group = new THREE.Group();
  group.name = 'foundry_pressure_pump';
  const batch = new StaticBatch(group, materials);

  batch.add('concrete', beveledBox(5.1, 0.55, 5.6, 0.12), [0, 0.28, 0]);
  batch.add('hotMetal', beveledBox(3.8, 2.3, 3.5, 0.2), [0, 1.75, 0.25]);
  batch.add('blackMetal', cylinder(1.35, 1.35, 3.8, 24), [0, 3.15, 0.2], [0, 0, Math.PI / 2]);
  batch.add('metal', cylinder(1.52, 1.52, 0.24, 24), [-1.95, 3.15, 0.2], [0, 0, Math.PI / 2]);
  batch.add('metal', cylinder(1.52, 1.52, 0.24, 24), [1.95, 3.15, 0.2], [0, 0, Math.PI / 2]);
  batch.add('hotMetal', pipeBetween([-1.45, 2.4, -1.5], [-1.45, 4.5, -1.5], 0.32, 14));
  batch.add('hotMetal', pipeBetween([-1.45, 4.5, -1.5], [1.45, 4.5, -1.5], 0.32, 14));
  batch.add('hotMetal', pipeBetween([1.45, 4.5, -1.5], [1.45, 2.4, -1.5], 0.32, 14));

  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    batch.add('brass', cylinder(0.07, 0.07, 0.14, 8), [-2.1, 3.15 + Math.sin(angle) * 1.15, 0.2 + Math.cos(angle) * 1.15], [0, 0, Math.PI / 2]);
  }
  batch.flush();

  const wheel = new THREE.Group();
  wheel.position.set(0, 2.15, -1.72);
  const rim = mesh(torus(1.05, 0.12, 8, 32), material(materials, 'metal'));
  wheel.add(rim);
  for (let i = 0; i < 6; i++) {
    const spoke = mesh(beveledBox(0.1, 1.9, 0.1, 0.025), material(materials, 'brass'));
    spoke.rotation.z = (i / 6) * Math.PI;
    wheel.add(spoke);
  }
  group.add(wheel);

  const piston = mesh(cylinder(0.22, 0.22, 2.3, 12), material(materials, 'brass'), [0, 3.15, 2.05], [Math.PI / 2, 0, 0]);
  group.add(piston);
  const warning = mesh(beveledBox(1.25, 0.18, 0.08, 0.02), material(materials, 'emissiveOrange'), [0, 4.08, -1.55]);
  warning.castShadow = false;
  group.add(warning);

  group.userData.update = (dt, time) => {
    wheel.rotation.z = -time * 2.6;
    piston.position.z = 2.05 + Math.sin(time * 5.2) * 0.52;
    warning.scale.x = 0.88 + Math.pow(0.5 + 0.5 * Math.sin(time * 5.2), 4) * 0.12;
  };
  return group;
}

export function createBoneCluster(seed, materials) {
  const rng = new RNG(seed);
  const group = new THREE.Group();
  group.name = 'bone_spire_cluster';
  const batch = new StaticBatch(group, materials);
  const count = rng.int(5, 9);

  for (let i = 0; i < count; i++) {
    const height = rng.range(1.3, 5.8);
    const angle = rng.range(0, Math.PI * 2);
    const distance = rng.range(0, 1.45);
    batch.add(
      i % 4 === 0 ? 'skullBone' : 'bone',
      boneSpireGeometry(height, seed + i * 37),
      [Math.cos(angle) * distance, -0.08, Math.sin(angle) * distance],
      [rng.range(-0.22, 0.22), rng.range(0, Math.PI * 2), rng.range(-0.2, 0.2)],
      rng.range(0.7, 1.25)
    );
  }
  for (let i = 0; i < 10; i++) {
    batch.add(
      'scorched',
      new THREE.DodecahedronGeometry(rng.range(0.16, 0.48), 0),
      [rng.range(-1.7, 1.7), rng.range(0, 0.15), rng.range(-1.7, 1.7)],
      [rng.next(), rng.next(), rng.next()],
      [1, rng.range(0.45, 0.9), 1]
    );
  }
  batch.flush();
  return group;
}

export function createFleshGrowth(seed, materials) {
  const rng = new RNG(seed);
  const group = new THREE.Group();
  group.name = 'pulsing_flesh_growth';
  const lumps = [];

  for (let i = 0; i < 8; i++) {
    const radius = rng.range(0.35, 1.15);
    const lump = mesh(
      fleshGeometry(radius, seed + i * 13),
      material(materials, i % 3 === 0 ? 'demonHide' : 'flesh'),
      [rng.range(-1.15, 1.15), rng.range(-0.8, 0.9), rng.range(-0.65, 0.65)],
      [rng.next(), rng.next(), rng.next()]
    );
    lump.userData.baseScale = lump.scale.clone();
    lump.userData.phase = rng.range(0, Math.PI * 2);
    group.add(lump);
    lumps.push(lump);
  }

  const batch = new StaticBatch(group, materials);
  for (let i = 0; i < 9; i++) {
    const angle = rng.range(0, Math.PI * 2);
    const start = [Math.cos(angle) * 0.45, Math.sin(angle) * 0.45, 0.25];
    const end = [Math.cos(angle) * rng.range(1.2, 2.4), Math.sin(angle) * rng.range(1.2, 2.4), rng.range(-0.2, 0.4)];
    batch.add(i % 3 === 0 ? 'emissiveRed' : 'demonFlesh', pipeBetween(start, end, rng.range(0.025, 0.07), 7));
  }
  for (let i = 0; i < 6; i++) {
    batch.add('bone', boneSpireGeometry(rng.range(0.4, 1.1), seed + 200 + i), [rng.range(-0.9, 0.9), rng.range(-0.6, 0.7), 0.5], [Math.PI / 2, rng.next(), rng.next()]);
  }
  batch.flush();

  group.userData.update = (dt, time) => {
    for (const lump of lumps) {
      const pulse = 1 + Math.pow(0.5 + 0.5 * Math.sin(time * 2.15 + lump.userData.phase), 5) * 0.055;
      lump.scale.copy(lump.userData.baseScale).multiplyScalar(pulse);
    }
  };
  return group;
}

function createHangingChains(spec, materials, rng) {
  const group = new THREE.Group();
  const count = spec.count || 6;
  const spread = spec.spread || 20;
  for (let i = 0; i < count; i++) {
    const length = rng.range(5, 13);
    const chain = mesh(
      chainGeometry(length, Math.floor(length * 3.2)),
      material(materials, 'blackMetal'),
      [rng.range(-spread * 0.5, spread * 0.5), 0, rng.range(-4, 4)]
    );
    chain.userData.phase = rng.range(0, 10);
    group.add(chain);
  }
  group.userData.update = (dt, time) => {
    for (const chain of group.children) {
      chain.rotation.z = Math.sin(time * 0.55 + chain.userData.phase) * 0.025;
      chain.rotation.x = Math.cos(time * 0.43 + chain.userData.phase) * 0.018;
    }
  };
  return group;
}

function addArchitectureDressing(group, data, materials, rng, emitters) {
  const bounds = data.bounds;
  if (!bounds) return;
  const [minX, minY, minZ] = bounds.min;
  const [maxX, , maxZ] = bounds.max;
  const ceiling = bounds.ceilingY ?? maxY(bounds);
  const batch = new StaticBatch(group, materials);
  const closed = !data.openSky;

  for (const side of [-1, 1]) {
    const x = side < 0 ? minX + 0.22 : maxX - 0.22;
    const length = maxZ - minZ - 3;
    const panels = Math.max(2, Math.floor(length / 5));
    for (let i = 0; i < panels; i++) {
      const z = minZ + 2.5 + (i / Math.max(1, panels - 1)) * length;
      batch.add('blackMetal', beveledBox(0.16, 1.45, 2.15, 0.04), [x, 2.3, z]);
      batch.add(
        data.kind === 'corridor' ? 'panelBlue' : i % 3 === 0 ? 'panelRed' : 'panelOrange',
        beveledBox(0.19, 0.1, 1.75, 0.015),
        [x - side * 0.035, 2.65, z]
      );
      if (i % 2 === 0) {
        batch.add('metal', pipeBetween([x - side * 0.2, 0.35, z - 0.7], [x - side * 0.2, 5.6, z - 0.7], 0.11, 10));
        batch.add('brass', torus(0.18, 0.035, 6, 12), [x - side * 0.2, 1.25, z - 0.7], [0, 0, Math.PI / 2]);
      }
    }

    if (data.features?.includes('steamPipes') || data.kind !== 'corridor') {
      const pipeX = x - side * 0.35;
      batch.add('hotMetal', pipeBetween([pipeX, 4.8, minZ + 1], [pipeX, 4.8, maxZ - 1], 0.16, 12));
      batch.add('metal', pipeBetween([pipeX - side * 0.34, 5.25, minZ + 1], [pipeX - side * 0.34, 5.25, maxZ - 1], 0.09, 10));
    }
  }

  const ventCount = data.kind === 'corridor' ? 3 : 5;
  for (let i = 0; i < ventCount; i++) {
    const x = rng.range(minX + 2, maxX - 2);
    const z = rng.range(minZ + 2, maxZ - 2);
    const grate = gratingGeometry(1.5, 1.1, 0.18);
    batch.add('grating', grate, [x, 0.035, z], [-Math.PI / 2, 0, rng.range(0, Math.PI)]);
    if (i % 2 === 0) {
      emitters.push({
        type: 'steam',
        position: new THREE.Vector3(x, 0.18, z),
        direction: new THREE.Vector3(0, 1, 0),
        rate: rng.range(1.5, 3.5),
        roomId: data.id
      });
    }
  }

  if (closed) {
    for (let z = minZ + 3; z < maxZ - 2; z += 6) {
      batch.add('blackMetal', beveledBox(Math.min(maxX - minX - 2, 7), 0.18, 0.45, 0.04), [0, ceiling - 0.28, z]);
      batch.add(
        data.kind === 'corridor' ? 'emissiveCyan' : 'emissiveOrange',
        beveledBox(Math.min(maxX - minX - 3, 4.5), 0.055, 0.18, 0.015),
        [0, ceiling - 0.39, z]
      );
    }

    for (let cable = 0; cable < 3; cable++) {
      const x = rng.range(minX + 1, maxX - 1);
      const points = [
        new THREE.Vector3(x, ceiling - 0.5, minZ + 1),
        new THREE.Vector3(x + rng.range(-1, 1), ceiling - rng.range(0.8, 1.5), (minZ + maxZ) * 0.5),
        new THREE.Vector3(x + rng.range(-0.5, 0.5), ceiling - 0.5, maxZ - 1)
      ];
      batch.add('rubber', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 24, 0.035 + cable * 0.012, 6, false));
    }
  }

  const rubbleCount = data.kind === 'corridor' ? 12 : 35;
  for (let i = 0; i < rubbleCount; i++) {
    const edge = rng.chance(0.75);
    const x = edge
      ? (rng.chance(0.5) ? rng.range(minX + 0.5, minX + 2.2) : rng.range(maxX - 2.2, maxX - 0.5))
      : rng.range(minX + 1, maxX - 1);
    const z = rng.range(minZ + 1, maxZ - 1);
    const size = rng.range(0.08, data.kind === 'corridor' ? 0.28 : 0.55);
    batch.add(
      data.floorMaterial === 'basalt' ? 'basalt' : 'scorched',
      new THREE.DodecahedronGeometry(size, 0),
      [x, size * 0.35, z],
      [rng.next() * 3, rng.next() * 3, rng.next() * 3],
      [1, rng.range(0.35, 0.85), 1]
    );
  }

  if (data.floorMaterial === 'basalt') {
    for (let i = 0; i < 14; i++) {
      const x = rng.range(minX + 2, maxX - 2);
      const z = rng.range(minZ + 2, maxZ - 2);
      const points = [];
      for (let j = 0; j < 3; j++) {
        points.push(new THREE.Vector3(
          x + j * 0.42 + rng.range(-0.12, 0.12),
          0.018,
          z + rng.range(-0.32, 0.32)
        ));
      }
      // Thin red fissures read as cracks in the basalt rather than floating
      // neon tubes. They remain attached to the floor and retain hot emission.
      batch.add('emissiveRed', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 8, 0.006, 4, false));
    }
  }

  batch.flush();
}

function maxY(bounds) {
  return bounds.max?.[1] || 8;
}

export function dressRoom(room, spec, materials, geometry, rng = new RNG(1)) {
  const group = room?.isObject3D ? room : room?.group || new THREE.Group();
  const data = spec || room?.spec || room?.userData?.spec || {};
  const dynamicProps = [];
  const emitters = [];
  const occluders = [];

  const register = object => {
    if (object.userData.update) {
      dynamicProps.push({
        object,
        type: object.name,
        update: object.userData.update
      });
    }
    group.add(object);
    return object;
  };

  addArchitectureDressing(group, data, materials, rng, emitters);

  const addProp = prop => {
    let object = null;
    if (prop.type === 'reactor') object = createReactor(materials);
    else if (prop.type === 'foundryPump') object = createFoundryPump(materials);
    else if (prop.type === 'boneCluster') object = createBoneCluster(prop.seed || rng.int(1, 9999), materials);
    else if (prop.type === 'fleshGrowth') object = createFleshGrowth(prop.seed || rng.int(1, 9999), materials);
    else if (prop.type === 'hangingChains') object = createHangingChains(prop, materials, rng);
    else if (prop.type === 'console') object = createConsole(materials, rng.int(1, 9999));
    if (!object) return;

    transformMesh(object, prop.position, prop.rotation, prop.scale);
    register(object);
    if (prop.type === 'reactor') {
      occluders.push({ id: 'reactor_dressing', min: [-3.4, 0, -9.4], max: [3.4, 8.9, -2.6] });
      emitters.push({ type: 'reactorSparks', position: new THREE.Vector3(0, 8.8, -6), direction: new THREE.Vector3(0, 1, 0), rate: 2, roomId: data.id });
    } else if (prop.type === 'foundryPump') {
      const p = object.position;
      emitters.push({ type: 'steam', position: new THREE.Vector3(p.x, p.y + 4.6, p.z), direction: new THREE.Vector3(0, 1, 0), rate: 4, roomId: data.id });
    } else if (prop.type === 'fleshGrowth') {
      emitters.push({ type: 'bloodMist', position: object.position.clone(), direction: new THREE.Vector3(0, 0.3, 0), rate: 0.3, roomId: data.id });
    }
  };

  const authored = Array.isArray(data.props) && data.props.length;
  if (authored) {
    for (const prop of data.props) if (!prop.roomId || prop.roomId === data.id) addProp(prop);
  } else {
    if (data.features?.includes('reactor')) addProp({ type: 'reactor', position: [0, 0, -6] });
    if (data.features?.includes('foundryPumps')) {
      addProp({ type: 'foundryPump', position: [-10, 0, -37] });
      addProp({ type: 'foundryPump', position: [10, 0, -55], rotation: [0, Math.PI, 0] });
    }
    if (data.features?.includes('consoles')) {
      addProp({ type: 'console', position: [-10.8, 0, 0], rotation: [0, 0.2, 0] });
      addProp({ type: 'console', position: [10.8, 0, -13], rotation: [0, Math.PI, 0] });
    }
    if (data.features?.includes('boneSpires')) {
      const positions = data.id === 'breach'
        ? [[-18, 0, -104], [19, 0, -69], [-24, 0, -82], [23, 0, -101]]
        : [[-20, 0, -59], [20, 0, -29]];
      positions.forEach((position, i) => addProp({ type: 'boneCluster', position, seed: 51 + i * 17, scale: data.id === 'breach' ? 1.8 : 1.1 }));
    }
    if (data.features?.includes('flesh') || data.features?.includes('hellGrowth')) {
      const growths = data.id === 'breach'
        ? [[25.5, 7, -84], [-25.5, 5, -99]]
        : data.id === 'foundry'
          ? [[-21.2, 4, -53]]
          : [[-17.2, 3.2, -19]];
      growths.forEach((position, i) => addProp({ type: 'fleshGrowth', position, seed: 41 + i * 19, scale: data.id === 'breach' ? 3.2 : 1.8 }));
    }
    if (data.features?.includes('chains')) {
      addProp({ type: 'hangingChains', position: [0, data.bounds.ceilingY - 1, data.id === 'breach' ? -90 : -44], count: data.id === 'breach' ? 9 : 7, spread: data.id === 'breach' ? 40 : 28 });
    }
  }

  setShadowRecursive(group, true, true);
  return { group, dynamicProps, emitters, occluders };
}