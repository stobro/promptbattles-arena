// ============================================================================
// src/world/level.js
// Level assembly. Builds all four rooms through their builders, owns every
// door slab (mesh + collider + open/close animation + unlock rules wired to
// the emitter's arenaCleared / bossDead events), places the arena pickups,
// drives the per-room light behaviour (corridor flicker with a director
// boost, lava-light breathing), keeps the steam emitters puffing, blends the
// exponential fog as the player crosses arena boundaries, feeds the breach
// sky shader clock and keeps ambient embers drifting around the camera.
// ============================================================================

import * as THREE from 'three';
import { LEVEL } from '../data/level.js';
import { COLORS, TUNING } from '../data/tuning.js';
import { clamp, damp, smoothstep, rand } from '../core/loop.js';
import { buildCorridor } from './corridor.js';
import { buildReactor } from './reactor.js';
import { buildFoundry } from './foundry.js';
import { buildBreach } from './breach.js';

// Per-arena fog targets keyed by the LEVEL fog colour names.
const FOG_TARGET = {
  corridor: { color: COLORS.fogCorridor, density: TUNING.render.fogDensityBase },
  reactor:  { color: COLORS.fogReactor,  density: TUNING.render.fogDensityBase * 0.9 },
  foundry:  { color: COLORS.fogFoundry,  density: TUNING.render.fogDensityFoundry },
  breach:   { color: COLORS.fogBreach,   density: TUNING.render.fogDensityBreach },
};

// Arena membership by z band of the LEVEL layout (rooms are z-contiguous).
function arenaAtZ(z) {
  if (z < -46) return 'corridor';
  if (z < -6) return 'reactor';
  if (z < 34) return 'foundry';
  return 'breach';
}

export class Level {
  constructor(ctx) {
    this.ctx = ctx;
    this.rooms = {};
    this.doors = new Map();
    this.doorList = [];
    this.time = 0;
    this.flickerBoost = 0;           // director cranks this during the tour
    this.currentArena = null;
    this._fogColor = new THREE.Color(FOG_TARGET.corridor.color);
    this._fogTarget = new THREE.Color(FOG_TARGET.corridor.color);
    this._steamAcc = [];
    this._built = false;
    this._unsubs = [];
  }

  // ------------------------------------------------------------- build ---
  build() {
    if (this._built) return this;
    const ctx = this.ctx;

    this.rooms.corridor = buildCorridor(ctx);
    this.rooms.reactor = buildReactor(ctx);
    this.rooms.foundry = buildFoundry(ctx);
    this.rooms.breach = buildBreach(ctx);
    for (const room of Object.values(this.rooms)) {
      ctx.scene.add(room.group);
    }

    // ------------------------------------------------------- door slabs --
    for (const def of LEVEL.doors) {
      const door = this._createDoor(def);
      this.doors.set(def.id, door);
      this.doorList.push(door);
    }
    // Locked doors get warning-orange status strips until they unlock.
    for (const door of this.doorList) {
      const room = door.id === 'D1' ? this.rooms.corridor
        : door.id === 'D2' ? this.rooms.reactor
        : door.id === 'D3' ? this.rooms.foundry
        : this.rooms.breach;
      door.room = room;
      if (door.frameHandle && door.frameHandle.statusLight) {
        door.statusLight = door.frameHandle.statusLight;
        door.statusLight.material = ctx.mats.get(
          door.opensWhen === 'enter' ? 'panelGlow' : 'warning');
      }
    }

    // ------------------------------------------------------- pickups -----
    if (ctx.pickups) {
      for (const arena of ['reactor', 'foundry', 'breach']) {
        const spec = LEVEL[arena];
        for (const p of spec.pickups ?? []) {
          ctx.pickups.spawn(p.type, p.pos, {
            respawn: TUNING.pickups.respawnTime,
          });
        }
      }
    }

    // ------------------------------------------------- unlock listeners --
    // The spawner announces clears; the warden announces its death. Both
    // simply unlock their door — opening follows automatically.
    this._unsubs.push(ctx.emitter.on('arenaCleared', (name) => {
      this._unlockByRule('clear:' + name);
    }));
    this._unsubs.push(ctx.emitter.on('bossDead', () => {
      this._unlockByRule('bossDead');
    }));

    // Seed steam accumulator state per nozzle.
    this._steamPoints = this.rooms.corridor.steamPoints ?? [];
    for (let i = 0; i < this._steamPoints.length; i++) {
      this._steamAcc.push(rand() * 0.5);
    }

    this._applyFog('corridor', true);
    this._built = true;
    return this;
  }

  // -------------------------------------------------------- door build ---
  _createDoor(def) {
    const ctx = this.ctx;
    const [cx, , cz] = def.center;
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(def.width, def.height, def.thickness),
      ctx.mats.get(def.id === 'EXIT' ? 'crate' : 'metal'));
    slab.castShadow = true;
    slab.receiveShadow = true;
    slab.position.set(cx, def.height / 2, cz);
    // Recessed hazard chevron strip so the slab reads as a moving bulkhead.
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(def.width * 0.86, 0.16, 0.06),
      ctx.mats.get('warning'));
    strip.position.set(0, def.height * 0.28, -def.thickness / 2 - 0.02);
    slab.add(strip);
    const strip2 = strip.clone();
    strip2.position.y = -def.height * 0.28;
    slab.add(strip2);
    ctx.scene.add(slab);

    const hw = def.width / 2 + 0.1;
    const ht = def.thickness / 2 + 0.05;
    const collider = ctx.physics.addBox(
      [cx - hw, 0, cz - ht], [cx + hw, def.height, cz + ht],
      'door', { door: true, climbable: false });

    const room = def.id === 'D1' ? null : null; // assigned after rooms exist
    const door = {
      id: def.id,
      def,
      slab,
      collider,
      center: new THREE.Vector3(cx, 0, cz),
      baseY: def.height / 2,
      opensWhen: def.opensWhen,
      unlocked: def.opensWhen === 'enter',
      state: 'closed',             // closed | opening | open
      t: 0,
      statusLight: null,
      frameHandle: null,
      room: null,
    };
    return door;
  }

  /** Bind each slab to the frame its room builder already placed. */
  _bindFrames() {
    const map = {
      D1: this.rooms.corridor.doors?.D1,
      D2: this.rooms.reactor.door,
      D3: this.rooms.foundry.door,
      EXIT: this.rooms.breach.exitDoor,
    };
    for (const door of this.doorList) {
      door.frameHandle = map[door.id] ?? null;
    }
  }

  // ------------------------------------------------------------ queries --
  getArena(name) {
    return this.rooms[name] ?? null;
  }

  get currentArenaName() {
    return this.currentArena;
  }

  // ------------------------------------------------------------- doors ---
  _unlockByRule(rule) {
    for (const door of this.doorList) {
      if (door.opensWhen === rule && !door.unlocked) {
        this.unlock(door);
      }
    }
  }

  unlock(door) {
    if (door.unlocked) return;
    door.unlocked = true;
    if (door.statusLight) {
      door.statusLight.material = this.ctx.mats.get('panelGlow');
    }
    this.openDoor(door.id);
  }

  openDoor(id) {
    const door = this.doors.get(id);
    if (!door || door.state !== 'closed') return;
    door.state = 'opening';
    door.t = 0;
    const ctx = this.ctx;
    if (ctx.audio) {
      ctx.audio.play('door', {
        pos: [door.center.x, 2, door.center.z], vol: 0.9,
      });
    }
    if (ctx.explosions) {
      ctx.explosions.shake.add(TUNING.doors.rumbleShake);
    }
    if (ctx.emitter) ctx.emitter.emit('doorOpened', door.id);
  }

  _updateDoors(dt, playerPos) {
    for (const door of this.doorList) {
      // The corridor door unlocks on approach: the base wakes up as you
      // walk towards the reactor hall.
      if (!door.unlocked && door.opensWhen === 'enter' && playerPos &&
          door.center.distanceTo(playerPos) < 5.5) {
        this.unlock(door);
      }
      if (door.state !== 'opening') continue;
      door.t += dt / TUNING.doors.openTime;
      const k = smoothstep(clamp(door.t, 0, 1));
      door.slab.position.y = door.baseY + k * TUNING.doors.openHeight;
      // Release the collider early so the player can slide under a rising
      // slab — it never descends again.
      if (door.t > 0.22) door.collider.setOpen(true);
      if (door.t >= 1) {
        door.state = 'open';
        door.slab.visible = false;   // fully retracted into the header
      }
    }
  }

  // --------------------------------------------------------------- fog ---
  _applyFog(name, instant = false) {
    const target = FOG_TARGET[name] ?? FOG_TARGET.corridor;
    this._fogTarget.set(target.color);
    if (instant) {
      this._fogColor.copy(this._fogTarget);
      this._pushFog(target.density);
      this._fogDensity = target.density;
    } else {
      this._fogDensityTarget = target.density;
    }
  }

  _pushFog(density) {
    const ctx = this.ctx;
    if (ctx.renderer && ctx.renderer.setFog) {
      ctx.renderer.setFog(this._fogColor, density);
    }
    if (ctx.postfx && ctx.postfx.setFog) {
      ctx.postfx.setFog(this._fogColor, density);
    }
  }

  _updateFog(dt, playerPos) {
    const name = arenaAtZ(playerPos.z);
    if (name !== this.currentArena) {
      this.currentArena = name;
      this._applyFog(name);
      if (this.ctx.emitter) this.ctx.emitter.emit('arenaEntered', name);
    }
    if (this._fogDensityTarget === undefined) this._fogDensityTarget = FOG_TARGET.corridor.density;
    // Blend both the colour and the density so crossing a threshold never
    // pops; the screen-space fog in post.frag mirrors the scene fog exactly.
    this._fogColor.lerp(this._fogTarget, 1 - Math.exp(-1.8 * dt));
    this._fogDensity = damp(
      this._fogDensity ?? FOG_TARGET.corridor.density,
      this._fogDensityTarget, 1.8, dt);
    this._pushFog(this._fogDensity);
  }

  // ------------------------------------------------------------ lights ---
  _updateCorridorLights(t) {
    const rig = this.rooms.corridor.lightRig ?? [];
    const boost = this.flickerBoost;
    for (const entry of rig) {
      const s = entry.seed;
      // Layered sines give an unstable fluorescent stutter; the director's
      // boost deepens the dropouts during the containment-breach beat.
      const a = Math.sin(t * 13.7 * s) * Math.sin(t * 3.1 + s * 7.1);
      const b = Math.sin(t * 31.3 * s + s) + Math.sin(t * 7.7 * s);
      let on = 1;
      const threshold = -0.72 + boost * 0.5;
      if (a < threshold) on = 0.14;
      if (b > 1.55 - boost * 0.6) on *= 0.35;
      entry.light.intensity = entry.base * on;
      if (entry.mesh && entry.mesh.material) {
        entry.mesh.material.emissiveIntensity = 2.4 * on;
      }
    }
    // The recess furnace behind the burst wall breathes with its own pulse.
    const rl = this.rooms.corridor.recessLight;
    if (rl) {
      rl.intensity = 22 * (0.8 + 0.2 * Math.sin(t * 2.1));
    }
  }

  _updateRoomLights(room, t) {
    const lights = room?.lights ?? [];
    for (const entry of lights) {
      const f = entry.flicker ?? 0;
      if (f <= 0) continue;
      const n = Math.sin(t * 5.7 + entry.base) * 0.5 +
                 Math.sin(t * 11.3 + entry.base * 2.1) * 0.5;
      entry.light.intensity = entry.base * (1 - f * 0.5 + f * 0.5 * n);
    }
  }

  // -------------------------------------------------------------- steam ---
  _updateSteam(dt) {
    const pts = this._steamPoints;
    if (!pts || !this.ctx.particles) return;
    for (let i = 0; i < pts.length; i++) {
      this._steamAcc[i] += dt;
      const interval = 0.42;
      if (this._steamAcc[i] < interval) continue;
      this._steamAcc[i] = rand() * 0.12;
      const p = pts[i];
      this.ctx.particles.spawn('smoke', [p.x, p.y, p.z], {
        count: 1,
        dir: [0, 1, 0], spread: 0.3,
        speed: [0.8, 2.2],
        size: 8, life: [0.5, 1.0],
        alpha: 0.22, color: [0.55, 0.6, 0.66],
      });
    }
  }

  // ------------------------------------------------------------ update ---
  update(dt) {
    if (!this._built) return;
    this.time += dt;
    const ctx = this.ctx;
    const playerPos = ctx.player ? ctx.player.position : null;

    this._updateDoors(dt, playerPos);
    if (playerPos) this._updateFog(dt, playerPos);

    this._updateCorridorLights(this.time);
    this._updateRoomLights(this.rooms.reactor, this.time);
    this._updateRoomLights(this.rooms.foundry, this.time);
    this._updateRoomLights(this.rooms.breach, this.time);

    // Foundry lava lights breathe harder than the generic flicker allows.
    for (const entry of this.rooms.foundry.lavaLights ?? []) {
      entry.light.intensity = entry.base *
        (0.8 + 0.2 * Math.sin(this.time * 1.9 + entry.base));
    }

    this._updateSteam(dt);

    // Breach sky shader clock.
    const sky = this.rooms.breach.sky;
    if (sky && sky.uniforms) {
      sky.uniforms.uTime.value = this.time;
    }

    // Ambient embers drift around the camera; hotter arenas feed more.
    if (ctx.particles && ctx.camera) {
      const rate = this.currentArena === 'foundry' || this.currentArena === 'breach'
        ? TUNING.fx.emberAmbientRate * 1.8
        : TUNING.fx.emberAmbientRate * 0.7;
      ctx.particles.ambientEmbers(ctx.camera.position, dt, rate);
    }
  }

  /** Bind frames after all rooms exist (called at the end of build()). */
  bind() {
    this._bindFrames();
    for (const door of this.doorList) {
      if (door.frameHandle && door.frameHandle.statusLight) {
        door.statusLight = door.frameHandle.statusLight;
        door.statusLight.material = this.ctx.mats.get(
          door.unlocked ? 'panelGlow' : 'warning');
      }
    }
    return this;
  }

  dispose() {
    for (const un of this._unsubs) un();
    this._unsubs.length = 0;
  }
}