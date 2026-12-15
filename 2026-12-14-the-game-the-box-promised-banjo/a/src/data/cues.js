import {
  clamp, saturate, lerp, smooth
} from '../core/math.js';

export const LOOP_SECONDS = 64;

function wrap(time) {
  if (!Number.isFinite(time)) return 0;

  return ((time % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
}

function interval(start, end, id, values = {}) {
  return Object.freeze({
    start,
    end,
    id,
    key: id,
    duration: end - start,
    ...values
  });
}

function cue(start, end, id, phase, stage, values = {}) {
  return interval(start, end, id, {
    phase,
    stage,
    combat: false,
    portrait: false,
    flight: 0,
    fire: false,
    fetch: false,
    special: false,
    boss: false,
    hero: 'picking',
    dog: 'ride',
    ...values
  });
}

export const CUES = Object.freeze([
  cue(0, 6, 'porch', 'title', 1, {
    portrait: true,
    title: true,
    dog: 'sleep',
    environment: 'porch'
  }),

  cue(6, 7.5, 'notice', 'capture', 1, {
    dog: 'sleep',
    hook: 'approach',
    environment: 'porch',
    flight: 0.04
  }),

  cue(7.5, 9.25, 'snag', 'capture', 1, {
    dog: 'wake',
    hero: 'glance',
    hook: 'latched',
    environment: 'porch',
    flight: 0.18
  }),

  cue(9.25, 10.55, 'unimpressed', 'launch', 1, {
    dog: 'wake',
    hero: 'squint',
    hook: 'taut',
    flight: 0.65,
    wind: 1.21
  }),

  cue(10.55, 12, 'departure', 'launch', 1, {
    dog: 'brace',
    hook: 'towing',
    flight: 1.45,
    wind: 1.57,
    boost: true
  }),

  cue(12, 16.25, 'honeyglass', 'stage', 1, {
    combat: true,
    flight: 1,
    fire: true,
    hero: 'aim',
    stageStart: 12,
    environment: 'honeyglass'
  }),

  cue(16.25, 21.5, 'rights-of-way', 'stage', 1, {
    combat: true,
    flight: 1.1,
    fire: true,
    hero: 'aim',
    favorPickups: true,
    stageStart: 12,
    environment: 'honeyglass'
  }),

  cue(21.5, 26, 'prospecting', 'stage', 1, {
    combat: true,
    flight: 1.21,
    fire: true,
    hero: 'aim',
    dog: 'alert',
    crossing: true,
    stageStart: 12,
    environment: 'honeyglass'
  }),

  cue(26, 29.92, 'cathedral', 'stage', 2, {
    combat: true,
    flight: 1.13,
    fire: true,
    hero: 'aim',
    dog: 'alert',
    stageStart: 26,
    environment: 'cathedral'
  }),

  cue(29.92, 33.55, 'fetch', 'stage', 2, {
    combat: true,
    flight: 1.03,
    fire: true,
    fetch: true,
    dog: 'fetch',
    hero: 'aim',
    stageStart: 26,
    environment: 'cathedral'
  }),

  cue(33.55, 36.75, 'return-receipt', 'stage', 2, {
    combat: true,
    flight: 1.17,
    fire: true,
    dog: 'alert',
    hero: 'aim',
    favorPickups: true,
    stageStart: 26,
    environment: 'cathedral'
  }),

  cue(36.75, 40, 'clearance', 'stage', 2, {
    combat: true,
    flight: 1.29,
    fire: true,
    hero: 'aim',
    dog: 'brace',
    crossing: true,
    stageStart: 26,
    environment: 'cathedral'
  }),

  cue(40, 43.65, 'exchange', 'stage', 3, {
    combat: true,
    flight: 1.19,
    fire: true,
    hero: 'aim',
    dog: 'alert',
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(43.65, 44.87, 'final-notice', 'stage', 3, {
    combat: true,
    flight: 1.1,
    fire: true,
    hero: 'aim',
    dog: 'brace',
    wind: 1.27,
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(44.87, 47.08, 'long-rest', 'stage', 3, {
    combat: true,
    flight: 1.03,
    fire: false,
    special: true,
    hero: 'strum',
    dog: 'brace',
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(47.08, 48, 'silence', 'stage', 3, {
    combat: true,
    flight: 1.19,
    fire: true,
    hero: 'aim',
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(48, 49.75, 'deedholder-rise', 'boss', 3, {
    boss: true,
    combat: true,
    flight: 0.91,
    fire: true,
    hero: 'aim',
    dog: 'alert',
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(49.75, 54.63, 'receivers', 'boss', 3, {
    boss: true,
    combat: true,
    flight: 1.03,
    fire: true,
    hero: 'aim',
    dog: 'brace',
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(54.63, 58.5, 'the-last-measure', 'boss', 3, {
    boss: true,
    combat: true,
    flight: 1.13,
    fire: true,
    hero: 'aim',
    dog: 'alert',
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(58.5, 61, 'account-closed', 'boss', 3, {
    boss: true,
    combat: true,
    flight: 0.87,
    fire: true,
    hero: 'picking',
    dog: 'brace',
    stageStart: 40,
    environment: 'exchange'
  }),

  cue(61, 64, 'home', 'epilogue', 1, {
    portrait: true,
    dog: 'sleep',
    hero: 'picking',
    environment: 'porch'
  })
]);

function shot(start, end, id, rig, values = {}) {
  return interval(start, end, id, {
    rig,
    camera: rig,
    profile: rig,
    cut: true,
    ...values
  });
}

// Rig identifiers correspond to the composition profiles in camera.js.
// The cuts deliberately alternate subject scale and camera height.
export const SHOTS = Object.freeze([
  shot(0, 6, 'evening-portrait', 'portrait', {
    fov: 34
  }),

  shot(6, 7.5, 'notice-arrives', 'notice', {
    fov: 36
  }),

  shot(7.5, 9.25, 'recovery-clamp', 'snag', {
    fov: 39,
    roll: -0.035
  }),

  shot(9.25, 10.55, 'one-raised-eyebrow', 'face', {
    fov: 28
  }),

  shot(10.55, 12, 'launch-whip', 'launch', {
    fov: 53
  }),

  shot(12, 16.25, 'first-pursuit', 'pursuit', {
    fov: 43
  }),

  shot(16.25, 18.95, 'runner-level-chase', 'low', {
    fov: 48,
    roll: -0.043
  }),

  shot(18.95, 21.5, 'prospector-flyby', 'flyby', {
    fov: 46
  }),

  shot(21.5, 23.83, 'evening-freight-aim', 'instrument', {
    fov: 47
  }),

  shot(23.83, 26, 'honeyglass-whip-pass', 'flyby', {
    fov: 49
  }),

  shot(26, 29.92, 'cathedral-pursuit', 'pursuit', {
    fov: 42
  }),

  shot(29.92, 33.55, 'clementine-cable-run', 'fetch', {
    fov: 45
  }),

  shot(33.55, 36.15, 'ice-runner-chase', 'low', {
    fov: 49
  }),

  shot(36.15, 38.72, 'ice-graze-pass', 'flyby', {
    fov: 46,
    roll: 0.051
  }),

  shot(38.72, 40, 'cathedral-whip', 'flyby', {
    fov: 48
  }),

  shot(40, 43.65, 'exchange-wide', 'wide', {
    fov: 46
  }),

  shot(43.65, 44.87, 'formation-closing', 'wide', {
    fov: 43,
    transition: 'blend',
    cut: false
  }),

  shot(44.87, 47.08, 'long-rest-freeze', 'rest', {
    fov: 39
  }),

  shot(47.08, 48, 'release-wide', 'wide', {
    fov: 47
  }),

  shot(48, 49.75, 'deedholder-rising', 'rising', {
    fov: 49
  }),

  shot(49.75, 51.82, 'upper-receiver', 'boss', {
    fov: 44
  }),

  shot(51.82, 53.7, 'lower-runner-chase', 'low', {
    fov: 49
  }),

  shot(53.7, 55.2, 'iris-opening', 'boss', {
    fov: 43
  }),

  shot(55.2, 56.9, 'banjo-aim', 'instrument', {
    fov: 48
  }),

  shot(56.9, 58.5, 'last-cadence', 'boss', {
    fov: 44
  }),

  shot(58.5, 61, 'solar-collapse', 'collapse', {
    fov: 49
  }),

  shot(61, 64, 'evening-resumed', 'epilogue', {
    fov: 35
  })
]);

function caption(start, end, text, subtitle = '') {
  return Object.freeze({
    start,
    end,
    duration: end - start,
    text,
    title: text,
    subtitle
  });
}

export const CAPTIONS = Object.freeze([
  caption(
    6, 7.54,
    'SUNSET  •  NINE MINUTES EARLY',
    'MERIDIAN TRUST  /  NOTICE OF REPOSSESSION'
  ),

  caption(
    7.54, 9.25,
    'COLLATERAL: ONE SUN',
    'ADDITIONAL PROPERTY: SIX FEET OF PORCH'
  ),

  caption(
    9.25, 10.55,
    '“I WASN’T THROUGH.”'
  ),

  caption(
    10.55, 12,
    'HOLLIS RUSK',
    'RETIRED RAILWAY SURVEYOR'
  ),

  caption(
    12, 15.51,
    '01  /  THE HONEYGLASS BELT',
    'INTERCEPT THE COLLECTION FLEET'
  ),

  caption(
    16.25, 18.93,
    'EVENING FREIGHT',
    'FIVE STRINGS  •  NO AMPLIFIER'
  ),

  caption(
    21.5, 24.13,
    'RIGHT OF WAY',
    'ESTABLISHED 1904'
  ),

  caption(
    26, 29.25,
    '02  /  THE CATHEDRAL OF ICE',
    'RECOVERY CABLES AHEAD'
  ),

  caption(
    29.92, 32.61,
    'CLEMENTINE  •  FETCH'
  ),

  caption(
    33.55, 35.91,
    'RETURN RECEIPT',
    'SIGNED WITH ONE PAW'
  ),

  caption(
    36.75, 39.19,
    'CLEARANCE: THREE INCHES'
  ),

  caption(
    40, 43.31,
    '03  /  THE MERIDIAN EXCHANGE',
    'CENTRAL COLLECTION AUTHORITY'
  ),

  caption(
    43.65, 44.87,
    'FINAL NOTICE'
  ),

  caption(
    44.87, 47.25,
    'THE LONG REST',
    'ONE MEASURE OF ABSOLUTE SILENCE'
  ),

  caption(
    48, 51.27,
    'THE DEEDHOLDER',
    'MERIDIAN TRUST  /  STELLAR COLLECTION VESSEL'
  ),

  caption(
    52.15, 54.47,
    'BREAK THE RECEIVERS'
  ),

  caption(
    55.17, 57.87,
    'THE LAST MEASURE'
  ),

  caption(
    58.77, 60.91,
    'ACCOUNT CLOSED'
  ),

  caption(
    61.11, 63.91,
    'NINE MINUTES REMAINING'
  )
]);

// Editor time never slows. Only the fixed simulation consumes scaled time.
// The release is held long enough to read the traveling pressure front.
export const TIME_SCALE_KEYS = Object.freeze([
  [0, 1],
  [7.42, 1],
  [7.54, 0.73],
  [7.83, 1],
  [9.25, 1],
  [9.41, 0.79],
  [10.24, 0.79],
  [10.55, 1],
  [29.92, 1],
  [30.43, 0.87],
  [31.17, 0.79],
  [31.73, 0.79],
  [32.31, 1],
  [44.13, 1],
  [44.81, 0.43],
  [45.09, 0.29],
  [45.93, 0.29],
  [46.45, 0.57],
  [47.08, 1],
  [58.51, 1],
  [58.83, 0.83],
  [59.39, 0.83],
  [60.07, 1],
  [64, 1]
].map(key => Object.freeze(key)));

export const MUSIC_SECTIONS = Object.freeze([
  interval(0, 6, 'porch', {
    name: 'Porch',
    energy: 0.17,
    bar: 0
  }),

  interval(6, 12, 'capture', {
    name: 'The Notice',
    energy: 0.53,
    bar: 4
  }),

  interval(12, 26, 'honeyglass', {
    name: 'Honeyglass',
    energy: 0.87,
    bar: 9
  }),

  interval(26, 40, 'cathedral', {
    name: 'Cathedral',
    energy: 0.83,
    bar: 19
  }),

  interval(40, 48, 'exchange', {
    name: 'The Exchange',
    energy: 1,
    bar: 30
  }),

  interval(48, 61, 'boss', {
    name: 'The Deedholder',
    energy: 1,
    bar: 36
  }),

  interval(61, 64, 'epilogue', {
    name: 'Home',
    energy: 0.13,
    bar: 45
  })
]);

function findInterval(list, time) {
  const t = wrap(time);

  let lo = 0;
  let hi = list.length - 1;

  while (lo <= hi) {
    const middle = (lo + hi) >>> 1;
    const item = list[middle];

    if (t < item.start) {
      hi = middle - 1;
    } else if (t >= item.end) {
      lo = middle + 1;
    } else {
      return item;
    }
  }

  return null;
}

export function findCue(time) {
  return findInterval(CUES, time) ?? CUES[0];
}

export function findShot(time) {
  return findInterval(SHOTS, time) ?? SHOTS[0];
}

export function getCaption(time) {
  const item = findInterval(CAPTIONS, time);

  if (!item) return null;

  const elapsed = wrap(time) - item.start;

  const progress = saturate(
    elapsed / Math.max(0.001, item.duration)
  );

  const fadeIn = Math.min(0.23, item.duration * 0.15);
  const fadeOut = Math.min(0.29, item.duration * 0.17);

  const opacity =
    smooth(0, fadeIn, elapsed) *
    (1 - smooth(
      item.duration - fadeOut,
      item.duration,
      elapsed
    ));

  return {
    ...item,
    progress,
    opacity,
    alpha: opacity
  };
}

export function getTimeScale(time) {
  const t = wrap(time);

  let lo = 0;
  let hi = TIME_SCALE_KEYS.length - 1;

  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;

    if (TIME_SCALE_KEYS[mid][0] <= t) lo = mid;
    else hi = mid;
  }

  const a = TIME_SCALE_KEYS[lo];
  const b = TIME_SCALE_KEYS[hi];

  return clamp(
    lerp(a[1], b[1], smooth(a[0], b[0], t)),
    0.025, 2
  );
}

export function getMusicSection(time) {
  return findInterval(MUSIC_SECTIONS, time) ?? MUSIC_SECTIONS[0];
}