import * as THREE from 'three';
import {
  beveledBox,
  boneSpireGeometry,
  fleshGeometry,
  pipeBetween,
  setShadowRecursive
} from '../render/geometry.js';
import { RNG, clamp, damp } from '../core/math.js';

function material(materials, name) {
  return materials?.get?.(name) || materials?.[name] || materials?.get?.('metal');
}

function mesh(parent, geometry, mat, position = null, rotation = null, scale = null, name = '') {
  const object = new THREE.Mesh(geometry, mat);
  if (position) object.position.fromArray(position);
  if (rotation) object.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
  if (typeof scale === 'number') object.scale.setScalar(scale);
  else if (scale) object.scale.fromArray(scale);
  object.castShadow = true;
  object.receiveShadow = true;
  object.name = name;
  parent.add(object);
  return object;
}

function fracturedPlate(width, height, rng, depth = 0.18) {
  const corner = Math.min(width, height) * 0.18;
  const points = [
    [-width * 0.5 + rng.range(-corner, corner), -height * 0.5 + rng.range(-corner, corner)],
    [width * 0.5 + rng.range(-corner, corner), -height * 0.5 + rng.range(-corner, corner)],
    [width * 0.5 + rng.range(-corner, corner), height * 0.5 + rng.range(-corner, corner)],
    [rng.range(-corner, corner), height * 0.5 + rng.range(-corner, corner)],
    [-width * 0.5 + rng.range(-corner, corner), height * 0.5 + rng.range(-corner, corner)]
  ];
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    curveSegments: 1
  });
  geometry.translate(0, 0, -depth * 0.5);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A physical corridor breach. The wall is assembled from independent, cracked
 * metal/concrete plates. On detonation those exact plates become ballistic
 * debris, revealing a recessed basalt/flesh cavity with flowing lava and a
 * persistent orange hell light. No flat black panel or single red blob is used.
 */
export function createBreachSetpiece(world, materials) {
  const room = world?.roomGroups?.get?.('corridor') || world?.group;
  const group = new THREE.Group();
  group.name = 'corridor_destructible_breach';
  room?.add(group);

  const cover = new THREE.Group();
  cover.name = 'breach_fractured_cover';
  group.add(cover);

  const cavity = new THREE.Group();
  cavity.name = 'breach_revealed_hell_cavity';
  group.add(cavity);

  const x = 3.56;
  const centreY = 2.15;
  const centreZ = 25;
  const height = 4.35;
  const width = 5.45;
  const rng = new RNG(0xb12ea5);
  const shards = [];

  // Individually modelled wall pieces, with irregular seams and exposed edges.
  const rows = 4;
  const columns = 3;
  const cellW = width / columns;
  const cellH = height / rows;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const y = centreY - height * 0.5 + (row + 0.5) * cellH;
      const z = centreZ - width * 0.5 + (column + 0.5) * cellW;
      const plate = mesh(
        cover,
        fracturedPlate(cellW - 0.045, cellH - 0.045, rng),
        (row + column) % 4 === 0 ? material(materials, 'concrete') : material(materials, 'paintedMetal'),
        [x + rng.range(-0.025, 0.025), y, z],
        [0, Math.PI / 2, 0],
        null,
        'fractured_wall_plate'
      );
      plate.userData.homePosition = plate.position.clone();
      plate.userData.homeQuaternion = plate.quaternion.clone();
      shards.push({
        mesh: plate,
        velocity: new THREE.Vector3(),
        angular: new THREE.Vector3(),
        active: false,
        settled: false,
        age: 0
      });
    }
  }

  for (const zSide of [-1, 1]) {
    mesh(
      cover,
      beveledBox(0.34, height + 0.25, 0.18, 0.035),
      material(materials, 'blackMetal'),
      [x - 0.05, centreY, centreZ + zSide * (width * 0.5 + 0.06)]
    );
  }
  for (const ySide of [-1, 1]) {
    mesh(
      cover,
      beveledBox(0.34, 0.18, width + 0.3, 0.035),
      material(materials, 'blackMetal'),
      [x - 0.05, centreY + ySide * (height * 0.5 + 0.06), centreZ]
    );
  }

  const crackPaths = [
    [[x - 0.15, 0.3, 24.2], [x - 0.16, 1.45, 24.75], [x - 0.16, 2.25, 24.35], [x - 0.16, 3.4, 25.1], [x - 0.16, 4.2, 24.8]],
    [[x - 0.16, 1.45, 24.75], [x - 0.16, 1.8, 26.1], [x - 0.16, 2.8, 26.7], [x - 0.16, 3.25, 27.25]],
    [[x - 0.16, 2.25, 24.35], [x - 0.16, 2.65, 23.2], [x - 0.16, 3.5, 22.65]]
  ];
  for (const path of crackPaths) {
    for (let i = 0; i < path.length - 1; i++) {
      mesh(cover, pipeBetween(path[i], path[i + 1], 0.034, 6), material(materials, 'blackMetal'));
      const crack = mesh(
        cover,
        pipeBetween(path[i], path[i + 1], 0.011 + (i % 2) * 0.004, 5),
        material(materials, 'emissiveRed')
      );
      crack.castShadow = false;
    }
  }

  // The recess has real depth: rear basalt, an offset molten fissure, a jagged
  // rock throat, torn insulation and several rings of inward-facing teeth.
  mesh(
    cavity,
    beveledBox(0.35, height - 0.1, width - 0.1, 0.04),
    material(materials, 'basalt'),
    [x + 0.62, centreY, centreZ]
  );

  const fissure = mesh(
    cavity,
    new THREE.PlaneGeometry(width * 0.73, height * 0.72, 18, 14),
    material(materials, 'lava_cracked'),
    [x + 0.42, centreY, centreZ],
    [0, -Math.PI / 2, 0],
    null,
    'flowing_hell_fissure'
  );
  fissure.castShadow = false;
  fissure.receiveShadow = false;

  for (let i = 0; i < 42; i++) {
    const vertical = i >= 24;
    const side = i % 2 ? 1 : -1;
    const y = vertical
      ? (i % 4 < 2 ? 0.12 : 4.18) + rng.range(-0.18, 0.18)
      : 0.28 + (i / 24) * 3.85 + rng.range(-0.18, 0.18);
    const z = vertical
      ? centreZ + rng.range(-width * 0.49, width * 0.49)
      : centreZ + side * (width * 0.46 + rng.range(-0.14, 0.14));
    mesh(
      cavity,
      new THREE.DodecahedronGeometry(rng.range(0.22, 0.54), 0),
      i % 5 === 0 ? material(materials, 'scorched') : material(materials, 'basalt'),
      [x + rng.range(-0.12, 0.35), y, z],
      [rng.next() * 3, rng.next() * 3, rng.next() * 3],
      [rng.range(0.45, 0.9), rng.range(0.65, 1.45), rng.range(0.7, 1.5)],
      'jagged_basalt_rim'
    );
  }

  for (let i = 0; i < 18; i++) {
    const top = i < 8;
    const side = i % 2 ? 1 : -1;
    mesh(
      cavity,
      beveledBox(0.07, rng.range(0.35, 0.9), rng.range(0.18, 0.44), 0.015),
      material(materials, 'paintedMetal'),
      [
        x - rng.range(0.08, 0.34),
        top ? rng.range(3.75, 4.25) : rng.range(0.15, 2.8),
        centreZ + side * rng.range(width * 0.35, width * 0.49)
      ],
      [rng.range(-0.5, 0.5), rng.range(-0.35, 0.35), side * rng.range(0.35, 1.05)],
      null,
      'bent_steel_shard'
    );
  }

  const fleshSites = [
    [0.55, 23.1, 0.38], [1.4, 22.85, 0.32], [3.45, 23.15, 0.4],
    [0.45, 26.85, 0.36], [2.7, 27.15, 0.38], [3.85, 26.25, 0.32],
    [3.65, 24.55, 0.28]
  ];
  fleshSites.forEach(([y, z, size], index) => {
    mesh(
      cavity,
      fleshGeometry(size, 5700 + index * 17),
      material(materials, index % 3 === 0 ? 'demonFlesh' : 'flesh'),
      [x + 0.03, y, z],
      [rng.next(), rng.next(), rng.next()],
      [0.3, 1.15, 1.35],
      'torn_flesh_flap'
    );
  });

  for (let i = 0; i < 15; i++) {
    const z = centreZ - width * 0.4 + (i / 14) * width * 0.8;
    const points = [
      new THREE.Vector3(x + 0.19, 0.3, z),
      new THREE.Vector3(x + 0.16, 1.25 + rng.range(-0.25, 0.25), z + rng.range(-0.3, 0.3)),
      new THREE.Vector3(x + 0.24, 2.4 + rng.range(-0.3, 0.3), z + rng.range(-0.35, 0.35)),
      new THREE.Vector3(x + 0.27, 4.0, z + rng.range(-0.25, 0.25))
    ];
    const hotVein = mesh(
      cavity,
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 14, 0.012 + (i % 3) * 0.006, 5, false),
      material(materials, i % 4 === 0 ? 'emissiveOrange' : 'emissiveRed'),
      null,
      null,
      null,
      'molten_crack'
    );
    hotVein.castShadow = false;
  }

  for (const zSide of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      mesh(
        cavity,
        boneSpireGeometry(0.38 + (i % 3) * 0.13, 6100 + i + zSide),
        material(materials, 'bone'),
        [x - 0.12, 0.48 + i * 0.54, centreZ + zSide * (width * 0.4)],
        [0.1, 0, zSide * 1.2],
        null,
        'inward_bone_tooth'
      );
    }
  }
  for (let i = 0; i < 9; i++) {
    const z = centreZ - width * 0.36 + (i / 8) * width * 0.72;
    mesh(
      cavity,
      boneSpireGeometry(0.34 + (i % 2) * 0.16, 6300 + i),
      material(materials, 'bone'),
      [x - 0.13, 0.18, z],
      [0, 0, -1.22],
      null,
      'lower_jaw_tooth'
    );
  }

  const hellLight = new THREE.PointLight(0xff541c, 7, 15, 1.7);
  hellLight.name = 'breach_hell_light';
  hellLight.position.set(x - 0.42, centreY + 0.1, centreZ);
  hellLight.castShadow = false;
  group.add(hellLight);

  const deepLight = new THREE.PointLight(0xffb044, 3, 9, 2);
  deepLight.name = 'breach_deep_core_light';
  deepLight.position.set(x + 0.18, centreY, centreZ);
  deepLight.castShadow = false;
  group.add(deepLight);

  setShadowRecursive(group, true, true);
  fissure.castShadow = false;
  cavity.traverse(object => {
    if (object.isMesh && object.material?.emissiveIntensity > 1) object.castShadow = false;
  });

  const api = {
    group,
    cover,
    cavity,
    shards,
    broken: false,
    lightEnergy: 0.03,
    time: 0,

    burst() {
      if (this.broken) return false;
      this.broken = true;
      this.lightEnergy = 1;

      for (const shard of shards) {
        const object = shard.mesh;
        shard.active = true;
        shard.settled = false;
        shard.age = 0;
        shard.velocity.set(
          -rng.range(3.8, 9.5),
          rng.range(1.4, 6.8) + (object.position.y - centreY) * 0.55,
          rng.range(-4.6, 4.6) + (object.position.z - centreZ) * 0.45
        );
        shard.angular.set(
          rng.range(-8, 8),
          rng.range(-10, 10),
          rng.range(-8, 8)
        );
      }
      hellLight.intensity = 135;
      deepLight.intensity = 72;
      return true;
    },

    update(dt, time = 0) {
      this.time = time;
      this.lightEnergy = damp(this.lightEnergy, this.broken ? 0.34 : 0.03, 2.2, dt);
      const flicker = 0.91 + Math.sin(time * 17.3) * 0.055 + Math.sin(time * 31.7) * 0.035;
      hellLight.intensity = (7 + this.lightEnergy * 112) * flicker;
      deepLight.intensity = (3 + this.lightEnergy * 58) * (0.9 + Math.sin(time * 8.1) * 0.1);

      for (const shard of shards) {
        if (!shard.active || shard.settled) continue;
        shard.age += dt;
        shard.velocity.y -= 17 * dt;
        shard.mesh.position.addScaledVector(shard.velocity, dt);
        shard.mesh.rotation.x += shard.angular.x * dt;
        shard.mesh.rotation.y += shard.angular.y * dt;
        shard.mesh.rotation.z += shard.angular.z * dt;

        if (shard.mesh.position.y < 0.1) {
          shard.mesh.position.y = 0.1;
          if (Math.abs(shard.velocity.y) > 0.65) {
            shard.velocity.y *= -0.27;
            shard.velocity.x *= 0.63;
            shard.velocity.z *= 0.63;
            shard.angular.multiplyScalar(0.65);
          } else {
            shard.velocity.set(0, 0, 0);
            shard.angular.set(0, 0, 0);
            shard.settled = true;
          }
        }

        // Pieces stay in the corridor as physical-looking rubble. Pieces that
        // travelled far sideways are slowed instead of becoming stray props.
        if (shard.mesh.position.z < 17 || shard.mesh.position.z > 33) {
          shard.velocity.z *= -0.25;
          shard.mesh.position.z = clamp(shard.mesh.position.z, 17, 33);
        }
        if (shard.age > 7) {
          shard.active = false;
          shard.settled = true;
        }
      }
    },

    reset() {
      this.broken = false;
      this.lightEnergy = 0.03;
      for (const shard of shards) {
        shard.active = false;
        shard.settled = false;
        shard.age = 0;
        shard.velocity.set(0, 0, 0);
        shard.angular.set(0, 0, 0);
        shard.mesh.position.copy(shard.mesh.userData.homePosition);
        shard.mesh.quaternion.copy(shard.mesh.userData.homeQuaternion);
        shard.mesh.visible = true;
      }
      hellLight.intensity = 7;
      deepLight.intensity = 3;
    },

    dispose() {
      group.traverse(object => {
        if (object.isMesh) object.geometry?.dispose();
      });
      group.removeFromParent();
    }
  };

  world?.dynamicProps?.push({
    object: group,
    type: 'corridor_breach',
    update: (dt, time) => api.update(dt, time)
  });

  return api;
}