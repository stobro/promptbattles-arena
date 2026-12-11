import { clamp, lerp } from './math.js';
import { CLOCK } from '../data/tuning.js';

function currentTime() {
  return typeof performance !== 'undefined'
    ? performance.now()
    : Date.now();
}

export function secondsToTicks(seconds) {
  return Math.round(seconds * CLOCK.hz);
}

export function ticksToSeconds(ticks) {
  return ticks / CLOCK.hz;
}

export function createFrameStats() {
  return {
    frames: 0,
    fps: CLOCK.targetFps,
    averageFps: CLOCK.targetFps,
    frameMs: 1000 / CLOCK.targetFps,
    averageMs: 1000 / CLOCK.targetFps,
    minMs: Infinity,
    maxMs: 0,
    p95Ms: 1000 / CLOCK.targetFps,
    p99Ms: 1000 / CLOCK.targetFps,
    slowFrames: 0,
    droppedFrames: 0,
    simulationSteps: 0,
    skippedTicks: 0,
    renderMs: 0,
    simulationMs: 0,
    quality: 3,
    lastNow: null,
    windowStart: null,
    windowFrames: 0,
    windowDuration: 0,
    sampleIndex: 0,
    sampleCount: 0,
    samples: new Float64Array(CLOCK.statsWindow),
    discontinuities: 0
  };
}

export function updateFrameStats(stats, now = currentTime()) {
  if (!Number.isFinite(now)) return stats;

  if (stats.lastNow === null) {
    stats.lastNow = now;
    stats.windowStart = now;
    return stats;
  }

  const elapsed = now - stats.lastNow;
  stats.lastNow = now;

  if (elapsed <= 0) return stats;

  if (elapsed > CLOCK.discontinuityMs) {
    stats.discontinuities++;
    stats.windowStart = now;
    stats.windowFrames = 0;
    stats.windowDuration = 0;
    return stats;
  }

  stats.frames++;
  stats.windowFrames++;
  stats.windowDuration += elapsed;
  stats.frameMs = elapsed;
  stats.fps = 1000 / elapsed;

  stats.averageMs = stats.frames === 1
    ? elapsed
    : lerp(stats.averageMs, elapsed, CLOCK.smoothing);

  stats.averageFps = 1000 / Math.max(0.001, stats.averageMs);
  stats.minMs = Math.min(stats.minMs, elapsed);
  stats.maxMs = Math.max(stats.maxMs, elapsed);

  if (elapsed > 1000 / CLOCK.targetFps * 1.25) {
    stats.slowFrames++;
  }

  if (elapsed > 1000 / CLOCK.targetFps * 1.5) {
    stats.droppedFrames += Math.max(
      0,
      Math.round(elapsed * CLOCK.targetFps / 1000) - 1
    );
  }

  stats.samples[stats.sampleIndex] = elapsed;
  stats.sampleIndex = (stats.sampleIndex + 1) % stats.samples.length;
  stats.sampleCount = Math.min(stats.sampleCount + 1, stats.samples.length);

  if (now - stats.windowStart >= CLOCK.statsInterval * 1000) {
    const sorted = Array.from(
      stats.samples.subarray(0, stats.sampleCount)
    ).sort((a, b) => a - b);

    if (sorted.length) {
      const last = sorted.length - 1;
      stats.p95Ms = sorted[Math.floor(last * 0.95)];
      stats.p99Ms = sorted[Math.floor(last * 0.99)];
    }

    if (stats.windowDuration > 0) {
      stats.averageFps = stats.windowFrames * 1000 / stats.windowDuration;
    }

    stats.windowStart = now;
    stats.windowFrames = 0;
    stats.windowDuration = 0;
  }

  return stats;
}

export class GameClock {
  constructor(options = {}) {
    this.hz = options.hz ?? options.tickRate ?? CLOCK.hz;
    this.dt = 1 / this.hz;
    this.stepMs = 1000 / this.hz;

    this.maxSteps = options.maxSteps ?? CLOCK.maxSteps;
    this.maxFrameTime = options.maxFrameTime ?? CLOCK.maxFrameTime;
    this.discontinuityMs = options.discontinuityMs ?? CLOCK.discontinuityMs;

    this.tick = 0;
    this.accumulator = 0;
    this.running = false;
    this.paused = false;

    this.startTime = 0;
    this.epoch = 0;
    this.lastNow = 0;
    this.now = 0;
    this.pauseStart = 0;
    this.pausedMs = 0;
    this.wallSeconds = 0;
    this.elapsedSeconds = 0;

    this.stepsLastFrame = 0;
    this.skippedTicks = 0;
    this.droppedSeconds = 0;
    this.lastDelta = 0;
    this.rawDelta = 0;

    this.discontinuity = false;
    this.discontinuityCount = 0;
    this.interruptedSeconds = 0;
    this.pendingSeek = false;

    this.stats = options.stats ?? createFrameStats();
    this.onDiscontinuity = options.onDiscontinuity ?? null;

    this._frameTime = 0;
    this._visibilityTarget = options.visibilityTarget ??
      (typeof document !== 'undefined' ? document : null);

    this._hiddenAt = null;
    this._visibilityHandler = () => {
      const target = this._visibilityTarget;
      if (!target) return;

      if (target.hidden) {
        this._hiddenAt = currentTime();
      } else if (this._hiddenAt !== null) {
        this.pendingSeek = true;
        this._hiddenAt = null;
      }
    };

    if (options.watchVisibility !== false) {
      this._visibilityTarget?.addEventListener(
        'visibilitychange',
        this._visibilityHandler
      );
    }
  }

  start(now = currentTime()) {
    this.reset(now, 0);
    this.running = true;
    return this;
  }

  // The callback receives (fixedDeltaSeconds, currentTick, clock).
  // A callback may return false to stop processing this frame.
  advance(now = currentTime(), step) {
    if (!Number.isFinite(now)) return 0;

    if (!this.running) {
      this.start(now);
      return 0;
    }

    this.now = now;
    this.stepsLastFrame = 0;
    this.discontinuity = false;
    this.interruptedSeconds = 0;

    if (this.paused) {
      this.lastNow = now;
      this.lastDelta = 0;
      this.rawDelta = 0;
      this._frameTime = 0;
      return 0;
    }

    const elapsedMs = Math.max(0, now - this.lastNow);
    this.lastNow = now;

    this.rawDelta = elapsedMs * 0.001;
    this._frameTime = this.rawDelta;

    this.wallSeconds = Math.max(0, (now - this.epoch) * 0.001);
    this.elapsedSeconds = Math.max(
      0,
      (now - this.startTime - this.pausedMs) * 0.001
    );

    updateFrameStats(this.stats, now);

    const interrupted =
      this.pendingSeek || elapsedMs > this.discontinuityMs;

    this.pendingSeek = false;

    if (interrupted) {
      this.discontinuity = true;
      this.discontinuityCount++;
      this.interruptedSeconds = this.rawDelta;
    }

    const accepted = Math.min(this.rawDelta, this.maxFrameTime);
    const excess = Math.max(0, this.rawDelta - accepted);

    this.lastDelta = accepted;
    this.droppedSeconds += excess;

    if (excess > 0) {
      const skipped = Math.floor(excess * this.hz);
      this.skippedTicks += skipped;
      this.stats.skippedTicks += skipped;
      this.discontinuity = true;
    }

    if (this.discontinuity && this.onDiscontinuity) {
      const handled = this.onDiscontinuity({
        now,
        elapsed: this.rawDelta,
        accepted,
        excess,
        tick: this.tick,
        clock: this
      });

      // A director may restore a deterministic checkpoint instead of
      // attempting to simulate a long suspended browser interval.
      if (handled === true) {
        this.accumulator = 0;
        this.lastDelta = 0;
        return 0;
      }
    }

    this.accumulator += accepted;

    const before = currentTime();
    let steps = 0;
    const tolerance = this.dt * 1e-7;

    while (
      this.accumulator + tolerance >= this.dt &&
      steps < this.maxSteps &&
      !this.paused
    ) {
      this.accumulator -= this.dt;
      if (this.accumulator < 0) this.accumulator = 0;

      const tick = this.tick;
      const result = step ? step(this.dt, tick, this) : undefined;

      // setTick/reset may have been called by a checkpoint restoration.
      if (this.tick === tick) this.tick++;

      steps++;

      if (result === false) break;
    }

    if (steps >= this.maxSteps && this.accumulator >= this.dt) {
      const skipped = Math.floor(this.accumulator / this.dt);

      this.accumulator -= skipped * this.dt;
      this.skippedTicks += skipped;
      this.stats.skippedTicks += skipped;
      this.droppedSeconds += skipped * this.dt;
      this.discontinuity = true;
    }

    this.stepsLastFrame = steps;
    this.stats.simulationSteps = steps;
    this.stats.simulationMs = currentTime() - before;

    return steps;
  }

  pause(now = currentTime()) {
    if (!this.running || this.paused) return this;

    this.paused = true;
    this.pauseStart = now;
    this.now = now;
    this.lastNow = now;
    this.lastDelta = 0;
    this.rawDelta = 0;
    this._frameTime = 0;

    return this;
  }

  resume(now = currentTime()) {
    if (!this.running) return this.start(now);
    if (!this.paused) return this;

    this.pausedMs += Math.max(0, now - this.pauseStart);
    this.paused = false;
    this.pauseStart = 0;
    this.now = now;
    this.lastNow = now;

    this.stats.lastNow = now;
    this.stats.windowStart = now;
    this.stats.windowDuration = 0;
    this.stats.windowFrames = 0;

    return this;
  }

  reset(now = currentTime(), tick = 0) {
    this.tick = Math.max(0, Math.floor(tick));
    this.accumulator = 0;
    this.running = true;
    this.paused = false;

    this.now = now;
    this.lastNow = now;
    this.startTime = now - this.tick * this.stepMs;
    this.epoch = now;
    this.pauseStart = 0;
    this.pausedMs = 0;
    this.wallSeconds = 0;
    this.elapsedSeconds = this.tick * this.dt;

    this.stepsLastFrame = 0;
    this.skippedTicks = 0;
    this.droppedSeconds = 0;
    this.lastDelta = 0;
    this.rawDelta = 0;
    this.discontinuity = false;
    this.discontinuityCount = 0;
    this.interruptedSeconds = 0;
    this.pendingSeek = false;
    this._frameTime = 0;

    this.stats.lastNow = now;
    this.stats.windowStart = now;
    this.stats.windowDuration = 0;
    this.stats.windowFrames = 0;

    return this;
  }

  setTick(tick) {
    const nextTick = Math.max(0, Math.floor(tick));

    this.tick = nextTick;
    this.accumulator = 0;
    this.elapsedSeconds = nextTick * this.dt;
    this.startTime = this.now - this.pausedMs - nextTick * this.stepMs;

    return this;
  }

  get alpha() {
    return clamp(this.accumulator / this.dt, 0, 1);
  }

  get seconds() {
    return this.tick * this.dt;
  }

  get frameTime() {
    return this._frameTime;
  }

  destroy() {
    this._visibilityTarget?.removeEventListener(
      'visibilitychange',
      this._visibilityHandler
    );

    this.running = false;
    this.onDiscontinuity = null;
    this._visibilityTarget = null;
  }
}