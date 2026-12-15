import * as THREE from 'three';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, dampAngle, pulse, spring, createRandom, hash32
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, lathe, shell,
  sculpt, ellipticalRing, seam, colorVertices, mergeStatic,
  cloneGeometryWithUVs
} from '../render/forms.js';

import { HERO, NOTES } from '../data/game.js';

import { buildHead } from './head.js';
import { buildBeard } from './beard.js';
import {
  buildBanjo, createBanjoPose, fretDistance
} from './banjo.js';

// Character frame:
//    root origin  : floor between the two chair runners
//    seat surface : Y = 0.535
//    hip pivot    : Y = 0.642
//    neck pivot   : Y = 1.309 at rest
//    crown        : Y ≈ 1.78
//    facing       : +Z
//
// Anatomical right is screen-left in a frontal portrait. The right hand
// picks; the left hand frets. The rocking chair supplies the parent motion.
// Neither the character nor the instrument applies vehicle translation.

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const M4 = THREE.Matrix4;

const X_AXIS = new V3(1, 0, 0);
const Y_AXIS = new V3(0, 1, 0);
const Z_AXIS = new V3(0, 0, 1);

const HIP_Y = 0.642;
const SEAT_Y = 0.535;
const NECK_Y = 0.667;
const SHOULDER_Y = 0.525;
const SHOULDER_X = 0.244;
const SHOULDER_Z = 0.007;
const UPPER_LENGTH = 0.348;
const FOREARM_LENGTH = 0.316;

const DEFAULT_BANJO_POSITION = new V3(-0.128, 0.294, 0.402);
const DEFAULT_BANJO_ROTATION = new THREE.Euler(
  -0.214, 0.154, 0.413, 'YXZ'
);

const RIGHT = -1;
const LEFT = 1;

function point(value, fallback = [0, 0, 0]) {
  if (value?.isVector3) return value.clone();
  if (Array.isArray(value)) return new V3().fromArray(value);

  return new V3(
    value?.x ?? fallback[0],
    value?.y ?? fallback[1],
    value?.z ?? fallback[2]
  );
}

function setPoint(target, value) {
  if (value?.isVector3) return target.copy(value);
  if (Array.isArray(value)) return target.fromArray(value);

  return target.set(value?.x ?? 0, value?.y ?? 0, value?.z ?? 0);
}

function mark(parent, name, position) {
  const object = group(name, parent);
  object.position.fromArray(position);
  object.userData.anchor = true;
  return object;
}

function dynamic(name, parent, position) {
  const object = group(name, parent);
  object.userData.dynamic = true;

  if (position) object.position.fromArray(position);
  return object;
}

function part(parent, geometry, material, position, rotation, name) {
  const object = attach(parent, mesh(geometry, material), position, rotation);
  if (name) object.name = name;
  return object;
}

function form(parent, material, name, radius, position, options = {}) {
  const geometry = sculpt({
    radius,
    widthSegments: options.segments ?? 24,
    heightSegments: options.heightSegments ?? 16,
    ...options,
    name
  });

  return part(
    parent, geometry, material,
    position, options.rotation, name
  );
}

function cord(parent, material, points, radii, options = {}) {
  const geometry = sweep(points, radii, {
    segments: Math.max(6, (points.length - 1) * 3),
    sides: 7,
    ...options
  });

  const object = mesh(geometry, material, parent);
  object.castShadow = options.castShadow ?? false;

  return object;
}

function stitch(parent, material, points, options = {}) {
  return seam(points, {
    radius: 0.00072,
    stitchLength: 0.0068,
    gap: 0.0044,
    radialSegments: 4,
    lift: 0.0003,
    normal: [0, 0, 1],
    ...options
  }, material, parent);
}

function buckle(parent, materials, position, width, height, angle = 0) {
  const root = group('Overall • brass slide buckle', parent);

  root.position.fromArray(position);
  root.rotation.z = angle;

  const x = width * 0.5;
  const y = height * 0.5;
  const r = Math.min(0.006, x * 0.3, y * 0.3);

  const outline = [
    [-x + r, -y, 0],
    [x - r, -y, 0],
    [x, -y + r, 0],
    [x, y - r, 0],
    [x - r, y, 0],
    [-x + r, y, 0],
    [-x, y - r, 0],
    [-x, -y + r, 0]
  ];

  cord(root, materials.get('brass'), outline, 0.0024, {
    closed: true,
    segments: 28,
    sides: 7,
    name: 'Buckle • rounded frame',
    castShadow: true
  });

  cord(root, materials.get('gold'), [
    [-x, 0, 0.0008],
    [x, 0, 0.0008]
  ], 0.0023, {
    segments: 2,
    sides: 7,
    name: 'Buckle • crossbar'
  });

  cord(root, materials.get('brassDark'), [
    [0, -0.001, 0.001],
    [0, y * 0.45, 0.003],
    [-0.003, y, 0.001]
  ], 0.00125, {
    segments: 7,
    sides: 6,
    name: 'Buckle • tongue'
  });

  return root;
}

function button(parent, materials, position, radius = 0.011, options = {}) {
  const buttonRoot = group(options.name ?? 'Riveted brass button', parent);
  buttonRoot.position.fromArray(position);

  if (options.rotation) buttonRoot.rotation.fromArray(options.rotation);

  const outer = form(
    buttonRoot,
    materials.get(options.material ?? 'brass'),
    'Button • domed face',
    [radius, radius, radius * 0.43],
    [0, 0, 0],
    {
      segments: 17,
      heightSegments: 10,
      power: 0.86
    }
  );

  outer.castShadow = false;

  const rim = ellipticalRing(
    radius * 0.76, radius * 0.76, radius * 0.089, {
      segments: 20,
      sides: 5,
      name: 'Button • rolled edge'
    }
  );

  part(
    buttonRoot, rim, materials.get('gold'),
    [0, 0, radius * 0.31]
  ).castShadow = false;

  if (options.holes !== false) {
    for (const side of [-1, 1]) {
      form(
        buttonRoot,
        materials.get('brassDark'),
        'Button • thread hole',
        [radius * 0.12, radius * 0.12, radius * 0.045],
        [side * radius * 0.22, 0, radius * 0.43],
        { segments: 9, heightSegments: 6 }
      ).castShadow = false;
    }
  }

  return buttonRoot;
}

function disposeGeometryTree(root) {
  const geometries = new Set();

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
  });

  for (const geometry of geometries) geometry.dispose();

  root.removeFromParent();
}

function setDirection(object, direction, reference = Z_AXIS) {
  const y = direction.clone();

  if (y.lengthSq() < 1e-12) return;

  y.normalize();

  const x = new V3().crossVectors(y, reference);

  if (x.lengthSq() < 1e-8) {
    x.crossVectors(y, X_AXIS);
  }

  if (x.lengthSq() < 1e-8) {
    x.crossVectors(y, Y_AXIS);
  }

  x.normalize();

  const z = new V3().crossVectors(x, y).normalize();

  object.quaternion.setFromRotationMatrix(
    new M4().makeBasis(x, y, z)
  );
}

function segmentFrame(out, direction, reference, work) {
  const { x, y, z, matrix } = work;

  y.copy(direction);

  if (y.lengthSq() < 1e-12) return out.identity();

  y.normalize();
  x.crossVectors(y, reference);

  if (x.lengthSq() < 1e-9) x.crossVectors(y, X_AXIS);
  if (x.lengthSq() < 1e-9) x.crossVectors(y, Y_AXIS);

  x.normalize();
  z.crossVectors(x, y).normalize();

  matrix.makeBasis(x, y, z);
  return out.setFromRotationMatrix(matrix);
}

function makeSegmentWork() {
  return {
    x: new V3(),
    y: new V3(),
    z: new V3(),
    matrix: new M4()
  };
}

function makeIKWork() {
  return {
    start: new V3(),
    end: new V3(),
    target: new V3(),
    pole: new V3(),
    direction: new V3(),
    projected: new V3(),
    elbow: new V3(),
    upperDirection: new V3(),
    lowerDirection: new V3(),
    normal: new V3(),
    reference: new V3(),
    upperQ: new Q(),
    lowerQ: new Q(),
    segment: makeSegmentWork()
  };
}

// Analytic two-link solve in the chain's parent frame. Upper and lower
// segment objects are siblings so their orientation and length can be
// interpolated independently without accumulating joint-space roll.
export function solveArm(chain, target, pole, weight = 1) {
  if (!chain || !target) return null;

  const work = chain._ikWork ??= makeIKWork();

  const upper = chain.upper ?? chain.upperArm;
  const lower = chain.lower ?? chain.forearm;
  const shoulder = chain.shoulder ?? chain.origin ?? upper?.position;

  const start = work.start;

  if (shoulder?.isObject3D) start.copy(shoulder.position);
  else setPoint(start, shoulder);

  setPoint(work.target, target);

  const end = work.end.copy(work.target);
  const direction = work.direction.subVectors(end, start);

  const rawDistance = direction.length();
  const a = Math.max(0.0001, chain.upperLength ?? chain.lengthA ?? UPPER_LENGTH);
  const b = Math.max(0.0001, chain.lowerLength ?? chain.lengthB ?? FOREARM_LENGTH);

  if (rawDistance < 1e-8) direction.set(0, -1, 0);
  else direction.multiplyScalar(1 / rawDistance);

  const minimum = Math.abs(a - b) + 0.0001;
  const maximum = a + b - 0.0001;

  const distance = clamp(rawDistance, minimum, maximum);
  end.copy(start).addScaledVector(direction, distance);

  const polePoint = work.pole;

  if (pole) setPoint(polePoint, pole);
  else if (chain.pole) setPoint(polePoint, chain.pole);
  else polePoint.copy(start).add(new V3(chain.side ?? 1, -1, 0));

  const projected = work.projected.subVectors(polePoint, start);

  projected.addScaledVector(direction, -projected.dot(direction));

  if (projected.lengthSq() < 1e-8) {
    projected.set(chain.side ?? 1, -0.8, 0);
    projected.addScaledVector(direction, -projected.dot(direction));
  }

  if (projected.lengthSq() < 1e-8) {
    projected.crossVectors(direction, Z_AXIS);
    if (projected.lengthSq() < 1e-8) {
      projected.crossVectors(direction, X_AXIS);
    }
  }

  projected.normalize();

  const along = (a * a - b * b + distance * distance) /
    (2 * distance);

  const away = Math.sqrt(Math.max(0, a * a - along * along));

  const elbow = work.elbow.copy(start)
    .addScaledVector(direction, along)
    .addScaledVector(projected, away);

  const upperDirection = work.upperDirection.subVectors(elbow, start);
  const lowerDirection = work.lowerDirection.subVectors(end, elbow);

  const normal = work.normal.crossVectors(
    upperDirection, lowerDirection
  );

  if (normal.lengthSq() < 1e-8) {
    normal.copy(chain.lastNormal ?? Z_AXIS);
  }

  normal.normalize();

  if (chain.lastNormal && normal.dot(chain.lastNormal) < 0) {
    normal.negate();
  }

  if (chain.lastNormal) chain.lastNormal.copy(normal);

  const reference = work.reference.copy(normal);

  if (reference.dot(Z_AXIS) < 0) reference.negate();

  reference.lerp(Z_AXIS, 0.54).normalize();

  segmentFrame(
    work.upperQ, upperDirection, reference, work.segment
  );

  segmentFrame(
    work.lowerQ, lowerDirection, reference, work.segment
  );

  const blend = saturate(weight);

  if (upper) {
    upper.position.lerp(start, blend);
    upper.quaternion.slerp(work.upperQ, blend);

    if (chain.scaleSegments !== false) {
      upper.scale.y = upperDirection.length() / a;
    }
  }

  if (lower) {
    lower.position.lerp(elbow, blend);
    lower.quaternion.slerp(work.lowerQ, blend);

    if (chain.scaleSegments !== false) {
      lower.scale.y = lowerDirection.length() / b;
    }
  }

  if (chain.elbow?.isObject3D) {
    chain.elbow.position.lerp(elbow, blend);
  } else if (chain.elbow?.isVector3) {
    chain.elbow.lerp(elbow, blend);
  }

  if (chain.wrist?.isObject3D) {
    chain.wrist.position.lerp(end, blend);
  } else if (chain.wrist?.isVector3) {
    chain.wrist.lerp(end, blend);
  }

  if (chain.endPosition) chain.endPosition.copy(end);
  if (chain.elbowPosition) chain.elbowPosition.copy(elbow);

  chain.reachError = Math.max(0, rawDistance - maximum);
  chain.reach = distance;

  return {
    elbow,
    wrist: end,
    target: work.target,
    reach: distance,
    error: chain.reachError,
    normal
  };
}

function makeFingerSegment(parent, materials, spec, index, side) {
  const length = spec.lengths[index];
  const width = spec.radius * [1, 0.89, 0.78][index];
  const root = dynamic(
    `${spec.name} • ${['proximal', 'middle', 'distal'][index]}`,
    parent
  );

  const taper = index === 2 ? 0.63 : 0.87;

  const profile = [
    [-width * 0.37, width * 0.63, width * 0.63, 0, 0],
    [-width * 0.12, width * 0.93, width * 0.86, 0, 0],
    [0, width, width * 0.91, 0, 0],
    [length * 0.2, width * 0.995, width * 0.92, 0, 0],
    [length * 0.5, width * 0.88, width * 0.83, 0, width * 0.06],
    [length * 0.76, width * 0.9, width * 0.85, 0, width * 0.04],
    [length * 0.91, width * taper, width * taper, 0, 0],
    [length, width * (index === 2 ? 0.27 : 0.71),
      width * (index === 2 ? 0.25 : 0.71), 0, 0]
  ];

  if (index === 2) {
    profile.push([length + width * 0.12, 0, 0, 0, 0]);
  }

  const geometry = loft(profile, {
    radialSegments: 12,
    subdivisions: 2,
    power: 0.9,
    name: `${spec.name} • finger pad`,
    deform(p, u, v, section) {
      if (p.z < section.z) {
        p.z -= Math.sin(v * Math.PI) * width * 0.09;
      }
    }
  });

  mesh(geometry, materials.get('skin'), root);

  const detail = group(`${spec.name} • skin detail`, root);

  if (index < 2) {
    const creaseY = length * 0.74;

    for (let j = 0; j < 2; j++) {
      const y = creaseY + j * 0.0022;

      cord(detail, materials.get('skinDark'), [
        [-width * 0.67, y, width * 0.57],
        [-width * 0.2, y - 0.0007, width * 0.8],
        [width * 0.24, y, width * 0.81],
        [width * 0.65, y + 0.0004, width * 0.58]
      ], [0.00008, 0.00028, 0.00027, 0.000055], {
        sides: 4,
        segments: 6,
        name: 'Knuckle crease'
      });
    }
  }

  if (index === 2) {
    const nail = form(
      detail,
      materials.get('nail'),
      `${spec.name} • nail`,
      [width * 0.68, length * 0.285, width * 0.19],
      [0, length * 0.63, width * 0.75],
      {
        segments: 13,
        heightSegments: 8,
        power: 0.71,
        taper: -0.06
      }
    );

    nail.rotation.x = -0.11;
    nail.castShadow = false;

    cord(detail, materials.get('skinRose'), [
      [-width * 0.61, length * 0.49, width * 0.78],
      [0, length * 0.39, width * 0.92],
      [width * 0.61, length * 0.49, width * 0.78]
    ], [0.00015, 0.00053, 0.00015], {
      segments: 7, sides: 4, name: 'Cuticle'
    });
  }

  mergeStatic(detail, { disposeOriginals: true });

  return { root, length, width, detail };
}

function buildFinger(parent, materials, spec, side) {
  const root = dynamic(`${spec.name} • joint chain`, parent);
  root.position.fromArray(spec.base);

  const segments = [
    makeFingerSegment(root, materials, spec, 0, side),
    makeFingerSegment(root, materials, spec, 1, side),
    makeFingerSegment(root, materials, spec, 2, side)
  ];

  const tip = mark(root, `${spec.name} • fingertip`, [0, 0, 0]);
  const base = new V3().fromArray(spec.base);

  const totalLength = spec.lengths.reduce((a, b) => a + b, 0);
  const joints = [new V3(), new V3(), new V3(), new V3()];
  const target = new V3();

  const work = {
    direction: new V3(),
    bendAxis: new V3(),
    end: new V3(),
    middle: new V3(),
    temp: new V3(),
    q: new Q(),
    frame: makeSegmentWork()
  };

  const pick = spec.pick
    ? buildFingerPick(segments[2].root, materials, spec, segments[2])
    : null;

  function solve(localTarget, curvature = 0.6, weight = 1) {
    target.copy(localTarget).sub(base);

    const d = work.direction.copy(target);
    const rawLength = d.length();

    if (rawLength < 0.000001) d.set(0, 1, 0);
    else d.multiplyScalar(1 / rawLength);

    const [l0, l1, l2] = spec.lengths;

    const distance = clamp(
      rawLength,
      Math.max(0.009, l0 - l1 - l2 + 0.0001),
      totalLength - 0.00005
    );

    const end = work.end.copy(d).multiplyScalar(distance);
    const bendAxis = work.bendAxis.set(
      spec.thumb ? -side * 0.5 : spec.splay ?? 0,
      spec.thumb ? 0.28 : 0.1,
      1
    );

    bendAxis.addScaledVector(d, -bendAxis.dot(d));

    if (bendAxis.lengthSq() < 0.000001) {
      bendAxis.copy(X_AXIS);
      bendAxis.addScaledVector(d, -bendAxis.dot(d));
    }

    bendAxis.normalize();

    // A spherical two-bone solve on the first phalanx and the combined
    // distal pair, followed by a second solve to articulate the last joint.
    const innerAngle = lerp(0.14, 0.83, saturate(curvature));
    const desiredPair = Math.sqrt(
      l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(innerAngle)
    );

    const pairMin = Math.max(
      Math.abs(l1 - l2) + 0.00001,
      Math.abs(distance - l0) + 0.00001
    );

    const pairMax = Math.min(
      l1 + l2 - 0.00001,
      distance + l0 - 0.00001
    );

    const pair = pairMin <= pairMax
      ? clamp(desiredPair, pairMin, pairMax)
      : l1 + l2 - 0.00001;

    const along = clamp(
      (l0 * l0 - pair * pair + distance * distance) /
      (2 * Math.max(distance, 0.00001)),
      -l0, l0
    );

    const height = Math.sqrt(Math.max(0, l0 * l0 - along * along));

    joints[0].set(0, 0, 0);

    joints[1].copy(d).multiplyScalar(along)
      .addScaledVector(bendAxis, height);

    const second = work.middle.subVectors(end, joints[1]);
    const secondDistance = Math.max(0.00001, second.length());
    second.multiplyScalar(1 / secondDistance);

    const axis2 = work.temp.copy(bendAxis);
    axis2.addScaledVector(second, -axis2.dot(second));

    if (axis2.lengthSq() < 0.000001) {
      axis2.crossVectors(second, X_AXIS);
      if (axis2.lengthSq() < 0.000001) {
        axis2.crossVectors(second, Y_AXIS);
      }
    }

    axis2.normalize();

    const middleAlong = clamp(
      (l1 * l1 - l2 * l2 + secondDistance * secondDistance) /
      (2 * secondDistance),
      -l1, l1
    );

    const middleHeight = Math.sqrt(
      Math.max(0, l1 * l1 - middleAlong * middleAlong)
    );

    joints[2].copy(joints[1])
      .addScaledVector(second, middleAlong)
      .addScaledVector(axis2, middleHeight);

    joints[3].copy(end);

    const blend = saturate(weight);

    for (let i = 0; i < segments.length; i++) {
      const section = segments[i];
      const segmentDirection = work.temp.subVectors(
        joints[i + 1], joints[i]
      );

      segmentFrame(work.q, segmentDirection, Z_AXIS, work.frame);

      section.root.position.lerp(joints[i], blend);
      section.root.quaternion.slerp(work.q, blend);
    }

    tip.position.copy(joints[3]);

    return tip.position;
  }

  function setDetail(level) {
    for (const section of segments) {
      section.detail.visible = level > 0;
    }

    if (pick) pick.visible = true;
  }

  return {
    name: spec.name,
    root,
    base,
    spec,
    segments,
    joints,
    tip,
    pick,
    target,
    totalLength,
    solve,
    setDetail
  };
}

function buildFingerPick(parent, materials, spec, section) {
  const root = group(`${spec.name} • rolled fingerpick`, parent);
  const r = section.width;

  const loop = ellipticalRing(r * 1.07, r * 0.96, 0.0011, {
    plane: 'xz',
    segments: 22,
    sides: 5,
    angleStart: 0.16,
    angleLength: TAU - 0.32,
    closed: false,
    name: 'Fingerpick • rolled band'
  });

  part(
    root, loop,
    spec.thumb ? materials.get('ivory') : materials.get('nickel'),
    [0, section.length * 0.54, 0]
  ).castShadow = false;

  const blade = ribbon([
    [0, section.length * 0.43, -r * 0.97],
    [0, section.length * 0.67, -r * 1.05],
    [0, section.length * 0.93, -r * 0.86],
    [0, section.length * 1.13, -r * 0.32],
    [0, section.length * 1.19, 0]
  ], [
    r * 1.45, r * 1.58, r * 1.22, r * 0.83, r * 0.32
  ], {
    widthAxis: [1, 0, 0],
    thickness: 0.00065,
    widthSegments: 4,
    fold: 0.0007,
    segments: 15,
    name: 'Fingerpick • curved blade'
  });

  mesh(
    blade,
    spec.thumb ? materials.get('ivory') : materials.get('nickel'),
    root
  ).castShadow = false;

  return root;
}

function handSpecs(side) {
  const picking = side === RIGHT;
  const order = picking ? -1 : 1;

  return [
    {
      name: 'Thumb',
      thumb: true,
      base: [order * 0.040, 0.039, -0.0005],
      lengths: [0.036, 0.031, 0.025],
      radius: 0.0148,
      pick: picking
    },
    {
      name: 'Index',
      base: [order * 0.031, 0.092, 0.0015],
      lengths: [0.039, 0.025, 0.021],
      radius: 0.0118,
      splay: order * 0.23,
      pick: picking
    },
    {
      name: 'Middle',
      base: [order * 0.0105, 0.097, 0.002],
      lengths: [0.042, 0.028, 0.022],
      radius: 0.0122,
      splay: order * 0.08,
      pick: picking
    },
    {
      name: 'Ring',
      base: [-order * 0.0115, 0.093, 0.001],
      lengths: [0.039, 0.025, 0.021],
      radius: 0.0115,
      splay: -order * 0.12
    },
    {
      name: 'Little',
      base: [-order * 0.031, 0.0835, -0.0018],
      lengths: [0.031, 0.021, 0.0175],
      radius: 0.0099,
      splay: -order * 0.24
    }
  ];
}

export function buildHand(side, materials) {
  side = side === 'right' || side === RIGHT ? RIGHT : LEFT;

  const picking = side === RIGHT;
  const name = picking ? 'Picking hand' : 'Fretting hand';
  const root = dynamic(`Hollis • ${name}`);
  const palm = group(`${name} • palm`, root);
  const details = group(`${name} • weathered skin`, root);

  const rng = createRandom(picking ? 0x7769a : 0x9813a);

  const thumbSide = picking ? -1 : 1;

  const palmGeo = loft([
    [-0.021, 0.023, 0.018, 0, 0],
    [-0.009, 0.032, 0.022, 0, 0],
    [0.006, 0.036, 0.023, 0, 0],
    [0.027, 0.042, 0.025, thumbSide * 0.003, -0.001],
    [0.048, 0.048, 0.025, thumbSide * 0.002, -0.001],
    [0.067, 0.048, 0.023, 0, 0],
    [0.083, 0.045, 0.021, 0, 0.001],
    [0.093, 0.038, 0.018, thumbSide * 0.002, 0.001],
    [0.101, 0.026, 0.012, thumbSide * 0.004, 0],
    [0.105, 0.012, 0.008, thumbSide * 0.005, 0]
  ], {
    radialSegments: 32,
    subdivisions: 3,
    power: 0.78,
    name: `${name} • sculpted palm`,
    deform(p, u, v, section) {
      if (p.z > section.z) {
        const tendon = Math.cos(p.x * 195 + 0.51);
        const amount = Math.sin(saturate(p.y / 0.11) * Math.PI);
        p.z += tendon * 0.00115 * amount;
      } else {
        p.z += Math.exp(-Math.pow(p.x / 0.026, 2)) *
          Math.sin(v * Math.PI) * 0.004;
      }
    }
  });

  mesh(palmGeo, materials.get('skin'), palm);

  form(
    palm,
    materials.get('skin'),
    'Thumb • thenar pad',
    [0.024, 0.034, 0.021],
    [thumbSide * 0.029, 0.039, -0.0035],
    {
      segments: 23,
      heightSegments: 14,
      rotation: [0, 0, -thumbSide * 0.41],
      taper: -0.09
    }
  );

  form(
    palm,
    materials.get('skinRose'),
    'Palm • hypothenar pad',
    [0.016, 0.03, 0.014],
    [-thumbSide * 0.031, 0.043, -0.006],
    {
      segments: 18,
      heightSegments: 12,
      rotation: [0, 0, thumbSide * 0.14]
    }
  );

  const specs = handSpecs(side);

  for (let i = 1; i < specs.length; i++) {
    const spec = specs[i];

    const x = spec.base[0];
    const y = spec.base[1];

    form(
      palm,
      materials.get('skinRose'),
      `${spec.name} • knuckle`,
      [spec.radius * 1.05, spec.radius * 1.1, spec.radius * 0.87],
      [x, y - 0.006, 0.008],
      { segments: 16, heightSegments: 10 }
    );

    cord(details, materials.get('skinLight'), [
      [x * 0.51, 0.009, 0.019],
      [x * 0.67, 0.033, 0.023],
      [x * 0.88, 0.057, 0.0225],
      [x, y - 0.019, 0.019],
      [x, y - 0.006, 0.017]
    ], [0.0003, 0.0015, 0.0017, 0.0013, 0.00026], {
      sides: 5,
      segments: 14,
      name: 'Hand • raised extensor tendon'
    });

    for (let k = 0; k < 2; k++) {
      const yy = y - 0.006 + k * 0.002;

      cord(details, materials.get('skinDark'), [
        [x - 0.007, yy, 0.0145],
        [x, yy - 0.0012, 0.0181],
        [x + 0.007, yy, 0.0149]
      ], [0.0001, 0.00035, 0.0001], {
        sides: 4,
        segments: 6,
        name: 'Hand • knuckle line'
      });
    }
  }

  const veins = [
    [
      [-0.011, 0.003, 0.019],
      [-0.015, 0.024, 0.023],
      [-0.006, 0.043, 0.025],
      [-0.009, 0.061, 0.024],
      [-0.002, 0.079, 0.02]
    ],
    [
      [-0.006, 0.043, 0.025],
      [0.008, 0.048, 0.024],
      [0.021, 0.062, 0.021],
      [0.026, 0.074, 0.018]
    ]
  ];

  for (const v of veins) {
    cord(details, materials.get('skinDark'), v, [
      0.00012, 0.0007, 0.0008, 0.00035, 0.00006
    ], {
      sides: 5,
      segments: 11,
      name: 'Hand • faint vein'
    });
  }

  for (let i = 0; i < 22; i++) {
    const x = rng.range(-0.03, 0.03);
    const y = rng.range(0.017, 0.084);
    const r = rng.range(0.00045, 0.00135);
    const z = 0.024 * Math.sqrt(Math.max(0, 1 - (x / 0.047) ** 2));

    form(
      details,
      materials.get(i % 4 ? 'skinDark' : 'freckle'),
      'Hand • sun spot',
      [r * 1.21, r, 0.00032],
      [x, y, z],
      { segments: 8, heightSegments: 5 }
    ).castShadow = false;
  }

  for (let i = 0; i < 3; i++) {
    const y = 0.001 + i * 0.004;

    cord(details, materials.get('skinDark'), [
      [-0.027, y, 0.011],
      [-0.012, y - 0.002, 0.02],
      [0.006, y + 0.001, 0.022],
      [0.023, y, 0.016]
    ], [0.00009, 0.00044, 0.00043, 0.00009], {
      segments: 10,
      sides: 4,
      name: 'Wrist crease'
    });
  }

  mergeStatic(palm, { disposeOriginals: true });
  mergeStatic(details, { disposeOriginals: true });

  const fingers = specs.map(spec =>
    buildFinger(root, materials, spec, side)
  );

  fingers.thumb = fingers[0];
  fingers.index = fingers[1];
  fingers.middle = fingers[2];
  fingers.ring = fingers[3];
  fingers.little = fingers[4];

  const wrist = mark(root, `${name} • wrist center`, [0, 0, 0]);

  const inverse = new M4();
  const localTarget = new V3();

  let disposed = false;

  function solveTargets(targets, curvature = 0.58, weight = 1) {
    root.updateMatrix();
    inverse.copy(root.matrix).invert();

    for (let i = 0; i < fingers.length; i++) {
      const target = targets[i];

      if (!target) continue;

      setPoint(localTarget, target);
      localTarget.applyMatrix4(inverse);

      fingers[i].solve(
        localTarget,
        Array.isArray(curvature) ? curvature[i] ?? 0.58 : curvature,
        weight
      );
    }
  }

  function setDetail(level) {
    const value = typeof level === 'object' ? level.level ?? 2 : level;
    details.visible = value > 0;

    for (const finger of fingers) finger.setDetail(value);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeGeometryTree(root);
  }

  return {
    root,
    palm,
    fingers,
    details,
    wrist,
    side,
    picking,
    solveTargets,
    setDetail,
    dispose,

    getFingertip(index, out = new V3()) {
      return fingers[clamp(Math.round(index), 0, 4)]
        .tip.getWorldPosition(out);
    }
  };
}

function makeSkeleton(root) {
  const pelvis = dynamic('Hollis • seated pelvis', root, [0, HIP_Y, -0.035]);
  const torso = dynamic('Hollis • spine and shoulders', pelvis);
  const neck = dynamic('Hollis • neck mount', torso, [0, NECK_Y, 0.041]);

  const instrument = dynamic('Hollis • instrument mount', torso);
  const shoulders = [];
  const hips = [];
  const arms = [];
  const legs = [];

  for (const side of [RIGHT, LEFT]) {
    const label = side === RIGHT ? 'Right' : 'Left';

    const shoulder = mark(
      torso,
      `${label} • shoulder socket`,
      [side * SHOULDER_X, SHOULDER_Y, SHOULDER_Z]
    );

    const hip = mark(
      pelvis,
      `${label} • hip socket`,
      [side * 0.112, 0.003, 0.019]
    );

    shoulders.push(shoulder);
    hips.push(hip);

    const arm = {
      side,
      label,
      parent: torso,
      shoulder,
      upper: dynamic(`${label} • upper arm`, torso),
      lower: dynamic(`${label} • forearm`, torso),
      elbow: dynamic(`${label} • elbow`, torso),
      wrist: mark(torso, `${label} • wrist`, [0, 0, 0]),
      pole: new V3(side * 0.55, 0.19, 0.13),
      upperLength: UPPER_LENGTH,
      lowerLength: FOREARM_LENGTH,
      lastNormal: new V3(0, 0, 1),
      elbowPosition: new V3(),
      endPosition: new V3(),
      hand: null
    };

    const leg = {
      side,
      label,
      hip,
      parent: pelvis,
      thigh: dynamic(`${label} • thigh`, pelvis),
      shin: dynamic(`${label} • trouser leg`, pelvis),
      knee: dynamic(`${label} • bent knee`, pelvis),
      foot: dynamic(`${label} • boot`, pelvis),
      kneePosition: new V3(
        side * (side === RIGHT ? 0.186 : 0.161),
        side === RIGHT ? -0.018 : 0.003,
        side === RIGHT ? 0.472 : 0.447
      ),
      anklePosition: new V3(
        side * (side === RIGHT ? 0.199 : 0.182),
        -0.495,
        side === RIGHT ? 0.497 : 0.469
      ),
      thighLength: 0.462,
      shinLength: 0.48,
      restFoot: new V3(),
      footRoll: 0,
      footPitch: 0
    };

    arms.push(arm);
    legs.push(leg);
  }

  arms.right = arms[0];
  arms.left = arms[1];
  legs.right = legs[0];
  legs.left = legs[1];

  return {
    root,
    pelvis,
    torso,
    neck,
    instrument,
    shoulders,
    hips,
    arms,
    legs,
    rightArm: arms[0],
    leftArm: arms[1],
    rightLeg: legs[0],
    leftLeg: legs[1]
  };
}

function shirtProfile() {
  return [
    [-0.066, 0.18, 0.145, 0, 0.004],
    [-0.033, 0.214, 0.163, 0, 0.008],
    [0, 0.226, 0.174, 0, 0.013],
    [0.061, 0.237, 0.185, 0, 0.016],
    [0.132, 0.242, 0.193, 0, 0.017],
    [0.207, 0.239, 0.192, 0, 0.012],
    [0.272, 0.233, 0.186, 0, 0.004],
    [0.341, 0.236, 0.178, 0, -0.002],
    [0.403, 0.245, 0.174, 0, -0.008],
    [0.46, 0.256, 0.169, 0, -0.012],
    [0.506, 0.268, 0.157, 0, -0.014],
    [0.539, 0.267, 0.146, 0, -0.015],
    [0.563, 0.235, 0.136, 0, -0.014],
    [0.586, 0.182, 0.119, 0, -0.01],
    [0.603, 0.128, 0.106, 0, -0.005],
    [0.613, 0.091, 0.087, 0, 0.004]
  ];
}

function sectionFront(profile, x, y) {
  let a = profile[0];
  let b = profile[1];

  for (let i = 0; i < profile.length - 1; i++) {
    a = profile[i];
    b = profile[i + 1];
    if (y <= b[0]) break;
  }

  const t = saturate((y - a[0]) / Math.max(0.000001, b[0] - a[0]));
  const rx = lerp(a[1], b[1], t);
  const rz = lerp(a[2], b[2], t);
  const cx = lerp(a[3] ?? 0, b[3] ?? 0, t);
  const cz = lerp(a[4] ?? 0, b[4] ?? 0, t);

  const k = clamp((x - cx) / Math.max(0.0001, rx), -1, 1);

  return cz + rz * Math.sqrt(Math.max(0, 1 - k * k));
}

function shirtFront(x, y) {
  return sectionFront(SHIRT_PROFILE, x, y);
}

const SHIRT_PROFILE = shirtProfile();

function fabricFold(p, u, v, section, amount = 1) {
  const angle = u * TAU;
  const yy = p.y;

  const belt = Math.exp(-Math.pow((yy - 0.122) / 0.093, 2));
  const underarm = Math.exp(-Math.pow((yy - 0.402) / 0.092, 2));
  const chest = Math.exp(-Math.pow((yy - 0.301) / 0.2, 2));

  const folds =
    Math.sin(angle * 7 + yy * 24) * belt * 0.0057 +
    Math.sin(angle * 11 - yy * 17) * belt * 0.0022 +
    Math.sin(angle * 5 + yy * 30) * underarm * 0.0035 +
    Math.sin(angle * 4 - yy * 12) * chest * 0.0018;

  p.x += Math.cos(angle) * folds * amount;
  p.z += Math.sin(angle) * folds * amount;

  p.y += Math.sin(angle * 3 + yy * 18) * belt * 0.0022 * amount;
}

function makeBibGeometry() {
  const rows = 22;
  const columns = 28;

  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  function bibPoint(u, v) {
    const s = u * 2 - 1;
    const width = lerp(0.198, 0.143, smooth(0, 0.93, v));
    const x = s * width;

    const bottom = 0.059 - 0.018 * s * s;
    const top = 0.449 - 0.012 * s * s +
      0.0029 * Math.sin(s * 3.2);

    const y = lerp(bottom, top, v);

    const ripple =
      Math.sin(x * 57 + v * 5) * 0.0027 +
      Math.sin(v * 22 + s * 2.3) * 0.0022;

    const z = shirtFront(x, y) +
      0.013 +
      ripple * Math.sin(v * Math.PI) +
      (1 - s * s) * 0.008;

    return new V3(x, y, z);
  }

  for (let j = 0; j <= rows; j++) {
    const v = j / rows;

    for (let i = 0; i <= columns; i++) {
      const u = i / columns;
      const p = bibPoint(u, v);
      const s = u * 2 - 1;

      positions.push(p.x, p.y, p.z);
      uvs.push(u * 1.3, v * 1.48);

      const wear = 0.055 * Math.abs(s) +
        0.048 * smooth(0.83, 1, v);

      const shade = 0.075 * (1 - smooth(0, 0.29, v));

      colors.push(
        0.98 + wear - shade,
        0.99 + wear - shade,
        1 + wear - shade
      );

      if (j < rows && i < columns) {
        const a = j * (columns + 1) + i;
        const b = a + 1;
        const c = a + columns + 1;
        const d = c + 1;

        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();

  geometry.setAttribute(
    'position', new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute(
    'uv', new THREE.Float32BufferAttribute(uvs, 2)
  );
  geometry.setAttribute(
    'color', new THREE.Float32BufferAttribute(colors, 3)
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  geometry.name = 'Overall • shaped denim bib';

  return { geometry, bibPoint };
}

function buildPocket(parent, materials, bibPoint) {
  const root = group('Pocket • surveyor’s notebook pocket', parent);
  const rows = 9;
  const columns = 16;

  const positions = [];
  const uvs = [];
  const indices = [];

  function pocketPoint(u, v) {
    const s = u * 2 - 1;
    const bottom = 0.413 + Math.abs(s) * 0.057;
    const top = 0.769 + s * 0.005;
    const b = bibPoint(
      lerp(0.204, 0.796, u),
      lerp(bottom, top, v)
    );

    b.z += 0.006 +
      0.008 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);

    return b;
  }

  for (let j = 0; j <= rows; j++) {
    const v = j / rows;

    for (let i = 0; i <= columns; i++) {
      const u = i / columns;
      const p = pocketPoint(u, v);

      positions.push(p.x, p.y, p.z);
      uvs.push(u * 0.78, v * 0.61);

      if (i < columns && j < rows) {
        const a = j * (columns + 1) + i;
        const b = a + 1;
        const c = a + columns + 1;
        const d = c + 1;

        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();

  geometry.setAttribute(
    'position', new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute(
    'uv', new THREE.Float32BufferAttribute(uvs, 2)
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.name = 'Overall • patch pocket';

  mesh(geometry, materials.get('denimLight'), root);

  const border = [];

  for (let j = 0; j <= 6; j++) {
    border.push(pocketPoint(0.02, 1 - j / 6));
  }

  for (let i = 1; i <= 12; i++) {
    border.push(pocketPoint(lerp(0.02, 0.98, i / 12), 0.02));
  }

  for (let j = 1; j <= 6; j++) {
    border.push(pocketPoint(0.98, j / 6));
  }

  for (const p of border) p.z += 0.001;

  cord(root, materials.get('denimLight'), border, 0.0017, {
    segments: 44, sides: 5, name: 'Pocket • folded edge'
  });

  stitch(root, materials.get('thread'), border, {
    segments: 56,
    radius: 0.00065,
    stitchLength: 0.0057,
    gap: 0.0037
  });

  for (const v of [0.91, 0.974]) {
    const points = [];

    for (let i = 0; i <= 12; i++) {
      const p = pocketPoint(i / 12, v);
      p.z += 0.0014;
      points.push(p);
    }

    stitch(root, materials.get('thread'), points, {
      segments: 30,
      radius: 0.00058,
      stitchLength: 0.0059,
      gap: 0.0031
    });
  }

  for (const u of [0.025, 0.975]) {
    const p = pocketPoint(u, 0.949);
    p.z += 0.002;

    button(root, materials, p.toArray(), 0.0053, {
      holes: false, material: 'copper', name: 'Pocket • copper rivet'
    });
  }

  const penPosition = pocketPoint(0.79, 0.94);
  const pencil = group('Pocket • carpenter’s pencil', root);
  pencil.position.copy(penPosition);
  pencil.rotation.z = -0.12;

  cord(pencil, materials.get('walnutLight'), [
    [0, -0.002, -0.003],
    [0, 0.035, -0.002]
  ], [
    [0.0037, 0.0028], [0.0037, 0.0028]
  ], {
    segments: 2, sides: 6,
    name: 'Pencil • split cedar'
  });

  cord(pencil, materials.get('ebony'), [
    [0, 0.035, -0.002],
    [0, 0.043, -0.002]
  ], [0.003, 0.0004], {
    segments: 3, sides: 6, name: 'Pencil • graphite'
  });

  return root;
}

function buildCollar(parent, materials) {
  const collar = group('Hollis • folded flannel collar', parent);

  const neckBand = loft([
    [0.576, 0.112, 0.106, 0, 0.002],
    [0.589, 0.109, 0.103, 0, 0.005],
    [0.608, 0.103, 0.099, 0, 0.009],
    [0.627, 0.098, 0.093, 0, 0.012],
    [0.635, 0.094, 0.09, 0, 0.013]
  ], {
    radialSegments: 38,
    subdivisions: 2,
    caps: false,
    uvScale: [1.2, 0.5],
    name: 'Shirt • collar stand'
  });

  mesh(neckBand, materials.get('flannelDark'), collar);

  for (const side of [RIGHT, LEFT]) {
    const points = [
      [side * 0.086, 0.623, 0.049],
      [side * 0.109, 0.602, 0.079],
      [side * 0.125, 0.576, 0.114],
      [side * 0.111, 0.551, 0.139],
      [side * 0.073, 0.518, 0.159]
    ];

    const fabric = ribbon(points, [
      0.041, 0.069, 0.086, 0.074, 0.008
    ], {
      fixedNormal: [0, 0.4, 1],
      thickness: 0.0054,
      widthSegments: 7,
      segments: 23,
      fold: (u, t) =>
        Math.sin(u * Math.PI) * (0.008 - t * 0.004),
      uvScale: [0.56, 0.71],
      name: 'Flannel • folded collar point'
    });

    mesh(fabric, materials.get('flannel'), collar);

    const edge = [
      [side * 0.075, 0.617, 0.085],
      [side * 0.083, 0.591, 0.112],
      [side * 0.067, 0.554, 0.148],
      [side * 0.073, 0.519, 0.161]
    ];

    cord(collar, materials.get('flannelDark'), edge, [
      0.0015, 0.0018, 0.0017, 0.0003
    ], {
      segments: 14,
      sides: 5,
      name: 'Collar • turned seam'
    });

    stitch(collar, materials.get('threadDark'), edge, {
      segments: 20,
      radius: 0.00049,
      stitchLength: 0.0047,
      gap: 0.0034
    });
  }

  const placketPoints = [];

  for (let i = 0; i <= 10; i++) {
    const y = lerp(0.393, 0.576, i / 10);
    placketPoints.push([0, y, shirtFront(0, y) + 0.007]);
  }

  mesh(ribbon(placketPoints, 0.033, {
    fixedNormal: [0, 0, 1],
    thickness: 0.0037,
    segments: 20,
    widthSegments: 5,
    uvScale: [0.25, 0.8],
    fold: 0.0016,
    name: 'Shirt • button placket'
  }), materials.get('flannelDark'), collar);

  for (const y of [0.466, 0.531]) {
    button(collar, materials, [
      0, y, shirtFront(0, y) + 0.012
    ], 0.007, {
      material: 'ivory',
      name: 'Shirt • horn button'
    });
  }

  return collar;
}

function buildStrap(parent, materials, side) {
  const strap = group(
    `Overalls • ${side < 0 ? 'right' : 'left'} shoulder strap`,
    parent
  );

  const points = [
    [side * 0.141, 0.395, 0.142],
    [side * 0.148, 0.441, 0.143],
    [side * 0.163, 0.49, 0.131],
    [side * 0.177, 0.538, 0.101],
    [side * 0.177, 0.572, 0.058],
    [side * 0.169, 0.585, 0.003],
    [side * 0.151, 0.572, -0.062],
    [side * 0.134, 0.535, -0.128],
    [side * 0.112, 0.442, -0.171],
    [side * 0.097, 0.302, -0.179],
    [side * 0.087, 0.16, -0.185]
  ];

  const strapGeometry = ribbon(points, [
    0.046, 0.052, 0.053, 0.052, 0.051,
    0.051, 0.052, 0.052, 0.05, 0.048, 0.046
  ], {
    widthAxis: [1, 0, 0],
    thickness: 0.007,
    widthSegments: 7,
    segments: 45,
    fold: (u, t) =>
      0.0027 * Math.sin(u * Math.PI) *
      (0.72 + Math.sin(t * TAU * 2.2) * 0.28),
    uvScale: [0.28, 2.65],
    name: 'Overall • double-thickness strap'
  });

  mesh(strapGeometry, materials.get('denimLight'), strap);

  for (const edge of [-1, 1]) {
    const path = points.map((p, i) => [
      p[0] + edge * 0.021,
      p[1] + (i === 5 ? 0.004 : 0),
      p[2] + (i < 5 ? 0.005 : -0.005)
    ]);

    cord(strap, materials.get('denim'), path, 0.0017, {
      segments: 40,
      sides: 5,
      name: 'Strap • rolled edge'
    });

    stitch(strap, materials.get('thread'), path.slice(0, 7), {
      radius: 0.00061,
      segments: 35,
      stitchLength: 0.0061,
      gap: 0.0042
    });
  }

  buckle(strap, materials, [
    side * 0.153, 0.465, 0.145
  ], 0.053, 0.042, -side * 0.22);

  button(strap, materials, [
    side * 0.137, 0.411, 0.16
  ], 0.013, {
    name: 'Overall • clasp button'
  });

  const clasp = ellipticalRing(0.017, 0.021, 0.0022, {
    segments: 24,
    sides: 6,
    name: 'Overall • brass loop'
  });

  part(strap, clasp, materials.get('brass'), [
    side * 0.141, 0.416, 0.158
  ], [0.12, 0, side * 0.08]);

  return strap;
}

function buildUpperSleeve(arm, materials) {
  const length = arm.upperLength;
  const sleeve = group(`${arm.label} • shirt sleeve`, arm.upper);

  const profile = [
    [-0.055, 0.035, 0.041, 0, 0],
    [-0.035, 0.066, 0.069, 0, 0],
    [-0.008, 0.082, 0.088, 0, 0],
    [0.026, 0.089, 0.094, 0, 0],
    [0.061, 0.088, 0.093, 0, 0],
    [0.111, 0.081, 0.084, 0, 0],
    [0.166, 0.075, 0.078, 0, 0],
    [0.215, 0.071, 0.073, 0, 0],
    [0.249, 0.073, 0.075, 0, 0],
    [0.271, 0.075, 0.074, 0, 0],
    [0.288, 0.072, 0.073, 0, 0],
    [0.305, 0.065, 0.067, 0, 0],
    [length - 0.015, 0.058, 0.059, 0, 0],
    [length, 0.052, 0.055, 0, 0]
  ];

  const geometry = loft(profile, {
    radialSegments: 30,
    subdivisions: 3,
    uvScale: [1.8, 1.48],
    name: 'Checked sleeve • shaped folds',
    deform(p, u, v, section) {
      const a = u * TAU;
      const y = p.y;
      const gathering = smooth(0.16, 0.29, y);

      const wrinkles =
        Math.sin(y * 103 + Math.sin(a * 3) * 1.7) * 0.0025 +
        Math.sin(y * 151 - a * 4) * 0.0017;

      const longitudinal =
        Math.sin(a * 6 + y * 12) * 0.0027 +
        Math.sin(a * 9 - y * 17) * 0.0013;

      const amount = longitudinal +
        wrinkles * (0.12 + gathering * 0.88);

      p.x += Math.cos(a) * amount;
      p.z += Math.sin(a) * amount;
    }
  });

  mesh(geometry, materials.get('flannel'), sleeve);

  const seamPoints = [];

  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const y = t * 0.295;
    const radius = lerp(0.084, 0.068, t);

    seamPoints.push([
      radius * arm.side * 0.89,
      y,
      -radius * 0.46
    ]);
  }

  cord(sleeve, materials.get('flannelDark'), seamPoints, 0.00185, {
    segments: 26,
    sides: 5,
    name: 'Sleeve • underarm seam'
  });

  const cuff = group(`${arm.label} • rolled cuff`, arm.upper);

  for (let i = 0; i < 3; i++) {
    const y = length - 0.075 + i * 0.018;
    const radius = 0.073 - i * 0.003;

    const rolled = loft([
      [y - 0.012, radius - 0.005, radius - 0.004, 0, 0],
      [y - 0.008, radius + 0.001, radius, 0, 0],
      [y - 0.003, radius + 0.004, radius + 0.004, 0, 0],
      [y + 0.008, radius + 0.004, radius + 0.003, 0, 0],
      [y + 0.013, radius, radius, 0, 0],
      [y + 0.015, radius - 0.005, radius - 0.005, 0, 0]
    ], {
      radialSegments: 30,
      subdivisions: 2,
      caps: false,
      uvScale: [1.6, 0.31],
      name: 'Flannel • rolled shirt cuff',
      deform(p, u) {
        const angle = u * TAU;

        p.y += Math.sin(angle * 2 + i * 0.77) * 0.005 +
          Math.cos(angle * 4) * 0.0017;
      }
    });

    mesh(
      rolled,
      materials.get(i === 1 ? 'flannelDark' : 'flannel'),
      cuff
    );
  }

  button(cuff, materials, [
    arm.side * 0.064, length - 0.042, 0.031
  ], 0.0078, {
    material: 'ivory',
    rotation: [0, arm.side * 1.05, 0],
    name: 'Cuff • horn button'
  });

  const elbowCap = form(
    arm.elbow, materials.get('skinRose'),
    `${arm.label} • elbow`,
    [0.051, 0.052, 0.05],
    [0, 0, 0],
    {
      segments: 20, heightSegments: 13, power: 0.89
    }
  );

  mergeStatic(sleeve, { disposeOriginals: true });
  mergeStatic(cuff, { disposeOriginals: true });

  return { sleeve, cuff, elbowCap };
}

function buildForearm(arm, materials) {
  const length = arm.lowerLength;
  const forearm = group(`${arm.label} • forearm sculpture`, arm.lower);
  const details = group(`${arm.label} • forearm details`, arm.lower);

  const skinGeometry = loft([
    [-0.026, 0.035, 0.037, 0, 0],
    [0, 0.052, 0.052, 0, 0],
    [0.031, 0.058, 0.055, 0, 0],
    [0.069, 0.06, 0.056, arm.side * 0.002, 0],
    [0.103, 0.058, 0.054, arm.side * 0.003, 0],
    [0.153, 0.051, 0.049, arm.side * 0.002, 0],
    [0.205, 0.042, 0.042, 0, 0],
    [0.253, 0.035, 0.036, 0, 0],
    [0.282, 0.032, 0.034, 0, 0],
    [length, 0.031, 0.03, 0, 0],
    [length + 0.019, 0.025, 0.023, 0, 0]
  ], {
    radialSegments: 30,
    subdivisions: 3,
    name: 'Hollis • weathered forearm',
    deform(p, u, v, section) {
      const angle = u * TAU;

      const tendon =
        Math.cos(angle * 4 - v * 1.4) *
        Math.sin(v * Math.PI) * 0.0017;

      p.x += Math.cos(angle) * tendon;
      p.z += Math.sin(angle) * tendon;
    }
  });

  mesh(skinGeometry, materials.get('skin'), forearm);

  for (const sign of [-1, 1]) {
    cord(details, materials.get('skinLight'), [
      [sign * 0.018, 0.117, 0.051],
      [sign * 0.014, 0.174, 0.045],
      [sign * 0.012, 0.234, 0.037],
      [sign * 0.009, 0.28, 0.032],
      [sign * 0.008, 0.308, 0.029]
    ], [0.0003, 0.0012, 0.00135, 0.001, 0.00018], {
      segments: 14, sides: 5,
      name: 'Forearm • tendon'
    });
  }

  const rng = createRandom(arm.side < 0 ? 0x61771 : 0x7492a);

  for (let i = 0; i < 32; i++) {
    const y = rng.range(0.038, 0.25);
    const radius = lerp(0.06, 0.035, saturate((y - 0.06) / 0.2));
    const angle = rng.range(0.09, Math.PI - 0.09);

    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius * 0.94;

    if (i < 14) {
      const r = rng.range(0.00044, 0.00165);

      form(
        details,
        materials.get('skinDark'),
        'Forearm • sun spot',
        [r, r * 1.3, 0.00048],
        [x, y, z],
        { segments: 8, heightSegments: 5 }
      ).castShadow = false;
    } else {
      cord(details, materials.get('brow'), [
        [x, y, z],
        [x + arm.side * 0.001, y + 0.0035, z + 0.0013],
        [x + arm.side * 0.002, y + 0.007, z + 0.0015]
      ], [0.00023, 0.00034, 0.000025], {
        segments: 4, sides: 3,
        name: 'Forearm • silver hair'
      });
    }
  }

  mergeStatic(details, { disposeOriginals: true });
  return { forearm, details };
}

function buildWaist(pelvis, materials) {
  const waist = group('Overalls • seat and waist', pelvis);

  const cloth = loft([
    [-0.11, 0.159, 0.132, 0, 0.016],
    [-0.102, 0.198, 0.16, 0, 0.01],
    [-0.079, 0.216, 0.177, 0, 0.006],
    [-0.035, 0.233, 0.19, 0, 0.008],
    [0.017, 0.245, 0.194, 0, 0.013],
    [0.053, 0.247, 0.199, 0, 0.016],
    [0.083, 0.245, 0.198, 0, 0.017],
    [0.105, 0.242, 0.193, 0, 0.016]
  ], {
    radialSegments: 40,
    subdivisions: 3,
    power: 0.84,
    uvScale: [2.7, 0.89],
    name: 'Seated denim • waistband',
    deform(p, u, v, section) {
      const a = u * TAU;
      const fold = Math.sin(a * 8 + p.y * 38) * 0.004 *
        Math.sin(v * Math.PI);

      p.x += Math.cos(a) * fold;
      p.z += Math.sin(a) * fold;
    }
  });

  mesh(cloth, materials.get('denim'), waist);

  for (const y of [0.064, 0.093]) {
    const points = [];

    for (let i = 0; i < 48; i++) {
      const a = i / 48 * TAU;

      points.push([
        0.246 * Math.cos(a),
        y + 0.004 * Math.sin(a * 3),
        0.017 + 0.197 * Math.sin(a)
      ]);
    }

    cord(waist, materials.get('denimLight'), points, 0.0029, {
      closed: true, segments: 64, sides: 6,
      name: 'Waistband • folded piping'
    });
  }

  for (const side of [-1, 1]) {
    const path = [
      [side * 0.235, 0.101, 0.059],
      [side * 0.238, 0.072, 0.074],
      [side * 0.23, 0.035, 0.096],
      [side * 0.213, -0.003, 0.113]
    ];

    mesh(ribbon(path, 0.035, {
      fixedNormal: [side * 0.83, 0, 0.56],
      thickness: 0.0043,
      segments: 14,
      widthSegments: 4,
      fold: 0.002,
      name: 'Overall • side reinforcement'
    }), materials.get('denimDark'), waist);

    for (let i = 0; i < 2; i++) {
      button(waist, materials, [
        side * 0.241,
        0.072 - i * 0.034,
        0.079 + i * 0.022
      ], 0.0096, {
        rotation: [0, side * 0.91, 0],
        holes: false
      });
    }
  }

  mergeStatic(waist, { disposeOriginals: true });

  return waist;
}

function buildThigh(leg, materials) {
  const root = group(`${leg.label} • seated denim thigh`, leg.thigh);
  const length = leg.thighLength;

  const geometry = loft([
    [-0.057, 0.06, 0.065, 0, 0],
    [-0.029, 0.103, 0.101, 0, 0],
    [0, 0.114, 0.111, 0, 0],
    [0.054, 0.12, 0.114, 0, 0],
    [0.116, 0.116, 0.109, 0, 0],
    [0.197, 0.105, 0.098, 0, 0],
    [0.26, 0.099, 0.093, 0, 0],
    [0.32, 0.094, 0.088, 0, 0],
    [0.372, 0.091, 0.086, 0, 0],
    [0.411, 0.092, 0.09, 0, 0],
    [length - 0.01, 0.088, 0.088, 0, 0],
    [length + 0.021, 0.074, 0.071, 0, 0],
    [length + 0.041, 0.042, 0.046, 0, 0]
  ], {
    radialSegments: 34,
    subdivisions: 3,
    power: 0.88,
    uvScale: [2.1, 1.83],
    name: 'Overalls • seated thigh folds',
    deform(p, u, v) {
      const a = u * TAU;
      const hip = 1 - smooth(0.02, 0.25, p.y);
      const knee = smooth(0.29, 0.44, p.y);

      const folds =
        Math.sin(a * 6 + p.y * 13) * 0.0037 +
        Math.sin(p.y * 69 + a * 2.5) * hip * 0.0056 +
        Math.cos(p.y * 88 - Math.sin(a) * 2) * knee * 0.0045;

      p.x += Math.cos(a) * folds;
      p.z += Math.sin(a) * folds;
    }
  });

  mesh(geometry, materials.get('denim'), root);

  for (const side of [-1, 1]) {
    const points = [];

    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const radius = lerp(0.117, 0.087, smooth(0.03, 0.94, t));

      points.push([
        side * radius,
        t * length,
        -0.001 + Math.sin(t * 8) * 0.002
      ]);
    }

    cord(root, materials.get('denimLight'), points, 0.0021, {
      segments: 28, sides: 5,
      name: 'Trouser leg • flat-felled seam'
    });

    if (side === leg.side) {
      stitch(root, materials.get('thread'), points, {
        segments: 32,
        normal: [side, 0, 0],
        radius: 0.00066,
        stitchLength: 0.007,
        gap: 0.004
      });
    }
  }

  // Crosswise folds radiating from the hip and knee.
  for (let i = 0; i < 5; i++) {
    const y = 0.064 + i * 0.031;
    const radius = 0.113 - i * 0.0035;
    const path = [];

    for (let j = 0; j <= 8; j++) {
      const t = j / 8;
      const a = lerp(0.22, Math.PI - 0.22, t);

      path.push([
        Math.cos(a) * radius,
        y + Math.sin(a * 1.6 + i) * 0.012,
        Math.sin(a) * (radius - 0.008)
      ]);
    }

    cord(root, materials.get(i % 2 ? 'denimDark' : 'denimLight'), path,
      t => 0.00018 + Math.sin(Math.PI * t) * 0.004, {
        segments: 17,
        sides: 6,
        name: 'Denim • gathered hip fold'
      }
    );
  }

  mergeStatic(root, { disposeOriginals: true });
  return root;
}

function buildShin(leg, materials) {
  const root = group(`${leg.label} • lower overalls`, leg.shin);
  const length = leg.shinLength;

  const profile = [
    [-0.048, 0.058, 0.063, 0, 0],
    [-0.028, 0.078, 0.081, 0, 0],
    [0, 0.089, 0.092, 0, 0],
    [0.039, 0.087, 0.091, 0, 0],
    [0.079, 0.083, 0.084, 0, 0],
    [0.132, 0.078, 0.081, 0, 0],
    [0.193, 0.073, 0.077, 0, 0],
    [0.26, 0.069, 0.073, 0, 0],
    [0.321, 0.068, 0.072, 0, 0],
    [0.357, 0.072, 0.073, 0, 0],
    [0.387, 0.075, 0.075, 0, 0],
    [0.416, 0.073, 0.076, 0, 0],
    [0.442, 0.071, 0.076, 0, 0],
    [length - 0.017, 0.069, 0.075, 0, 0],
    [length, 0.065, 0.072, 0, 0]
  ];

  const geometry = loft(profile, {
    radialSegments: 34,
    subdivisions: 3,
    power: 0.91,
    uvScale: [1.9, 2.2],
    name: 'Denim • gathered shin and ankle',
    deform(p, u, v) {
      const a = u * TAU;

      const knee = 1 - smooth(0.02, 0.14, p.y);
      const ankle = smooth(0.29, 0.45, p.y);

      const longitudinal =
        Math.sin(a * 5 + p.y * 5) * 0.0041 +
        Math.sin(a * 9 - p.y * 9) * 0.002;

      const crease =
        Math.sin(p.y * 96 + a * 2.5) *
        (knee * 0.0038 + ankle * 0.005);

      const offset = longitudinal + crease;

      p.x += Math.cos(a) * offset;
      p.z += Math.sin(a) * offset;
      p.y += ankle * Math.sin(a * 3.1 + 0.4) * 0.0035;
    }
  });

  mesh(geometry, materials.get('denim'), root);

  const kneeCap = form(
    leg.knee, materials.get('denim'),
    `${leg.label} • shaped knee`,
    [0.089, 0.089, 0.096],
    [0, 0.002, 0.015],
    {
      segments: 32,
      heightSegments: 21,
      power: 0.85,
      deform(p, u, v, d) {
        if (d.z > 0) {
          p.z += Math.sin(v * 20 + p.x * 26) * 0.002 *
            Math.sin(v * Math.PI);
        }
      }
    }
  );

  const kneeDetails = group(
    `${leg.label} • folded knee cloth`, leg.knee
  );

  for (let i = 0; i < 4; i++) {
    const path = [];

    for (let j = 0; j <= 9; j++) {
      const s = j / 9 * 2 - 1;
      const y = 0.05 - i * 0.019 +
        Math.sin(s * 2.3 + i * 0.6) * 0.007;

      const z = 0.015 +
        0.096 * Math.sqrt(Math.max(
          0, 1 - s * s * 0.85 - (y / 0.1) ** 2
        ));

      path.push([s * 0.082, y, z]);
    }

    cord(kneeDetails,
      materials.get(i % 2 ? 'denimDark' : 'denimLight'),
      path,
      t => 0.0001 + Math.sin(t * Math.PI) * 0.0026, {
        segments: 18,
        sides: 5,
        name: 'Denim • knee break'
      }
    );
  }

  const seamPath = [];

  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const r = lerp(0.087, 0.068, smooth(0, 0.62, t));

    seamPath.push([
      leg.side * r,
      t * length,
      0.003 + Math.sin(t * 8.4) * 0.002
    ]);
  }

  cord(root, materials.get('denimLight'), seamPath, 0.0024, {
    sides: 5,
    segments: 30,
    name: 'Denim • outseam'
  });

  stitch(root, materials.get('thread'), seamPath, {
    segments: 32,
    normal: [leg.side, 0, 0],
    radius: 0.00066,
    stitchLength: 0.007,
    gap: 0.004
  });

  const hem = loft([
    [length - 0.054, 0.071, 0.077, 0, 0],
    [length - 0.049, 0.076, 0.08, 0, 0],
    [length - 0.035, 0.077, 0.081, 0, 0],
    [length - 0.017, 0.074, 0.079, 0, 0],
    [length - 0.012, 0.069, 0.074, 0, 0]
  ], {
    radialSegments: 32,
    subdivisions: 2,
    caps: false,
    uvScale: [1.83, 0.4],
    name: 'Denim • turned trouser hem',
    deform(p, u) {
      p.y += Math.sin(u * TAU * 3 + leg.side) * 0.005;
    }
  });

  mesh(hem, materials.get('denimLight'), root);

  mergeStatic(root, { disposeOriginals: true });
  mergeStatic(kneeDetails, { disposeOriginals: true });

  return { root, kneeCap, kneeDetails };
}

function soleOutline(side) {
  return [
    [-0.054, -0.061],
    [-0.062, -0.035],
    [-0.064, 0.022],
    [-0.066, 0.062],
    [-0.075, 0.106],
    [-0.076, 0.152],
    [-0.064, 0.19],
    [-0.042, 0.213],
    [-0.012, 0.224],
    [0.025, 0.221],
    [0.055, 0.205],
    [0.071, 0.18],
    [0.076, 0.143],
    [0.072, 0.099],
    [0.063, 0.055],
    [0.061, 0.01],
    [0.058, -0.036],
    [0.048, -0.062],
    [0.017, -0.07],
    [-0.021, -0.071]
  ].map(([x, z]) => [
    x + side * smooth(0.06, 0.22, z) * 0.009, z
  ]);
}

function buildBoot(leg, materials) {
  const boot = group(`${leg.label} • railway work boot`, leg.foot);
  const upper = group('Boot • oiled leather', boot);
  const sole = group('Boot • sole and welt', boot);
  const details = group('Boot • laces and hardware', boot);
  const side = leg.side;

  const ankle = loft([
    [-0.084, 0.056, 0.062, 0, 0.012],
    [-0.061, 0.064, 0.072, 0, 0.014],
    [-0.029, 0.068, 0.078, 0, 0.009],
    [0.014, 0.064, 0.069, 0, 0],
    [0.047, 0.061, 0.065, 0, -0.004],
    [0.079, 0.062, 0.065, 0, -0.008],
    [0.103, 0.064, 0.066, 0, -0.009],
    [0.117, 0.063, 0.066, 0, -0.009],
    [0.124, 0.057, 0.06, 0, -0.008]
  ], {
    radialSegments: 32,
    subdivisions: 3,
    uvScale: [1.4, 1.5],
    name: 'Boot • ankle shaft',
    deform(p, u, v) {
      const a = u * TAU;

      p.z += Math.sin(v * 24 + a * 2) *
        Math.sin(v * Math.PI) * 0.0026;

      p.x += Math.cos(a * 5 + v * 3) * 0.0014;
    }
  });

  mesh(ankle, materials.get('leatherDark'), upper);

  const vamp = loft([
    [-0.05, 0.041, 0.04, 0, -0.047],
    [-0.027, 0.057, 0.052, 0, -0.051],
    [0.005, 0.063, 0.063, 0, -0.049],
    [0.046, 0.066, 0.065, 0, -0.051],
    [0.085, 0.069, 0.058, 0, -0.058],
    [0.122, 0.072, 0.048, side * 0.002, -0.067],
    [0.158, 0.072, 0.043, side * 0.005, -0.071],
    [0.186, 0.063, 0.04, side * 0.007, -0.073],
    [0.207, 0.043, 0.032, side * 0.008, -0.073],
    [0.217, 0.019, 0.022, side * 0.008, -0.073],
    [0.22, 0, 0, side * 0.008, -0.073]
  ], {
    radialSegments: 34,
    subdivisions: 3,
    power: 0.82,
    uvScale: [1.6, 1.5],
    name: 'Boot • rounded toe and vamp',
    deform(p, u, v) {
      const fold = Math.exp(-Math.pow((p.y - 0.075) / 0.035, 2));

      if (p.z < -0.04) {
        p.z += Math.sin(p.y * 159 + p.x * 13) * fold * 0.0028;
      }
    }
  });

  // Local Y becomes forward Z; the loft's Z axis points downward.
  vamp.rotateX(Math.PI / 2);

  // The profile stores vertical centers directly. Reflect the center
  // contribution so the boot sits below the ankle instead of above it.
  const vp = vamp.getAttribute('position');

  for (let i = 0; i < vp.count; i++) {
    const z = vp.getZ(i);
    const center = lerp(-0.049, -0.073, smooth(0, 0.19, z));

    const currentY = vp.getY(i);
    vp.setY(i, currentY + center * 2);
  }

  vp.needsUpdate = true;
  vamp.computeVertexNormals();
  vamp.computeBoundingSphere();

  mesh(vamp, materials.get('leather'), upper);

  const outline = soleOutline(side);

  function soleLayer(depth, bevel, y, material, name, scale = 1) {
    const shape = outline.map(([x, z]) => [
      x * scale, -(z - 0.07) * scale - 0.07
    ]);

    const geometry = shell(shape, depth, {
      bevel,
      bevelSegments: 3,
      rounded: 0.008,
      curveSegments: 5,
      name
    });

    geometry.rotateX(-Math.PI / 2);
    return part(sole, geometry, material, [0, y, 0]);
  }

  soleLayer(
    0.022, 0.0038, -0.119, materials.get('sole'),
    'Boot • layered rubber sole'
  );

  soleLayer(
    0.009, 0.002, -0.1055, materials.get('leatherDark'),
    'Boot • welt', 1.017
  );

  const heelOutline = [
    [-0.052, 0.063],
    [0.047, 0.063],
    [0.056, 0.043],
    [0.055, -0.013],
    [0.046, -0.026],
    [-0.047, -0.026],
    [-0.057, -0.009],
    [-0.057, 0.041]
  ];

  const heel = shell(heelOutline, 0.019, {
    bevel: 0.003,
    bevelSegments: 3,
    rounded: 0.005,
    name: 'Boot • stacked heel'
  });

  heel.rotateX(-Math.PI / 2);
  part(sole, heel, materials.get('sole'), [0, -0.135, 0]);

  const welt = outline.map(([x, z]) => [
    x * 1.018, -0.101, z
  ]);

  cord(sole, materials.get('leather'), welt, 0.0021, {
    closed: true,
    segments: 55,
    sides: 6,
    name: 'Boot • stitched welt'
  });

  stitch(sole, materials.get('thread'), welt, {
    closed: true,
    normal: [0, 1, 0],
    segments: 65,
    radius: 0.00068,
    stitchLength: 0.0052,
    gap: 0.0032
  });

  const toeLine = [];

  for (let i = 0; i <= 12; i++) {
    const s = i / 12 * 2 - 1;

    toeLine.push([
      s * 0.069 + side * 0.005,
      -0.067 + Math.sqrt(Math.max(0, 1 - s * s)) * 0.045,
      0.145 + 0.01 * s * s
    ]);
  }

  cord(details, materials.get('leatherDark'), toeLine, 0.0018, {
    sides: 5, segments: 22, name: 'Boot • toe cap seam'
  });

  stitch(details, materials.get('threadDark'), toeLine, {
    normal: [0, 1, 0],
    radius: 0.0006,
    segments: 24,
    stitchLength: 0.0052,
    gap: 0.0033
  });

  const tonguePath = [
    [0, 0.084, 0.049],
    [0, 0.049, 0.059],
    [0, 0.006, 0.074],
    [0, -0.017, 0.094],
    [0, -0.027, 0.126]
  ];

  mesh(ribbon(tonguePath, [
    0.05, 0.055, 0.052, 0.049, 0.044
  ], {
    widthAxis: [1, 0, 0],
    thickness: 0.004,
    widthSegments: 5,
    segments: 20,
    fold: 0.002,
    name: 'Boot • padded tongue'
  }), materials.get('leatherDark'), upper);

  const eyeletPairs = [];

  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const y = lerp(0.065, -0.019, t);
    const z = lerp(0.061, 0.113, t);
    const spread = lerp(0.026, 0.032, t);
    const pair = [];

    for (const sign of [-1, 1]) {
      const x = sign * spread;

      const eyelet = ellipticalRing(0.0038, 0.0038, 0.00115, {
        segments: 14,
        sides: 5,
        name: 'Boot • brass eyelet'
      });

      const e = part(details, eyelet, materials.get('brassDark'),
        [x, y, z], [-0.53, 0, 0]
      );

      e.castShadow = false;
      pair.push([x, y, z + 0.0024]);
    }

    eyeletPairs.push(pair);
  }

  for (let i = 0; i < eyeletPairs.length - 1; i++) {
    for (let s = 0; s < 2; s++) {
      const a = eyeletPairs[i][s];
      const b = eyeletPairs[i + 1][1 - s];

      cord(details, materials.get('threadDark'), [
        a,
        [0, (a[1] + b[1]) * 0.5 + 0.002,
          (a[2] + b[2]) * 0.5 + 0.004],
        b
      ], 0.0016, {
        segments: 8,
        sides: 5,
        name: 'Boot • crossed lace'
      });
    }
  }

  for (let i = 0; i < 6; i++) {
    const x = -0.043 + i * 0.016;

    cord(sole, materials.get('leatherDark'), [
      [x, -0.13, 0.086],
      [x + 0.007, -0.132, 0.119],
      [x, -0.13, 0.151]
    ], 0.0025, {
      sides: 5, segments: 5,
      name: 'Boot • worn tread'
    });
  }

  mergeStatic(upper, { disposeOriginals: true });
  mergeStatic(sole, { disposeOriginals: true });
  mergeStatic(details, { disposeOriginals: true });

  return { root: boot, upper, sole, details };
}

function buildLegClothing(leg, materials) {
  const thigh = buildThigh(leg, materials);
  const shin = buildShin(leg, materials);
  const boot = buildBoot(leg, materials);

  const start = leg.hip.position;
  const knee = leg.kneePosition;
  const ankle = leg.anklePosition;

  const thighDirection = new V3().subVectors(knee, start);
  const shinDirection = new V3().subVectors(ankle, knee);

  leg.thigh.position.copy(start);
  leg.shin.position.copy(knee);
  leg.knee.position.copy(knee);
  leg.foot.position.copy(ankle);

  leg.restFoot.copy(ankle);

  setDirection(leg.thigh, thighDirection, Y_AXIS);
  setDirection(leg.shin, shinDirection, Z_AXIS);

  leg.thigh.scale.y = thighDirection.length() / leg.thighLength;
  leg.shin.scale.y = shinDirection.length() / leg.shinLength;

  leg.foot.rotation.set(
    leg.side === RIGHT ? -0.02 : -0.045,
    leg.side * 0.087,
    leg.side * -0.037,
    'YXZ'
  );

  return { thigh, shin, boot };
}

export function buildClothing(materials, skeleton) {
  if (!skeleton?.torso || !skeleton?.pelvis) {
    throw new TypeError('buildClothing requires a seated skeleton.');
  }

  const torso = skeleton.torso;
  const shirtRoot = group('Hollis • checked work shirt', torso);
  const denimRoot = group('Hollis • bib overalls', torso);
  const handwork = group('Hollis • hand sewing', torso);
  const ownedMaterials = [];

  const shirt = mesh(loft(SHIRT_PROFILE, {
    radialSegments: 52,
    subdivisions: 3,
    uvScale: [3.36, 2.12],
    uvOffset: [0.046, 0.063],
    name: 'Hollis • red checked shirt',
    deform: fabricFold
  }), materials.get('flannel'), shirtRoot);

  const waist = buildWaist(skeleton.pelvis, materials);
  const collar = buildCollar(shirtRoot, materials);

  const bibData = makeBibGeometry();

  const bibMaterial = materials.variant('denim', {
    label: 'Hollis • worn bib denim',
    vertexColors: true,
    side: THREE.DoubleSide
  });

  ownedMaterials.push(bibMaterial);

  const bib = mesh(bibData.geometry, bibMaterial, denimRoot);

  const border = [];

  for (let i = 0; i <= 16; i++) {
    const p = bibData.bibPoint(i / 16, 1);
    p.z += 0.0014;
    border.push(p);
  }

  cord(handwork, materials.get('denimLight'), border, 0.0031, {
    segments: 32,
    sides: 7,
    name: 'Overall • top bib hem'
  });

  for (const v of [0.951, 0.984]) {
    const path = [];

    for (let i = 0; i <= 16; i++) {
      const p = bibData.bibPoint(i / 16, v);
      p.z += 0.001;
      path.push(p);
    }

    stitch(handwork, materials.get('thread'), path, {
      segments: 38,
      radius: 0.0007,
      stitchLength: 0.0064,
      gap: 0.0041
    });
  }

  for (const side of [RIGHT, LEFT]) {
    const u = side === RIGHT ? 0 : 1;
    const path = [];

    for (let i = 0; i <= 16; i++) {
      const p = bibData.bibPoint(u, i / 16);
      p.z += 0.0014;
      path.push(p);
    }

    cord(handwork, materials.get('denimLight'), path, 0.0028, {
      segments: 36,
      sides: 6,
      name: 'Overall • reinforced bib edge'
    });

    stitch(handwork, materials.get('thread'), path, {
      segments: 40,
      radius: 0.00074,
      stitchLength: 0.0064,
      gap: 0.0041
    });

    buildStrap(denimRoot, materials, side);

    for (let i = 0; i < 4; i++) {
      const y = 0.14 + i * 0.044;
      const points = [];

      for (let j = 0; j <= 7; j++) {
        const t = j / 7;
        const x = side * lerp(0.216, 0.158, t);

        const yy = y + t * 0.021 +
          Math.sin(t * Math.PI) * 0.008;

        points.push([
          x, yy, shirtFront(x, yy) + 0.005
        ]);
      }

      cord(handwork, materials.get('flannelDark'), points,
        t => Math.sin(t * Math.PI) * 0.003 + 0.0001, {
          sides: 5, segments: 16,
          name: 'Shirt • side gather'
        }
      );
    }
  }

  const pocket = buildPocket(
    handwork, materials, bibData.bibPoint
  );

  const chain = [];

  for (let i = 0; i <= 17; i++) {
    const t = i / 17;
    const x = lerp(-0.15, -0.047, t);
    const y = 0.222 - 0.035 * Math.sin(t * Math.PI);

    chain.push(new V3(
      x, y, shirtFront(x, y) + 0.031
    ));
  }

  // A short watch chain is visible between the pocket and the side seam.
  for (let i = 0; i < chain.length; i++) {
    const link = ellipticalRing(0.0043, 0.0028, 0.00058, {
      segments: 12,
      sides: 4,
      name: 'Pocket watch • chain link'
    });

    const object = mesh(link, materials.get('brass'), handwork);
    object.position.copy(chain[i]);
    object.rotation.set(
      i % 2 ? 0.71 : 0.12,
      0.21,
      Math.cos(i / 17 * Math.PI) * -0.63
    );
    object.castShadow = false;
  }

  const armClothing = skeleton.arms.map(arm => ({
    ...buildUpperSleeve(arm, materials),
    ...buildForearm(arm, materials)
  }));

  const legClothing = skeleton.legs.map(leg =>
    buildLegClothing(leg, materials)
  );

  mergeStatic(shirtRoot, { disposeOriginals: true });
  mergeStatic(denimRoot, { disposeOriginals: true });
  mergeStatic(handwork, { disposeOriginals: true });

  function setDetail(level) {
    handwork.visible = level > 0;

    for (const arm of armClothing) {
      arm.details.visible = level > 0;
    }

    for (const leg of legClothing) {
      leg.boot.details.visible = level > 0;
      leg.shin.kneeDetails.visible = level > 0;
    }
  }

  function dispose() {
    for (const material of ownedMaterials) material.dispose();
  }

  return {
    shirtRoot,
    denimRoot,
    handwork,
    shirt,
    waist,
    collar,
    bib,
    pocket,
    arms: armClothing,
    legs: legClothing,
    setDetail,
    dispose
  };
}

const CHORD_SHAPES = [
  [4, 3, 4, 5, 5],
  [5, 5, 6, 5, 5],
  [7, 6, 7, 8, 5],
  [3, 2, 3, 4, 5],
  [8, 7, 9, 8, 5],
  [5, 4, 5, 6, 5],
  [10, 9, 10, 11, 5],
  [4, 4, 5, 3, 5]
];

const PORCH_ROLL = [
  4, 2, 1, 0, 2, 4, 1, 0,
  3, 1, 2, 0, 4, 2, 0, 1
];

export function createPerformancePose() {
  return {
    time: 0,
    flight: 0,
    wind: 0,
    bank: 0,
    velocityX: 0,
    velocityY: 0,
    aiming: false,
    gazeX: 0.12,
    gazeY: -0.18,
    headYaw: 0.045,
    headPitch: 0.035,
    headRoll: 0,
    squint: 0.09,
    brow: 0,
    unimpressed: 0,
    recoil: 0,
    flinch: 0,
    strum: 0,
    prepare: 0,
    special: 0,
    energy: 0,
    charge: 0,
    pick: 0,
    pickLift: 0,
    pickFollow: 0,
    pickDistance: 0.084,
    string: 2,
    pickingFinger: 1,
    noteVelocity: 0.7,
    noteTime: -100,
    fret: 4,
    chord: 0,
    frets: [4, 3, 4, 5, 5],
    pressure: [0.86, 0.92, 0.87, 0.78, 0],
    fingerPick: [0, 0, 0, 0, 0],
    fingerLift: [0, 0, 0, 0, 0],
    fingerFollow: [0, 0, 0, 0, 0],
    fingerString: [4, 1, 0, 0, 0],
    fingerTimes: [-100, -100, -100, -100, -100],
    gripSlide: 0,
    wristRoll: 0,
    beat: 0,
    breathing: 0,
    snap: false,
    banjo: createBanjoPose()
  };
}

function noteTime(note, fallback) {
  return note?.simulationTime ?? note?.performanceTime ??
    note?.time ?? note?.at ?? note?.t ?? fallback;
}

function noteString(note, fallback = 2) {
  return clamp(
    Math.round(note?.string ?? note?.stringIndex ??
      note?.index ?? fallback),
    0, 4
  );
}

function fingerForString(string) {
  if (string === 4 || string === 3 || string === 2) return 0;
  if (string === 1) return 1;
  return 2;
}

function signedPickMotion(age, velocity) {
  if (age < -0.06 || age > 0.19) return 0;

  const contact = pulse(age, 0.007, 0.046);
  const follow = pulse(age, 0.046, 0.07);

  return (contact - follow * 0.61) * velocity;
}

// The score can deliver both already sounding notes and notes just ahead
// of the transport. Future notes provide the small anticipatory finger lift.
export function updatePickingPose(pose, notes = [], time = 0) {
  const list = Array.isArray(notes)
    ? notes : notes?.notes ?? (notes ? [notes] : []);

  pose.fingerPick ??= [0, 0, 0, 0, 0];
  pose.fingerLift ??= [0, 0, 0, 0, 0];
  pose.fingerFollow ??= [0, 0, 0, 0, 0];
  pose.fingerString ??= [4, 1, 0, 0, 0];
  pose.fingerTimes ??= [-100, -100, -100, -100, -100];
  pose.frets ??= [4, 3, 4, 5, 5];
  pose.pressure ??= [0.9, 0.9, 0.9, 0.9, 0];

  for (let i = 0; i < 5; i++) {
    pose.fingerPick[i] = 0;
    pose.fingerLift[i] = 0;
    pose.fingerFollow[i] = 0;
  }

  const bestAge = [Infinity, Infinity, Infinity];
  let latest = null;
  let latestTime = -Infinity;
  let latestString = pose.string ?? 2;
  let latestVelocity = 0.6;

  for (let i = 0; i < list.length; i++) {
    const note = list[i];

    if (!note || note.muted || note.type === 'drum') continue;

    const t = noteTime(note, time);
    const age = time - t;

    if (age < -0.09 || age > 0.34) continue;

    const string = noteString(note);
    const finger = clamp(
      Math.round(note.finger ?? fingerForString(string)),
      0, 2
    );

    const velocity = clamp(
      note.velocity ?? note.strength ?? 0.78,
      0, 1.6
    );

    const distance = Math.abs(age - 0.009);

    if (distance < bestAge[finger]) {
      bestAge[finger] = distance;

      pose.fingerPick[finger] = signedPickMotion(age, velocity);

      pose.fingerLift[finger] = Math.max(
        pulse(age, -0.026, 0.043) * velocity,
        pulse(age, 0.092, 0.082) * velocity * 0.53
      );

      pose.fingerFollow[finger] =
        pulse(age, 0.049, 0.063) * velocity;

      pose.fingerString[finger] = string;
      pose.fingerTimes[finger] = t;
    }

    if (age >= -0.012 && t > latestTime) {
      latest = note;
      latestTime = t;
      latestString = string;
      latestVelocity = velocity;
    }
  }

  if (latest) {
    pose.string = latestString;
    pose.noteTime = latestTime;
    pose.noteVelocity = latestVelocity;
    pose.pickingFinger = fingerForString(latestString);

    if (latest.chord != null && Number.isFinite(latest.chord)) {
      pose.chord = Math.abs(Math.floor(latest.chord)) % CHORD_SHAPES.length;
    }

    if (latest.fret != null && Number.isFinite(latest.fret)) {
      pose.fret = clamp(Math.round(latest.fret), 1, 17);
    }
  }

  const currentFinger = pose.pickingFinger ?? 1;

  pose.pick = pose.fingerPick[currentFinger] ?? 0;
  pose.pickLift = pose.fingerLift[currentFinger] ?? 0;
  pose.pickFollow = pose.fingerFollow[currentFinger] ?? 0;

  const chord = CHORD_SHAPES[
    Math.abs(Math.floor(pose.chord ?? 0)) % CHORD_SHAPES.length
  ];

  const shift = clamp(
    Math.round((pose.fret ?? chord[0]) - chord[0]),
    -3, 8
  );

  for (let i = 0; i < 4; i++) {
    pose.frets[i] = clamp(chord[i] + shift, 1, 20);

    pose.pressure[i] = clamp(
      0.82 + 0.105 * Math.sin(time * 3.7 + i * 1.48) -
      (pose.gripSlide ?? 0) * 0.48,
      0.12, 1
    );
  }

  pose.frets[4] = 5;
  pose.pressure[4] = 0;

  pose.wristRoll =
    Math.sin(time * 5.5 + 0.3) * 0.018 +
    pose.pick * 0.055 -
    pose.pickFollow * 0.036;

  return pose;
}

function makePerformanceState() {
  return {
    time: 0,
    recoil: { value: 0, velocity: 0 },
    shoulder: { value: 0, velocity: 0 },
    strum: { value: 0, velocity: 0 },
    chair: { value: 0, velocity: 0 },
    slide: { value: 0, velocity: 0 },
    gazeX: 0.12,
    gazeY: -0.18,
    flight: 0,
    bank: 0,
    flinch: 0,
    lastNote: -100,
    lastStrum: -100,
    lastHit: -100,
    lastRollStep: -1,
    lastChord: 0,
    lastFret: 4,
    gripX: 0.53,
    pickString: 2,
    noteEnergy: 0,
    fingerRecoil: 0,
    aimPitch: 0,
    aimYaw: 0,
    initialized: false
  };
}

function getFrameDelta(frame) {
  if (typeof frame === 'number') return frame;

  return frame?.simulationDelta ??
    frame?.delta ??
    frame?.dt ??
    frame?.frameDelta ??
    1 / 60;
}

function getFrameTime(pose, frame, previous, dt) {
  return pose.time ??
    pose.simulationTime ??
    frame?.simulationTime ??
    frame?.time ??
    previous + dt;
}

function makeHandTargets() {
  return Array.from({ length: 5 }, () => new V3());
}

function makeHandWork() {
  return {
    targets: makeHandTargets(),
    wrist: new V3(),
    contact: new V3(),
    offset: new V3(),
    inverseInstrument: new M4(),
    instrumentMatrix: new M4(),
    instrumentQ: new Q(),
    handQ: new Q(),
    localQ: new Q(),
    rotation: new THREE.Euler(),
    curvature: [0.6, 0.6, 0.6, 0.6, 0.6]
  };
}

function transformHandToBody(arm, hand, instrument, work) {
  instrument.updateMatrix();

  work.instrumentMatrix.copy(instrument.matrix);
  work.instrumentQ.copy(instrument.quaternion);

  work.wrist.applyMatrix4(work.instrumentMatrix);

  for (const target of work.targets) {
    target.applyMatrix4(work.instrumentMatrix);
  }

  work.handQ.multiplyQuaternions(
    work.instrumentQ, work.localQ
  );

  const result = solveArm(
    arm, work.wrist, arm.pole, 1
  );

  hand.root.position.copy(result.wrist);
  hand.root.quaternion.copy(work.handQ);

  hand.solveTargets(work.targets, work.curvature, 1);
}

function updatePickingHand(
  arm, hand, instrument, banjo, pose, time, work
) {
  const strum = saturate(pose.strum ?? 0);
  const prepare = saturate(pose.prepare ?? 0);
  const recoil = saturate(pose.recoil ?? 0);
  const lift = pose.pickLift ?? 0;

  const strumAge = time - (pose.strumTime ?? -100);

  const sweepPosition = strumAge >= 0 && strumAge < 0.34
    ? lerp(0.064, -0.075, smoother(0.012, 0.245, strumAge))
    : -strum * 0.035;

  work.wrist.set(
    -0.127 + 0.005 * Math.sin(time * 4.4) - recoil * 0.008,
    0.099 + pose.pick * 0.004 +
      prepare * 0.049 + sweepPosition * strum,
    0.132 + lift * 0.009 + prepare * 0.034 +
      strum * 0.017
  );

  work.rotation.set(
    -0.18 - lift * 0.055 + prepare * 0.13,
    0.085 + recoil * 0.042,
    -2.195 + pose.wristRoll - strum * 0.17,
    'ZXY'
  );

  work.localQ.setFromEuler(work.rotation);

  const baseDistances = [0.074, 0.089, 0.097, 0.103, 0.096];
  const restingStrings = [4, 1, 0, 0, 0];

  for (let i = 0; i < 3; i++) {
    const string = clamp(
      Math.round(pose.fingerString?.[i] ?? restingStrings[i]),
      0, 4
    );

    const contact = pose.fingerPick?.[i] ?? 0;
    const recovery = pose.fingerFollow?.[i] ?? 0;
    const raised = pose.fingerLift?.[i] ?? 0;

    const distance = baseDistances[i] +
      Math.sin(time * 4.2 + i) * 0.0017;

    banjo.getStringPointLocal(string, distance, work.targets[i]);

    const target = work.targets[i];

    const inactive = saturate(
      Math.abs(time - (pose.fingerTimes?.[i] ?? -100)) / 0.17
    );

    const side = i === 0 ? -1 : 1;

    target.y += side *
      (inactive * 0.004 + recovery * 0.009 - contact * 0.0025);

    target.z +=
      0.0027 +
      inactive * 0.006 +
      raised * 0.011 +
      recovery * 0.004 -
      Math.max(0, contact) * 0.0022 +
      prepare * 0.022;

    target.x +=
      (i === 0 ? -0.004 : 0.002) +
      recovery * 0.003;

    if (strum > 0) {
      target.y = lerp(
        target.y,
        sweepPosition + (1 - i) * 0.012,
        strum
      );

      target.z += strum * 0.003;
      target.x += strum * 0.012;
    }

    work.curvature[i] = clamp(
      0.57 + contact * 0.23 - raised * 0.25 +
      (i === 0 ? -0.16 : 0.08),
      0.16, 0.98
    );
  }

  // Bluegrass players commonly plant the ring and little fingers on the
  // head. These two contacts stabilize the wrist through fast thumb rolls.
  work.targets[3].set(
    0.011 + strum * 0.009,
    -0.049 + strum * sweepPosition * 0.35,
    0.0495 + prepare * 0.026 + strum * 0.01
  );

  work.targets[4].set(
    -0.011 + strum * 0.008,
    -0.071 + strum * sweepPosition * 0.28,
    0.049 + prepare * 0.031 + strum * 0.012
  );

  work.curvature[3] = 0.84;
  work.curvature[4] = 0.91;

  transformHandToBody(arm, hand, instrument, work);
}

function updateFrettingHand(
  arm, hand, instrument, banjo, pose, performance, time, dt, work
) {
  const frets = pose.frets;
  const pressure = pose.pressure;
  const count = 4;

  let center = 0;

  for (let i = 0; i < count; i++) {
    center += banjo.getFretX(frets[i]);
  }

  center /= count;

  const targetGrip = center + 0.007;

  performance.gripX = pose.snap || dt === 0
    ? targetGrip
    : damp(performance.gripX, targetGrip, 24, dt);

  const gripX = performance.gripX;

  const vibrato = Math.sin(time * 24.1) *
    (0.0009 + performance.noteEnergy * 0.00065);

  work.wrist.set(
    gripX + 0.003,
    -0.139 + Math.sin(time * 2.1) * 0.003,
    0.111 + Math.sin(time * 2.78 + 0.2) * 0.003
  );

  work.rotation.set(
    -0.28 + Math.sin(time * 3.3) * 0.022,
    -0.16,
    0.075 + pose.gripSlide * 0.07,
    'ZXY'
  );

  work.localQ.setFromEuler(work.rotation);

  // The thumb braces the back of the neck. The remaining four tips land
  // just behind their selected fret wires, not on top of the metal.
  work.targets[0].set(
    gripX + 0.035,
    -0.004,
    0.021
  );

  work.curvature[0] = 0.33;

  const assignments = [
    { finger: 1, string: 1 },
    { finger: 2, string: 0 },
    { finger: 3, string: 2 },
    { finger: 4, string: 3 }
  ];

  for (const assignment of assignments) {
    const index = assignment.finger;
    const string = assignment.string;

    const fret = clamp(frets[string], 1, banjo.fretCount);
    const target = work.targets[index];

    banjo.getFretPointLocal(string, fret, target);

    const previousX = banjo.getFretX(fret - 1);
    const currentX = banjo.getFretX(fret);

    const behind = Math.min(
      0.009,
      (previousX - currentX) * 0.32
    );

    target.x += behind + vibrato;

    // Only the unpressed portion of the lift releases the string.
    const released = 1 - saturate(pressure[string]);

    target.z += 0.0021 + released * 0.013;
    target.y += Math.sin(time * 17.3 + index) * 0.00055;

    work.curvature[index] = clamp(
      0.81 - released * 0.35 + (index === 4 ? 0.11 : 0),
      0.3, 1
    );
  }

  transformHandToBody(arm, hand, instrument, work);
}

function updateFoot(leg, performance, pose, time) {
  const beat = pose.beat ?? time * 3;
  const phase = beat * TAU + (leg.side === RIGHT ? 0 : 0.57);

  const tap = leg.side === RIGHT
    ? Math.pow(Math.max(0, Math.sin(phase)), 3)
    : Math.pow(Math.max(0, Math.sin(phase * 0.5)), 3) * 0.37;

  const speed = saturate(performance.flight);
  const basePitch = leg.side === RIGHT ? -0.02 : -0.045;
  const tilt = tap * (0.106 - speed * 0.039);

  leg.foot.position.copy(leg.restFoot);
  leg.foot.position.y += tap * 0.007 + speed * 0.006;

  leg.foot.rotation.set(
    basePitch - tilt + speed * 0.047,
    leg.side * (0.087 + speed * 0.036),
    leg.side * -0.037 +
      Math.sin(time * 3.4) * speed * 0.009,
    'YXZ'
  );
}

function resolveWindAmount(wind) {
  if (typeof wind === 'number') return wind;
  return wind?.strength ?? wind?.speed ?? wind?.amount ?? 0;
}

function readTargetGaze(pose, performance) {
  const source = pose.gaze ?? pose.look;

  let x = pose.gazeX ?? source?.x ?? source?.[0];
  let y = pose.gazeY ?? source?.y ?? source?.[1];

  const target = pose.target ?? pose.aimTarget;

  if (target && !target.isObject3D) {
    const ox = pose.heroX ?? pose.position?.x ?? 0;
    const oy = pose.heroY ?? pose.position?.y ?? 0;

    const dx = (target.x ?? target[0] ?? ox) - ox;
    const dy = (target.y ?? target[1] ?? oy) - oy;

    if (x == null) {
      x = clamp(dx / Math.max(1.3, Math.hypot(dx, dy)), -1, 1);
    }

    if (y == null) {
      y = clamp(dy / Math.max(1, Math.abs(dx) * 0.55), -1, 1);
    }
  }

  return {
    x: clamp(x ?? (pose.aiming ? 0.83 : 0.14), -1, 1),
    y: clamp(y ?? (pose.aiming ? 0 : -0.22), -1, 1)
  };
}

export function buildHollis(materials, options = {}) {
  if (!materials?.get) {
    throw new TypeError('buildHollis requires the material library.');
  }

  const seed = options.seed ?? 0x19040917;
  const rng = createRandom(seed);

  const root = dynamic('Hollis Rusk • retired railway surveyor');
  const skeleton = makeSkeleton(root);

  const clothing = buildClothing(materials, skeleton);

  const head = buildHead(materials, {
    seed: rng.fork('Hollis face').seed,
    quality: options.quality,
    detail: options.detail
  });

  skeleton.neck.add(head.root);

  const beard = buildBeard(
    head.beardAnchors,
    materials,
    rng.fork('Hollis winter beard').seed
  );

  const banjo = buildBanjo(materials, {
    seed: rng.fork('Evening Freight').seed,
    quality: options.quality,
    detail: options.detail
  });

  skeleton.instrument.add(banjo.root);

  skeleton.instrument.position.copy(DEFAULT_BANJO_POSITION);
  skeleton.instrument.rotation.copy(DEFAULT_BANJO_ROTATION);

  const rightHand = buildHand(RIGHT, materials);
  const leftHand = buildHand(LEFT, materials);

  skeleton.torso.add(rightHand.root);
  skeleton.torso.add(leftHand.root);

  skeleton.rightArm.hand = rightHand;
  skeleton.leftArm.hand = leftHand;

  const hands = [rightHand, leftHand];
  hands.right = rightHand;
  hands.left = leftHand;

  const anchors = {
    root,
    origin: mark(root, 'Hollis • floor origin', [0, 0, 0]),
    seat: mark(root, 'Hollis • chair seat', [0, SEAT_Y, -0.035]),
    hip: skeleton.pelvis,
    torso: skeleton.torso,
    chest: mark(skeleton.torso, 'Hollis • chest', [0, 0.387, 0.115]),
    center: mark(root, 'Hollis • composition center', [0, 0.904, 0.102]),
    focus: mark(root, 'Hollis • full-figure focus', [0, 0.927, 0.114]),
    shoulders: skeleton.shoulders,
    neck: skeleton.neck,
    head: head.root,
    face: head.focusAnchor,
    eyes: head.focusAnchor,
    nose: head.noseAnchor,
    hat: head.hat.root,
    crown: mark(head.hat.root, 'Hollis • hat crown', [0, 0.181, -0.02]),
    brim: mark(head.hat.root, 'Hollis • hat brim', [0, -0.026, 0.278]),
    beard: beard.root,
    beardTip: beard.guideTip,
    instrument: skeleton.instrument,
    banjo: banjo.drumAnchor,
    drum: banjo.drumAnchor,
    bridge: banjo.bridge,
    picking: banjo.pickingAnchor,
    fret: banjo.neckAnchor,
    muzzle: banjo.muzzle,
    rightWrist: skeleton.rightArm.wrist,
    leftWrist: skeleton.leftArm.wrist,
    pickingHand: rightHand.root,
    frettingHand: leftHand.root,
    rightFoot: skeleton.rightLeg.foot,
    leftFoot: skeleton.leftLeg.foot
  };

  anchors.hero = anchors.focus;
  anchors.heroFocus = anchors.focus;
  anchors.heroFace = anchors.face;
  anchors.banjoMuzzle = anchors.muzzle;

  const pose = createPerformancePose();
  const performance = makePerformanceState();

  const pickingWork = makeHandWork();
  const frettingWork = makeHandWork();

  const events = [];
  const notes = [];
  const scoreKeys = new Map();

  const gazeWorld = new V3();
  const headPose = {};
  const beardPose = {};

  let currentDetail = 2;
  let disposed = false;
  let noteSequence = 0;

  let lastMusicTime = -Infinity;
  let lastExplicitMusicTime = -Infinity;

  function queueNote(event, t, source = 'game') {
    const string = noteString(event, performance.pickString);
    const velocity = clamp(
      event.velocity ?? event.strength ?? event.power ?? 0.83,
      0, 1.65
    );

    const note = {
      id: event.id ?? ++noteSequence,
      source,
      string,
      velocity,
      time: t,
      fret: event.fret,
      chord: event.chord,
      finger: event.finger,
      sounded: false,
      combat: source === 'combat'
    };

    events.push(note);

    if (events.length > 96) events.shift();
    return note;
  }

  function triggerNote(note) {
    if (note.sounded) return;

    note.sounded = true;

    banjo.pluck(note.string, note.velocity, note.time);

    performance.pickString = note.string;
    performance.lastNote = note.time;
    performance.noteEnergy = Math.max(
      performance.noteEnergy, note.velocity
    );

    performance.fingerRecoil = Math.min(
      1.5,
      performance.fingerRecoil + note.velocity * 0.37
    );

    if (note.combat) {
      performance.recoil.velocity += note.velocity * 1.04;
      performance.shoulder.velocity += note.velocity * 0.12;
    }
  }

  function perform(event = {}) {
    if (disposed || !event) return;

    if (typeof event === 'string') event = { type: event };

    const type = String(
      event.type ?? event.kind ?? event.name ?? 'note'
    ).toLowerCase();

    const t = Number.isFinite(event.simulationTime)
      ? event.simulationTime
      : Number.isFinite(event.time)
        ? event.time
        : performance.time;

    const velocity = clamp(
      event.velocity ?? event.strength ?? event.power ?? 1,
      0, 2
    );

    if ([
      'shot', 'fire', 'firenote', 'fire_note', 'hero_shot',
      'heroshot', 'player_shot', 'note_fired', 'notefired'
    ].includes(type)) {
      const note = queueNote(event, t, 'combat');

      if (t <= performance.time + 0.001) triggerNote(note);
      return;
    }

    if ([
      'note', 'pluck', 'pick', 'banjo', 'music',
      'music_note', 'picking', 'musicnote'
    ].includes(type)) {
      const note = queueNote(event, t, 'music');
      lastExplicitMusicTime = performance.time;

      if (t <= performance.time + 0.001) triggerNote(note);
      return;
    }

    if ([
      'special', 'longrest', 'long_rest', 'strum',
      'special_start', 'specialstart', 'specialactivated'
    ].includes(type)) {
      performance.lastStrum = t;
      performance.strum.velocity += 5.1 * velocity;
      performance.shoulder.velocity += 0.88 * velocity;
      performance.recoil.velocity += 2.6 * velocity;

      for (let i = 0; i < 5; i++) {
        queueNote({
          string: 4 - i,
          velocity: 1.1 + i * 0.085,
          fret: pose.fret,
          chord: pose.chord
        }, t + i * 0.018, 'combat');
      }

      return;
    }

    if ([
      'hit', 'hurt', 'damage', 'hero_hit',
      'herohit', 'hero_damage', 'herodamage'
    ].includes(type)) {
      performance.lastHit = t;
      performance.flinch = Math.max(performance.flinch, 0.81 * velocity);
      performance.shoulder.velocity -= 0.62 * velocity;
      return;
    }

    if ([
      'launch', 'tug', 'snag', 'boost', 'hook_latched'
    ].includes(type)) {
      performance.chair.velocity += 0.72 * velocity;
      performance.shoulder.velocity -= 0.61 * velocity;
      return;
    }

    if (event.string != null || event.stringIndex != null) {
      const note = queueNote(event, t, event.combat ? 'combat' : 'music');
      if (t <= performance.time + 0.001) triggerNote(note);
    }
  }

  function gatherMusic(inputPose, frame, time) {
    const incoming = inputPose.musicEvents ??
      inputPose.pickingEvents ??
      frame?.musicEvents ??
      frame?.pickingEvents;

    let hasMusic = false;

    if (Array.isArray(incoming) && incoming.length) {
      const transport = inputPose.musicTime ??
        frame?.musicTime ??
        frame?.presentationTime ??
        time;

      for (const event of incoming) {
        if (!event || event.muted || event.type === 'drum') continue;

        const string = noteString(event);
        const musicalTime = event.presentationTime ??
          event.musicTime ?? event.time ?? event.at ?? transport;

        const t = event.simulationTime ??
          (time + (musicalTime - transport));

        if (t < time - 0.34 || t > time + 0.1) continue;

        const key = event.id != null
          ? `id:${event.id}:${Math.round(musicalTime * 1000)}`
          : `${Math.round(musicalTime * 1000)}:${string}`;

        hasMusic = true;

        if (scoreKeys.has(key)) continue;

        scoreKeys.set(key, time);
        queueNote(event, t, 'music');
      }

      if (hasMusic) {
        lastMusicTime = time;
        lastExplicitMusicTime = time;
      }
    }

    // Sound unlock is optional, but Hollis never stops playing. The same
    // alternating thumb pattern remains visible in a muted browser.
    if (!hasMusic && time - lastExplicitMusicTime > 0.32 &&
      inputPose.autoPick !== false && !inputPose.silent) {
      const flight = inputPose.flight ?? 0;
      const interval = flight > 0.34 ? 1 / 9 : 1 / 6;
      const currentStep = Math.floor(time / interval + 0.00001);

      if (performance.lastRollStep !== currentStep) {
        performance.lastRollStep = currentStep;

        const string = PORCH_ROLL[
          ((currentStep % PORCH_ROLL.length) + PORCH_ROLL.length) %
          PORCH_ROLL.length
        ];

        const t = currentStep * interval;

        if (Math.abs(t - performance.lastNote) > 0.045) {
          queueNote({
            string,
            velocity: 0.58 +
              (currentStep % 4 === 0 ? 0.24 : 0) +
              Math.sin(currentStep * 2.11) * 0.065,
            chord: Math.floor(currentStep / 8) % CHORD_SHAPES.length
          }, t, 'silent-roll');
        }
      }
    }

    notes.length = 0;

    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i];

      if (event.time <= time + 0.0001 && !event.sounded) {
        triggerNote(event);
      }

      if (event.time < time - 0.43) {
        events.splice(i, 1);
        continue;
      }

      if (event.time <= time + 0.095) {
        notes.push(event);
      }
    }

    if (scoreKeys.size > 96) {
      for (const [key, t] of scoreKeys) {
        if (time - t > 2.5) scoreKeys.delete(key);
      }
    }
  }

  function updatePerformance(inputPose, frame, time, dt) {
    const snap = !performance.initialized ||
      inputPose.snap || dt === 0;

    const action = inputPose.action ??
      inputPose.hero ??
      inputPose.cue?.hero ??
      frame?.presentation?.cue?.hero ??
      'picking';

    const flight = clamp(
      inputPose.flight ??
      frame?.presentation?.flight ??
      frame?.flight ?? 0,
      0, 2
    );

    const wind = inputPose.wind ??
      frame?.presentation?.wind ??
      flight;

    const aiming = Boolean(
      inputPose.aiming ??
      (action === 'aim' || inputPose.fire)
    );

    const gaze = readTargetGaze(
      { ...inputPose, aiming }, performance
    );

    const bankTarget = clamp(
      inputPose.bank ??
      inputPose.roll ??
      0,
      -0.62, 0.62
    );

    if (snap) {
      performance.flight = flight;
      performance.bank = bankTarget;
      performance.gazeX = gaze.x;
      performance.gazeY = gaze.y;
      performance.initialized = true;
    } else {
      performance.flight = damp(performance.flight, flight, 6.8, dt);
      performance.bank = dampAngle(performance.bank, bankTarget, 10.1, dt);
      performance.gazeX = damp(
        performance.gazeX, gaze.x, aiming ? 21 : 8, dt
      );
      performance.gazeY = damp(
        performance.gazeY, gaze.y, aiming ? 20 : 8.5, dt
      );
    }

    performance.noteEnergy *= Math.exp(-dt * 6.8);
    performance.fingerRecoil *= Math.exp(-dt * 13.5);
    performance.flinch *= Math.exp(-dt * 9.7);

    spring(performance.recoil, 0, 6.25, 0.72, dt);
    spring(performance.shoulder, 0, 3.05, 0.67, dt);
    spring(performance.strum, 0, 3.5, 0.68, dt);
    spring(performance.chair, 0, 2.1, 0.62, dt);

    const strumAge = time - performance.lastStrum;
    const manualStrum = strumAge >= 0 && strumAge < 0.57
      ? smooth(0, 0.044, strumAge) *
        (1 - smooth(0.22, 0.54, strumAge))
      : 0;

    const breathe = Math.sin(time * 1.67 + 0.41);
    const lookDown = action === 'picking' && flight < 0.4;

    pose.time = time;
    pose.snap = snap;
    pose.flight = performance.flight;
    pose.wind = wind;
    pose.bank = performance.bank;
    pose.velocityX = inputPose.velocityX ?? inputPose.vx ?? 0;
    pose.velocityY = inputPose.velocityY ?? inputPose.vy ?? 0;
    pose.aiming = aiming;
    pose.action = action;
    pose.hero = action;
    pose.breathing = breathe;

    pose.gazeX = performance.gazeX;
    pose.gazeY = performance.gazeY;

    pose.unimpressed = inputPose.unimpressed ??
      (action === 'squint' ? 1 : 0);

    pose.headYaw = inputPose.headYaw ??
      (performance.gazeX * (aiming ? 0.46 : 0.33) +
        Math.sin(time * 0.61 + 1.3) * 0.018);

    pose.headPitch = inputPose.headPitch ??
      (-performance.gazeY * 0.263 +
        breathe * 0.012 +
        pose.unimpressed * 0.027 -
        performance.flight * 0.019 +
        (lookDown ? 0.018 : 0));

    pose.headRoll = inputPose.headRoll ??
      (-performance.gazeX * 0.043 -
        performance.bank * 0.24 +
        Math.sin(time * 0.74) * 0.009);

    pose.squint = saturate(
      inputPose.squint ??
      (0.087 + resolveWindAmount(wind) * 0.17 +
        pose.unimpressed * 0.49)
    );

    pose.brow = clamp(
      inputPose.brow ??
      (pose.unimpressed * 0.18 - pose.squint * 0.17),
      -1, 1
    );

    pose.flinch = saturate(
      (inputPose.flinch ?? 0) + performance.flinch
    );

    pose.recoil = saturate(
      (inputPose.recoil ?? 0) +
      Math.abs(performance.recoil.value) * 9.2
    );

    pose.prepare = saturate(
      inputPose.prepare ??
      (action === 'prepare' ? 1 : 0)
    );

    pose.strum = saturate(
      Math.max(
        inputPose.strum ?? 0,
        manualStrum,
        Math.max(0, performance.strum.value) * 1.8
      )
    );

    pose.strumTime = performance.lastStrum;

    pose.special = saturate(
      inputPose.special ?? inputPose.specialAmount ?? pose.strum
    );

    pose.charge = saturate(
      inputPose.chargeNormalized ??
      ((inputPose.charge ?? 0) > 1
        ? inputPose.charge / 100
        : inputPose.charge ?? 0)
    );

    pose.energy = clamp(
      Math.max(
        inputPose.energy ?? 0,
        performance.noteEnergy * 0.48,
        pose.special
      ),
      0, 2
    );

    pose.beat = inputPose.beat ??
      frame?.beat ?? time * 3;

    const step = Math.max(0, Math.floor(time * 0.75));
    const chord = inputPose.chord ??
      Math.floor(step / 2) % CHORD_SHAPES.length;

    const chordIndex = typeof chord === 'number'
      ? Math.abs(Math.floor(chord)) % CHORD_SHAPES.length
      : performance.lastChord;

    const desiredFret = clamp(
      Math.round(
        inputPose.fret ??
        CHORD_SHAPES[chordIndex][0]
      ),
      1, 17
    );

    if (chordIndex !== performance.lastChord ||
      desiredFret !== performance.lastFret) {
      performance.slide.value = 1;
      performance.slide.velocity = 0;
      performance.lastChord = chordIndex;
      performance.lastFret = desiredFret;
    }

    spring(performance.slide, 0, 4.7, 0.8, dt);

    pose.gripSlide = saturate(performance.slide.value);
    pose.chord = chordIndex;
    pose.fret = desiredFret;
    pose.pickDistance = inputPose.pickDistance ?? 0.084;

    updatePickingPose(pose, notes, time);

    if (inputPose.frets) {
      for (let i = 0; i < 5; i++) {
        pose.frets[i] = clamp(
          inputPose.frets[i] ?? pose.frets[i], 0, 22
        );
      }
    }

    if (inputPose.pressure) {
      for (let i = 0; i < 5; i++) {
        pose.pressure[i] = saturate(
          inputPose.pressure[i] ?? pose.pressure[i]
        );
      }
    }

    if (inputPose.string != null) {
      pose.string = clamp(Math.round(inputPose.string), 0, 4);
    }

    pose.banjo.time = time;
    pose.banjo.snap = snap;
    pose.banjo.string = pose.string;
    pose.banjo.fret = pose.fret;
    pose.banjo.chord = pose.chord;
    pose.banjo.frets = pose.frets;
    pose.banjo.pressure = pose.pressure;
    pose.banjo.pick = pose.pick;
    pose.banjo.pickDistance = pose.pickDistance;
    pose.banjo.energy = pose.energy;
    pose.banjo.recoil = pose.recoil;
    pose.banjo.strum = pose.strum;
    pose.banjo.special = pose.special;
    pose.banjo.charge = pose.charge;
  }

  function animateBody(inputPose, time, dt) {
    const speed = saturate(pose.flight);
    const breathing = pose.breathing;
    const roll = pose.bank;
    const velocityY = clamp(pose.velocityY, -6.5, 6.5);

    const torso = skeleton.torso;
    const pelvis = skeleton.pelvis;

    const rocking = Math.sin(time * 1.17 + 0.7) *
      (1 - speed) * 0.012;

    const bodyYaw = inputPose.bodyYaw ??
      lerp(0.035, 0.102, speed) +
      pose.gazeX * 0.043;

    const bodyPitch = inputPose.bodyPitch ??
      (-0.055 + rocking -
        speed * 0.047 +
        velocityY * 0.005 +
        performance.shoulder.value * 0.14 +
        pose.flinch * 0.022);

    const bodyRoll = inputPose.bodyRoll ??
      (-roll * 0.37 -
        pose.strum * 0.032 +
        Math.sin(time * 1.21) * 0.006);

    pelvis.position.set(
      0,
      HIP_Y + breathing * 0.002,
      -0.035 + performance.chair.value * 0.012
    );

    pelvis.rotation.set(
      performance.chair.value * 0.034,
      0,
      -roll * 0.07
    );

    torso.position.set(
      -pose.flinch * 0.003,
      breathing * 0.0038,
      breathing * 0.002 +
        performance.shoulder.value * 0.009 -
        pose.recoil * 0.003
    );

    torso.rotation.set(bodyPitch, bodyYaw, bodyRoll, 'YXZ');

    skeleton.neck.position.set(
      0,
      NECK_Y + breathing * 0.002,
      0.041 + Math.sin(time * 1.67 + 0.19) * 0.0025
    );

    for (const arm of skeleton.arms) {
      const side = arm.side;
      const picking = side === RIGHT;

      arm.shoulder.position.set(
        side * SHOULDER_X,
        SHOULDER_Y +
          breathing * 0.0022 +
          (picking ? pose.prepare * 0.022 : 0) +
          performance.shoulder.value * 0.012,
        SHOULDER_Z +
          (picking ? pose.strum * 0.011 : 0)
      );

      arm.pole.set(
        side * (picking ? 0.555 : 0.501),
        picking
          ? 0.217 + pose.prepare * 0.076 + pose.strum * 0.022
          : 0.126 + pose.gripSlide * 0.011,
        picking
          ? 0.163 + pose.strum * 0.018
          : 0.103 + pose.flight * 0.009
      );
    }

    const aimPitch = inputPose.instrumentPitch ??
      (pose.aiming ? pose.gazeY * 0.119 : 0);

    const aimYaw = inputPose.instrumentYaw ??
      (pose.aiming ? pose.gazeX * 0.022 : 0);

    if (pose.snap) {
      performance.aimPitch = aimPitch;
      performance.aimYaw = aimYaw;
    } else {
      performance.aimPitch = damp(
        performance.aimPitch, aimPitch, 10.6, dt
      );

      performance.aimYaw = damp(
        performance.aimYaw, aimYaw, 9.4, dt
      );
    }

    const instrument = skeleton.instrument;

    instrument.position.copy(DEFAULT_BANJO_POSITION);

    instrument.position.x +=
      Math.sin(time * 1.41) * 0.0023 -
      pose.recoil * 0.009 -
      pose.strum * 0.005;

    instrument.position.y +=
      breathing * 0.0022 +
      pose.prepare * 0.008 +
      pose.strum * 0.01;

    instrument.position.z +=
      Math.cos(time * 1.31) * 0.0026 +
      pose.strum * 0.015;

    instrument.rotation.set(
      DEFAULT_BANJO_ROTATION.x +
        Math.sin(time * 1.7) * 0.008 +
        pose.strum * 0.037,
      DEFAULT_BANJO_ROTATION.y +
        performance.aimYaw +
        pose.recoil * 0.015,
      DEFAULT_BANJO_ROTATION.z +
        performance.aimPitch +
        Math.sin(time * 1.31 + 0.9) * 0.009 +
        pose.prepare * 0.024 -
        pose.strum * 0.037,
      'YXZ'
    );

    for (const leg of skeleton.legs) {
      updateFoot(leg, performance, pose, time);
    }
  }

  function animateHead(inputPose, time, dt) {
    const torsoYaw = skeleton.torso.rotation.y;
    const torsoPitch = skeleton.torso.rotation.x;

    headPose.time = time;
    headPose.snap = pose.snap;
    headPose.flight = pose.flight;
    headPose.wind = pose.wind;
    headPose.aiming = pose.aiming;
    headPose.hero = pose.hero;
    headPose.action = pose.action;
    headPose.unimpressed = pose.unimpressed;
    headPose.squint = pose.squint;
    headPose.brow = pose.brow;

    headPose.headYaw = pose.headYaw - torsoYaw * 0.43;
    headPose.headPitch = pose.headPitch - torsoPitch * 0.46;
    headPose.headRoll = pose.headRoll;

    headPose.gazeX = pose.gazeX;
    headPose.gazeY = pose.gazeY;
    headPose.blink = inputPose.blink;
    headPose.jawOpen = inputPose.jawOpen;

    headPose.recoil = pose.recoil;
    headPose.flinch = pose.flinch;
    headPose.strum = pose.strum;

    const target = inputPose.lookAt ??
      inputPose.targetWorld ??
      inputPose.worldGaze;

    if (target) {
      if (target.isObject3D) {
        target.getWorldPosition(gazeWorld);
      } else {
        setPoint(gazeWorld, target);
      }

      headPose.lookAt = gazeWorld;
    } else {
      headPose.lookAt = null;
    }

    head.update(headPose, dt);

    beardPose.time = time;
    beardPose.snap = pose.snap;
    beardPose.flight = pose.flight;
    beardPose.bank = pose.bank;
    beardPose.velocityY = pose.velocityY;
    beardPose.headYaw = head.expression.yaw;
    beardPose.recoil = pose.recoil;
    beardPose.strum = pose.strum;

    beard.update(beardPose, pose.wind, dt);
  }

  function update(inputPose = {}, frame = {}) {
    if (disposed) return;

    const delta = getFrameDelta(frame);

    const dt = clamp(Number.isFinite(delta) ? delta : 0, 0, 0.125);

    const time = getFrameTime(
      inputPose, frame, performance.time, dt
    );

    if (time + 0.001 < performance.time) {
      reset(false);
    }

    performance.time = time;

    gatherMusic(inputPose, frame, time);
    updatePerformance(inputPose, frame, time, dt);
    animateBody(inputPose, time, dt);

    banjo.update(pose.banjo, time, dt);

    updatePickingHand(
      skeleton.rightArm,
      rightHand,
      skeleton.instrument,
      banjo,
      pose,
      time,
      pickingWork
    );

    updateFrettingHand(
      skeleton.leftArm,
      leftHand,
      skeleton.instrument,
      banjo,
      pose,
      performance,
      time,
      dt,
      frettingWork
    );

    // Update the parent transforms before converting an opponent's world
    // position into the head's neck-relative gaze coordinates.
    root.updateWorldMatrix(true, false);
    skeleton.pelvis.updateMatrixWorld(true);

    animateHead(inputPose, time, dt);

    root.updateMatrixWorld(true);
  }

  function setDetail(level) {
    currentDetail = clamp(
      Math.round(typeof level === 'object' ? level.level ?? 2 : level),
      0, 2
    );

    head.setDetail(currentDetail);
    beard.setDetail(currentDetail);
    banjo.setDetail(currentDetail);
    clothing.setDetail(currentDetail);

    for (const hand of hands) hand.setDetail(currentDetail);
  }

  function reset(applyPose = true) {
    if (disposed) return;

    events.length = 0;
    notes.length = 0;
    scoreKeys.clear();

    noteSequence = 0;
    lastMusicTime = -Infinity;
    lastExplicitMusicTime = -Infinity;

    Object.assign(performance, makePerformanceState());
    Object.assign(pose, createPerformancePose());

    head.reset();
    beard.reset();
    banjo.reset();

    skeleton.pelvis.position.set(0, HIP_Y, -0.035);
    skeleton.pelvis.rotation.set(0, 0, 0);
    skeleton.torso.position.set(0, 0, 0);
    skeleton.torso.rotation.set(0, 0, 0);
    skeleton.neck.position.set(0, NECK_Y, 0.041);

    skeleton.instrument.position.copy(DEFAULT_BANJO_POSITION);
    skeleton.instrument.rotation.copy(DEFAULT_BANJO_ROTATION);

    for (const arm of skeleton.arms) {
      arm.lastNormal.copy(Z_AXIS);
      arm.upper.quaternion.identity();
      arm.lower.quaternion.identity();
    }

    if (applyPose) {
      update({
        time: 0,
        snap: true,
        flight: 0,
        wind: 0,
        gazeX: 0.14,
        gazeY: -0.23,
        headYaw: 0.055,
        headPitch: 0.046,
        headRoll: -0.015,
        squint: 0.09,
        fret: 4,
        chord: 0,
        action: 'picking',
        autoPick: false
      }, {
        simulationTime: 0,
        simulationDelta: 0
      });
    }
  }

  function getMuzzle(out = new V3()) {
    return banjo.muzzle.getWorldPosition(out);
  }

  function getFocusPoint(out = new V3()) {
    return anchors.focus.getWorldPosition(out);
  }

  function getFacePoint(out = new V3()) {
    return head.focusAnchor.getWorldPosition(out);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    events.length = 0;
    notes.length = 0;
    scoreKeys.clear();

    beard.dispose();
    head.dispose();
    banjo.dispose();

    for (const hand of hands) hand.dispose();

    clothing.dispose();
    disposeGeometryTree(root);
  }

  setDetail(options.detail ?? options.quality?.level ?? 2);
  reset();

  return {
    root,
    skeleton,
    clothing,
    head,
    beard,
    banjo,
    hands,
    rightHand,
    leftHand,
    anchors,
    pose,
    performance,

    perform,
    update,
    getMuzzle,
    getFocusPoint,
    getFacePoint,
    setDetail,
    reset,
    dispose,

    getPickingPoint(out = new V3()) {
      return banjo.pickingAnchor.getWorldPosition(out);
    },

    getFrettingPoint(out = new V3()) {
      return banjo.neckAnchor.getWorldPosition(out);
    },

    getMuzzleDirection(out = new V3()) {
      return banjo.getMuzzleDirection(out);
    },

    get detail() { return currentDetail; },
    get time() { return performance.time; },
    get height() { return 1.79; },
    get seatHeight() { return SEAT_Y; }
  };
}