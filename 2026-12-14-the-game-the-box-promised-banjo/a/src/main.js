import * as THREE from 'three';

import { GAME } from './data/game.js';
import { LOOP_SECONDS } from './data/cues.js';
import { clamp, saturate } from './core/math.js';
import { createClock } from './core/time.js';
import { createInput, makeCommand } from './core/input.js';

import { createPipeline } from './render/pipeline.js';
import { createTextureStudio } from './render/textiles.js';
import { createMaterials } from './render/materials.js';
import { createView } from './render/view.js';
import { createMineralFinish } from './render/minerals.js';
import { createOpticalFinish } from './render/optics.js';

import { createGame, makeRenderSnapshot } from './sim/game.js';
import { EVENT } from './sim/entities.js';

import { createCameraRig } from './director/camera.js';
import { createDirector } from './director/director.js';
import { createStaging } from './director/staging.js';
import { createScreenplay } from './director/screenplay.js';
import { createPhotography } from './director/photography.js';

import { createTransit } from './fx/transit.js';
import { createActionPhotography } from './fx/action.js';
import { createResonance } from './fx/resonance.js';
import { createDeedholderArmor } from './fleet/armor.js';

import { createSynth } from './audio/synth.js';
import { createScore } from './audio/score.js';
import { createHUD } from './ui/hud.js';

function levelOf(value) {
  const v = typeof value === 'object'
    ? value?.level ?? value?.detail ?? 2 : value;

  if (typeof v === 'string') {
    if (/low|mobile/i.test(v)) return 0;
    if (/medium|balanced/i.test(v)) return 1;
  }

  return Number.isFinite(Number(v))
    ? clamp(Math.round(Number(v)), 0, 2) : 2;
}

function viewportSize(out) {
  out.width = Math.max(1, Math.round(
    document.documentElement.clientWidth || window.innerWidth
  ));

  out.height = Math.max(1, Math.round(
    document.documentElement.clientHeight || window.innerHeight
  ));

  out.dpr = clamp(window.devicePixelRatio || 1, 0.75, 3);
  out.aspect = out.width / out.height;
  out.portrait = out.aspect < 1;
  return out;
}

function nextPaint() {
  return document.hidden
    ? Promise.resolve()
    : new Promise(resolve => requestAnimationFrame(resolve));
}

function createPreparationQueue(view, pipeline, finishAssets, onError) {
  const scheduled = new WeakSet();
  const queue = [];

  let handle = null;
  let idle = false;
  let disposed = false;
  let suspended = false;
  let compiling = false;
  let nextJob = performance.now() + 80;
  let warmed = 0;

  function enqueue(root) {
    if (!root?.isObject3D || scheduled.has(root)) return;
    scheduled.add(root);
    queue.push(root);
  }

  function collect() {
    finishAssets();

    enqueue(view.effects?.root);
    enqueue(view.particles?.root);
    enqueue(view.route?.root);

    if (view.tugMount.children.length) enqueue(view.tugMount);
    if (view.boss) enqueue(view.bossMount);

    const prototypes = view.fleet?.prototypes;

    if (prototypes) {
      const list = prototypes instanceof Map
        ? prototypes.values() : Object.values(prototypes);

      for (const item of list) {
        enqueue(item?.root ?? item?.object ?? item?.model ?? item);
      }
    }
  }

  function compile() {
    if (compiling || !queue.length) return;

    const root = queue.shift();

    if (!pipeline.renderer.compileAsync) return;

    compiling = true;

    try {
      Promise.resolve(pipeline.renderer.compileAsync(
        root, pipeline.camera, pipeline.scene
      )).then(() => {
        warmed++;
      }).catch(error => {
        if (!disposed) console.warn('Shader preparation:', error);
      }).finally(() => {
        compiling = false;
      });
    } catch (error) {
      compiling = false;
      if (!disposed) console.warn('Shader preparation:', error);
    }
  }

  function work(deadline) {
    handle = null;
    if (disposed || suspended || document.hidden) return;

    try {
      if (!view.prepared) {
        view.prepareStages(1);
        collect();
        nextJob = performance.now() + 42;
      } else if (queue.length && !compiling) {
        if (!deadline || deadline.didTimeout ||
          deadline.timeRemaining() > 3) {
          compile();
        }
        nextJob = performance.now() + 35;
      }
    } catch (error) {
      onError(error);
    }
  }

  function update(now, presentation) {
    if (disposed || suspended || handle != null ||
      presentation.paused || document.hidden || now < nextJob) return;

    if (view.prepared && (!queue.length || compiling)) return;

    idle = typeof window.requestIdleCallback === 'function';

    handle = idle
      ? window.requestIdleCallback(work, {
          timeout: view.prepared ? 260 : 120
        })
      : window.setTimeout(() => work(null), 12);
  }

  function cancel() {
    if (handle == null) return;

    if (idle && window.cancelIdleCallback) {
      window.cancelIdleCallback(handle);
    } else {
      clearTimeout(handle);
    }

    handle = null;
  }

  return {
    enqueue,
    update,

    setSuspended(value) {
      suspended = Boolean(value);
      if (suspended) cancel();
      else nextJob = performance.now() + 40;
    },

    dispose() {
      disposed = true;
      cancel();
      queue.length = 0;
    },

    getMetrics() {
      return {
        prepared: view.prepared,
        preparationIndex: view.preparationIndex,
        preparationCount: view.preparationCount,
        pendingShaders: queue.length,
        warmed,
        compiling
      };
    }
  };
}

export async function boot({
  canvas = document.getElementById('game'),
  hudCanvas = document.getElementById('hud'),
  status = document.getElementById('status'),
  opening = window.__nineMoreMinutesOpening,
  hud: suppliedHUD = null,
  stopPreview = () => {}
} = {}) {
  if (!canvas || !hudCanvas) {
    throw new Error('The game and HUD canvases are required.');
  }

  if (!opening?.gl) {
    throw new Error('The WebGL 2 opening context is unavailable.');
  }

  const viewport = viewportSize({});
  const snapshot = makeRenderSnapshot();
  const command = makeCommand();
  const pickingEvents = [];
  const events = [];
  const cleanups = [];

  const frame = {
    index: 0,
    frame: 0,
    viewport,
    snapshot,
    pickingEvents,
    musicEvents: pickingEvents,
    fixedStep: GAME.fixedStep,
    frameCost: 1000 / 60,
    presentationTime: 0,
    directorTime: 0,
    simulationTime: 0,
    presentationDelta: 0,
    simulationDelta: 0,
    frameDelta: 0,
    time: 0,
    dt: 0,
    delta: 0,
    reset: true,
    paused: false,
    quality: 2,
    detail: 2
  };

  let pipeline;
  let materials;
  let textures;
  let view;
  let transit;
  let actions;
  let minerals;
  let optics;
  let armor;
  let resonance;
  let cameraRig;
  let photography;
  let preparation;
  let director;
  let staging;
  let screenplay;
  let clock;
  let game;
  let synth;
  let score;
  let input;
  let hud = suppliedHUD;

  let disposed = false;
  let stopped = false;
  let initialized = false;
  let contextLost = false;
  let hidden = document.hidden;
  let frameId = 0;

  let lastEpoch = -1;
  let lastSimulationTime = 0;
  let lastQuality = -1;
  let lastAudioState = null;
  let audioUnlockPromise = null;
  let previousPause = false;
  let lastDprCheck = 0;
  let lastFrameAt = 0;
  let renderedFrames = 0;
  let dirtyResize = true;
  let displayedMode = '';
  let displayedPhase = '';
  let previousAlpha = 1;

  function listen(target, name, callback, options) {
    if (!target?.addEventListener) return;
    target.addEventListener(name, callback, options);
    cleanups.push(() => target.removeEventListener(name, callback, options));
  }

  function setStatus(text) {
    if (status) status.textContent = text;
  }

  function updateAudioAvailability() {
    const available = Boolean(synth?.available && !synth?.paused);

    if (lastAudioState === available) return;

    lastAudioState = available;
    director?.setAudioAvailable(available);
    hud?.setAudioAvailable(available);
  }

  function unlockAudio() {
    if (disposed || stopped || !synth ||
      (synth.available && !synth.paused) ||
      previousPause || audioUnlockPromise) {
      return audioUnlockPromise;
    }

    try {
      audioUnlockPromise = Promise.resolve(
        synth.available ? synth.resume() : synth.unlock()
      ).catch(() => false).finally(() => {
        audioUnlockPromise = null;
        updateAudioAvailability();
      });
    } catch {
      audioUnlockPromise = null;
      updateAudioAvailability();
    }

    return audioUnlockPromise;
  }

  function resize() {
    if (disposed || stopped) return;

    viewportSize(viewport);

    const { width, height, dpr } = viewport;

    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    hud?.resize(width, height, dpr);

    if (!contextLost) {
      if (optics) optics.resize(viewport);
      else pipeline?.resize(width, height, dpr);
    }

    cameraRig?.resize(viewport);
    director?.resize(viewport);
    view?.resize(viewport);
    photography?.reset();

    Object.assign(frame, {
      width,
      height,
      dpr,
      aspect: viewport.aspect,
      resized: true
    });

    dirtyResize = true;

    if (initialized && !hidden && !contextLost && !frameId) {
      frameId = requestAnimationFrame(animate);
    }
  }

  function suspendRendering() {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;

    preparation?.setSuspended(true);
    input?.clear();
    synth?.pause();
    screenplay?.resync();
  }

  function resumeRendering() {
    if (disposed || stopped || contextLost || hidden || !initialized) return;

    const now = performance.now();

    lastFrameAt = now;
    clock.resync(now);
    screenplay.resync(now);

    preparation.setSuspended(Boolean(director.paused));

    if (!director.paused) synth.resume();

    cameraRig.cutTo(director.getShot());

    if (!frameId) frameId = requestAnimationFrame(animate);
  }

  function reportFailure(error) {
    if (disposed || stopped) return;

    stopped = true;

    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;

    preparation?.setSuspended(true);
    synth?.pause();

    console.error('Nine More Minutes:', error);

    const message = 'The performance could not continue. ' +
      (error?.message ?? String(error));

    setStatus(message);
    opening.failure?.(message);
  }

  function finishAssets() {
    minerals?.prepare(view.route);
    actions?.prepare(view);

    if (view.boss && !armor) {
      armor = createDeedholderArmor(view.bossMount, materials);
    }
  }

  function dispatchEvent(event) {
    director.onGameEvent(event);

    if (event.type === EVENT.RESET) {
      cameraRig.reset();
      photography.reset();
      transit.reset();
      actions.reset();
      armor?.reset();
      resonance.reset();
    }

    view.handleEvent(event, snapshot);
    actions.handleEvent(event, frame);
    resonance.handleEvent(event);
    armor?.handleEvent(event);
    hud.notify(event);

    if (event.type !== EVENT.RESET) score.handleEvent(event, game.state);

    switch (event.type) {
      case EVENT.HOOK_ATTACH:
        cameraRig.addTrauma(0.16, { x: -1, y: 0.31, z: 0.13 });
        break;

      case EVENT.BOOST:
        cameraRig.addTrauma(0.21, { x: -1, y: -0.19, z: 0.17 });
        break;

      case EVENT.HERO_HIT:
        cameraRig.addTrauma(0.25, { x: -0.71, y: 0.47, z: 0.11 });
        break;

      case EVENT.FETCH_HIT:
        cameraRig.addTrauma(0.11, { x: 0.4, y: 0.32, z: 0.1 });
        break;

      case EVENT.SPECIAL_PULSE:
        cameraRig.addTrauma(event.pulse ? 0.11 : 0.23, {
          x: -1, y: 0.15, z: 0.17
        });
        break;

      case EVENT.BOSS_PART_DESTROYED:
        cameraRig.addTrauma(0.19, { x: -1, y: 0.27, z: 0.13 });
        break;

      case EVENT.BOSS_DESTROYED:
        cameraRig.addTrauma(0.37, { x: -1, y: 0.23, z: 0.19 });
        break;

      case EVENT.MODE:
        setStatus(event.mode === 'player'
          ? 'Manual flight. Space fires. X plays the Long Rest. Enter pauses.'
          : 'Automatic performance. Press a gameplay key to take control.');
        break;

      case EVENT.VICTORY:
        setStatus(`Sunset restored. Score ${event.score}. Space to play again.`);
        break;

      case EVENT.DEFEAT:
        if (snapshot.mode === 'player') {
          setStatus(`End of the line. Score ${event.score}. Space to play again.`);
        }
        break;
    }
  }

  function advanceSimulation(presentation) {
    let pending = 0;
    while (clock.consumeStep()) pending++;

    if (presentation.paused) {
      return { steps: 0, alpha: previousAlpha };
    }

    if (presentation.mode === 'director') {
      const result = screenplay.advance(
        presentation, game, director, staging, command
      );

      previousAlpha = result.alpha;
      return result;
    }

    screenplay.leave();

    const dt = clock.fixedStep ?? GAME.fixedStep;
    const scale = Math.max(0.025, presentation.timeScale ?? 1);
    const alpha = saturate(clock.alpha ?? 1);

    for (let i = 0; i < pending; i++) {
      const t = Math.max(
        0,
        presentation.presentationTime -
          (pending - 1 - i + alpha) * dt / scale
      );

      director.getCommand(game.state, dt, command);

      game.step(command, dt, {
        mode: 'player',
        presentationTime: t,
        timeScale: scale,
        paused: false
      });
    }

    previousAlpha = alpha;

    return { steps: pending, alpha };
  }

  function buildFrame(now, presentation, steps, alpha) {
    const paused = Boolean(presentation.paused);
    const epochChanged = snapshot.epoch !== lastEpoch;

    const simulationTime = Number.isFinite(snapshot.simulationTime)
      ? snapshot.simulationTime : game.state.time;

    const simulationDelta = paused || epochChanged
      ? 0 : clamp(simulationTime - lastSimulationTime, 0, 0.25);

    const presentationDelta = paused ? 0 : clamp(
      presentation.presentationDelta ?? clock.frameDelta ?? 0,
      0, 0.5
    );

    lastSimulationTime = simulationTime;
    lastEpoch = snapshot.epoch;

    const quality = levelOf(pipeline.quality);

    frame.index++;

    Object.assign(frame, {
      frame: frame.index,
      now,
      time: simulationTime,
      simulationTime,
      presentationTime: presentation.presentationTime,
      directorTime: presentation.directorTime,
      absoluteTime: presentation.absoluteTime ?? presentation.presentationTime,

      dt: simulationDelta,
      delta: simulationDelta,
      simulationDelta,
      presentationDelta,
      frameDelta: Math.min(GAME.maxFrameDelta, presentationDelta),

      timeScale: presentation.timeScale ?? 1,
      slowMotion: presentation.slowMotion ?? false,
      frameCost: clock.frameCost ?? 1000 / 60,

      steps,
      alpha,
      paused,
      wrapped: Boolean(presentation.wrapped),
      reset: epochChanged || Boolean(presentation.reset),
      epochChanged,
      resized: dirtyResize,

      mode: snapshot.mode,
      phase: snapshot.phase,
      stage: snapshot.stage,
      stageId: snapshot.stage,
      stageProgress: snapshot.stageProgress,
      stageTime: snapshot.stageElapsed,
      stageElapsed: snapshot.stageElapsed,

      flight: snapshot.flight,
      speed: snapshot.speed,
      speedNormalized: snapshot.speedNormalized,
      distance: snapshot.distance,
      travelDistance: snapshot.travelDistance,

      presentation,
      snapshot,
      environment: snapshot.environment,
      palette: snapshot.environment?.palette ?? snapshot.stageData?.palette,

      hero: snapshot.hero,
      dog: snapshot.dog,
      boss: snapshot.boss,
      special: snapshot.special,

      shot: presentation.shot,
      cue: presentation.cue,
      portrait: presentation.portrait,
      combat: snapshot.combat,
      wind: presentation.wind,
      boost: presentation.boost,
      crossing: presentation.crossing,
      shake: presentation.shake ?? 0,
      flash: presentation.flash ?? 0,

      width: viewport.width,
      height: viewport.height,
      dpr: viewport.dpr,
      aspect: viewport.aspect,
      quality,
      detail: quality,

      camera: pipeline.camera,
      scene: pipeline.scene,
      renderer: pipeline.renderer,

      effectState: null,
      impactLight: null,
      flashColor: null,
      musicEvents: pickingEvents,
      pickingEvents
    });
  }

  function synchronizeAudio(presentation) {
    events.length = 0;
    game.drainEvents(event => events.push(event));

    // An epoch boundary invalidates effects and sounds from the old run.
    let first = 0;

    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === EVENT.RESET) {
        first = i;

        synth.stopAll();
        score.setMode(snapshot.mode);
        score.reset(presentation.presentationTime);
        break;
      }
    }

    if (displayedMode !== snapshot.mode) score.setMode(snapshot.mode);

    score.sync(frame, presentation);

    for (let i = first; i < events.length; i++) {
      dispatchEvent(events[i]);
    }

    events.length = 0;
    pickingEvents.length = 0;

    if (!frame.paused) {
      score.schedule(frame);
      score.getPickingEvents(presentation.presentationTime, pickingEvents);
    }

    frame.beat = score.getBeat();
    frame.musicSection = presentation.musicSection;
  }

  function renderScene(presentation) {
    finishAssets();

    optics.updateResolution(frame);

    const anchors = view.updateTransforms(frame, snapshot, presentation);

    frame.anchors = anchors;
    frame.flightFrame = view.getFlightFrame();
    frame.heroPosition = anchors.heroCenter;
    frame.heroFocus = anchors.heroCenter;
    frame.lampPosition = anchors.lantern;
    frame.lanternPosition = anchors.lantern;

    actions.poseDog(view, snapshot, anchors);
    armor?.update(frame, snapshot);

    const impulse = view.getCameraImpulse();

    if (!frame.paused && impulse.amount > 0.0001) {
      cameraRig.addTrauma(
        Math.min(0.2, impulse.amount),
        impulse.direction
      );
    }

    photography.restore();

    const original = cameraRig.update(
      frame, snapshot, anchors,
      presentation.shot ?? director.getShot()
    );

    const cameraState = photography.update(
      frame, snapshot, anchors, original
    );

    frame.cameraState = cameraState;
    frame.cameraPosition = cameraState.position;
    frame.cameraTarget = cameraState.target;

    frame.flash = Math.min(
      0.43,
      Math.max(
        presentation.flash ?? 0,
        impulse.flash ?? 0,
        cameraState.flash ?? 0
      )
    );

    frame.shake = Math.max(
      presentation.shake ?? 0,
      cameraState.shake ?? 0
    );

    cameraState.flash = frame.flash;

    const environment = view.updateEnvironment(frame, cameraState);

    if (environment) {
      frame.environment = environment.environment;
      frame.palette = environment.palette;
      frame.effectState = environment.effects;

      // The complete environment includes fog and exposure, not just colors.
      pipeline.setEnvironment({
        ...environment.environment,
        palette: environment.palette,
        exposure: environment.frame?.exposure ??
          snapshot.stageData?.exposure ?? 1.05,
        fogDensity: environment.environment?.fogDensity ??
          snapshot.stageData?.fogDensity ?? 0.0065
      });

      frame.exposure = 1;
    }

    optics.composeScenery(view.route, frame, anchors);

    transit.update(frame, snapshot, cameraState);
    actions.update(frame, snapshot, anchors, cameraState, view);
    resonance.update(frame, snapshot, anchors, cameraState);

    frame.lampIntensity = photography.closeup ? 0.32
      : snapshot.portrait ? 0.43 : 0.49;

    pipeline.update(frame, cameraState);
    optics.finish(frame, photography);

    pipeline.render(frame);

    const quality = levelOf(pipeline.quality);

    if (quality !== lastQuality) {
      lastQuality = quality;
      view.setQuality(quality);
      transit.setQuality(quality);
      actions.setQuality(quality);
    }

    updateAudioAvailability();

    hud.update(frame, snapshot, presentation, cameraState);
    hud.draw();

    dirtyResize = false;
    renderedFrames++;
  }

  function renderFrame(now) {
    clock.beginFrame(now);

    const source = director.update(clock, input, game);
    const presentation = screenplay.present(source, game.state, now);

    if (previousPause !== presentation.paused) {
      previousPause = presentation.paused;

      if (previousPause) {
        score.pause();
        preparation.setSuspended(true);
        setStatus('Paused. Press Enter to resume.');
      } else {
        score.resume();
        preparation.setSuspended(false);
        setStatus(presentation.mode === 'director'
          ? 'Automatic performance resumed.'
          : 'Manual flight resumed.');
      }
    }

    const { steps, alpha } = advanceSimulation(presentation);

    game.snapshot(alpha, snapshot);
    screenplay.synchronize(presentation, snapshot);

    buildFrame(now, presentation, steps, alpha);
    synchronizeAudio(presentation);
    renderScene(presentation);

    if (renderedFrames === 1) {
      delete window.__nineMoreMinutesOpening;
    }

    if (displayedMode !== snapshot.mode ||
      displayedPhase !== snapshot.phase) {
      displayedMode = snapshot.mode;
      displayedPhase = snapshot.phase;

      if (snapshot.mode === 'player' && snapshot.phase === 'stage') {
        setStatus(
          `${snapshot.stageName}. ` +
          `Porch health ${snapshot.hero.hp} of ${snapshot.hero.maxHp}.`
        );
      }
    }

    preparation.update(now, presentation);
    lastFrameAt = now;
  }

  function animate(now) {
    frameId = 0;

    if (disposed || stopped || hidden || contextLost) return;

    try {
      if (now - lastDprCheck > 350) {
        lastDprCheck = now;

        const dpr = clamp(window.devicePixelRatio || 1, 0.75, 3);

        if (Math.abs(dpr - viewport.dpr) > 0.001) resize();
      }

      renderFrame(now);
    } catch (error) {
      reportFailure(error);
      return;
    }

    if (!frameId && !stopped && !hidden && !contextLost) {
      frameId = requestAnimationFrame(animate);
    }
  }

  function dispose() {
    if (disposed) return;

    disposed = true;
    stopped = true;

    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;

    stopPreview();
    preparation?.dispose();

    while (cleanups.length) cleanups.pop()();

    input?.dispose();
    score?.dispose();
    synth?.dispose();

    photography?.dispose();
    armor?.dispose();
    resonance?.dispose();
    optics?.dispose();
    actions?.dispose();
    minerals?.dispose();
    transit?.dispose();
    view?.dispose();

    cameraRig?.dispose?.();
    game?.dispose();
    clock?.dispose?.();

    materials?.dispose();
    textures?.dispose();
    pipeline?.dispose();
    hud?.dispose();

    opening.stop?.();

    events.length = 0;
    pickingEvents.length = 0;

    delete window.__nineMoreMinutes;
    delete window.__nineMoreMinutesOpening;
  }

  try {
    if (!hud) {
      hud = createHUD(hudCanvas, {
        width: viewport.width,
        height: viewport.height,
        dpr: viewport.dpr,
        maxDpr: 2
      });
    }

    hud.update(
      { presentationTime: 0, directorTime: 0, paused: false },
      { mode: 'director', phase: 'title' },
      {
        mode: 'director',
        phase: 'title',
        title: true,
        portrait: true,
        directorTime: 0,
        presentationTime: 0
      },
      {}
    );

    hud.draw();

    synth = createSynth({
      seed: GAME.directorSeed,
      volume: 0.79,
      eager: true
    });

    score = createScore(synth, {
      seed: GAME.directorSeed,
      mode: 'director',
      lookahead: 0.117
    });

    input = createInput(window, unlockAudio);

    listen(window, 'pointerdown', unlockAudio, { passive: true });
    listen(window, 'keydown', unlockAudio, { passive: true });

    game = createGame({
      mode: 'director',
      seed: GAME.directorSeed,
      playerSeed: GAME.seed,
      reserveWaves: false
    });

    clock = createClock({
      fixedStep: GAME.fixedStep,
      maxSubSteps: GAME.maxSubSteps,
      maxFrameDelta: GAME.maxFrameDelta,
      maxPresentationDelta: 0.5,
      loopSeconds: LOOP_SECONDS
    });

    director = createDirector({
      seed: GAME.directorSeed,
      idleSeconds: GAME.idleSeconds,
      viewport
    });

    staging = createStaging();
    screenplay = createScreenplay();

    await nextPaint();

    if (disposed) return null;

    opening.stop();

    pipeline = createPipeline(canvas, {
      context: opening.gl,
      viewport,
      width: viewport.width,
      height: viewport.height,
      dpr: viewport.dpr,
      pixelRatio: viewport.dpr,
      antialias: false,
      powerPreference: 'high-performance'
    });

    if (!pipeline?.renderer?.isWebGLRenderer ||
      !pipeline.scene?.isScene ||
      !pipeline.camera?.isPerspectiveCamera) {
      throw new Error('Unable to initialize the cinematic renderer.');
    }

    pipeline.renderer.resetState();

    optics = createOpticalFinish(pipeline);
    optics.resize(viewport);

    lastQuality = levelOf(pipeline.quality);

    textures = createTextureStudio(GAME.directorSeed);

    materials = createMaterials(
      pipeline.renderer, textures, pipeline.quality
    );

    cameraRig = createCameraRig(pipeline.camera, {
      viewport,
      near: 0.035,
      far: 2200
    });

    photography = createPhotography(pipeline.camera);

    view = createView(pipeline, materials, {
      seed: GAME.directorSeed,
      quality: pipeline.quality,
      viewport,
      effectLights: lastQuality === 0 ? 1 : 2,
      particleCapacity: lastQuality === 0 ? 4096 : 7168,
      smokeCapacity: lastQuality === 0 ? 512 : 896,
      debrisCapacity: lastQuality === 0 ? 192 : 384
    });

    view.initializeOpening();

    minerals = createMineralFinish(view.sky?.noise, lastQuality);

    actions = createActionPhotography(pipeline.scene, {
      quality: lastQuality,
      seed: GAME.directorSeed
    });

    transit = createTransit(pipeline.scene, view, {
      detail: lastQuality
    });

    resonance = createResonance(pipeline.scene);

    preparation = createPreparationQueue(
      view, pipeline, finishAssets, reportFailure
    );

    preparation.enqueue(transit.root);
    preparation.enqueue(actions.root);
    preparation.enqueue(resonance.root);

    resize();

    listen(window, 'resize', resize, { passive: true });
    listen(window, 'orientationchange', resize, { passive: true });
    listen(window.visualViewport, 'resize', resize, { passive: true });

    listen(document, 'visibilitychange', () => {
      hidden = document.hidden;

      if (hidden) suspendRendering();
      else {
        resize();
        resumeRendering();
      }
    });

    listen(canvas, 'webglcontextlost', event => {
      event.preventDefault();
      contextLost = true;
      suspendRendering();
      setStatus('Graphics interrupted. Restoring the flight.');
    });

    listen(canvas, 'webglcontextrestored', () => {
      if (disposed || stopped) return;

      contextLost = false;
      pipeline.renderer.resetState();
      cameraRig.reset();
      photography.reset();
      optics.restoreContext();

      resize();
      resumeRendering();

      setStatus('Graphics restored. Space to fire. Enter to pause.');
    });

    listen(window, 'pagehide', event => {
      if (!event.persisted) dispose();
      else {
        hidden = true;
        suspendRendering();
      }
    });

    listen(window, 'pageshow', event => {
      if (!event.persisted || disposed || stopped) return;

      hidden = document.hidden;
      resize();

      if (!hidden) resumeRendering();
    });

    if (synth.context) {
      listen(synth.context, 'statechange', updateAudioAvailability);
    }

    director.reset(0);
    score.start(0);
    clock.reset(0);

    const now = performance.now();

    clock.resync(now);
    screenplay.reset(now);
    game.snapshot(1, snapshot);

    stopPreview();
    updateAudioAvailability();

    initialized = true;
    hidden = document.hidden;

    const api = Object.freeze({
      title: GAME.title,
      version: '1.3.0',
      game,
      director,
      cameraRig,
      pipeline,
      view,
      score,
      synth,
      hud,
      transit,
      staging,
      screenplay,
      photography,
      optics,
      resonance,

      getStatus() {
        return game.getStatus();
      },

      getMetrics() {
        return {
          game: game.getMetrics(),
          rendering: pipeline.getMetrics?.(),
          presentation: view.getMetrics(),
          preparation: preparation.getMetrics(),
          staging: staging.getMetrics(),
          audio: synth.getMetrics(),
          score: score.getMetrics(),
          screenplay: screenplay.getMetrics(),
          optics: optics.getMetrics(),

          frameCost: clock.frameCost,
          renderedFrames,
          lastFrameAt,
          mode: director.getMode(),
          time: frame.directorTime,
          quality: lastQuality,
          viewport: { ...viewport },
          contextLost,
          hidden,
          paused: director.paused
        };
      },

      dispose
    });

    window.__nineMoreMinutes = api;

    if (!hidden) {
      renderFrame(now);

      // The first compiled 3D photograph is frame zero. Time spent
      // compiling it cannot consume the six-second title shot.
      const firstPaint = performance.now();

      clock.resync(firstPaint);
      screenplay.resync(firstPaint);

      if (!stopped && !frameId) {
        frameId = requestAnimationFrame(animate);
      }
    } else {
      suspendRendering();
    }

    return api;
  } catch (error) {
    stopPreview();

    if (opening.gl.isContextLost()) contextLost = true;

    console.error('Nine More Minutes initialization:', error);

    dispose();
    throw error;
  }
}