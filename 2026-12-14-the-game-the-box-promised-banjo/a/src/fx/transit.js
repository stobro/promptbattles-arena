import * as THREE from 'three';

import {
  TAU, clamp, saturate, lerp, smooth, smoother, damp
} from '../core/math.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;

const STRANDS = 5;
const SEGMENTS = 29;

const WAKE_VERTEX = `
  attribute float aAcross;
  attribute float aAlong;
  attribute float aString;

  uniform float uTime;
  uniform float uWidth;
  uniform float uIntensity;
  uniform vec3 uRight;
  uniform vec3 uUp;

  varying vec3 vTrail;
  varying float vEnergy;

  void main() {
    vec3 p = position;

    float phase = aString * 1.717;
    float t = aAlong;

    float wave =
      sin(t * 13.0 - uTime * 7.1 + phase) * 0.041 +
      sin(t * 23.0 - uTime * 11.7 + phase) * 0.017;

    p += uUp * wave * t;

    p += uUp * aAcross * uWidth *
      (0.43 + t * 0.87);

    p += uRight * sin(t * 7.0 + phase) *
      t * 0.013;

    vTrail = vec3(t, aAcross, aString);

    vEnergy = uIntensity;

    gl_Position = projectionMatrix * modelViewMatrix *
      vec4(p, 1.0);
  }
`;

const WAKE_FRAGMENT = `
  uniform float uTime;
  uniform vec3 uGold;
  uniform vec3 uBlue;

  varying vec3 vTrail;
  varying float vEnergy;

  void main() {
    float t = vTrail.x;
    float distanceToCore = abs(vTrail.y);
    float strand = vTrail.z;

    float envelope =
      smoothstep(0.0, 0.037, t) *
      (1.0 - smoothstep(0.19, 1.0, t));

    float core = exp(-distanceToCore * 13.7);
    float sheath = exp(-distanceToCore * 3.71);

    float packet = pow(
      max(0.0, cos(t * 21.0 - uTime * 13.0 + strand)),
      17.0
    );

    float gold = 1.0 - step(0.5, mod(strand, 2.0));

    vec3 tint = mix(uBlue, uGold, gold);

    tint = mix(
      tint,
      vec3(1.0, 0.97, 0.84),
      core * 0.47
    );

    float energy = envelope * vEnergy *
      (core * 1.43 + sheath * 0.47 + packet * sheath * 0.73);

    if (energy < 0.005) discard;

    gl_FragColor = vec4(tint * energy, 1.0);
  }
`;

const EXHAUST_VERTEX = `
  varying vec2 vUv;

  void main() {
    vUv = uv;

    gl_Position = projectionMatrix *
      modelViewMatrix * vec4(position, 1.0);
  }
`;

const EXHAUST_FRAGMENT = `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    float x = vUv.x;
    float y = (vUv.y - 0.5) * 2.0;

    float width = 0.071 + (1.0 - x) * 0.17;

    float wave =
      sin(x * 37.0 - uTime * 17.3) * 0.017 +
      sin(x * 71.0 - uTime * 31.1) * 0.009;

    float d = abs(y - wave) / width;

    float core = exp(-d * d * 3.1);
    float plume = exp(-d * d * 0.73);

    float falloff =
      smoothstep(0.0, 0.87, x) *
      (1.0 - smoothstep(0.97, 1.0, x));

    float ripple =
      0.87 + 0.13 * sin(x * 93.0 - uTime * 39.1);

    vec3 color = mix(
      vec3(1.0, 0.27, 0.053),
      vec3(1.0, 0.87, 0.47),
      x
    );

    color += vec3(0.73, 0.83, 1.0) * core;

    float brightness = falloff * ripple *
      (core * 2.13 + plume * 0.91);

    brightness += exp(
      -length(vec2((x - 0.91) * 4.1, y)) * 5.31
    ) * 0.87;

    if (brightness < 0.003) discard;

    gl_FragColor = vec4(
      color * brightness,
      uOpacity
    );
  }
`;

function luminousMaterial(name, vertexShader, fragmentShader, uniforms) {
  const material = new THREE.ShaderMaterial({
    name,
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false
  });

  material.forceSinglePass = true;

  return material;
}

function buildWake() {
  const geometry = new THREE.BufferGeometry();

  const vertexCount = STRANDS * (SEGMENTS + 1) * 2;

  const positions = new THREE.BufferAttribute(
    new Float32Array(vertexCount * 3), 3
  );

  positions.setUsage(THREE.DynamicDrawUsage);

  const along = new Float32Array(vertexCount);
  const across = new Float32Array(vertexCount);
  const strings = new Float32Array(vertexCount);

  const indices = [];

  for (let strand = 0; strand < STRANDS; strand++) {
    const offset = strand * (SEGMENTS + 1) * 2;

    for (let i = 0; i <= SEGMENTS; i++) {
      const index = offset + i * 2;
      const t = i / SEGMENTS;

      along[index] = along[index + 1] = t;
      across[index] = -1;
      across[index + 1] = 1;
      strings[index] = strings[index + 1] = strand;

      if (i < SEGMENTS) {
        indices.push(
          index, index + 1, index + 2,
          index + 1, index + 3, index + 2
        );
      }
    }
  }

  geometry.setAttribute('position', positions);

  geometry.setAttribute(
    'aAlong', new THREE.BufferAttribute(along, 1)
  );

  geometry.setAttribute(
    'aAcross', new THREE.BufferAttribute(across, 1)
  );

  geometry.setAttribute(
    'aString', new THREE.BufferAttribute(strings, 1)
  );

  geometry.setIndex(indices);

  const uniforms = {
    uTime: { value: 0 },
    uWidth: { value: 0.043 },
    uIntensity: { value: 0 },
    uRight: { value: new V3(1, 0, 0) },
    uUp: { value: new V3(0, 1, 0) },
    uGold: { value: new THREE.Color(0xffb54d) },
    uBlue: { value: new THREE.Color(0x70caff) }
  };

  const material = luminousMaterial(
    'Evening Freight • five-string slipstream',
    WAKE_VERTEX,
    WAKE_FRAGMENT,
    uniforms
  );

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = 'Porch • resonant slipstream';
  mesh.frustumCulled = false;
  mesh.renderOrder = 13;
  mesh.visible = false;

  return {
    mesh,
    geometry,
    material,
    uniforms,
    positions
  };
}

function buildExhaust() {
  const geometry = new THREE.PlaneGeometry(1, 1);

  const uniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 }
  };

  const material = luminousMaterial(
    'Meridian Trust • distant engine plume',
    EXHAUST_VERTEX,
    EXHAUST_FRAGMENT,
    uniforms
  );

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = 'Recovery tug • first sighting';
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  mesh.visible = false;

  return {
    mesh,
    geometry,
    material,
    uniforms
  };
}

// Convert a screen coordinate and camera-space depth to world space.
// Using the projection matrix accommodates the asymmetric lens shift
// applied by the cinematic camera rig.
function screenToWorld(camera, x, y, depth, out) {
  const p = camera.projectionMatrix.elements;

  out.set(
    ((x * 2 - 1) + p[8]) * depth / p[0],
    ((1 - y * 2) + p[9]) * depth / p[5],
    -depth
  );

  return out.applyMatrix4(camera.matrixWorld);
}

export function createTransit(scene, view, options = {}) {
  const root = new THREE.Group();

  root.name = 'Nine More Minutes • transit photography';
  scene.add(root);

  const wake = buildWake();
  const exhaust = buildExhaust();

  root.add(wake.mesh, exhaust.mesh);

  const history = Array.from(
    { length: SEGMENTS + 1 },
    () => new V3()
  );

  const current = new V3();
  const local = new V3();
  const direction = new V3();
  const shipPosition = new V3();
  const plumePosition = new V3();
  const plumeStart = new V3();
  const plumeEnd = new V3();

  const rotation = new Q();
  const localRotation = new Q();
  const euler = new THREE.Euler();

  const bounds = new THREE.Box3();
  const measured = new V3();

  let detail = options.detail ?? 2;
  let initialized = false;
  let disposed = false;

  let previousEpoch = -1;
  let previousStage = 0;

  let intensity = 0;
  let sampleAccumulator = 0;
  let modelWidth = 0;
  let openingTug = false;

  let previousTime = -1;

  function reset() {
    initialized = false;
    intensity = 0;
    sampleAccumulator = 0;

    wake.mesh.visible = false;
    exhaust.mesh.visible = false;

    if (openingTug) {
      view.tugMount.visible = false;
      openingTug = false;
    }

    previousTime = -1;
    previousStage = 0;
  }

  function updateOpening(frame, snapshot, cameraState) {
    const camera = frame.camera;

    const t = frame.presentation?.directorTime ??
      frame.directorTime ?? 0;

    const active =
      snapshot.mode === 'director' &&
      snapshot.phase === 'title' &&
      t >= 0.39 &&
      t < 5.91 &&
      view.tugMount.children.length > 0;

    if (!active) {
      exhaust.mesh.visible = false;

      if (openingTug && snapshot.phase === 'title') {
        view.tugMount.visible = false;
      }

      openingTug = false;
      return;
    }

    const mount = view.tugMount;

    if (!(modelWidth > 0)) {
      mount.position.set(0, 0, 0);
      mount.quaternion.identity();
      mount.scale.setScalar(1);
      mount.updateWorldMatrix(true, true);

      bounds.setFromObject(mount);

      if (!bounds.isEmpty()) {
        bounds.getSize(measured);

        modelWidth = Math.max(
          0.1, measured.x, measured.y * 0.83
        );
      } else {
        modelWidth = 1;
      }
    }

    const u = saturate((t - 0.39) / 5.52);
    const progress = lerp(u, smoother(0, 1, u), 0.39);

    const aspect = camera.aspect;
    const portrait = 1 - smooth(0.79, 1.21, aspect);

    const x = lerp(0.39, 1.13, progress);

    const y = lerp(
      0.117 - Math.sin(progress * Math.PI) * 0.061,
      0.369 - Math.sin(progress * Math.PI) * 0.061,
      portrait
    );

    const depth = lerp(21, 13, progress);

    const opacity =
      smooth(0, 0.13, u) *
      (1 - smooth(0.87, 1, u));

    const visibleHeight = 2 * depth *
      Math.tan(camera.fov * Math.PI / 360);

    const visibleWidth = visibleHeight * aspect;

    const width = visibleWidth *
      lerp(0.041, 0.073, progress) *
      lerp(1, 1.29, portrait);

    screenToWorld(
      camera, x, y, depth, shipPosition
    );

    mount.position.copy(shipPosition);

    euler.set(
      0.13 + Math.sin(t * 1.3) * 0.17,
      -0.17,
      Math.PI + 0.091 +
        Math.cos(progress * Math.PI) * 0.071,
      'YXZ'
    );

    localRotation.setFromEuler(euler);

    rotation.copy(camera.quaternion)
      .multiply(localRotation);

    mount.quaternion.copy(rotation);

    mount.scale.setScalar(
      width / modelWidth *
      (0.83 + opacity * 0.17)
    );

    mount.visible = opacity > 0.013;
    openingTug = true;

    mount.updateWorldMatrix(true, true);

    const trailWidth = width * (
      2.17 + 0.47 * Math.sin(progress * Math.PI)
    );

    plumeEnd.copy(shipPosition)
      .addScaledVector(cameraState.right, -width * 0.31)
      .addScaledVector(cameraState.forward, 0.071);

    plumeStart.copy(plumeEnd)
      .addScaledVector(cameraState.right, -trailWidth)
      .addScaledVector(
        cameraState.up,
        -trailWidth * (
          0.091 + Math.cos(progress * Math.PI) * 0.071
        )
      );

    plumePosition.lerpVectors(plumeStart, plumeEnd, 0.5);

    exhaust.mesh.position.copy(plumePosition);

    exhaust.mesh.quaternion.copy(camera.quaternion);

    exhaust.mesh.rotateZ(
      0.091 + Math.cos(progress * Math.PI) * 0.071
    );

    exhaust.mesh.scale.set(
      trailWidth,
      width * 0.67,
      1
    );

    exhaust.uniforms.uTime.value = t;
    exhaust.uniforms.uOpacity.value = opacity * 0.91;

    exhaust.mesh.visible = opacity > 0.013;
  }

  function resetHistory(position) {
    for (const sample of history) sample.copy(position);

    initialized = true;
    sampleAccumulator = 0;
  }

  function updateWake(frame, snapshot, cameraState) {
    const dt = frame.paused ? 0 :
      clamp(frame.simulationDelta ?? 0, 0, 0.125);

    const t = frame.simulationTime ?? 0;

    const h = snapshot.hero;
    const flight = clamp(snapshot.flight ?? 0, 0, 1.71);

    const active =
      snapshot.phase === 'stage' ||
      snapshot.phase === 'boss' ||
      snapshot.phase === 'crossing' ||
      (
        snapshot.phase === 'launch' &&
        snapshot.launchProgress > 0.71
      );

    const desired = active && !h.dead
      ? smooth(0.31, 0.93, flight) : 0;

    intensity = damp(intensity, desired, 9.13, dt);

    if (!active && intensity < 0.009) {
      wake.mesh.visible = false;
      initialized = false;
      return;
    }

    const vehicle = view.vehicleBank;

    current.set(-0.57, 0.073, -0.089);

    vehicle.localToWorld(current);

    if (
      !initialized ||
      previousStage !== snapshot.stage ||
      current.distanceToSquared(history[0]) > 9
    ) {
      resetHistory(current);
    }

    previousStage = snapshot.stage;

    const interval = 1 / 73;

    sampleAccumulator += dt;

    let count = 0;

    while (sampleAccumulator >= interval && count++ < 12) {
      sampleAccumulator -= interval;

      for (let i = SEGMENTS; i > 0; i--) {
        history[i].copy(history[i - 1]);
      }

      history[0].copy(current);
    }

    history[0].copy(current);

    const boost = frame.presentation?.boost ?? 0;
    const special = snapshot.special;

    const length = (
      2.19 + flight * 0.73 + boost * 1.93
    );

    direction.set(1, 0, 0);

    const attributes = wake.positions;

    const strandSpacing = 0.026;

    for (let strand = 0; strand < STRANDS; strand++) {
      const offset = strand - 2;
      const start = strand * (SEGMENTS + 1) * 2;

      for (let i = 0; i <= SEGMENTS; i++) {
        const u = i / SEGMENTS;

        local.copy(history[i]);

        local.addScaledVector(
          direction,
          -u * length * (1 - Math.abs(offset) * 0.039)
        );

        local.y +=
          offset * strandSpacing * (1 + u * 2.71);

        local.y += Math.sin(
          u * TAU * 1.31 - t * 3.17 + strand * 0.83
        ) * u * 0.041;

        local.z += offset * 0.047 +
          Math.sin(u * TAU - t * 4.3) * u * 0.057;

        const index = start + i * 2;

        attributes.setXYZ(
          index, local.x, local.y, local.z
        );

        attributes.setXYZ(
          index + 1, local.x, local.y, local.z
        );
      }
    }

    attributes.needsUpdate = true;

    const uniforms = wake.uniforms;

    uniforms.uTime.value = t;

    uniforms.uRight.value.copy(cameraState.right);
    uniforms.uUp.value.copy(cameraState.up);

    uniforms.uWidth.value =
      0.037 + boost * 0.013 +
      (detail === 0 ? 0.009 : 0);

    uniforms.uIntensity.value = intensity * (
      0.71 +
      boost * 0.57 +
      (h.picking ?? 0) * 0.19 +
      (special.active ? special.strength * 0.47 : 0)
    );

    if (snapshot.stage === 2) {
      uniforms.uBlue.value.setHex(0x59ddff);
      uniforms.uGold.value.setHex(0xffda83);
    } else if (snapshot.stage === 3) {
      uniforms.uBlue.value.setHex(0x9eabff);
      uniforms.uGold.value.setHex(0xff9e3f);
    } else {
      uniforms.uBlue.value.setHex(0x70caff);
      uniforms.uGold.value.setHex(0xffb54d);
    }

    wake.mesh.visible = intensity > 0.009;
  }

  function update(frame, snapshot, cameraState) {
    if (disposed) return;

    const time = frame.simulationTime ?? 0;

    if (
      previousEpoch !== snapshot.epoch ||
      time < previousTime - 0.037
    ) {
      reset();
    }

    previousEpoch = snapshot.epoch;
    previousTime = time;

    updateOpening(frame, snapshot, cameraState);
    updateWake(frame, snapshot, cameraState);
  }

  function setQuality(value) {
    const next = typeof value === 'number'
      ? value : value?.level ?? 2;

    detail = clamp(Math.round(next), 0, 2);
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    wake.geometry.dispose();
    wake.material.dispose();

    exhaust.geometry.dispose();
    exhaust.material.dispose();

    root.removeFromParent();
  }

  return {
    root,
    update,
    setQuality,
    reset,
    dispose
  };
}