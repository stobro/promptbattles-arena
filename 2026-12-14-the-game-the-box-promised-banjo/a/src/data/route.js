import {
  TAU, DEG, clamp, saturate, lerp, smooth, createRandom, hash32
} from '../core/math.js';
import { PLAYFIELD, ENEMY_TYPES } from './game.js';

// Encounter times are local to the stage. Director waves use unscaled
// presentation seconds; player waves use elapsed gameplay seconds.
// The stage clock is not reset for successive waves within a stage.

export const STAGES = Object.freeze([
  {
    id: 1,
    key: 'honeyglass',
    name: 'THE HONEYGLASS BELT',
    shortName: 'HONEYGLASS',
    number: '01',
    seed: 0x730b23a1,
    start: 12,
    end: 26,
    directorDuration: 14,
    duration: 36,
    speed: 79,
    sectorLength: 29,
    corridor: 4.1,
    density: 1,
    planet: {
      name: 'Marlowe',
      kind: 'gas',
      direction: [0.38, 0.12, -0.91],
      radius: 0.445,
      tilt: -0.31,
      ringTilt: 0.21,
      rings: [1.24, 2.2],
      colors: [0x762e42, 0xd87049, 0xffbe67, 0xffe6ac]
    },
    palette: {
      sky: 0x141638, horizon: 0x593068, nebula: 0xa84978,
      nebula2: 0x3957aa, dust: 0xffc174, fog: 0x55365c,
      sun: 0xffce81, key: 0xffb266, fill: 0x779dff,
      rim: 0x68dcff, ambient: 0x847aaa, accent: 0xffb74c,
      shadow: 0x241e43, debris: 0x986643
    },
    endPalette: {
      sky: 0x17234d, horizon: 0x5c488c, nebula: 0x915bac,
      nebula2: 0x377cd4, dust: 0xffd199, fog: 0x544b82,
      sun: 0xffd59b, key: 0xffb978, fill: 0x76b6ff,
      rim: 0x8df4ff, ambient: 0x8c85ba, accent: 0xffc873,
      shadow: 0x1d2853, debris: 0xb08773
    },
    exposure: 1.06,
    fogDensity: 0.0065,
    starIntensity: 1.06,
    nebulaScale: 1.6,
    sunDirection: [-0.53, 0.39, -0.75],
    scenery: {
      asteroid: 0.46, crystal: 0.24, wreck: 0.12,
      miningWheel: 0.13, rig: 0.05
    }
  },
  {
    id: 2,
    key: 'cathedral',
    name: 'THE CATHEDRAL OF ICE',
    shortName: 'CATHEDRAL',
    number: '02',
    seed: 0xc1e8b0a7,
    start: 26,
    end: 40,
    directorDuration: 14,
    duration: 40,
    speed: 103,
    sectorLength: 34,
    corridor: 3.65,
    density: 1.16,
    planet: {
      name: 'The Widow',
      kind: 'ice',
      direction: [-0.26, -0.38, -0.89],
      radius: 0.56,
      tilt: 0.42,
      ringTilt: -0.36,
      rings: [1.12, 2.85],
      colors: [0x203c75, 0x407ab1, 0x8ac8dc, 0xe5fcff]
    },
    palette: {
      sky: 0x0a2042, horizon: 0x245f91, nebula: 0x2675a8,
      nebula2: 0x6746a9, dust: 0x8defff, fog: 0x245a89,
      sun: 0xc3eeff, key: 0xffb274, fill: 0x60caff,
      rim: 0xa6fbff, ambient: 0x7596c2, accent: 0x54edff,
      shadow: 0x142b58, debris: 0x6096bc
    },
    endPalette: {
      sky: 0x181643, horizon: 0x4854a0, nebula: 0x596aba,
      nebula2: 0xb04988, dust: 0xb9eaff, fog: 0x4c5798,
      sun: 0xf7deff, key: 0xffac69, fill: 0x769bff,
      rim: 0x9df6ff, ambient: 0x8b80c9, accent: 0x92bfff,
      shadow: 0x242653, debris: 0x7189ab
    },
    exposure: 1.11,
    fogDensity: 0.0082,
    starIntensity: 1.12,
    nebulaScale: 2.1,
    sunDirection: [0.52, 0.29, -0.81],
    scenery: {
      iceArch: 0.22, crystal: 0.32, ringShard: 0.26,
      wreck: 0.14, frozenWheel: 0.06
    }
  },
  {
    id: 3,
    key: 'exchange',
    name: 'THE MERIDIAN EXCHANGE',
    shortName: 'EXCHANGE',
    number: '03',
    seed: 0xd33d401d,
    start: 40,
    end: 48,
    directorDuration: 8,
    duration: 44,
    speed: 124,
    sectorLength: 38,
    corridor: 3.95,
    density: 1.32,
    planet: {
      name: 'The Account',
      kind: 'eclipse',
      direction: [0.35, 0.18, -0.92],
      radius: 0.39,
      tilt: 0.12,
      ringTilt: 0.14,
      rings: [1.02, 1.48],
      colors: [0x24182e, 0x572c48, 0x9e4942, 0xffac55]
    },
    palette: {
      sky: 0x24142e, horizon: 0x762746, nebula: 0xb93243,
      nebula2: 0x583687, dust: 0xff9961, fog: 0x692d45,
      sun: 0xffad52, key: 0xffb775, fill: 0x797cff,
      rim: 0x7bc7ff, ambient: 0xa36e88, accent: 0xff4b42,
      shadow: 0x28152f, debris: 0x955355
    },
    endPalette: {
      sky: 0x17162f, horizon: 0x6e2639, nebula: 0xa72a33,
      nebula2: 0x4c3d8c, dust: 0xffbe70, fog: 0x5a2940,
      sun: 0xffda89, key: 0xffae61, fill: 0x758eff,
      rim: 0x9cceff, ambient: 0x926584, accent: 0xff663b,
      shadow: 0x21152f, debris: 0x805052
    },
    exposure: 1.03,
    fogDensity: 0.006,
    starIntensity: 0.94,
    nebulaScale: 1.35,
    sunDirection: [0.33, 0.17, -0.93],
    scenery: {
      gate: 0.19, vane: 0.26, refinery: 0.19,
      wreck: 0.17, furnace: 0.1, cableDrum: 0.09
    }
  }
]);

// Formation functions return offsets in flight-plane units. X offsets also
// control arrival order, deliberately keeping the attack patterns readable.
export const FORMATIONS = Object.freeze({
  line(i, n, spacing) {
    return [0, (i - (n - 1) * 0.5) * spacing];
  },

  train(i, n, spacing) {
    return [i * spacing, 0];
  },

  wedge(i, n, spacing) {
    const row = Math.ceil(i / 2);
    return [
      row * spacing * 0.88,
      row * spacing * (i % 2 ? 1 : -1)
    ];
  },

  chevron(i, n, spacing) {
    const row = i - (n - 1) * 0.5;
    return [Math.abs(row) * spacing * 0.8, row * spacing];
  },

  staircase(i, n, spacing) {
    return [i * spacing * 0.76, (i - (n - 1) / 2) * spacing];
  },

  sine(i, n, spacing) {
    return [i * spacing * 0.78, Math.sin(i * 1.19) * spacing * 1.25];
  },

  crescent(i, n, spacing) {
    const a = n === 1 ? 0 : (i / (n - 1) - 0.5) * Math.PI * 0.85;
    const radius = spacing * Math.max(1.5, n * 0.37);
    return [(1 - Math.cos(a)) * radius, Math.sin(a) * radius];
  },

  orbit(i, n, spacing) {
    const a = TAU * i / n;
    const r = spacing * Math.max(1.2, n / TAU);
    return [r * (1 + Math.cos(a)), r * Math.sin(a)];
  },

  twins(i, n, spacing) {
    return [
      Math.floor(i / 2) * spacing * 1.65,
      (i % 2 ? 1 : -1) * spacing
    ];
  },

  lattice(i, n, spacing) {
    const rows = Math.max(2, Math.ceil(Math.sqrt(n * 0.75)));
    const column = Math.floor(i / rows);
    const row = i % rows;
    return [
      column * spacing * 1.3 + (row % 2) * spacing * 0.25,
      (row - (rows - 1) / 2) * spacing
    ];
  },

  corridor(i, n, spacing) {
    const side = i % 2 ? 1 : -1;
    return [Math.floor(i / 2) * spacing * 1.6, side * (1.3 + 0.17 * Math.sin(i))];
  },

  scatter(i, n, spacing, rng) {
    return [rng.range(0, spacing * 3.2), rng.range(-2.2, 2.2)];
  }
});

function wave(at, type, count, formation, y = 0, options = {}) {
  return {
    at, type, count, formation, y,
    spacing: 0.72,
    stagger: 0.055,
    speed: 1,
    mirror: false,
    jitter: 0,
    ...options
  };
}

// A guaranteed drop belongs to an actual member of the formation.
// The pilot still has to destroy that member and fly through the pickup.
export const DIRECTOR_WAVES = Object.freeze({
  1: [
    wave(0.00, 'needle', 5, 'wedge', 0.12, {
      id: 'survey', spacing: 0.73, x: 5.0, drop: 'copper', dropIndex: 0
    }),
    wave(1.34, 'needle', 4, 'staircase', -0.52, {
      id: 'first-pass', mirror: true, speed: 1.18
    }),
    wave(2.46, 'clasp', 3, 'chevron', 0.66, {
      id: 'jaws', spacing: 0.94
    }),
    wave(3.52, 'needle', 6, 'sine', -0.72, {
      id: 'prospectors', speed: 1.14, spacing: 0.88
    }),
    wave(4.82, 'ledger', 1, 'line', 0.16, {
      id: 'escrow', drop: 'capo'
    }),
    wave(5.05, 'needle', 4, 'twins', 0.1, {
      id: 'escorts', spacing: 1.22
    }),
    wave(6.48, 'bell', 2, 'line', -0.1, {
      id: 'bells', spacing: 2.4, drop: 'tea', dropIndex: 1
    }),
    wave(7.61, 'needle', 7, 'crescent', 0.12, {
      id: 'mineral-pass', spacing: 0.76, speed: 1.2
    }),
    wave(8.77, 'clasp', 4, 'staircase', 0.32, {
      id: 'recovery', spacing: 0.82, mirror: true
    }),
    wave(10.13, 'ledger', 2, 'line', 0, {
      id: 'double-entry', spacing: 2.45
    }),
    wave(10.55, 'needle', 6, 'corridor', -0.1, {
      id: 'runner-gap', spacing: 0.79, speed: 1.33
    }),
    wave(11.86, 'needle', 7, 'wedge', 0, {
      id: 'last-light', spacing: 0.6, speed: 1.15
    })
  ],

  2: [
    wave(0.00, 'needle', 6, 'sine', 0.25, {
      id: 'blue-hour', x: 5.35, spacing: 0.96
    }),
    wave(0.80, 'suture', 2, 'line', -0.15, {
      id: 'thread', spacing: 2.95, link: 'pairs'
    }),
    wave(1.74, 'clasp', 3, 'crescent', 0.1, {
      id: 'nave', spacing: 1.02, drop: 'copper', dropIndex: 1
    }),
    wave(2.85, 'needle', 5, 'staircase', 0.1, {
      id: 'near-miss', speed: 1.35, mirror: true
    }),
    wave(3.42, 'suture', 6, 'twins', 0, {
      id: 'fetch-line', spacing: 1.34, link: 'chain',
      fetch: true, speed: 0.73, stagger: 0.035
    }),
    wave(3.88, 'bell', 2, 'line', 0, {
      id: 'line-weights', spacing: 2.08, speed: 0.8
    }),
    wave(5.33, 'suture', 4, 'twins', 0.25, {
      id: 'second-thread', spacing: 1.16, link: 'chain', speed: 0.89
    }),
    wave(6.55, 'needle', 8, 'corridor', -0.12, {
      id: 'arches', speed: 1.42, spacing: 0.84
    }),
    wave(7.78, 'ledger', 2, 'line', -0.12, {
      id: 'vestry', spacing: 2.35, drop: 'capo'
    }),
    wave(8.46, 'bell', 3, 'chevron', 0.18, {
      id: 'peal', spacing: 1.47
    }),
    wave(9.66, 'suture', 4, 'twins', 0, {
      id: 'rigging', link: 'pairs', spacing: 1.25
    }),
    wave(10.40, 'crown', 1, 'line', 0.5, {
      id: 'first-auditor', drop: 'tea'
    }),
    wave(11.12, 'needle', 8, 'crescent', -0.14, {
      id: 'rose-window', spacing: 0.77, speed: 1.27
    }),
    wave(12.15, 'clasp', 3, 'wedge', 0.11, {
      id: 'doorway', spacing: 1.18, speed: 1.19
    })
  ],

  3: [
    wave(0.00, 'needle', 9, 'crescent', 0, {
      id: 'receivers', spacing: 0.64, x: 4.6
    }),
    wave(0.28, 'clasp', 4, 'chevron', 0, {
      id: 'foreclosure', spacing: 0.98, speed: 0.93
    }),
    wave(0.82, 'crown', 2, 'line', 0, {
      id: 'senior-auditors', spacing: 2.88, speed: 0.88
    }),
    wave(1.18, 'suture', 6, 'twins', 0, {
      id: 'red-tape', link: 'chain', spacing: 1.52, speed: 0.87
    }),
    wave(1.65, 'ledger', 3, 'line', -0.05, {
      id: 'the-books', spacing: 1.61, speed: 0.95
    }),
    wave(2.02, 'needle', 12, 'lattice', 0, {
      id: 'witnesses', spacing: 0.78, stagger: 0.018,
      speed: 0.72, x: 5.25
    }),
    wave(2.42, 'bell', 4, 'line', 0, {
      id: 'interest', spacing: 1.16, x: 4.98, speed: 0.86
    }),
    wave(2.78, 'needle', 9, 'chevron', 0, {
      id: 'last-notice', spacing: 0.55, speed: 0.83,
      x: 4.78, stagger: 0.025
    }),
    wave(6.42, 'needle', 5, 'wedge', -0.15, {
      id: 'arrears', spacing: 0.77, speed: 1.25,
      drop: 'capo', dropIndex: 0
    })
  ]
});

export const PLAYER_WAVES = Object.freeze({
  1: [
    wave(0, 'needle', 3, 'wedge', 0, {
      id: 'lesson', x: 5.4, drop: 'copper', speed: 0.82
    }),
    wave(2.1, 'needle', 4, 'staircase', 0.53),
    wave(4.2, 'clasp', 2, 'line', 0, { spacing: 2.1 }),
    wave(6.4, 'needle', 5, 'sine', -0.1, { spacing: 0.96 }),
    wave(8.1, 'needle', 3, 'train', 1.42, { speed: 1.16 }),
    wave(9.3, 'clasp', 3, 'chevron', -0.15, { spacing: 1.17 }),
    wave(11.6, 'ledger', 1, 'line', 0, { drop: 'capo' }),
    wave(12.3, 'needle', 4, 'twins', 0, { spacing: 1.42 }),
    wave(14.5, 'bell', 1, 'line', 1.54, { drop: 'tea' }),
    wave(15.7, 'needle', 5, 'wedge', -0.35),
    wave(17.5, 'clasp', 3, 'staircase', 0, { mirror: true }),
    wave(19.4, 'bell', 2, 'line', 0.12, { spacing: 2.05 }),
    wave(21.4, 'needle', 6, 'crescent', 0, { spacing: 0.85 }),
    wave(23.5, 'ledger', 2, 'line', 0, {
      spacing: 2.5, drop: 'copper'
    }),
    wave(24.3, 'needle', 5, 'chevron', 0.24),
    wave(26.1, 'clasp', 3, 'wedge', -0.23, { spacing: 1.13 }),
    wave(27.8, 'bell', 2, 'twins', 0.1, { spacing: 1.42 }),
    wave(29.8, 'needle', 7, 'corridor', 0, { speed: 1.25 }),
    wave(31.1, 'ledger', 1, 'line', 0, { drop: 'tea' }),
    wave(32.0, 'needle', 7, 'wedge', 0, { spacing: 0.63 }),
    wave(33.25, 'clasp', 2, 'line', 0, { spacing: 2.7 })
  ],

  2: [
    wave(0, 'needle', 5, 'sine', 0.36),
    wave(1.42, 'suture', 2, 'line', 0, {
      spacing: 2.85, link: 'pairs', fetch: true
    }),
    wave(3.2, 'clasp', 3, 'crescent', 0.35),
    wave(4.9, 'bell', 2, 'line', -0.1, { spacing: 2.42 }),
    wave(6.1, 'needle', 6, 'staircase', 0, {
      mirror: true, spacing: 0.68
    }),
    wave(7.9, 'suture', 4, 'twins', 0, {
      link: 'pairs', spacing: 1.36, drop: 'copper'
    }),
    wave(9.5, 'ledger', 1, 'line', -1.1),
    wave(10.2, 'clasp', 4, 'wedge', 0.4),
    wave(12, 'needle', 7, 'crescent', 0, { spacing: 0.8 }),
    wave(13.7, 'suture', 6, 'twins', 0, {
      link: 'chain', fetch: true, spacing: 1.38
    }),
    wave(14.6, 'bell', 2, 'line', 0, {
      spacing: 2.32, drop: 'capo'
    }),
    wave(16.9, 'needle', 8, 'corridor', 0.1, { speed: 1.23 }),
    wave(18.8, 'crown', 1, 'line', 0.42, { drop: 'tea' }),
    wave(20.3, 'needle', 4, 'twins', 0, { spacing: 1.52 }),
    wave(21.8, 'ledger', 2, 'line', 0, { spacing: 2.14 }),
    wave(23.5, 'suture', 4, 'twins', 0, {
      link: 'pairs', spacing: 1.45
    }),
    wave(25.3, 'clasp', 4, 'chevron', 0, { spacing: 0.92 }),
    wave(26.8, 'bell', 3, 'crescent', 0, { spacing: 1.1 }),
    wave(28.7, 'needle', 7, 'wedge', 0, {
      spacing: 0.67, drop: 'copper'
    }),
    wave(30.4, 'crown', 1, 'line', -0.5),
    wave(31.6, 'suture', 6, 'twins', 0, {
      link: 'chain', fetch: true, spacing: 1.32
    }),
    wave(33.6, 'needle', 8, 'sine', 0.1, { speed: 1.26 }),
    wave(35.2, 'ledger', 2, 'line', 0, {
      spacing: 2.26, drop: 'tea'
    }),
    wave(36.9, 'clasp', 3, 'wedge', 0, { spacing: 1.04 }),
    wave(37.8, 'needle', 5, 'chevron', 0)
  ],

  3: [
    wave(0, 'needle', 7, 'crescent', 0, { spacing: 0.78 }),
    wave(1.4, 'ledger', 2, 'line', 0, { spacing: 2.42 }),
    wave(2.2, 'clasp', 3, 'line', 0, { spacing: 1.45 }),
    wave(4.4, 'crown', 1, 'line', 0, { drop: 'capo' }),
    wave(5.7, 'needle', 8, 'corridor', -0.15),
    wave(7.1, 'bell', 3, 'chevron', 0.1, { spacing: 1.27 }),
    wave(8.9, 'suture', 6, 'twins', 0, {
      link: 'chain', fetch: true, spacing: 1.4
    }),
    wave(10.4, 'clasp', 4, 'staircase', 0.1, { spacing: 0.97 }),
    wave(11.9, 'crown', 2, 'line', 0, {
      spacing: 2.8, drop: 'copper'
    }),
    wave(13.3, 'needle', 9, 'lattice', 0, { spacing: 1.04 }),
    wave(15.4, 'ledger', 3, 'line', 0, { spacing: 1.65 }),
    wave(16.3, 'bell', 2, 'line', 0, {
      spacing: 2.52, drop: 'tea'
    }),
    wave(18.2, 'needle', 7, 'wedge', 0, { spacing: 0.66 }),
    wave(20.2, 'suture', 6, 'twins', 0, {
      link: 'chain', spacing: 1.33
    }),
    wave(21.2, 'crown', 1, 'line', 0),
    wave(22.8, 'clasp', 5, 'crescent', 0, { spacing: 0.94 }),
    wave(24.4, 'bell', 3, 'line', 0, {
      spacing: 1.55, drop: 'capo'
    }),
    wave(25.5, 'needle', 10, 'lattice', 0, {
      stagger: 0.04, spacing: 0.95
    }),
    wave(27.6, 'ledger', 2, 'line', 0, { spacing: 2.25 }),
    wave(28.3, 'suture', 4, 'twins', 0, {
      link: 'pairs', spacing: 1.42, fetch: true
    }),
    wave(29.9, 'crown', 2, 'line', 0, { spacing: 2.69 }),
    wave(31.6, 'needle', 8, 'corridor', 0, { speed: 1.3 }),
    wave(33, 'clasp', 4, 'chevron', 0, {
      spacing: 1.02, drop: 'tea'
    }),
    wave(34.7, 'ledger', 3, 'line', 0, { spacing: 1.58 }),
    wave(35.6, 'suture', 6, 'twins', 0, {
      link: 'chain', spacing: 1.42
    }),
    wave(37.2, 'bell', 3, 'crescent', 0, { spacing: 1.21 }),
    wave(38.7, 'crown', 2, 'line', 0, {
      spacing: 2.42, drop: 'copper'
    }),
    wave(39.9, 'needle', 12, 'lattice', 0, {
      spacing: 0.85, stagger: 0.045
    }),
    wave(41.4, 'needle', 7, 'wedge', 0, {
      spacing: 0.65, drop: 'capo'
    })
  ]
});

export const LANDMARKS = Object.freeze({
  1: [
    { id: 'sunrise', at: 0.015, type: 'planetLimb', side: 1, scale: 1.3 },
    { id: 'claim-seven', at: 0.12, type: 'miningWheel', side: -1, scale: 1.5 },
    { id: 'amber-reef', at: 0.24, type: 'crystal', side: 1, scale: 2.25 },
    { id: 'prospector', at: 0.36, type: 'wreck', side: -1, scale: 1.8 },
    { id: 'split-rock', at: 0.49, type: 'asteroid', side: 1, scale: 2.1 },
    { id: 'copper-mill', at: 0.64, type: 'rig', side: 1, scale: 1.85 },
    { id: 'empty-claim', at: 0.78, type: 'miningWheel', side: -1, scale: 2.2 },
    { id: 'honeycomb', at: 0.92, type: 'crystal', side: 1, scale: 2.4 }
  ],
  2: [
    { id: 'west-door', at: 0.025, type: 'iceArch', side: 0, scale: 1.3 },
    { id: 'choir', at: 0.13, type: 'crystal', side: 1, scale: 2.4 },
    { id: 'frozen-ferry', at: 0.23, type: 'wreck', side: -1, scale: 2.1 },
    { id: 'cloister', at: 0.34, type: 'iceArch', side: 0, scale: 1.1 },
    { id: 'dogleg', at: 0.45, type: 'ringShard', side: -1, scale: 2.5 },
    { id: 'organ', at: 0.57, type: 'crystal', side: 1, scale: 2.8 },
    { id: 'apse', at: 0.69, type: 'iceArch', side: 0, scale: 1.5 },
    { id: 'rose', at: 0.79, type: 'frozenWheel', side: -1, scale: 2.5 },
    { id: 'south-door', at: 0.91, type: 'iceArch', side: 0, scale: 1.7 }
  ],
  3: [
    { id: 'turnstile', at: 0.02, type: 'gate', side: 0, scale: 1.65 },
    { id: 'intake', at: 0.15, type: 'furnace', side: -1, scale: 2.15 },
    { id: 'counting-house', at: 0.27, type: 'refinery', side: 1, scale: 2.8 },
    { id: 'red-tape', at: 0.39, type: 'cableDrum', side: -1, scale: 1.9 },
    { id: 'turbine', at: 0.51, type: 'vane', side: 1, scale: 2.4 },
    { id: 'quiet-floor', at: 0.67, type: 'gate', side: 0, scale: 2.2 },
    { id: 'treasury', at: 0.82, type: 'refinery', side: -1, scale: 3.1 },
    { id: 'vault', at: 0.96, type: 'gate', side: 0, scale: 2.7 }
  ]
});

export const BOSS_PHASES = Object.freeze([
  {
    id: 'approach', name: 'NOTICE OF COLLECTION',
    threshold: 1, targets: ['upperSpool', 'lowerSpool'],
    attacks: ['warning'], interval: 1.5, rotation: 0.24
  },
  {
    id: 'spools', name: 'RECOVERY IN PROGRESS',
    threshold: 1, targets: ['upperSpool', 'lowerSpool'],
    attacks: ['alternatingFan', 'crossCable', 'alternatingFan'],
    interval: 1.42, rotation: 0.42, spin: 1,
    fanCount: 5, spread: 17 * DEG
  },
  {
    id: 'drives', name: 'COMPOUND INTEREST',
    threshold: 0.72, targets: ['upperDrive', 'lowerDrive'],
    attacks: ['spiral', 'sweep', 'spiral', 'twinFan'],
    interval: 1.15, rotation: 0.74, spin: -1,
    fanCount: 7, spread: 16 * DEG
  },
  {
    id: 'iris', name: 'FINAL DEMAND',
    threshold: 0.51, targets: ['iris'],
    attacks: ['radialGap', 'sweep', 'radialGap'],
    interval: 1.04, rotation: 1.1, spin: 1,
    fanCount: 11, spread: 14 * DEG
  },
  {
    id: 'core', name: 'ACCOUNT OVERDRAWN',
    threshold: 0.32, targets: ['core'],
    attacks: ['doubleSpiral', 'solarBeam', 'radialGap'],
    interval: 0.88, rotation: 1.55, spin: -1,
    fanCount: 13, spread: 12 * DEG
  },
  {
    id: 'collapse', name: 'ACCOUNT CLOSED',
    threshold: 0, targets: [], attacks: [],
    interval: Infinity, rotation: 0, spin: 0
  }
]);

export function getStage(id = 1) {
  if (id && typeof id === 'object') id = id.id;
  if (typeof id === 'string') {
    const stage = STAGES.find(s => s.key === id || s.number === id);
    if (stage) return stage;
  }
  return STAGES[clamp(Math.trunc(Number(id) || 1), 1, STAGES.length) - 1];
}

export function getEncounterList(stage = 1, mode = 'player') {
  const id = getStage(stage).id;
  return (mode === 'director' ? DIRECTOR_WAVES : PLAYER_WAVES)[id];
}

// Returned specs can go directly into the simulation's spawn queue. Spawn
// delay is relative to the wave; `at` is absolute within the stage.
export function expandFormation(spec, seed = 0) {
  const identity = spec.id ?? `${spec.at}:${spec.type}:${spec.formation}`;
  const rng = createRandom(hash32(seed) ^ hash32(identity));
  const count = clamp(Math.trunc(spec.count ?? 1), 1, 96);
  const pattern = FORMATIONS[spec.formation] ?? FORMATIONS.line;
  const spacing = spec.spacing ?? 0.72;
  const groupId = spec.groupId ?? hash32(`${seed}:${identity}`);
  const result = [];
  const facing = spec.mirror ? -1 : 1;
  const types = Array.isArray(spec.type) ? spec.type : [spec.type];
  const dropIndex = clamp(spec.dropIndex ?? 0, 0, count - 1);

  for (let i = 0; i < count; i++) {
    const [ox, oy] = pattern(i, count, spacing, rng);
    const type = types[i % types.length];
    if (!ENEMY_TYPES.includes(type)) {
      throw new RangeError(`Unknown enemy type: ${type}`);
    }

    const entryY = clamp(
      (spec.y ?? 0) + facing * oy + rng.signed() * (spec.jitter ?? 0),
      -2.76, 2.76
    );
    const delay = i * (spec.stagger ?? 0);
    const x = (spec.x ?? PLAYFIELD.spawnX) + ox;
    const phase = spec.phase ?? rng.angle();

    let partnerIndex = -1;
    if (spec.link === 'pairs') {
      partnerIndex = i % 2 ? i - 1 : i + 1;
    } else if (spec.link === 'chain') {
      partnerIndex = i > 0 ? i - 1 : -1;
    }
    if (partnerIndex >= count) partnerIndex = -1;

    result.push({
      type,
      index: i,
      formationIndex: i,
      formationCount: count,
      formation: spec.formation ?? 'line',
      waveId: identity,
      groupId,
      seed: hash32(groupId ^ Math.imul(i + 1, 0x9e3779b1)),
      at: (spec.at ?? 0) + delay,
      delay,
      x,
      y: entryY,
      z: spec.z ?? 0,
      entryX: x,
      entryY,
      baseY: entryY,
      offsetX: ox,
      offsetY: oy * facing,
      lane: entryY,
      speed: spec.speed ?? 1,
      speedScale: spec.speed ?? 1,
      phase,
      mirror: spec.mirror ?? false,
      side: entryY === 0 ? (i % 2 ? 1 : -1) : Math.sign(entryY),
      behavior: spec.behavior ?? null,
      drop: i === dropIndex ? spec.drop ?? null : null,
      link: spec.link ?? null,
      partnerIndex,
      fetch: Boolean(spec.fetch),
      telegraph: spec.telegraph ?? 0,
      fireDelay: (spec.fireDelay ?? 0) + rng.range(0.04, 0.24)
    });
  }

  return result;
}

function mixColor(a, b, t) {
  const r = Math.round(lerp((a >>> 16) & 255, (b >>> 16) & 255, t));
  const g = Math.round(lerp((a >>> 8) & 255, (b >>> 8) & 255, t));
  const blue = Math.round(lerp(a & 255, b & 255, t));
  return (r << 16) | (g << 8) | blue;
}

// Progress is normalized stage distance, not wall time. Stage blending is
// left to presentation so the incoming sky can be visible before a crossing.
export function sampleEnvironment(stage = 1, progress = 0) {
  const s = getStage(stage);
  const p = saturate(progress);
  const blend = smooth(0.2, 0.96, p);
  const palette = {};

  for (const key of Object.keys(s.palette)) {
    palette[key] = mixColor(s.palette[key], s.endPalette[key], blend);
  }

  const landmarks = LANDMARKS[s.id];
  let nextLandmark = null;
  let nearestLandmark = null;
  let nearestDistance = Infinity;

  for (const landmark of landmarks) {
    const d = Math.abs(landmark.at - p);
    if (d < nearestDistance) {
      nearestDistance = d;
      nearestLandmark = landmark;
    }
    if (!nextLandmark && landmark.at >= p) nextLandmark = landmark;
  }

  const speedPulse = Math.sin(p * TAU * 2 - 0.42);

  return {
    id: s.id,
    stage: s.id,
    key: s.key,
    name: s.name,
    progress: p,
    seed: s.seed,
    palette,
    planet: s.planet,
    sunDirection: s.sunDirection,
    exposure: s.exposure * (1 + 0.038 * Math.sin(p * TAU)),
    fogDensity: s.fogDensity * (0.94 + 0.12 * p),
    density: s.density,
    nebulaScale: s.nebulaScale,
    starIntensity: s.starIntensity,
    speed: s.speed * (1 + speedPulse * 0.045),
    corridor: s.corridor,
    sectorLength: s.sectorLength,
    scenery: s.scenery,
    nextLandmark,
    nearestLandmark,
    landmarkStrength: 1 - smooth(0, 0.085, nearestDistance),
    transition: smooth(0.89, 1, p)
  };
}