import { LAYERS } from './codex.js';

/*
 * Survey of the service passage, one gallery behind the throne hall.
 * Follow the lower door in choir-stairs. originX is continuous down this
 * passage; the spiral at the far end folds back into the royal apse.
 *
 * Underkeep frame convention
 * --------------------------
 * The implicit "room" frame is identity. Children are listed after parents.
 * A static frame translates by (x,y). A driven frame adds the instantaneous
 * rotation and uniform scale of its driver AFTER the local translation.
 * A counter frame applies the inverse linear part (including inverse scale)
 * of its named ancestor about the same origin. It does not invert the
 * translation. Thus both the painted lip and the solid face of the central
 * dais remain level as the voussoirs revolve.
 *
 * Records with `frame` use that frame's local coordinates. Everything with
 * no frame is room-local. Landmarks, entry feet, enemy spawn feet, trigger
 * volumes and portal rectangles are ALWAYS in room coordinates. A hanging
 * enemy has a separate framed attachment for its thread, not framed feet.
 * A breakable wall owns its blocking contour: it is not ALSO a static tile.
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
    points: points.map(([x,y]) => ({ x, y }))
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

function candle(id, x, y, drop, variant = 0) {
  return {
    id, kind: 'candle', x, y, drop, variant, layer: LAYERS.BREAKABLE,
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

function span(id, x, y, w, depth, flow, ramp = 'water', details = {}) {
  return { id, x, y, w, depth, flow, ramp, ...details };
}

function frame(id, x, y, parent = 'room', extra = {}) {
  return { id, parent, x, y, ...extra };
}

function strip(id, cel, parallax, y, period, seed, ramp) {
  return { id, cel, parallax, y, period, seed, ramp };
}

export const DEEP_VISTAS = fixed([
  {
    id: 'axle-void', horizon: 115, sky: 'night',
    skyStops: [[0,1],[40,2],[94,3],[150,2],[206,1]],
    layers: [
      strip('bearing-recess', 'deepWheelNiche', 0.12, 165, 227, 0xe399, 'night'),
      strip('blind-drums', 'buriedArchivolts', 0.28, 173, 153, 0x677b, 'slate'),
      strip('return-chains', 'weightGallery', 0.47, 197, 117, 0xca58, 'iron')
    ],
    motifs: [
      { id: 'axle-eye', cel: 'bearingRose', x: 178, y: 119, w: 72, h: 72,
        parallax: 0.22, after: 'bearing-recess', ramp: 'cobalt' }
    ],
    light: { rim: 'ghost', wet: 'slate', flashRamp: 'silver', floorMin: 2 }
  },
  {
    id: 'dry-choir', horizon: 124, sky: 'night',
    skyStops: [[0,0],[52,2],[98,3],[148,2],[207,1]],
    layers: [
      strip('west-loculi', 'recedingLoculi', 0.15, 136, 141, 0x30ea, 'slate'),
      strip('bone-screen', 'blindTriforium', 0.30, 148, 122, 0x44b1, 'stone'),
      strip('drain-vaults', 'buriedArchivolts', 0.46, 198, 92, 0x3551, 'slate')
    ],
    motifs: [
      { id: 'pale-choir', cel: 'silentChoirFrieze', x: 133, y: 112,
        parallax: 0.23, w: 88, h: 39, after: 'west-loculi', ramp: 'bone' }
    ],
    light: { rim: 'ivory', wet: 'teal', flashRamp: 'wax', floorMin: 2 }
  },
  {
    id: 'font-depths', horizon: 134, sky: 'night',
    skyStops: [[0,1],[54,2],[110,3],[155,3],[203,1]],
    layers: [
      strip('font-shafts', 'endlessPiers', 0.14, 188, 115, 0x6cef, 'night'),
      strip('font-niches', 'recedingLoculi', 0.30, 173, 151, 0x7f17, 'slate'),
      strip('font-arcade', 'floodedAmbulatory', 0.50, 194, 103, 0x18c9, 'teal')
    ],
    motifs: [
      { id: 'silver-outlet', cel: 'waterRose', x: 220, y: 117, w: 47, h: 53,
        parallax: 0.24, after: 'font-shafts', ramp: 'ghost' },
      { id: 'sunken-face', cel: 'roadMourner', x: 376, y: 201, w: 39, h: 71,
        parallax: 0.39, after: 'font-niches', ramp: 'slate' }
    ],
    light: { rim: 'ghost', wet: 'mist', flashRamp: 'moon', floorMin: 2 }
  }
]);

// Sixteen keyed wedges. The red registration stone aligns with a brass plumb
// every revolution. These are finite pieces of masonry, not a tiling noise
// field. The renderer can bake this list once into the drum's local layer.
const stones = [
  ['bell',0,'slate'], ['vine',1,'stone'], ['reed',0,'slate'], ['eye',2,'marble'],
  ['palm',1,'stone'], ['reed',1,'slate'], ['key',0,'marble'], ['vine',2,'stone'],
  ['obol',2,'slate'], ['wave',0,'stone'], ['wick',1,'marble'], ['wave',1,'slate'],
  ['crown',0,'stone'], ['reed',2,'slate'], ['eye',1,'marble'], ['split',2,'stone']
];

const wheelStamps = stones.map(([emblem, variant, material], i) =>
  prop(`wheel-stone-${i}`, 'armorialWedge', 0, 0, variant, 'back', {
    frame: 'drum', mount: 'axle', startTurn: i / 16, spanTurn: 1 / 16,
    innerRadius: 77, outerRadius: 105, material, emblem,
    inlay: i === 0 ? 'ruby' : i % 4 === 0 ? 'brass' : 'lead'
  })
);

function support(x1, y1, x2, y2, material) {
  return {
    a: { x: x1, y: y1 }, b: { x: x2, y: y2 },
    layer: LAYERS.ONEWAY | LAYERS.MACHINE, material
  };
}

// Four brass service shoes inside the hoop. Only upward-facing, shallow
// shoes can support feet. The same endpoint pair locates each bright tread.
const shoes = [
  support(-17,-75,17,-75,'brass'),
  support(75,-17,75,17,'brass'),
  support(17,75,-17,75,'brass'),
  support(-75,17,-75,-17,'brass')
].map((f, i) => ({ ...f, id: `shoe-${i}`, minUpDot: 0.78 }));

const chamber = {
  id: 'turning-chamber', name: 'The Orrery of Arrears', region: 'underkeep',
  originX: 3952, width: 416, height: 224, seed: 0xa54c73,
  vista: 'axle-void', score: 'uneven-measure', route: 'counterturn',
  climate: { kind: 'dust', density: 0.21, wind: -0.04, mist: 0.15, lightning: [], runoff: false },
  frames: [
    frame('west-bearing', 66, 175),
    frame('drum', 177, 105, 'room', { drivenBy: 'turning-drum' }),
    frame('level-cradle', 0, 0, 'drum', { counter: 'drum' }),
    frame('armorial-jamb', 354, 146)
  ],
  profiles: [
    profile('service-bed', 'cryptBrick', [[0,191],[36,191],[65,186],[87,186]]),
    // A lower maintenance floor is continuous under the moving structure.
    profile('axle-trench', 'cryptBrick', [[87,204],[244,204],[276,198],[416,198]]),
    profile('seal-gallery', 'stone', [[273,146],[416,146]], 156),
    // Soffit prevents bypassing the escutcheon by simply jumping over it.
    profile('gallery-soffit', 'cryptBrick', [[329,85],[416,85]], 98)
  ],
  ledges: [
    ledge('bearing-step', 57, 168, 32, 'iron', 7),
    ledge('west-tongue', 87, 157, 37, 'stone', 7),
    ledge('east-tongue', 233, 152, 43, 'stone', 8),
    ledge('sump-rung', 210, 180, 27, 'iron')
  ],
  landmarks: [
    mark('service-return', 14, 191, 5, 'portal'), mark('axle-vigil', 39, 190, 7, 'checkpoint'),
    mark('bearing-toe', 73, 168), mark('drum-entry', 106, 157), mark('level-west', 132, 154),
    mark('axle-centre', 177, 154, 9, 'sightline'), mark('level-east', 220, 154),
    mark('armorial-step', 257, 152), mark('wall-cast', 308, 146, 7, 'breach'),
    mark('behind-arms', 377, 146, 5, 'secret'), mark('clasp-door', 400, 146, 5, 'portal'),
    mark('sump-step', 225, 180, 5, 'recovery'), mark('sump-walk', 294, 198),
    mark('drain-door', 400, 198, 5, 'portal')
  ],
  props: [
    prop('west-throat', 'sluiceDoor', 24, 191, 2, 'back', { w: 42, h: 64 }),
    prop('bearing-foot', 'cogHousing', 0, 12, 0, 'back', { frame: 'west-bearing', w: 45, h: 46 }),
    prop('plumb-bracket', 'chainCorbel', 177, 7, 1),
    prop('brass-plumb', 'fixedHanger', 177, 28, 2, 'back', { topY: 7, w: 3, bob: 'brass' }),
    prop('drum-bed', 'annularBed', 0, 0, 0, 'back', {
      frame: 'drum', mount: 'axle', radius: 114, rings: [22,49,73,108],
      ramp: 'slate', spokes: 12, innerInlay: 'amethyst'
    }),
    prop('west-lunette', 'wheelLunette', -45, 9, 0, 'back', {
      frame: 'drum', radius: 19, pattern: 'first-firing', angle: 0.75
    }),
    prop('east-lunette', 'wheelLunette', 45, -9, 1, 'back', {
      frame: 'drum', radius: 19, pattern: 'the-levy', angle: 0.25
    }),
    ...wheelStamps,
    prop('readout', 'plumbScale', 0, 16, 0, 'back', { frame: 'level-cradle', w: 41 }),
    prop('level-weight', 'keelWeight', 0, 77, 0, 'back', { frame: 'level-cradle', w: 29, h: 22 }),
    prop('service-rung-art', 'wallIron', 223, 184, 0, 'back', { w: 27 }),
    prop('east-casing', 'cogHousing', 262, 155, 1, 'back', { w: 39, h: 51 }),
    prop('upper-duct', 'heraldicPassage', 345, 146, 0, 'back', { w: 142, h: 62 }),
    prop('armorial-rebate', 'escutcheonRebate', 0, 0, 0, 'back', {
      frame: 'armorial-jamb', w: 27, h: 49, innerRamp: 'teal'
    }),
    prop('lower-duct', 'drainArcade', 351, 198, 2, 'back', { w: 134, h: 42 }),
    prop('axle-kerb', 'crackedMerlon', 27, 215, 2, 'front'),
    prop('dust-catch', 'taperTray', 292, 213, 1, 'front')
  ],
  waterSpans: [span('gear-drip', 99, 204, 106, 4, 0.07, 'teal')],
  hazards: [],
  breakables: [
    candle('bearing-wick', 66, 168, 'tithe'), candle('sump-light', 284, 198, 'purse'),
    {
      id: 'arms-of-ordel', kind: 'falseWall', frame: 'armorial-jamb', x: 0, y: 0,
      layer: LAYERS.BREAKABLE, material: 'stone', variant: 0,
      solid: { x: -8, y: -48, w: 16, h: 48, layer: LAYERS.SOLID },
      art: { intact: 'sealedArms', cracked: 'splitArms', open: 'escutcheonRebate' },
      onBreak: { kind: 'passage', flag: 'ordel-arms-open', removeSolid: true,
        reveal: 'behind-arms', caption: 'Behind the arms of Ordel' }
    }
  ],
  spawns: [
    perch('axle-paladin', 'knight', 219, 154, -1, 'vigil', {
      support: 'level-dais', local: { x: 42, y: 49 }, leash: [123,237]
    }),
    perch('bearing-ghost', 'knight', 109, 157, 1, 'rise', { leash: [86,231] }),
    perch('seal-witness', 'apparition', 303, 146, -1, 'vigil', { hoverY: 126 })
  ],
  machines: [
    {
      id: 'turning-drum', kind: 'rotor', x: 177, y: 105, material: 'iron',
      outputFrame: 'drum',
      motion: {
        kind: 'affine', period: 588, phase: 0.03125, direction: 1,
        // angle = phase + tick/period + lilt*sin(tick/liltPeriod)
        lilt: 0.014, liltPeriod: 196, scaleBase: 1, scaleAmp: 0.078, scalePeriod: 294
      },
      faces: shoes, anchors: [],
      art: { kind: 'serviceShoes', frame: 'drum', faces: shoes.map(s => s.id), thickness: 5 }
    },
    {
      id: 'level-dais', kind: 'dais', x: 0, y: 0, frame: 'level-cradle', material: 'marble',
      motion: { kind: 'fixed' },
      faces: [support(-57,49,59,49,'marble')], anchors: [],
      art: { kind: 'balanceDais', deckY: 49, left: -57, right: 59, depth: 11, centralPinY: 0 }
    }
  ],
  triggers: [
    trigger('axle-memory', 'checkpoint', 19, 148, 39, 48, 'axle-vigil'),
    trigger('west-bearing-watch', 'wave', 71, 101, 57, 73, 'counterweight-knights'),
    trigger('seal-duty', 'wave', 241, 92, 45, 65, 'escutcheon-witness'),
    trigger('seal-discovery', 'discovery', 365, 105, 40, 45, 'armorial-passage')
  ],
  portals: [
    door('west', 0, -1, 'choir-stairs', 'wheel-door'),
    door('east-high', 411, 1, 'hidden-ossuary', 'seal-return', 99, 52),
    door('east-low', 411, 1, 'hidden-ossuary', 'drum-drain-return', 157, 48)
  ]
};

const ossuary = {
  id: 'hidden-ossuary', name: 'Ossuary of the Dry Choir', region: 'underkeep',
  originX: 4368, width: 272, height: 224, seed: 0x71bc3a,
  vista: 'dry-choir', score: 'buried-voices', route: 'dry-choir-descent',
  climate: { kind: 'crypt', density: 0.11, wind: 0.03, mist: 0.23, lightning: [], runoff: false },
  frames: [
    frame('choir-case', 127, 134), frame('font-mouth', 223, 189)
  ],
  profiles: [
    // The roof of the drain is the FLOOR of the hidden room. The drop
    // at x=195 is 64px, too tall to back-jump and bypass the sealed arms.
    profile('secret-floor', 'marble', [[0,146],[49,146],[91,139],[140,134],[174,128],[195,128]], 156),
    profile('drain-paving', 'cryptBrick', [[0,198],[170,198],[204,192],[232,192],[256,195],[272,195]])
  ],
  ledges: [
    ledge('choir-kneeler', 61, 122, 33, 'timber'),
    ledge('reliquary-shelf', 99, 103, 51, 'marble', 7)
  ],
  landmarks: [
    mark('seal-return', 14, 146, 5, 'portal'), mark('drum-drain-return', 14, 198, 5, 'portal'),
    mark('namesill', 62, 144, 6, 'secret'), mark('choir-stool', 78, 122),
    mark('clasp-niche', 126, 103, 6, 'treasure'), mark('choir-end', 181, 128),
    mark('drain-lintel', 103, 198), mark('confluence', 222, 192, 7, 'landing'),
    mark('font-entry', 258, 195, 5, 'portal')
  ],
  props: [
    prop('sealed-side-arch', 'trefoilDoor', 23, 146, 2, 'back', { w: 40, h: 68 }),
    prop('ledger-frieze', 'nameTablets', 76, 117, 0, 'back', {
      w: 61, h: 49, rows: 4, missing: [2,7,13], metal: 'lead'
    }),
    prop('ivory-case', 'choirReliquary', 0, 0, 0, 'back', {
      frame: 'choir-case', w: 61, h: 82, shelfY: -31, niches: 5
    }),
    prop('choristers', 'foldedShrouds', 0, -33, 1, 'back', {
      frame: 'choir-case', w: 43, count: 5, stitching: 'silver'
    }),
    prop('empty-book', 'openLedger', 153, 132, 0),
    prop('ossuary-seat', 'carvedKneeler', 78, 140, 1, 'back', { lipY: 122 }),
    prop('choir-sill', 'dripMould', 183, 138, 0, 'back', { w: 25 }),
    prop('dry-duct-west', 'drainArcade', 48, 198, 1, 'back', { w: 96, h: 41 }),
    prop('dry-duct-east', 'drainArcade', 147, 198, 1, 'back', { w: 102, h: 41 }),
    prop('funnel', 'fontBowl', 0, 0, 2, 'back', { frame: 'font-mouth', w: 42, h: 24 }),
    prop('font-scroll', 'waterSpout', 13, -16, 1, 'back', { frame: 'font-mouth', fall: 21 }),
    prop('wet-screen', 'piercedScreen', 252, 195, 1, 'back', { w: 36, h: 71 }),
    prop('reed-front', 'wetReeds', 203, 216, 0, 'front')
  ],
  waterSpans: [
    span('dry-drain-trickle', 11, 198, 154, 3, 0.23),
    span('font-overflow', 212, 194, 60, 12, 0.46, 'water', { source: 'font-scroll' })
  ],
  hazards: [], machines: [],
  breakables: [
    candle('choir-clasp', 129, 103, 'clasp', 2), candle('clerk-wick', 167, 129, 'purse', 1),
    candle('drain-end-light', 179, 196, 'tithe')
  ],
  spawns: [perch('unvoiced-clerk', 'apparition', 170, 129, -1, 'vigil', { hoverY: 111 })],
  triggers: [
    trigger('names-discovery', 'discovery', 35, 74, 140, 74, 'dry-choir'),
    trigger('clerk-duty', 'wave', 51, 66, 71, 81, 'unvoiced-clerk')
  ],
  portals: [
    door('west-high', 0, -1, 'turning-chamber', 'clasp-door', 68, 84),
    door('west-low', 0, -1, 'turning-chamber', 'drain-door', 157, 49),
    door('east', 267, 1, 'water-crypt', 'choir-drain')
  ]
};

const crypt = {
  id: 'water-crypt', name: 'Font of the Unbaptised Hours', region: 'underkeep',
  originX: 4640, width: 480, height: 224, seed: 0xd90ad4,
  vista: 'font-depths', score: 'buried-voices', route: 'font-passage',
  climate: { kind: 'crypt', density: 0.22, wind: 0.07, mist: 0.32, lightning: [], runoff: true },
  frames: [
    frame('west-inlet', 75, 191), frame('font-baldachin', 237, 36),
    frame('widow-boss', -5, 7, 'font-baldachin'), frame('east-font', 352, 179),
    frame('spiral-case', 451, 191)
  ],
  profiles: [
    profile('inlet-walk', 'cryptBrick', [[0,195],[48,195],[87,191],[116,191]]),
    profile('font-island', 'cryptBrick', [[166,190],[196,186],[278,186],[302,182]]),
    profile('east-walk', 'cryptBrick', [[345,183],[376,183],[406,189],[436,191],[480,191]])
  ],
  ledges: [
    ledge('inlet-shelf', 77, 166, 34, 'stone', 8),
    ledge('sunken-lid', 125, 203, 29, 'marble', 6),
    ledge('sarcophagus-lip', 182, 162, 44, 'marble', 9),
    ledge('font-lip', 251, 159, 39, 'marble', 8),
    ledge('stepping-lid', 310, 196, 28, 'marble', 6),
    ledge('east-font-rim', 337, 157, 33, 'marble', 7)
  ],
  landmarks: [
    mark('choir-drain', 14, 195, 5, 'portal'), mark('font-vigil', 49, 195, 6, 'checkpoint'),
    mark('inlet-rim', 93, 166), mark('inlet-edge', 109, 191, 5, 'launch'),
    mark('sunken-toe', 140, 203, 6, 'recovery'), mark('west-island', 177, 189, 6, 'landing'),
    mark('widow-listen', 201, 186, 6, 'reveal'), mark('thread-shadow', 232, 186, 6, 'duel'),
    mark('west-lid', 205, 162), mark('east-lid', 268, 159),
    mark('font-launch', 295, 183, 6, 'launch'), mark('wet-step', 324, 196, 5, 'recovery'),
    mark('east-rim', 352, 157), mark('dry-toe', 360, 183, 7, 'landing'),
    mark('spiral-vigil', 423, 190, 6, 'checkpoint'), mark('throne-spiral', 465, 191, 5, 'portal')
  ],
  props: [
    prop('font-door', 'sluiceDoor', 27, 195, 1, 'back', { w: 47, h: 56 }),
    prop('inlet-muzzle', 'waterSpout', -7, -27, 0, 'back', { frame: 'west-inlet', fall: 32 }),
    prop('rock-shelf', 'stoneBench', 19, -19, 2, 'back', { frame: 'west-inlet', w: 34 }),
    prop('drowned-lector', 'sunkenLectern', 140, 213, 0, 'back', { lipY: 203 }),
    prop('island-sarcophagus', 'stoneCoffer', 204, 186, 0, 'back', {
      w: 44, h: 24, lipY: 162, effigy: 'foldedChild'
    }),
    prop('canopy', 'burialCanopy', 0, 12, 0, 'back', {
      frame: 'font-baldachin', w: 132, h: 47, pendants: [-51,-24,18,49]
    }),
    prop('thread-rosette', 'webRosette', 0, 0, 0, 'back', {
      frame: 'widow-boss', w: 17, h: 13, mount: 'top'
    }),
    prop('west-guy', 'abandonedSilk', -3, 2, 0, 'back', {
      frame: 'widow-boss', mount: 'top', end: { x: -61, y: 32 }, sag: 7
    }),
    prop('east-guy', 'abandonedSilk', 3, 1, 1, 'back', {
      frame: 'widow-boss', mount: 'top', end: { x: 58, y: 48 }, sag: 10
    }),
    prop('little-font', 'fontBowl', 270, 186, 1, 'back', { w: 39, h: 27, lipY: 159 }),
    prop('second-outlet', 'waterSpout', 292, 152, 2, 'back', { fall: 39 }),
    prop('tilted-ledger', 'sunkenLectern', 324, 206, 1, 'back', { lipY: 196 }),
    prop('east-bowl', 'fontBowl', 0, 4, 0, 'back', { frame: 'east-font', w: 33, h: 26 }),
    prop('east-effigy', 'processionalSaint', 387, 185, 3, 'back', { w: 36, h: 79, facing: -1 }),
    prop('spiral-mouth', 'spiralMouth', 0, 0, 0, 'back', { frame: 'spiral-case', w: 50, h: 79 }),
    prop('spiral-lintel', 'nameTablets', 0, -56, 1, 'back', { frame: 'spiral-case', w: 45, h: 16 }),
    prop('near-ballast', 'brokenEffigy', 61, 217, 1, 'front'),
    prop('flood-reeds', 'wetReeds', 154, 220, 2, 'front'),
    prop('sunken-spokes', 'cartRim', 338, 217, 2, 'front')
  ],
  waterSpans: [
    span('inlet-film', 0, 195, 77, 4, 0.29),
    span('west-basin', 77, 197, 92, 27, 0.46, 'water', {
      source: 'inlet-muzzle', reflect: ['rock-shelf','drowned-lector'], rippleSpacing: 21
    }),
    span('island-drain', 182, 189, 99, 5, 0.20, 'teal'),
    span('east-basin', 281, 192, 69, 32, -0.39, 'water', {
      source: 'second-outlet', reflect: ['little-font','tilted-ledger','east-bowl'], rippleSpacing: 17
    }),
    span('spiral-film', 407, 192, 73, 4, -0.13)
  ],
  hazards: [
    { id: 'inlet-sink', kind: 'drowning', bounds: { x: 116, y: 220, w: 50, h: 24 }, recover: 'inlet-edge' },
    { id: 'font-sink', kind: 'drowning', bounds: { x: 302, y: 218, w: 43, h: 24 }, recover: 'font-launch' }
  ],
  breakables: [
    candle('inlet-wick', 100, 166, 'purse', 1), candle('widow-taper', 218, 162, 'tithe'),
    candle('font-wick', 274, 159, 'draught'), candle('spiral-taper', 430, 191, 'purse', 2)
  ],
  spawns: [
    // Foot y includes the body beneath the silk socket. Thread length is
    // measured from the rosette to the upper abdomen, not to the sole.
    perch('font-widow', 'spider', 232, 70, -1, 'thread', {
      anchor: { frame: 'widow-boss', x: 0, y: 0 },
      silkSocket: { x: 0, y: -15 }, initialThread: 12, maxThread: 128,
      releaseRange: 67, landingY: 186, leash: [168,300]
    }),
    perch('drowned-cantor', 'knight', 378, 183, -1, 'rise', { leash: [346,411] })
  ],
  machines: [],
  triggers: [
    trigger('font-memory', 'checkpoint', 28, 151, 42, 49, 'font-vigil'),
    trigger('silk-tremor', 'wave', 150, 97, 61, 105, 'font-descent'),
    trigger('cantor-rises', 'wave', 284, 103, 58, 98, 'east-font-watch'),
    trigger('spiral-memory', 'checkpoint', 407, 146, 41, 51, 'spiral-vigil')
  ],
  portals: [
    door('west', 0, -1, 'hidden-ossuary', 'font-entry'),
    door('east', 475, 1, 'glass-throne', 'crypt-return')
  ]
};

export const DEEP_ROOMS = fixed([chamber, ossuary, crypt]);

function goal(at, action, details = {}) {
  return { at, action, ...details };
}

export const DEEP_PATHS = fixed([
  {
    id: 'counterturn', room: 'turning-chamber', entry: 'service-return',
    goals: [
      goal('axle-vigil', 'approach'), goal('bearing-toe', 'jump'),
      goal('drum-entry', 'jump'), goal('level-west', 'approach', { support: 'level-dais' }),
      goal('axle-centre', 'guard', {
        support: 'level-dais', target: 'axle-paladin', rearTarget: 'bearing-ghost',
        sweep: [[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1]]
      }),
      goal('level-east', 'cross'), goal('armorial-step', 'approach'),
      goal('wall-cast', 'strike', { aim: [1,0], target: 'arms-of-ordel', untilFlag: 'ordel-arms-open' }),
      goal('behind-arms', 'approach'), goal('clasp-door', 'exit', { portal: 'east-high' })
    ],
    branches: [
      { from: 'level-east', to: 'drain-door', via: ['sump-step','sump-walk'], portal: 'east-low' },
      { from: 'sump-walk', to: 'armorial-step', via: ['sump-step'], recovery: true }
    ]
  },
  {
    id: 'dry-choir-descent', room: 'hidden-ossuary', entry: 'seal-return',
    goals: [
      goal('namesill', 'approach'), goal('choir-stool', 'jump'),
      goal('clasp-niche', 'strike', { aim: [1,0], target: 'choir-clasp' }),
      goal('clasp-niche', 'collect', { item: 'clasp' }), goal('choir-end', 'approach'),
      goal('confluence', 'drop', { launch: 'choir-end' }),
      goal('font-entry', 'exit', { portal: 'east' })
    ],
    branches: [
      { from: 'drum-drain-return', to: 'confluence', via: ['drain-lintel'], entrance: 'west-low' }
    ]
  },
  {
    id: 'font-passage', room: 'water-crypt', entry: 'choir-drain',
    goals: [
      goal('font-vigil', 'approach'), goal('inlet-edge', 'approach'),
      goal('west-island', 'jump', { launch: 'inlet-edge', fallback: 'sunken-toe' }),
      goal('widow-listen', 'approach', { look: 'thread-rosette' }),
      goal('thread-shadow', 'strike', { aim: [0,-1], target: 'font-widow', retreat: 'west-island' }),
      goal('font-launch', 'approach'), goal('dry-toe', 'jump', { launch: 'font-launch', fallback: 'wet-step' }),
      goal('spiral-vigil', 'collect'), goal('throne-spiral', 'exit', { portal: 'east' })
    ],
    branches: [
      { from: 'inlet-edge', to: 'west-island', via: ['sunken-toe'], recovery: true },
      { from: 'west-island', to: 'font-launch', via: ['west-lid','east-lid'], reward: 'font-wick' },
      { from: 'font-launch', to: 'dry-toe', via: ['wet-step'], recovery: true }
    ]
  }
]);