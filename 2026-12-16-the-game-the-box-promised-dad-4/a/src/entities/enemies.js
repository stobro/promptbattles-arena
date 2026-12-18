// HOME BY SIX — enemy AI and management. Six machines, six behaviours:
//   server     flies sine passes over Walt and drops FINAL NOTICE darts
//   bailiff    walks in behind a PAST DUE shield that blocks frontal shots; opens it to stamp
//   hopper     pogo leaps at Walt and lobs a bomb from the top of every second hop
//   turret     bolted to floor, ceiling or wall; tracks, telegraphs, fires a shuttered burst
//   interest   a wheel that rolls, keeps accelerating and splits in two when destroyed
//   appraiser  hovers at range, paints Walt with a laser and fires a homing missile
//
// Contract:
//   * Enemy records are body-convention boxes (x = centre, y = bottom, w, h) and go straight into
//     Physics.moveBody. Fields: type, hp, alive, state, facing, shielded, model, telegraph, aim.
//   * spawn(type, x, y, args): args {dir, scale, hp, gen, mount ('floor' | 'ceiling' | 'wallLeft' |
//     'wallRight'), amp, freq, range, vx, vy}. spawnWave(wave, originX) places every spawn at
//     (originX + dx, wave.y + dy) after its delay.
//   * damage(enemy, amount, hitX, hitY, dirX) -> 'hit' | 'blocked' | 'killed'. dirX is the travel
//     direction of the shot; a shielded bailiff blocks shots that come at its front.
//     damageRadius ignores shields. killAllOnScreen(rect, staggerSec) dooms everything in the
//     rectangle, nearest to Walt first (wheels killed this way do not split).
//   * A death plays its explosion and gibs here, rolls game.pickups.dropFrom and emits
//     'enemyKilled' {type, x, y, score, by: 'shot' | 'blast' | 'special', gen}. Score and combo
//     follow that event; nothing here calls into the shift.

import { CFG, ENEMY_DEFS, PALETTE } from '../data/config.js';
import { clamp, clamp01, approach, wrapAngle, TAU } from '../core/engine.js';
import { circleBox, overlapBox } from '../systems/physics.js';
import { MAT } from '../render/materials.js';
import { buildEnemyModel } from './enemymodels.js';

const MAX_ENEMIES = 44;
const ACTIVE_RANGE = 36;
const FLYING = { server: true, appraiser: true, turret: true };
const START = { server: 'fly', bailiff: 'walk', hopper: 'wait', turret: 'track', interest: 'roll', appraiser: 'hover' };
const BASE = {
  server: { hp: 2, speed: 6.5, score: 100, w: 1.2, h: 0.9, interval: 2.2, contact: 1, size: 0.9, paper: 4 },
  bailiff: { hp: 5, speed: 2.6, score: 250, w: 1.1, h: 1.9, interval: 2.6, contact: 1, size: 1.3, paper: 5 },
  hopper: { hp: 3, speed: 7, score: 200, w: 0.9, h: 1.2, interval: 0.9, contact: 1, size: 1.0, paper: 0 },
  turret: { hp: 4, speed: 0, score: 200, w: 1.1, h: 1.0, interval: 2.4, contact: 1, size: 1.2, paper: 0 },
  interest: { hp: 3, speed: 5, score: 150, w: 1.1, h: 1.1, interval: 0, contact: 1, size: 1.0, paper: 0 },
  appraiser: { hp: 4, speed: 5, score: 300, w: 1.3, h: 1.2, interval: 3.4, contact: 1, size: 1.2, paper: 4 }
};
const HOP_VY = 15.5;
const HOP_TIME = (2 * HOP_VY) / -CFG.GRAVITY;
const BOMB_G = 26;

const pos = (v, f) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : f);
const _pt = { x: 0, y: 0, z: 0 };

export class Enemies {
  constructor(game) {
    this.game = game;
    this.list = [];
    this._pending = [];
    this._pool = {};
    this._stats = {};
    this._acc = 0;
    this._t = 0;
    this._T = { ok: false, has: false, x: 0, y: 0, fy: 0, dx: 0, dy: 0, dist: 0, active: true };
  }

  // ---------------------------------------------------------------- helpers
  _statsOf(type) {
    let s = this._stats[type];
    if (s) return s;
    const b = BASE[type], d = (ENEMY_DEFS && ENEMY_DEFS[type]) || {};
    s = this._stats[type] = {
      hp: pos(d.hp, b.hp), speed: pos(d.speed, b.speed), score: pos(d.score, b.score), w: pos(d.w, b.w), h: pos(d.h, b.h),
      contact: typeof d.contactDmg === 'number' ? d.contactDmg : b.contact,
      interval: b.interval > 0 ? clamp(d.fireRate > 0 ? 1 / d.fireRate : b.interval, b.interval * 0.5, b.interval * 2) : 0,
      size: b.size, paper: b.paper
    };
    return s;
  }

  _rand() {
    const r = this.game.rng;
    return r && typeof r.next === 'function' ? r.next() : Math.random();
  }

  _sfx(name, x) {
    const a = this.game.audio;
    if (!a || !a.sfx || typeof a.sfx[name] !== 'function') return;
    a.sfx[name](typeof a.panFor === 'function' ? a.panFor(x) : 0);
  }

  _shoot(kind, x, y, vx, vy, opts) {
    const pr = this.game.projectiles;
    return pr && typeof pr.fireEnemy === 'function' ? pr.fireEnemy(kind, x, y, vx, vy, opts) : null;
  }

  _model(type) {
    const pool = this._pool[type] || (this._pool[type] = []);
    const m = pool.pop() || buildEnemyModel(type);
    m.reset();
    return m;
  }

  _release(e) {
    const m = e.model;
    if (!m) return;
    if (m.root.parent) m.root.parent.remove(m.root);
    (this._pool[e.type] || (this._pool[e.type] = [])).push(m);
    e.model = null;
  }

  _part(preset, x, y, n, opts) {
    const P = this.game.particles;
    if (!P) return;
    _pt.x = x;
    _pt.y = y;
    _pt.z = 0.2;
    P.burst(preset, _pt, n, opts);
  }

  // ---------------------------------------------------------------- spawning
  spawn(type, x, y, args) {
    if (!BASE[type] || this.list.length >= MAX_ENEMIES) return null;
    const g = this.game, st = this._statsOf(type), a = args || {};
    const k = a.scale > 0 ? a.scale : 1;
    const pb = g.player && g.player.body;
    const dir = a.dir ? (a.dir < 0 ? -1 : 1) : pb && pb.x < x ? -1 : 1;
    const model = this._model(type);
    model.setScale(k);
    const hp = a.hp > 0 ? a.hp : st.hp;
    const e = {
      type, st, x, y, px: x, py: y, z: 0, vx: a.vx || 0, vy: a.vy || 0, w: st.w * k, h: st.h * k,
      hp, maxHp: hp, alive: true, state: START[type], facing: dir, dir, shielded: type === 'bailiff', model,
      onGround: false, onOneway: false, onWall: 0, hitCeil: false, onLadder: false, dropThrough: false, groundY: -Infinity,
      gravityScale: FLYING[type] ? 0 : 1, maxFall: 30,
      aim: dir > 0 ? 0 : Math.PI, aimDist: 10, telegraph: 0, timer: type === 'hopper' ? 0.4 : 0,
      cool: st.interval * (0.35 + this._rand() * 0.5), t: 0, phase: this._rand() * TAU, flash: 0, age: 0, doom: 0,
      gen: a.gen || 0, mount: a.mount || 'floor', hops: 0, shots: 0, lobbed: false, loaded: true, speed: st.speed,
      alt: clamp(y - (pb ? pb.y : y - 4), 2.8, 6.5), amp: pos(a.amp, 1.0), freq: pos(a.freq, 2.2), range: pos(a.range, 8.5),
      side: pb && pb.x > x ? -1 : 1
    };
    if (type === 'turret' && !a.mount) {
      const ph = g.physics;
      if (ph && ph.pointSolid(x, y + e.h + 0.3) && !ph.pointSolid(x, y - 0.3)) e.mount = 'ceiling';
    }
    if (type === 'turret') e.aim = e.mount === 'ceiling' ? -Math.PI / 2 + dir * 0.6 : dir > 0 ? 0.3 : Math.PI - 0.3;
    model.setFacing(dir, true);
    model.root.position.set(x, y, 0);
    model.root.scale.setScalar(0.3);
    if (g.gfx && g.gfx.scene) g.gfx.scene.add(model.root);
    this.list.push(e);
    if (g.particles) {
      _pt.x = x;
      _pt.y = y + e.h * 0.5;
      _pt.z = 0.2;
      g.particles.emit('ring', _pt, { scale: 1.2 * k, color: PALETTE.halcyonPurple });
    }
    return e;
  }

  spawnWave(wave, originX) {
    if (!wave || !wave.spawns) return;
    const ox = typeof originX === 'number' ? originX : wave.at || 0;
    const oy = wave.y || 0;
    for (let i = 0; i < wave.spawns.length; i++) {
      const s = wave.spawns[i];
      const x = ox + (s.dx || 0), y = oy + (s.dy || 0);
      if (s.delay > 0) this._pending.push({ t: s.delay, type: s.type, x, y, args: s.args });
      else this.spawn(s.type, x, y, s.args);
    }
  }

  clear() {
    for (let i = 0; i < this.list.length; i++) {
      this.list[i].alive = false;
      this._release(this.list[i]);
    }
    this.list.length = 0;
    this._pending.length = 0;
  }

  // ---------------------------------------------------------------- queries
  aliveCount() {
    let n = this._pending.length;
    for (let i = 0; i < this.list.length; i++) if (this.list[i].alive) n++;
    return n;
  }

  hitTest(x, y, r) {
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (e.alive && !(e.doom > 0) && circleBox(x, y, r, e)) return e;
    }
    return null;
  }

  nearest(x, y, filter) {
    let best = null, bd = Infinity;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (!e.alive || e.doom > 0 || (filter && !filter(e))) continue;
      const d = Math.hypot(e.x - x, e.y + e.h * 0.5 - y);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- damage
  damage(e, amount, hitX, hitY, dirX) {
    if (!e || !e.alive || e.doom > 0) return 'hit';
    if (e.type === 'bailiff' && e.shielded && typeof dirX === 'number' && dirX * e.facing < 0) {
      e.vx += dirX * 0.8;
      return 'blocked';
    }
    if (e.type === 'server' && typeof dirX === 'number') e.vx += dirX * 2;
    return this._hurt(e, amount, 'shot');
  }

  _hurt(e, amount, by) {
    e.hp -= amount > 0 ? amount : 1;
    e.flash = 1;
    if (e.hp > 0) return 'hit';
    this._kill(e, by);
    return 'killed';
  }

  damageRadius(x, y, r, amount) {
    let n = 0;
    const len = this.list.length;
    for (let i = 0; i < len; i++) {
      const e = this.list[i];
      if (!e.alive || e.doom > 0 || !circleBox(x, y, r, e)) continue;
      this._hurt(e, amount, 'blast');
      n++;
    }
    return n;
  }

  killAllOnScreen(rect, staggerSec) {
    const pb = this.game.player && this.game.player.body;
    const cx = pb ? pb.x : (rect.x0 + rect.x1) * 0.5;
    const hit = [];
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      if (!e.alive || e.doom > 0) continue;
      if (e.x < rect.x0 || e.x > rect.x1 || e.y + e.h < rect.y0 || e.y > rect.y1) continue;
      hit.push(e);
    }
    hit.sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx));
    const step = staggerSec > 0 ? staggerSec : 0.04;
    for (let i = 0; i < hit.length; i++) {
      hit[i].doom = 0.02 + i * step;
      hit[i].state = 'stun';
      hit[i].telegraph = 0;
      hit[i].flash = 1;
    }
    for (let i = this._pending.length - 1; i >= 0; i--) {
      const p = this._pending[i];
      if (p.x >= rect.x0 && p.x <= rect.x1) this._pending.splice(i, 1);
    }
    return hit.length;
  }

  _kill(e, by) {
    if (!e.alive) return;
    e.alive = false;
    const g = this.game, st = e.st;
    const cx = e.x, cy = e.y + e.h * 0.5;
    const k = e.w / st.w;
    const fx = g.fx;
    if (fx) {
      _pt.x = cx;
      _pt.y = cy;
      _pt.z = 0;
      if (typeof fx.explode === 'function') fx.explode(_pt, st.size * k, { material: 'hull', paper: st.paper });
      if (typeof fx.breakApart === 'function' && e.model) fx.breakApart(_pt, e.model.gibGeos, MAT.enemyHull || MAT.steel, 5 + st.size * 4);
    }
    if (e.type === 'interest' && e.gen < 1 && by !== 'special') {
      this._sfx('split', cx);
      for (const s of [-1, 1]) {
        this.spawn('interest', cx + s * 0.35, e.y + 0.1, { gen: e.gen + 1, scale: k * 0.68, dir: s, vx: s * 5, vy: 8, hp: Math.max(1, Math.ceil(st.hp / 2)) });
      }
    }
    if (g.pickups && typeof g.pickups.dropFrom === 'function') g.pickups.dropFrom(cx, cy, e.type);
    if (g.bus) g.bus.emit('enemyKilled', { type: e.type, x: cx, y: cy, score: Math.round(st.score * (e.gen ? 0.5 : 1)), by: by || 'shot', gen: e.gen });
    this._release(e);
  }

  // ---------------------------------------------------------------- behaviours
  _server(e, dt, T) {
    const st = e.st;
    if (T.has && T.active) {
      if (e.x > T.x + 7) e.dir = -1;
      else if (e.x < T.x - 7) e.dir = 1;
    }
    e.facing = e.dir;
    e.vx = approach(e.vx, T.active ? e.dir * st.speed : 0, 14 * dt);
    const yT = (T.has ? T.fy + e.alt : e.y) + Math.sin(e.t * e.freq + e.phase) * e.amp;
    e.vy = clamp((yT - e.y) * 4, -8, 8);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.cool -= dt;
    if (e.state === 'aim') {
      e.timer -= dt;
      e.telegraph = clamp01(1 - e.timer / 0.35);
      if (e.timer <= 0) {
        const mx = e.x, my = e.y + 0.05;
        const dx = T.x - mx, dy = T.y - my, l = Math.hypot(dx, dy) || 1;
        this._shoot('dart', mx, my, (dx / l) * 10, (dy / l) * 10);
        e.state = 'fly';
        e.telegraph = 0;
        e.cool = st.interval * (0.8 + this._rand() * 0.4);
      }
    } else if (T.ok && T.active && e.cool <= 0 && Math.abs(T.dx) < 6.5 && T.dy < -1) {
      e.state = 'aim';
      e.timer = 0.35;
    }
  }

  _bailiff(e, dt, T) {
    const ph = this.game.physics, st = e.st;
    e.cool -= dt;
    if (e.state === 'walk') {
      if (T.has && Math.abs(T.dx) > 0.6) e.facing = T.dx >= 0 ? 1 : -1;
      let want = e.facing * st.speed;
      if (!T.ok || !T.active || Math.abs(T.dx) < 2.2) want = 0;
      if (want !== 0 && e.onGround && (ph.edgeAhead(e.x, e.y, e.facing, 0.7) || ph.wallAhead(e.x, e.y, e.h, e.facing, 0.65))) want = 0;
      e.vx = approach(e.vx, want, 20 * dt);
      if (T.ok && T.active && e.cool <= 0 && e.onGround && Math.abs(T.dx) < 11 && Math.abs(T.dy) < 3) {
        e.state = 'windup';
        e.timer = 0.5;
        e.shielded = false;
        this._sfx('telegraph', e.x);
      }
    } else {
      e.vx = approach(e.vx, 0, 30 * dt);
      e.timer -= dt;
      if (e.state === 'windup') {
        e.telegraph = clamp01(1 - e.timer / 0.5);
        if (e.timer <= 0) {
          const mx = e.x + e.facing * 0.9, my = e.y + e.h * 0.62;
          const a = clamp(Math.atan2(T.y - my, Math.abs(T.x - mx)), -0.35, 0.35);
          this._shoot('slug', mx, my, e.facing * Math.cos(a) * 13, Math.sin(a) * 13);
          e.state = 'recover';
          e.timer = 0.55;
          e.telegraph = 0;
        }
      } else if (e.timer <= 0) {
        e.state = 'walk';
        e.shielded = true;
        e.cool = st.interval * (0.85 + this._rand() * 0.3);
      }
    }
    ph.moveBody(e, dt);
  }

  _hopper(e, dt, T) {
    const ph = this.game.physics, st = e.st;
    if (e.state === 'wait') {
      e.vx = approach(e.vx, 0, 40 * dt);
      e.timer -= dt;
      if (T.has) e.facing = T.dx >= 0 ? 1 : -1;
      if (e.timer <= 0 && e.onGround && T.ok && T.active && Math.abs(T.dx) < 20) {
        e.state = 'crouch';
        e.timer = 0.28;
        e.loaded = true;
      }
    } else if (e.state === 'crouch') {
      e.vx = 0;
      e.timer -= dt;
      e.telegraph = e.hops % 2 === 1 ? clamp01(1 - e.timer / 0.28) : 0;
      if (e.timer <= 0) {
        e.vy = HOP_VY;
        e.vx = clamp(T.dx / HOP_TIME, -st.speed, st.speed);
        e.onGround = false;
        e.hops++;
        e.lobbed = e.hops % 2 !== 0;
        e.state = 'air';
        e.telegraph = 0;
        this._sfx('hop', e.x);
      }
    } else if (e.state === 'air') {
      if (!e.lobbed && e.vy < 2 && T.ok && Math.abs(T.dx) < 12) {
        e.lobbed = true;
        e.loaded = false;
        const my = e.y + e.h + 0.1, vy0 = 7;
        const drop = Math.max(0, my - T.fy);
        const tf = (vy0 + Math.sqrt(vy0 * vy0 + 2 * BOMB_G * drop)) / BOMB_G;
        this._shoot('bomb', e.x, my, clamp(T.dx / tf, -12, 12), vy0, { gravity: BOMB_G });
      }
    }
    ph.moveBody(e, dt);
    if (e.state === 'air' && e.onGround) {
      e.state = 'wait';
      e.timer = st.interval * (0.8 + this._rand() * 0.4);
      e.vx = 0;
      this._part('dust', e.x, e.y + 0.1, 4, { scale: 0.8, radius: 0.3 });
    }
  }

  _turret(e, dt, T) {
    const ph = this.game.physics, st = e.st;
    const cx = e.x, cy = e.y + e.h * 0.5;
    const want = T.ok && T.active ? Math.atan2(T.y - cy, T.x - cx) : e.aim;
    const off = wrapAngle(want - e.aim);
    if (e.state !== 'fire') e.aim += clamp(off, -2.6 * dt, 2.6 * dt);
    e.facing = Math.cos(e.aim) >= 0 ? 1 : -1;
    if (e.state === 'track') {
      e.cool -= dt;
      if (T.ok && T.active && e.cool <= 0 && T.dist < 17 && Math.abs(off) < 0.25 && (!ph || ph.lineOfSight(cx, cy, T.x, T.y))) {
        e.state = 'windup';
        e.timer = 0.55;
        this._sfx('telegraph', e.x);
      }
    } else if (e.state === 'windup') {
      e.timer -= dt;
      e.telegraph = clamp01(1 - e.timer / 0.55);
      if (e.timer <= 0) {
        e.state = 'fire';
        e.shots = 3;
        e.timer = 0;
      }
    } else {
      e.timer -= dt;
      if (e.timer <= 0) {
        const c = Math.cos(e.aim), s = Math.sin(e.aim), r = 0.8 * (e.h / st.h);
        this._shoot('burst', cx + c * r, cy + s * r, c * 15, s * 15);
        e.timer = 0.13;
        if (--e.shots <= 0) {
          e.state = 'track';
          e.telegraph = 0;
          e.cool = st.interval * (0.85 + this._rand() * 0.3);
        }
      }
    }
  }

  _interest(e, dt, T) {
    const ph = this.game.physics, st = e.st;
    if (T.active) e.speed = Math.min(e.speed + 2.2 * dt, st.speed * 2.4);
    if (T.has && (e.x - T.x) * e.dir > 9) {
      e.dir = -e.dir;
      e.speed = st.speed * 0.6;
    }
    if (e.onGround) e.vx = approach(e.vx, T.active ? e.dir * e.speed : 0, 30 * dt);
    ph.moveBody(e, dt);
    if (e.onWall) {
      e.dir = -e.onWall;
      e.speed = Math.max(st.speed * 0.6, e.speed * 0.6);
      e.vx = e.dir * 2.5;
      this._part('spark', e.x - e.dir * e.w * 0.5, e.y + e.h * 0.5, 5, { spread: 0.6 });
    }
    e.facing = e.dir;
    if (e.onGround && e.speed > st.speed * 1.7 && this.game.particles) {
      _pt.x = e.x - e.dir * 0.3;
      _pt.y = e.y + 0.05;
      _pt.z = 0.2;
      this.game.particles.stream('spark', _pt, 26, dt, { spread: 0.4, floor: e.y });
    }
  }

  _appraiser(e, dt, T) {
    const ph = this.game.physics, st = e.st;
    if (T.has) {
      if ((e.x - T.x) * e.side < -3) e.side = -e.side;
      e.facing = T.dx >= 0 ? 1 : -1;
    }
    const painting = e.state === 'paint';
    const tx = T.has && T.active ? T.x + e.side * e.range : e.x;
    const ty = T.has ? T.fy + 3.4 + Math.sin(e.t * 1.3 + e.phase) * 0.5 : e.y;
    const sp = painting ? st.speed * 0.3 : st.speed;
    e.vx = approach(e.vx, clamp((tx - e.x) * 2, -sp, sp), 12 * dt);
    e.vy = approach(e.vy, clamp((ty - e.y) * 2.5, -sp, sp), 14 * dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    const mx = e.x + e.facing * 0.4, my = e.y + e.h * 0.6;
    if (T.has) {
      const want = Math.atan2(T.y - my, T.x - mx);
      e.aim += clamp(wrapAngle(want - e.aim), -3.2 * dt, 3.2 * dt);
    }
    if (painting) {
      e.timer -= dt;
      e.telegraph = clamp01(1 - e.timer / 0.9);
      const c = Math.cos(e.aim), s = Math.sin(e.aim);
      e.aimDist = T.dist + 0.5;
      if (ph) {
        const ray = ph.raycast(mx, my, c, s, e.aimDist);
        if (ray.hit) e.aimDist = ray.dist;
      }
      if (e.timer <= 0) {
        this._shoot('missile', e.x + e.facing * 0.45, e.y + e.h * 0.9, c * 8.5, s * 8.5 + 1.5, { homing: true });
        e.state = 'hover';
        e.telegraph = 0;
        e.cool = st.interval * (0.85 + this._rand() * 0.3);
      }
    } else {
      e.cool -= dt;
      if (T.ok && T.active && e.cool <= 0 && T.dist < 15) {
        e.state = 'paint';
        e.timer = 0.9;
        this._sfx('telegraph', e.x);
      }
    }
  }

  // ---------------------------------------------------------------- fixed step
  fixedUpdate(dt) {
    if (!(dt > 0)) return;
    this._acc = 0;
    const g = this.game, ph = g.physics;
    for (let i = this._pending.length - 1; i >= 0; i--) {
      const p = this._pending[i];
      p.t -= dt;
      if (p.t <= 0) {
        this._pending.splice(i, 1);
        this.spawn(p.type, p.x, p.y, p.args);
      }
    }
    const pl = g.player, b = pl && pl.body ? pl.body : null;
    const T = this._T;
    T.has = !!b;
    T.ok = !!b && pl.alive !== false && !pl.cinematic;
    if (b) {
      T.x = b.x;
      T.fy = b.y;
      T.y = b.y + b.h * 0.55;
    }
    const floorY = ph && ph.bounds ? ph.bounds.y0 - 4 : -1e9;
    const n = this.list.length;
    for (let i = 0; i < n; i++) {
      const e = this.list[i];
      if (!e.alive) continue;
      e.px = e.x;
      e.py = e.y;
      e.age += dt;
      e.t += dt;
      if (e.doom > 0) {
        e.doom -= dt;
        e.flash = 1;
        if (e.doom <= 0) this._kill(e, 'special');
        continue;
      }
      T.dx = T.has ? T.x - e.x : 0;
      T.dy = T.has ? T.y - (e.y + e.h * 0.5) : 0;
      T.dist = Math.hypot(T.dx, T.dy);
      T.active = !T.has || Math.abs(T.dx) < ACTIVE_RANGE;
      if (!ph && !FLYING[e.type]) continue;
      switch (e.type) {
        case 'server': this._server(e, dt, T); break;
        case 'bailiff': this._bailiff(e, dt, T); break;
        case 'hopper': this._hopper(e, dt, T); break;
        case 'turret': this._turret(e, dt, T); break;
        case 'interest': this._interest(e, dt, T); break;
        default: this._appraiser(e, dt, T);
      }
      if (!e.alive) continue;
      if (e.y < floorY || (T.has && e.x < T.x - 60)) {
        e.alive = false;
        this._release(e);
        continue;
      }
      if (T.ok && e.st.contact > 0 && e.age > 0.3 && overlapBox(e, b)) pl.damage(e.st.contact, e.x);
    }
    let k = 0;
    for (let i = 0; i < this.list.length; i++) if (this.list[i].alive) this.list[k++] = this.list[i];
    this.list.length = k;
  }

  // ---------------------------------------------------------------- frame
  frame(dt, timeSec) {
    if (!(dt >= 0)) dt = 0;
    this._acc += dt;
    this._t = typeof timeSec === 'number' ? timeSec : this._t + dt;
    const a = clamp01(this._acc / CFG.FIXED_DT);
    const scene = this.game.gfx && this.game.gfx.scene;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i], m = e.model;
      if (!e.alive || !m) continue;
      if (!m.root.parent && scene) scene.add(m.root);
      m.root.position.set(e.px + (e.x - e.px) * a, e.py + (e.y - e.py) * a, e.z);
      m.root.scale.setScalar(Math.min(1, 0.3 + e.age * 4));
      if (m._face !== e.facing) m.setFacing(e.facing);
      m.animate(dt, this._t, e);
      if (e.flash > 0 || e._fs !== 0) {
        m.setFlash(e.flash);
        e._fs = e.flash;
        e.flash = Math.max(0, e.flash - dt * 8);
      }
    }
  }

  dispose() {
    this.clear();
    this._pool = {};
  }
}