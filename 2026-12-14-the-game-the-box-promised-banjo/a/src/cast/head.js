import * as THREE from 'three';

import {
  TAU, DEG, clamp, saturate, lerp, smooth, damp, dampAngle,
  pulse, createRandom, spring
} from '../core/math.js';

import {
  group, attach, mesh, loft, sweep, ribbon, shell, sculpt,
  ellipticalRing, seam, colorVertices, mergeStatic
} from '../render/forms.js';

// Hollis's local frame:
//   origin  : neck pivot, immediately beneath the jaw
//   +Y      : crown
//   +Z      : direction of the nose
//   +X      : screen right in a straight-on portrait
//
// The eyes are 0.193 m above the pivot and the brim is at 0.286 m.
// The full hat and head occupy approximately 0.48 m vertically.

const V3 = THREE.Vector3;
const EYE_X = 0.063;
const EYE_Y = 0.193;
const EYE_Z = 0.109;
const EYE_YAW = 0.35;
const EYE_HALF_WIDTH = 0.0385;
const EYE_RADIUS = 0.046;
const EYE_CENTER_Z = -0.009;
const EYE_TEXTURE_WIDTH = 0.121;

const FACE_PROFILE = [
  [-0.010, 0.022, 0.032, 0.0010, 0.069],
  [ 0.001, 0.066, 0.073, 0.0015, 0.058],
  [ 0.018, 0.093, 0.101, 0.0010, 0.040],
  [ 0.037, 0.110, 0.113, 0.0000, 0.029],
  [ 0.062, 0.121, 0.122, -0.0010, 0.018],
  [ 0.089, 0.129, 0.132, -0.0016, 0.006],
  [ 0.119, 0.139, 0.141, -0.0018, -0.003],
  [ 0.148, 0.146, 0.147, -0.0012, -0.007],
  [ 0.173, 0.147, 0.149, -0.0006, -0.009],
  [ 0.194, 0.146, 0.149, 0.0000, -0.010],
  [ 0.215, 0.147, 0.151, 0.0004, -0.010],
  [ 0.235, 0.150, 0.154, 0.0008, -0.011],
  [ 0.260, 0.150, 0.155, 0.0012, -0.013],
  [ 0.282, 0.147, 0.152, 0.0016, -0.015],
  [ 0.307, 0.139, 0.143, 0.0020, -0.018],
  [ 0.331, 0.121, 0.126, 0.0022, -0.021],
  [ 0.352, 0.091, 0.095, 0.0024, -0.022],
  [ 0.367, 0.051, 0.054, 0.0024, -0.023],
  [ 0.373, 0.000, 0.000, 0.0020, -0.023]
];

function gaussian(x, y, cx, cy, rx, ry) {
  const a = (x - cx) / rx;
  const b = (y - cy) / ry;
  return Math.exp(-(a * a + b * b));
}

function sideOf(x) {
  return x < 0 ? -1 : 1;
}

function featureDepth(x, y) {
  const ax = Math.abs(x);
  const side = sideOf(x);

  // Each side has independent proportions rather than a mirrored mask.
  const eyeY = EYE_Y + (side > 0 ? 0.001 : -0.0013);
  const eyeX = EYE_X + (side > 0 ? 0.0007 : -0.0008);

  const socket = gaussian(ax, y, eyeX, eyeY, 0.043, 0.025);
  const brow = gaussian(ax, y, 0.062, 0.229, 0.048, 0.019);
  const cheek = gaussian(ax, y, 0.086, 0.145, 0.043, 0.037);
  const temple = gaussian(ax, y, 0.127, 0.202, 0.021, 0.038);
  const muzzle = gaussian(ax, y, 0.027, 0.084, 0.044, 0.029);
  const chin = gaussian(x, y, 0.002, 0.034, 0.06, 0.026);
  const bridge = gaussian(x, y, -0.002, 0.184, 0.022, 0.071);
  const philtrum = gaussian(x, y, 0, 0.086, 0.0056, 0.015);
  const cleft = gaussian(x, y, 0.002, 0.026, 0.009, 0.014);

  const foldX = 0.039 + (0.112 - y) * 0.57;
  const fold = gaussian(ax, y, foldX, 0.089, 0.006, 0.042);

  const jowl = gaussian(ax, y, 0.086, 0.069, 0.029, 0.043);

  return (
    -socket * 0.0186 +
    brow * 0.0134 +
    cheek * (side > 0 ? 0.014 : 0.016) -
    temple * 0.0048 +
    muzzle * 0.0108 +
    chin * 0.0098 +
    bridge * 0.0101 -
    philtrum * 0.0024 -
    cleft * 0.0036 -
    fold * 0.0038 +
    jowl * 0.0055
  );
}

function profileAt(y, profile = FACE_PROFILE) {
  if (y <= profile[0][0]) return profile[0];

  for (let i = 0; i < profile.length - 1; i++) {
    const a = profile[i];
    const b = profile[i + 1];

    if (y <= b[0]) {
      const t = (y - a[0]) / Math.max(0.000001, b[0] - a[0]);

      return [
        y,
        lerp(a[1], b[1], t),
        lerp(a[2], b[2], t),
        lerp(a[3] ?? 0, b[3] ?? 0, t),
        lerp(a[4] ?? 0, b[4] ?? 0, t)
      ];
    }
  }

  return profile[profile.length - 1];
}

function faceZ(x, y) {
  const section = profileAt(y);
  const rx = Math.max(0.00001, section[1]);
  const k = clamp((x - section[3]) / rx, -1, 1);
  const depth = Math.sqrt(Math.max(0, 1 - k * k));

  return section[4] + section[2] * depth +
    featureDepth(x, y) * smooth(0.06, 0.74, depth);
}

function surfacePoint(x, y, lift = 0) {
  return [x, y, faceZ(x, y) + lift];
}

function sculptMesh(parent, material, name, radii, position, options = {}) {
  const geometry = sculpt({
    radius: radii,
    widthSegments: options.segments ?? 24,
    heightSegments: options.heightSegments ?? 16,
    ...options,
    name
  });

  return attach(parent, mesh(geometry, material), position);
}

function markAnchor(parent, name, position) {
  const anchor = group(name, parent);
  anchor.position.fromArray(position);
  anchor.userData.anchor = true;
  return anchor;
}

function disposeTree(root) {
  const geometries = new Set();

  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
  });

  for (const geometry of geometries) geometry.dispose();
  root.removeFromParent();
}

export function buildFacialSurface(profile = FACE_PROFILE, options = {}) {
  const geometry = loft(profile, {
    radialSegments: options.radialSegments ?? 80,
    subdivisions: options.subdivisions ?? 4,
    caps: true,
    name: 'Hollis • facial planes',
    deform(p, u, v, section) {
      const originalX = p.x;
      const originalY = p.y;
      const front = (p.z - section.z) / Math.max(0.00001, section.rz);

      const weight = smooth(0.06, 0.74, front);

      if (weight > 0) {
        const depth = featureDepth(originalX, originalY);
        const cheek = gaussian(
          Math.abs(originalX), originalY,
          0.105, 0.142, 0.029, 0.048
        );

        p.z += depth * weight;
        p.x += sideOf(originalX) * cheek * 0.003 * weight;

        const sag = gaussian(
          Math.abs(originalX), originalY,
          0.078, 0.102, 0.047, 0.046
        );

        p.y -= sag * 0.0023 * weight;
      }

      if (options.deform) {
        const result = options.deform(p, u, v, section);
        if (result?.isVector3) p.copy(result);
      }
    }
  });

  colorVertices(geometry, (p, normal, uv, index, color) => {
    const ax = Math.abs(p.x);

    const frontal = smooth(-0.012, 0.086, p.z);
    const cheek = gaussian(ax, p.y, 0.089, 0.144, 0.041, 0.037);
    const nose = gaussian(p.x, p.y, 0, 0.154, 0.032, 0.051);
    const socket = gaussian(ax, p.y, 0.064, 0.192, 0.046, 0.028);
    const lower = gaussian(ax, p.y, 0.071, 0.159, 0.037, 0.015);
    const forehead = gaussian(p.x, p.y, 0, 0.26, 0.126, 0.032);
    const jaw = smooth(0.109, 0.018, p.y);
    const temples = gaussian(ax, p.y, 0.132, 0.23, 0.025, 0.039);

    const rose = (cheek * 0.16 + nose * 0.085) * frontal;
    const shade = (socket * 0.19 + lower * 0.1 +
      temples * 0.075 + jaw * 0.11) * frontal;

    color.setRGB(
      1 - shade * 0.7 + forehead * 0.035,
      0.975 - rose - shade,
      0.945 - rose * 1.01 - shade * 0.78
    );

    return color;
  });

  return geometry;
}

function makeGrid(columns, rows, flip = false, vertexColors = false) {
  const geometry = new THREE.BufferGeometry();
  const count = (columns + 1) * (rows + 1);

  const positions = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  );

  const uv = new THREE.BufferAttribute(
    new Float32Array(count * 2), 2
  );

  const normal = new THREE.BufferAttribute(
    new Float32Array(count * 3), 3
  );

  positions.setUsage(THREE.DynamicDrawUsage);
  uv.setUsage(THREE.DynamicDrawUsage);
  normal.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('uv', uv);

  if (vertexColors) {
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(count * 3), 3)
    );
  }

  const indices = [];

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i;
      const b = a + 1;
      const c = a + columns + 1;
      const d = c + 1;

      if (flip) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }

  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(
    new V3(0, 0, 0.01), 0.083
  );

  return geometry;
}

function eyeDepth(x, y) {
  return EYE_CENTER_Z + Math.sqrt(Math.max(
    0.000001,
    EYE_RADIUS * EYE_RADIUS - x * x - y * y
  ));
}

function visibleEyeEdges(s, side, opening, squint, brow) {
  const k = Math.pow(Math.max(0, 1 - s * s), 0.72);
  const center = -0.0026 * s * side -
    0.0008 * s * s +
    (side === 1 ? 0.00045 : -0.0003);

  const closed = center - k * 0.0038;
  const upper = center + k * (
    0.0151 - squint * 0.0065 + brow * 0.0017
  );

  const lower = center - k * (
    0.0117 - squint * 0.0041
  );

  return {
    upper: lerp(closed, upper, opening),
    lower: lerp(closed, lower, opening),
    center,
    k
  };
}

export function createEyeRig(side, materials) {
  side = side < 0 ? -1 : 1;

  const root = group(side < 0 ? 'Left eye' : 'Right eye');
  root.userData.dynamic = true;

  root.position.set(
    side * (EYE_X + (side > 0 ? 0.0007 : -0.0008)),
    EYE_Y + (side > 0 ? 0.001 : -0.0013),
    EYE_Z
  );

  root.rotation.y = side * EYE_YAW;

  const columns = 30;
  const lensRows = 10;
  const lidRows = 9;

  const lensGeometry = makeGrid(columns, lensRows);
  lensGeometry.name = 'Visible corneal surface';

  const lens = mesh(lensGeometry, materials.get('hazel'), root);
  lens.castShadow = false;
  lens.receiveShadow = true;
  lens.frustumCulled = false;

  const lidMaterial = materials.variant('skinRose', {
    label: 'Hollis • eyelid tissue',
    vertexColors: true,
    roughness: 0.68,
    side: THREE.DoubleSide,
    rim: 0.085
  });

  const marginMaterial = materials.variant('lip', {
    label: 'Hollis • lash margin',
    color: 0x844d3d,
    roughness: 0.67,
    side: THREE.DoubleSide,
    rim: 0
  });

  const lidMeshes = [];
  const margins = [];

  for (const sign of [1, -1]) {
    const geo = makeGrid(columns, lidRows, sign < 0, true);
    geo.name = sign > 0 ? 'Upper eyelid' : 'Lower eyelid';

    const lid = mesh(geo, lidMaterial, root);
    lid.castShadow = false;
    lid.frustumCulled = false;

    const marginGeo = makeGrid(columns, 1, sign < 0);
    marginGeo.name = sign > 0 ? 'Upper lashes' : 'Lower waterline';

    const margin = mesh(marginGeo, marginMaterial, root);
    margin.castShadow = false;
    margin.frustumCulled = false;

    lidMeshes.push(lid);
    margins.push(margin);
  }

  const glints = [];

  for (const spec of [
    { x: -0.0045, y: 0.0058, r: 0.00225, scale: 1.22 },
    { x: 0.0046, y: 0.0013, r: 0.00088, scale: 1.08 }
  ]) {
    const glint = sculptMesh(
      root,
      materials.get('glint'),
      'Corneal catchlight',
      [spec.r * spec.scale, spec.r, spec.r * 0.43],
      [0, 0, 0],
      { segments: 12, heightSegments: 8 }
    );

    glint.castShadow = false;
    glint.receiveShadow = false;
    glints.push({ mesh: glint, ...spec });
  }

  const tear = sculptMesh(
    root,
    materials.get('lip'),
    'Inner tear duct',
    [0.0034, 0.0026, 0.0025],
    [-side * 0.036, -0.0012, 0.018],
    { segments: 14, heightSegments: 9 }
  );

  tear.castShadow = false;

  const gaze = new THREE.Vector2();
  const edgeSamples = Array.from({ length: columns + 1 }, () => ({
    upper: 0, lower: 0, center: 0, k: 0
  }));

  let lastOpening = -1;
  let lastSquint = -1;
  let lastBrow = -1;
  let lastGazeX = Infinity;
  let lastGazeY = Infinity;
  let detail = 2;

  function updateLens(opening, gx, gy) {
    const position = lensGeometry.getAttribute('position');
    const normals = lensGeometry.getAttribute('normal');
    const uv = lensGeometry.getAttribute('uv');

    const irisX = gx * 0.0146 - side * 0.0014;
    const irisY = gy * 0.0082 - 0.0002;

    for (let j = 0; j <= lensRows; j++) {
      const v = j / lensRows;

      for (let i = 0; i <= columns; i++) {
        const s = i / columns * 2 - 1;
        const x = s * EYE_HALF_WIDTH;
        const edges = edgeSamples[i];
        const y = lerp(edges.lower, edges.upper, v);
        const z = eyeDepth(x, y);

        const k = j * (columns + 1) + i;

        position.setXYZ(k, x, y, z);
        normals.setXYZ(
          k,
          x / EYE_RADIUS,
          y / EYE_RADIUS,
          (z - EYE_CENTER_Z) / EYE_RADIUS
        );

        // The iris is projected onto the changing corneal aperture.
        // Its boundary is therefore clipped naturally by the eyelids.
        uv.setXY(k,
          0.5 + (x - irisX) / EYE_TEXTURE_WIDTH,
          0.5 + (y - irisY) / EYE_TEXTURE_WIDTH
        );
      }
    }

    position.needsUpdate = true;
    normals.needsUpdate = true;
    uv.needsUpdate = true;

    lens.visible = opening > 0.014;

    for (let i = 0; i < glints.length; i++) {
      const glint = glints[i];
      const x = irisX * 0.72 + glint.x;
      const y = irisY * 0.65 + glint.y;

      const index = clamp(
        Math.round((x / EYE_HALF_WIDTH * 0.5 + 0.5) * columns),
        0, columns
      );

      const edges = edgeSamples[index];

      const visible = opening > 0.1 &&
        y < edges.upper - glint.r * 0.45 &&
        y > edges.lower + glint.r * 0.45;

      glint.mesh.visible = visible && (detail > 0 || i === 0);

      if (visible) {
        glint.mesh.position.set(x, y, eyeDepth(x, y) + 0.00065);
      }
    }
  }

  function updateLid(index, sign) {
    const geometry = lidMeshes[index].geometry;
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const colors = geometry.getAttribute('color');

    const marginGeo = margins[index].geometry;
    const marginPosition = marginGeo.getAttribute('position');
    const marginUV = marginGeo.getAttribute('uv');

    for (let i = 0; i <= columns; i++) {
      const u = i / columns;
      const s = u * 2 - 1;
      const edge = edgeSamples[i];

      const y0 = sign > 0 ? edge.upper : edge.lower;
      const x0 = s * EYE_HALF_WIDTH;
      const z0 = eyeDepth(x0, y0);

      const outerX = s * (sign > 0 ? 0.052 : 0.051);
      const outerY = edge.center + sign * (
        0.006 + edge.k * (sign > 0 ? 0.036 : 0.032)
      );

      const outerZ = -0.012 - 0.006 * Math.abs(s);
      const edgeThickness = sign > 0 ? 0.00185 : 0.00116;

      for (let j = 0; j <= lidRows; j++) {
        const t = j / lidRows;
        const x = lerp(x0, outerX, t);
        const y = lerp(y0, outerY, t);

        const dome = eyeDepth(x, y);
        const roll = Math.sin(t * Math.PI) * 0.0038;
        const crease = Math.exp(-Math.pow((t - 0.58) * 10, 2)) *
          (sign > 0 ? 0.0022 : 0.0012);

        const outerBlend = smooth(0.28, 1, t);
        const z = lerp(
          dome + 0.0009 + roll - crease,
          outerZ,
          outerBlend
        );

        const k = j * (columns + 1) + i;

        position.setXYZ(k, x, y, z);
        uv.setXY(k, u, t * 0.55);

        const lashShade = Math.exp(-t * 15) * 0.22;
        const foldShade = Math.exp(-Math.pow((t - 0.58) * 10, 2)) * 0.15;
        const rose = sign > 0 ? 0.045 : 0.085;
        const shade = lashShade + foldShade;

        colors.setXYZ(
          k,
          1 - shade * 0.6,
          0.99 - shade - rose,
          0.95 - shade * 0.85 - rose
        );
      }

      for (let j = 0; j < 2; j++) {
        const k = j * (columns + 1) + i;

        const y = y0 + sign * (j - 0.12) *
          edgeThickness * (0.22 + edge.k * 0.78);

        marginPosition.setXYZ(
          k, x0, y, Math.max(z0, eyeDepth(x0, y)) + 0.00123
        );

        marginUV.setXY(k, u, j);
      }
    }

    position.needsUpdate = true;
    uv.needsUpdate = true;
    colors.needsUpdate = true;
    geometry.computeVertexNormals();

    marginPosition.needsUpdate = true;
    marginUV.needsUpdate = true;
    marginGeo.computeVertexNormals();
  }

  function update(pose = {}, dt = 1 / 60) {
    const blink = saturate(pose.blink ?? 0);
    const squint = saturate(pose.squint ?? 0);
    const brow = clamp(pose.brow ?? 0, -1, 1);

    const targetX = clamp(
      pose.gazeX ?? pose.gaze?.x ?? 0, -1, 1
    );

    const targetY = clamp(
      pose.gazeY ?? pose.gaze?.y ?? 0, -1, 1
    );

    const rate = pose.gazeRate ?? 29;

    gaze.x = dt > 0 ? damp(gaze.x, targetX, rate, dt) : targetX;
    gaze.y = dt > 0 ? damp(gaze.y, targetY, rate, dt) : targetY;

    const opening = 1 - blink;
    const shapeChanged = Math.abs(opening - lastOpening) > 0.00085 ||
      Math.abs(squint - lastSquint) > 0.0015 ||
      Math.abs(brow - lastBrow) > 0.0025;

    if (shapeChanged) {
      for (let i = 0; i <= columns; i++) {
        const edge = visibleEyeEdges(
          i / columns * 2 - 1,
          side, opening, squint, brow
        );

        Object.assign(edgeSamples[i], edge);
      }

      updateLid(0, 1);
      updateLid(1, -1);

      lastOpening = opening;
      lastSquint = squint;
      lastBrow = brow;
    }

    if (shapeChanged ||
      Math.abs(gaze.x - lastGazeX) > 0.0006 ||
      Math.abs(gaze.y - lastGazeY) > 0.0006) {
      updateLens(opening, gaze.x, gaze.y);
      lastGazeX = gaze.x;
      lastGazeY = gaze.y;
    }

    margins[1].visible = opening > 0.08 && detail > 0;
    tear.visible = opening > 0.16;
  }

  function setDetail(level) {
    detail = clamp(Math.round(level), 0, 2);
    lastOpening = -1;
  }

  function dispose() {
    disposeTree(root);
    lidMaterial.dispose();
    marginMaterial.dispose();
  }

  update({}, 0);

  return {
    root,
    lens,
    upperLid: lidMeshes[0],
    lowerLid: lidMeshes[1],
    margins,
    glints,
    gaze,
    side,
    update,
    setDetail,
    dispose
  };
}

function buildNose(parent, materials, ownedMaterials) {
  const nose = group('Hollis • crooked surveyor’s nose', parent);

  const noseMaterial = materials.variant('skinRose', {
    label: 'Sun-warmed nose',
    color: 0xe99b78,
    vertexColors: true,
    roughness: 0.59,
    rim: 0.1
  });

  ownedMaterials.push(noseMaterial);

  const profile = [
    [0.101, 0.008, 0.011, -0.0005, 0.158],
    [0.106, 0.020, 0.019, -0.0007, 0.164],
    [0.113, 0.029, 0.029, -0.0010, 0.169],
    [0.122, 0.032, 0.034, -0.0015, 0.169],
    [0.133, 0.030, 0.034, -0.0021, 0.167],
    [0.145, 0.025, 0.031, -0.0024, 0.163],
    [0.161, 0.021, 0.027, -0.0027, 0.157],
    [0.179, 0.018, 0.024, -0.0024, 0.151],
    [0.197, 0.016, 0.020, -0.0015, 0.144],
    [0.216, 0.017, 0.016, -0.0005, 0.137],
    [0.229, 0.019, 0.012, 0.0000, 0.131],
    [0.238, 0.009, 0.006, 0.0000, 0.129]
  ];

  const geometry = loft(profile, {
    radialSegments: 44,
    subdivisions: 3,
    name: 'Nose bridge and pear-shaped tip',
    deform(p, u, v, section) {
      const front = smooth(
        0, 1,
        (p.z - section.z) / Math.max(0.0001, section.rz)
      );

      p.z += gaussian(p.x, p.y, -0.004, 0.122, 0.014, 0.012) *
        0.0032 * front;

      p.x += Math.sin(v * Math.PI) * 0.0008;
    }
  });

  colorVertices(geometry, (p, n, uv, i, color) => {
    const tip = gaussian(p.x, p.y, 0, 0.121, 0.039, 0.021);
    const underside = smooth(0.122, 0.103, p.y);
    const ridge = gaussian(p.x, p.y, -0.003, 0.171, 0.009, 0.05);

    return color.setRGB(
      1 - underside * 0.16 + ridge * 0.035,
      1 - tip * 0.095 - underside * 0.2,
      0.99 - tip * 0.09 - underside * 0.2
    );
  });

  mesh(geometry, noseMaterial, nose);

  for (const side of [-1, 1]) {
    const wing = sculptMesh(
      nose,
      materials.get('skinRose'),
      'Nostril wing',
      [0.018, 0.0147, 0.0195],
      [side * 0.025 - 0.001, 0.115, 0.158],
      {
        segments: 26,
        heightSegments: 18,
        taper: -0.11,
        bend: [side * 0.001, 0.0015]
      }
    );

    wing.rotation.z = side * 0.18;

    const nostril = sculptMesh(
      nose,
      materials.get('nostril'),
      'Nostril recess',
      [0.0086, 0.0036, 0.0066],
      [side * 0.021 - 0.001, 0.1058, 0.1743],
      { segments: 20, heightSegments: 10 }
    );

    nostril.rotation.x = -0.62;
    nostril.rotation.z = side * 0.19;
    nostril.castShadow = false;

    const edge = sweep([
      [side * 0.012 - 0.001, 0.106, 0.177],
      [side * 0.02 - 0.001, 0.109, 0.181],
      [side * 0.028 - 0.001, 0.109, 0.176],
      [side * 0.032 - 0.001, 0.112, 0.17]
    ], [0.0006, 0.0013, 0.00105, 0.00025], {
      segments: 11,
      sides: 6,
      name: 'Nostril rim'
    });

    mesh(edge, materials.get('skinLight'), nose).castShadow = false;
  }

  return nose;
}

function buildEar(side, parent, materials) {
  const ear = group(side < 0 ? 'Left ear' : 'Right ear', parent);

  ear.position.set(
    side * 0.139,
    side < 0 ? 0.148 : 0.151,
    -0.005
  );

  ear.rotation.y = side * 0.31;
  ear.rotation.z = -side * 0.12;

  sculptMesh(
    ear,
    materials.get('skinRose'),
    'Ear • auricle',
    [0.034, 0.055, 0.019],
    [side * 0.008, 0, -0.002],
    {
      segments: 30,
      heightSegments: 20,
      power: 0.91,
      taper: 0.17,
      bend: [side * 0.003, 0.002],
      deform(p, u, v, d) {
        if (d.z > 0) {
          p.z -= gaussian(p.x, p.y, 0, 0.006, 0.018, 0.032) * 0.006;
        }
      }
    }
  );

  sculptMesh(
    ear,
    materials.get('skinDark'),
    'Ear • concha',
    [0.0183, 0.0284, 0.006],
    [side * 0.01, 0.004, 0.011],
    { segments: 21, heightSegments: 15 }
  ).castShadow = false;

  const helix = [
    [-0.003, -0.035, 0.012],
    [ 0.019, -0.034, 0.018],
    [ 0.031, -0.016, 0.019],
    [ 0.036,  0.013, 0.017],
    [ 0.032,  0.035, 0.016],
    [ 0.019,  0.048, 0.015],
    [ 0.002,  0.049, 0.014],
    [-0.010,  0.037, 0.013],
    [-0.006,  0.023, 0.016],
    [ 0.004,  0.020, 0.018]
  ].map(p => [p[0] * side, p[1], p[2]]);

  mesh(sweep(
    helix,
    [0.0024, 0.0047, 0.0052, 0.0047, 0.0042, 0.0047, 0.004, 0.002],
    { sides: 9, segments: 38, name: 'Ear • folded helix' }
  ), materials.get('skinRose'), ear);

  mesh(sweep([
    [side * 0.004, -0.022, 0.016],
    [side * 0.016, -0.013, 0.019],
    [side * 0.018, 0.004, 0.019],
    [side * 0.014, 0.015, 0.019],
    [side * 0.023, 0.026, 0.018]
  ], [0.002, 0.0038, 0.0032, 0.0028, 0.0007], {
    sides: 8, segments: 19, name: 'Ear • antihelix'
  }), materials.get('skin'), ear);

  sculptMesh(
    ear,
    materials.get('skinRose'),
    'Ear • soft lobe',
    [0.0148, 0.017, 0.012],
    [side * 0.008, -0.038, 0.004],
    { segments: 16, heightSegments: 12 }
  );

  return ear;
}

function buildMouth(parent, materials) {
  const jaw = group('Hollis • jaw', parent);

  jaw.position.set(0, 0.067, 0.119);
  jaw.userData.dynamic = true;

  const lower = sweep([
    [-0.042, 0.003, 0.019],
    [-0.029, -0.002, 0.025],
    [-0.014, -0.004, 0.029],
    [0.003, -0.005, 0.03],
    [0.021, -0.002, 0.027],
    [0.041, 0.004, 0.019]
  ], [
    [0.001, 0.001],
    [0.0045, 0.004],
    [0.0056, 0.0048],
    [0.0058, 0.0045],
    [0.004, 0.003],
    [0.0007, 0.0006]
  ], {
    normal: [0, 1, 0],
    sides: 9,
    segments: 25,
    name: 'Lower lip'
  });

  mesh(lower, materials.get('lip'), jaw);

  const mouth = sweep([
    [-0.043, 0.004, 0.019],
    [-0.028, 0.001, 0.028],
    [-0.009, 0.001, 0.032],
    [0.007, 0.0015, 0.032],
    [0.026, 0.0025, 0.027],
    [0.043, 0.0055, 0.019]
  ], [0.0005, 0.0015, 0.002, 0.0017, 0.0013, 0.0003], {
    sides: 7,
    segments: 23,
    name: 'A very slight smile'
  });

  mesh(mouth, materials.get('nostril'), jaw).castShadow = false;

  return jaw;
}

function detailLine(parent, points, radii, material, name, sides = 5) {
  const object = mesh(sweep(points, radii, {
    sides,
    segments: Math.max(8, points.length * 3),
    name
  }), material, parent);

  object.castShadow = false;
  return object;
}

function buildFaceDetails(parent, materials, seed) {
  const details = group('Hollis • weather and expression lines', parent);
  const rng = createRandom(seed);

  const crease = materials.get('crease');
  const light = materials.get('skinLight');
  const dark = materials.get('skinDark');

  for (const side of [-1, 1]) {
    const sx = side;

    for (let line = 0; line < 3; line++) {
      const y = 0.192 - line * 0.0047;
      const rise = 0.006 - line * 0.007;
      const x0 = 0.099 + line * 0.002;

      const points = [
        surfacePoint(sx * x0, y, 0.0011),
        surfacePoint(sx * (x0 + 0.009), y + rise * 0.25, 0.0014),
        surfacePoint(sx * (x0 + 0.018), y + rise * 0.65, 0.0011),
        surfacePoint(sx * (x0 + 0.027), y + rise, 0.00045)
      ];

      detailLine(
        details,
        points,
        [0.00015, 0.00061, 0.00048, 0.00007],
        dark,
        'Crow’s foot'
      );
    }

    for (let line = 0; line < 2; line++) {
      const drop = line * 0.006;
      const points = [
        surfacePoint(sx * 0.034, 0.164 - drop, 0.0007),
        surfacePoint(sx * 0.049, 0.158 - drop, 0.0012),
        surfacePoint(sx * 0.068, 0.155 - drop, 0.0014),
        surfacePoint(sx * 0.086, 0.158 - drop, 0.0011),
        surfacePoint(sx * 0.102, 0.166 - drop, 0.00055)
      ];

      detailLine(
        details,
        points,
        [0.00015, 0.00065, 0.00072, 0.00058, 0.0001],
        line === 0 ? dark : crease,
        'Lower eye fold'
      );

      if (line === 0) {
        const ridge = points.map(p => [
          p[0], p[1] + 0.002, p[2] + 0.0003
        ]);

        detailLine(
          details,
          ridge,
          [0.0001, 0.0007, 0.00105, 0.0007, 0.0001],
          light,
          'Lower eye fold • ridge'
        );
      }
    }

    const smileFold = [];

    for (const [x, y] of [
      [0.038, 0.119], [0.047, 0.106],
      [0.054, 0.093], [0.059, 0.079], [0.061, 0.068]
    ]) {
      smileFold.push(surfacePoint(sx * x, y, 0.00125));
    }

    detailLine(
      details,
      smileFold,
      [0.00018, 0.00074, 0.00092, 0.0006, 0.0001],
      dark,
      'Smile fold'
    );

    for (let i = 0; i < 15; i++) {
      const x = sx * rng.range(0.059, 0.114);
      const y = rng.range(0.122, 0.171);
      const r = rng.range(0.00038, 0.00106);

      const spot = sculptMesh(
        details,
        i % 3 ? dark : materials.get('freckle'),
        'Sun freckle',
        [r * rng.range(0.85, 1.3), r, 0.00032],
        surfacePoint(x, y, 0.00048),
        { segments: 9, heightSegments: 6 }
      );

      spot.rotation.y = sx * 0.36;
      spot.castShadow = false;
    }

    const templeHair = group('Silver temple curls', details);

    for (let i = 0; i < 13; i++) {
      const y = 0.274 - i * 0.0068;
      const x = sx * rng.range(0.133, 0.147);
      const z = rng.range(-0.022, 0.021);

      detailLine(
        templeHair,
        [
          [x * 0.96, y, z],
          [x, y - 0.015, z + 0.007],
          [x + sx * 0.004, y - 0.034, z + 0.005],
          [x + sx * rng.range(-0.006, 0.004), y - 0.047, z + 0.012]
        ],
        [0.0022, 0.0031, 0.002, 0.00012],
        materials.get(i % 4 === 0 ? 'beardDark' : 'beard'),
        'Temple curl',
        6
      );
    }
  }

  for (let line = 0; line < 3; line++) {
    const y = 0.247 + line * 0.0096;

    const points = [];
    for (let i = 0; i <= 10; i++) {
      const x = (i / 10 * 2 - 1) * (0.098 - line * 0.004);
      const yy = y +
        Math.sin(i * 0.74 + line) * 0.0011 +
        Math.pow(x / 0.1, 2) * 0.002;

      points.push(surfacePoint(x, yy, 0.00075));
    }

    detailLine(
      details,
      points,
      t => 0.00012 + Math.sin(t * Math.PI) * 0.00043,
      dark,
      'Forehead expression line'
    );
  }

  for (const side of [-1, 1]) {
    const points = [
      surfacePoint(side * 0.012, 0.219, 0.0007),
      surfacePoint(side * 0.014, 0.23, 0.001),
      surfacePoint(side * 0.012, 0.242, 0.0007),
      surfacePoint(side * 0.017, 0.252, 0.00035)
    ];

    detailLine(
      details,
      points,
      [0.0001, 0.00072, 0.00052, 0.0001],
      dark,
      'Brow furrow'
    );
  }

  mergeStatic(details, { disposeOriginals: true });
  return details;
}

function buildBrow(side, parent, materials, seed) {
  const rng = createRandom(seed);
  const root = group(side < 0 ? 'Left eyebrow' : 'Right eyebrow', parent);

  const base = new V3(side * 0.064, 0.224, 0.126);
  root.position.copy(base);
  root.userData.dynamic = true;

  function point(t, height = 0, lift = 0) {
    const x = side * lerp(0.021, 0.111, t);

    const y = 0.221 +
      Math.sin(t * Math.PI * 0.96) * 0.0108 -
      t * 0.0042 +
      height +
      (side > 0 ? 0.0015 : 0);

    const z = faceZ(x, y) + 0.0055 + lift;

    return [x - base.x, y - base.y, z - base.z];
  }

  // A clean notch through the outer third of one brow.
  const pieces = side > 0
    ? [[0, 0.61], [0.685, 1]]
    : [[0, 1]];

  for (const [a, b] of pieces) {
    const controls = [];

    for (let i = 0; i <= 8; i++) {
      controls.push(point(lerp(a, b, i / 8)));
    }

    const geo = sweep(controls, t => {
      const u = lerp(a, b, t);
      const taper = Math.pow(Math.sin(Math.PI * clamp(u, 0.015, 0.985)), 0.42);
      const cut = Math.min(1, 0.42 + Math.sin(t * Math.PI) * 3.5);

      return [
        0.0084 * taper * cut + 0.00035,
        0.0044 * taper * cut + 0.0002
      ];
    }, {
      normal: [0, 1, 0],
      segments: 24,
      sides: 10,
      name: 'Brow • groomed base'
    });

    mesh(geo, materials.get('brow'), root);
  }

  const fine = group('Eyebrow filaments', root);

  for (let i = 0; i < 61; i++) {
    const start = rng.range(0, 0.96);

    if (side > 0 && start > 0.588 && start < 0.692) continue;

    let end = Math.min(1.035, start + rng.range(0.07, 0.18));

    if (side > 0 && start < 0.61) end = Math.min(end, 0.606);
    if (end - start < 0.012) continue;

    const height = rng.range(-0.0044, 0.0054);
    const rise = rng.range(0.002, 0.008);
    const lift = rng.range(0.002, 0.0054);

    const points = [
      point(start, height, lift * 0.58),
      point(lerp(start, end, 0.39), height + rise * 0.69, lift),
      point(lerp(start, end, 0.78), height + rise, lift + 0.001),
      point(end, height + rise * 0.83, lift * 0.71)
    ];

    const r = rng.range(0.00032, 0.00077);

    detailLine(
      fine,
      points,
      [r * 0.78, r, r * 0.74, 0.000035],
      materials.get(rng.weighted([
        ['beardLight', 0.33],
        ['beard', 0.39],
        ['brow', 0.2],
        ['beardDark', 0.08]
      ])),
      'Silver eyebrow filament',
      5
    );
  }

  mergeStatic(fine, { disposeOriginals: true });

  return { root, fine, base, side };
}

function brimPoint(a, t, seedPhase = 0) {
  const cs = Math.cos(a);
  const sn = Math.sin(a);

  const outerX = 0.315 + 0.005 * Math.sin(a * 3 + seedPhase);
  const outerZ = 0.278 + 0.009 * Math.cos(a * 2 - 0.4);
  const rx = lerp(0.147, outerX, t);
  const rz = lerp(0.157, outerZ, t);

  const sides = Math.pow(Math.abs(cs), 3.3);
  const front = Math.max(0, sn);
  const back = Math.max(0, -sn);

  const curl = sides * (0.026 + (cs < 0 ? 0.007 : 0.002)) *
    Math.pow(t, 2.2);

  const dip = -front * 0.027 * Math.pow(t, 1.45);
  const rear = back * 0.009 * t;
  const droop = -0.009 * t;
  const waviness = (
    Math.sin(a * 3 + 0.3) * 0.0044 +
    Math.sin(a * 5 + seedPhase) * 0.0026
  ) * t * t;

  const irregular = -0.009 *
    Math.exp(-Math.pow((cs + 0.56) / 0.22, 2)) *
    front * Math.pow(t, 2);

  return new V3(
    rx * cs - 0.006 * t,
    0.002 + curl + dip + rear + droop + waviness + irregular,
    rz * sn + 0.011 * t
  );
}

function makeBrim(seedPhase) {
  const angular = 96;
  const radial = 13;
  const columns = angular + 1;

  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  const rowCount = radial + 1;
  const surfaceCount = columns * rowCount;

  for (let face = 0; face < 2; face++) {
    for (let j = 0; j <= radial; j++) {
      const t = j / radial;

      for (let i = 0; i <= angular; i++) {
        const u = i / angular;
        const a = u * TAU;
        const p = brimPoint(a, t, seedPhase);
        const thickness = lerp(0.0078, 0.0043, t);

        p.y += face === 0 ? thickness * 0.5 : -thickness * 0.5;

        positions.push(p.x, p.y, p.z);

        uvs.push(
          0.5 + p.x / 0.65,
          0.5 + p.z / 0.65
        );

        const wear = smooth(0.7, 1, t) * 0.14;
        const under = face === 0 ? 1 : 0.72;
        const shadow = 1 - (1 - smooth(0.02, 0.34, t)) * 0.14;

        colors.push(
          (0.96 + wear) * under * shadow,
          (0.93 + wear) * under * shadow,
          (0.91 + wear) * under * shadow
        );

        if (i < angular && j < radial) {
          const a0 = face * surfaceCount + j * columns + i;
          const b = a0 + 1;
          const c = a0 + columns;
          const d = c + 1;

          if (face === 0) indices.push(a0, b, c, b, d, c);
          else indices.push(a0, c, b, b, c, d);
        }
      }
    }
  }

  for (const row of [0, radial]) {
    for (let i = 0; i < angular; i++) {
      const a = row * columns + i;
      const b = a + 1;
      const c = a + surfaceCount;
      const d = b + surfaceCount;

      if (row === radial) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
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

  const normals = geometry.getAttribute('normal');
  const n = new V3();
  const b = new V3();

  for (let face = 0; face < 2; face++) {
    for (let j = 0; j <= radial; j++) {
      const a = face * surfaceCount + j * columns;
      const end = a + angular;

      n.fromBufferAttribute(normals, a);
      b.fromBufferAttribute(normals, end);
      n.add(b).normalize();

      normals.setXYZ(a, n.x, n.y, n.z);
      normals.setXYZ(end, n.x, n.y, n.z);
    }
  }

  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.name = 'Hollis • curled felt brim';
  return geometry;
}

function crownDeform(p, u, v, section) {
  const y = p.y;
  const high = smooth(0.063, 0.173, y);
  const rx = Math.max(0.01, section.rx);
  const rz = Math.max(0.01, section.rz);

  const x = (p.x - section.x) / rx;
  const z = (p.z - section.z) / rz;
  const front = Math.max(0, z);

  const pinch = Math.exp(-Math.pow((Math.abs(x) - 0.61) * 4.2, 2)) *
    front * high;

  const dent = gaussian(
    p.x, p.z,
    -0.038, 0.033,
    0.078, 0.118
  ) * smooth(0.107, 0.174, y);

  const asymmetric = 0.0027 *
    Math.sin(u * TAU * 3 + 0.8) * high;

  p.x -= Math.sign(x) * pinch * 0.013;
  p.z -= pinch * 0.019;
  p.y -= dent * 0.019;
  p.y += asymmetric;
  p.x -= high * 0.006;

  const sideDent = gaussian(
    p.x, p.z, -0.113, -0.016, 0.028, 0.074
  ) * smooth(0.05, 0.13, y);

  p.x += sideDent * 0.012;
}

export function buildHat(materials, seed = 0x41c16b) {
  const rng = createRandom(seed);
  const root = group('Hollis • Old Milepost');
  root.userData.dynamic = true;

  const phase = rng.angle();
  const ownedMaterials = [];

  const brimMaterial = materials.variant('felt', {
    label: 'Old Milepost • worn brim',
    vertexColors: true,
    side: THREE.DoubleSide
  });

  const crownMaterial = materials.variant('felt', {
    label: 'Old Milepost • dented crown',
    vertexColors: true
  });

  ownedMaterials.push(brimMaterial, crownMaterial);

  const brim = mesh(makeBrim(phase), brimMaterial, root);

  const profile = [
    [-0.004, 0.159, 0.169,  0.000, -0.002],
    [ 0.006, 0.166, 0.176,  0.000, -0.002],
    [ 0.019, 0.168, 0.177, -0.001, -0.003],
    [ 0.047, 0.164, 0.173, -0.001, -0.005],
    [ 0.084, 0.158, 0.166, -0.001, -0.008],
    [ 0.119, 0.153, 0.158, -0.001, -0.012],
    [ 0.146, 0.147, 0.151, -0.002, -0.015],
    [ 0.165, 0.141, 0.144, -0.003, -0.017],
    [ 0.177, 0.131, 0.135, -0.004, -0.018],
    [ 0.182, 0.117, 0.123, -0.005, -0.018],
    [ 0.178, 0.106, 0.114, -0.006, -0.019],
    [ 0.163, 0.096, 0.102, -0.006, -0.019],
    [ 0.155, 0.078, 0.086, -0.007, -0.019],
    [ 0.152, 0.052, 0.057, -0.008, -0.019],
    [ 0.151, 0.022, 0.026, -0.008, -0.019],
    [ 0.151, 0.000, 0.000, -0.008, -0.019]
  ];

  const crownGeo = loft(profile, {
    radialSegments: 64,
    subdivisions: 3,
    capStart: false,
    capEnd: false,
    name: 'Felt • pinched telescope crown',
    deform: crownDeform,
    uvScale: [2, 1]
  });

  colorVertices(crownGeo, (p, n, uv, i, color) => {
    const top = smooth(0.106, 0.185, p.y);
    const area = gaussian(p.x, p.z, -0.036, 0.061, 0.079, 0.064);
    const wear = 0.09 * top + 0.035 * area;
    const shade = smooth(0.059, 0.005, p.y) * 0.13;

    return color.setRGB(
      0.98 + wear - shade,
      0.96 + wear - shade,
      0.94 + wear * 0.75 - shade
    );
  });

  const crown = mesh(crownGeo, crownMaterial, root);

  const edgePoints = [];
  const stitchPoints = [];

  for (let i = 0; i < 80; i++) {
    const a = i / 80 * TAU;

    const p = brimPoint(a, 1, phase);
    edgePoints.push(p);

    const s = brimPoint(a, 0.951, phase);
    s.y += 0.0031;
    stitchPoints.push(s);
  }

  const binding = mesh(sweep(edgePoints, 0.00325, {
    closed: true,
    segments: 112,
    sides: 8,
    name: 'Rolled felt binding'
  }), materials.get('feltLight'), root);

  const detail = group('Hat • small handwork', root);

  seam(stitchPoints, {
    name: 'Brim • hand stitching',
    closed: true,
    radius: 0.00044,
    stitchLength: 0.0065,
    gap: 0.0034,
    radialSegments: 4,
    segments: 108
  }, materials.get('threadDark'), detail);

  const bandGeo = loft([
    [0.009, 0.1692, 0.1786,  0.000, -0.002],
    [0.013, 0.1704, 0.1798, -0.001, -0.002],
    [0.018, 0.1701, 0.1792, -0.001, -0.003],
    [0.044, 0.1662, 0.1751, -0.001, -0.005],
    [0.049, 0.1661, 0.1748, -0.001, -0.005],
    [0.052, 0.1645, 0.1733, -0.001, -0.005]
  ], {
    radialSegments: 64,
    subdivisions: 2,
    caps: false,
    name: 'Old Milepost • saddle leather band',
    uvScale: [3, 0.5],
    deform(p, u) {
      const a = u * TAU;
      p.y += Math.sin(a + 0.2) * 0.0022 +
        Math.sin(3 * a + 0.7) * 0.00075;
    }
  });

  const band = mesh(bandGeo, materials.get('leatherDark'), root);

  for (const upper of [false, true]) {
    const points = [];

    for (let i = 0; i < 64; i++) {
      const a = i / 64 * TAU;
      const rx = upper ? 0.1668 : 0.1711;
      const rz = upper ? 0.1756 : 0.1804;
      const y = upper ? 0.046 : 0.014;

      points.push([
        Math.cos(a) * rx - 0.001,
        y + Math.sin(a + 0.2) * 0.0022 +
          Math.sin(3 * a + 0.7) * 0.00075,
        Math.sin(a) * rz - (upper ? 0.005 : 0.002)
      ]);
    }

    seam(points, {
      closed: true,
      name: 'Band • saddle stitch',
      radius: 0.00055,
      stitchLength: 0.008,
      gap: 0.004,
      radialSegments: 4,
      segments: 80
    }, materials.get('thread'), detail);
  }

  // A surveyor's brass bench-mark pin, not a military badge.
  const pin = group('Surveyor’s bench mark', detail);
  pin.position.set(-0.109, 0.031, 0.132);
  pin.rotation.y = -0.72;
  pin.rotation.z = -0.09;

  const plate = shell([
    [-0.017, -0.009],
    [-0.017, 0.008],
    [-0.012, 0.012],
    [0.012, 0.012],
    [0.017, 0.008],
    [0.017, -0.009],
    [0.012, -0.012],
    [-0.012, -0.012]
  ], 0.0027, {
    bevel: 0.0007,
    rounded: 0.0014,
    bevelSegments: 2,
    name: 'Survey pin • brass plate'
  });

  mesh(plate, materials.get('brass'), pin);

  attach(pin, mesh(ellipticalRing(0.0072, 0.0072, 0.00074, {
    segments: 25, sides: 5
  }), materials.get('gold')), [0, 0, 0.0018]);

  for (const sign of [-1, 1]) {
    detailLine(pin, [
      [sign * 0.0108, -0.006, 0.0019],
      [0, 0.0054, 0.0019]
    ], 0.00065, materials.get('brassDark'), 'Survey pin • mark');
  }

  detailLine(pin, [
    [-0.009, -0.0015, 0.0021],
    [0.009, -0.0015, 0.0021]
  ], 0.00052, materials.get('gold'), 'Survey pin • datum');

  for (const side of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const a = side < 0 ? Math.PI - 0.1 + i * 0.23 : 0.1 - i * 0.23;

      const x = Math.cos(a) * 0.159 - 0.002;
      const z = Math.sin(a) * 0.167 - 0.008;

      const vent = attach(detail, mesh(
        ellipticalRing(0.0047, 0.0047, 0.00115, {
          segments: 19,
          sides: 5
        }),
        materials.get('brassDark')
      ), [x, 0.081, z]);

      vent.rotation.y = Math.PI / 2 - a;

      const hole = sculptMesh(
        detail,
        materials.get('feltDark'),
        'Hat • ventilation eyelet',
        [0.0041, 0.0041, 0.0011],
        [x, 0.081, z],
        { segments: 11, heightSegments: 7 }
      );

      hole.rotation.y = vent.rotation.y;
      hole.castShadow = false;
    }
  }

  const flyaways = group('Felt • loose nap', detail);

  for (let i = 0; i < 42; i++) {
    const a = rng.angle();
    const p = brimPoint(a, rng.range(0.91, 1), phase);

    detailLine(flyaways, [
      [p.x, p.y + 0.002, p.z],
      [p.x + rng.signed() * 0.0016, p.y + 0.0035, p.z + 0.0011],
      [p.x + rng.signed() * 0.0025, p.y + 0.005, p.z + 0.0018]
    ], [0.00023, 0.00015, 0.000025],
    materials.get(i % 3 ? 'felt' : 'feltLight'),
    'Loose felt fiber', 4);
  }

  mergeStatic(detail, { disposeOriginals: true });

  function setDetail(level) {
    detail.visible = level > 0;
  }

  function dispose() {
    disposeTree(root);
    for (const material of ownedMaterials) material.dispose();
  }

  return {
    root,
    brim,
    crown,
    binding,
    band,
    pin,
    detail,
    setDetail,
    dispose
  };
}

function makeBeardAnchors(face, jaw) {
  const root = markAnchor(face, 'Beard • attachment frame', [0, 0, 0]);

  const anchors = {
    root,
    parent: root,
    face,
    jaw,
    chin: markAnchor(root, 'Beard • chin', [0.002, 0.023, 0.138]),
    chinTip: markAnchor(root, 'Beard • underside', [0, 0.001, 0.109]),
    upperLip: markAnchor(root, 'Mustache • center', [-0.001, 0.09, 0.151]),
    mustache: markAnchor(root, 'Mustache • part', [-0.001, 0.094, 0.153]),
    leftCheek: markAnchor(root, 'Beard • left cheek', [-0.104, 0.122, 0.103]),
    rightCheek: markAnchor(root, 'Beard • right cheek', [0.104, 0.12, 0.102]),
    leftJaw: markAnchor(root, 'Beard • left jaw', [-0.1, 0.05, 0.09]),
    rightJaw: markAnchor(root, 'Beard • right jaw', [0.1, 0.05, 0.09]),
    leftSideburn: markAnchor(root, 'Beard • left temple', [-0.135, 0.189, 0.035]),
    rightSideburn: markAnchor(root, 'Beard • right temple', [0.135, 0.188, 0.035]),
    leftLip: markAnchor(root, 'Mustache • left wing', [-0.034, 0.083, 0.15]),
    rightLip: markAnchor(root, 'Mustache • right wing', [0.034, 0.083, 0.15])
  };

  anchors.left = anchors.leftCheek;
  anchors.right = anchors.rightCheek;
  anchors.center = anchors.chin;
  anchors.moustache = anchors.mustache;
  anchors.cheeks = [anchors.leftCheek, anchors.rightCheek];
  anchors.sideburns = [anchors.leftSideburn, anchors.rightSideburn];
  anchors.jawSides = [anchors.leftJaw, anchors.rightJaw];
  anchors.lipSides = [anchors.leftLip, anchors.rightLip];

  // Beard guides are expressed in this frame. The attachment frame is
  // identity-relative to the face so a guide can also sample the skin here.
  anchors.surfacePoint = surfacePoint;
  anchors.surfaceZ = faceZ;

  return anchors;
}

function blinkEnvelope(age, duration) {
  if (age < 0 || age >= duration) return 0;

  const t = age / duration;

  if (t < 0.31) return smooth(0, 0.31, t);
  if (t < 0.47) return 1;

  return 1 - smooth(0.47, 1, t);
}

function lookComponents(pose, root, gazeTarget, tempWorld, tempLocal) {
  const gaze = pose.gaze ?? pose.look ?? null;

  let x = pose.gazeX ?? gaze?.x ?? gaze?.[0] ?? 0;
  let y = pose.gazeY ?? gaze?.y ?? gaze?.[1] ?? 0;

  const worldTarget = pose.lookAt ?? pose.targetWorld ?? pose.worldGaze;

  if (worldTarget) {
    if (worldTarget.isObject3D) {
      worldTarget.getWorldPosition(tempWorld);
    } else if (worldTarget.isVector3) {
      tempWorld.copy(worldTarget);
    } else if (Array.isArray(worldTarget)) {
      tempWorld.fromArray(worldTarget);
    } else {
      tempWorld.set(
        worldTarget.x ?? 0,
        worldTarget.y ?? 0,
        worldTarget.z ?? 0
      );
    }

    tempLocal.copy(tempWorld);
    root.worldToLocal(tempLocal);
    gazeTarget.position.copy(tempLocal);

    const dx = tempLocal.x;
    const dy = tempLocal.y - EYE_Y;
    const dz = tempLocal.z - EYE_Z;

    const yaw = Math.atan2(dx, Math.max(0.075, dz));
    const pitch = Math.atan2(dy, Math.max(0.075, Math.hypot(dx, dz)));

    x = clamp(yaw / 0.89, -1, 1);
    y = clamp(pitch / 0.58, -1, 1);
  } else {
    gazeTarget.position.set(
      x * 1.7,
      EYE_Y + y * 0.99,
      EYE_Z + 2
    );
  }

  return {
    x: clamp(x, -1, 1),
    y: clamp(y, -1, 1)
  };
}

export function buildHead(materials, options = {}) {
  const seed = options.seed ?? 0x19740916;
  const rng = createRandom(seed);
  const blinkRng = rng.fork('blink');

  const root = group('Hollis Rusk • head rig');
  root.userData.dynamic = true;

  const face = group('Hollis Rusk • face', root);
  face.userData.dynamic = true;

  const staticSurface = group('Hollis • facial sculpture', face);
  const ownedMaterials = [];

  const skin = materials.variant('skin', {
    label: 'Hollis • hand-colored facial surface',
    vertexColors: true,
    roughness: 0.63,
    rim: 0.14
  });

  ownedMaterials.push(skin);

  const faceMesh = mesh(buildFacialSurface(
    options.profile ?? FACE_PROFILE,
    {
      radialSegments: options.radialSegments ?? 80,
      subdivisions: options.subdivisions ?? 4
    }
  ), skin, staticSurface);

  faceMesh.name = 'Hollis Rusk • high cheekbones';

  const nose = buildNose(staticSurface, materials, ownedMaterials);
  const ears = [
    buildEar(-1, staticSurface, materials),
    buildEar(1, staticSurface, materials)
  ];

  // The throat overlaps the shirt collar and the jaw without requiring
  // the torso to rotate whenever Hollis follows a moving target.
  const throatGeo = loft([
    [-0.107, 0.087, 0.075, 0, -0.025],
    [-0.087, 0.082, 0.072, 0, -0.023],
    [-0.052, 0.074, 0.068, 0, -0.017],
    [-0.014, 0.075, 0.074, 0, -0.009],
    [0.021, 0.082, 0.085, 0, 0.002],
    [0.061, 0.092, 0.092, 0, 0.004]
  ], {
    radialSegments: 32,
    subdivisions: 3,
    name: 'Hollis • neck',
    deform(p, u, v, section) {
      if (p.z <= section.z) return;
      p.z += gaussian(p.x, p.y, 0, -0.032, 0.018, 0.027) * 0.005;
    }
  });

  const throat = mesh(throatGeo, materials.get('skin'), staticSurface);

  const jaw = buildMouth(face, materials);

  const eyes = [
    createEyeRig(-1, materials),
    createEyeRig(1, materials)
  ];

  for (const eye of eyes) face.add(eye.root);

  eyes.left = eyes[0];
  eyes.right = eyes[1];

  const brows = [
    buildBrow(-1, face, materials, rng.fork('left eyebrow').seed),
    buildBrow(1, face, materials, rng.fork('right eyebrow').seed)
  ];

  const details = buildFaceDetails(
    face, materials, rng.fork('weather').seed
  );

  const hat = buildHat(materials, rng.fork('hat').seed);

  attach(face, hat.root, [-0.005, 0.286, -0.01], [
    -0.025, -0.038, -0.046
  ]);

  const neckAnchor = markAnchor(root, 'Hollis • neck pivot', [0, 0, 0]);
  const gazeTarget = markAnchor(root, 'Hollis • gaze target', [0, EYE_Y, 2]);
  const focusAnchor = markAnchor(face, 'Hollis • eye line', [0, 0.192, 0.128]);
  const noseAnchor = markAnchor(face, 'Hollis • nose tip', [-0.002, 0.124, 0.204]);

  const beardAnchors = makeBeardAnchors(face, jaw);

  const hatSpring = {
    value: 0,
    velocity: 0
  };

  const jawSpring = {
    value: 0,
    velocity: 0
  };

  const expression = {
    yaw: 0,
    pitch: 0,
    roll: 0,
    squint: 0,
    brow: 0,
    glanceX: 0,
    glanceY: 0,
    blink: 0,
    time: 0
  };

  const tempWorld = new V3();
  const tempLocal = new V3();

  let blinkStart = -10;
  let blinkDuration = 0.17;
  let nextBlink = blinkRng.range(1.8, 3.8);
  let secondBlink = false;
  let nextSaccade = 0.36;

  let saccadeX = 0;
  let saccadeY = 0;
  let windPrevious = 0;
  let currentDetail = 2;
  let disposed = false;

  function resetBlink(t) {
    blinkRng.reset();
    blinkStart = -10;
    blinkDuration = 0.17;
    nextBlink = t + blinkRng.range(1.8, 3.8);
    secondBlink = false;
    nextSaccade = t + 0.36;
    saccadeX = 0;
    saccadeY = 0;
  }

  function updateBlink(t, squint, explicit) {
    if (t >= nextBlink) {
      blinkStart = t;
      blinkDuration = blinkRng.range(0.14, 0.205) - squint * 0.027;

      if (!secondBlink && blinkRng.chance(0.12)) {
        secondBlink = true;
        nextBlink = t + blinkDuration + blinkRng.range(0.11, 0.19);
      } else {
        secondBlink = false;
        nextBlink = t + blinkRng.range(2.65, 5.75);
      }
    }

    const automatic = blinkEnvelope(t - blinkStart, blinkDuration);

    if (explicit != null) return saturate(explicit);
    return automatic;
  }

  function update(pose = {}, dt = 1 / 60) {
    if (disposed) return;

    if (typeof dt === 'object') {
      dt = dt.simulationDelta ?? dt.delta ?? dt.dt ?? 1 / 60;
    }

    dt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0, 0.125);

    const headPose = pose.head && typeof pose.head === 'object'
      ? pose.head : pose;

    const time = headPose.time ?? pose.time ??
      pose.simulationTime ?? expression.time + dt;

    if (time + 0.001 < expression.time || time - expression.time > 5) {
      resetBlink(time);
      hatSpring.value = 0;
      hatSpring.velocity = 0;
      jawSpring.value = 0;
      jawSpring.velocity = 0;
    }

    expression.time = time;

    const look = lookComponents(
      headPose, root, gazeTarget, tempWorld, tempLocal
    );

    const flight = Math.max(0,
      headPose.flight ?? pose.flight ?? pose.speed ?? 0
    );

    const windSource = headPose.wind ?? pose.wind ?? flight;
    const wind = clamp(typeof windSource === 'number'
      ? windSource
      : windSource.strength ?? windSource.speed ?? 0, 0, 2);

    const aiming = Boolean(
      headPose.aiming ??
      pose.aiming ??
      (pose.hero === 'aim' || pose.action === 'aim')
    );

    const unimpressed = headPose.unimpressed ??
      pose.unimpressed ??
      (pose.hero === 'squint' ? 1 : 0);

    const squintTarget = saturate(
      headPose.squint ??
      pose.squint ??
      (0.075 + wind * 0.18 + Number(unimpressed) * 0.49)
    );

    const browTarget = clamp(
      headPose.brow ??
      pose.brow ??
      (Number(unimpressed) * 0.25 - squintTarget * 0.23),
      -1, 1
    );

    const breath = Math.sin(time * 1.67 + 0.41);
    const thought = Math.sin(time * 0.61 + 1.3);

    const yaw = clamp(
      headPose.headYaw ?? headPose.yaw ??
      pose.headYaw ??
      (look.x * (aiming ? 0.43 : 0.31) + thought * 0.017),
      -0.78, 0.78
    );

    const pitch = clamp(
      headPose.headPitch ?? headPose.pitch ??
      pose.headPitch ??
      (-look.y * 0.29 + breath * 0.011 +
        Number(unimpressed) * 0.032 - wind * 0.018),
      -0.42, 0.39
    );

    const roll = clamp(
      headPose.headRoll ?? headPose.roll ??
      pose.headRoll ??
      (-look.x * 0.046 + Math.sin(time * 0.49) * 0.012),
      -0.29, 0.29
    );

    const snap = dt === 0 || Boolean(headPose.snap ?? pose.snap);
    const trackingRate = aiming ? 12.8 : 7.1;

    if (snap) {
      expression.yaw = yaw;
      expression.pitch = pitch;
      expression.roll = roll;
      expression.squint = squintTarget;
      expression.brow = browTarget;
    } else {
      expression.yaw = dampAngle(expression.yaw, yaw, trackingRate, dt);
      expression.pitch = dampAngle(expression.pitch, pitch, 9.6, dt);
      expression.roll = dampAngle(expression.roll, roll, 8.1, dt);
      expression.squint = damp(expression.squint, squintTarget, 13, dt);
      expression.brow = damp(expression.brow, browTarget, 10.2, dt);
    }

    face.rotation.order = 'YXZ';
    face.rotation.set(
      expression.pitch,
      expression.yaw,
      expression.roll,
      'YXZ'
    );

    const recoil = headPose.recoil ?? pose.recoil ?? 0;
    const flinch = headPose.flinch ?? pose.flinch ?? 0;

    face.position.set(
      0,
      breath * 0.0008 - flinch * 0.003,
      -recoil * 0.012 - flinch * 0.006
    );

    if (time >= nextSaccade) {
      saccadeX = blinkRng.range(-0.032, 0.032);
      saccadeY = blinkRng.range(-0.024, 0.024);
      nextSaccade = time + blinkRng.range(0.35, 1.38);
    }

    const gazeX = clamp(
      look.x * 1.13 - expression.yaw * 0.52 +
      saccadeX * (aiming ? 0.3 : 1), -1, 1
    );

    const gazeY = clamp(
      look.y * 1.05 + expression.pitch * 0.6 +
      saccadeY * (aiming ? 0.3 : 1), -1, 1
    );

    expression.glanceX = gazeX;
    expression.glanceY = gazeY;
    expression.blink = updateBlink(
      time,
      expression.squint,
      headPose.blink ?? pose.blink
    );

    for (let i = 0; i < eyes.length; i++) {
      const side = eyes[i].side;
      const asymmetry = side > 0 ? 0.055 : -0.025;

      const blinkOffset = side > 0
        ? blinkEnvelope(time - blinkStart - 0.006, blinkDuration)
        : expression.blink;

      const blink = headPose.blink != null || pose.blink != null
        ? expression.blink
        : Math.max(expression.blink * 0.92, blinkOffset);

      eyes[i].update({
        gazeX,
        gazeY,
        blink,
        squint: saturate(expression.squint + asymmetry),
        brow: expression.brow + (side > 0 ? 0.08 : -0.04),
        gazeRate: aiming ? 42 : 28
      }, snap ? 0 : dt);

      const eyebrow = brows[i];
      const raise = expression.brow +
        (side > 0 ? Number(unimpressed) * 0.33 : -0.035);

      eyebrow.root.position.copy(eyebrow.base);
      eyebrow.root.position.y += raise * 0.0066 -
        expression.squint * 0.0039 +
        Math.sin(time * 1.37 + i) * 0.00035;

      eyebrow.root.position.z += raise * 0.00083;

      eyebrow.root.rotation.z = side *
        (expression.squint * 0.059 - raise * 0.086);

      eyebrow.root.rotation.x = expression.squint * 0.028;
    }

    const jawTarget = clamp(
      headPose.jawOpen ?? pose.jawOpen ??
      (0.014 + breath * 0.007 + (pose.strum ?? 0) * 0.026),
      0, 1
    );

    if (snap) {
      jawSpring.value = jawTarget;
      jawSpring.velocity = 0;
    } else {
      spring(jawSpring, jawTarget, 5.8, 0.83, dt);
    }

    jaw.rotation.x = jawSpring.value * 0.22;
    jaw.position.y = 0.067 - jawSpring.value * 0.012;
    jaw.position.z = 0.119 - jawSpring.value * 0.002;

    const gust = (wind - windPrevious) * 0.051;
    windPrevious = wind;

    const hatTarget = wind * 0.029 +
      Math.sin(time * 7.8) * wind * 0.0028 +
      Math.sin(time * 11.3 + 0.8) * wind * 0.0014 +
      gust + recoil * 0.02;

    if (snap) {
      hatSpring.value = hatTarget;
      hatSpring.velocity = 0;
    } else {
      spring(hatSpring, hatTarget, 4.45, 0.64, dt);
    }

    hat.root.rotation.x = -0.025 - hatSpring.value;
    hat.root.rotation.y = -0.038 +
      Math.sin(time * 2.19) * wind * 0.0025;

    hat.root.rotation.z = -0.046 +
      expression.roll * 0.063 +
      Math.sin(time * 5.7) * wind * 0.0028;

    hat.root.position.y = 0.286 +
      Math.max(0, hatSpring.value) * 0.017;

    root.updateMatrixWorld(true);
  }

  function setDetail(level) {
    currentDetail = clamp(
      Math.round(typeof level === 'object' ? level.level ?? 2 : level),
      0, 2
    );

    details.visible = currentDetail > 0;

    for (const brow of brows) brow.fine.visible = currentDetail > 0;
    for (const eye of eyes) eye.setDetail(currentDetail);
    hat.setDetail(currentDetail);
  }

  function reset() {
    expression.yaw = 0;
    expression.pitch = 0;
    expression.roll = 0;
    expression.squint = 0;
    expression.brow = 0;
    expression.glanceX = 0;
    expression.glanceY = 0;
    expression.blink = 0;
    expression.time = 0;

    hatSpring.value = hatSpring.velocity = 0;
    jawSpring.value = jawSpring.velocity = 0;
    windPrevious = 0;

    resetBlink(0);

    update({
      time: 0,
      gazeX: 0.12,
      gazeY: -0.18,
      headYaw: 0.045,
      headPitch: 0.035,
      squint: 0.09,
      snap: true
    }, 0);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const eye of eyes) eye.dispose();
    hat.dispose();

    // External beard geometry is owned by buildBeard, not by this rig.
    beardAnchors.root.removeFromParent();

    disposeTree(root);

    for (const material of ownedMaterials) material.dispose();
  }

  setDetail(options.detail ?? options.quality?.level ?? 2);
  reset();

  return {
    root,
    face,
    faceMesh,
    hat,
    eyes,
    jaw,
    beardAnchors,
    neckAnchor,
    gazeTarget,
    focusAnchor,
    noseAnchor,
    nose,
    throat,
    ears,
    brows,
    expression,
    update,
    setDetail,
    reset,
    dispose,

    getFocusPoint(out = new V3()) {
      return focusAnchor.getWorldPosition(out);
    },

    getEyePosition(side, out = new V3()) {
      const eye = side < 0 ? eyes[0] : eyes[1];
      out.set(0, 0, EYE_RADIUS + EYE_CENTER_Z);
      return eye.root.localToWorld(out);
    },

    get detail() { return currentDetail; }
  };
}