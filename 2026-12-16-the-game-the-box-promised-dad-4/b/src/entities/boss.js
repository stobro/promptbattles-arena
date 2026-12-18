// The fight against the Balloon Payment.
//
// He stands behind the lane, rises through the floor and reaches forward into it with both
// arms. Len stays on z = 0.
//
// start({ fast, x })  rises out of the floor; fast = the short entrance of the trailer
// step(dt)            fixed step: decisions, blows, everything that can hurt
// update(dt, time)    once per frame: model, hit boxes, the destruction (on real time)
// hit(part, damage)   false = that was armour. Big damage (the Back Crack) always counts.
// finish()            ends the contract now, whatever is left of it
// reset()             puts him away
// prewarm()           compiles his shaders while something else is on the screen
//
// active        from start() until the last piece has gone
// mortal        false: the last point is never taken by a shot, only by finish()
// phase         0 = asleep, 1, 2, 3 = inflating
// state         'asleep' 'rise' 'idle' 'stamp' 'claw' 'volley' 'suction' 'inflate' 'stagger'
//               'finish' 'gone'
// tug           0..1, how far the milk has come out of its holster
// hitBoxes      { part, x, y, w, h, active, weak }: x = centre, y = underside. He is further
//               back than Len, so the boxes lie where the camera sees the part on z = 0.
// dangerZones() { kind, x, y, w, h, eta, advice }, boxes like above, eta in seconds.
//               kind 'stamp' | 'claw' | 'pull', advice 'leave' | 'jump' | 'slide' | 'away'.
//               Waves, rockets and bolts are in arsenal.enemyShots.
//
// Events: bossStart { name, x }   bossReady   bossPhase { phase }   bossStamp { x, y }
//         bossHit { part, x, y, damage, health }   bossDefeated { x, y, points, name }
//         bossBreak { x, y }   bossGone   milkTaken { x, y }
// Sounds: bossRise bossRoar bossStep bossStamp stampRaise clawSweep rocket vault suction
//         inflate bossHurt

import * as THREE from 'three';
import { Rng, TAU, clamp, damp, lerp, ease, smoothstep } from '../core/math.js';
import { BOSS } from '../data/tuning.js';
import { lathe, bevelBox, taperTube, projectUV, tileUV } from '../render/geometry.js';
import { overlapBox } from '../systems/physics.js';
import { Parts } from '../world/props.js';
import { tuned } from './arsenal.js';
import { BossModel } from './boss-model.js';

const NAME = BOSS && typeof BOSS.name === 'string' ? BOSS.name : 'The Balloon Payment';
const MAX_HEALTH = tuned(BOSS, ['health', 'maxHealth', 'hp'], 220);
const DAMAGE = tuned(BOSS, ['damage', 'contactDamage'], 1);
const POINTS = tuned(BOSS, ['score', 'points'], 25000);
const DEBT = 4812650;

const PHASE_2 = 0.66;
const PHASE_3 = 0.33;
const CRACK_LEVEL = 6;            // damage in one blow from which armour stops mattering

const DEPTH = -11;                // where he stands
const STAMP_Z = -1.2;
const CLAW_Z = -0.45;
const FOLLOW = 4.5;               // metres he is prepared to walk after a debtor
const BURIED = -17.5;

const STAMP_WARN = 0.85;
const SLAM = 0.13;
const CLAW_WARN = 0.75;
const CLAW_SPEED = 11;
const CLAW_FOLLOW = 34;
const CLAW_SPAN = 6.6;
const SUCTION = 3.6;
const PULL = 3;
const STAGGER = 1.7;
const END_DELAY = 0.95;           // real seconds between the last shot and the big one
const END_SECONDS = 3.3;

const PLANS = {
  1: { order: ['stamp', 'claw', 'volley', 'stamp', 'suction'], rest: 0.75, stamps: 1, sweeps: 1, rockets: 4, hurry: 1 },
  2: { order: ['claw', 'stamp', 'suction', 'volley', 'stamp'], rest: 0.55, stamps: 2, sweeps: 2, rockets: 6, hurry: 1.15 },
  3: { order: ['inflate', 'stamp', 'claw', 'inflate', 'volley', 'suction'], rest: 0.35, stamps: 3, sweeps: 2, rockets: 8, hurry: 1.32 },
};

const money = (value) => Math.max(0, Math.round(value)).toLocaleString('en-US');

export class Boss {
  constructor(ctx) {
    this.ctx = ctx;
    this.name = NAME;
    this.model = new BossModel(ctx.mats, ctx.textures);
    this.model.root.visible = false;
    this.model.root.rotation.y = -Math.PI / 2;
    this.model.onStep = (at) => this._footfall(at);
    this.maxHealth = MAX_HEALTH;
    this.mortal = true;

    // The core comes first: a Back Crack counts for the first box it reaches.
    this.hitBoxes = ['core', 'dome', 'armStamp', 'armClaw', 'face'].map((part) => ({
      part, x: 0, y: -100, w: 1, h: 1, active: false, weak: false,
    }));
    this._box = Object.fromEntries(this.hitBoxes.map((box) => [box.part, box]));

    this._rng = new Rng(481265);
    this._zones = [];
    this._zone = { kind: '', x: 0, y: 0, w: 0, h: 0, eta: 0, advice: '' };
    this._stampAt = new THREE.Vector3();
    this._clawAt = new THREE.Vector3();
    this._lookAt = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._pose = {};

    this._buildHatch();
    this._buildMarkers();
    if (ctx.scene) ctx.scene.add(this.model.root, this._hatch, this._marker, this._line);
    this._clear();
  }

  // ---------------------------------------------------------------- scenery he brings along
  // The floor he comes out of. It was listed as a basement.
  _buildHatch() {
    const { mats } = this.ctx;
    const rng = new Rng(77);
    const lid = new Parts(mats);
    lid.add('steelDark', tileUV(lathe([[7.9, -0.1], [7.9, 0.05], [7.6, 0.09], [0, 0.05]], 64), 12, 4));
    lid.add('hazard', tileUV(lathe([[7.62, 0.07], [7.58, 0.14], [7.1, 0.14], [7.06, 0.07]], 64), 40, 0.5));
    const glow = new Parts(mats);
    glow.add('energyOrange', new THREE.TorusGeometry(6.8, 0.11, 8, 72), { p: [0, 0.1, 0], r: [Math.PI / 2, 0, 0] });

    this._hatch = new THREE.Group();
    this._hatch.name = 'bossHatch';
    this._hatch.add(lid.build(false), glow.build(false));

    this._slabs = [];
    const looks = ['plaster', 'plasterViolet', 'concrete'];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU + rng.range(-0.08, 0.08);
      const w = rng.range(1.5, 2.5);
      const parts = new Parts(mats);
      parts.add(looks[i % 3], projectUV(bevelBox(rng.range(1, 1.6), 0.34, w, 0.07, 2), 2.4));
      const slab = parts.build();
      const out = rng.range(7.9, 8.5);
      slab.position.set(Math.cos(a) * out, 0, Math.sin(a) * out);
      slab.rotation.order = 'YZX';
      slab.rotation.y = -a;
      slab.userData.tilt = rng.range(0.3, 0.75);
      slab.userData.roll = rng.range(-0.22, 0.22);
      slab.userData.height = rng.range(0.18, 0.5);
      this._slabs.push(slab);
      this._hatch.add(slab);
    }
    this._hatch.visible = false;
  }

  _buildMarkers() {
    const { mats } = this.ctx;
    // Outline of the stamp on the floor: sign here
    const frame = new Parts(mats);
    const w = 1.5;
    const d = 0.95;
    const corners = [[-w, 0, -d], [w, 0, -d], [w, 0, d], [-w, 0, d], [-w, 0, -d]];
    for (let i = 0; i < 4; i++) frame.add('neonRed', taperTube([corners[i], corners[i + 1]], 0.045, 8, { linear: true }));
    for (const s of [-1, 1]) frame.add('neonRed', taperTube([[-0.6, 0, -0.5 * s], [0.6, 0, 0.5 * s]], 0.05, 8, { linear: true }));
    this._marker = frame.build(false);
    this._marker.name = 'stampMarker';
    this._marker.visible = false;

    this._line = new THREE.Mesh(taperTube([[-0.5, 0, 0], [0.5, 0, 0]], 0.03, 8, { linear: true }), mats.neon('#ff3a48', 3));
    this._line.name = 'clawMarker';
    this._line.castShadow = false;
    this._line.receiveShadow = false;
    this._line.visible = false;
  }

  _clear() {
    this.active = false;
    this.state = 'asleep';
    this.phase = 0;
    this.health = this.maxHealth;
    this.tug = 0;
    this.t = 0;
    this.x = 0;
    this._home = 0;
    this._floor = 0;
    this._beat = '';
    this._beatT = 0;
    this._left = 0;
    this._turn = 0;
    this._fast = false;
    this._rumble = 0;
    this._open = 0;
    this._openShown = 0;
    this._inflation = 0;
    this._swell = 0;
    this._flash = 0;
    this._owed = DEBT;
    this._displayRest = 0;
    this._message = '';
    this._messageTime = 0;
    this._aimX = 0;
    this._ground = 0;
    this._stampSpeed = 7;
    this._side = -1;
    this._low = true;
    this._struck = false;
    this._shots = 0;
    this._shotRest = 0;
    this._hurtRest = 0;
    this._wind = 0;
    this._end = 0;
    this._broken = false;
    for (const box of this.hitBoxes) box.active = false;
  }

  async prewarm() {
    const { pipeline } = this.ctx;
    if (!pipeline || this.active) return;
    const shown = [this.model.root, this._hatch, this._marker, this._line];
    const compiled = shown.map((object) => {
      const before = object.visible;
      object.visible = true;
      const done = pipeline.precompile(object);
      object.visible = before;
      return done;
    });
    await Promise.all(compiled);
  }

  // ---------------------------------------------------------------- coming
  start({ fast = false, x } = {}) {
    this.model.reset();
    this._clear();
    const { stages, physics, hero, fx, sky, rig } = this.ctx;
    const stage = stages ? stages.current : null;
    const bounds = physics ? physics.bounds : null;
    let home = x ?? (stage && stage.boss ? stage.boss.x : undefined);
    if (!Number.isFinite(home)) {
      const width = bounds ? bounds.maxX - bounds.minX : Infinity;
      home = width < 70 ? (bounds.minX + bounds.maxX) / 2 : (hero ? hero.x : 0) + 4;
    }
    this._home = home;
    this.x = home;
    this._floor = stage && stage.spawn ? stage.spawn.y : 0;
    this._fast = fast;
    this.active = true;
    this.phase = 1;
    this.state = 'rise';

    const root = this.model.root;
    root.position.set(home, this._floor + BURIED, DEPTH);
    root.rotation.set(0, -Math.PI / 2, 0);
    root.visible = true;
    this._hatch.position.set(home, this._floor, DEPTH);
    this._hatch.visible = true;
    this._raiseSlabs(0);

    this._sound('bossRise', home, 1);
    if (sky && sky.pulse) sky.pulse(1);
    if (rig) rig.shake(0.5);
    if (fx) {
      for (const side of [-1, 0, 1]) {
        fx.explode(home + side * 5, this._floor, DEPTH + 6 - Math.abs(side) * 2, 2.6, { delay: Math.abs(side) * 0.12, debris: 8 });
      }
    }
    this._event('bossStart', { name: this.name, x: home });
  }

  _raiseSlabs(k) {
    for (const slab of this._slabs) {
      const { tilt, roll, height } = slab.userData;
      slab.position.y = lerp(-0.2, height, k);
      slab.rotation.z = tilt * k;
      slab.rotation.x = roll * k;
    }
  }

  _stepRise(dt, hero) {
    const seconds = this._fast ? 1.9 : 3.2;
    const k = clamp(this.t / seconds, 0, 1);
    this.model.root.position.y = this._floor + lerp(BURIED, 0, ease.outCubic(k));
    this._raiseSlabs(ease.outCubic(clamp(this.t / 0.5, 0, 1)));
    this._rumble -= dt;
    if (this._rumble <= 0) {
      this._rumble = 0.11;
      const { rig } = this.ctx;
      const a = this._rng.range(0, Math.PI);
      if (rig) rig.shake(0.13 * (1 - k * 0.5));
      this._emit('dust', { x: this.x + Math.cos(a) * 7, y: this._floor + 0.2, z: DEPTH + Math.sin(a) * 7, vy: 3, spread: 3, count: 5, size: 1.4 });
      this._emit('ember', { x: this.x + Math.cos(a) * 6, y: this._floor + 0.3, z: DEPTH + Math.sin(a) * 6, vy: 6, spread: 3, count: 4 });
    }
    if (k < 1) return;
    this.model.root.position.y = this._floor;
    this._sound('bossRoar', this.x, 1);
    const { rig, pipeline } = this.ctx;
    if (rig) rig.shake(0.55);
    if (pipeline) pipeline.addShockRing(this._v.set(this.x, this._floor + 6, DEPTH + 6), 0.9, 1);
    this._say('PAY NOW', 1.2);
    this._event('bossReady', { x: this.x });
    this._go('idle');
    this.t = this._plan().rest * 0.5;
    if (hero) this._aimX = hero.x;
  }

  // ---------------------------------------------------------------- simulation
  _plan() {
    return PLANS[clamp(this.phase, 1, 3)];
  }

  _go(state, beat = '') {
    this.state = state;
    this.t = 0;
    this._setBeat(beat);
  }

  _setBeat(beat) {
    this._beat = beat;
    this._beatT = 0;
  }

  step(dt) {
    const hero = this.ctx.hero;
    if (!this.active || !hero || dt <= 0) return;
    this.t += dt;
    this._beatT += dt;
    this._hurtRest = Math.max(0, this._hurtRest - dt);
    if (this.state === 'finish') return;
    if (this.state === 'rise') {
      this._stepRise(dt, hero);
      return;
    }
    this._stroll(dt, hero);
    switch (this.state) {
      case 'stamp': this._stepStamp(dt, hero); break;
      case 'claw': this._stepClaw(dt, hero); break;
      case 'volley': this._stepVolley(dt, hero); break;
      case 'suction': this._stepSuction(dt, hero); break;
      case 'inflate': this._stepInflate(dt, hero); break;
      case 'stagger':
        this._open = 1;
        if (this.t > STAGGER) this._rest();
        break;
      default:
        this._open = 0;
        if (this.t >= this._plan().rest && hero.alive && !hero.scripted && !hero.isSpecial) this._next(hero);
    }
    if (this.state !== 'suction') this.tug = Math.max(0, this.tug - dt * 1.5);
    const swollen = this.phase < 3 ? 0 : lerp(1, 0.35, clamp(this.health / (this.maxHealth * PHASE_3), 0, 1));
    this._inflation = damp(this._inflation, clamp(swollen + this._swell, 0, 1), 3, dt);
  }

  // Goes after him, at the pace of an institution.
  _stroll(dt, hero) {
    if (this.state === 'stamp' && this._beat === 'hold') return;
    if (this.state === 'suction' || this.state === 'stagger') return;
    const wish = clamp(hero.x, this._home - FOLLOW, this._home + FOLLOW);
    const gap = wish - this.x;
    if (Math.abs(gap) > 0.6) this.x += clamp(gap * 0.8, -1.7, 1.7) * dt;
  }

  _rest() {
    this._open = 0;
    this._swell = 0;
    this._go('idle');
  }

  _next(hero) {
    const plan = this._plan();
    const attack = plan.order[this._turn % plan.order.length];
    this._turn++;
    switch (attack) {
      case 'stamp':
        this._left = plan.stamps;
        this._aimX = this._lane(hero.x);
        this._sound('stampRaise', this._aimX, 0.9);
        this._say('DUE IN FULL', 1.2);
        this._go('stamp', 'raise');
        break;
      case 'claw':
        this._left = plan.sweeps;
        this._side = this._rng.next() < 0.65 ? -1 : 1;
        this._low = this._rng.next() < 0.5;
        this._startSweep(hero);
        this._go('claw', 'reach');
        break;
      case 'volley':
        this._shots = plan.rockets;
        this._shotRest = 0.4;
        this._say('FINAL NOTICE', 1.6);
        this._go('volley');
        break;
      case 'suction':
        this._sound('vault', this.x, 1);
        this._say('COLLECTING', SUCTION);
        this._wind = 0;
        this._go('suction');
        break;
      default:
        this._sound('inflate', this.x, 1);
        this._say('+ INTEREST', 1.8);
        this._struck = false;
        this._go('inflate');
    }
  }

  _lane(x) {
    const physics = this.ctx.physics;
    if (!physics) return x;
    return clamp(x, physics.bounds.minX + 1.7, physics.bounds.maxX - 1.7);
  }

  _groundBelow(x, y) {
    const physics = this.ctx.physics;
    const ground = physics ? physics.groundAt(x, y + 0.4) : null;
    return ground === null || ground === undefined || ground < this._floor - 1 ? this._floor : ground;
  }

  // ---------------------------------------------------------------- the stamp
  _stepStamp(dt, hero) {
    const warn = STAMP_WARN / this._plan().hurry;
    if (this._beat === 'raise') {
      const k = clamp(this._beatT / warn, 0, 1);
      if (k < 0.68) {
        this._aimX = damp(this._aimX, this._lane(hero.x + hero.vx * 0.22), 9, dt);
        this._ground = this._groundBelow(this._aimX, hero.y);
      }
      this._stampAt.set(this._aimX, this._ground + lerp(4, 5.6, k), STAMP_Z);
      this._stampSpeed = 10;
      if (k >= 1) {
        this._struck = false;
        this._setBeat('slam');
      }
    } else if (this._beat === 'slam') {
      this._stampAt.y = this._ground;
      this._stampSpeed = 34;
      if (!this._struck && this._beatT >= SLAM) {
        this._struck = true;
        this._stampLands(hero);
        this._setBeat('hold');
      }
    } else if (this._beatT > (this._left > 1 ? 0.3 : 0.85)) {
      this._left--;
      if (this._left > 0) {
        this._sound('stampRaise', this._aimX, 0.7);
        this._setBeat('raise');
      } else {
        this._rest();
      }
    }
  }

  _stampLands(hero) {
    const x = this._aimX;
    const y = this._ground;
    const { rig, fx, arsenal, pipeline, time } = this.ctx;
    if (overlapBox({ x, y, w: 2.8, h: 2.1 }, hero.body)) hero.damage(DAMAGE, x);
    if (arsenal) {
      for (const side of [-1, 1]) {
        arsenal.fireEnemy('wave', { x: x + side * 1.75, y, z: 0 }, { x: side * 8.4, y: 0 }, { damage: DAMAGE, life: 0.95, owner: this });
      }
    }
    this._sound('bossStamp', x, 1);
    if (rig) {
      rig.shake(0.55);
      rig.kick(0, -0.12);
    }
    if (time) time.hitstop(0.035);
    if (fx) {
      fx.impact(x - 1.3, y + 0.05, -0.5, 1, 'stone');
      fx.impact(x + 1.3, y + 0.05, 0.5, 1, 'stone');
    }
    if (pipeline) pipeline.addShockRing(this._v.set(x, y + 0.4, 0), 0.6, 1.1);
    this._emit('dust', { x, y: y + 0.1, z: 0.4, vy: 1, spread: 6, area: 1.2, count: 26, size: 0.9 });
    this._emit('notice', { x, y: y + 0.8, z: 0.4, vy: 5, spread: 4, count: 8 });
    this._event('bossStamp', { x, y });
  }

  // ---------------------------------------------------------------- the claw
  _startSweep(hero) {
    this._ground = this._groundBelow(hero.x, hero.y);
    this._from = hero.x + this._side * CLAW_SPAN;
    this._to = hero.x - this._side * CLAW_SPAN;
    this._struck = false;
    this._clawAt.set(this._from, this._ground + (this._low ? 0.1 : 1.14), CLAW_Z);
  }

  _clawBox() {
    const x = this._sweepX;
    return this._low
      ? { x, y: this._ground, w: 1.4, h: 1.25 }
      : { x, y: this._ground + 1.12, w: 1.6, h: 2 };
  }

  _stepClaw(dt, hero) {
    const hurry = this._plan().hurry;
    const direction = Math.sign(this._to - this._from);
    if (this._beat === 'reach') {
      this._sweepX = this._from;
      this._clawAt.x = this._from;
      if (this._beatT >= CLAW_WARN / hurry) {
        this._sound('clawSweep', this._from, 1);
        this._setBeat('sweep');
      }
      return;
    }
    const speed = CLAW_SPEED * lerp(1, hurry, 0.5);
    this._sweepX += direction * speed * dt;
    // The hand trails its target; aim ahead by exactly that much
    this._clawAt.x = this._sweepX + (direction * speed) / CLAW_FOLLOW;
    if (!this._struck && overlapBox(this._clawBox(), hero.body)) {
      if (hero.damage(DAMAGE, this._sweepX - direction)) this._struck = true;
    }
    this._rumble -= dt;
    if (this._rumble <= 0) {
      this._rumble = 0.035;
      if (this._low) {
        this._emit('spark', { x: this._sweepX, y: this._ground + 0.08, z: CLAW_Z, vx: -direction * 4, vy: 3, spread: 3, count: 3 });
        this._emit('dust', { x: this._sweepX, y: this._ground + 0.1, z: CLAW_Z, vy: 1, spread: 1.6, count: 1, size: 0.8 });
      }
    }
    if ((this._sweepX - this._to) * direction < 0) return;
    this._left--;
    if (this._left > 0) {
      this._side = -this._side;
      this._low = !this._low;
      this._startSweep(hero);
      this._setBeat('reach');
    } else {
      this._rest();
    }
  }

  // ---------------------------------------------------------------- post
  _stepVolley(dt) {
    this._shotRest -= dt;
    if (this._shots > 0) {
      if (this._shotRest > 0) return;
      this._shotRest = 0.2 / this._plan().hurry;
      this._shots--;
      const turret = this.model.joints.turrets[this._shots % 2];
      const at = turret.muzzle.getWorldPosition(this._v);
      const side = Math.sign(at.x - this.x) || 1;
      const { arsenal, fx, rig } = this.ctx;
      if (arsenal) {
        arsenal.fireEnemy('rocket', at, { x: side * this._rng.range(2.4, 5.4), y: this._rng.range(4.6, 6.4) }, {
          damage: DAMAGE, homing: 1.9, life: 4.4, owner: this,
        });
      }
      if (fx) fx.muzzle(at, { x: side * 0.6, y: 0.8, z: 0 });
      if (rig) rig.shake(0.07);
      this._sound('rocket', at.x, 0.8);
      return;
    }
    if (this._shotRest < -0.9) this._rest();
  }

  // ---------------------------------------------------------------- he wants the milk
  _stepSuction(dt, hero) {
    const t = this.t;
    const force = smoothstep(0.35, 0.9, t) * (1 - smoothstep(SUCTION - 0.45, SUCTION, t));
    this._open = t < SUCTION - 0.35 ? 1 : 0;
    if (t >= 0.35 && this._wind === 0) {
      this._wind = 0.001;
      this._sound('suction', this.x, 1);
    }
    const b = hero.body;
    const gap = this.x - b.x;
    if (force > 0 && !hero.isSpecial && !hero.invulnerable && Math.abs(gap) > 0.15) {
      const dx = Math.sign(gap) * Math.min(Math.abs(gap), PULL * force * dt);
      const physics = this.ctx.physics;
      if (!physics || physics.canFit(b.x + dx, b.y, b.w, b.h)) b.x += dx;
    }
    const near = Math.abs(gap) < 1.7 && force > 0.5;
    this.tug = clamp(this.tug + (near ? 0.6 : -0.8) * dt, 0, 1);
    if (this.tug >= 1) this._takeMilk(hero);

    this._wind -= dt;
    if (force > 0.2 && this._wind <= 0) {
      this._wind = 0.04;
      const x = hero.x + this._rng.range(-6, 6);
      const y = this._floor + this._rng.range(0.2, 3.4);
      const pull = { vx: (this.x - x) * 1.3, vy: (this._floor + 5.9 - y) * 1.2, vz: -5 };
      const paper = this._rng.next() < 0.3;
      this._emit(paper ? 'notice' : 'dust', { x, y, z: 0.6, ...pull, spread: 0.6, count: 1, size: paper ? undefined : 0.5, life: 1, gravity: 0 });
    }
    if (t >= SUCTION) this._rest();
  }

  // It can be caught again. He has caught worse.
  _takeMilk(hero) {
    this.tug = 0;
    const { arsenal } = this.ctx;
    if (!hero.hasMilk || hero.shielded || !arsenal) return;
    hero.hasMilk = false;
    const item = arsenal.spawnPickup('milk', hero.x, hero.y + 1.4, { pop: true });
    if (item) {
      item.temporary = false;
      item.vx = (hero.x >= this.x ? 1 : -1) * 3.4;
      item.vy = 10;
    }
    this._event('milkTaken', { x: hero.x, y: hero.y + 1.4 });
  }

  // ---------------------------------------------------------------- growth
  _stepInflate(dt, hero) {
    const warn = 1.15 / this._plan().hurry;
    this._swell = 0.3 * smoothstep(0, warn, this.t) * (1 - smoothstep(warn, warn + 0.25, this.t));
    if (!this._struck && this.t >= warn) {
      this._struck = true;
      const box = this._box.face;
      const x = box.x;
      const y = box.y + box.h / 2;
      const aim = Math.atan2(hero.y + 0.8 - y, hero.x - x);
      const { arsenal, rig, pipeline } = this.ctx;
      const count = 8;
      const hole = this._rng.int(2, 5);      // there is always a way through
      for (let i = 0; i < count && arsenal; i++) {
        if (i === hole) continue;
        const a = aim + (i - (count - 1) / 2) * 0.2;
        arsenal.fireEnemy('bolt', { x, y, z: DEPTH + 7 }, { x: Math.cos(a) * 7.6, y: Math.sin(a) * 7.6 }, { damage: DAMAGE, radius: 0.18, owner: this });
      }
      this._sound('enemyShot', x, 1);
      if (rig) rig.shake(0.4);
      if (pipeline) pipeline.addShockRing(this._v.set(this.x, this._floor + 9, DEPTH + 4), 0.8, 1);
    }
    if (this.t > warn + 0.55) this._rest();
  }

  // ---------------------------------------------------------------- being hit
  _share(part) {
    let share = 0;
    if (part === 'core') share = 2;
    else if (part === 'dome') share = this.phase >= 3 ? 1.25 : 0.4;
    else if (part === 'armStamp') share = this.state === 'stamp' && this._beat === 'hold' ? 1.5 : 0.6;
    else if (part === 'armClaw') share = 0.6;
    return this.state === 'stagger' ? share * 1.5 : share;
  }

  hit(part, damage = 1) {
    if (!this.active || this.health <= 0 || this.state === 'rise' || this.state === 'finish') return false;
    const crack = damage >= CRACK_LEVEL;
    const share = crack ? 1 : this._share(part);
    if (share <= 0) {
      this._flash = Math.max(this._flash, 0.12);
      return false;
    }
    const amount = damage * share;
    this.health = Math.max(this.mortal ? 0 : 1, this.health - amount);
    this._flash = Math.max(this._flash, crack ? 1 : 0.3 + 0.2 * Math.min(1, share));
    const box = this._box[part] || this._box.face;
    const x = box.x;
    const y = box.y + box.h / 2;
    this._event('bossHit', { part, x, y, damage: amount, health: this.health });
    if (this.health <= 0) {
      this.finish();
      return true;
    }

    const left = this.health / this.maxHealth;
    const phase = left > PHASE_2 ? 1 : left > PHASE_3 ? 2 : 3;
    if (phase > this.phase) {
      this.phase = phase;
      this._turn = 0;
      this._stagger(x, y);
      this._event('bossPhase', { phase });
      const { arsenal, hero } = this.ctx;
      if (arsenal && hero) arsenal.spawnPickup(hero.health < hero.maxHealth * 0.6 ? 'sandwich' : 'coffee', this._lane(hero.x + 2.4 * hero.facing), hero.y + 3, { pop: true });
    } else if (crack) {
      this._stagger(x, y);
    } else if (this._hurtRest <= 0 && share >= 1) {
      this._hurtRest = 0.5;
      this._sound('bossHurt', x, 0.5);
    }
    return true;
  }

  _stagger(x, y) {
    this._swell = 0;
    this._go('stagger');
    this._say('ONE MOMENT', 1.5);
    this._sound('bossHurt', x, 1);
    const { fx, rig, time } = this.ctx;
    if (rig) rig.shake(0.5);
    if (time) time.hitstop(0.06);
    if (fx) {
      fx.explode(x, y, DEPTH + 6, 2.2, { debris: 8 });
      fx.explode(this.x + this._rng.range(-4, 4), this._floor + 7.5, DEPTH + 5, 1.7, { delay: 0.16, debris: 5 });
    }
  }

  // ---------------------------------------------------------------- going
  finish() {
    if (!this.active || this.state === 'finish') return;
    this.health = 0;
    this.model.root.position.y = this._floor;
    this._raiseSlabs(1);
    this._go('finish');
    this._end = 0;
    this._rumble = 0;
    this._broken = false;
    this._open = 1;
    this.tug = 0;
    for (const box of this.hitBoxes) box.active = false;
    const { arsenal, hero, time, rig } = this.ctx;
    if (arsenal) for (const shot of arsenal.enemyShots) shot.life = Math.min(shot.life, shot.age);
    if (hero) hero.invulnerable = Math.max(6, END_DELAY + END_SECONDS + 1);
    if (time) time.hitstop(0.1);
    if (rig) rig.shake(0.6);
    this._flash = 1;
    this._sound('bossHurt', this.x, 1);
    this._event('bossDefeated', { x: this.x, y: this._floor + 6, points: POINTS, name: this.name });
  }

  _updateEnd(real) {
    this._end += real;
    const { fx, rig, time, sky } = this.ctx;
    const x = this.x;
    const y = this._floor;
    if (this._end < END_DELAY) {
      this._rumble -= real;
      if (this._rumble <= 0) {
        this._rumble = 0.1;
        const rng = this._rng;
        if (fx) fx.explode(x + rng.range(-5, 5), y + rng.range(3, 12), DEPTH + rng.range(4, 6.5), rng.range(1.2, 2.4), { debris: 3 });
        if (rig) rig.shake(0.16);
      }
      return;
    }
    if (!this._broken) {
      this._broken = true;
      if (time) time.slowmo(0.3, 1.2);
      if (rig) {
        rig.shake(1);
        rig.punchFov(8);
      }
      if (fx) fx.colossal(x, y + 7, DEPTH + 1, END_SECONDS);
      if (sky && sky.pulse) sky.pulse(1.5);
      this._event('bossBreak', { x, y: y + 7 });
    }
    const progress = clamp((this._end - END_DELAY) / END_SECONDS, 0, 1);
    this.model.breakApart(progress);
    if (progress < 1) return;
    this.model.root.visible = false;
    this.active = false;
    this.state = 'gone';
    this._event('bossGone', {});
  }

  // True as soon as the last point is gone; state is 'gone' when the pieces are as well.
  isDefeated() {
    return this.state === 'finish' || this.state === 'gone';
  }

  reset() {
    const was = this.active;
    this.model.reset();
    this.model.root.visible = false;
    this._hatch.visible = false;
    this._marker.visible = false;
    this._line.visible = false;
    this._clear();
    if (was) this._event('bossGone', {});
  }

  // ---------------------------------------------------------------- for the autopilot
  dangerZones() {
    const out = this._zones;
    const z = this._zone;
    const hero = this.ctx.hero;
    out.length = 0;
    if (!this.active) return out;
    if (this.state === 'stamp' && this._beat !== 'hold') {
      const warn = STAMP_WARN / this._plan().hurry;
      z.kind = 'stamp';
      z.x = this._aimX;
      z.y = this._ground;
      z.w = 2.9;
      z.h = 2.2;
      z.eta = Math.max(0, (this._beat === 'raise' ? warn + SLAM : SLAM) - this._beatT);
      z.advice = 'leave';
      out.push(z);
    } else if (this.state === 'claw') {
      const box = this._clawBox();
      const direction = Math.sign(this._to - this._from);
      const gap = hero ? (hero.x - this._sweepX) * direction : 0;
      const wait = this._beat === 'reach' ? Math.max(0, CLAW_WARN / this._plan().hurry - this._beatT) : 0;
      if (gap > -1.2) {
        z.kind = 'claw';
        z.x = box.x;
        z.y = box.y;
        z.w = box.w;
        z.h = box.h;
        z.eta = wait + Math.max(0, gap - box.w / 2 - 0.3) / CLAW_SPEED;
        z.advice = this._low ? 'jump' : 'slide';
        out.push(z);
      }
    } else if (this.state === 'suction') {
      z.kind = 'pull';
      z.x = this.x;
      z.y = this._floor;
      z.w = 3.4;
      z.h = 3;
      z.eta = Math.max(0, 0.5 - this.t);
      z.advice = 'away';
      out.push(z);
    }
    return out;
  }

  // ---------------------------------------------------------------- frame
  update(dt, time) {
    if (!this.active) return;
    const clock = time && typeof time === 'object' ? time : null;
    const now = clock ? clock.now : time || 0;
    const real = clock ? (clock.paused ? 0 : clock.realDt) : dt;
    const model = this.model;
    const root = model.root;
    const hero = this.ctx.hero;

    this._flash = Math.max(0, this._flash - dt * 6);
    model.setFlash(this._flash);
    this._updateDisplay(real);

    if (this.state === 'finish') {
      this._marker.visible = false;
      this._line.visible = false;
      if (this._end >= END_DELAY) {
        this._updateEnd(real);
        return;
      }
    }

    root.position.x = this.x;
    const lean = hero ? clamp((hero.x - this.x) * 0.014, -0.1, 0.1) : 0;
    root.rotation.y = damp(root.rotation.y, -Math.PI / 2 + lean, 3, dt);
    model.setDamage(1 - this.health / this.maxHealth);
    model.setInflation(this._inflation);
    this._openShown = damp(this._openShown, this._open, this._open > this._openShown ? 6 : 9, dt);
    model.openFace(this._openShown < 0.01 ? 0 : this._openShown);

    const s = this._pose;
    s.mode = this.state === 'finish' ? 'stagger' : this.state;
    s.stamp = this.state === 'stamp' ? this._stampAt : null;
    s.claw = this.state === 'claw' ? this._clawAt : null;
    s.stampSpeed = this.state === 'stamp' ? this._stampSpeed : 5;
    s.clawSpeed = this.state === 'claw' ? (this._beat === 'sweep' ? CLAW_FOLLOW : 9) : 5;
    s.grip = this.state === 'claw' ? (this._low ? 0.1 : 0.45) : undefined;
    s.tremble = this.state === 'rise' ? 0.05 : this.state === 'finish' ? 0.14 : undefined;
    s.look = hero ? this._lookAt.set(hero.x, hero.y + 1.2, 0) : null;
    model.pose(s, dt, time);
    root.updateMatrixWorld(true);

    if (this.state === 'finish') {
      this._updateEnd(real);
      return;
    }
    this._placeBoxes();
    this._showMarkers(now);
    this._smoulder(dt);
  }

  // What is left to pay, or something more urgent.
  _updateDisplay(real) {
    this._messageTime = Math.max(0, this._messageTime - real);
    this._owed = damp(this._owed, DEBT * (this.health / this.maxHealth), 4, real);
    this._displayRest -= real;
    if (this._displayRest > 0) return;
    this._displayRest = 0.1;
    if (this.state === 'finish') this.model.setDisplay('PAID');
    else this.model.setDisplay(this._messageTime > 0 ? this._message : money(this._owed));
  }

  _say(text, seconds) {
    this._message = text;
    this._messageTime = seconds;
    this._displayRest = 0;
  }

  _placeBoxes() {
    const awake = this.state !== 'rise' && this.health > 0;
    const open = this._openShown > 0.55;
    this._placeBox('core', 2.3, 2.3, awake && open, true);
    this._placeBox('face', 3.6, 3.6, awake && !open, false);
    this._placeBox('dome', 8.6 * (1 + 0.2 * this._inflation), 3.8, awake, this.phase >= 3);
    this._placeBox('armStamp', 2.9, 1.4, awake, this.state === 'stamp' && this._beat === 'hold');
    this._placeBox('armClaw', 2.1, 2.2, awake, false);
  }

  // Slides a part along the line of sight until it lies in Len's plane.
  _placeBox(part, w, h, active, weak) {
    const box = this._box[part];
    const at = this.model.weakPoints[part].getWorldPosition(this._v);
    const camera = this.ctx.camera;
    let k = 1;
    if (camera && camera.position.z > 5 && at.z < -0.1) {
      k = clamp(camera.position.z / (camera.position.z - at.z), 0.5, 1);
      at.x = camera.position.x + (at.x - camera.position.x) * k;
      at.y = camera.position.y + (at.y - camera.position.y) * k;
    }
    box.w = w * k;
    box.h = h * k;
    box.x = at.x;
    box.y = at.y - box.h / 2;
    box.active = active;
    box.weak = weak;
  }

  _showMarkers(now) {
    const raising = this.state === 'stamp' && this._beat === 'raise';
    this._marker.visible = raising && Math.sin(now * (this._beatT > 0.45 ? 60 : 26)) > -0.35;
    if (raising) {
      this._marker.position.set(this._aimX, this._ground + 0.06, -0.55);
      this._marker.scale.setScalar(1 + 0.3 * Math.max(0, 1 - this._beatT * 3));
    }
    const reaching = this.state === 'claw' && this._beat === 'reach';
    this._line.visible = reaching && Math.sin(now * 44) > -0.3;
    if (reaching) {
      const k = smoothstep(0, 0.3, this._beatT);
      const length = Math.max(0.01, Math.abs(this._to - this._from) * k);
      this._line.position.set(this._from + (Math.sign(this._to - this._from) * length) / 2, this._ground + (this._low ? 0.5 : 1.75), -0.1);
      this._line.scale.set(length, 1, 1);
    }
  }

  _smoulder(dt) {
    if (this.phase < 2) return;
    this._smoke = (this._smoke || 0) - dt;
    if (this._smoke > 0) return;
    this._smoke = this.phase > 2 ? 0.06 : 0.13;
    const rng = this._rng;
    const x = this.x + rng.range(-4.5, 4.5);
    this._emit('ember', { x, y: this._floor + rng.range(5, 9), z: DEPTH + 5, vy: 2.5, spread: 1.6, count: 2 });
    if (rng.next() < 0.25) this._emit('spark', { x, y: this._floor + rng.range(5, 8), z: DEPTH + 5.4, vy: 1, vz: 2, spread: 4, count: 7 });
  }

  _footfall(at) {
    const { rig } = this.ctx;
    if (rig) rig.shake(0.16);
    this._sound('bossStep', at.x, 0.9);
    this._emit('dust', { x: at.x, y: at.y + 0.1, z: at.z + 1, vy: 1, spread: 3, count: 9, size: 1.1 });
  }

  // ---------------------------------------------------------------- small services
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