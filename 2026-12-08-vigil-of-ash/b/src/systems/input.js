/**
 * Unified Keyboard & Gamepad Input Manager with Input Buffering,
 * 8-Directional Morningstar Aim Resolution, Idle Timer Tracking for
 * Automatic 3-Second Director Mode Handoff, and Virtual AI Input Injection.
 *
 * Controls (displayed on the Title Overlay):
 *   - Arrow Keys or WASD : Move & Aim in 8 Directions
 *   - Down (or S)        : Crouch / Descend Stairs
 *   - Z (or J / Space)   : Jump
 *   - X (or K)           : Strike with Chain in Direction Held (8-Way; Hold to Whirl Freely)
 *   - Up + X             : Latch & Swing at an Overhead Grapple Ring
 *   - C (or L)           : Throw Secondary Sub-Weapon
 *   - V (or U / Shift)   : Switch Secondary Sub-Weapon
 *   - Enter (or P / Esc) : Pause Game
 *   - Gamepad            : D-Pad / Left Stick + Face & Shoulder Buttons
 */

import { HUNTER_CONFIG, WHIP_DIRS } from '../data/constants.js';

export const ACTIONS = {
  LEFT: 'LEFT',
  RIGHT: 'RIGHT',
  UP: 'UP',
  DOWN: 'DOWN',
  JUMP: 'JUMP',
  ATTACK: 'ATTACK',
  SUBWEAPON: 'SUBWEAPON',
  SWITCH_SUB: 'SWITCH_SUB',
  PAUSE: 'PAUSE',
  MUTE: 'MUTE'
};

const ACTION_LIST = [
  ACTIONS.LEFT,
  ACTIONS.RIGHT,
  ACTIONS.UP,
  ACTIONS.DOWN,
  ACTIONS.JUMP,
  ACTIONS.ATTACK,
  ACTIONS.SUBWEAPON,
  ACTIONS.SWITCH_SUB,
  ACTIONS.PAUSE,
  ACTIONS.MUTE
];

/**
 * Keyboard `event.code` and `event.key` bindings mapped to canonical game actions.
 */
const KEY_CODE_MAP = {
  // Movement & 8-Directional Aim (Arrow Keys + WASD)
  ArrowLeft: ACTIONS.LEFT,
  KeyA: ACTIONS.LEFT,
  ArrowRight: ACTIONS.RIGHT,
  KeyD: ACTIONS.RIGHT,
  ArrowUp: ACTIONS.UP,
  KeyW: ACTIONS.UP,
  ArrowDown: ACTIONS.DOWN,
  KeyS: ACTIONS.DOWN,

  // Jump: Z, J, or Space
  KeyZ: ACTIONS.JUMP,
  KeyJ: ACTIONS.JUMP,
  Space: ACTIONS.JUMP,

  // Chain Strike / Hold to Whirl / Grapple (Up+X): X or K
  KeyX: ACTIONS.ATTACK,
  KeyK: ACTIONS.ATTACK,

  // Throw Secondary Sub-Weapon: C or L
  KeyC: ACTIONS.SUBWEAPON,
  KeyL: ACTIONS.SUBWEAPON,

  // Switch Secondary Sub-Weapon: V, U, I, ShiftLeft, ShiftRight
  KeyV: ACTIONS.SWITCH_SUB,
  KeyU: ACTIONS.SWITCH_SUB,
  KeyI: ACTIONS.SWITCH_SUB,
  ShiftLeft: ACTIONS.SWITCH_SUB,
  ShiftRight: ACTIONS.SWITCH_SUB,

  // Pause: Enter, Escape, KeyP
  Enter: ACTIONS.PAUSE,
  NumpadEnter: ACTIONS.PAUSE,
  Escape: ACTIONS.PAUSE,
  KeyP: ACTIONS.PAUSE,

  // Audio Mute Toggle: KeyM
  KeyM: ACTIONS.MUTE
};

const KEY_CHAR_FALLBACK = {
  arrowleft: ACTIONS.LEFT,
  a: ACTIONS.LEFT,
  arrowright: ACTIONS.RIGHT,
  d: ACTIONS.RIGHT,
  arrowup: ACTIONS.UP,
  w: ACTIONS.UP,
  arrowdown: ACTIONS.DOWN,
  s: ACTIONS.DOWN,
  z: ACTIONS.JUMP,
  j: ACTIONS.JUMP,
  ' ': ACTIONS.JUMP,
  x: ACTIONS.ATTACK,
  k: ACTIONS.ATTACK,
  c: ACTIONS.SUBWEAPON,
  l: ACTIONS.SUBWEAPON,
  v: ACTIONS.SWITCH_SUB,
  u: ACTIONS.SWITCH_SUB,
  i: ACTIONS.SWITCH_SUB,
  enter: ACTIONS.PAUSE,
  escape: ACTIONS.PAUSE,
  p: ACTIONS.PAUSE,
  m: ACTIONS.MUTE
};

const DEFAULT_IDLE_TIMEOUT = 3.0; // Seconds of no human input before Director Mode resumes
const STICK_DEADZONE = 0.28;

export class InputManager {
  constructor(options = {}) {
    this.idleTimeout = options.idleTimeout || DEFAULT_IDLE_TIMEOUT;

    // Time in seconds since a human player last touched any key or gamepad control.
    // Initialized to idleTimeout so Director Mode starts immediately on page load!
    this.idleTimer = this.idleTimeout;
    this.humanEverInteracted = false;
    this.humanActive = false;
    this.justTookControl = false;
    this.justBecameIdle = false;

    // Raw hardware state from Keyboard
    this._keyDown = this._createEmptyActionMap(false);
    this._keyPressedQueue = this._createEmptyActionMap(false);
    this._keyReleasedQueue = this._createEmptyActionMap(false);
    this._anyHumanTouchThisFrame = false;

    // Raw hardware state from Gamepad
    this._padDown = this._createEmptyActionMap(false);
    this._padPrevDown = this._createEmptyActionMap(false);
    this._padAxisX = 0;
    this._padAxisY = 0;
    this.connectedGamepadIndex = null;

    // Combined Human state (Keyboard OR Gamepad)
    this.humanDown = this._createEmptyActionMap(false);
    this.humanPressed = this._createEmptyActionMap(false);
    this.humanReleased = this._createEmptyActionMap(false);

    // Virtual AI Input state (injected by the Director Autopilot when active)
    this.virtualEnabled = true;
    this._virtualDown = this._createEmptyActionMap(false);
    this._virtualPrevDown = this._createEmptyActionMap(false);
    this._virtualPulse = this._createEmptyActionMap(false);

    // Effective Active Frame State (read by Hunter, Menus, and Combat systems)
    this.down = this._createEmptyActionMap(false);
    this.pressed = this._createEmptyActionMap(false);
    this.released = this._createEmptyActionMap(false);
    this.holdDuration = this._createEmptyActionMap(0);

    // Effective directional axes (-1, 0, +1)
    this.axisX = 0;
    this.axisY = 0;

    // Input buffer timers (in seconds) for responsive 16-bit platforming & combat
    this.jumpBufferTime = HUNTER_CONFIG.jumpBufferTime || 0.1;
    this.attackBufferTime = 0.11;
    this.subweaponBufferTime = 0.11;

    this._jumpBufferTimer = 0;
    this._attackBufferTimer = 0;
    this._subweaponBufferTimer = 0;

    // Bound DOM listener references for clean teardown if needed
    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._onKeyUp = (e) => this._handleKeyUp(e);
    this._onWindowBlur = () => this._handleWindowBlur();
    this._onGamepadConnected = (e) => {
      if (e && e.gamepad) {
        this.connectedGamepadIndex = e.gamepad.index;
      }
    };
    this._onGamepadDisconnected = (e) => {
      if (e && e.gamepad && this.connectedGamepadIndex === e.gamepad.index) {
        this.connectedGamepadIndex = null;
      }
    };

    this._attachListeners();
  }

  _createEmptyActionMap(defaultValue = false) {
    const map = {};
    for (let i = 0; i < ACTION_LIST.length; i++) {
      map[ACTION_LIST[i]] = defaultValue;
    }
    return map;
  }

  _attachListeners() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp, { passive: false });
    window.addEventListener('blur', this._onWindowBlur);
    window.addEventListener('gamepadconnected', this._onGamepadConnected);
    window.addEventListener('gamepaddisconnected', this._onGamepadDisconnected);
  }

  destroy() {
    if (typeof window === 'undefined') return;
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onWindowBlur);
    window.removeEventListener('gamepadconnected', this._onGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this._onGamepadDisconnected);
  }

  _resolveActionFromEvent(e) {
    if (!e) return null;
    if (e.code && KEY_CODE_MAP[e.code]) {
      return KEY_CODE_MAP[e.code];
    }
    if (e.key) {
      const lower = String(e.key).toLowerCase();
      if (KEY_CHAR_FALLBACK[lower]) {
        return KEY_CHAR_FALLBACK[lower];
      }
    }
    return null;
  }

  _handleKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const action = this._resolveActionFromEvent(e);
    if (action) {
      if (
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'Space'
      ) {
        e.preventDefault();
      }

      if (!this._keyDown[action]) {
        this._keyPressedQueue[action] = true;
      }
      this._keyDown[action] = true;
      this._anyHumanTouchThisFrame = true;
    } else if (
      e.key &&
      !e.key.startsWith('F') &&
      e.key !== 'Tab' &&
      e.key !== 'CapsLock'
    ) {
      this._anyHumanTouchThisFrame = true;
    }
  }

  _handleKeyUp(e) {
    const action = this._resolveActionFromEvent(e);
    if (!action) return;

    if (this._keyDown[action]) {
      this._keyReleasedQueue[action] = true;
    }
    this._keyDown[action] = false;
    this._anyHumanTouchThisFrame = true;
  }

  _handleWindowBlur() {
    for (let i = 0; i < ACTION_LIST.length; i++) {
      const act = ACTION_LIST[i];
      if (this._keyDown[act]) {
        this._keyReleasedQueue[act] = true;
      }
      this._keyDown[act] = false;
    }
  }

  // ==========================================================================
  // 1. GAMEPAD POLLING (Standard 16-bit / Modern Controller Mapping)
  // ==========================================================================

  _pollGamepads() {
    for (let i = 0; i < ACTION_LIST.length; i++) {
      const act = ACTION_LIST[i];
      this._padPrevDown[act] = this._padDown[act];
      this._padDown[act] = false;
    }
    this._padAxisX = 0;
    this._padAxisY = 0;

    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }

    let pads;
    try {
      pads = navigator.getGamepads();
    } catch (_) {
      return;
    }
    if (!pads) return;

    let pad = null;
    if (this.connectedGamepadIndex !== null && pads[this.connectedGamepadIndex]) {
      pad = pads[this.connectedGamepadIndex];
    } else {
      for (let i = 0; i < pads.length; i++) {
        if (pads[i] && pads[i].connected) {
          pad = pads[i];
          this.connectedGamepadIndex = i;
          break;
        }
      }
    }

    if (!pad) return;

    const btn = (idx) => Boolean(pad.buttons && pad.buttons[idx] && pad.buttons[idx].pressed);

    const rawX = pad.axes && pad.axes.length > 0 ? pad.axes[0] : 0;
    const rawY = pad.axes && pad.axes.length > 1 ? pad.axes[1] : 0;

    const stickLeft = rawX < -STICK_DEADZONE;
    const stickRight = rawX > STICK_DEADZONE;
    const stickUp = rawY < -STICK_DEADZONE;
    const stickDown = rawY > STICK_DEADZONE;

    this._padDown[ACTIONS.UP] = btn(12) || stickUp;
    this._padDown[ACTIONS.DOWN] = btn(13) || stickDown;
    this._padDown[ACTIONS.LEFT] = btn(14) || stickLeft;
    this._padDown[ACTIONS.RIGHT] = btn(15) || stickRight;

    this._padDown[ACTIONS.JUMP] = btn(0);
    this._padDown[ACTIONS.ATTACK] = btn(2) || btn(7);
    this._padDown[ACTIONS.SUBWEAPON] = btn(1) || btn(3) || btn(6);
    this._padDown[ACTIONS.SWITCH_SUB] = btn(4) || btn(5) || btn(8);
    this._padDown[ACTIONS.PAUSE] = btn(9);

    if (this._padDown[ACTIONS.LEFT] && !this._padDown[ACTIONS.RIGHT]) this._padAxisX = -1;
    else if (this._padDown[ACTIONS.RIGHT] && !this._padDown[ACTIONS.LEFT]) this._padAxisX = 1;

    if (this._padDown[ACTIONS.UP] && !this._padDown[ACTIONS.DOWN]) this._padAxisY = -1;
    else if (this._padDown[ACTIONS.DOWN] && !this._padDown[ACTIONS.UP]) this._padAxisY = 1;

    for (let i = 0; i < ACTION_LIST.length; i++) {
      const act = ACTION_LIST[i];
      if (this._padDown[act]) {
        this._anyHumanTouchThisFrame = true;
        break;
      }
    }
  }

  // ==========================================================================
  // 2. FRAME UPDATE & IDLE TIMER HANDOFF
  // ==========================================================================

  /**
   * Updates hardware keyboard/gamepad state, idle timer for Director Mode handoff,
   * and effective action buffers.
   */
  update(dt = 1 / 60) {
    this._pollGamepads();

    this.justTookControl = false;
    this.justBecameIdle = false;

    let anyHumanHeld = this._anyHumanTouchThisFrame;

    for (let i = 0; i < ACTION_LIST.length; i++) {
      const act = ACTION_LIST[i];
      const kDown = this._keyDown[act];
      const pDown = this._padDown[act];
      const pPressed = pDown && !this._padPrevDown[act];
      const pReleased = !pDown && this._padPrevDown[act];

      const isDown = kDown || pDown;
      const isPressed = this._keyPressedQueue[act] || pPressed;
      const isReleased = !isDown && (this._keyReleasedQueue[act] || pReleased);

      this.humanDown[act] = isDown;
      this.humanPressed[act] = isPressed;
      this.humanReleased[act] = isReleased;

      if (isDown || isPressed) {
        anyHumanHeld = true;
      }

      this._keyPressedQueue[act] = false;
      this._keyReleasedQueue[act] = false;
    }

    this._anyHumanTouchThisFrame = false;

    if (anyHumanHeld) {
      const wasIdle = this.idleTimer >= this.idleTimeout || !this.humanActive;
      this.idleTimer = 0;
      this.humanEverInteracted = true;
      this.humanActive = true;
      if (wasIdle) {
        this.justTookControl = true;
        this.clearVirtualInput();
        this.virtualEnabled = false;
      }
    } else {
      const prevIdle = this.idleTimer;
      this.idleTimer = Math.min(this.idleTimeout + 10, this.idleTimer + dt);
      if (prevIdle < this.idleTimeout && this.idleTimer >= this.idleTimeout) {
        this.humanActive = false;
        this.justBecameIdle = true;
        this.virtualEnabled = true;
      }
    }

    // Only sync human state here; if virtual mode is active, `setVirtualState` will sync
    // when `director.update` runs, or we decay buffer timers by `dt` now.
    if (this.humanActive || !this.virtualEnabled) {
      this._syncEffectiveState(dt, false);
    } else {
      if (this._jumpBufferTimer > 0) {
        this._jumpBufferTimer = Math.max(0, this._jumpBufferTimer - dt);
      }
      if (this._attackBufferTimer > 0) {
        this._attackBufferTimer = Math.max(0, this._attackBufferTimer - dt);
      }
      if (this._subweaponBufferTimer > 0) {
        this._subweaponBufferTimer = Math.max(0, this._subweaponBufferTimer - dt);
      }
    }
  }

  /**
   * Computes the effective `down`, `pressed`, `released`, `axisX`, `axisY`, and
   * input buffer timers from either Human hardware state or Virtual AI state.
   */
  _syncEffectiveState(dt = 1 / 60, fromVirtualInjection = false) {
    const useVirtual = this.virtualEnabled && !this.humanActive;
    const stepDt = fromVirtualInjection ? 1 / 60 : dt;

    for (let i = 0; i < ACTION_LIST.length; i++) {
      const act = ACTION_LIST[i];

      if (useVirtual) {
        const vDown = Boolean(this._virtualDown[act] || this._virtualPulse[act]);
        const vPressed =
          Boolean(this._virtualPulse[act]) || (vDown && !this._virtualPrevDown[act]);
        const vReleased = !vDown && this._virtualPrevDown[act];

        this.down[act] = vDown;
        this.pressed[act] = vPressed;
        this.released[act] = vReleased;

        this._virtualPrevDown[act] = Boolean(this._virtualDown[act]);
        this._virtualPulse[act] = false;
      } else {
        this.down[act] = this.humanDown[act];
        this.pressed[act] = this.humanPressed[act];
        this.released[act] = this.humanReleased[act];
      }

      if (this.down[act]) {
        this.holdDuration[act] += stepDt;
      } else {
        this.holdDuration[act] = 0;
      }
    }

    if (this.down[ACTIONS.LEFT] && !this.down[ACTIONS.RIGHT]) {
      this.axisX = -1;
    } else if (this.down[ACTIONS.RIGHT] && !this.down[ACTIONS.LEFT]) {
      this.axisX = 1;
    } else {
      this.axisX = 0;
    }

    if (this.down[ACTIONS.UP] && !this.down[ACTIONS.DOWN]) {
      this.axisY = -1;
    } else if (this.down[ACTIONS.DOWN] && !this.down[ACTIONS.UP]) {
      this.axisY = 1;
    } else {
      this.axisY = 0;
    }

    if (this.pressed[ACTIONS.JUMP]) {
      this._jumpBufferTimer = this.jumpBufferTime;
    } else if (!fromVirtualInjection && this._jumpBufferTimer > 0) {
      this._jumpBufferTimer = Math.max(0, this._jumpBufferTimer - dt);
    }

    if (this.pressed[ACTIONS.ATTACK]) {
      this._attackBufferTimer = this.attackBufferTime;
    } else if (!fromVirtualInjection && this._attackBufferTimer > 0) {
      this._attackBufferTimer = Math.max(0, this._attackBufferTimer - dt);
    }

    if (this.pressed[ACTIONS.SUBWEAPON]) {
      this._subweaponBufferTimer = this.subweaponBufferTime;
    } else if (!fromVirtualInjection && this._subweaponBufferTimer > 0) {
      this._subweaponBufferTimer = Math.max(0, this._subweaponBufferTimer - dt);
    }
  }

  // ==========================================================================
  // 3. VIRTUAL INPUT INJECTION FOR DIRECTOR AUTOPILOT AI
  // ==========================================================================

  setVirtualMode(enabled) {
    this.virtualEnabled = Boolean(enabled);
    if (!enabled) {
      this.clearVirtualInput();
    }
  }

  clearVirtualInput() {
    for (let i = 0; i < ACTION_LIST.length; i++) {
      const act = ACTION_LIST[i];
      this._virtualDown[act] = false;
      this._virtualPrevDown[act] = false;
      this._virtualPulse[act] = false;
    }
  }

  /**
   * Injects a full frame of virtual controls from the Director Autopilot AI
   * and immediately refreshes the effective action state so the Hunter responds
   * on the exact same tick.
   */
  setVirtualState(state = {}) {
    if (this.humanActive) return;
    this.virtualEnabled = true;

    const mapBool = (val) => Boolean(val);

    this._virtualDown[ACTIONS.LEFT] = mapBool(state.left || state.LEFT || state.moveX < -0.2);
    this._virtualDown[ACTIONS.RIGHT] = mapBool(state.right || state.RIGHT || state.moveX > 0.2);
    this._virtualDown[ACTIONS.UP] = mapBool(state.up || state.UP || state.moveY < -0.2);
    this._virtualDown[ACTIONS.DOWN] = mapBool(state.down || state.DOWN || state.moveY > 0.2);
    this._virtualDown[ACTIONS.JUMP] = mapBool(state.jump || state.JUMP);
    this._virtualDown[ACTIONS.ATTACK] = mapBool(state.attack || state.ATTACK || state.whip);
    this._virtualDown[ACTIONS.SUBWEAPON] = mapBool(state.subweapon || state.SUBWEAPON);
    this._virtualDown[ACTIONS.SWITCH_SUB] = mapBool(state.switchSub || state.SWITCH_SUB);
    this._virtualDown[ACTIONS.PAUSE] = false;

    if (state.pressJump) this._virtualPulse[ACTIONS.JUMP] = true;
    if (state.pressAttack) this._virtualPulse[ACTIONS.ATTACK] = true;
    if (state.pressSubweapon) this._virtualPulse[ACTIONS.SUBWEAPON] = true;
    if (state.pressSwitch) this._virtualPulse[ACTIONS.SWITCH_SUB] = true;

    this._syncEffectiveState(1 / 60, true);
  }

  /**
   * Alias for `setVirtualState(state)` for convenience.
   */
  injectVirtualInput(state) {
    this.setVirtualState(state);
  }

  /**
   * Pulses a single virtual action (e.g. 'ATTACK', 'JUMP', 'SUBWEAPON', 'SWITCH_SUB') for one frame.
   */
  pulseVirtualAction(action) {
    if (this.humanActive) return;
    if (this._virtualPulse[action] !== undefined) {
      this._virtualPulse[action] = true;
      this._virtualDown[action] = true;
      this._syncEffectiveState(1 / 60, true);
    }
  }

  // ==========================================================================
  // 4. QUERY HELPERS, BUFFER CONSUMERS & 8-DIRECTIONAL AIM RESOLUTION
  // ==========================================================================

  /**
   * Returns true if no human input has occurred for at least `idleTimeout` (3.0s).
   */
  isIdleForDirector() {
    return !this.humanActive && this.idleTimer >= this.idleTimeout;
  }

  /**
   * Alias for `isIdleForDirector()` used by `DirectorController`.
   */
  isDirectorModeActive() {
    return this.isIdleForDirector();
  }

  isDown(action) {
    return Boolean(this.down[action]);
  }

  isPressed(action) {
    return Boolean(this.pressed[action]);
  }

  isReleased(action) {
    return Boolean(this.released[action]);
  }

  getHoldTime(action) {
    return this.holdDuration[action] || 0;
  }

  consumeJumpBuffer() {
    if (this._jumpBufferTimer > 0 || this.pressed[ACTIONS.JUMP]) {
      this._jumpBufferTimer = 0;
      return true;
    }
    return false;
  }

  hasJumpBuffer() {
    return this._jumpBufferTimer > 0 || Boolean(this.pressed[ACTIONS.JUMP]);
  }

  consumeAttackBuffer() {
    if (this._attackBufferTimer > 0 || this.pressed[ACTIONS.ATTACK]) {
      this._attackBufferTimer = 0;
      return true;
    }
    return false;
  }

  hasAttackBuffer() {
    return this._attackBufferTimer > 0 || Boolean(this.pressed[ACTIONS.ATTACK]);
  }

  consumeSubweaponBuffer() {
    if (this._subweaponBufferTimer > 0 || this.pressed[ACTIONS.SUBWEAPON]) {
      this._subweaponBufferTimer = 0;
      return true;
    }
    return false;
  }

  isGrappleCommand(allowHold = true) {
    const upHeld = this.down[ACTIONS.UP];
    if (!upHeld) return false;
    return allowHold
      ? this.down[ACTIONS.ATTACK] || this._attackBufferTimer > 0
      : this.pressed[ACTIONS.ATTACK] || this._attackBufferTimer > 0;
  }

  /**
   * Resolves the 8-directional morningstar whip aim based on current directional inputs
   * and the Hunter's facing direction (+1 right, -1 left) and grounded state.
   */
  resolveWhipAim(currentFacing = 1, isGrounded = true) {
    let facing = currentFacing >= 0 ? 1 : -1;
    if (this.axisX > 0) facing = 1;
    else if (this.axisX < 0) facing = -1;

    const up = this.axisY < 0;
    const down = this.axisY > 0;
    const horizHeld = this.axisX !== 0;

    let relativePose = 'FORWARD';
    let dirKey = facing > 0 ? 'RIGHT' : 'LEFT';

    if (up && horizHeld) {
      relativePose = 'UP_FORWARD';
      dirKey = facing > 0 ? 'UP_RIGHT' : 'UP_LEFT';
    } else if (up && !horizHeld) {
      relativePose = 'UP';
      dirKey = 'UP';
    } else if (down && horizHeld) {
      relativePose = 'DOWN_FORWARD';
      dirKey = facing > 0 ? 'DOWN_RIGHT' : 'DOWN_LEFT';
    } else if (down && !horizHeld) {
      if (!isGrounded) {
        relativePose = 'DOWN';
        dirKey = 'DOWN';
      } else {
        relativePose = 'DOWN_FORWARD';
        dirKey = facing > 0 ? 'DOWN_RIGHT' : 'DOWN_LEFT';
      }
    } else {
      relativePose = 'FORWARD';
      dirKey = facing > 0 ? 'RIGHT' : 'LEFT';
    }

    const whipDirDef =
      (WHIP_DIRS && WHIP_DIRS[dirKey]) || {
        key: dirKey,
        dx: facing,
        dy: 0,
        angle: facing > 0 ? 0 : Math.PI
      };

    return {
      dirKey,
      relativePose,
      facing,
      dx: whipDirDef.dx,
      dy: whipDirDef.dy,
      angle: whipDirDef.angle,
      def: whipDirDef
    };
  }
}