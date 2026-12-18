// Layouts and wave lists.
//
// GEOMETRY
//   solids   x = left edge, y = TOP surface, w = width, h = thickness downwards.
//            oneWay solids carry from above only.
//   ladders  x = centre line, y0 = foot, y1 = top (flush with a one-way ledge).
//   lifts    x = left edge, y = top surface at rest, always one-way. They travel to
//            (x + dx, y + dy) and back once per period.
//   hazards  x = left edge, y = BOTTOM edge, w and h to the right and up.
//            period = cycle in seconds (0 = always on), on = active share of the cycle,
//            phase = offset of the cycle, 0..1.
//   props    position of the foot; z towards the camera; s = scale; ry = radians.
//            `opts` holds the named arguments of the builder with the same name.
//            From PropKit: palm railing lamp valve vent sign fuelTank van busStop bicycle
//            From ArchitectureKit: dome steppedTower citadel arcade greenhouse pipeRun
//            turret antenna domePad coolingTower tank
//            hp makes a prop a destructible, blast is the size of its explosion.
//   chains   points [x, y, z, size, delay]; decoration, they never hurt Len.
//   waves    spawn positions are absolute. delay counts from the trigger.
//            opts.from: side of the screen a machine enters from
//            opts.formation / slot / count: shared flight pattern
//
// Len jumps 2.49 m high and 4.6 m far: gaps stay under 3.2 m, ledges 2.15 m apart.

import { Rng } from '../core/math.js';

const STAIR_RISE = 0.3;
const STAIR_RUN = 0.42;
const DECK = 2.15;          // ledge height above the floor he can walk under
const DECK_2 = 4.25;        // second ledge, one jump higher

// ---------------------------------------------------------------- builders
const floor = (x0, x1, y = 0, kind = 'pavement', h = 7) => ({ x: x0, y, w: x1 - x0, h, kind, oneWay: false });
const ledge = (x0, x1, y, kind = 'balcony', h = 0.24) => ({ x: x0, y, w: x1 - x0, h, kind, oneWay: true });
const block = (x, y, w, h, kind) => ({ x, y, w, h, kind, oneWay: false });

// Steps that end exactly at x1 and reach y0 + count * STAIR_RISE.
function stairsUp(x1, y0, count, kind = 'stair') {
  const steps = [];
  for (let i = 0; i < count; i++) {
    const x = x1 - (count - i) * STAIR_RUN;
    steps.push({ x, y: y0 + (i + 1) * STAIR_RISE, w: x1 - x, h: (i + 1) * STAIR_RISE + 0.5, kind, oneWay: false });
  }
  return steps;
}

const prop = (type, x, y, z, s = 1, ry = 0, extra = {}) => ({ type, x, y, z, s, ry, ...extra });

// A loose row of the same thing, seeded so the street looks the same every morning.
function row(type, x0, x1, step, y, z, { s = [0.9, 1.1], ry = [0, 0], jitter = 0.25, depth = 0, opts, seed = 1, ...extra } = {}) {
  const rng = new Rng(seed * 7919 + Math.round(x0 * 13));
  const out = [];
  for (let x = x0; x <= x1; x += step) {
    const item = prop(
      type,
      x + rng.range(-jitter, jitter) * step,
      y,
      z + rng.range(-depth, depth),
      rng.range(s[0], s[1]),
      rng.range(ry[0], ry[1]),
      extra,
    );
    if (opts) item.opts = typeof opts === 'function' ? opts(rng, x) : { ...opts };
    out.push(item);
  }
  return out;
}

const foe = (type, x, y, delay = 0, opts = {}) => ({ type, x, y, delay, opts });

function line(type, x, y, count, gap, every = 0.1, opts = {}) {
  return Array.from({ length: count }, (_, i) =>
    foe(type, x + i * gap, y, i * every, { formation: 'line', slot: i, count, ...opts }));
}

function vee(type, x, y, count, every = 0.07, opts = {}) {
  return Array.from({ length: count }, (_, i) => {
    const side = i - (count - 1) / 2;
    return foe(type, x + Math.abs(side) * 0.95, y + side * 0.62, i * every, { formation: 'vee', slot: i, count, ...opts });
  });
}

function ring(type, x, y, radius, count, every = 0.06, opts = {}) {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    return foe(type, x + Math.cos(a) * radius, y + Math.sin(a) * radius * 0.7, i * every,
      { formation: 'ring', slot: i, count, radius, cx: x, cy: y, ...opts });
  });
}

// Explosions that follow a running man at a polite but narrow distance.
function chase(triggerX, x0, x1, step, y, { speed = 7.2, lag = 0.34, z = [-1.8, -3.4], size = [1.5, 2.4], seed = 1 } = {}) {
  const rng = new Rng(seed * 104729);
  const points = [];
  for (let x = x0; x <= x1; x += step) {
    const delay = Math.max(0, (x - triggerX) / speed + lag);
    points.push([x, y + rng.range(0.1, 1.5), rng.range(z[1], z[0]), rng.range(size[0], size[1]), delay]);
  }
  return points;
}

// ================================================================ 07:10 PALM PROMENADE
const promenade = {
  id: 'promenade',
  theme: 'promenade',
  length: 120,
  killY: -5,
  bounds: { minX: 0, maxX: 118, minY: -5, maxY: 16 },
  spawn: { x: 3, y: 0 },
  checkpoints: {
    start: { x: 3, y: 0 },
    canal: { x: 26, y: 0 },
    bailiff: { x: 38, y: 0 },
    terrace: { x: 56, y: 1.2 },
    rooftops: { x: 70, y: 1.2 },
    last: { x: 84, y: 0 },
  },

  solids: [
    floor(-18, 30),
    floor(32.8, 54),
    ...stairsUp(54, 0, 4),
    floor(54, 78, 1.2, 'terrace'),
    floor(80.8, 140),

    block(8.6, 0.7, 1.5, 0.7, 'planter'),
    block(86, 0.7, 1.5, 0.7, 'planter'),

    ledge(14, 19, DECK, 'awning'),
    ledge(20.6, 25.2, DECK_2, 'balcony'),
    ledge(36.5, 41.5, DECK, 'awning'),
    ledge(43, 47.5, DECK_2, 'balcony'),
    ledge(61, 66, 1.2 + DECK, 'balcony'),
    ledge(67.6, 73.5, 1.2 + DECK_2, 'balcony'),
    ledge(91, 96, DECK, 'awning'),
    ledge(97.6, 102.5, DECK_2, 'balcony'),
    ledge(104, 109, DECK, 'awning'),
  ],

  ladders: [
    { x: 24.6, y0: 0, y1: DECK_2 },
    { x: 72.8, y0: 1.2, y1: 1.2 + DECK_2 },
  ],

  lifts: [
    { x: 98.2, y: 0.12, w: 2.2, dx: 0, dy: 4.1, period: 5.2 },
  ],

  hazards: [
    { type: 'water', x: 30, y: -7, w: 2.8, h: 4.2, period: 0, on: 1, phase: 0 },
    { type: 'water', x: 78, y: -7, w: 2.8, h: 4.2, period: 0, on: 1, phase: 0 },
  ],

  props: [
    // Play lane
    prop('busStop', 5.6, 0, -1.9, 1, 0, { opts: { text: 'BUS 14\nEVERY 20 MIN' } }),
    prop('bicycle', 12.2, 0, -1.7, 1, 0.3),
    prop('sign', 27.6, 0, -1.5, 1, 0.15, { opts: { text: 'PALM PROMENADE' } }),
    prop('sign', 58, 1.2, -1.6, 1, -0.1, { opts: { text: 'KEEP OFF\nTHE DOMES' } }),
    prop('sign', 83, 0, -1.6, 1, 0.1, { opts: { text: 'NO REPOSSESSION\nON SUNDAYS' } }),
    prop('fuelTank', 18.2, 0, -0.9, 1, 0, { hp: 3, blast: 2.4, opts: { r: 0.55 } }),
    prop('fuelTank', 47.6, 0, -0.9, 1, 0.5, { hp: 3, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 76, 1.2, -0.9, 1, 0, { hp: 3, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 95.4, 0, -0.9, 1, 0.2, { hp: 3, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 97, 0, -1.2, 1, 0.9, { hp: 3, blast: 2.2, opts: { r: 0.5 } }),

    // Behind the pavement
    ...row('palm', 1, 118, 8.5, 0, -3.2, { s: [0.9, 1.2], ry: [0, 6], depth: 0.5, seed: 2, opts: (r) => ({ h: r.range(5, 7.5) }) }),
    ...row('lamp', 4.5, 118, 11, 0, -2.4, { s: [1, 1], jitter: 0, opts: { h: 3.6 } }),
    ...row('railing', 0, 26, 4, 0, -2.2, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('railing', 34, 50, 4, 0, -2.2, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('railing', 56, 74, 4, 1.2, -2.2, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('domePad', 3, 118, 13, -0.4, -6.4, { s: [0.9, 1.3], depth: 1, seed: 3, opts: (r) => ({ r: r.range(1.5, 2.4) }) }),
    ...row('arcade', 8, 118, 20, -0.4, -10.5, { s: [1, 1], jitter: 0.05, seed: 4, opts: { length: 14, height: 5.5 } }),

    // Streets and towers
    ...row('dome', 2, 124, 17, -0.6, -17, { s: [0.9, 1.15], ry: [0, 3], depth: 2, seed: 5, opts: (r) => ({ r: r.range(3.6, 5.4) }) }),
    ...row('steppedTower', 9, 124, 15, -0.8, -26, { s: [0.9, 1.2], ry: [-0.4, 0.4], depth: 4, seed: 6, opts: (r) => ({ w: r.range(7, 10), h: r.range(13, 22), tiers: r.int(4, 6) }) }),
    ...row('greenhouse', 20, 120, 34, -0.5, -13.5, { s: [1, 1.2], seed: 7, opts: { r: 2.6 } }),
    ...row('antenna', 12, 120, 23, 0, -21, { s: [1, 1.3], seed: 8, opts: (r) => ({ h: r.range(9, 14) }) }),
    ...row('turret', 15, 120, 29, 0, -15, { s: [1.4, 1.8], ry: [-0.6, 0.6], seed: 9, opts: { s: 1 } }),
    prop('citadel', 74, -2, -78, 1, 0, { opts: { scale: 1 } }),

    // Between him and the camera, gone in a blink
    ...row('palm', 14, 118, 31, -0.8, 4.1, { s: [0.9, 1], ry: [0, 6], seed: 10, opts: (r) => ({ h: r.range(6.5, 8) }) }),
    ...row('domePad', 22, 118, 27, -1.5, 4, { s: [0.7, 0.9], seed: 11, opts: { r: 1.4 } }),
  ],

  chains: [
    { triggerX: 9, points: [[19, 4, -15, 4, 0], [23, 7, -22, 6, 0.35], [16, 3, -12, 3, 0.7]] },
    { triggerX: 27, points: [[33, 2, -8, 3, 0], [36, 5, -14, 4.5, 0.2], [41, 8, -24, 7, 0.5], [38, 3, -10, 3, 0.8]] },
    { triggerX: 52, points: [[60, 6, -17, 5, 0], [66, 10, -26, 8, 0.4], [58, 4, -12, 3.5, 0.75]] },
    { triggerX: 77, points: [[82, 1, -4, 2.4, 0], [85, 3, -7, 3.2, 0.22], [89, 5, -13, 4.6, 0.44], [94, 9, -24, 8, 0.8]] },
    { triggerX: 103, points: [[108, 3, -8, 3.4, 0], [112, 6, -15, 5, 0.25], [117, 10, -26, 9, 0.6]] },
  ],

  pickups: [
    { type: 'coffee', x: 16.5, y: DECK },
    { type: 'overtime', x: 23, y: DECK_2 },
    { type: 'heatpatch', x: 39, y: DECK },
    { type: 'coffee', x: 51, y: 0 },
    { type: 'glasses', x: 63.5, y: 1.2 + DECK },
    { type: 'sandwich', x: 70.5, y: 1.2 + DECK_2 },
    { type: 'coffee', x: 88.8, y: 0 },
    { type: 'overtime', x: 100, y: DECK_2 },
    { type: 'sandwich', x: 106.5, y: DECK },
  ],

  waves: [
    { id: 'p-hello', triggerX: 4.5, delay: 0, spawns: line('reminder', 12.5, 1.5, 3, 1.15) },
    { id: 'p-first-notice', triggerX: 11.5, delay: 0, spawns: [
      foe('notice', 20, 7.5, 0, { from: 'above' }),
      foe('clamp', 21.5, 0, 0.2, { from: 'right' }),
      foe('notice', 23.5, 8, 0.55, { from: 'above' }),
    ] },
    { id: 'p-canal', triggerX: 20, delay: 0, spawns: vee('reminder', 28.5, 2.4, 5) },
    { id: 'p-clamps', triggerX: 29, delay: 0, spawns: [
      foe('clamp', 37.5, 0, 0, { from: 'right' }),
      foe('clamp', 39.5, 0, 0.25, { from: 'right' }),
      ...line('reminder', 38, 3.3, 2, 1.2, 0.15),
    ] },
    { id: 'p-bailiff', triggerX: 37.5, delay: 0, spawns: [
      foe('bailiff', 46.2, 0, 0, { from: 'right' }),
      foe('reminder', 47.4, 2.9, 0.3),
      foe('reminder', 48.6, 3.4, 0.45),
      foe('notice', 45, 8, 1.1, { from: 'above' }),
    ] },
    { id: 'p-interest', triggerX: 50, delay: 0, spawns: [
      foe('interest', 60.5, 1.2, 0, { from: 'right' }),
      foe('notice', 58, 9, 0.35, { from: 'above' }),
      foe('notice', 61, 9, 0.75, { from: 'above' }),
      foe('clamp', 63, 1.2, 0.5, { from: 'right' }),
    ] },
    { id: 'p-appraiser', triggerX: 60, delay: 0, spawns: [
      foe('appraiser', 71, 1.2 + DECK_2, 0),
      ...line('reminder', 68.5, 2.8, 3, 1.1),
      foe('clamp', 69.5, 1.2, 0.5, { from: 'right' }),
    ] },
    { id: 'p-ring', triggerX: 70, delay: 0, spawns: ring('reminder', 79.4, 3, 1.5, 6) },
    { id: 'p-second-bailiff', triggerX: 80, delay: 0, spawns: [
      foe('bailiff', 91.5, 0, 0, { from: 'right' }),
      foe('interest', 93.4, 0, 0.3, { from: 'right' }),
      foe('notice', 88, 8.5, 0.5, { from: 'above' }),
      foe('notice', 90.5, 8.5, 0.8, { from: 'above' }),
    ] },
    { id: 'p-rush', triggerX: 92, delay: 0, spawns: [
      ...vee('reminder', 101, 2, 5),
      foe('clamp', 100, 0, 0.2, { from: 'right' }),
      foe('clamp', 101.6, 0, 0.35, { from: 'right' }),
      foe('interest', 84, 0, 0.7, { from: 'left' }),
    ] },
    { id: 'p-last', triggerX: 101, delay: 0, spawns: [
      foe('appraiser', 110.5, 0, 0, { from: 'right' }),
      foe('bailiff', 109, 0, 0.2, { from: 'right' }),
      ...line('notice', 105, 8.5, 3, 1.8, 0.28, { from: 'above' }),
    ] },
  ],

  exitX: 113,
};

// ================================================================ 12:30 WATERWORKS 9
const LOW = 0;
const MID = 5;
const TOP = 10;

const waterworks = {
  id: 'waterworks',
  theme: 'waterworks',
  length: 112,
  killY: -4.5,
  bounds: { minX: 0, maxX: 110, minY: -4.5, maxY: 24 },
  spawn: { x: 3, y: LOW },
  checkpoints: {
    start: { x: 3, y: LOW },
    shaft: { x: 14.2, y: LOW },
    pipes: { x: 25, y: MID },
    lunch: { x: 43.2, y: MID },
    upper: { x: 56.4, y: MID },
    chain: { x: 64, y: TOP },
  },

  solids: [
    floor(-16, 11, LOW, 'concrete'),
    floor(13.6, 22.6, LOW, 'concrete'),
    block(22.6, MID, 1.6, 13, 'pier'),
    ledge(19.2, 22.6, MID, 'catwalk'),

    block(24.2, MID, 14.8, 0.95, 'pipe'),
    floor(41.8, 61.6, MID, 'catwalk', 0.5),
    ledge(43.4, 49.4, MID + 3.2, 'catwalk'),

    block(61.6, TOP, 1.6, 18, 'pier'),
    ledge(58.2, 61.6, TOP, 'catwalk'),
    floor(63.2, 80, TOP, 'catwalk', 0.5),
    floor(82.6, 100, TOP, 'catwalk', 0.5),
    ledge(70, 75, TOP + DECK, 'catwalk'),
    floor(100, 132, TOP - 1.2, 'concrete', 18),

    ledge(4.5, 9, DECK, 'catwalk'),
  ],

  ladders: [
    { x: 20.9, y0: LOW, y1: MID },
    { x: 59.9, y0: MID, y1: TOP },
  ],

  lifts: [
    { x: 39.3, y: MID - 0.1, w: 2.2, dx: 0, dy: 3.4, period: 5.6 },
    { x: 80.2, y: TOP - 0.15, w: 2.2, dx: 0, dy: -2.2, period: 4.8 },
  ],

  hazards: [
    { type: 'water', x: -16, y: -8, w: 116, h: 4.6, period: 0, on: 1, phase: 0 },
    { type: 'steam', x: 16.4, y: LOW + 1.12, w: 0.9, h: 2.6, period: 2.6, on: 0.36, phase: 0.1 },
    { type: 'steam', x: 28.8, y: MID + 1.12, w: 0.9, h: 2.8, period: 2.4, on: 0.4, phase: 0.5 },
    { type: 'press', x: 34, y: MID, w: 1.5, h: 3.4, period: 2.8, on: 0.18, phase: 0.3 },
    { type: 'spark', x: 56.2, y: MID, w: 1, h: 0.8, period: 2.5, on: 0.3, phase: 0.7 },
    { type: 'steam', x: 68, y: TOP + 1.12, w: 0.9, h: 2.8, period: 2.2, on: 0.4, phase: 0.2 },
    { type: 'press', x: 88, y: TOP, w: 1.5, h: 3.4, period: 2.6, on: 0.18, phase: 0.8 },
  ],

  props: [
    // Play lane
    prop('sign', 2.2, LOW, -1.6, 1, 0.1, { opts: { text: 'WATERWORKS 9' } }),
    prop('sign', 18.2, LOW, -1.5, 1, 0.1, { opts: { text: 'LIFT OUT OF ORDER\nSINCE MARCH' } }),
    prop('sign', 27, MID, -1.5, 0.9, 0, { opts: { text: 'MIND YOUR HEAD' } }),
    prop('sign', 45, MID, -1.6, 1, 0, { opts: { text: 'LUNCH AREA' } }),
    prop('sign', 65.4, TOP, -1.6, 1, 0, { opts: { text: 'DAYS WITHOUT\nINCIDENT: 0' } }),
    prop('valve', 8.4, LOW + 1, -1.5, 1, 0, { opts: { r: 0.45 } }),
    prop('valve', 31.4, MID + 1.1, -1.5, 1, 0, { opts: { r: 0.5 } }),
    prop('valve', 53.2, MID + 1, -1.5, 1, 0, { opts: { r: 0.4 } }),
    prop('valve', 77, TOP + 1.1, -1.5, 1, 0, { opts: { r: 0.5 } }),
    prop('vent', 16.8, LOW + 3.7, -0.4, 1, 0),
    prop('vent', 29.2, MID + 3.9, -0.4, 1, 0),
    prop('vent', 68.4, TOP + 3.9, -0.4, 1, 0),
    prop('fuelTank', 10, LOW, -1, 1, 0, { hp: 3, blast: 2.2, opts: { r: 0.5 } }),
    prop('fuelTank', 37.4, MID, -1, 1, 0, { hp: 3, blast: 2.2, opts: { r: 0.5 } }),
    prop('fuelTank', 72.4, TOP, -1, 1, 0.4, { hp: 2, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 78.6, TOP, -1, 1, 0.8, { hp: 2, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 85.2, TOP, -1, 1, 0.1, { hp: 2, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 92.8, TOP, -1, 1, 0.5, { hp: 2, blast: 3, opts: { r: 0.65 } }),

    ...row('railing', 0, 8, 4, LOW, -1.9, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('railing', 43.8, 56, 4, MID, -1.9, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('railing', 65, 77, 4, TOP, -1.9, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('railing', 84.5, 97, 4, TOP, -1.9, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('lamp', 6, 18, 6, LOW, -2.3, { s: [1, 1], jitter: 0, opts: { h: 3 } }),
    ...row('lamp', 27, 57, 7.5, MID, -2.3, { s: [1, 1], jitter: 0, opts: { h: 3 } }),
    ...row('lamp', 66, 108, 8, TOP, -2.3, { s: [1, 1], jitter: 0, opts: { h: 3 } }),

    // Pipe shafts behind the decks
    prop('pipeRun', 0, 0, -3.4, 1, 0, { opts: { r: 0.42, points: [[-10, 2.6, 0], [10, 2.6, 0], [12, 4.2, -0.4], [12, 12, -0.4], [26, 13, 0]] } }),
    prop('pipeRun', 0, 0, -4.6, 1, 0, { opts: { r: 0.75, points: [[-12, -2, 0], [18, -2, 0], [20, 1, 0], [20, 16, 0]] } }),
    prop('pipeRun', 24, 0, -3.6, 1, 0, { opts: { r: 0.5, points: [[0, 2, 0], [14, 2, 0], [16, 4, -0.4], [16, 8.6, -0.4], [36, 8.6, 0]] } }),
    prop('pipeRun', 40, 0, -5, 1, 0, { opts: { r: 0.9, points: [[-4, 14, 0], [10, 14, 0], [13, 11, 0], [13, -4, 0]] } }),
    prop('pipeRun', 62, 0, -3.6, 1, 0, { opts: { r: 0.5, points: [[0, 7.6, 0], [18, 7.6, 0], [20, 9.4, -0.3], [20, 15, -0.3], [44, 15.4, 0]] } }),
    prop('pipeRun', 70, 0, -5.4, 1, 0, { opts: { r: 1.05, points: [[-6, 18, 0], [8, 18, 0], [12, 14, 0], [12, -4, 0]] } }),
    ...row('tank', 5, 110, 15, -3, -8.5, { s: [0.95, 1.15], depth: 0.8, seed: 21, opts: (r) => ({ r: r.range(2, 2.8), h: r.range(7, 12) }) }),
    ...row('tank', 60, 110, 12, 5, -9.5, { s: [0.9, 1.1], depth: 0.6, seed: 22, opts: (r) => ({ r: r.range(1.8, 2.4), h: r.range(8, 11) }) }),
    ...row('coolingTower', 12, 120, 24, -4, -24, { s: [0.95, 1.15], depth: 3, seed: 23, opts: (r) => ({ r: r.range(5.5, 7), h: r.range(17, 24) }) }),
    ...row('steppedTower', 0, 120, 20, -4, -36, { s: [1, 1.2], ry: [-0.3, 0.3], depth: 4, seed: 24, opts: (r) => ({ w: r.range(9, 12), h: r.range(26, 36), tiers: r.int(5, 7) }) }),
    ...row('arcade', 0, 110, 18, -3.6, -14, { s: [1, 1], jitter: 0.03, seed: 25, opts: { length: 16, height: 7 } }),
    ...row('arcade', 54, 110, 18, 5.5, -15, { s: [1, 1], jitter: 0.03, seed: 26, opts: { length: 16, height: 6 } }),

    // Foreground pipes, low in the frame
    prop('pipeRun', 0, 0, 3.4, 1, 0, { opts: { r: 0.22, points: [[-6, -0.75, 0], [9, -0.75, 0], [10, -1.6, 0], [22, -1.6, 0]] } }),
    prop('pipeRun', 26, 0, 3.4, 1, 0, { opts: { r: 0.24, points: [[0, 4.1, 0], [14, 4.1, 0], [15, 3.2, 0], [34, 3.2, 0]] } }),
    prop('pipeRun', 64, 0, 3.4, 1, 0, { opts: { r: 0.24, points: [[0, 9.1, 0], [14, 9.1, 0], [15, 8.2, 0], [36, 8.2, 0]] } }),
  ],

  chains: [
    { triggerX: 15.5, points: [[10, 1, -6, 2.4, 0], [8, 3, -9, 3.4, 0.25]] },
    { triggerX: 35, points: [[30, 6, -6, 2.2, 0], [33, 3, -8, 3, 0.2], [27, 8, -12, 4, 0.45]] },
    { triggerX: 65.5, points: [
      [63.4, TOP + 1, -3, 2.4, 0],
      ...chase(65.5, 66, 97, 2.3, TOP, { seed: 31 }),
      [84, 13, -9, 5, 2.4],
      [92, 11, -10, 6, 3.4],
      [97, 14, -20, 10, 4.4],
    ] },
    { triggerX: 99, points: [[95, 11, -4, 4, 0], [91, 13, -8, 6, 0.2], [87, 12, -14, 9, 0.45]] },
  ],

  pickups: [
    { type: 'coffee', x: 6.8, y: DECK },
    { type: 'heatpatch', x: 15, y: LOW },
    { type: 'glasses', x: 26.6, y: MID },
    { type: 'overtime', x: 47.5, y: MID + 3.2 },
    { type: 'sandwich', x: 47, y: MID },
    { type: 'milk', x: 54.4, y: MID },
    { type: 'coffee', x: 64.8, y: TOP },
    { type: 'glasses', x: 72.5, y: TOP + DECK },
    { type: 'sandwich', x: 102.5, y: TOP - 1.2 },
  ],

  waves: [
    { id: 'w-catwalk', triggerX: 4, delay: 0, spawns: [
      ...line('reminder', 11.2, 1.6, 3, 1.1),
      foe('clamp', 14.8, LOW, 0.3, { from: 'right' }),
    ] },
    { id: 'w-shaft', triggerX: 14.5, delay: 0, spawns: [
      foe('reminder', 22, 3.3, 0.1, { from: 'above' }),
      foe('reminder', 18.4, 4.2, 0.3, { from: 'above' }),
      foe('notice', 17, 9.5, 0.7, { from: 'above' }),
    ] },
    { id: 'w-pipes', triggerX: 22, delay: 0, spawns: [
      foe('interest', 32.4, MID, 0, { from: 'right' }),
      foe('clamp', 31, MID, 0.3, { from: 'right' }),
      foe('notice', 30, 12.5, 0.6, { from: 'above' }),
    ] },
    { id: 'w-gap', triggerX: 32.5, delay: 0, spawns: [
      ...vee('reminder', 40.4, 7, 5),
      foe('notice', 38, 12.5, 0.7, { from: 'above' }),
    ] },
    // The lunch area is left alone, apart from this one, which does not know about lunch.
    { id: 'w-lunch', triggerX: 46.5, delay: 2.6, spawns: [
      foe('notice', 51, 12.5, 0, { from: 'above' }),
      foe('clamp', 56.5, MID, 0.2, { from: 'right' }),
    ] },
    { id: 'w-second-ladder', triggerX: 53, delay: 0, spawns: [
      foe('reminder', 62, 8, 0.1, { from: 'above' }),
      foe('reminder', 57.6, 8.7, 0.3, { from: 'above' }),
      foe('appraiser', 67.5, TOP, 0.6, { from: 'right' }),
    ] },
    { id: 'w-upper', triggerX: 63.5, delay: 0, spawns: [
      foe('clamp', 73, TOP, 0.1, { from: 'right' }),
      ...line('reminder', 74, TOP + 1.5, 3, 1.1),
    ] },
    { id: 'w-upper-gap', triggerX: 74, delay: 0, spawns: [
      foe('interest', 85.5, TOP, 0, { from: 'right' }),
      ...vee('reminder', 83, TOP + 2.1, 3),
    ] },
    { id: 'w-run-out', triggerX: 84, delay: 0, spawns: [
      foe('clamp', 93.5, TOP, 0, { from: 'right' }),
      foe('notice', 92, 17.5, 0.2, { from: 'above' }),
      foe('notice', 95, 17.5, 0.5, { from: 'above' }),
    ] },
    { id: 'w-door', triggerX: 95, delay: 0, spawns: [
      foe('bailiff', 104.5, TOP - 1.2, 0, { from: 'right' }),
      foe('reminder', 105, TOP + 1.2, 0.3),
      foe('reminder', 106, TOP + 1.8, 0.4),
    ] },
  ],

  // Where he stands when the phone rings, and which call it is.
  calls: [{ triggerX: 46, id: 'milk' }, { triggerX: 101, id: 'trip' }],

  exitX: 107,
};

// ================================================================ 16:40 THE GRID
const CROWD_X = 29;

const grid = {
  id: 'grid',
  theme: 'grid',
  length: 88,
  killY: -5,
  bounds: { minX: 0, maxX: 86, minY: -5, maxY: 16 },
  spawn: { x: 4, y: 0 },
  crowdX: CROWD_X,
  checkpoints: {
    start: { x: 4, y: 0 },
    crowd: { x: 17, y: 0 },
    after: { x: 44, y: 0 },
    last: { x: 60, y: 0 },
  },

  solids: [
    floor(-24, 52, 0, 'neon'),
    floor(54.8, 112, 0, 'neon'),
    ledge(10.5, 14.5, DECK, 'hoverSlab'),
    ledge(21.5, 25.5, DECK, 'hoverSlab'),
    ledge(27, 31, DECK_2, 'hoverSlab'),
    ledge(32.5, 36.5, DECK, 'hoverSlab'),
    ledge(46, 50, DECK, 'hoverSlab'),
    ledge(58, 62, DECK, 'hoverSlab'),
    ledge(63.5, 67.5, DECK_2, 'hoverSlab'),
  ],

  ladders: [],

  lifts: [
    { x: 38.5, y: DECK, w: 2.4, dx: 4.5, dy: 0, period: 5 },
    { x: 69, y: 0.5, w: 2.4, dx: 0, dy: 3.6, period: 4.6 },
  ],

  hazards: [
    { type: 'water', x: 52, y: -7, w: 2.8, h: 4, period: 0, on: 1, phase: 0 },
    { type: 'laser', x: 64.6, y: 0, w: 0.4, h: 3.6, period: 2.8, on: 0.34, phase: 0.2 },
    { type: 'laser', x: 73.8, y: 0, w: 0.4, h: 3.6, period: 2.4, on: 0.34, phase: 0.6 },
  ],

  props: [
    prop('sign', 7, 0, -1.7, 1, 0.1, { opts: { text: 'NO THROUGH ROAD' } }),
    prop('sign', 43, 0, -1.7, 1, 0.1, { opts: { text: 'CAUTION\nHORIZON' } }),
    prop('sign', 70, 0, -1.7, 1, 0.1, { opts: { text: 'PAY HERE' } }),
    prop('fuelTank', 15.6, 0, -1.1, 1, 0, { hp: 3, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 38.2, 0, -1.1, 1, 0, { hp: 3, blast: 2.6, opts: { r: 0.6 } }),
    prop('fuelTank', 62.4, 0, -1.1, 1, 0, { hp: 3, blast: 2.6, opts: { r: 0.6 } }),

    // Mustard dome pads standing on the neon plain, as far as anyone can see
    ...row('domePad', 0, 90, 8, 0, -5.2, { s: [0.9, 1.25], depth: 1.1, seed: 41, opts: (r) => ({ r: r.range(1.4, 2.3) }) }),
    ...row('domePad', -6, 100, 12, 0, -12, { s: [1.1, 1.6], depth: 2.4, seed: 42, opts: (r) => ({ r: r.range(2, 3.2) }) }),
    ...row('domePad', -20, 116, 19, 0, -25, { s: [1.4, 2], depth: 5, seed: 43, opts: (r) => ({ r: r.range(2.6, 4) }) }),
    ...row('palm', 5, 90, 17, 0, -7.6, { s: [1, 1.2], ry: [0, 6], depth: 1, seed: 44, opts: (r) => ({ h: r.range(6, 8) }) }),
    ...row('turret', 11, 90, 22, 0, -8.8, { s: [1.5, 2], ry: [-0.6, 0.6], seed: 45, opts: { s: 1 } }),
    ...row('antenna', 2, 94, 21, 0, -18, { s: [1.1, 1.5], seed: 46, opts: (r) => ({ h: r.range(10, 16) }) }),
    ...row('steppedTower', -14, 110, 24, -0.5, -44, { s: [1, 1.35], ry: [-0.4, 0.4], depth: 7, seed: 47, opts: (r) => ({ w: r.range(9, 13), h: r.range(15, 28), tiers: r.int(4, 7) }) }),
    ...row('dome', -8, 110, 27, -0.5, -36, { s: [1, 1.3], depth: 4, seed: 48, opts: (r) => ({ r: r.range(5, 7.5) }) }),
    prop('citadel', 66, -1, -86, 1.15, 0, { opts: { scale: 1 } }),

    ...row('domePad', 12, 90, 25, -1.2, 4.2, { s: [0.7, 0.9], seed: 49, opts: { r: 1.5 } }),
  ],

  chains: [
    { triggerX: 8, points: [[15, 3, -13, 4, 0], [20, 5, -22, 6, 0.3], [11, 4, -18, 5, 0.6]] },
    { triggerX: 21, points: [[18, 3, -14, 4, 0.2], [34, 4, -17, 5, 0.7], [26, 8, -34, 10, 1.3]] },
    { triggerX: 46, points: [[52, 2, -9, 3.4, 0], [56, 5, -16, 5, 0.25], [60, 9, -32, 10, 0.6]] },
    { triggerX: 70, points: [[74, 3, -10, 4, 0], [78, 6, -18, 6, 0.3], [82, 12, -38, 12, 0.7]] },
  ],

  pickups: [
    { type: 'coffee', x: 12.5, y: DECK },
    { type: 'glasses', x: 23.5, y: DECK },
    { type: 'overtime', x: 29, y: DECK_2 },
    { type: 'heatpatch', x: 34.5, y: DECK },
    { type: 'sandwich', x: 45, y: 0 },
    { type: 'coffee', x: 48, y: DECK },
    { type: 'overtime', x: 65.5, y: DECK_2 },
    { type: 'sandwich', x: 76, y: 0 },
  ],

  waves: [
    { id: 'g-warmup', triggerX: 5, delay: 0, spawns: [
      ...line('reminder', 12.6, 1.5, 4, 1, 0.07),
      foe('clamp', 14.5, 0, 0.15, { from: 'right' }),
    ] },
    // Twenty-six machines for one lower back. They close in from every side within 2 s.
    { id: 'g-crowd', triggerX: 18, delay: 0, crowd: true, spawns: [
      ...ring('reminder', CROWD_X - 2.5, 4.3, 2.3, 8, 0.07),
      ...vee('reminder', CROWD_X + 3.8, 2.4, 4, 0.08),
      foe('clamp', CROWD_X + 2.5, 0, 0.15, { from: 'right' }),
      foe('clamp', CROWD_X + 3.6, 0, 0.3, { from: 'right' }),
      foe('clamp', CROWD_X - 10.5, 0, 0.5, { from: 'left' }),
      foe('interest', CROWD_X + 4.5, 0, 0.35, { from: 'right' }),
      foe('interest', CROWD_X + 5.8, 0, 0.6, { from: 'right' }),
      foe('interest', CROWD_X - 11.5, 0, 0.7, { from: 'left' }),
      foe('interest', CROWD_X - 12.8, 0, 0.95, { from: 'left' }),
      foe('bailiff', CROWD_X + 3.2, 0, 0.5, { from: 'right' }),
      foe('bailiff', CROWD_X - 9.4, 0, 0.9, { from: 'left' }),
      foe('notice', CROWD_X - 4.4, 8.4, 0.8, { from: 'above' }),
      foe('notice', CROWD_X - 1.8, 8.9, 1, { from: 'above' }),
      foe('notice', CROWD_X + 1, 8.4, 1.2, { from: 'above' }),
      foe('notice', CROWD_X + 3.4, 8.9, 1.4, { from: 'above' }),
      foe('appraiser', CROWD_X + 5.6, DECK, 0.8, { from: 'right' }),
    ] },
    { id: 'g-stragglers', triggerX: 38, delay: 0, spawns: [
      foe('interest', 47.5, 0, 0, { from: 'right' }),
      ...line('reminder', 47, 3.2, 3, 1.1),
    ] },
    { id: 'g-edge', triggerX: 47, delay: 0, spawns: [
      ...vee('reminder', 55.6, 2.2, 5),
      foe('clamp', 57.5, 0, 0.2, { from: 'right' }),
      foe('notice', 56, 8.5, 0.5, { from: 'above' }),
    ] },
    { id: 'g-lasers', triggerX: 57, delay: 0, spawns: [
      foe('appraiser', 65.6, DECK_2, 0, { from: 'right' }),
      foe('bailiff', 68, 0, 0.2, { from: 'right' }),
      foe('clamp', 66.4, 0, 0.4, { from: 'right' }),
    ] },
    { id: 'g-last', triggerX: 68, delay: 0, spawns: [
      foe('bailiff', 78, 0, 0, { from: 'right' }),
      foe('interest', 79.4, 0, 0.2, { from: 'right' }),
      foe('interest', 80.6, 0, 0.35, { from: 'right' }),
      ...ring('reminder', 77, 3.4, 1.5, 6),
      foe('notice', 73, 8.5, 0.7, { from: 'above' }),
      foe('notice', 75.5, 8.5, 0.95, { from: 'above' }),
    ] },
  ],

  calls: [{ triggerX: 44, id: 'hamster' }],

  exitX: 82,
};

// ================================================================ 17:15 THE CITADEL
const arena = {
  id: 'arena',
  theme: 'arena',
  length: 44,
  killY: -8,
  bounds: { minX: 1.5, maxX: 24.5, minY: -8, maxY: 24 },
  spawn: { x: 8, y: 0 },
  boss: { x: 31, y: 0, z: -2.5 },      // foot of the machine once it has risen
  checkpoints: {
    start: { x: 8, y: 0 },
    fight: { x: 11, y: 0 },
    finale: { x: 9, y: 0 },
  },

  solids: [
    floor(-26, 72, 0, 'citadel', 9),
    ledge(3.6, 8, DECK, 'balcony'),
    ledge(14.6, 19, DECK, 'balcony'),
    ledge(9.2, 13.4, DECK_2, 'balcony'),
  ],

  ladders: [],
  lifts: [],
  hazards: [],

  props: [
    prop('sign', 2.8, 0, -1.8, 1, 0.1, { opts: { text: 'CITADEL\nVISITORS LEFT' } }),
    prop('sign', 20.8, 0, -1.8, 1, -0.1, { opts: { text: 'NO BALLOONS' } }),
    prop('lamp', 0.5, 0, -2.6, 1, 0, { opts: { h: 4 } }),
    prop('lamp', 11.2, 0, -2.6, 1, 0, { opts: { h: 4 } }),
    prop('lamp', 21.8, 0, -2.6, 1, 0, { opts: { h: 4 } }),
    ...row('railing', -12, 20, 4, 0, -3, { s: [1, 1], jitter: 0, opts: { length: 4 } }),
    ...row('domePad', -14, 56, 14, -0.2, -7, { s: [1, 1.3], depth: 1, seed: 61, opts: (r) => ({ r: r.range(1.6, 2.4) }) }),
    ...row('palm', -10, 60, 12, -0.2, -9, { s: [1, 1.2], ry: [0, 6], depth: 1, seed: 62, opts: (r) => ({ h: r.range(6, 8.5) }) }),
    ...row('turret', -8, 58, 16, 0, -12, { s: [1.8, 2.4], ry: [-0.6, 0.6], seed: 63, opts: { s: 1 } }),
    ...row('arcade', -18, 62, 20, -0.4, -17, { s: [1.1, 1.1], jitter: 0.02, seed: 64, opts: { length: 18, height: 8 } }),
    ...row('dome', -16, 70, 22, -0.5, -27, { s: [1, 1.25], depth: 3, seed: 65, opts: (r) => ({ r: r.range(5, 7) }) }),
    ...row('steppedTower', -24, 76, 18, -0.5, -40, { s: [1, 1.3], ry: [-0.4, 0.4], depth: 5, seed: 66, opts: (r) => ({ w: r.range(10, 14), h: r.range(20, 34), tiers: r.int(5, 7) }) }),
    prop('citadel', 14, -2, -64, 1.35, 0, { opts: { scale: 1 } }),
  ],

  chains: [
    { triggerX: -999, points: [[-4, 5, -20, 6, 0.4], [44, 7, -24, 8, 1], [18, 10, -38, 11, 1.8]] },
  ],

  pickups: [
    { type: 'coffee', x: 11.3, y: DECK_2 },
    { type: 'heatpatch', x: 5.8, y: DECK },
    { type: 'sandwich', x: 16.8, y: DECK },
  ],

  // Time-triggered: the trigger is behind the start, so `delay` is seconds into the fight.
  waves: [
    { id: 'a-escort', triggerX: -999, delay: 7, spawns: [
      ...line('reminder', 2, 5.4, 3, 1.1, 0.12, { from: 'left', drop: 'coffee' }),
    ] },
    { id: 'a-interest', triggerX: -999, delay: 16, spawns: [
      foe('interest', -1, 0, 0, { from: 'left' }),
      foe('clamp', 0, 0, 0.4, { from: 'left', drop: 'sandwich' }),
    ] },
    { id: 'a-escort-2', triggerX: -999, delay: 26, spawns: [
      ...vee('reminder', 2, 5, 5, 0.08, { from: 'left', drop: 'glasses' }),
    ] },
    { id: 'a-notices', triggerX: -999, delay: 38, spawns: [
      foe('notice', 6, 10, 0, { from: 'above' }),
      foe('notice', 10, 10, 0.4, { from: 'above', drop: 'heatpatch' }),
      foe('notice', 14, 10, 0.8, { from: 'above', drop: 'coffee' }),
    ] },
  ],

  exitX: Infinity,          // nobody leaves before the account is closed
};

export const STAGES = { promenade, waterworks, grid, arena };

export const STAGE_ORDER = ['promenade', 'waterworks', 'grid', 'arena'];