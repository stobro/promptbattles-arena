import * as THREE from 'three';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, dampAngle, pulse, spring, createRandom
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, lathe, shell,
  sculpt, ellipticalRing, seam, colorVertices, mergeStatic
} from '../render/forms.js';

// The platform's deck surface is Y = 0. Hollis's floor-relative skeleton
// and the rocking chair share the same pivot and the same seat height.
// Local +Z points toward the portrait camera; flight is toward +X.

const V3 = THREE.Vector3;
const Y_AXIS = new V3(0, 1, 0);

const SEAT_HEIGHT = 0.535;
const DOG_X = 0.906;
const DOG_Z = 0.156;
const QUILT_Y = 0.185;
const LAMP_X = -0.641;
const LAMP_Y = 0.734;
const LAMP_Z = 0.302;

function dynamic(name, parent, position) {
  const root = group(name, parent);
  root.userData.dynamic = true;
  if (position) root.position.fromArray(position);
  return root;
}

function anchor(parent, name, position) {
  const result = group(name, parent);
  result.position.fromArray(position);
  result.userData.anchor = true;
  return result;
}

function part(parent, geometry, material, position, rotation, name) {
  const object = attach(parent, mesh(geometry, material), position, rotation);
  if (name) object.name = name;
  return object;
}

function oval(parent, material, radius, position, options = {}) {
  return part(parent, sculpt({
    radius,
    widthSegments: options.segments ?? 20,
    heightSegments: options.heightSegments ?? 13,
    ...options
  }), material, position, options.rotation, options.name);
}

function bar(parent, material, points, radius, options = {}) {
  const object = mesh(sweep(points, radius, {
    segments: Math.max(5, points.length * 3),
    sides: 9,
    ...options
  }), material, parent);

  object.castShadow = options.castShadow ?? true;
  return object;
}

function turn(parent, material, profile, position, options = {}) {
  const geo = lathe(profile, {
    axis: options.axis ?? 'y',
    segments: options.segments ?? 28,
    subdivisions: options.subdivisions ?? 1,
    ...options
  });

  return part(parent, geo, material, position, options.rotation, options.name);
}

function cylinderBetween(parent, material, a, b, profile, options = {}) {
  const start = new V3().fromArray(a);
  const end = new V3().fromArray(b);
  const direction = end.clone().sub(start);
  const length = direction.length();

  const scaled = profile.map(([r, t]) => [r, t * length]);

  const object = turn(parent, material, scaled, a, options);

  object.quaternion.setFromUnitVectors(
    Y_AXIS, direction.normalize()
  );

  return object;
}

function horizontalShape(parent, outline, depth, y, material, options = {}) {
  const geometry = shell(
    outline.map(([x, z]) => [x, -z]),
    depth,
    {
      bevel: options.bevel ?? 0.003,
      rounded: options.rounded ?? 0.006,
      bevelSegments: options.bevelSegments ?? 3,
      ...options
    }
  );

  geometry.rotateX(-Math.PI / 2);

  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');

  const sx = options.textureWidth ?? 0.28;
  const sz = options.textureLength ?? 0.68;

  for (let i = 0; i < pos.count; i++) {
    uv.setXY(
      i,
      pos.getX(i) / sx + (options.offsetU ?? 0.5),
      pos.getZ(i) / sz + (options.offsetV ?? 0.5)
    );
  }

  uv.needsUpdate = true;

  return part(parent, geometry, material, [0, y, 0]);
}

function disposeTree(root) {
  const geometries = new Set();

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
  });

  for (const geometry of geometries) geometry.dispose();
  root.removeFromParent();
}

function nail(parent, materials, x, y, z, radius = 0.0045, angle = 0) {
  const root = group('Porch • old square-cut nail', parent);
  root.position.set(x, y, z);
  root.rotation.y = angle;

  const head = oval(
    root, materials.get('gunmetal'),
    [radius, radius * 0.32, radius * 0.92],
    [0, 0, 0],
    { segments: 12, heightSegments: 7, power: 0.7, name: 'Nail head' }
  );

  head.castShadow = false;

  bar(root, materials.get('steel'), [
    [-radius * 0.62, radius * 0.29, 0],
    [radius * 0.62, radius * 0.29, 0]
  ], radius * 0.069, {
    segments: 2, sides: 4, castShadow: false,
    name: 'Nail • worn slot'
  });

  return root;
}

function turnedSpindle(parent, materials, a, b, scale = 1, name = 'Spindle') {
  const r = 0.012 * scale;

  const profile = [
    [0, 0],
    [r * 0.72, 0],
    [r * 0.95, 0.028],
    [r * 0.95, 0.064],
    [r * 1.37, 0.078],
    [r * 1.44, 0.099],
    [r * 1.24, 0.123],
    [r * 0.87, 0.145],
    [r * 0.73, 0.214],
    [r * 0.89, 0.278],
    [r * 1.06, 0.34],
    [r * 1.11, 0.426],
    [r * 1.02, 0.51],
    [r * 0.74, 0.651],
    [r * 0.67, 0.747],
    [r * 0.88, 0.802],
    [r * 1.27, 0.837],
    [r * 1.4, 0.858],
    [r * 1.32, 0.881],
    [r * 0.94, 0.903],
    [r * 0.88, 0.982],
    [r * 0.71, 1],
    [0, 1]
  ];

  return cylinderBetween(
    parent, materials.get('walnut'),
    a, b, profile,
    { segments: 17, name }
  );
}

function makeSeatWeave(parent, materials) {
  const root = group('Rocker • woven cane seat', parent);

  const halfWidth = 0.272;
  const halfDepth = 0.234;

  for (let direction = 0; direction < 2; direction++) {
    const count = direction === 0 ? 25 : 23;
    const span = direction === 0 ? halfWidth : halfDepth;
    const across = direction === 0 ? halfDepth : halfWidth;

    for (let i = 0; i < count; i++) {
      const s = i / (count - 1) * 2 - 1;
      const line = [];

      for (let j = 0; j <= 24; j++) {
        const u = j / 24 * 2 - 1;
        const x = direction === 0 ? s * span : u * across;
        const z = (direction === 0 ? u * across : s * span) + 0.029;

        const sag = (1 - s * s) * (1 - u * u) * 0.012;

        const interlock = Math.cos((j + i) * Math.PI) *
          0.00105 * (direction ? -1 : 1);

        line.push([x, SEAT_HEIGHT - 0.004 - sag + interlock, z]);
      }

      const geometry = ribbon(line, 0.012, {
        widthAxis: direction === 0 ? [1, 0, 0] : [0, 0, 1],
        thickness: 0.0017,
        widthSegments: 2,
        segments: 28,
        fold: 0.0005,
        name: 'Rocker • individual cane strip'
      });

      mesh(
        geometry,
        materials.get(i % 5 === 0 ? 'walnutLight' : 'pine'),
        root
      ).castShadow = false;
    }
  }

  mergeStatic(root, { disposeOriginals: true });
  return root;
}

export function buildRockingChair(materials) {
  const root = dynamic('Hollis • steam-bent walnut rocking chair');
  const frame = group('Rocker • joinery and runners', root);
  const back = group('Rocker • turned back', root);
  const fittings = group('Rocker • worn fittings', root);

  const walnut = materials.get('walnut');
  const dark = materials.get('walnutDark');
  const light = materials.get('walnutLight');
  const brass = materials.get('brass');

  const runners = [];

  for (const side of [-1, 1]) {
    const x = side * 0.277;
    const runnerPath = [];

    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      const z = lerp(-0.582, 0.556, t);
      const offset = (z + 0.016) / 0.57;

      const y = 0.023 +
        0.099 * offset * offset +
        0.019 * Math.pow(Math.max(0, -offset), 4);

      runnerPath.push([
        x + side * 0.013 * Math.sin(t * Math.PI),
        y,
        z
      ]);
    }

    const runner = bar(frame, walnut, runnerPath,
      t => [
        0.024 * (0.72 + 0.28 * Math.sin(t * Math.PI)),
        0.022 * (0.63 + 0.37 * Math.sin(t * Math.PI))
      ], {
        normal: [1, 0, 0],
        sides: 13, segments: 50, power: 0.53,
        name: 'Rocker • steam-bent runner'
      }
    );

    runners.push(runner);

    const worn = runnerPath.map(p => [
      p[0] + side * 0.017,
      p[1] - 0.012,
      p[2]
    ]);

    bar(fittings, light, worn,
      t => 0.0009 + Math.sin(t * Math.PI) * 0.0028,
      {
        sides: 6, segments: 42,
        castShadow: false, name: 'Runner • polished lower edge'
      }
    );

    const rear = [
      [x, 0.04, -0.247],
      [side * 0.268, 0.137, -0.23],
      [side * 0.263, 0.304, -0.211],
      [side * 0.271, 0.482, -0.207],
      [side * 0.285, 0.677, -0.237],
      [side * 0.293, 0.865, -0.286],
      [side * 0.299, 1.052, -0.343],
      [side * 0.294, 1.2, -0.376],
      [side * 0.279, 1.31, -0.381]
    ];

    bar(frame, walnut, rear, [
      [0.022, 0.026],
      [0.022, 0.023],
      [0.021, 0.023],
      [0.024, 0.025],
      [0.024, 0.025],
      [0.022, 0.023],
      [0.021, 0.022],
      [0.02, 0.022],
      [0.018, 0.02]
    ], {
      normal: [1, 0, 0], power: 0.69,
      sides: 13, segments: 43,
      name: 'Rocker • continuous rear stile'
    });

    cylinderBetween(frame, walnut,
      [x, 0.041, 0.241],
      [side * 0.266, 0.516, 0.253],
      [
        [0, 0], [0.018, 0], [0.024, 0.038],
        [0.026, 0.07], [0.022, 0.1],
        [0.019, 0.16], [0.023, 0.25],
        [0.027, 0.37], [0.025, 0.47],
        [0.02, 0.59], [0.017, 0.73],
        [0.019, 0.79], [0.026, 0.83],
        [0.027, 0.87], [0.023, 0.92],
        [0.022, 1], [0, 1]
      ], {
        segments: 24, name: 'Rocker • turned front leg'
      }
    );

    turnedSpindle(
      frame, materials,
      [side * 0.268, 0.183, -0.218],
      [side * 0.269, 0.183, 0.241],
      1.34, 'Rocker • side stretcher'
    );

    const sideRail = [
      [side * 0.267, 0.5, -0.225],
      [side * 0.286, 0.505, -0.137],
      [side * 0.292, 0.507, 0.028],
      [side * 0.285, 0.506, 0.182],
      [side * 0.27, 0.504, 0.281]
    ];

    bar(frame, walnut, sideRail, [
      [0.026, 0.029], [0.028, 0.031],
      [0.029, 0.032], [0.027, 0.031],
      [0.024, 0.028]
    ], {
      normal: [1, 0, 0],
      sides: 12, segments: 23,
      power: 0.61, name: 'Rocker • mortised seat rail'
    });

    turnedSpindle(
      frame, materials,
      [side * 0.292, 0.514, 0.167],
      [side * 0.329, 0.799, 0.203],
      1.56, 'Rocker • arm support'
    );

    const armPath = [
      [side * 0.287, 0.814, -0.267],
      [side * 0.306, 0.811, -0.184],
      [side * 0.324, 0.808, -0.071],
      [side * 0.337, 0.805, 0.06],
      [side * 0.344, 0.803, 0.184],
      [side * 0.339, 0.801, 0.248],
      [side * 0.326, 0.796, 0.282]
    ];

    bar(frame, light, armPath, [
      [0.029, 0.017], [0.034, 0.019],
      [0.037, 0.02], [0.04, 0.021],
      [0.045, 0.022], [0.043, 0.022], [0.024, 0.017]
    ], {
      normal: [1, 0, 0],
      segments: 31, sides: 14,
      power: 0.59, name: 'Rocker • polished armrest'
    });

    for (const t of [0.04, 0.95]) {
      const p = armPath[Math.round(t * (armPath.length - 1))];

      oval(fittings, brass,
        [0.0066, 0.0026, 0.0066],
        [p[0], p[1] + 0.018, p[2]],
        { segments: 13, heightSegments: 8, name: 'Armrest • brass plug' }
      ).castShadow = false;
    }

    for (const z of [-0.246, 0.242]) {
      oval(fittings, dark,
        [0.007, 0.007, 0.002],
        [side * 0.296, 0.061, z],
        {
          segments: 12, heightSegments: 8,
          rotation: [0, side * Math.PI / 2, 0],
          name: 'Rocker • dowel end'
        }
      );
    }
  }

  for (const z of [-0.215, 0.272]) {
    const rear = z < 0;
    const path = [];

    for (let i = 0; i <= 12; i++) {
      const s = i / 12 * 2 - 1;

      path.push([
        s * 0.274,
        0.503 + s * s * 0.004,
        z + (rear ? -1 : 1) * (1 - s * s) * 0.023
      ]);
    }

    bar(frame, walnut, path, [0.026, 0.033], {
      normal: [0, 1, 0], sides: 13, segments: 31,
      power: 0.65, name: 'Rocker • bowed seat rail'
    });
  }

  for (const z of [-0.217, 0.244]) {
    turnedSpindle(
      frame, materials,
      [-0.269, 0.201, z],
      [0.269, 0.201, z],
      1.52, 'Rocker • cross stretcher'
    );
  }

  for (let i = 0; i < 9; i++) {
    const s = i / 8 * 2 - 1;
    const x = s * 0.238;
    const lowerZ = -0.211 - (1 - s * s) * 0.011;
    const upperZ = -0.37 - (1 - s * s) * 0.034;
    const topY = 1.214 + (1 - s * s) * 0.076;

    turnedSpindle(
      back, materials,
      [x * 0.97, 0.521, lowerZ],
      [x * 1.07, topY, upperZ],
      i === 4 ? 1.18 : 0.97,
      `Rocker • back spindle ${i + 1}`
    );
  }

  const crest = [];

  for (let i = 0; i <= 16; i++) {
    const s = i / 16 * 2 - 1;

    crest.push([
      s * 0.285,
      1.252 + (1 - s * s) * 0.079,
      -0.376 - (1 - s * s) * 0.029
    ]);
  }

  bar(back, walnut, crest,
    t => [
      0.037 + Math.sin(t * Math.PI) * 0.013,
      0.023 + Math.sin(t * Math.PI) * 0.003
    ], {
      normal: [0, 1, 0],
      sides: 15, segments: 40, power: 0.65,
      name: 'Rocker • carved crown rail'
    }
  );

  bar(fittings, light, crest.map(p => [
    p[0], p[1] + 0.031, p[2] + 0.015
  ]), t => 0.001 + Math.sin(t * Math.PI) * 0.0038, {
    sides: 7, segments: 39, name: 'Rocker • crest bead'
  });

  const seat = makeSeatWeave(root, materials);

  mergeStatic(frame, { disposeOriginals: true });
  mergeStatic(back, { disposeOriginals: true });
  mergeStatic(fittings, { disposeOriginals: true });

  const seatAnchor = anchor(root, 'Rocker • seated origin', [
    0, SEAT_HEIGHT, -0.035
  ]);

  const heroMount = dynamic('Rocker • Hollis mount', root);

  return {
    root,
    frame,
    back,
    fittings,
    seat,
    runners,
    heroMount,
    seatAnchor,
    seatHeight: SEAT_HEIGHT,

    setDetail(level) {
      fittings.visible = level > 0;
      seat.visible = true;
    },

    dispose() {
      heroMount.removeFromParent();
      disposeTree(root);
    }
  };
}

function quiltPoint(u, v, phase = 0) {
  const sx = u * 2 - 1;
  const sz = v * 2 - 1;

  const ax = Math.abs(sx);
  const az = Math.abs(sz);

  const edgeX = smooth(0.76, 1, ax);
  const edgeZ = smooth(0.74, 1, az);
  const hanging = Math.max(edgeX, edgeZ);
  const corner = edgeX * edgeZ;

  const folds =
    Math.sin(sx * 13.3 + sz * 3.1 + phase) * 0.008 +
    Math.sin(sz * 16.4 - sx * 4.1) * 0.006 +
    Math.sin(sx * 24.3 + sz * 14.1) * 0.003;

  const patchU = Math.sin(u * Math.PI * 6);
  const patchV = Math.sin(v * Math.PI * 6);

  const padding = Math.pow(Math.abs(patchU * patchV), 0.56) * 0.01;

  const creaseU = Math.exp(-Math.pow(patchU * 9.8, 2));
  const creaseV = Math.exp(-Math.pow(patchV * 9.8, 2));

  const x = sx * 0.584 -
    Math.sign(sx) * edgeX * 0.085 +
    edgeX * Math.sin(sz * 17 + phase) * 0.012;

  const z = sz * 0.543 -
    Math.sign(sz) * edgeZ * 0.062 +
    edgeZ * Math.cos(sx * 15 + phase) * 0.013;

  const y =
    -hanging * 0.128 -
    corner * 0.034 +
    folds * (0.51 + hanging * 0.85) +
    padding -
    (creaseU + creaseV) * 0.0018 -
    Math.exp(-(sx * sx * 3.5 + sz * sz * 4.4)) * 0.008;

  return new V3(x, y, z);
}

function quiltSurface(phase, underside = false) {
  const columns = 60;
  const rows = 54;
  const stride = columns + 1;

  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];

  for (let j = 0; j <= rows; j++) {
    const v = j / rows;

    for (let i = 0; i <= columns; i++) {
      const u = i / columns;
      const p = quiltPoint(u, v, phase);

      if (underside) p.y -= 0.017;

      positions.push(p.x, p.y, p.z);
      uvs.push(u, 1 - v);

      const seamX = Math.exp(-Math.pow(Math.sin(u * Math.PI * 6) * 7, 2));
      const seamZ = Math.exp(-Math.pow(Math.sin(v * Math.PI * 6) * 7, 2));

      const shade = 1 - (seamX + seamZ) * 0.042 -
        smooth(0.74, 1, Math.max(Math.abs(u * 2 - 1), Math.abs(v * 2 - 1))) * 0.09;

      colors.push(shade, shade, shade);

      if (j < rows && i < columns) {
        const a = j * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;

        if (underside) indices.push(a, b, c, b, d, c);
        else indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  geo.name = underside
    ? 'Quilt • underside'
    : 'Quilt • padded patchwork surface';

  return geo;
}

export function buildQuilt(materials, seed = 0x171901) {
  const rng = createRandom(seed);
  const root = group('Clementine • Friday quilt');
  const cushion = group('Quilt • rolled bed underneath', root);
  const binding = group('Quilt • hem and binding', root);
  const stitches = group('Quilt • hand stitching', root);
  const phase = rng.angle();

  const quiltMaterial = materials.variant('quilt', {
    label: 'Friday quilt • padded patchwork',
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.93
  });

  const undersideMaterial = materials.variant('flannelDark', {
    label: 'Friday quilt • backing',
    color: 0x9a7670,
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.96
  });

  const top = mesh(quiltSurface(phase), quiltMaterial, root);
  const underside = mesh(
    quiltSurface(phase, true), undersideMaterial, root
  );

  const bolster = oval(
    cushion, materials.get('leather'),
    [0.464, 0.082, 0.431],
    [0, -0.091, 0],
    {
      segments: 44,
      heightSegments: 26,
      power: 0.43,
      name: 'Quilt • soft stuffed bed',
      deform(p, u, v) {
        p.y += Math.sin(u * TAU * 7 + v * 3) * 0.0022;
      }
    }
  );

  const perimeter = [];

  for (let i = 0; i < 30; i++) perimeter.push(quiltPoint(i / 30, 0, phase));
  for (let i = 0; i < 28; i++) perimeter.push(quiltPoint(1, i / 28, phase));
  for (let i = 0; i < 30; i++) perimeter.push(quiltPoint(1 - i / 30, 1, phase));
  for (let i = 0; i < 28; i++) perimeter.push(quiltPoint(0, 1 - i / 28, phase));

  bar(binding, materials.get('thread'), perimeter, 0.0093, {
    closed: true, segments: 148, sides: 9,
    name: 'Quilt • thick rolled binding'
  });

  const edge = perimeter.map(p => [p.x, p.y - 0.008, p.z]);

  bar(binding, materials.get('leather'), edge, 0.0068, {
    closed: true, segments: 148, sides: 7,
    name: 'Quilt • backed binding'
  });

  for (let direction = 0; direction < 2; direction++) {
    for (let patch = 1; patch < 6; patch++) {
      const path = [];

      for (let i = 0; i <= 36; i++) {
        const t = i / 36;
        const p = direction === 0
          ? quiltPoint(patch / 6, t, phase)
          : quiltPoint(t, patch / 6, phase);

        p.y += 0.0016;
        path.push(p);
      }

      seam(path, {
        segments: 48,
        stitchLength: 0.0089,
        gap: 0.0049,
        radius: 0.00082,
        normal: [0, 1, 0],
        radialSegments: 4
      }, materials.get('thread'), stitches);
    }
  }

  for (let i = 0; i < 18; i++) {
    const u = rng.range(0.025, 0.975);
    const p = quiltPoint(u, 1, phase);
    const length = rng.range(0.012, 0.036);

    bar(stitches, materials.get(i % 3 ? 'thread' : 'threadDark'), [
      p,
      [p.x + rng.signed() * 0.004, p.y - length * 0.4, p.z + 0.003],
      [p.x + rng.signed() * 0.009, p.y - length, p.z + 0.004]
    ], [0.0009, 0.00063, 0.00006], {
      segments: 6, sides: 4,
      castShadow: false, name: 'Quilt • frayed yarn'
    });
  }

  mergeStatic(binding, { disposeOriginals: true });
  mergeStatic(stitches, { disposeOriginals: true });

  const dogMount = dynamic('Quilt • Clementine mount', root, [0, 0.008, 0]);
  dogMount.rotation.y = -0.68;

  return {
    root, top, underside, cushion, bolster, binding, stitches, dogMount,

    sampleSurface(u, v, out = new V3()) {
      return out.copy(quiltPoint(u, v, phase));
    },

    setDetail(level) {
      stitches.visible = level > 0;
    },

    dispose() {
      dogMount.removeFromParent();
      disposeTree(root);
      quiltMaterial.dispose();
      undersideMaterial.dispose();
    }
  };
}

function glowTexture() {
  const size = 96;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1;
      const v = (y + 0.5) / size * 2 - 1;
      const d = Math.hypot(u, v);

      const glow = Math.exp(-d * d * 7.8) * 0.83 +
        Math.exp(-d * d * 29) * 0.17;

      const k = (y * size + x) * 4;

      data[k] = 255;
      data[k + 1] = 255;
      data[k + 2] = 255;
      data[k + 3] = Math.round(
        255 * glow * (1 - smooth(0.73, 1, d))
      );
    }
  }

  const texture = new THREE.DataTexture(
    data, size, size, THREE.RGBAFormat
  );

  texture.name = 'Lantern • optical glow';
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return texture;
}

export function buildLantern(materials) {
  const root = dynamic('Porch • hurricane lantern');
  const frame = group('Lantern • brass and iron cage', root);
  const glassRoot = group('Lantern • chimney', root);
  const flameRoot = dynamic('Lantern • flame', root, [0, 0.152, 0]);

  const dark = materials.get('gunmetal');
  const brass = materials.get('brass');
  const gold = materials.get('gold');

  turn(frame, dark, [
    [0, 0], [0.061, 0], [0.074, 0.004],
    [0.081, 0.012], [0.082, 0.02],
    [0.079, 0.028], [0.074, 0.032],
    [0.067, 0.035], [0.064, 0.044],
    [0.061, 0.051], [0.057, 0.057],
    [0.046, 0.063], [0.032, 0.067],
    [0, 0.067]
  ], [0, 0, 0], {
    segments: 48, name: 'Lantern • hammered fuel reservoir'
  });

  for (const [r, y, thickness] of [
    [0.079, 0.013, 0.0025],
    [0.068, 0.039, 0.0021],
    [0.051, 0.061, 0.0024],
    [0.055, 0.077, 0.0025],
    [0.055, 0.222, 0.0026],
    [0.062, 0.24, 0.0021]
  ]) {
    part(frame, ellipticalRing(r, r, thickness, {
      plane: 'xz', segments: 45, sides: 7
    }), brass, [0, y, 0]);
  }

  turn(frame, brass, [
    [0, 0.061], [0.036, 0.061], [0.043, 0.066],
    [0.043, 0.073], [0.037, 0.078],
    [0.026, 0.082], [0.021, 0.089],
    [0.019, 0.096], [0, 0.096]
  ], [0, 0, 0], {
    segments: 35, name: 'Lantern • brass burner'
  });

  const chimney = turn(glassRoot, materials.get('glass'), [
    [0.041, 0.074], [0.048, 0.079], [0.053, 0.089],
    [0.057, 0.103], [0.059, 0.122], [0.058, 0.144],
    [0.054, 0.164], [0.05, 0.185], [0.047, 0.206],
    [0.048, 0.221], [0.052, 0.226]
  ], [0, 0, 0], {
    segments: 48, name: 'Lantern • blown glass chimney'
  });

  chimney.castShadow = false;
  chimney.receiveShadow = false;
  chimney.renderOrder = 2;

  turn(frame, dark, [
    [0, 0.218], [0.048, 0.218], [0.057, 0.224],
    [0.063, 0.231], [0.066, 0.237],
    [0.067, 0.242], [0.064, 0.247],
    [0.052, 0.25], [0.047, 0.257],
    [0.046, 0.269], [0.04, 0.276],
    [0.034, 0.279], [0.031, 0.287],
    [0.023, 0.291], [0, 0.291]
  ], [0, 0, 0], {
    segments: 45, name: 'Lantern • vented hood'
  });

  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU;

    const vent = oval(
      frame, materials.get('ebony'),
      [0.0041, 0.0062, 0.0015],
      [Math.cos(a) * 0.046, 0.262, Math.sin(a) * 0.046],
      { segments: 10, heightSegments: 7, name: 'Lantern • air vent' }
    );

    vent.rotation.y = Math.PI / 2 - a;
    vent.castShadow = false;
  }

  for (const side of [-1, 1]) {
    bar(frame, dark, [
      [side * 0.055, 0.027, 0],
      [side * 0.077, 0.042, 0],
      [side * 0.087, 0.071, 0],
      [side * 0.087, 0.151, 0],
      [side * 0.085, 0.207, 0],
      [side * 0.079, 0.246, 0],
      [side * 0.061, 0.263, 0],
      [side * 0.042, 0.265, 0]
    ], [0.009, 0.011, 0.012, 0.012, 0.011, 0.011, 0.009, 0.007], {
      sides: 10, segments: 28,
      name: 'Lantern • hollow side tube'
    });

    for (const depth of [-1, 1]) {
      bar(frame, brass, [
        [side * 0.019, 0.078, depth * 0.045],
        [side * 0.041, 0.104, depth * 0.046],
        [side * 0.049, 0.143, depth * 0.038],
        [side * 0.041, 0.184, depth * 0.036],
        [side * 0.018, 0.224, depth * 0.045]
      ], 0.0018, {
        sides: 6, segments: 18,
        name: 'Lantern • chimney guard'
      });
    }

    oval(frame, gold, [0.006, 0.006, 0.006],
      [side * 0.085, 0.231, 0],
      { segments: 12, heightSegments: 8, name: 'Lantern • bail hinge' }
    );
  }

  const handle = [];

  for (let i = 0; i <= 24; i++) {
    const a = i / 24 * Math.PI;

    handle.push([
      Math.cos(a) * 0.086,
      0.231 + Math.pow(Math.sin(a), 0.78) * 0.154,
      -Math.sin(a) * 0.009
    ]);
  }

  bar(frame, dark, handle, 0.0034, {
    sides: 7, segments: 35, name: 'Lantern • carrying bail'
  });

  turn(frame, gold, [
    [0, -0.008], [0.011, -0.008],
    [0.013, -0.004], [0.013, 0.004],
    [0.01, 0.008], [0, 0.008]
  ], [0.063, 0.061, 0.018], {
    axis: 'z', segments: 20, name: 'Lantern • wick adjustment wheel'
  });

  const flameMaterial = materials.variant('flame', {
    label: 'Lantern • living flame',
    color: new THREE.Color(0xffaf46).multiplyScalar(5.4)
  });

  const innerMaterial = materials.emissive(0xffedac, 7.2);

  const flame = mesh(loft([
    [-0.052, 0.004, 0.005, 0, 0],
    [-0.043, 0.012, 0.012, 0, 0],
    [-0.028, 0.016, 0.015, 0, 0],
    [-0.009, 0.014, 0.013, 0.001, 0],
    [0.007, 0.009, 0.008, 0.002, 0],
    [0.022, 0.004, 0.004, -0.001, 0],
    [0.033, 0, 0, -0.003, 0]
  ], {
    radialSegments: 18, subdivisions: 3, name: 'Lantern • flame envelope'
  }), flameMaterial, flameRoot);

  flame.castShadow = false;
  flame.receiveShadow = false;

  oval(flameRoot, innerMaterial,
    [0.009, 0.021, 0.008], [0, -0.029, 0],
    { segments: 14, heightSegments: 10, name: 'Lantern • flame heart' }
  ).castShadow = false;

  const texture = glowTexture();

  const glowMaterial = new THREE.SpriteMaterial({
    map: texture,
    color: new THREE.Color(0xffa23c).multiplyScalar(1.85),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    opacity: 0.49,
    fog: false,
    toneMapped: false
  });

  const glow = new THREE.Sprite(glowMaterial);
  glow.name = 'Lantern • warm optical halo';
  glow.position.set(0, 0.135, 0);
  glow.scale.set(0.43, 0.49, 1);
  glow.renderOrder = 3;
  root.add(glow);

  const lightAnchor = anchor(root, 'Lantern • light source', [
    0, 0.148, 0
  ]);

  const hanger = anchor(root, 'Lantern • hanger', [0, 0.385, -0.009]);

  mergeStatic(frame, { disposeOriginals: true });

  function update(time, wind = 0) {
    const f = Math.sin(time * 14.3) * 0.048 +
      Math.sin(time * 21.7 + 0.7) * 0.032 +
      Math.sin(time * 7.8) * 0.052;

    flameRoot.scale.set(1 - f * 0.22, 1 + f, 1 - f * 0.17);

    flameRoot.rotation.z =
      Math.sin(time * 11.4) * 0.05 +
      Math.sin(time * 18.2) * 0.027 +
      wind * 0.055;

    glowMaterial.opacity = 0.5 + f * 0.72;
    glow.scale.set(0.44 + f * 0.17, 0.49 + f * 0.21, 1);

    return 1 + f * 0.64;
  }

  function dispose() {
    disposeTree(root);
    texture.dispose();
    glowMaterial.dispose();
    flameMaterial.dispose();
  }

  return {
    root, frame, chimney, flame, flameRoot,
    glow, lightAnchor, hanger, update, dispose
  };
}

function buildPlatform(materials, seed) {
  const rng = createRandom(seed);
  const root = group('Porch • surviving corner');
  const boards = group('Porch • pine floorboards', root);
  const underframe = group('Porch • torn framing', root);
  const details = group('Porch • nails and splinters', root);
  const railings = group('Porch • surviving railing', root);

  const boardCount = 13;
  const boardWidth = 0.171;
  const left = -0.792;
  const front = 0.789;
  const rear = -0.692;

  const boardEnds = [];

  for (let i = 0; i < boardCount; i++) {
    const x0 = left + i * boardWidth + 0.0013;
    const x1 = x0 + boardWidth - 0.0026;

    const broken = i === 0 || i === 1 || i >= boardCount - 2;
    const backZ = rear + rng.range(-0.036, 0.038) +
      (broken ? rng.range(0.03, 0.19) : 0);

    const frontZ = front + rng.range(-0.019, 0.022) -
      (i === 0 ? 0.116 : i === boardCount - 1 ? 0.151 : 0);

    const y = rng.range(-0.0031, 0.0002);
    const outline = [[x0, backZ]];

    if (broken) {
      for (let j = 1; j < 7; j++) {
        outline.push([
          lerp(x0, x1, j / 7),
          backZ + rng.range(-0.07, 0.057)
        ]);
      }
    } else {
      outline.push([lerp(x0, x1, 0.52), backZ + rng.signed() * 0.008]);
    }

    outline.push([x1, backZ + rng.signed() * 0.013]);
    outline.push([x1, frontZ - rng.range(0, 0.012)]);

    if (broken) {
      for (let j = 5; j >= 1; j--) {
        outline.push([
          lerp(x0, x1, j / 6),
          frontZ + rng.range(-0.031, 0.046)
        ]);
      }
    } else {
      outline.push([lerp(x0, x1, 0.58), frontZ]);
    }

    outline.push([x0, frontZ + rng.signed() * 0.008]);

    const plank = horizontalShape(
      boards, outline, 0.058, y - 0.029,
      materials.get(i % 5 === 1 ? 'pine' : 'paintedPine'),
      {
        bevel: 0.0022,
        rounded: 0.0025,
        bevelSegments: 2,
        textureWidth: 0.226,
        textureLength: 0.93,
        offsetU: rng(),
        offsetV: rng(),
        name: `Porch • weathered plank ${i + 1}`
      }
    );

    boardEnds.push({ x0, x1, backZ, frontZ, plank });

    for (const z of [-0.455, 0.035, 0.624]) {
      for (const offset of [0.024, boardWidth - 0.027]) {
        nail(
          details, materials,
          x0 + offset,
          y + 0.0013,
          z + rng.signed() * 0.008,
          rng.range(0.0035, 0.0051),
          rng.angle()
        );
      }
    }

    if (broken) {
      for (let j = 0; j < 6; j++) {
        const x = rng.range(x0 + 0.009, x1 - 0.009);
        const z = backZ + rng.range(-0.02, 0.027);
        const length = rng.range(0.032, 0.116);

        bar(details, materials.get('pine'), [
          [x, y - 0.012, z + 0.012],
          [x + rng.signed() * 0.003, y - 0.015, z - length * 0.41],
          [x + rng.signed() * 0.011, y - rng.range(0.008, 0.041), z - length]
        ], [
          [0.006, 0.0033], [0.0037, 0.0021], [0.00014, 0.00011]
        ], {
          normal: [1, 0, 0],
          segments: 7, sides: 5,
          name: 'Porch • torn pine splinter'
        });
      }
    }
  }

  for (const z of [-0.457, 0.035, 0.624]) {
    const length = 2.076 + rng.range(-0.035, 0.028);
    const x0 = -0.733;
    const x1 = x0 + length;

    const outline = [
      [x0, z - 0.047],
      [x1 - 0.04, z - 0.047],
      [x1, z - 0.026],
      [x1 - 0.016, z - 0.008],
      [x1 + 0.044, z + 0.01],
      [x1 - 0.014, z + 0.022],
      [x1 - 0.065, z + 0.047],
      [x0 + 0.034, z + 0.047],
      [x0 - 0.017, z + 0.022],
      [x0 + 0.01, z + 0.008]
    ];

    horizontalShape(
      underframe, outline, 0.123, -0.118,
      materials.get('walnutDark'), {
        bevel: 0.003,
        rounded: 0.002,
        textureWidth: 0.69,
        textureLength: 0.19,
        name: 'Porch • cross joist'
      }
    );
  }

  for (const x of [-0.598, 0.815]) {
    const z = -0.423;

    const post = loft([
      [-0.368, 0.028, 0.034, 0.011, -0.002],
      [-0.344, 0.047, 0.05, 0.006, 0.003],
      [-0.305, 0.058, 0.059, 0.002, 0.001],
      [-0.204, 0.062, 0.062, 0, 0],
      [-0.1, 0.062, 0.062, 0, 0],
      [-0.061, 0.065, 0.065, 0, 0]
    ], {
      radialSegments: 20,
      subdivisions: 2,
      power: 0.26,
      uvScale: [1.6, 1.45],
      name: 'Porch • snapped support post',
      deform(p, u, v) {
        const f = 1 - smooth(0, 0.23, v);
        p.y += f * Math.sin(u * TAU * 5 + x) * 0.032;
      }
    });

    part(underframe, post, materials.get('pine'), [x, 0, z]);

    bar(underframe, materials.get('walnutDark'), [
      [x, -0.278, z],
      [x + 0.097, -0.22, z],
      [x + 0.229, -0.112, z]
    ], [
      [0.025, 0.032], [0.026, 0.033], [0.026, 0.034]
    ], {
      normal: [0, 0, 1],
      sides: 9, segments: 9,
      power: 0.5, name: 'Porch • diagonal brace'
    });

    for (let i = 0; i < 8; i++) {
      const dx = rng.signed() * 0.045;
      const dz = rng.signed() * 0.046;

      bar(details, materials.get('pine'), [
        [x + dx, -0.307, z + dz],
        [x + dx * 1.03, -0.362, z + dz],
        [x + dx * 1.28, rng.range(-0.441, -0.369), z + dz * 1.19]
      ], [0.0061, 0.0044, 0.00024], {
        sides: 5, segments: 6, name: 'Support • torn end grain'
      });
    }
  }

  const postPositions = [
    [-0.68, -0.519, 1.104],
    [-0.68, 0.086, 1.139],
    [0.426, -0.559, 0.479],
    [1.252, -0.506, 0.737]
  ];

  for (let i = 0; i < postPositions.length; i++) {
    const [x, z, height] = postPositions[i];
    const broken = i >= 2;

    const geo = loft([
      [-0.043, 0.047, 0.047, 0, 0],
      [0.009, 0.052, 0.052, 0, 0],
      [0.041, 0.052, 0.052, 0, 0],
      [0.055, 0.045, 0.045, 0, 0],
      [0.091, 0.041, 0.041, 0, 0],
      [height - 0.125, 0.041, 0.041, 0, 0],
      [height - 0.065, 0.041, 0.041, 0, 0],
      [height - 0.027, broken ? 0.04 : 0.052,
        broken ? 0.041 : 0.052, 0, 0],
      [height, broken ? 0.036 : 0.051,
        broken ? 0.038 : 0.051, 0, 0]
    ], {
      radialSegments: 24,
      subdivisions: 2,
      power: 0.32,
      uvScale: [1.2, 2.6],
      name: 'Porch • painted newel post',
      deform(p, u, v) {
        if (broken) {
          p.y -= smooth(0.84, 1, v) *
            (0.022 + Math.sin(u * TAU * 6 + i) * 0.021);
        }
      }
    });

    part(railings, geo, materials.get('paintedPine'), [x, 0, z]);

    if (!broken) {
      turn(railings, materials.get('pine'), [
        [0, 0], [0.049, 0], [0.056, 0.007],
        [0.056, 0.014], [0.051, 0.019],
        [0.041, 0.023], [0.027, 0.028],
        [0.022, 0.038], [0.019, 0.051],
        [0.014, 0.057], [0, 0.061]
      ], [x, height, z], {
        segments: 24, name: 'Newel • turned cap'
      });
    }

    if (broken) {
      for (let j = 0; j < 6; j++) {
        const dx = rng.signed() * 0.034;
        const dz = rng.signed() * 0.034;

        bar(details, materials.get('pine'), [
          [x + dx, height - 0.05, z + dz],
          [x + dx * 1.03, height - 0.008, z + dz],
          [x + dx * 1.34, height + rng.range(0.001, 0.061), z + dz * 1.29]
        ], [0.0047, 0.0038, 0.0001], {
          sides: 5, segments: 6, name: 'Newel • splintered crest'
        });
      }
    }
  }

  for (const y of [0.188, 0.874]) {
    bar(railings, materials.get('paintedPine'), [
      [-0.68, y, -0.527],
      [-0.678, y, -0.231],
      [-0.68, y, 0.087]
    ], [
      [0.032, 0.026], [0.033, 0.026], [0.032, 0.026]
    ], {
      normal: [1, 0, 0],
      sides: 10, segments: 10, power: 0.42,
      name: 'Porch • side railing'
    });
  }

  for (let i = 0; i < 5; i++) {
    const z = lerp(-0.415, -0.021, i / 4);

    turnedSpindle(railings, materials,
      [-0.68, 0.199, z],
      [-0.68, 0.859, z],
      1.12, 'Porch • old baluster'
    );
  }

  bar(railings, materials.get('paintedPine'), [
    [-0.68, 0.171, -0.52],
    [-0.366, 0.171, -0.54],
    [0.031, 0.168, -0.551],
    [0.426, 0.17, -0.559]
  ], [
    [0.028, 0.034], [0.028, 0.034],
    [0.028, 0.034], [0.028, 0.034]
  ], {
    normal: [0, 1, 0], power: 0.45,
    sides: 10, segments: 16, name: 'Porch • rear sill'
  });

  for (let i = 0; i < 5; i++) {
    const x = lerp(-0.536, 0.303, i / 4);
    const height = rng.range(0.274, 0.617);

    const baluster = loft([
      [0.181, 0.015, 0.015, 0, 0],
      [0.199, 0.019, 0.019, 0, 0],
      [0.221, 0.016, 0.016, 0, 0],
      [0.244, 0.012, 0.012, 0, 0],
      [height, 0.013, 0.013, 0, 0]
    ], {
      radialSegments: 15,
      subdivisions: 2,
      name: 'Porch • broken baluster',
      deform(p, u, v) {
        p.y += smooth(0.84, 1, v) *
          Math.sin(u * TAU * 4 + i) * 0.016;
      }
    });

    part(railings, baluster, materials.get('paintedPine'), [x, 0, -0.54]);
  }

  // The lamp hook is part of the porch rather than the lantern's swing rig.
  bar(railings, materials.get('gunmetal'), [
    [-0.68, 1.096, 0.086],
    [-0.68, 1.143, 0.113],
    [-0.674, 1.17, 0.204],
    [-0.651, 1.167, 0.29],
    [-0.641, 1.151, 0.302],
    [-0.641, 1.117, 0.302],
    [-0.641, 1.111, 0.293]
  ], [0.009, 0.008, 0.007, 0.006, 0.0055, 0.0049, 0.0031], {
    sides: 8, segments: 23, name: 'Porch • iron lantern hanger'
  });

  mergeStatic(boards, { disposeOriginals: true });
  mergeStatic(underframe, { disposeOriginals: true });
  mergeStatic(details, { disposeOriginals: true });
  mergeStatic(railings, { disposeOriginals: true });

  return {
    root, boards, underframe, details, railings, boardEnds,
    setDetail(level) { details.visible = level > 0; }
  };
}

function buildTea(materials) {
  const root = dynamic('Porch • enamel cup of sweet tea');

  const china = group('Cup • chipped enamel', root);
  const enamel = materials.get('enamel');
  const metal = materials.get('gunmetal');

  turn(china, enamel, [
    [0, 0], [0.039, 0], [0.046, 0.004],
    [0.048, 0.011], [0.05, 0.083],
    [0.052, 0.093], [0.052, 0.099],
    [0.048, 0.102], [0.045, 0.099],
    [0.045, 0.091], [0.043, 0.019],
    [0.039, 0.012], [0, 0.012]
  ], [0, 0, 0], {
    segments: 40, name: 'Tea • enamel cup'
  });

  part(china, ellipticalRing(0.05, 0.05, 0.0031, {
    plane: 'xz', sides: 7, segments: 42
  }), metal, [0, 0.099, 0]);

  bar(china, enamel, [
    [0.046, 0.081, 0],
    [0.068, 0.085, 0],
    [0.083, 0.075, 0],
    [0.088, 0.055, 0],
    [0.083, 0.034, 0],
    [0.067, 0.023, 0],
    [0.046, 0.027, 0]
  ], [0.007, 0.006, 0.0056, 0.0054, 0.0056, 0.006, 0.007], {
    sides: 8, segments: 24, name: 'Tea • cup handle'
  });

  for (let i = 0; i < 5; i++) {
    const a = 0.44 + i * 1.17;

    const chip = oval(
      china, metal, [0.0035, 0.0023, 0.0011],
      [Math.cos(a) * 0.05, 0.092 - i * 0.008, Math.sin(a) * 0.05],
      { segments: 9, heightSegments: 6, name: 'Tea • enamel chip' }
    );

    chip.rotation.y = Math.PI / 2 - a;
    chip.castShadow = false;
  }

  const liquid = dynamic('Tea • improbably level surface', root, [0, 0.079, 0]);

  const tea = mesh(
    new THREE.CircleGeometry(0.0444, 42),
    materials.get('tea'),
    liquid
  );

  tea.rotation.x = -Math.PI / 2;
  tea.castShadow = false;

  part(liquid, ellipticalRing(0.0439, 0.0439, 0.00066, {
    plane: 'xz', sides: 5, segments: 38
  }), materials.get('tea'), [0, 0.001, 0]);

  mergeStatic(china, { disposeOriginals: true });

  return { root, china, liquid, tea };
}

export function buildRecoveryHook(materials) {
  const root = dynamic('Meridian Trust • recovery clamp');
  const body = group('Recovery clamp • housing', root);
  const jaws = [];
  const pads = [];

  const nickel = materials.get('nickel');
  const enamel = materials.get('enamel');
  const dark = materials.get('gunmetal');
  const brass = materials.get('brass');

  turn(body, dark, [
    [0, -0.083], [0.037, -0.083], [0.046, -0.075],
    [0.051, -0.064], [0.052, -0.044],
    [0.062, -0.037], [0.066, -0.029],
    [0.067, 0.029], [0.061, 0.04],
    [0.05, 0.047], [0.039, 0.055],
    [0.034, 0.083], [0.028, 0.097],
    [0, 0.097]
  ], [0, 0, 0], {
    axis: 'x', segments: 38, name: 'Clamp • capstan body'
  });

  for (const [x, radius, material] of [
    [-0.065, 0.05, nickel],
    [-0.04, 0.057, brass],
    [0.027, 0.066, enamel],
    [0.049, 0.042, nickel],
    [0.079, 0.034, brass]
  ]) {
    part(body, ellipticalRing(radius, radius, 0.0043, {
      plane: 'yz', segments: 35, sides: 7
    }), material, [x, 0, 0]);
  }

  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;

    bar(body, enamel, [
      [-0.033, Math.cos(a) * 0.064, Math.sin(a) * 0.064],
      [-0.009, Math.cos(a) * 0.068, Math.sin(a) * 0.068],
      [0.025, Math.cos(a) * 0.061, Math.sin(a) * 0.061]
    ], [0.007, 0.009, 0.006], {
      sides: 7, segments: 7, name: 'Clamp • ceramic housing rib'
    });
  }

  const indicator = materials.variant('danger', {
    label: 'Recovery clamp • status light',
    color: new THREE.Color(0xff482a).multiplyScalar(3.7)
  });

  const light = part(body, ellipticalRing(0.053, 0.053, 0.0026, {
    plane: 'yz', segments: 36, sides: 6
  }), indicator, [-0.051, 0, 0]);

  light.castShadow = false;

  for (const side of [-1, 1]) {
    const pivot = dynamic(
      side < 0 ? 'Clamp • lower jaw' : 'Clamp • upper jaw',
      root, [-0.059, side * 0.037, 0]
    );

    const geometry = shell([
      [0.016, -0.019],
      [-0.012, -0.024],
      [-0.054, -0.024],
      [-0.088, -0.019],
      [-0.113, -0.007],
      [-0.134, 0.011],
      [-0.152, 0.011],
      [-0.165, 0.003],
      [-0.16, -0.012],
      [-0.144, -0.03],
      [-0.117, -0.046],
      [-0.079, -0.057],
      [-0.038, -0.055],
      [-0.007, -0.045],
      [0.014, -0.03]
    ].map(([x, y]) => [x, -side * y]), 0.036, {
      bevel: 0.0033, rounded: 0.006,
      bevelSegments: 3, name: 'Clamp • curved capture jaw'
    });

    mesh(geometry, enamel, pivot);

    bar(pivot, brass, [
      [-0.012, side * 0.038, 0.017],
      [-0.052, side * 0.046, 0.02],
      [-0.098, side * 0.035, 0.02],
      [-0.133, side * 0.015, 0.019],
      [-0.15, side * 0.001, 0.017]
    ], [0.0028, 0.0031, 0.0031, 0.0027, 0.001], {
      segments: 18, sides: 6, name: 'Clamp • brass edge guard'
    });

    const pad = bar(pivot, dark, [
      [-0.154, side * 0.002, 0],
      [-0.143, -side * 0.009, 0],
      [-0.128, -side * 0.013, 0]
    ], [
      [0.008, 0.019], [0.009, 0.02], [0.007, 0.017]
    ], {
      normal: [0, 1, 0], segments: 9, sides: 8,
      name: 'Clamp • contact pad'
    });

    pads.push(pad);

    turn(pivot, nickel, [
      [0, -0.026], [0.012, -0.026],
      [0.016, -0.02], [0.016, 0.02],
      [0.012, 0.026], [0, 0.026]
    ], [0, 0, 0], {
      axis: 'z', segments: 19, name: 'Clamp • hinge'
    });

    mergeStatic(pivot, { disposeOriginals: true });
    jaws.push({ root: pivot, side });
  }

  mergeStatic(body, { disposeOriginals: true });

  const cableAnchor = anchor(
    root, 'Recovery clamp • tow swivel', [0.099, 0, 0]
  );

  const contact = anchor(
    root, 'Recovery clamp • bite center', [-0.191, 0, 0]
  );

  let closed = 0;
  let released = false;

  function setClosure(amount) {
    closed = saturate(amount);

    for (const jaw of jaws) {
      jaw.root.rotation.z = -jaw.side * lerp(0.67, 0.016, closed);
    }
  }

  function update(state = {}, time = 0) {
    if (typeof state === 'number') state = { closure: state };

    if (state.released != null) released = Boolean(state.released);

    setClosure(state.closure ?? (released ? 0 : closed));

    const intensity = 2.8 + Math.sin(time * 14.5) * 0.57;

    indicator.color.set(released ? 0x52e7ff : closed > 0.88 ? 0xffae31 : 0xff3b29);
    indicator.color.multiplyScalar(intensity);
  }

  function release() {
    released = true;
    setClosure(0);
  }

  function reset() {
    released = false;
    setClosure(0);
    root.visible = false;
    root.rotation.set(0, 0, 0);
  }

  function dispose() {
    disposeTree(root);
    indicator.dispose();
  }

  reset();

  return {
    root, body, jaws, pads, light, cableAnchor, contact,
    setClosure, update, release, reset, dispose,
    get closed() { return closed; },
    get released() { return released; }
  };
}

export function buildPorch(materials, options = {}) {
  if (!materials?.get) {
    throw new TypeError('buildPorch requires the material library.');
  }

  const seed = options.seed ?? 0x419678;
  const rng = createRandom(seed);

  const root = dynamic('Hollis Rusk • the front porch');
  const platform = buildPlatform(materials, rng.fork('floorboards').seed);
  const chair = buildRockingChair(materials);
  const quilt = buildQuilt(materials, rng.fork('quilt').seed);
  const lantern = buildLantern(materials);
  const hook = buildRecoveryHook(materials);
  const tea = buildTea(materials);

  const rocker = dynamic('Porch • rolling contact pivot', root);
  const lampSwing = dynamic('Porch • lantern suspension', root, [
    LAMP_X, LAMP_Y + 0.385, LAMP_Z - 0.009
  ]);

  root.add(platform.root);
  rocker.add(chair.root);
  root.add(quilt.root);
  lampSwing.add(lantern.root);
  root.add(hook.root);
  root.add(tea.root);

  quilt.root.position.set(DOG_X, QUILT_Y, DOG_Z);
  quilt.root.rotation.y = -0.035;

  lantern.root.position.set(0, -0.385, 0.009);

  tea.root.position.set(-0.445, 0.004, 0.446);
  tea.root.rotation.y = -0.49;

  const heroMount = chair.heroMount;
  const dogMount = quilt.dogMount;

  const hookCatch = anchor(
    root, 'Porch • recovery attachment', [1.251, 0.521, -0.502]
  );

  const hookHome = new V3(1.442, 0.521, -0.502);
  const approach = new V3(3.65, 1.89, -1.34);
  const releasedPosition = new V3();

  const anchors = {
    root,
    origin: anchor(root, 'Porch • origin', [0, 0, 0]),
    center: anchor(root, 'Porch • vehicle center', [0.231, 0.773, 0.032]),
    focus: anchor(root, 'Porch • composition focus', [0.238, 0.861, 0.097]),
    floor: anchor(root, 'Porch • deck plane', [0, 0, 0]),
    chair: chair.seatAnchor,
    rocker,
    seat: chair.seatAnchor,
    heroMount,
    dogMount,
    quilt: quilt.root,
    lamp: lantern.lightAnchor,
    lantern: lantern.lightAnchor,
    lanternHanger: lantern.hanger,
    hook: hook.contact,
    hookCatch,
    cable: hook.cableAnchor,
    towPoint: hook.cableAnchor,
    tea: tea.root,
    front: anchor(root, 'Porch • forward corner', [1.384, -0.02, 0.605]),
    rear: anchor(root, 'Porch • trailing corner', [-0.756, -0.045, -0.51]),
    underside: anchor(root, 'Porch • underside', [0.1, -0.238, 0.04]),
    leftRunner: anchor(rocker, 'Rocker • left runner', [-0.285, 0.025, 0]),
    rightRunner: anchor(rocker, 'Rocker • right runner', [0.285, 0.025, 0])
  };

  const rocking = { value: 0, velocity: 0 };
  const lampPitch = { value: 0, velocity: 0 };
  const lampRoll = { value: 0, velocity: 0 };
  const hookTension = { value: 0, velocity: 0 };

  let time = 0;
  let flight = 0;
  let targetFlight = 0;
  let releaseTime = -100;
  let released = false;
  let initialized = false;
  let detail = 2;
  let disposed = false;
  let previousHook = '';
  let lampIntensity = 1;

  function setFlight(amount) {
    targetFlight = clamp(
      typeof amount === 'number' ? amount :
        amount?.flight ?? amount?.speed ?? 0,
      0, 2
    );
  }

  function releaseHook() {
    if (released) return;

    released = true;
    releaseTime = time;
    releasedPosition.copy(hook.root.position);

    hook.release();
    rocking.velocity -= 0.18;
    lampRoll.velocity += 0.81;
    hookTension.velocity -= 1.2;
  }

  function updateHook(state, presentation, dt, snap) {
    const cue = state.cue ?? presentation.cue ?? {};

    let mode = state.hookState ?? state.hook ??
      presentation.hook ?? cue.hook;

    if (typeof mode === 'object') {
      mode = mode.mode ?? mode.state ?? mode.action;
    }

    const editorialTime = state.presentationTime ??
      presentation.time ?? presentation.presentationTime ?? time;

    if (state.releaseHook || state.hookReleased ||
      mode === 'release' || mode === 'released' || mode === 'broken') {
      releaseHook();
    }

    if (released) {
      const age = Math.max(0, time - releaseTime);
      hook.root.visible = age < 0.78;

      if (hook.root.visible) {
        hook.root.position.copy(releasedPosition);
        hook.root.position.x += age * 2.87;
        hook.root.position.y += age * 1.26 + age * age * 0.84;
        hook.root.position.z -= age * 1.34;
        hook.root.rotation.z = age * 6.82;
        hook.root.rotation.y = age * 4.29;

        hook.update({
          closure: 1 - smooth(0, 0.15, age),
          released: true
        }, time);
      }

      return;
    }

    const visible = mode != null && mode !== false &&
      !['none', 'hidden', 'off', 'sleep'].includes(mode);

    if (!visible) {
      hook.root.visible = false;
      previousHook = '';
      return;
    }

    hook.root.visible = true;

    const entering = mode === 'approach' || mode === 'incoming';
    const locked = mode === 'latched' || mode === 'taut' ||
      mode === 'towing' || mode === 'attached';

    const local = state.hookProgress ??
      presentation.cueProgress ??
      presentation.progress ??
      smooth(6, 7.5, editorialTime);

    const progress = saturate(local);
    const amount = entering ? smoother(0, 0.96, progress) : 1;

    hook.root.position.copy(approach).lerp(hookHome, amount);

    hook.root.position.y += (1 - amount) *
      Math.sin(progress * Math.PI) * 0.26;

    const tension = mode === 'taut' || mode === 'towing'
      ? 1 : locked ? 0.42 : 0;

    if (snap) {
      hookTension.value = tension;
      hookTension.velocity = 0;
    } else {
      spring(hookTension, tension, 4.1, 0.62, dt);
    }

    if (locked && previousHook === 'approach') {
      rocking.velocity += 0.25;
      lampRoll.velocity -= 0.61;
      hookTension.velocity += 1.2;
    }

    hook.root.rotation.set(
      0.031 * Math.sin(time * 3.5) * (1 - amount),
      lerp(-0.24, 0.012, amount),
      lerp(0.41, 0.031, amount) +
        hookTension.value * 0.043 +
        Math.sin(time * 18) * hookTension.value * 0.006,
      'YXZ'
    );

    const closure = entering
      ? smooth(0.82, 1, progress) * 0.38
      : mode === 'latched'
        ? lerp(0.38, 1, smooth(0, 0.22, progress))
        : locked ? 1 : 0;

    hook.update({ closure, released: false }, time);

    previousHook = mode;
  }

  function update(state = {}, frame = {}) {
    if (disposed) return;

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

    const presentation = frame.presentation ?? state.presentation ?? {};
    const snap = !initialized || state.snap || dt === 0;

    if (state.flight != null || presentation.flight != null ||
      state.speedNormalized != null) {
      setFlight(
        state.flight ?? presentation.flight ?? state.speedNormalized
      );
    }

    flight = snap ? targetFlight : damp(flight, targetFlight, 7.9, dt);

    const speed = saturate(flight);
    const bank = clamp(state.bank ?? 0, -0.71, 0.71);
    const pitch = clamp(state.pitch ?? 0, -0.51, 0.51);
    const recoil = saturate(state.recoil ?? 0);
    const impact = saturate(state.impact ?? state.flinch ?? 0);

    const phase = time * 1.31 + 0.49;

    const normalRock =
      Math.sin(phase) * 0.047 +
      Math.sin(phase * 2.07 + 0.7) * 0.006;

    const flightRock =
      Math.sin(time * 3.77) * 0.006 +
      Math.sin(time * 7.3 + 0.4) * 0.0022;

    const desiredRock =
      lerp(normalRock, flightRock - 0.029, speed) +
      pitch * 0.19 -
      recoil * 0.019 +
      impact * 0.018 -
      hookTension.value * 0.025;

    const desiredLampPitch =
      Math.sin(time * 1.72) * 0.027 +
      pitch * 0.47 +
      flight * Math.sin(time * 4.43 + 0.2) * 0.031;

    const desiredLampRoll =
      bank * 0.63 -
      flight * 0.172 +
      Math.sin(time * 1.28) * 0.019 +
      impact * 0.16;

    if (snap) {
      rocking.value = desiredRock;
      rocking.velocity = 0;
      lampPitch.value = desiredLampPitch;
      lampPitch.velocity = 0;
      lampRoll.value = desiredLampRoll;
      lampRoll.velocity = 0;
    } else {
      spring(rocking, desiredRock, 2.05, 0.73, dt);
      spring(lampPitch, desiredLampPitch, 1.66, 0.43, dt);
      spring(lampRoll, desiredLampRoll, 1.91, 0.48, dt);
    }

    const rock = rocking.value;

    rocker.rotation.x = rock;
    rocker.position.z = -rock * 0.116;
    rocker.position.y = Math.abs(rock) * 0.007 +
      rock * rock * 0.073;

    lampSwing.rotation.set(
      lampPitch.value, 0, lampRoll.value, 'ZXY'
    );

    lampIntensity = lantern.update(time, flight);

    // Hollis's tea has been through worse. Counter-rotate the liquid
    // independently from the enamel cup.
    tea.liquid.rotation.x = -pitch * 0.81 +
      Math.sin(time * 4.4) * speed * 0.009;

    tea.liquid.rotation.z = -bank * 0.71 +
      Math.sin(time * 3.7 + 0.9) * speed * 0.008;

    updateHook(state, presentation, dt, snap);

    initialized = true;
    root.updateMatrixWorld(true);
  }

  function setDetail(level) {
    detail = clamp(Math.round(
      typeof level === 'object' ? level.level ?? 2 : level
    ), 0, 2);

    platform.setDetail(detail);
    chair.setDetail(detail);
    quilt.setDetail(detail);
  }

  function reset(apply = true) {
    time = 0;
    flight = 0;
    targetFlight = 0;
    released = false;
    releaseTime = -100;
    previousHook = '';
    initialized = false;
    lampIntensity = 1;

    for (const channel of [rocking, lampPitch, lampRoll, hookTension]) {
      channel.value = 0;
      channel.velocity = 0;
    }

    rocker.rotation.set(0, 0, 0);
    rocker.position.set(0, 0, 0);
    lampSwing.rotation.set(0, 0, 0);
    tea.liquid.rotation.set(0, 0, 0);
    hook.reset();
    hook.root.position.copy(hookHome);

    if (apply) {
      update({ time: 0, snap: true, flight: 0 }, {
        simulationTime: 0, simulationDelta: 0
      });
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    // The character rigs own their own geometry and materials.
    heroMount.removeFromParent();
    dogMount.removeFromParent();

    chair.dispose();
    quilt.dispose();
    lantern.dispose();
    hook.dispose();

    disposeTree(root);
  }

  setDetail(options.detail ?? options.quality?.level ?? 2);
  reset();

  return {
    root,
    chair,
    platform,
    lantern,
    quilt,
    hook,
    tea,
    heroMount,
    dogMount,
    rocker,
    lampSwing,
    anchors,
    update,
    setFlight,
    releaseHook,
    setDetail,
    reset,
    dispose,

    getHookPoint(out = new V3()) {
      return hook.contact.getWorldPosition(out);
    },

    getCablePoint(out = new V3()) {
      return hook.cableAnchor.getWorldPosition(out);
    },

    getLampPoint(out = new V3()) {
      return lantern.lightAnchor.getWorldPosition(out);
    },

    get flight() { return flight; },
    get rocking() { return rocking.value; },
    get released() { return released; },
    get lampIntensity() { return lampIntensity; },
    get detail() { return detail; },
    get time() { return time; }
  };
}