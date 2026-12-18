// What the machines want, and how they go about it.
//
// loadWaves(waves, { fromX })  waves as in levels.js. Those that were triggered before fromX
//                    (default: where Len stands) only keep the machines still ahead of him.
// spawn(type, x, y, options)   x, y = place it takes up, feet. Flying machines glide there from
//                    the edge of the screen, walking ones are dropped from above if the place
//                    is in view. Options: from 'left' | 'right' | 'top', formation, slot,
//                    count, drop (pickup type or false), generation, instant, vx, vy
// step(dt)           fixed step: waves, thinking, moving, hurting
// update(dt, time)   once per frame: models, aiming lines
// hit(enemy, damage, fromX, kind)   kind 'shot' | 'crack' | 'blast'. False = a shield held.
// hitCircle(x, y, r, damage, kind)  returns how many were hit
// nearest(x, y, range, filter)      live machine in view, or null
// threats(x, y, range)   for the autopilot, nearest first, valid until the next call:
//                    { enemy, type, state, x, y, w, h, vx, vy, distance, contact, eta,
//                      slideUnder, guarded, beam }
//                    eta = seconds until a warned attack lands, Infinity without one.
//                    beam = { x, y, dx, dy } while an Appraiser is aiming.
// prewarm()          builds and compiles a stock of machines between frames, returns a Promise
//
// active[]           { type, x, y = feet, w, h, vx, vy, facing, hp, maxHp, alive, state, t }
//
// No more than a few machines attack at once: each needs a token, and returns it.
// Points are not counted here. 'enemyDown' carries them to the score.
//
// Events: waveStart { id }              enemySpawn { type, x, y }
//         enemyHit { type, x, y, damage, kind }
//         enemyDown { type, x, y, points, kind, label }
//         shieldBreak { x, y }          interestDoubled { x, y, generation }
// Sounds: enemyDrop enemyShot siren dive stampRaise stamp shieldBreak clampLeap clampBite
//         laserCharge laser split roll

import * as THREE from 'three';
import { Rng, TAU, clamp, damp, lerp, smoothstep } from '../core/math.js';
import { ENEMIES, SPECIAL } from '../data/tuning.js';
import { ENEMY_LABELS } from '../data/story.js';
import { taperTube } from '../render/geometry.js';
import { overlapBox, circleBox } from '../systems/physics.js';
import { tuned } from './arsenal.js';
import { createEnemyModel, ENEMY_TYPES } from './enemy-models.js';

const MAX_ACTIVE = 52;
const MAX_TOKENS = 3;
const TOKEN_GAP = 0.2;
const GRAVITY = 26;
const MAX_INTEREST = 12;
const DEG = Math.PI / 180;

const pick = (type, names, fallback) => tuned(ENEMIES[type], names, fallback);

const common = (type, hp, speed, points, warn, rest, chance) => ({
  hp: pick(type, ['health', 'hp'], hp),
  speed: pick(type, ['speed', 'moveSpeed'], speed),
  points: pick(type, ['score', 'points'], points),
  damage: pick(type, ['damage', 'contactDamage'], 1),
  warn: pick(type, ['warn', 'warning', 'telegraph', 'windup', 'windUp'], warn),
  rest: pick(type, ['rest', 'attackCooldown', 'fireCooldown', 'cooldown'], rest),
  chance: pick(type, ['dropChance'], chance),
});

const STATS = {
  reminder: { ...common('reminder', 2, 3.2, 100, 0.55, 1.8, 0.07), w: 1, h: 0.95, flies: true, blast: 1, shotSpeed: pick('reminder', ['shotSpeed', 'boltSpeed'], 7.5) },
  notice: { ...common('notice', 1, 5, 150, 0.7, 0.4, 0.05), w: 0.9, h: 0.7, flies: true, blast: 1.25, dive: pick('notice', ['diveSpeed'], 14.5) },
  bailiff: { ...common('bailiff', 12, 1.5, 500, 0.6, 1.5, 0.45), w: 1.2, h: 2.3, flies: false, blast: 1.7, guard: pick('bailiff', ['shieldHealth', 'shieldHits', 'guard', 'shield'], 9) },
  clamp: { ...common('clamp', 2, 3, 150, 0.38, 1.1, 0.08), w: 0.86, h: 0.58, flies: false, blast: 0.9 },
  appraiser: { ...common('appraiser', 4, 0, 300, 1.15, 1.7, 0.22), w: 0.8, h: 2.3, flies: false, blast: 1.2, range: pick('appraiser', ['range', 'beamLength'], 16) },
  interest: { ...common('interest', 3, 3.4, 120, 0.75, 1, 0.08), w: 0.86, h: 0.92, flies: false, blast: 1.05, double: pick('interest', ['doubleTime', 'doubleAfter', 'splitTime'], 4.2) },
};

const METER_PER_KILL = tuned(SPECIAL, ['perKill', 'meterPerKill', 'gainPerKill'], 3);
const BUSY = new Set(['warn', 'attack', 'dive', 'leap']);
const CONTACT = new Set(['reminder', 'bailiff', 'interest']);
const STOCK = { reminder: 10, notice: 6, bailiff: 4, clamp: 8, appraiser: 4, interest: 8 };
const DROPS = ['coffee', 'coffee', 'sandwich', 'heatpatch', 'glasses', 'overtime'];

// The table of phrases may hold a string, a list or an object per machine.
function phrases(type) {
  const out = [];
  const collect = (value) => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(ENEMY_LABELS ? ENEMY_LABELS[type] : null);
  return out;
}

function approach(value, target, amount) {
  return value < target ? Math.min(target, value + amount) : Math.max(target, value - amount);
}

// ================================================================ brains
// Each gets the manager, the machine, the step and Len.
const BRAINS = {
  // Hovers, clears its throat, fires. Keeps a polite distance.
  reminder(m, e, dt, hero) {
    const view = m.view;
    const beforeX = e.x;
    const beforeY = e.y;
    const side = Math.sign(e.x - hero.x) || 1;
    if (e.state === 'enter') {
      if (e.t > 0.85) m._go(e, 'hover');
    } else {
      const distance = Math.abs(e.anchor.x - hero.x);
      const seen = m.onScreen(e, 0.5);
      const wish = hero.x + side * clamp(view.half * 0.62, 2.6, 5.2);
      if (seen || distance > view.half + 2) {
        const speed = e.stats.speed * (distance < 2.2 ? 1.5 : 0.75);
        e.anchor.x = approach(e.anchor.x, wish, speed * dt);
      }
      const low = hero.y + 0.35;
      const high = Math.max(low + 0.4, view.top - 1.45);
      e.anchor.y = approach(e.anchor.y, clamp(e.anchor.y, low, high), 2.4 * dt);
    }
    const flight = m._formation(e);
    const pace = e.state === 'enter' ? 4.4 : 7;
    e.x = damp(e.x, e.anchor.x + flight.x, pace, dt);
    e.y = damp(e.y, e.anchor.y + flight.y, pace, dt);
    e.vx = (e.x - beforeX) / dt;
    e.vy = (e.y - beforeY) / dt;
    e.facing = hero.x >= e.x ? 1 : -1;
    const ex = e.x + e.facing * 0.5;
    const ey = e.y + 0.36;
    const dx = hero.x - ex;
    const dy = hero.y + hero.body.h * 0.6 - ey;
    e.aim = Math.atan2(dy, Math.abs(dx));

    if (e.state === 'hover' && m._ask(e)) m._go(e, 'warn');
    else if (e.state === 'warn') {
      e.charge = clamp(e.t / e.stats.warn, 0, 1);
      if (e.t >= e.stats.warn) {
        const length = Math.hypot(dx, dy) || 1;
        const speed = e.stats.shotSpeed;
        m._shoot('bolt', { x: ex, y: ey, z: 0.1 }, { x: (dx / length) * speed, y: (dy / length) * speed }, { damage: e.stats.damage, owner: e });
        m._sound('enemyShot', e.x, 0.6);
        e.charge = 0;
        e.strike = 1;
        m._go(e, 'attack');
      }
    } else if (e.state === 'attack' && e.t > 0.18) {
      e.strike = 0;
      m._tire(e);
      m._go(e, 'hover');
    }
  },

  // Cruises, screams, dives. There is no fourth step.
  notice(m, e, dt, hero) {
    const view = m.view;
    const beforeX = e.x;
    const beforeY = e.y;
    const cx = e.x;
    const cy = e.y + e.h / 2;
    const tx = hero.x + hero.vx * 0.12;
    const ty = hero.y + 0.8;

    if (e.state === 'dive') {
      const wished = Math.atan2(ty - cy, tx - cx);
      let turn = (wished - e.angle) % TAU;
      if (turn > Math.PI) turn -= TAU;
      else if (turn < -Math.PI) turn += TAU;
      if (e.t < 0.45) e.angle += clamp(turn, -1.1 * dt, 1.1 * dt);
      const speed = e.stats.dive * lerp(0.55, 1, clamp(e.t / 0.16, 0, 1));
      e.vx = Math.cos(e.angle) * speed;
      e.vy = Math.sin(e.angle) * speed;
      const nx = cx + e.vx * dt;
      const ny = cy + e.vy * dt;
      const physics = m.ctx.physics;
      const wall = physics ? physics.raycast(cx, cy, nx + Math.cos(e.angle) * 0.35, ny + Math.sin(e.angle) * 0.35) : null;
      e.x = nx;
      e.y = ny - e.h / 2;
      e.facing = e.vx >= 0 ? 1 : -1;
      e.aim = Math.atan2(e.vy, Math.abs(e.vx));
      if (wall || (!hero.invulnerable && circleBox(nx, ny, 0.34, hero.body))) {
        m._detonate(e, wall ? wall.x : nx, wall ? wall.y : ny);
      } else if (e.t > 2.4) {
        m._discard(e);
      }
      return;
    }

    if (e.state === 'enter') {
      e.x = damp(e.x, e.anchor.x, 3.4, dt);
      e.y = damp(e.y, e.anchor.y, 3.4, dt);
      if (e.t > 0.6) m._go(e, 'cruise');
    } else if (e.state === 'cruise') {
      const flight = m._formation(e);
      e.x = damp(e.x, e.anchor.x + flight.x, 5, dt);
      e.y = damp(e.y, Math.min(e.anchor.y + flight.y, view.top - 0.9), 5, dt);
      if (Math.abs(e.x - hero.x) < view.half + 0.5 && m._ask(e)) {
        e.side = Math.sign(e.x - hero.x) || 1;
        m._sound('siren', e.x, 0.6);
        m._go(e, 'warn');
      }
    } else if (e.state === 'warn') {
      // Flies along with him while it makes itself clear
      const lead = e.side * clamp(view.half * 0.6, 2.4, 4.6);
      const k = 1 - Math.exp(-9 * dt);
      e.x += (hero.x + hero.vx * 0.1 + lead - e.x) * k;
      e.y += (Math.max(hero.y + 2.1, view.top - 1.15) - e.y) * k;
      e.charge = clamp(e.t / e.stats.warn, 0, 1);
      if (e.t >= e.stats.warn) {
        e.angle = Math.atan2(ty - cy, tx - cx);
        e.charge = 0;
        if (m.ctx.fx) e.stopTrail = m.ctx.fx.trail(e.model.root, 'rocket');
        m._sound('dive', e.x, 0.7);
        m._go(e, 'dive');
        return;
      }
    }
    e.vx = (e.x - beforeX) / dt;
    e.vy = (e.y - beforeY) / dt;
    e.facing = hero.x >= e.x ? 1 : -1;
    e.aim = e.state === 'warn' ? Math.atan2(ty - cy, Math.abs(tx - cx)) : -0.12;
  },

  // Walks behind a door. Can be outflanked, slid under, or worn down.
  bailiff(m, e, dt, hero) {
    if (e.state === 'enter') {
      m._dropIn(e, dt, 'walk');
      return;
    }
    const dx = hero.x - e.x;
    const distance = Math.abs(dx);
    const level = Math.abs(hero.y - e.y) < 1.7;
    let speed = 0;
    e.aim = Math.atan2(hero.y + 1 - (e.y + 2), Math.max(1, distance));

    switch (e.state) {
      case 'walk': {
        e.shield = 1;
        const wanted = Math.sign(dx) || e.facing;
        if (wanted !== e.facing) {
          e.turning += dt;
          if (e.turning > 0.6) {
            e.facing = wanted;
            e.turning = 0;
          }
        } else {
          e.turning = 0;
          if (distance > 1.8 && distance < m.view.half * 2 + 3 && m._floorAhead(e, e.facing)) speed = e.facing * e.stats.speed;
          if ((level && distance < 2.5) || distance > 3) {
            if (m._ask(e)) {
              e.plan = level && distance < 2.5 ? 'slam' : 'throw';
              m._sound('stampRaise', e.x, 0.6);
              m._go(e, 'warn');
            }
          }
        }
        break;
      }
      case 'warn':
        e.charge = clamp(e.t / e.stats.warn, 0, 1);
        e.shield = e.t > e.stats.warn * 0.45 ? 0 : 1;
        if (e.t >= e.stats.warn) {
          e.charge = 0;
          e.strike = 1;
          e.struck = false;
          m._go(e, 'attack');
        }
        break;
      case 'attack':
        if (!e.struck && e.t >= 0.09) {
          e.struck = true;
          if (e.plan === 'slam') m._slam(e, hero);
          else {
            const x = e.x + e.facing * 0.95;
            const y = e.y + 1.5;
            const ty = hero.y + 0.95;
            const length = Math.hypot(hero.x - x, ty - y) || 1;
            m._shoot('stamp', { x, y, z: 0.15 }, { x: ((hero.x - x) / length) * 7.2, y: ((ty - y) / length) * 7.2 }, { damage: e.stats.damage, owner: e });
            m._sound('stamp', e.x, 0.5);
          }
        }
        if (e.t > 0.3) m._go(e, 'recover');
        break;
      case 'recover':
        e.strike = Math.max(0, 1 - e.t * 2.4);
        if (e.t > 0.85) {
          m._tire(e);
          m._go(e, 'walk');
        }
        break;
      default:                    // stun
        e.shield = 0;
        e.charge = 0;
        e.strike = 0;
        if (e.t > 1.5) {
          e.guard = e.stats.guard;
          m._go(e, 'walk');
        }
    }
    e.vx = approach(e.vx, speed, 9 * dt);
    m._fall(e, dt);
  },

  // Runs up, jumps, and holds on to whatever it finds there.
  clamp(m, e, dt, hero) {
    if (e.state === 'enter') {
      m._dropIn(e, dt, 'scuttle');
      return;
    }
    if (e.state === 'latched') {
      if (!hero.isClamped || !hero.alive) {
        m._throwOff(e, hero);
        return;
      }
      e.x = hero.x + hero.facing * 0.06;
      e.y = hero.y;
      e.z = 0.12;
      e.vx = hero.vx;
      e.vy = 0;
      e.facing = -hero.facing;
      e.onGround = true;
      e.bite += dt;
      if (e.bite > 2.3) {
        e.bite = 0;
        m._sound('clampBite', e.x, 0.7);
        hero.damage(e.stats.damage, e.x + e.facing);
      }
      return;
    }

    const dx = hero.x - e.x;
    const distance = Math.abs(dx);
    let speed = null;
    switch (e.state) {
      case 'scuttle':
        e.facing = Math.sign(dx) || e.facing;
        speed = distance < m.view.half * 2 + 2 && distance > 1 && m._floorAhead(e, e.facing) ? e.facing * e.stats.speed : 0;
        if (distance < 4.4 && Math.abs(hero.y - e.y) < 2.2 && !hero.isClamped && m._ask(e)) m._go(e, 'warn');
        break;
      case 'warn':
        speed = 0;
        e.facing = Math.sign(dx) || e.facing;
        e.charge = clamp(e.t / e.stats.warn, 0, 1);
        if (e.t >= e.stats.warn) {
          e.charge = 0;
          const time = 0.56;
          e.vx = clamp((dx + hero.vx * 0.4) / time, -9.5, 9.5);
          e.vy = GRAVITY * time * 0.5 + clamp((hero.y - e.y) / time, 0, 4);
          e.onGround = false;
          m._sound('clampLeap', e.x, 0.6);
          m._dust(e.x, e.y, 5);
          m._go(e, 'leap');
        }
        break;
      case 'leap': {
        const b = hero.body;
        const boots = { x: b.x, y: b.y, w: b.w + 0.1, h: Math.min(b.h, 0.95) };
        if (overlapBox(e, boots)) {
          if (hero.attachClamp(() => m._throwOff(e, hero))) {
            e.bite = 0;
            m._sound('clampBite', e.x, 0.8);
            m._go(e, 'latched');
            return;
          }
          e.vx = -e.vx * 0.4;
          e.vy = 4;
          m._go(e, 'thrown');
        }
        break;
      }
      case 'thrown':
        if (e.onGround && e.t > 0.15) {
          e.rest = 1.1;
          m._go(e, 'recover');
        }
        break;
      default:                    // recover
        speed = 0;
        if (e.t > 0.55) m._go(e, 'scuttle');
    }
    if (speed !== null) e.vx = approach(e.vx, speed, 26 * dt);
    const landed = m._fall(e, dt);
    if (landed && e.state === 'leap') {
      m._dust(e.x, e.y, 5);
      m._tire(e);
      m._go(e, 'recover');
    }
  },

  // Measures first. Then it is very exact.
  appraiser(m, e, dt, hero) {
    if (e.state === 'enter') {
      m._dropIn(e, dt, 'idle');
      return;
    }
    m._fall(e, dt);
    const warn = e.stats.warn;
    const locked = e.state === 'attack' || (e.state === 'warn' && e.t > warn * 0.72);
    if (!locked) {
      e.facing = hero.x >= e.x ? 1 : -1;
      const x = e.x + e.facing * 0.34;
      const y = e.y + 1.76;
      const dx = hero.x + hero.vx * 0.06 - x;
      const dy = hero.y + 1.2 - y;
      const length = Math.hypot(dx, dy) || 1;
      const k = 1 - Math.exp(-(e.state === 'warn' ? 9 : 5) * dt);
      const bx = lerp(e.beam.dx, dx / length, k);
      const by = lerp(e.beam.dy, dy / length, k);
      const n = Math.hypot(bx, by) || 1;
      e.beam.x = x;
      e.beam.y = y;
      e.beam.dx = bx / n;
      e.beam.dy = by / n;
    }
    e.aim = Math.atan2(e.beam.dy, Math.abs(e.beam.dx));

    if (e.state === 'idle') {
      if (Math.hypot(hero.x - e.x, hero.y - e.y) < e.stats.range && m._ask(e)) {
        m._sound('laserCharge', e.x, 0.5);
        m._go(e, 'warn');
      }
    } else if (e.state === 'warn') {
      e.charge = clamp(e.t / warn, 0, 1);
      if (e.t >= warn) {
        e.charge = 0;
        e.strike = 1;
        const { x, y, dx, dy } = e.beam;
        m._shoot('beam', { x, y, z: 0.12 }, { x: dx, y: dy }, { damage: e.stats.damage, length: e.stats.range, life: 0.24, owner: e });
        m._sound('laser', e.x, 0.7);
        const length = m._reach(e.beam, e.stats.range);
        m._emit('priceTag', { x: x + dx * length, y: y + dy * length, z: 0.4, vx: -dx * 1.5, vy: 1.6, spread: 1.2, count: 3 });
        m._go(e, 'attack');
      }
    } else if (e.state === 'attack' && e.t > 0.26) {
      e.strike = 0;
      m._tire(e);
      m._go(e, 'idle');
    }
  },

  // Rolls. If nobody deals with it, there are two.
  interest(m, e, dt, hero) {
    if (e.state === 'enter') {
      m._dropIn(e, dt, 'roll');
      return;
    }
    const dx = hero.x - e.x;
    let target = 0;
    if (e.state === 'roll') {
      const wanted = Math.sign(dx) || e.facing;
      // Heavy: it notices late that he is behind it
      if (wanted !== e.facing && (Math.abs(dx) > 1.8 || Math.abs(e.vx) < 0.4)) e.facing = wanted;
      target = e.facing * e.stats.speed * (1 + 0.16 * e.generation);
      if (Math.abs(dx) > m.view.half * 2 + 3) target = 0;
      if (m.onScreen(e, 0)) e.ignored += dt;
      if (e.ignored > e.stats.double && e.generation < 2 && e.onGround && m._count('interest') < MAX_INTEREST) m._go(e, 'warn');
    } else {
      e.charge = clamp(e.t / e.stats.warn, 0, 1);
      if (e.t >= e.stats.warn) {
        m._double(e);
        return;
      }
    }
    e.vx = approach(e.vx, target, (e.onGround ? 7.5 : 1.5) * dt);
    const speed = e.vx;
    m._fall(e, dt);
    if (e.hitWall) {
      e.vx = -speed * 0.7;
      e.facing = -e.facing;
      m._emit('spark', { x: e.x - e.facing * e.w * 0.5, y: e.y + 0.4, z: 0.2, vx: e.facing * 2, vy: 1.5, spread: 2, count: 6 });
    }
  },
};

// ================================================================ manager
export class EnemyManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.active = [];
    this.view = { left: -8, right: 8, top: 6, bottom: -1, half: 8, x: 0 };
    this.group = new THREE.Group();
    this.group.name = 'enemies';
    if (ctx.scene) ctx.scene.add(this.group);

    this._rng = new Rng(2210);
    this._shelves = new Map(ENEMY_TYPES.map((type) => [type, []]));
    this._waves = [];
    this._queue = [];
    this._tokens = 0;
    this._tokenRest = 0;
    this._blasts = 0;
    this._dry = 0;
    this._serial = 0;
    this._threats = [];
    this._copy = [];
    this._flight = { x: 0, y: 0 };
    this._look = new THREE.Vector3();
    this._labels = Object.fromEntries(ENEMY_TYPES.map((type) => [type, phrases(type)]));
    this._state = {};

    this._lineGeometry = taperTube([[0, 0, 0], [1, 0, 0]], 0.009, 6, { linear: true, caps: false });
    this._lines = [];
  }

  // Machines that have been announced but are not here yet
  get pending() {
    return this._queue.length;
  }

  // ---------------------------------------------------------------- stock
  async prewarm() {
    const made = [];
    for (const type of ENEMY_TYPES) {
      const shelf = this._shelves.get(type);
      while (shelf.length < STOCK[type]) {
        const model = this._build(type);
        shelf.push(model);
        made.push(model);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    this._line(0).visible = false;
    if (made.length && this.ctx.pipeline) await this.ctx.pipeline.precompile(this.group);
  }

  _build(type) {
    const model = createEnemyModel(type, this.ctx.mats, this.ctx.textures || this.ctx.mats.textures);
    model.root.visible = false;
    this.group.add(model.root);
    return model;
  }

  // ---------------------------------------------------------------- waves
  loadWaves(waves, { fromX } = {}) {
    const hero = this.ctx.hero;
    const x = fromX ?? (hero ? hero.x : -Infinity);
    this._waves = [];
    this._queue.length = 0;
    for (const wave of waves || []) {
      const passed = wave.triggerX > -900 && wave.triggerX < x - 0.5;
      const spawns = passed ? wave.spawns.filter((s) => s.x > x + 6) : wave.spawns;
      if (spawns.length) this._waves.push({ id: wave.id, triggerX: wave.triggerX, delay: wave.delay || 0, spawns });
    }
  }

  _stepWaves(dt) {
    const hero = this.ctx.hero;
    for (let i = this._waves.length - 1; i >= 0; i--) {
      const wave = this._waves[i];
      if (hero.x < wave.triggerX) continue;
      this._waves.splice(i, 1);
      for (const s of wave.spawns) this._queue.push({ wait: wave.delay + (s.delay || 0), spawn: s });
      this._event('waveStart', { id: wave.id });
    }
    for (let i = this._queue.length - 1; i >= 0; i--) {
      const item = this._queue[i];
      item.wait -= dt;
      if (item.wait > 0 || this.active.length >= MAX_ACTIVE) continue;
      this._queue.splice(i, 1);
      const { type, x, y, opts } = item.spawn;
      this.spawn(type, x, y, opts || {});
    }
  }

  spawn(type, x, y, options = {}) {
    const stats = STATS[type];
    if (!stats) {
      console.warn(`EnemyManager: no machine called "${type}"`);
      return null;
    }
    if (this.active.length >= MAX_ACTIVE) return null;
    this._see();
    const rng = this._rng;
    const view = this.view;
    const hero = this.ctx.hero;
    const generation = options.generation || 0;
    const size = type === 'interest' ? 1 + generation * 0.1 : 1;
    const model = this._shelves.get(type).pop() || this._build(type);
    const facing = hero && hero.x > x ? 1 : -1;

    const e = {
      id: ++this._serial,
      type, stats, model, options,
      x, y, z: rng.range(-0.14, 0.14), vx: options.vx || 0, vy: options.vy || 0,
      w: stats.w * size, h: stats.h * size, size,
      onGround: false, dropThrough: false, stepUp: 0.36,
      facing, hp: stats.hp, maxHp: stats.hp, alive: true, dead: false,
      state: 'enter', t: 0, age: 0, rest: rng.range(0.15, 0.9),
      anchor: { x, y }, seed: rng.range(0, 40),
      aim: 0, angle: 0, charge: 0, strike: 0, shield: 1, jolt: 0, flash: 0,
      token: false, turning: 0, plan: 'slam', struck: false, guard: stats.guard || 0,
      bite: 0, ignored: 0, generation, side: 1, hitWall: false, stopTrail: null,
      beam: { x, y, dx: facing, dy: 0 },
    };

    if (stats.flies) {
      const from = options.from || (hero && x < hero.x ? 'left' : 'right');
      if (!options.instant) {
        if (from === 'left' || from === 'back' || from === 'behind') e.x = Math.min(x, view.left - 1.4);
        else if (from === 'right' || from === 'front') e.x = Math.max(x, view.right + 1.4);
        else e.y = Math.max(y, view.top + 1.2);
        if (from === 'left' || from === 'right') e.y = y + rng.range(0.2, 1.2);
      }
    } else {
      const physics = this.ctx.physics;
      const ground = physics ? physics.groundAt(x, y + 0.35) : y;
      if (ground !== null && Math.abs(ground - y) < 1.2) e.anchor.y = ground;
      if (options.instant) {
        e.state = { bailiff: 'walk', clamp: 'scuttle', appraiser: 'idle', interest: 'roll' }[type];
      } else {
        const visible = x > view.left - 0.8 && x < view.right + 0.8;
        e.y = visible ? Math.max(e.anchor.y + 3, view.top + 0.8) : e.anchor.y;
        e.vy = visible ? -5 : 0;
        e.onGround = !visible;
      }
    }

    model.reset(facing, e.seed);
    model.root.scale.setScalar(size);
    model.root.position.set(e.x, e.y, e.z);
    model.root.visible = true;
    this._pose(e, 0, 0);
    this.active.push(e);
    this._event('enemySpawn', { type, x: e.x, y: e.y });
    return e;
  }

  // ---------------------------------------------------------------- what is in the picture
  _see() {
    const view = this.view;
    const camera = this.ctx.camera;
    const hero = this.ctx.hero;
    if (!camera || !camera.isPerspectiveCamera) {
      const x = hero ? hero.x : 0;
      const y = hero ? hero.y : 0;
      Object.assign(view, { left: x - 7, right: x + 7, top: y + 5, bottom: y - 2, half: 7, x });
      return;
    }
    const depth = Math.max(4, camera.position.z);
    const halfH = (Math.tan(camera.fov * DEG * 0.5) * depth) / (camera.zoom || 1);
    const halfW = halfH * camera.aspect;
    const look = camera.getWorldDirection(this._look);
    const slant = look.z < -0.25 ? depth / -look.z : 0;
    const cx = camera.position.x + look.x * slant;
    const cy = camera.position.y + look.y * slant;
    view.x = cx;
    view.left = cx - halfW;
    view.right = cx + halfW;
    view.top = cy + halfH;
    view.bottom = cy - halfH;
    view.half = clamp(halfW, 3.4, 11);
  }

  onScreen(e, margin = 0) {
    const { left, right, top, bottom } = this.view;
    return e.x > left - margin && e.x < right + margin && e.y < top + margin && e.y + e.h > bottom - margin;
  }

  // ---------------------------------------------------------------- simulation
  step(dt) {
    const hero = this.ctx.hero;
    if (!hero || dt <= 0) return;
    this._see();
    this._tokenRest = Math.max(0, this._tokenRest - dt);
    this._blasts = Math.max(0, this._blasts - dt * 9);
    this._stepWaves(dt);

    const physics = this.ctx.physics;
    const killY = physics ? physics.killY : -20;
    const count = this.active.length;
    for (let i = 0; i < count; i++) {
      const e = this.active[i];
      if (!e || !e.alive) continue;
      // Those further along the road wait for him.
      if (e.x > this.view.right + 9 && e.state !== 'enter' && e.state !== 'dive') continue;
      e.t += dt;
      e.age += dt;
      if (e.rest > 0) e.rest -= dt;
      e.jolt = Math.max(0, e.jolt - dt * 8);
      BRAINS[e.type](this, e, dt, hero);
      if (!e.alive) continue;
      if (e.state !== 'latched') {
        const behind = e.x < this.view.left - 8 && e.x < hero.x - 6;
        if (behind || e.y < killY - 2) {
          this._discard(e);
          continue;
        }
      }
      if (CONTACT.has(e.type)) this._touch(e, hero);
    }
    this._sweep();
  }

  _touch(e, hero) {
    if (hero.invulnerable || hero.scripted || e.state === 'enter' || e.state === 'stun') return;
    if (e.type === 'bailiff' && hero.isSliding) return;         // between his legs, and gone
    const box = { x: e.x, y: e.y + e.h * 0.08, w: e.w * 0.74, h: e.h * 0.8 };
    if (overlapBox(box, hero.body)) hero.damage(e.stats.damage, e.x);
  }

  _go(e, state) {
    e.state = state;
    e.t = 0;
    if (!BUSY.has(state)) {
      this._return(e);
      e.charge = 0;
    }
  }

  // May I? Only a few are allowed to attack at a time, and only where he can see them.
  _ask(e) {
    const hero = this.ctx.hero;
    if (e.rest > 0 || this._tokens >= MAX_TOKENS || this._tokenRest > 0) return false;
    if (!hero.alive || hero.scripted || hero.isSpecial || !this.onScreen(e, 0.1)) return false;
    e.token = true;
    this._tokens++;
    this._tokenRest = TOKEN_GAP;
    return true;
  }

  _return(e) {
    if (!e.token) return;
    e.token = false;
    this._tokens = Math.max(0, this._tokens - 1);
  }

  _tire(e) {
    e.rest = e.stats.rest * this._rng.range(0.8, 1.35);
  }

  // Offset of a machine from its place in the shared pattern.
  _formation(e) {
    const { formation, slot = 0, count = 1 } = e.options;
    const out = this._flight;
    const t = e.age;
    out.x = 0;
    switch (formation) {
      case 'circle':
      case 'ring':
      case 'orbit': {
        const a = t * 1.9 + (slot / Math.max(1, count)) * TAU;
        out.x = Math.cos(a) * 0.8;
        out.y = Math.sin(a) * 0.55;
        break;
      }
      case 'wave':
      case 'sine':
      case 'snake':
        out.y = Math.sin(t * 2.5 - slot * 0.8) * 0.65;
        break;
      case 'v':
      case 'line':
      case 'column':
      case 'stack':
        out.x = Math.sin(t * 0.9) * 0.4;
        out.y = Math.sin(t * 1.9) * 0.34;
        break;
      default:
        out.x = Math.sin(t * 0.8 + e.seed) * 0.28;
        out.y = Math.sin(t * 1.7 + e.seed * 1.7) * 0.36;
    }
    return out;
  }

  // ---------------------------------------------------------------- ground work
  _fall(e, dt) {
    const physics = this.ctx.physics;
    e.vy = Math.max(-20, e.vy - GRAVITY * dt);
    e.hitWall = false;
    if (!physics) return false;
    const result = physics.moveBody(e, dt);
    e.hitWall = !!result.hitX;
    return !!result.landed;
  }

  // Delivered from above. The lender does not use doors, it collects them.
  _dropIn(e, dt, next) {
    if (e.onGround && e.y <= e.anchor.y + 0.001) {
      this._go(e, next);
      return;
    }
    e.vy = Math.max(-19, e.vy - GRAVITY * dt);
    e.y += e.vy * dt;
    if (e.y > e.anchor.y) return;
    e.y = e.anchor.y;
    e.vy = 0;
    e.onGround = true;
    const heavy = e.type === 'bailiff';
    this._dust(e.x, e.y, heavy ? 14 : 7);
    this._sound('enemyDrop', e.x, heavy ? 0.9 : 0.5);
    if (heavy && this.ctx.rig) this.ctx.rig.shake(0.22);
    this._go(e, next);
  }

  _floorAhead(e, direction) {
    const physics = this.ctx.physics;
    if (!physics) return true;
    const ground = physics.groundAt(e.x + direction * (e.w * 0.5 + 0.25), e.y + 0.45);
    return ground !== null && ground > e.y - 0.55;
  }

  _slam(e, hero) {
    const x = e.x + e.facing * 1.35;
    const box = { x, y: e.y, w: 1.5, h: 1.3 };
    if (overlapBox(box, hero.body)) hero.damage(e.stats.damage, e.x);
    this._shoot('wave', { x: x + e.facing * 0.4, y: e.y, z: 0 }, { x: e.facing * 7.4, y: 0 }, { damage: e.stats.damage, life: 0.8, owner: e });
    this._sound('stamp', x, 1);
    this._dust(x, e.y, 16);
    this._emit('notice', { x, y: e.y + 0.5, z: 0.3, vy: 3.4, spread: 2.6, count: 4 });
    const { rig, fx } = this.ctx;
    if (rig) rig.shake(0.34);
    if (fx) fx.impact(x, e.y + 0.05, 0, 1, 'stone');
  }

  _throwOff(e, hero) {
    if (!e.alive || e.state !== 'latched') return;
    e.vx = -hero.facing * 4.5;
    e.vy = 6.5;
    e.y = hero.y + 0.25;
    e.z = 0;
    e.onGround = false;
    this._go(e, 'thrown');
    this.hit(e, 1, hero.x, 'blast');
  }

  _double(e) {
    e.generation++;
    e.ignored = 0;
    e.hp = e.maxHp;
    e.size = 1 + e.generation * 0.1;
    e.w = e.stats.w * e.size;
    e.h = e.stats.h * e.size;
    e.model.root.scale.setScalar(e.size);
    const away = e.facing;
    e.vx = away * 4.2;
    e.vy = 5;
    e.onGround = false;
    this._go(e, 'roll');
    const twin = this.spawn('interest', e.x, e.y + 0.02, { instant: true, generation: e.generation, vx: -away * 2.6, vy: 7, drop: false });
    if (twin) twin.ignored = this._rng.range(-1.2, 0);
    this._sound('split', e.x, 0.8);
    const { fx, pipeline } = this.ctx;
    if (fx) fx.impact(e.x, e.y + 0.5, 0, 1, 'energy');
    if (pipeline) pipeline.flashLight({ x: e.x, y: e.y + 0.6, z: 1 }, '#b07aff', 70, 0.3);
    this._emit('spark', { x: e.x, y: e.y + 0.5, z: 0.2, vy: 2, spread: 5, count: 16, color: '#c89aff' });
    this._event('interestDoubled', { x: e.x, y: e.y, generation: e.generation });
  }

  // A dive that has arrived.
  _detonate(e, x, y) {
    const hero = this.ctx.hero;
    this._discard(e);
    this._explode(x, y, 1.45, 'blast');
    if (this.ctx.rig) this.ctx.rig.shake(0.24);
    this._emit('notice', { x, y: y + 0.3, z: 0.3, vy: 4, spread: 3, count: 4 });
    if (hero && !hero.invulnerable && circleBox(x, y, 0.95, hero.body)) hero.damage(e.stats.damage, x);
    this.hitCircle(x, y, 1.1, 2, 'blast');
  }

  // ---------------------------------------------------------------- being hit
  hit(e, damage = 1, fromX = e ? e.x : 0, kind = 'shot') {
    if (!e || !e.alive) return true;
    const side = Math.sign(fromX - e.x) || -e.facing;
    const cx = e.x;
    const cy = e.y + e.h * 0.55;
    let amount = damage;

    if (e.type === 'bailiff' && kind === 'shot') {
      const hero = this.ctx.hero;
      const frontal = side === e.facing;
      if (frontal && e.shield > 0.5 && !(hero && hero.isSliding)) {
        e.jolt = 1;
        e.guard -= damage;
        if (e.guard <= 0) this._breakGuard(e);
        return false;
      }
      if (!frontal) amount *= 2;
    }

    e.hp -= amount;
    e.flash = 1;
    e.ignored = 0;
    this._event('enemyHit', { type: e.type, x: cx, y: cy, damage: amount, kind });
    if (e.hp <= 0) {
      this._defeat(e, kind, side);
      return true;
    }
    // Pushed back a little; the heavy ones only blink
    if (e.type === 'reminder') {
      e.anchor.x -= side * 0.22;
      e.x -= side * 0.1;
    } else if (e.type === 'interest') {
      e.vx -= side * 1.5;
      if (e.state === 'warn') this._go(e, 'roll');
    } else if (e.type === 'clamp' && e.state !== 'latched') {
      e.vx -= side * 1.2;
    }
    return true;
  }

  _breakGuard(e) {
    this._go(e, 'stun');
    e.shield = 0;
    e.vx = -e.facing * 2;
    this._sound('shieldBreak', e.x, 0.9);
    this._emit('spark', { x: e.x + e.facing * 0.8, y: e.y + 1.2, z: 0.3, vx: e.facing * 2, vy: 3, spread: 5, count: 22 });
    const { rig, time } = this.ctx;
    if (rig) rig.shake(0.2);
    if (time) time.hitstop(0.04);
    this._event('shieldBreak', { x: e.x, y: e.y + 1.2 });
  }

  hitCircle(x, y, r, damage = 1, kind = 'blast') {
    const list = this._copy.length ? [] : this._copy;     // may be called from within itself
    for (const e of this.active) {
      if (e.alive && circleBox(x, y, r, e)) list.push(e);
    }
    const hits = list.length;
    for (const e of list) this.hit(e, damage, x, kind);
    list.length = 0;
    return hits;
  }

  _defeat(e, kind, side) {
    const x = e.x;
    const y = e.y + e.h * 0.5;
    const points = Math.round(e.stats.points * (1 + e.generation * 0.5));
    this._discard(e);
    this._explode(x, y, e.stats.blast * e.size, kind);

    const crowded = this._blasts > 5;
    if (!crowded) {
      this._emit(e.type === 'appraiser' ? 'priceTag' : 'notice', { x, y, z: 0.3, vx: -side * 1.4, vy: 3.2, spread: 2.4, count: e.type === 'bailiff' ? 8 : 3 });
      this._emit('spark', { x, y, z: 0.2, vx: -side * 3, vy: 2, spread: 6, count: 10 });
    }
    const { hero, rig, time } = this.ctx;
    if (rig) rig.shake(e.type === 'bailiff' ? 0.4 : 0.12);
    if (time && e.type === 'bailiff' && kind !== 'crack') time.hitstop(0.06);
    if (hero && kind !== 'crack') hero.addMeter(METER_PER_KILL * (e.type === 'bailiff' ? 3 : 1));
    this._leaveSomething(e, x, y);
    const labels = this._labels[e.type];
    this._event('enemyDown', {
      type: e.type, x, y, points, kind,
      label: labels.length ? labels[e.id % labels.length] : '',
    });
  }

  // Twenty machines going up together need one bang each, not twenty full sets of debris.
  _explode(x, y, size, kind) {
    const fx = this.ctx.fx;
    this._blasts += 1;
    if (!fx) return;
    const crowded = this._blasts > 5;
    fx.explode(x, y, 0, size, { debris: crowded ? 2 : kind === 'crack' ? 4 : 7, silent: this._blasts > 9 });
  }

  _leaveSomething(e, x, y) {
    const { arsenal, hero } = this.ctx;
    if (!arsenal || e.options.drop === false) return;
    if (typeof e.options.drop === 'string') {
      arsenal.spawnPickup(e.options.drop, x, y, { pop: true });
      return;
    }
    if (arsenal.pickups.length >= 4) return;
    this._dry++;
    const hurt = hero && hero.health <= hero.maxHealth * 0.4;
    const chance = e.stats.chance * (hurt ? 1.8 : 1) + Math.max(0, this._dry - 12) * 0.03;
    if (this._rng.next() > chance) return;
    this._dry = 0;
    const type = hurt && this._rng.next() < 0.65 ? 'sandwich' : this._rng.pick(DROPS);
    arsenal.spawnPickup(type, x, y, { pop: true });
  }

  // Off the field without a word. The list is tidied at the end of the step.
  _discard(e) {
    if (!e.alive) return;
    const wasLatched = e.state === 'latched';
    e.alive = false;
    e.dead = true;
    this._return(e);
    if (e.stopTrail) e.stopTrail();
    e.stopTrail = null;
    e.model.root.visible = false;
    if (wasLatched && this.ctx.hero) this.ctx.hero.detachClamp();
  }

  _sweep() {
    const list = this.active;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.alive) continue;
      list[i] = list[list.length - 1];
      list.pop();
      if (!e.model) continue;
      e.model.setFlash(0);
      this._shelves.get(e.type).push(e.model);
      e.model = null;
    }
  }

  clear() {
    for (const e of this.active) this._discard(e);
    this._sweep();
    this._waves = [];
    this._queue.length = 0;
    this._tokens = 0;
    this._tokenRest = 0;
    this._blasts = 0;
    this._threats.length = 0;
    for (const line of this._lines) line.visible = false;
  }

  // ---------------------------------------------------------------- questions
  aliveCount() {
    let count = 0;
    for (const e of this.active) if (e.alive) count++;
    return count;
  }

  _count(type) {
    let count = 0;
    for (const e of this.active) if (e.alive && e.type === type) count++;
    return count;
  }

  nearest(x, y, range = Infinity, filter = null) {
    let best = null;
    let nearest = range;
    for (const e of this.active) {
      if (!e.alive || e.state === 'latched' || !this.onScreen(e, 1)) continue;
      const distance = Math.hypot(e.x - x, e.y + e.h * 0.5 - y);
      if (distance >= nearest || (filter && !filter(e))) continue;
      nearest = distance;
      best = e;
    }
    return best;
  }

  threats(x, y, range = 9) {
    const out = this._threats;
    out.length = 0;
    for (const e of this.active) {
      if (!e.alive || e.state === 'latched') continue;
      const distance = Math.hypot(e.x - x, e.y + e.h * 0.5 - y);
      const aiming = e.type === 'appraiser' && e.state === 'warn';
      if (distance > range && !aiming) continue;
      let eta = Infinity;
      if (e.state === 'warn' && e.type !== 'interest') eta = Math.max(0, e.stats.warn - e.t);
      else if (e.state === 'attack') eta = 0;
      else if (e.state === 'dive' || e.state === 'leap') eta = distance / Math.max(1, Math.hypot(e.vx, e.vy));
      out.push({
        enemy: e, type: e.type, state: e.state, x: e.x, y: e.y, w: e.w, h: e.h, vx: e.vx, vy: e.vy, distance, eta,
        contact: CONTACT.has(e.type) || e.state === 'dive' || e.state === 'leap',
        slideUnder: e.type === 'bailiff',
        guarded: e.type === 'bailiff' && e.shield > 0.5,
        beam: aiming ? e.beam : null,
      });
    }
    out.sort((a, b) => a.distance - b.distance);
    return out;
  }

  // ---------------------------------------------------------------- frame
  update(dt, time) {
    this._sweep();
    const now = typeof time === 'number' ? time : time.now;
    let lines = 0;
    for (const e of this.active) {
      e.flash = Math.max(0, e.flash - dt * 9);
      e.model.setFlash(e.flash * 0.85);
      e.model.root.position.set(e.x, e.y, e.z);
      this._pose(e, dt, now);
      if (e.type === 'appraiser' && e.state === 'warn') this._aimLine(this._line(lines++), e, now);
    }
    for (let i = lines; i < this._lines.length; i++) this._lines[i].visible = false;
  }

  _pose(e, dt, now) {
    const s = this._state;
    s.mode = e.state;
    s.vx = e.vx;
    s.vy = e.vy;
    s.facing = e.facing;
    s.aim = e.aim;
    s.charge = e.charge;
    s.strike = e.strike;
    s.shield = e.shield;
    s.jolt = e.jolt;
    s.generation = e.generation;
    s.onGround = e.onGround;
    e.model.pose(s, dt, now);
  }

  _line(index) {
    let line = this._lines[index];
    if (!line) {
      line = new THREE.Mesh(this._lineGeometry, this.ctx.mats.neon('#ff3a48', 3));
      line.castShadow = false;
      line.receiveShadow = false;
      line.frustumCulled = false;
      this._lines.push(line);
      this.group.add(line);
    }
    line.visible = true;
    return line;
  }

  // Thin while it measures, then thick and flickering: that is the moment to be elsewhere.
  _aimLine(line, e, now) {
    const { x, y, dx, dy } = e.beam;
    const k = clamp(e.t / e.stats.warn, 0, 1);
    const locked = k > 0.72;
    const length = this._reach(e.beam, e.stats.range) * smoothstep(0, 0.22, k);
    const thick = locked ? (Math.sin(now * 70) > 0 ? 2.4 : 0.9) : 0.6 + 0.5 * k;
    line.position.set(x, y, 0.12);
    line.rotation.set(0, 0, Math.atan2(dy, dx));
    line.scale.set(Math.max(0.01, length), thick, thick);
  }

  _reach(beam, range) {
    const physics = this.ctx.physics;
    const wall = physics ? physics.raycast(beam.x, beam.y, beam.x + beam.dx * range, beam.y + beam.dy * range) : null;
    return wall ? Math.max(0.1, range * wall.t) : range;
  }

  // ---------------------------------------------------------------- small services
  _shoot(kind, position, velocity, options) {
    if (this.ctx.arsenal) this.ctx.arsenal.fireEnemy(kind, position, velocity, options);
  }

  _dust(x, y, count) {
    this._emit('dust', { x, y: y + 0.06, z: 0.3, vy: 0.6, spread: 2.6, count, size: 0.5 });
  }

  _emit(type, options) {
    if (this.ctx.particles) this.ctx.particles.emit(type, options);
  }

  _sound(name, x, gain = 1) {
    if (this.ctx.audio) this.ctx.audio.sfx(name, { x, gain });
  }

  _event(name, payload) {
    if (this.ctx.bus) this.ctx.bus.emit(name, payload);
  }
}