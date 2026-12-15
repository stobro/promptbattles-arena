import * as THREE from 'three';

import {
  clamp, saturate, lerp, smooth, smoother, damp, pulse
} from '../core/math.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const RAD = Math.PI / 180;

const X = new V3(1, 0, 0);
const Y = new V3(0, 1, 0);
const FORWARD = new V3(0, 0, -1);

function project(camera, point, out) {
  out.copy(point).project(camera);
  out.x = 0.5 + out.x * 0.5;
  out.y = 0.5 - out.y * 0.5;
  return out;
}

function shift(camera, x, y) {
  camera.projectionMatrix.elements[8] -= x * 2;
  camera.projectionMatrix.elements[9] += y * 2;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

function profile(t, snapshot) {
  if (snapshot.mode !== 'director') {
    if (snapshot.phase === 'victory') return 'portrait';
    if (snapshot.phase === 'launch') return 'manualLaunch';
    if (snapshot.phase === 'boss') return 'boss';
    return 'manual';
  }

  if (t < 6 || t >= 61) return 'portrait';
  if (t < 8.15) return 'notice';
  if (t < 10.65) return 'face';
  if (t < 12) return 'launch';
  if (t < 16.6) return 'belt';
  if (t < 21.8) return 'broadside';
  if (t < 26) return 'chase';
  if (t < 29.15) return 'cathedral';
  if (t < 34.8) return 'fetch';
  if (t < 40) return 'escape';
  if (t < 42.85) return 'crowd';
  if (t < 48) return 'rest';
  if (t < 51.7) return 'arrival';
  if (t < 55) return 'receivers';
  return 'finale';
}

const ACTION = {
  belt:       [4.36, 48, 0.31,  0.035, -0.022, 0.206, 0.532],
  broadside:  [4.19, 45, 0.22,  0.072,  0.013, 0.216, 0.515],
  chase:      [4.38, 51, 0.42, -0.068, -0.039, 0.211, 0.537],
  cathedral:  [4.41, 48, 0.33,  0.084,  0.032, 0.209, 0.515],
  fetch:      [4.37, 49, 0.32,  0.031, -0.018, 0.204, 0.556],
  escape:     [4.23, 50, 0.36, -0.058, -0.036, 0.212, 0.519],
  crowd:      [4.48, 47, 0.30,  0.068,  0.019, 0.199, 0.521],
  rest:       [4.29, 45, 0.23,  0.041, -0.022, 0.205, 0.526],
  arrival:    [4.53, 46, 0.24, -0.071, -0.023, 0.204, 0.577],
  receivers:  [4.43, 43, 0.19,  0.034,  0.012, 0.197, 0.553],
  finale:     [4.31, 46, 0.21, -0.027, -0.012, 0.201, 0.555],
  boss:       [4.69, 46, 0.24,  0.027, -0.008, 0.207, 0.546],
  manual:     [4.88, 48, 0.27,  0.041,  0.000, 0.22,  0.514]
};

export function createPhotography(camera) {
  const originalPosition = new V3();
  const originalRotation = new Q();
  const originalProjection = new THREE.Matrix4();
  const originalInverse = new THREE.Matrix4();

  let originalFov = 36;
  let originalAspect = 1;
  let originalNear = 0.035;
  let originalFar = 2200;

  const focus = new V3();
  const target = new V3();
  const targetPoint = new V3();
  const projected = new V3();
  const projectedTarget = new V3();

  const right = new V3();
  const up = new V3();
  const forward = new V3();
  const offset = new V3();

  const rotation = new Q();
  const euler = new THREE.Euler();

  const output = {
    position: new V3(),
    target,
    right,
    up,
    forward,
    heroPosition: new V3(),
    heroScreen: new THREE.Vector2(),
    screenDirection: new THREE.Vector2(1, 0),
    flightDirection: new V3(1, 0, 0),
    worldOrigin: new V3(),
    flightOrigin: new V3()
  };

  let saved = false;
  let closeup = false;
  let previousProfile = '';
  let previousEpoch = -1;
  let previousTime = -1;
  let trackedYaw = 0;
  let trackedY = 0.5;
  let trackedX = 0.21;
  let trackedHeight = 4.4;

  function restore() {
    if (!saved) return;

    camera.position.copy(originalPosition);
    camera.quaternion.copy(originalRotation);
    camera.fov = originalFov;
    camera.aspect = originalAspect;
    camera.near = originalNear;
    camera.far = originalFar;
    camera.projectionMatrix.copy(originalProjection);
    camera.projectionMatrixInverse.copy(originalInverse);
    camera.updateMatrixWorld(true);

    saved = false;
  }

  function save() {
    originalPosition.copy(camera.position);
    originalRotation.copy(camera.quaternion);
    originalProjection.copy(camera.projectionMatrix);
    originalInverse.copy(camera.projectionMatrixInverse);
    originalFov = camera.fov;
    originalAspect = camera.aspect;
    originalNear = camera.near;
    originalFar = camera.far;
    saved = true;
  }

  function reset() {
    restore();
    previousProfile = '';
    previousEpoch = -1;
    previousTime = -1;
  }

  function lens(height, fov, yaw, pitch, roll, sx, sy) {
    const distance = height / (2 * Math.tan(fov * RAD * 0.5));

    camera.fov = fov;
    camera.near = 0.035;
    camera.far = 2200;
    camera.zoom = 1;

    euler.set(-pitch, -yaw, roll, 'YXZ');
    rotation.setFromEuler(euler);

    offset.set(0, 0, distance).applyQuaternion(rotation);

    camera.position.copy(focus).add(offset);
    camera.quaternion.copy(rotation);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    project(camera, focus, projected);
    shift(camera, sx - projected.x, sy - projected.y);
  }

  function solveYaw(dx, dz, height, fov, fraction, aspect, minimum) {
    const k = 2 * Math.tan(fov * RAD * 0.5);

    function span(a) {
      const s = Math.sin(a);
      const c = Math.cos(a);

      const horizontal = dx * c + dz * s;
      const depth = dx * s - dz * c;

      return horizontal / Math.max(
        0.1, aspect * (height + depth * k)
      );
    }

    if (span(minimum) <= fraction) return minimum;

    let low = minimum;
    let high = 1.12;

    for (let i = 0; i < 14; i++) {
      const mid = (low + high) * 0.5;

      if (span(mid) > fraction) low = mid;
      else high = mid;
    }

    return high;
  }

  function update(frame, snapshot, anchors, state = {}) {
    save();

    const t = frame.directorTime ?? 0;
    const sim = frame.simulationTime ?? 0;
    const aspect = Math.max(0.2, frame.aspect ?? camera.aspect);

    camera.aspect = aspect;

    const key = profile(t, snapshot);

    const cut = key !== previousProfile ||
      previousEpoch !== snapshot.epoch ||
      t < previousTime - 0.1 ||
      frame.resized || frame.reset;

    const dt = frame.paused ? 0 : clamp(
      frame.presentationDelta ?? frame.frameDelta ?? 0,
      0, 0.12
    );

    const narrow = 1 - smooth(0.68, 1.18, aspect);
    const compact = aspect < 1.07;
    const portrait = key === 'portrait';

    const h = snapshot.hero ?? {};
    const bossShot = ['arrival', 'receivers', 'finale', 'boss'].includes(key);

    closeup = key === 'face';

    focus.copy(anchors.heroCenter);

    let height = 4.4;
    let fov = 44;
    let yaw = 0.18;
    let pitch = 0.04;
    let roll = 0;
    let sx = 0.21;
    let sy = 0.52;

    if (portrait) {
      const breathe = Math.sin(sim * 0.61);

      fov = 33.5;
      yaw = -0.103 + breathe * 0.016;
      pitch = 0.093;
      roll = -0.004;

      if (compact) {
        height = Math.max(3.59, 2.65 / aspect);
        sx = 0.5 - 0.31 / (height * aspect);
        sy = 0.567;
      } else {
        height = Math.max(2.64, 2.88 / aspect);
        sx = clamp(0.275, 0.95 / (height * aspect), 0.31);
        sy = 0.425;
      }

      height *= 1 + breathe * 0.007;

      if (snapshot.phase === 'epilogue' && !compact) {
        sx = 0.392;
        sy = 0.444;
        height = Math.max(2.62, 2.86 / aspect);
      }

      if (snapshot.phase === 'victory') {
        height = Math.max(2.95, 2.81 / aspect);
        sx = 0.5 - 0.3 / (height * aspect);
        sy = 0.465;
      }
    } else if (key === 'notice') {
      const u = smoother(6, 8.15, t);

      height = lerp(2.92, 2.63, u);
      height = Math.max(height, 2.88 / aspect);

      fov = 37;
      yaw = lerp(-0.05, 0.19, u);
      pitch = lerp(0.105, 0.043, u);
      roll = -0.017 * u;

      sx = lerp(0.281, 0.319, u);
      sy = 0.438;

      if (compact) {
        sx = 0.5 - 0.28 / (height * aspect);
        sy = 0.49;
      }
    } else if (closeup) {
      const u = smoother(8.15, 10.65, t);

      focus.copy(anchors.face);
      focus.y -= 0.087;

      height = Math.max(lerp(0.91, 0.78, u), 0.66 / aspect);
      fov = 30;
      yaw = lerp(-0.184, -0.061, u);
      pitch = 0.025;
      roll = -0.019;

      sx = lerp(0.418, 0.471, u);
      sy = 0.447;
    } else if (key === 'launch' || key === 'manualLaunch') {
      const u = key === 'launch'
        ? smoother(10.65, 12, t)
        : smoother(0.2, 1, snapshot.launchProgress ?? 0);

      height = Math.max(lerp(2.94, 4.35, u), 2.88 / aspect);
      fov = lerp(35, 53, u);
      yaw = lerp(-0.075, 0.45, u);
      pitch = lerp(0.071, -0.068, u);
      roll = -0.084 * Math.sin(u * Math.PI);

      sx = lerp(0.329, 0.214, u);
      sy = lerp(0.453, 0.529, u);

      if (compact) {
        sx = Math.max(sx, 0.34);
        sy = 0.55;
      }
    } else {
      const p = ACTION[key] ?? ACTION.manual;

      [height, fov, yaw, pitch, roll, sx, sy] = p;

      const manual = snapshot.mode === 'player';

      const orbit = Math.sin(sim * 0.83) * 0.016;

      pitch += orbit;
      roll += Math.sin(sim * 1.03) * 0.009;
      height *= 1 + Math.sin(sim * 0.79) * 0.012;

      let desiredX = sx;
      let desiredY = sy - clamp((h.y ?? 0) * 0.091, -0.104, 0.104);

      const rightEdge = snapshot.bounds?.right ?? 5.6;

      targetPoint.copy(anchors.heroCenter);
      targetPoint.x = rightEdge - 0.79;
      targetPoint.y = 0;
      targetPoint.z = 0;

      let targetScreenX = 0.887;

      if (bossShot && snapshot.boss?.active) {
        const b = snapshot.boss;

        targetPoint.copy(anchors.bossFocus);

        targetScreenX = key === 'arrival'
          ? lerp(0.803, 0.693, smoother(48, 50.3, t))
          : key === 'finale' ? 0.679 : 0.696;

        desiredY = 0.546 -
          clamp(((h.y ?? 0) - (b.y ?? 0)) * 0.112, -0.104, 0.112);

        desiredX = 0.202;

        if (key === 'arrival') {
          height += (1 - smooth(48, 50.1, t)) * 0.27;
        }

        if (b.destroyed) {
          const collapse = smoother(0, 1.9, b.destructionElapsed ?? 0);

          height += collapse * 0.35;
          targetScreenX = lerp(targetScreenX, 0.639, collapse);
        }
      } else if (key === 'fetch' && snapshot.dog?.fetching) {
        const leap = Math.sin(
          saturate(snapshot.dog.fetchProgress ?? 0) * Math.PI
        );

        desiredY += 0.018 * leap;
        height += 0.12 * leap;

        if (anchors.dogFocus.x > anchors.heroCenter.x + 2.9) {
          targetPoint.copy(anchors.dogFocus);
          targetScreenX = 0.785;
        }
      } else if (key === 'rest') {
        const push = pulse(t, 43.61, 1.47);

        height -= push * 0.15;
        roll -= push * 0.022;
        desiredX += push * 0.011;
      }

      if (manual) {
        const bounds = snapshot.bounds ?? {};
        const left = bounds.heroLeft ?? -4.72;
        const rightLimit = bounds.heroRight ?? 4.05;

        const progress = saturate(
          ((h.x ?? 0) - left) / Math.max(0.1, rightLimit - left)
        );

        desiredX = lerp(0.185, 0.68, progress);
        desiredY = 0.51 - clamp((h.y ?? 0) * 0.137, -0.22, 0.22);

        if (bossShot) {
          desiredX = Math.min(desiredX, 0.34);
          targetScreenX = 0.711;
        }
      }

      if (narrow > 0) {
        // A diagonal chase retains the forward view on a tall phone
        // without stretching the character or the spherical planets.
        roll -= narrow * 0.39;
        desiredX = lerp(desiredX, 0.275, narrow);
        desiredY = lerp(desiredY, 0.643, narrow);
        height = Math.max(height, 2.51 / aspect);
        targetScreenX = lerp(targetScreenX, 0.788, narrow);
      }

      const dx = Math.max(0, targetPoint.x - focus.x);
      const dz = targetPoint.z - focus.z;

      const span = Math.max(
        0.2, (targetScreenX - desiredX) /
          Math.max(0.71, Math.cos(roll))
      );

      const requiredYaw = solveYaw(
        dx, dz, height, fov, span, aspect, yaw
      );

      if (cut) {
        trackedYaw = requiredYaw;
        trackedX = desiredX;
        trackedY = desiredY;
        trackedHeight = height;
      } else {
        trackedYaw = damp(trackedYaw, requiredYaw, 8.5, dt);
        trackedX = damp(trackedX, desiredX, 11, dt);
        trackedY = damp(trackedY, desiredY, 7.9, dt);
        trackedHeight = damp(trackedHeight, height, 8.2, dt);
      }

      yaw = trackedYaw;
      sx = trackedX;
      sy = trackedY;
      height = trackedHeight;
    }

    const trauma = saturate(state.trauma ?? state.shake ?? 0);
    const shake = trauma * (portrait ? 0.04 : closeup ? 0.21 : 0.52);

    sx += Math.sin(sim * 89.7) * shake * 0.011;
    sy += Math.cos(sim * 77.1) * shake * 0.009;
    roll += Math.sin(sim * 61.7) * shake * 0.019;

    lens(height, fov, yaw, pitch, roll, sx, sy);

    // The two principal subjects are framing constraints. The camera
    // cannot abandon the rocker in order to follow a distant target.
    if (!portrait && !closeup && ACTION[key]) {
      project(camera, anchors.heroCenter, projected);

      const safeLeft = aspect < 0.8 ? 0.225 : 0.173;
      const cx = clamp(projected.x, safeLeft, 0.722);
      const cy = clamp(projected.y, 0.302, 0.689);

      shift(camera, cx - projected.x, cy - projected.y);
    }

    right.copy(X).applyQuaternion(camera.quaternion);
    up.copy(Y).applyQuaternion(camera.quaternion);
    forward.copy(FORWARD).applyQuaternion(camera.quaternion);

    target.copy(focus);

    const distance = camera.position.distanceTo(focus);

    project(camera, anchors.heroCenter, projected);

    if (bossShot && snapshot.boss?.active) {
      project(camera, anchors.bossFocus, projectedTarget);

      const desired = key === 'arrival' && t < 49.1
        ? 0.819 : 0.718;

      const adjustment = clamp(desired - projectedTarget.x, -0.034, 0.034);

      if (projected.x + adjustment > 0.166) {
        shift(camera, adjustment, 0);
        project(camera, anchors.heroCenter, projected);
      }
    }

    output.position.copy(camera.position);
    output.heroPosition.copy(anchors.heroCenter);
    output.heroScreen.set(projected.x, projected.y);
    output.screenDirection.set(right.x, up.x).normalize();

    output.shot = frame.shot ?? state.shot;
    output.anchors = anchors;
    output.profile = key;
    output.camera = camera;
    output.distance = distance;
    output.fov = fov;
    output.height = height;
    output.visibleHeight = height;
    output.visibleWidth = height * aspect;
    output.aspect = aspect;
    output.yaw = yaw;
    output.pitch = pitch;
    output.roll = roll;
    output.cut = cut;
    output.portrait = portrait;
    output.closeup = closeup;
    output.flight = snapshot.flight ?? 0;
    output.speedNormalized = snapshot.speedNormalized ?? 0;
    output.trauma = trauma;
    output.shake = shake;
    output.flash = state.flash ?? 0;
    output.smear = closeup || portrait ? 0 :
      Math.min(0.36, state.smear ?? 0.11);
    output.impactLight = state.impactLight;
    output.safeBounds = state.safeBounds;
    output.flightAngle = Math.atan2(up.x, right.x);

    output.worldOrigin.set(0, 0, 0);
    output.flightOrigin.set(0, 0, 0);

    previousProfile = key;
    previousEpoch = snapshot.epoch;
    previousTime = t;

    return output;
  }

  return {
    update,
    restore,
    reset,
    dispose: reset,
    get closeup() { return closeup; },
    get profile() { return previousProfile; }
  };
}