// ============================================================================
// src/data/waves.js
// Wave lists per arena. The spawner (src/ai/spawner.js) consumes these:
// each wave entry has a delay after the previous wave clears (seconds),
// an enemy list { type, count, portals } and optional reinforcements that
// trickle in while the wave lives. Portal indices refer to the room's
// spawnPortals array in data/level.js. The boss script describes the
// warden's phase behaviour in the breach chamber.
// ============================================================================

export const WAVES = {
  // ------------------------------------------------------------- reactor --
  // Beat: shotgun introduction. Imps first (wall climbers), then a mixed wave.
  reactor: [
    {
      name: 'breach surge',
      delay: 2.0,                       // grace after the D1 door opens
      announce: 'DEMONS DETECTED',
      enemies: [
        { type: 'imp', count: 3, portals: [0, 1, 4] },
      ],
      trickles: [
        { type: 'imp', every: 9, max: 2, portals: [2, 3] },
      ],
    },
    {
      name: 'reactor pressure',
      delay: 3.0,
      enemies: [
        { type: 'imp', count: 4, portals: [2, 3, 4, 0] },
        { type: 'skull', count: 3, portals: [2, 3, 4] },
      ],
      trickles: [
        { type: 'imp', every: 11, max: 2, portals: [1, 3] },
      ],
    },
    {
      name: 'armoured response',
      delay: 4.0,
      announce: 'HEAVY SIGNAL INBOUND',
      enemies: [
        { type: 'brute', count: 1, portals: [4] },
        { type: 'imp', count: 3, portals: [0, 1, 2] },
        { type: 'skull', count: 2, portals: [3, 1] },
      ],
      trickles: [
        { type: 'skull', every: 8, max: 3, portals: [2, 3] },
      ],
    },
  ],

  // ------------------------------------------------------------- foundry --
  // Beat: plasma rifle over the lava channels; skulls dominate the air.
  foundry: [
    {
      name: 'skull swarm',
      delay: 2.5,
      announce: 'THERMAL SPIKE — HOSTILES AIRBORNE',
      enemies: [
        { type: 'skull', count: 5, portals: [0, 1, 4] },
        { type: 'imp', count: 2, portals: [2, 3] },
      ],
      trickles: [
        { type: 'skull', every: 6, max: 4, portals: [4, 0, 1] },
      ],
    },
    {
      name: 'charging platoon',
      delay: 3.0,
      announce: 'BRUTE UNIT APPROACHING',
      enemies: [
        { type: 'brute', count: 1, portals: [2] },
        { type: 'imp', count: 3, portals: [0, 1, 3] },
        { type: 'skull', count: 3, portals: [4, 2, 3] },
      ],
      trickles: [
        { type: 'imp', every: 10, max: 2, portals: [1, 3] },
      ],
    },
    {
      name: 'foundry lockdown',
      delay: 4.0,
      enemies: [
        { type: 'brute', count: 2, portals: [2, 3] },
        { type: 'imp', count: 4, portals: [0, 1, 2, 3] },
        { type: 'skull', count: 4, portals: [4, 0, 1, 4] },
      ],
      trickles: [
        { type: 'skull', every: 7, max: 4, portals: [4, 2] },
        { type: 'imp', every: 12, max: 2, portals: [1, 3] },
      ],
    },
  ],

  // -------------------------------------------------------------- breach --
  // Escalation under the burning sky before the warden wakes.
  breach: [
    {
      name: 'choir of flame',
      delay: 3.0,
      announce: 'THE WARDEN STIRS',
      enemies: [
        { type: 'skull', count: 6, portals: [0, 1, 2, 3] },
        { type: 'imp', count: 4, portals: [0, 1, 2, 3] },
      ],
      trickles: [
        { type: 'skull', every: 6, max: 4, portals: [2, 3] },
      ],
    },
    {
      name: 'honour guard',
      delay: 3.5,
      enemies: [
        { type: 'brute', count: 2, portals: [0, 1] },
        { type: 'imp', count: 4, portals: [2, 3, 0, 1] },
        { type: 'skull', count: 4, portals: [2, 3] },
      ],
      trickles: [
        { type: 'imp', every: 9, max: 3, portals: [0, 1] },
      ],
    },
  ],

  // ----------------------------------------------------------- boss script --
  // Consumed by ai/warden.js as its phase table. Each phase: name, health
  // fraction at which it begins, behaviour weights and attack cadence.
  boss: [
    {
      name: 'rise',
      startsAt: 1.0,           // full health: emergence + intro roar
      volleyCooldown: 2.8,
      slamCooldown: 5.5,
      summonCooldown: Infinity,
      moveSpeed: 2.2,
      coreExposed: 0.8,        // fraction of time the chest core is open
    },
    {
      name: 'wrath',            // phase 2 under 60% health
      startsAt: 0.6,
      volleyCooldown: 2.0,
      slamCooldown: 4.0,
      summonCooldown: Infinity,
      moveSpeed: 3.2,
      coreExposed: 0.7,
      volleyCount: 7,
    },
    {
      name: 'summons',          // phase 3 under 30%: calls the horde
      startsAt: 0.3,
      volleyCooldown: 1.6,
      slamCooldown: 3.2,
      summonCooldown: 9.0,
      summonType: 'imp',
      summonCount: 3,
      moveSpeed: 4.2,
      coreExposed: 0.6,
      slamDouble: true,          // two chained shockwaves
    },
  ],

  // Tour-mode overrides: the director scales waves down and scripts kills, so
  // each arena beat uses this compact composition instead of the full list.
  tour: {
    reactor: { imp: 4, skull: 0, brute: 0 },
    foundry: { skull: 5, imp: 2, brute: 1 },
    breach: { imp: 3, brute: 1 },
  },
};

// Arena-clear conditions: an arena is clear when every wave entry is exhausted
// and no living enemy remains inside its bounds. Boss arena additionally
// requires the warden to be dead. (Spawner reads these flags.)
export const CLEAR_RULES = {
  reactor: { allWaves: true, noLiveEnemies: true },
  foundry: { allWaves: true, noLiveEnemies: true },
  breach: { allWaves: true, noLiveEnemies: true, bossDead: true },
};