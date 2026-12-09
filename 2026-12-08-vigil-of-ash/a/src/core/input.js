/*
 * Both drivers produce Command records. moveX is signed speed in [-1,1];
 * aimX/aimY are octant SIGNS, not velocity components. Neutral aim is
 * (0,0): the weapon, not the keyboard, supplies the facing fallback.
 *
 * `strikeAim` is the aim at the DOWN edge. `sweep` contains subsequent
 * changes of octant while strike was down, in order. Thus X, Up, X-up
 * between two physics ticks is distinguishable from Up, X, X-up.
 *
 * Sample before making a driver decision. Consume edges AFTER the first
 * tick that uses them, not after a presentation frame with zero ticks.
 * It is safe to sample more than once before consumption. Time arguments
 * and lastActivity() are milliseconds on the performance.now() clock.
 */

const LEFT = 1;
const RIGHT = 2;
const UP = 4;
const DOWN = 8;
const JUMP = 16;
const STRIKE = 32;
const THROW = 64;
const SWITCH = 128;
const PAUSE = 256;
const ACTIONS = JUMP | STRIKE | THROW | SWITCH | PAUSE;

const keys = new Map([
  ['ArrowLeft', LEFT], ['KeyA', LEFT],
  ['ArrowRight', RIGHT], ['KeyD', RIGHT],
  ['ArrowUp', UP], ['KeyW', UP],
  ['ArrowDown', DOWN], ['KeyS', DOWN],
  ['KeyZ', JUMP], ['KeyJ', JUMP],
  ['KeyX', STRIKE], ['KeyK', STRIKE],
  ['KeyC', THROW], ['KeyL', THROW],
  ['KeyV', SWITCH], ['Enter', PAUSE], ['NumpadEnter', PAUSE]
]);

// Standard Gamepad mapping: south jump, west chain, east throw, north
// cycle, Start pause. D-pad is digital speed; left stick permits a walk.
const buttons = [
  [0,JUMP], [2,STRIKE], [1,THROW], [3,SWITCH], [9,PAUSE],
  [12,UP], [13,DOWN], [14,LEFT], [15,RIGHT]
];
const stickDirections = [
  [1,0], [1,1], [0,1], [-1,1],
  [-1,0], [-1,-1], [0,-1], [1,-1]
];
const DEAD_ENTER = 0.31;
const DEAD_LEAVE = 0.22;
const MAX_SWEEP = 32;

export function neutralCommand() {
  return {
    moveX: 0, aimX: 0, aimY: 0, crouch: false,
    jump: false, jumpPressed: false, jumpReleased: false,
    strike: false, strikePressed: false, strikeReleased: false,
    strikeAim: null, sweep: [],
    secondary: false, secondaryPressed: false, secondaryReleased: false,
    switchPressed: false, pausePressed: false
  };
}

function keyCode(e) {
  if (e.code && e.code !== 'Unidentified') return e.code;
  const k = e.key || '';
  return /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k;
}

function editing(e) {
  const t = e.composedPath?.()[0] ?? e.target;
  return t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '');
}

function touch(s, time) {
  s.activityMs = Math.max(s.activityMs, time);
}

function noteSweep(s, x, y) {
  // (0,0) is meaningful here: letting go of aim lets the chain hang.
  const q = s.sweep;
  const tail = q[q.length - 1];
  if (tail && tail.x === x && tail.y === y) return;
  if (q.length === MAX_SWEEP) q.shift();
  q.push({ x, y });
}

function merge(s) {
  const old = s.mask;
  const bits = s.keyboard | s.pad;
  const digital = s.keyboard | s.padDigital;
  const x = Number(!!(bits & RIGHT)) - Number(!!(bits & LEFT));
  const y = Number(!!(bits & DOWN)) - Number(!!(bits & UP));
  const down = (bits & ~old) & ACTIONS;
  const up = (old & ~bits) & ACTIONS;
  s.pressed |= down;
  s.released |= up;

  if (down & STRIKE) {
    s.strikeAim = { x, y };
    s.sweep.length = 0;
  } else if (((old | bits) & STRIKE) && (x !== s.x || y !== s.y)) {
    noteSweep(s, x, y);
  }

  s.mask = bits;
  s.x = x;
  s.y = y;
  s.move = digital & (LEFT | RIGHT) ? x : x * s.stickSpeed;
}

function rebuildKeyboard(s) {
  let bits = 0;
  for (const code of s.heldKeys) bits |= keys.get(code);
  s.keyboard = bits;
  merge(s);
}

function clearHeld(s) {
  s.heldKeys.clear();
  s.keyboard = s.pad = s.padDigital = s.mask = 0;
  s.stickSpeed = s.move = s.x = s.y = 0;
  s.padSticks.clear();
  consumeEdges(s);
}

function listen(s, target, type, fn, options) {
  if (!target?.addEventListener) return;
  target.addEventListener(type, fn, options);
  s.cleanups.push(() => target.removeEventListener(type, fn, options));
}

export function createInput(target = window) {
  const doc = target.ownerDocument ??
    (target.nodeType === 9 ? target : target.document) ?? globalThis.document;
  const win = doc?.defaultView ?? globalThis.window;
  const s = {
    target, win, doc, heldKeys: new Set(), padSticks: new Map(),
    cleanups: [], keyboard: 0, pad: 0, padDigital: 0,
    mask: 0, pressed: 0, released: 0, x: 0, y: 0, move: 0,
    stickSpeed: 0, strikeAim: null, sweep: [],
    activityMs: -Infinity, blurred: false, dead: false
  };

  function keyDown(e) {
    const code = keyCode(e);
    if (!keys.has(code) || e.isComposing || e.metaKey || e.ctrlKey ||
        e.altKey || editing(e) || doc?.hidden) return;
    e.preventDefault();
    if (s.heldKeys.has(code) || e.repeat) return;
    s.blurred = false;
    s.heldKeys.add(code);
    touch(s, performance.now());
    rebuildKeyboard(s);
  }

  function keyUp(e) {
    const code = keyCode(e);
    if (!s.heldKeys.delete(code)) return;
    e.preventDefault();
    touch(s, performance.now());
    rebuildKeyboard(s);
  }

  function blur() {
    clearHeld(s);
    s.blurred = true;
  }
  function focus() {
    s.blurred = false;
  }
  function visibility() {
    if (doc.hidden) blur();
    else focus();
  }

  listen(s, target, 'keydown', keyDown, { passive: false });
  // A release can be delivered somewhere else after the canvas lost focus.
  listen(s, win ?? target, 'keyup', keyUp, { passive: false, capture: true });
  listen(s, win, 'blur', blur);
  listen(s, win, 'focus', focus);
  listen(s, doc, 'visibilitychange', visibility);
  return s;
}

function buttonDown(b) {
  return typeof b === 'number' ? b >= 0.55 : b?.pressed || b?.value >= 0.55;
}

function readPads(s, time) {
  let pads;
  try {
    pads = s.win?.navigator?.getGamepads?.();
  } catch {
    // Permissions policy can forbid the API in an embedded game.
  }

  let bits = 0, stickBits = 0, speed = 0;
  let strongest = -1;
  for (let i = 0; i < (pads?.length ?? 0); i++) {
    const p = pads[i];
    if (!p || p.connected === false) {
      s.padSticks.delete(i);
      continue;
    }
    for (const [index, flag] of buttons) {
      if (buttonDown(p.buttons?.[index])) bits |= flag;
    }

    const ax = p.axes?.[0] || 0;
    const ay = p.axes?.[1] || 0;
    const r = Math.hypot(ax, ay);
    const live = r >= (s.padSticks.get(i) ? DEAD_LEAVE : DEAD_ENTER);
    s.padSticks.set(i, live);
    if (!live || r <= strongest) continue;

    strongest = r;
    const oct = Math.round(Math.atan2(ay, ax) * (4 / Math.PI)) & 7;
    const [x, y] = stickDirections[oct];
    stickBits = (x < 0 ? LEFT : x > 0 ? RIGHT : 0) |
                (y < 0 ? UP : y > 0 ? DOWN : 0);
    speed = Math.min(1, Math.max(0.18, (r - DEAD_LEAVE) / (1 - DEAD_LEAVE)));
  }
  // A digital cross takes precedence over this pad's analog octant.
  const cross = bits & (LEFT | RIGHT | UP | DOWN);
  const next = bits | (cross ? 0 : stickBits);
  if (next || next !== s.pad) touch(s, time);
  s.padDigital = bits;
  s.pad = next;
  s.stickSpeed = speed;
  merge(s);
}

export function sampleInput(s, nowMs = performance.now()) {
  if (s.dead || s.blurred || s.doc?.hidden) return neutralCommand();
  readPads(s, nowMs);
  // Two opposite held arrows cancel motion but are still real activity.
  if (s.heldKeys.size) touch(s, nowMs);

  const bits = s.mask, down = s.pressed, up = s.released;
  return {
    moveX: s.move, aimX: s.x, aimY: s.y, crouch: s.y > 0,
    jump: !!(bits & JUMP), jumpPressed: !!(down & JUMP), jumpReleased: !!(up & JUMP),
    strike: !!(bits & STRIKE), strikePressed: !!(down & STRIKE), strikeReleased: !!(up & STRIKE),
    strikeAim: s.strikeAim ? { ...s.strikeAim } : null,
    sweep: s.sweep.map(p => ({ ...p })),
    secondary: !!(bits & THROW), secondaryPressed: !!(down & THROW),
    secondaryReleased: !!(up & THROW), switchPressed: !!(down & SWITCH),
    pausePressed: !!(down & PAUSE)
  };
}

export function consumeEdges(s) {
  s.pressed = 0;
  s.released = 0;
  s.strikeAim = null;
  s.sweep.length = 0;
}

export function lastActivity(s) {
  return s.activityMs;
}

export function destroyInput(s) {
  if (s.dead) return;
  s.dead = true;
  clearHeld(s);
  while (s.cleanups.length) s.cleanups.pop()();
}