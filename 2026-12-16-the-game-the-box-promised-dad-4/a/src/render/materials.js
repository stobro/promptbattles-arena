// HOME BY SIX — physically based material library on top of the canvas textures.
//
// MAT is filled by initMaterials(); read it inside functions, not at module top level.
// Character materials are made with `rim: scale`, which patches in a coloured back light and a
// white-hot hit flash (shaders.js: injectRim). The rim uniforms are shared, so setRim() restyles
// every character at once; makeFlasher(root) gives one model its own flash value.
// Glows are unlit HDR colours (MeshBasicMaterial) so that bloom picks them up.

import * as THREE from 'three';
import { PALETTE } from '../data/config.js';
import { clamp01 } from '../core/engine.js';
import { makeRimUniforms, injectRim } from './shaders.js';
import { initTextures, tex } from './textures.js';

export const MAT = {};

const RIM = makeRimUniforms();
const NO_FLASH = { value: 0 };
const _rimBase = { strength: RIM.uRimStrength.value };
const _rimClasses = new Map();          // rim scale -> shared {value} for uRimStrength
const _tintCache = new Map();
let _ready = false;

function rimStrengthUniform(scale) {
  const key = Math.round(scale * 100) / 100;
  let u = _rimClasses.get(key);
  if (!u) {
    u = { value: _rimBase.strength * key };
    _rimClasses.set(key, u);
  }
  return u;
}

function rimCacheKey() {
  return 'hb6-rim';
}

function applyRim(mat, scale = 1, flashUniform = null) {
  const uniforms = {
    uRimColor: RIM.uRimColor,
    uRimStrength: rimStrengthUniform(scale),
    uRimPower: RIM.uRimPower,
    uRimDir: RIM.uRimDir,
    uHitFlash: flashUniform || NO_FLASH,
    uFlashColor: RIM.uFlashColor
  };
  mat.onBeforeCompile = (shader) => {
    injectRim(shader, uniforms);
  };
  mat.customProgramCacheKey = rimCacheKey;
  mat.userData.rim = scale;
  mat.needsUpdate = true;
  return mat;
}

// Options: color, map, normalMap, normalScale, roughness, metalness, roughnessMap, metalnessMap,
// clearcoat, clearcoatRoughness, sheen, sheenColor, sheenRoughness, emissive, emissiveIntensity,
// emissiveMap, transparent, opacity, alphaTest, side, depthWrite, flatShading, envMapIntensity,
// polygonOffset (factor), name, rim (true or a strength scale).
export function makePBR(o = {}) {
  const physical = o.clearcoat !== undefined || o.sheen !== undefined || o.physical === true;
  const p = {
    color: o.color !== undefined ? o.color : 0xffffff,
    roughness: o.roughness !== undefined ? o.roughness : 0.6,
    metalness: o.metalness !== undefined ? o.metalness : 0
  };
  if (o.map) p.map = o.map;
  if (o.normalMap) {
    p.normalMap = o.normalMap;
    const ns = o.normalScale !== undefined ? o.normalScale : 1;
    p.normalScale = typeof ns === 'number' ? new THREE.Vector2(ns, ns) : ns;
  }
  if (o.roughnessMap) p.roughnessMap = o.roughnessMap;
  if (o.metalnessMap) p.metalnessMap = o.metalnessMap;
  if (o.emissiveMap) p.emissiveMap = o.emissiveMap;
  if (o.emissive !== undefined) p.emissive = o.emissive;
  else if (o.emissiveMap) p.emissive = 0xffffff;
  if (o.emissiveIntensity !== undefined) p.emissiveIntensity = o.emissiveIntensity;
  if (o.transparent !== undefined) p.transparent = o.transparent;
  if (o.opacity !== undefined) p.opacity = o.opacity;
  if (o.alphaTest !== undefined) p.alphaTest = o.alphaTest;
  if (o.side !== undefined) p.side = o.side;
  if (o.depthWrite !== undefined) p.depthWrite = o.depthWrite;
  if (o.flatShading !== undefined) p.flatShading = o.flatShading;
  if (o.envMapIntensity !== undefined) p.envMapIntensity = o.envMapIntensity;
  if (o.polygonOffset !== undefined) {
    p.polygonOffset = true;
    p.polygonOffsetFactor = o.polygonOffset;
    p.polygonOffsetUnits = o.polygonOffset;
  }
  if (physical) {
    if (o.clearcoat !== undefined) p.clearcoat = o.clearcoat;
    if (o.clearcoatRoughness !== undefined) p.clearcoatRoughness = o.clearcoatRoughness;
    if (o.sheen !== undefined) p.sheen = o.sheen;
    if (o.sheenColor !== undefined) p.sheenColor = new THREE.Color(o.sheenColor);
    if (o.sheenRoughness !== undefined) p.sheenRoughness = o.sheenRoughness;
  }
  const m = physical ? new THREE.MeshPhysicalMaterial(p) : new THREE.MeshStandardMaterial(p);
  if (o.name) m.name = o.name;
  if (o.rim) applyRim(m, o.rim === true ? 1 : o.rim, null);
  return m;
}

// Unlit HDR glow for neon, eyes, cores and lamps.
export function makeGlow(colorHex, intensity = 4, opts = {}) {
  const p = { color: colorHex };
  if (opts.transparent) {
    p.transparent = true;
    p.opacity = opts.opacity !== undefined ? opts.opacity : 1;
    p.depthWrite = false;
  }
  if (opts.additive) {
    p.blending = THREE.AdditiveBlending;
    p.transparent = true;
    p.depthWrite = false;
  }
  if (opts.side !== undefined) p.side = opts.side;
  if (opts.fog === false) p.fog = false;
  const m = new THREE.MeshBasicMaterial(p);
  m.color.multiplyScalar(intensity);
  m.userData.glow = { hex: colorHex, intensity };
  if (opts.name) m.name = opts.name;
  return m;
}

// Changes the brightness (and optionally the colour) of a makeGlow or makeScreen material.
export function setGlow(mat, intensity, colorHex) {
  const g = mat.userData.glow || (mat.userData.glow = { hex: 0xffffff, intensity: 1 });
  if (colorHex !== undefined) g.hex = colorHex;
  g.intensity = intensity;
  mat.color.setHex(g.hex).multiplyScalar(intensity);
}

// A lit screen or sign showing a texture (for example from labelTexture).
export function makeScreen(texture, intensity = 1.6, opts = {}) {
  const p = { map: texture, color: 0xffffff };
  if (opts.transparent) {
    p.transparent = true;
    p.depthWrite = false;
  }
  if (opts.side !== undefined) p.side = opts.side;
  const m = new THREE.MeshBasicMaterial(p);
  m.color.multiplyScalar(intensity);
  m.userData.glow = { hex: 0xffffff, intensity };
  return m;
}

// A matte painted sign (lit by the scene) from a label texture.
export function makeDecal(texture, opts = {}) {
  return makePBR({
    map: texture,
    roughness: opts.roughness !== undefined ? opts.roughness : 0.7,
    metalness: opts.metalness || 0,
    transparent: opts.transparent !== false,
    depthWrite: false,
    polygonOffset: -2,
    side: opts.side,
    rim: opts.rim
  });
}

// Clones a material, keeping its rim patch.
export function cloneMat(base) {
  const m = base.clone();
  if (base.userData && base.userData.rim !== undefined) applyRim(m, base.userData.rim, null);
  return m;
}

// A cached recoloured copy of a library material: tinted(MAT.carPaint, 0x8a8f96).
export function tinted(base, colorHex, overrides = null) {
  const key = base.uuid + ':' + colorHex + (overrides ? ':' + JSON.stringify(overrides) : '');
  let m = _tintCache.get(key);
  if (!m) {
    m = cloneMat(base);
    m.color.setHex(colorHex);
    if (overrides) m.setValues(overrides);
    _tintCache.set(key, m);
  }
  return m;
}

// Sets the back light of every rim-lit material. dir points towards the light (Vector3 or [x, y, z]).
export function setRim(colorHex, strength, dirVec3) {
  if (colorHex !== undefined && colorHex !== null) RIM.uRimColor.value.setHex(colorHex);
  if (typeof strength === 'number') {
    _rimBase.strength = strength;
    _rimClasses.forEach((u, k) => {
      u.value = strength * k;
    });
  }
  if (dirVec3) {
    if (Array.isArray(dirVec3)) RIM.uRimDir.value.set(dirVec3[0], dirVec3[1], dirVec3[2]);
    else RIM.uRimDir.value.copy(dirVec3);
    if (RIM.uRimDir.value.lengthSq() < 1e-8) RIM.uRimDir.value.set(0.5, 0.3, -0.8);
    RIM.uRimDir.value.normalize();
  }
}

export function setFlashColor(colorHex) {
  RIM.uFlashColor.value.setHex(colorHex);
}

// Gives every rim-lit material under root a private copy that shares one hit-flash value.
//   const f = makeFlasher(model.root); f.set(1) on a hit; f.update(dt) every frame.
export function makeFlasher(root, opts = {}) {
  const flashU = { value: 0 };
  const clones = new Map();
  const owned = [];
  const decay = opts.decay !== undefined ? opts.decay : 9;
  let v = 0;
  const swap = (m) => {
    if (!m || !m.userData || m.userData.rim === undefined || m.userData.noFlash) return m;
    let c = clones.get(m);
    if (!c) {
      c = m.clone();
      applyRim(c, m.userData.rim, flashU);
      clones.set(m, c);
      owned.push(c);
    }
    return c;
  };
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
  return {
    uniform: flashU,
    get value() {
      return v;
    },
    set(x) {
      v = clamp01(x);
      flashU.value = v;
    },
    update(dt) {
      if (v <= 0) return;
      v -= dt * decay;
      if (v < 0) v = 0;
      flashU.value = v;
    },
    dispose() {
      for (let i = 0; i < owned.length; i++) owned[i].dispose();
      owned.length = 0;
      clones.clear();
    }
  };
}

// Builds the library. Safe to call more than once.
export function initMaterials() {
  if (_ready) return;
  _ready = true;
  initTextures();
  const P = PALETTE;

  // ---- Walt
  MAT.armorBlue = makePBR({ name: 'armorBlue', map: tex('armorBlue'), normalMap: tex('armorN'), normalScale: 0.6, roughness: 0.42, metalness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.28, rim: 1 });
  MAT.armorYellow = makePBR({ name: 'armorYellow', map: tex('armorYellow'), normalMap: tex('armorN'), normalScale: 0.6, roughness: 0.4, metalness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.28, rim: 1 });
  MAT.armorTrim = makePBR({ name: 'armorTrim', color: P.armorBlueDark, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.4, roughness: 0.42, metalness: 0.7, rim: 0.9 });
  MAT.rubber = makePBR({ name: 'rubber', color: 0x3c404a, map: tex('rubber'), roughness: 0.86, rim: 0.6 });
  MAT.undersuit = makePBR({ name: 'undersuit', color: 0x2c3450, map: tex('rubber'), roughness: 0.78, rim: 0.7 });
  MAT.skin = makePBR({ name: 'skin', map: tex('skinFace'), normalMap: tex('skinN'), normalScale: 0.7, roughness: 0.56, sheen: 0.35, sheenColor: 0xffc8a8, sheenRoughness: 0.5, rim: 0.8 });
  MAT.skinPlain = makePBR({ name: 'skinPlain', color: P.skin, normalMap: tex('skinN'), normalScale: 0.3, roughness: 0.56, sheen: 0.35, sheenColor: 0xffc8a8, sheenRoughness: 0.5, rim: 0.8 });
  MAT.lip = makePBR({ name: 'lip', color: 0xb0705f, roughness: 0.45, rim: 0.5 });
  MAT.hair = makePBR({ name: 'hair', color: P.hair, roughness: 0.8, rim: 0.7 });
  MAT.hairGrey = makePBR({ name: 'hairGrey', color: P.hairGrey, roughness: 0.8, rim: 0.7 });
  MAT.eyeWhite = makePBR({ name: 'eyeWhite', color: 0xf1ece6, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 });
  MAT.iris = makePBR({ name: 'iris', map: tex('eye'), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04 });
  MAT.pistol = makePBR({ name: 'pistol', color: 0x565d70, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.3, roughness: 0.36, metalness: 0.85, rim: 0.9 });
  MAT.badge = makeDecal(tex('badge'), { rim: 0.5 });

  // ---- metal, stone, glass
  MAT.steel = makePBR({ name: 'steel', color: P.steel, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.6, roughness: 0.45, metalness: 0.85 });
  MAT.steelDark = makePBR({ name: 'steelDark', color: P.steelDark, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.6, roughness: 0.5, metalness: 0.8 });
  MAT.chrome = makePBR({ name: 'chrome', color: 0xe8ecf4, roughness: 0.12, metalness: 1 });
  MAT.brass = makePBR({ name: 'brass', color: 0xd9a441, roughness: 0.3, metalness: 1 });
  MAT.concrete = makePBR({ name: 'concrete', color: P.concrete, map: tex('concrete'), normalMap: tex('concreteN'), normalScale: 0.8, roughness: 0.92 });
  MAT.hazard = makePBR({ name: 'hazard', map: tex('hazard'), roughness: 0.6, metalness: 0.2 });
  MAT.glass = makePBR({ name: 'glass', color: 0x9fd8ff, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.35, depthWrite: false });
  MAT.carPaint = makePBR({ name: 'carPaint', color: 0x7f9a86, map: tex('armorBlue'), normalMap: tex('armorN'), normalScale: 0.35, roughness: 0.4, metalness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.3 });
  MAT.carPaint.map = null;                                   // dull factory green; scuffs come from the normal map
  MAT.fabric = makePBR({ name: 'fabric', color: 0xb8b0a0, map: tex('rubber'), roughness: 0.95 });
  MAT.plastic = makePBR({ name: 'plastic', color: 0xe8e6e0, roughness: 0.45 });

  // ---- the city of the painting
  MAT.domeGold = makePBR({ name: 'domeGold', color: P.domeGold, map: tex('domeTile'), roughness: 0.28, metalness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  MAT.domePale = makePBR({ name: 'domePale', color: P.domePale, map: tex('domeTile'), roughness: 0.36, metalness: 0.05, clearcoat: 0.5, clearcoatRoughness: 0.2 });
  MAT.towerPurple = makePBR({ name: 'towerPurple', color: P.towerPurple, map: tex('concrete'), normalMap: tex('concreteN'), normalScale: 0.5, roughness: 0.82 });
  MAT.towerLilac = makePBR({ name: 'towerLilac', color: P.towerLilac, map: tex('concrete'), normalMap: tex('concreteN'), normalScale: 0.5, roughness: 0.8 });
  MAT.towerShadow = makePBR({ name: 'towerShadow', color: P.towerShadow, map: tex('concrete'), roughness: 0.85 });
  MAT.towerWindows = makePBR({ name: 'towerWindows', color: P.towerLilac, map: tex('towerWall'), emissiveMap: tex('windows'), emissive: 0xffffff, emissiveIntensity: 2.4, roughness: 0.7 });
  MAT.palmTrunk = makePBR({ name: 'palmTrunk', map: tex('bark'), roughness: 0.9 });
  MAT.palmFrond = makePBR({ name: 'palmFrond', map: tex('frond'), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7 });
  MAT.neonRed = makeGlow(P.neonRed, 4.5, { name: 'neonRed' });
  MAT.neonBlue = makeGlow(P.neonBlue, 4.5, { name: 'neonBlue' });
  MAT.glowOrange = makeGlow(P.fireOrange, 5, { name: 'glowOrange' });
  MAT.glowWhite = makeGlow(0xfff4dc, 4, { name: 'glowWhite' });
  MAT.glowYellow = makeGlow(P.boltYellow, 5, { name: 'glowYellow' });
  MAT.glowCyan = makeGlow(P.specialCyan, 5, { name: 'glowCyan' });
  MAT.glowRed = makeGlow(P.halcyonRed, 5, { name: 'glowRed' });
  MAT.lampWarm = makeGlow(0xffd9a0, 3.2, { name: 'lampWarm' });

  // ---- Halcyon Reclamation
  MAT.enemyHull = makePBR({ name: 'enemyHull', color: P.halcyonWhite, map: tex('halcyon'), normalMap: tex('steelN'), normalScale: 0.35, roughness: 0.4, metalness: 0.3, clearcoat: 0.4, clearcoatRoughness: 0.3, rim: 1 });
  MAT.enemyPlain = makePBR({ name: 'enemyPlain', color: P.halcyonWhite, normalMap: tex('steelN'), normalScale: 0.3, roughness: 0.4, metalness: 0.3, clearcoat: 0.4, clearcoatRoughness: 0.3, rim: 1 });
  MAT.enemyAccent = makePBR({ name: 'enemyAccent', color: P.halcyonPurple, map: tex('steel'), roughness: 0.4, metalness: 0.45, rim: 1 });
  MAT.enemyDark = makePBR({ name: 'enemyDark', color: 0x2e2a40, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.5, roughness: 0.5, metalness: 0.7, rim: 0.9 });
  MAT.enemyRed = makePBR({ name: 'enemyRed', color: P.halcyonRed, roughness: 0.45, metalness: 0.2, rim: 1 });
  MAT.enemyEye = makeGlow(P.halcyonEye, 6, { name: 'enemyEye' });
  MAT.halcyonLogo = makeDecal(tex('halcyonLogo'));
  MAT.bossHull = makePBR({ name: 'bossHull', color: 0xe4dcf6, map: tex('towerWall'), emissiveMap: tex('windows'), emissive: 0xff9aa8, emissiveIntensity: 1.8, roughness: 0.6, metalness: 0.2, rim: 0.8 });
  MAT.bossPlate = makePBR({ name: 'bossPlate', color: P.halcyonWhite, map: tex('halcyon'), normalMap: tex('steelN'), normalScale: 0.5, roughness: 0.45, metalness: 0.35, rim: 0.8 });
  MAT.bossTrim = makePBR({ name: 'bossTrim', color: 0x4a2a9a, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.6, roughness: 0.36, metalness: 0.75, rim: 0.8 });
  MAT.bossCore = makeGlow(0xffb45a, 6, { name: 'bossCore' });

  // ---- paper and home
  MAT.paper = makePBR({ name: 'paper', color: P.paper, map: tex('paperNotice'), roughness: 0.9, side: THREE.DoubleSide });
  MAT.paperBlank = makePBR({ name: 'paperBlank', color: P.paper, roughness: 0.9, side: THREE.DoubleSide });
  MAT.kidDrawing = makePBR({ name: 'kidDrawing', map: tex('kidDrawing'), roughness: 0.9, side: THREE.DoubleSide });
  MAT.wood = makePBR({ name: 'wood', map: tex('wood'), roughness: 0.7 });
  MAT.wallpaper = makePBR({ name: 'wallpaper', map: tex('wallpaper'), roughness: 0.95 });
  MAT.ceramic = makePBR({ name: 'ceramic', color: 0xf4f1ea, roughness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.1 });
}