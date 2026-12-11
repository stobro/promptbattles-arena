import * as THREE from 'three';
import { RENDER_TUNING } from '../data/tuning.js';

const GLSL_NOISE = /* glsl */`
float hfHash31(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hfNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hfHash31(i), hfHash31(i + vec3(1,0,0)), f.x),
        mix(hfHash31(i + vec3(0,1,0)), hfHash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hfHash31(i + vec3(0,0,1)), hfHash31(i + vec3(1,0,1)), f.x),
        mix(hfHash31(i + vec3(0,1,1)), hfHash31(i + vec3(1,1,1)), f.x), f.y), f.z
  );
}
float hfFbm3(vec3 p) {
  float value = 0.0;
  float amplitude = 0.55;
  for (int i = 0; i < 4; i++) {
    value += hfNoise3(p) * amplitude;
    p = p * 2.03 + vec3(7.1, 3.7, 5.9);
    amplitude *= 0.5;
  }
  return value;
}
`;

function shaderUniforms(extra = {}) {
  return {
    uTime: { value: 0 },
    ...extra
  };
}

function applyTextureSet(material, set, options = {}) {
  if (!set) return material;
  material.map = options.map === null ? null : set.map;
  material.normalMap = options.normalMap === null ? null : set.normalMap;
  material.roughnessMap = options.roughnessMap === null ? null : set.roughnessMap;
  material.metalnessMap = options.metalnessMap === null ? null : set.metalnessMap;
  material.aoMap = options.aoMap === null ? null : set.aoMap;
  if (options.emissiveMap !== null) material.emissiveMap = set.emissiveMap;
  material.normalScale.set(options.normalScale ?? 0.85, options.normalScale ?? 0.85);
  material.aoMapIntensity = options.aoMapIntensity ?? 0.85;
  return material;
}

export class MaterialLibrary {
  constructor(textures) {
    this.textures = textures;
    this.materials = new Map();
    this.animated = new Set();
    this.disposed = false;
  }

  add(name, material) {
    material.name = name;
    this.materials.set(name, material);
    this[name] = material;
    return material;
  }

  get(name) {
    return this.materials.get(name) || this.materials.get('metal');
  }

  track(material, uniforms, type = 'generic') {
    material.userData.hfUniforms = uniforms;
    material.userData.hfAnimation = type;
    this.animated.add({ material, uniforms, type });
    return material;
  }

  standard(name, textureKind, parameters = {}, textureOptions = {}) {
    const set = this.textures?.get?.(textureKind);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0,
      envMapIntensity: RENDER_TUNING.environmentIntensity,
      ...parameters
    });
    applyTextureSet(material, set, textureOptions);
    return this.add(name, material);
  }

  update(time, camera) {
    for (const entry of this.animated) {
      if (!entry.material) continue;
      if (entry.uniforms.uTime) entry.uniforms.uTime.value = time;
      if (entry.uniforms.uCameraPosition && camera) {
        entry.uniforms.uCameraPosition.value.copy(camera.position);
      }
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const material of new Set(this.materials.values())) material.dispose();
    this.materials.clear();
    this.animated.clear();
  }
}

export function createLavaMaterial(textures, variant = 'river') {
  const set = textures?.get?.('lava') || textures?.get?.('basalt');
  const flow = variant === 'rift' ? [0.05, 0.7] : variant === 'cracked' ? [0.16, 0.08] : [0.08, 0.34];
  const uniforms = shaderUniforms({
    uFlow: { value: new THREE.Vector2(flow[0], flow[1]) },
    uVariant: { value: variant === 'rift' ? 2 : variant === 'cracked' ? 1 : 0 },
    uLavaBoost: { value: variant === 'rift' ? 1.1 : 0.9 }
  });

  const material = new THREE.MeshStandardMaterial({
    color: variant === 'cracked' ? 0x35150e : 0x24100b,
    roughness: 0.52,
    metalness: 0.06,
    emissive: new THREE.Color(0xff2705),
    emissiveIntensity: RENDER_TUNING.lavaEmissiveIntensity,
    envMapIntensity: 0.28
  });
  applyTextureSet(material, set, { normalScale: 1.45, aoMapIntensity: 0.7 });
  material.userData.uniforms = uniforms;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHfLavaWorld;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvHfLavaWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHfLavaWorld;
uniform float uTime;
uniform vec2 uFlow;
uniform float uVariant;
uniform float uLavaBoost;
${GLSL_NOISE}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
vec3 hfP = vHfLavaWorld * vec3(0.38, 0.72, 0.38);
hfP.xz += uFlow * uTime;
float hfLarge = hfFbm3(hfP);
float hfSmall = hfFbm3(hfP * 3.35 - vec3(uTime * 0.1, 0.0, uTime * 0.14));
float hfFlowHeat = hfLarge * 0.78 + hfSmall * 0.38;
float hfHeat = smoothstep(0.34, 0.72, hfFlowHeat);
float hfCrust = smoothstep(0.43, 0.64, hfFbm3(hfP * 0.62 + vec3(17.0, 3.0, 9.0)));
float hfCrack = smoothstep(0.64, 0.82, abs(hfSmall - 0.5) * 2.0 + hfHeat * 0.35);
float hfPulse = 0.9 + sin(uTime * 1.65 + hfLarge * 9.0) * 0.1;
vec3 hfDeep = vec3(0.34, 0.006, 0.001);
vec3 hfOrange = vec3(2.45, 0.24, 0.008);
vec3 hfGold = vec3(4.0, 1.05, 0.055);
vec3 hfLava = mix(hfDeep, hfOrange, hfHeat);
hfLava = mix(hfLava, hfGold, pow(hfHeat, 3.4) * 0.7);
vec3 hfCrustGlow = vec3(0.065, 0.004, 0.001) * (0.5 + hfCrack);
totalEmissiveRadiance = mix(hfLava, hfCrustGlow, hfCrust * 0.86) * hfPulse * uLavaBoost;
vec3 hfRock = mix(vec3(0.009, 0.006, 0.005), vec3(0.045, 0.021, 0.012), hfSmall);
diffuseColor.rgb = mix(vec3(0.08, 0.012, 0.003), hfRock, hfCrust * 0.9);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float hfRoughNoise = hfFbm3(vHfLavaWorld * 0.65 + vec3(uTime * 0.02, 7.0, 0.0));
roughnessFactor = clamp(roughnessFactor + hfRoughNoise * 0.28 - 0.05, 0.22, 0.96);`
      );
    material.userData.shader = shader;
  };
  material.customProgramCacheKey = () => `hellforge-lava-crust-v2-${variant}`;
  return material;
}

export function createFleshMaterial(textures) {
  const uniforms = shaderUniforms({
    uPulseSpeed: { value: 2.15 },
    uPulseAmount: { value: 0.035 }
  });
  const material = new THREE.MeshStandardMaterial({
    color: 0x8f3134,
    roughness: 0.48,
    metalness: 0.02,
    emissive: 0x310006,
    emissiveIntensity: 0.8,
    envMapIntensity: 0.55
  });
  applyTextureSet(material, textures?.get?.('flesh'), { normalScale: 1.35, aoMapIntensity: 1 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform float uPulseSpeed;\nuniform float uPulseAmount;\nvarying vec3 vHfFleshWorld;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float hfBeat = pow(0.5 + 0.5 * sin(uTime * uPulseSpeed + position.y * 2.4), 5.0);
transformed += normal * (sin(uTime * 1.3 + position.x * 3.0) * 0.35 + hfBeat) * uPulseAmount;
vHfFleshWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vHfFleshWorld;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float hfVeinPulse = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(uTime * 2.15 + vHfFleshWorld.y * 1.7), 4.0);
totalEmissiveRadiance *= 0.65 + hfVeinPulse * 1.5;
totalEmissiveRadiance += vec3(0.12, 0.001, 0.004) * hfVeinPulse;`
      );
    material.userData.shader = shader;
  };
  material.customProgramCacheKey = () => 'hellforge-flesh-v1';
  material.userData.uniforms = uniforms;
  return material;
}

export function createSkyFireMaterial() {
  const uniforms = shaderUniforms({
    uIntensity: { value: RENDER_TUNING.skyIntensity },
    uResolution: { value: new THREE.Vector2(1, 1) }
  });
  const material = new THREE.ShaderMaterial({
    name: 'skyFire',
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */`
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vDirection;
      ${GLSL_NOISE}
      void main() {
        vec3 d = normalize(vDirection);
        float horizon = pow(clamp(1.0 - abs(d.y + 0.08), 0.0, 1.0), 3.0);
        vec3 p = d * 4.2;
        p.xz += uTime * vec2(0.017, -0.011);
        float clouds = hfFbm3(p + vec3(0.0, uTime * 0.018, 0.0));
        float detail = hfFbm3(p * 3.0 - vec3(uTime * 0.025, 0.0, 0.0));
        float fire = smoothstep(0.36, 0.8, clouds * 0.78 + detail * 0.36 + horizon * 0.28);
        vec3 zenith = vec3(0.055, 0.006, 0.012);
        vec3 smoke = vec3(0.19, 0.018, 0.009);
        vec3 flame = vec3(2.8, 0.31, 0.018);
        vec3 hot = vec3(5.2, 1.45, 0.18);
        vec3 color = mix(zenith, smoke, horizon + clouds * 0.28);
        color = mix(color, flame, fire * (0.42 + horizon * 0.58));
        color = mix(color, hot, pow(fire, 4.0) * horizon);
        vec3 sunDirection = normalize(vec3(-0.42, 0.19, -0.88));
        float sun = pow(max(dot(d, sunDirection), 0.0), 460.0);
        float sunHalo = pow(max(dot(d, sunDirection), 0.0), 18.0);
        color += vec3(7.0, 2.0, 0.32) * sun + vec3(0.8, 0.1, 0.01) * sunHalo;
        float highCloud = smoothstep(0.5, 0.79, detail) * smoothstep(-0.1, 0.65, d.y);
        color *= 1.0 - highCloud * 0.55;
        gl_FragColor = vec4(color * uIntensity, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  material.userData.uniforms = uniforms;
  return material;
}

function createPanelMaterial(color, phase = 0) {
  const uniforms = shaderUniforms({
    uPanelColor: { value: new THREE.Color(color) },
    uPanelPhase: { value: phase }
  });
  const material = new THREE.MeshStandardMaterial({
    color: 0x172027,
    roughness: 0.34,
    metalness: 0.68,
    emissive: color,
    emissiveIntensity: RENDER_TUNING.panelEmissiveIntensity
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uPanelColor;\nuniform float uPanelPhase;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float hfScan = pow(0.5 + 0.5 * sin(uTime * 2.2 + uPanelPhase + vViewPosition.y * 4.0), 6.0);
float hfFault = step(0.035, fract(sin(floor(uTime * 17.0 + uPanelPhase) * 91.73) * 43758.5));
totalEmissiveRadiance = uPanelColor * (1.25 + hfScan * 2.2) * mix(0.18, 1.0, hfFault);`
      );
  };
  material.customProgramCacheKey = () => `hellforge-panel-${phase.toFixed(2)}`;
  material.userData.uniforms = uniforms;
  return material;
}

function createForceFieldMaterial(color = 0x55ccff) {
  const uniforms = shaderUniforms({
    uColor: { value: new THREE.Color(color) },
    uOpacity: { value: 0.52 }
  });
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        float edge = pow(1.0 - abs(vUv.x * 2.0 - 1.0), 0.35) * pow(1.0 - abs(vUv.y * 2.0 - 1.0), 0.35);
        float scan = pow(0.5 + 0.5 * sin(vWorld.y * 19.0 - uTime * 8.0), 14.0);
        float grid = pow(0.5 + 0.5 * sin(vUv.x * 85.0), 24.0) * 0.22;
        float flicker = 0.84 + 0.16 * sin(uTime * 31.0 + vWorld.x);
        float alpha = (0.12 + scan * 0.65 + grid) * edge * uOpacity * flicker;
        gl_FragColor = vec4(uColor * (1.4 + scan * 2.0), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  material.userData.uniforms = uniforms;
  return material;
}

function createPortalMaterial() {
  const uniforms = shaderUniforms({
    uIntensity: { value: 1 }
  });
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      uniform float uTime;
      uniform float uIntensity;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vUv - 0.5;
        float r = length(p);
        float rays = pow(0.5 + 0.5 * sin(atan(p.y, p.x) * 19.0 + uTime * 2.0), 5.0);
        float n = hfFbm3(vec3(vUv * 6.0, uTime * 0.18));
        float core = smoothstep(0.72, 0.03, r);
        vec3 color = mix(vec3(1.0, 0.47, 0.12), vec3(1.0, 0.96, 0.78), core);
        float alpha = clamp(core * 1.5 + rays * (1.0 - r) * 0.24 + n * 0.18, 0.0, 1.0);
        gl_FragColor = vec4(color * (2.0 + core * 7.0) * uIntensity, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  material.userData.uniforms = uniforms;
  return material;
}

export function createMaterialLibrary(textures) {
  const library = new MaterialLibrary(textures);

  library.standard('metal', 'metal', { color: 0xb9c4ca, roughness: 0.42, metalness: 0.96 });
  library.standard('blackMetal', 'metal', { color: 0x323940, roughness: 0.38, metalness: 0.92 }, { normalScale: 0.65 });
  library.standard('paintedMetal', 'paintedMetal', { color: 0x9eb7c3, roughness: 0.48, metalness: 0.72 });
  library.standard('grating', 'grating', { color: 0x8d969b, roughness: 0.54, metalness: 0.9 }, { normalScale: 1.15 });
  library.standard('concrete', 'concrete', { color: 0xa7a39b, roughness: 0.91, metalness: 0.02 }, { normalScale: 1.15 });
  library.standard('basalt', 'basalt', { color: 0x81716c, roughness: 0.86, metalness: 0.03, emissive: 0x1f0300, emissiveIntensity: 0.35 }, { normalScale: 1.4 });
  library.standard('scorched', 'scorched', { color: 0x69605b, roughness: 0.95, metalness: 0.08 }, { normalScale: 1.25 });
  library.standard('bone', 'bone', { color: 0xd6c6a1, roughness: 0.67, metalness: 0 }, { normalScale: 1.15 });
  library.standard('hotMetal', 'hotMetal', { color: 0xa18370, roughness: 0.47, metalness: 0.9, emissive: 0xff2704, emissiveIntensity: 0.72 });
  library.standard('rubber', 'scorched', { color: 0x141719, roughness: 0.82, metalness: 0.02 }, { normalScale: 0.45, metalnessMap: null });
  library.standard('brass', 'metal', { color: 0xb68032, roughness: 0.31, metalness: 1 }, { normalScale: 0.45 });
  library.standard('armour', 'paintedMetal', { color: 0x67757a, roughness: 0.35, metalness: 0.86 });
  library.standard('bruteArmour', 'metal', { color: 0x4a4546, roughness: 0.36, metalness: 0.93 }, { normalScale: 1.2 });
  library.standard('demonFlesh', 'flesh', { color: 0x9e463b, roughness: 0.53, metalness: 0.01 }, { normalScale: 1.05 });
  library.standard('demonHide', 'flesh', { color: 0x4e2324, roughness: 0.7, metalness: 0 }, { normalScale: 1.3 });
  library.standard('skullBone', 'bone', { color: 0xbda57d, roughness: 0.58, metalness: 0.02 });

  const flesh = createFleshMaterial(textures);
  library.add('flesh', flesh);
  library.track(flesh, flesh.userData.uniforms, 'flesh');

  for (const variant of ['river', 'cracked', 'rift']) {
    const lava = createLavaMaterial(textures, variant);
    const name = variant === 'river' ? 'lava' : `lava_${variant}`;
    library.add(name, lava);
    library.track(lava, lava.userData.uniforms, 'lava');
  }

  const panelBlue = createPanelMaterial(0x36cfff, 0);
  const panelOrange = createPanelMaterial(0xff571e, 2.7);
  const panelRed = createPanelMaterial(0xff1608, 5.1);
  library.add('panel', panelBlue);
  library.add('panelBlue', panelBlue);
  library.add('panelOrange', panelOrange);
  library.add('panelRed', panelRed);
  for (const panel of [panelBlue, panelOrange, panelRed]) library.track(panel, panel.userData.uniforms, 'panel');

  const glow = (name, color, intensity = 5) => {
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(0.13),
      emissive: color,
      emissiveIntensity: intensity,
      roughness: 0.26,
      metalness: 0.15,
      toneMapped: true
    });
    return library.add(name, material);
  };
  glow('eye', 0xff3b08, RENDER_TUNING.eyeEmissiveIntensity);
  glow('eyeOrange', 0xffa51f, 8);
  glow('eyeBlue', 0x3bdcff, 6);
  glow('emissiveCyan', 0x38d9ff, 4.5);
  glow('emissiveOrange', 0xff4d12, 5);
  glow('emissiveRed', 0xff1608, 5.5);
  glow('emissiveGreen', 0x44ff88, 4);
  glow('emissiveWhite', 0xfff1d2, 7);
  glow('reactorCore', 0x28cfff, 6);
  glow('plasmaCell', 0x1cbcff, 4.8);

  library.add('lightWhite', new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 4.1, 3.5), toneMapped: false }));
  library.add('spark', new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 1.6, 0.3), vertexColors: true, toneMapped: false }));
  library.add('blood', new THREE.MeshStandardMaterial({ color: 0x5d0007, roughness: 0.31, metalness: 0.05 }));
  library.add('gore', new THREE.MeshStandardMaterial({ color: 0x781019, roughness: 0.46, metalness: 0.02 }));

  const field = createForceFieldMaterial();
  library.add('forceField', field);
  library.track(field, field.userData.uniforms, 'field');
  const portal = createPortalMaterial();
  library.add('portal', portal);
  library.track(portal, portal.userData.uniforms, 'portal');

  library.add('glass', new THREE.MeshPhysicalMaterial({
    color: 0x7395a4,
    roughness: 0.14,
    metalness: 0.12,
    transmission: 0.25,
    thickness: 0.12,
    transparent: true,
    opacity: 0.68,
    envMapIntensity: 1.1
  }));

  const decal = (name, color, emissive = 0x000000, opacity = 0.9) => library.add(name, new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: emissive ? 1.5 : 0,
    roughness: 0.94,
    metalness: 0,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4
  }));
  decal('decalBullet', 0x100e0d);
  decal('decalScorch', 0x160a05, 0x240300, 0.94);
  decal('decalPlasma', 0x071d27, 0x087d9e, 0.86);
  decal('decalBlood', 0x4d0006, 0x000000, 0.9);

  return library;
}

export function updateMaterials(library, time, camera) {
  library?.update?.(time, camera);
}