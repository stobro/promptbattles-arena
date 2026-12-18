// Keyboard input and the Intent format.
//
// An Intent is all a player can ask of Len, whether the player is a person or the autopilot:
//   x         -1..1   walk
//   y         -1..1   climb, positive = up
//   jump      a jump is wanted. Stays true for HERO.jumpBuffer seconds after the key went
//             down, so a jump asked for just before landing still happens. The hero may call
//             consumeJump() once he has taken off.
//   jumpHeld  the key is still down: high jump
//   fire      trigger held
//   special   the Back Crack is wanted, true for one poll
//   slide     a slide is wanted (Down + Jump), buffered like a jump
//   aimY      0..1    how far up he aims
//
// Call poll() once per frame. The object it returns is reused.
// lastTouch is in milliseconds on the clock of performance.now().

import { HERO } from '../data/tuning.js';

const KEYS = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  KeyZ: 'jump',
  KeyY: 'jump',             // where Z lives on a German keyboard
  KeyK: 'jump',
  Space: 'fire',
  KeyX: 'special',
  Enter: 'pause',
  NumpadEnter: 'pause',
};

export function makeIntent() {
  return { x: 0, y: 0, jump: false, jumpHeld: false, fire: false, special: false, slide: false, aimY: 0 };
}

export class Input {
  constructor(target = window) {
    this.target = target;
    this.lastTouch = -Infinity;
    this.onGesture = null;          // called on every key or pointer press, to unlock the sound
    this._intent = makeIntent();
    this._down = new Map();         // key code -> action
    this._tapped = new Set();       // pressed since the last poll, even if already released
    this._sideways = 0;             // the direction pressed last wins
    this._upright = 0;
    this._jumpUntil = -Infinity;
    this._slideUntil = -Infinity;
    this._pause = false;
    this._any = false;

    this._onKeyDown = (event) => this._press(event);
    this._onKeyUp = (event) => this._release(event);
    this._onBlur = () => this._letGo();
    this._onPointer = () => {
      if (this.onGesture) this.onGesture();
    };
    this._onVisibility = () => {
      if (document.hidden) this._letGo();
    };
    target.addEventListener('keydown', this._onKeyDown);
    target.addEventListener('keyup', this._onKeyUp);
    target.addEventListener('pointerdown', this._onPointer);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  // ---------------------------------------------------------------- reading
  poll() {
    const now = performance.now();
    const intent = this._intent;
    const left = this._wants('left');
    const right = this._wants('right');
    const up = this._wants('up');
    const down = this._wants('down');

    intent.x = left && right ? this._sideways : right ? 1 : left ? -1 : 0;
    intent.y = up && down ? this._upright : up ? 1 : down ? -1 : 0;
    intent.aimY = intent.y > 0 ? 1 : 0;
    intent.jump = now <= this._jumpUntil;
    intent.slide = now <= this._slideUntil;
    intent.jumpHeld = this._held('jump');
    intent.fire = this._wants('fire');
    intent.special = this._tapped.has('special');

    this._tapped.clear();
    if (this._down.size > 0) this.lastTouch = now;
    return intent;
  }

  // Seconds since anyone touched the controls. A key that is held counts as touching.
  idleSeconds(nowMs = performance.now()) {
    if (this._down.size > 0) return 0;
    return Math.max(0, (nowMs - this.lastTouch) / 1000);
  }

  consumePause() {
    const was = this._pause;
    this._pause = false;
    return was;
  }

  // True once after any of the game keys was pressed.
  consumeAny() {
    const was = this._any;
    this._any = false;
    return was;
  }

  consumeJump() {
    this._jumpUntil = -Infinity;
    this._slideUntil = -Infinity;
    this._intent.jump = false;
    this._intent.slide = false;
  }

  dispose() {
    this.target.removeEventListener('keydown', this._onKeyDown);
    this.target.removeEventListener('keyup', this._onKeyUp);
    this.target.removeEventListener('pointerdown', this._onPointer);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVisibility);
    this._letGo();
  }

  // ---------------------------------------------------------------- events
  _press(event) {
    if (this.onGesture) this.onGesture();
    const action = KEYS[event.code];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (event.repeat || this._down.has(event.code)) return;

    const now = performance.now();
    this._down.set(event.code, action);
    this._tapped.add(action);
    this._any = true;
    this.lastTouch = now;

    switch (action) {
      case 'left': this._sideways = -1; break;
      case 'right': this._sideways = 1; break;
      case 'up': this._upright = 1; break;
      case 'down': this._upright = -1; break;
      case 'pause': this._pause = true; break;
      case 'jump':
        if (this._held('down')) {
          this._slideUntil = now + HERO.jumpBuffer * 1000;
          this._jumpUntil = -Infinity;
        } else {
          this._jumpUntil = now + HERO.jumpBuffer * 1000;
          this._slideUntil = -Infinity;
        }
        break;
      default:
    }
  }

  _release(event) {
    if (!this._down.delete(event.code)) return;
    event.preventDefault();
    this.lastTouch = performance.now();
  }

  _letGo() {
    this._down.clear();
    this._tapped.clear();
    this._jumpUntil = -Infinity;
    this._slideUntil = -Infinity;
  }

  _held(action) {
    for (const held of this._down.values()) {
      if (held === action) return true;
    }
    return false;
  }

  _wants(action) {
    return this._tapped.has(action) || this._held(action);
  }
}