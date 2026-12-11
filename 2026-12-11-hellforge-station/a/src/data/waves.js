export const ENCOUNTERS = {
  reactor: {
    id: 'reactor',
    lockDoors: ['door_reactor', 'door_foundry'],
    clearOpens: ['door_foundry'],
    startDelay: 0.8,
    reinforcementDelay: 2.4,
    waves: [
      {
        id: 'reactor_wake',
        delay: 0.4,
        announcement: 'DEMONIC PRESENCE DETECTED',
        spawns: [
          { type: 'imp', at: 'reactor_entry_l', count: 2, interval: 0.32, spread: 1.1 },
          { type: 'imp', at: 'reactor_core_r', count: 2, interval: 0.38, spread: 1.2 },
          { type: 'imp', at: 'reactor_wall_w', count: 1, options: { climbing: true } }
        ]
      },
      {
        id: 'reactor_crossfire',
        delay: 1.2,
        announcement: 'REACTOR CONTAINMENT FAILED',
        spawns: [
          { type: 'imp', at: 'reactor_rear_l', count: 2, interval: 0.28, spread: 1.4 },
          { type: 'imp', at: 'reactor_rear_r', count: 2, interval: 0.28, spread: 1.4 },
          { type: 'skull', at: 'reactor_skull_a', count: 2, interval: 0.5 },
          { type: 'skull', at: 'reactor_skull_b', count: 1 }
        ]
      },
      {
        id: 'reactor_heavy',
        delay: 1.5,
        announcement: 'HEAVY SIGNATURE INBOUND',
        spawns: [
          { type: 'brute', at: 'reactor_brute', count: 1, options: { charging: true } },
          { type: 'imp', at: 'reactor_wall_e', count: 2, interval: 0.4, options: { climbing: true } },
          { type: 'skull', at: 'reactor_skull_b', count: 2, interval: 0.4 }
        ]
      }
    ]
  },
  foundry: {
    id: 'foundry',
    lockDoors: ['door_foundry', 'door_breach'],
    clearOpens: ['door_breach'],
    startDelay: 0.5,
    reinforcementDelay: 2,
    waves: [
      {
        id: 'foundry_skies',
        delay: 0.25,
        announcement: 'FOUNDRY PURGE INITIATED',
        spawns: [
          { type: 'skull', at: 'foundry_skull_w', count: 3, interval: 0.34 },
          { type: 'skull', at: 'foundry_skull_e', count: 3, interval: 0.34 },
          { type: 'imp', at: 'foundry_entry_l', count: 2, interval: 0.4 }
        ]
      },
      {
        id: 'foundry_crossing',
        delay: 1,
        announcement: 'MOLTEN PRESSURE RISING',
        spawns: [
          { type: 'imp', at: 'foundry_south_l', count: 3, interval: 0.26, spread: 1 },
          { type: 'imp', at: 'foundry_south_r', count: 3, interval: 0.26, spread: 1 },
          { type: 'imp', at: 'foundry_catwalk_w_spawn', count: 2, interval: 0.5 },
          { type: 'skull', at: 'foundry_skull_s', count: 2, interval: 0.45 }
        ]
      },
      {
        id: 'foundry_brutes',
        delay: 1.4,
        announcement: 'ARMOUR-CLASS DEMONS',
        spawns: [
          { type: 'brute', at: 'foundry_brute_charge', count: 2, interval: 1.1 },
          { type: 'skull', at: 'foundry_skull_w', count: 2, interval: 0.3 },
          { type: 'skull', at: 'foundry_skull_e', count: 2, interval: 0.3 },
          { type: 'imp', at: 'foundry_catwalk_e_spawn', count: 2, interval: 0.35 }
        ]
      }
    ]
  },
  breach: {
    id: 'breach',
    lockDoors: ['door_breach', 'door_exit'],
    clearOpens: ['door_exit'],
    startDelay: 1,
    reinforcementDelay: 4,
    boss: 'warden',
    waves: [
      {
        id: 'breach_honour_guard',
        delay: 0.2,
        announcement: 'THE WARDEN WAKES',
        spawns: [
          { type: 'imp', at: 'breach_imp_w', count: 2, interval: 0.4 },
          { type: 'imp', at: 'breach_imp_e', count: 2, interval: 0.4 },
          { type: 'skull', at: 'breach_skull_w', count: 2, interval: 0.45 },
          { type: 'skull', at: 'breach_skull_e', count: 2, interval: 0.45 }
        ],
        boss: { type: 'warden', at: 'breach_warden', delay: 1.2 }
      },
      {
        id: 'breach_phase_two',
        delay: 0,
        manual: true,
        bossPhase: 2,
        spawns: [
          { type: 'imp', at: 'breach_imp_rear_w', count: 3, interval: 0.3 },
          { type: 'imp', at: 'breach_imp_rear_e', count: 3, interval: 0.3 },
          { type: 'skull', at: 'breach_skull_w', count: 2, interval: 0.4 }
        ]
      },
      {
        id: 'breach_phase_three',
        delay: 0,
        manual: true,
        bossPhase: 3,
        spawns: [
          { type: 'brute', at: 'breach_brute', count: 1 },
          { type: 'skull', at: 'breach_skull_e', count: 3, interval: 0.25 },
          { type: 'imp', at: 'breach_imp_rear_w', count: 2, interval: 0.25 },
          { type: 'imp', at: 'breach_imp_rear_e', count: 2, interval: 0.25 }
        ]
      }
    ]
  }
};

export const TOUR_CAPTIONS = [
  {
    start: 0,
    end: 8,
    duration: 2.45,
    text: 'HELLFORGE STATION',
    subtext: 'Research perimeter // Demonic incursion in progress'
  },
  {
    start: 8,
    end: 20,
    duration: 2.6,
    text: '01 — REACTOR HALL',
    subtext: 'Combat shotgun // Keep moving'
  },
  {
    start: 20,
    end: 34,
    duration: 2.6,
    text: '02 — FLOODED FOUNDRY',
    subtext: 'Plasma fire, burning skies and a ripsaw execution'
  },
  {
    start: 34,
    end: 48,
    duration: 2.5,
    text: 'NO FLOOR. NO FEAR.',
    subtext: 'Rocket jump // Double jump // Own the catwalk'
  },
  {
    start: 48,
    end: 57,
    duration: 2.8,
    text: '03 — THE BREACH',
    subtext: 'The Hellforge Warden has risen'
  },
  {
    start: 57,
    end: 60,
    duration: 2.8,
    text: 'WARDEN TERMINATED',
    subtext: 'Descent continues // Next sector unlocked'
  }
];

export const TOUR_CUES = [
  { time: 0, type: 'resetTour' },
  { time: 0.05, type: 'arena', id: 'corridor', clear: true, silent: true },
  { time: 0.05, type: 'door', id: 'door_reactor', action: 'open' },
  { time: 0.1, type: 'weapon', weapon: 'shotgun', immediate: true },
  { time: 0.1, type: 'move', to: [0, 0.08, 29], speed: 4.2, sprint: false },
  { time: 1.2, type: 'flicker', roomId: 'corridor', strength: 1.1, duration: 2.2 },
  { time: 3.8, type: 'sound', name: 'distantRoar', position: [3, 2, 24] },
  { time: 5.15, type: 'wallBurst', position: [3.8, 2.1, 25], normal: [-1, 0, 0], roomId: 'corridor', power: 1.2 },
  { time: 5.25, type: 'flicker', roomId: 'corridor', strength: 1.35, duration: 1.5 },
  { time: 5.35, type: 'spawn', enemy: 'imp', at: 'corridor_breach_a', count: 2, interval: 0.25 },
  { time: 5.6, type: 'spawn', enemy: 'imp', at: 'corridor_breach_b', count: 2, interval: 0.25, options: { climbing: true } },
  { time: 6.3, type: 'move', to: [0, 0.08, 18], speed: 8, sprint: true },
  { time: 6.5, type: 'aim', target: 'nearest', lead: 0.1 },
  { time: 6.65, type: 'fire', weapon: 'shotgun', target: 'nearest' },
  { time: 7.6, type: 'fire', weapon: 'shotgun', target: 'nearest' },

  { time: 8, type: 'arena', id: 'reactor', clear: true },
  { time: 8.05, type: 'teleport', position: [0, 0.08, 8], yaw: Math.PI },
  { time: 8.1, type: 'door', id: 'door_reactor', action: 'lock' },
  { time: 8.15, type: 'spawn', enemy: 'imp', at: 'reactor_entry_l', count: 2, interval: 0.2 },
  { time: 8.2, type: 'spawn', enemy: 'imp', at: 'reactor_core_r', count: 2, interval: 0.25 },
  { time: 8.3, type: 'spawn', enemy: 'imp', at: 'reactor_wall_w', count: 1, options: { climbing: true } },
  { time: 8.4, type: 'move', to: [-5, 0.08, 1], speed: 10, sprint: true },
  { time: 9, type: 'fire', weapon: 'shotgun', target: 'nearest', gore: true },
  { time: 10.1, type: 'move', to: [4, 0.08, -2], speed: 10, sprint: true },
  { time: 10.35, type: 'fire', weapon: 'shotgun', target: 'nearest', gore: true },
  { time: 11.05, type: 'reload', weapon: 'shotgun', duration: 0.58 },
  { time: 11.5, type: 'spawn', enemy: 'imp', at: 'reactor_rear_l', count: 3, interval: 0.18 },
  { time: 11.65, type: 'spawn', enemy: 'skull', at: 'reactor_skull_b', count: 1 },
  { time: 12.1, type: 'fire', weapon: 'shotgun', target: 'nearest', gore: true },
  { time: 12.85, type: 'damagePlayer', amount: 26, sourcePosition: [8, 2, -12], damageType: 'fireball' },
  { time: 13.2, type: 'enemyAttack', enemy: 'imp', attack: 'fireball', target: 'player', speed: 13 },
  { time: 13.65, type: 'dash', direction: [1, 0, 0] },
  { time: 13.7, type: 'captionPulse', text: 'DASH' },
  { time: 14.4, type: 'fire', weapon: 'shotgun', target: 'nearest', gore: true },
  { time: 15.4, type: 'spawn', enemy: 'imp', at: 'reactor_rear_r', count: 2, interval: 0.25 },
  { time: 15.65, type: 'fire', weapon: 'shotgun', target: 'nearest', gore: true },
  { time: 16.8, type: 'move', to: [0, 0.08, -17], speed: 11, sprint: true },
  { time: 17.1, type: 'fire', weapon: 'shotgun', target: 'nearest', gore: true },
  { time: 17.72, type: 'reload', weapon: 'shotgun', duration: 0.52 },
  { time: 18.25, type: 'fire', weapon: 'shotgun', target: 'nearest', gore: true },
  { time: 19.1, type: 'clearEnemies', roomId: 'reactor', style: 'gore' },
  { time: 19.25, type: 'door', id: 'door_foundry', action: 'open' },

  { time: 20, type: 'arena', id: 'foundry', clear: true },
  { time: 20.05, type: 'teleport', position: [0, 0.08, -28], yaw: Math.PI },
  { time: 20.1, type: 'weapon', weapon: 'plasma' },
  { time: 20.2, type: 'spawn', enemy: 'skull', at: 'foundry_skull_w', count: 3, interval: 0.24 },
  { time: 20.35, type: 'spawn', enemy: 'skull', at: 'foundry_skull_e', count: 3, interval: 0.24 },
  { time: 20.6, type: 'move', to: [0, 0.34, -39], speed: 9, sprint: true },
  { time: 21, type: 'fireStart', weapon: 'plasma', target: 'nearest' },
  { time: 24.8, type: 'fireStop' },
  { time: 25, type: 'spawn', enemy: 'skull', at: 'foundry_skull_s', count: 2, interval: 0.25 },
  { time: 25.2, type: 'move', to: [0, 0.34, -52], speed: 9, sprint: true },
  { time: 25.4, type: 'fireStart', weapon: 'plasma', target: 'nearest' },
  { time: 26.9, type: 'damagePlayer', amount: 22, sourcePosition: [-17, 4, -44], damageType: 'skullFire' },
  { time: 27.6, type: 'fireStop' },
  { time: 28, type: 'spawn', enemy: 'brute', at: 'foundry_brute_charge', count: 1, tag: 'gloryBrute' },
  { time: 28.35, type: 'enemyAttack', tag: 'gloryBrute', attack: 'charge', target: 'player' },
  { time: 29.25, type: 'dash', direction: [-1, 0, 0] },
  { time: 29.55, type: 'damageEnemy', tag: 'gloryBrute', ratio: 0.78, stagger: true },
  { time: 30, type: 'move', to: [0, 0.08, -55.5], speed: 10, sprint: true },
  { time: 31, type: 'weapon', weapon: 'chainsaw' },
  { time: 31.45, type: 'gloryKill', tag: 'gloryBrute', healthDrops: 7 },
  { time: 32.25, type: 'sound', name: 'gloryKill', position: [0, 1.5, -58] },
  { time: 32.6, type: 'weapon', weapon: 'plasma' },
  { time: 33, type: 'clearEnemies', roomId: 'foundry', style: 'plasma', preserveTags: ['gloryBrute'] },

  { time: 34, type: 'weapon', weapon: 'rocket' },
  { time: 34.05, type: 'teleport', position: [0, 0.36, -52], yaw: Math.PI },
  { time: 34.2, type: 'spawn', enemy: 'imp', at: 'foundry_south_l', count: 3, interval: 0.2 },
  { time: 34.25, type: 'spawn', enemy: 'imp', at: 'foundry_south_r', count: 3, interval: 0.2 },
  { time: 34.4, type: 'rocketJump', position: [0, 0.2, -51.2], impulse: [0, 15.5, -4.5] },
  { time: 35.15, type: 'doubleJump', impulse: [0, 10.2, -3] },
  { time: 35.4, type: 'fireAt', weapon: 'rocket', position: [0, 0.2, -46], explosionPower: 1.25 },
  { time: 36.3, type: 'spawn', enemy: 'skull', at: 'foundry_skull_w', count: 3, interval: 0.2 },
  { time: 36.45, type: 'fireAt', weapon: 'rocket', position: [-16, 2, -43], explosionPower: 1.1 },
  { time: 37.4, type: 'landOn', position: [-11, 5.18, -54] },
  { time: 37.65, type: 'spawn', enemy: 'imp', at: 'foundry_catwalk_e_spawn', count: 3, interval: 0.25 },
  { time: 38, type: 'fireAt', weapon: 'rocket', position: [8, 1, -54], explosionPower: 1.3 },
  { time: 39.15, type: 'dash', direction: [0, 0, -1] },
  { time: 39.35, type: 'fireAt', weapon: 'rocket', position: [0, 0.2, -45], explosionPower: 1.45 },
  { time: 40.5, type: 'spawn', enemy: 'brute', at: 'foundry_brute_charge', count: 1 },
  { time: 40.7, type: 'spawn', enemy: 'skull', at: 'foundry_skull_e', count: 3, interval: 0.18 },
  { time: 41.15, type: 'fireAt', weapon: 'rocket', position: [0, 1, -58], explosionPower: 1.4 },
  { time: 41.8, type: 'reload', weapon: 'rocket', duration: 0.68 },
  { time: 42.35, type: 'fireAt', weapon: 'rocket', position: [14, 1, -48], explosionPower: 1.35 },
  { time: 43.5, type: 'move', to: [0, 5.18, -60], speed: 12, sprint: true },
  { time: 44.2, type: 'doubleJump', impulse: [0, 10, -4] },
  { time: 44.45, type: 'fireAt', weapon: 'rocket', position: [0, 0.2, -54], explosionPower: 1.5 },
  { time: 45.8, type: 'clearEnemies', roomId: 'foundry', style: 'explosion' },
  { time: 46, type: 'door', id: 'door_breach', action: 'open' },
  { time: 46.2, type: 'move', to: [0, 0.08, -68], speed: 14, sprint: true },

  { time: 48, type: 'arena', id: 'breach', clear: true },
  { time: 48.05, type: 'teleport', position: [0, 0.7, -69], yaw: Math.PI },
  { time: 48.1, type: 'door', id: 'door_breach', action: 'lock' },
  { time: 48.2, type: 'bossRise', at: 'breach_warden' },
  { time: 48.4, type: 'shake', amount: 0.85, duration: 3 },
  { time: 49, type: 'spawn', enemy: 'imp', at: 'breach_imp_w', count: 2, interval: 0.3 },
  { time: 49.1, type: 'spawn', enemy: 'imp', at: 'breach_imp_e', count: 2, interval: 0.3 },
  { time: 51.2, type: 'bossAttack', attack: 'slam' },
  { time: 51.7, type: 'damagePlayer', amount: 34, sourcePosition: [0, 5, -92], damageType: 'wardenSlam' },
  { time: 51.8, type: 'dash', direction: [1, 0, 0] },
  { time: 52.4, type: 'weapon', weapon: 'rocket' },
  { time: 52.7, type: 'bossAttack', attack: 'sweep' },
  { time: 53.4, type: 'bossVulnerable', active: true },
  { time: 53.6, type: 'rocketBarrage', count: 6, interval: 0.42, target: 'warden' },
  { time: 54, type: 'move', to: [9, 0.08, -81], speed: 12, sprint: true },
  { time: 55.5, type: 'bossPhase', phase: 3 },
  { time: 56.25, type: 'fireAt', weapon: 'rocket', position: [0, 5, -92], target: 'warden', explosionPower: 1.4 },
  { time: 56.85, type: 'bossDeath' },
  { time: 56.9, type: 'slowMotion', scale: 0.2, duration: 1.7 },
  { time: 57, type: 'explosion', position: [0, 5, -92], radius: 16, power: 2.5, style: 'warden' },
  { time: 57.1, type: 'clearEnemies', roomId: 'breach', style: 'explosion' },
  { time: 58.1, type: 'door', id: 'door_exit', action: 'open', intensity: 2 },
  { time: 58.15, type: 'exitLight', active: true, intensity: 4 },
  { time: 58.4, type: 'move', to: [0, 0.08, -103], speed: 7, sprint: false },
  { time: 59.7, type: 'fadeExit', amount: 0.72 }
].sort((a, b) => a.time - b.time);

export const AMBIENT_SPAWNS = {
  corridor: {
    enabled: false,
    budget: 4,
    interval: [4, 7],
    types: [{ type: 'imp', weight: 1 }],
    groups: ['intro']
  },
  reactor: {
    enabled: true,
    budget: 5,
    interval: [4.5, 7],
    activeOnly: true,
    types: [
      { type: 'imp', weight: 0.78 },
      { type: 'skull', weight: 0.22 }
    ],
    groups: ['reactor_floor', 'reactor_vents']
  },
  foundry: {
    enabled: true,
    budget: 7,
    interval: [3.8, 6],
    activeOnly: true,
    types: [
      { type: 'imp', weight: 0.48 },
      { type: 'skull', weight: 0.44 },
      { type: 'brute', weight: 0.08 }
    ],
    groups: ['foundry_floor', 'foundry_lava', 'foundry_catwalk']
  },
  breach: {
    enabled: true,
    budget: 9,
    interval: [3.2, 5.2],
    activeOnly: true,
    requiresBossPhase: 2,
    types: [
      { type: 'imp', weight: 0.48 },
      { type: 'skull', weight: 0.4 },
      { type: 'brute', weight: 0.12 }
    ],
    groups: ['breach_rim', 'breach_rifts', 'breach_floor']
  }
};