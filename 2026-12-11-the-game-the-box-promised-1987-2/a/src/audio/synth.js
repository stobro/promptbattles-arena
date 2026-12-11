import {
  TAU,
  clamp,
  saturate,
  lerp,
  hash32,
  createRng
} from '../core/math.js';

import {
  GAME,
  AUDIO
} from '../data/tuning.js';

import {
  INSTRUMENTS
} from '../data/score.js';

const MIN_GAIN = 0.00001;
const MIN_TIME = 0.001;

const DEFAULT_MASTER = AUDIO.masterVolume ??
  AUDIO.masterGain ??
  0.71;

const DEFAULT_MUSIC = AUDIO.musicVolume ??
  AUDIO.musicGain ??
  0.73;

const DEFAULT_EFFECTS = AUDIO.effectsVolume ??
  AUDIO.sfxVolume ??
  AUDIO.effectsGain ??
  0.81;

const MAX_VOICES = AUDIO.maxVoices ??
  AUDIO.voiceLimit ??
  112;

const PULSE_HARMONICS = 96;

const WAVEFORMS = new Set([
  'sine',
  'triangle',
  'square',
  'sawtooth'
]);

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function positive(value, fallback = 1) {
  return Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function safeDisconnect(node) {
  if (!node) return;

  try {
    node.disconnect();
  } catch {
    return;
  }
}

function safeStop(node, time) {
  if (!node?.stop) return;

  try {
    node.stop(time);
  } catch {
    return;
  }
}

function holdParameter(parameter, time) {
  if (!parameter) return;

  if (typeof parameter.cancelAndHoldAtTime === 'function') {
    try {
      parameter.cancelAndHoldAtTime(time);
      return;
    } catch {
      parameter.cancelScheduledValues(time);
    }
  } else {
    parameter.cancelScheduledValues(time);
  }

  parameter.setValueAtTime(
    Math.max(MIN_GAIN, finite(parameter.value, MIN_GAIN)),
    time
  );
}

function setSmooth(parameter, value, now, duration = 0.019) {
  if (!parameter) return;

  const time = Math.max(0, finite(now));

  const target = finite(value);

  holdParameter(parameter, time);

  parameter.linearRampToValueAtTime(
    target,
    time + Math.max(MIN_TIME, duration)
  );
}

function instrumentOf(instrument) {
  if (instrument && typeof instrument === 'object') {
    return instrument;
  }

  if (typeof instrument === 'string') {
    return INSTRUMENTS[instrument] ?? {
      id: instrument,
      type: instrument,
      waveform: instrument
    };
  }

  return INSTRUMENTS.lead ?? {
    type: 'pulse',
    waveform: 'pulse'
  };
}

function frequencyOf(value, fallback = 440) {
  if (typeof value === 'number') {
    return clamp(
      positive(value, fallback),
      8,
      23000
    );
  }

  return clamp(
    positive(
      value?.frequency ??
      value?.hz,
      fallback
    ),
    8,
    23000
  );
}

function filterFrequency(context, value) {
  return clamp(
    finite(value, 6700),
    13,
    context.sampleRate * 0.47
  );
}

function normalizeWaveform(value) {
  const type = String(value ?? 'sine').toLowerCase();

  if (type === 'saw' || type === 'sawtooth') {
    return 'sawtooth';
  }

  if (
    type === 'pulse' ||
    type === 'pwm' ||
    type === 'chip'
  ) return 'pulse';

  if (
    type === 'guitar' ||
    type === 'power' ||
    type === 'rock' ||
    type === 'pluck'
  ) return 'sawtooth';

  if (type === 'bass') return 'triangle';

  return WAVEFORMS.has(type)
    ? type
    : 'sine';
}

export function createPulseWave(
  context,
  duty = 0.25,
  harmonics = PULSE_HARMONICS
) {
  if (!context?.createPeriodicWave) {
    throw new TypeError('A Web Audio context is required');
  }

  const width = clamp(
    finite(duty, 0.25),
    0.03125,
    0.96875
  );

  const count = clamp(
    Math.floor(finite(harmonics, PULSE_HARMONICS)),
    4,
    512
  );

  const real = new Float32Array(count + 1);
  const imaginary = new Float32Array(count + 1);

  real[0] = 0;
  imaginary[0] = 0;

  for (let n = 1; n <= count; n++) {
    const angle = TAU * n * width;

    const scale = 1 / (Math.PI * n);

    const rolloff = 1 -
      Math.pow(n / (count + 1), 6) * 0.37;

    real[n] = Math.sin(angle) *
      scale * rolloff;

    imaginary[n] = (
      1 - Math.cos(angle)
    ) * scale * rolloff;
  }

  return context.createPeriodicWave(
    real,
    imaginary,
    { disableNormalization: false }
  );
}

export function createNoiseBuffer(
  context,
  duration = 2,
  seed = GAME.seed,
  channels = 1
) {
  if (!context?.createBuffer) {
    throw new TypeError('A Web Audio context is required');
  }

  if (typeof duration === 'object') {
    const options = duration;

    duration = options.duration ??
      options.seconds ??
      2;

    seed = options.seed ?? seed;
    channels = options.channels ?? channels;
  }

  const samples = Math.max(
    1,
    Math.ceil(
      context.sampleRate *
      clamp(finite(duration, 2), 0.01, 17)
    )
  );

  const buffer = context.createBuffer(
    clamp(Math.floor(channels), 1, 2),
    samples,
    context.sampleRate
  );

  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const rng = createRng(
      hash32(
        seed ^
        Math.imul(channel + 1, 0x71917)
      )
    );

    const output = buffer.getChannelData(channel);

    let mean = 0;

    for (let i = 0; i < output.length; i++) {
      const value = rng.range(-1, 1);

      output[i] = value;
      mean += value;
    }

    mean /= output.length;

    for (let i = 0; i < output.length; i++) {
      output[i] = clamp(
        output[i] - mean,
        -1,
        1
      );
    }
  }

  return buffer;
}

export function createSaturationCurve(
  amount = 1.7,
  length = 1024
) {
  const count = Math.max(
    17,
    Math.floor(length)
  );

  const curve = new Float32Array(count);

  const drive = clamp(
    finite(amount, 1.7),
    0.01,
    17
  );

  const normalization = Math.tanh(drive);

  for (let i = 0; i < count; i++) {
    const x = 2 * i / (count - 1) - 1;

    curve[i] = Math.tanh(
      x * drive
    ) / normalization;
  }

  return curve;
}

export function scheduleEnvelope(
  parameter,
  start,
  duration,
  options = {}
) {
  const attack = Math.max(
    MIN_TIME,
    finite(options.attack, 0.005)
  );

  const decay = Math.max(
    MIN_TIME,
    finite(options.decay, 0.047)
  );

  const sustain = clamp(
    finite(options.sustain, 0.67),
    0,
    1.7
  );

  const release = Math.max(
    MIN_TIME,
    finite(options.release, 0.071)
  );

  const peak = Math.max(
    MIN_GAIN,
    finite(options.peak ?? options.gain, 0.1)
  );

  const gate = Math.max(
    MIN_TIME * 2,
    finite(duration, 0.1)
  );

  const attackEnd = start +
    Math.min(attack, gate * 0.43);

  const decayEnd = Math.min(
    start + gate,
    attackEnd + decay
  );

  const end = start + gate;
  const releaseEnd = end + release;

  const sustainLevel = Math.max(
    MIN_GAIN,
    peak * sustain
  );

  parameter.cancelScheduledValues(start);

  parameter.setValueAtTime(MIN_GAIN, start);

  parameter.linearRampToValueAtTime(
    peak,
    attackEnd
  );

  if (decayEnd > attackEnd) {
    parameter.exponentialRampToValueAtTime(
      sustainLevel,
      decayEnd
    );
  }

  parameter.setValueAtTime(
    sustainLevel,
    end
  );

  parameter.exponentialRampToValueAtTime(
    MIN_GAIN,
    releaseEnd
  );

  return {
    start,
    attackEnd,
    decayEnd,
    end,
    releaseEnd,

    peak,
    sustainLevel,
    duration: gate
  };
}

export function midiFrequency(note) {
  return 440 * Math.pow(
    2,
    (finite(note, 69) - 69) / 12
  );
}

export class Synth {
  constructor(options = {}) {
    this.options = {
      ...options
    };

    this.context = options.context ?? null;

    this._ownsContext = !options.context;

    this._initialized = false;
    this._destroyed = false;

    this._resumePromise = null;

    this._available = false;

    this.muted = Boolean(options.muted);

    this.volume = clamp(
      finite(
        options.masterVolume ??
        options.volume,
        DEFAULT_MASTER
      ),
      0,
      1.5
    );

    this.maxVoices = Math.max(
      16,
      Math.floor(
        options.maxVoices ?? MAX_VOICES
      )
    );

    this.seed = (
      options.seed ?? GAME.seed
    ) >>> 0;

    this.master = null;
    this.output = null;
    this.compressor = null;

    this.musicBus = null;
    this.effectsBus = null;

    this.channels = new Map();

    this.voices = new Set();

    this._waves = new Map();
    this._curves = new Map();

    this._noiseBuffer = null;

    this._delayNodes = [];

    this._voiceSerial = 0;
    this._noiseSerial = 0;

    this._stateListener = null;

    this.stats = {
      voicesCreated: 0,
      voicesFinished: 0,
      voicesStolen: 0,

      notes: 0,
      percussion: 0,
      noises: 0,
      sweeps: 0,

      peakVoices: 0,
      rejectedVoices: 0,

      unlockAttempts: 0
    };
  }

  get time() {
    return this.context?.currentTime ?? 0;
  }

  get available() {
    return Boolean(
      this._initialized &&
      !this._destroyed &&
      this.context &&
      this.context.state !== 'closed'
    );
  }

  get running() {
    return this.available &&
      this.context.state === 'running';
  }

  get unlocked() {
    return this.running;
  }

  get activeVoices() {
    return this.voices.size;
  }

  get sampleRate() {
    return this.context?.sampleRate ?? 44100;
  }

  initialize() {
    if (this._destroyed) return false;
    if (this._initialized) return true;

    if (!this.context) {
      const AudioContextClass =
        globalThis.AudioContext ??
        globalThis.webkitAudioContext;

      if (!AudioContextClass) return false;

      try {
        this.context = new AudioContextClass({
          latencyHint: this.options.latencyHint ??
            'interactive'
        });
      } catch {
        try {
          this.context = new AudioContextClass();
        } catch {
          this.context = null;
          return false;
        }
      }
    }

    const context = this.context;

    if (context.state === 'closed') return false;

    this.master = context.createGain();

    this.master.gain.value = this.muted
      ? 0
      : this.volume;

    this.output = context.createGain();

    this.output.gain.value = clamp(
      this.options.outputGain ?? 0.89,
      0,
      1.5
    );

    this.compressor = context.createDynamicsCompressor();

    this.compressor.threshold.value = -15;
    this.compressor.knee.value = 17;
    this.compressor.ratio.value = 3.7;
    this.compressor.attack.value = 0.007;
    this.compressor.release.value = 0.157;

    this.musicBus = context.createGain();
    this.effectsBus = context.createGain();

    this.musicBus.gain.value = clamp(
      this.options.musicVolume ?? DEFAULT_MUSIC,
      0,
      1.5
    );

    this.effectsBus.gain.value = clamp(
      this.options.effectsVolume ?? DEFAULT_EFFECTS,
      0,
      1.5
    );

    this.musicBus.connect(this.master);
    this.effectsBus.connect(this.master);

    this.master.connect(this.compressor);
    this.compressor.connect(this.output);

    this.output.connect(context.destination);

    this._initialized = true;
    this._available = true;

    this._noiseBuffer = createNoiseBuffer(
      context,
      2.137,
      hash32(this.seed ^ 0xb177),
      1
    );

    this._createDelay();

    this.createChannel('music', {
      bus: 'music',
      gain: 1,
      send: 0.071
    });

    this.createChannel('lead', {
      bus: 'music',
      gain: 0.91,
      send: 0.139
    });

    this.createChannel('harmony', {
      bus: 'music',
      gain: 0.71,
      pan: 0.23,
      send: 0.117
    });

    this.createChannel('bass', {
      bus: 'music',
      gain: 1.03,
      send: 0
    });

    this.createChannel('chords', {
      bus: 'music',
      gain: 0.81,
      pan: -0.13,
      send: 0.039
    });

    this.createChannel('arp', {
      bus: 'music',
      gain: 0.79,
      pan: 0.29,
      send: 0.091
    });

    this.createChannel('drums', {
      bus: 'music',
      gain: 0.93,
      send: 0.019
    });

    this.createChannel('effects', {
      bus: 'effects',
      gain: 1,
      send: 0
    });

    this.createChannel('sfx', {
      bus: 'effects',
      gain: 1,
      send: 0
    });

    this.createChannel('ambience', {
      bus: 'effects',
      gain: 0.67,
      send: 0
    });

    this._stateListener = () => {
      this._available = context.state !== 'closed';
    };

    context.addEventListener?.(
      'statechange',
      this._stateListener
    );

    return true;
  }

  _createDelay() {
    const context = this.context;

    this.delayInput = context.createGain();

    this.delayInput.gain.value = 1;

    const feedback = context.createGain();

    feedback.gain.value = 0.183;

    const delayLeft = context.createDelay(1);
    const delayRight = context.createDelay(1);

    delayLeft.delayTime.value = 0.133929;
    delayRight.delayTime.value = 0.200893;

    const tone = context.createBiquadFilter();

    tone.type = 'lowpass';
    tone.frequency.value = 3971;
    tone.Q.value = 0.51;

    const returnLeft = context.createGain();
    const returnRight = context.createGain();

    returnLeft.gain.value = 0.39;
    returnRight.gain.value = 0.31;

    this.delayInput.connect(delayLeft);
    this.delayInput.connect(delayRight);

    delayLeft.connect(tone);
    tone.connect(feedback);
    feedback.connect(delayRight);

    delayRight.connect(feedback);

    delayLeft.connect(returnLeft);
    delayRight.connect(returnRight);

    const nodes = [
      this.delayInput,
      feedback,
      delayLeft,
      delayRight,
      tone,
      returnLeft,
      returnRight
    ];

    if (context.createStereoPanner) {
      const leftPan = context.createStereoPanner();
      const rightPan = context.createStereoPanner();

      leftPan.pan.value = -0.67;
      rightPan.pan.value = 0.67;

      returnLeft.connect(leftPan);
      returnRight.connect(rightPan);

      leftPan.connect(this.musicBus);
      rightPan.connect(this.musicBus);

      nodes.push(leftPan, rightPan);
    } else {
      returnLeft.connect(this.musicBus);
      returnRight.connect(this.musicBus);
    }

    this._delayNodes = nodes;
  }

  createChannel(name, options = {}) {
    if (!this._initialized && !this.initialize()) {
      return null;
    }

    if (!name) name = 'effects';

    if (this.channels.has(name)) {
      const existing = this.channels.get(name);

      if (Number.isFinite(options.gain)) {
        existing.setGain(options.gain);
      }

      if (Number.isFinite(options.pan)) {
        existing.setPan(options.pan);
      }

      return existing;
    }

    const context = this.context;

    const busName = options.bus ??
      options.group ??
      (
        name === 'effects' ||
        name === 'sfx' ||
        name === 'ambience'
          ? 'effects'
          : 'music'
      );

    const destination = busName === 'music'
      ? this.musicBus
      : this.effectsBus;

    const input = context.createGain();
    const gainNode = context.createGain();

    const gain = clamp(
      finite(options.gain ?? options.volume, 1),
      0,
      3
    );

    input.gain.value = 1;
    gainNode.gain.value = gain;

    let panner = null;

    if (context.createStereoPanner) {
      panner = context.createStereoPanner();

      panner.pan.value = clamp(
        finite(options.pan),
        -1,
        1
      );

      input.connect(panner);
      panner.connect(gainNode);
    } else {
      input.connect(gainNode);
    }

    gainNode.connect(destination);

    let send = null;

    if (
      busName === 'music' &&
      this.delayInput &&
      (options.send ?? 0) > 0
    ) {
      send = context.createGain();

      send.gain.value = clamp(
        options.send,
        0,
        0.71
      );

      gainNode.connect(send);
      send.connect(this.delayInput);
    }

    const channel = {
      name,
      id: name,

      bus: busName,

      input,
      output: gainNode,
      node: input,

      gain: gainNode.gain,
      gainNode,

      panner,
      send,

      volume: gain,

      muted: false,

      setGain: value => {
        channel.volume = clamp(
          finite(value, 1),
          0,
          3
        );

        setSmooth(
          gainNode.gain,
          channel.muted ? 0 : channel.volume,
          this.time
        );

        return channel;
      },

      setPan: value => {
        if (panner) {
          const now = this.time;

          panner.pan.cancelScheduledValues(now);

          panner.pan.setTargetAtTime(
            clamp(finite(value), -1, 1),
            now,
            0.013
          );
        }

        return channel;
      },

      setMuted: muted => {
        channel.muted = Boolean(muted);

        setSmooth(
          gainNode.gain,
          channel.muted ? 0 : channel.volume,
          this.time
        );

        return channel;
      },

      disconnect: () => {
        safeDisconnect(input);
        safeDisconnect(panner);
        safeDisconnect(gainNode);
        safeDisconnect(send);
      }
    };

    this.channels.set(name, channel);

    return channel;
  }

  _channel(channel) {
    if (channel?.input) return channel;

    if (channel?.connect && !channel.input) {
      return {
        name: 'external',
        bus: 'effects',
        input: channel
      };
    }

    const name = typeof channel === 'string'
      ? channel
      : 'effects';

    return this.channels.get(name) ??
      this.createChannel(name);
  }

  _wave(duty) {
    const key = Math.round(
      clamp(duty, 0.03125, 0.96875) * 1024
    );

    if (!this._waves.has(key)) {
      this._waves.set(
        key,
        createPulseWave(
          this.context,
          key / 1024
        )
      );
    }

    return this._waves.get(key);
  }

  _curve(amount) {
    const key = Math.round(amount * 31);

    if (!this._curves.has(key)) {
      this._curves.set(
        key,
        createSaturationCurve(key / 31)
      );
    }

    return this._curves.get(key);
  }

  async unlock() {
    this.stats.unlockAttempts++;

    if (!this.initialize()) return false;

    if (this.context.state === 'running') {
      return true;
    }

    if (this._resumePromise) {
      return this._resumePromise;
    }

    const context = this.context;

    this._resumePromise = (async () => {
      try {
        const resume = context.resume();

        const buffer = context.createBuffer(
          1,
          1,
          context.sampleRate
        );

        const source = context.createBufferSource();
        const gain = context.createGain();

        source.buffer = buffer;
        gain.gain.value = 0;

        source.connect(gain);
        gain.connect(context.destination);

        source.onended = () => {
          safeDisconnect(source);
          safeDisconnect(gain);
        };

        source.start(context.currentTime);

        await resume;

        return context.state === 'running';
      } catch {
        return false;
      } finally {
        this._resumePromise = null;
      }
    })();

    return this._resumePromise;
  }

  async suspend() {
    if (!this.available) return false;

    if (this.context.state === 'suspended') {
      return true;
    }

    try {
      await this.context.suspend();

      return this.context.state === 'suspended';
    } catch {
      return false;
    }
  }

  async resume() {
    return this.unlock();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);

    if (this.master) {
      setSmooth(
        this.master.gain,
        this.muted ? 0 : this.volume,
        this.time,
        0.023
      );
    }

    return this.muted;
  }

  setMasterVolume(value) {
    this.volume = clamp(
      finite(value, DEFAULT_MASTER),
      0,
      1.5
    );

    if (this.master && !this.muted) {
      setSmooth(
        this.master.gain,
        this.volume,
        this.time,
        0.031
      );
    }

    return this.volume;
  }

  _disposeVoice(voice) {
    if (!voice || voice.disposed) return;

    voice.disposed = true;

    for (const source of voice.sources) {
      source.onended = null;

      safeDisconnect(source);
    }

    for (const node of voice.nodes) {
      safeDisconnect(node);
    }

    this.voices.delete(voice);

    this.stats.voicesFinished++;
  }

  _stopVoice(voice, when = this.time, release = 0.011) {
    if (!voice || voice.disposed || voice.stopping) {
      return;
    }

    const now = this.time;

    const start = Math.max(
      now,
      finite(when, now)
    );

    const stop = start +
      Math.max(MIN_TIME, release);

    voice.stopping = true;
    voice.stopTime = stop;

    const fader = voice.fader.gain;

    fader.cancelScheduledValues(start);

    fader.setValueAtTime(
      voice.start > start ? MIN_GAIN : 1,
      start
    );

    fader.linearRampToValueAtTime(
      MIN_GAIN,
      stop
    );

    for (const source of voice.sources) {
      safeStop(source, stop + 0.003);
    }

    if (voice.start > stop) {
      this._disposeVoice(voice);
    }
  }

  _reserve(priority, start) {
    const now = this.time;

    for (const voice of this.voices) {
      if (
        voice.disposed ||
        voice.end + 0.03 < now
      ) {
        this._disposeVoice(voice);
      }
    }

    if (this.voices.size < this.maxVoices) {
      return true;
    }

    let candidate = null;
    let score = Infinity;

    for (const voice of this.voices) {
      if (voice.stopping) continue;

      const remaining = Math.max(
        0,
        voice.end - start
      );

      const value = voice.priority * 2 +
        Math.min(1, remaining) +
        (voice.start > start ? 0.31 : 0);

      if (value < score) {
        candidate = voice;
        score = value;
      }
    }

    if (!candidate || candidate.priority > priority) {
      this.stats.rejectedVoices++;
      return false;
    }

    this._stopVoice(candidate, now, 0.007);

    this.stats.voicesStolen++;

    if (this.voices.size > this.maxVoices + 17) {
      this._disposeVoice(candidate);
    }

    return true;
  }

  _voice(channel, start, duration, options) {
    if (!this.available) return null;

    const target = this._channel(channel);

    if (!target) return null;

    const context = this.context;

    const time = Math.max(
      context.currentTime,
      finite(start, context.currentTime)
    );

    const gate = clamp(
      positive(duration, 0.1),
      0.003,
      31
    );

    const priority = finite(
      options.priority,
      target.bus === 'music' ? 3 : 4
    );

    if (!this._reserve(priority, time)) {
      return null;
    }

    const input = context.createGain();
    const envelope = context.createGain();
    const fader = context.createGain();

    input.gain.value = 1;
    envelope.gain.value = MIN_GAIN;
    fader.gain.value = 1;

    const voice = {
      id: ++this._voiceSerial,

      channel: target,
      channelName: target.name,
      bus: target.bus,

      input,
      envelope,
      gain: envelope.gain,
      fader,

      sources: [],
      nodes: [input, envelope, fader],

      start: time,
      duration: gate,

      end: time + gate +
        (options.release ?? 0.07),

      priority,

      tag: options.tag ?? null,

      stopping: false,
      disposed: false,

      stop: (when = this.time, release = 0.011) =>
        this._stopVoice(voice, when, release),

      release: (when = this.time, release = 0.031) =>
        this._stopVoice(voice, when, release),

      disconnect: () =>
        this._disposeVoice(voice)
    };

    let previous = input;

    if (
      options.filter !== false &&
      (
        options.filter ||
        Number.isFinite(options.cutoff) ||
        Number.isFinite(options.filterStart)
      )
    ) {
      const filter = context.createBiquadFilter();

      const filterType = typeof options.filter === 'string'
        ? options.filter
        : options.filterType ?? 'lowpass';

      filter.type = [
        'lowpass',
        'highpass',
        'bandpass',
        'notch',
        'lowshelf',
        'highshelf',
        'peaking',
        'allpass'
      ].includes(filterType)
        ? filterType
        : 'lowpass';

      const initial = filterFrequency(
        context,
        options.filterStart ??
          options.cutoff ??
          options.frequency ??
          6700
      );

      const final = filterFrequency(
        context,
        options.filterEnd ??
          options.cutoffEnd ??
          initial
      );

      filter.frequency.setValueAtTime(
        initial,
        time
      );

      if (Math.abs(final - initial) > 0.01) {
        filter.frequency.exponentialRampToValueAtTime(
          final,
          time + Math.max(
            MIN_TIME,
            options.filterTime ?? gate
          )
        );
      }

      filter.Q.value = clamp(
        finite(
          options.resonance ??
          options.q ??
          options.Q,
          0.71
        ),
        0.0001,
        37
      );

      if (Number.isFinite(options.filterGain)) {
        filter.gain.value = options.filterGain;
      }

      previous.connect(filter);
      previous = filter;

      voice.filter = filter;
      voice.nodes.push(filter);
    }

    if (
      options.drive > 0 &&
      context.createWaveShaper
    ) {
      const shaper = context.createWaveShaper();

      shaper.curve = this._curve(
        clamp(options.drive, 0.1, 7)
      );

      shaper.oversample = '2x';

      previous.connect(shaper);
      previous = shaper;

      voice.nodes.push(shaper);
    }

    previous.connect(envelope);
    envelope.connect(fader);

    if (
      context.createStereoPanner &&
      Number.isFinite(options.pan) &&
      Math.abs(options.pan) > 0.001
    ) {
      const panner = context.createStereoPanner();

      panner.pan.setValueAtTime(
        clamp(options.pan, -1, 1),
        time
      );

      if (Number.isFinite(options.panEnd)) {
        panner.pan.linearRampToValueAtTime(
          clamp(options.panEnd, -1, 1),
          time + gate
        );
      }

      fader.connect(panner);
      panner.connect(target.input);

      voice.panner = panner;
      voice.nodes.push(panner);
    } else {
      fader.connect(target.input);
    }

    const envelopeInfo = scheduleEnvelope(
      envelope.gain,
      time,
      gate,
      {
        ...options,
        peak: clamp(
          finite(
            options.peak ??
            options.gain ??
            options.volume,
            0.1
          ),
          MIN_GAIN,
          2
        )
      }
    );

    voice.end = envelopeInfo.releaseEnd + 0.013;
    voice.envelopeInfo = envelopeInfo;

    this.voices.add(voice);

    this.stats.voicesCreated++;

    this.stats.peakVoices = Math.max(
      this.stats.peakVoices,
      this.voices.size
    );

    return voice;
  }

  _source(voice, source, start, stop, offset = null) {
    voice.sources.push(source);

    let ended = false;

    source.onended = () => {
      if (ended) return;

      ended = true;

      voice.finishedSources = (
        voice.finishedSources ?? 0
      ) + 1;

      if (
        voice.finishedSources >=
        voice.sources.length
      ) {
        this._disposeVoice(voice);
      }
    };

    try {
      if (offset == null) {
        source.start(start);
      } else {
        source.start(start, offset);
      }

      source.stop(stop);
    } catch {
      safeDisconnect(source);

      const index = voice.sources.indexOf(source);

      if (index >= 0) {
        voice.sources.splice(index, 1);
      }
    }

    return source;
  }

  _oscillator(voice, frequency, options = {}) {
    const context = this.context;

    const oscillator = context.createOscillator();

    const waveform = normalizeWaveform(
      options.waveform ??
      options.wave ??
      options.type
    );

    if (waveform === 'pulse') {
      oscillator.setPeriodicWave(
        this._wave(options.duty ?? 0.25)
      );
    } else {
      oscillator.type = waveform;
    }

    const start = voice.start +
      Math.max(0, options.delay ?? 0);

    const duration = Math.max(
      MIN_TIME,
      voice.duration -
        (options.delay ?? 0)
    );

    const hz = clamp(
      frequencyOf(frequency),
      8,
      context.sampleRate * 0.45
    );

    const from = clamp(
      options.fromHz ??
        hz * Math.pow(
          2,
          (options.bendFrom ?? options.pitchStart ?? 0) / 12
        ),
      8,
      context.sampleRate * 0.45
    );

    const to = clamp(
      options.toHz ??
        hz * Math.pow(
          2,
          (options.bend ?? options.pitchEnd ?? 0) / 12
        ),
      8,
      context.sampleRate * 0.45
    );

    oscillator.frequency.setValueAtTime(
      from,
      start
    );

    const bendTime = Math.max(
      MIN_TIME,
      options.bendTime ??
      options.glide ??
      duration
    );

    if (
      Number.isFinite(options.bendFrom) &&
      !Number.isFinite(options.toHz)
    ) {
      oscillator.frequency.exponentialRampToValueAtTime(
        hz,
        start + Math.min(
          duration,
          options.bendInTime ?? 0.039
        )
      );

      if (Math.abs(to - hz) > 0.01) {
        oscillator.frequency.exponentialRampToValueAtTime(
          to,
          start + Math.max(
            options.bendInTime ?? 0.039,
            bendTime
          )
        );
      }
    } else if (Math.abs(to - from) > 0.001) {
      if (options.linearPitch) {
        oscillator.frequency.linearRampToValueAtTime(
          to,
          start + bendTime
        );
      } else {
        oscillator.frequency.exponentialRampToValueAtTime(
          to,
          start + bendTime
        );
      }
    }

    oscillator.detune.setValueAtTime(
      finite(options.detune),
      start
    );

    const level = this.context.createGain();

    level.gain.value = clamp(
      finite(options.level, 1),
      0,
      2
    );

    oscillator.connect(level);
    level.connect(voice.input);

    voice.nodes.push(level);

    const vibrato = options.vibrato;

    const depth = typeof vibrato === 'object'
      ? vibrato.depth ?? vibrato.cents ?? 0
      : options.vibratoDepth ??
        (
          Number.isFinite(vibrato)
            ? vibrato
            : 0
        );

    if (depth > 0 && duration > 0.071) {
      const lfo = context.createOscillator();
      const amount = context.createGain();

      lfo.type = 'sine';

      lfo.frequency.value = clamp(
        finite(
          vibrato?.rate ??
          options.vibratoRate,
          5.71
        ),
        0.1,
        31
      );

      const delay = Math.min(
        duration * 0.71,
        vibrato?.delay ??
          options.vibratoDelay ??
          0.079
      );

      amount.gain.setValueAtTime(
        0,
        start
      );

      amount.gain.setValueAtTime(
        0,
        start + delay
      );

      amount.gain.linearRampToValueAtTime(
        clamp(depth, 0, 173),
        start + delay + 0.057
      );

      lfo.connect(amount);
      amount.connect(oscillator.detune);

      voice.nodes.push(amount);

      this._source(
        voice,
        lfo,
        start,
        voice.end
      );
    }

    this._source(
      voice,
      oscillator,
      start,
      voice.end
    );

    return oscillator;
  }

  note(
    channel,
    instrument,
    frequency,
    start = this.time,
    duration = 0.1,
    velocity = 1,
    options = {}
  ) {
    if (!this.available && !this.initialize()) {
      return null;
    }

    if (typeof velocity === 'object') {
      options = velocity;
      velocity = options.velocity ?? 1;
    }

    const definition = instrumentOf(instrument);

    const config = {
      ...definition,
      ...options
    };

    const hz = frequencyOf(frequency);

    const strength = clamp(
      finite(velocity, 1),
      0,
      2
    );

    if (strength <= 0) return null;

    const gain = clamp(
      finite(
        options.gain ??
        definition.gain ??
        definition.volume,
        0.139
      ) *
      strength *
      finite(options.gainScale, 1),
      MIN_GAIN,
      1.7
    );

    const voice = this._voice(
      channel,
      start,
      duration,
      {
        ...config,

        gain,

        attack: config.attack ?? 0.005,
        decay: config.decay ?? 0.057,
        sustain: config.sustain ?? 0.71,
        release: config.release ?? 0.067
      }
    );

    if (!voice) return null;

    const waveform = config.waveform ??
      config.wave ??
      config.type ??
      'pulse';

    const detune = finite(config.detune);

    const isGuitar = /guitar|chord|power|rock/i.test(
      `${config.id ?? ''} ${config.type ?? ''}`
    );

    const oscillatorOptions = {
      ...config,
      waveform,

      detune,

      level: 1
    };

    const layers = Array.isArray(config.layers)
      ? config.layers
      : [];

    const doubled = Boolean(
      config.double ||
      config.unison ||
      isGuitar
    );

    this._oscillator(
      voice,
      hz,
      {
        ...oscillatorOptions,

        level: doubled || layers.length
          ? 0.77
          : 1
      }
    );

    if (doubled) {
      this._oscillator(
        voice,
        hz,
        {
          ...oscillatorOptions,

          waveform: config.secondaryWaveform ??
            waveform,

          detune: -detune - 5.71,

          level: config.doubleGain ?? 0.431,

          delay: 0.0027
        }
      );
    }

    const octaveGain = config.octaveGain ??
      config.octaveMix ??
      (
        config.octaveLayer === true
          ? 0.23
          : 0
      );

    if (octaveGain > 0) {
      this._oscillator(
        voice,
        hz * 2,
        {
          ...oscillatorOptions,

          waveform: config.octaveWaveform ??
            'triangle',

          detune: detune + 1.7,

          level: octaveGain,

          vibrato: 0,
          vibratoDepth: 0
        }
      );
    }

    const subGain = config.subGain ??
      config.subMix ??
      (
        config.subOctave === true
          ? 0.31
          : 0
      );

    if (subGain > 0 && hz >= 43) {
      this._oscillator(
        voice,
        hz * 0.5,
        {
          waveform: config.subWaveform ??
            'triangle',

          detune: 0,
          level: subGain
        }
      );
    }

    for (const layer of layers) {
      if (!layer || layer.enabled === false) continue;

      const ratio = layer.ratio ??
        layer.multiplier ??
        Math.pow(
          2,
          (layer.semitones ?? 0) / 12 +
            (layer.octave ?? 0)
        );

      this._oscillator(
        voice,
        hz * ratio,
        {
          ...oscillatorOptions,
          ...layer,

          waveform: layer.waveform ??
            layer.type ??
            waveform,

          level: layer.gain ??
            layer.level ??
            0.31
        }
      );
    }

    if (!voice.sources.length) {
      this._disposeVoice(voice);
      return null;
    }

    voice.instrument = definition.id ??
      instrument;

    voice.frequency = hz;

    this.stats.notes++;

    return voice;
  }

  pulse(
    channel,
    frequency,
    start = this.time,
    duration = 0.1,
    options = {}
  ) {
    return this.note(
      channel,
      {
        id: 'effectPulse',

        type: 'pulse',
        waveform: 'pulse',

        duty: 0.237,

        gain: 0.117,

        attack: 0.0023,
        decay: 0.031,

        sustain: 0.47,
        release: 0.039
      },
      frequency,
      start,
      duration,
      options.velocity ?? 1,
      options
    );
  }

  sweep(
    channel,
    fromHz,
    toHz,
    start = this.time,
    duration = 0.1,
    options = {}
  ) {
    const from = frequencyOf(fromHz);
    const to = frequencyOf(toHz);

    const result = this.note(
      channel,
      {
        id: 'effectSweep',

        waveform: options.waveform ??
          options.wave ??
          'sine',

        gain: 0.117,

        attack: 0.0027,
        decay: 0.039,

        sustain: 0.61,
        release: 0.057
      },
      from,
      start,
      duration,
      options.velocity ?? 1,
      {
        ...options,

        fromHz: from,
        toHz: to,

        bendTime: options.bendTime ??
          duration
      }
    );

    if (result) this.stats.sweeps++;

    return result;
  }

  noise(
    channel,
    start = this.time,
    duration = 0.1,
    options = {}
  ) {
    if (!this.available && !this.initialize()) {
      return null;
    }

    const context = this.context;

    const gain = clamp(
      finite(
        options.gain ??
        options.volume,
        0.091
      ) *
      finite(options.velocity, 1),
      MIN_GAIN,
      1.7
    );

    const voice = this._voice(
      channel,
      start,
      duration,
      {
        filter: 'bandpass',

        cutoff: 2300,
        resonance: 0.79,

        attack: 0.0021,
        decay: 0.071,

        sustain: 0.31,
        release: 0.079,

        ...options,

        gain
      }
    );

    if (!voice) return null;

    const source = context.createBufferSource();

    source.buffer = this._noiseBuffer;
    source.loop = true;

    const rate = clamp(
      finite(
        options.playbackRate ??
        options.rate,
        1
      ),
      0.031,
      7
    );

    source.playbackRate.setValueAtTime(
      rate,
      voice.start
    );

    if (Number.isFinite(options.rateEnd)) {
      source.playbackRate.exponentialRampToValueAtTime(
        clamp(options.rateEnd, 0.031, 7),
        voice.start + voice.duration
      );
    }

    const seed = options.seed ??
      hash32(
        this.seed ^
        Math.imul(++this._noiseSerial, 0x7931)
      );

    const offset = options.offset ??
      (
        (seed >>> 0) / 4294967296 *
        this._noiseBuffer.duration
      );

    source.connect(voice.input);

    this._source(
      voice,
      source,
      voice.start,
      voice.end,
      clamp(
        offset,
        0,
        this._noiseBuffer.duration - 0.001
      )
    );

    voice.noise = true;

    this.stats.noises++;

    return voice;
  }

  percussion(
    channel,
    type,
    start = this.time,
    velocity = 1
  ) {
    const options = typeof velocity === 'object'
      ? velocity
      : { velocity };

    const strength = clamp(
      finite(options.velocity, 1),
      0,
      1.7
    );

    if (strength <= 0) return [];

    const name = String(
      type?.id ??
      type?.name ??
      type?.type ??
      type ??
      'kick'
    ).toLowerCase().replace(/[^a-z0-9]/g, '');

    const voices = [];

    const add = voice => {
      if (voice) voices.push(voice);
    };

    const common = {
      velocity: strength,

      pan: options.pan ?? 0,

      priority: options.priority ?? 4,

      tag: options.tag ?? 'percussion'
    };

    if (
      name.includes('kick') ||
      name === 'bd' ||
      name === 'k' ||
      name === '36' ||
      name === '35'
    ) {
      add(this.sweep(
        channel,
        153,
        47,
        start,
        0.139,
        {
          ...common,

          waveform: 'sine',

          gain: 0.293,

          bendTime: 0.071,

          decay: 0.069,
          sustain: 0.39,
          release: 0.091
        }
      ));

      add(this.noise(
        channel,
        start,
        0.019,
        {
          ...common,

          filter: 'lowpass',
          cutoff: 2137,

          gain: 0.071,

          sustain: 0.13,
          release: 0.017
        }
      ));
    } else if (
      name.includes('snare') ||
      name === 'sd' ||
      name === 's' ||
      name === '38' ||
      name === '40'
    ) {
      add(this.sweep(
        channel,
        239,
        153,
        start,
        0.079,
        {
          ...common,

          waveform: 'triangle',

          gain: 0.139,

          sustain: 0.23,
          release: 0.071
        }
      ));

      add(this.noise(
        channel,
        start,
        0.117,
        {
          ...common,

          filter: 'bandpass',

          filterStart: 4531,
          filterEnd: 1871,

          resonance: 0.73,

          gain: 0.247,

          decay: 0.039,
          sustain: 0.29,
          release: 0.107
        }
      ));
    } else if (
      name.includes('crash') ||
      name.includes('cymbal') ||
      name === 'c' ||
      name === '49'
    ) {
      add(this.noise(
        channel,
        start,
        0.439,
        {
          ...common,

          filter: 'highpass',

          filterStart: 4931,
          filterEnd: 7317,

          gain: 0.113,

          attack: 0.003,
          decay: 0.091,

          sustain: 0.37,
          release: 0.471
        }
      ));

      add(this.noise(
        channel,
        start + 0.007,
        0.279,
        {
          ...common,

          filter: 'bandpass',

          cutoff: 9317,
          resonance: 0.91,

          gain: 0.079,

          sustain: 0.31,
          release: 0.337,

          pan: 0.347
        }
      ));
    } else if (
      name.includes('tom') ||
      name === 't' ||
      name === '45' ||
      name === '47' ||
      name === '50'
    ) {
      const high = name.includes('high') ||
        name === '50';

      const low = name.includes('low') ||
        name === '45';

      const hz = high ? 223 : low ? 119 : 167;

      add(this.sweep(
        channel,
        hz * 1.43,
        hz * 0.79,
        start,
        0.157,
        {
          ...common,

          waveform: 'triangle',

          gain: 0.177,

          decay: 0.071,
          sustain: 0.39,
          release: 0.113,

          pan: high ? -0.29 : low ? 0.29 : 0
        }
      ));

      add(this.noise(
        channel,
        start,
        0.027,
        {
          ...common,

          filter: 'lowpass',
          cutoff: 1451,

          gain: 0.057,
          release: 0.037
        }
      ));
    } else if (
      name.includes('clap') ||
      name === '39'
    ) {
      for (let i = 0; i < 3; i++) {
        add(this.noise(
          channel,
          start + i * 0.013,
          0.031 + i * 0.019,
          {
            ...common,

            filter: 'bandpass',
            cutoff: 1831 + i * 371,

            gain: 0.091,

            sustain: 0.31,
            release: 0.071
          }
        ));
      }
    } else {
      const open = name.includes('open') ||
        name === 'oh' ||
        name === 'o' ||
        name === '46';

      const ride = name.includes('ride') ||
        name === '51';

      add(this.noise(
        channel,
        start,
        open ? 0.197 : ride ? 0.113 : 0.039,
        {
          ...common,

          filter: 'highpass',

          cutoff: ride ? 5171 : 7317,

          gain: open ? 0.087 : 0.067,

          decay: 0.023,

          sustain: open ? 0.39 : 0.17,

          release: open ? 0.157 : 0.037,

          pan: options.pan ??
            (ride ? 0.31 : -0.219)
        }
      ));

      if (open || ride) {
        add(this.sweep(
          channel,
          8131,
          7391,
          start,
          0.061,
          {
            ...common,

            waveform: 'square',

            gain: 0.0097,

            sustain: 0.17,
            release: 0.13
          }
        ));
      }
    }

    this.stats.percussion++;

    return voices;
  }

  chord(
    channel,
    notes,
    start = this.time,
    duration = 0.3,
    options = {}
  ) {
    if (!Array.isArray(notes) || !notes.length) {
      return [];
    }

    const voices = [];

    const strum = clamp(
      finite(options.strum, 0.0027),
      0,
      0.079
    );

    const normalization = 1 /
      Math.sqrt(notes.length);

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];

      const frequency = options.midi
        ? midiFrequency(note)
        : frequencyOf(note);

      const spread = notes.length === 1
        ? 0
        : i / (notes.length - 1) * 2 - 1;

      const voice = this.note(
        channel,
        options.instrument ??
          INSTRUMENTS.chords ??
          INSTRUMENTS.chord ??
          {
            id: 'powerChord',

            type: 'guitar',

            waveform: 'sawtooth',

            gain: 0.119,

            attack: 0.008,
            decay: 0.071,

            sustain: 0.53,
            release: 0.091,

            cutoff: 3917
          },
        frequency,
        start + strum * i,
        Math.max(
          0.017,
          duration - strum * i
        ),
        options.velocity ?? 1,
        {
          ...options,

          gainScale: (
            options.gainScale ?? 1
          ) * normalization,

          pan: clamp(
            (options.pan ?? 0) +
              spread * (options.spread ?? 0.19),
            -1,
            1
          ),

          detune: (options.detune ?? 0) +
            spread * (options.detuneSpread ?? 2.1)
        }
      );

      if (voice) voices.push(voice);
    }

    return voices;
  }

  stopScheduled(after = this.time, channel = null) {
    const time = Math.max(
      this.time,
      finite(after, this.time)
    );

    let count = 0;

    for (const voice of Array.from(this.voices)) {
      const selected = !channel ||
        voice.channel === channel ||
        voice.channelName === channel ||
        voice.bus === channel ||
        voice.tag === channel;

      if (!selected || voice.start < time - 0.00001) {
        continue;
      }

      this._stopVoice(
        voice,
        Math.min(this.time, time),
        0.003
      );

      count++;
    }

    return count;
  }

  releaseVoices(
    channel = null,
    release = 0.031,
    after = this.time
  ) {
    if (typeof channel === 'number') {
      release = channel;
      channel = null;
    }

    let count = 0;

    for (const voice of Array.from(this.voices)) {
      const selected = !channel ||
        voice.channel === channel ||
        voice.channelName === channel ||
        voice.bus === channel ||
        voice.tag === channel;

      if (!selected) continue;

      this._stopVoice(
        voice,
        after,
        release
      );

      count++;
    }

    return count;
  }

  destroy() {
    if (this._destroyed) return;

    this._destroyed = true;

    const context = this.context;

    if (context) {
      const now = context.currentTime;

      for (const voice of Array.from(this.voices)) {
        for (const source of voice.sources) {
          safeStop(source, now);
        }

        this._disposeVoice(voice);
      }

      for (const channel of this.channels.values()) {
        channel.disconnect();
      }

      for (const node of this._delayNodes) {
        safeDisconnect(node);
      }

      safeDisconnect(this.musicBus);
      safeDisconnect(this.effectsBus);

      safeDisconnect(this.master);
      safeDisconnect(this.compressor);
      safeDisconnect(this.output);

      if (this._stateListener) {
        context.removeEventListener?.(
          'statechange',
          this._stateListener
        );
      }

      if (
        this._ownsContext &&
        context.state !== 'closed'
      ) {
        try {
          const closing = context.close();

          closing?.catch?.(() => {});
        } catch {
          this._available = false;
        }
      }
    }

    this.channels.clear();
    this.voices.clear();

    this._waves.clear();
    this._curves.clear();

    this._delayNodes.length = 0;

    this._noiseBuffer = null;

    this.context = null;
    this.master = null;
    this.output = null;
    this.compressor = null;

    this._initialized = false;
    this._available = false;
  }
}

export const SYNTH_CONSTANTS = Object.freeze({
  minimumGain: MIN_GAIN,

  pulseHarmonics: PULSE_HARMONICS,

  maxVoices: MAX_VOICES,

  masterVolume: DEFAULT_MASTER,
  musicVolume: DEFAULT_MUSIC,
  effectsVolume: DEFAULT_EFFECTS
});