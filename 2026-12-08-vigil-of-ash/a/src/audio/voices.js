import { makeRng } from '../core/math.js';
import { INSTRUMENTS } from '../data/score.js';

/*
 * The rack uses AudioContext seconds exclusively. It doesn't know about
 * rooms, frames or the transport. All gain changes, including voice theft,
 * take place on the audio thread.
 *
 * Signal path:
 *   partials -> filter -> envelope -> theft gate -> pan -> stem
 *                                                     \-> chapel -> stem
 *   score + fight -> duck -> music
 *   stinger ---------------> music
 *   ironwork + weather ----> effects
 *   music + effects -> master -> compressor -> destination
 *
 * Keeping the reflections inside their stem is important: silencing the
 * orchestra must also silence its echo without silencing a swinging chain.
 */

const finite = (n, fallback) => Number.isFinite(n) ? n : fallback;
const bound = (n, a, b) => Math.max(a, Math.min(b, n));
const QUIET = 0.0001;
const STEAL = 0.009;
const LIMIT = 36;
const MUSIC_LIMIT = 25;
const FX_LIMIT = 12;
const mtof = n => 440 * 2 ** ((n - 69) / 12);

function gain(c, level = 1) {
  const n = c.createGain();
  n.gain.value = level;
  return n;
}

function filter(c, type, hz, q = 0.7) {
  const n = c.createBiquadFilter();
  n.type = type;
  n.frequency.value = bound(hz, 12, c.sampleRate * 0.465);
  n.Q.value = q;
  return n;
}

function pan(c, position) {
  if (!c.createStereoPanner) return gain(c);
  const n = c.createStereoPanner();
  n.pan.value = bound(position, -1, 1);
  return n;
}

function glide(param, target, t, tau) {
  // setTargetAtTime continues from the computed value at t; don't read
  // .value to estimate the middle of a ramp scheduled in the future.
  param.cancelScheduledValues(t);
  param.setTargetAtTime(target, t, Math.max(0.002, tau));
}

function permanent(r, ...nodes) {
  r.wiring.push(...nodes);
  return nodes[0];
}

function chamber(r, destination, size) {
  const c = r.context;
  const inlet = permanent(r, gain(c));
  for (const [time, position, volume] of [
    [0.078, -0.58, 0.58], [0.119, 0.55, 0.45]
  ]) {
    const delay = c.createDelay(0.5);
    delay.delayTime.value = time * size;
    const wall = filter(c, 'lowpass', 2210 / size, 0.48);
    const returned = gain(c, volume);
    const feedback = gain(c, 0.26);
    const side = pan(c, position);
    inlet.connect(delay);
    delay.connect(wall);
    wall.connect(feedback);
    feedback.connect(delay);
    wall.connect(returned);
    returned.connect(side);
    side.connect(destination);
    permanent(r, delay, wall, returned, feedback, side);
  }
  return inlet;
}

function makeNoise(c, rng) {
  // A prime-ish length and offset starts avoid a repeated snare transient.
  // The narrow cross-seam has no DC step when used as a weather loop.
  const len = Math.floor(c.sampleRate * 1.37) + 1;
  const b = c.createBuffer(1, len, c.sampleRate);
  const a = b.getChannelData(0);
  for (let j = 0; j < len; j++) a[j] = rng.float() * 2 - 1;
  for (let j = 0; j < 48; j++) {
    a[len - 48 + j] *= (48 - j) / 48;
    a[j] *= j / 48;
  }
  return b;
}

export function createRack(context, seed = 0x1991a11) {
  const c = context;
  const rng = makeRng(seed);
  const r = {
    context: c, rng, noise: makeNoise(c, rng), instruments: INSTRUMENTS,
    buses: Object.create(null), stems: Object.create(null),
    wiring: [], voices: new Set(), disposed: false,
    levels: Object.create(null), weather: null
  };

  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 13;
  comp.ratio.value = 4;
  comp.attack.value = 0.006;
  comp.release.value = 0.19;
  permanent(r, comp);
  comp.connect(c.destination);

  function bus(id, parent, amount) {
    const n = permanent(r, gain(c, amount));
    n.connect(parent);
    r.buses[id] = n;
    r.levels[id] = amount;
    return n;
  }
  const master = bus('master', comp, 0.78);
  const music = bus('music', master, 0.81);
  const effects = bus('effects', master, 0.91);
  const duck = bus('duck', music, 1);
  const score = bus('score', duck, 1);
  const fight = bus('fight', duck, 0);
  const sting = bus('stinger', music, 1);
  const ambience = bus('ambience', effects, 1);
  for (const [id, dest, size] of [
    ['score',score,1.16], ['fight',fight,0.78],
    ['stinger',sting,1.32], ['fx',effects,0.86]
  ]) {
    r.stems[id] = { dry: dest, wet: chamber(r, dest, size) };
  }

  // A continuous, very low rain bed. Close-miked splashes and thunder
  // are separate events. Starting the loop silent costs no voice slots.
  const rain = c.createBufferSource();
  rain.buffer = r.noise;
  rain.loop = true;
  rain.playbackRate.value = 0.82;
  const low = filter(c, 'lowpass', 3950, 0.55);
  const high = filter(c, 'highpass', 740, 0.55);
  const rainBus = bus('rain', ambience, 0);
  rain.connect(high);
  high.connect(low);
  low.connect(rainBus);
  permanent(r, rain, low, high);
  rain.start();
  r.weather = rain;

  // A splice cancels even notes that have not yet sounded. 'music'
  // leaves stingers alone: a glassfall can ring across the first bar.
  r.hush = (scope = 'all', when = c.currentTime, fade = 0.024) => {
    const t = Math.max(when, c.currentTime);
    for (const v of r.voices) {
      if (scope === 'all' || scope === v.stem ||
          (scope === 'music' && (v.stem === 'score' || v.stem === 'fight'))) {
        retire(v, t, fade);
      }
    }
  };
  return r;
}

/** Gain, not dB. 'rain' is the raw noise level before the effects slider. */
export function setBus(r, bus, level, when = r.context.currentTime, smoothing = 0.028) {
  if (r.disposed || !r.buses[bus]) return;
  const value = bound(finite(level, 0), 0, bus === 'rain' ? 0.15 : 1.5);
  if (r.levels[bus] === value) return;
  r.levels[bus] = value;
  glide(r.buses[bus].gain, value,
    Math.max(r.context.currentTime, finite(when, r.context.currentTime)), smoothing);
}

function disconnectVoice(v) {
  if (!v.rack.voices.delete(v)) return;
  for (const n of v.nodes) {
    try { n.disconnect(); } catch { /* already detached with its context */ }
  }
  v.sources.length = v.nodes.length = 0;
}

function retire(v, when, fade) {
  if (v.end <= when) return;
  const end = Math.min(v.end, when + Math.max(0.002, fade));
  const a = v.gate.gain;
  if (when < v.stolenAt) {
    a.cancelScheduledValues(when);
    a.setValueAtTime(when <= v.start ? 0 : 1, when);
    a.linearRampToValueAtTime(0, end);
    v.stolenAt = when;
  }
  for (const s of v.sources) {
    try { s.stop(end); } catch { /* ended on the audio thread */ }
  }
  v.end = end;
}

function rank(v, t) {
  // At equal priority favour a note with some sustain still to come.
  const remaining = Math.min(1, Math.max(0, v.end - t));
  return v.priority + remaining * 0.53 + v.velocity * 0.27;
}

function reserve(r, id, stem, priority, maxOfKind, start, end, velocity) {
  if (r.disposed) return null;
  const fx = stem === 'fx';
  let total = 0, classCount = 0, kindCount = 0;
  let same, group, any;
  const older = (a,b) => !a || rank(b,start) < rank(a,start) ? b : a;
  for (const v of r.voices) {
    if (v.end <= start || v.start >= end || v.stolenAt <= start) continue;
    total++;
    any = older(any,v);
    if ((v.stem === 'fx') !== fx) continue;
    classCount++;
    group = older(group,v);
    if (v.id === id) {
      kindCount++;
      same = older(same,v);
    }
  }
  const victim = kindCount >= maxOfKind ? same :
    classCount >= (fx ? FX_LIMIT : MUSIC_LIMIT) ? group :
    total >= LIMIT ? any : null;
  if (victim) {
    if (victim.priority > priority + 0.5) return null;
    retire(victim,start,STEAL);
  }
  // Also bound the small overlap of scheduled release tails during a
  // pathological burst of hundreds of shard events in one JS task.
  if (r.voices.size >= LIMIT * 2) return null;
  const c = r.context;
  const env = gain(c, 0), gate = gain(c, 1);
  env.connect(gate);
  const v = {
    rack:r, id, stem, priority, velocity, start, end, stolenAt:Infinity,
    env, gate, input:env, nodes:[env,gate], sources:[]
  };
  r.voices.add(v);
  return v;
}

function route(v, position, send, f) {
  const c = v.rack.context, dest = v.rack.stems[v.stem];
  const stereo = pan(c, position);
  v.nodes.push(stereo);
  v.gate.connect(stereo);
  stereo.connect(dest.dry);
  if (send > 0) {
    const wet = gain(c, send);
    stereo.connect(wet);
    wet.connect(dest.wet);
    v.nodes.push(wet);
  }
  if (f) {
    const tone = filter(c, f.type, f.hz, f.q);
    tone.connect(v.env);
    v.input = tone;
    v.nodes.push(tone);
    return tone;
  }
  return null;
}

function startSource(v, source, offset) {
  v.sources.push(source);
  v.nodes.push(source);
  if (offset !== undefined) source.start(v.start, offset);
  else source.start(v.start);
  source.stop(v.end);
}

function oscillator(v, wave, hz, level, cents = 0, endHz, slide) {
  const c = v.rack.context;
  const src = c.createOscillator(), g = gain(c, level);
  src.type = wave;
  src.frequency.setValueAtTime(Math.max(1,hz), v.start);
  src.detune.value = cents;
  if (endHz != null) src.frequency.exponentialRampToValueAtTime(
    Math.max(1,endHz), v.start + slide);
  src.connect(g);
  g.connect(v.input);
  v.nodes.push(g);
  startSource(v,src);
  return src;
}

function hiss(v, level, rate = 1, band, position = 0) {
  const r = v.rack, c = r.context;
  const src = c.createBufferSource(), g = gain(c, level);
  src.buffer = r.noise;
  src.loop = true;
  src.playbackRate.value = rate;
  src.connect(g);
  if (band) {
    const n = filter(c,band.type,band.hz,band.q);
    g.connect(n);
    n.connect(v.input);
    v.nodes.push(n);
  } else g.connect(v.input);
  v.nodes.push(g);
  startSource(v,src, (r.rng.float() * 0.95 + position) % r.noise.duration);
}

function vibrato(v, partials, vibr) {
  const c = v.rack.context, src = c.createOscillator();
  const depth = gain(c, 0);
  src.frequency.value = vibr.hz;
  depth.gain.setValueAtTime(0,v.start + (vibr.delay ?? 0));
  depth.gain.linearRampToValueAtTime(vibr.cents,v.start + (vibr.delay ?? 0) + 0.11);
  src.connect(depth);
  for (const osc of partials) depth.connect(osc.detune);
  v.nodes.push(depth);
  startSource(v,src);
}

function finishVoice(v) {
  // All sources share one stop boundary, including LFOs. Wait for the
  // last ended callback rather than relying on a wall-clock timeout.
  let alive = v.sources.length;
  if (!alive) { disconnectVoice(v); return; }
  for (const src of v.sources) src.onended = () => {
    src.onended = null;
    if (--alive === 0) disconnectVoice(v);
  };
}

function envelope(v, e, level, hold) {
  const a = v.env.gain, t = v.start;
  const attack = Math.min(e.attack, hold * 0.8);
  const decay = Math.min(e.decay, hold - attack);
  // A short written gate doesn't force a slow organ stop to reach full
  // volume, nor does it collapse a long decay to an instantaneous dip.
  const peak = level * bound(attack / Math.max(0.001,e.attack),0.1,1);
  const last = peak * (1 - (1 - e.sustain) * decay / Math.max(0.001,e.decay));
  a.setValueAtTime(0,t);
  a.linearRampToValueAtTime(peak,t+attack);
  a.linearRampToValueAtTime(last,t+attack+decay);
  a.setValueAtTime(last,t+hold);
  a.exponentialRampToValueAtTime(Math.min(QUIET,Math.max(0.000001,last)),v.end-0.002);
  a.linearRampToValueAtTime(0,v.end);
}

/**
 * instrument is a manuscript voice ID, or {id,stem,pan?}. A supplied pan
 * replaces the placement of that instrument in the chapel.
 */
export function playNote(r, instrument, note, velocity, when, duration) {
  if (r.disposed || !Number.isFinite(note) || !(velocity > 0)) return;
  const id = typeof instrument === 'string' ? instrument : instrument?.id;
  const spec = r.instruments[id];
  if (!spec) return;
  const req = instrument?.stem;
  const stem = req === 'fight' || req === 'stinger' ? req : 'score';
  const t = Math.max(r.context.currentTime, finite(when,r.context.currentTime));
  const hold = bound(finite(duration,0.15),0.008,30);
  const vel = bound(velocity,0.001,1.2);
  const priority = stem === 'stinger' ? 4 : spec.kind === 'noise' ? 0.8 :
    id === 'wireBass' || id === 'bourdon' ? 2.9 : stem === 'fight' ? 1.5 : 2.2;
  const v = reserve(r,id,stem,priority,spec.limit,t,t+hold+spec.envelope.release+0.003,vel);
  if (!v) return;
  const drum = spec.kind === 'drum';
  // On a tabor filter the skin noise, not the low pitched shell.
  const f = route(v,finite(instrument?.pan,spec.pan),spec.send ?? 0.052,
    drum ? null : spec.filter);
  if (f && spec.filterEnd) {
    f.frequency.setValueAtTime(f.frequency.value,t);
    f.frequency.exponentialRampToValueAtTime(spec.filterEnd,t+Math.min(hold,0.18));
  }
  envelope(v,spec.envelope,spec.gain * vel,hold);
  if (drum) {
    oscillator(v,spec.wave,spec.pitchHz[0],1 - spec.noise * 0.58,0,
      spec.pitchHz[1],spec.pitchSeconds);
    hiss(v,spec.noise,1,spec.filter || {type:'lowpass',hz:1900,q:0.57});
  } else if (spec.kind === 'noise') {
    hiss(v,0.84);
    for (const hz of spec.metallicHz ?? []) oscillator(v,'square',hz,0.085);
  } else {
    const hz = mtof(bound(note,0,127));
    const partials = [];
    for (const s of spec.stops) {
      if (hz*s.ratio < r.context.sampleRate*0.47) {
        partials.push(oscillator(v,s.wave,hz*s.ratio,s.level,s.cents));
      }
    }
    if (partials.length && spec.vibrato) vibrato(v,partials,spec.vibrato);
  }
  finishVoice(v);
}

/*
 * Foley scores. Each strike has a body, an edge and a decay in a particular
 * material. Entries are [seconds,attack,volume,send,priority,limit,program].
 * Program tools: struck(mode frequencies), scrape(filtered noise), and
 * bend(a moving resonance). No long sample masquerading as synthesis.
 */
const foley = {
  chainCast:[0.24,.006,.38,.12,3,3,f=>{
    f.scrape('bandpass',2400,510,.9,.35);
    f.struck([973,1661,2437],[.20,.13,.07],.092);
    f.bend('triangle',440,145,.12,.08);
  }],
  chainReturn:[.115,.003,.24,.08,1,3,f=>{
    f.struck([1170,1873,2663],[.22,.14,.08],.084);
    f.scrape('highpass',1810,2820,.6,.14);
  }],
  chainGuard:[.16,.009,.21,.10,1,2,f=>{
    f.scrape('bandpass',800,2360,1.1,.41);
    f.struck([651,1717],[.13,.09],.07);
  }],
  hookCatch:[.32,.002,.42,.19,3.4,2,f=>{
    f.struck([513,857,1341,2150],[.38,.27,.14,.08],.22);
    f.scrape('highpass',2200,910,.6,.31);
  }],
  ironHit:[.27,.002,.48,.13,3.4,4,f=>{
    f.struck([212,528,1239,2077],[.38,.28,.16,.085],.18);
    f.scrape('bandpass',2210,550,.72,.54);
  }],
  parry:[.36,.002,.43,.18,3.6,3,f=>{
    f.struck([729,1091,1796,2841],[.32,.24,.15,.10],.27);
    f.bend('sine',1680,2400,.13,.07);
  }],
  boneHit:[.14,.002,.48,.095,2.6,4,f=>{
    f.bend('triangle',273,101,.062,.45);
    f.struck([611,857],[.21,.13],.043);
    f.scrape('bandpass',1950,820,.94,.48);
  }],
  boneFall:[.39,.003,.42,.13,2.8,2,f=>{
    for (const [dt,hz] of [[0,521],[.061,710],[.106,399],[.204,837],[.267,624]]) {
      f.tap(dt,hz,.046,.34*(1-dt*2));
    }
    f.scrape('bandpass',1270,380,.9,.22);
  }],
  stoneHit:[.25,.003,.54,.12,3,4,f=>{
    f.bend('sine',148,53,.13,.62);
    f.scrape('lowpass',2490,240,.9,.91);
    f.tap(.042,355,.067,.20);
  }],
  glass:[.58,.002,.39,.22,3,4,f=>{
    f.struck([1141,1777,2639,3821],[.31,.20,.13,.10],.28);
    f.scrape('highpass',3120,1450,.53,.45);
    f.tap(.091,2021,.18,.22); f.tap(.171,1342,.14,.18);
  }],
  glassfall:[1.25,.004,.63,.26,5,1,f=>{
    f.scrape('bandpass',5380,1390,.75,.97);
    f.bend('triangle',109,39,.34,.50);
    f.struck([603,923,1531,2377],[.26,.24,.16,.13],.61);
    for (const [dt,hz] of [[.09,2170],[.20,1610],[.32,2831],[.48,1183],[.68,1810]]) {
      f.tap(dt,hz,.16,.25);
    }
  }],
  candle:[.18,.002,.29,.08,2,3,f=>{
    f.tap(0,716,.05,.43); f.tap(.032,1180,.082,.29);
    f.scrape('bandpass',1800,750,.7,.4);
  }],
  foot:[.087,.006,.27,.055,.9,3,f=>{
    f.bend('triangle',101,49,.056,.43);
    f.scrape('lowpass',970,330,.68,.74);
  }],
  leap:[.14,.012,.25,.05,1,2,f=>{
    f.bend('triangle',151,229,.082,.25);
    f.scrape('bandpass',590,1180,.75,.42);
  }],
  splash:[.29,.006,.36,.13,1.8,3,f=>{
    f.scrape('bandpass',1020,3100,1.16,.87);
    f.bend('sine',320,174,.11,.18);
    f.tap(.11,1140,.073,.11);
  }],
  blade:[.19,.007,.32,.08,2.4,3,f=>{
    f.scrape('bandpass',3600,700,1.8,.52);
    f.bend('sine',1390,621,.12,.16);
  }],
  axe:[.34,.009,.37,.09,2.5,2,f=>{
    f.scrape('bandpass',690,2130,1.4,.72);
    f.tap(.021,414,.053,.34); f.tap(.122,318,.061,.31);
    f.tap(.218,243,.062,.28);
  }],
  relic:[.88,.018,.40,.31,4.8,1,f=>{
    f.struck([294,440,589,884,1321],[.35,.26,.20,.17,.10],.68);
    f.scrape('highpass',920,5300,.55,.28);
    f.bend('sine',1174,2348,.36,.13);
  }],
  collect:[.24,.003,.27,.13,2,4,f=>{
    f.tap(0,987,.09,.5); f.tap(.056,1480,.14,.42);
  }],
  silk:[.36,.004,.35,.20,2,2,f=>{
    f.bend('triangle',451,191,.27,.33);
    f.struck([376,581,832],[.17,.15,.12],.22);
  }],
  spirit:[.72,.082,.36,.31,2.8,2,f=>{
    f.bend('triangle',229,147,.60,.34);
    f.bend('sine',339,220,.59,.26);
    f.scrape('bandpass',1830,570,3.6,.55);
  }],
  furnace:[.54,.027,.50,.16,3.5,3,f=>{
    f.scrape('lowpass',2900,440,.95,.96);
    f.bend('sawtooth',72,39,.34,.24);
    f.bend('sine',114,53,.28,.46);
  }],
  hurt:[.28,.006,.39,.13,3.7,2,f=>{
    f.bend('triangle',319,138,.18,.43);
    f.scrape('bandpass',1620,480,1.9,.58);
  }],
  thunder:[2.24,.018,.74,.22,4,1,f=>{
    f.scrape('lowpass',932,125,.77,1.0);
    f.bend('sine',82,32,1.65,.58);
    f.tap(.24,61,.62,.42); f.tap(.58,47,.83,.38);
    f.tap(.92,42,.69,.21);
  }],
  lastPeal:[1.66,.006,.57,.33,5,1,f=>{
    f.struck([98,244,352,531,821],[.43,.34,.20,.17,.11],1.15);
    f.bend('sine',129,41,.77,.34);
  }]
};

export function playNoiseCue(r, cue, params = {}, when = r.context.currentTime) {
  if (r.disposed || !Object.hasOwn(foley,cue)) return;
  const [length,attack,volume,send,priority,limit,perform] = foley[cue];
  const c = r.context, t = Math.max(c.currentTime,finite(when,c.currentTime));
  const velocity = bound(finite(params.gain ?? params.velocity,1),0,1.5);
  if (!velocity) return;
  const v = reserve(r,cue,'fx',priority,limit,t,t+length+0.003,velocity);
  if (!v) return;
  route(v,bound(finite(params.pan,0),-1,1),send,null);
  const pitch = bound(finite(params.pitch,1),0.42,2.3)*(0.974+0.052*r.rng.float());
  const peak = volume * velocity;
  v.env.gain.setValueAtTime(0,t);
  v.env.gain.linearRampToValueAtTime(peak,t+attack);
  v.env.gain.exponentialRampToValueAtTime(Math.max(QUIET,peak*0.09),t+length*.90);
  v.env.gain.linearRampToValueAtTime(0,v.end);

  function tap(dt, hz, duration, level, wave = 'sine') {
    const src = c.createOscillator(), g = gain(c,0);
    src.type = wave;
    src.frequency.value = hz * pitch;
    const at = t+dt, end = Math.min(v.end,at+duration);
    if (end <= at+0.004) return;
    g.gain.setValueAtTime(0,at);
    g.gain.linearRampToValueAtTime(level,at+0.003);
    g.gain.exponentialRampToValueAtTime(QUIET,end);
    src.connect(g);
    g.connect(v.input);
    v.sources.push(src);
    v.nodes.push(src,g);
    src.start(at);
    src.stop(end);
  }

  perform({
    tap,
    struck(hz,levels,tail) {
      hz.forEach((f,i)=>tap(0,f,tail/(1+i*.21),levels[i]));
    },
    bend(wave,from,to,seconds,level) {
      oscillator(v,wave,from*pitch,level,0,to*pitch,seconds);
    },
    scrape(type,from,to,q,level) {
      const n = filter(c,type,from*pitch,q);
      const src = c.createBufferSource(), g = gain(c,level);
      src.buffer = r.noise;
      src.loop = true;
      src.playbackRate.value = .86 + r.rng.float()*.29;
      n.frequency.setValueAtTime(n.frequency.value,t);
      n.frequency.exponentialRampToValueAtTime(
        bound(to*pitch,16,c.sampleRate*.465),t+length*.83);
      src.connect(n);
      n.connect(g);
      g.connect(v.input);
      v.nodes.push(n,g);
      startSource(v,src,r.rng.float()*r.noise.duration);
    }
  });
  finishVoice(v);
}

export function releaseRack(r, when = r.context.currentTime) {
  if (r.disposed) return;
  const c = r.context, t = Math.max(c.currentTime,finite(when,c.currentTime));
  r.hush('all',t,0.018);
  setBus(r,'master',0,t,0.004);
  r.disposed = true;
  const detach = () => {
    for (const v of r.voices) disconnectVoice(v);
    for (const n of r.wiring) {
      try { n.disconnect(); } catch { /* context closed */ }
    }
    r.wiring.length = 0;
    r.weather = null;
  };
  r.weather.onended = detach;
  try { r.weather.stop(t+0.035); } catch { detach(); }
  if (c.state === 'suspended' || c.state === 'closed') detach();
}