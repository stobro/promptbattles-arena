/**
 * Global tuning tables, physics constants, internal 224p resolution parameters,
 * 8-directional morningstar whip timings, sub-weapons, enemy/boss stat tables,
 * level zone definitions, and the 60-second Director Mode showcase timeline.
 */

export const SCREEN_HEIGHT = 224;
export const MIN_SCREEN_WIDTH = 256;
export const MAX_SCREEN_WIDTH = 560;
export const DEFAULT_ASPECT_WIDTH = 398; // ~16:9 at 224p
export const TILE_SIZE = 16;
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;

export const GRAVITY = 680;
export const TERMINAL_VELOCITY = 320;
export const WATER_GRAVITY_MULT = 0.62;

export const COLLISION_FLAGS = {
  NONE: 0,
  SOLID: 1,
  ONE_WAY: 2,
  STAIR_UP_RIGHT: 4,
  STAIR_UP_LEFT: 8,
  HAZARD_SPIKES: 16,
  WATER: 32,
  SECRET_WALL: 64
};

export const HUNTER_CONFIG = {
  name: 'Valerius Vance',
  title: 'Scourge of the Sanguine Order',
  width: 14,
  height: 34,
  crouchHeight: 22,
  spriteOffsetX: -25,
  spriteOffsetY: -10,
  maxHp: 16,
  startingHearts: 25,
  maxHearts: 99,
  walkSpeed: 88,
  stairSpeed: 54,
  crouchSlideFriction: 460,
  jumpVelocity: -242,
  jumpReleaseDamping: 0.55,
  coyoteTime: 0.085,
  jumpBufferTime: 0.1,
  whipWindupTime: 0.08,
  whipActiveTime: 0.15,
  whipRecoveryTime: 0.08,
  whipReach: 54,
  whipTipRadius: 8,
  whipChainSegments: 9,
  whipDamage: 4,
  whipTipDamage: 6,
  brandishSegmentLength: 5.5,
  brandishGravity: 420,
  brandishSpinSpeed: 14.5,
  brandishDamage: 2,
  brandishHitCooldown: 0.14,
  hurtInvulnTime: 1.05,
  hurtKnockbackX: 85,
  hurtKnockbackY: -155
};

/**
 * 8-Directional Morningstar Whip Aim Vectors & Gauntlet Offsets.
 */
export const WHIP_DIRS = {
  RIGHT: {
    key: 'RIGHT',
    dx: 1,
    dy: 0,
    angle: 0,
    handOffsetX: 11,
    handOffsetY: -12
  },
  UP_RIGHT: {
    key: 'UP_RIGHT',
    dx: Math.SQRT1_2,
    dy: -Math.SQRT1_2,
    angle: -Math.PI * 0.25,
    handOffsetX: 10,
    handOffsetY: -22
  },
  UP: {
    key: 'UP',
    dx: 0,
    dy: -1,
    angle: -Math.PI * 0.5,
    handOffsetX: 2,
    handOffsetY: -27
  },
  UP_LEFT: {
    key: 'UP_LEFT',
    dx: -Math.SQRT1_2,
    dy: -Math.SQRT1_2,
    angle: -Math.PI * 0.75,
    handOffsetX: -10,
    handOffsetY: -22
  },
  LEFT: {
    key: 'LEFT',
    dx: -1,
    dy: 0,
    angle: Math.PI,
    handOffsetX: -11,
    handOffsetY: -12
  },
  DOWN_LEFT: {
    key: 'DOWN_LEFT',
    dx: -Math.SQRT1_2,
    dy: Math.SQRT1_2,
    angle: Math.PI * 0.75,
    handOffsetX: -10,
    handOffsetY: -5
  },
  DOWN: {
    key: 'DOWN',
    dx: 0,
    dy: 1,
    angle: Math.PI * 0.5,
    handOffsetX: 1,
    handOffsetY: -3
  },
  DOWN_RIGHT: {
    key: 'DOWN_RIGHT',
    dx: Math.SQRT1_2,
    dy: Math.SQRT1_2,
    angle: Math.PI * 0.25,
    handOffsetX: 10,
    handOffsetY: -5
  }
};

export const SUBWEAPON_ORDER = [
  'DAGGER',
  'AXE',
  'HOLY_WATER',
  'CROSS',
  'HOLY_RELIC'
];

export const SUBWEAPONS = {
  DAGGER: {
    id: 'DAGGER',
    name: 'Silver Blade',
    cost: 1,
    damage: 4,
    cooldown: 0.22,
    speedX: 250,
    speedY: 0
  },
  AXE: {
    id: 'AXE',
    name: 'Executioner Axe',
    cost: 1,
    damage: 7,
    cooldown: 0.34,
    speedX: 112,
    speedY: -265,
    gravity: 610
  },
  HOLY_WATER: {
    id: 'HOLY_WATER',
    name: 'Brimstone Vial',
    cost: 1,
    damage: 3,
    cooldown: 0.38,
    speedX: 118,
    speedY: -140,
    gravity: 560,
    burnDuration: 1.45
  },
  CROSS: {
    id: 'CROSS',
    name: 'Astral Crucifix',
    cost: 2,
    damage: 5,
    cooldown: 0.42,
    speedX: 175
  },
  HOLY_RELIC: {
    id: 'HOLY_RELIC',
    name: 'Solar Seraph Tear',
    cost: 5,
    damage: 14,
    cooldown: 0.85
  }
};

export const ENEMY_STATS = {
  SKELETON: {
    width: 14,
    height: 32,
    spriteWidth: 48,
    spriteHeight: 44,
    hp: 6,
    damage: 3,
    score: 200,
    speed: 48
  },
  GARGOYLE: {
    width: 20,
    height: 26,
    spriteWidth: 52,
    spriteHeight: 48,
    hp: 8,
    damage: 4,
    score: 350,
    speed: 78
  },
  SPECTRAL_KNIGHT: {
    width: 18,
    height: 36,
    spriteWidth: 64,
    spriteHeight: 52,
    hp: 12,
    damage: 4,
    score: 500,
    speed: 44
  },
  POSSESSED_ARMOUR: {
    width: 26,
    height: 44,
    spriteWidth: 72,
    spriteHeight: 64,
    hp: 18,
    damage: 5,
    score: 800,
    speed: 28
  },
  GIANT_SPIDER: {
    width: 26,
    height: 22,
    spriteWidth: 48,
    spriteHeight: 36,
    hp: 8,
    damage: 3,
    score: 400,
    speed: 62
  }
};

export const BOSS_STATS = {
  name: 'ARCH-PRELATE MALAKOR',
  subtitle: 'The Sanguine Seraph of Morvath',
  maxHp: 64,
  phase2Threshold: 32,
  contactDamage: 4,
  scytheDamage: 5,
  pillarDamage: 5,
  orbDamage: 4,
  meteorDamage: 4,
  score: 10000
};

export const DIRECTOR_TIMELINE = {
  totalDuration: 60.0,
  idleActivationSeconds: 3.0
};