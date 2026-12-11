import * as THREE from 'three';
import { EFFECT_TUNING } from '../data/tuning.js';
import { ROOM_BOUNDS } from '../data/level.js';
import { RNG, clamp, pointInAABB, TAU } from '../core/math.js';

const _position = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _quaternion = new THREE.Quaternion();
const _twist = new THREE.Quaternion();
const _color = new THREE.Color();
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const DECAL_TYPES = Object.freeze({
  bullet: { material: 'decalBullet', lifetime: 80, size: 0.085, offset: 0.014 },
  scorch: { material: 'decalScorch', lifetime: 65, size: 1.25, offset: 0.022 },
  plasma: { material: 'decalPlasma', lifetime: 30, size: 0.32, offset: 0.018 },
  blood: { material: 'decalBlood', lifetime: 55, size: 0.8, offset: 0.016 }
});

const TYPE_ALIASES = Object.freeze({
  bulletHole: 'bullet',
  impact: 'bullet',
  rocket: 'scorch',
  explosion: 'scorch',
  burn: 'scorch',
  plasmaBurn: 'plasma',
  gore: 'blood',
  chainsaw: 'blood',
  bloodSplash: 'blood'
});

function vector(value, target, defaultNormal = false) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') return target.set(value.x || 0, value.y || 0, value.z || 0);
  return target.set(0, defaultNormal ? 1 : 0, 0);
}

function createDecalTexture(type, seed) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const rng = new RNG(seed);
  const centre = size * 0.5;
  context.clearRect(0, 0, size, size);

  if (type === 'bullet') {
    const gradient = context.createRadialGradient(centre, centre, 2, centre, centre, 50);
    gradient.addColorStop(0, 'rgba(0,0,0,1)');
    gradient.addColorStop(0.18, 'rgba(8,5,3,.98)');
    gradient.addColorStop(0.35, 'rgba(25,18,13,.85)');
    gradient.addColorStop(0.64, 'rgba(40,31,25,.32)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    context.strokeStyle = 'rgba(0,0,0,.65)';
    for (let i = 0; i < 9; i++) {
      const angle = rng.range(0, TAU);
      const inner = rng.range(8, 16);
      const outer = rng.range(24, 51);
      context.lineWidth = rng.range(0.7, 2);
      context.beginPath();
      context.moveTo(centre + Math.cos(angle) * inner, centre + Math.sin(angle) * inner);
      context.lineTo(centre + Math.cos(angle + rng.range(-0.12, 0.12)) * outer, centre + Math.sin(angle + rng.range(-0.12, 0.12)) * outer);
      context.stroke();
    }
  } else if (type === 'blood') {
    for (let i = 0; i < 28; i++) {
      const angle = rng.range(0, TAU);
      const distance = Math.pow(rng.next(), 1.8) * 50;
      const x = centre + Math.cos(angle) * distance;
      const y = centre + Math.sin(angle) * distance;
      const radius = rng.range(2, i < 7 ? 20 : 8);
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, 'rgba(255,255,255,.92)');
      gradient.addColorStop(0.55, 'rgba(220,220,220,.72)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
      context.beginPath();
      context.ellipse(x, y, radius * rng.range(0.5, 1.5), radius, angle, 0, TAU);
      context.fill();
    }
  } else {
    const plasma = type === 'plasma';
    const gradient = context.createRadialGradient(centre, centre, 1, centre, centre, 60);
    gradient.addColorStop(0, plasma ? 'rgba(220,250,255,.95)' : 'rgba(20,8,2,.98)');
    gradient.addColorStop(0.22, plasma ? 'rgba(90,210,255,.85)' : 'rgba(8,3,1,.96)');
    gradient.addColorStop(0.58, plasma ? 'rgba(15,90,130,.42)' : 'rgba(15,7,4,.72)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);

    context.globalCompositeOperation = 'source-over';
    for (let i = 0; i < (plasma ? 14 : 24); i++) {
      const angle = rng.range(0, TAU);
      const length = rng.range(20, 60);
      context.strokeStyle = plasma ? `rgba(90,215,255,${rng.range(0.15, 0.55)})` : `rgba(0,0,0,${rng.range(0.15, 0.65)})`;
      context.lineWidth = rng.range(0.5, 2.8);
      context.beginPath();
      context.moveTo(centre + Math.cos(angle) * 7, centre + Math.sin(angle) * 7);
      const middle = length * 0.55;
      context.lineTo(centre + Math.cos(angle + 0.12) * middle, centre + Math.sin(angle + 0.12) * middle);
      context.lineTo(centre + Math.cos(angle - 0.06) * length, centre + Math.sin(angle - 0.06) * length);
      context.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function roomAt(position) {
  for (const [id, bounds] of Object.entries(ROOM_BOUNDS)) {
    if (pointInAABB(position, bounds, 0.5)) return id;
  }
  return null;
}

export class DecalSystem {
  constructor(scene, materials, maxDecals = EFFECT_TUNING.maxDecals) {
    this.scene = scene;
    this.materials = materials;
    this.maxDecals = maxDecals;
    this.records = [];
    this.meshes = new Map();
    this.typeMaterials = [];
    this.rng = new RNG(0xdeca15);
    this.sequence = 0;

    const geometry = new THREE.PlaneGeometry(2, 2);
    for (const [type, definition] of Object.entries(DECAL_TYPES)) {
      const base = materials?.get?.(definition.material) || materials?.[definition.material];
      const material = base?.clone() || new THREE.MeshStandardMaterial({
        color: type === 'plasma' ? 0x168ba7 : type === 'blood' ? 0x4d0006 : 0x100b08,
        roughness: 0.95,
        transparent: true,
        depthWrite: false
      });
      material.map = createDecalTexture(type, 1009 + this.typeMaterials.length * 177);
      material.transparent = true;
      material.depthWrite = false;
      material.alphaTest = 0.018;
      material.side = THREE.DoubleSide;
      material.polygonOffset = true;
      material.polygonOffsetFactor = -4;
      material.polygonOffsetUnits = -4;
      material.needsUpdate = true;

      const mesh = new THREE.InstancedMesh(geometry, material, maxDecals);
      mesh.name = `decals_${type}`;
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.meshes.set(type, mesh);
      this.typeMaterials.push(material);
    }
    this.sharedGeometry = geometry;
  }

  add(type, position, normal, size, rotation, roomId = null) {
    const canonical = DECAL_TYPES[type] ? type : TYPE_ALIASES[type] || 'bullet';
    const definition = DECAL_TYPES[canonical];
    vector(position, _position);
    vector(normal, _normal, true);
    if (_normal.lengthSq() < 0.001) _normal.set(0, 1, 0);
    else _normal.normalize();
    _position.addScaledVector(_normal, definition.offset);

    const record = {
      id: this.sequence++,
      type: canonical,
      position: _position.clone(),
      normal: _normal.clone(),
      size: Math.max(0.015, size ?? definition.size * this.rng.range(0.72, 1.3)),
      rotation: Number.isFinite(rotation) ? rotation : this.rng.range(0, TAU),
      age: 0,
      life: definition.lifetime * this.rng.range(0.82, 1.15),
      roomId: roomId || roomAt(_position)
    };

    if (this.records.length >= this.maxDecals) this.records.shift();
    this.records.push(record);
    return record;
  }

  update(dt) {
    const counts = { bullet: 0, scorch: 0, plasma: 0, blood: 0 };

    for (let i = this.records.length - 1; i >= 0; i--) {
      const record = this.records[i];
      record.age += dt;
      if (record.age >= record.life) {
        this.records.splice(i, 1);
        continue;
      }
    }

    // Oldest decals are drawn first; the global cap applies across all types.
    for (const record of this.records) {
      const mesh = this.meshes.get(record.type);
      const index = counts[record.type]++;
      if (index >= this.maxDecals) continue;

      _quaternion.setFromUnitVectors(Z_AXIS, record.normal);
      _twist.setFromAxisAngle(Z_AXIS, record.rotation);
      _quaternion.multiply(_twist);

      const spawnScale = clamp(record.age * 18, 0.15, 1);
      const remaining = record.life - record.age;
      const fade = clamp(remaining / (record.life * 0.22), 0, 1);
      const scale = record.size * spawnScale * (0.92 + fade * 0.08);
      _scale.set(scale, scale, scale);
      _matrix.compose(record.position, _quaternion, _scale);
      mesh.setMatrixAt(index, _matrix);

      const brightness = fade * fade;
      _color.setRGB(brightness, brightness, brightness);
      mesh.setColorAt(index, _color);
    }

    for (const [type, mesh] of this.meshes) {
      mesh.count = Math.min(counts[type], this.maxDecals);
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  clearRoom(roomId) {
    if (!roomId) return;
    this.records = this.records.filter(record => record.roomId !== roomId);
  }

  reset() {
    this.records.length = 0;
    for (const mesh of this.meshes.values()) mesh.count = 0;
  }

  dispose() {
    for (const mesh of this.meshes.values()) {
      mesh.removeFromParent();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    }
    this.sharedGeometry.dispose();
    this.meshes.clear();
    this.records.length = 0;
  }
}