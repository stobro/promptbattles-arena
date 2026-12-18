// HOME BY SIX — tuning tables.
// Everything that is a number lives here so that gameplay code stays free of magic values.
//
// World conventions (shared by every module):
//   X right, Y up, +Z towards the camera. Gameplay happens on the z = 0 plane. Units are metres.
//   Every gameplay body (hero, enemy, pickup, destructible) is described by
//     x = horizontal CENTRE, y = BOTTOM (feet), w = full width, h = full height.
//   Level solids use x = LEFT edge, y = BOTTOM edge (see src/data/levels.js).
//   Walt stands about 1.75 m tall in his half-crouch.

export const CFG = {
  FIXED_DT: 1 / 60,
  MAX_STEPS: 5,
  MAX_FRAME_DT: 0.1,
  GRAVITY: -46,

  // ------------------------------------------------------------------ player
  player: {
    // movement
    runSpeed: 9.5,
    accelGround: 85,
    decelGround: 70,
    accelAir: 48,
    turnBoost: 1.6,
    // jump: apex about 3.35 m, about 6.9 m of travel at full run
    jumpVel: 17.6,
    jumpCutVel: 7.0,          // releasing jump while rising faster than this cuts vy to it
    fallGravityScale: 1.25,
    maxFallSpeed: 34,
    coyoteTime: 0.1,
    jumpBuffer: 0.12,
    // slide (Down + Jump on solid ground)
    slideSpeed: 13,
    slideTime: 0.42,
    slideCooldown: 0.3,
    slideInput: 'down+jump',
    // ladders
    ladderSpeed: 5.6,
    ladderSnap: 0.55,         // max horizontal distance to grab a ladder
    ladderJumpOff: 9,
    ladderTopHop: 2.0,
    // one-way platforms (Down + Jump while standing on one)
    dropThroughTime: 0.24,
    // half-crouch body box
    w: 0.78,
    h: 1.72,
    slideH: 0.9,
    standHeight: 1.75,
    // health
    maxHp: 6,
    mercyTime: 1.2,
    hurtTime: 0.28,
    knockbackX: 7.5,
    knockbackY: 8.5,
    pitDamage: 1,
    respawnInvuln: 1.5,
    shieldMercy: 0.6,
    // pistol hand, relative to feet centre, facing right
    muzzleX: 0.84,
    muzzleY: 1.1,
    muzzleUpX: 0.28,
    muzzleUpY: 2.0,
    muzzleSlideY: 0.55,
    // pickups
    pickupRadius: 0.95,
    magnetRadius: 3.2,
    // idle acting
    neckRubAfter: 1.4,
    kneeClickLandSpeed: 15
  },

  // ------------------------------------------------------------------ service pistol
  weapon: {
    name: 'Service Pistol, Municipal Issue',
    fireInterval: 0.14,
    rapidInterval: 0.075,
    damage: 1,
    boltSpeed: 36,
    boltLife: 0.55,
    boltRadius: 0.17,
    spreadAngles: [-0.2, 0, 0.2],
    jitter: 0.012,
    recoil: 1,
    maxPlayerShots: 64,
    maxEnemyShots: 160,
    // eight-way aim: unit directions by [x input][y input]
    aimDiagonal: 0.7071
  },

  // ------------------------------------------------------------------ special attack
  special: {
    name: 'THE ADJUSTMENT',
    blurb: 'Lumbar support, fully discharged.',
    radius: 17,
    damage: 30,
    bossDamage: 22,
    windup: 0.32,
    invuln: 2.0,
    startCharge: 0.35,
    chargePerKill: 0.085,
    chargePerHit: 0.004,
    chargeFromCell: 0.5,
    killStagger: 0.05,
    shockSpeed: 30,
    clearsShots: true,
    hitStop: 0.09,
    // slow-motion curve, in real seconds
    slowmo: { scale: 0.18, rampIn: 0.12, hold: 0.85, rampOut: 0.55 }
  },

  // ------------------------------------------------------------------ combo and score
  combo: {
    window: 2.8,
    tiers: [
      { kills: 0, mult: 1, name: 'REGULAR' },
      { kills: 4, mult: 1.5, name: 'TIME-AND-A-HALF' },
      { kills: 10, mult: 2, name: 'DOUBLE TIME' },
      { kills: 20, mult: 3, name: 'HAZARD PAY' }
    ],
    nearMissRadius: 0.8,       // extra margin around the body box that counts as a near miss
    nearMissScore: 150,
    nearMissExtend: 0.5,
    multitaskScore: 500,       // kill scored while on the phone
    hurtBreaks: true,
    overtimeMult: 1.5
  },

  score: {
    pickup: 50,
    stageClear: 5000,
    noDamageStage: 3000,
    dinnerBonusPerMinute: 400,
    destructible: 25
  },

  // ------------------------------------------------------------------ the working day
  shift: {
    dinnerMinutes: 18 * 60,
    stageStartMinutes: [16 * 60 + 47, 17 * 60 + 12, 17 * 60 + 38, 17 * 60 + 51],
    secondsPerMinute: 2.6,     // real seconds of play per fiction minute
    callRingTime: 0.9,
    callLineTime: 1.25,
    callReplyTime: 1.1,
    callCooldown: 6
  },

  // ------------------------------------------------------------------ camera
  camera: {
    fov: 30,
    near: 0.3,
    far: 1500,
    heroHeight: 1.75,
    // viewH: world height visible at z = 0. ahead: lead in facing direction (m).
    // anchorY: where the hero's feet sit, as a fraction of screen height from the bottom.
    // yaw / pitch in degrees (yaw orbits the camera around the hero, positive pitch looks down).
    modes: {
      action:   { viewH: 5.7,  ahead: 2.3, anchorY: 0.19, yaw: 5,   pitch: 3,  lagX: 7,  lagY: 5 },
      chaseLow: { viewH: 5.3,  ahead: 2.8, anchorY: 0.15, yaw: 13,  pitch: -4, lagX: 8,  lagY: 5 },
      wide:     { viewH: 7.4,  ahead: 1.2, anchorY: 0.2,  yaw: 3,   pitch: 4,  lagX: 6,  lagY: 4 },
      boss:     { viewH: 12.5, ahead: 5.5, anchorY: 0.12, yaw: 4,   pitch: -6, lagX: 4,  lagY: 3 },
      closeUp:  { viewH: 0.8,  ahead: 0,   anchorY: 0.5,  yaw: 18,  pitch: 2,  lagX: 12, lagY: 12 },
      title:    { viewH: 3.3,  ahead: 0,   anchorY: 0.13, yaw: -14, pitch: -5, lagX: 5,  lagY: 5, heroScreenX: 0.33 },
      ending:   { viewH: 2.7,  ahead: 0,   anchorY: 0.2,  yaw: 10,  pitch: 4,  lagX: 3,  lagY: 3 },
      free:     { viewH: 5.7,  ahead: 0,   anchorY: 0.2,  yaw: 0,   pitch: 0,  lagX: 6,  lagY: 6 }
    },
    deadZoneY: 1.1,
    lookAheadLag: 3.2,
    shake: { maxOffset: 0.42, maxRoll: 0.035, decay: 1.9, freq: 31 },
    whip: { duration: 0.22, travel: 9, blur: 1 },
    zoomPunchDecay: 7,
    // portrait windows: keep at least this much world width in frame
    portrait: { minViewW: 6.2, bossMinViewW: 13.5, titleHeroScreenX: 0.5, closeUpViewH: 1.15 }
  },

  // ------------------------------------------------------------------ rendering quality
  quality: {
    start: 'high',
    order: ['low', 'medium', 'high'],
    tiers: {
      high:   { pixelRatio: 1.5,  shadowSize: 2048, shadows: true, bloomScale: 0.5,  particles: 1.0,  haze: true },
      medium: { pixelRatio: 1.0,  shadowSize: 1024, shadows: true, bloomScale: 0.5,  particles: 0.7,  haze: true },
      low:    { pixelRatio: 0.75, shadowSize: 512,  shadows: true, bloomScale: 0.35, particles: 0.45, haze: false }
    },
    dropMs: 21,
    raiseMs: 12.5,
    sampleFrames: 90,
    settleFrames: 240
  },

  // ------------------------------------------------------------------ effects
  fx: {
    maxParticles: 6000,
    maxDebris: 400,
    maxShocks: 4,
    lightPool: 6,
    explosion: [
      // by size 0..3: radius of the dome, light intensity, shake trauma, hit-stop seconds
      { radius: 0.9, light: 18,  trauma: 0.12, hitStop: 0 },
      { radius: 1.8, light: 40,  trauma: 0.28, hitStop: 0.02 },
      { radius: 3.2, light: 90,  trauma: 0.5,  hitStop: 0.04 },
      { radius: 6.0, light: 220, trauma: 0.9,  hitStop: 0.07 }
    ]
  },

  audio: { master: 0.8, music: 0.55, sfx: 0.9 },

  // ------------------------------------------------------------------ director mode
  director: {
    idleSeconds: 3,
    loopSeconds: 64,
    luck: true,               // the hero's hp never drops below 1 in director mode
    beatSnap: 3,              // only cut to a beat when the hero is further away than this
    captionFade: 0.25
  }
};

// Colours as hex numbers (sRGB).
export const PALETTE = {
  // Walt
  armorBlue: 0x2a4fd0,
  armorBlueDark: 0x16297a,
  armorBlueLight: 0x5a86f2,
  armorYellow: 0xf2b21a,
  armorYellowDark: 0xb87a0c,
  armorYellowLight: 0xffd75a,
  undersuit: 0x1c2233,
  rubber: 0x15171c,
  skin: 0xd9a17e,
  skinShade: 0xb97a5c,
  stubble: 0x5a4a44,
  hair: 0x4a4038,
  hairGrey: 0x9a948c,
  eyeIris: 0x6a7f8c,
  // the city of the painting
  domePale: 0xeee6f4,
  domeGold: 0xf5b62e,
  towerPurple: 0x8a6fd6,
  towerLilac: 0xb9a4ee,
  towerShadow: 0x4a3a8c,
  concrete: 0xbfb6c8,
  steel: 0x7d879c,
  steelDark: 0x3a4152,
  palmGreen: 0x6fd0a8,
  palmGreenDark: 0x2f9c84,
  palmTrunk: 0xc98a3a,
  water: 0x3f8fd8,
  // neon grid
  neonRed: 0xff2a3a,
  neonBlue: 0x2a7bff,
  // fire
  fireWhite: 0xfff6dc,
  fireYellow: 0xffd23a,
  fireOrange: 0xff8a1a,
  fireRed: 0xe8421a,
  soot: 0x1c1418,
  // Halcyon Reclamation livery
  halcyonWhite: 0xf2f0f7,
  halcyonPurple: 0x7a3df0,
  halcyonRed: 0xff2d55,
  halcyonEye: 0xff3355,
  paper: 0xf7f2e4,
  // shots and UI accents
  boltYellow: 0xffe066,
  boltCore: 0xfffbe0,
  specialCyan: 0x6ff0ff,
  uiYellow: 0xffc928,
  uiBlue: 0x3d6cff,
  uiRed: 0xff4d5e
};

// Depth layers (z). Negative is behind the action.
export const LAYERS = {
  fg: 4.5,
  laneFront: 1.7,
  play: 0,
  enemies: 0,
  pickups: 0,
  deco: -1.2,
  laneBack: -4.2,
  near: -9,
  mid: -22,
  far: -48,
  city1: -80,
  city2: -140,
  city3: -230,
  horizon: -420,
  boss: -3.5
};

// The six Halcyon Reclamation machines.
export const ENEMY_DEFS = {
  server: {
    name: 'PROCESS SERVER',
    blurb: 'Twin-rotor drone. You have been served.',
    hp: 2, speed: 6.2, score: 100, w: 1.15, h: 0.95, fireRate: 0.55, contactDmg: 1,
    drops: { chance: 0.1, table: { ibuprofen: 4, coffee: 2, lumbar: 2, overtime: 1 } },
    flying: true, shot: 'dart', range: 11, telegraph: 0.3,
    sineAmp: 0.9, sineFreq: 2.4, swoopDepth: 2.2, hoverAlt: 3.2, explode: 1
  },
  bailiff: {
    name: 'BAILIFF',
    blurb: 'Walks behind a riot shield stamped PAST DUE. Opens it to stamp.',
    hp: 6, speed: 2.2, score: 300, w: 1.3, h: 2.0, fireRate: 0.5, contactDmg: 1,
    drops: { chance: 0.3, table: { sandwich: 2, nozzle: 2, lumbar: 3, ibuprofen: 3 } },
    flying: false, shot: 'slug', range: 9, telegraph: 0.55,
    shieldArc: 1, openTime: 0.8, explode: 2
  },
  hopper: {
    name: 'REPO HOPPER',
    blurb: 'Spring-legged. Lobs bombs. Takes the furniture.',
    hp: 3, speed: 5.0, score: 200, w: 1.0, h: 1.3, fireRate: 0.4, contactDmg: 1,
    drops: { chance: 0.15, table: { ibuprofen: 4, coffee: 3, overtime: 1 } },
    flying: false, shot: 'bomb', range: 10, telegraph: 0.35,
    hopVel: 13, hopInterval: 1.1, explode: 1
  },
  turret: {
    name: 'LIEN TURRET',
    blurb: 'Bolted to your property. Fires in threes.',
    hp: 5, speed: 0, score: 250, w: 1.2, h: 1.1, fireRate: 0.45, contactDmg: 1,
    drops: { chance: 0.25, table: { lumbar: 3, nozzle: 2, coffee: 2 } },
    flying: false, shot: 'burst', range: 13, telegraph: 0.6,
    burst: 3, burstGap: 0.11, turnRate: 2.6, explode: 2
  },
  interest: {
    name: 'COMPOUND INTEREST',
    blurb: 'A rolling wheel. Accelerates. Splits in two when destroyed.',
    hp: 3, speed: 5.5, score: 150, w: 1.3, h: 1.3, fireRate: 0, contactDmg: 1,
    drops: { chance: 0.08, table: { overtime: 3, ibuprofen: 2 } },
    flying: false, shot: null, range: 0, telegraph: 0,
    maxSpeed: 11, accel: 4.5, splitGen: 1, splitScale: 0.65, splitHp: 1, splitVel: 6, explode: 1
  },
  appraiser: {
    name: 'APPRAISER',
    blurb: 'Hovers at range, paints the target, sends a homing valuation.',
    hp: 5, speed: 3.5, score: 400, w: 1.4, h: 1.4, fireRate: 0.3, contactDmg: 1,
    drops: { chance: 0.35, table: { lumbar: 4, sandwich: 2, drawing: 1, nozzle: 2 } },
    flying: true, shot: 'missile', range: 14, telegraph: 0.9,
    keepDist: 7.5, hoverAlt: 3.8, explode: 2
  }
};

// Shots. Walt's bolt is listed too so that projectiles are fully data driven.
export const SHOT_DEFS = {
  bolt:      { speed: 36,  r: 0.17, dmg: 1, life: 0.55, gravity: 0, homing: 0,   blast: 0,   color: 0xffe066, len: 1.5, width: 0.3 },
  dart:      { speed: 11,  r: 0.2,  dmg: 1, life: 3.0,  gravity: 0, homing: 0,   blast: 0,   color: 0xf7f2e4, len: 0.8, width: 0.3 },
  slug:      { speed: 13,  r: 0.26, dmg: 1, life: 2.5,  gravity: 0, homing: 0,   blast: 0,   color: 0xff2d55, len: 0.7, width: 0.5 },
  bomb:      { speed: 9,   r: 0.3,  dmg: 1, life: 3.5,  gravity: 1, homing: 0,   blast: 1.8, color: 0xff8a1a, len: 0.6, width: 0.6 },
  missile:   { speed: 8.5, r: 0.28, dmg: 1, life: 4.5,  gravity: 0, homing: 2.4, blast: 1.5, color: 0xff3355, len: 1.0, width: 0.4 },
  burst:     { speed: 15,  r: 0.18, dmg: 1, life: 2.2,  gravity: 0, homing: 0,   blast: 0,   color: 0xff5a7a, len: 0.9, width: 0.26 },
  pen:       { speed: 22,  r: 0.3,  dmg: 1, life: 2.0,  gravity: 0, homing: 0,   blast: 0,   color: 0x6fb0ff, len: 2.2, width: 0.4 },
  fineprint: { speed: 8,   r: 0.22, dmg: 1, life: 4.5,  gravity: 0, homing: 0.5, blast: 0,   color: 0xf7f2e4, len: 0.7, width: 0.34 }
};

// Power-ups. value means: heal amount, score multiplier, shield hits or meter charge.
export const PICKUP_DEFS = {
  coffee:    { label: 'SECOND WIND',         duration: 9,  value: 0,   color: 0xffb347, power: 'rapid',    score: 50 },
  ibuprofen: { label: 'IBUPROFEN 200 MG',    duration: 0,  value: 1,   color: 0xff6a5a, power: null,       score: 50 },
  sandwich:  { label: 'TURKEY ON RYE',       duration: 0,  value: 3,   color: 0xd9e6f2, power: null,       score: 100 },
  overtime:  { label: 'OVERTIME SLIP',       duration: 12, value: 1.5, color: 0x7dffb0, power: 'overtime', score: 250 },
  drawing:   { label: 'BEST DAD',            duration: 0,  value: 1,   color: 0xff8ad8, power: 'shield',   score: 100 },
  nozzle:    { label: 'WIDE-PATTERN NOZZLE', duration: 11, value: 0,   color: 0x6fd8ff, power: 'spread',   score: 50 },
  lumbar:    { label: 'LUMBAR CELL',         duration: 0,  value: 0.5, color: 0x6ff0ff, power: null,       score: 50 }
};

// Things in the levels that can be shot to pieces.
export const DESTRUCTIBLE_DEFS = {
  tank:      { w: 1.5, h: 2.3, hp: 3, blastRadius: 3.6, blastDmg: 8, playerDmg: 1, score: 150, chainDelay: 0.16, explode: 3 },
  crate:     { w: 1.1, h: 1.1, hp: 2, blastRadius: 0,   blastDmg: 0, playerDmg: 0, score: 25,  dropChance: 0.35, explode: 0 },
  billboard: { w: 4.0, h: 2.6, hp: 5, blastRadius: 0,   blastDmg: 0, playerDmg: 0, score: 200, lift: 2.2, explode: 1 }
};

// The Senior Vice President of Reclamation.
export const BOSS_DEF = {
  name: 'THE CLOSER',
  title: 'Senior Vice President of Reclamation',
  hp: 180,
  height: 14,
  width: 9,
  z: -3.5,
  riseTime: 3.0,
  contactDmg: 2,
  score: 25000,
  phases: [
    { id: 1, until: 0.66, name: 'INITIAL OFFER',  weak: ['stamp'],      attacks: ['stamp', 'fineprint'],                 cooldown: 1.5,  minions: null },
    { id: 2, until: 0.33, name: 'COUNTER-OFFER',  weak: ['pen', 'eye'], attacks: ['pendulum', 'penLaser', 'stamp'],      cooldown: 1.2,  minions: null },
    { id: 3, until: 0,    name: 'FINAL NOTICE',   weak: ['core'],       attacks: ['stamp', 'fineprint', 'penLaser', 'pendulum'], cooldown: 0.85, minions: { type: 'server', every: 2.6, max: 4 } }
  ],
  parts: {
    stamp: { r: 1.5, mult: 1.0, label: 'STAMP ARM' },
    pen:   { r: 0.9, mult: 1.5, label: 'FOUNTAIN PEN' },
    eye:   { r: 1.0, mult: 2.0, label: 'MONOCLE' },
    core:  { r: 1.3, mult: 2.5, label: 'THE BOOKS' },
    hull:  { r: 0,   mult: 0.15, label: 'HEAD OFFICE' }
  },
  attacks: {
    stamp:     { telegraph: 0.7, dmg: 2, width: 3.4, shockSpeed: 14, shockRange: 12, shockHeight: 0.9, recover: 0.6 },
    fineprint: { telegraph: 0.4, count: 9, spread: 1.1, interval: 0.09 },
    pendulum:  { telegraph: 0.8, dmg: 2, sweepTime: 1.2, height: 1.35, thickness: 1.5 },
    penLaser:  { telegraph: 0.9, dmg: 1, sweepTime: 1.4, shots: 10 }
  },
  death: { duration: 2.0, radius: 16, blasts: 14 }
};