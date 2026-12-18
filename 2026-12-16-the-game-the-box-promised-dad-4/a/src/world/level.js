// HOME BY SIX — turns a level record (src/data/levels.js) into the playable stage.
//
// load(levelId) builds the platform and wall meshes with their themed skins, hands the colliders to
// Physics, places the props, the destructibles (fuel tanks that chain-react, crates, Halcyon
// billboards) and the pickups, arms the wave, call and beat triggers, and sets the light rig and
// the backdrop theme. unload() takes it all away again.
//
// Conventions (see src/data/config.js and src/data/levels.js):
//   * destructibles[] entries are body-convention boxes: x = centre, y = BOTTOM of the hit box,
//     w, h, plus hp, maxHp, type, alive, chain, baseY (the ground it stands on) and z (depth).
//   * damageDestructible(d, amount) returns 'hit' | 'killed' | null (already gone).
//   * Triggers fire when the hero CROSSES them going right. After a trailer cut everything that
//     ends up more than WAVE_WINDOW behind him is skipped. Waves spawn through
//     game.enemies.spawnWave(wave, wave.at); calls through game.shift.startCall(id); beats are
//     emitted on the bus as 'beat' {id, x, y, level}.
//   * exitReached turns true once the hero is past exitX; the Game decides what happens then.
//   * groundYAt(x, fromY) is the walkable surface at x at or below fromY. Without fromY it looks
//     from a little above the hero's head, which is what falling debris wants.

import * as THREE from 'three';
import * as CONFIG from '../data/config.js';
import * as LV from '../data/levels.js';
import { RNG } from '../core/engine.js';
import { circleBox } from '../systems/physics.js';
import { MAT } from '../render/materials.js';
import { cylinder, mesh, pivot } from '../render/geo.js';
import { buildProp, buildPlatformBlock, buildRailing, buildLadder, buildTank, buildCrate, buildBillboard } from './props.js';

const SKINS = LV.SKINS || {};
const WINDOW = typeof LV.WAVE_WINDOW === 'number' ? LV.WAVE_WINDOW : 6;
const DEFAULT_SKIN = { front: 1.7, back: -4.2, rail: false };
const ONEWAY_H = 0.2;
const LADDER_Z = -0.42;
const CHAIN_INTERVAL = 0.17;
const CALL_GIVE_UP = 30;
const ANIM_RANGE = 70;

// Used unless the data files bring their own DESTRUCTIBLE_DEFS (same field names win).
const DESTRUCTIBLE_FALLBACK = {
  tank: { hp: 3, w: 1.9, h: 2.6, lift: 0, z: -1.25, size: 2.3, radius: 4.4, damage: 6, hurtRadius: 2.3, hurt: 1, score: 150, label: 'FUEL TANK' },
  crate: { hp: 2, w: 1.1, h: 1.1, lift: 0, z: -0.9, size: 0.6, radius: 0, damage: 0, score: 40, label: 'CRATE', drop: 0.45 },
  billboard: { hp: 4, w: 4.0, h: 2.6, lift: 2.2, z: -1.7, size: 1.3, radius: 0, damage: 0, score: 200, label: 'AD SPACE RECLAIMED', paper: 16 }
};

const CRATE_DROPS = ['ibuprofen', 'ibuprofen', 'coffee', 'lumbar', 'overtime'];

// Things that drift through the picture, per theme.
const AMBIENT = {
  esplanade: [{ preset: 'paper', rate: 1.1, from: 'above' }, { preset: 'leaf', rate: 0.5, from: 'above' }],
  stacks: [{ preset: 'ember', rate: 2.2, from: 'below' }],
  grid: [{ preset: 'bokeh', rate: 2.0, from: 'around' }, { preset: 'paper', rate: 0.5, from: 'above' }],
  arena: [{ preset: 'ember', rate: 3.0, from: 'below' }, { preset: 'paper', rate: 1.2, from: 'above' }]
};

const _p = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);

function defOf(type) {
  const ext = CONFIG.DESTRUCTIBLE_DEFS || LV.DESTRUCTIBLE_DEFS || null;
  return Object.assign({}, DESTRUCTIBLE_FALLBACK[type] || DESTRUCTIBLE_FALLBACK.crate, ext && ext[type]);
}

function findLevel(id) {
  if (id && typeof id === 'object') return id;
  const list = LV.LEVELS || [];
  if (typeof id === 'number') {
    const order = LV.STAGE_ORDER || [];
    id = order[id] !== undefined ? order[id] : list[id] ? list[id].id : id;
  }
  if (typeof LV.getLevel === 'function') {
    try {
      const r = LV.getLevel(id);
      if (r) return r;
    } catch (err) {
      /* fall through to the list */
    }
  }
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === id || list[i].theme === id) return list[i];
  }
  return null;
}

function setCast(root, on) {
  root.traverse((o) => {
    if (o.isMesh) o.castShadow = on && o.castShadow;
  });
}

export class Level {
  constructor(game) {
    this.game = game;
    this.data = null;
    this.id = null;
    this.theme = null;
    this.index = -1;
    this.length = 0;
    this.spawn = { x: 0, y: 0 };
    this.exitX = 0;
    this.bounds = { x0: 0, x1: 1, y0: -10, y1: 30 };
    this.beats = [];
    this.destructibles = [];
    this.props = [];
    this.root = null;
    this.exitReached = false;
    this.time = 0;

    this._waves = [];
    this._calls = [];
    this._marks = [];
    this._anim = [];
    this._emitters = [];
    this._pending = [];
    this._wrecks = [];
    this._owned = [];
    this._amb = [];
    this._rng = new RNG(6);
    this._depth = 0;
    this._refY = undefined;
    this._prevX = -Infinity;
    this._armed = false;
    this._staleX = NaN;
    this._staleY = NaN;
  }

  // ---------------------------------------------------------------- loading
  // levelId: a level id ('esplanade' | 'stacks' | 'grid' | 'arena'), a stage index, or a record.
  load(levelId, opts = {}) {
    const data = findLevel(levelId);
    if (!data) {
      console.warn('[level] unknown level "' + levelId + '"');
      return;
    }
    this.unload();
    const g = this.game;
    this.data = data;
    this.id = data.id;
    this.theme = data.theme || data.id;
    this.index = (LV.STAGE_ORDER || []).indexOf(data.id);
    this._rng = new RNG(1009 + Math.max(0, this.index) * 77);

    // bounds, spawn and exit
    const b = data.bounds;
    if (b) {
      this.bounds = { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 };
    } else {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const s of data.solids || []) {
        x0 = Math.min(x0, s.x);
        x1 = Math.max(x1, s.x + s.w);
        y0 = Math.min(y0, s.y);
        y1 = Math.max(y1, s.y + s.h);
      }
      if (x0 > x1) {
        x0 = 0;
        x1 = 1;
        y0 = 0;
        y1 = 1;
      }
      this.bounds = { x0, x1, y0: y0 - 12, y1: y1 + 30 };
    }
    this.length = typeof data.length === 'number' ? data.length : this.bounds.x1 - this.bounds.x0;
    this.spawn = data.spawn ? { x: data.spawn.x, y: data.spawn.y } : { x: this.bounds.x0 + 2, y: 0 };
    this.exitX = typeof data.exitX === 'number' ? data.exitX : this.bounds.x1 - 2;
    this.beats = data.beats || [];
    this.exitReached = false;
    this.time = 0;

    if (g.physics && typeof g.physics.setLevel === 'function') g.physics.setLevel(data);

    // the stage itself
    const root = pivot('level:' + data.id);
    this.root = root;
    if (g.gfx && g.gfx.scene) g.gfx.scene.add(root);
    this._buildBlocks(data, root);
    this._buildLadders(data, root);
    this._buildProps(data, root);
    this._buildDestructibles(data, root);

    // pickups
    if (g.pickups && typeof g.pickups.spawn === 'function') {
      const list = data.pickups || [];
      for (let i = 0; i < list.length; i++) g.pickups.spawn(list[i].type, list[i].x, list[i].y);
    }

    // triggers
    this._waves = (data.waves || []).filter((w) => typeof w.at === 'number').map((w) => ({ wave: w, at: w.at, fired: false }));
    this._waves.sort((a, b) => a.at - b.at);
    this._calls = (data.callAt || []).map((c) => ({ x: c.x, id: c.id, pending: false, done: false }));
    this._marks = (data.beats || []).map((bt) => ({ beat: bt, fired: false }));
    this._amb = (AMBIENT[this.theme] || []).map(() => 0);
    this._prevX = -Infinity;
    this._armed = false;
    const pb = g.player ? g.player.body || g.player : null;
    this._staleX = pb ? pb.x : NaN;
    this._staleY = pb ? pb.y : NaN;
    this._refY = undefined;

    // light and the deep layers
    if (g.gfx) {
      if (data.light && typeof g.gfx.setLightRig === 'function') g.gfx.setLightRig(data.light);
      if (typeof g.gfx.setShadowFocus === 'function') g.gfx.setShadowFocus(this.spawn.x, this.spawn.y);
    }
    if (g.backdrop && typeof g.backdrop.setTheme === 'function') {
      g.backdrop.setTheme(data.backdrop ? data : this.theme, { instant: opts.instant !== false });
    }
  }

  unload() {
    const g = this.game;
    const had = !!this.data;
    if (this.root && this.root.parent) this.root.parent.remove(this.root);
    for (let i = 0; i < this._owned.length; i++) this._owned[i].dispose();
    this.root = null;
    this._owned.length = 0;
    this.destructibles.length = 0;
    this.props.length = 0;
    this._waves = [];
    this._calls = [];
    this._marks = [];
    this._anim.length = 0;
    this._emitters.length = 0;
    this._pending.length = 0;
    this._wrecks.length = 0;
    this._depth = 0;
    this.beats = [];
    this.exitReached = false;
    if (had) {
      if (g.pickups && typeof g.pickups.clear === 'function') g.pickups.clear();
      if (g.physics && typeof g.physics.clear === 'function') g.physics.clear();
    }
    this.data = null;
    this.id = null;
    this.theme = null;
    this.index = -1;
  }

  // ---------------------------------------------------------------- construction
  _buildBlocks(data, root) {
    const solids = data.solids || [];
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (!(s.w > 0) || !(s.h > 0)) continue;
      const sk = SKINS[s.skin] || DEFAULT_SKIN;
      const d = Math.max(0.5, sk.front - sk.back);
      let block;
      try {
        block = buildPlatformBlock(s.w, s.h, d, s.skin || 'esplanade');
      } catch (err) {
        console.error('[level] could not build a block:', err);
        continue;
      }
      block.position.set(s.x + s.w / 2, s.y + s.h, (sk.front + sk.back) / 2);
      root.add(block);
      if (sk.rail && s.w >= 2.4) {
        const rail = buildRailing(Math.round((s.w - 0.4) * 2) / 2);
        rail.position.set(s.x + s.w / 2, s.y + s.h, sk.back + 0.28);
        root.add(rail);
      }
    }
    const oneway = data.oneway || [];
    for (let i = 0; i < oneway.length; i++) {
      const o = oneway[i];
      if (!(o.w > 0)) continue;
      const skin = o.skin || 'gantry';
      const sk = SKINS[skin] || { front: 1.0, back: -1.3, rail: false };
      let block;
      try {
        block = buildPlatformBlock(o.w, ONEWAY_H, Math.max(0.5, sk.front - sk.back), skin);
      } catch (err) {
        console.error('[level] could not build a platform:', err);
        continue;
      }
      block.position.set(o.x + o.w / 2, o.y, (sk.front + sk.back) / 2);
      root.add(block);
    }
  }

  // Ladder colliders get a ladder to look at, unless the layout already dresses them with a prop.
  _buildLadders(data, root) {
    const ladders = data.ladders || [];
    const props = data.props || [];
    for (let i = 0; i < ladders.length; i++) {
      const l = ladders[i];
      const y0 = Math.min(l.y0, l.y1), y1 = Math.max(l.y0, l.y1);
      let dressed = false;
      for (let k = 0; k < props.length; k++) {
        const p = props[k];
        if (p.type === 'ladder' && Math.abs(p.x - l.x) < 0.7 && p.y < y1 && p.y > y0 - 2) {
          dressed = true;
          break;
        }
      }
      if (dressed) continue;
      const lad = buildLadder(Math.round((y1 - y0) * 4) / 4);
      lad.position.set(l.x, y0, LADDER_Z);
      root.add(lad);
    }
  }

  _buildProps(data, root) {
    const list = data.props || [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      let args = p.args;
      if (p.type === 'lamp' && !(args && args.theme)) args = Object.assign({}, args, { theme: this.theme });
      const g = buildProp(p.type, args);
      const s = typeof p.s === 'number' && p.s > 0 ? p.s : 1;
      const z = p.z || 0;
      g.position.set(p.x || 0, p.y || 0, z);
      g.scale.setScalar(s);
      g.rotation.y = p.rot || 0;
      root.add(g);
      if (z < -14 || z > 3) setCast(g, false);          // depth dressing: only the lane casts shadows
      g.updateMatrixWorld(true);
      this.props.push({ type: p.type, group: g, x: g.position.x, y: g.position.y, z });
      if (typeof g.userData.animate === 'function') this._anim.push({ fn: g.userData.animate, x: g.position.x });
      const e = g.userData.emitter;
      if (e) {
        this._emitters.push({
          preset: e.preset || 'steam', rate: e.rate || 12,
          pos: new THREE.Vector3(e.x || 0, e.y || 0, e.z || 0).applyMatrix4(g.matrixWorld),
          dir: e.dir || { x: 0, y: 1, z: 0 }, period: e.period > 0 ? e.period : 2.6,
          duty: e.duty !== undefined ? e.duty : 0.5, phase: e.phase || 0, scale: s, on: false
        });
      }
    }
  }

  _buildDestructibles(data, root) {
    const list = data.destructibles || [];
    for (let i = 0; i < list.length; i++) {
      const src = list[i];
      const def = defOf(src.type);
      let model = null;
      try {
        if (src.type === 'tank') model = buildTank();
        else if (src.type === 'billboard') model = buildBillboard(src.text || (src.args && src.args.text) || undefined);
        else model = buildCrate(1);
      } catch (err) {
        console.error('[level] could not build "' + src.type + '":', err);
        model = pivot('failed:' + src.type);
      }
      const z = typeof src.z === 'number' ? src.z : def.z;
      model.position.set(src.x, src.y, z);
      if (src.type === 'crate') model.rotation.y = this._rng.range(-0.25, 0.25);
      root.add(model);
      this.destructibles.push({
        type: src.type, x: src.x, y: src.y + (def.lift || 0), w: def.w, h: def.h,
        hp: def.hp, maxHp: def.hp, alive: true, chain: src.chain || 0,
        baseY: src.y, z, model, def, wob: 0, fuse: 0, hissed: false, leakSide: this._rng.sign() || 1
      });
    }
  }

  // ---------------------------------------------------------------- queries
  beat(id) {
    const list = this.beats;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return { id, x: list[i].x, y: list[i].y || 0 };
    }
    return null;
  }

  // The first placed prop of a type ('punchClock', 'hatchback', ...), or null.
  findProp(type) {
    for (let i = 0; i < this.props.length; i++) {
      if (this.props[i].type === type) return this.props[i].group;
    }
    return null;
  }

  groundYAt(x, fromY) {
    const ph = this.game.physics;
    if (!ph || !this.data || typeof ph.groundYAt !== 'function') return -Infinity;
    return ph.groundYAt(x, typeof fromY === 'number' ? fromY : this._refY);
  }

  // The nearest living destructible to (x, y), optionally filtered: for the autopilot.
  nearestDestructible(x, y, filter) {
    let best = null;
    let bd = Infinity;
    for (let i = 0; i < this.destructibles.length; i++) {
      const d = this.destructibles[i];
      if (!d.alive || (filter && !filter(d))) continue;
      const dd = Math.hypot(d.x - x, d.y + d.h * 0.5 - y);
      if (dd < bd) {
        bd = dd;
        best = d;
      }
    }
    return best;
  }

  // Fires a wave by id now (the director's cue for the big crowd). Returns true when it existed.
  fireWave(id, originX) {
    for (let i = 0; i < this._waves.length; i++) {
      const w = this._waves[i];
      if (w.wave.id !== id) continue;
      w.fired = true;
      this._spawnWave(w.wave, typeof originX === 'number' ? originX : w.at);
      return true;
    }
    return false;
  }

  _spawnWave(wave, originX) {
    const en = this.game.enemies;
    if (en && typeof en.spawnWave === 'function') en.spawnWave(wave, originX);
  }

  _sfx(name, x) {
    const a = this.game.audio;
    if (!a || !a.sfx || typeof a.sfx[name] !== 'function') return;
    a.sfx[name](typeof a.panFor === 'function' ? a.panFor(x) : 0);
  }

  // ---------------------------------------------------------------- destructibles
  damageDestructible(d, amount = 1) {
    if (!d || !d.alive) return null;
    const a = +amount > 0 ? +amount : 1;
    d.hp -= a;
    d.wob = Math.min(1.6, d.wob + 0.6 + a * 0.15);
    if (d.hp > 0) {
      if (d.type === 'tank' && !d.hissed) {
        d.hissed = true;
        this._sfx('tankHiss', d.x);
      }
      return 'hit';
    }
    if (d.type === 'tank' && this._depth > 0) {
      // set off by a neighbour: it goes a moment later, never in the same instant
      d.hp = 0.001;
      if (!(d.fuse > 0)) d.fuse = 0.09 + this._rng.range(0, 0.06);
      return 'hit';
    }
    this._destroy(d);
    return 'killed';
  }

  // Damages every living destructible touched by the circle. Returns how many were hit.
  damageRadius(x, y, r, amount = 1) {
    let n = 0;
    for (let i = 0; i < this.destructibles.length; i++) {
      const d = this.destructibles[i];
      if (!d.alive || d.fuse > 0) continue;
      if (!circleBox(x, y, r, d)) continue;
      this.damageDestructible(d, amount);
      n++;
    }
    return n;
  }

  _destroy(d) {
    if (!d.alive) return;
    d.alive = false;
    d.hp = 0;
    d.fuse = 0;
    if (d.model) d.model.visible = false;
    const g = this.game;
    const fx = g.fx, P = g.particles, def = d.def;
    const cx = d.x, cy = d.y + d.h * 0.5, z = d.z;
    this._depth++;
    try {
      if (d.type === 'tank') {
        if (fx) fx.explode({ x: cx, y: d.baseY + 0.9, z }, def.size, { material: 'metal', grounded: true, scale: 1.1 });
        if (g.debris) g.debris.spawn({ x: cx, y: cy, z }, 6, { speed: 9, up: 9, size: 0.28, material: 0xf08a24, spreadZ: 1.2, radius: 0.5 });
        if (g.enemies && typeof g.enemies.damageRadius === 'function') g.enemies.damageRadius(cx, cy, def.radius, def.damage);
        if (d.chain) {
          const rest = this.destructibles.filter((o) => o.alive && o.chain === d.chain && o.type === d.type);
          rest.sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx));
          for (let i = 0; i < rest.length; i++) {
            const f = (i + 1) * CHAIN_INTERVAL;
            if (!(rest[i].fuse > 0) || rest[i].fuse > f) rest[i].fuse = f;
          }
        }
        this.damageRadius(cx, cy, def.radius * 0.8, 99);
        const p = g.player;
        if (p && p.alive !== false && typeof p.damage === 'function' && def.hurt > 0) {
          const b = p.body || p;
          if (typeof b.x === 'number' && Math.hypot(b.x - cx, b.y + (b.h || 1.7) * 0.5 - cy) < def.hurtRadius) p.damage(def.hurt, cx);
        }
        this._scorch(cx, d.baseY, z);
        this._wrecks.push({ x: cx, y: d.baseY + 0.3, z, life: 4.5 });
      } else if (d.type === 'billboard') {
        if (fx) fx.explode({ x: cx, y: cy, z }, def.size, { material: 'metal', grounded: false, paper: def.paper || 12 });
        if (P) P.burst('shard', { x: cx, y: cy, z }, 14, { color: 0xf4f1fa, spread: 1, radius: 1.2, floor: d.baseY });
        this._sfx('paper', cx);
        this._stumps(cx, d.baseY, z);
      } else {
        if (g.debris) g.debris.spawn({ x: cx, y: cy, z }, 7, { speed: 6, up: 6, size: 0.2, material: 0xb9814a, spreadZ: 1, radius: 0.3 });
        if (P) {
          P.burst('shard', { x: cx, y: cy, z }, 10, { color: 0xb9814a, spread: 0.8, floor: d.baseY });
          P.burst('dust', { x: cx, y: d.baseY + 0.3, z }, 6, { radius: 0.5, scale: 1.1 });
        }
        this._sfx('debris', cx);
        if (g.pickups && typeof g.pickups.spawn === 'function' && this._rng.chance(def.drop || 0)) {
          g.pickups.spawn(this._rng.pick(CRATE_DROPS), cx, d.baseY + 0.9, { vx: 0, vy: 5, fromDrop: true });
        }
      }
    } finally {
      this._depth--;
    }
    if (g.shift && typeof g.shift.addScore === 'function' && def.score > 0) g.shift.addScore(def.score, cx, cy + 0.6, def.label);
  }

  _scorch(x, y, z) {
    if (!this.root) return;
    const geo = new THREE.CircleGeometry(1.9, 24);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0x120a10, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y + 0.03, z + 0.4);
    m.scale.set(1, 1, 0.6);
    m.renderOrder = 1;
    this.root.add(m);
    this._owned.push(geo, mat);
  }

  // What is left of a billboard: two bent posts.
  _stumps(x, y, z) {
    if (!this.root) return;
    const geo = cylinder(0.08, 0.09, 1.5, 8);
    geo.translate(0, 0.75, 0);
    this._owned.push(geo);
    for (const s of [-1, 1]) {
      this.root.add(mesh(geo, MAT.steelDark || MAT.steel, { pos: [x + s * 1.4, y, z - 0.12], rot: [0.12 * s, 0, -s * (0.25 + this._rng.range(0, 0.3))], name: 'stump' }));
    }
  }

  // ---------------------------------------------------------------- fixed step
  fixedUpdate(dt) {
    if (!this.data) return;
    const g = this.game;
    this.time += dt;

    for (let i = this._pending.length - 1; i >= 0; i--) {
      const q = this._pending[i];
      q.t -= dt;
      if (q.t <= 0) {
        this._pending.splice(i, 1);
        q.fn();
      }
    }
    for (let i = 0; i < this.destructibles.length; i++) {
      const d = this.destructibles[i];
      if (!d.alive || !(d.fuse > 0)) continue;
      d.fuse -= dt;
      if (d.fuse <= 0) this._destroy(d);
    }

    const p = g.player;
    const b = p ? p.body || p : null;
    if (!b || typeof b.x !== 'number') return;
    const px = b.x, py = b.y;
    if (!this._armed) {
      // the hero still stands where the last stage left him: wait for the spawn
      if (px === this._staleX && py === this._staleY) return;
      this._armed = true;
    }
    this._refY = py + 2.4;
    const prev = this._prevX;
    this._prevX = px;

    if (px > prev) {
      for (let i = 0; i < this._waves.length; i++) {
        const w = this._waves[i];
        if (w.at > px) break;
        if (w.fired || w.at <= prev) continue;
        if (px - w.at > WINDOW) continue;              // a trailer cut jumped past it
        w.fired = true;
        this._spawnWave(w.wave, w.at);
      }
      for (let i = 0; i < this._calls.length; i++) {
        const c = this._calls[i];
        if (!c.done && !c.pending && c.x > prev && c.x <= px && px - c.x <= WINDOW) c.pending = true;
      }
      for (let i = 0; i < this._marks.length; i++) {
        const m = this._marks[i];
        const bx = m.beat.x;
        if (m.fired || !(bx > prev && bx <= px) || px - bx > WINDOW) continue;
        m.fired = true;
        if (g.bus) g.bus.emit('beat', { id: m.beat.id, x: bx, y: m.beat.y || 0, level: this.id });
      }
    }
    for (let i = 0; i < this._calls.length; i++) {
      const c = this._calls[i];
      if (!c.pending || c.done) continue;
      if (px - c.x > CALL_GIVE_UP) {
        c.done = true;
        continue;
      }
      const shift = g.shift;
      if (shift && typeof shift.startCall === 'function' && shift.startCall(c.id) !== false) c.done = true;
    }
    this.exitReached = px >= this.exitX;
  }

  // ---------------------------------------------------------------- frame
  update(dt, timeSec) {
    if (!this.data || !this.root) return;
    if (!(dt >= 0)) dt = 0;
    const g = this.game;
    const t = typeof timeSec === 'number' ? timeSec : this.time;
    const cam = g.gfx ? g.gfx.camera : null;
    const camX = cam ? cam.position.x : this.spawn.x;
    const camY = cam ? cam.position.y : this.spawn.y;
    const P = g.particles;

    for (let i = 0; i < this._anim.length; i++) {
      const a = this._anim[i];
      if (Math.abs(a.x - camX) < ANIM_RANGE) a.fn(t);
    }

    for (let i = 0; i < this._emitters.length; i++) {
      const e = this._emitters[i];
      const ph = (((t + e.phase) % e.period) + e.period) % e.period;
      const on = ph < e.period * e.duty;
      if (on && !e.on && Math.abs(e.pos.x - camX) < 16) this._sfx('steam', e.pos.x);
      e.on = on;
      if (on && P && dt > 0 && Math.abs(e.pos.x - camX) < 40) P.stream(e.preset, e.pos, e.rate, dt, { dir: e.dir, cone: 0.22, scale: e.scale });
    }

    for (let i = 0; i < this.destructibles.length; i++) {
      const d = this.destructibles[i];
      if (!d.alive || !d.model) continue;
      const m = d.model;
      const lit = d.fuse > 0;
      if (d.wob > 0.002 || lit) {
        d.wob *= Math.exp(-dt * 9);
        const k = d.wob + (lit ? 0.5 : 0);
        m.rotation.z = Math.sin(t * 46 + d.x) * k * 0.05;
        m.position.x = d.x + Math.sin(t * 61 + d.x * 3) * k * 0.02;
      } else if (m.rotation.z !== 0) {
        m.rotation.z = 0;
        m.position.x = d.x;
      }
      if (d.type === 'tank' && P && dt > 0 && Math.abs(d.x - camX) < 30) {
        const hurt = 1 - d.hp / d.maxHp;
        if (hurt > 0.01 || lit) {
          _p.set(d.x + d.leakSide * 0.55, d.baseY + 1.75, d.z + 0.85);
          P.stream('steam', _p, 8 + 22 * hurt, dt, { dir: { x: d.leakSide, y: 0.6, z: 0.4 }, cone: 0.3, scale: 0.55 });
          if (hurt > 0.5 || lit) P.stream('ember', _p, 16, dt, { dir: { x: d.leakSide, y: 0.8, z: 0.3 }, cone: 0.5 });
        }
      }
    }

    if (P && dt > 0) {
      for (let i = this._wrecks.length - 1; i >= 0; i--) {
        const w = this._wrecks[i];
        w.life -= dt;
        if (w.life <= 0) {
          this._wrecks.splice(i, 1);
          continue;
        }
        P.stream('darkSmoke', w, 5 * Math.min(1, w.life), dt, { scale: 0.9, radius: 0.4 });
        P.stream('ember', w, 4 * Math.min(1, w.life), dt, { radius: 0.5 });
      }
      this._ambient(dt, camX, camY);
    }
  }

  _ambient(dt, camX, camY) {
    const P = this.game.particles;
    const list = AMBIENT[this.theme];
    if (!list) return;
    let x0 = camX - 15, x1 = camX + 15, y0 = camY - 6, y1 = camY + 6;
    const rig = this.game.cam;
    if (rig && typeof rig.visibleRect === 'function') {
      try {
        const r = rig.visibleRect();
        if (r && r.x1 > r.x0 && r.y1 > r.y0) {
          x0 = r.x0;
          x1 = r.x1;
          y0 = r.y0;
          y1 = r.y1;
        }
      } catch (err) {
        /* camera not ready */
      }
    }
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      let acc = (this._amb[i] || 0) + a.rate * dt;
      while (acc >= 1) {
        acc -= 1;
        if (a.from === 'above') {
          P.emit(a.preset, _p.set(rnd(x0 - 2, x1 + 2), y1 + 0.6, rnd(-5, 1.5)), { life: 1.6, spread: 0.4 });
        } else if (a.from === 'below') {
          P.emit(a.preset, _p.set(rnd(x0, x1), y0 - 0.4, rnd(-6, 1)), { vel: { x: rnd(-0.5, 0.5), y: 2.5, z: 0 }, life: 2.2, scale: 1.4 });
        } else {
          P.emit(a.preset, _p.set(rnd(x0, x1), rnd(y0, y1), rnd(-9, -2)), { scale: 1.5 });
        }
      }
      this._amb[i] = acc;
    }
  }
}