// Renderer and image.
//
// The scene is drawn once into a multisampled HDR target. A mip chain makes the bloom, and
// one final pass does shock rings, heat haze, speed blur, filmic tone mapping, the grade of
// the theme, vignette, flash and fade. The canvas always has the size of the window; only
// the HDR target shrinks when frames run long.
//
// render(time) takes the Time object of core/clock.js, or plain seconds.
// Set pipeline.materials to the MaterialLibrary and the rim light follows the theme.

import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CAMERA, QUALITY } from '../data/tuning.js';
import { clamp, lerp, ease } from '../core/math.js';

const RINGS = 4;
const FLASH_LIGHTS = 3;
const BLOOM_LEVELS = 6;
const THEME_BLEND = 0.9;         // seconds
const RING_LIFE = 0.95;
const SUN_DISTANCE = 60;
const LEVELS = ['high', 'medium', 'low'];

// ================================================================ themes
// Directions point from the scene towards the light. Tints multiply, 1 = neutral.
export const THEMES = {
  // The painting: hard blue sky, burning city, warm key on the armour.
  title: {
    sunDir: [-0.5, 0.82, 0.78], sunColor: '#ffe6bd', sunIntensity: 3.3,
    skyColor: '#86b2ff', groundColor: '#8a56b4', skyIntensity: 1.15,
    rimADir: [-0.85, 0.5, -0.8], rimAColor: '#5aa2ff', rimAIntensity: 2.6,
    rimBDir: [0.9, 0.4, -0.75], rimBColor: '#ff8a34', rimBIntensity: 3.2,
    rimColor: '#ffb070', rimStrength: 1.1,
    fogColor: '#86a0ea', fogDensity: 0.0062,
    envTop: '#1c48c4', envHorizon: '#ffc48a', envGround: '#4a2a80', envSun: '#fff0d0', envIntensity: 0.75,
    exposure: 0.95, saturation: 1.14, contrast: 1.06,
    shadowTint: [0.94, 0.96, 1.1], highlightTint: [1.04, 1.01, 0.95],
    bloom: 0.95, vignette: 0.3, haze: 0.25, fadeColor: '#12205e',
  },
  // 07:10, gold and blue morning.
  promenade: {
    sunDir: [-0.72, 0.72, 0.7], sunColor: '#ffdca0', sunIntensity: 3.6,
    skyColor: '#9cc4ff', groundColor: '#c08a90', skyIntensity: 1.2,
    rimADir: [-0.9, 0.55, -0.7], rimAColor: '#ffc468', rimAIntensity: 3,
    rimBDir: [0.85, 0.5, -0.8], rimBColor: '#6aa8ff', rimBIntensity: 2.2,
    rimColor: '#ffd898', rimStrength: 1,
    fogColor: '#e4c4c0', fogDensity: 0.0078,
    envTop: '#3a80ea', envHorizon: '#ffdca0', envGround: '#8a5a7a', envSun: '#fff2cc', envIntensity: 0.8,
    exposure: 0.92, saturation: 1.12, contrast: 1.05,
    shadowTint: [0.95, 0.96, 1.08], highlightTint: [1.04, 1.01, 0.94],
    bloom: 0.85, vignette: 0.24, haze: 0.2, fadeColor: '#7a5a8a',
  },
  // 12:30, violet shafts and teal water.
  waterworks: {
    sunDir: [0.42, 0.9, 0.62], sunColor: '#e8d4ff', sunIntensity: 2.7,
    skyColor: '#9a86ff', groundColor: '#1fb0a8', skyIntensity: 1.35,
    rimADir: [-0.85, 0.35, -0.8], rimAColor: '#2ee6d4', rimAIntensity: 3,
    rimBDir: [0.9, 0.6, -0.7], rimBColor: '#ff9a4a', rimBIntensity: 2.4,
    rimColor: '#7cf0e4', rimStrength: 1.05,
    fogColor: '#6a58b8', fogDensity: 0.0125,
    envTop: '#6a50c8', envHorizon: '#8adce0', envGround: '#12686e', envSun: '#ffe8ff', envIntensity: 0.85,
    exposure: 1.06, saturation: 1.12, contrast: 1.05,
    shadowTint: [0.95, 0.96, 1.1], highlightTint: [1.02, 1.01, 0.98],
    bloom: 0.95, vignette: 0.3, haze: 0.3, fadeColor: '#2c1f66',
  },
  // 16:40, dusk over the neon plain.
  grid: {
    sunDir: [-0.55, 0.7, 0.8], sunColor: '#ffc4b4', sunIntensity: 2.6,
    skyColor: '#8a7cff', groundColor: '#d0305a', skyIntensity: 1.3,
    rimADir: [-0.9, 0.35, -0.7], rimAColor: '#ff3a4c', rimAIntensity: 3.4,
    rimBDir: [0.9, 0.45, -0.7], rimBColor: '#3a8cff', rimBIntensity: 3.6,
    rimColor: '#8aa8ff', rimStrength: 1.15,
    fogColor: '#8e4aa4', fogDensity: 0.0066,
    envTop: '#3a2a9a', envHorizon: '#ff7c8c', envGround: '#2c1a78', envSun: '#ffd8c0', envIntensity: 0.9,
    exposure: 1.08, saturation: 1.15, contrast: 1.06,
    shadowTint: [0.97, 0.94, 1.12], highlightTint: [1.04, 0.99, 0.98],
    bloom: 1.15, vignette: 0.3, haze: 0.15, fadeColor: '#2c1660',
  },
  // 17:15, the citadel under fire.
  arena: {
    sunDir: [-0.62, 0.72, 0.76], sunColor: '#ffd0a0', sunIntensity: 3,
    skyColor: '#8a80f0', groundColor: '#c0582c', skyIntensity: 1.2,
    rimADir: [-0.9, 0.4, -0.7], rimAColor: '#6a8cff', rimAIntensity: 3,
    rimBDir: [0.9, 0.35, -0.75], rimBColor: '#ff6a24', rimBIntensity: 4,
    rimColor: '#ff9c60', rimStrength: 1.2,
    fogColor: '#a8586c', fogDensity: 0.0075,
    envTop: '#34309a', envHorizon: '#ff9450', envGround: '#4a2050', envSun: '#ffe0b0', envIntensity: 0.85,
    exposure: 1.02, saturation: 1.14, contrast: 1.07,
    shadowTint: [0.96, 0.94, 1.1], highlightTint: [1.05, 1, 0.94],
    bloom: 1.1, vignette: 0.34, haze: 0.5, fadeColor: '#40204c',
  },
  // 17:58, porch light.
  home: {
    sunDir: [0.6, 0.62, 0.82], sunColor: '#ffc088', sunIntensity: 2.5,
    skyColor: '#8c90e8', groundColor: '#b0684c', skyIntensity: 1.15,
    rimADir: [-0.85, 0.5, -0.8], rimAColor: '#ffb060', rimAIntensity: 2.8,
    rimBDir: [0.9, 0.5, -0.7], rimBColor: '#7c90ff', rimBIntensity: 1.8,
    rimColor: '#ffc890', rimStrength: 0.9,
    fogColor: '#d08c94', fogDensity: 0.009,
    envTop: '#4a50b0', envHorizon: '#ffb080', envGround: '#6a3c44', envSun: '#ffe6c0', envIntensity: 0.8,
    exposure: 0.98, saturation: 1.08, contrast: 1.03,
    shadowTint: [0.98, 0.95, 1.07], highlightTint: [1.05, 1.01, 0.93],
    bloom: 0.9, vignette: 0.36, haze: 0, fadeColor: '#4a2a50',
  },
};

function resolveTheme(definition) {
  const out = {};
  for (const [key, value] of Object.entries(definition)) {
    if (typeof value === 'string') out[key] = new THREE.Color(value);
    else if (Array.isArray(value)) out[key] = value.slice();
    else out[key] = value;
  }
  return out;
}

function copyLook(look) {
  const out = {};
  for (const [key, value] of Object.entries(look)) {
    out[key] = value.isColor ? value.clone() : Array.isArray(value) ? value.slice() : value;
  }
  return out;
}

function mixLook(out, a, b, k) {
  for (const key of Object.keys(out)) {
    const value = out[key];
    if (value.isColor) value.lerpColors(a[key], b[key], k);
    else if (Array.isArray(value)) for (let i = 0; i < value.length; i++) value[i] = lerp(a[key][i], b[key][i], k);
    else out[key] = lerp(a[key], b[key], k);
  }
}

// ================================================================ shaders
const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const DOWN_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uPrefilter;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;

vec3 tap( float x, float y ) {
  vec3 c = texture2D( tSource, vUv + vec2( x, y ) * uTexel ).rgb;
  return clamp( c, vec3( 0.0 ), vec3( 48.0 ) );
}

float calm( vec3 c ) {
  return 1.0 / ( 1.0 + max( c.r, max( c.g, c.b ) ) );
}

void main() {
  vec3 a = tap( -2.0, 2.0 );
  vec3 b = tap( 0.0, 2.0 );
  vec3 c = tap( 2.0, 2.0 );
  vec3 d = tap( -2.0, 0.0 );
  vec3 e = tap( 0.0, 0.0 );
  vec3 f = tap( 2.0, 0.0 );
  vec3 g = tap( -2.0, -2.0 );
  vec3 h = tap( 0.0, -2.0 );
  vec3 i = tap( 2.0, -2.0 );
  vec3 j = tap( -1.0, 1.0 );
  vec3 k = tap( 1.0, 1.0 );
  vec3 l = tap( -1.0, -1.0 );
  vec3 m = tap( 1.0, -1.0 );

  vec3 box0 = ( j + k + l + m ) * 0.25;
  vec3 box1 = ( a + b + d + e ) * 0.25;
  vec3 box2 = ( b + c + e + f ) * 0.25;
  vec3 box3 = ( d + e + g + h ) * 0.25;
  vec3 box4 = ( e + f + h + i ) * 0.25;

  vec3 color;
  if ( uPrefilter > 0.5 ) {
    // Weighted so that a single hot pixel cannot flicker through the whole frame.
    float w0 = 0.5 * calm( box0 );
    float w1 = 0.125 * calm( box1 );
    float w2 = 0.125 * calm( box2 );
    float w3 = 0.125 * calm( box3 );
    float w4 = 0.125 * calm( box4 );
    color = ( box0 * w0 + box1 * w1 + box2 * w2 + box3 * w3 + box4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 );
    float peak = max( color.r, max( color.g, color.b ) );
    float soft = clamp( peak - uThreshold + uKnee, 0.0, 2.0 * uKnee );
    soft = soft * soft / ( 4.0 * uKnee + 1e-4 );
    color *= max( soft, peak - uThreshold ) / max( peak, 1e-4 );
  } else {
    color = box0 * 0.5 + ( box1 + box2 + box3 + box4 ) * 0.125;
  }
  gl_FragColor = vec4( color, 1.0 );
}
`;

const UP_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;

vec3 tap( float x, float y ) {
  return texture2D( tSource, vUv + vec2( x, y ) * uTexel ).rgb;
}

void main() {
  vec3 color = tap( 0.0, 0.0 ) * 4.0;
  color += ( tap( -1.0, 0.0 ) + tap( 1.0, 0.0 ) + tap( 0.0, -1.0 ) + tap( 0.0, 1.0 ) ) * 2.0;
  color += tap( -1.0, -1.0 ) + tap( 1.0, -1.0 ) + tap( -1.0, 1.0 ) + tap( 1.0, 1.0 );
  gl_FragColor = vec4( color * ( uWeight / 16.0 ), 1.0 );
}
`;

const FINAL_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uAspect;
uniform float uTime;
uniform float uHaze;
uniform float uBlur;
uniform float uBlurSide;
uniform float uBloom;
uniform float uExposure;
uniform float uSaturation;
uniform float uContrast;
uniform float uVignette;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform vec3 uFlashColor;
uniform float uFlash;
uniform vec3 uFadeColor;
uniform float uFade;
uniform vec4 uRings[ ${RINGS} ];
varying vec2 vUv;

float grain( vec2 p ) {
  return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}

vec3 fetchScene( vec2 at, vec2 split ) {
  vec3 c;
  c.r = texture2D( tScene, at + split ).r;
  c.g = texture2D( tScene, at ).g;
  c.b = texture2D( tScene, at - split ).b;
  return clamp( c, vec3( 0.0 ), vec3( 48.0 ) );
}

vec3 filmic( vec3 x ) {
  return clamp( ( x * ( 2.51 * x + 0.03 ) ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ), 0.0, 1.0 );
}

vec3 encodeDisplay( vec3 c ) {
  return mix( c * 12.92, 1.055 * pow( max( c, vec3( 1e-5 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, step( vec3( 0.0031308 ), c ) );
}

void main() {
  vec2 at = vUv;
  vec2 warp = vec2( 0.0 );
  float glint = 0.0;

  for ( int i = 0; i < ${RINGS}; i ++ ) {
    vec4 ring = uRings[ i ];
    if ( ring.w <= 0.0001 ) continue;
    vec2 d = ( vUv - ring.xy ) * vec2( uAspect, 1.0 );
    float r = length( d );
    float width = 0.028 + ring.z * 0.1;
    float x = ( r - ring.z ) / width;
    float wave = exp( -x * x ) * ring.w;
    vec2 direction = d / max( r, 1e-4 );
    warp -= direction * vec2( 1.0 / uAspect, 1.0 ) * wave * 0.055;
    glint += wave * smoothstep( -0.2, 0.9, x );
  }

  if ( uHaze > 0.001 ) {
    float low = 1.0 - smoothstep( 0.2, 0.95, vUv.y );
    float a = sin( vUv.y * 71.0 - uTime * 6.1 + sin( vUv.x * 23.0 + uTime * 1.7 ) * 1.7 );
    float b = cos( vUv.y * 39.0 - uTime * 4.3 + vUv.x * 31.0 );
    warp += vec2( a * 0.0012 + b * 0.0007, b * 0.0008 ) * uHaze * low;
  }
  at += warp;

  vec2 centred = vUv - 0.5;
  vec2 split = centred * dot( centred, centred ) * 0.0035 + warp * 0.22;
  vec3 color;

  if ( uBlur > 0.002 || abs( uBlurSide ) > 0.002 ) {
    vec2 stretch = centred * vec2( 1.0, 0.55 ) * uBlur * 0.22 * smoothstep( 0.05, 0.6, length( centred ) );
    stretch.x += uBlurSide * 0.09;
    float jitter = grain( gl_FragCoord.xy ) - 0.5;
    vec3 sum = vec3( 0.0 );
    for ( int i = 0; i < 10; i ++ ) {
      float t = ( float( i ) + 0.5 + jitter ) / 10.0 - 0.5;
      sum += clamp( texture2D( tScene, at + stretch * t ).rgb, vec3( 0.0 ), vec3( 48.0 ) );
    }
    color = sum / 10.0;
  } else {
    color = fetchScene( at, split );
  }

  color += texture2D( tBloom, at ).rgb * uBloom;
  color *= 1.0 + glint * 0.35;

  float corner = dot( centred * vec2( mix( 1.0, uAspect, 0.35 ), 1.0 ), centred * vec2( mix( 1.0, uAspect, 0.35 ), 1.0 ) );
  color *= 1.0 - uVignette * smoothstep( 0.12, 0.75, corner );

  color = filmic( color * uExposure );

  float light = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
  color = max( mix( vec3( light ), color, uSaturation ), vec3( 0.0 ) );
  color *= mix( uShadowTint, uHighlightTint, smoothstep( 0.02, 0.7, light ) );

  color = encodeDisplay( clamp( color, 0.0, 1.0 ) );
  color = ( color - 0.46 ) * uContrast + 0.46;
  color = mix( color, uFlashColor, uFlash );
  color = mix( color, uFadeColor, uFade );
  color += ( grain( gl_FragCoord.xy + fract( uTime ) * 61.0 ) - 0.5 ) * 0.014;
  gl_FragColor = vec4( clamp( color, 0.0, 1.0 ), 1.0 );
}
`;

// Only used when multisampling is off.
const FXAA_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
varying vec2 vUv;

float lightOf( vec3 c ) {
  return dot( c, vec3( 0.299, 0.587, 0.114 ) );
}

void main() {
  vec3 m = texture2D( tSource, vUv ).rgb;
  float nw = lightOf( texture2D( tSource, vUv + vec2( -1.0, 1.0 ) * uTexel ).rgb );
  float ne = lightOf( texture2D( tSource, vUv + vec2( 1.0, 1.0 ) * uTexel ).rgb );
  float sw = lightOf( texture2D( tSource, vUv + vec2( -1.0, -1.0 ) * uTexel ).rgb );
  float se = lightOf( texture2D( tSource, vUv + vec2( 1.0, -1.0 ) * uTexel ).rgb );
  float mid = lightOf( m );
  float low = min( mid, min( min( nw, ne ), min( sw, se ) ) );
  float high = max( mid, max( max( nw, ne ), max( sw, se ) ) );
  if ( high - low < max( 0.04, high * 0.11 ) ) {
    gl_FragColor = vec4( m, 1.0 );
    return;
  }
  vec2 dir = vec2( ( sw + se ) - ( nw + ne ), ( nw + sw ) - ( ne + se ) );
  float reduce = max( ( nw + ne + sw + se ) * 0.03125, 0.0078 );
  float scale = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + reduce );
  dir = clamp( dir * scale, vec2( -8.0 ), vec2( 8.0 ) ) * uTexel;
  vec3 a = 0.5 * ( texture2D( tSource, vUv - dir / 6.0 ).rgb + texture2D( tSource, vUv + dir / 6.0 ).rgb );
  vec3 b = a * 0.5 + 0.25 * ( texture2D( tSource, vUv - dir * 0.5 ).rgb + texture2D( tSource, vUv + dir * 0.5 ).rgb );
  float l = lightOf( b );
  gl_FragColor = vec4( l < low || l > high ? a : b, 1.0 );
}
`;

// What polished armour sees: sky, ground, the sun and a few long studio lights.
const ENV_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const ENV_FRAGMENT = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uRimA;
uniform vec3 uRimB;
varying vec3 vDir;

float softbox( vec3 d, vec3 centre, vec3 right, float w, float h ) {
  vec3 up = normalize( cross( centre, right ) );
  float facing = step( 0.0, dot( d, centre ) );
  float x = abs( dot( d, right ) );
  float y = abs( dot( d, up ) );
  return facing * ( 1.0 - smoothstep( w * 0.7, w, x ) ) * ( 1.0 - smoothstep( h * 0.7, h, y ) );
}

void main() {
  vec3 d = normalize( vDir );
  vec3 color = mix( uHorizon, uTop, smoothstep( 0.0, 0.65, d.y ) );
  color = mix( color, uGround, smoothstep( 0.02, -0.12, -abs( min( d.y, 0.0 ) ) ) * 0.0 + ( 1.0 - smoothstep( -0.16, 0.02, d.y ) ) );
  float sun = max( dot( d, normalize( uSunDir ) ), 0.0 );
  color += uSun * ( pow( sun, 220.0 ) * 26.0 + pow( sun, 14.0 ) * 0.9 );
  color += uSun * 3.4 * softbox( d, normalize( vec3( -0.35, 0.75, 0.6 ) ), normalize( vec3( 0.86, 0.0, 0.5 ) ), 0.55, 0.12 );
  color += uRimA * 2.6 * softbox( d, normalize( vec3( -0.9, 0.15, -0.35 ) ), normalize( vec3( -0.36, 0.0, 0.93 ) ), 0.14, 0.7 );
  color += uRimB * 2.6 * softbox( d, normalize( vec3( 0.9, 0.15, -0.35 ) ), normalize( vec3( 0.36, 0.0, 0.93 ) ), 0.14, 0.7 );
  gl_FragColor = vec4( color, 1.0 );
}
`;

function quadMaterial(fragmentShader, uniforms, extra = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: QUAD_VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
    ...extra,
  });
}

function hdrTarget(w, h, options = {}) {
  return new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
    ...options,
  });
}

// ================================================================ pipeline
export class Pipeline {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    const renderer = this.renderer;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA.shots.follow.fov, 1, CAMERA.near, CAMERA.far);
    this.camera.position.set(0, 2, 9);
    this.camera.lookAt(0, 1.5, 0);
    this.scene.add(this.camera);

    this.width = 0;
    this.height = 0;
    this.aspect = 1;
    this.materials = null;
    this.onQuality = null;          // called with (levelName, level) after a change
    this.stats = { fps: 60, frameMs: 16.7, scale: 1, level: QUALITY.initial, calls: 0, triangles: 0, width: 0, height: 0 };

    this._level = QUALITY.initial;
    this._scale = 1;
    this._ceiling = 1;
    this._over = 0;
    this._under = 0;
    this._sinceRaise = Infinity;
    this._lastSeconds = null;
    this._haze = 0;
    this._blur = 0;
    this._blurSide = 0;
    this._vector = new THREE.Vector3();
    this._environments = new Map();

    this._buildLights();
    this._buildPasses();

    this.theme = null;
    this._targetLook = null;
    this._fromLook = null;
    this._blend = 1;
    this.look = resolveTheme(THEMES.title);
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.006);
    this.scene.background = new THREE.Color();
    this.setTheme('title', { instant: true });

    this._shadow = { x: 0, y: 1, radius: 12 };
    this.resize();
    this.focusShadow(0, 1, 12);

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  get quality() {
    return QUALITY.levels[this._level];
  }

  // ---------------------------------------------------------------- set-up
  _buildLights() {
    const scene = this.scene;
    const size = this.quality.shadowMap;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2.5;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = SUN_DISTANCE * 2.4;
    scene.add(this.sun, this.sun.target);

    this.skyFill = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
    scene.add(this.skyFill);

    this.rimA = new THREE.DirectionalLight(0xffffff, 2);
    this.rimB = new THREE.DirectionalLight(0xffffff, 2);
    scene.add(this.rimA, this.rimA.target, this.rimB, this.rimB.target);

    // Always part of the scene: adding lights later would recompile every shader.
    this._flashes = [];
    for (let i = 0; i < FLASH_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 34, 2);
      light.position.set(0, -50, 0);
      scene.add(light);
      this._flashes.push({ light, peak: 0, t: 0, seconds: 1 });
    }
  }

  _buildPasses() {
    this._sceneTarget = hdrTarget(4, 4, { depthBuffer: true, samples: this.quality.samples });
    this._sceneTarget.texture.name = 'scene.hdr';
    this._bloomTargets = [];
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const target = hdrTarget(4, 4);
      target.texture.name = `bloom.${i}`;
      this._bloomTargets.push(target);
    }
    this._bloomCount = BLOOM_LEVELS;
    this._displayTarget = hdrTarget(4, 4, { type: THREE.UnsignedByteType });

    this._down = quadMaterial(DOWN_FRAGMENT, {
      tSource: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uPrefilter: { value: 0 },
      uThreshold: { value: 1.15 },
      uKnee: { value: 0.45 },
    });
    this._up = quadMaterial(UP_FRAGMENT, {
      tSource: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uWeight: { value: 0.86 },
    }, { blending: THREE.AdditiveBlending, transparent: true });
    this._final = quadMaterial(FINAL_FRAGMENT, {
      tScene: { value: this._sceneTarget.texture },
      tBloom: { value: this._bloomTargets[0].texture },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uHaze: { value: 0 },
      uBlur: { value: 0 },
      uBlurSide: { value: 0 },
      uBloom: { value: 0.25 },
      uExposure: { value: 1 },
      uSaturation: { value: 1 },
      uContrast: { value: 1 },
      uVignette: { value: 0.3 },
      uShadowTint: { value: new THREE.Vector3(1, 1, 1) },
      uHighlightTint: { value: new THREE.Vector3(1, 1, 1) },
      uFlashColor: { value: new THREE.Vector3(1, 1, 1) },
      uFlash: { value: 0 },
      uFadeColor: { value: new THREE.Vector3(0, 0, 0) },
      uFade: { value: 0 },
      uRings: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    });
    this._fxaa = quadMaterial(FXAA_FRAGMENT, {
      tSource: { value: this._displayTarget.texture },
      uTexel: { value: new THREE.Vector2() },
    });
    this._quad = new FullScreenQuad(this._final);

    this._rings = Array.from({ length: RINGS }, () => ({
      position: new THREE.Vector3(), strength: 0, speed: 1, t: RING_LIFE,
    }));
  }

  // ---------------------------------------------------------------- size
  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio);
    this.width = w;
    this.height = h;
    this.aspect = w / h;
    this._ratio = ratio;
    this._deviceRatio = window.devicePixelRatio || 1;

    this.renderer.setDrawingBufferSize(w, h, ratio);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this._final.uniforms.uAspect.value = this.aspect;
    this._sizeTargets();
  }

  _sizeTargets() {
    const fullW = Math.max(2, Math.floor(this.width * this._ratio));
    const fullH = Math.max(2, Math.floor(this.height * this._ratio));
    const w = Math.max(2, Math.round(fullW * this._scale));
    const h = Math.max(2, Math.round(fullH * this._scale));
    this._sceneTarget.setSize(w, h);

    let bw = w;
    let bh = h;
    this._bloomCount = 0;
    for (const target of this._bloomTargets) {
      bw = Math.max(1, Math.floor(bw / 2));
      bh = Math.max(1, Math.floor(bh / 2));
      if (this._bloomCount > 0 && Math.min(bw, bh) < 6) break;
      target.setSize(bw, bh);
      this._bloomCount++;
    }
    if (this.quality.samples === 0) this._displayTarget.setSize(fullW, fullH);
    this._fxaa.uniforms.uTexel.value.set(1 / fullW, 1 / fullH);
    this.stats.width = w;
    this.stats.height = h;
    this.stats.scale = this._scale;
  }

  // ---------------------------------------------------------------- quality
  setQuality(levelName) {
    if (!QUALITY.levels[levelName] || levelName === this._level) return;
    this._level = levelName;
    this.stats.level = levelName;
    const level = this.quality;

    this._sceneTarget.samples = level.samples;
    this._sceneTarget.dispose();

    const shadow = this.sun.shadow;
    shadow.mapSize.set(level.shadowMap, level.shadowMap);
    if (shadow.map) {
      shadow.map.dispose();
      shadow.map = null;
    }
    this.resize();
    this.focusShadow(this._shadow.x, this._shadow.y, this._shadow.radius);
    if (this.onQuality) this.onQuality(levelName, level);
  }

  _watchFrames(realDt) {
    if (!(realDt > 0)) return;
    const stats = this.stats;
    stats.frameMs = lerp(stats.frameMs, realDt * 1000, 0.06);
    stats.fps = 1000 / Math.max(1, stats.frameMs);
    this._sinceRaise += realDt;

    if (realDt > QUALITY.targetFrame * 1.22) {
      this._over += Math.min(realDt, 0.1);
      this._under = Math.max(0, this._under - realDt * 4);
    } else {
      this._over = Math.max(0, this._over - realDt * 1.5);
      this._under += realDt;
    }

    if (this._over > QUALITY.dropAfter) {
      const severe = stats.frameMs > QUALITY.targetFrame * 2000;
      this._over = 0;
      this._under = 0;
      if (this._scale > QUALITY.minScale + 0.01) {
        this._scale = Math.max(QUALITY.minScale, this._scale - (severe ? 0.2 : 0.1));
        // The last raise was too much: remember that and stop trying.
        if (this._sinceRaise < 4) this._ceiling = this._scale;
        this._sizeTargets();
      } else {
        const next = LEVELS[LEVELS.indexOf(this._level) + 1];
        if (next) {
          this._scale = 0.85;
          this._ceiling = 1;
          this.setQuality(next);
        }
      }
    } else if (this._under > QUALITY.raiseAfter && this._scale < this._ceiling - 0.01) {
      this._under = 0;
      this._sinceRaise = 0;
      this._scale = Math.min(this._ceiling, this._scale + 0.1);
      this._sizeTargets();
    }
  }

  // ---------------------------------------------------------------- themes
  setTheme(theme, { instant = false } = {}) {
    const definition = THEMES[theme];
    if (!definition) {
      console.warn(`Pipeline: no theme called "${theme}"`);
      return;
    }
    if (theme === this.theme && !instant) return;
    this.theme = theme;
    this._targetLook = resolveTheme(definition);
    this.scene.environment = this._environment(theme);
    if (instant) {
      this.look = copyLook(this._targetLook);
      this._blend = 1;
    } else {
      this._fromLook = copyLook(this.look);
      this._blend = 0;
    }
    this._applyLook();
  }

  _advanceTheme(realDt) {
    if (this._blend >= 1) return;
    this._blend = Math.min(1, this._blend + realDt / THEME_BLEND);
    mixLook(this.look, this._fromLook, this._targetLook, ease.inOutSine(this._blend));
    this._applyLook();
  }

  _applyLook() {
    const look = this.look;
    this.sun.color.copy(look.sunColor);
    this.sun.intensity = look.sunIntensity;
    this.skyFill.color.copy(look.skyColor);
    this.skyFill.groundColor.copy(look.groundColor);
    this.skyFill.intensity = look.skyIntensity;
    this.rimA.color.copy(look.rimAColor);
    this.rimA.intensity = look.rimAIntensity;
    this.rimB.color.copy(look.rimBColor);
    this.rimB.intensity = look.rimBIntensity;
    this.scene.fog.color.copy(look.fogColor);
    this.scene.fog.density = look.fogDensity;
    this.scene.background.copy(look.fogColor);
    this.scene.environmentIntensity = look.envIntensity;

    const u = this._final.uniforms;
    u.uExposure.value = look.exposure;
    u.uSaturation.value = look.saturation;
    u.uContrast.value = look.contrast;
    u.uVignette.value = look.vignette;
    u.uShadowTint.value.fromArray(look.shadowTint);
    u.uHighlightTint.value.fromArray(look.highlightTint);
    this._displayColor(look.fadeColor, u.uFadeColor.value);

    if (this.materials) this.materials.setRim(look.rimColor, look.rimStrength);
    if (this._shadow) this.focusShadow(this._shadow.x, this._shadow.y, this._shadow.radius);
  }

  // Flash and fade are mixed in after the display encoding.
  _displayColor(color, out) {
    const encoded = color.clone().convertLinearToSRGB();
    out.set(encoded.r, encoded.g, encoded.b);
  }

  _environment(theme) {
    const cached = this._environments.get(theme);
    if (cached) return cached;
    if (!this._pmrem) {
      this._pmrem = new THREE.PMREMGenerator(this.renderer);
      this._envMaterial = new THREE.ShaderMaterial({
        vertexShader: ENV_VERTEX,
        fragmentShader: ENV_FRAGMENT,
        side: THREE.BackSide,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uTop: { value: new THREE.Color() },
          uHorizon: { value: new THREE.Color() },
          uGround: { value: new THREE.Color() },
          uSun: { value: new THREE.Color() },
          uSunDir: { value: new THREE.Vector3() },
          uRimA: { value: new THREE.Color() },
          uRimB: { value: new THREE.Color() },
        },
      });
      this._envScene = new THREE.Scene();
      this._envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), this._envMaterial));
    }
    const look = THEMES[theme];
    const u = this._envMaterial.uniforms;
    u.uTop.value.set(look.envTop);
    u.uHorizon.value.set(look.envHorizon);
    u.uGround.value.set(look.envGround);
    u.uSun.value.set(look.envSun);
    u.uSunDir.value.fromArray(look.sunDir).normalize();
    u.uRimA.value.set(look.rimAColor);
    u.uRimB.value.set(look.rimBColor);
    const texture = this._pmrem.fromScene(this._envScene, 0.015, 0.1, 50).texture;
    this._environments.set(theme, texture);
    return texture;
  }

  // ---------------------------------------------------------------- lights
  // Fit the shadow map round (x, y). Moves in whole texels, so edges do not crawl.
  focusShadow(x, y, radius = 12) {
    const fitted = Math.ceil(radius * 2) / 2;
    this._shadow.x = x;
    this._shadow.y = y;
    this._shadow.radius = radius;
    const look = this.look;
    const direction = new THREE.Vector3().fromArray(look.sunDir).normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
    const up = direction.clone().cross(right);
    const texel = (fitted * 2) / this.sun.shadow.mapSize.x;
    const centre = new THREE.Vector3(x, y, -1);
    const a = Math.round(centre.dot(right) / texel) * texel;
    const b = Math.round(centre.dot(up) / texel) * texel;
    const c = centre.dot(direction);
    centre.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(direction, c);

    this.sun.target.position.copy(centre);
    this.sun.position.copy(centre).addScaledVector(direction, SUN_DISTANCE);
    const camera = this.sun.shadow.camera;
    if (camera.right !== fitted) {
      camera.left = -fitted;
      camera.right = fitted;
      camera.top = fitted;
      camera.bottom = -fitted;
      camera.updateProjectionMatrix();
    }
    for (const [light, dir] of [[this.rimA, look.rimADir], [this.rimB, look.rimBDir]]) {
      light.target.position.copy(centre);
      light.position.fromArray(dir).normalize().multiplyScalar(30).add(centre);
    }
  }

  // intensity in candela: 40 = muzzle flash, 400 = explosion, 2000 = the end of the boss
  flashLight(position, color, intensity = 200, seconds = 0.35) {
    let slot = this._flashes[0];
    for (const f of this._flashes) {
      if (f.light.intensity < slot.light.intensity) slot = f;
    }
    if (slot.light.intensity > intensity * 1.5) return;
    slot.light.position.set(position.x, position.y, position.z ?? 1);
    slot.light.color.set(color);
    slot.light.intensity = intensity;
    slot.peak = intensity;
    slot.seconds = Math.max(0.02, seconds);
    slot.t = 0;
  }

  _advanceFlashes(dt) {
    for (const f of this._flashes) {
      if (f.peak <= 0) continue;
      f.t += dt;
      const k = 1 - f.t / f.seconds;
      if (k <= 0) {
        f.peak = 0;
        f.light.intensity = 0;
      } else {
        f.light.intensity = f.peak * k * k;
      }
    }
  }

  // ---------------------------------------------------------------- image effects
  // speed in metres per second, strength about 0.3 (grenade) to 1.5 (Back Crack)
  addShockRing(worldPosition, strength = 1, speed = 16) {
    let slot = this._rings[0];
    for (const ring of this._rings) {
      if (ring.t > slot.t) slot = ring;
    }
    slot.position.set(worldPosition.x, worldPosition.y, worldPosition.z || 0);
    slot.strength = strength;
    slot.speed = speed;
    slot.t = 0;
  }

  _advanceRings(dt) {
    const uniforms = this._final.uniforms.uRings.value;
    const camera = this.camera;
    const spread = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const enabled = this.quality.distortion;
    const v = this._vector;
    for (let i = 0; i < RINGS; i++) {
      const ring = this._rings[i];
      const out = uniforms[i];
      if (ring.t >= RING_LIFE || !enabled) {
        ring.t = Math.min(RING_LIFE, ring.t + dt);
        out.w = 0;
        continue;
      }
      ring.t += dt;
      const depth = -v.copy(ring.position).applyMatrix4(camera.matrixWorldInverse).z;
      if (depth < 0.2) {
        out.w = 0;
        continue;
      }
      v.applyMatrix4(camera.projectionMatrix);
      const k = clamp(ring.t / RING_LIFE, 0, 1);
      out.set(
        v.x * 0.5 + 0.5,
        v.y * 0.5 + 0.5,
        (ring.speed * RING_LIFE * ease.outQuad(k) * 0.8) / (depth * spread),
        ring.strength * (1 - k) * (1 - k),
      );
    }
  }

  // Added to the haze the theme already has.
  setHaze(amount) {
    this._haze = Math.max(0, amount);
  }

  // amount: streaks away from the centre. sideways: -1..1, for whip pans.
  setBlur(amount, sideways = 0) {
    this._blur = Math.max(0, amount);
    this._blurSide = sideways;
  }

  setFlash(color, amount) {
    const u = this._final.uniforms;
    u.uFlash.value = clamp(amount, 0, 1);
    if (amount > 0) this._displayColor(new THREE.Color(color), u.uFlashColor.value);
  }

  // 1 = entirely the fade colour of the theme, which is never black.
  setFade(amount) {
    this._final.uniforms.uFade.value = clamp(amount, 0, 1);
  }

  // ---------------------------------------------------------------- preparation
  // Compile shaders and upload textures before something is shown for the first time.
  async precompile(object3D) {
    const renderer = this.renderer;
    // Programs depend on the target they are drawn to.
    const previous = renderer.getRenderTarget();
    let ready = null;
    try {
      renderer.setRenderTarget(this._sceneTarget);
      ready = renderer.compileAsync(object3D, this.camera, this.scene);
    } catch (error) {
      console.warn('Pipeline: precompile skipped', error);
    } finally {
      renderer.setRenderTarget(previous);
    }

    const textures = new Set();
    object3D.traverse((node) => {
      if (!node.material) return;
      const list = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of list) {
        for (const value of Object.values(material)) {
          if (value && value.isTexture && !value.isRenderTargetTexture) textures.add(value);
        }
      }
    });
    let count = 0;
    for (const texture of textures) {
      if (texture.image) renderer.initTexture(texture);
      if (++count % 3 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (ready) {
      const limit = new Promise((resolve) => setTimeout(resolve, 8000));
      await Promise.race([ready.catch(() => {}), limit]);
    }
    return object3D;
  }

  // ---------------------------------------------------------------- frame
  _readTime(time) {
    if (time && typeof time === 'object') return time;
    const now = time || 0;
    const dt = this._lastSeconds === null ? 1 / 60 : clamp(now - this._lastSeconds, 0, 0.1);
    this._lastSeconds = now;
    return { now, dt, realDt: dt };
  }

  render(time) {
    const { now, dt, realDt } = this._readTime(time);
    const renderer = this.renderer;

    this._watchFrames(realDt);
    if (window.innerWidth !== this.width || window.innerHeight !== this.height
      || (window.devicePixelRatio || 1) !== this._deviceRatio) this.resize();
    this._advanceTheme(realDt);
    this._advanceFlashes(dt);

    renderer.info.reset();
    renderer.setRenderTarget(this._sceneTarget);
    renderer.render(this.scene, this.camera);
    this.stats.calls = renderer.info.render.calls;
    this.stats.triangles = renderer.info.render.triangles;

    this._renderBloom();
    this._advanceRings(dt);

    const level = this.quality;
    const u = this._final.uniforms;
    u.uTime.value = now % 600;
    u.uHaze.value = level.distortion ? this.look.haze + this._haze : 0;
    u.uBlur.value = this._blur;
    u.uBlurSide.value = this._blurSide;
    u.uBloom.value = this.look.bloom * level.bloom * 0.26;
    this._quad.material = this._final;
    if (level.samples === 0) {
      renderer.setRenderTarget(this._displayTarget);
      this._quad.render(renderer);
      this._quad.material = this._fxaa;
    }
    renderer.setRenderTarget(null);
    this._quad.render(renderer);
  }

  _renderBloom() {
    const renderer = this.renderer;
    const targets = this._bloomTargets;
    const count = this._bloomCount;

    this._quad.material = this._down;
    let source = this._sceneTarget;
    for (let i = 0; i < count; i++) {
      const u = this._down.uniforms;
      u.tSource.value = source.texture;
      u.uTexel.value.set(1 / source.width, 1 / source.height);
      u.uPrefilter.value = i === 0 ? 1 : 0;
      renderer.setRenderTarget(targets[i]);
      this._quad.render(renderer);
      source = targets[i];
    }

    this._quad.material = this._up;
    for (let i = count - 1; i > 0; i--) {
      const u = this._up.uniforms;
      u.tSource.value = targets[i].texture;
      u.uTexel.value.set(1 / targets[i].width, 1 / targets[i].height);
      renderer.setRenderTarget(targets[i - 1]);
      this._quad.render(renderer);
    }
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this._sceneTarget.dispose();
    this._displayTarget.dispose();
    for (const target of this._bloomTargets) target.dispose();
    for (const texture of this._environments.values()) texture.dispose();
    if (this._pmrem) this._pmrem.dispose();
    for (const material of [this._down, this._up, this._final, this._fxaa]) material.dispose();
    this._quad.dispose();
    this.renderer.dispose();
  }
}