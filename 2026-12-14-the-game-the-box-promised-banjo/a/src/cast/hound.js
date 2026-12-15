import * as THREE from 'three';

import {
  TAU, clamp, saturate, lerp, smooth, smoother,
  damp, dampAngle, pulse, spring, createRandom
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, shell,
  sculpt, ellipticalRing, seam, colorVertices, mergeStatic
} from '../render/forms.js';

// Clementine's local frame has +Z pointing toward her nose.
// The origin is the resting surface of the quilt, midway between her hips
// and shoulders. Locomotion of the entire dog belongs to the flight view.

const V3 = THREE.Vector3;
const Y_AXIS = new V3(0, 1, 0);
const Z_AXIS = new V3(0, 0, 1);

const DEFAULT_SEED = 0xcea1109;
const EAR_ROWS = 23;
const EAR_SIDES = 12;
const EYE_WIDTH = 0.0285;
const EYE_RADIUS = 0.034;
const EYE_COLUMNS = 22;
const EYE_ROWS = 8;

function dynamic(name, parent, position) {
  const root = group(name, parent);
  root.userData.dynamic = true;
  if (position) root.position.fromArray(position);
  return root;
}

function anchor(parent, name, position) {
  const root = group(name, parent);
  root.position.fromArray(position);
  root.userData.anchor = true;
  return root;
}

function place(parent, geometry, material, position, rotation, name) {
  const object = attach(parent, mesh(geometry, material), position, rotation);
  if (name) object.name = name;
  return object;
}

function form(parent, material, radius, position, options = {}) {
  const geometry = sculpt({
    radius,
    widthSegments: options.segments ?? 24,
    heightSegments: options.heightSegments ?? 16,
    ...options
  });

  return place(
    parent, geometry, material,
    position, options.rotation, options.name
  );
}

function strand(parent, material, points, radii, options = {}) {
  const object = mesh(sweep(points, radii, {
    sides: 7,
    segments: Math.max(6, points.length * 3),
    ...options
  }), material, parent);

  object.castShadow = options.castShadow ?? false;
  return object;
}

function disposeTree(root) {
  const geometries = new Set();

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
  });

  for (const geometry of geometries) geometry.dispose();
  root.removeFromParent();
}

function number(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function windStrength(value) {
  if (typeof value === 'number') return clamp(value, 0, 2);

  return clamp(
    value?.strength ?? value?.speed ?? value?.amount ?? 0,
    0, 2
  );
}

function poseName(state) {
  if (typeof state === 'string') return state;

  const value = state?.action ?? state?.pose ?? state?.mode ??
    state?.dog ?? state?.behavior ?? state?.status;

  return typeof value === 'string' ? value.toLowerCase() : 'sleep';
}

function createSpring(value = 0) {
  return { value, velocity: 0 };
}

function settle(channel, target, frequency, damping, dt, snap) {
  if (snap) {
    channel.value = target;
    channel.velocity = 0;
  } else {
    spring(channel, target, frequency, damping, dt);
  }

  return channel.value;
}

// The sampled pose is independent of the rendering hierarchy. The scene
// coordinator supplies the dog's world position during a fetch, while this
// rig supplies the gait, flying silhouette, jaw contact and landing motion.
export function sampleDogPose(state = {}, time = 0) {
  if (typeof state === 'string') state = { action: state };

  const action = poseName(state);
  const progress = saturate(
    state.progress ?? state.fetchProgress ?? state.phaseProgress ?? 0
  );

  const fetch = Boolean(
    state.fetching || state.isFetching ||
    ['fetch', 'run', 'chase', 'pursuit', 'leap', 'return',
      'retrieve', 'catch', 'bite', 'tow', 'airborne'].includes(action)
  );

  const sleeping = Boolean(
    state.sleeping ??
    ['sleep', 'sleeping', 'dream', 'rest', 'asleep', 'porch'].includes(action)
  );

  const waking = action === 'wake' || action === 'waking';
  const excited = action === 'alert' || action === 'bark' || fetch;

  const wake = state.awake != null
    ? saturate(Number(state.awake))
    : sleeping ? 0
      : waking ? smooth(0, 0.79, state.progress ?? 0.65)
        : 1;

  const flight = windStrength(state.flight ?? state.speedNormalized ?? 0);
  const wind = windStrength(state.wind ?? flight);

  const gallop = number(state.gaitPhase, time * (fetch ? 16.3 : 7.4));
  const stride = fetch ? 1 : 0;
  const bounce = Math.sin(gallop * 2 - 0.2);

  const airborne = saturate(
    Number(state.airborne ??
      (action === 'leap' || action === 'airborne' ||
        action === 'catch' ? 1 : fetch ? 0.66 : 0))
  );

  const holding = Boolean(
    state.holding || state.hasCable || state.carrying ||
    ['return', 'retrieve', 'tow', 'bite'].includes(action)
  );

  const landing = saturate(
    state.landing ?? (action === 'land' ? 1 - progress : 0)
  );

  const breathing = Math.sin(time * 1.48 + 0.72);
  const breathing2 = Math.sin(time * 2.96 + 0.33);
  const dreamTime = ((time + 1.41) % 7.3 + 7.3) % 7.3;
  const dream = sleeping
    ? pulse(dreamTime, 3.57, 0.22) +
      pulse(dreamTime, 3.94, 0.16) * 0.71
    : 0;

  const blinkTime = ((time + 0.62) % 4.63 + 4.63) % 4.63;
  const blink = Math.max(
    pulse(blinkTime, 2.8, 0.108),
    pulse(blinkTime, 3.05, 0.083) * 0.7
  );

  const attention = saturate(
    state.attention ?? (excited ? 1 : wake * 0.57)
  );

  const standing = saturate(
    state.standing ?? (fetch ? 1 :
      action === 'brace' ? 0.61 :
        action === 'alert' ? 0.63 : wake * 0.36)
  );

  const headLift = saturate(
    state.headLift ?? (fetch ? 1 : wake * 0.87)
  );

  const gazeX = clamp(
    state.gazeX ?? state.gaze?.x ??
    (fetch ? 0 : wake * 0.33 + Math.sin(time * 0.73) * 0.08),
    -1, 1
  );

  const gazeY = clamp(
    state.gazeY ?? state.gaze?.y ??
    (fetch ? 0.12 : wake * 0.15),
    -1, 1
  );

  const ears = clamp(
    state.earWind ?? wind * (0.47 + wake * 0.53) + fetch * 0.34,
    0, 1.8
  );

  const bark = saturate(
    state.barkAmount ?? (action === 'bark' ? 1 : 0)
  );

  return {
    time,
    action,
    progress,
    fetch,
    sleeping,
    wake,
    standing,
    attention,
    headLift,
    flight,
    wind,
    stride,
    gallop,
    bounce,
    airborne,
    holding,
    landing,
    breathing,
    dream,
    ears,
    bark,
    gazeX,
    gazeY,

    eyeOpen: saturate(
      state.eyeOpen ?? wake * (1 - blink) * (0.84 + attention * 0.16)
    ),

    bodyHeight:
      0.179 + standing * 0.174 -
      landing * 0.064 +
      breathing * 0.005 +
      stride * bounce * 0.017,

    chestHeight:
      0.177 + standing * 0.181 +
      breathing * 0.008 +
      breathing2 * 0.0018 +
      stride * bounce * 0.022 -
      landing * 0.074,

    hipHeight:
      0.173 + standing * 0.164 +
      breathing * 0.003 -
      stride * bounce * 0.016 -
      landing * 0.041,

    headPitch:
      lerp(0.117, -0.105, headLift) -
      gazeY * 0.21 -
      bark * 0.17 +
      stride * Math.sin(gallop) * 0.043,

    headYaw:
      lerp(-0.105, 0.08, wake) +
      gazeX * 0.38 +
      Math.sin(time * 0.67) * (0.014 + wake * 0.022),

    headRoll:
      lerp(-0.09, -0.016, wake) +
      Math.sin(time * 1.47) * 0.009 +
      attention * Math.sin(time * 2.3) * 0.032,

    jawOpen: saturate(
      state.jawOpen ??
      (holding ? 0.12 : bark * 0.96 +
        wake * 0.08 +
        stride * (0.19 + Math.sin(gallop * 0.5) * 0.046))
    ),

    wag:
      Math.sin(time * (fetch ? 12.2 : excited ? 8.9 : 3.3)) *
      (0.033 + wake * 0.21 + attention * 0.24) +
      dream * 0.29,

    tailLift: lerp(-0.38, 0.62, standing) + attention * 0.27,

    bodyYaw: number(state.bodyYaw, fetch ? 0 : Math.sin(time * 0.6) * 0.012),
    bank: clamp(state.bank ?? 0, -0.75, 0.75),
    snap: Boolean(state.snap)
  };
}

// Three damped degrees of freedom per ear. The tip follows the root with
// a deliberate delay; left and right ears never receive the same phase.
export function createEarDynamics(side = 1) {
  side = side < 0 ? -1 : 1;

  const lift = createSpring();
  const spread = createSpring();
  const twist = createSpring();
  const tip = createSpring();

  const phase = side < 0 ? 0.73 : 2.53;

  const result = {
    side,
    lift: 0,
    spread: 0,
    twist: 0,
    tip: 0,
    ripple: 0,
    fold: 0,
    time: 0
  };

  let previousWind = 0;
  let initialized = false;

  function reset() {
    for (const channel of [lift, spread, twist, tip]) {
      channel.value = 0;
      channel.velocity = 0;
    }

    previousWind = 0;
    initialized = false;
    result.lift = 0;
    result.spread = 0;
    result.twist = 0;
    result.tip = 0;
    result.ripple = 0;
    result.fold = 0;
    result.time = 0;
  }

  function update(pose = {}, dt = 1 / 60) {
    const t = pose.time ?? result.time + dt;
    const wind = clamp(pose.ears ?? windStrength(pose.wind), 0, 1.8);
    const wake = saturate(pose.wake ?? 1);
    const stride = pose.stride ?? 0;
    const gallop = pose.gallop ?? t * 16;
    const snap = !initialized || pose.snap || dt === 0;

    dt = clamp(dt, 0, 0.1);

    const flutter =
      Math.sin(t * 13.5 + phase) * 0.077 +
      Math.sin(t * 21.2 + phase * 1.3) * 0.043 +
      Math.cos(t * 8.8 - phase) * 0.054;

    const impulse = clamp((wind - previousWind) * 0.28, -0.2, 0.2);

    const desiredLift =
      smooth(0.13, 1.47, wind) * 1.24 +
      flutter * wind +
      stride * Math.sin(gallop + phase) * 0.19 +
      impulse +
      (pose.dream ?? 0) * 0.14 +
      (pose.bark ?? 0) * 0.17;

    const desiredSpread =
      0.07 + wake * 0.08 +
      wind * 0.12 +
      stride * Math.sin(gallop * 0.5 + phase) * 0.07;

    const desiredTwist =
      side * (0.09 + wind * 0.31) +
      flutter * 0.62 +
      (pose.bank ?? 0) * 0.35;

    result.lift = settle(lift, desiredLift, 3.65, 0.53, dt, snap);
    result.spread = settle(spread, desiredSpread, 3.3, 0.69, dt, snap);
    result.twist = settle(twist, desiredTwist, 2.8, 0.58, dt, snap);

    result.tip = settle(
      tip,
      result.lift + flutter * wind * 0.65,
      2.37, 0.52, dt, snap
    );

    result.ripple = flutter * wind;
    result.fold = 1 - wake;
    result.time = t;

    previousWind = wind;
    initialized = true;

    return result;
  }

  return {
    side,
    state: result,
    update,
    reset,
    get lift() { return result.lift; },
    get spread() { return result.spread; },
    get twist() { return result.twist; },
    get tip() { return result.tip; }
  };
}

function makeEar(side, parent, materials, owned) {
  const root = dynamic(
    side < 0 ? 'Clementine • left velvet ear' : 'Clementine • right velvet ear',
    parent,
    [side * 0.112, 0.052, -0.014]
  );

  const dynamics = createEarDynamics(side);

  const columns = EAR_SIDES + 1;
  const count = (EAR_ROWS + 1) * columns;
  const geometry = new THREE.BufferGeometry();

  const position = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  ).setUsage(THREE.DynamicDrawUsage);

  const colors = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  );

  const uv = new THREE.BufferAttribute(
    new Float32Array(count * 2), 2
  );

  const indices = [];

  for (let row = 0; row <= EAR_ROWS; row++) {
    const t = row / EAR_ROWS;

    for (let j = 0; j <= EAR_SIDES; j++) {
      const u = j / EAR_SIDES;
      const a = u * TAU;
      const k = row * columns + j;
      const inside = saturate(-Math.cos(a) * side);
      const edge = Math.abs(Math.sin(a));
      const wear = smooth(0.74, 1, t);

      colors.setXYZ(
        k,
        0.87 + edge * 0.12 + wear * 0.09 + inside * 0.045,
        0.79 + edge * 0.14 + wear * 0.09 - inside * 0.08,
        0.79 + edge * 0.14 + wear * 0.08 - inside * 0.025
      );

      uv.setXY(k, u, t * 1.7);

      if (row < EAR_ROWS && j < EAR_SIDES) {
        const b = k + 1;
        const c = k + columns;
        const d = c + 1;
        indices.push(k, b, c, b, d, c);
      }
    }
  }

  geometry.setAttribute('position', position);
  geometry.setAttribute('color', colors);
  geometry.setAttribute('uv', uv);
  geometry.setIndex(indices);

  geometry.boundingSphere = new THREE.Sphere(
    new V3(side * 0.04, -0.09, -0.09), 0.39
  );

  geometry.name = 'Bloodhound • flexible folded ear';

  const material = materials.variant('furDark', {
    label: 'Clementine • velvet ear',
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.87,
    rim: 0.29
  });

  owned.push(material);

  const ear = mesh(geometry, material, root);
  ear.frustumCulled = false;

  const tip = anchor(root, 'Ear • trailing tip', [0, -0.25, 0]);
  const center = new V3();
  const tangent = new V3();
  const widthAxis = new V3();
  const normal = new V3();
  const axis = new V3();
  const p = new V3();

  const centers = Array.from(
    { length: EAR_ROWS + 1 }, () => new V3()
  );

  function update(pose, dt) {
    const motion = dynamics.update(pose, dt);
    const length = 0.265;
    const floor = Math.max(0.124, pose.headHeight ?? 0.19);
    const minY = -floor - 0.04;

    centers[0].set(0, 0, 0);

    for (let i = 1; i <= EAR_ROWS; i++) {
      const t = i / EAR_ROWS;
      const bend = lerp(motion.lift, motion.tip, smooth(0.1, 1, t));
      const sleepFold = motion.fold * smooth(0.3, 0.94, t);
      const angle = bend * (0.39 + t * 0.79) +
        0.13 * Math.sin(t * Math.PI) +
        sleepFold * 0.64;

      const step = length / EAR_ROWS;

      axis.set(
        side * (motion.spread * (1 - t * 0.55) +
          0.16 * Math.cos(t * Math.PI * 1.21)),
        -Math.cos(angle),
        -Math.sin(angle) + 0.075 * (1 - t)
      ).normalize();

      centers[i].copy(centers[i - 1]).addScaledVector(axis, step);

      const excess = Math.max(0, minY - centers[i].y);

      if (excess > 0 && motion.fold > 0.01) {
        centers[i].y += excess * motion.fold;
        centers[i].z += excess * motion.fold * 0.7;
        centers[i].x += side * excess * motion.fold * 0.45;
      }
    }

    for (let i = 0; i <= EAR_ROWS; i++) {
      const t = i / EAR_ROWS;
      center.copy(centers[i]);

      tangent.subVectors(
        centers[Math.min(EAR_ROWS, i + 1)],
        centers[Math.max(0, i - 1)]
      ).normalize();

      normal.set(1, 0, 0);
      normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();

      normal.applyAxisAngle(
        tangent,
        motion.twist * t +
          Math.sin(t * 5.2 + side * 0.7) * 0.15
      );

      widthAxis.crossVectors(tangent, normal).normalize();

      const rootWidth = lerp(0.029, 0.071, smooth(0, 0.46, t));
      const width = rootWidth *
        Math.sqrt(Math.max(0.00015, 1 - smooth(0.71, 1, t) ** 2));

      const thickness = lerp(0.019, 0.009, t) *
        (1 - smooth(0.91, 1, t) * 0.96);

      for (let j = 0; j <= EAR_SIDES; j++) {
        const u = j / EAR_SIDES;
        const a = u * TAU;
        const sn = Math.sin(a);
        const cs = Math.cos(a);

        const ridge = Math.sin(t * Math.PI) *
          (0.008 * Math.pow(sn, 2) +
            0.0035 * Math.sin(sn * 4 + t * 2));

        p.copy(center)
          .addScaledVector(widthAxis, width * sn)
          .addScaledVector(normal, thickness * cs + side * ridge);

        p.y += motion.ripple * t * t * sn * 0.036;
        p.z += Math.sin(t * 9 + side) * t * 0.003;

        position.setXYZ(i * columns + j, p.x, p.y, p.z);
      }
    }

    tip.position.copy(centers[EAR_ROWS]);
    position.needsUpdate = true;
    geometry.computeVertexNormals();

    const normals = geometry.getAttribute('normal');

    for (let i = 0; i <= EAR_ROWS; i++) {
      const a = i * columns;
      const b = a + EAR_SIDES;

      normal.fromBufferAttribute(normals, a);
      axis.fromBufferAttribute(normals, b);
      normal.add(axis).normalize();
      normals.setXYZ(a, normal.x, normal.y, normal.z);
      normals.setXYZ(b, normal.x, normal.y, normal.z);
    }
  }

  return { root, mesh: ear, geometry, dynamics, tip, update };
}

function createDogEye(side, parent, materials) {
  const root = dynamic(
    side < 0 ? 'Clementine • left eye' : 'Clementine • right eye',
    parent,
    [side * 0.059, 0.039, 0.096]
  );

  root.rotation.y = side * 0.38;
  root.rotation.z = -side * 0.105;

  const width = EYE_WIDTH;
  const stride = EYE_COLUMNS + 1;
  const count = stride * (EYE_ROWS + 1);

  const geometry = new THREE.BufferGeometry();

  const position = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  ).setUsage(THREE.DynamicDrawUsage);

  const uv = new THREE.BufferAttribute(
    new Float32Array(count * 2), 2
  ).setUsage(THREE.DynamicDrawUsage);

  const normal = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  ).setUsage(THREE.DynamicDrawUsage);

  const indices = [];

  for (let j = 0; j < EYE_ROWS; j++) {
    for (let i = 0; i < EYE_COLUMNS; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  geometry.setIndex(indices);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('uv', uv);
  geometry.boundingSphere = new THREE.Sphere(new V3(), 0.065);

  const lens = mesh(geometry, materials.get('dogEye'), root);
  lens.castShadow = false;
  lens.frustumCulled = false;

  const glint = form(
    root, materials.get('glint'),
    [0.0027, 0.0022, 0.0011],
    [0, 0, 0.033],
    { segments: 12, heightSegments: 7, name: 'Hound • eye glint' }
  );

  glint.castShadow = false;
  glint.receiveShadow = false;

  const lids = [];

  for (const sign of [1, -1]) {
    const rows = 5;
    const geo = new THREE.BufferGeometry();

    const positions = new THREE.BufferAttribute(
      new Float32Array(stride * (rows + 1) * 3), 3
    ).setUsage(THREE.DynamicDrawUsage);

    const tex = new THREE.BufferAttribute(
      new Float32Array(stride * (rows + 1) * 2), 2
    );

    const faces = [];

    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= EYE_COLUMNS; i++) {
        const a = j * stride + i;
        tex.setXY(a, i / EYE_COLUMNS, j / rows);

        if (i === EYE_COLUMNS || j === rows) continue;

        const b = a + 1;
        const c = a + stride;
        const d = c + 1;

        if (sign > 0) faces.push(a, b, c, b, d, c);
        else faces.push(a, c, b, b, c, d);
      }
    }

    geo.setAttribute('position', positions);
    geo.setAttribute('uv', tex);
    geo.setIndex(faces);
    geo.boundingSphere = new THREE.Sphere(new V3(), 0.068);

    const lid = mesh(
      geo,
      materials.get(sign > 0 ? 'furDark' : 'fur'),
      root
    );

    lid.castShadow = false;
    lid.frustumCulled = false;

    lids.push({ lid, sign, rows, positions, geo });
  }

  const closed = strand(root, materials.get('dogLip'), [
    [-0.028, 0.001, 0.0145],
    [-0.017, -0.003, 0.026],
    [0, -0.006, 0.031],
    [0.017, -0.003, 0.026],
    [0.028, 0.001, 0.0145]
  ], [0.0003, 0.0013, 0.0017, 0.0012, 0.0003], {
    segments: 22,
    sides: 6,
    name: 'Clementine • sleeping eyelid'
  });

  const brow = dynamic('Hound • expressive brow', root);

  strand(brow, materials.get('furDark'), [
    [-0.037, 0.012, 0.009],
    [-0.023, 0.025, 0.021],
    [-0.003, 0.03, 0.023],
    [0.018, 0.026, 0.018],
    [0.037, 0.012, 0.006]
  ], [0.004, 0.012, 0.014, 0.013, 0.003], {
    segments: 21, sides: 9, castShadow: true,
    name: 'Bloodhound • heavy brow pad'
  });

  strand(brow, materials.get('furLight'), [
    [-0.026, 0.025, 0.023],
    [-0.012, 0.033, 0.029],
    [0.008, 0.032, 0.028],
    [0.024, 0.025, 0.019]
  ], [0.0008, 0.0033, 0.0028, 0.0003], {
    sides: 6, segments: 14,
    name: 'Bloodhound • silver brow'
  });

  let previousOpen = -1;
  let previousX = -10;
  let previousY = -10;

  function surfaceZ(x, y) {
    return -0.003 + Math.sqrt(Math.max(
      0.000001,
      EYE_RADIUS * EYE_RADIUS - x * x - y * y
    ));
  }

  function update(pose) {
    const open = saturate(pose.eyeOpen);
    const gx = pose.gazeX * 0.0077 - side * 0.0015;
    const gy = pose.gazeY * 0.0053 - 0.001;

    brow.position.y = pose.attention * 0.006 +
      Math.sin(pose.time * 1.7 + side) * 0.0013;
    brow.rotation.z = -side * (0.06 + pose.attention * 0.14);

    lens.visible = open > 0.018;
    closed.visible = open < 0.16;

    if (Math.abs(open - previousOpen) < 0.001 &&
      Math.abs(gx - previousX) < 0.00004 &&
      Math.abs(gy - previousY) < 0.00004) return;

    for (let i = 0; i <= EYE_COLUMNS; i++) {
      const u = i / EYE_COLUMNS;
      const s = u * 2 - 1;
      const x = s * width;
      const envelope = Math.pow(Math.max(0, 1 - s * s), 0.69);

      const resting = -0.005 * envelope + 0.0007 * s;
      const upper = lerp(resting, 0.014 * envelope, open);
      const lower = lerp(resting, -0.0135 * envelope, open);

      for (let j = 0; j <= EYE_ROWS; j++) {
        const y = lerp(lower, upper, j / EYE_ROWS);
        const z = surfaceZ(x, y);
        const k = j * stride + i;

        position.setXYZ(k, x, y, z);
        normal.setXYZ(
          k, x / EYE_RADIUS, y / EYE_RADIUS,
          (z + 0.003) / EYE_RADIUS
        );

        uv.setXY(k,
          0.5 + (x - gx) / 0.082,
          0.5 + (y - gy) / 0.082
        );
      }

      for (const lid of lids) {
        const edge = lid.sign > 0 ? upper : lower;

        for (let j = 0; j <= lid.rows; j++) {
          const t = j / lid.rows;
          const xx = x * (1 + t * 0.42);
          const yy = lerp(
            edge,
            lid.sign * (0.009 + 0.025 * envelope),
            t
          );

          const zz = lerp(
            surfaceZ(xx, yy) + 0.0013 +
              Math.sin(t * Math.PI) * 0.0038,
            -0.008,
            smooth(0.39, 1, t)
          );

          lid.positions.setXYZ(j * stride + i, xx, yy, zz);
        }
      }
    }

    position.needsUpdate = true;
    normal.needsUpdate = true;
    uv.needsUpdate = true;

    for (const lid of lids) {
      lid.positions.needsUpdate = true;
      lid.geo.computeVertexNormals();
    }

    glint.visible = open > 0.57;
    glint.position.set(
      gx - 0.004, gy + 0.005,
      surfaceZ(gx - 0.004, gy + 0.005) + 0.0009
    );

    previousOpen = open;
    previousX = gx;
    previousY = gy;
  }

  return { root, lens, glint, lids, brow, closed, update };
}

function buildMuzzle(parent, materials, rng) {
  const root = group('Clementine • silver muzzle', parent);

  const bridge = loft([
    [0.044, 0.078, 0.061, 0, -0.009],
    [0.074, 0.083, 0.063, 0, -0.006],
    [0.109, 0.082, 0.058, 0, 0.001],
    [0.141, 0.079, 0.052, 0, 0.009],
    [0.174, 0.077, 0.047, 0, 0.018],
    [0.201, 0.071, 0.043, 0, 0.024],
    [0.221, 0.059, 0.036, 0, 0.028],
    [0.234, 0.033, 0.025, 0, 0.029]
  ], {
    radialSegments: 36,
    subdivisions: 3,
    power: 0.86,
    name: 'Bloodhound • long Roman muzzle',
    deform(p, u, v) {
      p.x += Math.sin(v * Math.PI) * 0.0021;
      p.z += Math.sin(u * TAU * 3 + v * 2.3) * 0.0014;
    }
  });

  bridge.rotateX(Math.PI / 2);
  mesh(bridge, materials.get('furLight'), root);

  const jowls = [];

  for (const side of [-1, 1]) {
    const cheek = form(
      root,
      materials.get('furSilver'),
      [0.057, 0.067, 0.096],
      [side * 0.046, -0.053, 0.151],
      {
        segments: 32,
        heightSegments: 23,
        power: 0.88,
        taper: -0.11,
        rotation: [0.16, side * 0.13, -side * 0.1],
        name: 'Bloodhound • loose silver jowl',
        deform(p, u, v, d) {
          const droop = smooth(0.01, -0.055, p.y);
          p.x += side * droop * 0.007;
          p.z += droop * 0.005;
          if (d.z > 0) p.y += Math.sin(u * TAU * 3) * 0.002;
        }
      }
    );

    jowls.push(cheek);

    strand(root, materials.get('dogLip'), [
      [side * 0.093, -0.044, 0.083],
      [side * 0.104, -0.072, 0.117],
      [side * 0.094, -0.099, 0.151],
      [side * 0.074, -0.113, 0.177],
      [side * 0.052, -0.109, 0.205],
      [side * 0.024, -0.093, 0.222],
      [0, -0.083, 0.221]
    ], [
      0.0015, 0.004, 0.0052, 0.0055,
      0.0048, 0.0036, 0.0015
    ], {
      segments: 25, sides: 8,
      name: 'Bloodhound • rolled lip'
    });

    for (let i = 0; i < 12; i++) {
      const x = side * rng.range(0.034, 0.081);
      const y = rng.range(-0.087, -0.045);
      const dx = (Math.abs(x) - 0.046) / 0.058;
      const dy = (y + 0.053) / 0.069;

      const z = 0.153 +
        0.095 * Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));

      const r = rng.range(0.0009, 0.0021);

      form(
        root, materials.get('dogLip'),
        [r, r * 0.89, r * 0.43],
        [x, y, z],
        { segments: 8, heightSegments: 5, name: 'Whisker follicle' }
      ).castShadow = false;

      if (i < 8) {
        const length = rng.range(0.023, 0.054);

        strand(root, materials.get(i % 3 ? 'beardWarm' : 'furDark'), [
          [x, y, z],
          [x + side * length * 0.39, y - 0.001, z + 0.012],
          [x + side * length * 0.8, y - 0.006, z + 0.015],
          [x + side * length, y - rng.range(0.009, 0.027), z + 0.012]
        ], [0.00038, 0.00032, 0.00021, 0.000025], {
          sides: 4, segments: 9, name: 'Silver whisker'
        });
      }
    }
  }

  const noseRoot = group('Clementine • nose leather', parent);
  noseRoot.position.set(0, -0.009, 0.232);

  const nose = form(
    noseRoot, materials.get('dogNose'),
    [0.054, 0.035, 0.032],
    [0, 0, 0],
    {
      segments: 36,
      heightSegments: 22,
      power: 0.77,
      taper: 0.22,
      name: 'Bloodhound • wet nose',
      deform(p, u, v, d) {
        const grooves = Math.exp(-Math.pow(p.x / 0.004, 2));

        if (d.z > 0) {
          p.z -= grooves * 0.0031;
          p.y += Math.abs(p.x) * 0.034;
        }

        if (p.y < 0) p.x *= 0.94;
      }
    }
  );

  for (const side of [-1, 1]) {
    form(
      noseRoot, materials.get('pupil'),
      [0.0135, 0.0086, 0.0056],
      [side * 0.026, 0.001, 0.0267],
      {
        segments: 17,
        heightSegments: 10,
        rotation: [0.13, side * 0.33, side * 0.37],
        name: 'Bloodhound • nostril'
      }
    ).castShadow = false;

    strand(noseRoot, materials.get('dogNose'), [
      [side * 0.012, 0.003, 0.028],
      [side * 0.017, 0.011, 0.03],
      [side * 0.028, 0.013, 0.028],
      [side * 0.038, 0.008, 0.023],
      [side * 0.043, 0.001, 0.017]
    ], [0.001, 0.0023, 0.0028, 0.0023, 0.0006], {
      segments: 14, sides: 6, name: 'Nose • nostril rim'
    });
  }

  strand(noseRoot, materials.get('dogLip'), [
    [0, -0.006, 0.03],
    [0, -0.021, 0.027],
    [0, -0.035, 0.011],
    [0, -0.053, -0.001]
  ], [0.0005, 0.0013, 0.0016, 0.0004], {
    segments: 11, sides: 5, name: 'Nose • philtrum'
  });

  const jaw = dynamic('Clementine • lower jaw', parent, [0, -0.06, 0.066]);

  form(
    jaw, materials.get('dogLip'),
    [0.078, 0.036, 0.094],
    [0, -0.018, 0.075],
    {
      segments: 27, heightSegments: 17,
      taper: 0.09, name: 'Bloodhound • lower lip'
    }
  );

  form(
    jaw, materials.get('furSilver'),
    [0.072, 0.032, 0.086],
    [0, -0.031, 0.072],
    {
      segments: 26, heightSegments: 16,
      name: 'Bloodhound • silver chin'
    }
  );

  const tongue = form(
    jaw, materials.get('tongue'),
    [0.041, 0.01, 0.071],
    [0.004, 0.009, 0.084],
    {
      segments: 24,
      heightSegments: 12,
      taper: -0.13,
      name: 'Clementine • tongue',
      deform(p) {
        p.y -= smooth(0.022, 0.069, p.z) * 0.024;
      }
    }
  );

  strand(jaw, materials.get('lip'), [
    [0.004, 0.019, 0.067],
    [0.004, 0.018, 0.102],
    [0.004, 0.009, 0.133],
    [0.004, -0.002, 0.148]
  ], [0.0003, 0.00069, 0.00057, 0.00007], {
    segments: 12, sides: 4, name: 'Tongue • center groove'
  });

  for (const side of [-1, 1]) {
    form(
      jaw, materials.get('ivory'),
      [0.0056, 0.0093, 0.0051],
      [side * 0.051, 0.006, 0.119],
      {
        segments: 13, heightSegments: 9,
        taper: -0.43, name: 'Hound • worn tooth'
      }
    );
  }

  mergeStatic(root, { disposeOriginals: true });
  mergeStatic(noseRoot, { disposeOriginals: true });

  return { root, noseRoot, nose, jaw, tongue, jowls };
}

export function buildHoundHead(materials, seed = DEFAULT_SEED) {
  const rng = createRandom(seed);
  const root = dynamic('Clementine • head and expression');
  const sculpture = group('Clementine • skull and loose skin', root);
  const folds = group('Clementine • facial folds', root);
  const owned = [];

  const skullGeometry = loft([
    [-0.112, 0.053, 0.065, 0, 0.008],
    [-0.098, 0.087, 0.084, 0, 0.014],
    [-0.077, 0.109, 0.102, 0, 0.017],
    [-0.046, 0.124, 0.115, 0, 0.011],
    [-0.014, 0.131, 0.119, 0, 0.004],
    [0.02, 0.132, 0.121, 0, -0.004],
    [0.049, 0.127, 0.126, 0, -0.009],
    [0.079, 0.117, 0.125, 0, -0.014],
    [0.105, 0.104, 0.113, 0, -0.018],
    [0.129, 0.082, 0.092, 0, -0.023],
    [0.148, 0.052, 0.063, 0, -0.024],
    [0.156, 0.021, 0.026, 0, -0.023],
    [0.159, 0, 0, 0, -0.023]
  ], {
    radialSegments: 52,
    subdivisions: 3,
    power: 0.92,
    uvScale: [2.1, 1.4],
    name: 'Clementine • long bloodhound skull',
    deform(p, u, v, section) {
      const front = smooth(
        0.01, 0.86,
        (p.z - section.z) / Math.max(0.0001, section.rz)
      );

      const eye = Math.exp(
        -Math.pow((Math.abs(p.x) - 0.061) / 0.033, 2) -
        Math.pow((p.y - 0.042) / 0.024, 2)
      );

      const brow = Math.exp(
        -Math.pow((Math.abs(p.x) - 0.055) / 0.046, 2) -
        Math.pow((p.y - 0.081) / 0.024, 2)
      );

      const center = Math.exp(-Math.pow(p.x / 0.013, 2));
      const forehead = smooth(0.03, 0.11, p.y);

      p.z += front * (-eye * 0.013 + brow * 0.012);
      p.z -= center * forehead * front * 0.004;
      p.x += Math.sin(v * 4.7) * 0.0015;
    }
  });

  colorVertices(skullGeometry, (p, n, uv, index, color) => {
    const saddle = smooth(0.052, 0.143, p.y) *
      (1 - smooth(0.008, 0.112, p.z));

    const temple = smooth(0.072, 0.13, Math.abs(p.x));
    const muzzle = smooth(0.06, -0.076, p.y);
    const blaze = Math.exp(-Math.pow(
      (p.x + 0.005 * Math.sin(p.y * 19)) / 0.029, 2
    )) * smooth(-0.02, 0.1, p.z);

    return color.setRGB(
      1 - saddle * 0.45 - temple * 0.19 + blaze * 0.15,
      0.92 - saddle * 0.48 - temple * 0.22 + muzzle * 0.08 + blaze * 0.16,
      0.88 - saddle * 0.36 - temple * 0.17 + muzzle * 0.13 + blaze * 0.19
    );
  });

  const skullMaterial = materials.variant('fur', {
    label: 'Clementine • honey and liver facial coat',
    vertexColors: true,
    rim: 0.23
  });

  owned.push(skullMaterial);

  const skull = mesh(skullGeometry, skullMaterial, sculpture);

  for (const side of [-1, 1]) {
    form(
      sculpture, materials.get('furDark'),
      [0.046, 0.071, 0.066],
      [side * 0.092, 0.008, 0.041],
      {
        segments: 26, heightSegments: 18,
        taper: 0.08, rotation: [0, side * 0.19, side * 0.17],
        name: 'Bloodhound • temple marking'
      }
    );

    for (let j = 0; j < 3; j++) {
      const y = 0.019 - j * 0.015;
      const z = 0.111 - j * 0.006;

      const path = [
        [side * 0.032, y + 0.007, z + 0.003],
        [side * 0.054, y - 0.003, z + 0.005],
        [side * 0.077, y - 0.008, z - 0.004],
        [side * 0.099, y - 0.007, z - 0.021],
        [side * 0.116, y + 0.001, z - 0.047]
      ];

      strand(folds, materials.get(j === 0 ? 'furDark' : 'fur'), path,
        [0.0017, 0.0045, 0.0054, 0.0051, 0.0011], {
          sides: 7,
          segments: 18,
          name: 'Bloodhound • lower eye fold'
        }
      );

      strand(folds, materials.get('furDark'),
        path.map(p => [p[0], p[1] - 0.004, p[2] - 0.001]),
        [0.0003, 0.0012, 0.0015, 0.0011, 0.0002], {
          sides: 5, segments: 16,
          name: 'Bloodhound • recessed fold'
        }
      );
    }

    for (let j = 0; j < 3; j++) {
      const yy = 0.083 + j * 0.015;
      const zz = 0.109 - j * 0.012;

      strand(folds, materials.get(j === 1 ? 'furDark' : 'fur'), [
        [side * 0.005, yy, zz],
        [side * 0.022, yy + 0.008, zz + 0.002],
        [side * 0.049, yy + 0.011, zz - 0.008],
        [side * 0.076, yy + 0.006, zz - 0.027],
        [side * 0.094, yy - 0.003, zz - 0.045]
      ], [0.001, 0.004, 0.005, 0.0038, 0.0004], {
        sides: 7, segments: 18,
        name: 'Bloodhound • forehead wrinkle'
      });
    }

    strand(folds, materials.get('furDark'), [
      [side * 0.088, 0.007, 0.087],
      [side * 0.106, -0.021, 0.088],
      [side * 0.116, -0.049, 0.075],
      [side * 0.105, -0.084, 0.052],
      [side * 0.086, -0.103, 0.029]
    ], [0.002, 0.007, 0.009, 0.007, 0.0015], {
      segments: 22, sides: 8, name: 'Bloodhound • cheek fold'
    });
  }

  const muzzle = buildMuzzle(root, materials, rng.fork('muzzle'));
  const eyes = [-1, 1].map(side => createDogEye(side, root, materials));
  const ears = [-1, 1].map(side => makeEar(side, root, materials, owned));

  eyes.left = eyes[0];
  eyes.right = eyes[1];
  ears.left = ears[0];
  ears.right = ears[1];

  const mouthAnchor = anchor(
    root, 'Clementine • cable bite', [0, -0.076, 0.222]
  );

  const noseAnchor = anchor(
    root, 'Clementine • nose tip', [0, -0.008, 0.264]
  );

  const focusAnchor = anchor(
    root, 'Clementine • eye line', [0, 0.041, 0.116]
  );

  mergeStatic(folds, { disposeOriginals: true });

  let disposed = false;
  let detail = 2;

  function update(pose, dt) {
    const jaw = saturate(pose.jawOpen ?? 0);
    const time = pose.time ?? 0;

    muzzle.jaw.rotation.x = jaw * 0.57;
    muzzle.jaw.position.y = -0.06 - jaw * 0.007;
    muzzle.tongue.visible = jaw > 0.09;
    muzzle.tongue.scale.z = 0.84 + jaw * 0.24;

    const sniff = Math.sin(time * 12.6) * pose.attention * 0.0012;

    muzzle.noseRoot.position.y = -0.009 + sniff;
    muzzle.noseRoot.scale.x = 1 + sniff * 4.2;

    mouthAnchor.position.y = -0.076 - jaw * 0.035;
    mouthAnchor.position.z = 0.222 - jaw * 0.014;

    for (const eye of eyes) eye.update(pose);
    for (const ear of ears) ear.update(pose, dt);
  }

  function setDetail(level) {
    detail = clamp(Math.round(level), 0, 2);
    folds.visible = detail > 0;

    for (const ear of ears) {
      ear.mesh.castShadow = detail > 0;
    }
  }

  function reset() {
    for (const ear of ears) ear.dynamics.reset();

    const pose = sampleDogPose('sleep', 0);
    pose.headHeight = 0.169;
    pose.snap = true;
    update(pose, 0);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeTree(root);
    for (const material of owned) material.dispose();
  }

  reset();

  return {
    root, skull, sculpture, folds, muzzle,
    nose: muzzle.noseRoot,
    jaw: muzzle.jaw,
    eyes, ears, mouthAnchor, noseAnchor, focusAnchor,
    update, reset, setDetail, dispose,
    get detail() { return detail; }
  };
}

function makeSpineSkin(materials) {
  // Sections are ordered from rump to chest. Rotating the loft puts the
  // animal's spine along Z while preserving its elliptical cross-sections.
  const geometry = loft([
    [-0.421, 0.018, 0.027, 0, 0.013],
    [-0.407, 0.071, 0.079, 0, 0.005],
    [-0.378, 0.117, 0.121, 0, -0.006],
    [-0.333, 0.15, 0.146, 0, -0.012],
    [-0.277, 0.174, 0.158, 0, -0.008],
    [-0.211, 0.181, 0.158, 0, -0.003],
    [-0.141, 0.175, 0.148, 0, 0.002],
    [-0.073, 0.163, 0.144, 0, 0.006],
    [0.003, 0.166, 0.153, 0, 0.002],
    [0.079, 0.179, 0.166, 0, -0.005],
    [0.151, 0.192, 0.178, 0, -0.009],
    [0.207, 0.19, 0.182, 0, -0.013],
    [0.253, 0.174, 0.177, 0, -0.018],
    [0.292, 0.15, 0.158, 0, -0.022],
    [0.323, 0.113, 0.126, 0, -0.028],
    [0.345, 0.072, 0.092, 0, -0.033],
    [0.358, 0.028, 0.052, 0, -0.035],
    [0.361, 0.001, 0.002, 0, -0.036]
  ], {
    radialSegments: 48,
    subdivisions: 3,
    uvScale: [3.2, 2.3],
    name: 'Clementine • continuous flexible spine',
    deform(p, u, v) {
      const a = u * TAU;
      const shoulder = Math.exp(-Math.pow((p.y - 0.19) / 0.12, 2));
      const haunch = Math.exp(-Math.pow((p.y + 0.27) / 0.1, 2));

      p.x += Math.cos(a) * (
        Math.sin(a * 4 + v * 7) * 0.002 +
        shoulder * Math.cos(a * 2) * 0.0045 +
        haunch * Math.sin(a * 3) * 0.003
      );

      p.z += Math.sin(a * 5 - v * 9) * 0.0023;
    }
  });

  geometry.rotateX(Math.PI / 2);

  colorVertices(geometry, (p, n, uv, i, color) => {
    const b = p.z;
    const line = 0.001 +
      0.029 * Math.sin(b * 9.8 + 0.8) +
      0.008 * Math.sin(b * 28 + p.x * 11);

    const saddle = smooth(line - 0.052, line + 0.035, p.y) *
      (1 - smooth(0.111, 0.31, b));

    const belly = smooth(-0.056, -0.157, p.y);
    const chest = smooth(0.17, 0.34, b) * smooth(0.058, -0.129, p.y);
    const spine = Math.exp(-Math.pow(p.x / 0.071, 2));

    return color.setRGB(
      1 - saddle * (0.73 + spine * 0.07) + belly * 0.22 + chest * 0.12,
      0.97 - saddle * (0.73 + spine * 0.04) + belly * 0.33 + chest * 0.21,
      0.94 - saddle * 0.58 + belly * 0.4 + chest * 0.31
    );
  });

  const material = materials.variant('fur', {
    label: 'Clementine • dark saddle and honey coat',
    vertexColors: true,
    rim: 0.25
  });

  const position = geometry.getAttribute('position');
  const rest = position.array.slice();

  position.setUsage(THREE.DynamicDrawUsage);
  geometry.getAttribute('normal').setUsage(THREE.DynamicDrawUsage);

  geometry.boundingSphere = new THREE.Sphere(
    new V3(0, 0.25, 0), 0.77
  );

  function update(pose) {
    const bend = pose.bodyYaw * 0.17 +
      pose.wag * 0.035 +
      pose.bank * 0.036;

    const stride = pose.stride;
    const breath = pose.breathing;

    for (let i = 0; i < position.count; i++) {
      const k = i * 3;
      const x = rest[k];
      const y = rest[k + 1];
      const z = rest[k + 2];

      const f = smooth(-0.31, 0.24, z);
      const h = lerp(pose.hipHeight, pose.chestHeight, f);
      const center = Math.sin(f * Math.PI);
      const ribs = 0.47 + f * 0.53;
      const stretch = stride * Math.sin(pose.gallop * 2) * 0.016;

      const yy = y * (1 + breath * 0.021 * ribs) +
        h + center * (
          stride * Math.sin(pose.gallop * 2 + 0.63) * 0.018 -
          pose.standing * 0.014
        );

      position.setXYZ(
        i,
        x * (1 + breath * ribs * 0.019) + bend * center,
        Math.max(0.009, yy),
        z * (1 + stretch)
      );
    }

    position.needsUpdate = true;
    geometry.computeVertexNormals();
  }

  return { geometry, material, update };
}

function buildPaw(side, front, parent, materials, rng) {
  const root = dynamic(
    `Clementine • ${front ? 'front' : 'hind'} ${side < 0 ? 'left' : 'right'} paw`,
    parent
  );

  const coat = group('Paw • coat', root);
  const details = group('Paw • toes and claws', root);

  const scale = front ? 1 : 0.94;

  form(
    coat, materials.get('furLight'),
    [0.063 * scale, 0.043 * scale, 0.086 * scale],
    [0, 0.04, 0.013],
    {
      segments: 25, heightSegments: 15,
      power: 0.87, taper: -0.11,
      name: 'Bloodhound • broad paw'
    }
  );

  form(
    coat, materials.get('fur'),
    [0.051 * scale, 0.05 * scale, 0.057 * scale],
    [0, 0.057, -0.017],
    {
      segments: 22, heightSegments: 14,
      rotation: [0.18, 0, 0],
      name: 'Paw • wrist coat'
    }
  );

  const toes = [];

  for (let i = 0; i < 4; i++) {
    const s = (i - 1.5) / 1.5;
    const x = s * 0.044 * scale;
    const forward = 0.073 + (1 - s * s) * 0.017;

    const toe = form(
      details,
      materials.get(i === 0 && !front ? 'fur' : 'furSilver'),
      [0.0192 * scale, 0.025 * scale, 0.034 * scale],
      [x, 0.026, forward * scale],
      {
        segments: 16, heightSegments: 10,
        rotation: [0.13, s * 0.14, 0],
        taper: -0.14,
        name: 'Paw • individual toe'
      }
    );

    toes.push(toe);

    const tipZ = forward * scale + 0.029;

    strand(details, materials.get('dogNose'), [
      [x, 0.026, tipZ - 0.009],
      [x + s * 0.001, 0.023, tipZ],
      [x + s * 0.002, 0.016, tipZ + 0.006],
      [x + s * 0.002, 0.011, tipZ + 0.0065]
    ], [0.0037, 0.0033, 0.0022, 0.00019], {
      sides: 6, segments: 8, name: 'Paw • worn claw'
    });

    if (i < 3) {
      strand(details, materials.get('furDark'), [
        [x + 0.014, 0.044, 0.052],
        [x + 0.014, 0.044, 0.073],
        [x + 0.014, 0.032, 0.095]
      ], [0.0003, 0.00105, 0.00021], {
        segments: 7, sides: 4, name: 'Paw • toe crease'
      });
    }
  }

  form(
    details, materials.get('dogLip'),
    [0.039, 0.006, 0.043],
    [0, 0.006, 0.005],
    {
      segments: 17, heightSegments: 9, power: 0.79,
      name: 'Paw • central pad'
    }
  );

  for (let i = 0; i < 9; i++) {
    const x = rng.range(-0.044, 0.044);
    const y = rng.range(0.043, 0.061);
    const z = rng.range(0.035, 0.078);

    strand(details, materials.get('furSilver'), [
      [x, y, z],
      [x + rng.signed() * 0.002, y - 0.001, z + 0.008],
      [x + rng.signed() * 0.003, y - 0.004, z + 0.013]
    ], [0.00048, 0.00061, 0.00004], {
      segments: 5, sides: 3, name: 'Paw • silver guard hair'
    });
  }

  mergeStatic(coat, { disposeOriginals: true });
  mergeStatic(details, { disposeOriginals: true });

  const contact = anchor(root, 'Paw • contact', [0, 0, 0.038]);

  return {
    root, coat, details, toes, contact, side, front,
    setDetail(level) { details.visible = level >= 1; }
  };
}

function limbGeometry(front, upper) {
  const radius = front
    ? upper ? 0.065 : 0.043
    : upper ? 0.087 : 0.048;

  const profile = [
    [-0.021, radius * 0.63, radius * 0.66, 0, 0],
    [0, radius, radius * 1.07, 0, 0],
    [0.035, radius * 1.05, radius * 1.12, 0, 0],
    [0.082, radius * 0.96, radius, 0, 0],
    [0.127, radius * 0.83, radius * 0.86, 0, 0],
    [0.168, radius * 0.72, radius * 0.78, 0, 0],
    [0.196, radius * 0.73, radius * 0.74, 0, 0],
    [0.211, radius * 0.58, radius * 0.59, 0, 0]
  ];

  return loft(profile, {
    radialSegments: 23,
    subdivisions: 2,
    power: 0.9,
    name: upper ? 'Bloodhound • muscular upper leg' : 'Bloodhound • pastern',
    deform(p, u, v) {
      p.z += Math.sin(v * Math.PI) * (upper ? 0.009 : 0.004);
    }
  });
}

function buildLeg(side, front, parent, materials, rng) {
  const root = dynamic('Clementine • articulated leg', parent);
  const upper = dynamic('Leg • upper', root);
  const lower = dynamic('Leg • lower', root);
  const joint = dynamic('Leg • elbow or hock', root);

  mesh(limbGeometry(front, true), materials.get('fur'), upper);
  mesh(limbGeometry(front, false), materials.get('furLight'), lower);

  form(
    joint,
    materials.get(front ? 'fur' : 'furDark'),
    front ? [0.046, 0.045, 0.052] : [0.055, 0.054, 0.057],
    [0, 0, 0],
    {
      segments: 19, heightSegments: 12,
      name: front ? 'Bloodhound • elbow' : 'Bloodhound • hock'
    }
  );

  const paw = buildPaw(side, front, root, materials, rng);

  const start = new V3();
  const bend = new V3();
  const end = new V3();
  const d = new V3();

  function segment(object, a, b) {
    d.subVectors(b, a);

    const length = Math.max(0.001, d.length());
    d.multiplyScalar(1 / length);

    object.position.copy(a);
    object.quaternion.setFromUnitVectors(Y_AXIS, d);
    object.scale.y = length / 0.196;
  }

  function update(pose) {
    const standing = pose.standing;
    const gait = pose.gallop + (side < 0 ? Math.PI : 0) +
      (front ? 0 : 2.52);

    const swing = Math.sin(gait);
    const lift = Math.max(0, Math.cos(gait));
    const stride = pose.stride;
    const air = pose.airborne;

    const footZ = front
      ? lerp(0.424, 0.235, standing)
      : lerp(-0.09, -0.237, standing);

    const shoulderZ = front ? 0.196 : -0.246;
    const h = front ? pose.chestHeight : pose.hipHeight;

    start.set(
      side * (front ? 0.121 : 0.127),
      h + (front ? 0.027 : 0.017),
      shoulderZ
    );

    const footLift = stride * (lift * 0.109 + air * 0.071) +
      (front && side < 0 ? pose.dream * 0.021 : 0);

    paw.root.position.set(
      side * lerp(front ? 0.13 : 0.17, front ? 0.124 : 0.131, standing),
      0.002 + footLift,
      footZ + stride * swing * 0.171 +
        (front ? air * 0.087 : -air * 0.066)
    );

    paw.root.rotation.set(
      -stride * lift * 0.37 +
        air * (front ? -0.24 : 0.42) -
        (front && side < 0 ? pose.dream * 0.19 : 0),
      side * (front ? 0.095 : -0.14) +
        (1 - standing) * side * (front ? 0.03 : 0.59),
      side * (0.04 + pose.dream * 0.048),
      'YXZ'
    );

    end.copy(paw.root.position);
    end.y += 0.069;
    end.z -= 0.024;

    bend.copy(start).lerp(end, front ? 0.51 : 0.56);

    bend.z += front
      ? lerp(-0.122, -0.036, standing) - stride * lift * 0.058
      : lerp(0.112, 0.068, standing) + stride * lift * 0.051;

    bend.x += side * (1 - standing) * (front ? 0.019 : 0.041);
    bend.y += (front ? -0.028 : 0.008) * (1 - standing);

    bend.y = Math.max(0.061, bend.y);

    joint.position.copy(bend);
    segment(upper, start, bend);
    segment(lower, bend, end);
  }

  return { root, side, front, upper, lower, joint, paw, start, bend, end, update };
}

function buildTail(parent, materials) {
  const root = dynamic('Clementine • tail', parent);

  const rows = 26;
  const sides = 9;
  const columns = sides + 1;
  const count = (rows + 1) * columns;

  const geometry = new THREE.BufferGeometry();

  const position = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  ).setUsage(THREE.DynamicDrawUsage);

  const uv = new THREE.BufferAttribute(
    new Float32Array(count * 2), 2
  );

  const color = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  );

  const indices = [];

  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= sides; j++) {
      const k = i * columns + j;
      const t = i / rows;
      const tip = smooth(0.76, 0.92, t);
      const bottom = Math.max(0, -Math.sin(j / sides * TAU));

      uv.setXY(k, j / sides, t * 2);

      color.setXYZ(
        k,
        lerp(0.47 + bottom * 0.31, 1.26, tip),
        lerp(0.31 + bottom * 0.26, 1.54, tip),
        lerp(0.3 + bottom * 0.16, 1.87, tip)
      );

      if (i < rows && j < sides) {
        const b = k + 1;
        const c = k + columns;
        const d = c + 1;

        indices.push(k, b, c, b, d, c);
      }
    }
  }

  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('color', color);
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new V3(), 0.67);

  const material = materials.variant('fur', {
    label: 'Clementine • white-tipped tail',
    vertexColors: true,
    side: THREE.DoubleSide,
    rim: 0.22
  });

  const skin = mesh(geometry, material, root);
  const tip = anchor(root, 'Clementine • tail tip', [0, 0, -0.43]);

  const centers = Array.from({ length: rows + 1 }, () => new V3());
  const tangent = new V3();
  const normal = new V3();
  const binormal = new V3();
  const p = new V3();

  function update(pose) {
    root.position.set(0, pose.hipHeight + 0.066, -0.333);
    centers[0].set(0, 0, 0);

    for (let i = 1; i <= rows; i++) {
      const t = i / rows;

      const curl = (1 - pose.standing) * smooth(0.05, 1, t) * 2.54;
      const wag = pose.wag * (0.35 + t * 0.79);
      const yaw = curl + wag;

      const pitch = pose.tailLift * (1 - t * 0.52) -
        (1 - pose.standing) * Math.sin(t * Math.PI) * 0.48 +
        pose.stride * Math.sin(pose.gallop - t * 3) * 0.062;

      tangent.set(
        Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.cos(yaw) * Math.cos(pitch)
      );

      centers[i].copy(centers[i - 1]).addScaledVector(tangent, 0.425 / rows);
      centers[i].y = Math.max(0.024 - root.position.y, centers[i].y);
    }

    normal.set(1, 0, 0);

    for (let i = 0; i <= rows; i++) {
      const t = i / rows;

      tangent.subVectors(
        centers[Math.min(rows, i + 1)],
        centers[Math.max(0, i - 1)]
      ).normalize();

      normal.addScaledVector(tangent, -normal.dot(tangent));

      if (normal.lengthSq() < 0.0001) normal.crossVectors(tangent, Y_AXIS);

      normal.normalize();
      binormal.crossVectors(tangent, normal).normalize();

      const radius = lerp(0.038, 0.012, Math.pow(t, 0.72)) *
        (1 - smooth(0.933, 1, t) * 0.993);

      for (let j = 0; j <= sides; j++) {
        const a = j / sides * TAU;

        p.copy(centers[i])
          .addScaledVector(normal, Math.cos(a) * radius)
          .addScaledVector(binormal, Math.sin(a) * radius * 0.91);

        position.setXYZ(i * columns + j, p.x, p.y, p.z);
      }
    }

    position.needsUpdate = true;
    geometry.computeVertexNormals();
    tip.position.copy(centers[rows]);
  }

  return { root, skin, material, tip, update };
}

export function buildHoundBody(materials, seed = DEFAULT_SEED) {
  const rng = createRandom(seed);
  const root = dynamic('Clementine • body');
  const spine = makeSpineSkin(materials);
  const body = mesh(spine.geometry, spine.material, root);

  const shoulders = dynamic('Clementine • shoulders', root);
  const hips = dynamic('Clementine • hips', root);
  const tail = buildTail(root, materials);

  const legs = [];

  for (const front of [true, false]) {
    for (const side of [-1, 1]) {
      legs.push(buildLeg(
        side, front, root, materials,
        rng.fork(`${front ? 'front' : 'hind'}:${side}`)
      ));
    }
  }

  const paws = legs.map(leg => leg.paw);

  paws.frontLeft = paws[0];
  paws.frontRight = paws[1];
  paws.hindLeft = paws[2];
  paws.hindRight = paws[3];

  const neck = dynamic('Clementine • flexible neck', root);

  const neckGeometry = loft([
    [-0.056, 0.083, 0.087, 0, 0],
    [-0.032, 0.116, 0.123, 0, 0],
    [0, 0.137, 0.139, 0, 0],
    [0.056, 0.14, 0.144, 0, 0],
    [0.112, 0.132, 0.137, 0, 0],
    [0.161, 0.124, 0.128, 0, 0],
    [0.213, 0.113, 0.119, 0, 0],
    [0.246, 0.105, 0.106, 0, 0],
    [0.264, 0.083, 0.089, 0, 0]
  ], {
    radialSegments: 36,
    subdivisions: 3,
    uvScale: [2.4, 1.8],
    name: 'Bloodhound • loose neck skin',
    deform(p, u, v) {
      const a = u * TAU;
      const fold = Math.sin(v * 23 + Math.sin(a) * 1.7) * 0.004;

      p.x += Math.cos(a) * fold;
      p.z += Math.sin(a) * fold;
    }
  });

  mesh(neckGeometry, materials.get('fur'), neck);

  const dewlap = group('Clementine • dewlap', neck);

  for (let i = 0; i < 3; i++) {
    const y = 0.049 + i * 0.038;
    const r = 0.132 - i * 0.006;

    const path = [];

    for (let j = 0; j <= 12; j++) {
      const a = lerp(0.23, Math.PI - 0.23, j / 12);

      path.push([
        Math.cos(a) * r,
        y - 0.018 * Math.sin(a),
        Math.sin(a) * r + 0.007
      ]);
    }

    strand(dewlap, materials.get(i === 1 ? 'furLight' : 'fur'), path,
      t => 0.002 + Math.sin(t * Math.PI) * 0.009, {
        segments: 25, sides: 8, name: 'Bloodhound • loose throat fold'
      }
    );
  }

  mergeStatic(dewlap, { disposeOriginals: true });

  const chestPoint = new V3();
  const neckDirection = new V3();
  const neckEnd = new V3();

  let disposed = false;

  function update(pose, headPosition) {
    spine.update(pose);

    shoulders.position.set(0, pose.chestHeight, 0.198);
    hips.position.set(0, pose.hipHeight, -0.244);

    for (const leg of legs) leg.update(pose);
    tail.update(pose);

    chestPoint.set(
      0, pose.chestHeight + 0.039,
      0.194
    );

    neckEnd.copy(headPosition);
    neckEnd.z -= 0.034;
    neckEnd.y -= 0.016;

    neckDirection.subVectors(neckEnd, chestPoint);

    const length = Math.max(0.01, neckDirection.length());
    neckDirection.multiplyScalar(1 / length);

    neck.position.copy(chestPoint);
    neck.quaternion.setFromUnitVectors(Y_AXIS, neckDirection);
    neck.scale.y = Math.max(0.39, length / 0.224);
  }

  function setDetail(level) {
    dewlap.visible = level >= 1;

    for (const paw of paws) paw.setDetail(level);
    tail.skin.castShadow = level >= 1;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeTree(root);
    spine.material.dispose();
    tail.material.dispose();
  }

  const resting = sampleDogPose('sleep', 0);
  update(resting, new V3(0, 0.172, 0.365));

  return {
    root, body, spine, shoulders, hips, neck,
    dewlap, legs, paws, tail,
    update, setDetail, dispose
  };
}

function buildCollar(parent, materials) {
  const root = dynamic('Clementine • old leather collar', parent);
  const band = group('Collar • rolled leather and fittings', root);

  const leather = loft([
    [-0.024, 0.133, 0.137, 0, 0],
    [-0.021, 0.139, 0.143, 0, 0],
    [-0.016, 0.141, 0.145, 0, 0],
    [0.016, 0.141, 0.145, 0, 0],
    [0.021, 0.139, 0.143, 0, 0],
    [0.024, 0.133, 0.137, 0, 0]
  ], {
    radialSegments: 48,
    subdivisions: 2,
    caps: false,
    uvScale: [2.5, 0.54],
    name: 'Clementine • broad saddle leather collar'
  });

  mesh(leather, materials.get('leatherDark'), band);

  for (const sign of [-1, 1]) {
    const points = [];

    for (let i = 0; i < 48; i++) {
      const a = i / 48 * TAU;

      points.push([
        0.141 * Math.cos(a), sign * 0.0167, 0.145 * Math.sin(a)
      ]);
    }

    seam(points, {
      closed: true, radius: 0.00063,
      stitchLength: 0.0065, gap: 0.004,
      radialSegments: 4, segments: 48
    }, materials.get('thread'), band);
  }

  for (let i = 0; i < 11; i++) {
    const a = i / 11 * TAU + 0.11;

    const rivet = form(
      band, materials.get('brass'),
      [0.0053, 0.0053, 0.0028],
      [Math.cos(a) * 0.141, 0, Math.sin(a) * 0.145],
      { segments: 13, heightSegments: 8, name: 'Collar • brass stud' }
    );

    rivet.rotation.y = Math.PI / 2 - a;
    rivet.castShadow = false;
  }

  const buckle = group('Collar • buckle', band);
  buckle.position.set(-0.119, 0, 0.081);
  buckle.rotation.y = -0.98;

  strand(buckle, materials.get('brass'), [
    [-0.029, -0.023, 0],
    [0.029, -0.023, 0],
    [0.032, -0.018, 0],
    [0.032, 0.018, 0],
    [0.027, 0.023, 0],
    [-0.027, 0.023, 0],
    [-0.032, 0.017, 0],
    [-0.032, -0.017, 0]
  ], 0.0031, {
    closed: true, segments: 28, sides: 7,
    name: 'Collar • rolled brass buckle'
  });

  strand(buckle, materials.get('gold'), [
    [-0.027, 0, 0.001],
    [0.022, 0, 0.002],
    [0.031, 0, 0]
  ], 0.0022, { segments: 6, sides: 6 });

  mergeStatic(band, { disposeOriginals: true });

  const collarAnchor = anchor(root, 'Clementine • collar ring', [
    0.018, -0.006, 0.147
  ]);

  const tag = dynamic('Clementine • identification tag', collarAnchor);
  const work = group('Tag • brass handwork', tag);

  place(work, ellipticalRing(0.011, 0.013, 0.0023, {
    segments: 24, sides: 6
  }), materials.get('brass'), [0, -0.009, 0]);

  const shape = [
    [0, 0.006], [0.019, 0.001], [0.027, -0.013],
    [0.024, -0.032], [0.013, -0.046],
    [0, -0.052], [-0.013, -0.046],
    [-0.024, -0.032], [-0.027, -0.013], [-0.019, 0.001]
  ];

  place(work, shell(shape, 0.0041, {
    bevel: 0.0012,
    rounded: 0.003,
    bevelSegments: 3,
    name: 'Clementine • battered brass tag'
  }), materials.get('brass'), [0, -0.021, 0.001]);

  const letter = [];

  for (let i = 0; i <= 19; i++) {
    const a = lerp(0.61, TAU - 0.61, i / 19);

    letter.push([
      Math.cos(a) * 0.012,
      -0.044 + Math.sin(a) * 0.014,
      0.0036
    ]);
  }

  strand(work, materials.get('brassDark'), letter, 0.00165, {
    segments: 25, sides: 6, name: 'Clementine • engraved C'
  });

  mergeStatic(work, { disposeOriginals: true });

  return { root, band, collarAnchor, tag, work };
}

export function buildClementine(materials, options = {}) {
  if (!materials?.get) {
    throw new TypeError('buildClementine requires the material library.');
  }

  const seed = options.seed ?? DEFAULT_SEED;
  const rng = createRandom(seed);

  const root = dynamic('Clementine • senior bloodhound');
  const spineRoot = dynamic('Clementine • balance and gait', root);

  const body = buildHoundBody(materials, rng.fork('coat').seed);
  const head = buildHoundHead(materials, rng.fork('head').seed);

  spineRoot.add(body.root);
  spineRoot.add(head.root);

  const collar = buildCollar(spineRoot, materials);

  const mouthAnchor = head.mouthAnchor;
  const collarAnchor = collar.collarAnchor;

  const focus = anchor(spineRoot, 'Clementine • composition center', [
    0, 0.215, 0.069
  ]);

  const anchors = {
    root, focus,
    dog: focus,
    dogFocus: focus,
    head: head.root,
    face: head.focusAnchor,
    nose: head.noseAnchor,
    mouth: mouthAnchor,
    bite: mouthAnchor,
    collar: collarAnchor,
    tag: collar.tag,
    tail: body.tail.tip,
    shoulders: body.shoulders,
    hips: body.hips
  };

  const skeleton = {
    root,
    spine: spineRoot,
    shoulders: body.shoulders,
    hips: body.hips,
    neck: body.neck,
    head: head.root,
    jaw: head.jaw,
    ears: head.ears,
    legs: body.legs,
    paws: body.paws,
    tail: body.tail,
    collar: collar.root
  };

  const channels = {
    wake: createSpring(),
    standing: createSpring(),
    lift: createSpring(),
    pitch: createSpring(),
    yaw: createSpring(),
    roll: createSpring(),
    jaw: createSpring(),
    tag: createSpring(),
    tagSide: createSpring(),
    headY: createSpring(0.17),
    headZ: createSpring(0.369)
  };

  const headPosition = new V3();
  const collarDirection = new V3();
  const chest = new V3();
  const targetLocal = new V3();

  let time = 0;
  let barkTime = -100;
  let barkStrength = 1;
  let initialized = false;
  let disposed = false;
  let detail = 2;
  let currentPose = sampleDogPose('sleep', 0);

  function bark(at = time, size = 1) {
    if (at && typeof at === 'object') {
      size = at.size ?? at.strength ?? at.velocity ?? 1;
      at = at.simulationTime ?? at.time ?? time;
    }

    barkTime = number(at, time);
    barkStrength = clamp(size, 0.1, 1.6);
    channels.jaw.velocity += 4.1 * barkStrength;
    channels.pitch.velocity -= 0.74 * barkStrength;
    channels.tag.velocity += 0.88 * barkStrength;
  }

  function update(state = {}, frame = {}) {
    if (disposed) return;

    if (typeof state === 'string') state = { action: state };

    const dt = clamp(
      typeof frame === 'number' ? frame :
        frame.simulationDelta ?? frame.delta ??
        frame.dt ?? frame.frameDelta ?? 1 / 60,
      0, 0.125
    );

    const nextTime = state.time ?? state.simulationTime ??
      frame.simulationTime ?? frame.time ?? time + dt;

    if (nextTime < time - 0.001) reset(false);
    time = nextTime;

    const pose = sampleDogPose(state, time);
    const snap = !initialized || state.snap || dt === 0;
    const age = time - barkTime;

    const barking = age >= 0 && age < 0.43
      ? smooth(0, 0.038, age) *
        (1 - smooth(0.12, 0.4, age)) * barkStrength
      : 0;

    pose.bark = Math.max(pose.bark, barking);
    pose.snap = snap;

    const target = state.lookAt ?? state.targetWorld;

    if (target) {
      if (target.isObject3D) target.getWorldPosition(targetLocal);
      else if (target.isVector3) targetLocal.copy(target);
      else if (Array.isArray(target)) targetLocal.fromArray(target);
      else targetLocal.set(target.x ?? 0, target.y ?? 0, target.z ?? 0);

      spineRoot.worldToLocal(targetLocal);
      targetLocal.sub(head.root.position);

      const horizontal = Math.hypot(targetLocal.x, targetLocal.z);

      pose.gazeX = clamp(
        Math.atan2(targetLocal.x, Math.max(0.05, targetLocal.z)) / 0.96,
        -1, 1
      );

      pose.gazeY = clamp(
        Math.atan2(targetLocal.y, Math.max(0.05, horizontal)) / 0.75,
        -1, 1
      );

      pose.headYaw = pose.gazeX * 0.54;
      pose.headPitch = -pose.gazeY * 0.37;
    }

    const previousStand = pose.standing;
    const previousWake = pose.wake;

    pose.wake = saturate(settle(
      channels.wake, pose.wake, 2.7, 0.87, dt, snap
    ));

    pose.standing = saturate(settle(
      channels.standing, pose.standing, 2.6, 0.83, dt, snap
    ));

    pose.headLift = saturate(settle(
      channels.lift, pose.headLift, 2.9, 0.77, dt, snap
    ));

    const standDelta = pose.standing - previousStand;

    pose.chestHeight += standDelta * 0.181;
    pose.hipHeight += standDelta * 0.164;
    pose.bodyHeight += standDelta * 0.174;

    if (state.eyeOpen == null) {
      pose.eyeOpen = saturate(
        pose.eyeOpen + (pose.wake - previousWake) * 0.94
      );
    }

    pose.jawOpen = saturate(settle(
      channels.jaw,
      Math.max(pose.jawOpen, pose.bark),
      6.4, 0.72, dt, snap
    ));

    const desiredY = lerp(
      0.169 + pose.breathing * 0.003,
      pose.chestHeight + 0.188,
      pose.headLift
    ) + pose.bark * 0.025 -
      pose.landing * 0.034 +
      pose.stride * Math.sin(pose.gallop * 2 + 0.83) * 0.019;

    const desiredZ = lerp(0.367, 0.338, pose.headLift) +
      pose.stride * 0.048 +
      pose.bark * 0.014;

    pose.headHeight = settle(
      channels.headY, desiredY, 3.8, 0.76, dt, snap
    );

    headPosition.set(
      -0.014 * (1 - pose.wake) + pose.gazeX * 0.017,
      pose.headHeight,
      settle(channels.headZ, desiredZ, 3.6, 0.82, dt, snap)
    );

    spineRoot.rotation.set(
      -pose.airborne * 0.065 +
        pose.stride * Math.sin(pose.gallop * 2) * 0.029,
      pose.bodyYaw,
      -pose.bank * 0.31 +
        pose.stride * Math.sin(pose.gallop) * 0.032,
      'YXZ'
    );

    body.update(pose, headPosition);

    head.root.position.copy(headPosition);

    head.root.rotation.set(
      settle(
        channels.pitch,
        pose.headPitch - pose.bark * 0.18,
        3.75, 0.76, dt, snap
      ),
      settle(channels.yaw, pose.headYaw, 3.13, 0.8, dt, snap),
      settle(
        channels.roll,
        pose.headRoll + pose.bank * 0.11,
        3.05, 0.71, dt, snap
      ),
      'YXZ'
    );

    head.update(pose, dt);

    chest.set(0, pose.chestHeight + 0.039, 0.194);
    collar.root.position.copy(chest).lerp(headPosition, 0.59);
    collar.root.position.z -= 0.021;

    collarDirection.subVectors(headPosition, chest).normalize();

    collar.root.quaternion.setFromUnitVectors(
      Y_AXIS, collarDirection
    );

    // The tag swings independently, with a damped response to acceleration.
    collar.tag.rotation.x = settle(
      channels.tag,
      0.34 + pose.wind * 0.64 +
        pose.stride * Math.sin(pose.gallop * 2) * 0.42 +
        pose.bark * 0.18,
      3.25, 0.44, dt, snap
    );

    collar.tag.rotation.z = settle(
      channels.tagSide,
      -pose.bank * 0.61 +
        Math.sin(time * 3.07) * (0.037 + pose.stride * 0.23),
      2.37, 0.43, dt, snap
    );

    collar.tag.visible = pose.wake > 0.08 || pose.standing > 0.08;

    focus.position.set(
      0,
      lerp(pose.bodyHeight, pose.headHeight, 0.39),
      0.105
    );

    currentPose = pose;
    initialized = true;
    root.updateMatrixWorld(true);
  }

  function setDetail(level) {
    detail = clamp(Math.round(
      typeof level === 'object' ? level.level ?? 2 : level
    ), 0, 2);

    head.setDetail(detail);
    body.setDetail(detail);
    collar.work.visible = detail >= 1;
  }

  function reset(apply = true) {
    time = 0;
    barkTime = -100;
    barkStrength = 1;
    initialized = false;

    for (const channel of Object.values(channels)) {
      channel.value = 0;
      channel.velocity = 0;
    }

    spineRoot.rotation.set(0, 0, 0);
    head.reset();

    if (apply) {
      update({ action: 'sleep', time: 0, snap: true }, {
        simulationTime: 0,
        simulationDelta: 0
      });
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    head.dispose();
    body.dispose();
    disposeTree(root);
  }

  function getMouthPoint(out = new V3()) {
    return mouthAnchor.getWorldPosition(out);
  }

  setDetail(options.detail ?? options.quality?.level ?? 2);
  reset();

  return {
    root,
    skeleton,
    body,
    head,
    collar,
    mouthAnchor,
    collarAnchor,
    paws: body.paws,
    ears: head.ears,
    tail: body.tail,
    anchors,
    update,
    bark,
    getMouthPoint,
    setDetail,
    reset,
    dispose,

    getFocusPoint(out = new V3()) {
      return focus.getWorldPosition(out);
    },

    getNosePoint(out = new V3()) {
      return head.noseAnchor.getWorldPosition(out);
    },

    getCollarPoint(out = new V3()) {
      return collarAnchor.getWorldPosition(out);
    },

    get pose() { return currentPose; },
    get detail() { return detail; },
    get time() { return time; },
    get sleeping() { return currentPose.sleeping; }
  };
}