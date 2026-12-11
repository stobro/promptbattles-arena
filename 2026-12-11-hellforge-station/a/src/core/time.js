export const TOUR_DURATION = 60;

/**
 * Fixed-step simulation clock. Rendering may run at any rate; gameplay remains
 * deterministic and slow motion changes simulation rate without changing dt.
 */
export class Time {
  constructor(step = 1 / 60) {
    this.step = step;
    this.dt = step;
    this.alpha = 0;
    this.elapsed = 0;
    this.realElapsed = 0;
    this.directorTime = 0;
    this.frame = 0;
    this.scale = 1;
    this.rawDelta = 0;
    this.realDelta = 0;
    this.accumulator = 0;
    this.lastNow = null;
    this.maxDelta = 0.1;
    this.maxSteps = 6;
    this.paused = false;
    this.stepsThisFrame = 0;
    this.droppedSteps = 0;
  }

  advance(now = performance.now()) {
    if (this.lastNow === null) {
      this.lastNow = now;
      this.rawDelta = 0;
      this.realDelta = 0;
      this.stepsThisFrame = 0;
      this.frame++;
      return this;
    }

    this.rawDelta = Math.max(0, (now - this.lastNow) / 1000);
    this.lastNow = now;
    this.realDelta = Math.min(this.rawDelta, this.maxDelta);
    this.stepsThisFrame = 0;
    this.frame++;

    if (this.paused) {
      this.alpha = this.accumulator / this.step;
      return this;
    }

    this.realElapsed += this.realDelta;
    this.directorTime = (this.directorTime + this.realDelta) % TOUR_DURATION;
    this.accumulator += this.realDelta * this.scale;

    const availableSteps = Math.floor(this.accumulator / this.step);
    if (availableSteps > this.maxSteps) {
      const retained = this.step * this.maxSteps;
      this.droppedSteps += availableSteps - this.maxSteps;
      this.accumulator = retained + (this.accumulator % this.step);
    }

    this.alpha = Math.min(1, this.accumulator / this.step);
    return this;
  }

  consumeStep() {
    if (this.paused || this.accumulator + 1e-10 < this.step) return false;
    this.accumulator -= this.step;
    if (this.accumulator < 0) this.accumulator = 0;
    this.elapsed += this.step;
    this.stepsThisFrame++;
    this.alpha = Math.min(1, this.accumulator / this.step);
    return true;
  }

  setScale(scale) {
    this.scale = Math.max(0, Math.min(4, scale));
    return this;
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    this.lastNow = null;
    return this;
  }

  resetDirector(time = 0) {
    this.directorTime = ((time % TOUR_DURATION) + TOUR_DURATION) % TOUR_DURATION;
    return this;
  }

  reset() {
    this.alpha = 0;
    this.elapsed = 0;
    this.realElapsed = 0;
    this.directorTime = 0;
    this.frame = 0;
    this.rawDelta = 0;
    this.realDelta = 0;
    this.accumulator = 0;
    this.lastNow = null;
    this.stepsThisFrame = 0;
    this.droppedSteps = 0;
    this.scale = 1;
    this.paused = false;
  }
}