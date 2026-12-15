import {
  clamp, saturate, lerp, smooth, smoother, pulse
} from '../core/math.js';

import { GAME } from '../data/game.js';

import {
  LOOP_SECONDS, findCue, findShot, getTimeScale, getMusicSection
} from '../data/cues.js';

import { makeCommand } from '../core/input.js';

const FIXED = GAME.fixedStep;
const EPSILON = 1e-8;

const CARDS = [
  [6, 8.15, 'SUNSET • NINE MINUTES EARLY',
    'MERIDIAN TRUST  /  NOTICE OF REPOSSESSION'],

  [8.15, 10.65, 'HOLLIS RUSK',
    'HE HAD JUST TUNED IT.'],

  [10.65, 12, 'THE PORCH TAKES FLIGHT',
    'ROCKING CHAIR  /  HYPER-SPEED'],

  [12, 16.6, 'THE HONEYGLASS BELT',
    '01  /  THE COLLECTION FLEET'],

  [16.6, 21.8, 'EVENING FREIGHT',
    'FIVE STRINGS  •  NO AMPLIFIER'],

  [21.8, 26, 'RIGHT OF WAY',
    'THE MERIDIAN TRUST DISAGREES.'],

  [26, 29.15, 'THE GLASS CATHEDRAL',
    '02  /  MIND THE CABLES'],

  [29.15, 34.8, 'CLEMENTINE • FETCH',
    'ONE GOOD DOG  /  AN ENTIRE FLEET'],

  [34.8, 40, 'A CLEAN GETAWAY',
    'NOT A SCRATCH ON THE QUILT.'],

  [40, 42.85, 'THE MERIDIAN EXCHANGE',
    '03  /  FINAL NOTICE'],

  [42.85, 48, 'THE LONG REST',
    'ONE CHORD  •  EVERYTHING STOPS'],

  [48, 51.7, 'THE DEEDHOLDER',
    'ORBITAL REPOSSESSION AUTHORITY'],

  [51.7, 55, 'BREAK THE RECEIVERS',
    'UPPER SPOOL  /  LOWER SPOOL'],

  [55, 61, 'THE LAST MEASURE',
    'THE SUN IS NOT FOR SALE.'],

  [61, 64, 'NINE MINUTES REMAINING',
    'RIGHT WHERE HE LEFT OFF.']
];

function phaseAt(t) {
  if (t < 6) return 'title';
  if (t < 9.25) return 'capture';
  if (t < 12) return 'launch';
  if (t < 48) return 'stage';
  if (t < 61) return 'boss';
  return 'epilogue';
}

function stageAt(t) {
  if (t < 26) return 1;
  if (t < 40) return 2;
  if (t < 61) return 3;
  return 1;
}

function timeScaleAt(t) {
  if (t >= 40 && t < 48) {
    // Presentation continues at normal speed while the simulation enters
    // a sustained high-speed-camera shot. The actual expanding collision
    // front, rather than a separate decorative flash, clears the ships.
    const enter = smoother(42.72, 43.04, t);
    const leave = smoother(45.37, 46.66, t);

    return lerp(1, 0.145, enter * (1 - leave));
  }

  const scale = getTimeScale(t);

  return Number.isFinite(scale) ? clamp(scale, 0.12, 1.5) : 1;
}

function captionAt(t) {
  for (const card of CARDS) {
    if (t >= card[0] && t < card[1]) return card;
  }

  return null;
}

function clearCommand(command) {
  command.x = 0;
  command.y = 0;
  command.fire = false;
  command.firePressed = false;
  command.fireReleased = false;
  command.special = false;
  command.specialHeld = false;
  command.specialReleased = false;
  command.pause = false;
  command.active = false;

  return command;
}

export function createScreenplay() {
  let nowPrevious = null;
  let elapsed = 0;
  let simulatedPresentation = 0;
  let accumulated = 0;
  let previousMode = '';
  let running = false;
  let cycle = 0;
  let simulatedCycle = 0;
  let stepsTotal = 0;
  let firstFrame = true;
  let localEpoch = -1;
  let lastTime = 0;
  let lastScale = 1;
  let lastAlpha = 1;

  const result = {};
  const fallbackCommand = makeCommand();

  function reset(now = null) {
    nowPrevious = Number.isFinite(now) ? now : null;
    elapsed = 0;
    simulatedPresentation = 0;
    accumulated = 0;
    previousMode = '';
    running = false;
    cycle = 0;
    simulatedCycle = 0;
    firstFrame = true;
    localEpoch = -1;
    lastTime = 0;
    lastScale = 1;
    lastAlpha = 1;
  }

  function resync(now = null) {
    nowPrevious = Number.isFinite(now) ? now : null;
  }

  function leave() {
    running = false;
    accumulated = 0;
    simulatedPresentation = 0;
    localEpoch = -1;
  }

  function present(source = {}, state = {}, now = performance.now()) {
    const mode = source.mode ?? state.mode ?? 'director';
    const paused = Boolean(source.paused ?? state.paused);
    const changed = mode !== previousMode;

    let delta = nowPrevious == null
      ? 0 : Math.max(0, (now - nowPrevious) / 1000);

    nowPrevious = now;

    if (paused || firstFrame || changed) delta = 0;

    // A tab restoration and the first shader compilation are resynced by
    // the owner. Ordinary frames use elapsed seconds, not a frame counter.
    delta = Math.min(delta, 0.5);

    Object.assign(result, source);

    result.mode = mode;
    result.paused = paused;

    if (mode !== 'director') {
      result.title = false;
      result.portrait = state.phase === 'victory';
      result.phase = state.phase;
      result.stage = state.stage;
      result.directorTime = 0;
      result.presentationTime = source.presentationTime ??
        state.presentationTime ?? 0;

      result.presentationDelta = paused ? 0 :
        source.presentationDelta ?? delta;

      result.timeScale = state.special?.active
        ? state.special.timeScale ?? 1
        : source.timeScale ?? 1;

      result.slowMotion = result.timeScale < 0.85;
      result.wrapped = false;
      result.reset = changed || source.reset === true;
      result.caption = source.caption ?? null;

      previousMode = mode;
      firstFrame = false;
      running = false;

      return result;
    }

    if (changed || !running) {
      elapsed = 0;
      simulatedPresentation = 0;
      accumulated = 0;
      cycle = 0;
      simulatedCycle = 0;
      running = true;
      localEpoch = state.epoch ?? -1;
      delta = 0;
    }

    const oldCycle = cycle;

    if (!paused) elapsed += delta;

    cycle = Math.floor(elapsed / LOOP_SECONDS);

    const t = elapsed - cycle * LOOP_SECONDS;
    const cue = findCue(t);
    const shot = findShot(t);
    const phase = phaseAt(t);
    const stage = stageAt(t);
    const card = captionAt(t);
    const scale = timeScaleAt(t);

    const captionProgress = card
      ? saturate((t - card[0]) / (card[1] - card[0])) : 0;

    const portrait = phase === 'title' || phase === 'epilogue';

    const launching = smoother(8.82, 11.69, t) *
      (1 - smooth(11.86, 12.7, t));

    const crossing = Math.max(
      pulse(t, 26, 0.48),
      pulse(t, 40, 0.49)
    );

    const wind = portrait ? 0.025 :
      t < 12
        ? 0.08 + smoother(7.51, 10.63, t) * 1.36
        : 0.98 + crossing * 0.38;

    Object.assign(result, {
      mode: 'director',
      phase,
      stage,
      stageId: stage,
      cue,
      cueId: cue?.id ?? '',
      shot,
      title: phase === 'title',
      portrait,
      epilogue: phase === 'epilogue',
      boss: phase === 'boss',
      combat: phase === 'stage' || phase === 'boss',

      directorTime: t,
      loopTime: t,
      time: t,
      presentationTime: t,
      absoluteTime: elapsed,
      presentationDelta: delta,

      wrapped: cycle !== oldCycle,
      reset: firstFrame || changed || cycle !== oldCycle,
      loopIndex: cycle,

      timeScale: scale,
      slowMotion: scale < 0.85,

      cueProgress: cue ? saturate(
        (t - cue.start) / Math.max(EPSILON, cue.end - cue.start)
      ) : 0,

      shotProgress: shot ? saturate(
        (t - (shot.start ?? 0)) /
        Math.max(EPSILON, (shot.end ?? 1) - (shot.start ?? 0))
      ) : 0,

      caption: card ? {
        text: card[2],
        subtitle: card[3],
        start: card[0],
        end: card[1]
      } : null,

      captionProgress,

      captionOpacity: card
        ? Math.min(
            smooth(0, 0.12, t - card[0]),
            smooth(0, 0.13, card[1] - t)
          )
        : 0,

      hero: t >= 8.15 && t < 10.65
        ? 'squint' : cue?.hero ?? 'picking',

      dog: portrait ? 'sleep' : cue?.dog ?? 'ride',
      tension: smoother(6.67, 9.1, t) * (1 - smooth(10.71, 12, t)),
      boost: launching + crossing * 0.71,
      crossing,
      wind,

      flight: portrait ? 0 : state.flight ?? cue?.flight ?? 0,
      musicSection: getMusicSection(t),

      flash: Math.max(
        pulse(t, 10.94, 0.17) * 0.19,
        crossing * 0.08
      ),

      shake: launching * 0.11,
      sunReleased: phase === 'epilogue' || Boolean(state.sunReleased)
    });

    previousMode = mode;
    firstFrame = false;
    lastTime = t;
    lastScale = scale;

    return result;
  }

  function advance(presentation, game, director, staging, command = fallbackCommand) {
    if (presentation.paused) {
      return { steps: 0, alpha: lastAlpha };
    }

    if (game.state.mode !== 'director') {
      game.returnToDirector(GAME.directorSeed);
    }

    const targetCycle = presentation.loopIndex ?? 0;
    const targetTime = presentation.directorTime ?? 0;

    if (targetCycle !== simulatedCycle) {
      game.reset('director', GAME.directorSeed);

      simulatedCycle = targetCycle;
      simulatedPresentation = 0;
      accumulated = 0;

      localEpoch = game.state.epoch;
      staging.reset(localEpoch);
    } else if (localEpoch !== game.state.epoch) {
      // A mode handoff creates a new simulation. It starts at the opening
      // photograph; it never seeks to the preceding manual run's time.
      localEpoch = game.state.epoch;
      simulatedPresentation = 0;
      accumulated = 0;
      staging.reset(localEpoch);
    }

    let steps = 0;

    // Advance in presentation slices. Every physics step remains the
    // game's ordinary 120 Hz step even at 14.5 percent playback speed.
    while (simulatedPresentation + EPSILON < targetTime) {
      const slice = Math.min(
        FIXED,
        targetTime - simulatedPresentation
      );

      const next = simulatedPresentation + slice;
      const scale = timeScaleAt((simulatedPresentation + next) * 0.5);

      accumulated += slice * scale;
      simulatedPresentation = next;

      while (accumulated + EPSILON >= FIXED) {
        accumulated = Math.max(0, accumulated - FIXED);

        const t = Math.max(
          0, simulatedPresentation - accumulated / Math.max(0.01, scale)
        );

        const cue = findCue(t);
        const state = game.state;

        clearCommand(command);

        if (t >= 12 && t < 61) {
          const pilotCommand = director.getCommand(state, FIXED, command);

          if (pilotCommand && pilotCommand !== command) {
            Object.assign(command, pilotCommand);
          }

          staging.command(state, command, t, FIXED);
        }

        game.step(command, FIXED, {
          mode: 'director',
          directorTime: t,
          loopTime: t,
          presentationTime: t,
          timeScale: scale,
          cue,
          paused: false
        });

        staging.update(game.state, t, FIXED);

        steps++;
        stepsTotal++;
      }
    }

    lastAlpha = stepsTotal === 0
      ? 1 : saturate(accumulated / FIXED);

    return { steps, alpha: lastAlpha };
  }

  function synchronize(presentation, snapshot) {
    if (presentation.mode !== 'director') {
      presentation.phase = snapshot.phase;
      presentation.stage = snapshot.stage;
      presentation.combat = snapshot.combat;
      presentation.portrait = snapshot.portrait;
      presentation.flight = snapshot.flight;
      presentation.sunReleased = snapshot.sunReleased;
      return;
    }

    const t = presentation.directorTime;

    // The presentation record is shared by the camera, caption renderer,
    // score, sky and effects. None of those systems owns a second clock.
    snapshot.directorTime = t;
    snapshot.presentationTime = t;
    snapshot.paused = presentation.paused;

    presentation.stageProgress = snapshot.stageProgress;
    presentation.flight = snapshot.flight;
    presentation.sunReleased = snapshot.sunReleased ||
      presentation.epilogue;

    if (snapshot.special?.active) {
      presentation.slowMotion = presentation.timeScale < 0.85;
    }
  }

  return {
    reset,
    resync,
    present,
    advance,
    synchronize,
    leave,

    getMetrics() {
      return {
        time: lastTime,
        absoluteTime: elapsed,
        simulatedPresentation,
        accumulated,
        timeScale: lastScale,
        cycle,
        steps: stepsTotal,
        active: running
      };
    }
  };
}