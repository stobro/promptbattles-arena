import * as THREE from 'three';

import {
  clamp, smooth, smoother
} from '../core/math.js';

import {
  group, mesh, shell, sweep, loft, ellipticalRing, mergeStatic
} from '../render/forms.js';

import { EVENT } from '../sim/entities.js';

const V3 = THREE.Vector3;

function install(parent, geometry, material, x = 0, y = 0, z = 0) {
  const object = mesh(geometry, material, parent);

  object.position.set(x, y, z);
  object.castShadow = false;
  object.receiveShadow = false;

  return object;
}

function plate(parent, outline, depth, bevel, material, z) {
  return install(parent, shell(outline, depth, {
    rounded: 0.035,
    bevel,
    bevelSegments: 3,
    curveSegments: 6
  }), material, 0, 0, z);
}

function cable(parent, path, radii, material) {
  return install(parent, sweep(path, radii, {
    segments: Math.max(12, path.length * 5),
    sides: 9
  }), material);
}

function mirror(points, side) {
  return points.map(([x, y]) => [x, y * side]);
}

function makeJaw(side, materials, glow, running) {
  const root = group(side > 0
    ? 'Deedholder • northern foreclosure claw'
    : 'Deedholder • southern foreclosure claw');

  const steel = materials.get('steel');
  const enamel = materials.get('enamel');
  const carbon = materials.get('gunmetal');
  const garnet = materials.get('enamelRed');
  const brass = materials.get('brass');
  const copper = materials.get('copper');

  // The central mechanism and both receiver apertures remain unobstructed.
  // The extensions turn the census rings into the engine of a deep hull.
  plate(root, mirror([
    [-0.41, 1.97],
    [0.27, 1.69],
    [1.41, 1.91],
    [1.93, 2.38],
    [1.53, 2.93],
    [0.68, 3.27],
    [-0.91, 3.31],
    [-1.71, 2.98],
    [-2.63, 2.39],
    [-3.27, 1.69],
    [-3.39, 1.42],
    [-2.93, 1.56],
    [-2.31, 1.99],
    [-1.64, 2.23]
  ], side), 0.67, 0.057, carbon, -0.16);

  plate(root, mirror([
    [-0.37, 2.29],
    [0.33, 1.96],
    [1.17, 2.13],
    [1.53, 2.47],
    [1.28, 2.81],
    [0.49, 3.06],
    [-0.78, 3.13],
    [-1.69, 2.79],
    [-2.49, 2.23],
    [-3.07, 1.71],
    [-2.37, 2.04],
    [-1.59, 2.37]
  ], side), 0.263, 0.043, steel, 0.28);

  plate(root, mirror([
    [-0.49, 2.39],
    [0.27, 2.13],
    [1.08, 2.31],
    [1.31, 2.53],
    [0.49, 2.83],
    [-0.71, 2.97],
    [-1.49, 2.69],
    [-2.27, 2.19],
    [-1.53, 2.41]
  ], side), 0.143, 0.027, garnet, 0.489);

  plate(root, mirror([
    [-0.89, 2.73],
    [-1.49, 2.58],
    [-2.24, 2.11],
    [-2.85, 1.67],
    [-3.17, 1.47],
    [-3.29, 1.46],
    [-3.11, 1.77],
    [-2.39, 2.43],
    [-1.61, 2.87]
  ], side), 0.19, 0.024, enamel, 0.39);

  plate(root, mirror([
    [-3.24, 1.46],
    [-2.62, 1.79],
    [-2.15, 2.11],
    [-2.28, 2.14],
    [-2.83, 1.87],
    [-3.13, 1.69]
  ], side), 0.093, 0.011, brass, 0.552);

  cable(root, [
    [-3.23, side * 1.51, 0.617],
    [-2.61, side * 1.91, 0.623],
    [-1.83, side * 2.35, 0.637],
    [-0.97, side * 2.59, 0.639],
    [-0.37, side * 2.51, 0.651]
  ], [0.007, 0.023, 0.029, 0.021, 0.007], glow);

  cable(root, [
    [-2.69, side * 2.11, 0.11],
    [-2.23, side * 2.59, 0.19],
    [-1.24, side * 3.07, 0.24],
    [-0.47, side * 3.19, 0.17],
    [0.57, side * 3.11, 0.13]
  ], [0.033, 0.069, 0.073, 0.057, 0.031], copper);

  // Recessed vents and asymmetric ceramic armor plates.
  for (let i = 0; i < 11; i++) {
    const u = i / 10;
    const x = -1.27 + u * 2.19;
    const y = 2.78 - Math.abs(u - 0.38) * 0.47;

    const vent = plate(root, [
      [-0.043, -0.104],
      [0.039, -0.093],
      [0.057, 0.063],
      [-0.019, 0.123],
      [-0.057, 0.093]
    ], 0.043, 0.007, carbon, 0.59);

    vent.position.x = x;
    vent.position.y = y * side;
    vent.rotation.z = side * 0.37;

    if (i % 2 === 0) {
      cable(root, [
        [x - 0.013, side * (y - 0.057), 0.621],
        [x + 0.009, side * (y + 0.041), 0.621]
      ], 0.012, running);
    }
  }

  for (let i = 0; i < 6; i++) {
    const x = -1.41 + i * 0.47;
    const y = 3.037 - Math.abs(i - 2.1) * 0.114;

    const fin = plate(root, mirror([
      [x - 0.149, y - 0.17],
      [x + 0.149, y - 0.19],
      [x + 0.259, y + 0.19],
      [x + 0.123, y + 0.48 + (i % 3) * 0.097],
      [x - 0.077, y + 0.25]
    ], side), 0.38, 0.026, i % 2 ? carbon : steel, -0.41);

    fin.rotation.y = -0.19;

    cable(root, [
      [x + 0.047, side * (y + 0.13), -0.183],
      [x + 0.121, side * (y + 0.39), -0.183]
    ], 0.014, running);
  }

  mergeStatic(root, {
    minimum: 2,
    disposeOriginals: true,
    pruneEmpty: true
  });

  return root;
}

function makeHull(materials, glow, running) {
  const root = group('Deedholder • stellar impoundment keel');

  const carbon = materials.get('gunmetal');
  const steel = materials.get('steel');
  const brass = materials.get('brassDark');
  const garnet = materials.get('enamelRed');

  for (const side of [-1, 1]) {
    plate(root, mirror([
      [0.23, 0.77],
      [1.12, 0.41],
      [2.13, 0.21],
      [3.56, 0.67],
      [4.73, 1.49],
      [4.89, 1.87],
      [4.11, 2.13],
      [2.59, 2.49],
      [1.31, 2.39],
      [0.79, 1.77]
    ], side), 1.31, 0.09, carbon, -1.14);

    plate(root, mirror([
      [1.13, 0.69],
      [2.37, 0.53],
      [3.67, 1.07],
      [4.51, 1.69],
      [3.67, 1.93],
      [2.27, 2.19],
      [1.57, 1.93]
    ], side), 0.71, 0.063, steel, -0.35);

    plate(root, mirror([
      [1.91, 0.77],
      [2.48, 0.73],
      [3.31, 1.17],
      [3.91, 1.67],
      [3.61, 1.71],
      [2.57, 1.64],
      [1.97, 1.39]
    ], side), 0.257, 0.031, garnet, 0.17);

    cable(root, [
      [1.69, side * 1.67, 0.29],
      [2.39, side * 1.89, 0.23],
      [3.49, side * 1.77, 0.19],
      [4.37, side * 1.63, 0.13]
    ], [0.017, 0.041, 0.037, 0.007], glow);

    for (let i = 0; i < 5; i++) {
      const x = 2.27 + i * 0.31;

      cable(root, [
        [x, side * (0.87 + i * 0.12), 0.334],
        [x + 0.19, side * (1.21 + i * 0.089), 0.334]
      ], 0.021, running);
    }

    for (let i = 0; i < 3; i++) {
      const engine = group('Deedholder • axial furnace', root);

      engine.position.set(
        3.14 + i * 0.51,
        side * (0.36 + i * 0.31),
        -1.19 - i * 0.29
      );

      const body = loft([
        [-1.11, 0.21, 0.21],
        [-0.93, 0.29, 0.29],
        [-0.43, 0.31, 0.31],
        [0.09, 0.24, 0.24],
        [0.53, 0.32, 0.32],
        [0.71, 0.31, 0.31],
        [0.89, 0.19, 0.19]
      ], {
        radialSegments: 24,
        subdivisions: 2
      });

      body.rotateZ(-Math.PI * 0.5);
      install(engine, body, carbon);

      for (const [x, r] of [
        [-0.7, 0.29],
        [0.39, 0.29],
        [0.67, 0.32]
      ]) {
        install(engine, ellipticalRing(r, r, 0.033, {
          plane: 'yz',
          segments: 32,
          sides: 7
        }), brass, x);
      }
    }
  }

  mergeStatic(root, {
    disposeOriginals: true,
    pruneEmpty: true
  });

  return root;
}

function makeReceiverHalo(side, materials, glow) {
  const root = group('Deedholder • receiver targeting aperture');

  const brass = materials.get('brass');
  const carbon = materials.get('gunmetal');

  for (let i = 0; i < 3; i++) {
    const start = i * Math.PI * 2 / 3 + 0.13;

    install(root, ellipticalRing(0.53, 0.53, 0.037, {
      angleStart: start,
      angleLength: 1.73,
      segments: 24,
      sides: 8
    }), carbon);

    install(root, ellipticalRing(0.519, 0.519, 0.013, {
      angleStart: start + 0.04,
      angleLength: 1.57,
      segments: 24,
      sides: 7
    }), glow, 0, 0, 0.047);

    const x = Math.cos(start) * 0.53;
    const y = Math.sin(start) * 0.53;

    const lock = plate(root, [
      [-0.059, -0.029],
      [0.057, -0.039],
      [0.039, 0.043],
      [-0.041, 0.081]
    ], 0.081, 0.009, brass, 0.011);

    lock.position.x = x;
    lock.position.y = y;
    lock.rotation.z = start;
  }

  root.userData.side = side;

  mergeStatic(root, {
    disposeOriginals: true,
    pruneEmpty: true
  });

  return root;
}

export function createDeedholderArmor(mount, materials) {
  const root = group('The Deedholder • foreclosure assembly', mount);

  const glow = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xff5b25).multiplyScalar(2.73),
    fog: false,
    toneMapped: false
  });

  const running = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffc66a).multiplyScalar(1.83),
    fog: false,
    toneMapped: false
  });

  const receiver = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x84eeff).multiplyScalar(2.15),
    fog: false,
    toneMapped: false
  });

  const hull = makeHull(materials, glow, running);
  const upper = makeJaw(1, materials, glow, running);
  const lower = makeJaw(-1, materials, glow, running);

  const topHalo = makeReceiverHalo(1, materials, receiver);
  const bottomHalo = makeReceiverHalo(-1, materials, receiver);

  root.add(hull, upper, lower, topHalo, bottomHalo);

  const baseGlow = new THREE.Color(0xff5b25);
  const baseReceiver = new THREE.Color(0x84eeff);

  let deathTime = -1;
  let disposed = false;

  function reset() {
    deathTime = -1;
    root.visible = false;
    root.scale.setScalar(1);

    for (const object of [upper, lower, hull]) {
      object.position.set(0, 0, 0);
      object.quaternion.identity();
      object.scale.setScalar(1);
    }
  }

  function handleEvent(event) {
    if (event.type === EVENT.BOSS_START) reset();

    if (event.type === EVENT.BOSS_DESTROYED) {
      deathTime = event.simulationTime ?? event.time ?? -1;
    }
  }

  function update(frame, snapshot) {
    if (disposed) return;

    const boss = snapshot.boss;

    root.visible = Boolean(
      boss?.active && mount.visible &&
      (snapshot.phase === 'boss' || snapshot.phase === 'victory')
    );

    if (!root.visible) return;

    const t = frame.simulationTime;
    const entry = clamp(boss.approachProgress ?? 1, 0, 1);
    const release = boss.coreExposed ? 1 : 0;

    const collapse = boss.destroyed
      ? Math.max(
          boss.destructionElapsed ?? 0,
          deathTime >= 0 ? t - deathTime : 0
        )
      : 0;

    const opening = smoother(0, 1, entry);
    const charge = clamp(boss.attackCharge ?? 0, 0, 1);

    glow.color.copy(baseGlow).multiplyScalar(
      1.87 + charge * 1.31 + 0.23 * Math.sin(t * 7.1)
    );

    receiver.color.copy(baseReceiver).multiplyScalar(
      1.83 + 0.67 * Math.sin(t * 8.3)
    );

    for (const [side, jaw] of [[1, upper], [-1, lower]]) {
      const broken = side > 0
        ? boss.upper?.destroyed : boss.lower?.destroyed;

      const spread = 0.047 * Math.sin(t * 1.09) +
        (1 - opening) * 0.27 +
        release * 0.089 +
        (broken ? 0.093 : 0);

      const impulse = smooth(0, 0.34, collapse);

      jaw.position.set(
        -0.03 - collapse * 0.27,
        side * (spread + collapse * 1.76),
        0.08 + collapse * 0.97
      );

      jaw.rotation.set(
        -side * (0.091 + impulse * collapse * 0.71),
        -0.089 + Math.sin(t * 0.7) * 0.029 +
          side * collapse * 0.31,
        side * (-0.019 - charge * 0.029 + impulse * collapse * 0.41),
        'YXZ'
      );

      jaw.visible = collapse < 2.19;
    }

    hull.position.set(
      collapse * 0.79,
      -collapse * 0.41,
      -0.11 - collapse * 1.47
    );

    hull.rotation.y = -0.13 + Math.sin(t * 0.73) * 0.049;
    hull.rotation.z = collapse * 0.27;

    hull.visible = collapse < 2.5;

    for (const [part, halo] of [
      [boss.upper, topHalo],
      [boss.lower, bottomHalo]
    ]) {
      halo.visible = Boolean(
        part && part.vulnerable && !part.destroyed && !boss.destroyed
      );

      if (!halo.visible) continue;

      halo.position.set(
        part.x - boss.x,
        part.y - boss.y,
        (part.z ?? 0.44) - (boss.z ?? 0) + 0.071
      );

      halo.rotation.z = t * 0.71 * halo.userData.side;
      halo.scale.setScalar(1 + Math.sin(t * 5.7) * 0.023);
    }

    root.updateMatrixWorld(true);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    const geometries = new Set();

    root.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
    });

    for (const geometry of geometries) geometry.dispose();

    glow.dispose();
    running.dispose();
    receiver.dispose();

    root.removeFromParent();
  }

  reset();

  return {
    root,
    update,
    reset,
    handleEvent,
    dispose
  };
}