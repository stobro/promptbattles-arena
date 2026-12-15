import {
  TAU, clamp, saturate, lerp, smooth, createRandom, hash32
} from '../core/math.js';

const DEFAULT_SEED = 0x1904b417;
const SILENCE = 0.0001;

export function midiToHz(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

export function createNoiseBuffer(
  context,
  duration = 2,
  seed = DEFAULT_SEED
) {
  const length = Math.max(1, Math.ceil(context.sampleRate * duration));
  const buffer = context.createBuffer(1, length, context.sampleRate);

  const samples = buffer.getChannelData(0);
  const rng = createRandom(seed);

  for (let i = 0; i < length; i++) {
    samples[i] = rng.signed();
  }

  return buffer;
}

export function createImpulse(
  context,
  duration = 1.43,
  decay = 3.71,
  seed = DEFAULT_SEED
) {
  const rate = context.sampleRate;
  const length = Math.max(1, Math.ceil(rate * duration));

  const buffer = context.createBuffer(2, length, rate);

  for (let channel = 0; channel < 2; channel++) {
    const rng = createRandom(hash32(seed ^ (channel + 1)));
    const data = buffer.getChannelData(channel);

    let low = 0;

    for (let i = 0; i < length; i++) {
      const t = i / length;

      const white = rng.signed();

      low += (white - low) * 0.37;

      const attack = smooth(0.001, 0.009, i / rate);

      data[i] = (
        white * 0.29 + low * 0.71
      ) * Math.pow(1 - t, decay) * attack;
    }

    const reflections = [
      [0.017, 0.37],
      [0.031, -0.23],
      [0.047, 0.19],
      [0.073, -0.13],
      [0.109, 0.071]
    ];

    for (const [time, gain] of reflections) {
      const index = Math.floor(
        (time + channel * 0.0017) * rate
      );

      if (index < length) {
        data[index] += gain;
      }
    }
  }

  return buffer;
}

function gainNode(context, value, destination) {
  const node = context.createGain();

  node.gain.value = value;

  if (destination) node.connect(destination);

  return node;
}

function filterNode(
  context,
  type,
  frequency,
  q,
  destination
) {
  const filter = context.createBiquadFilter();

  filter.type = type;
  filter.frequency.value = Math.min(
    context.sampleRate * 0.47,
    Math.max(10, frequency)
  );

  filter.Q.value = q;

  if (destination) filter.connect(destination);

  return filter;
}

function stereoNode(context, pan, destination) {
  if (typeof context.createStereoPanner !== 'function') {
    return gainNode(context, 1, destination);
  }

  const node = context.createStereoPanner();

  node.pan.value = clamp(pan, -1, 1);
  node.connect(destination);

  return node;
}

function envelope(
  parameter,
  time,
  peak,
  attack,
  duration,
  release = 0.017
) {
  const start = Math.max(0, time);
  const end = start + Math.max(attack + 0.001, duration);

  parameter.cancelScheduledValues(start);

  parameter.setValueAtTime(SILENCE, start);

  parameter.linearRampToValueAtTime(
    Math.max(SILENCE, peak),
    start + Math.max(0.0001, attack)
  );

  parameter.exponentialRampToValueAtTime(
    SILENCE,
    end
  );

  parameter.setValueAtTime(0, end + release);

  return end + release;
}

function makeDistortionCurve(amount = 1.7) {
  const curve = new Float32Array(2048);

  const normalization = Math.tanh(amount);

  for (let i = 0; i < curve.length; i++) {
    const x = i / (curve.length - 1) * 2 - 1;

    curve[i] = Math.tanh(x * amount) / normalization;
  }

  return curve;
}

function disconnectNodes(nodes) {
  for (const node of nodes) {
    if (!node) continue;

    try {
      node.disconnect();
    } catch {
      // A source may already have disconnected itself on completion.
    }
  }
}

function makeHandle(source, nodes, stopTime, onEnd) {
  let ended = false;

  function finish() {
    if (ended) return;

    ended = true;
    disconnectNodes(nodes);
    onEnd?.();
  }

  source.onended = finish;

  return {
    source,
    stopTime,

    stop(time) {
      if (ended) return;

      try {
        source.stop(time);
      } catch {
        finish();
      }
    },

    dispose() {
      if (ended) return;

      try {
        source.stop();
      } catch {
        // The source has already reached its scheduled stop.
      }

      finish();
    },

    get ended() { return ended; }
  };
}

// The physical string is rendered into a reusable AudioBuffer. Its feedback
// delay is fractional, avoiding the noticeably sharp high frets produced by
// integer-only Karplus–Strong tuning. Each pass loses more high frequencies
// than lows, while the bridge and membrane add short, inharmonic resonances.
function synthesizeBanjoBuffer(
  context,
  note,
  string,
  brightness,
  variation,
  seed
) {
  const rate = context.sampleRate;
  const frequency = midiToHz(note);

  const rng = createRandom(hash32(
    seed ^
    Math.imul(Math.round(note * 100), 917) ^
    Math.imul(string + 1, 3709) ^
    Math.imul(variation + 1, 731)
  ));

  const fifth = string === 4;

  const duration = clamp(
    0.69 - (note - 55) * 0.0057 +
      (string === 3 ? 0.19 : 0) -
      (fifth ? 0.071 : 0),
    0.37, 1.07
  );

  const length = Math.ceil(duration * rate);
  const buffer = context.createBuffer(1, length, rate);
  const samples = buffer.getChannelData(0);

  const damping = clamp(
    0.31 - brightness * 0.13 +
      (string === 3 ? 0.053 : 0),
    0.073, 0.49
  );

  const period = Math.max(
    3, rate / frequency - damping
  );

  const delayLength = Math.ceil(period) + 3;
  const delay = new Float32Array(delayLength);

  const delayInteger = Math.floor(period);
  const fraction = period - delayInteger;

  const pluckPosition = clamp(
    0.116 + string * 0.017 + rng.signed() * 0.009,
    0.071, 0.29
  );

  const excitationLength = Math.ceil(period);
  const excitation = new Float32Array(excitationLength);

  let previousWhite = 0;
  let mean = 0;

  for (let i = 0; i < excitationLength; i++) {
    const white = rng.signed();

    const phase = i / excitationLength;

    const shape = phase < pluckPosition
      ? phase / pluckPosition
      : (1 - phase) / (1 - pluckPosition);

    const value =
      (white * 0.69 + previousWhite * 0.31) * 0.79 +
      (shape - 0.5) * 0.63;

    excitation[i] = value;
    previousWhite = white;
    mean += value;
  }

  mean /= excitationLength;

  for (let i = 0; i < excitationLength; i++) {
    excitation[i] -= mean;
  }

  const feedback = Math.exp(
    -6.91 / (frequency * duration * 1.19)
  );

  const bodyModes = [
    [297, 0.071, 23],
    [463, 0.053, 31],
    [718, 0.049, 39],
    [1137, 0.039, 49],
    [1791, 0.027, 71]
  ].map(([hz, strength, loss]) => {
    const radius = Math.exp(-loss / rate);

    return {
      a: 2 * radius * Math.cos(TAU * hz / rate),
      b: -radius * radius,
      gain: strength * (1 - radius) * 19,
      y1: 0,
      y2: 0
    };
  });

  let write = 0;
  let lastRead = 0;
  let previousOutput = 0;
  let bridgeLow = 0;
  let dc = 0;
  let maximum = 0;

  for (let i = 0; i < length; i++) {
    const seconds = i / rate;

    let ia = write - delayInteger;
    if (ia < 0) ia += delayLength;

    const ib = ia === 0 ? delayLength - 1 : ia - 1;

    const read = lerp(delay[ia], delay[ib], fraction);

    const filtered = lerp(read, lastRead, damping);
    lastRead = read;

    const excitationValue = i < excitationLength
      ? excitation[i] : 0;

    const stringValue = filtered * feedback + excitationValue;

    delay[write] = stringValue;
    write = (write + 1) % delayLength;

    const bridgeVelocity = stringValue - previousOutput;
    previousOutput = stringValue;

    bridgeLow += (stringValue - bridgeLow) * 0.37;

    let body = 0;

    for (const mode of bodyModes) {
      const y = bridgeVelocity * mode.gain +
        mode.a * mode.y1 + mode.b * mode.y2;

      mode.y2 = mode.y1;
      mode.y1 = y;
      body += y;
    }

    const pick = seconds < 0.018
      ? rng.signed() * Math.exp(-seconds * 389) *
        (0.33 + brightness * 0.17)
      : 0;

    const stiffness =
      Math.sin(TAU * frequency * 2.007 * seconds) *
        Math.exp(-seconds * 31) * 0.059 +
      Math.sin(TAU * frequency * 3.019 * seconds) *
        Math.exp(-seconds * 47) * 0.033;

    let value =
      bridgeLow * 0.51 +
      bridgeVelocity * (0.37 + brightness * 0.29) +
      stringValue * 0.29 +
      body * 0.61 +
      pick + stiffness;

    dc += (value - dc) * 0.0037;

    value -= dc;

    value *= smooth(0, 0.00061, seconds) *
      (1 - smooth(duration - 0.057, duration, seconds));

    samples[i] = value;
    maximum = Math.max(maximum, Math.abs(value));
  }

  const normalization = 0.91 / Math.max(0.13, maximum);

  for (let i = 0; i < length; i++) {
    samples[i] *= normalization;
  }

  return buffer;
}

export function makeBanjoVoice(
  context,
  destination,
  options = {}
) {
  const seed = options.seed ?? DEFAULT_SEED;

  const cache = new Map();
  const active = new Set();

  const body = filterNode(
    context, 'peaking', 703, 1.19, destination
  );

  body.gain.value = 2.7;

  const presence = filterNode(
    context, 'highshelf', 2370, 0.71, body
  );

  presence.gain.value = 2.1;

  const cutoff = filterNode(
    context, 'highpass', 113, 0.63, presence
  );

  const maxCache = options.cacheSize ?? 104;

  let index = 0;
  let disposed = false;

  function getBuffer(note, string, brightness, variation) {
    const key = [
      note.toFixed(2),
      string,
      Math.round(brightness * 3),
      variation
    ].join(':');

    if (cache.has(key)) {
      const buffer = cache.get(key);

      cache.delete(key);
      cache.set(key, buffer);

      return buffer;
    }

    const buffer = synthesizeBanjoBuffer(
      context,
      note,
      string,
      brightness,
      variation,
      seed
    );

    cache.set(key, buffer);

    if (cache.size > maxCache) {
      cache.delete(cache.keys().next().value);
    }

    return buffer;
  }

  function pluck(
    note = 67,
    time = context.currentTime,
    velocity = 1,
    settings = {}
  ) {
    if (disposed || velocity <= 0) return null;

    const string = clamp(
      Math.floor(settings.string ?? settings.stringIndex ?? 0),
      0, 4
    );

    const brightness = saturate(settings.brightness ?? 0.73);
    const variation = settings.variation ?? index++ % 2;

    const midi = clamp(Number(note) || 67, 35, 101);

    const start = Math.max(context.currentTime, time);

    const buffer = getBuffer(
      midi, string, brightness, variation
    );

    const source = context.createBufferSource();
    source.buffer = buffer;

    const pan = stereoNode(
      context,
      settings.pan ?? (string - 2) * 0.039,
      cutoff
    );

    const amplitude = gainNode(
      context,
      Math.max(0, velocity) *
        (settings.gain ?? 0.71),
      pan
    );

    source.connect(amplitude);

    if (source.detune) {
      source.detune.setValueAtTime(
        (settings.detune ?? 0) + 6.3, start
      );

      source.detune.exponentialRampToValueAtTime(
        0.01, start + 0.031
      );
    }

    const duration = Math.min(
      buffer.duration,
      settings.duration ?? buffer.duration
    );

    const end = start + duration;

    if (duration < buffer.duration - 0.01) {
      amplitude.gain.setValueAtTime(
        amplitude.gain.value,
        Math.max(start, end - 0.039)
      );

      amplitude.gain.exponentialRampToValueAtTime(
        SILENCE, end
      );
    }

    let handle;

    handle = makeHandle(
      source, [source, amplitude, pan],
      end, () => active.delete(handle)
    );

    active.add(handle);

    source.start(start);
    source.stop(end + 0.003);

    return handle;
  }

  function stopAll(time = context.currentTime) {
    for (const handle of active) handle.stop(time);
    active.clear();
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    for (const handle of active) handle.dispose();

    active.clear();
    cache.clear();

    disconnectNodes([body, presence, cutoff]);
  }

  return {
    pluck,
    play: pluck,
    getBuffer,
    stopAll,
    dispose,

    get activeVoices() { return active.size; },
    get cacheSize() { return cache.size; }
  };
}

function synthesizeBark(context, seed, size) {
  const rate = context.sampleRate;
  const duration = 0.41 + size * 0.057;

  const output = context.createBuffer(
    1, Math.ceil(duration * rate), rate
  );

  const samples = output.getChannelData(0);
  const rng = createRandom(seed);

  let phase = 0;
  let low = 0;
  let maximum = 0;

  const formants = [
    [473, 119, 0.89],
    [927, 173, 0.57],
    [1643, 251, 0.31],
    [2817, 471, 0.17]
  ].map(([frequency, width, gain]) => {
    const r = Math.exp(-Math.PI * width / rate);

    return {
      frequency,
      radius: r,
      b: -r * r,
      gain: gain * (1 - r),
      y1: 0,
      y2: 0
    };
  });

  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const u = t / duration;

    const attack = smooth(0, 0.019, t);

    const pressure =
      attack *
      Math.exp(-t * 5.71) *
      (1 - smooth(0.61, 1, u));

    const pitch = (
      93 +
      79 * Math.exp(-Math.pow((t - 0.057) / 0.069, 2)) +
      17 * Math.sin(t * 29.3)
    ) / Math.sqrt(size);

    phase += TAU * pitch / rate *
      (1 + rng.signed() * 0.037);

    const throat = Math.tanh(
      (
        Math.sin(phase) +
        Math.sin(phase * 2.013) * 0.69 +
        Math.sin(phase * 0.507) * 0.43
      ) * 2.91
    );

    const air = rng.signed();

    low += (air - low) * 0.17;

    const input = throat * 0.81 +
      low * 0.73 +
      air * Math.exp(-t * 27) * 0.47;

    let value = 0;

    for (const formant of formants) {
      const center = formant.frequency *
        (1.19 - smooth(0.019, 0.21, t) * 0.43) /
        Math.sqrt(size);

      const a = 2 * formant.radius *
        Math.cos(TAU * center / rate);

      const y = input * formant.gain +
        a * formant.y1 + formant.b * formant.y2;

      formant.y2 = formant.y1;
      formant.y1 = y;

      value += y;
    }

    value = Math.tanh(value * 1.71) * pressure;

    samples[i] = value;

    maximum = Math.max(maximum, Math.abs(value));
  }

  const scale = 0.91 / Math.max(0.01, maximum);

  for (let i = 0; i < samples.length; i++) {
    samples[i] *= scale;
  }

  return output;
}

export function createSynth(options = {}) {
  const Context = globalThis.AudioContext ??
    globalThis.webkitAudioContext;

  const seed = options.seed ?? DEFAULT_SEED;
  const rng = createRandom(seed);

  let context = options.context ?? null;

  let initialized = false;
  let disposed = false;
  let paused = false;
  let unlocked = false;

  let master;
  let compressor;
  let limiter;
  let music;
  let effects;
  let drums;
  let bassBus;
  let strings;
  let engineBus;
  let wet;
  let convolver;
  let send;
  let engineNoise;
  let engineFilter;
  let engineMotor;
  let engineMotorGain;
  let cableMotor;
  let cableGain;
  let noise;
  let banjo;

  let previousSpeed = -1;
  let previousTension = -1;

  const owned = [];
  const active = new Set();
  const continuous = [];
  const barkBuffers = new Map();

  const mix = {
    master: options.volume ?? 0.83,
    music: 0.79,
    effects: 0.81,
    drums: 0.87,
    bass: 0.81,
    strings: 1,
    engine: 1,
    reverb: 0.19
  };

  function own(node) {
    if (node) owned.push(node);
    return node;
  }

  function initialize() {
    if (disposed) return false;
    if (initialized) return true;

    if (!context) {
      if (!Context) return false;

      try {
        context = new Context({
          latencyHint: 'interactive'
        });
      } catch {
        try {
          context = new Context();
        } catch {
          return false;
        }
      }
    }

    if (context.state === 'closed') return false;

    master = own(gainNode(
      context, mix.master, context.destination
    ));

    limiter = own(context.createDynamicsCompressor());

    limiter.threshold.value = -3;
    limiter.knee.value = 2;
    limiter.ratio.value = 17;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.117;
    limiter.connect(master);

    compressor = own(context.createDynamicsCompressor());

    compressor.threshold.value = -15;
    compressor.knee.value = 13;
    compressor.ratio.value = 3.17;
    compressor.attack.value = 0.009;
    compressor.release.value = 0.19;
    compressor.connect(limiter);

    music = own(gainNode(context, mix.music, compressor));
    effects = own(gainNode(context, mix.effects, compressor));
    drums = own(gainNode(context, mix.drums, music));
    bassBus = own(gainNode(context, mix.bass, music));
    strings = own(gainNode(context, mix.strings, music));

    engineBus = own(gainNode(context, 0, compressor));

    wet = own(gainNode(context, mix.reverb, compressor));

    convolver = own(context.createConvolver());

    convolver.buffer = createImpulse(
      context, 1.37, 3.91, hash32(seed ^ 0x173)
    );

    convolver.connect(wet);

    send = own(gainNode(context, 0.31, convolver));

    strings.connect(send);

    const effectsSend = own(
      gainNode(context, 0.137, convolver)
    );

    effects.connect(effectsSend);

    noise = createNoiseBuffer(
      context, 3.71, hash32(seed ^ 0x8abc13)
    );

    banjo = makeBanjoVoice(context, strings, {
      seed,
      cacheSize: options.banjoCache ?? 128
    });

    engineFilter = own(filterNode(
      context, 'bandpass', 173, 0.47, engineBus
    ));

    engineNoise = own(context.createBufferSource());
    engineNoise.buffer = noise;
    engineNoise.loop = true;
    engineNoise.connect(engineFilter);
    engineNoise.start();

    continuous.push(engineNoise);

    engineMotorGain = own(
      gainNode(context, 0, compressor)
    );

    engineMotor = own(context.createOscillator());
    engineMotor.type = 'triangle';
    engineMotor.frequency.value = 49;
    engineMotor.connect(engineMotorGain);
    engineMotor.start();

    continuous.push(engineMotor);

    cableGain = own(gainNode(context, 0, effects));

    cableMotor = own(context.createOscillator());
    cableMotor.type = 'sine';
    cableMotor.frequency.value = 117;
    cableMotor.connect(cableGain);
    cableMotor.start();

    continuous.push(cableMotor);

    initialized = true;
    unlocked = context.state === 'running';

    return true;
  }

  function canPlay() {
    return initialized && !disposed && !paused &&
      context?.state === 'running';
  }

  async function unlock() {
    if (!initialize()) return false;

    if (paused) return false;

    try {
      if (context.state !== 'running') {
        await context.resume();
      }

      unlocked = context.state === 'running';

      if (unlocked) {
        const source = context.createBufferSource();

        source.buffer = context.createBuffer(
          1, 1, context.sampleRate
        );

        source.connect(master);
        source.onended = () => source.disconnect();
        source.start();
      }
    } catch {
      unlocked = false;
    }

    return unlocked;
  }

  function startAt(time) {
    return Math.max(
      context.currentTime,
      Number.isFinite(time) ? time : context.currentTime
    );
  }

  function track(source, nodes, end) {
    let handle;

    handle = makeHandle(
      source,
      nodes,
      end,
      () => active.delete(handle)
    );

    active.add(handle);

    return handle;
  }

  function oscillator(
    type,
    start,
    duration,
    frequency,
    endFrequency,
    amplitude,
    destination,
    settings = {}
  ) {
    if (!canPlay()) return null;

    const t = startAt(start);

    const source = context.createOscillator();
    source.type = type;

    source.frequency.setValueAtTime(
      Math.max(1, frequency), t
    );

    if (endFrequency != null) {
      source.frequency.exponentialRampToValueAtTime(
        Math.max(1, endFrequency),
        t + Math.max(0.003, settings.sweep ?? duration)
      );
    }

    if (settings.detune) {
      source.detune.value = settings.detune;
    }

    const pan = stereoNode(
      context, settings.pan ?? 0, destination
    );

    const gain = gainNode(context, 0, pan);

    const end = envelope(
      gain.gain, t, amplitude,
      settings.attack ?? 0.002,
      duration
    );

    let filter = null;
    let shape = null;
    let target = gain;

    if (settings.filter) {
      filter = filterNode(
        context,
        settings.filterType ?? 'lowpass',
        settings.filter,
        settings.q ?? 0.71,
        target
      );

      if (settings.endFilter) {
        filter.frequency.setValueAtTime(
          settings.filter, t
        );

        filter.frequency.exponentialRampToValueAtTime(
          settings.endFilter, t + duration
        );
      }

      target = filter;
    }

    if (settings.distortion) {
      shape = context.createWaveShaper();

      shape.curve = makeDistortionCurve(
        settings.distortion
      );

      shape.oversample = '2x';
      shape.connect(target);

      target = shape;
    }

    source.connect(target);

    const handle = track(
      source,
      [source, shape, filter, gain, pan],
      end
    );

    source.start(t);
    source.stop(end);

    return handle;
  }

  function noiseBurst(
    start,
    duration,
    amplitude,
    destination,
    settings = {}
  ) {
    if (!canPlay()) return null;

    const t = startAt(start);

    const source = context.createBufferSource();
    source.buffer = noise;

    const pan = stereoNode(
      context, settings.pan ?? 0, destination
    );

    const gain = gainNode(context, 0, pan);

    const cutoff = Math.min(
      context.sampleRate * 0.45,
      settings.frequency ?? 3100
    );

    const filter = filterNode(
      context,
      settings.type ?? 'bandpass',
      cutoff,
      settings.q ?? 0.71,
      gain
    );

    if (settings.endFrequency) {
      filter.frequency.setValueAtTime(cutoff, t);

      filter.frequency.exponentialRampToValueAtTime(
        Math.max(17, settings.endFrequency),
        t + duration
      );
    }

    source.playbackRate.value = settings.rate ?? 1;
    source.loop = true;

    source.connect(filter);

    const end = envelope(
      gain.gain,
      t,
      amplitude,
      settings.attack ?? 0.001,
      duration
    );

    const handle = track(
      source, [source, filter, gain, pan], end
    );

    source.start(t, rng() * noise.duration);
    source.stop(end);

    return handle;
  }

  function pluck(note, time, velocity = 1, settings = {}) {
    if (!canPlay()) return null;

    return banjo.pluck(
      note, startAt(time), velocity, settings
    );
  }

  function bass(
    note,
    time,
    duration = 0.23,
    velocity = 1
  ) {
    if (!canPlay()) return null;

    const t = startAt(time);
    const hz = midiToHz(note);
    const length = Math.max(0.057, duration);

    const primary = oscillator(
      'sawtooth',
      t,
      length + 0.073,
      hz * 1.013,
      hz,
      0.31 * velocity,
      bassBus,
      {
        sweep: 0.031,
        attack: 0.007,
        filter: 937,
        endFilter: 137,
        q: 1.31,
        distortion: 1.39
      }
    );

    oscillator(
      'sine',
      t,
      length + 0.11,
      hz,
      hz,
      0.39 * velocity,
      bassBus,
      { attack: 0.009 }
    );

    return primary;
  }

  function drum(type, time, velocity = 1) {
    if (!canPlay()) return null;

    const t = startAt(time);
    const v = clamp(velocity, 0, 1.71);

    switch (type) {
      case 'kick': {
        noiseBurst(t, 0.039, 0.19 * v, drums, {
          frequency: 3100, q: 0.63
        });

        oscillator(
          'triangle', t, 0.093,
          291, 69, 0.23 * v, drums,
          { sweep: 0.047 }
        );

        return oscillator(
          'sine', t, 0.39,
          143, 43, 0.93 * v, drums,
          { sweep: 0.091, attack: 0.0017 }
        );
      }

      case 'snare':
      case 'rim': {
        const rim = type === 'rim';

        oscillator(
          'triangle', t, rim ? 0.079 : 0.17,
          rim ? 437 : 237,
          rim ? 317 : 153,
          (rim ? 0.19 : 0.37) * v,
          drums,
          { sweep: 0.057 }
        );

        if (!rim) {
          noiseBurst(t + 0.007, 0.19, 0.31 * v, drums, {
            frequency: 5370,
            endFrequency: 1370,
            q: 0.49
          });
        }

        return noiseBurst(
          t,
          rim ? 0.059 : 0.23,
          (rim ? 0.23 : 0.53) * v,
          drums,
          {
            frequency: rim ? 2370 : 1970,
            q: rim ? 2.31 : 0.63,
            pan: 0.071
          }
        );
      }

      case 'hat':
      case 'closed':
      case 'open':
      case 'ride': {
        const open = type === 'open' || type === 'ride';

        const duration = type === 'ride'
          ? 0.43 : open ? 0.23 : 0.063;

        if (open) {
          oscillator(
            'square',
            t,
            duration * 0.63,
            5719,
            5107,
            0.019 * v,
            drums,
            {
              pan: 0.29,
              filter: 7100
            }
          );
        }

        return noiseBurst(
          t, duration,
          (open ? 0.183 : 0.137) * v,
          drums,
          {
            type: 'highpass',
            frequency: open ? 5730 : 7190,
            q: 0.47,
            pan: open ? 0.31 : -0.19
          }
        );
      }

      case 'tom':
        return oscillator(
          'sine', t, 0.29,
          179, 81,
          0.53 * v,
          drums,
          {
            sweep: 0.21,
            pan: rng.signed() * 0.31
          }
        );

      case 'crash':
        noiseBurst(t, 0.79, 0.21 * v, drums, {
          frequency: 4790,
          endFrequency: 1730,
          q: 0.37,
          pan: -0.37
        });

        return noiseBurst(
          t, 1.31, 0.27 * v, drums,
          {
            type: 'highpass',
            frequency: 5710,
            pan: 0.37
          }
        );

      case 'clap':
        for (let i = 0; i < 3; i++) {
          noiseBurst(
            t + i * 0.009,
            0.057,
            0.21 * v,
            drums,
            {
              frequency: 1490 + i * 370,
              q: 0.71,
              pan: (i - 1) * 0.17
            }
          );
        }

        return noiseBurst(
          t + 0.027, 0.17,
          0.17 * v, drums,
          { frequency: 2370 }
        );

      default:
        return null;
    }
  }

  function tone(type, time, settings = {}) {
    if (!canPlay()) return null;

    const t = startAt(time);
    const v = settings.velocity ?? settings.gain ?? 1;
    const pan = clamp(settings.pan ?? 0, -1, 1);

    const hz = settings.frequency ??
      midiToHz(settings.note ?? 67);

    switch (type) {
      case 'shot':
        return oscillator(
          'sine', t, 0.137,
          hz * 2.013, hz,
          0.113 * v,
          effects,
          { sweep: 0.047, pan }
        );

      case 'enemy':
        return oscillator(
          'triangle', t, 0.17,
          437, 91,
          0.13 * v,
          effects,
          {
            pan,
            filter: 1390,
            sweep: 0.137
          }
        );

      case 'impact':
        noiseBurst(t, 0.079, 0.13 * v, effects, {
          frequency: 2370,
          endFrequency: 731,
          pan
        });

        return oscillator(
          'sine', t, 0.109,
          731, 219,
          0.091 * v, effects, { pan }
        );

      case 'shield':
        for (const ratio of [1, 1.503, 2.039]) {
          oscillator(
            'sine', t,
            0.19 + ratio * 0.039,
            hz * ratio * 1.17,
            hz * ratio,
            0.109 * v / ratio,
            effects,
            { sweep: 0.037, pan }
          );
        }

        return null;

      case 'pickup':
      case 'repair':
      case 'ready': {
        const intervals = type === 'repair'
          ? [0, 7, 12]
          : type === 'ready'
            ? [0, 4, 7, 12, 16]
            : [0, 4, 7];

        for (let i = 0; i < intervals.length; i++) {
          oscillator(
            'sine',
            t + i * 0.041,
            0.31,
            hz * Math.pow(2, intervals[i] / 12),
            null,
            0.137 * v,
            effects,
            {
              attack: 0.003,
              pan: pan + (i - 1) * 0.057
            }
          );
        }

        return null;
      }

      case 'hook':
        noiseBurst(t, 0.29, 0.49 * v, effects, {
          frequency: 937,
          endFrequency: 137,
          q: 1.13,
          pan
        });

        for (const f of [91, 173, 397, 793]) {
          oscillator(
            'triangle', t,
            0.37,
            f * 1.07, f,
            0.17 * v,
            effects,
            { sweep: 0.037, pan }
          );
        }

        return null;

      case 'launch':
      case 'crossing':
      case 'rush': {
        const duration = settings.duration ??
          (type === 'launch' ? 1.31 : 0.69);

        noiseBurst(t, duration, 0.73 * v, effects, {
          type: 'lowpass',
          frequency: 371,
          endFrequency: 7190,
          attack: duration * 0.23,
          pan: -0.17
        });

        return oscillator(
          'sawtooth', t, duration,
          43, 237,
          0.19 * v,
          effects,
          {
            attack: 0.13,
            filter: 431,
            endFilter: 1730,
            pan: 0.17
          }
        );
      }

      case 'graze':
        return noiseBurst(t, 0.17, 0.19 * v, effects, {
          frequency: 5370,
          endFrequency: 719,
          q: 1.73,
          pan
        });

      case 'charge':
        return oscillator(
          'sine', t,
          settings.duration ?? 0.63,
          91, 731,
          0.23 * v,
          effects,
          {
            attack: 0.13,
            pan
          }
        );

      case 'special':
        for (const interval of [0, 7, 12, 19, 24]) {
          oscillator(
            'sine',
            t + interval * 0.003,
            1.37,
            hz * Math.pow(2, interval / 12),
            null,
            0.171 * v,
            effects,
            {
              attack: 0.019,
              pan: rng.signed() * 0.47
            }
          );
        }

        noiseBurst(t, 0.83, 0.57 * v, effects, {
          frequency: 173,
          endFrequency: 5370,
          attack: 0.091
        });

        return oscillator(
          'sine', t, 1.19,
          97, 29,
          0.71 * v,
          effects,
          { sweep: 0.39 }
        );

      case 'boss':
        for (const f of [36.71, 55, 73.42]) {
          oscillator(
            'sawtooth', t,
            settings.duration ?? 1.91,
            f * 1.029, f,
            0.23 * v,
            effects,
            {
              filter: 531,
              endFilter: 137,
              attack: 0.17,
              pan: rng.signed() * 0.31
            }
          );
        }

        return null;

      case 'pad':
      case 'bell':
      case 'harmonic': {
        const duration = settings.duration ?? 0.79;

        return oscillator(
          type === 'pad' ? 'triangle' : 'sine',
          t, duration, hz, null,
          0.19 * v,
          type === 'bell' ? effects : music,
          {
            attack: type === 'pad' ? 0.13 : 0.0037,
            filter: settings.filter ?? 3190,
            pan
          }
        );
      }

      default:
        return oscillator(
          settings.wave ?? 'sine',
          t,
          settings.duration ?? 0.23,
          hz,
          settings.endFrequency ?? null,
          0.19 * v,
          effects,
          {
            attack: settings.attack ?? 0.003,
            pan
          }
        );
    }
  }

  function bark(time, size = 1) {
    if (!canPlay()) return null;

    const t = startAt(time);

    const variant = clamp(
      Math.round(size * 4), 3, 7
    );

    if (!barkBuffers.has(variant)) {
      barkBuffers.set(
        variant,
        synthesizeBark(
          context,
          hash32(seed ^ variant ^ 0xc1e),
          variant / 4
        )
      );
    }

    const source = context.createBufferSource();

    source.buffer = barkBuffers.get(variant);

    const pan = stereoNode(context, 0.17, effects);
    const gain = gainNode(context, 0.79, pan);

    source.connect(gain);

    const end = t + source.buffer.duration;

    const handle = track(
      source, [source, gain, pan], end
    );

    source.start(t);
    source.stop(end + 0.003);

    noiseBurst(t + 0.017, 0.137, 0.097, effects, {
      frequency: 719,
      q: 1.37,
      pan: 0.17
    });

    return handle;
  }

  function explosion(time, size = 1, pan = 0) {
    if (!canPlay()) return null;

    const t = startAt(time);
    const power = clamp(size, 0.23, 4.71);
    const scale = Math.sqrt(power);
    const stereo = clamp(pan, -1, 1);

    const duration = clamp(
      0.37 + scale * 0.39, 0.39, 1.91
    );

    noiseBurst(t, 0.109, 0.53 * scale, effects, {
      frequency: 4370,
      endFrequency: 719,
      q: 0.37,
      pan: stereo
    });

    noiseBurst(t + 0.009, duration, 0.91 * scale, effects, {
      frequency: 1370,
      endFrequency: 91,
      type: 'lowpass',
      q: 0.79,
      rate: 0.91 / Math.max(0.73, scale),
      pan: stereo
    });

    noiseBurst(
      t + 0.031,
      duration * 1.31,
      0.47 * scale,
      effects,
      {
        frequency: 391,
        endFrequency: 73,
        type: 'bandpass',
        q: 0.93,
        pan: stereo * 0.71
      }
    );

    oscillator(
      'triangle',
      t, duration * 0.71,
      129 / Math.max(0.81, scale),
      31,
      0.43 * scale,
      effects,
      {
        sweep: 0.21,
        filter: 371,
        pan: stereo
      }
    );

    if (power > 1.29) {
      const count = power > 2.1 ? 7 : 3;

      for (let i = 0; i < count; i++) {
        const delay = 0.071 + i * 0.079 +
          rng() * 0.037;

        noiseBurst(
          t + delay,
          rng.range(0.073, 0.31),
          rng.range(0.071, 0.19) * scale,
          effects,
          {
            frequency: rng.range(731, 4710),
            q: 1.17,
            pan: clamp(
              stereo + rng.signed() * 0.43,
              -1, 1
            )
          }
        );
      }
    }

    return oscillator(
      'sine',
      t + 0.013,
      duration * 1.17,
      83,
      27,
      0.61 * scale,
      effects,
      {
        sweep: duration * 0.43,
        attack: 0.007,
        pan: stereo * 0.31
      }
    );
  }

  function setEngine(speed = 0, tension = 0) {
    if (!initialized || disposed || !context) return;

    const flight = clamp(
      speed > 3 ? speed / 82 : speed,
      0, 2
    );

    const pull = saturate(tension);

    if (
      Math.abs(previousSpeed - flight) < 0.003 &&
      Math.abs(previousTension - pull) < 0.003
    ) return;

    previousSpeed = flight;
    previousTension = pull;

    const t = context.currentTime;

    engineBus.gain.setTargetAtTime(
      mix.engine * flight * 0.137,
      t, 0.073
    );

    engineFilter.frequency.setTargetAtTime(
      173 + flight * flight * 319,
      t, 0.13
    );

    engineNoise.playbackRate.setTargetAtTime(
      0.69 + flight * 0.37,
      t, 0.13
    );

    engineMotor.frequency.setTargetAtTime(
      37 + flight * 39,
      t, 0.091
    );

    engineMotorGain.gain.setTargetAtTime(
      mix.engine * 0.039 * flight,
      t, 0.097
    );

    cableMotor.frequency.setTargetAtTime(
      113 + pull * pull * 731,
      t, 0.057
    );

    cableGain.gain.setTargetAtTime(
      pull * 0.079 * mix.engine,
      t, 0.057
    );
  }

  function setMix(values = {}) {
    if (typeof values === 'number') {
      values = { master: values };
    }

    for (const key of Object.keys(mix)) {
      if (Number.isFinite(values[key])) {
        mix[key] = clamp(values[key], 0, 2);
      }
    }

    if (!initialized || disposed) return mix;

    const nodes = {
      master, music, effects, drums,
      bass: bassBus, strings, reverb: wet
    };

    const t = context.currentTime;

    for (const [key, node] of Object.entries(nodes)) {
      node.gain.setTargetAtTime(mix[key], t, 0.037);
    }

    const speed = Math.max(0, previousSpeed);
    const tension = Math.max(0, previousTension);

    previousSpeed = previousTension = -1;

    setEngine(speed, tension);

    return mix;
  }

  function stopAll() {
    if (!initialized || disposed) return;

    banjo.stopAll();

    for (const handle of active) handle.stop();

    active.clear();

    previousSpeed = previousTension = -1;
    setEngine(0, 0);
  }

  function pause() {
    paused = true;

    if (!initialized || disposed) return;

    if (context.state === 'running') {
      context.suspend().catch(() => {});
    }
  }

  function resume() {
    paused = false;

    if (!initialized || disposed) return;

    if (unlocked && context.state === 'suspended') {
      context.resume().catch(() => {});
    }
  }

  function dispose() {
    if (disposed) return;

    if (initialized) {
      stopAll();
      banjo.dispose();

      for (const source of continuous) {
        try {
          source.stop();
        } catch {
          // Continuous sources may already have stopped.
        }
      }

      disconnectNodes(owned);
      owned.length = 0;
      continuous.length = 0;

      barkBuffers.clear();

      if (!options.context && context.state !== 'closed') {
        context.close().catch(() => {});
      }
    }

    disposed = true;
    initialized = false;
    unlocked = false;
  }

  if (options.eager !== false) initialize();

  return {
    unlock,
    pluck,
    bass,
    drum,
    tone,
    bark,
    explosion,
    setEngine,
    setMix,
    stopAll,
    pause,
    resume,
    dispose,

    get context() { return context; },
    get initialized() { return initialized; },
    get available() {
      return !disposed && context?.state === 'running';
    },
    get unlocked() { return unlocked; },
    get paused() { return paused; },
    get mix() { return mix; },

    getMetrics() {
      return {
        initialized,
        unlocked,
        paused,
        state: context?.state ?? 'unavailable',
        sampleRate: context?.sampleRate ?? 0,
        voices: active.size + (banjo?.activeVoices ?? 0),
        cachedStrings: banjo?.cacheSize ?? 0
      };
    }
  };
}