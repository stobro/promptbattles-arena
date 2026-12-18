// Layered explosions in the orange dome shape of the painting, and every other hit, flash
// and wave.
//
// explode()      size is the rough reach in metres: 1 = small machine, 2.5 = fuel tank,
//                8 = part of the skyline. color replaces the fire tones, debris is
//                true, false or a number of pieces.
// impact()       kind: 'metal', 'shield', 'stone', 'energy', 'water', 'paper'
// muzzle()       direction needs x and y. The sound of the shot belongs to whoever fires.
// backCrackWave  x, y are Len's feet. The sound of the crack itself belongs to Len.
// colossal()     x, y, z is the middle of the thing that breaks apart; its stages run on real
//                seconds, so slow motion stretches the fire but not the schedule.
// trail()        kind: 'rocket', 'debris', 'energy', 'spark', 'smoke'. Pauses while the object
//                is invisible; call the returned function to end it.
//
// Uses from ctx: particles, pipeline, physics, audio, sky, bus and rig (the CameraRig), each
// only if it is there. Call update() before particles.update().
// Sounds: 'explosion', 'explosionBig', 'impact', 'shockwave', 'debris'.
// Event:  'explosion' { x, y, z, size }

import * as THREE from 'three';
import { Rng, TAU, clamp, lerp, damp } from '../core/math.js';
import { PALETTE, SPECIAL } from '../data/tuning.js';
import { shellPlate, extrudePanel, superEllipsoid, sculpt, projectUV } from '../render/geometry.js';
import { InstancePool, INSTANCE_GLSL, FOG_GLSL } from './particles.js';

const RING_FLOOR = 0;
const RING_UPRIGHT = 1;
const RAYS = 2;
const SCORCH = 3;

const DEBRIS_PER_SHAPE = 40;
const DEBRIS_COLORS = ['#e6dcea', '#b99ad6', '#e8a020', '#8a86a0', '#f57a1c', '#7d58b4'];
const LANE_BACK = -2.9;
const LANE_FRONT = 1.8;

// ================================================================ shaders
const NOISE_GLSL = /* glsl */ `
float blastHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float blastNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( blastHash( i ), blastHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ),
      mix( blastHash( i + vec3( 0.0, 1.0, 0.0 ) ), blastHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
    mix( mix( blastHash( i + vec3( 0.0, 0.0, 1.0 ) ), blastHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ),
      mix( blastHash( i + vec3( 0.0, 1.0, 1.0 ) ), blastHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ), f.z );
}
`;

// Fire dome. aMotion = radius, rise, flatness of the lower half, life. aTint.a = how much the
// tint replaces the colours of fire. aExtra.x = seed.
const DOME_VERTEX = /* glsl */ `
${INSTANCE_GLSL}
${FOG_GLSL}
${NOISE_GLSL}
varying vec3 vDir;
varying vec3 vNormalV;
varying vec3 vEye;
varying float vK;
varying float vBump;
varying float vSeed;
varying vec4 vTint;
varying float vFog;
void main() {
  float age = uTime - aOrigin.w;
  float k = age / max( aMotion.w, 1e-4 );
  vDir = position;
  vNormalV = vec3( 0.0, 0.0, 1.0 );
  vEye = vec3( 0.0, 0.0, 1.0 );
  vK = k;
  vBump = 0.0;
  vSeed = aExtra.x;
  vTint = aTint;
  vFog = 0.0;
  if ( age < 0.0 || k >= 1.0 ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  vec3 dir = normalize( position );
  vec3 q = dir * 1.6 + aExtra.x * 23.0;
  q.y -= age * 0.6;
  // Folded noise: round puffs with sharp creases between them.
  float big = abs( blastNoise( q ) * 2.0 - 1.0 );
  float small = abs( blastNoise( q * 2.4 + 7.1 ) * 2.0 - 1.0 );
  float bump = big * 0.64 + small * 0.36;
  float grown = 1.0 - pow( 1.0 - k, 5.0 );
  float radius = aMotion.x * ( 0.16 + 0.84 * grown ) * ( 0.76 + bump * 0.66 );
  vec3 p = dir * radius;
  p.y *= dir.y < 0.0 ? aMotion.z : 1.08;
  p.y += aMotion.y * age;
  vDir = dir;
  vBump = clamp( bump * 1.45, 0.0, 1.0 );
  vec4 mv = viewMatrix * vec4( aOrigin.xyz + p, 1.0 );
  vNormalV = mat3( viewMatrix ) * dir;
  vEye = -mv.xyz;
  vFog = fogAt( -mv.z ) * 0.62;
  gl_Position = projectionMatrix * mv;
}
`;

const DOME_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec3 uCore;
uniform vec3 uYellow;
uniform vec3 uOrange;
uniform vec3 uRed;
uniform vec3 uSmoke;
uniform vec3 uFogColor;
${NOISE_GLSL}
varying vec3 vDir;
varying vec3 vNormalV;
varying vec3 vEye;
varying float vK;
varying float vBump;
varying float vSeed;
varying vec4 vTint;
varying float vFog;
void main() {
  float facing = clamp( dot( normalize( vNormalV ), normalize( vEye ) ), 0.0, 1.0 );
  float fine = blastNoise( vDir * 5.5 + vSeed * 9.0 + vec3( 0.0, -uTime * 1.3, 0.0 ) );
  float b = vBump * 0.62 + fine * 0.38;
  float gone = smoothstep( 0.42, 1.0, vK );
  float alpha = smoothstep( 0.0, 0.2, b + 0.26 - gone * 1.32 ) * smoothstep( 0.02, 0.3, facing );
  if ( alpha < 0.02 ) discard;

  float cool = smoothstep( 0.04, 0.9, vK );
  float heat = 1.2 + b * 0.75 + facing * 0.22 + vDir.y * 0.1 - cool * 1.75;
  vec3 color = mix( uSmoke, uRed * 0.9, smoothstep( -0.05, 0.3, heat ) );
  color = mix( color, uOrange * 1.5, smoothstep( 0.2, 0.65, heat ) );
  color = mix( color, uYellow * 2.3, smoothstep( 0.6, 1.1, heat ) );
  color = mix( color, uCore * 3.8, smoothstep( 1.1, 1.65, heat ) );
  float level = dot( color, vec3( 0.35, 0.5, 0.15 ) );
  color = mix( color, vTint.rgb * level * 1.5 + level * level * 0.12, vTint.a );
  color = mix( color, uFogColor, vFog );
  gl_FragColor = vec4( color * alpha, alpha );
}
`;

// Rings, rays and scorch marks. aMotion = first radius, last radius, mode, life.
// aTint.a = brightness. aExtra = seed, width of the band, spin, exponent of the growth.
const MARK_VERTEX = /* glsl */ `
${INSTANCE_GLSL}
varying vec2 vAt;
varying float vK;
varying float vMode;
varying vec4 vTint;
varying vec4 vExtra;
void main() {
  float age = uTime - aOrigin.w;
  float k = age / max( aMotion.w, 1e-4 );
  vAt = position.xy * 2.0;
  vK = k;
  vMode = aMotion.z;
  vTint = aTint;
  vExtra = aExtra;
  if ( age < 0.0 || k >= 1.0 ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  float radius = mix( aMotion.x, aMotion.y, 1.0 - pow( 1.0 - k, aExtra.w ) );
  vec3 right = vec3( 1.0, 0.0, 0.0 );
  vec3 above = vec3( 0.0, 0.0, -1.0 );
  if ( aMotion.z > 0.5 && aMotion.z < 2.5 ) {
    right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
    above = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
  }
  vec3 world = aOrigin.xyz + ( right * vAt.x + above * vAt.y ) * radius;
  gl_Position = projectionMatrix * viewMatrix * vec4( world, 1.0 );
}
`;

const MARK_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform sampler2D tScorch;
${NOISE_GLSL}
varying vec2 vAt;
varying float vK;
varying float vMode;
varying vec4 vTint;
varying vec4 vExtra;
void main() {
  float r = length( vAt );
  float left = 1.0 - vK;
  vec2 around = vAt / max( r, 1e-4 );
  if ( vMode < 1.5 ) {
    float ragged = blastNoise( vec3( around * 3.5, vExtra.x * 20.0 + uTime * 1.5 ) );
    float d = ( r - 0.84 - ( ragged - 0.5 ) * 0.05 ) / vExtra.y;
    float band = exp( -d * d );
    float wake = smoothstep( 0.25, 0.84, r ) * ( 1.0 - smoothstep( 0.82, 0.86, r ) ) * 0.2;
    float power = ( band * ( 0.6 + ragged * 0.7 ) + wake ) * pow( left, 1.4 ) * vTint.a;
    gl_FragColor = vec4( mix( vTint.rgb, vec3( 1.0 ), band * 0.35 ) * power, 0.0 );
  } else if ( vMode < 2.5 ) {
    float turn = uTime * vExtra.z;
    mat2 spin = mat2( cos( turn ), sin( turn ), -sin( turn ), cos( turn ) );
    float wide = blastNoise( vec3( spin * around * 3.2, vExtra.x * 31.0 ) );
    float thin = blastNoise( vec3( spin * around * 9.0, vExtra.x * 17.0 + uTime * 0.6 ) );
    float ray = smoothstep( 0.45, 0.85, wide * 0.65 + thin * 0.35 );
    float reach = 1.0 - smoothstep( 0.05, 1.0, r );
    float power = ray * reach * reach * smoothstep( 0.0, 0.12, vK ) * smoothstep( 0.0, 0.5, left ) * vTint.a;
    gl_FragColor = vec4( vTint.rgb * power, 0.0 );
  } else {
    vec4 mark = texture2D( tScorch, vAt * 0.5 + 0.5 );
    float alpha = mark.a * smoothstep( 0.0, 0.35, left );
    float ember = smoothstep( 0.3, 0.0, vK ) * smoothstep( 0.55, 0.8, blastNoise( vec3( vAt * 6.0, vExtra.x * 40.0 ) ) );
    gl_FragColor = vec4( mark.rgb * alpha + vTint.rgb * ember * mark.a * 2.0, alpha );
  }
}
`;

// Thin glass-like pressure dome. aMotion = first radius, last radius, power, life.
// aExtra = seed, floor, exponent of the growth.
const SHELL_VERTEX = /* glsl */ `
${INSTANCE_GLSL}
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vK;
varying float vPower;
varying float vFloor;
varying vec3 vColor;
void main() {
  float age = uTime - aOrigin.w;
  float k = age / max( aMotion.w, 1e-4 );
  vWorld = vec3( 0.0 );
  vNormalW = position;
  vK = k;
  vPower = aMotion.z;
  vFloor = aExtra.y;
  vColor = aTint.rgb;
  if ( age < 0.0 || k >= 1.0 ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  float radius = mix( aMotion.x, aMotion.y, 1.0 - pow( 1.0 - k, aExtra.z ) );
  vWorld = aOrigin.xyz + position * radius;
  gl_Position = projectionMatrix * viewMatrix * vec4( vWorld, 1.0 );
}
`;

const SHELL_FRAGMENT = /* glsl */ `
uniform float uTime;
${NOISE_GLSL}
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vK;
varying float vPower;
varying float vFloor;
varying vec3 vColor;
void main() {
  if ( vWorld.y < vFloor ) discard;
  vec3 eye = normalize( cameraPosition - vWorld );
  float facing = abs( dot( normalize( vNormalW ), eye ) );
  float edge = pow( 1.0 - facing, 3.2 );
  float film = blastNoise( vNormalW * 6.0 + uTime * 0.8 );
  float foot = exp( -( vWorld.y - vFloor ) * 2.4 ) * 0.5;
  float power = ( edge * 1.6 + film * 0.07 + foot * ( 0.4 + film ) ) * pow( 1.0 - vK, 1.3 ) * vPower;
  gl_FragColor = vec4( vColor * power, 0.0 );
}
`;

const glowing = (options) => new THREE.ShaderMaterial({
  transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide, ...options,
});

// ================================================================ trails and impacts
const TRAILS = {
  rocket: [
    { type: 'flame', rate: 46, size: 0.34, life: 0.2, spread: 0.5 },
    { type: 'smoke', rate: 26, size: 0.42, life: 0.8, spread: 0.35 },
    { type: 'spark', rate: 22, size: 0.035, life: 0.25, spread: 2.4 },
  ],
  debris: [
    { type: 'smoke', rate: 18, size: 0.32, life: 0.7, spread: 0.2 },
    { type: 'ember', rate: 14, size: 0.05, life: 0.7, spread: 0.7 },
  ],
  energy: [
    { type: 'glow', rate: 60, size: 0.28, life: 0.22, spread: 0.1, color: '#b07cff' },
    { type: 'ember', rate: 10, size: 0.05, life: 0.5, spread: 0.6, color: '#c49cff' },
  ],
  spark: [
    { type: 'spark', rate: 50, size: 0.04, life: 0.3, spread: 1.8 },
  ],
  smoke: [
    { type: 'smoke', rate: 16, size: 0.55, life: 1.2, spread: 0.3 },
  ],
};

const IMPACTS = {
  metal: { color: '#ffd890', sparks: 8, flash: 0.55, pitch: 1 },
  shield: { color: '#9fd0ff', sparks: 12, flash: 0.8, ring: 0.6, pitch: 0.7 },
  stone: { color: '#ffd0a0', sparks: 3, flash: 0.35, dust: 4, pitch: 0.55 },
  energy: { color: '#c08cff', sparks: 7, flash: 0.8, ring: 0.45, pitch: 1.35 },
  water: { color: '#bff8f0', sparks: 0, flash: 0, water: 10, pitch: 1.2 },
  paper: { color: '#fff3d8', sparks: 2, flash: 0.3, scrap: 5, pitch: 1.5 },
};

// ================================================================ system
export class Explosions {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'explosions';
    this.clock = 0;
    this._rng = new Rng(1707);
    this._queue = [];
    this._trails = [];
    this._finale = null;
    this._haze = 0;
    this._flash = { amount: 0, rate: 5, color: '#ffffff', live: false };
    this._quiet = { explosion: 0, impact: 0, debris: 0 };
    this._point = new THREE.Vector3();
    this._tint = new THREE.Color();

    this._time = { value: 0 };
    this._fogColor = { value: new THREE.Color() };
    this._fogDensity = { value: 0 };
    this._buildPools();
    this._buildDebris();
    if (ctx.scene) ctx.scene.add(this.group);
  }

  // ---------------------------------------------------------------- set-up
  _buildPools() {
    const textures = this.ctx.textures || this.ctx.mats.textures;
    const color = (value) => ({ value: new THREE.Color(value) });

    this._domes = new InstancePool(new THREE.SphereGeometry(1, 44, 28), 72, new THREE.ShaderMaterial({
      name: 'fireDome',
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
      uniforms: {
        uTime: this._time,
        uFogColor: this._fogColor,
        uFogDensity: this._fogDensity,
        uCore: color(PALETTE.fireCore),
        uYellow: color(PALETTE.fireYellow),
        uOrange: color(PALETTE.fireOrange),
        uRed: color(PALETTE.fireRed),
        uSmoke: color(PALETTE.smoke),
      },
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: true,          // the puffs of one blast hide each other
    }), { name: 'fireDomes', order: 5 });

    this._marks = new InstancePool(new THREE.PlaneGeometry(1, 1), 64, glowing({
      name: 'blastMark',
      vertexShader: MARK_VERTEX,
      fragmentShader: MARK_FRAGMENT,
      uniforms: { uTime: this._time, tScorch: { value: textures.sprite('scorch') } },
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }), { name: 'blastMarks', order: 4 });

    this._shells = new InstancePool(new THREE.SphereGeometry(1, 56, 36), 8, glowing({
      name: 'pressureShell',
      vertexShader: SHELL_VERTEX,
      fragmentShader: SHELL_FRAGMENT,
      uniforms: { uTime: this._time },
    }), { name: 'pressureShells', order: 21 });

    this._pools = [this._domes, this._marks, this._shells];
    for (const pool of this._pools) this.group.add(pool.mesh);
  }

  _buildDebris() {
    const rng = new Rng(99);
    const plate = shellPlate({ phi0: -0.55, phi1: 0.5, theta0: 1.05, theta1: 1.95, thickness: 0.1, lip: 0.02, round: 0.15, segments: 5 });
    plate.translate(-0.93, 0, 0);
    const girder = extrudePanel([
      [-0.3, -0.3], [0.3, -0.3], [0.3, -0.18], [0.07, -0.18], [0.07, 0.18], [0.3, 0.18], [0.3, 0.3], [-0.3, 0.3], [-0.3, 0.18], [-0.07, 0.18], [-0.07, -0.18], [-0.3, -0.18],
    ], 1.3, 0.02);
    const lump = projectUV(sculpt(superEllipsoid(0.46, 0.34, 0.4, 0.55, 0.55, 12), () => rng.range(-0.09, 0.07)), 1);

    const material = this.ctx.mats.character('blastDebris', { tex: 'armorNeutral', rim: 0.9 });
    this._debrisMeshes = [plate, girder, lump].map((geometry) => {
      const instances = new THREE.InstancedMesh(geometry, material, DEBRIS_PER_SHAPE);
      instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      instances.setColorAt(0, new THREE.Color(1, 1, 1));
      instances.instanceColor.setUsage(THREE.DynamicDrawUsage);
      instances.frustumCulled = false;
      instances.castShadow = true;
      instances.receiveShadow = true;
      instances.count = 0;
      instances.visible = false;
      this.group.add(instances);
      return instances;
    });
    this._debris = [[], [], []];
    this._matrix = new THREE.Matrix4();
    this._quaternion = new THREE.Quaternion();
    this._scale = new THREE.Vector3();
  }

  // ---------------------------------------------------------------- building blocks
  _dome(x, y, z, radius, life, delay, tint, { rise = 0.5, under = 0.5 } = {}) {
    const birth = this.clock + delay;
    const k = this._domes.take(birth, life);
    const d = this._domes.data;
    d[k] = x;
    d[k + 1] = y;
    d[k + 2] = z;
    d[k + 3] = birth;
    d[k + 4] = radius;
    d[k + 5] = rise;
    d[k + 6] = under;
    d[k + 7] = life;
    d[k + 8] = tint ? tint.r : 1;
    d[k + 9] = tint ? tint.g : 1;
    d[k + 10] = tint ? tint.b : 1;
    d[k + 11] = tint ? 0.82 : 0;
    d[k + 12] = this._rng.next();
    d[k + 13] = 0;
    d[k + 14] = 0;
    d[k + 15] = 0;
  }

  _mark(mode, x, y, z, from, to, life, color, power, { width = 0.07, spin = 0, curve = 2.4, delay = 0 } = {}) {
    const birth = this.clock + delay;
    const k = this._marks.take(birth, life);
    const d = this._marks.data;
    const c = this._tint.set(color);
    d[k] = x;
    d[k + 1] = y;
    d[k + 2] = z;
    d[k + 3] = birth;
    d[k + 4] = from;
    d[k + 5] = to;
    d[k + 6] = mode;
    d[k + 7] = life;
    d[k + 8] = c.r;
    d[k + 9] = c.g;
    d[k + 10] = c.b;
    d[k + 11] = power;
    d[k + 12] = this._rng.next();
    d[k + 13] = width;
    d[k + 14] = spin;
    d[k + 15] = curve;
  }

  _shell(x, y, z, from, to, life, color, power, { floor = -1000, curve = 1.6, delay = 0 } = {}) {
    const birth = this.clock + delay;
    const k = this._shells.take(birth, life);
    const d = this._shells.data;
    const c = this._tint.set(color);
    d[k] = x;
    d[k + 1] = y;
    d[k + 2] = z;
    d[k + 3] = birth;
    d[k + 4] = from;
    d[k + 5] = to;
    d[k + 6] = power;
    d[k + 7] = life;
    d[k + 8] = c.r;
    d[k + 9] = c.g;
    d[k + 10] = c.b;
    d[k + 11] = 1;
    d[k + 12] = this._rng.next();
    d[k + 13] = floor;
    d[k + 14] = curve;
    d[k + 15] = 0;
  }

  _later(delay, action) {
    this._queue.push({ at: this.clock + delay, action });
  }

  _emit(type, options) {
    if (this.ctx.particles) this.ctx.particles.emit(type, options);
  }

  _shake(amount) {
    const rig = this.ctx.rig || this.ctx.cameraRig;
    if (rig && amount > 0.005) rig.shake(Math.min(1, amount));
  }

  _sound(name, options) {
    if (this.ctx.audio) this.ctx.audio.sfx(name, options);
  }

  _screenFlash(color, amount, rate = 5) {
    if (this._flash.live && this._flash.amount > amount) return;
    this._flash.color = color;
    this._flash.amount = amount;
    this._flash.rate = rate;
    this._flash.live = true;
  }

  _floor(x, y, z) {
    const physics = this.ctx.physics;
    if (!physics || z < LANE_BACK || z > LANE_FRONT) return null;
    return physics.groundAt(x, y + 0.2);
  }

  // Distance from the middle of the picture, sideways and into it.
  _distance(x, z) {
    const camera = this.ctx.camera;
    return Math.hypot(camera ? x - camera.position.x : 0, Math.min(0, z) * 0.7);
  }

  // ---------------------------------------------------------------- explosions
  explode(x, y, z = 0, size = 2, { color = null, debris = true, delay = 0, silent = false } = {}) {
    if (delay > 0) {
      this._later(delay, () => this.explode(x, y, z, size, { color, debris, silent }));
      return;
    }
    const rng = this._rng;
    const far = z < -12;
    const tint = color ? new THREE.Color(color) : null;
    const life = 0.5 + size * 0.15;
    const fire = color || PALETTE.fireOrange;

    // One dome, then smaller ones breaking out of it
    this._dome(x, y, z, size * 0.6, life, 0, tint, { rise: 0.3 + size * 0.1 });
    const lobes = far ? 3 : size < 1.4 ? 2 : 5;
    for (let i = 0; i < lobes; i++) {
      const a = lerp(-0.25, Math.PI + 0.25, (i + rng.next()) / lobes);
      const reach = size * rng.range(0.36, 0.62);
      this._dome(
        x + Math.cos(a) * reach, y + Math.sin(a) * reach * 0.8, z + rng.range(-0.3, 0.3) * size,
        size * rng.range(0.2, 0.36), life * rng.range(0.65, 0.95), rng.range(0.03, 0.1) + i * 0.035, tint,
        { rise: 0.5 + size * 0.14, under: 0.75 },
      );
    }

    this._emit('flash', { x, y, z: z + size * 0.35, size: size * 2.1, color: color || '#ffe0a8', glow: far ? 0.6 : 0.85 });
    if (far) {
      this._emit('smoke', { x, y: y + size * 0.4, z, count: 4, spread: size * 0.35, vy: size * 0.22, area: size * 0.25, size: size * 0.8, life: 2.6 });
    } else {
      const glowColor = color || '#ffd890';
      this._emit('flame', { x, y, z: z + 0.2, count: 3 + size, spread: size * 1.5, vy: size * 0.5, area: size * 0.2, size: size * 0.5, life: 0.3 + size * 0.08, color: color || '#ffffff' });
      this._emit('smoke', { x, y: y + size * 0.2, z: z - 0.2, count: 3 + size * 1.6, spread: size * 0.9, vy: 0.8 + size * 0.3, area: size * 0.3, size: size * 0.62, life: 0.9 + size * 0.28 });
      this._emit('spark', { x, y, z, count: 8 + size * 8, spread: 5 + size * 3.2, vy: 2 + size * 0.6, size: 0.045 + size * 0.008, life: 0.35 + size * 0.07, color: glowColor });
      this._emit('ember', { x, y, z, count: 4 + size * 4, spread: 1.5 + size * 1.3, vy: 1.6, area: size * 0.2, color: color || '#ffb45a' });
      this._groundWork(x, y, z, size, fire);
    }
    if (!far && debris !== false) {
      this._throwDebris(x, y, z, typeof debris === 'number' ? debris : Math.min(12, Math.round(2 + size * 2)), 4 + size * 2.1, 0.1 + size * 0.05);
    }

    const pipeline = this.ctx.pipeline;
    if (pipeline && z > -14) {
      pipeline.flashLight({ x, y: y + size * 0.2, z: z + size * 0.5 + 0.7 }, fire, Math.min(900, 120 * size), 0.22 + size * 0.07);
      if (size >= 1.8) pipeline.addShockRing({ x, y, z }, Math.min(1, 0.17 * size), 6 + size * 2.4);
    }
    this._haze = Math.min(1.4, this._haze + size * (far ? 0.015 : 0.09));
    const distance = this._distance(x, z);
    this._shake((0.075 * size) / (1 + distance / 7));
    if (this.ctx.sky && size >= 4) this.ctx.sky.pulse(Math.min(1.2, size * 0.09));

    if (!silent && this._quiet.explosion <= 0) {
      this._quiet.explosion = 0.045;
      this._sound(size >= 3.5 ? 'explosionBig' : 'explosion', {
        x, gain: clamp(0.3 + size * 0.2, 0.3, 1) / (1 + distance / 18), pitch: clamp(1.35 - size * 0.1, 0.6, 1.3) * rng.range(0.94, 1.06),
      });
    }
    if (this.ctx.bus) this.ctx.bus.emit('explosion', { x, y, z, size });
  }

  // Ring, dust and a black mark, if there is ground close enough to have any of them.
  _groundWork(x, y, z, size, color) {
    const ground = this._floor(x, y, z);
    if (ground === null || y - ground > size * 1.1) return;
    this._mark(RING_FLOOR, x, ground + 0.03, z, size * 0.3, size * 1.7, 0.42 + size * 0.04, color, 1.7, { width: 0.09 });
    for (const side of [-1, 1]) {
      this._emit('dust', { x: x + side * size * 0.3, y: ground + 0.15, z: z + 0.2, vx: side * (2.4 + size * 1.5), vy: 0.5, count: 3 + size, spread: 1.2, size: 0.45 + size * 0.2, life: 0.7 + size * 0.1 });
    }
    const r = Math.min(1.5, size * 0.55);
    const physics = this.ctx.physics;
    const level = (at) => {
      const g = physics.groundAt(at, ground + 0.1);
      return g !== null && Math.abs(g - ground) < 0.02;
    };
    if (level(x - r * 0.8) && level(x + r * 0.8)) {
      this._mark(SCORCH, x, ground + 0.015, clamp(z, LANE_BACK + r, LANE_FRONT - r), r, r, 7, PALETTE.fireOrange, 1, { curve: 1 });
    }
  }

  // points: [x, y, z, size, delay], as in data/levels.js
  chain(points) {
    for (const [x, y, z, size, delay] of points) {
      this.explode(x, y, z, size, { delay: delay || 0.0001, debris: z > -7 });
    }
  }

  // ---------------------------------------------------------------- debris
  _throwDebris(x, y, z, count, speed, size) {
    const rng = this._rng;
    for (let i = 0; i < count; i++) {
      const shape = rng.int(0, 2);
      const list = this._debris[shape];
      if (list.length >= DEBRIS_PER_SHAPE) list.shift();
      const a = rng.range(0.12, Math.PI - 0.12);
      const v = speed * rng.range(0.45, 1.1);
      const scale = size * rng.range(0.7, 1.8);
      list.push({
        x: x + Math.cos(a) * 0.2, y: y + Math.sin(a) * 0.2, z,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v + 2, vz: rng.range(-0.3, 0.4) * speed,
        r: scale * 0.32, bounce: 0.38, friction: 0.66, spin: rng.range(-16, 16), angle: rng.range(0, TAU),
        axis: new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1) + 0.01).normalize(),
        scale, life: rng.range(1.5, 3), asleep: false, hot: i % 3 === 0 ? rng.range(0.3, 0.8) : 0, puff: 0,
        color: new THREE.Color(rng.pick(DEBRIS_COLORS)),
      });
    }
  }

  _updateDebris(dt) {
    const physics = this.ctx.physics;
    this._debris.forEach((list, shape) => {
      const instances = this._debrisMeshes[shape];
      let n = 0;
      for (let i = list.length - 1; i >= 0; i--) {
        const d = list[i];
        d.life -= dt;
        if (d.life <= 0 || d.y < -30) {
          list.splice(i, 1);
          continue;
        }
        if (physics && d.z > LANE_BACK && d.z < LANE_FRONT) {
          const impact = physics.moveDebris(d, dt);
          if (impact > 5 && this._quiet.debris <= 0) {
            this._quiet.debris = 0.09;
            this._sound('debris', { x: d.x, gain: Math.min(0.4, impact * 0.03), pitch: 1.3 - d.scale });
            this._emit('spark', { x: d.x, y: d.y, z: d.z, count: 2, spread: 2.4, vy: 1 });
          }
        } else {
          d.vy -= 22 * dt;
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          d.z += d.vz * dt;
        }
        d.angle += d.spin * dt;
        if (d.hot > 0) {
          d.hot -= dt;
          d.puff -= dt;
          if (d.puff <= 0) {
            d.puff = 0.035;
            this._emit('smoke', { x: d.x, y: d.y, z: d.z, count: 1, spread: 0.1, size: 0.16 + d.scale * 0.5, life: 0.55 });
          }
        }
        const s = d.scale * Math.min(1, d.life / 0.3);
        this._quaternion.setFromAxisAngle(d.axis, d.angle);
        this._point.set(d.x, d.y, d.z);
        this._matrix.compose(this._point, this._quaternion, this._scale.set(s, s, s));
        instances.setMatrixAt(n, this._matrix);
        instances.setColorAt(n, d.color);
        n++;
      }
      instances.count = n;
      instances.visible = n > 0;
      if (n > 0) {
        instances.instanceMatrix.needsUpdate = true;
        instances.instanceColor.needsUpdate = true;
      }
    });
  }

  // ---------------------------------------------------------------- shots
  impact(x, y, nx = 0, ny = 1, kind = 'metal') {
    const look = IMPACTS[kind] || IMPACTS.metal;
    const z = 0.15;
    if (look.sparks) this._emit('spark', { x, y, z, vx: nx * 5, vy: ny * 5 + 1.2, count: look.sparks, spread: 4.2, size: 0.04, life: 0.3, color: look.color });
    if (look.flash) {
      this._emit('flash', { x, y, z: 0.35, size: look.flash, life: 0.08, color: look.color });
      this._emit('glow', { x, y, z: 0.3, size: look.flash * 1.3, life: 0.14, color: look.color });
    }
    if (look.dust) this._emit('dust', { x, y, z, vx: nx * 1.6, vy: ny * 1.6, count: look.dust, spread: 0.8, size: 0.32, life: 0.5 });
    if (look.water) this._emit('water', { x, y, z, vx: nx * 2, vy: 2.6, count: look.water });
    if (look.scrap) this._emit('scrap', { x, y, z, vx: nx * 2, vy: 1.4, count: look.scrap, spread: 2.2 });
    if (look.ring) this._mark(RING_UPRIGHT, x + nx * 0.08, y + ny * 0.08, 0.3, 0.08, look.ring, 0.22, look.color, 1.8, { width: 0.13 });
    if (this._quiet.impact <= 0) {
      this._quiet.impact = 0.035;
      this._sound('impact', { x, gain: 0.45, pitch: look.pitch * this._rng.range(0.92, 1.08) });
    }
  }

  muzzle(position, direction) {
    const rng = this._rng;
    const length = Math.hypot(direction.x, direction.y) || 1;
    const dx = direction.x / length;
    const dy = direction.y / length;
    const { x, y } = position;
    const z = position.z || 0;
    this._emit('muzzle', { x: x + dx * 0.13, y: y + dy * 0.13, z: z + 0.05, vx: dx * 2, vy: dy * 2, size: 0.46 });
    this._emit('muzzle', { x: x + dx * 0.32, y: y + dy * 0.32, z: z + 0.04, vx: dx * 4, vy: dy * 4, size: 0.27 });
    this._emit('glow', { x, y, z: z + 0.1, size: 0.95, life: 0.07, color: '#ffb35a', glow: 0.7 });
    this._emit('spark', { x, y, z, vx: dx * 9, vy: dy * 9, count: 3, spread: 2.6, size: 0.03, life: 0.16 });
    this._emit('dust', { x: x + dx * 0.15, y, z, vx: dx * 1.4, vy: dy * 1.4 + 0.3, count: 1, spread: 0.3, size: 0.2, life: 0.4, color: '#d8d0e0' });
    this._emit('casing', { x: x - dx * 0.2, y: y + 0.06, z: z + 0.04, vx: -dx * rng.range(1, 2), vy: rng.range(2.4, 3.4), vz: rng.range(0.6, 1.4), spread: 0.3 });
    if (this.ctx.pipeline) this.ctx.pipeline.flashLight({ x: x + dx * 0.3, y: y + 0.05, z: z + 0.5 }, '#ffb860', 34, 0.07);
  }

  // ---------------------------------------------------------------- THE BACK CRACK
  backCrackWave(x, y) {
    const rng = this._rng;
    const radius = SPECIAL.radius;
    const life = radius / SPECIAL.waveSpeed;
    const ground = this._floor(x, y, 0) ?? y;
    const middle = y + 1.15;                // lower back, where it all comes from

    this._shell(x, middle, 0, 0.3, radius, life * 1.15, '#ffd27a', 2.4, { floor: ground, curve: 1.25 });
    this._shell(x, middle, 0, 0.2, radius * 0.8, life * 1.3, '#6fb0ff', 1.5, { floor: ground, curve: 1.3, delay: 0.07 });
    this._mark(RING_UPRIGHT, x, middle, 0.25, 0.2, radius, life, '#ffe2a0', 3, { width: 0.045, curve: 1.2 });
    this._mark(RING_UPRIGHT, x, middle, 0.2, 0.1, radius * 0.7, life * 1.1, '#7cc0ff', 1.9, { width: 0.06, curve: 1.3, delay: 0.06 });
    this._mark(RING_FLOOR, x, ground + 0.04, 0, 0.3, radius, life * 1.1, '#ffc860', 2.8, { width: 0.05, curve: 1.2 });
    this._mark(RAYS, x, middle, -0.6, 2, 8.5, 1.05, '#ffdc9a', 1.5, { spin: 0.35, curve: 3 });

    this._emit('flash', { x, y: middle, z: 0.5, size: 5, life: 0.2, color: '#fff0c8' });
    this._emit('spark', { x, y: middle, z: 0, count: 70, spread: 17, vy: 2, size: 0.06, life: 0.7 });
    this._emit('ember', { x, y: middle, z: 0, count: 40, spread: 8, vy: 1.5, life: 1.8 });
    for (let i = 0; i < 16; i++) {
      const side = i % 2 ? 1 : -1;
      this._emit('notice', { x: x + side * rng.range(0.6, 3), y: middle + rng.range(-0.6, 1.6), z: rng.range(-2, 0.4), vx: side * rng.range(5, 12), vy: rng.range(2, 6), spin: 9, count: 1 });
    }
    // The dust rises as the wave passes.
    const steps = 9;
    for (let i = 1; i <= steps; i++) {
      const reach = (radius * i) / steps;
      this._later(reach / SPECIAL.waveSpeed, () => {
        for (const side of [-1, 1]) {
          const at = x + side * reach;
          const floor = this._floor(at, y + 0.4, 0);
          if (floor === null) continue;
          this._emit('dust', { x: at, y: floor + 0.15, z: 0.2, vx: side * 4.5, vy: 1.6, count: 5, spread: 1.4, size: 0.9, life: 0.8 });
          this._emit('spark', { x: at, y: floor + 0.2, z: 0.1, vx: side * 5, vy: 3, count: 4, spread: 3 });
        }
      });
    }

    const pipeline = this.ctx.pipeline;
    if (pipeline) {
      pipeline.addShockRing({ x, y: middle, z: 0 }, 1.5, SPECIAL.waveSpeed);
      pipeline.flashLight({ x, y: middle + 0.5, z: 1.8 }, '#ffdc9c', 900, 0.75);
    }
    this._screenFlash('#fff4d6', 0.6, 6.5);
    this._shake(SPECIAL.shake);
    this._haze = Math.min(1.6, this._haze + 0.7);
    if (this.ctx.sky) this.ctx.sky.pulse(1);
    this._sound('shockwave', { x, gain: 1 });
  }

  // ---------------------------------------------------------------- the end of something very large
  colossal(x, y, z = 0, seconds = 4) {
    this._finale = { x, y, z, seconds: Math.max(0.5, seconds), t: 0, next: 0, done: false };
    this._mark(RAYS, x, y, z + 1, 2, 13, Math.max(0.8, seconds * 0.5), '#ffc070', 1.1, { spin: 0.2, curve: 1 });
  }

  _advanceFinale(realDt) {
    const f = this._finale;
    if (!f) return;
    const rng = this._rng;
    f.t += realDt;
    const k = f.t / f.seconds;
    const climax = 0.7;

    if (!f.done) {
      f.next -= realDt;
      while (f.next <= 0) {
        const heat = clamp(k / climax, 0, 1);
        f.next += lerp(0.26, 0.085, heat);
        this.explode(
          f.x + rng.range(-5, 5), f.y + rng.range(-5.5, 5.5), f.z + rng.range(0.6, 3),
          lerp(1.6, 3.6, heat) * rng.range(0.75, 1.2), { debris: rng.next() < 0.4 ? 5 : false },
        );
      }
      if (k >= climax) {
        f.done = true;
        this._blowUp(f);
      }
    }
    if (f.done && k >= 1) this._finale = null;
  }

  _blowUp({ x, y, z }) {
    const rng = this._rng;
    const ground = this._floor(x, y, 0) ?? y - 7;

    this._dome(x, y - 1, z, 7.6, 3, 0, null, { rise: 0.8, under: 0.7 });
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * TAU + rng.range(-0.2, 0.2);
      const reach = rng.range(3.2, 7.5);
      this._dome(x + Math.cos(a) * reach, y + Math.sin(a) * reach * 0.8, z + rng.range(-2.5, 2), rng.range(1.9, 3.9), rng.range(1.5, 2.6), i * 0.03, null, { rise: rng.range(0.6, 2), under: 0.8 });
    }
    this._shell(x, y, z, 1, 34, 1.5, '#ffd08a', 2.2, { floor: ground, curve: 1.7 });
    this._shell(x, y, z, 1, 24, 1.8, '#ff8a4a', 1.4, { floor: ground, curve: 1.8, delay: 0.14 });
    this._mark(RING_UPRIGHT, x, y, z + 1, 1, 27, 1.2, '#ffe6b4', 3, { width: 0.04, curve: 1.8 });
    this._mark(RING_FLOOR, x, ground + 0.05, 0, 1, 30, 1.5, PALETTE.fireYellow, 2.8, { width: 0.05, curve: 1.8 });
    this._mark(RAYS, x, y, z + 2, 6, 24, 2.4, '#ffd898', 1.9, { spin: 0.14, curve: 2.4 });

    this._emit('flash', { x, y, z: z + 4, size: 24, life: 0.5, color: '#fff0cc' });
    this._emit('flame', { x, y, z: z + 1, count: 34, spread: 11, vy: 2, area: 3, size: 3, life: 1 });
    this._emit('smoke', { x, y, z: z - 1, count: 40, spread: 6, vy: 3, area: 4, size: 4, life: 3.6 });
    this._emit('spark', { x, y, z: z + 1, count: 190, spread: 24, vy: 5, size: 0.09, life: 1.3 });
    this._emit('ember', { x, y, z: z + 1, count: 130, spread: 11, vy: 3, area: 3, size: 0.1, life: 3.2 });
    // The entire loan agreement, page by page
    for (let i = 0; i < 70; i++) {
      this._emit('notice', { x: x + rng.range(-3, 3), y: y + rng.range(-3, 4), z: z + rng.range(0, 3), vx: rng.range(-13, 9), vy: rng.range(1, 12), vz: rng.range(-1, 3), spin: 8, count: 1 });
    }
    this._throwDebris(x, y, Math.max(z, LANE_BACK + 0.2), 46, 17, 0.5);
    this._throwDebris(x, y - 2, 0, 34, 12, 0.28);

    const pipeline = this.ctx.pipeline;
    if (pipeline) {
      pipeline.addShockRing({ x, y, z }, 1.6, 34);
      pipeline.flashLight({ x: x - 2, y: y + 1, z: z + 7 }, '#ffd49a', 2000, 1.6);
      pipeline.flashLight({ x: x - 8, y: y - 2, z: 4 }, PALETTE.fireOrange, 900, 2);
    }
    this._screenFlash('#fff2d0', 0.88, 2.6);
    this._shake(1);
    this._haze = 2;
    if (this.ctx.sky) this.ctx.sky.pulse(2);
    this._sound('explosionBig', { x, gain: 1, pitch: 0.55 });
    this._sound('shockwave', { x, gain: 1, pitch: 0.7 });
    for (const delay of [0.22, 0.48, 0.8]) {
      this._later(delay, () => this.explode(x + rng.range(-6, 6), y + rng.range(-4, 5), z + rng.range(0, 2), rng.range(3, 4.6), { debris: 6 }));
    }
    if (this.ctx.bus) this.ctx.bus.emit('explosion', { x, y, z, size: 14 });
  }

  // ---------------------------------------------------------------- trails
  trail(object3D, kind = 'rocket') {
    const item = {
      object: object3D, layers: TRAILS[kind] || TRAILS.rocket, owed: [0, 0, 0],
      last: object3D.getWorldPosition(new THREE.Vector3()), fresh: true, active: true,
    };
    this._trails.push(item);
    return () => { item.active = false; };
  }

  _updateTrails(dt) {
    const now = this._point;
    for (let i = this._trails.length - 1; i >= 0; i--) {
      const t = this._trails[i];
      if (!t.active) {
        this._trails.splice(i, 1);
        continue;
      }
      if (!t.object.visible || !t.object.parent) {
        t.fresh = true;
        continue;
      }
      t.object.getWorldPosition(now);
      // Pooled objects jump to their next start; that is not a flight.
      if (t.fresh || t.last.distanceToSquared(now) > 16) t.last.copy(now);
      t.fresh = false;
      t.layers.forEach((layer, n) => {
        t.owed[n] += layer.rate * dt;
        const count = Math.floor(t.owed[n]);
        t.owed[n] -= count;
        for (let c = 0; c < count; c++) {
          const k = (c + 0.5) / count;
          this._emit(layer.type, {
            x: lerp(t.last.x, now.x, k), y: lerp(t.last.y, now.y, k), z: lerp(t.last.z, now.z, k),
            count: 1, size: layer.size, life: layer.life, spread: layer.spread, color: layer.color,
          });
        }
      });
      t.last.copy(now);
    }
  }

  // ---------------------------------------------------------------- frame
  update(dt, time) {
    this.clock += dt;
    this._time.value = this.clock;
    const clockObject = time && typeof time === 'object' ? time : null;
    const realDt = clockObject ? (clockObject.paused ? 0 : clockObject.realDt) : dt;
    const fog = this.ctx.scene && this.ctx.scene.fog;
    if (fog) {
      this._fogColor.value.copy(fog.color);
      this._fogDensity.value = fog.density || 0;
    }
    for (const key of Object.keys(this._quiet)) this._quiet[key] -= realDt;

    if (dt > 0) {
      // Actions may queue further ones, so take the due ones out first.
      const due = this._queue.filter((item) => item.at <= this.clock);
      if (due.length) {
        this._queue = this._queue.filter((item) => item.at > this.clock);
        due.sort((a, b) => a.at - b.at);
        for (const item of due) item.action();
      }
      this._advanceFinale(realDt);
      this._updateTrails(dt);
      this._updateDebris(dt);
    }

    const pipeline = this.ctx.pipeline;
    if (pipeline) {
      this._haze = damp(this._haze, 0, 1.1, dt);
      if (this._haze < 0.005) this._haze = 0;
      pipeline.setHaze(this._haze);
      const f = this._flash;
      if (f.live) {
        pipeline.setFlash(f.color, f.amount);
        f.amount = damp(f.amount, 0, f.rate, realDt);
        if (f.amount < 0.01) {
          f.live = false;
          f.amount = 0;
          pipeline.setFlash(f.color, 0);
        }
      }
    }
    for (const pool of this._pools) pool.flush(this.clock);
  }

  clear() {
    this._queue.length = 0;
    for (const t of this._trails) t.active = false;
    this._trails.length = 0;
    this._finale = null;
    this._haze = 0;
    for (const list of this._debris) list.length = 0;
    for (const instances of this._debrisMeshes) {
      instances.count = 0;
      instances.visible = false;
    }
    this.clock = 0;
    this._time.value = 0;
    for (const pool of this._pools) pool.reset();
    const pipeline = this.ctx.pipeline;
    if (pipeline) {
      pipeline.setHaze(0);
      if (this._flash.live) pipeline.setFlash(this._flash.color, 0);
    }
    this._flash.live = false;
    this._flash.amount = 0;
  }

  dispose() {
    this.clear();
    this.group.removeFromParent();
    for (const pool of this._pools) pool.dispose();
    for (const instances of this._debrisMeshes) {
      instances.geometry.dispose();
      instances.dispose();
    }
  }
}