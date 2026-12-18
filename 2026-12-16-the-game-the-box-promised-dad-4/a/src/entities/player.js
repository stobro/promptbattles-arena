// HOME BY SIX — Walt as a playable character.
//
// Contract with the other systems:
//   * fixedUpdate(dt, pad) once per fixed step. pad is Input.state or an autopilot pad
//     ({x, y, jump, fire, special} is enough; the *Pressed edge flags are used when present).
//   * frame(dt, timeSec) once per frame with the SCALED frame time. It places the rig (smoothly
//     between fixed steps, so slow motion does not stutter), and is the only caller of
//     anim.update(). Nobody else should call it.
//   * body is the physics box (x = centre, y = feet). state is one of idle, run, jump, fall,
//     land, climb, slide, hurt, special. aimX / aimY is the eight-way aim.
//   * special runs from 0 to specialMax; it is ready at specialMax. The meter charges itself from
//     the bus ('enemyKilled', and 'combo' with up: true); chargeSpecial(v) adds more.
//   * power: rapid, spread and overtime are seconds left, shield is 1 while the drawing protects him.
//     givePower(kind, seconds) takes the power names or the pickup types (coffee, nozzle,
//     drawing, overtime).
//   * damage(amount, fromX) returns true when the hit landed (a pip lost or the drawing spent),
//     false while he cannot be hurt; shots should fly on in that case. Emits 'playerHurt'
//     {shield, hp, x, y, dead, pit}. With luck set (director mode) hp never drops below 1.
//   * spawn(x, y, facing, {fresh}) places him; a dead Walt, or fresh: true, starts with full pips.
//   * setCinematic(true) hands him to the cutscenes: no input, no physics, rig.root is theirs.
//     frame() then feeds `cine` (an animator state, facing 0) to the animator; cutscenes play
//     clips with anim.playClip(). setCinematic(false) stops the clip and takes him back.
//   * The Adjustment (trySpecial): mercy frames, a wind-up of CFG.special.windup game seconds,
//     then the dome: fx.domeBlast, enemies.killAllOnScreen, boss.damageAll, enemy shots cleared,
//     in slow motion (clock, picture and sound), which it also ends by itself. Emits 'special'.
//   * Other events: 'footstep' {side, x, y}, 'land' {speed, hard, x, y}.

import * as THREE from 'three';
import { CFG, PALETTE, PICKUP_DEFS } from '../data/config.js';
import { clamp, clamp01, lerp, approach } from '../core/engine.js';
import { MAT } from '../render/materials.js';
import { buildHero } from './herorig.js';
import { HeroAnimator } from './heroanim.js';

const P = CFG.player;
const S = CFG.special || {};
const W = CFG.weapon || {};
const NO_PAD = Object.freeze({ x: 0, y: 0, jump: false, fire: false, special: false });

function pick(o, names, dflt) {
  if (o) {
    for (let i = 0; i < names.length; i++) {
      const v = o[names[i]];
      if (typeof v === 'number' && isFinite(v)) return v;
    }
  }
  return dflt;
}

const asInterval = (v) => (v >= 1 ? 1 / v : v);
const FIRE_INTERVAL = pick(W, ['fireInterval', 'interval', 'cooldown'], 0) || asInterval(pick(W, ['fireRate', 'rate'], 6.5));
const RAPID_INTERVAL = pick(W, ['rapidInterval', 'rapidCooldown'], 0) ||
  (pick(W, ['rapidRate', 'rapidFireRate'], 0) > 0 ? asInterval(pick(W, ['rapidRate', 'rapidFireRate'], 12)) : FIRE_INTERVAL * 0.55);

const SLOW = S.slowmo && typeof S.slowmo === 'object' && !Array.isArray(S.slowmo) ? S.slowmo : S;
const SP_MAX = pick(S, ['max', 'meterMax', 'full'], 1);
const SLOW_SCALE = clamp(pick(SLOW, ['scale', 'slowScale', 'timeScale', 'min'], 0.22), 0.05, 1);
const SP = {
  windup: pick(S, ['windup'], 0.35),
  radius: pick(S, ['radius'], 16),
  damage: pick(S, ['damage', 'dmg'], 40),
  bossDamage: pick(S, ['bossDamage', 'bossDmg'], -1),
  invuln: pick(S, ['invuln', 'invulnTime', 'invulnerable'], 1.6),
  max: SP_MAX,
  cost: pick(S, ['cost'], SP_MAX),
  perKill: pick(S, ['perKill', 'chargePerKill', 'killCharge'], 0.07 * SP_MAX),
  perTier: pick(S, ['perTier', 'chargePerTier', 'comboCharge'], 0.1 * SP_MAX),
  preScale: 0.55,
  slowScale: SLOW_SCALE,
  hold: pick(SLOW, ['hold', 'slowHold', 'holdTime'], 1.5) * SLOW_SCALE,     // game seconds
  rampOut: pick(SLOW, ['out', 'rampOut', 'slowOut'], 0.5),
  stagger: pick(S, ['stagger', 'killStagger'], 0.05),
  stateTime: 0.55                                                            // rooted after the crack
};

const _v = new THREE.Vector3();
const _c = new THREE.Vector3();

export class Player {
  constructor(game) {
    this.game = game;
    this.rig = buildHero();
    this.anim = new HeroAnimator(this.rig);
    this.body = {
      x: 0, y: 0, vx: 0, vy: 0, w: P.w, h: P.h, onGround: false, onOneway: false, onWall: 0, hitCeil: false,
      onLadder: false, dropThrough: false, gravityScale: 1, groundY: -Infinity, maxFall: P.maxFallSpeed, bounded: true
    };
    this.maxHp = P.maxHp;
    this.hp = P.maxHp;
    this.facing = 1;
    this.state = 'idle';
    this.aimX = 1;
    this.aimY = 0;
    this.special = 0;
    this.specialMax = SP.max;
    this.power = { rapid: 0, spread: 0, shield: 0, overtime: 0 };
    this.invuln = 0;
    this.onPhone = false;
    this.alive = true;
    this.luck = false;
    this.cinematic = false;
    this.cine = {
      state: 'idle', vx: 0, vy: 0, facing: 0, onGround: true, groundY: 0, aimX: 1, aimY: 0,
      firing: false, onPhone: false, speedNorm: 0, timeSec: 0
    };
    this.ladder = null;

    this.hurtT = 0;
    this.landT = 0;
    this.slideT = 0;
    this.slideCool = 0;
    this.ladderCool = 0;
    this.dropT = 0;
    this.coyote = 0;
    this.jumpBuf = 0;
    this.fireCool = 0;
    this.fireHold = 0;
    this.specT = -1;
    this._blasted = false;
    this._slow = false;
    this._jumping = false;
    this._pJump = false;
    this._pSpec = false;
    this._busPhone = false;
    this._visible = true;
    this._inScene = false;
    this._flash = 0;
    this._flashSent = 0;
    this._glowSent = -1;
    this._px = 0;
    this._py = 0;
    this._since = 0;
    this._t = 0;
    this._safe = { x: 0, y: 0 };
    this._anim = Object.assign({}, this.cine);
    this._orbit = null;
    this._subs = [];

    this.anim.onFootstep = (side) => {
      const b = this.body;
      if (this.cinematic) return;
      if (game.bus) game.bus.emit('footstep', { side, x: b.x, y: b.y });
      if (game.particles && Math.abs(b.vx) > 5) game.particles.emit('dust', _v.set(b.x - this.facing * 0.2, b.y + 0.08, 0.2), { scale: 0.5, alpha: 0.7 });
    };
    this.anim.onEvent = (name) => {
      if (name === 'knee') this._sfx('knee');
    };
    const bus = game.bus;
    if (bus && typeof bus.on === 'function') {
      this._subs.push(
        bus.on('callStart', () => { this._busPhone = true; }),
        bus.on('callEnd', () => { this._busPhone = false; }),
        bus.on('enemyKilled', () => { if (this.alive && !this.cinematic) this.chargeSpecial(SP.perKill); }),
        bus.on('combo', (e) => { if (e && e.up && this.alive) this.chargeSpecial(SP.perTier); })
      );
    }
    this._attach();
  }

  get specialReady() {
    return this.special >= SP.cost;
  }

  // ---------------------------------------------------------------- helpers
  _attach() {
    if (this._inScene) return;
    const gfx = this.game.gfx;
    if (!gfx || !gfx.scene) return;
    gfx.scene.add(this.rig.root);
    this._inScene = true;
  }

  _sfx(name, a) {
    const au = this.game.audio;
    if (au && au.sfx && typeof au.sfx[name] === 'function') au.sfx[name](a);
  }

  _canStand() {
    const ph = this.game.physics, b = this.body;
    return !ph || !ph.boxSolid(b.x, b.y, b.w, P.h);
  }

  _leaveLadder(cool) {
    this.body.onLadder = false;
    this.ladder = null;
    this.ladderCool = cool;
  }

  _endSlowmo() {
    if (!this._slow) return;
    this._slow = false;
    const g = this.game;
    if (g.clock && typeof g.clock.setTimeScale === 'function') g.clock.setTimeScale(1, SP.rampOut);
    if (g.gfx && typeof g.gfx.setSlowmoLook === 'function') g.gfx.setSlowmoLook(0);
    if (g.audio && typeof g.audio.setSlowmo === 'function') g.audio.setSlowmo(0);
  }

  _setSlowmo(scale, ramp, look) {
    const g = this.game;
    this._slow = true;
    if (g.clock && typeof g.clock.setTimeScale === 'function') g.clock.setTimeScale(scale, ramp);
    if (g.gfx && typeof g.gfx.setSlowmoLook === 'function') g.gfx.setSlowmoLook(look);
    if (g.audio && typeof g.audio.setSlowmo === 'function') g.audio.setSlowmo(look);
  }

  muzzleWorld(out = new THREE.Vector3()) {
    const m = this.rig.muzzle;
    if (m && typeof m.getWorldPosition === 'function') return m.getWorldPosition(out);
    const b = this.body;
    return out.set(b.x + this.facing * P.muzzleX, b.y + P.muzzleY, 0.2);
  }

  center(out = new THREE.Vector3()) {
    const b = this.body;
    return out.set(b.x, b.y + b.h * 0.55, 0);
  }

  setVisible(b) {
    this._visible = !!b;
    this.rig.root.visible = this._visible;
  }

  setCinematic(on) {
    on = !!on;
    if (on === this.cinematic) return;
    this.cinematic = on;
    const b = this.body;
    this._endSlowmo();
    this.specT = -1;
    b.vx = 0;
    b.vy = 0;
    b.onLadder = false;
    b.dropThrough = false;
    this.ladder = null;
    this.slideT = 0;
    this.hurtT = 0;
    this.fireHold = 0;
    if (b.h !== P.h && this._canStand()) b.h = P.h;
    this.state = 'idle';
    if (!on) {
      this.anim.stopClip();
      this.anim.face(this.facing, true);
      this.anim.snap();
      this._px = b.x;
      this._py = b.y;
      this.rig.root.position.set(b.x, b.y, 0);
      this.rig.root.rotation.set(0, this.anim.yaw, 0);
      this.rig.root.scale.setScalar(1);
    }
  }

  reset() {
    this.hp = this.maxHp;
    this.alive = true;
    this.special = 0;
    this.invuln = 0;
    this.power.rapid = 0;
    this.power.spread = 0;
    this.power.shield = 0;
    this.power.overtime = 0;
  }

  spawn(x, y, facing = 1, opts) {
    const b = this.body;
    this._endSlowmo();
    if (!this.alive || (opts && opts.fresh)) this.reset();
    b.x = x;
    b.y = y;
    b.vx = 0;
    b.vy = 0;
    b.h = P.h;
    b.onGround = false;
    b.onOneway = false;
    b.onLadder = false;
    b.dropThrough = false;
    b.gravityScale = 1;
    b.onWall = 0;
    const ph = this.game.physics;
    if (ph && typeof ph.groundYAt === 'function') {
      const gy = ph.groundYAt(x, y + 0.3);
      if (gy > -1e8 && y - gy < 0.6) {
        b.y = gy;
        b.onGround = true;
        b.groundY = gy;
      }
    }
    this.facing = facing < 0 ? -1 : 1;
    this.ladder = null;
    this.hurtT = this.landT = this.slideT = this.slideCool = this.ladderCool = this.dropT = 0;
    this.coyote = this.jumpBuf = this.fireCool = this.fireHold = 0;
    this.specT = -1;
    this._jumping = false;
    this.state = 'idle';
    this.aimX = this.facing;
    this.aimY = 0;
    this._px = b.x;
    this._py = b.y;
    this._since = 0;
    this._safe.x = b.x;
    this._safe.y = b.y;
    if (!this.cinematic) {
      this.rig.root.position.set(b.x, b.y, 0);
      this.anim.face(this.facing, true);
    }
    this.anim.snap();
  }

  // ---------------------------------------------------------------- health, powers, special
  heal(n = 1) {
    if (!this.alive) return this.hp;
    this.hp = Math.min(this.maxHp, this.hp + (n > 0 ? n : 0));
    return this.hp;
  }

  givePower(kind, seconds) {
    const map = { coffee: 'rapid', nozzle: 'spread', drawing: 'shield', overtime: 'overtime' };
    const src = { rapid: 'coffee', spread: 'nozzle', overtime: 'overtime' };
    const k = map[kind] || kind;
    if (k === 'shield') {
      this.power.shield = 1;
      return;
    }
    if (this.power[k] === undefined) return;
    const def = PICKUP_DEFS && PICKUP_DEFS[src[k]];
    const dur = seconds > 0 ? seconds : def && def.duration > 0 ? def.duration : 9;
    this.power[k] = Math.max(this.power[k], dur);
  }

  chargeSpecial(v) {
    if (!(v > 0)) return this.special;
    const was = this.special >= SP.cost;
    this.special = Math.min(this.specialMax, this.special + v);
    if (!was && this.special >= SP.cost) this._sfx('specialReady');
    return this.special;
  }

  trySpecial() {
    if (!this.alive || this.cinematic || this.specT >= 0 || this.hurtT > 0 || this.special < SP.cost) return false;
    const g = this.game, b = this.body;
    this.special = Math.max(0, this.special - SP.cost);
    this.specT = 0;
    this._blasted = false;
    this.invuln = Math.max(this.invuln, SP.invuln);
    if (b.onLadder) this._leaveLadder(0.4);
    if (this.slideT > 0 && this._canStand()) {
      this.slideT = 0;
      b.h = P.h;
    }
    this._setSlowmo(SP.preScale, 0.08, 0.4);
    if (g.bus) g.bus.emit('special', { x: b.x, y: b.y });
    return true;
  }

  _tickSpecial(dt) {
    if (this.specT < 0) return;
    this.specT += dt;
    if (!this._blasted && this.specT >= SP.windup) {
      this._blasted = true;
      this._blast();
    }
    if (this._blasted && this._slow && this.specT >= SP.windup + SP.hold) this._endSlowmo();
    if (this.specT >= SP.windup + Math.max(SP.stateTime, SP.hold)) {
      this._endSlowmo();
      this.specT = -1;
    }
  }

  _blast() {
    const g = this.game, b = this.body;
    const cx = b.x, cy = b.y + 0.9;
    this._setSlowmo(SP.slowScale, 0.05, 1);
    if (g.fx && typeof g.fx.domeBlast === 'function') g.fx.domeBlast({ x: cx, y: cy, z: 0 }, SP.radius, 0.9);
    if (g.projectiles && typeof g.projectiles.clearEnemyShots === 'function') g.projectiles.clearEnemyShots(true);
    const rect = { x0: cx - SP.radius, x1: cx + SP.radius, y0: cy - SP.radius, y1: cy + SP.radius };
    try {
      const r = g.cam && typeof g.cam.visibleRect === 'function' ? g.cam.visibleRect() : null;
      if (r && r.x1 > r.x0 && r.y1 > r.y0) {
        rect.x0 = r.x0 - 1;
        rect.x1 = r.x1 + 1;
        rect.y0 = r.y0 - 1;
        rect.y1 = r.y1 + 1;
      }
    } catch (err) {
      /* camera not ready */
    }
    const en = g.enemies;
    if (en && typeof en.killAllOnScreen === 'function') en.killAllOnScreen(rect, SP.stagger);
    else if (en && typeof en.damageRadius === 'function') en.damageRadius(cx, cy, SP.radius, SP.damage);
    const boss = g.boss;
    if (boss && boss.active && !boss.dead && typeof boss.damageAll === 'function') boss.damageAll(SP.bossDamage > 0 ? SP.bossDamage : SP.damage);
    if (g.level && typeof g.level.damageRadius === 'function') g.level.damageRadius(cx, cy, SP.radius * 0.7, SP.damage);
  }

  damage(amount = 1, fromX) {
    if (!this.alive || this.cinematic || this.invuln > 0) return false;
    const g = this.game, b = this.body;
    const dir = typeof fromX === 'number' && fromX !== b.x ? (fromX < b.x ? 1 : -1) : -this.facing;
    const cx = b.x, cy = b.y + b.h * 0.6;
    if (this.power.shield > 0) {
      // BEST DAD takes this one
      this.power.shield = 0;
      this.invuln = P.shieldMercy;
      this._flash = 0.6;
      if (g.particles) {
        g.particles.burst('paper', _v.set(cx, cy, 0.3), 8, { spread: 1.3, radius: 0.3 });
        g.particles.emit('ring', _v, { scale: 1.6, color: 0xffd0e0 });
        g.particles.burst('spark', _v, 10, { color: 0xffd0e0, spread: 0.8 });
      }
      this._sfx('shieldBreak');
      if (g.bus) g.bus.emit('playerHurt', { shield: true, hp: this.hp, x: cx, y: cy, dead: false });
      return true;
    }
    let hp = this.hp - (amount > 0 ? amount : 1);
    if (this.luck && hp < 1) hp = 1;
    this.hp = Math.max(0, hp);
    this.invuln = P.mercyTime;
    this.hurtT = P.hurtTime;
    this._flash = 1;
    this._jumping = false;
    if (b.onLadder) this._leaveLadder(0.4);
    if (this.slideT > 0) {
      this.slideT = 0;
      if (this._canStand()) b.h = P.h;
    }
    b.vx = dir * P.knockbackX;
    b.vy = P.knockbackY;
    this.state = 'hurt';
    if (g.fx && typeof g.fx.impact === 'function') g.fx.impact({ x: cx - dir * 0.3, y: cy, z: 0.3 }, -dir, 0.3, 'armor');
    if (g.gfx && typeof g.gfx.setHurt === 'function') g.gfx.setHurt(0.8);
    if (g.cam && typeof g.cam.shake === 'function') g.cam.shake(0.35);
    if (g.clock && typeof g.clock.hitStop === 'function' && !this._slow) g.clock.hitStop(0.06);
    if (this.hp <= 0) this._die();
    if (g.bus) g.bus.emit('playerHurt', { shield: false, hp: this.hp, amount, x: cx, y: cy, dead: !this.alive });
    return true;
  }

  _die() {
    this.alive = false;
    this.hp = 0;
    this.state = 'hurt';
    this.specT = -1;
    this._endSlowmo();
  }

  _pit() {
    const g = this.game, b = this.body;
    let hp = this.hp - P.pitDamage;
    if (this.luck && hp < 1) hp = 1;
    this.hp = Math.max(0, hp);
    if (this.hp <= 0) this._die();
    else {
      b.x = this._safe.x;
      b.y = this._safe.y + 0.05;
      b.vx = 0;
      b.vy = 0;
      b.h = P.h;
      this.slideT = 0;
      this.hurtT = 0;
      this.invuln = P.respawnInvuln;
      this._px = b.x;
      this._py = b.y;
      this._flash = 1;
      this.anim.snap();
      if (g.particles) g.particles.emit('ring', _v.set(b.x, b.y + 0.9, 0.2), { scale: 2, color: PALETTE.specialCyan });
    }
    if (g.gfx && typeof g.gfx.setHurt === 'function') g.gfx.setHurt(0.6);
    if (g.bus) g.bus.emit('playerHurt', { shield: false, pit: true, hp: this.hp, x: b.x, y: b.y, dead: !this.alive });
  }

  // ---------------------------------------------------------------- fixed step
  fixedUpdate(dt, pad) {
    if (!(dt > 0)) return;
    const g = this.game, b = this.body, ph = g.physics;
    this._px = b.x;
    this._py = b.y;
    this._since = 0;
    const pw = this.power;
    if (pw.rapid > 0) pw.rapid = Math.max(0, pw.rapid - dt);
    if (pw.spread > 0) pw.spread = Math.max(0, pw.spread - dt);
    if (pw.overtime > 0) pw.overtime = Math.max(0, pw.overtime - dt);
    if (this.cinematic || !ph) return;

    if (!this.alive) {
      b.gravityScale = 1;
      b.onLadder = false;
      if (b.onGround) b.vx = approach(b.vx, 0, 30 * dt);
      ph.moveBody(b, dt);
      this.state = 'hurt';
      return;
    }

    pad = pad || (g.input && g.input.state) || NO_PAD;
    const ix = pad.x > 0.3 ? 1 : pad.x < -0.3 ? -1 : 0;
    const iy = pad.y > 0.3 ? 1 : pad.y < -0.3 ? -1 : 0;
    const jumpHeld = !!pad.jump, specHeld = !!pad.special;
    const jumpPressed = !!pad.jumpPressed || (jumpHeld && !this._pJump);
    const specPressed = !!pad.specialPressed || (specHeld && !this._pSpec);
    this._pJump = jumpHeld;
    this._pSpec = specHeld;

    if (this.invuln > 0) this.invuln -= dt;
    if (this.hurtT > 0) this.hurtT -= dt;
    if (this.landT > 0) this.landT -= dt;
    if (this.slideCool > 0) this.slideCool -= dt;
    if (this.ladderCool > 0) this.ladderCool -= dt;
    if (this.jumpBuf > 0) this.jumpBuf -= dt;
    if (this.fireCool > 0) this.fireCool -= dt;
    if (this.fireHold > 0) this.fireHold -= dt;
    if (this.dropT > 0) {
      this.dropT -= dt;
      if (this.dropT <= 0) b.dropThrough = false;
    }
    if (specPressed) this.trySpecial();
    this._tickSpecial(dt);

    const rooted = this.specT >= 0;
    const hurt = this.hurtT > 0;
    const canAct = !hurt && !rooted;

    // grab a ladder
    if (!b.onLadder && canAct && this.slideT <= 0 && this.ladderCool <= 0) {
      if (iy > 0) {
        const l = ph.ladderAt(b.x, b.y, b.h, P.ladderSnap);
        if (l && l.y1 > b.y + 0.25) this._grab(l);
      } else if (iy < 0 && b.onGround && !jumpPressed) {
        const l = ph.ladderAt(b.x, b.y - 0.6, 0.5, P.ladderSnap);
        if (l && l.y0 < b.y - 0.8 && Math.abs(l.y1 - b.y) < 0.6) this._grab(l);
      }
    }

    if (b.onLadder) this._ladderStep(dt, ix, iy, jumpPressed);
    else this._moveStep(dt, ix, iy, jumpPressed, jumpHeld, canAct, rooted, hurt);
    if (!this.alive) return;

    // out of the world
    if (b.y < ph.bounds.y0 - 1) {
      this._pit();
      if (!this.alive) return;
    }

    // the pistol
    this._aim(ix, iy);
    if ((pad.fire || pad.firePressed) && this.fireCool <= 0 && canAct) this._fire();

    // state
    if (rooted) this.state = 'special';
    else if (this.hurtT > 0) this.state = 'hurt';
    else if (b.onLadder) this.state = 'climb';
    else if (this.slideT > 0) this.state = 'slide';
    else if (!b.onGround) this.state = b.vy > 0 ? 'jump' : 'fall';
    else if (this.landT > 0) this.state = 'land';
    else this.state = Math.abs(b.vx) > 0.6 || ix !== 0 ? 'run' : 'idle';
  }

  _grab(l) {
    const b = this.body;
    this.ladder = l;
    b.onLadder = true;
    b.dropThrough = false;
    b.vx = 0;
    b.vy = 0;
    this._jumping = false;
  }

  _ladderStep(dt, ix, iy, jumpPressed) {
    const b = this.body, ph = this.game.physics, l = this.ladder;
    if (!l) {
      this._leaveLadder(0.1);
      return;
    }
    b.x = approach(b.x, l.x, 9 * dt);
    b.vx = 0;
    b.vy = this.specT >= 0 ? 0 : iy * P.ladderSpeed;
    b.gravityScale = 0;
    if (ix !== 0) this.facing = ix;
    if (jumpPressed) {
      this._leaveLadder(0.28);
      b.gravityScale = 1;
      if (iy >= 0) {
        b.vy = P.ladderJumpOff;
        b.vx = ix * P.runSpeed * 0.75;
        this._jumping = true;
        this._sfx('jump');
      }
      return;
    }
    const y0 = b.y;
    ph.moveBody(b, dt);
    if (Math.floor(b.y / 0.36) !== Math.floor(y0 / 0.36)) this._sfx('ladder');
    if (iy > 0 && b.y >= l.y1 - 0.02) {
      this._leaveLadder(0.25);
      b.gravityScale = 1;
      b.vy = P.ladderTopHop;
    } else if (iy < 0 && (b.onGround || b.y <= l.y0 + 0.02)) {
      this._leaveLadder(0.2);
      b.gravityScale = 1;
    } else if (b.y > l.y1 + 0.05 || b.y + b.h < l.y0) {
      this._leaveLadder(0.2);
      b.gravityScale = 1;
    }
  }

  _moveStep(dt, ix, iy, jumpPressed, jumpHeld, canAct, rooted, hurt) {
    const g = this.game, b = this.body, ph = g.physics;
    const wasGround = b.onGround;
    if (b.h < P.h && this.slideT <= 0 && this._canStand()) b.h = P.h;

    // Down + Jump: drop through a one-way platform, or slide
    if (jumpPressed && iy < 0 && b.onGround && canAct && this.slideT <= 0) {
      if (b.onOneway) {
        b.dropThrough = true;
        this.dropT = P.dropThroughTime;
        this.coyote = 0;
      } else if (this.slideCool <= 0) {
        this.slideT = P.slideTime;
        b.h = P.slideH;
        b.vx = this.facing * P.slideSpeed;
        this._sfx('slide');
        if (g.fx && typeof g.fx.dust === 'function') g.fx.dust({ x: b.x, y: b.y, z: 0.2 }, -this.facing, 2);
      }
    } else if (jumpPressed) {
      this.jumpBuf = P.jumpBuffer;
    }

    if (this.slideT > 0) {
      this.slideT -= dt;
      const k = clamp01(this.slideT / P.slideTime);
      b.vx = this.facing * lerp(P.runSpeed * 0.9, P.slideSpeed, Math.sqrt(k));
      if (g.particles && b.onGround) g.particles.stream('dust', _v.set(b.x - this.facing * 0.5, b.y + 0.08, 0.2), 30, dt, { scale: 0.6 });
      if (this.slideT <= 0 || !b.onGround || b.onWall === this.facing || (this.jumpBuf > 0 && iy >= 0)) {
        if (this._canStand()) {
          this.slideT = 0;
          b.h = P.h;
          this.slideCool = P.slideCooldown;
          this._sfx('knee');
        } else {
          this.slideT = 0.06;                 // still under something low
          if (b.onWall === this.facing) this.facing = -this.facing;
        }
      }
    } else if (canAct) {
      let acc = b.onGround ? (ix !== 0 ? P.accelGround : P.decelGround) : P.accelAir * (ix !== 0 ? 1 : 0.35);
      if (ix !== 0 && b.vx * ix < 0) acc *= P.turnBoost;
      b.vx = approach(b.vx, ix * P.runSpeed, acc * dt);
      if (ix !== 0) this.facing = ix;
    } else if (rooted) {
      b.vx = approach(b.vx, 0, P.decelGround * 0.6 * dt);
    } else if (hurt && b.onGround) {
      b.vx = approach(b.vx, 0, P.decelGround * 0.3 * dt);
    }

    // jump
    if (b.onGround) this.coyote = P.coyoteTime;
    else this.coyote -= dt;
    if (this.jumpBuf > 0 && this.coyote > 0 && canAct && this.slideT <= 0) {
      b.vy = P.jumpVel;
      this.jumpBuf = 0;
      this.coyote = 0;
      this._jumping = true;
      this._sfx('jump');
      if (g.fx && typeof g.fx.dust === 'function') g.fx.dust({ x: b.x, y: b.y, z: 0.2 }, 0, 1);
    }
    if (this._jumping && !jumpHeld && b.vy > P.jumpCutVel) b.vy = P.jumpCutVel;
    if (b.vy <= 0) this._jumping = false;
    b.gravityScale = b.vy < 0 ? P.fallGravityScale : 1;

    const vyIn = b.vy;
    ph.moveBody(b, dt);

    if (!wasGround && b.onGround) {
      const impact = -vyIn;
      const hard = impact > 20;
      this.landT = impact > 12 ? 0.16 : 0.08;
      if (g.bus) g.bus.emit('land', { speed: impact, hard, x: b.x, y: b.y });
      if (g.fx && typeof g.fx.dust === 'function') g.fx.dust({ x: b.x, y: b.y, z: 0.2 }, 0, hard ? 3 : 1);
      if (hard && g.cam && typeof g.cam.shake === 'function') g.cam.shake(0.12);
    }
    if (b.onGround && !hurt && this.slideT <= 0 &&
        ph.groundYAt(b.x - 0.45, b.y + 0.2) > b.y - 0.3 && ph.groundYAt(b.x + 0.45, b.y + 0.2) > b.y - 0.3) {
      this._safe.x = b.x;
      this._safe.y = b.y;
    }
  }

  _aim(ix, iy) {
    const b = this.body;
    let ax = this.facing, ay = 0;
    if (!b.onLadder && this.slideT <= 0) {
      if (iy > 0) {
        ay = 1;
        if (ix === 0) ax = 0;
      } else if (iy < 0) {
        if (!b.onGround) {
          ay = -1;
          if (ix === 0) ax = 0;
        } else if (ix !== 0) {
          ay = -1;
        }
      }
    }
    this.aimX = ax;
    this.aimY = ay;
  }

  _fire() {
    const g = this.game, b = this.body, ph = g.physics;
    const rapid = this.power.rapid > 0, spread = this.power.spread > 0;
    this.fireCool = rapid ? RAPID_INTERVAL : FIRE_INTERVAL;
    this.fireHold = 0.5;
    let dx = this.aimX, dy = this.aimY;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    const my = this.slideT > 0 ? P.slideH * 0.62 : P.muzzleY;
    const reach = P.muzzleX - 0.12;
    let ox = b.x + this.facing * 0.12 + dx * reach, oy = b.y + my + dy * reach;
    const cy = b.y + b.h * 0.6;
    if (ph && (ph.pointSolid(ox, oy) || !ph.lineOfSight(b.x, cy, ox, oy))) {
      ox = b.x;
      oy = cy;
    }
    if (g.projectiles) g.projectiles.firePlayer(ox, oy, dx, dy, { spread, power: 1, rapid, z: 0.2 });
    this.anim.fireKick(rapid ? 0.7 : 1);
    const m = this.muzzleWorld(_v);
    if (Math.hypot(m.x - ox, m.y - oy) > 0.75) m.set(ox, oy, 0.2);
    if (g.fx && typeof g.fx.muzzle === 'function') g.fx.muzzle(m, dx, dy, spread ? 1.3 : 1);
    if (g.cam && typeof g.cam.kick === 'function') g.cam.kick(-dx * 0.03, -dy * 0.03);
  }

  // ---------------------------------------------------------------- frame
  frame(dt, timeSec) {
    if (!(dt >= 0)) dt = 0;
    this._attach();
    const g = this.game, b = this.body, rig = this.rig;
    const sh = g.shift;
    this.onPhone = sh && sh.activeCall !== undefined ? !!sh.activeCall : this._busPhone;
    this._t = typeof timeSec === 'number' ? timeSec : this._t + dt;

    if (this.cinematic) {
      this.cine.timeSec = this._t;
      this.anim.update(dt, this.cine);
    } else {
      this._since += dt;
      const a = clamp01(this._since / CFG.FIXED_DT);
      rig.root.position.set(this._px + (b.x - this._px) * a, this._py + (b.y - this._py) * a, 0);
      const st = this._anim;
      st.state = this.state;
      st.vx = b.vx;
      st.vy = b.vy;
      st.facing = this.facing;
      st.onGround = b.onGround;
      st.groundY = b.groundY;
      st.aimX = this.aimX === 0 ? 0 : 1;
      st.aimY = this.aimY;
      st.firing = this.fireHold > 0;
      st.onPhone = this.onPhone;
      st.speedNorm = clamp01(Math.abs(b.vx) / P.runSpeed);
      st.timeSec = this._t;
      this.anim.update(dt, st);
    }
    rig.root.visible = this._visible;

    // hit flash, and a shimmer while he cannot be hurt
    if (this._flash > 0) this._flash = Math.max(0, this._flash - dt * 6);
    const mercy = !this.cinematic && this.alive && this.invuln > 0 && this.specT < 0;
    const f = Math.max(this._flash, mercy ? 0.12 + 0.2 * (0.5 + 0.5 * Math.sin(this._t * 38)) : 0);
    if (Math.abs(f - this._flashSent) > 0.004 && typeof rig.setFlash === 'function') {
      this._flashSent = f;
      rig.setFlash(f);
    }

    // the lumbar cell shows the charge
    let glow = this.specT >= 0 ? 1 : this.special >= SP.cost ? 0.65 + 0.35 * Math.sin(this._t * 7) : 0.3 * clamp01(this.special / SP.cost);
    if (this.cinematic) glow = Math.min(glow, 0.3);
    if (Math.abs(glow - this._glowSent) > 0.01 && typeof rig.setLumbarGlow === 'function') {
      this._glowSent = glow;
      rig.setLumbarGlow(glow);
    }

    // BEST DAD circles him while it protects him
    const shield = this.power.shield > 0 && !this.cinematic && this._inScene;
    if (shield && !this._orbit) {
      this._orbit = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), MAT.kidDrawing);
      this._orbit.castShadow = true;
      g.gfx.scene.add(this._orbit);
    }
    if (this._orbit) {
      this._orbit.visible = shield;
      if (shield) {
        const a = this._t * 2.6;
        this.center(_c);
        this._orbit.position.set(_c.x + Math.cos(a) * 0.8, _c.y + 0.15 + Math.sin(a * 2) * 0.12, Math.sin(a) * 0.8);
        this._orbit.rotation.set(0, HALF_TURN - a, Math.sin(a * 3) * 0.1);
      }
    }

    // second wind: the coffee is still hot
    if (this.power.rapid > 0 && !this.cinematic && dt > 0 && g.particles) {
      g.particles.stream('steam', _v.set(rig.root.position.x, rig.root.position.y + b.h + 0.05, 0), 7, dt, { scale: 0.22, alpha: 0.7 });
    }
  }

  dispose() {
    for (let i = 0; i < this._subs.length; i++) {
      if (typeof this._subs[i] === 'function') this._subs[i]();
    }
    this._subs.length = 0;
    this._endSlowmo();
    if (this._orbit) {
      if (this._orbit.parent) this._orbit.parent.remove(this._orbit);
      this._orbit.geometry.dispose();
      this._orbit = null;
    }
    if (this.rig.root.parent) this.rig.root.parent.remove(this.rig.root);
    this._inScene = false;
  }
}

const HALF_TURN = Math.PI / 2;