// HOME BY SIX — the action-film camera of a side-view game.
//
// Modes (setMode(mode, {blend, args, cut})); every number of a mode can be overridden through args:
//   action    Walt at about a third of the screen height, feet low in the frame, look-ahead in the
//             direction he runs, a vertical window so that jumps do not bob the picture
//   chaseLow  closer, lower and wider, trailing behind him and looking up a little
//   wide      the crowd framing
//   boss      low and wide-angled, tilted up at the giant (args.x = the boss's x; game.boss.x is
//             used when it is left out)
//   closeUp   his face fills the picture, three-quarter from the side he faces
//   title     Walt large in the LEFT third of a landscape picture so that the title sits on the
//             right beside him; in portrait he stands in the lower half and the title goes on top
//   ending    a quiet, slowly breathing medium shot
//   free      holds the last authored shot (see shot())
// Mode fields: frac (hero height / screen height), fov, elev and yaw (degrees; elev < 0 looks
// up), trail (degrees the camera falls behind his heading), anchor (metres above his feet that
// are framed), at (where the anchor sits, 0 = bottom edge .. 1 = top), side (0 = left .. 1 = right),
// lead (look-ahead, in half screen widths), minW (metres that must stay visible in portrait),
// offX / offY (metres), bias (boss), roll, drift, followX / followY.
//
// Also:
//   shot({pos, look, fov, roll, blend, cut, toPos, toLook, toFov, dur, ease, track, trackY})
//     an authored shot: positions are Vector3 or [x, y, z], fov and roll in degrees. With toPos /
//     toLook / toFov the camera drifts there over `dur` real seconds (linear unless ease: true).
//     track 0..1 keeps the look point on the target. Sets mode 'free'.
//   whipPan(dir, dur)   the picture swings in from the side and settles: call it ON a cut
//   pushIn(amount, dur) dollies towards the look point by `amount` (0..0.8) and stays there until
//                       pushIn(0, dur) or the next setMode
//   shake(trauma)       0..1, adds up; kick(dx, dy) in metres; zoomPunch(amount) 0..0.3
//   cut()               the next frame snaps: no follow lag, no blend
//   update(dt, realDt)  once per frame, after the hero has been placed. Everything runs on real
//                       seconds, so slow motion does not slow the camera work.
//   visibleRect()       the part of the lane (z = 0) in the picture: a shared {x0, x1, y0, y1}
//   worldToScreen(v, out) -> {x, y, visible} in CSS pixels from the top-left corner
// The rig also moves the shadow focus of the sun (Gfx.setShadowFocus) along with the picture.

import * as THREE from 'three';
import { CFG } from '../data/config.js';
import { clamp, clamp01, lerp, damp, wrapAngle, ease, DEG } from '../core/engine.js';

function pick(o, names, dflt) {
  if (o && typeof o === 'object') {
    for (let i = 0; i < names.length; i++) {
      const v = o[names[i]];
      if (typeof v === 'number' && isFinite(v)) return v;
    }
  }
  return dflt;
}

const C = CFG.camera || {};
const PL = CFG.player || {};
const HERO_H = pick(PL, ['standHeight', 'h'], 1.75);
const RUN = pick(PL, ['runSpeed'], 9.5);
const BASE_FOV = clamp(pick(C, ['fov'], 38), 20, 70);
const HERO_FRAC = clamp(pick(C, ['heroFraction', 'heroFrac', 'heroScreen', 'heroScreenHeight', 'heroHeightFrac'], 0.31), 0.18, 0.5);
const WHIP_ANGLE = 0.9;
const SHAKE_DECAY = 1.7;

const DEFAULTS = {
  frac: HERO_FRAC, fov: BASE_FOV, elev: 5, yaw: 0, trail: 0, anchor: 0, at: 0.2, side: 0.5, lead: 0, minW: 6,
  roll: 0, followX: 14, followY: 7, airUp: 0.3, airDown: 0.06, drift: 0, clampLevel: false, tight: false,
  head: false, faceYaw: 0, bias: 0, offX: 0, offY: 0,
  portraitFov: 10, portraitFrac: 1, portraitAt: -1, portraitSide: -1
};

const MODES = {
  action: { frac: HERO_FRAC, fov: BASE_FOV, elev: 5, trail: 5, at: 0.2, lead: 0.36, minW: 6.4, clampLevel: true },
  chaseLow: { frac: HERO_FRAC * 1.15, fov: BASE_FOV + 10, elev: -7, trail: 24, at: 0.13, lead: 0.45, minW: 5.6, roll: -1.5, clampLevel: true },
  wide: { frac: HERO_FRAC * 0.66, fov: BASE_FOV + 2, elev: 8, trail: 3, at: 0.2, lead: 0.14, minW: 9, clampLevel: true },
  boss: { frac: 0.15, fov: 56, elev: -16, at: 0.1, lead: 0.1, minW: 8.5, bias: 0.3, portraitFov: 12, clampLevel: true },
  closeUp: {
    frac: 3.4, fov: 22, elev: 2, yaw: 6, head: true, faceYaw: 0.62, anchor: 0.07, at: 0.5, minW: 0.44,
    followX: 9, followY: 9, drift: 0.004, tight: true, portraitFov: 4
  },
  title: {
    frac: 0.6, fov: 30, elev: -4, yaw: 9, at: 0.09, side: 0.31, minW: 2.3, drift: 0.003, tight: true,
    portraitFov: 6, portraitFrac: 0.78, portraitAt: 0.06, portraitSide: 0.5
  },
  ending: {
    frac: 0.62, fov: 28, elev: 4, yaw: 14, anchor: 0.95, at: 0.44, side: 0.44, minW: 2.8, drift: 0.002, tight: true,
    portraitFov: 6, portraitSide: 0.5
  },
  free: {}
};

export const CAMERA_MODES = Object.keys(MODES);

const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();
const _v = new THREE.Vector3();
const _h = new THREE.Vector3();

function makePose() {
  return { pos: new THREE.Vector3(0, 2.4, 14), look: new THREE.Vector3(0, 1.5, 0), fov: BASE_FOV, roll: 0 };
}

function copyPose(dst, src) {
  dst.pos.copy(src.pos);
  dst.look.copy(src.look);
  dst.fov = src.fov;
  dst.roll = src.roll;
}

function setV(out, v, dflt) {
  if (v === undefined || v === null) return out.copy(dflt);
  if (Array.isArray(v)) return out.set(v[0] || 0, v[1] || 0, v[2] || 0);
  return out.set(v.x || 0, v.y || 0, v.z || 0);
}

export class CameraRig {
  constructor(game) {
    this.game = game;
    this.camera = game && game.gfx ? game.gfx.camera : null;
    this.mode = 'action';
    this.focus = new THREE.Vector3(0, 1.5, 0);
    this.dist = 12;
    this.viewW = 8;
    this.viewH = 6;
    this._cfg = Object.assign({}, DEFAULTS, MODES.action);
    this._goal = makePose();
    this._from = makePose();
    this._cur = makePose();
    this._shot = {
      pos0: new THREE.Vector3(), look0: new THREE.Vector3(), pos1: new THREE.Vector3(), look1: new THREE.Vector3(),
      fov0: BASE_FOV, fov1: BASE_FOV, roll: 0, t: 0, dur: 0, eased: false, track: 0, trackY: 1.1
    };
    copyPose({ pos: this._shot.pos0, look: this._shot.look0 }, this._cur);
    this._shot.pos1.copy(this._shot.pos0);
    this._shot.look1.copy(this._shot.look0);
    this._blendT = 0;
    this._blendDur = 0;
    this._snap = true;
    this._target = null;
    this._tv = { x: 0, y: 0, z: 0 };
    this._t = { x: 0, y: 0, z: 0, vx: 0, vy: 0, ground: true, facing: 1, ry: 0, hasHead: false, hx: 0, hy: 0, hz: 0 };
    this._fx = 0;
    this._fy = 0;
    this._fz = 0;
    this._head = 0;
    this._gH = 6;
    this._trauma = 0;
    this._kx = 0;
    this._ky = 0;
    this._punch = 0;
    this._push = 0;
    this._push0 = 0;
    this._pushTo = 0;
    this._pushT = 0;
    this._pushDur = 0;
    this._whipT = 0;
    this._whipDur = 0;
    this._whipDir = 1;
    this._time = 0;
    this._rect = { x0: -8, x1: 8, y0: -2, y1: 8 };
    this._scr = { x: 0, y: 0, visible: false };
  }

  // ---------------------------------------------------------------- control
  // fn(out) returns (or fills) {x, y, z, vx, vy, onGround, facing, ry}; null follows game.player.
  setTarget(getPosFn) {
    this._target = typeof getPosFn === 'function' ? getPosFn : null;
  }

  setMode(mode, opts = {}) {
    const base = MODES[mode];
    if (!base) {
      console.warn('[camera] unknown mode "' + mode + '"');
      return;
    }
    const blend = typeof opts.blend === 'number' ? opts.blend : mode === this.mode ? 0.3 : 0.6;
    copyPose(this._from, this._cur);
    this._blendT = 0;
    this._blendDur = Math.max(0, blend);
    if (mode === 'free' && this.mode !== 'free') {
      const s = this._shot;
      s.pos0.copy(this._cur.pos);
      s.pos1.copy(this._cur.pos);
      s.look0.copy(this._cur.look);
      s.look1.copy(this._cur.look);
      s.fov0 = s.fov1 = this._cur.fov;
      s.roll = this._cur.roll;
      s.t = 0;
      s.dur = 0;
      s.track = 0;
    }
    this.mode = mode;
    this._cfg = Object.assign({}, DEFAULTS, base, opts.args);
    if (!opts.keepPush && this._pushTo !== 0) this.pushIn(0, 0.4);
    if (opts.cut || blend <= 0) this.cut();
  }

  shot(o = {}) {
    const s = this._shot;
    const cur = this._cur;
    copyPose(this._from, cur);
    setV(s.pos0, o.pos, cur.pos);
    setV(s.look0, o.look, cur.look);
    s.fov0 = typeof o.fov === 'number' ? o.fov : cur.fov;
    setV(s.pos1, o.toPos, s.pos0);
    setV(s.look1, o.toLook, s.look0);
    s.fov1 = typeof o.toFov === 'number' ? o.toFov : s.fov0;
    s.roll = (o.roll || 0) * DEG;
    s.dur = o.dur > 0 ? o.dur : 0;
    s.t = 0;
    s.eased = !!o.ease;
    s.track = clamp01(o.track || 0);
    s.trackY = typeof o.trackY === 'number' ? o.trackY : 1.1;
    this.mode = 'free';
    this._cfg = Object.assign({}, DEFAULTS);
    this._blendT = 0;
    this._blendDur = o.cut ? 0 : Math.max(0, o.blend || 0);
    if (this._blendDur <= 0) this._snap = true;
  }

  whipPan(dir = 1, durSec = 0.35) {
    this._whipDir = dir < 0 ? -1 : 1;
    this._whipDur = Math.max(0.05, durSec);
    this._whipT = 0;
  }

  pushIn(amount = 0.2, durSec = 0.6) {
    this._push0 = this._push;
    this._pushTo = clamp(amount, 0, 0.8);
    this._pushT = 0;
    this._pushDur = Math.max(0, durSec);
    if (this._pushDur === 0) this._push = this._pushTo;
  }

  shake(trauma = 0.3) {
    if (trauma > 0) this._trauma = Math.min(1, this._trauma + trauma);
  }

  kick(dx = 0, dy = 0) {
    this._kx = clamp(this._kx + dx, -1.5, 1.5);
    this._ky = clamp(this._ky + dy, -1.5, 1.5);
  }

  zoomPunch(amount = 0.08) {
    this._punch = Math.max(this._punch, clamp(amount, 0, 0.3));
  }

  cut() {
    this._snap = true;
    this._blendDur = 0;
    this._kx = 0;
    this._ky = 0;
  }

  // ---------------------------------------------------------------- target
  _readTarget() {
    const T = this._t;
    T.hasHead = false;
    const fn = this._target;
    if (fn) {
      const o = fn(this._tv) || this._tv;
      if (!o || typeof o.x !== 'number') return false;
      T.x = o.x;
      T.y = o.y || 0;
      T.z = o.z || 0;
      T.vx = o.vx || 0;
      T.vy = o.vy || 0;
      T.ground = o.onGround !== false;
      T.facing = o.facing || 0;
      T.ry = o.ry || 0;
      return true;
    }
    const p = this.game.player;
    if (!p) return false;
    const b = p.body || p;
    const rig = p.rig;
    const root = rig && rig.root;
    if (root) {
      T.x = root.position.x;
      T.y = root.position.y;
      T.z = root.position.z;
      T.ry = root.rotation.y;
    } else if (typeof b.x === 'number') {
      T.x = b.x;
      T.y = b.y;
      T.z = 0;
      T.ry = 0;
    } else {
      return false;
    }
    T.vx = b.vx || 0;
    T.vy = b.vy || 0;
    T.ground = !!b.onGround || p.state === 'climb';
    T.facing = p.facing || 0;
    const head = this._cfg.head && rig && rig.joints ? rig.joints.head : null;
    if (head && typeof head.getWorldPosition === 'function') {
      head.getWorldPosition(_h);
      T.hasHead = true;
      T.hx = _h.x;
      T.hy = _h.y;
      T.hz = _h.z;
    }
    return true;
  }

  // ---------------------------------------------------------------- composition
  _composeMode(rdt, aspect, snap) {
    const cfg = this._cfg, T = this._t, g = this._goal;
    let want = 0;
    if (cfg.lead || cfg.trail) {
      want = clamp(T.vx / RUN, -1, 1);
      if (Math.abs(want) < 0.25) want = T.facing * 0.5;
    }
    this._head = snap ? want : damp(this._head, want, 2.4, rdt);

    let ax = T.x, ay = T.y + cfg.anchor, az = T.z;
    if (cfg.head && T.hasHead) {
      ax = T.hx;
      ay = T.hy + cfg.anchor;
      az = T.hz;
    } else if (cfg.head) {
      ay = T.y + HERO_H - 0.2;
    }
    if (snap) {
      this._fx = ax;
      this._fy = ay;
      this._fz = az;
    } else {
      this._fx = damp(this._fx, ax, cfg.followX, rdt);
      this._fz = damp(this._fz, az, 8, rdt);
      if (T.ground || cfg.tight) {
        this._fy = damp(this._fy, ay, cfg.followY, rdt);
      } else {
        const up = this._gH * cfg.airUp, down = this._gH * cfg.airDown;
        if (ay > this._fy + up) this._fy = damp(this._fy, ay - up, 16, rdt);
        else if (ay < this._fy - down) this._fy = damp(this._fy, ay + down, 16, rdt);
      }
    }
    const lv = this.game.level;
    const b = cfg.clampLevel && lv && lv.data ? lv.bounds : null;
    if (b && isFinite(b.y0)) this._fy = Math.max(this._fy, b.y0 + 2);

    const port = clamp01((1.05 - aspect) / 0.5);
    const fov = clamp(cfg.fov + cfg.portraitFov * port, 10, 95);
    const frac = cfg.frac * lerp(1, cfg.portraitFrac, port);
    let H = HERO_H / Math.max(0.02, frac);
    if (cfg.minW > 0) H = Math.max(H, cfg.minW / aspect);
    const W = H * aspect;
    const tanH = Math.tan((fov * DEG) / 2);
    const dist = H / (2 * tanH);
    const e = cfg.elev * DEG;
    let yaw = (cfg.yaw - cfg.trail * this._head) * DEG;
    if (cfg.faceYaw) yaw += clamp(wrapAngle(T.ry), -1.3, 1.3) * cfg.faceYaw;
    const at = cfg.portraitAt >= 0 ? lerp(cfg.at, cfg.portraitAt, port) : cfg.at;
    const side = cfg.portraitSide >= 0 ? lerp(cfg.side, cfg.portraitSide, port) : cfg.side;
    const beta = Math.atan((1 - 2 * at) * tanH) + e;
    const lookY = this._fy + dist * Math.cos(e) * Math.tan(beta) - dist * Math.sin(e) + cfg.offY;
    let lookX = this._fx + (0.5 - side) * W + this._head * cfg.lead * W * 0.5 + cfg.offX;
    if (cfg.bias > 0) {
      const boss = this.game.boss;
      const bx = typeof cfg.x === 'number' ? cfg.x : boss && boss.active ? boss.x : null;
      if (bx !== null) lookX += clamp((bx - this._fx) * cfg.bias, -W * 0.22, W * 0.22);
    }
    if (b && b.x1 > b.x0) {
      const lo = b.x0 + W * 0.5 - 4, hi = b.x1 - W * 0.5 + 4;
      lookX = lo < hi ? clamp(lookX, lo, hi) : (b.x0 + b.x1) * 0.5;
    }
    g.look.set(lookX, lookY, this._fz);
    g.pos.set(lookX + dist * Math.sin(yaw) * Math.cos(e), lookY + dist * Math.sin(e), this._fz + dist * Math.cos(yaw) * Math.cos(e));
    g.fov = fov;
    g.roll = cfg.roll * DEG * this._head;
    this._gH = H;
  }

  _composeShot(rdt, has) {
    const s = this._shot, g = this._goal;
    s.t += rdt;
    let k = s.dur > 0 ? clamp01(s.t / s.dur) : 1;
    if (s.eased) k = ease.inOutCubic(k);
    g.pos.lerpVectors(s.pos0, s.pos1, k);
    g.look.lerpVectors(s.look0, s.look1, k);
    g.fov = lerp(s.fov0, s.fov1, k);
    g.roll = s.roll;
    if (s.track > 0 && has) {
      const T = this._t;
      g.look.lerp(_v.set(T.x, T.y + s.trackY, T.z), s.track);
    }
  }

  // ---------------------------------------------------------------- frame
  update(dt, realDt) {
    const gfx = this.game.gfx;
    const cam = this.camera || (this.camera = gfx ? gfx.camera : null);
    if (!cam) return;
    let rdt = typeof realDt === 'number' ? realDt : dt;
    if (!(rdt >= 0)) rdt = 0;
    if (rdt > 0.1) rdt = 0.1;
    this._time += rdt;
    const aspect = gfx && gfx.aspect > 0 ? gfx.aspect : cam.aspect || 4 / 3;
    const has = this._readTarget();
    const snap = this._snap;
    this._snap = false;

    if (this.mode === 'free') this._composeShot(rdt, has);
    else if (has) this._composeMode(rdt, aspect, snap);

    const cur = this._cur, goal = this._goal;
    if (!snap && this._blendT < this._blendDur) {
      this._blendT += rdt;
      const k = ease.inOutCubic(clamp01(this._blendT / this._blendDur));
      cur.pos.lerpVectors(this._from.pos, goal.pos, k);
      cur.look.lerpVectors(this._from.look, goal.look, k);
      cur.fov = lerp(this._from.fov, goal.fov, k);
      cur.roll = lerp(this._from.roll, goal.roll, k);
    } else {
      this._blendDur = 0;
      copyPose(cur, goal);
    }

    // dolly
    if (this._pushT < this._pushDur) {
      this._pushT += rdt;
      this._push = lerp(this._push0, this._pushTo, ease.inOutCubic(clamp01(this._pushT / this._pushDur)));
    } else {
      this._push = this._pushTo;
    }
    _pos.copy(cur.pos);
    _look.copy(cur.look);
    if (this._push > 0) _pos.lerp(_look, this._push);
    const dist = Math.max(0.2, _pos.distanceTo(_look));
    let roll = cur.roll;
    let fov = cur.fov;

    // whip pan: swing in from the side
    if (this._whipDur > 0) {
      this._whipT += rdt;
      const u = clamp01(this._whipT / this._whipDur);
      const a = this._whipDir * WHIP_ANGLE * (1 - ease.outExpo(u));
      const dx = _look.x - _pos.x, dz = _look.z - _pos.z;
      const c = Math.cos(a), s = Math.sin(a);
      _look.x = _pos.x + dx * c + dz * s;
      _look.z = _pos.z - dx * s + dz * c;
      roll += a * 0.08;
      fov += Math.abs(a) * 9;
      if (u >= 1) this._whipDur = 0;
    }

    // recoil, breathing, shake
    this._kx = damp(this._kx, 0, 12, rdt);
    this._ky = damp(this._ky, 0, 12, rdt);
    this._punch = damp(this._punch, 0, 7, rdt);
    this._trauma = Math.max(0, this._trauma - rdt * SHAKE_DECAY);
    const t = this._time;
    const sh = this._trauma * this._trauma;
    const amp = 0.045 * dist * sh;
    const drift = this._cfg.drift * dist;
    const ox = this._kx + (Math.sin(t * 37.1) + Math.sin(t * 61.7 + 1.3)) * 0.5 * amp + Math.sin(t * 0.71) * drift;
    const oy = this._ky + (Math.sin(t * 43.3 + 2.1) + Math.sin(t * 71.9)) * 0.5 * amp + Math.sin(t * 0.93 + 1) * drift;
    roll += Math.sin(t * 29.7 + 0.5) * 0.035 * sh;

    cam.position.set(_pos.x + ox, _pos.y + oy, _pos.z);
    cam.up.set(0, 1, 0);
    cam.lookAt(_look.x + ox * 0.6, _look.y + oy * 0.6, _look.z);
    if (roll) cam.rotateZ(roll);
    fov = clamp(fov * (1 - this._punch), 8, 100);
    if (Math.abs(cam.fov - fov) > 1e-4 || Math.abs(cam.aspect - aspect) > 1e-5) {
      cam.fov = fov;
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);

    this.focus.copy(_look);
    this.dist = dist;
    this.viewH = 2 * dist * Math.tan((fov * DEG) / 2);
    this.viewW = this.viewH * aspect;
    this._updateRect(cam);
    if (gfx && typeof gfx.setShadowFocus === 'function') gfx.setShadowFocus(_look.x, has && this.mode !== 'free' ? this._fy : _look.y);
  }

  _updateRect(cam) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    let ok = true;
    for (let i = 0; i < 4 && ok; i++) {
      _v.set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, 0.5).unproject(cam).sub(cam.position);
      if (_v.z > -1e-4) {
        ok = false;
        break;
      }
      const k = -cam.position.z / _v.z;
      if (!(k > 0) || k > 1e4) {
        ok = false;
        break;
      }
      const x = cam.position.x + _v.x * k, y = cam.position.y + _v.y * k;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const r = this._rect;
    if (ok) {
      r.x0 = x0;
      r.x1 = x1;
      r.y0 = y0;
      r.y1 = y1;
    } else {
      r.x0 = this.focus.x - this.viewW * 0.5;
      r.x1 = this.focus.x + this.viewW * 0.5;
      r.y0 = this.focus.y - this.viewH * 0.5;
      r.y1 = this.focus.y + this.viewH * 0.5;
    }
  }

  visibleRect() {
    return this._rect;
  }

  worldToScreen(vec3, out) {
    const o = out || this._scr;
    const cam = this.camera;
    const gfx = this.game.gfx;
    if (!cam || !vec3) {
      o.x = 0;
      o.y = 0;
      o.visible = false;
      return o;
    }
    _v.set(vec3.x || 0, vec3.y || 0, vec3.z || 0).project(cam);
    const w = gfx && gfx.width > 0 ? gfx.width : window.innerWidth;
    const h = gfx && gfx.height > 0 ? gfx.height : window.innerHeight;
    o.x = (_v.x * 0.5 + 0.5) * w;
    o.y = (0.5 - _v.y * 0.5) * h;
    o.visible = _v.z > -1 && _v.z < 1 && Math.abs(_v.x) <= 1 && Math.abs(_v.y) <= 1;
    return o;
  }
}