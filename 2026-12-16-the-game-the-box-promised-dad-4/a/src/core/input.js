// HOME BY SIX — keyboard input and the virtual pad of the autopilot.
//
// Mapping: arrows or WASD move and climb, Z or K jumps, Space fires, X special, Enter pauses.
//
// state.x / state.y are -1, 0 or 1 (y = +1 is up). The *Pressed flags are edge flags that latch
// when poll() sees a new press and stay set until clearEdges() is called, so a press is never
// lost on a frame that runs zero fixed steps (slow motion) and never read twice:
//   input.poll();                         // once per frame
//   for each fixed step { game.fixedUpdate(dt); input.clearEdges(); }
// pausePressed is read per frame through consumePause().

const ACTIONS = ['left', 'right', 'up', 'down', 'jump', 'fire', 'special', 'pause'];

const CODE_MAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  KeyZ: 'jump', KeyK: 'jump',
  Space: 'fire',
  KeyX: 'special',
  Enter: 'pause', NumpadEnter: 'pause'
};

// Fallback for browsers or layouts that do not report event.code.
const KEY_MAP = {
  arrowleft: 'left', a: 'left',
  arrowright: 'right', d: 'right',
  arrowup: 'up', w: 'up',
  arrowdown: 'down', s: 'down',
  z: 'jump', k: 'jump',
  ' ': 'fire', spacebar: 'fire',
  x: 'special',
  enter: 'pause'
};

function actionOf(e) {
  if (e.code && CODE_MAP[e.code]) return CODE_MAP[e.code];
  const k = typeof e.key === 'string' ? e.key.toLowerCase() : '';
  return KEY_MAP[k] || null;
}

function idOf(e) {
  return e.code || 'key:' + (typeof e.key === 'string' ? e.key.toLowerCase() : '?');
}

function blankActions() {
  const o = {};
  for (let i = 0; i < ACTIONS.length; i++) o[ACTIONS[i]] = false;
  return o;
}

export function makePad() {
  return { x: 0, y: 0, jump: false, fire: false, special: false };
}

export class Input {
  constructor(target = window) {
    this.target = target;
    this.enabled = true;
    this.state = {
      x: 0, y: 0,
      left: false, right: false, up: false, down: false,
      jump: false, fire: false, special: false, pause: false,
      jumpPressed: false, firePressed: false, specialPressed: false, pausePressed: false,
      upPressed: false, downPressed: false
    };
    this._down = new Map();          // physical key id -> action
    this._held = blankActions();     // keyboard: held right now
    this._tap = blankActions();      // keyboard: went down since the last poll (catches quick taps)
    this._prev = { jump: false, fire: false, special: false, pause: false, up: false, down: false };
    this._virtual = null;
    this._humanFns = [];
    this._gestureFns = [];
    this._audio = null;
    this._lastHumanMs = -Infinity;

    this._onKeyDown = (e) => this._keyDown(e);
    this._onKeyUp = (e) => this._keyUp(e);
    this._onBlur = () => this._releaseAll();
    this._onPointer = () => this._gesture();
    this._onVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) this._releaseAll();
    };

    target.addEventListener('keydown', this._onKeyDown, { passive: false });
    target.addEventListener('keyup', this._onKeyUp, { passive: false });
    target.addEventListener('blur', this._onBlur);
    target.addEventListener('pointerdown', this._onPointer, { passive: true });
    target.addEventListener('touchstart', this._onPointer, { passive: true });
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this._onVisibility);
  }

  // ---------------------------------------------------------------- events
  _keyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const action = actionOf(e);
    if (!action) return;
    e.preventDefault();                       // game keys never scroll the page
    this._gesture();
    if (!e.repeat) {
      this._down.set(idOf(e), action);
      this._tap[action] = true;
      this._refreshHeld();
    }
    this._lastHumanMs = performance.now();
    if (!e.repeat) {
      for (let i = 0; i < this._humanFns.length; i++) {
        try {
          this._humanFns[i](action);
        } catch (err) {
          console.error('[input] onHuman callback failed:', err);
        }
      }
    }
  }

  _keyUp(e) {
    const action = actionOf(e);
    if (!action) return;
    e.preventDefault();
    this._down.delete(idOf(e));
    this._refreshHeld();
  }

  _refreshHeld() {
    const held = this._held;
    for (let i = 0; i < ACTIONS.length; i++) held[ACTIONS[i]] = false;
    this._down.forEach((action) => {
      held[action] = true;
    });
  }

  _releaseAll() {
    this._down.clear();
    this._refreshHeld();
    for (let i = 0; i < ACTIONS.length; i++) this._tap[ACTIONS[i]] = false;
  }

  // Any key or pointer press: the moment browsers allow audio to start.
  _gesture() {
    if (this._audio && typeof this._audio.resume === 'function') {
      try {
        this._audio.resume();
      } catch (err) {
        /* audio is optional */
      }
    }
    for (let i = 0; i < this._gestureFns.length; i++) {
      try {
        this._gestureFns[i]();
      } catch (err) {
        console.error('[input] onGesture callback failed:', err);
      }
    }
  }

  // ---------------------------------------------------------------- per frame
  // Merges the keyboard, or the virtual pad when one is set, into state. Call once per frame.
  poll() {
    const s = this.state;
    const held = this._held;
    const tap = this._tap;
    const kb = (a) => held[a] || tap[a];
    let left, right, up, down, jump, fire, special;

    let anyKey = false;
    for (let i = 0; i < ACTIONS.length; i++) {
      if (held[ACTIONS[i]]) {
        anyKey = true;
        break;
      }
    }
    if (anyKey) this._lastHumanMs = performance.now();   // holding a key counts as touching the controls

    const pad = this._virtual;
    if (pad && this.enabled) {
      left = pad.x < -0.3;
      right = pad.x > 0.3;
      up = pad.y > 0.3;
      down = pad.y < -0.3;
      jump = !!pad.jump;
      fire = !!pad.fire;
      special = !!pad.special;
    } else if (this.enabled) {
      left = kb('left');
      right = kb('right');
      up = kb('up');
      down = kb('down');
      jump = kb('jump');
      fire = kb('fire');
      special = kb('special');
    } else {
      left = right = up = down = jump = fire = special = false;
    }
    const pause = kb('pause');                           // pause is always the human's

    s.left = left;
    s.right = right;
    s.up = up;
    s.down = down;
    s.x = (right ? 1 : 0) - (left ? 1 : 0);
    s.y = (up ? 1 : 0) - (down ? 1 : 0);
    s.jump = jump;
    s.fire = fire;
    s.special = special;
    s.pause = pause;

    const p = this._prev;
    if (jump && !p.jump) s.jumpPressed = true;
    if (fire && !p.fire) s.firePressed = true;
    if (special && !p.special) s.specialPressed = true;
    if (pause && !p.pause) s.pausePressed = true;
    if (up && !p.up) s.upPressed = true;
    if (down && !p.down) s.downPressed = true;
    p.jump = jump;
    p.fire = fire;
    p.special = special;
    p.pause = pause;
    p.up = up;
    p.down = down;

    for (let i = 0; i < ACTIONS.length; i++) tap[ACTIONS[i]] = false;
    return s;
  }

  // Call after each fixed step so that a press is acted on exactly once.
  clearEdges() {
    const s = this.state;
    s.jumpPressed = false;
    s.firePressed = false;
    s.specialPressed = false;
    s.upPressed = false;
    s.downPressed = false;
  }

  // True once per Enter press. Read per frame, because a paused game runs no fixed steps.
  consumePause() {
    if (!this.state.pausePressed) return false;
    this.state.pausePressed = false;
    return true;
  }

  // ---------------------------------------------------------------- virtual pad
  // Pass a pad from makePad() to let the autopilot drive; pass null to hand back to the keyboard.
  setVirtual(padOrNull) {
    const next = padOrNull || null;
    if (next === this._virtual) return;
    this._virtual = next;
    // no phantom presses from the hand-over itself
    const p = this._prev;
    const held = this._held;
    if (next) {
      p.jump = !!next.jump;
      p.fire = !!next.fire;
      p.special = !!next.special;
      p.up = next.y > 0.3;
      p.down = next.y < -0.3;
    } else {
      p.jump = held.jump;
      p.fire = held.fire;
      p.special = held.special;
      p.up = held.up;
      p.down = held.down;
    }
    this.clearEdges();
  }

  get isVirtual() {
    return this._virtual !== null;
  }

  // ---------------------------------------------------------------- human activity
  // Seconds since a game key was last pressed or held (Infinity if never). The wall clock is
  // always used, so the optional argument cannot mix time bases; it is accepted for symmetry.
  idleSeconds(nowSec) {
    void nowSec;
    if (this._lastHumanMs === -Infinity) return Infinity;
    return (performance.now() - this._lastHumanMs) / 1000;
  }

  // fn(action) is called inside the key event for every new press of a game key.
  onHuman(fn) {
    this._humanFns.push(fn);
    return () => {
      const i = this._humanFns.indexOf(fn);
      if (i >= 0) this._humanFns.splice(i, 1);
    };
  }

  // fn() is called inside any key or pointer press (a user gesture; does not end director mode).
  onGesture(fn) {
    this._gestureFns.push(fn);
    return () => {
      const i = this._gestureFns.indexOf(fn);
      if (i >= 0) this._gestureFns.splice(i, 1);
    };
  }

  // The audio engine is resumed on the first key or pointer press.
  attachAudio(audioEngine) {
    this._audio = audioEngine;
  }

  dispose() {
    const t = this.target;
    t.removeEventListener('keydown', this._onKeyDown);
    t.removeEventListener('keyup', this._onKeyUp);
    t.removeEventListener('blur', this._onBlur);
    t.removeEventListener('pointerdown', this._onPointer);
    t.removeEventListener('touchstart', this._onPointer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this._onVisibility);
    this._humanFns.length = 0;
    this._gestureFns.length = 0;
  }
}