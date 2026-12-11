// ============================================================================
// src/ai/spawner.js
// Wave director for free play and the tour. Consumes data/waves.js:
//  - startArena(name) arms an arena: its wave list (or the compact tour
//    composition when tourMode is on), the first wave's delay, and a music
//    intensity bump
//  - waves enqueue per-unit spawn entries distributed round-robin across the
//    room's portal pads; a short spawn interval staggers the pour so demons
//    trickle through with a teleport flash (pooled point lights + ember
//    bursts + ignition audio)
//  - trickles reinforce a living wave on their `every` cadence up to `max`
//  - a wave finishes when its queue is drained AND no living enemy remains;
//    the next wave arms after its delay, else the arena's clear path runs:
//    breach spawns the warden (unless already spawned by the director) and
//    only clears on 'bossDead'; the others emit 'arenaCleared' immediately
//    (Level.unlock listens for that and opens the onward door)
//  - this.enemies is the single live list the weapons, glory-kill targeting
//    and radial damage all read; spawner.update() steps every enemy
//  - spawnEnemy()/spawnBoss()/clearAll() are the handles the director drives
//    during the scripted tour
// The pooled portal lights are created ONCE at startup and stay permanently
// in the scene (intensity 0 when idle): toggling a light's visibility changes
// the scene's light count and forces every shader to recompile, so the flash
// slots are faded through intensity only — the light count never changes
// during play.
// ============================================================================

import * as THREE from 'three';
import { WAVES, CLEAR_RULES } from '../data/waves.js';
import { TUNING, COLORS } from '../data/tuning.js';
import { rand, randRange, TAU } from '../core/loop.js';
import { Imp } from './imp.js';
import { Brute } from './brute.js';
import { FireSkull } from './skull.js';
import { Warden } from './warden.js';

const SPAWN_INTERVAL = 0.32;      // seconds between units of one wave
const PORTAL_LIGHTS = 4;

// Arena name -> music intensity.
const ARENA_INTENSITY = { reactor: 2, foundry: 3, breach: 4 };

export class Spawner {
  constructor(ctx) {
    this.ctx = ctx;
    this.enemies = [];            // every living demon (single source list)
    this.arena = null;
    this.waveList = [];
    this.waveIdx = -1;
    this.waitingNext = true;
    this.delayT = 0;
    this.queue = [];              // pending spawn entries { type, portalIdx }
    this.spawnT = 0;
    this.trickles = [];           // [{ def, timer, left }]
    this.clearedSet = new Set();
    this.tourMode = false;
    this.boss = null;
    this.bossSpawned = false;
    this.bossDelayT = -1;
    this.bossDeadFlag = false;

    // Teleport portal flashes: pooled lights created once and ALWAYS
    // visible (intensity 0 at rest). Fading via intensity only keeps the
    // scene's light count constant, so no shader ever recompiles when a
    // wave pours in. Decayed every update.
    this.portalLights = [];
    for (let i = 0; i < PORTAL_LIGHTS; i++) {
      const light = new THREE.PointLight(COLORS.fireball, 0, 13, 2);
      light.visible = true;
      ctx.scene.add(light);
      this.portalLights.push({ light, life: 0 });
    }

    this._unsubs = [];
    if (ctx.emitter) {
      this._unsubs.push(ctx.emitter.on('bossDead', () => {
        this.bossDeadFlag = true;
      }));
    }
  }

  // ------------------------------------------------------------ arenas ---
  /** Arm an arena's wave list. Tour mode uses the compact composition. */
  startArena(name) {
    const ctx = this.ctx;
    this.arena = name;
    this.clearedSet.delete(name);
    this.queue.length = 0;
    this.trickles.length = 0;
    this.waveIdx = -1;
    this.waitingNext = true;
    this.waveList = this.tourMode
      ? this._tourWaves(name)
      : (WAVES[name] ?? []).slice();
    this.delayT = this.waveList.length ? this.waveList[0].delay : 0;
    this.bossDelayT = -1;
    if (ctx.music && ARENA_INTENSITY[name]) {
      ctx.music.setIntensity(ARENA_INTENSITY[name]);
    }
  }

  /** Compact single-wave composition for the director's scripted beats. */
  _tourWaves(name) {
    const comp = WAVES.tour[name];
    if (!comp) return (WAVES[name] ?? []).slice();
    const enemies = [];
    for (const [type, count] of Object.entries(comp)) {
      if (count > 0) enemies.push({ type, count, portals: 'all' });
    }
    return [{
      name: 'tour:' + name,
      delay: 0.5,
      announce: null,
      enemies,
      trickles: [],
    }];
  }

  setTourMode(on) {
    this.tourMode = !!on;
  }

  /** True once an arena's clear rules are satisfied. */
  cleared(name) {
    return this.clearedSet.has(name);
  }

  // ------------------------------------------------------------ portals ---
  _portals() {
    const room = this.ctx.level?.getArena(this.arena);
    return room?.spawnPortals ?? [];
  }

  _portalPos(entry) {
    const portals = this._portals();
    if (!portals.length) {
      return [randRange(-4, 4), 0.5, randRange(-4, 4)];
    }
    const idx = entry.portalIdx % portals.length;
    const p = portals[idx];
    // Small scatter so a wave never stacks demons on one pad.
    return [p.x + randRange(-0.7, 0.7), (p.y ?? 0) + 0.4, p.z + randRange(-0.7, 0.7)];
  }

  _flashPortal(pos) {
    const ctx = this.ctx;
    let slot = this.portalLights.find((s) => s.life <= 0) ?? this.portalLights[0];
    slot.life = 0.35;
    slot.light.position.set(pos[0], pos[1] + 1.1, pos[2]);
    slot.light.intensity = 70;
    if (ctx.particles) {
      ctx.particles.spawn('ember', [pos[0], pos[1] + 0.8, pos[2]], {
        count: 12, dir: [0, 1, 0], spread: 1.2, speed: [1.5, 4.5],
        life: [0.3, 0.9], size: 7,
      });
      ctx.particles.spawn('smoke', [pos[0], pos[1] + 0.4, pos[2]], {
        count: 2, dir: [0, 1, 0], spread: 0.5, speed: [0.5, 1.5],
        size: 16, alpha: 0.25, color: [0.3, 0.1, 0.05],
      });
    }
    if (ctx.audio) {
      ctx.audio.play('fireball', {
        pos: [pos[0], pos[1], pos[2]], vol: 0.4, rate: 1.6,
      });
    }
  }

  _updatePortalLights(dt) {
    for (const slot of this.portalLights) {
      if (slot.life <= 0) continue;
      slot.life -= dt;
      const k = Math.max(0, slot.life / 0.35);
      slot.light.intensity = 70 * k * k;
      if (slot.life <= 0) {
        slot.light.intensity = 0;
      }
    }
  }

  // ------------------------------------------------------------- spawns --
  /**
   * Instantiate one demon at a world position. type: 'imp' | 'brute' |
   * 'skull'. Returns the enemy (the director holds these for scripted kills).
   * A failing constructor never takes the simulation down with it: the
   * entry is logged and skipped so waves keep flowing.
   */
  spawnEnemy(type, pos, opts = {}) {
    const ctx = this.ctx;
    let e = null;
    try {
      switch (type) {
        case 'imp': e = new Imp(ctx, pos); break;
        case 'brute': e = new Brute(ctx, pos); break;
        case 'skull': e = new FireSkull(ctx, pos); break;
        default:
          console.warn('[Spawner] unknown enemy type "' + type + '"');
          return null;
      }
    } catch (err) {
      console.warn('[Spawner] spawn "' + type + '" failed:', err);
      return null;
    }
    this.enemies.push(e);
    if (!opts.silent) this._flashPortal(pos);
    return e;
  }

  /** Bring out the warden (director or clear-path trigger). */
  spawnBoss() {
    if (this.bossSpawned || this.boss) return this.boss;
    this.bossSpawned = true;
    this.bossDelayT = -1;
    const w = new Warden(this.ctx);
    this.boss = w;
    this.enemies.push(w);
    w.rise();
    return w;
  }

  // ------------------------------------------------------------- waves ---
  _enqueueNext() {
    const ctx = this.ctx;
    this.waveIdx++;
    const wave = this.waveList[this.waveIdx];
    if (!wave) return;
    this.waitingNext = false;
    this.spawnT = 0.15;

    // Expand the composition into per-unit entries, portals round-robin.
    const portals = this._portals();
    let rr = 0;
    for (const entry of wave.enemies) {
      for (let n = 0; n < entry.count; n++) {
        let idx;
        if (entry.portals === 'all' || !entry.portals?.length) {
          idx = rr % Math.max(1, portals.length);
        } else {
          idx = entry.portals[rr % entry.portals.length];
        }
        this.queue.push({ type: entry.type, portalIdx: idx });
        rr++;
      }
    }
    this.trickles = (wave.trickles ?? []).map((t) => ({
      def: t, timer: 0, left: t.max,
    }));

    if (wave.announce && ctx.hud) {
      ctx.hud.caption(wave.announce, 2.2);
    }
    if (ctx.audio && wave.announce) {
      ctx.audio.play('ui', { vol: 0.6 });
    }
  }

  _livingCount() {
    let n = 0;
    for (const e of this.enemies) {
      if (e && !e.dead) n++;
    }
    return n;
  }

  _updateWaves(dt) {
    if (!this.arena || this.clearedSet.has(this.arena)) return;

    // Boss spawn countdown after the breach waves fall.
    if (this.bossDelayT > 0) {
      this.bossDelayT -= dt;
      if (this.bossDelayT <= 0) {
        this.bossDelayT = -1;
        this.spawnBoss();
      }
    }

    const living = this._livingCount();

    // Arming delay between waves.
    if (this.waitingNext) {
      if (this.waveList.length === 0) return;
      this.delayT -= dt;
      if (this.delayT <= 0) this._enqueueNext();
      return;
    }

    // Staggered pour from the portals.
    if (this.queue.length) {
      this.spawnT -= dt;
      while (this.spawnT <= 0 && this.queue.length) {
        this.spawnT += SPAWN_INTERVAL;
        const entry = this.queue.shift();
        this.spawnEnemy(entry.type, this._portalPos(entry));
      }
      return;
    }

    // Trickles: reinforce while the wave still lives.
    if (living > 0) {
      for (const tr of this.trickles) {
        if (tr.left <= 0) continue;
        tr.timer += dt;
        if (tr.timer >= tr.def.every) {
          tr.timer = 0;
          tr.left--;
          const portals = this._portals();
          const idx = tr.def.portals
            ? tr.def.portals[Math.floor(rand() * tr.def.portals.length)]
            : Math.floor(rand() * Math.max(1, portals.length));
          this.spawnEnemy(tr.def.type, this._portalPos({ portalIdx: idx }));
        }
      }
      return;
    }

    // Wave finished (queue drained, everyone dead): next wave or clear path.
    if (this.waveIdx + 1 < this.waveList.length) {
      this.waitingNext = true;
      this.delayT = this.waveList[this.waveIdx + 1].delay;
      this.trickles.length = 0;
    } else {
      // All waves spent.
      if (this.arena === 'breach') {
        if (!this.bossSpawned && this.bossDelayT < 0 && !this.bossDeadFlag) {
          this.bossDelayT = 2.2;
        }
      }
      this._checkCleared(living);
    }
  }

  /** Evaluate the arena's clear rules; fire 'arenaCleared' once. */
  _checkCleared(living) {
    if (!this.arena || this.clearedSet.has(this.arena)) return;
    const rule = CLEAR_RULES[this.arena] ??
      { allWaves: true, noLiveEnemies: true };
    const wavesDone = !this.waitingNext && this.waveIdx + 1 >= this.waveList.length;
    if (rule.allWaves && !wavesDone) return;
    if (rule.noLiveEnemies && living > 0) return;
    if (rule.bossDead && !this.bossDeadFlag) return;

    this.clearedSet.add(this.arena);
    if (this.ctx.emitter) {
      this.ctx.emitter.emit('arenaCleared', this.arena);
    }
    if (this.ctx.hud) {
      this.ctx.hud.caption('ARENA CLEARED', 2.0);
    }
    if (this.ctx.audio) {
      this.ctx.audio.play('ui', { vol: 0.8 });
    }
  }

  // ------------------------------------------------------------- update --
  update(dt) {
    this._updateWaves(dt);
    this._checkCleared(this._livingCount());

    // Step every demon; splice released rigs.
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e) {
        this.enemies.splice(i, 1);
        continue;
      }
      try {
        e.update(dt);
      } catch (err) {
        console.warn('[Spawner] enemy update failed:', err);
        try { e.destroy(); } catch (e2) { /* already gone */ }
        this.enemies.splice(i, 1);
        continue;
      }
      if (e.removed) {
        if (e === this.boss) this.boss = null;
        this.enemies.splice(i, 1);
      }
    }

    this._updatePortalLights(dt);
  }

  /** Total wipe (tour loop reset / teardown). */
  clearAll() {
    for (const e of this.enemies) {
      try { e.destroy(); } catch (err) { /* already gone */ }
    }
    this.enemies.length = 0;
    this.boss = null;
    this.bossSpawned = false;
    this.bossDeadFlag = false;
    this.bossDelayT = -1;
    this.queue.length = 0;
    this.trickles.length = 0;
    this.waveList = [];
    this.waveIdx = -1;
    this.waitingNext = true;
    this.arena = null;
    this.clearedSet.clear();
    for (const slot of this.portalLights) {
      slot.life = 0;
      slot.light.intensity = 0;
    }
  }

  dispose() {
    for (const un of this._unsubs) un();
    this._unsubs.length = 0;
  }
}