export const ACTIONS = Object.freeze({
  FORWARD: 'forward',
  BACKWARD: 'backward',
  LEFT: 'left',
  RIGHT: 'right',
  SPRINT: 'sprint',
  JUMP: 'jump',
  DASH: 'dash',
  FIRE: 'fire',
  ALT_FIRE: 'altFire',
  RELOAD: 'reload',
  INTERACT: 'interact',
  WEAPON_1: 'weapon1',
  WEAPON_2: 'weapon2',
  WEAPON_3: 'weapon3',
  WEAPON_4: 'weapon4',
  NEXT_WEAPON: 'nextWeapon',
  PREVIOUS_WEAPON: 'previousWeapon',
  TOGGLE_DIRECTOR: 'toggleDirector',
  RESTART: 'restart',
  PAUSE: 'pause'
});

const KEY_ACTIONS = Object.freeze({
  KeyW: ACTIONS.FORWARD,
  ArrowUp: ACTIONS.FORWARD,
  KeyS: ACTIONS.BACKWARD,
  ArrowDown: ACTIONS.BACKWARD,
  KeyA: ACTIONS.LEFT,
  ArrowLeft: ACTIONS.LEFT,
  KeyD: ACTIONS.RIGHT,
  ArrowRight: ACTIONS.RIGHT,
  ShiftLeft: ACTIONS.SPRINT,
  ShiftRight: ACTIONS.SPRINT,
  Space: ACTIONS.JUMP,
  KeyQ: ACTIONS.DASH,
  AltLeft: ACTIONS.DASH,
  AltRight: ACTIONS.DASH,
  KeyR: ACTIONS.RELOAD,
  KeyE: ACTIONS.INTERACT,
  Digit1: ACTIONS.WEAPON_1,
  Digit2: ACTIONS.WEAPON_2,
  Digit3: ACTIONS.WEAPON_3,
  Digit4: ACTIONS.WEAPON_4,
  Numpad1: ACTIONS.WEAPON_1,
  Numpad2: ACTIONS.WEAPON_2,
  Numpad3: ACTIONS.WEAPON_3,
  Numpad4: ACTIONS.WEAPON_4,
  F1: ACTIONS.TOGGLE_DIRECTOR,
  KeyP: ACTIONS.TOGGLE_DIRECTOR,
  F2: ACTIONS.RESTART,
  Escape: ACTIONS.PAUSE
});

const WEAPON_ACTIONS = Object.freeze({
  [ACTIONS.WEAPON_1]: 'shotgun',
  [ACTIONS.WEAPON_2]: 'plasma',
  [ACTIONS.WEAPON_3]: 'rocket',
  [ACTIONS.WEAPON_4]: 'chainsaw'
});

const PREVENT_DEFAULT = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'AltLeft',
  'AltRight',
  'F1',
  'F2'
]);

/**
 * Input is collected independently of the fixed simulation clock. Edge actions
 * remain consumable during every catch-up step in a render frame, while mouse
 * deltas are returned exactly once.
 */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.document = canvas?.ownerDocument || document;
    this.window = this.document.defaultView || window;
    this.enabled = true;
    this.attached = false;
    this.pointerLocked = false;
    this.pointerLockOnClick = true;
    this.firstGestureSeen = false;
    this.onFirstGesture = null;
    this.onPointerLockChange = null;

    this.keys = new Set();
    this.buttons = new Set();
    this.held = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.lookX = 0;
    this.lookY = 0;
    this.wheel = 0;
    this.weaponRequest = null;
    this.lastInputTime = 0;

    this.state = {
      enabled: true,
      forward: false,
      backward: false,
      left: false,
      right: false,
      moveX: 0,
      moveY: 0,
      sprint: false,
      jump: false,
      jumpPressed: false,
      dash: false,
      dashPressed: false,
      fire: false,
      firePressed: false,
      altFire: false,
      altFirePressed: false,
      reload: false,
      reloadPressed: false,
      interact: false,
      interactPressed: false,
      lookX: 0,
      lookY: 0,
      mouseX: 0,
      mouseY: 0,
      wheel: 0,
      weapon: null,
      weaponDelta: 0,
      pointerLocked: false,
      held: this.held,
      pressed: this.pressed
    };

    this.handlers = {
      keydown: event => this.onKeyDown(event),
      keyup: event => this.onKeyUp(event),
      mousedown: event => this.onMouseDown(event),
      mouseup: event => this.onMouseUp(event),
      mousemove: event => this.onMouseMove(event),
      wheel: event => this.onWheel(event),
      contextmenu: event => event.preventDefault(),
      blur: () => this.releaseAll(),
      pointerlockchange: () => this.onPointerLockChangeInternal(),
      pointerlockerror: () => {
        this.pointerLocked = false;
      },
      visibilitychange: () => {
        if (this.document.hidden) this.releaseAll();
      }
    };
  }

  attach() {
    if (this.attached) return this;
    this.attached = true;
    this.window.addEventListener('keydown', this.handlers.keydown, { passive: false });
    this.window.addEventListener('keyup', this.handlers.keyup, { passive: false });
    this.window.addEventListener('blur', this.handlers.blur);
    this.document.addEventListener('visibilitychange', this.handlers.visibilitychange);
    this.document.addEventListener('pointerlockchange', this.handlers.pointerlockchange);
    this.document.addEventListener('pointerlockerror', this.handlers.pointerlockerror);
    this.document.addEventListener('mousemove', this.handlers.mousemove);
    this.document.addEventListener('mouseup', this.handlers.mouseup);
    this.canvas.addEventListener('mousedown', this.handlers.mousedown);
    this.canvas.addEventListener('wheel', this.handlers.wheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.handlers.contextmenu);
    return this;
  }

  beginFrame() {
    // Pressed/released sets are deliberately retained until endFrame so that a
    // frame containing multiple fixed steps cannot lose a jump or weapon key.
    this.lastInputTime = performance.now() * 0.001;
  }

  snapshot() {
    const enabled = this.enabled;
    const down = action => enabled && this.held.has(action);
    const edge = action => enabled && this.pressed.has(action);
    const state = this.state;

    state.enabled = enabled;
    state.forward = down(ACTIONS.FORWARD);
    state.backward = down(ACTIONS.BACKWARD);
    state.left = down(ACTIONS.LEFT);
    state.right = down(ACTIONS.RIGHT);
    state.moveX = Number(state.right) - Number(state.left);
    state.moveY = Number(state.forward) - Number(state.backward);
    state.sprint = down(ACTIONS.SPRINT);
    state.jump = down(ACTIONS.JUMP);
    state.jumpPressed = edge(ACTIONS.JUMP);
    state.dash = down(ACTIONS.DASH);
    state.dashPressed = edge(ACTIONS.DASH);
    state.fire = down(ACTIONS.FIRE);
    state.firePressed = edge(ACTIONS.FIRE);
    state.altFire = down(ACTIONS.ALT_FIRE);
    state.altFirePressed = edge(ACTIONS.ALT_FIRE);
    state.reload = down(ACTIONS.RELOAD);
    state.reloadPressed = edge(ACTIONS.RELOAD);
    state.interact = down(ACTIONS.INTERACT);
    state.interactPressed = edge(ACTIONS.INTERACT);
    state.lookX = enabled ? this.lookX : 0;
    state.lookY = enabled ? this.lookY : 0;
    state.mouseX = state.lookX;
    state.mouseY = state.lookY;
    state.wheel = enabled ? this.wheel : 0;
    state.weaponDelta = Math.sign(state.wheel);
    state.weapon = enabled ? this.weaponRequest : null;
    state.pointerLocked = this.pointerLocked;

    this.lookX = 0;
    this.lookY = 0;
    this.wheel = 0;
    this.weaponRequest = null;
    return state;
  }

  consume(action) {
    if (action === 'weapon') {
      const weapon = this.weaponRequest;
      this.weaponRequest = null;
      return weapon;
    }
    if (!this.pressed.has(action)) return false;
    this.pressed.delete(action);
    return true;
  }

  isDown(action) {
    return this.enabled && this.held.has(action);
  }

  wasReleased(action) {
    return this.released.has(action);
  }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.lookX = 0;
    this.lookY = 0;
    this.wheel = 0;
    this.weaponRequest = null;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.state.enabled = this.enabled;
    if (!this.enabled) this.releaseAll();
    return this;
  }

  requestPointerLock() {
    if (!this.canvas?.requestPointerLock) return Promise.resolve(false);
    try {
      const result = this.canvas.requestPointerLock({ unadjustedMovement: true });
      if (result?.catch) {
        return result.catch(() => {
          try {
            const fallback = this.canvas.requestPointerLock();
            return fallback?.then ? fallback.then(() => true).catch(() => false) : true;
          } catch {
            return false;
          }
        }).then(() => true);
      }
      return Promise.resolve(true);
    } catch {
      try {
        this.canvas.requestPointerLock();
        return Promise.resolve(true);
      } catch {
        return Promise.resolve(false);
      }
    }
  }

  exitPointerLock() {
    if (this.document.pointerLockElement && this.document.exitPointerLock) {
      this.document.exitPointerLock();
    }
  }

  signalGesture() {
    if (this.firstGestureSeen) return;
    this.firstGestureSeen = true;
    try {
      this.onFirstGesture?.();
    } catch (error) {
      console.error('First-gesture callback failed', error);
    }
    const EventConstructor = this.window.CustomEvent || CustomEvent;
    this.canvas.dispatchEvent(new EventConstructor('input:firstgesture', { bubbles: true }));
    this.window.dispatchEvent(new EventConstructor('hellforge:first-gesture'));
  }

  onKeyDown(event) {
    this.signalGesture();
    const action = KEY_ACTIONS[event.code];
    if (PREVENT_DEFAULT.has(event.code)) event.preventDefault();
    if (!action || event.repeat) return;

    if (action === ACTIONS.TOGGLE_DIRECTOR || action === ACTIONS.RESTART || action === ACTIONS.PAUSE) {
      this.pressed.add(action);
      return;
    }
    if (!this.enabled) return;

    this.keys.add(event.code);
    if (!this.held.has(action)) this.pressed.add(action);
    this.held.add(action);

    const weapon = WEAPON_ACTIONS[action];
    if (weapon) this.weaponRequest = weapon;
  }

  onKeyUp(event) {
    const action = KEY_ACTIONS[event.code];
    this.keys.delete(event.code);
    if (!action) return;
    if (this.held.delete(action)) this.released.add(action);

    // Multiple physical keys can map to one action.
    if (action === ACTIONS.FORWARD && (this.keys.has('KeyW') || this.keys.has('ArrowUp'))) this.held.add(action);
    if (action === ACTIONS.BACKWARD && (this.keys.has('KeyS') || this.keys.has('ArrowDown'))) this.held.add(action);
    if (action === ACTIONS.LEFT && (this.keys.has('KeyA') || this.keys.has('ArrowLeft'))) this.held.add(action);
    if (action === ACTIONS.RIGHT && (this.keys.has('KeyD') || this.keys.has('ArrowRight'))) this.held.add(action);
    if (action === ACTIONS.SPRINT && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'))) this.held.add(action);
  }

  onMouseDown(event) {
    this.signalGesture();
    this.canvas.focus?.({ preventScroll: true });
    const action = event.button === 0 ? ACTIONS.FIRE : event.button === 2 ? ACTIONS.ALT_FIRE : null;
    if (action && this.enabled) {
      this.buttons.add(event.button);
      if (!this.held.has(action)) this.pressed.add(action);
      this.held.add(action);
    }
    if (this.enabled && this.pointerLockOnClick && this.document.pointerLockElement !== this.canvas) {
      this.requestPointerLock();
    }
    event.preventDefault();
  }

  onMouseUp(event) {
    this.buttons.delete(event.button);
    const action = event.button === 0 ? ACTIONS.FIRE : event.button === 2 ? ACTIONS.ALT_FIRE : null;
    if (action && this.held.delete(action)) this.released.add(action);
  }

  onMouseMove(event) {
    if (!this.enabled) return;
    if (this.document.pointerLockElement === this.canvas) {
      this.lookX += event.movementX || 0;
      this.lookY += event.movementY || 0;
    }
  }

  onWheel(event) {
    if (!this.enabled) return;
    event.preventDefault();
    this.signalGesture();
    const direction = Math.sign(event.deltaY);
    if (!direction) return;
    this.wheel += direction;
    const action = direction > 0 ? ACTIONS.NEXT_WEAPON : ACTIONS.PREVIOUS_WEAPON;
    this.pressed.add(action);
  }

  onPointerLockChangeInternal() {
    this.pointerLocked = this.document.pointerLockElement === this.canvas;
    if (!this.pointerLocked) {
      this.buttons.clear();
      this.held.delete(ACTIONS.FIRE);
      this.held.delete(ACTIONS.ALT_FIRE);
    }
    try {
      this.onPointerLockChange?.(this.pointerLocked);
    } catch (error) {
      console.error('Pointer-lock callback failed', error);
    }
  }

  releaseAll() {
    for (const action of this.held) this.released.add(action);
    this.keys.clear();
    this.buttons.clear();
    this.held.clear();
    this.lookX = 0;
    this.lookY = 0;
    this.wheel = 0;
  }

  dispose() {
    if (!this.attached) return;
    this.attached = false;
    this.window.removeEventListener('keydown', this.handlers.keydown);
    this.window.removeEventListener('keyup', this.handlers.keyup);
    this.window.removeEventListener('blur', this.handlers.blur);
    this.document.removeEventListener('visibilitychange', this.handlers.visibilitychange);
    this.document.removeEventListener('pointerlockchange', this.handlers.pointerlockchange);
    this.document.removeEventListener('pointerlockerror', this.handlers.pointerlockerror);
    this.document.removeEventListener('mousemove', this.handlers.mousemove);
    this.document.removeEventListener('mouseup', this.handlers.mouseup);
    this.canvas.removeEventListener('mousedown', this.handlers.mousedown);
    this.canvas.removeEventListener('wheel', this.handlers.wheel);
    this.canvas.removeEventListener('contextmenu', this.handlers.contextmenu);
    this.releaseAll();
  }
}