// ============================================================================
// src/fx/decals.js
// Decal manager: scorch marks, bullet holes and blood splats as projected
// quads lying on surfaces. A fixed ring buffer of TUNING.fx.maxDecals slots
// recycles oldest-first; every decal fades out over its tail seconds so the
// battlefield stays readable. Alphas are painted once into canvases:
//  - scorch: charred blotch, feathered soot edge, hot rim flecks
//  - bullethole: punched dark core, radial cracks, bare-metal ring
//  - bloodsplat: irregular red splat with satellite droplets
// Placement re-projects onto the true surface with a physics raycast when a
// physics world is available, so decals never hang in mid-air on corners.
// ============================================================================

import * as THREE from 'three';
import { TUNING } from '../data/tuning.js';
import { makeRng, rand, randRange, TAU } from '../core/loop.js';

// --------------------------------------------------------- canvas painting
function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

/** Scorch mark: soft charred centre with noisy feathered edge. */
function paintScorch(size = 128) {
  const rng = makeRng(101);
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  // Soot body: layered dark blobs with jittered radii.
  for (let i = 0; i < 26; i++) {
    const a = rng() * TAU;
    const r = rng() * size * 0.16;
    const x = cx + Math.cos(a) * r;
    const y = cx + Math.sin(a) * r;
    const rad = size * (0.12 + rng() * 0.2);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(12,10,8,0.5)');
    g.addColorStop(0.7, 'rgba(14,11,8,0.22)');
    g.addColorStop(1, 'rgba(14,11,8,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  // Feathered streak arms radiating outwards (blast directionality).
  for (let i = 0; i < 14; i++) {
    const a = rng() * TAU;
    const len = size * (0.2 + rng() * 0.28);
    ctx.save();
    ctx.translate(cx, cx);
    ctx.rotate(a);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, 'rgba(10,8,6,0.4)');
    g.addColorStop(1, 'rgba(10,8,6,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, -size * 0.02, len, size * 0.04);
    ctx.restore();
  }
  // Faint surviving ember flecks near the rim.
  for (let i = 0; i < 18; i++) {
    const a = rng() * TAU;
    const r = size * (0.2 + rng() * 0.24);
    ctx.fillStyle = `rgba(255,${90 + rng() * 60 | 0},20,${0.25 + rng() * 0.4})`;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cx + Math.sin(a) * r, 1 + rng() * 2.2, 0, TAU);
    ctx.fill();
  }
  return c;
}

/** Bullet hole: punched core, cracks, bright bare-metal rim. */
function paintBulletHole(size = 64) {
  const rng = makeRng(202);
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  // Bare-metal displaced rim.
  const rim = ctx.createRadialGradient(cx, cx, size * 0.1, cx, cx, size * 0.42);
  rim.addColorStop(0, 'rgba(190,195,200,0.85)');
  rim.addColorStop(0.5, 'rgba(120,124,130,0.4)');
  rim.addColorStop(1, 'rgba(90,92,96,0)');
  ctx.fillStyle = rim;
  ctx.beginPath();
  ctx.arc(cx, cx, size * 0.42, 0, TAU);
  ctx.fill();
  // Dark punched core.
  const core = ctx.createRadialGradient(cx, cx, 0, cx, cx, size * 0.18);
  core.addColorStop(0, 'rgba(8,8,9,1)');
  core.addColorStop(0.75, 'rgba(15,14,14,0.9)');
  core.addColorStop(1, 'rgba(20,18,17,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cx, size * 0.2, 0, TAU);
  ctx.fill();
  // Radial stress cracks.
  ctx.strokeStyle = 'rgba(30,28,26,0.55)';
  for (let i = 0; i < 5; i++) {
    const a = rng() * TAU;
    const len = size * (0.2 + rng() * 0.22);
    ctx.lineWidth = 0.8 + rng();
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * size * 0.12, cx + Math.sin(a) * size * 0.12);
    ctx.lineTo(cx + Math.cos(a) * len, cx + Math.sin(a) * len);
    ctx.stroke();
  }
  return c;
}

/** Blood splat: irregular main blot + satellite droplets. */
function paintBlood(size = 128) {
  const rng = makeRng(303);
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  // Main irregular blob from overlapping circles.
  for (let i = 0; i < 12; i++) {
    const a = rng() * TAU;
    const r = rng() * size * 0.13;
    const x = cx + Math.cos(a) * r;
    const y = cx + Math.sin(a) * r;
    const rad = size * (0.1 + rng() * 0.14);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(96,10,7,0.9)');
    g.addColorStop(0.6, 'rgba(70,7,5,0.55)');
    g.addColorStop(1, 'rgba(60,6,4,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fill();
  }
  // Satellite droplets flung outward.
  for (let i = 0; i < 26; i++) {
    const a = rng() * TAU;
    const r = size * (0.24 + rng() * 0.24);
    const x = cx + Math.cos(a) * r;
    const y = cx + Math.sin(a) * r;
    ctx.fillStyle = `rgba(${80 + rng() * 40 | 0},8,5,${0.4 + rng() * 0.5})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 1 + rng() * 3.4, 1 + rng() * 2.4, a, 0, TAU);
    ctx.fill();
  }
  return c;
}

// --------------------------------------------------------------- decal mgr
const TYPES = {
  scorch:     { painter: paintScorch,     baseOpacity: 0.88, size: [1.4, 2.2], life: TUNING.fx.decalFadeTime },
  bullethole: { painter: paintBulletHole, baseOpacity: 0.95, size: [0.22, 0.3], life: TUNING.fx.decalFadeTime * 0.8 },
  bloodsplat: { painter: paintBlood,       baseOpacity: 0.9,  size: [0.8, 1.6], life: TUNING.fx.decalFadeTime * 0.9 },
};

export class Decals {
  constructor(scene, physics) {
    this.scene = scene;
    this.physics = physics;
    this.max = TUNING.fx.maxDecals;
    this.cursor = 0;

    // Shared texture per type (painted once).
    this.textures = {};
    for (const [name, def] of Object.entries(TYPES)) {
      const tex = new THREE.CanvasTexture(def.painter());
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      this.textures[name] = tex;
    }

    // Pre-allocate the whole ring buffer up front: one quad mesh per slot,
    // material cloned per slot so each decal fades independently.
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.items = [];
    this.group = new THREE.Group();
    this.group.name = 'decals';
    scene.add(this.group);
    for (let i = 0; i < this.max; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.textures.scorch,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: true,
      });
      const mesh = new THREE.Mesh(this.geometry, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.items.push({ mesh, mat, age: 0, life: 1, baseOpacity: 1, alive: false });
    }

    this._n = new THREE.Vector3();
    this._fwd = new THREE.Vector3(0, 0, 1);
    this._q = new THREE.Quaternion();
    this._qSpin = new THREE.Quaternion();
    this._origin = new THREE.Vector3();
    this._dir = new THREE.Vector3();
  }

  /**
   * Place a decal of `type` ('scorch' | 'bullethole' | 'bloodsplat') at pos
   * with the surface normal. size is optional (defaults per type with
   * variance). The physics world re-projects the quad onto the surface.
   */
  add(type, pos, normal, size) {
    const def = TYPES[type];
    if (!def) {
      console.warn('[Decals] unknown type "' + type + '"');
      return;
    }
    const p = pos.isVector3 ? pos : this._n.set(pos[0], pos[1], pos[2]);
    const nrm = normal.isVector3
      ? normal.clone()
      : new THREE.Vector3(normal[0], normal[1], normal[2]);
    if (nrm.lengthSq() < 0.0001) nrm.set(0, 1, 0);
    nrm.normalize();

    // Re-project onto the true surface when physics exists: cast from just
    // above the point back down along the normal.
    let point = p.clone();
    if (this.physics && this.physics.raycast) {
      this._origin.copy(p).addScaledVector(nrm, 0.4);
      this._dir.copy(nrm).multiplyScalar(-1);
      const hit = this.physics.raycast(this._origin, this._dir, 0.9);
      if (hit && hit.point) {
        point = hit.point.isVector3 ? hit.point.clone() : new THREE.Vector3(...hit.point);
        if (hit.normal) {
          const hn = hit.normal.isVector3 ? hit.normal : new THREE.Vector3(...hit.normal);
          if (hn.lengthSq() > 0.0001) nrm.copy(hn).normalize();
        }
      }
    }

    // Ring-buffer slot.
    const item = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;

    // Orient the quad to face along the normal, spun randomly about it.
    this._q.setFromUnitVectors(this._fwd, nrm);
    this._qSpin.setFromAxisAngle(this._fwd, rand() * TAU);
    item.mesh.quaternion.copy(this._q).multiply(this._qSpin);

    // Sit just proud of the surface to avoid z-fighting.
    item.mesh.position.copy(point).addScaledVector(nrm, 0.012 + rand() * 0.008);
    const s = size ?? randRange(def.size[0], def.size[1]);
    item.mesh.scale.set(s, s, 1);

    item.mat.map = this.textures[type];
    item.mat.needsUpdate = true;
    item.baseOpacity = def.baseOpacity * randRange(0.85, 1);
    item.mat.opacity = item.baseOpacity;
    item.age = 0;
    item.life = def.life * randRange(0.85, 1.1);
    item.alive = true;
    item.mesh.visible = true;
  }

  update(dt) {
    for (const item of this.items) {
      if (!item.alive) continue;
      item.age += dt;
      const remain = item.life - item.age;
      if (remain <= 0) {
        item.alive = false;
        item.mesh.visible = false;
        item.mat.opacity = 0;
        continue;
      }
      // Hold full strength, then fade over the last 6 seconds.
      if (remain < 6) {
        item.mat.opacity = item.baseOpacity * (remain / 6);
      }
    }
  }

  /** Instantly clear every decal (tour loop reset). */
  clear() {
    for (const item of this.items) {
      item.alive = false;
      item.mesh.visible = false;
      item.mat.opacity = 0;
    }
  }
}