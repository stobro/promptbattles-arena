import { clamp, damp } from './math.js';
import { GAME } from '../data/game.js';

// beginFrame receives a requestAnimationFrame timestamp in milliseconds.
// All exposed durations and clock positions are seconds, except frameCost,
// which is a rolling estimate in milliseconds for adaptive rendering.
//
// Presentation time is monotonic until reset. loopTime and wrapped expose
// loop boundaries without making manual runs wrap at the trailer duration.
//
// Typical ordering:
//   clock.beginFrame(now);
//   director.update(clock, input, game);
//   while (clock.consumeStep()) game.step(command, clock.fixedStep, context);

export function createClock(options = {}) {
  const fixedStep = options.fixedStep ?? GAME.fixedStep;
  const maxSubSteps = options.maxSubSteps ?? GAME.maxSubSteps;
  const maxFrameDelta = options.maxFrameDelta ?? GAME.maxFrameDelta;
  const loopSeconds = options.loopSeconds ?? GAME.loopSeconds;
  const maxPresentationDelta = options.maxPresentationDelta ?? 0.5;

  if (!(fixedStep > 0 && Number.isFinite(fixedStep))) {
    throw new RangeError('fixedStep must be a positive duration.');
  }

  let previousNow = null;
  let currentNow = 0;
  let presentationTime = 0;
  let previousPresentationTime = 0;
  let simulationTime = 0;
  let frameDelta = 0;
  let rawDelta = 0;
  let simulationDelta = 0;
  let accumulator = 0;
  let pendingDelta = 0;
  let scale = 1;
  let paused = false;
  let hidden = false;
  let steps = 0;
  let frame = 0;
  let frameCost = 1000 / 60;
  let wrapped = false;
  let loopIndex = 0;
  let droppedTime = 0;
  let disposed = false;

  const mod = t => loopSeconds > 0
    ? ((t % loopSeconds) + loopSeconds) % loopSeconds
    : t;

  function flushPending() {
    if (pendingDelta <= 0) return;
    accumulator += pendingDelta * scale;
    pendingDelta = 0;

    // Keep the interpolation remainder while dropping only whole steps.
    const maximum = fixedStep * maxSubSteps;
    if (accumulator >= maximum + fixedStep) {
      const excess = Math.floor((accumulator - maximum) / fixedStep);
      const drop = excess * fixedStep;
      accumulator -= drop;
      droppedTime += drop;
    }
  }

  function beginFrame(now) {
    if (!Number.isFinite(now)) {
      now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }

    if (disposed) return api;
    flushPending();

    currentNow = now;
    rawDelta = previousNow == null ? 0 : Math.max(0, (now - previousNow) * 0.001);
    previousNow = now;
    previousPresentationTime = presentationTime;
    wrapped = false;
    simulationDelta = 0;
    steps = 0;
    frame++;

    if (paused || hidden) {
      rawDelta = 0;
      frameDelta = 0;
      pendingDelta = 0;
      return api;
    }

    // Exclude tab restoration and debugger stalls from performance feedback.
    if (rawDelta > 0 && rawDelta < 0.2) {
      frameCost = damp(frameCost, rawDelta * 1000, 3.6, rawDelta);
    }

    frameDelta = Math.min(rawDelta, maxPresentationDelta);
    presentationTime += frameDelta;

    const newLoop = loopSeconds > 0
      ? Math.floor(presentationTime / loopSeconds)
      : 0;

    wrapped = newLoop !== loopIndex;
    loopIndex = newLoop;

    // Defer scaling until consumeStep. This lets the director select the
    // appropriate scale after examining this frame's presentation timestamp.
    pendingDelta = Math.min(frameDelta, maxFrameDelta);
    droppedTime += Math.max(0, frameDelta - maxFrameDelta) * scale;

    return api;
  }

  function consumeStep() {
    if (paused || hidden || disposed) return false;
    flushPending();

    if (steps >= maxSubSteps || accumulator + 1e-12 < fixedStep) return false;

    accumulator = Math.max(0, accumulator - fixedStep);
    simulationTime += fixedStep;
    simulationDelta += fixedStep;
    steps++;
    return true;
  }

  function setScale(value) {
    if (!Number.isFinite(value)) return;
    scale = clamp(value, 0, 4);
  }

  function setPaused(value) {
    const next = Boolean(value);
    if (next === paused) return;
    paused = next;
    previousNow = null;
    pendingDelta = 0;
    frameDelta = 0;
    rawDelta = 0;
    simulationDelta = 0;
    wrapped = false;
  }

  function reset(time = 0) {
    const t = Number.isFinite(time) ? Math.max(0, time) : 0;
    presentationTime = previousPresentationTime = t;
    simulationTime = t;
    frameDelta = rawDelta = simulationDelta = 0;
    accumulator = pendingDelta = 0;
    scale = 1;
    steps = 0;
    frame = 0;
    loopIndex = loopSeconds > 0 ? Math.floor(t / loopSeconds) : 0;
    wrapped = false;
    droppedTime = 0;
    previousNow = null;
    frameCost = 1000 / 60;
    return api;
  }

  function resync(now) {
    previousNow = Number.isFinite(now) ? now : null;
    if (Number.isFinite(now)) currentNow = now;
    previousPresentationTime = presentationTime;
    frameDelta = rawDelta = simulationDelta = 0;
    pendingDelta = 0;
    steps = 0;
    wrapped = false;
  }

  function onVisibility() {
    hidden = Boolean(document.hidden);
    resync();
  }

  const observeVisibility = options.observeVisibility !== false &&
    typeof document !== 'undefined';

  if (observeVisibility) {
    hidden = Boolean(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (observeVisibility) {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  }

  const api = {
    beginFrame,
    consumeStep,
    setScale,
    setPaused,
    reset,
    resync,
    dispose,

    get fixedStep() { return fixedStep; },
    get presentationTime() { return presentationTime; },
    get previousPresentationTime() { return previousPresentationTime; },
    get simulationTime() { return simulationTime; },
    get simulationDelta() { return simulationDelta; },
    get frameDelta() { return frameDelta; },
    get rawDelta() { return rawDelta; },
    get frameCost() { return frameCost; },
    get frame() { return frame; },
    get steps() { return steps; },
    get now() { return currentNow; },
    get scale() { return scale; },
    get paused() { return paused; },
    get hidden() { return hidden; },
    get wrapped() { return wrapped; },
    get loopIndex() { return loopIndex; },
    get loopTime() { return mod(presentationTime); },
    get previousLoopTime() { return mod(previousPresentationTime); },
    get droppedTime() { return droppedTime; },
    get alpha() {
      return clamp((accumulator + pendingDelta * scale) / fixedStep, 0, 1);
    }
  };

  if (options.time != null) reset(options.time);
  if (options.scale != null) setScale(options.scale);
  if (options.paused) setPaused(true);

  return api;
}