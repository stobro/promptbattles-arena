// Every gameplay number in one place. Metres, seconds, metres per second.

// ---------------------------------------------------------------- Len
// Full jump: 2.49 m high, 0.64 s in the air, 4.6 m far at a run.
// Level rules that follow from it: gaps up to 3.2 m, ledges up to 2.15 m above the last one.
export const HERO = {
  height: 1.65,            // collision box in the half-crouch; the man himself is 1.8
  width: 0.62,
  slideHeight: 0.92,
  modelHeight: 1.8,
  maxHealth: 8,

  runSpeed: 7.2,
  groundAccel: 62,
  groundFriction: 54,
  airAccel: 40,
  airFriction: 12,
  stepUp: 0.36,            // stairs up to this rise are walked, not jumped

  gravity: 44,
  fallGravity: 1.2,        // multiplier once he is on the way down
  lowJumpGravity: 2.1,     // multiplier when the jump key is let go early
  jumpVelocity: 14.8,
  maxFall: 21,
  coyoteTime: 0.1,
  jumpBuffer: 0.13,
  hardLanding: 13,         // impact speed at which his knees comment on it
  landPause: 0.05,

  climbSpeed: 4.7,
  ladderReach: 0.5,
  ladderJumpX: 4.2,
  ladderJumpY: 9.5,

  slideSpeed: 10.2,
  slideTime: 0.46,
  slideCooldown: 0.28,

  muzzleHeight: 1.16,
  muzzleForward: 0.62,
  slideMuzzleHeight: 0.62,
  aimUpAngle: 52,          // degrees at aimY = 1

  invulnerableTime: 1.1,
  hurtTime: 0.28,
  knockbackX: 5.2,
  knockbackY: 5.6,
  nearMissRadius: 0.85,
  nearMissCooldown: 0.5,
  fallDamage: 1,
  fallRecoverTime: 0.7,

  clampSlow: 0.45,         // running speed with a Clamp on the boot
  clampShakes: 5,          // changes of direction or jumps that shake it off
  idleNeckRub: 1.6,        // seconds of standing still before the hand goes up
};

// ---------------------------------------------------------------- pistol
export const WEAPON = {
  damage: 1,
  rate: 7,                 // shots per second
  rateCoffee: 12.5,
  speed: 27,
  life: 0.62,
  radius: 0.13,
  spread: 0.6,             // degrees
  spreadCoffee: 2.4,
  recoil: 0.5,
  recoilCoffee: 0.34,
  homingTurn: 7.5,         // radians per second with the reading glasses on
  homingRange: 10,
  poolHero: 64,
  poolEnemy: 72,
  hitstopKill: 0.018,
  hitstopHeavy: 0.055,
};

// ---------------------------------------------------------------- THE BACK CRACK
export const SPECIAL = {
  meterMax: 100,
  gainHit: 0.9,
  gainKill: 5,
  gainHurt: 8,
  gainNearMiss: 6,
  windup: 0.62,            // hands to lower back, deep breath
  straighten: 0.16,        // the crack
  bliss: 0.95,             // the only second of the day nothing hurts
  recover: 0.4,            // and back down into the crouch
  radius: 17,
  waveSpeed: 24,
  damage: 14,
  bossDamage: 26,
  slowmoScale: 0.14,
  slowmoSeconds: 1.35,
  slowmoEaseOut: 0.45,
  shake: 1,
};

// ---------------------------------------------------------------- pickups
export const PICKUPS = {
  coffee: { label: 'Coffee', effect: 'Rapid fire', duration: 8, score: 150, color: '#ff9a3c', weight: 3 },
  sandwich: { label: 'Sandwich', effect: 'Health', heal: 3, duration: 0, score: 150, color: '#ffe08a', weight: 3 },
  heatpatch: { label: 'Heat patch', effect: 'Shield', absorbs: 3, duration: 14, score: 150, color: '#ff5f4a', weight: 2 },
  glasses: { label: 'Reading glasses', effect: 'Homing shots', duration: 8, score: 150, color: '#6fd6ff', weight: 2 },
  overtime: { label: 'Overtime slip', effect: 'Double score', duration: 10, score: 300, color: '#b98cff', weight: 1 },
  milk: { label: 'Milk', effect: 'For home', duration: 0, score: 1000, color: '#f4f8ff', weight: 0 },
};

export const PICKUP_PHYSICS = {
  radius: 0.5,
  magnetRange: 2.3,
  magnetSpeed: 13,
  bobHeight: 0.1,
  bobRate: 2.6,
  popVelocity: 6.5,
  gravity: 20,
  life: 14,
  blinkTime: 3,
};

// ---------------------------------------------------------------- repossession machines
// cost: attack tokens taken while attacking. warn: visible warning before each attack.
export const ENEMIES = {
  reminder: {
    health: 1, score: 100, radius: 0.48, height: 0.95, damage: 1, cost: 1, drop: 0.07,
    speed: 3.4, hoverAmp: 0.32, hoverRate: 2.3, keepDistance: 3.6,
    warn: 0.5, cooldown: 2.4, shotSpeed: 6.2, flying: true, size: 1,
  },
  notice: {
    health: 1, score: 150, radius: 0.4, height: 1.3, damage: 1, cost: 1, drop: 0.06,
    speed: 4.5, warn: 0.62, diveSpeed: 13.5, turn: 1.1, blastRadius: 1.25,
    flying: true, size: 1,
  },
  bailiff: {
    health: 9, score: 500, radius: 0.85, height: 2.15, damage: 2, cost: 2, drop: 0.5,
    speed: 1.35, warn: 0.7, cooldown: 1.9, stampReach: 1.9, stampTime: 0.22,
    shieldBlock: 1, shieldBreak: 7, turnTime: 0.75, stagger: 0.5, flying: false, size: 1,
  },
  clamp: {
    health: 2, score: 200, radius: 0.42, height: 0.62, damage: 1, cost: 1, drop: 0.08,
    speed: 3.1, warn: 0.42, cooldown: 1.2, leapX: 6.8, leapY: 7.6, leapRange: 3.8,
    holdTime: 3.2, holdDamageEvery: 1.4, flying: false, size: 1,
  },
  appraiser: {
    health: 4, score: 400, radius: 0.5, height: 2.5, damage: 2, cost: 2, drop: 0.35,
    speed: 0.9, warn: 1.05, lock: 0.24, cooldown: 2.1, range: 13, beamTime: 0.2,
    beamWidth: 0.16, flying: false, size: 1,
  },
  interest: {
    health: 3, score: 180, radius: 0.55, height: 1.1, damage: 1, cost: 1, drop: 0.1,
    speed: 4.1, accel: 7, warn: 0.6, doubleEvery: 3.1, maxGeneration: 3, growth: 1.1,
    firstRate: 4.9, flying: false, size: 1,
  },
};

export const ENEMY_RULES = {
  maxActive: 30,
  attackTokens: 4,
  attackTokensCrowd: 6,
  despawnBehind: 16,
  flashTime: 0.09,
  spawnGrace: 0.35,        // no attacks before a machine is properly on screen
  pool: { reminder: 18, notice: 10, bailiff: 4, clamp: 10, appraiser: 4, interest: 14 },
};

export const HAZARDS = {
  steam: { damage: 1, warn: 0.45 },
  press: { damage: 2, warn: 0.55 },
  spark: { damage: 1, warn: 0.5 },
  laser: { damage: 1, warn: 0.6 },
  water: { damage: 1, warn: 0 },      // recovery at the last safe footing
};

// ---------------------------------------------------------------- THE BALLOON PAYMENT
export const BOSS = {
  name: 'THE BALLOON PAYMENT',
  health: 160,
  height: 16,
  width: 13,
  score: 25000,
  entranceTime: 3.2,
  entranceTimeFast: 2.2,
  weakPointFactor: 1.6,
  armourFactor: 0.4,
  contactDamage: 1,
  phases: [
    { id: 'demand', from: 1, pace: 1, attacks: ['stamp', 'volley', 'claw'], inflation: 0.12 },
    { id: 'penalty', from: 0.66, pace: 1.25, attacks: ['claw', 'stamp', 'suction', 'volley'], inflation: 0.42 },
    { id: 'balloon', from: 0.33, pace: 1.5, attacks: ['stamp', 'volley', 'claw', 'stamp', 'suction'], inflation: 1 },
  ],
  attacks: {
    stamp: { warn: 0.85, active: 0.2, recover: 0.95, damage: 2, width: 3, waveSpeed: 9, waveHeight: 0.7, waveRange: 12 },
    claw: { warn: 0.75, active: 0.6, recover: 0.7, damage: 2, height: 1.25, reach: 17, sweepSpeed: 23 },
    volley: { warn: 0.6, active: 1, recover: 0.6, damage: 1, count: 6, speed: 7.5, turn: 1.5 },
    suction: { warn: 0.6, active: 1.9, recover: 0.9, damage: 1, pull: 4.6, milkPull: 1 },
  },
  gap: 0.55,               // pause between attacks at pace 1
  phaseFlinch: 0.9,
  finishTime: 4.6,         // staged destruction, real seconds
  finishSlowmo: 0.22,
};

// ---------------------------------------------------------------- pay rates
export const COMBO = [
  { hits: 0, mult: 1, label: 'Basic Rate' },
  { hits: 8, mult: 1.5, label: 'Time and a Half' },
  { hits: 20, mult: 2, label: 'Double Time' },
  { hits: 40, mult: 3, label: 'Holiday Rate' },
];

export const COMBO_WINDOW = 2.6;      // seconds between hits before he is back on basic
export const NEAR_MISS_SCORE = 250;
export const MILK_BONUS = 5000;

// ---------------------------------------------------------------- camera
// height : metres visible from top to bottom at the subject in landscape
// width  : metres that must stay visible from side to side; takes over in portrait
//          distance = max(height, width / aspect) / 2 / tan(fov / 2)
// yaw    : degrees round the subject, 0 = straight from the side, positive = from ahead (+x)
// pitch  : degrees above the subject, negative = looking up at him
// aim    : [ahead, up] offset of the framed point from his feet, ahead follows his facing
// lambda : how quickly the operator catches up
export const CAMERA = {
  shots: {
    titleHero: { fov: 34, height: 2.9, width: 2.3, yaw: 16, pitch: -3, aim: [0.75, 1.12], lambda: 3 },
    vanWide: { fov: 36, height: 3.6, width: 3.2, yaw: 18, pitch: 3, aim: [0.4, 1.15], lambda: 3 },
    faceClose: { fov: 26, height: 0.62, width: 0.46, yaw: 34, pitch: -2, aim: [0.05, 1.56], lambda: 5 },
    follow: { fov: 38, height: 5.6, width: 5.2, yaw: 5, pitch: 5, aim: [1.35, 1.75], lambda: 7 },
    lowChase: { fov: 50, height: 4.6, width: 4, yaw: -32, pitch: -4, aim: [1.5, 1.3], lambda: 8 },
    whipPan: { fov: 42, height: 5.4, width: 5, yaw: 12, pitch: 3, aim: [2.2, 1.7], lambda: 16 },
    ladder: { fov: 42, height: 5.2, width: 4.2, yaw: 20, pitch: -10, aim: [0.4, 1.5], lambda: 7 },
    crowdWide: { fov: 42, height: 6.6, width: 6.2, yaw: 3, pitch: 6, aim: [0.4, 2.1], lambda: 5 },
    specialOrbit: { fov: 40, height: 4.4, width: 3.8, yaw: -24, pitch: 2, aim: [0, 1.35], lambda: 6 },
    bossReveal: { fov: 56, height: 11.5, width: 9.5, yaw: -22, pitch: -12, aim: [6.5, 4.8], lambda: 3 },
    bossFight: { fov: 50, height: 8.2, width: 8.2, yaw: -8, pitch: -2, aim: [3.6, 3], lambda: 5 },
    finale: { fov: 52, height: 12.5, width: 10.5, yaw: -12, pitch: -5, aim: [7, 5], lambda: 3 },
    frontStep: { fov: 32, height: 2.7, width: 2.2, yaw: 12, pitch: 3, aim: [0.35, 0.95], lambda: 2 },
  },
  lookAheadMax: 1.5,
  lookAheadLambda: 2.4,
  verticalDeadZone: 0.65,
  threatWeight: 0.22,        // how far the frame leans towards enemies
  minHeroFraction: 0.2,      // never let him get smaller than this in landscape
  shakeDecay: 1.7,
  shakePosition: 0.3,
  shakeAngle: 1.7,           // degrees
  shakeFrequency: 19,
  maxPunch: 9,               // degrees of field of view
  near: 0.1,
  far: 900,
};

// ---------------------------------------------------------------- picture quality
// The pipeline starts at `high` and moves down only if frames run long.
export const QUALITY = {
  initial: 'high',
  targetFrame: 1 / 60,
  dropAfter: 1.2,            // seconds over budget before resolution drops
  raiseAfter: 5,
  minScale: 0.6,
  levels: {
    high: { pixelRatio: 1.5, shadowMap: 2048, particles: 1, bloom: 1, distortion: true, samples: 4, anisotropy: 8, farDetail: 1 },
    medium: { pixelRatio: 1.15, shadowMap: 1536, particles: 0.75, bloom: 0.85, distortion: true, samples: 2, anisotropy: 4, farDetail: 0.7 },
    low: { pixelRatio: 0.85, shadowMap: 1024, particles: 0.5, bloom: 0.7, distortion: false, samples: 0, anisotropy: 2, farDetail: 0.45 },
  },
};

// ---------------------------------------------------------------- colours of the painting
export const PALETTE = {
  armourYellow: '#f2b51d',
  armourGold: '#c98512',
  armourBlue: '#2f62d9',
  armourBlueDark: '#1a3592',
  sleeveBlue: '#4a7fe6',
  helmetBlue: '#2450c4',
  skin: '#d39b78',
  skinShade: '#a8664c',
  stubble: '#5b5150',
  hair: '#3a2f2c',
  hairGrey: '#8f8a88',

  skyDeep: '#12309c',
  skyBlue: '#2f74de',
  skyPale: '#9cc8f2',
  skyGold: '#ffc766',
  skyDusk: '#5a2a9c',
  skyRose: '#f0708c',

  cityPale: '#e6dcea',
  cityLilac: '#b99ad6',
  cityViolet: '#7d58b4',
  cityShadow: '#3b2470',
  domeMustard: '#e8a020',
  domeOrange: '#f57a1c',
  groundViolet: '#4a3080',
  palmGreen: '#6fb894',
  palmDark: '#2f6f62',
  palmBark: '#c8742f',

  fireCore: '#fff3c0',
  fireYellow: '#ffc933',
  fireOrange: '#ff7a1a',
  fireRed: '#d9381e',
  smoke: '#4b3a58',

  neonRed: '#ff2430',
  neonBlue: '#1f7dff',
  waterTeal: '#1fb8b0',
  pipeViolet: '#6a4aa8',
  lampWarm: '#ffd08a',

  machineMustard: '#d9981f',
  machineViolet: '#6b3fa6',
  chrome: '#d8dde8',
  warningRed: '#ff3b2f',
  stampRed: '#d11f2d',
  paper: '#f6f0df',

  uiInk: '#101733',
  uiPaper: '#fff6df',
  uiYellow: '#ffc62e',
  uiBlue: '#5aa2ff',
  uiRed: '#ff5544',
};