// ============================================================================
// src/data/level.js
// Level layout data for Hellforge Station. The world builders in src/world/*
// consume these descriptors; nothing here is behaviour, only geometry intent:
// room shells, door frames, props, lava splines, catwalks, light rigs,
// arena bounds and spawn portals.
//
// Layout runs along +Z: corridor (south) -> reactor -> foundry -> breach (north).
// Y is up. All units in metres.
// ============================================================================

export const LEVEL = {
  // ------------------------------------------------------------- corridor --
  corridor: {
    name: 'corridor',
    bounds: { min: [-4, 0, -66], max: [4, 5, -46] },
    floor: 'grating',
    walls: 'panelWall',
    ceiling: 'panelWall',
    // Breakaway wall on the east side that bursts during the tour beat.
    burstWall: {
      center: [3.9, 1.9, -58],
      size: [0.3, 3.4, 5.6],
      debrisCount: 46,
      impSpawnBehind: [6.5, 1.0, -58],
    },
    // Flickering ceiling strip lights (x, y, z, flickerSeed).
    lightPanels: [
      [-2.4, 4.85, -63, 1], [2.4, 4.85, -59, 2], [-2.4, 4.85, -55, 3],
      [2.4, 4.85, -51, 4], [-2.4, 4.85, -47, 5],
    ],
    steamPipes: [
      { axis: 'z', x: -3.7, y: 4.1, from: -66, to: -46, r: 0.14, steamAt: [-61, -53] },
      { axis: 'z', x: 3.7, y: 3.7, from: -66, to: -46, r: 0.11, steamAt: [-57, -49] },
    ],
    spawnPortals: [[-2.5, 0, -60], [2.5, 0, -60]],
    fog: 'fogCorridor',
    ambientLight: { color: 'panelGlowDim', intensity: 0.5 },
  },

  // --------------------------------------------------------------- reactor --
  reactor: {
    name: 'reactor',
    bounds: { min: [-18, 0, -46], max: [18, 12, -6] },
    floor: 'metal',
    walls: 'panelWall',
    ceiling: 'panelWall',
    ceilingHeight: 12,
    // Central reactor column with emissive core ring.
    reactorColumn: {
      center: [0, 0, -26],
      radius: 2.6,
      height: 12,
      coreRingHeights: [2.2, 5.2, 8.2],
      coreColor: 'panelGlow',
      // Molten veins crack outwards from the column base across the floor.
      veinSpokes: 7,
      veinLength: 11,
    },
    // Ring catwalk at height with two access stairs.
    catwalk: {
      radiusInner: 4.4,
      radiusOuter: 7.0,
      height: 4.6,
      arcStart: 0.35,            // radians, leaves a gap for drama
      arcEnd: Math.PI * 2 - 0.35,
      stairs: [[0, 10.8], [Math.PI, 10.8]], // [angle, z-offset] two entries
      railHeight: 1.05,
    },
    cover: [
      // (x, z, w, d, h, yaw)
      [-9, -34, 2.6, 2.0, 1.6, 0.2],
      [8.5, -33, 2.2, 2.2, 1.4, -0.4],
      [-11, -18, 2.4, 2.0, 1.8, 0.0],
      [10.5, -17, 2.6, 2.0, 1.5, 0.9],
      [-3.5, -12.5, 2.2, 1.8, 1.3, -0.2],
      [4.5, -39, 2.0, 2.0, 1.7, 0.5],
    ],
    lightRig: [
      { pos: [0, 9.5, -26], color: 'panelGlow', intensity: 170, dist: 36, flicker: 0 },
      { pos: [-14, 8, -40], color: 'panelGlowDim', intensity: 85, dist: 26, flicker: 0.05 },
      { pos: [14, 8, -40], color: 'panelGlowDim', intensity: 85, dist: 26, flicker: 0.05 },
      { pos: [-14, 8, -12], color: 'panelGlowDim', intensity: 85, dist: 26, flicker: 0.08 },
      { pos: [14, 8, -12], color: 'panelGlowDim', intensity: 85, dist: 26, flicker: 0.08 },
      // Lava vein glow lights (color pulled by materials at build time).
      { pos: [0, 0.6, -26], color: 'lavaMid', intensity: 130, dist: 22, flicker: 0.22, lava: true },
      { pos: [-7, 0.5, -21], color: 'lavaHot', intensity: 60, dist: 13, flicker: 0.3, lava: true },
      { pos: [7, 0.5, -31], color: 'lavaHot', intensity: 60, dist: 13, flicker: 0.3, lava: true },
    ],
    spawnPortals: [
      [-16, 0, -44], [16, 0, -44], [-16, 0, -8], [16, 0, -8], [0, 0, -44],
    ],
    pickups: [
      { type: 'healthSmall', pos: [-9, 1.2, -33.5] },
      { type: 'healthSmall', pos: [10.5, 1.2, -16.5] },
      { type: 'armorShard', pos: [-3.5, 1.2, -12] },
      { type: 'ammoShells', pos: [4.5, 1.2, -38.5] },
      { type: 'ammoCells', pos: [-11, 1.2, -17.5] },
    ],
    fog: 'fogReactor',
    ambientLight: { color: 'panelGlowDim', intensity: 0.55 },
  },

  // --------------------------------------------------------------- foundry --
  foundry: {
    name: 'foundry',
    bounds: { min: [-20, 0, -6], max: [20, 14, 34] },
    floor: 'basalt',
    walls: 'basalt',
    ceiling: 'metal',
    ceilingHeight: 14,
    // Lava channels: control-point splines along the floor (y = channel bed).
    lavaChannels: [
      { points: [[-16, -0.4, 2], [-6, -0.4, 6], [6, -0.4, 8], [16, -0.4, 4]], width: 2.6 },
      { points: [[-14, -0.4, 24], [-4, -0.4, 20], [8, -0.4, 22], [16, -0.4, 27]], width: 3.2 },
      { points: [[-18, -0.4, 13], [-8, -0.4, 13.5], [0, -0.4, 14], [10, -0.4, 13.4], [18, -0.4, 14.5]], width: 2.2 },
    ],
    // Water pools (waternormals shimmer) between the channels.
    waterPools: [
      { center: [-6, 0.02, 13], size: [9, 5] },
      { center: [9, 0.02, 14.5], size: [7, 4] },
    ],
    // Catwalks and ramps for the rocket-jump / double-jump beat.
    catwalks: [
      // Spline: [points...], width, railHeight
      { points: [[-18, 4.5, 0], [-6, 4.5, 4], [-6, 4.5, 18]], width: 2.0 },
      { points: [[18, 4.5, 8], [8, 4.5, 12], [8, 4.5, 26]], width: 2.0 },
      { points: [[-14, 7.5, 30], [0, 7.5, 28], [14, 7.5, 30]], width: 2.4, railHeight: 1.1 },
    ],
    ramps: [
      { from: [-17, 0, 2], to: [-17, 4.5, 8], width: 2.2 },
      { from: [17, 0, 28], to: [17, 7.5, 30], width: 2.2 },
    ],
    // Silhouetted machinery: blocky machines with glowing slots.
    machinery: [
      { pos: [-12, 0, 28], size: [4, 5, 3], glow: 'warning' },
      { pos: [13, 0, 0], size: [3.5, 6, 3], glow: 'warning' },
      { pos: [0, 0, 32], size: [5, 4, 2.5], glow: 'panelGlowDim' },
      { pos: [-17, 0, 20], size: [2.5, 3.4, 2.5], glow: 'warning' },
    ],
    lightRig: [
      { pos: [0, 10, 14], color: 'lavaMid', intensity: 200, dist: 44, flicker: 0.1, lava: true },
      { pos: [-10, 3, 8], color: 'lavaHot', intensity: 120, dist: 20, flicker: 0.35, lava: true },
      { pos: [10, 3, 22], color: 'lavaHot', intensity: 120, dist: 20, flicker: 0.3, lava: true },
      { pos: [0, 3, 13.5], color: 'lavaHot', intensity: 95, dist: 17, flicker: 0.4, lava: true },
      { pos: [-16, 3, 4], color: 'lavaHot', intensity: 80, dist: 16, flicker: 0.35, lava: true },
      { pos: [14, 3, 27], color: 'lavaHot', intensity: 80, dist: 16, flicker: 0.35, lava: true },
      { pos: [-14, 9, 0], color: 'panelGlowDim', intensity: 85, dist: 24, flicker: 0.06 },
      { pos: [14, 9, 30], color: 'warning', intensity: 75, dist: 22, flicker: 0.12 },
    ],
    spawnPortals: [
      [-17, 0, -4], [17, 0, -4], [-17, 0, 30], [17, 0, 30], [0, 7.5, 29],
    ],
    pickups: [
      { type: 'healthLarge', pos: [-17.2, 1.2, 4] },
      { type: 'ammoRockets', pos: [17.2, 1.2, 29] },
      { type: 'armorLarge', pos: [0, 8.8, 28.6] },
      { type: 'ammoCells', pos: [-6, 5.8, 16] },
      { type: 'healthSmall', pos: [9, 1.2, 14.5] },
    ],
    fog: 'fogFoundry',
    ambientLight: { color: 'lavaMid', intensity: 0.5 },
  },

  // ---------------------------------------------------------------- breach --
  breach: {
    name: 'breach',
    bounds: { min: [-26, 0, 34], max: [26, 26, 84] },
    floor: 'basalt',
    walls: 'fusedWall',
    // Ceiling torn open: sky dome shader shows through, rim of torn metal.
    tornCeiling: {
      holeCenter: [0, 26, 62],
      holeRadius: 21,
      rimSegments: 14,
    },
    sky: 'hell',
    // Central pit the warden rises from.
    risePit: {
      center: [0, 0, 62],
      radius: 5.5,
      depth: 6,
      glowColor: 'fireball',
    },
    // Pulsing flesh growths (pos, scale, pulsePhase).
    fleshGrowths: [
      { pos: [-18, 0, 42], scale: 2.4, phase: 0.0 },
      { pos: [16, 0, 48], scale: 3.1, phase: 1.7 },
      { pos: [-22, 0, 68], scale: 2.8, phase: 3.4 },
      { pos: [20, 0, 76], scale: 2.2, phase: 5.1 },
      { pos: [0, 24, 44], scale: 3.6, phase: 2.2, ceiling: true },
    ],
    boneSpires: [
      { pos: [-12, 0, 44], h: 9, r: 1.1 },
      { pos: [12, 0, 52], h: 7, r: 0.9 },
      { pos: [-16, 0, 74], h: 11, r: 1.3 },
      { pos: [14, 0, 78], h: 8.5, r: 1.0 },
    ],
    chains: [
      { pos: [-8, 26, 50], len: 9 },
      { pos: [6, 26, 56], len: 12 },
      { pos: [0, 26, 70], len: 7 },
      { pos: [10, 26, 74], len: 10 },
    ],
    exitDoor: {
      // Door to "the next level" with the blinding light shaft.
      center: [0, 0, 83.4],
      width: 7,
      height: 6,
    },
    // The chamber sits under a burning sky that already floods the frame:
    // the rig is tuned to sculpt silhouettes, not to stack on the dome, or
    // every boss-fight frame washes to orange-white.
    lightRig: [
      { pos: [0, 20, 62], color: 'lavaMid', intensity: 210, dist: 64, flicker: 0.15, lava: true },
      { pos: [0, 2, 62], color: 'fireball', intensity: 150, dist: 32, flicker: 0.3, lava: true },
      { pos: [-18, 3, 42], color: 'fleshPulse', intensity: 70, dist: 20, flicker: 0.25, lava: true },
      { pos: [16, 3, 48], color: 'fleshPulse', intensity: 75, dist: 20, flicker: 0.25, lava: true },
      { pos: [0, 3, 82], color: 'exitLight', intensity: 60, dist: 24, flicker: 0 },
    ],
    spawnPortals: [
      [-22, 0, 40], [22, 0, 40], [-22, 0, 78], [22, 0, 78],
    ],
    pickups: [
      { type: 'ammoRockets', pos: [-22, 1.2, 44] },
      { type: 'ammoRockets', pos: [22, 1.2, 44] },
      { type: 'ammoShells', pos: [-22, 1.2, 78] },
      { type: 'healthLarge', pos: [22, 1.2, 78] },
      { type: 'armorShard', pos: [-10, 1.2, 70] },
      { type: 'armorShard', pos: [10, 1.2, 70] },
    ],
    fog: 'fogBreach',
    ambientLight: { color: 'lavaMid', intensity: 0.55 },
  },

  // ---------------------------------------------------------------- doors --
  // Slab doors between arenas. 'clear' = the arena that must be cleared
  // before the spawner opens it. The exit door unlocks on boss death.
  doors: [
    {
      id: 'D1',
      between: ['corridor', 'reactor'],
      center: [0, 0, -46],
      width: 5, height: 4.2, thickness: 0.6,
      axis: 'z',                 // wall plane orientation
      opensWhen: 'enter',        // opens when the player first approaches
    },
    {
      id: 'D2',
      between: ['reactor', 'foundry'],
      center: [0, 0, -6],
      width: 5, height: 4.6, thickness: 0.7,
      axis: 'z',
      opensWhen: 'clear:reactor',
    },
    {
      id: 'D3',
      between: ['foundry', 'breach'],
      center: [0, 0, 34],
      width: 6, height: 5.2, thickness: 0.8,
      axis: 'z',
      opensWhen: 'clear:foundry',
    },
    {
      id: 'EXIT',
      between: ['breach', 'next'],
      center: [0, 0, 83.4],
      width: 7, height: 6, thickness: 1.0,
      axis: 'z',
      opensWhen: 'bossDead',
      glow: 'exitLight',
    },
  ],

  // --------------------------------------------------- shared player starts --
  playerStart: { pos: [0, 0.1, -63], yaw: 0 },   // facing +Z down the corridor
  tourStart: { pos: [0, 2.4, -64.5], yaw: 0 },
};