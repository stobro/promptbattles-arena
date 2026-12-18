// Pooled GPU particles.
//
// A particle is written once, when it is born. Its whole flight, with drag, gravity, wander
// and a bounce on the floor, is a formula in the vertex shader, so thousands cost nothing on
// the processor. Each type is one instanced draw call and is hidden while it has nothing
// alive.
//
// emit(type, options)
//   x y z, vx vy vz   origin and common velocity
//   spread            random speed on top, in every direction
//   area              random offset of the origin, in metres
//   count size life   numbers; size and life vary a little by themselves
//   color glow        tint, and a multiplier for its brightness
//   gravity           metres per second squared, negative rises
//   spin              radians per second
//   floor             height of the ground; found through ctx.physics if left out
// stream(type, options) takes the same plus rate (per second) and seconds (0 = until stopped).
//
// Call update() after everything that emits. clear() also stops the streams.
// InstancePool and the GLSL pieces are shared with explosions.js.

import * as THREE from 'three';
import { Rng, TAU } from '../core/math.js';
import { PALETTE } from '../data/tuning.js';
import { lathe } from '../render/geometry.js';

const STRIDE = 16;
const SLOTS = ['aOrigin', 'aMotion', 'aTint', 'aExtra'];
const NO_FLOOR = -1000;
const STREAM_RANGE = 45;         // metres from the camera beyond which streams rest

// ================================================================ shared pieces
export const INSTANCE_GLSL = /* glsl */ `
attribute vec4 aOrigin;
attribute vec4 aMotion;
attribute vec4 aTint;
attribute vec4 aExtra;
uniform float uTime;
`;

export const FOG_GLSL = /* glsl */ `
uniform vec3 uFogColor;
uniform float uFogDensity;
float fogAt( float depth ) {
  float f = uFogDensity * depth;
  return 1.0 - exp( -f * f );
}
`;

// Ring buffer of instances with four vec4 each. Anything in the shader that is older than
// its life, or not born yet, has to fold itself away.
export class InstancePool {
  constructor(base, capacity, material, { name = 'instances', order = 0 } = {}) {
    const geometry = new THREE.InstancedBufferGeometry();
    if (base.index) geometry.setIndex(base.index);
    for (const [key, attribute] of Object.entries(base.attributes)) geometry.setAttribute(key, attribute);
    this.capacity = capacity;
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    SLOTS.forEach((slot, i) => geometry.setAttribute(slot, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    geometry.instanceCount = 0;

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = false;
    this.reset();
  }

  reset() {
    this._cursor = 0;
    this._used = 0;
    this._deadline = -Infinity;
    this._low = Infinity;
    this._high = 0;
    this.mesh.visible = false;
    this.mesh.geometry.instanceCount = 0;
  }

  // Offset into `data` for a new instance; the caller fills all sixteen numbers.
  take(birth, life) {
    const i = this._cursor;
    this._cursor = (i + 1) % this.capacity;
    if (i + 1 > this._used) this._used = i + 1;
    if (i < this._low) this._low = i;
    if (i + 1 > this._high) this._high = i + 1;
    if (birth + life > this._deadline) this._deadline = birth + life;
    return i * STRIDE;
  }

  // Once per frame: upload what is new, rest when everything has faded.
  flush(clock) {
    if (clock >= this._deadline) {
      if (this.mesh.visible || this._used > 0) this.reset();
      return;
    }
    if (this._high > this._low) {
      this.buffer.addUpdateRange(this._low * STRIDE, (this._high - this._low) * STRIDE);
      this.buffer.needsUpdate = true;
      this._low = Infinity;
      this._high = 0;
    }
    this.mesh.geometry.instanceCount = this._used;
    this.mesh.visible = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

// ================================================================ shaders
const MOTION_GLSL = /* glsl */ `
${INSTANCE_GLSL}
uniform vec4 uCurve;      // size at birth, size at the end, fade-in share, start of the fade-out
uniform vec4 uPhysics;    // drag, bounce height, wander, stretch
float gAge;
float gK;
float gBelow;
vec3 gVelocity;

bool living() {
  gAge = uTime - aOrigin.w;
  gK = gAge / max( aMotion.w, 1e-4 );
  return gAge >= 0.0 && gK < 1.0;
}

vec3 travel() {
  float drag = max( uPhysics.x, 0.02 );
  float left = exp( -drag * gAge );
  float run = ( 1.0 - left ) / drag;
  vec3 pull = vec3( 0.0, -aExtra.z, 0.0 );
  gVelocity = aMotion.xyz * left + pull * run;
  vec3 p = aOrigin.xyz + aMotion.xyz * run + pull * ( ( gAge - run ) / drag );
  float s = aExtra.x * 61.0;
  p += uPhysics.z * min( gAge, 1.0 ) * vec3(
    sin( gAge * 1.9 + s ) + 0.4 * sin( gAge * 4.3 + s * 1.7 ),
    0.45 * sin( gAge * 2.7 + s * 2.3 ),
    0.7 * cos( gAge * 2.2 + s * 0.7 ) );
  gBelow = aExtra.y - p.y;
  if ( gBelow > 0.0 ) {
    // The rest of the fall is spent hopping.
    p.y = aExtra.y + 0.012 + uPhysics.y * abs( sin( gBelow * 5.0 ) ) * exp( -gBelow * 1.5 );
    gVelocity.y *= -0.25;
  }
  return p;
}

float fadeCurve() {
  return clamp( gK / max( uCurve.z, 1e-3 ), 0.0, 1.0 ) * ( 1.0 - smoothstep( uCurve.w, 1.0, gK ) );
}
`;

const PUFF_VERTEX = /* glsl */ `
${MOTION_GLSL}
uniform vec4 uLook;       // additive, random turn, heat, soft distance to the floor
uniform vec2 uAtlas;
uniform float uAnimate;
uniform float uFlicker;
uniform float uFogDensity;
varying vec2 vAt;
varying vec2 vNext;
varying float vBlend;
varying vec4 vColor;
varying float vHeat;
varying float vFog;
varying float vLift;

vec2 cellUv( float cell ) {
  float col = mod( cell, uAtlas.x );
  float line = floor( cell / uAtlas.x );
  return vec2( ( col + uv.x ) / uAtlas.x, 1.0 - ( line + 1.0 - uv.y ) / uAtlas.y );
}

void main() {
  vAt = uv;
  vNext = uv;
  vBlend = 0.0;
  vColor = vec4( 0.0 );
  vHeat = 0.0;
  vFog = 0.0;
  vLift = 1.0;
  if ( !living() ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  vec3 centre = travel();
  vec3 right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
  vec3 above = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
  float grown = 1.0 - ( 1.0 - gK ) * ( 1.0 - gK );
  float size = aTint.w * mix( uCurve.x, uCurve.y, grown );
  vec3 corner;

  #ifdef STREAK
    vec3 forward = normalize( centre - cameraPosition );
    vec3 along = gVelocity - forward * dot( gVelocity, forward );
    float speed = length( along );
    along = speed > 0.01 ? along / speed : right;
    vec3 across = cross( along, forward );
    corner = centre + along * ( ( position.x - 0.5 ) * ( size * 3.0 + speed * uPhysics.w ) ) + across * ( position.y * size );
  #else
    float angle = ( aExtra.x - 0.5 ) * uLook.y + aExtra.w * gAge;
    float c = cos( angle );
    float s = sin( angle );
    vec2 q = vec2( c * position.x - s * position.y, s * position.x + c * position.y );
    corner = centre + ( right * q.x + above * q.y ) * size;
  #endif

  #ifdef ATLAS
    float cells = uAtlas.x * uAtlas.y;
    float frame = uAnimate > 0.5 ? gK * ( cells - 1.0 ) : floor( fract( aExtra.x * 7.31 ) * cells * 0.999 );
    float cell = floor( frame );
    vBlend = uAnimate > 0.5 ? fract( frame ) : 0.0;
    vAt = cellUv( cell );
    vNext = cellUv( min( cell + 1.0, cells - 1.0 ) );
  #endif

  vec4 mv = viewMatrix * vec4( corner, 1.0 );
  float depth = -mv.z;
  float flicker = 1.0 - uFlicker * ( 0.5 + 0.5 * sin( gAge * 31.0 + aExtra.x * 90.0 ) );
  vColor = vec4( aTint.rgb, fadeCurve() * flicker * smoothstep( 0.35, 1.8, depth ) );
  float hot = clamp( 1.0 - gK / 0.4, 0.0, 1.0 );
  vHeat = uLook.z * hot * hot;
  float fogged = uFogDensity * depth;
  vFog = 1.0 - exp( -fogged * fogged );
  vLift = uLook.w > 0.0 ? ( corner.y - aExtra.y ) / uLook.w : 1.0;
  gl_Position = projectionMatrix * mv;
}
`;

const PUFF_FRAGMENT = /* glsl */ `
uniform sampler2D tMap;
uniform vec4 uLook;
uniform vec3 uLight;
uniform float uLit;
uniform vec3 uFire;
uniform vec3 uFogColor;
varying vec2 vAt;
varying vec2 vNext;
varying float vBlend;
varying vec4 vColor;
varying float vHeat;
varying float vFog;
varying float vLift;
void main() {
  vec4 texel = texture2D( tMap, vAt );
  #ifdef ATLAS
    texel = mix( texel, texture2D( tMap, vNext ), vBlend );
  #endif
  float alpha = texel.a * vColor.a * smoothstep( 0.0, 1.0, vLift );
  if ( alpha < 0.003 ) discard;
  vec3 color = texel.rgb * vColor.rgb * mix( vec3( 1.0 ), uLight, uLit );
  color += uFire * vHeat * ( 0.35 + texel.r );
  color = mix( mix( color, uFogColor, vFog ), color * ( 1.0 - vFog ), uLook.x );
  gl_FragColor = vec4( color * alpha, alpha * ( 1.0 - uLook.x ) );
}
`;

// Solid little things that tumble and come to rest lying down.
const TUMBLE_VERTEX = /* glsl */ `
${MOTION_GLSL}
uniform float uCurl;
uniform float uFogDensity;
varying vec2 vAt;
varying vec3 vNormalW;
varying vec3 vEye;
varying vec3 vColor;
varying float vFog;

vec3 turned( vec3 p, vec3 axis, float angle ) {
  float c = cos( angle );
  float s = sin( angle );
  return p * c + cross( axis, p ) * s + axis * dot( axis, p ) * ( 1.0 - c );
}

void main() {
  vAt = uv;
  vNormalW = normal;
  vEye = vec3( 0.0, 0.0, 1.0 );
  vColor = aTint.rgb;
  vFog = 0.0;
  if ( !living() ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  vec3 centre = travel();
  float rest = smoothstep( 0.0, 0.3, gBelow );
  float seed = aExtra.x;
  vec3 axis = normalize( vec3( sin( seed * 91.0 ), 0.6 * cos( seed * 57.0 ), sin( seed * 33.0 + 1.0 ) ) + 1e-3 );
  float angle = seed * 6.2832 + aExtra.w * gAge;
  vec3 local = position;
  local.y += uCurl * sin( position.x * 4.0 + gAge * 7.0 + seed * 20.0 ) * ( 1.0 - rest * 0.8 );
  local *= aTint.w * ( 1.0 - smoothstep( uCurve.w, 1.0, gK ) ) * clamp( gK / max( uCurve.z, 1e-3 ), 0.0, 1.0 );
  vec3 up = vec3( 0.0, 1.0, 0.0 );
  vec3 world = centre + mix( turned( local, axis, angle ), turned( local, up, seed * 6.2832 ), rest );
  vNormalW = mix( turned( normal, axis, angle ), turned( normal, up, seed * 6.2832 ), rest );
  vEye = cameraPosition - world;
  vec4 mv = viewMatrix * vec4( world, 1.0 );
  float fogged = uFogDensity * -mv.z;
  vFog = 1.0 - exp( -fogged * fogged );
  gl_Position = projectionMatrix * mv;
}
`;

const TUMBLE_FRAGMENT = /* glsl */ `
uniform sampler2D tMap;
uniform vec3 uSunDir;
uniform vec3 uSun;
uniform vec3 uSky;
uniform vec3 uFogColor;
uniform float uShine;
varying vec2 vAt;
varying vec3 vNormalW;
varying vec3 vEye;
varying vec3 vColor;
varying float vFog;
void main() {
  vec4 texel = vec4( 1.0 );
  #ifdef TEXTURED
    texel = texture2D( tMap, vAt );
    if ( texel.a < 0.5 ) discard;
  #endif
  vec3 n = normalize( vNormalW ) * ( gl_FrontFacing ? 1.0 : -1.0 );
  vec3 eye = normalize( vEye );
  float sun = max( dot( n, uSunDir ), 0.0 );
  // Paper lets some light through.
  float through = max( -dot( n, uSunDir ), 0.0 ) * 0.4 * ( 1.0 - uShine );
  vec3 light = uSky * ( 0.7 + 0.3 * n.y ) + uSun * ( sun + through );
  vec3 color = texel.rgb * vColor * light;
  vec3 bent = reflect( -eye, n );
  float glint = pow( max( dot( bent, uSunDir ), 0.0 ), 24.0 );
  color += uShine * vColor * ( glint * 5.0 * uSun + uSky * pow( 1.0 - max( dot( n, eye ), 0.0 ), 3.0 ) );
  gl_FragColor = vec4( mix( color, uFogColor, vFog ), 1.0 );
}
`;

// ================================================================ types
// curve   [size at birth, size at the end, fade-in share, start of the fade-out]
// physics [drag, bounce height, wander, stretch in seconds of flight]
// add     1 = light, 0 = matter, turn = random rotation in radians
const TYPES = {
  // ---- matter, far to near
  smoke: {
    shape: 'puff', sprite: 'smokeAtlas', capacity: 420, order: 10, lit: 1, heat: 1.5, soft: 0.5, turn: 1.1,
    curve: [0.45, 1.5, 0.08, 0.3], physics: [1.5, 0, 0.16, 0],
    count: 6, size: 1.2, life: [1.1, 2], spread: 1.5, color: '#b4a2b8', gravity: -1.1, spin: 0.35,
  },
  dust: {
    shape: 'puff', sprite: 'dust', capacity: 300, order: 11, lit: 1, soft: 0.25, turn: 1.4,
    curve: [0.4, 1.5, 0.06, 0.2], physics: [3.4, 0, 0.08, 0],
    count: 6, size: 0.6, life: [0.45, 0.95], spread: 1.6, color: '#f2dcd0', gravity: -0.5, spin: 0.5,
  },
  steam: {
    shape: 'puff', sprite: 'steam', capacity: 420, order: 12, lit: 1, soft: 0.2, turn: 2,
    curve: [0.35, 1.6, 0.1, 0.25], physics: [1.9, 0, 0.12, 0],
    count: 4, size: 0.6, life: [0.5, 1.1], spread: 0.8, color: '#ffffff', gravity: -1.4, spin: 0.5,
  },
  flame: {
    shape: 'puff', sprite: 'flameAtlas', capacity: 260, order: 14, add: 0.55, animate: 1, turn: 6.28,
    curve: [0.55, 1.25, 0.04, 0.82], physics: [2.6, 0, 0.06, 0],
    count: 4, size: 0.9, life: [0.35, 0.65], spread: 1.6, color: '#ffffff', glow: 2.5, gravity: -2.4, spin: 0.8,
  },
  water: {
    shape: 'puff', sprite: 'droplet', capacity: 260, order: 15, lit: 1, turn: 0.6,
    curve: [1, 0.7, 0.02, 0.75], physics: [0.4, 0, 0, 0],
    count: 10, size: 0.1, life: [0.4, 0.8], spread: 2.4, color: '#e4fffb', glow: 1.3, gravity: 16, spin: 0,
  },

  // ---- light
  ember: {
    shape: 'puff', sprite: 'ember', capacity: 420, order: 16, add: 1, flicker: 0.55, turn: 0,
    curve: [1, 0.35, 0.05, 0.5], physics: [1.1, 0.04, 0.34, 0],
    count: 8, size: 0.07, life: [1.1, 2.6], spread: 2.2, color: '#ffb45a', glow: 3.4, gravity: -0.7, spin: 0,
  },
  spark: {
    shape: 'streak', sprite: 'spark', capacity: 900, order: 17, add: 1,
    curve: [1, 0.4, 0.01, 0.45], physics: [1.7, 0.12, 0, 0.045],
    count: 10, size: 0.05, life: [0.22, 0.6], spread: 6, color: '#ffd890', glow: 4.2, gravity: 17, spin: 0,
  },
  glow: {
    shape: 'puff', sprite: 'glow', capacity: 420, order: 18, add: 1, turn: 0,
    curve: [1, 0.3, 0.03, 0.15], physics: [2, 0, 0.04, 0],
    count: 1, size: 0.3, life: [0.25, 0.45], spread: 0, color: '#ffffff', glow: 1.8, gravity: 0, spin: 0,
  },
  flash: {
    shape: 'puff', sprite: 'flare', capacity: 64, order: 19, add: 1, turn: 0.5,
    curve: [0.7, 1.25, 0.01, 0.15], physics: [1, 0, 0, 0],
    count: 1, size: 2, life: [0.12, 0.18], spread: 0, color: '#ffe6b4', glow: 3, gravity: 0, spin: 0,
  },
  muzzle: {
    shape: 'puff', sprite: 'muzzle', capacity: 32, order: 20, add: 0.8, turn: 6.28,
    curve: [0.75, 1.15, 0.01, 0.4], physics: [1, 0, 0, 0],
    count: 1, size: 0.5, life: [0.045, 0.065], spread: 0, color: '#ffffff', glow: 3.4, gravity: 0, spin: 0,
  },

  // ---- things
  casing: {
    shape: 'tumble', model: 'casing', capacity: 64, order: 0, shine: 1,
    curve: [1, 1, 0.01, 0.9], physics: [0.2, 0.22, 0, 0],
    count: 1, size: 0.07, life: [1.4, 2], spread: 0.6, color: '#e0a040', gravity: 17, spin: 24,
  },
  notice: {
    shape: 'tumble', model: 'notice', sprite: 'paper', capacity: 150, order: 0, curl: 0.09,
    curve: [1, 1, 0.02, 0.93], physics: [2.1, 0, 0.42, 0],
    count: 1, size: 0.3, life: [4, 6.5], spread: 0.5, color: '#ffffff', gravity: 2.5, spin: 3,
  },
  scrap: {
    shape: 'tumble', model: 'scrap', sprite: 'paper', capacity: 220, order: 0, curl: 0.2,
    curve: [1, 1, 0.02, 0.85], physics: [2.6, 0, 0.3, 0],
    count: 8, size: 0.08, life: [1.4, 3], spread: 3.4, color: '#ffffff', gravity: 3.6, spin: 8,
  },
  priceTag: {
    shape: 'tumble', model: 'priceTag', sprite: 'priceTag', capacity: 80, order: 0, curl: 0.04,
    curve: [1, 1, 0.02, 0.93], physics: [1.9, 0.02, 0.34, 0],
    count: 1, size: 0.24, life: [3, 5], spread: 0.6, color: '#ffffff', gravity: 3, spin: 4,
  },
};

const ALIASES = { sparks: 'spark', embers: 'ember', fire: 'flame', paper: 'notice', droplet: 'water', shell: 'casing' };

export const PARTICLE_TYPES = Object.keys(TYPES);

// All models lie on the ground, about one unit long.
const MODELS = {
  casing: () => lathe([
    [0, 0], [0.17, 0], [0.17, 0.07], [0.13, 0.1], [0.145, 0.14], [0.145, 0.72], [0.11, 0.82], [0.11, 1], [0.08, 1], [0.08, 0.86], [0, 0.85],
  ], 12).rotateZ(Math.PI / 2).translate(0.5, 0, 0),
  notice: () => new THREE.PlaneGeometry(0.75, 1, 5, 1).rotateX(-Math.PI / 2),
  scrap() {
    const geometry = new THREE.PlaneGeometry(1, 0.8, 3, 1);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.15 + uv.getX(i) * 0.5, 0.4 + uv.getY(i) * 0.3);
    return geometry.rotateX(-Math.PI / 2);
  },
  priceTag: () => new THREE.PlaneGeometry(1, 0.5, 4, 1).rotateX(-Math.PI / 2),
};

// ================================================================ system
export class Particles {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'particles';
    this.clock = 0;
    this._rng = new Rng(4711);
    this._colors = new Map();
    this._streams = [];
    this._scale = 1;
    this._shared = {
      uTime: { value: 0 },
      uLight: { value: new THREE.Color(1, 1, 1) },
      uSunDir: { value: new THREE.Vector3(-0.5, 0.7, 0.5).normalize() },
      uSun: { value: new THREE.Color(1, 1, 1) },
      uSky: { value: new THREE.Color(0.5, 0.5, 0.6) },
      uFire: { value: new THREE.Color(PALETTE.fireOrange).multiplyScalar(1.8) },
      uFogColor: { value: new THREE.Color() },
      uFogDensity: { value: 0 },
    };

    const textures = ctx.textures || ctx.mats.textures;
    const quad = new THREE.PlaneGeometry(1, 1);
    this._batches = new Map();
    for (const [type, def] of Object.entries(TYPES)) {
      const base = def.shape === 'tumble' ? MODELS[def.model]() : quad;
      const pool = new InstancePool(base, def.capacity, this._material(type, def, textures), { name: `particles.${type}`, order: def.order });
      this._batches.set(type, { def, pool });
      this.group.add(pool.mesh);
    }
    if (ctx.scene) ctx.scene.add(this.group);
    this._readLight();
  }

  _material(type, def, textures) {
    const map = def.sprite ? textures.sprite(def.sprite) : null;
    const s = this._shared;
    const uniforms = {
      uTime: s.uTime,
      uFogColor: s.uFogColor,
      uFogDensity: s.uFogDensity,
      uCurve: { value: new THREE.Vector4(...def.curve) },
      uPhysics: { value: new THREE.Vector4(...def.physics) },
      tMap: { value: map },
    };
    if (def.shape === 'tumble') {
      return new THREE.ShaderMaterial({
        name: `particle.${type}`,
        vertexShader: TUMBLE_VERTEX,
        fragmentShader: TUMBLE_FRAGMENT,
        defines: map ? { TEXTURED: '' } : {},
        uniforms: {
          ...uniforms,
          uSunDir: s.uSunDir,
          uSun: s.uSun,
          uSky: s.uSky,
          uCurl: { value: def.curl || 0 },
          uShine: { value: def.shine || 0 },
        },
        side: THREE.DoubleSide,
      });
    }
    const layout = map.userData;
    const defines = {};
    if (layout.cols * layout.rows > 1) defines.ATLAS = '';
    if (def.shape === 'streak') defines.STREAK = '';
    return new THREE.ShaderMaterial({
      name: `particle.${type}`,
      vertexShader: PUFF_VERTEX,
      fragmentShader: PUFF_FRAGMENT,
      defines,
      uniforms: {
        ...uniforms,
        uLook: { value: new THREE.Vector4(def.add || 0, def.turn || 0, def.heat || 0, def.soft || 0) },
        uAtlas: { value: new THREE.Vector2(layout.cols, layout.rows) },
        uAnimate: { value: def.animate || 0 },
        uFlicker: { value: def.flicker || 0 },
        uLight: s.uLight,
        uLit: { value: def.lit || 0 },
        uFire: s.uFire,
      },
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  // ---------------------------------------------------------------- birth
  emit(type, options = {}) {
    const batch = this._find(type);
    if (!batch) return;
    const asked = options.count ?? batch.def.count;
    if (asked <= 0) return;
    const wanted = asked * this._scale;
    let count = Math.floor(wanted);
    if (this._rng.next() < wanted - count) count++;
    if (count < 1 && asked >= 1) count = 1;
    if (count > batch.pool.capacity) count = batch.pool.capacity;
    this._spawn(batch, options, count, options.x || 0, options.y || 0, options.z || 0, 0);
  }

  stream(type, options = {}) {
    const batch = this._find(type);
    const item = {
      batch, options, active: !!batch, rate: options.rate ?? 20, left: options.seconds > 0 ? options.seconds : Infinity, owed: 0,
      x: options.x || 0, y: options.y || 0, z: options.z || 0,
      px: options.x || 0, py: options.y || 0, pz: options.z || 0,
    };
    if (batch) this._streams.push(item);
    return {
      stop: () => { item.active = false; },
      move: (x, y, z = item.z) => {
        item.x = x;
        item.y = y;
        item.z = z;
      },
    };
  }

  _find(type) {
    const batch = this._batches.get(type) || this._batches.get(ALIASES[type]);
    if (!batch) console.warn(`Particles: no type called "${type}"`);
    return batch;
  }

  _spawn(batch, o, count, x, y, z, earlier) {
    const { def, pool } = batch;
    const rng = this._rng;
    const data = pool.data;
    const tint = this._color(o.color ?? def.color);
    const glow = (def.glow ?? 1) * (o.glow ?? 1);
    const size = o.size ?? def.size;
    const spread = o.spread ?? def.spread;
    const area = o.area || 0;
    const gravity = o.gravity ?? def.gravity;
    const spin = o.spin ?? def.spin;
    const floor = o.floor ?? this._floorAt(x, y, z);
    const vx = o.vx || 0;
    const vy = o.vy || 0;
    const vz = o.vz || 0;

    for (let i = 0; i < count; i++) {
      const life = o.life !== undefined ? o.life * rng.range(0.78, 1.18) : rng.range(def.life[0], def.life[1]);
      const angle = rng.range(0, TAU);
      const height = rng.range(-1, 1);
      const flat = Math.sqrt(1 - height * height);
      const speed = spread * rng.range(0.3, 1);
      const birth = this.clock - earlier;
      const k = pool.take(birth, life);
      data[k] = x + (area ? rng.range(-area, area) : 0);
      data[k + 1] = y + (area ? rng.range(-area, area) : 0);
      data[k + 2] = z + (area ? rng.range(-area, area) * 0.6 : 0);
      data[k + 3] = birth;
      data[k + 4] = vx + Math.cos(angle) * flat * speed;
      data[k + 5] = vy + height * speed;
      data[k + 6] = vz + Math.sin(angle) * flat * speed * 0.7;
      data[k + 7] = life;
      data[k + 8] = tint.r * glow;
      data[k + 9] = tint.g * glow;
      data[k + 10] = tint.b * glow;
      data[k + 11] = size * rng.range(0.75, 1.25);
      data[k + 12] = rng.next();
      data[k + 13] = floor;
      data[k + 14] = gravity;
      data[k + 15] = spin * rng.range(-1, 1);
    }
  }

  _color(value) {
    if (value && value.isColor) return value;
    let color = this._colors.get(value);
    if (!color) {
      color = new THREE.Color(value);
      this._colors.set(value, color);
    }
    return color;
  }

  _floorAt(x, y, z) {
    const physics = this.ctx.physics;
    if (!physics || z < -2.9 || z > 2) return NO_FLOOR;
    const ground = physics.groundAt(x, y + 0.15);
    return ground === null ? NO_FLOOR : ground;
  }

  // ---------------------------------------------------------------- frame
  update(dt, camera) {
    this.clock += dt;
    this._shared.uTime.value = this.clock;
    const quality = this.ctx.pipeline && this.ctx.pipeline.quality;
    this._scale = quality ? quality.particles : 1;
    this._readLight();
    if (dt > 0) this._runStreams(dt, camera);
    for (const batch of this._batches.values()) batch.pool.flush(this.clock);
  }

  _runStreams(dt, camera) {
    for (let i = this._streams.length - 1; i >= 0; i--) {
      const s = this._streams[i];
      s.left -= dt;
      if (!s.active || s.left <= 0) {
        s.active = false;
        this._streams.splice(i, 1);
        continue;
      }
      if (!camera || Math.abs(camera.position.x - s.x) < STREAM_RANGE) {
        s.owed += s.rate * this._scale * dt;
        const count = Math.min(40, Math.floor(s.owed));
        s.owed -= Math.floor(s.owed);
        // Spread the births over the way travelled, so fast things leave no gaps.
        for (let n = 0; n < count; n++) {
          const k = (n + 0.5) / count;
          this._spawn(s.batch, s.options, 1, s.px + (s.x - s.px) * k, s.py + (s.y - s.py) * k, s.pz + (s.z - s.pz) * k, (1 - k) * dt);
        }
      }
      s.px = s.x;
      s.py = s.y;
      s.pz = s.z;
    }
  }

  // Smoke and paper stand in the same light as everything else.
  _readLight() {
    const s = this._shared;
    const pipeline = this.ctx.pipeline;
    const fog = this.ctx.scene && this.ctx.scene.fog;
    if (fog) {
      s.uFogColor.value.copy(fog.color);
      s.uFogDensity.value = fog.density || 0;
    }
    const look = pipeline && pipeline.look;
    if (!look) return;
    s.uSun.value.copy(look.sunColor).multiplyScalar(look.sunIntensity * 0.32);
    s.uSky.value.copy(look.skyColor).multiplyScalar(look.skyIntensity * 0.5);
    s.uSunDir.value.fromArray(look.sunDir).normalize();
    const light = s.uLight.value;
    light.copy(look.sunColor).multiplyScalar(look.sunIntensity * 0.2);
    light.r += look.skyColor.r * look.skyIntensity * 0.36;
    light.g += look.skyColor.g * look.skyIntensity * 0.36;
    light.b += look.skyColor.b * look.skyIntensity * 0.36;
  }

  clear() {
    for (const s of this._streams) s.active = false;
    this._streams.length = 0;
    this.clock = 0;
    this._shared.uTime.value = 0;
    for (const batch of this._batches.values()) batch.pool.reset();
  }

  dispose() {
    this.clear();
    this.group.removeFromParent();
    for (const batch of this._batches.values()) batch.pool.dispose();
  }
}