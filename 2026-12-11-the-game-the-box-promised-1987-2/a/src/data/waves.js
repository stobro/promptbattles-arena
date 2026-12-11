import { clamp } from '../core/math.js';
import { ENEMIES, BOSS } from './tuning.js';
import { ZONE_IDS } from './zones.js';

function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

export const ENEMY_ARCHETYPES = freezeTree({
  brassback: {
    id: 'brassback',
    type: 'brassback',
    name: 'BRASSBACK',
    family: 'walker',
    ...ENEMIES.brassback,
    width: 104,
    height: 117,
    colliderWidth: 77,
    colliderHeight: 91,
    anchor: 'feet',
    aimOffset: { x: 0, y: -69 },
    muzzle: { x: 40, y: -78 },
    lens: { x: 25, y: -79, radius: 13 },
    emergence: 0.47,
    recovery: 0.31,
    stagger: 0.11,
    acceleration: 580,
    patrolDistance: 176,
    minimumRange: 163,
    preferredRange: 335,
    turnTime: 0.19,
    stride: 76,
    projectile: 'brassback',
    burstCount: 1,
    burstSpacing: 0.16,
    score: 300,
    reward: 300,
    pickupChance: 0.16,
    explosionRadius: 88,
    debrisCount: 13,
    seedSalt: 0x1411,
    armor: 'brass',
    lensColor: '#ff6c27',
    grounded: true
  },
  iris: {
    id: 'iris',
    type: 'iris',
    name: 'IRIS SENTRY',
    family: 'sentry',
    ...ENEMIES.iris,
    width: 91,
    height: 104,
    colliderWidth: 73,
    colliderHeight: 83,
    anchor: 'socket',
    aimOffset: { x: 0, y: -50 },
    muzzle: { x: 35, y: -54 },
    lens: { x: 11, y: -57, radius: 17 },
    emergence: 0.62,
    retractTime: 0.48,
    exposedTime: 3.35,
    hiddenTime: 1.18,
    recovery: 0.25,
    trackRate: 3.4,
    minimumRange: 0,
    preferredRange: 420,
    maxPitch: 0.92,
    projectile: 'iris',
    burstCount: 2,
    burstSpacing: 0.22,
    score: 450,
    reward: 450,
    pickupChance: 0.22,
    explosionRadius: 101,
    debrisCount: 15,
    seedSalt: 0x2262,
    armor: 'ivory',
    lensColor: '#ff306e',
    grounded: false,
    stationary: true
  },
  pendulum: {
    id: 'pendulum',
    type: 'pendulum',
    name: 'PENDULUM',
    family: 'drone',
    ...ENEMIES.pendulum,
    width: 112,
    height: 76,
    colliderWidth: 78,
    colliderHeight: 51,
    anchor: 'center',
    aimOffset: { x: 0, y: 0 },
    muzzle: { x: 15, y: 14 },
    lens: { x: 0, y: 0, radius: 14 },
    emergence: 0.33,
    recovery: 0.46,
    hoverHeight: 238,
    hoverAmplitude: 21,
    hoverFrequency: 2.8,
    attackRange: 680,
    diveDuration: 0.94,
    diveDepth: 173,
    diveOvershoot: 155,
    climbDuration: 0.77,
    bankAngle: 0.56,
    minimumRange: 91,
    preferredRange: 320,
    projectile: 'pendulum',
    burstCount: 1,
    burstSpacing: 0.16,
    score: 375,
    reward: 375,
    pickupChance: 0.13,
    explosionRadius: 73,
    debrisCount: 11,
    seedSalt: 0x35c3,
    armor: 'violet',
    lensColor: '#65f7ff',
    grounded: false,
    flying: true
  },
  pod: {
    id: 'pod',
    type: 'pod',
    name: 'INDUCTION POD',
    family: 'roller',
    ...ENEMIES.pod,
    width: 74,
    height: 77,
    colliderWidth: 58,
    colliderHeight: 62,
    anchor: 'feet',
    aimOffset: { x: 0, y: -35 },
    muzzle: { x: 25, y: -43 },
    lens: { x: 9, y: -39, radius: 10 },
    emergence: 0.36,
    recovery: 0.24,
    unfoldDuration: 0.34,
    bounceInterval: 1.23,
    acceleration: 690,
    attackRange: 485,
    minimumRange: 55,
    preferredRange: 180,
    projectile: 'pod',
    burstCount: 1,
    burstSpacing: 0.15,
    score: 250,
    reward: 250,
    pickupChance: 0.18,
    explosionRadius: 80,
    debrisCount: 10,
    seedSalt: 0x49d4,
    armor: 'cobalt',
    lensColor: '#ffbc28',
    grounded: true,
    rolling: true
  }
});

function member(type, dx, dy = 0, delay = 0, options = {}) {
  return {
    type,
    dx,
    dy,
    delay,
    facing: -1,
    ...options
  };
}

export const FORMATIONS = freezeTree({
  'single-walker': [
    member('brassback', 0)
  ],
  'walking-pair': [
    member('brassback', 0),
    member('brassback', 174, 0, 0.31, { attackDelay: 0.38 })
  ],
  'brass-procession': [
    member('brassback', 0),
    member('brassback', 158, 0, 0.26),
    member('brassback', 337, 0, 0.52, { attackDelay: 0.54 })
  ],
  'rolling-escort': [
    member('pod', 0),
    member('brassback', 172, 0, 0.18),
    member('pod', 302, 0, 0.43)
  ],
  'split-level': [
    member('brassback', 0),
    member('pendulum', 126, -243, 0.21, { phase: 0.23 })
  ],
  'twin-pods': [
    member('pod', 0),
    member('pod', 186, 0, 0.47, { bouncePhase: 0.55 })
  ],
  'single-drone': [
    member('pendulum', 0, -242)
  ],
  'diving-pair': [
    member('pendulum', 0, -232, 0, { phase: 0.1 }),
    member('pendulum', 202, -301, 0.53, { phase: 0.63 })
  ],
  'pendulum-arc': [
    member('pendulum', 0, -218, 0, { phase: 0 }),
    member('pendulum', 147, -314, 0.35, { phase: 0.33 }),
    member('pendulum', 324, -251, 0.72, { phase: 0.67 })
  ],
  'ferry-intercept': [
    member('pendulum', 0, -225, 0, { phase: 0.16 }),
    member('pendulum', 249, -270, 0.81, { phase: 0.71 })
  ],
  'stair-screen': [
    member('pendulum', 0, -227, 0, { phase: 0.14 }),
    member('pendulum', 230, -297, 0.66, { phase: 0.57 })
  ],
  'summit-guard': [
    member('brassback', 0),
    member('pendulum', 181, -245, 0.23),
    member('pendulum', 338, -300, 0.91)
  ],
  'iris-single': [
    member('iris', 0)
  ]
});

function wave(id, zoneId, triggerX, x, y, formation, options = {}) {
  return {
    id,
    zoneId,
    triggerX,
    x,
    y,
    origin: { x, y },
    formation,
    direction: 1,
    activation: 'position',
    once: true,
    maxActive: 8,
    delay: 0,
    difficulty: 1,
    ...options
  };
}

function sentry(id, zoneId, triggerX, x, y, socketId, options = {}) {
  return wave(id, zoneId, triggerX, x, y, 'iris-single', {
    socketId,
    buildingSocket: socketId,
    difficulty: 2,
    ...options
  });
}

export const WAVE_LISTS = freezeTree({
  [ZONE_IDS.PLAINS]: [
    wave('p-first-watch', 'plains', 0, 670, 0, 'walking-pair', {
      initial: true,
      emergence: 0.23
    }),
    wave('p-copper-train', 'plains', 600, 1240, 0, 'brass-procession'),
    wave('p-lower-road', 'plains', 1190, 1840, 0, 'rolling-escort'),
    wave('p-second-watch', 'plains', 1660, 2200, 0, 'walking-pair', {
      difficulty: 1.1
    }),
    wave('p-sky-crossing', 'plains', 2090, 2710, 0, 'split-level', {
      difficulty: 1.12
    }),
    wave('p-relay-guard', 'plains', 2560, 3170, 0, 'brass-procession', {
      difficulty: 1.16
    }),
    wave('p-flare-watch', 'plains', 3220, 3760, 0, 'walking-pair', {
      difficulty: 1.2
    }),
    wave('p-gate-escort', 'plains', 3750, 4290, 0, 'rolling-escort', {
      difficulty: 1.24
    })
  ],
  [ZONE_IDS.CITY]: [
    sentry('c-west-iris', 'city', 4620, 5110, -102, 'iris-west', {
      initial: true,
      highShot: true
    }),
    sentry('c-east-iris', 'city', 4940, 5550, -91, 'iris-east', {
      highShot: true,
      delay: 0.16
    }),
    wave('c-service-guard', 'city', 5230, 5830, 0, 'walking-pair', {
      difficulty: 1.35
    }),
    wave('c-west-crossing', 'city', 5660, 6200, -32, 'single-drone', {
      difficulty: 1.4
    }),
    wave('c-ferry-intercept', 'city', 6060, 6650, -76, 'ferry-intercept', {
      difficulty: 1.47
    }),
    sentry('c-central-iris', 'city', 6310, 7020, -78, 'iris-ferry', {
      delay: 0.35
    }),
    wave('c-east-crossing', 'city', 6790, 7330, -155, 'diving-pair', {
      difficulty: 1.5
    }),
    wave('c-stack-watch', 'city', 7280, 7750, -144, 'single-walker', {
      difficulty: 1.52
    }),
    sentry('c-exit-iris', 'city', 7540, 8220, -105, 'iris-exit', {
      highShot: true
    }),
    wave('c-last-patrol', 'city', 7960, 8470, 0, 'split-level', {
      difficulty: 1.56
    })
  ],
  [ZONE_IDS.TOWER]: [
    wave('t-first-dive', 'tower', 8640, 9170, -76, 'diving-pair', {
      initial: true,
      difficulty: 1.63
    }),
    wave('t-low-guard', 'tower', 8840, 9370, -152, 'single-walker', {
      difficulty: 1.68
    }),
    sentry('t-low-iris', 'tower', 9160, 9810, -385, 'iris-stair-low', {
      difficulty: 1.72
    }),
    wave('t-mid-dive', 'tower', 9420, 9970, -304, 'stair-screen', {
      difficulty: 1.75
    }),
    wave('t-fifth-landing', 'tower', 9680, 10275, -456, 'single-walker', {
      difficulty: 1.8
    }),
    wave('t-cascade-dive', 'tower', 9970, 10540, -532, 'pendulum-arc', {
      difficulty: 1.87
    }),
    sentry('t-upper-iris', 'tower', 10190, 10810, -695, 'iris-stair-high', {
      difficulty: 1.92
    }),
    wave('t-upper-dive', 'tower', 10540, 11020, -684, 'diving-pair', {
      difficulty: 1.97
    }),
    wave('t-summit-watch', 'tower', 10800, 11320, -684, 'summit-guard', {
      difficulty: 2
    })
  ],
  [ZONE_IDS.ARENA]: [
    {
      id: 'a-kiln-regent',
      zoneId: 'arena',
      triggerX: 11585,
      x: 12180,
      y: -684,
      origin: { x: 12180, y: -684 },
      activation: 'boss',
      boss: true,
      once: true,
      delay: 0,
      difficulty: 3
    }
  ]
});

function eruption(id, x, y, triggerX, radius, options = {}) {
  return {
    id,
    type: 'eruption',
    x,
    y,
    triggerX,
    radius,
    height: radius * 0.76,
    telegraph: 0.44,
    duration: 0.92,
    activeStart: 0.12,
    activeEnd: 0.62,
    damage: 16,
    once: true,
    foreground: false,
    ...options
  };
}

export const HAZARD_GROUPS = freezeTree({
  'plains-early': [
    eruption('flare-01', 1180, 0, 890, 93, { telegraph: 0.53 }),
    eruption('flare-02', 1510, 0, 1310, 77, {
      damage: 0, background: true
    })
  ],
  'plains-volley': [
    eruption('flare-03', 2260, 0, 1960, 107, { telegraph: 0.54 }),
    eruption('flare-04', 2540, 0, 2340, 120, {
      damage: 0, background: true
    }),
    eruption('flare-05', 2980, 0, 2710, 99, {
      damage: 0, background: true
    })
  ],
  'plains-finale': [
    eruption('flare-06', 3660, 0, 3370, 117, { telegraph: 0.52 }),
    eruption('flare-07', 3900, 0, 3610, 139, {
      damage: 0, background: true, telegraph: 0.28
    }),
    eruption('flare-08', 4160, 0, 3870, 110, { telegraph: 0.54 }),
    eruption('flare-09', 4460, 0, 4120, 135, {
      damage: 0, background: true
    })
  ],
  'junction-vents': [
    eruption('vent-01', 5330, 0, 5030, 82, {
      damage: 0, background: true
    }),
    eruption('vent-02', 5780, 0, 5510, 91, {
      damage: 0, background: true
    }),
    eruption('vent-03', 6530, 80, 6300, 107, {
      telegraph: 0.61
    }),
    eruption('vent-04', 7110, 80, 6850, 99, {
      telegraph: 0.63
    })
  ],
  'junction-collapse': [
    eruption('collapse-01', 7630, -144, 8020, 117, {
      damage: 0, background: true, telegraph: 0.12
    }),
    eruption('collapse-02', 7890, -72, 8170, 146, {
      damage: 0, background: true, telegraph: 0.18
    })
  ],
  'stair-vents': [
    eruption('stair-vent-01', 9300, -152, 9090, 76, {
      damage: 0, background: true
    }),
    eruption('stair-vent-02', 9780, -304, 9530, 91, {
      damage: 0, background: true
    }),
    eruption('stair-vent-03', 10240, -456, 10020, 88, {
      damage: 0, background: true
    }),
    eruption('stair-vent-04', 10920, -608, 10690, 104, {
      damage: 0, background: true
    })
  ]
});

export const BOSS_COMPONENTS = freezeTree([
  {
    id: 'left-furnace',
    name: 'WEST FURNACE',
    kind: 'furnace',
    x: -184,
    y: -230,
    width: 119,
    height: 142,
    health: 115,
    directorHealth: 50,
    damageScale: 1,
    score: 1100,
    side: -1,
    canDetach: true,
    targetPriority: 2,
    color: '#ff8d21'
  },
  {
    id: 'right-furnace',
    name: 'EAST FURNACE',
    kind: 'furnace',
    x: 184,
    y: -230,
    width: 119,
    height: 142,
    health: 115,
    directorHealth: 50,
    damageScale: 1,
    score: 1100,
    side: 1,
    canDetach: true,
    targetPriority: 2,
    color: '#ff8d21'
  },
  {
    id: 'crown',
    name: 'COOLING CROWN',
    kind: 'crown',
    x: 0,
    y: -402,
    width: 219,
    height: 91,
    health: 105,
    directorHealth: 45,
    damageScale: 0.88,
    score: 1450,
    side: 0,
    canDetach: true,
    targetPriority: 1,
    color: '#ebb65c'
  },
  {
    id: 'eye',
    name: 'REGENT EYE',
    kind: 'eye',
    x: 0,
    y: -309,
    width: 103,
    height: 89,
    health: 150,
    directorHealth: 65,
    damageScale: BOSS.eyeDamageScale,
    score: 1700,
    side: 0,
    canDetach: true,
    targetPriority: 4,
    color: '#ffdc64'
  },
  {
    id: 'mantle',
    name: 'CERAMIC MANTLE',
    kind: 'armor',
    x: 0,
    y: -221,
    width: 262,
    height: 225,
    health: 220,
    directorHealth: 90,
    damageScale: BOSS.armorDamageScale,
    score: 1200,
    side: 0,
    canDetach: true,
    targetPriority: 1,
    color: '#d7d1e9'
  },
  {
    id: 'heart',
    name: 'INCANDESCENT HEART',
    kind: 'core',
    x: 0,
    y: -187,
    width: 116,
    height: 116,
    health: BOSS.maxHealth,
    directorHealth: BOSS.directorHealth,
    damageScale: BOSS.coreDamageScale,
    score: 0,
    side: 0,
    canDetach: false,
    targetPriority: 10,
    color: '#fff08a'
  }
]);

export const BOSS_PHASES = freezeTree([
  {
    id: 'ignition',
    index: 0,
    name: 'IGNITION',
    threshold: 1,
    lowerThreshold: 0.68,
    duration: 7.5,
    heartExposure: 1.85,
    cooldownScale: 1,
    motionScale: 0.72,
    color: '#ffae32',
    patterns: [
      {
        id: 'west-sweep',
        kind: 'sweep',
        source: 'left-furnace',
        telegraph: 0.78,
        duration: 0.88,
        recovery: 0.55,
        startHeight: 183,
        endHeight: 128,
        width: 18,
        damage: 17,
        direction: -1,
        expose: 1.8
      },
      {
        id: 'crown-rain',
        kind: 'fan',
        source: 'crown',
        telegraph: 0.59,
        duration: 0.65,
        recovery: 0.72,
        count: 5,
        spread: 0.83,
        projectile: 'bossShard',
        spacing: 0.1,
        expose: 1.6
      },
      {
        id: 'eye-pulse',
        kind: 'volley',
        source: 'eye',
        telegraph: 0.49,
        duration: 0.59,
        recovery: 0.61,
        count: 3,
        spacing: 0.19,
        projectile: 'boss',
        expose: 1.7
      }
    ]
  },
  {
    id: 'overpressure',
    index: 1,
    name: 'OVERPRESSURE',
    threshold: 0.68,
    lowerThreshold: 0.34,
    duration: 8.25,
    heartExposure: 2.1,
    cooldownScale: 0.87,
    motionScale: 1,
    color: '#ff6924',
    patterns: [
      {
        id: 'low-sweep',
        kind: 'sweep',
        source: 'right-furnace',
        telegraph: 0.68,
        duration: 0.84,
        recovery: 0.54,
        startHeight: 39,
        endHeight: 71,
        width: 17,
        damage: 18,
        direction: -1,
        expose: 2.1
      },
      {
        id: 'descending-columns',
        kind: 'columns',
        source: 'crown',
        telegraph: 0.81,
        duration: 0.57,
        recovery: 0.71,
        count: 3,
        spacing: 0.26,
        separation: 158,
        width: 46,
        damage: 17,
        expose: 2
      },
      {
        id: 'double-fan',
        kind: 'fan',
        source: 'eye',
        telegraph: 0.52,
        duration: 0.91,
        recovery: 0.6,
        count: 7,
        spread: 1.04,
        spacing: 0.12,
        projectile: 'bossShard',
        expose: 1.95
      }
    ]
  },
  {
    id: 'white-heat',
    index: 2,
    name: 'WHITE HEAT',
    threshold: 0.34,
    lowerThreshold: 0,
    duration: 9,
    heartExposure: 3.15,
    cooldownScale: 0.78,
    motionScale: 1.32,
    color: '#fff3aa',
    patterns: [
      {
        id: 'heart-sweep',
        kind: 'sweep',
        source: 'heart',
        telegraph: 0.61,
        duration: 0.93,
        recovery: 0.5,
        startHeight: 205,
        endHeight: 124,
        width: 22,
        damage: 19,
        direction: -1,
        expose: 3.25
      },
      {
        id: 'ring-fracture',
        kind: 'fan',
        source: 'heart',
        telegraph: 0.48,
        duration: 0.91,
        recovery: 0.54,
        count: 8,
        spread: 1.24,
        spacing: 0.11,
        projectile: 'boss',
        expose: 3.25
      },
      {
        id: 'final-columns',
        kind: 'columns',
        source: 'heart',
        telegraph: 0.67,
        duration: 0.6,
        recovery: 0.64,
        count: 4,
        spacing: 0.21,
        separation: 139,
        width: 42,
        damage: 18,
        expose: 3.4
      }
    ]
  }
]);

// Encounter times are relative to the start of a director scene.
// Waves and hazards reference the same definitions used during manual play.
export const DIRECTOR_ENCOUNTERS = freezeTree({
  title: {
    id: 'title',
    zoneId: 'plains',
    checkpoint: 'title',
    duration: 6,
    waves: [],
    hazards: [],
    setpieces: [],
    effects: [
      { time: 0.04, type: 'domeBurst', x: 624, y: 0, radius: 185, duration: 2.35 },
      { time: 1.85, type: 'domeBurst', x: 186, y: 0, radius: 102, duration: 1.65 },
      { time: 3.45, type: 'domeBurst', x: 702, y: 0, radius: 216, duration: 2.1 },
      { time: 5.18, type: 'domeBurst', x: 281, y: 0, radius: 93, duration: 1.35 }
    ]
  },
  'plains-run': {
    id: 'plains-run',
    zoneId: 'plains',
    checkpoint: 'plains-entry',
    duration: 5,
    waves: [
      { time: 0, id: 'p-first-watch' },
      { time: 1.4, id: 'p-copper-train' },
      { time: 3.2, id: 'p-lower-road' }
    ],
    hazards: ['plains-early'],
    setpieces: [],
    targetX: 1740
  },
  'plains-volley': {
    id: 'plains-volley',
    zoneId: 'plains',
    checkpoint: 'plains-volley',
    duration: 5,
    waves: [
      { time: 0, id: 'p-second-watch' },
      { time: 1.13, id: 'p-sky-crossing' },
      { time: 2.56, id: 'p-relay-guard' }
    ],
    hazards: ['plains-volley'],
    setpieces: [],
    targetX: 3370
  },
  'plains-flare': {
    id: 'plains-flare',
    zoneId: 'plains',
    checkpoint: 'plains-flare',
    duration: 4,
    waves: [
      { time: 0, id: 'p-flare-watch' },
      { time: 1.18, id: 'p-gate-escort' }
    ],
    hazards: ['plains-finale'],
    setpieces: [],
    targetX: 4610
  },
  'city-gates': {
    id: 'city-gates',
    zoneId: 'city',
    checkpoint: 'city-entry',
    duration: 5,
    waves: [
      { time: 0, id: 'c-west-iris' },
      { time: 0.92, id: 'c-east-iris' },
      { time: 2.16, id: 'c-service-guard' },
      { time: 3.62, id: 'c-west-crossing' }
    ],
    hazards: ['junction-vents'],
    setpieces: [],
    targetX: 6075,
    crouchWindows: [
      { start: 0.87, end: 1.4 },
      { start: 2.22, end: 2.68 }
    ]
  },
  'city-ferry': {
    id: 'city-ferry',
    zoneId: 'city',
    checkpoint: 'city-ferry',
    duration: 5,
    waves: [
      { time: 0.12, id: 'c-ferry-intercept' },
      { time: 1.04, id: 'c-central-iris' },
      { time: 2.3, id: 'c-east-crossing' }
    ],
    hazards: ['junction-vents'],
    setpieces: [
      { time: 0, id: 'junction-ferry', action: 'synchronize', phase: 0 }
    ],
    platformId: 'junction-ferry',
    targetX: 7550
  },
  'city-collapse': {
    id: 'city-collapse',
    zoneId: 'city',
    checkpoint: 'city-collapse',
    duration: 4,
    waves: [
      { time: 0, id: 'c-stack-watch' },
      { time: 0.25, id: 'c-exit-iris' },
      { time: 1.7, id: 'c-last-patrol' }
    ],
    hazards: ['junction-collapse'],
    setpieces: [
      { time: 1.21, id: 'junction-stack', action: 'collapse' }
    ],
    targetX: 8630
  },
  'tower-ascent': {
    id: 'tower-ascent',
    zoneId: 'tower',
    checkpoint: 'tower-entry',
    duration: 6,
    waves: [
      { time: 0, id: 't-first-dive' },
      { time: 0.85, id: 't-low-guard' },
      { time: 1.66, id: 't-low-iris' },
      { time: 2.92, id: 't-mid-dive' },
      { time: 4.28, id: 't-fifth-landing' }
    ],
    hazards: ['stair-vents'],
    setpieces: [],
    targetX: 10056
  },
  'tower-cascade': {
    id: 'tower-cascade',
    zoneId: 'tower',
    checkpoint: 'tower-middle',
    duration: 6,
    waves: [
      { time: 0, id: 't-cascade-dive' },
      { time: 0.56, id: 't-upper-iris' },
      { time: 1.91, id: 't-upper-dive' },
      { time: 3.37, id: 't-summit-watch' }
    ],
    hazards: ['stair-vents'],
    setpieces: [
      { time: 0.22, id: 'stair-cascade', action: 'cascade' }
    ],
    targetX: 11500
  },
  'boss-rise': {
    id: 'boss-rise',
    zoneId: 'arena',
    checkpoint: 'observatory-entry',
    duration: 4,
    waves: [{ time: 0, id: 'a-kiln-regent' }],
    hazards: [],
    setpieces: [
      { time: 0, id: 'observatory-shell', action: 'open' }
    ],
    targetX: 11770,
    boss: true,
    bossHealth: BOSS.directorHealth
  },
  'boss-fight': {
    id: 'boss-fight',
    zoneId: 'arena',
    checkpoint: 'observatory-entry',
    duration: 5.5,
    continuePrevious: true,
    waves: [],
    hazards: [],
    setpieces: [],
    boss: true,
    targetX: 11785,
    prioritizeHeart: true
  },
  'boss-collapse': {
    id: 'boss-collapse',
    zoneId: 'arena',
    checkpoint: 'observatory-entry',
    duration: 2.5,
    continuePrevious: true,
    waves: [],
    hazards: [],
    setpieces: [],
    boss: true,
    targetX: 11765
  },
  victory: {
    id: 'victory',
    zoneId: 'arena',
    checkpoint: 'observatory-victory',
    duration: 2,
    continuePrevious: true,
    waves: [],
    hazards: [],
    setpieces: [],
    targetX: 11765,
    coverPose: true
  }
});

export function wavesForZone(zoneId) {
  return WAVE_LISTS[zoneId] ?? [];
}

export function resolveFormation(id, origin, direction = 1) {
  const formation = typeof id === 'string' ? FORMATIONS[id] : id;
  if (!formation || !origin) return [];

  const sign = direction < 0 ? -1 : 1;

  return formation.map((entry, index) => ({
    ...entry,
    index,
    x: origin.x + entry.dx * sign,
    y: origin.y + entry.dy,
    facing: entry.facing * sign,
    originX: origin.x,
    originY: origin.y,
    formationId: typeof id === 'string' ? id : null
  }));
}

export function getEnemySpec(type) {
  return ENEMY_ARCHETYPES[type] ?? null;
}

export function getBossPhase(index) {
  return BOSS_PHASES[clamp(Math.floor(index), 0, BOSS_PHASES.length - 1)];
}

export function getEncounter(id) {
  return DIRECTOR_ENCOUNTERS[id] ?? null;
}