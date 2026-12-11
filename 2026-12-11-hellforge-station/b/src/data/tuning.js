// ============================================================================
// src/data/tuning.js
// Central tuning tables for HELLFORGE STATION.
// Every gameplay number lives here so designers can iterate without touching
// systems code. Enemies, movement, combat, pickups, FX and render constants.
// ============================================================================

export const TUNING = {
  // ---------------------------------------------------------------- player --
  player: {
    radius: 0.42,             // capsule radius (m)
    height: 1.8,              // capsule full height
    eyeHeight: 1.62,          // camera height above feet
    crouchEyeDrop: 0.55,
    walkSpeed: 7.2,           // base ground speed
    sprintMult: 1.62,         // sprint multiplier
    accelGround: 62,          // ground acceleration (m/s^2)
    accelAir: 17,             // air control acceleration
    frictionGround: 9.5,      // ground friction coefficient
    frictionAir: 0.35,
    gravity: 26,              // m/s^2 (heavy, snappy)
    jumpVel: 9.4,             // first jump vertical velocity
    doubleJumpVel: 8.6,       // second jump vertical velocity
    maxJumps: 2,
    stepUp: 0.55,             // auto step height for stairs/ramps
    dashSpeed: 24,            // dash burst velocity
    dashTime: 0.17,           // dash duration in seconds
    dashCooldown: 1.1,        // seconds between dashes
    dashTrailRate: 60,        // ghost trail particles per second
    landDipTime: 0.22,         // camera dip on landing (s)
    landDipMax: 0.16,          // max dip in metres for a fatal-height fall feel
    maxHealth: 100,
    maxArmor: 100,
    armorAbsorb: 0.6,         // fraction of damage routed to armour
    rocketJumpScale: 0.62,    // fraction of splash impulse applied to player
    gloryKillRange: 2.6,      // max range to chain-saw a staggered demon
    gloryKillAngle: 0.72,     // radians of facing tolerance
    invulnAfterGlory: 0.9,    // brief mercy window during execution
    footstepStride: 2.35,     // metres between footstep sounds
    bobFreqWalk: 8.4,
    bobFreqSprint: 12.6,
    bobAmpWalk: 0.028,
    bobAmpSprint: 0.052,
  },

  // --------------------------------------------------------------- enemies --
  enemies: {
    imp: {
      health: 55,
      radius: 0.45,
      height: 1.5,
      speedGround: 5.4,
      speedClimb: 3.4,
      fireballDamage: 14,
      fireballSpeed: 17,
      throwCooldown: 2.1,
      throwWindup: 0.55,       // seconds of glow telegraph before release
      leapSpeed: 10,
      leapRange: 5.5,
      meleeDamage: 10,
      meleeRange: 1.5,
      meleeCooldown: 1.0,
      goreScale: 1.0,
      bloodColor: 'imp',
      dropChance: 0.3,
      staggerThreshold: 25,     // damage in a window to enter glory-kill state
    },
    brute: {
      health: 300,
      radius: 0.85,
      height: 2.7,
      speedGround: 3.6,
      chargeSpeed: 14.5,
      chargeWindup: 0.85,      // eyes flare + roar seconds before charge
      chargeDuration: 1.6,
      chargeDamage: 28,
      wallStunTime: 1.6,       // self-stun after hitting a wall mid-charge
      slamDamage: 22,
      slamRange: 2.6,
      slamCooldown: 1.7,
      goreScale: 1.9,
      bloodColor: 'brute',
      dropChance: 0.85,
      staggerThreshold: 60,
      armourFrontReduction: 0.45, // frontal plating soaks hitscan damage
    },
    skull: {
      health: 20,
      radius: 0.34,
      height: 0.5,
      hoverSpeed: 7.6,
      hoverHeight: 1.4,        // preferred cruise altitude above floor
      weaveAmp: 0.9,           // sinuous lateral weave amplitude
      weaveFreq: 2.6,
      diveRange: 6.0,          // begins self-detonate dive inside this range
      diveSpeed: 15,
      detonateDamage: 18,
      detonateRadius: 2.6,
      warnTime: 0.45,          // warning glow before the dive
      goreScale: 0.55,
      bloodColor: 'ember',
      dropChance: 0.15,
    },
    warden: {
      health: 2600,
      radius: 3.2,
      height: 7.5,
      riseTime: 3.2,           // seconds climbing out of the pit
      coreDamageMult: 2.4,     // chest weak point multiplier
      rocketVolley: 5,         // projectiles per volley
      volleySpread: 0.35,
      projectileDamage: 20,
      projectileSpeed: 13,
      slamDamage: 32,
      slamRadius: 9,
      slamWaveSpeed: 22,       // expanding shockwave front speed
      phase2At: 0.6,           // health fraction for phase 2
      phase3At: 0.3,           // health fraction for phase 3 (summons)
      summonCount: 4,
      goreScale: 4.0,
      bloodColor: 'warden',
    },
  },

  // --------------------------------------------------------------- pickups --
  pickups: {
    healthSmall: 25,
    healthLarge: 50,
    armorShard: 25,
    armorLarge: 60,
    ammoShells: 8,
    ammoCells: 60,
    ammoRockets: 4,
    magnetRadius: 2.2,         // pull radius
    magnetSpeed: 9,           // pull acceleration towards player
    bobAmp: 0.14,
    bobFreq: 2.4,
    spinSpeed: 2.2,
    gloryBurstCount: 5,        // health orbs sprayed from a glory kill
    gloryBurstSpeed: 6.5,
    respawnTime: 22,           // arena static pickups respawn (s)
    lifetimeDynamic: 20,       // dropped pickups despawn (s)
  },

  // -------------------------------------------------------------------- fx --
  fx: {
    // Flash numbers are deliberately restrained and short: stacked
    // explosions, close detonations and the boss death must read as brief
    // coloured flares — never a full-frame white-out. The final composite
    // additionally compresses runaway HDR peaks (post.frag knee).
    muzzleLightIntensity: 9,
    muzzleLightTime: 0.055,
    plasmaLightIntensity: 12,
    rocketLightIntensity: 18,
    explosionLightIntensity: 42,   // capped so blasts can't bleach the room
    explosionLightDecay: 5.2,      // fast exponential falloff of the flash
    explosionRadiusDefault: 3.6,
    shakeDecay: 5.5,          // 1/s exponential decay of screen shake
    shakeMax: 1.4,
    hitFlashTime: 0.14,        // the chromatic sting lives ~0.15 s max
    hitFlashStrength: 0.35,    // fraction of the capped 0.35 budget per unit
    slowmoScale: 0.22,        // timescale during slow motion
    slowmoEaseIn: 0.12,
    slowmoEaseOut: 0.9,
    emberAmbientRate: 14,      // drifting embers per second near camera
    gibGravity: 22,
    casingBounce: 0.42,        // restitution for shell casings
    decalFadeTime: 26,
    maxDecals: 96,
    // Pooled flash lights are created once at startup and stay permanently
    // in the scene (intensity 0 when idle) so the light count — and every
    // compiled shader — never changes during play. Four slots cover any
    // visible barrage without inflating the per-fragment light loop.
    maxExplosionLights: 4,
  },

  // ---------------------------------------------------------------- doors --
  doors: {
    openTime: 1.35,            // seconds for a door leaf travel
    openHeight: 4.6,           // vertical travel of the slab
    rumbleShake: 0.22,
    exitGlowIntensity: 320,    // blinding light on the breach exit door
  },

  // --------------------------------------------------------------- render --
  render: {
    fogDensityBase: 0.011,
    fogDensityFoundry: 0.013,
    fogDensityBreach: 0.011,
    bloomStrength: 0.62,
    bloomRadius: 0.55,
    bloomThreshold: 0.85,
    vignetteStrength: 0.42,
    chromaticHitMax: 0.011,   // chromatic aberration offset at full hit flash
    grainAmount: 0.028,
    envIntensityMetal: 1.15,
    envIntensityRough: 0.55,
    shadowMapSize: 2048,
    maxShadowLights: 4,
    ssaoRadius: 0.55,
    ssaoIntensity: 1.25,
  },

  // ------------------------------------------------------------- timescale --
  timescale: {
    normal: 1.0,
    slowmo: 0.22,
    slowmoEaseIn: 0.12,
    slowmoEaseOut: 0.85,
    tourBossFallSlowmo: 2.6,   // seconds of slow motion on the boss kill
  },
};

// ---------------------------------------------------------------------------
// Palette. Every coloured light, emissive surface and particle pulls from here
// so the whole base reads as one art direction: cold steel + hellfire.
// ---------------------------------------------------------------------------
export const COLORS = {
  steel: 0x8d959e,
  steelDark: 0x3c4248,
  panel: 0x1a1f24,
  panelGlow: 0x66d9ff,       // clean sci-fi strip lights
  panelGlowDim: 0x2a6c85,
  warning: 0xff9a2a,
  lavaHot: 0xffb347,
  lavaMid: 0xff5a1f,
  lavaCrust: 0x241008,
  ember: 0xffa640,
  fireCore: 0xfff3c4,
  fireball: 0xff7b24,
  plasmaBolt: 0x5cff9d,
  plasmaCore: 0xeafff3,
  rocketTrail: 0x9fb7c9,
  explosion: 0xffc873,
  muzzle: 0xffd9a0,
  bloodImp: 0x9e1a12,
  bloodBrute: 0x6e1210,
  bloodWarden: 0xd8451f,
  bone: 0xcfc3a8,
  flesh: 0x8c2f3a,
  fleshPulse: 0xff4d55,
  fogCorridor: 0x0d1216,
  fogReactor: 0x180f0a,
  fogFoundry: 0x2a1206,
  fogBreach: 0x33100a,
  exitLight: 0xfff6df,
  hudAccent: 0xff7a1f,
  hudHealth: 0xff4b3a,
  hudArmor: 0x6fd8ff,
};