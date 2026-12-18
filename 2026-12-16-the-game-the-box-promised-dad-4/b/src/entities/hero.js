// Len Dombek, field technician, as something that can be played.
//
// step(dt, intent)  fixed step of the simulation: moves the body, fires, gets hurt.
// update(dt, time)  once per frame: puts the model where the body is and brings it to life.
//
// body              { x, y, w, h, vx, vy, onGround, ... } for PhysicsWorld; x, y = feet
// health, maxHealth
// meter, maxMeter   the Back Crack is ready when they are equal; addMeter(amount) fills it
// powers            seconds left: { coffee, heatpatch, glasses, overtime }
// hasMilk           shows or hides the carton in the holster on his belt
// invulnerable      read: can he be hurt right now. Write: true, false or a number of seconds.
// shielded          true: hits still hurt, but never knock the last point off (director mode)
// damage()          returns 'hurt', 'blocked' (heat patch) or false if nothing happened
// attachClamp(fn)   a Clamp has his boot. fn is called once he has shaken it off.
//                   Returns false if the boot is already taken.
// setScripted(on)   the scene owns model.root, his clips and his face; nothing simulates.
//
// Uses from ctx, whenever present: physics, arsenal, particles, fx, audio, bus, rig, time,
// enemies, props, input.
//
// Sounds: shot jump land knee footstep ladder slide hurt shield backCrackLoad backCrack
//         nearMiss power splash phonePick
// Events: shot jump land slide heroHurt {amount, health, x, y}  heroBlocked  heroDown
//         heroFell  nearMiss {x, y}  power {type, seconds}  specialStart {x, y}
//         special {x, y, radius}  specialReady  clampOn  clampOff  milk {has}  callAnswered

import * as THREE from 'three';
import { clamp, damp, lerp, ease } from '../core/math.js';
import { HERO, WEAPON, SPECIAL, PICKUPS } from '../data/tuning.js';
import { taperTube, place, mergeByMaterial } from '../render/geometry.js';
import { PARTICLE_TYPES } from '../effects/particles.js';
import { HeroModel } from './hero-model.js';
import { HeroAnimator, CLIMB_CYCLE, SPECIAL_TIMING } from './hero-animator.js';
import { tuned } from './arsenal.js';

const FIRE_INTERVAL = tuned(WEAPON, ['interval', 'fireInterval', 'cooldown'], 0.15);
const RAPID_INTERVAL = tuned(WEAPON, ['rapidInterval', 'coffeeInterval', 'fastInterval'], FIRE_INTERVAL * 0.5);
const MAX_METER = tuned(SPECIAL, ['maxMeter', 'meterMax', 'meter', 'cost'], 100);
const CRACK_AT = tuned(SPECIAL, ['windup', 'windUp', 'crackAt'], SPECIAL_TIMING.crack);
const CRACK_RADIUS = tuned(SPECIAL, ['radius', 'range'], 16);
const CRACK_SLOW = tuned(SPECIAL, ['slowmoScale', 'slowmo', 'slowScale'], 0.22);
const CRACK_SLOW_TIME = tuned(SPECIAL, ['slowmoSeconds', 'slowmoTime', 'slowSeconds'], 1.1);
const SANDWICH = tuned(PICKUPS.sandwich, ['health', 'heal', 'amount'], 3);
const POWER_SECONDS = {};
for (const [type, seconds] of [['coffee', 8], ['heatpatch', 10], ['glasses', 8], ['overtime', 10]]) {
  POWER_SECONDS[type] = tuned(PICKUPS[type], ['seconds', 'duration', 'time'], seconds);
}

const hasParticle = (name) => (Array.isArray(PARTICLE_TYPES) ? PARTICLE_TYPES.includes(name) : !!PARTICLE_TYPES && name in PARTICLE_TYPES);
const CASING = ['casing', 'shell', 'casings'].find(hasParticle) || null;

const NOTHING = Object.freeze({ x: 0, y: 0, jump: false, jumpHeld: false, fire: false, special: false, slide: false, aimY: 0 });
const DEG = Math.PI / 180;

function approach(value, target, amount) {
  return value < target ? Math.min(target, value + amount) : Math.max(target, value - amount);
}

export class Hero {
  constructor(ctx) {
    this.ctx = ctx;
    this.model = new HeroModel(ctx.mats, ctx.textures);
    this.animator = new HeroAnimator(this.model);
    this.animator.specialSpeed = SPECIAL_TIMING.crack / CRACK_AT;
    if (ctx.scene) ctx.scene.add(this.model.root);

    this.body = {
      x: 0, y: 0, vx: 0, vy: 0, w: HERO.width, h: HERO.height, onGround: false, dropThrough: false, stepUp: HERO.stepUp,
    };
    this.facing = 1;
    this.maxHealth = HERO.maxHealth;
    this.health = HERO.maxHealth;
    this.maxMeter = MAX_METER;
    this.meter = 0;
    this.powers = { coffee: 0, heatpatch: 0, glasses: 0, overtime: 0 };
    this.alive = true;
    this.shielded = false;
    this.scripted = false;
    this.ladder = null;
    this.sliding = 0;

    this._milk = null;
    this._hasMilk = false;
    this._glasses = this._buildGlasses();
    this._safe = { x: 0, y: 0 };
    this._muzzle = new THREE.Vector3(HERO.muzzleForward, HERO.muzzleHeight, 0);
    this._muzzleValid = false;
    this._aim = new THREE.Vector3(1, 0, 0);
    this._shotAt = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._groundAt = (x, y) => (this.ctx.physics ? this.ctx.physics.groundAt(x, y) : null);
    this._state = {};

    this.animator.onFootstep = (letter, surface) => this._footstep(surface);
    this.animator.onKneeClick = () => this._sound('knee', 0.8);
    this._clearTimers();
  }

  // ---------------------------------------------------------------- simple facts
  get x() { return this.body.x; }
  set x(value) { this.body.x = value; }
  get y() { return this.body.y; }
  set y(value) { this.body.y = value; }
  get vx() { return this.body.vx; }
  get vy() { return this.body.vy; }
  get onGround() { return this.body.onGround; }
  get isClimbing() { return !!this.ladder; }
  get isSliding() { return this.sliding > 0; }
  get isSpecial() { return !!this._special; }
  get isClamped() { return !!this._clamp; }
  get onPhone() { return this._phone > 0; }
  get specialReady() { return this.meter >= this.maxMeter; }

  get invulnerable() {
    return this._safeTime > 0 || !!this._special || !!this._recover || this.scripted || !this.alive;
  }

  set invulnerable(value) {
    this._safeTime = value === true ? Infinity : value === false ? 0 : Number(value) || 0;
  }

  get hasMilk() { return this._hasMilk; }
  set hasMilk(value) {
    const has = !!value;
    const changed = has !== this._hasMilk;
    this._hasMilk = has;
    if (has && !this._milk && this.ctx.props) {
      this._milk = this.ctx.props.milkCarton();
      this.model.sockets.milk.add(this._milk);
    }
    if (this._milk) this._milk.visible = has;
    if (changed) this._emit('milk', { has });
  }

  centre(out = new THREE.Vector3()) {
    return out.set(this.body.x, this.body.y + this.body.h * 0.55, 0);
  }

  // Where the next shot leaves the barrel. Follows the model as long as the pistol is up.
  muzzleWorld(out = new THREE.Vector3()) {
    const height = this.sliding > 0 ? HERO.slideMuzzleHeight : HERO.muzzleHeight;
    const reach = HERO.muzzleForward;
    const x = this.facing * (0.1 + Math.abs(this._aim.x) * reach);
    const y = height + this._aim.y * reach;
    const m = this._muzzle;
    if (this._muzzleValid && Math.abs(m.x - x) < 0.34 && Math.abs(m.y - y) < 0.24) {
      return out.set(this.body.x + m.x, this.body.y + m.y, m.z);
    }
    return out.set(this.body.x + x, this.body.y + y, 0);
  }

  // ---------------------------------------------------------------- coming and going
  // keep = true takes health, meter and power-ups along, for the next stage.
  spawn(x, y, { keep = false, facing = 1 } = {}) {
    const b = this.body;
    b.x = x;
    b.y = y;
    b.vx = 0;
    b.vy = 0;
    b.h = HERO.height;
    b.onGround = true;
    b.dropThrough = false;
    b.lift = null;
    this.facing = facing < 0 ? -1 : 1;
    this.alive = true;
    this._safe.x = x;
    this._safe.y = y;
    this._clearTimers();
    if (!keep) {
      this.health = this.maxHealth;
      this.meter = 0;
      for (const type of Object.keys(this.powers)) this.powers[type] = 0;
    }
    this.setScripted(false);
    this.model.setPistolVisible(true);
    this.model.setHeld(null, 'R');
    this.model.setHeld(null, 'L');
    this.model.face.setHelmet(true);
    this.model.face.lookAt(null);
    this.model.setFlash(0);
    this.model.setGlow(0);
    this.model.root.visible = true;
    this.model.root.scale.set(1, 1, 1);
    this.hasMilk = this._hasMilk;
    this._placeRoot();
    this._tellAnimator();
    this.animator.snap();
    this.animator.update(0, 0, this._groundAt);
    this._readMuzzle();
  }

  setScripted(on) {
    this.scripted = !!on;
    this.animator.autoTurn = !on;
    if (on) {
      this.ladder = null;
      this.sliding = 0;
      this.body.h = HERO.height;
      this._special = null;
      this._recover = null;
      this._phone = 0;
      this._glasses.visible = false;
      this.model.setGlow(0);
      this.model.setFlash(0);
      this.animator.setState({ mode: 'scripted', vx: 0, vy: 0, firing: false, phone: false, onGround: true });
    }
  }

  playClip(name, options) {
    this.animator.play(name, options);
  }

  _clearTimers() {
    this.ladder = null;
    this.sliding = 0;
    this._slideRest = 0;
    this._coyote = 0;
    this._jumping = false;
    this._drop = 0;
    this._ladderRest = 0;
    this._hurt = 0;
    this._safeTime = 0;
    this._fireRest = 0;
    this._firing = 0;
    this._pause = 0;
    this._special = null;
    this._recover = null;
    this._phone = 0;
    this._clamp = null;
    this._shakes = 0;
    this._missRest = 0;
    this._standing = 0;
    this._lag = 0;
    this._flash = 0;
    this._dust = 0;
    this._lookRest = 0;
    this._climbed = 0;
    this._relief = 0;
  }

  // ---------------------------------------------------------------- simulation
  step(dt, intent = NOTHING) {
    this._tick(dt);
    const physics = this.ctx.physics;
    if (this.scripted || !physics) return;
    if (this._recover) {
      this._stepRecover(dt);
      return;
    }
    const orders = this.alive ? intent : NOTHING;
    if (orders.special) this.startSpecial();
    if (this._special) this._stepSpecial(dt);

    const busy = !!this._special || this._hurt > 0 || !this.alive;
    const wish = busy ? NOTHING : orders;
    this._steer(wish);
    if (!this.ladder) this._tryLadder(wish);
    if (this.ladder) this._stepLadder(dt, wish);
    else this._stepMove(dt, wish);
    this._stepFire(dt, wish);
    this._stepDangers();
  }

  _tick(dt) {
    const down = (key) => { if (this[key] > 0) this[key] = Math.max(0, this[key] - dt); };
    down('_slideRest');
    down('_coyote');
    down('_drop');
    down('_ladderRest');
    down('_hurt');
    down('_safeTime');
    down('_fireRest');
    down('_firing');
    down('_pause');
    down('_phone');
    down('_missRest');
    down('_relief');
    for (const type of Object.keys(this.powers)) {
      if (this.powers[type] > 0) this.powers[type] = Math.max(0, this.powers[type] - dt);
    }
  }

  _steer(wish) {
    const angle = this.ladder ? 0 : clamp(wish.aimY || 0, 0, 1) * HERO.aimUpAngle * DEG;
    if (this.sliding <= 0 && Math.abs(wish.x) > 0.2) {
      const direction = Math.sign(wish.x);
      if (direction !== this.facing) {
        this.facing = direction;
        this._shakeClamp();
      }
    }
    this._aim.set(this.facing * Math.cos(angle), Math.sin(angle), 0);
  }

  _stepMove(dt, wish) {
    const b = this.body;
    const physics = this.ctx.physics;
    const floating = !!this._special;

    // ---- slide
    if (wish.slide && b.onGround && this.sliding <= 0 && this._slideRest <= 0) {
      const surface = physics.surfaceAt(b.x, b.y + 0.05);
      if (Math.abs(wish.x) < 0.2 && surface && surface.oneWay && !surface.isLift) {
        this._drop = 0.2;
        b.onGround = false;
      } else {
        this._beginSlide();
      }
    }
    if (this.sliding > 0) {
      this.sliding -= dt;
      const left = clamp(this.sliding / HERO.slideTime, 0, 1);
      b.vx = this.facing * lerp(HERO.runSpeed, HERO.slideSpeed, Math.sqrt(left)) * (this._clamp ? HERO.clampSlow : 1);
      if (this.sliding <= 0 || !b.onGround || this._hurt > 0 || floating) this._endSlide();
    } else {
      // ---- run
      let top = HERO.runSpeed * (this._clamp ? HERO.clampSlow : 1);
      if (this._pause > 0) top *= 0.35;
      const target = clamp(wish.x, -1, 1) * top;
      const pushing = Math.abs(target) > 0.01;
      const rate = b.onGround
        ? (pushing ? HERO.groundAccel : HERO.groundFriction)
        : (pushing ? HERO.airAccel : HERO.airFriction);
      if (this._hurt <= 0) b.vx = approach(b.vx, target, rate * dt);
      else b.vx = approach(b.vx, 0, HERO.airFriction * dt);
    }

    // ---- jump
    if (wish.jump && (b.onGround || this._coyote > 0)) {
      const roomy = this.sliding <= 0 || physics.canFit(b.x, b.y, b.w, HERO.height);
      if (roomy) this._jump();
    }

    // ---- gravity
    let gravity = HERO.gravity;
    if (b.vy < 0) gravity *= HERO.fallGravity;
    else if (this._jumping && b.vy > 0 && !wish.jumpHeld) gravity *= HERO.lowJumpGravity;
    if (floating && !b.onGround) {
      gravity *= 0.05;
      b.vy = damp(b.vy, 0, 12, dt);
    }
    b.vy = Math.max(-HERO.maxFall, b.vy - gravity * dt);
    b.dropThrough = this._drop > 0;

    const before = b.y;
    const stood = b.onGround;
    const result = physics.moveBody(b, dt);
    if (b.onGround) {
      this._coyote = HERO.coyoteTime;
      this._jumping = false;
      if (stood && !b.lift && Math.abs(b.y - before) > 0.05) this._lag = clamp(this._lag + before - b.y, -0.5, 0.5);
    }
    if (result.landed) this._landed(result.impact);

    // ---- edges of the world
    const { minX, maxX } = physics.bounds;
    const half = b.w / 2;
    if (b.x < minX + half) {
      b.x = minX + half;
      b.vx = Math.max(0, b.vx);
    } else if (b.x > maxX - half) {
      b.x = maxX - half;
      b.vx = Math.min(0, b.vx);
    }
    if (b.y < physics.killY) this._fell(false);
    else if (b.onGround && !b.lift) this._rememberSafe();
  }

  _jump() {
    const b = this.body;
    if (this.sliding > 0) this._endSlide(true);
    b.vy = HERO.jumpVelocity;
    b.onGround = false;
    // A lift that is rising gives him a little of its own speed.
    if (b.lift && b.lift.vy > 0) b.vy += b.lift.vy * 0.5;
    b.lift = null;
    this._jumping = true;
    this._coyote = 0;
    this._shakeClamp();
    const input = this.ctx.input;
    if (input && input.consumeJump) input.consumeJump();
    this._sound('jump', 0.6);
    this._particles('dust', { x: b.x, y: b.y + 0.05, z: 0.1, vy: 0.4, spread: 1.6, count: 5, size: 0.4 });
    this._emit('jump', { x: b.x, y: b.y });
  }

  _landed(impact) {
    const b = this.body;
    this.animator.land(impact);
    if (impact < 3) return;
    const force = clamp(impact / HERO.maxFall, 0, 1);
    this._sound('land', 0.35 + force * 0.6);
    this._particles('dust', { x: b.x, y: b.y + 0.05, z: 0.2, vy: 0.5, spread: 1.5 + force * 2.5, count: Math.round(4 + force * 8), size: 0.45 });
    if (impact >= HERO.hardLanding) {
      this._pause = HERO.landPause;
      if (this.ctx.rig) this.ctx.rig.shake(0.08 + force * 0.1);
    }
    this._emit('land', { x: b.x, y: b.y, impact });
  }

  _beginSlide() {
    const b = this.body;
    this.sliding = HERO.slideTime;
    b.h = HERO.slideHeight;
    this._shakeClamp();
    this._sound('slide', 0.7);
    this._emit('slide', { x: b.x, y: b.y });
  }

  // Stays down for as long as there is something above him.
  _endSlide(force = false) {
    const b = this.body;
    if (!force && !this.ctx.physics.canFit(b.x, b.y, b.w, HERO.height)) {
      this.sliding = 0.03;
      return;
    }
    this.sliding = 0;
    this._slideRest = HERO.slideCooldown;
    b.h = HERO.height;
  }

  // ---------------------------------------------------------------- ladders
  _tryLadder(wish) {
    if (Math.abs(wish.y) < 0.3 || this._ladderRest > 0 || this.sliding > 0 || this._special) return;
    const b = this.body;
    const ladder = this.ctx.physics.ladderAt(b.x, b.y);
    if (!ladder) return;
    if (wish.y > 0 && b.y > ladder.y1 - 0.12) return;
    if (wish.y < 0 && (b.y < ladder.y0 + 0.12 || (!b.onGround && b.y > ladder.y1 - 0.05))) return;
    this.ladder = ladder;
    b.vx = 0;
    b.vy = 0;
    b.onGround = false;
    b.lift = null;
    this._jumping = false;
    this._climbed = b.y - ladder.y0;
    this._sound('ladder', 0.6);
  }

  _stepLadder(dt, wish) {
    const b = this.body;
    const ladder = this.ladder;
    if (this._hurt > 0 || this._special || !this.alive) {
      this._leaveLadder();
      return;
    }
    if (wish.jump) {
      this._leaveLadder();
      const direction = Math.abs(wish.x) > 0.2 ? Math.sign(wish.x) : 0;
      if (direction || wish.y >= 0) {
        b.vx = direction * HERO.ladderJumpX;
        b.vy = HERO.ladderJumpY;
        this._jumping = true;
        this._sound('jump', 0.6);
      }
      const input = this.ctx.input;
      if (input && input.consumeJump) input.consumeJump();
      return;
    }
    b.x = damp(b.x, ladder.x, 22, dt);
    b.vx = 0;
    const speed = clamp(wish.y, -1, 1) * HERO.climbSpeed * (this._clamp ? 0.7 : 1);
    b.vy = speed;
    b.y += speed * dt;
    this._climbed = b.y - ladder.y0;
    if (b.y >= ladder.y1) {
      b.y = ladder.y1;
      this._leaveLadder();
      b.vy = 0;
      b.onGround = true;
    } else if (b.y <= ladder.y0) {
      b.y = ladder.y0;
      this._leaveLadder();
      b.vy = 0;
      b.onGround = true;
    }
  }

  _leaveLadder() {
    this.ladder = null;
    this._ladderRest = 0.25;
  }

  // ---------------------------------------------------------------- pistol
  _stepFire(dt, wish) {
    if (!wish.fire) return;
    this._firing = 0.12;
    const arsenal = this.ctx.arsenal;
    if (this._fireRest > 0 || !arsenal) return;
    const rapid = this.powers.coffee > 0;
    this._fireRest = rapid ? RAPID_INTERVAL : FIRE_INTERVAL;
    const position = this.muzzleWorld(this._shotAt);
    const direction = this._aim;
    arsenal.fireHero(position, direction, { homing: this.powers.glasses > 0, power: 1 });

    const { fx, rig } = this.ctx;
    if (fx) fx.muzzle(position, direction);
    if (rig) rig.kick(-direction.x * 0.02, -direction.y * 0.02);
    this.animator.recoil(rapid ? 0.7 : 1);
    this._sound('shot', 0.8, rapid ? 1.08 : 1);
    if (CASING) {
      this._particles(CASING, {
        x: position.x - direction.x * 0.26, y: position.y + 0.02, z: position.z + 0.04,
        vx: -this.facing * 1.4, vy: 3.2, vz: 1.2, spread: 0.6, count: 1,
      });
    }
    this._emit('shot', { x: position.x, y: position.y });
  }

  // ---------------------------------------------------------------- the Back Crack
  // free = true ignores the meter, for the trailer.
  startSpecial({ free = false } = {}) {
    if (this._special || this._recover || this.scripted || !this.alive) return false;
    if (!free && this.meter < this.maxMeter) return false;
    if (this.sliding > 0) {
      if (!this.ctx.physics.canFit(this.body.x, this.body.y, this.body.w, HERO.height)) return false;
      this._endSlide(true);
    }
    if (this.ladder) this._leaveLadder();
    this.meter = 0;
    this._hurt = 0;
    this._special = { t: 0, cracked: false };
    this.body.vx = 0;
    this._sound('backCrackLoad', 0.9);
    this._emit('specialStart', { x: this.body.x, y: this.body.y });
    return true;
  }

  _stepSpecial(dt) {
    const s = this._special;
    const b = this.body;
    s.t += dt;
    if (!s.cracked && s.t >= CRACK_AT) {
      s.cracked = true;
      const { fx, arsenal, rig, time } = this.ctx;
      if (time) {
        time.hitstop(0.07);
        time.slowmo(CRACK_SLOW, CRACK_SLOW_TIME);
      }
      this._sound('backCrack', 1);
      if (fx) fx.backCrackWave(b.x, b.y);
      if (arsenal) arsenal.special(b.x, b.y + 1, CRACK_RADIUS);
      if (rig) {
        rig.shake(0.7);
        rig.punchFov(6);
      }
      if (this._clamp) this._releaseClamp();
      this._emit('special', { x: b.x, y: b.y, radius: CRACK_RADIUS });
    }
    if (s.t >= (SPECIAL_TIMING.end / SPECIAL_TIMING.crack) * CRACK_AT) {
      this._special = null;
      this._safeTime = Math.max(this._safeTime, 0.6);
      this._relief = 1.2;
    }
  }

  addMeter(amount) {
    if (this._special || amount <= 0) return;
    const before = this.meter;
    this.meter = Math.min(this.maxMeter, this.meter + amount);
    if (before < this.maxMeter && this.meter >= this.maxMeter) this._emit('specialReady', {});
  }

  // ---------------------------------------------------------------- trouble
  _stepDangers() {
    const b = this.body;
    const physics = this.ctx.physics;
    for (const hazard of physics.hazardsAt(b)) {
      if (hazard.type === 'water') {
        this._fell(true);
        return;
      }
      this.damage(hazard.damage, hazard.x + hazard.w / 2);
    }

    // Shots that come close and leave again
    const arsenal = this.ctx.arsenal;
    if (!arsenal) return;
    const cx = b.x;
    const cy = b.y + b.h * 0.55;
    for (const shot of arsenal.enemyShots) {
      if (shot.kind === 'beam') continue;
      const distance = Math.hypot(shot.x - cx, shot.y - cy);
      if (distance < HERO.nearMissRadius + b.h * 0.25) {
        shot.near = true;
      } else if (shot.near) {
        shot.near = false;
        if (this._missRest > 0 || this.invulnerable) continue;
        this._missRest = HERO.nearMissCooldown;
        this.addMeter(this.maxMeter * 0.03);
        this._sound('nearMiss', 0.6);
        this._emit('nearMiss', { x: cx, y: cy });
      }
    }
  }

  damage(amount = 1, fromX = this.body.x + this.facing) {
    if (this.invulnerable || amount <= 0) return false;
    const b = this.body;
    const away = Math.sign(b.x - fromX) || -this.facing;

    if (this.powers.heatpatch > 0) {
      this.powers.heatpatch = Math.max(0, this.powers.heatpatch - POWER_SECONDS.heatpatch * 0.34);
      this._safeTime = 0.35;
      this._flash = 0.6;
      this._sound('shield', 0.8);
      if (this.ctx.fx) this.ctx.fx.impact(b.x - away * 0.35, b.y + b.h * 0.6, -away, 0, 'shield');
      this._emit('heroBlocked', { x: b.x, y: b.y });
      return 'blocked';
    }

    this.health = Math.max(this.shielded ? 1 : 0, this.health - amount);
    this._safeTime = HERO.invulnerableTime;
    this._hurt = HERO.hurtTime;
    this._flash = 1;
    if (this.ladder) this._leaveLadder();
    if (this.sliding > 0) this._endSlide();
    b.vx = away * HERO.knockbackX;
    b.vy = HERO.knockbackY;
    b.onGround = false;
    b.lift = null;
    this._coyote = 0;
    this._jumping = false;
    this._sound('hurt', 0.9);
    const { rig, time } = this.ctx;
    if (rig) rig.shake(0.35);
    if (time) time.hitstop(0.05);
    this._particles('spark', { x: b.x - away * 0.3, y: b.y + 1, z: 0.3, vx: away * 3, vy: 2, spread: 4, count: 14 });
    this._emit('heroHurt', { amount, health: this.health, x: b.x, y: b.y });
    if (this.health <= 0) {
      this.alive = false;
      this._releaseClamp();
      this._emit('heroDown', { x: b.x, y: b.y });
    }
    return 'hurt';
  }

  _rememberSafe() {
    const b = this.body;
    const physics = this.ctx.physics;
    if (Math.abs(b.x - this._safe.x) < 0.3 && b.y === this._safe.y) return;
    for (const d of [-0.7, 0.7]) {
      const ground = physics.groundAt(b.x + d, b.y + 0.1);
      if (ground === null || ground < b.y - 0.4) return;
    }
    if (physics.hazards.some((h) => b.x > h.x - 0.6 && b.x < h.x + h.w + 0.6 && b.y < h.y + h.h && b.y + b.h > h.y)) return;
    this._safe.x = b.x;
    this._safe.y = b.y;
  }

  // He has fallen off things before. He knows the way back up.
  _fell(intoWater) {
    const b = this.body;
    if (intoWater) {
      this._sound('splash', 0.9);
      this._particles('water', { x: b.x, y: b.y + 0.5, z: 0.2, vy: 6, spread: 3, count: 22 });
    }
    if (this._safeTime <= 0 && !this._special) {
      this.health = Math.max(this.shielded ? 1 : 0, this.health - HERO.fallDamage);
      this._emit('heroHurt', { amount: HERO.fallDamage, health: this.health, x: b.x, y: b.y });
    }
    this._flash = 1;
    this._special = null;
    this.ladder = null;
    this.sliding = 0;
    b.h = HERO.height;
    b.vx = 0;
    b.vy = 0;
    this._recover = { t: 0, x: b.x, y: b.y };
    this.facing = this._safe.x >= b.x ? 1 : -1;
    this._emit('heroFell', { x: b.x, y: b.y, water: intoWater });
    if (this.health <= 0) {
      this.alive = false;
      this._emit('heroDown', { x: b.x, y: b.y });
    }
  }

  _stepRecover(dt) {
    const r = this._recover;
    const b = this.body;
    r.t += dt;
    const k = clamp(r.t / HERO.fallRecoverTime, 0, 1);
    b.onGround = false;
    b.x = lerp(r.x, this._safe.x, ease.inOutCubic(k));
    const y = lerp(r.y, this._safe.y, ease.outCubic(k)) + Math.sin(k * Math.PI) * 0.9;
    b.vy = dt > 0 ? (y - b.y) / dt : 0;
    b.y = y;
    if (k < 1) return;
    this._recover = null;
    b.x = this._safe.x;
    b.y = this._safe.y;
    b.vx = 0;
    b.vy = 0;
    b.onGround = true;
    this._safeTime = Math.max(this._safeTime, HERO.invulnerableTime);
    this._landed(HERO.hardLanding);
  }

  // ---------------------------------------------------------------- a Clamp on the boot
  attachClamp(onRelease = null) {
    if (this._clamp || this.invulnerable) return false;
    this._clamp = { onRelease };
    this._shakes = 0;
    this._emit('clampOn', { x: this.body.x, y: this.body.y });
    return true;
  }

  // For the Clamp itself, when it is shot off.
  detachClamp() {
    if (!this._clamp) return;
    this._clamp = null;
    this._emit('clampOff', { x: this.body.x, y: this.body.y });
  }

  _shakeClamp() {
    if (!this._clamp) return;
    this._shakes++;
    this._particles('spark', { x: this.body.x, y: this.body.y + 0.15, z: 0.2, vy: 2, spread: 2.5, count: 4 });
    if (this._shakes >= HERO.clampShakes) this._releaseClamp();
  }

  _releaseClamp() {
    const clampOn = this._clamp;
    if (!clampOn) return;
    this.detachClamp();
    if (clampOn.onRelease) clampOn.onRelease();
  }

  // ---------------------------------------------------------------- things he is given
  give(type) {
    switch (type) {
      case 'sandwich':
        this.health = Math.min(this.maxHealth, this.health + SANDWICH);
        this._relief = 1.4;
        break;
      case 'milk':
        this.hasMilk = true;
        this._relief = 1;
        break;
      default:
        if (this.powers[type] === undefined) return;
        this.powers[type] = POWER_SECONDS[type];
    }
    this._sound('power', 0.7);
    this._emit('power', { type, seconds: POWER_SECONDS[type] || 0 });
  }

  // He takes it. It might be about the children. The left hand goes on working.
  answerCall(seconds = 4) {
    this._phone = Math.max(this._phone, seconds);
    this._sound('phonePick', 0.6);
    this._emit('callAnswered', { seconds });
  }

  hangUp() {
    this._phone = 0;
  }

  // Reading glasses, worn where reading glasses are worn.
  _buildGlasses() {
    const brass = this.ctx.mats.get('brass');
    const parts = [];
    const add = (geometry) => parts.push({ geometry, material: brass, cast: false, receive: true });
    for (const side of [-1, 1]) {
      add(place(new THREE.TorusGeometry(0.0205, 0.0017, 8, 30), { p: [0.116, 0.053, side * 0.0315], r: [0, Math.PI / 2 + side * 0.16, 0], s: [1.08, 0.86, 1] }));
      add(taperTube([[0.112, 0.057, side * 0.053], [0.085, 0.055, side * 0.079], [0.02, 0.051, side * 0.094]], 0.0014, 6));
    }
    add(taperTube([[0.118, 0.056, -0.011], [0.126, 0.06, 0], [0.118, 0.056, 0.011]], 0.0016, 6));
    const glasses = mergeByMaterial(parts);
    glasses.name = 'readingGlasses';
    glasses.visible = false;
    this.model.face.group.add(glasses);
    return glasses;
  }

  // ---------------------------------------------------------------- frame
  update(dt, time) {
    const now = typeof time === 'number' ? time : time ? time.now : 0;
    const face = this.model.face;
    if (this.scripted) {
      this.animator.update(dt, time);
      face.update(dt, time);
      return;
    }
    this._lag = damp(this._lag, 0, 17, dt);
    this._placeRoot();
    this._tellAnimator();
    this._idle(dt);
    this.animator.update(dt, time, this._groundAt);
    this._readMuzzle();
    this._express(dt);
    face.update(dt, time);
    this._shine(dt, now);
    this._scuff(dt);
  }

  _placeRoot() {
    this.model.root.position.set(this.body.x, this.body.y + (this.body.onGround ? this._lag : 0), 0);
  }

  _tellAnimator() {
    const b = this.body;
    const s = this._state;
    if (this._special) s.mode = 'special';
    else if (this._hurt > 0) s.mode = 'hurt';
    else if (this._recover) s.mode = 'air';
    else if (this.ladder) s.mode = 'climb';
    else if (this.sliding > 0) s.mode = 'slide';
    else s.mode = b.onGround || this._coyote > HERO.coyoteTime * 0.5 ? 'ground' : 'air';
    if (s.mode === 'ground' && b.vy > 0.5) s.mode = 'air';
    s.vx = b.vx;
    s.vy = b.vy;
    s.onGround = b.onGround;
    s.facing = this.facing;
    s.aimX = this._aim.x;
    s.aimY = this._aim.y;
    s.firing = this._firing > 0;
    s.climbPhase = this._climbed / CLIMB_CYCLE;
    s.phone = this._phone > 0 && !this._special && !this.ladder;
    s.slope = 0;
    this.animator.setState(s);
  }

  _idle(dt) {
    const still = this._state.mode === 'ground' && Math.abs(this.body.vx) < 0.3 && this._firing <= 0 && this._phone <= 0;
    if (!still) {
      this._standing = 0;
      return;
    }
    const before = this._standing;
    this._standing += dt;
    if (before < HERO.idleNeckRub && this._standing >= HERO.idleNeckRub) this.animator.play('neckRub');
    else if (this._standing > HERO.idleNeckRub + 6.5) this._standing = 0;
  }

  _readMuzzle() {
    const muzzle = this.model.muzzle;
    this._muzzleValid = this.animator.aimWeight > 0.75;
    if (!this._muzzleValid) return;
    this.model.root.updateMatrixWorld(true);
    this._muzzle.setFromMatrixPosition(muzzle.matrixWorld);
    this._muzzle.x -= this.body.x;
    this._muzzle.y -= this.body.y;
  }

  _express(dt) {
    const face = this.model.face;
    const mode = this._state.mode;
    let name = 'tired';
    let seconds = 0.2;
    if (this._special) {
      name = this._special.cracked ? 'relief' : 'pain';
      seconds = 0.08;
    } else if (mode === 'hurt') {
      name = 'pain';
      seconds = 0.05;
    } else if (this._recover || mode === 'air' && this.body.vy < -9) name = 'worried';
    else if (mode === 'slide') name = 'effort';
    else if (this._phone > 0) name = 'listening';
    else if (this._firing > 0) name = 'squint';
    else if (this._relief > 0) name = 'softSmile';
    else if (this.animator.currentClip === 'neckRub') {
      name = this.animator.t > 1.6 ? 'relief' : 'pain';
      seconds = 0.5;
    } else if (this.health <= this.maxHealth * 0.3) name = 'worried';
    else if (mode === 'climb') name = 'effort';
    face.setExpression(name, seconds);

    this._lookRest -= dt;
    if (this._lookRest > 0) return;
    this._lookRest = 0.2;
    const enemies = this.ctx.enemies;
    const enemy = enemies && this._phone <= 0 ? enemies.nearest(this.body.x, this.body.y + 1, 12) : null;
    if (enemy && (enemy.x - this.body.x) * this.facing > 0) face.lookAt(this._look.set(enemy.x, enemy.y + 0.6, 0.4));
    else face.lookAt(null);
  }

  _shine(dt, now) {
    this._flash = Math.max(0, this._flash - dt * 6);
    let flash = this._flash;
    if (this._safeTime > 0 && this._safeTime !== Infinity && this._hurt <= 0 && !this._special) {
      flash = Math.max(flash, Math.sin(now * 38) > 0.2 ? 0.28 : 0);
    }
    this.model.setFlash(flash);

    let glow = 0;
    let color = '#ff9a3c';
    if (this._special) {
      const k = this._special.t / CRACK_AT;
      glow = this._special.cracked ? Math.max(0, 1.4 - (k - 1) * 1.1) : 0.15 + 0.55 * k;
      color = this._special.cracked ? '#ffe0a0' : '#ff9a3c';
    } else if (this.powers.heatpatch > 0) {
      const left = this.powers.heatpatch;
      glow = 0.42 + 0.1 * Math.sin(now * 5);
      if (left < 2) glow *= Math.sin(now * 22) > 0 ? 1 : 0.35;
      color = '#ff7a2c';
    } else if (this.specialReady) {
      glow = 0.1 + 0.08 * Math.sin(now * 6);
    }
    this.model.setGlow(glow, color);

    const reading = this.powers.glasses;
    this._glasses.visible = reading > 1.5 || (reading > 0 && Math.sin(now * 24) > 0);
  }

  // Dust of the slide, steam of the coffee.
  _scuff(dt) {
    this._dust -= dt;
    if (this._dust > 0) return;
    const b = this.body;
    if (this.sliding > 0 && b.onGround) {
      this._dust = 0.022;
      this._particles('dust', { x: b.x + this.facing * 0.5, y: b.y + 0.05, z: 0.25, vx: -this.facing * 1.5, vy: 1, spread: 0.9, count: 1, size: 0.42 });
      this._particles('spark', { x: b.x + this.facing * 0.62, y: b.y + 0.05, z: 0.2, vx: -this.facing * 4, vy: 2, spread: 1.4, count: 2 });
    } else if (this.powers.coffee > 0) {
      this._dust = 0.13;
      this._particles('steam', { x: b.x - this.facing * 0.15, y: b.y + b.h + 0.02, z: 0, vy: 0.8, spread: 0.2, count: 1, size: 0.28, life: 0.6 });
    } else {
      this._dust = 0.05;
    }
  }

  _footstep(surface) {
    if (surface === 'ladder') {
      this._sound('ladder', 0.35);
      return;
    }
    const b = this.body;
    this._sound('footstep', this.scripted ? 0.3 : 0.4);
    if (this.scripted || Math.abs(b.vx) < 4) return;
    this._particles('dust', { x: b.x - this.facing * 0.2, y: b.y + 0.04, z: 0.15, vx: -this.facing * 0.8, vy: 0.5, spread: 0.5, count: 1, size: 0.34 });
  }

  // ---------------------------------------------------------------- small services
  _sound(name, gain = 1, pitch = 1) {
    if (this.ctx.audio) this.ctx.audio.sfx(name, { x: this.scripted ? this.model.root.position.x : this.body.x, gain, pitch });
  }

  _particles(type, options) {
    if (this.ctx.particles) this.ctx.particles.emit(type, options);
  }

  _emit(name, payload) {
    if (this.ctx.bus) this.ctx.bus.emit(name, payload);
  }
}