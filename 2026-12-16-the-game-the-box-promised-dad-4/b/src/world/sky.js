// Sky and horizon for each theme.
//
// Everything here is far away: the dome has no distance at all, smoke columns and ships
// travel with most of the camera's movement. The neon grid lies on real world coordinates,
// so its lines stand still while the camera runs past.

import * as THREE from 'three';
import { Rng, clamp, damp, TAU } from '../core/math.js';
import { PALETTE } from '../data/tuning.js';
import { THEMES } from '../render/pipeline.js';
import { lathe, bevelBox, loft, place, mergeByMaterial } from '../render/geometry.js';

// ================================================================ looks
// sun: [azimuth, elevation] in radians, 0 = straight ahead of the camera, + = to the right.
// The haze at the horizon is always the fog colour of the same theme.
const LOOKS = {
  title: {
    zenith: '#0c2c9e', upper: '#2c6ce0', ground: '#3c2474',
    sun: [-0.62, 0.42], sunColor: '#ffe9bc', sunSize: 0.03, sunGlow: 0.55,
    cloudLight: '#f4f2ff', cloudShade: '#6f7cd0', cloud: 0.5, stars: 0,
    fire: 1, city: '#5c4aa8', cityHeight: 1, smoke: 0.95, smokeLight: '#a890b4', smokeDark: '#42305c',
    ships: 3, grid: 1, gridY: -0.06, gridBase: '#241458',
  },
  promenade: {
    zenith: '#1f5fd0', upper: '#62a4f2', ground: '#a07a98',
    sun: [-0.5, 0.2], sunColor: '#ffdf98', sunSize: 0.05, sunGlow: 1,
    cloudLight: '#fff0d0', cloudShade: '#a08cc8', cloud: 0.72, stars: 0,
    fire: 0.5, city: '#a488c4', cityHeight: 0.9, smoke: 0.7, smokeLight: '#d8b8b4', smokeDark: '#7c6490',
    ships: 4, grid: 0, gridY: 0, gridBase: '#241458',
  },
  waterworks: {
    zenith: '#3c2c98', upper: '#6c58c8', ground: '#1a4a66',
    sun: [0.45, 0.5], sunColor: '#f2dcff', sunSize: 0.04, sunGlow: 0.6,
    cloudLight: '#c8b4f4', cloudShade: '#4c3c98', cloud: 0.85, stars: 0,
    fire: 0.4, city: '#4c3c94', cityHeight: 1.25, smoke: 0.6, smokeLight: '#8c78c0', smokeDark: '#3c2c70',
    ships: 2, grid: 0, gridY: 0, gridBase: '#241458',
  },
  grid: {
    zenith: '#1c1468', upper: '#5a2a9c', ground: '#2a1660',
    sun: [0.36, 0.07], sunColor: '#ff9a70', sunSize: 0.12, sunGlow: 1.1,
    cloudLight: '#ff9c9c', cloudShade: '#4c2a8c', cloud: 0.6, stars: 0.8,
    fire: 0.75, city: '#4a2a88', cityHeight: 0.9, smoke: 0.8, smokeLight: '#b4648c', smokeDark: '#3a1f64',
    ships: 5, grid: 1, gridY: -0.06, gridBase: '#1c1254',
  },
  arena: {
    zenith: '#201a74', upper: '#6a3a9c', ground: '#4a2450',
    sun: [-0.4, 0.1], sunColor: '#ffb468', sunSize: 0.08, sunGlow: 1.2,
    cloudLight: '#ffac70', cloudShade: '#5a3080', cloud: 0.9, stars: 0.35,
    fire: 1.2, city: '#5c2e70', cityHeight: 1.2, smoke: 1, smokeLight: '#b87068', smokeDark: '#40244c',
    ships: 5, grid: 0.7, gridY: -0.9, gridBase: '#2a1450',
  },
  home: {
    zenith: '#34388c', upper: '#8c62ac', ground: '#7c4c5c',
    sun: [0.55, 0.06], sunColor: '#ffc080', sunSize: 0.06, sunGlow: 0.9,
    cloudLight: '#ffc8a4', cloudShade: '#8458a0', cloud: 0.55, stars: 0.5,
    fire: 0.06, city: '#8a5890', cityHeight: 0.8, smoke: 0.22, smokeLight: '#d09c9c', smokeDark: '#7c5484',
    ships: 1, grid: 0, gridY: 0, gridBase: '#241458',
  },
};

const FAR_FOLLOW = 0.86;          // share of the camera's x movement the far layer keeps
const SHIP_RANGE = 230;

// ================================================================ noise texture
function tileNoise(size, period, octaves, seed) {
  const rng = new Rng(seed);
  const out = new Float32Array(size * size);
  let amplitude = 1;
  for (let o = 0; o < octaves; o++) {
    const n = period << o;
    const lattice = new Float32Array(n * n);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
    for (let y = 0; y < size; y++) {
      const v = (y * n) / size;
      const j = Math.floor(v);
      const fv = v - j;
      const sv = fv * fv * (3 - 2 * fv);
      const a = (j % n) * n;
      const b = ((j + 1) % n) * n;
      for (let x = 0; x < size; x++) {
        const u = (x * n) / size;
        const i = Math.floor(u);
        const fu = u - i;
        const su = fu * fu * (3 - 2 * fu);
        const i0 = i % n;
        const i1 = (i + 1) % n;
        const top = lattice[a + i0] + (lattice[a + i1] - lattice[a + i0]) * su;
        const bottom = lattice[b + i0] + (lattice[b + i1] - lattice[b + i0]) * su;
        out[y * size + x] += (top + (bottom - top) * sv) * amplitude;
      }
    }
    amplitude *= 0.5;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of out) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) / (max - min);
  return out;
}

function createNoiseTexture() {
  const size = 256;
  const layers = [tileNoise(size, 4, 5, 901), tileNoise(size, 8, 5, 902), tileNoise(size, 3, 6, 903), tileNoise(size, 16, 4, 904)];
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 4; c++) data[i * 4 + c] = layers[c][i] * 255;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = 'sky.noise';
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// ================================================================ dome
const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4( mat3( viewMatrix ) * position * 100.0, 1.0 );
  gl_Position = vec4( p.xy, p.w * 0.999999, p.w );
}
`;

const DOME_FRAGMENT = /* glsl */ `
uniform sampler2D tNoise;
uniform float uTime;
uniform float uDrift;
uniform vec3 uZenith;
uniform vec3 uUpper;
uniform vec3 uHaze;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunSize;
uniform float uSunGlow;
uniform vec2 uSunAt;
uniform vec3 uCloudLight;
uniform vec3 uCloudShade;
uniform float uCloud;
uniform float uStars;
uniform vec3 uFireColor;
uniform float uFire;
uniform vec3 uCity;
uniform float uCityHeight;
uniform float uPulse;
varying vec3 vDir;

float hash1( float n ) {
  return fract( sin( n * 127.1 ) * 43758.5453 );
}

float hash2( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}

float cloudField( vec2 p ) {
  vec2 bend = texture2D( tNoise, p * 0.8 ).rg - 0.5;
  float big = texture2D( tNoise, p * 0.42 + bend * 0.11 ).r;
  float puff = texture2D( tNoise, p * 1.25 + bend * 0.08 + 0.37 ).g;
  return big * 0.66 + puff * 0.34;
}

// Roofs, stepped towers and domes along the horizon. x = coverage, y = window light.
vec2 skyline( float az, float el, float density, float tall, float seed ) {
  float x = az * density;
  float cell = floor( x );
  float f = fract( x ) - 0.5;
  float soft = fwidth( x ) + 1e-4;
  float softY = fwidth( el ) + 1e-5;
  float h1 = hash1( cell + seed );
  float h2 = hash1( cell * 1.7 + seed + 9.0 );
  float halfWidth = 0.3 + h2 * 0.2;
  float height = tall * ( 0.3 + 0.7 * h1 * h1 );
  float shape = height;
  if ( h2 > 0.6 ) {
    float q = clamp( abs( f ) / halfWidth, 0.0, 1.0 );
    shape = height * 0.62 + sqrt( 1.0 - q * q ) * halfWidth / density * 0.9;
  } else {
    float tier = floor( abs( f ) / halfWidth * 3.0 ) / 3.0;
    shape = height * ( 1.0 - tier * 0.55 );
  }
  float cover = ( 1.0 - smoothstep( halfWidth - soft, halfWidth + soft, abs( f ) ) )
    * ( 1.0 - smoothstep( shape - softY, shape + softY, el ) );
  vec2 pane = vec2( x * 14.0, el * density * 18.0 );
  float lit = step( 0.83, hash2( floor( pane ) + seed ) );
  vec2 inside = abs( fract( pane ) - 0.5 );
  lit *= step( inside.x, 0.3 ) * step( inside.y, 0.28 );
  lit *= 1.0 - smoothstep( 0.2, 0.7, fwidth( pane.x ) );
  return vec2( cover, lit * cover );
}

void main() {
  vec3 d = normalize( vDir );
  float el = asin( clamp( d.y, -1.0, 1.0 ) );
  float az = atan( d.x, -d.z );
  float up = max( el, 0.0 );

  // Gradient laid on with a wide brush.
  float brush = texture2D( tNoise, vec2( az * 0.42 + up * 0.5, up * 1.5 - az * 0.12 ) ).b - 0.5;
  float fine = texture2D( tNoise, vec2( az * 1.6 + up * 1.2, up * 6.0 - az * 0.5 ) ).a - 0.5;
  float level = up + brush * 0.07;
  vec3 color = mix( uHaze, uUpper, smoothstep( 0.0, 0.3, level ) );
  color = mix( color, uZenith, smoothstep( 0.2, 0.85, level ) );
  color *= 1.0 + brush * 0.16 + fine * 0.07;

  // Stars, for those still at work.
  if ( uStars > 0.01 ) {
    vec2 starUv = vec2( az, el ) * 70.0;
    vec2 id = floor( starUv );
    float pick = hash2( id );
    vec2 spot = fract( starUv ) - 0.5 - ( vec2( hash2( id + 3.1 ), hash2( id + 7.7 ) ) - 0.5 ) * 0.7;
    float star = step( 0.93, pick ) * ( 1.0 - smoothstep( 0.02, 0.1, length( spot ) ) );
    star *= 0.6 + 0.4 * sin( uTime * 2.0 + pick * 400.0 );
    color += vec3( 0.9, 0.92, 1.2 ) * star * uStars * smoothstep( 0.12, 0.45, up );
  }

  // Sun or moon.
  float facing = max( dot( d, uSunDir ), 0.0 );
  float away = acos( min( facing, 1.0 ) );
  float disc = 1.0 - smoothstep( uSunSize * 0.94, uSunSize * 1.04, away );
  float halo = exp( -away * 4.2 ) * 0.5 + exp( -away * 15.0 ) * 0.7;
  color += uSunColor * halo * uSunGlow;
  color = mix( color, uSunColor * 2.6, disc * 0.9 );

  // Thin high streaks.
  vec2 highAt = vec2( az * 0.24 + up * 0.35 + uDrift * 0.4, up * 2.1 - az * 0.16 );
  float streak = texture2D( tNoise, highAt ).b * 0.7 + texture2D( tNoise, highAt * vec2( 2.2, 3.4 ) ).a * 0.3;
  float high = smoothstep( 0.5, 0.82, streak ) * smoothstep( 0.1, 0.35, up ) * uCloud * 0.55;
  color = mix( color, mix( uCloudLight, uUpper, 0.25 ), high );

  // Cumulus banks with one lit side, in a few flat tones like the painting.
  for ( int i = 0; i < 2; i ++ ) {
    float layer = float( i );
    vec2 p = vec2( az * ( 0.75 + layer * 0.3 ) + uDrift * ( 0.7 + layer * 0.8 ) + layer * 0.41, up * ( 2.0 + layer * 0.9 ) + layer * 0.23 );
    float n = cloudField( p );
    vec2 toSun = normalize( uSunAt - vec2( az, el ) + 1e-4 );
    float n2 = cloudField( p + toSun * vec2( 0.06, 0.09 ) );
    float band = smoothstep( 0.0, 0.06, up ) * ( 1.0 - smoothstep( 0.26 + layer * 0.16, 0.75, up ) );
    float edge = 0.66 - uCloud * 0.24 + layer * 0.03;
    float body = smoothstep( edge, edge + 0.07, n + ( fine * 0.05 ) ) * band;
    float lit = clamp( 0.46 + ( n - n2 ) * 4.2 + fine * 0.3, 0.0, 1.0 );
    lit = mix( lit, floor( lit * 4.0 + 0.5 ) / 4.0, 0.45 );
    vec3 cloud = mix( uCloudShade, uCloudLight, lit );
    cloud += uSunColor * exp( -away * 3.4 ) * 0.35 * uSunGlow;
    cloud += uFireColor * uFire * exp( -up * 8.0 ) * ( 1.0 - lit ) * 0.55;
    cloud = mix( uHaze, cloud, smoothstep( 0.0, 0.2, up + 0.05 ) );
    color = mix( color, cloud, body * ( 0.92 - layer * 0.2 ) );
  }

  // Fires behind the horizon.
  float where = texture2D( tNoise, vec2( az * 0.16 + 0.2, 0.37 ) ).g;
  float flicker = 0.85 + 0.15 * sin( uTime * 7.0 + az * 9.0 ) * sin( uTime * 4.3 + az * 5.0 );
  float burn = exp( -up * 10.0 ) * smoothstep( 0.4, 0.78, where ) * flicker;
  color += uFireColor * burn * ( uFire * 0.95 + uPulse * 1.2 );
  color += uFireColor * uPulse * 0.16 * exp( -up * 2.4 );

  // Two rows of distant city.
  vec2 back = skyline( az + 0.013, el, 46.0, 0.055 * uCityHeight, 3.0 );
  vec3 cityBack = mix( uCity, uHaze, 0.62 );
  color = mix( color, cityBack + uFireColor * burn * 0.4 * uFire, back.x );
  color += vec3( 1.0, 0.72, 0.4 ) * back.y * 0.35;
  vec2 front = skyline( az, el, 30.0, 0.042 * uCityHeight, 17.0 );
  vec3 cityFront = mix( uCity, uHaze, 0.34 + exp( -up * 60.0 ) * 0.4 );
  color = mix( color, cityFront, front.x );
  color += vec3( 1.0, 0.7, 0.36 ) * front.y * 0.6;

  // Below the horizon.
  vec3 land = mix( uHaze, uGround, smoothstep( 0.0, 0.3, -el ) );
  color = mix( color, land, 1.0 - smoothstep( -0.004, 0.0015, el ) );

  gl_FragColor = vec4( color, 1.0 );
}
`;

// ================================================================ smoke columns
const SMOKE_VERTEX = /* glsl */ `
attribute vec3 aPlace;
attribute vec4 aShape;
varying vec2 vAt;
varying float vSeed;
varying float vBend;
void main() {
  vAt = vec2( position.x, position.y );
  vSeed = aShape.z;
  vBend = aShape.w;
  vec3 world = ( modelMatrix * vec4( aPlace, 1.0 ) ).xyz;
  vec3 side = vec3( viewMatrix[ 0 ][ 0 ], 0.0, viewMatrix[ 2 ][ 0 ] );
  world += normalize( side ) * position.x * aShape.x;
  world.y += position.y * aShape.y;
  gl_Position = projectionMatrix * viewMatrix * vec4( world, 1.0 );
}
`;

const SMOKE_FRAGMENT = /* glsl */ `
uniform sampler2D tNoise;
uniform float uTime;
uniform vec3 uLight;
uniform vec3 uDark;
uniform vec3 uHaze;
uniform vec3 uFireColor;
uniform float uFire;
uniform float uAmount;
uniform float uPulse;
varying vec2 vAt;
varying float vSeed;
varying float vBend;

float billow( vec2 p ) {
  return texture2D( tNoise, p ).r * 0.6 + texture2D( tNoise, p * 2.3 + 0.31 ).g * 0.4;
}

void main() {
  float y = vAt.y;
  float rise = uTime * 0.013;
  float sway = ( texture2D( tNoise, vec2( vSeed, y * 0.35 - rise * 0.8 ) ).b - 0.5 ) * 0.2 * y;
  float centre = vBend * pow( y, 1.5 ) + sway;
  float halfWidth = mix( 0.045, 0.27, pow( y, 0.75 ) );
  vec2 p = vec2( ( vAt.x - centre ) * 0.9 + vSeed * 3.7, y * 0.85 - rise * 1.6 );
  float n = billow( p );
  float n2 = billow( p + vec2( -0.022, 0.03 ) );
  float across = ( vAt.x - centre ) / halfWidth;
  float body = 1.0 - smoothstep( 0.35, 1.0, abs( across ) + ( 0.5 - n ) * 1.3 );
  float alpha = body * smoothstep( 0.0, 0.02, y ) * ( 1.0 - smoothstep( 0.5, 0.98, y ) );
  alpha *= 1.0 - smoothstep( 0.42, 0.5, abs( vAt.x ) );

  float lit = clamp( 0.45 + ( n - n2 ) * 3.6 - across * 0.18, 0.0, 1.0 );
  vec3 color = mix( uDark, uLight, lit );
  float flicker = 0.8 + 0.2 * sin( uTime * 5.0 + vSeed * 40.0 ) * sin( uTime * 8.3 + vSeed * 11.0 );
  float glow = exp( -y * 7.5 ) * flicker * ( uFire + uPulse * 0.8 );
  color += uFireColor * glow * ( 0.5 + 1.5 * smoothstep( 0.4, 0.75, n ) );
  color = mix( color, uHaze, 0.26 );
  gl_FragColor = vec4( color, clamp( alpha * uAmount, 0.0, 1.0 ) );
}
`;

// ================================================================ tractor beam
const BEAM_VERTEX = /* glsl */ `
varying vec2 vUvB;
varying vec3 vNormalB;
varying vec3 vViewB;
void main() {
  vUvB = uv;
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  vNormalB = normalize( normalMatrix * normal );
  vViewB = normalize( -mv.xyz );
  gl_Position = projectionMatrix * mv;
}
`;

const BEAM_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform float uPower;
varying vec2 vUvB;
varying vec3 vNormalB;
varying vec3 vViewB;
void main() {
  float facing = abs( dot( normalize( vNormalB ), normalize( vViewB ) ) );
  float bands = 0.7 + 0.3 * sin( vUvB.y * 46.0 - uTime * 7.0 );
  float fall = smoothstep( 0.0, 0.25, vUvB.y ) * ( 0.35 + 0.65 * vUvB.y );
  float alpha = pow( facing, 1.6 ) * bands * fall * uPower;
  gl_FragColor = vec4( uColor * 1.5, alpha );
}
`;

// ================================================================ neon grid
const GRID_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const GRID_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uCell;
uniform float uLine;
uniform float uGlow;
uniform float uFar;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uBase;
uniform vec3 uHaze;
uniform vec4 uWave;
varying vec3 vWorld;

float hash1( float n ) {
  return fract( sin( n * 91.17 ) * 43758.5453 );
}

void main() {
  vec2 at = vWorld.xz / uCell;
  vec2 w = max( fwidth( at ), vec2( 1e-5 ) );
  vec2 d = abs( fract( at - 0.5 ) - 0.5 );

  // Lines never get thinner than a pixel; they get fainter instead.
  vec2 drawn = clamp( vec2( uLine ), w, vec2( 0.5 ) );
  vec2 line = 1.0 - smoothstep( max( drawn - w, vec2( 0.0 ) ), drawn + w, d );
  line *= clamp( vec2( uLine ) / drawn, 0.0, 1.0 );
  line = mix( line, vec2( uLine * 2.0 ), clamp( w * 2.0 - 1.0, 0.0, 1.0 ) );
  vec2 halo = exp( -d * 10.0 ) * 0.2 * ( 1.0 - clamp( w * 2.5, 0.0, 1.0 ) );

  // Light running along the lines, each at its own pace.
  float rowId = floor( at.y + 0.5 );
  float colId = floor( at.x + 0.5 );
  float rowDir = hash1( rowId + 5.0 ) > 0.5 ? 1.0 : -1.0;
  float rowRun = fract( at.x * 0.045 * rowDir - uTime * ( 0.16 + 0.16 * hash1( rowId ) ) + hash1( rowId * 3.1 ) );
  float colRun = fract( at.y * 0.045 - uTime * ( 0.2 + 0.2 * hash1( colId + 40.0 ) ) + hash1( colId * 2.3 ) );
  float rowPulse = smoothstep( 0.84, 1.0, 1.0 - rowRun );
  float colPulse = smoothstep( 0.84, 1.0, 1.0 - colRun );

  float reach = length( vWorld.xz - uWave.xy );
  float ring = exp( -pow( ( reach - uWave.z ) / 3.2, 2.0 ) ) * uWave.w;

  vec3 eye = cameraPosition - vWorld;
  float range = length( eye );
  float graze = pow( 1.0 - clamp( eye.y / max( range, 1e-3 ), 0.0, 1.0 ), 5.0 );
  vec3 color = uBase * 0.7 + uHaze * graze * 0.3;

  // Lines of constant z are red, lines that run to the horizon are blue.
  color += uColorA * ( line.y + halo.y ) * ( 1.0 + rowPulse * 3.5 + ring * 4.0 ) * uGlow;
  color += uColorB * ( line.x + halo.x ) * ( 1.0 + colPulse * 3.5 + ring * 4.0 ) * uGlow;
  color += ( uColorA + uColorB ) * ring * 0.16;

  float fade = 1.0 - exp( -pow( range / uFar, 1.7 ) );
  color = mix( color, uHaze, fade );
  gl_FragColor = vec4( color, 1.0 );
}
`;

// A plane from z = 0 back to z = -depth, centred on x. Lines sit on multiples of `cell`
// in world coordinates, wherever the mesh is moved.
// colorA: lines across the view, colorB: lines running to the horizon.
export function createNeonGrid({
  width = 900, depth = 620, cell = 4, colorA = PALETTE.neonRed, colorB = PALETTE.neonBlue, y = 0,
  base = '#1c1254', haze = THEMES.grid.fogColor, glow = 2.2, line = 0.022, far = 170,
} = {}) {
  const geometry = new THREE.PlaneGeometry(width, depth, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -depth / 2);
  const uniforms = {
    uTime: { value: 0 },
    uCell: { value: cell },
    uLine: { value: line },
    uGlow: { value: glow },
    uFar: { value: far },
    uColorA: { value: new THREE.Color(colorA) },
    uColorB: { value: new THREE.Color(colorB) },
    uBase: { value: new THREE.Color(base) },
    uHaze: { value: new THREE.Color(haze) },
    uWave: { value: new THREE.Vector4(0, 0, 0, 0) },      // x, z, radius, strength
  };
  const material = new THREE.ShaderMaterial({
    name: 'neonGrid',
    vertexShader: GRID_VERTEX,
    fragmentShader: GRID_FRAGMENT,
    uniforms,
  });
  const grid = new THREE.Mesh(geometry, material);
  grid.name = 'neonGrid';
  grid.position.y = y;
  grid.frustumCulled = false;
  grid.userData.uniforms = uniforms;
  grid.userData.update = (time) => {
    uniforms.uTime.value = (typeof time === 'number' ? time : time.now) % 3600;
  };
  return grid;
}

// ================================================================ sky
export class Sky {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'sky';
    this.theme = null;
    this._pulse = 0;
    this._clock = 0;
    this._noise = createNoiseTexture();
    this._fireColor = new THREE.Color(PALETTE.fireOrange).multiplyScalar(1.7);

    this._buildDome();
    this._far = new THREE.Group();
    this.group.add(this._far);
    this._buildSmoke();
    this._buildShips();

    this.grid = createNeonGrid({});
    this.grid.position.z = -3.6;
    this.group.add(this.grid);

    if (ctx.scene) ctx.scene.add(this.group);
    this.setTheme('title');
  }

  // ---------------------------------------------------------------- parts
  _buildDome() {
    const color = () => ({ value: new THREE.Color() });
    this._domeUniforms = {
      tNoise: { value: this._noise },
      uTime: { value: 0 },
      uDrift: { value: 0 },
      uZenith: color(),
      uUpper: color(),
      uHaze: color(),
      uGround: color(),
      uSunDir: { value: new THREE.Vector3(0, 0.3, -1) },
      uSunAt: { value: new THREE.Vector2() },
      uSunColor: color(),
      uSunSize: { value: 0.04 },
      uSunGlow: { value: 1 },
      uCloudLight: color(),
      uCloudShade: color(),
      uCloud: { value: 0.5 },
      uStars: { value: 0 },
      uFireColor: { value: this._fireColor },
      uFire: { value: 1 },
      uCity: color(),
      uCityHeight: { value: 1 },
      uPulse: { value: 0 },
    };
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 32),
      new THREE.ShaderMaterial({
        name: 'skyDome',
        vertexShader: DOME_VERTEX,
        fragmentShader: DOME_FRAGMENT,
        uniforms: this._domeUniforms,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    dome.frustumCulled = false;
    dome.renderOrder = 1000;      // last of the solid things, so only visible sky is shaded
    this.group.add(dome);
    this.dome = dome;
  }

  _buildSmoke() {
    const rng = new Rng(1745);
    const columns = [];
    for (let i = 0; i < 9; i++) {
      const z = -380 + i * 22;
      const x = ((i * 5) % 9 - 4) * 72 + rng.range(-22, 22);
      const height = rng.range(95, 165);
      columns.push({ x, z, w: height * rng.range(0.85, 1.1), h: height, seed: rng.next(), bend: rng.range(0.08, 0.22) });
    }
    const plane = new THREE.PlaneGeometry(1, 1, 1, 1).translate(0, 0.5, 0);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.attributes.position);
    geometry.setAttribute('aPlace', new THREE.InstancedBufferAttribute(new Float32Array(columns.flatMap((c) => [c.x, -3, c.z])), 3));
    geometry.setAttribute('aShape', new THREE.InstancedBufferAttribute(new Float32Array(columns.flatMap((c) => [c.w, c.h, c.seed, c.bend])), 4));
    geometry.instanceCount = columns.length;

    this._smokeUniforms = {
      tNoise: { value: this._noise },
      uTime: { value: 0 },
      uLight: { value: new THREE.Color() },
      uDark: { value: new THREE.Color() },
      uHaze: { value: new THREE.Color() },
      uFireColor: { value: this._fireColor },
      uFire: { value: 1 },
      uAmount: { value: 1 },
      uPulse: { value: 0 },
    };
    this.smoke = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      name: 'smokeColumns',
      vertexShader: SMOKE_VERTEX,
      fragmentShader: SMOKE_FRAGMENT,
      uniforms: this._smokeUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    this.smoke.frustumCulled = false;
    this.smoke.renderOrder = -60;
    this._far.add(this.smoke);
  }

  _buildShips() {
    const mats = this.ctx.mats;
    const hull = mats.character('skyShipHull', { tex: 'machineViolet@6,2', rim: 0.8 });
    const trim = mats.character('skyShipTrim', { tex: 'machineMustard@6,1', rim: 0.8 });
    const cargo = mats.character('skyShipCargo', { tex: 'domeRib', rim: 0.5 });
    this._shipMaterials = [hull, trim, cargo];
    for (const material of this._shipMaterials) {
      material.fog = false;       // aerial perspective comes from the haze glow instead
      material.emissiveIntensity = 1;
    }
    const red = mats.get('neonRed');
    const lamp = mats.get('lampWarm');

    // A long, solemn barge: keel, stacked decks, two cranes and a collection dome.
    const parts = [];
    const add = (geometry, material) => parts.push({ geometry, material, cast: false, receive: false });
    add(place(lathe([[0, -2.2], [1.6, -2.1], [3.4, -1.3], [6.6, -0.5], [7.4, 0], [7.2, 0.4], [5.4, 0.9], [0, 1]], 44), { s: [1.75, 1, 0.8] }), hull);
    add(place(lathe([[7.3, -0.16], [7.75, -0.1], [7.8, 0.1], [7.4, 0.2]], 44, { smooth: true }), { s: [1.75, 1, 0.8] }), trim);
    add(loft([
      { y: 0.7, rx: 6.4, rz: 2.8, ox: -1.2, pow: 3.4 }, { y: 1.7, rx: 5.8, rz: 2.5, ox: -1.4, pow: 3.4 },
      { y: 1.75, rx: 4.6, rz: 2.1, ox: -1.9, pow: 3.4 }, { y: 2.7, rx: 4.1, rz: 1.8, ox: -2.1, pow: 3.2 },
    ], 32, { steps: 2 }), hull);
    add(place(lathe([[2.2, 0], [2.2, 0.4], [1.9, 1.1], [1.2, 1.8], [0, 2.1]], 28, { smooth: 50 }), { p: [-2.4, 2.7, 0] }), trim);
    add(place(lathe([[0.2, 0], [0.16, 2.6], [0, 2.7]], 10), { p: [-4.6, 2.7, 0.4] }), hull);
    add(place(lathe([[0.15, 0], [0.12, 1.9], [0, 2]], 10), { p: [-0.6, 2.7, -0.5] }), hull);
    for (const side of [-1, 1]) {
      add(place(bevelBox(5.2, 0.5, 1.1, 0.16), { p: [side * 11.4, 0.4, 0], r: [0, 0, side * 0.24] }), trim);
      add(place(lathe([[0, -1.1], [0.7, -0.9], [0.95, 0], [0.8, 1], [0, 1.2]], 20), { p: [side * 13.6, 0.9, 0], r: [0, 0, Math.PI / 2] }), hull);
      add(place(bevelBox(0.5, 0.24, 0.5, 0.1), { p: [side * 14.7, 0.9, 0] }), red);
    }
    for (let i = 0; i < 11; i++) {
      add(place(bevelBox(0.42, 0.2, 0.14, 0.05, 1), { p: [-6 + i * 0.92, 1.22, 2.72 - Math.abs(i - 5) * 0.035] }), i % 4 === 3 ? red : lamp);
    }
    add(place(lathe([[0, -0.4], [1.3, -0.35], [1.5, 0], [1.2, 0.3]], 24), { p: [1.6, -2.05, 0] }), lamp);
    const barge = mergeByMaterial(parts);

    // What it has come for.
    const haul = mergeByMaterial([
      { geometry: lathe([[0, 0], [2.1, 0], [2.2, 0.25], [2, 1], [1.3, 1.75], [0, 2.1]], 28, { smooth: 50 }), material: cargo, cast: false, receive: false },
      { geometry: place(lathe([[2.15, 0], [2.45, 0.1], [2.15, 0.3]], 28, { smooth: true }), { p: [0, 0, 0] }), material: trim, cast: false, receive: false },
    ]);

    const beamLength = 34;
    const beamGeometry = new THREE.CylinderGeometry(1.2, 4.6, beamLength, 28, 1, true).translate(0, -beamLength / 2, 0);
    this._beamUniforms = { uTime: { value: 0 }, uColor: { value: new THREE.Color('#b48cff') }, uPower: { value: 0.42 } };
    const beamMaterial = new THREE.ShaderMaterial({
      name: 'tractorBeam',
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      uniforms: this._beamUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const rng = new Rng(88);
    this.ships = [];
    const slots = [[-38, 33, -165, 1], [52, 41, -205, 1.15], [-104, 46, -235, 1.3], [112, 36, -180, 1.05], [8, 52, -270, 1.4]];
    slots.forEach(([x, y, z, s], i) => {
      const ship = new THREE.Group();
      ship.add(barge.clone());
      const beam = new THREE.Mesh(beamGeometry, beamMaterial);
      beam.position.set(1.6, -2.3, 0);
      beam.renderOrder = -40;
      ship.add(beam);
      const load = haul.clone();
      load.position.x = 1.6;
      ship.add(load);
      ship.position.set(x, y, z);
      ship.scale.setScalar(s);
      ship.rotation.y = rng.range(-0.3, 0.3);
      this._far.add(ship);
      this.ships.push({
        root: ship, beam, load, x, y, drift: rng.range(0.7, 1.5) * (i % 2 ? -1 : 1),
        phase: rng.range(0, TAU), lift: rng.next(), speed: rng.range(0.045, 0.075), beamLength,
      });
    });
  }

  // ---------------------------------------------------------------- theme
  setTheme(theme) {
    const look = LOOKS[theme];
    if (!look) {
      console.warn(`Sky: no theme called "${theme}"`);
      return;
    }
    this.theme = theme;
    const haze = THEMES[theme].fogColor;

    const d = this._domeUniforms;
    d.uZenith.value.set(look.zenith);
    d.uUpper.value.set(look.upper);
    d.uHaze.value.set(haze);
    d.uGround.value.set(look.ground);
    d.uSunColor.value.set(look.sunColor);
    d.uSunSize.value = look.sunSize;
    d.uSunGlow.value = look.sunGlow;
    d.uCloudLight.value.set(look.cloudLight);
    d.uCloudShade.value.set(look.cloudShade);
    d.uCloud.value = look.cloud;
    d.uStars.value = look.stars;
    d.uFire.value = look.fire;
    d.uCity.value.set(look.city);
    d.uCityHeight.value = look.cityHeight;
    const [azimuth, elevation] = look.sun;
    d.uSunAt.value.set(azimuth, elevation);
    d.uSunDir.value.set(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      -Math.cos(azimuth) * Math.cos(elevation),
    );

    const s = this._smokeUniforms;
    s.uLight.value.set(look.smokeLight);
    s.uDark.value.set(look.smokeDark);
    s.uHaze.value.set(haze);
    s.uFire.value = look.fire;
    s.uAmount.value = look.smoke;

    this.ships.forEach((ship, i) => {
      ship.root.visible = i < look.ships;
      // By six they are going home as well.
      ship.beam.visible = theme !== 'home';
      ship.load.visible = theme !== 'home';
    });
    for (const material of this._shipMaterials) material.emissive.set(haze).multiplyScalar(0.3);

    const g = this.grid.userData.uniforms;
    this.grid.visible = look.grid > 0;
    this.grid.position.y = look.gridY;
    g.uGlow.value = 2.2 * look.grid;
    g.uBase.value.set(look.gridBase);
    g.uHaze.value.set(haze);
    g.uWave.value.w = 0;
    this._pulse = 0;
  }

  // ---------------------------------------------------------------- life
  // Something large has exploded: the horizon flares and a ring runs out over the grid.
  pulse(strength = 1) {
    this._pulse = Math.min(2, Math.max(this._pulse, strength));
    const wave = this.grid.userData.uniforms.uWave.value;
    if (strength >= wave.w * 0.6) {
      const camera = this.ctx.camera;
      wave.set(camera ? camera.position.x : 0, 0, 0, Math.min(1.6, strength));
    }
  }

  update(dt, time, camera) {
    const now = typeof time === 'number' ? time : time.now;
    const t = now % 3600;
    this._clock += dt;
    this._pulse = damp(this._pulse, 0, 3.2, dt);
    if (this._pulse < 0.002) this._pulse = 0;

    const x = camera ? camera.position.x : 0;
    this._far.position.x = x * FAR_FOLLOW;
    this.grid.position.x = x;

    const d = this._domeUniforms;
    d.uTime.value = t;
    d.uDrift.value = this._clock * 0.0035 + x * 0.0007;
    d.uPulse.value = this._pulse;
    this._smokeUniforms.uTime.value = t;
    this._smokeUniforms.uPulse.value = this._pulse;
    this._beamUniforms.uTime.value = t;
    this._beamUniforms.uPower.value = 0.42 + 0.05 * Math.sin(t * 9);

    for (const ship of this.ships) {
      if (!ship.root.visible) continue;
      ship.x += ship.drift * dt;
      if (ship.x > SHIP_RANGE) ship.x -= SHIP_RANGE * 2;
      else if (ship.x < -SHIP_RANGE) ship.x += SHIP_RANGE * 2;
      ship.root.position.x = ship.x;
      ship.root.position.y = ship.y + Math.sin(t * 0.5 + ship.phase) * 0.7;
      ship.root.rotation.z = Math.sin(t * 0.37 + ship.phase * 1.7) * 0.02;
      // One dome after another goes up the beam.
      ship.lift = (ship.lift + ship.speed * dt) % 1;
      const k = ship.lift;
      ship.load.position.y = -2.6 - ship.beamLength * (1 - k);
      ship.load.rotation.y += dt * 0.5;
      ship.load.rotation.z = Math.sin(t * 1.1 + ship.phase) * 0.12;
      ship.load.scale.setScalar(clamp(k * 8, 0.001, 1) * clamp((1 - k) * 7, 0.001, 1));
    }

    if (this.grid.visible) {
      this.grid.userData.update(t);
      const wave = this.grid.userData.uniforms.uWave.value;
      if (wave.w > 0) {
        wave.z += dt * 46;
        wave.w = damp(wave.w, 0, 1.5, dt);
        if (wave.w < 0.01) wave.w = 0;
      }
    }
  }

  dispose() {
    this.group.removeFromParent();
    this._noise.dispose();
    this.dome.geometry.dispose();
    this.dome.material.dispose();
    this.smoke.geometry.dispose();
    this.smoke.material.dispose();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
  }
}