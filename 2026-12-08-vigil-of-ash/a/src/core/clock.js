/**
 * All input timestamps share the performance.now()/RAF time origin.
 * Construction does not read the clock. The page origin is immutable:
 * pausing, losing focus and starting a new session must not restart the edit.
 */
export const TICK_HZ = 60;

const STEP_MS = 1000 / TICK_HZ;
const MAX_STEPS = 6;
const SUSPEND_GAP_MS = 250;
const REEL_MS = 60000;
// Absorb sub-nanosecond round-off at exact tick boundaries.
const EPSILON_MS = 1e-7;

export function reelPhase(nowMs, pageOrigin) {
  const elapsed = Math.max(0, nowMs - pageOrigin);
  return (elapsed % REEL_MS) * 0.001;
}

export function createClock(pageOrigin = performance.now()) {
  if (!Number.isFinite(pageOrigin)) throw new TypeError('Invalid page origin');
  return {
    pageOrigin,
    lastMs: pageOrigin,
    accumulatorMs: 0,
    tick: 0,
    frame: 0,
    totalDroppedMs: 0,
    needsSync: false
  };
}

/**
 * FrameTiming contract:
 *   steps                 Fixed updates due; run exactly this many.
 *   firstTick, lastTick   Inclusive engine ticks (empty if steps == 0).
 *                         Session-local ticks may differ after a cut.
 *   stepSeconds           Constant; gameplay tuning is per tick.
 *   alpha                 Blend previous -> current pose after fixed updates.
 *   renderSeconds         Interpolated engine time, one pose behind.
 *   transportSeconds      Absolute musical position before cue mapping.
 *   reelSeconds           Absolute position in the looping edit.
 *   discontinuity         Re-anchor reel, inputs, listener and scheduler.
 *   droppedMs             Wall time intentionally not simulated this frame.
 *
 * Reserving ticks here rather than in render code keeps the interpolation
 * fraction independent of the cost of drawing. Pause can consume engine
 * ticks without advancing the manual session.
 */
export function advanceClock(clock, nowMs) {
  if (!Number.isFinite(nowMs)) throw new TypeError('Invalid frame timestamp');

  // RAF timestamps can precede a performance.now() sampled in the same
  // task. Do not double-count that interval on the following frame.
  const stamp = Math.max(clock.lastMs, nowMs);
  const dt = stamp - clock.lastMs;
  clock.lastMs = stamp;
  clock.frame++;

  const elapsedMs = Math.max(0, stamp - clock.pageOrigin);
  let steps = 0;
  let droppedMs = 0;
  let discontinuity = clock.needsSync;
  clock.needsSync = false;

  if (discontinuity || dt > SUSPEND_GAP_MS) {
    droppedMs = dt + clock.accumulatorMs;
    clock.accumulatorMs = 0;
    discontinuity = true;
  } else {
    const available = clock.accumulatorMs + dt;
    const due = Math.floor((available + EPSILON_MS) / STEP_MS);
    steps = Math.min(MAX_STEPS, due);
    // Drop whole steps only; preserve display phase on 50/120/144 Hz screens.
    droppedMs = (due - steps) * STEP_MS;
    clock.accumulatorMs = Math.max(0, available - due * STEP_MS);
    if (due > MAX_STEPS) discontinuity = true;
  }

  const firstTick = clock.tick + 1;
  clock.tick += steps;
  clock.totalDroppedMs += droppedMs;

  const alpha = clock.accumulatorMs / STEP_MS;
  return {
    frame: clock.frame,
    nowMs: stamp,
    deltaMs: dt,
    steps,
    firstTick,
    lastTick: clock.tick,
    stepSeconds: 1 / TICK_HZ,
    alpha,
    renderSeconds: Math.max(0, clock.tick - 1 + alpha) / TICK_HZ,
    transportSeconds: elapsedMs * 0.001,
    reelSeconds: reelPhase(stamp, clock.pageOrigin),
    reelCycle: Math.floor(elapsedMs / REEL_MS),
    discontinuity,
    droppedMs
  };
}

/**
 * Use on visibility change or when replacing the engine's displayed pose.
 * The next frame is a sync frame even if it follows almost immediately;
 * transport is not rewound, and no stale fractional step leaks through.
 */
export function resetAccumulator(clock) {
  clock.totalDroppedMs += clock.accumulatorMs;
  clock.accumulatorMs = 0;
  clock.needsSync = true;
}