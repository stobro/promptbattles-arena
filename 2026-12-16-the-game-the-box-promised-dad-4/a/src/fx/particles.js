// HOME BY SIX — instanced particles and tumbling debris.
//
// Particles: two draw calls, one per blend mode (alpha first, additive on top), drawn with the
// shared atlas billboard shader. Simulation runs on the CPU in flat typed arrays.
//   emit(preset, pos, opts)          one burst; opts.count particles (default 1)
//   burst(preset, pos, count, opts)  the same with the count as an argument
//   stream(preset, pos, rate, dt, opts)  rate particles per second, for continuous sources
// opts (all optional):
//   vel     {x, y, z} added to every particle's velocity
//   spread  multiplier of the preset's random speed (0 = exactly `vel`)
//   dir     {x, y, z} aim the random velocity along this direction ...
//   cone    ... within roughly this many radians (default 0.5)
//   radius  random spawn offset in metres
//   scale   size multiplier
//   color   hex tint replacing the preset's colours (its brightness curve is kept)
//   life    MULTIPLIER of the preset's lifetime (1 = unchanged)
//   alpha   opacity multiplier
//   rot     start rotation in radians (the muzzle flash points along +X at 0)
//   gravity overrides the preset's gravity (m/s², negative falls)
//   floor   world y the particle bounces on (casings, shards, sparks)
// Presets: spark, ember, smoke, darkSmoke, dust, steam, muzzle, glow, flare, ring, bokeh, paper,
// leaf, casing, shard.
//
// Debris: two instanced meshes (concrete lumps, bent metal plates) that tumble, bounce on the
// ground returned by groundYAt(x), come to rest and shrink away.
//   spawn(pos, count, {speed, up, size, material, spreadZ, radius, vel})
//   material: 'metal' | 'concrete' | 'hull' | 'gold' | 'tower' | 'boss' | 'armor' | hex number

import * as THREE from 'three';
import { PARTICLE_SHADER, PARTICLE_ATLAS } from '../render/shaders.js';
import { tex } from '../render/textures.js';
import { makePBR } from '../render/materials.js';
import { roundedBox, armorPlate, deform } from '../render/geo.js';
import { CFG, PALETTE } from '../data/config.js';
import { TAU } from '../core/engine.js';

const EMPTY = Object.freeze({});
const F = PARTICLE_ATLAS.frames;
const _col = new THREE.Color();
const _d = [0, 0, 0];

// per-particle simulation record
const STRIDE = 20;
const AGE = 0, LIFE = 1, S0 = 2, S1 = 3, SPIN = 4, R0 = 5, G0 = 6, B0 = 7, R1 = 8, G1 = 9, B1 = 10;
const ALPHA = 11, DRAG = 12, GRAV = 13, FADEIN = 14, FLUT = 15, PHASE = 16, FLOOR = 17, BOUNCE = 18, FADEPOW = 19;

const DEFAULTS = {
  add: false, frames: [F.soft], life: [0.5, 1], size: [0.2, 0.3], grow: 1, speed: [0, 0], up: 0, flat: 0.5,
  gravity: 0, drag: 0, stretch: 0, spin: 0, randRot: false, c0: 0xffffff, c1: 0xffffff, i0: 1, i1: 1,
  alpha: 1, fadeIn: 0, fadePow: 1, flutter: 0, bounce: 0, radius: 0, exact: false
};

const PRESETS = {
  spark: { add: true, frames: [F.spark], life: [0.25, 0.7], size: [0.1, 0.22], grow: 0.4, speed: [6, 16], up: 0.25, gravity: -20, drag: 1.6, stretch: 0.07, c0: 0xfff0c0, c1: 0xff7a1a, i0: 8, i1: 3, fadePow: 0.6, bounce: 0.35 },
  ember: { add: true, frames: [F.ember], life: [0.8, 1.8], size: [0.07, 0.15], grow: 0.3, speed: [1, 4], up: 0.6, gravity: 1.5, drag: 0.8, flutter: 2, c0: 0xffc060, c1: 0xff3a0a, i0: 6, i1: 2, fadePow: 0.8 },
  smoke: { frames: [F.smokeA, F.smokeB, F.smokeC], life: [1.0, 2.0], size: [0.6, 1.1], grow: 2.6, speed: [0.4, 1.6], up: 0.5, gravity: 1.4, drag: 1.4, spin: 0.7, randRot: true, c0: 0x8a7f96, c1: 0x3a3442, alpha: 0.55, fadeIn: 0.15, fadePow: 1.5 },
  darkSmoke: { frames: [F.smokeA, F.smokeB, F.smokeC], life: [1.4, 2.6], size: [0.8, 1.5], grow: 2.8, speed: [0.5, 2], up: 0.6, gravity: 1.8, drag: 1.2, spin: 0.6, randRot: true, c0: 0x3a2c30, c1: 0x141014, alpha: 0.75, fadeIn: 0.12, fadePow: 1.4 },
  dust: { frames: [F.dust], life: [0.4, 0.9], size: [0.3, 0.6], grow: 2.2, speed: [0.5, 2], up: 0.3, gravity: 0.3, drag: 3, spin: 0.8, randRot: true, c0: 0xd8c8b8, c1: 0xc0b0a8, alpha: 0.5, fadeIn: 0.1, fadePow: 1.2 },
  steam: { frames: [F.steam, F.smokeA], life: [0.7, 1.4], size: [0.4, 0.8], grow: 2.4, speed: [2, 4], up: 2.5, gravity: 1, drag: 1.2, spin: 0.5, randRot: true, c0: 0xf0f4ff, c1: 0xdfe6ff, i0: 1.3, i1: 1.1, alpha: 0.4, fadeIn: 0.15, fadePow: 1.3 },
  muzzle: { add: true, frames: [F.muzzle], life: [0.05, 0.09], size: [0.7, 1.0], grow: 1.3, c0: 0xfff2c0, c1: 0xffa030, i0: 9, i1: 3, fadePow: 0.7, exact: true },
  glow: { add: true, frames: [F.soft], life: [0.15, 0.4], size: [1, 1.6], grow: 1.8, c0: 0xffc060, c1: 0xff7a1a, i0: 3, i1: 1, exact: true },
  flare: { add: true, frames: [F.flare], life: [0.1, 0.22], size: [1.2, 1.8], grow: 1.5, c0: 0xfff4dc, c1: 0xffc060, i0: 6, i1: 2, exact: true },
  ring: { add: true, frames: [F.ring], life: [0.25, 0.4], size: [0.5, 0.7], grow: 5, c0: 0xffe0a0, c1: 0xffa040, i0: 4, i1: 1, exact: true },
  bokeh: { add: true, frames: [F.bokeh], life: [0.8, 1.6], size: [0.15, 0.4], grow: 1.4, speed: [0.2, 1], gravity: 0.3, c0: 0xffd9a0, c1: 0xff8a2a, i0: 2, i1: 0.5, fadeIn: 0.2 },
  paper: { frames: [F.paper], life: [2.5, 4.5], size: [0.28, 0.4], speed: [1, 4], up: 0.8, gravity: -3.2, drag: 2.2, flutter: 5, spin: 3, randRot: true, c0: 0xffffff, c1: 0xf0e8e0, i0: 1.1, i1: 1, fadePow: 0.25 },
  leaf: { frames: [F.leaf], life: [2, 3.5], size: [0.3, 0.5], speed: [1, 3.5], up: 0.6, gravity: -3, drag: 1.8, flutter: 4, spin: 4, randRot: true, c0: PALETTE.palmGreen, c1: PALETTE.palmGreenDark, fadePow: 0.25 },
  casing: { frames: [F.casing], life: [0.7, 1.1], size: [0.09, 0.12], speed: [0.3, 1], gravity: -30, drag: 0.3, spin: 20, randRot: true, c0: 0xd9a441, c1: 0xb8862e, i0: 1.6, i1: 1.3, fadePow: 0.2, bounce: 0.4, exact: true },
  shard: { frames: [F.shard], life: [0.6, 1.3], size: [0.1, 0.24], speed: [4, 11], up: 0.5, gravity: -26, drag: 0.5, spin: 12, randRot: true, c0: 0xcfc8d8, c1: 0xa8a0b4, fadePow: 0.3, bounce: 0.35 }
};

for (const name of Object.keys(PRESETS)) {
  const P = (PRESETS[name] = Object.assign({}, DEFAULTS, PRESETS[name]));
  _col.setHex(P.c0);
  P.l0 = [_col.r, _col.g, _col.b];
  _col.setHex(P.c1);
  P.l1 = [_col.r, _col.g, _col.b];
}

export const PARTICLE_PRESETS = Object.keys(PRESETS);

// A random unit vector, flattened towards the gameplay plane by `flat` (1 = a full sphere).
function randUnit(out, flat) {
  const u = Math.random() * 2 - 1;
  const a = Math.random() * TAU;
  const s = Math.sqrt(1 - u * u);
  const x = s * Math.cos(a), y = s * Math.sin(a), z = u * flat;
  const l = Math.hypot(x, y, z) || 1;
  out[0] = x / l;
  out[1] = y / l;
  out[2] = z / l;
}

class ParticlePool {
  constructor(scene, max, additive, atlas, order) {
    this.max = max;
    this.count = 0;
    this._cursor = 0;
    this.sim = new Float32Array(max * STRIDE);
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.data = new Float32Array(max * 4);
    this.col = new Float32Array(max * 4);
    this.fx = new Float32Array(max * 2);

    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const attr = (name, arr, n) => {
      const a = new THREE.InstancedBufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.attrs = [
      attr('iPos', this.pos, 3), attr('iVel', this.vel, 3), attr('iData', this.data, 4),
      attr('iColor', this.col, 4), attr('iFx', this.fx, 2)
    ];
    g.instanceCount = 0;
    this.geometry = g;

    const uniforms = PARTICLE_SHADER.uniforms();
    uniforms.uAtlas.value = atlas;
    uniforms.uAdditive.value = additive ? 1 : 0;
    this.material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: PARTICLE_SHADER.vertexShader,
      fragmentShader: PARTICLE_SHADER.fragmentShader,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      blending: THREE.NormalBlending
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
    this.mesh.name = additive ? 'particlesAdd' : 'particlesBlend';
    scene.add(this.mesh);
  }

  alloc() {
    if (this.count < this.max) return this.count++;
    const i = this._cursor;
    this._cursor = (i + 1) % this.max;
    return i;
  }

  move(src, dst) {
    const sim = this.sim, pos = this.pos, vel = this.vel, data = this.data, col = this.col, fx = this.fx;
    const a = src * STRIDE, b = dst * STRIDE;
    for (let k = 0; k < STRIDE; k++) sim[b + k] = sim[a + k];
    const s3 = src * 3, d3 = dst * 3, s4 = src * 4, d4 = dst * 4;
    pos[d3] = pos[s3];
    pos[d3 + 1] = pos[s3 + 1];
    pos[d3 + 2] = pos[s3 + 2];
    vel[d3] = vel[s3];
    vel[d3 + 1] = vel[s3 + 1];
    vel[d3 + 2] = vel[s3 + 2];
    for (let k = 0; k < 4; k++) {
      data[d4 + k] = data[s4 + k];
      col[d4 + k] = col[s4 + k];
    }
    fx[dst * 2] = fx[src * 2];
    fx[dst * 2 + 1] = fx[src * 2 + 1];
  }

  update(dt) {
    const sim = this.sim, pos = this.pos, vel = this.vel, data = this.data, col = this.col;
    let n = this.count;
    for (let i = 0; i < n;) {
      const s = i * STRIDE;
      const age = sim[s + AGE] + dt;
      const life = sim[s + LIFE];
      if (age >= life) {
        n--;
        if (i !== n) this.move(n, i);
        continue;
      }
      sim[s + AGE] = age;
      const k = age / life;
      const i3 = i * 3, i4 = i * 4;

      const dragK = Math.max(0, 1 - sim[s + DRAG] * dt);
      let vx = vel[i3] * dragK;
      let vy = vel[i3 + 1] * dragK + sim[s + GRAV] * dt;
      let vz = vel[i3 + 2] * dragK;
      const fl = sim[s + FLUT];
      if (fl !== 0) {
        const ph = sim[s + PHASE] + age * 5.5;
        vx += Math.sin(ph) * fl * dt;
        vz += Math.cos(ph * 0.7) * fl * 0.5 * dt;
      }
      let py = pos[i3 + 1] + vy * dt;
      const floor = sim[s + FLOOR];
      if (py < floor && vy < 0) {
        py = floor;
        vy = -vy * sim[s + BOUNCE];
        vx *= 0.6;
        vz *= 0.6;
        sim[s + SPIN] *= 0.5;
        if (vy < 0.6) vy = 0;
      }
      pos[i3] += vx * dt;
      pos[i3 + 1] = py;
      pos[i3 + 2] += vz * dt;
      vel[i3] = vx;
      vel[i3 + 1] = vy;
      vel[i3 + 2] = vz;

      const e = 1 - (1 - k) * (1 - k);
      data[i4] = sim[s + S0] + (sim[s + S1] - sim[s + S0]) * e;
      data[i4 + 1] += sim[s + SPIN] * dt;
      col[i4] = sim[s + R0] + (sim[s + R1] - sim[s + R0]) * k;
      col[i4 + 1] = sim[s + G0] + (sim[s + G1] - sim[s + G0]) * k;
      col[i4 + 2] = sim[s + B0] + (sim[s + B1] - sim[s + B0]) * k;
      let a = sim[s + ALPHA];
      const fi = sim[s + FADEIN];
      if (k < fi) a *= k / fi;
      const fp = sim[s + FADEPOW];
      a *= fp === 1 ? 1 - k : Math.pow(1 - k, fp);
      col[i4 + 3] = a;
      i++;
    }
    this.count = n;
  }

  upload() {
    const n = this.count;
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n === 0) return;
    for (let i = 0; i < this.attrs.length; i++) {
      const a = this.attrs[i];
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  clear() {
    this.count = 0;
    this._cursor = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose() {
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}

export class Particles {
  constructor(scene, max = CFG.fx.maxParticles) {
    this.scene = scene;
    this.max = max;
    this.density = 1;
    const atlas = tex('particleAtlas');
    this._blend = new ParticlePool(scene, Math.floor(max * 0.45), false, atlas, 10);
    this._add = new ParticlePool(scene, Math.ceil(max * 0.55), true, atlas, 11);
  }

  get count() {
    return this._blend.count + this._add.count;
  }

  // Scales emission counts (Gfx.onQuality: tier.particles).
  setDensity(v) {
    this.density = v > 0 ? Math.min(v, 2) : 0;
  }

  emit(preset, pos, opts) {
    return this._emit(preset, pos, opts && opts.count !== undefined ? opts.count : 1, opts);
  }

  burst(preset, pos, count, opts) {
    return this._emit(preset, pos, count, opts);
  }

  stream(preset, pos, rate, dt, opts) {
    const n = rate * dt;
    return n > 0 ? this._emit(preset, pos, n, opts) : 0;
  }

  _emit(preset, pos, count, opts) {
    const P = PRESETS[preset];
    if (!P || !pos) return 0;
    const o = opts || EMPTY;
    let n = +count || 0;
    if (!P.exact) n *= this.density;
    const whole = Math.floor(n);
    n = whole + (Math.random() < n - whole ? 1 : 0);
    if (n <= 0) return 0;

    const pool = P.add ? this._add : this._blend;
    const sim = pool.sim, ppos = pool.pos, vel = pool.vel, data = pool.data, col = pool.col, fx = pool.fx;
    const scale = o.scale !== undefined ? o.scale : 1;
    const lifeMul = o.life !== undefined ? o.life : 1;
    const spread = o.spread !== undefined ? o.spread : 1;
    const radius = o.radius !== undefined ? o.radius : P.radius * scale;
    const px = pos.x || 0, py = pos.y || 0, pz = pos.z || 0;
    const v = o.vel;
    const bx = v ? v.x || 0 : 0, by = v ? v.y || 0 : 0, bz = v ? v.z || 0 : 0;
    const dir = o.dir;
    let dx = 0, dy = 0, dz = 0, cone = 0;
    if (dir) {
      const l = Math.hypot(dir.x || 0, dir.y || 0, dir.z || 0) || 1;
      dx = (dir.x || 0) / l;
      dy = (dir.y || 0) / l;
      dz = (dir.z || 0) / l;
      cone = o.cone !== undefined ? o.cone : 0.5;
    }
    let r0 = P.l0[0], g0 = P.l0[1], b0 = P.l0[2], r1 = P.l1[0], g1 = P.l1[1], b1 = P.l1[2];
    if (o.color !== undefined && o.color !== null) {
      _col.setHex(o.color);
      r0 = r1 = _col.r;
      g0 = g1 = _col.g;
      b0 = b1 = _col.b;
    }
    r0 *= P.i0;
    g0 *= P.i0;
    b0 *= P.i0;
    r1 *= P.i1;
    g1 *= P.i1;
    b1 *= P.i1;
    const alpha = P.alpha * (o.alpha !== undefined ? o.alpha : 1);
    const floor = o.floor !== undefined && o.floor > -1e8 ? o.floor : -1e9;
    const grav = o.gravity !== undefined ? o.gravity : P.gravity;
    const frames = P.frames;

    for (let k = 0; k < n; k++) {
      const i = pool.alloc();
      const i3 = i * 3, i4 = i * 4, s = i * STRIDE;

      randUnit(_d, P.flat);
      let ux = _d[0], uy = _d[1], uz = _d[2];
      if (dir) {
        ux = dx + ux * cone;
        uy = dy + uy * cone;
        uz = dz + uz * cone;
      } else if (P.up) {
        uy += P.up;
      }
      if (dir || P.up) {
        const l = Math.hypot(ux, uy, uz) || 1;
        ux /= l;
        uy /= l;
        uz /= l;
      }
      const sp = (P.speed[0] + (P.speed[1] - P.speed[0]) * Math.random()) * spread;
      vel[i3] = ux * sp + bx;
      vel[i3 + 1] = uy * sp + by;
      vel[i3 + 2] = uz * sp + bz;

      if (radius > 0) {
        randUnit(_d, P.flat);
        const rr = radius * Math.cbrt(Math.random());
        ppos[i3] = px + _d[0] * rr;
        ppos[i3 + 1] = py + _d[1] * rr;
        ppos[i3 + 2] = pz + _d[2] * rr;
      } else {
        ppos[i3] = px;
        ppos[i3 + 1] = py;
        ppos[i3 + 2] = pz;
      }

      const size = (P.size[0] + (P.size[1] - P.size[0]) * Math.random()) * scale;
      const life = (P.life[0] + (P.life[1] - P.life[0]) * Math.random()) * lifeMul;
      sim[s + AGE] = 0;
      sim[s + LIFE] = Math.max(0.02, life);
      sim[s + S0] = size;
      sim[s + S1] = size * P.grow;
      sim[s + SPIN] = (Math.random() * 2 - 1) * P.spin;
      sim[s + R0] = r0;
      sim[s + G0] = g0;
      sim[s + B0] = b0;
      sim[s + R1] = r1;
      sim[s + G1] = g1;
      sim[s + B1] = b1;
      sim[s + ALPHA] = alpha;
      sim[s + DRAG] = P.drag;
      sim[s + GRAV] = grav;
      sim[s + FADEIN] = P.fadeIn;
      sim[s + FLUT] = P.flutter;
      sim[s + PHASE] = Math.random() * TAU;
      sim[s + FLOOR] = floor;
      sim[s + BOUNCE] = P.bounce;
      sim[s + FADEPOW] = P.fadePow;

      data[i4] = size;
      data[i4 + 1] = o.rot !== undefined ? o.rot : P.randRot ? Math.random() * TAU : 0;
      data[i4 + 2] = frames.length > 1 ? frames[(Math.random() * frames.length) | 0] : frames[0];
      data[i4 + 3] = P.stretch;
      col[i4] = r0;
      col[i4 + 1] = g0;
      col[i4 + 2] = b0;
      col[i4 + 3] = P.fadeIn > 0 ? 0 : alpha;
      fx[i * 2] = P.add ? 1 : 0;
      fx[i * 2 + 1] = 0;
    }
    return n;
  }

  // dt: scaled game seconds this frame (0 freezes the particles but still shows new ones).
  update(dt, camera) {
    void camera;
    if (dt > 0) {
      const step = dt > 0.1 ? 0.1 : dt;
      this._blend.update(step);
      this._add.update(step);
    }
    this._blend.upload();
    this._add.upload();
  }

  clear() {
    this._blend.clear();
    this._add.clear();
  }

  dispose() {
    this._blend.dispose();
    this._add.dispose();
  }
}

// ------------------------------------------------------------------ debris
const D_STRIDE = 20;
// 0 x, 1 y, 2 z, 3 vx, 4 vy, 5 vz, 6 rx, 7 ry, 8 rz, 9 wx, 10 wy, 11 wz, 12 size, 13 age, 14 life,
// 15 sx, 16 sy, 17 sz, 18 resting, 19 bounced

const STYLES = {
  metal:    { lumps: 0.25, tints: [PALETTE.steel, PALETTE.steelDark, 0x9aa3b5] },
  concrete: { lumps: 1,    tints: [PALETTE.concrete, 0xa89fb2, 0xd6d2da] },
  hull:     { lumps: 0.2,  tints: [PALETTE.halcyonWhite, PALETTE.halcyonWhite, PALETTE.halcyonPurple, 0x2e2a40] },
  gold:     { lumps: 0.4,  tints: [PALETTE.domeGold, PALETTE.armorYellowDark, PALETTE.domePale] },
  tower:    { lumps: 1,    tints: [PALETTE.towerPurple, PALETTE.towerLilac, PALETTE.towerShadow] },
  boss:     { lumps: 0.35, tints: [0xe4dcf6, 0x4a2a9a, PALETTE.halcyonWhite, PALETTE.halcyonRed] },
  armor:    { lumps: 0,    tints: [PALETTE.armorBlue, PALETTE.armorYellow] }
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _white = new THREE.Color(0xffffff);

function makeLumpGeo() {
  return deform(roundedBox(1, 0.8, 0.9, 0.14, 2), (v) => {
    const n = Math.sin(v.x * 5.1 + v.y * 3.7) * Math.cos(v.z * 4.3 + v.x * 2.1);
    v.x += n * 0.09 + (v.y > 0.1 ? -0.12 * v.y : 0);
    v.y += Math.sin(v.z * 6.3 + v.x * 2.9) * 0.07;
    v.z += Math.cos(v.y * 5.7 + v.x * 3.1) * 0.08;
    if (v.x + v.y + v.z > 0.75) v.multiplyScalar(0.86);          // a knocked-off corner
  });
}

function makePlateGeo() {
  return deform(armorPlate(1, 0.72, 0.07, 0.14, 0.05, 0.02), (v) => {
    v.x += Math.sin(v.y * 9.0) * 0.06 * (v.x > 0 ? 1 : 0.3);     // one torn edge
    v.y += Math.sin(v.x * 7.0 + 1.3) * 0.05;
    v.z += v.x * v.y * 0.25;                                     // a twist
  });
}

class DebrisSet {
  constructor(scene, geo, mat, max, flat) {
    this.max = max;
    this.count = 0;
    this.flat = flat;
    this._cursor = 0;
    this.s = new Float32Array(max * D_STRIDE);
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, _white);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.name = flat ? 'debrisPlates' : 'debrisLumps';
    scene.add(this.mesh);
  }

  alloc() {
    if (this.count < this.max) return this.count++;
    const i = this._cursor;
    this._cursor = (i + 1) % this.max;
    return i;
  }

  move(src, dst) {
    const s = this.s;
    const a = src * D_STRIDE, b = dst * D_STRIDE;
    for (let k = 0; k < D_STRIDE; k++) s[b + k] = s[a + k];
    const c = this.mesh.instanceColor.array;
    c[dst * 3] = c[src * 3];
    c[dst * 3 + 1] = c[src * 3 + 1];
    c[dst * 3 + 2] = c[src * 3 + 2];
  }

  clear() {
    this.count = 0;
    this._cursor = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }
}

export class Debris {
  constructor(scene, max = CFG.fx.maxDebris) {
    this.scene = scene;
    this.max = max;
    this.density = 1;
    this.floorY = 0;
    this.onBounce = null;      // (x, groundY, z, impactSpeed, size) on a chunk's first bounce
    this._lumpMat = makePBR({ color: 0xffffff, map: tex('concrete'), normalMap: tex('concreteN'), normalScale: 0.6, roughness: 0.9 });
    this._plateMat = makePBR({ color: 0xffffff, map: tex('steel'), normalMap: tex('steelN'), normalScale: 0.5, roughness: 0.45, metalness: 0.55 });
    const half = max >> 1;
    this._lumps = new DebrisSet(scene, makeLumpGeo(), this._lumpMat, half, false);
    this._plates = new DebrisSet(scene, makePlateGeo(), this._plateMat, max - half, true);
    this._sets = [this._lumps, this._plates];
  }

  get count() {
    return this._lumps.count + this._plates.count;
  }

  setDensity(v) {
    this.density = v > 0 ? Math.min(v, 2) : 0;
  }

  spawn(pos, count, opts) {
    if (!pos) return;
    const o = opts || EMPTY;
    const speed = o.speed !== undefined ? o.speed : 7;
    const up = o.up !== undefined ? o.up : 6;
    const size = o.size !== undefined ? o.size : 0.2;
    const spreadZ = o.spreadZ !== undefined ? o.spreadZ : 1;
    const radius = o.radius || 0;
    const mat = o.material !== undefined ? o.material : 'metal';
    const style = typeof mat === 'number' ? null : STYLES[mat] || STYLES.metal;
    const lumpChance = style ? style.lumps : 0.3;
    const bv = o.vel;
    const bvx = bv ? bv.x || 0 : 0, bvy = bv ? bv.y || 0 : 0;
    const px = pos.x || 0, py = pos.y || 0, pz = pos.z || 0;
    let n = (+count || 0) * (0.5 + 0.5 * this.density);
    n = Math.floor(n) + (Math.random() < n - Math.floor(n) ? 1 : 0);

    for (let k = 0; k < n; k++) {
      const set = Math.random() < lumpChance ? this._lumps : this._plates;
      const i = set.alloc();
      const s = set.s;
      const b = i * D_STRIDE;
      const a = Math.random() * TAU;
      const sp = speed * (0.35 + Math.random() * 0.75);
      const rr = radius * Math.random();
      s[b] = px + Math.cos(a) * rr;
      s[b + 1] = py + Math.abs(Math.sin(a)) * rr;
      s[b + 2] = pz + (Math.random() * 2 - 1) * 0.3;
      s[b + 3] = Math.cos(a) * sp + bvx;
      s[b + 4] = Math.abs(Math.sin(a)) * sp * 0.6 + up * (0.5 + Math.random() * 0.7) + bvy;
      s[b + 5] = (Math.random() * 2 - 1) * spreadZ * 3;
      s[b + 6] = Math.random() * TAU;
      s[b + 7] = Math.random() * TAU;
      s[b + 8] = Math.random() * TAU;
      s[b + 9] = (Math.random() * 2 - 1) * 12;
      s[b + 10] = (Math.random() * 2 - 1) * 8;
      s[b + 11] = (Math.random() * 2 - 1) * 12;
      s[b + 12] = size * (0.55 + Math.random() * 0.9);
      s[b + 13] = 0;
      s[b + 14] = 2.2 + Math.random() * 1.6;
      s[b + 15] = 0.7 + Math.random() * 0.6;
      s[b + 16] = 0.7 + Math.random() * 0.6;
      s[b + 17] = set.flat ? 1 : 0.7 + Math.random() * 0.6;
      s[b + 18] = 0;
      s[b + 19] = 0;
      _col.setHex(style ? style.tints[(Math.random() * style.tints.length) | 0] : mat);
      _col.multiplyScalar(0.8 + Math.random() * 0.35);
      set.mesh.setColorAt(i, _col);
    }
  }

  // groundYAt: a function (x) -> ground y (or -Infinity over a pit), or a plain number.
  update(dt, groundYAt) {
    const fn = typeof groundYAt === 'function' ? groundYAt : null;
    const flatY = typeof groundYAt === 'number' ? groundYAt : this.floorY;
    const g = CFG.GRAVITY * 0.85;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;

    for (let si = 0; si < this._sets.length; si++) {
      const set = this._sets[si];
      const s = set.s;
      let n = set.count;
      for (let i = 0; i < n;) {
        const b = i * D_STRIDE;
        const age = s[b + 13] + dt;
        const life = s[b + 14];
        if (age >= life) {
          n--;
          if (i !== n) set.move(n, i);
          continue;
        }
        s[b + 13] = age;
        const size = s[b + 12];

        if (dt > 0 && s[b + 18] === 0) {
          s[b + 4] += g * dt;
          s[b] += s[b + 3] * dt;
          s[b + 1] += s[b + 4] * dt;
          s[b + 2] += s[b + 5] * dt;
          s[b + 6] += s[b + 9] * dt;
          s[b + 7] += s[b + 10] * dt;
          s[b + 8] += s[b + 11] * dt;
          if (s[b + 4] < 0) {
            let gy = fn ? fn(s[b]) : flatY;
            if (!(gy > -1e8)) gy = -Infinity;
            const r = size * 0.35;
            const pen = gy - (s[b + 1] - r);
            if (pen > 0.6) {
              // flew into the side of a step: bounce back off it
              s[b] -= s[b + 3] * dt;
              s[b + 3] *= -0.4;
            } else if (pen > 0) {
              const impact = -s[b + 4];
              s[b + 1] = gy + r;
              s[b + 4] = impact * 0.34;
              s[b + 3] *= 0.7;
              s[b + 5] *= 0.7;
              s[b + 9] *= 0.5;
              s[b + 10] *= 0.5;
              s[b + 11] *= 0.5;
              if (s[b + 19] === 0) {
                s[b + 19] = 1;
                if (this.onBounce) this.onBounce(s[b], gy, s[b + 2], impact, size);
              }
              if (impact < 2.2) {
                s[b + 4] = 0;
                s[b + 18] = 1;
                if (set.flat) {
                  s[b + 6] = -Math.PI / 2;
                  s[b + 8] = 0;
                  s[b + 1] = gy + size * 0.05;
                }
              }
            }
          }
        }

        const fade = Math.min(1, (life - age) / 0.35);
        const sc = size * (fade > 0 ? fade : 0);
        _p.set(s[b], s[b + 1], s[b + 2]);
        _e.set(s[b + 6], s[b + 7], s[b + 8]);
        _q.setFromEuler(_e);
        _s.set(sc * s[b + 15], sc * s[b + 16], sc * s[b + 17]);
        set.mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
        i++;
      }
      set.count = n;
      set.mesh.count = n;
      set.mesh.visible = n > 0;
      if (n > 0) {
        set.mesh.instanceMatrix.needsUpdate = true;
        set.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  clear() {
    this._lumps.clear();
    this._plates.clear();
  }

  dispose() {
    for (const set of this._sets) {
      if (set.mesh.parent) set.mesh.parent.remove(set.mesh);
      set.mesh.geometry.dispose();
      set.mesh.dispose();
    }
    this._lumpMat.dispose();
    this._plateMat.dispose();
  }
}