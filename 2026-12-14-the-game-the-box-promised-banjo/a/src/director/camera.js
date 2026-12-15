import * as THREE from 'three';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, dampAngle, pulse, noise1
} from '../core/math.js';

import { GAME, PLAYFIELD } from '../data/game.js';
import { findShot } from '../data/cues.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const M4 = THREE.Matrix4;

const X_AXIS = new V3(1, 0, 0);
const Y_AXIS = new V3(0, 1, 0);
const Z_AXIS = new V3(0, 0, 1);

const EPSILON = 0.00001;

const PROFILES = {
  portrait: {
    fov: 34,
    height: 2.37,
    yaw: 0.105,
    pitch: 0.064,
    roll: -0.009,
    screenX: -0.43,
    screenY: 0.006,
    tracking: 11,
    shake: 0.09
  },

  notice: {
    fov: 36,
    height: 2.68,
    yaw: -0.051,
    pitch: 0.078,
    roll: -0.017,
    screenX: -0.37,
    screenY: -0.031,
    tracking: 9,
    shake: 0.17
  },

  snag: {
    fov: 39,
    height: 2.83,
    yaw: -0.29,
    pitch: -0.049,
    roll: -0.049,
    screenX: -0.31,
    screenY: -0.051,
    tracking: 13,
    shake: 0.51
  },

  face: {
    fov: 29,
    height: 0.697,
    yaw: 0.19,
    pitch: 0.039,
    roll: -0.013,
    screenX: -0.13,
    screenY: 0.071,
    tracking: 23,
    shake: 0.19
  },

  launch: {
    fov: 51,
    height: 3.71,
    yaw: -0.57,
    pitch: -0.171,
    roll: -0.091,
    screenX: -0.43,
    screenY: -0.071,
    tracking: 16,
    shake: 0.81
  },

  pursuit: {
    fov: 43,
    height: 5.61,
    yaw: -0.19,
    pitch: 0.063,
    roll: -0.023,
    screenX: -0.59,
    screenY: -0.061,
    tracking: 9.7,
    shake: 0.71
  },

  low: {
    fov: 48,
    height: 5.13,
    yaw: -0.47,
    pitch: -0.149,
    roll: -0.061,
    screenX: -0.57,
    screenY: -0.089,
    tracking: 11.7,
    shake: 0.79
  },

  instrument: {
    fov: 47,
    height: 4.37,
    yaw: -0.63,
    pitch: 0.091,
    roll: 0.039,
    screenX: -0.57,
    screenY: -0.079,
    tracking: 13.7,
    shake: 0.65
  },

  flyby: {
    fov: 46,
    height: 5.49,
    yaw: -0.37,
    pitch: 0.149,
    roll: 0.059,
    screenX: -0.53,
    screenY: -0.057,
    tracking: 14.1,
    shake: 0.93
  },

  fetch: {
    fov: 45,
    height: 5.43,
    yaw: -0.31,
    pitch: -0.087,
    roll: -0.039,
    screenX: -0.61,
    screenY: -0.117,
    tracking: 13.3,
    shake: 0.63
  },

  wide: {
    fov: 45,
    height: 6.13,
    yaw: -0.11,
    pitch: 0.091,
    roll: 0.013,
    screenX: -0.57,
    screenY: -0.051,
    tracking: 11,
    shake: 0.61
  },

  rest: {
    fov: 39,
    height: 5.33,
    yaw: -0.37,
    pitch: 0.131,
    roll: -0.079,
    screenX: -0.51,
    screenY: -0.061,
    tracking: 7.3,
    shake: 0.47
  },

  rising: {
    fov: 49,
    height: 6.27,
    yaw: -0.153,
    pitch: -0.137,
    roll: -0.041,
    screenX: -0.61,
    screenY: -0.179,
    tracking: 13.1,
    shake: 0.81
  },

  boss: {
    fov: 44,
    height: 6.11,
    yaw: -0.19,
    pitch: 0.061,
    roll: 0.019,
    screenX: -0.61,
    screenY: -0.039,
    tracking: 9.1,
    shake: 0.89
  },

  collapse: {
    fov: 48,
    height: 6.37,
    yaw: -0.29,
    pitch: -0.071,
    roll: -0.063,
    screenX: -0.63,
    screenY: -0.051,
    tracking: 12.7,
    shake: 1
  },

  epilogue: {
    fov: 35,
    height: 2.37,
    yaw: 0.099,
    pitch: 0.061,
    roll: -0.009,
    screenX: -0.13,
    screenY: -0.019,
    tracking: 11,
    shake: 0.037
  },

  player: {
    fov: 42,
    height: 6.07,
    yaw: -0.079,
    pitch: 0.029,
    roll: 0,
    screenX: -0.55,
    screenY: 0,
    tracking: 8.1,
    shake: 0.63
  }
};

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function vector(value, out = new V3()) {
  if (value?.isVector3) return out.copy(value);

  if (value?.isObject3D) return value.getWorldPosition(out);

  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return out.set(
      value[0] ?? 0, value[1] ?? 0, value[2] ?? 0
    );
  }

  if (value?.position && !Number.isFinite(value.x)) {
    return vector(value.position, out);
  }

  return out.set(
    value?.x ?? 0, value?.y ?? 0, value?.z ?? 0
  );
}

function readAnchor(anchors, names, fallback, out) {
  for (const name of names) {
    let value = anchors?.[name];

    if (typeof value === 'function') {
      value = value(out);
    }

    if (!value) continue;

    if (
      value.isVector3 ||
      value.isObject3D ||
      Array.isArray(value) ||
      value.position ||
      Number.isFinite(value.x)
    ) {
      return vector(value, out);
    }
  }

  return vector(fallback, out);
}

function viewportOf(viewport = {}) {
  const width = Math.max(
    1, number(viewport.width, viewport.w, 1440)
  );

  const height = Math.max(
    1, number(viewport.height, viewport.h, 1080)
  );

  return {
    width,
    height,
    aspect: width / height,
    dpr: number(viewport.dpr, viewport.pixelRatio, 1),
    portrait: width < height
  };
}

function shotKey(shot) {
  if (typeof shot === 'string') return shot;

  return String(
    shot?.id ?? shot?.key ?? shot?.name ??
    shot?.type ?? shot?.kind ?? 'pursuit'
  );
}

function profileFor(shot, snapshot, time) {
  const phase = snapshot.phase;

  if (phase === 'title') return 'portrait';
  if (phase === 'epilogue') return 'epilogue';
  if (phase === 'victory') return 'epilogue';

  if (snapshot.mode === 'player') {
    if (phase === 'launch' || phase === 'capture') {
      return snapshot.launchProgress < 0.43
        ? 'notice' : 'launch';
    }

    if (snapshot.boss?.destroyed) return 'collapse';
    if (phase === 'boss') return 'boss';
    if (snapshot.special?.active) return 'wide';

    return 'player';
  }

  if (time < 6) return 'portrait';
  if (time < 7.5) return 'notice';
  if (time < 9.25) return 'snag';
  if (time < 10.55) return 'face';
  if (time < 12) return 'launch';
  if (time >= 61) return 'epilogue';

  if (snapshot.boss?.destroyed) return 'collapse';

  const hint = [
    shotKey(shot),
    shot?.rig,
    shot?.camera,
    shot?.profile,
    shot?.style,
    shot?.mode
  ].filter(Boolean).join(' ').toLowerCase();

  if (time >= 48) {
    if (time < 49.73) return 'rising';
    if (time >= 58.43) return 'collapse';

    if (/runner|low|chase/.test(hint)) return 'low';
    if (/instrument|banjo|aim|shoulder/.test(hint)) return 'instrument';

    return 'boss';
  }

  if (snapshot.dog?.fetching ||
    /fetch|cable|clemen|hound/.test(hint)) return 'fetch';

  if (time >= 44.39 && time < 47.03) return 'rest';

  if (/freeze|long.rest|slow/.test(hint)) return 'rest';
  if (/wide|fleet|formation|exchange/.test(hint)) return 'wide';
  if (/runner|low|chase|under/.test(hint)) return 'low';
  if (/banjo|aim|instrument|shoulder/.test(hint)) return 'instrument';
  if (/pass|flyby|whip|graze|close/.test(hint)) return 'flyby';

  if (time >= 40) return 'wide';

  if ((time >= 16.25 && time < 18.97) ||
    (time >= 33.71 && time < 36.11)) return 'low';

  if (time >= 21.5 && time < 23.81) return 'instrument';
  if (time >= 36.11 && time < 38.71) return 'flyby';

  return 'pursuit';
}

function numericPathPoint(value, out) {
  if (Array.isArray(value)) {
    if (value.length >= 4) {
      return out.set(value[1], value[2], value[3]);
    }

    return out.set(value[0] ?? 0, value[1] ?? 0, value[2] ?? 0);
  }

  return vector(value?.position ?? value?.value ?? value, out);
}

function pathTime(point, index, count) {
  if (Array.isArray(point) && point.length >= 4) return point[0];

  return number(
    point?.t, point?.time,
    index / Math.max(1, count - 1)
  );
}

const PATH_POINTS = [
  new V3(), new V3(), new V3(), new V3()
];

export function sampleCameraPath(path, t, out = new V3()) {
  const points = Array.isArray(path)
    ? path : path?.points ?? path?.keys ?? [];

  if (!points.length) return out.set(0, 0, 0);
  if (points.length === 1) return numericPathPoint(points[0], out);

  const count = points.length;

  const first = pathTime(points[0], 0, count);
  const last = pathTime(points[count - 1], count - 1, count);

  if (t <= first) return numericPathPoint(points[0], out);
  if (t >= last) return numericPathPoint(points[count - 1], out);

  let i = 0;

  while (i < count - 2 &&
    pathTime(points[i + 1], i + 1, count) < t) {
    i++;
  }

  const t0 = pathTime(points[i], i, count);
  const t1 = pathTime(points[i + 1], i + 1, count);
  const u = saturate((t - t0) / Math.max(EPSILON, t1 - t0));

  const a = numericPathPoint(points[Math.max(0, i - 1)], PATH_POINTS[0]);
  const b = numericPathPoint(points[i], PATH_POINTS[1]);
  const c = numericPathPoint(points[i + 1], PATH_POINTS[2]);
  const d = numericPathPoint(points[Math.min(count - 1, i + 2)], PATH_POINTS[3]);

  const u2 = u * u;
  const u3 = u2 * u;

  function component(key) {
    return 0.5 * (
      2 * b[key] +
      (-a[key] + c[key]) * u +
      (2 * a[key] - 5 * b[key] + 4 * c[key] - d[key]) * u2 +
      (-a[key] + 3 * b[key] - 3 * c[key] + d[key]) * u3
    );
  }

  return out.set(
    component('x'), component('y'), component('z')
  );
}

export function computeFlightFraming(viewport, speed = 1) {
  const view = viewportOf(viewport);
  const portrait = 1 - smooth(0.59, 1.41, view.aspect);
  const narrow = 1 - smooth(0.43, 0.89, view.aspect);

  const height = lerp(5.73, 6.39, portrait) +
    Math.max(0, speed - 1) * 0.19;

  return {
    width: height * view.aspect,
    height,
    aspect: view.aspect,
    portrait,
    narrow,
    fov: 42 + portrait * 7.3,
    yaw: -0.17 - portrait * 0.73 - narrow * 0.13,
    pitch: lerp(0.063, 0.121, portrait),
    heroX: lerp(-0.59, -0.49, portrait),
    heroY: lerp(-0.063, -0.29, portrait),
    topMargin: lerp(0.087, 0.137, portrait),
    bottomMargin: lerp(0.097, 0.137, portrait),
    leftMargin: lerp(0.053, 0.081, portrait),
    rightMargin: lerp(0.053, 0.081, portrait)
  };
}

function subjectPosition(subject, out) {
  return vector(
    subject?.point ?? subject?.position ??
    subject?.anchor ?? subject,
    out
  );
}

// Solve for the smallest camera distance permitting every protected
// subject to occupy the image. A projection offset is then selected from
// the intersection of their permitted screen-space intervals.
export function solveComposition(
  subjects = [],
  viewport = {},
  shot = {}
) {
  const view = viewportOf(viewport);

  const fov = clamp(number(shot.fov, 43), 12, 93);

  const tanY = Math.tan(fov * DEG * 0.5);
  const tanX = tanY * view.aspect;

  const right = vector(shot.right ?? [1, 0, 0]).normalize();
  const up = vector(shot.up ?? [0, 1, 0]).normalize();
  const back = vector(shot.back ?? [0, 0, 1]).normalize();

  const origin = vector(
    shot.origin ?? shot.target ??
    subjects[0]?.position ?? subjects[0] ?? [0, 0, 0]
  );

  const point = new V3();

  const records = [];

  let minimumDepth = 0.031;

  for (const subject of subjects) {
    if (!subject || subject.visible === false) continue;

    subjectPosition(subject, point).sub(origin);

    const r = Math.max(0, number(subject.radius, 0));
    const rx = Math.max(0, number(subject.rx, r));
    const ry = Math.max(0, number(subject.ry, r));
    const rz = Math.max(0, number(subject.rz, r * 0.43));

    const near = point.dot(back) + rz;

    minimumDepth = Math.max(minimumDepth, near + 0.071);

    records.push({
      x: point.dot(right),
      y: point.dot(up),
      z: point.dot(back),
      rx, ry, rz,
      left: number(subject.left, shot.left, -0.94),
      right: number(subject.right, shot.rightLimit, 0.94),
      bottom: number(subject.bottom, shot.bottom, -0.91),
      top: number(subject.top, shot.top, 0.91)
    });
  }

  const intervals = {
    minX: -Infinity,
    maxX: Infinity,
    minY: -Infinity,
    maxY: Infinity
  };

  function fits(distance) {
    let minX = -Infinity;
    let maxX = Infinity;
    let minY = -Infinity;
    let maxY = Infinity;

    for (const item of records) {
      const depth = Math.max(0.01, distance - item.z);
      const nearest = Math.max(0.01, depth - item.rz);

      const x = item.x / (depth * tanX);
      const y = item.y / (depth * tanY);

      const rx = item.rx / (nearest * tanX);
      const ry = item.ry / (nearest * tanY);

      minX = Math.max(minX, item.left - x + rx);
      maxX = Math.min(maxX, item.right - x - rx);

      minY = Math.max(minY, item.bottom - y + ry);
      maxY = Math.min(maxY, item.top - y - ry);

      if (minX > maxX || minY > maxY) return false;
    }

    intervals.minX = minX;
    intervals.maxX = maxX;
    intervals.minY = minY;
    intervals.maxY = maxY;

    return true;
  }

  const requestedDistance = shot.distance ??
    Math.max(0.1, shot.height ?? 5.7) / (2 * tanY);

  let low = Math.max(minimumDepth, requestedDistance);
  let high = low;

  if (!fits(high)) {
    for (let i = 0; i < 12 && !fits(high); i++) {
      high = high * 1.29 + 0.13;
    }

    for (let i = 0; i < 13; i++) {
      const middle = (low + high) * 0.5;

      if (fits(middle)) high = middle;
      else low = middle;
    }
  }

  fits(high);

  const desiredX = shot.screenX ?? 0;
  const desiredY = shot.screenY ?? 0;

  const offsetX = clamp(
    desiredX, intervals.minX, intervals.maxX
  );

  const offsetY = clamp(
    desiredY, intervals.minY, intervals.maxY
  );

  return {
    distance: high,
    fov,
    height: high * 2 * tanY,
    width: high * 2 * tanX,
    origin,
    target: origin,
    position: origin.clone().addScaledVector(back, high),
    offsetX,
    offsetY,
    screenX: offsetX,
    screenY: offsetY,
    minX: intervals.minX,
    maxX: intervals.maxX,
    minY: intervals.minY,
    maxY: intervals.maxY,
    right,
    up,
    back
  };
}

export function makeCameraState() {
  return {
    time: 0,
    simulationTime: 0,
    shot: null,
    shotId: '',
    profile: 'portrait',
    phase: 'title',

    position: new V3(),
    previousPosition: new V3(),
    target: new V3(),
    focus: new V3(),
    velocity: new V3(),

    right: new V3(1, 0, 0),
    up: new V3(0, 1, 0),
    forward: new V3(0, 0, -1),
    back: new V3(0, 0, 1),

    quaternion: new Q(),
    projectionMatrix: new M4(),
    viewMatrix: new M4(),
    viewProjection: new M4(),

    fov: 35,
    aspect: 4 / 3,
    distance: 4,
    focusDistance: 4,
    height: 2.37,
    width: 3.16,
    yaw: 0,
    pitch: 0,
    roll: 0,
    offsetX: 0,
    offsetY: 0,

    shake: 0,
    trauma: 0,
    speed: 0,
    flight: 0,
    speedNormalized: 0,
    smear: 0,
    motionBlur: 0,
    distortion: 0,
    chromaticAberration: 0,
    vignette: 0,
    flash: 0,
    exposure: 1,

    heroScreen: new V3(),
    dogScreen: new V3(),
    bossScreen: new V3(),
    muzzleScreen: new V3(),
    speedCenter: new THREE.Vector2(0.71, 0.5),

    viewport: viewportOf(),
    safeBounds: {},
    cut: true,
    portrait: true,
    paused: false,
    shotProgress: 0
  };
}

function orientation(yaw, pitch, roll, quaternion, right, up, back) {
  quaternion.setFromEuler(
    new THREE.Euler(-pitch, yaw, roll, 'YXZ')
  );

  right.copy(X_AXIS).applyQuaternion(quaternion);
  up.copy(Y_AXIS).applyQuaternion(quaternion);
  back.copy(Z_AXIS).applyQuaternion(quaternion);
}

function safeBoundsFor(view) {
  const portrait = view.aspect < 0.91;

  const x = view.width * (portrait ? 0.047 : 0.033);
  const y = view.height * (portrait ? 0.051 : 0.039);

  return {
    x,
    y,
    left: x,
    right: view.width - x,
    top: y,
    bottom: view.height - y,
    width: view.width - x * 2,
    height: view.height - y * 2,
    normalized: {
      left: x / view.width,
      right: 1 - x / view.width,
      top: y / view.height,
      bottom: 1 - y / view.height
    }
  };
}

export function createCameraRig(camera, options = {}) {
  if (!camera?.isPerspectiveCamera) {
    throw new TypeError('createCameraRig requires a PerspectiveCamera.');
  }

  const state = makeCameraState();

  let viewport = viewportOf(
    options.viewport ?? {
      width: 1440,
      height: 1080
    }
  );

  let safeBounds = safeBoundsFor(viewport);

  const flightBasis = {
    origin: new V3(),
    right: new V3(1, 0, 0),
    up: new V3(0, 1, 0),
    forward: new V3(1, 0, 0),
    normal: new V3(0, 0, 1),
    depth: new V3(0, 0, 1),
    xAxis: new V3(1, 0, 0),
    yAxis: new V3(0, 1, 0),
    zAxis: new V3(0, 0, 1),
    scale: 1,
    matrix: new M4(),
    quaternion: new Q()
  };

  const hero = new V3();
  const face = new V3();
  const dog = new V3();
  const muzzle = new V3();
  const boss = new V3();
  const hook = new V3();
  const focus = new V3();
  const desiredFocus = new V3();
  const targetPoint = new V3();

  const right = new V3();
  const up = new V3();
  const back = new V3();
  const offset = new V3();
  const impulseDirection = new V3();
  const quaternion = new Q();
  const pathOffset = new V3();

  const fallback = new V3();
  const projected = new V3();

  const protectedSubjects = [];
  const subjectCache = [];

  let initialized = false;
  let pendingCut = true;
  let forcedShot = null;

  let previousShotId = '';
  let previousProfile = '';
  let previousEpoch = -1;

  let lastTime = -1;
  let elapsedSinceCut = 0;
  let whip = 0;
  let trauma = 0;
  let impulseAge = 0;

  let currentYaw = 0;
  let currentPitch = 0;
  let currentRoll = 0;
  let currentFov = 35;
  let currentHeight = 2.37;
  let currentOffsetX = 0;
  let currentOffsetY = 0;

  function protect(point, rx, ry, rz, limits = {}) {
    const index = protectedSubjects.length;

    let item = subjectCache[index];

    if (!item) {
      item = { position: new V3() };
      subjectCache[index] = item;
    }

    item.position.copy(point);
    item.rx = rx;
    item.ry = ry;
    item.rz = rz;

    item.left = limits.left ?? -0.949;
    item.right = limits.right ?? 0.949;
    item.bottom = limits.bottom ?? -0.907;
    item.top = limits.top ?? 0.907;

    protectedSubjects.push(item);
  }

  function reset(shot = null) {
    initialized = false;
    pendingCut = true;
    forcedShot = shot;

    previousShotId = '';
    previousProfile = '';
    previousEpoch = -1;

    lastTime = -1;
    elapsedSinceCut = 0;

    trauma = 0;
    whip = 0;
    impulseAge = 0;

    impulseDirection.set(0, 0, 0);
    state.velocity.set(0, 0, 0);
    state.trauma = 0;
    state.shake = 0;
    state.cut = true;

    return api;
  }

  function resize(value, height, dpr) {
    viewport = typeof value === 'number'
      ? viewportOf({ width: value, height, dpr })
      : viewportOf(value);

    safeBounds = safeBoundsFor(viewport);

    camera.aspect = viewport.aspect;
    camera.updateProjectionMatrix();

    state.aspect = viewport.aspect;
    state.viewport = viewport;
    state.safeBounds = safeBounds;

    pendingCut = true;

    return viewport;
  }

  function cutTo(shot) {
    forcedShot = shot ?? null;
    pendingCut = true;
    elapsedSinceCut = 0;
  }

  function addTrauma(amount = 0, direction = null) {
    trauma = clamp(
      trauma + Math.max(0, amount),
      0, 1.37
    );

    if (direction) {
      vector(direction, offset);

      if (offset.lengthSq() > 0.0001) {
        offset.normalize();
        impulseDirection.addScaledVector(offset, amount);

        if (impulseDirection.lengthSq() > 1) {
          impulseDirection.normalize();
        }
      }
    }

    impulseAge = 0;
  }

  function project(worldPoint, out = new V3()) {
    vector(worldPoint, projected);

    projected.applyMatrix4(state.viewProjection);

    const x = (projected.x * 0.5 + 0.5) * viewport.width;
    const y = (0.5 - projected.y * 0.5) * viewport.height;

    if (out?.isVector3) {
      out.set(x, y, projected.z);
    } else if (out?.isVector2) {
      out.set(x, y);
    } else {
      out.x = x;
      out.y = y;
      out.z = projected.z;
    }

    out.ndcX = projected.x;
    out.ndcY = projected.y;
    out.visible =
      projected.x >= -1 && projected.x <= 1 &&
      projected.y >= -1 && projected.y <= 1 &&
      projected.z >= -1 && projected.z <= 1;

    return out;
  }

  function readSubjects(snapshot, anchors) {
    const h = snapshot.hero ?? snapshot.player ?? {};

    fallback.set(h.x ?? 0, h.y ?? 0, h.z ?? 0);

    readAnchor(anchors, [
      'heroCenter', 'heroFocus', 'hollisFocus',
      'hero', 'player', 'porchCenter'
    ], fallback, hero);

    fallback.copy(hero).add(offset.set(0, 0.636, 0.133));

    readAnchor(anchors, [
      'face', 'faceFocus', 'eyes',
      'headFocus', 'head', 'gaze'
    ], fallback, face);

    const d = snapshot.dog ?? {};

    fallback.set(
      d.x ?? hero.x + 0.73,
      d.y ?? hero.y - 0.43,
      d.z ?? hero.z + 0.14
    );

    readAnchor(anchors, [
      'dogFocus', 'dogCenter', 'clementine',
      'dog', 'dogHead'
    ], fallback, dog);

    fallback.set(
      h.muzzleX ?? hero.x + 0.59,
      h.muzzleY ?? hero.y + 0.31,
      hero.z + 0.21
    );

    readAnchor(anchors, [
      'muzzle', 'banjoMuzzle', 'instrument', 'banjo'
    ], fallback, muzzle);

    const b = snapshot.boss ?? {};

    fallback.set(
      b.x ?? 3.3, b.y ?? 0, b.z ?? -0.32
    );

    readAnchor(anchors, [
      'bossFocus', 'bossCenter', 'deedholder', 'boss'
    ], fallback, boss);

    fallback.copy(hero).add(offset.set(1.23, -0.23, -0.43));

    readAnchor(anchors, [
      'hook', 'recoveryHook', 'hookFocus'
    ], fallback, hook);
  }

  function update(frame = {}, snapshot = {}, anchors = {}, suppliedShot) {
    const presentation = frame.presentation ?? {};

    const time = number(
      presentation.directorTime,
      frame.directorTime,
      snapshot.directorTime,
      frame.presentationTime,
      snapshot.presentationTime,
      0
    );

    const simulationTime = number(
      frame.simulationTime, snapshot.simulationTime,
      snapshot.time, time
    );

    const paused = Boolean(
      frame.paused ?? presentation.paused ?? snapshot.paused
    );

    const dt = paused ? 0 : clamp(number(
      frame.frameDelta, frame.presentationDelta,
      frame.delta, frame.dt, 1 / 60
    ), 0, 0.125);

    const shot = forcedShot ??
      suppliedShot ?? presentation.shot ??
      frame.shot ?? findShot(time);

    forcedShot = null;

    const profileName = profileFor(shot, snapshot, time);
    const profile = PROFILES[profileName];

    const shotId = `${shotKey(shot)}:${profileName}`;

    const changed = shotId !== previousShotId;
    const wrapped = time < lastTime - 0.5 &&
      snapshot.mode === 'director';

    const epochChanged =
      previousEpoch !== (snapshot.epoch ?? previousEpoch);

    const hardCut = pendingCut || !initialized ||
      wrapped || epochChanged ||
      (changed && shot?.cut !== false &&
        shot?.transition !== 'blend' &&
        snapshot.mode !== 'player');

    if (changed) {
      const motivated = /whip|pass|launch|chase|flyby/i.test(
        `${shotId} ${previousShotId}`
      );

      if (!wrapped && initialized && motivated) whip = 1;

      elapsedSinceCut = 0;
    }

    if (wrapped || epochChanged) {
      trauma = 0;
      whip = 0;
      impulseDirection.set(0, 0, 0);
    }

    previousEpoch = snapshot.epoch ?? previousEpoch;
    previousShotId = shotId;
    previousProfile = profileName;
    lastTime = time;
    pendingCut = false;

    elapsedSinceCut += dt;
    impulseAge += dt;

    const shotStart = number(
      shot?.start, shot?.from, snapshot.cue?.start, time
    );

    const shotEnd = number(
      shot?.end, shot?.to, snapshot.cue?.end,
      shotStart + 1
    );

    const progress = saturate(
      (time - shotStart) / Math.max(0.01, shotEnd - shotStart)
    );

    const ease = smoother(0, 1, progress);

    readSubjects(snapshot, anchors);

    const flight = number(
      snapshot.flight, snapshot.speedNormalized, 0
    );

    const framing = computeFlightFraming(viewport, flight);

    const portrait = framing.portrait;
    const narrow = framing.narrow;

    const resting = [
      'portrait', 'notice', 'epilogue'
    ].includes(profileName);

    const close = profileName === 'face';
    const launch = profileName === 'launch';
    const bossShot = snapshot.boss?.active &&
      snapshot.phase === 'boss';

    const action = !resting && !close &&
      profileName !== 'snag' && !launch;

    let yaw = profile.yaw;
    let pitch = profile.pitch;
    let roll = profile.roll;
    let height = profile.height;
    let fov = profile.fov;
    let screenX = profile.screenX;
    let screenY = profile.screenY;

    desiredFocus.copy(hero);

    const clock = snapshot.mode === 'player'
      ? simulationTime : time;

    if (resting) {
      const title = profileName === 'portrait';

      yaw += Math.sin(clock * 0.31) * 0.043;
      pitch += Math.cos(clock * 0.37) * 0.013;

      height *= 1 - ease * 0.039;
      height = Math.max(
        height,
        lerp(2.51, 2.93 / Math.max(0.35, viewport.aspect), portrait)
      );

      desiredFocus.y += 0.019;
      desiredFocus.x += lerp(0.019, 0.31, portrait);

      if (title) {
        screenX = lerp(-0.421, -0.071, portrait);
        screenY = lerp(-0.029, -0.193, portrait);
      } else if (profileName === 'epilogue') {
        screenX = lerp(-0.19, -0.057, portrait);
        screenY = lerp(-0.013, -0.097, portrait);
      } else {
        screenX = lerp(-0.33, -0.119, portrait);
        screenY = lerp(-0.031, -0.109, portrait);
      }
    } else if (close) {
      desiredFocus.copy(face);
      desiredFocus.y -= 0.031;
      desiredFocus.z -= 0.039;

      const u = saturate((time - 9.25) / 1.3);

      yaw = lerp(0.31, 0.073, smoother(0, 1, u));
      pitch = 0.021 + Math.sin(u * Math.PI) * 0.029;

      height = lerp(0.791, 0.661, smooth(0, 0.83, u));

      height = Math.max(
        height, 0.549 / Math.max(0.37, viewport.aspect)
      );

      screenX = lerp(-0.139, -0.039, portrait);
      screenY = 0.047;
    } else if (profileName === 'snag') {
      const u = saturate((time - 7.5) / 1.75);

      yaw -= smooth(0, 1, u) * 0.17;
      pitch += Math.sin(u * Math.PI) * 0.087;

      height = Math.max(
        height, 2.41 / Math.max(0.37, viewport.aspect)
      );

      screenX = lerp(-0.319, -0.123, portrait);
    } else if (launch) {
      const u = snapshot.mode === 'player'
        ? snapshot.launchProgress ?? progress
        : saturate((time - 10.55) / 1.45);

      yaw = lerp(-0.81, -0.29, smoother(0, 1, u));
      pitch = lerp(-0.219, 0.043, smooth(0.1, 1, u));
      roll = -Math.sin(u * Math.PI) * 0.133;

      height = lerp(2.91, 5.31, smooth(0.17, 1, u));
      screenX = lerp(-0.31, -0.59, u);

      yaw -= portrait * 0.23;
      screenY -= portrait * 0.17;
    } else {
      const player = snapshot.mode === 'player';

      const bank = snapshot.hero?.bank ?? 0;
      const vx = snapshot.hero?.vx ?? 0;
      const vy = snapshot.hero?.vy ?? 0;

      yaw = lerp(yaw, -0.89, portrait * 0.83);
      yaw -= narrow * 0.109;

      pitch += portrait * 0.047;

      height += portrait * 0.37;
      fov += portrait * 5.1;

      screenX = lerp(screenX, -0.49, portrait);
      screenY = lerp(screenY, -0.23, portrait);

      if (player) {
        screenX = lerp(
          -0.57, 0.49,
          saturate(
            (snapshot.hero.x - snapshot.bounds.heroLeft) /
              Math.max(0.01,
                snapshot.bounds.heroRight - snapshot.bounds.heroLeft)
          )
        );

        screenY = clamp(
          snapshot.hero.y * 0.223, -0.43, 0.43
        );

        screenY -= portrait * 0.119;
      } else {
        const movement = Math.sin(clock * 0.69 + 0.37);

        yaw += movement * 0.039 +
          (ease - 0.5) * 0.081;

        pitch += Math.cos(clock * 0.73) * 0.021;

        screenY += clamp(
          hero.y * 0.157, -0.29, 0.29
        );

        screenX += clamp(vx * 0.012, -0.071, 0.071);

        if (profileName === 'low') {
          yaw -= Math.sin(progress * Math.PI) * 0.13;
          pitch -= Math.sin(progress * Math.PI) * 0.061;
        }

        if (profileName === 'instrument') {
          yaw -= Math.sin(progress * Math.PI) * 0.117;
          height -= Math.sin(progress * Math.PI) * 0.31;
        }

        if (profileName === 'flyby') {
          yaw += (ease - 0.5) * 0.29;
          roll += Math.sin(progress * Math.PI) * 0.041;
        }

        if (profileName === 'fetch') {
          const fetch = snapshot.dog?.fetchProgress ?? 0;

          yaw -= Math.sin(fetch * Math.PI) * 0.159;
          roll += Math.sin(fetch * TAU) * 0.069;

          screenX = lerp(-0.61, -0.51, portrait);
          screenY -= 0.051;
        }

        if (profileName === 'rest') {
          const special = snapshot.special?.progress ?? 0;
          const anticipation = pulse(time, 45.17, 1.21);

          yaw -= anticipation * 0.23;
          roll -= anticipation * 0.079;

          height -= anticipation * 0.29;
          height += smooth(0.13, 0.51, special) * 0.73;
        }

        if (profileName === 'rising') {
          const u = saturate((time - 48) / 1.73);

          yaw -= (1 - u) * 0.21;
          pitch = lerp(-0.241, 0.061, smoother(0, 1, u));

          screenY = lerp(-0.23, -0.049, u) -
            portrait * 0.13;
        }

        if (profileName === 'collapse') {
          const u = snapshot.boss?.destructionElapsed ?? 0;

          height += smooth(0, 1.31, u) * 0.57;
          yaw -= smooth(0, 1.53, u) * 0.17;
        }
      }

      roll += bank * (player ? 0.039 : 0.137);

      desiredFocus.x += clamp(vx * 0.019, -0.097, 0.097);
      desiredFocus.y += clamp(vy * 0.017, -0.091, 0.091);
    }

    if (shot && typeof shot === 'object') {
      const specifiedFov = shot.fov ?? shot.fieldOfView;

      if (Number.isFinite(specifiedFov) &&
        specifiedFov > 15 && specifiedFov < 86) {
        fov = lerp(fov, specifiedFov, 0.57);
      }

      if (Number.isFinite(shot.roll) && Math.abs(shot.roll) < 0.43) {
        roll += shot.roll * 0.49;
      }

      const path = shot.cameraPath ?? shot.offsetPath;

      if (path) {
        sampleCameraPath(path, progress, pathOffset);

        if (pathOffset.lengthSq() < 4) {
          desiredFocus.addScaledVector(pathOffset, 0.37);
        }
      }
    }

    if (hardCut) {
      currentYaw = yaw;
      currentPitch = pitch;
      currentRoll = roll;
      currentHeight = height;
      currentFov = fov;
      currentOffsetX = screenX;
      currentOffsetY = screenY;

      focus.copy(desiredFocus);
    } else {
      const response = profile.tracking;

      currentYaw = dampAngle(currentYaw, yaw, response, dt);
      currentPitch = dampAngle(currentPitch, pitch, response, dt);
      currentRoll = dampAngle(currentRoll, roll, response, dt);

      currentHeight = damp(currentHeight, height, response, dt);
      currentFov = damp(currentFov, fov, response, dt);

      currentOffsetX = damp(currentOffsetX, screenX, response, dt);
      currentOffsetY = damp(currentOffsetY, screenY, response, dt);

      focus.lerp(
        desiredFocus,
        1 - Math.exp(-response * 1.71 * dt)
      );
    }

    const whipMagnitude = whip * whip;

    const finalYaw = currentYaw -
      whipMagnitude * 0.071 * Math.sin(elapsedSinceCut * 23.1);

    orientation(
      finalYaw, currentPitch, currentRoll,
      quaternion, right, up, back
    );

    protectedSubjects.length = 0;

    if (close) {
      protect(face, 0.207, 0.261, 0.071, {
        top: 0.91, bottom: -0.89
      });
    } else if (resting || profileName === 'snag') {
      protect(hero, 0.713, 0.973, 0.23, {
        top: 0.927,
        bottom: -0.827,
        left: -0.951
      });

      protect(dog, 0.527, 0.429, 0.17, {
        bottom: -0.863
      });

      protect(muzzle, 0.119, 0.091, 0.037);

      if (profileName === 'snag') {
        protect(hook, 0.17, 0.17, 0.071);
      }
    } else {
      const heroWidth = lerp(0.771, 0.589, portrait);

      protect(hero, heroWidth, 0.973, 0.21, {
        left: -0.953,
        bottom: -0.893,
        top: 0.893
      });

      protect(face, 0.231, 0.259, 0.097);

      if (snapshot.dog?.fetching || launch) {
        protect(dog, 0.417, 0.391, 0.171);
      }

      if (action && !snapshot.boss?.destroyed) {
        const h = snapshot.hero;

        if (h?.targetId != null &&
          Number.isFinite(h.targetX) && Number.isFinite(h.targetY) &&
          h.targetX < 6.11) {
          targetPoint.set(h.targetX, h.targetY, 0);

          protect(targetPoint, 0.31, 0.31, 0.057);
        }

        if (!bossShot) {
          const bounds = snapshot.bounds ?? PLAYFIELD;

          targetPoint.set(
            Math.min(bounds.right ?? 5.6, hero.x + 7.97),
            clamp(hero.y * 0.29, -0.61, 0.61),
            0
          );

          protect(targetPoint, 0.19, 0.19, 0.03, {
            right: 0.973,
            left: -0.95
          });
        }
      }

      if (bossShot) {
        const reveal = snapshot.boss.approachProgress ?? 1;

        const bossRadius = snapshot.boss.destroyed
          ? 1.49 : lerp(0.71, 2.13, reveal);

        protect(
          boss,
          bossRadius * lerp(0.93, 0.59, portrait),
          bossRadius,
          0.21,
          {
            right: 1.057,
            top: 1.031,
            bottom: -1.031
          }
        );
      }
    }

    const composition = solveComposition(
      protectedSubjects,
      viewport,
      {
        origin: focus,
        right, up, back,
        fov: currentFov,
        height: currentHeight,
        screenX: currentOffsetX,
        screenY: currentOffsetY
      }
    );

    if (hardCut) {
      state.distance = composition.distance;
      state.offsetX = composition.offsetX;
      state.offsetY = composition.offsetY;
    } else {
      const release = damp(
        state.distance,
        composition.distance,
        5.71, dt
      );

      state.distance = Math.max(
        composition.distance, release
      );

      state.offsetX = clamp(
        damp(state.offsetX, composition.offsetX, 12.7, dt),
        composition.minX, composition.maxX
      );

      state.offsetY = clamp(
        damp(state.offsetY, composition.offsetY, 12.7, dt),
        composition.minY, composition.maxY
      );
    }

    const shake = Math.min(1.31, trauma * trauma) *
      profile.shake;

    const vibration = flight *
      (action ? 0.0019 : launch ? 0.0041 : 0);

    const shakeTime = simulationTime * 37.1;

    const shakeX = noise1(shakeTime, 7823) * shake * 0.043 +
      Math.sin(shakeTime * 1.37) * vibration;

    const shakeY = noise1(shakeTime + 51.73, 3709) *
      shake * 0.053 +
      Math.cos(shakeTime * 1.71) * vibration;

    const shakeRoll = noise1(shakeTime + 71.31, 9103) *
      shake * 0.013;

    state.previousPosition.copy(state.position);

    camera.position.copy(focus)
      .addScaledVector(back, state.distance)
      .addScaledVector(right, shakeX)
      .addScaledVector(up, shakeY);

    camera.position.addScaledVector(
      impulseDirection,
      Math.exp(-impulseAge * 13.71) * 0.073 * profile.shake
    );

    camera.quaternion.copy(quaternion);

    if (shakeRoll !== 0) camera.rotateZ(shakeRoll);

    camera.fov = currentFov;
    camera.aspect = viewport.aspect;

    camera.near = Math.min(
      options.near ?? 0.035,
      Math.max(0.009, state.distance * 0.019)
    );

    camera.far = Math.max(
      options.far ?? 2200, 1800
    );

    camera.updateProjectionMatrix();

    const matrix = camera.projectionMatrix.elements;

    matrix[8] -= state.offsetX;
    matrix[9] -= state.offsetY;

    camera.projectionMatrixInverse.copy(
      camera.projectionMatrix
    ).invert();

    camera.updateMatrixWorld(true);

    state.position.copy(camera.position);
    state.target.copy(focus);
    state.focus.copy(focus);
    state.quaternion.copy(camera.quaternion);

    state.right.copy(X_AXIS).applyQuaternion(camera.quaternion);
    state.up.copy(Y_AXIS).applyQuaternion(camera.quaternion);
    state.back.copy(Z_AXIS).applyQuaternion(camera.quaternion);
    state.forward.copy(state.back).negate();

    state.projectionMatrix.copy(camera.projectionMatrix);
    state.viewMatrix.copy(camera.matrixWorldInverse);

    state.viewProjection.multiplyMatrices(
      state.projectionMatrix, state.viewMatrix
    );

    if (hardCut || dt <= 0) {
      state.velocity.set(0, 0, 0);
    } else {
      state.velocity.subVectors(
        state.position, state.previousPosition
      ).multiplyScalar(1 / dt);

      state.velocity.clampLength(0, 37);
    }

    state.time = time;
    state.simulationTime = simulationTime;

    state.shot = shot;
    state.shotId = shotId;
    state.profile = profileName;
    state.phase = snapshot.phase;
    state.shotProgress = progress;
    state.cut = hardCut;
    state.paused = paused;

    state.fov = currentFov;
    state.yaw = finalYaw;
    state.pitch = currentPitch;
    state.roll = currentRoll + shakeRoll;

    state.aspect = viewport.aspect;
    state.viewport = viewport;
    state.safeBounds = safeBounds;

    state.height = 2 * state.distance *
      Math.tan(currentFov * DEG * 0.5);

    state.width = state.height * viewport.aspect;

    state.focusDistance = state.distance;

    state.flight = flight;
    state.speed = snapshot.speed ?? 0;
    state.speedNormalized = flight;
    state.trauma = trauma;
    state.shake = shake;

    state.portrait = resting || close;

    state.smear = clamp(
      flight * 0.17 + whipMagnitude * 0.63 +
        shake * 0.091 + (launch ? 0.39 : 0),
      0, 1
    );

    if (snapshot.special?.active) {
      state.smear *= 0.51;
    }

    state.motionBlur = state.smear;

    state.distortion = clamp(
      0.019 * flight + whipMagnitude * 0.039,
      0, 0.091
    );

    state.chromaticAberration = clamp(
      0.00043 + shake * 0.0011 +
        whipMagnitude * 0.0017 +
        (launch ? 0.00071 : 0),
      0, 0.0041
    );

    state.vignette = resting ? 0.14 : 0.117;

    state.flash = clamp(
      shake * 0.063 +
        (snapshot.hero?.hitFlash ?? 0) * 0.071,
      0, 0.19
    );

    state.exposure = close ? 1.081 : resting ? 1.037 : 1;

    project(hero, state.heroScreen);
    project(dog, state.dogScreen);
    project(boss, state.bossScreen);
    project(muzzle, state.muzzleScreen);

    state.speedCenter.set(
      clamp(
        0.71 + yaw * 0.11 +
          (state.heroScreen.ndcX ?? 0) * 0.097,
        0.43, 0.91
      ),
      clamp(
        0.51 + pitch * 0.31 -
          (state.heroScreen.ndcY ?? 0) * 0.071,
        0.23, 0.81
      )
    );

    trauma = Math.max(
      0, trauma * Math.exp(-dt * 5.1) - dt * 0.13
    );

    whip = Math.max(0, whip - dt * 4.71);

    impulseDirection.multiplyScalar(Math.exp(-dt * 8.13));

    initialized = true;

    return state;
  }

  const api = {
    reset,
    resize,
    update,
    addTrauma,
    cutTo,
    project,

    getState() { return state; },
    getFlightBasis() { return flightBasis; },
    getSafeBounds() { return safeBounds; },

    get camera() { return camera; },
    get viewport() { return viewport; },
    get profile() { return previousProfile; }
  };

  resize(viewport);
  reset();

  return api;
}