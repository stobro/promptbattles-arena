import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, dampAngle, pulse, createRandom, hash32
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, lathe,
  shell, sculpt, ellipticalRing, mergeStatic
} from '../render/forms.js';

import {
  ENEMY, ENEMY_TYPES, PICKUPS, COLORS
} from '../data/game.js';

// Enemy vessels are built nose-left in their local XY plane. +Z is the
// decorated broadside. The view coordinator owns world translation and the
// flight-plane orientation; the fleet rig owns only local articulation.
//
// Each design has a readable mechanical verb:
//   Needle : fold
//   Clasp  : close
//   Ledger : cover
//   Bell   : shed
//   Suture : weave
//   Crown  : revolve

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const M4 = THREE.Matrix4;
const C = THREE.Color;

const TYPES = [
  'needle', 'clasp', 'ledger', 'bell', 'suture', 'crown'
];

const TYPE_STYLE = {
  needle: {
    paint: 0xf0e4cc,
    trim: 0x964438,
    glow: 0xff6846,
    exhaust: 0x73deff,
    size: 0.88
  },
  clasp: {
    paint: 0xe8a154,
    trim: 0x93432f,
    glow: 0xff442f,
    exhaust: 0x7adfff,
    size: 1.02
  },
  ledger: {
    paint: 0x9fb4ce,
    trim: 0x264569,
    glow: 0x64e8ff,
    exhaust: 0x8fabff,
    size: 1.13
  },
  bell: {
    paint: 0xd99b48,
    trim: 0x683f46,
    glow: 0xffbc53,
    exhaust: 0xff7656,
    size: 1.13
  },
  suture: {
    paint: 0xb7a1e3,
    trim: 0x4c316d,
    glow: 0xeb80ff,
    exhaust: 0x7ce8ff,
    size: 0.98
  },
  crown: {
    paint: 0xe6dcb8,
    trim: 0x853e4f,
    glow: 0xff3857,
    exhaust: 0xffbe65,
    size: 1.23
  },
  tug: {
    paint: 0xe7dfc5,
    trim: 0xc35934,
    glow: 0xffae47,
    exhaust: 0x60d9ff,
    size: 1.55
  },
  mine: {
    paint: 0xab6b3d,
    trim: 0x663444,
    glow: 0xff3f36,
    exhaust: 0xffad47,
    size: 0.48
  }
};

const PICKUP_STYLE = {
  winding: {
    color: 0xffa34d,
    secondary: 0xffda74,
    name: 'Copper Winding'
  },
  tea: {
    color: 0x5dffb2,
    secondary: 0xdeffb3,
    name: 'Sweet Tea'
  },
  capo: {
    color: 0xc68aff,
    secondary: 0xffc9ff,
    name: 'Brass Capo'
  }
};

function enemyName(value) {
  if (value && typeof value === 'object') {
    value = value.type ?? value.enemyType ?? value.key ?? value.id;
  }

  if (typeof value === 'number') {
    const table = Array.isArray(ENEMY_TYPES) ? ENEMY_TYPES : TYPES;
    const item = table[value] ?? TYPES[value];

    return typeof item === 'string'
      ? item.toLowerCase()
      : item?.key ?? item?.type ?? TYPES[value] ?? 'needle';
  }

  return String(value ?? 'needle').toLowerCase();
}

function pickupName(value) {
  const key = String(
    value?.type ?? value?.key ?? value ?? 'winding'
  ).toLowerCase().replace(/[^a-z]/g, '');

  if (key.includes('tea') || key.includes('repair') ||
    key.includes('health') || key === 'heal') return 'tea';

  if (key.includes('capo') || key.includes('rapid') ||
    key.includes('speed')) return 'capo';

  return 'winding';
}

function resolveType(value) {
  const key = enemyName(value);

  if (TYPES.includes(key)) return key;

  if (key === 'recoverytug' || key === 'recovery_tug' ||
    key === 'recovery-tug') return 'tug';

  if (key === 'mine' || key === 'pod' || key === 'minepod') return 'mine';

  if (key === 'tug') return 'tug';

  if (key.startsWith('pickup:') || key.startsWith('pickup_')) {
    return `pickup:${pickupName(key)}`;
  }

  if ([
    'winding', 'copper', 'copperwinding', 'copper_winding',
    'tea', 'sweettea', 'sweet_tea',
    'capo', 'brasscapo', 'brass_capo',
    'repair', 'rapid', 'harmony'
  ].includes(key)) {
    return `pickup:${pickupName(key)}`;
  }

  return 'needle';
}

function place(parent, geometry, material, position, rotation, name) {
  const object = attach(parent, mesh(geometry, material), position, rotation);

  if (name) object.name = name;

  object.castShadow = false;
  object.receiveShadow = false;

  return object;
}

function wire(parent, material, points, radius, options = {}) {
  return place(parent, sweep(points, radius, {
    segments: Math.max(4, (points.length - 1) * 3),
    sides: 7,
    ...options
  }), material, null, null, options.name);
}

function ring(parent, material, rx, ry, thickness, position, options = {}) {
  return place(parent, ellipticalRing(rx, ry, thickness, {
    segments: 34,
    sides: 7,
    ...options
  }), material, position, options.rotation, options.name);
}

function turn(parent, material, profile, position, options = {}) {
  return place(
    parent,
    lathe(profile, {
      axis: options.axis ?? 'z',
      segments: options.segments ?? 28,
      ...options
    }),
    material,
    position,
    options.rotation,
    options.name
  );
}

function plate(parent, material, outline, depth, position, options = {}) {
  const bevel = options.bevel ?? Math.min(0.008, depth * 0.2);

  return place(parent, shell(outline, depth, {
    bevel,
    bevelSegments: 2,
    rounded: options.rounded ?? bevel * 1.8,
    ...options
  }), material, position, options.rotation, options.name);
}

function oval(parent, material, radii, position, options = {}) {
  return place(parent, sculpt({
    radius: radii,
    widthSegments: options.segments ?? 22,
    heightSegments: options.heightSegments ?? 13,
    ...options
  }), material, position, options.rotation, options.name);
}

function rig(parent, name, role, position = [0, 0, 0], data = {}) {
  const root = group(name, parent);

  root.position.fromArray(position);
  root.userData.role = role;
  root.userData.dynamic = true;

  Object.assign(root.userData, data);

  return root;
}

function marker(parent, name, role, position) {
  const object = group(name, parent);

  object.position.fromArray(position);
  object.userData.role = role;
  object.userData.anchor = true;

  return object;
}

function owned(root, material) {
  root._ownedMaterials ??= new Set();
  root._ownedMaterials.add(material);
  return material;
}

function glow(root, color, intensity = 1) {
  const material = new THREE.MeshBasicMaterial({
    color: new C(color).multiplyScalar(intensity),
    fog: false,
    toneMapped: false
  });

  return owned(root, material);
}

function makePalette(root, materials, type) {
  const style = TYPE_STYLE[type] ?? TYPE_STYLE.needle;

  const paint = owned(root, materials.variant('enamel', {
    label: `Meridian • ${type} ceramic armor`,
    color: style.paint,
    metalness: 0.37,
    roughness: 0.29,
    rim: 0.16
  }));

  const trim = owned(root, materials.variant('gunmetal', {
    label: `Meridian • ${type} recognition stripe`,
    color: style.trim,
    metalness: 0.53,
    roughness: 0.39,
    rim: 0.11
  }));

  const lens = owned(root, new THREE.MeshPhysicalMaterial({
    name: `Meridian • ${type} optical glass`,
    color: new C(style.glow).multiplyScalar(0.31),
    emissive: style.glow,
    emissiveIntensity: 0.73,
    clearcoat: 1,
    clearcoatRoughness: 0.07,
    roughness: 0.13,
    metalness: 0.39,
    envMapIntensity: 1.76
  }));

  return {
    style,
    paint,
    trim,
    lens,
    dark: materials.get('gunmetal'),
    steel: materials.get('steel'),
    nickel: materials.get('nickel'),
    brass: materials.get('brass'),
    gold: materials.get('gold'),
    copper: materials.get('copper'),
    light: glow(root, style.glow, 2.8),
    hot: glow(root, style.glow, 4.9),
    exhaust: glow(root, style.exhaust, 3.7),
    white: glow(root, 0xfff4dc, 3.4)
  };
}

function makeRoot(type) {
  const root = group(`Meridian Trust • ${type}`);

  root.userData.fleetType = type;
  root.userData.dynamic = true;
  root.userData.baseScale = TYPE_STYLE[type]?.size ?? 1;

  return root;
}

function bake(root) {
  const batches = new Map();
  const remove = [];
  const sources = new Set();

  root.updateMatrixWorld(true);

  const inverse = new M4().copy(root.matrixWorld).invert();
  const transform = new M4();

  function walk(node) {
    if (node !== root && node.userData.dynamic) return;

    if (node.isMesh && !Array.isArray(node.material)) {
      let geometry = node.geometry.index
        ? node.geometry.toNonIndexed()
        : node.geometry.clone();

      transform.multiplyMatrices(inverse, node.matrixWorld);
      geometry.applyMatrix4(transform);

      for (const key of Object.keys(geometry.attributes)) {
        if (!['position', 'normal', 'uv'].includes(key)) {
          geometry.deleteAttribute(key);
        }
      }

      if (!geometry.attributes.normal) geometry.computeVertexNormals();

      if (!geometry.attributes.uv) {
        geometry.setAttribute('uv', new THREE.BufferAttribute(
          new Float32Array(geometry.attributes.position.count * 2), 2
        ));
      }

      let batch = batches.get(node.material);

      if (!batch) {
        batch = [];
        batches.set(node.material, batch);
      }

      batch.push(geometry);
      sources.add(node.geometry);
      remove.push(node);
    }

    for (const child of node.children) walk(child);
  }

  walk(root);

  for (const object of remove) object.removeFromParent();

  for (const [material, list] of batches) {
    const result = mergeGeometries(list, false);

    if (result) {
      result.computeBoundingSphere();
      result.name = `${root.name} • baked assembly`;

      place(root, result, material);

      for (const geometry of list) geometry.dispose();
    } else {
      for (const geometry of list) place(root, geometry, material);
    }
  }

  for (const geometry of sources) geometry.dispose();

  return root;
}

function finish(root, radius, dimensions) {
  root.userData.radius = radius;
  root.userData.dimensions = dimensions;

  root.traverse(object => {
    if (object.isMesh) {
      object.castShadow = false;
      object.receiveShadow = false;
    }

    if (object.userData.role) {
      object.userData.restPosition = object.position.toArray();
      object.userData.restRotation = [
        object.rotation.x, object.rotation.y, object.rotation.z
      ];
      object.userData.restScale = object.scale.toArray();
    }
  });

  root.updateMatrixWorld(true);

  // Standalone builders return an Object3D that is also usable as a rig
  // through its root property.
  Object.defineProperty(root, 'root', {
    configurable: true,
    get() { return this; }
  });

  return root;
}

function disposeRoot(root) {
  const geometries = new Set();

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
  });

  for (const geometry of geometries) geometry.dispose();

  if (root._ownedMaterials) {
    for (const material of root._ownedMaterials) material.dispose();
    root._ownedMaterials.clear();
  }

  root.removeFromParent();
}

function fuselage(parent, material, profile, options = {}) {
  const geometry = loft(profile, {
    radialSegments: options.radialSegments ?? 26,
    subdivisions: options.subdivisions ?? 2,
    power: options.power ?? 0.79,
    uvScale: [1.8, 2.1],
    name: options.name ?? 'Meridian • pressure hull',
    deform: options.deform
  });

  geometry.rotateZ(-Math.PI / 2);

  return place(parent, geometry, material, options.position);
}

function bearing(parent, palette, position, radius, options = {}) {
  const root = group('Meridian • concentric bearing', parent);

  root.position.fromArray(position);

  turn(root, palette.dark, [
    [0, -radius * 0.31],
    [radius * 0.81, -radius * 0.31],
    [radius, -radius * 0.16],
    [radius, radius * 0.13],
    [radius * 0.89, radius * 0.24],
    [radius * 0.62, radius * 0.26],
    [0, radius * 0.26]
  ], [0, 0, 0], {
    segments: options.segments ?? 24
  });

  ring(root, palette.brass, radius * 0.83, radius * 0.83,
    radius * 0.078, [0, 0, radius * 0.23], {
      segments: 24,
      sides: 6
    }
  );

  ring(root, options.lit ? palette.light : palette.steel,
    radius * 0.53, radius * 0.53,
    radius * 0.053, [0, 0, radius * 0.28], {
      segments: 22,
      sides: 6
    }
  );

  return root;
}

function optic(parent, palette, position, radius, options = {}) {
  const root = group('Meridian • tracking aperture', parent);

  root.position.fromArray(position);

  bearing(root, palette, [0, 0, 0], radius, { lit: true });

  oval(root, palette.lens,
    [radius * 0.57, radius * 0.57, radius * 0.29],
    [0, 0, radius * 0.28], {
      segments: 20,
      heightSegments: 12,
      name: 'Survey eye • curved lens'
    }
  );

  oval(root, palette.hot,
    [radius * 0.29, radius * 0.29, radius * 0.11],
    [0, 0, radius * 0.51], {
      segments: 16,
      heightSegments: 9,
      name: 'Survey eye • illuminated pupil'
    }
  );

  oval(root, palette.white,
    [radius * 0.095, radius * 0.065, radius * 0.034],
    [-radius * 0.15, radius * 0.17, radius * 0.59], {
      segments: 10,
      heightSegments: 6,
      name: 'Survey eye • specular glint'
    }
  );

  return root;
}

function engine(parent, palette, position, radius, index = 0) {
  const housing = group('Meridian • ceramic exhaust bell', parent);
  housing.position.fromArray(position);

  turn(housing, palette.dark, [
    [0, -radius * 0.84],
    [radius * 0.69, -radius * 0.84],
    [radius * 0.87, -radius * 0.57],
    [radius, -radius * 0.17],
    [radius * 0.96, radius * 0.23],
    [radius * 1.09, radius * 0.56],
    [radius * 1.07, radius * 0.71],
    [radius * 0.84, radius * 0.71],
    [radius * 0.69, radius * 0.39],
    [radius * 0.59, -radius * 0.14],
    [0, -radius * 0.14]
  ], [0, 0, 0], {
    axis: 'x',
    segments: 24,
    name: 'Meridian • flared exhaust shroud'
  });

  for (const [x, r, m] of [
    [-0.37, 0.94, palette.steel],
    [0.15, 0.97, palette.brass],
    [0.65, 1.04, palette.nickel]
  ]) {
    ring(housing, m, r * radius, r * radius, radius * 0.073,
      [x * radius, 0, 0], {
        plane: 'yz', segments: 24, sides: 6
      }
    );
  }

  const jet = rig(parent, 'Meridian • exhaust plume', 'jet', [
    position[0] + radius * 0.54, position[1], position[2]
  ], {
    index, radius
  });

  const envelope = loft([
    [0, radius * 0.64, radius * 0.64],
    [radius * 0.31, radius * 0.82, radius * 0.82],
    [radius * 0.76, radius * 0.63, radius * 0.63],
    [radius * 1.37, radius * 0.38, radius * 0.38],
    [radius * 1.93, radius * 0.23, radius * 0.23],
    [radius * 2.74, 0, 0]
  ], {
    radialSegments: 15,
    subdivisions: 2,
    name: 'Meridian • luminous exhaust'
  });

  envelope.rotateZ(-Math.PI / 2);
  place(jet, envelope, palette.exhaust);

  marker(jet, 'Meridian • trail origin', 'trail', [
    radius * 1.88, 0, 0
  ]);

  return jet;
}

function hazardStripe(parent, palette, from, to, side = 1) {
  const a = new V3().fromArray(from);
  const b = new V3().fromArray(to);
  const p = new V3();
  const q = new V3();

  for (let i = 0; i < 4; i++) {
    const t = i / 4;

    p.copy(a).lerp(b, t + 0.028);
    q.copy(a).lerp(b, t + 0.137);

    p.y -= 0.012 * side;
    q.y += 0.012 * side;

    wire(parent, i % 2 ? palette.brass : palette.trim, [
      p.toArray(), q.toArray()
    ], 0.0056, {
      sides: 5,
      segments: 2,
      name: 'Meridian • diagonal survey mark'
    });
  }
}

function addRecognitionMark(parent, palette, x, y, z, size = 0.041) {
  // An open meridian with three independent survey ticks.
  ring(parent, palette.brass, size, size, size * 0.086,
    [x, y, z], {
      segments: 28,
      sides: 5,
      angleStart: 0.41,
      angleLength: TAU - 0.82,
      closed: false,
      name: 'Trust • meridian insignia'
    }
  );

  wire(parent, palette.brass, [
    [x, y - size * 1.19, z],
    [x, y + size * 1.19, z]
  ], size * 0.083, {
    sides: 5, segments: 2
  });

  for (let i = 0; i < 3; i++) {
    const yy = y + (i - 1) * size * 0.37;

    wire(parent, palette.brass, [
      [x + size * 0.57, yy, z],
      [x + size * (i === 1 ? 1.34 : 1.11), yy, z]
    ], size * 0.064, { sides: 4, segments: 2 });
  }
}

export function buildNeedle(materials) {
  const root = makeRoot('needle');
  const p = makePalette(root, materials, 'needle');
  const body = group('Needle • survey fuselage', root);

  fuselage(body, p.paint, [
    [-0.493, 0, 0],
    [-0.455, 0.017, 0.021],
    [-0.371, 0.038, 0.041],
    [-0.229, 0.064, 0.059],
    [-0.113, 0.082, 0.074],
    [0.013, 0.091, 0.078],
    [0.124, 0.082, 0.071],
    [0.219, 0.056, 0.053],
    [0.273, 0.043, 0.044]
  ], {
    radialSegments: 24,
    power: 0.75,
    name: 'Needle • tapered porcelain hull'
  });

  wire(body, p.brass, [
    [-0.481, 0, 0.004],
    [-0.319, 0, 0.053],
    [-0.191, 0, 0.071],
    [0.107, 0, 0.079]
  ], [0.002, 0.006, 0.0053, 0.003], {
    segments: 15, sides: 6
  });

  for (const side of [-1, 1]) {
    const wing = rig(root, 'Needle • folding compass wing', 'wing',
      [-0.027, side * 0.041, 0], { side }
    );

    const wingBody = group('Needle • wing carving', wing);

    plate(wingBody, p.paint, [
      [-0.067, side * 0.008],
      [-0.039, side * 0.075],
      [0.093, side * 0.21],
      [0.246, side * 0.349],
      [0.309, side * 0.371],
      [0.32, side * 0.345],
      [0.244, side * 0.19],
      [0.181, side * 0.057],
      [0.083, side * 0.006]
    ], 0.033, [0, 0, -0.011], {
      bevel: 0.005,
      rounded: 0.011,
      name: 'Needle • swept compass blade'
    });

    plate(wingBody, p.trim, [
      [0.057, side * 0.116],
      [0.127, side * 0.189],
      [0.235, side * 0.292],
      [0.276, side * 0.311],
      [0.203, side * 0.184],
      [0.119, side * 0.106]
    ], 0.008, [0, 0, 0.01], {
      bevel: 0.0014,
      rounded: 0.004,
      name: 'Needle • identification stripe'
    });

    wire(wingBody, p.brass, [
      [-0.043, side * 0.049, 0.014],
      [0.066, side * 0.169, 0.015],
      [0.202, side * 0.298, 0.014],
      [0.3, side * 0.364, 0.012]
    ], [0.005, 0.0061, 0.005, 0.002], {
      segments: 12, sides: 6
    });

    wire(wingBody, p.light, [
      [0.22, side * 0.311, 0.019],
      [0.288, side * 0.354, 0.019]
    ], 0.0044, { segments: 3, sides: 6 });

    wire(wingBody, p.dark, [
      [0.045, side * 0.044, -0.021],
      [0.149, side * 0.187, -0.031],
      [0.268, side * 0.343, -0.019]
    ], [0.021, 0.016, 0.006], {
      segments: 10, sides: 7
    });

    bearing(wingBody, p, [0.017, side * 0.047, 0.021], 0.036);
    bake(wingBody);

    const fin = plate(body, p.trim, [
      [0.071, side * 0.035],
      [0.147, side * 0.091],
      [0.283, side * 0.112],
      [0.247, side * 0.031]
    ], 0.019, [0, 0, -0.037], {
      bevel: 0.003,
      rounded: 0.007
    });

    fin.rotation.x = side * 0.35;
  }

  optic(body, p, [-0.143, 0, 0.059], 0.046);

  engine(root, p, [0.228, 0, 0], 0.059);

  marker(root, 'Needle • survey point', 'muzzle', [-0.486, 0, 0.005]);

  bake(body);
  return finish(root, 0.31, [0.91, 0.83, 0.196]);
}

export function buildClasp(materials) {
  const root = makeRoot('clasp');
  const p = makePalette(root, materials, 'clasp');

  const body = group('Clasp • recovery crawler', root);

  fuselage(body, p.dark, [
    [-0.217, 0.073, 0.073],
    [-0.181, 0.128, 0.1],
    [-0.104, 0.159, 0.123],
    [0.012, 0.178, 0.14],
    [0.133, 0.169, 0.131],
    [0.223, 0.126, 0.113],
    [0.283, 0.085, 0.082]
  ], {
    radialSegments: 28,
    power: 0.69,
    name: 'Clasp • armored capstan'
  });

  for (const side of [-1, 1]) {
    const cheek = plate(body, p.paint, [
      [-0.181, side * 0.031],
      [-0.193, side * 0.113],
      [-0.104, side * 0.182],
      [0.077, side * 0.192],
      [0.189, side * 0.144],
      [0.251, side * 0.084],
      [0.172, side * 0.035],
      [0.004, side * 0.063]
    ], 0.089, [0, 0, 0.043], {
      bevel: 0.014,
      rounded: 0.022,
      name: 'Clasp • ceramic cheek armor'
    });

    cheek.rotation.x = side * 0.11;

    wire(body, p.trim, [
      [-0.126, side * 0.151, 0.09],
      [-0.021, side * 0.174, 0.101],
      [0.101, side * 0.156, 0.096],
      [0.184, side * 0.117, 0.086]
    ], [0.009, 0.013, 0.011, 0.004], {
      segments: 13, sides: 7
    });

    bearing(body, p, [-0.118, side * 0.129, 0.105], 0.059);

    const jaw = rig(root, 'Clasp • articulated capture jaw', 'jaw',
      [-0.121, side * 0.114, 0.023], { side }
    );

    const arm = group('Clasp • hooked arm', jaw);

    const outline = [
      [0.047, -0.031],
      [-0.025, -0.051],
      [-0.119, -0.063],
      [-0.211, -0.051],
      [-0.291, -0.018],
      [-0.346, 0.028],
      [-0.366, 0.073],
      [-0.354, 0.095],
      [-0.325, 0.088],
      [-0.264, 0.043],
      [-0.188, 0.022],
      [-0.113, 0.026],
      [-0.064, 0.049],
      [-0.011, 0.045],
      [0.039, 0.025]
    ].map(([x, y]) => [x, -y * side]);

    plate(arm, p.paint, outline, 0.071, [0, 0, 0], {
      bevel: 0.009,
      rounded: 0.015,
      name: 'Clasp • machined capture jaw'
    });

    const path = [
      [0.009, side * 0.023, 0.039],
      [-0.101, side * 0.045, 0.04],
      [-0.201, side * 0.036, 0.04],
      [-0.283, side * 0.007, 0.039],
      [-0.333, -side * 0.047, 0.037]
    ];

    wire(arm, p.brass, path, [
      0.009, 0.012, 0.011, 0.008, 0.004
    ], { segments: 18, sides: 7 });

    wire(arm, p.light, [
      [-0.159, -side * 0.014, 0.04],
      [-0.241, -side * 0.025, 0.04],
      [-0.311, -side * 0.061, 0.039]
    ], 0.0051, { segments: 9, sides: 6 });

    for (let i = 0; i < 4; i++) {
      const x = -0.137 - i * 0.043;
      const y = -side * (0.013 + i * 0.006);

      plate(arm, p.dark, [
        [x - 0.015, y],
        [x + 0.013, y],
        [x - 0.001, y - side * 0.026]
      ], 0.043, [0, 0, -0.004], {
        bevel: 0.003,
        rounded: 0.003,
        name: 'Clasp • toothed contact pad'
      });
    }

    turn(arm, p.nickel, [
      [0, -0.061], [0.031, -0.061],
      [0.039, -0.049], [0.039, 0.049],
      [0.032, 0.061], [0, 0.061]
    ], [0, 0, 0], { segments: 20 });

    marker(jaw, 'Clasp • jaw tip', 'jawTip', [
      -0.344, -side * 0.071, 0
    ]);

    bake(arm);

    engine(root, p, [0.207, side * 0.079, -0.019], 0.057,
      side > 0 ? 1 : 0
    );
  }

  optic(body, p, [-0.027, 0, 0.129], 0.092);

  addRecognitionMark(body, p, 0.136, 0, 0.137, 0.035);

  marker(root, 'Clasp • recovery origin', 'muzzle', [
    -0.218, 0, 0.027
  ]);

  bake(body);
  return finish(root, 0.39, [0.91, 0.69, 0.31]);
}

const SHIELD_VERTEX = `
  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vEye;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);

    vUv = uv;
    vViewNormal = normalize(normalMatrix * normal);
    vEye = -mv.xyz;

    gl_Position = projectionMatrix * mv;
  }
`;

const SHIELD_FRAGMENT = `
  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vEye;

  uniform vec3 uColor;
  uniform float uTime;
  uniform float uStrength;
  uniform float uImpact;

  float line(float x, float width) {
    float d = abs(fract(x + 0.5) - 0.5);
    return 1.0 - smoothstep(width, width + fwidth(x), d);
  }

  void main() {
    float edge = abs(vUv.x * 2.0 - 1.0);
    float end = abs(vUv.y * 2.0 - 1.0);

    float rim = pow(
      1.0 - abs(dot(normalize(vViewNormal), normalize(vEye))),
      2.3
    );

    float panels = line(vUv.y * 7.0, 0.021);
    float rings = line(vUv.x * 4.0, 0.016);
    float scan = line(vUv.y * 1.8 - uTime * 0.7, 0.017);

    float border = smoothstep(0.84, 1.0, edge) +
      smoothstep(0.91, 1.0, end);

    float pattern = 0.09 + panels * 0.28 +
      rings * 0.12 + rim * 0.31 +
      border * 0.66 + scan * 0.19;

    float flash = uImpact * (
      0.53 + 0.47 * sin(vUv.y * 47.0 - uTime * 17.0)
    );

    vec3 color = uColor * (pattern + flash * 1.7);

    gl_FragColor = vec4(
      color,
      clamp(uStrength * (0.24 + pattern * 0.53 + flash), 0.0, 1.0)
    );
  }
`;

function shieldGeometry() {
  const rows = 36;
  const columns = 10;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    const a = lerp(-1.09, 1.09, v);

    for (let i = 0; i <= columns; i++) {
      const u = i / columns;
      const z = (u - 0.5) * 0.48;
      const r = 0.493 - z * z * 0.39;

      positions.push(
        -Math.cos(a) * r + 0.021,
        Math.sin(a) * r * 1.08,
        z
      );

      uvs.push(u, v);

      if (i < columns && j < rows) {
        const k = j * (columns + 1) + i;
        const b = k + 1;
        const c = k + columns + 1;
        const d = c + 1;

        indices.push(k, b, c, b, d, c);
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

  return geometry;
}

function shieldMaterial(color) {
  return new THREE.ShaderMaterial({
    name: 'Ledger • segmented indemnity field',
    uniforms: {
      uColor: { value: new C(color).multiplyScalar(1.93) },
      uTime: { value: 0 },
      uStrength: { value: 1 },
      uImpact: { value: 0 }
    },
    vertexShader: SHIELD_VERTEX,
    fragmentShader: SHIELD_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false
  });
}

export function buildLedger(materials) {
  const root = makeRoot('ledger');
  const p = makePalette(root, materials, 'ledger');

  const body = group('Ledger • escort cutter', root);

  fuselage(body, p.dark, [
    [-0.298, 0.051, 0.065],
    [-0.262, 0.128, 0.111],
    [-0.192, 0.176, 0.146],
    [-0.067, 0.201, 0.16],
    [0.073, 0.191, 0.15],
    [0.214, 0.149, 0.127],
    [0.303, 0.093, 0.102]
  ], {
    power: 0.61,
    name: 'Ledger • faceted escrow vault'
  });

  for (const side of [-1, 1]) {
    plate(body, p.paint, [
      [-0.281, side * 0.032],
      [-0.243, side * 0.162],
      [-0.172, side * 0.231],
      [-0.068, side * 0.282],
      [0.117, side * 0.289],
      [0.292, side * 0.209],
      [0.318, side * 0.132],
      [0.192, side * 0.091],
      [-0.041, side * 0.047]
    ], 0.118, [0, 0, 0.047], {
      bevel: 0.018,
      rounded: 0.027,
      name: 'Ledger • layered account plate'
    });

    plate(body, p.trim, [
      [-0.179, side * 0.137],
      [-0.068, side * 0.236],
      [0.114, side * 0.247],
      [0.233, side * 0.184],
      [0.142, side * 0.153],
      [-0.041, side * 0.119]
    ], 0.016, [0, 0, 0.111], {
      bevel: 0.003, rounded: 0.007
    });

    for (let i = 0; i < 5; i++) {
      const x = -0.087 + i * 0.051;

      wire(body, i === 2 ? p.light : p.brass, [
        [x, side * 0.16, 0.123],
        [x + 0.021, side * 0.213, 0.123]
      ], 0.0041, {
        segments: 3, sides: 5, name: 'Ledger • tally mark'
      });
    }

    const projector = rig(root,
      'Ledger • shield projector', 'projector',
      [-0.178, side * 0.214, 0.032], { side }
    );

    const assembly = group('Ledger • projector hardware', projector);

    wire(assembly, p.dark, [
      [0.021, 0, 0],
      [-0.044, side * 0.057, 0],
      [-0.062, side * 0.139, 0],
      [-0.081, side * 0.196, 0]
    ], [0.039, 0.044, 0.036, 0.027], {
      segments: 14, sides: 9
    });

    wire(assembly, p.brass, [
      [0.016, 0, 0.035],
      [-0.038, side * 0.071, 0.041],
      [-0.072, side * 0.175, 0.029]
    ], 0.0081, { segments: 10, sides: 6 });

    optic(assembly, p, [-0.079, side * 0.193, 0.014], 0.043);

    bake(assembly);

    engine(root, p, [0.254, side * 0.117, -0.012],
      0.069, side === 1 ? 1 : 0
    );
  }

  optic(body, p, [-0.083, 0, 0.143], 0.083);

  for (let i = 0; i < 4; i++) {
    const x = 0.049 + i * 0.043;

    wire(body, p.nickel, [
      [x, -0.049, 0.143],
      [x + 0.012, 0, 0.159],
      [x, 0.049, 0.143]
    ], 0.007, { segments: 7, sides: 6 });
  }

  const shield = rig(root, 'Ledger • forward field', 'shield');

  const field = place(
    shield,
    shieldGeometry(),
    owned(root, shieldMaterial(0x55d9ff))
  );

  field.renderOrder = 5;
  field.userData.shieldSurface = true;
  field.material.forceSinglePass = true;

  const edges = group('Ledger • field boundaries', shield);

  for (const z of [-0.216, 0.216]) {
    for (let i = 0; i < 7; i++) {
      const a0 = lerp(-1.09, 1.09, i / 7) + 0.027;
      const a1 = lerp(-1.09, 1.09, (i + 1) / 7) - 0.027;

      const path = [];

      for (let j = 0; j <= 5; j++) {
        const a = lerp(a0, a1, j / 5);

        path.push([
          -Math.cos(a) * 0.474 + 0.021,
          Math.sin(a) * 0.512,
          z
        ]);
      }

      wire(edges, p.light, path, 0.0051, {
        segments: 8, sides: 5
      });
    }
  }

  bake(edges);

  marker(root, 'Ledger • emitter', 'muzzle', [-0.29, 0, 0.027]);

  bake(body);
  return finish(root, 0.42, [0.97, 1.01, 0.48]);
}

function buildMinePod(parent, p, index, side) {
  const root = rig(parent, 'Bell • detachable mine pod', 'pod',
    [0.014 + index * 0.103, side * 0.234, 0.007], {
      index: index + (side > 0 ? 3 : 0),
      side
    }
  );

  const shellRoot = group('Bell • mine casing', root);

  fuselage(shellRoot, p.trim, [
    [-0.073, 0, 0],
    [-0.064, 0.027, 0.029],
    [-0.041, 0.044, 0.046],
    [-0.009, 0.049, 0.049],
    [0.037, 0.046, 0.046],
    [0.058, 0.034, 0.034],
    [0.069, 0, 0]
  ], {
    radialSegments: 16,
    subdivisions: 2,
    power: 0.72
  });

  ring(shellRoot, p.brass, 0.048, 0.048, 0.0053, [0, 0, 0], {
    plane: 'yz',
    sides: 5,
    segments: 18
  });

  wire(shellRoot, p.light, [
    [-0.034, 0, 0.041],
    [0.025, 0, 0.046]
  ], 0.005, { sides: 5, segments: 3 });

  bake(shellRoot);
  return root;
}

export function buildBell(materials) {
  const root = makeRoot('bell');
  const p = makePalette(root, materials, 'bell');
  const body = group('Bell • deposition carrier', root);

  fuselage(body, p.paint, [
    [-0.39, 0.017, 0.017],
    [-0.361, 0.081, 0.084],
    [-0.301, 0.134, 0.131],
    [-0.206, 0.181, 0.157],
    [-0.113, 0.192, 0.18],
    [-0.037, 0.176, 0.164],
    [0.047, 0.192, 0.171],
    [0.149, 0.244, 0.219],
    [0.246, 0.288, 0.253],
    [0.303, 0.289, 0.253],
    [0.335, 0.263, 0.224]
  ], {
    radialSegments: 30,
    power: 0.89,
    name: 'Bell • sweeping foundry hull'
  });

  for (const [x, r, m, width] of [
    [-0.301, 0.136, p.brass, 0.009],
    [-0.167, 0.185, p.dark, 0.021],
    [-0.117, 0.19, p.brass, 0.012],
    [0.009, 0.184, p.trim, 0.019],
    [0.127, 0.231, p.brass, 0.009],
    [0.254, 0.282, p.dark, 0.019],
    [0.31, 0.276, p.gold, 0.012]
  ]) {
    ring(body, m, r, r * 0.91, width, [x, 0, 0], {
      plane: 'yz', segments: 36, sides: 7
    });
  }

  const drum = rig(root, 'Bell • rotary mine magazine', 'magazine');

  const ribs = group('Bell • spiral loading rails', drum);

  for (let i = 0; i < 10; i++) {
    const angle = i / 10 * TAU;

    const path = [];

    for (let j = 0; j <= 9; j++) {
      const t = j / 9;
      const a = angle + t * 0.61;
      const r = lerp(0.179, 0.282, smooth(0.01, 0.96, t));

      path.push([
        lerp(-0.048, 0.286, t),
        Math.cos(a) * r,
        Math.sin(a) * r * 0.91
      ]);
    }

    wire(ribs, i % 2 ? p.brass : p.trim, path, 0.011, {
      segments: 17,
      sides: 6
    });
  }

  bake(ribs);

  for (const side of [-1, 1]) {
    const rack = group('Bell • magazine rack', body);

    wire(rack, p.dark, [
      [-0.159, side * 0.159, 0],
      [-0.019, side * 0.233, 0],
      [0.159, side * 0.279, 0],
      [0.267, side * 0.267, 0]
    ], [0.031, 0.034, 0.031, 0.019], {
      segments: 15, sides: 8
    });

    for (let i = 0; i < 3; i++) {
      buildMinePod(root, p, i, side);
    }

    const fin = plate(body, p.trim, [
      [-0.113, side * 0.092],
      [0.018, side * 0.163],
      [0.247, side * 0.318],
      [0.346, side * 0.346],
      [0.302, side * 0.224],
      [0.127, side * 0.136]
    ], 0.031, [0, 0, -0.084], {
      bevel: 0.005,
      rounded: 0.009
    });

    fin.rotation.x = side * 0.26;
  }

  optic(body, p, [-0.242, 0, 0.138], 0.069);

  addRecognitionMark(body, p, -0.054, 0, 0.175, 0.039);

  engine(root, p, [0.292, 0, 0], 0.126);

  marker(root, 'Bell • mine ejection socket', 'muzzle', [
    0.317, -0.203, 0.089
  ]);

  bake(body);
  return finish(root, 0.43, [0.99, 0.74, 0.61]);
}

export function buildSuture(materials) {
  const root = makeRoot('suture');
  const p = makePalette(root, materials, 'suture');
  const body = group('Suture • paired tension hulls', root);

  for (const side of [-1, 1]) {
    const hull = group('Suture • slender skiff', body);
    hull.position.y = side * 0.131;
    hull.rotation.z = side * -0.12;

    fuselage(hull, p.paint, [
      [-0.393, 0, 0],
      [-0.357, 0.022, 0.024],
      [-0.257, 0.043, 0.044],
      [-0.128, 0.058, 0.057],
      [0.027, 0.062, 0.067],
      [0.142, 0.057, 0.059],
      [0.266, 0.043, 0.043],
      [0.302, 0.029, 0.032]
    ], {
      radialSegments: 20,
      subdivisions: 2,
      name: 'Suture • spindle hull'
    });

    wire(hull, p.trim, [
      [-0.317, 0, 0.029],
      [-0.163, 0, 0.058],
      [0.026, 0, 0.068],
      [0.207, 0, 0.052]
    ], [0.004, 0.009, 0.011, 0.005], {
      segments: 13,
      sides: 6
    });

    wire(hull, p.light, [
      [-0.361, 0, 0.022],
      [-0.297, 0, 0.04],
      [-0.21, 0, 0.05]
    ], 0.0042, { segments: 8, sides: 5 });

    const vane = rig(root, 'Suture • cable guide', 'guide',
      [-0.006, side * 0.14, 0.017], { side }
    );

    const hardware = group('Suture • threader assembly', vane);

    plate(hardware, p.trim, [
      [-0.079, side * 0.008],
      [-0.018, side * 0.069],
      [0.201, side * 0.242],
      [0.277, side * 0.263],
      [0.263, side * 0.199],
      [0.128, side * 0.071],
      [0.061, side * 0.019]
    ], 0.026, [0, 0, 0], {
      bevel: 0.004,
      rounded: 0.009
    });

    wire(hardware, p.light, [
      [-0.016, side * 0.047, 0.016],
      [0.097, side * 0.136, 0.019],
      [0.212, side * 0.221, 0.016]
    ], [0.004, 0.007, 0.004], {
      segments: 11,
      sides: 6
    });

    ring(hardware, p.brass, 0.053, 0.043, 0.008,
      [0.237, side * 0.232, 0.021], {
        segments: 24, sides: 6
      }
    );

    ring(hardware, p.light, 0.036, 0.029, 0.004,
      [0.237, side * 0.232, 0.023], {
        segments: 20, sides: 5
      }
    );

    marker(vane, 'Suture • cable eyelet', 'tether', [
      0.237, side * 0.232, 0.023
    ]);

    bake(hardware);

    engine(root, p,
      [0.262, side * 0.105, -0.005],
      0.051, side === 1 ? 1 : 0
    );
  }

  for (const x of [-0.117, 0.102]) {
    const outline = [
      [x - 0.045, -0.137],
      [x + 0.034, -0.137],
      [x + 0.048, -0.051],
      [x + 0.048, 0.051],
      [x + 0.034, 0.137],
      [x - 0.045, 0.137],
      [x - 0.031, 0.056],
      [x - 0.031, -0.056]
    ];

    plate(body, p.dark, outline, 0.063, [0, 0, -0.017], {
      bevel: 0.007,
      rounded: 0.013
    });
  }

  const spool = rig(root, 'Suture • cable shuttle', 'spool');
  const spoolBody = group('Suture • fine cable spool', spool);

  for (const [r, width, z, material] of [
    [0.123, 0.012, -0.027, p.dark],
    [0.121, 0.009, 0.038, p.brass],
    [0.097, 0.012, 0.014, p.trim],
    [0.081, 0.005, 0.043, p.light]
  ]) {
    ring(spoolBody, material, r, r, width, [0, 0, z], {
      segments: 34, sides: 6
    });
  }

  for (let i = 0; i < 5; i++) {
    const a = i / 5 * TAU;

    wire(spoolBody, p.brass, [
      [Math.cos(a) * 0.043, Math.sin(a) * 0.043, 0.033],
      [Math.cos(a) * 0.111, Math.sin(a) * 0.111, 0.034]
    ], 0.006, { segments: 3, sides: 5 });
  }

  bake(spoolBody);

  optic(body, p, [0, 0, 0.041], 0.052);

  marker(root, 'Suture • central knot', 'muzzle', [-0.118, 0, 0.019]);
  marker(root, 'Suture • primary cable', 'tetherCenter', [0, 0, 0.073]);

  bake(body);
  return finish(root, 0.35, [0.89, 0.84, 0.196]);
}

export function buildCrown(materials) {
  const root = makeRoot('crown');
  const p = makePalette(root, materials, 'crown');
  const body = group('Crown • central audit chamber', root);

  turn(body, p.dark, [
    [0, -0.149],
    [0.084, -0.149],
    [0.149, -0.118],
    [0.19, -0.076],
    [0.204, -0.023],
    [0.197, 0.043],
    [0.17, 0.091],
    [0.127, 0.132],
    [0, 0.137]
  ], [0, 0, 0], {
    segments: 42,
    name: 'Crown • armored receiver'
  });

  for (const [radius, width, z, material] of [
    [0.197, 0.019, 0.013, p.brass],
    [0.176, 0.014, 0.079, p.paint],
    [0.149, 0.008, 0.107, p.light],
    [0.126, 0.012, 0.129, p.gold]
  ]) {
    ring(body, material, radius, radius, width, [0, 0, z], {
      segments: 43, sides: 8
    });
  }

  optic(body, p, [0, 0, 0.127], 0.102);

  for (let layer = 0; layer < 2; layer++) {
    const rotor = rig(root,
      layer ? 'Crown • inner counter-rotor' : 'Crown • outer census vanes',
      'crownRotor',
      [0, 0, layer === 0 ? -0.049 : 0.025],
      { layer, direction: layer === 0 ? 1 : -1 }
    );

    const carving = group('Crown • petal assembly', rotor);
    const count = layer === 0 ? 8 : 6;

    const radius = layer === 0 ? 0.448 : 0.322;

    ring(carving, layer ? p.brass : p.trim,
      radius * 0.69, radius * 0.69,
      layer ? 0.014 : 0.019, [0, 0, 0], {
        segments: 56, sides: 7
      }
    );

    for (let i = 0; i < count; i++) {
      const a = i / count * TAU + layer * 0.23;

      const shape = layer === 0 ? [
        [0.156, -0.041],
        [0.214, -0.069],
        [0.324, -0.081],
        [0.421, -0.044],
        [0.463, -0.006],
        [0.447, 0.034],
        [0.371, 0.061],
        [0.271, 0.072],
        [0.188, 0.044]
      ] : [
        [0.139, -0.023],
        [0.197, -0.048],
        [0.277, -0.053],
        [0.337, -0.009],
        [0.314, 0.043],
        [0.237, 0.054],
        [0.159, 0.033]
      ];

      const petal = plate(
        carving,
        layer ? p.brass : i % 2 ? p.paint : p.trim,
        shape,
        layer ? 0.034 : 0.052,
        [0, 0, 0],
        {
          bevel: layer ? 0.005 : 0.008,
          rounded: 0.011,
          name: 'Crown • curved census vane'
        }
      );

      petal.rotation.z = a;

      const cs = Math.cos(a);
      const sn = Math.sin(a);

      const r0 = layer ? 0.204 : 0.249;
      const r1 = layer ? 0.302 : 0.423;
      const depth = layer ? 0.023 : 0.032;

      wire(carving, layer ? p.light : p.brass, [
        [cs * r0, sn * r0, depth],
        [cs * (r0 + r1) * 0.5, sn * (r0 + r1) * 0.5, depth + 0.003],
        [cs * r1, sn * r1, depth]
      ], [0.003, 0.006, 0.003], {
        sides: 6, segments: 7
      });

      if (!layer) {
        bearing(carving, p, [
          cs * 0.365, sn * 0.365, 0.026
        ], 0.036, { lit: i % 2 === 0 });

        marker(rotor, `Crown • radial outlet ${i + 1}`, 'radialMuzzle',
          [cs * 0.438, sn * 0.438, 0.031]
        );
      }
    }

    bake(carving);
  }

  for (const side of [-1, 1]) {
    engine(root, p, [0.144, side * 0.092, -0.109], 0.061,
      side > 0 ? 1 : 0
    );
  }

  marker(root, 'Crown • central emitter', 'muzzle', [-0.209, 0, 0.081]);

  bake(body);
  return finish(root, 0.45, [0.96, 0.96, 0.423]);
}

function buildMine(materials) {
  const root = makeRoot('mine');
  const p = makePalette(root, materials, 'mine');
  const body = group('Bell • detached collection mine', root);

  const casing = loft([
    [-0.176, 0, 0],
    [-0.153, 0.064, 0.064],
    [-0.101, 0.119, 0.119],
    [-0.041, 0.139, 0.139],
    [0.041, 0.139, 0.139],
    [0.101, 0.119, 0.119],
    [0.153, 0.064, 0.064],
    [0.176, 0, 0]
  ], {
    radialSegments: 18,
    subdivisions: 2,
    power: 0.67
  });

  place(body, casing, p.dark);

  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU;
    const cs = Math.cos(a);
    const sn = Math.sin(a);

    const fin = plate(body, p.paint, [
      [0.09, -0.023],
      [0.151, -0.041],
      [0.218, -0.009],
      [0.224, 0.008],
      [0.141, 0.038],
      [0.091, 0.023]
    ], 0.046, [0, 0, 0], {
      bevel: 0.006, rounded: 0.009
    });

    fin.rotation.z = a;

    wire(body, p.hot, [
      [cs * 0.162, sn * 0.162, 0.023],
      [cs * 0.206, sn * 0.206, 0.023]
    ], 0.006, { segments: 2, sides: 5 });
  }

  optic(body, p, [0, 0, 0.126], 0.077);

  marker(root, 'Mine • discharge point', 'muzzle', [0, 0, 0.18]);

  bake(body);
  return finish(root, 0.2, [0.45, 0.45, 0.35]);
}

function pickupPalette(root, materials, type) {
  const style = PICKUP_STYLE[type];

  return {
    style,
    dark: materials.get('gunmetal'),
    brass: materials.get('brass'),
    copper: materials.get('copper'),
    steel: materials.get('steel'),
    nickel: materials.get('nickel'),
    gold: materials.get('gold'),
    enamel: materials.get('enamel'),
    tea: materials.get('tea'),
    light: glow(root, style.color, 2.69),
    hot: glow(root, style.secondary, 3.67)
  };
}

export function buildPickup(type, materials) {
  if (type?.get && !materials?.get) {
    const swap = materials;
    materials = type;
    type = swap;
  }

  const key = pickupName(type);
  const root = makeRoot(`pickup:${key}`);
  const p = pickupPalette(root, materials, key);

  root.name = `Pickup • ${p.style.name}`;
  root.userData.pickupType = key;
  root.userData.baseScale = 1;

  const halo = rig(root, 'Pickup • orbital frame', 'pickupHalo');
  const haloBody = group('Pickup • orbit hardware', halo);

  for (let i = 0; i < 3; i++) {
    const start = i / 3 * TAU + 0.097;

    ring(haloBody, p.light, 0.213, 0.213, 0.0063, [0, 0, 0], {
      angleStart: start,
      angleLength: TAU / 3 - 0.194,
      closed: false,
      segments: 23,
      sides: 6
    });

    ring(haloBody, p.brass, 0.229, 0.229, 0.0041, [0, 0, -0.006], {
      angleStart: start + 0.15,
      angleLength: TAU / 3 - 0.49,
      closed: false,
      segments: 23,
      sides: 6
    });

    const a = start - 0.097;
    const cs = Math.cos(a);
    const sn = Math.sin(a);

    const diamond = plate(haloBody, p.hot, [
      [-0.014, 0], [0, -0.024], [0.014, 0], [0, 0.024]
    ], 0.009, [cs * 0.217, sn * 0.217, 0.002], {
      bevel: 0.0015, rounded: 0.002
    });

    diamond.rotation.z = a;
  }

  bake(haloBody);

  const emblem = rig(root, 'Pickup • collectible', 'pickupEmblem');
  const object = group('Pickup • hand-sized treasure', emblem);

  if (key === 'winding') {
    turn(object, p.dark, [
      [0, -0.096],
      [0.071, -0.096],
      [0.079, -0.087],
      [0.063, -0.074],
      [0.051, -0.068],
      [0.051, 0.068],
      [0.063, 0.074],
      [0.079, 0.087],
      [0.071, 0.096],
      [0, 0.096]
    ], [0, 0, 0], {
      axis: 'y', segments: 30,
      name: 'Copper Winding • porcelain bobbin'
    });

    for (const side of [-1, 1]) {
      ring(object, p.gold, 0.079, 0.079, 0.009,
        [0, side * 0.088, 0], {
          plane: 'xz', segments: 30, sides: 7
        }
      );
    }

    const helix = [];

    for (let j = 0; j <= 134; j++) {
      const t = j / 134;
      const a = t * TAU * 9.7;

      helix.push([
        Math.cos(a) * 0.064,
        lerp(-0.071, 0.071, t),
        Math.sin(a) * 0.064
      ]);
    }

    wire(object, p.copper, helix, 0.0062, {
      segments: 145, sides: 6,
      name: 'Copper Winding • nine turns of wire'
    });

    for (let i = 0; i < 3; i++) {
      ring(object, p.light, 0.068, 0.068, 0.0027,
        [0, -0.043 + i * 0.043, 0], {
          plane: 'xz', segments: 26, sides: 5
        }
      );
    }

    wire(object, p.copper, [
      [0.041, 0.073, 0.043],
      [0.089, 0.116, 0.029],
      [0.127, 0.079, 0.018],
      [0.118, 0.033, 0.043]
    ], 0.0051, { sides: 6, segments: 15 });

    object.rotation.set(0.26, 0, -0.36);
  } else if (key === 'tea') {
    turn(object, p.enamel, [
      [0, -0.101],
      [0.061, -0.101],
      [0.071, -0.087],
      [0.079, 0.052],
      [0.084, 0.067],
      [0.079, 0.073],
      [0.071, 0.068],
      [0.066, -0.079],
      [0, -0.079]
    ], [-0.017, 0, 0], {
      axis: 'y', segments: 32,
      name: 'Sweet Tea • enamel cup'
    });

    ring(object, p.dark, 0.081, 0.081, 0.0059,
      [-0.017, 0.069, 0], {
        plane: 'xz', segments: 32, sides: 6
      }
    );

    wire(object, p.enamel, [
      [0.058, 0.049, 0],
      [0.105, 0.053, 0],
      [0.131, 0.021, 0],
      [0.13, -0.024, 0],
      [0.099, -0.052, 0],
      [0.054, -0.048, 0]
    ], 0.011, { segments: 22, sides: 8 });

    const liquid = new THREE.CircleGeometry(0.07, 32);
    liquid.rotateX(-Math.PI / 2);
    place(object, liquid, p.tea, [-0.017, 0.055, 0]);

    for (const side of [-1, 1]) {
      wire(object, p.light, [
        [-0.017 + side * 0.024, 0.071, 0],
        [-0.023 + side * 0.023, 0.097, 0.004],
        [-0.009 + side * 0.024, 0.119, 0],
        [-0.019 + side * 0.023, 0.151, 0]
      ], [0.004, 0.005, 0.003, 0.0002], {
        segments: 15, sides: 6,
        name: 'Sweet Tea • curling steam'
      });
    }

    wire(object, p.light, [
      [-0.047, -0.019, 0.077],
      [0.013, -0.019, 0.077]
    ], 0.008, { sides: 6, segments: 2 });

    wire(object, p.light, [
      [-0.017, -0.049, 0.077],
      [-0.017, 0.011, 0.077]
    ], 0.008, { sides: 6, segments: 2 });

    object.rotation.x = 0.21;
  } else {
    const hoop = [
      [-0.104, 0.088], [-0.091, 0.119],
      [-0.041, 0.139], [0.031, 0.137],
      [0.087, 0.113], [0.111, 0.071],
      [0.113, -0.037], [0.096, -0.087],
      [0.051, -0.119], [0.018, -0.109],
      [0.011, -0.084], [0.052, -0.069],
      [0.069, -0.041], [0.069, 0.063],
      [0.044, 0.087], [-0.019, 0.091],
      [-0.071, 0.078]
    ];

    plate(object, p.brass, hoop, 0.041, [0, 0, 0], {
      bevel: 0.006,
      rounded: 0.009,
      name: 'Brass Capo • cast frame'
    });

    wire(object, p.dark, [
      [-0.119, 0.059, 0],
      [-0.041, 0.059, 0],
      [0.059, 0.059, 0]
    ], 0.021, { segments: 6, sides: 10 });

    wire(object, p.light, [
      [-0.109, 0.062, 0.019],
      [0.047, 0.062, 0.019]
    ], 0.0041, { sides: 6, segments: 2 });

    wire(object, p.nickel, [
      [-0.033, -0.126, 0],
      [-0.033, -0.043, 0],
      [-0.033, 0.019, 0]
    ], 0.009, { segments: 7, sides: 9 });

    for (let i = 0; i < 6; i++) {
      ring(object, p.gold, 0.013, 0.013, 0.0024,
        [-0.033, -0.091 + i * 0.016, 0], {
          plane: 'xz', segments: 17, sides: 5
        }
      );
    }

    oval(object, p.brass, [0.036, 0.018, 0.026],
      [-0.033, -0.121, 0], {
        segments: 18,
        heightSegments: 10,
        power: 0.65
      }
    );

    object.rotation.z = -0.23;
  }

  bake(object);

  marker(root, 'Pickup • collection point', 'center', [0, 0, 0]);

  return finish(root, 0.21, [0.49, 0.49, 0.23]);
}

export function buildRecoveryTug(materials) {
  const root = makeRoot('tug');
  const p = makePalette(root, materials, 'tug');

  root.name = 'Meridian Trust • municipal recovery tug';

  const body = group('Tug • armored traction hull', root);

  fuselage(body, p.dark, [
    [-0.676, 0.057, 0.061],
    [-0.627, 0.121, 0.116],
    [-0.511, 0.189, 0.161],
    [-0.326, 0.229, 0.192],
    [-0.091, 0.246, 0.213],
    [0.181, 0.241, 0.209],
    [0.382, 0.212, 0.184],
    [0.571, 0.169, 0.151],
    [0.689, 0.131, 0.128]
  ], {
    radialSegments: 32,
    power: 0.67,
    name: 'Recovery tug • pressure hull'
  });

  for (const side of [-1, 1]) {
    plate(body, p.paint, [
      [-0.611, side * 0.049],
      [-0.533, side * 0.166],
      [-0.317, side * 0.241],
      [-0.109, side * 0.276],
      [0.219, side * 0.266],
      [0.521, side * 0.198],
      [0.589, side * 0.126],
      [0.463, side * 0.071],
      [0.161, side * 0.107],
      [-0.181, side * 0.09]
    ], 0.119, [0, 0, 0.089], {
      bevel: 0.017,
      rounded: 0.031,
      name: 'Recovery tug • weatherproof enamel flank'
    });

    plate(body, p.trim, [
      [-0.32, side * 0.146],
      [-0.117, side * 0.224],
      [0.179, side * 0.218],
      [0.386, side * 0.171],
      [0.337, side * 0.143],
      [0.071, side * 0.163],
      [-0.13, side * 0.171]
    ], 0.017, [0, 0, 0.154], {
      bevel: 0.003, rounded: 0.007
    });

    const arm = group('Tug • lateral traction boom', body);

    wire(arm, p.steel, [
      [-0.149, side * 0.211, 0],
      [-0.038, side * 0.33, 0],
      [0.181, side * 0.407, 0],
      [0.432, side * 0.44, 0]
    ], [0.076, 0.086, 0.069, 0.059], {
      segments: 17, sides: 10
    });

    wire(arm, p.brass, [
      [-0.177, side * 0.23, 0.079],
      [0.063, side * 0.359, 0.079],
      [0.428, side * 0.449, 0.061]
    ], 0.014, { segments: 11, sides: 7 });

    const drive = group('Tug • outboard drive casing', body);

    drive.position.set(0.271, side * 0.444, 0);

    fuselage(drive, p.paint, [
      [-0.233, 0.031, 0.039],
      [-0.174, 0.081, 0.089],
      [-0.081, 0.104, 0.109],
      [0.111, 0.109, 0.109],
      [0.229, 0.091, 0.095],
      [0.303, 0.076, 0.077]
    ], { radialSegments: 22 });

    hazardStripe(
      drive, p,
      [-0.103, 0, 0.111], [0.152, 0, 0.111], side
    );

    engine(root, p, [0.536, side * 0.444, 0], 0.096,
      side > 0 ? 1 : 0
    );

    wire(body, p.light, [
      [-0.531, side * 0.153, 0.157],
      [-0.423, side * 0.193, 0.165],
      [-0.32, side * 0.211, 0.162]
    ], 0.009, { segments: 9, sides: 6 });
  }

  const winch = rig(root, 'Tug • towing winch', 'winch',
    [-0.417, 0, 0.178]
  );

  const mechanism = group('Tug • exposed cable drum', winch);

  for (const [r, z, material] of [
    [0.19, -0.017, p.dark],
    [0.173, 0.011, p.brass],
    [0.142, 0.032, p.steel],
    [0.117, 0.046, p.light],
    [0.071, 0.061, p.brass]
  ]) {
    ring(mechanism, material, r, r, 0.012, [0, 0, z], {
      segments: 41,
      sides: 7
    });
  }

  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;

    wire(mechanism, p.brass, [
      [Math.cos(a) * 0.062, Math.sin(a) * 0.062, 0.052],
      [Math.cos(a) * 0.161, Math.sin(a) * 0.161, 0.039]
    ], 0.0097, { segments: 3, sides: 6 });
  }

  bake(mechanism);

  optic(body, p, [0.042, 0, 0.197], 0.107);

  addRecognitionMark(body, p, 0.241, 0, 0.214, 0.069);

  for (let i = 0; i < 5; i++) {
    wire(body, p.nickel, [
      [0.337 + i * 0.038, -0.072, 0.179],
      [0.349 + i * 0.038, 0, 0.193],
      [0.337 + i * 0.038, 0.072, 0.179]
    ], 0.009, { sides: 6, segments: 6 });
  }

  engine(root, p, [0.608, 0, 0], 0.131, 2);

  marker(root, 'Tug • tow cable origin', 'cable', [
    -0.631, -0.041, 0.169
  ]);

  marker(root, 'Tug • notice projector', 'muzzle', [
    -0.664, 0, 0.036
  ]);

  bake(body);

  return finish(root, 0.71, [1.76, 1.14, 0.56]);
}

function breakupDescriptors(root) {
  const result = [];
  const inverse = new M4();

  root.updateMatrixWorld(true);
  inverse.copy(root.matrixWorld).invert();

  root.traverse(object => {
    if (!object.isMesh || !object.geometry) return;
    if (object.userData.shieldSurface) return;

    if (!object.geometry.boundingSphere) {
      object.geometry.computeBoundingSphere();
    }

    const bounds = object.geometry.boundingSphere;

    if (!bounds || bounds.radius < 0.011) return;

    const local = new M4().multiplyMatrices(inverse, object.matrixWorld);

    const center = bounds.center.clone().applyMatrix4(local);
    const normal = center.clone();

    if (normal.lengthSq() < 0.0001) normal.set(0.13, 0.47, 0.86);
    normal.normalize();

    result.push({
      name: object.name || object.geometry.name || root.name,
      geometry: object.geometry,
      material: object.material,
      matrix: local,
      position: center,
      center,
      normal,
      radius: bounds.radius * local.getMaxScaleOnAxis()
    });
  });

  result.sort((a, b) => b.radius - a.radius);

  return result;
}

function indexRig(root) {
  const roles = Object.create(null);
  const meshes = [];
  const shields = [];
  const flash = [];

  root.traverse(object => {
    const role = object.userData.role;

    if (role) {
      roles[role] ??= [];
      roles[role].push(object);
    }

    if (object.isMesh) {
      meshes.push(object);

      if (object.userData.shieldSurface) {
        object.material = object.material.clone();
        object.material.forceSinglePass = true;
        shields.push(object);
      }

      if (object.material?.isMeshStandardMaterial &&
        object.material.emissiveIntensity > 0.1) {
        flash.push(object);
      }
    }
  });

  return { roles, meshes, shields, flash };
}

function restoreRig(view) {
  for (const objects of Object.values(view.roles)) {
    for (const object of objects) {
      const data = object.userData;

      if (data.restPosition) object.position.fromArray(data.restPosition);
      if (data.restRotation) object.rotation.fromArray(data.restRotation);
      if (data.restScale) object.scale.fromArray(data.restScale);

      object.visible = true;
    }
  }

  for (const surface of view.shields) {
    const uniforms = surface.material.uniforms;

    uniforms.uTime.value = 0;
    uniforms.uStrength.value = 1;
    uniforms.uImpact.value = 0;
  }

  view.root.position.set(0, 0, 0);
  view.root.rotation.set(0, 0, 0);
  view.root.scale.setScalar(1);
  view.root.visible = true;

  view.model.position.set(0, 0, 0);
  view.model.rotation.set(0, 0, 0);
  view.model.scale.setScalar(view.baseScale);
  view.model.visible = true;

  view.flashMaterial.opacity = 0;
  view.flashRoot.visible = false;

  view.age = 0;
  view.phase = 0;
  view.hit = 0;
  view.charge = 0;
  view.bank = 0;
  view.facing = 0;
  view.heading = 0;
  view.open = 0;
  view.previousHealth = null;
  view.initialized = false;
  view.entityId = null;
  view.handle = null;
}

function createHitOverlay(model) {
  const root = group('Fleet • ceramic impact flash');

  const material = new THREE.MeshBasicMaterial({
    name: 'Fleet • impact light',
    color: new C(0xfff1c7).multiplyScalar(2.73),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    opacity: 0,
    fog: false,
    toneMapped: false
  });

  const geometries = [];
  const inverse = new M4();

  model.updateMatrixWorld(true);
  inverse.copy(model.matrixWorld).invert();

  model.traverse(object => {
    if (!object.isMesh ||
      !object.material?.isMeshStandardMaterial ||
      object.userData.shieldSurface) return;

    let parent = object.parent;

    while (parent && parent !== model) {
      if (parent.userData.dynamic) return;
      parent = parent.parent;
    }

    const geometry = object.geometry.index
      ? object.geometry.toNonIndexed() : object.geometry.clone();

    geometry.applyMatrix4(
      new M4().multiplyMatrices(inverse, object.matrixWorld)
    );

    for (const attribute of Object.keys(geometry.attributes)) {
      if (attribute !== 'position') geometry.deleteAttribute(attribute);
    }

    geometries.push(geometry);
  });

  let geometry = null;

  if (geometries.length) {
    geometry = mergeGeometries(geometries, false);

    if (geometry) {
      geometry.computeBoundingSphere();

      const flash = place(root, geometry, material);
      flash.renderOrder = 6;
    }

    for (const g of geometries) g.dispose();
  }

  root.visible = false;

  return { root, material, geometry };
}

function makeView(type, prototype, sharedFlashGeometry) {
  const root = group(`Fleet view • ${type}`);
  const model = prototype.clone(true);

  root.add(model);

  const index = indexRig(model);
  const baseScale = prototype.userData.baseScale ?? 1;

  const flashRoot = group('Fleet • impact overlay', model);

  const flashMaterial = new THREE.MeshBasicMaterial({
    color: new C(0xfff5d4).multiplyScalar(2.7),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    opacity: 0,
    fog: false,
    toneMapped: false
  });

  if (sharedFlashGeometry) {
    const overlay = place(flashRoot, sharedFlashGeometry, flashMaterial);
    overlay.renderOrder = 6;
  }

  const anchors = {};

  for (const role of [
    'muzzle', 'cable', 'tether', 'tetherCenter',
    'center', 'trail', 'jawTip', 'radialMuzzle'
  ]) {
    const list = index.roles[role] ?? [];

    anchors[role] = list[0] ?? root;
    anchors[`${role}s`] = list;
  }

  const view = {
    type,
    root,
    model,
    object: root,
    prototype,
    baseScale,
    anchors,
    ...index,
    flashRoot,
    flashMaterial,
    active: false,
    released: true,

    getMuzzle(out = new V3(), index = 0) {
      const source = this.roles.radialMuzzle?.[index] ??
        this.roles.muzzle?.[0] ?? root;

      return source.getWorldPosition(out);
    },

    getCablePoint(out = new V3()) {
      const source = this.roles.cable?.[0] ??
        this.roles.tetherCenter?.[0] ??
        this.roles.tether?.[0] ?? root;

      return source.getWorldPosition(out);
    },

    getTrailPoint(index = 0, out = new V3()) {
      const source = this.roles.trail?.[index] ?? root;
      return source.getWorldPosition(out);
    }
  };

  restoreRig(view);

  return view;
}

function listOf(view, role) {
  return view.roles[role] ?? [];
}

function healthOf(entity) {
  const value = entity.health ?? entity.hp ?? entity.life;
  return Number.isFinite(value) ? value : null;
}

function updateAnimation(view, entity, frame) {
  const dt = clamp(
    frame.simulationDelta ?? frame.delta ?? frame.dt ??
    frame.frameDelta ?? 1 / 60,
    0, 0.125
  );

  const time = frame.simulationTime ?? frame.time ?? view.age + dt;
  const age = entity.age ?? entity.elapsed ?? entity.time ?? view.age + dt;

  const type = view.type;
  const snap = !view.initialized || frame.snap || entity.snap;
  const behavior = String(
    entity.behavior ?? entity.state ?? entity.phase ?? entity.aiState ?? ''
  ).toLowerCase();

  const phase = view.phase;
  const wave = Math.sin(time * 3.73 + phase);

  const velocityX = entity.vx ?? entity.velocity?.x ?? -1;
  const velocityY = entity.vy ?? entity.velocity?.y ?? 0;

  const speed = Math.hypot(velocityX, velocityY);

  const charge = saturate(
    entity.chargeNormalized ??
    entity.telegraph ??
    entity.windupProgress ??
    entity.charge ??
    (behavior.includes('wind') || behavior.includes('charge') ? 0.81 : 0)
  );

  const health = healthOf(entity);

  if (health != null && view.previousHealth != null &&
    health < view.previousHealth) {
    view.hit = 1;
  }

  view.previousHealth = health;

  view.hit = Math.max(
    view.hit * Math.exp(-dt * 14),
    saturate(entity.hitFlash ?? entity.flash ?? entity.damageFlash ?? 0)
  );

  view.charge = snap ? charge : damp(view.charge, charge, 17, dt);

  const base = entity.viewScale ?? entity.modelScale ?? 1;
  const normalizedSpeed = saturate(speed / 8);

  const desiredBank = clamp(
    entity.bank ?? -velocityY * 0.067,
    -0.58, 0.58
  );

  view.bank = snap ? desiredBank :
    dampAngle(view.bank, desiredBank, 8.1, dt);

  let heading = entity.heading ?? entity.angle;

  if (!Number.isFinite(heading)) {
    heading = Math.atan2(-velocityY, Math.max(0.31, -velocityX));
  } else if (entity.headingIsWorld || frame.headingIsWorld) {
    heading -= Math.PI;
  }

  if (!entity.allowFullRotation && !type.startsWith('pickup')) {
    heading = clamp(Math.atan2(Math.sin(heading), Math.cos(heading)), -1.1, 1.1);
  }

  view.heading = snap ? heading :
    dampAngle(view.heading, heading, 10.6, dt);

  const facing = entity.facing === 1 ||
    entity.facing === 'right' || entity.reverse ? Math.PI : 0;

  view.facing = snap ? facing :
    dampAngle(view.facing, facing, 9.1, dt);

  view.model.rotation.set(
    view.bank * 0.89 + Math.sin(time * 1.71 + phase) * 0.041,
    view.facing + 0.14 + Math.cos(time * 1.19 + phase) * 0.043,
    view.heading,
    'ZYX'
  );

  const entry = entity.spawnScale ?? 1;
  const uniformScale = view.baseScale * base * entry;

  view.model.scale.setScalar(uniformScale);
  view.model.position.set(0, 0, 0);

  view.flashRoot.visible = view.hit > 0.027;
  view.flashMaterial.opacity = view.hit * 0.73;

  for (const jet of listOf(view, 'jet')) {
    const index = jet.userData.index ?? 0;

    const flicker = Math.sin(time * 31.1 + phase + index * 2.31) * 0.081 +
      Math.sin(time * 19.7 + index) * 0.069;

    const power = entity.thrust ?? entity.engine ??
      (0.49 + normalizedSpeed * 0.71);

    jet.scale.x = Math.max(0.09, power * (1 + flicker));
    jet.scale.y = 0.87 + power * 0.13 + flicker * 0.23;
    jet.scale.z = jet.scale.y;

    jet.visible = entity.enginesOff !== true;
  }

  switch (type) {
    case 'needle': {
      const diving = behavior.includes('pass') ||
        behavior.includes('dive') || behavior.includes('dash');

      const fold = saturate(entity.fold ??
        (diving ? 0.87 : 0.16 + normalizedSpeed * 0.48));

      for (const wing of listOf(view, 'wing')) {
        const side = wing.userData.side;

        wing.rotation.z = -side * (
          fold * 0.51 + wave * 0.036
        );

        wing.rotation.x = side * (
          0.15 + fold * 0.43 + view.bank * 0.14
        );
      }

      break;
    }

    case 'clasp': {
      const closing = behavior.includes('close') ||
        behavior.includes('capture') || behavior.includes('bite');

      const desired = saturate(
        entity.jawOpen ?? entity.open ??
        (entity.closure != null ? 1 - entity.closure :
          closing ? 0.03 : 0.63 + wave * 0.08)
      );

      view.open = snap ? desired : damp(
        view.open, desired, closing ? 22 : 9, dt
      );

      for (const jaw of listOf(view, 'jaw')) {
        const side = jaw.userData.side;

        jaw.rotation.z = -side * (view.open * 0.57 - 0.071);
        jaw.rotation.x = side * 0.07;
      }

      break;
    }

    case 'ledger': {
      const shieldHealth = entity.shieldHP ?? entity.shieldHealth;

      const enabled = entity.shieldActive ??
        entity.shielded ??
        (typeof entity.shield === 'boolean'
          ? entity.shield
          : shieldHealth == null || shieldHealth > 0);

      let strength = enabled ? 1 : 0;

      if (typeof entity.shield === 'number') {
        strength = saturate(
          entity.shield / Math.max(1, entity.maxShield ?? entity.shieldMax ?? 1)
        );
      }

      for (const shield of listOf(view, 'shield')) {
        shield.visible = strength > 0.011;

        shield.scale.setScalar(
          0.97 + wave * 0.019 + view.charge * 0.044
        );

        shield.rotation.x = Math.sin(time * 1.67 + phase) * 0.061;
      }

      for (const surface of view.shields) {
        const u = surface.material.uniforms;

        u.uTime.value = time;
        u.uStrength.value = strength;
        u.uImpact.value = Math.max(
          view.hit, entity.shieldFlash ?? entity.shieldImpact ?? 0
        );
      }

      for (const projector of listOf(view, 'projector')) {
        const side = projector.userData.side;
        projector.rotation.z = side * (1 - strength) * 0.51;
      }

      break;
    }

    case 'bell': {
      for (const magazine of listOf(view, 'magazine')) {
        magazine.rotation.x = time * 0.96 + phase + view.charge * 0.73;
      }

      const remaining = entity.podsRemaining ??
        entity.minesRemaining ?? entity.pods ?? 6;

      for (const pod of listOf(view, 'pod')) {
        const index = pod.userData.index;
        const side = pod.userData.side;

        pod.visible = typeof remaining !== 'number' ||
          index < Math.ceil(remaining);

        const rest = pod.userData.restPosition;

        pod.position.y = rest[1] + side *
          (0.009 * Math.sin(time * 2.8 + index) +
            view.charge * 0.043);

        pod.rotation.z = side * (
          0.21 + view.charge * 0.58 +
          Math.sin(time * 3.2 + index) * 0.05
        );
      }

      break;
    }

    case 'suture': {
      const tether = entity.tetherActive ??
        entity.linked ?? entity.tethered ?? Boolean(entity.partner);

      for (const guide of listOf(view, 'guide')) {
        const side = guide.userData.side;

        guide.rotation.z = side * (
          (tether ? 0.16 : -0.24) +
          Math.sin(time * 4.1 + phase + side) * 0.091
        );

        guide.rotation.x = side * (
          0.18 + Math.sin(time * 2.9 + phase) * 0.23
        );
      }

      for (const spool of listOf(view, 'spool')) {
        spool.rotation.z = age * (tether ? 5.81 : 1.39) + phase;
      }

      break;
    }

    case 'crown': {
      const spin = entity.spin ?? entity.rotationPhase ??
        age * (0.76 + view.charge * 1.3);

      for (const rotor of listOf(view, 'crownRotor')) {
        const side = rotor.userData.direction;
        const layer = rotor.userData.layer;

        rotor.rotation.z = phase +
          spin * side * (layer ? 1.49 : 1);

        rotor.rotation.x = Math.sin(
          time * 1.37 + phase + layer * 1.9
        ) * 0.13;

        rotor.scale.setScalar(
          1 + view.charge * (layer ? 0.043 : 0.097)
        );
      }

      break;
    }

    case 'tug': {
      for (const winch of listOf(view, 'winch')) {
        winch.rotation.z = phase + age * (
          entity.towing ? 4.3 : 0.76
        );
      }

      view.model.rotation.x += Math.sin(time * 1.13) * 0.091;

      break;
    }

    case 'mine': {
      view.model.rotation.z = phase + age * 1.91;
      view.model.rotation.y = Math.sin(age * 1.7 + phase) * 0.41;

      const armed = entity.armed ?? age > 0.3;

      const k = armed
        ? 1 + Math.max(0, Math.sin(age * 12.7)) * 0.08 : 0.81;

      view.model.scale.setScalar(uniformScale * k);
      break;
    }

    default: {
      if (type.startsWith('pickup:')) {
        view.model.rotation.set(
          0.08 * Math.sin(age * 1.9 + phase),
          Math.sin(age * 1.41 + phase) * 0.23,
          Math.sin(age * 1.11 + phase) * 0.09,
          'YXZ'
        );

        view.model.position.y =
          Math.sin(age * 3.7 + phase) * 0.043;

        const k = 1 + Math.sin(age * 4.61 + phase) * 0.041;

        view.model.scale.setScalar(uniformScale * k);

        for (const halo of listOf(view, 'pickupHalo')) {
          halo.rotation.z = age * 1.57 + phase;
          halo.rotation.x = Math.sin(age * 2.13 + phase) * 0.29;
        }

        for (const emblem of listOf(view, 'pickupEmblem')) {
          emblem.rotation.y = Math.sin(age * 2.07 + phase) * 0.39;
        }
      }
    }
  }

  view.age = age;
  view.initialized = true;
}

export function createFleetAssets(materials, options = {}) {
  if (!materials?.get) {
    throw new TypeError('createFleetAssets requires the material library.');
  }

  const builders = {
    needle: buildNeedle,
    clasp: buildClasp,
    ledger: buildLedger,
    bell: buildBell,
    suture: buildSuture,
    crown: buildCrown,
    tug: buildRecoveryTug,
    mine: buildMine,
    'pickup:winding': m => buildPickup('winding', m),
    'pickup:tea': m => buildPickup('tea', m),
    'pickup:capo': m => buildPickup('capo', m)
  };

  const prototypes = Object.create(null);

  const breakup = new Map();
  const flashes = new Map();
  const free = new Map();
  const active = new Set();
  const allViews = new Set();

  let disposed = false;

  function ensure(type) {
    const key = resolveType(type);

    if (prototypes[key]) return prototypes[key];

    if (disposed) throw new Error('Fleet assets have been disposed.');

    const prototype = builders[key](materials);

    prototypes[key] = prototype;
    free.set(key, []);

    breakup.set(key, breakupDescriptors(prototype));

    const overlay = createHitOverlay(prototype);

    flashes.set(key, overlay.geometry);
    overlay.material.dispose();

    return prototype;
  }

  function spawnView(type) {
    if (disposed) return null;

    const key = resolveType(type);
    const prototype = ensure(key);
    const pool = free.get(key);

    let view = pool.pop();

    if (!view) {
      view = makeView(key, prototype, flashes.get(key));
      allViews.add(view);
    }

    restoreRig(view);

    view.active = true;
    view.released = false;
    view.root.visible = true;

    view.root.userData.fleetType = key;

    active.add(view);

    return view;
  }

  function releaseView(view) {
    if (!view || view.released || !allViews.has(view)) return;

    active.delete(view);

    view.active = false;
    view.released = true;
    view.root.visible = false;
    view.root.removeFromParent();

    view.entityId = null;
    view.handle = null;

    view.flashRoot.visible = false;

    if (!disposed) free.get(view.type)?.push(view);
  }

  function updateView(view, entity = {}, frame = {}) {
    if (!view || disposed || view.released) return view;

    const id = entity.id ?? entity.handle?.id ??
      entity.index ?? entity.uid ?? 0;

    if (view.entityId !== id || !view.initialized) {
      const key = typeof id === 'number' ? id : hash32(String(id));

      view.phase = hash32(key ^ 0x792a4f1) / 4294967296 * TAU;
      view.entityId = id;
      view.handle = entity.handle ?? null;
      view.previousHealth = healthOf(entity);
    }

    const visible = entity.visible !== false &&
      entity.active !== false && !entity.removed;

    view.root.visible = visible;

    if (!visible) return view;

    updateAnimation(view, entity, frame);

    return view;
  }

  function getBreakupParts(type) {
    const key = resolveType(type);
    ensure(key);

    return breakup.get(key) ?? [];
  }

  function warmup(types = TYPES) {
    for (const type of types) ensure(type);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const view of allViews) {
      view.root.removeFromParent();
      view.flashMaterial.dispose();

      for (const shield of view.shields) shield.material.dispose();

      view.root.clear();
      view.active = false;
      view.released = true;
    }

    for (const prototype of Object.values(prototypes)) {
      disposeRoot(prototype);
    }

    for (const geometry of flashes.values()) {
      geometry?.dispose();
    }

    free.clear();
    active.clear();
    allViews.clear();
    breakup.clear();
    flashes.clear();
  }

  if (options.lazy !== true) {
    warmup([
      ...TYPES, 'mine', 'tug',
      'pickup:winding', 'pickup:tea', 'pickup:capo'
    ]);
  } else {
    ensure('needle');
    ensure('tug');
  }

  return {
    prototypes,
    spawnView,
    releaseView,
    updateView,
    getBreakupParts,
    warmup,
    ensure,
    dispose,

    getPrototype(type) {
      return ensure(type);
    },

    get count() { return active.size; },
    get active() { return active; },
    get pooled() { return allViews.size - active.size; },

    getMetrics() {
      const counts = {};

      for (const view of active) {
        counts[view.type] = (counts[view.type] ?? 0) + 1;
      }

      return {
        active: active.size,
        allocated: allViews.size,
        pooled: allViews.size - active.size,
        prototypes: Object.keys(prototypes).length,
        counts
      };
    }
  };
}