// HOME BY SIX — big layered explosions and impact effects.
//
// An explosion is a white flash, a point light, a growing orange dome of fire as in the painting
// (planted on the ground when there is ground under it, a ball in the air otherwise), a shock
// ring, a screen-space refraction wave, sparks, embers, rolling smoke, debris, camera shake,
// a throttled hit-stop and its sound, all scaled by size 0..3 (CFG.fx.explosion).
// It reads the other systems from `game` lazily (gfx, particles, debris, cam, clock, audio, bus,
// physics, level), so the construction order does not matter.
//
// explode() options: color (hex), dome, shake, debris, silent, plus scale (radius multiplier),
// grounded (force the planted dome on or off), material (debris style), paper (notices to drop).
// Sound: explosions play their own boom and emit 'explosion' {x, y, z, size, radius} on the bus.

import * as THREE from 'three';
import { CFG, PALETTE, BOSS_DEF } from '../data/config.js';
import { clamp, lerp, ease, Timers, TAU } from '../core/engine.js';
import { FIREBALL_SHADER, SHOCKRING_SHADER, SHOCKDOME_SHADER } from '../render/shaders.js';
import { domeShell } from '../render/geo.js';
import { MAT } from '../render/materials.js';

const EMPTY = Object.freeze({});
const FIRE_LIGHT = 0xffa040;
const MAX_FIRE = 16;
const MAX_RINGS = 12;
const MAX_DOMES = 3;
const MAX_GIBS = 48;

const _p = new THREE.Vector3();
const _gp = new THREE.Vector3();
const _gq = new THREE.Quaternion();
const _gs = new THREE.Vector3();
const _c = new THREE.Color();

export class Explosions {
  constructor(game) {
    this.game = game;
    this.timers = new Timers();
    this._scene = null;
    this._fire = [];
    this._rings = [];
    this._domes = [];
    this._gibs = [];
    this._entryOut = { radius: 1, light: 20, trauma: 0.2, hitStop: 0 };
    this._stopCool = 0;
    this._clock = 0;
    this._ensure();
  }

  // ---------------------------------------------------------------- pools
  _ensure() {
    const g = this.game;
    if (!this._scene) {
      const scene = g && g.gfx ? g.gfx.scene : null;
      if (!scene) return false;
      this._scene = scene;
      this._sphereGeo = new THREE.SphereGeometry(1, 32, 20);
      this._domeGeo = domeShell(1, 1, 32, 0);
      this._quadGeo = new THREE.PlaneGeometry(1, 1);
      this._shockGeo = new THREE.SphereGeometry(1, 48, 24);
      for (let i = 0; i < MAX_FIRE; i++) this._fire.push(this._makeFire());
      for (let i = 0; i < MAX_RINGS; i++) this._rings.push(this._makeRing());
      for (let i = 0; i < MAX_DOMES; i++) this._domes.push(this._makeDome());
    }
    if (g.debris && !g.debris.onBounce) {
      g.debris.onBounce = (x, y, z, impact, size) => {
        if (impact < 5) return;
        if (g.particles && Math.random() < 0.5) g.particles.emit('dust', _p.set(x, y + 0.1, z), { scale: 0.5 + size, spread: 0.6 });
        if (impact > 8 && Math.abs(z) < 3) this._sfx('debris', this._pan(x));
      };
    }
    return true;
  }

  _makeFire() {
    const u = FIREBALL_SHADER.uniforms();
    const mat = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: FIREBALL_SHADER.vertexShader, fragmentShader: FIREBALL_SHADER.fragmentShader,
      transparent: true, depthWrite: false
    });
    const mesh = new THREE.Mesh(this._sphereGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 5;
    this._scene.add(mesh);
    return { mesh, u, live: false, age: 0, life: 1, radius: 1, x: 0, y: 0, z: 0, rise: 0, planted: false, t0: 0 };
  }

  _makeRing() {
    const u = SHOCKRING_SHADER.uniforms();
    const mat = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: SHOCKRING_SHADER.vertexShader, fragmentShader: SHOCKRING_SHADER.fragmentShader,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(this._quadGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 6;
    this._scene.add(mesh);
    return { mesh, u, live: false, age: 0, life: 1, radius: 1 };
  }

  _makeDome() {
    const u = SHOCKDOME_SHADER.uniforms();
    const mat = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: SHOCKDOME_SHADER.vertexShader, fragmentShader: SHOCKDOME_SHADER.fragmentShader,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(this._shockGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 7;
    this._scene.add(mesh);
    return { mesh, u, live: false, age: 0, life: 1, radius: 1 };
  }

  // ---------------------------------------------------------------- helpers
  _entry(size) {
    const T = CFG.fx.explosion;
    const i0 = Math.min(T.length - 1, Math.floor(size));
    const i1 = Math.min(T.length - 1, i0 + 1);
    const f = size - i0;
    const out = this._entryOut;
    out.radius = lerp(T[i0].radius, T[i1].radius, f);
    out.light = lerp(T[i0].light, T[i1].light, f);
    out.trauma = lerp(T[i0].trauma, T[i1].trauma, f);
    out.hitStop = lerp(T[i0].hitStop, T[i1].hitStop, f);
    return out;
  }

  // The ground under (x, y), or -Infinity over a pit or before a level is loaded.
  _groundY(x, y) {
    const g = this.game;
    try {
      if (g.physics && typeof g.physics.groundYAt === 'function') {
        const gy = g.physics.groundYAt(x, y + 0.5);
        return gy > -1e8 ? gy : -Infinity;
      }
      if (g.level && typeof g.level.groundYAt === 'function') {
        const gy = g.level.groundYAt(x);
        return gy > -1e8 ? gy : -Infinity;
      }
    } catch (err) {
      /* no level yet */
    }
    return -Infinity;
  }

  _pan(x) {
    const a = this.game.audio;
    return a && typeof a.panFor === 'function' ? a.panFor(x) : 0;
  }

  _sfx(name, a, b) {
    const au = this.game.audio;
    if (au && au.sfx && typeof au.sfx[name] === 'function') au.sfx[name](a, b);
  }

  _shake(x, y, trauma) {
    const cam = this.game.cam;
    if (!cam || typeof cam.shake !== 'function' || !(trauma > 0)) return;
    let k = 1;
    try {
      if (typeof cam.visibleRect === 'function') {
        const r = cam.visibleRect();
        if (r && (x < r.x0 - 6 || x > r.x1 + 6 || y < r.y0 - 6 || y > r.y1 + 6)) k = 0.3;
      }
    } catch (err) {
      /* camera not ready */
    }
    cam.shake(trauma * k);
  }

  _hitStop(sec) {
    const c = this.game.clock;
    if (!c || !(sec > 0) || this._stopCool > 0 || c.scale < 0.6) return;
    this._stopCool = 0.3;
    c.hitStop(sec);
  }

  _fireball(x, y, z, radius, life, planted, color, delay, intensity, opacity) {
    if (!this._fire.length) return null;
    let f = null;
    let worst = -1;
    for (let i = 0; i < this._fire.length; i++) {
      const it = this._fire[i];
      if (!it.live) {
        f = it;
        break;
      }
      const k = it.age / it.life;
      if (k > worst) {
        worst = k;
        f = it;
      }
    }
    f.live = true;
    f.age = -(delay || 0);
    f.life = Math.max(0.1, life);
    f.radius = radius;
    f.x = x;
    f.y = y;
    f.z = z;
    f.planted = !!planted;
    f.rise = planted ? 0 : radius * 0.35;
    f.t0 = Math.random() * 20;
    f.mesh.geometry = planted ? this._domeGeo : this._sphereGeo;
    f.mesh.rotation.y = Math.random() * TAU;
    f.mesh.visible = false;
    const u = f.u;
    u.uSeed.value = Math.random() * 10;
    u.uGround.value = planted ? 1 : 0;
    u.uAge.value = 0;
    u.uIntensity.value = intensity || 7;
    u.uOpacity.value = opacity !== undefined ? opacity : 1;
    if (color !== null && color !== undefined) {
      u.uMid.value.setHex(color);
      u.uCool.value.setHex(color).multiplyScalar(0.45);
      u.uHot.value.setHex(color).lerp(_c.setRGB(1, 1, 1), 0.75);
    } else {
      u.uHot.value.setRGB(1.0, 0.95, 0.8);
      u.uMid.value.setRGB(1.0, 0.62, 0.12);
      u.uCool.value.setRGB(0.95, 0.28, 0.04);
    }
    return f;
  }

  _ring(x, y, z, radius, colorHex, life, flat, intensity) {
    if (!this._rings.length) return null;
    let r = null;
    let worst = -1;
    for (let i = 0; i < this._rings.length; i++) {
      const it = this._rings[i];
      if (!it.live) {
        r = it;
        break;
      }
      const k = it.age / it.life;
      if (k > worst) {
        worst = k;
        r = it;
      }
    }
    r.live = true;
    r.age = 0;
    r.life = Math.max(0.05, life);
    r.radius = radius;
    r.mesh.position.set(x, y, z);
    r.mesh.rotation.set(flat ? -Math.PI / 2 : 0, 0, 0);
    r.mesh.scale.setScalar(radius * 2);
    r.mesh.visible = true;
    r.u.uColor.value.setHex(colorHex);
    r.u.uSeed.value = Math.random() * 10;
    r.u.uProgress.value = 0;
    r.u.uIntensity.value = intensity || 3;
    return r;
  }

  _shockDome(x, y, z, radius, life, colorA, colorB, intensity) {
    if (!this._domes.length) return null;
    let d = this._domes[0];
    for (let i = 0; i < this._domes.length; i++) {
      const it = this._domes[i];
      if (!it.live) {
        d = it;
        break;
      }
      if (it.age / it.life > d.age / d.life) d = it;
    }
    d.live = true;
    d.age = 0;
    d.life = Math.max(0.1, life);
    d.radius = radius;
    d.mesh.position.set(x, y, z);
    d.mesh.scale.setScalar(0.01);
    d.mesh.visible = true;
    d.u.uColor.value.setHex(colorA);
    d.u.uColor2.value.setHex(colorB);
    d.u.uIntensity.value = intensity || 3;
    d.u.uProgress.value = 0;
    return d;
  }

  // ---------------------------------------------------------------- explosions
  // size 0..3 (fractions allowed). Returns the fireball radius in metres.
  explode(pos, size = 1, opts) {
    if (!pos) return 0;
    const o = opts || EMPTY;
    const g = this.game;
    this._ensure();
    size = clamp(+size || 0, 0, 3);
    const scale = o.scale !== undefined ? o.scale : 1;
    const E = this._entry(size);
    const radius = E.radius * scale;
    const light = E.light * scale;
    const trauma = E.trauma;
    const stop = E.hitStop;
    const x = pos.x || 0, y = pos.y || 0, z = pos.z || 0;
    const color = o.color !== undefined && o.color !== null ? o.color : null;
    const lightColor = color !== null ? color : FIRE_LIGHT;
    const gy = this._groundY(x, y);
    const grounded = o.grounded !== undefined ? !!o.grounded && gy > -1e8 : y - gy < Math.max(0.9, radius * 0.75);
    const baseY = grounded ? gy : y;
    const P = g.particles;

    // the dome of fire, in layers
    if (o.dome !== false) {
      const life = 0.5 + 0.22 * size;
      const heat = 5.5 + size * 1.2;
      this._fireball(x, baseY, z, radius, life, grounded, color, 0, heat);
      if (size >= 1.5) {
        const a = Math.random() < 0.5 ? -1 : 1;
        this._fireball(x + a * radius * 0.55, baseY, z - 0.3, radius * 0.62, life * 0.95, grounded, color, 0.07, heat);
        this._fireball(x - a * radius * 0.45, grounded ? baseY : y + radius * 0.3, z + 0.3, radius * 0.5, life * 0.9, grounded, color, 0.13, heat);
      }
      if (size >= 2.5) this._fireball(x, baseY + radius * 0.55, z - 0.2, radius * 0.7, life * 1.15, false, color, 0.1, heat);
    }
    this._ring(x, grounded ? gy + 0.06 : y, z, radius * (grounded ? 2.8 : 2.1), color !== null ? color : 0xffc070, 0.4 + 0.1 * size, grounded, 2.5 + size);

    // light
    if (g.gfx) {
      g.gfx.flashLight(_p.set(x, y + 0.3, z + 1.2), lightColor, light, 0.22 + 0.1 * size);
      if (size >= 1) g.gfx.addShock(_p.set(x, y, z), 0.35 + 0.35 * size, 16 + 5 * size);
      if (size >= 2.75 && o.shake !== false) g.gfx.setFlash(0.3, 0xfff0d0, 6);
    }

    // particles
    if (P) {
      _p.set(x, y, z);
      P.emit('glow', _p, { scale: radius * 2.2, color: lightColor });
      if (size >= 1) P.emit('flare', _p, { scale: radius * 1.5 });
      P.burst('spark', _p, 10 + 12 * size, { scale: 0.8 + 0.25 * size, spread: 0.8 + 0.3 * size, floor: gy });
      P.burst('ember', _p, 5 + 6 * size, { radius: radius * 0.5, spread: 1 + 0.4 * size });
      if (grounded) P.burst('dust', _p.set(x, gy + 0.15, z), 4 + 3 * size, { radius: radius * 0.9, scale: 1 + 0.4 * size });
      if (o.paper > 0) P.burst('paper', _p.set(x, y, z), o.paper, { radius: radius * 0.4, spread: 1.4 });
      this.timers.after(0.08, () => {
        const q = { x, y: y + radius * 0.2, z: z - 0.2 };
        P.burst('darkSmoke', q, 3 + 3 * size, { radius: radius * 0.5, scale: 0.7 + 0.5 * size });
        P.burst('smoke', q, 2 + 3 * size, { radius: radius * 0.6, scale: 0.7 + 0.4 * size });
      });
    }

    // debris
    if (o.debris !== false && size >= 0.5 && g.debris) {
      g.debris.spawn(_p.set(x, y, z), Math.round(2 + size * 4), {
        speed: 6 + size * 3, up: 6 + size * 2.5, size: (0.14 + size * 0.06) * Math.sqrt(scale),
        material: o.material !== undefined ? o.material : 'metal', spreadZ: 1, radius: radius * 0.3
      });
    }

    // feel
    if (o.shake !== false) {
      this._shake(x, y, trauma);
      if (size >= 2 && g.cam && typeof g.cam.zoomPunch === 'function') g.cam.zoomPunch(0.015 * size);
      this._hitStop(stop);
    }
    if (!o.silent) this._sfx('explode', size, this._pan(x));
    if (g.bus) g.bus.emit('explosion', { x, y, z, size, radius });
    return radius;
  }

  // The Adjustment: an expanding dome of force from Walt's lower back.
  domeBlast(pos, radius = CFG.special.radius, life = 0.9) {
    if (!pos) return;
    const g = this.game;
    this._ensure();
    const x = pos.x || 0, y = pos.y || 0, z = pos.z || 0;
    const gy0 = this._groundY(x, y);
    const gy = gy0 > -1e8 ? gy0 : y - 0.9;
    const cyan = PALETTE.specialCyan;
    this._shockDome(x, y, z, radius, life, cyan, PALETTE.boltYellow, 3.2);
    this._ring(x, gy + 0.07, z, radius * 1.05, cyan, life * 0.9, true, 4.5);
    this._ring(x, y, z, radius * 0.7, 0xfff6dc, life * 0.55, false, 3);
    if (g.gfx) {
      g.gfx.addShock(_p.set(x, y, z), 1.6, (radius / Math.max(0.2, life)) * 1.1);
      g.gfx.flashLight(_p.set(x, y + 0.4, z + 1.5), cyan, 140, 0.5);
      g.gfx.setFlash(0.45, cyan, 5);
    }
    const P = g.particles;
    if (P) {
      _p.set(x, y, z);
      P.emit('glow', _p, { scale: 5, color: cyan });
      P.emit('flare', _p, { scale: 3.5, color: 0xdffcff });
      P.emit('ring', _p, { scale: 3, color: cyan });
      P.burst('spark', _p, 70, { color: cyan, spread: 1.7, scale: 1.2, floor: gy });
      P.burst('ember', _p, 30, { color: PALETTE.boltYellow, spread: 2.2, radius: 1 });
      P.burst('dust', _p.set(x, gy + 0.15, z), 16, { radius: 2.5, scale: 1.6, spread: 2.5 });
    }
    this._shake(x, y, 0.6);
    if (g.cam && typeof g.cam.zoomPunch === 'function') g.cam.zoomPunch(0.05);
    this._sfx('specialBoom');
  }

  // A flat ring racing along the ground (the boss's stamp, heavy landings).
  shockwave(pos, radius = 6, colorHex = 0xffc060, life = 0.6) {
    if (!pos) return;
    const g = this.game;
    this._ensure();
    const x = pos.x || 0, y = pos.y || 0, z = pos.z || 0;
    this._ring(x, y + 0.06, z, radius, colorHex, life, true, 3.5);
    if (g.gfx) g.gfx.addShock(_p.set(x, y + 0.3, z), 0.6, radius / Math.max(0.1, life));
    if (g.particles) {
      g.particles.burst('dust', _p.set(x, y + 0.15, z), 8 + radius, { radius: Math.min(radius * 0.4, 3), scale: 1.3, spread: 2 });
      g.particles.burst('spark', _p.set(x, y + 0.2, z), 6, { color: colorHex, spread: 0.7, floor: y });
    }
  }

  // Explosions one after the other. points: [{x, y, z, size}] (size falls back to the argument).
  chain(points, intervalSec = 0.16, size = 2, opts) {
    if (!points) return;
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (!pt) continue;
      const px = pt.x || 0, py = pt.y || 0, pz = pt.z || 0;
      const sz = pt.size !== undefined ? pt.size : size;
      if (i === 0 && !(intervalSec > 0)) this.explode(pt, sz, opts);
      else this.timers.after(Math.max(0, i * intervalSec), () => this.explode({ x: px, y: py, z: pz }, sz, opts));
    }
  }

  // ---------------------------------------------------------------- small effects
  // The pistol: flash, light, a few sparks, an ejected casing. The sound comes from the 'shot' event.
  muzzle(pos, dirX = 1, dirY = 0, power = 1) {
    const g = this.game;
    const P = g.particles;
    if (!pos) return;
    const x = pos.x || 0, y = pos.y || 0, z = pos.z || 0;
    const l = Math.hypot(dirX, dirY) || 1;
    const dx = dirX / l, dy = dirY / l;
    if (g.gfx) g.gfx.flashLight(_p.set(x + dx * 0.3, y + dy * 0.3, z + 0.6), PALETTE.boltYellow, 9 + 5 * power, 0.07);
    if (!P) return;
    const s = 0.75 + 0.25 * power;
    P.emit('muzzle', _p.set(x + dx * 0.28 * s, y + dy * 0.28 * s, z + 0.05), { rot: Math.atan2(dy, dx), scale: s });
    P.emit('glow', _p.set(x, y, z), { scale: 0.55 * s, color: PALETTE.boltYellow, life: 0.5 });
    P.burst('spark', _p, 2, { dir: { x: dx, y: dy, z: 0 }, cone: 0.35, scale: 0.5, spread: 0.6 });
    const gy = this._groundY(x, y);
    P.emit('casing', _p.set(x - dx * 0.25, y + 0.05, z + 0.1), {
      vel: { x: -dx * 2.2 + (Math.random() - 0.5), y: 3.2 + Math.random(), z: 1 + Math.random() * 0.6 }, floor: gy + 0.03
    });
    if (Math.random() < 0.35) P.emit('smoke', _p.set(x + dx * 0.2, y + dy * 0.2, z), { scale: 0.22, life: 0.4, alpha: 0.6, spread: 0.4 });
  }

  // A shot hits something. (nx, ny) is the surface normal. kinds: metal, concrete, shield, armor.
  impact(pos, nx = 0, ny = 1, kind = 'metal') {
    const g = this.game;
    const P = g.particles;
    if (!pos) return;
    const x = pos.x || 0, y = pos.y || 0, z = pos.z || 0;
    const l = Math.hypot(nx, ny);
    const dir = { x: l > 0 ? nx / l : 0, y: l > 0 ? ny / l : 1, z: 0.15 };
    _p.set(x, y, z + 0.1);
    switch (kind) {
      case 'concrete':
        if (P) {
          P.burst('dust', _p, 3, { dir, cone: 0.8, scale: 0.6, spread: 1.2 });
          P.burst('shard', _p, 3, { dir, cone: 0.9, color: PALETTE.concrete, scale: 0.7, spread: 0.6 });
          P.burst('spark', _p, 2, { dir, cone: 0.7, scale: 0.5, spread: 0.5 });
        }
        if (Math.random() < 0.4) this._sfx('ricochet', this._pan(x));
        break;
      case 'shield':
        if (P) {
          P.emit('flare', _p, { scale: 0.6, color: 0xe8dcff });
          P.emit('ring', _p, { scale: 0.7, color: PALETTE.halcyonPurple });
          P.burst('spark', _p, 6, { dir, cone: 0.6, color: 0xe8dcff, scale: 0.7, spread: 0.8 });
        }
        if (g.gfx) g.gfx.flashLight(_p, 0xc8a8ff, 7, 0.07);
        this._sfx('shieldBlock', this._pan(x));
        break;
      case 'armor':
        if (P) {
          P.emit('glow', _p, { scale: 0.8, color: 0xffb060, life: 0.6 });
          P.burst('spark', _p, 7, { dir, cone: 0.9, scale: 0.8, spread: 0.7 });
          P.burst('shard', _p, 2, { dir, cone: 1, color: PALETTE.armorBlue, scale: 0.6, spread: 0.5 });
          P.burst('shard', _p, 1, { dir, cone: 1, color: PALETTE.armorYellow, scale: 0.6, spread: 0.5 });
        }
        if (g.gfx) g.gfx.flashLight(_p, 0xffb060, 10, 0.08);
        break;
      default:   // metal
        if (P) {
          P.emit('flare', _p, { scale: 0.42, color: PALETTE.boltYellow });
          P.emit('glow', _p, { scale: 0.5, color: PALETTE.boltYellow, life: 0.5 });
          P.burst('spark', _p, 5, { dir, cone: 0.7, scale: 0.7, spread: 0.7 });
        }
        if (g.gfx) g.gfx.flashLight(_p, PALETTE.boltYellow, 6, 0.06);
    }
  }

  // A puff of dust at Walt's feet (landings, slides, skids).
  dust(pos, dirX = 0, amount = 1) {
    const P = this.game.particles;
    if (!P || !pos) return;
    _p.set(pos.x || 0, (pos.y || 0) + 0.1, pos.z || 0);
    const o = dirX ? { dir: { x: dirX, y: 0.35, z: 0 }, cone: 0.6, scale: 0.7 + 0.2 * amount } : { scale: 0.7 + 0.2 * amount, spread: 1.4 };
    P.burst('dust', _p, 2 + 3 * amount, o);
  }

  // Throws a model's pieces apart. Entries may be a BufferGeometry, a Mesh (its world transform
  // is the starting pose) or {geometry, material, offset, scale, quaternion} relative to pos.
  // `material` is used for entries that bring none.
  breakApart(pos, gibs, material, force = 9) {
    if (!pos || !gibs || !gibs.length || !this._ensure()) return;
    const cx = pos.x || 0, cy = pos.y || 0, cz = pos.z || 0;
    for (let i = 0; i < gibs.length; i++) {
      const e = gibs[i];
      if (!e) continue;
      let geo = null;
      let mat = null;
      let x = cx, y = cy, z = cz;
      _gs.set(1, 1, 1);
      _gq.identity();
      if (e.isBufferGeometry) {
        geo = e;
      } else if (e.isMesh) {
        geo = e.geometry;
        mat = e.material;
        e.updateWorldMatrix(true, false);
        e.matrixWorld.decompose(_gp, _gq, _gs);
        x = _gp.x;
        y = _gp.y;
        z = _gp.z;
      } else if (e.geometry) {
        geo = e.geometry;
        mat = e.material || null;
        const off = e.offset;
        if (Array.isArray(off)) {
          x += off[0] || 0;
          y += off[1] || 0;
          z += off[2] || 0;
        } else if (off) {
          x += off.x || 0;
          y += off.y || 0;
          z += off.z || 0;
        }
        if (typeof e.scale === 'number') _gs.setScalar(e.scale);
        else if (Array.isArray(e.scale)) _gs.set(e.scale[0] || 1, e.scale[1] || 1, e.scale[2] || 1);
        else if (e.scale && e.scale.isVector3) _gs.copy(e.scale);
        if (e.quaternion && e.quaternion.isQuaternion) _gq.copy(e.quaternion);
      }
      if (!geo) continue;

      const gb = this._gibSlot();
      gb.mesh.geometry = geo;
      gb.mesh.material = mat || material || MAT.enemyPlain || gb.fallback;
      gb.mesh.position.set(x, y, z);
      gb.mesh.quaternion.copy(_gq);
      gb.mesh.scale.copy(_gs);
      gb.mesh.visible = true;
      gb.sx = _gs.x;
      gb.sy = _gs.y;
      gb.sz = _gs.z;
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      gb.r = (geo.boundingSphere ? geo.boundingSphere.radius : 0.3) * Math.max(_gs.x, _gs.y, _gs.z) * 0.5;

      let dx = x - cx, dy = y - cy;
      const dl = Math.hypot(dx, dy);
      if (dl < 0.05) {
        const a = Math.random() * TAU;
        dx = Math.cos(a);
        dy = Math.sin(a);
      } else {
        dx /= dl;
        dy /= dl;
      }
      const sp = force * (0.55 + Math.random() * 0.7);
      gb.vx = dx * sp + (Math.random() - 0.5) * force * 0.5;
      gb.vy = dy * sp * 0.6 + force * (0.5 + Math.random() * 0.5);
      gb.vz = (Math.random() - 0.5) * force * 0.5;
      gb.wx = (Math.random() * 2 - 1) * 9;
      gb.wy = (Math.random() * 2 - 1) * 6;
      gb.wz = (Math.random() * 2 - 1) * 9;
      gb.age = 0;
      gb.life = 1.5 + Math.random();
      gb.trail = 0.55;
      gb.rest = false;
      gb.live = true;
    }
    if (this.game.particles) this.game.particles.burst('spark', _p.set(cx, cy, cz), 8, { spread: 0.8 });
  }

  _gibSlot() {
    let oldest = null;
    for (let i = 0; i < this._gibs.length; i++) {
      const gb = this._gibs[i];
      if (!gb.live) return gb;
      if (!oldest || gb.age / gb.life > oldest.age / oldest.life) oldest = gb;
    }
    if (this._gibs.length >= MAX_GIBS) return oldest;
    const fallback = new THREE.MeshStandardMaterial({ color: 0xd8d4e4, roughness: 0.5, metalness: 0.4 });
    const mesh = new THREE.Mesh(this._sphereGeo, fallback);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.visible = false;
    this._scene.add(mesh);
    const gb = { mesh, fallback, live: false, age: 0, life: 1, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, sx: 1, sy: 1, sz: 1, r: 0.2, trail: 0, rest: false };
    this._gibs.push(gb);
    return gb;
  }

  // ---------------------------------------------------------------- the big ones
  // The death of The Closer: a rising run of blasts up the tower, then one colossal dome.
  // pos is the foot of the thing; radius is the size of the final dome's reach.
  colossal(pos, durSec, radius) {
    if (!pos) return;
    this._ensure();
    const D = BOSS_DEF.death;
    const dur = durSec > 0 ? durSec : D.duration;
    const R = radius > 0 ? radius : D.radius;
    const x = pos.x || 0, y = pos.y || 0, z = pos.z || 0;
    const gy0 = this._groundY(x, y + 1);
    const gy = gy0 > -1e8 ? gy0 : y;
    const n = D.blasts;
    const tFinal = dur * 0.66;

    for (let i = 0; i < n; i++) {
      const big = i % 3 === 2;
      this.timers.after(tFinal * Math.pow(i / n, 0.8), () => {
        const a = Math.random() * TAU;
        const d = Math.sqrt(Math.random());
        this.explode(
          { x: x + Math.cos(a) * d * R * 0.3, y: gy + (0.08 + Math.random() * 0.75) * R * 0.85, z: z + 1 + Math.random() * 1.5 },
          big ? 3 : 2,
          { material: 'boss', scale: 0.8 + Math.random() * 0.5, grounded: false, paper: 3 }
        );
      });
    }
    this.timers.after(tFinal, () => this._finale(x, gy, z, R));
    const rest = Math.max(0.4, dur - tFinal);
    for (let i = 0; i < 6; i++) {
      this.timers.after(tFinal + 0.25 + (i * rest * 0.9) / 6, () => {
        const ax = x + (Math.random() * 2 - 1) * R * 0.5;
        this.explode({ x: ax, y: gy + 0.5 + Math.random() * R * 0.3, z: z + Math.random() * 2 }, 2, { silent: i % 2 === 1, shake: false, material: 'boss' });
        const P = this.game.particles;
        if (P) P.burst('darkSmoke', { x: ax, y: gy + 1, z: z - 0.5 }, 6, { radius: 2, scale: 2.2, life: 1.4 });
      });
    }
  }

  _finale(x, gy, z, R) {
    const g = this.game;
    const c = { x, y: gy + R * 0.3, z };
    if (g.gfx) {
      g.gfx.setFlash(1.0, 0xfff2dc, 2.4);
      g.gfx.flashLight({ x, y: gy + R * 0.3, z: z + 3 }, 0xffb060, 420, 0.9);
      g.gfx.addShock(c, 2.2, 30);
      this.timers.after(0.12, () => g.gfx.addShock(c, 1.4, 20));
    }
    // the dome of the painting, colossal
    this._fireball(x, gy, z, R * 0.8, 1.7, true, null, 0, 9);
    this._fireball(x - R * 0.42, gy, z + 0.5, R * 0.5, 1.5, true, null, 0.08, 8);
    this._fireball(x + R * 0.45, gy, z - 0.5, R * 0.55, 1.6, true, null, 0.14, 8);
    this._fireball(x, gy + R * 0.55, z, R * 0.6, 1.9, false, null, 0.1, 8);
    this._fireball(x + R * 0.1, gy + R * 0.95, z, R * 0.42, 2.1, false, null, 0.25, 7);
    this._ring(x, gy + 0.08, z, R * 2.4, 0xffc070, 1.0, true, 5);
    this._ring(x, gy + R * 0.4, z, R * 1.7, 0xfff0c0, 0.7, false, 4);
    this._shockDome(x, gy, z, R * 1.5, 1.0, PALETTE.fireOrange, PALETTE.fireYellow, 2.2);

    const P = g.particles;
    if (P) {
      const q = { x, y: gy + R * 0.35, z: z + 1 };
      P.emit('glow', q, { scale: R * 2.2 });
      P.emit('flare', q, { scale: R * 1.6 });
      P.burst('spark', q, 140, { radius: R * 0.3, spread: 2.2, scale: 1.6, floor: gy });
      P.burst('ember', q, 90, { radius: R * 0.5, spread: 2.6, scale: 1.5, life: 1.4 });
      P.burst('shard', q, 40, { radius: R * 0.3, spread: 1.8, scale: 1.8, color: PALETTE.halcyonWhite, floor: gy });
      P.burst('paper', { x, y: gy + R * 0.7, z: z + 1.5 }, 50, { radius: R * 0.5, spread: 2.2, scale: 1.2 });
      this.timers.after(0.15, () => {
        P.burst('darkSmoke', { x, y: gy + R * 0.3, z: z - 0.5 }, 26, { radius: R * 0.5, scale: 3, life: 1.5 });
        P.burst('smoke', { x, y: gy + R * 0.5, z }, 16, { radius: R * 0.5, scale: 2.6, life: 1.4 });
      });
    }
    if (g.debris) g.debris.spawn({ x, y: gy + R * 0.3, z: z + 1 }, 70, { speed: 16, up: 14, size: 0.45, material: 'boss', spreadZ: 1.5, radius: R * 0.25 });

    this._shake(x, gy, 1);
    if (g.cam && typeof g.cam.zoomPunch === 'function') g.cam.zoomPunch(0.1);
    if (g.clock) g.clock.hitStop(0.12);
    this._stopCool = 0.5;
    this._sfx('megaBoom');
    if (g.bus) g.bus.emit('explosion', { x, y: gy + R * 0.3, z, size: 4, radius: R });
  }

  // A blast somewhere in the scenery behind the lane: all show, no gameplay.
  backgroundBlast(x, y, z, scale = 1) {
    this._ensure();
    const g = this.game;
    const r = 2.6 * scale;
    const depth = clamp(-z / 400, 0, 1);
    const opacity = 1 - depth * 0.5;
    this._fireball(x, y, z, r, 0.9 + 0.2 * scale, true, null, 0, 7, opacity);
    this._fireball(x + r * 0.5, y, z - 0.5, r * 0.6, 0.85 + 0.2 * scale, true, null, 0.09, 6.5, opacity);
    if (scale >= 1.5) this._fireball(x - r * 0.3, y + r * 0.5, z, r * 0.6, 1.1, false, null, 0.14, 6.5, opacity);
    if (g.gfx) g.gfx.flashLight(_p.set(x, y + r * 0.5, z + 2), FIRE_LIGHT, 40 * scale, 0.45);
    const P = g.particles;
    if (P) {
      const a = opacity;
      P.emit('glow', _p.set(x, y + r * 0.4, z), { scale: r * 2.4, alpha: a });
      P.burst('ember', _p, 10 * scale, { radius: r * 0.5, scale: 1 + scale, spread: 1.6, alpha: a });
      P.burst('spark', _p, 8 * scale, { scale: 1 + scale * 0.6, spread: 1.2, alpha: a });
      this.timers.after(0.15, () => {
        P.burst('darkSmoke', { x, y: y + r * 0.5, z: z - 0.3 }, 5 + 3 * scale, { radius: r * 0.5, scale: 1.4 * scale + 0.6, life: 1.5, alpha: a });
      });
      this.timers.after(0.5, () => {
        P.burst('darkSmoke', { x, y: y + r * 1.2, z: z - 0.3 }, 4 + 2 * scale, { radius: r * 0.4, scale: 1.6 * scale + 0.6, life: 1.6, alpha: a });
      });
    }
    if (z > -30) this._shake(x, y, 0.05 * scale);
    this._sfx('distantBoom', this._pan(x));
  }

  // ---------------------------------------------------------------- frame
  // dt: scaled game seconds this frame (0 during hit-stop and pause). realDt: real seconds.
  update(dt, realDt) {
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    if (!(realDt >= 0)) realDt = dt;
    if (this._stopCool > 0) this._stopCool -= realDt;
    this._clock += dt;
    this.timers.update(dt);
    const P = this.game.particles;

    for (let i = 0; i < this._fire.length; i++) {
      const f = this._fire[i];
      if (!f.live) continue;
      f.age += dt;
      if (f.age < 0) continue;
      const k = f.age / f.life;
      if (k >= 1) {
        f.live = false;
        f.mesh.visible = false;
        continue;
      }
      const grow = 0.28 + 0.72 * ease.outExpo(Math.min(1, k * 2.4)) + 0.16 * k;
      const s = f.radius * grow;
      f.mesh.scale.set(s, s * (f.planted ? 0.92 + 0.2 * k : 1), s);
      f.mesh.position.set(f.x, f.y + f.rise * k, f.z);
      f.u.uAge.value = k;
      f.u.uTime.value = f.t0 + f.age;
      f.mesh.visible = true;
    }

    for (let i = 0; i < this._rings.length; i++) {
      const r = this._rings[i];
      if (!r.live) continue;
      r.age += dt;
      const k = r.age / r.life;
      if (k >= 1) {
        r.live = false;
        r.mesh.visible = false;
        continue;
      }
      r.u.uProgress.value = 1 - (1 - k) * (1 - k);
      r.u.uTime.value = this._clock;
    }

    for (let i = 0; i < this._domes.length; i++) {
      const d = this._domes[i];
      if (!d.live) continue;
      d.age += dt;
      const k = d.age / d.life;
      if (k >= 1) {
        d.live = false;
        d.mesh.visible = false;
        continue;
      }
      d.mesh.scale.setScalar(Math.max(0.01, d.radius * ease.outCubic(k)));
      d.u.uProgress.value = k;
      d.u.uTime.value = this._clock;
    }

    if (dt > 0) {
      const grav = CFG.GRAVITY * 0.85;
      for (let i = 0; i < this._gibs.length; i++) {
        const gb = this._gibs[i];
        if (!gb.live) continue;
        gb.age += dt;
        if (gb.age >= gb.life) {
          gb.live = false;
          gb.mesh.visible = false;
          continue;
        }
        const m = gb.mesh;
        if (!gb.rest) {
          gb.vy += grav * dt;
          m.position.x += gb.vx * dt;
          m.position.y += gb.vy * dt;
          m.position.z += gb.vz * dt;
          m.rotation.x += gb.wx * dt;
          m.rotation.y += gb.wy * dt;
          m.rotation.z += gb.wz * dt;
          if (gb.vy < 0) {
            const gy = this._groundY(m.position.x, m.position.y + 0.6);
            if (m.position.y - gb.r < gy) {
              const impact = -gb.vy;
              m.position.y = gy + gb.r;
              gb.vy = impact * 0.36;
              gb.vx *= 0.7;
              gb.vz *= 0.7;
              gb.wx *= 0.5;
              gb.wy *= 0.5;
              gb.wz *= 0.5;
              if (P && impact > 5) P.burst('spark', m.position, 3, { spread: 0.5, scale: 0.6, floor: gy });
              if (impact < 2.2) {
                gb.vy = 0;
                gb.rest = true;
              }
            }
          }
          if (gb.trail > 0 && P) {
            gb.trail -= dt;
            P.stream('darkSmoke', m.position, 12, dt, { scale: 0.3, life: 0.4, spread: 0.3 });
            P.stream('ember', m.position, 8, dt, { spread: 0.4 });
          }
        }
        const fade = Math.min(1, (gb.life - gb.age) / 0.3);
        m.scale.set(gb.sx * fade, gb.sy * fade, gb.sz * fade);
      }
    }
  }

  clear() {
    this.timers.clear();
    this._stopCool = 0;
    for (let i = 0; i < this._fire.length; i++) {
      this._fire[i].live = false;
      this._fire[i].mesh.visible = false;
    }
    for (let i = 0; i < this._rings.length; i++) {
      this._rings[i].live = false;
      this._rings[i].mesh.visible = false;
    }
    for (let i = 0; i < this._domes.length; i++) {
      this._domes[i].live = false;
      this._domes[i].mesh.visible = false;
    }
    for (let i = 0; i < this._gibs.length; i++) {
      this._gibs[i].live = false;
      this._gibs[i].mesh.visible = false;
    }
  }

  dispose() {
    this.clear();
    const drop = (list) => {
      for (let i = 0; i < list.length; i++) {
        const m = list[i].mesh;
        if (m.parent) m.parent.remove(m);
        if (list[i].u) m.material.dispose();
        if (list[i].fallback) list[i].fallback.dispose();
      }
      list.length = 0;
    };
    drop(this._fire);
    drop(this._rings);
    drop(this._domes);
    drop(this._gibs);
    if (this._scene) {
      this._sphereGeo.dispose();
      this._domeGeo.dispose();
      this._quadGeo.dispose();
      this._shockGeo.dispose();
      this._scene = null;
    }
  }
}