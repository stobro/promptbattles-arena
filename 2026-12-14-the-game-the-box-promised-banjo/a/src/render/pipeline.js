import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

import { clamp, damp, lerp, saturate } from '../core/math.js';
import { QUALITY, COLORS } from '../data/game.js';
import { getStage } from '../data/route.js';

const SCREEN_VERTEX = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const DOWNSAMPLE_FRAGMENT = `
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  uniform float uThreshold;
  uniform float uKnee;
  uniform float uExtract;

  varying vec2 vUv;

  vec3 sampleHDR(vec2 uv) {
    return min(texture2D(tSource, uv).rgb, vec3(48.0));
  }

  void main() {
    vec2 d = uTexel;
    vec3 color = sampleHDR(vUv) * 0.25;

    color += sampleHDR(vUv + vec2( d.x, d.y)) * 0.125;
    color += sampleHDR(vUv + vec2(-d.x, d.y)) * 0.125;
    color += sampleHDR(vUv + vec2( d.x,-d.y)) * 0.125;
    color += sampleHDR(vUv + vec2(-d.x,-d.y)) * 0.125;

    color += sampleHDR(vUv + vec2( d.x * 1.6, 0.0)) * 0.0625;
    color += sampleHDR(vUv + vec2(-d.x * 1.6, 0.0)) * 0.0625;
    color += sampleHDR(vUv + vec2(0.0,  d.y * 1.6)) * 0.0625;
    color += sampleHDR(vUv + vec2(0.0, -d.y * 1.6)) * 0.0625;

    if (uExtract > 0.5) {
      float brightness = max(color.r, max(color.g, color.b));
      float knee = max(0.0001, uKnee);
      float soft = clamp(brightness - uThreshold + knee, 0.0, 2.0 * knee);
      soft = soft * soft / (4.0 * knee);

      float contribution = max(soft, brightness - uThreshold);
      color *= contribution / max(brightness, 0.0001);
    }

    gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
  }
`;

const UPSAMPLE_FRAGMENT = `
  uniform sampler2D tFine;
  uniform sampler2D tCoarse;
  uniform vec2 uTexel;
  uniform float uSpread;
  uniform float uMix;

  varying vec2 vUv;

  void main() {
    vec2 d = uTexel * uSpread;

    vec3 c = texture2D(tCoarse, vUv).rgb * 4.0;

    c += texture2D(tCoarse, vUv + vec2( d.x, 0.0)).rgb * 2.0;
    c += texture2D(tCoarse, vUv + vec2(-d.x, 0.0)).rgb * 2.0;
    c += texture2D(tCoarse, vUv + vec2(0.0,  d.y)).rgb * 2.0;
    c += texture2D(tCoarse, vUv + vec2(0.0, -d.y)).rgb * 2.0;

    c += texture2D(tCoarse, vUv + vec2( d.x, d.y)).rgb;
    c += texture2D(tCoarse, vUv + vec2(-d.x, d.y)).rgb;
    c += texture2D(tCoarse, vUv + vec2( d.x,-d.y)).rgb;
    c += texture2D(tCoarse, vUv + vec2(-d.x,-d.y)).rgb;

    c *= 0.0625;

    vec3 fine = texture2D(tFine, vUv).rgb;
    gl_FragColor = vec4(mix(fine, c, uMix), 1.0);
  }
`;

const FINISH_FRAGMENT = `
  uniform sampler2D tDiffuse;
  uniform sampler2D tBloom;
  uniform vec2 uResolution;
  uniform vec2 uDirection;
  uniform vec2 uFocus;
  uniform vec3 uFlashColor;

  uniform float uTime;
  uniform float uBloom;
  uniform float uSmear;
  uniform float uChromatic;
  uniform float uDistortion;
  uniform float uVignette;
  uniform float uGrain;
  uniform float uFlash;
  uniform float uContrast;

  varying vec2 vUv;

  float interleavedNoise(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  vec2 safeUV(vec2 p) {
    vec2 halfPixel = vec2(0.5) / uResolution;
    return clamp(p, halfPixel, 1.0 - halfPixel);
  }

  vec3 sceneColor(vec2 uv) {
    return texture2D(tDiffuse, safeUV(uv)).rgb;
  }

  void main() {
    vec2 centered = vUv * 2.0 - 1.0;
    float r2 = dot(centered, centered);

    // Negative edge correction keeps all four screen corners covered.
    vec2 lens = centered *
      (1.0 + uDistortion * (r2 - 2.0));

    vec2 uv = lens * 0.5 + 0.5;

    vec2 focusDelta = uv - uFocus;
    focusDelta.x *= uResolution.x / max(1.0, uResolution.y);

    float away = smoothstep(0.14, 0.78, length(focusDelta));
    float edge = smoothstep(0.18, 1.72, r2);

    vec3 center = sceneColor(uv);
    vec3 color = center;

    if (uSmear > 0.001) {
      vec2 velocity = uDirection * uSmear *
        (0.00045 + away * 0.0067 + edge * 0.0048);

      vec3 trailing =
        sceneColor(uv - velocity * 0.34) * 0.32 +
        sceneColor(uv - velocity * 0.84) * 0.24 +
        sceneColor(uv - velocity * 1.55) * 0.19 +
        sceneColor(uv - velocity * 2.38) * 0.15 +
        sceneColor(uv - velocity * 3.42) * 0.10;

      color = mix(color, trailing,
        clamp(uSmear * (0.045 + away * 0.24 + edge * 0.16), 0.0, 0.53));
    }

    vec2 separation = centered * (0.00015 + uChromatic * edge * 0.00145);

    if (uChromatic > 0.001) {
      float red = sceneColor(uv + separation).r;
      float blue = sceneColor(uv - separation).b;

      color.r = mix(color.r, red, 0.40);
      color.b = mix(color.b, blue, 0.40);
    }

    vec3 bloom = texture2D(tBloom, safeUV(uv)).rgb;
    color += bloom * uBloom;

    // Very bright glows retain a cool outer halo without whitening faces.
    color += bloom * vec3(0.018, 0.026, 0.046) *
      smoothstep(0.8, 4.5, dot(bloom, vec3(0.25, 0.6, 0.15)));

    color *= 1.0 - uVignette * smoothstep(0.35, 2.03, r2);
    color += uFlashColor * uFlash;

    float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = mix(vec3(luminance), color, uContrast);

    gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>

    float noise = interleavedNoise(
      gl_FragCoord.xy + vec2(floor(uTime * 32.0), floor(uTime * 23.0))
    ) - 0.5;

    gl_FragColor.rgb += noise * uGrain;
    gl_FragColor.a = 1.0;
  }
`;

function target(width, height, type, name) {
  const result = new THREE.WebGLRenderTarget(
    Math.max(1, Math.round(width)),
    Math.max(1, Math.round(height)),
    {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false
    }
  );

  result.texture.name = name;
  result.texture.colorSpace = THREE.LinearSRGBColorSpace;
  return result;
}

function fullscreenMaterial(name, fragmentShader, uniforms, toneMapped = false) {
  const material = new THREE.ShaderMaterial({
    name,
    uniforms,
    vertexShader: SCREEN_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    transparent: false,
    blending: THREE.NoBlending,
    toneMapped
  });

  return material;
}

class FinishPass extends Pass {
  constructor(options = {}) {
    super();

    this.type = options.type ?? THREE.HalfFloatType;
    this.levels = clamp(Math.floor(options.levels ?? 4), 2, 6);
    this.bloomScale = options.bloomScale ?? 0.5;
    this.width = 1;
    this.height = 1;
    this.needsSwap = true;

    this.down = [];
    this.up = [];

    for (let i = 0; i < this.levels; i++) {
      this.down.push(target(1, 1, this.type, `Bloom • down ${i}`));
      if (i < this.levels - 1) {
        this.up.push(target(1, 1, this.type, `Bloom • up ${i}`));
      }
    }

    this.downMaterial = fullscreenMaterial(
      'Selective highlight extraction',
      DOWNSAMPLE_FRAGMENT,
      {
        tSource: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uThreshold: { value: options.threshold ?? 1.03 },
        uKnee: { value: options.knee ?? 0.38 },
        uExtract: { value: 1 }
      }
    );

    this.upMaterial = fullscreenMaterial(
      'Wide optical diffusion',
      UPSAMPLE_FRAGMENT,
      {
        tFine: { value: null },
        tCoarse: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uSpread: { value: options.spread ?? 1.14 },
        uMix: { value: 0.62 }
      }
    );

    this.uniforms = {
      tDiffuse: { value: null },
      tBloom: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uDirection: { value: new THREE.Vector2(1, 0) },
      uFocus: { value: new THREE.Vector2(0.3, 0.5) },
      uFlashColor: { value: new THREE.Color(0xffdfae) },
      uTime: { value: 0 },
      uBloom: { value: options.bloom ?? 0.48 },
      uSmear: { value: 0 },
      uChromatic: { value: options.chromatic ?? 0.14 },
      uDistortion: { value: options.distortion ?? 0.008 },
      uVignette: { value: options.vignette ?? 0.145 },
      uGrain: { value: options.grain ?? 0.008 },
      uFlash: { value: 0 },
      uContrast: { value: options.saturation ?? 1.035 }
    };

    this.material = fullscreenMaterial(
      'Nine More Minutes • film finish',
      FINISH_FRAGMENT,
      this.uniforms,
      true
    );

    this.quad = new FullScreenQuad(this.material);
    this.disposed = false;
  }

  setSize(width, height) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));

    this.uniforms.uResolution.value.set(this.width, this.height);

    let w = Math.max(1, Math.round(this.width * this.bloomScale));
    let h = Math.max(1, Math.round(this.height * this.bloomScale));

    for (let i = 0; i < this.levels; i++) {
      this.down[i].setSize(w, h);
      this.up[i]?.setSize(w, h);

      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
    }
  }

  render(renderer, writeBuffer, readBuffer) {
    if (this.disposed) return;

    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    try {
      this.quad.material = this.downMaterial;

      const down = this.downMaterial.uniforms;
      let input = readBuffer;

      for (let i = 0; i < this.levels; i++) {
        down.tSource.value = input.texture;
        down.uTexel.value.set(1 / input.width, 1 / input.height);
        down.uExtract.value = i === 0 ? 1 : 0;

        renderer.setRenderTarget(this.down[i]);
        this.quad.render(renderer);

        input = this.down[i];
      }

      this.quad.material = this.upMaterial;
      const up = this.upMaterial.uniforms;

      let coarse = this.down[this.levels - 1];

      for (let i = this.levels - 2; i >= 0; i--) {
        up.tFine.value = this.down[i].texture;
        up.tCoarse.value = coarse.texture;
        up.uTexel.value.set(1 / coarse.width, 1 / coarse.height);
        up.uMix.value = i === 0 ? 0.56 : 0.65;

        renderer.setRenderTarget(this.up[i]);
        this.quad.render(renderer);

        coarse = this.up[i];
      }

      this.uniforms.tDiffuse.value = readBuffer.texture;
      this.uniforms.tBloom.value = coarse.texture;

      this.quad.material = this.material;

      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      if (this.clear) renderer.clear();

      this.quad.render(renderer);
    } finally {
      renderer.autoClear = oldAutoClear;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    for (const item of this.down) item.dispose();
    for (const item of this.up) item.dispose();

    this.downMaterial.dispose();
    this.upMaterial.dispose();
    this.material.dispose();
    this.quad.dispose();
  }
}

export function createFinishPass(options = {}) {
  return new FinishPass(options);
}

export function chooseQuality(renderer, viewport = {}) {
  const caps = renderer.capabilities;
  const gl = renderer.getContext();

  const width = viewport.width ??
    (typeof window !== 'undefined' ? window.innerWidth : 1440);

  const height = viewport.height ??
    (typeof window !== 'undefined' ? window.innerHeight : 1080);

  const dpr = viewport.dpr ??
    (typeof window !== 'undefined' ? window.devicePixelRatio : 1);

  const memory = typeof navigator !== 'undefined'
    ? navigator.deviceMemory ?? 8 : 8;

  const cores = typeof navigator !== 'undefined'
    ? navigator.hardwareConcurrency ?? 8 : 8;

  const hdr = renderer.extensions.has('EXT_color_buffer_float');
  const maxSamples = gl.getParameter(gl.MAX_SAMPLES) ?? 0;
  const maxTextures = caps.maxTextures ?? 16;
  const maxSize = caps.maxTextureSize ?? 4096;

  let level = 2;

  if (!hdr || maxTextures < 16 || maxSize < 4096 ||
    memory <= 2 || cores <= 3) {
    level = 0;
  } else if (memory <= 4 || cores <= 5 || maxSize < 8192 ||
    width * height * dpr * dpr > 7200000) {
    level = 1;
  }

  const name = ['low', 'medium', 'high'][level];
  const profile = QUALITY.profiles[name];

  return {
    ...profile,
    name,
    level,
    hdr,
    maxSamples,
    dpr: Math.min(dpr || 1, profile.dpr, QUALITY.maxDPR),
    resolutionScale: profile.scale,
    maxPixels: level === 0 ? 1450000 :
      level === 1 ? 2350000 : QUALITY.maxPixels,
    adaptive: true
  };
}

function configureQuality(renderer, viewport, requested) {
  const automatic = chooseQuality(renderer, viewport);
  let result = automatic;

  if (typeof requested === 'string' && QUALITY.profiles[requested]) {
    result = {
      ...automatic,
      ...QUALITY.profiles[requested],
      name: requested,
      resolutionScale: QUALITY.profiles[requested].scale
    };
  } else if (typeof requested === 'number') {
    const key = ['low', 'medium', 'high'][clamp(Math.floor(requested), 0, 2)];

    result = {
      ...automatic,
      ...QUALITY.profiles[key],
      name: key,
      resolutionScale: QUALITY.profiles[key].scale
    };
  } else if (requested && typeof requested === 'object') {
    result = {
      ...automatic,
      ...requested,
      resolutionScale: requested.resolutionScale ??
        requested.scale ?? automatic.resolutionScale
    };
  }

  result.hdr = automatic.hdr && result.hdr !== false;
  return result;
}

function makeLights(scene, quality) {
  const hemisphere = new THREE.HemisphereLight(0xbecbff, 0x543344, 1.12);
  hemisphere.name = 'Sky • blue bounce';
  scene.add(hemisphere);

  const key = new THREE.DirectionalLight(0xffc388, 2.55);
  key.name = 'Porch • warm key';
  key.position.set(-3.4, 4.7, 3.8);
  key.castShadow = true;

  key.shadow.mapSize.setScalar(quality.shadowSize);
  key.shadow.camera.left = -2.25;
  key.shadow.camera.right = 2.25;
  key.shadow.camera.top = 2.3;
  key.shadow.camera.bottom = -2.3;
  key.shadow.camera.near = 0.45;
  key.shadow.camera.far = 15;
  key.shadow.bias = -0.00016;
  key.shadow.normalBias = 0.009;
  key.shadow.radius = 2.1;
  key.shadow.camera.updateProjectionMatrix();

  scene.add(key, key.target);

  const fill = new THREE.DirectionalLight(0x7faaff, 1.47);
  fill.position.set(4.2, 1.9, 3.7);
  fill.name = 'Space • cool fill';
  scene.add(fill, fill.target);

  const rim = new THREE.DirectionalLight(0x8ce6ff, 2.83);
  rim.position.set(2.4, 2.85, -3.2);
  rim.name = 'Space • hair edge';
  scene.add(rim, rim.target);

  const lamp = new THREE.PointLight(COLORS.lamp, 5.1, 3.65, 2);
  lamp.name = 'Porch • hurricane lantern';
  lamp.position.set(-0.78, 0.87, 0.65);
  scene.add(lamp);

  const impact = new THREE.PointLight(0xffad69, 0, 4.4, 2);
  impact.name = 'Combat • reflected flash';
  scene.add(impact);

  return {
    hemisphere,
    ambient: hemisphere,
    key,
    fill,
    rim,
    lamp,
    impact
  };
}

function copyPosition(out, source) {
  if (!source) return false;

  if (source.isObject3D) {
    source.getWorldPosition(out);
    return true;
  }

  if (Array.isArray(source) || ArrayBuffer.isView(source)) {
    out.set(source[0] ?? 0, source[1] ?? 0, source[2] ?? 0);
    return true;
  }

  if (Number.isFinite(source.x) &&
    Number.isFinite(source.y) &&
    Number.isFinite(source.z ?? 0)) {
    out.set(source.x, source.y, source.z ?? 0);
    return true;
  }

  return false;
}

export function createPipeline(canvas, options = {}) {
  if (!canvas) throw new TypeError('createPipeline requires a canvas.');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: false,
    antialias: false,
    stencil: false,
    depth: true,
    premultipliedAlpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = options.exposure ?? 1.05;
  renderer.setClearColor(0x171b40, 1);
  renderer.setPixelRatio(1);

  renderer.shadowMap.enabled = options.shadows !== false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = true;

  renderer.info.autoReset = false;
  renderer.sortObjects = true;

  const viewport = {
    width: options.width ?? canvas.clientWidth ??
      (typeof window !== 'undefined' ? window.innerWidth : 1440),
    height: options.height ?? canvas.clientHeight ??
      (typeof window !== 'undefined' ? window.innerHeight : 1080),
    dpr: options.dpr ??
      (typeof window !== 'undefined' ? window.devicePixelRatio : 1)
  };

  viewport.width = Math.max(1, viewport.width);
  viewport.height = Math.max(1, viewport.height);

  const quality = configureQuality(renderer, viewport, options.quality);

  if (options.adaptive != null) quality.adaptive = Boolean(options.adaptive);

  const scene = new THREE.Scene();
  scene.name = 'Nine More Minutes';
  scene.background = new THREE.Color(0x171b40);
  scene.fog = new THREE.FogExp2(0x55365c, 0.0065);

  const camera = new THREE.PerspectiveCamera(
    36,
    viewport.width / viewport.height,
    0.035,
    options.far ?? 1800
  );

  camera.name = 'Editorial camera';
  camera.position.set(0.95, 1.22, 4.75);
  camera.lookAt(0, 0.88, 0);
  camera.updateMatrixWorld();

  const lights = makeLights(scene, quality);
  const type = quality.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;

  const mainTarget = new THREE.WebGLRenderTarget(1, 1, {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
    samples: 0
  });

  mainTarget.texture.name = 'Cinematic scene • linear HDR';
  mainTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;

  const composer = new EffectComposer(renderer, mainTarget);
  composer.setPixelRatio(1);

  const scenePass = new RenderPass(scene, camera);
  scenePass.clear = true;

  const finish = createFinishPass({
    type,
    levels: quality.level === 0 ? 3 : quality.level === 1 ? 4 : 5,
    bloomScale: quality.bloomScale,
    threshold: quality.hdr ? 1.04 : 0.73,
    knee: quality.hdr ? 0.39 : 0.18,
    bloom: quality.hdr ? 0.5 : 0.27,
    grain: quality.level === 0 ? 0.0055 : 0.008
  });

  composer.addPass(scenePass);
  composer.addPass(finish);
  composer.renderToScreen = true;

  const heroPosition = new THREE.Vector3();
  const lampPosition = new THREE.Vector3();
  const keyOffset = new THREE.Vector3(-3.4, 4.7, 3.8);
  const fillOffset = new THREE.Vector3(4.2, 1.9, 3.7);
  const rimOffset = new THREE.Vector3(2.4, 2.85, -3.2);
  const lampOffset = new THREE.Vector3(-0.78, 0.04, 0.64);

  const keyColor = new THREE.Color();
  const ambientColor = new THREE.Color();
  const desiredRim = new THREE.Color();

  let scale = quality.resolutionScale;
  let pixelWidth = 1;
  let pixelHeight = 1;
  let effectiveDPR = 1;

  let activeEnvironment = null;
  let baseExposure = options.exposure ?? 1.05;
  let baseBloom = quality.hdr ? 0.5 : 0.27;

  let downTime = 0;
  let upTime = 0;
  let adaptationCooldown = 1.4;
  let lastRenderTime = 0;
  let lastFrameCost = 1000 / 60;
  let gpuLost = false;
  let disposed = false;
  let renderedFrames = 0;

  const metrics = {
    width: 1,
    height: 1,
    dpr: 1,
    scale,
    frameCost: 1000 / 60,
    fps: 60,
    calls: 0,
    triangles: 0,
    points: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    frames: 0,
    hdr: quality.hdr,
    level: quality.level
  };

  function applySize(force = false) {
    const nativeDPR = Math.min(
      viewport.dpr || 1,
      quality.dpr ?? QUALITY.maxDPR,
      QUALITY.maxDPR
    );

    const maxPixels = quality.maxPixels ?? QUALITY.maxPixels;

    const maxDPR = Math.sqrt(
      maxPixels / Math.max(1, viewport.width * viewport.height)
    );

    effectiveDPR = Math.min(nativeDPR, maxDPR) * scale;

    const maxTexture = renderer.capabilities.maxTextureSize;

    const w = clamp(
      Math.round(viewport.width * effectiveDPR), 1, maxTexture
    );

    const h = clamp(
      Math.round(viewport.height * effectiveDPR), 1, maxTexture
    );

    if (!force && pixelWidth === w && pixelHeight === h) return;

    pixelWidth = w;
    pixelHeight = h;

    renderer.setSize(w, h, false);
    composer.setSize(w, h);

    quality.resolutionScale = scale;
    quality.effectiveDPR = effectiveDPR;

    metrics.width = w;
    metrics.height = h;
    metrics.dpr = effectiveDPR;
    metrics.scale = scale;
  }

  function resize(width, height, dpr) {
    if (typeof width === 'object') {
      const size = width;
      width = size.width;
      height = size.height;
      dpr = size.dpr ?? size.pixelRatio;
    }

    viewport.width = Math.max(1, Math.round(width ?? viewport.width));
    viewport.height = Math.max(1, Math.round(height ?? viewport.height));
    viewport.dpr = clamp(dpr ?? viewport.dpr ?? 1, 0.5, 4);

    camera.aspect = viewport.width / viewport.height;
    camera.updateProjectionMatrix();

    applySize();

    downTime = 0;
    upTime = 0;
    adaptationCooldown = 0.65;

    return viewport;
  }

  function setEnvironment(environment) {
    if (!environment) return;

    const palette = environment.palette ?? environment;
    activeEnvironment = environment;

    keyColor.set(palette.key ?? 0xffba73);
    keyColor.lerp(new THREE.Color(0xffdfb4), 0.28);
    lights.key.color.copy(keyColor);

    lights.fill.color.set(palette.fill ?? 0x759dff);
    desiredRim.set(palette.rim ?? 0x8ee9ff);
    lights.rim.color.copy(desiredRim);

    ambientColor.set(palette.ambient ?? 0x8982aa);
    ambientColor.lerp(lights.fill.color, 0.28);

    lights.hemisphere.color.copy(ambientColor);
    lights.hemisphere.groundColor.set(palette.shadow ?? 0x352344);

    if (scene.fog) {
      scene.fog.color.set(palette.fog ?? 0x55365c);
      scene.fog.density = environment.fogDensity ?? 0.0065;
    }

    if (scene.background?.isColor) {
      scene.background.set(palette.sky ?? 0x171b40);
    }

    baseExposure = (environment.exposure ?? 1.05) *
      (options.exposureMultiplier ?? 1);

    baseBloom = (quality.hdr ? 0.48 : 0.25) *
      (environment.bloom ?? 1);
  }

  function adapt(dt, cost, enabled) {
    if (!quality.adaptive || !enabled || !Number.isFinite(cost)) return;
    if (dt <= 0 || dt > 0.2 || cost > 125) return;

    adaptationCooldown = Math.max(0, adaptationCooldown - dt);
    if (adaptationCooldown > 0) return;

    if (cost > QUALITY.downThresholdMS) {
      downTime += dt;
      upTime = 0;
    } else if (cost < QUALITY.upThresholdMS ||
      (cost < 16.9 && scale < quality.scale && renderedFrames > 240)) {
      upTime += dt;
      downTime = Math.max(0, downTime - dt * 2);
    } else {
      downTime = Math.max(0, downTime - dt);
      upTime = Math.max(0, upTime - dt);
    }

    let next = scale;

    if (downTime >= QUALITY.downDelay) {
      next -= QUALITY.scaleStep * (cost > 30 ? 1.7 : 1);
    } else if (upTime >= QUALITY.upDelay) {
      next += QUALITY.scaleStep;
    } else {
      return;
    }

    downTime = 0;
    upTime = 0;

    next = clamp(next, QUALITY.minScale, QUALITY.maxScale);

    if (Math.abs(next - scale) > 0.001) {
      scale = next;
      applySize();
      adaptationCooldown = next < metrics.scale ? 1.1 : 1.4;
    }
  }

  function update(frame = {}, cameraState = {}) {
    if (disposed) return;

    const dt = Math.min(
      0.15,
      Math.max(0, frame.frameDelta ?? frame.delta ?? frame.dt ?? 1 / 60)
    );

    const t = frame.presentationTime ?? frame.time ??
      frame.simulationTime ?? lastRenderTime;

    lastRenderTime = t;

    const presentation = frame.presentation ?? frame;
    const shot = cameraState.shot ?? presentation.shot ?? {};
    const flight = Math.max(0,
      presentation.flight ?? frame.flight ?? cameraState.flight ?? 0
    );

    const speed = saturate(frame.speedNormalized ??
      cameraState.speedNormalized ?? flight);

    const shake = saturate(cameraState.trauma ??
      cameraState.shake ?? 0);

    const portrait = Boolean(
      presentation.portrait ||
      shot.kind === 'portrait' ||
      shot.kind === 'closeup'
    );

    const anchors = frame.anchors ?? cameraState.anchors ?? {};

    if (!copyPosition(heroPosition,
      cameraState.heroPosition ??
      anchors.heroFocus ??
      anchors.hero ??
      frame.heroPosition)) {
      heroPosition.set(0, 0.86, 0);
    }

    lights.key.position.copy(heroPosition).add(keyOffset);
    lights.fill.position.copy(heroPosition).add(fillOffset);
    lights.rim.position.copy(heroPosition).add(rimOffset);

    lights.key.target.position.copy(heroPosition);
    lights.fill.target.position.copy(heroPosition);
    lights.rim.target.position.copy(heroPosition);

    if (!copyPosition(lampPosition,
      anchors.lantern ??
      anchors.lamp ??
      frame.lampPosition ??
      cameraState.lampPosition)) {
      lampPosition.copy(heroPosition).add(lampOffset);
    }

    lights.lamp.position.copy(lampPosition);

    const flicker = Math.sin(t * 14.3) * 0.025 +
      Math.sin(t * 21.7 + 0.7) * 0.016 +
      Math.sin(t * 7.8) * 0.026;

    lights.lamp.intensity = (portrait ? 4.8 : 4.25) *
      (1 + flicker) * (frame.lampIntensity ?? 1);

    lights.key.intensity = portrait ? 2.65 : 2.87;
    lights.fill.intensity = portrait ? 1.38 : 1.62;
    lights.rim.intensity = 2.65 + speed * 0.73;
    lights.hemisphere.intensity = portrait ? 1.17 : 1.28;

    const flash = saturate(
      frame.flash ?? cameraState.flash ?? presentation.flash ?? 0
    );

    const impact = frame.impactLight ?? cameraState.impactLight;

    if (impact?.position) {
      copyPosition(lights.impact.position, impact.position);
      lights.impact.color.set(impact.color ?? 0xffac67);
      lights.impact.intensity = clamp(impact.intensity ?? 0, 0, 22);
    } else {
      lights.impact.intensity = damp(
        lights.impact.intensity, flash * 8, 22, dt
      );

      lights.impact.position.copy(heroPosition);
      lights.impact.position.x += 1.5;
      lights.impact.position.z += 0.65;
    }

    const uniforms = finish.uniforms;

    const smear = clamp(
      (cameraState.smear ?? shot.smear ?? 0) +
      speed * 0.095 +
      shake * 0.12,
      0, 1.45
    );

    uniforms.uTime.value = t;
    uniforms.uSmear.value = portrait && shot.kind !== 'closeup'
      ? 0 : smear;

    uniforms.uChromatic.value = 0.085 + smear * 0.51 + shake * 0.21;
    uniforms.uDistortion.value = portrait ? 0.003 : 0.006 + smear * 0.006;
    uniforms.uVignette.value = portrait ? 0.13 : 0.15;
    uniforms.uBloom.value = baseBloom + flash * 0.13;
    uniforms.uFlash.value = flash * 0.19;

    if (frame.flashColor != null) {
      uniforms.uFlashColor.value.set(frame.flashColor);
    }

    const focus = cameraState.heroScreen ??
      cameraState.screen ?? shot.screen;

    if (focus) {
      const x = focus.x ?? focus[0] ?? 0.3;
      const y = focus.y ?? focus[1] ?? 0.5;
      uniforms.uFocus.value.set(clamp(x, 0, 1), clamp(1 - y, 0, 1));
    }

    const direction = cameraState.screenDirection ??
      cameraState.flightDirection;

    if (direction) {
      const x = direction.x ?? direction[0] ?? 1;
      const y = direction.y ?? direction[1] ?? 0;
      uniforms.uDirection.value.set(x, y);

      if (uniforms.uDirection.value.lengthSq() < 0.0001) {
        uniforms.uDirection.value.set(1, 0);
      } else {
        uniforms.uDirection.value.normalize();
      }
    } else {
      const angle = cameraState.flightAngle ?? 0;
      uniforms.uDirection.value.set(Math.cos(angle), Math.sin(angle));
    }

    const desiredExposure = baseExposure *
      (portrait ? 1.035 : 1) *
      (frame.exposure ?? 1);

    renderer.toneMappingExposure = damp(
      renderer.toneMappingExposure,
      desiredExposure,
      5.8,
      dt
    );

    const cost = frame.frameCost ?? frame.clock?.frameCost;

    if (Number.isFinite(cost)) {
      lastFrameCost = lerp(lastFrameCost, cost, 0.25);
      adapt(dt, lastFrameCost, !frame.paused && !frame.loading);
    }
  }

  function render(frame = {}) {
    if (disposed || gpuLost) return;

    const dt = frame.frameDelta ?? frame.delta ?? frame.dt ?? 1 / 60;

    renderer.info.reset();
    composer.render(Math.max(0, Math.min(dt, 0.15)));

    renderedFrames++;

    const info = renderer.info;

    metrics.calls = info.render.calls;
    metrics.triangles = info.render.triangles;
    metrics.points = info.render.points;
    metrics.geometries = info.memory.geometries;
    metrics.textures = info.memory.textures;
    metrics.programs = info.programs?.length ?? 0;
    metrics.frameCost = lastFrameCost;
    metrics.fps = 1000 / Math.max(1, lastFrameCost);
    metrics.frames = renderedFrames;
  }

  function warmup(root = scene) {
    if (disposed || gpuLost) return Promise.resolve();

    root.updateWorldMatrix?.(true, true);
    camera.updateMatrixWorld(true);

    if (typeof renderer.compileAsync === 'function') {
      return renderer.compileAsync(root, camera, scene);
    }

    renderer.compile(root, camera, scene);
    return Promise.resolve();
  }

  function getMetrics() {
    return { ...metrics };
  }

  function onContextLost(event) {
    event.preventDefault();
    gpuLost = true;
    options.onContextLost?.();
  }

  function onContextRestored() {
    gpuLost = false;
    applySize(true);
    adaptationCooldown = 1.8;
    options.onContextRestored?.();
  }

  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  function dispose() {
    if (disposed) return;
    disposed = true;

    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);

    lights.key.shadow.map?.dispose();
    lights.key.shadow.mapPass?.dispose();

    scenePass.dispose?.();
    finish.dispose();
    composer.dispose();

    renderer.renderLists.dispose();
    renderer.dispose();
  }

  setEnvironment({
    palette: getStage(1).palette,
    exposure: options.exposure ?? 1.06,
    fogDensity: 0.0065
  });

  resize(viewport.width, viewport.height, viewport.dpr);

  return {
    renderer,
    scene,
    camera,
    lights,
    quality,
    resize,
    setEnvironment,
    update,
    render,
    warmup,
    getMetrics,
    dispose,
    composer,
    finish,
    viewport,
    get environment() { return activeEnvironment; },
    get resolutionScale() { return scale; },
    get contextLost() { return gpuLost; }
  };
}