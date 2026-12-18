// HOME BY SIX — the working day as a system: score, combo, the dinner clock and the helmet phone.
//
// Contract:
//   * The shift subscribes to the bus itself: 'enemyKilled' (score and combo), 'nearMiss',
//     'playerHurt' (the combo breaks), 'pickup', 'enemyHit' on the boss, 'stageStart', 'stageClear',
//     'bossPhase' and 'bossDead'. Do not forward these to addKill / nearMiss as well.
//   * It emits 'score' {points, total, x, y, label, text, tier} for every award worth a pop (the
//     HUD listens), 'combo' {tier, name, mult, count, up: true} on reaching a pay tier and
//     {tier: 0, broken: true} when a hit ends one, 'callStart' {id, from} and
//     'callEnd' {id, from, success, errand, clean}.
//   * addScore(points, x, y, label, raw) applies the combo and overtime multipliers unless raw.
//   * Pay tiers: Regular, Time-and-a-half, Double time, Hazard pay (CFG.combo may retune them).
//   * The clock runs from the stage's time in STAGE_INFO towards the next one with his progress
//     through the level (the boss's health in the arena). setStageClock(i) starts a stage;
//     setClock('6:04 PM') sets it outright.
//   * Calls: startCall(id) returns false while another call is running (try again later).
//     activeCall is {id, from, line, who: 'ring' | 'them' | 'walt', index, count, progress,
//     ringing, clean}. A call always gets finished; the errand goes on the list, and the
//     MULTITASKING bonus is halved if he was hit while talking.

import { CFG, ENEMY_DEFS, PICKUP_DEFS } from '../data/config.js';
import { STAGE_INFO, CALLS, RANKS, HERO } from '../data/story.js';
import { STAGE_ORDER } from '../data/levels.js';
import { clamp, clamp01 } from '../core/engine.js';

function pick(o, names, dflt) {
  if (o && typeof o === 'object') {
    for (let i = 0; i < names.length; i++) {
      const v = o[names[i]];
      if (typeof v === 'number' && isFinite(v)) return v;
    }
  }
  return dflt;
}

const CB = CFG.combo || {};
const DEFAULT_TIERS = [
  { min: 0, mult: 1, name: 'REGULAR' },
  { min: 4, mult: 1.5, name: 'TIME-AND-A-HALF' },
  { min: 10, mult: 2, name: 'DOUBLE TIME' },
  { min: 18, mult: 3, name: 'HAZARD PAY' }
];

function parseTiers(list) {
  if (!Array.isArray(list) || list.length < 2) return DEFAULT_TIERS;
  const out = list.map((t, i) => {
    const d = DEFAULT_TIERS[Math.min(i, DEFAULT_TIERS.length - 1)];
    return {
      min: Math.max(0, pick(t, ['min', 'kills', 'at', 'count', 'from'], d.min)),
      mult: Math.max(1, pick(t, ['mult', 'multiplier', 'x'], d.mult)),
      name: String((t && (t.name || t.label)) || d.name).toUpperCase()
    };
  });
  out.sort((a, b) => a.min - b.min);
  out[0].min = 0;
  return out;
}

const TIERS = parseTiers(CB.tiers);
const WINDOW = clamp(pick(CB, ['window', 'time', 'timeout', 'duration'], 3.4), 1, 12);
const NEAR_BONUS = pick(CB, ['nearMiss', 'nearMissBonus'], 50);
const MULTI_BONUS = pick(CB, ['multitask', 'multitaskBonus'], 75);
let OVERTIME = pick(PICKUP_DEFS && PICKUP_DEFS.overtime, ['value', 'mult'], 1.5);
if (!(OVERTIME > 1 && OVERTIME <= 3)) OVERTIME = 1.5;

const DINNER = 18 * 60;
const RING_TIME = 0.6;
const REPLY_TIME = 1.3;

function parseClock(str, dflt) {
  const m = /(\d{1,2}):(\d{2})\s*([AaPp])?/.exec(String(str || ''));
  if (!m) return dflt;
  let h = +m[1] % 12;
  if (!m[3] || m[3].toUpperCase() === 'P') h += 12;
  return h * 60 + +m[2];
}

function formatClock(min) {
  const m = Math.floor(min);
  let h = Math.floor(m / 60) % 24;
  const mm = ((m % 60) + 60) % 60;
  const pm = h >= 12;
  h %= 12;
  if (h === 0) h = 12;
  return h + ':' + (mm < 10 ? '0' : '') + mm + (pm ? ' PM' : ' AM');
}

const STAGE_MIN = (STAGE_INFO || []).map((s, i) => parseClock(s && s.clock, DINNER - 73 + i * 22));
const LAST = Math.max(0, STAGE_MIN.length - 1);
const lineText = (l) => (typeof l === 'string' ? l : l && (l.text || l.line) ? String(l.text || l.line) : '');
const lineTime = (s) => clamp(0.9 + s.length * 0.035, 1.3, 2.4);

export class Shift {
  constructor(game) {
    this.game = game;
    this.score = 0;
    this.combo = 0;
    this.tier = 0;
    this.multiplier = 1;
    this.tierName = TIERS[0].name;
    this.comboTimer01 = 0;
    this.clockMinutes = STAGE_MIN[0] || DINNER - 73;
    this.clockText = formatClock(this.clockMinutes);
    this.minutesToDinner = Math.max(0, Math.ceil(DINNER - this.clockMinutes));
    this.stage = 0;
    this.activeCall = null;
    this.errands = [];
    this.stats = { kills: 0, maxCombo: 0, bestTier: 0, nearMisses: 0, hits: 0, calls: 0, time: 0 };
    this._timer = 0;
    this._nearCool = 0;
    this._call = null;
    this._callView = { id: '', from: '', line: '', who: 'ring', index: 0, count: 0, progress: 0, ringing: true, clean: true };
    this._c0 = this.clockMinutes;
    this._c1 = DINNER;
    this._warned = false;
    this._subs = [];
    const bus = game && game.bus;
    if (bus && typeof bus.on === 'function') {
      const on = (evt, fn) => this._subs.push(bus.on(evt, fn));
      on('enemyKilled', (e) => this._onKill(e || {}));
      on('nearMiss', (e) => this.nearMiss(e ? e.x : undefined, e ? e.y : undefined));
      on('playerHurt', (e) => this._onHurt(e || {}));
      on('pickup', (e) => this._award(25, e ? e.x : 0, e ? e.y : 0, null, true, false));
      on('enemyHit', (e) => {
        if (e && e.target === 'boss' && e.result === 'hit') this._award(10, e.x, e.y, null, true, false);
      });
      on('stageStart', (e) => {
        const i = this._stageIndexOf(e);
        if (i >= 0) this.setStageClock(i);
      });
      on('stageClear', () => this._award(500 * (this.stage + 1), this._heroX(), this._heroY() + 2.4, 'STAGE CLEAR', true, true));
      on('bossPhase', (e) => this._award(1000, this._heroX(), this._heroY() + 2.6, 'NOTICE REFUSED', true, true, e));
      on('bossDead', (e) => this._award(pick(e, ['score'], 5000), this._heroX(), this._heroY() + 2.8, 'ACCOUNT CLOSED', true, true));
    }
    this.reset();
  }

  dispose() {
    for (let i = 0; i < this._subs.length; i++) {
      if (typeof this._subs[i] === 'function') this._subs[i]();
    }
    this._subs.length = 0;
  }

  // ---------------------------------------------------------------- helpers
  _emit(evt, payload) {
    const bus = this.game.bus;
    if (bus && typeof bus.emit === 'function') bus.emit(evt, payload);
  }

  _hero() {
    const p = this.game.player;
    return p ? p.body || p : null;
  }

  _heroX() {
    const b = this._hero();
    return b && typeof b.x === 'number' ? b.x : 0;
  }

  _heroY() {
    const b = this._hero();
    return b && typeof b.y === 'number' ? b.y : 0;
  }

  _stageIndexOf(e) {
    if (typeof e === 'number') return e;
    if (!e) return -1;
    if (typeof e.index === 'number') return e.index;
    if (typeof e.stage === 'number') return e.stage;
    const id = e.id || e.stage || e.level;
    return typeof id === 'string' ? (STAGE_ORDER || []).indexOf(id) : -1;
  }

  _overtime() {
    const p = this.game.player;
    return !!(p && p.power && p.power.overtime > 0);
  }

  _refresh() {
    let tier = 0;
    for (let i = 0; i < TIERS.length; i++) if (this.combo >= TIERS[i].min) tier = i;
    this.tier = tier;
    this.tierName = TIERS[tier].name;
    this.multiplier = TIERS[tier].mult * (this._overtime() ? OVERTIME : 1);
    this.comboTimer01 = this.combo > 0 ? clamp01(this._timer / WINDOW) : 0;
  }

  _award(points, x, y, label, raw, pop) {
    if (!(points > 0)) return 0;
    const pts = Math.round(raw ? points : points * this.multiplier);
    this.score += pts;
    if (pop) {
      this._emit('score', {
        points: pts, total: this.score, x: typeof x === 'number' ? x : this._heroX(), y: typeof y === 'number' ? y : this._heroY() + 2,
        label: label || null, text: (label ? label + ' ' : '') + '+' + pts, tier: this.tier
      });
    }
    return pts;
  }

  // ---------------------------------------------------------------- public scoring
  reset() {
    if (this._call) this.endCall(false);
    this.score = 0;
    this.combo = 0;
    this._timer = 0;
    this._nearCool = 0;
    this.errands.length = 0;
    const s = this.stats;
    s.kills = s.maxCombo = s.bestTier = s.nearMisses = s.hits = s.calls = s.time = 0;
    this.setStageClock(0);
    this._refresh();
  }

  addScore(points, x, y, label, raw = false) {
    return this._award(points, x, y, label, raw, true);
  }

  addKill(enemyType, x, y, baseScore, by) {
    const def = ENEMY_DEFS && ENEMY_DEFS[enemyType];
    const base = baseScore > 0 ? baseScore : pick(def, ['score'], 100);
    const before = this.tier;
    this.combo++;
    this._timer = WINDOW;
    this.stats.kills++;
    if (this.combo > this.stats.maxCombo) this.stats.maxCombo = this.combo;
    this._refresh();
    if (this.tier > before) {
      if (this.tier > this.stats.bestTier) this.stats.bestTier = this.tier;
      this._emit('combo', { tier: this.tier, name: this.tierName, mult: TIERS[this.tier].mult, count: this.combo, up: true, broken: false });
    }
    this._award(base, x, typeof y === 'number' ? y + 0.8 : y, by === 'special' ? 'ADJUSTED' : null, false, true);
    if (this._call && !this._callView.ringing) this._award(MULTI_BONUS, x, typeof y === 'number' ? y + 1.5 : y, 'MULTITASKING', false, true);
  }

  nearMiss(x, y) {
    if (this._nearCool > 0) return;
    this._nearCool = 0.25;
    this.stats.nearMisses++;
    if (this.combo > 0) this._timer = Math.min(WINDOW, this._timer + 0.6);
    this._award(NEAR_BONUS, typeof x === 'number' ? x : this._heroX(), typeof y === 'number' ? y + 0.6 : this._heroY() + 2.2, 'NEAR MISS', false, true);
  }

  breakCombo(silent = false) {
    const had = this.tier;
    this.combo = 0;
    this._timer = 0;
    this._refresh();
    if (had > 0 && !silent) this._emit('combo', { tier: 0, name: this.tierName, mult: 1, count: 0, up: false, broken: true });
  }

  _onKill(e) {
    this.addKill(e.type, e.x, e.y, e.score, e.by);
  }

  _onHurt(e) {
    if (!e.shield) this.stats.hits++;
    if (this._call) this._call.clean = false;
    this.breakCombo();
  }

  // ---------------------------------------------------------------- the clock
  setStageClock(stageIndex) {
    const i = clamp(stageIndex | 0, 0, LAST);
    this.stage = i;
    this._c0 = STAGE_MIN[i] !== undefined ? STAGE_MIN[i] : this.clockMinutes;
    this._c1 = i < LAST ? STAGE_MIN[i + 1] : DINNER;
    if (!(this._c1 > this._c0)) this._c1 = this._c0 + 1;
    this._setMinutes(this._c0);
  }

  // '6:04 PM', or minutes since midnight.
  setClock(v) {
    const m = typeof v === 'number' ? v : parseClock(v, this.clockMinutes);
    this._c0 = m;
    this._c1 = m + 1;
    this._setMinutes(m);
  }

  _setMinutes(m) {
    this.clockMinutes = m;
    this.clockText = formatClock(m);
    this.minutesToDinner = Math.max(0, Math.ceil(DINNER - m));
  }

  _progress() {
    const g = this.game;
    if (this.stage >= LAST) {
      const b = g.boss;
      if (!b) return 0;
      if (b.dead) return 1;
      return b.active && b.maxHp > 0 ? clamp01(1 - b.hp / b.maxHp) : 0;
    }
    const lv = g.level;
    const body = this._hero();
    if (!lv || !lv.data || !body || lv.index !== this.stage || !lv.spawn) return 0;
    const span = lv.exitX - lv.spawn.x;
    return span > 1 ? clamp01((body.x - lv.spawn.x) / span) : 0;
  }

  // ---------------------------------------------------------------- the helmet phone
  startCall(callId) {
    if (this._call) return false;
    let def = null;
    for (let i = 0; i < (CALLS || []).length; i++) {
      if (CALLS[i] && CALLS[i].id === callId) {
        def = CALLS[i];
        break;
      }
    }
    if (!def) {
      if (!this._warned) {
        this._warned = true;
        console.warn('[shift] unknown call "' + callId + '"');
      }
      return false;
    }
    const from = String(def.from || 'HOME').toUpperCase();
    const segs = [{ who: 'ring', text: 'INCOMING CALL', dur: RING_TIME }];
    const lines = Array.isArray(def.lines) ? def.lines : def.lines ? [def.lines] : [];
    for (let i = 0; i < lines.length; i++) {
      const s = lineText(lines[i]);
      if (s) segs.push({ who: 'them', text: s, dur: lineTime(s) });
    }
    const reply = lineText(def.reply);
    if (reply) segs.push({ who: 'walt', text: reply, dur: REPLY_TIME });
    let total = 0;
    for (let i = 0; i < segs.length; i++) total += segs[i].dur;
    this._call = { def, segs, idx: 0, t: 0, elapsed: 0, total, clean: true, from };
    const v = this._callView;
    v.id = def.id;
    v.from = from;
    v.count = segs.length;
    v.clean = true;
    this._showSeg();
    this.activeCall = v;
    this.stats.calls++;
    this._setPhone(true);
    this._emit('callStart', { id: def.id, from });
    return true;
  }

  _showSeg() {
    const c = this._call, v = this._callView;
    const s = c.segs[c.idx];
    v.line = s.text;
    v.who = s.who;
    v.index = c.idx;
    v.ringing = s.who === 'ring';
    v.progress = c.total > 0 ? clamp01(c.elapsed / c.total) : 1;
    v.clean = c.clean;
  }

  _setPhone(on) {
    const p = this.game.player;
    if (!p) return;
    try {
      p.onPhone = on;
    } catch (err) {
      /* the player keeps its own state */
    }
  }

  endCall(success = true) {
    const c = this._call;
    if (!c) return;
    this._call = null;
    this.activeCall = null;
    this._setPhone(false);
    const def = c.def;
    const errand = success && def.errand ? String(def.errand) : null;
    if (errand && this.errands.indexOf(errand) < 0) this.errands.push(errand);
    if (success) {
      const bonus = pick(def, ['bonus'], 500) * (c.clean ? 1 : 0.5);
      this._award(bonus, this._heroX(), this._heroY() + 2.5, 'MULTITASKING', true, true);
    }
    this._emit('callEnd', { id: def.id, from: c.from, success: !!success, errand, clean: c.clean });
  }

  // ---------------------------------------------------------------- fixed step
  fixedUpdate(dt) {
    if (!(dt > 0)) return;
    this.stats.time += dt;
    if (this._nearCool > 0) this._nearCool -= dt;

    if (this.combo > 0) {
      this._timer -= dt;
      if (this._timer <= 0) this.breakCombo(true);
    }
    this._refresh();

    const c = this._call;
    if (c) {
      c.t += dt;
      c.elapsed += dt;
      const v = this._callView;
      v.progress = c.total > 0 ? clamp01(c.elapsed / c.total) : 1;
      v.clean = c.clean;
      if (c.t >= c.segs[c.idx].dur) {
        c.t = 0;
        c.idx++;
        if (c.idx >= c.segs.length) {
          this.endCall(true);
        } else {
          this._showSeg();
          this._emit('callLine', { id: c.def.id, index: c.idx, who: v.who, line: v.line });
        }
      }
    }

    const cap = this._c1 - 1;
    if (this.clockMinutes < cap) {
      const target = this._c0 + (cap - this._c0) * this._progress();
      const m = Math.min(cap, Math.max(this.clockMinutes + dt / 8, target));
      if (Math.floor(m) !== Math.floor(this.clockMinutes)) this._setMinutes(m);
      else this.clockMinutes = m;
    }
  }

  // ---------------------------------------------------------------- the pay slip
  rank() {
    let name = '';
    let best = -Infinity;
    const list = RANKS || [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r && this.score >= r.min && r.min >= best) {
        best = r.min;
        name = r.name;
      }
    }
    return name || (list[0] && list[0].name) || 'TECHNICIAN II';
  }

  summary() {
    const s = this.stats;
    const best = TIERS[Math.min(s.bestTier, TIERS.length - 1)];
    return {
      score: this.score,
      rank: this.rank(),
      errands: this.errands.slice(),
      clock: this.clockText,
      maxCombo: s.maxCombo,
      kills: s.kills,
      nearMisses: s.nearMisses,
      hits: s.hits,
      calls: s.calls,
      lines: [
        ['MACHINES ABATED', String(s.kills)],
        ['BEST RATE', best.name + ' ×' + best.mult],
        ['LONGEST STREAK', String(s.maxCombo)],
        ['NEAR MISSES', String(s.nearMisses)],
        ['CALLS TAKEN', String(s.calls)],
        ['COMPLAINTS FILED', String((HERO && HERO.complaintsFiled) || 0)]
      ]
    };
  }
}