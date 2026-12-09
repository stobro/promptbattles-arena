import { ACTORS, LAYERS, MOTION, REGALIA, WEAPONS } from './codex.js';
import { ROAD_ROOMS } from './road.js';
import { KEEP_ROOMS } from './keep.js';
import { DEEP_ROOMS } from './underkeep.js';

/*
 * Three distinct identities:
 *   encounter = what a trigger wakes
 *   wave      = a score of entrances, in encounter-local simulation ticks
 *   socket    = a room-authored actor, with a persistent room-local identity
 *
 * Waking a score twice must not create the same actor twice. Claim the
 * (room,socket) pair on admission, including when the actor is still asleep
 * on its perch. Never relocate a claimed actor to make an entrance timely.
 *
 * `after` is an earliest tick, not a deadline. Admission can wait for a
 * vacancy. `delay` on an individual is an anticipation before it can act;
 * its waking silhouette is visible and vulnerable throughout that interval.
 * Positions, facings, hanging heights, support frames and patrol ranges are
 * inherited from the socket, not reconstructed from the camera rectangle.
 */

function fixed(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const child of Object.values(v)) fixed(child);
    Object.freeze(v);
  }
  return v;
}

const rooms = new Map(
  [...ROAD_ROOMS, ...KEEP_ROOMS, ...DEEP_ROOMS].map(r => [r.id, r])
);

function table(rows) {
  const t = Object.create(null);
  for (const r of rows) {
    if (t[r.id]) throw new Error(`Duplicate score ID: ${r.id}`);
    t[r.id] = r;
  }
  return fixed(t);
}

function entrant(socket, after, role, tuning = {}) {
  return { socket, after, role, delay: 0, ...tuning };
}

function wave(room, id, members) {
  const r = rooms.get(room);
  for (const m of members) {
    const s = r.spawns.find(s => s.id === m.socket);
    if (!s || !ACTORS[s.kind]) throw new Error(`${room}: invalid socket ${m.socket}`);
    m.kind = s.kind;
  }
  return { id, room, members, clock: 'encounter', claim: 'roomSocket' };
}

// Preferred ranges are measured between feet, not from the view edge.
// A guard octant describes the direction FROM the guard TOWARDS the weapon.
// A guard is only solid while braced; a waking or recoiling foe cannot parry.
function guard(octant, halfWidth, braceTicks, breakPoise) {
  return { octant, halfWidth, braceTicks, breakPoise, layer: LAYERS.FOE };
}

export const WAVES = table([
  wave('floodtoll', 'last-ferryman', [
    entrant('chapel-collector', 0, 'collector', {
      delay: 29, tell: 'liftCoin', approach: 75, preferredRange: 21,
      turnTicks: 10, avoidEdge: 8, lungeSpeed: 1.42
    })
  ]),
  wave('bell-lane', 'shop-levy', [
    entrant('tax-west', 0, 'collector', {
      delay: 10, tell: 'countKnuckles', approach: 82, preferredRange: 20,
      turnTicks: 9, avoidEdge: 7, lungeSpeed: 1.61
    }),
    entrant('roof-listener', 0, 'sillGuard', {
      delay: 22, tell: 'inclineSkull', preferredRange: 18,
      keepHeight: true, avoidEdge: 3, dropWhenPassed: false,
      guard: guard(0, 0.40, 15, 4)
    })
  ]),
  wave('bell-lane', 'loft-levy', [
    entrant('tax-rear', 0, 'backTax', {
      delay: 11, tell: 'unfoldSpine', preferredRange: 18,
      turnTicks: 13, lungeSpeed: 1.74, approach: 98
    }),
    entrant('loft-hanger', 2, 'bellClapper', {
      tell: 'loosenHeel', swingPeriod: 67, swingWidth: 4,
      releaseTell: 23, releaseSpeed: 0.48, landingRecover: 22
    })
  ]),
  wave('bell-lane', 'grate-levy', [
    entrant('drain-comber', 0, 'ditchGuard', {
      delay: 17, tell: 'rakeGrate', preferredRange: 20,
      guard: guard(4, 0.47, 17, 5), turnTicks: 16, avoidEdge: 6
    })
  ]),
  wave('bell-lane', 'kiln-flight', [
    entrant('kiln-rook', 0, 'sillDiver', {
      delay: 12, tell: 'uncoverEye', orbitX: 33, orbitY: 6,
      orbitPeriod: 119, diveReach: 86, diveSpeed: 2.74, pulloutY: 163
    })
  ]),
  wave('rookwood', 'rook-gibbet', [
    entrant('root-watch', 0, 'rootGuard', {
      delay: 9, tell: 'liftCoin', preferredRange: 21,
      turnTicks: 13, avoidEdge: 7, guard: guard(0, 0.34, 14, 5)
    }),
    entrant('cage-bones', 0, 'cageClapper', {
      tell: 'uncurlFingers', swingPeriod: 89, swingWidth: 5,
      releaseTell: 31, releaseSpeed: 0.30, landingRecover: 17
    })
  ]),
  wave('rookwood', 'ash-pair', [
    entrant('brook-rear', 0, 'backTax', {
      delay: 13, tell: 'unfoldSpine', preferredRange: 19,
      turnTicks: 10, approach: 84, avoidEdge: 5
    }),
    entrant('ash-watch', 13, 'sillGuard', {
      delay: 9, tell: 'inclineSkull', keepHeight: true,
      preferredRange: 23, avoidEdge: 4, dropWhenPassed: true
    })
  ]),
  wave('rookwood', 'canopy-dive', [
    entrant('maple-rook', 0, 'nearWing', {
      delay: 7, orbitX: 27, orbitY: 8, orbitPeriod: 102,
      diveReach: 82, diveSpeed: 2.84, pulloutY: 158
    }),
    entrant('widow-rook', 31, 'farWing', {
      delay: 15, orbitX: 40, orbitY: 7, orbitPeriod: 138,
      diveReach: 81, diveSpeed: 2.51, pulloutY: 156,
      yieldTo: 'maple-rook'
    })
  ]),
  wave('rookwood', 'ward-intercept', [
    entrant('ward-rook', 0, 'crossingWing', {
      delay: 0, tell: 'foldPinions', orbitX: 43, orbitY: 5,
      orbitPeriod: 144, initialHeading: -1, cruiseSpeed: 1.16,
      diveReach: 62, diveSpeed: 2.91, pulloutY: 163
    })
  ]),
  wave('vesper-gate', 'west-vigil', [
    entrant('bridge-duty', 0, 'collector', {
      delay: 16, tell: 'countKnuckles', preferredRange: 23,
      avoidEdge: 6, guard: guard(4, 0.38, 18, 4)
    }),
    entrant('arch-rook', 42, 'sillDiver', {
      delay: 6, orbitX: 37, orbitY: 5, orbitPeriod: 127,
      diveReach: 80, diveSpeed: 2.71, pulloutY: 153
    })
  ]),
  wave('statue-nave', 'aisle-warden', [
    entrant('palm-warden', 0, 'processionGuard', {
      delay: 27, tell: 'unseatHelm', preferredRange: 27,
      guard: guard(4, 0.76, 33, 6), advanceBetweenBlows: 14,
      heelTurn: 19, avoidEdge: 9, recoveryOpen: true
    })
  ]),
  wave('statue-nave', 'wax-reader', [
    entrant('name-reader', 0, 'votive', {
      delay: 19, orbitX: 18, orbitY: 5, orbitPeriod: 112,
      listenRange: 71, reach: 18, fadeTell: 23
    })
  ]),
  wave('processional-bridge', 'repair-watch', [
    entrant('drowned-bearer', 0, 'lowWatch', {
      delay: 17, tell: 'raiseVisor', preferredRange: 28,
      keepHeight: true, avoidEdge: 4, probeTicks: 26,
      probeSpeed: 0.87, withdrawTicks: 24
    })
  ]),
  wave('choir-stairs', 'choir-harness', [
    entrant('walking-harness', 0, 'treadGuard', {
      tell: 'shiftSabatons', preferredRange: 27, heelTurn: 23,
      guard: guard(4, 0.52, 28, 6), advanceBetweenBlows: 4,
      followSupport: true, openAbove: true, recoveryOpen: true
    })
  ]),
  wave('turning-chamber', 'counterweight-knights', [
    entrant('axle-paladin', 0, 'longProbe', {
      delay: 8, tell: 'raiseVisor', preferredRange: 27,
      probeTicks: 24, probeSpeed: 1.03, withdrawTicks: 27
    }),
    entrant('bearing-ghost', 14, 'returnProbe', {
      delay: 7, tell: 'unfurlPennon', preferredRange: 26,
      probeTicks: 20, probeSpeed: 1.15, withdrawTicks: 19,
      yieldTo: 'axle-paladin'
    })
  ]),
  wave('turning-chamber', 'escutcheon-witness', [
    entrant('seal-witness', 0, 'votive', {
      delay: 22, orbitX: 15, orbitY: 6, orbitPeriod: 103,
      listenRange: 70, reach: 20, fadeTell: 26
    })
  ]),
  wave('hidden-ossuary', 'unvoiced-clerk', [
    entrant('unvoiced-clerk', 0, 'votive', {
      delay: 25, orbitX: 12, orbitY: 4, orbitPeriod: 136,
      listenRange: 59, reach: 19, fadeTell: 22
    })
  ]),
  wave('water-crypt', 'font-descent', [
    entrant('font-widow', 0, 'silkAmbush', {
      tell: 'pluckThread', tremorTicks: 17, descentAccel: 0.074,
      descentMax: 2.94, legOpenAt: 0.61, landingRecover: 22,
      preferredRange: 21, scuttleTicks: 31, retreatLength: 47
    })
  ]),
  wave('water-crypt', 'east-font-watch', [
    entrant('drowned-cantor', 0, 'longProbe', {
      delay: 19, tell: 'unfurlPennon', preferredRange: 28,
      probeTicks: 24, probeSpeed: 0.98, withdrawTicks: 25, avoidEdge: 6
    })
  ])
]);

// Attack tokens restrict simultaneous commitments, not simultaneous bodies.
// A second actor may approach and telegraph without hitting on the same beat.
// Keep an encounter awake off-screen; the camera is never an AI sensor.
function fight(id, limit, tokens, spacing, end, heat) {
  const w = WAVES[id];
  return {
    id, room: w.room, kind: 'wave', waves: [{ id, after: 0 }],
    maxLive: limit, attackTokens: tokens, minCommitInterval: spacing,
    complete: end, stemAttack: heat, stemReleaseTicks: 87,
    claim: 'oncePerRoomLife', persistOnClear: false
  };
}

export const ENCOUNTERS = table([
  fight('last-ferryman', 1, 1, 0, 'allRetired', 0.32),
  fight('shop-levy', 2, 1, 17, 'allRetired', 0.73),
  fight('loft-levy', 2, 2, 19, 'allRetired', 0.86),
  fight('grate-levy', 1, 1, 0, 'allRetired', 0.61),
  fight('kiln-flight', 1, 1, 0, 'allRetired', 0.78),
  fight('rook-gibbet', 2, 2, 21, 'allRetired', 0.75),
  fight('ash-pair', 2, 1, 14, 'allRetired', 0.67),
  fight('canopy-dive', 2, 1, 24, 'allRetired', 0.93),
  fight('ward-intercept', 1, 1, 0, 'allRetired', 0.98),
  fight('west-vigil', 2, 2, 27, 'allRetired', 0.78),
  fight('aisle-warden', 1, 1, 0, 'allRetired', 0.82),
  fight('wax-reader', 1, 1, 0, 'allRetired', 0.48),
  fight('repair-watch', 1, 1, 0, 'allRetired', 0.65),
  fight('choir-harness', 1, 1, 0, 'allRetired', 0.90),
  fight('counterweight-knights', 2, 2, 16, 'allRetired', 0.94),
  fight('escutcheon-witness', 1, 1, 0, 'allRetired', 0.52),
  fight('unvoiced-clerk', 1, 1, 0, 'allRetired', 0.46),
  fight('font-descent', 1, 1, 0, 'allRetired', 0.89),
  fight('east-font-watch', 1, 1, 0, 'allRetired', 0.72),
  {
    id: 'many-paned-heir', room: 'glass-throne', kind: 'boss',
    arena: 'hall-of-investiture', socket: 'heir-behind-lead',
    window: 'investiture-glass', entry: 'glassfall', sealOn: 'glassBreak',
    exitAt: 'moon-dais', unsealOn: 'bossDeathEnd',
    complete: 'bossDeathEnd', prize: 'seal', persistOnClear: true
  }
]);

/*
 * Boss move notation: all intervals [from,to) are move-local simulation
 * ticks, including the tell. A socket is on the articulated figure, not at
 * a fixed screen position. Key offsets are in boss-local pixels with
 * positive x toward the opponent. Faces/weak points and trails sample the
 * SAME joint pose. Lane numbers are indices into arena.laneCentres.
 * The boss picks a side during the tell and locks it before the active arc.
 */
const heir = ACTORS.heir;
function windowOf(from, to, socket, multiplier = 1) {
  return { from, to, socket, multiplier };
}
function key(tick, x, y, turn = 0) {
  return { tick, x, y, turn };
}

export const BOSS_MOVES = fixed({
  id: 'many-paned-heir',
  entrance: {
    ticks: 81, pose: 'sealed', aimLock: true,
    events: [
      { at: 0, kind: 'glassStrain', target: 'investiture-glass' },
      { at: 17, kind: 'paneGlow', socket: 'crown', ramp: 'ruby', radius: 23 },
      { at: 35, kind: 'glassBreak', target: 'investiture-glass', impulse: 3.2 },
      { at: 38, kind: 'bossName', text: heir.name, hold: 81 },
      { at: 53, kind: 'heelImpact', socket: 'hem', impulse: 1.7 }
    ],
    // Body settles into arena space; the hunter remains controllable.
    settle: [key(0,0,-18), key(34,0,-18), key(48,0,-9), key(53,0,0),
      key(58,0,2), key(72,0,0)]
  },
  sockets: {
    crown: { part: 'crown', x: 0, y: -5 },
    furnace: { part: 'furnace', x: 0, y: 0 },
    nearHand: { part: 'nearHand', x: 3, y: 1 },
    farHand: { part: 'farHand', x: 3, y: 1 },
    breast: { part: 'ribs', x: 0, y: -5 },
    hem: { part: 'robe', x: 0, y: 19 }
  },
  hurt: [
    { socket: 'hem', w: 42, h: 32, dy: -13, multiplier: 1 },
    { socket: 'breast', w: 32, h: 33, dy: 3, multiplier: 1 },
    { socket: 'crown', w: 22, h: 20, dy: 4, multiplier: 1 },
    { socket: 'furnace', w: 26, h: 24, dy: 0, onlyWhenOpen: true,
      multiplier: heir.exposedMultiplier, priority: 2 }
  ],
  phases: [
    {
      id: 'leaded', hpAbove: heir.furnaceAt, score: 'crown-in-lead',
      sequence: ['writ-of-reach', 'rain-of-names', 'second-signature', 'rain-of-names'],
      restTicks: 11, walkSpeed: 0.40, preferredRange: 80, furnaceOpen: false
    },
    {
      id: 'unleaded', hpAtMost: heir.furnaceAt, score: 'furnace-inversion',
      sequence: ['kiln-verses', 'crown-genuflection', 'kiln-response', 'crown-genuflection'],
      restTicks: 7, walkSpeed: heir.step, preferredRange: 72, furnaceOpen: true
    }
  ],
  fracture: {
    ticks: 34, cancelOutstanding: ['fallingPane', 'kilnLane'], carryDamage: true,
    events: [
      { at: 0, kind: 'leadFracture', socket: 'breast' },
      { at: 8, kind: 'ribShed', socket: 'furnace', count: 7 },
      { at: 17, kind: 'furnaceLight', socket: 'furnace', radius: 35 }
    ],
    punish: [windowOf(14,34,'furnace',heir.exposedMultiplier)]
  },
  moves: {
    'writ-of-reach': {
      pose: 'inscribe', ticks: 85, tell: [0,26], lockAt: 17,
      hand: 'nearHand',
      path: [key(0,18,-61),key(17,11,-77,-0.08),key(25,17,-71),
        key(31,48,-44),key(40,81,-18,0.13),key(45,83,-15),
        key(57,68,-17),key(75,29,-50),key(84,18,-61)],
      attack: { kind: 'handArc', socket: 'nearHand', from: 29, to: 45,
        radius: 8, damage: heir.handDamage, knock: [2.5,-1.8], repeat: false },
      punish: [windowOf(45,66,'nearHand'),windowOf(49,78,'hem')]
    },
    'second-signature': {
      pose: 'countersign', ticks: 90, tell: [0,24], lockAt: 16,
      hand: 'farHand',
      path: [key(0,14,-64),key(19,29,-83,-0.14),key(26,62,-58),
        key(34,75,-39),key(43,51,-34),key(49,35,-30,0.09),
        key(67,23,-34),key(89,14,-64)],
      attack: { kind: 'handArc', socket: 'farHand', from: 27, to: 49,
        radius: 6, damage: heir.handDamage, knock: [-1.5,-2.0], repeat: false },
      punish: [windowOf(50,75,'farHand'),windowOf(53,83,'breast')]
    },
    'rain-of-names': {
      pose: 'countPanes', ticks: 103, tell: [0,27], lockAt: 15,
      target: 'hunterAtLock', markers: [0,-33,36],
      attack: { kind: 'fallingPane', socket: 'crown', spawnAt: [29,42,55],
        topY: 13, vx: -0.16, vy: 1.7, gravity: 0.084, radius: 4,
        damage: 2, deflectable: true, groundBurst: 'glassDust' },
      punish: [windowOf(32,61,'hem'),windowOf(75,99,'breast')]
    },
    'kiln-verses': {
      pose: 'openKiln', ticks: 101, tell: [0,27], lockAt: 0,
      beats: [
        { markAt: 1, lanes: [0,2,4], burn: [28,43] },
        { markAt: 35, lanes: [1,3,5], burn: [61,77] }
      ],
      attack: { kind: 'kilnLane', halfWidth: 12, height: 35,
        damage: heir.laneDamage, repeat: false, color: 'furnace' },
      punish: [windowOf(43,58,'furnace',1.5),windowOf(77,101,'furnace',1.5)]
    },
    'kiln-response': {
      pose: 'raiseKiln', ticks: 98, tell: [0,28], lockAt: 0,
      beats: [
        { markAt: 1, lanes: [1,3,5], burn: [29,44] },
        { markAt: 36, lanes: [0,2,4], burn: [62,76] }
      ],
      attack: { kind: 'kilnLane', halfWidth: 13, height: 29,
        damage: heir.laneDamage, repeat: false, color: 'ember' },
      punish: [windowOf(44,60,'furnace',1.5),windowOf(76,98,'furnace',1.5)]
    },
    'crown-genuflection': {
      pose: 'genuflect', ticks: 100, tell: [0,30], lockAt: 21,
      target: 'hunterAtLock', maxTravel: 93, edgePadding: 23,
      // x is normalized travel toward the locked landing, y is foot lift.
      travel: [key(0,0,0),key(12,0,-6),key(21,0.08,-31),
        key(30,0.23,-44),key(37,0.63,-29),key(44,1,0),
        key(52,1,0),key(99,1,0)],
      attack: { kind: 'crownDive', socket: 'crown', from: 31, to: 45,
        radius: 12, damage: heir.crownDamage, landingAt: 44,
        shock: { speed: 1.86, radius: 4, distance: 47, damage: 2 } },
      punish: [windowOf(48,86,'furnace',1.5),windowOf(45,70,'crown')]
    }
  },
  death: {
    ticks: heir.deathTicks, on: 'lethalHit',
    lethalHold: 5, slow: { numerator: 1, denominator: 2, wallTicks: 17 },
    events: [
      { at: 0, kind: 'lastReceipt', socket: 'furnace' },
      { at: 9, kind: 'paneShear', socket: 'crown', count: 12 },
      { at: 22, kind: 'pixelFire', socket: 'furnace', count: 21 },
      { at: 36, kind: 'handShed', socket: 'farHand' },
      { at: 43, kind: 'handShed', socket: 'nearHand' },
      { at: 55, kind: 'robeBurn', socket: 'hem', count: 27 },
      { at: 71, kind: 'crownFall', socket: 'crown' },
      { at: 86, kind: 'ashPeal', socket: 'hem', count: 18 },
      { at: heir.deathTicks - 1, kind: 'bossDeathEnd', prize: 'seal' }
    ]
  }
});

// Draw ONE integer from [1,sumWeights] per ordinary kill. A null result
// is a real, weighted empty drop. An authored taper never rolls this table.
function drops(...pairs) {
  return pairs.map(([item, weight]) => ({ item, weight }));
}
export const LOOT = fixed({
  foes: {
    tollkeeper: drops([null,9],['tithe',6],['purse',1]),
    gargoyle: drops([null,5],['tithe',6],['purse',2]),
    knight: drops([null,5],['tithe',4],['draught',2]),
    armour: drops(['purse',5],['draught',3],['tithe',2]),
    spider: drops(['purse',4],['draught',3]),
    apparition: drops([null,3],['tithe',6],['draught',1])
  },
  candle: { source: 'drop', fallback: 'tithe', claimedUniqueBecomes: 'purse' },
  falseWall: { item: null, consequence: 'onBreak' },
  heir: { item: 'seal', on: 'bossDeathEnd', once: true },
  scatter: { lift: -2.05, minVX: 0.42, maxVX: 1.04, lockTicks: MOTION.pickupLockTicks },
  cap: { health: ACTORS.hunter.hp, charge: REGALIA.charge.maximum }
});

function vigil(room, landmark, facing, name, ordinal) {
  const m = rooms.get(room).landmarks.find(m => m.id === landmark);
  if (m?.purpose !== 'checkpoint') throw new Error(`Invalid vigil ${room}/${landmark}`);
  return {
    id: landmark, room, landmark, x: m.x, y: m.y, facing, name, ordinal,
    respawn: { hp: ACTORS.hunter.hp, minCharge: WEAPONS.relic.cost,
      invulnerable: MOTION.respawnGrace, detach: true, cancelAttack: true }
  };
}
export const CHECKPOINTS = table([
  vigil('floodtoll','road-start',1,'The Ferry Register',0),
  vigil('bell-lane','lane-shrine',1,'The Wickseller’s Seat',1),
  vigil('rookwood','ward-altar',1,'The Rookwood Ward',2),
  vigil('vesper-gate','keep-watch',1,'The Unmanned Gate',3),
  vigil('statue-nave','first-vigil',1,'The First Empty Palm',4),
  vigil('spike-gulf','ring-vigil',1,'The Hanger’s Rest',5),
  vigil('choir-stairs','choir-vigil',1,'The Organ Loft',6),
  vigil('turning-chamber','axle-vigil',1,'The Brass Plumb',7),
  vigil('water-crypt','font-vigil',1,'The Western Font',8),
  vigil('water-crypt','spiral-vigil',1,'The Last Spiral',9),
  vigil('glass-throne','last-vigil',1,'The Chair of Witness',10)
]);