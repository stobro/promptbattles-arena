// HOME BY SIX — power-ups, each a real little object.
//
//   coffee     a steaming thermos: Second Wind (rapid fire)
//   ibuprofen  a rattling bottle: a small heal
//   sandwich   foil-wrapped, from home: a big heal
//   overtime   an approved overtime slip: time-and-a-half on the score
//   drawing    the kid's crayon drawing: BEST DAD takes one hit for him
//   nozzle     the wide-pattern nozzle: three-way shots
//   lumbar     a lumbar charge cell: fills the special meter
//
// Contract:
//   * spawn(type, x, y, {vx, vy, fromDrop}): (x, y) is the centre of the hovering item. A drop
//     pops out, falls, settles above the ground and expires after a while; placed items stay.
//   * dropFrom(x, y, enemyType) rolls ENEMY_DEFS[type].drops (an array of types, of
//     [type, chance] pairs or of {type, chance}, or an object {type: chance}) and spawns at most
//     one item. Call it from the enemy's death; nothing here listens for kills.
//   * Collecting applies the effect to game.player and emits 'pickup'
//     {type, x, y, label, toast, color}; sound, score and the HUD toast follow that event.
//   * buildPickupModel(type) returns the bare model (about half a metre tall, centred).

import * as THREE from 'three';
import { CFG, PICKUP_DEFS, ENEMY_DEFS } from '../data/config.js';
import { TOASTS } from '../data/story.js';
import { TAU } from '../core/engine.js';
import { labelTexture, makeCanvasTexture } from '../render/textures.js';
import { MAT, makePBR, makeGlow } from '../render/materials.js';
import { lathe, ellipsoid, cylinder, torusArc, roundedBox, ribbedCylinder, extrudeShape, deform, scaleUV, mergeGeos, mesh, pivot } from '../render/geo.js';
import { circleBox } from '../systems/physics.js';

const PI = Math.PI;
const HALF_PI = Math.PI / 2;
const HOVER = 0.9;
const MAGNET = 2.7;
const COLLECT_R = 0.5;
const DROP_LIFE = 10;
const SCALE = 1.25;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

function at(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)));
  return geo;
}

let _pm = null;
function PM() {
  if (_pm) return _pm;
  const pill = labelTexture('IBUPROFEN', { w: 256, h: 128, bg: '#f28a1a', fg: '#ffffff', sub: '200 mg · FOR THE BACK', border: 4 });
  pill.wrapS = THREE.RepeatWrapping;
  pill.repeat.set(2, 1);
  pill.needsUpdate = true;
  _pm = {
    enamel: makePBR({ color: 0x2f6b4f, roughness: 0.4, metalness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
    capRed: makePBR({ color: 0xd9342b, roughness: 0.5 }),
    pillLabel: makePBR({ map: pill, roughness: 0.7 }),
    bread: makePBR({ color: 0xd9a868, roughness: 0.9 }),
    lettuce: makePBR({ color: 0x6fae4a, roughness: 0.6 }),
    ham: makePBR({ color: 0xe88a8a, roughness: 0.6 }),
    foil: makePBR({ color: 0xdfe3ea, roughness: 0.3, metalness: 1 }),
    slip: makePBR({
      map: labelTexture('OVERTIME\n×1.5', { w: 256, h: 320, bg: '#ffd7e2', fg: '#b3123c', border: 8, sub: 'APPROVED · M.M.W.' }),
      roughness: 0.9, side: THREE.DoubleSide
    }),
    tape: makePBR({ color: 0xf4ecc8, roughness: 0.4, transparent: true, opacity: 0.8 })
  };
  return _pm;
}

const MAKERS = {
  coffee(add) {
    const M = PM();
    add(M.enamel, lathe([[0, -0.27], [0.1, -0.27], [0.115, -0.24], [0.115, 0.08], [0.1, 0.12], [0.1, 0.15], [0, 0.15]], 20));
    add(MAT.chrome, at(torusArc(0.117, 0.012, TAU, 24, 6), 0, -0.2, 0, HALF_PI));
    add(MAT.chrome, at(torusArc(0.117, 0.012, TAU, 24, 6), 0, 0.05, 0, HALF_PI));
    add(MAT.steel, lathe([[0, 0.15], [0.108, 0.15], [0.112, 0.17], [0.1, 0.29], [0.06, 0.31], [0, 0.31]], 20));
    add(MAT.steelDark, at(torusArc(0.085, 0.017, PI, 14, 6), 0.11, -0.07, 0, 0, 0, -HALF_PI));
    add(MAT.hazard, at(scaleUV(cylinder(0.117, 0.117, 0.06, 20, true), 6, 1), 0, -0.08, 0));
  },
  ibuprofen(add) {
    const M = PM();
    add(MAT.plastic, lathe([[0, -0.21], [0.12, -0.21], [0.135, -0.18], [0.135, 0.05], [0.085, 0.11], [0.085, 0.14], [0, 0.14]], 20));
    add(M.capRed, at(ribbedCylinder(0.1, 0.1, 4, 0.012, 18), 0, 0.185, 0));
    add(M.pillLabel, at(cylinder(0.138, 0.138, 0.17, 24, true), 0, -0.07, 0));
  },
  sandwich(add) {
    const M = PM();
    const tri = [[-0.25, -0.13], [0.25, -0.13], [-0.25, 0.2]];
    add(M.bread, at(extrudeShape(tri, 0.045, 0.012), 0, 0, 0.042));
    add(M.bread, at(extrudeShape(tri, 0.045, 0.012), 0, 0, -0.042));
    add(M.lettuce, at(extrudeShape(tri, 0.02, 0), 0.006, 0.004, 0.01, 0, 0, 0, 1.05, 1.05, 1));
    add(M.ham, at(extrudeShape(tri, 0.02, 0), 0, 0, -0.01, 0, 0, 0, 1.02, 1.02, 1));
    const foil = extrudeShape([[-0.275, -0.15], [0.29, -0.15], [0.07, 0.0], [-0.275, 0.07]], 0.17, 0.02);
    deform(foil, (v) => {
      const n = Math.sin(v.x * 37 + v.y * 23) * Math.cos(v.z * 41 + v.x * 17);
      v.x += n * 0.008;
      v.y += n * 0.01;
      v.z += Math.sin(v.x * 29 + v.y * 31) * 0.008;
    });
    add(M.foil, at(foil, 0, 0, 0, 0, 0, 0.25));
  },
  overtime(add) {
    const g = new THREE.PlaneGeometry(0.36, 0.46, 4, 6);
    deform(g, (v) => {
      v.z += Math.sin(v.y * 6 + 1) * 0.02 + v.x * v.x * 0.5;
    });
    add(PM().slip, g);
    add(MAT.steelDark, at(roundedBox(0.14, 0.06, 0.035, 0.012, 1), 0, 0.225, 0.01));
    add(MAT.chrome, at(torusArc(0.045, 0.008, PI, 12, 5), 0, 0.25, 0.01));
  },
  drawing(add) {
    const g = new THREE.PlaneGeometry(0.52, 0.39, 4, 4);
    deform(g, (v) => {
      v.z += Math.sin(v.x * 5) * 0.015 + v.y * v.y * 0.3;
    });
    add(MAT.kidDrawing, g);
    add(PM().tape, at(roundedBox(0.1, 0.035, 0.004, 0.001, 1), -0.2, 0.185, 0.03, 0, 0, 0.3));
    add(PM().tape, at(roundedBox(0.1, 0.035, 0.004, 0.001, 1), 0.2, 0.185, 0.03, 0, 0, -0.3));
  },
  nozzle(add) {
    add(MAT.steelDark, at(ribbedCylinder(0.085, 0.13, 3, 0.012, 16), 0, -0.19, 0));
    add(MAT.steel, at(cylinder(0.115, 0.115, 0.06, 6), 0, -0.1, 0));
    const fan = lathe([[0.07, -0.07], [0.085, -0.02], [0.23, 0.17], [0.235, 0.2], [0.2, 0.2], [0.05, 0.0], [0.05, -0.07]], 24);
    add(MAT.brass, at(fan, 0, 0, 0, 0, 0, 0, 1, 1, 0.42));
    for (const x of [-0.13, 0, 0.13]) add(MAT.glowYellow, at(ellipsoid(0.035, 0.022, 0.03, 8), x, 0.2, 0));
  },
  lumbar(add) {
    add(MAT.glowCyan, cylinder(0.07, 0.07, 0.3, 16));
    const cap = [[0, 0.14], [0.1, 0.14], [0.112, 0.16], [0.112, 0.22], [0.075, 0.26], [0, 0.26]];
    add(MAT.steelDark, lathe(cap, 18));
    add(MAT.steelDark, at(lathe(cap, 18), 0, 0, 0, PI, 0, 0));
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU;
      add(MAT.steel, at(cylinder(0.013, 0.013, 0.3, 6), Math.cos(a) * 0.098, 0, Math.sin(a) * 0.098));
    }
    add(MAT.brass, at(cylinder(0.035, 0.035, 0.04, 10), 0, 0.28, 0));
    add(MAT.hazard, at(scaleUV(cylinder(0.114, 0.114, 0.04, 18, true), 6, 1), 0, -0.19, 0));
  }
};

const TILT = { coffee: 0.12, ibuprofen: -0.2, sandwich: 0, overtime: 0.1, drawing: -0.08, nozzle: -0.6, lumbar: 0.3 };
const _parts = new Map();

function partsFor(type) {
  let list = _parts.get(type);
  if (list) return list;
  const by = new Map();
  const add = (mat, geo) => {
    const m = mat || MAT.steel;
    let l = by.get(m);
    if (!l) by.set(m, (l = []));
    l.push(geo);
  };
  (MAKERS[type] || MAKERS.lumbar)(add);
  list = [];
  by.forEach((geos, mat) => list.push({ geo: mergeGeos(geos), mat }));
  _parts.set(type, list);
  return list;
}

export function buildPickupModel(type) {
  const g = pivot('pickup:' + type);
  const list = partsFor(type);
  for (let i = 0; i < list.length; i++) {
    const lit = !list[i].mat.isMeshBasicMaterial;
    g.add(mesh(list[i].geo, list[i].mat, { cast: lit && !list[i].mat.transparent, receive: false }));
  }
  g.rotation.z = TILT[type] || 0;
  return g;
}

export const PICKUP_TYPES = Object.keys(MAKERS);

let _haloTex = null;
const _haloMats = new Map();
const _ringMats = new Map();
let _ringGeo = null;

function haloMat(hex) {
  let m = _haloMats.get(hex);
  if (m) return m;
  if (!_haloTex) {
    _haloTex = makeCanvasTexture(64, 64, (ctx, w) => {
      const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, w);
    }, { repeat: false });
  }
  m = new THREE.SpriteMaterial({ map: _haloTex, color: new THREE.Color(hex).multiplyScalar(1.3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  _haloMats.set(hex, m);
  return m;
}

function ringMat(hex) {
  let m = _ringMats.get(hex);
  if (!m) _ringMats.set(hex, (m = makeGlow(hex, 3)));
  return m;
}

// ENEMY_DEFS[type].drops in any of its shapes -> [{type, chance}]
function dropTable(def) {
  const out = [];
  if (!def) return out;
  const d = def.drops;
  const base = typeof def.dropChance === 'number' ? def.dropChance : 0.18;
  const push = (type, chance) => {
    if (PICKUP_DEFS[type] && chance > 0) out.push({ type, chance });
  };
  if (Array.isArray(d)) {
    let plain = 0;
    for (let i = 0; i < d.length; i++) if (typeof d[i] === 'string') plain++;
    for (let i = 0; i < d.length; i++) {
      const en = d[i];
      if (typeof en === 'string') push(en, base / Math.max(1, plain));
      else if (Array.isArray(en)) push(en[0], +en[1]);
      else if (en && typeof en === 'object') {
        const c = en.chance !== undefined ? en.chance : en.p !== undefined ? en.p : en.weight !== undefined ? en.weight : en.rate;
        push(en.type || en.id, +c);
      }
    }
  } else if (d && typeof d === 'object') {
    for (const k in d) push(k, +d[k]);
  }
  for (let i = 0; i < out.length; i++) if (out[i].chance > 1) out[i].chance /= 100;
  return out;
}

export class Pickups {
  constructor(game) {
    this.game = game;
    this.list = [];
    this._tables = {};
    this._t = 0;
  }

  _rand() {
    const r = this.game.rng;
    return r && typeof r.next === 'function' ? r.next() : Math.random();
  }

  // ---------------------------------------------------------------- spawning
  spawn(type, x, y, opts) {
    const def = PICKUP_DEFS[type];
    if (!def) return null;
    const o = opts || {};
    const scene = this.game.gfx && this.game.gfx.scene;
    const color = typeof def.color === 'number' ? def.color : 0xffe066;
    const group = pivot('pickup');
    const spin = pivot('spin');
    const model = buildPickupModel(type);
    spin.add(model);
    const halo = new THREE.Sprite(haloMat(color));
    halo.scale.setScalar(1.5);
    halo.renderOrder = 4;
    if (!_ringGeo) _ringGeo = torusArc(0.44, 0.012, TAU, 40, 6);
    const ring = mesh(_ringGeo, ringMat(color), { cast: false, receive: false });
    group.add(halo, spin, ring);
    group.scale.setScalar(SCALE);
    group.position.set(x, y, 0.1);
    if (scene) scene.add(group);
    const drop = !!o.fromDrop;
    const p = {
      type, def, color, x, y, vx: o.vx || 0, vy: o.vy || 0, alive: true, age: 0,
      drop, life: drop ? DROP_LIFE : Infinity, pulled: false, pullT: 0,
      group, spin, model, halo, ring, phase: this._rand() * TAU
    };
    this.list.push(p);
    return p;
  }

  dropFrom(x, y, enemyType) {
    let table = this._tables[enemyType];
    if (!table) table = this._tables[enemyType] = dropTable(ENEMY_DEFS && ENEMY_DEFS[enemyType]);
    if (!table.length) return null;
    const pl = this.game.player;
    const needy = pl && pl.hp <= 2;
    const r = this._rand();
    let acc = 0;
    for (let i = 0; i < table.length; i++) {
      const t = table[i];
      acc += t.chance * (needy && (t.type === 'ibuprofen' || t.type === 'sandwich') ? 2 : 1);
      if (r < acc) return this.spawn(t.type, x, y + 0.4, { vx: (this._rand() * 2 - 1) * 2, vy: 6.5, fromDrop: true });
    }
    return null;
  }

  _remove(p) {
    p.alive = false;
    if (p.group.parent) p.group.parent.remove(p.group);
  }

  clear() {
    for (let i = 0; i < this.list.length; i++) this._remove(this.list[i]);
    this.list.length = 0;
  }

  // ---------------------------------------------------------------- collecting
  _collect(p) {
    const g = this.game, pl = g.player, def = p.def;
    const v = typeof def.value === 'number' ? def.value : 0;
    switch (p.type) {
      case 'coffee': pl.givePower('rapid', def.duration); break;
      case 'nozzle': pl.givePower('spread', def.duration); break;
      case 'overtime': pl.givePower('overtime', def.duration); break;
      case 'drawing': pl.givePower('shield'); break;
      case 'ibuprofen': pl.heal(v > 0 ? v : 1); break;
      case 'sandwich': pl.heal(v > 0 ? v : 3); break;
      case 'lumbar': {
        const max = pl.specialMax > 0 ? pl.specialMax : 1;
        pl.chargeSpecial(v > 0 ? Math.min(v > max && max <= 1 ? v / 100 : v, max) : max * 0.5);
        break;
      }
      default:
    }
    const P = g.particles;
    if (P) {
      _p.set(p.x, p.y, 0.3);
      P.emit('ring', _p, { scale: 1.4, color: p.color });
      P.emit('glow', _p, { scale: 1.6, color: p.color });
      P.burst('spark', _p, 12, { color: p.color, spread: 0.6, gravity: 4 });
      if (p.type === 'coffee') P.burst('steam', _p, 6, { scale: 0.5 });
      if (p.type === 'overtime' || p.type === 'drawing') P.burst('paper', _p, 3, { spread: 0.8 });
    }
    if (g.gfx && typeof g.gfx.flashLight === 'function') g.gfx.flashLight(_p.set(p.x, p.y, 1), p.color, 14, 0.25);
    if (g.bus) {
      g.bus.emit('pickup', { type: p.type, x: p.x, y: p.y, label: def.label, toast: (TOASTS && TOASTS[p.type]) || def.label, color: p.color });
    }
    this._remove(p);
  }

  // ---------------------------------------------------------------- fixed step
  fixedUpdate(dt) {
    if (!(dt > 0)) return;
    const g = this.game, ph = g.physics, pl = g.player;
    const b = pl && pl.body ? pl.body : null;
    const can = !!b && pl.alive !== false && !pl.cinematic;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.alive) continue;
      p.age += dt;
      if (p.age > p.life) {
        if (g.particles) g.particles.burst('dust', _p.set(p.x, p.y, 0.1), 3, { scale: 0.6 });
        this._remove(p);
        continue;
      }
      if (p.drop && !p.pulled) {
        p.vy += CFG.GRAVITY * 0.6 * dt;
        p.vx *= Math.exp(-2 * dt);
        const nx = p.x + p.vx * dt;
        if (ph && ph.pointSolid(nx, p.y)) p.vx = -p.vx * 0.4;
        else p.x = nx;
        p.y += p.vy * dt;
        const gy = ph ? ph.groundYAt(p.x, p.y + 0.5) : -Infinity;
        if (gy > -1e8) {
          const floor = gy + HOVER;
          if (p.vy < 0 && p.y <= floor) {
            p.y = floor;
            p.vy = -p.vy * 0.35;
            if (Math.abs(p.vy) < 1.5) {
              p.vy = 0;
              p.drop = false;
            }
          }
        } else if (ph && p.y < ph.bounds.y0 - 2) {
          this._remove(p);
          continue;
        }
      }
      if (!can) continue;
      const cx = b.x, cy = b.y + b.h * 0.55;
      const dx = cx - p.x, dy = cy - p.y;
      const d = Math.hypot(dx, dy);
      if (!p.pulled && d < MAGNET && p.age > 0.25) p.pulled = true;
      if (p.pulled && d > 1e-4) {
        p.pullT += dt;
        const sp = Math.min(24, 6 + p.pullT * 40) * dt;
        const k = Math.min(1, sp / d);
        p.x += dx * k;
        p.y += dy * k;
      }
      if (circleBox(p.x, p.y, COLLECT_R, b)) this._collect(p);
    }
    let n = 0;
    for (let i = 0; i < list.length; i++) if (list[i].alive) list[n++] = list[i];
    list.length = n;
  }

  // ---------------------------------------------------------------- frame
  frame(dt, timeSec) {
    if (!(dt >= 0)) dt = 0;
    this._t = typeof timeSec === 'number' ? timeSec : this._t + dt;
    const t = this._t;
    const P = this.game.particles;
    const scene = this.game.gfx && this.game.gfx.scene;
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      if (!p.alive) continue;
      if (!p.group.parent && scene) scene.add(p.group);
      const bob = p.drop || p.pulled ? 0 : Math.sin(t * 2.4 + p.phase) * 0.09;
      p.group.position.set(p.x, p.y + bob, 0.1);
      const pop = Math.min(1, 0.3 + p.age * 5) * (p.pulled ? Math.max(0.5, 1 - p.pullT * 2) : 1);
      p.group.scale.setScalar(SCALE * pop);
      p.spin.rotation.y = t * (p.type === 'overtime' || p.type === 'drawing' ? 1.2 : 2.2) + p.phase;
      p.ring.rotation.set(HALF_PI + Math.sin(t * 1.3 + p.phase) * 0.5, t * 1.7 + p.phase, 0);
      const pulse = 1.4 + 0.2 * Math.sin(t * 5 + p.phase);
      p.halo.scale.setScalar(pulse);
      // the last seconds of a drop: it blinks
      const left = p.life - p.age;
      p.group.visible = !(left < 2.5 && Math.floor(t * (left < 1 ? 16 : 8)) % 2 === 0);

      if (p.type === 'ibuprofen') {
        const pl = this.game.player;
        const near = pl && pl.body ? Math.abs(pl.body.x - p.x) < 5 : false;
        p.model.rotation.z = (TILT.ibuprofen || 0) + (near ? Math.sin(t * 34) * 0.07 : 0);
      } else if (p.type === 'lumbar') {
        p.ring.scale.setScalar(1 + 0.12 * Math.sin(t * 8 + p.phase));
      } else if (p.type === 'coffee' && P && dt > 0 && p.group.visible) {
        P.stream('steam', _p.set(p.x, p.y + bob + 0.42, 0.1), 5, dt, { scale: 0.28, alpha: 0.8, spread: 0.3 });
      }
    }
  }

  dispose() {
    this.clear();
  }
}