import * as THREE from 'three';

import {
  TAU, clamp, saturate, lerp, smooth, createRandom, hash32
} from '../core/math.js';

import { EVENT } from '../sim/entities.js';

const V3 = THREE.Vector3;
const C = THREE.Color;

const SHOT_VERTEX = `
  attribute vec3 iCenter;
  attribute vec3 iVelocity;
  attribute vec3 iColor;
  attribute vec3 iSize;

  varying vec2 vUv;
  varying vec3 vColor;
  varying float vKind;

  void main() {
    vec4 mv = modelViewMatrix * vec4(iCenter, 1.0);

    vec3 velocity = mat3(modelViewMatrix) * iVelocity;

    vec2 axis = velocity.xy;

    if (dot(axis, axis) < 0.000001) {
      axis = vec2(1.0, 0.0);
    } else {
      axis = normalize(axis);
    }

    vec2 perpendicular = vec2(-axis.y, axis.x);

    float x = position.x;
    float y = position.y;

    mv.xy += axis * (x * iSize.x - iSize.x * 0.56) +
             perpendicular * y * iSize.y;

    vUv = position.xy;
    vColor = iColor;
    vKind = iSize.z;

    gl_Position = projectionMatrix * mv;
  }
`;

const SHOT_FRAGMENT = `
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vKind;

  void main() {
    vec2 p = vUv;

    float head = exp(
      -pow((p.x - 0.55) * 3.7, 2.0) -
      p.y * p.y * 7.7
    );

    float tail = exp(-abs(p.y) * 5.9) *
      smoothstep(-1.0, 0.47, p.x) *
      (1.0 - smoothstep(0.47, 0.97, p.x));

    float edge = 1.0 - smoothstep(0.55, 1.0, abs(p.y));

    float energy = (head + tail * 0.62) * edge;

    if (energy < 0.012) discard;

    vec3 tint = mix(
      vColor,
      vec3(1.0, 0.91, 0.65),
      head * (vKind < 0.5 ? 0.31 : 0.13)
    );

    gl_FragColor = vec4(
      tint * (1.3 + head * 0.72),
      clamp(energy, 0.0, 0.96)
    );
  }
`;

function createShotBatch(capacity) {
  const geometry = new THREE.InstancedBufferGeometry();

  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([
      -1, -1, 0,
       1, -1, 0,
       1,  1, 0,
      -1,  1, 0
    ], 3)
  );

  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  function attr(name) {
    const value = new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 3), 3
    );

    value.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, value);

    return value;
  }

  const centers = attr('iCenter');
  const velocities = attr('iVelocity');
  const colors = attr('iColor');
  const sizes = attr('iSize');

  const material = new THREE.ShaderMaterial({
    name: 'Combat • focused note heads',
    vertexShader: SHOT_VERTEX,
    fragmentShader: SHOT_FRAGMENT,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: false
  });

  material.forceSinglePass = true;

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = 'Flight • articulated note and hostile projectiles';
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;

  geometry.instanceCount = 0;

  const tint = new C();

  let count = 0;

  function add(shot, friendly, hero) {
    if (count >= capacity || shot.active === false ||
      shot.dead || shot.delay > 0) return;

    if (friendly && shot.x < hero.x + 0.37) return;

    const harmony = Boolean(shot.harmony);

    centers.setXYZ(
      count,
      shot.x,
      shot.y,
      (shot.z ?? 0) + 0.028
    );

    velocities.setXYZ(
      count,
      shot.vx ?? (friendly ? 1 : -1),
      shot.vy ?? 0,
      0
    );

    const fallback = friendly ? 0xffbc51 : 0xff4c36;

    tint.set(shot.color ?? fallback);

    if (friendly) {
      tint.lerp(
        new C(harmony ? 0x52dafa : 0xffad36),
        harmony ? 0.59 : 0.43
      );
    } else {
      tint.lerp(new C(0xff4829), 0.21);
    }

    colors.setXYZ(count, tint.r, tint.g, tint.b);

    const radius = clamp(
      shot.hitRadius ?? shot.radius ?? 0.07,
      0.035, 0.12
    );

    sizes.setXYZ(
      count,
      friendly ? harmony ? 0.141 : 0.19 : 0.135,
      friendly ? harmony ? 0.044 : 0.059 : radius * 1.21,
      friendly ? 0 : 1
    );

    count++;
  }

  function update(snapshot) {
    count = 0;

    for (const shot of snapshot.friendly ?? []) {
      add(shot, true, snapshot.hero);
    }

    for (const shot of snapshot.hostile ?? []) {
      add(shot, false, snapshot.hero);
    }

    geometry.instanceCount = count;
    mesh.visible = count > 0;

    if (count) {
      for (const value of [centers, velocities, colors, sizes]) {
        value.clearUpdateRanges();
        value.addUpdateRange(0, count * 3);
        value.needsUpdate = true;
      }
    }
  }

  return {
    mesh,
    update,

    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    }
  };
}

const WAVE_VERTEX = `
  varying vec2 vWave;

  void main() {
    vWave = uv;
    gl_Position = projectionMatrix * modelViewMatrix *
      vec4(position, 1.0);
  }
`;

const WAVE_FRAGMENT = `
  varying vec2 vWave;

  uniform float uTime;
  uniform float uOpacity;
  uniform float uRadius;
  uniform vec3 uTint;

  void main() {
    float angle = vWave.x * 6.28318530718;
    float x = vWave.y * 2.0 - 1.0;

    float pitch = sin(angle * 23.0 - uTime * 8.3) * 0.068 +
                  sin(angle * 41.0 + uTime * 9.7) * 0.031;

    float line = exp(-abs(x - pitch) * 38.0);

    float strings =
      exp(-abs(x - 0.31 - pitch) * 49.0) +
      exp(-abs(x + 0.31 - pitch) * 49.0) +
      exp(-abs(x - 0.62 - pitch) * 49.0) +
      exp(-abs(x + 0.62 - pitch) * 49.0);

    float gaps = 0.49 + 0.51 *
      smoothstep(-0.4, 0.83, sin(angle * 11.0 + uTime * 1.37));

    float light = line + strings * 0.47 * gaps;
    light += exp(-abs(x) * 5.3) * 0.064;

    float alpha = light * uOpacity;

    if (alpha < 0.006) discard;

    gl_FragColor = vec4(
      uTint * (1.03 + line * 0.61),
      clamp(alpha, 0.0, 0.84)
    );
  }
`;

function makeWave() {
  const count = 224;
  const positions = new Float32Array((count + 1) * 2 * 3);
  const uvs = new Float32Array((count + 1) * 2 * 2);
  const indices = [];

  for (let i = 0; i <= count; i++) {
    const u = i / count;
    const j = i * 2;

    uvs[j * 2] = u;
    uvs[j * 2 + 1] = 0;
    uvs[(j + 1) * 2] = u;
    uvs[(j + 1) * 2 + 1] = 1;

    if (i < count) {
      indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
    }
  }

  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3);

  position.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    name: 'The Long Rest • five-string pressure front',

    uniforms: {
      uTime: { value: 0 },
      uRadius: { value: 0 },
      uOpacity: { value: 0 },
      uTint: { value: new C(0x6ce5ff) }
    },

    vertexShader: WAVE_VERTEX,
    fragmentShader: WAVE_FRAGMENT,
    transparent: true,
    blending: THREE.NormalBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false
  });

  material.forceSinglePass = true;

  const mesh = new THREE.Mesh(geometry, material);

  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  mesh.visible = false;

  function update(frame, s) {
    const active = s?.active && s.released && s.radius > 0.01;

    mesh.visible = Boolean(active);

    if (!active) return;

    const radius = s.radius;
    const width = Math.min(0.36, radius * 0.13);

    for (let i = 0; i <= count; i++) {
      const a = i / count * TAU;
      const x = Math.cos(a);
      const y = Math.sin(a);

      const ripple =
        Math.sin(a * 13 - frame.simulationTime * 8) * 0.009 +
        Math.cos(a * 7 + frame.simulationTime * 3) * 0.013;

      const r = radius * (1 + ripple);

      position.setXYZ(i * 2,
        x * (r - width), y * (r - width), 0
      );

      position.setXYZ(i * 2 + 1,
        x * (r + width), y * (r + width), 0
      );
    }

    position.needsUpdate = true;

    mesh.position.set(s.x, s.y, -0.12);

    material.uniforms.uTime.value = frame.simulationTime;
    material.uniforms.uRadius.value = radius;
    material.uniforms.uOpacity.value = 0.91 *
      (1 - smooth(0.6, 0.93, s.progress));

    material.uniforms.uTint.value.setHex(0x5de1ff)
      .lerp(new C(0xffb442), smooth(0.09, 0.53, s.progress));
  }

  return {
    mesh,
    update,

    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    }
  };
}

function makeFetchTrail() {
  const count = 58;
  const positions = new Float32Array((count + 1) * 2 * 3);
  const colors = new Float32Array((count + 1) * 2 * 3);
  const indices = [];

  const gold = new C(0xffb049);
  const cyan = new C(0x56d8ff);
  const tint = new C();

  for (let i = 0; i <= count; i++) {
    const f = i / count;
    const j = i * 2;

    tint.copy(gold).lerp(cyan, smooth(0.23, 0.92, f));

    tint.toArray(colors, j * 3);
    tint.toArray(colors, (j + 1) * 3);

    if (i < count) {
      indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
    }
  }

  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3);

  position.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', position);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);

  const material = new THREE.MeshBasicMaterial({
    name: 'Clementine • captured magnetic thread',
    vertexColors: true,
    transparent: true,
    opacity: 0.84,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: false,
    toneMapped: false
  });

  material.forceSinglePass = true;

  const mesh = new THREE.Mesh(geometry, material);

  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 13;

  const p = new V3();
  const n = new V3();

  function update(frame, dog, anchors) {
    mesh.visible = Boolean(dog.fetching);

    if (!mesh.visible) return;

    const start = anchors.dogHome;
    const end = anchors.dogFocus;

    const progress = dog.fetchProgress;

    const visibility = smooth(0.02, 0.13, progress) *
      (1 - smooth(0.83, 0.99, progress));

    n.set(-(end.y - start.y), end.x - start.x, 0).normalize();

    for (let i = 0; i <= count; i++) {
      const f = i / count;

      p.lerpVectors(start, end, f);

      const sine = Math.sin(f * Math.PI);

      p.y += sine * (dog.returning ? 0.31 : -0.23);

      p.addScaledVector(
        n,
        sine * Math.sin(f * 18.3 - frame.simulationTime * 13.7) * 0.028
      );

      p.z -= 0.14;

      const w = 0.008 + sine * 0.006;

      position.setXYZ(
        i * 2,
        p.x - n.x * w,
        p.y - n.y * w,
        p.z
      );

      position.setXYZ(
        i * 2 + 1,
        p.x + n.x * w,
        p.y + n.y * w,
        p.z
      );
    }

    material.opacity = visibility * 0.85;
    position.needsUpdate = true;
  }

  return {
    mesh,
    update,

    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    }
  };
}

// The effects library uses a mixture of radiance-in-RGB and
// radiance-in-alpha shaders. Limit emitted radiance in linear space before
// it reaches the bloom extractor, preserving the existing alpha envelope.
function installRadianceLimit(material, gain, ceiling) {
  if (!material || !material.isMaterial) return;

  if (material.isShaderMaterial) {
    if (!material.fragmentShader.includes('gl_FragColor')) return;

    const previous = material.onBeforeCompile;
    const key = material.customProgramCacheKey();

    material.onBeforeCompile = function(shader, renderer) {
      previous.call(this, shader, renderer);

      const original = shader.fragmentShader;

      const renamed = original.replace(
        /void\s+main\s*\(\s*(?:void\s*)?\)/,
        'void originalEffectMain()'
      );

      if (renamed === original) return;

      shader.fragmentShader = renamed + `
        void main() {
          originalEffectMain();

          vec3 radiance = max(gl_FragColor.rgb, vec3(0.0));
          float peak = max(radiance.r, max(radiance.g, radiance.b));

          float gain = ${gain.toFixed(5)};
          float limit = ${ceiling.toFixed(5)};

          float shoulder = gain /
            (1.0 + max(0.0, peak * gain - 0.42) / limit);

          gl_FragColor.rgb = radiance * shoulder;
        }
      `;
    };

    material.customProgramCacheKey = () =>
      `${key}|controlled-radiance-v3:${gain}:${ceiling}`;

    material.needsUpdate = true;
  } else if (material.isMeshBasicMaterial ||
    material.isSpriteMaterial ||
    material.isLineBasicMaterial) {
    material.color?.multiplyScalar(gain);
  }
}

function createCollapseFragments() {
  const root = new THREE.Group();

  root.name = 'The Deedholder • fractured census rings';

  const outerMaterial = new THREE.MeshStandardMaterial({
    color: 0x596886,
    metalness: 0.78,
    roughness: 0.33,
    emissive: 0x381709,
    emissiveIntensity: 0.31
  });

  const brassMaterial = new THREE.MeshStandardMaterial({
    color: 0xe3a65e,
    metalness: 0.82,
    roughness: 0.34,
    emissive: 0x582410,
    emissiveIntensity: 0.4
  });

  const geometry = new THREE.TorusGeometry(
    1, 0.061, 9, 17, 0.57
  );

  const pieces = [];
  const rng = createRandom(0xdea41904);

  for (let i = 0; i < 22; i++) {
    const object = new THREE.Mesh(
      geometry,
      i % 3 === 0 ? brassMaterial : outerMaterial
    );

    const angle = i / 22 * TAU + rng.signed() * 0.12;
    const radius = rng.range(0.63, 1.61);

    object.visible = false;
    object.frustumCulled = false;

    root.add(object);

    pieces.push({
      object,
      angle,
      radius,
      velocity: rng.range(1.13, 3.24),
      z: rng.range(-0.7, 0.71),
      spin: rng.signed() * 3.31,
      delay: rng.range(0.02, 0.47),
      tilt: rng.signed() * 0.43,
      scale: rng.range(0.49, 1.09)
    });
  }

  root.visible = false;

  function update(position, age) {
    root.visible = age >= 0 && age < 3.7;

    if (!root.visible) return;

    root.position.copy(position);

    for (const piece of pieces) {
      const t = age - piece.delay;
      const object = piece.object;

      object.visible = t >= 0 && t < 3.2;

      if (!object.visible) continue;

      const distance = piece.radius +
        piece.velocity * (1 - Math.exp(-t * 1.1)) / 1.1;

      const a = piece.angle + piece.spin * t * 0.083;

      object.position.set(
        Math.cos(a) * distance,
        Math.sin(a) * distance,
        piece.z + t * 0.21
      );

      object.rotation.set(
        piece.tilt + t * piece.spin,
        piece.tilt * 1.31 + t * piece.spin * 0.73,
        a - 0.28 + piece.spin * t * 0.51,
        'YXZ'
      );

      object.scale.setScalar(
        piece.scale * (1 - smooth(1.87, 3.2, t))
      );
    }
  }

  return {
    root,
    update,

    dispose() {
      root.removeFromParent();
      geometry.dispose();
      outerMaterial.dispose();
      brassMaterial.dispose();
    }
  };
}

export function createActionPhotography(scene, options = {}) {
  const root = new THREE.Group();

  root.name = 'Nine More Minutes • action photography';

  scene.add(root);

  const shots = createShotBatch(896);
  const wave = makeWave();
  const leash = makeFetchTrail();
  const fragments = createCollapseFragments();

  root.add(shots.mesh, wave.mesh, leash.mesh, fragments.root);

  const processed = new WeakSet();

  const blastPosition = new V3();
  const world = new V3();
  const dogOrigin = new V3();
  const oldFocus = new V3();

  const seed = options.seed ?? 0x19040917;

  let quality = options.quality ?? 2;
  let particles = null;
  let effectRoot = null;
  let prepared = false;
  let disposed = false;
  let lastEventTime = -100;
  let collapseTime = -100;
  let collapseStage = 0;
  let dogTrailActive = false;

  const collapseBeats = [
    [0, 0, 0, 1.52],
    [0.15, -0.97, 0.38, 0.87],
    [0.31, 1.25, -0.48, 1.03],
    [0.47, -0.61, -1.29, 0.91],
    [0.61, 0.33, 1.42, 1.19],
    [0.79, 1.31, 0.91, 0.93],
    [0.97, -1.43, 0.13, 0.87],
    [1.17, 0.11, -0.19, 1.59],
    [1.43, -0.57, 0.73, 0.81],
    [1.69, 0.89, -1.13, 0.73]
  ];

  function setQuality(value) {
    quality = clamp(Math.round(
      typeof value === 'number' ? value : value?.level ?? 2
    ), 0, 2);
  }

  function prepare(view) {
    if (disposed) return;

    particles = view.particles ?? particles;

    if (view.effects?.root && view.effects.root !== effectRoot) {
      effectRoot = view.effects.root;
      prepared = false;
    }

    if (particles?.additive?.material &&
      !processed.has(particles.additive.material)) {
      const material = particles.additive.material;

      processed.add(material);

      installRadianceLimit(material, 0.57, 2.17);

      if (material.uniforms?.uOpacity) {
        material.uniforms.uOpacity.value = 0.77;
      }
    }

    if (!effectRoot || prepared) return;

    effectRoot.traverse(object => {
      if (!object.material) return;

      const list = Array.isArray(object.material)
        ? object.material : [object.material];

      for (const material of list) {
        if (!material || processed.has(material)) continue;

        if (material.blending !== THREE.AdditiveBlending) continue;

        processed.add(material);

        const name = `${object.name} ${material.name}`.toLowerCase();

        const projectile = /note|bolt|projectile|beam|tracer|shot|round|ribbon|trail/.test(name);
        const shock = /ring|shock|wave|pulse|halo/.test(name);
        const flare = /flare|flash|glare|muzzle|bloom|glow/.test(name);

        installRadianceLimit(
          material,
          projectile ? 0.23 : shock ? 0.34 : flare ? 0.31 : 0.57,
          projectile ? 1.19 : shock ? 1.35 : 2.1
        );

        if (projectile || shock || flare) {
          material.depthTest = true;
          material.depthWrite = false;
        }

        if (material.isShaderMaterial) {
          const uniforms = material.uniforms;

          for (const key of ['uWidth', 'uThickness', 'uBeamWidth']) {
            const uniform = uniforms?.[key];

            if (projectile && Number.isFinite(uniform?.value)) {
              uniform.value *= 0.69;
            }
          }
        }

        material.needsUpdate = true;
      }
    });

    prepared = true;
  }

  function explosion(position, strength, index) {
    if (!particles) return;

    const rng = createRandom(hash32(seed ^ (index * 0x7feb352d)));

    const scale = clamp(strength, 0.35, 1.7);

    particles.burst('smoke', position, 10, {
      rng,
      size: [0.24, 0.55],
      sizeScale: scale,
      speed: [0.47, 1.75],
      life: [1.13, 2.29],
      color: 0x693c48,
      endColor: 0x242343,
      intensity: 0.53,
      radial: true,
      spread: 0.13 * scale
    });

    particles.burst('fire', position, 15, {
      rng,
      size: [0.15, 0.39],
      sizeScale: scale,
      speed: [0.49, 2.39],
      life: [0.45, 0.97],
      intensity: 1.35,
      color: 0xffa23d,
      endColor: 0xff3512,
      radial: true,
      spread: 0.13 * scale
    });

    particles.burst('spark', position, 41, {
      rng,
      size: [0.009, 0.027],
      speed: [1.91, 6.91],
      life: [0.31, 1.07],
      intensity: 2.39,
      color: 0xffc463,
      endColor: 0xff481b,
      radial: true,
      stretch: 0.023,
      drag: 1.47
    });

    particles.burst('plate', position, 5, {
      rng,
      speed: [1.13, 3.41],
      size: [0.09, 0.24],
      life: [1.73, 3.4],
      radial: true
    });

    particles.burst('ember', position, 23, {
      rng,
      speed: [0.81, 4.11],
      life: [1.07, 2.13],
      intensity: 1.67,
      radial: true
    });
  }

  function handleEvent(event, frame) {
    if (disposed || !event) return;

    if (event.type === EVENT.RESET) {
      reset();
      return;
    }

    const time = event.simulationTime ?? frame.simulationTime ?? 0;

    if (event.type === EVENT.BOSS_DESTROYED) {
      collapseTime = time;
      collapseStage = 0;

      blastPosition.set(
        event.x ?? 3,
        event.y ?? 0,
        event.z ?? -0.3
      );

      return;
    }

    if (!particles) return;

    world.set(event.x ?? 0, event.y ?? 0, event.z ?? 0);

    if (event.type === EVENT.FETCH_HIT) {
      if (time - lastEventTime < 0.055) return;

      lastEventTime = time;

      particles.burst('electric', world, 27, {
        color: 0x66eaff,
        endColor: 0x457cff,
        size: [0.027, 0.079],
        speed: [1.51, 4.41],
        intensity: 2.18,
        life: [0.27, 0.61],
        radial: true
      });

      particles.burst('shard', world, 7, {
        speed: [0.91, 3.71],
        life: [0.73, 1.67],
        radial: true
      });
    }

    if (event.type === EVENT.SPECIAL_PULSE && event.pulse === 0) {
      particles.burst('gold', world, 51, {
        color: 0xffb34c,
        endColor: 0xff7132,
        speed: [2.71, 7.31],
        size: [0.017, 0.057],
        life: [0.53, 1.17],
        intensity: 1.77,
        radial: true,
        jitter: 0.035
      });
    }

    if (event.type === EVENT.BOSS_PART_DESTROYED &&
      event.part !== 'core') {
      explosion(world, 0.71, event.part === 'upper' ? 41 : 42);
    }
  }

  function poseDog(view, snapshot, anchors) {
    if (!snapshot.dog?.fetching) return;

    const socket = view.clementine?.root?.parent;

    if (!socket?.isObject3D) return;

    const p = snapshot.dog.fetchProgress ?? 0;
    const weight = smooth(0.03, 0.19, p) *
      (1 - smooth(0.79, 0.98, p));

    const factor = 1 + weight * 0.36;

    if (factor <= 1.001) return;

    socket.getWorldPosition(dogOrigin);

    oldFocus.copy(anchors.dogFocus);

    // updateDog writes the absolute home scale every frame, so this
    // cinematic emphasis never accumulates across animation frames.
    socket.scale.multiplyScalar(factor);
    socket.updateWorldMatrix(true, true);

    anchors.dogFocus.copy(oldFocus)
      .sub(dogOrigin).multiplyScalar(factor).add(dogOrigin);

    anchors.dogMouth.sub(dogOrigin)
      .multiplyScalar(factor).add(dogOrigin);
  }

  function update(frame, snapshot, anchors, cameraState, view) {
    if (disposed) return;

    prepare(view);

    const combat = snapshot.combat || snapshot.phase === 'crossing';

    if (combat) {
      shots.update(snapshot);
    } else {
      shots.mesh.visible = false;
    }

    wave.update(frame, snapshot.special);
    leash.update(frame, snapshot.dog, anchors);

    if (particles && !frame.paused) {
      if (snapshot.dog.fetching) {
        particles.trail('clementine:aurora', anchors.dogFocus, {
          type: 'gold',
          size: [0.018, 0.037],
          speed: [0.17, 0.57],
          spacing: 0.089,
          color: 0xffc464,
          endColor: 0xff7138,
          intensity: 1.71,
          life: [0.31, 0.57],
          spread: 0.049,
          teleportDistance: 1.3
        });

        particles.trail('clementine:ion', anchors.dogFocus, {
          type: 'ion',
          size: [0.017, 0.043],
          speed: [0.27, 0.79],
          spacing: 0.073,
          color: 0x7ce9ff,
          intensity: 1.33,
          life: [0.21, 0.41],
          spread: 0.073,
          teleportDistance: 1.3
        });

        dogTrailActive = true;
      } else if (dogTrailActive) {
        particles.endTrail('clementine:aurora');
        particles.endTrail('clementine:ion');
        dogTrailActive = false;
      }
    }

    const age = frame.simulationTime - collapseTime;
    const collapse = collapseTime > -1 &&
      age >= 0 && age < 3.7 &&
      snapshot.phase !== 'title';

    if (collapse) {
      fragments.update(blastPosition, age);

      if (!frame.paused && particles) {
        while (collapseStage < collapseBeats.length &&
          age >= collapseBeats[collapseStage][0]) {
          const [, dx, dy, strength] = collapseBeats[collapseStage];

          world.copy(blastPosition);
          world.x += dx;
          world.y += dy;
          world.z += 0.31;

          explosion(world, strength, collapseStage + 1);

          collapseStage++;
        }
      }

      const light = Math.exp(-age * 1.57) *
        (0.7 + 0.3 * Math.cos(age * 23.7));

      frame.impactLight = {
        position: blastPosition,
        color: 0xff8f43,
        intensity: 8.7 * light
      };

      frame.flash = Math.max(frame.flash, light * 0.37);
    } else {
      fragments.root.visible = false;
    }

    if (snapshot.dog.fetching && !collapse) {
      frame.impactLight = {
        position: anchors.dogFocus,
        color: 0x6cdfff,
        intensity: 0.47
      };
    }
  }

  function reset() {
    lastEventTime = -100;
    collapseTime = -100;
    collapseStage = 0;

    dogTrailActive = false;
    fragments.root.visible = false;

    shots.mesh.visible = false;
    wave.mesh.visible = false;
    leash.mesh.visible = false;

    particles?.endTrail('clementine:aurora');
    particles?.endTrail('clementine:ion');
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    reset();

    shots.dispose();
    wave.dispose();
    leash.dispose();
    fragments.dispose();

    root.removeFromParent();

    particles = null;
    effectRoot = null;
  }

  return {
    root,
    prepare,
    handleEvent,
    poseDog,
    update,
    setQuality,
    reset,
    dispose,

    get quality() { return quality; }
  };
}