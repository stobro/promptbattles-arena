import { clamp } from './math.js';
import { CLOCK, HERO } from '../data/tuning.js';

export const KEY_BINDINGS = Object.freeze({
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  KeyZ: 'jump',
  Space: 'jump',
  KeyX: 'fire',
  KeyJ: 'fire',
  Enter: 'pause',
  NumpadEnter: 'pause'
});

const ACTIONS = Object.freeze([
  'left',
  'right',
  'up',
  'down',
  'jump',
  'fire',
  'pause'
]);

const CODE_FALLBACKS = Object.freeze({
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  a: 'KeyA',
  A: 'KeyA',
  d: 'KeyD',
  D: 'KeyD',
  w: 'KeyW',
  W: 'KeyW',
  s: 'KeyS',
  S: 'KeyS',
  z: 'KeyZ',
  Z: 'KeyZ',
  x: 'KeyX',
  X: 'KeyX',
  j: 'KeyJ',
  J: 'KeyJ',
  ' ': 'Space',
  Spacebar: 'Space',
  Enter: 'Enter'
});

function nowMs() {
  return typeof performance !== 'undefined'
    ? performance.now()
    : Date.now();
}

function createActionMap(initial = false) {
  const map = Object.create(null);
  for (const action of ACTIONS) map[action] = initial;
  return map;
}

function eventCode(event) {
  return KEY_BINDINGS[event.code]
    ? event.code
    : CODE_FALLBACKS[event.key] ?? event.code;
}

function isEditableTarget(target) {
  if (!target) return false;

  const name = target.tagName?.toLowerCase();

  return target.isContentEditable ||
    name === 'input' ||
    name === 'textarea' ||
    name === 'select';
}

// Player input and director input use the same command layout.
// Held flags remain true for as long as an action is held.
// Pressed/released flags last for one simulation tick.
export function createCommand() {
  return {
    tick: 0,
    move: 0,
    moveX: 0,
    moveY: 0,
    left: false,
    right: false,
    up: false,
    down: false,
    crouch: false,
    crouchPressed: false,
    crouchReleased: false,
    jump: false,
    jumpHeld: false,
    jumpPressed: false,
    jumpReleased: false,
    jumpBuffered: false,
    jumpBufferTicks: 0,
    fire: false,
    fireHeld: false,
    firePressed: false,
    fireReleased: false,
    aimUp: false,
    aimDown: false,
    aimX: 0,
    aimY: 0,
    aimAngle: null,
    targetId: null,
    pause: false,
    active: false,
    source: 'player'
  };
}

export function clearCommand(command) {
  command.tick = 0;
  command.move = 0;
  command.moveX = 0;
  command.moveY = 0;
  command.left = false;
  command.right = false;
  command.up = false;
  command.down = false;
  command.crouch = false;
  command.crouchPressed = false;
  command.crouchReleased = false;
  command.jump = false;
  command.jumpHeld = false;
  command.jumpPressed = false;
  command.jumpReleased = false;
  command.jumpBuffered = false;
  command.jumpBufferTicks = 0;
  command.fire = false;
  command.fireHeld = false;
  command.firePressed = false;
  command.fireReleased = false;
  command.aimUp = false;
  command.aimDown = false;
  command.aimX = 0;
  command.aimY = 0;
  command.aimAngle = null;
  command.targetId = null;
  command.pause = false;
  command.active = false;
  command.source = 'player';

  return command;
}

export function copyCommand(destination, source) {
  clearCommand(destination);

  if (!source) return destination;

  for (const key of Object.keys(destination)) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      destination[key] = source[key];
    }
  }

  const movement = source.moveX ?? source.move ?? 0;
  destination.moveX = clamp(movement, -1, 1);
  destination.move = destination.moveX;
  destination.moveY = clamp(source.moveY ?? 0, -1, 1);

  return destination;
}

export class Input {
  constructor(target = typeof window !== 'undefined' ? window : null) {
    this.target = target;
    this.document = target?.document ??
      target?.ownerDocument ??
      (typeof document !== 'undefined' ? document : null);

    this.attached = false;
    this.enabled = true;

    this.keys = new Set();
    this.held = createActionMap();
    this.pressed = createActionMap();
    this.released = createActionMap();
    this.counts = createActionMap(0);

    this.command = createCommand();
    this.lastTick = -1;
    this.lastSampleTick = -1;

    this.lastInputTime = -Infinity;
    this.lastGestureTime = -Infinity;
    this.lastKeyDownTime = -Infinity;
    this.lastKeyUpTime = -Infinity;

    this.activitySerial = 0;
    this.gestureSerial = 0;

    this._activity = false;
    this._pausePending = false;
    this._gesturePending = false;
    this._gestureEvent = null;
    this._gestureCallbacks = new Set();

    this._jumpBufferLength = Math.max(
      1,
      Math.ceil(HERO.jumpBuffer * CLOCK.hz)
    );

    this._jumpBufferUntil = -1;
    this._jumpPending = false;
    this._lastJumpPressTick = -1;

    this._onKeyDown = event => this._handleKeyDown(event);
    this._onKeyUp = event => this._handleKeyUp(event);
    this._onBlur = () => this.releaseAll();
    this._onVisibility = () => {
      if (this.document?.hidden) this.releaseAll();
    };

    this._onPointerDown = event => {
      this._recordGesture(event);
    };

    this._listenerOptions = { passive: false };
  }

  attach() {
    if (this.attached || !this.target?.addEventListener) return this;

    this.target.addEventListener(
      'keydown',
      this._onKeyDown,
      this._listenerOptions
    );

    this.target.addEventListener(
      'keyup',
      this._onKeyUp,
      this._listenerOptions
    );

    this.target.addEventListener('blur', this._onBlur);

    this.target.addEventListener(
      'pointerdown',
      this._onPointerDown,
      { passive: true }
    );

    this.document?.addEventListener(
      'visibilitychange',
      this._onVisibility
    );

    this.attached = true;
    return this;
  }

  detach() {
    if (!this.attached) return this;

    this.target?.removeEventListener(
      'keydown',
      this._onKeyDown,
      this._listenerOptions
    );

    this.target?.removeEventListener(
      'keyup',
      this._onKeyUp,
      this._listenerOptions
    );

    this.target?.removeEventListener('blur', this._onBlur);
    this.target?.removeEventListener('pointerdown', this._onPointerDown);

    this.document?.removeEventListener(
      'visibilitychange',
      this._onVisibility
    );

    this.attached = false;
    this.releaseAll();

    return this;
  }

  _recordGesture(event) {
    this.lastGestureTime = nowMs();
    this.gestureSerial++;
    this._gesturePending = true;
    this._gestureEvent = event;

    // AudioContext.resume() must be called directly in the browser's
    // trusted gesture callback, rather than in the next animation frame.
    for (const callback of this._gestureCallbacks) {
      try {
        const result = callback(event);
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      } catch (error) {
        console.error('Input gesture callback failed:', error);
      }
    }
  }

  _recordActivity(time) {
    this.lastInputTime = time;
    this._activity = true;
    this.activitySerial++;
  }

  _handleKeyDown(event) {
    if (!this.enabled) return;
    if (event.defaultPrevented || event.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;

    const code = eventCode(event);
    const action = KEY_BINDINGS[code];

    if (!action) return;

    if (event.cancelable) event.preventDefault();

    // Keyboard repeat is not another jump, shot edge or pause request.
    if (event.repeat || this.keys.has(code)) return;

    const time = nowMs();

    this._recordGesture(event);
    this._recordActivity(time);

    this.lastKeyDownTime = time;
    this.keys.add(code);

    const previouslyHeld = this.counts[action] > 0;
    this.counts[action]++;
    this.held[action] = true;

    if (previouslyHeld) return;

    this.pressed[action] = true;

    if (action === 'pause') {
      this._pausePending = true;
    } else if (action === 'jump') {
      this._jumpPending = true;
    }
  }

  _handleKeyUp(event) {
    const code = eventCode(event);
    const action = KEY_BINDINGS[code];

    if (!action || !this.keys.has(code)) return;

    if (event.cancelable) event.preventDefault();

    const time = nowMs();

    this.keys.delete(code);
    this.lastKeyUpTime = time;
    this._recordActivity(time);

    this.counts[action] = Math.max(0, this.counts[action] - 1);

    if (this.counts[action] === 0) {
      this.held[action] = false;
      this.released[action] = true;
    }
  }

  sample(tick = this.lastTick + 1) {
    tick = Number.isFinite(tick) ? Math.floor(tick) : this.lastTick + 1;

    // Sampling twice for a single tick must not consume edges twice.
    if (tick === this.lastSampleTick) return this.command;

    if (tick < this.lastTick) {
      this._jumpBufferUntil = -1;
      this._lastJumpPressTick = -1;
    }

    this.lastTick = tick;
    this.lastSampleTick = tick;

    const command = clearCommand(this.command);
    command.tick = tick;

    if (!this.enabled) return command;

    if (this._jumpPending) {
      this._lastJumpPressTick = tick;
      this._jumpBufferUntil = tick + this._jumpBufferLength - 1;
      this._jumpPending = false;
    }

    const held = this.held;
    const pressed = this.pressed;
    const released = this.released;

    command.left = held.left;
    command.right = held.right;
    command.up = held.up;
    command.down = held.down;

    command.moveX = Number(held.right) - Number(held.left);
    command.moveY = Number(held.down) - Number(held.up);
    command.move = command.moveX;

    command.crouch = held.down;
    command.crouchPressed = pressed.down;
    command.crouchReleased = released.down;

    command.jump = held.jump;
    command.jumpHeld = held.jump;
    command.jumpPressed = pressed.jump;
    command.jumpReleased = released.jump;

    command.jumpBufferTicks = Math.max(
      0,
      this._jumpBufferUntil - tick + 1
    );

    command.jumpBuffered = command.jumpBufferTicks > 0;

    command.fire = held.fire;
    command.fireHeld = held.fire;
    command.firePressed = pressed.fire;
    command.fireReleased = released.fire;

    command.aimUp = held.up && !held.down;
    command.aimDown = held.down && !held.up;
    command.aimX = command.moveX;
    command.aimY = command.aimUp ? -1 : 0;
    command.pause = pressed.pause;

    command.active =
      this.keys.size > 0 ||
      this._activity ||
      pressed.jump ||
      pressed.fire ||
      pressed.pause;

    for (const action of ACTIONS) {
      pressed[action] = false;
      released[action] = false;
    }

    this._activity = false;

    return command;
  }

  consumePause() {
    const pending = this._pausePending;
    this._pausePending = false;
    return pending;
  }

  consumeGesture() {
    const pending = this._gesturePending;
    this._gesturePending = false;
    this._gestureEvent = null;
    return pending;
  }

  idleSeconds(now = nowMs()) {
    // Holding a control is continuing activity even when browser key
    // repeat is disabled or the operating system stops emitting events.
    if (this.keys.size > 0) return 0;

    if (!Number.isFinite(this.lastInputTime)) return Infinity;

    return Math.max(0, (now - this.lastInputTime) * 0.001);
  }

  hasActivity() {
    return this._activity || this.keys.size > 0 || this._pausePending;
  }

  releaseAll() {
    const hadKeys = this.keys.size > 0;

    this.keys.clear();

    for (const action of ACTIONS) {
      this.held[action] = false;
      this.pressed[action] = false;
      this.released[action] = false;
      this.counts[action] = 0;
    }

    this._pausePending = false;
    this._jumpPending = false;
    this._jumpBufferUntil = -1;
    this._lastJumpPressTick = -1;
    this._activity = false;
    this.lastSampleTick = -1;

    if (hadKeys) {
      this.lastInputTime = nowMs();
      this.lastKeyUpTime = this.lastInputTime;
    }

    clearCommand(this.command);

    return this;
  }

  onGesture(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('Input.onGesture expects a function');
    }

    this._gestureCallbacks.add(callback);

    return () => {
      this._gestureCallbacks.delete(callback);
    };
  }

  destroy() {
    this.detach();
    this.releaseAll();
    this._gestureCallbacks.clear();
    this._gestureEvent = null;
    this._gesturePending = false;
    this.target = null;
    this.document = null;
    this.enabled = false;
  }
}