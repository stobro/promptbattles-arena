// Everything that is written on the glass, and the score behind it.
//
// Hud(rootElement, ctx)   reads ctx.hero, ctx.score, ctx.stages, ctx.boss and ctx.time by itself
//   setMode      'title'   title lockup and controls: the left half in landscape, the upper
//                          third in portrait. Len belongs on the right, or below.
//                'game'    gauges at the edges, captions, cards, calls
//                'cinema'  captions and cards only
//                'pause'   game, with the notice of a break on top
//                'end'     captions and the payslip, lower left in landscape
//   caption(text, seconds)          one at a time, lower left
//   stageCard({ clock, name, note }, seconds)
//   showCall(call) / hideCall()     runs through the lines by itself, then through the reply
//   popScore(position, text, sub)   position in the world
//   showPayslip(data)               data fills the gaps in PAYSLIP, { score, milk, ... };
//                                   null takes it away again
//   bossBar(0..1 | null, name)      also follows bossStart and bossGone
//   clear()                         for cuts: removes captions, cards, calls, numbers
//
// Score(bus) counts by listening. Hits raise the pay rate, time and injuries lower it.
//
// The style sheet sits in the cascade layer "hud", so anything in index.html overrides it.
//
// Events sent: score { points, value, x, y, label, quiet }  combo { label, multiplier, level }
//              callShown { id }  callLine { who, text, seconds }  callDone { id }

import { Vector3 } from 'three';
import { clamp, damp } from '../core/math.js';
import { COMBO } from '../data/tuning.js';
import {
  TITLE, TAGLINE, HERO_NAME, CONTROLS, DAY_CLOCK, DINNER_MINUTES, DEPARTMENT, PAYSLIP, formatClock,
} from '../data/story.js';

const FIRST_NAME = HERO_NAME.split(' ')[0];
const COMBO_SECONDS = 2.8;
const POPS = 16;
const POP_SECONDS = 0.95;

// ================================================================ score
export class Score {
  constructor(bus = null) {
    this.bus = bus;
    this.best = 0;
    this._steps = [...COMBO].sort((a, b) => a.hits - b.hits);
    this.reset();
    if (!bus) return;
    const at = (e) => ({ x: e.x, y: e.y });
    bus.on('enemyHit', () => this.hit());
    bus.on('bossHit', (e) => {
      this.hit();
      this.add(e.damage * 12, at(e), { quiet: true });
    });
    bus.on('enemyDown', (e) => this.add(e.points, at(e), { label: e.label }));
    bus.on('bossDefeated', (e) => this.add(e.points, at(e), { label: 'Settled in full' }));
    bus.on('shieldBreak', (e) => this.add(200, at(e), { label: 'Door returned' }));
    bus.on('destroyed', (e) => this.add(50, at(e)));
    bus.on('nearMiss', (e) => this.add(50, at(e), { label: 'Near miss' }));
    bus.on('pickup', (e) => this.add(25, at(e), { quiet: true }));
    bus.on('heroHurt', () => this._break());
    bus.on('power', (e) => {
      if (e.type === 'overtime') this.overtime = e.seconds;
    });
  }

  reset() {
    this.value = 0;
    this.combo = 0;
    this.longest = 0;
    this.kills = 0;
    this.multiplier = 1;
    this.label = '';
    this.level = 0;
    this.overtime = 0;
    this.rest = 0;
  }

  // 0..1, how much of the pause for the next hit is left
  get patience() {
    return this.combo > 0 ? clamp(this.rest / COMBO_SECONDS, 0, 1) : 0;
  }

  hit() {
    this.combo++;
    this.longest = Math.max(this.longest, this.combo);
    this.rest = COMBO_SECONDS;
    this._rate();
  }

  add(points, position = null, { label = '', quiet = false } = {}) {
    const worth = Math.round(points * this.multiplier * (this.overtime > 0 ? 2 : 1));
    if (!(worth > 0)) return 0;
    this.value += worth;
    this.best = Math.max(this.best, this.value);
    if (this.bus) {
      this.bus.emit('score', {
        points: worth, value: this.value, x: position ? position.x : undefined, y: position ? position.y : undefined, label, quiet,
      });
    }
    return worth;
  }

  tick(dt) {
    this.overtime = Math.max(0, this.overtime - dt);
    if (this.combo === 0) return;
    this.rest -= dt;
    if (this.rest <= 0) this._break();
  }

  _break() {
    this.combo = 0;
    this.rest = 0;
    this._rate();
  }

  _rate() {
    let level = 0;
    let found = null;
    this._steps.forEach((step, i) => {
      if (this.combo >= step.hits) {
        found = step;
        level = i + 1;
      }
    });
    const before = this.multiplier;
    this.multiplier = found ? found.mult : 1;
    this.label = found ? found.label : '';
    this.level = level;
    if (this.multiplier > before && this.bus) {
      this.bus.emit('combo', { label: this.label, multiplier: this.multiplier, level });
    }
  }
}

// ================================================================ drawings
const ICONS = {
  coffee: '<path d="M8 9h12v13a3 3 0 0 1-3 3h-6a3 3 0 0 1-3-3zM20 12h2.5a3 3 0 0 1 0 8H20"/><path d="M11 5.500q-1.500-1.500 0-3M16 5.500q-1.500-1.500 0-3"/>',
  heatpatch: '<rect x="4" y="7" width="22" height="16" rx="4"/><path d="M10 19q-2-2 0-4t0-4M15 19q-2-2 0-4t0-4M20 19q-2-2 0-4t0-4"/>',
  glasses: '<circle cx="9" cy="16" r="5"/><circle cx="21" cy="16" r="5"/><path d="M14 15q1-1 2 0M4 15L3 9M26 15l1-6"/>',
  overtime: '<path d="M7 4h16v22l-4-2-4 2-4-2-4 2z"/><path d="M11 11h8M11 15h8M13 19h4"/>',
  milk: '<path d="M9 12l3-6h6l3 6v14H9zM9 12h12M12 6V3h6v3"/><path d="M9 18h12"/>',
};
const icon = (name) => `<svg viewBox="0 0 30 30" aria-hidden="true">${ICONS[name]}</svg>`;

const VERTEBRA = 'M-5.600-4.800Q0-3 5.600-4.800 4.300 0 5.600 4.800 0 3-5.600 4.800-4.300 0-5.600-4.800ZM-1.800 5L1.800 5 .700 9-.700 9Z';

// Letters of the title, drawn on a grid 100 high. The O is a clock, and it says six.
const LETTERS = {
  H: [52, 'M0 0V100M52 0V100M0 50H52'],
  O: [56, 'M0 28V72A28 28 0 0 0 56 72V28A28 28 0 0 0 0 28Z'],
  M: [70, 'M0 100V0L35 54L70 0V100'],
  E: [42, 'M42 0H0V100H42M0 50H34'],
  B: [53, 'M0 0H28A25 25 0 0 1 28 50H0M28 50A25 25 0 0 1 28 100H0V0'],
  Y: [60, 'M-8.400-14L30 50L68.400-14M30 50V100'],
  S: [50, 'M50 19V18A18 18 0 0 0 32 0H18A18 18 0 0 0 0 18V32A18 18 0 0 0 18 50H32A18 18 0 0 1 50 68V82A18 18 0 0 1 32 100H18A18 18 0 0 1 0 82V81'],
  I: [0, 'M0 0V100'],
  X: [56, 'M-7.840-14L63.840 114M63.840-14L-7.840 114'],
};

function titleSvg(title) {
  const words = title.toUpperCase().split(' ');
  if (![...words.join('')].every((letter) => LETTERS[letter])) return null;
  const rows = [words[0], words.slice(1).join(' ')].filter(Boolean);
  let widest = 0;
  const drawn = rows.map((row) => {
    let x = 12;
    let paths = '';
    let hands = '';
    for (const letter of row) {
      if (letter === ' ') {
        x += 28;
        continue;
      }
      const [width, d] = LETTERS[letter];
      paths += `<path transform="translate(${x} 12)" d="${d}"/>`;
      if (letter === 'O') hands += `<path transform="translate(${x} 12)" d="M28 50V30M28 50V74"/>`;
      x += width + 34;
    }
    const total = x - 34 + 12;
    widest = Math.max(widest, total);
    return { paths, hands, total };
  });
  const body = drawn.map(({ paths, hands, total }, i) => {
    const scale = widest / total;
    return `<g transform="translate(0 ${i * 140}) scale(${scale.toFixed(4)} 1)">
      <g clip-path="url(#hud-cut)">
        <g transform="translate(5 5)" stroke="#173aa8">${paths}</g>
        <g stroke="url(#hud-sun)">${paths}</g>
      </g>
      <g class="hud-hands">${hands}</g>
    </g>`;
  }).join('');
  const height = 124 + (rows.length - 1) * 140 + 6;
  return `<svg class="hud-logo" viewBox="-14 -4 ${Math.ceil(widest + 46)} ${height + 8}" role="img" aria-label="${title}">
    <defs>
      <linearGradient id="hud-sun" gradientUnits="userSpaceOnUse" x1="0" y1="-12" x2="0" y2="112">
        <stop offset="0" stop-color="#fff6cf"/><stop offset=".42" stop-color="#ffcf33"/><stop offset="1" stop-color="#ff7d1a"/>
      </linearGradient>
      <clipPath id="hud-cut"><rect x="-30" y="0" width="900" height="124"/></clipPath>
    </defs>
    <g transform="skewX(-6) translate(14 0)" fill="none" stroke-width="24" stroke-linecap="square" stroke-miterlimit="12">${body}</g>
  </svg>`;
}

// ================================================================ style
const STYLE = `
@layer hud {
.hud { position: fixed; inset: 0; overflow: hidden; pointer-events: none; user-select: none; -webkit-user-select: none;
  color: #fff8e6; font: 600 18px/1.2 "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif;
  --navy: #101a4e; --yellow: #ffc926; --blue: #6db4ff; --red: #ff4a4e; --paper: #fff7e0; }
.hud * { box-sizing: border-box; }
.hud p, .hud ul, .hud h2 { margin: 0; padding: 0; list-style: none; font: inherit; }
.hud-layer { position: absolute; inset: 0; opacity: 0; transition: opacity .22s; }
.hud-game { padding: max(1em, env(safe-area-inset-top)) max(1.2em, env(safe-area-inset-right)) 1em max(1.2em, env(safe-area-inset-left));
  text-shadow: 0 .08em .16em rgba(10,14,54,.9), 0 0 .5em rgba(10,14,54,.55); }
.hud[data-mode=game] .hud-game, .hud[data-mode=pause] .hud-game, .hud[data-mode=title] .hud-title, .hud[data-mode=pause] .hud-pause { opacity: 1; }

.hud-back { position: absolute; left: 1.2em; top: 1em; width: 11.500em; }
.hud-row { display: flex; justify-content: space-between; gap: .6em; font-size: .78em; white-space: nowrap; }
.hud-spine { display: block; width: 100%; height: auto; overflow: visible; filter: drop-shadow(0 .1em .12em rgba(10,14,54,.85)); }
.hud-spine path { fill: var(--yellow); stroke: var(--navy); stroke-width: 1.100; transition: fill .2s; }
.hud-spine .is-sore path { fill: var(--red); }
.hud-back.is-hit .hud-spine { animation: hud-wince .34s; }
.hud-back.is-bad .is-sore path { animation: hud-throb .7s infinite alternate; }
.hud-bar { position: relative; height: .42em; margin-top: .3em; background: rgba(16,26,78,.72); border-radius: .21em; overflow: hidden; }
.hud-bar i { position: absolute; inset: 0; background: var(--blue); transform-origin: 0 50%; transform: scaleX(0); }
.hud-special { margin-top: .3em; font-size: .78em; color: #d6e6ff; }
.hud-back.is-ready .hud-special { color: var(--yellow); }
.hud-back.is-ready .hud-meter i { background: var(--yellow); animation: hud-throb .42s infinite alternate; }
.hud-powers { display: flex; gap: .45em; margin-top: .5em; }
.hud-power { width: 2em; display: none; }
.hud-power.is-on { display: block; }
.hud svg { fill: none; stroke: currentColor; stroke-width: 2.200; stroke-linecap: round; stroke-linejoin: round; }
.hud-power svg, .hud-milk svg { display: block; width: 100%; filter: drop-shadow(0 .1em .1em rgba(10,14,54,.9)); }
.hud-power .hud-bar { height: .24em; margin-top: .1em; }
.hud-power .hud-bar i { background: var(--yellow); }

.hud-time { position: absolute; left: 50%; top: .9em; transform: translateX(-50%); display: flex; align-items: center; gap: .55em; }
.hud-clock { font-size: 1.700em; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
.hud-dinner { font-size: .74em; line-height: 1.150; }
.hud-dinner b { display: block; color: var(--yellow); }
.hud-milk { width: 1.800em; transition: opacity .2s; }
.hud-milk.is-gone { opacity: .28; }
.hud-milk.is-tugged { animation: hud-wince .2s infinite; color: var(--yellow); }

.hud-pay { position: absolute; right: 1.2em; top: .9em; text-align: right; }
.hud-value { font-size: 1.700em; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
.hud-rate { margin-top: .25em; min-height: 1.200em; color: var(--yellow); white-space: nowrap; transform-origin: 100% 50%; }
.hud-rate.is-up { animation: hud-stamp .3s; }
.hud-pay .hud-bar { width: 7em; height: .28em; margin-left: auto; transition: opacity .15s; }
.hud-pay .hud-bar i { background: var(--yellow); transform-origin: 100% 50%; }

.hud-boss { position: absolute; left: 50%; bottom: 1.100em; width: min(46%, 34em); transform: translate(-50%, 3.500em); opacity: 0; transition: transform .35s, opacity .35s; }
.hud-boss.is-on { transform: translate(-50%, 0); opacity: 1; }
.hud-boss .hud-bar { height: .62em; border: .1em solid #fff8e6; border-radius: .2em; }
.hud-boss .hud-bar i { background: linear-gradient(90deg, #ff7d1a, #ffc926); }
.hud-boss .hud-bar i.hud-lag { background: #fff8e6; }

.hud-pops { position: absolute; inset: 0; }
.hud-pop { position: absolute; left: 0; top: 0; font-weight: 800; font-size: 1.150em; text-align: center; white-space: nowrap; visibility: hidden; will-change: transform;
  text-shadow: 0 .08em 0 var(--navy), 0 0 .35em var(--navy); color: #fff3bd; }
.hud-pop small { display: block; font-size: .64em; font-weight: 600; color: #fff; }

.hud-caption { position: absolute; left: 1.200em; bottom: 3.600em; max-width: min(34em, calc(100% - 2.400em)); padding: .34em .8em .38em;
  background: var(--yellow); color: var(--navy); font-size: 1.250em; font-weight: 700; border-radius: .16em; opacity: 0; transform: translateX(-1.200em); transition: opacity .16s, transform .22s cubic-bezier(.2,.9,.3,1); }
.hud-caption.is-on { opacity: 1; transform: none; }

.hud-card { position: absolute; left: 1.200em; bottom: 7.200em; max-width: calc(100% - 2.400em); opacity: 0; transform: translateX(-2.500em); transition: opacity .2s, transform .32s cubic-bezier(.15,.9,.25,1);
  text-shadow: 0 .05em 0 var(--navy), 0 0 .6em rgba(10,14,54,.8); }
.hud-card.is-on { opacity: 1; transform: none; }
.hud-card b { display: block; font-size: 4em; line-height: .9; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--yellow); }
.hud-card strong { display: block; font-size: 2.200em; line-height: 1.100; font-weight: 800; }
.hud-card span { display: block; margin-top: .2em; max-width: 26em; font-size: 1.050em; }

.hud-call { position: absolute; right: 1.200em; bottom: 3.600em; width: min(21em, calc(100% - 2.400em)); padding: .75em .9em .85em; background: rgba(16,26,78,.9); border-radius: .8em;
  opacity: 0; transform: translateY(1.500em); transition: opacity .18s, transform .26s cubic-bezier(.2,.9,.3,1); }
.hud-call.is-on { opacity: 1; transform: none; }
.hud-call header { display: flex; align-items: center; gap: .5em; font-size: .86em; color: var(--blue); }
.hud-call header::before { content: ""; width: .6em; height: .6em; border-radius: 50%; background: #54e08a; animation: hud-throb .5s infinite alternate; }
.hud-call p { margin-top: .35em; min-height: 2.400em; font-size: 1.080em; }
.hud-call.is-len p { color: var(--yellow); }

.hud-title { display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 1em; width: 48%; padding: 2em 0 2em 3em; text-shadow: 0 .08em .2em rgba(10,14,54,.95), 0 0 .8em rgba(10,14,54,.7); }
.hud-logo { display: block; width: 100%; max-width: 34em; max-height: 46vh; filter: drop-shadow(0 .16em 0 #0b1442) drop-shadow(0 .5em .9em rgba(8,12,50,.6)); }
.hud-logo .hud-hands { stroke: #fff8e6; stroke-width: 6; stroke-linecap: round; }
.hud-plain { font-size: 4.600em; line-height: .95; font-weight: 800; color: var(--yellow); }
.hud-tagline { font-size: 1.300em; max-width: 24em; }
.hud-keys { display: grid; grid-template-columns: auto auto; gap: .4em 1.500em; }
.hud-keys li { display: flex; align-items: center; gap: .55em; white-space: nowrap; }
.hud-keys kbd { font: inherit; font-size: .84em; padding: .12em .5em .16em; color: var(--navy); background: var(--paper); border-radius: .25em; box-shadow: 0 .16em 0 #a9b4e2; text-shadow: none; }
.hud-start { color: var(--yellow); animation: hud-breathe 1.600s infinite ease-in-out alternate; }

.hud-pause { display: grid; place-content: center; justify-items: center; gap: 1em; background: rgba(14,22,74,.72); }
.hud-pause h2 { font-size: 4em; line-height: 1; font-weight: 800; color: var(--yellow); }

.hud-slip { position: absolute; left: 2.400em; bottom: 7em; width: min(22em, calc(100% - 2.400em)); padding: 1em 1.200em 1.100em; background: var(--paper); color: #22264e; border-radius: .15em; font: 600 .95em/1.450 "Courier New", Consolas, monospace;
  box-shadow: 0 .6em 1.600em rgba(20,10,50,.45); opacity: 0; transform: translateY(2em) rotate(-5deg); transition: opacity .25s, transform .45s cubic-bezier(.2,.9,.3,1); }
.hud-slip.is-on { opacity: 1; transform: rotate(-1.500deg); }
.hud-slip h2 { font-weight: 700; padding-bottom: .35em; margin-bottom: .35em; border-bottom: .12em solid #22264e; }
.hud-slip li { display: flex; justify-content: space-between; gap: 1em; }
.hud-slip li span:last-child { text-align: right; white-space: nowrap; }
.hud-slip .is-minus { color: #c4232f; }
.hud-slip .is-net { margin-top: .35em; padding-top: .35em; border-top: .12em solid #22264e; font-weight: 700; }
.hud-slip p { margin-top: .6em; }

.hud.is-tall .hud-back { width: 9.400em; }
.hud.is-tall .hud-time { top: 5.400em; left: auto; right: 1.200em; transform: none; }
.hud.is-tall .hud-title { width: 100%; height: 46%; justify-content: flex-start; align-items: center; text-align: center; padding: max(1.600em, env(safe-area-inset-top)) 1.400em 0; gap: .7em; }
.hud.is-tall .hud-logo { width: min(92%, 25em); max-height: 24vh; }
.hud.is-tall .hud-tagline { font-size: 1.080em; }
.hud.is-tall .hud-keys { font-size: .88em; gap: .35em 1em; text-align: left; }
.hud.is-tall .hud-boss { width: calc(100% - 2.400em); }
.hud.is-tall .hud-caption { font-size: 1.120em; }
.hud.is-tall .hud-call { bottom: 7.600em; }
.hud.is-tall .hud-card { bottom: 15em; }
.hud.is-tall .hud-slip { left: 1.200em; }

@keyframes hud-throb { from { opacity: 1; } to { opacity: .45; } }
@keyframes hud-breathe { from { opacity: 1; } to { opacity: .6; } }
@keyframes hud-wince { 0%, 100% { transform: none; } 25% { transform: translate(-.25em, .06em) rotate(-1.500deg); } 65% { transform: translate(.22em, -.05em) rotate(1.500deg); } }
@keyframes hud-stamp { from { transform: scale(1.700) rotate(-4deg); } to { transform: none; } }
}`;

// ================================================================ helpers
function el(tag, className, parent, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (parent) parent.append(node);
  return node;
}

function bar(parent, className = '') {
  const box = el('div', `hud-bar ${className}`.trim(), parent);
  return el('i', '', box);
}

// Starts a CSS animation again from the beginning
function replay(node, name) {
  node.classList.remove(name);
  void node.offsetWidth;
  node.classList.add(name);
}

const whole = (value) => Math.round(value).toLocaleString('en-US');
const cash = (value) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function condition(share) {
  if (share >= 1) return 'as usual';
  if (share > 0.7) return 'stiff';
  if (share > 0.45) return 'sore';
  if (share > 0.2) return 'bad';
  return 'very bad';
}

// ================================================================ payslip
function fill(value, data) {
  if (typeof value === 'function') return fill(value(data), data);
  if (typeof value === 'number') return cash(value);
  if (value === null || value === undefined) return '';
  return String(value).replace(/\{(\w+)\}/g, (whole_, key) => {
    const found = data[key];
    if (found === undefined) return '';
    return typeof found === 'number' ? whole(found) : String(found);
  });
}

function slipRow(entry, data) {
  if (typeof entry === 'string' || typeof entry === 'function') return { label: fill(entry, data), value: '' };
  if (Array.isArray(entry)) return { label: fill(entry[0], data), value: fill(entry[1], data) };
  return {
    label: fill(entry.label ?? entry.name ?? entry.text ?? entry.title, data),
    value: fill(entry.value ?? entry.amount ?? entry.sum ?? entry.note, data),
  };
}

// The slip may be a plain list of lines or an object with several lists and a closing remark.
function readSlip(source, data) {
  const slip = { title: 'Payslip', rows: [], net: null, foot: '' };
  if (Array.isArray(source)) {
    slip.rows = source.map((entry) => slipRow(entry, data));
    return slip;
  }
  const table = source || {};
  slip.title = fill(table.title ?? table.heading ?? slip.title, data);
  for (const value of Object.values(table)) {
    if (Array.isArray(value)) for (const entry of value) slip.rows.push(slipRow(entry, data));
  }
  const net = table.net ?? table.total;
  if (net !== undefined && !Array.isArray(net)) {
    slip.net = typeof net === 'object' && net !== null ? slipRow(net, data) : { label: 'Net', value: fill(net, data) };
  }
  const foot = table.footer ?? table.foot ?? table.closing ?? table.note ?? table.remark;
  if (foot !== undefined && !Array.isArray(foot)) slip.foot = fill(foot, data);
  return slip;
}

// ================================================================ hud
export class Hud {
  constructor(rootElement, ctx) {
    this.root = rootElement;
    this.ctx = ctx;
    this.mode = 'title';
    this._camera = null;
    this._v = new Vector3();
    this._seen = {};
    this._value = 0;
    this._captionTime = 0;
    this._cardTime = 0;
    this._call = null;
    this._boss = null;
    this._bossLag = 0;

    if (!document.getElementById('hud-style')) {
      const style = el('style', '', document.head, STYLE);
      style.id = 'hud-style';
    }
    this.root.classList.add('hud');
    this._buildGame();
    this._buildMessages();
    this._buildTitle();
    this._buildPause();
    this.setMode('title');
    this.resize();
    this._listen();
  }

  // ---------------------------------------------------------------- building
  _buildGame() {
    const game = el('div', 'hud-layer hud-game', this.root);

    // His back, top left, where he feels it
    const back = el('div', 'hud-back', game);
    const head = el('div', 'hud-row', back);
    el('span', '', head, 'BACK');
    this._condition = el('span', '', head, '');
    this._spineBox = el('div', '', back);
    const special = el('div', 'hud-special hud-row', back);
    el('span', '', special, 'BACK CRACK');
    this._readyText = el('span', '', special, '');
    this._meter = bar(back, 'hud-meter');
    const powers = el('div', 'hud-powers', back);
    this._powers = {};
    for (const type of ['coffee', 'heatpatch', 'glasses', 'overtime']) {
      const box = el('div', 'hud-power', powers);
      box.innerHTML = icon(type);
      this._powers[type] = { box, fill: bar(box), full: 1, on: false };
    }
    this._back = back;

    // The time
    const time = el('div', 'hud-time', game);
    this._clock = el('div', 'hud-clock', time, '06:00');
    const dinner = el('div', 'hud-dinner', time);
    el('span', '', dinner, 'Dinner');
    el('b', '', dinner, formatClock(DINNER_MINUTES));
    this._milk = el('div', 'hud-milk is-gone', time);
    this._milk.innerHTML = icon('milk');

    // The money
    const pay = el('div', 'hud-pay', game);
    this._valueText = el('div', 'hud-value', pay, '0');
    this._rate = el('div', 'hud-rate', pay, '');
    this._patience = bar(pay);

    // The creditor
    this._bossBox = el('div', 'hud-boss', game);
    const names = el('div', 'hud-row', this._bossBox);
    this._bossName = el('span', '', names, '');
    el('span', '', names, 'outstanding');
    const track = el('div', 'hud-bar', this._bossBox);
    this._bossLagBar = el('i', 'hud-lag', track);
    this._bossFill = el('i', '', track);

    const pops = el('div', 'hud-pops', game);
    this._pops = [];
    for (let i = 0; i < POPS; i++) {
      const box = el('div', 'hud-pop', pops);
      const text = el('span', '', box);
      const sub = el('small', '', box);
      this._pops.push({ box, text, sub, age: POP_SECONDS, x: 0, y: 0, z: 0, size: 1 });
    }
  }

  _buildMessages() {
    this._card = el('div', 'hud-card', this.root);
    this._cardClock = el('b', '', this._card);
    this._cardName = el('strong', '', this._card);
    this._cardNote = el('span', '', this._card);

    this._caption = el('div', 'hud-caption', this.root);
    this._caption.setAttribute('role', 'status');

    this._callBox = el('div', 'hud-call', this.root);
    this._callFrom = el('header', '', this._callBox);
    this._callText = el('p', '', this._callBox);

    this._slip = el('div', 'hud-slip', this.root);
  }

  _keys(parent) {
    const list = el('ul', 'hud-keys', parent);
    for (const { keys, label } of CONTROLS) {
      const item = el('li', '', list);
      el('kbd', '', item, keys);
      el('span', '', item, label);
    }
  }

  _buildTitle() {
    const title = el('div', 'hud-layer hud-title', this.root);
    const logo = titleSvg(TITLE);
    if (logo) title.insertAdjacentHTML('beforeend', logo);
    else el('div', 'hud-plain', title, TITLE);
    el('p', 'hud-tagline', title, TAGLINE);
    this._keys(title);
    el('p', 'hud-start', title, 'Press any key to clock in');
  }

  _buildPause() {
    const pause = el('div', 'hud-layer hud-pause', this.root);
    el('h2', '', pause, 'Break');
    el('p', '', pause, `Unpaid. ${DEPARTMENT} thanks you for being brief.`);
    this._keys(pause);
    el('p', 'hud-start', pause, 'Enter: back to work');
  }

  _buildSpine(count) {
    const step = 14.5;
    const width = count * step + 4;
    let body = '';
    for (let i = 0; i < count; i++) {
      const k = count > 1 ? i / (count - 1) : 0;
      const y = 9 + 3 * Math.sin(k * Math.PI * 2);
      const tilt = 14 * Math.cos(k * Math.PI * 2);
      body += `<g transform="translate(${(2 + step * (i + 0.5)).toFixed(1)} ${y.toFixed(1)}) rotate(${tilt.toFixed(1)})"><path d="${VERTEBRA}"/></g>`;
    }
    this._spineBox.innerHTML = `<svg class="hud-spine" viewBox="0 -1 ${width} 24" aria-hidden="true">${body}</svg>`;
    this._bones = [...this._spineBox.querySelectorAll('g')];
  }

  _listen() {
    const { bus } = this.ctx;
    if (!bus) return;
    bus.on('score', (e) => {
      if (!e.quiet && Number.isFinite(e.x)) this.popScore({ x: e.x, y: e.y + 0.6, z: 0.2 }, `+${whole(e.points)}`, e.label);
    });
    bus.on('combo', () => replay(this._rate, 'is-up'));
    bus.on('heroHurt', () => replay(this._back, 'is-hit'));
    bus.on('interestDoubled', (e) => this.popScore({ x: e.x, y: e.y + 1.2, z: 0.2 }, 'x2', 'Interest'));
    bus.on('milkTaken', (e) => this.popScore({ x: e.x, y: e.y, z: 0.2 }, 'THE MILK'));
    bus.on('bossStart', (e) => this.bossBar(1, e.name));
    bus.on('bossGone', () => this.bossBar(null));
  }

  // ---------------------------------------------------------------- orders
  setMode(mode) {
    this.mode = mode;
    this.root.dataset.mode = mode;
    if (mode !== 'end') this.showPayslip(null);
    if (mode === 'title') this.clear();
  }

  clear() {
    this._captionTime = 0;
    this._cardTime = 0;
    this._caption.classList.remove('is-on');
    this._card.classList.remove('is-on');
    this.hideCall();
    for (const pop of this._pops) {
      pop.age = POP_SECONDS;
      pop.box.style.visibility = 'hidden';
    }
  }

  caption(text, seconds = 2.4) {
    const words = text && typeof text === 'object' ? text.text : text;
    if (!words) {
      this._captionTime = 0;
      this._caption.classList.remove('is-on');
      return;
    }
    this._caption.textContent = words;
    this._captionTime = (text && text.seconds) || seconds;
    this._caption.classList.add('is-on');
  }

  stageCard(card, seconds = 2.3) {
    if (!card) {
      this._cardTime = 0;
      this._card.classList.remove('is-on');
      return;
    }
    this._cardClock.textContent = card.clock || '';
    this._cardName.textContent = card.name || '';
    this._cardNote.textContent = card.note || '';
    this._cardTime = seconds;
    this._card.classList.add('is-on');
  }

  showCall(call) {
    if (!call) return;
    const lines = (call.lines || []).map((entry) => (typeof entry === 'string' ? { text: entry } : entry));
    const replies = call.reply === undefined || call.reply === null ? [] : [].concat(call.reply);
    for (const reply of replies) {
      const entry = typeof reply === 'string' ? { text: reply } : reply;
      lines.push({ ...entry, who: entry.who || FIRST_NAME, len: true });
    }
    this._call = { id: call.id, from: call.from || '', lines, index: -1, left: 0.5 };
    this._callFrom.textContent = this._call.from;
    this._callText.textContent = '';
    this._callBox.classList.remove('is-len');
    this._callBox.classList.add('is-on');
    this._event('callShown', { id: call.id });
  }

  hideCall() {
    if (!this._call) return;
    const { id } = this._call;
    this._call = null;
    this._callBox.classList.remove('is-on');
    this._event('callDone', { id });
  }

  _stepCall(real) {
    const call = this._call;
    if (!call) return;
    call.left -= real;
    if (call.left > 0) return;
    call.index++;
    const entry = call.lines[call.index];
    if (!entry) {
      this.hideCall();
      return;
    }
    const text = entry.text || '';
    const seconds = entry.seconds || clamp(text.length * 0.055, 1.1, 3.2);
    const who = entry.who || call.from;
    const isLen = entry.len || String(who).toLowerCase().startsWith(FIRST_NAME.toLowerCase());
    call.left = seconds;
    this._callFrom.textContent = who;
    this._callText.textContent = text;
    this._callBox.classList.toggle('is-len', !!isLen);
    this._event('callLine', { who, text, seconds });
  }

  popScore(position, text, sub = '') {
    if (!position) return;
    let pop = this._pops[0];
    let busy = 0;
    for (const other of this._pops) {
      if (other.age < POP_SECONDS) busy++;
      if (other.age > pop.age) pop = other;
    }
    pop.age = 0;
    pop.x = position.x;
    pop.y = position.y;
    pop.z = position.z || 0;
    pop.text.textContent = text;
    // With a crowd going up, the figures are enough
    pop.sub.textContent = busy < 4 && sub ? sub : '';
    pop.box.style.visibility = 'visible';
    this._placePop(pop);
  }

  showPayslip(data) {
    if (!data) {
      this._slip.classList.remove('is-on');
      return;
    }
    const score = this.ctx.score;
    const hero = this.ctx.hero;
    const milk = data.milk ?? (hero ? hero.hasMilk : true);
    const facts = {
      name: HERO_NAME,
      score: score ? score.value : 0,
      total: score ? score.value : 0,
      combo: score ? score.longest : 0,
      hits: score ? score.longest : 0,
      ...data,
      milk: typeof milk === 'boolean' ? (milk ? 'intact' : 'missing') : milk,
    };
    const slip = readSlip(data.slip || data.rows || PAYSLIP, facts);
    this._slip.textContent = '';
    el('h2', '', this._slip, slip.title);
    const list = el('ul', '', this._slip);
    const add = ({ label, value }, className = '') => {
      const row = el('li', className, list);
      el('span', '', row, label);
      const sum = el('span', '', row, value);
      if (/^\s*[-\u2212]/.test(value)) sum.className = 'is-minus';
    };
    slip.rows.forEach((row) => add(row));
    if (slip.net) add(slip.net, 'is-net');
    if (slip.foot) el('p', '', this._slip, slip.foot);
    this._slip.classList.add('is-on');
  }

  bossBar(value, name) {
    if (value === null || value === undefined) {
      this._boss = null;
      this._bossBox.classList.remove('is-on');
      return;
    }
    if (this._boss === null) this._bossLag = clamp(value, 0, 1);
    this._boss = clamp(value, 0, 1);
    if (name) this._bossName.textContent = name;
    this._bossBox.classList.add('is-on');
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const tall = this.width < this.height * 0.95;
    this.root.classList.toggle('is-tall', tall);
    const size = clamp(Math.min(this.width / (tall ? 33 : 72), this.height / (tall ? 52 : 54)), 10, 30);
    this.root.style.fontSize = `${size.toFixed(2)}px`;
  }

  // ---------------------------------------------------------------- frame
  update(dt, camera) {
    if (camera) this._camera = camera;
    const time = this.ctx.time;
    const real = this.mode === 'pause' ? 0 : time ? time.realDt : dt;

    if (this._captionTime > 0) {
      this._captionTime -= real;
      if (this._captionTime <= 0) this._caption.classList.remove('is-on');
    }
    if (this._cardTime > 0) {
      this._cardTime -= real;
      if (this._cardTime <= 0) this._card.classList.remove('is-on');
    }
    this._stepCall(real);
    if (this.mode !== 'game' && this.mode !== 'pause') return;

    this._showBack();
    this._showClock();
    this._showPay(real);
    this._showBoss(real);
    for (const pop of this._pops) {
      if (pop.age >= POP_SECONDS) continue;
      pop.age += real;
      if (pop.age >= POP_SECONDS) pop.box.style.visibility = 'hidden';
      else this._placePop(pop);
    }
  }

  // Runs `write` only if the value is another one than last time.
  _when(key, value, write) {
    if (this._seen[key] === value) return;
    this._seen[key] = value;
    write(value);
  }

  _scale(key, node, value) {
    this._when(key, Math.round(clamp(value, 0, 1) * 250), (v) => {
      node.style.transform = `scaleX(${v / 250})`;
    });
  }

  _showBack() {
    const hero = this.ctx.hero;
    if (!hero) return;
    this._when('bones', hero.maxHealth, (count) => {
      this._buildSpine(count);
      this._seen.health = undefined;
    });
    this._when('health', Math.ceil(hero.health), (health) => {
      this._bones.forEach((bone, i) => bone.classList.toggle('is-sore', i >= health));
      const share = health / hero.maxHealth;
      this._condition.textContent = condition(share);
      this._back.classList.toggle('is-bad', share <= 0.4);
    });
    this._scale('meter', this._meter, hero.meter / hero.maxMeter);
    this._when('ready', hero.specialReady, (ready) => {
      this._back.classList.toggle('is-ready', ready);
      this._readyText.textContent = ready ? 'press X' : '';
    });
    for (const [type, view] of Object.entries(this._powers)) {
      const left = hero.powers[type] || 0;
      if (left > 0 && (!view.on || left > view.full)) view.full = left;
      if (view.on !== left > 0) {
        view.on = left > 0;
        view.box.classList.toggle('is-on', view.on);
      }
      if (view.on) this._scale(`power.${type}`, view.fill, left / view.full);
    }
    this._when('milk', hero.hasMilk, (has) => this._milk.classList.toggle('is-gone', !has));
    const boss = this.ctx.boss;
    this._when('tug', !!boss && boss.active && boss.tug > 0.15, (on) => this._milk.classList.toggle('is-tugged', on));
  }

  // The day passes as he gets through it.
  _showClock() {
    const { stages, hero, boss } = this.ctx;
    const id = stages ? stages.currentId : null;
    const hours = DAY_CLOCK[id];
    if (!hours) return;
    let done = 0;
    if (id === 'arena') done = boss && boss.phase > 0 ? 1 - boss.health / boss.maxHealth : 0;
    else if (hero && stages.current) done = hero.x / (stages.current.exitX || stages.current.length || 1);
    if (this._clockStage !== id || done < this._clockDone - 0.3) {
      this._clockStage = id;
      this._clockDone = 0;
    }
    // Walking back does not give him the morning back
    this._clockDone = Math.max(this._clockDone, clamp(done, 0, 1));
    const minutes = Math.floor(hours[0] + (hours[1] - hours[0]) * this._clockDone);
    this._when('clock', minutes, (value) => { this._clock.textContent = formatClock(value); });
  }

  _showPay(real) {
    const score = this.ctx.score;
    if (!score) return;
    if (score.value < this._value) this._value = score.value;
    this._value = damp(this._value, score.value, 11, real);
    if (score.value - this._value < 1) this._value = score.value;
    this._when('value', Math.round(this._value), (value) => { this._valueText.textContent = whole(value); });
    const doubled = score.overtime > 0;
    const factor = score.multiplier * (doubled ? 2 : 1);
    const name = score.label || (doubled ? 'Overtime' : '');
    this._when('rate', factor > 1 ? `${name} x${factor}` : name, (text) => { this._rate.textContent = text; });
    this._when('patient', score.combo > 1, (on) => { this._patience.parentNode.style.opacity = on ? 1 : 0; });
    this._scale('patience', this._patience, score.patience);
  }

  _showBoss(real) {
    if (this._boss === null) return;
    const boss = this.ctx.boss;
    if (boss && boss.active) this._boss = clamp(boss.health / boss.maxHealth, 0, 1);
    this._bossLag = this._boss > this._bossLag ? this._boss : damp(this._bossLag, this._boss, 3.2, real);
    this._scale('boss', this._bossFill, this._boss);
    this._scale('bossLag', this._bossLagBar, this._bossLag);
  }

  _placePop(pop) {
    const camera = this._camera || this.ctx.camera;
    if (!camera) return;
    const k = pop.age / POP_SECONDS;
    const v = this._v.set(pop.x, pop.y + 0.9 * (1 - (1 - k) * (1 - k)), pop.z).project(camera);
    if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) {
      pop.box.style.opacity = '0';
      return;
    }
    const x = (v.x * 0.5 + 0.5) * this.width;
    const y = (0.5 - v.y * 0.5) * this.height;
    const size = pop.age < 0.1 ? 0.6 + 6 * pop.age : 1.2 - 0.2 * Math.min(1, (pop.age - 0.1) * 6);
    pop.box.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${size.toFixed(3)})`;
    pop.box.style.opacity = k > 0.65 ? ((1 - k) / 0.35).toFixed(2) : '1';
  }

  _event(name, payload) {
    if (this.ctx.bus) this.ctx.bus.emit(name, payload);
  }
}