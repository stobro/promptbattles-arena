/**
 * Mournglass: common simulation and art vocabulary.
 *
 * Distances are native pixels at 224 lines. Speeds and accelerations are
 * per 60 Hz tick. Actor origin is the centre of the supporting foot pair,
 * also for an airborne actor. Local y above the sole is negative.
 * Angles are clockwise turns. IDs, not display strings, go into saves.
 *
 * Freeze recipes, not instances: hp, fatigue, opened flags, equipped
 * weapon, etc. belong to a session, not to an entry in these tables.
 */
function fixed(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) fixed(child);
    Object.freeze(value);
  }
  return value;
}

// Each ramp travels from buried contour to the tiny brightest pixel cluster.
// An empty pixel in cel data is transparent, not the darkest ramp entry.
export const PALETTES = fixed({
  ink:      ['#0c101e', '#181b2c', '#27273b', '#393348', '#524354', '#756274'],
  night:    ['#161a31', '#232842', '#343852', '#494962', '#666077', '#8a7d92'],
  mountain: ['#23273d', '#30334a', '#3d4159', '#50576d', '#6b7286', '#9093a1'],
  mist:     ['#343349', '#45465d', '#5b6075', '#798598', '#9ca9b5', '#c4ced0'],
  moon:     ['#5c596d', '#898090', '#afa6ae', '#cdc6c2', '#e4dfcf', '#fff4d6'],
  pine:     ['#131b28', '#1d2936', '#2a3740', '#37474b', '#4a5a5b', '#637271'],
  moss:     ['#202527', '#2f3432', '#40483e', '#555c47', '#737553', '#9d9871'],
  timber:   ['#1e1b25', '#302833', '#46373d', '#60484c', '#805f5a', '#a17e6e'],
  slate:    ['#191e2e', '#2a3040', '#3b4354', '#515d6e', '#707f8f', '#a0adb6'],
  stone:    ['#212030', '#343141', '#484553', '#605c68', '#807a83', '#a69e9e'],
  marble:   ['#333243', '#484757', '#615e6a', '#807e88', '#a6a5aa', '#d2cec6'],
  iron:     ['#151b29', '#293141', '#404c5c', '#627383', '#8fa2af', '#c6d4d6'],
  silver:   ['#222b40', '#42516b', '#677c91', '#94aab4', '#c2cfc7', '#f7edd1'],
  lead:     ['#151622', '#282a38', '#393c4a', '#50525d', '#696973', '#908e92'],
  brass:    ['#2f242a', '#4c3434', '#715047', '#967153', '#bb956b', '#dfc591'],
  gold:     ['#3b272e', '#614039', '#8c5840', '#b5824e', '#dbaf70', '#f6dea4'],
  burgundy: ['#241926', '#412136', '#643047', '#863c53', '#ac5065', '#d47781'],
  mantle:   ['#33182b', '#59223a', '#833049', '#af4258', '#d76770', '#f19a90'],
  leather:  ['#211b26', '#342737', '#4c3642', '#674b50', '#895f5c', '#ad8070'],
  bone:     ['#342c39', '#514552', '#756372', '#9e8b8b', '#c2b4a4', '#e3d9bd'],
  ivory:    ['#423648', '#685665', '#93818b', '#b6a5a5', '#ddd0bf', '#fff1d7'],
  wax:      ['#42303c', '#66454a', '#8c6660', '#b58c78', '#d9b69a', '#f5ddbb'],
  ember:    ['#4c2432', '#7c3238', '#af473a', '#da703e', '#f2ab5b', '#ffe4a0'],
  amethyst: ['#2a233b', '#443450', '#674a70', '#8d658d', '#b78aad', '#e3b8cd'],
  ruby:     ['#381a31', '#60263e', '#89344c', '#b4455b', '#d96773', '#ef9b99'],
  cobalt:   ['#1f2644', '#303e65', '#445783', '#6477a1', '#8998bc', '#bbc5da'],
  teal:     ['#1c2936', '#2c414e', '#405e69', '#5c8185', '#81a4a0', '#b6c8b8'],
  water:    ['#172232', '#233446', '#334b60', '#4b687a', '#728b98', '#acb9b9'],
  ghost:    ['#29334c', '#40526c', '#5b758b', '#839ba9', '#b2c4c4', '#e0e6d7'],
  furnace:  ['#481e37', '#7c2d49', '#af4151', '#d96b57', '#f1a772', '#ffe8ae']
});

// Spatial index masks. An attack carries a target mask, not its own bit.
// Device load and actor support are distinct from dealing contact damage.
export const LAYERS = fixed({
  NONE: 0,
  SOLID: 1 << 0,
  ONEWAY: 1 << 1,
  MACHINE: 1 << 2,
  HAZARD: 1 << 3,
  HUNTER: 1 << 4,
  FOE: 1 << 5,
  BREAKABLE: 1 << 6,
  ITEM: 1 << 7,
  ANCHOR: 1 << 8,
  SENSOR: 1 << 9,
  SHOT: 1 << 10,
  GROUND: (1 << 0) | (1 << 1) | (1 << 2),
  HUNTER_TARGETS: (1 << 5) | (1 << 6),
  ALL: (1 << 11) - 1
});

function material(ramp, edge, sound, chips, friction, restitution, count) {
  return { ramp, edge, sound, chips, friction, restitution, count };
}

export const MATERIALS = fixed({
  // Friction here is traction (1 = full); restitution is for loose fragments.
  cobble: material('stone', 'slate', 'stone', 'grit', 0.89, 0.24, 4),
  stone: material('stone', 'marble', 'stone', 'chip', 0.95, 0.24, 6),
  cryptBrick: material('slate', 'moss', 'stone', 'sliver', 0.8, 0.19, 5),
  marble: material('marble', 'ivory', 'stone', 'flake', 0.84, 0.27, 5),
  timber: material('timber', 'brass', 'wood', 'splinter', 0.98, 0.22, 7),
  slate: material('slate', 'mist', 'tile', 'flake', 0.81, 0.23, 6),
  earth: material('timber', 'moss', 'soil', 'clod', 0.92, 0.12, 4),
  root: material('pine', 'moss', 'wood', 'splinter', 0.96, 0.2, 4),
  iron: material('iron', 'silver', 'metal', 'spark', 0.86, 0.34, 5),
  brass: material('brass', 'gold', 'bell', 'spark', 0.87, 0.32, 6),
  silver: material('silver', 'ivory', 'chain', 'spark', 0.85, 0.32, 4),
  glass: material('amethyst', 'moon', 'pane', 'shard', 0.72, 0.28, 11),
  bone: material('bone', 'ivory', 'bone', 'joint', 0.91, 0.36, 9),
  wax: material('wax', 'ember', 'snuff', 'bead', 0.89, 0.08, 4),
  shroud: material('burgundy', 'ghost', 'cloth', 'rag', 0.9, 0.1, 4),
  ectoplasm: material('ghost', 'moon', 'wail', 'wisp', 1, 0.02, 8),
  chitin: material('lead', 'teal', 'shell', 'husk', 0.96, 0.22, 6),
  water: material('water', 'mist', 'splash', 'drop', 0.65, 0, 7)
});

// box = local hurt rectangle; w,h = feet-centred solid body, not art size.
// step = patrol/approach speed; poise = stagger threshold per impact.
function actor(name, layer, w, h, box, hp, poise, mass, step, mat, cel, rim) {
  return {
    name, layer, w, h,
    box: { x: box[0], y: box[1], w: box[2], h: box[3] },
    hp, poise, mass, step, material: mat,
    cel: { w: cel[0], h: cel[1] }, rim
  };
}
const L = LAYERS;
export const ACTORS = fixed({
  hunter: {
    ...actor('Ysra Venn', L.HUNTER, 12, 30, [-6,-29,12,28],
      24, 3, 1, 1.42, 'shroud', [48,48], 'ivory'),
    crouchH: 18, crouchBox: { x: -7, y: -17, w: 14, h: 16 },
    hand: { x: 7, y: -20 }, eye: { x: 3, y: -26 },
    mantleRamp: 'mantle', maskRamp: 'ivory', shoeRamp: 'silver'
  },
  tollkeeper: {
    ...actor('Bone Tollkeeper', L.FOE, 12, 28, [-7,-27,14,26],
      4, 2, 0.68, 0.57, 'bone', [40,40], 'bone'),
    reach: 24, damage: 2, tell: 19, active: 6, recover: 30
  },
  gargoyle: {
    ...actor('Sill Rook', L.FOE, 17, 17, [-10,-17,20,16],
      4, 2, 0.82, 1.22, 'slate', [56,36], 'teal'),
    reach: 16, damage: 3, tell: 22, active: 19, recover: 41
  },
  knight: {
    ...actor('Knight of the Silt', L.FOE, 14, 32, [-7,-32,15,31],
      7, 3, 0.78, 0.83, 'ectoplasm', [52,48], 'ghost'),
    reach: 34, damage: 3, tell: 23, active: 9, recover: 33
  },
  armour: {
    ...actor('Processional Harness', L.FOE, 18, 36, [-10,-36,20,35],
      10, 5, 2.25, 0.39, 'iron', [56,52], 'brass'),
    reach: 30, damage: 4, tell: 32, active: 9, recover: 44
  },
  spider: {
    ...actor('Font Widow', L.FOE, 24, 18, [-15,-19,30,19],
      8, 3, 1.1, 1.03, 'chitin', [72,44], 'amethyst'),
    reach: 22, damage: 3, tell: 17, active: 10, recover: 34
  },
  apparition: {
    ...actor('Wax Witness', L.FOE, 12, 26, [-8,-28,16,27],
      4, 2, 0.45, 0.67, 'ectoplasm', [40,42], 'wax'),
    reach: 19, damage: 2, tell: 25, active: 11, recover: 36
  },
  heir: {
    ...actor('The Many-Paned Heir', L.FOE, 46, 106, [-22,-95,44,92],
      60, 9, 12, 0.54, 'glass', [144,144], 'gold'),
    furnaceAt: 30, exposedMultiplier: 1.5, deathTicks: 103,
    handDamage: 3, laneDamage: 4, crownDamage: 5
  },
  candle: {
    ...actor('Vigil Taper', L.BREAKABLE, 5, 11, [-3,-11,6,11],
      1, 1, 0.12, 0, 'wax', [12,20], 'ember'),
    blocks: false
  },
  falseWall: {
    ...actor('Sealed Escutcheon', L.BREAKABLE, 16, 48, [-8,-48,16,48],
      6, 1, 8, 0, 'stone', [32,56], 'brass'),
    blocks: true
  }
});

export const WEAPONS = fixed({
  chain: {
    name: 'Titheline', material: 'silver', reach: 63, minReach: 8,
    links: 13, tipRadius: 3.25, linkRadius: 1.65,
    windup: 5, extend: 5, dwell: 3, retract: 10, recover: 4,
    damage: 4, stagger: 4, knockX: 1.9, knockY: -1.55,
    hitStop: 3, targetMask: L.HUNTER_TARGETS,
    // Aim indices start east, turn clockwise. Octants stay normalized.
    directions: [
      [1,0], [Math.SQRT1_2,Math.SQRT1_2], [0,1],
      [-Math.SQRT1_2,Math.SQRT1_2], [-1,0],
      [-Math.SQRT1_2,-Math.SQRT1_2], [0,-1], [Math.SQRT1_2,-Math.SQRT1_2]
    ],
    guard: {
      holdTicks: 20, radius: 36, idleHang: 26, turnRate: 0.041,
      damping: 0.87, gravity: 0.11, iterations: 4,
      damage: 2, stagger: 2, repeatAfter: 18, deflectRadius: 4
    },
    grapple: {
      range: 86, coneDot: 0.76, radius: 5, minLength: 21,
      maxLength: 82, pump: 0.095, damping: 0.999, releaseMax: 4.35,
      minSwingTicks: 4, recastDelay: 10, targetMask: L.ANCHOR
    }
  },
  order: ['blade', 'axe', 'relic'],
  blade: {
    name: 'Receipt Knife', cost: 1, cooldown: 17, damage: 3,
    speed: 4.9, lift: -0.04, gravity: 0.009, lifetime: 85, radius: 2,
    pierce: 0, spin: 0, stagger: 2, material: 'iron'
  },
  axe: {
    name: 'Lunette Axe', cost: 2, cooldown: 31, damage: 5,
    speed: 2.25, lift: -4.25, gravity: 0.145, lifetime: 100, radius: 5,
    pierce: 1, spin: 0.069, stagger: 5, material: 'silver'
  },
  relic: {
    name: 'Thumb of the Unsworn', cost: 5, cooldown: 66, damage: 8,
    radius: 108, windup: 4, expandTicks: 14, lifetime: 23,
    stagger: 8, material: 'brass', stopsHostileShots: true
  }
});

export const MOTION = fixed({
  walk: 1.42, accel: 0.19, brake: 0.27, airAccel: 0.089,
  airBrake: 0.035, gravity: 0.178, terminal: 4.85,
  jump: -4.03, jumpCut: -1.67, coyoteTicks: 5, bufferTicks: 6,
  crouchWalk: 0, dropThroughTicks: 11, attackGroundControl: 0.24,
  attackAirControl: 0.83, landCompressTicks: 5, stepHeight: 3,
  slopeSnap: 2.1, standSlop: 0.06, bodySkin: 1 / 256,
  supportCarryMax: 4.5, waterDrag: 0.76, waterGravity: 0.12,
  hurtTicks: 15, hunterIframes: 53, foeIframes: 5, flashTicks: 8,
  touchGrace: 9, deathWait: 62, respawnGrace: 90,
  recovery: { spikes: 4, drowning: 3, fall: 4 },
  pickupGravity: 0.13, pickupTerminal: 3, pickupRadius: 12,
  pickupBounce: 0.36, pickupLockTicks: 9
});

export const REGALIA = fixed({
  charge: {
    name: 'Tithes', starting: 10, maximum: 40, ramp: 'ruby'
  },
  tithe: {
    name: 'Red Obol', type: 'charge', amount: 1, ramp: 'ruby',
    description: 'The little coin that kept a name out of the kiln.'
  },
  purse: {
    name: 'Sealed Alms', type: 'charge', amount: 4, ramp: 'gold',
    description: 'An unopened toll, wax still warm.'
  },
  draught: {
    name: 'Rain Cordial', type: 'health', amount: 6, ramp: 'teal',
    description: 'Drawn from the gutters before the first bell.'
  },
  wick: {
    name: 'Bellmaker’s Wick', type: 'keepsake', unique: true, ramp: 'wax',
    inscription: 'Light this for a child whose face has left the window.'
  },
  clasp: {
    name: 'Clasp of the Dry Choir', type: 'keepsake', unique: true, ramp: 'silver',
    inscription: 'Twenty mouths stitched shut; twenty notes beneath the floor.'
  },
  seal: {
    name: 'Cold Investiture', type: 'seal', unique: true, ramp: 'amethyst',
    inscription: 'The last crowned face has come away from the lead.'
  }
});

export const LORE = fixed({
  title: 'Mournglass',
  kingdom: 'Ordel',
  subtitle: 'The Vitrary Tithe',
  hunter: 'Ysra Venn',
  chain: 'Titheline',
  heir: 'The Many-Paned Heir',
  prologue: [
    'In Ordel the dead were not buried. Their names were fired into panes.',
    'When the king ran out of windows, he began to make a son.',
    'Now rain runs upward on the glass, and a collector walks the toll road.'
  ],
  hunterInscription: 'She wears the white side of a broken funeral mask. The other half is still inside.',
  chainInscription: 'Each link is a receipt for a soul returned. The last receipt is blank.',
  checkpoint: 'A name remembered',
  secret: 'Behind the arms of Ordel',
  phaseTwo: 'The lead gives way',
  clear: 'The toll is ended',
  epitaph: 'Only the rain answered the bell.'
});