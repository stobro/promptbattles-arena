// ============================================================================
// src/entities/pickups.js
// Health, armour and ammo pickups.
//  - every pickup type has its own small built-from-geometry model with an
//    emissive glow material (bloom picks it up), spinning and bobbing
//  - magnet pull: inside TUNING.pickups.magnetRadius the item accelerates to
//    the player, so glory-kill health bursts vacuum in during a sprint
//  - collection respects caps (full health / armour / ammo leaves the item)
//  - static arena pickups respawn on a timer; dynamic drops (glory bursts,
//    demon drop tables) are physical: they scatter with velocity, bounce on
//    the floor found by a physics raycast, and despawn after their lifetime
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import { rand, randRange, clamp, damp } from '../core/loop.js';

const PK = TUNING.pickups;

// type -> { build(matsCache), apply(ctx), sfx, capped(ctx) }
const TYPES = {
  healthSmall: {
    color: 0x46ff8e,
    build: (c) => c.cross(0.16),
    apply: (ctx) => ctx.player.heal(PK.healthSmall),
    capped: (ctx) => ctx.player.health >= TUNING.player.maxHealth,
    sfx: 'pickupHealth',
  },
  healthLarge: {
    color: 0x46ff8e,
    build: (c) => c.cross(0.24),
    apply: (ctx) => ctx.player.heal(PK.healthLarge),
    capped: (ctx) => ctx.player.health >= TUNING.player.maxHealth,
    sfx: 'pickupHealth',
  },
  armorShard: {
    color: COLORS.hudArmor,
    build: (c) => c.shard(0.17),
    apply: (ctx) => ctx.player.addArmor(PK.armorShard),
    capped: (ctx) => ctx.player.armor >= TUNING.player.maxArmor,
    sfx: 'pickupArmor',
  },
  armorLarge: {
    color: COLORS.hudArmor,
    build: (c) => c.shard(0.26),
    apply: (ctx) => ctx.player.addArmor(PK.armorLarge),
    capped: (ctx) => ctx.player.armor >= TUNING.player.maxArmor,
    sfx: 'pickupArmor',
  },
  ammoShells: {
    color: COLORS.warning,
    build: (c) => c.shellBox(),
    apply: (ctx) => ctx.weapons.addAmmo('shells', PK.ammoShells),
    capped: (ctx) => ctx.weapons.getAmmo('shells') >= 60,
    sfx: 'pickupAmmo',
  },
  ammoCells: {
    color: COLORS.plasmaBolt,
    build: (c) => c.cell(),
    apply: (ctx) => ctx.weapons.addAmmo('cells', PK.ammoCells),
    capped: (ctx) => ctx.weapons.getAmmo('cells') >= 300,
    sfx: 'pickupAmmo',
  },
  ammoRockets: {
    color: 0xffd9a0,
    build: (c) => c.rocket(),
    apply: (ctx) => ctx.weapons.addAmmo('rockets', PK.ammoRockets),
    capped: (ctx) => ctx.weapons.getAmmo('rockets') >= 20,
    sfx: 'pickupAmmo',
  },
};

// --------------------------------------------------------- model builder --
class PickupModels {
  constructor() {
    this.mats = new Map();
  }
  _mat(colorHex) {
    let m = this.mats.get(colorHex);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: 0x101418,
        emissive: new THREE.Color(colorHex),
        emissiveIntensity: 1.7,
        metalness: 0.35,
        roughness: 0.35,
      });
      this.mats.set(colorHex, m);
    }
    return m;
  }
  _mesh(geo, colorHex) {
    const m = new THREE.Mesh(geo, this._mat(colorHex));
    m.castShadow = false;
    m.receiveShadow = false;
    return m;
  }
  cross(s) {
    const g = new THREE.Group();
    const a = this._mesh(new THREE.BoxGeometry(s * 2.1, s * 0.7, s * 0.7), TYPES.healthSmall.color);
    const b = this._mesh(new THREE.BoxGeometry(s * 0.7, s * 0.7, s * 2.1), TYPES.healthSmall.color);
    g.add(a, b);
    return g;
  }
  shard(s) {
    const g = new THREE.Group();
    const core = this._mesh(new THREE.OctahedronGeometry(s, 0), COLORS.hudArmor);
    core.scale.y = 1.4;
    const ring = this._mesh(new THREE.TorusGeometry(s * 1.25, s * 0.09, 6, 18), COLORS.hudArmor);
    ring.rotation.x = Math.PI / 2;
    g.add(core, ring);
    return g;
  }
  shellBox() {
    const g = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const sh = this._mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 6), COLORS.warning);
      sh.position.set((i - 1) * 0.11, 0, 0);
      sh.rotation.z = Math.PI / 2;
      g.add(sh);
    }
    const crate = this._mesh(new THREE.BoxGeometry(0.34, 0.14, 0.16), 0x7c5236);
    crate.position.y = -0.12;
    g.add(crate);
    return g;
  }
  cell() {
    const g = new THREE.Group();
    const body = this._mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.3, 8), COLORS.plasmaBolt);
    const cap = this._mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 8), 0x2a6c85);
    cap.position.y = 0.16;
    g.add(body, cap);
    return g;
  }
  rocket() {
    const g = new THREE.Group();
    const body = this._mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 8), 0xffd9a0);
    const nose = this._mesh(new THREE.ConeGeometry(0.07, 0.14, 8), COLORS.warning);
    nose.position.y = 0.22;
    g.add(body, nose);
    return g;
  }
}

// ============================================================== Pickups ==
export class Pickups {
  constructor(ctx) {
    this.ctx = ctx;
    this.models = new PickupModels();
    this.items = [];
    this.freeByType = new Map();
    this._tmp = new THREE.Vector3();
  }

  _buildMesh(type) {
    const def = TYPES[type];
    const mesh = def.build(this.models);
    this.ctx.scene.add(mesh);
    return mesh;
  }

  /**
   * Spawn a pickup. opts: { respawn (static timer, default 0 = no respawn),
   * dynamic (physical drop), vel ([3] launch velocity) }.
   */
  spawn(type, pos, opts = {}) {
    const def = TYPES[type];
    if (!def) {
      console.warn('[Pickups] unknown type "' + type + '"');
      return null;
    }

    // Recycle a retired mesh of this type if one is parked.
    let mesh = null;
    const free = this.freeByType.get(type);
    if (free && free.length) {
      mesh = free.pop();
      mesh.visible = true;
    } else {
      mesh = this._buildMesh(type);
    }

    const item = {
      type, def, mesh,
      base: new THREE.Vector3(
        pos.x !== undefined ? pos.x : pos[0],
        pos.y !== undefined ? pos.y : pos[1],
        pos.z !== undefined ? pos.z : pos[2]),
      pos: new THREE.Vector3(),
      vel: opts.vel ? new THREE.Vector3(...opts.vel) : null,
      bobPhase: rand() * 6.28,
      spin: rand() * 6.28,
      respawn: opts.respawn ?? 0,
      timer: 0,
      active: true,
      dynamic: !!opts.dynamic,
      settled: !opts.dynamic,
      life: opts.dynamic ? PK.lifetimeDynamic : Infinity,
      floorY: 0,
    };
    item.pos.copy(item.base);
    mesh.position.copy(item.pos);
    mesh.visible = true;

    // Dynamic drops find their landing height once.
    if (item.dynamic) {
      const hit = this.ctx.physics.raycast(
        this._tmp.set(item.pos.x, item.pos.y + 1.5, item.pos.z),
        new THREE.Vector3(0, -1, 0), 30);
      item.floorY = hit ? hit.point.y + 0.35 : 0.35;
    }
    this.items.push(item);
    return item;
  }

  /**
   * Spray a burst of pickups outward from a point (glory kills, drop rolls).
   * types: array of type names, one item each.
   */
  burst(pos, types) {
    const p = Array.isArray(pos) || pos.isVector3 ? pos : [pos.x, pos.y, pos.z];
    for (const type of types) {
      const a = rand() * Math.PI * 2;
      this.spawn(type, p, {
        dynamic: true,
        vel: [
          Math.cos(a) * PK.gloryBurstSpeed * randRange(0.5, 1),
          PK.gloryBurstSpeed * randRange(0.6, 1.1),
          Math.sin(a) * PK.gloryBurstSpeed * randRange(0.5, 1),
        ],
      });
    }
    // Soft glow sparkle so the shower reads from across the arena.
    this.ctx.particles?.spawn('ember', [p[0] ?? p.x, p[1] ?? p.y, p[2] ?? p.z], {
      count: 10, speed: [1, 4], life: [0.3, 0.8], size: 6,
      color: [0.5, 1.6, 0.8],
    });
  }

  _retire(item) {
    item.active = false;
    item.mesh.visible = false;
    let free = this.freeByType.get(item.type);
    if (!free) {
      free = [];
      this.freeByType.set(item.type, free);
    }
    free.push(item.mesh);
  }

  _collect(item) {
    const ctx = this.ctx;
    if (item.def.capped(ctx)) return false;   // full: leave it on the floor
    item.def.apply(ctx);
    if (ctx.audio) {
      ctx.audio.play(item.def.sfx, { pos: [item.pos.x, item.pos.y, item.pos.z], vol: 0.85 });
    }
    if (ctx.particles) {
      ctx.particles.spawn('ember', [item.pos.x, item.pos.y, item.pos.z], {
        count: 6, speed: [0.8, 2.6], life: [0.2, 0.6], size: 6,
      });
    }
    return true;
  }

  // ------------------------------------------------------------- update --
  update(dt) {
    const ctx = this.ctx;
    const player = ctx.player;
    const playerPos = player && !player.dead
      ? this._tmp.set(
        player.position.x, player.position.y + 0.9, player.position.z)
      : null;

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];

      if (!item.active) {
        // Respawn clock for static arena pickups.
        if (item.respawn > 0) {
          item.timer += dt;
          if (item.timer >= item.respawn) {
            item.active = true;
            item.mesh.visible = true;
            item.pos.copy(item.base);
            if (ctx.particles) {
              ctx.particles.spawn('ember', [item.base.x, item.base.y, item.base.z], {
                count: 5, speed: [0.5, 1.6], life: [0.25, 0.6], size: 6,
              });
            }
          }
        }
        continue;
      }

      // -------------------------------------------------------- physics --
      if (item.dynamic && !item.settled) {
        item.vel.y -= 18 * dt;
        item.pos.addScaledVector(item.vel, dt);
        if (item.pos.y < item.floorY && item.vel.y < 0) {
          item.pos.y = item.floorY;
          item.vel.y = Math.abs(item.vel.y) * 0.35;
          item.vel.x *= 0.6;
          item.vel.z *= 0.6;
          if (Math.abs(item.vel.y) < 0.7) item.settled = true;
        }
        item.life -= dt;
        if (item.life <= 0) {
          this._retire(item);
          this.items.splice(i, 1);
          continue;
        }
        // Blink during the last seconds so the despawn never surprises.
        if (item.life < 3) {
          item.mesh.visible = Math.sin(item.life * 14) > -0.2;
        }
      }

      // --------------------------------------------------------- magnet --
      if (playerPos) {
        const dx = playerPos.x - item.pos.x;
        const dy = playerPos.y - item.pos.y;
        const dz = playerPos.z - item.pos.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < PK.magnetRadius && !item.def.capped(ctx)) {
          const pull = PK.magnetSpeed * dt / Math.max(0.25, d);
          item.pos.x += dx * pull;
          item.pos.y += dy * pull;
          item.pos.z += dz * pull;
          item.settled = true;    // magnet overrides drop physics
        }
        // ------------------------------------------------------ collect --
        if (d < 1.05) {
          if (this._collect(item)) {
            if (item.respawn > 0) {
              item.active = false;
              item.mesh.visible = false;
              item.timer = 0;
            } else {
              this._retire(item);
              this.items.splice(i, 1);
            }
            continue;
          }
        }
      }

      // ----------------------------------------------------- presentation --
      item.spin += dt * PK.spinSpeed;
      const bob = Math.sin(item.bobPhase += dt * PK.bobFreq) * PK.bobAmp;
      item.mesh.position.set(item.pos.x, item.pos.y + bob, item.pos.z);
      item.mesh.rotation.y = item.spin;
    }
  }

  /** Wipe everything (tour loop reset). */
  clear() {
    for (const item of this.items) this._retire(item);
    this.items.length = 0;
  }
}