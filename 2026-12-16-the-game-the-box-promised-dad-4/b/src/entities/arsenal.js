// Everything that flies, and everything that can be picked up.
//
// fireHero(position, direction, { homing, power })
// fireEnemy(kind, position, velocity, options)   returns the shot
//   kinds: bolt    glowing charge
//          stamp   the word OVERDUE, travelling
//          rocket  a small notice with an engine; can be shot down, explodes
//          tag     price tag on a string, thrown in an arc
//          wave    shock wave along the floor; position.y is the floor
//          beam    measuring tape made of light: velocity is its direction, it does not travel
//   options: damage, life, radius, gravity, homing (radians per second), hp, length (beam),
//            owner, color
// special(x, y, radius)     the Back Crack: a ring that runs outwards and settles everything
// spawnPickup(type, x, y, { pop })   y = underside; pop throws it out of a broken machine
//
// enemyShots   live shots { kind, x, y, vx, vy, r, damage, life, age, near }, for the autopilot
// pickups      live pickups { type, x, y, vx, vy, age }
//
// WHAT IT EXPECTS FROM OTHERS
//   enemies.active[]   { x, y = feet, w, h } ; radius and height, or those of .model, also do.
//                      alive === false or dead === true are skipped.
//   enemies.hit(enemy, damage, fromX, kind)   kind 'shot' or 'crack'. Returning false means
//                      that a shield has stopped it.
//   boss.hitBoxes[]    { part, x, y, w, h }, x = centre, y = underside; boss.hit(part, damage)
//                      likewise returns false if it was armour.
//   stages.destructibles and stages.damageAt(), physics.raycast(), hero.damage(), hero.give()
//
// Sounds: pickup, hit, ricochet, tick. Events: pickup { type, x, y }, shotHit { x, y }

import * as THREE from 'three';
import { Rng, TAU, clamp, damp, lerp } from '../core/math.js';
import { WEAPON, SPECIAL, PICKUPS } from '../data/tuning.js';
import { lathe, superEllipsoid, bevelBox, extrudePanel, taperTube, place } from '../render/geometry.js';
import { circleBox } from '../systems/physics.js';
import { Parts } from '../world/props.js';

// First number found under one of the names, so that a table may call a thing what it likes.
export function tuned(table, names, fallback) {
  if (table) {
    for (const name of names) {
      if (typeof table[name] === 'number') return table[name];
    }
  }
  return fallback;
}

const SHOT_SPEED = tuned(WEAPON, ['speed', 'shotSpeed', 'projectileSpeed'], 34);
const SHOT_LIFE = tuned(WEAPON, ['life', 'lifetime'], 0.75);
const SHOT_RADIUS = tuned(WEAPON, ['radius', 'shotRadius'], 0.13);
const HOMING_TURN = tuned(WEAPON, ['homingTurn', 'homingRate', 'turnRate'], 11);
const HOMING_RANGE = tuned(WEAPON, ['homingRange'], 11);
const CRACK_DAMAGE = tuned(SPECIAL, ['damage'], 12);
const CRACK_BOSS_DAMAGE = tuned(SPECIAL, ['bossDamage'], CRACK_DAMAGE);
const CRACK_SPEED = tuned(SPECIAL, ['waveSpeed', 'speed'], 30);
const METER_PER_HIT = tuned(SPECIAL, ['perHit', 'meterPerHit', 'gainPerHit'], 1.4);
const MAGNET = tuned(PICKUPS, ['magnet', 'magnetRadius'], 2.4);

const MAX_COMETS = 220;
const HERO_POOL = 96;
const BACK_STEP = 0.45;            // a new shot also looks at what is right in front of the barrel
const PICKUP_LIFE = 10;            // seconds for those that were thrown
const PICKUP_CENTRE = 0.42;

const SHOT_KINDS = {
  bolt: { r: 0.15, damage: 1, life: 4, color: '#ff7a1c', glow: 2.6, length: 1.1, width: 0.5 },
  stamp: { r: 0.26, damage: 1, life: 3.2, color: '#ff2c3c', glow: 1.5, length: 0.9, width: 0.8 },
  rocket: { r: 0.17, damage: 1, life: 5, color: '#ffa040', glow: 2, length: 0.8, width: 0.4, hp: 1 },
  tag: { r: 0.17, damage: 1, life: 4, gravity: 9, color: '#ffd24a', glow: 0.7, length: 0.5, width: 0.4 },
  wave: { r: 0.34, damage: 1, life: 2.4, color: '#ff8a2c', glow: 1.4, length: 1.3, width: 0.9 },
  beam: { r: 0.06, damage: 1, life: 0.2, color: '#ff3040', glow: 0, length: 14, width: 0 },
};

const PICKUP_LOOKS = {
  coffee: { color: '#5aa2ff', scale: 1.9, tilt: 0.2 },
  sandwich: { color: '#ffd27a', scale: 3.1, tilt: 0.12 },
  heatpatch: { color: '#ff6a2c', scale: 1, tilt: 0.1 },
  glasses: { color: '#7cf0e4', scale: 1, tilt: 0 },
  overtime: { color: '#ffe14a', scale: 1, tilt: -0.12 },
  milk: { color: '#ffffff', scale: 2.3, tilt: 0.06 },
};

export const PICKUP_TYPES = Object.keys(PICKUP_LOOKS);

// ================================================================ swept tests
// Share of the way from (x0, y0) to (x1, y1) at which a circle touches a box, or -1.
// The box is { x = centre, y = underside, w, h }.
function sweepBox(x0, y0, x1, y1, r, x, y, w, h) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const left = x - w / 2 - r;
  const right = x + w / 2 + r;
  const bottom = y - r;
  const top = y + h + r;
  let enter = 0;
  let leave = 1;
  if (Math.abs(dx) < 1e-9) {
    if (x0 < left || x0 > right) return -1;
  } else {
    const a = (left - x0) / dx;
    const b = (right - x0) / dx;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  if (Math.abs(dy) < 1e-9) {
    if (y0 < bottom || y0 > top) return -1;
  } else {
    const a = (bottom - y0) / dy;
    const b = (top - y0) / dy;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter <= leave ? enter : -1;
}

const isLive = (enemy) => enemy && enemy.alive !== false && enemy.dead !== true;
const widthOf = (enemy) => enemy.w ?? 2 * (enemy.radius ?? (enemy.model && enemy.model.radius) ?? 0.4);
const heightOf = (enemy) => enemy.h ?? enemy.height ?? (enemy.model && enemy.model.height) ?? 0.9;

function turnTowards(shot, x, y, amount) {
  const speed = Math.hypot(shot.vx, shot.vy);
  const now = Math.atan2(shot.vy, shot.vx);
  let delta = (Math.atan2(y - shot.y, x - shot.x) - now) % TAU;
  if (delta > Math.PI) delta -= TAU;
  else if (delta < -Math.PI) delta += TAU;
  const angle = now + clamp(delta, -amount, amount);
  shot.vx = Math.cos(angle) * speed;
  shot.vy = Math.sin(angle) * speed;
}

// ================================================================ glow
// One quad per shot, head at the origin, tail along -x.
function createCometMaterial() {
  return new THREE.ShaderMaterial({
    name: 'comet',
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      varying vec3 vTint;
      void main() {
        vAt = uv;
        vTint = instanceColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vAt;
      varying vec3 vTint;
      void main() {
        float along = vAt.x / 0.8;
        float y = vAt.y * 2.0 - 1.0;
        float tailWidth = mix( 0.06, 0.4, clamp( along, 0.0, 1.0 ) );
        float body = exp( -pow( y / tailWidth, 2.0 ) * 2.6 );
        body *= pow( clamp( along, 0.0, 1.0 ), 2.2 ) * ( 1.0 - smoothstep( 0.96, 1.12, along ) );
        vec2 q = vec2( ( vAt.x - 0.8 ) * 4.4, y );
        float head = exp( -dot( q, q ) * 5.5 );
        float edge = ( 1.0 - y * y ) * smoothstep( 0.0, 0.06, vAt.x ) * ( 1.0 - smoothstep( 0.93, 1.0, vAt.x ) );
        vec3 color = vTint * ( body * 0.95 + head * 0.9 ) + vec3( 1.0, 0.95, 0.85 ) * pow( head, 3.0 ) * 0.9;
        gl_FragColor = vec4( color * edge, 0.0 );
      }
    `,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function createAuraMaterial(color) {
  return new THREE.ShaderMaterial({
    name: 'pickupAura',
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 }, uPower: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      void main() {
        vAt = uv * 2.0 - 1.0;
        vec4 centre = modelViewMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
        centre.xy += position.xy;
        gl_Position = projectionMatrix * centre;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uPower;
      varying vec2 vAt;
      void main() {
        float d = length( vAt );
        float a = atan( vAt.y, vAt.x );
        float rays = 0.55 + 0.45 * sin( a * 7.0 + uTime * 1.3 ) * sin( a * 4.0 - uTime * 0.9 );
        float soft = exp( -d * d * 4.5 );
        float ring = exp( -pow( ( d - 0.66 - 0.03 * sin( uTime * 4.0 ) ) / 0.035, 2.0 ) );
        float power = ( soft * ( 0.35 + 0.5 * rays ) + ring * 0.75 ) * ( 1.0 - smoothstep( 0.8, 1.0, d ) );
        gl_FragColor = vec4( uColor * power * uPower, 0.0 );
      }
    `,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  });
}

// ================================================================ arsenal
export class Arsenal {
  constructor(ctx) {
    this.ctx = ctx;
    this.textures = ctx.textures || ctx.mats.textures;
    this.group = new THREE.Group();
    this.group.name = 'arsenal';
    if (ctx.scene) ctx.scene.add(this.group);

    this.enemyShots = [];
    this.pickups = [];
    this._heroShots = [];
    this._freeHero = [];
    this._rng = new Rng(1745);
    this._wave = null;
    this._targets = [];
    this._clock = 0;

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._z = new THREE.Vector3(0, 0, 1);
    this._color = new THREE.Color();
    this._heroColor = new THREE.Color('#58a8ff').multiplyScalar(3);
    this._rapidColor = new THREE.Color('#ffc45a').multiplyScalar(3);
    this._homingColor = new THREE.Color('#5af0d8').multiplyScalar(3);

    this._buildGlow();
    this._prototypes = new Map();
    this._freeViews = new Map();
    this._freePickups = new Map();
    this._auras = new Map();
    // One of each on the shelf, so that no shader is compiled in the middle of a fight
    for (const kind of ['stamp', 'rocket', 'tag', 'wave', 'beam']) this._storeView(kind, this._takeView(kind));
  }

  // ---------------------------------------------------------------- building
  _buildGlow() {
    const quad = new THREE.PlaneGeometry(1, 1).translate(-0.3, 0, 0);
    this._comets = new THREE.InstancedMesh(quad, createCometMaterial(), MAX_COMETS);
    const core = superEllipsoid(0.5, 0.5, 0.5, 1, 1, 14);
    this._cores = new THREE.InstancedMesh(core, new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }), MAX_COMETS);
    for (const batch of [this._comets, this._cores]) {
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      batch.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_COMETS * 3), 3);
      batch.instanceColor.setUsage(THREE.DynamicDrawUsage);
      batch.frustumCulled = false;
      batch.castShadow = false;
      batch.receiveShadow = false;
      batch.count = 0;
      this.group.add(batch);
    }
    this._comets.renderOrder = 6;
    this._comets.name = 'comets';
    this._cores.name = 'cores';
  }

  _prototype(kind) {
    let made = this._prototypes.get(kind);
    if (!made) {
      made = this._model(kind);
      this._prototypes.set(kind, made);
    }
    return made;
  }

  // Shots look along +x.
  _model(kind) {
    const { mats } = this.ctx;
    const parts = new Parts(mats);
    const label = (text, options, look) => mats.decal(this.textures.label(text, options), look);

    if (kind === 'rocket') {
      const along = { r: [0, 0, -Math.PI / 2] };
      parts.add('machineWhite', lathe([[0.05, -0.2], [0.072, -0.17], [0.078, -0.05], [0.078, 0.08]], 22, { smooth: true }), along);
      parts.add('machineRed', lathe([[0.079, 0.07], [0.07, 0.15], [0.046, 0.23], [0.016, 0.275], [0, 0.28]], 22, { smooth: true }), along);
      parts.add('brass', lathe([[0.078, 0.055], [0.084, 0.06], [0.084, 0.078], [0.078, 0.083]], 22), along);
      parts.add('steelDark', lathe([[0.036, -0.2], [0.058, -0.25], [0.05, -0.25], [0.03, -0.2]], 18), along);
      parts.add('energyOrange', lathe([[0, -0.4], [0.026, -0.31], [0.044, -0.25], [0, -0.22]], 14, { smooth: true }), along);
      for (let i = 0; i < 4; i++) {
        const fin = place(extrudePanel([[-0.23, 0.06], [-0.09, 0.07], [-0.15, 0.15], [-0.26, 0.16]], 0.012, 0.003), {});
        parts.add('machineViolet', fin, { r: [(i / 4) * TAU + Math.PI / 4, 0, 0] });
      }
      const print = label('FINAL', { w: 192, h: 64, bg: null, fg: '#d11f2d', wear: 0.2 });
      for (const side of [-1, 1]) {
        parts.add(print, new THREE.PlaneGeometry(0.16, 0.053), { p: [-0.02, 0, side * 0.08], r: [0, side > 0 ? 0 : Math.PI, 0] });
      }
      return parts.build();
    }

    if (kind === 'stamp') {
      const print = label('OVERDUE', { w: 384, h: 192, bg: null, fg: '#ff4450', border: '#ff4450', wear: 0.35 }, { glow: 1.6 });
      for (const side of [-1, 1]) {
        parts.add(print, new THREE.PlaneGeometry(0.78, 0.39), { p: [0, 0, side * 0.012], r: [0, side > 0 ? 0 : Math.PI, 0] });
      }
      const frame = [[-0.41, -0.22, 0], [0.41, -0.22, 0], [0.41, 0.22, 0], [-0.41, 0.22, 0], [-0.41, -0.22, 0]];
      for (let i = 0; i < 4; i++) parts.add('neonRed', taperTube([frame[i], frame[i + 1]], 0.014, 6, { linear: true }));
      return parts.build(false);
    }

    if (kind === 'tag') {
      const outline = [[-0.2, 0], [-0.12, 0.11], [0.2, 0.11], [0.2, -0.11], [-0.12, -0.11]];
      parts.add('paper', extrudePanel(outline, 0.014, 0.003));
      const print = label('AS SEEN\n-40%', { w: 256, h: 176, bg: null, fg: '#d11f2d', wear: 0.2 });
      for (const side of [-1, 1]) {
        parts.add(print, new THREE.PlaneGeometry(0.27, 0.185), { p: [0.05, 0, side * 0.0115], r: [0, side > 0 ? 0 : Math.PI, 0] });
      }
      parts.add('brass', new THREE.TorusGeometry(0.022, 0.007, 8, 18), { p: [-0.145, 0, 0] });
      parts.add('clothRed', taperTube([[-0.145, 0, 0], [-0.24, 0.05, 0.02], [-0.32, -0.01, 0], [-0.4, 0.03, -0.02]], 0.006, 5));
      return parts.build();
    }

    if (kind === 'wave') {
      for (const [r, tube, material] of [[0.52, 0.05, 'energyOrange'], [0.38, 0.034, 'lampWarm'], [0.25, 0.024, 'neonRed']]) {
        for (const z of [-0.34, 0, 0.34]) {
          const s = z === 0 ? 1 : 0.8;
          parts.add(material, new THREE.TorusGeometry(r * s, tube * s, 8, 28, Math.PI), { p: [0, 0, z] });
        }
      }
      return parts.build(false);
    }

    // beam: one metre long, stretched to fit. The marks are centimetres, roughly.
    parts.add(mats.neon('#ff5a60', 5), taperTube([[0, 0, 0], [1, 0, 0]], 0.016, 8, { linear: true, caps: false }));
    parts.add(mats.neon('#ffd24a', 2.2), taperTube([[0, -0.034, 0], [1, -0.034, 0]], 0.006, 6, { linear: true, caps: false }));
    return parts.build(false);
  }

  _takeView(kind) {
    const shelf = this._freeViews.get(kind);
    let view = shelf && shelf.pop();
    if (!view) {
      view = this._prototype(kind).clone();
      view.name = `shot.${kind}`;
      this.group.add(view);
    }
    view.visible = true;
    return view;
  }

  _storeView(kind, view) {
    view.visible = false;
    const shelf = this._freeViews.get(kind);
    if (shelf) shelf.push(view);
    else this._freeViews.set(kind, [view]);
  }

  // ---------------------------------------------------------------- his shots
  fireHero(position, direction, { homing = false, power = 1 } = {}) {
    if (this._heroShots.length >= HERO_POOL) this._dropHero(0);
    const length = Math.hypot(direction.x, direction.y) || 1;
    const dx = direction.x / length;
    const dy = direction.y / length;
    const shot = this._freeHero.pop() || {};
    shot.x = position.x;
    shot.y = position.y;
    shot.z = position.z || 0;
    shot.fromX = position.x - dx * BACK_STEP;
    shot.fromY = position.y - dy * BACK_STEP;
    shot.vx = dx * SHOT_SPEED;
    shot.vy = dy * SHOT_SPEED;
    shot.age = 0;
    shot.travelled = 0;
    shot.homing = homing;
    shot.damage = WEAPON.damage * power;
    shot.target = null;
    const hero = this.ctx.hero;
    shot.color = homing ? this._homingColor : hero && hero.powers.coffee > 0 ? this._rapidColor : this._heroColor;
    this._heroShots.push(shot);
    return shot;
  }

  _dropHero(index) {
    const list = this._heroShots;
    const shot = list[index];
    list[index] = list[list.length - 1];
    list.pop();
    shot.target = null;
    this._freeHero.push(shot);
  }

  _stepHero(dt) {
    for (let i = this._heroShots.length - 1; i >= 0; i--) {
      const shot = this._heroShots[i];
      shot.age += dt;
      if (shot.age > SHOT_LIFE) {
        this._dropHero(i);
        continue;
      }
      if (shot.homing) this._seek(shot, dt);
      shot.z = damp(shot.z, 0, 12, dt);
      const x0 = shot.fromX;
      const y0 = shot.fromY;
      const x1 = shot.x + shot.vx * dt;
      const y1 = shot.y + shot.vy * dt;
      shot.travelled += Math.hypot(x1 - shot.x, y1 - shot.y);
      if (this._strike(shot, x0, y0, x1, y1)) {
        this._dropHero(i);
        continue;
      }
      shot.x = x1;
      shot.y = y1;
      shot.fromX = x1;
      shot.fromY = y1;
    }
  }

  _seek(shot, dt) {
    const enemies = this.ctx.enemies;
    if (shot.target && !isLive(shot.target)) shot.target = null;
    if (!shot.target && enemies) {
      const ahead = Math.sign(shot.vx) || 1;
      const found = enemies.nearest(shot.x, shot.y, HOMING_RANGE, (e) => (e.x - shot.x) * ahead > -0.5);
      if (found && (found.x - shot.x) * ahead > -0.5) shot.target = found;
    }
    if (shot.target) {
      turnTowards(shot, shot.target.x, shot.target.y + heightOf(shot.target) * 0.5, HOMING_TURN * dt);
      return;
    }
    const boss = this.ctx.boss;
    if (!boss || !boss.active || !boss.hitBoxes || !boss.hitBoxes.length) return;
    let best = null;
    let nearest = Infinity;
    for (const box of boss.hitBoxes) {
      if (box.active === false) continue;
      const d = Math.hypot(box.x - shot.x, box.y + box.h / 2 - shot.y) - (box.weak ? 4 : 0);
      if (d < nearest) {
        nearest = d;
        best = box;
      }
    }
    if (best) turnTowards(shot, best.x, best.y + best.h / 2, HOMING_TURN * dt);
  }

  // The first thing on the way decides. Returns true if the shot is spent.
  _strike(shot, x0, y0, x1, y1) {
    const { enemies, boss, stages, physics, hero, fx, bus } = this.ctx;
    const r = SHOT_RADIUS;
    let t = Infinity;
    let what = null;
    let thing = null;
    const consider = (at, name, object) => {
      if (at >= 0 && at < t) {
        t = at;
        what = name;
        thing = object;
      }
    };

    const wall = physics ? physics.raycast(x0, y0, x1, y1) : null;
    if (wall) consider(wall.t, 'wall', wall);
    if (enemies) {
      for (const enemy of enemies.active) {
        if (!isLive(enemy)) continue;
        consider(sweepBox(x0, y0, x1, y1, r, enemy.x, enemy.y, widthOf(enemy), heightOf(enemy)), 'enemy', enemy);
      }
    }
    if (boss && boss.active && boss.hitBoxes) {
      for (const box of boss.hitBoxes) {
        if (box.active === false) continue;
        consider(sweepBox(x0, y0, x1, y1, r, box.x, box.y, box.w, box.h), 'boss', box);
      }
    }
    if (stages) {
      for (const d of stages.destructibles) {
        if (d.alive) consider(sweepBox(x0, y0, x1, y1, r, d.x, d.y, d.w, d.h), 'prop', d);
      }
    }
    for (const other of this.enemyShots) {
      if (other.hp > 0) consider(sweepBox(x0, y0, x1, y1, r, other.x, other.y - other.r, other.r * 2, other.r * 2), 'shot', other);
    }
    if (!what) return false;

    const x = lerp(x0, x1, t);
    const y = lerp(y0, y1, t);
    const speed = Math.hypot(shot.vx, shot.vy) || 1;
    let nx = -shot.vx / speed;
    let ny = -shot.vy / speed;
    let kind = 'metal';
    let scored = true;
    switch (what) {
      case 'wall': {
        nx = thing.nx || nx;
        ny = thing.nx ? 0 : thing.ny || ny;
        const surface = thing.solid ? thing.solid.kind : 'concrete';
        if (surface === 'shield') kind = 'shield';
        else kind = /catwalk|pipe|lift|hover/i.test(surface) ? 'metal' : 'stone';
        scored = false;
        break;
      }
      case 'enemy':
        if (enemies.hit(thing, shot.damage, x0, 'shot') === false) {
          kind = 'shield';
          scored = false;
        }
        break;
      case 'boss':
        if (boss.hit(thing.part, shot.damage) === false) {
          kind = 'shield';
          scored = false;
        }
        break;
      case 'prop':
        stages.damageAt(x, y, r + 0.06, shot.damage);
        break;
      default:
        thing.hp -= shot.damage;
        if (thing.hp <= 0) this._burst(thing);
    }
    if (fx) fx.impact(x, y, nx, ny, kind);
    if (scored) {
      this._sound('hit', x, 0.5);
      if (hero && what !== 'prop') hero.addMeter(METER_PER_HIT);
      if (bus) bus.emit('shotHit', { x, y });
    } else {
      this._sound('ricochet', x, kind === 'shield' ? 0.5 : 0.25);
    }
    return true;
  }

  // ---------------------------------------------------------------- their shots
  fireEnemy(kind, position, velocity, options = {}) {
    const name = SHOT_KINDS[kind] ? kind : 'bolt';
    const look = SHOT_KINDS[name];
    const shot = {
      kind: name,
      x: position.x,
      y: position.y,
      z: position.z || 0,
      vx: velocity.x,
      vy: velocity.y,
      r: options.radius ?? look.r,
      damage: options.damage ?? look.damage,
      life: options.life ?? look.life,
      gravity: options.gravity ?? look.gravity ?? 0,
      homing: options.homing ?? 0,
      hp: options.hp ?? look.hp ?? 0,
      owner: options.owner || null,
      color: new THREE.Color(options.color || look.color).multiplyScalar(look.glow),
      look,
      age: 0,
      travelled: 0,
      near: false,
      spent: false,
      alive: true,
      length: 0,
      view: null,
      stopTrail: null,
      spin: this._rng.range(-1, 1) * 9,
    };
    if (name === 'beam') {
      const speed = Math.hypot(shot.vx, shot.vy) || 1;
      shot.dx = shot.vx / speed;
      shot.dy = shot.vy / speed;
      shot.vx = 0;
      shot.vy = 0;
      shot.length = options.length ?? look.length;
      const physics = this.ctx.physics;
      const wall = physics && physics.raycast(shot.x, shot.y, shot.x + shot.dx * shot.length, shot.y + shot.dy * shot.length);
      if (wall) {
        shot.length = Math.max(0.1, shot.length * wall.t);
        if (this.ctx.fx) this.ctx.fx.impact(wall.x, wall.y, wall.nx, wall.ny, 'energy');
      }
    }
    if (name !== 'bolt') {
      shot.view = this._takeView(name);
      this._placeView(shot);
      if (name === 'rocket' && this.ctx.fx) shot.stopTrail = this.ctx.fx.trail(shot.view, 'rocket');
    }
    this.enemyShots.push(shot);
    return shot;
  }

  _removeShot(index) {
    const list = this.enemyShots;
    const shot = list[index];
    list[index] = list[list.length - 1];
    list.pop();
    shot.alive = false;
    if (shot.stopTrail) shot.stopTrail();
    shot.stopTrail = null;
    if (shot.view) this._storeView(shot.kind, shot.view);
    shot.view = null;
  }

  // Marks a shot as gone; it leaves the list in the next step.
  _burst(shot) {
    if (shot.spent) return;
    shot.spent = true;
    const { fx, particles } = this.ctx;
    if (shot.kind === 'rocket') {
      if (fx) fx.explode(shot.x, shot.y, 0, 0.75, { debris: 3 });
    } else if (shot.kind === 'tag' || shot.kind === 'stamp') {
      if (fx) fx.impact(shot.x, shot.y, -Math.sign(shot.vx) || 1, 0.3, 'paper');
    } else if (particles) {
      particles.emit('spark', { x: shot.x, y: shot.y, z: 0.1, vx: -shot.vx * 0.1, vy: 1, spread: 3.5, count: 8, color: shot.look.color });
    }
  }

  _stepEnemy(dt) {
    const { physics, hero } = this.ctx;
    for (let i = this.enemyShots.length - 1; i >= 0; i--) {
      const shot = this.enemyShots[i];
      shot.age += dt;
      if (shot.spent || shot.age > shot.life) {
        if (!shot.spent && shot.kind === 'rocket') this._burst(shot);
        this._removeShot(i);
        continue;
      }
      if (shot.kind === 'beam') {
        this._beamHit(shot);
        continue;
      }
      if (shot.homing > 0 && hero && hero.alive) {
        turnTowards(shot, hero.x, hero.y + hero.body.h * 0.55, shot.homing * dt);
      }
      shot.vy -= shot.gravity * dt;
      shot.z = damp(shot.z, 0, 8, dt);
      const x0 = shot.x;
      const y0 = shot.y;
      let x1 = x0 + shot.vx * dt;
      let y1 = y0 + shot.vy * dt;

      if (shot.kind === 'wave') {
        // Keeps to the floor, and ends where the floor does
        const ground = physics ? physics.groundAt(x1, y0 + 0.4) : y0;
        if (ground === null || ground < y0 - 0.5) {
          this._burst(shot);
          continue;
        }
        y1 = ground;
        if (physics && physics.raycast(x0, y0 + 0.5, x1, y0 + 0.5)) {
          this._burst(shot);
          continue;
        }
      }

      if (hero && !shot.spent && !hero.invulnerable) {
        const b = hero.body;
        const lift = shot.kind === 'wave' ? shot.r * 0.6 : 0;
        if (sweepBox(x0, y0 + lift, x1, y1 + lift, shot.r * 0.85, b.x, b.y, b.w * 0.8, b.h) >= 0) {
          if (hero.damage(shot.damage, x0 - Math.sign(shot.vx))) {
            if (shot.kind !== 'wave') {
              this._burst(shot);
              continue;
            }
            shot.near = false;
          }
        }
      }

      if (physics && shot.kind !== 'wave') {
        const wall = physics.raycast(x0, y0, x1, y1);
        if (wall) {
          shot.x = wall.x;
          shot.y = wall.y;
          if (this.ctx.fx && shot.kind === 'bolt') this.ctx.fx.impact(wall.x, wall.y, wall.nx, wall.ny, 'energy');
          this._burst(shot);
          continue;
        }
        if (y1 < physics.killY - 4) {
          shot.spent = true;
          continue;
        }
      }
      shot.travelled += Math.hypot(x1 - x0, y1 - y0);
      shot.x = x1;
      shot.y = y1;
    }
  }

  _beamHit(shot) {
    const hero = this.ctx.hero;
    if (!hero || shot.struck || hero.invulnerable) return;
    const b = hero.body;
    const x1 = shot.x + shot.dx * shot.length;
    const y1 = shot.y + shot.dy * shot.length;
    if (sweepBox(shot.x, shot.y, x1, y1, shot.r, b.x, b.y, b.w * 0.8, b.h) < 0) return;
    if (hero.damage(shot.damage, shot.x)) shot.struck = true;
  }

  // ---------------------------------------------------------------- the Back Crack
  special(x, y, radius) {
    this._wave = { x, y, r: 0.4, max: radius, done: new Set() };
  }

  _stepWave(dt) {
    const wave = this._wave;
    if (!wave) return;
    const { enemies, boss, stages } = this.ctx;
    wave.r = Math.min(wave.max, wave.r + CRACK_SPEED * dt);
    const { x, y, r, done } = wave;

    if (enemies) {
      // hit() may take machines off the list, so walk along a copy
      const list = this._targets;
      list.length = 0;
      for (const enemy of enemies.active) list.push(enemy);
      for (const enemy of list) {
        if (!isLive(enemy) || done.has(enemy)) continue;
        const box = { x: enemy.x, y: enemy.y, w: widthOf(enemy), h: heightOf(enemy) };
        if (!circleBox(x, y, r, box)) continue;
        done.add(enemy);
        enemies.hit(enemy, CRACK_DAMAGE, x, 'crack');
      }
      list.length = 0;
    }
    if (boss && boss.active && boss.hitBoxes && !done.has(boss)) {
      for (const box of boss.hitBoxes) {
        if (box.active === false || !circleBox(x, y, r, box)) continue;
        done.add(boss);
        boss.hit(box.part, CRACK_BOSS_DAMAGE);
        break;
      }
    }
    if (stages) {
      for (const d of stages.destructibles) {
        if (!d.alive || done.has(d) || !circleBox(x, y, r, d)) continue;
        done.add(d);
        stages.damageAt(d.x, d.y + d.h / 2, 0.05, CRACK_DAMAGE);
      }
    }
    for (const shot of this.enemyShots) {
      if (!shot.spent && Math.hypot(shot.x - x, shot.y - y) < r) this._burst(shot);
    }
    if (wave.r >= wave.max) this._wave = null;
  }

  // ---------------------------------------------------------------- pickups
  spawnPickup(type, x, y, { pop = false } = {}) {
    if (!PICKUP_LOOKS[type]) {
      console.warn(`Arsenal: no pickup called "${type}"`);
      return null;
    }
    const shelf = this._freePickups.get(type);
    const view = (shelf && shelf.pop()) || this._buildPickup(type);
    view.visible = true;
    const rng = this._rng;
    const item = {
      type, x, y, view,
      vx: pop ? rng.range(-1.6, 1.6) : 0,
      vy: pop ? rng.range(6, 7.5) : 0,
      flying: pop,
      temporary: pop,
      pulled: false,
      age: 0,
      phase: rng.range(0, TAU),
      alive: true,
    };
    this.pickups.push(item);
    this._placePickup(item, 0);
    return item;
  }

  _buildPickup(type) {
    const { mats, props } = this.ctx;
    const look = PICKUP_LOOKS[type];
    const root = new THREE.Group();
    root.name = `pickup.${type}`;
    const turning = new THREE.Group();
    root.add(turning);
    let thing = null;

    if (props && (type === 'coffee' || type === 'sandwich' || type === 'milk')) {
      thing = type === 'coffee' ? props.thermos() : type === 'milk' ? props.milkCarton() : props.sandwich();
      const box = thing.userData.bounds;
      thing.position.y = -((box.min.y + box.max.y) / 2) * look.scale;
      thing.scale.setScalar(look.scale);
    } else {
      thing = this._pickupModel(type, mats);
    }
    thing.rotation.z = look.tilt;
    turning.add(thing);

    let aura = this._auras.get(type);
    if (!aura) {
      aura = createAuraMaterial(look.color);
      this._auras.set(type, aura);
    }
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), aura);
    halo.renderOrder = 4;
    root.add(halo);
    root.userData.turning = turning;
    this.group.add(root);
    return root;
  }

  _pickupModel(type, mats) {
    const parts = new Parts(mats);
    const label = (text, options, look) => mats.decal(this.textures.label(text, options), look);
    if (type === 'heatpatch') {
      parts.add('clothRed', superEllipsoid(0.24, 0.17, 0.045, 0.35, 0.35, 34));
      parts.add('cloth', superEllipsoid(0.26, 0.19, 0.026, 0.3, 0.3, 34));
      for (let i = -1; i <= 1; i++) {
        const y = i * 0.085;
        for (const side of [-1, 1]) {
          parts.add('energyOrange', taperTube([[-0.16, y, side * 0.042], [-0.05, y + 0.024, side * 0.052], [0.05, y - 0.024, side * 0.052], [0.16, y, side * 0.042]], 0.011, 8));
        }
      }
    } else if (type === 'glasses') {
      for (const side of [-1, 1]) {
        parts.add('brass', new THREE.TorusGeometry(0.115, 0.014, 10, 36), { p: [side * 0.145, 0, 0], s: [1.1, 0.86, 1] });
        parts.add('glass', lathe([[0.108, 0], [0.07, 0.012], [0, 0.016]], 28, { smooth: true }), { p: [side * 0.145, 0, 0], r: [Math.PI / 2, 0, 0], s: [1.1, 1, 0.86] });
        parts.add('brass', taperTube([[side * 0.27, 0.03, 0], [side * 0.275, 0.03, -0.16], [side * 0.265, 0.02, -0.28], [side * 0.26, -0.05, -0.34]], 0.01, 8));
        parts.add('lip', superEllipsoid(0.012, 0.024, 0.01, 1, 1, 10), { p: [side * 0.036, -0.035, -0.02] });
      }
      parts.add('brass', taperTube([[-0.03, 0.02, 0], [0, 0.04, 0.012], [0.03, 0.02, 0]], 0.012, 8));
    } else {
      // Overtime slip, signed by somebody who has gone home
      const print = label('OVERTIME\nx2\nAPPROVED', { w: 256, h: 320, bg: '#fff3c4', fg: '#1a3592', border: true, wear: 0.2 }, { glow: 0.3 });
      parts.add('paper', bevelBox(0.4, 0.5, 0.012, 0.004, 2));
      for (const side of [-1, 1]) {
        parts.add(print, new THREE.PlaneGeometry(0.385, 0.482), { p: [0, 0, side * 0.0075], r: [0, side > 0 ? 0 : Math.PI, 0] });
      }
      parts.add('brass', bevelBox(0.11, 0.05, 0.035, 0.01, 2), { p: [0, 0.25, 0] });
      parts.add('steelDark', taperTube([[-0.04, 0.26, 0.02], [0, 0.315, 0.012], [0.04, 0.26, 0.02]], 0.007, 6));
    }
    return parts.build();
  }

  _removePickup(index) {
    const list = this.pickups;
    const item = list[index];
    list[index] = list[list.length - 1];
    list.pop();
    item.alive = false;
    item.view.visible = false;
    const shelf = this._freePickups.get(item.type);
    if (shelf) shelf.push(item.view);
    else this._freePickups.set(item.type, [item.view]);
    item.view = null;
  }

  _stepPickups(dt) {
    const { physics, hero, particles, bus } = this.ctx;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const item = this.pickups[i];
      item.age += dt;
      if (item.temporary && item.age > PICKUP_LIFE) {
        this._removePickup(i);
        continue;
      }
      if (item.flying) {
        item.vy -= 20 * dt;
        item.x += item.vx * dt;
        const y = item.y + item.vy * dt;
        const ground = physics && item.vy < 0 ? physics.groundAt(item.x, item.y + 0.1) : null;
        if (ground !== null && y <= ground + 0.1) {
          item.y = ground + 0.1;
          item.vy = -item.vy * 0.38;
          item.vx *= 0.5;
          if (item.vy < 1.4) {
            item.flying = false;
            item.vx = 0;
            item.vy = 0;
          }
        } else {
          item.y = y;
        }
        if (physics && item.y < physics.killY) {
          this._removePickup(i);
          continue;
        }
      }
      if (!hero || !hero.alive || hero.scripted) continue;

      const b = hero.body;
      const hx = b.x;
      const hy = b.y + b.h * 0.5;
      const cy = item.y + PICKUP_CENTRE;
      const dx = hx - item.x;
      const dy = hy - cy;
      const distance = Math.hypot(dx, dy) || 1;
      if (distance < MAGNET && item.age > 0.3) {
        const pull = (5 + 13 * (1 - distance / MAGNET)) * dt;
        const k = Math.min(1, pull / distance);
        item.x += dx * k;
        item.y += dy * k;
        item.flying = false;
      }
      if (item.age > 0.18 && circleBox(item.x, item.y + PICKUP_CENTRE, 0.42, b)) {
        const { type, x } = item;
        const y = item.y + PICKUP_CENTRE;
        this._removePickup(i);
        hero.give(type);
        this._sound('pickup', x, 0.8);
        if (particles) {
          const color = PICKUP_LOOKS[type].color;
          particles.emit('spark', { x, y, z: 0.3, vy: 2, spread: 4.5, count: 18, color });
          particles.emit('ember', { x, y, z: 0.3, vy: 1.5, spread: 1.4, count: 8, color });
        }
        if (this.ctx.pipeline) this.ctx.pipeline.flashLight({ x, y, z: 1.1 }, PICKUP_LOOKS[type].color, 50, 0.25);
        if (bus) bus.emit('pickup', { type, x, y });
      }
    }
  }

  _placePickup(item, dt) {
    const { view } = item;
    const bob = item.flying ? 0 : Math.sin(this._clock * 2.8 + item.phase) * 0.07;
    view.position.set(item.x, item.y + PICKUP_CENTRE + bob, 0.1);
    const born = clamp(item.age / 0.16, 0.05, 1);
    view.scale.setScalar(born * (1 + 0.04 * Math.sin(this._clock * 5 + item.phase)));
    // Swings to and fro so that the label stays readable
    view.userData.turning.rotation.y = Math.sin(this._clock * 1.7 + item.phase) * 0.75;
    const left = PICKUP_LIFE - item.age;
    view.visible = !(item.temporary && left < 2.5 && Math.sin(this._clock * 26) < -0.2);
  }

  // ---------------------------------------------------------------- frame
  step(dt) {
    this._stepHero(dt);
    this._stepWave(dt);
    this._stepEnemy(dt);
    this._stepPickups(dt);
  }

  update(dt, time) {
    this._clock += dt;
    let n = 0;
    for (const shot of this._heroShots) {
      if (n >= MAX_COMETS) break;
      const length = Math.min(1.7, 0.45 + shot.travelled);
      this._drawGlow(n++, shot, shot.color, length, 0.42, 0.34, 0.085);
    }
    for (const shot of this.enemyShots) {
      if (shot.spent) continue;
      if (shot.view) this._placeView(shot);
      if (shot.kind === 'beam' || n >= MAX_COMETS) continue;
      const beat = 1 + 0.12 * Math.sin(this._clock * 30 + shot.spin);
      const length = Math.min(shot.look.length, 0.4 + shot.travelled);
      const core = shot.kind === 'bolt' ? shot.r * 2 * beat : 0;
      this._drawGlow(n++, shot, shot.color, length * beat, shot.look.width * beat, core, core);
    }
    for (const batch of [this._comets, this._cores]) {
      batch.count = n;
      batch.visible = n > 0;
      if (n === 0) continue;
      batch.instanceMatrix.needsUpdate = true;
      batch.instanceColor.needsUpdate = true;
    }

    const seconds = this._clock % 3600;
    for (const aura of this._auras.values()) aura.uniforms.uTime.value = seconds;
    for (const item of this.pickups) this._placePickup(item, dt);
  }

  _drawGlow(index, shot, color, length, width, coreLength, coreWidth) {
    const angle = Math.atan2(shot.vy, shot.vx);
    const y = shot.kind === 'wave' ? shot.y + 0.28 : shot.y;
    this._q.setFromAxisAngle(this._z, angle);
    this._p.set(shot.x, y, shot.z + 0.03);
    this._m.compose(this._p, this._q, this._s.set(length, width, 1));
    this._comets.setMatrixAt(index, this._m);
    this._comets.setColorAt(index, color);

    const hidden = coreLength <= 0;
    this._p.z = shot.z;
    this._m.compose(this._p, this._q, this._s.set(hidden ? 1e-5 : coreLength, hidden ? 1e-5 : coreWidth, hidden ? 1e-5 : coreWidth));
    this._cores.setMatrixAt(index, this._m);
    // Nearly white in the middle, whatever the colour of the light
    this._color.copy(color).multiplyScalar(0.7);
    this._color.r += 1.5;
    this._color.g += 1.4;
    this._color.b += 1.3;
    this._cores.setColorAt(index, this._color);
  }

  _placeView(shot) {
    const { view } = shot;
    view.position.set(shot.x, shot.y, shot.z);
    switch (shot.kind) {
      case 'rocket':
        view.rotation.set(0, 0, Math.atan2(shot.vy, shot.vx));
        view.rotateX(shot.age * 6);
        break;
      case 'stamp': {
        // Upright and legible. It is a legal document.
        const s = Math.min(1, 0.4 + shot.age * 6);
        view.rotation.set(0, 0.16 * Math.sin(shot.age * 9), 0.12 * Math.sin(shot.age * 7));
        view.scale.setScalar(s * (shot.r / SHOT_KINDS.stamp.r));
        break;
      }
      case 'tag':
        view.rotation.set(0.25 * Math.sin(shot.age * 8), 0, shot.age * shot.spin);
        break;
      case 'wave': {
        const fade = clamp((shot.life - shot.age) * 4, 0.05, 1);
        const beat = 1 + 0.1 * Math.sin(shot.age * 34);
        const size = shot.r / SHOT_KINDS.wave.r;
        view.rotation.set(0, 0, 0);
        view.scale.set(size * (0.85 + 0.15 * beat), size * beat * fade, size);
        break;
      }
      case 'beam': {
        const left = clamp(1 - shot.age / shot.life, 0.02, 1);
        const thick = left * (1 + 0.25 * Math.sin(shot.age * 120));
        view.rotation.set(0, 0, Math.atan2(shot.dy, shot.dx));
        view.scale.set(shot.length, Math.max(0.05, thick) * 1.8, Math.max(0.05, thick) * 1.8);
        break;
      }
      default:
    }
  }

  clear() {
    while (this._heroShots.length) this._dropHero(this._heroShots.length - 1);
    while (this.enemyShots.length) this._removeShot(this.enemyShots.length - 1);
    while (this.pickups.length) this._removePickup(this.pickups.length - 1);
    this._wave = null;
    this._comets.count = 0;
    this._cores.count = 0;
  }

  // Puts one of every pickup on the shelf, so that the first one costs nothing in a fight.
  prewarm() {
    for (const type of PICKUP_TYPES) {
      if (this._freePickups.has(type)) continue;
      const view = this._buildPickup(type);
      view.visible = false;
      this._freePickups.set(type, [view]);
    }
  }

  _sound(name, x, gain = 1) {
    if (this.ctx.audio) this.ctx.audio.sfx(name, { x, gain });
  }
}