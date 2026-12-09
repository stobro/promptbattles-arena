import { LAYERS } from './codex.js';

/*
 * West-to-east survey of the upper keep. All elevations are sole elevations,
 * in the same pixel units as the road. The last road abutment is at x=2512.
 *
 * A portal tests the direction of travel as well as its rectangle. At the
 * east end of choir-stairs there are TWO passages, with a stone floor between
 * them: the upper door goes straight to the throne gallery; the lower door
 * admits the hunter to the machinery under it.
 *
 * Machines have a fixed mounting point (x,y). Faces, anchors and moving art
 * are in machine-local space; the current machine matrix transforms all three.
 * Face endpoints run left to right on an upright supporting face. Pendulum
 * angle zero hangs vertically down. Motion periods and delays are in ticks;
 * amplitudes of rotations are in turns.
 */

function fixed(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const child of Object.values(v)) fixed(child);
    Object.freeze(v);
  }
  return v;
}

function profile(id, material, points, bottom = 240) {
  return {
    id, kind: 'profile', material, layer: LAYERS.SOLID, bottom,
    points: points.map(([x, y]) => ({ x, y }))
  };
}

function ledge(id, x, y, w, material, h = 5) {
  return { id, kind: 'ledge', x, y, w, h, material, layer: LAYERS.ONEWAY };
}

function mark(id, x, y, radius = 6, purpose = 'route') {
  return { id, x, y, radius, purpose };
}

function prop(id, kind, x, y, variant = 0, layer = 'back', details = {}) {
  return { id, kind, x, y, variant, layer, ...details };
}

function bay(id, x, foot, span, spring, rise, variant = 0) {
  return prop(id, 'ribVault', x, foot, variant, 'back', {
    w: span, springY: spring, apexY: spring - rise,
    shaft: 'bundledReeds', capital: 'foldedPalm'
  });
}

function pane(id, x, sill, w, h, pattern, details = {}) {
  return prop(id, 'leadedWindow', x, sill, 0, 'back', {
    w, h, pattern, sill: 'marble', lead: 'lead', ...details
  });
}

function candle(id, x, y, drop, variant = 0) {
  return {
    id, kind: 'candle', x, y, variant, drop, layer: LAYERS.BREAKABLE,
    halo: { x: 0, y: -12, radius: variant === 2 ? 18 : 14, ramp: 'ember' }
  };
}

function perch(id, kind, x, y, facing, stance, details = {}) {
  return { id, kind, x, y, facing, stance, ...details };
}

function trigger(id, kind, x, y, w, h, target, once = true) {
  return { id, kind, bounds: { x, y, w, h }, target, once };
}

function door(id, x, direction, room, landmark, y = -24, h = 266) {
  return {
    id, kind: 'portal', layer: LAYERS.SENSOR,
    bounds: { x, y, w: 5, h }, direction, to: { room, landmark }
  };
}

function face(x1, y1, x2, y2, material) {
  return {
    a: { x: x1, y: y1 }, b: { x: x2, y: y2 },
    layer: LAYERS.MACHINE | LAYERS.ONEWAY, material
  };
}

function anchor(id, x, y, radius = 5) {
  return { id, x, y, radius, layer: LAYERS.ANCHOR };
}

function strip(id, cel, parallax, y, period, seed, ramp) {
  return { id, cel, parallax, y, period, seed, ramp };
}

function vista(id, horizon, layers, motifs, pools, rim = 'silver') {
  return {
    id, horizon, sky: 'night',
    skyStops: [[0, 1], [55, 2], [100, 3], [157, 2], [205, 1]],
    layers, motifs, pools,
    light: { rim, wet: 'cobalt', flashRamp: 'ivory', floorMin: 2 }
  };
}

export const KEEP_VISTAS = fixed([
  vista('palm-nave', 127, [
    strip('apse-shadow', 'recedingApse', 0.12, 140, 229, 0x811a, 'night'),
    strip('rear-screen', 'blindTriforium', 0.32, 151, 146, 0xbb11, 'slate'),
    strip('side-aisle', 'slenderArcade', 0.53, 167, 106, 0xc115, 'stone')
  ], [
    { id: 'nave-rose', cel: 'quatrefoilRose', x: 201, y: 92, parallax: 0.23,
      w: 61, h: 61, after: 'apse-shadow', ramp: 'amethyst' }
  ], [
    { x: 109, y: 167, w: 57, h: 5, ramp: 'cobalt' },
    { x: 304, y: 177, w: 68, h: 4, ramp: 'ruby' }
  ]),
  vista('gulf-height', 152, [
    strip('gulf-far-wall', 'blindTriforium', 0.15, 140, 151, 0x8faa, 'night'),
    strip('gulf-shafts', 'endlessPiers', 0.32, 215, 97, 0x305b, 'slate'),
    strip('organ-pipes', 'silentPositif', 0.53, 202, 134, 0x57ad, 'iron')
  ], [
    { id: 'chain-counterbell', cel: 'suspendedBell', x: 219, y: 107,
      parallax: 0.41, w: 45, h: 70, after: 'gulf-shafts' }
  ], [
    { x: 80, y: 175, w: 32, h: 3, ramp: 'amethyst' },
    { x: 284, y: 175, w: 42, h: 4, ramp: 'gold' }
  ]),
  vista('bridge-crossing', 128, [
    strip('open-hills', 'peakKnife', 0.09, 131, 313, 0x84d2, 'mountain'),
    strip('cloister-roofs', 'knifeRoofBank', 0.21, 153, 189, 0xbb34, 'slate'),
    strip('crossing-bays', 'openArcade', 0.43, 181, 111, 0x1fe1, 'stone')
  ], [
    { id: 'crossing-moon', cel: 'mourningMoon', x: 178, y: 54,
      w: 57, h: 57, parallax: 0.016, before: 'open-hills' }
  ], [
    { x: 238, y: 175, w: 64, h: 3, ramp: 'moon' }
  ], 'moon'),
  vista('choir-loft', 111, [
    strip('bass-pipes', 'silentPositif', 0.18, 139, 168, 0x996a, 'iron'),
    strip('empty-stalls', 'canopiedStalls', 0.34, 163, 88, 0x15e4, 'timber'),
    strip('stair-piers', 'endlessPiers', 0.52, 202, 114, 0x144a, 'slate')
  ], [
    { id: 'loft-bell', cel: 'suspendedBell', x: 251, y: 78,
      w: 35, h: 63, parallax: 0.27, after: 'bass-pipes' }
  ], [
    { x: 39, y: 175, w: 46, h: 4, ramp: 'cobalt' },
    { x: 265, y: 121, w: 54, h: 3, ramp: 'amethyst' }
  ]),
  vista('investiture-apse', 119, [
    strip('radiating-chapels', 'recedingApse', 0.10, 148, 251, 0x90e2, 'night'),
    strip('royal-screen', 'blindTriforium', 0.25, 151, 164, 0xdb93, 'amethyst'),
    strip('royal-aisles', 'slenderArcade', 0.41, 174, 130, 0x6be1, 'marble')
  ], [
    { id: 'last-moon', cel: 'mourningMoon', x: 352, y: 71, parallax: 0.11,
      w: 57, h: 57, after: 'radiating-chapels', safeBand: [0.51, 0.83] }
  ], [
    { x: 220, y: 177, w: 48, h: 4, ramp: 'cobalt' },
    { x: 348, y: 177, w: 106, h: 7, ramp: 'ruby' },
    { x: 424, y: 177, w: 52, h: 3, ramp: 'gold' }
  ], 'ivory')
]);

const nave = {
  id: 'statue-nave', name: 'Nave of the Empty Palms', region: 'keep',
  originX: 2512, width: 416, height: 224, seed: 0x5a76b1,
  vista: 'palm-nave', score: 'stone-litany', route: 'palm-procession',
  climate: { kind: 'interior', density: 0.09, wind: 0.08, mist: 0.17, lightning: [], runoff: false },
  profiles: [
    profile('west-flags', 'marble', [[0,163],[68,163],[100,167],[128,167]]),
    profile('name-aisle', 'stone', [[128,167],[179,174],[228,174],[252,177],[351,177]]),
    profile('east-flags', 'marble', [[351,177],[376,175],[416,175]])
  ],
  ledges: [
    ledge('west-kneeler', 91, 147, 35, 'timber'),
    ledge('west-hand', 119, 122, 35, 'marble', 7),
    ledge('wax-balcony', 154, 100, 46, 'stone', 8),
    ledge('lector-knee', 285, 153, 39, 'marble', 8),
    ledge('lector-hand', 311, 128, 34, 'marble', 7)
  ],
  landmarks: [
    mark('west-door', 14, 163, 5, 'portal'), mark('first-vigil', 56, 163, 6, 'checkpoint'),
    mark('palm-shadow', 112, 167, 8, 'sightline'), mark('open-hand', 138, 122),
    mark('wax-gallery', 178, 100), mark('worn-names', 214, 174),
    mark('statue-fight', 263, 177), mark('east-hand', 327, 128),
    mark('chain-arch', 398, 175, 6, 'portal')
  ],
  props: [
    prop('west-leaves', 'curtainPortal', 28, 163, 1, 'back', { w: 54, h: 111 }),
    bay('bay-one', 101, 166, 121, 66, 49),
    bay('bay-two', 223, 174, 123, 65, 53, 1),
    bay('bay-three', 349, 176, 127, 68, 52),
    pane('obol-lights', 94, 131, 37, 91, 'the-levy'),
    pane('fire-lights', 222, 137, 46, 106, 'first-firing'),
    pane('votive-lights', 360, 139, 35, 93, 'the-levy'),
    prop('saint-of-receipts', 'processionalSaint', 136, 168, 0, 'back', {
      w: 54, h: 112, facing: 1, handY: 122, emblem: 'splitBell'
    }),
    prop('little-kneeler', 'carvedKneeler', 108, 168, 0, 'back', { lipY: 147 }),
    prop('upper-balustrade', 'blindBalcony', 177, 109, 0, 'back', { w: 49 }),
    prop('inscribed-flags', 'wornInlay', 218, 175, 0, 'back', { w: 83, symbol: 'obol' }),
    prop('saint-without-thumb', 'processionalSaint', 311, 177, 1, 'back', {
      w: 59, h: 126, facing: 1, handY: 128, emblem: 'missingThumb'
    }),
    prop('choir-screen', 'piercedScreen', 388, 175, 1, 'back', { w: 46, h: 82 }),
    prop('west-shaft-toe', 'reedShaftFoot', 8, 210, 0, 'front'),
    prop('extinguished-row', 'taperTray', 186, 199, 2, 'front'),
    prop('fallen-finger', 'brokenEffigy', 368, 202, 1, 'front')
  ],
  waterSpans: [], hazards: [], machines: [],
  breakables: [
    candle('entry-taper', 68, 163, 'tithe'), candle('balcony-taper', 185, 100, 'purse', 1),
    candle('aisle-taper', 234, 174, 'tithe'), candle('palm-taper', 332, 128, 'draught', 2)
  ],
  spawns: [
    perch('palm-warden', 'armour', 276, 177, -1, 'effigy', { leash: [235,331] }),
    perch('name-reader', 'apparition', 166, 100, 1, 'vigil', { hoverY: 91 })
  ],
  triggers: [
    trigger('vigil-memory', 'checkpoint', 33, 121, 43, 47, 'first-vigil'),
    trigger('palm-duty', 'wave', 181, 112, 57, 66, 'aisle-warden'),
    trigger('balcony-wake', 'wave', 113, 68, 61, 57, 'wax-reader')
  ],
  portals: [
    door('west', 0, -1, 'vesper-gate', 'nave-entry'),
    door('east', 411, 1, 'spike-gulf', 'nave-return')
  ]
};

const gulf = {
  id: 'spike-gulf', name: 'The Suspended Vigil', region: 'keep',
  originX: 2928, width: 352, height: 224, seed: 0xe9a02a,
  vista: 'gulf-height', score: 'stone-litany', route: 'silver-transfer',
  climate: { kind: 'interior', density: 0.12, wind: -0.21, mist: 0.16, lightning: [], runoff: false },
  profiles: [
    profile('ring-bank', 'marble', [[0,175],[99,175]]),
    profile('cup-bank', 'marble', [[275,175],[352,175]])
  ],
  ledges: [
    // These leave open spike lanes. From below, a missed transfer becomes
    // three measured jumps, not a forced hit or a reset of the encounter.
    ledge('west-dripstone', 92, 197, 31, 'stone', 6),
    ledge('bell-carriage', 146, 190, 35, 'iron', 6),
    ledge('east-dripstone', 213, 198, 31, 'stone', 6),
    ledge('east-corbel', 253, 186, 25, 'marble', 6)
  ],
  landmarks: [
    mark('nave-return', 14, 175, 5, 'portal'), mark('ring-vigil', 42, 175, 7, 'checkpoint'),
    mark('ring-cast', 92, 175, 4, 'cast'), mark('ring-low', 139, 183, 9, 'tangent'),
    mark('ring-release', 170, 167, 8, 'release'), mark('lamp-seat', 218, 159, 18, 'transfer'),
    mark('cup-release', 246, 155, 9, 'release'), mark('far-lip', 285, 175, 7, 'landing'),
    mark('lower-west', 108, 197, 6, 'recovery'), mark('lower-middle', 161, 190, 6, 'recovery'),
    mark('lower-east', 228, 198, 6, 'recovery'), mark('corbel-toe', 265, 186, 5, 'recovery'),
    mark('bridge-entry', 337, 175, 5, 'portal')
  ],
  props: [
    bay('west-ribs', 55, 175, 105, 67, 52),
    pane('gulf-lancet', 49, 135, 32, 91, 'first-firing'),
    prop('mount-stone', 'chainCorbel', 138, 83, 0, 'back', { mount: 'lip' }),
    prop('ring-stem', 'fixedHanger', 138, 104, 0, 'back', { topY: 81, w: 3 }),
    prop('cup-pulley', 'ceilingWinch', 218, 28, 0, 'back', { w: 34 }),
    prop('cup-stem', 'fixedHanger', 218, 81, 1, 'back', { topY: 28, w: 4 }),
    prop('bell-sled', 'bellCradle', 163, 197, 0, 'back', { w: 36 }),
    prop('teeth', 'ironThorns', 187, 227, 0, 'back', { w: 176, tipY: 213 }),
    pane('cup-lancet', 302, 138, 32, 95, 'the-levy'),
    bay('east-ribs', 316, 175, 91, 63, 46, 1),
    prop('frayed-reel', 'ropeCoil', 67, 196, 1, 'front'),
    prop('gulf-boss-stone', 'reedShaftFoot', 332, 207, 2, 'front')
  ],
  waterSpans: [],
  hazards: [
    { id: 'organ-spines', kind: 'spikes', bounds: { x: 99, y: 213, w: 176, h: 27 }, recover: 'ring-vigil' }
  ],
  breakables: [candle('launch-wick', 78, 175, 'tithe'), candle('far-wick', 298, 175, 'purse', 1)],
  spawns: [],
  machines: [
    {
      id: 'toll-ring', kind: 'ring', x: 138, y: 105, material: 'brass',
      motion: { kind: 'fixed' }, faces: [], anchors: [anchor('eye', 0, 0)],
      art: { kind: 'ring', variant: 0, w: 13, h: 16 }
    },
    {
      id: 'vigil-lamp', kind: 'chandelier', x: 218, y: 81, material: 'brass',
      motion: { kind: 'pendulum', amplitude: 0.068, period: 146, phase: 0.65 },
      faces: [face(-20, 79, 20, 79, 'brass')],
      anchors: [anchor('bail', 0, 49)],
      art: { kind: 'chandelier', length: 79, deckY: 79, w: 43,
        cups: [[-17,74],[-8,69],[8,69],[17,74]], tailY: 91 }
    }
  ],
  triggers: [trigger('ring-memory', 'checkpoint', 20, 133, 51, 47, 'ring-vigil')],
  portals: [
    door('west', 0, -1, 'statue-nave', 'chain-arch'),
    door('east', 347, 1, 'processional-bridge', 'gulf-return')
  ]
};

function bridgeLeaf(i) {
  const leaves = ['crown', 'palm', 'obol', 'bell', 'wick'];
  return {
    id: `leaf-${i + 1}`, kind: 'crumble', x: 80 + i * 16, y: 175,
    material: 'stone',
    motion: {
      kind: 'fatigue', threshold: 0.6, armTicks: 18 + (i % 3) * 2,
      trembleTicks: 8, fallGravity: 0.13, turnRate: (i % 2 ? 1 : -1) * 0.004,
      fallLimit: 68, rebuildAfter: 270, requireClear: true
    },
    faces: [face(-8, 0, 8, 0, 'stone')], anchors: [],
    art: { kind: 'bridgeLeaf', variant: i % 4, w: 16, h: 11, seal: leaves[i % 5] }
  };
}

const bridge = {
  id: 'processional-bridge', name: 'The Slate Procession', region: 'keep',
  originX: 3280, width: 320, height: 224, seed: 0xc12bc3,
  vista: 'bridge-crossing', score: 'stone-litany', route: 'breaking-procession',
  climate: { kind: 'rain', density: 0.28, wind: -0.71, mist: 0.19, lightning: [], runoff: true },
  profiles: [
    profile('near-buttress', 'stone', [[0,175],[72,175]]),
    profile('far-buttress', 'stone', [[232,175],[320,175]])
  ],
  ledges: [
    ledge('near-scar', 66, 199, 39, 'stone', 7),
    ledge('repair-stage', 132, 203, 42, 'timber'),
    ledge('far-scar', 201, 195, 35, 'stone', 8)
  ],
  landmarks: [
    mark('gulf-return', 14, 175, 5, 'portal'), mark('first-leaf', 80, 175),
    mark('middle-leaf', 147, 175), mark('last-leaf', 220, 175),
    mark('safe-flags', 247, 175, 7, 'recovery'), mark('near-scar-toe', 87, 199),
    mark('repair-plank', 153, 203), mark('far-scar-toe', 218, 195),
    mark('stair-entry', 305, 175, 5, 'portal')
  ],
  props: [
    prop('west-half-arch', 'brokenSpandrel', 55, 209, 0, 'back', { w: 43, facing: 1 }),
    prop('procession-rail', 'stoneBalusters', 152, 176, 2, 'back', { w: 153, broken: [1,4,5,8] }),
    prop('repair-ropes', 'workStageRopes', 153, 204, 1, 'back', { topY: 164, w: 42 }),
    prop('east-half-arch', 'brokenSpandrel', 252, 208, 1, 'back', { w: 45, facing: -1 }),
    prop('bearer-west', 'processionalSaint', 40, 175, 2, 'back', { w: 37, h: 79, facing: 1 }),
    prop('bearer-east', 'processionalSaint', 272, 175, 2, 'back', { w: 37, h: 79, facing: -1 }),
    prop('lead-scupper', 'gutterMouth', 238, 187, 2, 'back', { mount: 'lip' }),
    prop('near-merlon', 'crackedMerlon', 12, 206, 1, 'front')
  ],
  waterSpans: [{ id: 'rain-cistern', x: 72, y: 217, w: 160, depth: 7, flow: -0.23, ramp: 'water' }],
  hazards: [
    { id: 'cistern-bed', kind: 'drowning', bounds: { x: 72, y: 224, w: 160, h: 22 }, recover: 'gulf-return' }
  ],
  breakables: [candle('bridge-votive', 59, 175, 'tithe'), candle('stair-votive', 285, 175, 'tithe')],
  spawns: [perch('drowned-bearer', 'knight', 151, 203, 1, 'vigil', { leash: [129,180] })],
  machines: Array.from({ length: 10 }, (_, i) => bridgeLeaf(i)),
  triggers: [trigger('below-levy', 'wave', 95, 191, 48, 23, 'repair-watch')],
  portals: [
    door('west', 0, -1, 'spike-gulf', 'bridge-entry'),
    door('east', 315, 1, 'choir-stairs', 'bridge-return')
  ]
};

function tread(i, x, y, phase) {
  return {
    id: `choir-tread-${i}`, kind: 'stair', x, y, material: 'marble',
    motion: { kind: 'shuttle', dx: 4, dy: 6, period: 156, phase },
    faces: [face(-15, 0, 15, 0, 'marble')], anchors: [],
    art: { kind: 'choirTread', variant: i % 3, w: 30, h: 8,
      toothSide: i % 2 ? -1 : 1, ramp: 'brass' }
  };
}

const stairs = {
  id: 'choir-stairs', name: 'The Walking Choir', region: 'keep',
  originX: 3600, width: 352, height: 224, seed: 0x925c30,
  vista: 'choir-loft', score: 'stone-litany', route: 'walking-choir',
  climate: { kind: 'interior', density: 0.13, wind: 0.13, mist: 0.15, lightning: [], runoff: false },
  profiles: [
    profile('stair-bank', 'stone', [[0,175],[71,175],[103,185],[131,191],[352,191]]),
    profile('upper-landing', 'marble', [[252,121],[352,121]], 132)
  ],
  ledges: [ledge('service-step', 244, 157, 31, 'iron')],
  landmarks: [
    mark('bridge-return', 14, 175, 5, 'portal'), mark('choir-vigil', 43, 175, 7, 'checkpoint'),
    mark('first-tread', 87, 167), mark('second-tread', 118, 158),
    mark('third-tread', 149, 149), mark('fourth-tread', 180, 140),
    mark('harness-tread', 211, 132, 8, 'duel'), mark('sixth-tread', 242, 124),
    mark('loft-landing', 275, 121), mark('service-toe', 259, 157),
    mark('wheel-door', 338, 191, 5, 'portal'), mark('royal-door', 338, 121, 5, 'portal')
  ],
  props: [
    bay('choir-west-bay', 62, 175, 115, 68, 52),
    pane('pipe-window', 67, 124, 30, 82, 'the-levy'),
    prop('drive-belt', 'chainConduit', 168, 185, 0, 'back', { w: 171, rise: 46 }),
    prop('choir-barrel', 'pinnedBarrel', 174, 191, 1, 'back', { w: 67, h: 46 }),
    bay('choir-east-bay', 275, 191, 122, 61, 49, 1),
    pane('choir-window', 276, 109, 43, 94, 'first-firing'),
    prop('choir-bracket', 'carvedSpandrel', 296, 146, 1, 'back', { w: 89 }),
    prop('upper-door-case', 'trefoilDoor', 329, 121, 0, 'back', { w: 42, h: 67 }),
    prop('under-door-case', 'sluiceDoor', 329, 191, 1, 'back', { w: 36, h: 48 }),
    prop('counterweight', 'weightCage', 32, 203, 0, 'front', { h: 28 }),
    prop('roller-guard', 'ironComb', 224, 207, 1, 'front')
  ],
  waterSpans: [], hazards: [],
  breakables: [
    candle('choir-wick', 57, 175, 'tithe'), candle('loft-wick', 293, 121, 'purse', 1),
    candle('service-light', 284, 191, 'draught')
  ],
  spawns: [
    perch('walking-harness', 'armour', 211, 132, -1, 'brace', {
      support: 'choir-tread-5', local: { x: 0, y: 0 }, leashSupport: true
    })
  ],
  machines: [
    tread(1,87,167,0), tread(2,118,158,0.12), tread(3,149,149,0.25),
    tread(4,180,140,0.38), tread(5,211,132,0.5), tread(6,242,124,0.62)
  ],
  triggers: [
    trigger('choir-memory', 'checkpoint', 23, 132, 45, 49, 'choir-vigil'),
    trigger('harness-wake', 'wave', 98, 85, 59, 106, 'choir-harness')
  ],
  portals: [
    door('west', 0, -1, 'processional-bridge', 'stair-entry'),
    door('east-high', 347, 1, 'glass-throne', 'choir-return', 44, 83),
    door('east-low', 347, 1, 'turning-chamber', 'service-return', 143, 57)
  ]
};

const throne = {
  id: 'glass-throne', name: 'Hall of Investiture', region: 'keep',
  originX: 3952, width: 512, height: 224, seed: 0x91c7a2,
  vista: 'investiture-apse', score: 'stone-litany', route: 'final-investiture',
  climate: { kind: 'interior', density: 0.08, wind: -0.08, mist: 0.16, lightning: [], runoff: false },
  profiles: [
    profile('choir-gallery', 'marble', [[0,121],[81,121]], 133),
    profile('spiral-foot', 'stone', [[0,191],[79,191],[127,181],[158,177]]),
    profile('throne-pavement', 'marble', [[158,177],[512,177]])
  ],
  ledges: [ledge('spiral-sill', 76, 154, 33, 'stone', 7)],
  landmarks: [
    mark('choir-return', 14, 121, 5, 'portal'), mark('crypt-return', 14, 191, 5, 'portal'),
    mark('witness-gallery', 62, 121, 8, 'sightline'), mark('spiral-step', 94, 154),
    mark('last-vigil', 145, 179, 7, 'checkpoint'), mark('glassfall', 216, 177, 8, 'reveal'),
    mark('west-dodge', 192, 177), mark('hand-bait', 274, 177), mark('furnace-reach', 314, 177),
    mark('royal-window', 363, 177, 12, 'boss'), mark('east-dodge', 443, 177),
    mark('moon-dais', 388, 177, 8, 'clear')
  ],
  props: [
    prop('chapel-spiral', 'spiralMouth', 37, 191, 1, 'back', { w: 49, h: 49 }),
    prop('choir-balcony', 'blindBalcony', 43, 133, 2, 'back', { w: 86 }),
    bay('royal-west', 129, 182, 144, 61, 53),
    pane('nameless-lights', 131, 144, 42, 112, 'the-levy'),
    prop('vigil-chair', 'vacantSedile', 167, 177, 0, 'back', { w: 29, h: 49 }),
    bay('royal-inner', 252, 177, 107, 64, 51, 1),
    pane('kiln-lights', 239, 137, 39, 104, 'first-firing'),
    bay('royal-apse', 365, 177, 142, 56, 54, 2),
    pane('investiture-glass', 363, 151, 91, 134, 'investiture', {
      shatterable: true, persistentKey: 'investiture-glass',
      reveal: 'last-moon', reflectionY: 178, reflectionHeight: 15
    }),
    prop('lead-throne', 'emptyCathedra', 365, 177, 2, 'back', { w: 68, h: 45 }),
    prop('dais-ring', 'wornInlay', 361, 178, 1, 'back', { w: 138, symbol: 'openCrown' }),
    pane('pale-lights', 464, 141, 35, 101, 'the-levy'),
    prop('royal-end', 'piercedScreen', 496, 177, 2, 'back', { w: 31, h: 140 }),
    prop('seal-front', 'brokenEffigy', 82, 209, 2, 'front'),
    prop('altar-rail-front', 'crackedMerlon', 479, 207, 0, 'front')
  ],
  waterSpans: [], hazards: [], machines: [],
  breakables: [
    candle('last-light', 150, 178, 'purse', 2), candle('west-mercy', 190, 177, 'draught', 1),
    candle('east-mercy', 451, 177, 'purse', 1)
  ],
  spawns: [perch('heir-behind-lead', 'heir', 363, 177, -1, 'sealed', { window: 'investiture-glass' })],
  arena: {
    id: 'hall-of-investiture', bounds: { x: 168, y: 9, w: 319, h: 168 },
    window: 'investiture-glass', spawn: 'heir-behind-lead',
    entrance: 'glassfall', finish: 'moon-dais', retreat: 'last-vigil',
    laneCentres: [201,248,295,342,389,436], floorY: 177
  },
  triggers: [
    trigger('last-memory', 'checkpoint', 119, 132, 47, 56, 'last-vigil'),
    trigger('royal-audience', 'boss', 203, 60, 77, 121, 'many-paned-heir')
  ],
  portals: [
    door('west-high', 0, -1, 'choir-stairs', 'royal-door', 40, 89),
    door('west-low', 0, -1, 'water-crypt', 'throne-spiral', 144, 61)
  ]
};

export const KEEP_ROOMS = fixed([nave, gulf, bridge, stairs, throne]);

function goal(at, action, details = {}) {
  return { at, action, ...details };
}

export const KEEP_PATHS = fixed([
  {
    id: 'palm-procession', room: 'statue-nave', entry: 'west-door',
    goals: [
      goal('first-vigil', 'approach'), goal('palm-shadow', 'march', { look: 'saint-of-receipts' }),
      goal('worn-names', 'approach'), goal('statue-fight', 'strike', { aim: [1,0], target: 'palm-warden' }),
      goal('chain-arch', 'exit', { portal: 'east' })
    ],
    branches: [
      { from: 'palm-shadow', to: 'worn-names', via: ['open-hand','wax-gallery'], reward: 'balcony-taper' }
    ]
  },
  {
    id: 'silver-transfer', room: 'spike-gulf', entry: 'nave-return',
    goals: [
      goal('ring-vigil', 'approach'),
      goal('ring-cast', 'grapple', { aim: [1,-1], machine: 'toll-ring', socket: 'eye', fallback: 'lower-west' }),
      goal('ring-low', 'pump', { direction: 1, machine: 'toll-ring' }),
      goal('ring-release', 'release', { toward: 'vigil-lamp', minVX: 1.25 }),
      goal('lamp-seat', 'ride', { machine: 'vigil-lamp', local: { x: 0, y: 79 }, fallback: 'lower-middle' }),
      goal('cup-release', 'jump', { fromSupport: 'vigil-lamp', toward: 'far-lip', direction: 1 }),
      goal('far-lip', 'approach'), goal('bridge-entry', 'exit', { portal: 'east' })
    ],
    branches: [
      { from: 'ring-cast', to: 'far-lip', via: ['lower-west','lower-middle','lower-east','corbel-toe'], recovery: true }
    ]
  },
  {
    id: 'breaking-procession', room: 'processional-bridge', entry: 'gulf-return',
    goals: [
      goal('first-leaf', 'cross', { machine: 'leaf-1' }), goal('middle-leaf', 'cross', { noWait: true }),
      goal('last-leaf', 'cross', { noWait: true }), goal('safe-flags', 'approach'),
      goal('stair-entry', 'exit', { portal: 'east' })
    ],
    branches: [{ from: 'first-leaf', to: 'safe-flags', via: ['near-scar-toe','repair-plank','far-scar-toe'], recovery: true }]
  },
  {
    id: 'walking-choir', room: 'choir-stairs', entry: 'bridge-return',
    goals: [
      goal('choir-vigil', 'approach'), goal('first-tread', 'jump', { support: 'choir-tread-1' }),
      goal('second-tread', 'jump', { support: 'choir-tread-2' }),
      goal('third-tread', 'jump', { support: 'choir-tread-3' }),
      goal('fourth-tread', 'strike', { aim: [1,0], target: 'walking-harness' }),
      goal('harness-tread', 'jumpStrike', { aim: [1,-1], support: 'choir-tread-5' }),
      goal('sixth-tread', 'jump', { support: 'choir-tread-6' }),
      goal('loft-landing', 'approach'), goal('royal-door', 'exit', { portal: 'east-high' })
    ],
    branches: [
      { from: 'fourth-tread', to: 'wheel-door', via: ['service-toe'], portal: 'east-low', reward: 'service-light' }
    ]
  },
  {
    id: 'final-investiture', room: 'glass-throne', entry: 'choir-return',
    goals: [
      goal('witness-gallery', 'march'), goal('last-vigil', 'collect'),
      goal('glassfall', 'approach', { look: 'investiture-glass' }),
      goal('hand-bait', 'bait', { target: 'heir-behind-lead', evadeTo: 'west-dodge' }),
      goal('furnace-reach', 'duel', { target: 'heir-behind-lead', retreat: 'west-dodge', flank: 'east-dodge' }),
      goal('moon-dais', 'collect', { after: 'bossDeath' })
    ],
    branches: [
      { from: 'crypt-return', to: 'last-vigil', via: [], entrance: 'west-low' }
    ]
  }
]);