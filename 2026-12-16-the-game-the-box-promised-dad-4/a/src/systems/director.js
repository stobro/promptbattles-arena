// HOME BY SIX — director mode and the expert autopilot.
//
// The Director runs the trailer on real (wall-clock) seconds: title, clock-in, three stages, the
// boss and the kitchen at their exact times, then it loops. The hero is played by the Autopilot
// through the same pad the keyboard writes, and everything he does goes through the real systems.
// Trailer cuts put him where a promised moment happens (a ladder, the fuel tanks, the crowd), and
// a few safeties guarantee that each moment arrives on time: a staged near miss, the detonation,
// the full lumbar cell, the boss's phases and its end.
//
// Autopilot.think(dt) is called once per fixed step and returns a pad {x, y, jump, fire, special}.
// Goals: advance (run right, jump gaps and steps, climb when walled in, fight what is in the way),
// hold (fight around goal.x), climb (the ladder at goal.x up to goal.y), boss.

import * as STORY from '../data/story.js';
import { STAGE_ORDER } from '../data/levels.js';
import { makePad } from '../core/input.js';

const LOOP = STORY.LOOP_SECONDS > 30 ? STORY.LOOP_SECONDS : 64;
const FLYING = { server: true, appraiser: true };
const PRIORITY = { eye: 1, pen: 2, stamp: 3, core: 4 };
const FEED = [
  { min: 2, mix: ['server', 'bailiff', 'interest', 'server', 'hopper', 'interest'] },
  { min: 2, mix: ['server', 'hopper', 'appraiser', 'server', 'interest'] },
  { min: 3, mix: ['server', 'interest', 'hopper', 'appraiser', 'bailiff', 'server'] }
];
const CROWD = [
  [['bailiff', 6.5], ['interest', 8.5], ['hopper', 7.5], ['server', 5, 3.6], ['server', 7, 4.4], ['appraiser', 8.5, 3.8]],
  [['interest', 9], ['bailiff', 8], ['hopper', -6.5], ['server', -5, 4], ['server', 9, 3.4], ['server', 6.5, 4.6]],
  [['server', 4.5, 4.2], ['server', 8, 3.8], ['appraiser', -6, 4], ['hopper', 9.5], ['interest', -8], ['server', -7, 3.4]]
];
const STAGE_MUSIC = ['stage1', 'stage2', 'stage3', 'boss'];
const sgn = (v) => (v < 0 ? -1 : 1);
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

// ====================================================================== autopilot
export class Autopilot {
  constructor(game) {
    this.game = game;
    this.pad = makePad();
    this.goal = { mode: 'advance', x: NaN, y: NaN, shootProps: false };
    this.engaged = false;
    this._c = { x: 0, up: false, down: false, fire: false, jump: 0, force: false };
    this._tg = { has: false, near: false, prop: false, shielded: false, dx: 0, dy: 0, halfH: 0.5 };
    this.reset();
  }

  get mode() {
    return this.goal.mode;
  }

  reset() {
    const p = this.pad;
    p.x = 0;
    p.y = 0;
    p.jump = false;
    p.fire = false;
    p.special = false;
    this._hold = 0;
    this._prevJump = false;
    this._engage = 0;
    this.engaged = false;
    this.setGoal({ mode: 'advance' });
  }

  setGoal(g = {}) {
    const o = this.goal;
    o.mode = g.mode || 'advance';
    o.x = num(g.x, NaN);
    o.y = num(g.y, NaN);
    o.shootProps = !!g.shootProps;
    this._modeT = 0;
  }

  think(dt) {
    const pad = this.pad, c = this._c;
    pad.x = 0;
    pad.y = 0;
    pad.fire = false;
    pad.special = false;
    const g = this.game, p = g.player, ph = g.physics;
    const b = p && p.body;
    if (!b || p.alive === false || !ph || !g.level || !g.level.data) {
      pad.jump = false;
      this._prevJump = false;
      return pad;
    }
    this._modeT += dt;
    if (this._hold > 0) this._hold -= dt;
    c.x = 0;
    c.up = false;
    c.down = false;
    c.fire = false;
    c.jump = 0;
    c.force = false;
    const climbing = p.state === 'climb';
    if (this.goal.mode === 'boss') this._boss(b, p, c);
    else if (this.goal.mode === 'climb') this._climb(b, c, climbing);
    else this._run(b, p, c, dt, climbing);

    pad.x = c.x;
    pad.y = c.up ? 1 : c.down ? -1 : 0;
    pad.fire = c.fire;
    let want = false;
    if (c.jump > 0 && (b.onGround || climbing || c.force)) {
      if (!this._prevJump) {              // otherwise let go first, so that the press is an edge
        want = true;
        this._hold = c.jump;
      }
    } else if (this._hold > 0 && !b.onGround && b.vy > 0) {
      want = true;
    }
    pad.jump = want;
    this._prevJump = want;
    return pad;
  }

  // ---------------------------------------------------------------- senses
  _target(b, p) {
    const o = this._tg, g = this.game;
    o.has = false;
    o.near = false;
    o.prop = false;
    o.shielded = false;
    const list = (g.enemies && g.enemies.list) || [];
    const my = b.y + 1.1, face = p.facing || 1;
    let bd = 1e9;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !e.alive) continue;
      const h = e.h || 1, dx = e.x - b.x, dy = e.y + h * 0.5 - my;
      if (Math.abs(dx) > 10 || Math.abs(dy) > 7) continue;
      if (!FLYING[e.type] && dx * face > 0.7 && dx * face < 2.7 && Math.abs(e.y - b.y) < 1.1) o.near = true;
      const d = Math.abs(dx) + Math.abs(dy) * 0.7 + (dx * face < -0.5 ? 5 : 0) + (e.shielded ? 3 : 0);
      if (d < bd) {
        bd = d;
        o.has = true;
        o.dx = dx;
        o.dy = dy;
        o.halfH = h * 0.5;
        o.shielded = !!e.shielded;
      }
    }
    if (!o.has) {
      const ds = g.level.destructibles || [];
      for (let i = 0; i < ds.length; i++) {
        const d = ds[i];
        if (!d || !d.alive) continue;
        const dx = d.x - b.x, dy = d.y + d.h * 0.5 - my;
        if (dx < 1.2 || dx > 11 || Math.abs(dy) > d.h * 0.5 + 0.3 || dx >= bd) continue;
        bd = dx;
        o.has = true;
        o.prop = true;
        o.dx = dx;
        o.dy = dy;
        o.halfH = d.h * 0.5;
      }
    }
    return o;
  }

  // 0 nothing, 1 jump it, 2 slide under it, 3 step out from under it
  _dodge(b) {
    const pr = this.game.projectiles;
    const shots = pr && pr.enemyShots;
    if (!shots) return 0;
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i];
      if (!s || !s.alive) continue;
      const rx = s.x - b.x, ry = s.y - (b.y + 0.9);
      if (Math.abs(rx) > 4.5 || Math.abs(ry) > 4.5) continue;
      const rvx = s.vx - b.vx, rvy = s.vy - b.vy;
      const vv = rvx * rvx + rvy * rvy;
      if (vv < 1) continue;
      const t = -(rx * rvx + ry * rvy) / vv;
      if (t < 0 || t > 0.28) continue;
      const r = s.r || 0.2;
      if (Math.abs(rx + rvx * t) > 0.6 + r || Math.abs(ry + rvy * t) > 1.0 + r) continue;
      if (Math.abs(s.vx) > Math.abs(s.vy) * 1.2) return s.y > b.y + 1.0 ? 2 : 1;
      return 3;
    }
    return 0;
  }

  _ladder(b) {
    const list = this.game.physics.ladders || [];
    let best = null, bd = 16;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (l.y0 > b.y + 1.2 || l.y1 < b.y + 2) continue;
      const d = Math.abs(l.x - b.x);
      if (d < bd) {
        bd = d;
        best = l;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- advance and hold
  _run(b, p, c, dt, climbing) {
    const g = this.game, ph = g.physics, lv = g.level, goal = this.goal;
    const hold = goal.mode === 'hold';
    this.engaged = false;
    if (climbing) {                       // a ladder in a climbing level: carry on up
      c.up = true;
      if (this._modeT > 8) {
        c.jump = 0.3;
        c.x = 1;
      }
      return;
    }
    let mx = 1;
    if (hold) {
      const dx = goal.x - b.x;
      mx = isNaN(dx) || Math.abs(dx) < 1.2 ? 0 : sgn(dx);
    }
    const tg = this._target(b, p);
    const onLadder = !!ph.ladderAt(b.x, b.y, b.h);
    const face = p.facing || 1;
    if (tg.has) {
      const adx = Math.abs(tg.dx), dir = sgn(tg.dx);
      if (tg.prop) {
        c.fire = dir === face;
        if (hold && dir !== face) mx = dir;
      } else if (Math.abs(tg.dy) <= 0.7 + tg.halfH) {
        c.fire = true;
        if (dir !== face && adx > 0.6) {
          if (hold || adx < 5) mx = dir;
        } else if (!tg.shielded && adx > 1.7 && (hold || (dir > 0 && this._engage < 1.3))) {
          mx = 0;
          this.engaged = true;
        }
      } else if (tg.dy > 0 && !onLadder) {
        c.fire = true;
        if (adx < 0.9) {
          c.up = true;
          if (hold || this._engage < 1.0) {
            mx = 0;
            this.engaged = true;
          }
        } else if (adx > tg.dy * 0.55 && adx < tg.dy * 1.7) {
          if (hold || dir > 0) {
            c.up = true;
            mx = dir;
          }
        } else if (hold && adx >= tg.dy * 1.7) {
          mx = dir;
        }
      }
    }
    if (this.engaged) this._engage += dt;
    else this._engage = Math.max(0, this._engage - dt * 0.8);

    if (tg.near && b.onGround) {          // something on the ground is about to walk into him
      c.jump = 0.3;
      if (mx === 0) mx = face;
    }

    if (mx !== 0 && b.onGround) {
      const look = 0.55 + Math.abs(b.vx) * 0.03;
      const gy = ph.groundYAt(b.x + mx * look, b.y + 0.3);
      const floor = lv.bounds ? lv.bounds.y0 : -1e9;
      if (!(gy > floor + 0.2)) {
        if (hold) mx = 0;
        else c.jump = Math.max(c.jump, 0.4);
      }
      if (mx !== 0 && ph.wallAhead(b.x, b.y, b.h, mx, 0.8)) {
        const top = ph.groundYAt(b.x + mx * 1.25, b.y + 3.2);
        if (top > b.y + 0.05 && top <= b.y + 3.05) {
          c.jump = Math.max(c.jump, 0.4);
        } else if (hold) {
          mx = 0;
        } else {
          const l = this._ladder(b);
          if (l) {
            this.setGoal({ mode: 'climb', x: l.x, y: l.y1 });
            c.x = sgn(l.x - b.x);
            return;
          }
          c.jump = 0.4;
        }
      }
    }

    const d = this._dodge(b);
    if (b.onGround) {
      if (d === 1 || (d === 2 && b.onOneway)) {
        c.jump = Math.max(c.jump, 0.24);
      } else if (d === 2) {
        c.down = true;
        c.up = false;
        c.jump = Math.max(c.jump, 0.06);
      } else if (d === 3 && mx === 0) {
        mx = face;
      }
    }
    c.x = mx;
  }

  _climb(b, c, climbing) {
    const g = this.game, goal = this.goal;
    if (!climbing && (b.y >= goal.y - 0.45 || this._modeT > 6)) {
      this.setGoal({ mode: 'advance' });
      c.x = 1;
      return;
    }
    if (climbing) {
      c.up = true;
      if (b.y >= goal.y - 0.3) c.x = 1;
      if (this._modeT > 7) {
        c.jump = 0.3;
        c.force = true;
        c.x = 1;
      }
      return;
    }
    const dx = goal.x - b.x;
    if (Math.abs(dx) > 0.28) c.x = sgn(dx);
    if (Math.abs(dx) < 0.5) c.up = true;
    if (c.x !== 0 && b.onGround && g.physics.wallAhead(b.x, b.y, b.h, c.x, 0.7)) c.jump = 0.35;
  }

  // ---------------------------------------------------------------- the boss
  _boss(b, p, c) {
    const g = this.game, boss = g.boss, lv = g.level;
    if (!boss || !boss.active || boss.dead || boss.state === 'wreck') return;
    const face = p.facing || 1;
    let mx = 0;
    let tg = null, pr = -1;
    if (!boss.rising && !boss.dying) {
      const ts = boss.targets();
      for (let i = 0; i < ts.length; i++) {
        const t = ts[i];
        if (!t.open || !(t.r > 0)) continue;
        const k = PRIORITY[t.id] || 0;
        if (k > pr) {
          pr = k;
          tg = t;
        }
      }
    }
    if (tg) {
      const dx = tg.x - b.x, dy = tg.y - (b.y + 1.1), adx = Math.abs(dx);
      c.fire = true;
      if (dy < 1.0) {
        if (sgn(dx) !== face) mx = sgn(dx);
        else if (adx < 2.5) mx = -sgn(dx);
      } else if (adx <= Math.max(0.55, tg.r * 0.7)) {
        c.up = true;                      // straight up into it
      } else {
        mx = sgn(dx);                     // get under it, shooting on the diagonal on the way
        if (adx > dy * 0.6 && adx < dy * 1.6) c.up = true;
      }
    } else if (sgn(boss.x - b.x) !== face) {
      mx = sgn(boss.x - b.x);
    }

    const ths = boss.threats();
    for (let i = 0; i < ths.length; i++) {
      const th = ths[i];
      const cx = (th.x0 + th.x1) * 0.5, v = th.vx || 0;
      if (th.kind === 'stamp') {
        if (b.x > th.x0 - 0.5 && b.x < th.x1 + 0.5) {
          mx = b.x >= cx ? 1 : -1;
          c.up = false;
        }
      } else if (th.kind === 'shock' || th.kind === 'laser') {
        const rel = (b.x - cx) * sgn(v);
        if (v !== 0 && th.inSec <= 0.05 && rel > -0.3 && rel < 1.5 + Math.abs(v) * 0.07) c.jump = Math.max(c.jump, 0.3);
      } else if (th.kind === 'ball') {
        const rel = (b.x - cx) * sgn(v);
        if (Math.abs(v) < 1 || rel < -0.5 || rel > 1.2 + Math.abs(v) * 0.16 || th.y0 - b.y > 1.9) continue;
        if (th.y0 - b.y < 1.0) {
          c.jump = Math.max(c.jump, 0.45);
        } else if (b.onGround) {
          c.down = true;
          c.up = false;
          c.jump = Math.max(c.jump, 0.06);
        }
      }
    }
    const bd = lv.bounds;
    if (bd && ((mx > 0 && b.x > bd.x1 - 1.5) || (mx < 0 && b.x < bd.x0 + 1.5))) mx = 0;
    c.x = mx;
  }
}

// ====================================================================== director
export class Director {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.time = 0;
    this.cue = '';
    this.pilot = new Autopilot(game);
    this._i = 0;
    this._wall = 0;
    this._seg = '';
    this._stageI = 0;
    this._went = false;
    this._faceCap = false;
    this._feedOn = false;
    this._feedT = 0;
    this._feedK = 0;
    this._lastX = 0;
    this._stuckT = 0;
    this._slow = 0;
    this._tank = null;
    this._cues = this._build();
    const bus = game.bus;
    if (bus && typeof bus.on === 'function') {
      bus.on('nearMiss', () => {
        if (this.active && game.cam) game.cam.zoomPunch(0.05);
      });
    }
  }

  _build() {
    const T = (t, name, fn) => ({ t, name, fn });
    const cap = (id) => () => this._cap(id);
    return [
      T(0, 'title', this._title),
      T(6, 'clockIn', this._clockIn),
      T(11.05, 'go', () => {
        if (this._went) return;
        this.game.cutscenes.stop();
        this._go();
      }),
      T(12, 's1a', cap('s1a')),
      T(14.5, 'cam', () => this._cam('action', 0.8)),
      T(16.5, 's1b', () => {
        this._cap('s1b');
        const b = this._body();
        if (b) for (const [type, dx] of [['bailiff', 7.5], ['interest', 9.5], ['interest', 11.2]]) this._spawn(type, dx, b);
      }),
      T(19.2, 'cam', () => this._cam('chaseLow', 0.7)),
      T(21.5, 's1c', () => {
        this._cap('s1c');
        this._cam('action', 0.7);
      }),
      T(26, 's2a', () => this._stage(1, 's2a')),
      T(27.3, 'cam', () => this._cam('action', 0.7)),
      T(28.4, 'ladder', this._cutLadder),
      T(30.4, 's2b', () => {
        this._cap('s2b');
        this._nearMiss(0);
      }),
      T(31.1, 'near', () => this._nearMiss(1)),
      T(31.8, 'near', () => this._nearMiss(2)),
      T(33, 's2c', this._call),
      T(36.3, 's2d', this._cutChain),
      T(37.7, 'boom', this._detonate),
      T(38.7, 'on', () => {
        this._feedOn = true;
        this.pilot.setGoal({ mode: 'advance' });
        this._cam('chaseLow', 0.6);
      }),
      T(40, 's3a', () => this._stage(2, 's3a')),
      T(41.3, 'crowd', () => this._crowd(0)),
      T(42.2, 's3crowd', () => {
        this._cap('s3crowd');
        this._crowd(1);
        const b = this._body();
        if (b) this.pilot.setGoal({ mode: 'hold', x: b.x + 1 });
        this._cam('wide', 0.7);
      }),
      T(43.4, 'crowd', () => this._crowd(2)),
      T(44.6, 's3b', this._special),
      T(46.9, 'on', () => {
        this.pilot.setGoal({ mode: 'advance' });
        this._cam('action', 0.7);
      }),
      T(47.7, 'time', () => this.game.normalTime()),
      T(48, 'bossRise', this._arena),
      T(50.7, 'boss1', cap('boss1')),
      T(53.2, 'boss2', () => this._phase(2, 'boss2')),
      T(55.8, 'boss3', () => this._phase(3, 'boss3')),
      T(58.1, 'finish', () => {
        const boss = this.game.boss;
        if (boss && boss.active && !boss.dead) boss.forceFinish();
      }),
      T(59.65, 'bossDead', () => {
        this._cap('bossDead');
        this.pilot.setGoal({ mode: 'hold', x: NaN });
      }),
      T(61, 'ending', this._ending)
    ].sort((a, b) => a.t - b.t);
  }

  // ---------------------------------------------------------------- control
  start() {
    const g = this.game;
    this.active = true;
    this.time = 0;
    this._i = 0;
    this._wall = performance.now() / 1000;
    this._went = false;
    this._faceCap = false;
    this._seg = '';
    this._slow = 0;
    this._feedOn = false;
    this._tank = null;
    g.enterDirector();
    this.pilot.reset();
    if (g.input && typeof g.input.setVirtual === 'function') g.input.setVirtual(this.pilot.pad);
    this._runCues();
  }

  stop() {
    if (!this.active) return;
    const g = this.game;
    this.active = false;
    this._seg = '';
    this.pilot.reset();
    if (g.hud) g.hud.setCaption('');
    g.normalTime();
    if (g.input && typeof g.input.setVirtual === 'function') g.input.setVirtual(null);
  }

  onHumanInput() {
    if (!this.active) return;
    this.stop();
    this.game.startPlay();
  }

  think(dt) {
    return this.pilot.think(dt);
  }

  update(realDt) {
    if (!this.active) return;
    const wall = performance.now() / 1000;
    let d = wall - this._wall;
    this._wall = wall;
    if (!(d >= 0) || d > 0.5) d = realDt > 0 ? realDt : 0;      // the tab was away
    this.time += d;
    if (this.time >= LOOP) {
      this.start();
      return;
    }
    this._runCues();
    try {
      this._upkeep(d);
    } catch (err) {
      if (!this._warned) console.error('[director]', err);
      this._warned = true;
    }
  }

  _runCues() {
    const cues = this._cues;
    while (this.active && this._i < cues.length && this.time >= cues[this._i].t) {
      const c = cues[this._i++];
      this.cue = c.name;
      try {
        c.fn.call(this);
      } catch (err) {
        console.error('[director] cue "' + c.name + '":', err);
      }
    }
  }

  // ---------------------------------------------------------------- helpers
  _body() {
    const p = this.game.player;
    return p && p.body ? p.body : null;
  }

  _cap(id, text) {
    const C = STORY.CAPTIONS || {}, S = STORY.CAPTION_SUBS || {};
    const hud = this.game.hud;
    if (hud) hud.setCaption(text || (C[id] !== undefined ? C[id] : id), S[id] || '');
  }

  _cam(mode, blend, args) {
    const cam = this.game.cam;
    if (cam) cam.setMode(mode, { blend, args });
  }

  _music(id) {
    const m = this.game.music;
    if (m && typeof m.play === 'function') m.play(id, { fade: 0.3 });
  }

  _beat(re) {
    const beats = this.game.level.beats || [];
    for (let i = 0; i < beats.length; i++) {
      if (beats[i] && re.test(String(beats[i].id))) return { x: beats[i].x, y: beats[i].y || 0 };
    }
    return null;
  }

  _place(x, y) {
    const g = this.game;
    g.player.spawn(x, y, 1);
    if (g.cam) {
      g.cam.cut();
      g.cam.whipPan(1, 0.3);
    }
    this._lastX = x;
    this._stuckT = 0;
  }

  _run(stage) {
    const b = this._body();
    this._seg = 'run';
    this._stageI = stage;
    this._feedOn = true;
    this._feedT = 0.6;
    this._lastX = b ? b.x : 0;
    this._stuckT = 0;
    this.pilot.setGoal({ mode: 'advance' });
  }

  _stage(i, capId) {
    const g = this.game;
    g.loadStage(i);
    this.pilot.reset();
    this._run(i);
    if (g.cam) {
      g.cam.setMode('chaseLow', { cut: true });
      g.cam.whipPan(1, 0.4);
    }
    this._cap(capId);
    this._music(STAGE_MUSIC[i]);
  }

  _spawn(type, dx, b, dyFly) {
    const g = this.game, ph = g.physics, en = g.enemies, bd = g.level.bounds;
    if (!en || typeof en.spawn !== 'function') return null;
    const x = b.x + dx;
    if (bd && (x < bd.x0 + 1 || x > bd.x1 - 1)) return null;
    let y;
    if (FLYING[type]) {
      y = b.y + (dyFly || 3.1 + Math.random() * 1.2);
    } else {
      y = ph.groundYAt(x, b.y + 2.2);
      if (!isFinite(y) || y < b.y - 3.5 || ph.boxSolid(x, y + 0.02, 1, 1.2)) return null;
    }
    try {
      return en.spawn(type, x, y, { dir: dx > 0 ? -1 : 1 });
    } catch (err) {
      return null;
    }
  }

  // ---------------------------------------------------------------- upkeep between the cues
  _upkeep(d) {
    const g = this.game, cs = g.cutscenes;
    if (!this._faceCap && cs.active && cs.id === 'clockIn' && cs.beat === 'face') {
      this._faceCap = true;
      this._cap('closeUp');
    }
    if (this._slow > 0) {
      this._slow -= d;
      if (this._slow <= 0) g.normalTime();
    }
    if (this._seg !== 'run') return;
    const p = g.player, b = this._body(), lv = g.level;
    if (!b || !lv.data) return;
    const pilot = this.pilot;
    // the end of the stage came early: stay and work
    if (pilot.mode === 'advance' && b.x > lv.exitX - 4.5) pilot.setGoal({ mode: 'hold', x: lv.exitX - 6 });
    if (pilot.mode === 'advance' && !pilot.engaged && p.state !== 'climb') {
      if (Math.abs(b.x - this._lastX) > 0.6) {
        this._lastX = b.x;
        this._stuckT = 0;
      } else if ((this._stuckT += d) > 2.2) {
        this._skipAhead(b);
      }
    } else {
      this._lastX = b.x;
      this._stuckT = 0;
    }
    if (this._feedOn && (this._feedT -= d) <= 0) {
      this._feedT = 0.9;
      this._feed(b);
    }
  }

  // A trailer cut past whatever stopped him.
  _skipAhead(b) {
    const g = this.game, ph = g.physics, lv = g.level;
    this._stuckT = 0;
    for (let d = 5; d <= 16; d += 1.5) {
      const x = b.x + d;
      if (x > lv.exitX - 3) break;
      let y = ph.groundYAt(x, b.y + 4);
      if (!isFinite(y)) y = ph.groundYAt(x);
      if (!isFinite(y) || y < lv.bounds.y0 + 0.2 || ph.boxSolid(x, y + 0.02, 0.8, 1.72)) continue;
      this._place(x, y);
      return;
    }
    this.pilot.setGoal({ mode: 'hold', x: b.x });
  }

  _feed(b) {
    const cfg = FEED[this._stageI];
    const list = (this.game.enemies && this.game.enemies.list) || [];
    if (!cfg) return;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].alive && Math.abs(list[i].x - b.x) < 11) n++;
    }
    if (n >= cfg.min) return;
    for (let k = 0; k < 2; k++) this._spawn(cfg.mix[this._feedK++ % cfg.mix.length], 7.5 + k * 1.8 + Math.random(), b);
  }

  // ---------------------------------------------------------------- cues
  _title() {
    const g = this.game;
    this._seg = '';
    g.cutscenes.play('title');
    g.hud.showTitle(true);
    this._cap('title');
    this._music('title');
  }

  _clockIn() {
    const g = this.game;
    g.hud.showTitle(false);
    g.cutscenes.play('clockIn', { onDone: () => this._go() });
    this._cap('clockIn');
    this._music('intro');
  }

  // "Then he goes."
  _go() {
    if (this._went || !this.active) return;
    this._went = true;
    const g = this.game, p = g.player, lv = g.level, ph = g.physics;
    const root = p.rig.root;
    let x = root.position.x;
    let y = ph.groundYAt(x, root.position.y + 1.2);
    if (!isFinite(y) || !lv.data) {
      x = lv.spawn.x;
      y = lv.spawn.y;
    }
    p.setCinematic(false);
    p.spawn(x, y, 1, { fresh: true });
    if (g.bus) g.bus.emit('stageStart', { index: 0, id: STAGE_ORDER[0] });
    if (g.cam) {
      g.cam.setMode('chaseLow', { cut: true });
      g.cam.whipPan(1, 0.4);
    }
    this._music('stage1');
    this._cap('go');
    this.pilot.reset();
    this._run(0);
  }

  _cutLadder() {
    const g = this.game, p = g.player, lv = g.level, ph = g.physics, b = this._body();
    if (!b || p.state === 'climb' || this.pilot.mode === 'climb') return;
    const beat = this._beat(/ladder|climb/i);
    const ref = beat ? beat.x : b.x;
    let lad = null, bd = 1e9;
    for (const l of (lv.data && lv.data.ladders) || []) {
      const y0 = Math.min(l.y0, l.y1), y1 = Math.max(l.y0, l.y1);
      if (y1 - y0 < 2.5) continue;
      const d = Math.abs(l.x - ref) + (!beat && l.x < b.x - 3 ? 40 : 0) + (!beat ? Math.abs(y0 - b.y) * 2 : 0);
      if (d < bd) {
        bd = d;
        lad = { x: l.x, y0, y1 };
      }
    }
    if (!lad) return;
    const gy = ph.groundYAt(lad.x, lad.y0 + 0.6);
    const y = isFinite(gy) && Math.abs(gy - lad.y0) < 1.6 ? gy : lad.y0;
    const sx = lad.x - 2.6, sy = ph.groundYAt(sx, y + 0.6);
    if (isFinite(sy) && Math.abs(sy - y) < 0.3 && !ph.boxSolid(sx, sy + 0.02, 0.8, 1.72)) this._place(sx, sy);
    else this._place(lad.x, y);
    this.pilot.setGoal({ mode: 'climb', x: lad.x, y: lad.y1 });
  }

  // A shot that parts what is left of his hair. It goes through the real projectile system.
  _nearMiss(k) {
    const pr = this.game.projectiles, b = this._body();
    if (!pr || !b || typeof pr.fireEnemy !== 'function') return;
    const side = k % 2 ? -1 : 1;
    pr.fireEnemy(k === 1 ? 'burst' : 'slug', b.x + side * 8 + (b.vx || 0) * 0.3, b.y + (b.h || 1.72) + 0.4, -side * 19, 0, { life: 1.5 });
  }

  _call() {
    const sh = this.game.shift;
    const calls = STORY.CALLS || [];
    const def = calls.find((c) => c && /linda/i.test(String(c.from))) || calls[0];
    if (def && sh && !sh.activeCall) sh.startCall(def.id);
    this._cap('s2c');
  }

  _cutChain() {
    const g = this.game, lv = g.level, ph = g.physics;
    this._feedOn = false;
    this._cap('s2d');
    const tanks = (lv.destructibles || []).filter((d) => d && d.alive && d.type === 'tank');
    let group = tanks;
    const count = {};
    let bestId = 0, bestN = 0;
    for (const d of tanks) {
      if (!d.chain) continue;
      const n = (count[d.chain] = (count[d.chain] || 0) + 1);
      if (n > bestN) {
        bestN = n;
        bestId = d.chain;
      }
    }
    if (bestN >= 2) group = tanks.filter((d) => d.chain === bestId);
    group.sort((a, c) => a.x - c.x);
    const first = group[0] || null;
    this._tank = first;
    let placed = false;
    if (first) {
      for (const off of [5, 4.2, 6, 7.5, 3.6]) {
        const x = first.x - off, y = ph.groundYAt(x, first.baseY + 2);
        if (!isFinite(y) || Math.abs(y - first.baseY) > 1.3 || ph.boxSolid(x, y + 0.02, 0.8, 1.72)) continue;
        this._place(x, y);
        placed = true;
        break;
      }
    }
    if (!placed) {
      const bt = this._beat(/chain|tank|fuel/i);
      if (bt) this._place(bt.x, bt.y);
    }
    const b = this._body();
    this.pilot.setGoal({ mode: 'hold', x: b ? b.x : NaN, shootProps: true });
    if (g.cam) {
      g.cam.setMode('wide', { cut: true, args: { offX: 3.2 } });
      g.cam.whipPan(1, 0.3);
    }
  }

  _detonate() {
    const g = this.game, lv = g.level, b = this._body(), first = this._tank;
    if (!b) return;
    if (first && Math.abs(first.x - b.x) < 10) {
      if (first.alive) lv.damageDestructible(first, 99);
    } else if (g.fx && typeof g.fx.chain === 'function') {
      const pts = [];
      for (let i = 0; i < 6; i++) pts.push({ x: b.x + 4.5 + i * 2.4, y: b.y + 0.2, z: -1.4 });
      g.fx.chain(pts, 0.17, 2.1);
    }
    if (g.cam) g.cam.zoomPunch(0.06);
  }

  _crowd(k) {
    const b = this._body();
    if (!b) return;
    this._feedOn = false;
    for (const [type, dx, dy] of CROWD[k % CROWD.length]) this._spawn(type, dx, b, dy);
  }

  // The Adjustment, on a full cell.
  _special() {
    const g = this.game, p = g.player, b = this._body();
    this._cap('s3b');
    if (!p || !b) return;
    let ok = false;
    try {
      const max = p.specialMax > 0 ? p.specialMax : 1;
      if (typeof p.chargeSpecial === 'function') p.chargeSpecial(max * 2);
      if (!(p.special >= max)) p.special = max;
      ok = p.trySpecial() === true;
    } catch (err) {
      ok = false;
    }
    if (!ok) {
      // he could not get to the switch: the cell goes off anyway
      const pos = { x: b.x, y: b.y + 1, z: 0 };
      if (g.fx && typeof g.fx.domeBlast === 'function') g.fx.domeBlast(pos, 16, 1.2);
      if (g.enemies) g.enemies.killAllOnScreen(g.cam.visibleRect(), 0.08);
      if (g.projectiles) g.projectiles.clearEnemyShots(true);
      if (g.clock) g.clock.setTimeScale(0.25, 0.08);
      if (g.gfx && typeof g.gfx.setSlowmoLook === 'function') g.gfx.setSlowmoLook(1);
      if (g.audio && typeof g.audio.setSlowmo === 'function') g.audio.setSlowmo(1);
      if (g.bus) g.bus.emit('special', {});
      this._slow = 1.4;
    }
    if (g.cam) g.cam.pushIn(0.1, 0.5);
  }

  _arena() {
    const g = this.game;
    g.loadStage(3);
    this.pilot.reset();
    this.pilot.setGoal({ mode: 'boss' });
    this._seg = 'boss';
    this._feedOn = false;
    g.startBoss();
    this._cap('bossRise');
    this._music('boss');
  }

  _phase(n, capId) {
    const boss = this.game.boss;
    if (boss && boss.active && !boss.dead && !boss.dying && boss.phase < n) boss.setPhase(n);
    this._cap(capId);
  }

  _ending() {
    const g = this.game;
    const E = STORY.ENDING || {}, C = STORY.CAPTIONS || {};
    this._seg = '';
    g.normalTime();
    g.clearActors();
    g.cutscenes.play('ending');
    if (g.shift && typeof g.shift.setClock === 'function') g.shift.setClock(E.clock || '6:04 PM');
    this._cap('ending', C.ending || C.home || E.caption || '6:04 PM. HOME.');
    this._music('ending');
  }
}