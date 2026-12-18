// HOME BY SIX — THE CLOSER: the boss fight in three phases, with clear telegraphs.
//
//   phase 1  FORECLOSED stamp slams with ground shock waves, fine-print barrages.
//            Weak point: the stamp arm.
//   phase 2  wrecking-pendulum sweeps (jump the low one, slide under the high one) and the
//            sweeping pen-laser. Weak points: the pen and the monocle.
//   phase 3  the chest shutters open and the core is exposed; every attack, faster, and it
//            sends for server drones. Weak points: the core and the monocle.
//
// Contract:
//   * spawn(x, groundY) raises it out of the ground behind the lane (BOSS_TIMING.rise seconds,
//     `rising` is true and nothing can hurt it) and emits 'bossSpawn' {x, y, name, hp}.
//     clear() hides it again without a show; dispose() also frees the model.
//   * fixedUpdate(dt) runs the fight; frame(dt, timeSec) wants the SCALED frame time and draws the
//     tower between fixed steps, so slow motion stays smooth.
//   * The tower stands BOSS_DIMS.laneZ behind the gameplay plane. A weak point is therefore hit
//     where it APPEARS on the lane: its position is projected from the camera onto z = 0, so a
//     bolt that visually reaches the monocle does reach it. targets() returns these lane positions
//     ({id, x, y, r, open}; shared objects, the wrecking ball is listed as 'ball', never open).
//   * hitTest(x, y, r) -> 'stamp' | 'pen' | 'eye' | 'core' | 'ball' | null. damage(partId, amount,
//     hitX, hitY) -> 'hit' | 'blocked' (armour, a closed part, or not in the fight) | 'killed'.
//     damageAll(amount) is The Adjustment: it ignores armour. One blow never skips a whole phase.
//   * threats() -> [{kind, x0, x1, y0, y1, inSec, vx}] for the autopilot (shared objects). Kinds:
//     'stamp', 'shock', 'sweepLow', 'sweepHigh', 'ball', 'laser'. inSec is the time until the box
//     becomes dangerous (0 = now), vx its speed along the lane.
//   * Events: 'bossPhase' {phase, x, y} on entering phase 2 and 3, 'bossDead' {x, y, score, name}
//     at the colossal explosion. Dying takes BOSS_TIMING.die seconds (`dying`), `dead` turns true
//     at the blast, the wreckage flies for BOSS_TIMING.wreck seconds and then `active` is false.
//   * setPhase(n) jumps to a phase, forceFinish() starts the death now: both for the director.

import * as THREE from 'three';
import { CFG, PALETTE, BOSS_DEF } from '../data/config.js';
import { VILLAIN } from '../data/story.js';
import { clamp, clamp01, lerp, damp, approach, ease } from '../core/engine.js';
import { BEAM_SHADER } from '../render/shaders.js';
import { labelTexture } from '../render/textures.js';
import { ellipsoid } from '../render/geo.js';
import { circleBox } from '../systems/physics.js';
import { buildBoss, BOSS_DIMS } from './bossmodel.js';

export const BOSS_TIMING = { rise: 2.6, stagger: 1.3, die: 1.5, wreck: 3.2 };

const D = BOSS_DIMS;
const DEF = BOSS_DEF || {};
const T = BOSS_TIMING;
const FIXED = CFG.FIXED_DT > 0 ? CFG.FIXED_DT : 1 / 60;
const PI = Math.PI;

function pick(o, names, dflt) {
  if (o && typeof o === 'object') {
    for (let i = 0; i < names.length; i++) {
      const v = o[names[i]];
      if (typeof v === 'number' && isFinite(v)) return v;
    }
  }
  return dflt;
}

const MAX_HP = Math.max(1, pick(DEF, ['hp', 'maxHp', 'health'], 150));
const SCORE = pick(DEF, ['score', 'points'], 5000);
const DEFAULT_STARTS = [1, 0.64, 0.3];

// The hp fraction at which each phase begins.
function phaseStarts() {
  const list = Array.isArray(DEF.phases) ? DEF.phases : [];
  if (list.length < 3) return DEFAULT_STARTS.slice();
  const out = DEFAULT_STARTS.slice();
  for (let i = 0; i < 3; i++) {
    const ph = list[i];
    let from = typeof ph === 'number' ? ph : pick(ph, ['from', 'hpFrom', 'at', 'start', 'threshold', 'hpFrac', 'hp'], NaN);
    let until = pick(ph, ['until', 'to', 'end', 'hpTo'], NaN);
    if (from > 1) from /= MAX_HP;
    if (until > 1) until /= MAX_HP;
    if (isFinite(from)) out[i] = from;
    else if (isFinite(until) && i < 2) out[i + 1] = until;
  }
  out[0] = 1;
  if (!(out[1] < 1 && out[2] < out[1] && out[2] > 0)) return DEFAULT_STARTS.slice();
  return out;
}

const STARTS = phaseStarts();
const PART_IDS = ['stamp', 'pen', 'eye', 'core'];
const RADIUS = { stamp: D.stampHalfW * 0.85, pen: D.penR, eye: D.eyeR, core: D.coreR };
const MULT = { stamp: 1, pen: 1, eye: 1.4, core: 1.8 };
if (DEF.parts && typeof DEF.parts === 'object') {
  for (const id of PART_IDS) {
    const v = pick(DEF.parts[id], ['mult', 'dmgMult', 'damageMult', 'weak'], NaN);
    if (v > 0 && v <= 10) MULT[id] = v;
  }
}
const BUDGET = {
  stamp: Math.max(1, (1 - STARTS[1]) * MAX_HP),
  pen: Math.max(1, (STARTS[1] - STARTS[2]) * MAX_HP * 0.5),
  eye: Math.max(1, STARTS[1] * MAX_HP * 0.5),
  core: Math.max(1, STARTS[2] * MAX_HP)
};

const PATTERNS = [
  ['stamp', 'stamp', 'fineprint'],
  ['sweepLow', 'laser', 'sweepHigh', 'fineprint'],
  ['stamp', 'sweepLow', 'drones', 'laser', 'sweepHigh', 'fineprint']
];
const GAP = [0.75, 0.55, 0.32];
const WALK = [3.0, 3.6, 4.4];
const NOTICE = (VILLAIN && VILLAIN.notices && VILLAIN.notices[2]) || 'FORECLOSED';

const REACH0 = -13.5, REACH1 = 1.5;      // where the stamp can come down, root-local x
const STAMP_SIDE = 5.5;                  // the hero is kept this far on the stamp side
const SWING = 0.78;                      // pendulum amplitude in radians
const LOW_BALL = D.ballR + 0.12;         // ball centre above the floor: jump it
const HIGH_BALL = D.ballR + 1.3;         // slide under it
const IDLE_BALL = 7.5;
const WAVE_SPEED = 12, WAVE_LIFE = 0.95, WAVE_H = 0.8;
const LASER_H = 1.1, LASER_REACH = 9, LASER_COLOR = 0x4a6bff;
const MIN_R = 0.6;

const POSE_KEYS = [
  'rise', 'lean', 'walk', 'headYaw', 'headPitch', 'stamp', 'stampX', 'stampY', 'swing', 'ballLift',
  'penAim', 'penY', 'shutter', 'racks'
];
const REST_POSE = {
  rise: 0, lean: 0.03, walk: 0, headYaw: 0, headPitch: 0.15, stamp: 0, stampX: -6, stampY: 0, swing: 0,
  ballLift: 3, penAim: 0, penY: 1.2, shutter: 0, racks: 0
};

function makePose() {
  const o = {};
  for (let i = 0; i < POSE_KEYS.length; i++) o[POSE_KEYS[i]] = REST_POSE[POSE_KEYS[i]];
  return o;
}

const _w = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const _pr = { x: 0, y: 0, k: 1 };
const _pt = { x: 0, y: 0, z: 0 };
const _dir = { x: 0, y: 1, z: 0 };
const _optDir = { dir: _dir, cone: 0.6, floor: 0, scale: 1 };
const _optBig = { scale: 3, radius: 0.6 };
const _optSmoke = { scale: 2.4, life: 1.3, radius: 0.4 };
const _optEmber = { scale: 2, radius: 0.7 };
const _optHit = { scale: 1.7, spread: 0.8 };
const rnd = (a, b) => a + Math.random() * (b - a);
const isSweep = (k) => k === 'sweepLow' || k === 'sweepHigh';

export class Boss {
  constructor(game) {
    this.game = game;
    this.name = typeof DEF.name === 'string' && DEF.name ? DEF.name : 'THE CLOSER';
    this.active = false;
    this.rising = false;
    this.dying = false;
    this.dead = false;
    this.maxHp = MAX_HP;
    this.hp = MAX_HP;
    this.phase = 0;
    this.x = 0;
    this.y = 0;
    this.state = 'hidden';           // hidden | rising | fight | stagger | dying | wreck
    this.attack = null;              // the running attack's name, or null
    this.model = null;
    this.scene = null;
    this.fxRoot = null;

    this.p = makePose();             // logical pose of this fixed step
    this.pp = makePose();            // ... and of the step before
    this._pv = makePose();           // what is drawn
    this._a = { kind: '', stage: 0, t: 0, acc: 0, n: 0, dir: 1, high: false, x0: 0, x1: 0, s0: 0, left: 0 };
    this._atk = false;
    this._pi = 0;
    this._gap = 0;
    this._t = 0;
    this._st = 0;
    this._ft = 0;
    this._al = 1;
    this._clock = 0;
    this._px = 0;
    this._vx = 0;
    this._hold = false;
    this._walking = false;
    this._rumble = 0;
    this._boomT = 0;
    this._lightT = 0;
    this._gridKick = 0;
    this._tipX = 0;
    this._tipY = 13;
    this._tipOff = 7;
    this._ballVx = 0;
    this._pad = new THREE.Vector3();
    this._ball = new THREE.Vector3();
    this._flash = { stamp: 0, pen: 0, eye: 0, core: 0, body: 0 };
    this._pd = { stamp: 0, pen: 0, eye: 0, core: 0 };
    this._lvl = { stamp: 0, pen: 0, eye: 0, core: 0 };
    this._tg = [];
    for (const id of PART_IDS) this._tg.push({ id, x: 0, y: 0, r: 1, open: false });
    this._tg.push({ id: 'ball', x: 0, y: 0, r: 0, open: false });
    this._threats = [];
    this._threatPool = [];
    this._waves = [];
    for (let i = 0; i < 4; i++) this._waves.push({ on: false, x: 0, dir: 1, life: 0, hit: false });
    this._flying = [];
    this._node = null;
    this._dmgNodes = null;
    this._anchors = [];
    this._owned = [];
    this._ensure();
  }

  get hp01() {
    return this.maxHp > 0 ? clamp01(this.hp / this.maxHp) : 0;
  }

  // ---------------------------------------------------------------- construction
  _ensure() {
    if (this.model) return true;
    const gfx = this.game && this.game.gfx;
    if (!gfx || !gfx.scene) return false;
    let model;
    try {
      model = buildBoss();
    } catch (err) {
      console.error('[boss] could not build the model:', err);
      return false;
    }
    if (!model || !model.root) return false;
    this.model = model;
    this.scene = gfx.scene;
    model.root.visible = false;
    model.root.position.set(0, 0, -D.laneZ);
    this.scene.add(model.root);

    const n = model.nodes || {}, wk = model.weakNodes || {}, pv = model.pivots || {}, root = model.root;
    this._node = {
      stamp: wk.stamp || pv.stampHead || root,
      pen: wk.pen || pv.pen || root,
      eye: wk.eye || pv.eye || pv.head || root,
      core: wk.core || pv.core || root,
      pad: n.stampPad || wk.stamp || pv.stampHead || root,
      ball: n.ball || pv.ballChain || root,
      nib: n.nib || wk.pen || pv.pen || root,
      tip: n.boomTip || pv.ballShoulder || root,
      rackL: n.rackL || pv.racks || root,
      rackR: n.rackR || pv.racks || root
    };
    const dn = model.damageNodes || {};
    this._dmgNodes = {};
    this._anchors.length = 0;
    for (const id of PART_IDS) {
      const v = dn[id];
      let list = Array.isArray(v) ? v.filter((o) => o && o.isObject3D) : v && v.isObject3D ? [v] : [];
      if (!list.length) list = [this._node[id]];
      this._dmgNodes[id] = list;
      this._anchors.push(this._node[id]);
      for (let i = 0; i < list.length; i++) this._anchors.push(list[i]);
    }
    this._anchors.push(this._node.rackL, this._node.rackR, this._node.tip);
    if (pv.head) this._anchors.push(pv.head);

    // hazard dressing: floor marker, pen beam, shock crests, the marks the stamp leaves
    const fx = new THREE.Group();
    fx.name = 'bossFx';
    fx.visible = false;
    this.scene.add(fx);
    this.fxRoot = fx;
    const own = (o) => {
      this._owned.push(o);
      return o;
    };

    const markerGeo = own(new THREE.PlaneGeometry(1, 1));
    markerGeo.rotateX(-PI / 2);
    this._markerMat = own(new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false
    }));
    this._marker = new THREE.Mesh(markerGeo, this._markerMat);
    this._marker.visible = false;
    this._marker.renderOrder = 3;
    fx.add(this._marker);

    const beamGeo = own(new THREE.PlaneGeometry(1, 1));
    beamGeo.translate(0.5, 0, 0);
    const u = BEAM_SHADER.uniforms();
    u.uColor.value.setHex(LASER_COLOR);
    u.uCore.value.setHex(0xe8f0ff);
    u.uTaper.value = 0.03;
    u.uFlicker.value = 0.35;
    this._beamU = u;
    this._beamMat = own(new THREE.ShaderMaterial({
      uniforms: u, vertexShader: BEAM_SHADER.vertexShader, fragmentShader: BEAM_SHADER.fragmentShader,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    }));
    this._beam = new THREE.Mesh(beamGeo, this._beamMat);
    this._beam.visible = false;
    this._beam.frustumCulled = false;
    this._beam.renderOrder = 12;
    fx.add(this._beam);

    const crestGeo = own(ellipsoid(0.45, 1, 1.5, 14));
    this._crestMat = own(new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    this._crestMat.color.setHex(PALETTE.fireOrange).multiplyScalar(2.6);
    this._crests = [];
    for (let i = 0; i < this._waves.length; i++) {
      const m = new THREE.Mesh(crestGeo, this._crestMat);
      m.visible = false;
      m.renderOrder = 3;
      fx.add(m);
      this._crests.push(m);
    }

    const decalGeo = own(new THREE.PlaneGeometry(3.9, 1.5));
    decalGeo.rotateX(-PI / 2);
    const decalTex = own(labelTexture(NOTICE, { w: 512, h: 200, bg: null, fg: '#ff2d55', border: 10, borderColor: '#ff2d55' }));
    this._decals = [];
    for (let i = 0; i < 3; i++) {
      const mat = own(new THREE.MeshBasicMaterial({
        map: decalTex, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      }));
      const m = new THREE.Mesh(decalGeo, mat);
      m.visible = false;
      m.renderOrder = 2;
      fx.add(m);
      this._decals.push({ mesh: m, mat, life: 0 });
    }
    this._decalI = 0;
    return true;
  }

  // ---------------------------------------------------------------- small helpers
  _call(name, a, b) {
    const m = this.model;
    if (m && typeof m[name] === 'function') {
      try {
        m[name](a, b);
      } catch (err) {
        /* a look, never a reason to stop the fight */
      }
    }
  }

  _sfx(name, arg) {
    const au = this.game.audio;
    if (au && au.sfx && typeof au.sfx[name] === 'function') au.sfx[name](arg);
  }

  _emit(evt, payload) {
    const bus = this.game.bus;
    if (bus && typeof bus.emit === 'function') bus.emit(evt, payload);
  }

  _shake(v) {
    const cam = this.game.cam;
    if (cam && typeof cam.shake === 'function') cam.shake(v);
  }

  _explode(pos, size, opts) {
    const fx = this.game.fx;
    if (fx && typeof fx.explode === 'function') fx.explode(pos, size, opts);
  }

  _rand() {
    const r = this.game.rng;
    return r && typeof r.next === 'function' ? r.next() : Math.random();
  }

  _hero() {
    const p = this.game.player;
    if (!p) return null;
    const b = p.body || p;
    return typeof b.x === 'number' && typeof b.y === 'number' ? b : null;
  }

  _hitHero(fromX) {
    const pl = this.game.player;
    if (pl && pl.alive !== false && typeof pl.damage === 'function') pl.damage(1, fromX);
  }

  _applyPose(pose, x) {
    const m = this.model;
    m.pose(pose);
    m.root.position.set(x, this.y, -D.laneZ);
  }

  _readNodes() {
    const n = this._node;
    n.pad.getWorldPosition(this._pad);
    n.ball.getWorldPosition(_w);
    this._ballVx = (_w.x - this._ball.x) / FIXED;
    this._ball.copy(_w);
    n.tip.getWorldPosition(_w);
    this._tipX = _w.x;
    this._tipY = _w.y;
    this._tipOff = _w.x - this.x;
  }

  // Where a point of the tower appears on the lane (z = 0), seen from the camera.
  _project(node, out) {
    node.getWorldPosition(_w);
    out.x = _w.x;
    out.y = _w.y;
    out.k = 1;
    const gfx = this.game.gfx;
    const cam = gfx && gfx.camera;
    if (cam && _w.z < -0.05 && cam.position.z > 0.5) {
      const dz = cam.position.z - _w.z;
      if (dz > 1) {
        const t = cam.position.z / dz;
        out.x = cam.position.x + (_w.x - cam.position.x) * t;
        out.y = cam.position.y + (_w.y - cam.position.y) * t;
        out.k = t;
      }
    }
    return out;
  }

  _isOpen(id) {
    if (this.state !== 'fight' && this.state !== 'stagger') return false;
    switch (id) {
      case 'stamp': return this.phase === 1;
      case 'pen': return this.phase === 2;
      case 'eye': return this.phase >= 2;
      case 'core': return this.phase === 3 && this.p.shutter > 0.5;
      default: return false;
    }
  }

  _refreshTargets() {
    const list = this._tg;
    for (let i = 0; i < PART_IDS.length; i++) {
      const id = PART_IDS[i];
      const t = list[i];
      this._project(this._node[id], _pr);
      t.x = _pr.x;
      t.y = _pr.y;
      t.r = Math.max(RADIUS[id] * _pr.k, MIN_R);
      t.open = this._isOpen(id);
    }
    const ball = list[PART_IDS.length];
    ball.x = this._ball.x;
    ball.y = this._ball.y;
    ball.r = this._ball.y < this.y + 8 ? D.ballR : 0;
  }

  // How much chain to reel in so that the ball's lowest point is h above the floor.
  _liftFor(h) {
    return clamp(D.chain - (this._tipY - (this.y + h)), 0, D.chain - 2.5);
  }

  _flashAll(v) {
    for (const k in this._flash) this._flash[k] = Math.max(this._flash[k], v);
  }

  _clearHazards() {
    for (let i = 0; i < this._waves.length; i++) this._waves[i].on = false;
    this._atk = false;
    this.attack = null;
    this._hold = false;
  }

  // ---------------------------------------------------------------- life cycle
  spawn(x, groundY = 0) {
    if (!this._ensure()) return false;
    this._restorePieces();
    this._clearHazards();
    this.x = typeof x === 'number' && isFinite(x) ? x : 0;
    this.y = typeof groundY === 'number' && isFinite(groundY) ? groundY : 0;
    this._px = this.x;
    this._vx = this.x;
    this.hp = this.maxHp;
    this.phase = 1;
    this.active = true;
    this.rising = true;
    this.dying = false;
    this.dead = false;
    this.state = 'rising';
    this._t = 0;
    this._st = 0;
    this._ft = 0;
    this._gap = 0.5;
    this._pi = 0;
    this._rumble = 0;
    this._boomT = 0;
    this._walking = false;
    this._gridKick = 0;
    for (let i = 0; i < POSE_KEYS.length; i++) {
      const k = POSE_KEYS[i];
      this.p[k] = this.pp[k] = this._pv[k] = REST_POSE[k];
    }
    for (const id of PART_IDS) {
      this._pd[id] = 0;
      this._lvl[id] = 0;
      this._call('setDamage', id, 0);
    }
    for (const k in this._flash) this._flash[k] = 0;
    this._call('setFlash', 'all', 0);
    this._call('setCoreGlow', 0.15);
    for (let i = 0; i < this._decals.length; i++) {
      this._decals[i].life = 0;
      this._decals[i].mesh.visible = false;
    }
    this.model.root.visible = true;
    this.fxRoot.visible = true;
    this._applyPose(this.p, this.x);
    this._readNodes();
    this._refreshTargets();
    this._shake(0.5);
    this._emit('bossSpawn', { x: this.x, y: this.y, name: this.name, hp: this.maxHp });
    return true;
  }

  // Takes it off the stage at once (stage changes, the trailer loop).
  clear() {
    this._restorePieces();
    this._clearHazards();
    this.active = false;
    this.rising = false;
    this.dying = false;
    this.state = 'hidden';
    this.phase = 0;
    if (this.model) this.model.root.visible = false;
    if (this.fxRoot) this.fxRoot.visible = false;
    const bd = this.game.backdrop;
    if (bd && typeof bd.setGridIntensity === 'function') bd.setGridIntensity(1);
  }

  _finish() {
    this.clear();
  }

  dispose() {
    this.clear();
    if (this.model && this.model.root) {
      const root = this.model.root;
      root.traverse((o) => {
        if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
      });
      if (root.parent) root.parent.remove(root);
    }
    if (this.fxRoot && this.fxRoot.parent) this.fxRoot.parent.remove(this.fxRoot);
    for (let i = 0; i < this._owned.length; i++) this._owned[i].dispose();
    this._owned.length = 0;
    this.model = null;
    this.fxRoot = null;
    this._node = null;
  }

  // Director safety: the death sequence starts now, whatever the hp says.
  forceFinish() {
    if (!this.active || this.dead || this.dying || this.state === 'wreck') return;
    if (this.rising) {
      this.rising = false;
      this.p.rise = 1;
      this.state = 'fight';
    }
    this._die();
  }

  // Jumps to phase 2 or 3 (the trailer shows all three in a few seconds).
  setPhase(n) {
    if (!this.active || this.dead || this.dying || this.state === 'wreck') return;
    n = clamp(n | 0, 1, 3);
    if (this.rising) {
      this.rising = false;
      this.p.rise = 1;
      this.state = 'fight';
    }
    while (this.phase < n) {
      this.hp = Math.min(this.hp, STARTS[this.phase] * this.maxHp);
      this._enterPhase(this.phase + 1);
    }
  }

  // ---------------------------------------------------------------- damage
  hitTest(x, y, r = 0) {
    if (!this.active || this.rising || this.dying || this.dead || this.state === 'hidden' || this.state === 'wreck') return null;
    const list = this._tg;
    let closed = null;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!(t.r > 0)) continue;
      const dx = x - t.x, dy = y - t.y, rr = t.r + r;
      if (dx * dx + dy * dy > rr * rr) continue;
      if (t.open) return t.id;
      if (!closed) closed = t.id;
    }
    return closed;
  }

  damage(partId, amount = 1, hitX, hitY) {
    void hitX;
    void hitY;
    if (!this.active || this.rising || this.dying || this.dead || this.state === 'wreck') return 'blocked';
    if (!this._isOpen(partId)) {
      if (this._flash[partId] !== undefined) this._flash[partId] = Math.max(this._flash[partId], 0.25);
      return 'blocked';
    }
    const a = (+amount > 0 ? +amount : 1) * (MULT[partId] || 1);
    this._flash[partId] = 1;
    this._wound(partId, a);
    const P = this.game.particles;
    if (P) {
      this._node[partId].getWorldPosition(_w);
      P.burst('spark', _w, 5, _optHit);
    }
    this._hurt(a);
    return this.dying ? 'killed' : 'hit';
  }

  // The Adjustment: straight through the armour.
  damageAll(amount = 1) {
    if (!this.active || this.rising || this.dying || this.dead || this.state === 'wreck') return 'blocked';
    const a = +amount > 0 ? +amount : 1;
    this._flashAll(1);
    let open = 0;
    for (const id of PART_IDS) if (this._isOpen(id)) open++;
    for (const id of PART_IDS) if (open && this._isOpen(id)) this._wound(id, a / open);
    this._hurt(a);
    return this.dying ? 'killed' : 'hit';
  }

  _wound(id, dmg) {
    this._pd[id] += dmg;
    const lvl = Math.min(2, Math.floor((this._pd[id] / BUDGET[id]) * 3));
    if (lvl > this._lvl[id]) {
      this._lvl[id] = lvl;
      this._call('setDamage', id, lvl);
    }
  }

  _hurt(dmg) {
    if (!(dmg > 0)) return;
    let hp = this.hp - dmg;
    if (this.phase < 3) {
      const gate = STARTS[this.phase] * this.maxHp;
      if (hp <= gate) {
        const floor = this.phase + 1 < 3 ? STARTS[this.phase + 1] * this.maxHp + 1 : 1;
        this.hp = Math.max(hp, Math.min(gate, floor));
        this._enterPhase(this.phase + 1);
        return;
      }
    }
    this.hp = Math.max(0, hp);
    if (this.hp <= 0) this._die();
  }

  _enterPhase(n) {
    const g = this.game;
    this.phase = n;
    this._pi = 0;
    this._clearHazards();
    this.state = 'stagger';
    this._t = 0;
    this._boomT = 0.25;
    const lost = n === 2 ? 'stamp' : 'pen';
    this._lvl[lost] = 3;
    this._call('setDamage', lost, 3);
    this._node[lost].getWorldPosition(_w);
    this._explode({ x: _w.x, y: _w.y, z: _w.z }, 2.2, { material: 'boss', grounded: false });
    this._flashAll(1);
    this._shake(0.8);
    if (g.clock && typeof g.clock.hitStop === 'function') g.clock.hitStop(0.09);
    if (g.gfx && typeof g.gfx.setFlash === 'function') g.gfx.setFlash(0.25, 0xffe0c0);
    if (g.projectiles && typeof g.projectiles.clearEnemyShots === 'function') g.projectiles.clearEnemyShots(true);
    this._gridKick = 1;
    this._emit('bossPhase', { phase: n, x: this.x, y: this.y, name: this.name });
  }

  _die() {
    if (this.dying || this.dead) return;
    const g = this.game;
    this.dying = true;
    this.rising = false;
    this.hp = 0;
    this._clearHazards();
    this.state = 'dying';
    this._t = 0;
    this._boomT = 0;
    this._flashAll(1);
    this._shake(0.8);
    this._sfx('bossRoar');
    if (g.clock && typeof g.clock.hitStop === 'function') g.clock.hitStop(0.1);
    if (g.projectiles && typeof g.projectiles.clearEnemyShots === 'function') g.projectiles.clearEnemyShots(true);
  }

  _blast() {
    const g = this.game;
    this.dying = false;
    this.dead = true;
    this.state = 'wreck';
    this._t = 0;
    this._clearHazards();
    const cx = this.x, cy = this.y + D.height * 0.45, cz = -D.laneZ + 2;
    this._breakApart(cx, cy, cz);

    const fx = g.fx;
    const pos = { x: cx, y: cy, z: cz };
    if (fx && typeof fx.colossal === 'function') fx.colossal(pos, 1.3, 15);
    this._explode(pos, 3, { material: 'boss', grounded: false, scale: 2.2, paper: 30 });
    this._explode({ x: cx, y: this.y + 2, z: -3 }, 3, { material: 'boss', scale: 1.6 });
    if (g.debris) g.debris.spawn(pos, 40, { speed: 17, up: 13, size: 0.55, material: 'boss', spreadZ: 2.5, radius: 5 });
    if (g.particles) {
      g.particles.burst('paper', pos, 70, { radius: 6, spread: 2.2, scale: 1.6, life: 1.4 });
      g.particles.burst('shard', pos, 40, { radius: 5, spread: 1.6, scale: 2, floor: this.y });
    }
    if (g.gfx) {
      if (typeof g.gfx.setFlash === 'function') g.gfx.setFlash(0.95, 0xfff0d0, 3.5);
      if (typeof g.gfx.addShock === 'function') g.gfx.addShock(pos, 1.6, 26);
      if (typeof g.gfx.flashLight === 'function') g.gfx.flashLight({ x: cx, y: cy, z: 2 }, 0xffb060, 260, 0.9);
    }
    this._shake(1);
    if (g.cam && typeof g.cam.zoomPunch === 'function') g.cam.zoomPunch(0.12);
    if (g.clock && typeof g.clock.hitStop === 'function') g.clock.hitStop(0.14);
    if (g.projectiles && typeof g.projectiles.clearEnemyShots === 'function') g.projectiles.clearEnemyShots(true);
    if (g.enemies && typeof g.enemies.killAllOnScreen === 'function') {
      g.enemies.killAllOnScreen({ x0: -1e6, x1: 1e6, y0: -1e6, y1: 1e6 }, 0.07);
    }
    this._gridKick = 1.5;
    this._emit('bossDead', { x: this.x, y: this.y, score: SCORE, name: this.name });
  }

  // ---------------------------------------------------------------- the break-up
  _breakApart(cx, cy, cz) {
    const m = this.model;
    let list = Array.isArray(m.pieces) ? m.pieces : [];
    if (!list.length) {
      list = [];
      m.root.traverse((o) => {
        if (o.isMesh) list.push({ mesh: o });
      });
    }
    this._flying.length = 0;
    for (let i = 0; i < list.length; i++) {
      const mesh = list[i] && list[i].mesh;
      if (!mesh || !mesh.isMesh || !mesh.parent || !mesh.geometry) continue;
      const rec = {
        mesh, parent: mesh.parent, pos: mesh.position.clone(), quat: mesh.quaternion.clone(), scl: mesh.scale.clone(), vis: mesh.visible,
        C: new THREE.Vector3(), c: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(),
        vel: new THREE.Vector3(), axis: new THREE.Vector3(), spin: 0, smoke: i % 5 === 0
      };
      this.scene.attach(mesh);
      const geo = mesh.geometry;
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      const bs = geo.boundingSphere;
      rec.s.copy(mesh.scale);
      rec.q.copy(mesh.quaternion);
      rec.c.copy(bs.center).multiply(rec.s);
      rec.C.copy(rec.c).applyQuaternion(rec.q).add(mesh.position);
      const size = bs.radius * Math.max(Math.abs(rec.s.x), Math.abs(rec.s.y), Math.abs(rec.s.z));
      const heavy = clamp01(size / 8);
      rec.vel.set(rec.C.x - cx, rec.C.y - cy, rec.C.z - cz);
      if (rec.vel.lengthSq() < 1e-4) rec.vel.set(rnd(-1, 1), 1, rnd(-1, 1));
      rec.vel.normalize();
      rec.vel.x += rnd(-0.35, 0.35);
      rec.vel.y += rnd(-0.1, 0.5);
      rec.vel.z += rnd(-0.2, 0.5);
      rec.vel.multiplyScalar(lerp(22, 8, heavy) * rnd(0.7, 1.2));
      rec.vel.y += rnd(3, 10);
      rec.axis.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1));
      if (rec.axis.lengthSq() < 1e-4) rec.axis.set(1, 0, 0);
      rec.axis.normalize();
      rec.spin = rnd(-1, 1) * lerp(5, 0.8, heavy);
      this._flying.push(rec);
    }
  }

  _flyPieces(dt) {
    const list = this._flying;
    if (!list.length) return;
    const k = clamp01((T.wreck - this._t) / 0.6);
    const grav = CFG.GRAVITY * 0.4;
    const P = this.game.particles;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const m = r.mesh;
      if (dt > 0) {
        r.vel.y += grav * dt;
        r.C.addScaledVector(r.vel, dt);
        _q.setFromAxisAngle(r.axis, r.spin * dt);
        r.q.premultiply(_q);
      }
      m.quaternion.copy(r.q);
      m.scale.copy(r.s).multiplyScalar(Math.max(k, 0.0001));
      m.position.copy(r.c).multiplyScalar(k).applyQuaternion(r.q).negate().add(r.C);
      if (r.smoke && P && dt > 0 && k > 0.2) P.stream('darkSmoke', r.C, 9, dt, _optSmoke);
    }
  }

  _restorePieces() {
    const list = this._flying;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      r.parent.add(r.mesh);
      r.mesh.position.copy(r.pos);
      r.mesh.quaternion.copy(r.quat);
      r.mesh.scale.copy(r.scl);
      r.mesh.visible = r.vis;
    }
    list.length = 0;
  }

  // ---------------------------------------------------------------- fixed step
  fixedUpdate(dt) {
    if (!this.active || !this.model || !(dt > 0)) return;
    if (this.state === 'wreck') {
      this._t += dt;
      if (this._t >= T.wreck) this._finish();
      return;
    }
    const p = this.p, pp = this.pp;
    for (let i = 0; i < POSE_KEYS.length; i++) pp[POSE_KEYS[i]] = p[POSE_KEYS[i]];
    this._px = this.x;
    this._st += dt;
    this._t += dt;
    this._hold = false;
    const pl = this.game.player;
    const hero = pl && pl.alive === false ? null : this._hero();

    switch (this.state) {
      case 'rising':
        this._stepRise(dt);
        break;
      case 'fight':
        this._idlePose(dt, hero);
        this._think(dt, hero);
        this._move(dt, hero);
        break;
      case 'stagger':
        this._stepStagger(dt);
        break;
      case 'dying':
        this._stepDying(dt);
        break;
      default:
        break;
    }
    if (!this.active || this.state === 'wreck') return;
    this._applyPose(p, this.x);
    this._readNodes();
    this._refreshTargets();
    if (this.state === 'fight') this._stepHazards(dt, hero);
  }

  _stomp(power) {
    const g = this.game;
    this._shake(power);
    this._sfx('bossStomp');
    this._gridKick = Math.max(this._gridKick, power);
    if (power > 0.5 && g.gfx && typeof g.gfx.addShock === 'function') g.gfx.addShock({ x: this.x, y: this.y, z: -4 }, 0.7, 20);
  }

  _stepRise(dt) {
    const p = this.p;
    const u = clamp01(this._t / T.rise);
    p.rise = ease.inOutCubic(u);
    p.lean = lerp(-0.08, 0.05, u);
    p.headPitch = lerp(-0.3, 0.2, u * u);
    p.ballLift = D.chain - 3;
    this._rumble -= dt;
    if (this._rumble <= 0) {
      this._rumble = 0.3;
      this._shake(0.22 + 0.22 * u);
    }
    if (u >= 1) {
      p.rise = 1;
      this.rising = false;
      this.state = 'fight';
      this._t = 0;
      this._gap = 0.45;
      this._stomp(0.75);
    }
  }

  _stepStagger(dt) {
    const p = this.p;
    const u = clamp01(this._t / T.stagger);
    p.lean = lerp(-0.12, 0.03, ease.inOutCubic(u));
    p.headYaw = Math.sin(this._t * 17) * 0.25 * (1 - u);
    p.headPitch = damp(p.headPitch, -0.1, 5, dt);
    p.swing = Math.sin(this._t * 4) * 0.22 * (1 - u);
    p.stamp = damp(p.stamp, this.phase === 2 ? 0.42 : 0, 4, dt);
    p.racks = damp(p.racks, 0, 6, dt);
    p.shutter = damp(p.shutter, this.phase === 3 ? 1 : 0, 6, dt);
    p.ballLift = damp(p.ballLift, this._liftFor(IDLE_BALL), 3, dt);
    this._boomT -= dt;
    if (this._boomT <= 0) {
      this._boomT = 0.32;
      const node = this._node[this.phase === 2 ? 'stamp' : 'pen'];
      node.getWorldPosition(_w);
      this._explode({ x: _w.x + rnd(-1.2, 1.2), y: _w.y + rnd(-1, 1), z: _w.z + 0.5 }, 1.1, { material: 'boss', grounded: false, shake: false });
    }
    if (u >= 1) {
      this.state = 'fight';
      this._t = 0;
      this._gap = 0.35;
    }
  }

  _stepDying(dt) {
    const p = this.p;
    const t = this._t;
    const u = clamp01(t / T.die);
    p.lean = -0.06 + Math.sin(t * 9) * 0.03 + u * 0.1;
    p.headYaw = Math.sin(t * 14) * 0.22;
    p.headPitch = damp(p.headPitch, 0.5, 3, dt);
    p.swing = Math.sin(t * 5) * 0.3;
    p.stamp = damp(p.stamp, 0.6, 4, dt);
    p.racks = 0.5 + 0.5 * Math.sin(t * 23);
    p.shutter = damp(p.shutter, 1, 8, dt);
    p.ballLift = damp(p.ballLift, 0, 2, dt);
    this._boomT -= dt;
    if (this._boomT <= 0 && this._anchors.length) {
      this._boomT = 0.13;
      const node = this._anchors[(Math.random() * this._anchors.length) | 0];
      node.getWorldPosition(_w);
      this._explode({ x: _w.x + rnd(-1.5, 1.5), y: _w.y + rnd(-1.5, 1.5), z: _w.z + 0.6 }, rnd(1, 2), { material: 'boss', grounded: false, shake: false });
      this._shake(0.22);
      this._flashAll(0.6);
    }
    if (u >= 1) this._blast();
  }

  // Everything an attack does not hold drifts back to its resting place.
  _idlePose(dt, hero) {
    const p = this.p;
    const kind = this._atk ? this._a.kind : '';
    const hx = hero ? hero.x - this.x : 0;
    p.headYaw = damp(p.headYaw, clamp(hx / 13, -0.6, 0.6), 4, dt);
    p.headPitch = damp(p.headPitch, kind === 'drones' ? -0.25 : 0.18, 4, dt);
    if (kind !== 'stamp') {
      p.stamp = damp(p.stamp, this.phase === 2 ? 0.42 : 0, 3, dt);
      p.stampX = damp(p.stampX, this.phase === 2 ? -7 : clamp(hx, REACH0, REACH1), 2.5, dt);
      p.lean = damp(p.lean, 0.03, 4, dt);
    }
    if (!isSweep(kind)) {
      p.swing = damp(p.swing, 0, 3, dt);
      p.ballLift = damp(p.ballLift, this._liftFor(IDLE_BALL), 3, dt);
    }
    if (kind !== 'laser') {
      p.penAim = damp(p.penAim, hx, 2, dt);
      p.penY = damp(p.penY, 1.2, 3, dt);
    }
    if (kind !== 'fineprint') p.racks = damp(p.racks, 0, 5, dt);
    p.shutter = damp(p.shutter, this.phase === 3 ? 1 : 0, 3.5, dt);
  }

  _move(dt, hero) {
    if (!hero || this._hold) {
      this._walking = false;
      return;
    }
    const kind = this._atk ? this._a.kind : '';
    let off = 2;
    if (kind === 'stamp' || (this.phase === 1 && !kind)) off = STAMP_SIDE;
    else if (isSweep(kind) || (this.phase === 2 && !kind)) off = -this._tipOff;
    let want = hero.x + off;
    const lv = this.game.level;
    const b = lv && lv.bounds;
    if (b && b.x1 - b.x0 > 20) want = clamp(want, b.x0 + 5, b.x1 - 5);
    if (!this._walking && Math.abs(want - this.x) > 2.2) this._walking = true;
    if (!this._walking) return;
    const nx = approach(this.x, want, WALK[this.phase - 1] * dt);
    const step = Math.abs(nx - this.x);
    this.x = nx;
    const before = Math.floor(this.p.walk / PI);
    this.p.walk += step * 0.8;
    if (Math.floor(this.p.walk / PI) !== before) this._stomp(0.26);
    if (Math.abs(want - this.x) < 0.25) this._walking = false;
  }

  // ---------------------------------------------------------------- attacks
  _think(dt, hero) {
    if (this._atk) {
      this._a.t += dt;
      if (this._runAttack(dt, hero)) {
        this._atk = false;
        this.attack = null;
        this._gap = GAP[this.phase - 1];
      }
      return;
    }
    this._gap -= dt;
    if (this._gap > 0 || !hero) return;
    const pat = PATTERNS[this.phase - 1];
    const kind = pat[this._pi % pat.length];
    this._pi++;
    this._startAttack(kind, hero);
  }

  _startAttack(kind, hero) {
    const a = this._a;
    a.kind = kind;
    a.stage = 0;
    a.t = 0;
    a.acc = 0;
    a.n = 0;
    a.left = 0;
    a.s0 = 0;
    a.high = kind === 'sweepHigh';
    this._atk = true;
    this.attack = kind;
    if (isSweep(kind)) {
      a.dir = hero.x >= this._tipX ? -1 : 1;
      this._sfx('telegraph');
    } else if (kind === 'laser') {
      const d = this._rand() < 0.5 ? -1 : 1;
      a.x0 = hero.x - d * LASER_REACH;
      a.x1 = hero.x + d * LASER_REACH;
      a.dir = d;
      this._sfx('bossCharge');
    } else {
      this._sfx('telegraph');
    }
  }

  _next(a) {
    a.stage++;
    a.t = 0;
  }

  _runAttack(dt, hero) {
    const a = this._a;
    switch (a.kind) {
      case 'stamp': return this._runStamp(a, dt, hero);
      case 'fineprint': return this._runPrint(a, dt, hero);
      case 'sweepLow':
      case 'sweepHigh': return this._runSweep(a, dt);
      case 'laser': return this._runLaser(a, dt);
      case 'drones': return this._runDrones(a, hero);
      default: return true;
    }
  }

  _runStamp(a, dt, hero) {
    const p = this.p;
    const fast = this.phase === 3;
    if (a.stage === 0) {
      const dur = fast ? 0.6 : 0.9;
      p.stamp = approach(p.stamp, 0, dt * 4);
      p.lean = damp(p.lean, -0.02, 5, dt);
      if (a.t < dur - 0.24 && hero) {
        p.stampX = damp(p.stampX, clamp(hero.x + (hero.vx || 0) * 0.12 - this.x, REACH0, REACH1), 10, dt);
      } else {
        this._hold = true;
      }
      a.left = Math.max(0, dur - a.t);
      if (a.t >= dur) {
        this._next(a);
        this._sfx('whoosh');
      }
    } else if (a.stage === 1) {
      this._hold = true;
      const u = clamp01(a.t / 0.14);
      p.stamp = ease.inQuad(u);
      p.lean = lerp(-0.02, 0.12, u);
      if (u >= 1) {
        p.stamp = 1;
        this._slam(hero);
        this._next(a);
      }
    } else if (a.stage === 2) {
      this._hold = true;
      p.stamp = 1;
      p.lean = damp(p.lean, 0.08, 6, dt);
      if (a.t >= (fast ? 0.7 : 1.05)) this._next(a);
    } else {
      this._hold = true;
      const u = clamp01(a.t / 0.55);
      p.stamp = 1 - ease.inOutCubic(u);
      p.lean = lerp(0.08, 0.03, u);
      if (u >= 1) return true;
    }
    return false;
  }

  _slam(hero) {
    const g = this.game;
    const x = this._pad.x, y = this.y;
    const pos = { x, y: y + 0.05, z: 0 };
    const fx = g.fx;
    if (fx && typeof fx.shockwave === 'function') fx.shockwave(pos, 7, PALETTE.halcyonRed, 0.5);
    const P = g.particles;
    if (P) {
      P.burst('dust', pos, 20, { radius: D.stampHalfW, scale: 1.6 });
      P.burst('spark', pos, 26, { radius: D.stampHalfW * 0.8, floor: y });
      P.burst('paper', { x, y: y + 1, z: 0 }, 10, { radius: 1.5, spread: 1.4 });
    }
    if (g.debris) g.debris.spawn({ x, y: y + 0.2, z: 0 }, 8, { speed: 8, up: 8, size: 0.22, material: 'concrete', spreadZ: 1, radius: D.stampHalfW });
    if (g.gfx) {
      if (typeof g.gfx.addShock === 'function') g.gfx.addShock(pos, 0.9, 16);
      if (typeof g.gfx.flashLight === 'function') g.gfx.flashLight({ x, y: y + 1, z: 1 }, PALETTE.halcyonRed, 60, 0.3);
    }
    this._shake(0.65);
    if (g.cam && typeof g.cam.kick === 'function') g.cam.kick(0, -0.3);
    if (g.clock && typeof g.clock.hitStop === 'function') g.clock.hitStop(0.05);
    this._sfx('bossStamp');
    this._gridKick = 1;

    for (const dir of [-1, 1]) {
      let w = null;
      for (let i = 0; i < this._waves.length; i++) {
        if (!this._waves[i].on) {
          w = this._waves[i];
          break;
        }
      }
      if (!w) break;
      w.on = true;
      w.x = x + dir * D.stampHalfW;
      w.dir = dir;
      w.life = WAVE_LIFE;
      w.hit = false;
    }

    const d = this._decals[this._decalI++ % this._decals.length];
    d.life = 6;
    d.mesh.visible = true;
    d.mesh.position.set(x, y + 0.035, 0.25);
    d.mesh.rotation.set(0, rnd(-0.22, 0.22), 0);

    if (hero && Math.abs(hero.x - x) < D.stampHalfW + hero.w * 0.5 - 0.1 && hero.y < y + 2.2 && hero.y > y - 0.5) this._hitHero(x);
  }

  _runPrint(a, dt, hero) {
    const p = this.p;
    if (a.stage === 0) {
      p.racks = ease.outQuad(clamp01(a.t / 0.55));
      if (a.t >= 0.55) this._next(a);
    } else if (a.stage === 1) {
      p.racks = 1;
      const every = this.phase >= 2 ? 0.085 : 0.1;
      a.acc += dt;
      while (a.acc >= every) {
        a.acc -= every;
        this._firePrint(a.n++, hero);
      }
      if (a.t >= (this.phase === 3 ? 1.2 : 1.5)) this._next(a);
    } else {
      p.racks = 1 - clamp01(a.t / 0.4);
      if (a.t >= 0.4) return true;
    }
    return false;
  }

  _firePrint(n, hero) {
    const pr = this.game.projectiles;
    if (!pr || typeof pr.fireEnemy !== 'function' || !hero) return;
    const node = n % 2 ? this._node.rackL : this._node.rackR;
    this._project(node, _pr);
    const tx = hero.x + (hero.vx || 0) * 0.5 + (this._rand() * 2 - 1) * 4.5;
    const ty = this.y + 0.9;
    const dx = tx - _pr.x, dy = ty - _pr.y;
    const len = Math.hypot(dx, dy) || 1;
    const sp = 13 + this._rand() * 3;
    pr.fireEnemy('fineprint', _pr.x, _pr.y, (dx / len) * sp, (dy / len) * sp, { life: 4 });
    const P = this.game.particles;
    if (P) {
      node.getWorldPosition(_w);
      P.emit('glow', _w, { color: 0xe2d4ff, scale: 1.4 });
    }
  }

  _runSweep(a, dt) {
    const p = this.p;
    const fast = this.phase === 3;
    const h = a.high ? HIGH_BALL : LOW_BALL;
    if (a.stage === 0) {
      const dur = fast ? 0.55 : 0.8;
      p.swing = damp(p.swing, a.dir * SWING, 6, dt);
      p.ballLift = damp(p.ballLift, this._liftFor(h), 6, dt);
      a.left = Math.max(0, dur - a.t);
      if (a.t >= dur) {
        a.s0 = p.swing;
        p.ballLift = this._liftFor(h);
        this._next(a);
        this._sfx('whoosh');
      }
    } else if (a.stage === 1 || a.stage === 2) {
      this._hold = true;
      const dur = fast ? 0.9 : 1.15;
      const u = clamp01(a.t / dur);
      p.swing = a.s0 * Math.cos(PI * u) * (a.stage === 1 ? 1 : -1);
      p.ballLift = this._liftFor(h);
      if (u >= 1) {
        if (a.stage === 1 && fast) {
          this._next(a);
          this._sfx('whoosh');
        } else {
          a.stage = 3;
          a.t = 0;
        }
      }
    } else {
      p.swing = damp(p.swing, 0, 4, dt);
      p.ballLift = damp(p.ballLift, this._liftFor(IDLE_BALL), 4, dt);
      if (a.t >= 0.6) return true;
    }
    return false;
  }

  _runLaser(a, dt) {
    const p = this.p;
    this._hold = true;
    if (a.stage === 0) {
      p.penAim = damp(p.penAim, a.x0 - this.x, 9, dt);
      p.penY = damp(p.penY, 0, 9, dt);
      a.left = Math.max(0, 0.75 - a.t);
      if (a.t >= 0.75) {
        p.penAim = a.x0 - this.x;
        p.penY = 0;
        this._next(a);
        this._sfx('bossLaser');
      }
    } else if (a.stage === 1) {
      const dur = this.phase === 3 ? 1.2 : 1.5;
      const u = clamp01(a.t / dur);
      p.penAim = lerp(a.x0, a.x1, u) - this.x;
      p.penY = 0;
      if (u >= 1) this._next(a);
    } else if (a.t >= 0.3) {
      return true;
    }
    return false;
  }

  _runDrones(a, hero) {
    const en = this.game.enemies;
    if (!en || typeof en.spawn !== 'function' || !hero) return true;
    if (a.stage === 0) {
      const alive = typeof en.aliveCount === 'function' ? en.aliveCount() : 0;
      if (alive >= 4) return true;
      a.n = alive < 2 ? 3 : 2;
      this._next(a);
      return false;
    }
    if (a.t < 0.5) return false;
    for (let i = 0; i < a.n; i++) {
      const side = i % 2 ? -1 : 1;
      try {
        en.spawn('server', hero.x + side * (9 + i), this.y + 6.5 + i, { dir: -side });
      } catch (err) {
        /* the fight goes on without them */
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- hazards against the hero
  _stepHazards(dt, hero) {
    const floor = this.y;
    const a = this._a;
    const on = this._atk;

    if (hero && on && a.kind === 'stamp' && a.stage === 1) {
      const pad = this._pad;
      if (pad.y < floor + 3 && Math.abs(hero.x - pad.x) < D.stampHalfW + hero.w * 0.5 - 0.1 &&
        hero.y + hero.h > pad.y - 0.15 && hero.y < pad.y + D.stampDrop) this._hitHero(pad.x);
    }

    for (let i = 0; i < this._waves.length; i++) {
      const w = this._waves[i];
      if (!w.on) continue;
      w.x += w.dir * WAVE_SPEED * dt;
      w.life -= dt;
      if (w.life <= 0) {
        w.on = false;
        continue;
      }
      if (hero && !w.hit && Math.abs(hero.x - w.x) < 0.45 + hero.w * 0.5 && hero.y < floor + WAVE_H && hero.y > floor - 0.5) {
        w.hit = true;
        this._hitHero(w.x - w.dir);
      }
    }

    if (hero && on && isSweep(a.kind) && (a.stage === 1 || a.stage === 2)) {
      if (circleBox(this._ball.x, this._ball.y, D.ballR * 0.9, hero)) this._hitHero(this._ball.x - (this._ballVx >= 0 ? 1 : -1));
    }

    if (hero && on && a.kind === 'laser' && a.stage === 1) {
      const lx = this.x + this.p.penAim;
      if (Math.abs(hero.x - lx) < 0.4 + hero.w * 0.35 && hero.y < floor + LASER_H && hero.y > floor - 0.5) this._hitHero(lx - a.dir);
    }
  }

  // ---------------------------------------------------------------- for the autopilot
  targets() {
    return this._tg;
  }

  _threat(kind, x0, x1, y0, y1, inSec, vx) {
    let o = this._threatPool[this._tn];
    if (!o) o = this._threatPool[this._tn] = { kind: '', x0: 0, x1: 0, y0: 0, y1: 0, inSec: 0, vx: 0 };
    o.kind = kind;
    o.x0 = x0;
    o.x1 = x1;
    o.y0 = y0;
    o.y1 = y1;
    o.inSec = inSec;
    o.vx = vx || 0;
    this._threats[this._tn++] = o;
  }

  threats() {
    const out = this._threats;
    this._tn = 0;
    if (this.active && this.state === 'fight') {
      const floor = this.y;
      const a = this._a;
      if (this._atk) {
        if (a.kind === 'stamp' && a.stage <= 1) {
          const sx = a.stage === 0 ? this.x + this.p.stampX : this._pad.x;
          this._threat('stamp', sx - D.stampHalfW - 0.4, sx + D.stampHalfW + 0.4, floor, floor + 3, a.stage === 0 ? a.left + 0.14 : 0, 0);
        } else if (isSweep(a.kind)) {
          const y0 = a.high ? floor + HIGH_BALL - D.ballR : floor;
          const y1 = a.high ? floor + HIGH_BALL + D.ballR : floor + LOW_BALL + D.ballR;
          if (a.stage === 0) {
            this._threat(a.kind, this._tipX - 5.5, this._tipX + 5.5, y0, y1, a.left + 0.3, 0);
          } else if (a.stage <= 2) {
            this._threat('ball', this._ball.x - D.ballR, this._ball.x + D.ballR, this._ball.y - D.ballR, this._ball.y + D.ballR, 0, this._ballVx);
            this._threat(a.kind, this._tipX - 5.5, this._tipX + 5.5, y0, y1, 0, this._ballVx);
          }
        } else if (a.kind === 'laser' && a.stage <= 1) {
          const dur = this.phase === 3 ? 1.2 : 1.5;
          const lx = a.stage === 0 ? a.x0 : this.x + this.p.penAim;
          this._threat('laser', lx - 0.6, lx + 0.6, floor, floor + LASER_H, a.stage === 0 ? a.left : 0, (a.x1 - a.x0) / dur);
        }
      }
      for (let i = 0; i < this._waves.length; i++) {
        const w = this._waves[i];
        if (w.on && !w.hit) this._threat('shock', w.x - 0.6, w.x + 0.6, floor, floor + WAVE_H, 0, w.dir * WAVE_SPEED);
      }
    }
    out.length = this._tn;
    return out;
  }

  // ---------------------------------------------------------------- frame
  frame(dt, timeSec) {
    if (!this.active || !this.model) return;
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    const t = typeof timeSec === 'number' ? timeSec : this._clock + dt;
    this._clock = t;
    const pv = this._pv;
    if (this.state === 'wreck') {
      this._flyPieces(dt);
      this._frameFx(dt, t, pv);
      return;
    }

    // draw between the last two fixed steps
    this._ft += dt;
    let lag = this._ft - this._st;
    if (lag > FIXED) {
      lag = FIXED;
      this._ft = this._st + FIXED;
    } else if (lag < 0) {
      lag = 0;
      this._ft = this._st;
    }
    const al = lag / FIXED;
    this._al = al;
    const p = this.p, pp = this.pp;
    for (let i = 0; i < POSE_KEYS.length; i++) {
      const k = POSE_KEYS[i];
      pv[k] = pp[k] + (p[k] - pp[k]) * al;
    }
    let vx = this._px + (this.x - this._px) * al;
    pv.lean += Math.sin(t * 1.3) * 0.006;
    pv.headYaw += Math.sin(t * 0.7) * 0.02;
    if (this.rising) vx += Math.sin(t * 47) * 0.08 * (1 - pv.rise);
    else if (this.dying) vx += Math.sin(t * 63) * 0.1;
    this._vx = vx;
    this._applyPose(pv, vx);

    const f = this._flash;
    for (const id in f) {
      const v = f[id];
      if (v <= 0) continue;
      const n = v - dt * 7;
      if (n <= 0) {
        f[id] = 0;
        this._call('setFlash', id, 0);
      } else {
        this._call('setFlash', id, v);
        f[id] = n;
      }
    }
    this._frameFx(dt, t, pv);
  }

  _placeBeam(mesh, a, b, width) {
    const cam = this.game.gfx.camera;
    _x.subVectors(b, a);
    const len = _x.length();
    if (len < 0.01) {
      mesh.visible = false;
      return;
    }
    _x.multiplyScalar(1 / len);
    _z.subVectors(cam.position, a);
    _z.addScaledVector(_x, -_z.dot(_x));
    if (_z.lengthSq() < 1e-6) _z.set(0, 0, 1);
    _z.normalize();
    _y.crossVectors(_z, _x);
    _mat.makeBasis(_x, _y, _z);
    mesh.quaternion.setFromRotationMatrix(_mat);
    mesh.position.copy(a);
    mesh.scale.set(len, width, 1);
  }

  _frameFx(dt, t, pv) {
    const g = this.game;
    const P = g.particles;
    const a = this._a;
    const floor = this.y;
    const wreck = this.state === 'wreck';
    const fight = this.state === 'fight' && this._atk;

    // the warning on the floor
    let show = false, mx = 0, mw = 1, md = 2, mc = PALETTE.halcyonRed;
    if (fight) {
      if (a.kind === 'stamp' && a.stage <= 1) {
        this._node.pad.getWorldPosition(_w);
        show = true;
        mx = _w.x;
        mw = D.stampHalfW * 2 + 0.5;
        md = 2.4;
      } else if (isSweep(a.kind) && a.stage === 0) {
        show = true;
        mx = this._tipX;
        mw = 11;
        md = 1.5;
        mc = a.high ? PALETTE.specialCyan : PALETTE.fireOrange;
      } else if (a.kind === 'laser' && a.stage === 0) {
        show = true;
        mx = a.x0;
        mw = 1.3;
        md = 1.8;
        mc = LASER_COLOR;
      }
    }
    this._marker.visible = show;
    if (show) {
      this._marker.position.set(mx, floor + 0.05, 0.1);
      this._marker.scale.set(mw, 1, md);
      this._markerMat.color.setHex(mc).multiplyScalar(2.2);
      this._markerMat.opacity = 0.32 + 0.24 * Math.sin(t * 20);
    }

    // the pen
    const lz = fight && a.kind === 'laser' && a.stage <= 1;
    this._beam.visible = lz;
    if (lz) {
      const hot = a.stage === 1;
      this._node.nib.getWorldPosition(_a);
      _b.set(this._vx + pv.penAim, floor + pv.penY, 0);
      this._placeBeam(this._beam, _a, _b, hot ? 0.95 : 0.16);
      this._beamU.uTime.value = t;
      this._beamU.uIntensity.value = hot ? 5 : 0.5 + 0.4 * Math.sin(t * 30);
      if (hot && dt > 0) {
        _pt.x = _b.x;
        _pt.y = floor + 0.08;
        _pt.z = 0;
        if (P) {
          _dir.x = -a.dir * 0.4;
          _dir.y = 1;
          _dir.z = 0;
          _optDir.cone = 0.8;
          _optDir.floor = floor;
          _optDir.scale = 1;
          P.stream('spark', _pt, 90, dt, _optDir);
          P.stream('smoke', _pt, 14, dt);
        }
        this._lightT -= dt;
        if (this._lightT <= 0 && g.gfx && typeof g.gfx.flashLight === 'function') {
          this._lightT = 0.07;
          g.gfx.flashLight({ x: _b.x, y: floor + 0.6, z: 0.8 }, LASER_COLOR, 40, 0.12);
        }
      }
    }

    // shock waves running along the floor
    for (let i = 0; i < this._waves.length; i++) {
      const w = this._waves[i];
      const m = this._crests[i];
      m.visible = w.on && !wreck;
      if (!m.visible) continue;
      const k = clamp01(w.life / WAVE_LIFE);
      const x = w.x + w.dir * WAVE_SPEED * (this._al - 1) * FIXED;
      m.position.set(x, floor, 0.1);
      m.scale.set(1, 0.4 + 0.6 * k, 1);
      if (P && dt > 0) {
        _pt.x = x;
        _pt.y = floor + 0.1;
        _pt.z = 0.2;
        _dir.x = -w.dir;
        _dir.y = 0.8;
        _dir.z = 0;
        _optDir.cone = 0.6;
        _optDir.floor = floor;
        _optDir.scale = 1;
        P.stream('spark', _pt, 60, dt, _optDir);
        P.stream('dust', _pt, 24, dt);
      }
    }

    // what the stamp leaves behind
    for (let i = 0; i < this._decals.length; i++) {
      const d = this._decals[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      d.mat.opacity = clamp01(d.life / 1.5) * 0.85;
      if (d.life <= 0) d.mesh.visible = false;
    }

    if (!wreck && P && dt > 0) {
      // the ball grinding along the floor
      if (fight && isSweep(a.kind) && (a.stage === 1 || a.stage === 2)) {
        this._node.ball.getWorldPosition(_w);
        if (_w.y - D.ballR < floor + 0.35) {
          _pt.x = _w.x;
          _pt.y = floor + 0.06;
          _pt.z = _w.z;
          _dir.x = this._ballVx >= 0 ? -1 : 1;
          _dir.y = 0.6;
          _dir.z = 0;
          _optDir.cone = 0.5;
          _optDir.floor = floor;
          _optDir.scale = 1.2;
          P.stream('spark', _pt, 110, dt, _optDir);
        }
      }
      // wounds
      for (let i = 0; i < PART_IDS.length; i++) {
        const id = PART_IDS[i];
        const lvl = this._lvl[id];
        if (lvl <= 0) continue;
        const list = this._dmgNodes[id];
        for (let k = 0; k < list.length && k < 2; k++) {
          list[k].getWorldPosition(_w);
          P.stream('darkSmoke', _w, 1.5 * lvl, dt, _optSmoke);
          if (lvl >= 3) P.stream('ember', _w, 5, dt, _optEmber);
        }
      }
      // breaking out of the ground
      if (this.rising) {
        _pt.x = this._vx + rnd(-9, 9);
        _pt.y = floor + 0.2;
        _pt.z = -5.6;
        P.stream('dust', _pt, 50, dt, _optBig);
        _pt.y = floor + rnd(2, 12);
        _pt.z = -4;
        P.stream('paper', _pt, 10, dt);
      }
    }

    let glow = 0.15;
    if (this.dying) glow = 1 + clamp01(this._t / T.die) * 0.7 + 0.3 * Math.sin(t * 31);
    else if (this.phase === 3) glow = 0.7 + 0.3 * Math.sin(t * 7);
    if (!wreck) this._call('setCoreGlow', glow);

    this._gridKick = Math.max(0, this._gridKick - dt * 2.5);
    const bd = g.backdrop;
    if (bd && typeof bd.setGridIntensity === 'function') {
      const base = wreck ? 1 : 1 + Math.max(0, this.phase - 1) * 0.2 + (this.dying ? 0.5 + 0.5 * Math.sin(t * 40) : 0);
      bd.setGridIntensity(base + this._gridKick * 0.9);
    }
  }
}