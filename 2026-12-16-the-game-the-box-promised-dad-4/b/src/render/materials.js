// Material library.
//
// get(name)         shared material from the table below. 'plaster@3' or 'pipe@1,6' is the
//                   same material with its texture repeated.
// character(name)   painted, worn or grown surface with a strong rim light. Cached by name:
//                   the options only count the first time a name is used.
// instance(source)  private copy with its own hit flash. Textures and shader stay shared.
//                   Use this for everything that can be hit. clone() does the same.
// neon(color, k)    unlit glow, k > 1 blooms. energy(color, k) is boiling plasma.
// decal(texture)    labels, stamps, stencils and badges laid on top of another surface.
//
// With a texture set, metalness and roughness MULTIPLY the painted maps (default 1).
// Without one they are plain values.
//
// userData.uniforms { uRim, uRimColor, uFlash }: uFlash 0..1 whitens the part when it is hit.
// uRimColor is one object for the whole library and is driven by setRim().

import * as THREE from 'three';
import { PALETTE } from '../data/tuning.js';

// ================================================================ the table
const SPECS = {
  // ---- Len
  armorYellow: { tex: 'armorYellow', clearcoat: 0.55, clearcoatRoughness: 0.24, rim: 1 },
  armorBlue: { tex: 'armorBlue', clearcoat: 0.55, clearcoatRoughness: 0.24, rim: 1 },
  helmetBlue: { tex: 'helmetBlue', clearcoat: 0.85, clearcoatRoughness: 0.14, rim: 1.1 },
  helmetYellow: { tex: 'armorYellow', clearcoat: 0.85, clearcoatRoughness: 0.14, rim: 1.1 },
  sleeve: { tex: 'sleeve', rim: 0.9 },
  glove: { tex: 'leather', color: '#7fa2ff', rim: 0.9 },
  leather: { tex: 'leather', rim: 0.7 },
  boot: { tex: 'leather', color: '#8aa0ee', rim: 0.8 },
  rubber: { tex: 'rubber', rim: 0.5 },
  skin: { tex: 'skin', rim: 0.6, features: ['SOFT_SKIN'] },
  skinStubble: { tex: 'skinStubble', rim: 0.55, features: ['SOFT_SKIN'] },
  lip: { tex: 'skin', color: '#e09a90', roughness: 0.8, rim: 0.3, features: ['SOFT_SKIN'] },
  hair: { tex: 'hair', rim: 0.8, side: THREE.DoubleSide },
  eyeWhite: { color: '#efe4dc', roughness: 0.16, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04, rim: 0.1 },
  iris: { sprite: 'iris', roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, rim: 0, transparent: true },
  gunmetal: { tex: 'steelDark', rim: 1 },

  // ---- the lender's machines
  machineMustard: { tex: 'machineMustard', clearcoat: 0.5, clearcoatRoughness: 0.2, rim: 1 },
  machineViolet: { tex: 'machineViolet', clearcoat: 0.5, clearcoatRoughness: 0.2, rim: 1 },
  machineRed: { tex: 'armorNeutral', color: '#e2303a', clearcoat: 0.5, clearcoatRoughness: 0.2, rim: 1 },
  machineWhite: { tex: 'armorNeutral', clearcoat: 0.4, clearcoatRoughness: 0.2, rim: 0.9 },
  lens: { color: '#2a1450', roughness: 0.05, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.02, rim: 1.2 },

  // ---- metals
  chrome: { tex: 'chrome', rim: 0.5 },
  steel: { tex: 'steelBrushed', rim: 0.5 },
  steelDark: { tex: 'steelDark', rim: 0.5 },
  brass: { tex: 'brass', rim: 0.5 },
  pipe: { tex: 'pipe', rim: 0.35 },
  pipeTeal: { tex: 'pipe', color: '#6fe0c8', rim: 0.35 },
  pipeGold: { tex: 'brass', color: '#ffd9a0', rim: 0.35 },
  rust: { tex: 'rust', rim: 0.2 },

  // ---- the city
  plaster: { tex: 'plaster', rim: 0.2 },
  plasterViolet: { tex: 'plasterViolet', rim: 0.2 },
  plasterGold: { tex: 'plasterGold', rim: 0.2 },
  domeRib: { tex: 'domeRib', rim: 0.3 },
  domeMustard: { tex: 'domeRib', color: '#ffb13a', roughness: 0.75, clearcoat: 0.6, clearcoatRoughness: 0.22, rim: 0.5 },
  domeOrange: { tex: 'domeRib', color: '#ff8636', roughness: 0.75, clearcoat: 0.6, clearcoatRoughness: 0.22, rim: 0.5 },
  domeViolet: { tex: 'domeRib', color: '#b48ae6', rim: 0.35 },
  windows: { tex: 'windows', emissiveIntensity: 1.7, rim: 0.15 },
  windowsBright: { tex: 'windows', emissiveIntensity: 3.2, rim: 0.15 },
  concrete: { tex: 'concrete', rim: 0.12 },
  pavement: { tex: 'pavement', rim: 0.08 },
  terrace: { tex: 'pavement', color: '#ffe6c4', rim: 0.08 },
  citadelFloor: { tex: 'citadelFloor', rim: 0.1 },
  catwalk: { tex: 'catwalk', rim: 0.2 },
  tiles: { tex: 'tiles', rim: 0.15 },
  gridFloor: { tex: 'gridFloor', emissiveIntensity: 2.4, rim: 0.1 },
  hazard: { tex: 'hazard', rim: 0.3 },
  brick: { tex: 'brick', rim: 0.12 },
  wood: { tex: 'wood', rim: 0.2 },
  doorPaint: { tex: 'wood', color: '#6fa0ff', clearcoat: 0.3, clearcoatRoughness: 0.35, rim: 0.2 },

  // ---- things
  vanPaint: { tex: 'vanPaint', clearcoat: 0.7, clearcoatRoughness: 0.16, rim: 0.6 },
  paintRed: { tex: 'armorNeutral', color: '#e23a30', clearcoat: 0.5, clearcoatRoughness: 0.2, rim: 0.6 },
  paintWhite: { tex: 'armorNeutral', rim: 0.5 },
  paintGreen: { tex: 'armorNeutral', color: '#4aa07a', rim: 0.5 },
  cloth: { tex: 'cloth', rim: 0.4 },
  clothRed: { tex: 'cloth', color: '#e0564a', rim: 0.4 },
  paper: { tex: 'paper', rim: 0.2, side: THREE.DoubleSide },
  foil: { tex: 'foil', rim: 0.4 },
  palmBark: { tex: 'palmBark', rim: 0.35 },
  palmLeaf: { tex: 'palmLeaf', rim: 0.5, side: THREE.DoubleSide, features: ['WIND_SWAY', 'LEAF_GLOW'] },
  palmLeafDark: { tex: 'palmLeaf', color: '#78b4b4', rim: 0.4, side: THREE.DoubleSide, features: ['WIND_SWAY', 'LEAF_GLOW'] },

  // ---- glass and water
  glass: { color: '#9fd0ff', roughness: 0.05, metalness: 0.1, opacity: 0.24, rim: 0.9, features: ['GLASS_EDGE'] },
  glassGreen: { color: '#7fe0b8', roughness: 0.06, metalness: 0.1, opacity: 0.3, rim: 0.9, features: ['GLASS_EDGE'] },
  glassDark: { color: '#18234e', roughness: 0.05, metalness: 0.3, opacity: 0.72, rim: 0.9, features: ['GLASS_EDGE'] },
  water: { tex: 'water@4', opacity: 0.9, rim: 0.5, emissive: '#0a5a5c', emissiveIntensity: 0.5, scroll: [0.016, 0.011], features: ['WATER_WAVES', 'GLASS_EDGE'] },
  waterfall: { kind: 'waterfall' },

  // ---- light
  neonRed: { kind: 'neon', color: PALETTE.neonRed, intensity: 3.4 },
  neonBlue: { kind: 'neon', color: PALETTE.neonBlue, intensity: 3.4 },
  neonViolet: { kind: 'neon', color: '#a45cff', intensity: 3 },
  neonTeal: { kind: 'neon', color: '#38f0dc', intensity: 2.4 },
  neonYellow: { kind: 'neon', color: PALETTE.uiYellow, intensity: 2.8 },
  lampWarm: { kind: 'neon', color: PALETTE.lampWarm, intensity: 3.2 },
  lampCool: { kind: 'neon', color: '#bfe0ff', intensity: 2.8 },
  warning: { kind: 'neon', color: PALETTE.warningRed, intensity: 4, blink: 2.2 },
  energyOrange: { kind: 'energy', color: PALETTE.fireOrange, intensity: 2.8 },
  energyViolet: { kind: 'energy', color: '#9a4dff', intensity: 2.8 },
  energyBlue: { kind: 'energy', color: PALETTE.uiBlue, intensity: 2.8 },
  energyRed: { kind: 'energy', color: PALETTE.warningRed, intensity: 2.8 },
};

export const MATERIAL_NAMES = Object.keys(SPECS);

// ================================================================ shader additions
const VERTEX_PARS = /* glsl */ `
uniform float uTime;
`;

const VERTEX_MOVE = /* glsl */ `
#include <begin_vertex>
#ifdef WIND_SWAY
{
  // v runs from stem to tip, so only the tips travel.
  vec3 swayOrigin = modelMatrix[3].xyz;
  #ifdef USE_INSTANCING
    swayOrigin += instanceMatrix[3].xyz;
  #endif
  float swayTip = uv.y * uv.y;
  float swayPhase = uTime * 1.55 + dot( swayOrigin, vec3( 0.37, 0.11, 0.53 ) ) + position.x * 0.5 + position.z * 0.35;
  float swayGust = 0.65 + 0.35 * sin( uTime * 0.43 + swayOrigin.x * 0.09 );
  transformed += vec3(
    sin( swayPhase ) * 0.16 + 0.05,
    sin( swayPhase * 1.9 + 1.3 ) * 0.09,
    cos( swayPhase * 1.2 ) * 0.12 ) * ( swayTip * swayGust );
}
#endif
#ifdef WATER_WAVES
{
  vec3 waveAt = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
  transformed += normal * ( sin( waveAt.x * 1.3 + uTime * 1.9 ) * 0.035
    + sin( waveAt.z * 2.1 - uTime * 1.4 + waveAt.x * 0.6 ) * 0.025 );
}
#endif
`;

const FRAGMENT_PARS = /* glsl */ `
#include <common>
uniform float uRim;
uniform vec3 uRimColor;
uniform float uFlash;
uniform vec3 uFlashColor;
`;

const FRAGMENT_LIGHT = /* glsl */ `
{
  vec3 rimView = normalize( vViewPosition );
  float rimFacing = 1.0 - clamp( dot( normal, rimView ), 0.0, 1.0 );
  float rimEdge = rimFacing * rimFacing * rimFacing;
  float rimSide = 0.28 + 0.72 * smoothstep( -0.35, 0.8, normal.y + abs( normal.x ) * 0.4 );
  outgoingLight += uRimColor * ( uRim * rimEdge * rimSide );
  #ifdef SOFT_SKIN
    // Light that has been under the skin comes out red, mostly near the edges.
    outgoingLight += diffuseColor.rgb * vec3( 0.30, 0.085, 0.05 ) * ( 0.25 + 0.75 * rimFacing );
  #endif
  #ifdef LEAF_GLOW
    outgoingLight += diffuseColor.rgb * uRimColor * 0.22;
  #endif
  #ifdef GLASS_EDGE
    float glassLight = dot( outgoingLight, vec3( 0.3, 0.5, 0.2 ) );
    diffuseColor.a = clamp( diffuseColor.a + rimEdge * 0.6 + glassLight * 0.28, 0.0, 1.0 );
  #endif
  outgoingLight = mix( outgoingLight, uFlashColor, clamp( uFlash, 0.0, 1.0 ) * ( 0.62 + 0.38 * rimFacing ) );
}
#include <opaque_fragment>
`;

const NOISE_GLSL = /* glsl */ `
float matHash( vec2 p ) {
  p = fract( p * vec2( 123.34, 345.45 ) );
  p += dot( p, p + 34.345 );
  return fract( p.x * p.y );
}
float matNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( matHash( i ), matHash( i + vec2( 1.0, 0.0 ) ), f.x ),
    mix( matHash( i + vec2( 0.0, 1.0 ) ), matHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
`;

const ENERGY_VERTEX = /* glsl */ `
varying vec2 vUvE;
varying vec3 vNormalE;
varying vec3 vViewE;
void main() {
  vUvE = uv;
  #include <begin_vertex>
  #include <project_vertex>
  vec3 bent = normal;
  #ifdef USE_INSTANCING
    bent = mat3( instanceMatrix ) * bent;
  #endif
  vNormalE = normalize( normalMatrix * bent );
  vViewE = normalize( -mvPosition.xyz );
}
`;

const ENERGY_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform float uIntensity;
uniform float uFlash;
varying vec2 vUvE;
varying vec3 vNormalE;
varying vec3 vViewE;
${NOISE_GLSL}
void main() {
  vec2 p = vUvE * vec2( 7.0, 5.0 );
  float a = matNoise( p + vec2( uTime * 0.9, -uTime * 1.7 ) );
  float b = matNoise( p * 2.3 + vec2( -uTime * 1.4, uTime * 1.1 ) + a * 2.0 );
  float boil = a * 0.6 + b * 0.4;
  float facing = abs( dot( normalize( vNormalE ), normalize( vViewE ) ) );
  float veins = smoothstep( 0.42, 0.78, boil );
  vec3 hot = mix( uColor, vec3( 1.0 ), veins * 0.7 * facing );
  float power = uIntensity * ( 0.42 + veins * 0.9 + ( 1.0 - facing ) * 0.45 );
  gl_FragColor = vec4( mix( hot * power, vec3( 2.4 ), uFlash ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const FALL_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uFoam;
varying vec2 vUvE;
varying vec3 vNormalE;
varying vec3 vViewE;
${NOISE_GLSL}
void main() {
  float down = 1.0 - vUvE.y;
  float speed = uTime * 1.9;
  float wide = matNoise( vec2( vUvE.x * 9.0, down * 2.2 - speed ) );
  float thin = matNoise( vec2( vUvE.x * 34.0 + wide * 1.5, down * 4.5 - speed * 1.6 ) );
  float streak = wide * 0.45 + thin * 0.55;
  float foam = smoothstep( 0.52, 0.82, streak + down * down * 0.22 );
  float side = smoothstep( 0.0, 0.07, vUvE.x ) * ( 1.0 - smoothstep( 0.93, 1.0, vUvE.x ) );
  float alpha = side * ( 0.5 + streak * 0.42 );
  vec3 color = mix( uColor * ( 0.5 + streak * 0.6 ), uFoam, foam );
  gl_FragColor = vec4( color, clamp( alpha, 0.0, 1.0 ) );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const seconds = (time) => (typeof time === 'number' ? time : time.now);

// ================================================================ library
export class MaterialLibrary {
  constructor(textures) {
    this.textures = textures;
    this._shared = new Map();
    this._characters = new Map();
    this._neon = new Map();
    this._energy = new Map();
    this._decals = new Map();
    this._scrolling = [];
    this._blinking = [];
    this._time = { value: 0 };
    this._rimColor = { value: new THREE.Color(0.8, 0.9, 1.3) };
    this._flashColor = { value: new THREE.Color().setRGB(2, 1.75, 1.35) };
  }

  get(name) {
    const cached = this._shared.get(name);
    if (cached) return cached;

    const at = name.indexOf('@');
    const base = at > 0 ? name.slice(0, at) : name;
    const repeat = at > 0 ? name.slice(at) : '';
    let spec = SPECS[base];
    if (!spec) {
      if (this.textures.has(base)) {
        spec = { tex: base, rim: 0.2 };
      } else {
        console.warn(`MaterialLibrary: no material called "${name}", using concrete`);
        spec = SPECS.concrete;
      }
    }
    if (repeat && spec.tex) spec = { ...spec, tex: spec.tex.split('@')[0] + repeat };

    const material = this._build(name, spec);
    this._shared.set(name, material);
    return material;
  }

  // Own named look. See the note about multipliers at the top of the file.
  character(name, { color, tex, metalness, roughness, clearcoat = 0, rim = 1, ...rest } = {}) {
    const cached = this._characters.get(name);
    if (cached) return cached;
    const material = this._lit(name, { color, tex, metalness, roughness, clearcoat, rim, ...rest });
    this._characters.set(name, material);
    return material;
  }

  instance(source) {
    const from = typeof source === 'string' ? this.get(source) : source;
    if (from.isShaderMaterial) {
      const copy = new THREE.ShaderMaterial().copy(from);
      if (from.uniforms.uTime) copy.uniforms.uTime = this._time;
      copy.userData = { uniforms: copy.uniforms };
      return copy;
    }
    const look = from.userData.look;
    if (!look) return new from.constructor().copy(from);
    const rim = from.userData.uniforms.uRim.value;
    const copy = new from.constructor().copy(from);
    return this._inject(copy, rim, look.features);
  }

  neon(color, intensity = 2.5) {
    const key = `${new THREE.Color(color).getHexString()}/${intensity}`;
    const cached = this._neon.get(key);
    if (cached) return cached;
    const material = new THREE.MeshBasicMaterial({ name: `neon.${key}`, toneMapped: false });
    material.color.set(color).multiplyScalar(intensity);
    this._neon.set(key, material);
    return material;
  }

  energy(color, intensity = 2.8) {
    const key = `${new THREE.Color(color).getHexString()}/${intensity}`;
    const cached = this._energy.get(key);
    if (cached) return cached;
    const material = new THREE.ShaderMaterial({
      name: `energy.${key}`,
      vertexShader: ENERGY_VERTEX,
      fragmentShader: ENERGY_FRAGMENT,
      uniforms: {
        uTime: this._time,
        uColor: { value: new THREE.Color(color) },
        uIntensity: { value: intensity },
        uFlash: { value: 0 },
      },
    });
    material.userData.uniforms = material.uniforms;
    this._energy.set(key, material);
    return material;
  }

  // glow > 0 makes the print itself shine, for displays and lit signs.
  decal(texture, { glow = 0, roughness = 0.6, metalness = 0, rim = 0.2, doubleSide = false, color = '#ffffff' } = {}) {
    const key = [texture.uuid, glow, roughness, metalness, rim, doubleSide, color].join('/');
    const cached = this._decals.get(key);
    if (cached) return cached;
    const material = new THREE.MeshStandardMaterial({
      name: `decal.${texture.name}`,
      map: texture,
      color,
      roughness,
      metalness,
      transparent: true,
      alphaTest: 0.02,
      side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    if (glow > 0) {
      material.emissive.set('#ffffff');
      material.emissiveMap = texture;
      material.emissiveIntensity = glow;
    }
    this._inject(material, rim, []);
    this._decals.set(key, material);
    return material;
  }

  setRim(color, strength = 1) {
    this._rimColor.value.set(color).multiplyScalar(strength);
  }

  update(time) {
    const t = seconds(time);
    this._time.value = t % 3600;
    for (const item of this._scrolling) {
      const x = (t * item.speed[0]) % 1;
      const y = (t * item.speed[1]) % 1;
      item.set.map.offset.set(x, y);
      item.set.normalMap.offset.set(-y * 1.4, x * 1.2);
    }
    for (const item of this._blinking) {
      const wave = Math.sin(t * item.rate * Math.PI * 2) * 0.5 + 0.5;
      item.material.color.copy(item.color).multiplyScalar(0.3 + 0.7 * wave * wave * (3 - 2 * wave));
    }
  }

  dispose() {
    for (const store of [this._shared, this._characters, this._neon, this._energy, this._decals]) {
      for (const material of store.values()) material.dispose();
      store.clear();
    }
    this._scrolling.length = 0;
    this._blinking.length = 0;
  }

  // ---------------------------------------------------------------- builders
  _build(name, spec) {
    if (spec.kind === 'neon') {
      if (!spec.blink) return this.neon(spec.color, spec.intensity);
      const material = new THREE.MeshBasicMaterial({ name, toneMapped: false });
      material.color.set(spec.color).multiplyScalar(spec.intensity);
      this._blinking.push({ material, color: material.color.clone(), rate: spec.blink });
      return material;
    }
    if (spec.kind === 'energy') return this.energy(spec.color, spec.intensity);
    if (spec.kind === 'waterfall') return this._waterfall(name);
    return this._lit(name, spec);
  }

  _lit(name, spec) {
    const set = spec.tex ? this.textures.get(spec.tex) : null;
    const physical = spec.clearcoat > 0;
    const material = physical ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
    material.name = name;
    if (spec.color !== undefined) material.color.set(spec.color);
    material.metalness = spec.metalness ?? (set ? 1 : 0);
    material.roughness = spec.roughness ?? (set ? 1 : 0.5);
    material.side = spec.side ?? THREE.FrontSide;

    if (physical) {
      material.clearcoat = spec.clearcoat;
      material.clearcoatRoughness = spec.clearcoatRoughness ?? 0.2;
    }
    if (set) {
      // One packed texture: R occlusion, G roughness, B metalness.
      material.map = set.map;
      material.normalMap = set.normalMap;
      material.roughnessMap = set.roughnessMap;
      material.metalnessMap = set.roughnessMap;
      material.aoMap = set.roughnessMap;
      const n = spec.normalScale ?? 1;
      material.normalScale.set(n, n);
      if (set.emissiveMap) {
        material.emissiveMap = set.emissiveMap;
        material.emissive.set('#ffffff');
        material.emissiveIntensity = spec.emissiveIntensity ?? 1.6;
      }
    } else if (spec.sprite) {
      material.map = this.textures.sprite(spec.sprite);
    }
    if (spec.emissive !== undefined) {
      material.emissive.set(spec.emissive);
      material.emissiveIntensity = spec.emissiveIntensity ?? 1;
    }
    if (spec.opacity !== undefined || spec.transparent) {
      material.transparent = true;
      material.opacity = spec.opacity ?? 1;
      material.depthWrite = false;
    }
    if (spec.scroll && set && !this._scrolling.some((s) => s.set === set)) {
      this._scrolling.push({ set, speed: spec.scroll });
    }
    return this._inject(material, spec.rim ?? 0.2, spec.features || []);
  }

  _waterfall(name) {
    const material = new THREE.ShaderMaterial({
      name,
      vertexShader: ENERGY_VERTEX,
      fragmentShader: FALL_FRAGMENT,
      uniforms: {
        uTime: this._time,
        uColor: { value: new THREE.Color(PALETTE.waterTeal) },
        uFoam: { value: new THREE.Color('#e6fffb').multiplyScalar(1.15) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    material.userData.uniforms = material.uniforms;
    return material;
  }

  // Adds rim light, hit flash and movement to a standard or physical material.
  // All of them share one piece of code; differences are defines, so programs are reused.
  _inject(material, rim, features) {
    const uniforms = {
      uRim: { value: rim },
      uRimColor: this._rimColor,
      uFlash: { value: 0 },
    };
    const time = this._time;
    const flashColor = this._flashColor;

    for (const feature of features) material.defines[feature] = '';
    material.userData.uniforms = uniforms;
    material.userData.look = { rim, features: [...features] };

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uRim = uniforms.uRim;
      shader.uniforms.uRimColor = uniforms.uRimColor;
      shader.uniforms.uFlash = uniforms.uFlash;
      shader.uniforms.uFlashColor = flashColor;
      shader.uniforms.uTime = time;
      shader.vertexShader = VERTEX_PARS + shader.vertexShader.replace('#include <begin_vertex>', VERTEX_MOVE);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', FRAGMENT_PARS)
        .replace('#include <opaque_fragment>', FRAGMENT_LIGHT);
    };
    material.customProgramCacheKey = () => 'home-by-six-lit';
    material.clone = () => this.instance(material);
    return material;
  }
}