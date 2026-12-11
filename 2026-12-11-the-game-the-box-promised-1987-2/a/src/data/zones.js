import {
  clamp,
  lerp,
  smootherstep,
  wrap
} from '../core/math.js';

import { LAYERS } from './tuning.js';

// Static surfaces use their left edge and top elevation.
// Buildings, sockets and platform paths use horizontal center anchors.
// The base of a building is its Y anchor. All authored heights extend upward.

export const ZONE_IDS = Object.freeze({
  PLAINS: 'plains',
  CITY: 'city',
  TOWER: 'tower',
  ARENA: 'arena'
});

function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

function surface(id, x, y, width, options = {}) {
  const height = options.height ?? 32;
  return {
    id,
    x,
    y,
    width,
    height,
    left: x,
    right: x + width,
    top: y,
    bottom: y + height,
    kind: 'ground',
    solid: true,
    oneWay: false,
    moving: false,
    material: 'grid',
    ...options
  };
}

function checkpoint(id, zoneId, x, y, options = {}) {
  return {
    id,
    zoneId,
    x,
    y,
    facing: 1,
    cameraX: x + 140,
    cameraY: y - 176,
    velocityX: 0,
    velocityY: 0,
    platformTime: 0,
    ...options
  };
}

function landmark(id, zoneId, kind, x, y, width, height, options = {}) {
  return {
    id,
    zoneId,
    kind,
    type: kind,
    x,
    y,
    width,
    height,
    layer: LAYERS.MIDDLE,
    depth: 0.72,
    seed: 0,
    style: zoneId,
    interactive: false,
    ...options
  };
}

function palm(id, x, y, height, lean, seed, options = {}) {
  return {
    id,
    type: 'palm',
    kind: 'palm',
    x,
    y,
    height,
    width: height * 0.67,
    lean,
    seed,
    layer: LAYERS.REAR_SCENERY,
    depth: 0.94,
    ...options
  };
}

function socket(id, buildingId, x, y, options = {}) {
  return {
    id,
    buildingId,
    x,
    y,
    facing: -1,
    kind: 'iris',
    rise: 78,
    ...options
  };
}

const towerSteps = Array.from({ length: 9 }, (_, i) => {
  const step = i + 1;
  const x = 9000 + i * 244;
  const y = -76 * step;
  return surface(`stair-${step}`, x, y, 244, {
    kind: 'step',
    material: 'amethyst',
    index: step,
    height: 76,
    oneWay: true,
    facadeHeight: 160 + step * 23,
    trim: step % 3 === 0 ? 'gold' : 'ivory',
    lightStrip: true
  });
});

const stairRoute = towerSteps.map(step => ({
  id: step.id,
  action: 'jump',
  x: step.x + 82,
  y: step.y,
  takeoffX: step.x - 93,
  landingX: step.x + 82,
  surfaceId: step.id,
  speed: 294,
  hold: 0.31,
  tolerance: 34
}));

export const PLATFORM_PATHS = freezeTree({
  'junction-ferry': {
    id: 'junction-ferry',
    zoneId: ZONE_IDS.CITY,
    kind: 'ferry',
    width: 244,
    height: 31,
    period: 9.2,
    loop: true,
    phase: 0,
    material: 'brass',
    keys: [
      { t: 0, x: 6300, y: -66, easing: 'hold' },
      { t: 0.8, x: 6300, y: -66, easing: 'smooth' },
      { t: 4.35, x: 7360, y: -168, easing: 'hold' },
      { t: 5.05, x: 7360, y: -168, easing: 'smooth' },
      { t: 8.6, x: 6300, y: -66, easing: 'hold' },
      { t: 9.2, x: 6300, y: -66, easing: 'hold' }
    ]
  },
  'junction-lift': {
    id: 'junction-lift',
    zoneId: ZONE_IDS.CITY,
    kind: 'lift',
    width: 165,
    height: 25,
    period: 5.2,
    loop: true,
    phase: 0,
    material: 'ivory',
    keys: [
      { t: 0, x: 6790, y: 54, easing: 'hold' },
      { t: 0.65, x: 6790, y: 54, easing: 'smooth' },
      { t: 2.35, x: 6790, y: -230, easing: 'hold' },
      { t: 3.2, x: 6790, y: -230, easing: 'smooth' },
      { t: 4.9, x: 6790, y: 54, easing: 'hold' },
      { t: 5.2, x: 6790, y: 54, easing: 'hold' }
    ]
  },
  'junction-return': {
    id: 'junction-return',
    zoneId: ZONE_IDS.CITY,
    kind: 'lift',
    width: 162,
    height: 27,
    period: 4.8,
    loop: true,
    phase: 0.7,
    material: 'brass',
    keys: [
      { t: 0, x: 7380, y: 52, easing: 'hold' },
      { t: 0.55, x: 7380, y: 52, easing: 'smooth' },
      { t: 2.15, x: 7380, y: -160, easing: 'hold' },
      { t: 2.95, x: 7380, y: -160, easing: 'smooth' },
      { t: 4.55, x: 7380, y: 52, easing: 'hold' },
      { t: 4.8, x: 7380, y: 52, easing: 'hold' }
    ]
  },
  'stair-service': {
    id: 'stair-service',
    zoneId: ZONE_IDS.TOWER,
    kind: 'lift',
    width: 142,
    height: 24,
    period: 6.4,
    loop: true,
    phase: 0.35,
    material: 'amethyst',
    keys: [
      { t: 0, x: 9670, y: -228, easing: 'hold' },
      { t: 0.8, x: 9670, y: -228, easing: 'smooth' },
      { t: 2.85, x: 9925, y: -416, easing: 'hold' },
      { t: 3.75, x: 9925, y: -416, easing: 'smooth' },
      { t: 5.8, x: 9670, y: -228, easing: 'hold' },
      { t: 6.4, x: 9670, y: -228, easing: 'hold' }
    ]
  }
});

export const DESTRUCTIBLE_LAYOUTS = freezeTree({
  'junction-stack': {
    id: 'junction-stack',
    zoneId: ZONE_IDS.CITY,
    type: 'towerCollapse',
    buildingId: 'saffron-stack',
    x: 7770,
    y: 0,
    triggerX: 7975,
    health: 120,
    collapsible: true,
    duration: 2.48,
    direction: -1,
    sectionDelay: 0.135,
    impulse: 235,
    sections: [
      { id: 'antenna', y: -517, width: 58, height: 96, delay: 0 },
      { id: 'cap', y: -421, width: 126, height: 48, delay: 0.09 },
      { id: 'lantern', y: -373, width: 151, height: 70, delay: 0.21 },
      { id: 'upper', y: -303, width: 181, height: 74, delay: 0.36 },
      { id: 'waist', y: -229, width: 213, height: 64, delay: 0.49 },
      { id: 'lower', y: -165, width: 245, height: 83, delay: 0.64 },
      { id: 'foundation', y: -82, width: 287, height: 82, delay: 0.83 }
    ],
    bursts: [
      { time: 0.08, x: 32, y: -322, radius: 82 },
      { time: 0.32, x: -51, y: -247, radius: 98 },
      { time: 0.65, x: 64, y: -153, radius: 116 },
      { time: 1.03, x: -87, y: -62, radius: 143 },
      { time: 1.46, x: -12, y: 0, radius: 182 }
    ]
  },
  'stair-cascade': {
    id: 'stair-cascade',
    zoneId: ZONE_IDS.TOWER,
    type: 'cascade',
    buildingId: 'amethyst-spine',
    triggerX: 10030,
    x: 9000,
    y: 0,
    duration: 4.15,
    interval: 0.39,
    bursts: towerSteps.map((step, i) => ({
      time: i * 0.39,
      x: step.x + 39,
      y: step.y + 4,
      radius: 86 + i * 5,
      surfaceId: step.id,
      damage: 0,
      background: true
    }))
  },
  'observatory-shell': {
    id: 'observatory-shell',
    zoneId: ZONE_IDS.ARENA,
    type: 'splitDome',
    buildingId: 'meridian-observatory',
    triggerX: 11585,
    x: 12180,
    y: -684,
    width: 760,
    height: 316,
    duration: 1.75,
    separation: 273,
    rotation: 0.18,
    hingeY: -698,
    health: 0,
    collapsible: false
  },
  'plains-relay': {
    id: 'plains-relay',
    zoneId: ZONE_IDS.PLAINS,
    type: 'relay',
    buildingId: 'relay-cairn',
    x: 2820,
    y: 0,
    width: 74,
    height: 118,
    health: 20,
    reward: 120,
    radius: 88,
    collapsible: true
  },
  'junction-condenser': {
    id: 'junction-condenser',
    zoneId: ZONE_IDS.CITY,
    type: 'condenser',
    buildingId: 'condenser-seven',
    x: 5710,
    y: 0,
    width: 85,
    height: 103,
    health: 30,
    reward: 160,
    radius: 103,
    collapsible: true
  }
});

export const LANDMARKS = freezeTree([
  landmark('first-light', 'plains', 'dome', 390, 18, 417, 224, {
    seed: 103, depth: 0.57, terraces: 3, ribs: 9, windows: 13
  }),
  landmark('northwater-spire', 'plains', 'steppedTower', 780, 12, 290, 395, {
    seed: 241, depth: 0.48, sections: 7, antenna: true
  }),
  landmark('sunken-cistern', 'plains', 'dome', 1270, 24, 510, 230, {
    seed: 349, depth: 0.66, terraces: 2, ribs: 12
  }),
  landmark('thermal-viaduct', 'plains', 'bridge', 1720, -89, 620, 75, {
    seed: 451, depth: 0.58, arches: 5
  }),
  landmark('pearl-cap', 'plains', 'dome', 2060, 4, 370, 184, {
    seed: 539, depth: 0.78, terraces: 3, ribs: 7
  }),
  landmark('relay-cairn', 'plains', 'relay', 2820, 0, 74, 118, {
    seed: 632, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, destructibleId: 'plains-relay'
  }),
  landmark('tangerine-crown', 'plains', 'steppedTower', 3070, 16, 313, 441, {
    seed: 714, depth: 0.55, sections: 8, antenna: true
  }),
  landmark('twin-vessel-west', 'plains', 'dome', 3650, 12, 418, 177, {
    seed: 814, depth: 0.68, terraces: 2, ribs: 10
  }),
  landmark('twin-vessel-east', 'plains', 'dome', 4010, 16, 365, 209, {
    seed: 823, depth: 0.73, terraces: 3, ribs: 12
  }),
  landmark('junction-gate', 'plains', 'bridge', 4470, -143, 410, 77, {
    seed: 900, depth: 0.91, arches: 3
  }),

  landmark('first-iris-dome', 'city', 'dome', 5110, 0, 302, 111, {
    seed: 1011, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, hatchId: 'iris-west', terraces: 2, ribs: 9
  }),
  landmark('glass-ministry', 'city', 'steppedTower', 5290, 0, 272, 490, {
    seed: 1062, depth: 0.62, sections: 9, antenna: true
  }),
  landmark('second-iris-dome', 'city', 'dome', 5550, 0, 287, 100, {
    seed: 1115, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, hatchId: 'iris-east', terraces: 2, ribs: 11
  }),
  landmark('condenser-seven', 'city', 'condenser', 5710, 0, 85, 103, {
    seed: 1142, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, destructibleId: 'junction-condenser'
  }),
  landmark('saffron-arcade', 'city', 'bridge', 5840, -178, 590, 84, {
    seed: 1217, depth: 0.71, arches: 6
  }),
  landmark('ferry-terminal-west', 'city', 'steppedTower', 6150, 63, 275, 452, {
    seed: 1302, depth: 0.88, sections: 6, antenna: true
  }),
  landmark('ferry-vault', 'city', 'dome', 6510, 93, 455, 226, {
    seed: 1327, depth: 0.61, terraces: 4, ribs: 14
  }),
  landmark('suspension-tubes', 'city', 'pipes', 6840, -180, 1000, 165, {
    seed: 1409, depth: 0.63, pipes: 7
  }),
  landmark('central-iris-dome', 'city', 'dome', 7020, 80, 274, 168, {
    seed: 1464, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, hatchId: 'iris-ferry', terraces: 3, ribs: 10
  }),
  landmark('ferry-terminal-east', 'city', 'steppedTower', 7480, 25, 307, 534, {
    seed: 1535, depth: 0.76, sections: 8, antenna: true
  }),
  landmark('saffron-stack', 'city', 'steppedTower', 7770, 0, 287, 517, {
    seed: 1604, depth: 0.97, sections: 7, antenna: true,
    interactive: true, destructibleId: 'junction-stack'
  }),
  landmark('exit-iris-dome', 'city', 'dome', 8220, 0, 297, 116, {
    seed: 1661, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, hatchId: 'iris-exit', terraces: 2, ribs: 8
  }),
  landmark('junction-eastern-wall', 'city', 'pipes', 8450, 0, 574, 245, {
    seed: 1702, depth: 0.64, pipes: 5
  }),

  landmark('amethyst-spine', 'tower', 'steppedTower', 10090, 30, 2330, 1034, {
    seed: 1812, depth: 0.86, sections: 12,
    interactive: true, destructibleId: 'stair-cascade',
    asymmetric: true, stairs: true
  }),
  landmark('east-bell', 'tower', 'dome', 9330, -152, 312, 194, {
    seed: 1831, depth: 0.73, terraces: 3, ribs: 8
  }),
  landmark('lunar-crank', 'tower', 'pipes', 9700, -204, 610, 340, {
    seed: 1848, depth: 0.68, pipes: 8
  }),
  landmark('fourth-landing', 'tower', 'dome', 9810, -304, 218, 90, {
    seed: 1893, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, hatchId: 'iris-stair-low', terraces: 2
  }),
  landmark('violet-chimneys', 'tower', 'steppedTower', 10320, -340, 360, 556, {
    seed: 1926, depth: 0.72, sections: 8, antenna: true
  }),
  landmark('eighth-landing', 'tower', 'dome', 10810, -608, 225, 97, {
    seed: 1951, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, hatchId: 'iris-stair-high', terraces: 2
  }),
  landmark('crown-gantry', 'tower', 'bridge', 11140, -802, 650, 81, {
    seed: 1997, depth: 0.67, arches: 4
  }),

  landmark('meridian-observatory', 'arena', 'observatory', 12180, -684, 760, 316, {
    seed: 2087, depth: 1, layer: LAYERS.STRUCTURES,
    interactive: true, destructibleId: 'observatory-shell',
    terraces: 5, ribs: 19, split: true
  }),
  landmark('observatory-west', 'arena', 'steppedTower', 11570, -684, 281, 593, {
    seed: 2110, depth: 0.53, sections: 9, antenna: true
  }),
  landmark('observatory-east', 'arena', 'steppedTower', 12780, -684, 354, 624, {
    seed: 2173, depth: 0.56, sections: 10, antenna: true
  }),
  landmark('crown-conduits', 'arena', 'pipes', 12210, -713, 1480, 217, {
    seed: 2210, depth: 0.71, pipes: 9
  })
]);

export const ARENA_LAYOUT = freezeTree({
  id: 'meridian-observatory',
  zoneId: ZONE_IDS.ARENA,
  name: 'MERIDIAN OBSERVATORY',
  left: 11520,
  right: 13120,
  floorY: -684,
  top: -1570,
  entranceX: 11585,
  lockX: 11620,
  heroSpawn: { x: 11720, y: -684, facing: 1 },
  bossSpawn: { x: 12180, y: -684, facing: -1 },
  bossX: 12180,
  bossY: -684,
  domeId: 'meridian-observatory',
  shellId: 'observatory-shell',
  camera: {
    x: 11995,
    y: -920,
    height: 670,
    horizon: 0.61
  },
  bossBounds: {
    left: 11922,
    right: 12438,
    top: -1200,
    bottom: -684
  },
  combatBounds: {
    left: 11570,
    right: 12780,
    top: -1450,
    bottom: -684
  },
  safePositions: [
    { x: 11692, y: -684 },
    { x: 11785, y: -684 },
    { x: 11872, y: -684 },
    { x: 12515, y: -684 }
  ],
  eruptionSockets: [
    { x: 11670, y: -684 },
    { x: 11870, y: -684 },
    { x: 12030, y: -684 },
    { x: 12255, y: -684 },
    { x: 12425, y: -684 },
    { x: 12660, y: -684 }
  ],
  victoryPose: { x: 11765, y: -684, facing: 1 }
});

export const ZONE_TRANSITIONS = freezeTree([
  {
    id: 'plains-city',
    from: 'plains',
    to: 'city',
    x: 4620,
    width: 320,
    checkpoint: 'city-entry',
    caption: 'IVORY JUNCTION'
  },
  {
    id: 'city-tower',
    from: 'city',
    to: 'tower',
    x: 8640,
    width: 360,
    checkpoint: 'tower-entry',
    caption: 'THE AMETHYST STAIR'
  },
  {
    id: 'tower-arena',
    from: 'tower',
    to: 'arena',
    x: 11520,
    width: 290,
    checkpoint: 'observatory-entry',
    caption: 'MERIDIAN OBSERVATORY'
  }
]);

export const ZONES = freezeTree([
  {
    id: ZONE_IDS.PLAINS,
    index: 0,
    name: 'TANGERINE EXPANSE',
    shortName: 'THE GRID PLAINS',
    palette: 'plains',
    seed: 0x17a013,
    left: 0,
    right: 4620,
    startX: 0,
    endX: 4620,
    groundY: 0,
    bounds: { left: 0, right: 4620, top: -910, bottom: 410 },
    checkpoint: 'plains-entry',
    dangerLevel: 1,
    scenery: {
      palmDensity: 0.94,
      domeDensity: 0.61,
      towerDensity: 0.28,
      pipeDensity: 0.24,
      transitDensity: 0.32,
      haze: 0.39,
      wind: 1.08,
      horizon: 0.562
    },
    surfaces: [
      surface('plains-grid', -640, 0, 5260, { height: 160 }),
      surface('plains-ledge-a', 1360, -93, 240, {
        kind: 'ledge', oneWay: true, material: 'ivory', height: 24
      }),
      surface('plains-ledge-b', 2940, -111, 258, {
        kind: 'ledge', oneWay: true, material: 'brass', height: 27
      })
    ],
    objects: [
      palm('fan-01', -155, 0, 334, 0.14, 100),
      palm('fan-02', 268, 0, 296, -0.11, 112),
      palm('fan-03', 624, 0, 374, 0.17, 127),
      palm('fan-04', 1030, 0, 274, -0.14, 143),
      palm('fan-05', 1550, 0, 355, 0.11, 159),
      palm('fan-06', 1870, 0, 307, -0.19, 171),
      palm('fan-07', 2260, 0, 386, 0.16, 182),
      palm('fan-08', 2630, 0, 254, -0.12, 193),
      palm('fan-09', 3120, 0, 338, 0.21, 217),
      palm('fan-10', 3440, 0, 286, -0.16, 228),
      palm('fan-11', 3900, 0, 365, 0.08, 241),
      palm('fan-12', 4310, 0, 242, -0.18, 259)
    ],
    sockets: [],
    platforms: [],
    destructibles: ['plains-relay'],
    checkpoints: [
      checkpoint('title', 'plains', 420, 0, {
        cameraX: 465, cameraY: -160, coverPose: true
      }),
      checkpoint('plains-entry', 'plains', 120, 0),
      checkpoint('plains-volley', 'plains', 1740, 0, {
        velocityX: 315
      }),
      checkpoint('plains-flare', 'plains', 3370, 0, {
        velocityX: 325
      })
    ],
    route: [
      { action: 'run', x: 720, y: 0, speed: 330 },
      { action: 'jump', x: 1180, y: 0, takeoffX: 1023, hold: 0.28 },
      { action: 'run', x: 1850, y: 0, speed: 330 },
      { action: 'jump', x: 2260, y: 0, takeoffX: 2096, hold: 0.31 },
      { action: 'run', x: 3230, y: 0, speed: 330 },
      { action: 'jump', x: 3660, y: 0, takeoffX: 3500, hold: 0.34 },
      { action: 'jump', x: 4160, y: 0, takeoffX: 4002, hold: 0.3 },
      { action: 'run', x: 4620, y: 0, speed: 330 }
    ],
    cameraAnchors: [
      { x: 420, y: -158, horizon: 0.59, height: 382, mode: 'title' },
      { x: 1630, y: -165, horizon: 0.56, height: 565 },
      { x: 3730, y: -177, horizon: 0.55, height: 580 }
    ]
  },
  {
    id: ZONE_IDS.CITY,
    index: 1,
    name: 'IVORY JUNCTION',
    shortName: 'THE DOME CITY',
    palette: 'city',
    seed: 0x21b074,
    left: 4620,
    right: 8640,
    startX: 4620,
    endX: 8640,
    groundY: 0,
    bounds: { left: 4620, right: 8640, top: -1030, bottom: 410 },
    checkpoint: 'city-entry',
    dangerLevel: 2,
    scenery: {
      palmDensity: 0.24,
      domeDensity: 1.24,
      towerDensity: 1.12,
      pipeDensity: 1.18,
      transitDensity: 0.89,
      haze: 0.32,
      wind: 0.78,
      horizon: 0.58
    },
    surfaces: [
      surface('city-west-grid', 4620, 0, 1430, { height: 140 }),
      surface('city-dock-west', 6050, -32, 170, {
        kind: 'dock', material: 'ivory', height: 122,
        oneWay: true, lightStrip: true
      }),
      surface('city-service-grid', 6050, 80, 1460, {
        kind: 'service', height: 128
      }),
      surface('city-service-step', 7160, -4, 140, {
        kind: 'ledge', oneWay: true, material: 'brass', height: 24
      }),
      surface('city-dock-east', 7460, -144, 420, {
        kind: 'dock', material: 'ivory', height: 224,
        oneWay: true, lightStrip: true
      }),
      surface('city-descending', 7880, -72, 320, {
        kind: 'step', material: 'brass', height: 152, oneWay: true
      }),
      surface('city-east-grid', 8200, 0, 440, { height: 140 })
    ],
    objects: [
      palm('junction-palm-1', 4800, 0, 278, 0.12, 301),
      palm('junction-palm-2', 5920, 0, 242, -0.18, 318),
      palm('junction-palm-3', 8360, 0, 327, 0.14, 336)
    ],
    sockets: [
      socket('iris-west', 'first-iris-dome', 5110, -102),
      socket('iris-east', 'second-iris-dome', 5550, -91),
      socket('iris-ferry', 'central-iris-dome', 7020, -78),
      socket('iris-exit', 'exit-iris-dome', 8220, -105)
    ],
    platforms: ['junction-ferry', 'junction-lift', 'junction-return'],
    destructibles: ['junction-stack', 'junction-condenser'],
    checkpoints: [
      checkpoint('city-entry', 'city', 4700, 0),
      checkpoint('city-ferry', 'city', 6075, -32, {
        velocityX: 250, platformTime: 0
      }),
      checkpoint('city-collapse', 'city', 7550, -144, {
        velocityX: 275, platformTime: 4.55
      }),
      checkpoint('city-east', 'city', 8240, 0)
    ],
    route: [
      { action: 'run', x: 4880, y: 0, speed: 287 },
      { action: 'crouch', x: 4990, y: 0, duration: 0.48 },
      { action: 'run', x: 5330, y: 0, speed: 320 },
      { action: 'crouch', x: 5445, y: 0, duration: 0.42 },
      { action: 'run', x: 5960, y: 0, speed: 330 },
      { action: 'jump', x: 6100, y: -32, takeoffX: 5945, hold: 0.19 },
      {
        action: 'board', x: 6300, y: -66,
        platformId: 'junction-ferry', takeoffX: 6130
      },
      {
        action: 'ride', x: 7360, y: -168,
        platformId: 'junction-ferry', exitX: 7310
      },
      { action: 'disembark', x: 7540, y: -144, speed: 275 },
      { action: 'run', x: 7950, y: -72, speed: 315 },
      { action: 'run', x: 8380, y: 0, speed: 330 },
      { action: 'run', x: 8640, y: 0, speed: 330 }
    ],
    cameraAnchors: [
      { x: 5000, y: -176, horizon: 0.585, height: 550 },
      { x: 6350, y: -224, horizon: 0.61, height: 590 },
      { x: 6980, y: -273, horizon: 0.63, height: 605 },
      { x: 7950, y: -283, horizon: 0.605, height: 615 }
    ]
  },
  {
    id: ZONE_IDS.TOWER,
    index: 2,
    name: 'THE AMETHYST STAIR',
    shortName: 'THE STEPPED TOWER',
    palette: 'tower',
    seed: 0x35ca19,
    left: 8640,
    right: 11520,
    startX: 8640,
    endX: 11520,
    groundY: 0,
    bounds: { left: 8640, right: 11520, top: -1670, bottom: 410 },
    checkpoint: 'tower-entry',
    dangerLevel: 3,
    scenery: {
      palmDensity: 0.075,
      domeDensity: 0.65,
      towerDensity: 1.3,
      pipeDensity: 1.44,
      transitDensity: 0.52,
      haze: 0.29,
      wind: 1.43,
      horizon: 0.605
    },
    surfaces: [
      surface('stair-approach', 8640, 0, 360, { height: 176 }),
      ...towerSteps,
      surface('stair-summit', 11196, -684, 324, {
        kind: 'summit', material: 'amethyst', height: 220,
        lightStrip: true
      })
    ],
    objects: [
      palm('stair-palm', 8790, 0, 311, -0.14, 410)
    ],
    sockets: [
      socket('iris-stair-low', 'fourth-landing', 9810, -385),
      socket('iris-stair-high', 'eighth-landing', 10810, -695)
    ],
    platforms: ['stair-service'],
    destructibles: ['stair-cascade'],
    checkpoints: [
      checkpoint('tower-entry', 'tower', 8710, 0),
      checkpoint('tower-middle', 'tower', 10056, -380, {
        velocityX: 245, cameraY: -575
      }),
      checkpoint('tower-summit', 'tower', 11250, -684)
    ],
    route: [
      { action: 'run', x: 8880, y: 0, speed: 310 },
      ...stairRoute,
      { action: 'run', x: 11410, y: -684, speed: 300 },
      { action: 'run', x: 11520, y: -684, speed: 270 }
    ],
    cameraAnchors: [
      { x: 8880, y: -185, horizon: 0.59, height: 580 },
      { x: 9490, y: -390, horizon: 0.6, height: 600 },
      { x: 10090, y: -590, horizon: 0.615, height: 600 },
      { x: 10700, y: -782, horizon: 0.625, height: 610 },
      { x: 11310, y: -877, horizon: 0.61, height: 605 }
    ]
  },
  {
    id: ZONE_IDS.ARENA,
    index: 3,
    name: 'MERIDIAN OBSERVATORY',
    shortName: 'THE KILN REGENT',
    palette: 'arena',
    seed: 0x48dc27,
    left: 11520,
    right: 13120,
    startX: 11520,
    endX: 13120,
    groundY: -684,
    bounds: { left: 11520, right: 13120, top: -1750, bottom: -250 },
    checkpoint: 'observatory-entry',
    dangerLevel: 4,
    scenery: {
      palmDensity: 0,
      domeDensity: 0.75,
      towerDensity: 1.14,
      pipeDensity: 1.15,
      transitDensity: 0.23,
      haze: 0.36,
      wind: 1.72,
      horizon: 0.61
    },
    surfaces: [
      surface('observatory-floor', 11520, -684, 2240, {
        kind: 'arena', material: 'grid', height: 260
      })
    ],
    objects: [],
    sockets: [],
    platforms: [],
    destructibles: ['observatory-shell'],
    checkpoints: [
      checkpoint('observatory-entry', 'arena', 11720, -684, {
        cameraX: 11995, cameraY: -920
      }),
      checkpoint('observatory-victory', 'arena', 11765, -684, {
        coverPose: true, cameraX: 11815, cameraY: -843
      })
    ],
    route: [
      { action: 'approach', x: 11720, y: -684, speed: 224 },
      { action: 'boss', x: 11780, y: -684, minX: 11620, maxX: 11930 },
      { action: 'victory', x: 11765, y: -684, facing: 1 }
    ],
    cameraAnchors: [ARENA_LAYOUT.camera],
    arena: ARENA_LAYOUT
  }
]);

const zoneIndex = new Map(ZONES.map(zone => [zone.id, zone]));
const landmarkIndex = new Map(LANDMARKS.map(item => [item.id, item]));
const checkpointIndex = new Map();

for (const zone of ZONES) {
  for (const point of zone.checkpoints) {
    checkpointIndex.set(point.id, point);
  }
}

export function getZoneDefinition(id) {
  if (typeof id === 'number') return ZONES[id] ?? null;
  return zoneIndex.get(id) ?? null;
}

export function getZoneAt(x) {
  if (x < ZONES[1].left) return ZONES[0];
  if (x < ZONES[2].left) return ZONES[1];
  if (x < ZONES[3].left) return ZONES[2];
  return ZONES[3];
}

export function getLandmark(id) {
  return landmarkIndex.get(id) ?? null;
}

export function getCheckpoint(id) {
  return checkpointIndex.get(id) ?? null;
}

export function samplePlatformPath(pathId, time) {
  const path = typeof pathId === 'string'
    ? PLATFORM_PATHS[pathId]
    : pathId;

  if (!path || !path.keys || path.keys.length < 2) return null;

  const local = time + (path.phase ?? 0);
  const t = path.loop
    ? wrap(local, path.period)
    : clamp(local, 0, path.period);

  let index = 0;
  while (
    index < path.keys.length - 2 &&
    t >= path.keys[index + 1].t
  ) {
    index++;
  }

  const a = path.keys[index];
  const b = path.keys[index + 1];
  const duration = Math.max(1e-8, b.t - a.t);
  const u = clamp((t - a.t) / duration, 0, 1);

  let factor = u;
  let derivative = 1 / duration;

  if (a.easing === 'hold') {
    factor = 0;
    derivative = 0;
  } else if (a.easing === 'smooth') {
    factor = smootherstep(0, 1, u);
    derivative = 30 * u * u * (u - 1) * (u - 1) / duration;
  }

  const x = lerp(a.x, b.x, factor);
  const y = lerp(a.y, b.y, factor);
  const vx = (b.x - a.x) * derivative;
  const vy = (b.y - a.y) * derivative;

  return {
    id: path.id,
    x,
    y,
    vx,
    vy,
    width: path.width,
    height: path.height,
    left: x - path.width * 0.5,
    right: x + path.width * 0.5,
    top: y,
    bottom: y + path.height,
    time: t,
    progress: t / path.period,
    segment: index,
    segmentProgress: u,
    moving: Math.abs(vx) + Math.abs(vy) > 0.01,
    direction: Math.sign(vx || vy),
    nextKeyTime: b.t - t
  };
}