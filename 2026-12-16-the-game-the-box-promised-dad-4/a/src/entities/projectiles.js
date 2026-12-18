// HOME BY SIX — pooled projectiles: Walt's bolts and everything Halcyon throws at him.
//
// Contract:
//   * firePlayer(x, y, dirX, dirY, {spread, power, z}) fires one bolt, or the three-way wide
//     pattern with spread: true, and emits 'shot' {x, y, owner: 'player', kind: 'bolt', power}.
//   * fireEnemy(kind, x, y, vx, vy, {homing, gravity, dmg, life, r}) returns the shot. Kinds: dart,
//     slug, bomb, missile, burst, pen, fineprint (PROJECTILE_KINDS has their numbers). gravity is
//     a downward acceleration in m/s2 (true = the kind's own; bombs fall at
//     PROJECTILE_KINDS.bomb.gravity), homing a turn rate in rad/s (true = the kind's own).
//     Emits 'shot' {x, y, owner: 'enemy', kind}.
//   * Hits: enemies through enemies.hitTest / enemies.damage, the boss through boss.hitTest /
//     boss.damage, level.destructibles through level.damageDestructible, Walt through
//     player.damage (a false return lets the shot fly on). Bolts also shoot down bombs and
//     missiles. Every hit of a bolt emits 'enemyHit' {x, y, result, heavy, target}, target being
//     'enemy' | 'boss' | 'prop' | 'shot'; the impact effect is played here.
//   * A shot that passes close to Walt without hitting him emits 'nearMiss' {x, y, kind} once.
//   * enemyShots and playerShots hold the live shots ({x, y, vx, vy, r, alive, kind}).
//   * frame(dt) wants the SCALED frame time: shots are drawn between fixed steps.

import * as THREE from 'three';
import { CFG, PALETTE } from '../data/config.js';
import { clamp, clamp01, wrapAngle, TAU } from '../core/engine.js';
import { BEAM_SHADER } from '../render/shaders.js';
import { MAT } from '../render/materials.js';
import { lathe, ellipsoid, torusArc, armorPlate, mergeGeos } from '../render/geo.js';
import { circleBox } from '../systems/physics.js';

const W = CFG.weapon || {};
function pick(o, names, dflt) {
  for (let i = 0; i < names.length; i++) {
    const v = o[names[i]];
    if (typeof v === 'number' && isFinite(v)) return v;
  }
  return dflt;
}

const BOLT_SPEED = pick(W, ['boltSpeed', 'speed', 'shotSpeed', 'projectileSpeed'], 36);
const BOLT_DMG = pick(W, ['damage', 'dmg', 'boltDamage'], 1);
const BOLT_LIFE = pick(W, ['boltLife', 'life', 'lifetime'], 0) || pick(W, ['range'], 29) / BOLT_SPEED;
let SPREAD = pick(W, ['spreadAngle', 'wideAngle', 'spread'], 0.2);
if (SPREAD > 1.2) SPREAD *= Math.PI / 180;

const KIND = {
  bolt: { beam: true, r: pick(W, ['boltRadius', 'radius'], 0.16), len: 1.5, wid: 0.34, color: PALETTE.boltYellow },
  dart: { model: 'dart', r: 0.2, dmg: 1, life: 4.5 },
  slug: { beam: true, r: 0.2, dmg: 1, life: 3, len: 0.95, wid: 0.5, color: PALETTE.halcyonRed },
  bomb: { model: 'bomb', r: 0.26, dmg: 1, life: 4, gravity: 26, blast: 1.5, size: 0.8, shootable: true },
  missile: { model: 'missile', r: 0.24, dmg: 1, life: 5, homing: 2.4, homingTime: 2.6, blast: 1.3, size: 1, shootable: true },
  burst: { beam: true, r: 0.14, dmg: 1, life: 2.5, len: 0.8, wid: 0.3, color: 0xff8a3a },
  pen: { beam: true, r: 0.22, dmg: 1, life: 3, len: 2.0, wid: 0.5, color: 0x4a6bff },
  fineprint: { beam: true, r: 0.12, dmg: 1, life: 4.5, len: 0.55, wid: 0.22, color: 0xe2d4ff }
};

export const PROJECTILE_KINDS = KIND;

const MAX_BEAMS = 256;
const MAX_MODELS = 64;
const NEAR = 0.85;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _AZ = new THREE.Vector3(0, 0, 1);
const _AX = new THREE.Vector3(1, 0, 0);

// A folded FINAL NOTICE, nose along +X.
function dartGeo() {
  const L = 0.5, Wd = 0.2, K = 0.13, T = -L * 0.6;
  const nose = [L, 0, 0], tl = [T, 0.04, Wd], tr = [T, 0.04, -Wd], tc = [T, 0, 0], kb = [T + 0.05, -K, 0];
  const pos = [].concat(nose, tc, tl, nose, tr, tc, nose, kb, tc);
  const uv = [0.5, 1, 0.5, 0, 0, 0, 0.5, 1, 1, 0, 0.5, 0, 0.5, 1, 0.4, 0.3, 0.5, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function bombGeos() {
  const body = lathe([[0, -0.2], [0.12, -0.18], [0.2, -0.05], [0.2, 0.05], [0.13, 0.17], [0.07, 0.2], [0.07, 0.26], [0, 0.26]], 16);
  const band = torusArc(0.205, 0.025, TAU, 16, 6);
  band.rotateX(Math.PI / 2);
  const fuse = ellipsoid(0.05, 0.05, 0.05, 8);
  fuse.translate(0, 0.29, 0);
  return [body, mergeGeos([band, fuse])];
}

function missileGeos() {
  const body = lathe([[0, 0.27], [0.085, 0.12], [0.085, -0.22], [0.06, -0.26], [0, -0.26]], 14);
  body.rotateZ(-Math.PI / 2);
  const nose = lathe([[0, 0.38], [0.05, 0.3], [0.07, 0.24], [0, 0.24]], 14);
  nose.rotateZ(-Math.PI / 2);
  const red = [nose];
  for (let k = 0; k < 3; k++) {
    const fin = armorPlate(0.16, 0.13, 0.014, 0, 0, 0.004);
    fin.translate(-0.2, 0.12, 0);
    fin.rotateX((k / 3) * TAU);
    red.push(fin);
  }
  return [body, mergeGeos(red)];
}

export class Projectiles {
  constructor(game) {
    this.game = game;
    this.playerShots = [];
    this.enemyShots = [];
    this._free = [];
    this._acc = 0;
    this._time = 0;
    this._ready = false;
    this._rect = { x0: -1e9, x1: 1e9, y0: -1e9, y1: 1e9 };
    this._ensure();
  }

  _ensure() {
    if (this._ready) return true;
    const scene = this.game.gfx && this.game.gfx.scene;
    if (!scene) return false;
    this._ready = true;
    const u = BEAM_SHADER.uniforms();
    u.uColor.value.setRGB(1, 1, 1);
    u.uCore.value.setRGB(1, 0.98, 0.9);
    u.uIntensity.value = 4.5;
    u.uFlicker.value = 0.25;
    u.uTaper.value = 0.5;
    this._beamU = u;
    const mat = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: BEAM_SHADER.vertexShader, fragmentShader: BEAM_SHADER.fragmentShader,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
    const mk = (geo, material, max, cast) => {
      const im = new THREE.InstancedMesh(geo, material, max);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = !!cast;
      im.receiveShadow = false;
      im.count = 0;
      im.visible = false;
      scene.add(im);
      return im;
    };
    this._beams = mk(new THREE.PlaneGeometry(1, 1), mat, MAX_BEAMS, false);
    this._beams.setColorAt(0, _c.setRGB(1, 1, 1));
    this._beams.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this._beams.renderOrder = 8;
    const bomb = bombGeos(), missile = missileGeos();
    this._models = {
      dart: [mk(dartGeo(), MAT.paper, MAX_MODELS, false)],
      bomb: [mk(bomb[0], MAT.enemyDark, MAX_MODELS, true), mk(bomb[1], MAT.glowRed, MAX_MODELS, false)],
      missile: [mk(missile[0], MAT.enemyPlain, MAX_MODELS, true), mk(missile[1], MAT.enemyRed, MAX_MODELS, false)]
    };
    this._counts = { dart: 0, bomb: 0, missile: 0 };
    return true;
  }

  _sfx(name, a) {
    const au = this.game.audio;
    if (au && au.sfx && typeof au.sfx[name] === 'function') au.sfx[name](a);
  }

  _make(kind, owner, x, y, vx, vy) {
    const def = KIND[kind] || KIND.slug;
    const s = this._free.pop() || {};
    s.alive = true;
    s.owner = owner;
    s.kind = kind;
    s.def = def;
    s.x = s.px = x;
    s.y = s.py = y;
    s.z = 0;
    s.vx = vx;
    s.vy = vy;
    s.speed = Math.hypot(vx, vy);
    s.r = def.r;
    s.dmg = def.dmg || 1;
    s.life = def.life || 3;
    s.age = 0;
    s.dist = 0;
    s.gravity = 0;
    s.homing = 0;
    s.homingTime = def.homingTime || 0;
    s.near = 0;
    s.scale = 1;
    s.spin = Math.random() < 0.5 ? -1 : 1;
    return s;
  }

  // ---------------------------------------------------------------- firing
  firePlayer(x, y, dirX, dirY, opts) {
    const o = opts || {};
    const l = Math.hypot(dirX, dirY) || 1;
    const base = Math.atan2(dirY / l, dirX / l);
    const power = o.power > 0 ? o.power : 1;
    const n = o.spread ? 3 : 1;
    for (let i = 0; i < n; i++) {
      if (this.playerShots.length >= 72) break;
      const a = base + (n === 3 ? (i - 1) * SPREAD : 0);
      const s = this._make('bolt', 0, x, y, Math.cos(a) * BOLT_SPEED, Math.sin(a) * BOLT_SPEED);
      s.dmg = BOLT_DMG * power;
      s.life = BOLT_LIFE;
      s.z = typeof o.z === 'number' ? o.z : 0.15;
      s.scale = 0.9 + 0.1 * power;
      this.playerShots.push(s);
    }
    if (this.game.bus) this.game.bus.emit('shot', { x, y, owner: 'player', kind: 'bolt', power });
  }

  fireEnemy(kind, x, y, vx, vy, opts) {
    const o = opts || {};
    if (this.enemyShots.length >= 170) return null;
    const s = this._make(KIND[kind] ? kind : 'slug', 1, x, y, vx, vy);
    const def = s.def;
    if (o.dmg > 0) s.dmg = o.dmg;
    if (o.life > 0) s.life = o.life;
    if (o.r > 0) s.r = o.r;
    const gr = o.gravity !== undefined ? o.gravity : def.gravity;
    s.gravity = gr === true ? def.gravity || 26 : gr > 0 ? gr : 0;
    const hm = o.homing !== undefined ? o.homing : def.homing;
    s.homing = hm === true ? def.homing || 2.4 : hm > 0 ? hm : 0;
    if (s.homing > 0 && !(s.homingTime > 0)) s.homingTime = 2.6;
    this.enemyShots.push(s);
    if (this.game.bus) this.game.bus.emit('shot', { x, y, owner: 'enemy', kind: s.kind });
    return s;
  }

  // ---------------------------------------------------------------- effects
  _fizzle(s) {
    s.alive = false;
    const P = this.game.particles;
    if (P && s.def.beam) P.emit('glow', _p.set(s.x, s.y, s.z), { scale: 0.4, color: s.def.color, life: 0.5 });
  }

  // A bomb or missile goes off. direct: it already hit Walt, so the blast does not hurt him again.
  _burst(s, x, y, direct) {
    s.alive = false;
    const g = this.game, def = s.def;
    if (g.fx && typeof g.fx.explode === 'function') g.fx.explode({ x, y, z: 0 }, def.size || 0.8, { material: 'hull' });
    if (g.level && typeof g.level.damageRadius === 'function') g.level.damageRadius(x, y, def.blast * 0.8, 1);
    const pl = g.player;
    if (!direct && pl && pl.alive !== false && !pl.cinematic && pl.body) {
      const b = pl.body;
      if (circleBox(x, y, def.blast, b)) pl.damage(s.dmg, x);
    }
  }

  _enemyImpact(s, x, y, nx, ny) {
    const g = this.game;
    if (s.def.blast) {
      this._burst(s, x, y, false);
      return;
    }
    s.alive = false;
    if (s.kind === 'dart') {
      if (g.particles) {
        g.particles.burst('paper', _p.set(x, y, 0.1), 2, { spread: 0.8 });
        g.particles.burst('dust', _p, 2, { scale: 0.5 });
      }
    } else if (g.fx && typeof g.fx.impact === 'function') {
      g.fx.impact({ x, y, z: 0 }, nx, ny, 'metal');
    }
  }

  clearEnemyShots(withFx) {
    const P = this.game.particles;
    for (let i = 0; i < this.enemyShots.length; i++) {
      const s = this.enemyShots[i];
      if (!s.alive) continue;
      s.alive = false;
      if (withFx && P) {
        _p.set(s.x, s.y, 0.1);
        if (s.kind === 'dart' || s.kind === 'fineprint') P.burst('paper', _p, 2, { spread: 1.2 });
        P.burst('spark', _p, 4, { color: PALETTE.specialCyan, spread: 0.7 });
        P.emit('glow', _p, { scale: 0.7, color: PALETTE.specialCyan });
      }
    }
    this._compact(this.enemyShots);
  }

  clear() {
    for (const list of [this.playerShots, this.enemyShots]) {
      for (let i = 0; i < list.length; i++) list[i].alive = false;
      this._compact(list);
    }
  }

  _compact(list) {
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.alive) list[n++] = s;
      else this._free.push(s);
    }
    list.length = n;
  }

  // ---------------------------------------------------------------- fixed step
  fixedUpdate(dt) {
    if (!(dt > 0)) return;
    this._acc = 0;
    const g = this.game;
    const pl = g.player;
    const body = pl && pl.body ? pl.body : null;
    const R = this._rect;
    let r = null;
    try {
      r = g.cam && typeof g.cam.visibleRect === 'function' ? g.cam.visibleRect() : null;
    } catch (err) {
      r = null;
    }
    if (r && r.x1 > r.x0 && r.y1 > r.y0) {
      R.x0 = r.x0;
      R.x1 = r.x1;
      R.y0 = r.y0;
      R.y1 = r.y1;
    } else if (body) {
      R.x0 = body.x - 22;
      R.x1 = body.x + 22;
      R.y0 = body.y - 14;
      R.y1 = body.y + 16;
    }

    let n = this.playerShots.length;
    for (let i = 0; i < n; i++) {
      const s = this.playerShots[i];
      if (s.alive) this._stepBolt(s, dt, R);
    }
    const canHit = !!body && pl.alive !== false && !pl.cinematic;
    n = this.enemyShots.length;
    for (let i = 0; i < n; i++) {
      const s = this.enemyShots[i];
      if (s.alive) this._stepEnemy(s, dt, R, pl, body, canHit);
    }
    this._compact(this.playerShots);
    this._compact(this.enemyShots);
  }

  _stepBolt(s, dt, R) {
    s.px = s.x;
    s.py = s.y;
    s.age += dt;
    if (s.age >= s.life) {
      this._fizzle(s);
      return;
    }
    const g = this.game, ph = g.physics;
    const step = s.speed * dt;
    const ux = s.vx / s.speed, uy = s.vy / s.speed;
    let travel = step, wall = false, wx = 0, wy = 0, wnx = 0, wny = 0;
    if (ph) {
      const ray = ph.raycast(s.x, s.y, ux, uy, step);
      if (ray.hit) {
        wall = true;
        travel = ray.dist;
        wx = ray.x;
        wy = ray.y;
        wnx = ray.nx;
        wny = ray.ny;
      }
    }
    for (let k = 1; k <= 2; k++) {
      const t = travel * k * 0.5;
      if (this._hitTargets(s, s.x + ux * t, s.y + uy * t, ux, uy)) return;
    }
    if (wall) {
      s.alive = false;
      if (g.fx && typeof g.fx.impact === 'function') g.fx.impact({ x: wx, y: wy, z: s.z }, wnx, wny, 'concrete');
      return;
    }
    s.x += ux * step;
    s.y += uy * step;
    s.dist += step;
    if (s.x < R.x0 - 3 || s.x > R.x1 + 3 || s.y < R.y0 - 3 || s.y > R.y1 + 3) s.alive = false;
  }

  // Returns true when the bolt was spent at (x, y).
  _hitTargets(s, x, y, ux, uy) {
    const g = this.game;
    const fx = g.fx && typeof g.fx.impact === 'function' ? g.fx : null;
    const report = (result, target, heavy) => {
      s.alive = false;
      if (fx) fx.impact({ x, y, z: s.z }, -ux, -uy, result === 'blocked' ? 'shield' : 'metal');
      if (g.bus) g.bus.emit('enemyHit', { x, y, result: result === 'blocked' ? 'blocked' : 'hit', killed: result === 'killed', heavy: !!heavy, target });
      return true;
    };

    const en = g.enemies;
    if (en) {
      let e = null;
      if (typeof en.hitTest === 'function') e = en.hitTest(x, y, s.r);
      else if (en.list) {
        for (let i = 0; i < en.list.length; i++) {
          const c = en.list[i];
          if (c.alive && circleBox(x, y, s.r, c)) {
            e = c;
            break;
          }
        }
      }
      if (e && typeof en.damage === 'function') return report(en.damage(e, s.dmg, x, y, ux) || 'hit', 'enemy', false);
    }

    const boss = g.boss;
    if (boss && boss.active && !boss.dead && typeof boss.hitTest === 'function') {
      const part = boss.hitTest(x, y, s.r);
      if (part !== null && part !== undefined && part !== false) {
        return report((typeof boss.damage === 'function' && boss.damage(part, s.dmg, x, y)) || 'hit', 'boss', true);
      }
    }

    const lv = g.level;
    if (lv && lv.destructibles && typeof lv.damageDestructible === 'function') {
      const list = lv.destructibles;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!d.alive || !circleBox(x, y, s.r, d)) continue;
        const res = lv.damageDestructible(d, s.dmg);
        return report(res || 'hit', 'prop', d.type === 'tank');
      }
    }

    const shots = this.enemyShots;
    for (let i = 0; i < shots.length; i++) {
      const t = shots[i];
      if (!t.alive || !t.def.shootable) continue;
      const dx = t.x - x, dy = t.y - y, rr = t.r + s.r + 0.12;
      if (dx * dx + dy * dy > rr * rr) continue;
      t.alive = false;
      if (g.fx && typeof g.fx.explode === 'function') g.fx.explode({ x: t.x, y: t.y, z: 0 }, 0.6, { material: 'hull', shake: false });
      s.alive = false;
      if (g.bus) g.bus.emit('enemyHit', { x, y, result: 'hit', killed: true, heavy: false, target: 'shot' });
      return true;
    }
    return false;
  }

  _stepEnemy(s, dt, R, pl, body, canHit) {
    s.px = s.x;
    s.py = s.y;
    s.age += dt;
    if (s.age >= s.life) {
      if (s.def.blast) this._burst(s, s.x, s.y, false);
      else this._fizzle(s);
      return;
    }
    if (s.gravity) s.vy -= s.gravity * dt;
    if (s.homing > 0 && body && s.age < s.homingTime) {
      const cur = Math.atan2(s.vy, s.vx);
      const want = Math.atan2(body.y + body.h * 0.55 - s.y, body.x - s.x);
      const a = cur + clamp(wrapAngle(want - cur), -s.homing * dt, s.homing * dt);
      const sp = Math.hypot(s.vx, s.vy);
      s.vx = Math.cos(a) * sp;
      s.vy = Math.sin(a) * sp;
    }
    const dx = s.vx * dt, dy = s.vy * dt;
    const step = Math.hypot(dx, dy);
    const ph = this.game.physics;
    if (ph && step > 1e-6 && s.age > 0.08) {
      const ray = ph.raycast(s.x, s.y, dx, dy, step);
      if (ray.hit) {
        this._enemyImpact(s, ray.x, ray.y, ray.nx, ray.ny);
        return;
      }
    }
    s.x += dx;
    s.y += dy;
    s.dist += step;

    if (canHit) {
      if (circleBox(s.x, s.y, s.r, body)) {
        if (pl.damage(s.dmg, s.x - s.vx * 0.05)) {
          if (s.def.blast) this._burst(s, s.x, s.y, true);
          else s.alive = false;
          return;
        }
      } else if (s.near < 2 && !(pl.invuln > 0)) {
        if (circleBox(s.x, s.y, s.r + NEAR, body)) s.near = 1;
        else if (s.near === 1) {
          s.near = 2;
          if (this.game.bus) this.game.bus.emit('nearMiss', { x: body.x, y: body.y + body.h * 0.5, kind: s.kind });
        }
      }
    }
    if (s.x < R.x0 - 12 || s.x > R.x1 + 12 || s.y < R.y0 - 12 || s.y > R.y1 + 14) s.alive = false;
  }

  // ---------------------------------------------------------------- frame
  frame(dt) {
    if (!this._ensure()) return;
    if (!(dt >= 0)) dt = 0;
    this._acc += dt;
    this._time += dt;
    const a = clamp01(this._acc / CFG.FIXED_DT);
    this._nb = 0;
    this._counts.dart = this._counts.bomb = this._counts.missile = 0;
    this._draw(this.playerShots, a, dt);
    this._draw(this.enemyShots, a, dt);

    this._beamU.uTime.value = this._time;
    const beams = this._beams;
    beams.count = this._nb;
    beams.visible = this._nb > 0;
    if (this._nb > 0) {
      beams.instanceMatrix.needsUpdate = true;
      beams.instanceColor.needsUpdate = true;
    }
    for (const name in this._models) {
      const list = this._models[name];
      const n = this._counts[name];
      for (let i = 0; i < list.length; i++) {
        list[i].count = n;
        list[i].visible = n > 0;
        if (n > 0) list[i].instanceMatrix.needsUpdate = true;
      }
    }
  }

  _draw(list, a, dt) {
    const P = this.game.particles;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.alive) continue;
      const def = s.def;
      const x = s.px + (s.x - s.px) * a, y = s.py + (s.y - s.py) * a;
      const ang = Math.atan2(s.vy, s.vx);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      if (def.beam) {
        if (this._nb >= MAX_BEAMS) continue;
        const len = Math.min(def.len, s.dist + 0.3);
        const back = len * 0.5 - 0.15;
        _q.setFromAxisAngle(_AZ, ang);
        _p.set(x - ca * back, y - sa * back, s.z);
        _s.set(len, def.wid * s.scale, 1);
        this._beams.setMatrixAt(this._nb, _m.compose(_p, _q, _s));
        this._beams.setColorAt(this._nb, _c.setHex(def.color));
        this._nb++;
        continue;
      }
      const n = this._counts[def.model];
      if (n === undefined || n >= MAX_MODELS) continue;
      const pop = Math.min(1, 0.3 + s.age * 10);
      if (def.model === 'bomb') {
        _q.setFromAxisAngle(_AZ, s.age * 7 * s.spin);
        if (P && dt > 0) P.stream('ember', _p.set(x, y + 0.25, 0), 14, dt, { spread: 0.3 });
      } else {
        _q.setFromAxisAngle(_AZ, ang);
        _q.multiply(_q2.setFromAxisAngle(_AX, def.model === 'dart' ? Math.sin(s.age * 9) * 0.5 : s.age * 5));
        if (def.model === 'missile' && P && dt > 0) {
          _p.set(x - ca * 0.3, y - sa * 0.3, 0);
          P.stream('smoke', _p, 40, dt, { scale: 0.3, life: 0.45, spread: 0.3 });
          P.stream('ember', _p, 14, dt, { spread: 0.4 });
        }
      }
      _m.compose(_p.set(x, y, s.z), _q, _s.setScalar(pop));
      const meshes = this._models[def.model];
      for (let k = 0; k < meshes.length; k++) meshes[k].setMatrixAt(n, _m);
      this._counts[def.model] = n + 1;
    }
  }

  dispose() {
    this.clear();
    if (!this._ready) return;
    const drop = (im) => {
      if (im.parent) im.parent.remove(im);
      im.geometry.dispose();
      im.dispose();
    };
    this._beams.material.dispose();
    drop(this._beams);
    for (const name in this._models) this._models[name].forEach(drop);
    this._ready = false;
  }
}