// The 64-second trailer. It is not a film: it enters the real stages, lets the autopilot play
// and sees to it that every beat of the cue list happens when it should.
//
// active            true while the trailer runs
// time              seconds into the trailer
// cue               key of the last cue
// hold              moment on time.real before which silence at the keys does not start it
// prepare()         builds all sets and stages between frames. start() calls it by itself.
// start(atSeconds)  from that moment on, 0 = from the beginning
// stop()            hands Len over to whoever pressed a key: in the middle of a stage right
//                   where he is, from a scene at the start of the first stage
// playScene(name)   a set outside the trailer, for the end of a played day. False if not built.
// update(realDt, dt)   every frame, before hero, enemies and camera, also while the player
//                   plays: it notices keys, and three seconds without any
// intent(dt)        what the autopilot wants, once per frame while active
//
// scenes.update() is called from here. ctx.autopilot and ctx.scenes are created if missing.
// ctx.createBoss(), if there is one, is asked for ctx.boss while the title is up.
//
// enterStage(ctx, id, { checkpoint, at })   the whole procedure of beginning a stage; the
//                   game uses it for the player as well. Returns the place { x, y }.
// callSeconds(call) how long a phone call takes on the screen
//
// Events: directorStart { at }   handOver { stage }   cue { key, t }

import { Rng, clamp, lerp } from '../core/math.js';
import { HERO } from '../data/tuning.js';
import { STAGES } from '../data/levels.js';
import { CALLS, CAPTIONS, STAGE_CARDS } from '../data/story.js';
import { makeIntent } from '../systems/input.js';
import { Autopilot } from './autopilot.js';
import { Scenes, MORNING } from './scenes.js';

export const TRAILER_SECONDS = 64;
const IDLE_SECONDS = 3;
const MUSIC_LEAD = 0.3;           // the score wants to know a little earlier
const SCENE_STARTS = { title: 0, morning: 6, home: 61 };

const BOSS_FIGHT = [50.2, 55.7];  // his account is settled between these two moments
const FLYERS = new Set(['reminder', 'notice']);

// ================================================================ beginning a stage
export function enterStage(ctx, id, { checkpoint, at = null } = {}) {
  const { stages, scenes, enemies, arsenal, boss, hero, rig } = ctx;
  if (scenes) scenes.leave();
  if (boss) boss.reset();
  if (enemies) enemies.clear();
  if (arsenal) arsenal.clear();
  const spot = stages.enter(id, checkpoint) || stages.current.spawn;
  const place = { x: spot.x, y: spot.y };
  if (at) {
    place.x = at.x;
    const ground = ctx.physics ? ctx.physics.groundAt(at.x, (at.y ?? spot.y) + 0.5) : null;
    place.y = ground ?? at.y ?? spot.y;
  }
  hero.setScripted(false);
  hero.spawn(place.x, place.y);
  const data = stages.current;
  if (arsenal) for (const item of data.pickups || []) arsenal.spawnPickup(item.type, item.x, item.y);
  if (enemies) enemies.loadWaves(data.waves, { fromX: place.x });
  if (rig) {
    rig.setShot('follow', { blend: 0 });
    rig.snap();
  }
  return place;
}

// Where to start filming: at a checkpoint made for it, or where most happens.
function filmSpot(data, { metres, ladder = false, chain = 0 }) {
  const named = Object.entries(data.checkpoints || {}).map(([name, p]) => ({ name, x: p.x, y: p.y }));
  const marked = named.find(({ name }) => /direct|trailer|film|cut/i.test(name));
  if (marked) return marked;
  const end = data.exitX ?? data.length ?? Infinity;
  let best = null;
  let bestScore = -Infinity;
  for (const spot of [{ name: undefined, x: data.spawn.x, y: data.spawn.y }, ...named]) {
    const within = (x, a, b) => x >= spot.x + a && x <= spot.x + b;
    let score = 0;
    for (const wave of data.waves || []) if (within(wave.triggerX, -1, metres)) score += wave.spawns.length;
    if (ladder && (data.ladders || []).some((l) => within(l.x, 2, metres * 0.45))) score += 14;
    if (chain && (data.chains || []).some((c) => within(c.triggerX, chain * 0.7, chain * 1.25))) score += 18;
    if (spot.x + metres > end) score -= (spot.x + metres - end) * 0.8;
    if (score > bestScore) {
      bestScore = score;
      best = spot;
    }
  }
  return best;
}

// ================================================================ words
function say(d, keys, fallback, seconds = 2.4) {
  let words = null;
  for (const key of keys) {
    if (CAPTIONS && CAPTIONS[key]) {
      words = CAPTIONS[key];
      break;
    }
  }
  if (Array.isArray(words)) words = words[0];
  d.ctx.hud.caption(words || fallback, seconds);
}

function pickCall() {
  if (!Array.isArray(CALLS) || !CALLS.length) return null;
  const about = (pattern) => CALLS.find((call) => pattern.test(JSON.stringify(call)));
  return about(/milk/i) || about(/marta/i) || CALLS[0];
}

export function callSeconds(call) {
  let total = 0.5;
  const entries = [...(call.lines || []), ...(call.reply ? [].concat(call.reply) : [])];
  for (const entry of entries) {
    const text = typeof entry === 'string' ? entry : entry.text || '';
    total += (entry && entry.seconds) || clamp(text.length * 0.055, 1.1, 3.2);
  }
  return total;
}

// ================================================================ the cue list
const stageReady = (id) => (ctx) => ctx.stages.isReady(id);
const music = (t, name) => ({
  t: Math.max(0, t - MUSIC_LEAD),
  key: `music.${name}`,
  music: true,
  run: (ctx, d) => ctx.music && ctx.music.play(name, { at: d.origin + t, restart: true }),
});

// t = seconds from the start. scene: sets everything up by itself, so the trailer can jump to
// it. needs: waits until this is true.
export const TIMELINE = [
  // ---- 0-6 the painting
  music(0, 'title'),
  {
    t: 0, key: 'title', scene: true,
    run(ctx, d) {
      d.openScene('title');
      ctx.hud.setMode('title');
      ctx.rig.setShot('titleHero', { blend: 0 });
      ctx.rig.snap();
    },
  },

  // ---- 6-12 the working day begins
  music(6, 'morning'),
  {
    t: 6, key: 'van', scene: true, needs: (ctx) => ctx.scenes.isReady('morning'),
    run(ctx, d) {
      d.openScene('morning');
      ctx.hud.clear();
      ctx.hud.setMode('cinema');
      ctx.hud.stageCard(STAGE_CARDS.morning, 1.45);
      ctx.rig.setShot('vanWide', { blend: 0 });
      ctx.rig.snap();
    },
  },
  {
    t: 6 + MORNING.face, key: 'face',
    run(ctx, d) {
      ctx.rig.setShot('faceClose', { blend: 0 });
      say(d, ['face', 'faceClose', 'closeup'], 'Len Dombek, 40. Slept from one to five.', 1.45);
    },
  },
  {
    t: 6 + MORNING.getUp, key: 'getUp',
    run(ctx, d) {
      ctx.rig.setShot('vanWide', { blend: 0, frame: 2.7, yaw: 0.34, pitch: -0.02, offset: { x: 0.15, y: 0.98, z: 0 } });
      say(d, ['getUp', 'knees', 'tailgate'], 'The knees, on schedule', 0.9);
    },
  },
  {
    t: 6 + MORNING.clock, key: 'clockIn',
    run(ctx, d) {
      ctx.rig.setShot('vanWide', { blend: 0, frame: 2.35, yaw: 0.1, pitch: 0.02, offset: { x: 0.22, y: 1.12, z: 0 } });
      say(d, ['clockIn', 'timeClock', 'clock'], 'Clocked in', 1.2);
    },
  },
  {
    t: 6 + MORNING.go, key: 'go',
    run(ctx) {
      ctx.rig.setShot('lowChase', { blend: 0, frame: 2.9, yaw: 0.5 });
      ctx.rig.snap();
    },
  },

  // ---- 12-26 Palm Promenade
  music(12, 'promenade'),
  {
    t: 12, key: 'promenade', scene: true, needs: stageReady('promenade'),
    run(ctx, d) {
      d.openStage('promenade', { metres: 76 });
      ctx.score.reset();
      ctx.hero.hasMilk = false;
      ctx.hud.stageCard(STAGE_CARDS.promenade, 2);
      d.keepCompany(4, ['reminder', 'clamp', 'notice', 'reminder', 'interest']);
      d.goOn({ style: 'run', pace: 1, holdSpecial: true });
      ctx.rig.setShot('whipPan', { blend: 0 });
      ctx.rig.snap();
    },
  },
  { t: 14.2, key: 'firstWave', run: (ctx, d) => say(d, ['promenade', 'firstWave', 'reminders'], 'First reminders of the day') },
  {
    t: 15.6, key: 'chase',
    run(ctx) {
      ctx.rig.setShot('lowChase', { blend: 0.55 });
    },
  },
  {
    t: 18.2, key: 'bailiff',
    run(ctx, d) {
      ctx.rig.setShot('follow', { blend: 0.5 });
      if (!d.isNear('bailiff', 14)) d.summon('bailiff', 1, 6.5);
      d.goOn({ style: 'run', pace: 0.85, holdSpecial: true });
      say(d, ['bailiff', 'shield', 'door'], 'The bailiff has brought a door');
    },
  },
  {
    t: 21.3, key: 'rush',
    run(ctx, d) {
      d.keepCompany(6, ['notice', 'clamp', 'reminder', 'interest', 'reminder']);
      d.goOn({ style: 'run', pace: 1, holdSpecial: true });
      ctx.arsenal.spawnPickup('coffee', ctx.hero.x + 5, d.groundAt(ctx.hero.x + 5));
      ctx.rig.setShot('crowdWide', { blend: 0.6 });
      say(d, ['coffee', 'rush', 'powerup'], 'Second coffee');
    },
  },
  {
    t: 23.7, key: 'chase2',
    run(ctx) {
      ctx.rig.setShot('lowChase', { blend: 0.45 });
    },
  },

  // ---- 26-40 Waterworks 9
  music(26, 'waterworks'),
  {
    t: 26, key: 'waterworks', scene: true, needs: stageReady('waterworks'),
    run(ctx, d) {
      d.openStage('waterworks', { metres: 66, ladder: true, chain: 52 });
      ctx.hud.stageCard(STAGE_CARDS.waterworks, 2);
      d.keepCompany(3, ['reminder', 'clamp', 'reminder', 'notice']);
      d.headForChain(36.2);
      ctx.rig.setShot('whipPan', { blend: 0 });
      ctx.rig.snap();
    },
  },
  {
    t: 28.8, key: 'call',
    run(ctx, d) {
      const call = pickCall();
      if (!call) return;
      ctx.hud.showCall(call);
      ctx.hero.answerCall(Math.min(5.6, callSeconds(call)));
      say(d, ['call', 'phone', 'phoneCall', 'marta'], 'Lunch break, unpaid', 2.6);
      if (d.pilot.status !== 'climb') ctx.rig.setShot('follow', { blend: 0.5, frame: 4.1 });
    },
  },
  {
    t: 31.6, key: 'shaft',
    run(ctx, d) {
      d.keepCompany(5, ['reminder', 'notice', 'clamp', 'interest']);
      if (d.pilot.status !== 'climb') ctx.rig.setShot('follow', { blend: 0.6 });
    },
  },
  {
    t: 33.2, key: 'nearMiss',
    run(ctx, d) {
      d.nearMiss();
      say(d, ['nearMiss', 'miss', 'closeCall'], 'He has ducked under worse');
    },
  },
  {
    t: 34.6, key: 'milk',
    run(ctx, d) {
      const { hero, arsenal } = ctx;
      if (hero.hasMilk) return;
      const x = hero.x + 4.5 * (hero.facing || 1);
      const item = arsenal.spawnPickup('milk', x, d.groundAt(x));
      if (item) item.temporary = false;
      say(d, ['milk', 'theMilk'], 'The milk', 1.6);
    },
  },
  {
    t: 36.2, key: 'chain',
    run(ctx, d) {
      ctx.hud.hideCall();
      if (!ctx.hero.hasMilk) ctx.hero.give('milk');
      d.chainNow();
      d.goOn({ style: 'run', pace: 1, holdSpecial: true });
      ctx.rig.setShot('lowChase', { blend: 0.35, frame: 4.8 });
      say(d, ['chain', 'explosions', 'pipes'], 'Those pipes were due for replacement');
    },
  },
  { t: 37.9, key: 'chain2', run: (ctx, d) => d.burst(5) },

  // ---- 40-48 The Grid
  music(40, 'grid'),
  {
    t: 40, key: 'grid', scene: true, needs: stageReady('grid'),
    run(ctx, d) {
      d.openStage('grid', { metres: 30 });
      ctx.hud.stageCard(STAGE_CARDS.grid, 1.9);
      d.keepCompany(25, ['reminder', 'clamp', 'reminder', 'interest', 'notice', 'reminder', 'clamp', 'bailiff'], 0.1, true);
      d.goOn({ style: 'run', pace: 0.8, holdSpecial: true });
      ctx.rig.setShot('whipPan', { blend: 0 });
      ctx.rig.snap();
    },
  },
  {
    t: 41.6, key: 'crowd',
    run(ctx, d) {
      d.goOn({ style: 'fight', pace: 0.6, holdSpecial: true });
      ctx.rig.setShot('crowdWide', { blend: 0.6 });
      say(d, ['crowd', 'grid', 'everyone'], 'All of them, at twenty to five', 2.3);
    },
  },
  {
    t: 44, key: 'special',
    run(ctx, d) {
      const { hero } = ctx;
      d.keepCompany(0);
      hero.addMeter(hero.maxMeter);
      d.goOn({ style: 'stand', holdSpecial: false, useSpecialAt: 0 });
      say(d, ['special', 'backCrack', 'crack'], 'The Back Crack', 2.8);
    },
  },
  {
    t: 44.5, key: 'specialSure',
    run(ctx, d) {
      if (d.specialSeen < 43.9 && !ctx.hero.isSpecial) ctx.hero.startSpecial({ free: true });
    },
  },
  {
    t: 46.4, key: 'silence',
    run(ctx, d) {
      ctx.enemies.hitCircle(ctx.hero.x, ctx.hero.y + 1, 18, 99, 'crack');
      d.goOn({ style: 'run', pace: 0.8, holdSpecial: true });
      ctx.rig.setShot('follow', { blend: 0.7, frame: 4.4 });
      say(d, ['afterSpecial', 'better', 'relief'], 'Better', 1.4);
    },
  },

  // ---- 48-61 The Balloon Payment
  music(48, 'boss'),
  {
    t: 48, key: 'boss', scene: true, needs: (ctx) => !!ctx.boss && ctx.stages.isReady('arena'),
    run(ctx, d) {
      d.openArena();
      d.keepCompany(0);
      d.goOn({ style: 'watch' });
      ctx.rig.setShot('bossReveal', { blend: 0 });
      ctx.rig.snap();
      say(d, ['boss', 'bossReveal', 'balloon'], 'The Balloon Payment', 2.1);
    },
  },
  {
    t: BOSS_FIGHT[0], key: 'bossFight',
    run(ctx, d) {
      d.goOn({ style: 'fight', holdSpecial: true });
      ctx.rig.setShot('bossFight', { blend: 0.55 });
    },
  },
  { t: 52.4, key: 'bossTalk', run: (ctx, d) => say(d, ['bossFight', 'fight', 'instalment'], 'He would like to discuss the terms') },
  {
    t: BOSS_FIGHT[1], key: 'bossOpen',
    run(ctx) {
      ctx.boss.hit('core', 6);
      ctx.time.slowmo(0.45, 0.4);
    },
  },
  {
    t: 56.3, key: 'lastShot',
    run(ctx, d) {
      ctx.boss.finish();
      d.goOn({ style: 'watch' });
    },
  },
  music(57.25, 'finale'),
  {
    t: 56.95, key: 'finale',
    run(ctx, d) {
      ctx.hud.setMode('cinema');
      ctx.rig.setShot('finale', { blend: 0.5, duration: 4 });
      say(d, ['finale', 'bossDown', 'settled'], 'Settled in full', 2.8);
    },
  },

  // ---- 61-64 home
  music(61, 'home'),
  {
    t: 61, key: 'home', scene: true, needs: (ctx) => ctx.scenes.isReady('home'),
    run(ctx, d) {
      d.openScene('home');
      ctx.hud.clear();
      ctx.hud.setMode('end');
      ctx.rig.setShot('frontStep', { blend: 0 });
      ctx.rig.snap();
      say(d, ['home', 'frontStep', 'end'], '17:58. Two minutes early.', 2.9);
    },
  },
  {
    t: 61.55, key: 'payslip',
    run(ctx) {
      ctx.hud.showPayslip({ milk: true });
    },
  },
].sort((a, b) => a.t - b.t);

// ================================================================ director
export class Director {
  constructor(ctx) {
    this.ctx = ctx;
    this.active = false;
    this.time = 0;
    this.origin = 0;
    this.cue = '';
    this.hold = 0;
    this.specialSeen = -1;
    if (!ctx.autopilot) ctx.autopilot = new Autopilot(ctx);
    if (!ctx.scenes) ctx.scenes = new Scenes(ctx);
    this.pilot = ctx.autopilot;

    this._rest = makeIntent();
    this._rng = new Rng(1758);
    this._next = 0;
    this._sceneStart = 0;
    this._startX = 0;
    this._prepared = null;
    this._wanted = false;
    this._company = { count: 0, mix: [], pause: 0.5, both: false, rest: 0, turn: 0 };
    this._chainIndex = -1;
    this._chainSeen = -1;
    this._missWindow = -1;
    this._slowed = false;
    this._nudge = 0;
    this._listen();
  }

  _listen() {
    const { bus } = this.ctx;
    if (!bus) return;
    bus.on('chain', () => {
      this._chainSeen = this.time;
    });
    bus.on('specialStart', () => {
      if (!this.active) return;
      this.specialSeen = this.time;
      this.ctx.rig.setShot('specialOrbit', { blend: 0.22, duration: 2.6 });
    });
    bus.on('special', () => {
      if (this.active) this.ctx.time.slowmo(0.22, 1.25);
    });
    bus.on('nearMiss', () => {
      if (!this.active || this.time > this._missWindow) return;
      this._missWindow = -1;
      this.ctx.time.slowmo(0.32, 0.5);
      this.ctx.rig.punchFov(-5);
    });
    bus.on('enemyDown', (e) => {
      if (!this.active || this._slowed || e.type !== 'bailiff' || this.cue === 'crowd') return;
      this._slowed = true;
      this.ctx.time.slowmo(0.35, 0.35);
    });
    bus.on('bossHit', () => this._settle());
  }

  // ---------------------------------------------------------------- getting ready
  prepare() {
    if (this._prepared) return this._prepared;
    const { ctx } = this;
    const compile = (...groups) => Promise.all(groups.filter(Boolean).map((group) => ctx.pipeline.precompile(group)));
    const jobs = [
      () => ctx.scenes.buildAsync('morning'),
      // The largest single piece of work, done while the picture is at its calmest
      () => (!ctx.boss && ctx.createBoss ? ctx.createBoss() : null),
      () => ctx.stages.buildAsync('promenade'),
      () => ctx.enemies.prewarm(),
      () => ctx.arsenal.prewarm(),
      // Shots and sparks stay hidden until the first one flies; their shaders should not
      () => compile(ctx.arsenal.group, ctx.particles.group, ctx.fx.group, ctx.hero.model.root),
      () => ctx.stages.buildAsync('waterworks'),
      () => ctx.stages.buildAsync('grid'),
      () => ctx.stages.buildAsync('arena'),
      () => ctx.boss && ctx.boss.prewarm(),
      () => ctx.scenes.buildAsync('home'),
    ];
    this._prepared = (async () => {
      // Let the first picture out before the work starts
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      for (const job of jobs) {
        try {
          await job();
        } catch (error) {
          console.error('Director: something could not be prepared.', error);
        }
      }
    })();
    return this._prepared;
  }

  // ---------------------------------------------------------------- start and stop
  start(atSeconds = 0) {
    const { time, input, hero, score, boss, bus } = this.ctx;
    const at = clamp(atSeconds, 0, TRAILER_SECONDS - 0.1);
    this.prepare();
    time.paused = false;
    this.active = true;
    this.hold = 0;
    this._wanted = false;
    this.origin = time.real - at;
    if (input) input.consumeAny();
    if (score) score.reset();
    if (hero) hero.shielded = true;
    if (boss) boss.mortal = false;
    this._rewind(at);
    if (bus) bus.emit('directorStart', { at });
    this._runCues();
  }

  // Finds the set-up cue that covers this moment and the music that belongs to it.
  _rewind(at) {
    this.time = at;
    this.cue = '';
    this.specialSeen = -1;
    this._chainSeen = -1;
    this._missWindow = -1;
    this._slowed = false;
    this.keepCompany(0);
    this.pilot.reset();
    let first = 0;
    let tune = null;
    TIMELINE.forEach((cue, i) => {
      if (cue.t > at) return;
      if (cue.scene) first = i;
      if (cue.music) tune = cue;
    });
    this._next = first;
    if (tune && TIMELINE.indexOf(tune) < first) tune.run(this.ctx, this);
  }

  stop() {
    if (!this.active) return;
    const { hero, boss, input, time } = this.ctx;
    this.active = false;
    this.keepCompany(0);
    if (hero) hero.shielded = false;
    if (boss) boss.mortal = true;
    if (input) input.consumePause();
    time.slowmo(1, 0.01);
    this._handOver();
  }

  _handOver() {
    const { stages, scenes, hud, rig, boss, hero, score, music: tunes, bus } = this.ctx;
    const inStage = !scenes.current && stages.current;
    if (!inStage) {
      if (!stages.isReady('promenade')) {
        this._wanted = true;        // he is on his way
        return;
      }
      enterStage(this.ctx, 'promenade');
      score.reset();
      hero.hasMilk = false;
      hud.clear();
      hud.setMode('game');
      hud.stageCard(STAGE_CARDS.promenade);
      if (tunes) tunes.play('promenade');
    } else {
      hud.clear();
      hud.setMode('game');
      rig.setShot(boss && boss.active ? 'bossFight' : 'follow', { blend: 0.45 });
    }
    this._wanted = false;
    if (bus) bus.emit('handOver', { stage: stages.currentId });
  }

  // ---------------------------------------------------------------- frame
  update(realDt, dt) {
    const { input, time, scenes } = this.ctx;
    if (!this.active) {
      if (this._wanted) this._handOver();
      if (scenes.current) scenes.update(dt, realDt, time.real - this.origin - this._sceneStart);
      const silent = input && !time.paused && time.real >= this.hold;
      if (silent && input.idleSeconds(performance.now()) >= IDLE_SECONDS) this.start(0);
      return;
    }
    if (input && input.consumeAny()) {
      this.stop();
      return;
    }

    this.time = time.real - this.origin;
    if (this.time >= TRAILER_SECONDS) {
      // And on Wednesday the same again
      this.origin += TRAILER_SECONDS;
      if (time.real - this.origin > TRAILER_SECONDS) this.origin = time.real;
      const { score } = this.ctx;
      if (score) score.reset();
      this._rewind(0);
      this.time = time.real - this.origin;
    }
    this._runCues();
    if (scenes.current) scenes.update(dt, realDt, this.time - this._sceneStart);
    else this._supervise(realDt);
  }

  intent(dt) {
    return this.active ? this.pilot.think(dt) : this._rest;
  }

  _runCues() {
    const { ctx } = this;
    while (this._next < TIMELINE.length && TIMELINE[this._next].t <= this.time) {
      const cue = TIMELINE[this._next];
      if (cue.needs && !cue.needs(ctx)) {
        // Not built yet. Stay on the present picture, unless the next set is due and ready.
        let later = -1;
        let tune = null;
        let passed = null;
        for (let i = this._next + 1; i < TIMELINE.length && TIMELINE[i].t <= this.time; i++) {
          const other = TIMELINE[i];
          if (other.music) passed = other;
          if (other.scene && (!other.needs || other.needs(ctx))) {
            later = i;
            tune = passed;
          }
        }
        if (later < 0) return;
        // The music of that set stands before it in the list and must not be skipped
        if (tune) tune.run(ctx, this);
        this._next = later;
        continue;
      }
      this._next++;
      if (!cue.music) this.cue = cue.key;
      try {
        cue.run(ctx, this);
      } catch (error) {
        console.error(`Director: cue "${cue.key}" failed.`, error);
      }
      if (ctx.bus) ctx.bus.emit('cue', { key: cue.key, t: cue.t });
    }
  }

  // ---------------------------------------------------------------- tools for the cues
  // The acting keeps to the same clock as the cuts, even if the set came a little late.
  openScene(name) {
    this.keepCompany(0);
    this.ctx.time.slowmo(1, 0.01);
    this.ctx.scenes.enter(name);
    this._sceneStart = SCENE_STARTS[name] ?? this.time;
  }

  playScene(name) {
    const { time, scenes } = this.ctx;
    time.slowmo(1, 0.01);
    if (!scenes.enter(name)) return false;
    this.origin = time.real;
    this._sceneStart = 0;
    return true;
  }

  openStage(id, wishes) {
    const { ctx } = this;
    const { hero, hud, time } = ctx;
    time.slowmo(1, 0.01);
    const spot = filmSpot(STAGES[id], wishes);
    const place = enterStage(ctx, id, spot ? { checkpoint: spot.name, at: spot } : {});
    hero.shielded = true;
    hero.health = hero.maxHealth;
    hero.body.vx = HERO.runSpeed * 0.8;
    this.pilot.reset();
    this._startX = place.x;
    this._slowed = false;
    hud.clear();
    hud.setMode('game');
  }

  openArena() {
    const { ctx } = this;
    const { hero, hud, boss, physics, stages, time } = ctx;
    time.slowmo(1, 0.01);
    enterStage(ctx, 'arena');
    const stage = stages.current;
    const { minX, maxX } = physics.bounds;
    let home = stage.boss && Number.isFinite(stage.boss.x) ? stage.boss.x : NaN;
    if (!Number.isFinite(home)) home = Number.isFinite(minX) && maxX - minX < 70 ? (minX + maxX) / 2 : hero.x + 4;
    const x = home - 3.2;
    hero.spawn(x, this.groundAt(x, stage.spawn.y));
    hero.shielded = true;
    hero.health = hero.maxHealth;
    hero.hasMilk = true;
    this.pilot.reset();
    boss.mortal = false;
    boss.start({ fast: true, x: home });
    // Clear first: the bar of the boss has just been put up by his entrance
    hud.clear();
    hud.setMode('game');
  }

  goOn(goal) {
    const { stages } = this.ctx;
    const stage = stages.current;
    const end = stage ? stage.exitX ?? stage.length : undefined;
    this.pilot.setGoal({ x: Number.isFinite(end) ? end - 3 : Infinity, ...goal });
  }

  // Arrives at the explosion chain at the right moment, taking the ladders on the way.
  headForChain(when) {
    const chains = this.ctx.stages.current.chains || [];
    const ideal = this._startX + 50;
    this._chainIndex = -1;
    chains.forEach((chain, i) => {
      if (chain.triggerX < this._startX + 12) return;
      const best = chains[this._chainIndex];
      if (!best || Math.abs(chain.triggerX - ideal) < Math.abs(best.triggerX - ideal)) this._chainIndex = i;
    });
    const chain = chains[this._chainIndex];
    if (chain) this.goOn({ x: chain.triggerX + 0.8, within: Math.max(1, when - this.time), style: 'run', climb: true, holdSpecial: true });
    else this.goOn({ style: 'run', pace: 0.85, climb: true, holdSpecial: true });
  }

  groundAt(x, y = this.ctx.hero.y) {
    const ground = this.ctx.physics.groundAt(x, y + 0.6);
    return ground === null || ground === undefined || ground < y - 4 ? y : ground;
  }

  // The chain of the stage if it is in the picture, otherwise one of our own.
  chainNow() {
    if (this.time - this._chainSeen < 1.6 && this._chainSeen > 0) return;
    const { stages, hero } = this.ctx;
    const chain = (stages.current.chains || [])[this._chainIndex];
    if (chain && chain.points.some(([x]) => Math.abs(x - hero.x - 4) < 9)) {
      stages.triggerChain(this._chainIndex);
      return;
    }
    this.burst(9);
  }

  burst(count) {
    const { fx, hero, rig } = this.ctx;
    const rng = this._rng;
    for (let i = 0; i < count; i++) {
      const x = hero.x - 2.5 + i * 2.1 + rng.range(-0.5, 0.5);
      fx.explode(x, hero.y + rng.range(0.8, 3.6), -3.8 - (i % 3) * 1.6, rng.range(1.8, 3), { delay: i * 0.17, debris: 6 });
    }
    rig.shake(0.3);
  }

  // Something fast at head height. He knows what to do.
  nearMiss() {
    const { arsenal, hero, enemies, audio } = this.ctx;
    const side = hero.facing || 1;
    const x = hero.x + side * clamp(enemies.view.half + 1, 5, 9);
    arsenal.fireEnemy('stamp', { x, y: hero.y + 1.42, z: 0 }, { x: -side * 7.5, y: 0 }, { radius: 0.3 });
    if (audio) audio.sfx('dive', { x, gain: 0.6 });
    this._missWindow = this.time + 1.8;
  }

  // ---------------------------------------------------------------- company
  // Keeps at least this many machines round him, on top of what the stage sends.
  keepCompany(count, mix = [], pause = 0.45, both = false) {
    Object.assign(this._company, { count, mix, pause, both, rest: count > 12 ? 0.2 : 1, turn: 0 });
  }

  isNear(type, range) {
    const { enemies, hero } = this.ctx;
    return enemies.active.some((e) => e.alive && e.type === type && Math.abs(e.x - hero.x) < range);
  }

  summon(type, side, distance) {
    const { enemies, hero } = this.ctx;
    const x = hero.x + side * distance;
    if (FLYERS.has(type)) {
      const y = hero.y + this._rng.range(1.5, 3.1);
      return enemies.spawn(type, x, y, { from: side > 0 ? 'right' : 'left', drop: false });
    }
    const ground = this.ctx.physics.groundAt(x, hero.y + 1.2);
    if (ground === null || ground === undefined || Math.abs(ground - hero.y) > 2.5) return null;
    return enemies.spawn(type, x, ground, { drop: false });
  }

  _supervise(realDt) {
    const { enemies, hero, rig, boss } = this.ctx;

    // Ladders get their own picture
    const climbing = this.pilot.status === 'climb';
    if (climbing && (rig.shotName === 'follow' || rig.shotName === 'lowChase' || rig.shotName === 'whipPan')) rig.setShot('ladder', { blend: 0.4 });
    else if (!climbing && rig.shotName === 'ladder' && hero.body.onGround) rig.setShot('follow', { blend: 0.5 });

    const c = this._company;
    if (c.count > 0 && c.mix.length && !hero.isSpecial) {
      c.rest -= realDt;
      if (c.rest <= 0) {
        c.rest = c.pause;
        let near = enemies.pending;
        for (const e of enemies.active) if (e.alive && Math.abs(e.x - hero.x) < 11) near++;
        if (near < c.count) {
          const type = c.mix[c.turn % c.mix.length];
          const side = c.both && c.turn % 2 ? -1 : 1;
          const rng = this._rng;
          const distance = c.both ? rng.range(2.6, enemies.view.half + 1.5) : enemies.view.half + rng.range(0.5, 2.5);
          this.summon(type, side * (c.both ? 1 : hero.facing || 1), distance);
          c.turn++;
        }
      }
    }

    // If he has been busy dodging, the account is kept up to date for him
    if (boss && boss.active && this.time > BOSS_FIGHT[0] && this.time < BOSS_FIGHT[1]) {
      this._nudge -= realDt;
      if (this._nudge <= 0) {
        this._nudge = 0.35;
        if (boss.health / boss.maxHealth > this._balance() + 0.14) boss.hit('dome', 2);
      }
    }
  }

  // Share of his health the boss should still have by now.
  _balance() {
    const [from, to] = BOSS_FIGHT;
    return lerp(1, 0.1, clamp((this.time - from) / (to - from), 0, 1));
  }

  // Every hit that lands counts a little more in the trailer, as far as the schedule asks.
  _settle() {
    const { boss } = this.ctx;
    if (!this.active || !boss || !boss.active || boss.health <= 1) return;
    const due = Math.max(1, this._balance() * boss.maxHealth);
    if (boss.health > due) boss.health = Math.max(due, boss.health - boss.maxHealth * 0.055);
  }
}