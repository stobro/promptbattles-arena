// HOME BY SIX — staged scenes built from the real hero rig and the real world.
//
//   title       Walt holds the half-crouch of the painting on the esplanade, large on one side of
//               the picture, while the city goes up behind him. Runs until stopped.
//   clockIn     5 s: the hatchback with the sticky note, the walk to the kerbside time clock, the
//               ka-chunk, a close-up of the tired face. `beat` is 'car', 'punch' or 'face'.
//   stageIntro  a whip pan into a low chase that settles into the action framing (not blocking)
//   bossRise    a low shot past Walt up the rising tower, then the boss framing (not blocking)
//   ending      the kitchen at 6:04 PM. Helmet off, dinner still warm, Walt asleep at the table.
//               Runs until stopped; `hidesWorld` is true while it plays.
//
// Blocking scenes take the hero (player.setCinematic(true)) and give him back when they end;
// whoever started the scene then places him with player.spawn(). The time clock and the car are
// taken from the level when it has them (level.findProp), otherwise the scene brings its own;
// hideProps() puts those away again (the Game calls it on every stage load).

import * as THREE from 'three';
import * as STORY from '../data/story.js';
import { clamp01, lerp, ease, lerpAngle } from '../core/engine.js';
import { MAT } from '../render/materials.js';
import { worldUV, mesh } from '../render/geo.js';
import { buildPunchClock, buildHatchback, buildStickyNote, buildKitchen } from '../world/props.js';
import { CLIP_INFO, WALK_SPEED } from '../entities/heroanim.js';

const PI = Math.PI;
const HALF_PI = PI / 2;
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const info = (n) => (CLIP_INFO && CLIP_INFO[n]) || {};
const evt = (n, e, d) => num(info(n).events && info(n).events[e], d);

const DURATION = { title: Infinity, clockIn: 5, stageIntro: 1.6, bossRise: 2.6, ending: Infinity };
const BLOCKING = { title: true, clockIn: true, ending: true };
const WALK = num(WALK_SPEED, 1.45);
const WALK_T = 1.45, TURN_T = 2.72, FACE_T = 3.0, FOCUS_T = 4.15;
const PUNCH_DELAY = evt('punchClock', 'punch', 0.56);
const NOD_PERIOD = num(info('nodOff').period, 4.4);
const NOD_AT = evt('nodOff', 'nod', 3.05);
const NOD_PREROLL = 0.85;
const KITCHEN_AT = new THREE.Vector3(-900, 0, 0);
const HOME_RIG = {
  sunColor: 0xffc38a, sunDir: [0.32, 0.78, 0.54], sunIntensity: 2.1, sky: 0xffdcb4, ground: 0x7a5038, hemi: 0.95,
  rimColor: 0xff9a50, rimStrength: 0.9, rimDir: [-0.6, 0.35, -0.7], fog: 0x4a2c1c, fogNear: 40, fogFar: 400,
  exposure: 1.0, bloom: 0.45, fill: 0.5, env: 0.5,
  grade: { tint: 0xffe6c8, saturation: 1.05, contrast: 1.04, vignette: 0.42 }, heat: 0
};

const _a = new THREE.Vector3();
const _f = new THREE.Vector3();
const _steam = { scale: 0.22, spread: 0.12, life: 0.8, alpha: 0.5 };

export class Cutscenes {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.id = null;
    this.time = 0;
    this.duration = 0;
    this.beat = '';
    this.hidesWorld = false;
    this._onDone = null;
    this._s = {};
    this._scene = game && game.gfx ? game.gfx.scene : null;
    this._own = new THREE.Group();
    this._own.name = 'cutsceneProps';
    this._clock = null;
    this._car = null;
    this._note = null;
    this._kitchen = null;
    // in the scene from the start, so that lighting it later compiles nothing
    this._lamp = new THREE.PointLight(0xffb070, 0, 9, 1.7);
    if (this._scene) {
      this._scene.add(this._own);
      this._scene.add(this._lamp);
      this._buildHome();
    }
  }

  _buildHome() {
    try {
      const k = buildKitchen();
      k.position.copy(KITCHEN_AT);
      // more wall and more floor, so that no framing ever looks past the room
      k.add(mesh(worldUV(new THREE.BoxGeometry(44, 26, 0.2), 1.1), MAT.wallpaper || MAT.concrete, { pos: [0, 11, -1.96], cast: false, name: 'homeWall' }));
      k.add(mesh(worldUV(new THREE.BoxGeometry(44, 0.2, 18), 1.6), MAT.wood || MAT.concrete, { pos: [0, -0.13, 4], cast: false, name: 'homeFloor' }));
      k.visible = false;
      this._scene.add(k);
      this._kitchen = k;
      const lamp = k.userData.lamp || new THREE.Vector3(0.98, 1.78, 0);
      this._lamp.position.set(KITCHEN_AT.x + lamp.x, KITCHEN_AT.y + lamp.y - 0.25, KITCHEN_AT.z + lamp.z + 0.2);
    } catch (err) {
      console.error('[cutscenes] could not build the kitchen:', err);
    }
  }

  // ---------------------------------------------------------------- helpers
  _hero() {
    const p = this.game.player;
    return p && p.rig && p.rig.root ? p : null;
  }

  _take(p) {
    if (typeof p.setCinematic === 'function') p.setCinematic(true);
    if (typeof p.setVisible === 'function') p.setVisible(true);
    if (p.anim) p.anim.autoFace = false;
  }

  _give() {
    const p = this._hero();
    if (!p) return;
    try {
      if (p.anim) {
        p.anim.stopClip();
        p.anim.autoFace = true;
      }
      const head = p.rig.head;
      if (head) {
        if (head.setBrows) head.setBrows();
        if (head.setMouth) head.setMouth();
        if (head.lookAt) head.lookAt(0, 0);
      }
      if (p.rig.setHelmet) p.rig.setHelmet(true);
    } catch (err) {
      console.error('[cutscenes]', err);
    }
    if (typeof p.setCinematic === 'function') p.setCinematic(false);
  }

  _clip(name, opts) {
    const p = this._hero();
    if (p && p.anim && typeof p.anim.playClip === 'function') p.anim.playClip(name, opts || {});
  }

  _face(name, blend) {
    const p = this._hero();
    const head = p && p.rig.head;
    if (head && typeof head.setExpression === 'function') head.setExpression(name, blend);
  }

  _sfx(name, arg) {
    const a = this.game.audio;
    if (a && a.sfx && typeof a.sfx[name] === 'function') a.sfx[name](arg);
  }

  // Advances the animator unseen, so that a cut lands on a settled pose.
  _preroll(p, seconds) {
    const t = (this.game.clock && this.game.clock.time) || 0;
    const n = Math.ceil(seconds * 30);
    for (let i = 0; i < n; i++) p.frame(1 / 30, t + i / 30);
  }

  _spot(re) {
    const lv = this.game.level;
    const beats = (lv && lv.beats) || [];
    for (let i = 0; i < beats.length; i++) {
      if (beats[i] && re.test(String(beats[i].id))) return { x: beats[i].x, y: beats[i].y || 0 };
    }
    const sp = (lv && lv.spawn) || { x: 0, y: 0 };
    return { x: sp.x, y: sp.y };
  }

  hideProps() {
    if (this._clock) this._clock.visible = false;
    if (this._car) this._car.visible = false;
    if (this._note && this._note.parent) this._note.parent.remove(this._note);
  }

  // ---------------------------------------------------------------- control
  play(id, opts = {}) {
    if (!(id in DURATION)) {
      console.warn('[cutscenes] unknown scene "' + id + '"');
      return false;
    }
    if (this.active) this.stop();
    this.active = true;
    this.id = id;
    this.time = 0;
    this.beat = '';
    this.duration = opts.duration > 0 ? opts.duration : DURATION[id];
    this._onDone = typeof opts.onDone === 'function' ? opts.onDone : null;
    this._s = {};
    try {
      this['_start_' + id](opts);
    } catch (err) {
      console.error('[cutscenes] ' + id + ':', err);
    }
    return true;
  }

  stop() {
    if (this.active) this._finish(false);
  }

  skip() {
    if (this.active) this._finish(true);
  }

  isBlockingGameplay() {
    return this.active && !!BLOCKING[this.id];
  }

  _finish(callDone) {
    const id = this.id, cb = this._onDone;
    try {
      const end = this['_end_' + id];
      if (end) end.call(this);
      if (BLOCKING[id]) this._give();
    } catch (err) {
      console.error('[cutscenes] ' + id + ':', err);
    }
    this.active = false;
    this.id = null;
    this.beat = '';
    this._onDone = null;
    this._s = {};
    if (callDone && cb) cb(id);
  }

  update(dt, realDt) {
    if (!this.active) return;
    let rdt = typeof realDt === 'number' ? realDt : dt;
    if (!(rdt >= 0)) rdt = 0;
    if (rdt > 0.1) rdt = 0.1;
    this.time += rdt;
    try {
      const fn = this['_update_' + this.id];
      if (fn) fn.call(this, rdt);
    } catch (err) {
      if (!this._warned) console.error('[cutscenes] ' + this.id + ':', err);
      this._warned = true;
    }
    if (this.active && this.time >= this.duration) this._finish(true);
  }

  // ---------------------------------------------------------------- title
  _start_title() {
    const g = this.game, p = this._hero();
    if (!p) return;
    this.hideProps();
    const at = this._spot(/title|pose|ledge/i);
    this._take(p);
    const root = p.rig.root;
    root.position.set(at.x, at.y, 0);
    root.rotation.set(0, 0.5, 0);
    this._clip('titlePose', { loop: true });
    this._face('tired', 0);
    const head = p.rig.head;
    if (head) {
      if (head.setBrows) head.setBrows(0.55, -0.1);
      if (head.lookAt) head.lookAt(0.2, 0.04);
    }
    if (g.cam) g.cam.setMode('title', { cut: true });
    this._s.blastT = 0.35;
    this._s.k = 0;
  }

  _update_title(rdt) {
    const s = this._s, bd = this.game.backdrop;
    s.blastT -= rdt;
    if (s.blastT <= 0 && bd && typeof bd.distantBlast === 'function') {
      s.blastT = 0.75 + Math.random() * 0.7;
      bd.distantBlast(-0.25 + Math.random() * 1.15, s.k++ % 3);
    }
  }

  // ---------------------------------------------------------------- clock-in
  _start_clockIn() {
    const g = this.game, p = this._hero();
    if (!p) return;
    const s = this._s, lv = g.level, ph = g.physics;
    const at = this._spot(/clock|yard|start|title/i);
    const groundAt = (x, y) => {
      const gy = ph && typeof ph.groundYAt === 'function' ? ph.groundYAt(x, y + 1.2) : NaN;
      return isFinite(gy) && Math.abs(gy - y) < 2.5 ? gy : y;
    };
    const find = (type) => (lv && typeof lv.findProp === 'function' ? lv.findProp(type) : null);

    let clock = find('punchClock');
    if (!clock) {
      if (!this._clock) this._own.add((this._clock = buildPunchClock()));
      clock = this._clock;
      clock.visible = true;
      clock.position.set(at.x + 1.3, groundAt(at.x + 1.3, at.y), -0.4);
      clock.rotation.set(0, -HALF_PI, 0);
    }
    let car = find('hatchback');
    if (!car) {
      if (!this._car) this._own.add((this._car = buildHatchback()));
      car = this._car;
      car.visible = true;
      car.position.set(at.x - 3.3, groundAt(at.x - 3.3, at.y), -1.9);
      car.rotation.set(0, 0.1, 0);
    }
    if (!this._note) this._note = buildStickyNote('DINNER  6:00', 0.26);
    car.updateMatrixWorld(true);
    _f.set(0, 0, 1).transformDirection(car.matrixWorld);
    const side = _f.z >= 0 ? 1 : -1;                    // the window that faces the camera
    this._note.position.set(0.14, 1.2, side * 0.845);
    this._note.rotation.set(0, side > 0 ? 0 : PI, 0.06);
    car.add(this._note);

    // where he has to stand for his hand to land on the card slot
    clock.updateMatrixWorld(true);
    const slot = (clock.userData.slot ? clock.userData.slot.clone() : new THREE.Vector3(0, 1.14, 0.17)).applyMatrix4(clock.matrixWorld);
    _f.set(0, 0, 1).transformDirection(clock.matrixWorld);
    const th = Math.atan2(-_f.x, -_f.z);
    const reach = info('punchClock').reach || { x: 0.12, y: 1.2, z: 0.5 };
    const sn = Math.sin(th), cs = Math.cos(th);
    const tx = slot.x - (reach.x * cs + reach.z * sn), tz = slot.z - (-reach.x * sn + reach.z * cs);
    const ty = groundAt(tx, clock.getWorldPosition(_a).y);
    s.slot = slot;
    s.th = th;
    s.fx = sn;
    s.fz = cs;
    s.end = new THREE.Vector3(tx, ty, tz);
    s.start = new THREE.Vector3(tx - sn * WALK * WALK_T, ty, tz - cs * WALK * WALK_T);
    s.lever = clock.userData.lever || null;
    s.card = clock.userData.card || null;
    s.cardY = s.card ? s.card.position.y : 0;
    s.step = 0;

    this._take(p);
    p.rig.root.position.copy(s.start);
    p.rig.root.rotation.set(0, th, 0);
    this._clip('walkIn', { loop: true });
    this._face('tired', 0.2);
    this._sfx('carDoor');
    this.beat = 'car';

    const n = this._note.getWorldPosition(_a);
    if (g.cam) {
      g.cam.shot({
        pos: [n.x + 1.6, n.y + 0.35, n.z + 4.6], look: [n.x + 1.5, n.y - 0.25, n.z], fov: 40,
        toPos: [n.x + 2.4, n.y + 0.35, n.z + 4.6], toLook: [n.x + 2.7, n.y - 0.2, n.z + 0.4],
        dur: WALK_T + 0.1, track: 0.3, trackY: 1.0, cut: true
      });
    }
  }

  _update_clockIn() {
    const g = this.game, p = this._hero(), s = this._s;
    if (!p || !s.end) return;
    const root = p.rig.root, t = this.time, cam = g.cam, head = p.rig.head;
    if (s.step === 0) {
      const k = clamp01(t / WALK_T);
      root.position.lerpVectors(s.start, s.end, k);
      root.rotation.y = s.th;
      if (k >= 1) {
        s.step = 1;
        s.punchAt = t + PUNCH_DELAY;
        this._clip('punchClock');
        this.beat = 'punch';
        const mx = (s.end.x + s.slot.x) / 2, mz = (s.end.z + s.slot.z) / 2, my = s.end.y + 1.05;
        const sg = -s.fx >= 0 ? 1 : -1;                 // the side of him that the camera can see
        const px = mx + s.fz * sg * 2.5 - s.fx * 0.7, pz = mz - s.fx * sg * 2.5 - s.fz * 0.7 + 0.9;
        if (cam) {
          cam.shot({
            pos: [px, my + 0.3, pz], look: [mx, my, mz], fov: 34,
            toPos: [lerp(px, mx, 0.1), my + 0.3, lerp(pz, mz, 0.1)], dur: 1.6, cut: true
          });
        }
      }
    }
    if (s.step === 1 && t >= s.punchAt) {
      s.step = 2;
      s.punch = t;
      this._sfx('punchClock');
      if (cam) {
        cam.kick(0, -0.06);
        cam.zoomPunch(0.05);
        cam.shake(0.12);
      }
    }
    if (s.punch !== undefined) {
      const u = t - s.punch;
      if (s.lever) s.lever.rotation.x = 0.9 * Math.max(0, 1 - u / 0.4) * Math.min(1, u / 0.05);
      if (s.card) s.card.position.y = s.cardY - 0.045 * clamp01(u / 0.08);
    }
    if (s.step === 2 && t >= TURN_T) {
      root.rotation.y = lerpAngle(s.th, 0.45, ease.inOutCubic(clamp01((t - TURN_T) / (FACE_T - TURN_T))));
      if (t >= FACE_T) {
        s.step = 3;
        root.rotation.y = 0.45;
        this._clip('deepBreath');
        this._face('tired', 0.15);
        if (head && head.lookAt) head.lookAt(0.1, -0.12);
        if (head && head.blink) head.blink();
        this.beat = 'face';
        if (cam) {
          cam.setMode('closeUp', { cut: true });
          cam.pushIn(0.1, 1.9);
        }
      }
    }
    if (s.step === 3 && t >= FOCUS_T) {
      s.step = 4;
      this._face('focus', 0.4);
      if (head && head.lookAt) head.lookAt(0.4, 0.03);
    }
  }

  _end_clockIn() {
    const s = this._s;
    if (s.lever) s.lever.rotation.x = 0;
    if (s.card) s.card.position.y = s.cardY;
  }

  // ---------------------------------------------------------------- stage intro, boss rise
  _start_stageIntro() {
    const cam = this.game.cam;
    if (!cam) return;
    cam.setMode('chaseLow', { cut: true });
    cam.whipPan(1, 0.4);
  }

  _update_stageIntro() {
    const s = this._s, cam = this.game.cam;
    if (!s.done && this.time > 1.2 && cam) {
      s.done = true;
      if (cam.mode === 'chaseLow') cam.setMode('action', { blend: 0.8 });
    }
  }

  _start_bossRise() {
    const g = this.game, cam = g.cam, p = g.player, boss = g.boss;
    const b = p ? p.body || p : null;
    const hx = b && typeof b.x === 'number' ? b.x : 0, hy = b && typeof b.y === 'number' ? b.y : 0;
    const bx = boss && boss.active ? boss.x : hx + 7;
    if (cam) {
      cam.shot({
        pos: [hx - 3.4, hy + 0.7, 7.6], look: [bx - 2.5, hy + 3.5, -5], fov: 52,
        toPos: [hx - 2.6, hy + 0.6, 8.6], toLook: [bx - 2.5, hy + 7, -5], dur: 1.7, ease: true, cut: true
      });
      cam.whipPan(-1, 0.45);
    }
    if (g.music && typeof g.music.sting === 'function') g.music.sting('bossRise');
  }

  _update_bossRise() {
    const s = this._s, cam = this.game.cam;
    if (!s.roar && this.time > 0.55) {
      s.roar = true;
      this._sfx('bossRoar');
      if (cam) cam.shake(0.4);
    }
    if (!s.back && this.time > 1.75 && cam) {
      s.back = true;
      cam.setMode('boss', { blend: 0.8 });
    }
  }

  _end_bossRise() {
    const cam = this.game.cam;
    if (cam && cam.mode === 'free') cam.setMode('boss', { blend: 0.5 });
  }

  // ---------------------------------------------------------------- home
  _start_ending() {
    const g = this.game, p = this._hero(), k = this._kitchen;
    if (!p || !k) return;
    const s = this._s;
    this.hideProps();
    this.hidesWorld = true;
    if (g.backdrop && typeof g.backdrop.setVisible === 'function') g.backdrop.setVisible(false);
    if (g.level && g.level.root) g.level.root.visible = false;
    k.visible = true;
    this._lamp.intensity = 10;
    if (g.gfx && typeof g.gfx.setLightRig === 'function') g.gfx.setLightRig(HOME_RIG);

    this._take(p);
    if (p.rig.setHelmet) p.rig.setHelmet(false);
    const seat = k.userData.seat || new THREE.Vector3(0, 0.47, 0);
    const root = p.rig.root;
    root.position.set(KITCHEN_AT.x + seat.x, KITCHEN_AT.y, KITCHEN_AT.z + seat.z);
    root.rotation.set(0, HALF_PI, 0);
    this._clip('sitTable');
    this._preroll(p, 2.0);
    this._clip('nodOff', { loop: true });
    this._face('asleep', 0.15);
    this._preroll(p, NOD_PREROLL);
    if (g.cam) g.cam.setMode('ending', { cut: true });
    s.on = true;
    s.awake = false;
    s.plate = new THREE.Vector3(KITCHEN_AT.x + 0.62, KITCHEN_AT.y + 0.84, KITCHEN_AT.z + 0.02);
  }

  _update_ending(rdt) {
    const s = this._s, g = this.game;
    if (!s.on) return;
    // the nod jolts him awake; he finds himself at home and is gone again
    const tt = this.time + NOD_PREROLL;
    const u = (((tt - NOD_AT) % NOD_PERIOD) + NOD_PERIOD) % NOD_PERIOD;
    const awake = tt >= NOD_AT && u < 0.75;
    if (awake !== s.awake) {
      s.awake = awake;
      this._face(awake ? 'deadpan' : 'asleep', awake ? 0.08 : 0.7);
    }
    if (g.particles && rdt > 0) g.particles.stream('steam', s.plate, 2.5, rdt, _steam);
  }

  _end_ending() {
    const g = this.game;
    this.hidesWorld = false;
    if (this._kitchen) this._kitchen.visible = false;
    this._lamp.intensity = 0;
    if (g.backdrop && typeof g.backdrop.setVisible === 'function') g.backdrop.setVisible(true);
    if (g.level && g.level.root) g.level.root.visible = true;
    const light = g.level && g.level.data && g.level.data.light;
    if (light && g.gfx && typeof g.gfx.setLightRig === 'function') g.gfx.setLightRig(light);
  }
}