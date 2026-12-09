/**
 * The west road. Coordinates are room-local native pixels, y down.
 * Adjacent room origins meet exactly; the compiler can use originX for
 * continuous panorama phase, not just for discovering neighbours.
 *
 * Profile points run left -> right along the walkable surface. Fill down
 * to `bottom`; NEVER join across two profiles (a gap can be playable).
 * Ledges have an explicit thin one-way top independent of the art.
 * Every prop is anchored at bottom-centre unless its `mount` says otherwise.
 * Sockets are not live actors: waves claim enemy sockets, the room loader
 * instantiates breakables once, and simple scenery cannot deal damage.
 *
 * A route is a list of observations/goals rather than a replay of positions.
 * Its landmark radii allow the pilot to approach from either side after
 * a knockback. Manual play does not require visiting route goals in order.
 */
import { LAYERS } from './codex.js';

function freezeTree(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const c of Object.values(v)) freezeTree(c);
    Object.freeze(v);
  }
  return v;
}

function profile(id, material, points, bottom = 240) {
  return {
    id, kind: 'profile', material, layer: LAYERS.SOLID, bottom,
    points: points.map(([x,y]) => ({ x, y }))
  };
}
function ledge(id, x, y, w, material, thickness = 5) {
  return { id, kind: 'ledge', x, y, w, h: thickness, material, layer: LAYERS.ONEWAY };
}
function mark(id, x, y, radius = 6, purpose = 'route') {
  return { id, x, y, radius, purpose };
}
function prop(id, kind, x, y, variant = 0, layer = 'back', details = {}) {
  return { id, kind, x, y, variant, layer, ...details };
}
function candle(id, x, y, drop, variant = 0) {
  return {
    id, kind: 'candle', x, y, variant, drop, layer: LAYERS.BREAKABLE,
    halo: { x: 0, y: -12, radius: 14, ramp: 'ember' }
  };
}
function perch(id, kind, x, y, facing, stance = 'patrol', detail = {}) {
  return { id, kind, x, y, facing, stance, ...detail };
}
function door(id, x, w, direction, room, landmark) {
  return {
    id, kind: 'portal', layer: LAYERS.SENSOR,
    bounds: { x, y: -24, w, h: 266 },
    direction, to: { room, landmark }
  };
}
function trigger(id, kind, x, y, w, h, target, once = true) {
  return { id, kind, bounds: { x, y, w, h }, target, once };
}
function span(id, x, y, w, depth, flow, farRamp = 'water') {
  return { id, x, y, w, depth, flow, ramp: farRamp };
}
function roof(id, x, y, w, h, ridge, variant, options = {}) {
  return prop(id, 'timberHouse', x, y, variant, 'back', {
    w, h, ridge, // ridge height above eaves, in pixels
    ...options
  });
}
function repeat(id, cel, parallax, y, period, seed, ramp, details = {}) {
  return { id, cel, parallax, y, period, seed, ramp, ...details };
}
function motif(id, cel, x, y, parallax, details = {}) {
  return { id, cel, x, y, parallax, ...details };
}

// Landmark silhouettes are finite stamps, not repeated wallpaper. The moon
// and citadel occupy sightline slots; the horizontal safe-band is in
// fractions of the viewport so neither disappears in a portrait opening.
export const ROAD_VISTAS = freezeTree([
  {
    id: 'toll-moon', horizon: 111, sky: 'night',
    skyStops: [[0,0],[40,1],[80,2],[113,4],[153,5]],
    layers: [
      repeat('ash-cloud', 'cloudSpindle', 0.025, 42, 329, 0x111c, 'night'),
      repeat('pale-range', 'peakShelf', 0.06, 119, 383, 0xf040, 'mist'),
      repeat('split-range', 'peakKnife', 0.12, 133, 313, 0x84d2, 'mountain'),
      repeat('east-scars', 'hillScar', 0.21, 151, 261, 0x2e11, 'mountain'),
      repeat('drowned-fir', 'firBank', 0.32, 157, 211, 0x110d, 'pine'),
      repeat('reed-bank', 'reedBank', 0.5, 176, 179, 0x372c, 'pine')
    ],
    motifs: [
      motif('sickle-disc', 'mourningMoon', 199, 53, 0.016,
        { w: 57, h: 57, safeBand: [0.50,0.78], after: 'ash-cloud' }),
      motif('crown-fort', 'castleWest', 257, 128, 0.086,
        { w: 182, h: 99, safeBand: [0.54,0.84], after: 'pale-range' }),
      motif('reed-belfry', 'sunkenBelfry', 187, 160, 0.27,
        { w: 31, h: 48, after: 'east-scars' })
    ],
    light: { rim: 'mist', wet: 'moon', flashRamp: 'ivory', floorMin: 2 }
  },
  {
    id: 'bell-roofs', horizon: 115, sky: 'night',
    skyStops: [[0,0],[53,1],[91,3],[124,4],[166,5]],
    layers: [
      repeat('bell-cloud', 'cloudSpindle', 0.025, 49, 347, 0x6b2b, 'night'),
      repeat('bell-peaks', 'peakKnife', 0.10, 124, 313, 0x84d2, 'mountain'),
      repeat('burnt-hill', 'hillScar', 0.21, 147, 261, 0x2e11, 'mountain'),
      repeat('roof-mass', 'distantGables', 0.35, 154, 233, 0xc73a, 'slate'),
      repeat('roof-chimneys', 'chimneyBank', 0.49, 166, 187, 0x0b33, 'timber')
    ],
    motifs: [
      motif('lane-moon', 'mourningMoon', 166, 47, 0.016,
        { w: 57, h: 57, after: 'bell-cloud' }),
      motif('choir-towers', 'castleWest', 286, 125, 0.095,
        { w: 192, h: 102, after: 'bell-peaks' })
    ],
    light: { rim: 'ivory', wet: 'mist', flashRamp: 'moon', floorMin: 2 }
  },
  {
    id: 'rook-canopy', horizon: 121, sky: 'night',
    skyStops: [[0,1],[42,2],[80,3],[124,4],[165,5]],
    layers: [
      repeat('rook-range', 'peakShelf', 0.08, 121, 383, 0xf040, 'mountain'),
      repeat('silver-fir', 'firBank', 0.19, 132, 251, 0xf301, 'mist'),
      repeat('blue-fir', 'firBank', 0.32, 151, 219, 0x442d, 'mountain'),
      repeat('rook-trunks', 'thinTrunks', 0.49, 165, 181, 0x9f28, 'pine'),
      repeat('rook-thorns', 'thornBrake', 0.61, 180, 169, 0x0cc7, 'pine')
    ],
    motifs: [
      motif('rook-moon', 'mourningMoon', 152, 57, 0.016,
        { w: 57, h: 57, before: 'rook-range' }),
      motif('gibbet-tree', 'widowLarch', 312, 163, 0.43,
        { w: 79, h: 115, after: 'blue-fir' })
    ],
    light: { rim: 'ghost', wet: 'teal', flashRamp: 'mist', floorMin: 2 }
  },
  {
    id: 'west-curtain', horizon: 107, sky: 'night',
    skyStops: [[0,0],[41,1],[79,2],[109,3],[151,5]],
    layers: [
      repeat('wall-cloud', 'cloudSpindle', 0.03, 42, 311, 0x4ff0, 'night'),
      repeat('wall-peaks', 'peakKnife', 0.10, 120, 313, 0x84d2, 'mountain'),
      repeat('wall-hill', 'hillScar', 0.22, 149, 271, 0x9732, 'mountain'),
      repeat('west-fir', 'firBank', 0.36, 161, 211, 0x110d, 'pine'),
      repeat('west-bank', 'reedBank', 0.49, 177, 179, 0x372c, 'teal')
    ],
    motifs: [
      motif('west-moon', 'mourningMoon', 84, 38, 0.016,
        { w: 57, h: 57, after: 'wall-cloud' }),
      motif('curtain-close', 'castleCurtain', 321, 159, 0.31,
        { w: 265, h: 145, after: 'wall-hill' })
    ],
    light: { rim: 'silver', wet: 'mist', flashRamp: 'ivory', floorMin: 2 }
  }
]);

const toll = {
  id: 'floodtoll', name: 'The Drowned Toll', region: 'road',
  originX: 0, width: 624, height: 224, seed: 0x749af3,
  vista: 'toll-moon', score: 'peal', route: 'wet-procession',
  climate: {
    kind: 'rain', density: 0.62, wind: -0.72, mist: 0.29,
    lightning: [39, 211], thunderDelay: 14, runoff: true
  },
  profiles: [
    profile('ferry-bank', 'cobble', [[0,181],[86,181],[126,185],[202,185],[230,181]]),
    profile('toll-abutment', 'stone', [[230,181],[313,181]]),
    profile('chapel-bank', 'cobble', [[362,181],[450,181],[490,177],[550,177],[590,181],[624,181]])
  ],
  ledges: [
    ledge('ferry-plank', 312, 181, 51, 'timber', 7),
    ledge('west-skiff', 319, 206, 31, 'timber'),
    ledge('toll-step', 424, 158, 35, 'stone'),
    ledge('chapel-sill', 457, 132, 41, 'slate')
  ],
  landmarks: [
    mark('road-start', 26, 181, 7, 'checkpoint'),
    mark('mile-stone', 109, 183),
    mark('water-reflection', 189, 185, 14, 'sightline'),
    mark('bridge-mouth', 287, 181), mark('bridge-crown', 339, 181),
    mark('dry-post', 390, 181, 7, 'recovery'),
    mark('chapel-turn', 474, 179), mark('lane-entry', 608, 181, 6, 'portal')
  ],
  props: [
    prop('mile-cross', 'tollStone', 75, 182, 0),
    prop('drowned-posts', 'mooringPosts', 143, 186, 1),
    prop('torn-ferry', 'ferryHulk', 202, 190, 0, 'back', { tilt: -0.018 }),
    roof('keeper-hut', 254, 181, 53, 28, 17, 0, { plaster: 'stone', lit: [0] }),
    prop('toll-sign', 'hangingBoard', 292, 179, 0, 'back', { symbol: 'obol' }),
    prop('span-art', 'piledBridge', 337, 182, 0, 'back', { w: 54 }),
    prop('near-skiff', 'skiff', 335, 210, 0),
    prop('barrels', 'boundCasks', 399, 181, 0),
    roof('low-chapel', 474, 178, 83, 42, 24, 2, { plaster: 'slate', lit: [1,3] }),
    prop('step-art', 'stoneBench', 441, 164, 0),
    prop('damaged-rood', 'blankRood', 539, 177, 0),
    prop('rain-spout', 'gutterMouth', 502, 135, 1, 'back', { mount: 'lip' }),
    prop('reed-left', 'wetReeds', 56, 202, 1, 'front'),
    prop('rope-front', 'ropeCoil', 360, 198, 0, 'front'),
    prop('rush-right', 'wetReeds', 575, 198, 3, 'front')
  ],
  waterSpans: [
    span('ferry-mere', 0, 190, 314, 34, -0.13),
    span('toll-race', 314, 199, 48, 25, -0.37),
    span('chapel-run', 362, 191, 262, 33, -0.16)
  ],
  hazards: [{ id: 'race-bed', kind: 'drowning', bounds: { x: 313, y: 218, w: 49, h: 22 }, recover: 'dry-post' }],
  breakables: [candle('quay-wick', 280, 181, 'tithe'), candle('chapel-light', 481, 132, 'purse', 1)],
  spawns: [perch('chapel-collector', 'tollkeeper', 554, 177, -1, 'kneel', { leash: [494,585] })],
  machines: [],
  triggers: [
    trigger('ferry-memory', 'checkpoint', 5, 136, 56, 50, 'road-start'),
    trigger('chapel-duty', 'wave', 435, 105, 66, 85, 'last-ferryman')
  ],
  portals: [door('east', 619, 5, 1, 'bell-lane', 'quay-return')]
};

const lane = {
  id: 'bell-lane', name: 'Bellmaker’s Lane', region: 'road',
  originX: 624, width: 672, height: 224, seed: 0x306db9,
  vista: 'bell-roofs', score: 'procession', route: 'collectors-row',
  climate: { kind: 'rain', density: 0.48, wind: -0.61, mist: 0.19, lightning: [], runoff: true },
  profiles: [
    profile('shop-road', 'cobble', [[0,181],[111,181],[141,178],[202,178],[236,182],[308,182]]),
    profile('bell-drain', 'stone', [[308,182],[338,187],[402,187],[432,181]]),
    profile('kiln-road', 'cobble', [[432,181],[514,181],[546,177],[601,177],[633,181],[672,181]])
  ],
  ledges: [
    ledge('barrow-bed', 92, 161, 31, 'timber'),
    ledge('shop-eaves', 124, 135, 62, 'slate'),
    ledge('wire-walk', 185, 130, 51, 'timber', 3),
    ledge('bell-loft', 233, 128, 61, 'timber'),
    ledge('gutter-walk', 304, 154, 37, 'slate'),
    ledge('kiln-step', 463, 157, 32, 'stone'),
    ledge('kiln-hood', 485, 132, 49, 'slate')
  ],
  landmarks: [
    mark('quay-return', 13, 181, 5, 'portal'), mark('first-watch', 51, 181),
    mark('barrow-wheel', 106, 161), mark('high-shop', 149, 135),
    mark('under-wire', 210, 179), mark('bell-ledge', 261, 128),
    mark('loft-shadow', 264, 182), mark('drain-toe', 335, 186),
    mark('drain-bottom', 389, 187), mark('kiln-mouth', 470, 181),
    mark('hidden-sill', 506, 132, 5, 'secret'),
    mark('lane-shrine', 580, 177, 7, 'checkpoint'),
    mark('rook-entry', 656, 181, 5, 'portal')
  ],
  props: [
    roof('soot-house', 52, 181, 76, 39, 26, 0, { lit: [0], shutters: 'crossed' }),
    prop('riven-cart', 'bellBarrow', 107, 181, 0),
    roof('wickseller', 154, 180, 73, 45, 21, 1, { lit: [1,2], awning: 'burgundy' }),
    prop('bell-wire', 'bellRope', 211, 133, 0, 'back', { w: 53 }),
    roof('bell-foundry', 263, 182, 89, 54, 25, 3, { lit: [3], symbol: 'splitBell' }),
    prop('bell-frame', 'emptyYoke', 269, 129, 0),
    prop('eaves-drain', 'gutterMouth', 304, 152, 0, 'back', { mount: 'lip' }),
    prop('drain-grate', 'sluiceFace', 372, 193, 1),
    prop('wet-stakes', 'mooringPosts', 410, 184, 2),
    roof('burnt-kiln', 502, 181, 71, 47, 16, 4, { lit: [], shutters: 'missing' }),
    prop('kiln-stair', 'treadStones', 477, 181, 0),
    prop('wax-shrine', 'roadShrine', 578, 177, 1),
    prop('twig-gate', 'wattleGate', 638, 182, 1),
    prop('discarded-bell', 'buriedBell', 72, 204, 0, 'front'),
    prop('rim-front', 'cartRim', 313, 206, 1, 'front')
  ],
  waterSpans: [span('drain-sheet', 310, 187, 110, 6, -0.41)],
  hazards: [],
  breakables: [
    candle('shop-wick', 122, 161, 'tithe'), candle('loft-wick', 277, 128, 'purse', 1),
    candle('grate-light', 379, 187, 'tithe'), candle('kiln-light', 510, 132, 'wick', 2)
  ],
  spawns: [
    perch('tax-west', 'tollkeeper', 104, 181, -1, 'kneel', { leash: [45,143] }),
    perch('roof-listener', 'tollkeeper', 160, 135, -1, 'wait', { leash: [127,182] }),
    perch('tax-rear', 'tollkeeper', 184, 178, 1, 'rise', { flank: 'west' }),
    perch('loft-hanger', 'tollkeeper', 256, 128, -1, 'hang', { releaseRange: 43 }),
    perch('drain-comber', 'tollkeeper', 348, 187, -1, 'kneel', { leash: [311,410] }),
    perch('kiln-rook', 'gargoyle', 521, 132, -1, 'perch', { flightY: 115 })
  ],
  machines: [],
  triggers: [
    trigger('first-levy', 'wave', 18, 119, 65, 69, 'shop-levy'),
    trigger('wire-levy', 'wave', 140, 82, 92, 111, 'loft-levy'),
    trigger('drain-levy', 'wave', 278, 91, 47, 105, 'grate-levy'),
    trigger('ash-wing', 'wave', 406, 107, 52, 83, 'kiln-flight'),
    trigger('sill-found', 'discovery', 487, 99, 41, 35, 'bellmakers-sill'),
    trigger('shrine-memory', 'checkpoint', 555, 133, 46, 49, 'lane-shrine')
  ],
  portals: [
    door('west', 0, 5, -1, 'floodtoll', 'lane-entry'),
    door('east', 667, 5, 1, 'rookwood', 'lane-return')
  ]
};

const wood = {
  id: 'rookwood', name: 'Rookwood of the Unshriven', region: 'road',
  originX: 1296, width: 704, height: 224, seed: 0x8af073,
  vista: 'rook-canopy', score: 'rook-antiphon', route: 'rook-flight',
  climate: { kind: 'forest', density: 0.21, wind: -0.32, mist: 0.43, lightning: [], runoff: false },
  profiles: [
    profile('west-root', 'earth', [[0,181],[62,181],[113,172],[161,172],[204,181],[269,181]]),
    profile('east-root', 'earth', [[304,185],[352,185],[397,176],[448,176],[485,184],[547,184]]),
    profile('ward-road', 'cobble', [[547,184],[589,177],[650,177],[682,181],[704,181]])
  ],
  ledges: [
    ledge('hollow-stump', 75, 153, 32, 'root', 9),
    ledge('west-bough', 103, 126, 61, 'root', 7),
    ledge('gibbet-limb', 179, 115, 49, 'root'),
    ledge('brook-log', 263, 193, 46, 'timber', 7),
    ledge('ash-knee', 332, 161, 37, 'root'),
    ledge('rook-perch', 370, 134, 44, 'root'),
    ledge('widow-arm', 427, 122, 61, 'root'),
    ledge('east-stump', 511, 160, 36, 'root')
  ],
  landmarks: [
    mark('lane-return', 14, 181, 5, 'portal'), mark('west-stump', 89, 153),
    mark('fork-shadow', 145, 172), mark('hanging-path', 197, 115),
    mark('brook-lip', 252, 181), mark('log-crown', 284, 193, 8, 'recovery'),
    mark('rook-aim', 339, 185), mark('under-rook', 395, 176),
    mark('east-limb', 456, 122), mark('axe-window', 486, 184, 10, 'intercept'),
    mark('ward-altar', 617, 177, 6, 'checkpoint'), mark('gate-entry', 689, 181, 5, 'portal')
  ],
  props: [
    prop('road-graves', 'crookedMarkers', 39, 181, 0),
    prop('west-stump-art', 'clovenStump', 91, 178, 0, 'back', { lipY: 153 }),
    prop('gibbet-larch', 'widowLarch', 141, 172, 1, 'back', { branchY: 126 }),
    prop('empty-cages', 'rookCages', 207, 115, 0, 'back', { mount: 'branch' }),
    prop('root-arch', 'twinedRoots', 249, 182, 2),
    prop('brook-log-art', 'floatingBole', 286, 199, 0),
    prop('ash-stump-art', 'clovenStump', 350, 185, 1, 'back', { lipY: 161 }),
    prop('rook-maple', 'splitMaple', 394, 177, 0, 'back', { branchY: 134 }),
    prop('east-larch', 'widowLarch', 456, 178, 2, 'back', { branchY: 122 }),
    prop('wax-effigy', 'waxBundle', 528, 184, 0),
    prop('east-stump-art', 'clovenStump', 531, 184, 2, 'back', { lipY: 160 }),
    prop('wood-oratory', 'roadShrine', 621, 177, 2),
    prop('rook-fence', 'wattleGate', 670, 181, 0),
    prop('west-ferns', 'fernFan', 66, 198, 2, 'front'),
    prop('brook-ferns', 'fernFan', 304, 201, 0, 'front'),
    prop('hanging-ivy', 'curtainIvy', 472, 16, 1, 'front', { mount: 'top' }),
    prop('ward-ferns', 'fernFan', 575, 200, 3, 'front')
  ],
  waterSpans: [span('cold-brook', 264, 199, 46, 25, 0.58)],
  hazards: [{ id: 'brook-bed', kind: 'drowning', bounds: { x: 269, y: 218, w: 35, h: 22 }, recover: 'brook-lip' }],
  breakables: [
    candle('stump-wick', 96, 153, 'tithe'), candle('gibbet-wick', 221, 115, 'draught', 1),
    candle('east-wick', 540, 160, 'purse'), candle('ward-wick', 608, 177, 'tithe', 2)
  ],
  spawns: [
    perch('root-watch', 'tollkeeper', 157, 172, -1, 'kneel'),
    perch('cage-bones', 'tollkeeper', 211, 115, -1, 'hang', { releaseRange: 54 }),
    perch('brook-rear', 'tollkeeper', 243, 181, 1, 'rise'),
    perch('ash-watch', 'tollkeeper', 352, 161, -1, 'wait'),
    perch('maple-rook', 'gargoyle', 393, 134, -1, 'perch', { flightY: 118, diveSide: -1 }),
    perch('widow-rook', 'gargoyle', 465, 122, 1, 'perch', { flightY: 113, diveSide: 1 }),
    perch('ward-rook', 'gargoyle', 566, 122, -1, 'glide', { flightY: 124, diveSide: -1 })
  ],
  machines: [],
  triggers: [
    trigger('hanging-levy', 'wave', 78, 79, 68, 106, 'rook-gibbet'),
    trigger('brook-levy', 'wave', 220, 83, 43, 105, 'ash-pair'),
    trigger('rook-wings', 'wave', 310, 91, 50, 98, 'canopy-dive'),
    trigger('axe-flight', 'wave', 426, 85, 71, 103, 'ward-intercept'),
    trigger('ward-memory', 'checkpoint', 597, 134, 46, 49, 'ward-altar')
  ],
  portals: [
    door('west', 0, 5, -1, 'bell-lane', 'rook-entry'),
    door('east', 699, 5, 1, 'vesper-gate', 'wood-return')
  ]
};

const gate = {
  id: 'vesper-gate', name: 'The Vesper Approach', region: 'road',
  originX: 2000, width: 512, height: 224, seed: 0xdbc473,
  vista: 'west-curtain', score: 'peal', route: 'curtain-ascent',
  climate: { kind: 'rain', density: 0.35, wind: -0.83, mist: 0.24, lightning: [167], thunderDelay: 9, runoff: true },
  profiles: [
    profile('west-ramp', 'stone', [[0,181],[85,181],[141,171],[193,171]]),
    profile('stone-span', 'stone', [[193,171],[322,171]], 186),
    profile('gate-ramp', 'stone', [[322,171],[402,171],[446,163],[512,163]])
  ],
  ledges: [
    ledge('stone-seat', 104, 151, 36, 'marble'),
    ledge('sentinel-toe', 149, 128, 35, 'stone'),
    ledge('gate-pulpit', 350, 147, 45, 'stone')
  ],
  landmarks: [
    mark('wood-return', 14, 181, 5, 'portal'), mark('first-pier', 122, 174),
    mark('bridge-vigil', 249, 171, 11, 'sightline'),
    mark('gate-lector', 371, 147), mark('sealed-palm', 425, 167),
    mark('keep-watch', 463, 163, 6, 'checkpoint'), mark('nave-entry', 498, 163, 5, 'portal')
  ],
  props: [
    prop('west-ward', 'tollStone', 53, 181, 2),
    prop('broken-seat', 'stoneBench', 122, 156, 1),
    prop('mourner-one', 'roadMourner', 159, 171, 0, 'back', { facing: 1 }),
    prop('pier-arches', 'ogiveBridge', 257, 186, 0, 'back', { w: 130, bays: 3 }),
    prop('worn-lector', 'roadPulpit', 372, 171, 0),
    prop('mourner-two', 'roadMourner', 407, 170, 1, 'back', { facing: -1 }),
    prop('west-door', 'curtainPortal', 478, 164, 0, 'back', { w: 91, h: 110 }),
    prop('rush-bank', 'wetReeds', 195, 207, 2, 'front'),
    prop('low-post', 'mooringPosts', 316, 208, 1, 'front')
  ],
  waterSpans: [span('west-moat', 144, 195, 198, 29, -0.21)],
  hazards: [], machines: [],
  breakables: [
    candle('pier-lamp', 207, 171, 'tithe', 1), candle('lector-lamp', 382, 147, 'purse', 2)
  ],
  spawns: [
    perch('bridge-duty', 'tollkeeper', 265, 171, -1, 'wait', { leash: [198,311] }),
    perch('arch-rook', 'gargoyle', 395, 118, -1, 'glide', { flightY: 109 })
  ],
  triggers: [
    trigger('pier-levy', 'wave', 143, 102, 61, 77, 'west-vigil'),
    trigger('gate-memory', 'checkpoint', 446, 120, 42, 49, 'keep-watch')
  ],
  portals: [
    door('west', 0, 5, -1, 'rookwood', 'gate-entry'),
    door('east', 507, 5, 1, 'statue-nave', 'west-door')
  ]
};

export const ROAD_ROOMS = freezeTree([toll, lane, wood, gate]);

// Goals with an aim use screen-space unit signs; weapon code supplies
// the normalized octant. A branch is a real traversable alternate route.
function goal(at, action, details = {}) {
  return { at, action, ...details };
}
export const ROAD_PATHS = freezeTree([
  {
    id: 'wet-procession', room: 'floodtoll', entry: 'road-start',
    goals: [
      goal('mile-stone', 'march', { pace: 0.77 }),
      goal('water-reflection', 'march', { look: 'crown-fort' }),
      goal('bridge-mouth', 'approach'), goal('bridge-crown', 'cross'),
      goal('dry-post', 'approach'), goal('chapel-turn', 'strike', { aim: [1,0] }),
      goal('lane-entry', 'exit', { portal: 'east' })
    ],
    branches: []
  },
  {
    id: 'collectors-row', room: 'bell-lane', entry: 'quay-return',
    goals: [
      goal('first-watch', 'strike', { aim: [1,0], target: 'tax-west' }),
      goal('barrow-wheel', 'jump'), goal('high-shop', 'jumpStrike', { aim: [1,-1], target: 'roof-listener' }),
      goal('under-wire', 'dropStrike', { aim: [-1,1], target: 'tax-rear' }),
      goal('loft-shadow', 'strike', { aim: [0,-1], target: 'loft-hanger' }),
      goal('drain-toe', 'jumpStrike', { aim: [0,1], target: 'drain-comber' }),
      goal('drain-bottom', 'strike', { aim: [1,1], target: 'grate-light' }),
      goal('kiln-mouth', 'approach'), goal('lane-shrine', 'collect'),
      goal('rook-entry', 'exit', { portal: 'east' })
    ],
    branches: [
      { from: 'high-shop', to: 'drain-toe', via: ['bell-ledge'], reward: 'loft-wick' },
      { from: 'kiln-mouth', to: 'lane-shrine', via: ['hidden-sill'], reward: 'kiln-light' }
    ]
  },
  {
    id: 'rook-flight', room: 'rookwood', entry: 'lane-return',
    goals: [
      goal('fork-shadow', 'strike', { aim: [-1,-1], target: 'cage-bones' }),
      goal('brook-lip', 'strike', { aim: [-1,0], target: 'brook-rear' }),
      goal('rook-aim', 'jump', { launch: 'brook-lip', fallback: 'log-crown' }),
      goal('under-rook', 'strike', { aim: [0,-1], target: 'maple-rook' }),
      goal('axe-window', 'throw', { weapon: 'axe', target: 'ward-rook', lead: true }),
      goal('ward-altar', 'collect'), goal('gate-entry', 'exit', { portal: 'east' })
    ],
    branches: [
      { from: 'lane-return', to: 'brook-lip', via: ['west-stump','hanging-path'], reward: 'gibbet-wick' },
      { from: 'rook-aim', to: 'axe-window', via: ['east-limb'], reward: 'east-wick' }
    ]
  },
  {
    id: 'curtain-ascent', room: 'vesper-gate', entry: 'wood-return',
    goals: [
      goal('first-pier', 'approach'), goal('bridge-vigil', 'strike', { target: 'bridge-duty' }),
      goal('sealed-palm', 'approach'), goal('keep-watch', 'collect'),
      goal('nave-entry', 'exit', { portal: 'east' })
    ],
    branches: [
      { from: 'bridge-vigil', to: 'sealed-palm', via: ['gate-lector'], reward: 'lector-lamp' }
    ]
  }
]);