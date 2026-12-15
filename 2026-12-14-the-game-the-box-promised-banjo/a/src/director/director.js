import {
  clamp, saturate, lerp, smooth, smoother, damp, pulse
} from '../core/math.js';

import {
  GAME, FLIGHT
} from '../data/game.js';

import {
  LOOP_SECONDS, CUES, SHOTS, CAPTIONS,
  findCue, findShot, getCaption,
  getTimeScale, getMusicSection
} from '../data/cues.js';

import {
  getStage
} from '../data/route.js';

import {
  makeCommand, copyCommand
} from '../core/input.js';

import {
  EVENT
} from '../sim/entities.js';

import {
  createPilot
} from './pilot.js';

const EPSILON = 0.000001;

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function wrap(time) {
  return ((time % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
}

function progressOf(item, time) {
  if (!item || typeof item !== 'object') return 0;

  const start = number(item.start, item.from, item.at, 0);
  const end = number(
    item.end, item.to, start + (item.duration ?? 1)
  );

  return saturate((time - start) / Math.max(EPSILON, end - start));
}

function cueName(cue) {
  return cue?.id ?? cue?.key ?? cue?.name ?? '';
}

function shotName(shot) {
  if (typeof shot === 'string') return shot;

  return shot?.id ?? shot?.key ?? shot?.name ??
    shot?.type ?? shot?.kind ?? '';
}

function captionText(caption) {
  if (typeof caption === 'string') return caption;

  return caption?.text ?? caption?.title ??
    caption?.label ?? caption?.name ?? '';
}

function commandActivity(command) {
  return Boolean(
    command && (
      command.active ||
      Math.abs(command.x ?? 0) > 0.001 ||
      Math.abs(command.y ?? 0) > 0.001 ||
      command.fire ||
      command.firePressed ||
      command.special ||
      command.specialHeld
    )
  );
}

function normalizedViewport(value = {}) {
  const width = Math.max(1, number(value.width, value.w, 1440));
  const height = Math.max(1, number(value.height, value.h, 1080));

  return {
    width,
    height,
    dpr: number(value.dpr, value.pixelRatio, 1),
    aspect: width / height,
    portrait: height > width
  };
}

export function createPresentationState() {
  const cue = findCue(0);
  const shot = findShot(0);

  return {
    mode: 'director',
    director: true,
    manual: false,
    autonomous: true,

    time: 0,
    loopTime: 0,
    directorTime: 0,
    presentationTime: 0,
    previousTime: 0,
    absoluteTime: 0,
    simulationTime: 0,
    simulationDelta: 0,
    presentationDelta: 0,
    frameDelta: 0,
    frame: 0,

    loop: 0,
    loopIndex: 0,
    loopDuration: LOOP_SECONDS,
    loopProgress: 0,
    wrapped: false,
    reset: true,
    snap: true,
    cut: true,

    paused: false,
    timeScale: 1,
    scale: 1,
    idleSeconds: 0,

    cue,
    cueId: cueName(cue),
    cueProgress: 0,
    previousCue: null,
    cueChanged: true,

    shot,
    shotId: shotName(shot),
    shotProgress: 0,
    previousShot: null,
    shotChanged: true,

    caption: getCaption(0),
    captionText: '',
    captionProgress: 0,
    captionOpacity: 0,

    musicSection: getMusicSection(0),
    section: getMusicSection(0),
    musicTime: 0,
    beat: 0,
    bar: 0,

    stage: 1,
    stageId: 1,
    stageProgress: 0,
    phase: 'title',
    phaseProgress: 0,
    title: true,
    portrait: true,
    combat: false,
    boss: false,
    epilogue: false,

    hero: 'picking',
    dog: 'sleep',
    hook: 'hidden',

    flight: 0,
    wind: 0,
    boost: 0,
    tension: 0,
    launch: 0,
    crossing: 0,
    fetch: 0,
    slowMotion: 0,
    special: 0,
    collapse: 0,
    release: 0,

    shake: 0,
    flash: 0,
    impact: 0,
    muzzleFlash: 0,
    dogBark: 0,
    bossFlash: 0,
    specialFlash: 0,

    environment: 'porch',
    audioAvailable: false,

    viewport: normalizedViewport(),

    transitions: [],
    command: makeCommand()
  };
}

// Cue intervals are half-open. A wrapped interval visits the tail of the
// previous loop before the opening cue of the next loop.
export function resolveCueTransitions(
  previousTime,
  time,
  visitor
) {
  if (!Array.isArray(CUES) || !CUES.length) return 0;

  const previous = wrap(previousTime);
  const current = wrap(time);

  let count = 0;

  function visitRange(from, to, includeStart) {
    for (const cue of CUES) {
      const start = cue.start ?? 0;

      const after = includeStart
        ? start >= from - EPSILON
        : start > from + EPSILON;

      if (!after || start > to + EPSILON) continue;

      const before = findCue(
        wrap(start - 0.00001)
      );

      visitor?.(cue, before, start);
      count++;
    }
  }

  if (time - previousTime >= LOOP_SECONDS) {
    const loops = Math.floor(
      (time - previousTime) / LOOP_SECONDS
    );

    for (let i = 0; i < loops; i++) {
      visitRange(0, LOOP_SECONDS - EPSILON, true);
    }
  }

  if (current < previous - EPSILON) {
    visitRange(previous, LOOP_SECONDS - EPSILON, false);
    visitRange(0, current, true);
  } else if (current > previous + EPSILON) {
    visitRange(previous, current, false);
  }

  return count;
}

function playerShot(state) {
  const phase = state.phase;

  if (phase === 'launch' || phase === 'capture') {
    return {
      id: 'player-launch',
      type: 'launch',
      start: 0,
      end: GAME.playerLaunchDuration,
      cut: false
    };
  }

  if (phase === 'victory') {
    return {
      id: 'player-victory',
      type: 'epilogue',
      cut: false
    };
  }

  if (phase === 'defeat') {
    return {
      id: 'player-defeat',
      type: 'pursuit',
      cut: false
    };
  }

  if (phase === 'boss') {
    return {
      id: state.boss.destroyed
        ? 'player-collapse' : 'player-boss',
      type: state.boss.destroyed ? 'collapse' : 'boss',
      cut: false
    };
  }

  if (state.special.active) {
    return {
      id: 'player-long-rest',
      type: 'wide',
      cut: false
    };
  }

  return {
    id: `player-stage-${state.stage}`,
    type: 'player',
    cut: false
  };
}

function manualMusicTime(state) {
  if (state.phase === 'launch' || state.phase === 'capture') {
    return 6 + saturate(state.launchProgress) * 6;
  }

  if (state.phase === 'boss') {
    return 48 + (state.boss.encounterTime % 10.67);
  }

  if (state.phase === 'victory') {
    return 61 + Math.min(2.97, state.phaseTime);
  }

  if (state.phase === 'defeat') {
    return 59.19 + Math.min(1.71, state.phaseTime * 0.43);
  }

  const starts = [0, 12, 26, 40];
  const lengths = [0, 13.91, 13.91, 7.91];

  const stage = clamp(state.stage, 1, 3);

  return starts[stage] +
    state.stageElapsed % lengths[stage];
}

function manualCue(state) {
  return {
    id: `player:${state.phase}:${state.stage}`,
    phase: state.phase,
    stage: state.stage,
    combat: ['stage', 'boss', 'crossing'].includes(state.phase),
    flight: state.flight,
    portrait: state.phase === 'victory',
    hero: state.hero.dead ? 'recover' :
      state.hero.fireHeld ? 'aim' : 'picking',
    dog: state.dog.state,
    hook: state.hookState,
    fetch: state.dog.fetching,
    special: state.special.active,
    boss: state.boss.active
  };
}

export function createDirector(options = {}) {
  const pilot = options.pilot ?? createPilot({
    seed: options.seed ?? GAME.directorSeed,
    ...options.pilotOptions
  });

  const presentation = createPresentationState();

  const keyboard = makeCommand();
  const empty = makeCommand();
  const output = makeCommand();

  const pending = {
    firePressed: false,
    fireReleased: false,
    special: false,
    specialReleased: false
  };

  const impacts = {
    shake: 0,
    flash: 0,
    impact: 0,
    muzzleFlash: 0,
    dogBark: 0,
    bossFlash: 0,
    specialFlash: 0
  };

  let mode = 'director';
  let paused = false;
  let initialized = false;

  let directorTime = 0;
  let playerTime = 0;
  let absoluteTime = 0;

  let lastClockTime = null;
  let lastNow = null;
  let lastActivity = null;

  let loopIndex = 0;
  let previousCue = null;
  let previousShot = null;

  let currentClock = null;
  let currentGame = null;
  let currentInput = null;

  let queuedPause = false;
  let manualCaption = null;
  let lastEventSequence = -1;

  let resetRequested = true;
  let pendingDirectorReset = false;

  let commandStep = 0;
  let previousFrameTime = 0;

  function clearEdges() {
    pending.firePressed = false;
    pending.fireReleased = false;
    pending.special = false;
    pending.specialReleased = false;
  }

  function reset(time = 0) {
    mode = 'director';
    paused = false;
    initialized = false;

    directorTime = wrap(time);
    playerTime = 0;
    absoluteTime = Math.max(0, time);

    lastClockTime = null;
    lastNow = null;
    lastActivity = null;

    loopIndex = Math.max(0, Math.floor(time / LOOP_SECONDS));

    previousCue = null;
    previousShot = null;

    queuedPause = false;
    manualCaption = null;
    lastEventSequence = -1;

    resetRequested = true;
    pendingDirectorReset = Boolean(currentGame);

    commandStep = 0;
    previousFrameTime = directorTime;

    clearEdges();

    copyCommand(keyboard, empty);
    copyCommand(output, empty);

    for (const key of Object.keys(impacts)) {
      impacts[key] = 0;
    }

    const viewport = presentation.viewport;
    const audioAvailable = presentation.audioAvailable;

    Object.assign(presentation, createPresentationState());

    presentation.viewport = viewport;
    presentation.audioAvailable = audioAvailable;

    presentation.time = directorTime;
    presentation.directorTime = directorTime;
    presentation.loopTime = directorTime;
    presentation.presentationTime = directorTime;

    presentation.cue = findCue(directorTime);
    presentation.shot = findShot(directorTime);

    pilot.reset(options.seed ?? GAME.directorSeed);

    if (currentClock) {
      currentClock.setPaused?.(false);
      currentClock.setScale?.(1);
    }

    currentGame?.setPaused?.(false);

    return presentation;
  }

  function setPause(value) {
    const next = Boolean(value);

    if (paused === next) return paused;

    paused = next;

    presentation.paused = paused;

    currentClock?.setPaused?.(paused);
    currentGame?.setPaused?.(paused);

    clearEdges();

    if (!paused) {
      lastActivity = lastNow;
      lastClockTime = currentClock?.presentationTime ?? lastClockTime;
    }

    options.onPause?.(paused);

    return paused;
  }

  function togglePause() {
    if (!currentClock && !currentGame) {
      queuedPause = !queuedPause;
      return !paused;
    }

    return setPause(!paused);
  }

  function resize(value, height, dpr) {
    presentation.viewport = typeof value === 'number'
      ? normalizedViewport({ width: value, height, dpr })
      : normalizedViewport(value);

    return presentation.viewport;
  }

  function showCaption(text, duration = 2.31, subtitle = '') {
    manualCaption = {
      text,
      title: text,
      subtitle,
      start: playerTime,
      end: playerTime + duration,
      duration
    };
  }

  function takeControl(game, now) {
    const previousMode = mode;

    mode = 'player';
    playerTime = 0;
    lastActivity = now;

    game.takeControl();

    game.setPaused?.(false);

    clearEdges();

    pending.firePressed = Boolean(
      keyboard.firePressed || keyboard.fire
    );

    pending.special = Boolean(keyboard.special);

    manualCaption = null;

    const state = game.state;

    if (state.phase === 'stage') {
      const stage = getStage(state.stage);

      showCaption(
        `${stage.number ?? String(state.stage).padStart(2, '0')} / ${stage.name}`,
        1.91
      );
    }

    presentation.cut = true;
    presentation.snap = true;

    previousCue = null;
    previousShot = null;

    if (previousMode !== mode) {
      options.onModeChange?.(mode, previousMode);
    }
  }

  function returnToDirector(game) {
    const previousMode = mode;

    mode = 'director';
    directorTime = 0;
    playerTime = 0;

    previousFrameTime = 0;
    previousCue = null;
    previousShot = null;

    clearEdges();

    manualCaption = null;
    lastEventSequence = -1;

    game.returnToDirector(options.seed ?? GAME.directorSeed);

    pilot.reset(options.seed ?? GAME.directorSeed);

    for (const key of Object.keys(impacts)) {
      impacts[key] = 0;
    }

    presentation.reset = true;
    presentation.snap = true;
    presentation.cut = true;

    resetRequested = true;
    pendingDirectorReset = false;

    if (previousMode !== mode) {
      options.onModeChange?.(mode, previousMode);
    }
  }

  function handleTransition(cue, previous, at) {
    const transition = {
      cue,
      previous,
      time: at,
      id: cueName(cue),
      from: cueName(previous)
    };

    presentation.transitions.push(transition);

    options.onCue?.(cue, previous, at);

    const id = transition.id;

    if (id === 'snag') {
      impacts.shake = Math.max(impacts.shake, 0.47);
    }

    if (id === 'departure') {
      impacts.flash = Math.max(impacts.flash, 0.39);
      impacts.shake = Math.max(impacts.shake, 0.63);
    }

    if (at === 26 || at === 40 || at === 48) {
      impacts.shake = Math.max(impacts.shake, 0.21);
    }
  }

  function decayImpacts(delta) {
    impacts.shake *= Math.exp(-delta * 6.31);
    impacts.flash *= Math.exp(-delta * 8.71);
    impacts.impact *= Math.exp(-delta * 7.13);
    impacts.muzzleFlash *= Math.exp(-delta * 23.71);
    impacts.dogBark *= Math.exp(-delta * 5.17);
    impacts.bossFlash *= Math.exp(-delta * 9.71);
    impacts.specialFlash *= Math.exp(-delta * 5.1);

    for (const key of Object.keys(impacts)) {
      if (impacts[key] < 0.0001) impacts[key] = 0;
    }
  }

  function onGameEvent(event) {
    if (!event) return;

    if (event.type === EVENT.RESET) {
      lastEventSequence = -1;

      if (event.mode === 'director') {
        pilot.reset(event.seed ?? GAME.directorSeed);
      }

      presentation.reset = true;
      presentation.snap = true;
    }

    lastEventSequence = event.sequence ?? lastEventSequence;

    switch (event.type) {
      case EVENT.SHOT:
        if (!event.harmony) {
          impacts.muzzleFlash = Math.max(
            impacts.muzzleFlash, 0.91
          );
        }
        break;

      case EVENT.HERO_HIT:
        impacts.shake = Math.max(impacts.shake, 0.71);
        impacts.impact = 1;
        impacts.flash = Math.max(impacts.flash, 0.31);
        break;

      case EVENT.HOOK_ATTACH:
        impacts.shake = Math.max(impacts.shake, 0.59);
        break;

      case EVENT.LAUNCH:
        impacts.shake = Math.max(impacts.shake, 0.43);
        break;

      case EVENT.BOOST:
        impacts.shake = Math.max(impacts.shake, 0.61);
        impacts.flash = Math.max(impacts.flash, 0.47);
        break;

      case EVENT.DOG_BARK:
        impacts.dogBark = 1;
        break;

      case EVENT.FETCH_START:
        if (mode === 'player') {
          showCaption('CLEMENTINE • FETCH', 1.91);
        }
        break;

      case EVENT.FETCH_HIT:
        impacts.shake = Math.max(impacts.shake, 0.29);
        break;

      case EVENT.SPECIAL_START:
        if (mode === 'player') {
          showCaption('THE LONG REST', 1.51);
        }
        break;

      case EVENT.SPECIAL_PULSE:
        impacts.specialFlash = Math.max(
          impacts.specialFlash, event.strength ?? 1
        );

        impacts.shake = Math.max(impacts.shake, 0.67);
        break;

      case EVENT.BOSS_HIT:
        impacts.bossFlash = Math.max(impacts.bossFlash, 0.33);
        break;

      case EVENT.BOSS_PART_DESTROYED:
        impacts.shake = Math.max(impacts.shake, 0.73);
        impacts.bossFlash = 1;
        break;

      case EVENT.BOSS_DESTROYED:
        impacts.shake = 1;
        impacts.bossFlash = 1;
        impacts.flash = Math.max(impacts.flash, 0.71);

        if (mode === 'player') {
          showCaption('ACCOUNT CLOSED', 2.17);
        }
        break;

      case EVENT.SUN_RELEASE:
        impacts.flash = Math.max(impacts.flash, 0.63);
        break;

      case EVENT.STAGE_START:
        if (mode === 'player') {
          const stage = getStage(event.stage);

          showCaption(
            `${stage.number ?? String(event.stage).padStart(2, '0')} / ${stage.name}`,
            2.39
          );
        }
        break;

      case EVENT.BOSS_START:
        if (mode === 'player') {
          showCaption('THE DEEDHOLDER', 2.73, 'MERIDIAN TRUST');
        }
        break;

      case EVENT.VICTORY:
        if (mode === 'player') {
          showCaption('NINE MINUTES REMAINING', 3.39);
        }
        break;

      case EVENT.DEFEAT:
        if (mode === 'player') manualCaption = null;
        break;
    }

    Object.assign(presentation, impacts);

    options.onEvent?.(event, presentation);
  }

  function update(
    clock,
    input,
    game
  ) {
    currentClock = clock;
    currentGame = game;
    currentInput = input;

    const state = game.state;

    const now = number(
      clock.now,
      clock.currentNow,
      clock.timestamp,
      typeof performance !== 'undefined'
        ? performance.now()
        : Date.now()
    );

    const clockTime = number(
      clock.presentationTime,
      absoluteTime
    );

    const clockDifference = lastClockTime == null
      ? 0 : clockTime - lastClockTime;

    let delta = initialized
      ? clamp(
          clockDifference >= 0
            ? clockDifference
            : number(clock.frameDelta, 0),
          0, 0.5
        )
      : 0;

    if (initialized && delta === 0 &&
      !paused && !clock.paused &&
      !Number.isFinite(clock.presentationTime)) {
      delta = clamp(
        number(
          clock.frameDelta,
          lastNow == null ? 0 : (now - lastNow) * 0.001
        ),
        0, 0.125
      );
    }

    lastClockTime = clockTime;
    lastNow = now;

    if (lastActivity == null) lastActivity = now;

    presentation.wrapped = false;
    presentation.reset = resetRequested;
    presentation.snap = resetRequested;
    presentation.cut = resetRequested;

    resetRequested = false;

    presentation.transitions.length = 0;
    commandStep = 0;

    const sampled = input?.sample?.(now) ?? empty;

    copyCommand(keyboard, sampled);

    const pausePressed = Boolean(
      keyboard.pause ||
      input?.consumePressed?.('Enter') ||
      queuedPause
    );

    queuedPause = false;

    if (pausePressed) {
      setPause(!paused);
      lastActivity = now;
      delta = 0;
    }

    if (pendingDirectorReset) {
      game.returnToDirector(options.seed ?? GAME.directorSeed);

      pendingDirectorReset = false;

      game.setPaused?.(paused);
    }

    const active = commandActivity(keyboard);

    if (active) lastActivity = now;

    const sampledIdle = input?.getIdleSeconds?.(now);

    const ownIdle = Math.max(
      0, (now - lastActivity) * 0.001
    );

    const idle = active ? 0 :
      Number.isFinite(sampledIdle)
        ? Math.min(sampledIdle, ownIdle)
        : ownIdle;

    if (!paused) {
      if (mode === 'director' && active) {
        takeControl(game, now);
        delta = 0;
      } else if (mode === 'player' &&
        !active && idle >= (options.idleSeconds ?? GAME.idleSeconds)) {
        returnToDirector(game);
        delta = 0;
      }
    }

    if (paused) delta = 0;

    if (mode === 'player' && !paused) {
      pending.firePressed ||= Boolean(keyboard.firePressed);
      pending.fireReleased ||= Boolean(keyboard.fireReleased);
      pending.special ||= Boolean(keyboard.special);
      pending.specialReleased ||= Boolean(keyboard.specialReleased);
    }

    absoluteTime += delta;

    const previousTime = mode === 'director'
      ? directorTime : playerTime;

    previousFrameTime = previousTime;

    if (!paused) {
      if (mode === 'director') {
        const nextTime = directorTime + delta;

        if (nextTime >= LOOP_SECONDS - EPSILON) {
          loopIndex++;

          directorTime = wrap(
            nextTime >= LOOP_SECONDS ? nextTime : 0
          );

          presentation.wrapped = true;
          presentation.reset = true;
          presentation.snap = true;
          presentation.cut = true;

          game.returnToDirector(options.seed ?? GAME.directorSeed);
          pilot.reset(options.seed ?? GAME.directorSeed);

          previousCue = null;
          previousShot = null;
          lastEventSequence = -1;

          for (const key of Object.keys(impacts)) {
            impacts[key] = 0;
          }

          options.onLoop?.(loopIndex);
        } else {
          directorTime = nextTime;
        }

        if (delta > 0) {
          resolveCueTransitions(previousTime, directorTime, handleTransition);
        }
      } else {
        playerTime += delta;
      }
    }

    const director = mode === 'director';

    const time = director ? directorTime : playerTime;

    const cue = director
      ? findCue(directorTime)
      : manualCue(state);

    const shot = director
      ? findShot(directorTime)
      : playerShot(state);

    const cueId = cueName(cue);
    const shotId = shotName(shot);

    const cueChanged = !previousCue ||
      cueName(previousCue) !== cueId;

    const shotChanged = !previousShot ||
      shotName(previousShot) !== shotId;

    let caption = director
      ? getCaption(directorTime)
      : manualCaption;

    if (!director && caption &&
      playerTime >= caption.end) {
      caption = manualCaption = null;
    }

    const musicTime = director
      ? directorTime : manualMusicTime(state);

    const section = getMusicSection(musicTime);

    const scale = director
      ? clamp(number(getTimeScale(directorTime), 1), 0.025, 2)
      : clamp(number(
          state.special?.active
            ? state.special.timeScale : state.timeScale,
          1
        ), 0.025, 2);

    clock.setScale?.(scale);

    if (clock.paused !== undefined && clock.paused !== paused) {
      clock.setPaused?.(paused);
    }

    if (state.paused !== paused) game.setPaused?.(paused);

    if (director) {
      game.setDirectorCue({
        cue,
        directorTime,
        presentationTime: directorTime
      });
    }

    decayImpacts(delta);

    const cueProgress = director
      ? progressOf(cue, directorTime)
      : state.phaseProgress;

    const shotProgress = director
      ? progressOf(shot, directorTime)
      : state.phaseProgress;

    let captionProgress = 0;
    let captionOpacity = 0;

    if (caption) {
      captionProgress = typeof caption === 'object'
        ? progressOf(caption, time)
        : cueProgress;

      if (typeof caption === 'object' &&
        Number.isFinite(caption.progress)) {
        captionProgress = saturate(caption.progress);
      }

      captionOpacity =
        smooth(0, 0.103, captionProgress) *
        (1 - smooth(0.841, 1, captionProgress));

      if (typeof caption === 'object') {
        captionOpacity = number(
          caption.opacity, caption.alpha, captionOpacity
        );
      }
    }

    const stage = director
      ? cue?.stage ?? state.stage
      : state.stage;

    const phase = director
      ? cue?.phase ?? state.phase
      : state.phase;

    const flight = director
      ? number(cue?.flight, state.flight, 0)
      : number(state.flight, 0);

    const special = state.special ?? {};
    const dog = state.dog ?? {};
    const boss = state.boss ?? {};

    const launch = director
      ? saturate((directorTime - 6) / 6)
      : state.launchProgress ?? 0;

    const tension = director
      ? smooth(6.21, 9.89, directorTime) *
        (1 - smooth(10.83, 12.31, directorTime))
      : state.phase === 'launch'
        ? smooth(0.07, 0.69, launch) *
          (1 - smooth(0.87, 1, launch))
        : 0;

    const boost = director
      ? pulse(directorTime, 11.19, 1.53)
      : state.phase === 'launch'
        ? smooth(0.51, 0.91, launch)
        : state.phase === 'crossing'
          ? Math.sin(state.phaseProgress * Math.PI)
          : 0;

    const crossing = director
      ? Math.max(
          pulse(directorTime, 26, 0.63),
          pulse(directorTime, 40, 0.69),
          pulse(directorTime, 48, 0.51)
        )
      : state.phase === 'crossing'
        ? Math.sin(state.phaseProgress * Math.PI)
        : 0;

    const wind = director
      ? number(
          cue?.wind,
          flight * 0.93 + boost * 0.37
        )
      : flight * 0.93 + boost * 0.31;

    const bossProgress = boss.destroyed
      ? saturate((boss.destructionElapsed ?? 0) / 2.37)
      : 0;

    Object.assign(presentation, {
      mode,
      director,
      manual: !director,
      autonomous: director,

      time,
      loopTime: directorTime,
      directorTime: director ? directorTime : state.directorTime,
      presentationTime: time,
      previousTime,
      absoluteTime,
      simulationTime: state.time,
      simulationDelta: delta * scale,
      frameDelta: delta,
      presentationDelta: delta,

      loop: loopIndex,
      loopIndex,
      loopProgress: directorTime / LOOP_SECONDS,

      paused,
      idleSeconds: idle,
      timeScale: scale,
      scale,

      previousCue,
      cue,
      cueId,
      cueChanged,
      cueProgress,

      previousShot,
      shot,
      shotId,
      shotChanged,
      shotProgress,

      caption,
      captionText: captionText(caption),
      captionProgress,
      captionOpacity,

      musicSection: section,
      section,
      musicTime,
      beat: musicTime * GAME.bpm / 60,
      bar: Math.floor(musicTime * GAME.bpm / 240),

      stage,
      stageId: stage,
      stageProgress: state.stageProgress,
      phase,
      phaseProgress: state.phaseProgress,

      title: director && directorTime < 6,
      portrait: director
        ? directorTime < 6 || directorTime >= 61
        : state.phase === 'victory',

      combat: director
        ? Boolean(cue?.combat || directorTime >= 12 && directorTime < 61)
        : ['stage', 'boss'].includes(state.phase),

      boss: director
        ? directorTime >= 48 && directorTime < 61
        : state.phase === 'boss',

      epilogue: director
        ? directorTime >= 61
        : state.phase === 'victory',

      hero: cue?.hero ?? state.hero.state,
      dog: dog.fetching ? dog.state : cue?.dog ?? dog.state,
      hook: cue?.hook ?? state.hookState,

      flight,
      wind,
      boost,
      launch,
      tension,
      crossing,

      fetch: dog.fetching ? dog.fetchProgress : 0,
      slowMotion: saturate(1 - scale),
      special: special.active ? special.progress : 0,
      collapse: bossProgress,
      release: boss.sunReleased ? 1 : smooth(
        0.69, 1.51, boss.destructionElapsed ?? 0
      ),

      environment: cue?.environment ??
        getStage(stage)?.key ?? 'honeyglass',

      ...impacts
    });

    presentation.frame++;

    presentation.cut ||= shotChanged &&
      director && shot?.cut !== false;

    presentation.snap ||= !initialized;

    previousCue = cue;
    previousShot = shot;

    if (shotChanged) options.onShot?.(shot, presentation);

    initialized = true;

    return presentation;
  }

  function getCommand(
    state = currentGame?.state,
    dt = GAME.fixedStep,
    out = output
  ) {
    copyCommand(out, empty);

    if (!state || paused) return out;

    if (mode === 'director') {
      const cue = presentation.cue ?? state.cue;

      pilot.decide(state, cue, dt, out);

      currentGame?.setDirectorCue?.({
        cue,
        directorTime: presentation.directorTime,
        presentationTime: presentation.directorTime
      });
    } else {
      copyCommand(out, keyboard);

      out.pause = false;
      out.firePressed = pending.firePressed;
      out.fireReleased = pending.fireReleased;
      out.special = pending.special;
      out.specialReleased = pending.specialReleased;

      clearEdges();
    }

    commandStep++;

    copyCommand(presentation.command, out);

    return out;
  }

  function getStepContext() {
    return {
      mode,
      paused,
      cue: presentation.cue,
      directorTime: mode === 'director'
        ? presentation.directorTime : undefined,
      presentationTime: presentation.presentationTime,
      timeScale: presentation.timeScale,
      wrapped: presentation.wrapped && commandStep <= 1,
      presentation
    };
  }

  const api = {
    reset,
    update,
    getCommand,
    getStepContext,
    onGameEvent,
    togglePause,
    resize,

    getPresentation() { return presentation; },
    getShot() { return presentation.shot; },
    getMode() { return mode; },
    getPilot() { return pilot; },

    setAudioAvailable(value) {
      presentation.audioAvailable = Boolean(value);
    },

    get paused() { return paused; },
    get mode() { return mode; },
    get time() { return presentation.time; },
    get timeScale() { return presentation.timeScale; },
    get loopIndex() { return loopIndex; }
  };

  reset(options.time ?? 0);

  if (options.viewport) resize(options.viewport);

  return api;
}