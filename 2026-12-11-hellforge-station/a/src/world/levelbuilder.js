import * as THREE from 'three';
import {
  beveledBox,
  gratingGeometry,
  pipeBetween,
  mergeStatic,
  boneSpireGeometry
} from '../render/geometry.js';
import { RNG, clamp, pointInAABB } from '../core/math.js';
import { dressRoom } from './dressing.js';
import { PhysicsWorld } from '../systems/physics.js';

const _origin = new THREE.Vector3();
const _direction = new THREE.Vector3();

function vec3(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  return target.set(value?.[0] || 0, value?.[1] || 0, value?.[2] || 0);
}

function box3(min, max) {
  return new THREE.Box3(vec3(min), vec3(max));
}

function dimensions(min, max) {
  return [
    Math.max(0.001, max[0] - min[0]),
    Math.max(0.001, max[1] - min[1]),
    Math.max(0.001, max[2] - min[2])
  ];
}

function midpoint(min, max) {
  return [
    (min[0] + max[0]) * 0.5,
    (min[1] + max[1]) * 0.5,
    (min[2] + max[2]) * 0.5
  ];
}

function scaleGeometryUV(geometry, repeatU, repeatV) {
  const uv = geometry?.attributes?.uv;
  if (!uv) return geometry;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * repeatU, uv.getY(i) * repeatV);
  }
  uv.needsUpdate = true;
  return geometry;
}

function architecturalBoxGeometry(width, height, depth, texelsPerMetre = 0.5) {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  const normals = geometry.attributes.normal;
  const uvs = geometry.attributes.uv;

  for (let i = 0; i < uvs.count; i++) {
    const nx = Math.abs(normals.getX(i));
    const ny = Math.abs(normals.getY(i));
    const nz = Math.abs(normals.getZ(i));
    let u;
    let v;
    if (nx > ny && nx > nz) {
      u = depth;
      v = height;
    } else if (ny > nz) {
      u = width;
      v = depth;
    } else {
      u = width;
      v = height;
    }
    uvs.setXY(
      i,
      uvs.getX(i) * Math.max(0.25, u * texelsPerMetre),
      uvs.getY(i) * Math.max(0.25, v * texelsPerMetre)
    );
  }
  uvs.needsUpdate = true;
  return geometry;
}

function prepareArchitecturalMaterials(materials) {
  const settings = {
    metal: [0x929da2, 0.74],
    blackMetal: [0x30373d, 0.66],
    paintedMetal: [0x899da7, 0.7],
    grating: [0x818b90, 0.78],
    concrete: [0xa7a39b, 0.91],
    basalt: [0x81716c, 0.88],
    scorched: [0x69605b, 0.95],
    hotMetal: [0x968073, 0.64]
  };

  for (const [name, [color, roughness]] of Object.entries(settings)) {
    const material = materials.get(name);
    if (!material) continue;
    material.color.setHex(color);
    material.roughness = roughness;
    material.envMapIntensity = name === 'hotMetal' ? 0.42 : 0.5;
    if (name === 'hotMetal') material.emissiveIntensity = 0.38;
    if (material.userData.hfArchitectureFinish) continue;
    material.userData.hfArchitectureFinish = true;

    material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vHfArchWorld;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvHfArchWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vHfArchWorld;
float hfArchHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.13, 0.17, 0.19));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hfArchNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hfArchHash(i), hfArchHash(i + vec3(1,0,0)), f.x),
        mix(hfArchHash(i + vec3(0,1,0)), hfArchHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hfArchHash(i + vec3(0,0,1)), hfArchHash(i + vec3(1,0,1)), f.x),
        mix(hfArchHash(i + vec3(0,1,1)), hfArchHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
float hfRegion = hfArchNoise(floor(vHfArchWorld * 0.24));
float hfBroad = hfArchNoise(vHfArchWorld * 0.19 + 7.3);
float hfFine = hfArchNoise(vHfArchWorld * 2.7 + 19.1);
float hfTone = mix(0.78, 1.16, hfRegion) * mix(0.91, 1.07, hfBroad);
diffuseColor.rgb *= hfTone * mix(0.96, 1.035, hfFine);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
float hfRoughVariation = hfArchNoise(vHfArchWorld * 0.83 + 4.7) - 0.5;
roughnessFactor = clamp(roughnessFactor + 0.08 + hfRoughVariation * 0.2, 0.3, 0.97);`
        );
      material.userData.shader = shader;
    };
    material.customProgramCacheKey = () => `hellforge-architecture-finish-${name}`;
    material.needsUpdate = true;
  }

  const white = materials.get('emissiveWhite');
  if (white) white.emissiveIntensity = Math.min(white.emissiveIntensity, 3.5);
  const lightWhite = materials.get('lightWhite');
  if (lightWhite?.color) lightWhite.color.setRGB(2.2, 1.75, 1.15);
}

function subtractRectangle(rectangles, hole) {
  const output = [];
  for (const rectangle of rectangles) {
    const intersects =
      hole.minX < rectangle.maxX &&
      hole.maxX > rectangle.minX &&
      hole.minZ < rectangle.maxZ &&
      hole.maxZ > rectangle.minZ;
    if (!intersects) {
      output.push(rectangle);
      continue;
    }

    const minX = Math.max(rectangle.minX, hole.minX);
    const maxX = Math.min(rectangle.maxX, hole.maxX);
    const minZ = Math.max(rectangle.minZ, hole.minZ);
    const maxZ = Math.min(rectangle.maxZ, hole.maxZ);

    if (minZ > rectangle.minZ) {
      output.push({ minX: rectangle.minX, maxX: rectangle.maxX, minZ: rectangle.minZ, maxZ: minZ });
    }
    if (maxZ < rectangle.maxZ) {
      output.push({ minX: rectangle.minX, maxX: rectangle.maxX, minZ: maxZ, maxZ: rectangle.maxZ });
    }
    if (minX > rectangle.minX) {
      output.push({ minX: rectangle.minX, maxX: minX, minZ, maxZ });
    }
    if (maxX < rectangle.maxX) {
      output.push({ minX: maxX, maxX: rectangle.maxX, minZ, maxZ });
    }
  }
  return output.filter(rectangle =>
    rectangle.maxX - rectangle.minX > 0.025 &&
    rectangle.maxZ - rectangle.minZ > 0.025
  );
}

class RoomBatch {
  constructor(world, roomId) {
    this.world = world;
    this.roomId = roomId;
    this.entries = new Map();
  }

  add(materialName, geometry, position = null, rotation = null, scale = null) {
    if (!this.entries.has(materialName)) this.entries.set(materialName, []);
    this.entries.get(materialName).push({ geometry, position, rotation, scale });
  }

  box(materialName, min, max, texelDensity = null) {
    const [width, height, depth] = dimensions(min, max);
    const density = texelDensity ?? ({
      grating: 0.78,
      basalt: 0.58,
      scorched: 0.56,
      concrete: 0.42,
      metal: 0.54,
      paintedMetal: 0.5,
      blackMetal: 0.52,
      hotMetal: 0.52
    }[materialName] || 0.5);
    this.add(
      materialName,
      architecturalBoxGeometry(width, height, depth, density),
      midpoint(min, max)
    );
  }

  flush() {
    const group = this.world.roomGroups.get(this.roomId) || this.world.group;
    for (const [materialName, entries] of this.entries) {
      if (!entries.length) continue;
      const geometry = mergeStatic(entries);
      const mesh = new THREE.Mesh(geometry, this.world.materials.get(materialName));
      mesh.name = `${this.roomId}_${materialName}_architecture`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.roomId = this.roomId;
      group.add(mesh);
      this.world.staticMeshes.push(mesh);
      for (const entry of entries) entry.geometry.dispose();
    }
    this.entries.clear();
  }
}

export class LevelWorld {
  constructor(scene, data, materials, lighting) {
    this.scene = scene;
    this.data = data;
    this.level = data;
    this.materials = materials;
    this.lighting = lighting;
    this.group = new THREE.Group();
    this.group.name = 'hellforge_station_level';
    this.scene.add(this.group);

    this.physics = new PhysicsWorld(data);
    this.rooms = new Map();
    this.roomGroups = new Map();
    this.spawns = new Map();
    this.navNodes = new Map();
    this.navLinks = data.navLinks || [];
    this.climbableWalls = data.climbableWalls || [];
    this.encounterVolumes = data.encounterVolumes || [];
    this.lavaVolumes = data.lava || [];
    this.lavaMeshes = [];
    this.staticMeshes = [];
    this.staticColliders = [];
    this.dynamicProps = [];
    this.emitters = [];
    this.occluders = [];
    this.doors = new Map();
    this.doorSystem = null;
    this.rng = new RNG(data.seed || 0x4e11f0);
    this.disposed = false;

    for (const room of data.rooms || []) {
      const group = new THREE.Group();
      group.name = `room_${room.id}`;
      group.userData.spec = room;
      this.group.add(group);
      this.rooms.set(room.id, room);
      this.roomGroups.set(room.id, group);
    }
    for (const spawn of data.spawns || []) {
      this.spawns.set(spawn.id, { ...spawn, vector: vec3(spawn.position) });
    }
    for (const node of data.navNodes || []) {
      this.navNodes.set(node.id, { ...node, vector: vec3(node.position) });
    }
  }

  batch(roomId) {
    return new RoomBatch(this, roomId);
  }

  addCollider(min, max, meta = {}) {
    const handle = this.physics.addBox(box3(min, max), {
      solid: true,
      layer: meta.layer ?? 1,
      ...meta
    });
    const record = {
      handle,
      min: [...min],
      max: [...max],
      meta: handle.meta,
      roomId: meta.roomId || null,
      id: meta.id || handle.id
    };
    this.staticColliders.push(record);
    return handle;
  }

  addDynamicCollider(min, max, meta = {}) {
    return this.physics.addBox(box3(min, max), {
      solid: true,
      dynamic: true,
      layer: meta.layer ?? 2,
      ...meta
    });
  }

  getRoomAt(position) {
    const point = position?.isVector3
      ? position
      : _origin.set(position?.[0] || 0, position?.[1] || 0, position?.[2] || 0);

    for (const room of this.data.rooms || []) {
      if (pointInAABB(point, room.bounds, 0.35)) return room;
    }

    let nearest = null;
    let nearestDistance = Infinity;
    for (const room of this.data.rooms || []) {
      const bounds = room.bounds;
      const x = clamp(point.x, bounds.min[0], bounds.max[0]);
      const y = clamp(point.y, bounds.min[1], bounds.max[1]);
      const z = clamp(point.z, bounds.min[2], bounds.max[2]);
      const distance = (point.x - x) ** 2 + (point.y - y) ** 2 + (point.z - z) ** 2;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = room;
      }
    }
    return nearest;
  }

  getSpawn(id) {
    return this.spawns.get(id) || null;
  }

  getNavNode(id) {
    return this.navNodes.get(id) || null;
  }

  getEncounterVolume(arenaId) {
    return this.encounterVolumes.find(volume => volume.arenaId === arenaId) || null;
  }

  raycastStatic(ray, maxDistance = 250, mask = 0xffffffff) {
    return this.physics.raycast(ray.origin, ray.direction, maxDistance, mask);
  }

  update(dt, time) {
    for (const prop of this.dynamicProps) prop.update(dt, time, prop.object);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.group.traverse(object => {
      if (object.isMesh || object.isInstancedMesh) object.geometry?.dispose();
    });
    this.group.removeFromParent();
    this.physics.reset();
    this.rooms.clear();
    this.roomGroups.clear();
    this.spawns.clear();
    this.navNodes.clear();
    this.doors.clear();
    this.staticMeshes.length = 0;
    this.staticColliders.length = 0;
    this.dynamicProps.length = 0;
    this.emitters.length = 0;
    this.lavaMeshes.length = 0;
  }
}

export class LevelBuilder {
  constructor(scene, materials, lighting) {
    this.scene = scene;
    this.materials = materials;
    this.lighting = lighting;
    this.world = null;
    this.wallRecords = new Map();
  }

  build(LEVEL) {
    if (this.world) this.world.dispose();
    this.wallRecords.clear();
    prepareArchitecturalMaterials(this.materials);

    const world = new LevelWorld(this.scene, LEVEL, this.materials, this.lighting);
    this.world = world;

    for (const room of LEVEL.rooms) {
      this.buildFloor(world, room);
      this.queueRoomWalls(room);
      this.buildCeiling(world, room);
    }
    for (const record of this.wallRecords.values()) this.buildWallRecord(world, record);
    for (const collider of LEVEL.colliders || []) this.buildAuthoredCollider(world, collider);
    for (const lava of LEVEL.lava || []) this.buildLavaVolume(world, lava);

    for (const room of LEVEL.rooms) {
      const group = world.roomGroups.get(room.id);
      const roomSpec = {
        ...room,
        props: (LEVEL.props || []).filter(prop => prop.roomId === room.id)
      };
      const dressed = dressRoom(
        group,
        roomSpec,
        this.materials,
        null,
        world.rng.fork(room.id.length * 97)
      );
      world.dynamicProps.push(...dressed.dynamicProps);
      world.emitters.push(...dressed.emitters);
      world.occluders.push(...dressed.occluders);
    }

    world.group.updateMatrixWorld(true);
    this.lighting?.build?.(LEVEL);
    return world;
  }

  buildFloor(world, room) {
    const batch = world.batch(room.id);
    const bounds = room.bounds;
    const floorY = bounds.floorY ?? bounds.min[1];
    const thickness = room.kind === 'corridor' ? 0.38 : 0.65;
    const holes = (world.data.lava || [])
      .filter(lava => lava.roomId === room.id)
      .map(lava => ({
        minX: Math.max(bounds.min[0], lava.min[0]),
        maxX: Math.min(bounds.max[0], lava.max[0]),
        minZ: Math.max(bounds.min[2], lava.min[2]),
        maxZ: Math.min(bounds.max[2], lava.max[2])
      }))
      .filter(hole => hole.maxX > hole.minX && hole.maxZ > hole.minZ);

    let rectangles = [{
      minX: bounds.min[0],
      maxX: bounds.max[0],
      minZ: bounds.min[2],
      maxZ: bounds.max[2]
    }];
    for (const hole of holes) rectangles = subtractRectangle(rectangles, hole);

    for (let i = 0; i < rectangles.length; i++) {
      const rectangle = rectangles[i];
      const min = [rectangle.minX, floorY - thickness, rectangle.minZ];
      const max = [rectangle.maxX, floorY, rectangle.maxZ];
      batch.box(room.floorMaterial || 'metal', min, max);
      world.addCollider(min, max, {
        id: `${room.id}_floor_${i}`,
        roomId: room.id,
        material: room.floorMaterial,
        floor: true
      });
    }

    for (const lava of world.data.lava || []) {
      if (lava.roomId !== room.id) continue;
      const bottomY = lava.min[1] - 0.25;
      const min = [lava.min[0], bottomY - 0.4, lava.min[2]];
      const max = [lava.max[0], bottomY, lava.max[2]];
      batch.box('basalt', min, max);
      world.addCollider(min, max, {
        id: `${lava.id}_basin`,
        roomId: room.id,
        material: 'basalt',
        lavaBasin: true
      });
    }
    batch.flush();
  }

  queueRoomWalls(room) {
    const bounds = room.bounds;
    const height = bounds.ceilingY ?? bounds.max[1];
    const definitions = [
      { axis: 'x', value: bounds.min[0], side: 'west' },
      { axis: 'x', value: bounds.max[0], side: 'east' },
      { axis: 'z', value: bounds.min[2], side: 'south' },
      { axis: 'z', value: bounds.max[2], side: 'north' }
    ];

    for (const definition of definitions) {
      const key = `${definition.axis}:${definition.value.toFixed(3)}`;
      let record = this.wallRecords.get(key);
      if (!record) {
        record = {
          key,
          axis: definition.axis,
          value: definition.value,
          rooms: [],
          minCross: Infinity,
          maxCross: -Infinity,
          minY: Infinity,
          height: 0,
          thickness: 0,
          torn: false
        };
        this.wallRecords.set(key, record);
      }

      const crossMin = definition.axis === 'z' ? bounds.min[0] : bounds.min[2];
      const crossMax = definition.axis === 'z' ? bounds.max[0] : bounds.max[2];
      record.rooms.push({ room, side: definition.side });
      record.minCross = Math.min(record.minCross, crossMin);
      record.maxCross = Math.max(record.maxCross, crossMax);
      record.minY = Math.min(record.minY, bounds.floorY ?? bounds.min[1]);
      record.height = Math.max(record.height, height);
      record.thickness = Math.max(record.thickness, room.wallThickness || 0.7);
      record.torn = record.torn || Boolean(room.tornWalls);
    }
  }

  buildWallRecord(world, record) {
    const primary = record.rooms[record.rooms.length - 1].room;
    const batch = world.batch(primary.id);
    const axis = record.axis;
    const wallMaterial = primary.wallMaterial || 'concrete';
    const doorSpecs = (world.data.doors || []).filter(door => {
      if (door.axis !== axis) return false;
      const coordinate = axis === 'z' ? door.position[2] : door.position[0];
      return Math.abs(coordinate - record.value) < 0.15;
    });
    const door = doorSpecs[0];
    const baseY = record.minY;
    const halfThickness = record.thickness * 0.5;

    const addSegment = (crossMin, crossMax, yMin, yMax, id, torn = false) => {
      if (crossMax - crossMin < 0.025 || yMax - yMin < 0.025) return;
      if (!torn) {
        const min = axis === 'z'
          ? [crossMin, yMin, record.value - halfThickness]
          : [record.value - halfThickness, yMin, crossMin];
        const max = axis === 'z'
          ? [crossMax, yMax, record.value + halfThickness]
          : [record.value + halfThickness, yMax, crossMax];
        batch.box(wallMaterial, min, max);
        world.addCollider(min, max, { id, roomId: primary.id, material: wallMaterial, wall: true });
        return;
      }

      const length = crossMax - crossMin;
      const sections = Math.max(1, Math.ceil(length / 3.8));
      const rng = world.rng.fork(id.length * 31);
      for (let i = 0; i < sections; i++) {
        const a = crossMin + (i / sections) * length;
        const b = crossMin + ((i + 1) / sections) * length;
        const fullHeight = primary.openSky ? Math.min(yMax - yMin, 13.5) : yMax - yMin;
        const jaggedHeight = clamp(
          fullHeight * rng.range(0.38, 0.83) + Math.sin(i * 2.7) * 1.4,
          primary.openSky ? 4.5 : 4,
          fullHeight
        );
        const min = axis === 'z'
          ? [a, yMin, record.value - halfThickness]
          : [record.value - halfThickness, yMin, a];
        const max = axis === 'z'
          ? [b - 0.025, yMin + jaggedHeight, record.value + halfThickness]
          : [record.value + halfThickness, yMin + jaggedHeight, b - 0.025];
        batch.box(i % 4 === 0 ? 'scorched' : wallMaterial, min, max);
        world.addCollider(min, max, {
          id: `${id}_torn_${i}`,
          roomId: primary.id,
          material: wallMaterial,
          wall: true,
          torn: true
        });
      }
    };

    if (door && axis === 'z') {
      const doorX = door.position[0];
      const left = doorX - door.width * 0.5;
      const right = doorX + door.width * 0.5;
      const doorHeight = door.position[1] + door.height;
      addSegment(record.minCross, left, baseY, record.height, `${door.id}_wall_left`);
      addSegment(right, record.maxCross, baseY, record.height, `${door.id}_wall_right`);
      addSegment(left, right, doorHeight, record.height, `${door.id}_wall_lintel`);
    } else if (door && axis === 'x') {
      const doorZ = door.position[2];
      const near = doorZ - door.width * 0.5;
      const far = doorZ + door.width * 0.5;
      const doorHeight = door.position[1] + door.height;
      addSegment(record.minCross, near, baseY, record.height, `${door.id}_wall_left`);
      addSegment(far, record.maxCross, baseY, record.height, `${door.id}_wall_right`);
      addSegment(near, far, doorHeight, record.height, `${door.id}_wall_lintel`);
    } else {
      addSegment(
        record.minCross,
        record.maxCross,
        baseY,
        record.height,
        `${primary.id}_${axis}_${record.value}_wall`,
        record.torn
      );
    }

    if (!record.torn) {
      const trimY = baseY + 0.28;
      const min = axis === 'z'
        ? [record.minCross, trimY, record.value - halfThickness - 0.08]
        : [record.value - halfThickness - 0.08, trimY, record.minCross];
      const max = axis === 'z'
        ? [record.maxCross, trimY + 0.36, record.value + halfThickness + 0.08]
        : [record.value + halfThickness + 0.08, trimY + 0.36, record.maxCross];
      batch.box(primary.trimMaterial || 'paintedMetal', min, max);
    }
    batch.flush();
  }

  buildCeiling(world, room) {
    if (room.openSky || !room.ceilingMaterial) return;
    const bounds = room.bounds;
    const ceilingY = bounds.ceilingY ?? bounds.max[1];
    const min = [bounds.min[0], ceilingY, bounds.min[2]];
    const max = [bounds.max[0], ceilingY + 0.55, bounds.max[2]];
    const batch = world.batch(room.id);
    batch.box(room.ceilingMaterial, min, max);
    world.addCollider(min, max, {
      id: `${room.id}_ceiling`,
      roomId: room.id,
      material: room.ceilingMaterial,
      ceiling: true
    });

    const span = bounds.max[0] - bounds.min[0];
    for (let z = bounds.min[2] + 2; z < bounds.max[2]; z += 5.5) {
      batch.box(
        'blackMetal',
        [bounds.min[0], ceilingY - 0.42, z - 0.18],
        [bounds.max[0], ceilingY, z + 0.18]
      );
      if (span > 12) {
        batch.add(
          'metal',
          pipeBetween(
            [bounds.min[0] + 1, ceilingY - 2.8, z],
            [bounds.min[0] + 4.2, ceilingY - 0.4, z],
            0.1,
            8
          )
        );
        batch.add(
          'metal',
          pipeBetween(
            [bounds.max[0] - 1, ceilingY - 2.8, z],
            [bounds.max[0] - 4.2, ceilingY - 0.4, z],
            0.1,
            8
          )
        );
      }
    }
    batch.flush();
  }

  buildBreachCover(world, collider, batch) {
    const { min, max, id, material = 'basalt' } = collider;
    const [width, height, depth] = dimensions(min, max);
    const rng = world.rng.fork(id.length * 7919);
    const centre = midpoint(min, max);
    const osseous = material === 'bone';

    const addRock = (position, scale, materialName) => {
      const geometry = new THREE.DodecahedronGeometry(1, 1);
      const positions = geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        const amount = rng.range(0.84, 1.16);
        positions.setXYZ(
          i,
          positions.getX(i) * amount,
          positions.getY(i) * rng.range(0.9, 1.1),
          positions.getZ(i) * amount
        );
      }
      geometry.computeVertexNormals();
      batch.add(
        materialName,
        geometry,
        position,
        [rng.range(-0.4, 0.4), rng.range(0, Math.PI * 2), rng.range(-0.3, 0.3)],
        scale
      );
    };

    for (let i = 0; i < 7; i++) {
      const scale = [
        width * rng.range(0.2, 0.34),
        height * rng.range(0.22, 0.4),
        depth * rng.range(0.22, 0.38)
      ];
      addRock(
        [
          centre[0] + rng.range(-width * 0.28, width * 0.28),
          min[1] + scale[1] * rng.range(0.7, 1.3) + (i > 4 ? height * 0.32 : 0),
          centre[2] + rng.range(-depth * 0.27, depth * 0.27)
        ],
        scale,
        i % 3 === 0 ? 'scorched' : 'basalt'
      );
    }

    if (osseous) {
      for (let i = 0; i < 7; i++) {
        const side = i % 2 ? 1 : -1;
        batch.add(
          'bone',
          boneSpireGeometry(height * rng.range(0.65, 1.2), 8100 + i + id.length),
          [
            centre[0] + side * width * rng.range(0.08, 0.35),
            min[1] + height * rng.range(0.08, 0.35),
            centre[2] + rng.range(-depth * 0.3, depth * 0.3)
          ],
          [rng.range(-0.25, 0.25), rng.range(0, Math.PI * 2), side * rng.range(0.15, 0.48)],
          rng.range(0.75, 1.25)
        );
      }
    }

    const frontZ = max[2] + 0.035;
    for (let i = 0; i < 3; i++) {
      const x = centre[0] + rng.range(-width * 0.25, width * 0.25);
      batch.add(
        'emissiveRed',
        pipeBetween(
          [x, min[1] + height * 0.15, frontZ],
          [x + rng.range(-0.35, 0.35), min[1] + height * rng.range(0.55, 0.85), frontZ],
          0.012,
          5
        )
      );
    }
  }

  buildBreachDais(world, collider, batch) {
    const { min, max } = collider;
    const [width, height, depth] = dimensions(min, max);
    const centre = midpoint(min, max);
    batch.add('basalt', beveledBox(width, height, depth, 0.28, 3), centre);
    const rng = world.rng.fork(0xda15);

    for (let i = 0; i < 20; i++) {
      const angle = (i / 20) * Math.PI * 2;
      const x = centre[0] + Math.cos(angle) * width * 0.49;
      const z = centre[2] + Math.sin(angle) * depth * 0.49;
      batch.add(
        i % 4 === 0 ? 'scorched' : 'basalt',
        new THREE.DodecahedronGeometry(rng.range(0.28, 0.58), 0),
        [x, max[1] - 0.15, z],
        [rng.next(), rng.next(), rng.next()],
        [1.25, 0.65, 1]
      );
      if (i % 3 === 0) {
        batch.add(
          'bone',
          boneSpireGeometry(rng.range(0.7, 1.5), 9200 + i),
          [x, max[1] - 0.08, z],
          [Math.cos(angle) * 0.5, angle, -Math.sin(angle) * 0.5]
        );
      }
    }
  }

  buildAuthoredCollider(world, collider) {
    const { min, max, roomId, material = 'metal' } = collider;
    const batch = world.batch(roomId);
    const handle = world.addCollider(min, max, {
      ...collider,
      material,
      cover: Boolean(collider.cover)
    });
    handle.meta.levelCollider = collider;

    if (
      collider.id === 'reactor_core' ||
      collider.id === 'reactor_console_w' ||
      collider.id === 'reactor_console_e' ||
      collider.id === 'foundry_pump_w' ||
      collider.id === 'foundry_pump_e'
    ) {
      batch.flush();
      return;
    }

    if (collider.id?.startsWith('breach_cover_')) {
      this.buildBreachCover(world, collider, batch);
      batch.flush();
      return;
    }
    if (collider.id === 'breach_dais') {
      this.buildBreachDais(world, collider, batch);
      batch.flush();
      return;
    }

    if (collider.catwalk) {
      const width = max[0] - min[0];
      const depth = max[2] - min[2];
      const centre = midpoint(min, max);
      const grate = gratingGeometry(width, depth, 0.32);
      scaleGeometryUV(grate, Math.max(1, width * 0.72), Math.max(1, depth * 0.72));
      batch.add(
        'grating',
        grate,
        [centre[0], max[1], centre[2]],
        [-Math.PI / 2, 0, 0]
      );
      batch.box('blackMetal', [min[0], min[1], min[2]], [max[0], min[1] + 0.16, max[2]]);

      const longZ = depth >= width;
      const railHeight = max[1] + 1.05;
      if (longZ) {
        for (const x of [min[0] + 0.08, max[0] - 0.08]) {
          batch.add('metal', pipeBetween([x, railHeight, min[2]], [x, railHeight, max[2]], 0.045, 10));
          batch.add('emissiveOrange', pipeBetween([x, max[1] + 0.055, min[2]], [x, max[1] + 0.055, max[2]], 0.012, 6));
          for (let z = min[2]; z <= max[2]; z += 3.2) {
            batch.add('blackMetal', pipeBetween([x, max[1], z], [x, railHeight, z], 0.055, 8));
            batch.add('emissiveOrange', beveledBox(0.1, 0.045, 0.22, 0.008), [x, max[1] + 0.08, z]);
          }
        }
      } else {
        for (const z of [min[2] + 0.08, max[2] - 0.08]) {
          batch.add('metal', pipeBetween([min[0], railHeight, z], [max[0], railHeight, z], 0.045, 10));
          batch.add('emissiveOrange', pipeBetween([min[0], max[1] + 0.055, z], [max[0], max[1] + 0.055, z], 0.012, 6));
          for (let x = min[0]; x <= max[0]; x += 3.2) {
            batch.add('blackMetal', pipeBetween([x, max[1], z], [x, railHeight, z], 0.055, 8));
            batch.add('emissiveOrange', beveledBox(0.22, 0.045, 0.1, 0.008), [x, max[1] + 0.08, z]);
          }
        }
      }
    } else {
      const [width, height, depth] = dimensions(min, max);
      const bevel = Math.min(0.12, width * 0.08, height * 0.08, depth * 0.08);
      const geometry = bevel > 0.015
        ? beveledBox(width, height, depth, bevel, 2)
        : architecturalBoxGeometry(width, height, depth);
      batch.add(material, geometry, midpoint(min, max));

      if (height > 1 && width > 1.5 && depth > 1.5) {
        const trimHeight = Math.min(max[1] - 0.15, min[1] + 0.35);
        batch.box(
          collider.material === 'basalt' ? 'hotMetal' : 'blackMetal',
          [min[0] - 0.025, trimHeight, min[2] - 0.025],
          [max[0] + 0.025, trimHeight + 0.12, max[2] + 0.025]
        );
      }
    }
    batch.flush();
  }

  buildLavaVolume(world, lava) {
    const group = world.roomGroups.get(lava.roomId) || world.group;
    const width = lava.max[0] - lava.min[0];
    const depth = lava.max[2] - lava.min[2];
    const geometry = new THREE.PlaneGeometry(
      width,
      depth,
      Math.max(1, Math.floor(width / 2)),
      Math.max(1, Math.floor(depth / 2))
    );
    scaleGeometryUV(geometry, Math.max(1, width * 0.42), Math.max(1, depth * 0.42));
    const materialName = lava.variant === 'river' ? 'lava' : `lava_${lava.variant || 'river'}`;
    const material = this.materials.get(materialName);
    const surface = new THREE.Mesh(geometry, material);
    surface.name = lava.id;
    surface.rotation.x = -Math.PI / 2;
    surface.position.set(
      (lava.min[0] + lava.max[0]) * 0.5,
      lava.surfaceY,
      (lava.min[2] + lava.max[2]) * 0.5
    );
    surface.receiveShadow = false;
    surface.castShadow = false;
    surface.userData.lava = lava;
    group.add(surface);
    world.lavaMeshes.push(surface);

    const batch = world.batch(lava.roomId);
    const bankHeight = Math.max(0.3, lava.surfaceY - lava.min[1]);
    const bankY = lava.min[1];
    const thickness = 0.28;
    batch.box(
      'basalt',
      [lava.min[0] - thickness, bankY, lava.min[2] - thickness],
      [lava.max[0] + thickness, bankY + bankHeight, lava.min[2]]
    );
    batch.box(
      'basalt',
      [lava.min[0] - thickness, bankY, lava.max[2]],
      [lava.max[0] + thickness, bankY + bankHeight, lava.max[2] + thickness]
    );
    batch.box(
      'basalt',
      [lava.min[0] - thickness, bankY, lava.min[2]],
      [lava.min[0], bankY + bankHeight, lava.max[2]]
    );
    batch.box(
      'basalt',
      [lava.max[0], bankY, lava.min[2]],
      [lava.max[0] + thickness, bankY + bankHeight, lava.max[2]]
    );
    batch.flush();
  }

  raycastStatic(ray, maxDistance = 250, mask = 0xffffffff) {
    if (!this.world) return null;
    if (ray?.isRay) {
      _origin.copy(ray.origin);
      _direction.copy(ray.direction);
      return this.world.physics.raycast(_origin, _direction, maxDistance, mask);
    }
    return this.world.raycastStatic(ray, maxDistance, mask);
  }

  getRoomAt(position) {
    return this.world?.getRoomAt(position) || null;
  }

  getSpawn(id) {
    return this.world?.getSpawn(id) || null;
  }

  dispose() {
    this.world?.dispose();
    this.world = null;
    this.wallRecords.clear();
  }
}