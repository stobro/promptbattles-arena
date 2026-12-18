// HOME BY SIX — renderer, light rig and post chain.
//
// HDR scene (MSAA, soft shadows from one sun) -> bloom -> final pass (shock waves, heat haze,
// grade, vignette, grain) -> output pass (ACES tone mapping, sRGB).
// The Gfx constructor also paints the textures and builds the material library.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CFG } from '../data/config.js';
import { clamp, damp } from '../core/engine.js';
import { FINAL_PASS } from './shaders.js';
import { initTextures } from './textures.js';
import { initMaterials, setRim } from './materials.js';

const BLOOM_GAIN = 0.55;
const MAX_PIXELS = 4.6e6;
const SAMPLES = { high: 4, medium: 2, low: 0 };
const SHADOW = { halfW: 30, halfH: 24, dist: 70, z: -3 };
const SHOCK_LIFE = 0.9;

const DEFAULT_RIG = {
  sunColor: 0xffd2a0, sunDir: [-0.38, 0.66, 0.64], sunIntensity: 3.3,
  sky: 0xa8c8ff, ground: 0x8a5fa8, hemi: 1.15,
  rimColor: 0xffa040, rimStrength: 1.5, rimDir: [0.55, 0.3, -0.78],
  fog: 0xe6b8d6, fogNear: 28, fogFar: 300,
  exposure: 1.05, bloom: 0.7, fill: 0.5, env: 0.6,
  grade: { tint: 0xfff3e2, saturation: 1.14, contrast: 1.06, vignette: 0.3 },
  heat: 0.35
};

const ENV_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const ENV_FRAG = /* glsl */ `
uniform vec3 uSky;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uRimDir;
uniform vec3 uRimColor;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 col = mix(uHorizon, uSky, smoothstep(0.0, 0.7, d.y));
  col = mix(col, uGround, 1.0 - smoothstep(-0.5, 0.0, d.y));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * (pow(s, 40.0) * 6.0 + pow(s, 6.0) * 0.6);
  float r = max(dot(d, normalize(uRimDir)), 0.0);
  col += uRimColor * pow(r, 10.0) * 2.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

const _right = new THREE.Vector3();
const _upv = new THREE.Vector3();
const _focus = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

function toVec3(out, v) {
  if (!v) return out;
  if (Array.isArray(v)) out.set(v[0], v[1], v[2]);
  else out.copy(v);
  if (out.lengthSq() < 1e-8) out.set(0, 1, 0);
  return out.normalize();
}

export class Gfx {
  constructor(canvas) {
    if (!canvas) throw new Error('Gfx: no canvas');
    this.canvas = canvas;
    const st = canvas.style;
    st.display = 'block';
    st.position = 'fixed';
    st.left = '0';
    st.top = '0';
    st.width = '100vw';
    st.height = '100vh';

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = DEFAULT_RIG.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(DEFAULT_RIG.fog, 1);
    this.renderer = renderer;

    this.quality = CFG.quality.start;
    this.tier = CFG.quality.tiers[this.quality];
    this.width = 1;
    this.height = 1;
    this.aspect = 1;
    this.pixelRatio = 1;
    this.frameMs = 16.7;

    initTextures(renderer.capabilities.getMaxAnisotropy());
    initMaterials();

    // ---- scene and camera
    const C = CFG.camera;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(DEFAULT_RIG.fog);
    this.scene.fog = new THREE.Fog(DEFAULT_RIG.fog, DEFAULT_RIG.fogNear, DEFAULT_RIG.fogFar);
    this.camera = new THREE.PerspectiveCamera(C.fov, 4 / 3, C.near, C.far);
    this.camera.position.set(0, 2.4, 14);
    this.camera.lookAt(0, 1.5, 0);

    // ---- lights
    this.hemi = new THREE.HemisphereLight(DEFAULT_RIG.sky, DEFAULT_RIG.ground, DEFAULT_RIG.hemi);
    this.sun = new THREE.DirectionalLight(DEFAULT_RIG.sunColor, DEFAULT_RIG.sunIntensity);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(this.tier.shadowSize, this.tier.shadowSize);
    sh.camera.left = -SHADOW.halfW;
    sh.camera.right = SHADOW.halfW;
    sh.camera.top = SHADOW.halfH;
    sh.camera.bottom = -SHADOW.halfH;
    sh.camera.near = 1;
    sh.camera.far = SHADOW.dist * 2;
    sh.camera.updateProjectionMatrix();
    sh.bias = -0.0005;
    sh.normalBias = 0.04;
    this.rimLight = new THREE.DirectionalLight(DEFAULT_RIG.rimColor, 1.1);
    this.fill = new THREE.DirectionalLight(0xffffff, DEFAULT_RIG.fill);
    this.fill.position.set(0.25, 0.4, 1);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.rimLight, this.fill);

    this._lights = [];
    for (let i = 0; i < CFG.fx.lightPool; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 12, 2);
      light.position.set(0, -100, 0);
      this.scene.add(light);
      this._lights.push({ light, peak: 0, life: 0, age: 0 });
    }

    // ---- post chain
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: SAMPLES[this.quality] || 0 });
    this.composer = new EffectComposer(renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(4, 4), DEFAULT_RIG.bloom * BLOOM_GAIN, 0.55, 1.0);
    this.finalPass = new ShaderPass(FINAL_PASS);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.finalPass);
    this.composer.addPass(this.outputPass);
    this.fu = this.finalPass.uniforms;

    // ---- image-based light, rebuilt per light rig and cached
    this._pmrem = new THREE.PMREMGenerator(renderer);
    this._envScene = new THREE.Scene();
    this._envMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: ENV_VERT,
      fragmentShader: ENV_FRAG,
      uniforms: {
        uSky: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() },
        uRimDir: { value: new THREE.Vector3(0, 0, -1) }, uRimColor: { value: new THREE.Color() }
      }
    });
    this._envScene.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), this._envMat));
    this._envCache = new Map();
    this._envKey = '';

    // ---- state
    this.rig = Object.assign({}, DEFAULT_RIG);
    this._sunDir = new THREE.Vector3();
    this._rimDir = new THREE.Vector3();
    this._focusX = 0;
    this._focusY = 0;
    this._shocks = [];
    for (let i = 0; i < CFG.fx.maxShocks; i++) this._shocks.push({ pos: new THREE.Vector3(), strength: 0, speed: 0, age: 0, live: false });
    this._tint = new THREE.Color(0xffffff);
    this._flash = 0;
    this._flashColor = new THREE.Color(0xffffff);
    this._flashDecay = 7;
    this._fade = 0;
    this._fadeColor = new THREE.Color(0x000000);
    this._heat = 0;
    this._heatTarget = 0;
    this._slowmo = 0;
    this._slowmoTarget = 0;
    this._hurt = 0;
    this._real = 0;
    this._lastT = 0;
    this._winW = -1;
    this._winH = -1;
    this._dpr = -1;
    this._accMs = 0;
    this._accN = 0;
    this._settle = CFG.quality.settleFrames;
    this._ceiling = CFG.quality.order.length - 1;
    this._qualityFns = [];

    this.resize();
    this.setLightRig(DEFAULT_RIG);
  }

  // ---------------------------------------------------------------- size and quality
  resize() {
    const w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    const dpr = window.devicePixelRatio || 1;
    let pr = Math.min(dpr, this.tier.pixelRatio);
    pr = Math.max(0.5, Math.min(pr, Math.sqrt(MAX_PIXELS / (w * h))));
    this._winW = window.innerWidth;
    this._winH = window.innerHeight;
    this._dpr = dpr;
    this.width = w;
    this.height = h;
    this.aspect = w / h;
    this.pixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    const pw = Math.max(2, Math.round(w * pr)), ph = Math.max(2, Math.round(h * pr));
    const bs = this.tier.bloomScale / 0.5;
    if (Math.abs(bs - 1) > 0.01) this.bloomPass.setSize(Math.round(pw * bs), Math.round(ph * bs));
    this.fu.uResolution.value.set(pw, ph);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  setQuality(name) {
    const tier = CFG.quality.tiers[name];
    if (!tier || name === this.quality) return;
    this.quality = name;
    this.tier = tier;
    this.renderer.shadowMap.enabled = !!tier.shadows;
    const sh = this.sun.shadow;
    if (sh.mapSize.x !== tier.shadowSize) {
      sh.mapSize.set(tier.shadowSize, tier.shadowSize);
      if (sh.map) {
        sh.map.dispose();
        sh.map = null;
      }
    }
    const samples = SAMPLES[name] || 0;
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt.samples !== samples) {
        rt.samples = samples;
        rt.dispose();
      }
    }
    this.resize();
    this._settle = CFG.quality.settleFrames;
    this._accMs = 0;
    this._accN = 0;
    for (let i = 0; i < this._qualityFns.length; i++) this._qualityFns[i](tier, name);
  }

  // fn(tier, name) is called whenever the quality tier changes (particles scale their counts).
  onQuality(fn) {
    this._qualityFns.push(fn);
  }

  // Feed it every frame time; it steps the quality tier down when the frame rate sags.
  adaptQuality(frameMs) {
    if (!(frameMs > 0) || frameMs > 250) return;             // tab switch or breakpoint
    if (this._settle > 0) {
      this._settle--;
      return;
    }
    const Q = CFG.quality;
    this._accMs += Math.min(frameMs, 100);
    this._accN++;
    if (this._accN < Q.sampleFrames) return;
    const avg = this._accMs / this._accN;
    this._accMs = 0;
    this._accN = 0;
    this.frameMs = avg;
    const i = Q.order.indexOf(this.quality);
    if (avg > Q.dropMs && i > 0) {
      this._ceiling = i - 1;                                 // do not bounce back up
      this.setQuality(Q.order[i - 1]);
    } else if (avg < Q.raiseMs && i < this._ceiling) {
      this.setQuality(Q.order[i + 1]);
    }
  }

  // ---------------------------------------------------------------- light rig
  // Accepts a level's `light` record (or any part of one); missing fields keep their value.
  setLightRig(rig = {}) {
    const r = Object.assign(this.rig, rig);
    toVec3(this._sunDir, r.sunDir);
    toVec3(this._rimDir, r.rimDir);
    this.sun.color.setHex(r.sunColor);
    this.sun.intensity = r.sunIntensity;
    this.hemi.color.setHex(r.sky);
    this.hemi.groundColor.setHex(r.ground);
    this.hemi.intensity = r.hemi;
    this.rimLight.color.setHex(r.rimColor);
    this.rimLight.intensity = 0.75 * r.rimStrength;
    this.rimLight.position.copy(this._rimDir).multiplyScalar(50);
    this.fill.color.setHex(r.sky).lerp(_white, 0.6);
    this.fill.intensity = r.fill;
    setRim(r.rimColor, r.rimStrength, this._rimDir);
    this.scene.fog.color.setHex(r.fog);
    this.scene.fog.near = r.fogNear;
    this.scene.fog.far = r.fogFar;
    this.scene.background.setHex(r.fog);
    this.renderer.setClearColor(r.fog, 1);
    this.renderer.toneMappingExposure = r.exposure;
    this.bloomPass.strength = r.bloom * BLOOM_GAIN;
    this.scene.environmentIntensity = r.env;
    if (rig.grade) this.setGrade(rig.grade);
    if (rig.heat !== undefined) this.setHeat(rig.heat);
    this._updateEnv();
    this._updateShadow();
  }

  _updateEnv() {
    const r = this.rig;
    const d = this._sunDir, b = this._rimDir;
    const key = [r.sky, r.ground, r.fog, r.sunColor, r.rimColor, d.x.toFixed(2), d.y.toFixed(2), d.z.toFixed(2), b.x.toFixed(2), b.z.toFixed(2)].join('|');
    if (key === this._envKey) return;
    let rt = this._envCache.get(key);
    if (!rt) {
      const u = this._envMat.uniforms;
      u.uSky.value.setHex(r.sky);
      u.uHorizon.value.setHex(r.fog).lerp(_c.setHex(r.sunColor), 0.35);
      u.uGround.value.setHex(r.ground).multiplyScalar(0.6);
      u.uSunDir.value.copy(d);
      u.uSunColor.value.setHex(r.sunColor);
      u.uRimDir.value.copy(b);
      u.uRimColor.value.setHex(r.rimColor);
      try {
        rt = this._pmrem.fromScene(this._envScene, 0.035, 0.1, 100);
      } catch (err) {
        console.warn('[gfx] environment light unavailable:', err);
        return;
      }
      this._envCache.set(key, rt);
      if (this._envCache.size > 10) {
        const oldest = this._envCache.keys().next().value;
        if (oldest !== key) {
          this._envCache.get(oldest).dispose();
          this._envCache.delete(oldest);
        }
      }
    }
    this._envKey = key;
    this.scene.environment = rt.texture;
  }

  // The shadow frustum follows the action. Snapped to shadow texels so that edges do not swim.
  setShadowFocus(x, y) {
    this._focusX = x;
    this._focusY = y;
  }

  _updateShadow() {
    const d = this._sunDir;
    _right.crossVectors(_up, d);
    if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
    _right.normalize();
    _upv.crossVectors(d, _right).normalize();
    _focus.set(this._focusX, this._focusY, SHADOW.z);
    const size = this.sun.shadow.mapSize.x;
    const tx = (SHADOW.halfW * 2) / size, ty = (SHADOW.halfH * 2) / size;
    const a = _focus.dot(_right), b = _focus.dot(_upv);
    _focus.addScaledVector(_right, Math.round(a / tx) * tx - a);
    _focus.addScaledVector(_upv, Math.round(b / ty) * ty - b);
    this.sun.target.position.copy(_focus);
    this.sun.position.copy(_focus).addScaledVector(d, SHADOW.dist);
    this.sun.target.updateMatrixWorld();
    this.fill.position.set(_focus.x + 4, _focus.y + 8, 20);
    this.fill.target.position.set(_focus.x, _focus.y, 0);
    this.fill.target.updateMatrixWorld();
    this.rimLight.position.copy(_focus).addScaledVector(this._rimDir, 50);
    this.rimLight.target.position.copy(_focus);
    this.rimLight.target.updateMatrixWorld();
  }

  // ---------------------------------------------------------------- effects
  // A short-lived point light for muzzle flashes and explosions.
  flashLight(pos, colorHex = 0xffc060, intensity = 30, durSec = 0.2) {
    let best = this._lights[0];
    for (let i = 0; i < this._lights.length; i++) {
      const s = this._lights[i];
      if (s.life <= 0) {
        best = s;
        break;
      }
      if (s.light.intensity < best.light.intensity) best = s;
    }
    best.light.position.set(pos.x, pos.y, pos.z !== undefined ? pos.z : 0.5);
    best.light.color.setHex(colorHex);
    best.light.distance = clamp(4 + Math.sqrt(intensity) * 2.2, 6, 45);
    best.light.intensity = intensity;
    best.peak = intensity;
    best.life = Math.max(0.02, durSec);
    best.age = 0;
  }

  // A screen-space refraction ring expanding from a world position at `speed` m/s.
  addShock(worldPos, strength = 1, speed = 18) {
    let slot = this._shocks[0];
    for (let i = 0; i < this._shocks.length; i++) {
      const s = this._shocks[i];
      if (!s.live) {
        slot = s;
        break;
      }
      if (s.age > slot.age) slot = s;
    }
    slot.pos.set(worldPos.x, worldPos.y, worldPos.z !== undefined ? worldPos.z : 0);
    slot.strength = strength;
    slot.speed = speed;
    slot.age = 0;
    slot.live = true;
  }

  setHeat(amount) {
    this._heatTarget = Math.max(0, amount);
  }

  // A full-screen flash that fades by itself.
  setFlash(v, colorHex = 0xffffff, decay = 7) {
    this._flash = Math.max(0, v);
    this._flashColor.setHex(colorHex);
    this._flashDecay = decay;
  }

  // Holds the picture mixed towards a colour (0..1) until set back to 0: for fade cuts.
  setFade(v, colorHex = 0x000000) {
    this._fade = clamp(v, 0, 1);
    this._fadeColor.setHex(colorHex);
  }

  setGrade(g = {}) {
    if (g.tint !== undefined) this._tint.setHex(g.tint);
    if (g.saturation !== undefined) this.fu.uSaturation.value = g.saturation;
    if (g.contrast !== undefined) this.fu.uContrast.value = g.contrast;
    if (g.vignette !== undefined) this.fu.uVignette.value = g.vignette;
    if (g.grain !== undefined) this.fu.uGrain.value = g.grain;
  }

  setSlowmoLook(v) {
    this._slowmoTarget = clamp(v, 0, 1);
  }

  // Red at the edges of the screen; fades by itself.
  setHurt(v) {
    this._hurt = clamp(v, 0, 1);
  }

  setBloom(strength) {
    this.rig.bloom = strength;
    this.bloomPass.strength = strength * BLOOM_GAIN;
  }

  setExposure(v) {
    this.rig.exposure = v;
    this.renderer.toneMappingExposure = v;
  }

  // Compiles the shaders of everything in the scene now, instead of on first sight.
  warm() {
    try {
      this.renderer.compile(this.scene, this.camera);
    } catch (err) {
      /* optional */
    }
  }

  // ---------------------------------------------------------------- frame
  // realDt: real seconds since the last frame. timeSec: game time (lights and shock waves follow
  // it, so they linger in slow motion); omitted, real time is used.
  render(realDt = 1 / 60, timeSec) {
    const dpr = window.devicePixelRatio || 1;
    if (window.innerWidth !== this._winW || window.innerHeight !== this._winH || dpr !== this._dpr) this.resize();
    if (!(realDt >= 0)) realDt = 0;
    if (realDt > 0.1) realDt = 0.1;
    this._real += realDt;
    const t = typeof timeSec === 'number' ? timeSec : this._real;
    let gdt = t - this._lastT;
    this._lastT = t;
    if (!(gdt >= 0) || gdt > 0.25) gdt = 0;
    const fxDt = Math.max(Math.min(gdt, 0.1), realDt * 0.15);
    const u = this.fu;

    // pooled lights
    for (let i = 0; i < this._lights.length; i++) {
      const s = this._lights[i];
      if (s.life <= 0) continue;
      s.age += fxDt;
      const k = 1 - s.age / s.life;
      if (k <= 0) {
        s.life = 0;
        s.light.intensity = 0;
      } else {
        s.light.intensity = s.peak * k * k;
      }
    }

    // shock waves, projected to the screen
    const cam = this.camera;
    cam.updateMatrixWorld();
    const tanHalf = Math.tan((cam.fov * Math.PI) / 360);
    const shockU = u.uShock.value;
    for (let i = 0; i < shockU.length; i++) {
      const s = this._shocks[i];
      const out = shockU[i];
      if (!s || !s.live) {
        out.set(0, 0, 0, 0);
        continue;
      }
      s.age += fxDt;
      const k = 1 - s.age / SHOCK_LIFE;
      _v2.copy(s.pos).applyMatrix4(cam.matrixWorldInverse);
      const depth = -_v2.z;
      if (k <= 0 || depth < 0.2) {
        if (k <= 0) s.live = false;
        out.set(0, 0, 0, 0);
        continue;
      }
      _v.copy(s.pos).project(cam);
      const viewH = 2 * depth * tanHalf;
      out.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5, (0.3 + s.speed * s.age) / viewH, s.strength * Math.pow(k, 1.5));
    }

    // screen effects
    this._flash *= Math.exp(-realDt * this._flashDecay);
    if (this._flash < 0.002) this._flash = 0;
    this._heat = damp(this._heat, this.tier.haze ? this._heatTarget : 0, 4, realDt);
    this._slowmo = damp(this._slowmo, this._slowmoTarget, 10, realDt);
    if (this._hurt > 0) this._hurt = Math.max(0, this._hurt - realDt * 2.2);
    const f = this._flash, fd = this._fade;
    const fc = this._flashColor, dc = this._fadeColor;
    u.uFlashColor.value.setRGB(fc.r * f + dc.r * fd, fc.g * f + dc.g * fd, fc.b * f + dc.b * fd);
    u.uFlash.value = f > 0 || fd > 0 ? 1 : 0;
    u.uTint.value.copy(this._tint).multiplyScalar(1 - fd);
    u.uHeat.value = this._heat;
    u.uSlowmo.value = this._slowmo < 0.002 ? 0 : this._slowmo;
    u.uHurt.value = this._hurt;
    u.uTime.value = this._real % 3600;

    this._updateShadow();
    this.composer.render(realDt);
  }

  dispose() {
    this._envCache.forEach((rt) => rt.dispose());
    this._envCache.clear();
    this._pmrem.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}

const _white = new THREE.Color(0xffffff);
const _c = new THREE.Color();