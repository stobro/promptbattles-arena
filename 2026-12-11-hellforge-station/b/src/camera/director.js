// ============================================================================
// src/camera/director.js
// Director mode: the 60-second scripted tour of Hellforge Station.
// Consumes the TOUR timeline from data/director.js. Every beat carries a start
// time, duration, caption, an action key and optional camera keyframes; the
// director fires beats once as the clock crosses them, eases the camera
// between keyframes with a smoothstep curve (look-at eased the same way),
// dispatches captions to the HUD and interprets each action by driving the
// SAME live systems free play uses — the spawner, weapons, explosions,
// particles, the burst wall, the warden, slow motion and the exit light —
// so the tour is a real, playable-in-parallel slice of the game, not a
// rendered movie.
// Choreography spawns demons RELATIVE TO THE CAMERA (in front of the lens,
// along the current aim), so every scripted kill, charge and glory execution
// happens in frame instead of behind walls or off-screen. During autoFire
// beats the invisible player anchor's yaw/pitch track the camera and the
// weapon system genuinely fires along the aim: recoil, muzzle light, tracers,
// impact sparks and gore are all the real systems doing their real work.
// Beats and scheduled callbacks are fault-isolated: a beat is marked fired
// BEFORE its handler runs and handlers run inside try/catch, so one failing
// choreography step can never re-fire every frame and freeze the tour.
// At 60 s everything resets (enemies, projectiles, particles, decals, exit
// glow, boss bar, the burst wall, timescale) and the tour begins again.
// stopTour() hands control back to the player at the corridor mouth.
// ============================================================================

import * as THREE from 'three';
import { TOUR } from '../data/director.js';
import { LEVEL } from '../data/level.js';
import { TUNING } from '../data/tuning.js';
import { clamp, damp, lerp, smoothstep, randRange } from '../core/loop.js';

// Camera shake scratch applied on top of every scripted pose so explosions
// and slams still punch the frame during the glide.
const _shakePos = new THREE.Vector3();
const _shakeRot = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();
const _m = new THREE.Matrix4();

export class Director {
  constructor(ctx) {
    this.ctx = ctx;
    this.time = 0;                 // tour clock (scaled sim seconds)
    this.active = false;
    this.beats = TOUR.slice().sort((a, b) => a.t - b.t);
    this.fired = new Uint8Array(this.beats.length);
    this.scheduled = [];           // [{ at, fn }] absolute-time callbacks
    this.camPath = null;           // { from, to, t, dur }
    this.holdLook = null;          // last look target, kept between paths
    this.flickerBoost = 0;
    this._anchor = new THREE.Vector3();
    this._dirTmp = new THREE.Vector3();
    this._bossDamageTimer = 0;
    this._barrage = null;          // { until, interval } boss rocket barrage
    this.autoFireUntil = -1;       // director fires the live weapon until this
  }

  // --------------------------------------------------------------- start --
  /** Begin (or restart) the tour from 0 s. */
  startTour() {
    const ctx = this.ctx;
    this._resetWorld();
    this.time = 0;
    this.active = true;
    this.fired.fill(0);
    this.scheduled.length = 0;
    this.camPath = null;
    this.holdLook = null;
    this._barrage = null;
    this.autoFireUntil = -1;
    ctx.spawner?.setTourMode(true);
    ctx.weapons?.select('shotgun', true);
    // Anchor the invisible player at the corridor mouth.
    this._placeAnchor(0, 2.4, -64);
    if (ctx.music) {
      ctx.music.setIntensity(1);
      ctx.music.setTempo(128);
    }
  }

  /** Tour teardown between loops / on hand-off. */
  _resetWorld() {
    const ctx = this.ctx;
    ctx.spawner?.clearAll();
    ctx.weapons?.reset();
    ctx.particles?.clear();
    ctx.decals?.clear();
    ctx.explosions?.clear();
    // Pickups are deliberately NOT wiped: static arena pickups keep their
    // respawn timers, and leftover glory-kill drops despawn on their own.
    ctx.hud?.bossBar(false, 0);
    ctx.loop?.setTimescaleTarget(1, 12);
    const breach = ctx.level?.getArena('breach');
    if (breach?.exitDoor) breach.exitDoor.setGlow(0);
    // Re-seal the breakaway wall so every loop gets its burst.
    this._restoreBurstWall();
    this.flickerBoost = 0;
  }

  /** Re-seat the corridor's breakaway slab (mesh + collider) after a loop. */
  _restoreBurstWall() {
    const ctx = this.ctx;
    const corridor = ctx.level?.getArena('corridor');
    const bw = corridor?.burstWall;
    if (!bw || !bw.burstDone) return;
    const spec = LEVEL.corridor.burstWall;
    bw.burstDone = false;
    bw.group.visible = true;
    const [cx, cy, cz] = spec.center;
    const [w, h, d] = spec.size;
    bw.collider = ctx.physics.addBox(
      [cx - w / 2, cy - h / 2, cz - d / 2],
      [cx + w / 2, cy + h / 2, cz + d / 2],
      'wall', { climbable: false });
  }

  /** Hand control back to the player at the corridor mouth. */
  stopTour() {
    const ctx = this.ctx;
    this.active = false;
    this.autoFireUntil = -1;
    ctx.spawner?.setTourMode(false);
    ctx.loop?.setTimescaleTarget(1, 12);
    if (ctx.player) {
      ctx.player.position.set(0, 0, -64);
      ctx.player.velocity.set(0, 0, 0);
      ctx.player.yaw = 0;
      ctx.player.pitch = 0;
      ctx.player.lookDelta = [0, 0];
    }
  }

  // ----------------------------------------------------------- anchoring --
  /**
   * Keep the invisible player body under the camera so AI/fog stay honest,
   * and align its facing with the camera so the weapon system fires exactly
   * along the director's aim during autoFire beats.
   */
  _placeAnchor(x, camY, z) {
    const p = this.ctx.player;
    if (!p) return;
    p.position.set(x, Math.max(0, camY - TUNING.player.eyeHeight), z);
    p.velocity.set(0, 0, 0);
    p.onGround = true;
    const cam = this.ctx.camera;
    if (cam) {
      cam.getWorldDirection(this._dirTmp);
      p.yaw = Math.atan2(this._dirTmp.x, this._dirTmp.z);
      p.pitch = Math.asin(clamp(this._dirTmp.y, -1, 1));
    }
  }

  // --------------------------------------------------------------- beats --
  _fireBeat(beat, idx) {
    const ctx = this.ctx;
    // Mark the beat fired BEFORE running its payload: a handler that throws
    // must never re-fire on every subsequent frame (that froze the tour).
    if (idx >= 0) this.fired[idx] = 1;
    try {
      if (beat.caption) ctx.hud?.caption(beat.caption, beat.captionDur ?? 2.4);

      // Universal beat payloads first: any beat may carry camera keyframes,
      // an arena to arm, a weapon to draw and an autoFire window.
      if (beat.cam) this.setCamPath(beat);
      if (beat.arena) {
        ctx.spawner?.startArena(beat.arena);
      }
      if (beat.weapon) ctx.weapons?.select(beat.weapon, true);
      if (beat.autoFire) {
        this.autoFireUntil = Math.max(
          this.autoFireUntil, beat.t + (beat.dur ?? 6));
      }

      const handler = HANDLERS[beat.action];
      if (handler) handler(this, beat);
      else if (beat.action && beat.action !== 'none') {
        // Unknown choreography keys still get their generic payload applied.
        if (beat.params?.shake) ctx.explosions?.shake.add(beat.params.shake);
      }

      // A flicker beat cranks the corridor light stutter until it ends.
      if (beat.flicker) {
        this.flickerBoost = 1;
        this.scheduled.push({
          at: beat.t + beat.dur,
          fn: () => { this.flickerBoost = 0; },
        });
      }
    } catch (err) {
      console.warn('[Director] beat "' + beat.action + '" failed:', err);
    }
  }

  // --------------------------------------------------------- camera path --
  setCamPath(beat) {
    const cam = beat.cam;
    const dur = beat.dur ?? 8;
    this.camPath = {
      from: cam.from,
      to: cam.to,
      t: 0,
      dur,
      ease: cam.ease ?? 'smooth',
    };
    // Jump straight to the start pose so consecutive cuts are crisp.
    this._applyCamPose(cam.from, 0, cam.to);
  }

  _applyCamPose(from, k, to) {
    const ctx = this.ctx;
    const e = k <= 0 ? 0 : k >= 1 ? 1 : smoothstep(k);
    _pos.set(
      lerp(from.pos[0], to.pos[0], e),
      lerp(from.pos[1], to.pos[1], e),
      lerp(from.pos[2], to.pos[2], e));
    _look.set(
      lerp(from.look[0], to.look[0], e),
      lerp(from.look[1], to.look[1], e),
      lerp(from.look[2], to.look[2], e));
    this.holdLook = this.holdLook ?? new THREE.Vector3();
    this.holdLook.copy(_look);

    const camera = ctx.camera;
    camera.position.copy(_pos);
    _m.lookAt(_pos, _look, camera.up);
    camera.quaternion.setFromRotationMatrix(_m);

    // Shake rides on top of the scripted pose.
    const shake = ctx.explosions?.shake;
    if (shake && shake.active) {
      shake.getPos(_shakePos);
      shake.getRot(_shakeRot);
      camera.position.add(_shakePos);
      camera.rotateX(_shakeRot.x);
      camera.rotateY(_shakeRot.y);
      camera.rotateZ(_shakeRot.z);
    }
    this._placeAnchor(_pos.x, _pos.y, _pos.z);
  }

  // --------------------------------------------------------------- update --
  update(dt) {
    if (!this.active) return;
    const ctx = this.ctx;
    this.time += dt;

    // Fire every beat the clock has crossed.
    for (let i = 0; i < this.beats.length; i++) {
      if (!this.fired[i] && this.time >= this.beats[i].t) {
        this._fireBeat(this.beats[i], i);
      }
    }

    // Scheduled one-shots (scripted kills landing, delayed staggers...).
    // Fault-isolated like beats: one bad callback never stops the tour.
    for (let i = this.scheduled.length - 1; i >= 0; i--) {
      if (this.time >= this.scheduled[i].at) {
        const fn = this.scheduled[i].fn;
        this.scheduled.splice(i, 1);
        try {
          fn();
        } catch (err) {
          console.warn('[Director] scheduled callback failed:', err);
        }
      }
    }

    // Auto-fire window: the live weapon fires along the camera aim, so
    // muzzle flashes, recoil, tracers and gore all appear in frame. The
    // weapon system's own cadence/cooldowns pace the shots.
    if (this.time < this.autoFireUntil && ctx.weapons && ctx.player &&
        !ctx.player.dead && ctx.weapons.current !== 'chainsaw' &&
        ctx.weapons.gloryT < 0) {
      try {
        ctx.weapons._attemptFire();
      } catch (err) { /* never let a shot break the tour */ }
    }

    // Boss barrage: rockets raining onto the warden while it lives.
    if (this._barrage) {
      this._bossDamageTimer -= dt;
      if (this._bossDamageTimer <= 0) {
        this._bossDamageTimer = this._barrage.interval;
        this._barrageShot();
      }
      if (this.time >= this._barrage.until || !ctx.spawner?.boss) {
        this._barrage = null;
      }
    }

    // Advance the camera path.
    if (this.camPath) {
      const cp = this.camPath;
      cp.t += dt;
      const k = clamp(cp.t / cp.dur, 0, 1);
      this._applyCamPose(cp.from, k, cp.to);
      if (k >= 1) this.camPath = null;
    } else {
      // Hold the last pose (with shake) between paths.
      const camera = ctx.camera;
      const shake = ctx.explosions?.shake;
      if (shake && shake.active) {
        shake.getPos(_shakePos);
        shake.getRot(_shakeRot);
        camera.position.add(_shakePos);
        camera.rotateX(_shakeRot.x);
        camera.rotateY(_shakeRot.y);
        camera.rotateZ(_shakeRot.z);
      }
    }

    // The corridor light rig reads the director's flicker boost.
    if (ctx.level) ctx.level.flickerBoost = this.flickerBoost;

    // 60 s: loop back to the top.
    if (this.time >= 60) this.startTour();
  }

  // ------------------------------------------------------ action payloads --
  /** Scripted gore kill: a demon pops into existence and gets shredded. */
  scriptKill(enemyType, at, opts = {}) {
    const ctx = this.ctx;
    let pos = at;
    if (!pos) {
      // Default staging: dead ahead of the lens, on the floor, close enough
      // to fill a good chunk of the frame.
      const cam = ctx.camera;
      cam.getWorldDirection(this._dirTmp);
      pos = [
        cam.position.x + this._dirTmp.x * 7,
        0.4,
        cam.position.z + this._dirTmp.z * 7,
      ];
    }
    const e = ctx.spawner?.spawnEnemy(enemyType, pos, { silent: true });
    if (!e) return null;
    // Let it register and lunge at the anchor, then annihilate it with full
    // spectacle so the kill reads as combat, not a spawn-instant pop.
    this.scheduled.push({
      at: this.time + (opts.delay ?? 0.85),
      fn: () => {
        if (!e || e.dead) return;
        ctx.weaponView?.fireKick();
        // The scripted shot draws from the live magazine so the HUD ammo
        // counter reads the tour's economy (chainsaw's Infinity is a no-op).
        const ws = ctx.weapons;
        if (ws && ws.mag && ws.current) {
          ws.mag[ws.current] = Math.max(0, ws.mag[ws.current] - 1);
          if (typeof ws._pushHud === 'function') ws._pushHud();
        }
        ctx.audio?.play(opts.weapon === 'plasma' ? 'plasma' : 'shotgun', {
          pos: [e.position.x, 1.4, e.position.z], vol: 0.9,
        });
        ctx.explosions?.shake.add(0.3);
        const dir = [
          e.position.x - ctx.camera.position.x, 0.1,
          e.position.z - ctx.camera.position.z];
        const len = Math.hypot(dir[0], dir[2]) || 1;
        dir[0] /= len; dir[2] /= len;
        // Overkill so the gib path runs: full gore, chunks and a splat.
        e.damage(500, dir, opts.weapon === 'plasma' ? 'plasma' : 'hitscan');
      },
    });
    return e;
  }

  /** One rocket of the boss barrage: boom on the warden + real damage. */
  _barrageShot() {
    const ctx = this.ctx;
    const boss = ctx.spawner?.boss;
    if (!boss || boss.dead) return;
    const c = boss.center(new THREE.Vector3());
    const at = [
      c.x + randRange(-1.4, 1.4),
      Math.max(1.2, c.y + randRange(-1.2, 1.2)),
      c.z + randRange(-1.4, 1.4)];
    ctx.explosions?.boom(at, 3.2, 0, { floorY: 0 });
    ctx.audio?.play('rocket', { vol: 0.6, rate: 1.3 });
    boss.damage(randRange(90, 140), [0, 0.2, 1], 'explosion');
  }
}

// ============================================================== handlers --
// Every action key the TOUR timeline uses. Unlisted keys fall back to the
// generic payload (shake) in _fireBeat, so new beats need no code changes.
const HANDLERS = {
  // ------------------------------------------------------- 0-8 s beat --
  corridorGlide(d, beat) {
    d.ctx.level && (d.ctx.level.flickerBoost = beat.flicker ? 1 : 0);
  },

  wallBurst(d, beat) {
    const ctx = d.ctx;
    const corridor = ctx.level?.getArena('corridor');
    corridor?.burstWall?.burst();
    ctx.explosions?.shake.add(beat.params?.shake ?? 0.9);
    if (ctx.audio) ctx.audio.play('explosion', { pos: [4, 2, -58], vol: 1 });
  },

  impPourIn(d, beat) {
    // The imps pour through the breach MOUTH — inside the corridor, directly
    // in front of the lens — and immediately hunt the anchor behind the
    // camera, so the whole infestation charges through the frame.
    const ctx = d.ctx;
    const count = beat.params?.count ?? beat.params?.spawnImps ?? 4;
    for (let i = 0; i < count; i++) {
      const at = [
        2.3 + (i % 2) * 0.6,
        0.5,
        -59.2 + i * 1.0,
      ];
      d.scheduled.push({
        at: d.time + i * 0.34,
        fn: () => ctx.spawner?.spawnEnemy('imp', at),
      });
    }
  },

  // ------------------------------------------------------ 8-20 s beat --
  arenaCombat(d, beat) {
    // Camera path + arena + weapon + autoFire already applied generically.
    d.ctx.explosions?.shake.add(0.12);
  },

  stageDemons(d, beat) {
    // Persistent demons staged at absolute positions chosen to sit on the
    // beat's camera look line. Each entry: [type, x, y, z, delaySeconds].
    // They hunt the invisible anchor behind the lens, so their approach,
    // wind-ups and leaps all cross the frame while the director fires on
    // them.
    const ctx = d.ctx;
    const list = beat.params?.list ?? [];
    for (const entry of list) {
      const [type, x, y, z, delay] = entry;
      d.scheduled.push({
        at: d.time + (delay ?? 0),
        fn: () => ctx.spawner?.spawnEnemy(
          type, [x, y ?? 0.4, z], { silent: true }),
      });
    }
  },

  scriptedKill(d, beat) {
    const p = beat.params ?? {};
    d.scriptKill(p.enemy ?? 'imp', p.at, {
      weapon: p.weapon, delay: p.delay ?? 0.85,
    });
  },

  dashPastFireball(d, beat) {
    // A fireball screams across the frame while the "player" dashes: a
    // lateral impulse sound, ember streak and a whip of shake sell it.
    const ctx = d.ctx;
    const cam = ctx.camera.position;
    ctx.emitter?.emit('enemyShoot', {
      kind: 'fireball',
      pos: [cam.x + 6, cam.y + 0.4, cam.z - 2],
      dir: [-1, -0.02, 0.35],
      speed: 17, damage: 0,
    });
    ctx.audio?.play('dash', { vol: 1 });
    ctx.audio?.play('fireball', {
      pos: [cam.x + 6, cam.y, cam.z - 2], vol: 0.9,
    });
    ctx.explosions?.shake.add(0.35);
    if (ctx.particles) {
      ctx.particles.spawn('ember', [cam.x, cam.y - 0.6, cam.z], {
        count: 10, dir: [1, 0.1, 0], spread: 0.7,
        speed: [3, 8], life: [0.3, 0.8], size: 6,
      });
    }
  },

  // ----------------------------------------------------- 20-34 s beat --
  skullSwarm(d, beat) {
    // Fire skulls weave in AHEAD of the camera, over the lava channels, so
    // the swarm crosses the frame instead of circling behind it.
    const ctx = d.ctx;
    const p = beat.params ?? {};
    const count = p.count ?? 5;
    const cam = ctx.camera;
    cam.getWorldDirection(d._dirTmp);
    const fx = d._dirTmp.x, fz = d._dirTmp.z;
    const px = fz, pz = -fx;   // screen-right perpendicular
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + randRange(-0.4, 0.4);
      const fwd = randRange(5, 10);
      const side = Math.sin(a) * randRange(3, 8);
      const at = [
        cam.position.x + fx * fwd + px * side,
        randRange(1.8, 3.2),
        cam.position.z + fz * fwd + pz * side];
      d.scheduled.push({
        at: d.time + i * 0.22,
        fn: () => ctx.spawner?.spawnEnemy('skull', at),
      });
    }
  },

  bruteCharge(d, beat) {
    // An armoured brute storms in from the camera's flank and hunts the
    // anchor: its own AI telegraphs and executes the charge in frame.
    const ctx = d.ctx;
    const p = beat.params ?? {};
    ctx.camera.getWorldDirection(d._dirTmp);
    const fx = d._dirTmp.x, fz = d._dirTmp.z;
    const rx = fz, rz = -fx;   // screen-right
    const from = p.from ?? [
      ctx.camera.position.x + fx * 7 + rx * 6,
      0.3,
      ctx.camera.position.z + fz * 7 + rz * 6,
    ];
    d.scheduled.push({
      at: d.time + 0.1,
      fn: () => ctx.spawner?.spawnEnemy('brute', from),
    });
  },

  gloryKill(d, beat) {
    // A brute drops directly in front of the lens, gets forced into the
    // stagger window, then the chainsaw execution runs through the real
    // WeaponSystem sequence (gore + slow-mo + the health burst) — all of it
    // framed centre-screen.
    const ctx = d.ctx;
    const p = beat.params ?? {};
    const cam = ctx.camera;
    cam.getWorldDirection(d._dirTmp);
    const at = p.at ?? [
      cam.position.x + d._dirTmp.x * 3.1, 0.3,
      cam.position.z + d._dirTmp.z * 3.1];
    const brute = ctx.spawner?.spawnEnemy('brute', at, { silent: true });
    if (!brute) return;
    d.scheduled.push({
      at: d.time + 0.45,
      fn: () => {
        brute.stagger();
        d.scheduled.push({
          at: d.time + 0.55,
          fn: () => ctx.weapons?.tryGloryKill(brute),
        });
      },
    });
  },

  pickupPull(d, beat) {
    // Health orbs spray in front of the lens and vacuum towards the anchor.
    const ctx = d.ctx;
    const p = beat.params ?? {};
    const count = p.count ?? 5;
    const cam = ctx.camera.position;
    const types = [];
    for (let i = 0; i < count; i++) types.push('healthSmall');
    ctx.pickups?.burst([cam.x, cam.y - 0.4, cam.z - 2], types);
    ctx.audio?.play('pickupHealth', { vol: 0.8 });
  },

  // ----------------------------------------------------- 34-48 s beat --
  rocketJump(d, beat) {
    // Blast wave under the camera: boom, shake, spark geyser — the camera
    // path carries the actual leap arc.
    const ctx = d.ctx;
    const cam = ctx.camera.position;
    ctx.explosions?.boom([cam.x, 0.4, cam.z], 3.4, 0, { floorY: 0 });
    ctx.audio?.play('rocket', { vol: 1 });
    if (ctx.particles) {
      ctx.particles.spawn('spark', [cam.x, 0.4, cam.z], {
        count: 24, dir: [0, 1, 0], spread: 0.9, speed: [6, 16],
      });
    }
  },

  rocketBarrage(d, beat) {
    // Two modes: a ground barrage across listed target points, or the
    // sustained barrage onto the warden's chest core.
    const ctx = d.ctx;
    const p = beat.params ?? {};
    if (p.targets === 'wardenCore' || !Array.isArray(p.targets)) {
      d._barrage = {
        until: d.time + (p.dur ?? beat.dur ?? 3.5),
        interval: p.interval ?? 0.4,
      };
      d._bossDamageTimer = 0;
      // First rocket off the mark so the beat opens loud.
      ctx.audio?.play('rocket', { vol: 1 });
      return;
    }
    const interval = p.interval ?? 0.55;
    p.targets.forEach((t, i) => {
      d.scheduled.push({
        at: d.time + i * interval,
        fn: () => {
          ctx.audio?.play('rocket', { vol: 0.7, rate: 1.15 });
          ctx.explosions?.boom(
            [t[0], Math.max(0.5, t[1]), t[2]], 3.4, 0, { floorY: 0 });
        },
      });
    });
  },

  doubleJumpCatwalk(d, beat) {
    // The leap onto the high catwalk, sold with double jump audio and an
    // ember ring under the lens.
    const ctx = d.ctx;
    const cam = ctx.camera.position;
    ctx.audio?.play('jump', { vol: 0.9, rate: 1.2 });
    d.scheduled.push({
      at: d.time + 0.35,
      fn: () => {
        ctx.audio?.play('jump', { vol: 0.9, rate: 1.35 });
        if (ctx.particles) {
          ctx.particles.spawn('ember', [cam.x, cam.y - 1, cam.z], {
            count: 12, dir: [0, -1, 0], spread: 0.9,
            speed: [1.5, 3.5], life: [0.3, 0.7], size: 6,
          });
        }
      },
    });
    ctx.explosions?.shake.add(0.12);
  },

  arenaFill(d, beat) {
    // A surge of demons pours in around the current arena, biased ahead of
    // the camera so the fill reads from the catwalk.
    const ctx = d.ctx;
    const p = beat.params ?? {};
    const types = p.types ?? { imp: p.imp ?? 3, skull: p.skull ?? 2 };
    const cam = ctx.camera;
    cam.getWorldDirection(d._dirTmp);
    let delay = 0;
    for (const [type, count] of Object.entries(types)) {
      for (let i = 0; i < count; i++) {
        const a = randRange(-1.2, 1.2);       // forward half-circle
        const r = randRange(7, 13);
        const fx = d._dirTmp.x, fz = d._dirTmp.z;
        const px = fz, pz = -fx;
        const at = [
          cam.position.x + fx * r * Math.cos(a) + px * r * Math.sin(a),
          0.5,
          cam.position.z + fz * r * Math.cos(a) + pz * r * Math.sin(a)];
        d.scheduled.push({
          at: d.time + delay,
          fn: () => ctx.spawner?.spawnEnemy(type, at),
        });
        delay += 0.28;
      }
    }
  },

  // ----------------------------------------------------- 48-60 s beat --
  bossBeat(d, beat) {
    // Camera path + arena + weapon + autoFire already applied generically;
    // add the approbation rumble.
    d.ctx.explosions?.shake.add(0.15);
  },

  bossRise(d, beat) {
    const ctx = d.ctx;
    ctx.spawner?.spawnBoss();
    ctx.explosions?.shake.add(0.4);
  },

  bossBarrage(d, beat) {
    HANDLERS.rocketBarrage(d, {
      params: { targets: 'wardenCore', ...(beat.params ?? {}) },
      dur: beat.dur,
    });
  },

  slowMotion(d, beat) {
    const ctx = d.ctx;
    const p = beat.params ?? {};
    ctx.loop?.setTimescaleTarget(p.scale ?? 0.3, p.rate ?? 4);
    d.scheduled.push({
      at: d.time + (p.hold ?? 1.6),
      fn: () => ctx.loop?.setTimescaleTarget(1, 5),
    });
  },

  bossFall(d, beat) {
    // The killing blow: staged fall, mega explosion, slow-mo and the
    // bossDead event (which unlocks the EXIT door) all live in Warden.die().
    // The damage is a SANE overkill — enough to carry the boss through the
    // normal damage/death pipeline (gore, decals, kill credit) regardless
    // of remaining health, never an absurd 1e9 figure: extreme damage once
    // scaled the blood-particle count into the hundreds of millions and
    // froze the game the moment the warden died.
    const boss = d.ctx.spawner?.boss;
    if (boss && !boss.dead) {
      // While rising, Warden.damage() scales incoming damage to 15%;
      // pre-divide so the blow still lands lethally in that window.
      const scale = boss.state === 'rising' ? 0.15 : 1;
      boss.damage((boss.health + 120) / scale, [0, 0.3, 1], 'glory');
    }
    d.ctx.explosions?.shake.add(0.5);
  },

  exitLight(d, beat) {
    const p = beat.params ?? {};
    const breach = d.ctx.level?.getArena('breach');
    breach?.exitDoor?.setGlow(p.glow ?? 2.2);
    const ctx = d.ctx;
    // A brief partial sting — the post chain caps it well below a wash.
    ctx.postfx?.hitFlash(0.6);
    ctx.audio?.play('door', { pos: [0, 3, 80], vol: 1 });
    if (breach?.exitDoor) {
      d.scheduled.push({
        at: d.time + 1.5,
        fn: () => breach.exitDoor.setGlow(1.4),
      });
    }
  },

  handOff(d) {
    d.stopTour();
  },
};

// Aliases so alternate spellings in the timeline hit the same choreography.
HANDLERS.chainsawGlory = HANDLERS.gloryKill;
HANDLERS.scriptedGlory = HANDLERS.gloryKill;
HANDLERS.wardenRise = HANDLERS.bossRise;
HANDLERS.slowmo = HANDLERS.slowMotion;
HANDLERS.openExit = HANDLERS.exitLight;