// ============================================================================
// src/data/weapons.js
// Weapon definitions: fire rates, spread, projectiles, ammo pools and the
// geometry part specs used by entities/weaponview.js to build the first-person
// models. Slot order: 1 shotgun, 2 plasma rifle, 3 rocket launcher,
// 4 chainsaw (melee / glory kill tool).
//
// The part specs are authored like real firearm assemblies: barrels with
// muzzle rings and vented heat shields (torus bands + rails, not slabs),
// rounded receiver tops (cylinders), grooved pumps and grips with trigger
// guards, iron sights on rails, and small emissive LED details (ammo
// counters, charge gauges, muzzle rings). Every piece attaches to a
// neighbour — nothing floats — so the view models read as current-gen
// weapons, not box stacks.
// ============================================================================

export const WEAPONS = {
  // ----------------------------------------------------------- COMBAT SHOTGUN
  shotgun: {
    id: 'shotgun',
    slot: 1,
    displayName: 'SG-11 COMBAT SHOTGUN',
    ammoType: 'shells',
    ammoPerShot: 1,
    fireInterval: 0.82,          // seconds between blasts
    reloadTime: 1.15,
    reloadInterrupt: false,
    hitscan: true,
    pellets: 9,
    spreadRadians: 0.062,        // pellet cone half-angle
    damagePerPellet: 9,
    range: 42,
    falloffStart: 8,
    falloffMin: 0.35,            // fraction of damage at max range
    knockback: 7.5,              // impulse applied to light enemies
    gibThreshold: 45,            // overkill damage that shreds the corpse
    recoil: { kick: 0.34, pitch: 0.075, roll: 0.02, recover: 9.5 },
    shake: 0.55,
    muzzleFlashSize: 1.0,
    pumpTime: 0.45,              // pump animation after each blast
    sound: 'shotgun',
    // View-model part spec, referenced by entities/weaponview.js.
    parts: {
      // Twin barrels + under-barrel magazine tube, crowned by a muzzle ring.
      barrel:     { shape: 'cyl', r: 0.032, len: 0.80, pos: [0.10, -0.050, -0.58], rot: [Math.PI / 2, 0, 0], mat: 'gunmetal' },
      barrel2:    { shape: 'cyl', r: 0.032, len: 0.74, pos: [0.10, -0.114, -0.55], rot: [Math.PI / 2, 0, 0], mat: 'gunmetal' },
      magtube:    { shape: 'cyl', r: 0.026, len: 0.58, pos: [0.10, -0.178, -0.44], rot: [Math.PI / 2, 0, 0], mat: 'gunSteel' },
      muzzleRing: { shape: 'torus', r: 0.076, tube: 0.014, pos: [0.10, -0.082, -0.975], mat: 'gunSteel' },
      // Vented heat shield: three clamp bands around the barrels + twin
      // side rails, so the front end reads as a shroud, not a slab.
      hsBand1:    { shape: 'torus', r: 0.062, tube: 0.012, pos: [0.10, -0.082, -0.50], mat: 'gunSteel' },
      hsBand2:    { shape: 'torus', r: 0.062, tube: 0.012, pos: [0.10, -0.082, -0.64], mat: 'gunSteel' },
      hsBand3:    { shape: 'torus', r: 0.062, tube: 0.012, pos: [0.10, -0.082, -0.78], mat: 'gunSteel' },
      hsRailL:    { shape: 'box', size: [0.012, 0.016, 0.38], pos: [0.042, -0.082, -0.64], mat: 'gunSteel' },
      hsRailR:    { shape: 'box', size: [0.012, 0.016, 0.38], pos: [0.158, -0.082, -0.64], mat: 'gunSteel' },
      // Receiver: slim block with a rounded top and an ejection port.
      receiver:   { shape: 'box', size: [0.095, 0.13, 0.34], pos: [0.10, -0.075, 0.02], mat: 'gunmetal' },
      recvTop:    { shape: 'cyl', r: 0.045, len: 0.30, pos: [0.10, -0.008, -0.02], rot: [Math.PI / 2, 0, 0], mat: 'gunSteel' },
      ejection:   { shape: 'box', size: [0.018, 0.05, 0.10], pos: [0.152, -0.05, -0.02], mat: 'gunSight' },
      bolt:       { shape: 'cyl', r: 0.013, len: 0.05, pos: [0.155, -0.045, 0.10], rot: [0, 0, Math.PI / 2], mat: 'gunSight' },
      // Shell-counter LED and iron sights on the top rail.
      shellLed:   { shape: 'box', size: [0.012, 0.032, 0.055], pos: [0.155, -0.012, 0.13], mat: 'gunLed' },
      sightFront: { shape: 'box', size: [0.014, 0.032, 0.02], pos: [0.10, 0.052, -0.28], mat: 'gunSight' },
      sightRear:  { shape: 'box', size: [0.05, 0.022, 0.02], pos: [0.10, 0.048, 0.08], mat: 'gunSight' },
      // Grooved pump, pistol grip + trigger guard, stock with butt pad.
      pump:       { shape: 'box', size: [0.115, 0.075, 0.20], pos: [0.10, -0.158, -0.36], mat: 'gunwood', animate: 'pump' },
      pumpGroove1:{ shape: 'box', size: [0.121, 0.012, 0.02], pos: [0.10, -0.148, -0.31], mat: 'gunSight', animate: 'pump' },
      pumpGroove2:{ shape: 'box', size: [0.121, 0.012, 0.02], pos: [0.10, -0.148, -0.41], mat: 'gunSight', animate: 'pump' },
      grip:       { shape: 'box', size: [0.08, 0.185, 0.10], pos: [0.10, -0.235, 0.13], rot: [0.35, 0, 0], mat: 'gunpolymer' },
      guard:      { shape: 'box', size: [0.014, 0.05, 0.09], pos: [0.152, -0.19, 0.035], mat: 'gunSight' },
      stock:      { shape: 'box', size: [0.095, 0.125, 0.26], pos: [0.10, -0.06, 0.30], rot: [0.12, 0, 0], mat: 'gunwood' },
      stockPad:   { shape: 'box', size: [0.10, 0.145, 0.045], pos: [0.10, -0.075, 0.435], mat: 'gunpolymer' },
    },
  },

  // ------------------------------------------------------------ PLASMA RIFLE
  plasma: {
    id: 'plasma',
    slot: 2,
    displayName: 'PW-7 PLASMA RIFLE',
    ammoType: 'cells',
    ammoPerShot: 1,
    fireInterval: 0.115,          // 8.7 shots/s, machine-gun zip
    reloadTime: 1.35,
    reloadInterrupt: false,
    hitscan: false,
    projectile: {
      speed: 46,
      radius: 0.16,
      damage: 13,
      splash: 0,                  // pure direct damage
      knockback: 2.2,
      life: 1.6,
      lightIntensity: 10,
      lightColor: 'plasmaBolt',
      trailType: 'plasmaTrail',
      trailRate: 90,
      gibThreshold: 20,
    },
    spreadRadians: 0.012,
    recoil: { kick: 0.085, pitch: 0.024, roll: 0.008, recover: 12 },
    shake: 0.12,
    muzzleFlashSize: 0.55,
    spinUpTime: 0.18,             // coil glow ramp on trigger
    sound: 'plasma',
    parts: {
      // Barrel with a flared emitter crown and focusing prongs.
      barrel:     { shape: 'cyl', r: 0.042, len: 0.58, pos: [0.10, -0.07, -0.52], rot: [Math.PI / 2, 0, 0], mat: 'gunmetal' },
      shroud:     { shape: 'cyl', r: 0.056, len: 0.26, pos: [0.10, -0.07, -0.66], rot: [Math.PI / 2, 0, 0], mat: 'gunSteel' },
      emitter:    { shape: 'cyl', r: 0.05, len: 0.1, pos: [0.10, -0.07, -0.80], rot: [Math.PI / 2, 0, 0], mat: 'gunSteel' },
      prongL:     { shape: 'box', size: [0.014, 0.05, 0.09], pos: [0.052, -0.05, -0.84], mat: 'gunSteel' },
      prongR:     { shape: 'box', size: [0.014, 0.05, 0.09], pos: [0.148, -0.05, -0.84], mat: 'gunSteel' },
      // Three charged tesla coils along the barrel + under-slung duct.
      coil1:      { shape: 'torus', r: 0.064, tube: 0.015, pos: [0.10, -0.07, -0.44], mat: 'plasmaCoil' },
      coil2:      { shape: 'torus', r: 0.064, tube: 0.015, pos: [0.10, -0.07, -0.32], mat: 'plasmaCoil' },
      coil3:      { shape: 'torus', r: 0.064, tube: 0.015, pos: [0.10, -0.07, -0.20], mat: 'plasmaCoil' },
      coilDuct:   { shape: 'box', size: [0.05, 0.05, 0.34], pos: [0.10, -0.145, -0.32], mat: 'gunSteel' },
      // Housing with rounded spine, side cell + charge gauge LED.
      housing:    { shape: 'box', size: [0.13, 0.17, 0.40], pos: [0.10, -0.09, -0.02], mat: 'gunpolymer' },
      housingTop: { shape: 'cyl', r: 0.055, len: 0.34, pos: [0.10, -0.012, -0.05], rot: [Math.PI / 2, 0, 0], mat: 'gunSteel' },
      rail:       { shape: 'box', size: [0.03, 0.02, 0.32], pos: [0.10, 0.038, -0.10], mat: 'gunSteel' },
      sight:      { shape: 'box', size: [0.03, 0.03, 0.06], pos: [0.10, 0.06, -0.06], mat: 'gunSight' },
      cell:       { shape: 'box', size: [0.06, 0.10, 0.20], pos: [0.185, -0.06, -0.05], mat: 'plasmaCell' },
      cellMount:  { shape: 'box', size: [0.02, 0.12, 0.22], pos: [0.158, -0.06, -0.05], mat: 'gunSteel' },
      chargeLed:  { shape: 'box', size: [0.012, 0.014, 0.18], pos: [0.175, 0.0, -0.14], mat: 'gunLed' },
      grip:       { shape: 'box', size: [0.085, 0.20, 0.105], pos: [0.10, -0.25, 0.14], rot: [0.3, 0, 0], mat: 'gunpolymer' },
      guard:      { shape: 'box', size: [0.014, 0.05, 0.10], pos: [0.152, -0.2, 0.03], mat: 'gunSight' },
      stock:      { shape: 'box', size: [0.085, 0.14, 0.20], pos: [0.10, -0.08, 0.28], rot: [0.1, 0, 0], mat: 'gunpolymer' },
    },
  },

  // ---------------------------------------------------------- ROCKET LAUNCHER
  rocket: {
    id: 'rocket',
    slot: 3,
    displayName: 'RL-9 HELLBREAKER',
    ammoType: 'rockets',
    ammoPerShot: 1,
    fireInterval: 0.9,
    reloadTime: 1.7,
    reloadInterrupt: false,
    hitscan: false,
    projectile: {
      speed: 26,
      radius: 0.22,
      damage: 60,                 // direct hit (plus splash)
      splash: 34,
      splashRadius: 4.2,
      playerSplashScale: 0.62,    // self-damage / rocket-jump scale (TUNING mirror)
      knockback: 16,
      life: 4.0,
      lightIntensity: 18,
      lightColor: 'rocketTrail',
      trailType: 'smoke',
      trailRate: 46,
      gibThreshold: 40,
    },
    spreadRadians: 0.004,
    recoil: { kick: 0.42, pitch: 0.1, roll: 0.028, recover: 8 },
    shake: 0.8,
    muzzleFlashSize: 1.3,
    backBlast: 0.25,             // backwards pressure shove on the shooter
    sound: 'rocket',
    parts: {
      // Main tube with a flared muzzle bell, hot bore and a status LED ring.
      tube:      { shape: 'cyl', r: 0.085, len: 0.92, pos: [0.11, -0.07, -0.36], rot: [Math.PI / 2, 0, 0], mat: 'gunmetal' },
      muzzle:    { shape: 'cyl', r: 0.105, len: 0.1, pos: [0.11, -0.07, -0.82], rot: [Math.PI / 2, 0, 0], mat: 'gunaccent' },
      muzzleIn:  { shape: 'cyl', r: 0.07, len: 0.06, pos: [0.11, -0.07, -0.85], rot: [Math.PI / 2, 0, 0], mat: 'gunSight' },
      muzzleLed: { shape: 'torus', r: 0.098, tube: 0.008, pos: [0.11, -0.07, -0.88], mat: 'gunLed' },
      // Rear bell + vent stack with glowing slots between the fins.
      rear:      { shape: 'cyl', r: 0.098, len: 0.09, pos: [0.11, -0.07, 0.14], rot: [Math.PI / 2, 0, 0], mat: 'gunaccent' },
      rearVent:  { shape: 'cyl', r: 0.05, len: 0.05, pos: [0.11, -0.07, 0.18], rot: [Math.PI / 2, 0, 0], mat: 'gunSight' },
      ventFin1:  { shape: 'box', size: [0.016, 0.075, 0.08], pos: [0.045, -0.07, 0.12], mat: 'gunSteel' },
      ventFin2:  { shape: 'box', size: [0.016, 0.075, 0.08], pos: [0.175, -0.07, 0.12], mat: 'gunSteel' },
      ventLed:   { shape: 'box', size: [0.012, 0.02, 0.06], pos: [0.11, 0.02, 0.12], mat: 'gunLed' },
      // Clamp bands, grips, sight arm + scope, top rail.
      band1:     { shape: 'torus', r: 0.092, tube: 0.012, pos: [0.11, -0.07, -0.20], mat: 'gunSteel' },
      band2:     { shape: 'torus', r: 0.092, tube: 0.012, pos: [0.11, -0.07, -0.55], mat: 'gunSteel' },
      grip:      { shape: 'box', size: [0.085, 0.19, 0.10], pos: [0.11, -0.235, 0.03], rot: [0.3, 0, 0], mat: 'gunpolymer' },
      grip2:     { shape: 'box', size: [0.075, 0.16, 0.095], pos: [0.11, -0.215, -0.30], rot: [0.28, 0, 0], mat: 'gunpolymer' },
      sightArm:  { shape: 'box', size: [0.03, 0.11, 0.05], pos: [0.11, 0.04, -0.18], mat: 'gunSight' },
      scope:     { shape: 'cyl', r: 0.028, len: 0.12, pos: [0.11, 0.10, -0.18], rot: [Math.PI / 2, 0, 0], mat: 'gunSight' },
      rail:      { shape: 'box', size: [0.04, 0.02, 0.40], pos: [0.11, 0.02, -0.30], mat: 'gunSteel' },
    },
  },

  // ------------------------------------------------- CHAINBLADE (glory kills)
  chainsaw: {
    id: 'chainsaw',
    slot: 4,
    displayName: 'XR CHAINBLADE',
    ammoType: null,               // fuel not modelled: always available
    ammoPerShot: 0,
    fireInterval: 0.06,           // saw tick rate while held on flesh
    hitscan: true,
    melee: true,
    range: 2.6,
    damagePerTick: 6,             // sustained saw DPS
    gloryKillTime: 1.05,          // execution cinematic duration
    gloryKillDamage: 9999,
    gloryHealthDrop: 3,           // small health orbs per execution
    shake: 0.3,
    recoil: { kick: 0.05, pitch: 0.01, roll: 0.012, recover: 14 },
    sound: 'chainsaw',
    soundLoop: true,
    parts: {
      engine:    { shape: 'box', size: [0.16, 0.15, 0.20], pos: [0.11, -0.13, -0.06], mat: 'gunaccent' },
      engineTop: { shape: 'cyl', r: 0.05, len: 0.12, pos: [0.11, -0.045, -0.06], rot: [0, 0, Math.PI / 2], mat: 'gunSteel' },
      frame:     { shape: 'box', size: [0.05, 0.09, 0.26], pos: [0.11, -0.19, -0.22], mat: 'gunSteel' },
      guard:     { shape: 'box', size: [0.05, 0.12, 0.03], pos: [0.11, -0.16, -0.30], mat: 'gunSteel' },
      handle:    { shape: 'cyl', r: 0.022, len: 0.18, pos: [0.11, -0.04, 0.02], rot: [0, 0, Math.PI / 2], mat: 'gunpolymer' },
      bar:       { shape: 'box', size: [0.022, 0.09, 0.5], pos: [0.11, -0.115, -0.52], mat: 'gunmetal', animate: 'bar' },
      grip:      { shape: 'box', size: [0.09, 0.17, 0.10], pos: [0.11, -0.25, 0.08], rot: [0.3, 0, 0], mat: 'gunpolymer' },
      pull:      { shape: 'cyl', r: 0.012, len: 0.09, pos: [0.02, -0.02, -0.02], rot: [0, 0, 1], mat: 'gunaccent' },
      teeth:     { shape: 'teeth', count: 10, pos: [0.11, -0.115, -0.52], mat: 'gunaccent', animate: 'teeth' },
    },
  },
};

// Shared ammo pools carried by the player (weaponview reads, weapons.js writes).
export const AMMO_MAX = {
  shells: 60,
  cells: 300,
  rockets: 20,
};

// Starting loadout when the game boots.
export const AMMO_START = {
  shells: 24,
  cells: 120,
  rockets: 6,
};

// Slot ordering used for wheel switching.
export const WEAPON_ORDER = ['shotgun', 'plasma', 'rocket', 'chainsaw'];