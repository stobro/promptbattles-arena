import * as THREE from 'three';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, damp, createRandom
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, lathe, shell,
  sculpt, ellipticalRing, seam, colorVertices, mergeStatic,
  cloneGeometryWithUVs
} from '../render/forms.js';

import { NOTES } from '../data/game.js';

// Evening Freight is modeled in its own instrument frame:
//   origin   : center of the circular pot
//   +X       : along the fingerboard toward the tuning machines
//   +Y       : toward the short fifth string
//   +Z       : out through the vellum toward the audience
//
// String distances are physical meters measured from the bridge toward the
// nut. Public point queries return world coordinates; local variants are
// also exposed for the hands, which share the performance rig.

const V3 = THREE.Vector3;

const POT_RADIUS = 0.216;
const HEAD_RADIUS = 0.185;
const HEAD_Z = 0.045;
const BRIDGE_X = -0.064;
const BRIDGE_Z = 0.0775;
const SCALE_LENGTH = 0.748;
const NUT_X = BRIDGE_X + SCALE_LENGTH;
const NUT_Z = 0.0655;
const BOARD_Z = 0.0555;
const FRET_HEIGHT = 0.0038;
const FRET_COUNT = 22;
const FIFTH_FRET = 5;
const HEADSTOCK_END = 0.873;

const STRING_RADII = [
  0.00048, 0.00051, 0.00059, 0.00078, 0.00046
];

const BRIDGE_Y = [-0.026, -0.013, 0, 0.013, 0.026];
const NUT_Y = [-0.0185, -0.0065, 0.0055, 0.0175, 0.0285];

const STRING_RATES = [31, 27, 23, 19, 37];
const STRING_PHASES = [0.47, 1.37, 2.21, 0.13, 2.67];

const ZERO = new V3();

export function fretDistance(fret, scaleLength = SCALE_LENGTH) {
  return Math.max(0, scaleLength) *
    (1 - Math.pow(2, -Math.max(0, fret) / 12));
}

function fretX(fret) {
  return NUT_X - fretDistance(fret, SCALE_LENGTH);
}

function stringEndX(index) {
  return index === 4 ? fretX(FIFTH_FRET) : NUT_X;
}

function stringEndZ(index) {
  return index === 4 ? 0.0659 : NUT_Z;
}

function stringLength(index) {
  return stringEndX(index) - BRIDGE_X;
}

function stringPoint(index, distance, out = new V3()) {
  const s = clamp(Math.round(index), 0, 4);
  const length = stringLength(s);
  const d = clamp(distance, 0, length);
  const t = d / length;

  return out.set(
    BRIDGE_X + d,
    lerp(BRIDGE_Y[s], NUT_Y[s], t),
    lerp(BRIDGE_Z, stringEndZ(s), t)
  );
}

function vector(value) {
  if (value?.isVector3) return value.clone();
  if (Array.isArray(value)) return new V3().fromArray(value);
  return new V3(value?.x ?? 0, value?.y ?? 0, value?.z ?? 0);
}

function anchor(parent, name, position) {
  const result = group(name, parent);
  result.position.fromArray(position);
  result.userData.anchor = true;
  return result;
}

function place(parent, geometry, material, position, rotation, name) {
  const object = attach(parent, mesh(geometry, material), position, rotation);
  if (name) object.name = name;
  return object;
}

function oval(parent, material, radii, position, options = {}) {
  const geometry = sculpt({
    radius: radii,
    segments: options.segments ?? 20,
    heightSegments: options.heightSegments ?? 12,
    ...options
  });

  return place(
    parent, geometry, material,
    position, options.rotation, options.name
  );
}

function wire(parent, material, points, radius, options = {}) {
  const geometry = sweep(points, radius, {
    segments: options.segments ?? Math.max(3, (points.length - 1) * 3),
    sides: options.sides ?? 7,
    ...options
  });

  const object = mesh(geometry, material, parent);
  object.castShadow = options.castShadow ?? false;
  return object;
}

function ring(parent, material, radius, tube, z, options = {}) {
  return place(parent, ellipticalRing(radius, radius, tube, {
    segments: options.segments ?? 80,
    sides: options.sides ?? 8,
    ...options
  }), material, [0, 0, z]);
}

function turned(parent, material, profile, name, segments = 80) {
  return mesh(lathe(profile, {
    axis: 'z',
    segments,
    subdivisions: 1,
    name
  }), material, parent);
}

function assignPlanarUV(geometry, scaleX, scaleY, offsetX = 0.5, offsetY = 0.5) {
  const positions = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');

  for (let i = 0; i < positions.count; i++) {
    uv.setXY(
      i,
      positions.getX(i) / scaleX + offsetX,
      positions.getY(i) / scaleY + offsetY
    );
  }

  uv.needsUpdate = true;
  return geometry;
}

function buttonShape() {
  return [
    [-0.014, -0.004],
    [-0.012, -0.009],
    [-0.005, -0.012],
    [0.005, -0.012],
    [0.013, -0.008],
    [0.015, 0],
    [0.012, 0.008],
    [0.004, 0.012],
    [-0.005, 0.012],
    [-0.013, 0.008]
  ];
}

function stringBasis(start, end) {
  const direction = new V3().subVectors(end, start).normalize();
  const normal = new V3(0, 1, 0);

  if (Math.abs(normal.dot(direction)) > 0.99) normal.set(0, 0, 1);

  normal.addScaledVector(direction, -normal.dot(direction)).normalize();

  const binormal = new V3().crossVectors(direction, normal).normalize();

  return { direction, normal, binormal };
}

// A indexed tube rather than a WebGL line. It therefore retains a physical
// width and a moving metal highlight under every supported browser driver.
export function makeStringGeometry(start, end, segments = 32) {
  const options = typeof segments === 'object'
    ? segments : { segments };

  const a = vector(start);
  const b = vector(end);

  if (a.distanceToSquared(b) < 1e-12) {
    throw new RangeError('A string must have a nonzero length.');
  }

  const count = Math.max(2, Math.floor(options.segments ?? 32));
  const sides = Math.max(3, Math.floor(options.sides ?? 5));
  const radius = Math.max(0.00001, options.radius ?? 0.00055);
  const columns = sides + 1;
  const vertexCount = (count + 1) * columns;

  const positions = new THREE.BufferAttribute(
    new Float32Array(vertexCount * 3), 3
  );

  const normals = new THREE.BufferAttribute(
    new Float32Array(vertexCount * 3), 3
  );

  const uv = new THREE.BufferAttribute(
    new Float32Array(vertexCount * 2), 2
  );

  const original = new Float32Array(vertexCount * 3);
  const indices = [];
  const center = new V3();
  const radial = new V3();
  const p = new V3();

  const basis = stringBasis(a, b);

  for (let i = 0; i <= count; i++) {
    const t = i / count;
    center.copy(a).lerp(b, t);

    for (let j = 0; j <= sides; j++) {
      const u = j / sides;
      const angle = u * TAU;
      const k = i * columns + j;

      radial.copy(basis.normal).multiplyScalar(Math.cos(angle))
        .addScaledVector(basis.binormal, Math.sin(angle));

      p.copy(center).addScaledVector(radial, radius);

      positions.setXYZ(k, p.x, p.y, p.z);
      normals.setXYZ(k, radial.x, radial.y, radial.z);
      uv.setXY(k, u, t);

      p.toArray(original, k * 3);

      if (i < count && j < sides) {
        const x = k;
        const y = x + 1;
        const z = x + columns;
        const w = z + 1;

        indices.push(x, y, z, y, w, z);
      }
    }
  }

  positions.setUsage(THREE.DynamicDrawUsage);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normals);
  geometry.setAttribute('uv', uv);
  geometry.setIndex(indices);

  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.boundingBox.expandByScalar(0.014);
  geometry.boundingSphere.radius += 0.014;

  geometry.name = 'Evening Freight • vibrating string';
  geometry.userData.string = {
    start: a.toArray(),
    end: b.toArray(),
    original,
    segments: count,
    sides,
    columns,
    radius,
    length: a.distanceTo(b)
  };

  return geometry;
}

export function createBanjoPose() {
  return {
    time: 0,
    fret: 4,
    chord: 0,
    string: 2,
    pick: 0,
    strum: 0,
    recoil: 0,
    energy: 0,
    glow: 0,
    charge: 0,
    special: 0,
    frets: [4, 3, 4, 5, 5],
    pressure: [0.86, 0.92, 0.87, 0.78, 0],
    pickDistance: 0.084
  };
}

function buildPot(root, materials, rng) {
  const drum = group('Evening Freight • pot and resonator', root);
  const hardware = group('Evening Freight • tension hardware', drum);
  const wood = group('Evening Freight • turned walnut', drum);

  const lacquer = materials.get('lacquer');
  const dark = materials.get('walnutDark');
  const nickel = materials.get('nickel');
  const brass = materials.get('brass');
  const gold = materials.get('gold');
  const ebony = materials.get('ebony');

  turned(wood, lacquer, [
    [0, -0.086],
    [0.043, -0.085],
    [0.115, -0.081],
    [0.166, -0.074],
    [0.194, -0.066],
    [0.209, -0.058],
    [0.216, -0.049],
    [0.218, -0.034],
    [0.217, -0.018],
    [0.214, -0.009],
    [0.207, -0.004],
    [0.199, -0.006],
    [0.197, -0.025],
    [0.186, -0.048],
    [0.153, -0.059],
    [0.077, -0.067],
    [0, -0.07]
  ], 'Walnut • dished resonator', 96);

  turned(wood, dark, [
    [0.183, -0.041],
    [0.194, -0.04],
    [0.197, -0.031],
    [0.196, 0.022],
    [0.193, 0.034],
    [0.185, 0.038],
    [0.179, 0.033],
    [0.178, -0.033],
    [0.183, -0.041]
  ], 'Three-ply walnut rim', 88);

  ring(wood, materials.get('ivory'), 0.2163, 0.0017, -0.044);
  ring(wood, gold, 0.2158, 0.0011, -0.014);
  ring(wood, ebony, 0.2153, 0.0018, -0.0177);

  turned(hardware, nickel, [
    [0.181, 0.017],
    [0.19, 0.015],
    [0.197, 0.022],
    [0.1985, 0.034],
    [0.1978, 0.043],
    [0.194, 0.048],
    [0.189, 0.049],
    [0.1855, 0.047],
    [0.184, 0.042],
    [0.18, 0.039],
    [0.181, 0.017]
  ], 'Nickel • tension hoop', 112);

  turned(hardware, brass, [
    [0.176, 0.031],
    [0.181, 0.029],
    [0.188, 0.032],
    [0.19, 0.039],
    [0.188, 0.043],
    [0.182, 0.045],
    [0.178, 0.044],
    [0.176, 0.031]
  ], 'Brass • tone ring', 96);

  ring(hardware, gold, 0.192, 0.0014, 0.049);
  ring(hardware, materials.get('steel'), 0.196, 0.0014, 0.028);

  // Narrow annular flange with regularly spaced acoustic apertures.
  turned(hardware, nickel, [
    [0.193, -0.013],
    [0.211, -0.013],
    [0.213, -0.01],
    [0.212, -0.005],
    [0.193, -0.004],
    [0.193, -0.013]
  ], 'Resonator flange', 96);

  for (let i = 0; i < 24; i++) {
    const angle = (i + 0.5) / 24 * TAU;
    const cs = Math.cos(angle);
    const sn = Math.sin(angle);

    const radius = 0.2045;

    const hole = oval(
      hardware, ebony,
      [0.0035, 0.0083, 0.00125],
      [radius * cs, radius * sn, -0.0038],
      {
        name: 'Flange • sound aperture',
        segments: 12,
        heightSegments: 7
      }
    );

    hole.rotation.z = angle;
    hole.castShadow = false;
  }

  const bracketOutline = [
    [-0.0065, -0.006],
    [0.003, -0.007],
    [0.007, -0.004],
    [0.008, 0.004],
    [0.004, 0.007],
    [-0.006, 0.006]
  ];

  const shoeGeometry = shell(bracketOutline, 0.011, {
    bevel: 0.0013,
    bevelSegments: 2,
    rounded: 0.0018
  });

  for (let i = 0; i < 24; i++) {
    const a = i / 24 * TAU;
    if (Math.cos(a) > 0.975) continue;

    const bracket = group(`Tension hook ${i + 1}`, hardware);
    bracket.rotation.z = a;

    place(
      bracket, shoeGeometry, brass,
      [0.199, 0, -0.0005],
      null,
      'Bracket shoe'
    );

    wire(bracket, nickel, [
      [0.203, 0, -0.02],
      [0.203, 0, 0.006],
      [0.203, 0, 0.031],
      [0.202, 0, 0.043],
      [0.199, 0, 0.048],
      [0.194, 0, 0.049],
      [0.192, 0, 0.045]
    ], [0.0017, 0.0019, 0.002, 0.002, 0.0017, 0.00155], {
      sides: 7,
      segments: 16,
      name: 'Bent J-hook'
    });

    const nut = lathe([
      [0.0015, -0.005],
      [0.0036, -0.0046],
      [0.0041, -0.0031],
      [0.0041, 0.0031],
      [0.0034, 0.0048],
      [0.0015, 0.005]
    ], {
      axis: 'z',
      segments: 6,
      name: 'Hexagonal tension nut'
    });

    place(bracket, nut, gold, [0.203, 0, -0.014]);
  }

  for (let i = 0; i < 4; i++) {
    const a = i / 4 * TAU + Math.PI / 4;

    const x = 0.209 * Math.cos(a);
    const y = 0.209 * Math.sin(a);

    const screw = oval(
      hardware, gold,
      [0.0051, 0.0051, 0.0026],
      [x, y, -0.001],
      {
        segments: 14,
        heightSegments: 8,
        name: 'Resonator thumbscrew'
      }
    );

    screw.rotation.z = a;

    wire(hardware, materials.get('brassDark'), [
      [x - 0.0033, y, 0.00154],
      [x + 0.0033, y, 0.00154]
    ], 0.00057, { segments: 1, sides: 4 });
  }

  const vellumGeometry = new THREE.CircleGeometry(HEAD_RADIUS, 96);
  vellumGeometry.name = 'Evening Freight • stretched vellum';

  const vellum = place(
    drum, vellumGeometry, materials.get('vellum'),
    [0, 0, HEAD_Z]
  );

  vellum.castShadow = false;

  const decoration = group('Evening Freight • head decoration', drum);

  for (const [radius, thickness, material] of [
    [0.176, 0.00075, materials.get('brassDark')],
    [0.1725, 0.00042, materials.get('brass')],
    [0.169, 0.00037, materials.get('brassDark')]
  ]) {
    const r = ring(decoration, material, radius, thickness, HEAD_Z + 0.0008, {
      segments: 96,
      sides: 5
    });

    r.castShadow = false;
  }

  // The surveyor's mark: a sun bisected by a railway datum line.
  const emblem = group('Evening Freight • setting sun', decoration);
  emblem.position.set(0.077, 0.102, HEAD_Z + 0.0013);
  emblem.rotation.z = -0.14;

  const arc = ellipticalRing(0.023, 0.023, 0.00105, {
    angleStart: 0,
    angleLength: Math.PI,
    closed: false,
    segments: 28,
    sides: 5
  });

  mesh(arc, materials.get('brassDark'), emblem).castShadow = false;

  for (let i = 0; i < 7; i++) {
    const a = (i + 1) * Math.PI / 8;
    const inner = 0.026;
    const outer = i % 2 ? 0.03 : 0.033;

    wire(emblem, materials.get('brassDark'), [
      [Math.cos(a) * inner, Math.sin(a) * inner, 0],
      [Math.cos(a) * outer, Math.sin(a) * outer, 0]
    ], [0.00074, 0.00027], {
      sides: 4,
      segments: 2
    });
  }

  for (let i = 0; i < 3; i++) {
    const length = 0.035 - i * 0.0067;
    const y = -i * 0.0043;

    wire(emblem, materials.get('brassDark'), [
      [-length, y, 0],
      [length, y, 0]
    ], 0.00069, { segments: 1, sides: 4 });
  }

  // Subtle rub marks where the picking fingers have worn the head.
  for (let i = 0; i < 14; i++) {
    const x = rng.range(-0.062, 0.036);
    const y = rng.range(-0.098, -0.047);

    const mark = wire(decoration, materials.get('thread'), [
      [x, y, HEAD_Z + 0.00027],
      [x + 0.004, y - 0.0008, HEAD_Z + 0.00029],
      [x + rng.range(0.006, 0.017), y - 0.001, HEAD_Z + 0.00027]
    ], [0.00006, 0.00021, 0.000025], {
      segments: 4,
      sides: 3
    });

    mark.receiveShadow = false;
  }

  mergeStatic(hardware, { disposeOriginals: true });
  mergeStatic(wood, { disposeOriginals: true });
  mergeStatic(decoration, { disposeOriginals: true });

  return { drum, hardware, wood, vellum, decoration, emblem };
}

function boardWidth(x) {
  const taper = saturate((x - 0.18) / (NUT_X - 0.18));
  return lerp(0.037, 0.0255, taper);
}

function boardTop(x) {
  const ledge = 1 - smooth(
    fretX(FIFTH_FRET) - 0.018,
    fretX(FIFTH_FRET) + 0.015,
    x
  );

  return boardWidth(x) + ledge * 0.0048;
}

function boardBottom(x) {
  return -boardWidth(x);
}

function neckPathGeometry() {
  // Lofting in Y and rotating into X gives the neck its carved D section.
  const profile = [
    [0.151, 0.043, 0.039, 0, 0.002],
    [0.168, 0.044, 0.047, 0, -0.001],
    [0.19, 0.043, 0.048, 0, 0.002],
    [0.211, 0.04, 0.04, 0, 0.009],
    [0.231, 0.0376, 0.03, 0, 0.018],
    [0.257, 0.035, 0.025, 0, 0.024],
    [0.303, 0.033, 0.0225, 0, 0.027],
    [0.394, 0.031, 0.0212, 0, 0.028],
    [0.475, 0.03, 0.0208, 0, 0.0285],
    [0.507, 0.0275, 0.0206, 0, 0.029],
    [0.564, 0.026, 0.0205, 0, 0.029],
    [0.63, 0.0246, 0.0205, 0, 0.029],
    [0.668, 0.025, 0.021, 0, 0.028],
    [0.685, 0.026, 0.022, 0, 0.027],
    [0.703, 0.027, 0.022, 0, 0.025]
  ];

  const geometry = loft(profile, {
    radialSegments: 32,
    subdivisions: 3,
    power: 0.83,
    uvScale: [1, 2.7],
    name: 'Carved walnut neck',
    deform(p, u, v, section) {
      if (p.z > section.z) {
        p.z = Math.min(0.049, p.z);
      }

      const heel = 1 - smooth(0.16, 0.24, p.y);
      p.z -= heel * Math.pow(Math.abs(p.x) / 0.05, 2) * 0.006;
    }
  });

  geometry.rotateZ(-Math.PI / 2);
  return geometry;
}

function boardOutline() {
  const xs = [
    0.168, 0.18, 0.25, 0.34, 0.42,
    fretX(5) - 0.019,
    fretX(5) - 0.007,
    fretX(5) + 0.004,
    fretX(5) + 0.016,
    0.58, 0.65, NUT_X
  ].sort((a, b) => a - b);

  const outline = [];

  for (const x of xs) outline.push([x, boardBottom(x)]);
  for (let i = xs.length - 1; i >= 0; i--) {
    outline.push([xs[i], boardTop(xs[i])]);
  }

  return outline;
}

function buildInlay(parent, materials, x, fret, radius) {
  const pearl = materials.get('pearl');
  const gold = materials.get('gold');
  const center = group(`Fret ${fret} • pearl sunset`, parent);

  center.position.set(x, 0, BOARD_Z + 0.00042);

  if (fret === 12 || fret === 22) {
    for (const side of [-1, 1]) {
      oval(center, pearl,
        [radius * 0.8, radius * 0.8, 0.0007],
        [0, side * 0.012, 0], {
          segments: 15,
          heightSegments: 7,
          name: 'Double pearl position marker'
        }
      ).castShadow = false;
    }

    return;
  }

  const shape = [
    [-radius, 0],
    [-radius * 0.28, -radius * 0.41],
    [0, -radius * 1.17],
    [radius * 0.28, -radius * 0.41],
    [radius, 0],
    [radius * 0.28, radius * 0.41],
    [0, radius * 1.17],
    [-radius * 0.28, radius * 0.41]
  ];

  const inlay = mesh(shell(shape, 0.0009, {
    bevel: 0.00022,
    rounded: 0.00037,
    bevelSegments: 2,
    name: 'Sunset star • pearl'
  }), pearl, center);

  inlay.castShadow = false;

  const inset = ellipticalRing(radius * 0.42, radius * 0.42, 0.00041, {
    segments: 16,
    sides: 4
  });

  place(center, inset, gold, [0, 0, 0.00063]).castShadow = false;
}

function buildNeck(root, materials) {
  const neck = group('Evening Freight • neck', root);
  const carving = group('Evening Freight • neck carving', neck);
  const fittings = group('Evening Freight • fretwork', neck);
  const frets = [];

  mesh(neckPathGeometry(), materials.get('lacquer'), carving);

  const boardGeometry = shell(boardOutline(), 0.0094, {
    bevel: 0.0012,
    bevelSegments: 3,
    rounded: 0.0015,
    name: 'Ebony fingerboard'
  });

  assignPlanarUV(boardGeometry, 0.5, 0.12, -0.32, 0.5);

  const board = place(
    carving, boardGeometry, materials.get('ebony'),
    [0, 0, BOARD_Z - 0.0047]
  );

  for (const side of [-1, 1]) {
    const points = [];

    for (let i = 0; i <= 24; i++) {
      const x = lerp(0.173, NUT_X, i / 24);

      points.push([
        x,
        side > 0 ? boardTop(x) : boardBottom(x),
        BOARD_Z - 0.0035
      ]);
    }

    wire(carving, materials.get('ivory'), points, 0.0012, {
      segments: 40,
      sides: 6,
      name: 'Ivory fingerboard binding'
    });
  }

  for (let fret = 1; fret <= FRET_COUNT; fret++) {
    const x = fretX(fret);
    const top = boardTop(x) - 0.0011;
    const bottom = boardBottom(x) + 0.0011;
    const z = BOARD_Z + 0.0019;

    const fretWire = wire(fittings, materials.get('nickel'), [
      [x, bottom, z - 0.0005],
      [x, lerp(bottom, top, 0.18), z],
      [x, lerp(bottom, top, 0.5), z + 0.00035],
      [x, lerp(bottom, top, 0.82), z],
      [x, top, z - 0.0005]
    ], [
      [0.0013, 0.0014],
      [0.0017, 0.0019],
      [0.0017, 0.0019],
      [0.0017, 0.0019],
      [0.0013, 0.0014]
    ], {
      normal: [1, 0, 0],
      segments: 8,
      sides: 7,
      name: `Nickel fret ${fret}`
    });

    frets.push({
      index: fret,
      x,
      top,
      bottom,
      z: BOARD_Z + FRET_HEIGHT,
      distance: x - BRIDGE_X,
      mesh: fretWire
    });

    if ([3, 5, 7, 10, 12, 15, 17, 19, 22].includes(fret)) {
      const previousX = fretX(fret - 1);
      const centerX = lerp(x, previousX, 0.51);
      const radius = Math.min(0.008, (previousX - x) * 0.31);

      buildInlay(fittings, materials, centerX, fret, radius);

      const markerY = boardBottom(centerX) - 0.0005;

      oval(fittings, materials.get('ivory'),
        [0.0018, 0.00085, 0.00165],
        [centerX, markerY, BOARD_Z - 0.003],
        { segments: 10, heightSegments: 6, name: 'Side position dot' }
      ).castShadow = false;
    }
  }

  const nutOutline = [
    [-0.0035, -0.0245],
    [0.0035, -0.0245],
    [0.0035, 0.0245],
    [-0.0035, 0.0245]
  ];

  const nut = place(
    carving,
    shell(nutOutline, 0.0125, {
      bevel: 0.001,
      bevelSegments: 2,
      rounded: 0.001
    }),
    materials.get('ivory'),
    [NUT_X, 0, 0.059],
    null,
    'Carved bone nut'
  );

  const fifthNut = oval(
    carving, materials.get('ivory'),
    [0.0038, 0.0043, 0.0064],
    [fretX(5), NUT_Y[4], 0.0597],
    {
      segments: 15,
      heightSegments: 9,
      power: 0.68,
      name: 'Fifth-string pip'
    }
  );

  // This pierced brass heel plate carries the neck into the pot.
  const heel = shell([
    [0.157, -0.036],
    [0.197, -0.038],
    [0.216, -0.028],
    [0.225, -0.015],
    [0.222, 0.016],
    [0.207, 0.032],
    [0.182, 0.039],
    [0.158, 0.03]
  ], 0.005, {
    bevel: 0.0011,
    rounded: 0.003,
    name: 'Brass heel cap'
  });

  place(carving, heel, materials.get('brass'), [0, 0, -0.04]);

  for (const side of [-1, 1]) {
    const y = side * 0.018;

    oval(carving, materials.get('gold'),
      [0.0043, 0.0043, 0.0024],
      [0.191, y, -0.043],
      { segments: 12, heightSegments: 7 }
    );
  }

  mergeStatic(carving, { disposeOriginals: true });
  mergeStatic(fittings, { disposeOriginals: true });

  return {
    neck, board, nut, fifthNut, frets, carving, fittings
  };
}

function buildPeg(parent, materials, x, y, z, side, index) {
  const peg = group(`Tuning machine ${index + 1}`, parent);
  peg.position.set(x, y, z);

  const nickel = materials.get('nickel');
  const brass = materials.get('brass');
  const gold = materials.get('gold');

  turned(peg, nickel, [
    [0, -0.027],
    [0.0065, -0.027],
    [0.0085, -0.023],
    [0.0085, -0.017],
    [0.0062, -0.015],
    [0.0052, -0.012],
    [0.0046, 0.004],
    [0.0082, 0.006],
    [0.0082, 0.009],
    [0.005, 0.011],
    [0.004, 0.024],
    [0.0033, 0.026],
    [0, 0.026]
  ], 'Planetary tuner • steel post', 18);

  ring(peg, gold, 0.0069, 0.00105, 0.0098, {
    segments: 20, sides: 5
  });

  ring(peg, brass, 0.0084, 0.001, -0.021, {
    segments: 20, sides: 5
  });

  const gear = group('Fine adjustment gear', peg);
  gear.position.z = -0.025;

  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU;
    const radius = 0.0081;

    const tooth = oval(gear, brass,
      [0.0018, 0.001, 0.0017],
      [Math.cos(a) * radius, Math.sin(a) * radius, 0],
      { segments: 8, heightSegments: 5, power: 0.57 }
    );

    tooth.rotation.z = a;
    tooth.castShadow = false;
  }

  wire(peg, nickel, [
    [0, 0, -0.024],
    [0, side * 0.015, -0.024],
    [0, side * 0.026, -0.026]
  ], 0.0029, { segments: 5, sides: 7 });

  const key = place(peg,
    shell(buttonShape(), 0.009, {
      bevel: 0.0023, bevelSegments: 3, rounded: 0.003
    }),
    materials.get('pearl'),
    [0, side * 0.033, -0.026],
    [0.28 * side, 0, 0.13 * side],
    'Pearl tuning button'
  );

  const coil = [];

  for (let j = 0; j <= 22; j++) {
    const t = j / 22;
    const a = t * TAU * 2.4;

    coil.push([
      Math.cos(a) * 0.0044,
      Math.sin(a) * 0.0044,
      0.014 + t * 0.006
    ]);
  }

  wire(peg, materials.get('string'), coil, 0.00059, {
    segments: 30,
    sides: 4,
    name: 'Wound music wire'
  });

  return { root: peg, key, post: new V3(x, y, z + 0.019) };
}

function buildHeadstock(neck, materials) {
  const headstock = group('Evening Freight • peghead', neck);
  const details = group('Peghead • engraved fittings', headstock);
  const pegs = [];

  const outline = [
    [0.675, -0.024],
    [0.698, -0.025],
    [0.714, -0.036],
    [0.726, -0.044],
    [0.741, -0.045],
    [0.758, -0.039],
    [0.773, -0.041],
    [0.787, -0.052],
    [0.802, -0.057],
    [0.816, -0.053],
    [0.83, -0.043],
    [0.845, -0.047],
    [0.857, -0.04],
    [0.865, -0.027],
    [0.861, -0.015],
    [0.873, 0],
    [0.861, 0.015],
    [0.865, 0.027],
    [0.857, 0.04],
    [0.845, 0.047],
    [0.83, 0.043],
    [0.816, 0.053],
    [0.802, 0.057],
    [0.787, 0.052],
    [0.773, 0.041],
    [0.758, 0.039],
    [0.741, 0.045],
    [0.726, 0.044],
    [0.714, 0.036],
    [0.698, 0.025],
    [0.675, 0.024]
  ];

  function pitched(geometry) {
    const pos = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const fall = Math.max(0, x - 0.68) * 0.135;

      pos.setZ(i, pos.getZ(i) - fall);
      uv.setXY(i, y / 0.13 + 0.5, (x - 0.67) / 0.21);
    }

    pos.needsUpdate = true;
    uv.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    return geometry;
  }

  const plate = pitched(shell(outline, 0.026, {
    bevel: 0.0029,
    rounded: 0.0055,
    bevelSegments: 4,
    name: 'Carved peghead • walnut'
  }));

  place(headstock, plate, materials.get('lacquer'), [0, 0, 0.0345]);

  const veneer = pitched(shell(outline, 0.0035, {
    bevel: 0.00065,
    rounded: 0.005,
    bevelSegments: 2,
    name: 'Peghead • ebony veneer'
  }));

  place(headstock, veneer, materials.get('ebony'), [0, 0, 0.049]);

  const binding = outline.map(([x, y]) => [
    x, y, 0.049 - Math.max(0, x - 0.68) * 0.135
  ]);

  wire(details, materials.get('ivory'), binding, 0.0013, {
    closed: true,
    segments: 82,
    sides: 6,
    name: 'Peghead • ivory binding'
  });

  const locations = [
    [0.733, -0.027],
    [0.801, -0.037],
    [0.801, 0.037],
    [0.733, 0.027]
  ];

  for (let i = 0; i < locations.length; i++) {
    const [x, y] = locations[i];
    const z = 0.046 - (x - 0.68) * 0.135;

    const peg = buildPeg(
      details, materials, x, y, z,
      Math.sign(y), i
    );

    pegs.push(peg);

    wire(details, materials.get('string'), [
      [NUT_X, NUT_Y[i], NUT_Z],
      [NUT_X + 0.009, NUT_Y[i], NUT_Z - 0.001],
      [x - 0.008, y, peg.post.z],
      [x, y, peg.post.z]
    ], STRING_RADII[i], {
      segments: 9,
      sides: 5,
      name: `String ${i + 1} • tuner winding`
    });
  }

  const inset = group('Peghead • horizon inlay', details);
  inset.position.set(0.817, 0, 0.0338);
  inset.rotation.y = 0.134;

  const sun = ellipticalRing(0.0185, 0.0185, 0.0017, {
    angleStart: -Math.PI / 2,
    angleLength: Math.PI,
    closed: false,
    segments: 25,
    sides: 6
  });

  mesh(sun, materials.get('pearl'), inset).castShadow = false;

  for (let i = 0; i < 3; i++) {
    const x = -0.0038 - i * 0.0054;
    const span = 0.024 - i * 0.004;

    wire(inset, materials.get('pearl'), [
      [x, -span, 0],
      [x, span, 0]
    ], 0.00091, { segments: 2, sides: 5 });
  }

  for (let i = 0; i < 7; i++) {
    const a = -Math.PI / 2 + (i + 1) * Math.PI / 8;
    const radius = 0.023;
    const end = i % 2 ? 0.027 : 0.031;

    wire(inset, materials.get('gold'), [
      [Math.cos(a) * radius, Math.sin(a) * radius, 0],
      [Math.cos(a) * end, Math.sin(a) * end, 0]
    ], [0.0011, 0.00015], {
      segments: 3, sides: 5
    });
  }

  const fifth = group('Fifth-string side tuner', details);
  fifth.position.set(fretX(5) - 0.006, 0.033, 0.031);
  fifth.rotation.x = -Math.PI / 2;

  turned(fifth, materials.get('nickel'), [
    [0, -0.007],
    [0.005, -0.007],
    [0.008, -0.002],
    [0.0095, 0.006],
    [0.0095, 0.014],
    [0.006, 0.018],
    [0.004, 0.025],
    [0.0035, 0.032],
    [0, 0.032]
  ], 'Fifth string • geared peg', 18);

  const fifthKey = place(
    fifth,
    shell(buttonShape(), 0.008, {
      bevel: 0.0019, rounded: 0.003
    }),
    materials.get('pearl'),
    [0, 0, 0.033],
    [0.28, 0, -0.3],
    'Fifth string • tuning key'
  );

  pegs.push({
    root: fifth,
    key: fifthKey,
    post: new V3(fretX(5) - 0.006, 0.047, 0.031)
  });

  wire(details, materials.get('string'), [
    [fretX(5), NUT_Y[4], stringEndZ(4)],
    [fretX(5) - 0.003, 0.035, 0.059],
    [fretX(5) - 0.006, 0.045, 0.04],
    [fretX(5) - 0.006, 0.047, 0.031]
  ], STRING_RADII[4], {
    segments: 10, sides: 5
  });

  const muzzle = anchor(
    headstock,
    'Evening Freight • resonance outlet',
    [HEADSTOCK_END + 0.007, 0, 0.026]
  );

  const resonantRing = place(
    headstock,
    ellipticalRing(0.0095, 0.0095, 0.00125, {
      plane: 'yz', segments: 23, sides: 6
    }),
    materials.get('gold'),
    [0.864, 0, 0.025],
    null,
    'Peghead • brass resonance aperture'
  );

  resonantRing.castShadow = false;

  mergeStatic(details, { disposeOriginals: true });

  return { headstock, pegs, muzzle, details };
}

function buildBridge(drum, materials) {
  const bridge = group('Evening Freight • compensated bridge', drum);
  bridge.position.set(BRIDGE_X, 0, HEAD_Z);

  const outline = [
    [-0.037, 0],
    [-0.027, 0],
    [-0.023, 0.012],
    [-0.018, 0.016],
    [-0.011, 0.016],
    [-0.007, 0.003],
    [-0.005, 0],
    [0.005, 0],
    [0.007, 0.003],
    [0.011, 0.016],
    [0.018, 0.016],
    [0.023, 0.012],
    [0.027, 0],
    [0.037, 0],
    [0.035, 0.02],
    [0.032, 0.026],
    [-0.032, 0.026],
    [-0.035, 0.02]
  ];

  const body = shell(outline, 0.006, {
    bevel: 0.0007,
    rounded: 0.0018,
    bevelSegments: 2,
    name: 'Maple bridge • three feet'
  });

  // Map outline XY to the bridge's YZ cross-section.
  body.rotateY(Math.PI / 2);
  body.rotateX(Math.PI / 2);
  mesh(body, materials.get('walnutLight'), bridge);

  const cap = sweep([
    [-0.0008, -0.034, 0.027],
    [0.0002, -0.017, 0.029],
    [0, 0, 0.0295],
    [0.0004, 0.017, 0.029],
    [-0.0008, 0.034, 0.027]
  ], [
    [0.0029, 0.0028],
    [0.0031, 0.003],
    [0.0031, 0.003],
    [0.0031, 0.003],
    [0.0029, 0.0028]
  ], {
    normal: [1, 0, 0],
    power: 0.5,
    segments: 13,
    sides: 8,
    name: 'Bridge • ebony cap'
  });

  mesh(cap, materials.get('ebony'), bridge);

  for (let i = 0; i < 5; i++) {
    wire(bridge, materials.get('ivory'), [
      [-0.0018, BRIDGE_Y[i], 0.0319],
      [0.0018, BRIDGE_Y[i], 0.0319]
    ], 0.00069, {
      segments: 1,
      sides: 5,
      name: 'Bridge • string seat'
    });
  }

  return bridge;
}

function buildTailpiece(drum, materials) {
  const tailpiece = group('Evening Freight • tailpiece', drum);

  const outline = [
    [-0.197, -0.033],
    [-0.179, -0.037],
    [-0.156, -0.036],
    [-0.139, -0.029],
    [-0.124, -0.022],
    [-0.123, 0.022],
    [-0.139, 0.029],
    [-0.156, 0.036],
    [-0.179, 0.037],
    [-0.197, 0.033]
  ];

  const plate = shell(outline, 0.0055, {
    bevel: 0.0018,
    rounded: 0.004,
    name: 'Tailpiece • polished brass'
  });

  place(tailpiece, plate, materials.get('brass'), [0, 0, 0.056]);

  const hinge = sweep([
    [-0.194, -0.036, 0.056],
    [-0.194, 0.036, 0.056]
  ], 0.0044, {
    sides: 12,
    segments: 2,
    name: 'Tailpiece • hinge'
  });

  mesh(hinge, materials.get('nickel'), tailpiece);

  for (let i = 0; i < 5; i++) {
    const y = BRIDGE_Y[i] * 0.72;

    const pin = oval(
      tailpiece,
      materials.get('nickel'),
      [0.0033, 0.0033, 0.0025],
      [-0.145, y, 0.0598],
      { segments: 12, heightSegments: 8, name: 'String anchor pin' }
    );

    pin.castShadow = false;

    wire(tailpiece, materials.get('string'), [
      [-0.145, y, 0.062],
      [-0.13, y, 0.063],
      [-0.115, lerp(y, BRIDGE_Y[i], 0.25), 0.066],
      [BRIDGE_X, BRIDGE_Y[i], BRIDGE_Z]
    ], STRING_RADII[i], {
      name: 'Tailpiece • string afterlength',
      sides: 5,
      segments: 8
    });
  }

  wire(tailpiece, materials.get('gold'), [
    [-0.183, -0.023, 0.0592],
    [-0.163, 0, 0.06],
    [-0.183, 0.023, 0.0592]
  ], 0.0012, {
    segments: 10,
    sides: 6
  });

  mergeStatic(tailpiece, { disposeOriginals: true });
  return tailpiece;
}

function makeVibrationState(index) {
  return {
    index,
    lastPluck: -100,
    velocity: 0,
    phase: STRING_PHASES[index],
    frequency: STRING_RATES[index],
    amplitude: 0,
    fret: 0,
    pressure: 0,
    previousPressure: -1,
    previousFret: -1,
    sleeping: false
  };
}

function fingerDeflection(index, x, fret, pressure) {
  if (pressure <= 0.0001 || fret <= 0) return 0;

  const actualFret = index === 4
    ? Math.max(FIFTH_FRET, fret)
    : fret;

  const contactX = fretX(actualFret);
  const endX = stringEndX(index);

  if (contactX >= endX - 0.00001) return 0;

  const length = stringLength(index);

  const restZ = lerp(
    BRIDGE_Z,
    stringEndZ(index),
    (contactX - BRIDGE_X) / length
  );

  const amount = Math.max(0, restZ - (BOARD_Z + FRET_HEIGHT + 0.00055));

  const weight = x <= contactX
    ? (x - BRIDGE_X) / Math.max(0.0001, contactX - BRIDGE_X)
    : (endX - x) / Math.max(0.0001, endX - contactX);

  return amount * saturate(weight) * pressure;
}

function vibrateString(string, time, detail) {
  const state = string.state;
  const geo = string.geometry;
  const info = geo.userData.string;
  const pos = geo.getAttribute('position');

  const age = Math.max(0, time - state.lastPluck);
  const amplitude = state.velocity *
    Math.exp(-age * (5.4 + state.index * 0.35)) * 0.0036;

  const changed =
    Math.abs(state.pressure - state.previousPressure) > 0.0005 ||
    state.fret !== state.previousFret;

  if (state.sleeping && !changed && amplitude < 0.000012) return;

  const oscillation = time * TAU * state.frequency + state.phase;
  const fretPosition = state.fret > 0
    ? fretX(state.fret) : stringEndX(state.index);

  const effectiveLength = Math.max(
    0.001, fretPosition - BRIDGE_X
  );

  for (let i = 0; i <= info.segments; i++) {
    const t = i / info.segments;
    const x = lerp(BRIDGE_X, stringEndX(state.index), t);
    const freeT = saturate((x - BRIDGE_X) / effectiveLength);

    const envelope =
      Math.sin(Math.PI * freeT) *
      (x <= fretPosition || state.pressure < 0.1 ? 1 : 0.08);

    const fundamental = Math.sin(oscillation);
    const harmonic = Math.sin(oscillation * 1.97 + freeT * TAU);

    const dy = amplitude * envelope *
      (fundamental * 0.84 + harmonic * 0.16);

    const dz = amplitude * envelope *
      Math.cos(oscillation * 0.985) * 0.52 -
      fingerDeflection(state.index, x, state.fret, state.pressure);

    for (let j = 0; j < info.columns; j++) {
      const k = i * info.columns + j;
      const v = k * 3;

      pos.setXYZ(
        k,
        info.original[v],
        info.original[v + 1] + dy,
        info.original[v + 2] + dz
      );
    }
  }

  pos.needsUpdate = true;

  if (detail >= 2 && amplitude > 0.00023) {
    geo.computeVertexNormals();
  }

  state.previousPressure = state.pressure;
  state.previousFret = state.fret;
  state.amplitude = amplitude;
  state.sleeping = amplitude < 0.000012 && !changed;
}

export function buildBanjo(materials, options = {}) {
  const seed = options.seed ?? 0x7546301;
  const rng = createRandom(seed);

  const root = group('Evening Freight • five-string resonator');
  root.userData.dynamic = true;

  const pot = buildPot(root, materials, rng.fork('pot'));
  const neckAssembly = buildNeck(root, materials);
  const pegAssembly = buildHeadstock(neckAssembly.neck, materials);
  const bridge = buildBridge(pot.drum, materials);
  const tailpiece = buildTailpiece(pot.drum, materials);

  const stringsRoot = group('Evening Freight • strings', root);
  stringsRoot.userData.dynamic = true;

  const strings = [];
  const ownedMaterials = [];
  const temporary = new V3();

  let currentTime = 0;
  let detail = 2;
  let disposed = false;
  let drumEnergy = 0;
  let resonance = 0;
  let lastPose = createBanjoPose();

  for (let i = 0; i < 5; i++) {
    const start = stringPoint(i, 0);
    const end = stringPoint(i, stringLength(i));

    const geometry = makeStringGeometry(start, end, {
      segments: i === 4 ? 25 : 36,
      sides: 5,
      radius: STRING_RADII[i]
    });

    const material = materials.variant('string', {
      label: `Evening Freight • ${NOTES.strings[i].name} string`,
      color: i === 3 ? 0xe4b67f : 0xfff0d3,
      emissive: NOTES.strings[i].color,
      emissiveIntensity: 0.024,
      rim: 0.055
    });

    ownedMaterials.push(material);

    const object = mesh(geometry, material, stringsRoot);
    object.castShadow = false;
    object.userData.dynamic = true;

    strings.push({
      index: i,
      mesh: object,
      root: object,
      geometry,
      material,
      start,
      end,
      length: stringLength(i),
      state: makeVibrationState(i)
    });
  }

  const resonanceRingMaterial = materials.variant('gold', {
    label: 'Evening Freight • sympathetic resonance',
    emissive: 0xffb447,
    emissiveIntensity: 0.04,
    roughness: 0.28
  });

  ownedMaterials.push(resonanceRingMaterial);

  const resonanceRing = ring(
    pot.drum, resonanceRingMaterial,
    0.184, 0.0017, HEAD_Z + 0.0021,
    {
      segments: 96,
      sides: 7,
      name: 'Evening Freight • resonant tone ring'
    }
  );

  resonanceRing.castShadow = false;

  const pickingAnchor = anchor(
    root, 'Evening Freight • picking position',
    [BRIDGE_X + 0.084, 0, BRIDGE_Z]
  );

  const drumAnchor = anchor(
    root, 'Evening Freight • vellum center',
    [0, 0, HEAD_Z]
  );

  const neckAnchor = anchor(
    root, 'Evening Freight • neck grip',
    [fretX(4), 0, BOARD_Z]
  );

  const muzzle = pegAssembly.muzzle;

  function getStringPointLocal(index, distance, out = new V3()) {
    const s = clamp(Math.round(index ?? 0), 0, 4);
    const string = strings[s];

    stringPoint(s, distance ?? 0, out);

    const state = string.state;

    out.z -= fingerDeflection(
      s, out.x, state.fret, state.pressure
    );

    const t = saturate((out.x - BRIDGE_X) / string.length);

    if (state.amplitude > 0.000001) {
      const phase = currentTime * TAU * state.frequency + state.phase;
      const envelope = Math.sin(t * Math.PI);

      out.y += state.amplitude * envelope * Math.sin(phase);
      out.z += state.amplitude * envelope * Math.cos(phase) * 0.52;
    }

    return out;
  }

  function getStringPoint(index, distance, out = new V3()) {
    getStringPointLocal(index, distance, out);
    return root.localToWorld(out);
  }

  function getFretPointLocal(index, fret, out = new V3()) {
    const s = clamp(Math.round(index ?? 0), 0, 4);

    const actual = clamp(
      Number.isFinite(fret) ? fret : 0,
      s === 4 ? FIFTH_FRET : 0,
      FRET_COUNT
    );

    const x = actual > 0 ? fretX(actual) : NUT_X;
    const distance = clamp(x - BRIDGE_X, 0, stringLength(s));

    stringPoint(s, distance, out);

    if (actual > 0 && !(s === 4 && actual === FIFTH_FRET)) {
      out.z = BOARD_Z + FRET_HEIGHT + 0.0006;
    }

    return out;
  }

  function getFretPoint(index, fret, out = new V3()) {
    getFretPointLocal(index, fret, out);
    return root.localToWorld(out);
  }

  function pluck(index, velocity = 1, time = currentTime) {
    if (disposed) return null;

    const s = clamp(Math.round(index ?? 0), 0, 4);
    const state = strings[s].state;
    const strength = clamp(velocity, 0, 1.7);

    state.lastPluck = Number.isFinite(time) ? time : currentTime;
    state.velocity = Math.max(
      strength,
      state.amplitude * 120
    );

    state.phase += 0.49 + s * 0.033;
    state.sleeping = false;

    drumEnergy = clamp(drumEnergy + strength * 0.43, 0, 1.8);
    resonance = Math.max(resonance, strength);

    return strings[s];
  }

  function update(pose = {}, time = currentTime, dt = 1 / 60) {
    if (disposed) return;

    if (typeof time === 'object') {
      const frame = time;

      dt = frame.simulationDelta ?? frame.delta ?? frame.dt ?? dt;
      time = frame.simulationTime ?? frame.time ?? currentTime + dt;
    }

    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.125);
    time = Number.isFinite(time) ? time : currentTime + dt;

    if (time < currentTime - 0.001) reset();

    currentTime = time;
    lastPose = pose;

    const frets = pose.frets ?? pose.fingerFrets;
    const pressure = pose.pressure ?? pose.fingerPressure;
    const energy = clamp(pose.energy ?? pose.glow ?? 0, 0, 2);
    const charge = saturate(pose.charge ?? 0);
    const special = saturate(pose.special ?? pose.strum ?? 0);

    drumEnergy *= Math.exp(-dt * 10.4);
    resonance *= Math.exp(-dt * 7.3);

    for (let i = 0; i < strings.length; i++) {
      const string = strings[i];
      const state = string.state;

      const targetFret = clamp(
        Math.round(frets?.[i] ?? (i === 4 ? 5 : pose.fret ?? 0)),
        0, FRET_COUNT
      );

      const targetPressure = saturate(
        pressure?.[i] ?? (targetFret > 0 && i !== 4 ? 0.87 : 0)
      );

      if (targetFret !== state.fret) {
        state.fret = targetFret;
        state.sleeping = false;
      }

      state.pressure = pose.snap || dt === 0
        ? targetPressure
        : damp(state.pressure, targetPressure, 41, dt);

      vibrateString(string, currentTime, detail);

      const noteAge = Math.max(0, currentTime - state.lastPluck);

      const noteGlow = state.velocity *
        Math.exp(-noteAge * 12.8);

      string.material.emissiveIntensity =
        0.024 + noteGlow * 1.36 +
        energy * 0.24 + special * 0.93 +
        charge * 0.095;
    }

    const vibration = Math.sin(currentTime * 119) *
      drumEnergy * 0.00047;

    pot.vellum.position.z = HEAD_Z + vibration;

    bridge.position.z = HEAD_Z +
      Math.sin(currentTime * 85) * drumEnergy * 0.00032;

    resonanceRingMaterial.emissiveIntensity =
      0.05 + energy * 0.65 + resonance * 0.94 +
      special * 2.45 + charge * 0.31;

    resonanceRing.scale.setScalar(
      1 + Math.sin(currentTime * 62) * drumEnergy * 0.00075
    );

    const currentString = clamp(Math.round(pose.string ?? 2), 0, 4);

    getStringPointLocal(
      currentString,
      pose.pickDistance ?? 0.084,
      temporary
    );

    pickingAnchor.position.copy(temporary);

    getFretPointLocal(
      clamp(Math.round(pose.gripString ?? 1), 0, 3),
      pose.fret ?? 4,
      temporary
    );

    neckAnchor.position.copy(temporary);
  }

  function setDetail(level) {
    detail = clamp(
      Math.round(typeof level === 'object' ? level.level ?? 2 : level),
      0, 2
    );

    pot.decoration.visible = detail >= 1;

    for (const string of strings) {
      string.mesh.receiveShadow = detail >= 1;
    }
  }

  function reset() {
    currentTime = 0;
    drumEnergy = 0;
    resonance = 0;
    lastPose = createBanjoPose();

    bridge.position.z = HEAD_Z;
    pot.vellum.position.z = HEAD_Z;
    resonanceRing.scale.setScalar(1);
    resonanceRingMaterial.emissiveIntensity = 0.05;

    for (const string of strings) {
      Object.assign(
        string.state,
        makeVibrationState(string.index)
      );

      const position = string.geometry.getAttribute('position');

      position.array.set(
        string.geometry.userData.string.original
      );

      position.needsUpdate = true;
      string.material.emissiveIntensity = 0.024;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    const geometries = new Set();

    root.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
    });

    for (const geometry of geometries) geometry.dispose();
    for (const material of ownedMaterials) material.dispose();

    root.removeFromParent();
  }

  reset();
  setDetail(options.detail ?? options.quality?.level ?? 2);

  return {
    root,
    neck: neckAssembly.neck,
    drum: pot.drum,
    bridge,
    strings,
    muzzle,
    headstock: pegAssembly.headstock,
    pegs: pegAssembly.pegs,
    frets: neckAssembly.frets,
    fingerboard: neckAssembly.board,
    vellum: pot.vellum,
    tailpiece,
    resonanceRing,
    pickingAnchor,
    drumAnchor,
    neckAnchor,

    scaleLength: SCALE_LENGTH,
    bridgeX: BRIDGE_X,
    bridgeZ: BRIDGE_Z,
    nutX: NUT_X,
    boardZ: BOARD_Z,
    fretCount: FRET_COUNT,
    headRadius: HEAD_RADIUS,
    potRadius: POT_RADIUS,

    getStringPoint,
    getStringPointLocal,
    getFretPoint,
    getFretPointLocal,
    pluck,
    update,
    reset,
    setDetail,
    dispose,

    getMuzzle(out = new V3()) {
      return muzzle.getWorldPosition(out);
    },

    getMuzzleDirection(out = new V3()) {
      root.updateWorldMatrix(true, false);

      return out.set(1, 0, 0)
        .transformDirection(root.matrixWorld);
    },

    getStringLength(index) {
      return strings[clamp(Math.round(index), 0, 4)].length;
    },

    getFretX(fret) {
      return fretX(clamp(fret, 0, FRET_COUNT));
    },

    getResonance() {
      return resonance;
    },

    get pose() { return lastPose; },
    get time() { return currentTime; },
    get detail() { return detail; }
  };
}