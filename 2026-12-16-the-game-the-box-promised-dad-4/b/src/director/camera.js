// The camera operator.
//
// setShot(name, options)   options, all optional:
//   blend      seconds to glide over from the present picture, 0 = cut
//   target     what to film instead of Len: Vector3, Object3D or a function returning a point
//   offset     { x, y, z } from the target's feet to the middle of interest
//   fov frame yaw pitch screen    override the numbers of the table below
//   duration   length of moving shots (whipPan, specialOrbit, finale)
// snap()       forget all inertia, for cuts. Call it after Len has been put somewhere else.
// shake(0..1)  adds up, fades by itself. kick(x, y) in metres. punchFov(degrees).
// update(realDt, dt)   once per frame, after hero and boss, before the picture is rendered.
//                      Runs on real time, so slow motion does not slow the operator down.
//
// It also keeps the shadow map and the listener of the sound where the picture is.
// Scenery that stands in front of Len for too long is taken out of the way.
//
// frame   metres of height visible at the subject. minWidth keeps enough to see in portrait.
// screen  where the subject sits, -1..1 from left to right and from bottom to top.
// yaw     0 = straight from the front, positive = the camera moves to the right.
// pitch   positive = from above.

import * as THREE from 'three';
import { clamp, lerp, damp, ease, smoothstep } from '../core/math.js';

const DEG = Math.PI / 180;
const TALL = 0.95;                // same limit as the HUD
const TRAUMA_FADE = 1.35;
const BLOCK_PATIENCE = 0.2;       // seconds something may stand in front of him
const BLOCK_RETURN = 0.35;

// ================================================================ the shots
export const SHOTS = {
  // Scenes
  titleHero: {
    kind: 'set', frame: 2.85, tallFrame: 3.7, minWidth: 2, offset: [0, 0.95, 0], yaw: -0.07, pitch: 0.05, fov: 34,
    screen: [0.42, -0.06], tall: [0, -0.43], drift: { frame: -0.22, yaw: 0.1, seconds: 6.5 },
  },
  vanWide: {
    kind: 'set', frame: 3.7, minWidth: 3, offset: [-0.55, 1.1, 0], yaw: 0.2, pitch: 0.04, fov: 34,
    screen: [0, 0], tall: [0, 0], drift: { frame: -0.35, yaw: 0.08, seconds: 3 },
  },
  faceClose: {
    kind: 'face', frame: 0.56, tallFrame: 0.72, minWidth: 0.4, yaw: 0.55, pitch: 0.02, fov: 25,
    screen: [0.12, -0.04], tall: [0, 0], drift: { frame: -0.07, yaw: 0.04, seconds: 2 },
  },
  frontStep: {
    kind: 'set', frame: 3, tallFrame: 3.5, minWidth: 2.1, offset: [0, 0.85, 0], yaw: -0.26, pitch: 0.05, fov: 32,
    screen: [0.3, -0.12], tall: [0, 0.22], drift: { frame: -0.3, yaw: 0.06, seconds: 4 },
  },

  // The lane. feet = height of his boots in the picture, as a share from the bottom
  follow: { kind: 'lane', frame: 5.3, minWidth: 4.3, feet: 0.24, lead: 0.26, yaw: 0, pitch: 0.06, fov: 36, crowd: 0.8 },
  lowChase: { kind: 'lane', frame: 4.3, minWidth: 3.9, feet: 0.2, lead: 0.3, yaw: -0.34, pitch: -0.03, fov: 44, crowd: 0.5 },
  whipPan: { kind: 'lane', frame: 5.1, minWidth: 4.3, feet: 0.24, lead: 0.26, yaw: 0, pitch: 0.06, fov: 38, crowd: 0.8, pan: 1.05, duration: 0.42 },
  ladder: { kind: 'lane', frame: 5.1, minWidth: 4.1, feet: 0.36, lead: 0.08, yaw: 0.24, pitch: -0.05, fov: 40, crowd: 0.3, tight: true },
  crowdWide: { kind: 'lane', frame: 6.2, minWidth: 5, feet: 0.2, lead: 0.05, yaw: 0, pitch: 0.09, fov: 40, crowd: 0.5 },
  bossFight: { kind: 'lane', frame: 6.9, minWidth: 4.9, feet: 0.13, lead: 0.05, yaw: 0, pitch: -0.14, fov: 47, crowd: 0, boss: 0.4 },

  // Moments
  specialOrbit: { kind: 'special', frame: 2.7, wide: 6.2, minWidth: 2.2, wideWidth: 5, fov: 38, duration: 2.8 },
  bossReveal: { kind: 'reveal', fov: 52 },
  finale: { kind: 'finale', fov: 50, duration: 4 },
};

const makePose = () => ({
  pos: new THREE.Vector3(),
  quat: new THREE.Quaternion(),
  fov: 36,
  focus: new THREE.Vector3(),
  frame: 5,
});

function copyPose(from, to) {
  to.pos.copy(from.pos);
  to.quat.copy(from.quat);
  to.fov = from.fov;
  to.focus.copy(from.focus);
  to.frame = from.frame;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

// ================================================================ rig
export class CameraRig {
  constructor(camera, ctx) {
    this.camera = camera;
    this.ctx = ctx;
    this.shotName = 'follow';

    this._shot = SHOTS.follow;
    this._options = {};
    this._time = 0;
    this._blend = 1;
    this._blendTime = 0;
    this._fresh = true;

    this._goal = makePose();
    this._pose = makePose();
    this._from = makePose();
    this._lastFocus = new THREE.Vector3();
    this._focusKnown = false;

    this._subject = new THREE.Vector3();
    this._speed = 0;
    this._lead = 0;
    this._base = 0;
    this._crowd = 0;
    this._side = 0;

    this._trauma = 0;
    this._clock = 0;
    this._kick = new THREE.Vector2();
    this._fovPunch = 0;
    this._blur = 0;
    this._wantedBlur = 0;

    this._dir = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._euler = new THREE.Euler();

    this._blockers = [];
    this._surveyIn = 3;
    this._ray = new THREE.Ray();
    this._chest = new THREE.Vector3();
    if (ctx.bus) {
      const again = () => {
        this._reveal();
        this._surveyIn = 3;
      };
      ctx.bus.on('stageEnter', again);
      ctx.bus.on('sceneEnter', again);
      ctx.bus.on('stageLeave', () => {
        this._reveal();
        this._blockers.length = 0;
      });
    }
  }

  // ---------------------------------------------------------------- orders
  setShot(name, options = null) {
    const shot = SHOTS[name];
    if (!shot) {
      console.warn(`CameraRig: no shot called "${name}"`);
      return;
    }
    if (name === this.shotName && !options) return;
    const settings = options || {};
    const blend = settings.blend ?? 0.5;
    this.shotName = name;
    this._shot = shot;
    this._options = settings;
    this._time = 0;
    if (blend > 0) {
      copyPose(this._pose, this._from);
      this._blend = 0;
      this._blendTime = blend;
      this._focusKnown = false;
    } else {
      this._blend = 1;
    }
  }

  shake(amount) {
    if (!(amount > 0)) return;
    // Small things never add up to an earthquake
    const top = amount >= 0.9 ? 1 : 0.78;
    if (this._trauma < top) this._trauma = Math.min(top, this._trauma + amount);
  }

  kick(x = 0, y = 0) {
    this._kick.x = clamp(this._kick.x + x, -0.3, 0.3);
    this._kick.y = clamp(this._kick.y + y, -0.3, 0.3);
  }

  punchFov(amount) {
    this._fovPunch = clamp(this._fovPunch + amount, -14, 16);
  }

  snap() {
    this._fresh = true;
    this._blend = 1;
    this._kick.set(0, 0);
    this._fovPunch = 0;
    this.update(0, 0);
  }

  // ---------------------------------------------------------------- who and where
  get _aspect() {
    return this.camera.aspect > 0 ? this.camera.aspect : 1.6;
  }

  _findSubject() {
    const { hero } = this.ctx;
    const at = this._subject;
    let target = this._options.target;
    if (typeof target === 'function') target = target();
    this._speed = 0;
    if (target && target.isObject3D) target.getWorldPosition(at);
    else if (target && Number.isFinite(target.x)) at.set(target.x, target.y || 0, target.z || 0);
    else if (hero && hero.scripted) at.copy(hero.model.root.position);
    else if (hero) {
      at.set(hero.x, hero.y, 0);
      this._speed = hero.body ? hero.body.vx : 0;
    } else at.set(0, 0, 0);
    return at;
  }

  _frameOf(shot) {
    const aspect = this._aspect;
    const wanted = this._options.frame ?? (aspect < TALL && shot.tallFrame ? shot.tallFrame : shot.frame);
    const width = this._options.frame ? Math.min(shot.minWidth, this._options.frame * 0.85) : shot.minWidth;
    return Math.max(wanted, width / aspect);
  }

  _screenOf(shot) {
    if (this._options.screen && this._aspect >= TALL) return this._options.screen;
    return (this._aspect < TALL ? shot.tall : shot.screen) || [0, 0];
  }

  // Looks round: how many machines are near, and on which side.
  _watchCompany(dt) {
    const { enemies, hero } = this.ctx;
    let count = 0;
    let side = 0;
    if (enemies && hero) {
      for (const e of enemies.active) {
        if (!e.alive) continue;
        const dx = e.x - hero.x;
        if (Math.abs(dx) > 10) continue;
        count++;
        side += clamp(dx / 5, -1, 1);
      }
    }
    const crowd = Math.min(1, count / 9);
    const lean = count ? side / count : 0;
    if (this._fresh) {
      this._crowd = crowd;
      this._side = lean;
    } else {
      this._crowd = damp(this._crowd, crowd, 1.6, dt);
      this._side = damp(this._side, lean, 1.8, dt);
    }
  }

  // ---------------------------------------------------------------- composing
  _orbit(pose, focus, frame, yaw, pitch, fov, sx, sy, floor = -Infinity) {
    const half = frame / 2;
    const distance = half / Math.tan(fov * DEG * 0.5);
    const c = Math.cos(pitch);
    this._dir.set(Math.sin(yaw) * c, Math.sin(pitch), Math.cos(yaw) * c);
    this._right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this._up.crossVectors(this._dir, this._right);
    this._look.copy(focus)
      .addScaledVector(this._right, -sx * half * this._aspect)
      .addScaledVector(this._up, -sy * half);
    pose.pos.copy(this._look).addScaledVector(this._dir, distance);
    if (pose.pos.y < floor) pose.pos.y = floor;
    this._aim(pose, this._look, fov);
    pose.focus.copy(focus);
    pose.frame = frame;
  }

  _aim(pose, look, fov) {
    this._m.lookAt(pose.pos, look, WORLD_UP);
    pose.quat.setFromRotationMatrix(this._m);
    pose.fov = fov;
  }

  // A wider lens where the window is narrow
  _fit(fov, width, distance) {
    const needed = (2 * Math.atan(width / 2 / distance / this._aspect)) / DEG;
    return clamp(Math.max(fov, needed), 10, 74);
  }

  _compose(pose, dt) {
    const shot = this._shot;
    switch (shot.kind) {
      case 'set': this._composeSet(pose, shot); break;
      case 'face': this._composeFace(pose, shot); break;
      case 'special': this._composeSpecial(pose, shot); break;
      case 'reveal': this._composeReveal(pose, shot); break;
      case 'finale': this._composeFinale(pose, shot); break;
      default: this._composeLane(pose, shot, dt);
    }
  }

  _drift(shot) {
    return shot.drift ? clamp(this._time / shot.drift.seconds, 0, 1.4) : 0;
  }

  _composeSet(pose, shot) {
    const o = this._options;
    const at = this._findSubject();
    const offset = o.offset;
    const focus = this._v.set(
      at.x + (offset ? offset.x || 0 : shot.offset[0]),
      at.y + (offset ? offset.y || 0 : shot.offset[1]),
      at.z + (offset ? offset.z || 0 : shot.offset[2]),
    );
    const k = this._drift(shot);
    const frame = this._frameOf(shot) * (1 + (shot.drift.frame / shot.frame) * k);
    const [sx, sy] = this._screenOf(shot);
    this._orbit(pose, focus, frame, (o.yaw ?? shot.yaw) + shot.drift.yaw * k, o.pitch ?? shot.pitch, o.fov ?? shot.fov, sx, sy, at.y + 0.2);
  }

  _composeFace(pose, shot) {
    const o = this._options;
    const { hero } = this.ctx;
    const focus = this._v;
    let azimuth = 0.9;
    if (hero && !o.target) {
      hero.model.joints.head.getWorldPosition(focus);
      const turn = hero.model.root.rotation.y;
      const fx = Math.cos(turn);
      const fz = -Math.sin(turn);
      azimuth = Math.atan2(fx, fz);
      // The head joint is at the base of the skull; the face is in front of it and higher
      focus.x += fx * 0.05;
      focus.z += fz * 0.05;
      focus.y += 0.07;
    } else {
      focus.copy(this._findSubject());
    }
    if (o.offset) focus.set(focus.x + (o.offset.x || 0), focus.y + (o.offset.y || 0), focus.z + (o.offset.z || 0));
    const k = this._drift(shot);
    const frame = this._frameOf(shot) * (1 + (shot.drift.frame / shot.frame) * k);
    const yaw = o.yaw ?? azimuth * shot.yaw;
    const [sx, sy] = this._screenOf(shot);
    this._orbit(pose, focus, frame, yaw + shot.drift.yaw * k, o.pitch ?? shot.pitch, o.fov ?? shot.fov, sx, sy);
  }

  _composeLane(pose, shot, dt) {
    const o = this._options;
    const { hero, physics, boss } = this.ctx;
    const at = this._findSubject();
    this._watchCompany(dt);

    const frame = this._frameOf(shot) + this._crowd * (shot.crowd || 0);
    const halfWidth = (frame * this._aspect) / 2;
    const facing = hero && !hero.scripted ? hero.facing || 1 : 1;

    let lead = facing * halfWidth * (shot.lead || 0) + clamp(this._speed * 0.05, -0.4, 0.4) + this._side * 0.45;
    if (shot.boss && boss && boss.active) lead = clamp((boss.x - at.x) * shot.boss, -halfWidth * 0.6, halfWidth * 0.6);
    this._lead = this._fresh ? lead : damp(this._lead, lead, 2.6, dt);

    // Small hops do not move the horizon; ledges, ladders and falls do
    if (this._fresh) this._base = at.y;
    else if (shot.tight) this._base = damp(this._base, at.y, 9, dt);
    else {
      const standing = !hero || hero.scripted || hero.body.onGround;
      const roof = frame * 0.34;
      if (standing) this._base = damp(this._base, at.y, 5.5, dt);
      else if (at.y < this._base) this._base = damp(this._base, at.y, 10, dt);
      else if (at.y > this._base + roof) this._base = damp(this._base, at.y - roof, 9, dt);
    }

    let x = at.x + this._lead;
    const bounds = physics ? physics.bounds : null;
    if (bounds && Number.isFinite(bounds.minX) && Number.isFinite(bounds.maxX)) {
      const low = bounds.minX + halfWidth * 0.7;
      const high = bounds.maxX - halfWidth * 0.7;
      if (low < high) x = clamp(x, low, high);
      x = clamp(x, at.x - halfWidth * 0.75, at.x + halfWidth * 0.75);
    }
    const focus = this._v.set(x, this._base + frame * (0.5 - shot.feet), at.z);
    if (o.offset) focus.set(focus.x + (o.offset.x || 0), focus.y + (o.offset.y || 0), focus.z + (o.offset.z || 0));
    const yaw = (o.yaw ?? shot.yaw) * (o.yaw === undefined ? facing : 1);
    this._yaw = this._fresh || this._time === 0 || this._yaw === undefined ? yaw : damp(this._yaw, yaw, 3, dt);
    this._orbit(pose, focus, frame, this._yaw, o.pitch ?? shot.pitch, o.fov ?? shot.fov, 0, 0, this._base + 0.4);

    if (shot.pan) {
      const length = o.duration ?? shot.duration;
      const k = clamp(this._time / length, 0, 1);
      const left = 1 - ease.outCubic(k);
      if (left > 0.001) {
        this._q.setFromAxisAngle(WORLD_UP, shot.pan * left * facing);
        pose.quat.premultiply(this._q);
        this._wantedBlur = Math.min(1, left * 1.3);
      }
    }
  }

  // Close while he collects himself, then out and round him as the wave goes.
  _composeSpecial(pose, shot) {
    const o = this._options;
    const at = this._findSubject();
    const length = o.duration ?? shot.duration;
    const k = clamp(this._time / length, 0, 1);
    const out = smoothstep(0.5, 1.15, this._time);
    const near = Math.max(shot.frame, shot.minWidth / this._aspect);
    const wide = Math.max(shot.wide, shot.wideWidth / this._aspect);
    const frame = lerp(near, wide, out) * (1 + 0.06 * k);
    const focus = this._v.set(at.x, at.y + lerp(1.02, frame * 0.3, out), at.z);
    const yaw = lerp(-0.5, 0.42, ease.inOutSine(k));
    this._orbit(pose, focus, frame, yaw, lerp(0, 0.08, out), o.fov ?? shot.fov, 0, 0, at.y + 0.35);
    this._base = at.y;
  }

  _bossPoint() {
    const { boss, hero } = this.ctx;
    if (boss && Number.isFinite(boss.x) && (boss.active || boss.isDefeated())) return boss.x;
    return hero ? hero.x + 3 : 3;
  }

  // From behind his boots up to the top of the invoice.
  _composeReveal(pose, shot) {
    const at = this._findSubject();
    const bx = this._bossPoint();
    const t = this._time;
    const back = this._aspect < TALL ? 9.2 : 7.4;
    pose.pos.set(at.x - 0.35 + 0.12 * t, at.y + 1.05 - 0.1 * Math.min(1, t), back + 0.16 * t);
    const rise = smoothstep(0, 1.7, t);
    const look = this._look.set(lerp(at.x + 0.8, bx, 0.75), at.y + lerp(3.4, 6.3, rise), -11);
    this._aim(pose, look, this._fit(this._options.fov ?? shot.fov, 11.5, back + 11));
    pose.focus.set(at.x, at.y + 1, 0);
    pose.frame = 7;
    this._base = at.y;
  }

  // Len small in front, the end of the contract behind him.
  _composeFinale(pose, shot) {
    const at = this._findSubject();
    const bx = this._bossPoint();
    const length = this._options.duration ?? shot.duration;
    const k = clamp(this._time / length, 0, 1);
    const side = bx >= at.x ? 1 : -1;
    const back = lerp(5.6, 8.6, ease.outCubic(k)) * (this._aspect < TALL ? 1.2 : 1);
    pose.pos.set(at.x - side * lerp(0.4, 0.1, k), at.y + lerp(1.1, 1.5, k), back);
    const look = this._look.set(lerp(at.x + side * 0.9, bx, 0.6), at.y + lerp(4.6, 5.5, k), -11);
    this._aim(pose, look, this._fit(this._options.fov ?? shot.fov, 11, back + 11));
    pose.focus.set(at.x, at.y + 1, 0);
    pose.frame = 6.5;
    this._base = at.y;
  }

  // ---------------------------------------------------------------- frame
  update(realDt, dt) {
    const real = Math.min(realDt || 0, 0.1);
    const { pipeline, audio } = this.ctx;
    const goal = this._goal;
    const pose = this._pose;
    this._wantedBlur = 0;

    this._compose(goal, real);
    this._fresh = false;
    this._time += real;
    this._clock += real;

    if (this._blend < 1) {
      if (this._focusKnown) {
        // What we come from travels along with him, so a glide never falls behind
        this._from.pos.add(this._v.copy(goal.focus).sub(this._lastFocus).clampLength(0, 2));
      }
      this._focusKnown = true;
      this._lastFocus.copy(goal.focus);
      this._blend = Math.min(1, this._blend + real / this._blendTime);
      const k = ease.inOutCubic(this._blend);
      pose.pos.lerpVectors(this._from.pos, goal.pos, k);
      pose.quat.slerpQuaternions(this._from.quat, goal.quat, k);
      pose.fov = lerp(this._from.fov, goal.fov, k);
      pose.frame = lerp(this._from.frame, goal.frame, k);
      pose.focus.copy(goal.focus);
    } else {
      copyPose(goal, pose);
    }

    this._apply(pose, real);
    this._clearView(real);

    if (Math.abs(this._wantedBlur - this._blur) > 0.004 || (this._wantedBlur === 0 && this._blur !== 0)) {
      this._blur = this._wantedBlur;
      if (pipeline) pipeline.setBlur(this._blur);
    }
    if (pipeline) {
      const radius = clamp(pose.frame * Math.max(this._aspect, 0.9) * 0.85, 3, 15);
      pipeline.focusShadow(pose.focus.x, pose.focus.y, radius);
    }
    if (audio) audio.setListener(pose.focus.x);
  }

  _apply(pose, dt) {
    const camera = this.camera;
    this._trauma = Math.max(0, this._trauma - TRAUMA_FADE * dt);
    this._kick.multiplyScalar(Math.exp(-15 * dt));
    this._fovPunch = damp(this._fovPunch, 0, 4.2, dt);

    // Two layers: a heavy sway, and a rattle on top of it
    const t = this._clock;
    const power = this._trauma * this._trauma;
    const sway = (a, b) => 0.65 * Math.sin(t * a + b) + 0.35 * Math.sin(t * a * 2.37 + b * 1.7);
    const reach = power * pose.frame * 0.045;
    const x = reach * sway(31, 0.4) + this._kick.x;
    const y = reach * sway(37, 2.1) + this._kick.y;
    const breathing = pose.frame * 0.0016;

    camera.quaternion.copy(pose.quat);
    this._euler.set(power * 0.016 * sway(43, 1.3), power * 0.016 * sway(39, 4.2), power * 0.032 * sway(27, 3.1));
    camera.quaternion.multiply(this._q.setFromEuler(this._euler));
    this._right.set(1, 0, 0).applyQuaternion(pose.quat);
    this._up.set(0, 1, 0).applyQuaternion(pose.quat);
    camera.position.copy(pose.pos)
      .addScaledVector(this._right, x + breathing * Math.sin(t * 0.9))
      .addScaledVector(this._up, y + breathing * Math.sin(t * 1.3 + 1));

    const fov = clamp(pose.fov + this._fovPunch, 8, 84);
    if (Math.abs(camera.fov - fov) > 0.001) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------- things in the way
  // Once per place: everything that stands between the lane and the camera.
  _survey() {
    const { scene } = this.ctx;
    this._reveal();
    this._blockers.length = 0;
    if (!scene) return;
    const box = new THREE.Box3();
    scene.traverseVisible((item) => {
      if (!item.isMesh || item.isInstancedMesh || item.geometry.isInstancedBufferGeometry) return;
      const { geometry } = item;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      box.copy(geometry.boundingBox).applyMatrix4(item.matrixWorld);
      if (box.isEmpty() || box.min.z < 0.95) return;
      const w = box.max.x - box.min.x;
      const h = box.max.y - box.min.y;
      const d = box.max.z - box.min.z;
      if (h < 0.5 || w > 7 || d > 7) return;
      this._blockers.push({ item, box: box.clone(), time: 0, clear: 0, hidden: false });
    });
  }

  _reveal() {
    for (const blocker of this._blockers) {
      if (blocker.hidden) blocker.item.visible = true;
      blocker.hidden = false;
      blocker.time = 0;
    }
  }

  _clearView(dt) {
    if (this._surveyIn > 0) {
      this._surveyIn--;
      if (this._surveyIn === 0) this._survey();
      return;
    }
    if (!this._blockers.length) return;
    const eye = this.camera.position;
    const chest = this._chest.copy(this._subject);
    chest.y += 1.05;
    const ray = this._ray;
    ray.origin.copy(eye);
    ray.direction.copy(chest).sub(eye);
    const distance = ray.direction.length();
    if (distance < 0.01) return;
    ray.direction.divideScalar(distance);
    const cut = this._time < 0.12;
    for (const blocker of this._blockers) {
      const { box } = blocker;
      let blocked = false;
      // Cheap test first: is it anywhere near the line?
      if (box.min.x < Math.max(eye.x, chest.x) + 0.3 && box.max.x > Math.min(eye.x, chest.x) - 0.3) {
        const hit = box.containsPoint(eye) ? eye : ray.intersectBox(box, this._v);
        blocked = !!hit && hit.distanceTo(eye) < distance - 0.4;
      }
      if (blocked) {
        blocker.clear = 0;
        blocker.time += dt;
        if (!blocker.hidden && (cut || blocker.time > BLOCK_PATIENCE)) {
          blocker.hidden = true;
          blocker.item.visible = false;
        }
      } else {
        blocker.time = 0;
        blocker.clear += dt;
        if (blocker.hidden && blocker.clear > BLOCK_RETURN) {
          blocker.hidden = false;
          blocker.item.visible = true;
        }
      }
    }
  }
}