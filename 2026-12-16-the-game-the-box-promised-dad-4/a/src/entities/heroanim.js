// HOME BY SIX — procedural animation that keeps Walt in the wide-kneed half-crouch of the painting.
//
// How it works:
//   * Every state (idle, run, air, climb, slide, hurt, special) and every clip writes one flat POSE:
//     hip height, torso and head angles, two foot targets, two arms. Poses are cross-faded on a
//     state change and are exact afterwards, so a planted foot really is planted.
//   * Legs are solved with two-bone IK in the space of rig.root: the feet stay on the ground and
//     the limbs stay attached whatever the hips and the torso do. Arms are FK angles, an IK hand
//     target (ladder rungs, the neck, the helmet phone, the table) or, for the pistol arm, an aim
//     direction that the forearm follows exactly while the body runs under it.
//   * On top come a landing spring (with the knee click when he gets up again), the recoil of
//     the pistol, breathing, and the hand at the helmet while he is on the phone.
//
// Contract with the callers:
//   * update(dt, s) once per frame. s: {state, vx, vy, facing, onGround, groundY, aimX, aimY,
//     firing, onPhone, speedNorm, timeSec}. aimX = 0 with aimY = +-1 aims straight up or down.
//   * The animator never moves rig.root. It turns it (rotation.y) only when s.facing is +-1 and no
//     clip is playing: PI / 2 faces game-right, turns go past the camera, PI is the ladder.
//     Pass facing 0 (cutscenes) and the root is entirely yours.
//   * A clip started with playClip() overrides s.state until stopClip(). Non-looping clips hold
//     their last pose (clipDone is then true). CLIP_INFO lists durations, events and where his
//     hand ends up (punchClock.reach, in root space). During 'walkIn' move the root forward by
//     WALK_SPEED * speed metres per second and the feet will not slide.
//   * It also runs the face: head.update() is called here, and expressions follow the action
//     unless autoFace is false. An expression is only sent when it changes, so a cutscene may
//     override it afterwards.
//   * onFootstep(side) side is -1 for his left foot, +1 for his right. onEvent(name): 'knee',
//     and the clip events 'punch', 'crick', 'exhale', 'crack', 'sit', 'nod'.

import * as THREE from 'three';
import { CFG } from '../data/config.js';
import { TAU, clamp, clamp01, lerp, smoothstep, damp } from '../core/engine.js';

const PI = Math.PI;
const HALF_PI = Math.PI / 2;
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const RUN = num(CFG.player && CFG.player.runSpeed, 9.5);
const WINDUP = num(CFG.special && CFG.special.windup, 0.35);
const CLIMB_CYCLE = 0.72;          // two rungs
const RUNG_PLANT = 0.6;            // part of the climb cycle a hand or foot holds its rung
const WALK_SN = 0.12;

export const WALK_SPEED = 1.45;

const CLIPS = {
  titlePose: { loop: true, duration: Infinity, blend: 0.3 },
  punchClock: { loop: false, duration: 1.3, blend: 0.25, events: { punch: 0.56 }, reach: { x: 0.12, y: 1.2, z: 0.5 } },
  neckRoll: { loop: false, duration: 2.6, blend: 0.3, events: { crick: 1.2 } },
  deepBreath: { loop: false, duration: 2.4, blend: 0.3, events: { exhale: 1.15 } },
  walkIn: { loop: true, duration: Infinity, blend: 0.25 },
  adjustment: { loop: false, duration: WINDUP + 1.15, blend: 0.1, events: { crack: WINDUP } },
  sitTable: { loop: false, duration: 1.5, blend: 0.4, events: { sit: 0.45 }, seat: { hip: 0.56, hands: { x: 0.2, y: 0.81, z: 0.44 } } },
  nodOff: { loop: true, duration: Infinity, period: 4.4, blend: 0.5, events: { nod: 3.05 } }
};

export const CLIP_INFO = CLIPS;
export const CLIP_NAMES = Object.keys(CLIPS);

const KEYS = [
  'hipX', 'hipY', 'hipZ', 'pelP', 'pelY', 'pelR', 'spP', 'spY', 'spR', 'nkP', 'nkY', 'nkR', 'shr',
  'lfx', 'lfy', 'lfz', 'lfp', 'lfa', 'lkn', 'rfx', 'rfy', 'rfz', 'rfp', 'rfa', 'rkn',
  'laS', 'laZ', 'laT', 'laE', 'laW', 'lax', 'lay', 'laz', 'lpx', 'lpy', 'lpz', 'lwP', 'lwR', 'lfc',
  'raS', 'raZ', 'raT', 'raE', 'raW', 'rax', 'ray', 'raz', 'rpx', 'rpy', 'rpz', 'rwP', 'rwR', 'rfc',
  'aimW', 'aimP', 'aimE', 'aimYaw'
];
const NK = KEYS.length;
const FADE = { idle: 0.16, run: 0.12, air: 0.1, climb: 0.14, slide: 0.07, hurt: 0.05, special: 0.08 };
const REST_STATE = Object.freeze({ state: 'idle' });

function makePose() {
  const p = {};
  for (let i = 0; i < NK; i++) p[KEYS[i]] = 0;
  return p;
}

function copyPose(a, b) {
  for (let i = 0; i < NK; i++) {
    const k = KEYS[i];
    a[k] = b[k];
  }
}

const mx = (p, k, v, w) => {
  p[k] += (v - p[k]) * w;
};
const frac = (v) => v - Math.floor(v);
const smooth = (t) => t * t * (3 - 2 * t);
const backOut = (t) => {
  const c = 1.70158, u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

// The height of a hand or foot on the ladder: it rides its rung down, then reaches for the next.
function rung(ph, lo, hi) {
  ph = frac(ph);
  if (ph < RUNG_PLANT) return hi - (hi - lo) * (ph / RUNG_PLANT);
  return lo + (hi - lo) * smooth((ph - RUNG_PLANT) / (1 - RUNG_PLANT));
}

function rungSwing(ph) {
  ph = frac(ph);
  return ph < RUNG_PLANT ? 0 : Math.sin(PI * (ph - RUNG_PLANT) / (1 - RUNG_PLANT));
}

const _sa = new THREE.Vector3();
const _sb = new THREE.Vector3();

// Two-bone IK. rootPos, targetPos and bendDir are {x, y, z}; bendDir is the side the middle joint
// is pushed to. Returns `out` (or a new object) with angleA (between the first bone and the line
// to the target), angleB (the bend of the middle joint, 0 = straight), mid and end (Vector3: the
// middle joint and the reachable end) and reach (distance / chain length, above 1 = too far).
export function solveTwoBone(rootPos, targetPos, lenA, lenB, bendDir, out) {
  const o = out || {};
  if (!o.mid) o.mid = new THREE.Vector3();
  if (!o.end) o.end = new THREE.Vector3();
  const rx = rootPos.x || 0, ry = rootPos.y || 0, rz = rootPos.z || 0;
  _sa.set((targetPos.x || 0) - rx, (targetPos.y || 0) - ry, (targetPos.z || 0) - rz);
  const dist = _sa.length();
  if (dist > 1e-6) _sa.multiplyScalar(1 / dist);
  else _sa.set(0, -1, 0);
  const d = clamp(dist, Math.abs(lenA - lenB) + 0.02, (lenA + lenB) * 0.9995);
  const a = (lenA * lenA - lenB * lenB + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, lenA * lenA - a * a));
  if (bendDir) _sb.set(bendDir.x || 0, bendDir.y || 0, bendDir.z || 0);
  else _sb.set(0, 0, 1);
  _sb.addScaledVector(_sa, -_sb.dot(_sa));
  if (_sb.lengthSq() < 1e-8) {
    _sb.set(0, 0, 1).addScaledVector(_sa, -_sa.z);
    if (_sb.lengthSq() < 1e-8) _sb.set(1, 0, 0);
  }
  _sb.normalize();
  o.mid.set(rx, ry, rz).addScaledVector(_sa, a).addScaledVector(_sb, h);
  o.end.set(rx, ry, rz).addScaledVector(_sa, d);
  o.angleA = Math.acos(clamp(a / lenA, -1, 1));
  o.angleB = PI - Math.acos(clamp((lenA * lenA + lenB * lenB - d * d) / (2 * lenA * lenB), -1, 1));
  o.reach = dist / (lenA + lenB);
  return o;
}

const _mA = new THREE.Matrix4();
const _mB = new THREE.Matrix4();
const _pq = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _qFK = new THREE.Quaternion();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _v6 = new THREE.Vector3();
const _X = new THREE.Vector3();
const _Y = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _AX = new THREE.Vector3(1, 0, 0);
const _e = new THREE.Euler();
const _eFoot = new THREE.Euler(0, 0, 0, 'YXZ');
const _ik = { angleA: 0, angleB: 0, reach: 0, mid: new THREE.Vector3(), end: new THREE.Vector3() };

// The matrix of obj relative to root (obj must be root or one of its descendants).
function relMatrix(obj, root, out) {
  out.identity();
  let o = obj;
  while (o && o !== root) {
    o.updateMatrix();
    out.premultiply(o.matrix);
    o = o.parent;
  }
  return out;
}

export class HeroAnimator {
  constructor(rig) {
    this.rig = rig;
    this.j = rig.joints;
    const dm = rig.dims || {};
    const hipH = num(dm.hipHeight, 1.01);
    const foot = dm.foot || {};
    this.d = {
      thigh: num(dm.thigh, 0.45), shin: num(dm.shin, 0.44),
      upperArm: num(dm.upperArm, 0.3), foreArm: num(dm.foreArm, 0.27),
      hipHeight: hipH, hipStand: num(dm.hipStand, hipH - 0.15),
      ankle: num(dm.ankleHeight, 0.12),
      toeJoint: Math.abs(num(foot.toeJoint, 0.135)), heel: Math.abs(num(foot.heel, 0.08))
    };
    const hips = this.j.hips;
    const r = hips.userData && hips.userData.rest;
    this.hipsRest = r && typeof r.x === 'number' ? new THREE.Vector3(r.x, r.y, r.z) : hips.position.clone();
    this.pelvisOff = this.hipsRest.y - hipH;

    this.onFootstep = null;
    this.onEvent = null;
    this.autoFace = true;

    this.time = 0;
    this.phase = 0;
    this.climbPhase = 0;
    this.yaw = HALF_PI;
    this.key = null;
    this.fade = 1;
    this.fadeDur = 0.1;
    this.pose = makePose();
    this.from = makePose();
    this.tgt = makePose();
    this.out = makePose();
    this._base(this.pose);
    this.kick = 0;
    this.squash = 0;
    this.squashV = 0;
    this.impact = 0;
    this.kneeArmed = false;
    this.wasGround = true;
    this.prevVy = 0;
    this.idleT = 0;
    this.phoneW = 0;
    this.aimPhi = 0;
    this.aimHold = 0;
    this.specT = 0;
    this.clip = null;
    this._serial = 0;
    this._face = '';
    this._idleFace = 'tired';
    this._clipFace = 'tired';
    this._curlL = -1;
    this._phoneOn = false;
    this._g = { stride: 1.2, duty: 0.6, half: 0.3, lift: 0.1, bob: 0.01, base: this.d.hipStand };
    this._neckPos = new THREE.Vector3(0, this.d.hipStand + 0.58, 0.12);
    this._headPos = new THREE.Vector3(0, this.d.hipStand + 0.65, 0.14);
  }

  // ---------------------------------------------------------------- public
  get clipTime() {
    return this.clip ? this.clip.t : 0;
  }

  get clipDone() {
    return this.clip ? this.clip.done : true;
  }

  get clipName() {
    return this.clip ? this.clip.name : null;
  }

  // options: loop, speed, onEvent(name), blend (seconds of cross-fade, 0 = a hard cut)
  playClip(name, opts = {}) {
    const info = CLIPS[name];
    if (!info) return false;
    this.clip = {
      name, info, t: 0, done: false, serial: ++this._serial,
      speed: opts.speed > 0 ? opts.speed : 1,
      loop: opts.loop !== undefined ? !!opts.loop : info.loop,
      onEvent: typeof opts.onEvent === 'function' ? opts.onEvent : null,
      blend: opts.blend !== undefined ? Math.max(0, opts.blend) : info.blend
    };
    return true;
  }

  stopClip() {
    this.clip = null;
  }

  // Recoil of the pistol: power 0..1.
  fireKick(power = 1) {
    this.kick = Math.min(1.2, this.kick + 0.75 * (power > 0 ? power : 1));
    this.aimHold = 0.55;
  }

  // Finishes the running cross-fade and calms the springs (after a teleport or a cut).
  snap() {
    this.fade = 1;
    this.squash = 0;
    this.squashV = 0;
    this.kneeArmed = false;
    this.kick = 0;
    this.wasGround = true;
    this.prevVy = 0;
  }

  // Sets the yaw for a facing (+-1); instant skips the turn.
  face(dir, instant = true) {
    const target = dir < 0 ? -HALF_PI : HALF_PI;
    if (instant) {
      this.yaw = target;
      this.rig.root.rotation.y = target;
    }
  }

  update(dt, s) {
    s = s || REST_STATE;
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    this.time = typeof s.timeSec === 'number' ? s.timeSec : this.time + dt;
    const clip = this.clip;
    const state = clip ? 'clip' : s.state || 'idle';
    const vx = s.vx || 0, vy = s.vy || 0;
    const sn = clamp01(typeof s.speedNorm === 'number' ? s.speedNorm : Math.abs(vx) / RUN);

    let key;
    if (clip) key = 'clip:' + clip.name + ':' + clip.serial;
    else if (state === 'land') key = sn > 0.15 ? 'run' : 'idle';
    else if (state === 'jump' || state === 'fall') key = 'air';
    else if (state === 'run' || state === 'climb' || state === 'slide' || state === 'hurt' || state === 'special') key = state;
    else key = 'idle';

    if (key !== this.key) {
      let dur = FADE[key] !== undefined ? FADE[key] : 0.14;
      if (clip) dur = clip.blend;
      else if (this.key && this.key.charCodeAt(0) === 99 && this.key.indexOf('clip:') === 0) dur = 0.25;
      if (this.key === null) dur = 0;
      copyPose(this.from, this.pose);
      this.fade = dur > 0 ? 0 : 1;
      this.fadeDur = dur > 0 ? dur : 0.1;
      if (key === 'special') this.specT = 0;
      if (key === 'idle') this.idleT = 0;
      this.key = key;
    }

    // clocks
    const ax = s.aimX !== undefined ? s.aimX : 1, ay = s.aimY || 0;
    this.aimPhi = damp(this.aimPhi, ay === 0 ? 0 : Math.atan2(ay, Math.abs(ax)), 22, dt);
    if (s.firing) this.aimHold = 0.55;
    else if (this.aimHold > 0) this.aimHold -= dt;

    const prevPhase = this.phase;
    let stepping = false;
    if (key === 'run') {
      const g = this._gait(sn);
      this.phase += ((Math.abs(vx) > 0.01 ? Math.abs(vx) : sn * RUN) * dt) / g.stride;
      stepping = s.onGround !== false;
    } else if (clip && clip.name === 'walkIn') {
      const g = this._gait(WALK_SN);
      this.phase += (WALK_SPEED * clip.speed * dt) / g.stride;
      stepping = true;
    }
    if (stepping) {
      if (Math.floor(this.phase) !== Math.floor(prevPhase)) this._step(-1);
      if (Math.floor(this.phase + 0.5) !== Math.floor(prevPhase + 0.5)) this._step(1);
    }
    if (key === 'climb') this.climbPhase += (vy * dt) / CLIMB_CYCLE;
    if (key === 'special') this.specT += dt;
    if (key === 'idle') {
      if (s.firing || s.onPhone || this.aimHold > 0) this.idleT = 0;
      else this.idleT += dt;
    }
    if (clip) this._advanceClip(clip, dt);

    if (!clip && s.facing) this._turn(s, key, dt);

    // the pose of this state
    const T = this.tgt;
    if (clip) this._clipPose(T, clip);
    else if (key === 'run') this._run(T, sn, true);
    else if (key === 'air') this._air(T, vy);
    else if (key === 'climb') this._climb(T, s);
    else if (key === 'slide') this._slide(T);
    else if (key === 'hurt') this._hurt(T);
    else if (key === 'special') this._special(T, this.specT);
    else this._idle(T, s);

    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeDur);
      const w = smooth(this.fade);
      const P = this.pose, F = this.from;
      for (let i = 0; i < NK; i++) {
        const k = KEYS[i];
        P[k] = F[k] + (T[k] - F[k]) * w;
      }
    } else {
      copyPose(this.pose, T);
    }

    // overlays
    const o = this.out;
    copyPose(o, this.pose);
    this._overlays(o, s, key, dt);
    this._apply(o);
    this._faceUpdate(key, state, s, dt);
  }

  // ---------------------------------------------------------------- clocks and events
  _emit(name) {
    const c = this.clip;
    if (c && c.onEvent) c.onEvent(name);
    if (this.onEvent) this.onEvent(name);
  }

  _step(side) {
    if (this.onFootstep) this.onFootstep(side);
  }

  _advanceClip(c, dt) {
    const info = c.info;
    const t0 = c.t;
    let t1 = t0 + dt * c.speed;
    const ev = info.events;
    const per = info.period > 0 ? info.period : c.loop && isFinite(info.duration) ? info.duration : 0;
    if (!c.loop && isFinite(info.duration) && t1 >= info.duration) {
      t1 = info.duration;
      c.done = true;
    }
    if (ev) {
      for (const name in ev) {
        const te = ev[name];
        if (per > 0) {
          if (Math.floor((t1 - te) / per) > Math.floor((t0 - te) / per)) this._emit(name);
        } else if (t0 < te && t1 >= te) {
          this._emit(name);
        }
      }
    }
    c.t = t1;
  }

  _turn(s, key, dt) {
    const dir = s.facing > 0 ? 1 : -1;
    let target = dir * HALF_PI;
    if (key === 'climb') {
      if (s.firing || this.aimHold > 0) target = dir * (HALF_PI + 0.6);
      else target = this.yaw >= 0 ? PI : -PI;
    }
    if (Math.abs(target - this.yaw) > PI + 0.01) this.yaw += target > this.yaw ? TAU : -TAU;
    this.yaw = damp(this.yaw, target, key === 'climb' ? 12 : 20, dt);
    this.rig.root.rotation.y = this.yaw;
  }

  // ---------------------------------------------------------------- poses
  // The half-crouch of the painting: knees bent and apart, back bent, head up.
  _base(p) {
    const d = this.d;
    p.hipX = 0;
    p.hipY = d.hipStand;
    p.hipZ = -0.02;
    p.pelP = 0.1;
    p.pelY = 0;
    p.pelR = 0;
    p.spP = 0.24;
    p.spY = 0;
    p.spR = 0;
    p.nkP = -0.2;
    p.nkY = 0;
    p.nkR = 0;
    p.shr = 0.05;
    p.lfx = 0.25;
    p.lfy = 0;
    p.lfz = -0.06;
    p.lfp = 0;
    p.lfa = 0.3;
    p.lkn = 0.6;
    p.rfx = -0.25;
    p.rfy = 0;
    p.rfz = 0.08;
    p.rfp = 0;
    p.rfa = 0.26;
    p.rkn = 0.6;
    p.laS = -0.22;
    p.laZ = 0.2;
    p.laT = -0.2;
    p.laE = -0.55;
    p.laW = 0;
    p.lax = 0.3;
    p.lay = 1.0;
    p.laz = 0.25;
    p.lpx = 0.6;
    p.lpy = -0.5;
    p.lpz = -0.6;
    p.lwP = 0;
    p.lwR = 0;
    p.lfc = 0.55;
    p.raS = -0.3;
    p.raZ = 0.16;
    p.raT = 0;
    p.raE = -0.9;
    p.raW = 0;
    p.rax = -0.3;
    p.ray = 1.0;
    p.raz = 0.3;
    p.rpx = -0.6;
    p.rpy = -0.5;
    p.rpz = -0.6;
    p.rwP = 0;
    p.rwR = 0;
    p.rfc = 1;
    p.aimW = 0;
    p.aimP = 0;
    p.aimE = 0.85;
    p.aimYaw = 0;
  }

  _breathe(p, amount) {
    const br = Math.sin(this.time * 1.7);
    p.hipY += (br * 0.006 - 0.004) * amount;
    p.spP += br * 0.014 * amount;
    p.shr += (br * 0.02 + 0.01) * amount;
    p.nkP -= br * 0.01 * amount;
  }

  // The left hand finds the back of his neck.
  _neckHand(p, w, t) {
    const n = this._neckPos;
    p.laW = Math.max(p.laW, w);
    p.lax = 0.035 + Math.sin(t * 6.5) * 0.018;
    p.lay = n.y + 0.06 + Math.cos(t * 6.5) * 0.02;
    p.laz = n.z - 0.1;
    p.lpx = 1;
    p.lpy = 0.35;
    p.lpz = 0.15;
    p.lwP = -0.5 * w;
    p.lfc = lerp(p.lfc, 0.35, w);
  }

  _idle(p, s) {
    this._base(p);
    this._breathe(p, 1);
    const t = this.time;
    const sw = Math.sin(t * 0.45);
    p.hipX = sw * 0.025;
    p.pelR = sw * 0.03;
    p.spR = -sw * 0.03;
    // the pistol at low ready, or up while he is shooting
    const up = s.firing || this.aimHold > 0 ? 1 : 0;
    p.aimW = 1;
    p.aimP = up ? this.aimPhi : -0.52 + Math.sin(t * 1.7) * 0.015;
    p.aimE = up ? 0.85 : 1.12;
    // standing still for a moment: he rubs his neck
    this._idleFace = 'tired';
    if (this.idleT > 1.6) {
      const tau = (this.idleT - 1.6) % 6.5;
      if (tau < 3.1) {
        const env = smoothstep(0, 0.45, tau) * (1 - smoothstep(2.6, 3.1, tau));
        this._neckHand(p, env, t);
        p.nkR += 0.16 * env;
        p.nkP += (0.1 + 0.06 * Math.sin(t * 3.2)) * env;
        p.nkY += 0.1 * Math.sin(t * 1.6) * env;
        p.shr += 0.06 * env;
        if (env > 0.3) this._idleFace = tau < 1.7 ? 'wince' : 'relief';
      }
    }
  }

  _gait(sn) {
    const d = this.d, g = this._g;
    g.duty = lerp(0.62, 0.3, sn);
    g.bob = 0.01 + 0.03 * sn;
    g.base = d.hipStand - 0.035 * sn;
    let half = lerp(1.25, 3.5, sn) * g.duty * 0.5;
    const v = g.base - g.bob - d.ankle;
    const reach = (d.thigh + d.shin) * 0.985;
    const maxH = Math.sqrt(Math.max(0.01, reach * reach - v * v)) * 1.06 - 0.03;
    if (half > maxH) half = maxH;
    g.half = half;
    g.stride = (2 * half) / g.duty;
    g.lift = lerp(0.06, 0.3, sn);
    return g;
  }

  // One foot of the gait: planted and travelling back with the ground, then swung forward.
  _foot(p, left, ph, g, sn) {
    ph = frac(ph);
    const push = 0.75 * (0.5 + 0.5 * sn);
    let z, y, pitch;
    if (ph < g.duty) {
      const u = ph / g.duty;
      z = g.half * (1 - 2 * u);
      y = 0;
      pitch = u < 0.18 ? -0.3 * sn * (1 - u / 0.18) : u > 0.62 ? push * smooth((u - 0.62) / 0.38) : 0;
    } else {
      const u = (ph - g.duty) / (1 - g.duty);
      z = -g.half + 2 * g.half * smooth(u) - 0.16 * sn * Math.sin(PI * u) * (1 - u);
      y = g.lift * Math.sin(PI * u) * (0.7 + 0.6 * (1 - u));
      pitch = push * (1 - u) * (1 - u) - 0.3 * sn * u * u * u;
    }
    if (left) {
      p.lfz = z;
      p.lfy = y;
      p.lfp = pitch;
    } else {
      p.rfz = z;
      p.rfy = y;
      p.rfp = pitch;
    }
  }

  _run(p, sn, gun) {
    const g = this._gait(sn);
    this._base(p);
    const ph = this.phase;
    const c = Math.cos(TAU * ph), sN = Math.sin(TAU * ph);
    p.hipY = g.base - g.bob * Math.cos(2 * TAU * (ph - g.duty * 0.5));
    p.hipZ = -0.02 - 0.03 * sn;
    p.hipX = 0.022 * sN * (1 - 0.6 * sn);
    p.pelP = 0.1 + 0.1 * sn;
    p.pelY = -(0.05 + 0.11 * sn) * c;
    p.pelR = 0.045 * sN;
    p.spP = 0.24 + 0.17 * sn;
    p.spY = (0.1 + 0.2 * sn) * c;
    p.spR = -0.04 * sN;
    p.nkP = -(0.2 + 0.2 * sn);
    p.nkY = -0.08 * sn * c;
    const w = lerp(0.2, 0.13, sn);
    p.lfx = w;
    p.rfx = -w;
    p.lfa = p.rfa = lerp(0.24, 0.06, sn);
    p.lkn = p.rkn = lerp(0.5, 0.22, sn);
    this._foot(p, true, ph, g, sn);
    this._foot(p, false, ph + 0.5, g, sn);
    // the left arm pumps against the left leg
    p.laS = 0.12 + (0.22 + 0.7 * sn) * c;
    p.laE = -(0.45 + 1.0 * sn) + 0.2 * sn * c;
    p.laZ = 0.14 + 0.06 * sn;
    p.laT = -0.3 * sn;
    p.lfc = 0.9;
    p.aimW = 1;
    if (gun) {
      p.aimP = this.aimPhi + 0.02 * Math.sin(2 * TAU * ph);
      p.aimE = 0.85;
    } else {
      // walking in: the pistol hangs at his side and swings
      p.aimP = -1.25 + 0.2 * c;
      p.aimE = 0.3;
      p.laE = -0.3 + 0.1 * c;
      p.nkP = -0.08;
      p.spP = 0.32;
    }
  }

  _air(p, vy) {
    const d = this.d;
    this._base(p);
    const up = smoothstep(1, 9, vy);
    const dn = smoothstep(-2, -12, vy);
    // apex: tucked
    p.hipY = d.hipStand + 0.04;
    p.pelP = 0.08;
    p.spP = 0.2;
    p.rfx = -0.16;
    p.rfy = 0.3;
    p.rfz = 0.16;
    p.rfp = 0.25;
    p.rkn = 0.35;
    p.rfa = 0.1;
    p.lfx = 0.16;
    p.lfy = 0.2;
    p.lfz = -0.14;
    p.lfp = 0.45;
    p.lkn = 0.35;
    p.lfa = 0.1;
    p.laS = -0.35;
    p.laZ = 0.45;
    p.laE = -0.9;
    // rising: the front knee drives up, the back leg trails
    mx(p, 'rfy', 0.44, up);
    mx(p, 'rfz', 0.28, up);
    mx(p, 'lfy', 0.08, up);
    mx(p, 'lfz', -0.34, up);
    mx(p, 'lfp', 0.8, up);
    mx(p, 'spP', 0.12, up);
    mx(p, 'laS', -0.95, up);
    mx(p, 'laE', -1.25, up);
    mx(p, 'nkP', -0.3, up);
    // falling: legs reach for the ground, an arm out for balance
    mx(p, 'hipY', d.hipStand + 0.1, dn);
    mx(p, 'rfx', -0.24, dn);
    mx(p, 'rfy', 0.05, dn);
    mx(p, 'rfz', 0.14, dn);
    mx(p, 'rfp', 0.3, dn);
    mx(p, 'lfx', 0.24, dn);
    mx(p, 'lfy', 0.02, dn);
    mx(p, 'lfz', -0.1, dn);
    mx(p, 'lfp', 0.3, dn);
    mx(p, 'spP', 0.32, dn);
    mx(p, 'laS', 0.25, dn);
    mx(p, 'laZ', 1.05, dn);
    mx(p, 'laE', -0.45, dn);
    mx(p, 'nkP', -0.05, dn);
    p.aimW = 1;
    p.aimP = this.aimPhi;
    p.aimE = 0.8;
  }

  // Hand over hand. The root faces the ladder, so +Z is towards the rungs.
  _climb(p, s) {
    const d = this.d;
    this._base(p);
    const ph = this.climbPhase;
    const sw = Math.sin(TAU * ph);
    const vy = s.vy || 0;
    p.hipY = d.hipStand + 0.03;
    p.hipZ = 0.1;
    p.hipX = 0.025 * sw;
    p.pelP = 0.02;
    p.pelR = 0.05 * sw;
    p.spP = 0.1;
    p.spR = -0.04 * sw;
    p.nkP = vy < -0.5 ? 0.2 : -0.32;
    p.shr = 0.1;
    p.laW = 1;
    p.lax = 0.3;
    p.lay = rung(ph, 1.25, 1.682);
    p.laz = 0.34 - 0.07 * rungSwing(ph);
    p.lpx = 0.8;
    p.lpy = -0.6;
    p.lpz = -0.3;
    p.lfc = 1;
    p.raW = 1;
    p.rax = -0.3;
    p.ray = rung(ph + 0.5, 1.25, 1.682);
    p.raz = 0.34 - 0.07 * rungSwing(ph + 0.5);
    p.rpx = -0.8;
    p.rpy = -0.6;
    p.rpz = -0.3;
    p.lfx = 0.2;
    p.lfz = 0.24 - 0.05 * rungSwing(ph + 0.5);
    p.lfy = rung(ph + 0.5, 0.02, 0.452);
    p.lfa = 0.15;
    p.lfp = 0.25;
    p.lkn = 1.3;
    p.rfx = -0.2;
    p.rfz = 0.24 - 0.05 * rungSwing(ph);
    p.rfy = rung(ph, 0.02, 0.452);
    p.rfa = 0.15;
    p.rfp = 0.25;
    p.rkn = 1.3;
    p.aimW = 0;
    if (s.firing || this.aimHold > 0) {
      // one hand for the ladder, one for the job
      p.raW = 0;
      p.aimW = 1;
      p.aimP = 0;
      p.aimE = 0.7;
      p.lax = clamp(Math.sin(this.yaw) * 0.38, 0.02, 0.4);
      p.laz = 0.15 + Math.max(0, -Math.cos(this.yaw)) * 0.4;
      p.lay = 1.5;
      p.hipZ = 0.02;
      p.nkP = -0.2;
    }
  }

  _slide(p) {
    this._base(p);
    p.hipY = 0.25;
    p.hipZ = -0.12;
    p.pelP = -0.95;
    p.spP = 0.5;
    p.nkP = 0.3;
    p.shr = 0.1;
    // lead leg out in front, the other folded
    p.rfx = -0.1;
    p.rfy = 0.05;
    p.rfz = 0.82;
    p.rfp = -0.35;
    p.rfa = 0.05;
    p.rkn = 0.1;
    p.lfx = 0.2;
    p.lfy = 0;
    p.lfz = 0.34;
    p.lfp = 0;
    p.lfa = 0.2;
    p.lkn = 0.5;
    // the left hand trails on the ground
    p.laW = 1;
    p.lax = 0.34;
    p.lay = 0.07;
    p.laz = -0.5;
    p.lpx = 0.6;
    p.lpy = 0.6;
    p.lpz = -0.6;
    p.lfc = 0.1;
    p.aimW = 1;
    p.aimP = this.aimPhi;
    p.aimE = 0.6;
  }

  _hurt(p) {
    this._base(p);
    p.hipY += 0.02;
    p.pelP = -0.18;
    p.spP = 0.5;
    p.nkP = 0.1;
    p.shr = 0.2;
    p.rfy = 0.2;
    p.rfz = 0.3;
    p.rfp = -0.2;
    p.lfy = 0.12;
    p.lfz = 0.18;
    p.lfp = -0.1;
    p.laS = -1.1;
    p.laZ = 0.5;
    p.laE = -0.6;
    p.lfc = 0.1;
    p.raS = -0.9;
    p.raZ = 0.5;
    p.raE = -0.7;
    p.aimW = 0;
  }

  // The Adjustment: he clutches the small of his back, the actuator fires, and for one moment
  // he stands straighter than he has in years.
  _special(p, t) {
    const d = this.d;
    this._base(p);
    const a = smoothstep(0, WINDUP * 0.8, t);
    const b = t > WINDUP ? backOut(clamp01((t - WINDUP) / 0.16)) : 0;
    const c = smoothstep(WINDUP + 0.6, WINDUP + 1.1, t);
    const up = b * (1 - c);
    const cl = a * (1 - Math.min(1, b));
    p.hipY -= 0.07 * cl;
    p.spP += 0.3 * cl;
    p.nkP += 0.25 * cl;
    p.shr += 0.12 * cl;
    p.laW = cl;
    p.lax = 0.1;
    p.lay = p.hipY + 0.17;
    p.laz = -0.19;
    p.lpx = 1;
    p.lpy = 0.1;
    p.lpz = -0.5;
    p.aimW = 1 - Math.min(1, up);
    p.aimP = -0.6;
    p.aimE = 1.1;
    p.raS = 0.2;
    p.raZ = 1.25;
    p.raE = -0.25;
    mx(p, 'hipY', d.hipHeight - 0.03, up);
    mx(p, 'pelP', -0.06, up);
    mx(p, 'spP', -0.22, up);
    mx(p, 'nkP', -0.36, up);
    mx(p, 'shr', 0.02, up);
    mx(p, 'laS', 0.2, up);
    mx(p, 'laZ', 1.25, up);
    mx(p, 'laE', -0.25, up);
    mx(p, 'lfc', 0, up);
    mx(p, 'lfx', 0.2, up);
    mx(p, 'rfx', -0.2, up);
    mx(p, 'lfz', 0, up);
    mx(p, 'rfz', 0, up);
    mx(p, 'lkn', 0.3, up);
    mx(p, 'rkn', 0.3, up);
    this._clipFace = t < WINDUP ? 'wince' : t < WINDUP + 0.95 ? 'relief' : 'deadpan';
  }

  // ---------------------------------------------------------------- clips
  _clipPose(p, c) {
    const t = c.t;
    switch (c.name) {
      case 'titlePose': this._title(p, t); break;
      case 'punchClock': this._punch(p, t); break;
      case 'neckRoll': this._neckRoll(p, t); break;
      case 'deepBreath': this._deepBreath(p, t); break;
      case 'walkIn':
        this._run(p, WALK_SN, false);
        this._clipFace = 'tired';
        break;
      case 'adjustment': this._special(p, t); break;
      case 'sitTable': this._sit(p, t); break;
      case 'nodOff': this._nod(p, t); break;
      default:
        this._base(p);
        this._clipFace = 'tired';
    }
  }

  // The picture on the box: knees far apart, the back gone, a small pistol, a long day.
  _title(p, t) {
    const d = this.d;
    this._base(p);
    const br = Math.sin(t * 1.5);
    p.hipY = d.hipStand - 0.1 + br * 0.006;
    p.hipZ = -0.04;
    p.hipX = 0.03;
    p.pelP = 0.16;
    p.pelY = -0.18;
    p.pelR = -0.05;
    p.spP = 0.38 + br * 0.012;
    p.spY = 0.3;
    p.spR = 0.1;
    p.nkP = -0.3 - br * 0.008;
    p.nkY = -0.2 + Math.sin(t * 0.4) * 0.05;
    p.nkR = -0.06;
    p.shr = 0.14 + br * 0.015;
    p.lfx = 0.44;
    p.lfz = -0.1;
    p.lfa = 0.5;
    p.lkn = 1.1;
    p.rfx = -0.42;
    p.rfz = 0.1;
    p.rfa = 0.45;
    p.rkn = 1.1;
    // a fist in front of the belly
    p.laS = -0.45;
    p.laZ = 0.25;
    p.laT = -0.9;
    p.laE = -1.75;
    p.lfc = 1;
    // the pistol low, out to the side
    p.aimW = 1;
    p.aimP = -0.12 + br * 0.01;
    p.aimE = 1.25;
    p.aimYaw = 0.5;
    this._clipFace = 'tired';
  }

  _punch(p, t) {
    this._base(p);
    this._breathe(p, 1);
    const R = CLIPS.punchClock.reach;
    const reach = smoothstep(0.08, 0.42, t) * (1 - smoothstep(0.8, 1.25, t));
    const push = smoothstep(0.46, 0.56, t) * (1 - smoothstep(0.6, 0.78, t));
    p.spP += 0.12 * reach + 0.06 * push;
    p.spY -= 0.18 * reach;
    p.nkP += 0.12 * reach;
    p.nkY += 0.1 * reach;
    p.laW = reach;
    p.lax = R.x;
    p.lay = R.y - 0.07 * push;
    p.laz = R.z;
    p.lpx = 0.7;
    p.lpy = -0.7;
    p.lpz = -0.2;
    p.lfc = 0.8;
    p.aimW = 1;
    p.aimP = -1.0;
    p.aimE = 0.5;
    this._clipFace = 'deadpan';
  }

  _neckRoll(p, t) {
    this._base(p);
    this._breathe(p, 1);
    const env = smoothstep(0, 0.4, t) * (1 - smoothstep(2.1, 2.6, t));
    const a = t * 2.6;
    p.nkR += 0.32 * Math.sin(a) * env;
    p.nkP += (0.1 - 0.3 * Math.cos(a)) * env;
    p.nkY += 0.12 * Math.sin(a * 0.5) * env;
    p.shr += 0.1 * env;
    this._neckHand(p, env, t);
    p.aimW = 1;
    p.aimP = -1.0;
    p.aimE = 0.5;
    this._clipFace = t < 1.5 ? 'wince' : 'relief';
  }

  _deepBreath(p, t) {
    this._base(p);
    const inh = smoothstep(0.1, 1.05, t), exh = smoothstep(1.15, 2.1, t);
    const lift = inh * (1 - exh);
    p.hipY += 0.05 * lift - 0.015 * exh * (1 - smoothstep(2.1, 2.4, t));
    p.spP -= 0.2 * lift;
    p.pelP -= 0.04 * lift;
    p.shr += 0.12 * lift;
    p.nkP -= 0.12 * lift;
    p.laZ += 0.08 * lift;
    p.aimW = 1;
    p.aimP = lerp(-1.0, -0.52, exh);
    p.aimE = lerp(0.5, 1.12, exh);
    this._clipFace = t < 1.1 ? 'effort' : t < 2.0 ? 'deadpan' : 'focus';
  }

  // Seated on a chair whose seat is 0.47 m high; the table is in front of him.
  _seat(p) {
    const S = CLIPS.sitTable.seat;
    this._base(p);
    p.hipY = S.hip;
    p.hipZ = 0;
    p.pelP = -0.08;
    p.spP = 0.32;
    p.nkP = -0.05;
    p.shr = 0.03;
    p.lfx = 0.15;
    p.lfy = 0;
    p.lfz = 0.44;
    p.lfa = 0.12;
    p.lkn = 0.15;
    p.rfx = -0.15;
    p.rfy = 0;
    p.rfz = 0.42;
    p.rfa = 0.12;
    p.rkn = 0.15;
    const H = S.hands;
    p.laW = 1;
    p.lax = H.x;
    p.lay = H.y;
    p.laz = H.z;
    p.lpx = 0.7;
    p.lpy = -0.6;
    p.lpz = -0.3;
    p.lfc = 0.3;
    p.raW = 1;
    p.rax = -H.x;
    p.ray = H.y;
    p.raz = H.z;
    p.rpx = -0.7;
    p.rpy = -0.6;
    p.rpz = -0.3;
    p.aimW = 0;
  }

  _sit(p, t) {
    this._seat(p);
    const down = smoothstep(0, 0.45, t);
    const after = Math.max(0, t - 0.45);
    p.hipY += (1 - down) * 0.1 - Math.exp(-after * 7) * Math.sin(after * 16) * 0.02;
    const sag = smoothstep(0.5, 1.4, t);
    p.spP += 0.1 * sag;
    p.shr -= 0.03 * sag;
    this._breathe(p, 0.8);
    this._clipFace = t < 0.5 ? 'effort' : t < 1.3 ? 'relief' : 'almostSmile';
  }

  _nod(p, t) {
    this._seat(p);
    this._breathe(p, 1.2);
    const u = t % CLIPS.nodOff.period;
    const droop = smoothstep(0.2, 3.0, u) * (1 - smoothstep(3.0, 3.22, u));
    const jerk = smoothstep(3.0, 3.15, u) * (1 - smoothstep(3.3, 4.2, u));
    p.nkP += 0.62 * droop - 0.1 * jerk;
    p.nkR += 0.1 * droop;
    p.spP += 0.1 * droop;
    this._clipFace = jerk > 0.3 ? 'tired' : 'asleep';
  }

  // ---------------------------------------------------------------- overlays
  _overlays(o, s, key, dt) {
    const isClip = !!this.clip;
    // landing spring, and the knees when he gets up again
    const onG = !!s.onGround;
    if (onG && !this.wasGround && !isClip && key !== 'climb') {
      const imp = clamp(-this.prevVy, 0, 34);
      this.squashV -= imp * 0.2;
      this.impact = imp;
      if (imp > 14) this.kneeArmed = true;
    }
    this.wasGround = onG;
    this.prevVy = s.vy || 0;
    if (dt > 0) {
      this.squashV += (-260 * this.squash - 24 * this.squashV) * dt;
      this.squash = clamp(this.squash + this.squashV * dt, -0.28, 0.05);
    }
    if (this.kneeArmed && this.squashV > 0 && this.squash > -0.05) {
      this.kneeArmed = false;
      this._emit('knee');
    }
    o.hipY += this.squash;
    o.spP -= this.squash * 0.7;
    o.nkP += this.squash * 0.4;

    // recoil
    this.kick *= Math.exp(-dt * 16);
    if (this.kick > 0.002) {
      o.aimP += this.kick * 0.3;
      o.aimE += this.kick * 0.3;
      o.spP -= this.kick * 0.05;
      o.spY -= this.kick * 0.06;
    }

    // a hand at the helmet while he is on the phone
    const phoneOk = !!s.onPhone && !isClip && key !== 'climb' && key !== 'special' && key !== 'hurt';
    this.phoneW = damp(this.phoneW, phoneOk ? 1 : 0, 12, dt);
    if (this.phoneW > 0.002) {
      const w = this.phoneW, h = this._headPos;
      const tw = o.laW > 0.02 ? w : 1;
      o.lax = lerp(o.lax, h.x + 0.125, tw);
      o.lay = lerp(o.lay, h.y + 0.1, tw);
      o.laz = lerp(o.laz, h.z + 0.02, tw);
      o.lpx = lerp(o.lpx, 1, tw);
      o.lpy = lerp(o.lpy, -0.35, tw);
      o.lpz = lerp(o.lpz, 0.25, tw);
      o.laW = lerp(o.laW, 1, w);
      o.lfc = lerp(o.lfc, 0.2, w);
      o.nkR -= 0.1 * w;
    }
    if (o.hipY < 0.18) o.hipY = 0.18;
  }

  // ---------------------------------------------------------------- joints
  _apply(o) {
    const j = this.j, rig = this.rig, R = this.hipsRest;
    j.hips.position.set(R.x + o.hipX, o.hipY + this.pelvisOff, R.z + o.hipZ);
    j.hips.rotation.set(o.pelP, o.pelY, o.pelR);
    j.spine.rotation.set(o.spP * 0.45, o.spY * 0.45, o.spR * 0.45);
    j.chest.rotation.set(o.spP * 0.55, o.spY * 0.55, o.spR * 0.55);
    j.neck.rotation.set(o.nkP * 0.4, o.nkY * 0.4, o.nkR * 0.4);
    j.head.rotation.set(o.nkP * 0.6, o.nkY * 0.6, o.nkR * 0.6);
    if (j.clavL) j.clavL.rotation.z = o.shr;
    if (j.clavR) j.clavR.rotation.z = -o.shr;

    this._leg(1, j.hipL, j.kneeL, j.ankleL, j.toeL, o.lfx, o.lfy, o.lfz, o.lfp, o.lfa, o.lkn);
    this._leg(-1, j.hipR, j.kneeR, j.ankleR, j.toeR, o.rfx, o.rfy, o.rfz, o.rfp, o.rfa, o.rkn);
    this._arm(1, j.shoulderL, j.elbowL, j.wristL, o);
    this._arm(-1, j.shoulderR, j.elbowR, j.wristR, o);

    if (typeof rig.setFingerCurl === 'function' && Math.abs(o.lfc - this._curlL) > 0.02) {
      this._curlL = o.lfc;
      rig.setFingerCurl('L', clamp01(o.lfc));
    }
    this._neckPos.setFromMatrixPosition(relMatrix(j.neck, rig.root, _mA));
    this._headPos.setFromMatrixPosition(relMatrix(j.head, rig.root, _mA));
  }

  // side: +1 his left, -1 his right. (fx, fy, fz) is the sole under the ankle in root space,
  // fp the pitch of the foot (positive = toes down), fa its toe-out, splay how far the knee
  // points outwards.
  _leg(side, jHip, jKnee, jAnkle, jToe, fx, fy, fz, fp, fa, splay) {
    const d = this.d;
    relMatrix(jHip.parent, this.rig.root, _mA);
    _v1.copy(jHip.position).applyMatrix4(_mA);
    _mA.decompose(_v6, _pq, _v5);
    const rise = fp > 0 ? Math.sin(Math.min(fp, 1.2)) * d.toeJoint : Math.sin(Math.min(-fp, 1)) * d.heel;
    _v2.set(fx, fy + d.ankle + rise, fz + (fp > 0 ? (1 - Math.cos(Math.min(fp, 1.2))) * d.toeJoint : 0));
    _v3.set(side * splay, 0.1, 1);
    solveTwoBone(_v1, _v2, d.thigh, d.shin, _v3, _ik);
    _Y.subVectors(_v1, _ik.mid).normalize();
    _v4.subVectors(_ik.end, _ik.mid);
    _Z.copy(_v4).addScaledVector(_Y, -_v4.dot(_Y)).negate();
    if (_Z.lengthSq() < 1e-8) _Z.copy(_v3).addScaledVector(_Y, -_v3.dot(_Y));
    _Z.normalize();
    _X.crossVectors(_Y, _Z);
    _q1.setFromRotationMatrix(_mB.makeBasis(_X, _Y, _Z));          // the thigh in root space
    jHip.quaternion.copy(_q2.copy(_pq).invert().multiply(_q1));
    jKnee.rotation.set(_ik.angleB, 0, 0);
    _q1.multiply(_q2.setFromAxisAngle(_AX, _ik.angleB));           // the shin in root space
    _q3.setFromEuler(_eFoot.set(fp, side * fa, 0));                // the foot in root space
    jAnkle.quaternion.copy(_q1.invert().multiply(_q3));
    if (jToe) jToe.rotation.x = fp > 0 ? -Math.min(fp, 0.9) : 0;
  }

  _arm(side, jSh, jEl, jWr, o) {
    const d = this.d;
    const L = side > 0;
    const S = L ? o.laS : o.raS, Z = L ? o.laZ : o.raZ, T = L ? o.laT : o.raT;
    let elbow = L ? o.laE : o.raE;
    const W = clamp01(L ? o.laW : o.raW);
    const aimW = L ? 0 : clamp01(o.aimW);
    _qFK.setFromEuler(_e.set(S, side * T, side * Z));
    if (W > 0.001 || aimW > 0.001) {
      relMatrix(jSh.parent, this.rig.root, _mA);
      _v1.copy(jSh.position).applyMatrix4(_mA);
      _mA.decompose(_v6, _pq, _v5);
      _pq.invert();
    }
    if (W > 0.001) {
      if (L) {
        _v2.set(o.lax, o.lay, o.laz);
        _v3.set(o.lpx, o.lpy, o.lpz);
      } else {
        _v2.set(o.rax, o.ray, o.raz);
        _v3.set(o.rpx, o.rpy, o.rpz);
      }
      solveTwoBone(_v1, _v2, d.upperArm, d.foreArm, _v3, _ik);
      _Y.subVectors(_v1, _ik.mid).normalize();
      _v4.subVectors(_ik.end, _ik.mid);
      _Z.copy(_v4).addScaledVector(_Y, -_v4.dot(_Y));
      if (_Z.lengthSq() < 1e-8) _Z.copy(_v3).addScaledVector(_Y, -_v3.dot(_Y)).negate();
      _Z.normalize();
      _X.crossVectors(_Y, _Z);
      _q1.setFromRotationMatrix(_mB.makeBasis(_X, _Y, _Z)).premultiply(_pq);
      _qFK.slerp(_q1, W);
      elbow = lerp(elbow, -_ik.angleB, W);
    }
    if (aimW > 0.001) {
      // the forearm, and with it the barrel, points exactly along the aim
      const phi = o.aimP, yaw = o.aimYaw, bend = clamp(o.aimE, 0.05, 2.2);
      const cp = Math.cos(phi), sp = Math.sin(phi);
      _Y.set(Math.sin(yaw) * cp, -sp, -Math.cos(yaw) * cp);
      _Z.set(0, cp, -sp);
      _Z.addScaledVector(_Y, -_Z.dot(_Y)).normalize();
      _X.crossVectors(_Y, _Z);
      _q1.setFromRotationMatrix(_mB.makeBasis(_X, _Y, _Z));
      _q1.multiply(_q2.setFromAxisAngle(_AX, bend)).premultiply(_pq);
      _qFK.slerp(_q1, aimW);
      elbow = lerp(elbow, -bend, aimW);
    }
    jSh.quaternion.copy(_qFK);
    jEl.rotation.set(elbow, 0, 0);
    if (jWr) jWr.rotation.set(L ? o.lwP : o.rwP, 0, side * (L ? o.lwR : o.rwR));
  }

  // ---------------------------------------------------------------- face
  _faceUpdate(key, state, s, dt) {
    const head = this.rig.head;
    if (!head) return;
    if (this.autoFace && typeof head.setExpression === 'function') {
      let want, blend = 0.22;
      if (this.clip || key === 'special') want = this._clipFace;
      else if (key === 'hurt') {
        want = 'wince';
        blend = 0.06;
      } else if (s.onPhone) want = 'phone';
      else if (state === 'land' && this.impact > 14) {
        want = 'wince';
        blend = 0.06;
      } else if (key === 'air') want = (s.vy || 0) > 0 ? 'effort' : 'focus';
      else if (key === 'climb' || key === 'slide') want = 'effort';
      else if (key === 'run' || s.firing || this.aimHold > 0) want = 'focus';
      else want = this._idleFace;
      if (want !== this._face) {
        this._face = want;
        head.setExpression(want, blend);
      }
    }
    const phone = !!s.onPhone && !this.clip;
    if (phone !== this._phoneOn) {
      this._phoneOn = phone;
      if (typeof head.setPhone === 'function') head.setPhone(phone);
    }
    if (!this.clip && !s.onPhone && typeof head.lookAt === 'function') head.lookAt(0, clamp(this.aimPhi * 0.35, -0.3, 0.4));
    if (typeof head.update === 'function') head.update(dt, this.time);
  }
}