// HOME BY SIX — every word of the fiction, and the trailer timeline of director mode.

export const TITLE = {
  name: 'HOME BY SIX',
  sub: 'A WORKING DAY IN THREE STAGES',
  tagline: 'The city is being repossessed. Dinner is at six.',
  credit: 'MERIDIA MUNICIPAL WORKS · HAZARD ABATEMENT · SECOND SHIFT',
  prompt: 'PRESS ANY KEY TO CLOCK IN'
};

export const HERO = {
  name: 'Walt Dombrowski',
  short: 'WALT',
  job: 'Hazard Abatement Technician II',
  badge: 'MMW-4471',
  age: 40,
  looks: 50,
  employer: 'Meridia Municipal Works',
  yearsOfService: 17,
  shift: 'Second shift, Tuesday',
  car: 'A hatchback with one grey door',
  complaintsFiled: 0
};

export const VILLAIN = {
  company: 'Halcyon Reclamation',
  slogan: 'YOUR NEIGHBOURHOOD, RECLAIMED.',
  plan: 'Foreclose on Meridia block by block and plant a palm resort on the rubble.',
  notices: ['FINAL NOTICE', 'PAST DUE', 'FORECLOSED', 'NOTICE OF RECLAMATION', 'SEIZED']
};

// One entry per stage, in STAGE_ORDER of src/data/levels.js.
export const STAGE_INFO = [
  { id: 'esplanade', name: 'PALM ESPLANADE', clock: '4:47 PM', sub: 'Notices are being served.' },
  { id: 'stacks', name: 'PUMP STATION 6 "THE STACKS"', clock: '5:12 PM', sub: 'Four ladders. Two knees.' },
  { id: 'grid', name: 'THE GRID', clock: '5:38 PM', sub: 'Twenty-two minutes to dinner.' },
  { id: 'arena', name: 'THE CLOSER', clock: '5:51 PM', sub: 'Senior Vice President of Reclamation' }
];

// Caption headline for every trailer moment. CAPTION_SUBS holds the optional second line.
export const CAPTIONS = {
  title: 'TUESDAY. SECOND SHIFT.',
  clockIn: '4:47 PM — CLOCK IN',
  closeUp: 'WALT DOMBROWSKI, 40',
  go: '"ALRIGHT."',
  s1a: 'STAGE 1 — PALM ESPLANADE',
  s1b: 'BAILIFFS. COMPOUND INTEREST.',
  s1c: 'TIME-AND-A-HALF',
  s2a: 'STAGE 2 — PUMP STATION 6',
  s2b: 'NEAR MISS',
  s2c: 'INCOMING CALL: LINDA',
  s2d: 'CHAIN REACTION',
  s3a: 'STAGE 3 — THE GRID',
  s3crowd: 'EVERYONE AT ONCE',
  s3b: 'THE ADJUSTMENT',
  bossRise: 'THE CLOSER',
  boss1: 'IT WOULD LIKE A SIGNATURE',
  boss2: 'HE DOES NOT SIGN',
  boss3: 'FINAL NOTICE',
  bossDead: 'ACCOUNT CLOSED',
  ending: '6:04 PM. CLOSE ENOUGH.'
};

export const CAPTION_SUBS = {
  title: 'Meridia Municipal Works, Hazard Abatement',
  clockIn: 'Dinner is at 6:00.',
  closeUp: 'Hazard Abatement Technician II. Bad knee. Very good at this.',
  go: 'He has never once complained.',
  s1a: 'The bank is repossessing the city. Walt is the city.',
  s1b: 'He has dealt with both before.',
  s1c: 'Combos are paid like overtime.',
  s2a: 'Four ladders. Two knees.',
  s2b: 'The slide is not doctor-approved.',
  s2c: '"Two percent. Not the blue one."',
  s2d: 'Technically in the job description.',
  s3a: '5:38 PM. Twenty-two minutes to dinner.',
  s3crowd: 'It is still only Tuesday.',
  s3b: 'Lumbar support, fully discharged.',
  bossRise: 'Senior Vice President of Reclamation',
  boss1: 'Weak point: the stamp arm.',
  boss2: 'Weak points: the pen and the monocle.',
  boss3: 'The books are open.',
  bossDead: '5:58 PM. Two minutes to spare.',
  ending: 'He remembered the milk.'
};

// Helmet-phone interruptions. Lines are shown one after the other; reply is Walt, deadpan.
export const CALLS = [
  {
    id: 'linda', from: 'LINDA', tag: 'Home',
    lines: ["Walt? It's me.", "We're out of milk.", 'Two percent. Not the blue one.'],
    reply: 'Two percent. Got it.',
    errand: 'Milk, 2% (not the blue one)',
    bonus: 2000
  },
  {
    id: 'josie', from: 'JOSIE (9)', tag: 'Home',
    lines: ['Dad. Dad. DAD.', 'Can we get a ferret?', 'Mom said ask you.'],
    reply: 'Ask me after dinner, sweetheart.',
    errand: 'Ferret: discuss after dinner',
    bonus: 1500
  },
  {
    id: 'bank', from: 'FIRST MERIDIA SAVINGS', tag: 'Automated call',
    lines: ['This is a courtesy reminder.', 'Your mortgage payment is due on the 1st.', 'To hear this again, press 1.'],
    reply: 'I know. I know it is.',
    errand: 'Mortgage, due the 1st',
    bonus: 1000
  },
  {
    id: 'gary', from: 'GARY (DISPATCH)', tag: 'Work',
    lines: ['Walt, buddy. Quick one.', 'Can you cover Saturday?', "Dennis has a thing. It's a boat thing."],
    reply: '... Yeah. Sure, Gary.',
    errand: 'Cover Saturday for Dennis',
    bonus: 1500
  },
  {
    id: 'danny', from: 'DANNY (14)', tag: 'Home',
    lines: ['Hey. So.', 'I need a permission slip signed.', "It's due tomorrow. Also forty dollars."],
    reply: 'Leave it on the fridge.',
    errand: 'Permission slip + $40 (fridge)',
    bonus: 1500
  },
  {
    id: 'dentist', from: 'DR. OKAFOR, DDS', tag: 'Reminder',
    lines: ['Hello, Mr. Dombrowski.', 'Your cleaning is Thursday at 7:40 AM.', 'Please arrive ten minutes early.'],
    reply: 'Seven thirty. Sure.',
    errand: 'Dentist, Thursday 7:40 AM',
    bonus: 1000
  }
];

// Shown when a power-up is collected.
export const TOASTS = {
  coffee: 'SECOND WIND — coffee, black, lukewarm. Rapid fire.',
  ibuprofen: 'IBUPROFEN — two, with no water.',
  sandwich: 'TURKEY ON RYE — Linda cut it diagonally.',
  overtime: 'OVERTIME SLIP — signed. Score at time-and-a-half.',
  drawing: 'BEST DAD — crayon on paper. Absorbs one hit.',
  nozzle: 'WIDE-PATTERN NOZZLE — three-way shot. Sign it back in.',
  lumbar: 'LUMBAR CELL — The Adjustment is charging.'
};

// Pay grades by final score.
export const RANKS = [
  { min: 0, name: 'PROBATIONARY' },
  { min: 15000, name: 'TECHNICIAN I' },
  { min: 40000, name: 'TECHNICIAN II' },
  { min: 80000, name: 'TECHNICIAN II, WITH COMMENDATION' },
  { min: 130000, name: 'EMPLOYEE OF THE MONTH (PARKING SPOT NOT INCLUDED)' },
  { min: 200000, name: 'BEST DAD' }
];

export const ENDING = {
  caption: '6:04 PM. Close enough.',
  note: 'DINNER 6:00  — L.',
  clock: '6:04 PM',
  line: 'He remembered the milk.',
  plate: 'Meatloaf. Still warm.',
  fridge: 'BEST DAD',
  carton: '2% MILK'
};

export const CONTROLS = [
  ['← → / A D', 'Move'],
  ['↑ ↓ / W S', 'Climb, aim up'],
  ['Z / K', 'Jump'],
  ['↓ + Z', 'Slide, drop through'],
  ['SPACE', 'Fire'],
  ['X', 'Special: The Adjustment'],
  ['ENTER', 'Pause']
];

export const UI = {
  pause: 'ON BREAK',
  pauseSub: 'Fifteen minutes, unpaid. Enter to resume.',
  gameOver: 'SENT HOME EARLY',
  gameOverSub: 'Dinner will be kept warm. Press Space to clock back in.',
  dinner: 'MIN TO DINNER',
  late: 'MIN LATE',
  special: 'LUMBAR',
  specialReady: 'X — THE ADJUSTMENT',
  director: 'DIRECTOR MODE — press any key to play',
  stageClear: 'SECTOR ABATED',
  nearMiss: 'NEAR MISS',
  multitask: 'MULTITASKING',
  shieldBroken: 'DRAWING TORN. STILL BEST DAD.',
  incoming: 'INCOMING CALL'
};

export const PAYSLIP = {
  header: 'MERIDIA MUNICIPAL WORKS — PAY STUB',
  employee: 'DOMBROWSKI, W. · MMW-4471',
  lines: { score: 'GROSS', combo: 'BEST OVERTIME RATE', errands: 'ERRANDS LOGGED', clock: 'CLOCKED OUT', rank: 'GRADE' },
  deductions: ['Mortgage', 'Ferret fund (pending)', 'Knee'],
  footer: 'See you tomorrow, Walt.'
};

// Banner text when the boss changes phase.
export const BOSS_LINES = {
  rise: 'PLEASE HOLD FOR THE SENIOR VICE PRESIDENT.',
  1: 'INITIAL OFFER',
  2: 'COUNTER-OFFER',
  3: 'FINAL NOTICE',
  dead: 'ACCOUNT CLOSED'
};

export const LOOP_SECONDS = 64;

// The trailer. Times are real seconds since director mode started; entries are contiguous.
//
//   scene    'title' | 'clockIn' | 'bossRise' | 'ending' (cutscenes) or 'play' (real gameplay with
//            the autopilot). Consecutive entries with the same cutscene share one cutscene run.
//   stage    level id that must be loaded during the entry.
//   beat     level beat to place Walt at when the entry starts (null = carry on where he is).
//            The director only cuts when he is further than CFG.director.beatSnap from it.
//   caption  key into CAPTIONS / CAPTION_SUBS.
//   cam      CameraRig mode.
//   action   for 'play': the autopilot goal mode ('advance' | 'hold' | 'climb' | 'boss');
//            for cutscenes: the name of the moment.
//   goalX    optional: where an advancing autopilot stops and holds its ground.
//   cut      transition into the entry: 'whip' | 'flash' | 'fade' | 'hard' | null.
//   card     true = show the stage card.
//   music    track id to have playing.
//   cues     [{t, cmd, arg}] fired once when the timeline passes t. Commands:
//            'blast' (arg relX -1..1: distant background explosion), 'whip' (arg dir), 'push' (arg amount),
//            'call' (arg call id), 'wave' (arg wave id: fire it now if it has not fired),
//            'volley' (arg count: turret-style burst that passes close over Walt),
//            'chain' (arg chain id: make sure the tank chain is lit), 'special' (fill the meter and use it),
//            'slowmo' (arg {scale, sec}), 'sting' (arg music sting), 'bossHp' (arg fraction: wear the boss
//            down to at most this), 'bossFinish' (boss.forceFinish()).
export const TIMELINE = [
  {
    t0: 0, t1: 6, scene: 'title', stage: 'esplanade', beat: 'title', caption: 'title', cam: 'title',
    action: 'pose', goalX: null, cut: 'hard', card: false, music: 'title',
    cues: [{ t: 0.9, cmd: 'blast', arg: 0.35 }, { t: 2.7, cmd: 'blast', arg: -0.2 }, { t: 4.3, cmd: 'blast', arg: 0.6 }]
  },
  {
    t0: 6, t1: 8.4, scene: 'clockIn', stage: 'esplanade', beat: 'car', caption: 'clockIn', cam: 'free',
    action: 'punchClock', goalX: null, cut: 'flash', card: false, music: 'intro',
    cues: [{ t: 7.2, cmd: 'blast', arg: 0.5 }]
  },
  {
    t0: 8.4, t1: 10.6, scene: 'clockIn', stage: 'esplanade', beat: null, caption: 'closeUp', cam: 'closeUp',
    action: 'face', goalX: null, cut: 'hard', card: false, music: 'intro',
    cues: [{ t: 9.5, cmd: 'blast', arg: -0.4 }]
  },
  {
    t0: 10.6, t1: 12, scene: 'clockIn', stage: 'esplanade', beat: null, caption: 'go', cam: 'chaseLow',
    action: 'walkIn', goalX: null, cut: 'hard', card: false, music: 'intro',
    cues: []
  },

  // ---- stage 1: Palm Esplanade
  {
    t0: 12, t1: 16.8, scene: 'play', stage: 'esplanade', beat: 'go', caption: 's1a', cam: 'chaseLow',
    action: 'advance', goalX: null, cut: null, card: true, music: 'stage1',
    cues: [{ t: 13.6, cmd: 'blast', arg: 0.4 }, { t: 15.4, cmd: 'blast', arg: -0.3 }]
  },
  {
    t0: 16.8, t1: 21.6, scene: 'play', stage: 'esplanade', beat: 'plaza', caption: 's1b', cam: 'action',
    action: 'advance', goalX: null, cut: 'whip', card: false, music: 'stage1',
    cues: [{ t: 18.6, cmd: 'blast', arg: 0.2 }, { t: 20.2, cmd: 'chain', arg: 1 }]
  },
  {
    t0: 21.6, t1: 26, scene: 'play', stage: 'esplanade', beat: 'bridge', caption: 's1c', cam: 'chaseLow',
    action: 'advance', goalX: null, cut: 'whip', card: false, music: 'stage1',
    cues: [{ t: 23.2, cmd: 'blast', arg: 0.55 }, { t: 24.8, cmd: 'blast', arg: -0.1 }]
  },

  // ---- stage 2: The Stacks
  {
    t0: 26, t1: 29.6, scene: 'play', stage: 'stacks', beat: 'ladders', caption: 's2a', cam: 'action',
    action: 'climb', goalX: null, cut: 'flash', card: true, music: 'stage2',
    cues: [{ t: 27.8, cmd: 'blast', arg: 0.3 }]
  },
  {
    t0: 29.6, t1: 33.2, scene: 'play', stage: 'stacks', beat: 'gauntlet', caption: 's2b', cam: 'chaseLow',
    action: 'climb', goalX: null, cut: 'whip', card: false, music: 'stage2',
    cues: [{ t: 31.5, cmd: 'volley', arg: 3 }, { t: 32.3, cmd: 'volley', arg: 3 }]
  },
  {
    t0: 33.2, t1: 36.6, scene: 'play', stage: 'stacks', beat: 'call', caption: 's2c', cam: 'action',
    action: 'advance', goalX: 88, cut: 'whip', card: false, music: 'stage2',
    cues: [{ t: 33.45, cmd: 'call', arg: 'linda' }, { t: 34.6, cmd: 'push', arg: 0.25 }]
  },
  {
    t0: 36.6, t1: 40, scene: 'play', stage: 'stacks', beat: 'tanks', caption: 's2d', cam: 'wide',
    action: 'climb', goalX: 96.5, cut: null, card: false, music: 'stage2',
    cues: [{ t: 38.35, cmd: 'chain', arg: 1 }, { t: 38.55, cmd: 'slowmo', arg: { scale: 0.45, sec: 0.5 } }, { t: 39.2, cmd: 'blast', arg: 0.1 }]
  },

  // ---- stage 3: The Grid
  {
    t0: 40, t1: 43, scene: 'play', stage: 'grid', beat: 'crowdRun', caption: 's3a', cam: 'chaseLow',
    action: 'advance', goalX: 68, cut: 'flash', card: true, music: 'stage3',
    cues: [{ t: 42.2, cmd: 'wave', arg: 'crowd' }]
  },
  {
    t0: 43, t1: 44.7, scene: 'play', stage: 'grid', beat: null, caption: 's3crowd', cam: 'wide',
    action: 'hold', goalX: 68, cut: null, card: false, music: 'stage3',
    cues: [{ t: 43.1, cmd: 'wave', arg: 'crowd' }]
  },
  {
    t0: 44.7, t1: 48, scene: 'play', stage: 'grid', beat: null, caption: 's3b', cam: 'wide',
    action: 'hold', goalX: 68, cut: null, card: false, music: 'stage3',
    cues: [{ t: 44.9, cmd: 'special', arg: null }, { t: 45.0, cmd: 'sting', arg: 'special' }, { t: 46.9, cmd: 'blast', arg: 0.3 }]
  },

  // ---- boss: The Closer
  {
    t0: 48, t1: 51, scene: 'bossRise', stage: 'arena', beat: 'start', caption: 'bossRise', cam: 'boss',
    action: 'rise', goalX: null, cut: 'flash', card: true, music: 'boss',
    cues: [{ t: 48.05, cmd: 'sting', arg: 'bossRise' }]
  },
  {
    t0: 51, t1: 54.4, scene: 'play', stage: 'arena', beat: null, caption: 'boss1', cam: 'boss',
    action: 'boss', goalX: null, cut: null, card: false, music: 'boss',
    cues: [{ t: 54.3, cmd: 'bossHp', arg: 0.66 }]
  },
  {
    t0: 54.4, t1: 57.2, scene: 'play', stage: 'arena', beat: null, caption: 'boss2', cam: 'boss',
    action: 'boss', goalX: null, cut: null, card: false, music: 'boss',
    cues: [{ t: 57.1, cmd: 'bossHp', arg: 0.33 }]
  },
  {
    t0: 57.2, t1: 59, scene: 'play', stage: 'arena', beat: null, caption: 'boss3', cam: 'boss',
    action: 'boss', goalX: null, cut: null, card: false, music: 'boss',
    cues: [{ t: 58.85, cmd: 'bossHp', arg: 0.04 }]
  },
  {
    t0: 59, t1: 61, scene: 'play', stage: 'arena', beat: null, caption: 'bossDead', cam: 'boss',
    action: 'hold', goalX: null, cut: null, card: false, music: 'boss',
    cues: [{ t: 59.0, cmd: 'bossFinish', arg: null }, { t: 59.1, cmd: 'sting', arg: 'victory' }]
  },

  // ---- home
  {
    t0: 61, t1: 64, scene: 'ending', stage: 'arena', beat: null, caption: 'ending', cam: 'ending',
    action: 'kitchen', goalX: null, cut: 'fade', card: false, music: 'ending',
    cues: []
  }
];