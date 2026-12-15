import { clamp, lerp, smooth, DEG } from '../core/math.js';

// All gameplay dimensions refer to the logical flight plane, never pixels.
// Stage IDs are 1-based. Entity and pickup type names are lowercase strings.

export const GAME = Object.freeze({
  title: 'NINE MORE MINUTES',
  heroName: 'Hollis Rusk',
  dogName: 'Clementine',
  instrument: 'Evening Freight',
  antagonist: 'The Meridian Trust',
  seed: 0x9e3779b9,
  directorSeed: 0x19040917,
  fixedStep: 1 / 120,
  maxSubSteps: 16,
  maxFrameDelta: 0.125,
  idleSeconds: 3,
  loopSeconds: 64,
  playerLaunchDuration: 2.7,
  crossingDuration: 1.35,
  restartDelay: 1.15,
  victoryDuration: 5.5,
  defeatDuration: 3.8,
  stageCount: 3,
  bpm: 180
});

export const FLIGHT = Object.freeze({
  speedX: 5.9,
  speedY: 5.35,
  acceleration: 17.5,
  braking: 13.8,
  reversal: 24,
  maxBank: 18 * DEG,
  maxPitch: 9 * DEG,
  bankResponse: 8.5,
  pitchResponse: 10,
  recoilResponse: 19,
  recoilImpulse: 0.034,
  hoverAmplitude: 0.041,
  hoverFrequency: 1.24,
  launchSpeed: 160,
  cruiseSpeed: 82,
  boostSpeed: 134,
  pickupMagnetRadius: 2.15,
  pickupMagnetSpeed: 9.5,
  pickupMagnetAcceleration: 7.8,
  collisionPush: 0.14,
  edgeSoftness: 0.18,
  forward: Object.freeze({ x: 1, y: 0 })
});

export const PLAYFIELD = Object.freeze({
  width: 11.2,
  height: 6.4,
  halfWidth: 5.6,
  halfHeight: 3.2,
  left: -5.6,
  right: 5.6,
  bottom: -3.2,
  top: 3.2,
  minX: -4.46,
  maxX: 3.55,
  minY: -2.38,
  maxY: 2.38,
  spawnX: 6.45,
  despawnLeft: -7.35,
  despawnRight: 8.8,
  despawnY: 4.95,
  projectileMargin: 1.65,
  cellSize: 0.95,
  baseAspect: 1.75,
  portraitThreshold: 0.92,
  minCameraHeight: 5.9,
  maxCameraHeight: 12.6,
  portraitFlightAngle: 68 * DEG,
  landscapeFlightAngle: 0,
  safeInset: 0.055,
  heroScreenHeight: 0.325,
  portraitHeroScreenHeight: 0.29,
  bossHeroMaxX: 0.8
});

export const HERO = Object.freeze({
  name: GAME.heroName,
  startX: -3.25,
  startY: -0.28,
  maxHealth: 7,
  health: 7,
  radius: 0.285,
  grazeRadius: 0.68,
  pickupRadius: 0.76,
  invulnerability: 1.35,
  spawnProtection: 1.2,
  hurtFlash: 0.18,
  hitStop: 0.055,
  collisionDamage: 1,
  shotInterval: 1 / 9,
  stringOrder: Object.freeze([4, 1, 2, 0, 4, 2, 1, 0, 3, 1, 2, 0]),
  muzzleX: 0.67,
  muzzleY: 0.075,
  assistAngle: 32 * DEG,
  assistNearAngle: 61 * DEG,
  assistRange: 12.8,
  assistNearRange: 2.75,
  assistLead: 0.85,
  targetMemory: 0.16,
  targetStickiness: 0.78,
  dog: Object.freeze({
    name: GAME.dogName,
    radius: 0.39,
    fetchSpeed: 9.8,
    returnSpeed: 12,
    windup: 0.34,
    biteTime: 0.24,
    cooldown: 8.5,
    chainRadius: 2.75,
    chainDelay: 0.115,
    maxChain: 9,
    damage: 12,
    linkDamage: 7,
    barkRadius: 1.8,
    autoFetchRange: 8.9
  })
});

// Pitch offsets describe the five physical strings, not a fixed song key.
export const NOTES = Object.freeze({
  strings: Object.freeze([
    { index: 0, name: 'first',  offset: 7,  decay: 0.32, color: 0xfff3bc },
    { index: 1, name: 'second', offset: 4,  decay: 0.36, color: 0xffcd72 },
    { index: 2, name: 'third',  offset: 0,  decay: 0.42, color: 0xffaa48 },
    { index: 3, name: 'fourth', offset: -5, decay: 0.49, color: 0xff8a37 },
    { index: 4, name: 'fifth',  offset: 12, decay: 0.26, color: 0xfffbe8 }
  ]),
  main: Object.freeze({
    speed: 19.5, radius: 0.105, damage: 1, life: 0.91,
    turnRate: 3.8, homingTime: 0.27, pierce: 0, length: 0.58
  }),
  harmony: Object.freeze({
    speed: 18.8, radius: 0.087, damage: 0.72, life: 0.92,
    turnRate: 5.7, homingTime: 0.33, spread: 10.5 * DEG,
    pierce: 0, color: 0x84f6ff
  }),
  hostile: Object.freeze({
    speed: 4.3, radius: 0.105, damage: 1, life: 3.8,
    color: 0xff465b, graze: 0.32
  }),
  mine: Object.freeze({
    speed: 1.85, radius: 0.225, damage: 1, life: 5.6,
    armTime: 0.55, triggerRadius: 1.25, blastRadius: 0.97,
    fuse: 0.32, color: 0xff742c
  }),
  cable: Object.freeze({
    radius: 0.063, damage: 1, warmup: 0.66,
    life: 4.8, color: 0xfc4ec8
  }),
  boss: Object.freeze({
    speed: 4.85, radius: 0.13, damage: 1, life: 4.1,
    color: 0xff315f
  })
});

export const ENEMY_TYPES = Object.freeze([
  'needle', 'clasp', 'ledger', 'bell', 'suture', 'crown'
]);

export const ENEMY = Object.freeze({
  needle: Object.freeze({
    name: 'Needle Surveyor',
    role: 'pass',
    health: 1, radius: 0.265, scale: 0.74, speed: 4.55,
    score: 110, charge: 2.8, dropChance: 0.065,
    entryTime: 0.42, windup: 0.27, fireInterval: 2.25,
    projectileSpeed: 4.65, shots: 1, lead: 0.32,
    weave: 0.46, frequency: 3.15, dodge: 0.32,
    color: 0x64dfff, engine: 0x5ceaff
  }),
  clasp: Object.freeze({
    name: 'Clasp Recovery Drone',
    role: 'capture',
    health: 3, radius: 0.39, scale: 0.93, speed: 2.5,
    score: 235, charge: 4.2, dropChance: 0.12,
    entryTime: 0.68, windup: 0.54, fireInterval: 2.05,
    projectileSpeed: 4.15, shots: 2, spread: 12 * DEG,
    lead: 0.48, lungeSpeed: 7.45, lungeTime: 0.68,
    captureRange: 4.4, jawReach: 0.58,
    color: 0xff8436, engine: 0xffc05c
  }),
  ledger: Object.freeze({
    name: 'Ledger Cutter',
    role: 'shield',
    health: 5, radius: 0.465, scale: 1.1, speed: 1.65,
    score: 420, charge: 6.4, dropChance: 0.24,
    entryTime: 0.92, windup: 0.48, fireInterval: 2.36,
    projectileSpeed: 3.75, shots: 3, spread: 14 * DEG,
    lead: 0.15, shieldRadius: 0.69, shieldArc: 126 * DEG,
    shieldHealth: 3, shieldOn: 1.75, shieldOff: 1.25,
    shieldTurn: 1.8, escortDistance: 1.15,
    color: 0x45c9ee, engine: 0x74edff
  }),
  bell: Object.freeze({
    name: 'Bell Carrier',
    role: 'minelayer',
    health: 4, radius: 0.44, scale: 1.05, speed: 1.84,
    score: 350, charge: 5.8, dropChance: 0.19,
    entryTime: 0.9, windup: 0.44, fireInterval: 1.28,
    projectileSpeed: 1.85, shots: 1, mineCount: 4,
    mineSpacing: 0.68, sweepHeight: 1.6, lead: 0,
    color: 0xf6bc49, engine: 0xff9637
  }),
  suture: Object.freeze({
    name: 'Suture Skiff',
    role: 'tether',
    health: 2, radius: 0.31, scale: 0.84, speed: 2.1,
    score: 275, charge: 4.6, dropChance: 0.11,
    entryTime: 0.66, windup: 0.68, fireInterval: 2.48,
    projectileSpeed: 4.1, shots: 1, lead: 0.24,
    cableRange: 4.8, cableLife: 4.65, weave: 0.38,
    frequency: 2.15, chainDamage: 4,
    color: 0xf57ac9, engine: 0xfb57ca
  }),
  crown: Object.freeze({
    name: 'Crown Auditor',
    role: 'volley',
    health: 7, radius: 0.535, scale: 1.22, speed: 1.4,
    score: 680, charge: 8, dropChance: 0.42,
    entryTime: 1.05, windup: 0.65, fireInterval: 1.78,
    projectileSpeed: 3.65, shots: 7, spread: 18 * DEG,
    lead: 0.14, rotationSpeed: 1.32, orbitRadius: 0.66,
    safeLane: 29 * DEG, volleyCount: 3,
    color: 0xff4967, engine: 0xff315b
  })
});

export const PICKUPS = Object.freeze({
  copper: Object.freeze({
    name: 'Copper Winding', label: 'HARMONY',
    color: 0x62edff, secondary: 0xf38e4b,
    weight: 0.42, duration: 8.5, maxDuration: 14,
    extraShots: 2, score: 150, radius: 0.245, life: 7
  }),
  tea: Object.freeze({
    name: 'Sweet Tea', label: 'PORCH REPAIRED',
    color: 0x8bffab, secondary: 0xffae52,
    weight: 0.28, heal: 2, fullHealthCharge: 12,
    score: 180, radius: 0.245, life: 7
  }),
  capo: Object.freeze({
    name: 'Brass Capo', label: 'DOUBLE TIME',
    color: 0xffdb57, secondary: 0xff7042,
    weight: 0.30, duration: 6.25, maxDuration: 11,
    rateMultiplier: 2, score: 200, radius: 0.245, life: 7
  })
});

export const SPECIAL = Object.freeze({
  name: 'The Long Rest',
  label: 'LONG REST',
  maxCharge: 100,
  initialCharge: 18,
  passiveCharge: 0.72,
  chargePerHit: 0.27,
  grazeCharge: 2.3,
  duration: 1.38,
  windup: 0.19,
  expandTime: 0.48,
  linger: 0.34,
  maxRadius: 15.5,
  damage: 24,
  bossDamage: 12,
  invulnerability: 1.7,
  cooldown: 2,
  slowScale: 0.24,
  slowDuration: 0.85,
  color: 0xffe8a6
});

export const BOSS = Object.freeze({
  id: 'deedholder',
  name: 'THE DEEDHOLDER',
  subtitle: 'MERIDIAN TRUST • SOLAR COLLECTIONS',
  x: 3.65,
  y: 0,
  entryX: 8.6,
  entryY: -3.2,
  radius: 3.28,
  ringCount: 6,
  coronaRadius: 1.36,
  approachDuration: 1.8,
  directorApproachDuration: 1.4,
  collapseDuration: 2.45,
  health: 156,
  directorHealth: 67,
  score: 25000,
  hitFlash: 0.088,
  phaseThresholds: Object.freeze([1, 0.68, 0.34, 0]),
  parts: Object.freeze([
    { id: 'upperSpool', kind: 'spool', x: -0.97, y: 1.59,
      radius: 0.55, health: 22, directorHealth: 9, score: 1600 },
    { id: 'lowerSpool', kind: 'spool', x: -0.97, y: -1.59,
      radius: 0.55, health: 22, directorHealth: 9, score: 1600 },
    { id: 'upperDrive', kind: 'drive', x: -0.57, y: 0.97,
      radius: 0.45, health: 16, directorHealth: 7, score: 1250 },
    { id: 'lowerDrive', kind: 'drive', x: -0.57, y: -0.97,
      radius: 0.45, health: 16, directorHealth: 7, score: 1250 },
    { id: 'iris', kind: 'iris', x: -0.45, y: 0,
      radius: 0.88, health: 30, directorHealth: 13, score: 3200 },
    { id: 'core', kind: 'core', x: 0, y: 0,
      radius: 0.72, health: 50, directorHealth: 22, score: 10000 }
  ]),
  attack: Object.freeze({
    interval: 1.26, directorInterval: 0.96,
    windup: 0.53, beamWindup: 0.87, beamDuration: 0.43,
    beamRadius: 0.18, fanCount: 9, fanSpread: 15 * DEG,
    spiralSpeed: 2.48, orbitAmplitude: 0.52,
    safeGap: 0.76
  })
});

export const SCORING = Object.freeze({
  comboWindow: 2.45,
  comboMax: 99,
  multiplierStep: 4,
  multiplierMax: 12,
  graze: 45,
  grazeWindowExtension: 0.36,
  shieldBreak: 75,
  cableCut: 135,
  dogChain: 180,
  specialClear: 35,
  stageClear: 2400,
  healthBonus: 450,
  perfectStage: 3500,
  pickupOverflow: 250,
  bossPartCombo: 3
});

export const POOLS = Object.freeze({
  enemies: 96,
  notes: 192,
  hostile: 320,
  hazards: 96,
  pickups: 32,
  parts: 72,
  tethers: 48,
  events: 2048,
  contacts: 1024,
  sparks: 12288,
  dust: 4096,
  smoke: 768,
  debris: 640,
  shockwaves: 36,
  lights: 12,
  trails: 320
});

export const QUALITY = Object.freeze({
  targetFPS: 60,
  targetFrameMS: 16.67,
  downThresholdMS: 19.4,
  upThresholdMS: 14.7,
  downDelay: 0.62,
  upDelay: 3.25,
  scaleStep: 0.075,
  minScale: 0.58,
  maxScale: 1,
  maxDPR: 1.75,
  maxPixels: 3200000,
  profiles: Object.freeze({
    low: Object.freeze({
      level: 0, dpr: 1, scale: 0.8, shadowSize: 512,
      bloomScale: 0.35, stars: 3600, particles: 0.46,
      sectors: 5, hairDetail: 0.56, textureSize: 512
    }),
    medium: Object.freeze({
      level: 1, dpr: 1.35, scale: 0.92, shadowSize: 1024,
      bloomScale: 0.45, stars: 6200, particles: 0.75,
      sectors: 7, hairDetail: 0.8, textureSize: 768
    }),
    high: Object.freeze({
      level: 2, dpr: 1.75, scale: 1, shadowSize: 2048,
      bloomScale: 0.5, stars: 9600, particles: 1,
      sectors: 9, hairDetail: 1, textureSize: 1024
    })
  })
});

export const COLORS = Object.freeze({
  ivory: 0xfff2d3,
  gold: 0xffc865,
  brass: 0xb67939,
  copper: 0xc77c53,
  nickel: 0xbfc7cd,
  lamp: 0xffa34e,
  fire: 0xff6931,
  ember: 0xff3517,
  cold: 0x78bcff,
  violet: 0x9a74ff,
  cyan: 0x59efff,
  danger: 0xff3858,
  cable: 0xff4ac8,
  healing: 0x8bffab,
  denim: 0x315b80,
  flannel: 0xa23427,
  beard: 0xe9e2d0,
  felt: 0x765039,
  walnut: 0x6c3b24,
  quilt: 0xdca268,
  night: 0x11142b
});

export function getDifficulty(stage = 1, elapsed = 0, mode = 'player') {
  const id = clamp(Math.floor(stage), 1, 3);
  const director = mode === 'director';
  const progress = smooth(0, director ? [14, 14, 8][id - 1] : 42, elapsed);
  const intensity = clamp((id - 1 + progress) / 3, 0, 1);

  return {
    stage: id,
    progress,
    intensity,
    speed: lerp(0.92, 1.19, intensity) * (director ? 1.08 : 1),
    projectileSpeed: lerp(0.9, 1.16, intensity),
    fireRate: lerp(0.84, 1.24, intensity),
    health: 1,
    aggression: lerp(0.72, 1.14, intensity),
    dropRate: lerp(1.12, 0.92, intensity),
    maxHostile: Math.round(lerp(18, 65, intensity)),
    maxEnemies: director
      ? [19, 25, 54][id - 1]
      : [13, 19, 28][id - 1],
    aimError: lerp(0.19, 0.055, intensity),
    encounterRate: director ? 1 : lerp(0.96, 1.08, intensity)
  };
}