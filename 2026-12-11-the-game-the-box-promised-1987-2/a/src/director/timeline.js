import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  wrap,
  hash32
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  DIRECTOR,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  ZONE_IDS,
  ZONES,
  LANDMARKS,
  PLATFORM_PATHS,
  DESTRUCTIBLE_LAYOUTS,
  ARENA_LAYOUT,
  getZoneDefinition,
  getCheckpoint
} from '../data/zones.js';

import {
  DIRECTOR_ENCOUNTERS
} from '../data/waves.js';

import {
  createCommand
} from '../core/input.js';

import {
  PHYSICS_CONSTANTS
} from '../sim/physics.js';

import {
  ExpertPilot
} from './pilot.js';

export const DIRECTOR_DURATION = 60;
export const DIRECTOR_TICKS = DIRECTOR_DURATION * CLOCK.hz;

const STEP = CLOCK.dt;
const HZ = CLOCK.hz;
const MODES = GAME.modes;
const RUN_SPEED = PHYSICS_CONSTANTS.runSpeed;

const IDLE_SECONDS = DIRECTOR.idleSeconds ??
  DIRECTOR.idleTimeout ??
  3;

function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      freezeTree(child);
    }

    Object.freeze(value);
  }

  return value;
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function nowMs() {
  return typeof performance !== 'undefined'
    ? performance.now()
    : Date.now();
}

function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function records(source) {
  if (!source) return [];

  if (Array.isArray(source)) {
    return source.filter(Boolean);
  }

  if (source instanceof Map) {
    return Array.from(
      source.entries(),
      ([id, item]) => ({ id, ...item })
    );
  }

  return Object.entries(source)
    .filter(([, item]) => item && typeof item === 'object')
    .map(([id, item]) => ({ id, ...item }));
}

function makeScene(
  id,
  start,
  end,
  zoneId,
  caption,
  action,
  shot,
  options = {}
) {
  return {
    id,
    name: caption,
    caption,

    start,
    end,
    duration: end - start,

    startTick: Math.round(start * HZ),
    endTick: Math.round(end * HZ),
    durationTicks: Math.round((end - start) * HZ),

    zoneId,
    zone: zoneId,

    action,

    checkpoint: null,
    encounter: null,

    cut: true,
    load: false,

    aliases: [id, action],
    markers: [],

    shot: {
      mode: 'action',
      heroHeight: 0.335,
      anchorX: 0.32,
      anchorY: 0.805,
      horizon: 0.565,
      lookAhead: 0.115,
      zoom: 1,
      ...shot
    },

    ...options
  };
}

export const SCENES = freezeTree([
  makeScene(
    'title',
    0,
    6,
    ZONE_IDS.PLAINS,
    'CINDER MERIDIAN',
    'coverPose',
    {
      mode: 'title',
      heroHeight: 0.615,
      anchorX: 0.69,
      anchorY: 0.857,
      horizon: 0.584,
      lookAhead: 0,
      zoom: 1,
      zoomEnd: 1.035
    },
    {
      load: true,
      aliases: [
        'title',
        'cover',
        'titlePose',
        'coverPose',
        'opening'
      ],
      markers: [
        { at: 0, type: 'titleFire', side: -1, radius: 147 },
        { at: 1.57, type: 'titleFire', side: 1, radius: 103 },
        { at: 3.29, type: 'titleFire', side: -1, radius: 179 },
        { at: 5.09, type: 'titleFire', side: 1, radius: 119 }
      ]
    }
  ),

  makeScene(
    'plains',
    6,
    11,
    ZONE_IDS.PLAINS,
    'TANGERINE EXPANSE',
    'plainsRun',
    {
      heroHeight: 0.349,
      anchorX: 0.305,
      anchorY: 0.803,
      horizon: 0.552,
      lookAhead: 0.145,
      zoomEnd: 1.045
    },
    {
      load: true,
      aliases: [
        'plains',
        'plainsRun',
        'plainsStart',
        'palmRun',
        'tangerine',
        'walkers',
        'expanse'
      ],
      markers: [
        { at: 0.03, type: 'threat', enemy: 'brassback', distance: 367 },
        { at: 1.37, type: 'threat', enemy: 'brassback', distance: 473 },
        { at: 2.71, type: 'threat', enemy: 'brassback', distance: 411 },
        { at: 4.03, type: 'threat', enemy: 'brassback', distance: 451 }
      ]
    }
  ),

  makeScene(
    'lattice',
    11,
    16,
    ZONE_IDS.PLAINS,
    'FIRE ON THE LATTICE',
    'runningVolley',
    {
      heroHeight: 0.365,
      anchorX: 0.315,
      anchorY: 0.819,
      horizon: 0.574,
      lookAhead: 0.135,
      zoomEnd: 0.951
    },
    {
      aliases: [
        'lattice',
        'fireOnTheLattice',
        'plainsVolley',
        'plainsCombat',
        'runningVolley',
        'fireRun',
        'volley'
      ],
      markers: [
        { at: 0.07, type: 'threat', enemy: 'brassback', distance: 391 },
        { at: 0.53, type: 'eruption', radius: 61, delay: 0.49 },
        { at: 1.69, type: 'threat', enemy: 'brassback', distance: 447 },
        { at: 2.37, type: 'backgroundFire', radius: 107 },
        { at: 3.09, type: 'threat', enemy: 'brassback', distance: 379 },
        { at: 3.71, type: 'eruption', radius: 63, delay: 0.53 },
        { at: 4.47, type: 'threat', enemy: 'brassback', distance: 487 }
      ]
    }
  ),

  makeScene(
    'flare',
    16,
    20,
    ZONE_IDS.PLAINS,
    'CLEAR THE FLARE',
    'flareJump',
    {
      heroHeight: 0.315,
      anchorX: 0.315,
      anchorY: 0.809,
      horizon: 0.559,
      lookAhead: 0.141,
      zoomEnd: 1.053
    },
    {
      aliases: [
        'flare',
        'clearTheFlare',
        'plainsJump',
        'plainsFlare',
        'flareJump',
        'eruption',
        'jump'
      ],
      markers: [
        { at: 0.13, type: 'eruption', radius: 69, delay: 0.53 },
        { at: 0.91, type: 'threat', enemy: 'brassback', distance: 493 },
        { at: 1.69, type: 'eruption', radius: 71, delay: 0.53 },
        { at: 2.47, type: 'threat', enemy: 'brassback', distance: 437 },
        { at: 3.19, type: 'backgroundFire', radius: 131 }
      ]
    }
  ),

  makeScene(
    'junction',
    20,
    25,
    ZONE_IDS.CITY,
    'IVORY JUNCTION',
    'citySentries',
    {
      heroHeight: 0.343,
      anchorX: 0.295,
      anchorY: 0.817,
      horizon: 0.541,
      lookAhead: 0.139,
      zoomEnd: 1.039
    },
    {
      load: true,
      aliases: [
        'junction',
        'city',
        'cityStart',
        'citySentries',
        'ivoryJunction',
        'domes',
        'iris',
        'turrets'
      ],
      markers: [
        { at: 0.09, type: 'threat', enemy: 'iris', distance: 371 },
        { at: 1.79, type: 'threat', enemy: 'iris', distance: 437 },
        { at: 3.37, type: 'threat', enemy: 'iris', distance: 391 },
        { at: 4.31, type: 'backgroundFire', radius: 91 }
      ]
    }
  ),

  makeScene(
    'spires',
    25,
    30,
    ZONE_IDS.CITY,
    'BETWEEN THE SPIRES',
    'platformRide',
    {
      mode: 'platform',
      heroHeight: 0.299,
      anchorX: 0.367,
      anchorY: 0.745,
      horizon: 0.573,
      lookAhead: 0.103,
      zoomEnd: 1.067
    },
    {
      load: true,
      platform: true,
      aliases: [
        'spires',
        'betweenTheSpires',
        'platformRide',
        'cityPlatform',
        'cityLift',
        'platform',
        'lift',
        'ride'
      ],
      markers: [
        { at: 0.31, type: 'threat', enemy: 'iris', distance: 389 },
        { at: 1.81, type: 'threat', enemy: 'pendulum', distance: 429 },
        { at: 3.29, type: 'threat', enemy: 'iris', distance: 391 }
      ]
    }
  ),

  makeScene(
    'collapse',
    30,
    34,
    ZONE_IDS.CITY,
    'THE FALLING DISTRICT',
    'escapeCollapse',
    {
      heroHeight: 0.301,
      anchorX: 0.491,
      anchorY: 0.811,
      horizon: 0.547,
      lookAhead: 0.035,
      zoomEnd: 0.957
    },
    {
      load: true,
      aliases: [
        'collapse',
        'cityCollapse',
        'towerCollapse',
        'fallingDistrict',
        'escapeCollapse',
        'demolition',
        'collapseRun'
      ],
      markers: [
        { at: 0.11, type: 'collapse' },
        { at: 0.37, type: 'threat', enemy: 'brassback', distance: 413 },
        { at: 1.33, type: 'backgroundFire', radius: 119 },
        { at: 2.17, type: 'threat', enemy: 'iris', distance: 387 },
        { at: 3.17, type: 'backgroundFire', radius: 137 }
      ]
    }
  ),

  makeScene(
    'stair',
    34,
    38,
    ZONE_IDS.TOWER,
    'THE AMETHYST STAIR',
    'towerAscent',
    {
      mode: 'tower',
      heroHeight: 0.307,
      anchorX: 0.337,
      anchorY: 0.799,
      horizon: 0.611,
      lookAhead: 0.119,
      zoomEnd: 1.031
    },
    {
      load: true,
      aliases: [
        'stair',
        'tower',
        'towerStart',
        'towerAscent',
        'amethystStair',
        'climb',
        'ascent'
      ],
      markers: [
        { at: 0.09, type: 'threat', enemy: 'pendulum', distance: 381 },
        { at: 1.47, type: 'threat', enemy: 'pendulum', distance: 433 },
        { at: 2.81, type: 'threat', enemy: 'pendulum', distance: 387 }
      ]
    }
  ),

  makeScene(
    'pendulums',
    38,
    42,
    ZONE_IDS.TOWER,
    'PENDULUM ATTACK',
    'towerDrones',
    {
      mode: 'tower',
      heroHeight: 0.319,
      anchorX: 0.329,
      anchorY: 0.783,
      horizon: 0.617,
      lookAhead: 0.123,
      zoomEnd: 0.953
    },
    {
      aliases: [
        'pendulums',
        'towerDrones',
        'drones',
        'dive',
        'droneAttack',
        'towerMid',
        'pendulumAttack'
      ],
      markers: [
        { at: 0.03, type: 'threat', enemy: 'pendulum', distance: 341 },
        { at: 0.93, type: 'threat', enemy: 'pendulum', distance: 453 },
        { at: 1.97, type: 'threat', enemy: 'pendulum', distance: 391 },
        { at: 3.03, type: 'threat', enemy: 'pendulum', distance: 423 }
      ]
    }
  ),

  makeScene(
    'cascade',
    42,
    46,
    ZONE_IDS.TOWER,
    'A STAIRCASE OF FIRE',
    'towerCascade',
    {
      mode: 'tower',
      heroHeight: 0.285,
      anchorX: 0.411,
      anchorY: 0.769,
      horizon: 0.639,
      lookAhead: 0.089,
      zoomEnd: 1.057
    },
    {
      aliases: [
        'cascade',
        'towerCascade',
        'towerFire',
        'chain',
        'chainReaction',
        'towerSummit',
        'summit'
      ],
      markers: [
        { at: 0.07, type: 'cascade' },
        { at: 0.41, type: 'threat', enemy: 'pendulum', distance: 357 },
        { at: 1.69, type: 'threat', enemy: 'pendulum', distance: 411 },
        { at: 2.83, type: 'threat', enemy: 'pendulum', distance: 371 }
      ]
    }
  ),

  makeScene(
    'observatory',
    46,
    49,
    ZONE_IDS.ARENA,
    'THE MERIDIAN OBSERVATORY',
    'bossRise',
    {
      mode: 'boss',
      heroHeight: 0.259,
      anchorX: 0.217,
      anchorY: 0.851,
      horizon: 0.587,
      lookAhead: 0,
      zoom: 1.043,
      zoomEnd: 0.987
    },
    {
      load: true,
      boss: true,
      aliases: [
        'observatory',
        'arena',
        'boss',
        'bossStart',
        'bossRise',
        'emergence',
        'regent'
      ],
      markers: [
        { at: 0, type: 'emergence' }
      ]
    }
  ),

  makeScene(
    'regent',
    49,
    53,
    ZONE_IDS.ARENA,
    'THE KILN REGENT',
    'bossFight',
    {
      mode: 'boss',
      heroHeight: 0.271,
      anchorX: 0.223,
      anchorY: 0.849,
      horizon: 0.601,
      lookAhead: 0,
      zoomEnd: 1.031
    },
    {
      boss: true,
      aliases: [
        'regent',
        'bossFight',
        'kilnRegent',
        'bossBattle'
      ]
    }
  ),

  makeScene(
    'heart',
    53,
    57.5,
    ZONE_IDS.ARENA,
    'AGAINST THE EVENING CURRENT',
    'bossHeart',
    {
      mode: 'boss',
      heroHeight: 0.281,
      anchorX: 0.233,
      anchorY: 0.853,
      horizon: 0.599,
      lookAhead: 0,
      zoomEnd: 1.043
    },
    {
      boss: true,
      aliases: [
        'heart',
        'bossHeart',
        'bossCore',
        'heartOpen',
        'breakdown',
        'finale'
      ]
    }
  ),

  makeScene(
    'victory',
    57.5,
    60,
    ZONE_IDS.ARENA,
    'MERIDIAN RESTORED',
    'victory',
    {
      mode: 'victory',
      heroHeight: 0.469,
      anchorX: 0.571,
      anchorY: 0.847,
      horizon: 0.601,
      lookAhead: 0,
      zoomEnd: 1.051
    },
    {
      boss: true,
      aliases: [
        'victory',
        'ending',
        'meridianRestored'
      ]
    }
  )
]);

const ENCOUNTERS = records(DIRECTOR_ENCOUNTERS);
const LANDMARK_RECORDS = records(LANDMARKS);
const DESTRUCTIBLES = records(DESTRUCTIBLE_LAYOUTS);
const PATHS = records(PLATFORM_PATHS);

function zoneDefinition(id) {
  if (Array.isArray(ZONES)) {
    return ZONES.find(zone => zone.id === id) ??
      getZoneDefinition(id);
  }

  return ZONES[id] ?? getZoneDefinition(id);
}

function zoneOf(record) {
  return record?.zoneId ??
    record?.zone?.id ??
    record?.zone;
}

function recordNames(record) {
  return [
    record.id,
    record.key,
    record.name,
    record.sceneId,
    record.scene,
    record.action,
    record.encounterId,
    record.checkpointId
  ].filter(value =>
    typeof value === 'string'
  ).map(normalize);
}

function matchingRecord(source, scene) {
  const names = [
    scene.id,
    scene.caption,
    scene.action,
    ...scene.aliases
  ].map(normalize);

  let best = null;
  let bestScore = 0;

  for (const record of source) {
    const zone = zoneOf(record);

    if (zone && zone !== scene.zoneId) continue;

    const candidateNames = recordNames(record);

    let score = 0;

    for (const candidate of candidateNames) {
      for (const name of names) {
        if (!name || !candidate) continue;

        if (candidate === name) {
          score = Math.max(score, 100 + name.length);
        } else if (
          name.length >= 5 &&
          candidate.includes(name)
        ) {
          score = Math.max(score, 30 + name.length);
        }
      }
    }

    const time = record.startSeconds ??
      record.directorTime ??
      record.sceneStart ??
      record.startTime;

    if (
      Number.isFinite(time) &&
      Math.abs(time - scene.start) < 0.001
    ) {
      score += 151;
    }

    if (score > 0 && zone === scene.zoneId) {
      score += 7;
    }

    if (score > bestScore) {
      best = record;
      bestScore = score;
    }
  }

  return best;
}

function lookupCheckpoint(id) {
  if (!id) return null;
  if (typeof id === 'object') return id;

  try {
    return getCheckpoint(id) ?? null;
  } catch {
    return null;
  }
}

function checkpointsForZone(id) {
  const zone = zoneDefinition(id);

  const entries = [
    ...records(zone?.checkpoints),
    ...records(zone?.directorCheckpoints),
    ...records(zone?.spawns)
  ];

  const seen = new Set();

  return entries.filter(item => {
    const key = item.id ?? `${item.x}:${item.y}`;

    if (seen.has(key)) return false;

    seen.add(key);

    return Number.isFinite(
      item.x ?? item.heroX ?? item.spawn?.x
    );
  }).sort((a, b) =>
    (a.x ?? a.heroX ?? a.spawn?.x) -
    (b.x ?? b.heroX ?? b.spawn?.x)
  );
}

function findCheckpoint(scene, encounter) {
  const explicit = scene.checkpoint ??
    encounter?.checkpointId ??
    encounter?.checkpoint;

  if (explicit) {
    const checkpoint = lookupCheckpoint(explicit);

    if (checkpoint) return checkpoint;
  }

  const checkpoints = checkpointsForZone(scene.zoneId);

  const matched = matchingRecord(checkpoints, scene);

  if (matched) return matched;

  const candidates = [
    scene.id,
    `${scene.zoneId}:${scene.id}`,
    `${scene.zoneId}-${scene.id}`,
    ...scene.aliases
  ];

  for (const id of candidates) {
    const record = lookupCheckpoint(id);

    if (
      record &&
      (!zoneOf(record) || zoneOf(record) === scene.zoneId)
    ) return record;
  }

  if (scene.id === 'title') {
    return checkpoints.find(item =>
      item.title || item.coverPose
    ) ?? null;
  }

  if (scene.id === 'spires') {
    return checkpoints.find(item =>
      item.platformId != null
    ) ?? null;
  }

  if (scene.id === 'collapse') {
    return checkpoints.find(item =>
      item.collapse || item.collapseId
    ) ?? null;
  }

  if (scene.load) {
    return checkpoints.find(item =>
      !item.title &&
      !item.coverPose &&
      !item.cinematic &&
      !item.directorOnly
    ) ?? checkpoints[0] ?? null;
  }

  return null;
}

function findPlatform(game, checkpoint, encounter) {
  const requested = checkpoint?.platformId ??
    encounter?.platformId ??
    encounter?.liftId;

  const moving = game.setpieces?.getMovingSurfaces?.() ?? [];

  const surfaces = Array.isArray(moving)
    ? moving
    : moving instanceof Map
      ? Array.from(moving.values())
      : Object.values(moving);

  const entries = surfaces.map(item =>
    item.surface ?? item
  ).filter(item =>
    item &&
    item.active !== false &&
    item.enabled !== false &&
    item.solid !== false
  );

  if (requested != null) {
    const platform = game.setpieces.getPlatform?.(requested);

    const match = platform?.surface ??
      entries.find(item =>
        item.id === requested ||
        item.platformId === requested ||
        item.pathId === requested
      );

    if (match) return match;
  }

  const cityPaths = PATHS.filter(path =>
    !zoneOf(path) || zoneOf(path) === ZONE_IDS.CITY
  );

  const heroX = game.hero.x;

  entries.sort((a, b) => {
    const ax = a.centerX ??
      (a.left ?? a.x) + (a.width ?? 0) * 0.5;

    const bx = b.centerX ??
      (b.left ?? b.x) + (b.width ?? 0) * 0.5;

    const preferredA = cityPaths.some(path =>
      path.id === a.pathId ||
      path.id === a.platformId
    );

    const preferredB = cityPaths.some(path =>
      path.id === b.pathId ||
      path.id === b.platformId
    );

    return Number(preferredB) - Number(preferredA) ||
      Math.abs(ax - heroX) - Math.abs(bx - heroX);
  });

  return entries[0] ?? null;
}

function findSetpiece(scene, game, action, encounter) {
  const explicit = action === 'collapse'
    ? encounter?.collapseId ??
      encounter?.towerId ??
      game.checkpoint?.collapseId
    : encounter?.cascadeId ??
      game.checkpoint?.cascadeId;

  if (explicit != null) return explicit;

  const entries = [
    ...DESTRUCTIBLES,
    ...LANDMARK_RECORDS
  ];

  let best = null;
  let bestScore = -Infinity;

  for (const item of entries) {
    if (zoneOf(item) && zoneOf(item) !== scene.zoneId) {
      continue;
    }

    const description = normalize([
      item.id,
      item.type,
      item.kind,
      item.action,
      item.buildingId,
      item.name
    ].join(' '));

    let score = 0;

    if (action === 'collapse') {
      if (description.includes('collapse')) score += 17;
      if (description.includes('tower')) score += 5;
      if (item.destructible) score += 3;
      if (item.collapse || item.sections) score += 7;
    } else {
      if (description.includes('cascade')) score += 19;
      if (description.includes('stair')) score += 7;
      if (description.includes('tower')) score += 3;
      if (item.cascade || item.sequence) score += 9;
    }

    if (score <= 0) continue;

    if (Number.isFinite(item.x)) {
      score -= Math.abs(
        item.x - game.hero.x
      ) / 631;
    }

    if (score > bestScore) {
      bestScore = score;

      best = item.buildingId ??
        item.towerId ??
        item.landmarkId ??
        item.id;
    }
  }

  return best;
}

export function directorTime(now, epoch = 0) {
  return wrap(
    (finite(now) - finite(epoch)) * 0.001,
    DIRECTOR_DURATION
  );
}

export function sceneAt(seconds = 0) {
  const t = wrap(finite(seconds), DIRECTOR_DURATION);

  for (const scene of SCENES) {
    if (t >= scene.start && t < scene.end) {
      return scene;
    }
  }

  return SCENES[0];
}

export function sceneAtTick(tick = 0) {
  const t = wrap(
    Math.floor(finite(tick)),
    DIRECTOR_TICKS
  );

  for (const scene of SCENES) {
    if (t >= scene.startTick && t < scene.endTick) {
      return scene;
    }
  }

  return SCENES[0];
}

export function sampleIntent(scene, localTime = 0) {
  if (typeof scene === 'string') {
    scene = SCENES.find(item => item.id === scene);
  }

  scene = scene ?? SCENES[0];

  const t = clamp(
    finite(localTime),
    0,
    scene.duration
  );

  const progress = saturate(
    t / Math.max(STEP, scene.duration)
  );

  const intent = {
    id: scene.id,
    sceneId: scene.id,
    scene: scene.id,

    zoneId: scene.zoneId,

    action: scene.action,
    behavior: scene.action,

    localTime: t,
    sceneTime: t,

    duration: scene.duration,
    progress,

    direction: 1,
    facing: 1,

    run: true,
    fire: true,
    evade: true,

    moveX: 1,

    speedScale: 1,

    jumpHold: 0.43,

    continuousFire: true
  };

  switch (scene.id) {
    case 'title':
      Object.assign(intent, {
        coverPose: true,
        disabled: true,
        moveX: 0,
        run: false,
        fire: false,
        evade: false,
        continuousFire: false
      });
      break;

    case 'plains':
      intent.targetType = 'brassback';
      intent.speedScale = lerp(
        0.87,
        1,
        smoothstep(0, 0.39, t)
      );
      break;

    case 'lattice':
      intent.targetType = 'brassback';
      intent.jumpMarkers = [
        { id: 'firstFlare', time: 0.99, windowTime: 0.18 },
        { id: 'secondFlare', time: 4.17, windowTime: 0.18 }
      ];
      break;

    case 'flare':
      intent.jumpMarkers = [
        { id: 'clearOne', time: 0.59, windowTime: 0.19 },
        { id: 'clearTwo', time: 2.15, windowTime: 0.19 }
      ];
      intent.jumpHold = 0.47;
      break;

    case 'junction':
      intent.targetType = 'iris';
      intent.crouch = (
        t >= 0.79 && t < 1.43
      ) || (
        t >= 2.91 && t < 3.63
      );

      intent.crouchDuration = 0.139;
      intent.speedScale = 0.91;
      break;

    case 'spires':
      intent.ridePlatform = true;
      intent.holdPlatform = t < 3.91;
      intent.exitPlatform = t >= 3.91;
      intent.rideDuration = 3.73;
      intent.continuousFire = false;
      intent.crouch = t >= 1.19 && t < 1.69;
      break;

    case 'collapse':
      intent.runThrough = true;
      intent.ignorePlatforms = true;
      intent.speedScale = 1;
      break;

    case 'stair':
      intent.climb = true;
      intent.climbTower = true;
      intent.targetType = 'pendulum';
      intent.continuousFire = false;
      break;

    case 'pendulums':
      intent.climb = true;
      intent.climbTower = true;
      intent.targetType = 'pendulum';
      intent.aimUp = true;
      intent.continuousFire = false;
      break;

    case 'cascade':
      intent.climb = true;
      intent.climbTower = true;
      intent.targetType = 'pendulum';
      intent.continuousFire = false;
      intent.aimUp = true;
      break;

    case 'observatory':
      intent.aimUp = true;
      intent.bossDistance = 397;
      intent.continuousFire = false;
      intent.crouch = t > 1.29;
      break;

    case 'regent':
      intent.aimUp = true;
      intent.bossDistance = 381;
      intent.crouch = (
        t > 0.13 && t < 1.47
      ) || t > 2.31;
      intent.continuousFire = false;
      break;

    case 'heart':
      intent.aimUp = true;
      intent.bossDistance = 363;
      intent.crouch = true;
      intent.continuousFire = false;
      intent.preferredTarget = 'heart';
      break;

    case 'victory':
      intent.aimUp = true;
      intent.bossDistance = 363;
      intent.continuousFire = false;
      intent.preferredTarget = 'heart';
      break;
  }

  return intent;
}

export function sampleShot(scene, localTime = 0) {
  if (typeof scene === 'string') {
    scene = SCENES.find(item => item.id === scene);
  }

  scene = scene ?? SCENES[0];

  const t = clamp(
    finite(localTime),
    0,
    scene.duration
  );

  const progress = saturate(
    t / Math.max(STEP, scene.duration)
  );

  const eased = smootherstep(0, 1, progress);

  const base = scene.shot;

  const zoom = lerp(
    base.zoom ?? 1,
    base.zoomEnd ?? base.zoom ?? 1,
    eased
  );

  const title = scene.id === 'title';
  const victory = scene.id === 'victory';

  const captionIn = smoothstep(0.03, 0.31, t);

  const captionOut = 1 - smoothstep(
    Math.max(0, scene.duration - 0.43),
    scene.duration - 0.03,
    t
  );

  const captionHold = title || victory
    ? 1
    : 1 - smoothstep(2.17, 2.93, t);

  const transitionDuration = title ? 0.57 : 0.173;

  const transition = title
    ? 0
    : 1 - smoothstep(
      0,
      transitionDuration,
      t
    );

  return {
    ...base,

    id: scene.id,
    sceneId: scene.id,
    scene,

    zoneId: scene.zoneId,
    action: scene.action,

    mode: base.mode,

    time: t,
    localTime: t,
    sceneTime: t,

    directorTime: scene.start + t,

    start: scene.start,
    end: scene.end,
    duration: scene.duration,

    progress,
    eased,

    zoom,

    heroHeight: base.heroHeight,

    horizonRatio: base.horizon,

    caption: scene.caption,

    captionOpacity: captionIn *
      captionOut *
      captionHold,

    transition: {
      active: transition > 0.001,
      opacity: transition * 0.137,
      progress: 1 - transition,
      kind: 'amberCut',
      color: '#ffb449'
    },

    title,
    victory,

    boss: Boolean(scene.boss),
    platform: Boolean(scene.platform),

    cut: t < STEP * 1.5,

    shakeScale: title ? 0.19 : 1
  };
}

export class TrailerDirector {
  constructor(game, pilot = null) {
    this.game = game;

    this.pilot = pilot ??
      new ExpertPilot(
        hash32((game?.seed ?? GAME.seed) ^ 0xd1ec70)
      );

    this._active = false;

    this.epoch = 0;

    this.tick = 0;
    this.totalTicks = 0;
    this.loop = 0;

    this.scene = SCENES[0];
    this.sceneIndex = 0;

    this.localTick = 0;
    this.localTime = 0;

    this.intent = sampleIntent(this.scene, 0);

    this.shot = sampleShot(this.scene, 0);

    this.caption = this.scene.caption;

    this.encounter = null;
    this.checkpoint = null;
    this.platformId = null;

    this._nextMarker = 0;
    this._entered = false;

    this._lastPreparedTick = -1;
    this._lastCompletedTick = -1;

    this._lastExternalTick = null;

    this._lastUpdate = null;
    this._controlTime = -Infinity;

    this._pausedAt = null;
    this._pausedMode = null;

    this._seeking = false;

    this._sceneSnapshots = new Map();

    this._fallbackCascade = null;
    this._fallbackCollapse = null;

    this._lastCommand = createCommand();

    this.stats = {
      loops: 0,
      cuts: 0,
      steps: 0,
      markers: 0,
      encounters: 0,
      takeovers: 0,
      resumes: 0,
      seeks: 0
    };

    if (game) game.director = this;
  }

  get active() {
    return this._active;
  }

  get seconds() {
    return this.tick / HZ;
  }

  get time() {
    return this.seconds;
  }

  get duration() {
    return DIRECTOR_DURATION;
  }

  get progress() {
    return this.tick / DIRECTOR_TICKS;
  }

  get sceneId() {
    return this.scene.id;
  }

  get currentScene() {
    return this.scene;
  }

  get currentTick() {
    return this.tick;
  }

  get paused() {
    return Boolean(this.game?.paused);
  }

  _newLoop(game) {
    game.directorActive = true;

    game.newGame(game.seed);

    game.director = this;
    game.directorActive = true;

    this.tick = 0;
    this.localTick = 0;
    this.localTime = 0;

    this._entered = false;

    this._nextMarker = 0;
    this._lastPreparedTick = -1;
    this._lastCompletedTick = -1;

    this._fallbackCascade = null;
    this._fallbackCollapse = null;

    this.encounter = null;
    this.checkpoint = null;
    this.platformId = null;

    this.enterScene(SCENES[0], game);

    this._prepareMarkers(game);
  }

  start(now = nowMs()) {
    if (!this.game) {
      throw new Error('TrailerDirector requires a game instance');
    }

    this._active = true;

    this.epoch = finite(now, nowMs());

    this._lastUpdate = this.epoch;
    this._controlTime = -Infinity;

    this._pausedAt = null;
    this._pausedMode = null;

    this.totalTicks = 0;
    this.loop = 0;

    this._lastExternalTick = null;

    this._sceneSnapshots.clear();

    this._newLoop(this.game);

    return this;
  }

  _activateEncounter(game, scene) {
    if (
      scene.id === 'title' ||
      scene.id === 'victory' ||
      scene.id === 'heart' ||
      scene.id === 'regent'
    ) return null;

    const found = scene.encounter
      ? ENCOUNTERS.find(item =>
        item.id === scene.encounter
      )
      : matchingRecord(ENCOUNTERS, scene);

    if (!found) return null;

    const result = game.activateEncounter(found);

    if (result) {
      this.stats.encounters++;
      return found;
    }

    return null;
  }

  _loadSceneCheckpoint(game, scene, checkpoint) {
    const title = scene.id === 'title';

    const options = {
      zoneId: scene.zoneId,

      mode: title
        ? MODES.TITLE
        : MODES.DIRECTOR,

      preserveProgress: !title,
      preserveHealth: false,

      clearEntities: true,
      clearParticles: true,
      clearEvents: true,

      resetSetpieces: true,

      coverPose: title,

      announce: false,

      spawnBoss: scene.zoneId === ZONE_IDS.ARENA,

      invulnerability: 0,

      facing: 1
    };

    if (checkpoint) {
      game.loadCheckpoint(checkpoint, options);
    } else if (
      game.zoneId !== scene.zoneId ||
      title ||
      scene.id === 'plains'
    ) {
      game.loadCheckpoint(scene.zoneId, options);
    } else {
      game.setMode(options.mode);
    }

    this.checkpoint = game.checkpoint;

    if (title) {
      game.heroController.setCoverPose(true);

      game.hero.vx = 0;
      game.hero.vy = 0;
      game.hero.facing = 1;
    }
  }

  _preparePlatform(game, checkpoint, encounter) {
    const platform = findPlatform(
      game,
      checkpoint,
      encounter
    );

    if (!platform) return;

    this.platformId = platform.platformId ??
      platform.pathId ??
      platform.id;

    if (
      game.hero.supportId === platform.id &&
      game.hero.grounded
    ) return;

    const x = platform.centerX ??
      (platform.left ?? platform.x) +
      (platform.width ?? 0) * 0.5;

    const y = platform.top ?? platform.y;

    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) return;

    const spawn = {
      id: `director:platform:${platform.id}`,
      zoneId: ZONE_IDS.CITY,
      x,
      y,

      grounded: true,

      supportId: platform.id,
      platformId: this.platformId,

      facing: 1
    };

    game.loadCheckpoint(spawn, {
      mode: MODES.DIRECTOR,
      preserveProgress: true,

      clearEntities: true,
      clearParticles: true,

      resetSetpieces: false,

      resolveGround: false,

      platformId: this.platformId,
      supportId: platform.id,

      x,
      y,

      invulnerability: 0,

      announce: false
    });

    this.checkpoint = game.checkpoint;
  }

  enterScene(scene, game = this.game) {
    if (typeof scene === 'string') {
      scene = SCENES.find(item => item.id === scene);
    }

    if (!scene || !game) {
      throw new TypeError('A valid scene and game are required');
    }

    this.game = game;
    game.director = this;

    const previous = this._entered
      ? this.scene
      : null;

    this.scene = scene;
    this.sceneIndex = SCENES.indexOf(scene);

    this.localTick = Math.max(
      0,
      this.tick - scene.startTick
    );

    this.localTime = this.localTick / HZ;

    this.caption = scene.caption;
    this._nextMarker = 0;

    this._fallbackCascade = null;
    this._fallbackCollapse = null;

    this.platformId = null;

    const found = matchingRecord(ENCOUNTERS, scene);

    const checkpoint = findCheckpoint(
      scene,
      found
    );

    const changedZone = game.zoneId !== scene.zoneId;

    const needsLoad = scene.load ||
      changedZone ||
      !previous ||
      (
        checkpoint &&
        checkpoint.directorOnly &&
        !scene.boss
      );

    if (needsLoad) {
      this._loadSceneCheckpoint(
        game,
        scene,
        checkpoint
      );
    } else if (!game.victory && !game.defeat) {
      game.setMode(MODES.DIRECTOR);
    }

    game.directorActive = true;

    if (scene.platform) {
      this._preparePlatform(
        game,
        checkpoint,
        found
      );
    }

    const explicitEncounter = Boolean(
      found &&
      (
        found.enemies ||
        found.formations ||
        found.formation ||
        found.spawns ||
        found.waves ||
        found.waveIds
      )
    );

    game.suppressAutomaticWaves =
      scene.id === 'title' ||
      scene.boss ||
      explicitEncounter;

    this.encounter = this._activateEncounter(
      game,
      scene
    );

    this.intent = this._makeIntent();

    if (
      needsLoad ||
      !previous ||
      previous.zoneId !== scene.zoneId
    ) {
      this.pilot.reset(game, this.intent);
    }

    this.shot = this._makeShot(0);

    this._entered = true;

    this.stats.cuts++;

    if (game.camera?.cutTo) {
      game.camera.cutTo(this.shot, game);
    }

    game.emit?.(
      EVENT_TYPES.DIRECTOR_CUT ?? 'directorCut',
      {
        sceneId: scene.id,

        caption: scene.caption,

        tick: this.tick,
        directorTime: this.seconds,

        zoneId: scene.zoneId,

        x: game.hero.x,
        y: game.hero.y,

        seed: hash32(
          game.seed ^ scene.startTick
        )
      }
    );

    return scene;
  }

  _makeIntent() {
    const intent = sampleIntent(
      this.scene,
      this.localTime
    );

    const authored = this.encounter?.intent ??
      this.encounter?.pilot ??
      this.checkpoint?.intent;

    if (authored && typeof authored === 'object') {
      Object.assign(intent, authored);
    }

    if (this.platformId != null) {
      intent.platformId = this.platformId;
    }

    if (
      this.scene.boss &&
      this.game?.victory
    ) {
      intent.coverPose = true;
      intent.disabled = true;
      intent.fire = false;
    }

    const route = this.encounter?.route ??
      this.encounter?.waypoints;

    if (route) intent.route = route;

    intent.localTime = this.localTime;
    intent.sceneTime = this.localTime;

    intent.directorTime = this.seconds;
    intent.directorTick = this.tick;

    return intent;
  }

  _makeShot(alpha = 0) {
    const time = clamp(
      this.localTime + saturate(alpha) * STEP,
      0,
      this.scene.duration
    );

    const shot = sampleShot(this.scene, time);

    if (
      this.scene.id === 'victory' &&
      !this.game?.victory
    ) {
      shot.mode = 'boss';

      shot.heroHeight = 0.277;
      shot.anchorX = 0.229;

      shot.victory = false;

      shot.caption = this.game?.boss?.entity?.dying
        ? 'THE LAST EMBER'
        : 'AGAINST THE EVENING CURRENT';
    }

    if (this.game?.victory) {
      shot.mode = 'victory';
      shot.victory = true;

      shot.caption = 'MERIDIAN RESTORED';

      const reveal = smoothstep(
        0,
        0.89,
        this.game.victoryTime ?? 0
      );

      shot.heroHeight = lerp(
        0.279,
        0.469,
        reveal
      );

      shot.anchorX = lerp(
        0.233,
        0.571,
        reveal
      );
    }

    return shot;
  }

  _spawnThreat(game, marker) {
    const hero = game.hero;

    const living = game.activeEnemies.filter(enemy =>
      enemy.active !== false &&
      !enemy.dead &&
      !enemy.destroyed &&
      !enemy.pendingRemoval
    );

    const nearby = living.filter(enemy => {
      const dx = enemy.x - hero.x;

      return dx > -91 &&
        dx < 591 &&
        Math.abs(enemy.y - hero.y) < 417;
    });

    const matching = nearby.filter(enemy =>
      enemy.enemyType === marker.enemy ||
      enemy.archetypeId === marker.enemy
    );

    if (
      matching.length >= 1 ||
      nearby.length >= 4
    ) return null;

    if (
      this.encounter &&
      nearby.length &&
      marker.enemy !== 'pendulum'
    ) return null;

    const bounds = game.camera?.getVisibleBounds?.(0);

    const available = bounds
      ? Math.max(
        171,
        bounds.right - hero.x - 37
      )
      : 531;

    const distance = Math.min(
      marker.distance ?? 397,
      available
    );

    const x = hero.x + distance;

    const floor = game.terrain.groundAt?.(x);

    const y = Number.isFinite(floor)
      ? floor
      : floor?.top ?? hero.y;

    const flying = marker.enemy === 'pendulum';

    const spec = {
      id: `director:${this.loop}:${this.tick}:${marker.enemy}`,

      type: marker.enemy,
      enemyType: marker.enemy,
      archetypeId: marker.enemy,

      x,
      y: flying
        ? Math.min(hero.y, y) -
          209 -
          (this.tick % 3) * 19
        : y,

      groundY: y,

      facing: -1,
      direction: -1,

      zoneId: this.scene.zoneId,

      encounterId: this.scene.id,

      seed: hash32(
        game.seed ^
        Math.imul(this.tick + 1, 0x3191)
      )
    };

    if (marker.enemy === 'iris') {
      const sockets = game.terrain.sockets ??
        game.terrain._sockets ??
        game.terrain.socketMap;

      const choices = records(sockets).filter(socket =>
        !socket.occupied &&
        socket.active !== false &&
        socket.x > hero.x + 91 &&
        socket.x < hero.x + available + 117 &&
        (
          !socket.enemyType ||
          socket.enemyType === 'iris'
        )
      );

      choices.sort((a, b) =>
        Math.abs(a.x - x) - Math.abs(b.x - x)
      );

      const socket = choices[0];

      if (socket) {
        spec.socketId = socket.id;
        spec.buildingId = socket.buildingId;

        spec.x = socket.x;
        spec.y = socket.y;

        spec.groundY = socket.y;
      }
    }

    return game.enemyDirector.spawnEnemy(
      spec,
      game
    );
  }

  _spawnEruption(game, marker) {
    const hero = game.hero;

    const radius = marker.radius ?? 67;
    const delay = marker.delay ?? 0.53;

    const speed = Math.max(
      RUN_SPEED * 0.81,
      Math.abs(hero.vx ?? 0)
    );

    const distance = speed * (
      delay + 0.329
    );

    const x = hero.x + distance;

    const duplicate = game.hazards.some(hazard =>
      hazard.active !== false &&
      !hazard.pendingRemoval &&
      Math.abs(hazard.x - x) < radius * 1.91
    );

    if (duplicate) return null;

    const floor = game.terrain.groundAt?.(x);

    const y = Number.isFinite(floor)
      ? floor
      : floor?.top ?? hero.groundY ?? hero.y;

    return game.combat.spawnHazard(game, {
      id: `director:flare:${this.tick}`,

      kind: 'eruption',
      hazardType: 'eruption',

      shape: 'hemisphere',
      anchor: 'feet',

      x,
      y,
      groundY: y,

      radius,
      maxRadius: radius,

      height: radius * 0.73,
      aspect: 0.73,

      delay,

      duration: 0.89,
      lifetime: 0.89,

      damage: 1,
      damaging: true,

      damageStart: 0.103,
      damageEnd: 0.591,

      visual: true,
      hitHero: true,
      hitEnemies: false,

      intensity: 1.13,

      layer: 'back',

      seed: hash32(
        game.seed ^ this.tick ^ 0xf1a7e
      )
    });
  }

  _burst(game, x, y, radius, options = {}) {
    const seed = hash32(
      game.seed ^
      Math.imul(this.tick + 1, 0x71917) ^
      Math.round(x)
    );

    return game.combat.detonate(
      game,
      { x, y },
      {
        radius,

        ground: true,
        groundY: y,

        aspect: 0.747,

        lifetime: 1.19,
        duration: 1.19,

        intensity: 1.09,

        damaging: false,
        damage: 0,

        color: '#ff7927',

        layer: 'back',

        seed,

        ...options
      }
    );
  }

  _executeMarker(game, marker) {
    const hero = game.hero;

    this.stats.markers++;

    switch (marker.type) {
      case 'titleFire': {
        const scale = game.camera?.scale ?? 1;

        const width = game.camera?.viewport?.width;

        const safeDistance = Number.isFinite(width)
          ? width / Math.max(0.01, scale) * 0.31
          : 197;

        const distance = Math.min(
          marker.side < 0 ? 157 : 123,
          safeDistance
        );

        this._burst(
          game,
          hero.x + marker.side * distance,
          hero.y - 11,
          marker.radius,
          {
            duration: 2.17,
            lifetime: 2.17,

            intensity: 1.17,

            aspect: 0.791,

            sparkCount: 53
          }
        );
        break;
      }

      case 'backgroundFire':
        this._burst(
          game,
          hero.x - 137,
          hero.y - 7,
          marker.radius ?? 117,
          {
            duration: 1.31,
            lifetime: 1.31
          }
        );
        break;

      case 'threat':
        this._spawnThreat(game, marker);
        break;

      case 'eruption':
        this._spawnEruption(game, marker);
        break;

      case 'collapse': {
        const id = findSetpiece(
          this.scene,
          game,
          'collapse',
          this.encounter
        );

        let result = null;

        if (id != null) {
          result = game.triggerSetpiece(id, {
            action: 'collapseTower',
            targetId: id
          });
        }

        if (id == null || result === false || result === null) {
          this._fallbackCollapse = {
            start: this.tick,
            x: hero.x - 109,
            y: hero.y,
            index: 0
          };
        }

        break;
      }

      case 'cascade': {
        const id = findSetpiece(
          this.scene,
          game,
          'cascade',
          this.encounter
        );

        let result = null;

        if (id != null) {
          result = game.triggerSetpiece(id, {
            action: 'startCascade',
            targetId: id
          });
        }

        if (id == null || result === false || result === null) {
          this._fallbackCascade = {
            start: this.tick,
            index: 0
          };
        }

        break;
      }

      case 'emergence': {
        if (!game.boss.entity) {
          game.boss.spawn(game, ARENA_LAYOUT);
        }

        if (
          !game.boss.entity?.dying &&
          !game.boss.entity?.defeated &&
          game.boss.entity?.state !== 'active' &&
          game.boss.entity?.state !== 'emerging'
        ) {
          game.setpieces.openObservatory(game);
          game.boss.beginEmergence(game);
        }

        break;
      }
    }
  }

  _advanceFallbacks(game) {
    if (this._fallbackCascade) {
      const cascade = this._fallbackCascade;

      const age = (this.tick - cascade.start) / HZ;

      if (
        cascade.index < 11 &&
        age >= cascade.index * 0.313
      ) {
        const hero = game.hero;

        const x = hero.x - 103 -
          (cascade.index % 3) * 29;

        const floor = game.terrain.groundAt?.(x);

        const y = Number.isFinite(floor)
          ? floor
          : floor?.top ?? hero.y;

        this._burst(
          game,
          x,
          y,
          73 + cascade.index % 4 * 13,
          {
            duration: 1.03,
            lifetime: 1.03,
            debrisCount: 5
          }
        );

        cascade.index++;
      }

      if (cascade.index >= 11) {
        this._fallbackCascade = null;
      }
    }

    if (this._fallbackCollapse) {
      const collapse = this._fallbackCollapse;

      const age = (this.tick - collapse.start) / HZ;

      if (
        collapse.index < 7 &&
        age >= collapse.index * 0.173
      ) {
        const i = collapse.index++;

        const x = collapse.x +
          Math.sin(i * 2.71) * 53;

        const y = collapse.y -
          Math.max(0, 257 - i * 43);

        this._burst(
          game,
          x,
          y,
          71 + i * 7,
          {
            ground: i >= 5,

            aspect: 0.91,

            debrisCount: 11,

            sourceType: 'architecture',

            duration: 1.09,
            lifetime: 1.09
          }
        );

        game.emit?.(
          EVENT_TYPES.TOWER_SECTION_BREAK ??
            'towerSectionBreak',
          {
            x,
            y,

            groundY: collapse.y,

            count: 17,

            material: 'ivory',

            seed: hash32(game.seed ^ this.tick)
          }
        );
      }

      if (collapse.index >= 7) {
        this._fallbackCollapse = null;
      }
    }
  }

  _prepareMarkers(game) {
    const markers = this.scene.markers ?? [];

    while (this._nextMarker < markers.length) {
      const marker = markers[this._nextMarker];

      const markerTick = Math.round(
        marker.at * HZ
      );

      if (markerTick > this.localTick) break;

      this._nextMarker++;

      this._executeMarker(game, marker);
    }

    this._advanceFallbacks(game);
  }

  beforeStep(game = this.game, tick = null) {
    if (
      !this._active ||
      !game ||
      game.paused
    ) return null;

    if (!this._entered) {
      this.start(this._lastUpdate ?? nowMs());
    }

    if (
      Number.isFinite(tick) &&
      this._lastExternalTick !== null &&
      tick < this._lastExternalTick
    ) {
      this._lastPreparedTick = -1;
      this._lastCompletedTick = -1;
    }

    if (Number.isFinite(tick)) {
      this._lastExternalTick = tick;
    }

    if (this._lastPreparedTick === this.totalTicks) {
      return this.intent;
    }

    const next = sceneAtTick(this.tick);

    if (next !== this.scene) {
      this.enterScene(next, game);
    }

    this.localTick = this.tick - this.scene.startTick;

    this.localTime = this.localTick / HZ;

    this._prepareMarkers(game);

    this.intent = this._makeIntent();

    this.shot = this._makeShot(0);

    this._lastPreparedTick = this.totalTicks;

    return this.intent;
  }

  getCommand(game = this.game, dt = STEP) {
    if (!this._active || !game || game.paused) {
      return createCommand();
    }

    this.beforeStep(game);

    this._lastCommand = this.pilot.command(
      game,
      this.intent,
      dt
    );

    return this._lastCommand;
  }

  afterStep(game = this.game, tick = null) {
    if (
      !this._active ||
      !game ||
      game.paused
    ) return this;

    if (
      Number.isFinite(tick) &&
      this._lastCompletedTick === tick &&
      this._lastPreparedTick !== this.totalTicks
    ) return this;

    if (Number.isFinite(tick)) {
      this._lastCompletedTick = tick;
    }

    this.tick++;
    this.totalTicks++;

    this.stats.steps++;

    if (this.tick >= DIRECTOR_TICKS) {
      this.loop++;
      this.stats.loops++;

      this._newLoop(game);

      return this;
    }

    const next = sceneAtTick(this.tick);

    if (next !== this.scene) {
      this.enterScene(next, game);
    }

    this.localTick = this.tick - this.scene.startTick;
    this.localTime = this.localTick / HZ;

    this.shot = this._makeShot(0);

    this.caption = this.shot.caption;

    return this;
  }

  _snapshotBoundary(game) {
    return {
      game: game.snapshot(),

      pilot: this.pilot.snapshot(),

      tick: this.tick,
      totalTicks: this.totalTicks,

      sceneIndex: this.sceneIndex,

      localTick: this.localTick,

      nextMarker: this._nextMarker,

      encounter: this.encounter,
      checkpoint: this.checkpoint,

      platformId: this.platformId,

      fallbackCascade: this._fallbackCascade
        ? { ...this._fallbackCascade }
        : null,

      fallbackCollapse: this._fallbackCollapse
        ? { ...this._fallbackCollapse }
        : null
    };
  }

  _restoreBoundary(snapshot, game) {
    game.restore(snapshot.game);

    game.director = this;
    game.directorActive = true;

    this.pilot.restore(snapshot.pilot, game);

    this.tick = snapshot.tick;
    this.totalTicks = snapshot.totalTicks;

    this.sceneIndex = snapshot.sceneIndex;
    this.scene = SCENES[this.sceneIndex];

    this.localTick = snapshot.localTick;
    this.localTime = this.localTick / HZ;

    this._nextMarker = snapshot.nextMarker;

    this.encounter = snapshot.encounter;
    this.checkpoint = snapshot.checkpoint;

    this.platformId = snapshot.platformId;

    this._fallbackCascade = snapshot.fallbackCascade
      ? { ...snapshot.fallbackCascade }
      : null;

    this._fallbackCollapse = snapshot.fallbackCollapse
      ? { ...snapshot.fallbackCollapse }
      : null;

    this._entered = true;
    this._lastPreparedTick = -1;
    this._lastCompletedTick = -1;

    this.intent = this._makeIntent();
    this.shot = this._makeShot(0);

    this.caption = this.shot.caption;
  }

  seek(seconds, game = this.game) {
    if (!game || this._seeking) return this;

    if (game._stepping) {
      throw new Error('Director seeks require a simulation boundary');
    }

    const target = wrap(
      Math.round(finite(seconds) * HZ),
      DIRECTOR_TICKS
    );

    this._seeking = true;
    this._active = true;

    this.stats.seeks++;

    try {
      let nearest = null;

      for (const [tick, snapshot] of this._sceneSnapshots) {
        if (
          tick <= target &&
          (!nearest || tick > nearest.tick) &&
          snapshot.game.seed === game.seed
        ) {
          nearest = snapshot;
        }
      }

      const canContinue = this._entered &&
        game.directorActive &&
        !game.paused &&
        this.tick <= target &&
        (!nearest || this.tick >= nearest.tick);

      if (!canContinue) {
        if (nearest) {
          this._restoreBoundary(nearest, game);
        } else {
          this.totalTicks = 0;
          this.loop = 0;

          this._newLoop(game);
        }
      }

      while (this.tick < target) {
        if (
          this.localTick === 0 &&
          !this._sceneSnapshots.has(this.tick)
        ) {
          game.flushEvents();

          this._sceneSnapshots.set(
            this.tick,
            this._snapshotBoundary(game)
          );
        }

        this.beforeStep(game);

        const command = this.getCommand(game, STEP);

        game.step(command, STEP);

        this.afterStep(game);

        game.camera?.update?.(
          game,
          this.getShot(0),
          STEP
        );

        game.flushEvents();
      }

      this._lastPreparedTick = -1;
      this._lastCompletedTick = -1;
      this._lastExternalTick = null;

      this._prepareMarkers(game);

      this.intent = this._makeIntent();
      this.shot = this._makeShot(0);

      this.caption = this.shot.caption;

      game.camera?.cutTo?.(this.shot, game);

      this.epoch = nowMs() - this.seconds * 1000;

      this._lastUpdate = nowMs();
    } finally {
      this._seeking = false;
    }

    return this;
  }

  takeControl(game = this.game) {
    if (!game) return this;

    const wasActive = this._active;

    this._active = false;

    this._controlTime = nowMs();

    this._pausedAt = null;

    const restart = game.mode === MODES.TITLE ||
      game.victory ||
      game.defeat ||
      game.hero?.dead;

    game.directorActive = false;

    game.suppressAutomaticWaves = false;

    if (restart) {
      game.newGame(game.seed);
    }

    game.setMode(MODES.PLAY);

    game.director = this;

    game.heroController.setVictory(false);
    game.heroController.setCoverPose(false);

    this.pilot.reset(game, {});

    this._lastCommand = createCommand();

    this._lastExternalTick = null;

    this._lastPreparedTick = -1;
    this._lastCompletedTick = -1;

    if (wasActive) {
      this.stats.takeovers++;

      game.emit?.(
        EVENT_TYPES.PLAYER_CONTROL ?? 'playerControl',
        {
          x: game.hero.x,
          y: game.hero.y,

          zoneId: game.zoneId
        }
      );
    }

    if (restart) {
      game.camera?.cutTo?.(
        {
          mode: 'action',
          heroHeight: 0.335,
          anchorX: 0.327,
          anchorY: 0.805,
          horizon: 0.559
        },
        game
      );
    }

    return this;
  }

  resumeAutoplay(game = this.game, now = nowMs()) {
    if (!game) return this;

    this.game = game;

    this.stats.resumes++;

    this.start(now);

    return this;
  }

  update(game = this.game, clock = null, input = null) {
    if (!game) return this;

    this.game = game;

    const now = finite(
      clock?.now ??
      clock?.currentTimeMs ??
      clock?.lastNow,
      nowMs()
    );

    const previous = this._lastUpdate;

    this._lastUpdate = now;

    const activity = Boolean(
      input?.hasActivity?.()
    );

    const idle = input?.idleSeconds?.(now) ??
      (now - this._controlTime) * 0.001;

    if (game.paused || clock?.paused) {
      if (this._pausedAt === null) {
        this._pausedAt = now;
        this._pausedMode = game.previousMode;
      }

      return this;
    }

    if (this._pausedAt !== null) {
      this.epoch += now - this._pausedAt;

      this._pausedAt = null;
      this._controlTime = now;
    }

    if (activity && this._active) {
      this.takeControl(game);
      this._controlTime = now;

      return this;
    }

    if (!this._active) {
      if (activity) this._controlTime = now;

      const inactiveFor = Math.min(
        idle,
        (now - this._controlTime) * 0.001
      );

      if (
        !activity &&
        inactiveFor >= IDLE_SECONDS
      ) {
        this.resumeAutoplay(game, now);
      }

      return this;
    }

    if (!this._entered) {
      this.start(now);
      return this;
    }

    if (
      previous !== null &&
      now - previous >
        (CLOCK.discontinuityMs ?? 350) &&
      !this._seeking &&
      !game._stepping
    ) {
      const target = directorTime(
        now,
        this.epoch
      );

      const oldEpoch = this.epoch;

      this.seek(target, game);

      this.epoch = oldEpoch;
      this._lastUpdate = now;
    }

    return this;
  }

  getShot(alpha = 0) {
    if (!this._active) {
      return {
        id: 'interactive',
        sceneId: 'interactive',

        mode: this.game?.victory
          ? 'victory'
          : this.game?.zoneId === ZONE_IDS.ARENA
            ? 'boss'
            : this.game?.zoneId === ZONE_IDS.TOWER
              ? 'tower'
              : 'action',

        zoneId: this.game?.zoneId,

        heroHeight: 0.335,

        anchorX: 0.327,
        anchorY: 0.805,

        horizon: 0.559,
        horizonRatio: 0.559,

        lookAhead: 0.117,

        zoom: 1,

        time: this.game?.time ?? 0,

        caption: '',
        captionOpacity: 0,

        director: false,

        cut: false
      };
    }

    return {
      ...this._makeShot(alpha),

      director: true,
      active: true,
      loop: this.loop,
      tick: this.tick
    };
  }

  getCaption() {
    if (!this._active) return '';

    return this._makeShot(0).caption;
  }

  getMusicCue() {
    return {
      mode: this._active
        ? 'director'
        : this.game?.victory
          ? 'victory'
          : 'play',

      arrangement: this._active
        ? 'director'
        : this.game?.zoneId ?? ZONE_IDS.PLAINS,

      zoneId: this.game?.zoneId ?? this.scene.zoneId,

      sceneId: this.scene.id,

      tick: this.tick,
      seconds: this.seconds,
      offset: this.seconds,

      localTime: this.localTime,

      loop: this.loop,

      boss: Boolean(
        this.scene.boss &&
        !this.game?.victory
      ),

      victory: Boolean(this.game?.victory),

      active: this._active,

      paused: Boolean(this.game?.paused)
    };
  }

  getSceneTime() {
    return this.localTime;
  }
}