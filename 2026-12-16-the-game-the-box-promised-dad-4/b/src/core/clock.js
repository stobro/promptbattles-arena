// Time and events.
//
// real / realDt : wall clock in seconds since the first tick. Never slowed, never paused.
//                 The director and the camera operator live here.
// now / dt      : game time. Slow motion, hit-stop and pause act on it.
// steps()       : drives the simulation in steps of FIXED_DT. The leftover of a frame is
//                 played as one shorter step, so motion stays smooth on any display rate
//                 and in deep slow motion. Callbacks must use the dt they are given.

import { clamp, lerp, ease } from './math.js';

export const FIXED_DT = 1 / 120;

const MAX_STEPS = 12;          // catch-up limit per frame
const MAX_FRAME = 0.1;         // longest dt anything is ever asked to digest
const SUSPEND_GAP = 1;         // a longer gap means the tab was asleep, not slow
const MIN_STEP = 0.0004;       // smaller leftovers wait for the next frame
const HITSTOP_SCALE = 0.03;    // nearly frozen, but dt never becomes zero
const SLOWMO_EASE_IN = 0.07;

export class Time {
  constructor() {
    this.paused = false;
    this.reset();
  }

  reset() {
    this.real = 0;
    this.realDt = 0;
    this.now = 0;
    this.dt = 0;
    this.scale = 1;
    this.frame = 0;
    this._last = null;
    this._accumulator = 0;
    this._stop = 0;
    this._slow = null;
    this._slowScale = 1;
  }

  // Call once per animation frame with the timestamp of requestAnimationFrame.
  tick(nowMs) {
    if (this._last === null) this._last = nowMs;
    let raw = (nowMs - this._last) / 1000;
    this._last = nowMs;
    if (!(raw > 0)) raw = 0;
    if (raw > SUSPEND_GAP) raw = 1 / 60;

    this.frame++;
    this.real += raw;
    this.realDt = Math.min(raw, MAX_FRAME);

    if (this.paused) {
      this.dt = 0;
      this.scale = 0;
      return 0;
    }

    this._advanceSlowmo(this.realDt);

    // A hit-stop may end in the middle of a frame; only its share is frozen.
    const stopped = Math.min(this._stop, this.realDt);
    this._stop -= stopped;
    const flowing = this.realDt - stopped;

    this.dt = (stopped * HITSTOP_SCALE + flowing) * this._slowScale;
    this.scale = this.realDt > 0 ? this.dt / this.realDt : this._slowScale;
    this.now += this.dt;
    this._accumulator += this.dt;
    return this.dt;
  }

  // Slow to `scale` for `seconds` of real time, then ease back over `easeOut` seconds.
  slowmo(scale, seconds, easeOut = 0.3) {
    this._slow = {
      from: this._slowScale,
      to: clamp(scale, 0.02, 4),
      seconds: Math.max(0, seconds),
      easeIn: Math.min(SLOWMO_EASE_IN, Math.max(0.0001, seconds * 0.5)),
      easeOut: Math.max(0.0001, easeOut),
      t: 0,
    };
  }

  // End any slow motion now, with a short ease.
  endSlowmo(easeOut = 0.15) {
    if (!this._slow) return;
    this._slow.to = this._slowScale;
    this._slow.t = this._slow.seconds;
    this._slow.easeOut = Math.max(0.0001, easeOut);
  }

  get inSlowmo() {
    return this._slow !== null;
  }

  // Freeze the action for a blink. Overlapping requests do not add up.
  hitstop(seconds) {
    this._stop = Math.max(this._stop, Math.min(seconds, 0.25));
  }

  steps(callback) {
    let count = 0;
    while (this._accumulator >= FIXED_DT && count < MAX_STEPS) {
      this._accumulator -= FIXED_DT;
      count++;
      callback(FIXED_DT);
      if (this.paused) return count;
    }
    if (count >= MAX_STEPS && this._accumulator >= FIXED_DT) {
      // Too far behind: let the debt go instead of spiralling.
      this._accumulator = 0;
      return count;
    }
    if (this._accumulator > MIN_STEP) {
      const rest = this._accumulator;
      this._accumulator = 0;
      count++;
      callback(rest);
    }
    return count;
  }

  _advanceSlowmo(realDt) {
    const s = this._slow;
    if (!s) {
      this._slowScale = 1;
      return;
    }
    s.t += realDt;
    if (s.t < s.easeIn) {
      this._slowScale = lerp(s.from, s.to, ease.outQuad(s.t / s.easeIn));
    } else if (s.t < s.seconds) {
      this._slowScale = s.to;
    } else {
      const k = (s.t - s.seconds) / s.easeOut;
      if (k >= 1) {
        this._slow = null;
        this._slowScale = 1;
      } else {
        this._slowScale = lerp(s.to, 1, ease.inOutCubic(k));
      }
    }
  }
}

export class EventBus {
  constructor() {
    this._listeners = new Map();
  }

  // Returns a function that removes the listener again.
  on(name, fn) {
    let list = this._listeners.get(name);
    if (!list) {
      list = [];
      this._listeners.set(name, list);
    }
    list.push(fn);
    return () => {
      const current = this._listeners.get(name);
      if (!current) return;
      const index = current.indexOf(fn);
      // Copy on write, so removing during emit is safe.
      if (index >= 0) {
        const copy = current.slice();
        copy.splice(index, 1);
        this._listeners.set(name, copy);
      }
    };
  }

  once(name, fn) {
    const off = this.on(name, (payload) => {
      off();
      fn(payload);
    });
    return off;
  }

  emit(name, payload) {
    const list = this._listeners.get(name);
    if (!list) return;
    const count = list.length;
    for (let i = 0; i < count; i++) {
      if (list[i]) list[i](payload);
    }
  }

  clear() {
    this._listeners.clear();
  }
}