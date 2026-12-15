import * as THREE from 'three';

import {
  TAU, clamp, saturate, smooth, createRandom
} from '../core/math.js';

import { EVENT } from '../sim/entities.js';

const WAVE_VERTEX = `
  varying vec2 vPosition;

  void main() {
    vPosition = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix *
      vec4(position, 1.0);
  }
`;

const WAVE_FRAGMENT = `
  varying vec2 vPosition;

  uniform float uRadius;
  uniform float uStrength;
  uniform float uAge;
  uniform float uTime;
  uniform float uWindup;

  float band(float d, float w) {
    return exp(-abs(d) / max(w, 0.00001));
  }

  void main() {
    vec2 p = vPosition;
    float r = length(p);
    float a = atan(p.y, p.x);

    float width = max(0.004, fwidth(r) * 1.3);
    float energy = 0.0;

    vec3 gold = vec3(1.0, 0.41, 0.075);
    vec3 white = vec3(1.0, 0.94, 0.66);
    vec3 blue = vec3(0.19, 0.64, 1.0);

    vec3 light = vec3(0.0);

    for (int i = 0; i < 5; i++) {
      float k = float(i);

      float ripple =
        sin(a * (7.0 + k) + uTime * 3.7 + k * 1.7) * 0.021 +
        sin(a * 19.0 - uTime * 2.3) * 0.009;

      float radius =
        uRadius * (1.0 - k * 0.049) -
        k * 0.046 + ripple;

      float d = r - radius;

      float core = band(d, width + 0.009);
      float aura = band(d, 0.061 + k * 0.007);

      float gate = smoothstep(0.0, 0.16, radius);

      vec3 tint = mod(k, 2.0) < 0.5 ? gold : blue;

      light += gate *
        (white * core * 1.47 + tint * aura * 0.42);
    }

    float front = r - uRadius;

    float rays = pow(
      max(0.0, cos(a * 31.0 + sin(a * 7.0) * 1.91)),
      12.0
    );

    light += gold * rays *
      band(front, 0.29) * 0.47;

    float inside = 1.0 - smoothstep(
      uRadius - 0.31, uRadius + 0.03, r
    );

    light += blue * inside *
      (0.023 + 0.019 * sin(r * 13.0 - uAge * 27.0));

    float windup = 1.0 - smoothstep(
      uWindup, uWindup + 0.17, uAge
    );

    float lensFlare =
      exp(-abs(p.y) * 43.0 - abs(p.x) * 1.63) +
      exp(-r * 5.71);

    light += white * lensFlare * windup * 1.21;

    float fade = 1.0 - smoothstep(13.0, 15.0, r);

    light *= uStrength * fade;

    if (dot(light, light) < 0.000001) discard;

    gl_FragColor = vec4(light, 1.0);
  }
`;

const SPARK_VERTEX = `
  attribute float aAngle;
  attribute float aSpeed;
  attribute float aPhase;
  attribute float aSize;

  uniform float uRadius;
  uniform float uAge;
  uniform float uTime;
  uniform float uStrength;
  uniform float uPixelRatio;

  varying vec3 vTint;
  varying float vStrength;

  void main() {
    float a = aAngle + aPhase * uAge * 0.17;

    float r = max(0.0,
      uRadius * aSpeed +
      sin(uTime * 4.1 + aPhase) * 0.073
    );

    vec3 p = vec3(
      cos(a) * r,
      sin(a) * r,
      0.07 + sin(aPhase + uAge * 7.0) * 0.31
    );

    vec4 v = modelViewMatrix * vec4(p, 1.0);

    gl_Position = projectionMatrix * v;

    gl_PointSize = clamp(
      aSize * uPixelRatio * 5.5 / max(0.3, -v.z),
      0.75, 10.0
    );

    vTint = mix(
      vec3(0.21, 0.71, 1.0),
      vec3(1.0, 0.61, 0.15),
      step(0.4, fract(aPhase))
    );

    vStrength = uStrength *
      smoothstep(0.08, 0.91, r);
  }
`;

const SPARK_FRAGMENT = `
  varying vec3 vTint;
  varying float vStrength;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = dot(p, p);

    if (r > 1.0) discard;

    float glint =
      exp(-r * 6.1) +
      exp(-abs(p.x) * 21.0 - abs(p.y) * 4.7) * 0.47 +
      exp(-abs(p.y) * 21.0 - abs(p.x) * 4.7) * 0.47;

    gl_FragColor = vec4(
      vTint * glint * vStrength * 2.17, 1.0
    );
  }
`;

function luminous(vertexShader, fragmentShader, uniforms) {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false
  });
}

export function createResonance(scene) {
  const root = new THREE.Group();

  root.name = 'Evening Freight • the Long Rest';
  root.visible = false;

  scene.add(root);

  const uniforms = {
    uRadius: { value: 0 },
    uStrength: { value: 0 },
    uAge: { value: 0 },
    uTime: { value: 0 },
    uWindup: { value: 0.13 },
    uPixelRatio: { value: 1 }
  };

  const waveGeometry = new THREE.PlaneGeometry(30, 30);

  const waveMaterial = luminous(
    WAVE_VERTEX, WAVE_FRAGMENT, uniforms
  );

  waveMaterial.side = THREE.DoubleSide;
  waveMaterial.forceSinglePass = true;

  const wave = new THREE.Mesh(waveGeometry, waveMaterial);

  wave.name = 'Long Rest • five expanding string fronts';
  wave.frustumCulled = false;
  wave.renderOrder = 11;

  root.add(wave);

  const count = 420;
  const rng = createRandom(0x19280412);

  const geometry = new THREE.BufferGeometry();

  const positions = new Float32Array(count * 3);
  const angles = new Float32Array(count);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);
  const sizes = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    angles[i] = i / count * TAU + rng.signed() * 0.013;
    speeds[i] = rng.range(0.66, 1.04);
    phases[i] = rng.angle();
    sizes[i] = rng.range(2.1, 7.7);
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const sparkMaterial = luminous(
    SPARK_VERTEX, SPARK_FRAGMENT, uniforms
  );

  const sparks = new THREE.Points(geometry, sparkMaterial);

  sparks.frustumCulled = false;
  sparks.renderOrder = 15;
  sparks.name = 'Long Rest • suspended brass harmonics';

  root.add(sparks);

  const lightPosition = new THREE.Vector3();

  let currentId = -1;
  let lastRadius = 0;
  let startTime = 0;
  let tail = 0;
  let disposed = false;

  function reset() {
    currentId = -1;
    lastRadius = 0;
    startTime = 0;
    tail = 0;
    root.visible = false;
    uniforms.uStrength.value = 0;
  }

  function handleEvent(event) {
    if (event.type === EVENT.SPECIAL_START) {
      currentId = event.id;
      startTime = event.simulationTime ?? event.time ?? 0;

      root.position.set(event.x, event.y, 0.12);
      uniforms.uWindup.value = event.windup ?? 0.137;

      tail = 0;
      lastRadius = 0;
    }

    if (event.type === EVENT.SPECIAL_END &&
      event.id === currentId) {
      tail = 0.23;
    }
  }

  function update(frame, snapshot) {
    if (disposed) return;

    const special = snapshot.special;

    if (!special?.active && tail <= 0) {
      root.visible = false;
      return;
    }

    if (snapshot.phase === 'title' ||
      snapshot.phase === 'epilogue' ||
      snapshot.phase === 'defeat') {
      reset();
      return;
    }

    if (special.active) {
      root.visible = true;
      currentId = special.id;

      root.position.set(
        special.x,
        special.y,
        (special.z ?? 0.13) + 0.017
      );

      lastRadius = Math.max(0, special.radius ?? 0);
      tail = 0;

      uniforms.uAge.value = special.age ??
        Math.max(0, frame.simulationTime - startTime);

      uniforms.uWindup.value = special.windup ?? 0.137;
      uniforms.uRadius.value = lastRadius;

      uniforms.uStrength.value =
        (0.29 + 0.71 * saturate(special.strength ?? 0)) *
        (1 - smooth(0.73, 1, special.progress ?? 0));

      const pulse = smooth(
        0, special.windup ?? 0.137, special.age ?? 0
      ) * (1 - smooth(0.23, 0.73, special.age ?? 0));

      lightPosition.copy(root.position);
      lightPosition.z += 0.71;

      frame.impactLight = {
        position: lightPosition,
        color: 0xffca75,
        intensity: 1.71 * pulse
      };

      frame.flash = Math.max(frame.flash, pulse * 0.16);
    } else {
      if (!frame.paused) {
        tail = Math.max(0, tail - frame.simulationDelta);
      }

      uniforms.uRadius.value = lastRadius + (0.23 - tail) * 2.6;
      uniforms.uStrength.value = tail * 0.47;

      root.visible = tail > 0;
    }

    uniforms.uTime.value = frame.simulationTime;

    uniforms.uPixelRatio.value = clamp(
      frame.renderer.domElement.height /
        Math.max(1, frame.height),
      0.6, 2
    );

    geometry.setDrawRange(
      0, frame.quality === 0 ? 225 : count
    );
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    waveGeometry.dispose();
    waveMaterial.dispose();
    geometry.dispose();
    sparkMaterial.dispose();

    root.removeFromParent();
  }

  return {
    root,
    reset,
    handleEvent,
    update,
    dispose
  };
}