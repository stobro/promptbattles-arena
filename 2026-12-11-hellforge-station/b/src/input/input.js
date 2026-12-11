// ============================================================================
// src/input/input.js
// Keyboard/mouse state with pointer lock, mouse-look deltas consumed once per
// fixed step, action bindings, wheel weapon switching and a gamepad stub.
// The simulation never reads raw events: it polls isDown()/pressed() and
// drains look deltas through consumeLook() each fixed step.
// ============================================================================

// Action bindings. Multiple codes may map to one action.
const BINDINGS = {
  forward:  ['KeyW'],
  back:     ['KeyS'],
  left:     ['KeyA'],
  right:    ['KeyD'],
  sprint:   ['ShiftLeft', 'ShiftRight'],
  jump:     ['Space'],
  dash:     ['ControlLeft', 'KeyQ'],
  fire:     ['Mouse0'],
  altFire:  ['Mouse2'],
  reload:   ['KeyR'],
  weapon1:  ['Digit1'],
  weapon2:  ['Digit2'],
  weapon3:  ['Digit3'],
  weapon4:  ['Digit4'],
  nextWeapon: ['WheelDown'],
  prevWeapon: ['WheelUp'],
  interact: ['KeyE'],
  pause:    ['Escape'],
};

export class Input {
  constructor(dom) {
    this.dom = dom;
    this.down = new Set();          // currently held codes
    this.pressedCodes = new Set();   // codes pressed since last update()
    this.lookDX = 0;                // accumulated mouse look (px)
    this.lookDY = 0;
    this.wheelDelta = 0;
    this.locked = false;
    this.enabled = true;
    this.sensitivity = 0.0021;     // radians per pixel
    this.gamepadIndex = null;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onLockChange = this._onLockChange.bind(this);
    this._onPadConnect = this._onPadConnect.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('wheel', this._onWheel, { passive: true });
    document.addEventListener('pointerlockchange', this._onLockChange);
    window.addEventListener('gamepadconnected', this._onPadConnect);
  }

  requestLock() {
    if (!this.locked && this.dom && this.dom.requestPointerLock) {
      this.dom.requestPointerLock();
    }
  }

  _onLockChange() {
    this.locked = document.pointerLockElement === this.dom;
  }

  _onKeyDown(e) {
    if (e.repeat) return;
    this.down.add(e.code);
    this.pressedCodes.add(e.code);
    // Prevent page scroll on Space/arrow during play.
    if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  }

  _onKeyUp(e) {
    this.down.delete(e.code);
  }

  _onMouseMove(e) {
    if (!this.locked || !this.enabled) return;
    this.lookDX += e.movementX || 0;
    this.lookDY += e.movementY || 0;
  }

  _onMouseDown(e) {
    const code = 'Mouse' + e.button;
    this.down.add(code);
    this.pressedCodes.add(code);
  }

  _onMouseUp(e) {
    this.down.delete('Mouse' + e.button);
  }

  _onWheel(e) {
    this.wheelDelta += Math.sign(e.deltaY);
  }

  _onPadConnect(e) {
    if (this.gamepadIndex === null) this.gamepadIndex = e.gamepad.index;
  }

  /**
   * Called once per fixed simulation step, BEFORE polling: merges gamepad
   * state into held actions and then allows pressed() queries for this step.
   */
  update() {
    this._pollGamepad();
  }

  /** Drain mouse-look deltas. Returns [dx, dy] in radians (already scaled). */
  consumeLook() {
    const dx = this.lookDX * this.sensitivity;
    const dy = this.lookDY * this.sensitivity;
    this.lookDX = 0;
    this.lookDY = 0;
    return [dx, dy];
  }

  /** Drain the accumulated wheel steps (-1, +1, ...). */
  consumeWheel() {
    const w = this.wheelDelta;
    this.wheelDelta = 0;
    return w;
  }

  /** Clear one-shot presses; called at the END of each fixed step. */
  endStep() {
    this.pressedCodes.clear();
  }

  _codesFor(action) {
    return BINDINGS[action] || [];
  }

  /** True while the action is held this step. */
  isDown(action) {
    if (!this.enabled) return false;
    for (const code of this._codesFor(action)) {
      if (this.down.has(code)) return true;
    }
    // Gamepad synthetic codes (set by _pollGamepad).
    return this.down.has('Pad' + action);
  }

  /** True only on the fixed step where the action was first pressed. */
  pressed(action) {
    if (!this.enabled) return false;
    for (const code of this._codesFor(action)) {
      if (this.pressedCodes.has(code)) return true;
    }
    return this.pressedCodes.has('Pad' + action);
  }

  // ------------------------------------------------------------- gamepad ---
  // Minimal stub: left stick moves, A jumps, X dashes, RT fires, Y reloads,
  // right stick feeds look. Synthetic codes integrate with isDown/pressed.
  _pollGamepad() {
    // Clear previous frame's synthetic holds/presses.
    const synthetic = [];
    for (const code of this.down) if (code.startsWith('Pad')) synthetic.push(code);
    for (const code of synthetic) this.down.delete(code);
    const padPressed = [];
    for (const code of this.pressedCodes) if (code.startsWith('Pad')) padPressed.push(code);
    for (const code of padPressed) this.pressedCodes.delete(code);

    if (this.gamepadIndex === null || !navigator.getGamepads) return;
    const pad = navigator.getGamepads()[this.gamepadIndex];
    if (!pad) return;

    const dz = (v) => (Math.abs(v) < 0.16 ? 0 : v);
    const lx = dz(pad.axes[0] || 0);
    const ly = dz(pad.axes[1] || 0);
    const rx = dz(pad.axes[2] || 0);
    const ry = dz(pad.axes[3] || 0);

    if (ly < -0.3) this.down.add('Padforward');
    if (ly > 0.3) this.down.add('Padback');
    if (lx < -0.3) this.down.add('Padleft');
    if (lx > 0.3) this.down.add('Padright');
    this.lookDX += rx * 14; this.lookDY += ry * 14;

    const map = { 0: 'Padjump', 2: 'Paddash', 3: 'Padreload', 6: 'Padsprint', 7: 'Padfire' };
    for (const [idx, code] of Object.entries(map)) {
      const b = pad.buttons[idx];
      if (b && b.pressed) {
        if (!this.down.has(code)) this.pressedCodes.add(code);
        this.down.add(code);
      }
    }
  }
}