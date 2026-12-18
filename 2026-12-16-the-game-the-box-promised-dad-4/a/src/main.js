// HOME BY SIX — entry module: the Game object, the frame loop and the page glue.
//
// The Game owns every system (see the field list below; they are handed to each other as `game`).
// Frame flow: Clock.tick -> Input.poll -> Director.update (real seconds) -> fixed 60 Hz steps
// (shift, level triggers, player, enemies, boss, projectiles, pickups) -> once per frame the
// cutscenes, hero animator, effects, camera, backdrop, the render and the HUD.
// Director mode starts at once; any key or click hands the game to the player (startPlay), and
// three seconds without a touch hand it back. A key that is held down counts as a touch for as
// long as it is held, so running across a whole stage never loses him the controls.

import { CFG, BOSS_DEF } from './data/config.js';
import * as STORY from './data/story.js';
import { STAGE_ORDER } from './data/levels.js';
import { Bus, Clock, RNG, ease } from './core/engine.js';
import { Input } from './core/input.js';
import { Gfx } from './render/renderer.js';
import { AudioEngine } from './audio/audio.js';
import { Music } from './audio/music.js';
import { Particles, Debris } from './fx/particles.js';
import { Explosions } from './fx/explosions.js';
import { Physics } from './systems/physics.js';
import { Backdrop } from './world/backdrop.js';
import { Level } from './world/level.js';
import { Player } from './entities/player.js';
import { Enemies } from './entities/enemies.js';
import { Boss, BOSS_TIMING } from './entities/boss.js';
import { Projectiles } from './entities/projectiles.js';
import { Pickups } from './entities/pickups.js';
import { CameraRig } from './systems/camera.js';
import { Shift } from './systems/shift.js';
import { Hud } from './ui/hud.js';
import { Cutscenes } from './systems/cutscenes.js';
import { Director } from './systems/director.js';

const FIXED = CFG.FIXED_DT > 0 ? CFG.FIXED_DT : 1 / 60;
const IDLE = (CFG.director && CFG.director.idleSeconds > 0 ? CFG.director.idleSeconds : 3) * 1000;
const STAGE_MUSIC = ['stage1', 'stage2', 'stage3', 'boss'];
const LAST_STAGE = STAGE_ORDER.length - 1;
const NO_TICK = Object.freeze({ steps: 1, dt: 1 / 60, realDt: 1 / 60, alpha: 0 });
const WARM_FRAME = 30;               // the frame on which the rest of the shaders are sent to compile
const PAUSE_GUARD_MS = 300;          // the Enter that starts a shift does not also pause it
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const NOOP = () => {};

// ---------------------------------------------------------------- integration guards
// Curves and tables that the effects read without a fallback of their own. Whatever is already
// there stays untouched; a frozen table is complete by definition.
function fill(obj, defaults) {
  if (!obj || typeof obj !== 'object') return;
  for (const k in defaults) {
    try {
      if (obj[k] === undefined && Object.isExtensible(obj)) obj[k] = defaults[k];
    } catch (err) {
      /* read-only: leave it */
    }
  }
}

fill(ease, {
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t))
});
fill(BOSS_DEF, { death: {} });
fill(BOSS_DEF && BOSS_DEF.death, { duration: 1.3, radius: 15, blasts: 9 });
fill(CFG, { fx: {} });
fill(CFG.fx, {
  maxParticles: 6000,
  maxDebris: 400,
  lightPool: 6,
  maxShocks: 4,
  explosion: [
    { radius: 0.9, light: 14, trauma: 0.12, hitStop: 0 },
    { radius: 1.6, light: 30, trauma: 0.25, hitStop: 0.02 },
    { radius: 2.6, light: 60, trauma: 0.45, hitStop: 0.04 },
    { radius: 4.2, light: 120, trauma: 0.7, hitStop: 0.07 }
  ]
});

function silentAudio() {
  const sink = new Proxy({}, { get: () => NOOP });
  return {
    ctx: null, ready: false, listenerX: 0, sfx: sink, voice: sink, resume: NOOP, now: () => 0, duck: NOOP,
    setSlowmo: NOOP, setMuted: NOOP, bind: NOOP, panFor: () => 0
  };
}

const keyId = (e) => e.code || 'key:' + (typeof e.key === 'string' ? e.key.toLowerCase() : '?');

class Game {
  constructor(canvas) {
    this.mode = 'director';          // director | play
    this.state = 'stage';            // stage | dead | ending   (play mode)
    this.stage = 0;
    this.paused = false;
    this.realTime = 0;
    this.lastHuman = performance.now();
    this._errors = {};
    this._held = new Set();
    this._noPauseUntil = 0;
    this._frames = 0;
    this._mixV = -1;
    this._pushT = 0;
    this._t = 0;
    this._clearing = false;
    this._bossAsked = false;
    this._bossDown = false;
    this._endT = 0;
    this._safe = { x: 0, y: 0 };
    this._safeT = 0;
    this._w = 0;
    this._h = 0;

    this.gfx = new Gfx(canvas);      // also paints the textures and builds the materials
    this.bus = new Bus();
    this.clock = new Clock();
    this.rng = new RNG(4471);
    this.input = new Input(window);
    try {
      this.audio = new AudioEngine();
      this.music = new Music(this.audio);
      if (typeof this.audio.bind === 'function') this.audio.bind(this.bus);
    } catch (err) {
      console.warn('[audio] unavailable:', err);
      this.audio = silentAudio();
      this.music = { play: NOOP, stop: NOOP, update: NOOP, setIntensity: NOOP, sting: NOOP };
    }
    this.particles = new Particles(this.gfx.scene);
    this.debris = new Debris(this.gfx.scene);
    this.fx = new Explosions(this);
    this.physics = new Physics();
    this.backdrop = new Backdrop(this);
    this.level = new Level(this);
    this.player = new Player(this);
    this.enemies = new Enemies(this);
    this.boss = new Boss(this);
    this.projectiles = new Projectiles(this);
    this.pickups = new Pickups(this);
    this.cam = new CameraRig(this);
    this.shift = new Shift(this);
    this.hud = new Hud(document.getElementById('hud'), this);
    this.cutscenes = new Cutscenes(this);
    this.director = new Director(this);
    this._groundAt = (x) => this.level.groundYAt(x);

    // the quality tier also thins out the particles and the debris
    const density = (tier) => {
      const d = num(tier && tier.particles, 1);
      if (typeof this.particles.setDensity === 'function') this.particles.setDensity(d);
      if (typeof this.debris.setDensity === 'function') this.debris.setDensity(d);
    };
    if (typeof this.gfx.onQuality === 'function') this.gfx.onQuality(density);
    density(this.gfx.tier);

    this.bus.on('special', () => {
      this.music.sting('special');
      if (this.mode === 'play') {
        this.cam.pushIn(0.1, 0.35);
        this._pushT = 1.7;
      }
    });
    this.bus.on('combo', (e) => {
      if (e && e.up && e.name && this.mode === 'play') this.hud.toast(e.name + ' ×' + e.mult, 'overtime');
    });
    this.bus.on('stageClear', () => {
      if (typeof this.gfx.setFlash === 'function') this.gfx.setFlash(0.22, 0xfff0d0, 4);
    });
    this.bus.on('bossDead', () => {
      this.music.sting('victory');
      if (this.mode === 'play') {
        this._bossDown = true;
        this._t = BOSS_TIMING.wreck + 0.6;
      }
    });

    const human = (e) => {
      const key = !!e && e.type === 'keydown';
      if (key) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
        if (typeof e.key === 'string' && /^F\d+$/.test(e.key)) return;
        this._held.add(keyId(e));
      }
      this.lastHuman = performance.now();
      try {
        this.audio.resume();
      } catch (err) {
        /* stays silent */
      }
      if (key && e.repeat) return;     // a held key keeps him at work but starts nothing new
      if (this.director.active) this.director.onHumanInput();
      else if (this.mode === 'play' && this.state === 'ending' && this._endT > 1.2) this.startPlay();
    };
    const release = (e) => {
      this._held.delete(keyId(e));
      this.lastHuman = performance.now();
    };
    const dropKeys = () => this._held.clear();
    window.addEventListener('keydown', human);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', dropKeys);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) dropKeys();
    });
    window.addEventListener('pointerdown', human);
    window.addEventListener('touchstart', human, { passive: true });
    const resize = () => this.resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', resize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
    this.resize();
    try {
      this.audio.resume();
    } catch (err) {
      /* waits for the first key */
    }
  }

  // ---------------------------------------------------------------- plumbing
  _call(obj, name, a, b, c, d) {
    try {
      return obj[name](a, b, c, d);
    } catch (err) {
      const n = (this._errors[name] = (this._errors[name] || 0) + 1);
      if (n <= 3) console.error('[game] ' + name + ':', err);
      return undefined;
    }
  }

  resize() {
    this._w = window.innerWidth;
    this._h = window.innerHeight;
    this._call(this.gfx, 'resize');
    this._call(this.hud, 'resize', this._w, this._h);
  }

  normalTime() {
    if (typeof this.clock.setTimeScale === 'function') this.clock.setTimeScale(1, 0);
    if (typeof this.gfx.setSlowmoLook === 'function') this.gfx.setSlowmoLook(0);
    if (typeof this.audio.setSlowmo === 'function') this.audio.setSlowmo(0);
  }

  clearActors() {
    this._call(this.enemies, 'clear');
    this._call(this.projectiles, 'clear');
    this._call(this.boss, 'clear');
    this._call(this.fx, 'clear');
    this._call(this.particles, 'clear');
    this._call(this.debris, 'clear');
  }

  // Sends every shader that has not been on screen yet (the boss, the kitchen, the instanced
  // shots) to the driver while the title stands still, so that nothing hitches in the action.
  // Programs differ between the HDR target and the canvas, so the target is bound first.
  _warm() {
    const gfx = this.gfx, r = gfx.renderer, c = gfx.composer;
    const rt = c ? c.readBuffer || c.renderTarget1 : null;
    if (!r || !rt || typeof r.compile !== 'function') return;
    const prev = r.getRenderTarget();
    r.setRenderTarget(rt);
    try {
      r.compile(gfx.scene, gfx.camera);
    } finally {
      r.setRenderTarget(prev);
    }
  }

  // The score follows the work: fuller with the pay tier, fullest against The Closer.
  _mix() {
    const m = this.music;
    if (typeof m.setIntensity !== 'function') return;
    const cs = this.cutscenes, b = this.boss;
    let v;
    if (cs.active && cs.isBlockingGameplay()) v = cs.id === 'ending' ? 0.45 : 0.6;
    else if (b.active && !b.dead) v = 0.82 + 0.06 * (b.phase | 0);
    else v = 0.78 + 0.07 * (this.shift.tier | 0) + (this.player.hp <= 2 ? 0.06 : 0);
    v = Math.max(0, Math.min(1, v));
    if (Math.abs(v - this._mixV) > 0.02) {
      this._mixV = v;
      m.setIntensity(v);
    }
  }

  // ---------------------------------------------------------------- flow
  loadStage(i, opts = {}) {
    i = Math.max(0, Math.min(LAST_STAGE, i | 0));
    this.normalTime();
    this.clearActors();
    this.cutscenes.hideProps();
    this._call(this.level, 'load', STAGE_ORDER[i]);
    this.stage = i;
    this._clearing = false;
    this._bossAsked = false;
    this._bossDown = false;
    this._t = 0;
    this._pushT = 0;
    const sp = this.level.spawn;
    this.player.setCinematic(false);
    this.player.setVisible(true);
    this.player.spawn(sp.x, sp.y, 1, { fresh: opts.fresh !== false });
    this._safe.x = sp.x;
    this._safe.y = sp.y;
    this.cam.setMode('action', { cut: true });
    if (!opts.quiet) this.bus.emit('stageStart', { index: i, id: STAGE_ORDER[i] });
  }

  startBoss() {
    const b = this.player.body, lb = this.level.bounds, sp = this.level.spawn;
    let x = b.x + 6;
    if (lb && lb.x1 - lb.x0 > 14) x = Math.max(lb.x0 + 6, Math.min(lb.x1 - 6, x));
    this._bossAsked = true;
    this.boss.spawn(x, sp ? sp.y : b.y);
    this.cutscenes.play('bossRise');
  }

  enterDirector() {
    this.mode = 'director';
    this.state = 'stage';
    this.paused = false;
    this.cutscenes.stop();
    this.hud.setMode('director');
    this.hud.showPause(false);
    this.hud.showPayslip(null);
    this.hud.showTitle(false);
    this.player.luck = true;
    this.shift.reset();
    this.loadStage(0, { quiet: true });
  }

  startPlay() {
    if (this.director.active) this.director.stop();
    this.cutscenes.stop();
    this.mode = 'play';
    this.state = 'stage';
    this.paused = false;
    this.lastHuman = performance.now();
    this._noPauseUntil = this.lastHuman + PAUSE_GUARD_MS;
    this.hud.setMode('play');
    this.hud.showTitle(false);
    this.hud.setCaption('');
    this.hud.showPayslip(null);
    this.hud.showPause(false);
    this.player.luck = false;
    this.shift.reset();
    if (typeof this.input.setVirtual === 'function') this.input.setVirtual(null);
    this.loadStage(0);
    this.music.play(STAGE_MUSIC[0], { fade: 0.3 });
    this.cutscenes.play('stageIntro');
  }

  _nextStage() {
    const i = this.stage + 1;
    this.loadStage(i, { fresh: false });
    this.music.play(STAGE_MUSIC[i] || 'stage1', { fade: 0.3 });
    if (i < LAST_STAGE) this.cutscenes.play('stageIntro');
  }

  _startEnding() {
    const E = STORY.ENDING || {}, C = STORY.CAPTIONS || {};
    this.state = 'ending';
    this._endT = 0;
    this.normalTime();
    this.clearActors();
    this.cutscenes.play('ending');
    if (typeof this.shift.setClock === 'function') this.shift.setClock(E.clock || '6:04 PM');
    this.hud.setCaption(C.ending || C.home || E.caption || '6:04 PM. HOME.', 'ANY KEY: ANOTHER SHIFT');
    this.hud.showPayslip(this.shift.summary());
    this.music.play('ending', { fade: 0.5 });
  }

  _togglePause() {
    this.paused = !this.paused;
    this.hud.showPause(this.paused);
    this.lastHuman = performance.now();
  }

  // Safeties and, in play mode, the course of the working day.
  _rules(dt) {
    const p = this.player, b = p.body, lv = this.level;
    if (b && lv.data) {
      if (b.onGround && !b.onOneway && p.alive !== false) {
        this._safeT += dt;
        if (this._safeT > 0.25) {
          this._safe.x = b.x;
          this._safe.y = b.y;
        }
      } else {
        this._safeT = 0;
      }
      if (b.y < lv.bounds.y0 - 10) {       // fell out of the world and nobody caught him
        p.spawn(this._safe.x, this._safe.y, p.facing || 1);
        if (typeof p.damage === 'function') p.damage(1, this._safe.x);
      }
    }
    if (this.mode !== 'play') return;
    if (this.state === 'ending') {
      this._endT += dt;
    } else if (this.state === 'dead') {
      this._t -= dt;
      if (this._t <= 0) {
        p.spawn(this._safe.x, this._safe.y, 1, { fresh: true });
        if (typeof this.shift.breakCombo === 'function') this.shift.breakCombo(true);
        this.hud.toast('BACK ON THE CLOCK');
        this.state = 'stage';
      }
    } else if (p.alive === false) {
      this.state = 'dead';
      this._t = 1.6;
    } else if (this.stage < LAST_STAGE) {
      if (lv.exitReached && !this._clearing) {
        this._clearing = true;
        this._t = 1.0;
        this.bus.emit('stageClear', { index: this.stage, id: STAGE_ORDER[this.stage] });
        this.music.sting('clear');
      } else if (this._clearing) {
        this._t -= dt;
        if (this._t <= 0) this._nextStage();
      }
    } else if (!this._bossAsked) {
      this._t += dt;
      if (this._t > 0.9) this.startBoss();
    } else if (this._bossDown) {
      this._t -= dt;
      if (this._t <= 0) this._startEnding();
    }
  }

  // ---------------------------------------------------------------- steps and frames
  fixedUpdate(dt) {
    const cs = this.cutscenes;
    const blocked = cs.active && cs.isBlockingGameplay();
    if (!blocked) {
      this._call(this.shift, 'fixedUpdate', dt);
      this._call(this.level, 'fixedUpdate', dt);
      const pad = this.director.active ? this.director.think(dt) : this.input.state;
      this._call(this.player, 'fixedUpdate', dt, pad);
    }
    if (!(cs.active && cs.hidesWorld)) {
      this._call(this.enemies, 'fixedUpdate', dt);
      this._call(this.boss, 'fixedUpdate', dt);
      this._call(this.projectiles, 'fixedUpdate', dt);
      this._call(this.pickups, 'fixedUpdate', dt);
    }
    this._call(this, '_rules', dt);
  }

  frame(dt, realDt) {
    const t = num(this.clock.time, this.realTime);
    const cs = this.cutscenes;
    this._call(cs, 'update', dt, realDt);
    this._call(this.player, 'frame', dt, t);
    if (!(cs.active && cs.hidesWorld)) {
      this._call(this.enemies, 'frame', dt, t);
      this._call(this.boss, 'frame', dt, t);
      this._call(this.projectiles, 'frame', dt);
      this._call(this.pickups, 'frame', dt, t);
      this._call(this.level, 'update', dt, t);
    }
    this._call(this.fx, 'update', dt, realDt);
    this._call(this.cam, 'update', dt, realDt);
    const cam = this.gfx.camera;
    this._call(this.particles, 'update', dt, cam);
    this._call(this.debris, 'update', dt, this._groundAt);
    this._call(this.backdrop, 'update', dt, cam.position.x, cam.position.y, this.realTime);
    this.audio.listenerX = cam.position.x;
    this._call(this, '_mix');
    this._call(this.music, 'update');
    // game time: flashes and shock rings linger with the slow motion
    this._call(this.gfx, 'render', realDt, t);
    this._call(this.hud, 'update', realDt);
  }

  update(nowMs) {
    const tk = this._call(this.clock, 'tick', nowMs) || NO_TICK;
    const realDt = Math.max(0, Math.min(0.1, num(tk.realDt, 1 / 60)));
    let steps = Math.max(0, Math.min(8, tk.steps | 0));
    let dt = Math.max(0, Math.min(0.1, num(tk.dt, realDt)));
    this.realTime += realDt;
    if (window.innerWidth !== this._w || window.innerHeight !== this._h) this.resize();

    const now = performance.now();
    if (this._held.size) this.lastHuman = now;
    this._call(this.input, 'poll');
    const pausePressed = typeof this.input.consumePause === 'function' ? !!this.input.consumePause() : !!this.input.state.pausePressed;
    if (this.mode === 'play') {
      if (pausePressed && this.state !== 'ending' && now > this._noPauseUntil) this._togglePause();
      if (!this.paused && now - this.lastHuman > IDLE) this.director.start();
    }
    this._call(this.director, 'update', realDt);
    if (this._pushT > 0 && (this._pushT -= realDt) <= 0) this._call(this.cam, 'pushIn', 0, 0.6);
    if (this.paused) {
      steps = 0;
      dt = 0;
    }
    for (let i = 0; i < steps; i++) {
      this.fixedUpdate(FIXED);
      this._call(this.input, 'clearEdges');
    }
    this.frame(dt, realDt);
    if (this._frames < WARM_FRAME && ++this._frames === WARM_FRAME) this._call(this, '_warm');
  }
}

// ---------------------------------------------------------------- boot
function fail(err) {
  console.error(err);
  if (document.getElementById('fail')) return;
  const d = document.createElement('div');
  d.id = 'fail';
  d.textContent = 'HOME BY SIX could not start its graphics. It needs a browser with WebGL 2 and hardware acceleration switched on.';
  document.body.appendChild(d);
}

let game = null;
try {
  game = new Game(document.getElementById('game'));
} catch (err) {
  fail(err);
}

if (game) {
  window.__game = game;
  const stale = document.getElementById('fail');   // a stray page error before the boot
  if (stale) stale.remove();
  game.director.start();             // the title is up before the first frame, without a click
  let last = performance.now();
  const loop = (now) => {
    requestAnimationFrame(loop);
    const ms = now - last;
    last = now;
    try {
      game.update(now);
      if (ms > 0 && ms < 250 && typeof game.gfx.adaptQuality === 'function') game.gfx.adaptQuality(ms);
    } catch (err) {
      if (!loop.warned) console.error('[main]', err);
      loop.warned = true;
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) last = performance.now();
  });
  requestAnimationFrame(loop);
}