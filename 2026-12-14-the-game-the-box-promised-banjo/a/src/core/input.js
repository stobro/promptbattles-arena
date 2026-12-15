// Keyboard and director pilots use precisely the same command record.
// An edge survives a short press between animation frames, but never
// survives two calls to sample().

const GAMEPLAY = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'KeyA', 'KeyD', 'KeyW', 'KeyS', 'Space', 'KeyX'
]);

const FALLBACK = {
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  a: 'KeyA', A: 'KeyA',
  d: 'KeyD', D: 'KeyD',
  w: 'KeyW', W: 'KeyW',
  s: 'KeyS', S: 'KeyS',
  x: 'KeyX', X: 'KeyX',
  ' ': 'Space',
  Spacebar: 'Space',
  Enter: 'Enter'
};

function timestamp() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function codeOf(event) {
  const code = event.code && event.code !== 'Unidentified'
    ? event.code : FALLBACK[event.key];

  return code === 'NumpadEnter' ? 'Enter' : code;
}

function editable(target) {
  const name = target?.tagName;

  return Boolean(
    target?.isContentEditable ||
    name === 'INPUT' ||
    name === 'SELECT' ||
    name === 'TEXTAREA'
  );
}

export function makeCommand() {
  return {
    x: 0,
    y: 0,
    fire: false,
    special: false,
    pause: false,
    active: false,
    firePressed: false,
    fireReleased: false,
    specialHeld: false,
    specialReleased: false
  };
}

export function copyCommand(target, source) {
  target.x = source?.x ?? 0;
  target.y = source?.y ?? 0;

  target.fire = Boolean(source?.fire);
  target.special = Boolean(source?.special);
  target.pause = Boolean(source?.pause);
  target.active = Boolean(source?.active);

  target.firePressed = Boolean(source?.firePressed);
  target.fireReleased = Boolean(source?.fireReleased);

  target.specialHeld = Boolean(source?.specialHeld);
  target.specialReleased = Boolean(source?.specialReleased);

  return target;
}

export function createInput(
  element = globalThis.window,
  onGesture = null
) {
  const held = new Set();
  const pressed = new Set();
  const released = new Set();

  const command = makeCommand();
  const empty = makeCommand();

  const listeners = [];

  let lastActivity = timestamp();
  let disposed = false;

  function listen(target, type, callback, options) {
    if (!target?.addEventListener) return;

    target.addEventListener(type, callback, options);

    listeners.push(() => {
      target.removeEventListener(type, callback, options);
    });
  }

  function gesture(event) {
    if (disposed || typeof onGesture !== 'function') return;

    try {
      const result = onGesture(event);

      if (result?.catch) {
        result.catch(() => {});
      }
    } catch (error) {
      console.warn('Audio gesture:', error);
    }
  }

  function keyDown(event) {
    if (disposed || editable(event.target) ||
      event.isComposing || event.metaKey ||
      event.ctrlKey || event.altKey) {
      return;
    }

    const code = codeOf(event);

    if (!GAMEPLAY.has(code) && code !== 'Enter') {
      if (!event.repeat) gesture(event);
      return;
    }

    if (event.cancelable) event.preventDefault();

    if (event.repeat || held.has(code)) return;

    held.add(code);
    pressed.add(code);

    if (GAMEPLAY.has(code)) lastActivity = timestamp();

    gesture(event);
  }

  function keyUp(event) {
    if (disposed) return;

    const code = codeOf(event);

    if (!held.has(code)) return;

    if (event.cancelable) event.preventDefault();

    held.delete(code);
    released.add(code);

    if (GAMEPLAY.has(code)) lastActivity = timestamp();
  }

  function consumePressed(code) {
    if (code === 'NumpadEnter') code = 'Enter';

    return pressed.delete(code);
  }

  function isActive() {
    if (disposed) return false;

    for (const code of held) {
      if (GAMEPLAY.has(code)) return true;
    }

    for (const code of pressed) {
      if (GAMEPLAY.has(code)) return true;
    }

    return false;
  }

  function down(a, b) {
    return held.has(a) || held.has(b) ||
      pressed.has(a) || pressed.has(b);
  }

  function sample(now = timestamp()) {
    if (disposed) return copyCommand(command, empty);

    const x =
      Number(down('ArrowRight', 'KeyD')) -
      Number(down('ArrowLeft', 'KeyA'));

    const y =
      Number(down('ArrowUp', 'KeyW')) -
      Number(down('ArrowDown', 'KeyS'));

    const normalization = x !== 0 && y !== 0
      ? Math.SQRT1_2 : 1;

    command.x = x * normalization;
    command.y = y * normalization;

    command.firePressed = pressed.has('Space');
    command.fireReleased = released.has('Space');
    command.fire = held.has('Space') || command.firePressed;

    command.special = pressed.has('KeyX');
    command.specialHeld = held.has('KeyX');
    command.specialReleased = released.has('KeyX');

    command.pause = pressed.has('Enter');

    // Pausing is not a request to take control of the demonstration.
    command.active = isActive();

    if (command.active && Number.isFinite(now)) {
      lastActivity = now;
    }

    pressed.clear();
    released.clear();

    return command;
  }

  function getIdleSeconds(now = timestamp()) {
    if (isActive()) return 0;

    return Math.max(0, (now - lastActivity) * 0.001);
  }

  function clear() {
    held.clear();
    pressed.clear();
    released.clear();

    copyCommand(command, empty);
  }

  function dispose() {
    if (disposed) return;

    disposed = true;
    clear();

    while (listeners.length) listeners.pop()();
  }

  const eventWindow = element?.window === element
    ? element
    : element?.ownerDocument?.defaultView ?? globalThis.window;

  const eventDocument = eventWindow?.document ??
    globalThis.document;

  listen(element, 'keydown', keyDown, {
    passive: false
  });

  listen(element, 'keyup', keyUp, {
    passive: false
  });

  listen(eventWindow, 'blur', clear);

  listen(eventWindow, 'pagehide', clear);

  listen(eventDocument, 'visibilitychange', () => {
    if (eventDocument.hidden) clear();
  });

  return {
    sample,
    consumePressed,
    getIdleSeconds,
    isActive,
    clear,
    dispose,

    get lastActivity() { return lastActivity; },
    get disposed() { return disposed; }
  };
}