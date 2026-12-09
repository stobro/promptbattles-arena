import * as book from '../data/score.js';
import { createRack, playNote, playNoiseCue, setBus, releaseRack } from './voices.js';

/*
 * updateAudio is called once per presentation, after all fixed ticks.
 * events: newly delivered event records in order, or {events:[...]}.
 * Never pass a session's entire history. A seek delivers NO old events.
 * listener: {x,width} in WORLD pixels, or {left,right}; positive pan east.
 * transport: seconds since page origin, or a FrameTiming with optional
 *   cue, take (TakeSpec), takeTick (COMMAND ticks within take), heat [0,1],
 *   phase ('leaded'|'unleaded'), cleared, rain [0,1], paused, options.
 * Pass takeTick on a cold reel entry; the musical pickup is the take's
 * written entry bar plus the elapsed local beats. Normal cuts within a
 * piece keep their counterpoint. For manual play no take is necessary.
 *
 * cueScore(c,id) requests a piece on the next transport sample. It is
 * idempotent. An explicit beatOffset requests a seek, in QUARTER notes
 * from the cue's entry bar, even if the piece is already playing.
 *
 * AudioContext time supplies the output clock, never the page phase. A
 * blocked, suspended or missing device cannot stop the game clock.
 */

const finite = (x, fallback) => Number.isFinite(x) ? x : fallback;
const clamp = (x, a, b) => Math.max(a,Math.min(b,x));
const STEP_EPS = 1e-7;
const LEAD = 0.009;
const cache = new WeakMap();
const isOwn = (o,k) => Object.prototype.hasOwnProperty.call(o,k);

function manuscripts(score) {
  const songs = score?.SONGS ?? book.SONGS;
  const patterns = score?.PATTERNS ?? book.PATTERNS;
  if (songs === book.SONGS && patterns === book.PATTERNS && cache.has(songs)) {
    return cache.get(songs);
  }
  const compiled = Object.create(null);
  for (const s of Object.values(songs)) {
    const groups = Array.from({length:s.stepsPerBar*s.bars.length},()=>[]);
    const notes = [];
    let longest = 1;
    for (const bar of s.bars) {
      for (const tr of bar.tracks) {
        const patch = {id:tr.instrument,stem:tr.stem};
        for (const e of patterns[tr.pattern].events) {
          const step = bar.index*s.stepsPerBar + e.step;
          const note = {
            step, fraction:step-Math.floor(step), duration:e.duration,
            pitch:e.note, velocity:e.velocity*tr.gain, patch
          };
          groups[Math.floor(step)].push(note);
          notes.push(note);
          longest = Math.max(longest,e.duration);
        }
      }
    }
    // Simultaneous attacks in a chord use exactly the same audio timestamp.
    for (const g of groups) g.sort((a,b)=>a.fraction-b.fraction);
    compiled[s.id] = {
      song:s, groups, longest,
      stepTime:60/(s.bpm*s.stepsPerBeat),
      loop:s.loopStart*s.stepsPerBar, end:s.loopEnd*s.stepsPerBar
    };
  }
  if (songs === book.SONGS && patterns === book.PATTERNS) cache.set(songs,compiled);
  return compiled;
}

function clockNow() { return performance.now() * 0.001; }

function audioDevice(c) {
  if (c.closed || c.context?.state === 'closed') return false;
  if (c.context) return true;
  const Device = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Device) return false;
  try {
    c.context = new Device({latencyHint:'interactive'});
  } catch {
    try { c.context = new Device(); } catch { return false; }
  }
  return true;
}

function ensureRack(c) {
  if (!c.context || c.context.state !== 'running' || c.closed) return false;
  if (!c.rack) {
    c.rack = createRack(c.context,c.seed);
    c.rack.instruments = c.instruments;
    c.needsJoin = true;
  }
  return true;
}

export function createConductor(score = book) {
  const c = {
    library:manuscripts(score), instruments:score.INSTRUMENTS ?? book.INSTRUMENTS,
    map:score.SCORE_MAP ?? book.SCORE_MAP, stingers:score.STINGERS ?? book.STINGERS,
    seed:0x51a71e, context:null, rack:null, closed:false,
    cue:'peal', pending:null, take:null, requested:null, sceneDriver:null,
    origin:clockNow(), baseSeconds:0, baseStep:0, anchored:false,
    nextStep:null, lastSeconds:null, lastAudio:null, wasRunning:false,
    needsJoin:true, asleep:false, resumeJob:null,
    heat:0, targetHeat:0, heatHold:0, duckUntil:0, lastEvents:new Map(),
    stingNotes:[], options:{}, pauseAt:null
  };
  // Opening on an origin where autoplay is permitted needs no DOM event.
  // If the context is blocked, don't build nodes or queue a phantom chord.
  audioDevice(c);
  if (ensureRack(c)) updateAudio(c,[],null,0);
  c.dispose = () => {
    if (c.closed) return;
    c.closed = true;
    if (c.rack) releaseRack(c.rack);
    const device = c.context;
    if (device && device.state !== 'closed') {
      // Let a live context finish its de-click ramp before disconnecting.
      const close = () => { try { device.close()?.catch(()=>{}); } catch {} };
      if (device.state === 'running') setTimeout(close,52);
      else close();
    }
    c.stingNotes.length = 0;
    c.lastEvents.clear();
  };
  return c;
}

/** Call directly inside keydown/pointerdown, before any await in the handler. */
export function unlockAudio(c) {
  if (!audioDevice(c)) return Promise.resolve(false);
  const device = c.context;
  if (device.state === 'running') {
    c.asleep = false;
    return Promise.resolve(ensureRack(c));
  }
  // Issue resume on each actual gesture: some browsers keep the original
  // autoplay request pending until a NEW, gesture-authorized call arrives.
  let attempt;
  try { attempt = device.resume(); } catch { return Promise.resolve(false); }
  c.asleep = false;
  const job = Promise.resolve(attempt).then(()=>{
    if (c.closed || c.asleep) return false;
    c.needsJoin = true;
    return ensureRack(c);
  },()=>false);
  c.resumeJob = job;
  job.then(()=>{ if (c.resumeJob === job) c.resumeJob = null; });
  return job;
}

export function cueScore(c, cue, beatOffset) {
  const id = typeof cue === 'string' ? cue : cue?.id;
  if (c.closed || !isOwn(c.map.cues,id)) return;
  const seek = Number.isFinite(beatOffset);
  if (!seek && (c.pending?.id ?? c.cue) === id) return;
  c.pending = {id, beats:seek ? Math.max(0,beatOffset) : 0};
}

function startPiece(c,id,beats,now) {
  const cue = c.map.cues[id], chart = c.library[cue.song];
  c.cue = id;
  c.baseSeconds = now;
  c.baseStep = cue.entryBar*chart.song.stepsPerBar + beats*chart.song.stepsPerBeat;
  c.nextStep = null;
  c.needsJoin = true;
  c.anchored = true;
  c.rack?.hush('music',c.context.currentTime,c.map.spliceSeconds);
}

function row(chart, absolute) {
  if (absolute < 0) return [];
  const {loop,end} = chart;
  const i = absolute < end ? absolute : loop + (absolute-end)%(end-loop);
  return chart.groups[i];
}

function mixOptions(c, opt, at) {
  const r = c.rack;
  setBus(r,'master',opt.muted ? 0 : clamp(finite(opt.master,.78),0,1),at);
  setBus(r,'music',clamp(finite(opt.music,.81),0,1),at);
  setBus(r,'effects',clamp(finite(opt.effects,.91),0,1),at);
}

function joinSustains(c, chart, step, at) {
  // Admit the remaining body of notes held across the cut. Do not replay
  // percussion, quill transients or last bar's bell at the new downbeat.
  const low = Math.max(0,Math.floor(step-chart.longest));
  for (let j = low; j <= Math.floor(step); j++) {
    for (const n of row(chart,j)) {
      const onset = j+n.fraction, age = step-onset;
      if (age <= STEP_EPS || n.duration <= age) continue;
      const kind = c.instruments[n.patch.id].kind;
      if (kind !== 'bow' && kind !== 'stops') continue;
      const remain = (n.duration-age)*chart.stepTime;
      if (remain < .067) continue;
      playNote(c.rack,n.patch,n.pitch,n.velocity*.85,at+LEAD,remain);
    }
  }
}

function schedule(c, now, at) {
  const cue = c.map.cues[c.cue], chart = c.library[cue.song];
  let step = c.baseStep + (now-c.baseSeconds)/chart.stepTime;
  step = Math.max(0,step);
  if (Math.abs(step-Math.round(step)) < STEP_EPS) step = Math.round(step);
  const join = c.needsJoin || c.nextStep === null;
  if (join) {
    joinSustains(c,chart,step,at);
    c.nextStep = Math.floor(step);
    c.needsJoin = false;
  }
  const horizon = step + c.map.lookAheadSeconds/chart.stepTime;
  // A late RAF can miss the look-ahead. Discard expired attacks instead
  // of firing a burst of compensating notes. Gated notes end on the grid.
  c.nextStep = Math.max(c.nextStep, Math.floor(step - c.map.maxLateSeconds/chart.stepTime));
  while (c.nextStep <= horizon) {
    const j = c.nextStep++;
    for (const n of row(chart,j)) {
      const delta = (j+n.fraction-step)*chart.stepTime;
      if (join && delta < -STEP_EPS || delta < -c.map.maxLateSeconds) continue;
      const t = Math.max(at+.002,at+LEAD+delta);
      const end = at+LEAD+delta+n.duration*chart.stepTime;
      if (end <= t+.003) continue;
      playNote(c.rack,n.patch,n.pitch,n.velocity,t,end-t);
    }
  }
}

const sfx = Object.assign(Object.create(null),{
  chainCast:'chainCast', lash:'chainCast', chainStrike:'chainCast',
  chainReturn:'chainReturn', chainRetract:'chainReturn',
  chainGuard:'chainGuard', guardSweep:'chainGuard',
  grappleAttach:'hookCatch', hookCatch:'hookCatch', grappleRelease:'chainReturn',
  deflect:'parry', parry:'parry', braceHit:'ironHit',
  candleBreak:'candle', passage:'stoneHit', wallBreak:'stoneHit',
  boneFall:'boneFall', boneChip:'boneHit',
  bridgeCrack:'stoneHit', bridgeFall:'stoneHit', treadLock:'ironHit',
  footstep:'foot', step:'foot', land:'foot', jump:'leap',
  waterKick:'splash', splash:'splash', fontDrop:'splash',
  pluckThread:'silk', spiderDrop:'silk', tremor:'silk',
  apparitionWake:'spirit', ghostProbe:'spirit',
  pickup:'collect', collect:'collect', equip:'chainReturn',
  throwBlade:'blade', throwAxe:'axe', relicPulse:'relic',
  glassStrain:'spirit', glassBreak:'glassfall', paneShear:'glass',
  glassDust:'glass', paneImpact:'glass', heelImpact:'stoneHit',
  leadFracture:'ironHit', ribShed:'glass', furnaceLight:'furnace',
  kilnLane:'furnace', kilnIgnite:'furnace', crownLand:'stoneHit',
  handShed:'glass', robeBurn:'furnace', pixelFire:'furnace',
  crownFall:'lastPeal', ashPeal:'spirit', lastReceipt:'lastPeal',
  hurt:'hurt', hunterHurt:'hurt', thunder:'thunder'
});

const hitMaterial = {
  iron:'ironHit', lead:'ironHit', brass:'ironHit', silver:'ironHit',
  glass:'glass', bone:'boneHit', wax:'candle', ectoplasm:'spirit',
  chitin:'boneHit', stone:'stoneHit', slate:'stoneHit', timber:'stoneHit'
};
const kindMaterial = {
  tollkeeper:'bone', knight:'ectoplasm', gargoyle:'slate',
  armour:'iron', spider:'chitin', apparition:'wax', heir:'glass'
};

function eventSound(e,type) {
  if (e.sound === false) return null;
  if (typeof e.sound === 'string') return e.sound;
  if (type === 'sound') return e.cue;
  if (type === 'secondary' || type === 'throw') {
    const w = e.weapon ?? e.projectile?.kind;
    return w === 'blade' || w === 'axe' ? w : null;
  }
  if (type === 'hit' || type === 'damage' || type === 'chainImpact' ||
      type === 'death' || type === 'break') {
    const kind = e.targetKind ?? e.target?.kind ?? e.actor?.kind;
    if (kind === 'hunter') return 'hurt';
    if (kind === 'candle') return 'candle';
    if (type === 'death' && kind === 'tollkeeper') return 'boneFall';
    const mat = e.material ?? kindMaterial[kind];
    return hitMaterial[mat] ?? 'stoneHit';
  }
  return sfx[type];
}

function viewOf(listener) {
  const left = listener?.left, right = listener?.right;
  const width = Number.isFinite(right-left) && right>left ?
    right-left : finite(listener?.width,300);
  return {
    x:Number.isFinite(left) && Number.isFinite(right) ? (left+right)*.5 :
      finite(listener?.x,0), half:Math.max(32,width*.5)
  };
}

function addSting(c, id, at, soundPan) {
  const s = c.stingers[id];
  if (!s) return;
  const sec = 60/(s.bpm*s.stepsPerBeat);
  let end = at;
  for (const e of s.events) {
    const when = at+LEAD+e.step*sec, duration = e.duration*sec;
    c.stingNotes.push({
      when,duration,note:e.note,velocity:e.velocity,
      patch:{id:e.instrument,stem:'stinger',
        pan:(c.instruments[e.instrument].pan ?? 0)*.78 + soundPan*.14}
    });
    end = Math.max(end,when+duration);
  }
  setBus(c.rack,'duck',Math.min(c.rack.levels.duck,s.duck),at,.013);
  c.duckUntil = Math.max(c.duckUntil,end+s.releaseSeconds);
}

function sendStings(c, at) {
  const q = c.stingNotes, through = at+c.map.lookAheadSeconds;
  let n = 0;
  for (const e of q) {
    if (e.when > through) { q[n++] = e; continue; }
    if (e.when < at-c.map.maxLateSeconds) continue;
    playNote(c.rack,e.patch,e.note,e.velocity,Math.max(at+.002,e.when),e.duration);
  }
  q.length = n;
  if (at >= c.duckUntil) setBus(c.rack,'duck',1,at,.12);
}

function reactions(c, events, listener, now, audible) {
  const ear = viewOf(listener);
  const at = audible ? c.context.currentTime : 0;
  // Limit the number of redundant near-identical sounds from a single
  // simulation batch. Killing six bones with one relic still sounds like
  // a relic and bones, not twelve clipped copies of a hit transient.
  const counts = new Map();
  for (const e of events) {
    if (!e || e.historical || e.silent) continue;
    const type = e.type ?? e.kind;
    const x = e.x ?? e.position?.x ?? e.point?.x ?? e.actor?.x;
    const rel = Number.isFinite(x) ? (x-ear.x)/ear.half : 0;
    const balance = clamp(rel*.77,-.91,.91);
    const action = c.map.events[type];
    if (action) {
      const old = c.lastEvents.get(type) ?? -Infinity;
      if (now-old >= (action.debounceTicks ?? 1)/60) {
        c.lastEvents.set(type,now);
        if (action.cue) cueScore(c,action.cue);
        if (action.fadeFight) { c.targetHeat = 0; c.heatHold = now; }
        if (audible && action.sting) addSting(c,action.sting,at,balance);
      }
    }
    if (type === 'hit' || type === 'damage' || type === 'deflect' || type === 'chainImpact') {
      c.targetHeat = 1;
      c.heatHold = now+1.45;
    }
    if (!audible) continue;
    const id = eventSound(e,type);
    if (!id) continue;
    const count = counts.get(id) ?? 0;
    if (count >= (id === 'foot' ? 1 : id === 'glass' ? 2 : 3)) continue;
    counts.set(id,count+1);
    const distant = 1/(1+Math.max(0,Math.abs(rel)-.7)*.79);
    const level = finite(e.gain, type === 'step' || type === 'footstep' ? .53 : 1);
    playNoiseCue(c.rack,id,{
      gain:distant*level/(1+count*.34), pan:balance, pitch:e.pitch
    },at+.002+count*.011);
  }
}

function takeOffset(c, id, take, tick, reelSeconds) {
  const chart = c.library[c.map.cues[id].song];
  const bar = c.map.takeBars[take?.id] ?? 0;
  const elapsed = Number.isFinite(tick) ? Math.max(0,tick/60) :
    Number.isFinite(reelSeconds) && Number.isFinite(take?.start) ?
      Math.max(0,reelSeconds-take.start) : 0;
  return bar*chart.song.beatsPerBar + elapsed*chart.song.bpm/60;
}

function stopPast(c) {
  if (c.rack) {
    c.rack.hush('all');
    setBus(c.rack,'rain',0,c.context.currentTime,.015);
    setBus(c.rack,'duck',1,c.context.currentTime,.021);
  }
  c.stingNotes.length = 0;
  c.duckUntil = 0;
  c.nextStep = null;
  c.needsJoin = true;
}

export function updateAudio(c, events = [], listener = null, transport) {
  if (c.closed) return;
  const a = transport && typeof transport === 'object' ? transport : {};
  const now = finite(typeof transport === 'number' ? transport : a.transportSeconds,
    clockNow()-c.origin);
  const take = a.take, takeId = take?.id ?? null;
  const dt = c.lastSeconds == null ? 0 : now-c.lastSeconds;
  const cut = a.discontinuity === true || c.lastSeconds !== null && (dt < -.002 || dt > .25);
  const switched = c.sceneDriver !== (a.driver ?? null);
  const newTake = c.take !== takeId;
  if (cut || switched) {
    stopPast(c);
    c.lastEvents.clear();
    c.heat = c.targetHeat = 0;
    c.heatHold = now;
  }
  c.lastSeconds = now;
  c.sceneDriver = a.driver ?? null;
  c.take = takeId;

  if (a.paused) {
    if (c.pauseAt === null) { c.pauseAt = now; stopPast(c); }
    c.lastAudio = null;
    return;
  }
  if (c.pauseAt !== null) {
    if (!take && !cut && !switched) c.baseSeconds += now-c.pauseAt;
    c.pauseAt = null;
    c.needsJoin = true;
  }

  const device = c.context;
  if (globalThis.document?.hidden) {
    if (!c.asleep) suspendAudio(c);
    return;
  }
  if (c.asleep) {
    c.asleep = false;
    // Only automatically resume a device the game itself put to sleep.
    // The unlock handler remains installed if browser policy refuses.
    if (device && device.state !== 'closed') void unlockAudio(c);
  }
  const audible = ensureRack(c);
  const at = audible ? device.currentTime : 0;
  if (audible && (!c.wasRunning || c.lastAudio !== null && Math.abs(at-c.lastAudio-dt)>.12)) {
    stopPast(c);
  }
  c.wasRunning = audible;
  c.lastAudio = audible ? at : null;

  // Treat a transport cue as declarative. If a fracture event changes
  // the music, an unchanged base cue on the next frame must NOT undo it.
  let requested = a.cue ?? take?.cue;
  if (a.cleared) requested = 'rain-answer';
  else if (a.phase === 'unleaded' || a.phase === 2) requested = 'furnace-inversion';
  if (requested && isOwn(c.map.cues,requested)) {
    const changed = c.requested !== requested;
    if (changed || newTake || cut || switched || !c.anchored) {
      if (!c.pending && (c.cue !== requested || cut || switched || !c.anchored)) {
        const beats = finite(a.beatOffset,
          take ? takeOffset(c,requested,take,a.takeTick,a.reelSeconds) : 0);
        cueScore(c,requested,beats);
      }
    }
    c.requested = requested;
  } else c.requested = null;

  const list = Array.isArray(events) ? events : events?.events ?? [];
  // A discontinuity has no meaningful backlog. Live state (including
  // boss phase) above is authoritative on the first frame after seeking.
  if (!cut) reactions(c,list,listener,now,audible);
  if (c.pending) {
    const {id,beats} = c.pending;
    c.pending = null;
    startPiece(c,id,beats,now);
  } else if (!c.anchored) {
    startPiece(c,c.cue,0,now);
  }

  const cue = c.map.cues[c.cue];
  if (now > c.heatHold) c.targetHeat = 0;
  const target = clamp(finite(a.heat,c.targetHeat),0,1);
  const time = target > c.heat ? cue.attackSeconds : cue.releaseSeconds;
  c.heat += (target-c.heat)*(1-Math.exp(-clamp(dt,0,.25)/Math.max(.01,time)));

  if (!audible) return;
  mixOptions(c,a.options ?? c.options,at);
  const mix = cue.fightFloor + c.heat*(cue.fightPeak-cue.fightFloor);
  setBus(c.rack,'fight',mix,at,.019);
  const rain = clamp(finite(a.rain,
    c.cue === 'peal' ? .95 : c.cue === 'procession' ? .64 :
    c.cue === 'rook-antiphon' ? .39 : c.cue === 'rain-answer' ? .25 : 0),0,1);
  setBus(c.rack,'rain',.084*rain,at,.29);
  schedule(c,now,at);
  sendStings(c,at);
}

export function suspendAudio(c) {
  if (c.closed || c.asleep) return;
  c.asleep = true;
  c.wasRunning = false;
  c.lastAudio = null;
  stopPast(c);
  if (c.context?.state === 'running') {
    try { c.context.suspend()?.catch(()=>{}); } catch { /* device removed */ }
  }
}