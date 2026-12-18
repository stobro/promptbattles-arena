// Puts everything together, runs the frame, and looks after the working day of a player.
//
// ctx       the one shared object every system gets. Systems look things up in it when they
//           need them, so the order below only matters for what a constructor uses at once.
// frame     clock > director > fixed steps > models > camera > effects > glass > picture
//
// The trailer belongs to the Director. What a person plays is looked after here: stages one
// after the other, checkpoints, phone calls, the boss, the way home, and breaks.

import { EventBus, Time } from './core/clock.js';
import { clamp, damp } from './core/math.js';
import { CALLS, STAGE_CARDS } from './data/story.js';
import { Pipeline } from './render/pipeline.js';
import { TextureLibrary } from './render/textures.js';
import { MaterialLibrary } from './render/materials.js';
import { PhysicsWorld } from './systems/physics.js';
import { Input } from './systems/input.js';
import { AudioEngine } from './audio/synth.js';
import { Music } from './audio/music.js';
import { Sky } from './world/sky.js';
import { StageManager } from './world/stages.js';
import { Particles } from './effects/particles.js';
import { Explosions } from './effects/explosions.js';
import { Hero } from './entities/hero.js';
import { Arsenal } from './entities/arsenal.js';
import { EnemyManager } from './entities/enemies.js';
import { Boss } from './entities/boss.js';
import { Hud, Score } from './ui/hud.js';
import { CameraRig } from './director/camera.js';
import { Scenes } from './director/scenes.js';
import { Autopilot } from './director/autopilot.js';
import { Director, enterStage, callSeconds } from './director/director.js';

const ORDER = ['promenade', 'waterworks', 'grid', 'arena'];
const TUNES = { promenade: 'promenade', waterworks: 'waterworks', grid: 'grid', arena: 'boss' };

const GRID_BEHIND_LANE = -3.6;    // where the neon plain begins in a stage
const GRID_IN_PAINTING = 9;       // on the title it also runs past Len and under the camera
const CALL_AT = 0.38;             // share of a stage after which the phone rings
const FADE_OUT = 0.22;
const FADE_IN = 0.35;
const DOWN_SECONDS = 1.5;

// Fetched one per frame, so that building the boss is one short breath and not a long one.
const BOSS_LOOKS = [
  'machineViolet', 'machineMustard', 'machineRed', 'domeOrange', 'domeMustard', 'windows', 'hazard',
  'plaster', 'plasterViolet', 'concrete', 'steel', 'steelDark', 'brass', 'chrome', 'wood', 'rubber',
];

const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

// Names used in the world for sounds the synthesizer knows under another one
const SOUND_ALIASES = { zap: 'laser' };

class Sound extends AudioEngine {
  sfx(name, options) {
    super.sfx(SOUND_ALIASES[name] || name, options);
  }
}

export class Game {
  constructor(canvas, uiRoot) {
    const ctx = {};
    this.ctx = ctx;

    ctx.bus = new EventBus();
    ctx.time = new Time();
    ctx.pipeline = new Pipeline(canvas);
    ctx.scene = ctx.pipeline.scene;
    ctx.camera = ctx.pipeline.camera;
    ctx.textures = new TextureLibrary(ctx.pipeline.renderer);
    ctx.mats = new MaterialLibrary(ctx.textures);
    ctx.pipeline.materials = ctx.mats;

    ctx.input = new Input(window);
    ctx.audio = new Sound(ctx.bus);
    ctx.music = new Music(ctx.audio);
    ctx.input.onGesture = () => ctx.audio.unlock();

    ctx.physics = new PhysicsWorld();
    ctx.sky = new Sky(ctx);
    ctx.particles = new Particles(ctx);
    ctx.fx = new Explosions(ctx);
    for (const { group } of [ctx.particles, ctx.fx]) if (group && !group.parent) ctx.scene.add(group);

    ctx.stages = new StageManager(ctx);
    ctx.hero = new Hero(ctx);
    ctx.arsenal = new Arsenal(ctx);
    ctx.enemies = new EnemyManager(ctx);
    ctx.boss = null;                      // sixteen metres; made while the title is up
    ctx.createBoss = () => this._createBoss();

    ctx.score = new Score(ctx.bus);
    ctx.hud = new Hud(uiRoot, ctx);
    ctx.rig = new CameraRig(ctx.camera, ctx);
    ctx.scenes = new Scenes(ctx);
    ctx.autopilot = new Autopilot(ctx);
    ctx.director = new Director(ctx);

    this._size = '';
    this._failed = new Set();
    this._intent = ctx.director.intent(0);
    this._special = false;
    this._heard = 1;
    this._heat = 0.75;

    this._called = new Set();
    this._cut = null;
    this._down = 0;
    this._bossIn = 0;
    this._over = 0;
    this._waiting = false;

    this._step = (dt) => this._simulate(dt);
    this._frame = (now) => this._tick(now);
    this._systems = this._listSystems();
    this._listen();
  }

  start() {
    this._measure();
    this.ctx.director.start(0);
    requestAnimationFrame(this._frame);
  }

  async _createBoss() {
    const { ctx } = this;
    if (ctx.boss) return;
    for (const name of BOSS_LOOKS) {
      ctx.mats.get(name);
      await breathe();
    }
    const boss = new Boss(ctx);
    boss.mortal = !ctx.director.active;
    ctx.boss = boss;
  }

  // ---------------------------------------------------------------- frame
  _listSystems() {
    const { ctx } = this;
    const { time } = ctx;
    return [
      ['director', () => ctx.director.update(time.realDt, time.dt)],
      ['player', () => this._play(time.realDt)],
      ['simulation', () => {
        this._readIntent();
        time.steps(this._step);
      }],
      ['stages', () => ctx.stages.update(time.dt, time)],
      ['hero', () => ctx.hero.update(time.dt, time)],
      ['enemies', () => ctx.enemies.update(time.dt, time)],
      ['boss', () => ctx.boss && ctx.boss.update(time.dt, time)],
      ['arsenal', () => ctx.arsenal.update(time.dt, time)],
      ['score', () => ctx.score.tick(time.dt)],
      ['camera', () => ctx.rig.update(time.paused ? 0 : time.realDt, time.dt)],
      ['sky', () => ctx.sky.update(time.dt, time, ctx.camera)],
      ['explosions', () => ctx.fx.update(time.dt, time)],
      ['particles', () => ctx.particles.update(time.dt, ctx.camera)],
      ['materials', () => ctx.mats.update(time.now)],
      ['hud', () => ctx.hud.update(time.dt, ctx.camera)],
      ['sound', () => this._listenIn(time.realDt)],
      ['picture', () => ctx.pipeline.render(time)],
    ];
  }

  _tick(now) {
    requestAnimationFrame(this._frame);
    this._measure();
    this.ctx.time.tick(now);
    // One system with a problem must not take the picture away from all the others.
    for (const [name, work] of this._systems) {
      try {
        work();
      } catch (error) {
        if (this._failed.has(name)) continue;
        this._failed.add(name);
        console.error(`Game: "${name}" has a problem.`, error);
      }
    }
  }

  _measure() {
    const size = `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`;
    if (size === this._size) return;
    this._size = size;
    this.ctx.pipeline.resize();
    this.ctx.hud.resize();
  }

  _readIntent() {
    const { director, input, time } = this.ctx;
    const played = input.poll();
    if (director.active || this._cut) {
      this._special = false;
      this._intent = director.intent(time.dt);
      return;
    }
    // Asked for once, but kept until a step of the simulation has seen it
    if (played.special) this._special = true;
    played.special = this._special;
    this._intent = played;
  }

  _simulate(dt) {
    const { physics, hero, enemies, boss, arsenal } = this.ctx;
    physics.update(dt);
    hero.step(dt, this._intent);
    enemies.step(dt);
    if (boss) boss.step(dt);
    arsenal.step(dt);
    this._intent.special = false;
    this._special = false;
  }

  _listenIn(real) {
    const { audio, music, time, enemies, scenes, boss } = this.ctx;
    // A hit-stop is far too short to be heard as slow motion
    if (!time.paused && time.scale > 0.1) this._heard = time.scale;
    audio.setSlowmo(this._heard);
    let wish = 0.75;
    if (boss && boss.active) wish = 1;
    else if (!scenes.current) wish = 0.6 + Math.min(0.4, enemies.aliveCount() * 0.05);
    this._heat = damp(this._heat, wish, 1.4, real);
    music.setIntensity(this._heat);
    music.update(time.real);
  }

  // ---------------------------------------------------------------- events
  _listen() {
    const { ctx } = this;
    const { bus, sky, hero, director, time, hud, rig } = ctx;

    bus.on('sceneEnter', ({ name }) => {
      sky.grid.position.z = name === 'title' ? GRID_IN_PAINTING : GRID_BEHIND_LANE;
      // On the step he has the carton in his hand, so it is not on his belt as well
      hero.hasMilk = false;
    });
    bus.on('stageEnter', () => {
      sky.grid.position.z = GRID_BEHIND_LANE;
    });

    bus.on('directorStart', () => {
      this._reset();
      ctx.audio.setPaused(false);
    });
    bus.on('handOver', () => this._reset());

    bus.on('specialStart', () => {
      if (director.active || ctx.stages.currentId === 'arena') return;
      rig.setShot('specialOrbit', { blend: 0.2, duration: 2.2 });
    });
    bus.on('heroDown', () => {
      if (!director.active) hud.caption('He needs a minute. He will take one.', 2);
    });

    bus.on('bossReady', () => {
      if (director.active) return;
      rig.setShot('bossFight', { blend: 0.6 });
      this._hold(3);
    });
    bus.on('bossDefeated', () => {
      // Nothing can reach him any more, and nothing has to flicker to say so
      hero.invulnerable = true;
      if (director.active) return;
      this._hold(9);
      hud.setMode('cinema');
      hud.caption('Settled in full', 3);
      rig.setShot('finale', { blend: 0.6, duration: 4.2 });
      ctx.music.play('finale', { at: time.real + 0.95, restart: true });
    });
    bus.on('bossGone', () => {
      if (director.active || !ctx.boss || ctx.boss.state !== 'gone') return;
      this._cutTo(() => this._goHome());
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this._mayPause() && !time.paused) this._setPaused(true);
    });
  }

  _reset() {
    this._cut = null;
    this._down = 0;
    this._bossIn = 0;
    this._over = 0;
    this._waiting = false;
    this._special = false;
    this._called.clear();
    this._fade(0);
  }

  // The trailer waits at least this long, even if nobody touches anything.
  _hold(seconds) {
    const { director, time } = this.ctx;
    director.hold = Math.max(director.hold, time.real + seconds);
  }

  // ---------------------------------------------------------------- breaks
  _mayPause() {
    const { director, scenes, stages } = this.ctx;
    return !director.active && !scenes.current && !!stages.current && !this._cut;
  }

  _setPaused(on) {
    const { time, hud, audio } = this.ctx;
    time.paused = on;
    hud.setMode(on ? 'pause' : 'game');
    audio.setPaused(on);
  }

  // ---------------------------------------------------------------- the player's day
  _play(real) {
    const { director, scenes, stages, hero, input, time } = this.ctx;
    if (director.active) return;
    if (input.consumePause() && this._mayPause()) this._setPaused(!time.paused);
    if (time.paused) return;
    if (this._cut) {
      this._stepCut(real);
      return;
    }
    if (scenes.current) {
      if (this._over > 0 && time.real > this._over && input.consumeAny()) this._cutTo(() => this._newDay());
      return;
    }
    const stage = stages.current;
    if (!stage) return;

    if (!hero.alive) {
      this._hold(3.5);
      this._down += real;
      if (this._down > DOWN_SECONDS) this._cutTo(() => this._again());
      return;
    }
    this._down = 0;
    this._film();

    const id = stages.currentId;
    if (id === 'arena') {
      this._meetBoss(real);
      return;
    }
    const end = stage.exitX ?? stage.length;
    this._answerPhone(id, hero.x / end);
    if (hero.x >= end - 1) this._moveOn(id);
  }

  _film() {
    const { rig, hero, stages } = this.ctx;
    const name = rig.shotName;
    if (hero.isClimbing && name === 'follow') rig.setShot('ladder', { blend: 0.4 });
    else if (name === 'ladder' && !hero.isClimbing && hero.onGround) rig.setShot('follow', { blend: 0.5 });
    else if (name === 'specialOrbit' && !hero.isSpecial) {
      rig.setShot(stages.currentId === 'arena' ? 'bossFight' : 'follow', { blend: 0.45 });
    }
  }

  // Family always rings in the middle of something.
  _answerPhone(id, progress) {
    const { hud, hero } = this.ctx;
    if (this._called.has(id) || progress < CALL_AT || !hero.onGround || hero.isSpecial) return;
    const call = Array.isArray(CALLS) && CALLS.length ? CALLS[ORDER.indexOf(id) % CALLS.length] : null;
    this._called.add(id);
    if (!call) return;
    hud.showCall(call);
    hero.answerCall(Math.min(6, callSeconds(call)));
  }

  _moveOn(id) {
    const { stages, hud } = this.ctx;
    const next = ORDER[ORDER.indexOf(id) + 1];
    if (!next) return;
    this._hold(3.5);
    if (stages.isReady(next)) {
      this._waiting = false;
      this._cutTo(() => this._enter(next));
    } else if (!this._waiting) {
      this._waiting = true;
      hud.caption('The road ahead is still being delivered', 4);
    }
  }

  _enter(id, { checkpoint, card = true } = {}) {
    const { ctx } = this;
    const { hud, music, hero, stages, arsenal } = ctx;
    enterStage(ctx, id, checkpoint ? { checkpoint } : {});
    hud.clear();
    hud.setMode('game');
    if (card) hud.stageCard(STAGE_CARDS[id]);
    music.play(TUNES[id]);
    this._down = 0;
    this._hold(3);
    if (id !== 'arena') return;
    this._bossIn = 1.2;
    // Nobody goes to see the final instalment without the milk
    if (!hero.hasMilk && !arsenal.pickups.some((item) => item.type === 'milk')) {
      const item = arsenal.spawnPickup('milk', hero.x + 1.8, stages.current.spawn.y);
      if (item) item.temporary = false;
    }
  }

  _again() {
    const { stages, hero } = this.ctx;
    const { x } = hero;
    let checkpoint;
    let best = -Infinity;
    for (const [name, spot] of Object.entries(stages.current.checkpoints || {})) {
      if (spot.x > x + 0.5 || spot.x <= best) continue;
      best = spot.x;
      checkpoint = name;
    }
    this._enter(stages.currentId, { checkpoint, card: false });
    this.ctx.hud.caption('As he was saying', 1.8);
  }

  _meetBoss(real) {
    const { boss, rig, hud } = this.ctx;
    if (this._bossIn <= 0) return;
    this._hold(6);
    this._bossIn -= real;
    if (this._bossIn > 0) return;
    if (!boss) {
      this._bossIn = 0.2;         // still being assembled
      return;
    }
    boss.mortal = true;
    boss.start();
    rig.setShot('bossReveal', { blend: 0.5 });
    hud.caption('The Balloon Payment', 2.6);
  }

  _goHome() {
    const { director, hud, rig, music, hero, input, time } = this.ctx;
    const milk = hero.hasMilk;
    if (!director.playScene('home')) {
      this._newDay();
      return;
    }
    hud.clear();
    hud.setMode('end');
    rig.setShot('frontStep', { blend: 0 });
    rig.snap();
    hud.caption(milk ? '17:58. Two minutes early.' : '17:58. He went back for the milk.', 6);
    hud.showPayslip({ milk: true });
    music.play('home', { restart: true });
    input.consumeAny();
    this._over = time.real + 1.5;
    this._hold(8);
  }

  _newDay() {
    const { score, hero } = this.ctx;
    this._over = 0;
    this._called.clear();
    score.reset();
    hero.hasMilk = false;
    this._enter('promenade');
  }

  // ---------------------------------------------------------------- cuts
  // Fades to the colour of the place, does the work, and comes back.
  _cutTo(run) {
    if (this._cut) return;
    this._cut = { run, t: 0, done: false };
    this._hold(3.5);
  }

  _stepCut(real) {
    const cut = this._cut;
    cut.t += real;
    if (!cut.done) {
      this._fade(cut.t / FADE_OUT);
      if (cut.t < FADE_OUT) return;
      cut.done = true;
      cut.t = 0;
      cut.run();
      return;
    }
    this._fade(1 - cut.t / FADE_IN);
    if (cut.t >= FADE_IN) this._cut = null;
  }

  _fade(amount) {
    this.ctx.pipeline.setFade(clamp(amount, 0, 1));
  }
}