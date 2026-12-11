// ============================================================================
// src/render/materials.js
// Material library for Hellforge Station. Every surface material is created
// once, on demand, from the procedural texture sets in textures.js (or a
// hand-built shader) and cached by name. World builders, entity builders and
// the weapon view all pull materials through MaterialLib.get(name). main.js
// warms every name during load, so nothing here is built for the first time
// while the game is running.
//
// Also owns the animated materials: the flowing lava ShaderMaterial (fetches
// shaders/lava.frag), the pulsing flesh growths, the shimmering foundry water
// (asset-kit water normals) and emissive panel/light strip materials whose
// intensities breathe with the shared clock in update(time).
//
// Weapon materials are real PBR finishes: blued steel, painted orange enamel
// (gunaccent — no longer an emissive glow, so rifle parts never read as
// floating lamps), matte-black sight furniture and polymer grips, plus a
// small warm gunLed emissive for ammo counters / charge gauges / muzzle rings.
// Gun metal reflections are deliberately restrained: the venice-sunset IBL
// is gold-tinted, and at full strength it turned every barrel into polished
// brass — the low env intensities keep the steel reading as steel. The matte
// furniture (polymer grips, wooden stocks) keeps an even lower env intensity:
// it sits centimetres from the lens, and stronger reflections plus bloom
// clipped it into pale white planks on screen.
// ============================================================================

import * as THREE from 'three';
import { TUNING, COLORS } from '../data/tuning.js';
import {
  makeMetal, makeGrating, makeConcrete, makeBasalt, makeFlesh, makeBone,
} from './textures.js';

const WATER_NORMALS_URL =
  'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r180/examples/textures/waternormals.jpg';

// Fallback lava fragment used until shaders/lava.frag arrives over fetch().
// Same varyings/uniforms contract so swapping is seamless.
const LAVA_FALLBACK_FRAG = /* glsl */`
precision highp float;
uniform float uTime;
uniform float uFlow;
uniform float uHeat;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  float g = 0.5 + 0.5 * sin(vUv.x * 12.0 + vUv.y * 9.0 + uTime);
  vec3 c = mix(vec3(0.9, 0.2, 0.03), vec3(1.0, 0.7, 0.3), g) * 2.0 * uHeat;
  gl_FragColor = vec4(c, 1.0);
}`;

// Shared vertex stage for the lava shader (world pos + normal + fog).
const LAVA_VERT = /* glsl */`
#include <fog_pars_vertex>
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

export class MaterialLib {
  constructor(renderer, envMap) {
    this.renderer = renderer;
    this.envMap = envMap;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.cache = new Map();
    this.clock = { value: 0 };
    this.fleshMats = [];        // pulse-tinted each update
    this.breathers = [];        // { mat, base, amp, rate, phase }
    this.waterNormal = null;
    this._lavaFrag = null;
    this._lavaMat = null;
    this._loadLavaShader();
    this._loadWaterNormals();
  }

  // ------------------------------------------------------------- fetching --
  async _loadLavaShader() {
    try {
      const res = await fetch('shaders/lava.frag');
      if (!res.ok) throw new Error('lava.frag HTTP ' + res.status);
      let src = await res.text();
      // Wire scene fog into the fetched shader: declare fog pars after the
      // precision statement and apply the fog mix at the end of main().
      src = src.replace(
        'precision highp float;',
        'precision highp float;\n#include <fog_pars_fragment>');
      // The fetched shader ends with "gl_FragColor = vec4(color * edgeMask, 1.0);\n}"
      // inside main — append the fog chunk before main's closing brace.
      const closeIdx = src.lastIndexOf('}');
      src = src.slice(0, closeIdx) + '\n  #include <fog_fragment>\n' + src.slice(closeIdx);
      this._lavaFrag = src;
      if (this._lavaMat) {
        this._lavaMat.fragmentShader = src;
        this._lavaMat.needsUpdate = true;
      }
    } catch (err) {
      // Fallback shader stays active; the game keeps running regardless.
      console.warn('[MaterialLib] lava.frag unavailable, using fallback:', err);
    }
  }

  _loadWaterNormals() {
    const loader = new THREE.TextureLoader();
    loader.load(WATER_NORMALS_URL, (tex) => {
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = this.maxAniso;
      this.waterNormal = tex;
      if (this._waterMat) {
        this._waterMat.normalMap = tex;
        this._waterMat.normalScale.set(0.45, 0.45);
        this._waterMat.needsUpdate = true;
      }
    }, undefined, () => {
      // Offline / blocked CDN: the pool stays a flat glossy mirror. Fine.
      this.waterNormal = null;
    });
  }

  // ------------------------------------------------------------- helpers --
  _rep(set, rx, ry) {
    for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap']) {
      const t = set[key];
      if (!t) continue;
      t.repeat.set(rx, ry);
      t.anisotropy = this.maxAniso;
      // AO would otherwise demand a second UV channel; bind it to uv0.
      if (key === 'aoMap') t.channel = 0;
    }
    return set;
  }

  _std(set, opts = {}) {
    const m = new THREE.MeshStandardMaterial({
      color: opts.color ?? 0xffffff,
      metalness: opts.metalness ?? 0.0,
      roughness: opts.roughness ?? 1.0, // roughnessMap multiplies this
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 1,
      emissiveMap: opts.emissiveMap ?? null,
      transparent: opts.transparent ?? false,
      opacity: opts.opacity ?? 1,
      side: opts.side ?? THREE.FrontSide,
      envMap: this.envMap,
      envMapIntensity: opts.envIntensity ??
        (opts.metalness > 0.5
          ? TUNING.render.envIntensityMetal
          : TUNING.render.envIntensityRough),
      aoMapIntensity: opts.aoIntensity ?? 0.9,
    });
    if (set) {
      m.map = set.map;
      m.normalMap = set.normalMap;
      m.roughnessMap = set.roughnessMap;
      m.aoMap = set.aoMap;
    }
    if (opts.normalScale) m.normalScale.set(opts.normalScale, opts.normalScale);
    return m;
  }

  /** Emissive light-strip materials (panels, warning strips, exit shaft). */
  _glow(colorHex, intensity, opts = {}) {
    const m = new THREE.MeshStandardMaterial({
      color: opts.baseColor ?? 0x0a0c0e,
      emissive: new THREE.Color(colorHex),
      emissiveIntensity: intensity,
      roughness: 0.4,
      metalness: 0.1,
      envMap: this.envMap,
      envMapIntensity: TUNING.render.envIntensityRough,
    });
    return m;
  }

  // ---------------------------------------------------------------- lava --
  _buildLava() {
    const uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uFlow: { value: 1 },
        uHeat: { value: 1 },
      },
    ]);
    // UniformsUtils.merge clones values; keep live references we animate.
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: LAVA_VERT,
      fragmentShader: this._lavaFrag ?? LAVA_FALLBACK_FRAG,
      fog: true,
      // Ribbons may be wound either way; the melt must always be visible.
      side: THREE.DoubleSide,
    });
    this._lavaMat = mat;
    return mat;
  }

  // ------------------------------------------------------------ factory ---
  _make(name) {
    switch (name) {
      // --------------------------------------------- architectural surfaces --
      case 'metal': {          // brushed steel floors / machinery shells
        const set = this._rep(makeMetal(256), 3, 3);
        return this._std(set, { metalness: 0.82, normalScale: 1.1 });
      }
      case 'grating': {        // walkway grating floors (corridor, catwalks)
        const set = this._rep(makeGrating(256), 2.4, 2.4);
        return this._std(set, { metalness: 0.78, normalScale: 1.4 });
      }
      case 'panelWall': {      // clean sci-fi concrete panel walls
        const set = this._rep(makeConcrete(256), 2, 1);
        return this._std(set, { metalness: 0.05, normalScale: 1.0 });
      }
      case 'concrete': {
        const set = this._rep(makeConcrete(256), 2, 2);
        return this._std(set, { metalness: 0.05, normalScale: 1.0 });
      }
      case 'basalt': {         // volcanic rock (foundry / breach floors, walls)
        const set = this._rep(makeBasalt(256), 2.2, 2.2);
        return this._std(set, { metalness: 0.04, normalScale: 1.5 });
      }
      case 'fusedWall': {      // station wall half-consumed by the breach
        const set = this._rep(makeBasalt(256), 2.2, 2.2);
        return this._std(set, {
          color: 0xb9a49a, metalness: 0.06, normalScale: 1.6,
          emissive: new THREE.Color(COLORS.lavaMid),
          emissiveIntensity: 0.4,
          emissiveMap: set.roughnessMap, // glowing seams follow the crack field
          aoIntensity: 1.1,
        });
      }
      case 'flesh': {          // pulsing growths; albedo doubles as emissive mask
        const set = this._rep(makeFlesh(256), 1.6, 1.6);
        const m = this._std(set, {
          metalness: 0.05, roughness: 1.0, normalScale: 1.7,
          emissive: new THREE.Color(COLORS.fleshPulse),
          emissiveIntensity: 0.55,
          emissiveMap: set.map,
          aoIntensity: 1.15,
        });
        m.userData.baseEmissive = 0.55;
        this.fleshMats.push(m);
        return m;
      }
      case 'bone': {
        const set = this._rep(makeBone(256), 1.4, 1.4);
        return this._std(set, { metalness: 0.02, normalScale: 1.3 });
      }

      // ------------------------------------------------------------ fluids --
      case 'lava':
        return this._buildLava();
      case 'water': {          // shimmering flood pools in the foundry
        // Reflections restrained: at full strength the gold-tinted IBL
        // turned the pools into sheets of pale wash across the arena floor.
        const m = new THREE.MeshStandardMaterial({
          color: 0x0d1418,
          metalness: 0.35,
          roughness: 0.12,
          transparent: true,
          opacity: 0.86,
          envMap: this.envMap,
          envMapIntensity: 0.7,
        });
        if (this.waterNormal) {
          m.normalMap = this.waterNormal;
          m.normalScale.set(0.45, 0.45);
        }
        this._waterMat = m;
        return m;
      }

      // -------------------------------------------------- emissive fixtures --
      case 'panelGlow':        // clean cyan light strips
        return this._glow(COLORS.panelGlow, 1.5);
      case 'panelGlowDim':
        return this._glow(COLORS.panelGlowDim, 1.3);
      case 'warning':          // hazard-orange machine slots
        return this._glow(COLORS.warning, 2.0);
      case 'lavaCrustGlow':    // dull ember strip for vein edges
        return this._glow(COLORS.lavaMid, 1.2);
      case 'portalPad':       // teleport pads: a quiet ember ring, not a
        return this._glow(COLORS.lavaMid, 0.3, { baseColor: 0x0d0705 });
      case 'fireball':
        return this._glow(COLORS.fireball, 3.2, { baseColor: 0x1a0802 });
      case 'exitLight': {     // blinding shaft through the breach exit door
        return this._glow(COLORS.exitLight, TUNING.doors.exitGlowIntensity / 60);
      }

      // -------------------------------------------------- weapon materials --
      case 'gunmetal': {
        const set = this._rep(makeMetal(128), 1, 1);
        return this._std(set, {
          color: 0x59616a, metalness: 0.88, roughness: 0.42,
          envIntensity: 0.35,
          normalScale: 0.8,
        });
      }
      case 'gunSteel': {      // dark blued steel: heat shields, bands, rails
        const set = this._rep(makeMetal(128), 1, 1);
        return this._std(set, {
          color: 0x2c3138, metalness: 0.9, roughness: 0.34,
          envIntensity: 0.3, normalScale: 0.7,
        });
      }
      case 'gunSight': {      // matte-black sight furniture and bores
        return this._std(null, {
          color: 0x14171a, metalness: 0.35, roughness: 0.75,
        });
      }
      case 'gunpolymer': {     // matte rifle furniture
        const set = this._rep(makeConcrete(128), 1, 1);
        return this._std(set, {
          color: 0x343a41, metalness: 0.08, roughness: 0.9, normalScale: 0.6,
          envIntensity: 0.22,
        });
      }
      case 'gunwood': {        // shotgun pump furniture
        const set = this._rep(makeConcrete(128), 1, 1);
        return this._std(set, {
          color: 0x7a4e2c, metalness: 0.05, roughness: 0.75, normalScale: 0.7,
          envIntensity: 0.22,
        });
      }
      case 'gunaccent': {      // painted orange enamel (tube rings, saw body)
        const set = this._rep(makeMetal(128), 1, 1);
        return this._std(set, {
          color: 0x9c3a16, metalness: 0.5, roughness: 0.5, normalScale: 0.7,
        });
      }
      case 'gunLed': {         // small warm LEDs: shell counters, gauges
        const m = this._glow(0xffb24d, 1.5, { baseColor: 0x120a04 });
        this.breathers.push({ mat: m, base: 1.5, amp: 0.3, rate: 6, phase: 3 });
        return m;
      }
      case 'plasmaCoil': {     // charged tesla coils on the plasma rifle
        const m = this._glow(COLORS.plasmaBolt, 2.6, { baseColor: 0x0b1410 });
        m.userData.baseEmissive = 2.6;
        this.breathers.push({ mat: m, base: 2.6, amp: 0.5, rate: 9, phase: 0 });
        return m;
      }
      case 'plasmaCell': {     // side charge cell, gauge-like flicker
        const m = this._glow(COLORS.plasmaBolt, 1.6, { baseColor: 0x0b1410 });
        this.breathers.push({ mat: m, base: 1.6, amp: 0.25, rate: 5.5, phase: 2 });
        return m;
      }
      case 'chainsawTooth': {  // chainblade teeth: hot metal when revved
        const m = this._glow(COLORS.warning, 0.8, { baseColor: 0x2a2d31 });
        this.breathers.push({ mat: m, base: 0.8, amp: 0.45, rate: 13, phase: 1 });
        return m;
      }

      // ------------------------------------------------------ set dressing --
      case 'rust': {           // pipes, valves, old plate
        const set = this._rep(makeMetal(128), 1, 1);
        return this._std(set, {
          color: 0x7c5236, metalness: 0.45, roughness: 0.9, normalScale: 1.2,
        });
      }
      case 'pipe': {
        const set = this._rep(makeMetal(128), 1, 3);
        return this._std(set, {
          color: 0x596068, metalness: 0.85, roughness: 0.5, normalScale: 0.9,
        });
      }
      case 'crate': {
        const set = this._rep(makeMetal(128), 1.2, 1.2);
        return this._std(set, {
          color: 0x4c5157, metalness: 0.7, roughness: 0.7, normalScale: 1.1,
        });
      }
      case 'demonHide': {      // imp / brute body shells; a faint hellish
        // self-glow keeps silhouettes readable in the darkest arenas
        const set = this._rep(makeBasalt(128), 1, 1);
        return this._std(set, {
          color: 0x96654f, metalness: 0.15, roughness: 0.85, normalScale: 1.6,
          emissive: new THREE.Color(0x2a0d08),
          emissiveIntensity: 0.5,
        });
      }
      case 'demonArmor': {     // brute plating
        const set = this._rep(makeMetal(128), 1, 1);
        return this._std(set, {
          color: 0x655648, metalness: 0.72, roughness: 0.55, normalScale: 1.4,
          emissive: new THREE.Color(0x1c0c07),
          emissiveIntensity: 0.45,
        });
      }
      case 'demonBone':
      case 'skullBone': {
        const set = this._rep(makeBone(128), 1, 1);
        return this._std(set, { color: 0xc7b493, metalness: 0.05, normalScale: 1.3 });
      }
      case 'wardenHide': {
        const set = this._rep(makeBasalt(128), 1.4, 1.4);
        return this._std(set, {
          color: 0x7a4434, metalness: 0.2, roughness: 0.8, normalScale: 1.8,
          emissive: new THREE.Color(COLORS.lavaMid),
          emissiveIntensity: 0.28,
          emissiveMap: set.roughnessMap,
        });
      }
      case 'eyeGlow':          // demon eyes
        return this._glow(COLORS.fireCore, 4.0, { baseColor: 0x000000 });
      case 'eyeGlowRed':
        return this._glow(0xff2211, 3.4, { baseColor: 0x000000 });
      case 'wardenCore': {    // the boss's exposed chest core
        const m = this._glow(COLORS.fireball, 3.6, { baseColor: 0x140402 });
        m.userData.baseEmissive = 3.6;
        this.breathers.push({ mat: m, base: 3.6, amp: 1.2, rate: 3.4, phase: 0.4 });
        return m;
      }

      default:
        console.warn('[MaterialLib] unknown material "' + name + '", concrete used');
        return this.get('concrete');
    }
  }

  /** Cached accessor. */
  get(name) {
    let m = this.cache.get(name);
    if (!m) {
      m = this._make(name);
      m.name = name;
      this.cache.set(name, m);
    }
    return m;
  }

  // ------------------------------------------------------------- update ---
  /** Advance every animated material with the scaled simulation clock. */
  update(time) {
    this.clock.value = time;

    // Lava flow clock.
    if (this._lavaMat) this._lavaMat.uniforms.uTime.value = time;

    // Water shimmer: two normal layers would need two maps; a drifting single
    // layer still reads as moving floodwater over the bright lava light.
    if (this.waterNormal) {
      this.waterNormal.offset.set(time * 0.015, time * 0.011);
    }

    // Pulsing flesh growths (hell heartbeat).
    for (const m of this.fleshMats) {
      const base = m.userData.baseEmissive ?? 0.55;
      m.emissiveIntensity = base * (0.7 + 0.3 * Math.sin(time * 1.6));
    }

    // Generic emissive breathers (coils, cores, teeth, LEDs).
    for (const b of this.breathers) {
      b.mat.emissiveIntensity = b.base + b.amp * Math.sin(time * b.rate + b.phase);
    }
  }
}