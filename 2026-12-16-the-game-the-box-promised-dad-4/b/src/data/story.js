// Every word in the game. The voice is that of a municipal department and a lender,
// both of whom are completely serious. So is Len.

export const TITLE = 'HOME BY SIX';
export const TAGLINE = 'The city is being repossessed. Dinner is at six.';
export const HERO_NAME = 'Len Dombek';
export const CITY = 'Port Solace';
export const DEPARTMENT = 'Port Solace Municipal Emergencies';
export const LENDER = 'Evergreen Perpetual';

export const HERO_FILE = {
  name: HERO_NAME,
  badge: 'L. DOMBEK',
  grade: 'Field Technician, Grade 4',
  shift: 'Day shift',
  stencil: 'MUNICIPAL\nEMERGENCIES',
  age: 40,
  looks: 50,
};

// Minutes since midnight to "07:10".
export function formatClock(minutes) {
  const day = 24 * 60;
  const total = ((Math.floor(minutes) % day) + day) % day;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const DINNER_MINUTES = 18 * 60;

// City time at the start and the end of each part of the day; the HUD clock runs between.
export const DAY_CLOCK = {
  title: [5 * 60 + 58, 6 * 60],
  morning: [6 * 60, 6 * 60 + 4],
  promenade: [7 * 60 + 10, 11 * 60 + 45],
  waterworks: [12 * 60 + 30, 15 * 60 + 50],
  grid: [16 * 60 + 40, 17 * 60 + 10],
  arena: [17 * 60 + 15, 17 * 60 + 41],
  home: [17 * 60 + 58, 17 * 60 + 59],
};

export const CONTROLS = [
  { keys: 'Arrows / WASD', label: 'Move, climb' },
  { keys: 'Z / K', label: 'Jump' },
  { keys: 'Down + Jump', label: 'Slide' },
  { keys: 'Space', label: 'Fire' },
  { keys: 'X', label: 'Back Crack' },
  { keys: 'Enter', label: 'Pause' },
];

export const STAGE_CARDS = {
  morning: { clock: '06:00', name: 'Depot 3', note: 'Tuesday.' },
  promenade: { clock: '07:10', name: 'Palm Promenade', note: 'Repossession in progress. Please use the other pavement.' },
  waterworks: { clock: '12:30', name: 'Waterworks 9', note: 'Lunch, thirty minutes, unpaid.' },
  grid: { clock: '16:40', name: 'The Grid', note: 'All remaining machines. One remaining technician.' },
  arena: { clock: '17:15', name: 'The Citadel', note: 'The final instalment is due.' },
  home: { clock: '17:58', name: '14 Alder Row', note: 'Two minutes early.' },
};

// One short line per moment of the trailer.
export const CAPTIONS = {
  title: 'Port Solace has missed a payment.',
  van: '06:00. The last of the coffee.',
  face: 'Len Dombek. Forty.',
  clockIn: 'Clocked in.',
  go: 'He would like to be home by six.',

  promenadeStart: '07:10. They have come for the domes.',
  promenadeJump: 'His knees advised against it.',
  promenadeCoffee: 'Coffee.',
  promenadeBailiff: 'A bailiff. He has a form for that.',
  promenadeDive: 'Final notice. The fourth one today.',
  promenadeEnd: 'Promenade: still ours.',

  waterworksStart: '12:30. Lunch.',
  waterworksLadder: 'The lift is being looked into.',
  waterworksNearMiss: 'Close. He has had closer.',
  waterworksCall: 'He always picks up.',
  waterworksMilk: 'Milk: acquired.',
  waterworksChain: 'He is not running. He is leaving briskly.',

  gridStart: '16:40. Everyone else has gone home.',
  gridCrowd: 'Twenty-six machines. One lower back.',
  special: 'THE BACK CRACK',
  specialAfter: 'Oh, that is better.',

  bossRise: '17:15. The Balloon Payment.',
  bossFight: 'He will deal with it now, so it is dealt with.',
  bossMilk: 'Not the milk.',
  bossLast: 'It is seventeen minutes to the bus.',
  bossEnd: 'Account closed.',

  home: '17:58.',
  homeLast: 'Two minutes early.',
};

// Incoming calls. `seconds` is how long a line stays up; `reply` is what Len says to end it.
export const CALLS = [
  {
    id: 'milk',
    from: 'Marta',
    lines: [
      { who: 'Marta', text: 'Are you busy?', seconds: 1.1 },
      { who: 'Len', text: 'No, no. Go ahead.', seconds: 1.2 },
      { who: 'Marta', text: 'We are out of milk.', seconds: 1.3 },
    ],
    reply: 'Milk. Got it.',
  },
  {
    id: 'trip',
    from: 'Pia',
    lines: [
      { who: 'Pia', text: 'Dad, I need forty for the museum.', seconds: 1.8 },
      { who: 'Len', text: 'By when?', seconds: 0.9 },
      { who: 'Pia', text: 'By yesterday.', seconds: 1.3 },
    ],
    reply: 'Look in the blue jar.',
  },
  {
    id: 'hamster',
    from: 'Theo',
    lines: [
      { who: 'Theo', text: 'Can a hamster eat a battery?', seconds: 1.7 },
      { who: 'Len', text: 'No. Did he?', seconds: 1.1 },
      { who: 'Theo', text: 'It was a general question.', seconds: 1.5 },
    ],
    reply: 'Put your mother on.',
  },
  {
    id: 'news',
    from: 'Marta',
    lines: [
      { who: 'Marta', text: 'Is that you on the news?', seconds: 1.4 },
      { who: 'Len', text: 'Which channel?', seconds: 1 },
      { who: 'Marta', text: 'You are not wearing the scarf.', seconds: 1.6 },
    ],
    reply: 'It is in the van. It is a good scarf.',
  },
  {
    id: 'shoes',
    from: 'Pia',
    lines: [
      { who: 'Pia', text: 'Theo has grown again.', seconds: 1.4 },
      { who: 'Len', text: 'Since this morning?', seconds: 1.2 },
      { who: 'Pia', text: 'His shoes say so.', seconds: 1.3 },
    ],
    reply: 'Friday. We will do shoes on Friday.',
  },
  {
    id: 'dinner',
    from: 'Marta',
    lines: [
      { who: 'Marta', text: 'It is the dumplings tonight.', seconds: 1.5 },
      { who: 'Len', text: 'The good ones?', seconds: 1.1 },
      { who: 'Marta', text: 'The good ones. Six o\'clock.', seconds: 1.5 },
    ],
    reply: 'I will be there.',
  },
];

// Paperwork the machines announce, print and stamp on things.
export const ENEMY_LABELS = {
  reminder: {
    name: 'Courtesy Reminder',
    phrases: ['THIS IS A COURTESY', 'PERHAPS IT SLIPPED YOUR MIND', 'KIND REGARDS', 'PLEASE DISREGARD IF PAID'],
  },
  notice: {
    name: 'Final Notice',
    phrases: ['FINAL NOTICE', 'FINAL FINAL NOTICE', 'OPEN IMMEDIATELY', 'DO NOT IGNORE THIS ROCKET'],
  },
  bailiff: {
    name: 'Bailiff',
    phrases: ['SEIZED', 'SIGN HERE', 'AND HERE', 'INITIAL EACH PAGE'],
  },
  clamp: {
    name: 'Clamp',
    phrases: ['IMMOBILISED', 'DO NOT MOVE THIS MAN', 'RELEASE FEE APPLIES'],
  },
  appraiser: {
    name: 'Appraiser',
    phrases: ['DOME, USED: 40.00', 'PALM TREE: 3.50', 'TECHNICIAN, WORN: 12.00', 'STAIRS, SOME: 8.00'],
  },
  interest: {
    name: 'Compound Interest',
    phrases: ['4.9%', '9.8%', '19.6%', '39.2%'],
  },
  boss: {
    name: 'The Balloon Payment',
    phrases: ['AMOUNT DUE', 'DUE NOW', 'ALL OF IT', 'PLUS FEES', 'INSUFFICIENT FUNDS', 'PAID IN FULL'],
  },
};

// Printed signs around the city.
export const SIGNS = {
  promenade: ['PALM PROMENADE', 'NO REPOSSESSION\nON SUNDAYS', 'KEEP OFF\nTHE DOMES', 'BUS 14\nEVERY 20 MIN', 'PROPERTY OF\nEVERGREEN PERPETUAL'],
  waterworks: ['WATERWORKS 9', 'LIFT OUT OF ORDER\nSINCE MARCH', 'MIND YOUR HEAD', 'DAYS WITHOUT\nINCIDENT: 0', 'LUNCH AREA'],
  grid: ['THE GRID', 'NO THROUGH ROAD', 'PAY HERE', 'CAUTION\nHORIZON'],
  arena: ['CITADEL\nVISITORS LEFT', 'BALANCE DUE', 'NO BALLOONS'],
  home: ['14'],
};

export const PAUSE_TEXT = {
  title: 'ON BREAK',
  note: 'Breaks are deducted.',
  resume: 'Enter: back to work',
};

export const RETRY_TEXT = {
  title: 'SIT DOWN FOR A MINUTE',
  note: 'He gets up again. He always does.',
};

const EARNINGS = [
  { label: 'One (1) day, basic', amount: 148 },
  { label: 'Hazard allowance', amount: 4.5 },
  { label: 'Overtime, not pre-approved', amount: 0 },
];

const DEDUCTIONS = [
  { label: 'Armour hire, compulsory', amount: 18 },
  { label: 'Armour cleaning', amount: 9.5 },
  { label: 'Ammunition used in city rescue', amount: 24.72 },
  { label: 'Lunch break, interrupted', amount: 7.25 },
  { label: 'Van parking during emergency', amount: 35 },
  { label: 'Citadel, contribution towards', amount: 11 },
];

const sum = (rows) => rows.reduce((total, row) => total + row.amount, 0);

export const PAYSLIP = {
  title: 'PAYSLIP',
  employer: DEPARTMENT,
  employee: HERO_NAME,
  grade: HERO_FILE.grade,
  period: 'Tuesday',
  currency: '',
  earnings: EARNINGS,
  // Added to the earnings: score * perPoint.
  bonus: { label: 'Performance bonus', perPoint: 0.00001 },
  deductions: DEDUCTIONS,
  gross: sum(EARNINGS),
  deducted: sum(DEDUCTIONS),
  net: Math.round((sum(EARNINGS) - sum(DEDUCTIONS)) * 100) / 100,
  netLabel: 'To be paid',
  milkSafe: 'Milk, one carton: intact. Not a reimbursable expense.',
  milkLost: 'Milk: none. Marta says it is fine.',
  footer: 'City saved: yes. See you tomorrow.',
};