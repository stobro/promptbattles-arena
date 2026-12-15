import * as THREE from 'three';

import {
  TAU, clamp, saturate, lerp, smooth, damp, spring, createRandom
} from '../core/math.js';

import {
  group, mesh, makeCurveFrames
} from '../render/forms.js';

// The beard lives in the identity attachment frame supplied by buildHead.
// All guides are expressed in meters relative to the neck pivot.
// The guide mesh is built once. Its animation, including the shadow pass,
// happens on the GPU, with just three damped guide coordinates on the CPU.

const V3 = THREE.Vector3;
const HAIR_INSTALLATIONS = new WeakMap();

function point(value) {
  if (value?.isVector3) return value.clone();
  if (Array.isArray(value)) return new V3().fromArray(value);
  return new V3(value?.x ?? 0, value?.y ?? 0, value?.z ?? 0);
}

function anchorPosition(anchor, fallback) {
  if (anchor?.position) return anchor.position.clone();
  if (anchor?.isVector3 || Array.isArray(anchor)) return point(anchor);
  return point(fallback);
}

function sampleRadius(radius, t) {
  if (typeof radius === 'function') return radius(t);
  if (typeof radius === 'number') return radius;
  if (!radius?.length) return 0.005;

  const f = saturate(t) * (radius.length - 1);
  const i = Math.floor(f);
  const j = Math.min(radius.length - 1, i + 1);
  return lerp(radius[i], radius[j], f - i);
}

function readColor(value) {
  if (value?.isColor) return value.clone();

  if (Array.isArray(value)) {
    return new THREE.Color().setRGB(
      value[0] ?? 1, value[1] ?? 1, value[2] ?? 1
    );
  }

  return new THREE.Color(value ?? 0xffffff);
}

function readWind(wind) {
  if (typeof wind === 'number') {
    return {
      strength: clamp(wind, 0, 2),
      x: -1,
      y: 0,
      z: 0,
      turbulence: 1
    };
  }

  const w = wind ?? {};
  const vector = w.direction ?? w;

  return {
    strength: clamp(
      w.strength ?? w.speed ?? w.amount ??
      (w.isVector3 ? w.length() : 0), 0, 2
    ),
    x: vector.x ?? vector[0] ?? -1,
    y: vector.y ?? vector[1] ?? 0,
    z: vector.z ?? vector[2] ?? 0,
    turbulence: clamp(w.turbulence ?? 1, 0, 2)
  };
}

function guidePoints(guide) {
  const control = guide.points ?? guide.controls ?? guide;

  if (!Array.isArray(control) || control.length < 2) {
    throw new RangeError('A beard lock requires at least two control points.');
  }

  return control.map(point);
}

function sampleGuide(guide, segments) {
  const controls = guidePoints(guide);

  if (controls.length === 2) {
    return Array.from({ length: segments + 1 }, (_, i) =>
      controls[0].clone().lerp(controls[1], i / segments)
    );
  }

  const curve = new THREE.CatmullRomCurve3(
    controls, false, 'centripetal'
  );

  curve.arcLengthDivisions = Math.max(32, segments * 3);
  return curve.getSpacedPoints(segments);
}

// Builds an indexed batch of independent tapered elliptical locks. The
// lockData attribute packs arc fraction, free length, wind phase and
// frequency. A second attribute holds stiffness, curl and optical detail.
export function createLockGeometry(guides, options = {}) {
  if (!Array.isArray(guides)) {
    throw new TypeError('createLockGeometry requires an array of guides.');
  }

  if (guides.length && (
    guides[0]?.isVector3 ||
    (Array.isArray(guides[0]) && typeof guides[0][0] === 'number')
  )) {
    guides = [{ points: guides }];
  }

  const positions = [];
  const normals = [];
  const colors = [];
  const uvs = [];
  const data = [];
  const properties = [];
  const indices = [];

  const rng = createRandom(options.seed ?? 0x204859);
  const radial = Math.max(3, Math.floor(
    options.sides ?? options.radialSegments ?? 7
  ));

  const p = new V3();
  const n = new V3();
  const axisA = new V3();
  const axisB = new V3();
  const tangent = new V3();

  let maxReach = 0;

  for (let g = 0; g < guides.length; g++) {
    const guide = guides[g];

    const segments = Math.max(2, Math.floor(
      guide.segments ?? options.segments ?? 13
    ));

    const sides = Math.max(3, Math.floor(guide.sides ?? radial));
    const stride = sides + 1;
    const start = positions.length / 3;
    const samples = sampleGuide(guide, segments);

    const frames = makeCurveFrames(samples, {
      normal: guide.normal ?? [1, 0, 0]
    });

    const reach = guide.reach ?? frames.length;
    const phase = guide.phase ?? rng.angle();
    const frequency = guide.frequency ?? rng.range(0.8, 1.35);
    const flexibility = guide.flexibility ?? 1;
    const curl = guide.curl ?? 0.08;
    const twist = guide.twist ?? rng.range(-0.57, 0.57);
    const aspect = guide.aspect ?? options.aspect ?? 0.68;
    const fine = guide.fine ?? options.fine ?? 0;
    const rootShade = guide.rootShade ?? 0.74;
    const tint = readColor(guide.color ?? options.color);

    maxReach = Math.max(maxReach, reach);

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const center = samples[i];

      const radius = Math.max(
        0.000012,
        sampleRadius(
          guide.radii ?? guide.radius ?? options.radius ??
          [0.004, 0.008, 0.006, 0.00008],
          t
        )
      );

      const roll = twist * t +
        curl * Math.sin(t * TAU * 1.4 + phase);

      tangent.copy(frames.tangents[i]);
      axisA.copy(frames.normals[i]).applyAxisAngle(tangent, roll);
      axisB.crossVectors(tangent, axisA).normalize();

      const shade = lerp(rootShade, 1, smooth(0, 0.47, t)) *
        (1 + 0.038 * Math.sin(t * TAU * 2.6 + phase));

      for (let j = 0; j <= sides; j++) {
        const u = j / sides;
        const a = u * TAU;
        const cs = Math.cos(a);
        const sn = Math.sin(a);

        const flute = 1 + 0.051 * Math.cos(3 * a + phase + t * 1.9);
        const rx = radius * flute;
        const ry = radius * aspect * flute;

        p.copy(center)
          .addScaledVector(axisA, rx * cs)
          .addScaledVector(axisB, ry * sn);

        n.copy(axisA).multiplyScalar(cs)
          .addScaledVector(axisB, sn / Math.max(0.1, aspect))
          .addScaledVector(tangent, 0.09 * t * t)
          .normalize();

        const fiberShade = 1 +
          0.048 * Math.sin(a * 3 + phase) +
          0.019 * Math.cos(a * 2 - t * 8);

        positions.push(p.x, p.y, p.z);
        normals.push(n.x, n.y, n.z);
        uvs.push(u, t * (guide.uvLength ?? 1.5));

        colors.push(
          tint.r * shade * fiberShade,
          tint.g * shade * fiberShade,
          tint.b * shade * fiberShade
        );

        data.push(t, reach, phase, frequency);
        properties.push(flexibility, curl, fine, guide.family ?? 0);

        if (i < segments && j < sides) {
          const a0 = start + i * stride + j;
          const b = a0 + 1;
          const c = a0 + stride;
          const d = c + 1;

          indices.push(a0, b, c, b, d, c);
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();

  geometry.setAttribute(
    'position', new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute(
    'normal', new THREE.Float32BufferAttribute(normals, 3)
  );
  geometry.setAttribute(
    'uv', new THREE.Float32BufferAttribute(uvs, 2)
  );
  geometry.setAttribute(
    'color', new THREE.Float32BufferAttribute(colors, 3)
  );
  geometry.setAttribute(
    'lockData', new THREE.Float32BufferAttribute(data, 4)
  );
  geometry.setAttribute(
    'lockProperties', new THREE.Float32BufferAttribute(properties, 4)
  );

  geometry.setIndex(indices);

  if (positions.length) {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const expansion = maxReach * 1.55 + 0.09;
    geometry.boundingBox.expandByScalar(expansion);
    geometry.boundingSphere.radius += expansion;
  } else {
    geometry.boundingBox = new THREE.Box3(
      new V3(-0.1, -0.1, -0.1),
      new V3(0.1, 0.1, 0.1)
    );
    geometry.boundingSphere = new THREE.Sphere(new V3(), 0.2);
  }

  geometry.name = options.name ?? 'Hollis • flowing beard';
  geometry.userData.lockCount = guides.length;
  geometry.userData.maxReach = maxReach;
  return geometry;
}

const HAIR_VERTEX = `
  attribute vec4 lockData;
  attribute vec4 lockProperties;

  uniform float uBeardTime;
  uniform float uBeardWind;
  uniform float uBeardTurbulence;
  uniform vec3 uBeardBend;
  uniform vec3 uBeardLag;
  uniform float uBeardBreath;

  vec3 beardOffset(float s, vec4 guide, vec4 properties) {
    float freeLength = guide.y;
    float phase = guide.z;
    float frequency = guide.w;

    float flexibility = properties.x;
    float curl = properties.y;
    float fine = properties.z;

    float t = clamp(s, 0.0, 1.0);
    float bend = t * t * (1.61 - 0.61 * t);
    float tip = t * t * t;
    float time = uBeardTime;
    float wind = uBeardWind;

    float wave =
      sin(time * (3.5 + wind * 5.7) * frequency
          - t * 5.2 + phase) * 0.67 +
      sin(time * (5.3 + wind * 7.6)
          - t * 9.1 + phase * 1.73) * 0.33;

    float crossWave =
      cos(time * (3.3 + wind * 4.2) * frequency
          - t * 6.7 + phase * 0.71);

    float strength = freeLength * flexibility;
    float flutter =
      (0.009 + wind * 0.040) *
      (0.8 + fine * 0.48 + curl * 0.34) *
      uBeardTurbulence;

    vec3 d = uBeardBend * (bend * strength);

    d += uBeardLag * (strength * tip);

    d.x += strength * flutter * wave * bend;
    d.y += strength * flutter * crossWave * tip;

    d.z += strength * flutter *
      (wave * 0.54 + crossWave * 0.57) * bend;

    d.x += uBeardBreath * 0.0024 * bend * flexibility;
    d.z += uBeardBreath * 0.0030 * bend * flexibility;

    return d;
  }
`;

function normalizeUniforms(uniforms = {}) {
  function uniform(value, fallback) {
    if (value && typeof value === 'object' && 'value' in value) {
      return value;
    }
    return { value: value ?? fallback };
  }

  return {
    uBeardTime: uniform(uniforms.uBeardTime ?? uniforms.time, 0),
    uBeardWind: uniform(uniforms.uBeardWind ?? uniforms.wind, 0),
    uBeardTurbulence: uniform(
      uniforms.uBeardTurbulence ?? uniforms.turbulence, 1
    ),
    uBeardBend: uniform(
      uniforms.uBeardBend ?? uniforms.bend, new V3()
    ),
    uBeardLag: uniform(
      uniforms.uBeardLag ?? uniforms.lag, new V3()
    ),
    uBeardBreath: uniform(
      uniforms.uBeardBreath ?? uniforms.breath, 0
    )
  };
}

// Preserve the material library's rim-light patch. The identical position
// function is installed on the depth material so the shadow follows the beard.
export function installHairMotion(material, uniforms = {}) {
  if (!material?.isMaterial) {
    throw new TypeError('installHairMotion requires a Three.js material.');
  }

  if (HAIR_INSTALLATIONS.has(material)) return material;

  const values = normalizeUniforms(uniforms);
  const previous = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();

  material.onBeforeCompile = function(shader, renderer) {
    previous.call(this, shader, renderer);

    Object.assign(shader.uniforms, values);

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>\n${HAIR_VERTEX}`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
        #include <begin_vertex>
        transformed += beardOffset(lockData.x, lockData, lockProperties);
      `
    );

    if (!material.isMeshDepthMaterial &&
      !material.isMeshDistanceMaterial) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `
          #include <beginnormal_vertex>

          float hairS = lockData.x;
          float hairDS = 0.018;
          vec3 hairSlope = (
            beardOffset(hairS + hairDS, lockData, lockProperties) -
            beardOffset(hairS - hairDS, lockData, lockProperties)
          ) / max(0.0001, lockData.y * 2.0 * hairDS);

          vec3 hairAxis = normalize(
            vec3(hairSlope.x, -1.0 + hairSlope.y, hairSlope.z)
          );

          vec3 hairN = objectNormal -
            hairAxis * dot(objectNormal, hairAxis);

          objectNormal = normalize(
            mix(objectNormal, hairN, 0.65 * lockData.x)
          );
        `
      );
    }
  };

  material.customProgramCacheKey = () =>
    `${baseKey}|hollis-beard-motion-v5`;

  HAIR_INSTALLATIONS.set(material, values);
  material.needsUpdate = true;
  return material;
}

// Dimensionless displacement coefficients. Multiplication by each lock's
// free length is deferred to the vertex shader.
export function sampleBeardGuides(pose = {}, wind = 0, time = 0) {
  const w = readWind(wind);
  const speed = w.strength;
  const normalized = saturate(speed / 1.5);
  const bendAngle = smooth(0, 1.45, speed) * 1.21;
  const yaw = pose.headYaw ?? pose.head?.yaw ?? 0;

  const side = w.x > 0 ? 1 : -1;
  const bank = clamp(pose.bank ?? 0, -0.65, 0.65);
  const lift = clamp(pose.velocityY ?? pose.vy ?? 0, -7, 7);
  const recoil = clamp(pose.recoil ?? 0, 0, 1);
  const breath = Math.sin(time * 1.67 + 0.41);

  const idle = Math.sin(time * 1.41) * 0.011 +
    Math.sin(time * 2.19 + 0.7) * 0.004;

  const horizontal = Math.sin(bendAngle);
  const vertical = 1 - Math.cos(bendAngle);

  const x = side * horizontal * 1.04 +
    idle * (1 - normalized * 0.5) -
    bank * 0.16 - recoil * 0.065;

  const y = vertical * 0.81 +
    w.y * normalized * 0.16 -
    lift * 0.0085 +
    Math.sin(time * 2.3 + 1) * 0.008;

  const z = w.z * normalized * 0.18 -
    Math.sin(yaw) * horizontal * 0.14 +
    normalized * 0.055 +
    breath * 0.008;

  return {
    x,
    y,
    z,
    strength: speed,
    turbulence: w.turbulence,
    breath,
    angle: bendAngle,
    flutter: normalized * w.turbulence,
    bend: new V3(x, y, z)
  };
}

function facePoint(anchors, x, y, lift = 0) {
  if (typeof anchors.surfacePoint === 'function') {
    return point(anchors.surfacePoint(x, y, lift));
  }

  const z = 0.148 * Math.sqrt(Math.max(0, 1 - (x / 0.149) ** 2));
  return new V3(x, y, z + lift);
}

function hairTint(rng, layer) {
  const value = rng();

  if (layer === 'shadow') {
    return value < 0.48
      ? [0.66, 0.70, 0.77]
      : [0.78, 0.79, 0.81];
  }

  if (value < 0.09) return [0.73, 0.76, 0.82];
  if (value < 0.25) return [0.91, 0.86, 0.78];
  if (value < 0.72) return [1, 0.99, 0.98];

  return [1.08, 1.07, 1.04];
}

function displacedPoints(source, offset, rng, amplitude, curl = 0) {
  return source.map((p, i) => {
    const t = i / Math.max(1, source.length - 1);
    const f = Math.sin(t * Math.PI);
    const j = amplitude * (0.35 + t * 0.65);

    return point(p).add(new V3(
      offset.x + rng.signed() * j + Math.sin(t * TAU * 1.4) * curl * f,
      offset.y + rng.signed() * j * 0.68,
      offset.z + rng.signed() * j + Math.cos(t * TAU) * curl * f
    ));
  });
}

function buildGuides(anchors, seed) {
  const rng = createRandom(seed);
  const body = [];
  const locks = [];
  const fibers = [];
  const whiskers = [];
  const mustache = [];
  const sideburns = [];

  const chin = anchorPosition(anchors.chin, [0.002, 0.023, 0.138]);
  const upperLip = anchorPosition(
    anchors.mustache ?? anchors.upperLip,
    [-0.001, 0.094, 0.153]
  );

  // Dense overlapping inner locks make a continuous silhouette even when
  // all individual filaments are disabled by the low-detail profile.
  for (let i = 0; i < 28; i++) {
    const s = i / 27 * 2 - 1;
    const ax = Math.abs(s);
    const sign = s < 0 ? -1 : 1;
    const x = s * 0.118;
    const y = 0.027 + ax * ax * 0.07;
    const root = facePoint(anchors, x, y, -0.005);
    const length = 0.345 - Math.pow(ax, 1.65) * 0.075 +
      rng.range(-0.016, 0.007);

    const spread = x * 1.29;
    const centerZ = 0.192 - ax * ax * 0.076;

    const points = [
      root,
      new V3(x * 1.05, y - 0.037, root.z + 0.025),
      new V3(spread, -0.037 + ax * 0.026, centerZ - 0.009),
      new V3(spread * 1.07, -0.119, centerZ + 0.022),
      new V3(spread * 0.95, -length * 0.66, centerZ + 0.048),
      new V3(spread * 0.79, -length * 0.88, centerZ + 0.07),
      new V3(
        spread * 0.57 + sign * rng.range(-0.01, 0.01),
        -length,
        centerZ + 0.077
      )
    ];

    const width = rng.range(0.021, 0.032);

    body.push({
      points,
      radii: [
        width * 0.52, width, width * 1.13,
        width * 1.22, width, width * 0.68, 0.0004
      ],
      aspect: 0.87,
      segments: 15,
      sides: 9,
      flexibility: 0.88 + rng.range(-0.045, 0.045),
      reach: length + 0.03,
      phase: rng.angle(),
      frequency: rng.range(0.8, 1.1),
      color: hairTint(rng, 'shadow'),
      rootShade: 0.7,
      twist: rng.range(-0.38, 0.38),
      curl: 0.06,
      family: 0
    });
  }

  // The visible outer layer fans out from the cheeks, then gathers into
  // broad weathered corkscrews below the chin.
  for (let i = 0; i < 76; i++) {
    const s = clamp(
      ((i + rng.range(-0.28, 0.28)) / 75) * 2 - 1,
      -1, 1
    );

    const ax = Math.abs(s);
    const sign = s < 0 ? -1 : 1;
    const x = s * 0.121;
    const rootY = 0.036 + ax ** 1.65 * 0.087 +
      rng.range(-0.009, 0.007);

    const root = facePoint(anchors, x, rootY, 0.001);
    const spread = s * (0.165 + rng.range(-0.009, 0.012));
    const phase = rng.angle();
    const curl = rng.range(0.005, 0.015);

    const length = 0.322 +
      (1 - ax ** 1.6) * 0.049 +
      rng.range(-0.043, 0.022);

    const z = 0.242 - ax * ax * 0.091 +
      rng.range(-0.012, 0.012);

    const tipX = spread * rng.range(0.51, 0.81) +
      rng.signed() * 0.013;

    const points = [
      root,
      new V3(
        x * 1.08 + sign * 0.004,
        rootY - 0.031,
        root.z + 0.021
      ),
      new V3(
        spread * 0.89,
        0.001 + ax * 0.029,
        z - 0.052
      ),
      new V3(
        spread * 1.03 + Math.sin(phase) * curl,
        -0.066,
        z - 0.017 + Math.cos(phase) * curl
      ),
      new V3(
        spread * 1.04 + Math.cos(phase) * curl,
        -0.147,
        z + 0.02 + Math.sin(phase) * curl
      ),
      new V3(
        spread * 0.94 - Math.sin(phase) * curl,
        -length * 0.68,
        z + 0.041
      ),
      new V3(
        tipX + Math.cos(phase) * curl * 1.25,
        -length * 0.89,
        z + 0.047 + Math.sin(phase) * 0.012
      ),
      new V3(
        tipX + sign * rng.range(-0.009, 0.009),
        -length,
        z + 0.059 + rng.range(-0.012, 0.009)
      )
    ];

    const width = rng.range(0.0083, 0.0157);
    const guide = {
      points,
      radii: [
        0.0028, width * 0.9, width,
        width * 1.08, width * 0.92,
        width * 0.79, width * 0.48, 0.00004
      ],
      aspect: rng.range(0.59, 0.86),
      phase,
      frequency: rng.range(0.87, 1.25),
      flexibility: rng.range(0.92, 1.065),
      reach: length + 0.037,
      color: hairTint(rng),
      rootShade: rng.range(0.76, 0.89),
      twist: rng.range(-0.87, 0.87),
      curl: rng.range(0.07, 0.25),
      family: 1,
      segments: 16
    };

    locks.push(guide);

    const count = rng.int(2, 4);

    for (let j = 0; j < count; j++) {
      const radius = rng.range(0.00046, 0.0016);

      const offset = new V3(
        rng.signed() * width * 0.78,
        rng.signed() * 0.0023,
        rng.range(0.001, width * 0.87)
      );

      const filaments = displacedPoints(
        points, offset, rng,
        rng.range(0.0012, 0.0042),
        rng.range(0.001, 0.0048)
      );

      fibers.push({
        points: filaments,
        radii: [
          radius * 0.48, radius, radius * 0.93,
          radius * 0.82, radius * 0.67,
          radius * 0.45, 0.000015
        ],
        aspect: rng.range(0.65, 0.98),
        phase: phase + rng.range(-0.36, 0.36),
        frequency: guide.frequency + rng.range(-0.037, 0.037),
        flexibility: guide.flexibility + rng.range(-0.025, 0.046),
        reach: guide.reach,
        color: hairTint(rng),
        rootShade: 0.87,
        twist: guide.twist,
        curl: 0.22,
        fine: 1,
        family: 2,
        segments: 14,
        sides: 4
      });
    }
  }

  for (const side of [-1, 1]) {
    const temple = anchorPosition(
      side < 0 ? anchors.leftSideburn : anchors.rightSideburn,
      [side * 0.135, 0.188, 0.035]
    );

    for (let i = 0; i < 21; i++) {
      const f = i / 20;
      const r = rng.range(0.004, 0.009);
      const phase = rng.angle();

      const root = temple.clone().add(new V3(
        side * rng.range(-0.009, 0.006),
        rng.range(-0.024, 0.022),
        f * 0.044 - 0.015
      ));

      const length = rng.range(0.129, 0.21);

      sideburns.push({
        points: [
          root,
          [side * 0.145, 0.158, root.z + 0.012],
          [side * 0.151, 0.118, 0.074 + f * 0.025],
          [side * (0.152 + Math.sin(phase) * 0.008), 0.08, 0.099],
          [side * 0.15, root.y - length * 0.84, 0.119],
          [side * 0.143, root.y - length, 0.135]
        ],
        radii: [r * 0.4, r, r * 0.88, r, r * 0.68, 0.00005],
        color: hairTint(rng),
        aspect: 0.75,
        flexibility: 0.34,
        reach: length * 0.77,
        phase,
        frequency: rng.range(0.8, 1.15),
        family: 3,
        segments: 11,
        sides: 6
      });
    }

    // Each mustache wing has its own direction of growth, from the
    // philtrum out and down around the corner of the smile.
    for (let i = 0; i < 27; i++) {
      const f = i / 26;
      const phase = rng.angle();
      const rootX = side * (0.002 + f * 0.033);
      const y = upperLip.y + rng.range(-0.006, 0.004) - f * 0.004;

      const z = 0.16 + rng.range(-0.002, 0.005);
      const wing = 0.08 + f * 0.036 + rng.range(-0.005, 0.006);
      const drop = f * 0.044 + rng.range(-0.003, 0.009);

      const points = [
        [rootX, y, z],
        [side * (0.016 + f * 0.026), y - 0.002, z + 0.018],
        [side * (0.039 + f * 0.023), 0.085 - f * 0.012, 0.187],
        [side * (0.062 + f * 0.019), 0.076 - drop * 0.4, 0.182],
        [side * (wing - 0.008), 0.061 - drop, 0.171],
        [side * wing, 0.054 - drop, 0.164],
        [
          side * (wing + rng.range(-0.003, 0.008)),
          0.058 - drop - f * 0.012,
          0.158
        ]
      ].map(point);

      const r = rng.range(0.0031, 0.0067);

      mustache.push({
        points,
        radii: [r * 0.35, r, r * 1.12, r, r * 0.76, r * 0.47, 0.00006],
        color: hairTint(rng),
        aspect: 0.7,
        flexibility: 0.27 + f * 0.16,
        reach: 0.117 + f * 0.03,
        phase,
        frequency: rng.range(0.8, 1.1),
        rootShade: 0.82,
        normal: [0, 1, 0],
        twist: side * 0.58,
        family: 4,
        segments: 13,
        sides: 7
      });

      for (let j = 0; j < 2; j++) {
        const offset = new V3(
          rng.signed() * 0.002,
          rng.signed() * 0.003,
          rng.range(0.003, 0.006)
        );

        whiskers.push({
          points: displacedPoints(points, offset, rng, 0.0015, 0.001),
          radii: [0.00038, 0.0008, 0.0007, 0.00048, 0.000015],
          normal: [0, 1, 0],
          color: hairTint(rng),
          flexibility: 0.37 + f * 0.15,
          reach: 0.115,
          phase: phase + rng.range(-0.2, 0.2),
          frequency: 1,
          fine: 1,
          family: 4,
          segments: 11,
          sides: 4
        });
      }
    }
  }

  // The small tuft directly under the lip breaks the otherwise uniform
  // transition between the mustache, chin and longer beard.
  for (let i = 0; i < 18; i++) {
    const s = i / 17 * 2 - 1;
    const r = rng.range(0.0028, 0.0056);

    locks.push({
      points: [
        [s * 0.026, 0.052 + rng.signed() * 0.004, chin.z + 0.013],
        [s * 0.032, 0.041, 0.171],
        [s * 0.037, 0.019, 0.178],
        [s * 0.042, -0.009, 0.19],
        [s * 0.039, -0.035, 0.2]
      ],
      radii: [r * 0.42, r, r * 0.87, r * 0.6, 0.00005],
      color: hairTint(rng),
      reach: 0.096,
      flexibility: 0.52,
      phase: rng.angle(),
      segments: 9,
      sides: 6
    });
  }

  return { body, locks, fibers, whiskers, mustache, sideburns };
}

export function buildBeard(anchors = {}, materials, seed = 0x812673) {
  if (!materials?.get) {
    throw new TypeError('buildBeard requires the material library.');
  }

  const root = group('Hollis • the winter beard');
  root.userData.dynamic = true;

  const parent = anchors.root ?? anchors.parent ??
    (anchors.isObject3D ? anchors : null);

  if (parent) parent.add(root);

  const guides = buildGuides(anchors, seed);
  const uniforms = normalizeUniforms();

  const bodyMaterial = materials.variant('beard', {
    label: 'Hollis • undercoat',
    vertexColors: true,
    roughness: 0.77,
    rim: 0.22
  });

  const lockMaterial = materials.variant('beard', {
    label: 'Hollis • flowing locks',
    vertexColors: true,
    roughness: 0.68,
    rim: 0.29,
    rimPower: 2.6
  });

  const fineMaterial = materials.variant('beardLight', {
    label: 'Hollis • fine silver fibers',
    vertexColors: true,
    roughness: 0.61,
    rim: 0.32,
    rimPower: 2.4
  });

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide
  });

  const ownedMaterials = [
    bodyMaterial, lockMaterial, fineMaterial, depthMaterial
  ];

  for (const material of ownedMaterials) {
    installHairMotion(material, uniforms);
  }

  const pieces = {};

  function batch(key, list, material, sides, castShadow) {
    const geometry = createLockGeometry(list, {
      seed,
      sides,
      name: `Hollis • ${key}`
    });

    const object = mesh(geometry, material, root);
    object.castShadow = castShadow;
    object.receiveShadow = true;
    object.customDepthMaterial = depthMaterial;
    object.userData.dynamic = true;
    object.userData.lockCount = list.length;
    pieces[key] = object;

    return object;
  }

  batch('undercoat', guides.body, bodyMaterial, 9, true);
  batch('locks', guides.locks, lockMaterial, 7, true);
  batch('sideburns', guides.sideburns, lockMaterial, 6, true);
  batch('mustache', guides.mustache, lockMaterial, 7, true);

  const split = Math.ceil(guides.fibers.length * 0.48);

  batch('silver', guides.fibers.slice(0, split), fineMaterial, 4, false);
  batch('flyaways', guides.fibers.slice(split), fineMaterial, 4, false);
  batch('whiskers', guides.whiskers, fineMaterial, 4, false);

  const bendX = { value: 0, velocity: 0 };
  const bendY = { value: 0, velocity: 0 };
  const bendZ = { value: 0, velocity: 0 };

  const guideTip = group('Hollis • beard tip guide', root);
  guideTip.userData.anchor = true;

  const lastBend = new V3();
  const lag = new V3();
  const previousWind = new V3();

  let time = 0;
  let windLevel = 0;
  let detail = 2;
  let disposed = false;
  let initialized = false;

  function reset() {
    for (const axis of [bendX, bendY, bendZ]) {
      axis.value = 0;
      axis.velocity = 0;
    }

    time = 0;
    windLevel = 0;
    initialized = false;

    lastBend.set(0, 0, 0);
    lag.set(0, 0, 0);
    previousWind.set(0, 0, 0);

    uniforms.uBeardTime.value = 0;
    uniforms.uBeardWind.value = 0;
    uniforms.uBeardTurbulence.value = 1;
    uniforms.uBeardBend.value.set(0, 0, 0);
    uniforms.uBeardLag.value.set(0, 0, 0);
    uniforms.uBeardBreath.value = 0;

    guideTip.position.set(0, -0.346, 0.273);
  }

  function update(pose = {}, wind = pose.wind ?? pose.flight ?? 0, dt = 1 / 60) {
    if (disposed) return;

    if (typeof dt === 'object') {
      dt = dt.simulationDelta ?? dt.delta ?? dt.dt ?? 1 / 60;
    }

    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.125);

    const nextTime = pose.time ?? pose.simulationTime ?? time + dt;

    if (nextTime < time - 0.001) reset();
    time = nextTime;

    const target = sampleBeardGuides(pose, wind, time);
    const snap = !initialized || pose.snap || dt === 0;

    if (snap) {
      bendX.value = target.x;
      bendY.value = target.y;
      bendZ.value = target.z;

      bendX.velocity = 0;
      bendY.velocity = 0;
      bendZ.velocity = 0;

      windLevel = target.strength;
      lag.set(0, 0, 0);
      previousWind.set(target.x, target.y, target.z);
      initialized = true;
    } else {
      spring(bendX, target.x, 2.58, 0.61, dt);
      spring(bendY, target.y, 2.08, 0.64, dt);
      spring(bendZ, target.z, 2.84, 0.68, dt);

      windLevel = damp(windLevel, target.strength, 9.7, dt);

      const dx = target.x - previousWind.x;
      const dy = target.y - previousWind.y;
      const dz = target.z - previousWind.z;

      lag.x = damp(lag.x - dx * 0.26, -bendX.velocity * 0.018, 7.3, dt);
      lag.y = damp(lag.y - dy * 0.23, -bendY.velocity * 0.014, 6.3, dt);
      lag.z = damp(lag.z - dz * 0.24, -bendZ.velocity * 0.021, 7.7, dt);

      lag.clampLength(0, 0.24);
      previousWind.set(target.x, target.y, target.z);
    }

    lastBend.set(bendX.value, bendY.value, bendZ.value);

    uniforms.uBeardTime.value = time;
    uniforms.uBeardWind.value = windLevel;
    uniforms.uBeardTurbulence.value = target.turbulence;
    uniforms.uBeardBend.value.copy(lastBend);
    uniforms.uBeardLag.value.copy(lag);
    uniforms.uBeardBreath.value = target.breath;

    guideTip.position.set(
      0.003 + (lastBend.x + lag.x) * 0.365,
      -0.346 + (lastBend.y + lag.y) * 0.365,
      0.273 + (lastBend.z + lag.z) * 0.365
    );
  }

  function setDetail(level) {
    detail = clamp(
      Math.round(typeof level === 'object' ? level.level ?? 2 : level),
      0, 2
    );

    pieces.silver.visible = detail >= 1;
    pieces.flyaways.visible = detail >= 2;
    pieces.whiskers.visible = detail >= 1;

    pieces.sideburns.castShadow = detail >= 1;
    pieces.mustache.castShadow = detail >= 1;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const object of Object.values(pieces)) {
      object.geometry.dispose();
    }

    for (const material of ownedMaterials) {
      HAIR_INSTALLATIONS.delete(material);
      material.dispose();
    }

    root.removeFromParent();
  }

  reset();
  setDetail(2);

  return {
    root,
    pieces,
    guides,
    uniforms,
    guideTip,
    update,
    setDetail,
    reset,
    dispose,

    get wind() { return windLevel; },
    get detail() { return detail; },
    get bend() { return lastBend; },

    getTipPosition(out = new V3()) {
      return guideTip.getWorldPosition(out);
    }
  };
}