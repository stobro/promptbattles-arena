import {
  clamp,
  hash32
} from './core/math.js';

import {
  GAME,
  CLOCK,
  EVENT_TYPES
} from './data/tuning.js';

import {
  GameClock,
  createFrameStats,
  updateFrameStats
} from './core/time.js';

import {
  Input,
  KEY_BINDINGS
} from './core/input.js';

import {
  Surface
} from './render/surface.js';

import {
  Renderer
} from './render/frame.js';

import {
  createGame
} from './sim/game.js';

import {
  ExpertPilot
} from './director/pilot.js';

import {
  TrailerDirector,
  directorTime,
  DIRECTOR_TICKS
} from './director/timeline.js';

import {
  Camera
} from './director/camera.js';

import {
  Synth
} from './audio/synth.js';

import {
  MusicDirector
} from './audio/music.js';

import {
  SoundEffects
} from './audio/effects.js';

const STEP = CLOCK.dt;
const HZ = CLOCK.hz;

const EVENT_NAMES = new Map(
  Object.entries(EVENT_TYPES).map(([key, value]) => [value, key])
);

const MAX_DIRECTOR_STEPS = Math.max(
  CLOCK.maxSteps ?? 24,
  Math.ceil((CLOCK.discontinuityMs ?? 350) * 0.001 * HZ) + 2
);

function nowMs() {
  return performance.now();
}

function pageEpoch() {
  const navigation = performance.getEntriesByType?.('navigation')?.[0];

  return Number.isFinite(navigation?.startTime)
    ? navigation.startTime
    : 0;
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function eventName(event) {
  const raw = event?.type ?? event?.kind ?? '';

  return String(EVENT_NAMES.get(raw) ?? raw)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toUpperCase();
}

function checkMethods(object, name, methods) {
  if (!object) throw new Error(`Missing subsystem: ${name}`);

  for (const method of methods) {
    if (typeof object[method] !== 'function') {
      throw new TypeError(`${name}.${method} is not callable`);
    }
  }
}

function checkIntegration(app) {
  checkMethods(app.surface, 'Surface', [
    'resize',
    'beginFrame',
    'endFrame',
    'destroy'
  ]);

  checkMethods(app.input, 'Input', [
    'attach',
    'sample',
    'consumePause',
    'releaseAll',
    'destroy'
  ]);

  checkMethods(app.game, 'Game', [
    'newGame',
    'step',
    'flushEvents',
    'getRenderState',
    'loadCheckpoint',
    'setMode'
  ]);

  checkMethods(app.game.events, 'EventQueue', [
    'emit',
    'read',
    'drain',
    'clear',
    'reset',
    'setTick'
  ]);

  checkMethods(app.game.entities, 'EntityStore', [
    'add',
    'remove',
    'beginStep',
    'commit',
    'findByType'
  ]);

  checkMethods(app.game.physics, 'PhysicsSystem', [
    'rebuild',
    'moveCharacter',
    'resolveGround',
    'predictLanding'
  ]);

  checkMethods(app.game.terrain, 'Terrain', [
    'build',
    'loadZone',
    'querySurfaces',
    'queryBuildings',
    'queryScenery',
    'getBounds'
  ]);

  checkMethods(app.game.enemyDirector, 'EnemyDirector', [
    'update',
    'loadZone',
    'spawnEnemy',
    'activateWave',
    'activateEncounter'
  ]);

  checkMethods(app.game.boss, 'BossController', [
    'spawn',
    'update',
    'beginEmergence',
    'getTargets',
    'getVisualState'
  ]);

  checkMethods(app.game.combat, 'CombatSystem', [
    'update',
    'spawnHazard',
    'detonate',
    'awardScore'
  ]);

  checkMethods(app.game.particles, 'ParticleSystem', [
    'handleEvent',
    'update',
    'getRenderState',
    'getLights',
    'setQuality'
  ]);

  checkMethods(app.director, 'TrailerDirector', [
    'start',
    'update',
    'beforeStep',
    'getCommand',
    'afterStep',
    'getShot',
    'seek',
    'takeControl'
  ]);

  checkMethods(app.renderer.sky, 'SkyGridRenderer', [
    'prepare',
    'drawSky',
    'drawAtmosphere',
    'drawHorizon',
    'drawFloor',
    'drawGrid',
    'drawReflections'
  ]);

  checkMethods(app.renderer.hero, 'HeroRenderer', [
    'draw',
    'drawShadow',
    'drawReflection'
  ]);

  checkMethods(app.renderer.architecture, 'ArchitectureRenderer', [
    'drawBuilding',
    'drawObservatory',
    'drawRubble',
    'prepareBuilding'
  ]);

  checkMethods(app.renderer.scenery, 'SceneryRenderer', [
    'drawLayer',
    'drawPlatform',
    'drawLift',
    'drawDistantTransit',
    'drawForeground'
  ]);

  checkMethods(app.renderer.machines, 'MachineRenderer', [
    'drawEnemy',
    'drawMachineShadow',
    'drawMachineReflection'
  ]);

  checkMethods(app.renderer.colossus, 'ColossusRenderer', [
    'drawRearAssembly',
    'drawBody',
    'drawFrontOcclusion',
    'drawEnergySweep'
  ]);

  checkMethods(app.renderer.effects, 'EffectsRenderer', [
    'prepare',
    'drawGroundEffects',
    'drawBackEffects',
    'drawProjectiles',
    'drawDebris',
    'drawFrontEffects',
    'drawLightPass',
    'drawScreenAccents'
  ]);

  checkMethods(app.renderer.screens, 'ScreenRenderer', [
    'resize',
    'draw'
  ]);

  return true;
}

export class Application {
  constructor(canvas) {
    if (!canvas) throw new Error('The #game canvas is required');

    this.canvas = canvas;

    this.surface = new Surface(canvas);
    this.surface.resize();

    this.clock = new GameClock();
    this.frameStats = createFrameStats();

    this.input = new Input(window);

    // TrailerDirector.start owns the first newGame call. Do not build and
    // discard a complete district before creating the opening cover shot.
    this.game = createGame({
      seed: GAME.seed,
      mode: GAME.modes.DIRECTOR,
      initialize: false
    });

    this.camera = new Camera(this.surface.viewport);
    this.game.camera = this.camera;

    this.pilot = new ExpertPilot(
      hash32(GAME.seed ^ 0xd1ec70)
    );

    this.director = new TrailerDirector(
      this.game,
      this.pilot
    );

    this.renderer = new Renderer(this.surface);

    this.synth = new Synth({ seed: GAME.seed });
    this.music = new MusicDirector(this.synth);
    this.sound = new SoundEffects(this.synth);

    this.running = false;
    this.destroyed = false;
    this.hidden = document.hidden;

    this.raf = null;

    this._externalTick = 0;
    this._lastFrame = null;
    this._lastAudioTime = null;

    this._pauseMode = null;
    this._pauseStarted = null;
    this._hiddenAt = null;

    this._resizeSubscription = null;

    this._audioInitialized = false;
    this._audioUnavailable = false;
    this._unlockPromise = null;

    this._resizePending = false;
    this._rendering = false;
    this._stepCount = 0;

    this._directorAlpha = 1;
    this._lastDirectorFrame = null;

    this._gameplayKeys = new Set();
    this._controlEdge = false;
    this._lastControlTime = -Infinity;

    this._audioEvents = [];
    this._seeking = false;

    this._fatalError = null;

    this._boundFrame = this._frame.bind(this);
    this._boundVisibility = this._onVisibility.bind(this);
    this._boundResize = this._onResize.bind(this);
    this._boundGesture = this._unlockAudio.bind(this);
    this._boundBlur = this._onBlur.bind(this);
    this._boundPageHide = this._onPageHide.bind(this);
    this._boundPageShow = this._onPageShow.bind(this);

    this._boundKeyDown = this._onKeyDown.bind(this);
    this._boundKeyUp = this._onKeyUp.bind(this);

    this._boundStep = this._step.bind(this);
    this._boundEvent = this._handleEvent.bind(this);

    // Enter is a transport control, not a request to take over Vern.
    // Track only gameplay bindings when deciding whether to leave the demo.
    this._directorInput = {
      hasActivity: () =>
        this._controlEdge || this._gameplayKeys.size > 0,

      idleSeconds: now =>
        this._gameplayKeys.size > 0
          ? 0
          : Math.max(0, (now - this._lastControlTime) * 0.001)
    };
  }

  start() {
    if (this.running || this.destroyed) return this;

    this.input.attach();

    window.addEventListener('keydown', this._boundKeyDown, true);
    window.addEventListener('keyup', this._boundKeyUp, true);

    window.addEventListener(
      'pointerdown',
      this._boundGesture,
      { passive: true }
    );

    window.addEventListener(
      'touchend',
      this._boundGesture,
      { passive: true }
    );

    window.addEventListener(
      'resize',
      this._boundResize,
      { passive: true }
    );

    window.visualViewport?.addEventListener(
      'resize',
      this._boundResize,
      { passive: true }
    );

    window.addEventListener('blur', this._boundBlur);
    window.addEventListener('pagehide', this._boundPageHide);
    window.addEventListener('pageshow', this._boundPageShow);

    document.addEventListener(
      'visibilitychange',
      this._boundVisibility
    );

    this._resizeSubscription = this.surface.watchResize?.(
      viewport => {
        if (!viewport || this.destroyed) return;
        this._resizePending = true;
      }
    );

    const epoch = pageEpoch();

    this.director.start(epoch);

    this.camera.cutTo(
      this.director.getShot(0),
      this.game
    );

    this.renderer.initialize(this.game);

    const now = nowMs();

    this.clock.start(now);

    this.running = true;
    this._lastFrame = now;
    this._lastDirectorFrame = now;

    // The zero-tick opening marker has already emitted its event. Dispatch
    // it before rendering; otherwise the first canvas frame has no fire.
    this.game.flushEvents(this._boundEvent);

    this._synchronizeInitialTime(now);

    this._render(this._directorAlpha);

    // Construct the Web Audio graph after the first painting is submitted.
    this._initializeAudio();

    this._flushAudioEvents();
    this._updateAudio(now, 0);

    this._requestFrame();

    return this;
  }

  _requestFrame() {
    if (
      this.running &&
      !this.destroyed &&
      !this.hidden &&
      this.raf === null
    ) {
      this.raf = requestAnimationFrame(this._boundFrame);
    }
  }

  _synchronizeInitialTime(now) {
    const elapsed = directorTime(now, this.director.epoch);
    const phase = elapsed * HZ;

    const ticks = Math.floor(phase + 1e-8);

    if (ticks > MAX_DIRECTOR_STEPS) {
      this._seekDirector(elapsed, now);
      return;
    }

    for (let i = 0; i < ticks; i++) this._step();

    this._directorAlpha = clamp(phase - ticks, 0, 1);

    // A newly formed burst is allowed to occupy its first visible shell.
    if (ticks === 0) this._directorAlpha = 1;

    this.clock.reset(now, this._externalTick);
  }

  _initializeAudio() {
    if (this._audioInitialized) return true;
    if (this._audioUnavailable || this.destroyed) return false;

    try {
      if (!this.synth.initialize()) return false;

      if (!this.music.initialize() || !this.sound.initialize()) {
        return false;
      }

      this._audioInitialized = true;

      return true;
    } catch (error) {
      this._audioUnavailable = true;

      console.warn(
        'Cinder Meridian: Web Audio initialization failed.',
        error
      );

      return false;
    }
  }

  _unlockAudio() {
    if (
      this.destroyed ||
      this.hidden ||
      this.game.paused ||
      this._unlockPromise
    ) return;

    if (!this._initializeAudio() || this.synth.running) return;

    // resume() must be called directly from the user-gesture stack.
    this._unlockPromise = Promise.resolve(
      this.synth.unlock()
    ).then(unlocked => {
      if (
        !unlocked ||
        this.destroyed ||
        this.hidden ||
        this.game.paused
      ) return false;

      this.music.update(
        this.game,
        this.director,
        nowMs()
      );

      return true;
    }).catch(error => {
      console.warn('Cinder Meridian: audio remains suspended.', error);
      return false;
    }).finally(() => {
      this._unlockPromise = null;
    });
  }

  _onKeyDown(event) {
    if (
      this.destroyed ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    ) return;

    this._unlockAudio();

    const action = KEY_BINDINGS[event.code];

    if (
      !action ||
      action === 'pause' ||
      this.game.paused ||
      this.hidden
    ) return;

    if (!event.repeat && !this._gameplayKeys.has(event.code)) {
      this._controlEdge = true;
    }

    this._gameplayKeys.add(event.code);
    this._lastControlTime = nowMs();
  }

  _onKeyUp(event) {
    if (this._gameplayKeys.delete(event.code)) {
      this._lastControlTime = nowMs();
    }
  }

  _releaseControls(now = nowMs()) {
    this._gameplayKeys.clear();
    this._controlEdge = false;

    this._lastControlTime = now;

    this.input.releaseAll();
  }

  _handleEvent(event) {
    if (!event) return;

    const data = event.payload
      ? { ...event.payload, ...event }
      : event;

    const type = eventName(data);

    if (!this._seeking && !this.hidden && !this.game.paused) {
      if (this._audioEvents.length < 128) {
        this._audioEvents.push(event);
      }
    }

    if (type === 'DIRECTOR_CUT') {
      this.renderer._preparedScene = null;
      return;
    }

    if (
      type === 'CAMERA_SHAKE' ||
      type === 'CAMERA_IMPULSE'
    ) {
      this.camera.applyImpulse(data);
      return;
    }

    if (
      type === 'BOSS_EXPLOSION' ||
      type === 'TOWER_COLLAPSE' ||
      type === 'BOSS_COLLAPSE'
    ) {
      this.camera.applyImpulse({
        intensity: type === 'BOSS_EXPLOSION' ? 1.17 : 0.71,
        radius: finite(data.radius, 137),
        dx: 0.19,
        dy: -0.57
      });

      return;
    }

    if (
      type === 'EXPLOSION' ||
      type === 'DOME_BURST' ||
      type === 'DETONATION' ||
      type === 'GROUND_EXPLOSION'
    ) {
      const radius = finite(data.radius, 79);

      if (radius < 71) return;

      const distance = Number.isFinite(data.x)
        ? Math.abs(data.x - this.game.hero.x)
        : 0;

      const attenuation = 1 / (1 + distance / 391);

      this.camera.applyImpulse({
        intensity: this.game.mode === GAME.modes.TITLE
          ? 0.093
          : clamp(radius / 439, 0.13, 0.47) * attenuation,

        radius,

        dx: Number.isFinite(data.x)
          ? Math.sign(this.game.hero.x - data.x) * 0.19
          : 0,

        dy: -0.19
      });

      return;
    }

    if (type === 'HERO_HIT') {
      this.camera.applyImpulse({
        intensity: 0.29,
        dx: finite(data.direction?.x ?? data.direction) * 0.39,
        dy: -0.17
      });
    }
  }

  _flushAudioEvents() {
    if (
      !this._audioInitialized ||
      !this.synth.running ||
      this.hidden ||
      this.game.paused ||
      this._seeking
    ) {
      this._audioEvents.length = 0;
      return;
    }

    // Camera.sample constructs projection helpers. Share one sample among
    // all sounds generated in this presentation frame.
    const camera = this.camera.sample(1);

    for (const event of this._audioEvents) {
      this.sound.handleEvent(event, this.game, camera);
    }

    this._audioEvents.length = 0;
  }

  _step() {
    if (
      this.game.paused ||
      this.destroyed ||
      this.hidden
    ) return;

    const tick = this._externalTick++;
    const automated = this.director.active;

    let command;

    if (automated) {
      this.director.beforeStep(this.game, tick);

      command = this.director.getCommand(
        this.game,
        STEP
      );
    } else {
      command = this.input.sample(tick);
    }

    this.game.step(command, STEP);

    // Preserve destruction events generated on the final tick of a shot.
    // afterStep may immediately load a checkpoint and clear the event queue.
    this.game.flushEvents(this._boundEvent);

    if (automated) {
      this.director.afterStep(this.game, tick);
    }

    this.camera.update(
      this.game,
      this.director.getShot(0),
      STEP
    );

    if (automated && this.game.events.length > 0) {
      this.game.flushEvents(this._boundEvent);
    }

    this._stepCount++;
  }

  _togglePause(now) {
    const game = this.game;

    if (game.paused) {
      const previousMode = this._pauseMode ??
        game.previousMode ??
        (
          this.director.active
            ? GAME.modes.DIRECTOR
            : GAME.modes.PLAY
        );

      game.setMode(previousMode);

      if (
        this.director.active &&
        this._pauseStarted !== null
      ) {
        this.director.epoch += Math.max(0, now - this._pauseStarted);
      }

      this._pauseMode = null;
      this._pauseStarted = null;

      this.clock.resume(now);
      this.clock.reset(now, this._externalTick);

      this._releaseControls(now);

      this._lastFrame = now;
      this._lastDirectorFrame = now;

      if (this._audioInitialized && this.synth.available) {
        if (this.synth.running) {
          this.music.resume();
        } else {
          this._unlockAudio();
        }
      }

      return;
    }

    this._pauseMode = game.mode;
    this._pauseStarted = now;

    game.setMode(GAME.modes.PAUSE);

    this.clock.pause(now);
    this._releaseControls(now);

    this._audioEvents.length = 0;

    if (this._audioInitialized) {
      this.music.pause();
      this.sound.stopLoops();
      this.synth.releaseVoices('effects', 0.031);
    }
  }

  _updateAudio(now, dt) {
    if (
      !this._audioInitialized ||
      this.hidden ||
      this.destroyed
    ) return;

    this.music.update(this.game, this.director, now);

    this.sound.update(
      this.game,
      this.camera,
      clamp(dt, 0, 0.137)
    );

    this._lastAudioTime = now;
  }

  _takeControl(now) {
    const wasDirector = this.director.active;

    this.director.takeControl(this.game);

    this.clock.reset(now, this._externalTick);
    this._lastDirectorFrame = null;

    this._audioEvents.length = 0;

    if (this._audioInitialized) {
      this.sound.stopLoops();

      if (wasDirector) {
        this.synth.stopScheduled(this.synth.time, 'effects');
        this.synth.releaseVoices('effects', 0.037);
      }
    }

    this.camera.cutTo(
      this.director.getShot(0),
      this.game
    );

    this.game.flushEvents(this._boundEvent);

    // Apply the first command in this very presentation frame, including
    // a press/release pair that happened between two animation callbacks.
    this._step();
  }

  _updateDirector(now) {
    if (this.game.paused) return;

    const edge = this._controlEdge;

    if (this.director.active) {
      if (this._directorInput.hasActivity()) {
        this._takeControl(now);
      }
    } else if (
      (this.game.defeat || this.game.victory) &&
      edge
    ) {
      this._takeControl(now);
    } else {
      this.director.update(
        this.game,
        {
          now,
          currentTimeMs: now,
          paused: false
        },
        this._directorInput
      );

      if (this.director.active) {
        this._externalTick = this.director.totalTicks;
        this._directorAlpha = 1;
        this._lastDirectorFrame = now;

        this.clock.reset(now, this._externalTick);

        this._audioEvents.length = 0;

        if (this._audioInitialized) {
          this.sound.stopLoops();
          this.synth.stopScheduled(this.synth.time, 'effects');
        }

        this.camera.cutTo(
          this.director.getShot(0),
          this.game
        );

        this.game.flushEvents(this._boundEvent);
      }
    }

    this._controlEdge = false;
  }

  _seekDirector(seconds, now) {
    if (
      this._seeking ||
      !this.director.active ||
      this.game._stepping
    ) return;

    const originalEpoch = this.director.epoch;

    const targetTick = Math.floor(
      seconds * HZ + 1e-8
    ) % DIRECTOR_TICKS;

    const beforeTick = this.director.tick;

    this._seeking = true;
    this._audioEvents.length = 0;

    try {
      this.director.seek(targetTick / HZ, this.game);

      this._externalTick = this.director.totalTicks;

      this.clock.reset(now, this._externalTick);

      this._directorAlpha = clamp(
        seconds * HZ - targetTick,
        0,
        1
      );

      this._lastDirectorFrame = now;

      this.frameStats.skippedTicks +=
        (targetTick - beforeTick + DIRECTOR_TICKS) % DIRECTOR_TICKS;

      this.frameStats.discontinuities++;

      this.game.flushEvents();

      this.camera.cutTo(
        this.director.getShot(0),
        this.game
      );
    } finally {
      // seek() also supports the debugger, where rebasing the epoch is
      // useful. A visibility recovery must retain the original page epoch.
      this.director.epoch = originalEpoch;
      this._seeking = false;
    }

    if (
      this._audioInitialized &&
      this.music.playing &&
      this.synth.running &&
      !this.music.paused
    ) {
      this.sound.stopLoops();
      this.music.synchronize(this.director.seconds);
    }
  }

  _advanceDirector(now) {
    const seconds = directorTime(now, this.director.epoch);
    const phase = seconds * HZ;

    const targetTick = Math.floor(phase + 1e-8) % DIRECTOR_TICKS;

    const elapsed = this._lastDirectorFrame === null
      ? 0
      : Math.max(0, now - this._lastDirectorFrame);

    this._lastDirectorFrame = now;

    let delta = (
      targetTick -
      this.director.tick +
      DIRECTOR_TICKS
    ) % DIRECTOR_TICKS;

    // Browsers may supply a first rAF timestamp just before the synchronous
    // opening render. Never interpret that as a request to play 59.99 s.
    if (
      delta >= DIRECTOR_TICKS - 2 &&
      elapsed < 50
    ) {
      delta = 0;
    }

    if (
      delta > MAX_DIRECTOR_STEPS ||
      elapsed > (CLOCK.discontinuityMs ?? 350)
    ) {
      this._seekDirector(seconds, now);
      return;
    }

    for (let i = 0; i < delta; i++) {
      this._step();
    }

    this._directorAlpha = clamp(
      phase - Math.floor(phase + 1e-8),
      0,
      1
    );
  }

  _render(alpha) {
    if (this._rendering || this.destroyed || this.hidden) return;

    this._rendering = true;

    try {
      if (this._resizePending) this._applyResize();

      this.renderer.render(
        this.game,
        this.camera,
        this.director,
        alpha,
        this.frameStats
      );
    } finally {
      this._rendering = false;
    }
  }

  _frame(timestamp) {
    this.raf = null;

    if (
      !this.running ||
      this.destroyed ||
      this.hidden
    ) return;

    const now = Math.max(
      this._lastFrame ?? 0,
      finite(timestamp, nowMs())
    );

    const elapsed = this._lastFrame === null
      ? 0
      : Math.max(0, now - this._lastFrame);

    this._lastFrame = now;

    updateFrameStats(this.frameStats, now);

    try {
      this._stepCount = 0;

      const simulationStart = nowMs();

      if (this.input.consumePause()) {
        this._togglePause(now);
      }

      this._updateDirector(now);

      if (!this.game.paused) {
        if (this.director.active) {
          this._advanceDirector(now);
        } else {
          this.clock.advance(now, this._boundStep);
        }
      }

      this.frameStats.simulationMs = nowMs() - simulationStart;
      this.frameStats.simulationSteps += this._stepCount;

      this._flushAudioEvents();

      this._updateAudio(now, elapsed * 0.001);

      const alpha = this.game.paused
        ? 1
        : this.director.active
          ? this._directorAlpha
          : clamp(finite(this.clock.alpha, 1), 0, 1);

      this._render(alpha);
    } catch (error) {
      this._fatalError = error;
      this.running = false;

      if (this._audioInitialized) {
        this.music.stop();
        this.sound.stopLoops();
      }

      console.error(
        'Cinder Meridian stopped at an integration boundary.',
        {
          scene: this.director.sceneId,
          directorTick: this.director.tick,
          simulationTick: this.game.tick,
          zone: this.game.zoneId
        },
        error
      );

      throw error;
    }

    this._requestFrame();
  }

  _applyResize() {
    this._resizePending = false;

    this.surface.resize();

    const viewport = this.surface.viewport;
    const current = this.camera.viewport;

    const dpr = viewport.dpr ?? viewport.pixelRatio ?? 1;

    if (
      current.width !== viewport.width ||
      current.height !== viewport.height ||
      Math.abs((current.dpr ?? 1) - dpr) > 0.001
    ) {
      this.camera.resize(viewport);
    }

    this.renderer.resize(viewport);

    this._resizePending = false;
  }

  _onResize() {
    if (this.destroyed) return;

    this._resizePending = true;

    if (
      this.running &&
      !this.hidden &&
      !this._rendering
    ) {
      this._render(
        this.game.paused
          ? 1
          : this.director.active
            ? this._directorAlpha
            : clamp(finite(this.clock.alpha, 1), 0, 1)
      );
    }
  }

  _onBlur() {
    this._releaseControls();
  }

  _suspendPresentation(now) {
    if (this.hidden && this._hiddenAt !== null) return;

    this.hidden = true;
    this._hiddenAt = now;

    this._releaseControls(now);
    this._audioEvents.length = 0;

    if (this.raf !== null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }

    if (this._audioInitialized) {
      this.music.pause();

      this.sound.stopLoops();
      this.synth.stopScheduled(this.synth.time, 'effects');
      this.synth.releaseVoices('effects', 0.031);

      this.synth.suspend();
    }
  }

  _resumePresentation(now) {
    if (this.destroyed) return;

    const wasHidden = this.hidden;
    const hiddenAt = this._hiddenAt;

    this.hidden = false;
    this._hiddenAt = null;

    if (!wasHidden && hiddenAt === null) return;

    this._releaseControls(now);

    if (
      this.director.active &&
      !this.game.paused
    ) {
      const target = directorTime(now, this.director.epoch);

      this._seekDirector(target, now);
    }

    this.clock.reset(now, this._externalTick);

    if (this.game.paused) this.clock.pause(now);

    this._lastFrame = now;
    this._lastDirectorFrame = now;
    this.frameStats.lastNow = null;

    if (
      this._audioInitialized &&
      !this.game.paused
    ) {
      this.synth.resume().then(running => {
        if (
          !running ||
          this.destroyed ||
          this.hidden ||
          this.game.paused
        ) return;

        this.music.update(this.game, this.director, nowMs());
      });
    }

    this._resizePending = true;

    if (this.running) {
      this._render(1);
      this._requestFrame();
    }
  }

  _onVisibility() {
    if (this.destroyed) return;

    if (document.hidden) {
      this._suspendPresentation(nowMs());
    } else {
      this._resumePresentation(nowMs());
    }
  }

  _onPageHide(event) {
    if (event.persisted) {
      this._suspendPresentation(nowMs());
    } else {
      this.destroy();
    }
  }

  _onPageShow(event) {
    if (
      !event.persisted ||
      this.destroyed ||
      document.hidden
    ) return;

    this._resumePresentation(nowMs());
  }

  async validate(options = {}) {
    const module = await import('./tests/validation.js');

    checkIntegration(this);

    const paint = Boolean(options.paint);

    let testRenderer = null;
    let testSurface = null;

    const paintedScenes = new Map();
    const userTick = options.onTick;

    if (paint) {
      const viewport = options.viewport ?? {
        width: 1440,
        height: 1080,
        dpr: 1
      };

      const width = Math.max(1, Math.round(viewport.width));
      const height = Math.max(1, Math.round(viewport.height));
      const dpr = Math.max(0.1, viewport.dpr ?? 1);

      const canvas = document.createElement('canvas');

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      const context = canvas.getContext('2d', { alpha: false });

      if (!context) {
        throw new Error('Cannot allocate the validation canvas');
      }

      testSurface = {
        canvas,
        context,

        viewport: {
          ...viewport,

          width,
          height,
          dpr,

          cssWidth: width,
          cssHeight: height,

          pixelWidth: canvas.width,
          pixelHeight: canvas.height,

          aspect: width / height,
          portrait: height > width
        },

        beginFrame() {
          context.setTransform(
            canvas.width / width,
            0,
            0,
            canvas.height / height,
            0,
            0
          );

          context.globalAlpha = 1;
          context.globalCompositeOperation = 'source-over';
          context.lineJoin = 'round';
          context.lineCap = 'round';

          context.clearRect(0, 0, width, height);
        },

        endFrame() {
          context.setTransform(1, 0, 0, 1, 0, 0);
        }
      };

      testRenderer = new Renderer(testSurface);
    }

    try {
      const report = module.runValidation({
        renderer: this.renderer,
        frameStats: this.frameStats,

        ...options,

        onTick: data => {
          if (testRenderer) {
            const { director, game, camera } = data;

            const scene = director.scene;

            const sampleAt = Math.min(
              0.73,
              scene.duration * 0.43
            );

            if (
              director.localTime >= sampleAt &&
              !paintedScenes.has(scene.id)
            ) {
              const frame = testRenderer.render(
                game,
                camera,
                director,
                0.5
              );

              if (
                !frame ||
                !frame.hero ||
                !Number.isFinite(frame.heroPosition?.x) ||
                !Number.isFinite(frame.heroPosition?.y) ||
                !(frame.scale > 0)
              ) {
                throw new Error(
                  `Invalid painted frame in ${scene.id}`
                );
              }

              const hero = frame.worldToScreen(frame.heroPosition);

              if (
                hero.x < 0 ||
                hero.x > frame.width ||
                hero.y < 0 ||
                hero.y > frame.height
              ) {
                throw new Error(
                  `Rendered hero is outside ${scene.id}`
                );
              }

              paintedScenes.set(scene.id, {
                id: scene.id,
                tick: director.tick,
                width: frame.width,
                height: frame.height,
                enemies: frame.enemies.length,
                buildings: frame.buildings.length,
                scenery: frame.scenery.length,
                particles: testRenderer.stats.visibleParticles,
                renderMs: testRenderer.stats.renderMs
              });
            }
          }

          userTick?.(data);
        }
      });

      report.integration = {
        passed: true,
        moduleGraphLoaded: true,
        firstFrameDrawn: this.renderer.stats.frames > 0,
        paintedScenes: Array.from(paintedScenes.values())
      };

      if (paint && options.simulation !== false) {
        const timeline = await import('./director/timeline.js');

        const missing = timeline.SCENES
          .filter(scene => !paintedScenes.has(scene.id))
          .map(scene => scene.id);

        report.integration.missingScenes = missing;

        if (missing.length) {
          report.integration.passed = false;
          report.passed = false;
        }
      }

      return report;
    } finally {
      testRenderer?.destroy();

      if (testSurface) {
        testSurface.canvas.width = 1;
        testSurface.canvas.height = 1;
      }

      // Expensive opt-in tests must not be mistaken for ordinary gameplay
      // frame delivery by the real-time quality controller.
      this.frameStats.lastNow = null;
    }
  }

  destroy() {
    if (this.destroyed) return;

    this.destroyed = true;
    this.running = false;

    if (this.raf !== null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }

    window.removeEventListener('keydown', this._boundKeyDown, true);
    window.removeEventListener('keyup', this._boundKeyUp, true);

    window.removeEventListener('pointerdown', this._boundGesture);
    window.removeEventListener('touchend', this._boundGesture);
    window.removeEventListener('resize', this._boundResize);

    window.visualViewport?.removeEventListener(
      'resize',
      this._boundResize
    );

    window.removeEventListener('blur', this._boundBlur);
    window.removeEventListener('pagehide', this._boundPageHide);
    window.removeEventListener('pageshow', this._boundPageShow);

    document.removeEventListener(
      'visibilitychange',
      this._boundVisibility
    );

    if (typeof this._resizeSubscription === 'function') {
      this._resizeSubscription();
    }

    this._gameplayKeys.clear();
    this._audioEvents.length = 0;

    this.input.destroy();

    this.music.stop();
    this.sound.reset();
    this.synth.destroy();

    this.renderer.destroy();
    this.surface.destroy();
  }
}

export function startApplication(
  canvas = document.getElementById('game')
) {
  const application = new Application(canvas);

  application.start();

  return application;
}

const application = startApplication();

const parameters = new URLSearchParams(window.location.search);

if (parameters.has('validate')) {
  Object.defineProperty(window, 'cinderValidation', {
    configurable: true,

    value: options => application.validate(options)
  });

  Object.defineProperty(window, 'cinderApplication', {
    configurable: true,
    value: application
  });

  if (parameters.get('validate') === 'run') {
    const run = () => {
      application.validate({
        paint: true,
        log: true
      }).then(report => {
        console.info('Cinder Meridian integration report:', report);
      }).catch(error => {
        console.error('Cinder Meridian validation failed:', error);
      });
    };

    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(run, { timeout: 2000 });
    } else {
      setTimeout(run, 250);
    }
  }
}

export default application;