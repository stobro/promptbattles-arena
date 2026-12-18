// HOME BY SIX — hand-authored layouts of the three stages and the boss arena, as plain data.
//
// Conventions:
//   solids        x = LEFT edge, y = BOTTOM edge, w, h. The walkable top is y + h.
//   oneway        x = LEFT edge, y = TOP surface, w. Can be jumped through from below.
//   ladders       x = CENTRE, y0 = bottom, y1 = top.
//   props         x, y = base centre, z = depth (negative is behind the action), s = scale,
//                 rot = rotation about Y in radians, args = builder arguments.
//   destructibles x = centre, y = base. Tanks with the same chain id set each other off.
//   pickups       x = centre, y = centre of the hovering item.
//   waves         fire when the hero's x passes `at`. A wave whose trigger already lies more than
//                 WAVE_WINDOW behind him (after a trailer cut) is skipped. Each spawn appears at
//                 world x = originX + dx and world y = wave.y + dy (y is the enemy's bottom).
//   beats         named places the director can cut to (y = ground for the hero's feet).
//   callAt        helmet-phone call triggers by x.
//   light         the light rig for Gfx.setLightRig (sunDir and rimDir point TOWARDS the light).
//   backdrop      colours and settings for the sky, city layers and neon grid.
//   pit           what lies in the gaps of the lane; falling below bounds.y0 costs a pip.

export const WAVE_WINDOW = 6;

export const STAGE_ORDER = ['esplanade', 'stacks', 'grid', 'arena'];

// Prop type vocabulary (mapped to builders in src/world/props.js).
export const PROP_TYPES = [
  'dome', 'tower', 'palm', 'pipe', 'tank', 'turretDeco', 'ladder', 'railing', 'gantry', 'vent', 'lamp',
  'sign', 'crate', 'billboard', 'pylon', 'punchClock', 'hatchback', 'cone', 'barrier', 'steam'
];

// Visual skins of solids and platforms: how far the block reaches towards and away from the camera.
export const SKINS = {
  esplanade: { front: 1.7, back: -4.2, rail: true },
  plaza:     { front: 1.7, back: -6.2, rail: false },
  planter:   { front: 1.0, back: -1.7, rail: false },
  steps:     { front: 1.7, back: -4.2, rail: false },
  bridge:    { front: 1.5, back: -2.6, rail: true },
  steel:     { front: 1.7, back: -5.0, rail: true },
  tower:     { front: 1.7, back: -11.0, rail: false },
  shaft:     { front: 1.2, back: -11.0, rail: false },
  pipe:      { front: 2.2, back: -6.0, rail: false },
  causeway:  { front: 2.0, back: -4.5, rail: false },
  neonBlock: { front: 1.1, back: -1.5, rail: false },
  arena:     { front: 2.4, back: -6.0, rail: false },
  // one-way platforms
  awning:    { front: 1.0, back: -1.3, rail: false },
  gantry:    { front: 1.0, back: -1.3, rail: false },
  landing:   { front: 0.9, back: -1.0, rail: false },
  neon:      { front: 1.0, back: -1.2, rail: false }
};

const S = (x, y, w, h, skin = 'esplanade') => ({ x, y, w, h, skin });
const OW = (x, y, w, skin = 'gantry') => ({ x, y, w, skin });
const LAD = (x, y0, y1) => ({ x, y0, y1 });
const P = (type, x, y, z, s = 1, rot = 0, args = {}) => ({ type, x, y, z, s, rot, args });
const D = (type, x, y, chain = 0) => ({ type, x, y, chain });
const PK = (type, x, y) => ({ type, x, y });
const E = (type, dx, dy = 0, delay = 0, args = {}) => ({ type, dx, dy, delay, args });
const W = (id, at, y, spawns) => ({ at, id, y, spawns });
const B = (id, x, y = 0) => ({ id, x, y });

const RED = 0xff2a3a;
const BLUE = 0x2a7bff;

// A row of neon pylons along the back edge of the causeway.
function pylonRow(x0, x1, step, z, y = 0) {
  const out = [];
  let i = 0;
  for (let x = x0; x <= x1; x += step) {
    out.push(P('pylon', x, y, z, 1, 0, { h: i % 3 === 0 ? 8.5 : 6.5, color: i % 2 ? BLUE : RED }));
    i++;
  }
  return out;
}

// ============================================================================================
// STAGE 1 — PALM ESPLANADE, 4:47 PM. A raised promenade over the lower city. Low gold sun.
// ============================================================================================
const esplanade = {
  id: 'esplanade',
  index: 0,
  theme: 'esplanade',
  music: 'stage1',
  length: 172,
  spawn: { x: 2, y: 0 },
  exitX: 165,
  bounds: { x0: -7, x1: 172, y0: -3.2, y1: 15 },
  pit: { y: -2.3, kind: 'canal' },

  solids: [
    S(-16, -8, 50, 8, 'esplanade'),      // -16 .. 34, top 0
    S(38, -8, 24, 8, 'esplanade'),       // 38 .. 62, top 0
    S(54, 0, 5, 1.3, 'planter'),         // 54 .. 59, top 1.3 (the ledge of the title pose)
    S(62, -8, 18, 9.6, 'esplanade'),     // 62 .. 80, top 1.6
    S(84, -8, 26, 8, 'plaza'),           // 84 .. 110, top 0
    S(110, -8, 3, 9.2, 'steps'),         // 110 .. 113, top 1.2
    S(113, -8, 15, 10.4, 'bridge'),      // 113 .. 128, top 2.4
    S(131.5, -8, 8.5, 10.4, 'bridge'),   // 131.5 .. 140, top 2.4
    S(140, -8, 38, 8, 'esplanade')       // 140 .. 178, top 0
  ],

  oneway: [
    OW(55.5, 3.9, 5, 'awning'),
    OW(92, 2.8, 5, 'awning'),
    OW(100, 2.8, 5, 'awning'),
    OW(146, 2.8, 6, 'awning')
  ],

  ladders: [],

  props: [
    // the yard corner where the day begins
    P('hatchback', -4.8, 0, -2.0, 1, 0.1),
    P('punchClock', 0.95, 0, -1.05),
    P('sign', 3.6, 0, -2.4, 1, 0, { text: 'MERIDIA MUNICIPAL WORKS · YARD 6', style: 'municipal' }),
    P('cone', -2.2, 0, 0.9),
    P('cone', -0.9, 0, 1.15),
    P('barrier', 6.2, 0, -2.7, 1, 0.08),

    // palms on the promenade
    P('palm', 7.5, 0, -3.3, 1, 0, { h: 7.2, bend: 0.45, seed: 11 }),
    P('palm', 17, 0, -3.6, 1, 0, { h: 8.4, bend: -0.35, seed: 12 }),
    P('palm', 28.5, 0, -3.2, 1, 0, { h: 6.8, bend: 0.6, seed: 13 }),
    P('palm', 41, 0, -3.5, 1, 0, { h: 8.0, bend: 0.3, seed: 14 }),
    P('palm', 50, 0, -3.4, 1, 0, { h: 7.4, bend: -0.5, seed: 15 }),
    P('palm', 66, 1.6, -3.3, 1, 0, { h: 7.8, bend: 0.4, seed: 16 }),
    P('palm', 77, 1.6, -3.6, 1, 0, { h: 6.9, bend: -0.3, seed: 17 }),
    P('palm', 87, 0, -5.2, 1, 0, { h: 8.6, bend: 0.5, seed: 18 }),
    P('palm', 98, 0, -5.4, 1, 0, { h: 7.3, bend: -0.45, seed: 19 }),
    P('palm', 108, 0, -5.0, 1, 0, { h: 8.1, bend: 0.35, seed: 20 }),
    P('palm', 144, 0, -3.4, 1, 0, { h: 7.6, bend: 0.5, seed: 21 }),
    P('palm', 155, 0, -3.5, 1, 0, { h: 8.3, bend: -0.4, seed: 22 }),
    P('palm', 168, 0, -3.3, 1, 0, { h: 7.0, bend: 0.3, seed: 23 }),
    // palms rising from the canal banks, in front of the lane (quick foreground wipes)
    P('palm', 36, -3, 4.3, 1, 0, { h: 10.5, bend: 0.25, seed: 31 }),
    P('palm', 82, -3, 4.5, 1, 0, { h: 11, bend: -0.2, seed: 32 }),
    P('palm', 129.8, -3, 4.2, 1, 0, { h: 12, bend: 0.2, seed: 33 }),

    // street furniture
    P('lamp', 13, 0, -3.7, 1, 0, { theme: 'esplanade' }),
    P('lamp', 32, 0, -3.7, 1, 0, { theme: 'esplanade' }),
    P('lamp', 45, 0, -3.7, 1, 0, { theme: 'esplanade' }),
    P('lamp', 72, 1.6, -3.7, 1, 0, { theme: 'esplanade' }),
    P('lamp', 92, 0, -5.7, 1, 0, { theme: 'esplanade' }),
    P('lamp', 104, 0, -5.7, 1, 0, { theme: 'esplanade' }),
    P('lamp', 151, 0, -3.7, 1, 0, { theme: 'esplanade' }),
    P('lamp', 163, 0, -3.7, 1, 0, { theme: 'esplanade' }),
    P('sign', 10.5, 0, -3.0, 1, 0, { text: 'PALM ESPLANADE', style: 'street' }),
    P('sign', 21, 0, -2.5, 1, 0, { text: 'NOTICE OF RECLAMATION', style: 'halcyon' }),
    P('sign', 86.5, 0, -4.8, 1, 0, { text: 'PLAZA OF THE DOMES', style: 'street' }),
    P('sign', 141.8, 0, -3.0, 1, 0, { text: 'NO SWIMMING IN CANAL', style: 'municipal' }),
    P('sign', 159, 0, -2.6, 1, 0, { text: 'PUMP STATION 6 →', style: 'municipal' }),
    P('vent', 48, 0, -2.7),
    P('vent', 70, 1.6, -2.9),
    P('vent', 95.5, 0, -4.6),
    P('crate', 15.5, 0, -2.4, 1, 0.3, { s: 1 }),
    P('crate', 16.7, 0, -2.9, 0.8, -0.2, { s: 1 }),
    P('crate', 89, 0, -4.3, 1, 0.5, { s: 1 }),
    P('crate', 160.5, 0, -2.7, 1, 0.15, { s: 1 }),
    P('barrier', 60.5, 0, -2.4, 1, -0.1),
    P('barrier', 141.2, 0, -1.9, 1, 0.2),
    P('cone', 33.2, 0, -1.2),
    P('cone', 38.8, 0, -1.3),
    P('cone', 111.5, 1.2, -2.2),
    P('railing', 120.5, 2.4, -2.4, 1, 0, { w: 15 }),
    P('railing', 135.75, 2.4, -2.4, 1, 0, { w: 8.5 }),
    P('pipe', 33, -1.1, -3.0, 1, 0, { points: [[0, 0, 0], [6, 0, 0]], r: 0.34, flanges: true, valve: false }),
    P('pipe', 79, -1.3, -2.6, 1, 0, { points: [[0, 0, 0], [2.2, 0, 0], [2.2, 0.9, 0], [6, 0.9, 0]], r: 0.3, flanges: true, valve: true }),
    P('pipe', 127, 0.4, -1.8, 1, 0, { points: [[0, 0, 0], [5.5, 0, 0]], r: 0.4, flanges: true, valve: false }),
    P('gantry', 121, 2.4, -1.9, 1, 0, { w: 6, h: 3.4 }),

    // the lower city behind the promenade (ground at y = -3)
    P('dome', 14, -3, -9, 1, 0, { r: 3.2, gold: true, antenna: true, hatch: true }),
    P('dome', 27, -3, -15.5, 1, 0, { r: 5.5, gold: false, antenna: false, hatch: true }),
    P('dome', 49, -3, -8.2, 1, 0, { r: 2.3, gold: true, antenna: false, hatch: false }),
    P('dome', 58, -3, -12, 1, 0, { r: 4.2, gold: false, antenna: true, hatch: true }),
    P('dome', 71, -3, -9.5, 1, 0, { r: 3.0, gold: true, antenna: true, hatch: false }),
    P('dome', 97, -3, -18, 1, 0, { r: 6.5, gold: true, antenna: true, hatch: true }),
    P('dome', 118, -3, -8.6, 1, 0, { r: 3.1, gold: false, antenna: false, hatch: true }),
    P('dome', 127, -3, -12.5, 1, 0, { r: 2.4, gold: true, antenna: false, hatch: false }),
    P('dome', 150, -3, -13, 1, 0, { r: 4.6, gold: true, antenna: true, hatch: true }),
    P('dome', 170, -3, -10, 1, 0, { r: 3.4, gold: false, antenna: true, hatch: false }),
    P('tower', 40, -3, -21, 1, 0.08, { levels: 5, w: 13, h: 17, d: 11, lit: true }),
    P('tower', 80, -3, -25, 1, -0.06, { levels: 6, w: 16, h: 22, d: 13, lit: true }),
    P('tower', 112, -3, -21, 1, 0.1, { levels: 4, w: 12, h: 13, d: 10, lit: true }),
    P('tower', 137, -3, -27, 1, -0.04, { levels: 7, w: 18, h: 26, d: 14, lit: true }),
    P('tower', 3, -3, -24, 1, 0.05, { levels: 5, w: 15, h: 19, d: 12, lit: true }),
    P('tower', 166, -3, -20, 1, 0.07, { levels: 5, w: 13, h: 16, d: 11, lit: true }),
    P('turretDeco', 62.5, -3, -7.6, 1, 0.4),
    P('turretDeco', 124, -3, -8.2, 1, -0.3),
    P('billboard', 33, -3, -9.5, 1, 0.12, { text: 'COMING SOON: HALCYON PALMS RESORT & SPA' }),
    P('billboard', 104, -3, -10.5, 1, -0.1, { text: 'YOUR NEIGHBOURHOOD, RECLAIMED.' }),
    P('palm', 21, -3, -8.5, 1.2, 0, { h: 9.5, bend: 0.4, seed: 41 }),
    P('palm', 44.5, -3, -10.5, 1.2, 0, { h: 10.5, bend: -0.3, seed: 42 }),
    P('palm', 66, -3, -13.5, 1.3, 0, { h: 11, bend: 0.5, seed: 43 }),
    P('palm', 90, -3, -9, 1.2, 0, { h: 9.8, bend: -0.4, seed: 44 }),
    P('palm', 133, -3, -9.4, 1.2, 0, { h: 10.2, bend: 0.35, seed: 45 }),
    P('palm', 158, -3, -8.8, 1.2, 0, { h: 9.6, bend: -0.45, seed: 46 }),
    P('pipe', 8, -3, -6.4, 1, 0, { points: [[0, 0.6, 0], [9, 0.6, 0], [9, 2.2, 0], [20, 2.2, 0]], r: 0.36, flanges: true, valve: true }),
    P('pipe', 142, -3, -6.2, 1, 0, { points: [[0, 0.7, 0], [12, 0.7, 0], [12, 2.0, 0], [24, 2.0, 0]], r: 0.36, flanges: true, valve: true })
  ],

  destructibles: [
    D('crate', 23.6, 0),
    D('crate', 24.8, 0),
    D('billboard', 73, 1.6),
    D('crate', 90.4, 0),
    D('tank', 102.5, 0, 1),
    D('tank', 105, 0, 1),
    D('crate', 147.5, 0),
    D('tank', 158.5, 0, 2)
  ],

  pickups: [
    PK('coffee', 30, 1.1),
    PK('ibuprofen', 58, 4.9),
    PK('overtime', 74.5, 2.7),
    PK('nozzle', 94.5, 3.8),
    PK('lumbar', 102.5, 3.8),
    PK('lumbar', 136, 3.5),
    PK('sandwich', 149, 3.8)
  ],

  waves: [
    W('e1', 9, 0, [
      E('server', 12, 2.6, 0, { pattern: 'sine', dir: -1 }),
      E('server', 14.2, 3.5, 0.15, { pattern: 'sine', dir: -1 }),
      E('server', 16.4, 2.6, 0.3, { pattern: 'sine', dir: -1 })
    ]),
    W('e2', 19, 0, [
      E('hopper', 9.5, 0, 0),
      E('hopper', 13, 0, 0.4),
      E('server', 13, 3.8, 0.2, { pattern: 'swoop', dir: -1 })
    ]),
    W('e3', 39, 0, [
      E('interest', 13, 0, 0, { dir: -1 }),
      E('server', 11, 3.2, 0.1, { pattern: 'strafe', dir: -1 }),
      E('server', -9, 3.6, 0.5, { pattern: 'swoop', dir: 1 })
    ]),
    W('e4', 53, 0, [
      E('turret', 16, 1.6, 0, { mount: 'floor' }),
      E('hopper', 12, 1.6, 0.2)
    ]),
    W('e5', 67, 1.6, [
      E('server', 11, 2.8, 0, { pattern: 'sine', dir: -1 }),
      E('server', 13, 3.6, 0.2, { pattern: 'sine', dir: -1 }),
      E('server', -9, 3.0, 0.6, { pattern: 'swoop', dir: 1 }),
      E('interest', 12, 0, 0.9, { dir: -1 })
    ]),
    W('e6', 86, 0, [
      E('bailiff', 9.5, 0, 0, { dir: -1 }),
      E('bailiff', 15, 0, 0.3, { dir: -1 }),
      E('server', 12, 3.4, 0.2, { pattern: 'strafe', dir: -1 }),
      E('server', 14.5, 4.0, 0.5, { pattern: 'strafe', dir: -1 })
    ]),
    W('e7', 97, 0, [
      E('interest', 12, 0, 0, { dir: -1 }),
      E('interest', -10, 0, 0.4, { dir: 1 }),
      E('hopper', 10.5, 0, 0.2)
    ]),
    W('e8', 114, 2.4, [
      E('turret', 11.5, 0, 0, { mount: 'floor' }),
      E('server', 10, 2.6, 0.1, { pattern: 'sine', dir: -1 }),
      E('server', 12, 3.4, 0.3, { pattern: 'sine', dir: -1 }),
      E('server', 14, 2.6, 0.5, { pattern: 'sine', dir: -1 })
    ]),
    W('e9', 124, 2.4, [
      E('appraiser', 11, 3.4, 0, { side: 1 }),
      E('hopper', 10.5, 0, 0.3)
    ]),
    W('e10', 142, 0, [
      E('bailiff', 10, 0, 0, { dir: -1 }),
      E('interest', 14, 0, 0.3, { dir: -1 }),
      E('interest', 17, 0, 0.8, { dir: -1 }),
      E('server', 11, 3.0, 0.2, { pattern: 'swoop', dir: -1 }),
      E('server', 13, 3.8, 0.5, { pattern: 'swoop', dir: -1 }),
      E('server', -9, 3.4, 0.9, { pattern: 'swoop', dir: 1 })
    ]),
    W('e11', 152, 0, [
      E('hopper', 10, 0, 0),
      E('appraiser', 11, 3.6, 0.4, { side: 1 })
    ])
  ],

  beats: [
    B('title', 56.5, 1.3),
    B('car', -3.2, 0),
    B('clock', 0.25, 0),
    B('go', 3, 0),
    B('plaza', 85.5, 0),
    B('bridge', 114.5, 2.4),
    B('exit', 165, 0)
  ],

  callAt: [{ x: 96, id: 'josie' }],

  light: {
    sunColor: 0xffd2a0, sunDir: [-0.38, 0.66, 0.64], sunIntensity: 3.3,
    sky: 0xa8c8ff, ground: 0x8a5fa8, hemi: 1.15,
    rimColor: 0xffa040, rimStrength: 1.5, rimDir: [0.55, 0.3, -0.78],
    fog: 0xe6b8d6, fogNear: 28, fogFar: 300,
    exposure: 1.05, bloom: 0.7,
    grade: { tint: 0xfff3e2, saturation: 1.14, contrast: 1.06, vignette: 0.3 },
    heat: 0.35
  },

  backdrop: {
    groundY: -3, groundColor: 0xcdb8e8,
    zenith: 0x2f5fd8, horizon: 0xffc9a0, haze: 0xd9a8e0,
    sunDir: [0.42, 0.2, -0.88], sunColor: 0xfff0c0, sunSize: 0.07, sunGlow: 1.0,
    cloudLit: 0xfff1dc, cloudShade: 0xb48ad0, cloudAmount: 0.55,
    smoke: 0x4a3560, fireGlow: 0xff8a2a, smokeAmount: 0.75, stars: 0,
    gridA: RED, gridB: BLUE, gridIntensity: 0.55, gridY: -3.05,
    cityTint: [0xb9a4ee, 0x9d8fe0, 0x8f9be8],
    blastEvery: 2.2, drones: 0.5, searchlights: 0
  }
};

// ============================================================================================
// STAGE 2 — PUMP STATION 6, "THE STACKS", 5:12 PM. A purple ziggurat climbed by ladder.
// ============================================================================================
const stacks = {
  id: 'stacks',
  index: 1,
  theme: 'stacks',
  music: 'stage2',
  length: 132,
  spawn: { x: 2, y: 0 },
  exitX: 128,
  bounds: { x0: -4, x1: 132, y0: -4, y1: 30 },
  pit: { y: -4, kind: 'none' },

  solids: [
    S(-16, -10, 38, 10, 'steel'),        // A: -16 .. 22, top 0
    S(22, -10, 22, 15, 'tower'),         // B: 22 .. 44, top 5
    S(44, -10, 28, 20, 'tower'),         // C: 44 .. 72, top 10
    S(72, -10, 4, 15, 'shaft'),          // shaft floor: 72 .. 76, top 5 (a missed jump costs a ladder)
    S(76, -10, 16, 20, 'tower'),         // C2: 76 .. 92, top 10
    S(92, -10, 42, 25, 'tower'),         // D: 92 .. 134, top 15
    S(57.2, 11.15, 1.7, 1.0, 'pipe')     // low main across terrace C: slide under or jump over
  ],

  oneway: [
    OW(8, 2.8, 5, 'gantry'),
    OW(20.7, 5, 1.3, 'landing'),
    OW(28, 7.8, 5, 'gantry'),
    OW(42.7, 10, 1.3, 'landing'),
    OW(62, 12.8, 5, 'gantry'),
    OW(74.7, 10, 1.3, 'landing'),
    OW(90.7, 15, 1.3, 'landing'),
    OW(118, 17.8, 5, 'gantry')
  ],

  ladders: [
    LAD(21.45, 0, 5),
    LAD(43.45, 5, 10),
    LAD(75.45, 5, 10),
    LAD(91.45, 10, 15)
  ],

  props: [
    // terrace A: the pump yard
    P('sign', 4.2, 0, -2.0, 1, 0, { text: 'PUMP STATION 6', style: 'municipal' }),
    P('tank', 14.5, 0, -3.2, 1.2, 0, { r: 1.0, h: 2.6 }),
    P('tank', 17.2, 0, -3.6, 1.0, 0, { r: 1.0, h: 2.6 }),
    P('pipe', -2, 0, -2.8, 1, 0, { points: [[0, 0.5, 0], [8, 0.5, 0], [8, 2.4, 0], [15, 2.4, 0], [15, 0.5, 0]], r: 0.3, flanges: true, valve: true }),
    P('lamp', 6, 0, -4.2, 1, 0, { theme: 'stacks' }),
    P('vent', 11.5, 0, -2.2),
    P('gantry', 10.5, 0, -1.6, 1, 0, { w: 5, h: 2.8 }),
    P('cone', 19.2, 0, 1.0),
    P('barrier', 1.2, 0, -2.6, 1, 0.1),
    P('railing', 3, 0, -4.8, 1, 0, { w: 36 }),

    // terrace B
    P('pipe', 24, 5, -2.8, 1, 0, { points: [[0, 0.5, 0], [7, 0.5, 0], [7, 2.6, 0], [17, 2.6, 0], [17, 0.5, 0], [19.5, 0.5, 0]], r: 0.3, flanges: true, valve: true }),
    P('vent', 26.5, 5, -1.9),
    P('gantry', 30.5, 5, -1.6, 1, 0, { w: 5, h: 2.8 }),
    P('lamp', 33.5, 5, -4.4, 1, 0, { theme: 'stacks' }),
    P('dome', 30, 5, -7.6, 1, 0, { r: 2.4, gold: true, antenna: true, hatch: true }),
    P('palm', 38.5, 5, -6.2, 1, 0, { h: 6.5, bend: 0.4, seed: 51, tag: true }),
    P('sign', 40.2, 5, -2.2, 1, 0, { text: 'SEIZED', style: 'halcyon' }),
    P('turretDeco', 25, 5, -8.8, 1, 0.3),

    // terrace C: the gauntlet
    P('pipe', 44.5, 10, -3.0, 1, 0, { points: [[0, 0.6, 0], [10, 0.6, 0], [10, 3.2, 0], [22, 3.2, 0], [22, 0.6, 0], [27, 0.6, 0]], r: 0.34, flanges: true, valve: true }),
    P('vent', 48, 10, -2.1),
    P('vent', 66, 10, -1.8),
    P('steam', 58, 12.2, -0.3),
    P('gantry', 64.5, 10, -1.6, 1, 0, { w: 5, h: 2.8 }),
    P('lamp', 51, 10, -4.6, 1, 0, { theme: 'stacks' }),
    P('lamp', 69, 10, -4.6, 1, 0, { theme: 'stacks' }),
    P('dome', 53, 10, -8.2, 1, 0, { r: 2.8, gold: true, antenna: false, hatch: true }),
    P('dome', 63.5, 10, -7.4, 1, 0, { r: 1.8, gold: false, antenna: true, hatch: false }),
    P('sign', 46.4, 10, -2.0, 1, 0, { text: 'MIND YOUR HEAD', style: 'hazard' }),

    // the shaft
    P('steam', 73.6, 5, -0.6),
    P('pipe', 72.2, 5, -1.6, 1, 0, { points: [[0, 0.4, 0], [3.6, 0.4, 0]], r: 0.26, flanges: true, valve: false }),

    // terrace C2: where the phone rings
    P('vent', 80, 10, -2.2),
    P('lamp', 84, 10, -4.6, 1, 0, { theme: 'stacks' }),
    P('palm', 87.5, 10, -6.4, 1, 0, { h: 6.2, bend: -0.35, seed: 52, tag: true }),
    P('tank', 81.5, 10, -6.5, 1.1, 0, { r: 1.0, h: 2.6 }),
    P('sign', 88.6, 10, -2.0, 1, 0, { text: 'FUEL DECK ↑', style: 'hazard' }),

    // terrace D: the fuel deck
    P('sign', 97, 15, -2.0, 1, 0, { text: 'DANGER — FUEL', style: 'hazard' }),
    P('pipe', 98, 15, -3.2, 1, 0, { points: [[0, 0.5, 0], [24, 0.5, 0], [24, 2.8, 0], [34, 2.8, 0]], r: 0.36, flanges: true, valve: true }),
    P('vent', 96, 15, -2.3),
    P('vent', 124, 15, -2.3),
    P('gantry', 120.5, 15, -1.6, 1, 0, { w: 5, h: 2.8 }),
    P('lamp', 106, 15, -4.6, 1, 0, { theme: 'stacks' }),
    P('lamp', 122, 15, -4.6, 1, 0, { theme: 'stacks' }),
    P('dome', 104, 15, -8.0, 1, 0, { r: 3.0, gold: true, antenna: true, hatch: true }),
    P('dome', 116, 15, -7.6, 1, 0, { r: 2.2, gold: false, antenna: false, hatch: true }),
    P('turretDeco', 110.5, 15, -9.2, 1, -0.3),
    P('sign', 129, 15, -2.2, 1, 0, { text: 'THE GRID →', style: 'municipal' }),

    // neighbouring stepped towers rising from far below (ground at y = -10)
    P('tower', 6, -10, -19, 1, 0.1, { levels: 6, w: 16, h: 30, d: 12, lit: true }),
    P('tower', 36, -10, -25, 1, -0.05, { levels: 8, w: 20, h: 44, d: 14, lit: true }),
    P('tower', 62, -10, -20, 1, 0.08, { levels: 7, w: 14, h: 38, d: 12, lit: true }),
    P('tower', 86, -10, -27, 1, -0.08, { levels: 9, w: 22, h: 52, d: 15, lit: true }),
    P('tower', 112, -10, -21, 1, 0.06, { levels: 8, w: 16, h: 46, d: 12, lit: true }),
    P('tower', 136, -10, -26, 1, -0.04, { levels: 9, w: 20, h: 56, d: 14, lit: true }),
    P('tower', -12, -10, -24, 1, 0.04, { levels: 7, w: 18, h: 36, d: 13, lit: true }),
    P('billboard', 20, -10, -14, 1.6, 0.1, { text: 'HALCYON: WE HOLD THE NOTE' }),
    P('billboard', 100, 15, -10.2, 1, -0.08, { text: 'FUTURE SITE OF POOL BAR' })
  ],

  destructibles: [
    D('crate', 12, 0),
    D('crate', 13.2, 0),
    D('tank', 35, 5, 2),
    D('tank', 37, 5, 2),
    D('crate', 82.5, 10),
    D('tank', 100, 15, 1),
    D('tank', 104, 15, 1),
    D('tank', 108, 15, 1),
    D('tank', 112, 15, 1),
    D('tank', 116, 15, 1),
    D('tank', 120, 15, 1),
    D('crate', 126.5, 15)
  ],

  pickups: [
    PK('ibuprofen', 10.5, 3.8),
    PK('drawing', 30.5, 8.8),
    PK('coffee', 49.5, 11.1),
    PK('ibuprofen', 64.5, 13.8),
    PK('nozzle', 73.4, 6.1),
    PK('sandwich', 85, 11.1),
    PK('lumbar', 96.5, 16.1),
    PK('overtime', 110, 16.1),
    PK('lumbar', 120.5, 18.8)
  ],

  waves: [
    W('k1', 8, 0, [
      E('server', 11, 3.0, 0, { pattern: 'sine', dir: -1 }),
      E('server', 13.5, 3.9, 0.25, { pattern: 'sine', dir: -1 }),
      E('hopper', 8, 0, 0.1)
    ]),
    W('k2', 23, 5, [
      E('hopper', 8, 0, 0.1),
      E('turret', 15.5, 0, 0, { mount: 'floor' }),
      E('server', 10, 3.0, 0.3, { pattern: 'strafe', dir: -1 }),
      E('server', -8, 3.4, 0.7, { pattern: 'swoop', dir: 1 })
    ]),
    W('k3', 31, 5, [
      E('interest', 10.5, 0, 0, { dir: -1 }),
      E('server', 9, 3.6, 0.2, { pattern: 'sine', dir: -1 })
    ]),
    W('k4', 45, 10, [
      E('turret', 8, 0, 0, { mount: 'floor' }),
      E('turret', 19.5, 2.8, 0.2, { mount: 'floor' }),
      E('server', 11, 3.2, 0.1, { pattern: 'strafe', dir: -1 }),
      E('server', 14, 4.0, 0.4, { pattern: 'strafe', dir: -1 }),
      E('server', 17, 3.2, 0.7, { pattern: 'strafe', dir: -1 })
    ]),
    W('k5', 59, 10, [
      E('bailiff', 9.5, 0, 0, { dir: -1 }),
      E('appraiser', 8, 3.6, 0.3, { side: 1 }),
      E('hopper', 11.5, 0, 0.5)
    ]),
    W('k6', 77, 10, [
      E('server', 9, 2.8, 0, { pattern: 'sine', dir: -1 }),
      E('server', 11, 3.6, 0.2, { pattern: 'sine', dir: -1 }),
      E('server', 13, 2.8, 0.4, { pattern: 'sine', dir: -1 }),
      E('server', 15, 3.6, 0.6, { pattern: 'sine', dir: -1 }),
      E('interest', 12, 0, 0.5, { dir: -1 }),
      E('server', -8, 3.2, 1.2, { pattern: 'swoop', dir: 1 }),
      E('server', 10, 4.2, 1.8, { pattern: 'strafe', dir: -1 }),
      E('server', 12, 3.0, 2.3, { pattern: 'strafe', dir: -1 })
    ]),
    W('k7', 93, 15, [
      E('bailiff', 8.5, 0, 0, { dir: -1 }),
      E('bailiff', 13, 0, 0.1, { dir: -1 }),
      E('bailiff', 18.5, 0, 0.2, { dir: -1 }),
      E('turret', 24, 0, 0, { mount: 'floor' }),
      E('hopper', 15.5, 0, 0.3),
      E('server', 10, 3.6, 0.4, { pattern: 'sine', dir: -1 }),
      E('server', 14, 4.2, 0.6, { pattern: 'sine', dir: -1 })
    ]),
    W('k8', 112, 15, [
      E('appraiser', 10, 3.8, 0, { side: 1 }),
      E('server', 9, 3.0, 0.2, { pattern: 'swoop', dir: -1 }),
      E('server', 12, 3.8, 0.5, { pattern: 'swoop', dir: -1 }),
      E('interest', 13, 0, 0.3, { dir: -1 }),
      E('interest', 16, 0, 0.9, { dir: -1 })
    ])
  ],

  beats: [
    B('start', 2, 0),
    B('ladders', 9, 0),
    B('gauntlet', 40.6, 5),
    B('call', 77.5, 10),
    B('tanks', 90.2, 10),
    B('exit', 128, 15)
  ],

  callAt: [{ x: 79, id: 'linda' }],

  light: {
    sunColor: 0xffb4c8, sunDir: [-0.5, 0.55, 0.67], sunIntensity: 3.0,
    sky: 0x9a8cff, ground: 0x4a2f8a, hemi: 1.2,
    rimColor: 0x5fe0ff, rimStrength: 1.6, rimDir: [0.6, 0.4, -0.7],
    fog: 0x7a58c8, fogNear: 24, fogFar: 240,
    exposure: 1.1, bloom: 0.8,
    grade: { tint: 0xf2eaff, saturation: 1.15, contrast: 1.08, vignette: 0.34 },
    heat: 0.55
  },

  backdrop: {
    groundY: -10, groundColor: 0x6a50b8,
    zenith: 0x3a2fae, horizon: 0xff9ac0, haze: 0x8a5fd0,
    sunDir: [-0.3, 0.12, -0.95], sunColor: 0xffc0a0, sunSize: 0.08, sunGlow: 1.0,
    cloudLit: 0xffc8e0, cloudShade: 0x6a4ab8, cloudAmount: 0.65,
    smoke: 0x35254f, fireGlow: 0xff7a2a, smokeAmount: 0.9, stars: 0.15,
    gridA: RED, gridB: BLUE, gridIntensity: 0.7, gridY: -10.05,
    cityTint: [0x9a7fe8, 0x8068d8, 0x7a78e0],
    blastEvery: 1.8, drones: 0.8, searchlights: 2
  }
};

// ============================================================================================
// STAGE 3 — THE GRID, 5:38 PM. A neon causeway running to the horizon. Everyone at once.
// ============================================================================================
const grid = {
  id: 'grid',
  index: 2,
  theme: 'grid',
  music: 'stage3',
  length: 150,
  spawn: { x: 2, y: 0 },
  exitX: 142,
  bounds: { x0: -4, x1: 150, y0: -4, y1: 15 },
  pit: { y: -4, kind: 'none' },

  solids: [
    S(-16, -8, 176, 8, 'causeway'),      // -16 .. 160, top 0
    S(38, 0, 3.5, 1.3, 'neonBlock'),     // a hop
    S(88, 0, 3.5, 1.3, 'neonBlock'),     // a three-step barricade
    S(91.5, 0, 4, 2.6, 'neonBlock'),
    S(95.5, 0, 3.5, 1.3, 'neonBlock')
  ],

  oneway: [
    OW(12, 2.8, 5, 'neon'),
    OW(22, 2.9, 5, 'neon'),
    OW(48, 2.8, 5, 'neon'),
    OW(104, 2.9, 6, 'neon'),
    OW(114, 2.9, 6, 'neon')
  ],

  ladders: [],

  props: [
    ...pylonRow(0, 156, 12, -4.0),
    P('sign', 5, 0, -2.6, 1, 0, { text: 'THE GRID · NO STOPPING', style: 'neon' }),
    P('sign', 58, 0, -2.8, 1, 0, { text: 'FINAL NOTICE', style: 'halcyon' }),
    P('sign', 134, 0, -2.6, 1, 0, { text: 'REGIONAL HEAD OFFICE →', style: 'halcyon' }),
    P('lamp', 18, 0, -3.6, 1, 0, { theme: 'grid' }),
    P('lamp', 42, 0, -3.6, 1, 0, { theme: 'grid' }),
    P('lamp', 66, 0, -3.6, 1, 0, { theme: 'grid' }),
    P('lamp', 78, 0, -3.6, 1, 0, { theme: 'grid' }),
    P('lamp', 102, 0, -3.6, 1, 0, { theme: 'grid' }),
    P('lamp', 126, 0, -3.6, 1, 0, { theme: 'grid' }),
    P('barrier', 33, 0, -2.4, 1, 0.15),
    P('barrier', 84.5, 0, -2.2, 1, -0.1),
    P('cone', 36.6, 0, 1.2),
    P('cone', 86.6, 0, 1.3),
    P('crate', 53, 0, -2.6, 1, 0.3, { s: 1 }),
    P('crate', 123, 0, -2.8, 1, -0.2, { s: 1 }),
    P('vent', 72, 0, -3.0),
    P('vent', 110, 0, -3.0),

    // the reclaimed district on the grid plane (y = -0.25): lit domes, towers, resort palms in rows
    P('dome', 10, -0.25, -10, 1, 0, { r: 3.6, gold: false, antenna: true, hatch: true }),
    P('dome', 34, -0.25, -14, 1, 0, { r: 5.2, gold: true, antenna: true, hatch: true }),
    P('dome', 60, -0.25, -9.5, 1, 0, { r: 2.8, gold: false, antenna: false, hatch: true }),
    P('dome', 75, -0.25, -16, 1, 0, { r: 6.0, gold: true, antenna: true, hatch: false }),
    P('dome', 99, -0.25, -10.5, 1, 0, { r: 3.2, gold: true, antenna: false, hatch: true }),
    P('dome', 121, -0.25, -13, 1, 0, { r: 4.4, gold: false, antenna: true, hatch: true }),
    P('dome', 146, -0.25, -10, 1, 0, { r: 3.4, gold: true, antenna: true, hatch: false }),
    P('tower', 22, -0.25, -24, 1, 0.06, { levels: 6, w: 15, h: 24, d: 12, lit: true }),
    P('tower', 52, -0.25, -28, 1, -0.05, { levels: 8, w: 18, h: 34, d: 14, lit: true }),
    P('tower', 88, -0.25, -25, 1, 0.08, { levels: 7, w: 16, h: 28, d: 12, lit: true }),
    P('tower', 112, -0.25, -30, 1, -0.06, { levels: 9, w: 20, h: 40, d: 15, lit: true }),
    P('tower', 140, -0.25, -24, 1, 0.04, { levels: 6, w: 15, h: 22, d: 12, lit: true }),
    P('palm', 18, -0.25, -7.5, 1.1, 0, { h: 8.5, bend: 0.3, seed: 61, tag: true }),
    P('palm', 26, -0.25, -7.5, 1.1, 0, { h: 8.5, bend: 0.3, seed: 62, tag: true }),
    P('palm', 44, -0.25, -8.0, 1.1, 0, { h: 9.0, bend: -0.3, seed: 63, tag: true }),
    P('palm', 52, -0.25, -8.0, 1.1, 0, { h: 9.0, bend: -0.3, seed: 64, tag: true }),
    P('palm', 68, -0.25, -7.8, 1.1, 0, { h: 8.8, bend: 0.35, seed: 65, tag: true }),
    P('palm', 84, -0.25, -7.8, 1.1, 0, { h: 8.8, bend: -0.35, seed: 66, tag: true }),
    P('palm', 108, -0.25, -8.2, 1.1, 0, { h: 9.2, bend: 0.3, seed: 67, tag: true }),
    P('palm', 132, -0.25, -7.6, 1.1, 0, { h: 8.6, bend: -0.3, seed: 68, tag: true }),
    P('palm', 62, -0.25, 4.6, 1, 0, { h: 9.5, bend: 0.2, seed: 69 }),
    P('billboard', 47, -0.25, -11, 1.3, 0.08, { text: 'HALCYON RECLAMATION — WE OWN TOMORROW' }),
    P('billboard', 93, -0.25, -12, 1.3, -0.08, { text: 'NOW LEASING: YOUR OLD STREET' }),
    P('turretDeco', 28.5, -0.25, -9.4, 1, 0.3),
    P('turretDeco', 115, -0.25, -8.8, 1, -0.4)
  ],

  destructibles: [
    D('crate', 9, 0),
    D('billboard', 30, 0),
    D('crate', 110.5, 0),
    D('tank', 128, 0, 1),
    D('tank', 131, 0, 1)
  ],

  pickups: [
    PK('nozzle', 14.5, 3.8),
    PK('coffee', 24.5, 3.9),
    PK('lumbar', 36, 1.1),
    PK('lumbar', 56, 1.1),
    PK('drawing', 84, 1.1),
    PK('ibuprofen', 93.5, 3.7),
    PK('sandwich', 107, 3.9),
    PK('overtime', 117, 3.9)
  ],

  waves: [
    W('g1', 6, 0, [
      E('server', 11, 2.6, 0, { pattern: 'sine', dir: -1 }),
      E('server', 13, 3.4, 0.15, { pattern: 'sine', dir: -1 }),
      E('server', 15, 2.6, 0.3, { pattern: 'sine', dir: -1 }),
      E('server', 17, 3.4, 0.45, { pattern: 'sine', dir: -1 }),
      E('interest', 12, 0, 0.2, { dir: -1 }),
      E('interest', 16, 0, 0.7, { dir: -1 })
    ]),
    W('g2', 18, 0, [
      E('hopper', 10, 0, 0),
      E('hopper', 13, 0, 0.3),
      E('bailiff', 15.5, 0, 0.1, { dir: -1 }),
      E('appraiser', 10, 3.8, 0.5, { side: 1 })
    ]),
    W('g3', 30, 0, [
      E('turret', 14.5, 0, 0, { mount: 'floor' }),
      E('turret', 20.5, 2.8, 0.1, { mount: 'floor' }),
      E('server', 10, 3.2, 0.2, { pattern: 'strafe', dir: -1 }),
      E('server', 12.5, 4.0, 0.5, { pattern: 'strafe', dir: -1 }),
      E('server', -9, 3.4, 0.8, { pattern: 'swoop', dir: 1 })
    ]),
    W('g4', 46, 0, [
      E('interest', 11, 0, 0, { dir: -1 }),
      E('interest', 14, 0, 0.4, { dir: -1 }),
      E('interest', -9, 0, 0.8, { dir: 1 }),
      E('hopper', 12.5, 0, 0.2),
      E('hopper', 16, 0, 0.6)
    ]),
    // the biggest crowd of the day
    W('crowd', 62, 0, [
      E('server', 9, 2.6, 0, { pattern: 'sine', dir: -1 }),
      E('server', 10.5, 3.5, 0.1, { pattern: 'sine', dir: -1 }),
      E('server', 12, 4.4, 0.2, { pattern: 'sine', dir: -1 }),
      E('server', 13.5, 2.9, 0.3, { pattern: 'sine', dir: -1 }),
      E('server', 15, 3.8, 0.4, { pattern: 'sine', dir: -1 }),
      E('server', -9, 3.0, 0.3, { pattern: 'swoop', dir: 1 }),
      E('server', -10.5, 4.0, 0.5, { pattern: 'swoop', dir: 1 }),
      E('server', -12, 3.2, 0.7, { pattern: 'swoop', dir: 1 }),
      E('interest', 10, 0, 0.1, { dir: -1 }),
      E('interest', 13, 0, 0.5, { dir: -1 }),
      E('interest', -10, 0, 0.6, { dir: 1 }),
      E('hopper', 9.5, 0, 0.2),
      E('hopper', 12.5, 0, 0.5),
      E('hopper', -9.5, 0, 0.8),
      E('bailiff', 11, 0, 0, { dir: -1 }),
      E('bailiff', 15, 0, 0.3, { dir: -1 }),
      E('bailiff', -11.5, 0, 0.9, { dir: 1 }),
      E('appraiser', 10, 4.6, 0.4, { side: 1 }),
      E('appraiser', -9, 4.8, 1.0, { side: -1 }),
      E('server', 11, 5.0, 1.2, { pattern: 'strafe', dir: -1 }),
      E('server', 14, 4.6, 1.5, { pattern: 'strafe', dir: -1 }),
      E('server', 16, 2.6, 1.8, { pattern: 'sine', dir: -1 })
    ]),
    W('g6', 100, 0, [
      E('bailiff', 9, 0, 0, { dir: -1 }),
      E('bailiff', 14, 0, 0.3, { dir: -1 }),
      E('turret', 7.5, 2.9, 0, { mount: 'floor' }),
      E('turret', 17, 2.9, 0.1, { mount: 'floor' }),
      E('appraiser', 11, 4.4, 0.4, { side: 1 }),
      E('appraiser', -9, 4.6, 0.9, { side: -1 }),
      E('server', 10, 3.4, 0.2, { pattern: 'sine', dir: -1 }),
      E('server', 12, 4.2, 0.4, { pattern: 'sine', dir: -1 }),
      E('server', 14, 3.4, 0.6, { pattern: 'sine', dir: -1 }),
      E('server', 16, 4.2, 0.8, { pattern: 'sine', dir: -1 })
    ]),
    W('g7', 120, 0, [
      E('interest', 10, 0, 0, { dir: -1 }),
      E('interest', 13, 0, 0.3, { dir: -1 }),
      E('interest', 16, 0, 0.6, { dir: -1 }),
      E('interest', -9, 0, 0.9, { dir: 1 }),
      E('hopper', 11.5, 0, 0.2),
      E('hopper', 14.5, 0, 0.5),
      E('server', 10, 3.0, 0.1, { pattern: 'swoop', dir: -1 }),
      E('server', 12, 3.8, 0.3, { pattern: 'swoop', dir: -1 }),
      E('server', 14, 3.0, 0.5, { pattern: 'swoop', dir: -1 }),
      E('server', -9, 3.6, 0.8, { pattern: 'swoop', dir: 1 })
    ])
  ],

  beats: [
    B('start', 3, 0),
    B('crowdRun', 44, 0),
    B('crowd', 66, 0),
    B('exit', 142, 0)
  ],

  callAt: [{ x: 24, id: 'gary' }],

  light: {
    sunColor: 0xb4c4ff, sunDir: [-0.3, 0.7, 0.65], sunIntensity: 2.7,
    sky: 0x6a7cff, ground: 0xff4a7a, hemi: 1.35,
    rimColor: 0xff3a9a, rimStrength: 1.9, rimDir: [0.5, 0.35, -0.8],
    fog: 0x2a2470, fogNear: 30, fogFar: 320,
    exposure: 1.2, bloom: 1.0,
    grade: { tint: 0xeaf0ff, saturation: 1.2, contrast: 1.08, vignette: 0.36 },
    heat: 0.2
  },

  backdrop: {
    groundY: -0.25, groundColor: 0x1a1a5a,
    zenith: 0x141c6a, horizon: 0xa83ad0, haze: 0x3a2a90,
    sunDir: [0.25, 0.3, -0.92], sunColor: 0xdfe6ff, sunSize: 0.05, sunGlow: 0.7,
    cloudLit: 0x8a7ae8, cloudShade: 0x2a2470, cloudAmount: 0.4,
    smoke: 0x1e1848, fireGlow: 0xff6a2a, smokeAmount: 0.6, stars: 1,
    gridA: RED, gridB: BLUE, gridIntensity: 1.6, gridY: -0.27,
    cityTint: [0x5a4ac8, 0x4a3ab0, 0x4048b8],
    blastEvery: 1.6, drones: 1.0, searchlights: 4
  }
};

// ============================================================================================
// BOSS — REGIONAL HEAD OFFICE, 5:51 PM. The Closer rises behind the grid at sunset.
// ============================================================================================
const arena = {
  id: 'arena',
  index: 3,
  theme: 'arena',
  music: 'boss',
  length: 34,
  spawn: { x: 3, y: 0 },
  exitX: 9999,
  bounds: { x0: -3, x1: 19, y0: -4, y1: 24 },
  camBounds: { x0: -8, x1: 42, y0: -2, y1: 26 },
  pit: { y: -4, kind: 'none' },

  solids: [
    S(-16, -8, 80, 8, 'arena')           // -16 .. 64, top 0
  ],

  oneway: [
    OW(1.5, 2.8, 4.5, 'neon'),
    OW(10.5, 3.0, 4.5, 'neon')
  ],

  ladders: [],

  props: [
    ...pylonRow(-10, 2, 6, -4.6),
    P('pylon', 40, 0, -5.0, 1.2, 0, { h: 9, color: RED }),
    P('pylon', 46, 0, -5.0, 1.2, 0, { h: 9, color: BLUE }),
    P('sign', -1.2, 0, -2.8, 1, 0, { text: 'HALCYON RECLAMATION · REGIONAL HEAD OFFICE', style: 'halcyon' }),
    P('sign', 7.5, 0, -3.2, 1, 0, { text: 'VISITORS MUST SIGN IN', style: 'halcyon' }),
    P('lamp', 2.5, 0, -4.4, 1, 0, { theme: 'grid' }),
    P('lamp', 15.5, 0, -4.4, 1, 0, { theme: 'grid' }),
    P('barrier', -1.8, 0, 1.4, 1, 0.2),
    P('cone', 0.4, 0, 1.6),
    P('cone', 17.2, 0, 1.7),
    P('crate', 5.2, 0, -3.4, 1, 0.3, { s: 1 }),
    P('dome', -6, -0.25, -11, 1, 0, { r: 4.0, gold: true, antenna: true, hatch: true }),
    P('dome', 9, -0.25, -13, 1, 0, { r: 3.0, gold: false, antenna: false, hatch: true }),
    P('dome', 44, -0.25, -12, 1, 0, { r: 4.6, gold: true, antenna: true, hatch: false }),
    P('tower', -14, -0.25, -24, 1, 0.08, { levels: 7, w: 16, h: 28, d: 12, lit: true }),
    P('tower', 4, -0.25, -30, 1, -0.04, { levels: 6, w: 15, h: 22, d: 12, lit: true }),
    P('tower', 50, -0.25, -26, 1, 0.05, { levels: 8, w: 18, h: 34, d: 14, lit: true }),
    P('palm', -4, -0.25, -8, 1.1, 0, { h: 8.8, bend: 0.35, seed: 71, tag: true }),
    P('palm', 13, -0.25, -8.4, 1.1, 0, { h: 9.2, bend: -0.3, seed: 72, tag: true }),
    P('palm', 38, -0.25, -8.2, 1.1, 0, { h: 9.0, bend: 0.3, seed: 73, tag: true }),
    P('billboard', 12, -0.25, -17, 1.5, 0, { text: 'PLEASE HOLD FOR THE SENIOR VICE PRESIDENT' })
  ],

  destructibles: [],

  pickups: [
    PK('sandwich', 3.7, 3.8),
    PK('coffee', 12.7, 4.0),
    PK('lumbar', 8.2, 1.1)
  ],

  waves: [],

  beats: [
    B('start', 4, 0),
    B('hold', 8, 0),
    B('boss', 26, 0)
  ],

  callAt: [{ x: 14, id: 'bank' }],

  light: {
    sunColor: 0xffb070, sunDir: [-0.35, 0.6, 0.7], sunIntensity: 3.1,
    sky: 0x8a6cff, ground: 0xff7a3a, hemi: 1.3,
    rimColor: 0xffc24a, rimStrength: 2.0, rimDir: [0.45, 0.3, -0.84],
    fog: 0x6a2a70, fogNear: 30, fogFar: 300,
    exposure: 1.15, bloom: 0.95,
    grade: { tint: 0xfff0e0, saturation: 1.18, contrast: 1.1, vignette: 0.38 },
    heat: 0.6
  },

  backdrop: {
    groundY: -0.25, groundColor: 0x3a1a5a,
    zenith: 0x2a1a7a, horizon: 0xff7a4a, haze: 0x8a3a8a,
    sunDir: [0.1, 0.1, -0.99], sunColor: 0xffd090, sunSize: 0.12, sunGlow: 1.2,
    cloudLit: 0xffb080, cloudShade: 0x5a2a80, cloudAmount: 0.6,
    smoke: 0x2a1838, fireGlow: 0xff7a2a, smokeAmount: 0.95, stars: 0.4,
    gridA: RED, gridB: BLUE, gridIntensity: 1.4, gridY: -0.27,
    cityTint: [0x8a4ab8, 0x6a3aa0, 0x5a40a8],
    blastEvery: 1.2, drones: 1.0, searchlights: 4
  }
};

export const LEVELS = [esplanade, stacks, grid, arena];

export function getLevel(id) {
  for (let i = 0; i < LEVELS.length; i++) {
    if (LEVELS[i].id === id) return LEVELS[i];
  }
  if (typeof id === 'number' && LEVELS[id]) return LEVELS[id];
  return LEVELS[0];
}